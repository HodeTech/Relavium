/**
 * Checkpoint/resume (1.R) — the read-side that reconstructs a run's state from its persisted event
 * stream so a run interrupted (a crash, or suspended at a human gate) can resume without re-running the
 * work already done. There is **no checkpoint table** — the {@link CheckpointState} is *derived* from the
 * ordered `run_events` the {@link RunStore} already persists (ADR-0003; execution-model.md §5). The real
 * SQLite/cloud-backed `Checkpointer` is Phase-2/CLI; 1.R ships the in-memory reference
 * ({@link createInMemoryHost}).
 *
 * Reconstruction is a **pure replay**: walk the events in order and fold each into per-node state.
 * Crucially, a node that emitted `node:started` but no terminal event (it was running when the process
 * died) is simply ABSENT from {@link CheckpointState.nodeStates} — so the rehydrating engine seeds it
 * `pending` and re-runs it. A half-run EXTERNAL side effect is RECORDED by the effect journal (ADR-0080) —
 * every effectful dispatch is bracketed by a durable prepare/settle — but the resume GATE that would read
 * those records and refuses the re-run runs before anything is scheduled (`RunExecution`), so a node whose
 * prior attempt left an effect unresolved is NOT re-run — the run fails `effect_needs_attention` instead.
 * A `condition`'s `selected` branch is restored from
 * `node:completed.selected` so a selected branch mid-flight at the crash re-runs rather than being
 * wrongly skip-propagated; the dimmed branches are restored from `node:skipped`.
 */

import type {
  BudgetAllowanceState,
  GateTransition,
  ExecutionMode,
  LlmProviderId,
  MediaBilledModality,
  RunEvent,
  RunDispatchBlockedEvent,
  DispatchContinuationBasis,
  RunStatus,
} from '@relavium/shared';

import {
  CATALOG_ADMISSION_VERSIONS,
  CorruptRunEventError,
  UsageCoverageFold,
  type UsageCoverageSnapshot,
  RunSuspensionReducer,
  RunSuspensionCorruptionError,
} from '@relavium/shared';

import type { GateRequest, NodeFailure } from './node-executor.js';
import { NodeLifeClockReducer, type NodeLifeClock } from './node-life-clock.js';

/** The schema version of the *derivation* (not a stored blob) — lets a later engine refuse/migrate it. */
export const CHECKPOINT_SCHEMA_VERSION = 3;

/** The reconstructed terminal-or-paused state of one vertex (a still-running vertex is omitted — re-run). */
export interface CheckpointNodeState {
  readonly status: 'completed' | 'failed' | 'skipped' | 'paused';
  /** The node output, for a `completed` vertex (incl. a resumed gate's decision payload). */
  readonly output?: unknown;
  /** Only a durable agent completion can carry proof of delivery. Gate payloads never supply it. */
  readonly evidence?: import('@relavium/shared').WorkflowAttemptEvidence;
  /** The failure, for a `failed` vertex. */
  readonly error?: NodeFailure;
  /** A `completed` `condition`'s selected immediate target ids — restores `selectedTargets` on resume. */
  readonly selectedTargets?: readonly string[];
}

/** A gate still awaiting a decision at the checkpoint — the run resumes by applying a `GateDecision`. */
export interface CheckpointPendingGate {
  readonly gateId: string;
  readonly nodeId: string;
  /** True for a budget gate, so a rejected decision can still fail the run on resume. */
  readonly isBudgetGate: boolean;
  /** Frozen scalar quote, or explicit legacy state; this never restores live dispatch authority. */
  readonly allowance?: BudgetAllowanceState;
  /**
   * The gate's ABSOLUTE deadline, when one was configured (`CR-22`).
   *
   * Both this and {@link timeoutAction} were already on the durable `human_gate:paused` event — its schema
   * says in as many words that they ride there "so a Phase-2 crash-resume can re-arm the timer from the
   * persisted log". The fold simply dropped them, so a rehydrated run lost the deadline of every gate it did
   * not resume, and the loss was silent. Absolute rather than remaining, deliberately: a duration would
   * restart on each resume, which is the defect, and an absolute instant is what the event already carries.
   */
  readonly expiresAt?: string;
  /** What the engine does when {@link expiresAt} passes — carried with it, since one is inert without the other. */
  readonly timeoutAction?: GateRequest['timeoutAction'];
  /**
   * The gate's AUTHORED duration, carried so the re-armed remaining time can be clamped from ABOVE.
   *
   * `expiresAt` is an instant written by one process and differenced against another's clock. A resuming
   * process running BEHIND the one that parked the gate computes a remaining time LONGER than the author
   * ever granted — measured at an hour of skew, a 1 000 ms gate re-armed at 3 601 000 ms. `Math.max(0, …)`
   * only guards the other direction. This bounds it: whatever the clocks disagree about, a gate never waits
   * longer than it was authored to.
   */
  readonly timeoutMs?: number;
}

