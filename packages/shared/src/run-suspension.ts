/** Provider-free ordered suspension history shared by checkpoint and interruption discovery. */
import { RelaviumError } from './relavium-error.js';

import type { BudgetAllowanceState, BudgetAuthorizationState } from './budget-authorization.js';
import type {
  RunEvent,
  RunDispatchBlockedEvent,
  HumanGatePausedEvent,
  HumanGateResumedEvent,
  MediaJobSubmittedEvent,
} from './run-event.js';
import { deepStructuralEquals } from './deep-equal.js';

import { CATALOG_ADMISSION_VERSIONS } from './constants.js';

function supportsHolds(version: number | undefined) {
  return (
    version === CATALOG_ADMISSION_VERSIONS.textData ||
    version === CATALOG_ADMISSION_VERSIONS.composition
  );
}
type Identity = Pick<HumanGatePausedEvent, 'runId' | 'nodeId' | 'gateId'>;
type Deadline = Pick<HumanGatePausedEvent, 'timeoutMs' | 'timeoutAction' | 'expiresAt'>;
type PausedAuthority = Extract<BudgetAuthorizationState, { state: 'paused' }>;
type DecidedAuthority = Extract<BudgetAuthorizationState, { state: 'decided' }>;
type BudgetPause = Extract<RunEvent, { type: 'budget:paused' }>;
export type RunSuspensionCorruption =
  | 'gate_identity_conflict'
  | 'gate_state_conflict'
  | 'legacy_gate_join_missing'
  | 'legacy_gate_join_ambiguous'
  | 'dispatch_hold_conflict';
export class RunSuspensionCorruptionError extends RelaviumError {
  readonly code: RunSuspensionCorruption;
  constructor(code: RunSuspensionCorruption) {
    super(
      code === 'dispatch_hold_conflict'
        ? 'the stored dispatch suspension history is inconsistent'
        : 'the stored gate history is inconsistent',
    );
    this.name = 'RunSuspensionCorruptionError';
    this.code = code;
  }
}
export interface PendingGateProjection extends Identity, Deadline {
  readonly isBudgetGate: boolean;
  readonly allowance?: BudgetAllowanceState;
}
/** A released dispatch has not yet consumed its exact recorded attempt basis. */
export type DispatchContinuationBasis = Readonly<RunDispatchBlockedEvent['nodes'][number]> & {
  readonly blockedSequenceNumber: number;
  readonly releasedSequenceNumber: number;
};

export type GateTransition =
  | { readonly kind: 'paused'; readonly gate: PendingGateProjection }
  | {
      readonly kind: 'budget_decided';
      readonly gate: PendingGateProjection;
      readonly decision: 'approved' | 'rejected';
    }
  | {
      readonly kind: 'human_decided';
      readonly gate: PendingGateProjection;
      readonly event: HumanGateResumedEvent;
    };
interface GateHistory extends Identity {
  active: boolean;
  budget: boolean;
  deadline: Deadline;
  allowance?: BudgetAllowanceState;
  authorityPause?: PausedAuthority;
  authorityDecision?: DecidedAuthority;
  budgetPause?: BudgetPause;
  humanDecision?: HumanGateResumedEvent;
}
/**
 * Only an acknowledged start and exact, final non-invocation receipts
 * can support a private continuation. One text node calls serially.
 * Additional or contradictory evidence closes this attempt permanently.
 * Keep one pending identity, independently of historical retry count.
 */