/**
 * An async media-generation job still in flight at the checkpoint (1.AG, ADR-0045 §2-3). The run resumes by
 * **re-polling** the persisted opaque `jobId` (re-attach), NEVER re-submitting. Keyed by `nodeId` in the
 * fold — one in-flight job per node, latest `media_job:submitted` wins. Carries everything a re-attach needs.
 */
export interface CheckpointPendingMediaJob {
  readonly nodeId: string;
  /** The Relavium-opaque job id to re-poll (never the vendor operation-name). */
  readonly jobId: string;
  readonly provider: LlmProviderId;
  readonly model: string;
  readonly modality: MediaBilledModality;
  /** ISO-8601 submit time and absolute deadline; on resume `now > deadlineAt` short-circuits a doomed re-poll. */
  readonly startedAt: string;
  readonly deadlineAt: string;
  /**
   * The money basis FROZEN at submit time ([ADR-0074](../../../../docs/decisions/0074-durable-conservative-budget-commitments.md) §3):
   * the authored billed volume, and the amount the admission actually reserved.
   *
   * Both absent ⇒ a LEGACY row written before §3. Resume then has to re-derive the volume from the workflow
   * definition and re-price from the current catalog — which is exactly what §3 stops doing, because a node edit
   * or a price change between submission and resume would otherwise move a commitment the provider had already
   * accepted. A legacy job is therefore handled fail-closed rather than trusted.
   */
  readonly units?: number;
  readonly acceptedCostMicrocents?: number;
}