export class PrivateAttemptEvidence {
  #pending: string | undefined;
  #unsafe = false;
  #lastOrdinal = 0;
  constructor(readonly startedSequenceNumber: number) {}
  get unsent() {
    return !this.#unsafe && this.#pending === undefined;
  }
  observe(event: RunEvent): void {
    if (this.#unsafe) return;
    if (
      event.type === 'cost:attempt_settled' ||
      event.type === 'cost:updated' ||
      event.type === 'node:retrying' ||
      event.type === 'budget:paused' ||
      (event.type === 'budget:authorization' && event.authorization.state === 'paused')
    ) {
      this.#unsafe = true;
      return;
    }
    if (event.type !== 'cost:usage_pending' && event.type !== 'cost:usage_disposition') return;
    const { producerId, ordinal, dispatchId, round, chainAttempt } = event.invocation;
    const key = JSON.stringify([
      event.runId,
      event.nodeId,
      event.model,
      producerId,
      ordinal,
      dispatchId,
      round,
      chainAttempt,
    ]);
    if (event.type === 'cost:usage_pending') {
      if (this.#pending !== undefined || ordinal <= this.#lastOrdinal) this.#unsafe = true;
      this.#lastOrdinal = ordinal;
      this.#pending = key;
    } else if (
      this.#pending === key &&
      event.disposition.kind === 'not_invoked' &&
      !event.receiptPending
    ) {
      this.#pending = undefined;
    } else this.#unsafe = true;
  }
}

/** V2's actual entered node life; a retry announcement is not another start. */
interface DispatchAttemptHistory {
  readonly nodeType: Extract<RunEvent, { type: 'node:started' }>['nodeType'];
  readonly startedAtMs: number;
  attempt: number;
  entry?: PrivateAttemptEvidence;
  nextRetry?: number;
  /** Once witnessed, subsequent holds during the same life must keep this exact deadline. */
  deadlineEvidence?: { readonly deadlineAt: string | undefined };
}
function corrupt(): never {
  throw new RunSuspensionCorruptionError('gate_state_conflict');
}
function corruptDispatch(): never {
  throw new RunSuspensionCorruptionError('dispatch_hold_conflict');
}
function copyHold(event: RunDispatchBlockedEvent): RunDispatchBlockedEvent {
  return { ...event, nodes: event.nodes.map((node) => ({ ...node })) };
}
function mergeDeadline(prior: Deadline, next: Deadline): Deadline {
  if (
    prior.timeoutMs !== undefined &&
    next.timeoutMs !== undefined &&
    prior.timeoutMs !== next.timeoutMs
  )
    corrupt();
  if (
    prior.timeoutAction !== undefined &&
    next.timeoutAction !== undefined &&
    prior.timeoutAction !== next.timeoutAction
  )
    corrupt();
  if (
    prior.expiresAt !== undefined &&
    next.expiresAt !== undefined &&
    prior.expiresAt !== next.expiresAt
  )
    corrupt();
  const timeoutMs = next.timeoutMs ?? prior.timeoutMs;
  const timeoutAction = next.timeoutAction ?? prior.timeoutAction;
  const expiresAt = next.expiresAt ?? prior.expiresAt;
  return {
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(timeoutAction === undefined ? {} : { timeoutAction }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}
function assertDeadlineFits(authority: Deadline, companion: Deadline): void {
  if (companion.timeoutMs !== undefined && companion.timeoutMs !== authority.timeoutMs) corrupt();
  if (companion.timeoutAction !== undefined && companion.timeoutAction !== authority.timeoutAction)
    corrupt();
  if (companion.expiresAt !== undefined && companion.expiresAt !== authority.expiresAt) corrupt();
}
function mergeAllowance(history: GateHistory, allowance: BudgetAllowanceState): void {
  if (history.allowance !== undefined && !deepStructuralEquals(history.allowance, allowance))
    corrupt();
  history.allowance = allowance;
}
function snapshot(history: GateHistory): PendingGateProjection {
  return Object.freeze({
    runId: history.runId,
    nodeId: history.nodeId,
    gateId: history.gateId,
    isBudgetGate: history.budget,
    ...history.deadline,
    ...(history.allowance === undefined ? {} : { allowance: history.allowance }),
  });
}
function isResolved(history: GateHistory): boolean {
  return history.authorityDecision !== undefined || history.humanDecision !== undefined;
}
function compareCompanionDecision(authority: DecidedAuthority, event: HumanGateResumedEvent): void {
  if (authority.decision !== event.decision || authority.decidedBy !== event.decidedBy) corrupt();
  if (
    event.approvedAmountMicrocents !== undefined &&
    event.approvedAmountMicrocents !== authority.approvedAmountMicrocents
  )
    corrupt();
  if (event.payload !== undefined) corrupt();
}

/** Ordered gate histories remain independent of terminal node outputs and current outstanding gates. */
export class RunSuspensionReducer {
  readonly #gates = new Map<string, Map<string, GateHistory>>();
  readonly #media = new Map<string, Map<string, MediaJobSubmittedEvent>>();
  // Discovery must keep a recovered media result when a sibling could have
  // dispatched. This only prevents startup cleanup. It grants no right to send.
  readonly #unfinished = new Map<string, Map<string, Set<string> | 'sent'>>();
  readonly #recovered = new Set<string>();
  readonly #treeReceipts = new Set<string>();
  readonly #terminalRuns = new Set<string>();
  readonly #lastEvent = new Map<string, Pick<RunEvent, 'type' | 'sequenceNumber'>>();
  readonly #contractVersions = new Map<string, number>();
  readonly #firstStarts = new Set<string>();
  readonly #dispatchHolds = new Map<string, RunDispatchBlockedEvent>();
  readonly #releasedDispatchBases = new Map<string, Map<string, DispatchContinuationBasis>>();
  readonly #dispatchAttempts = new Map<string, Map<string, DispatchAttemptHistory>>();
  /** A completed replay may not end after an abandon release without its cancellation. */
  readonly #abandoning = new Map<string, number>();
  readonly #terminalNodes = new Map<string, Set<string>>();
  #find(identity: Identity): GateHistory | undefined {
    const history = this.#gates.get(identity.runId)?.get(identity.gateId);
    if (history !== undefined && history.nodeId !== identity.nodeId)
      throw new RunSuspensionCorruptionError('gate_identity_conflict');
    return history;
  }
  #create(identity: Identity, active: boolean): GateHistory {
    if (this.#terminalNodes.get(identity.runId)?.has(identity.nodeId) === true) corrupt();
    let gates = this.#gates.get(identity.runId);
    if (gates === undefined) {
      gates = new Map();
      this.#gates.set(identity.runId, gates);
    }
    const history: GateHistory = {
      runId: identity.runId,
      nodeId: identity.nodeId,
      gateId: identity.gateId,
      active,
      budget: false,
      deadline: {},
    };
    gates.set(identity.gateId, history);
    return history;
  }
  #budget(history: GateHistory): void {
    if (!history.budget && history.humanDecision !== undefined) corrupt();
    history.budget = true;
  }
  #retireNode(identity: Pick<Identity, 'runId' | 'nodeId'>): void {
    let terminal = this.#terminalNodes.get(identity.runId);
    if (terminal === undefined) {
      terminal = new Set();
      this.#terminalNodes.set(identity.runId, terminal);
    }
    terminal.add(identity.nodeId);
    const unfinished = this.#unfinished.get(identity.runId);
    unfinished?.delete(identity.nodeId);
    if (unfinished?.size === 0) this.#recovered.delete(identity.runId);
    this.#media.get(identity.runId)?.delete(identity.nodeId);
    for (const gate of this.#gates.get(identity.runId)?.values() ?? []) {
      if (gate.nodeId === identity.nodeId) gate.active = false;
    }
  }
  #authority(
    event: Extract<RunEvent, { type: 'budget:authorization' }>,
  ): GateTransition | undefined {
    const state = event.authorization;
    const history = this.#find(event) ?? this.#create(event, true);
    this.#budget(history);
    mergeAllowance(history, state.allowance);
    const priorAuthority = history.authorityPause ?? history.authorityDecision;
    if (
      priorAuthority !== undefined &&
      !deepStructuralEquals(mergeDeadline({}, priorAuthority), mergeDeadline({}, state))
    )
      corrupt();
    assertDeadlineFits(state, history.deadline);
    history.deadline = mergeDeadline(history.deadline, state);
    if (state.state === 'paused') {
      if (history.authorityPause !== undefined) {
        if (!deepStructuralEquals(history.authorityPause, state)) corrupt();
        return undefined;
      }
      if (
        history.budgetPause !== undefined &&
        (history.budgetPause.spentMicrocents !== state.spentMicrocents ||
          history.budgetPause.limitMicrocents !== state.limitMicrocents)
      )
        corrupt();
      history.authorityPause = state;
      return isResolved(history) || !history.active
        ? undefined
        : { kind: 'paused', gate: snapshot(history) };
    }
    if (history.authorityDecision !== undefined) {
      if (!deepStructuralEquals(history.authorityDecision, state)) corrupt();
      return undefined;
    }
    if (history.humanDecision !== undefined) {
      compareCompanionDecision(state, history.humanDecision);
    }
    const alreadyResolved = isResolved(history);
    if (!alreadyResolved && !history.active) corrupt();
    // ADR-0100 makes the acknowledged authority decisive even if the process
    // exits before publishing its companion. Consume the old attempt once.
    // A repeated authority or companion must never erase a later start.
    if (
      supportsHolds(this.#contractVersions.get(event.runId)) &&
      state.decision === 'approved' &&
      state.approvedAmountMicrocents !== undefined
    ) {
      const attempts = this.#dispatchAttempts.get(event.runId);
      const life = attempts?.get(event.nodeId);
      if (life?.nodeType !== 'agent' || life.nextRetry !== undefined) corruptDispatch();
      attempts?.delete(event.nodeId);
    }
    history.authorityDecision = state;
    history.active = false;
    if (state.decision === 'rejected') this.#retireNode(history);
    return alreadyResolved
      ? undefined
      : { kind: 'budget_decided', gate: snapshot(history), decision: state.decision };
  }
  #pause(event: HumanGatePausedEvent | BudgetPause): GateTransition | undefined {
    const history = this.#find(event) ?? this.#create(event, true);
    if (event.allowanceQuote !== undefined)
      mergeAllowance(history, { kind: 'frozen', quote: event.allowanceQuote });
    if (event.type === 'budget:paused') {
      this.#budget(history);
      if (history.allowance === undefined) history.allowance = { kind: 'legacy_no_allowance' };
      if (
        history.budgetPause !== undefined &&
        (history.budgetPause.spentMicrocents !== event.spentMicrocents ||
          history.budgetPause.limitMicrocents !== event.limitMicrocents)
      )
        corrupt();
      if (
        history.authorityPause !== undefined &&
        (history.authorityPause.spentMicrocents !== event.spentMicrocents ||
          history.authorityPause.limitMicrocents !== event.limitMicrocents)
      )
        corrupt();
      history.budgetPause = event;
    } else {
      const authority = history.authorityPause ?? history.authorityDecision;
      if (authority !== undefined) assertDeadlineFits(authority, event);
      history.deadline = mergeDeadline(history.deadline, event);
    }
    return isResolved(history) || !history.active
      ? undefined
      : { kind: 'paused', gate: snapshot(history) };
  }
  #resume(event: HumanGateResumedEvent): GateTransition | undefined {
    let history: GateHistory | undefined;
    if (event.gateId !== undefined) {
      history = this.#find({ ...event, gateId: event.gateId });
      if (history === undefined) throw new RunSuspensionCorruptionError('legacy_gate_join_missing');
    } else {
      const outstanding = [...(this.#gates.get(event.runId)?.values() ?? [])].filter(
        (g) => g.nodeId === event.nodeId && g.active && !isResolved(g),
      );
      if (outstanding.length !== 1)
        throw new RunSuspensionCorruptionError(
          outstanding.length === 0 ? 'legacy_gate_join_missing' : 'legacy_gate_join_ambiguous',
        );
      history = outstanding[0];
      if (history === undefined) throw new RunSuspensionCorruptionError('legacy_gate_join_missing');
    }
    if (event.allowanceQuote !== undefined)
      mergeAllowance(history, { kind: 'frozen', quote: event.allowanceQuote });
    // The pre-ADR-0097 producer accepted input on an unquoted budget gate. Its recorded input is a
    // rejection, never an agent output or an allowance. Normalize only this historical form; a native
    // authority or frozen quote continues to require a binary, payload-free budget decision.
    if (
      history.budget &&
      event.decision === 'input_provided' &&
      event.approvedAmountMicrocents === undefined &&
      history.authorityPause === undefined &&
      history.authorityDecision === undefined &&
      history.allowance?.kind !== 'frozen'
    )
      event = { ...event, decision: 'rejected', payload: undefined };
    if (history.budget && (event.decision === 'input_provided' || event.payload !== undefined))
      corrupt();
    if (history.authorityDecision !== undefined)
      compareCompanionDecision(history.authorityDecision, event);
    if (history.humanDecision !== undefined) {
      const prior = history.humanDecision;
      if (
        prior.decision !== event.decision ||
        prior.decidedBy !== event.decidedBy ||
        !deepStructuralEquals(prior.payload, event.payload) ||
        // A decided authority independently validates both present amounts. Its witness makes an
        // absent historical amount equivalent to the matching grant, without inventing an amount.
        // Without that witness, different optional amounts remain contradictory persisted state.
        (history.authorityDecision === undefined &&
          prior.approvedAmountMicrocents !== event.approvedAmountMicrocents)
      )
        corrupt();
      return undefined;
    }
    if (history.authorityDecision !== undefined) {
      history.humanDecision = event;
      return undefined;
    }
    if (!history.active) corrupt();
    history.humanDecision = event;
    history.active = false;
    if (history.budget) {
      if (event.decision === 'input_provided') corrupt();
      if (event.decision === 'rejected') this.#retireNode(history);
      return { kind: 'budget_decided', gate: snapshot(history), decision: event.decision };
    }
    return { kind: 'human_decided', gate: snapshot(history), event };
  }
  #applyDispatchHistory(event: RunEvent): void {
    const runId = event.runId;
    // Some event families share the session/run envelope. A schema-valid run
    // log has a run id; no run suspension may be derived from a session row.
    if (runId === undefined) return;
    const prior = this.#lastEvent.get(runId);
    if (prior === undefined && event.type === 'run:started' && event.sequenceNumber === 0)
      this.#firstStarts.add(runId);
    this.#lastEvent.set(runId, { type: event.type, sequenceNumber: event.sequenceNumber });
    if (event.type === 'run:admission_contract') {
      const previousVersion = this.#contractVersions.get(runId);
      if (
        (supportsHolds(event.version) || supportsHolds(previousVersion)) &&
        (previousVersion !== undefined ||
          !this.#firstStarts.has(runId) ||
          prior?.type !== 'run:started' ||
          prior.sequenceNumber !== 0 ||
          event.sequenceNumber !== 1)
      )
        corruptDispatch();
      this.#contractVersions.set(runId, event.version);
    }
    const version = this.#contractVersions.get(runId);
    // A cancelled text request can finish reporting after its terminal.
    // Only the exact outstanding invocation can retire its pending receipt.
    let lateDisposition = false;
    if (
      supportsHolds(version) &&
      (event.type === 'cost:usage_pending' ||
        event.type === 'cost:attempt_settled' ||
        event.type === 'cost:usage_disposition') &&
      event.invocation
    ) {
      const { producerId, ordinal, dispatchId, round, chainAttempt } = event.invocation;
      const key = JSON.stringify([
        runId,
        event.nodeId,
        event.model,
        producerId,
        ordinal,
        dispatchId,
        round,
        chainAttempt,
      ]);
      if (event.type === 'cost:usage_pending') this.#treeReceipts.add(key);
      else if (event.type === 'cost:attempt_settled' || !event.receiptPending) {
        lateDisposition = this.#treeReceipts.delete(key) && event.type === 'cost:usage_disposition';
      }
    }
    const hold = this.#dispatchHolds.get(runId);
    const abandonment = this.#abandoning.get(runId);
    const released = this.#releasedDispatchBases.get(runId);
    if (supportsHolds(version) && 'nodeId' in event && event.nodeId) {
      const entry = this.#dispatchAttempts.get(runId)?.get(event.nodeId)?.entry;
      entry?.observe(event);
      if (
        event.type === 'node:retrying' ||
        event.type === 'budget:paused' ||
        (event.type === 'budget:authorization' && event.authorization.state === 'paused')
      )
        released?.delete(event.nodeId);
    }
    if (abandonment !== undefined) {
      if (event.type !== 'run:cancelled' || event.sequenceNumber <= abandonment) corruptDispatch();
      this.#abandoning.delete(runId);
    }
    if (
      supportsHolds(version) &&
      ((this.#terminalRuns.has(runId) &&
        event.type !== 'cost:attempt_settled' &&
        !lateDisposition) ||
        (prior !== undefined && event.sequenceNumber <= prior.sequenceNumber) ||
        (event.type === 'run:started' && prior !== undefined))
    )
      corruptDispatch();
    if (event.type === 'run:dispatch_blocked') {
      if (!supportsHolds(version) || hold !== undefined) corruptDispatch();
      const unique = new Set<string>();
      const gates = this.#gates.get(runId);
      const unavailable = new Set(
        [...(gates?.values() ?? [])]
          .filter(
            (gate) => (gate.active && !isResolved(gate)) || (!gate.budget && isResolved(gate)),
          )
          .map((gate) => gate.nodeId),
      );
      for (const node of event.nodes) {
        const basis = released?.get(node.nodeId);
        const life = this.#dispatchAttempts.get(runId)?.get(node.nodeId);
        // Only the frozen definition can verify the authored timeout's exact
        // duration. History can prove prior entry/retry, reject a first-start
        // deadline, and preserve the once-recorded absolute deadline unchanged.
        if (
          unique.has(node.nodeId) ||
          this.#terminalNodes.get(runId)?.has(node.nodeId) === true ||
          this.#media.get(runId)?.has(node.nodeId) === true ||
          unavailable.has(node.nodeId) ||
          (node.startedSequenceNumber !== undefined
            ? life?.nodeType !== 'agent' ||
              life.attempt !== node.nextAttemptNumber ||
              life.nextRetry !== undefined ||
              life.entry?.startedSequenceNumber !== node.startedSequenceNumber ||
              !life.entry.unsent ||
              (node.deadlineAt !== undefined &&
                !(Date.parse(node.deadlineAt) > life.startedAtMs)) ||
              (life.deadlineEvidence !== undefined &&
                life.deadlineEvidence.deadlineAt !== node.deadlineAt)
            : node.nextAttemptNumber === 1
              ? life !== undefined || node.deadlineAt !== undefined
              : life?.nodeType !== 'agent' ||
                life.attempt !== node.nextAttemptNumber - 1 ||
                life.nextRetry !== node.nextAttemptNumber ||
                (node.deadlineAt !== undefined &&
                  !(Date.parse(node.deadlineAt) > life.startedAtMs)) ||
                (life.deadlineEvidence !== undefined &&
                  life.deadlineEvidence.deadlineAt !== node.deadlineAt)) ||
          (basis !== undefined &&
            (basis.startedSequenceNumber !== node.startedSequenceNumber ||
              basis.nextAttemptNumber !== node.nextAttemptNumber ||
              basis.deadlineAt !== node.deadlineAt))
        )
          corruptDispatch();
        if (life !== undefined) life.deadlineEvidence = { deadlineAt: node.deadlineAt };
        unique.add(node.nodeId);
      }
      this.#dispatchHolds.set(runId, copyHold(event));
    } else if (event.type === 'run:dispatch_released') {
      if (
        !supportsHolds(version) ||
        hold === undefined ||
        event.blockedSequenceNumber !== hold.sequenceNumber ||
        event.sequenceNumber <= hold.sequenceNumber
      )
        corruptDispatch();
      this.#dispatchHolds.delete(runId);
      if (event.disposition === 'abandon') {
        this.#abandoning.set(runId, event.sequenceNumber);
      } else {
        const bases = released ?? new Map<string, DispatchContinuationBasis>();
        for (const node of hold.nodes)
          bases.set(
            node.nodeId,
            Object.freeze({
              ...node,
              blockedSequenceNumber: hold.sequenceNumber,
              releasedSequenceNumber: event.sequenceNumber,
            }),
          );
        this.#releasedDispatchBases.set(runId, bases);
      }
    } else if (hold !== undefined) {
      // No durable progress while the old owner is parked, including gate decisions,
      // payment, a second hold, or terminal cancellation without the explicit release.
      corruptDispatch();
    } else if (event.type === 'node:started') {
      const basis = released?.get(event.nodeId);
      if (basis !== undefined) {
        if (
          basis.startedSequenceNumber !== undefined ||
          (event.attemptNumber ?? 1) !== basis.nextAttemptNumber
        )
          corruptDispatch();
        released?.delete(event.nodeId);
      }
      if (supportsHolds(version)) {
        const attempts =
          this.#dispatchAttempts.get(runId) ?? new Map<string, DispatchAttemptHistory>();
        this.#dispatchAttempts.set(runId, attempts);
        const life = attempts.get(event.nodeId);
        const attempt = event.attemptNumber ?? 1;
        const startedAtMs = Date.parse(event.timestamp);
        if (this.#terminalNodes.get(runId)?.has(event.nodeId) === true) corruptDispatch();
        if (life === undefined) {
          if (attempt !== 1 || !Number.isFinite(startedAtMs)) corruptDispatch();
          attempts.set(event.nodeId, {
            nodeType: event.nodeType,
            startedAtMs,
            attempt,
            ...(event.nodeType === 'agent'
              ? { entry: new PrivateAttemptEvidence(event.sequenceNumber) }
              : {}),
          });
        } else {
          if (
            life.nodeType !== event.nodeType ||
            life.nextRetry !== attempt ||
            attempt !== life.attempt + 1 ||
            !Number.isFinite(startedAtMs)
          )
            corruptDispatch();
          life.attempt = attempt;
          if (event.nodeType === 'agent')
            life.entry = new PrivateAttemptEvidence(event.sequenceNumber);
          delete life.nextRetry;
        }
      }
    } else if (event.type === 'node:retrying' && supportsHolds(version)) {
      const life = this.#dispatchAttempts.get(runId)?.get(event.nodeId);
      if (
        life === undefined ||
        life.attempt !== event.attemptNumber ||
        life.nextRetry !== undefined ||
        !event.error.retryable ||
        !Number.isSafeInteger(event.attemptNumber + 1)
      )
        corruptDispatch();
      life.nextRetry = event.attemptNumber + 1;
    } else if (
      event.type === 'node:completed' ||
      event.type === 'node:failed' ||
      event.type === 'node:skipped'
    ) {
      released?.delete(event.nodeId);
      this.#dispatchAttempts.get(runId)?.delete(event.nodeId);
    } else if (
      event.type === 'run:completed' ||
      event.type === 'run:failed' ||
      event.type === 'run:cancelled'
    ) {
      this.#releasedDispatchBases.delete(runId);
      this.#dispatchAttempts.delete(runId);
    }
  }