/** The derived state a rehydrating run is rebuilt from — never a persisted blob (reconstructed from rows). */
export interface CheckpointState {
  readonly cumulativeUnpricedCalls?: number;
  readonly usageCoverage?: UsageCoverageSnapshot;
  /** Unfinished vertices whose prior provider-managed calls cannot safely be repeated. */
  readonly providerManagedDispatches?: readonly string[];
  /** Incomplete or unacknowledged provider calls on an unfinished node (ADR-0211). */
  readonly unresolvedDispatches?: readonly string[];
  readonly schemaVersion: number;
  readonly runStatus: RunStatus;
  readonly failureCode?: Extract<RunEvent, { type: 'run:failed' }>['error']['code'];
  /** The surrogate `workflows.id` UUID from `run:started` — resume refuses a different workflow (identity guard). */
  readonly workflowId: string;
  /** `run:started.timestamp` as epoch ms — the resumed run keeps measuring `durationMs` from the ORIGINAL
   *  start, so a terminal event reports total wall-clock across the pre- and post-resume segments. */
  readonly startedAtMs: number;
  /**
   * What the run was ADMITTED with
   * ([ADR-0083](../../../../docs/decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §5).
   *
   * `run:started` is the authoritative record — the ordered durable log ADR-0078 built — and the fold
   * already reads that event, so carrying these needs no new port and no new persisted state. A resume
   * verifies the caller's copies against them rather than trusting what it was handed; a host that passes
   * something different learns it instead of being silently overridden.
   *
   * `admittedInputs` carries a `secret`-typed value already MASKED to `{ secret: true, ref }` — the event
   * masks at emit time, so a credential was never in the log to fold.
   */
  readonly admittedInputs: Readonly<Record<string, unknown>>;
  readonly executionMode: ExecutionMode;
  /** Durable admission event (ADR-0195); absent for historical unmarked runs. */
  readonly catalogAdmissionVersion?: number;
  readonly parentRunId?: string;
  /** V3 outstanding child calls rejoin the recorded dispatch. */
  readonly childWaits?: ReadonlyMap<string, number>;
  /** Exact admission suspension, if still held; never a synthetic gate or job. */
  readonly pendingDispatchHold?: RunDispatchBlockedEvent;
  /** Continued dispatches not yet started/settled, with their original attempt and deadline. */
  readonly unsafeReleasedDispatch?: true;
  readonly releasedDispatchBasis?: readonly DispatchContinuationBasis[];
  /** Per-vertex settled/paused state; a vertex absent here is `pending` (never started, or running at crash). */
  readonly nodeStates: ReadonlyMap<string, CheckpointNodeState>;
  /** Convenience projection of the `completed` vertices (the engine derives `pending` from the plan). */
  readonly completedNodeIds: readonly string[];
  /** Gates still pending a decision — the run is resumable via `engine.resume(runId, gateId, decision)`. */
  readonly pendingGates: readonly CheckpointPendingGate[];
  /** Recorded budget rejection remains fatal when an eligible sibling triggers crash-resume. */
  readonly budgetRejections: readonly Pick<CheckpointPendingGate, 'nodeId' | 'gateId'>[];
  /** Async media jobs in flight at the checkpoint — the run resumes by re-polling each (re-attach, ADR-0045 §3). */
  readonly pendingMediaJobs: readonly CheckpointPendingMediaJob[];
  /** Logical first-start bases derived from the same validated gate transitions, not a stored clock. */
  readonly nodeLifeClocks: ReadonlyMap<string, NodeLifeClock>;
  /** A crash after approval but before its next start must preserve that one continuation's basis. */
  readonly pendingBudgetContinuationNodeIds: readonly string[];
  /** Gate ids ALREADY resolved (a `human_gate:resumed` was persisted) — so re-delivering a decision after a
   *  reconnect is an idempotent no-op rather than advancing the run twice (execution-model.md §gate). */
  readonly resolvedGateIds: readonly string[];
  /** Kind evidence for operator idempotency; absence on an external checkpoint proves no budget kind. */
  readonly resolvedBudgetGateIds?: readonly string[];
  /** The highest persisted `sequenceNumber` — the resumed run seeds its counter to this + 1 (gap-free). */
  /** Latest durable private event time. A resumed clock must not precede it. */
  readonly privateClockFloorMs?: number;
  readonly lastSequenceNumber: number;
  /** Running token totals (summed from `node:completed`), restored so a resumed run's `run:completed` totals stay correct. */
  readonly totalInputTokens: number;
  readonly totalOutputTokens: number;
  /**
   * The run-wide realized cost (integer micro-cents), restored on resume so post-resume spend keeps
   * accumulating against a cap that remembers what already went out.
   *
   * **The fold is `Math.max` over every durable ABSOLUTE total that is folded here**:
   * `node:completed.cumulativeCostMicrocents`, `node:failed.cumulativeCostMicrocents`, and — since
   * [ADR-0076](../../../../docs/decisions/0076-durable-per-attempt-realized-cost-ledger.md) —
   * `cost:attempt_settled.cumulativeCostMicrocents`. Budget pause observations, both `budget:paused` and
   * `budget:authorization` in its paused state, contribute their `spentMicrocents` the same way.
   * Each is read immediately after its own increment, so each is a true
   * run-wide total at that instant and the largest is the engine's real total, whatever order the rows landed
   * in.
   *
   * **`run:failed` / `run:cancelled` carry the field but are NOT folded here**, and that is deliberate rather
   * than an oversight — the engine states it at the emit site. A run terminal is the last event of the run, so
   * a restored total that omitted it would only ever be read by a resume that cannot happen. Named because the
   * field list above reads like it should include them.
   *
   * **Neither obvious alternative works, and one of them under-counts silently:**
   *
   * - SUMMING `cost:attempt_settled.costMicrocents` into this field double-counts, because a node terminal's
   *   snapshot already contains the attempts it covers.
   * - Summing the attempts into a SEPARATE accumulator and taking the max of the two families under-counts.
   *   The families cover different money — a media node writes a snapshot and emits no attempt row at all —
   *   so whenever earlier media spend is the larger figure, every attempt made after the last node boundary
   *   is silently dropped. That is exactly the crash-mid-agent-loop case the ledger exists for.
   *
   * The `Math.max` reasoning {@link conservativeCostMicrocents} rejects does not carry here: it was rejected
   * there only because a future deliberate release would DECREASE the conservative total. Realized spend has
   * no release and is monotonic by construction.
   *
   * (`cost:updated` is also folded when present, but it is streamed, not persisted, so it never appears in a
   * real durable log.)
   */
  /**
   * How many node dispatches this run has made — one per `node:started`
   * ([ADR-0086](../../../../docs/decisions/0086-absolute-admission-ceilings-on-authored-values.md) §4).
   *
   * **Folded from the durable log because no in-memory counter can answer it.** ADR-0040 defines two
   * `attemptNumber` families that "do not join", and ADR-0080 records that `retryCount` resets to 1 on a
   * crash-resume and again on a budget approval. A durable event does not reset: every attempt emits exactly
   * one `node:started` (the first from `#step`, each re-dispatch from the retry loop), persisted before
   * delivery. So the cap survives a resume, an approval and a cross-process handover — which is the whole
   * reason it needed its own definition rather than reusing one of theirs.
   *
   * **Adding it carries no migration obligation**, and that is a property of this type rather than luck:
   * {@link CHECKPOINT_SCHEMA_VERSION} versions the DERIVATION, not a stored blob — a `CheckpointState` is
   * always rebuilt by replaying the durable log (`reconstructCheckpointState(store.eventsFor(runId))`) and
   * is never persisted. An "old checkpoint missing this field" therefore cannot exist: a run recorded before
   * this field existed is folded by today's code from events that already carry everything it needs.
   */
  readonly nodeDispatches: number;
  readonly cumulativeCostMicrocents: number;
  /**
   * The run-wide durable **conservative** total (integer micro-cents) — money a provider may already have billed
   * for an attempt that returned no trustworthy usage ([ADR-0074](../../../../docs/decisions/0074-durable-conservative-budget-commitments.md) §1/§2).
   *
   * Kept strictly apart from {@link cumulativeCostMicrocents}: this is an ESTIMATE, never realized spend, so it
   * consumes cap capacity without ever inflating a reported actual cost. Restored on resume so the first
   * post-resume pre-egress check projects against a cap that has NOT forgotten it — otherwise a crash reopens a
   * strict cap against money that may already be owed, which is the bypass ADR-0074 exists to close.
   *
   * Folded as a SUM of `budget:estimate_committed.estimateMicrocents`. Three candidate folds, and the reasoning
   * matters because two of them look fine:
   *
   * - **last-wins** over the event's `cumulativeConservativeMicrocents` is WRONG. The engine assigns
   *   `sequenceNumber` after an `await` and states that concurrent events have no canonical order, so under a
   *   `fan_out` the lower `seq` can carry the higher cumulative — restoring the last one would hand already-owed
   *   money back to the cap as headroom.
   * - **`Math.max`** over those snapshots is, in fact, order-independent and correct TODAY: each snapshot is read
   *   immediately after its own increment, so the largest one is always the true running total. It is not chosen
   *   only because it stops being correct the moment §1's deliberate release DECREASES the total.
   * - **the sum of deltas** is correct in both worlds, so it is what the contract prescribes.
   *
   * The canonical statement lives in
   * [sse-event-schema.md](../../../../docs/reference/contracts/sse-event-schema.md).
   */
  readonly conservativeCostMicrocents: number;
}