  #observeUnfinished(event: RunEvent): void {
    const { runId } = event;
    if (runId === undefined) return;
    if (
      (event.type === 'node:completed' ||
        event.type === 'node:failed' ||
        event.type === 'node:skipped') &&
      this.#media.get(runId)?.has(event.nodeId) &&
      (this.#unfinished.get(runId)?.size ?? 0) > 0
    )
      this.#recovered.add(runId);
    if (
      event.type !== 'cost:usage_pending' &&
      event.type !== 'cost:usage_disposition' &&
      event.type !== 'cost:attempt_settled'
    )
      return;
    if (event.invocation === undefined) return;
    const { nodeId, model, invocation } = event;
    const nodes = this.#unfinished.get(runId) ?? new Map<string, Set<string> | 'sent'>();
    const attempts = nodes.get(nodeId);
    if (attempts === 'sent') return;
    const key = JSON.stringify([
      model,
      invocation.producerId,
      invocation.ordinal,
      invocation.dispatchId,
      invocation.round,
      invocation.chainAttempt,
    ]);
    if (event.type === 'cost:usage_pending') {
      const pending = attempts ?? new Set<string>();
      pending.add(key);
      nodes.set(nodeId, pending);
      this.#unfinished.set(runId, nodes);
    } else if (attempts?.has(key)) {
      if (event.type === 'cost:attempt_settled' || event.disposition.kind === 'incomplete') {
        // A later refusal cannot undo an already observed charge or uncertainty.
        nodes.set(nodeId, 'sent');
      } else {
        attempts.delete(key);
        if (attempts.size === 0) nodes.delete(nodeId);
        if (nodes.size === 0) this.#recovered.delete(runId);
      }
    }
  }