/**
 * The read port that reconstructs a run's {@link CheckpointState} from persisted rows. Returns
 * `undefined` for a run with no `run:started` (unknown / never-persisted). 1.N's {@link RunStore} is
 * write+enumerate only; this is the 1.R read side, kept a separate port (single responsibility).
 */
export interface Checkpointer {
  load: (runId: string) => Promise<CheckpointState | undefined>;
}

/** The mutable fold accumulator, threaded through the per-category appliers below. */
interface ReconAccumulator {
  readonly childWaits: Map<string, number>;
  parentRunId?: string;
  runId: string;
  started: boolean;
  workflowId: string;
  startedAtMs: number;
  admittedInputs: Readonly<Record<string, unknown>>;
  executionMode: ExecutionMode;
  runStatus: RunStatus;
  lastSequenceNumber: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  nodeDispatches: number;
  cumulativeCostMicrocents: number;
  conservativeCostMicrocents: number;
  readonly nodeStates: Map<string, CheckpointNodeState>;
  readonly suspensions: RunSuspensionReducer;
  readonly nodeLife: NodeLifeClockReducer;
}

const RUN_STATUS_BY_EVENT: Partial<Record<RunEvent['type'], RunStatus>> = {
  'run:paused': 'paused',
  'run:completed': 'completed',
  'run:failed': 'failed',
  'run:cancelled': 'cancelled',
};

/** Run-level lifecycle: capture start identity/clock and fold the run status. */
function applyRunEvent(acc: ReconAccumulator, event: RunEvent): void {
  if (event.type === 'run:started') {
    acc.started = true;
    if (event.parentRunId !== undefined) acc.parentRunId = event.parentRunId;
    acc.runId = event.runId;
    acc.workflowId = event.workflowId;
    acc.startedAtMs = Date.parse(event.timestamp);
    acc.admittedInputs = event.inputs;
    acc.executionMode = event.executionMode;
    acc.runStatus = 'running';
    return;
  }
  if (event.type === 'run:dispatch_blocked') {
    acc.runStatus = 'paused';
    return;
  }
  if (event.type === 'run:dispatch_released' && event.disposition === 'continue') {
    acc.runStatus =
      acc.suspensions.pendingGates(event.runId).length > 0 ||
      acc.suspensions.pendingMediaJobs(event.runId).length > 0
        ? 'paused'
        : 'running';
    return;
  }
  const status = RUN_STATUS_BY_EVENT[event.type];
  if (status !== undefined) {
    acc.runStatus = status;
  }
}

/** Node-level settlements: completed (+ branch selection, token tally), failed, skipped. */
function applyNodeEvent(acc: ReconAccumulator, event: RunEvent): void {
  switch (event.type) {
    case 'node:completed':
      acc.nodeStates.set(event.nodeId, {
        status: 'completed',
        output: event.output,
        ...(event.evidence ? { evidence: event.evidence } : {}),
        ...(event.selected === undefined ? {} : { selectedTargets: event.selected }),
      });
      acc.totalInputTokens += event.tokensUsed.input;
      acc.totalOutputTokens += event.tokensUsed.output;
      // Restore the run-wide cumulative cost from the durable node boundary (cost:updated is streamed, not
      // persisted, so it is otherwise lost on a plain-human-gate / crash resume). `Math.max` keeps it
      // monotonic and order-independent — it reconciles with the `budget:paused.spentMicrocents` restore
      // (applyGateEvent) regardless of which durable cost source has the higher sequence number.
      if (event.cumulativeCostMicrocents !== undefined) {
        acc.cumulativeCostMicrocents = Math.max(
          acc.cumulativeCostMicrocents,
          event.cumulativeCostMicrocents,
        );
      }
      break;
    case 'node:failed':
      acc.nodeStates.set(event.nodeId, {
        status: 'failed',
        error: {
          code: event.error.code,
          message: event.error.message,
          retryable: event.error.retryable,
        },
      });
      // The SAME durable cost restore as `node:completed` above, which this arm was missing (#W15-6). A node
      // that failed can still have SPENT: a paid media job billed provider-side before the failure, or a
      // provider call that returned usage and then failed downstream. `cost:updated` is streamed, never
      // persisted, so this snapshot is the only durable carrier — and a resume that skips it restores a
      // cumulative that has forgotten real spend, handing the cap headroom it does not have.
      if (event.cumulativeCostMicrocents !== undefined) {
        acc.cumulativeCostMicrocents = Math.max(
          acc.cumulativeCostMicrocents,
          event.cumulativeCostMicrocents,
        );
      }
      break;
    case 'node:skipped':
      acc.nodeStates.set(event.nodeId, { status: 'skipped' });
      break;
    case 'node:started':
      // Non-state-bearing for `nodeStates` — a node running at the crash is deliberately ABSENT so the
      // rehydrating engine seeds it `pending` and re-runs it. But it IS the run's dispatch counter
      // (ADR-0086 §4): one event per attempt, durable, so the count survives the resume that resets every
      // in-memory retry counter.
      acc.nodeDispatches += 1;
      break;
    default:
      // node:retrying is a non-terminal retry attempt (1.S/ADR-0040 — the terminal is a later
      // node:failed/node:completed) and bears no state here. Its re-dispatch emits its own `node:started`,
      // which is what the counter above reads, so counting it too would double every retry.
      break;
  }
}

/**
 * Async media-job lifecycle (ADR-0045 §2-3): a `media_job:submitted` PARKS the node (a non-terminal
 * suspension) and records the job keyed by `nodeId` (latest submit replaces — a node-retry re-dispatch
 * mints a fresh job for the same node). The terminal clear lives in {@link applyNodeEvent}.
 */
function applyMediaJobEvent(acc: ReconAccumulator, event: RunEvent): void {
  if (event.type !== 'media_job:submitted') {
    return;
  }
  // Defensive: never resurrect a node that has already SETTLED. The emit-order invariant (a submit precedes
  // its node's terminal) holds, so this is belt-and-suspenders — but it makes the fold order-independent, so
  // a stale/duplicate submit folded after a node:completed/failed/skipped cannot re-park the node or re-add a
  // cleared entry.
  const settled = acc.nodeStates.get(event.nodeId)?.status;
  if (settled === 'completed' || settled === 'failed' || settled === 'skipped') {
    return;
  }
  acc.nodeStates.set(event.nodeId, { status: 'paused' });
}

/** Apply only a new gate transition; identified historical duplicates never touch node output. */
function applyGateEvent(acc: ReconAccumulator, transition: GateTransition | undefined): void {
  if (transition === undefined || !acc.started) return;
  const gate = transition.gate;
  if (gate.runId !== acc.runId) throw new RunSuspensionCorruptionError('gate_identity_conflict');
  if (transition.kind === 'paused') {
    acc.nodeStates.set(gate.nodeId, { status: 'paused' });
  } else if (transition.kind === 'human_decided') {
    const event = transition.event;
    acc.nodeStates.set(gate.nodeId, {
      status: 'completed',
      output: event.payload === undefined ? { decision: event.decision } : event.payload,
    });
  } else if (transition.decision === 'approved') {
    // Approval belongs to the live owner only. Crash replay resets to pending with no allowance.
    acc.nodeStates.delete(gate.nodeId);
  } else {
    acc.nodeStates.set(gate.nodeId, {
      status: 'failed',
      error: {
        code: 'budget_exceeded',
        message: 'budget authorization was rejected',
        retryable: false,
      },
    });
  }
}

/**
 * Pure deterministic reconstruction: fold the ordered event stream into a {@link CheckpointState},
 * refusing contradictory gate histories. The caller passes events in persisted
 * (sequence) order; this does not re-sort (the store/bus already guarantee order). The per-category
 * appliers ({@link applyRunEvent} / {@link applyNodeEvent} / {@link applyGateEvent}) keep this fold flat.
 */
export function reconstructCheckpointState(
  events: Iterable<RunEvent>,
): CheckpointState | undefined {
  const reconstructor = createCheckpointReconstructor();
  for (const event of events) reconstructor.apply(event);
  return reconstructor.finish();
}