  apply(event: RunEvent): GateTransition | undefined {
    this.#applyDispatchHistory(event);
    this.#observeUnfinished(event);
    if (event.type === 'budget:authorization') return this.#authority(event);
    if (event.type === 'budget:paused' || event.type === 'human_gate:paused')
      return this.#pause(event);
    if (event.type === 'human_gate:resumed') return this.#resume(event);
    if (event.type === 'media_job:submitted') {
      if (this.#terminalNodes.get(event.runId)?.has(event.nodeId) === true) return undefined;
      let media = this.#media.get(event.runId);
      if (media === undefined) {
        media = new Map();
        this.#media.set(event.runId, media);
      }
      media.set(event.nodeId, event);
      return undefined;
    }
    if (
      event.type === 'node:completed' ||
      event.type === 'node:failed' ||
      event.type === 'node:skipped'
    ) {
      this.#retireNode(event);
    }
    if (
      event.type === 'run:completed' ||
      event.type === 'run:failed' ||
      event.type === 'run:cancelled'
    )
      this.#terminalRuns.add(event.runId);
    return undefined;
  }
  pendingGates(runId: string): readonly PendingGateProjection[] {
    return Object.freeze(
      [...(this.#gates.get(runId)?.values() ?? [])]
        .filter((g) => g.active && !isResolved(g))
        .map(snapshot),
    );
  }
  resolvedGateIds(runId: string, kind: 'all' | 'budget' = 'all'): readonly string[] {
    return Object.freeze(
      [...(this.#gates.get(runId)?.values() ?? [])]
        .filter((gate) => isResolved(gate) && (kind === 'all' || gate.budget))
        .map((gate) => gate.gateId),
    );
  }
  pendingMediaJobs(runId: string): readonly MediaJobSubmittedEvent[] {
    return Object.freeze([...(this.#media.get(runId)?.values() ?? [])]);
  }
  budgetRejections(runId: string): readonly Pick<Identity, 'nodeId' | 'gateId'>[] {
    return Object.freeze(
      [...(this.#gates.get(runId)?.values() ?? [])]
        .filter(
          (g) =>
            g.budget && (g.authorityDecision?.decision ?? g.humanDecision?.decision) === 'rejected',
        )
        .map((g) => Object.freeze({ nodeId: g.nodeId, gateId: g.gateId })),
    );
  }
  /** The actual state-bearing suspension, separate from gate and media histories. */
  pendingDispatchHold(runId: string): RunDispatchBlockedEvent | undefined {
    const hold = this.#dispatchHolds.get(runId);
    return hold === undefined ? undefined : copyHold(hold);
  }
  /** Continue is not itself a node start: retain exact state until its start/settlement. */
  releasedDispatchBasis(runId: string): readonly DispatchContinuationBasis[] {
    return Object.freeze([...(this.#releasedDispatchBases.get(runId)?.values() ?? [])]);
  }
  /** A release is insufficient if a later send may have entered, including an official refusal. */
  unsafeReleasedDispatch(runId: string): boolean {
    const version = this.#contractVersions.get(runId);
    if (!supportsHolds(version)) return false;
    // A sibling may have consumed its release or started independently before
    // the interruption. A pending question cannot authorize restarting it.
    const bases = this.#releasedDispatchBases.get(runId);
    const held = new Set(this.#dispatchHolds.get(runId)?.nodes.map((node) => node.nodeId));
    const pending = new Set(this.pendingGates(runId).map((gate) => gate.nodeId));
    const answered = new Set(
      [...(this.#gates.get(runId)?.values() ?? [])]
        .filter((gate) => !gate.budget && isResolved(gate))
        .map((gate) => gate.nodeId),
    );
    for (const [id, life] of this.#dispatchAttempts.get(runId) ?? []) {
      if (
        // Only the tree host can rejoin this exact bound child attempt.
        (version === CATALOG_ADMISSION_VERSIONS.composition && life.nodeType === 'subworkflow') ||
        held.has(id) ||
        pending.has(id) ||
        answered.has(id) ||
        this.#terminalNodes.get(runId)?.has(id)
      )
        continue;
      const basis = bases?.get(id);
      if (!basis) return true;
      if (basis.startedSequenceNumber !== undefined) {
        if (life.entry?.startedSequenceNumber !== basis.startedSequenceNumber || !life.entry.unsent)
          return true;
      } else if (life.nextRetry !== basis.nextAttemptNumber) return true;
    }
    return false;
  }
  assertReplayComplete(runId: string): void {
    if (this.#abandoning.has(runId)) corruptDispatch();
  }
  isResumable(runId: string): boolean {
    this.assertReplayComplete(runId);
    // The recorded rejection already decided this private run. Allow the
    // existing fenced terminal repair even when another question survives.
    if (
      this.#contractVersions.get(runId) === CATALOG_ADMISSION_VERSIONS.textData &&
      !this.#dispatchHolds.has(runId) &&
      this.budgetRejections(runId).length
    )
      return false;
    return (
      !this.#terminalRuns.has(runId) &&
      (this.pendingDispatchHold(runId) !== undefined ||
        this.releasedDispatchBasis(runId).length > 0 ||
        this.pendingGates(runId).length > 0 ||
        this.pendingMediaJobs(runId).length > 0 ||
        (this.#contractVersions.get(runId) === CATALOG_ADMISSION_VERSIONS.composition &&
          [...(this.#dispatchAttempts.get(runId)?.values() ?? [])].some(
            (life) => life.nodeType === 'subworkflow',
          )) ||
        (this.#recovered.has(runId) && (this.#unfinished.get(runId)?.size ?? 0) > 0))
    );
  }
}