/** Marked admission is a contiguous, single-run prefix. */
function verifyReplayAdmissionEvent(
  acc: ReconAccumulator,
  event: RunEvent,
  eventCount: number,
  catalogAdmissionVersion: number | undefined,
): number | undefined {
  if (
    (catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition ||
      (event.type === 'run:admission_contract' &&
        event.version === CATALOG_ADMISSION_VERSIONS.composition)) &&
    event.type.startsWith('run:') &&
    ('parentRunId' in event ? event.parentRunId : undefined) !== acc.parentRunId
  )
    throw new CorruptRunEventError(
      acc.runId,
      event.sequenceNumber,
      event.type,
      new Error('The nested run parent changed.'),
    );
  if (catalogAdmissionVersion !== undefined && event.runId !== acc.runId)
    throw new CorruptRunEventError(
      acc.runId,
      event.sequenceNumber,
      event.type,
      new Error('a marked dispatch history cannot contain another run identity'),
    );
  if (event.type === 'run:admission_contract') {
    if (
      eventCount !== 1 ||
      !acc.started ||
      acc.runId !== event.runId ||
      acc.lastSequenceNumber !== 0 ||
      event.sequenceNumber !== 1 ||
      !Number.isSafeInteger(event.version) ||
      event.version < 1 ||
      catalogAdmissionVersion !== undefined
    )
      throw new CorruptRunEventError(
        event.runId,
        event.sequenceNumber,
        event.type,
        new Error('the admission contract must be the contiguous event after the run start'),
      );
    return event.version;
  } else if (event.type === 'run:started' && catalogAdmissionVersion !== undefined) {
    throw new CorruptRunEventError(
      event.runId,
      event.sequenceNumber,
      event.type,
      new Error('the admission contract cannot be followed by a second run start'),
    );
  }
  return catalogAdmissionVersion;
}

export function createCheckpointReconstructor(): {
  readonly apply: (event: RunEvent) => void;
  readonly finish: () => CheckpointState | undefined;
} {
  const coverage = new UsageCoverageFold();
  const providerManagedByNode = new Map<string, Set<string>>();
  const unresolvedByNode = new Map<string, Set<string>>();
  const acc: ReconAccumulator = {
    started: false,
    runId: '',
    workflowId: '',
    startedAtMs: 0,
    // A log with no `run:started` yields these defaults, and the caller of `reconstructCheckpointState`
    // already refuses such a log (`started` is false) — so they are never read, only well-typed.
    admittedInputs: {},
    executionMode: 'local',
    runStatus: 'running',
    lastSequenceNumber: -1,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    nodeDispatches: 0,
    cumulativeCostMicrocents: 0,
    conservativeCostMicrocents: 0,
    childWaits: new Map(),
    nodeStates: new Map(),
    suspensions: new RunSuspensionReducer(),
    nodeLife: new NodeLifeClockReducer(),
  };

  let catalogAdmissionVersion: number | undefined;
  let failureCode: CheckpointState['failureCode'];
  let clockFloor = Number.NEGATIVE_INFINITY;
  let eventCount = 0;
  let ledgerUnpricedCalls = 0;
  let snapshotUnpricedCalls = 0;
  const apply = (event: RunEvent): void => {
    catalogAdmissionVersion = verifyReplayAdmissionEvent(
      acc,
      event,
      eventCount,
      catalogAdmissionVersion,
    );
    eventCount++;
    if (event.type === 'run:failed') failureCode = event.error.code;
    if (
      event.type === 'run:started' ||
      catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.textData ||
      catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition
    )
      clockFloor = Math.max(clockFloor, Date.parse(event.timestamp));
    if (event.type === 'cost:attempt_settled' && event.priced === false) ledgerUnpricedCalls++;
    snapshotUnpricedCalls = Math.max(snapshotUnpricedCalls, event.cumulativeUnpricedCalls ?? 0);
    // Only the coverage fold can accept a disposition for a live invocation. Its
    // identity includes owner, node, model, dispatch, round and chain attempt. A stale refusal
    // after a settlement (or an incomplete disposition) cannot clear the fence.
    const dispositionMatched =
      event.type === 'cost:usage_disposition'
        ? coverage.disposition(
            event.model,
            event.invocation,
            event.disposition,
            event.receiptPending,
            event,
          )
        : false;
    if (event.type !== 'cost:usage_disposition') coverage.apply(event);
    if (event.type === 'cost:usage_pending') {
      const key = JSON.stringify([event.invocation.producerId, event.invocation.ordinal]);
      const pending = event.providerManaged === true ? providerManagedByNode : unresolvedByNode;
      const attempts = pending.get(event.nodeId) ?? new Set<string>();
      attempts.add(key);
      pending.set(event.nodeId, attempts);
    } else if (
      event.type === 'cost:usage_disposition' &&
      dispositionMatched &&
      (event.disposition.kind === 'not_invoked' || event.disposition.kind === 'official_refusal')
    ) {
      // A charge acknowledges money, not delivery of a result. Restarting a paid
      // node after settlement but before its durable terminal would pay twice.
      const key = JSON.stringify([event.invocation.producerId, event.invocation.ordinal]);
      for (const pending of [unresolvedByNode, providerManagedByNode]) {
        const attempts = pending.get(event.nodeId);
        attempts?.delete(key);
        if (attempts?.size === 0) pending.delete(event.nodeId);
      }
    } else if (
      event.type === 'media_job:submitted' ||
      event.type === 'node:completed' ||
      event.type === 'node:failed' ||
      event.type === 'node:skipped'
    ) {
      // A durable accepted job now owns this node. Only its status may be read.
      providerManagedByNode.delete(event.nodeId);
      unresolvedByNode.delete(event.nodeId);
    }
    acc.lastSequenceNumber = Math.max(acc.lastSequenceNumber, event.sequenceNumber);
    if (event.type === 'cost:updated') {
      acc.cumulativeCostMicrocents = event.cumulativeCostMicrocents; // already a running total
    }
    if (event.type === 'budget:estimate_committed') {
      // SUM the per-commitment delta (ADR-0074 §2) — never a LAST-WINS read of the event's own
      // `cumulativeConservativeMicrocents`, whose seq order is not guaranteed under a `fan_out` and could restore
      // a LOWER total. (`Math.max` over those snapshots would also be correct today; the sum is what survives
      // §1's future release. See the field's doc for the full comparison.)
      acc.conservativeCostMicrocents += event.estimateMicrocents;
    }
    if (event.type === 'cost:attempt_settled') {
      // `Math.max` over the event's ABSOLUTE cumulative — the same fold `node:completed` / `node:failed` use
      // two arms above, and deliberately NOT the sum-of-deltas its conservative sibling uses. Three things
      // make that the right choice, and two plausible alternatives are wrong:
      //
      // - SUMMING `costMicrocents` into this field DOUBLE-COUNTS: a node terminal's snapshot already contains
      //   the attempts it covers, and both write here.
      // - Summing into a SEPARATE accumulator and taking the max at the end UNDER-counts, which is subtler.
      //   The two families cover different money: a media node writes a snapshot and emits no attempt row at
      //   all, so `max(snapshots, sum(attempts))` silently drops every attempt made after the last boundary
      //   whenever earlier media spend is the larger number.
      // - `Math.max` over absolute totals has neither failure. The producer reads this counter AFTER folding
      //   this attempt into it, so the value is a true run-wide total at that instant, exactly like a node
      //   boundary's — and the largest one seen is the engine's real total no matter what order the rows land
      //   in.
      //
      // ADR-0074 §2 rejected `Math.max` for the CONSERVATIVE total, and that reasoning does not carry: it was
      // rejected only because a future deliberate release would DECREASE that total. Realized spend has no
      // release and is monotonic by construction.
      acc.cumulativeCostMicrocents = Math.max(
        acc.cumulativeCostMicrocents,
        event.cumulativeCostMicrocents,
      );
    }
    let transition: GateTransition | undefined;
    try {
      transition = acc.suspensions.apply(event);
      if (event.type === 'run:dispatch_blocked') {
        // A settled or separately paused node cannot be a newly runnable dispatch.
        for (const node of event.nodes) {
          if (acc.nodeStates.has(node.nodeId))
            throw new RunSuspensionCorruptionError('dispatch_hold_conflict');
        }
      }
    } catch (cause) {
      if (!(cause instanceof RunSuspensionCorruptionError)) throw cause;
      throw new CorruptRunEventError(
        event.runId ?? acc.runId,
        event.sequenceNumber,
        event.type,
        cause,
      );
    }
    applyRunEvent(acc, event);
    if (catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition) {
      if (event.type === 'node:started' && event.nodeType === 'subworkflow') {
        if (
          acc.childWaits.has(event.nodeId) ||
          acc.nodeStates.has(event.nodeId) ||
          (event.attemptNumber ?? 1) !== 1
        )
          throw new CorruptRunEventError(
            acc.runId,
            event.sequenceNumber,
            event.type,
            new Error('Repeated child dispatch.'),
          );
        acc.childWaits.set(event.nodeId, 1);
      } else if (
        event.type === 'node:completed' ||
        event.type === 'node:failed' ||
        event.type === 'node:skipped'
      )
        acc.childWaits.delete(event.nodeId);
    }
    applyNodeEvent(acc, event);
    applyMediaJobEvent(acc, event);
    acc.nodeLife.apply(event, transition);
    applyGateEvent(acc, transition);
    // A tree gate reports the limiting owner's projection. This run's
    // own money comes only from its own usage, step and terminal rows.
    if (catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition) return;
    if (event.type === 'budget:paused') {
      acc.cumulativeCostMicrocents = Math.max(acc.cumulativeCostMicrocents, event.spentMicrocents);
    } else if (event.type === 'budget:authorization' && event.authorization.state === 'paused') {
      acc.cumulativeCostMicrocents = Math.max(
        acc.cumulativeCostMicrocents,
        event.authorization.spentMicrocents,
      );
    }
  };

  const finish = (): CheckpointState | undefined => {
    if (!acc.started) {
      return undefined;
    }
    try {
      acc.suspensions.assertReplayComplete(acc.runId);
    } catch (cause) {
      if (!(cause instanceof RunSuspensionCorruptionError)) throw cause;
      throw new CorruptRunEventError(
        acc.runId,
        acc.lastSequenceNumber,
        'run:dispatch_released',
        cause,
      );
    }
    const pendingDispatchHold = acc.suspensions.pendingDispatchHold(acc.runId);
    const releasedDispatchBasis = acc.suspensions.releasedDispatchBasis(acc.runId);
    const gates = acc.suspensions.pendingGates(acc.runId);
    // A crash can split a gate event and the aggregate pause. For private
    // text runs only, read the actual outstanding decisions under the lease.
    const runStatus =
      catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.textData &&
      (acc.runStatus === 'running' || acc.runStatus === 'paused')
        ? pendingDispatchHold || gates.length || acc.suspensions.pendingMediaJobs(acc.runId).length
          ? 'paused'
          : 'running'
        : acc.runStatus;
    const completedNodeIds = [...acc.nodeStates]
      .filter(([, s]) => s.status === 'completed')
      .map(([id]) => id);
    return {
      usageCoverage: coverage.snapshot(),
      ...(unresolvedByNode.size === 0
        ? {}
        : { unresolvedDispatches: [...unresolvedByNode.keys()] }),
      ...(providerManagedByNode.size === 0
        ? {}
        : { providerManagedDispatches: [...providerManagedByNode.keys()] }),
      // Legacy rows carry explicit price gaps without an envelope; native media may have only a snapshot.
      // A queued snapshot may already include later ledger rows, so never add these two counts.
      cumulativeUnpricedCalls: Math.max(ledgerUnpricedCalls, snapshotUnpricedCalls),
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      runStatus,
      ...(failureCode === undefined ? {} : { failureCode }),
      workflowId: acc.workflowId,
      ...(acc.parentRunId === undefined ? {} : { parentRunId: acc.parentRunId }),
      startedAtMs: acc.startedAtMs,
      admittedInputs: acc.admittedInputs,
      executionMode: acc.executionMode,
      ...(catalogAdmissionVersion === undefined ? {} : { catalogAdmissionVersion }),
      ...(pendingDispatchHold === undefined ? {} : { pendingDispatchHold }),
      ...(acc.suspensions.unsafeReleasedDispatch(acc.runId)
        ? { unsafeReleasedDispatch: true as const }
        : {}),
      ...(releasedDispatchBasis.length === 0 ? {} : { releasedDispatchBasis }),
      ...(acc.childWaits.size ? { childWaits: acc.childWaits } : {}),
      nodeStates: acc.nodeStates,
      completedNodeIds,
      pendingGates: gates.map((gate) => ({
        nodeId: gate.nodeId,
        gateId: gate.gateId,
        isBudgetGate: gate.isBudgetGate,
        ...(gate.allowance === undefined ? {} : { allowance: gate.allowance }),
        ...(gate.timeoutMs === undefined ? {} : { timeoutMs: gate.timeoutMs }),
        ...(gate.timeoutAction === undefined ? {} : { timeoutAction: gate.timeoutAction }),
        ...(gate.expiresAt === undefined ? {} : { expiresAt: gate.expiresAt }),
      })),
      budgetRejections: acc.suspensions.budgetRejections(acc.runId),
      nodeLifeClocks: acc.nodeLife.snapshot(),
      pendingBudgetContinuationNodeIds: acc.nodeLife.pendingBudgetContinuations(),
      pendingMediaJobs: acc.suspensions.pendingMediaJobs(acc.runId).map((job) => ({
        nodeId: job.nodeId,
        jobId: job.jobId,
        provider: job.provider,
        model: job.model,
        modality: job.modality,
        startedAt: job.startedAt,
        deadlineAt: job.deadlineAt,
        ...(job.units === undefined ? {} : { units: job.units }),
        ...(job.acceptedCostMicrocents === undefined
          ? {}
          : { acceptedCostMicrocents: job.acceptedCostMicrocents }),
      })),
      resolvedGateIds: acc.suspensions.resolvedGateIds(acc.runId),
      resolvedBudgetGateIds: acc.suspensions.resolvedGateIds(acc.runId, 'budget'),
      ...(catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.textData ||
      catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition
        ? { privateClockFloorMs: clockFloor }
        : {}),
      lastSequenceNumber: acc.lastSequenceNumber,
      totalInputTokens: acc.totalInputTokens,
      totalOutputTokens: acc.totalOutputTokens,
      nodeDispatches: acc.nodeDispatches,
      cumulativeCostMicrocents: acc.cumulativeCostMicrocents,
      conservativeCostMicrocents: acc.conservativeCostMicrocents,
    };
  };
  return { apply, finish };
}
