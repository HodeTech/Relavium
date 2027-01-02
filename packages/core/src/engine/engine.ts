/**
 * `WorkflowEngine` (1.N) — the run loop that walks a `RunPlan` (1.M), dispatches every vertex whose
 * dependencies are satisfied, and emits the canonical `RunEvent` stream
 * ([ADR-0036](../../../../docs/decisions/0036-run-loop-substrate-event-bus-and-execution-host.md),
 * sse-event-schema.md). It owns the *loop*, not the node bodies: each ready vertex is dispatched
 * through the injected {@link NodeExecutor} seam, which the `AgentRunner` (1.O) and the node-type
 * handlers (1.P) fill — so the loop is proven here with stub executors and a real executor plugs in
 * unchanged. The engine is **completion-driven** (a vertex becomes ready the moment its last dependency
 * settles — the JS event loop is the scheduler, never a sleep/poll), runs independent branches
 * concurrently under the `max_parallel` cap, and threads one `AbortSignal` so cancellation is
 * cooperative end-to-end.
 *
 * The two guarantees this file is responsible for:
 * - **Skip-propagation.** When a `condition` routes away from a branch (or any vertex is skipped), every
 *   vertex reachable *only* through it is skipped — gated so a vertex skips only when *all* its
 *   routes are inactive (no surviving live upstream path). A downstream `fan_in` counts a skipped
 *   branch as settled, so it joins instead of waiting forever.
 * - **Exactly one terminal event.** Every run ends in exactly one of `run:completed | run:failed |
 *   run:cancelled` (cancel wins a race with a late failure; an uncaught node-handler throw maps to a
 *   single `run:failed{internal}`; {@link WorkflowEngine.reconcile} fails a crashed non-resumable run
 *   to `run:failed`, never a stuck `run:started`). `run:paused` / `human_gate:paused` are non-terminal.
 *
 * 1.N deliberately does **not** own: real node execution (1.O/1.P), node-level retry above the provider
 * chain (1.S), the pre-egress budget gate/estimator (1.AC — 1.N only provides the concurrency-cap
 * scheduling point and would emit the governance events), real `Checkpointer` persistence and gate
 * timeouts (1.R/1.Q). It dispatches a `fan_in` once all its branches have settled and hands the vertex
 * config + live branch set to the executor, which merges by `branchNodeIds` declaration order per
 * `mergeStrategy`. The plan's `requestedJoinStrategy` records what the authored strategy asked for and is
 * consulted by nothing — true `wait_first` early-cancel is a future capability, not a wiring the executor
 * already reads (ADR-0091) — see run-plan.md §fan-in.
 */
import {
  UsageCoverageFold,
  type UsageInvocation,
  type WorkflowAttemptEvidence,
  DEFAULT_MAX_MEDIA_DOWNLOAD_BYTES,
  GateDecisionSchema,
  BudgetAllowanceStateSchema,
  BudgetAuthorizationStateSchema,
  type BudgetAllowanceState,
  type AbortSignalLike,
  CATALOG_ADMISSION_VERSIONS,
  type CatalogAdmissionVersion,
  isWritableCatalogAdmissionVersion,
  MEDIA_JOB_POLL_DEFAULTS,
  RETRYABLE_ERROR_CODES,
  RunEventSchema,
  RunSchema,
  WorkflowSchema,
  collectDurableMediaHandles,
  collectMediaForAdmission,
  MediaAdmissionError,
  deInlineMedia,
  type DurableMediaMeta,
  type ErrorCode,
  type ExecutionMode,
  type GateDecision,
  type LlmProviderId,
  type MaskedSecret,
  type MediaBilledModality,
  type MediaEgressHooks,
  type HostMediaRequest,
  type NodeSkippedReason,
  RUN_LEASE_HEARTBEAT_MS,
  RUN_LEASE_TTL_MS,
  isAppendConflictError,
  RunAlreadyTerminalError,
  isLeaseFencedError,
  type Retry,
  type RunDurability,
  type RunEvent,
  PrivateAttemptEvidence,
  type RunDispatchBlockedEvent,
  type RunFence,
  type RunStatus,
  type TokensUsed,
  type EffectCorrelation,
  type EffectDispatchPort,
  type EffectResumePort,
  type UnresolvedEffect,
  openDeadline,
  type DeadlineScope,
  armLongTimer,
} from '@relavium/shared';
import {
  MediaJobStatusSchema,
  LlmProviderError,
  type EndpointKind,
  type MediaJobStatus,
  type PricingOverlay,
  type ProviderId,
} from '@relavium/llm';

import { validateLaunchBindings, validateReadBindings } from '../interpolation/bindings.js';
import { answerFailure } from './deliverable.js';
import { buildRunPlan, type BuildRunPlanOptions } from '../dag.js';
import { InterpolationError, WorkflowContextError, WorkflowValidationError } from '../errors.js';
import {
  createWorkflowProvenance,
  type WorkflowProvenance,
  type WorkflowContextProjection,
} from '../interpolation/provenance.js';
import { resolveContext, resolveTemplate } from '../interpolation/resolve.js';
import type { ResolverCapabilities, RunScope } from '../interpolation/scope.js';
import { ADMISSION_CEILINGS, DEFAULT_MAX_PARALLEL } from '../limits.js';
import {
  describeBreach,
  measureDraft,
  measureNodeOutput,
  measureWorkflowState,
} from './size-bounds.js';
import type { AgentPlanConfig, PlanVertex, RunPlan } from '../run-plan.js';
import type { WorkflowDefinition } from '../parser.js';
import { CompositionLane, type TreeAllowance } from './composition-lane.js';
import {
  compositionAgents,
  freshCompositionIssue,
  isBoundComposition,
  type CompositionBinding,
} from './composition.js';
import { resolveAndValidateWorkflowInputs } from './input-admission.js';
import { verifyFrozenWorkflowContent, verifyResumeIdentity } from './resume-identity.js';
import { EngineStateError } from './errors.js';
import { AgentTurnError } from './agent-turn.js';
import { HostWorkRegistry, type HostWorkScope } from './host-work-registry.js';
import { EffectReceiptHealth } from './effect-receipt-health.js';
import { RunEventBus, type RunEventDraft } from './event-bus.js';
import { RunLoopInvariantError } from './invariant-error.js';
import { ToolActivityTracker, type ToolActivitySnapshot } from './tool-activity.js';
import {
  BudgetGovernor,
  CommitmentDurabilityError,
  DEFAULT_MAX_TOKENS_ESTIMATE,
  type BudgetAdmission,
} from './budget-governor.js';
import type {
  CheckpointPendingGate,
  CheckpointPendingMediaJob,
  CheckpointState,
} from './checkpoint.js';
import { CHECKPOINT_SCHEMA_VERSION } from './checkpoint.js';
import { MoneyDurability, isLedgerDurabilityError } from './money-durability.js';
import { abortListenerFailed } from './execution-host.js';
import type {
  AbortControllerLike,
  ExecutionHost,
  InterruptedRun,
  TimerKind,
} from './execution-host.js';
import type {
  GateRequest,
  MediaJobSubmission,
  MediaStatusReader,
  NodeExecContext,
  NodeReceiptContext,
  NodeExecutor,
  NodeFailure,
  NodeOutcome,
  NodeStreamEvent,
  BudgetDispatchPreparation,
  NodePreparationContext,
} from './node-executor.js';
import { decisionsForGateType, gateAcceptsDecision } from './gate-decision-fit.js';
import { sameBudgetAllowanceQuote, type AllowanceQuote } from './budget-allowance.js';
import type { DispatchAllowanceToken } from './dispatch-allowance.js';
import { NodeMediaPinError } from './media-pin-error.js';
import { codeForLlmError, contextOverflowMessage } from './agent-turn.js';
import {
  DEFAULT_MEDIA_UNIT_ESTIMATE,
  generativeUnits,
  realizedMediaCost,
  takeMediaJobAdmission,
  takeLiveMediaReader,
} from './agent-runner.js';
import {
  createClosedRunHandle,
  createRunHandle,
  type RunDeparture,
  type RunHandle,
} from './run-handle.js';
import {
  checkedStreamCapacity,
  type EventConsumption,
  type EventStreamDeliveryState,
} from './event-stream.js';

function expectedReconcileRace(error: unknown): boolean {
  return (
    isLeaseFencedError(error) ||
    isAppendConflictError(error) ||
    error instanceof RunAlreadyTerminalError
  );
}

/** A vertex's live status in one run. `paused` (at a gate) and `running` are not yet *settled*. */
type VertexStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped' | 'paused';

type DispatchCandidate = Pick<
  import('./agent-turn.js').PreEgressInfo,
  'provider' | 'model' | 'endpoint' | 'route'
>;

interface VertexState {
  status: VertexStatus;
  output?: unknown;
  /** For a settled `condition`: the immediate target ids it selected (the live out-edges). */
  selectedTargets?: ReadonlySet<string>;
}

/**
 * A parked async media job (1.AG Section D, [ADR-0045](../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)) —
 * the in-memory record the engine polls. Keyed by `nodeId` (the AG-A-FC-3 disambiguator vs `#pendingGates`,
 * which is keyed by gateId). The credential is NEVER stored here (re-resolved per poll via the executor);
 * `units` is the authored volume for the lone realized cost addend (recomputed from the node config on
 * cross-process resume); `backoffMs` grows per poll (exp, capped at `pollMaxMs`).
 */
interface ParkedMediaJob {
  readonly jobId: string;
  readonly provider: LlmProviderId;
  readonly model: string;
  readonly modality: MediaBilledModality;
  readonly units: number;
  /** ADR-0074 §3 frozen basis for independent recovery. Zero alone cannot prove a price. */
  readonly recoveryCostMicrocents?: number;
  /** ISO-8601 absolute deadline; a poll where `now > deadlineAt` abandons the job as a retryable timeout. */
  readonly deadlineAt: string;
  /** Elapsed-ms-since-run-start at submission — the basis for the completed node's full LRO `durationMs`
   *  (submit→done wall-clock, not the ~0 of the synchronous settle). Recoverable across a resume from the
   *  persisted `startedAt` (M2). */
  readonly submittedAtMs: number;
  /** The current poll interval (ms), grown exponentially per `pending` poll, capped at `pollMaxMs`. */
  backoffMs: number;
  /** Process-local cost-cap reservation for an already-submitted job; reconstructed on checkpoint resume. */
  admission?: BudgetAdmission;
  /** Guards every terminal/error sweep from emitting the paid-job addend more than once. */
  costAccounted?: boolean;
}

/** A vertex status counts as *settled* (its dependents can evaluate) when it is one of these. */
const SETTLED: ReadonlySet<VertexStatus> = new Set<VertexStatus>([
  'completed',
  'failed',
  'skipped',
]);

/** The three events that close a run — exactly one ever fires (ADR-0036). */
const TERMINAL_TYPES: ReadonlySet<RunEvent['type']> = new Set<RunEvent['type']>([
  'run:completed',
  'run:failed',
  'run:cancelled',
]);

/**
 * Strip the best-effort media-bearing payload from a TERMINAL draft to an empty record (1.AF). Used only
 * as the last-resort fallback when `deInlineMedia` cannot run (a media-bearing run with no `MediaStore`
 * injected): the terminal event MUST still emit (exactly-one-terminal-event), and it must carry no inline
 * bytes (I3), so `run:completed.outputs` / `run:failed.partialOutputs` are emptied rather than blocking
 * the terminal or leaking. The run still settles; the `run:failed` error explains the cause.
 */
function stripTerminalMediaPayload(draft: RunEventDraft): RunEventDraft {
  if (draft.type === 'run:completed') {
    return { ...draft, outputs: {} };
  }
  if (draft.type === 'run:failed') {
    return { ...draft, partialOutputs: {} };
  }
  return draft;
}

/** The terminal `RunStatus` values — a checkpoint in one of these is a finished run (1.R resume no-op). */
const TERMINAL_RUN_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  'completed',
  'failed',
  'cancelled',
]);

/** The above-chain node-retry backoff base (ms) when `retry.backoff_ms` is unset (ADR-0040 A.3, the runner
 *  constant — distinct from the within-chain FallbackChain base). */
const DEFAULT_NODE_RETRY_BACKOFF_MS = 1000;

/** Hard ceiling (ms, 24h) on a computed node-retry backoff — so a large (schema-valid) `retry.max` with
 *  exponential growth can never overflow `delayMs` past the run-event integer range (a stamp-time throw) or
 *  arm an absurd timer. A node-retry that needs a >24h wait should be a scheduled job, not a backoff. */
const MAX_NODE_RETRY_BACKOFF_MS = 86_400_000;

/**
 * How many unresolved external effects a settling message NAMES; the rest are only counted (PR #102 review).
 * The message used to name every one, so its size grew with the journal. A terminal is exempt from CR-32's
 * durable-event bound on purpose (a run that cannot publish its terminal is worse than a large one,
 * {@link measureDraft}), so nothing else bounded it — and the run-detail read refuses a stored document above
 * `MAX_RUN_DETAIL_DOCUMENT_BYTES`, so a long list made the run's own error unreadable. Twenty names is more than
 * a person checks by hand; the full list stays in the effect journal.
 */
const UNRESOLVED_EFFECTS_NAMED = 20;

/** The effects a settling message names, in journal order, with `, and N more` for the ones it does not. */
function describeUnresolvedEffects(unresolved: readonly UnresolvedEffect[]): string {
  const named = unresolved
    .slice(0, UNRESOLVED_EFFECTS_NAMED)
    .map((u) => `${u.nodeId}/${u.identity.toolId} (${u.state}, tier ${String(u.tier)})`)
    .join(', ');
  const rest = unresolved.length - UNRESOLVED_EFFECTS_NAMED;
  return rest > 0 ? `${named}, and ${String(rest)} more` : named;
}

/** The input to {@link WorkflowEngine.start} — a parsed workflow plus its run inputs and mode. */
export interface StartInput {
  readonly composition?: CompositionBinding;
  /** Primary delivery policy for this execution; defaults to lossless `iterated` delivery (ADR-0087 §1). */
  readonly eventConsumption?: EventConsumption;
  /** The parsed, validated workflow (the host read the file and called `parseWorkflow`). */
  readonly workflow: WorkflowDefinition;
  /** The run inputs (the `inputs` namespace); a `secret`-typed input is masked in `run:started`. */
  readonly inputs?: Readonly<Record<string, unknown>>;
  /** The execution mode stamped on `run:started` (default `local`). */
  readonly executionMode?: ExecutionMode;
  /** Host-only attestation of exact effective-graph admission (ADR-0195); never derived from YAML. */
  readonly catalogAdmissionVersion?: CatalogAdmissionVersion;
  /** Host-reserved run identity for the exact v2 private custody/admission association. Never authored YAML. */
  readonly admittedRunId?: string;
  /** Durable owner of spending for a non-resumable inline workflow started by a session host. */
  readonly inlineSessionId?: string;
  readonly inlineSessionUsdMaximum?: number;
  /** Forwarded to {@link buildRunPlan} (e.g. the resolved-agent registry). */
  readonly planOptions?: BuildRunPlanOptions;
}

/** Version 1 is the unqualified staging contract; it must not start a run (ADR-0195/ADR-0196). */
function activeTextProfile(version: number | undefined) {
  return (
    version === CATALOG_ADMISSION_VERSIONS.textData ||
    version === CATALOG_ADMISSION_VERSIONS.composition
  );
}

function validProfile(
  input: StartInput | ResumeFromCheckpointInput,
  version: number | undefined,
  runId: string | undefined,
): boolean {
  const binding = input.composition;
  if (version !== CATALOG_ADMISSION_VERSIONS.composition) {
    return (
      binding === undefined && !input.workflow.workflow.nodes.some((n) => n.type === 'subworkflow')
    );
  }
  if (
    !binding ||
    !isBoundComposition(binding, runId, input.workflow) ||
    input.planOptions !== undefined
  )
    return false;
  const parent = binding.parentRunId;
  return parent === undefined || RunSchema.shape.id.safeParse(parent).success;
}

function assertStartableAdmission(version: CatalogAdmissionVersion | undefined): void {
  if (version !== CATALOG_ADMISSION_VERSIONS.staging) return;
  throw new EngineStateError(
    'admission_record_unreadable',
    'the staging admission contract cannot start a run; use the text/data contract',
  );
}

function currentCatalogAdmissionVersion(version: unknown): CatalogAdmissionVersion | undefined {
  if (version === undefined || isWritableCatalogAdmissionVersion(version)) return version;
  throw new EngineStateError(
    'admission_record_unreadable',
    'this engine cannot emit the supplied admission contract version',
  );
}

/**
 * Inputs to {@link WorkflowEngine.resumeFromCheckpoint} — resume a run from a PRIOR process (1.R).
 *
 * **Identity is VERIFIED, not assumed (ADR-0083 §5).** This used to carry an "invariant (caller's
 * responsibility)" that `inputs` and `executionMode` be the same values the run started with, checked by
 * nothing — so a caller that reconstructed either differently, or passed neither, silently continued the run
 * under a state its own `run:started` never had. They are now folded from that event into `CheckpointState`
 * and the caller's copies are **checked against the record and then discarded**: a difference is a typed
 * refusal (`input_mismatch` / `execution_mode_mismatch`), and an omission takes the recorded value rather
 * than a default. `workflow` identity is still verified by surrogate id (`workflow_mismatch`).
 *
 * A `secret` input is the one thing the record cannot hold — it is persisted as `{ secret: true, ref }` — so
 * the caller **re-supplies it by name** or the resume is refused (`secret_input_missing`). §6 states exactly
 * what that proves: the SLOT, not the credential.
 *
 * `planOptions` is verified by agent ID, not by content (§5) — an agent file edited between processes is
 * not detected, recorded as a limitation in §10.
 */
export interface ResumeFromCheckpointInput {
  readonly composition?: CompositionBinding;
  /** This resumed execution's delivery policy, independent of the recorded execution mode. Defaults to `iterated`. */
  readonly eventConsumption?: EventConsumption;
  readonly runId: string;
  /** The workflow to resume against — the engine refuses one whose identity differs (workflow_mismatch). */
  readonly workflow: WorkflowDefinition;
  /**
   * The caller's copy of the run's inputs, VERIFIED against the admission record rather than used. Omit it
   * and the record is used unchanged — except for a `secret`, which must be re-supplied here by name.
   */
  readonly inputs?: Readonly<Record<string, unknown>>;
  /** VERIFIED against the recorded mode; omit to take the recorded one (never a `'local'` default). */
  readonly executionMode?: ExecutionMode;
  readonly planOptions?: BuildRunPlanOptions;
  /**
   * The gate to resolve + the decision to apply, when the run was suspended at a HUMAN GATE. **Both omitted**
   * for a run suspended ONLY on an async media job (1.AG Section D, ADR-0045 §3) — that resume re-attaches +
   * re-polls the persisted job(s) with no external decision. When a run is parked on BOTH a gate and a media
   * job (AG-A-FC-3), pass the gate's `gateId`/`decision`: passive admission validates that decision
   * before activating the checkpoint's parked media job(s).
   */
  readonly gateId?: string;
  readonly decision?: GateDecision;
  /** Explicit continuation of this exact durable v2 admission hold (not a gate answer). */
  readonly dispatchHoldSequenceNumber?: number;
  /** Exact checkpoint after release, before an unentered private dispatch. Never emit a second release. */
  readonly releasedDispatchSequenceNumber?: number;
  /** Additional host limit that an approved allowance must still respect. */
  readonly approvalCeilingMicrocents?: number;
}

function hasBlockedDispatch(checkpoint: CheckpointState): boolean {
  const accepted = new Set(checkpoint.pendingMediaJobs.map((job) => job.nodeId));
  const blocked = (id: string): boolean => !accepted.has(id);
  return (
    checkpoint.unresolvedDispatches?.some(blocked) === true ||
    checkpoint.providerManagedDispatches?.some(blocked) === true
  );
}

/** Every restored job needs original recipient proof, even with no interrupted
 * sibling. Bind before preparing context, resolving a gate or arming timers. */
function bindMediaRecovery(
  input: ResumeFromCheckpointInput,
  checkpoint: CheckpointState,
  plan: RunPlan,
  executor: NodeExecutor,
  frozenWorkflow: string | undefined,
): Map<string, MediaStatusReader> | undefined {
  const jobs = checkpoint.pendingMediaJobs;
  if (jobs.length === 0) return undefined;

  const refuse = (): never => {
    throw new EngineStateError(
      'admission_record_unreadable',
      'The run remains parked. Verify the original provider account and job status before starting a new run.',
      { runId: input.runId },
    );
  };
  if (
    checkpoint.catalogAdmissionVersion !== undefined ||
    (hasBlockedDispatch(checkpoint) &&
      (frozenWorkflow === undefined ||
        input.gateId !== undefined ||
        checkpoint.pendingGates.length > 0))
  )
    return refuse();
  const readers = new Map<string, MediaStatusReader>();
  for (const job of jobs) {
    const config = plan.vertices.get(job.nodeId)?.config;
    const { units, acceptedCostMicrocents } = job;
    if (
      config?.kind !== 'agent' ||
      config.resolvedAgent?.provider !== job.provider ||
      (config.node.model ?? config.resolvedAgent.model) !== job.model ||
      units === undefined ||
      acceptedCostMicrocents === undefined
    )
      return refuse();
    let reader: MediaStatusReader | undefined;
    try {
      reader = executor.bindMediaJobStatus?.(
        input.runId,
        Object.freeze({ ...job, units, acceptedCostMicrocents }),
      );
    } catch {
      return refuse();
    }
    if (typeof reader !== 'function') return refuse();
    readers.set(job.nodeId, reader);
  }
  return readers;
}

// New child runs may belong to a pre-existing tree. Only the exact plan
// under a live lane issued by a restored engine inherits that admission.
const restoredLanes = new WeakMap<CompositionLane, CompositionBinding['plan']>();
function retainedDescendant(binding: CompositionBinding | undefined): boolean {
  if (!binding?.parentLane) return false;
  return (
    restoredLanes.get(binding.parentLane)?.calls.some((call) => call.child === binding.plan) ===
    true
  );
}

// Preserve required nodes and inherited JSON schemas before yielding to a
// caller or a store. Composition already owns and freezes the whole tree.
function ownRequiredDefinition<T extends StartInput | ResumeFromCheckpointInput>(input: T): T {
  if (
    input.composition ||
    !input.workflow.workflow.nodes.some(
      (node) => node.type === 'agent' && (node.require_answer || node.require_read),
    )
  )
    return input;
  const copy: unknown = JSON.parse(JSON.stringify(input.workflow));
  return { ...input, workflow: WorkflowSchema.parse(copy) };
}

// ADR-0306. Check parked gates against the same activation rule as new
// work, before any decision, timer or budget dispatch can take effect.
function hasLiveRoute(
  vertex: PlanVertex,
  plan: RunPlan,
  states: ReadonlyMap<
    string,
    {
      readonly status: string;
      readonly selectedTargets?: readonly string[] | ReadonlySet<string>;
    }
  >,
): boolean {
  if (vertex.dependencies.length === 0) return true;
  for (const dep of vertex.routingDependencies ?? vertex.dependencies) {
    const state = states.get(dep);
    if (state?.status !== 'completed') continue;
    if (plan.vertices.get(dep)?.type !== 'condition') return true;
    const targets = state.selectedTargets;
    if (targets && ('has' in targets ? targets.has(vertex.id) : targets.includes(vertex.id)))
      return true;
  }
  return false;
}

/**
 * ADR-0306. An older run could park on a skipped route, or complete
 * a producer there and park downstream. Inspect before host setup and
 * repeat under the lease. Never replay work to repair that history.
 */
export function hasInactiveCheckpointRoute(
  plan: RunPlan,
  checkpoint: Pick<CheckpointState, 'nodeStates'>,
): boolean {
  for (const [id, state] of checkpoint.nodeStates) {
    if (state.status !== 'completed' && state.status !== 'paused') continue;
    const vertex = plan.vertices.get(id);
    if (vertex?.routingDependencies && !hasLiveRoute(vertex, plan, checkpoint.nodeStates))
      return true;
  }
  return false;
}

function assertPinnedAnswers(definition: WorkflowDefinition, plan: RunPlan) {
  const inline = new Set(
    definition.workflow.agents?.flatMap((agent) => ('id' in agent ? [agent.id] : [])),
  );
  for (const { config } of plan.vertices.values()) {
    if (
      config.kind === 'agent' &&
      config.node.require_answer &&
      !config.node.output_schema &&
      !inline.has(config.node.agent_ref)
    )
      throw new WorkflowValidationError([
        {
          field: 'require_answer',
          message:
            'Inline the agent or put the required output schema on the node to preserve it on resume.',
        },
      ]);
  }
}

/**
 * Validate a {@link ResumeFromCheckpointInput}'s gate fields (1.R / 1.AG Section D). A gate resume supplies
 * BOTH `gateId` + `decision`; a media-only resume supplies NEITHER — a half-supplied pair is a caller misuse,
 * and a supplied `decision` must parse. Throws a typed {@link EngineStateError} (`invalid_decision`); pulled
 * out of `resumeFromCheckpoint` so the entry stays within the cognitive-complexity budget.
 */
function assertValidResumeInput(input: ResumeFromCheckpointInput): void {
  if (
    input.releasedDispatchSequenceNumber !== undefined &&
    (!Number.isSafeInteger(input.releasedDispatchSequenceNumber) ||
      input.releasedDispatchSequenceNumber < 0 ||
      input.dispatchHoldSequenceNumber !== undefined ||
      input.gateId !== undefined ||
      input.decision !== undefined)
  ) {
    throw new EngineStateError(
      'invalid_decision',
      'A released dispatch requires its own exact checkpoint.',
      { runId: input.runId },
    );
  }
  if (
    input.dispatchHoldSequenceNumber !== undefined &&
    (!Number.isSafeInteger(input.dispatchHoldSequenceNumber) ||
      input.dispatchHoldSequenceNumber < 0 ||
      input.gateId !== undefined ||
      input.decision !== undefined)
  ) {
    throw new EngineStateError(
      'invalid_decision',
      'a dispatch-hold continuation requires its exact sequence and no gate answer',
      { runId: input.runId },
    );
  }
  if ((input.gateId === undefined) !== (input.decision === undefined)) {
    throw new EngineStateError(
      'invalid_decision',
      'resumeFromCheckpoint needs BOTH gateId + decision (a gate resume) or NEITHER (a media-job resume)',
      { runId: input.runId, ...(input.gateId === undefined ? {} : { gateId: input.gateId }) },
    );
  }
  if (input.decision !== undefined && !GateDecisionSchema.safeParse(input.decision).success) {
    throw new EngineStateError('invalid_decision', 'the gate decision failed validation', {
      runId: input.runId,
      ...(input.gateId === undefined ? {} : { gateId: input.gateId }),
    });
  }
}

/** Validate parked-agent evidence before gate preparation, retaining only inert relative bases. */
function restoredNodeClockBases(
  runId: string,
  plan: RunPlan,
  checkpoint: CheckpointState,
): ReadonlyMap<string, number> {
  const parked = new Set([
    ...checkpoint.pendingGates.filter((gate) => gate.isBudgetGate).map((gate) => gate.nodeId),
    ...checkpoint.pendingMediaJobs.map((job) => job.nodeId),
    ...checkpoint.pendingBudgetContinuationNodeIds,
  ]);
  const result = new Map<string, number>();
  for (const nodeId of parked) {
    const vertex = plan.vertices.get(nodeId);
    if (vertex?.config.kind !== 'agent' || vertex.config.node.timeout_ms === undefined) continue;
    const life = checkpoint.nodeLifeClocks.get(nodeId);
    if (
      life?.kind !== 'valid' ||
      !Number.isFinite(life.startedAtMs) ||
      !Number.isFinite(checkpoint.startedAtMs) ||
      life.startedAtMs < checkpoint.startedAtMs
    ) {
      throw new EngineStateError(
        'admission_record_unreadable',
        'the parked agent node clock cannot be reconstructed from durable history',
        { runId },
      );
    }
    result.set(nodeId, life.startedAtMs - checkpoint.startedAtMs);
  }
  return result;
}

/** Merge an intervening re-hold with still-unentered bases from earlier releases. */
function heldResumeNodes(
  checkpoint: CheckpointState,
  hold: RunDispatchBlockedEvent | undefined,
  runId: string,
): readonly RunDispatchBlockedEvent['nodes'][number][] {
  const bases = new Map<string, RunDispatchBlockedEvent['nodes'][number]>();
  for (const node of [...(checkpoint.releasedDispatchBasis ?? []), ...(hold?.nodes ?? [])]) {
    const prior = bases.get(node.nodeId);
    if (
      prior !== undefined &&
      (prior.startedSequenceNumber !== node.startedSequenceNumber ||
        prior.nextAttemptNumber !== node.nextAttemptNumber ||
        prior.deadlineAt !== node.deadlineAt)
    )
      throw new EngineStateError(
        'admission_record_unreadable',
        'the dispatch continuation basis disagrees with prior durable release',
        { runId },
      );
    bases.set(node.nodeId, {
      nodeId: node.nodeId,
      nextAttemptNumber: node.nextAttemptNumber,
      ...(node.startedSequenceNumber === undefined
        ? {}
        : { startedSequenceNumber: node.startedSequenceNumber }),
      ...(node.deadlineAt === undefined ? {} : { deadlineAt: node.deadlineAt }),
    });
  }
  return [...bases.values()];
}

/** The hold's recorded retry/deadline must agree with the frozen agent and first-start evidence. */
function restoredDispatchClockBases(
  runId: string,
  plan: RunPlan,
  checkpoint: CheckpointState,
  hold: RunDispatchBlockedEvent | undefined,
  nowMs: number,
): ReadonlyMap<string, number> {
  const clocks = new Map(restoredNodeClockBases(runId, plan, checkpoint));
  const refuse = (): never => {
    throw new EngineStateError(
      'admission_record_unreadable',
      'the dispatch hold has an invalid or expired attempt/deadline basis; retain it for compatible recovery',
      { runId },
    );
  };
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(checkpoint.startedAtMs) ||
    !(nowMs >= (checkpoint.privateClockFloorMs ?? checkpoint.startedAtMs)) ||
    nowMs < (hold ? Date.parse(hold.timestamp) : checkpoint.startedAtMs) ||
    (plan.timeoutMs !== undefined && nowMs >= checkpoint.startedAtMs + plan.timeoutMs)
  )
    refuse();
  for (const node of heldResumeNodes(checkpoint, hold, runId)) {
    const vertex = plan.vertices.get(node.nodeId);
    if (vertex?.config.kind !== 'agent') return refuse();
    if (node.nextAttemptNumber === 1 && node.startedSequenceNumber === undefined) {
      if (node.deadlineAt !== undefined) refuse();
      if (checkpoint.pendingBudgetContinuationNodeIds.includes(node.nodeId)) {
        // A budget redispatch starts at attempt one but keeps the first
        // start's absolute clock. An interrupted approval brings no grant.
        const life = checkpoint.nodeLifeClocks.get(node.nodeId);
        const timeout = vertex.config.node.timeout_ms;
        if (
          life?.kind !== 'valid' ||
          !Number.isFinite(life.startedAtMs) ||
          life.startedAtMs < checkpoint.startedAtMs ||
          nowMs < life.startedAtMs ||
          (timeout !== undefined && nowMs >= life.startedAtMs + timeout)
        )
          return refuse();
        clocks.set(node.nodeId, life.startedAtMs - checkpoint.startedAtMs);
      } else if (checkpoint.nodeLifeClocks.has(node.nodeId)) refuse();
      continue;
    }
    clocks.set(node.nodeId, restoredRetryClock(vertex.config, node, checkpoint, nowMs, refuse));
  }
  return clocks;
}

/** Verify an entered retry's absolute clock without renewing its allowance. */
function restoredRetryClock(
  config: Extract<PlanVertex['config'], { kind: 'agent' }>,
  node: RunDispatchBlockedEvent['nodes'][number],
  checkpoint: CheckpointState,
  nowMs: number,
  refuse: () => never,
): number {
  const retry = config.node.retry ?? config.resolvedAgent?.retry;
  const life = checkpoint.nodeLifeClocks.get(node.nodeId);
  if (
    node.nextAttemptNumber > (retry?.max ?? 1) ||
    life?.kind !== 'valid' ||
    !Number.isFinite(life.startedAtMs) ||
    life.startedAtMs < checkpoint.startedAtMs
  )
    return refuse();
  const timeoutMs = config.node.timeout_ms;
  if (timeoutMs === undefined) {
    if (node.deadlineAt !== undefined) refuse();
  } else if (
    node.deadlineAt === undefined ||
    Date.parse(node.deadlineAt) !== life.startedAtMs + timeoutMs ||
    nowMs >= Date.parse(node.deadlineAt)
  )
    refuse();
  return life.startedAtMs - checkpoint.startedAtMs;
}

/** Construction dependencies for the engine — the injected host and node-executor seams. */
export interface WorkflowEngineDeps {
  /** An attended text/data host proves current custody, workspace and
   * all reviewed recipients. A per-send check alone cannot admit a gate. */
  readonly checkPrivateContinuation?: (runId: string) => boolean;
  /**
   * Local-only ADR-0196 pre-dispatch admission observation for a resolved agent.
   * Must be synchronous, contain no provider/tool effects, and grant no new
   * authority. Only a literal true admits the current attempt; fixed reasons
   * describe refusals without including caller-controlled content.
   */
  readonly checkDispatchAdmission?: (
    nodeId: string,
    config: AgentPlanConfig,
    /** Actual candidate identity when checking the attempt boundary. */
    candidate?: DispatchCandidate,
  ) => true | 'catalog_unavailable' | 'route_changed' | 'authority_changed';
  /**
   * Builds a per-node effect journal from a run correlation (ADR-0080) — a FACTORY rather than a port,
   * because the correlation differs per node and per retry attempt and only the run loop knows both.
   *
   * Absent ⇒ a dispatch gets `unwiredEffectJournal()` and an EFFECT IS REFUSED. That is the fail-closed
   * direction: a host with no journal must not silently dispatch unrecorded effects.
   */
  readonly effectJournal?: (correlation: EffectCorrelation) => EffectDispatchPort;
  /**
   * The journal's READ half, consumed by the resume gate
   * ([effect-journal.md](../../../docs/reference/shared-core/effect-journal.md) §4). Optional for the same
   * reason `effectJournal` is: a host with no journal has no rows to gate on. A host that wires the WRITE
   * half and forgets this one is the dangerous combination, and `resumeFromCheckpoint` says so out loud.
   */
  readonly effectResume?: EffectResumePort;

  readonly host: ExecutionHost;
  readonly executor: NodeExecutor;
  /** Validate every emitted event against `RunEventSchema` (default `true`; off only for a hot path). */
  readonly validateEvents?: boolean;
  /** Omit optional diagnostics from legacy streams while retaining required completion receipts. */
  readonly includeAttemptEvidence?: boolean;
  /** Per-consumer event-buffer high-water mark before the producer is asked to await a drain. */
  readonly eventBufferCapacity?: number;
  /**
   * Resolver capabilities (e.g. `readFile`) the engine uses to resolve the workflow `context:` map once at
   * run start (the `ctx.*` namespace; see {@link NodeExecContext.ctx}). A surface that allows `read_file`
   * in a `context:` value injects it here — the same purity seam the node handlers use; omit ⇒ no `read_file`.
   */
  readonly resolverCapabilities?: ResolverCapabilities;
  /**
   * Estimate-only output fallback for a final uncapped wire request (ADR-0101).
   * Captured once and forwarded to node execution and the governor; never a generation control.
   */
  readonly maxTokensEstimate?: number;
  /**
   * The user-pricing overlay (2.5.G S10, [ADR-0065](../../../docs/decisions/0065-provider-economics-and-extensibility.md)
   * §2) — a `ReadonlyMap<modelId, ModelPricing>` the host projects from the `model_catalog` `source='user'` rows.
   * It feeds the workflow PRE-EGRESS budget governor so a model with no static price, once user-priced, is enforced
   * by `budget.max_cost_microcents`. The USER tier outranks the catalog (ADR-0071 §1).
   * Injected exactly like the realized path's overlay, which the node executor's runner already carries; omit ⇒
   * an unknown model degrades cost governance to `allow` loudly, unchanged.
   */
  readonly resolvePrice?: PricingOverlay;
  /**
   * @deprecated Retained for host API compatibility only. Actual adapter-factory endpoint identity
   * is required on each bound pre-egress info object (ADR-0101); this resolver has no pricing authority.
   */
  readonly resolveEndpoint?: (provider: ProviderId) => EndpointKind;
  /**
   * Called once per model when a turn runs UNPRICED, so the cost cap could not apply to it (ADR-0071 §K7). The
   * engine cannot print; the host routes it (`run` → stderr). Absent ⇒ silent (`strict_cost_cap` is the block).
   */
  readonly onUnpriced?: (
    model: string,
    capMicrocents: number,
    /** Present ⇒ the MODEL is priced and only these billed modalities are not (ADR-0089 §4). */
    modalities?: readonly MediaBilledModality[],
  ) => void;
  /**
   * Called once when new egress is HELD because a resumed media job's cost basis is unknown — a row written
   * before ADR-0074 §3 froze it. §3 requires this fallback be observable; without it a `resume` looks like an
   * unexplained stall. The engine cannot print; the host routes it (`gate` → stderr), exactly as
   * {@link onUnpriced}. Absent ⇒ silent.
   *
   * Only `gate` wires it, and only `gate` CAN reach it: the hold is registered from `#restoreParkedMediaJob`,
   * reachable only through `resumeFromCheckpoint`, and a fresh `relavium run` has no checkpoint to restore a
   * legacy job from. Stated because this line claimed `run` routed it too, which was harmless only while the
   * sink was dead.
   */
  readonly onLegacyMediaJobHold?: (nodeIds: readonly string[]) => void;
}

function maskInputs(
  inputs: Readonly<Record<string, unknown>>,
  secretNames: ReadonlySet<string>,
): Record<string, unknown> {
  // Null-prototype: an input name MAY be `__proto__` (the `[A-Za-z0-9_-]+` grammar permits `_`), so a
  // plain object would let `masked['__proto__'] = …` pollute Object.prototype.
  const masked: Record<string, unknown> = { __proto__: null };
  for (const [key, value] of Object.entries(inputs)) {
    masked[key] = secretNames.has(key)
      ? ({ secret: true, ref: `inputs.${key}` } satisfies MaskedSecret)
      : value;
  }
  return masked;
}

/**
 * One run's execution state and loop. Created per `start`; holds the plan, the per-vertex states, the
 * bus, and the handle. All mutation happens on the single (serialized) drive loop, so there is no
 * cross-vertex data race despite concurrent branch execution.
 */
/**
 * A run's ownership of its own lease (ADR-0079). Five states, because two booleans could not tell the cases
 * apart and the confusion cost a real bug: a parked run fenced ITSELF out against the row it had released.
 *
 * - `unclaimed` — before the first acquire. `run:started` is written here, unfenced, because the lease row
 *   references `runs.id` and so cannot exist until that event is folded.
 * - `held` — this process owns the run and may write.
 * - `parked` — a gate park handed the lease back (§4). The run is not being executed, but its gate deadline,
 *   the run-level `timeout_ms` and cooperative cancel all stay armed, so a write can still arrive: it must
 *   RE-TAKE the claim first, which is usually uncontended.
 * - `lost` — another process owns the run. Write nothing, claim nothing (§5).
 * - `done` — the run settled and the lease was released. Terminal: a later write must not resurrect the row
 *   (`acquire` computes `(current?.generation ?? 0) + 1`, so a re-acquire over a deleted row would insert a
 *   `run_leases` row nothing ever releases). **Defence in depth, not a demonstrated path**: no test in the
 *   suite dies when this arm is made permissive — measured, not assumed — because `#settled` already turns
 *   every known post-terminal caller away earlier. It is kept because the cost is one switch arm and the
 *   failure it guards is a silent, unbounded row leak.
 *
 * The same is true of the `lost` arm and of `#settle`'s post-terminal `#lostOwnership()` guard: making either
 * permissive also leaves the suite green. The reason is the same in all three cases and is deliberate —
 * `#fence` is RETAINED after ownership ends, so the store's own transactional check refuses the stale token
 * independently of what this switch decides. Two backstops, and the store's is the one proven across
 * processes. Do not read the redundancy as dead code; read it as the engine refusing to rely on the store
 * being reachable to know what it is entitled to write.
 */
type RunOwnership = 'unclaimed' | 'held' | 'parked' | 'lost' | 'done';

/** Private append truth; ordinary event delivery is not a persistence acknowledgement (ADR-0103). */
type DurableAppendAcknowledgement =
  | { readonly kind: 'persisted' }
  | { readonly kind: 'refused'; readonly cause?: unknown }
  | { readonly kind: 'failed'; readonly cause: unknown };

/** Fixed, content-free money-bridge failure; an original store cause remains private. */
class DurableAppendNotPersistedError extends Error {
  readonly code = 'durable_append_not_persisted';

  constructor(acknowledgement: Exclude<DurableAppendAcknowledgement, { kind: 'persisted' }>) {
    super('a required money write was not acknowledged persisted', {
      cause: acknowledgement.cause,
    });
    this.name = 'DurableAppendNotPersistedError';
  }
}

interface PendingGate {
  readonly vertexId: string;
  readonly isBudgetGate: boolean;
  acknowledged: boolean;
  readonly allowance?: BudgetAllowanceState;
  readonly timeoutMs?: number;
  readonly timeoutAction?: 'approve' | 'reject';
  readonly expiresAt?: string;
}

/** Amount/kind validation is shared by passive checkpoint admission and live gate claims. */
function budgetApprovalAmount(
  gate: PendingGate,
  decision: GateDecision,
  runId: string,
  gateId: string,
): number | undefined {
  const refuse = (): never => {
    throw new EngineStateError(
      'invalid_decision',
      'budget approval requires the exact frozen amount; this gate remains rejectable',
      { runId, gateId },
    );
  };
  if (decision.decision === 'input_provided' || decision.payload !== undefined) refuse();
  if (decision.decision === 'rejected') {
    if (decision.approvedAmountMicrocents !== undefined) refuse();
    return undefined;
  }
  const allowance = gate.allowance;
  if (allowance === undefined || allowance.kind === 'legacy_no_allowance') {
    if (decision.approvedAmountMicrocents !== undefined) refuse();
    return undefined;
  }
  const result = allowance.quote;
  if (result.kind !== 'quoted') return refuse();
  if (result.quote.amount.kind !== 'representable') return refuse();
  // Explicit zero is distinct from an omitted acknowledgement.
  if (decision.approvedAmountMicrocents !== result.quote.amount.microcents) refuse();
  return result.quote.amount.microcents;
}

function assertBudgetQuoteCurrent(
  gate: PendingGate,
  preparation: BudgetDispatchPreparation,
  gateId: string,
  runId: string,
  strictCostCap: boolean,
  resolvePrice: PricingOverlay | undefined,
  runStartedAt: number,
): void {
  const allowance = gate.allowance;
  if (allowance?.kind !== 'frozen') return;
  let matches = false;
  try {
    const current = preparation.quote({
      strictCostCap,
      scopedSpendOwner: { kind: 'run', id: runId, runStartedAt },
      ...(resolvePrice === undefined ? {} : { resolvePrice: resolvePrice }),
    });
    matches = sameBudgetAllowanceQuote(allowance.quote, current);
  } catch {
    /* Host inspection errors never leak private request content. */
  }
  if (!matches)
    throw new EngineStateError(
      'invalid_decision',
      'the frozen budget quote no longer matches current pricing or request eligibility; reject this gate and start a new run',
      { runId: runId, gateId },
    );
}

class RunExecution {
  readonly runId: string;
  readonly handle: RunHandle;

  readonly #plan: RunPlan;
  readonly #workflow: WorkflowDefinition;
  readonly #inputs: Readonly<Record<string, unknown>>;
  readonly #maskedInputs: Record<string, unknown>;
  /** The names of `secret`-typed inputs — threaded to handlers so they keep raw secrets out of outputs. */
  readonly #secretInputNames: ReadonlySet<string>;
  readonly #provenance: WorkflowProvenance;
  readonly #executionMode: ExecutionMode;
  readonly #catalogAdmissionVersion: CatalogAdmissionVersion | undefined;
  readonly #lane: CompositionLane | undefined;
  readonly #treeAllowances = new Map<number, TreeAllowance>();
  readonly #composition: CompositionBinding | undefined;
  readonly #markedBudgetRejectionOnly: boolean;
  readonly #checkPrivateContinuation: WorkflowEngineDeps['checkPrivateContinuation'];
  readonly #checkDispatchAdmission: WorkflowEngineDeps['checkDispatchAdmission'];
  readonly #eventConsumption: EventConsumption;
  readonly #host: ExecutionHost;
  readonly #executor: NodeExecutor;
  readonly #bus: RunEventBus;
  readonly #onSettled: (runId: string) => void;
  readonly #onDetached: (runId: string) => void;
  readonly #resolverCapabilities: ResolverCapabilities;
  readonly #maxTokensEstimate: number;
  readonly #resolvePrice: PricingOverlay | undefined;
  #checkpoint: CheckpointState | undefined;
  #resumePreparation:
    | { readonly gateId: string; readonly preparation: BudgetDispatchPreparation }
    | undefined;
  #resumeAdmitted = false;
  /** The resolved workflow `context:` (`ctx.*`), folded once at run start (or re-resolved on resume). */
  #resolvedContext: WorkflowContextProjection | undefined;

  readonly #abort: AbortControllerLike;
  readonly #states = new Map<string, VertexState>();
  readonly #pendingGates = new Map<string, PendingGate>();
  /** A due decision owns its asynchronous preparation until completion, across timer/departure entry. */
  readonly #timingOutGates = new Set<string>();
  /** Gate ids whose decision was already applied — a re-delivery is an idempotent no-op (1.R). */
  readonly #resolvedGates = new Set<string>();
  /** Disarm callbacks for armed gate-timeout timers, by gateId — disarmed on resume / settle (1.Q). */
  readonly #gateTimers = new Map<string, () => void>();
  /** Parked async media jobs by nodeId (1.AG Section D) — the engine-owned poll/checkpoint/resume/cancel loop. */
  readonly #pendingMediaJobs = new Map<string, ParkedMediaJob>();
  // A crashed sibling can bar all new dispatch while allowing status reads.
  // Keep each job through pinning and the durable node result, past #clearMediaJob.
  readonly #recoveryJobs: Map<string, MediaStatusReader> | undefined;
  readonly #statusReaders = new Map<string, MediaStatusReader>();
  readonly #failedStatusReads = new Set<string>();
  #recoveryDetached = false;
  /** An accounting callback can cancel synchronously; completion must precede the terminal total. */
  #mediaAccountingDepth = 0;
  #mediaAccountingDone: Promise<void> | undefined;
  #finishMediaAccounting: (() => void) | undefined;
  /** Disarm callbacks for armed media-job poll timers, by nodeId — disarmed on settle/cancel (ADR-0045 §4). */
  readonly #mediaJobTimers = new Map<string, () => void>();
  /** The run-level wall-clock timeout timer, when a `timeout_ms` is configured (ADR-0028). */
  #runTimeoutDisarm: (() => void) | undefined;
  /** ADR-0085 §3's post-abort grace window; armed off the abort signal, disarmed on settle. */
  #graceDisarm: (() => void) | undefined;
  /** Set synchronously when the grace window elapses: no vertex may be dispatched after this (ADR-0085 §3). */
  #noNewDispatch = false;
  /** ADR-0085 §5's fence: the dispatch id currently authoritative for each vertex. */
  readonly #activeDispatchByVertex = new Map<string, number>();
  /** Scheduler claims whose first start has not entered; authored and ready orders can differ. */
  readonly #unstartedClaims = new Set<string>();
  /** Media parts this run has re-hosted — the run-scope half of `CR-54`'s ceiling (ADR-0086 §4). */
  #pinnedMediaParts = 0;

  /** The dispatch id a vertex's in-flight work was started under — the value `#isLive` is checked against. */
  readonly #dispatchIdForVertex = new Map<string, number>();
  /**
   * When each vertex's node deadline started, so `timeout_ms` is absolute across RE-dispatches too
   * (ADR-0085 §2). Set on a vertex's first dispatch and never reset while the run lives: an approved budget
   * gate returns the vertex to `pending`, `#claimReady` re-claims it, and a fresh full-length bound would
   * hand the node a second helping of the patience its author granted once.
   */
  readonly #nodeDeadlineStartMs = new Map<string, number>();
  /** The armed node-deadline timer per vertex — run-owned, disarmed only at the node's terminal. */
  readonly #nodeDeadlineDisarm = new Map<string, () => void>();
  /** The attempt number a vertex is currently on, so an ABANDONED node logs its real attempt, not 1. */
  readonly #lastAttemptByVertex = new Map<string, number>();
  /**
   * The content-free tool trace of each node's current attempt (ADR-0140 §4), fed from the in-node
   * `agent:tool_call` / `agent:tool_result` events `#nodeEmit` already delivers and attached to the node's
   * durable terminal. In-process only: the bus events are never persisted, and nothing here changes their
   * order, their sequence numbers or the checkpoint fold.
   */
  readonly #toolActivity = new ToolActivityTracker();
  /** Monotonic per-run dispatch id — see {@link #activeDispatchByVertex}. */
  #nextDispatchId = 0;
  /** The pre-egress budget governor, when a workflow `budget` is configured (ADR-0028, 1.AC). */
  readonly #budgetGovernor: BudgetGovernor | undefined;
  /** The money-durability barrier for BOTH chains — always present, cap or no cap (ADR-0077 §5). */
  readonly #money: MoneyDurability;
  #usageCoverage = new UsageCoverageFold();
  #usageOrdinal = 0;
  #cumulativeUnpricedCalls = 0;
  readonly #hostWork: HostWorkRegistry;
  readonly #effectHealth = new EffectReceiptHealth();
  #hostRetirement: Promise<void> | undefined;
  #retiringHost = false;
  #quiescing = false;
  #pauseGeneration = 0;
  #pausePublication = 0;
  #readPrimary: (() => EventStreamDeliveryState) | undefined;
  #parkingWork: Promise<void> | undefined;
  readonly #departureWaiters = new Set<() => void>();
  readonly #quiescingMediaDeadlines = new Map<string, () => void>();
  /** A confirmed approval is consumed once by its next dispatch, never restored from a checkpoint. */
  readonly #budgetApprovals = new Map<
    string,
    {
      readonly amountMicrocents: number;
      readonly preparation: BudgetDispatchPreparation;
      readonly quote?: AllowanceQuote;
    }
  >();
  readonly #dispatchAllowances = new Map<number, DispatchAllowanceToken>();

  #workflowId = '';
  #settled = false;
  #cancelling = false;
  #failure: { readonly nodeId?: string; readonly error: NodeFailure } | undefined;
  #scheduling = false;
  #rerun = false;
  #pauseEpisode = false;
  // A paused vertex frees a dispatch slot before its authority/companions finish writing.
  // Aggregate pause must keep the writer's lease until every such publication is acknowledged.
  #publishingPauses = 0;
  readonly #privateEntries = new Map<string, PrivateAttemptEvidence>();
  #dispatchAdmissionBlocked:
    | {
        readonly reason: RunDispatchBlockedEvent['reason'];
        readonly nodes: Map<string, RunDispatchBlockedEvent['nodes'][number]>;
      }
    | undefined;
  #dispatchHoldWork: Promise<void> | undefined;
  #publishingDispatchHold = false;
  #dispatchHoldPublished = false;
  /** Released but not yet started: retain this exact attempt if admission changes again. */
  readonly #continuationDispatchBases = new Map<string, RunDispatchBlockedEvent['nodes'][number]>();
  /**
   * Serializes the run's durable APPEND, its write and its DELIVERY, in that order (ADR-0078 §1).
   *
   * It began as a delivery-only tail — the persist was started before `await prior` — which left two events
   * for one run overlapping in flight. Moving the await above the write made the one tail carry all three,
   * which is what makes {@link #lastAskedSequenceNumber} well-defined at the call site.
   */
  #deliveryTail: Promise<void> = Promise.resolve();
  /**
   * The sequence number last ASKED of the store for this run, or `-1` before the first append.
   *
   * Read and advanced inside the ordered writer, after ownership admission. A successfully acknowledged
   * terminal advances it too, before any later guarded ask. Advanced for a guarded event whether or not
   * its write lands — see
   * `DurableWriteContext.expectedLastSequenceNumber` for why "asked" rather than "committed" is the value
   * that makes the next append fail closed after a lost write.
   */
  #lastAskedSequenceNumber = -1;
  /**
   * Whether the run's TERMINAL reached the durable log (ADR-0078 §5), surfaced through
   * `RunHandle.durability`. `'uncertain'` means the terminal was delivered in-process but its write did not
   * land and it was handed to the host's `TerminalOutbox` instead — the one state in which a caller must not
   * be told the run completed.
   */
  #terminalDurability: RunDurability = 'pending';
  /** A terminal without a store ACK permanently refuses later asks, preserving its original outbox order. */
  #terminalAppendFailure: { readonly cause: unknown } | undefined;
  /**
   * This run's ownership claim (ADR-0079). Carried on every durable write, so the store refuses one from a
   * process that has been taken over.
   *
   * `undefined` only before the first acquire — which includes `run:started` itself, because the lease row
   * references `runs.id` and so cannot exist until that event is folded. **Deliberately RETAINED after a
   * release**: a released row makes the store's missing-lease arm fire, so a write that somehow escapes the
   * `#owned` check below is still refused rather than silently accepted unguarded.
   */
  #fence: RunFence | undefined;
  /**
   * Whether this process currently HOLDS the lease, as distinct from merely remembering a fence.
   *
   * The two came apart when §4 began releasing on a gate park. A parked run is not being executed, but it is
   * not inert either — its gate deadline, the run-level `timeout_ms` and a cooperative cancel all stay armed
   * by design, and every one of them ends at `#settle`. Without this flag those paths wrote a terminal while
   * unowned, and because a terminal is exempt from the append guard (ADR-0078 §2) and an ABSENT fence is a
   * pass rather than a refusal, the store accepted it — putting a second terminal into a run another process
   * was finishing. That is precisely the divergence ADR-0079 exists to prevent, reintroduced by §4 itself.
   */
  #ownership: RunOwnership = 'unclaimed';
  /**
   * The log head this process left behind when a gate park handed its claim back, captured by `#reclaim`
   * when it re-takes that claim and cleared by the first write the store ACKNOWLEDGES under it. `undefined`
   * whenever no re-taken claim is still unproven.
   *
   * **Why a re-taken claim needs proving (the stale gate card, ADR-0079 §4/§5).** A park deletes the lease
   * row, so another process can resume the run, move its log on and hand the lease back in turn. Its fence
   * is gone with its row, and this process's re-acquire then succeeds under a FRESH fence that the store
   * accepts. Only the compare-and-append (ADR-0078 §2) can tell that the log moved — and its refusal used to
   * read as a store fault, so this process failed the run and wrote `run:failed{internal}` (or Ctrl-C's
   * `run:cancelled`) at a sequence the other process had used: refused by SQLite and held in the outbox for
   * good, while the run was healthy and paused at its next gate.
   *
   * **The choice: classify at the write, not read in `#reclaim`.** The register offered both. A head read in
   * `#reclaim` needs a port `RunStore` does not have (a new method breaks every store double and the SQLite
   * store), or a full checkpoint load whose ADR-0075 strict read can fail a plain cancel, and it would be a
   * second statement outside the write's transaction. The guarded append already compares the head INSIDE
   * that transaction, atomically with the fence, so the only change needed is to read its refusal correctly:
   * until a write under the re-taken claim is acknowledged, an `AppendConflictError` whose durable head is not
   * this one means another writer moved the log, and that is ownership loss (§5) — no terminal, no outbox
   * entry, the re-taken row released by its exact fence. A terminal is exempt from the append guard, so while
   * this is set a terminal is guarded against this head; that is the Ctrl-C case, whose first write is the
   * terminal. The CR-11 hand-back rule is unchanged: the claim is still handed back at every re-pause and
   * re-taken before writing; the re-take is only trusted once a write under it lands.
   *
   * What is recorded is the value of `#lastAskedSequenceNumber` at the moment of the re-take, in `#reclaim`: the
   * last sequence ASKED before the park, not the last one acknowledged (the two are equal only if every earlier
   * write settled before the park). It is then compared against the durable head a conflict reports, rather
   * than against the LIVE `#lastAskedSequenceNumber`, which a failed guarded ask of this process's own has
   * already moved on. So a conflict caused by that failed ask (the log did not move; the guard is failing
   * closed as ADR-0078 intends) keeps its ordinary store-fault handling instead of being misread as a
   * takeover.
   */
  #reclaimedHead: number | undefined;
  /**
   * Builds a per-node effect journal from a run correlation (ADR-0080). Injected as a FACTORY rather than a
   * port, because the correlation differs per node and per retry attempt and only the run loop knows both.
   */
  readonly #effectJournal: ((correlation: EffectCorrelation) => EffectDispatchPort) | undefined;
  /** The journal's READ half — the resume gate (effect-journal.md §4). Absent when no host wired one. */
  readonly #effectResume: EffectResumePort | undefined;
  /** The owning engine's identity — passed in, never minted here, so one engine is one owner. */
  readonly #ownerId: string;
  /**
   * Set when a durable write was refused by the FENCE rather than by a store fault (ADR-0079 §5).
   *
   * It suppresses the terminal entirely. A fenced process knows it lost; it does NOT know what happened to
   * the run, because the new owner may be completing it right now. Writing `run:failed` would be a durable
   * lie about somebody else's run — and could not be written anyway, since the fence rejects it too.
   */
  /** Guards {@link RunExecution.#settleFenced} so overlapping discovery points tear down exactly once. */
  #fencedSettled = false;
  /** Consecutive heartbeats that could not be written — bounded tolerance, see `#beat`. */
  #missedBeats = 0;
  /** Disarms the lease heartbeat. Cleared at settle, like every other timer this run arms. */
  #heartbeatDisarm: (() => void) | undefined;
  /** Ends local iteration after fencing, detachment or an unpublishable terminal. */
  #closeStream: ((error?: 'internal') => void) | undefined;
  #startEpochMs = 0;
  readonly #inlineSessionId: string | undefined;
  readonly #inlineSessionUsdMaximum: number | undefined;
  #markedStarterStamped = false;
  /** Latest wall-clock observation at marked admission boundaries; backwards clocks refuse new work. */
  #v2AdmissionClockMs = 0;
  #markedBarrierPersisted = false;
  /**
   * Node dispatches this run has made — ADR-0086 §4's runtime backstop, and the one W3 ceiling that cannot
   * be checked at admission because it is a property of what a run DOES, not of what it says.
   *
   * Incremented where `node:started` is emitted, and seeded from the checkpoint on resume, so it counts the
   * run rather than this process's slice of it.
   */
  readonly #childWaits = new Map<string, number>();
  readonly #parkedChildren = new Map<string, string>();
  #nodeDispatches = 0;
  // Reserve before an asynchronous start or retry promise. Consume in the
  // same turn as incrementing the durable-event counter, or release on exit.
  readonly #dispatchReservations = new Set<string>();
  #dispatchHeadroom(): number {
    return Math.max(
      0,
      ADMISSION_CEILINGS.nodeDispatchesPerRun -
        this.#nodeDispatches -
        this.#dispatchReservations.size,
    );
  }
  /** Serialised bytes of every node output kept so far — `CR-32`'s workflow-state bound. */
  #workflowStateBytes = 0;
  #cumulativeCostMicrocents = 0;
  #totalInputTokens = 0;
  #totalOutputTokens = 0;

  constructor(params: {
    runId: string;
    inlineSessionId?: string;
    inlineSessionUsdMaximum?: number;
    plan: RunPlan;
    recoveryJobs?: Map<string, MediaStatusReader>;
    workflow: WorkflowDefinition;
    inputs: Readonly<Record<string, unknown>>;
    executionMode: ExecutionMode;
    catalogAdmissionVersion?: CatalogAdmissionVersion;
    composition?: CompositionBinding;
    checkPrivateContinuation?: WorkflowEngineDeps['checkPrivateContinuation'];
    approvalCeilingMicrocents?: number;
    checkDispatchAdmission?: NonNullable<WorkflowEngineDeps['checkDispatchAdmission']>;
    eventConsumption: EventConsumption;
    host: ExecutionHost;
    executor: NodeExecutor;
    bus: RunEventBus;
    capacity: number;
    onSettled: (runId: string) => void;
    onDetached: (runId: string) => void;
    /** The owning engine's lease identity (ADR-0079 §1). */
    ownerId: string;
    /** Builds a per-node effect journal from a run correlation (ADR-0080); absent ⇒ effects are refused. */
    effectJournal?: (correlation: EffectCorrelation) => EffectDispatchPort;
    effectResume?: EffectResumePort;
    resolverCapabilities: ResolverCapabilities;
    maxTokensEstimate?: number;
    /** The user-pricing overlay (2.5.G S10, ADR-0065 §2) — into the workflow PRE-EGRESS governor so a user-priced
     *  model is enforced by `budget`. Host-injected; the realized path rides the runner's own `resolvePrice`. */
    resolvePrice?: PricingOverlay;
    resolveEndpoint?: (provider: ProviderId) => EndpointKind;
    onUnpriced?: (
      model: string,
      capMicrocents: number,
      modalities?: readonly MediaBilledModality[],
    ) => void;
    onLegacyMediaJobHold?: (nodeIds: readonly string[]) => void;
    /** When present, the run is REHYDRATED from this checkpoint (resume) rather than started fresh (1.R). */
    checkpoint?: CheckpointState;
    restoredNodeDeadlineStarts?: ReadonlyMap<string, number>;
    resumePreparation?: {
      readonly gateId: string;
      readonly preparation: BudgetDispatchPreparation;
      readonly context: WorkflowContextProjection;
      readonly provenance: WorkflowProvenance;
    };
  }) {
    this.runId = params.runId;
    this.#inlineSessionId = params.inlineSessionId;
    this.#inlineSessionUsdMaximum = params.inlineSessionUsdMaximum;
    this.#hostWork = new HostWorkRegistry(params.runId, () => this.#wakeDeparture());
    this.#plan = params.plan;
    this.#workflow = params.workflow;
    this.#inputs = params.inputs;
    this.#executionMode = params.executionMode;
    this.#catalogAdmissionVersion = params.catalogAdmissionVersion;
    this.#composition = params.composition;
    this.#markedBudgetRejectionOnly =
      params.checkpoint?.catalogAdmissionVersion !== undefined &&
      params.catalogAdmissionVersion === undefined;
    this.#checkPrivateContinuation = params.checkPrivateContinuation;
    this.#checkDispatchAdmission = params.checkDispatchAdmission;
    this.#eventConsumption = params.eventConsumption;
    this.#host = params.host;
    this.#executor = params.executor;
    this.#resolverCapabilities = params.resolverCapabilities;
    this.#bus = params.bus;
    this.#onSettled = params.onSettled;
    this.#onDetached = params.onDetached;
    this.#ownerId = params.ownerId;
    this.#effectJournal = params.effectJournal;
    this.#effectResume = params.effectResume;
    this.#abort = params.host.newAbortController();

    this.#provenance =
      params.resumePreparation?.provenance ?? createWorkflowProvenance(params.workflow);
    this.#secretInputNames = this.#provenance.secretInputNames;
    this.#maskedInputs = maskInputs(params.inputs, this.#secretInputNames);
    this.#maxTokensEstimate = params.maxTokensEstimate ?? DEFAULT_MAX_TOKENS_ESTIMATE;
    this.#resolvePrice = params.resolvePrice;
    if (params.resumePreparation !== undefined) {
      this.#resumePreparation = params.resumePreparation;
      this.#resolvedContext = params.resumePreparation.context;
    }
    // UNCONDITIONAL, unlike the governor below (ADR-0077 §5). The conservative half is inherently
    // budget-scoped — no cap, nothing to reserve — but a run without a budget still spends real money, so a
    // ledger that only existed alongside a governor would silently skip every unbudgeted run. It fronts the
    // join for BOTH chains, so `flushConservative` is wired to the governor once that exists.
    this.#money = new MoneyDurability({
      beginUsageInvocation: async (draft) => {
        if (this.#settled || this.#abort.signal.aborted)
          throw new Error('Run no longer admits usage');
        const invocation = Object.freeze({
          producerId: this.#ownerId,
          ordinal: ++this.#usageOrdinal,
          dispatchId: String(this.#dispatchIdForVertex.get(draft.nodeId) ?? 0),
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        });
        const acknowledgement = await this.#emitDurable({
          type: 'cost:usage_pending',
          runId: this.runId,
          nodeId: draft.nodeId,
          model: draft.model,
          invocation,
          ...(draft.providerManaged === true ? { providerManaged: true } : {}),
          ...(draft.mediaSubmission === true ? { mediaSubmission: true } : {}),
        });
        if (acknowledgement.kind !== 'persisted')
          throw new DurableAppendNotPersistedError(acknowledgement);
        return invocation;
      },
      emitUsageDisposition: async (draft) => {
        const acknowledgement = await this.#emitDurable(
          {
            ...draft,
            type: 'cost:usage_disposition',
            runId: this.runId,
          },
          { receipt: true },
        );
        if (acknowledgement.kind !== 'persisted')
          throw new DurableAppendNotPersistedError(acknowledgement);
      },
      emit: async (draft, cumulativeCostMicrocents) => {
        // Each required money append observes its own store ACK, independently of earlier failures,
        // cancellation and ownership refusal. A total ordinary writer is not a money durability ACK.
        const acknowledgement = await this.#emitDurable(
          {
            ...draft,
            type: 'cost:attempt_settled',
            runId: this.runId,
            // The total CAPTURED AT `record()` TIME, passed in — deliberately not a fresh read of
            // `#cumulativeCostMicrocents` here. `#nodeEmit`'s `cost:updated` arm folds the charge into the
            // counter and the turn core records strictly after that, so the captured value satisfies
            // `refineCostAttemptSettled`'s "cumulative already includes this charge" by construction. Reading it
            // HERE would not: this callback is chained behind the previous write's `persistEvent`, so under a
            // `fan_out` — concurrent nodes sharing one chain — it can run after several more attempts have
            // settled and report their money as this attempt's running total.
            cumulativeCostMicrocents,
          },
          { receipt: true },
        );
        if (acknowledgement.kind !== 'persisted') {
          throw new DurableAppendNotPersistedError(acknowledgement);
        }
      },
      ...(params.plan.budget === undefined && !params.composition
        ? {}
        : { flushConservative: async () => this.#budgetGovernor?.flushCommitments() }),
    });
    if (params.plan.budget !== undefined || params.composition) {
      this.#budgetGovernor = new BudgetGovernor({
        // An uncapped child still owns its receipts and can ask for
        // an allowance against a pause policy further up the tree.
        budget: params.plan.budget ?? { on_exceed: 'fail' },
        ...(params.approvalCeilingMicrocents === undefined
          ? {}
          : { approvalCeilingMicrocents: params.approvalCeilingMicrocents }),
        defaultMaxTokensEstimate: this.#maxTokensEstimate,
        emit: async (draft) => {
          const acknowledgement = await this.#emitDurable({ ...draft, runId: this.runId });
          // Warning delivery remains best-effort; a required conservative commitment does not.
          if (draft.type === 'budget:estimate_committed' && acknowledgement.kind !== 'persisted') {
            throw new DurableAppendNotPersistedError(acknowledgement);
          }
        },
        ...(params.resolvePrice === undefined ? {} : { resolvePrice: params.resolvePrice }),
        ...(params.resolveEndpoint === undefined
          ? {}
          : { resolveEndpoint: params.resolveEndpoint }),
        ...(params.onUnpriced === undefined ? {} : { onUnpriced: params.onUnpriced }),
        ...(params.onLegacyMediaJobHold === undefined
          ? {}
          : { onLegacyMediaJobHold: params.onLegacyMediaJobHold }),
      });
      // ADR-0074 §3: an abort must ALWAYS be able to break the legacy-media-job hold. A `checkPreEgress`
      // suspended in it keeps its node counted as `running`, so `#step` never reaches `#countRunning() === 0`
      // and the run never emits a terminal — an unkillable run, which is strictly worse than the
      // under-reservation the hold prevents. The awaited job cannot rescue it either: its poll returns silently
      // once the signal is aborted. Registered ONCE here, so no future abort site can forget it.
      //
      // Covered at the ENGINE level since #W15-16 (`engine.test.ts`, "an abort always breaks the legacy
      // media-job hold"): a budgeted resume with a legacy media job AND a concurrent sibling, cancelled
      // mid-hold. Deleting this listener makes that test TIME OUT rather than fail an assertion — the run
      // never terminates, which is the defect stated exactly. The governor's own release stays pinned in
      // isolation by `budget-governor.test.ts`; this composition — unit-correct parts, untested together —
      // is what let the hang ship.
      this.#abort.signal.addEventListener('abort', () => {
        this.#budgetGovernor?.releaseAllLegacyMediaJobHolds();
      });
      if (params.composition) {
        const binding = params.composition;
        const prior = binding.descendantUsage?.();
        if (prior) this.#budgetGovernor.restoreDescendantUsage(prior.realized, prior.conservative);
        this.#lane = new CompositionLane(
          {
            runId: this.runId,
            governor: this.#budgetGovernor,
            limit: params.plan.maxParallel ?? DEFAULT_MAX_PARALLEL,
            pause: params.plan.budget?.on_exceed === 'pause_for_approval',
            authority: binding.current,
            current: () => {
              if (!this.#canAuthorizeBudget() || !this.#fence) return false;
              const owned = binding.owns?.(this.#fence) === true;
              const timeout = this.#plan.timeoutMs;
              if (timeout === undefined || this.#elapsedMs() < timeout) return owned;
              this.#runTimerActor(() => this.#onRunTimeout(timeout));
              return false;
            },
          },
          binding.parentLane,
        );
        if (params.checkpoint || retainedDescendant(binding))
          restoredLanes.set(this.#lane, binding.plan);
      }
    }

    // **ADR-0085 §3 — one grace window, armed off the abort signal itself.** Registered here,
    // UNCONDITIONALLY, and both of those words are the decision. Here, because the listener above solved
    // this exact class once already and its comment says why: "registered ONCE here, so no future abort site
    // can forget it" — there are multiple `#abortRun()` sites and a per-site arm is a per-site omission
    // waiting to happen. Unconditionally, because that sibling sits inside `plan.budget !== undefined` and
    // therefore never protects an unbudgeted run; this one bounds the CLASS, including causes nobody has
    // enumerated yet.
    //
    // What it bounds is the wait for the EXECUTOR, not the durability of the terminal. `NodeExecutor.execute`
    // returns an arbitrary promise (`node-executor.ts`), so an implementation that ignores `ctx.signal` and
    // never settles keeps its vertex `running`, `#step` never reaches `#countRunning() === 0`, and the run
    // has no terminal — forever. ADR-0036's Consequences call that "structurally impossible"; it was not,
    // and ADR-0085 §6 states which half stays conditional (a `RunStore` that never settles still hangs).
    this.#abort.signal.addEventListener('abort', () => {
      this.#armGraceWindow();
    });

    if (params.checkpoint === undefined) {
      for (const id of params.plan.vertices.keys()) {
        this.#states.set(id, { status: 'pending' });
      }
    } else {
      this.#checkpoint = params.checkpoint;
      if (params.recoveryJobs !== undefined) {
        this.#statusReaders = params.recoveryJobs;
        if (hasBlockedDispatch(params.checkpoint)) this.#recoveryJobs = params.recoveryJobs;
      }
      this.#markedBarrierPersisted = params.checkpoint.catalogAdmissionVersion !== undefined;
      this.#seedFromCheckpoint(params.plan, params.checkpoint, params.bus, params.runId);
      for (const [nodeId, started] of params.restoredNodeDeadlineStarts ?? [])
        this.#nodeDeadlineStartMs.set(nodeId, started);
    }
    this.handle = createRunHandle(
      params.bus,
      params.runId,
      () => {
        // The handle's cancel is a best-effort surface action (e.g. a UI button): idempotent and safe
        // to call after the run has already terminated. The programmatic `engine.cancel(runId)` keeps
        // the strict contract (throws `run_already_terminal` on misuse).
        try {
          this.requestCancel();
        } catch (error) {
          if (
            !(
              error instanceof EngineStateError &&
              (error.code === 'run_already_terminal' || error.code === 'invalid_decision')
            )
          ) {
            throw error;
          }
        }
      },
      params.capacity,
      () => this.#terminalDurability,
      (close) => {
        this.#closeStream = close;
      },
      (read) => {
        this.#readPrimary = read;
      },
      () => this.#depart(),
      this.#eventConsumption,
    );
  }

  /**
   * Pin a node's produced media to content-addressed handles, so everything downstream holds bytes we own
   * (`CR-54`). Named for the OUTPUT, not for urls: `deInlineMedia` rewrites **every** in-flight carrier, so
   * a `base64` source becomes a handle here too. That is the wider (and correct) behaviour — the run scope
   * ends up durable-safe rather than half-pinned — but it is wider than "a url", and an author reading
   * `run.outputs.gen.image.source.data` sees a handle where inline bytes used to be.
   *
   * Bounded before it fetches. A node output can legally carry thousands of url parts inside
   * `SIZE_BOUNDS.nodeOutputBytes` (a url part serialises to well under a hundred bytes, and the size check
   * measures the POINTER), and each one would become its own multi-megabyte download that no admission
   * reserved and no `cost:updated` reported. The producer need not even be a provider: an authored
   * `transform` can fabricate a url media part, and so can an MCP tool result, which ADR-0088 treats as
   * hostile outright. So the count is refused up front rather than discovered as egress.
   *
   * Every media occurrence requires independent byte evidence, including existing handles. With no
   * store, media refuses here before it can enter workflow state or a `save_to` write. This is the I3 gate:
   * full `deInlineMedia` hard-fails on a raw buffer, a loose base64 source, an unknown source kind, an
   * unknown mimeType, and a url with no streaming hook. An earlier draft of this comment called it "not a
   * second I3 gate", which read as "this cannot fail" — and the ordering of its failure is exactly what
   * had to be got right.
   *
   * Text-only output still returns an owned graph, so caller mutation cannot introduce media while
   * publication is awaiting a host operation.
   */
  async #pinMediaOutput(outcome: NodeOutcome, nodeId: string): Promise<NodeOutcome> {
    if (outcome.kind !== 'completed' && outcome.kind !== 'branch') {
      return outcome;
    }
    return { ...outcome, output: await this.#pinMediaValue(outcome.output, nodeId) };
  }

  /**
   * The pin itself, over any value. Shared by the node-output path and the human-gate resume payload —
   * a gate payload is a first resolution too (a human uploads or a surface attaches media), and it takes
   * the one route into `#states` that does not pass through `#settleCompleted`.
   */
  async #pinMediaValue(value: unknown, nodeId: string): Promise<unknown> {
    try {
      const pinned = await deInlineMedia(
        value,
        this.#host.mediaStore,
        this.#mediaEgress(),
        (unpinned) => this.#reserveMediaParts(unpinned, nodeId),
      );
      await this.#admitMediaValue(pinned);
      return pinned;
    } catch (error) {
      // Keep egress, validation and cancellation classification without publishing source details.
      throw NodeMediaPinError.from(error, nodeId, this.#abort.signal.aborted);
    }
  }

  /** The shared snapshot owns the counted graph before this callback runs, with no preceding await. */
  #reserveMediaParts(unpinned: number, nodeId: string): void {
    // The RUN-level backstop. The per-node ceiling bounds one output; a 50-wide `fan_out` at 32 parts each
    // is ~1,600 fetches in one graph layer, which is the multiplication ADR-0086 §4 exists to catch.
    if (
      unpinned > ADMISSION_CEILINGS.mediaPartsPerNodeOutput ||
      this.#pinnedMediaParts + unpinned > ADMISSION_CEILINGS.mediaPartsPerRun
    )
      throw NodeMediaPinError.partsExceeded(nodeId, unpinned, this.#pinnedMediaParts);
    this.#pinnedMediaParts += unpinned;
  }

  /** Required pre-publication metadata admission, separate from post-ACK best-effort retention. */
  async #admitMediaValue(value: unknown): Promise<void> {
    const batch = collectMediaForAdmission(value);
    if (batch.length === 0) return;
    const port = this.#host.mediaReferences;
    if (port === undefined) return; // a byte-verified volatile embedding need not retain SQLite metadata
    if (typeof port.admitProducedMedia !== 'function')
      throw new MediaAdmissionError('store_contract');
    await port.admitProducedMedia(batch);
  }

  // --- lifecycle ------------------------------------------------------------------------------

  begin(): Promise<void> {
    // A terminal may be published while workflow-id/context/claim work is still pending. Own the
    // complete continuation before entering any host port; retirement joins it outside this root.
    return this.#hostWork.invoke(() => this.#begin());
  }

  #startupStopped(): boolean {
    return this.#settled || this.#abort.signal.aborted;
  }

  async #begin(): Promise<void> {
    try {
      this.#startEpochMs = Date.parse(this.#host.clock.now());
      if (this.#startupStopped()) return;
      if (!activeTextProfile(this.#catalogAdmissionVersion)) this.#armRunTimeout();
      if (this.#startupStopped()) return;
      this.#workflowId = await this.#host.store.resolveWorkflowId(this.#workflow.workflow.id);
      if (this.#startupStopped()) return;
      await this.#emitDurable({
        type: 'run:started',
        runId: this.runId,
        workflowId: this.#workflowId,
        inputs: this.#maskedInputs,
        executionMode: this.#executionMode,
      });
      if (this.#startupStopped()) return;
      // **Ownership is taken right AFTER `run:started`, not before it — a deviation from ADR-0079 §3 that
      // the FK forced, recorded rather than quietly absorbed.** §3 said the lease row is created inside the
      // same transaction as the fold; `run_leases.run_id` references `runs.id`, and that row only exists
      // once `run:started` has folded, so an acquire before the first event fails the foreign key. Doing it
      // here keeps the store free of any lease coupling.
      //
      // The window it opens is a run that is durable and momentarily unowned. The only process that can see
      // the run in it is one calling `reconcile()` (the CLI does at every `run`/`gate` start and Home open,
      // 2.6.G), and `reconcile()` leaves a run younger than one lease TTL alone, so a reconciler with that rule
      // never settles it (the CLI's `history/reconcile.test.ts` drives one into this window and the run
      // completes). A reconciler without it — a development build before the rule, or a clock more than a TTL
      // off, either way — can: it writes `run:failed{internal}` and releases its claim, so the acquire below usually
      // SUCCEEDS; our next guarded write then conflicts with that terminal, no node
      // runs, and the store refuses our own terminal behind it (`RunAlreadyTerminalError`), which is held in
      // the outbox and reported `uncertain`. If the reconciler still holds its claim, the acquire is refused and
      // our terminal takes the reconciler's sequence number: the store's terminal refusal stops it, with
      // `UNIQUE(run_id, seq)` as the fallback behind that refusal. If our terminal commits before the
      // reconciler's, the reconciler's guarded write is the one refused, and ours stands. One terminal either
      // way, never two.
      if (!(await this.#acquireLease('start'))) {
        // Name it. Without a `#failure` this settles on the generic default — `internal: "the run failed"` —
        // so a user whose `history.db` is locked, unmigrated or read-only saw every `relavium run` die with a
        // message pointing at nothing. The comment above names the other cause, a reconcile that claimed the
        // run in the window; the event names both. Secret-free: no path, no store detail, just what could not
        // be established.
        this.#failure = {
          error: {
            code: 'internal',
            message:
              'the run could not take ownership of its own id — another relavium process claimed it first, or the host run-lease port refused it',
            retryable: false,
          },
        };
        await this.#settle('run:failed');
        return;
      }
      // An acquisition already entered before cancellation still owes exact-fence cleanup. Keep
      // that returned claim for retirement, but do not enter context or dispatch after it resolves.
      if (this.#startupStopped()) return;
      if (this.#catalogAdmissionVersion !== undefined) {
        const acknowledgement = await this.#emitDurable({
          type: 'run:admission_contract',
          runId: this.runId,
          version: this.#catalogAdmissionVersion,
        });
        if (acknowledgement.kind !== 'persisted')
          throw new DurableAppendNotPersistedError(acknowledgement);
        if (this.#startupStopped()) return;
      }
      await this.#startUsageCoverage('complete');
    } catch (error) {
      // Could not even start the run (e.g. the store rejected) — close with the single terminal event
      // rather than leaving a started-but-never-finished run. Never swallowed: it becomes run:failed.
      //
      // **Carry the breach's own message when there is one.** A `RunLoopInvariantError` here already knows
      // WHICH invariant broke and with what numbers — an oversized `run:started`, or a media-bearing draft
      // with no store — and discarding it leaves the generic "the run failed", which is the undiagnosable
      // report the lease branch thirty lines above was written to avoid. The code stays `internal` (the
      // taxonomy is closed and this is an engine-side fault); only the message gets more useful.
      if (error instanceof RunLoopInvariantError && this.#failure === undefined) {
        this.#failure = { error: { code: 'internal', message: error.message, retryable: false } };
      }
      await this.#settle('run:failed');
      return;
    }
    // Resolve the workflow `context:` once (eager-once `ctx.*`) before any node runs. A failure closes the
    // run loudly (run:failed) rather than running nodes against an empty/partial context (a mis-route risk).
    if (!(await this.#resolveContextOrFail())) {
      await this.#settle(this.#cancelling ? 'run:cancelled' : 'run:failed');
      return;
    }
    if (this.#startupStopped()) return;
    this.#schedule();
  }

  /**
   * Arm the run-level `timeout_ms` timer (ADR-0028). Idempotent: disarms any prior timer first. The
   * timer fires once and fails the run with `run_timeout` if it elapses before the run settles.
   */
  #armRunTimeout(): void {
    this.#disarmRunTimeout();
    if (this.#settled || this.#abort.signal.aborted) return;
    const timeoutMs = this.#plan.timeoutMs;
    if (timeoutMs === undefined) {
      return;
    }
    // **The REMAINING time, not the full duration — `CR-22`.** `timeout_ms` is a bound on the run's total
    // wall-clock (ADR-0028), and this method is called on a fresh `begin()` AND on both resume paths. Arming
    // the full duration each time made the cap renew on every resume: a run crashed and resumed ten times got
    // ten times its authored budget, which is the opposite of a cap. The engine already holds everything the
    // fix needs — `#seedFromCheckpoint` restores `#startEpochMs` from the checkpoint's `startedAtMs`
    // (deliberately, so a resumed run's terminal reports total wall-clock), and both resume call sites arm
    // AFTER that seeding. So `#elapsedMs()` is the true pre-resume elapsed here, and nothing new is
    // persisted: the absolute deadline is derived, not stored a second time.
    //
    // A run whose budget is ALREADY exhausted when it resumes arms at zero rather than being refused: the
    // timer fires on the next tick and settles through the one `#onRunTimeout` path, so an expired resume and
    // an expiring live run produce the identical `run:timeout` + `run_timeout` terminal. Refusing it here
    // instead would be a second, differently-shaped exit for the same condition.
    // Clamped on BOTH sides, the same way the gate re-arm is. `#elapsedMs()` differences this process's
    // clock against `#startEpochMs`, which `#seedFromCheckpoint` seeds from ANOTHER process's `run:started`
    // timestamp — so a resuming clock running behind produces a negative elapsed and a remaining LARGER than
    // the authored cap. Measured at an hour of skew: a 60 000 ms cap re-armed at 3 660 000 ms, 61×. The gate
    // half had this clamp from the Step 3 review and the run half twenty-five lines away did not; same
    // exposure, same one-line fix, simply not carried across.
    const remainingMs = Math.max(0, Math.min(timeoutMs, timeoutMs - this.#elapsedMs()));
    if (this.#settled || this.#abort.signal.aborted) return;
    const disarm = armLongTimer(
      remainingMs,
      () => {
        this.#runTimerActor(() => this.#onRunTimeout(timeoutMs));
      },
      (ms, fire) => this.#armHostTimer(ms, fire, 'work'),
    );
    // A host timer factory can reenter cancellation before returning its cleanup receipt. The
    // terminal sweep cannot see that receipt yet, so dispose it here instead of installing it late.
    if (this.#settled || this.#abort.signal.aborted) {
      disarm();
      return;
    }
    this.#runTimeoutDisarm = disarm;
  }

  /**
   * Arm the post-abort grace window (ADR-0085 §3). Idempotent: the abort signal fires once, but `abort()` is
   * called from several sites and a re-entrant arm would double-count the window.
   */
  #armGraceWindow(): void {
    // A seeded checkpoint is still passive: no node or poll needs a grace backstop yet.
    if (this.#graceDisarm !== undefined || this.#settled || this.#checkpoint !== undefined) {
      return;
    }
    let fired = false;
    const expire = () => {
      if (fired) return;
      fired = true;
      // Nothing may float out of a timer callback (the same rule `#step`'s `#dispatch` call site follows).
      // `#onGraceElapsed` is the last thing standing between a hung executor and a run with no terminal,
      // so it must not itself become the reason there is none: an unhandled rejection here is fatal under
      // Node's default `--unhandled-rejections=throw`, and it would kill the process mid-run rather than
      // settle it.
      this.#runTimerActor(() =>
        this.#onGraceElapsed().catch(() => {
          if (!this.#settled && this.#failure === undefined && !this.#cancelling) {
            this.#failure = {
              error: {
                code: 'internal',
                message: 'the grace-window backstop failed while abandoning the run',
                retryable: false,
              },
            };
          }
          this.#schedule();
        }),
      );
    };
    try {
      this.#graceDisarm = this.#armHostTimer(GRACE_WINDOW_MS, expire, 'deadline');
    } catch {
      // A broken host timer cannot extend the grace period indefinitely. Retire
      // the dispatch locally, retaining the raw work barrier for host departure.
      expire();
    }
  }

  /**
   * Re-arm one rehydrated gate's deadline against its ABSOLUTE `expiresAt` (`CR-22`).
   *
   * Extracted from `#seedFromCheckpoint`, which the inline version pushed to a cognitive complexity of 18
   * against Sonar-Way's threshold of 15 — a nested conditional with a nested ternary inside a loop. The
   * seeding loop reads as a list of restorations again, and this reads as one decision.
   *
   * This was deferred for a long time on the reasoning that "the gate this resume targets has its decision
   * applied immediately" — true of the TARGET gate, and silent about every other one. A multi-gate run, or a
   * crash while parked, rehydrated its remaining gates with no timer at all, so their deadlines stopped
   * existing until the next restart. The data was already durable on `human_gate:paused`, whose schema says
   * it rides there for exactly this; only the fold and this arm were missing.
   */
  #reArmGateDeadline(gate: CheckpointPendingGate): void {
    if (gate.expiresAt === undefined || gate.timeoutAction === undefined) {
      return;
    }
    // Clamped on BOTH sides. `Math.max` stops a past deadline arming a negative duration; `Math.min` stops a
    // resuming process whose clock runs BEHIND the one that parked the gate from granting more patience than
    // the author wrote — measured at an hour of skew, a 1 000 ms gate re-armed at 3 601 000 ms. The authored
    // duration is the ceiling; the absolute instant is the target.
    const untilExpiryMs = Date.parse(gate.expiresAt) - Date.parse(this.#host.clock.now());
    const remainingMs = Math.max(
      0,
      gate.timeoutMs === undefined ? untilExpiryMs : Math.min(untilExpiryMs, gate.timeoutMs),
    );
    // A gate whose deadline has ALREADY passed arms at zero and fires on the next tick rather than being
    // resolved inline: the timeout then travels the one `#onGateTimeout` path, so a past-deadline resume and
    // a live expiry produce the identical events in the identical order.
    const action = gate.timeoutAction;
    const disarm = armLongTimer(
      remainingMs,
      () => {
        this.#runTimerActor(() => this.#onGateTimeout(gate.gateId, gate.nodeId, action));
      },
      (ms, fire) => this.#armHostTimer(ms, fire, 'work'),
    );
    this.#gateTimers.set(gate.gateId, disarm);
  }

  #disarmGraceWindow(): void {
    if (this.#graceDisarm !== undefined) {
      this.#graceDisarm();
      this.#graceDisarm = undefined;
    }
  }

  /**
   * The grace window elapsed and the run has still not settled — stop waiting for the executor.
   *
   * Every entered start still `running` is settled `node:failed` FIRST, so the durable log has no `node:started`
   * without a partner (ADR-0085 §4) and `step_executions` stays consistent. The message is fixed text
   * rather than free prose because `cancelled` alone would read as "the user cancelled this node", when
   * what happened is that the engine stopped waiting.
   */
  async #onGraceElapsed(): Promise<void> {
    this.#graceDisarm = undefined;
    if (this.#settled) {
      return;
    }
    // **Latch FIRST, synchronously, before any await.** Clearing the tokens alone was not a cutoff: `#step`
    // awaits its `node:started` persist and then calls `#dispatch` without re-reading the run's state, so a
    // node claimed before the window elapsed could still START after it — a fresh token, an executor invoked
    // on an already-aborted signal, and a `cost:updated` accepted for work the run had stopped waiting for.
    this.#noNewDispatch = true;
    this.#activeDispatchByVertex.clear();
    // **The LIVE `keys()`, not a `[...]` snapshot.** `Map.prototype.delete` tombstones the entry in place —
    // it never splices the backing list — and the map iterator advances past the entry it has already
    // yielded, so deleting the one this loop is standing on skips nothing. Measured, not assumed. A snapshot
    // would differ only for an entry ADDED mid-loop, and there the live form is the SAFER one: it disarms
    // the late arrival instead of leaking a timer past the terminal.
    for (const vertexId of this.#nodeDeadlineDisarm.keys()) this.#disarmNodeDeadline(vertexId);
    for (const [vertexId, state] of this.#states) {
      if (state.status !== 'running' || this.#unstartedClaims.has(vertexId)) continue;
      const vertex = this.#plan.vertices.get(vertexId);
      if (vertex === undefined) continue;
      // Through `#settleFailed`, not a hand-rolled draft. A first version wrote the event inline and it
      // silently lost three things `#settleFailed` stamps: the secret-free `correlationId` that ADR-0036
      // calls the single producer-side translation point, the `cumulativeCostMicrocents` snapshot whose
      // schema comment says "the engine always populates it", and the real attempt number — it hard-coded
      // 1, so a node abandoned on attempt 3 logged attempt 1. An abandoned node's record is the ONLY record
      // it gets; making it the thinnest one in the log is the wrong place to economise.
      try {
        await this.#settleFailed(
          vertex,
          { code: 'cancelled', message: GRACE_ABANDON_MESSAGE, retryable: false },
          this.#lastAttemptByVertex.get(vertexId) ?? 1,
        );
      } catch {
        // **One vertex's terminal failing must not abandon the others.** `#settleFailed` is not the total
        // path its callers assume: `#emitDurable` absorbs store faults, but `#bus.next` — which stamps the
        // sequence number and Zod-parses the candidate — runs OUTSIDE that try, and so does
        // `this.#host.ids.newId()` in the draft. A throw from either used to abort this whole loop, leaving
        // every remaining abandoned node with no `node:failed` (the omission §4 forbids), skipping the
        // `#failure` fallback below, and skipping `#schedule()` — a run with no terminal at all, produced by
        // the very backstop whose job is to guarantee one.
        //
        // Continuing is safe and is what the invariant wants: `#settleFailed` sets `status = 'failed'` and
        // records `#failure` BEFORE it emits, both synchronously, so the vertex is already marked and the
        // run already has a cause. What is lost is one durable event that could not be written anyway.
      }
    }
    // If nothing set a cause, the run-level `timeout_ms` is what aborted us — say so rather than shipping a
    // terminal with an undefined reason (ADR-0085 §3).
    if (this.#failure === undefined && !this.#cancelling) {
      this.#failure = {
        error: {
          code: 'run_timeout',
          message: 'the run was aborted and its executors did not settle within the grace window',
          retryable: false,
        },
      };
    }
    this.#schedule();
  }

  #disarmRunTimeout(): void {
    if (this.#runTimeoutDisarm !== undefined) {
      this.#runTimeoutDisarm();
      this.#runTimeoutDisarm = undefined;
    }
  }

  async #onRunTimeout(timeoutMs: number): Promise<void> {
    if (this.#settled) {
      return;
    }
    this.#disarmRunTimeout();
    const elapsedMs = this.#elapsedMs();
    // **Decide and ABORT first; write the diagnostic second (ADR-0085 §3).** This was the other way round,
    // and the ordering was load-bearing in the wrong direction: `#emitDurable` awaits the store, so a store
    // that never settles meant the abort never fired — and the grace window below, which arms off the abort
    // signal, never armed either. The rescue path was defeated by the very stall it exists to rescue. The
    // `run:timeout` event is a RECORD of a decision already taken, so nothing is lost by writing it after.
    this.#failure = {
      error: {
        code: 'run_timeout',
        message: `the run exceeded its ${timeoutMs} ms timeout`,
        retryable: false,
      },
    };
    this.#abortRun();
    // The marked starter may time out while its first append or the owned
    // admission barrier is pending. Only terminal reconciliation is legal
    // until that barrier is durable.
    if (activeTextProfile(this.#catalogAdmissionVersion) && !this.#markedBarrierPersisted) {
      this.#schedule();
      return;
    }
    await this.#emitDurable({
      type: 'run:timeout',
      runId: this.runId,
      elapsedMs,
      timeoutMs,
    });
    if (!this.#settled) {
      this.#schedule();
    }
  }

  /** Required engine-owned projection; an absent value is never implicit clean context. */
  #contextProjection(): WorkflowContextProjection {
    if (this.#resolvedContext === undefined) throw new WorkflowContextError();
    return this.#resolvedContext;
  }

  /**
   * Resolve the workflow `context:` map into the frozen `ctx.*` namespace (the spec's eager-once context),
   * threaded to every node via {@link NodeExecContext.ctx}. Returns `false` on failure: a cancel mid-resolve
   * leaves `#failure` unset (the caller settles `run:cancelled`); any other resolution error sets a typed
   * `validation` `#failure` (the caller settles `run:failed`). Used by both a fresh start and a resume —
   * `ctx` is re-resolved on resume because it is deliberately NOT carried in the checkpoint.
   */
  async #resolveContextOrFail(): Promise<boolean> {
    try {
      const resolved = await resolveContext(
        this.#provenance.contextSource,
        this.#inputs,
        this.#resolverCapabilities,
        this.#abort.signal,
      );
      this.#resolvedContext = this.#provenance.qualifyContext(resolved);
      return true;
    } catch (error) {
      if (this.#cancelling || this.#abort.signal.aborted) {
        return false; // a cancel raced context resolution — settle as cancelled, not a validation failure
      }
      this.#failure = {
        error: {
          code: 'validation',
          message: error instanceof Error ? error.message : 'workflow context resolution failed',
          retryable: false,
        },
      };
      return false;
    }
  }

  /**
   * **The resume gate** ([ADR-0080](../../../docs/decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md) §2b,
   * [effect-journal.md](../../../docs/reference/shared-core/effect-journal.md) §4). Returns `true` when the
   * run may proceed; on `false` the caller settles it, and `#failure` already carries the reason.
   *
   * Runs on EVERY resume, before anything is scheduled — which is the point. A crashed effectful node has a
   * durable row saying an external effect may have landed; re-running it is the duplicate this whole item
   * exists to prevent. The registry's own `prepare` would refuse the colliding call a second time, but only
   * if the re-run happens to reach the same tool at the same slot with the same args: a model that answers
   * differently sails past it, and the run would complete "successfully" with an ambiguous real-world effect
   * left unresolved. The gate is what makes that impossible.
   *
   * **Only nodes that will actually re-run are read.** A node the checkpoint records as `completed`,
   * `failed` or `skipped` is never re-dispatched (`#seedFromCheckpoint`), so its rows are history, not a
   * blocker. Everything else — `pending`, and the `paused` node this resume is here to advance — is queried.
   *
   * **Tier 1 and 2 fall through to the same refusal as tier 3, deliberately.** §4's table says those
   * reconcile from an idempotency key or a receipt lookup, and no reconciler exists yet. Treating "we have
   * not built the reconciler" as "proceed" would be the fail-open this contract rejects; the refusal is
   * conservative and names the tier, so the follow-up is visible rather than silently assumed.
   */
  async #effectResumeGateOrFail(): Promise<boolean> {
    if (this.#failure !== undefined || this.#cancelling || this.#abort.signal.aborted) return false;
    if (!(await this.#journalResumeGateOrFail())) return false;
    const cp = this.#checkpoint;
    if (cp === undefined || this.#recoveryJobs !== undefined || !hasBlockedDispatch(cp))
      return true;
    this.#failure = {
      error: {
        code: 'provider_unavailable',
        message:
          'A previous provider request may have run. Check its usage before starting a new run.',
        retryable: false,
      },
    };
    return false;
  }

  async #journalResumeGateOrFail(): Promise<boolean> {
    if (this.#effectResume === undefined) return true;
    let blocking: readonly UnresolvedEffect[];
    try {
      // ONE range scan for the whole run, not one query per node. That is faster on the resume critical
      // path, and it is also more correct: a node RENAMED between the crash and the resume leaves rows
      // under an id a per-node loop would never think to ask about, and an orphaned row should block.
      blocking = await this.#effectResume.unresolvedForRun(this.runId);
      if (this.#failure !== undefined || this.#cancelling || this.#abort.signal.aborted)
        return false;
    } catch {
      if (this.#failure !== undefined || this.#cancelling || this.#abort.signal.aborted)
        return false;
      // A read that FAILS is not "nothing is blocking" — the same answer ADR-0075 gives for an unreadable
      // event log. Refusing on an unreadable journal is the only honest option: the alternative is resuming
      // a run whose external effects are unknown.
      this.#effectHealth.requireAttention();
      this.#failure = {
        error: {
          code: 'effect_needs_attention',
          message: 'the effect journal could not be read, so this run cannot be resumed safely',
          retryable: false,
        },
      };
      return false;
    }
    if (blocking.length === 0) return true;
    this.#effectHealth.requireAttention();
    this.#failure = {
      error: {
        code: 'effect_needs_attention',
        message:
          `${String(blocking.length)} external effect(s) from a prior attempt are unresolved, so this run ` +
          `cannot continue without a human: ` +
          describeUnresolvedEffects(blocking) +
          `. Check the target before resolving them — resuming again re-enters this gate and stops here.`,
        retryable: false,
      },
    };
    return false;
  }

  /**
   * Rehydrate ONE parked media job (ADR-0045 §2-3, ADR-0074 §3) — extracted from `#seedFromCheckpoint` so that
   * method stays inside its complexity budget. The whole of §3's frozen-vs-legacy branch lives here.
   */
  #restoreParkedMediaJob(
    plan: RunPlan,
    cp: CheckpointState,
    job: CheckpointPendingMediaJob,
    poll = true,
  ): void {
    const vertex = plan.vertices.get(job.nodeId);
    // The agent branch is the only one ever taken in practice — a media job is ALWAYS sourced from an agent
    // vertex (executeGenerativeMedia), so `generativeUnits` (which honors the authored count/duration_seconds,
    // matching the submit-side compute exactly) is the real path. The else is a defensive last resort for a
    // vertex that is missing or non-agent (an invariant violation, e.g. a workflow edited between processes);
    // there is no AgentNode to read, so the conservative per-modality DEFAULT is the only available estimate —
    // it never executes on a well-formed resume.
    // ADR-0074 §3: prefer the basis FROZEN at submit time. Re-deriving `units` from the workflow definition
    // means a node edited between processes silently changes the volume an accepted job was priced on; the
    // fallback below stays only for legacy rows written before §3.
    const units =
      job.units ??
      (vertex?.config.kind === 'agent'
        ? generativeUnits(job.modality, vertex.config.node)
        : DEFAULT_MEDIA_UNIT_ESTIMATE[job.modality]);
    // This provider job was accepted before the crash, so normal cap policy cannot retroactively refuse it.
    // Recreate only its reservation before poll scheduling; the eventual terminal media-cost event reconciles
    // it with the realized charge exactly as in the original process.
    //
    // With a frozen `acceptedCostMicrocents` there is NO pricing lookup: a user-price or catalog change between
    // submission and resume must not move a commitment the provider already accepted, in either direction. A
    // legacy row has no frozen amount, so it falls back to re-pricing — which §3 requires be handled
    // fail-closed rather than trusted.
    let admission: BudgetAdmission | undefined;
    if (job.acceptedCostMicrocents === undefined) {
      admission = this.#budgetGovernor?.reserveCommittedEgress({
        route: 'generative-media',
        model: job.model,
        provider: job.provider,
        endpoint: 'official',
        inputTokensEstimate: 0,
        maxTokens: 0,
        outputTokensEstimate: 0,
        mediaUnitsEstimate: [{ modality: job.modality, units }],
      });
      // The reservation above is a re-price from TODAY's catalog, so it may be lower than what the provider
      // will actually bill. Register the node as an unknown basis: with a cap configured the governor then
      // refuses NEW egress until this job settles, rather than admitting spend against headroom that may not
      // exist. It clears itself when the job reports its real charge.
      this.#budgetGovernor?.registerLegacyMediaJob(job.nodeId);
    } else {
      admission = this.#budgetGovernor?.reserveAcceptedCost(job.model, job.acceptedCostMicrocents);
    }
    this.#pendingMediaJobs.set(job.nodeId, {
      jobId: job.jobId,
      provider: job.provider,
      model: job.model,
      modality: job.modality,
      units,
      ...(job.acceptedCostMicrocents !== undefined
        ? { recoveryCostMicrocents: job.acceptedCostMicrocents }
        : {}),
      deadlineAt: job.deadlineAt,
      // Recompute elapsed-at-submit from the persisted `startedAt` against the ORIGINAL run start so a
      // completed re-attached job reports its full submit→done wall-clock `durationMs` (M2). `cp.startedAtMs`
      // is the same value seeded into `#startEpochMs` below.
      submittedAtMs: Date.parse(job.startedAt) - cp.startedAtMs,
      backoffMs: MEDIA_JOB_POLL_DEFAULTS.pollInitialMs,
      ...(admission === undefined ? {} : { admission }),
    });
    if (poll) this.#armMediaPoll(job.nodeId);
  }

  /** Seed `#states` / `#pendingGates` / tallies / the bus sequence from a checkpoint (rehydration, 1.R). */
  #seedFromCheckpoint(plan: RunPlan, cp: CheckpointState, bus: RunEventBus, runId: string): void {
    this.#usageCoverage = new UsageCoverageFold(cp.usageCoverage);
    this.#usageOrdinal = this.#usageCoverage.highWater;
    this.#cumulativeUnpricedCalls = cp.cumulativeUnpricedCalls ?? 0;
    for (const id of plan.vertices.keys()) {
      const node = cp.nodeStates.get(id);
      if (node === undefined) {
        // Never started, OR running at the crash → re-run from `pending` (the idempotency key bounds a
        // half-applied side effect; a settled node is never re-run).
        this.#states.set(id, { status: 'pending' });
        continue;
      }
      this.#states.set(id, {
        status: node.status,
        ...(node.output === undefined ? {} : { output: node.output }),
        ...(node.selectedTargets === undefined
          ? {}
          : { selectedTargets: new Set(node.selectedTargets) }),
      });
      // **`CR-32`'s state total is seeded, not restarted.** A resume rehydrates every settled node's output
      // into `#states` above — that memory is real and already held — so starting the counter at zero would
      // hand a resumed run the whole 4 MiB again on top of what it just restored. It is the same defect
      // `nodeDispatches` has its own seed for, one bound over.
      this.#workflowStateBytes += measureNodeOutput(id, node.output).bytes;
      // **`CR-54`'s re-host ceiling is seeded too, and for the identical reason.** Starting it at zero made
      // the bound "per process instance" rather than per run: a run that pinned its full allowance, parked
      // at a gate and resumed in another process was handed the whole allowance again, so the network / CAS
      // / disk backstop it exists to be was defeated by any checkpoint. A restored output's media parts are
      // durable handles — already re-hosted — so they are counted from the durable form.
      //
      // `collectDurableMediaHandles` dedupes by handle, so N nodes that produced the SAME bytes seed 1. That
      // under-counts the historical fetches and over-counts nothing: the seed measures the distinct objects
      // the run is holding, which is the resource the ceiling is protecting, and erring permissive here
      // beats refusing a resumed run work it already paid for.
      this.#pinnedMediaParts += collectDurableMediaHandles(node.output).length;
    }
    for (const gate of cp.pendingGates) {
      this.#pendingGates.set(gate.gateId, {
        vertexId: gate.nodeId,
        isBudgetGate: gate.isBudgetGate,
        acknowledged: true,
        ...(gate.allowance === undefined ? {} : { allowance: gate.allowance }),
        ...(gate.timeoutMs === undefined ? {} : { timeoutMs: gate.timeoutMs }),
        ...(gate.timeoutAction === undefined ? {} : { timeoutAction: gate.timeoutAction }),
        ...(gate.expiresAt === undefined ? {} : { expiresAt: gate.expiresAt }),
      });
    }
    // Re-seed totals BEFORE restoring submitted-job reservations: a committed job must reserve alongside the
    // checkpoint's known spend, and its reservation must exist before the first re-armed poll/schedule can run.
    this.#totalInputTokens = cp.totalInputTokens;
    this.#totalOutputTokens = cp.totalOutputTokens;
    // Seeded, not restarted: the cap counts the RUN. Restarting here would hand every resume a fresh 500,
    // which is the same defect that disqualified the in-memory retry counters from carrying this at all.
    this.#nodeDispatches = cp.nodeDispatches;
    for (const [nodeId, attempt] of cp.childWaits ?? []) {
      if (
        !this.#composition ||
        plan.vertices.get(nodeId)?.type !== 'subworkflow' ||
        attempt !== 1 ||
        cp.nodeStates.has(nodeId)
      )
        throw new EngineStateError(
          'admission_record_unreadable',
          'Unable to match the outstanding child dispatch.',
        );
      this.#childWaits.set(nodeId, attempt);
    }
    this.#cumulativeCostMicrocents = cp.cumulativeCostMicrocents;
    this.#budgetGovernor?.updateCost(cp.cumulativeCostMicrocents);
    // ADR-0074 §2: BOTH totals restored before any resumed work is scheduled. Without the conservative half the
    // first post-resume pre-egress check projects against a cap that has forgotten money a provider may already
    // have billed — a crash would reopen a strict cap, which is the bypass ADR-0074 exists to close. It must
    // precede the `reserveCommittedEgress` loop below, whose admissions project against this total.
    this.#budgetGovernor?.restoreConservativeCost(cp.conservativeCostMicrocents);

    // Constructor seeding is passive: no gate timer, media poll, reservation or host notice.
    // Admission activates the checkpoint only after its validation and effect preflight.
    // Suppress a DUPLICATE `run:paused` on resume ONLY when the prior process actually announced one — i.e. the
    // checkpoint's runStatus is already `'paused'` (L2). In the CRASH-IN-WINDOW case (`media_job:submitted`
    // persisted but `run:paused` not — RUN_STATUS_BY_EVENT has no entry for `media_job:submitted`, so runStatus
    // stays `'running'`) the prior process never emitted `run:paused`, so the resumed process MUST emit it
    // (gap-free stream, ADR-0036) — leaving `#pauseEpisode` false here. A gate resume independently resets this
    // in `resume()`; `#clearMediaJob` resets it when a job settles — so a genuinely later pause still emits.
    if (cp.pendingMediaJobs.length > 0 && cp.runStatus === 'paused') {
      this.#pauseEpisode = true;
      this.#pauseGeneration = 1;
    }
    for (const gateId of cp.resolvedGateIds) {
      this.#resolvedGates.add(gateId);
    }
    // Post-resume events continue gap-free from the last persisted sequence number.
    bus.seedSequence(runId, cp.lastSequenceNumber + 1);
    // …and so does the append guard. Left at `-1` a resumed leg's first append would claim the log is empty
    // and the store would refuse it, so ADR-0078 §2's guard would break resume outright. The checkpoint's
    // `lastSequenceNumber` is read from the durable rows, which is exactly the belief the store will check.
    this.#lastAskedSequenceNumber = cp.lastSequenceNumber;
    // Keep measuring durationMs from the ORIGINAL start, so a resumed run's terminal reports total
    // wall-clock (pre- + post-resume), not just the post-resume segment. NO `run:started` is re-emitted —
    // it is already in the persisted log.
    this.#startEpochMs = cp.startedAtMs;
    this.#v2AdmissionClockMs = cp.privateClockFloorMs ?? cp.startedAtMs;
    this.#markedStarterStamped = true;
  }

  async #startUsageCoverage(basis: 'complete' | 'legacy_unverified'): Promise<void> {
    if (this.#usageCoverage.started) return;
    const acknowledgement = await this.#emitDurable({
      type: 'cost:coverage_started',
      runId: this.runId,
      basis,
    });
    if (acknowledgement.kind !== 'persisted')
      throw new DurableAppendNotPersistedError(acknowledgement);
  }

  #activateCheckpoint(excludedGateId?: string): void {
    const cp = this.#checkpoint;
    if (cp === undefined) return;
    // A restored node deadline can fire synchronously. Install the paid
    // reservations before any clock can publish a node terminal.
    for (const job of cp.pendingMediaJobs) this.#restoreParkedMediaJob(this.#plan, cp, job, false);
    this.#armRestoredNodeDeadlines();
    this.#checkpoint = undefined;
    const rejected = cp.budgetRejections[0];
    if (rejected !== undefined && this.#failure === undefined && !this.#cancelling) {
      this.#failure = {
        nodeId: rejected.nodeId,
        error: {
          code: 'budget_exceeded',
          message: 'the recorded budget gate was rejected',
          retryable: false,
        },
      };
      this.#abortRun();
    }
    const admitted =
      this.#failure === undefined && !this.#cancelling && !this.#abort.signal.aborted;
    for (const gate of cp.pendingGates) {
      if (admitted && gate.gateId !== excludedGateId) this.#reArmGateDeadline(gate);
    }
    if (admitted) for (const job of cp.pendingMediaJobs) this.#armMediaPoll(job.nodeId);
    if (admitted) this.#armRunTimeout();
  }

  /**
   * Drive a rehydrated run (resume entry, 1.R). Order matters:
   * 1. Validate the gate FIRST (non-kick path) — an invalid resume request (`unknown_gate` /
   *    `run_not_paused`) throws BEFORE the side-effectful context resolution, so the caller drops the run
   *    from `#runs` rather than the run being terminally settled `run:failed` because context resolution
   *    happened to fail on a request that should simply have been rejected.
   * 2. Re-resolve the workflow `context:` — `ctx.*` is not carried in the checkpoint, so post-resume nodes
   *    need it freshly derived; a resolution failure closes the run loudly (vs running against an empty ctx).
   * 3. Drive: `gateAlreadyResolved` (the prior process already applied this gate's decision — a cross-process
   *    double-delivery) → kick the loop WITHOUT re-applying (no second `human_gate:resumed`); otherwise
   *    apply the decision via {@link resume}. The terminal-checkpoint case never reaches here (closed handle).
   */
  /** Adopt the fence the engine acquired on the resume path, and start heartbeating it (ADR-0079 §4). */
  adoptLease(fence: RunFence, heartbeat = true): void {
    this.#fence = fence;
    this.#ownership = 'held';
    if (heartbeat) this.#startHeartbeat();
  }

  /** Passive context/effect admission: no execution registration, timer, reservation or egress. */
  async prepareResumeAdmission(): Promise<boolean> {
    if (
      this.#recoveryJobs === undefined &&
      !this.#markedBudgetRejectionOnly &&
      this.#resumePreparation === undefined &&
      !(await this.#resolveContextOrFail())
    )
      return false;
    if (!(await this.#effectResumeGateOrFail())) return false;
    const cached = this.#resumePreparation;
    if (cached !== undefined)
      this.#assertCurrentBudgetQuote(
        this.#assertGatePending(cached.gateId),
        cached.preparation,
        cached.gateId,
      );
    if (
      this.#checkpoint?.releasedDispatchBasis?.length &&
      activeTextProfile(this.#catalogAdmissionVersion)
    )
      this.#restoreDispatchBases(this.#checkpoint);
    this.#resumeAdmitted = true;
    return true;
  }

  /** The hold's context is empty by contract. No tool capability or secret is resolved here. */
  async prepareHeldResume(): Promise<void> {
    const refuse = (): never => {
      throw new EngineStateError(
        'admission_record_unreadable',
        'the dispatch hold cannot be continued under the current local admission contract',
        { runId: this.runId },
      );
    };
    const checkpoint = this.#checkpoint;
    const hold = checkpoint?.pendingDispatchHold;
    if (
      checkpoint === undefined ||
      hold === undefined ||
      this.#executionMode !== 'local' ||
      this.#checkDispatchAdmission === undefined ||
      this.#secretInputNames.size !== 0 ||
      (this.#workflow.workflow.context?.length ?? 0) > 0
    )
      return refuse();
    this.#resolvedContext = this.#provenance.qualifyContext({});
    // Refuse unresolved effect history even though this profile grants no effects.
    // Unlike the generic resume refusal, a held refusal does not settle the run.
    if (!(await this.#effectResumeGateOrFail())) refuse();
    this.#restoreDispatchBases(checkpoint);
  }

  #restoreDispatchBases(checkpoint: CheckpointState): void {
    for (const node of heldResumeNodes(checkpoint, checkpoint.pendingDispatchHold, this.runId)) {
      const vertex = this.#plan.vertices.get(node.nodeId);
      if (
        vertex?.config.kind !== 'agent' ||
        this.#states.get(node.nodeId)?.status !== 'pending' ||
        !this.#allDepsSettled(vertex) ||
        !hasLiveRoute(vertex, this.#plan, this.#states)
      )
        throw new EngineStateError(
          'admission_record_unreadable',
          'An unentered dispatch no longer matches the pending work.',
          { runId: this.runId },
        );
      this.#continuationDispatchBases.set(node.nodeId, { ...node });
      if (node.startedSequenceNumber !== undefined) {
        this.#privateEntries.set(
          node.nodeId,
          new PrivateAttemptEvidence(node.startedSequenceNumber),
        );
        this.#lastAttemptByVertex.set(node.nodeId, node.nextAttemptNumber);
      } else if (node.nextAttemptNumber > 1)
        this.#lastAttemptByVertex.set(node.nodeId, node.nextAttemptNumber - 1);
    }
  }

  /** Call only immediately after exact-fence confirmation; no await is allowed in this proof. */
  verifyHeldResumeAdmission(): void {
    const checkpoint = this.#checkpoint;
    const hold = checkpoint?.pendingDispatchHold;
    const refuse = (): never => {
      throw new EngineStateError(
        'admission_record_unreadable',
        'current local dispatch admission was not established; the run remains held',
        { runId: this.runId },
      );
    };
    if (
      checkpoint === undefined ||
      hold === undefined ||
      this.#abort.signal.aborted ||
      this.#cancelling
    )
      return refuse();
    const now = Date.parse(this.#host.clock.now());
    restoredDispatchClockBases(this.runId, this.#plan, checkpoint, hold, now);
    this.#v2AdmissionClockMs = now;
    for (const vertex of this.#plan.vertices.values()) {
      if (
        this.#states.get(vertex.id)?.status === 'pending' &&
        this.#allDepsSettled(vertex) &&
        hasLiveRoute(vertex, this.#plan, this.#states) &&
        this.#dispatchRefusal(vertex) !== undefined
      )
        refuse();
    }
    const checked = Date.parse(this.#host.clock.now());
    if (this.#abort.signal.aborted || this.#cancelling || checked < now) refuse();
    restoredDispatchClockBases(this.runId, this.#plan, checkpoint, hold, checked);
    this.#v2AdmissionClockMs = checked;
  }

  /** Hold cancellation and timer actors before the resumed execution becomes observable. */
  protectHeldResume(): void {
    this.#publishingDispatchHold = true;
  }

  /** Publish the exact release first. If the ACK is refused, retire without a terminal append. */
  async beginHeldResume(): Promise<void> {
    const hold = this.#checkpoint?.pendingDispatchHold;
    if (hold === undefined || this.#abort.signal.aborted || this.#cancelling)
      throw new EngineStateError(
        'admission_record_unreadable',
        'the dispatch hold is unavailable',
        { runId: this.runId },
      );
    this.#publishingDispatchHold = true;
    const acknowledgement = await this.#emitDurable({
      type: 'run:dispatch_released',
      runId: this.runId,
      blockedSequenceNumber: hold.sequenceNumber,
      disposition: 'continue',
    });
    if (acknowledgement.kind !== 'persisted')
      throw new EngineStateError(
        'admission_record_unreadable',
        'the dispatch hold release could not be confirmed; inspect current history',
        { runId: this.runId },
      );
    this.#publishingDispatchHold = false;
    this.#pauseEpisode = false;
    await this.#startUsageCoverage('legacy_unverified');
    this.#activateCheckpoint();
    this.#schedule();
  }

  /** The sole ordered writer still owns a refused resume's terminal and paid-job accounting. */
  async refuseResume(): Promise<void> {
    await this.#startUsageCoverage('legacy_unverified');
    this.#activateCheckpoint();
    await this.#settle(this.#cancelling ? 'run:cancelled' : 'run:failed');
  }

  async beginResume(
    gateId: string,
    decision: GateDecision,
    gateAlreadyResolved: boolean,
  ): Promise<void> {
    // Before any write of this resume: a decision the gate's type does not accept is refused here, and the
    // caller's catch retires the execution and releases its fence (2.6.K).
    if (!gateAlreadyResolved)
      this.#assertDecisionFitsGate(this.#assertGatePending(gateId), gateId, decision);
    await this.#startUsageCoverage('legacy_unverified');
    if (!this.#resumeAdmitted && !(await this.#resolveContextOrFail())) {
      await this.#settle(this.#cancelling ? 'run:cancelled' : 'run:failed');
      return;
    }
    // AFTER context resolution and BEFORE the gate decision is applied. Applying a decision first would let
    // an approval spend money on a run the next line refuses anyway; refusing first would report a journal
    // problem for a run whose inputs do not even resolve.
    if (!this.#resumeAdmitted && !(await this.#effectResumeGateOrFail())) {
      await this.#settle('run:failed');
      return;
    }
    this.#armRestoredNodeDeadlines();
    if (this.#failure !== undefined) {
      this.#activateCheckpoint(gateId);
      await this.#settle('run:failed');
      return;
    }
    const budget = !gateAlreadyResolved && this.#assertGatePending(gateId).isBudgetGate;
    if (budget && this.#checkpoint?.budgetRejections.length === 0) {
      await this.resume(gateId, decision, true);
      this.#activateCheckpoint(gateId);
      this.#schedule();
      return;
    }
    this.#activateCheckpoint(gateId);
    if (this.#failure !== undefined) {
      await this.#settle('run:failed');
      return;
    }
    if (gateAlreadyResolved) {
      this.#schedule();
    } else {
      await this.resume(gateId, decision, true);
    }
  }

  /**
   * Reattach accepted media jobs or outstanding child calls without answering a gate. The
   * checkpoint is seeded passively; admitted context/effect preflight precedes re-attachment,
   * polling and the scheduler. A run
   * with no relevant wait is a misuse (`run_not_paused`).
   */
  async beginResumeWaits(): Promise<void> {
    await this.#startUsageCoverage('legacy_unverified');
    if (
      !this.#continuationDispatchBases.size &&
      !(this.#composition && this.#pendingGates.size) &&
      !this.#childWaits.size &&
      (this.#checkpoint?.pendingMediaJobs.length ?? this.#pendingMediaJobs.size) === 0
    ) {
      // A media-only resume REQUIRES a parked media job. A run parked ONLY on a human gate must be resumed via
      // the gate form (gateId + decision) — resuming it here would silently re-park it forever (no decision).
      throw new EngineStateError(
        'run_not_paused',
        'the run has no pending media job to re-attach (a gate-parked run resumes via gateId + decision)',
        { runId: this.runId },
      );
    }
    if (!this.#composition && this.#pendingGates.size > 0) {
      // The run is parked on BOTH a media job AND a human gate (AG-A-FC-3) but the caller supplied no gate
      // decision (the media-only resume form). Re-attaching the media job alone would leave the gate
      // unresolved: after the job settles the run would silently re-park on the gate with no caller signal.
      // Reject the misuse eagerly — the caller must pass the gate's gateId + decision (which advances the gate
      // before checkpoint activation independently re-attaches the media job).
      throw new EngineStateError(
        'pending_gate_requires_decision',
        "the run is also parked on a human gate — resume with that gate's gateId + decision (a media-only resume cannot resolve it)",
        { runId: this.runId },
      );
    }
    if (!this.#resumeAdmitted && !(await this.#resolveContextOrFail())) {
      await this.#settle(this.#cancelling ? 'run:cancelled' : 'run:failed');
      return;
    }
    // The media-only resume takes the SAME gate. A run parked on a media job can still have a crashed
    // effectful node elsewhere in the graph, and this path used to be the untested twin that skipped
    // every guard the gate form got.
    if (!this.#resumeAdmitted && !(await this.#effectResumeGateOrFail())) {
      await this.#settle('run:failed');
      return;
    }
    this.#activateCheckpoint();
    this.#schedule();
  }

  /**
   * Tear down a half-initialized execution that is being REJECTED before it ever ran for the caller — an
   * invalid `resumeFromCheckpoint` form or a later activation fault. Constructor seeding is passive;
   * any work installed during activation is disarmed and its signal aborted. Entered host work is joined
   * before the facade can release its fence or let the caller close the host. Emits
   * NOTHING and runs no terminal — it is an abandon, not a settle; the façade drops the execution from `#runs`.
   */
  async abandon(): Promise<void> {
    this.#settled = true; // any straggler timer callback now short-circuits on the #settled guard
    // An entered heartbeat checks retirement after its raw ACK. `settled` alone deliberately permits
    // ordinary terminal heartbeats until receipts finish, so abandonment must close that admission too.
    this.#retiringHost = true;
    this.#disarmPausedTimers(); // includes partially restored node deadlines and quiescing media timers
    this.#abortRun();
    this.#checkpoint = undefined;
    this.#clearBudgetDispatchState();
    // ADR-0074 §3: release every unknown-basis HOLD before dropping the jobs. A `checkPreEgress` awaiting a job
    // that will now never settle would hang forever — worse than either failing or admitting. This is the reason
    // the bulk paths cannot simply drop the map.
    for (const nodeId of this.#pendingMediaJobs.keys()) {
      this.#budgetGovernor?.clearLegacyMediaJob(nodeId);
    }
    this.#pendingMediaJobs.clear();
    // No new runtime root can enter, but existing raw actors may still transfer children/receipts.
    // Observe actual quiescence rather than mistaking abort or the failed activation for their ACK.
    do {
      await this.#hostWork.join();
      await this.#money.waitForWrites();
      await this.#deliveryTail;
      await this.#parkingWork;
    } while (!this.#hostWork.isIdle);
    await this.#hostRetirement;
  }

  /** Latch cancellation during passive admission, without scheduling before an owned execution exists. */
  cancelResumePreparation(): void {
    this.#cancelling = true;
    this.#abortRun();
  }

  requestCancel(): void {
    if (this.#publishingDispatchHold || this.#dispatchHoldPublished)
      throw new EngineStateError(
        'invalid_decision',
        'the dispatch hold requires an explicit durable release before cancellation',
        { runId: this.runId },
      );
    if (this.#settled || this.#retiringHost) {
      throw new EngineStateError('run_already_terminal', 'the run has already terminated', {
        runId: this.runId,
      });
    }
    if (this.#cancelling) {
      return; // idempotent — cancelling already in progress
    }
    this.#cancelling = true;
    this.#abortRun();
    this.#schedule();
  }

  /** The pending gate for `gateId`, or throw the typed misuse (`run_not_paused` / `unknown_gate`). */
  #assertGatePending(gateId: string): PendingGate {
    if (this.#pendingGates.size === 0) {
      throw new EngineStateError('run_not_paused', 'the run has no pending gate to resume', {
        runId: this.runId,
        gateId,
      });
    }
    const gate = this.#pendingGates.get(gateId);
    if (gate === undefined) {
      throw new EngineStateError('unknown_gate', 'no pending gate matches the supplied gateId', {
        runId: this.runId,
        gateId,
      });
    }
    return gate;
  }

  /**
   * A human gate's decision must fit its authored `gate_type` (2.6.K, ruled 2026-11-05): `relavium gate --input`
   * against an approval gate used to write the wrong decision shape with no error. A budget gate keeps its own
   * rules. Throws {@link EngineStateError} (`invalid_decision`) naming the type and the kinds it accepts.
   */
  #assertDecisionFitsGate(gate: PendingGate, gateId: string, decision: GateDecision): void {
    if (gate.isBudgetGate) return;
    const config = this.#plan.vertices.get(gate.vertexId)?.config;
    if (config?.kind !== 'human_in_the_loop') return;
    const gateType = config.node.gate_type;
    if (gateAcceptsDecision(gateType, decision.decision)) return;
    throw new EngineStateError(
      'invalid_decision',
      `this ${gateType} gate accepts ${decisionsForGateType(gateType).join(' or ')}, not ${decision.decision}`,
      { runId: this.runId, gateId },
    );
  }

  resume(gateId: string, decision: GateDecision, alreadyGated = false): Promise<void> {
    return this.#hostWork.invoke(() => this.#resume(gateId, decision, alreadyGated));
  }

  #requiresBudgetRejectionOnly(): boolean {
    return (
      this.#markedBudgetRejectionOnly ||
      (this.#catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.textData &&
        (!this.#checkPrivateContinuation || !this.#checkDispatchAdmission))
    );
  }

  #assertPrivateDecision(
    gateId: string,
    gate: PendingGate,
    decision: GateDecision,
    claimed = false,
  ): Promise<void> | undefined {
    if (
      !activeTextProfile(this.#catalogAdmissionVersion) ||
      (gate.isBudgetGate && decision.decision === 'rejected')
    )
      return;
    let authorized = false;
    try {
      authorized =
        this.#executionMode === 'local' &&
        (this.#composition
          ? // A claimed decision just passed #canCommitTreeDecision. Do not
            // run another scope callback after the ancestor deadline checks.
            claimed || isBoundComposition(this.#composition, this.runId, this.#workflow)
          : this.#checkDispatchAdmission !== undefined &&
            this.#checkPrivateContinuation?.(this.runId) === true);
    } catch {
      // A lost authority proof never authorizes the answer.
    }
    const current = Date.parse(this.#host.clock.now());
    if (!Number.isFinite(current) || !(current >= this.#v2AdmissionClockMs)) authorized = false;
    else this.#v2AdmissionClockMs = current;
    // Synchronous route and source validation can itself cross a deadline.
    // A restored selected gate has no armed timer. Deliver the same expiry
    // as the live owner instead of abandoning the lease on an invalid answer.
    const timeout = this.#plan.timeoutMs;
    if (timeout !== undefined && current - this.#startEpochMs >= timeout) {
      if (claimed) this.#resolvedGates.delete(gateId);
      return this.#onRunTimeout(timeout);
    }
    if (
      gate.expiresAt &&
      !this.#timingOutGates.has(gateId) &&
      current >= Date.parse(gate.expiresAt)
    ) {
      if (claimed) this.#resolvedGates.delete(gateId);
      return this.#onGateTimeout(gateId, gate.vertexId, gate.timeoutAction ?? 'reject');
    }
    if (authorized) return;
    if (claimed) this.#restoreGateClaim(gateId, gate);
    throw new EngineStateError(
      'invalid_decision',
      'The private workspace, route or decision deadline changed. Inspect the parked run.',
      { runId: this.runId, gateId },
    );
  }

  #restoreGateClaim(gateId: string, gate: PendingGate) {
    this.#resolvedGates.delete(gateId);
    this.#pauseEpisode = false;
    this.#reArmGateDeadline({
      gateId,
      nodeId: gate.vertexId,
      isBudgetGate: gate.isBudgetGate,
      ...this.#gateDeadline(gate),
    });
    this.#schedule();
  }

  async #resume(
    gateId: string,
    decision: GateDecision,
    /** Set by `beginResume`, which already ran the effect gate — see the note at the claim below. */
    alreadyGated = false,
  ): Promise<void> {
    if (this.#dispatchAdmissionBlocked !== undefined)
      throw new EngineStateError(
        'invalid_decision',
        'the dispatch admission is blocked; inspect the durable hold before continuing',
        { runId: this.runId, gateId },
      );
    if (this.#resolvedGates.has(gateId)) {
      // Idempotent: this gate's decision was already applied (a re-delivery / reconnect) — never advance
      // the run twice (execution-model.md §gate). Checked BEFORE #settled so a re-delivery after the run
      // completed is a no-op, not a `run_already_terminal` error.
      return;
    }
    if (this.#settled || this.#retiringHost) {
      throw new EngineStateError('run_already_terminal', 'the run has already terminated', {
        runId: this.runId,
        gateId,
      });
    }
    // **The gate claim is taken SYNCHRONOUSLY, before any await.** Everything from the `#resolvedGates.has`
    // check above to this line used to be one synchronous block, and that is what made a duplicate
    // `resume()` — an IPC double-submit, a retried request, a double-clicked button — absorb into the
    // documented idempotent no-op. Inserting an `await` above the claim opened a microtask window in which
    // both callers passed the `has` check, one won, and the loser got an uncaught
    // `EngineStateError('run_not_paused')` instead. A review reproduced it with two concurrent `resume()`
    // calls and no journal wired at all: the mere fact that the gate check is `async` was enough.
    const gate = this.#assertGatePending(gateId);
    if (
      this.#requiresBudgetRejectionOnly() &&
      !(gate.isBudgetGate && decision.decision === 'rejected')
    )
      throw new EngineStateError(
        'invalid_decision',
        'the text/data admission contract does not yet support committing new gate work',
        { runId: this.runId, gateId },
      );
    const expired = this.#assertPrivateDecision(gateId, gate, decision);
    if (expired) return expired;
    if (gate.isBudgetGate) {
      await this.#resumeBudgetGate(gateId, gate, decision, alreadyGated);
      return;
    }
    // Synchronous, before the claim: a decision the gate's type does not accept is refused with nothing claimed.
    this.#assertDecisionFitsGate(gate, gateId, decision);
    this.#resolvedGates.add(gateId);
    // …and only now, holding the claim, the effect gate. **`#pendingGates.delete` stays BELOW this await**,
    // and that ordering is load-bearing in the other direction: with the gate already removed, the idle
    // check that runs during the await window sees no runnable node AND no pending gate, and settles the
    // run `internal` — "run stalled with no runnable node". A mutation test caught it. The run must keep
    // looking parked until it is actually being advanced. **The in-process resume takes the SAME gate**, so
    // the docblock's "every resume" is true of all three entry points rather than of the two that happen to
    // go through a checkpoint. A budget approval resets the node's attempt to 1 and re-dispatches it FROM
    // THE START — a replay of its tool calls in this very process — and `agent-turn.ts`'s CR-95 guard is
    // what stops that becoming a duplicate today; a second, structural check at the same choke point does
    // not depend on that guard staying correct.
    //
    // `alreadyGated` is set by `beginResume`, which runs the same check before it applies the decision:
    // without it a checkpoint-based gate resume scanned twice, contradicting the "ONE range scan" the
    // method's own docblock promises.
    if (!alreadyGated && !(await this.#effectResumeGateOrFail())) {
      this.#pendingGates.delete(gateId); // it is not resumable past this refusal; do not leave it pending
      await this.#settle('run:failed');
      return;
    }
    this.#disarmTimer(gateId); // a decision arrived before the timeout — cancel the armed timer (1.Q)
    this.#pauseEpisode = false; // a later idle-with-gates re-emits run:paused for the remaining gates
    // Re-take ownership **only if the pause actually released it** (§4), because a parked run is not being
    // executed. This is the IN-PROCESS resume, so it is normally uncontended — but if another process
    // claimed the run while it was parked, that process owns it now and this one must not proceed.
    //
    // `#owned` is the precise question "did we give ownership up", and it has to be asked. A CROSS-process
    // resume arrives here already holding the lease `resumeFromCheckpoint` acquired before it read the
    // checkpoint, and `acquire` treats a same-owner call as a renewal that still BUMPS the generation — so re-acquiring there would move the fence out from under the engine's own in-flight
    // claim (stranding the outer release path on a stale generation) and arm a second heartbeat. That is the
    // A resumed execution is born `held` (`adoptLease`), so `parked` is false there and nothing bumps the
    // generation under the engine's own in-flight claim — the hazard `resumeFromCheckpoint`'s comment names
    // as the subtlest way to get this wrong. `#emitDurable` is the guarantee; this is the early, cheap check,
    // kept because `resume()` mutates gate state before its first write.
    if (this.#ownership === 'parked' && !(await this.#reclaim('resume'))) return;

    // Keep the claimed gate pending through media preparation, then remove it and mark its vertex
    // completed synchronously before the decision append. A concurrent idle pass must never see a
    // paused vertex with no pending gate while the pin awaits.
    // PIN the payload's media before it enters the scope (`CR-54`). A gate payload is a first resolution
    // like any node output — a human uploads a file, a surface attaches one — and it took the one route
    // into `#states` that `#settleCompleted` does not cover, so without this the durable event said
    // "handle" while the running run held a url, and the two could resolve to different bytes.
    //
    // Before the status write, because the pin awaits and that write must stay on one tick with the emit
    // below. A throw here is fatal for the run but must still `#schedule()`: the decision is claimed
    // and its timer disarmed, so returning early would strand the run with no terminal.
    let gateOutput: unknown;
    try {
      gateOutput = await this.#pinMediaValue(
        decision.payload ?? { decision: decision.decision },
        gate.vertexId,
      );
    } catch (error) {
      this.#failGateResume(
        gate.vertexId,
        NodeMediaPinError.from(error, gate.vertexId, false).failure,
      );
      this.#schedule();
      return;
    }
    // Host pinning may finish after cancellation, a deadline or ownership loss closed the run.
    // The claimed decision must not revive its vertex, retain media or publish a late success.
    if (
      this.#settled ||
      this.#cancelling ||
      this.#abort.signal.aborted ||
      this.#states.get(gate.vertexId)?.status !== 'paused'
    ) {
      return;
    }
    if (!this.#canCommitTreeDecision(gateId, gate, decision)) {
      this.#schedule();
      return;
    }
    const expiredWhilePinning = this.#assertPrivateDecision(gateId, gate, decision, true);
    if (expiredWhilePinning) return expiredWhilePinning;
    this.#pendingGates.delete(gateId);
    const state = this.#states.get(gate.vertexId);
    if (state !== undefined) {
      state.status = 'completed';
      state.output = gateOutput;
    }
    // **A gate payload is a node output and counts as one (`CR-32`).** It is caller-supplied — a human typed
    // or a surface uploaded it — so it is exactly the input a size bound is for, and it took the one path
    // into `#states` that did not pass through `#settleCompleted`. Leaving it out also made the totals
    // DIVERGE across a resume, since `#seedFromCheckpoint` counts every restored output including this one:
    // a run that gated twice would come back holding more state than it had ever been charged for.
    //
    // Counted rather than refused: the gate is already resolved and the vertex already marked completed by
    // the lines above, so refusing here would strand a resumed run mid-settle. The run-level total is what
    // catches an abusive payload, at the next node that tries to add to it.
    this.#workflowStateBytes += measureNodeOutput(gate.vertexId, gateOutput).bytes;
    this.#disarmNodeDeadline(gate.vertexId); // the gate vertex is terminal — its node bound ends here
    // The payload (a gate `input` value, `z.unknown()`) is the one resume event that can carry media. If
    // de-inline cannot make it durable-safe, the emit throws — but the gate is already resolved + the
    // vertex marked completed, so we must NOT skip #schedule() (that would strand the resumed run with no
    // terminal). Mirror #onOutcome: fail the run on the throw, and ALWAYS #schedule(). (The gate's media
    // output then surfaces at the terminal, where the #emitDurable terminal-strip keeps it byte-free.)
    try {
      await this.#emitDurable({
        type: 'human_gate:resumed',
        ...(this.#composition ? { gateId } : {}),
        runId: this.runId,
        nodeId: gate.vertexId,
        decision: decision.decision,
        decidedBy: decision.decidedBy,
        // The PINNED payload — the same value the run scope now holds (`CR-54`). Emitting
        // `decision.payload` raw made the choke point re-fetch what had just been pinned, so one url was
        // fetched twice and the scope and the record could disagree about the bytes.
        ...(decision.payload === undefined ? {} : { payload: gateOutput }),
      });
    } catch {
      this.#failGateResume(gate.vertexId, {
        code: 'internal',
        message: 'the gate decision payload could not be made durable-safe',
        retryable: false,
      });
    }
    this.#schedule();
  }

  /**
   * Record a fatal failure of the gate-resume path, once, without stomping a cancel or an earlier cause.
   * Both of `resume()`'s failure arms — the media pin and the durable emit — go through here; each used to
   * inline the same three lines, and the pin arm has to be the one that does NOT strand the run.
   */
  #failGateResume(nodeId: string, error: NodeFailure): void {
    // Transition the vertex OUT of `paused` first, and unconditionally — the same move
    // {@link #failNodeInternal} makes, for the same reason. By this point the gate is out of
    // `#pendingGates` and its timer is disarmed, so a vertex left `paused` describes a wait that nothing is
    // waiting on: the run reports its terminal while the in-memory state still says the node is parked at a
    // gate. Unconditional because the correction is right even when an earlier cause already claimed
    // `#failure` — the state should match the outcome either way.
    const state = this.#states.get(nodeId);
    if (state?.status === 'paused' || state?.status === 'running') {
      state.status = 'failed';
    }
    if (this.#failure === undefined && !this.#cancelling) {
      this.#failure = { nodeId, error };
      this.#abortRun();
    }
  }

  /** Recheck after pinning or reclaiming the lease. A stale decision cannot
   * commit authority for the work that it would enable. */
  #canCommitTreeDecision(gateId: string, gate: PendingGate, decision: GateDecision): boolean {
    const binding = this.#composition;
    if (!binding) return true;
    if (!this.#canAuthorizeBudget()) return false;
    try {
      if (
        ((gate.isBudgetGate && decision.decision === 'rejected') ||
          isBoundComposition(binding, this.runId, this.#workflow)) &&
        this.#lane?.current(binding.current)
      )
        return true;
    } catch {
      // Unreadable ownership or a changed route leaves the original decision open.
    }
    if (!this.#canAuthorizeBudget()) return false;
    this.#restoreGateClaim(gateId, gate);
    throw new EngineStateError(
      'invalid_decision',
      'The workflow tree or its decision deadline changed.',
      { runId: this.runId, gateId },
    );
  }
  #canAuthorizeBudget(): boolean {
    return (
      !this.#settled &&
      !this.#cancelling &&
      this.#failure === undefined &&
      !this.#noNewDispatch &&
      !this.#abort.signal.aborted &&
      this.#ownership === 'held'
    );
  }

  #clearBudgetDispatchState(): void {
    this.#resumePreparation = undefined;
    this.#budgetApprovals.clear();
    for (const token of this.#dispatchAllowances.values())
      this.#budgetGovernor?.closeDispatchAllowance(token);
    this.#dispatchAllowances.clear();
    for (const allowance of this.#treeAllowances.values()) allowance.close();
    this.#treeAllowances.clear();
  }

  async #resumeBudgetGate(
    gateId: string,
    gate: PendingGate,
    decision: GateDecision,
    alreadyGated: boolean,
  ): Promise<void> {
    if (!gate.acknowledged)
      throw new EngineStateError('invalid_decision', 'budget authorization is not yet durable', {
        runId: this.runId,
        gateId,
      });
    const amountMicrocents = budgetApprovalAmount(gate, decision, this.runId, gateId);
    let preparation: BudgetDispatchPreparation | undefined;
    if (decision.decision === 'approved' && amountMicrocents !== undefined) {
      const prepare = this.#executor.prepareBudgetDispatch?.bind(this.#executor);
      if (prepare === undefined || this.#budgetGovernor === undefined) {
        throw new EngineStateError(
          'invalid_decision',
          'this executor cannot prepare the quoted budget dispatch; reject remains available',
          { runId: this.runId, gateId },
        );
      }
      const cached = this.#resumePreparation;
      if (cached?.gateId === gateId) {
        preparation = cached.preparation;
      } else {
        let result: import('./node-executor.js').BudgetDispatchPreparationResult;
        try {
          result = await prepare.call(this.#executor, this.#budgetPreparationContext(gate));
        } catch {
          throw new EngineStateError(
            'invalid_decision',
            'the quoted budget dispatch could not be prepared; reject remains available',
            { runId: this.runId, gateId },
          );
        }
        if (this.#resolvedGates.has(gateId)) return;
        if (result.kind !== 'prepared')
          throw new EngineStateError(
            'invalid_decision',
            'the quoted budget dispatch could not be prepared; reject remains available',
            { runId: this.runId, gateId },
          );
        preparation = result.preparation;
      }
    }
    if (!alreadyGated && !(await this.#effectResumeGateOrFail())) {
      this.#pendingGates.delete(gateId);
      this.#resolvedGates.add(gateId);
      this.#disarmTimer(gateId);
      await this.#settle('run:failed');
      return;
    }
    if (this.#resolvedGates.has(gateId)) return;
    if (this.#assertGatePending(gateId) !== gate)
      throw new EngineStateError(
        'unknown_gate',
        'the budget gate changed while preparing approval',
        { runId: this.runId, gateId },
      );
    if (
      this.#settled ||
      this.#cancelling ||
      this.#failure !== undefined ||
      this.#abort.signal.aborted ||
      this.#noNewDispatch
    )
      return;
    // No await between the whole current quote check and the claim. A host price callback can re-enter.
    if (preparation !== undefined) this.#assertCurrentBudgetQuote(gate, preparation, gateId);
    if (
      this.#resolvedGates.has(gateId) ||
      this.#settled ||
      this.#cancelling ||
      this.#failure !== undefined ||
      this.#abort.signal.aborted
    )
      return;
    this.#resolvedGates.add(gateId);
    this.#resumePreparation = undefined;
    this.#disarmTimer(gateId);
    try {
      if (this.#ownership === 'parked' && !(await this.#reclaim('resume'))) return;
      if (!this.#canCommitTreeDecision(gateId, gate, decision)) return;
      const expired = this.#assertPrivateDecision(gateId, gate, decision, true);
      if (expired) {
        await expired;
        return;
      }
      // A clock jump can overtake the timer while the operator reads the quote.
      // Do not persist permission to spend after the original attempt expires.
      if (activeTextProfile(this.#catalogAdmissionVersion) && decision.decision === 'approved') {
        const vertex = this.#plan.vertices.get(gate.vertexId);
        if (!vertex)
          throw new EngineStateError('unknown_gate', 'budget gate has no vertex', {
            runId: this.runId,
          });
        if (this.#v2DeadlineFailure(vertex)) return;
      }
      const authorization = BudgetAuthorizationStateSchema.parse({
        state: 'decided',
        allowance: gate.allowance ?? { kind: 'legacy_no_allowance' },
        decision: decision.decision,
        decidedBy: decision.decidedBy,
        ...(amountMicrocents === undefined ? {} : { approvedAmountMicrocents: amountMicrocents }),
        ...this.#gateDeadline(gate),
      });
      if (
        !(await this.#emitBudgetAcknowledged({
          type: 'budget:authorization',
          runId: this.runId,
          nodeId: gate.vertexId,
          gateId,
          authorization,
        }))
      )
        return;
      if (
        !(await this.#emitBudgetAcknowledged({
          type: 'human_gate:resumed',
          runId: this.runId,
          nodeId: gate.vertexId,
          gateId,
          decision: decision.decision,
          decidedBy: decision.decidedBy,
          ...(gate.allowance?.kind === 'frozen' ? { allowanceQuote: gate.allowance.quote } : {}),
          ...(amountMicrocents === undefined ? {} : { approvedAmountMicrocents: amountMicrocents }),
        }))
      )
        return;
      if (decision.decision === 'rejected') {
        this.#failGateResume(gate.vertexId, {
          code: 'budget_exceeded',
          message: 'the budget gate was rejected',
          retryable: false,
        });
        this.#disarmNodeDeadline(gate.vertexId);
      } else {
        if (activeTextProfile(this.#catalogAdmissionVersion)) {
          this.#lastAttemptByVertex.delete(gate.vertexId);
          this.#privateEntries.delete(gate.vertexId);
        }
        if (amountMicrocents !== undefined && preparation !== undefined)
          this.#budgetApprovals.set(gate.vertexId, {
            amountMicrocents,
            preparation,
            ...(gate.allowance?.kind === 'frozen' && gate.allowance.quote.kind === 'quoted'
              ? { quote: gate.allowance.quote.quote }
              : {}),
          });
        const state = this.#states.get(gate.vertexId);
        if (state !== undefined) state.status = 'pending';
      }
    } finally {
      if (this.#resolvedGates.has(gateId)) this.#pendingGates.delete(gateId);
      this.#pauseEpisode = false;
      this.#schedule();
    }
  }

  #gateDeadline(
    gate: PendingGate,
  ): Pick<CheckpointPendingGate, 'timeoutMs' | 'timeoutAction' | 'expiresAt'> {
    return {
      ...(gate.timeoutMs === undefined ? {} : { timeoutMs: gate.timeoutMs }),
      ...(gate.timeoutAction === undefined ? {} : { timeoutAction: gate.timeoutAction }),
      ...(gate.expiresAt === undefined ? {} : { expiresAt: gate.expiresAt }),
    };
  }

  /** Await AND observe the actual append, then recheck the still-admitted owner after delivery. */
  async #emitBudgetAcknowledged(draft: RunEventDraft): Promise<boolean> {
    if (!this.#canAuthorizeBudget()) return false;
    const acknowledgement = await this.#emitDurable(draft);
    return acknowledgement.kind === 'persisted' && this.#canAuthorizeBudget();
  }

  #budgetPreparationContext(gate: PendingGate): NodePreparationContext {
    const vertex = this.#plan.vertices.get(gate.vertexId);
    if (vertex === undefined)
      throw new EngineStateError('unknown_gate', 'budget gate has no vertex', {
        runId: this.runId,
      });
    return {
      vertex,
      runOutputs: this.#completedOutputs(),
      inputs: this.#inputs,
      ctx: this.#contextProjection(),
      secretInputNames: this.#secretInputNames,
      toolPolicy: this.#workflow.workflow.tools ?? {},
      signal: this.#abort.signal,
      maxTokensEstimate: this.#maxTokensEstimate,
    };
  }

  #assertCurrentBudgetQuote(
    gate: PendingGate,
    preparation: BudgetDispatchPreparation,
    gateId: string,
  ): void {
    assertBudgetQuoteCurrent(
      gate,
      preparation,
      gateId,
      this.runId,
      this.#plan.budget?.strict_cost_cap === true,
      this.#resolvePrice,
      this.#startEpochMs,
    );
  }

  // --- the scheduler --------------------------------------------------------------------------
  //
  // A single serialized loop drives the run. Every state change (a node settled, a gate resolved, a
  // cancel) calls `#schedule`, which runs one `#step` and re-runs if anything changed meanwhile. The
  // decision phase reads "is anything running?" from the vertex *statuses* (`#countRunning`), never a
  // separate counter that could desync across an `await` — and ready vertices are *claimed* (marked
  // `running`) synchronously in `#claimReady` before any await, so a terminal/pause/stall verdict is
  // never reached on a transiently-inconsistent view. This is what makes the exactly-one-terminal-event
  // invariant and skip-propagation robust against the interleaving of concurrent branch settlements.

  #schedule(): void {
    if (
      this.#settled ||
      this.#retiringHost ||
      this.#publishingDispatchHold ||
      this.#dispatchHoldPublished
    )
      return;
    if (this.#scheduling) {
      this.#rerun = true; // a settlement landed while a step was in flight — re-evaluate after it
      return;
    }
    this.#scheduling = true;
    void this.#hostWork.invoke(() => this.#loop());
  }

  async #loop(): Promise<void> {
    let failed = false;
    try {
      do {
        this.#rerun = false;
        await this.#step();
      } while (this.#rerun && !this.#settled);
    } catch {
      // Lifetime observation handles the raw rejection, but does not supply its semantic outcome.
      // A failed skip/publication must re-enter settlement without external cancel or a grace tick.
      this.#failure ??= {
        error: {
          code: 'internal',
          message: 'the run scheduler failed unexpectedly',
          retryable: false,
        },
      };
      failed = true;
      this.#abortRun();
    } finally {
      this.#scheduling = false;
      if (failed) this.#schedule();
    }
  }

  async #step(): Promise<void> {
    if (this.#settled) {
      return;
    }
    // A checkpoint approval can await its durable intent while sibling paid reservations stay passive.
    if (this.#checkpoint !== undefined && this.#failure === undefined && !this.#cancelling) return;
    if (
      (this.#recoveryJobs !== undefined || this.#failedStatusReads.size > 0) &&
      !this.#cancelling &&
      this.#failure === undefined
    ) {
      if (this.#countRunning() > 0 || this.#publishingPauses > 0) return;
      await this.#advanceMediaRecovery();
      return;
    }
    // Emit a durable `node:skipped` for each vertex the loop just dimmed — BEFORE any terminal settle —
    // so the event log is a complete, replayable record (1.R reconstructs a skipped vertex from this).
    for (const { id, reason } of this.#propagateSkips()) {
      this.#disarmNodeDeadline(id); // a skipped node is terminal too — ADR-0085 §2's bound ends here
      await this.#emitDurable({ type: 'node:skipped', runId: this.runId, nodeId: id, reason });
    }
    const running = this.#countRunning();

    if (this.#cancelling) {
      if (running === 0) {
        await this.#settle('run:cancelled');
      }
      return;
    }
    if (this.#failure !== undefined) {
      if (running === 0) {
        await this.#settle('run:failed');
      }
      return;
    }
    if (this.#allSettled()) {
      await this.#settle('run:completed');
      return;
    }

    // Stop claims until every admitted sibling drains. The publisher also
    // checks the joined evidence for a start interrupted before provider entry.
    if (this.#dispatchAdmissionBlocked !== undefined) {
      if (running === 0 && this.#publishingPauses === 0) this.#beginDispatchHold();
      return;
    }

    // **ADR-0086 §4's run-level dispatch cap, checked BEFORE anything is CLAIMED.** Placement is the whole
    // correctness of it: `#claimReady` marks a vertex `running` synchronously, so refusing after the claim
    // left those vertices running with no dispatch behind them — `#handleIdle` then saw work in flight
    // forever and the run never terminated. Measured: a 60 s test timeout, not a slow test.
    //
    // It is the backstop for the multiplication the per-value ceilings still permit — a 500-node graph whose
    // nodes each retry 10 times is 5000 attempts, every one a real provider call.
    if (
      !this.#childWaits.size &&
      ![...this.#continuationDispatchBases.values()].some(
        (node) => node.startedSequenceNumber !== undefined,
      ) &&
      this.#nodeDispatches >= ADMISSION_CEILINGS.nodeDispatchesPerRun &&
      !this.#settled &&
      // A sibling may still be settling the final legal attempt. An
      // outstanding human answer also needs no further dispatch.
      this.#plan.order.some((id) => this.#claimable(id) !== undefined)
    ) {
      this.#failure = {
        error: {
          // `turn_limit` is the taxonomy's limit-family code, and the taxonomy carries an explicit
          // anti-widening precedent (ADR-0082 §9) — a run-level cap is the same family as a turn cap.
          code: 'turn_limit',
          message: `the run reached its limit of ${ADMISSION_CEILINGS.nodeDispatchesPerRun} node dispatches`,
          retryable: false,
        },
      };
      this.#abortRun();
      // **Re-enter the loop, or the terminal waits on the grace deadline.** With nothing running, returning
      // here leaves `#step` with no reason to be called again — the abort alone does not schedule one — so
      // the run would sit until the grace window elapsed before `#handleIdle` could publish `run:failed`.
      this.#schedule();
      return; // decided; claiming anything now would dispatch work the run has already refused
    }
    // **Clamped by the remaining headroom, not only by `max_parallel`.** The cap is a per-DISPATCH bound and
    // `#claimReady` claims a whole batch synchronously, so a tick whose ready set straddles the boundary
    // used to drain in full before the next tick could refuse anything — measured at 512 `node:started`
    // events against a ceiling of 500, overshooting by the batch width (up to 64).
    //
    // Clamping the CLAIM rather than breaking the dispatch loop is the fix that works: a mid-loop bail would
    // leave the already-claimed remainder `running` with nothing behind it, which is the hang this file's
    // comment above records as a measured 60 s timeout.
    const headroom = this.#dispatchHeadroom();
    const ready = this.#claimReady(running, headroom);
    if (ready.length === 0) {
      if (this.#dispatchAdmissionBlocked !== undefined) {
        this.#schedule();
        return;
      }
      await this.#handleIdle(running);
      return;
    }
    // The vertices are already marked `running` (claimed synchronously above), so these awaits cannot
    // make a later step see a transient "nothing running" view.
    const unstarted = new Set(ready.map((vertex) => vertex.id));
    try {
      for (const vertex of ready) {
        if (this.#dispatchAdmissionBlocked !== undefined) return;
        try {
          if (!(await this.#waitForConsumer())) return;
        } catch {
          if (this.#settled || this.#abort.signal.aborted) return;
          await this.#settleFailedOrBackstop(
            vertex,
            {
              code: 'internal',
              message: 'the event consumer readiness check failed',
              retryable: false,
            },
            this.#lastAttemptByVertex.get(vertex.id) ?? 1,
          );
          return;
        }
        if (
          this.#noNewDispatch ||
          this.#settled ||
          this.#abort.signal.aborted ||
          this.#dispatchAdmissionBlocked !== undefined
        )
          return;
        if (!this.#admitPendingDispatch(vertex)) {
          this.#schedule();
          return;
        }
        const continuation = this.#continuationDispatchBases.get(vertex.id);
        const wait = this.#childWaits.get(vertex.id);
        const firstAttempt = wait ?? continuation?.nextAttemptNumber ?? 1;
        unstarted.delete(vertex.id);
        this.#unstartedClaims.delete(vertex.id);
        const fresh = wait === undefined && continuation?.startedSequenceNumber === undefined;
        if (fresh) {
          this.#dispatchReservations.delete(vertex.id);
          this.#nodeDispatches += 1;
        }
        // An approved redispatch opens attempt 1 before its start append can yield to grace.
        this.#lastAttemptByVertex.set(vertex.id, firstAttempt);
        // A fresh attempt starts a fresh tool trace (ADR-0140 §4).
        this.#toolActivity.reset(vertex.id);
        try {
          if (fresh)
            await this.#emitDurable({
              type: 'node:started',
              runId: this.runId,
              nodeId: vertex.id,
              nodeType: vertex.type,
              ...(firstAttempt === 1 ? {} : { attemptNumber: firstAttempt }),
            });
          this.#continuationDispatchBases.delete(vertex.id);
        } catch {
          // Stamping/host faults precede the ordered writer's own store-fault handler.
          // This start is entered, so preserve its attempt-1 basis even without a stamped event.
          await this.#settleFailedOrBackstop(
            vertex,
            {
              code: 'internal',
              message: 'the node start could not be published',
              retryable: false,
            },
            firstAttempt,
          );
          return;
        }
        // Re-read the latch AFTER the durable `node:started` write above: the grace window may have elapsed
        // while it was pending. Cancellation must also refuse a fresh dispatch/deadline before grace.
        if (this.#noNewDispatch || this.#settled) return;
        if (this.#abort.signal.aborted) {
          // node:started is already entered, but no executor/deadline exists to await through grace.
          await this.#settleFailedOrBackstop(
            vertex,
            {
              code: 'cancelled',
              message: 'node execution was cancelled before dispatch',
              retryable: false,
            },
            firstAttempt,
          );
          return;
        }
        // Own the complete detached dispatch, including its failure continuation. Unexpected host
        // causes stay private: even string conversion may run caller code and throw while reporting.
        void this.#hostWork.invoke(async () => {
          try {
            await this.#dispatch(vertex, firstAttempt);
          } catch {
            await this.#settleFailedOrBackstop(
              vertex,
              {
                code: 'internal',
                message: 'node dispatch failed unexpectedly',
                retryable: false,
              },
              this.#lastAttemptByVertex.get(vertex.id) ?? 1,
            );
          }
        });
      }
    } finally {
      // Claims without a node:started entry are still pending work, not abandoned executors.
      // Releasing them prevents an abort while waiting for the reader from inventing running work.
      for (const vertexId of unstarted) {
        this.#dispatchReservations.delete(vertexId);
        this.#unstartedClaims.delete(vertexId);
        const state = this.#states.get(vertexId);
        if (state?.status === 'running') state.status = 'pending';
      }
      if (unstarted.size > 0 && this.#abort.signal.aborted) this.#schedule();
      if (this.#dispatchAdmissionBlocked !== undefined) this.#schedule();
    }
  }

  /** Keep raw readiness joined even when abort releases the serialized scheduler's wait. */
  async #waitForConsumer(): Promise<boolean> {
    const signal = this.#abort.signal;
    if (this.#settled || this.#retiringHost || signal.aborted) return false;
    const raw = this.#hostWork.invoke(() => {
      const ready = this.handle.whenConsumersReady;
      if (this.#settled || this.#retiringHost || signal.aborted) return Promise.resolve();
      return Reflect.apply(ready, this.handle, []);
    });
    let onAbort!: () => void;
    const cancelled = new Promise<false>((resolve) => {
      onAbort = () => resolve(false);
    });
    signal.addEventListener('abort', onAbort);
    if (signal.aborted) onAbort();
    try {
      const ready = await Promise.race([
        (async () => {
          await raw;
          return true;
        })(),
        cancelled,
      ]);
      return ready && !signal.aborted && !this.#settled && !this.#retiringHost;
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** Only accepted jobs may advance during recovery. Keep the original pause
   * and outstanding usage evidence. The v2 dispatch hold is for qualified text
   * work only, and a new pause with fictitious gates or jobs would be false. */
  async #advanceMediaRecovery(): Promise<void> {
    if (this.#pendingMediaJobs.size > 0 || this.#pendingGates.size > 0)
      await this.#emitPausedOnce();
    if (
      this.#statusReaders.size !== 0 ||
      this.#failure !== undefined ||
      this.#cancelling ||
      this.#settled
    )
      return;
    this.#recoveryDetached = true;
    this.#settled = true;
    // A raw provider receipt can outlive the visible result. Keep renewing
    // the fence until #retireHostWhenQuiet has joined every entered actor.
    this.#disarmPausedTimers(true);
    this.#closeStream?.();
    this.#beginHostRetirement();
  }

  /** Nothing was ready this step: while idle, pause if a gate pends, else stall loudly (invariant). */
  async #handleIdle(running: number): Promise<void> {
    if (running > 0 || this.#publishingPauses > 0) {
      return; // executor or pause publisher is active — its settlement schedules another pass
    }
    // A claimed gate still has decision work in flight (effect admission, media pin or authority
    // append). Keep its lease until the pending entry becomes a completed/failed/pending vertex.
    for (const gateId of this.#pendingGates.keys()) {
      if (this.#resolvedGates.has(gateId)) return;
    }
    if (
      this.#parkedChildren.size > 0 ||
      this.#pendingGates.size > 0 ||
      this.#pendingMediaJobs.size > 0
    ) {
      // Parked on a human gate AND/OR an async media job (1.AG Section D, MJ-1) — the run is PAUSED, not
      // stalled. A media-parked node is invisible to #claimReady (it claims only 'pending'), so without this
      // the run would fall through to the loud stall-fail below; the poll timer (live) or the
      // #seedFromCheckpoint re-attach (resume) advances it. Reuses the human-gate pause emit (ADR-0045 §2).
      await this.#emitPausedOnce();
      return;
    }
    // A valid DAG always makes progress while nothing runs and no gate is pending; reaching here is an
    // engine-invariant breach (e.g. a skip-propagation bug) — fail loudly, never hang.
    this.#failure = {
      error: { code: 'internal', message: 'run stalled with no runnable node', retryable: false },
    };
    this.#schedule();
  }

  #claimable(id: string): PlanVertex | undefined {
    const vertex = this.#plan.vertices.get(id);
    if (!vertex || this.#states.get(id)?.status !== 'pending') return;
    if (this.#allDepsSettled(vertex) && hasLiveRoute(vertex, this.#plan, this.#states))
      return vertex;
    return undefined;
  }

  /** Synchronously claim every dispatchable vertex (up to the cap), marking it `running`. */
  #claimReady(alreadyRunning: number, headroom = Number.POSITIVE_INFINITY): PlanVertex[] {
    // **An omitted `max_parallel` is 8, not Infinity (ADR-0086 §3).** `Infinity` is the one value at which a
    // concurrency cap governs nothing, and it was the default — so every workflow that did not think about
    // concurrency ran as wide as its graph. The number is a fixed constant on every machine; deriving it
    // from host capacity would break the spec's guarantee that a file runs identically on every surface.
    const cap = this.#plan.maxParallel ?? DEFAULT_MAX_PARALLEL;
    const claimed: PlanVertex[] = [];
    let running = alreadyRunning;
    let fresh = 0;
    for (const vertexId of this.#plan.order) {
      // Two independent bounds, and both must hold before a vertex is marked `running`: the authored
      // concurrency width, and the run's remaining dispatch headroom (ADR-0086 §4).
      if (running >= cap) {
        break;
      }
      const rejoining =
        this.#childWaits.has(vertexId) ||
        this.#continuationDispatchBases.get(vertexId)?.startedSequenceNumber !== undefined;
      if (fresh >= headroom && !rejoining) continue;
      const vertex = this.#claimable(vertexId);
      const state = this.#states.get(vertexId);
      if (!vertex || !state) continue;
      if (!this.#admitPendingDispatch(vertex)) break;
      state.status = 'running';
      this.#unstartedClaims.add(vertexId);
      claimed.push(vertex);
      if (!rejoining) {
        fresh++;
        this.#dispatchReservations.add(vertexId);
      }
      running += 1;
    }
    return claimed;
  }

  /** The v2 guard admits only a local resolved agent on an explicit affirmative host observation. */
  #dispatchRefusal(
    vertex: PlanVertex,
    candidate?: DispatchCandidate,
  ): 'catalog_unavailable' | 'route_changed' | 'authority_changed' | undefined {
    // Version 1 is the unqualified staging contract: it must never dispatch, and it must not be reinterpreted
    // as version 2 or as a historical unmarked run (ADR-0195/ADR-0196). An unmarked run keeps its legacy path.
    if (
      this.#catalogAdmissionVersion !== undefined &&
      !activeTextProfile(this.#catalogAdmissionVersion)
    )
      return 'catalog_unavailable';
    if (!activeTextProfile(this.#catalogAdmissionVersion) || vertex.config.kind !== 'agent')
      return undefined;
    if (this.#composition && !isBoundComposition(this.#composition, this.runId, this.#workflow))
      return 'authority_changed';
    if (this.#executionMode !== 'local' || vertex.config.resolvedAgent === undefined)
      return 'authority_changed';
    if (
      candidate !== undefined &&
      (candidate.route !== 'text' || candidate.endpoint !== 'official')
    )
      return 'route_changed';
    try {
      const verdict = this.#checkDispatchAdmission?.(vertex.id, vertex.config, candidate);
      if (verdict === true) return undefined;
      if (verdict === 'route_changed' || verdict === 'authority_changed') return verdict;
    } catch {
      // Deliberately do not surface the raw reason or allow coercions/thenables.
    }
    return 'catalog_unavailable';
  }

  #admitPendingDispatch(vertex: PlanVertex): boolean {
    // Preserve the existing durable wait. Starting a sibling on an obsolete
    // tree would fail the parent and strand the original child or question.
    if (
      this.#composition &&
      (this.#parkedChildren.size > 0 || this.#pendingGates.size > 0) &&
      !isBoundComposition(this.#composition, this.runId, this.#workflow)
    )
      return false;
    const reason = this.#dispatchRefusal(vertex);
    if (reason === undefined) return true;
    this.#recordBlockedDispatch(
      reason,
      this.#continuationDispatchBases.get(vertex.id) ?? { nodeId: vertex.id, nextAttemptNumber: 1 },
    );
    return false;
  }

  #recordBlockedDispatch(
    reason: RunDispatchBlockedEvent['reason'],
    node: RunDispatchBlockedEvent['nodes'][number],
  ): void {
    const blocked = (this.#dispatchAdmissionBlocked ??= { reason, nodes: new Map() });
    blocked.nodes.set(node.nodeId, node);
  }

  #dispatchAdmissionFailure(): NodeFailure {
    return {
      code: 'validation',
      message:
        'dispatch admission is unavailable; inspect the approved route and authority before a new run',
      retryable: false,
    };
  }

  /** An already-started attempt can wait only while the operator can
   * safely resume that same attempt. Receipt checks finish before handoff. */
  #refuseBeforeSend(
    vertex: PlanVertex,
    attempt: number,
    reason: RunDispatchBlockedEvent['reason'],
  ): NodeFailure {
    const entry = this.#privateEntries.get(vertex.id);
    if (!entry || !activeTextProfile(this.#catalogAdmissionVersion))
      return this.#failEnteredDispatchAdmission(vertex.id);
    const timeout = vertex.config.kind === 'agent' ? vertex.config.node.timeout_ms : undefined;
    const start = this.#nodeDeadlineStartMs.get(vertex.id);
    if (timeout !== undefined && start === undefined)
      return this.#failEnteredDispatchAdmission(vertex.id);
    this.#recordBlockedDispatch(reason, {
      nodeId: vertex.id,
      nextAttemptNumber: attempt,
      startedSequenceNumber: entry.startedSequenceNumber,
      ...(timeout === undefined || start === undefined
        ? {}
        : { deadlineAt: new Date(this.#startEpochMs + start + timeout).toISOString() }),
    });
    return this.#dispatchAdmissionFailure();
  }

  #failEnteredDispatchAdmission(vertexId: string): NodeFailure {
    const error = this.#dispatchAdmissionFailure();
    this.#failure ??= { nodeId: vertexId, error };
    this.#abortRun();
    this.#schedule();
    return error;
  }

  /** A due absolute bound must refuse new v2 work even if its timer has not fired yet. */
  #v2DeadlineFailure(vertex: PlanVertex): NodeFailure | undefined {
    if (!activeTextProfile(this.#catalogAdmissionVersion)) return undefined;
    const observed = Date.parse(this.#host.clock.now());
    const now = observed - this.#startEpochMs;
    const started = this.#nodeDeadlineStartMs.get(vertex.id);
    const nodeTimeout = vertex.config.kind === 'agent' ? vertex.config.node.timeout_ms : undefined;
    if (
      Number.isFinite(now) &&
      observed >= this.#v2AdmissionClockMs &&
      now >= 0 &&
      (started === undefined || now >= started) &&
      (this.#plan.timeoutMs === undefined || now < this.#plan.timeoutMs) &&
      (nodeTimeout === undefined || (started !== undefined && now < started + nodeTimeout))
    ) {
      this.#v2AdmissionClockMs = observed;
      return undefined;
    }
    const error: NodeFailure = {
      code: 'run_timeout',
      message: 'the admitted absolute workflow or node deadline elapsed before dispatch',
      retryable: false,
    };
    this.#failure ??= { nodeId: vertex.id, error };
    this.#abortRun();
    this.#schedule();
    return error;
  }

  /** Wait outside the scheduler actor itself; receipts and all entered work owe quiescence. */
  #beginDispatchHold(): void {
    if (this.#dispatchHoldWork !== undefined) return;
    this.#dispatchHoldWork = this.#publishDispatchHold().then(
      () => {
        this.#dispatchHoldWork = undefined;
        if (!this.#dispatchHoldPublished) this.#schedule();
      },
      () => {
        this.#dispatchHoldWork = undefined;
        this.#publishingDispatchHold = false;
        this.#failure ??= { error: this.#dispatchAdmissionFailure() };
        this.#abortRun();
        this.#schedule();
      },
    );
  }

  async #publishDispatchHold(): Promise<void> {
    const blocked = this.#dispatchAdmissionBlocked;
    if (blocked === undefined) return;
    do {
      await this.#hostWork.join();
      await this.#joinMoneyDurability();
      await this.#deliveryTail;
    } while (!this.#hostWork.isIdle);
    if (
      this.#settled ||
      this.#failure !== undefined ||
      this.#cancelling ||
      this.#abort.signal.aborted ||
      this.#retiringHost
    )
      return;
    // Unstarted dispatches need an exact next-attempt basis. A durable
    // start also needs joined proof of non-entry. Media jobs remain separate.
    // Gate pauses keep their durable identities and absolute deadlines.
    if (
      this.#pendingMediaJobs.size > 0 ||
      [...this.#pendingGates.keys()].some((id) => this.#resolvedGates.has(id)) ||
      this.#countRunning() !== 0 ||
      [...blocked.nodes.values()].some((node) => !this.#hasBlockedAttemptBasis(node))
    ) {
      this.#failure = { error: this.#dispatchAdmissionFailure() };
      this.#abortRun();
      return;
    }
    // Seal fresh timer/cancel/admission paths before the asynchronous barrier.
    // A durable hold has its own release protocol; no ordinary gate or
    // terminal append may follow it directly.
    this.#publishingDispatchHold = true;
    this.#disarmRunTimeout();
    for (const id of this.#nodeDeadlineDisarm.keys()) this.#disarmNodeDeadline(id);
    for (const id of this.#gateTimers.keys()) this.#disarmTimer(id);
    this.#pauseEpisode = true;
    const acknowledgement = await this.#emitDurable(
      {
        type: 'run:dispatch_blocked',
        runId: this.runId,
        reason: blocked.reason,
        nodes: [...blocked.nodes.values()],
      },
      { handOff: true },
    );
    this.#publishingDispatchHold = false;
    if (acknowledgement.kind === 'persisted') {
      this.#dispatchHoldPublished = true;
      this.#pauseEpisode = true;
      this.#beginParkAfterReceipts();
    } else {
      this.#pauseEpisode = false;
      this.#failure ??= { error: this.#dispatchAdmissionFailure() };
      this.#abortRun();
    }
  }

  #hasBlockedAttemptBasis(node: RunDispatchBlockedEvent['nodes'][number]): boolean {
    const priorAttempt = this.#lastAttemptByVertex.get(node.nodeId);
    return (
      this.#states.get(node.nodeId)?.status === 'pending' &&
      (node.startedSequenceNumber !== undefined
        ? priorAttempt === node.nextAttemptNumber &&
          this.#privateEntries.get(node.nodeId)?.startedSequenceNumber ===
            node.startedSequenceNumber &&
          this.#privateEntries.get(node.nodeId)?.unsent === true
        : node.nextAttemptNumber === 1
          ? priorAttempt === undefined
          : priorAttempt === node.nextAttemptNumber - 1)
    );
  }

  /** Only reached after the previous attempt and its durable retry/backoff are complete. */
  #holdRetryDispatch(
    vertex: PlanVertex,
    nextAttemptNumber: number,
    reason: 'catalog_unavailable' | 'route_changed' | 'authority_changed',
  ): boolean {
    const state = this.#states.get(vertex.id);
    if (state?.status !== 'running') return false;
    const timeoutMs = vertex.config.kind === 'agent' ? vertex.config.node.timeout_ms : undefined;
    const startMs = this.#nodeDeadlineStartMs.get(vertex.id);
    // A timeout-bearing retry must retain its original engine clock, not a fresh timer.
    if (timeoutMs !== undefined && startMs === undefined) return false;
    const deadlineAt =
      timeoutMs === undefined || startMs === undefined
        ? undefined
        : new Date(this.#startEpochMs + startMs + timeoutMs).toISOString();
    this.#recordBlockedDispatch(reason, {
      nodeId: vertex.id,
      nextAttemptNumber,
      ...(deadlineAt === undefined ? {} : { deadlineAt }),
    });
    this.#activeDispatchByVertex.delete(vertex.id);
    state.status = 'pending';
    this.#schedule();
    return true;
  }

  /**
   * Open a vertex's dispatch: claim ADR-0085 §5's per-vertex fence slot, arm the authored node deadline, run
   * the retry loop, and release the slot only once the node is genuinely terminal.
   *
   * The retry semantics themselves live in `#dispatchLoop`, documented there. This method owns the two
   * things that must bracket the loop rather than live inside it, because both outlive an individual
   * dispatch: the fence identity and the node bound.
   */
  async #dispatch(vertex: PlanVertex, firstAttempt: number): Promise<void> {
    // **ADR-0085 §5's fence.** A monotonic id per dispatch, claiming this vertex's slot. A re-dispatch of the
    // SAME vertex replaces only this vertex's entry, so two parallel siblings never stale each other — which
    // a single run-wide "current generation" would have done, and is why §5 specifies a per-vertex map
    // rather than a counter.
    const dispatchId = (this.#nextDispatchId += 1);
    this.#activeDispatchByVertex.set(vertex.id, dispatchId);
    this.#dispatchIdForVertex.set(vertex.id, dispatchId);
    // **The node deadline is owned by the RUN, not by this call.** It is armed once for the vertex and
    // disarmed only at the node's TERMINAL — see `#armNodeDeadline`. A first version opened it here and
    // disposed it in this method's `finally`, which silently dropped the bound on every path where
    // `#dispatch` returns without the node being finished: a `media_job` park, a human-gate park and a
    // budget-approval park are all non-terminal outcomes. A node authored `timeout_ms: 1000` that parked on
    // a media job then ran under ADR-0045's thirty-minute job deadline instead, and its eventual failure
    // classified `provider_unavailable`/retryable rather than `run_timeout`/fatal.
    const approval = this.#budgetApprovals.get(vertex.id);
    this.#budgetApprovals.delete(vertex.id);
    try {
      this.#armNodeDeadline(vertex);
      if (approval && this.#lane) {
        this.#treeAllowances.set(
          dispatchId,
          this.#lane.activate(
            vertex.id,
            dispatchId,
            approval.amountMicrocents,
            approval.quote,
            () => this.#canAuthorizeBudget() && this.#isLive(vertex.id, dispatchId),
          ),
        );
      } else if (approval !== undefined && this.#budgetGovernor !== undefined) {
        this.#dispatchAllowances.set(
          dispatchId,
          this.#budgetGovernor.activateDispatchAllowance({
            nodeId: vertex.id,
            dispatchId,
            amountMicrocents: approval.amountMicrocents,
            isLive: () => this.#canAuthorizeBudget() && this.#isLive(vertex.id, dispatchId),
            ...(approval.quote === undefined ? {} : { quote: approval.quote }),
          }),
        );
      }
      await this.#dispatchLoop(vertex, firstAttempt, approval?.preparation);
    } finally {
      const token = this.#dispatchAllowances.get(dispatchId);
      if (token !== undefined) this.#budgetGovernor?.closeDispatchAllowance(token);
      this.#dispatchAllowances.delete(dispatchId);
      this.#treeAllowances.get(dispatchId)?.close();
      this.#treeAllowances.delete(dispatchId);
      // **Release the slot only if this dispatch is really finished with it.**
      //
      // Not released while the node is still non-terminal: after a cancel the grace window governs and
      // `#dispatchLoop` may still settle cooperatively, and after a park the node resumes later. Releasing
      // early un-fences a node that is legitimately live — its `cost:updated` fold and, worse, its `save_to`
      // write would be refused. `#onGraceElapsed` clears the map when it stops waiting, `#isLive`'s
      // `!#settled` half refuses anything after the terminal, and the ownership check below keeps a newer
      // dispatch's claim intact.
      const status = this.#states.get(vertex.id)?.status;
      const nodeFinished = status === 'completed' || status === 'failed' || status === 'skipped';
      if (nodeFinished && this.#activeDispatchByVertex.get(vertex.id) === dispatchId) {
        this.#activeDispatchByVertex.delete(vertex.id);
      }
    }
  }

  /**
   * Arm the authored `agent.timeout_ms` for a vertex, once per NODE (ADR-0085 §2).
   *
   * Idempotent by vertex: a re-dispatch after a park or a budget approval finds the timer already armed and
   * leaves it alone, which is what makes the bound absolute across attempts, re-dispatches AND parks rather
   * than merely across the attempts of one dispatch.
   *
   * **It survives the dispatch that armed it, and that is the whole correction.** `paused` and `media_job`
   * are outcomes, not node terminals; a deadline tied to the dispatch promise vanished at exactly the moment
   * a node started waiting on something slow.
   */
  #armNodeDeadline(vertex: PlanVertex): void {
    const timeoutMs = vertex.config.kind === 'agent' ? vertex.config.node.timeout_ms : undefined;
    if (timeoutMs === undefined || this.#nodeDeadlineDisarm.has(vertex.id)) {
      return;
    }
    // ONE clock read: two would lose a tick between them on a per-read clock, so a first dispatch would arm
    // `timeoutMs - 1` and a test asserting the authored value would be pinning an off-by-one.
    const nowMs = this.#elapsedMs();
    const startedAtMs = this.#nodeDeadlineStartMs.get(vertex.id) ?? nowMs;
    this.#nodeDeadlineStartMs.set(vertex.id, startedAtMs);
    const remainingMs = Math.min(timeoutMs, Math.max(0, timeoutMs - (nowMs - startedAtMs)));
    this.#nodeDeadlineDisarm.set(
      vertex.id,
      armLongTimer(
        remainingMs,
        () => {
          this.#runTimerActor(() => this.#onNodeDeadline(vertex, timeoutMs));
        },
        // A backstop over work already in flight — never something the run is parked ON.
        (ms, fire) => this.#armHostTimer(ms, fire, 'deadline'),
      ),
    );
  }

  /** A due reconstructed clock refuses paid entry synchronously, without waiting for a host timer. */
  #armRestoredNodeDeadlines(): void {
    if (this.#checkpoint === undefined || this.#failure !== undefined || this.#cancelling) return;
    for (const [nodeId, started] of this.#nodeDeadlineStartMs) {
      const vertex = this.#plan.vertices.get(nodeId);
      const timeoutMs = vertex?.config.kind === 'agent' ? vertex.config.node.timeout_ms : undefined;
      if (vertex === undefined || timeoutMs === undefined) continue;
      if (this.#elapsedMs() >= started + timeoutMs) {
        this.#disarmNodeDeadline(nodeId);
        this.#runTimerActor(() => this.#onNodeDeadline(vertex, timeoutMs));
        if (this.#recoveryJobs !== undefined) continue;
        return;
      }
      this.#armNodeDeadline(vertex);
    }
  }

  /**
   * ADR-0085 §5's fence predicate: may a write from `dispatchId` on `vertexId` still be admitted?
   *
   * True only while the run has not settled AND this dispatch is still its vertex's active one. Both halves
   * are needed: `#settled` alone is one boolean on one path, and it cannot tell dispatch N of a vertex from
   * dispatch N+1 — which is exactly what a budget-approved re-dispatch produces.
   */
  #isLive(vertexId: string, dispatchId: number): boolean {
    return (
      !this.#settled &&
      !this.#retiringHost &&
      this.#activeDispatchByVertex.get(vertexId) === dispatchId
    );
  }

  #disarmNodeDeadline(vertexId: string): void {
    const disarm = this.#nodeDeadlineDisarm.get(vertexId);
    if (disarm !== undefined) {
      disarm();
      this.#nodeDeadlineDisarm.delete(vertexId);
    }
  }

  /**
   * The authored node bound elapsed with the node still unfinished.
   *
   * **Ownership is dropped SYNCHRONOUSLY, before the failure is persisted.** A first version awaited
   * `#onOutcome` and only then released the dispatch id, so for the whole duration of that durable write the
   * timed-out executor's `ctx.emit` cost folds and `ctx.effects.prepare()` calls still passed `#isLive` — a
   * timeout boundary that was not an ownership cutoff. Invalidating first makes the two the same instant.
   */
  async #onNodeDeadline(vertex: PlanVertex, timeoutMs: number): Promise<void> {
    this.#nodeDeadlineDisarm.delete(vertex.id);
    const status = this.#states.get(vertex.id)?.status;
    if (this.#settled || status === 'completed' || status === 'failed' || status === 'skipped') {
      return; // the node finished first — nothing to bound
    }
    this.#activeDispatchByVertex.delete(vertex.id); // the cutoff, before any await
    if (this.#statusReaders.has(vertex.id)) {
      const job = this.#pendingMediaJobs.get(vertex.id);
      if (job !== undefined) {
        this.#clearMediaJob(vertex.id);
        this.#emitMediaJobCost(vertex.id, job);
      }
    }
    await this.#onOutcome(
      vertex,
      {
        kind: 'failed',
        error: {
          code: 'run_timeout',
          message: `node '${vertex.id}' exceeded its ${String(timeoutMs)} ms timeout_ms`,
          retryable: false,
        },
      },
      this.#elapsedMs(),
      this.#lastAttemptByVertex.get(vertex.id) ?? 1,
    );
  }

  /**
   * Open the authored node deadline (`agent.timeout_ms`), or `undefined` when the node declares none.
   *
   * `run_timeout` / `retryable: false` is the classification, and it is not a new decision: `#failGateOnTimeout`
   * already settles the HUMAN GATE's authored `timeout_ms` with exactly that. Both are authored node-level
   * liveness bounds on the same schema; giving the agent node a different one would mean two `timeout_ms`
   * fields resolving two different ways, which no author would predict.
   */
  /**
   * **Fence point 4 (ADR-0085 §5): the effect journal, PER METHOD.**
   *
   * A blanket "refuse a stale write" here would resurrect the exact defect `PR83-04` fixed — a row stuck
   * `prepared` forever, swept by nothing, reported as `needs_attention` for an effect that actually
   * completed. So the methods split:
   *
   * - `inspectReplay` is **refused** before and after inspection once the dispatch is stale; retained
   *   results must not escape into an abandoned dispatch.
   * - `prepare` is **refused**. The effect has not left the process, and refusing it is the whole point: a
   *   dispatch the grace window abandoned must not start new external work.
   * - `settle` is **allowed**. The effect already left under a valid claim; refusing its receipt would leave
   *   a durable row lying about an effect that completed.
   * - `discard` is **allowed**, for the same reason — it releases a `prepared` claim on a proven
   *   non-dispatch, and refusing it strands the row exactly as refusing `settle` would.
   *
   * The refusal rejects rather than resolves, so a caller that ignores it cannot mistake a refusal for a
   * durable claim and dispatch anyway.
   */
  #fenceEffects(
    port: EffectDispatchPort,
    vertexId: string,
    scope: HostWorkScope,
  ): EffectDispatchPort {
    const dispatchId = this.#dispatchIdForVertex.get(vertexId) ?? -1;
    // Delegated method-by-method rather than spread. `{...port}` copies OWN properties only, so a host that
    // implements `EffectDispatchPort` as a CLASS would arrive here with `settle` and `discard` undefined —
    // TypeScript's spread-type inference hides it, and both shipping implementations happen to be object
    // literals, so it would have been latent until the first class-based one.
    return {
      inspectReplay: async (...args: Parameters<EffectDispatchPort['inspectReplay']>) => {
        const refuse = (): never => {
          throw new EngineStateError(
            'run_already_terminal',
            'the run stopped waiting on this dispatch; retained effects cannot be inspected',
            { runId: this.runId },
          );
        };
        scope.assertActive();
        if (!this.#isLive(vertexId, dispatchId)) refuse();
        const verdict = await scope.enter(() => port.inspectReplay(...args));
        scope.assertActive();
        if (!this.#isLive(vertexId, dispatchId)) refuse();
        return verdict;
      },
      settle: (...args: Parameters<EffectDispatchPort['settle']>) =>
        scope.enter(() => port.settle(...args)),
      discard: (...args: Parameters<EffectDispatchPort['discard']>) =>
        scope.enter(() => port.discard(...args)),
      prepare: async (...args: Parameters<EffectDispatchPort['prepare']>) => {
        const refuse = (): never => {
          throw new EngineStateError(
            'run_already_terminal',
            'the run stopped waiting on this dispatch; no new effect may be prepared',
            { runId: this.runId },
          );
        };
        scope.assertActive();
        if (!this.#isLive(vertexId, dispatchId)) refuse();
        const verdict = await scope.enter(() => port.prepare(...args));
        // **Re-checked AFTER the await, and that is the whole point.** The journal write is I/O: the grace
        // window can elapse and the run can reach its terminal while it is in flight. A verdict computed
        // before the cutoff and returned after it would hand the caller a `proceed` for a run that has
        // stopped — and `registry.ts` dispatches the external effect on that verdict with no further check.
        // A check that only guards the entry to an async call guards nothing at its exit.
        if (!this.#isLive(vertexId, dispatchId)) refuse();
        return verdict;
      },
    };
  }

  #receiptContext(
    scope: HostWorkScope,
    vertexId: string,
    dispatchId: number,
    port?: EffectDispatchPort,
    issued = new WeakMap<UsageInvocation, 'pending' | 'claimed' | 'emitted' | 'recorded'>(),
  ): NodeReceiptContext {
    return Object.freeze({
      money: {
        accountingFailure: (error) => {
          scope.assertActive();
          this.#money.accountingFailure(error);
        },
        beginUsageInvocation: (draft) => {
          scope.assertActive();
          return scope.enter(async () => {
            const invocation = await this.#money.beginUsageInvocation({
              ...draft,
              nodeId: vertexId,
            });
            issued.set(invocation, 'pending');
            return invocation;
          });
        },
        claimUsage: (invocation, kind) => {
          scope.assertActive();
          if (!issued.has(invocation)) return false;
          const accepted = this.#money.claimUsage(invocation, kind);
          if (accepted && kind === 'complete') issued.set(invocation, 'claimed');
          return accepted;
        },
        emitCost: (event) => {
          scope.assertActive();
          if (event.invocation === undefined || issued.get(event.invocation) !== 'claimed')
            throw new Error('Usage receipt has not claimed its charge');
          issued.set(event.invocation, 'emitted');
          const live = this.#isLive(vertexId, dispatchId);
          this.#nodeEmit({ ...event, nodeId: vertexId }, live);
        },
        usageDisposition: (draft) => {
          scope.assertActive();
          if (!issued.has(draft.invocation)) throw new Error('Usage receipt is not registered');
          this.#money.usageDisposition({ ...draft, nodeId: vertexId });
          void this.#hostWork.enter(() => this.#money.waitForWrites());
        },
        record: (draft) => {
          scope.assertActive();
          if (draft.invocation !== undefined) {
            if (
              issued.get(draft.invocation) !== 'emitted' &&
              issued.get(draft.invocation) !== 'claimed'
            )
              throw new Error('Usage receipt has not claimed its charge');
            issued.set(draft.invocation, 'recorded');
          }
          this.#money.record({ ...draft, nodeId: vertexId }, this.#cumulativeCostMicrocents);
          // Lifetime ACK only. The main money join owns its consume-once failure; this observation
          // cannot turn a refused write into persistence or consume the error before its caller.
          void this.#hostWork.enter(() => this.#money.waitForWrites());
        },
        join: () => scope.enter(() => this.#money.join()),
      },
      updateCost: (event) => {
        scope.assertActive();
        this.#nodeEmit({ ...event, nodeId: vertexId }, false);
      },
      ...(port === undefined
        ? {}
        : {
            effects: {
              settle: (...args: Parameters<EffectDispatchPort['settle']>) =>
                scope.enter(() => port.settle(...args)),
              discard: (...args: Parameters<EffectDispatchPort['discard']>) =>
                scope.enter(() => port.discard(...args)),
            },
          }),
      continueReceipt: <T>(operation: (receipt: NodeReceiptContext) => Promise<T>): Promise<T> =>
        scope.continue((child) =>
          this.#effectHealth.invocation(() =>
            operation(this.#receiptContext(child, vertexId, dispatchId, port, issued)),
          ),
        ),
    } satisfies NodeReceiptContext);
  }

  /** A retry is either safely continued, durably held on its recorded basis, or refused. */
  #retryAdmission(
    vertex: PlanVertex,
    nextAttemptNumber: number,
  ): { kind: 'continue' } | { kind: 'held' } | { kind: 'failed'; error: NodeFailure } {
    const refusal = this.#dispatchRefusal(vertex);
    const deadlineFailure = this.#v2DeadlineFailure(vertex);
    if (deadlineFailure !== undefined) return { kind: 'failed', error: deadlineFailure };
    if (
      activeTextProfile(this.#catalogAdmissionVersion) &&
      vertex.config.kind === 'agent' &&
      (this.#dispatchAdmissionBlocked !== undefined || refusal !== undefined)
    ) {
      const holdReason = this.#dispatchAdmissionBlocked?.reason ?? refusal;
      if (
        holdReason !== undefined &&
        this.#holdRetryDispatch(vertex, nextAttemptNumber, holdReason)
      )
        return { kind: 'held' };
      return { kind: 'failed', error: this.#failEnteredDispatchAdmission(vertex.id) };
    }
    return { kind: 'continue' };
  }

  /**
   * Run a vertex's attempts against its above-chain node-retry budget (1.S, ADR-0040). The vertex stays
   * `running` across the whole loop — including the backoff sleep — so it never frees its slot or lets the
   * run go idle mid-retry. Attempt 1's `node:started` was emitted by `#step`; this loop emits `node:started`
   * for each re-dispatch. A retryable failure within budget (and admitted by `retry_on`) emits a
   * non-terminal `node:retrying`, sleeps the backoff (abort-aware — cancel wins), and re-runs; any other
   * outcome (or an exhausted budget, or a fatal/`retry_on`-excluded failure) settles via `#onOutcome`.
   *
   * Trade-off: a node waiting out its backoff keeps occupying a `max_parallel` slot (it stays `running`), so
   * under a tight cap a long `backoff_ms` can serialize otherwise-ready sibling branches (ADR-0040 A.3 — keep
   * `backoff_ms` modest under a tight cap). Freeing the slot mid-backoff would re-introduce the idle race.
   */
  async #dispatchLoop(
    vertex: PlanVertex,
    firstAttempt: number,
    preparation?: BudgetDispatchPreparation,
  ): Promise<void> {
    const retry = this.#retryConfig(vertex);
    let attempt = firstAttempt;
    // The node holds its slot from the FIRST attempt's node:started; the terminal durationMs measures the
    // whole node (all attempts + backoffs), not just the final attempt — consistent with that first start.
    const startedAtMs = activeTextProfile(this.#catalogAdmissionVersion)
      ? (this.#nodeDeadlineStartMs.get(vertex.id) ?? this.#elapsedMs())
      : this.#elapsedMs();
    for (;;) {
      this.#lastAttemptByVertex.set(vertex.id, attempt);
      const firstPreparation = preparation;
      preparation = undefined;
      const outcome = await this.#runAttempt(vertex, attempt, firstPreparation);
      // ADR-0074 §2's other barrier: "the enclosing turn completion waits for the commitment's durability
      // acknowledgement." A commitment made inside this attempt must be durable before the node reaches ANY
      // boundary — its terminal, or a `node:retrying` that will dispatch again. The governor's own barrier covers
      // the next pre-egress check; this covers the node boundary, which a crash could otherwise land inside with
      // a possibly-billed call recorded nowhere. Awaited (not fire-and-forget) so a failed write fails the node
      // loudly; the conservative amount keeps consuming capacity either way.
      await this.#joinMoneyDurability(vertex.id);
      const blocked = this.#dispatchAdmissionBlocked?.nodes.get(vertex.id);
      if (blocked?.startedSequenceNumber !== undefined) {
        const state = this.#states.get(vertex.id);
        if (
          state?.status === 'running' &&
          !this.#failure &&
          !this.#abort.signal.aborted &&
          this.#privateEntries.get(vertex.id)?.unsent === true &&
          !this.#v2DeadlineFailure(vertex)
        ) {
          this.#activeDispatchByVertex.delete(vertex.id);
          state.status = 'pending';
          this.#schedule();
          return;
        }
        await this.#onOutcome(
          vertex,
          { kind: 'failed', error: this.#failEnteredDispatchAdmission(vertex.id) },
          startedAtMs,
          attempt,
        );
        return;
      }
      const willRetry =
        outcome.kind === 'failed' &&
        !this.#settled &&
        !this.#cancelling &&
        // …and the run is not already failing/aborting. A sibling node's failure sets `#failure` and aborts
        // the signal WITHOUT setting `#cancelling`; without these two guards a doomed node would emit a
        // non-terminal `node:retrying` it never honours (the backoff then short-circuits to `node:failed`).
        this.#failure === undefined &&
        !this.#abort.signal.aborted &&
        this.#shouldRetry(retry, outcome.error, attempt);
      if (!willRetry || outcome.kind !== 'failed') {
        await this.#onOutcome(vertex, outcome, startedAtMs, attempt);
        return;
      }
      // **The cap is checked BEFORE the promise and before the wait.** A run with no dispatch headroom cannot
      // honour a retry, so it must not announce one or sleep for one: `node:retrying` is a promise to the
      // consumer that another attempt is coming, and `backoff_ms` is schema-unbounded up to the 24 h clamp —
      // so checking afterwards meant a run could wait a full day to be refused, having told every surface it
      // was about to try again. Routed through `#onOutcome` so it takes the same settled-status guard and the
      // same terminal path every other outcome takes.
      if (this.#dispatchHeadroom() === 0) {
        await this.#onOutcome(
          vertex,
          {
            kind: 'failed',
            ...(outcome.evidence ? { evidence: outcome.evidence } : {}),
            error: {
              code: 'turn_limit',
              message: `the run has no remaining capacity within its limit of ${ADMISSION_CEILINGS.nodeDispatchesPerRun} node dispatches`,
              retryable: false,
            },
          },
          startedAtMs,
          attempt,
        );
        return;
      }
      this.#dispatchReservations.add(vertex.id);
      try {
        const delayMs = this.#backoffMs(retry, attempt);
        await this.#emitDurable({
          type: 'node:retrying',
          ...(outcome.evidence ? { evidence: outcome.evidence } : {}),
          runId: this.runId,
          nodeId: vertex.id,
          attemptNumber: attempt,
          error: {
            code: outcome.error.code,
            message: outcome.error.message,
            retryable: outcome.error.retryable,
          },
          delayMs,
        });
        const sleptFully = await this.#abortableSleep(delayMs);
        if (this.#settled) {
          return; // the run settled (e.g. a sibling failure/cancel) while we waited — drop this re-dispatch
        }
        if (this.#cancelling || this.#abort.signal.aborted || !sleptFully) {
          // Cancellation/sibling abort can interrupt sleep or arrive on the tick it finishes. In either
          // case, do not re-dispatch; settle this node's last failure. #settleFailed
          // honours precedence: it won't overwrite an already-set #failure (a sibling's root cause) nor set one
          // while cancelling — so the run closes as the sibling's run:failed, or run:cancelled, accordingly.
          await this.#onOutcome(vertex, outcome, startedAtMs, attempt);
          return;
        }
        const admission = this.#retryAdmission(vertex, attempt + 1);
        if (admission.kind === 'held') return;
        if (admission.kind === 'failed') {
          await this.#onOutcome(
            vertex,
            { kind: 'failed', error: admission.error },
            startedAtMs,
            attempt,
          );
          return;
        }
      } finally {
        this.#dispatchReservations.delete(vertex.id);
      }
      attempt += 1;
      // Capture the entered retry before its append can yield to grace abandonment.
      this.#lastAttemptByVertex.set(vertex.id, attempt);
      // The retry loop's own dispatch, counted by the same rule as a fresh one (ADR-0086 §4): one
      // `node:started`, one dispatch. The headroom was checked above, before anything was promised.
      this.#nodeDispatches += 1;
      // The failed attempt's trace belonged to its `node:retrying`, which carries none; this one starts clean.
      this.#toolActivity.reset(vertex.id);
      await this.#emitDurable({
        type: 'node:started',
        runId: this.runId,
        nodeId: vertex.id,
        nodeType: vertex.type,
        attemptNumber: attempt,
      });
      // A retry's durable start has the same suspension window as the first start. Recheck before
      // entering a fresh executor; an already-entered start still requires its matching terminal.
      if (this.#noNewDispatch || this.#settled) return;
      if (this.#abort.signal.aborted) {
        await this.#settleFailedOrBackstop(
          vertex,
          {
            code: 'cancelled',
            message: 'node execution was cancelled before dispatch',
            retryable: false,
          },
          attempt,
        );
        return;
      }
    }
  }

  /**
   * Build the pre-egress hook for this run, when a budget is configured. The hook is stateful:
   * it sees the run's current cumulative cost and may emit a re-armable `budget:warning` or throw
   * `BudgetExceededError` / `BudgetPauseError` for `fail` / `pause_for_approval`.
   */
  #makePreEgressHook(
    dispatchId: number,
    vertex: PlanVertex,
    attemptNumber: number,
  ): import('./agent-turn.js').PreEgressHook | undefined {
    if (this.#budgetGovernor === undefined) {
      return undefined;
    }
    const lane = this.#lane;
    if (lane) {
      const allowance = this.#treeAllowances.get(dispatchId);
      return (info) =>
        lane.admit(info, {
          ...(this.#composition ? { checkedAuthority: this.#composition.current } : {}),
          signal: this.#abort.signal,
          current: () => {
            if (!this.#isLive(vertex.id, dispatchId) || this.#v2DeadlineFailure(vertex))
              return false;
            // The parent slot may have been occupied since the last check.
            // Keep the same attempt until its unsent receipt is durable.
            const refusal =
              this.#dispatchAdmissionBlocked?.reason ?? this.#dispatchRefusal(vertex, info);
            if (!refusal) return true;
            this.#refuseBeforeSend(vertex, attemptNumber, refusal);
            return false;
          },
          ...(allowance ? { allowance } : {}),
        });
    }
    const governor = this.#budgetGovernor;
    // Pass the media-unit estimate (1.AF/D17) so the governor folds a per-modality media addend into the
    // projection; `outputModalities` rides the hook info for request-lowering/observability but the cost
    // calc needs only the units.
    const token = this.#dispatchAllowances.get(dispatchId);
    return (info) => governor.checkPreEgress(info, token);
  }

  /** Refuse fresh attempt factories after synchronous host/method acquisition reentrancy. */
  #stoppedAttemptOutcome(vertexId: string, dispatchId: number): NodeOutcome | undefined {
    if (this.#isLive(vertexId, dispatchId) && !this.#abort.signal.aborted) return undefined;
    return {
      kind: 'failed',
      error: {
        code: 'cancelled',
        message: 'node execution was cancelled before dispatch',
        retryable: false,
      },
    };
  }

  /** Run one attempt of a vertex; returns its outcome (an uncaught handler throw → a single `internal`). */
  async #runAttempt(
    vertex: PlanVertex,
    attemptNumber: number,
    preparation: BudgetDispatchPreparation | undefined,
  ): Promise<NodeOutcome> {
    // **CAPTURED, not re-read — ADR-0085 §5.** A first version had both fence points call
    // `#dispatchIdForVertex.get(vertex.id)` at write time, which compares a value against itself: `#dispatch`
    // writes the same id into both maps, so while any dispatch of the vertex is active the two sides are
    // equal by construction and the predicate degenerates to `!#settled && has(vertex)` — precisely the
    // "second boolean latch" §5 rejects, because it cannot tell dispatch N from N+1 and the budget-approved
    // re-dispatch produces exactly that. Measured: a stale `cost:updated` of 999 999 from dispatch N was
    // DELIVERED while N+1 was in flight. `#fenceEffects` had it right; these two did not.
    const dispatchId = this.#dispatchIdForVertex.get(vertex.id) ?? -1;
    try {
      // Every attempt retains governance. The captured token identifies this dispatch across retries.
      const preEgress = this.#makePreEgressHook(dispatchId, vertex, attemptNumber);
      const raw = this.#hostWork.invoke((scope) => {
        const stoppedBeforeAcquisition = this.#stoppedAttemptOutcome(vertex.id, dispatchId);
        if (stoppedBeforeAcquisition !== undefined)
          return Promise.resolve(stoppedBeforeAcquisition);
        const receiver = preparation ?? this.#executor;
        const execute = receiver.execute;
        const stoppedAfterAcquisition = this.#stoppedAttemptOutcome(vertex.id, dispatchId);
        if (stoppedAfterAcquisition !== undefined) return Promise.resolve(stoppedAfterAcquisition);
        const correlation: EffectCorrelation = {
          kind: 'run',
          runId: this.runId,
          nodeId: vertex.id,
          attempt: attemptNumber,
        };
        const rawEffects = this.#effectJournal?.(correlation);
        const effects =
          rawEffects === undefined ? undefined : this.#effectHealth.bind(rawEffects, correlation);
        const receipts = this.#receiptContext(scope, vertex.id, dispatchId, effects);
        let candidate:
          | Pick<
              import('./agent-turn.js').PreEgressInfo,
              'provider' | 'model' | 'route' | 'endpoint'
            >
          | undefined;
        const ctx: NodeExecContext = {
          ...(vertex.type === 'subworkflow' &&
          this.#ownership === 'held' &&
          this.#lane &&
          this.#fence
            ? { parentLane: this.#lane, parentFence: Object.freeze({ ...this.#fence }) }
            : {}),
          ...(this.#childWaits.delete(vertex.id) ? { rejoinChild: true } : {}),
          continueReceipt: receipts.continueReceipt,
          scopedSpendOwner: {
            kind: 'run',
            id: this.runId,
            runNodeId: vertex.id,
            runStartedAt: this.#startEpochMs,
            ...(this.#inlineSessionUsdMaximum === undefined
              ? {}
              : { sessionUsdMaximum: this.#inlineSessionUsdMaximum }),
            ...(this.#inlineSessionId === undefined
              ? {}
              : { inlineSessionId: this.#inlineSessionId }),
            ...(this.#plan.budget?.strict_cost_cap === true ||
            (this.#plan.budget?.max_cost_microcents ?? 0) > 0
              ? { requiresVerifiedPricing: true }
              : {}),
            ...(this.#plan.budget?.credit_caps === undefined
              ? {}
              : { creditCaps: this.#plan.budget.credit_caps }),
          },
          vertex,
          runOutputs: this.#completedOutputs(),
          inputs: this.#inputs,
          ctx: this.#contextProjection(),
          secretInputNames: this.#secretInputNames,
          toolPolicy: this.#workflow.workflow.tools ?? {},
          emit: (event) => {
            if (event.type === 'cost:updated') scope.assertActive();
            // **Fence point 2 (ADR-0085 §5): the cost DELIVERY, not the fold.** A straggler from an abandoned
            // dispatch must not push a `cost:updated` at subscribers after the terminal has already reported
            // the run total.
            //
            // **But the fold must still happen, and getting that wrong lost real money.** The counter is what
            // `TurnMoneyPort.record` stamps as `cumulativeCostMicrocents`, and
            // `refineCostAttemptSettled` rejects a row whose cumulative is below its own `costMicrocents`.
            // Refusing the fold left the counter behind, so a genuinely billed attempt produced
            // `cumulative 0 < cost 77` — rejected at the producer gate, which runs in `#bus.next` OUTSIDE
            // `#emitDurable`'s try, so it threw in the one place the design assumes it cannot and the durable
            // ledger row was lost entirely. ADR-0045 §5's local-only-cancel position and §5's own money table
            // both say a charge already incurred is recorded either way; the fold is how that stays true.
            const live = this.#isLive(vertex.id, dispatchId);
            if (!live && event.type !== 'cost:updated') {
              return;
            }
            this.#nodeEmit(event, live);
          },
          // **ADR-0036's producer-await, handed to the executor (`CR-30`).** The run's own consumer ceiling,
          // so an executor that streams thousands of token deltas between node boundaries throttles instead
          // of growing the buffer. `#step` still awaits it once per node — that call bounds the run loop
          // itself; this one bounds a single node's stream, which is the unbounded case.
          whenReady: () => this.handle.whenConsumersReady(),
          // The engine's own elapsed clock, so a tool dispatch is measured on the clock its events are stamped by.
          elapsedMs: () => this.#elapsedMs(),
          // The node's trace takes a call from the moment it STARTS, not from its `agent:tool_call` event (which comes only
          // after the dispatch returns), so a call in flight when the node is cut by its deadline or abandoned after its
          // grace window is on the terminal as an unpaired entry. The same fence as `emit`: a call announced by a
          // dispatch that no longer owns the node is ignored, so a straggler cannot reopen a trace the terminal took.
          onToolStart: (toolId) => {
            if (this.#isLive(vertex.id, dispatchId))
              this.#toolActivity.recordCall(vertex.id, toolId);
          },
          signal: this.#abort.signal,
          attemptNumber,
          maxTokensEstimate: this.#maxTokensEstimate,
          ...(preEgress === undefined && !activeTextProfile(this.#catalogAdmissionVersion)
            ? {}
            : {
                preEgress: (info: import('./agent-turn.js').PreEgressInfo) => {
                  scope.assertActive();
                  if (!this.#isLive(vertex.id, dispatchId))
                    throw new EngineStateError(
                      'run_already_terminal',
                      'the run stopped waiting on this dispatch; no new admission is allowed',
                      { runId: this.runId },
                    );
                  if (activeTextProfile(this.#catalogAdmissionVersion)) {
                    candidate = {
                      provider: info.provider,
                      model: info.model,
                      endpoint: info.endpoint,
                      route: info.route,
                    };
                    const refusal =
                      this.#dispatchAdmissionBlocked?.reason ??
                      this.#dispatchRefusal(vertex, candidate);
                    if (refusal) {
                      this.#refuseBeforeSend(vertex, attemptNumber, refusal);
                      throw new EngineStateError(
                        'invalid_decision',
                        'dispatch admission is unavailable at the provider-request boundary',
                        { runId: this.runId },
                      );
                    }
                    if (!this.#isLive(vertex.id, dispatchId) || this.#abort.signal.aborted)
                      throw new EngineStateError(
                        'run_already_terminal',
                        'the run stopped waiting on this dispatch',
                        { runId: this.runId },
                      );
                    if (this.#v2DeadlineFailure(vertex) !== undefined)
                      throw new EngineStateError(
                        'invalid_decision',
                        'the admitted dispatch deadline elapsed',
                        { runId: this.runId },
                      );
                  }
                  return preEgress?.(info);
                },
              }),
          ...(activeTextProfile(this.#catalogAdmissionVersion) && vertex.config.kind === 'agent'
            ? {
                admitProviderRequest: (provider: string, model: string) => {
                  scope.assertActive();
                  if (!this.#isLive(vertex.id, dispatchId) || this.#abort.signal.aborted)
                    return false;
                  const refusal =
                    this.#dispatchAdmissionBlocked?.reason ??
                    (candidate?.provider === provider && candidate.model === model
                      ? this.#dispatchRefusal(vertex, candidate)
                      : 'route_changed');
                  if (
                    this.#v2DeadlineFailure(vertex) ||
                    (this.#lane && !this.#lane.current(this.#composition?.current)) ||
                    !this.#isLive(vertex.id, dispatchId) ||
                    this.#abort.signal.aborted
                  )
                    return false;
                  if (refusal) {
                    this.#refuseBeforeSend(vertex, attemptNumber, refusal);
                    return false;
                  }
                  return true;
                },
              }
            : {}),
          money: receipts.money,
          // The durable effect journal (ADR-0080), with the RUN correlation closed over. Only the run loop
          // knows the `runId` and the node-retry attempt — exactly the reasoning that puts the ledger here.
          // Absent when no host wired a journal, in which case the dispatch gets `unwiredEffectJournal()` and
          // an effect is REFUSED rather than silently unrecorded.
          ...(effects === undefined
            ? {}
            : { effects: this.#fenceEffects(effects, vertex.id, scope) }),
        };
        // Context factories may synchronously cancel too. Preserve method/receiver and exact raw Promise.
        const stoppedBeforeExecute = this.#stoppedAttemptOutcome(vertex.id, dispatchId);
        if (stoppedBeforeExecute !== undefined) return Promise.resolve(stoppedBeforeExecute);
        if (activeTextProfile(this.#catalogAdmissionVersion) && vertex.config.kind === 'agent') {
          const refusal = this.#dispatchAdmissionBlocked?.reason ?? this.#dispatchRefusal(vertex);
          if (refusal)
            return Promise.resolve<NodeOutcome>({
              kind: 'failed',
              error: this.#refuseBeforeSend(vertex, attemptNumber, refusal),
            });
        }
        if (this.#composition && vertex.config.kind === 'subworkflow') {
          let current = false;
          try {
            current =
              isBoundComposition(this.#composition, this.runId, this.#workflow) &&
              this.#lane?.current(this.#composition.current) === true;
          } catch {
            // A join cannot borrow an unreadable owner's authority.
          }
          if (!current)
            return Promise.resolve<NodeOutcome>({
              kind: 'failed',
              error: {
                code: 'validation',
                message: 'The workflow tree changed before child dispatch.',
                retryable: false,
              },
            });
        }
        const stoppedAfterAdmission = this.#stoppedAttemptOutcome(vertex.id, dispatchId);
        if (stoppedAfterAdmission !== undefined) return Promise.resolve(stoppedAfterAdmission);
        const deadlineFailure = this.#v2DeadlineFailure(vertex);
        if (deadlineFailure !== undefined)
          return Promise.resolve<NodeOutcome>({ kind: 'failed', error: deadlineFailure });
        return this.#effectHealth.invocation(
          () => Reflect.apply(execute, receiver, [ctx]),
          (outcome) => this.#effectHealth.observeOutcome(outcome),
        );
      });
      // PIN the produced output ONCE, here, before anything reads it (`CR-54`,
      // [ADR-0043](../../../../docs/decisions/0043-media-egress-failover-rematerialization-ssrf.md) §3).
      //
      // A url is not a value; it is a promise about a value the world is free to break — the same URL can
      // return different bytes, a different redirect, or a different DNS answer on the next fetch. Gemini's
      // video generation is the live producer: `pollMediaJob` returns `{ kind: 'url' }`.
      //
      // **The dispatch boundary is the only place one pin serves every reader.** Pinning inside the settle
      // instead (the first version) left `save_to` to de-inline the RAW outcome on its own — so a drifting
      // url was fetched twice, the file written to the user's disk came from fetch #1 and the handle in the
      // durable record from fetch #2, and the run reported `run:completed` over two different objects. That
      // is the very defect `CR-54` exists to close, landing on the one path with a user-visible deliverable.
      // One pin here means `save_to`, the run scope, the durable event, every later reader and a resume all
      // see one handle for one fetch.
      //
      // It is also the only place the pin can await safely: a throw is classified by this method's own
      // catch, and the settle path stays synchronous from its size checks through its status write.
      const outcome = await raw;
      // Terminal publication retires new host work; only already entered pins/receipts remain joined.
      if (!this.#isLive(vertex.id, dispatchId))
        return { kind: 'failed', error: this.#saveToAbandoned() };
      return await this.#hostWork.invoke(async () => {
        const produced = await this.#pinMediaOutput(outcome, vertex.id);
        return this.#applySaveTo(vertex, produced, dispatchId);
      });
    } catch (error) {
      this.#effectHealth.observeFailure(error);
      // A money-durability failure is NOT an anonymous handler throw. Barriers B1 and B2 (ADR-0077) both sit
      // INSIDE the turn, and `throwMappedChainError` has two arms whose only job is to keep the class and its
      // owning `nodeId` intact on the way out — under a `fan_out` the broken write may be a sibling's, and
      // the message that names the remedy differs between the estimate and realized halves. Then
      // `turnOutcomeForError` re-throws anything it cannot classify and the generic arm below reported `the
      // node handler threw an unexpected error`: preserved for exactly one frame, then discarded. B3 two
      // lines later cannot repair it either — `join()` surfaces a retained failure exactly ONCE, and the
      // in-turn barrier already consumed it.
      //
      // **When this arm is actually reached, stated because measuring it corrected a claim.** On the ordinary
      // path it is NOT: `#emitDurable` absorbs the store fault, sets `#failure` and aborts, so the turn ends
      // at `throwIfAborted` and the node classifies as cancelled before any barrier throws. It is reached
      // where the abort does not fire — `#emitDurable` skips it when `#failure` is already set by a sibling —
      // which is precisely ADR-0077's stated required regression, still unbuilt. The arm is here because the
      // flattening is wrong whenever it does happen, not because a test drives it today.
      if (isLedgerDurabilityError(error) || error instanceof CommitmentDurabilityError) {
        this.#failMoneyDurability(error, vertex.id);
        return {
          kind: 'failed',
          error: {
            code: 'internal',
            message: this.#failure?.error.message ?? 'a money write could not be made durable',
            retryable: false,
          },
        };
      }
      // A media-pin failure carries its own classification and a message that names WHICH of the three
      // things went wrong — a refused/oversized url, a transient network fault, or a cancel. Left to the
      // catch-all below it became `internal` / "the node handler threw an unexpected error", which is the
      // wrong shape twice over: a provider CDN hiccup is not an engine defect, and a transient failure
      // reported as non-retryable never gets the retry it deserves.
      const pinFailure = NodeMediaPinError.failureOf(error, vertex.id);
      if (pinFailure !== undefined) {
        return { kind: 'failed', error: pinFailure };
      }
      // The catch-all: any uncaught throw from a node handler maps to a single internal failure
      // (a tool handler classifies its own failures as tool_failed; a sandbox throw as sandbox_error).
      return {
        kind: 'failed',
        error: {
          code: 'internal',
          message: 'the node handler threw an unexpected error',
          retryable: false,
        },
      };
    }
  }

  /** The above-chain retry budget for a vertex (ADR-0040): `node.retry`, defaulting an agent's `agent.retry`;
   *  `condition`/`transform`/`fan_in` carry their own; other types have none. */
  #retryConfig(vertex: PlanVertex): Retry | undefined {
    const config = vertex.config;
    switch (config.kind) {
      case 'agent':
        return config.node.retry ?? config.resolvedAgent?.retry;
      case 'condition':
      case 'transform':
      case 'fan_in':
        return config.node.retry;
      default:
        return undefined;
    }
  }

  /** Whether to re-dispatch after a failed attempt: a budget exists, the failure is retryable, attempts
   *  remain (`attempt < max`, where `max` is total attempts incl. the first), and `retry_on` admits the code. */
  #shouldRetry(retry: Retry | undefined, error: NodeFailure, attempt: number): boolean {
    if (retry === undefined || !error.retryable || attempt >= retry.max) {
      return false;
    }
    // `retry_on` narrows which codes consume the budget; absent ⇒ the canonical retryable set. Gating the
    // absent case on RETRYABLE_ERROR_CODES too is defence-in-depth: the engine never re-dispatches a
    // non-transient code even if a future executor mis-sets `retryable: true` on, say, an `internal` failure.
    // Widen to `readonly string[]` (a safe widening, no cast) so `.includes` accepts the wider ErrorCode.
    const allowed: readonly string[] = retry.retry_on ?? RETRYABLE_ERROR_CODES;
    return allowed.includes(error.code);
  }

  /** The backoff delay before the retry after `attempt` (1-based retry index = `attempt`): `linear` ⇒
   *  `base * attempt`; `exponential` ⇒ `base * 2^(attempt-1)`. No jitter (deterministic replay). Capped at
   *  {@link MAX_NODE_RETRY_BACKOFF_MS} so a large (schema-valid) `max` can never overflow `delayMs` past the
   *  event schema's integer range (which would throw at stamp time) or arm an absurd one-shot timer. */
  #backoffMs(retry: Retry | undefined, attempt: number): number {
    const base = retry?.backoff_ms ?? DEFAULT_NODE_RETRY_BACKOFF_MS;
    const raw = retry?.backoff === 'exponential' ? base * 2 ** (attempt - 1) : base * attempt;
    return Math.min(raw, MAX_NODE_RETRY_BACKOFF_MS);
  }

  /** Sleep `ms` via the injected one-shot timer; resolves `true` if it elapsed, `false` if the run's
   *  `AbortSignal` fired first (cancel disarms the pending retry — ADR-0040 A.5). */
  #abortableSleep(ms: number): Promise<boolean> {
    if (this.#abort.signal.aborted) {
      return Promise.resolve(false);
    }
    return new Promise<boolean>((resolve) => {
      const cleanup = (): void => {
        this.#abort.signal.removeEventListener('abort', onAbort);
      };
      const onAbort = (): void => {
        disarm();
        cleanup();
        resolve(false);
      };
      const disarm = this.#armHostTimer(ms, () => {
        cleanup();
        resolve(true);
      });
      this.#abort.signal.addEventListener('abort', onAbort);
    });
  }

  async #onOutcome(
    vertex: PlanVertex,
    outcome: NodeOutcome,
    startedAtMs: number,
    attemptNumber = 1,
  ): Promise<void> {
    if (this.#settled) {
      return; // terminal already emitted — ignore a late settle (e.g. an aborted straggler)
    }
    // **Fence point 1 (ADR-0085 §5), and the predicate is the vertex's own STATUS, not the dispatch token.**
    // `#settled` alone does not cover the window this item created: a node whose `timeout_ms` tripped is
    // settled `failed` by `#onNodeDeadline` while `#dispatchLoop` keeps running beside a live sibling, so
    // its eventual outcome reaches here on a run that has NOT settled and would overwrite the timeout with a
    // `completed` — a node reporting success for work the engine already told the user had timed out.
    //
    // **The dispatch token is the wrong test here, and it is not merely wrong — it is unavailable.** An
    // earlier version of this comment blamed `#dispatch`'s `finally` releasing the slot on a park; that
    // stopped being true when the release was narrowed to a node TERMINAL (see `#dispatch`). Three reasons
    // survive, and none of them is about slot release:
    //
    //   1. `#onOutcome` is re-entered OUT OF BAND from three sites that hold no dispatch id at all —
    //      `#onNodeDeadline`, `#settleMediaJobDone`, and the media-job failure path. There is no token to
    //      compare, so the predicate could not even be written there.
    //   2. A cross-process resume rehydrates a parked media job (`#restoreParkedMediaJob`) into a NEW
    //      `RunExecution` whose `#activeDispatchByVertex` never held that vertex — `#dispatch` is the only
    //      writer. A token check would refuse every resumed job's completion.
    //   3. After `#onGraceElapsed` clears the map, an abandoned node's `cancelled` outcome must still land
    //      here: ADR-0085 §4 requires the node terminal, and §8.16 records what refusing it costs.
    //
    // The honest predicate is that a vertex which already reached a TERMINAL node status has had its
    // outcome; `paused` and `running` have not.
    const settledStatus = this.#states.get(vertex.id)?.status;
    if (
      settledStatus === 'completed' ||
      settledStatus === 'failed' ||
      settledStatus === 'skipped'
    ) {
      return;
    }
    try {
      switch (outcome.kind) {
        case 'completed':
        case 'branch':
          await this.#settleCompleted(vertex, outcome, startedAtMs, attemptNumber);
          break;
        case 'failed':
          await this.#settleFailed(vertex, outcome.error, attemptNumber, outcome.evidence);
          break;
        case 'waiting_child': {
          const state = this.#states.get(vertex.id);
          if (!this.#composition || !state || vertex.type !== 'subworkflow')
            throw new Error('Missing child wait');
          state.status = 'paused';
          this.#parkedChildren.set(vertex.id, outcome.runId);
          break;
        }
        case 'paused':
          if (
            vertex.config.kind === 'agent' &&
            vertex.config.node.require_answer &&
            outcome.gate.isBudgetGate !== true
          ) {
            await this.#settleFailed(
              vertex,
              {
                code: 'validation',
                message: 'A human decision cannot replace a required agent answer.',
                retryable: false,
              },
              attemptNumber,
            );
            break;
          }
          await this.#settlePaused(vertex, outcome.gate);
          break;
        case 'media_job':
          await this.#settleMediaJobParked(vertex, outcome.job);
          break;
      }
    } catch {
      // Backstop while settling a node: a bus/Zod stamp failure on a malformed event, OR — by design — a
      // media de-inline failure re-thrown by #emitDurable for a NON-terminal media-bearing node output (an
      // un-re-hosted url, a non-canonical byte carrier, a missing/erroring MediaStore). Both map to a single
      // run:failed here. (A durable PERSIST rejection still never reaches here: #emitDurable absorbs persist
      // faults and self-schedules; only the de-inline transform re-throws, and only for non-terminal events.)
      this.#failNodeInternal(vertex.id, 'the engine failed while settling a node');
    }
    if (outcome.kind !== 'media_job') this.#statusReaders.delete(vertex.id);
    this.#schedule();
  }

  /** A `completed` / `branch` outcome: record output (+ selected branches), tally tokens, emit. */
  async #settleCompleted(
    vertex: PlanVertex,
    outcome: Extract<NodeOutcome, { kind: 'completed' | 'branch' }>,
    startedAtMs: number,
    attemptNumber = 1,
  ): Promise<void> {
    // Update status SYNCHRONOUSLY before emitting, so `#countRunning` is consistent the instant this
    // vertex settles — a concurrent step never sees it as still running.
    // **`CR-32`'s bounds, checked BEFORE the output is retained or emitted.** Retaining first would put the
    // oversized value in `#states` for the rest of the run — the memory this bound exists to refuse — and
    // emitting first would hand it to the store. A breach fails the NODE, which is what makes it safe: the
    // failure is itself a terminal, so a size rule can never leave a run unable to end.
    //
    // Rejection rather than truncation, unlike the tool-result bound: half a node's output silently flowing
    // into the next node's template is a wrong answer that looks like a right one.
    const measured = measureNodeOutput(vertex.id, outcome.output);
    const stateBreach =
      measured.breach === undefined
        ? measureWorkflowState(this.#workflowStateBytes + measured.bytes)
        : undefined;
    const breach = measured.breach ?? stateBreach;
    if (breach !== undefined) {
      await this.#settleFailed(
        vertex,
        { code: 'validation', message: describeBreach(breach), retryable: false },
        attemptNumber,
        outcome.kind === 'completed' && outcome.evidence
          ? { ...outcome.evidence, stage: 'settlement' }
          : undefined,
      );
      return;
    }
    if (vertex.config.kind === 'agent' && vertex.config.node.require_answer) {
      const evidence = outcome.kind === 'completed' ? outcome.evidence : undefined;
      const schema = vertex.config.node.output_schema ?? vertex.config.resolvedAgent?.output_schema;
      const reason = answerFailure(
        evidence,
        outcome.output,
        schema,
        vertex.config.node.require_read?.tool,
      );
      if (reason) {
        await this.#settleFailed(
          vertex,
          {
            code:
              evidence?.send === 'received' && evidence.stopReason === 'content_filter'
                ? 'content_filter'
                : 'validation',
            message: reason + ' Inspect this attempt before starting another run.',
            retryable: false,
          },
          attemptNumber,
          evidence ? { ...evidence, stage: 'validation' } : undefined,
        );
        return;
      }
    }
    this.#workflowStateBytes += measured.bytes;

    // `outcome.output` arrives ALREADY PINNED — `#pinMediaOutput` ran at the dispatch boundary, before
    // `save_to` and before this method (`CR-54`). Nothing here awaits, which is what keeps the status write
    // below on the same tick as the checks above: an `await` between them left the vertex `running` for the
    // length of a network fetch, and both the node-deadline guard and `#onOutcome`'s re-entrancy guard read
    // that status — so a deadline firing mid-pin produced `node:failed` AND `node:completed` for one node,
    // reopening exactly the window ADR-0085 §5 closed.
    const state = this.#states.get(vertex.id);
    if (state !== undefined) {
      state.status = 'completed';
      state.output = outcome.output;
      if (outcome.kind === 'branch') {
        state.selectedTargets = new Set(outcome.selected);
      }
    }
    const tokens: TokensUsed = outcome.tokensUsed ?? { input: 0, output: 0 };
    this.#totalInputTokens += tokens.input;
    this.#totalOutputTokens += tokens.output;
    await this.#emitDurable({
      type: 'node:completed',
      ...(outcome.kind === 'completed' && outcome.evidence ? { evidence: outcome.evidence } : {}),
      runId: this.runId,
      nodeId: vertex.id,
      // The same pinned value the run scope holds — see the note above.
      output: outcome.output,
      tokensUsed: tokens,
      durationMs: Math.max(0, this.#elapsedMs() - startedAtMs),
      // Snapshot the run-wide cost running total onto the durable boundary so cross-process resume can
      // restore it (1.R) — cost:updated is streamed, not persisted. By here #cumulativeCostMicrocents
      // already includes this node's cost (its cost:updated fired during execution, before this boundary).
      cumulativeCostMicrocents: this.#cumulativeCostMicrocents,
      // A condition's branch selection — persisted so resume can restore `selectedTargets` (1.R).
      ...(outcome.kind === 'branch' ? { selected: [...outcome.selected] } : {}),
      // Which attempt produced the output, when a node-retry recovered (1.S) — absent ⇒ attempt 1.
      ...(attemptNumber > 1 ? { attemptNumber } : {}),
      // The content-free tool trace of this attempt (ADR-0140 §4) — ALWAYS written, `[]` for a node that made no tool
      // call, so absence on a log means only "written before this field existed".
      ...this.#takeToolActivity(vertex.id),
    });
  }

  /**
   * The node's `toolActivity` fields for its terminal event, taking (and so clearing) the attempt's trace.
   * ALWAYS yields `toolActivity` (an empty array when the node made no tool call) and `toolActivityTruncated` only
   * when it is above 0, so that ABSENCE of the field means only "a log from before it existed" and `[]` means "no
   * tool calls" — a reader never has to guess which.
   */
  #takeToolActivity(nodeId: string): ToolActivitySnapshot {
    return this.#toolActivity.take(nodeId);
  }

  /** Host diagnostics cannot strand scheduler reevaluation when ID/clock/timer publication faults. */
  async #settleFailedOrBackstop(
    vertex: PlanVertex,
    error: NodeFailure,
    attemptNumber: number,
  ): Promise<void> {
    // A deadline/outcome may already own this node's terminal while its append is still pending.
    // Refusal/backstop callers must preserve that terminal just like #onOutcome does.
    const status = this.#states.get(vertex.id)?.status;
    if (status !== undefined && SETTLED.has(status)) {
      this.#schedule();
      return;
    }
    try {
      await this.#settleFailed(vertex, error, attemptNumber);
    } catch {
      this.#failNodeInternal(vertex.id, error.message);
    }
    this.#schedule();
  }

  /** A `failed` outcome (terminal — the node-retry budget is exhausted or the failure is fatal): record the
   *  root cause (cancel wins), then emit the single terminal `node:failed`. */
  async #settleFailed(
    vertex: PlanVertex,
    error: NodeFailure,
    attemptNumber = 1,
    evidence?: WorkflowAttemptEvidence,
  ): Promise<void> {
    const state = this.#states.get(vertex.id);
    if (state !== undefined) {
      state.status = 'failed';
    }
    // First failure is the root cause; cancel wins, so do not set #failure while cancelling.
    // In a status-only leg this is the terminal of one job. An unrelated
    // unresolved submission and any other accepted jobs remain protected.
    if (this.#failure === undefined && !this.#cancelling && !this.#recoveryJobs?.has(vertex.id)) {
      this.#failure = { nodeId: vertex.id, error };
      this.#abortRun(); // cooperatively cancel sibling branches
    }
    await this.#emitDurable({
      type: 'node:failed',
      ...(evidence ? { evidence } : {}),
      runId: this.runId,
      nodeId: vertex.id,
      // Stamp a secret-free correlation id at this single translation point (ADR-0036) so a surface
      // can quote it and it joins to the structured internal log.
      error: { ...error, correlationId: this.#host.ids.newId() },
      ...(attemptNumber > 1 ? { attemptNumber } : {}),
      // Snapshot the run-wide cost AT this node boundary onto the durable terminal (2.S/D-GC, ADR-0045 §5):
      // a billed-but-failed PAID media job folded its realized cost into the running total via cost:updated
      // (transient) — persisting it here keeps that fail-cost durable. Mirrors node:completed.
      cumulativeCostMicrocents: this.#cumulativeCostMicrocents,
      // The content-free tool trace of the attempt that ended in this terminal failure (ADR-0140 §4).
      ...this.#takeToolActivity(vertex.id),
    });
  }

  /** Keep all pause publications inside one aggregate handoff barrier. */
  async #settlePaused(vertex: PlanVertex, gate: GateRequest): Promise<void> {
    this.#publishingPauses += 1;
    try {
      await this.#publishPause(vertex, gate);
    } finally {
      this.#publishingPauses -= 1;
    }
  }

  async #publishPause(vertex: PlanVertex, gate: GateRequest): Promise<void> {
    const gateId = gate.gateId ?? this.#host.ids.newId();
    const isBudgetGate = gate.isBudgetGate === true;
    const effectiveAction =
      gate.timeoutMs === undefined ? undefined : (gate.timeoutAction ?? 'reject');
    const expiresAt =
      gate.expiresAt ??
      (gate.timeoutMs === undefined
        ? undefined
        : new Date(Date.parse(this.#host.clock.now()) + gate.timeoutMs).toISOString());
    const allowance = isBudgetGate
      ? BudgetAllowanceStateSchema.parse(
          gate.allowanceQuote === undefined
            ? { kind: 'legacy_no_allowance' }
            : { kind: 'frozen', quote: gate.allowanceQuote },
        )
      : undefined;
    const pending: PendingGate = {
      vertexId: vertex.id,
      isBudgetGate,
      acknowledged: !isBudgetGate,
      ...(allowance === undefined ? {} : { allowance }),
      ...(gate.timeoutMs === undefined ? {} : { timeoutMs: gate.timeoutMs }),
      ...(effectiveAction === undefined ? {} : { timeoutAction: effectiveAction }),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    };
    const state = this.#states.get(vertex.id);
    if (state !== undefined) state.status = 'paused';
    this.#pendingGates.set(gateId, pending);
    const deadline = this.#gateDeadline(pending);
    if (isBudgetGate) {
      const authorization = BudgetAuthorizationStateSchema.parse({
        state: 'paused',
        allowance,
        spentMicrocents: gate.spentMicrocents ?? this.#cumulativeCostMicrocents,
        limitMicrocents: gate.limitMicrocents ?? this.#plan.budget?.max_cost_microcents ?? 0,
        ...deadline,
      });
      if (
        !(await this.#emitBudgetAcknowledged({
          type: 'budget:authorization',
          runId: this.runId,
          nodeId: vertex.id,
          gateId,
          authorization,
        }))
      )
        return;
      pending.acknowledged = true;
    }
    if (gate.spentMicrocents !== undefined && gate.limitMicrocents !== undefined) {
      const companion = {
        type: 'budget:paused' as const,
        runId: this.runId,
        nodeId: vertex.id,
        gateId,
        spentMicrocents: gate.spentMicrocents,
        limitMicrocents: gate.limitMicrocents,
        ...(allowance?.kind === 'frozen' ? { allowanceQuote: allowance.quote } : {}),
      };
      if (isBudgetGate) {
        if (!(await this.#emitBudgetAcknowledged(companion))) return;
      } else await this.#emitDurable(companion);
    }
    const companion = {
      type: 'human_gate:paused' as const,
      runId: this.runId,
      nodeId: vertex.id,
      gateId,
      gateType: gate.gateType,
      message: gate.message,
      ...(gate.assignee === undefined ? {} : { assignee: gate.assignee }),
      ...deadline,
      ...(allowance?.kind === 'frozen' ? { allowanceQuote: allowance.quote } : {}),
    };
    if (isBudgetGate) {
      if (!(await this.#emitBudgetAcknowledged(companion))) return;
    } else await this.#emitDurable(companion);
    // Arm against elapsed absolute time only after acknowledgement, and only if no decision won.
    if (
      this.#pendingGates.get(gateId) === pending &&
      !this.#resolvedGates.has(gateId) &&
      !this.#settled &&
      !this.#cancelling &&
      this.#failure === undefined
    ) {
      this.#reArmGateDeadline({ nodeId: vertex.id, gateId, isBudgetGate, ...deadline });
    }
  }

  /** Disarm and forget a gate's timeout timer (idempotent — safe if absent or already fired). */
  #disarmTimer(gateId: string): void {
    const disarm = this.#gateTimers.get(gateId);
    if (disarm !== undefined) {
      this.#gateTimers.delete(gateId);
      disarm();
    }
  }

  // --- Async media-job loop (1.AG Section D, ADR-0045) -----------------------------------------

  /**
   * A `media_job` outcome (ADR-0045 §2/§3): park the node for the engine-owned poll loop. Set status
   * `'paused'` (slot-free, like a gate — keyed by nodeId, the AG-A-FC-3 disambiguator vs `#pendingGates`),
   * record the job, emit the durable `media_job:submitted`, and arm the first poll. The realized cost is
   * emitted by the poll loop at `done`, NEVER here (§5).
   */
  async #settleMediaJobParked(vertex: PlanVertex, job: MediaJobSubmission): Promise<void> {
    const state = this.#states.get(vertex.id);
    if (state !== undefined) {
      state.status = 'paused';
    }
    // Capture before any host callback or date conversion can fail. Until the map accepts this exact
    // submission, this local scope owns its already-paid admission and must conservatively finish it.
    const admission = takeMediaJobAdmission(job);
    const reader = takeLiveMediaReader(job);
    let transferred = false;
    try {
      const startedAt = this.#host.clock.now();
      const deadlineAt = new Date(
        Date.parse(startedAt) + (job.deadlineMs ?? MEDIA_JOB_POLL_DEFAULTS.deadlineMs),
      ).toISOString();
      // The clock can re-enter cancellation. Do not register a job after terminal cleanup has run.
      // An abort with cleanup still pending must transfer normally so that sweep can reconcile known actual.
      if (this.#settled) return;
      this.#pendingMediaJobs.set(vertex.id, {
        jobId: job.jobId,
        provider: job.provider,
        model: job.model,
        modality: job.modality,
        units: job.units,
        deadlineAt,
        // Derive from the SAME `startedAt` that is persisted on `media_job:submitted`, so the resume-side
        // recompute (from the checkpoint slot) yields an identical value (M2).
        submittedAtMs: Date.parse(startedAt) - this.#startEpochMs,
        backoffMs: MEDIA_JOB_POLL_DEFAULTS.pollInitialMs,
        ...(admission === undefined ? {} : { admission }),
      });
      transferred = true;
      if (reader !== undefined) this.#statusReaders.set(vertex.id, reader);
      const acceptedCostMicrocents =
        admission?.reservedMicrocents ??
        realizedMediaCost(job.model, job.modality, job.units, this.#resolvePrice).costMicrocents;
      const acknowledgement = await this.#emitDurable({
        type: 'media_job:submitted',
        runId: this.runId,
        nodeId: vertex.id,
        jobId: job.jobId,
        provider: job.provider,
        model: job.model,
        modality: job.modality,
        startedAt,
        deadlineAt,
        // ADR-0074 §3 — freeze the money basis at submit time. `units` is the authored volume this submission was
        // priced on, and `acceptedCostMicrocents` is what the admission actually reserved (0 when the model was
        // unpriced and the allow-degrade path held no admission). Resume restores from these instead of
        // re-deriving, so neither a workflow edit nor a price change can move an accepted commitment.
        units: job.units,
        acceptedCostMicrocents,
      });
      if (acknowledgement.kind === 'persisted') this.#armMediaPoll(vertex.id);
    } finally {
      // After transfer the normal job/terminal consumer owns reconciliation; retaining here too would
      // turn a later timer or delivery fault into a second charge.
      if (!transferred) admission?.settleAtReservedEstimate({ nodeId: vertex.id });
    }
  }

  /** Arm (or re-arm) the one-shot poll timer for a parked media job via the INJECTED host timer (never an
   *  ambient `setTimeout` — engine purity). Disarm-then-arm so a re-arm never leaks a prior timer. */
  #armMediaPoll(nodeId: string): void {
    if (
      this.#retiringHost ||
      this.#failedStatusReads.has(nodeId) ||
      (this.#recoveryJobs !== undefined && !this.#recoveryJobs.has(nodeId))
    )
      return;
    if (this.#quiescing) {
      const job = this.#pendingMediaJobs.get(nodeId);
      if (job !== undefined) this.#armQuiescingMediaDeadline(nodeId, job);
      return;
    }
    const job = this.#pendingMediaJobs.get(nodeId);
    if (job === undefined) {
      return;
    }
    this.#disarmMediaTimer(nodeId);
    const disarm = this.#armHostTimer(job.backoffMs, () => {
      if (!this.#quiescing) this.#runTimerActor(() => this.#pollMediaJob(nodeId));
    });
    // Timer installation can synchronously re-enter cancellation or clear this job. Its handle did not
    // exist during that cleanup, so dispose it here rather than storing a post-terminal timer.
    if (this.#settled || this.#pendingMediaJobs.get(nodeId) !== job) {
      disarm();
      return;
    }
    this.#mediaJobTimers.set(nodeId, disarm);
  }

  /** Disarm and forget a media-job poll timer (idempotent). */
  #disarmMediaTimer(nodeId: string): void {
    const disarm = this.#mediaJobTimers.get(nodeId);
    if (disarm !== undefined) {
      this.#mediaJobTimers.delete(nodeId);
      disarm();
    }
  }

  /** Remove a parked media job + disarm its timer (on done/failed). Resetting `#pauseEpisode` mirrors the gate
   *  `resume()` so a LATER pause (a downstream gate / a second media job parking in a fresh idle cycle) re-emits
   *  an accurate aggregate `run:paused` instead of being suppressed. */
  #clearMediaJob(nodeId: string): void {
    this.#pendingMediaJobs.delete(nodeId);
    this.#disarmMediaTimer(nodeId);
    this.#pauseEpisode = false;
    // ADR-0074 §3: the job is over, so its unknown-basis hold ends with it — done, failed, deadline or cancel
    // alike, because every one of those settles the realized charge (`#emitMediaJobCost` fires on all of them).
    //
    // This is the choke point for every PER-JOB exit, so a future one cannot forget it and strand the cap in a
    // permanent refusal. It is deliberately not the only place `#pendingMediaJobs` shrinks: the two bulk
    // `.clear()`s are run TEARDOWN, and there the governor is discarded with the run, so a leftover registration
    // cannot outlive anything. Stated explicitly because "every path goes through here" would be false.
    this.#budgetGovernor?.clearLegacyMediaJob(nodeId);
  }

  /** Emit the lone realized media-cost addend for a job (ADR-0045 §5) — folded into the run cumulative +
   *  streamed by `#nodeEmit`. Emitted exactly once per job: at `done`, or — for a paid job abandoned by a
   *  fail/deadline/cancel — at that settle (the provider bills regardless, a cost-integrity requirement). */
  #emitMediaJobCost(nodeId: string, job: ParkedMediaJob): void {
    if (job.costAccounted === true) {
      return;
    }
    // Mark before the first side effect. A terminal/error path may re-enter while a sink is unwinding; the provider
    // has only one submitted job, so the engine must never manufacture a second billed addend for it.
    job.costAccounted = true;
    this.#mediaAccountingDepth += 1;
    if (this.#mediaAccountingDepth === 1) {
      this.#mediaAccountingDone = new Promise<void>((resolve) => {
        this.#finishMediaAccounting = resolve;
      });
    }
    // Capture and clear before pricing can re-enter terminal cleanup. This job already crossed egress:
    // missing pricing retains its accepted estimate; a pricing/unsafe-actual fault must also finish that
    // hold before the poll backstop or terminal sweep handles the error.
    const admission = job.admission;
    delete job.admission;
    try {
      const frozen = job.recoveryCostMicrocents;
      // A refused admission never read the job. Preserve the exact reservation
      // as exposure without consulting current prices or claiming a fresh result.
      if (frozen !== undefined && !this.#resumeAdmitted && admission !== undefined) {
        admission.settleAtReservedEstimate({ nodeId });
        return;
      }
      const realized =
        frozen === undefined
          ? realizedMediaCost(job.model, job.modality, job.units, this.#resolvePrice)
          : { costMicrocents: frozen, priced: frozen > 0 };
      // Settle before event delivery. A later sink fault cannot undo an already known actual or bill twice.
      if (realized.priced) admission?.settle(realized.costMicrocents);
      else admission?.settleAtReservedEstimate({ nodeId });
      this.#nodeEmit({
        type: 'cost:updated',
        nodeId,
        model: job.model,
        inputTokens: 0,
        outputTokens: 0,
        costMicrocents: realized.costMicrocents,
        cumulativeCostMicrocents: 0, // #nodeEmit overwrites with the authoritative run-wide total
        // The async-job half of ADR-0089 §4. A minute-scale video generation is the single most expensive thing
        // this engine emits a cost for, so a `0` here that cannot be told from "free" is the worst version of
        // `CR-55` — and this settle runs on EVERY terminal (success, fail, deadline, cancel), because the
        // provider bills regardless. `false` only; absence is the ordinary, fully-priced case.
        ...(realized.priced ? {} : { priced: false }),
      });
    } catch (error) {
      // Idempotent after a known actual, conservative while its reservation is still unsettled. Keep the
      // original fault loud; no fabricated zero or unsafe actual may substitute for the accepted estimate.
      admission?.settleAtReservedEstimate({ nodeId });
      throw error;
    } finally {
      this.#mediaAccountingDepth -= 1;
      if (this.#mediaAccountingDepth === 0) {
        const finish = this.#finishMediaAccounting;
        this.#finishMediaAccounting = undefined;
        this.#mediaAccountingDone = undefined;
        finish?.();
      }
    }
  }

  /**
   * One poll of a parked media job (ADR-0045 §3). Idempotent against a settled run / cleared job. Past the
   * deadline → abandon as a retryable `provider_unavailable` timeout (a node-retry MAY re-submit; the loop
   * itself never silently re-submits). Otherwise delegate the poll to the executor (which owns provider +
   * credential resolution), passing the run abort signal so a cancel aborts the in-flight poll.
   */
  async #pollMediaJob(nodeId: string): Promise<void> {
    this.#disarmMediaTimer(nodeId);
    const job = this.#pendingMediaJobs.get(nodeId);
    if (this.#settled || job === undefined) {
      return; // run terminal, or the job was already cleared (nothing to clean up)
    }
    const vertex = this.#plan.vertices.get(nodeId);
    // The whole settle path is wrapped: a synchronous bus/Zod throw (or a #nodeEmit fault) must NOT escape the
    // fire-and-forget `void #pollMediaJob` as an unhandled rejection — route it to a single run:failed instead
    // (mirroring the #onOutcome backstop), keeping the run total for faults.
    try {
      if (vertex === undefined) {
        // Defensive checkpoint edge: a parked job has no vertex in the admitted plan. A silent return would
        // strand the run paused forever on a job that cannot re-attach. The provider billed the submitted job
        // regardless, so emit its lone realized cost addend BEFORE clearing (ADR-0045 §5: exactly
        // one addend on EVERY terminal path — there is no vertex to settle node:failed against, but the cost is
        // still owed). Then clear + drive the loop so the now-jobless idle settles the run instead of hanging.
        this.#emitMediaJobCost(nodeId, job);
        this.#clearMediaJob(nodeId);
        this.#schedule();
        return;
      }
      if (Date.parse(this.#host.clock.now()) > Date.parse(job.deadlineAt)) {
        await this.#settleMediaJobFailed(vertex, job, {
          code: 'provider_unavailable',
          message: `media job '${job.jobId}' exceeded its deadline (${job.deadlineAt})`,
          retryable: true,
        });
        return;
      }
      const reader = this.#statusReaders.get(nodeId);
      if (this.#recoveryJobs !== undefined && reader === undefined) return;
      if (reader === undefined && this.#executor.pollMediaJob === undefined) {
        await this.#settleMediaJobFailed(vertex, job, {
          code: 'internal',
          message: 'the executor implements no pollMediaJob (host-wiring gap)',
          retryable: false,
        });
        return;
      }
      const submission: MediaJobSubmission = {
        jobId: job.jobId,
        provider: job.provider,
        model: job.model,
        modality: job.modality,
        units: job.units,
      };
      let status: MediaJobStatus;
      // **Bound the individual poll CALL, not only the loop (`CR-21c`).** ADR-0045 §7 gives the job an
      // absolute `deadlineAt`, and it is consulted at the TOP of each tick — twenty-five lines above this
      // await. Nothing raced the await itself, so a provider whose poll never settles (and ignores its
      // signal, which is a request rather than a guarantee — ADR-0082 §5) stranded the run past its own
      // thirty-minute deadline indefinitely. The loop was bounded; one call inside it was not.
      //
      // The bound is `MEDIA_JOB_POLL_DEFAULTS.pollCallTimeoutMs`, CLAMPED to whatever is left of
      // `deadlineAt`. The clamp is what makes the item's title true: bounding the call alone still lets a
      // job outlive its deadline by up to one call.
      //
      // A deadline abort here falls into the catch below, which already classifies a poll fault as the
      // retryable `provider_unavailable` that ADR-0045 §3/§6 specify — so this adds a bound, not a new
      // outcome. The scope is disposed on every exit, success included.
      const pollDeadline = this.#openPollDeadline(job);
      try {
        status = await this.#racePoll(pollDeadline, submission, reader);
      } catch (error) {
        // A cancel (the abort surfaced as a throw) / terminal / cleared job → return silently; the #settle
        // path emits run:cancelled. Only a genuine poll fault on a live job settles node:failed.
        if (this.#settled || this.#abort.signal.aborted || !this.#pendingMediaJobs.has(nodeId)) {
          // This job will never settle now, so anything waiting on its unknown basis must be released here too
          // (ADR-0074 §3). The abort listener above is the primary guarantee; this covers the
          // job-already-cleared case, where no abort fires at all.
          this.#budgetGovernor?.clearLegacyMediaJob(nodeId);
          return;
        }
        // A rejected read (including auth, timeout and invalid status) gives
        // no job outcome. End this leg without consuming its reservation.
        if (reader !== undefined) {
          this.#statusReaders.delete(nodeId);
          this.#failedStatusReads.add(nodeId);
          this.#disarmNodeDeadline(nodeId);
          this.#schedule();
          return;
        }
        // Losing account authority does not make an accepted submission safe to repeat.
        // Recovery above leaves the job parked. A live poll reports the credential fault.
        if (error instanceof LlmProviderError && error.llmError.kind === 'auth') {
          await this.#settleMediaJobFailed(vertex, job, {
            code: codeForLlmError(error.llmError),
            message:
              'The original provider account is unavailable. Review its connection and job status before submitting again.',
            retryable: false,
          });
          return;
        }
        // A schema-invalid provider reply is a programmer/protocol failure, as the closed-state
        // switch below already specifies. Capturing it before invocation retirement cannot turn it
        // into a retryable transport fault or expose a schema diagnostic containing response data.
        if (error instanceof AgentTurnError && error.code === 'internal') {
          await this.#settleMediaJobFailed(vertex, job, {
            code: 'internal',
            message: 'media poll returned an unrecognized job state or invalid payload',
            retryable: false,
          });
          return;
        }
        // A raw throw escaping the executor poll on a LIVE job (the missing-adapter + credential cases are
        // already mapped to a `failed` status upstream) is a transient provider/transport fault — classify it
        // like the deadline path: a retryable `provider_unavailable`, so when async-node retry wiring lands
        // (1.AH) a transient poll fault re-submits a fresh job rather than being a dead-end `internal` (N2).
        await this.#settleMediaJobFailed(vertex, job, {
          code: 'provider_unavailable',
          message: `media job '${job.jobId}' poll failed`,
          retryable: true,
        });
        return;
      }
      if (this.#settled || this.#abort.signal.aborted || !this.#pendingMediaJobs.has(nodeId)) {
        this.#budgetGovernor?.clearLegacyMediaJob(nodeId); // see the catch above — never strand a waiter
        return; // a cancel / terminal raced the poll await — let #settle close the run
      }
      await this.#applyMediaJobStatus(vertex, job, status);
    } catch {
      if (!this.#settled) {
        // A pre-accounting clock/timer fault must conserve the paid reservation before dropping the job.
        // Mark and detach before the lifetime callback can re-enter terminal cleanup.
        job.costAccounted = true;
        const admission = job.admission;
        delete job.admission;
        admission?.settleAtReservedEstimate({ nodeId });
        this.#clearMediaJob(nodeId);
        this.#failNodeInternal(nodeId, 'the media job poll loop failed while settling the node');
        // Drive the loop so `#step` observes `#failure` and settles `run:failed`. Unlike `#onOutcome` (whose
        // backstop is followed by an unconditional `#schedule()`), this poll is fired out-of-band from a timer
        // — nothing else re-enters the loop, so without this the run would hang at `run:paused` forever (M1).
        this.#schedule();
      }
    }
  }

  /**
   * Open a deadline for ONE poll call.
   *
   * **It always returns one** — unlike `FallbackChain#openDeadline` and `openGenerativeDeadline`, whose
   * both-or-neither checks are real because THEIR deps are optional. `ExecutionHost.setTimer` and
   * `.newAbortController` are required members, so there is no host that can reach this without them. An
   * earlier version declared `| undefined` and had the caller branch on it; the branch was unreachable and
   * its docblock described a host that cannot exist.
   *
   * Clamped to the job's remaining `deadlineAt`. The top-of-tick short-circuit is a strict `>`, so a job at
   * EXACTLY its deadline still reaches here and arms zero — harmless (the same retryable terminal either
   * way), and stated because "a job already past it never reaches here" is off by that boundary.
   */
  #openPollDeadline(job: ParkedMediaJob): DeadlineScope {
    const remainingToJobDeadlineMs = Math.max(
      0,
      Date.parse(job.deadlineAt) - Date.parse(this.#host.clock.now()),
    );
    const boundMs = Math.min(MEDIA_JOB_POLL_DEFAULTS.pollCallTimeoutMs, remainingToJobDeadlineMs);
    // The KIND is bound here rather than widened into `SetDeadlineTimer`. The shared primitive's signature
    // stays `(ms, fire) => disarm` — honest about the only two things a deadline needs — and the caller,
    // which is the only party that knows what role its timer plays, supplies the third argument.
    return openDeadline(
      boundMs,
      this.#host.newAbortController,
      // The poll owns its cleanup outcome and must distinguish it from a provider failure.
      (ms, fire) => this.#host.setTimer(ms, fire, 'deadline'),
      this.#abort.signal,
    );
  }

  /**
   * One poll call, raced against its deadline. A trip resolves as a thrown `timeout`, which the caller's
   * existing catch maps to the retryable `provider_unavailable` — the classification ADR-0045 §3 already
   * chose for a poll that cannot complete, reached by a new route rather than a new code.
   */
  async #racePoll(
    deadline: DeadlineScope,
    submission: MediaJobSubmission,
    reader: MediaStatusReader | undefined,
  ): Promise<MediaJobStatus> {
    let cleanupFailure: { readonly error: unknown } | undefined;
    let status: MediaJobStatus;
    try {
      // The selected reader is already bound to the original account and
      // job. Never pass it through the ordinary provider or key lookup.
      const poll = this.#hostWork.invoke((scope) => {
        const options = {
          retainWork: <T>(factory: () => Promise<T>) => scope.continue(() => factory()),
        };
        if (reader !== undefined)
          return reader(deadline.signal, options).then((value) =>
            MediaJobStatusSchema.parse(value),
          );
        if (this.#executor.pollMediaJob === undefined)
          throw new Error('the executor implements no pollMediaJob');
        return this.#executor.pollMediaJob(submission, deadline.signal, options);
      });
      const raced = await deadline.race(poll);
      if (raced.outcome === 'deadline') {
        throw new Error(
          `the media-job poll did not respond within its ${String(MEDIA_JOB_POLL_DEFAULTS.pollCallTimeoutMs)}ms bound`,
        );
      }
      status = raced.value;
    } finally {
      try {
        deadline.dispose();
      } catch (error) {
        cleanupFailure = { error };
      }
    }
    // A throw skips this arm; a fulfilled failed status is also an established primary refusal.
    if (cleanupFailure !== undefined && status.state !== 'failed') throw cleanupFailure.error;
    return status;
  }

  /** Route one `MediaJobStatus` to: re-arm (pending) / complete (done) / fail (failed). */
  async #applyMediaJobStatus(
    vertex: PlanVertex,
    job: ParkedMediaJob,
    status: MediaJobStatus,
  ): Promise<void> {
    switch (status.state) {
      case 'pending': {
        // Exponential backoff (no jitter) capped at pollMaxMs, then re-arm. Progress is TRANSIENT (ADR-0045
        // §2) — never persisted; no run event today.
        job.backoffMs = Math.min(job.backoffMs * 2, MEDIA_JOB_POLL_DEFAULTS.pollMaxMs);
        try {
          this.#armMediaPoll(vertex.id);
        } catch {
          // The job was already accepted by the provider. A host timer fault is an engine failure, not evidence
          // that the job was free: settle its single paid addend before failing the node, so both the admission and
          // durable terminal total survive this otherwise easy-to-miss out-of-band path.
          await this.#settleMediaJobFailed(vertex, job, {
            code: 'internal',
            message: 'the media job poll timer could not be re-armed',
            retryable: false,
          });
        }
        return;
      }
      case 'done':
        await this.#settleMediaJobDone(vertex, job, status.media);
        return;
      case 'failed':
        // The provider returned the job's outcome. Even an unknown error
        // kind is terminal when the status reader confirms completion.
        await this.#settleMediaJobFailed(vertex, job, {
          code: codeForLlmError(status.error),
          message:
            status.error.kind === 'context_overflow'
              ? contextOverflowMessage(job.model)
              : status.error.message,
          retryable: status.error.retryable,
        });
        return;
      default:
        // Defense-in-depth: an out-of-union job state (a future seam value / a non-conforming adapter) would
        // otherwise fall through, leaving the node parked with no re-arm and no terminal — a silent hang. Fail
        // loudly with a terminal node:failed instead (the closed-union switch above type-checks without this).
        await this.#settleMediaJobFailed(vertex, job, {
          code: 'internal',
          message: 'media poll returned an unrecognized job state',
          retryable: false,
        });
    }
  }

  /** A media job resolved `done`: emit the lone realized cost addend, then drive the node to `completed`
   *  through `#onOutcome` (which de-inlines the media at `#emitDurable` + re-schedules — the out-of-band poll
   *  is not on the `#onOutcome→#schedule` path, so completion must re-enter it). */
  async #settleMediaJobDone(
    vertex: PlanVertex,
    job: ParkedMediaJob,
    media: Extract<MediaJobStatus, { state: 'done' }>['media'],
  ): Promise<void> {
    this.#clearMediaJob(vertex.id);
    this.#emitMediaJobCost(vertex.id, job); // the lone realized cost:updated (ADR-0045 §5)
    // The pure-media node output ({ text:'', media }) matches the SYNC generative shape exactly, so a
    // downstream {{ outputs.x.text }} resolves to '' regardless of sync-vs-LRO.
    //
    // **PINNED HERE, because this path does not pass through `#dispatch`** (`CR-54`). The synchronous route
    // pins at the dispatch boundary and `#settleCompleted` relies on that — it writes `outcome.output`
    // into the live scope verbatim. An async job re-enters at `#onOutcome` from the poll loop, so without
    // this the raw `{ kind: 'url' }` Veo returns went into the run scope while only the durable event copy
    // became a handle: the url was fetched twice, a downstream node read the pointer, and the node and
    // output events carried different content addresses — under a `run:completed`. That is `CR-54`'s exact
    // defect on the one path its own comments call the live producer.
    let pinned: unknown;
    try {
      pinned = await this.#pinMediaValue({ text: '', media: [media] }, vertex.id);
    } catch (error) {
      // The provider already billed (the cost went out above), so the node fails rather than the run
      // silently keeping an unpinned handle. Classified like any other pin failure.
      await this.#onOutcome(
        vertex,
        {
          kind: 'failed',
          error: NodeMediaPinError.from(error, vertex.id, this.#abort.signal.aborted).failure,
        },
        job.submittedAtMs,
      );
      return;
    }
    await this.#onOutcome(
      vertex,
      {
        kind: 'completed',
        output: pinned,
        tokensUsed: { input: 0, output: 0, model: job.model },
      },
      // The job's submit time (not `now`) — so `node:completed.durationMs` is the full async wall-clock
      // (submit→done), parallel to how `#dispatch` captures `startedAtMs` before a synchronous node's await (M2).
      job.submittedAtMs,
    );
  }

  /** A media job failed / timed out: emit the paid job's lone cost addend (§5 — the provider billed even though
   *  it failed), clear it, and drive the node to `failed` through `#onOutcome`. */
  async #settleMediaJobFailed(
    vertex: PlanVertex,
    job: ParkedMediaJob,
    error: NodeFailure,
  ): Promise<void> {
    this.#clearMediaJob(vertex.id);
    this.#emitMediaJobCost(vertex.id, job);
    // `startedAtMs` is unused by the `failed` settle path (no `durationMs`), but pass the submit time for
    // symmetry with the `done` path (M2).
    await this.#onOutcome(vertex, { kind: 'failed', error }, job.submittedAtMs);
  }

  /**
   * A gate's timeout elapsed with no decision (1.Q). Idempotent: a no-op once the gate resolved (a human
   * beat the timer — resume disarmed it, but a fired-and-queued callback still guards here) or the run
   * settled. `approve` auto-resolves the gate as approved (`decidedBy: 'timeout'`) — on an `input` gate that
   * decision does not fit, so the run fails with `run_timeout`; `reject` fails the run.
   */
  async #onGateTimeout(
    gateId: string,
    vertexId: string,
    action: 'approve' | 'reject',
  ): Promise<void> {
    if (
      this.#settled ||
      this.#retiringHost ||
      this.#resolvedGates.has(gateId) ||
      !this.#pendingGates.has(gateId) ||
      this.#timingOutGates.has(gateId)
    ) {
      return; // already resolved or terminal
    }
    this.#timingOutGates.add(gateId);
    try {
      this.#disarmTimer(gateId);
      if (action === 'approve') {
        const allowance = this.#pendingGates.get(gateId)?.allowance;
        const quote = allowance?.kind === 'frozen' ? allowance.quote : undefined;
        const amount =
          quote?.kind === 'quoted' && quote.quote.amount.kind === 'representable'
            ? quote.quote.amount.microcents
            : undefined;
        try {
          await this.resume(gateId, {
            decision: 'approved',
            decidedBy: 'timeout',
            ...(amount === undefined ? {} : { approvedAmountMicrocents: amount }),
          });
        } catch (error) {
          // A deadline cannot authorize a stale/reject-only quote or leave a timerless gate parked.
          // Preserve the refusal and terminate through the existing timeout failure path.
          if (!(error instanceof EngineStateError && error.code === 'invalid_decision'))
            throw error;
          await this.#failGateOnTimeout(gateId, vertexId);
        }
        return;
      }
      await this.#failGateOnTimeout(gateId, vertexId);
    } finally {
      this.#timingOutGates.delete(gateId);
    }
  }

  /** Rejection or refused auto-approval at the deadline fails with `run_timeout` (execution-model.md). */
  async #failGateOnTimeout(gateId: string, vertexId: string): Promise<void> {
    // A resume claim keeps its pending row until durable ACK; the claim already owns this decision.
    if (this.#settled || this.#resolvedGates.has(gateId) || !this.#pendingGates.has(gateId)) return;
    this.#pendingGates.delete(gateId);
    // Mark the gate resolved (symmetry with resume / the approve path) so a late re-delivery of this
    // gate's decision is an idempotent no-op rather than a `run_already_terminal` throw.
    this.#resolvedGates.add(gateId);
    const vertex = this.#plan.vertices.get(vertexId);
    if (vertex === undefined) {
      return; // unreachable: a pending gate always maps to a plan vertex
    }
    await this.#settleFailed(vertex, {
      code: 'run_timeout',
      message: 'the human gate timed out without a decision',
      retryable: false,
    });
    this.#schedule();
  }

  /** Mark a vertex failed and fail the run (unless already cancelling/failing) — the internal backstop. */
  #failNodeInternal(nodeId: string, message: string): void {
    const state = this.#states.get(nodeId);
    // A media-parked node is `'paused'`, not `'running'`, when its poll loop's settle-path backstop fires —
    // transition it to `'failed'` too so the in-memory state matches the run's terminal outcome (L1).
    if (state?.status === 'running' || state?.status === 'paused') {
      state.status = 'failed';
    }
    if (!this.#settled && this.#failure === undefined && !this.#cancelling) {
      this.#failure = { nodeId, error: { code: 'internal', message, retryable: false } };
      this.#abortRun();
    }
  }

  async #emitPausedOnce(): Promise<void> {
    if (this.#pauseEpisode) {
      return;
    }
    this.#pauseEpisode = true;
    const gateIds = [...this.#pendingGates.keys()];
    const mediaJobNodeIds = [...this.#pendingMediaJobs.keys()];
    // **Only for a GATE park, never a media park** — measured, and getting it wrong hung twenty-two tests.
    // `run:paused` covers both, but they are opposite situations: a run waiting on a human is not being
    // executed by anyone, while a run parked on an async media job is still being polled by THIS process on
    // its own timer. Surrendering the latter would hand ownership away mid-work and fence this process out
    // of its own in-flight job.
    //
    // The lease is held while the run EXECUTES. A run waiting on a human gate is not executing and may wait
    // for days; holding its lease would refuse every other process for the TTL over a run nobody is working
    // on, and would make the second decision of a two-gate workflow fail against this process's own stale
    // claim. Whichever process resumes re-acquires (ADR-0079 §4).
    //
    // ADR-0103 retains the exact claim while registered actors or receipts can still use the host.
    // This scheduler and the pause writer are themselves registered, so publication precedes quiet
    // handoff. An inline resume registers before its first await and clears the pause episode before
    // dispatch. The idle park rechecks that episode after joining every actor, and cannot release
    // ownership beneath that resume. Lease deletion is always scoped to the captured exact fence.
    await this.#emitDurable(
      {
        type: 'run:paused',
        runId: this.runId,
        pendingGateCount: gateIds.length,
        ...(this.#parkedChildren.size
          ? { pendingChildRunIds: [...this.#parkedChildren.values()] }
          : {}),
        gateIds,
        ...(mediaJobNodeIds.length === 0 ? {} : { pendingMediaJobNodeIds: mediaJobNodeIds }),
      },
      { handOff: mediaJobNodeIds.length === 0 },
    );
    const parked = this.#ownership === 'parked' ? this.#fence : undefined;
    if (parked !== undefined) await this.#releaseLeaseRow(parked);
  }

  /**
   * Acquire this run's lease (ADR-0079 §3, §6).
   *
   * For a FRESH run no other run can own the `runId` — it came from `ids.newId()` moments ago — so a refusal
   * here means either that a reconcile in another process claimed the run between its `run:started` and this
   * acquire (the window the caller's comment describes, reachable since the CLI reconciles at every start,
   * 2.6.G), or that the host's lease port is broken. Either way it fails the run rather than proceeding
   * unowned: an unfenced run is exactly what CR-11 exists to prevent, and silently continuing would make the
   * guarantee optional in practice.
   *
   * A parked run must record the reclaimed head before trying to arm its heartbeat.
   * A checkpoint resume already holds a fence and calls adoptLease directly.
   */
  async #acquireLease(phase: 'start' | 'reclaim'): Promise<boolean> {
    const fence = await this.#host.runLeases.acquire(this.runId, this.#ownerId, RUN_LEASE_TTL_MS);
    if (fence === undefined) return false;
    if (phase === 'reclaim') {
      // Guard the next append before exposing this claim as held. An earlier
      // unacknowledged write may have moved the last asked sequence beyond
      // the last head we actually observed at the park.
      this.#reclaimedHead ??= this.#lastAskedSequenceNumber;
    }
    this.adoptLease(fence, phase === 'start');
    return true;
  }

  /**
   * Re-arm the lease every {@link RUN_LEASE_HEARTBEAT_MS} through the host's timer seam — the ADR-0045
   * media-poll precedent, so the platform-free engine names no `setInterval`.
   *
   * A heartbeat that returns `false` means the lease was taken over. That is the SAME state a fenced write
   * produces, and it is handled the same way: the run stops without claiming an outcome. Discovering it here
   * rather than at the next write matters — a run between nodes may not write for a while, and every second
   * it keeps executing is a second it may call a tool the new owner is also calling.
   */
  #startHeartbeat(): void {
    const fence = this.#fence;
    if (fence === undefined) return;
    // Arming is IDEMPOTENT: only one disarm handle is ever held, so arming over a live beat would strand the
    // previous timer with no way to stop it — a heartbeat that keeps renewing a stale fence for the life of
    // the process, long after the run it belonged to settled.
    this.#stopHeartbeat();
    // Terminal delivery does not end an admitted raw/receipt lifetime. Retain this exact fence's
    // heartbeat until the final quiet retirement claim closes callback admission.
    if (this.#retiringHost || this.#ownership !== 'held') return;
    // **`'liveness'`, not a work timer** — the kind is the whole reason the seam carries one. This beat
    // advances nothing and re-arms itself for as long as the run lives, so it must not join the set a test
    // fires to drive a run forward (a drive-to-quiescence loop would never terminate) nor the set that
    // answers "is this run waiting on something", and it must not be what holds a CLI process open. See
    // {@link TimerKind}.
    this.#heartbeatDisarm = this.#armHostTimer(
      RUN_LEASE_HEARTBEAT_MS,
      () => {
        if (this.#retiringHost || this.#ownership !== 'held' || this.#fence !== fence) return;
        void this.#hostWork.invoke(() => this.#beat(fence));
      },
      'liveness',
    );
  }

  /** One heartbeat: refresh the lease, then either re-arm or stop as a fenced run. */
  async #beat(fence: RunFence): Promise<void> {
    if (this.#retiringHost || this.#ownership !== 'held' || this.#fence !== fence) return;
    let alive = false;
    try {
      alive = await this.#host.runLeases.heartbeat(this.runId, fence, RUN_LEASE_TTL_MS);
      this.#missedBeats = 0;
    } catch {
      // A heartbeat that cannot be WRITTEN is not a takeover — we still hold the row, and the next write's
      // fence check is the authority. Treating an I/O blip as a loss would stop a run that still owns itself.
      //
      // But the tolerance is BOUNDED, because unbounded it hides the one failure §6 names as its reason for
      // existing. A store that is persistently unwritable means the lease provably expires, somebody takes
      // the run over, and this process keeps dispatching nodes and calling tools with no beat ever telling
      // it. Once the misses cover the whole TTL the lease is expired whatever the store says, so the claim
      // is one this process can no longer prove — and §5's rule is that an unprovable claim stops.
      this.#missedBeats += 1;
      alive = this.#missedBeats * RUN_LEASE_HEARTBEAT_MS < RUN_LEASE_TTL_MS;
    }
    // Re-checked, and against `held` rather than `lost`: the await above suspends, and a gate park during it
    // hands the claim back without setting `lost`. A beat that then acted would either re-arm a timer for a
    // parked run or read a deliberate release as a takeover.
    if (this.#retiringHost || this.#ownership !== 'held' || this.#fence !== fence) return;
    if (!alive) {
      this.#loseOwnership();
      return;
    }
    this.#tryStartHeartbeat(); // re-arm; one-shot timers only (ADR-0036 Decision 5)
  }

  /** A failed arm leaves no future lease check. Stop dispatch but retain the exact
   * fence for guarded settlement and subsequent host retirement. */
  #tryStartHeartbeat(): boolean {
    try {
      this.#startHeartbeat();
      return true;
    } catch (error) {
      this.#timerActorFailed(error);
      return false;
    }
  }

  /**
   * Whether ownership was lost — read through a METHOD, deliberately.
   *
   * `#loseOwnership()` mutates `#ownership` from inside a call TypeScript's control-flow analysis cannot see
   * through, so a bare `this.#ownership === 'lost'` after an earlier check on the same field narrows to
   * `never` and is reported as an unintentional comparison. The two sites that need this are the ones asking
   * "did the await I just finished take my ownership away", which is exactly when the field can have moved.
   */
  #lostOwnership(): boolean {
    return this.#ownership === 'lost';
  }

  /** The one transition into `lost` (§5) — every discovery point routes here, so the teardown is identical. */
  #loseOwnership(): void {
    this.#ownership = 'lost';
    if (this.#terminalDurability !== 'durable') this.#terminalDurability = 'uncertain';
    this.#settleFenced();
  }

  /**
   * Reconcile the ownership claim before a durable write. **Never rejects** — `#emitDurable` must stay TOTAL
   * for non-terminal events or ADR-0077's B1/B2/B3 barrier argument rots.
   *
   * Returns `false` only when this process must not write at all.
   */
  async #authorizeWrite(): Promise<boolean> {
    switch (this.#ownership) {
      case 'held':
      case 'unclaimed':
        return true;
      case 'parked':
        return await this.#reclaim('write');
      case 'lost':
      case 'done':
        return false;
    }
  }

  /**
   * Re-take the claim a gate park handed back (§4). Uncontended in the common case — nobody took the run
   * over, and the user is simply cancelling or the gate simply timed out.
   *
   * **Fails CLOSED, unlike `#beat`, and the asymmetry is deliberate.** A beat that cannot reach the store
   * still HOLDS its row, so silence is not evidence of a takeover and treating it as one would kill a healthy
   * run. A parked run definitely had a row and deleted it, so a claim it cannot prove is a claim it does not
   * have.
   */
  async #reclaim(purpose: 'resume' | 'write'): Promise<boolean> {
    let acquired: boolean;
    try {
      acquired = await this.#acquireLease('reclaim');
    } catch {
      acquired = false;
    }
    if (!acquired) {
      this.#loseOwnership();
      return false;
    }
    // A failed heartbeat arm must not resume work. An already admitted append
    // (including cancellation) still owns this claim and its guarded log head.
    return this.#tryStartHeartbeat() || purpose === 'write';
  }

  /** Retire the callback locally before asking the host to release its timer.
   * A failed disarm must not interrupt a settlement sweep or prevent lease release.
   * Preserve a prior failure, cancellation or already-published terminal. */
  #armHostTimer(ms: number, fire: () => void, kind?: TimerKind): () => void {
    let active = true;
    const disarm = this.#host.setTimer(
      ms,
      () => {
        if (!active) return;
        active = false;
        fire();
      },
      kind,
    );
    return () => {
      if (!active) return;
      active = false;
      try {
        disarm();
      } catch {
        // Local retirement already prevents a late fire. Parking the heartbeat and
        // detaching paused timers own no terminal: a failure latch here would
        // disqualify this pause forever without a running actor to settle it.
        if (!this.#settled && this.#pauseEpisode && (kind === 'liveness' || this.#quiescing))
          return;
        if (!this.#retiringHost && !this.#cancelling && this.#terminalDurability === 'pending') {
          this.#failure ??= {
            error: {
              code: 'internal',
              message: 'a host timer could not be retired',
              retryable: false,
            },
          };
        }
      }
    };
  }

  /** A throwing host controller or abort subscriber cannot abandon a latched
   * terminal. Preserve the original outcome on cancellation or a prior failure. */
  #abortRun(): void {
    let failed: boolean;
    try {
      this.#abort.abort();
      failed = abortListenerFailed(this.#abort.signal);
    } catch {
      failed = true;
    }
    if (failed) {
      if (!this.#cancelling) {
        this.#failure ??= {
          error: {
            code: 'internal',
            message: 'run cancellation could not reach every listener',
            retryable: false,
          },
        };
      }
      // A host may throw before notifying the normal grace-window listener.
      // This is idempotent and does nothing once the run has settled.
      if (this.#graceDisarm === undefined && !this.#settled) this.#armGraceWindow();
    }
  }

  #stopHeartbeat(): void {
    const disarm = this.#heartbeatDisarm;
    this.#heartbeatDisarm = undefined;
    disarm?.();
  }

  async #settle(type: 'run:completed' | 'run:failed' | 'run:cancelled'): Promise<void> {
    if (this.#settled) {
      return; // exactly-one-terminal-event: idempotent
    }
    this.#settled = true;
    // **A fenced run settles LOCALLY and emits nothing (ADR-0079 §5).** It still disarms its timers, closes
    // its stream and reports `uncertain` — the consumer's `for await` must complete rather than hang — but
    // the terminal is the new owner's to write. Placed before the timer sweep so the state is identical
    // either way; the only difference is that no event leaves this process.
    if (this.#ownership === 'lost') {
      this.#settleFenced();
      return;
    }
    this.#abortRun(); // make sure any straggler executor sees cancellation
    if (this.#checkpoint !== undefined) this.#activateCheckpoint();
    // The run is closing — no gate or media-poll timer may fire afterwards (1.Q / ADR-0045 §4). Disarm each,
    // then clear in one shot. The #abortRun() above also aborts any in-flight pollMediaJob (the signal is
    // threaded into the executor poll), so a cancelled job's open provider request is dropped, not just its
    // next schedule.
    for (const disarm of this.#gateTimers.values()) {
      disarm();
    }
    this.#gateTimers.clear();
    // Abort and the exactly-once guard stay immediate. A pricing callback may have entered this settle
    // while its cost addend is still being computed; join that explicit completion before taking totals.
    const accounting = this.#mediaAccountingDone;
    if (accounting !== undefined) await accounting;
    // A paid media job still pending at the terminal (a cancel, or a sibling's failure abandoning it) was
    // billed by the provider even though its output is discarded — emit its lone cost addend before clearing
    // (ADR-0045 §5, the local-only-cancel cost-integrity caveat). run:completed never reaches here with a
    // pending job (each completes + clears at its own `done`). Emit BEFORE the terminal so the run total folds it.
    for (const [nodeId, job] of this.#pendingMediaJobs) {
      try {
        this.#emitMediaJobCost(nodeId, job);
      } catch {
        // The accepted reservation is already conserved. Continue EVERY job and the terminal cleanup:
        // #settled is true, so another #settle cannot rescue an interrupted timer/lease/stream teardown.
        // Cancellation and an earlier failure retain precedence; an otherwise successful run fails loudly.
        if (type !== 'run:cancelled') {
          this.#failure ??= {
            nodeId,
            error: {
              code: 'internal',
              message: 'a submitted media job cost could not be accounted for',
              retryable: false,
            },
          };
          type = 'run:failed';
        }
      }
    }
    for (const disarm of this.#mediaJobTimers.values()) {
      disarm();
    }
    this.#mediaJobTimers.clear();
    // ADR-0074 §3: release every unknown-basis HOLD before dropping the jobs. A `checkPreEgress` awaiting a job
    // that will now never settle would hang forever — worse than either failing or admitting. This is the reason
    // the bulk paths cannot simply drop the map.
    for (const nodeId of this.#pendingMediaJobs.keys()) {
      this.#budgetGovernor?.clearLegacyMediaJob(nodeId);
    }
    this.#pendingMediaJobs.clear();
    this.#clearBudgetDispatchState();
    this.#disarmRunTimeout();
    this.#disarmGraceWindow(); // ADR-0085 §3 — a settled run leaves no backstop holding the loop open
    // Live `keys()` — see the note at the `#onGraceElapsed` sweep for why deleting during iteration is safe.
    for (const vertexId of this.#nodeDeadlineDisarm.keys()) this.#disarmNodeDeadline(vertexId);
    // The media sweep above can START new conservative writes, including when pricing throws. Drain
    // both money chains after that sweep and observe their failures before stamping the terminal's
    // sequence/totals. Outcome timer/job teardown is complete; separately retained raw/receipt work may
    // still owe host retirement. A failing accounting join cannot strand the outcome timers or jobs.
    await this.#joinMoneyDurability();
    if (this.#lostOwnership()) return;
    if (type === 'run:completed' && this.#failure !== undefined) type = 'run:failed';
    let draft: RunEventDraft;
    try {
      draft = this.#prepareTerminalDraft(type);
    } catch {
      // The admission latch and accounting stay final. A host clock/id fault before publication
      // must not replay settlement; the minimal failed draft needs neither of those host ports.
      draft = this.#terminalPreparationFailure(type === 'run:cancelled');
    }
    // **Re-take ownership before claiming an outcome, if a park gave it up (ADR-0079 §4/§5).** A gate
    // deadline, the run-level `timeout_ms` and a cooperative cancel all stay armed across a park and all end
    // here, so this is the one place a parked process can still speak for the run. Usually nobody took it
    // over and the re-acquire is uncontended — a user Ctrl-C-ing their own parked run must still record the
    // cancellation. A failed re-acquisition leaves publication with the new owner.
    try {
      await this.#emitDurable(draft);
    } catch {
      // Even the minimal terminal could not be published (e.g. a permanently broken host clock).
      // The latch forbids re-entry. Close locally without a fictional timestamp, persistence ACK
      // or fencing loss. Retirement still owes the join and exact lease release below.
      if (this.#terminalDurability === 'pending') this.#terminalDurability = 'uncertain';
      this.#closeStream?.('internal');
    }
    // The terminal was REFUSED (§5) — `#emitDurable` reconciled ownership, found it gone, and `#settleFenced`
    // already tore the run down without writing or delivering anything. Returning stops a loser from freeing
    // the winner's lease row and from firing `#onSettled` a second time.
    if (this.#lostOwnership()) return;
    this.#beginHostRetirement();
  }

  /** Construct terminal data separately from the immediate settled/admission latch. */
  #prepareTerminalDraft(type: 'run:completed' | 'run:failed' | 'run:cancelled'): RunEventDraft {
    const durationMs = Math.max(0, this.#elapsedMs());
    if (type === 'run:completed') {
      return {
        type,
        runId: this.runId,
        outputs: this.#collectOutputs('output'),
        totalTokensUsed: { input: this.#totalInputTokens, output: this.#totalOutputTokens },
        totalCostMicrocents: this.#cumulativeCostMicrocents,
        durationMs,
      };
    } else if (type === 'run:failed') {
      const failure = this.#failure ?? {
        error: { code: 'internal' as const, message: 'the run failed', retryable: false },
      };
      return {
        type,
        runId: this.runId,
        error: {
          ...failure.error,
          ...(failure.nodeId === undefined ? {} : { nodeId: failure.nodeId }),
          correlationId: this.#host.ids.newId(),
        },
        partialOutputs: this.#collectOutputs('completed'),
        // Snapshot the run-wide cost onto the durable terminal (2.S/D-GC, ADR-0045 §5), mirroring run:cancelled
        // below. The root-cause node's node:failed snapshotted the cumulative as of that node; a SIBLING's paid
        // media job abandoned by this failure had its lone estimate addend emitted just above (#emitMediaJobCost,
        // before this terminal), so the cumulative now includes it and the fail-cost is durable here (cost:updated
        // is transient). The checkpoint fold reads cost only from node:completed, so this never affects resume.
        cumulativeCostMicrocents: this.#cumulativeCostMicrocents,
      };
    } else {
      // run:cancelled — snapshot the run-wide cost onto the durable terminal (2.S/D-GC, ADR-0045 §5). A paid
      // media job pending at the cancel had its lone estimate addend emitted just above (#emitMediaJobCost,
      // before this terminal), so the cumulative now includes it and the fail-cost is durable here (cost:updated
      // is transient). run:completed carries the same figure as totalCostMicrocents.
      return { type, runId: this.runId, cumulativeCostMicrocents: this.#cumulativeCostMicrocents };
    }
  }

  /** Fixed fallback for an unstamped terminal; the run identity is reused, not a fresh host id. */
  #terminalPreparationFailure(cancelled: boolean): RunEventDraft {
    if (cancelled)
      return {
        type: 'run:cancelled',
        runId: this.runId,
        cumulativeCostMicrocents: this.#cumulativeCostMicrocents,
      };
    this.#failure ??= {
      error: {
        code: 'internal',
        message: 'the run terminal could not be prepared',
        retryable: false,
      },
    };
    return {
      type: 'run:failed',
      runId: this.runId,
      error: {
        ...this.#failure.error,
        ...(this.#failure.nodeId === undefined ? {} : { nodeId: this.#failure.nodeId }),
        correlationId: this.runId,
      },
      partialOutputs: {},
      cumulativeCostMicrocents: this.#cumulativeCostMicrocents,
    };
  }

  /**
   * Tear the run down as a FENCED loser: disarm everything, close the stream, emit nothing (ADR-0079 §5).
   *
   * **Called directly at each point the loss is discovered, never left to the scheduler.** Handing the job to
   * `#schedule()` looked equivalent and is not: `#step()` returns early only on `#settled`, so a fenced run
   * with nothing runnable — one parked at a gate, or between nodes — simply finds no work, never reaches
   * `#settle`, and leaves the consumer's `for await` hanging forever. §5 promises the opposite in terms.
   *
   * Idempotent, because the two discovery points can overlap: a beat can lose the lease while a write is
   * already failing its fence check, and `#settle` may reach the fenced branch afterwards.
   *
   * The lease is deliberately NOT released here — it belongs to the new owner now, and `release` is scoped to
   * (owner, generation) precisely so a loser on its way down can never free the winner's claim.
   */
  #settleFenced(): void {
    if (this.#fencedSettled) return;
    this.#fencedSettled = true;
    this.#settled = true; // no terminal may be emitted after this point, by any path
    this.#checkpoint = undefined;
    this.#clearBudgetDispatchState();
    this.#stopHeartbeat();
    this.#abortRun();
    // ADR-0085 §8.12 requires the grace window disarmed on a FENCED settle as well as a normal one, and it
    // was not: `#settle` reaches its fenced branch and returns BEFORE its own `#disarmGraceWindow()`. The
    // cost is concrete rather than theoretical — the CLI deliberately does not `unref` a `deadline` timer,
    // and sets `process.exitCode` rather than calling `process.exit`, so a fenced `relavium run` sat idle
    // for the full 10 s after it had finished.
    this.#disarmGraceWindow();
    // **And the node deadlines, for the same reason and by the same measurement.** §8.12's grace-window
    // finding was one instance of a general asymmetry: `#settle` sweeps every timer this run armed, but its
    // fenced branch returns to `#settleFenced` BEFORE reaching that sweep. A node deadline outlives the
    // fenced teardown — it is armed for the node's whole life by design, so a node in flight (a slow
    // provider call, a media park, a gate park) still holds one when the lease is lost. The CLI does not
    // `unref` a `deadline` timer and sets `process.exitCode` rather than calling `process.exit`, so a fenced
    // `relavium run` sat idle for the node's full authored `timeout_ms` — minutes, where the grace leak cost
    // ten seconds.
    for (const vertexId of this.#nodeDeadlineDisarm.keys()) this.#disarmNodeDeadline(vertexId);
    for (const disarm of this.#gateTimers.values()) disarm();
    this.#gateTimers.clear();
    for (const disarm of this.#mediaJobTimers.values()) disarm();
    this.#mediaJobTimers.clear();
    // The same ADR-0074 §3 obligation `#settle` discharges: a `checkPreEgress` awaiting a job that will now
    // never settle would hang forever. This teardown exists to leave nothing behind, and a fenced run is
    // exactly as final as a settled one for anything waiting on it.
    for (const nodeId of this.#pendingMediaJobs.keys()) {
      this.#budgetGovernor?.clearLegacyMediaJob(nodeId);
    }
    this.#pendingMediaJobs.clear();
    this.#disarmRunTimeout();
    this.#closeStream?.();
    this.#beginHostRetirement();
  }

  /** Wake provisional departure on actual entry/completion, never on a polling microtask. */
  #wakeDeparture(): void {
    const waiters = [...this.#departureWaiters];
    this.#departureWaiters.clear();
    for (const wake of waiters) wake();
  }

  #departureActivity(): { readonly promise: Promise<void>; readonly dispose: () => void } {
    let wake!: () => void;
    const promise = new Promise<void>((resolve) => {
      wake = resolve;
    });
    this.#departureWaiters.add(wake);
    return {
      promise,
      dispose: () => {
        this.#departureWaiters.delete(wake);
      },
    };
  }

  /** A queued callback belongs to this execution, including after its timer was disarmed. */
  #runTimerActor(operation: () => Promise<void>): void {
    if (this.#retiringHost || this.#publishingDispatchHold || this.#dispatchHoldPublished) return;
    void this.#hostWork
      .invoke(() => {
        if (this.#retiringHost) return Promise.resolve();
        return operation();
      })
      .catch((error: unknown) => this.#timerActorFailed(error));
  }

  #timerActorFailed(error: unknown): void {
    this.#effectHealth.observeFailure(error);
    if (this.#settled || this.#retiringHost) return;
    this.#failure ??= {
      error: {
        code: 'internal',
        message: 'a run-owned timer operation failed',
        retryable: false,
      },
    };
    this.#abortRun();
    this.#schedule();
  }

  #beginParkAfterReceipts(): void {
    if (this.#parkingWork !== undefined || this.#retiringHost) return;
    const current = this.#parkAfterReceipts();
    this.#parkingWork = current;
    void current.then(
      () => {
        if (this.#parkingWork === current) this.#parkingWork = undefined;
        this.#wakeDeparture();
      },
      (error: unknown) => {
        if (this.#parkingWork === current) this.#parkingWork = undefined;
        this.#effectHealth.observeFailure(error);
        this.#wakeDeparture();
      },
    );
  }

  #assertDeparturePrimary(): EventStreamDeliveryState {
    const state = this.#readPrimary?.();
    if (
      this.#eventConsumption !== 'iterated' ||
      state === undefined ||
      state.hasGap ||
      state.abandoned
    ) {
      throw new EngineStateError(
        'invalid_departure',
        'paused departure requires an intact primary reader',
        {
          runId: this.runId,
        },
      );
    }
    return state;
  }

  #sameDeparturePause(generation: number, resolvedGates: number): boolean {
    // Running work owes its outcome even without a primary. Demand consumption authority only
    // after establishing that this is the unchanged pause we could actually detach from.
    if (
      generation <= 0 ||
      this.#pauseGeneration !== generation ||
      !this.#pauseEpisode ||
      this.#resolvedGates.size !== resolvedGates ||
      this.#countRunning() !== 0 ||
      this.#cancelling ||
      this.#failure !== undefined ||
      this.#abort.signal.aborted
    )
      return false;
    const primary = this.#assertDeparturePrimary();
    // Receipt publications do not begin a new pause episode. The original pause must have been
    // consumed, and the CURRENT cursor must be drained, including successful late money receipts.
    return (
      primary.publishedCount >= this.#pausePublication &&
      primary.deliveredCount === primary.publishedCount
    );
  }

  #finalDeparture(kind: 'closed' | 'detached'): RunDeparture {
    return Object.freeze({
      kind,
      moneyDurability:
        this.#money.durabilityBroken || this.#budgetGovernor?.conservativeDurabilityBroken === true
          ? 'uncertain'
          : 'durable',
      effectNeedsAttention: this.#effectHealth.needsAttention,
    });
  }

  /** Due actions keep their existing outcome paths; no fresh poll/provider call repairs departure. */
  #serviceDepartureDeadline(): boolean {
    if (this.#publishingDispatchHold || this.#dispatchHoldPublished) return false;
    const now = Date.parse(this.#host.clock.now());
    if (this.#settled || this.#retiringHost || this.#abort.signal.aborted) return false;
    const timeout = this.#plan.timeoutMs;
    if (timeout !== undefined && now >= this.#startEpochMs + timeout) {
      this.#runTimerActor(() => this.#onRunTimeout(timeout));
      return true;
    }
    for (const [id, started] of this.#nodeDeadlineStartMs) {
      const vertex = this.#plan.vertices.get(id);
      const status = this.#states.get(id)?.status;
      const bound = vertex?.config.kind === 'agent' ? vertex.config.node.timeout_ms : undefined;
      if (
        vertex !== undefined &&
        bound !== undefined &&
        status !== undefined &&
        !SETTLED.has(status) &&
        now >= this.#startEpochMs + started + bound
      ) {
        // This path services the clock directly; the host has not fired/removed its timer.
        this.#disarmNodeDeadline(id);
        this.#runTimerActor(() => this.#onNodeDeadline(vertex, bound));
        return true;
      }
    }
    for (const [id, gate] of this.#pendingGates) {
      if (
        !this.#resolvedGates.has(id) &&
        !this.#timingOutGates.has(id) &&
        gate.expiresAt !== undefined &&
        gate.timeoutAction !== undefined &&
        now >= Date.parse(gate.expiresAt)
      ) {
        const action = gate.timeoutAction;
        this.#runTimerActor(() => this.#onGateTimeout(id, gate.vertexId, action));
        return true;
      }
    }
    for (const [id, job] of this.#pendingMediaJobs) {
      if (now > Date.parse(job.deadlineAt)) {
        this.#runTimerActor(() => this.#expireDepartureMedia(id, job));
        return true;
      }
    }
    return false;
  }

  async #expireDepartureMedia(id: string, job: ParkedMediaJob): Promise<void> {
    if (this.#settled || this.#retiringHost || this.#pendingMediaJobs.get(id) !== job) return;
    const vertex = this.#plan.vertices.get(id);
    if (vertex === undefined) {
      this.#emitMediaJobCost(id, job);
      this.#clearMediaJob(id);
      this.#schedule();
      return;
    }
    await this.#settleMediaJobFailed(vertex, job, {
      code: 'provider_unavailable',
      message: `media job '${job.jobId}' exceeded its deadline (${job.deadlineAt})`,
      retryable: true,
    });
  }

  #armQuiescingMediaDeadline(id: string, job: ParkedMediaJob): void {
    if (!this.#quiescing || this.#retiringHost || this.#quiescingMediaDeadlines.has(id)) return;
    // Existing media expiry is strictly past deadlineAt. Preserve it rather than polling at equality.
    const remaining = Math.max(
      0,
      Date.parse(job.deadlineAt) + 1 - Date.parse(this.#host.clock.now()),
    );
    const disarm = armLongTimer(
      remaining,
      () => {
        this.#quiescingMediaDeadlines.delete(id);
        if (!this.#quiescing || this.#retiringHost || this.#pendingMediaJobs.get(id) !== job)
          return;
        this.#runTimerActor(async () => {
          if (Date.parse(this.#host.clock.now()) > Date.parse(job.deadlineAt)) {
            await this.#expireDepartureMedia(id, job);
          } else this.#armQuiescingMediaDeadline(id, job);
        });
      },
      (ms, fire) => this.#armHostTimer(ms, fire, 'deadline'),
    );
    if (!this.#quiescing || this.#retiringHost || this.#pendingMediaJobs.get(id) !== job) disarm();
    else this.#quiescingMediaDeadlines.set(id, disarm);
  }

  #suspendMediaPolls(): void {
    const timers = [...this.#mediaJobTimers.values()];
    this.#mediaJobTimers.clear();
    for (const disarm of timers) disarm();
    for (const [id, job] of this.#pendingMediaJobs) this.#armQuiescingMediaDeadline(id, job);
  }

  #clearQuiescingMediaDeadlines(): void {
    const timers = [...this.#quiescingMediaDeadlines.values()];
    this.#quiescingMediaDeadlines.clear();
    for (const disarm of timers) disarm();
  }

  #disarmPausedTimers(keepHeartbeat = false): void {
    if (!keepHeartbeat) this.#stopHeartbeat();
    this.#disarmRunTimeout();
    this.#disarmGraceWindow();
    for (const id of [...this.#nodeDeadlineDisarm.keys()]) this.#disarmNodeDeadline(id);
    const gates = [...this.#gateTimers.values()];
    this.#gateTimers.clear();
    for (const disarm of gates) disarm();
    const polls = [...this.#mediaJobTimers.values()];
    this.#mediaJobTimers.clear();
    for (const disarm of polls) disarm();
    this.#clearQuiescingMediaDeadlines();
  }

  #restoreAttachedTimers(): void {
    if (this.#publishingDispatchHold || this.#dispatchHoldPublished) return;
    if (this.#settled || this.#retiringHost || this.#abort.signal.aborted) return;
    if (
      this.#runTimeoutDisarm === undefined &&
      (!activeTextProfile(this.#catalogAdmissionVersion) || this.#markedStarterStamped)
    )
      this.#armRunTimeout();
    for (const [id, gate] of this.#pendingGates) {
      if (
        !this.#gateTimers.has(id) &&
        !this.#resolvedGates.has(id) &&
        !this.#timingOutGates.has(id)
      ) {
        this.#reArmGateDeadline({
          gateId: id,
          nodeId: gate.vertexId,
          isBudgetGate: gate.isBudgetGate,
          ...this.#gateDeadline(gate),
        });
      }
    }
    for (const [id, state] of this.#states) {
      const vertex = this.#plan.vertices.get(id);
      if (vertex !== undefined && (state.status === 'running' || state.status === 'paused'))
        this.#armNodeDeadline(vertex);
    }
    for (const id of this.#pendingMediaJobs.keys()) this.#armMediaPoll(id);
  }

  /** Only this execution owns the pause episode, primary cursor and final host-safe claim. */
  async #depart(): Promise<RunDeparture> {
    const generation = this.#pauseGeneration;
    const resolvedGates = this.#resolvedGates.size;
    this.#quiescing = true;
    this.#suspendMediaPolls();
    try {
      for (;;) {
        if (this.#settled) {
          this.#beginHostRetirement();
          await this.#hostRetirement;
          return this.#finalDeparture(this.#recoveryDetached ? 'detached' : 'closed');
        }
        if (!this.#sameDeparturePause(generation, resolvedGates)) return { kind: 'continue' };
        if (this.#serviceDepartureDeadline()) continue;
        // Subscribe before observing idle: a completion between the observation and await cannot vanish.
        const activity = this.#departureActivity();
        try {
          if (!this.#hostWork.isIdle || this.#publishingPauses !== 0) {
            await activity.promise;
            continue;
          }
        } finally {
          activity.dispose();
        }
        await this.#parkingWork;
        await this.#money.waitForWrites();
        await this.#deliveryTail;
        if (this.#settled) continue;
        if (!this.#sameDeparturePause(generation, resolvedGates)) return { kind: 'continue' };
        if (
          !this.#hostWork.isIdle ||
          this.#publishingPauses !== 0 ||
          this.#serviceDepartureDeadline()
        )
          continue;
        // Relinquish the exact claim while cancellation and due deadlines are still admitted.
        const fence = this.#park();
        if (fence !== undefined) {
          await this.#releaseLeaseRow(fence);
          continue;
        }
        this.#disarmPausedTimers();
        // Cleanup ports and the clock can reenter; the final synchronous claim must recheck them too.
        if (this.#settled) continue;
        if (!this.#sameDeparturePause(generation, resolvedGates)) return { kind: 'continue' };
        if (
          !this.#hostWork.isIdle ||
          this.#publishingPauses !== 0 ||
          this.#serviceDepartureDeadline()
        )
          continue;
        if (this.#settled) continue;
        if (!this.#sameDeparturePause(generation, resolvedGates) || !this.#hostWork.isIdle)
          return { kind: 'continue' };
        this.#retiringHost = true;
        this.#onDetached(this.runId);
        this.#closeStream?.();
        return this.#finalDeparture('detached');
      }
    } finally {
      this.#quiescing = false;
      this.#clearQuiescingMediaDeadlines();
      if (!this.#retiringHost && !this.#settled) this.#restoreAttachedTimers();
    }
  }

  /** Outcome publication stays bounded; raw/child/entered host work has its own unbounded join. */
  #beginHostRetirement(): void {
    if (this.#hostRetirement !== undefined) return;
    this.#hostRetirement = this.#retireHostWhenQuiet();
  }

  async #retireHostWhenQuiet(): Promise<void> {
    do {
      await this.#hostWork.join();
      await this.#money.waitForWrites();
      await this.#deliveryTail;
    } while (!this.#hostWork.isIdle);
    // No raw/child authority remains. Stop future callbacks in this synchronous turn, then join the
    // exact release. An entered heartbeat was itself registered and therefore already completed.
    this.#clearQuiescingMediaDeadlines();
    this.#retiringHost = true;
    this.#stopHeartbeat();
    await this.#parkingWork;
    if (this.#ownership === 'held') await this.#releaseOwnership();
    if (this.#recoveryDetached) this.#onDetached(this.runId);
    else this.#onSettled(this.runId);
    this.#wakeDeparture();
  }

  /** An ordinary pause relinquishes its claim only after its admitted receipts become idle. */
  async #parkAfterReceipts(): Promise<void> {
    await this.#hostWork.join();
    await this.#deliveryTail;
    if (
      this.#settled ||
      !this.#pauseEpisode ||
      this.#countRunning() !== 0 ||
      this.#pendingMediaJobs.size !== 0 ||
      this.#publishingPauses !== 0 ||
      !this.#hostWork.isIdle
    )
      return;
    const fence = this.#park();
    if (fence !== undefined) await this.#releaseLeaseRow(fence);
  }

  /** Stop beating and give the lease back — the run is over, one way or another (ADR-0079 §4). */
  async #releaseOwnership(): Promise<void> {
    const fence = this.#ownership === 'held' ? this.#fence : undefined;
    this.#stopHeartbeat();
    // `done` is terminal, and it is load-bearing: without it a post-terminal write would re-acquire the row
    // this just released (`acquire` computes `(current?.generation ?? 0) + 1` over a deleted row), inserting
    // a `run_leases` row nothing will ever release.
    this.#ownership = 'done';
    if (fence !== undefined) await this.#releaseLeaseRow(fence);
  }

  /**
   * Drop the ownership CLAIM synchronously, returning the fence whose row still needs deleting.
   *
   * Called only after registered actors/receipts become quiet. Keep the fence for guarded late
   * writes and scope the subsequent row deletion to that exact generation (ADR-0103/ADR-0079).
   */
  #park(): RunFence | undefined {
    if (this.#ownership !== 'held') return undefined;
    this.#stopHeartbeat();
    this.#ownership = 'parked';
    return this.#fence; // deliberately retained — see the `#fence` docblock
  }

  /** Delete the lease row for `fence`. Scoped to `(ownerId, generation)`, so it can never steal a successor. */
  async #releaseLeaseRow(fence: RunFence): Promise<void> {
    try {
      await this.#host.runLeases.release(this.runId, fence);
    } catch {
      // A release that cannot be written leaves the lease to expire on its own TTL — slower, never wrong.
    }
  }

  // --- readiness, skip-propagation, edges -----------------------------------------------------

  #allDepsSettled(vertex: PlanVertex): boolean {
    for (const dep of vertex.dependencies) {
      const state = this.#states.get(dep);
      if (state === undefined || !SETTLED.has(state.status)) {
        return false;
      }
    }
    return true;
  }

  /** Skip-propagate to a fixpoint; return the vertices newly skipped this call (the caller emits them). */
  #propagateSkips(): Array<{ readonly id: string; readonly reason: NodeSkippedReason }> {
    const skipped: Array<{ id: string; reason: NodeSkippedReason }> = [];
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, state] of this.#states) {
        if (state.status !== 'pending') {
          continue;
        }
        const vertex = this.#plan.vertices.get(id);
        if (
          vertex === undefined ||
          !this.#allDepsSettled(vertex) ||
          hasLiveRoute(vertex, this.#plan, this.#states)
        ) {
          continue;
        }
        state.status = 'skipped'; // all deps settled and every in-edge is dead → unreachable
        skipped.push({ id, reason: this.#skipReason(vertex) });
        changed = true;
      }
    }
    return skipped;
  }

  /** Why a vertex was skipped: a completed `condition` dependency routed away from it, else an upstream
   *  dependency was itself skipped/failed (so this vertex is unreachable). */
  /**
   * Precedence (deliberate): a vertex is `branch_not_taken` if **any** dependency is a *completed*
   * `condition` (one that ran and routed away from it) — that is the most specific, actionable cause.
   * Only when no such dependency exists is the skip attributed to `upstream_unreachable` (a dead in-edge
   * from a skipped/failed upstream). So a node downstream of both a taken-away condition and an
   * unreachable upstream reports `branch_not_taken`.
   */
  #skipReason(vertex: PlanVertex): NodeSkippedReason {
    for (const dep of vertex.routingDependencies ?? vertex.dependencies) {
      const depVertex = this.#plan.vertices.get(dep);
      if (depVertex?.type === 'condition' && this.#states.get(dep)?.status === 'completed') {
        return 'branch_not_taken';
      }
    }
    return 'upstream_unreachable';
  }

  /** How many vertices are currently executing — derived from status, the single source of truth. */
  #countRunning(): number {
    let running = 0;
    for (const state of this.#states.values()) {
      if (state.status === 'running') {
        running += 1;
      }
    }
    return running;
  }

  #allSettled(): boolean {
    for (const state of this.#states.values()) {
      if (!SETTLED.has(state.status)) {
        return false;
      }
    }
    return true;
  }

  // --- helpers --------------------------------------------------------------------------------

  #completedOutputs(): ReadonlyMap<string, unknown> {
    const outputs = new Map<string, unknown>();
    for (const [id, state] of this.#states) {
      if (state.status === 'completed') {
        outputs.set(id, state.output);
      }
    }
    return outputs;
  }

  #collectOutputs(mode: 'output' | 'completed'): Record<string, unknown> {
    // Null-prototype: keys are vertex ids (kebab grammar excludes `__proto__`, so not reachable), but
    // a null-proto accumulator keeps the engine's output projections consistent with the 1.P handlers.
    const outputs: Record<string, unknown> = { __proto__: null };
    for (const [id, state] of this.#states) {
      if (state.status !== 'completed') {
        continue;
      }
      if (mode === 'output' && this.#plan.vertices.get(id)?.type !== 'output') {
        continue;
      }
      outputs[id] = state.output ?? null;
    }
    return outputs;
  }

  /**
   * @param deliver false when the fold must still happen but the event must not reach subscribers — a
   * straggler's `cost:updated` after the terminal. See the call site for why the two are separable.
   */
  #nodeEmit(event: NodeStreamEvent, deliver = true): void {
    const runId = this.runId;
    // The non-cost cases all pass through with only the correlation key added — `{ ...event, runId }`
    // distributes the object spread over the case-narrowed union, so a shared fallthrough body keeps
    // each member's required fields (no cast). `cost:updated` is the one exception: the engine owns the
    // run-wide `cumulativeCostMicrocents` (a per-node executor cannot know it), so it is recomputed here
    // authoritatively rather than passed through.
    switch (event.type) {
      // `agent:tool_call` passes through without being recorded here: the node's `toolActivity` takes a call when it STARTS
      // (`ctx.onToolStart`), because this event is emitted only after the dispatch returned and is dropped once the node is no
      // longer live — a call still running at a deadline would leave no trace (ADR-0140 §4). Counting it here too would count it twice.
      case 'agent:token':
      case 'agent:reasoning':
      case 'agent:file_patch_proposed':
      case 'agent:tool_call':
        this.#bus.emit({ ...event, runId });
        return;
      // The result is what PAIRS with the call the start hook recorded (ADR-0140 §4). It is recorded AFTER the emit,
      // so the trace holds only what was delivered, and the emit's own order is untouched. The duration is the one the
      // turn measured around the registry's dispatch and put on the result event: the two events are emitted back to
      // back AFTER the dispatch returned, so the engine's clock at emit time sees nothing of it (the tracker has no
      // clock for that reason).
      case 'agent:tool_result':
        this.#bus.emit({ ...event, runId });
        this.#toolActivity.recordResult(
          event.nodeId,
          event.toolId,
          event.success,
          event.durationMs,
          event.offlineExit,
        );
        return;
      case 'cost:updated':
        if (event.priced === false) this.#cumulativeUnpricedCalls++;
        // The FOLD is unconditional: it is what keeps `#cumulativeCostMicrocents` a truthful record of money
        // the provider actually took, and what `TurnMoneyPort.record` stamps onto the durable ledger row.
        this.#cumulativeCostMicrocents += event.costMicrocents;
        this.#budgetGovernor?.updateCost(this.#cumulativeCostMicrocents);
        // The DELIVERY is not: a straggler must not re-announce a total the terminal already published.
        if (deliver) {
          // Workflow completion belongs to the actual ledger ACK. Keep exact invocation authority
          // on the private money port, not on this earlier live observation (sessions use a direct ACK).
          const observation = { ...event };
          delete observation.invocation;
          this.#bus.emit({
            ...observation,
            runId,
            cumulativeCostMicrocents: this.#cumulativeCostMicrocents,
            usageCoverage: this.#usageCoverage.snapshot().coverage,
            cumulativeUnpricedCalls: this.#cumulativeUnpricedCalls,
          });
        }
        return;
      default: {
        // Exhaustiveness guard over `NodeStreamEvent` (`InNodeEventType`): a future in-node event must add a
        // case above, not silently fall through here. EA6 (`agent:reasoning`) added a member that this bare
        // switch had dropped — the `never` assignment makes the next such omission a compile error, not a
        // silent run-path drop of an event the session path still emitted.
        const exhaustive: never = event;
        return exhaustive;
      }
    }
  }

  /**
   * Await BOTH money chains at a node boundary — the conservative commitments (ADR-0074 §2) and the realized
   * ledger (ADR-0077 §4). Named for the join rather than for the commitments it once awaited alone: since
   * ADR-0077 this is the single barrier fronting `MoneyDurability`, and `#flushBudgetCommitments` read as
   * though the ledger were still someone else's to await. (The host-supplied
   * `AgentSessionDeps.flushBudgetCommitments` keeps that name and is correct — the SESSION path has no
   * realized ledger to join, because its per-attempt increment is already written synchronously.)
   *
   * **The await is the substance.** `#emitDurable` resolves only after `persistEvent` has settled (its `await
   * settled` at the end), so waiting here means a commitment made inside the attempt is on disk — or has already
   * failed the run — before the node reaches any boundary. Without it the node could settle while the write was
   * still in flight, and a crash in that window loses money the provider may have billed.
   *
   * Ordinary delivery remains total for store faults. Its private per-append acknowledgement makes
   * the money bridge reject missing persistence even when the run already had a failure or lost its
   * ownership. Both chains retain sticky failure state independently of their consume-once join errors.
   */
  async #joinMoneyDurability(nodeId?: string): Promise<void> {
    // **Barrier B3 (ADR-0077)** — and it is now the SINGLE join for both money chains. The old
    // `if (governor === undefined) return;` is gone: it was one of §5's three barrier holes, because a run
    // without a budget has no conservative commitments but does have a realized ledger, and returning early
    // left that ledger started and never joined — exactly the fire-and-forget state ADR-0076 exists to remove.
    // `MoneyDurability.join()` fronts both, so there is no supported way to await half the money.
    try {
      await this.#money.join();
    } catch (error) {
      this.#failMoneyDurability(error, nodeId);
    }
  }

  /**
   * Record a money-durability failure against the node whose write actually broke, and abort.
   *
   * Shared by B3's own catch and by `#runAttempt`'s catch-all, and the second caller is why it is a method:
   * barriers B1 and B2 live INSIDE the turn, so their throw arrives as a bare `LedgerDurabilityError` /
   * `CommitmentDurabilityError` that the catch-all used to flatten. See the note at that call site for when
   * that path is actually reached — it is narrower than it looks.
   *
   * `??=` throughout: a sibling's already-recorded root cause always wins, which is also why this is usually
   * a no-op on the ordinary path (`#emitDurable` has already set `#failure` from the same fault).
   */
  #failMoneyDurability(error: unknown, nodeId?: string): void {
    // Attribute it to the node whose write actually failed, not to whichever node reached this barrier
    // first — under a `fan_out` both branches await the same chain link, so the first to flush may have made no
    // commitment at all. Falls back to this node when the error carries no owner.
    const ledger = isLedgerDurabilityError(error);
    const owner =
      error instanceof CommitmentDurabilityError || ledger ? (error.nodeId ?? nodeId) : nodeId;
    this.#failure ??= {
      ...(owner === undefined ? {} : { nodeId: owner }),
      error: {
        code: 'internal',
        // The cause is deliberately NOT in the message: a durable-write failure can carry a filesystem path, and
        // a user-facing `run:failed` message must not. It survives on the error's `cause` for a host that
        // narrows on the class — which is the only carrier, since this path has no store to log it. The two
        // messages are distinct because the remedies differ: an estimate that could not be recorded leaves the
        // cap conservative, while a realized charge that could not be recorded leaves it UNDERSTATED.
        message: ledger
          ? 'a realized provider charge could not be made durable'
          : 'a conservative budget commitment could not be made durable',
        retryable: false,
      },
    };
    this.#abortRun();
  }

  #emitDurable(
    draft: RunEventDraft,
    opts?: {
      readonly handOff?: boolean;
      /** Only an already-incurred money append can use the retained terminal claim. */
      readonly receipt?: boolean;
    },
  ): Promise<DurableAppendAcknowledgement> {
    return this.#hostWork.invoke(async () => {
      // Media preparation stays outside the append queue (ADR-0078). A host operation that has
      // not produced a durable-safe draft must not reserve a sequence or hold up a terminal.
      let durable: RunEventDraft;
      try {
        durable = await this.#deInlineDraft(draft);
      } catch (error) {
        // Non-terminal preparation errors reach the existing outcome/begin backstops. A terminal
        // must still settle with a byte-free payload rather than leak media or leave the run open.
        if (!TERMINAL_TYPES.has(draft.type)) throw error;
        durable = stripTerminalMediaPayload(draft);
      }
      // Reserve synchronously after preparation. Coverage is read only after the predecessor's
      // append, accounting fold and delivery, so an older queued draft cannot erase uncertainty.
      const prior = this.#deliveryTail;
      const settled = this.#writeDurable(durable, opts, prior);
      this.#deliveryTail = settled.then(
        () => undefined,
        () => undefined,
      );
      return await settled;
    });
  }

  async #writeDurable(
    durable: RunEventDraft,
    opts:
      | {
          readonly handOff?: boolean;
          /** Only an already-incurred money append can use the retained terminal claim. */
          readonly receipt?: boolean;
        }
      | undefined,
    prior: Promise<void>,
  ): Promise<DurableAppendAcknowledgement> {
    await prior;
    const handOff = opts?.handOff === true;
    // **`CR-32`'s durable-event bound, and the terminal is exempt.** A run that cannot publish its terminal
    // is worse in every way than one that wrote an oversized final event: the stream never closes, the lease
    // is never released, and no surface can tell whether the run finished. ADR-0078 §6 draws the same line
    // for a store fault. A non-terminal breach is safe to refuse precisely because refusing it fails the run,
    // which produces a terminal.
    //
    // Thrown rather than returned: this method's callers already route a non-terminal fault to the
    // `#onOutcome` / `#begin` backstops that map it to a single `run:failed`, which is exactly the handling
    // an oversized event needs and is the same path the media de-inline failure takes.

    // Persist the boundary/terminal event, then deliver (ADR-0036 persist-before-deliver, so a crash
    // can never re-run a completed node or lose its output). This method is **total for store faults**, with
    // TWO deliberate exceptions, both of which re-throw to the #onOutcome/#begin backstops for a NON-terminal
    // event and are exempt for a terminal: media preparation in #emitDurable and `CR-32`'s
    // durable-event size bound (below, after the de-inline). A store fault
    // must neither break the exactly-one-terminal-event invariant nor escape as an unhandled rejection
    // out of the fire-and-forget `#loop`. So the `sequenceNumber` is assigned once at the single
    // authoritative point (`next`), and an admitted event is delivered even on a store fault. Ownership
    // loss can refuse a terminal; an unacknowledged terminal refuses every later ask (ADR-0103). Neither
    // refusal is a persistence ACK. On a persist failure of a
    // **non-terminal** event we additionally fail the run (we must never report progress the durable
    // log lacks); a terminal whose write fails is still delivered in-process, and `reconcile()` repairs
    // the durable record on restart.
    //
    // DELIVERY IS ORDERED BY sequenceNumber, not by persist-resolution order. The tail was reserved
    // after media preparation and joined above. Coverage stamping, sequence assignment, append
    // and delivery belong to that same slot. In particular, a queued node lifecycle event cannot
    // capture complete coverage before a predecessor's pending write receives its ACK.
    // **The tail serializes the ASK, the WRITE and the DELIVERY** (ADR-0078 §1) — it
    // once serialized delivery only, with each `persistEvent` started before the previous was joined, and
    // "persists stay concurrent" is the sentence ADR-0078's Context quotes as the defect. The counter still
    // advances only on a successful next(), and preparation failure does not block the next reserved slot.
    // Without the tail, two concurrent leaf nodes under an ASYNC store (1.R SQLite, cloud) could resolve
    // out of order — delivering a later node:completed (or the terminal) first, closing the stream, and
    // dropping the earlier event (a gap-free / no-drop violation). InMemoryRunStore resolves
    // synchronously, which masks it; the seam exists precisely so an async store plugs in.
    //
    durable = {
      ...durable,
      // An actual receipt retains its captured sum; other events expose the current known sum.
      cumulativeCostMicrocents: durable.cumulativeCostMicrocents ?? this.#cumulativeCostMicrocents,
      cumulativeUnpricedCalls: this.#cumulativeUnpricedCalls,
      ...(!durable.type.startsWith('cost:')
        ? { usageCoverage: this.#usageCoverage.snapshot().coverage }
        : {}),
    };
    // **`CR-32`'s durable-event bound, measured on the DE-INLINED draft.** Measuring `draft` here was the
    // same mistake as measuring a node's raw output: an in-flight media part is base64 until this point and
    // a `media://` handle after it, so the pre-de-inline size is not the size anything writes or receives.
    //
    // A terminal is exempt. A run that cannot publish its terminal is worse in every way than one that wrote
    // an oversized final event — the stream never closes, the lease is never released, and no surface can
    // tell whether the run finished. ADR-0078 §6 draws the same line for a store fault. A non-terminal
    // breach is safe to refuse because refusing it fails the run, which produces a terminal; it is thrown so
    // the `#onOutcome` / `#begin` backstops map it to a single `run:failed`, the same path a de-inline
    // failure takes.
    const sizeBreach = measureDraft(durable.type, durable, TERMINAL_TYPES.has(durable.type));
    if (sizeBreach !== undefined) {
      throw new RunLoopInvariantError('event_too_large', describeBreach(sizeBreach));
    }

    const producer =
      durable.type === 'node:completed'
        ? this.#plan.vertices.get(durable.nodeId)?.config
        : undefined;
    const required = producer?.kind === 'agent' && producer.node.require_answer === true;
    let event: RunEvent;
    try {
      event = this.#bus.next(durable, required);
    } catch (error) {
      if (!TERMINAL_TYPES.has(durable.type)) throw error;
      // next() advances only after successful stamping/validation. Retry this still-unstamped
      // terminal once with fixed data, before any append or delivery. Never retry persistence,
      // replay accounting, fabricate a timestamp or classify a broken clock as a fencing loss.
      // If stamping still fails, #settle closes the stream locally and reports uncertainty.
      durable = this.#terminalPreparationFailure(durable.type === 'run:cancelled');
      event = this.#bus.next(durable);
    }
    if (activeTextProfile(this.#catalogAdmissionVersion) && event.type === 'run:started') {
      // Start the marked workflow clock at the exact starter stamp, even while
      // the durable acknowledgement is pending. Dispatch still requires its ACK.
      this.#markedStarterStamped = true;
      this.#startEpochMs = Date.parse(event.timestamp);
      this.#v2AdmissionClockMs = this.#startEpochMs;
      this.#armRunTimeout();
    }
    // Retention follows the ordered writer's acknowledgement below. A numbered event alone is not
    // evidence this process still owns the run: a CAS pin may finish after another owner settles it.
    // NOTE: the terminal media reclaim used to sit here, before the write. It now runs only after the
    // terminal's persist SUCCEEDS — see the write below (ADR-0078 §1 re-timing ADR-0042 §4).
    const terminal = TERMINAL_TYPES.has(event.type);
    // A reviewed tree cannot delegate terminal repair to generic startup.
    // Pin its live terminal to the same head as all other owned writes.
    const guarded =
      !terminal ||
      (this.#catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition &&
        this.#markedBarrierPersisted);
    // This closure's branch count is NOT extractable, and the reason is written throughout it:
    // every branch below is an ORDERING guarantee relative to `await prior` and the persist. Moving any of
    // them into a helper inserts a microtask hop at exactly the point the comments below record as having
    // reordered the log once already, and the `held`/`unclaimed` fast path exists specifically to AVOID that
    // hop. A metric is not worth re-opening the race this function was written to close (CR-10, CR-92).
    const settled = (async (): Promise<DurableAppendAcknowledgement> => {
      // This check precedes ownership reconciliation and head mutation: neither a recovered store nor
      // a retained claim can make a later receipt poison original terminal-outbox recovery (ADR-0103).
      if (this.#terminalAppendFailure !== undefined) {
        return { kind: 'refused', cause: this.#terminalAppendFailure.cause };
      }
      if (this.#terminalDurability === 'durable' && opts?.receipt !== true) {
        return { kind: 'refused' };
      }
      let acknowledgement: DurableAppendAcknowledgement;
      // Read after ownership is reconciled below (a reclaim there sets the head), and kept for the catch.
      let reclaimedHead: number | undefined;
      let writeFence: RunFence | undefined;
      try {
        // **Ownership is reconciled HERE, and only here.** `#emitDurable` is the run's single durable
        // writer, so every path that can write after a gate park — a cooperative cancel, a gate deadline,
        // the run-level `timeout_ms`, the skip-propagation sweep — is covered by one check instead of a
        // guard per call site that the next path added would silently miss. It sits after `await prior`
        // and inside the region deliberately: it must read the state the previous write left, and two
        // concurrent emits must not both acquire, since a same-owner acquire is a RENEWAL that bumps the
        // generation and the loser would then persist under a fence the winner had already moved.
        // The `held`/`unclaimed` fast path is taken WITHOUT awaiting, and that is not a micro-optimisation.
        // Awaiting unconditionally inserts a microtask between `await prior` and the persist, which reordered
        // ADR-0077's money-durability barrier: the emit's own catch began winning the race to set `#failure`,
        // so a rejected ledger write was attributed to "a durable run-event write failed" instead of the
        // cancellation that actually stopped the run. Only the states that genuinely need I/O suspend.
        const settledClaim = this.#ownership === 'held' || this.#ownership === 'unclaimed';
        if (!settledClaim && !(await this.#authorizeWrite())) {
          // Refused. A TERMINAL is not delivered either: `handle.subscribe` observers outlive the stream
          // close, and telling them the run ended is §5's "durable lie" in delivered form.
          if (!terminal) this.#deliverDurableAsk(event, false);
          return { kind: 'refused' };
        }
        // Derive the head at append time, after the predecessor's ACK. A guarded failed ask still
        // advances the expectation so the next ordinary append fails closed (ADR-0078). A terminal
        // remains exempt from that guard so it can end a log with an earlier hole; only its ACK advances
        // the head. An unacknowledged terminal instead selects the sticky refusal above.
        const expectedLastSequenceNumber = this.#lastAskedSequenceNumber;
        if (guarded) this.#lastAskedSequenceNumber = event.sequenceNumber;
        // A terminal is exempt from the APPEND guard (ADR-0078 §2) but NOT from the fence: a process that
        // has been taken over must not write the run's terminal either — that is the whole of ADR-0079 §5.
        // The two claims are independent fields precisely so this asymmetry is expressible.
        //
        // **Except under an unproven re-take** ({@link #reclaimedHead}): a terminal is then guarded against
        // the last sequence this process asked for at its park. After a park another process may have moved the log and
        // released, and the fresh fence cannot see that; this head check is what does. Not the live
        // `#lastAskedSequenceNumber` (a failed ask of this process's own has moved it on, and must not keep
        // its terminal from landing) but the value `#reclaim` captured, which was the last sequence asked.
        reclaimedHead = this.#reclaimedHead;
        writeFence = this.#fence;
        const headGuard = guarded ? expectedLastSequenceNumber : reclaimedHead;
        await this.#host.store.persistEvent(event, {
          ...(headGuard === undefined ? {} : { expectedLastSequenceNumber: headGuard }),
          ...(writeFence === undefined ? {} : { fence: writeFence }),
        });
        acknowledgement = { kind: 'persisted' };
        // The log was where this process left it and the claim is held: the re-take is proven.
        this.#reclaimedHead = undefined;
        if (terminal) {
          this.#lastAskedSequenceNumber = event.sequenceNumber;
          this.#terminalDurability = 'durable';
        }
      } catch (writeError) {
        acknowledgement = { kind: 'failed', cause: writeError };
        if (terminal) this.#terminalAppendFailure = { cause: writeError };
        // **A FENCE rejection is not a store fault, and must not be treated as one (ADR-0079 §5).** Another
        // process owns the run now. This one stops: it does not fail the run, does not write a terminal, and
        // does not hand the terminal to the outbox — the run's real outcome belongs to the new owner, and
        // recording anything here would be a durable lie about somebody else's run.
        //
        // **…and nor is a stale head under an unproven re-take** ({@link #reclaimedHead}, the stale gate
        // card). The log moved past the last sequence this process asked for at its park, so another process resumed the
        // run while it was parked: the same loss, discovered by the append guard because the fence was fresh.
        // Unlike a fence refusal the lease row is THIS process's — it re-took a vacant lease — so it is handed
        // back by its exact fence (a no-op if anyone else holds it now), or the next resume waits out a TTL.
        const movedSincePark =
          reclaimedHead !== undefined &&
          isAppendConflictError(writeError) &&
          writeError.actualLastSequenceNumber !== reclaimedHead;
        const duplicateStarter = event.type === 'run:started' && isAppendConflictError(writeError);
        if (duplicateStarter) {
          // This execution did not establish the run. A terminal or outbox
          // record would settle another execution's history.
          this.#loseOwnership();
          return acknowledgement;
        }
        if (isLeaseFencedError(writeError) || movedSincePark) {
          this.#loseOwnership();
          if (movedSincePark && writeFence !== undefined) await this.#releaseLeaseRow(writeFence);
          if (terminal) return acknowledgement; // §5 again, on the race path: deliver nothing
        } else if (TERMINAL_TYPES.has(event.type)) {
          // **The terminal outbox** (ADR-0078 §4). The run is settling and the caller is about to be handed
          // this terminal in-process; the durable record does not have it. Hold the intended payload OUTSIDE
          // the store — the store is the thing that just failed — so a later start can retry it under the
          // same identity, and report `uncertain` so no surface says `completed` on a record that disagrees.
          this.#terminalDurability = 'uncertain';
          // An owned terminal refused for a store fault still needs its media while the outbox waits.
          // A fence rejection takes the separate branch above and must never re-add retention.
          this.#recordProducedMedia(durable);
          await this.#bestEffortOutbox(event);
        }
        if (
          this.#ownership !== 'lost' &&
          !TERMINAL_TYPES.has(event.type) &&
          this.#failure === undefined &&
          !this.#cancelling
        ) {
          this.#failure = {
            // Attribute it when the event names a node. This is the failure a user ACTUALLY sees for a failed
            // durable write — including a `budget:estimate_committed`. The private ACK separately tells
            // its money bridge to reject. Without the id, `run:failed` named no owning node in a run
            // that may have dozens of them.
            ...('nodeId' in event && typeof event.nodeId === 'string'
              ? { nodeId: event.nodeId }
              : {}),
            error: {
              code: 'internal',
              message: 'a durable run-event write failed',
              retryable: false,
            },
          };
          this.#abortRun();
          // Re-enter the scheduler so the run actually settles. Most callers re-schedule after
          // #emitDurable (begin/resume) or via #onOutcome's unconditional #schedule, but #emitPausedOnce
          // (the run:paused path) returns straight to #step's bare `return` — without this, a gate-pause
          // persist failure would set #failure yet never reach #settle, re-creating the zombie run.
          this.#schedule();
        }
      }
      if (acknowledgement.kind === 'persisted') {
        if (event.type === 'run:admission_contract') this.#markedBarrierPersisted = true;
        if (activeTextProfile(this.#catalogAdmissionVersion))
          this.#v2AdmissionClockMs = Math.max(
            this.#v2AdmissionClockMs,
            Date.parse(event.timestamp),
          );
        if (activeTextProfile(this.#catalogAdmissionVersion) && 'nodeId' in event && event.nodeId) {
          if (event.type === 'node:started' && event.nodeType === 'agent')
            this.#privateEntries.set(
              event.nodeId,
              new PrivateAttemptEvidence(event.sequenceNumber),
            );
          else this.#privateEntries.get(event.nodeId)?.observe(event);
        }
        // In the marked profile the durable first node start is the unique
        // absolute timeout basis: a restart cannot grant extra time.
        if (
          activeTextProfile(this.#catalogAdmissionVersion) &&
          event.type === 'node:started' &&
          event.nodeType === 'agent' &&
          (event.attemptNumber ?? 1) === 1 &&
          !this.#nodeDeadlineStartMs.has(event.nodeId)
        ) {
          this.#nodeDeadlineStartMs.set(
            event.nodeId,
            Date.parse(event.timestamp) - this.#startEpochMs,
          );
        }
        // Fold accounting before any observer sees this ACKed event or the next writer stamps its
        // envelope. Caller continuations run later and must not own publication's coverage state.
        this.#usageCoverage.apply(event);
        // Post-ACK observers/retention cannot turn a successful store append into an outbox failure.
        this.#recordProducedMedia(durable);
        if (handOff && !terminal) {
          this.#beginParkAfterReceipts();
        }
        if (terminal) this.#reclaimRunMedia();
      }
      // This writer and its calling actor are still registered. Publish the bounded outcome now;
      // host retirement releases the exact fence only after all actors and receipts actually settle.
      this.#deliverDurableAsk(event, acknowledgement.kind === 'persisted');
      if (
        (event.type === 'run:paused' || event.type === 'run:dispatch_blocked') &&
        acknowledgement.kind === 'persisted'
      ) {
        this.#pauseGeneration += 1;
        this.#pausePublication = this.#readPrimary?.().publishedCount ?? 0;
      }
      this.#wakeDeparture();
      return acknowledgement;
    })();
    return await settled;
  }

  /** A failed accounting ask remains observable under ADR-0078, but is not a coverage ACK. */
  #deliverDurableAsk(event: RunEvent, acknowledged: boolean): void {
    if (
      (event.type === 'run:dispatch_blocked' || event.type === 'run:dispatch_released') &&
      !acknowledged
    )
      return;
    this.#bus.deliver(
      !acknowledged && event.type.startsWith('cost:')
        ? { ...event, usageCoverage: this.#usageCoverage.snapshot().coverage }
        : event,
    );
  }

  /**
   * Own, verify and admit media at the one durable emit choke point (ADR-0042, refined by ADR-0106).
   * Existing handles require fresh byte evidence too; absent stores refuse all media. Metadata
   * admission precedes numbering/append/outbox and is mandatory on a present reference port.
   * `#bus.next` independently validates the structure-preserving leaf rewrite. Existing outcome/begin
   * backstops turn nonterminal preparation faults into failure; terminal preparation strips media
   * while retaining its accounting and exactly-one-terminal outcome. Text-only drafts need no store.
   */
  async #deInlineDraft(draft: RunEventDraft): Promise<RunEventDraft> {
    const durable = await deInlineMedia(draft, this.#host.mediaStore, this.#mediaEgress());
    // This await precedes sequence allocation, append queue and terminal outbox publication. A
    // present but incomplete port is a contract refusal; post-ACK reference failures stay best effort.
    await this.#admitMediaValue(durable);
    return durable as RunEventDraft; // structure-preserving leaf rewrite; #bus.next validates the draft
  }

  /**
   * Build the `deInlineMedia` url-rehost hooks (1.AF/D9, ADR-0089 §2) from the host media-egress ports,
   * bound to this run's size-bound **policy** ({@link DEFAULT_MAX_MEDIA_DOWNLOAD_BYTES}) and abort signal —
   * so the host mechanism receives the engine-supplied bound. Either hook may be absent; with no STREAMING
   * one a `url` media source hard-fails inside `deInlineMedia` (an un-re-hosted url may never persist, I3,
   * and the url path must never be whole-buffered).
   */
  #mediaEgress(): MediaEgressHooks {
    const fetchMedia = this.#host.fetchMedia;
    const streamMedia = this.#host.streamMedia;
    return {
      // The url path takes the STREAMING hook (ADR-0089 §2); the whole-buffer one is carried for a
      // sub-ceiling caller and is deliberately NOT a fallback for it.
      ...(streamMedia === undefined
        ? {}
        : {
            streamUrl: (request: HostMediaRequest) =>
              streamMedia({
                ...request,
                maxBytes: DEFAULT_MAX_MEDIA_DOWNLOAD_BYTES,
                signal: this.#abort.signal,
              }),
          }),
      ...(fetchMedia === undefined
        ? {}
        : {
            fetchUrl: (request: HostMediaRequest) =>
              fetchMedia({
                ...request,
                maxBytes: DEFAULT_MAX_MEDIA_DOWNLOAD_BYTES,
                signal: this.#abort.signal,
              }),
          }),
    };
  }

  /**
   * The typed failure both `save_to` fence paths return when the run stopped waiting on this dispatch
   * (ADR-0085 §5, fence point 3).
   *
   * `cancelled` and `retryable: false` deliberately: the cutoff that trips this fence is a cancel or an
   * elapsed grace window, and cancel-wins precedence means `#settleFailed` leaves an already-recorded
   * `#failure` alone — so this classifies the NODE without ever overwriting the run's real cause. Message
   * is path-free and byte-free (I3).
   */
  #saveToAbandoned(): NodeFailure {
    return {
      code: 'cancelled',
      message: 'the run stopped waiting on this dispatch before `save_to` was written',
      retryable: false,
    };
  }

  /**
   * Apply an `output` node's `save_to` (1.AF/D16, ADR-0044 §2) once its executor has `completed`: returns
   * the outcome unchanged when there is nothing to write (not an output node, no `save_to`, or a
   * non-`completed` outcome), else writes the produced media and returns the outcome on success or a typed
   * `failed` outcome on error. `save_to` is a real deliverable, so a failure FAILS the node (→ run:failed)
   * — it is NOT best-effort (contrast the retention {@link #recordProducedMedia}). Output nodes carry no
   * node-retry budget ({@link #retryConfig}), so the write runs once.
   */
  async #applySaveTo(
    vertex: PlanVertex,
    outcome: NodeOutcome,
    dispatchId: number,
  ): Promise<NodeOutcome> {
    if (outcome.kind !== 'completed') {
      return outcome;
    }
    const config = vertex.config;
    if (config.kind !== 'output' || config.node.save_to === undefined) {
      return outcome;
    }
    // **Fence point 3 (ADR-0085 §5): `save_to`.** Unguarded before this, and the only fence point that
    // writes BYTES TO THE USER'S FILESYSTEM — on the executor's return, before `#onOutcome`'s `#settled`
    // latch is ever reached. A dispatch the grace window abandoned must not still deliver a file for a run
    // that already reported its terminal.
    //
    // The check is threaded INTO the write rather than only guarding its entry: `#performSaveTo` resolves a
    // template, de-inlines media and consults the store before it calls `mediaWrite`, and every one of those
    // is an await the cutoff can land inside. Guarding only the entry left a TOCTOU whose losing side is a
    // file on the user's disk.
    //
    // **Both fence paths return a FAILURE, not the completed outcome.** Returning `outcome` unchanged was
    // the first version and it defeated the fence it was part of: `#isLive` goes false the instant
    // `#onGraceElapsed` clears the dispatch map, which is BEFORE `#settled` is set and before the grace loop
    // reaches this vertex — so an output node still `running` at that moment passed `#onOutcome`'s status
    // guard and persisted `node:completed` for a deliverable that was never written. A `save_to` is a real
    // deliverable ({@link #performSaveTo}), so an unwritten one is a failed node, not a completed one.
    if (!this.#isLive(vertex.id, dispatchId)) {
      return { kind: 'failed', error: this.#saveToAbandoned() };
    }
    const failure = await this.#performSaveTo(config.node.save_to, outcome.output, () =>
      this.#isLive(vertex.id, dispatchId),
    );
    return failure === undefined ? outcome : { kind: 'failed', error: failure };
  }

  /**
   * The `save_to` write itself (1.AF/D16): resolve the template's `{{ run.id }}` to a relative path,
   * extract the SINGLE produced media handle from the (de-inlined) output, resolve it to bytes via the host
   * `MediaStore`, and write through the host media-write port. Returns `undefined` on success, else a typed,
   * secret-free {@link NodeFailure}. The bytes/handle/resolved-path never enter the message (I3).
   */
  async #performSaveTo(
    saveTo: string,
    output: unknown,
    stillOurs: () => boolean,
  ): Promise<NodeFailure | undefined> {
    const store = this.#host.mediaStore;
    const write = this.#host.mediaWrite;
    if (store === undefined || write === undefined) {
      return {
        code: 'validation',
        message:
          'an output node declares `save_to` but the host wired no media store / media-write port',
        retryable: false,
      };
    }
    try {
      // Resolve `save_to` with ONLY `run.id` in scope (no inputs/ctx/run.outputs): a filesystem path
      // template must not draw arbitrary authored data into the path. The host realpath+commonpath jail is
      // the binding control; this narrows the surface (defense-in-depth).
      const scope: RunScope = { inputs: {}, ctx: {}, outputs: {}, runId: this.runId };
      const relativePath = await resolveTemplate(saveTo, scope, {}, this.#abort.signal);
      // `output` arrives ALREADY PINNED from `#pinMediaOutput` at the dispatch boundary, so the handles are
      // simply read off it — no second de-inline, and no second fetch.
      //
      // **That double fetch was a real defect, not a tradeoff, once `CR-54` landed.** The note here used to
      // say a `url` part is fetched twice and shrug, on the grounds that a content-addressed `put` dedupes
      // the bytes. It does — for bytes that do not change. A drifting url returns different bytes on the
      // second fetch, and `CR-54` made the SECOND fetch's handle the one the durable record carries: so the
      // file written to the user's disk and the handle in the run history were different objects, and the
      // run reported `run:completed` over both. One pin upstream removes the second fetch entirely.
      const handles = collectDurableMediaHandles(output);
      if (handles.length !== 1) {
        return {
          code: 'validation',
          message:
            handles.length === 0
              ? 'output node `save_to`: the captured output contains no media handle to write'
              : `output node \`save_to\`: the captured output contains ${handles.length} media handles — save_to writes exactly one`,
          retryable: false,
        };
      }
      const [handle] = handles;
      if (handle === undefined) {
        return { code: 'internal', message: 'output node `save_to`: no handle', retryable: false }; // unreachable (length === 1)
      }
      const bytes = await store.get(handle.handle);
      // **The last check, immediately before the irreversible step.** Everything above is I/O — a template
      // resolve, a de-inline, a store read — and the cancellation cutoff can land inside any of it. A host
      // that honours its contract but treats the abort signal as advisory would otherwise write a file for a
      // run that had already reported its terminal.
      if (!stillOurs()) {
        // A FAILURE, not `undefined`. `undefined` is this method's success signal, so returning it here
        // told `#applySaveTo` the deliverable had been written — the same defect as the entry fence above,
        // one await later.
        return this.#saveToAbandoned();
      }
      await write(relativePath, bytes, this.#abort.signal);
      return undefined;
    } catch (error) {
      if (this.#abort.signal.aborted) {
        // A cancel / sibling-abort raced the write — surface a fatal cancel (never a retryable failure), so
        // the engine's cancel-wins precedence closes the run as cancelled / the sibling's cause.
        return { code: 'cancelled', message: 'the run was cancelled', retryable: false };
      }
      if (error instanceof InterpolationError) {
        // A bad `save_to` path TEMPLATE (e.g. a non-`run.id` reference that resolves to nothing) is an
        // authoring/validation fault, not an engine fault — classify it as `validation`, distinct from a
        // genuine write failure below. Secret-free: the template/value never enters the message.
        return {
          code: 'validation',
          message: 'output node `save_to`: the path template could not be resolved',
          retryable: false,
        };
      }
      return {
        code: 'internal',
        message: 'output node `save_to`: the media write failed',
        retryable: false,
      };
    }
  }

  /**
   * Record the producing run's reference after its append acknowledgement, or for an owned terminal
   * awaiting the outbox (1.AF/D12c, ADR-0042 §3). **Best-effort**: a collection or host-write failure is swallowed — it never
   * touches the I3 / gap-free / exactly-one-terminal guarantees (a missing ref only risks GC
   * over/under-retention). No-op without a `mediaReferences` host port or when the event carries no handle.
   */
  #recordProducedMedia(durable: RunEventDraft): void {
    const port = this.#host.mediaReferences;
    if (port === undefined) {
      return;
    }
    let produced: DurableMediaMeta[];
    try {
      produced = collectDurableMediaHandles(durable);
    } catch {
      return; // a collection failure is never fatal
    }
    for (const meta of produced) {
      this.#bestEffortMediaRef(() => port.recordRunMedia(meta, this.runId));
    }
  }

  /**
   * Hand a terminal the store refused to the host's outbox (ADR-0078 §4), swallowing its own failure.
   *
   * Best-effort by necessity, and the ADR says so: a host whose outbox write ALSO fails has no further
   * recourse — the run already reports `uncertain`, which is the honest floor. Throwing here would break
   * exactly-one-terminal on the way out of a path that exists to protect it, and `#emitDurable` must stay
   * total for the fire-and-forget `#loop`.
   */
  async #bestEffortOutbox(event: RunEvent): Promise<void> {
    try {
      await this.#host.terminalOutbox.put(event);
    } catch {
      // Nothing left to do. `#terminalDurability` is already `'uncertain'`, which is the report.
    }
  }

  /**
   * D11 terminal-state sweep: reclaim the run's `run`-kind media references at its terminal event (ADR-0042
   * §4), best-effort like {@link #recordProducedMedia}. A `session`/`workspace` reference (a read-grant)
   * survives the sweep, keeping shared media alive past the run.
   */
  #reclaimRunMedia(): void {
    const port = this.#host.mediaReferences;
    if (port === undefined) {
      return;
    }
    this.#bestEffortMediaRef(() => port.reclaimRun(this.runId));
  }

  /** Run a media-reference port call best-effort: a sync throw or an async rejection is swallowed, so a
   *  retention failure never breaks the run (the port is documented best-effort, ADR-0042 §3-4). */
  #bestEffortMediaRef(call: () => void | Promise<void>): void {
    try {
      const entered = this.#hostWork.enter(call);
      if (entered !== undefined) void entered.catch(() => {});
    } catch {
      /* Best-effort retention: failure never changes money or the actual outcome. */
    }
  }

  #elapsedMs(): number {
    return Date.parse(this.#host.clock.now()) - this.#startEpochMs;
  }
}

/**
 * The engine façade every surface drives: `start` / `resume` / `cancel`, plus `reconcile` for
 * crash recovery. Surface-agnostic and platform-free — host concerns (clock, ids, persistence) and
 * node execution are injected ({@link WorkflowEngineDeps}).
 */
/**
 * ADR-0085 §3's post-abort grace window, in milliseconds.
 *
 * **It bounds how long the engine waits for the EXECUTOR, not how long the terminal takes to become
 * durable.** That distinction is the whole of §3's scope: terminal durability belongs to ADR-0078's ordered
 * append and outbox, and a single `persistEvent` has a documented ~25 s worst case under contention
 * (database-schema.md). A window shorter than one legitimate durable write is correct for what it bounds and
 * would be absurd as a bound on settling.
 *
 * The value follows from what the window is FOR: cooperative unwinding after the executor has already been
 * told to stop — flushing a stream, closing an iterator, returning a failure. Not 2 000 ms (the CLI's
 * `FORCE_TEARDOWN_MS`, which waits on a child-process close, while a dispatch may be mid-await on a stream
 * ADR-0082 gives up to 120 s), and not 30 000 ms (half a minute after a cancel reads as the hang this
 * removes). It cannot be disabled: "unbounded" is the state being removed.
 */
const GRACE_WINDOW_MS = 10_000;

/**
 * What an abandoned node's `node:failed` says (ADR-0085 §4). Fixed text, not free prose: the code is
 * `cancelled`, which alone would read as "the user cancelled this node" when what happened is that the
 * engine stopped waiting for an executor that would not settle.
 */
const GRACE_ABANDON_MESSAGE =
  'the node did not settle within the grace period after the run was aborted; the engine stopped waiting';

export class WorkflowEngine {
  readonly #host: ExecutionHost;
  readonly #executor: NodeExecutor;
  readonly #validateEvents: boolean;
  readonly #includeAttemptEvidence: boolean;
  readonly #capacity: number;
  readonly #resolverCapabilities: ResolverCapabilities;
  readonly #maxTokensEstimate: number;
  readonly #resolvePrice: PricingOverlay | undefined;
  readonly #checkPrivateContinuation: WorkflowEngineDeps['checkPrivateContinuation'];
  readonly #checkDispatchAdmission: WorkflowEngineDeps['checkDispatchAdmission'];
  // Stored + forwarded to every RunExecution, exactly like #resolvePrice. They reached this class through
  // WorkflowEngineDeps and then died here — the constructor never read them, so `start()`/`resumeFromCheckpoint()`
  // built a governor without an endpoint resolver (ADR-0071 §7 — the estimate assumed `official` and under-
  // authorized a custom-base_url turn) and without an unpriced sink (§K7 — the notice was dead on `run`/`gate`).
  readonly #resolveEndpoint: ((provider: ProviderId) => EndpointKind) | undefined;
  readonly #onUnpriced:
    | ((model: string, capMicrocents: number, modalities?: readonly MediaBilledModality[]) => void)
    | undefined;
  /**
   * The THIRD occurrence of the same bug the comment above records, found by the #W15-16 review: declared on
   * `WorkflowEngineDeps`, forwarded by `build-engine.ts` from a real `gate.ts` sentence, and never read here —
   * so the governor's hold notice was dead on `run` / `gate`. ADR-0074 §3 requires the legacy-media-job hold be
   * OBSERVABLE precisely so a resume is not a silent stall, and it was exactly that.
   */
  readonly #onLegacyMediaJobHold: ((nodeIds: readonly string[]) => void) | undefined;
  readonly #runs = new Map<string, RunExecution>();
  readonly #resumingRuns = new Map<string, AbortControllerLike>();
  /**
   * Settled run ids in settle order — `CR-33`'s retention queue
   * ([ADR-0087](../../../docs/decisions/0087-consumed-streams-size-bounds-and-run-retention.md) §4; this
   * pointed at ADR-0086 until 2026-09-04, which governs admission ceilings and not this).
   *
   * **Count-based rather than age-based, and that is the decision** — but not for the reason first written
   * here. An earlier version of this comment (and ADR-0087 §4 itself) argued that an age policy "needs a
   * clock, and a clock in `packages/core` is a new host seam". That was false: `ExecutionHost.clock` has
   * existed since ADR-0036 and this file reads it for lease expiry, gate deadlines, media-job deadlines and
   * every event timestamp. The reasons that survive are the ones that were always the real ones —
   * "the last N runs stay addressable" is a promise a caller can reason about, where "runs younger than T"
   * depends on how busy the process was. It also makes the eviction deterministic, so a test asserts it
   * rather than waiting for one.
   *
   * Only a run that actually SETTLED enters this queue. A parked run — waiting on a human gate or a media
   * job — is still live work this process owns, and evicting one would strand it.
   */
  readonly #settledOrder: string[] = [];
  /**
   * This engine instance's opaque identity as a lease holder (ADR-0079 §1).
   *
   * From `host.ids.newId()` rather than a process id: the engine is platform-free and has no notion of a
   * process, and two engines in ONE process must still be distinguishable — otherwise a second engine would
   * silently "renew" the first one's lease instead of being refused, which is the whole failure this closes.
   */
  readonly #ownerId: string;
  /** ADR-0080's per-node journal factory, threaded into every `RunExecution` this engine builds. */
  readonly #effectResume: EffectResumePort | undefined;
  readonly #effectJournalFactory:
    | ((correlation: EffectCorrelation) => EffectDispatchPort)
    | undefined;

  constructor(deps: WorkflowEngineDeps) {
    this.#host = deps.host;
    this.#executor = deps.executor;
    this.#validateEvents = deps.validateEvents ?? true;
    this.#includeAttemptEvidence = deps.includeAttemptEvidence ?? true;
    this.#capacity = checkedStreamCapacity(deps.eventBufferCapacity);
    this.#resolverCapabilities = deps.resolverCapabilities ?? {};
    this.#maxTokensEstimate = deps.maxTokensEstimate ?? DEFAULT_MAX_TOKENS_ESTIMATE;
    this.#resolvePrice = deps.resolvePrice;
    this.#checkPrivateContinuation = deps.checkPrivateContinuation;
    this.#checkDispatchAdmission = deps.checkDispatchAdmission;
    this.#resolveEndpoint = deps.resolveEndpoint;
    this.#onUnpriced = deps.onUnpriced;
    this.#onLegacyMediaJobHold = deps.onLegacyMediaJobHold;
    this.#ownerId = deps.host.ids.newId();
    this.#effectJournalFactory = deps.effectJournal;
    this.#effectResume = deps.effectResume;
  }

  /**
   * Start a run. Builds the `RunPlan` (a {@link buildRunPlan} graph error throws here — a run never
   * starts on an invalid graph), then returns a {@link RunHandle} immediately; `run:started` and the
   * walk happen on the returned handle's stream (the handle subscribes before `run:started`, so the
   * consumer can attach lazily without a race).
   */
  start(request: StartInput): RunHandle {
    const input = ownRequiredDefinition(request);
    const catalogAdmissionVersion = currentCatalogAdmissionVersion(input.catalogAdmissionVersion);
    assertStartableAdmission(catalogAdmissionVersion);
    const admittedRunId = input.admittedRunId;
    if (
      !validProfile(input, catalogAdmissionVersion, admittedRunId) ||
      (input.composition &&
        (input.inlineSessionId !== undefined || input.inlineSessionUsdMaximum !== undefined))
    )
      throw new EngineStateError(
        'admission_record_unreadable',
        'Use a reviewed interactive project launch for workflow composition.',
      );
    if (
      admittedRunId !== undefined &&
      (!activeTextProfile(catalogAdmissionVersion) ||
        !RunSchema.shape.id.safeParse(admittedRunId).success)
    ) {
      throw new EngineStateError(
        'admission_record_unreadable',
        'a host-reserved UUID is available only to the text/data admission contract',
      );
    }
    if (
      admittedRunId !== undefined &&
      (this.#runs.has(admittedRunId) || this.#resumingRuns.has(admittedRunId))
    ) {
      throw new EngineStateError(
        'run_already_active',
        'the admitted run identity is already in use',
        { runId: admittedRunId },
      );
    }
    if (
      activeTextProfile(catalogAdmissionVersion) &&
      (input.executionMode ?? 'local') !== 'local'
    ) {
      throw new EngineStateError(
        'admission_record_unreadable',
        'the text/data admission contract is local-only',
      );
    }
    const plan = buildRunPlan(
      input.workflow,
      input.composition
        ? { agents: compositionAgents(input.composition.plan), toolGrantsFinal: true }
        : input.planOptions,
    );
    const retainedChild = retainedDescendant(input.composition);
    if (input.composition) {
      const issue = freshCompositionIssue(input.composition.plan);
      if (issue && !retainedChild) throw issue;
    } else assertPinnedAnswers(input.workflow, plan);
    if (!retainedChild) validateLaunchBindings(input.workflow, plan);
    else validateReadBindings(input.workflow, plan);
    // **Admission runs BEFORE the run id and before the first event** (ADR-0083 §1). That ordering is the
    // decision, not an implementation detail: a rejected run must leave no `runId`, no `run:started` and no
    // row, so a caller retrying with corrected inputs is not reasoning about a half-created run. It sits
    // after `buildRunPlan` because a graph fault is the more fundamental refusal and already throws here.
    const admitted = resolveAndValidateWorkflowInputs(input.workflow, input.inputs);
    if (!admitted.ok) {
      // The issues travel STRUCTURED on the error, and the message names only what admission guarantees is
      // echo-safe. An earlier version joined every `issue.name` into the message — but an unknown key is
      // caller-supplied and constrained by nothing, so that reintroduced one layer down the terminal-escape
      // path `workflow.ts` had just removed from the parser, with a strictly less trusted source.
      throw new EngineStateError(
        'input_admission_failed',
        `the supplied inputs do not satisfy this workflow's contract: ${admitted.issues
          .map((issue) =>
            issue.name === undefined ? issue.message : `${issue.name} — ${issue.message}`,
          )
          .join('; ')}`,
        { issues: admitted.issues },
      );
    }
    const runId = admittedRunId ?? this.#host.ids.newId();
    const bus = new RunEventBus({
      ...(input.composition?.parentRunId === undefined
        ? {}
        : { parentRunId: input.composition.parentRunId }),
      now: this.#host.clock.now,
      validate: this.#validateEvents,
      includeAttemptEvidence: this.#includeAttemptEvidence,
    });
    const execution: RunExecution = new RunExecution({
      runId,
      plan,
      workflow: input.workflow,
      ...(input.inlineSessionId === undefined ? {} : { inlineSessionId: input.inlineSessionId }),
      ...(input.inlineSessionUsdMaximum === undefined
        ? {}
        : { inlineSessionUsdMaximum: input.inlineSessionUsdMaximum }),
      // The ADMITTED map — defaults applied, validated, and built fresh rather than taken from the caller
      // (§7). Mutating the caller's object after `start()` returns cannot reach the run.
      inputs: admitted.inputs,
      executionMode: input.executionMode ?? 'local',
      ...(catalogAdmissionVersion === undefined ? {} : { catalogAdmissionVersion }),
      ...(input.composition ? { composition: input.composition } : {}),
      checkPrivateContinuation: this.#checkPrivateContinuation,
      ...(this.#checkDispatchAdmission === undefined
        ? {}
        : { checkDispatchAdmission: this.#checkDispatchAdmission }),
      eventConsumption: input.eventConsumption ?? 'iterated',
      host: this.#host,
      executor: this.#executor,
      bus,
      capacity: this.#capacity,
      onSettled: (settledRunId) => this.#retainSettled(settledRunId),
      onDetached: (detachedRunId) => {
        if (this.#runs.get(detachedRunId) === execution) {
          this.#runs.delete(detachedRunId);
          const index = this.#settledOrder.indexOf(detachedRunId);
          if (index >= 0) this.#settledOrder.splice(index, 1);
        }
      },
      ownerId: this.#ownerId,
      ...(this.#effectJournalFactory === undefined
        ? {}
        : { effectJournal: this.#effectJournalFactory }),
      ...(this.#effectResume === undefined ? {} : { effectResume: this.#effectResume }),
      resolverCapabilities: this.#resolverCapabilities,
      maxTokensEstimate: this.#maxTokensEstimate,
      ...(this.#resolvePrice === undefined ? {} : { resolvePrice: this.#resolvePrice }),
      ...(this.#resolveEndpoint === undefined ? {} : { resolveEndpoint: this.#resolveEndpoint }),
      ...(this.#onUnpriced === undefined ? {} : { onUnpriced: this.#onUnpriced }),
      ...(this.#onLegacyMediaJobHold === undefined
        ? {}
        : { onLegacyMediaJobHold: this.#onLegacyMediaJobHold }),
    });
    this.#runs.set(runId, execution);
    void execution.begin();
    return execution.handle;
  }

  /** Apply a gate decision and continue the run. Throws {@link EngineStateError} on a misuse. */
  async resume(runId: string, gateId: string, decision: GateDecision): Promise<void> {
    const parsed = GateDecisionSchema.safeParse(decision);
    if (!parsed.success) {
      throw new EngineStateError('invalid_decision', 'the gate decision failed validation', {
        runId,
        gateId,
      });
    }
    const execution = this.#runs.get(runId);
    if (execution === undefined) {
      throw new EngineStateError('unknown_run', 'no run matches the supplied runId', { runId });
    }
    await execution.resume(gateId, parsed.data);
  }

  /**
   * Resume a run suspended at a gate in a PRIOR process (1.R): reconstruct its {@link CheckpointState}
   * from the persisted event stream, rehydrate a {@link RunExecution} (seed node states / pending gates /
   * tallies / the sequence counter — no `run:started` is re-emitted), apply the gate decision, and return
   * the {@link RunHandle} so the caller observes the rest of the run.
   *
   * Idempotent re-delivery is a no-op (never advances the run twice; never re-emits a terminal event):
   * - if the checkpoint is already **terminal** (the run finished in the prior process), a closed handle
   *   is returned and nothing is re-emitted or re-persisted;
   * - if the target gate was already **resolved** but the run has not finished (a remaining gate, or
   *   downstream work the prior process did not reach), the decision is NOT re-applied — the run is just
   *   driven forward.
   *
   * Throws `unknown_run` when no checkpoint exists, or `run_already_active` when the run is already in
   * memory (use {@link resume}). Within a single process the same guarantee holds via {@link resume}. Across
   * processes it holds because the run's lease is acquired BEFORE the checkpoint is read (ADR-0079 §4): two
   * processes cannot both load the same pending gate, so the loser is refused with `run_owned_elsewhere` before it
   * reads or writes anything, and a stale in-memory card that answers meanwhile is refused at its re-take and ends
   * fenced; the compare-and-append guard and the fence close the rest in the store. `stale-gate-card.e2e.test.ts`
   * holds the winner inside that window and proves both orders (PR #102 review: P02a-1).
   */
  /**
   * Why the lease could not be taken — naming the holder and WHEN, not just "shortly".
   *
   * `RunLeaseInfo` already carries `expiresAt`, so the bound on the wait is free, and it is the difference
   * between a caller that can back off intelligently and one that guesses. The holder id is opaque by design
   * ([ADR-0079](../../../../docs/decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §1 —
   * an owner is a process, not a name), so the deadline is the only concrete thing this message can offer.
   */
  async #ownedElsewhereMessage(runId: string): Promise<string> {
    const holder = await this.#host.runLeases.read(runId);
    if (holder === undefined) return 'another process owns this run';
    const seconds = Math.max(0, Math.ceil((holder.expiresAt - this.#nowMs()) / 1000));
    return `another process owns this run (held by ${holder.ownerId}) — retry once it finishes, or in at most ${String(seconds)}s when its lease expires`;
  }

  // One point over the threshold, and the branches ARE the ordering: the lease before any read,
  // the identity guard before the checkpoint, the checkpoint before the workflow. Each comment below states
  // which line it must precede, and a helper that hid one of those steps would make the sequence the reader
  // has to reconstruct rather than the one they can see (ADR-0079 §4, ADR-0083 §5).
  //
  // What CAN move out is a message the ordering does not depend on — see `#ownedElsewhereMessage`.
  async resumeFromCheckpoint(request: ResumeFromCheckpointInput): Promise<RunHandle> {
    const input = ownRequiredDefinition(request);
    // Snapshot before any host await: caller mutation cannot switch the primary delivery policy.
    const eventConsumption = input.eventConsumption ?? 'iterated';
    assertValidResumeInput(input);
    if (this.#resumingRuns.has(input.runId) || this.#runs.has(input.runId)) {
      throw new EngineStateError(
        'run_already_active',
        'this engine is already preparing or executing the run',
        { runId: input.runId },
      );
    }
    const preparingAbort = this.#host.newAbortController();
    this.#resumingRuns.set(input.runId, preparingAbort);
    try {
      return await this.#resumeCheckpoint(input, preparingAbort.signal, eventConsumption);
    } finally {
      this.#resumingRuns.delete(input.runId);
    }
  }

  async #resumeCheckpoint(
    input: ResumeFromCheckpointInput,
    preparingSignal: AbortSignalLike,
    eventConsumption: EventConsumption,
  ): Promise<RunHandle> {
    // A gate resume supplies gateId + decision; a media-ONLY resume (1.AG Section D) supplies neither.
    const isGateResume = input.gateId !== undefined && input.decision !== undefined;
    const heldSequence = input.dispatchHoldSequenceNumber;
    assertValidResumeInput(input); // a half-supplied pair, or a malformed decision, is a caller misuse
    if (this.#runs.has(input.runId)) {
      throw new EngineStateError(
        'run_already_active',
        'the run is already in memory — use resume() rather than resumeFromCheckpoint()',
        { runId: input.runId },
      );
    }
    // **The lease is acquired BEFORE anything is read (ADR-0079 §4).** Not after the checkpoint, not after
    // the identity guard: a loser must never become a second producer even briefly, and every line below
    // this one is work only the owner is entitled to do. The refusal names the current holder, so the
    // message is actionable rather than "something else has it".
    const fence = await this.#host.runLeases.acquire(input.runId, this.#ownerId, RUN_LEASE_TTL_MS);
    if (fence === undefined) {
      throw new EngineStateError(
        'run_owned_elsewhere',
        await this.#ownedElsewhereMessage(input.runId),
        { runId: input.runId },
      );
    }
    // Every CALL between the acquire and `adoptLease` is wrapped — not just the awaits, and not just the ones
    // that refuse deliberately (ADR-0079 §4). A review measured two live leaks here: `checkpointer.load`
    // rejecting with ADR-0075's `UnreadableRunEventLogError` — which `createHistoryCheckpointer` is `async`
    // precisely to deliver — and `resolveWorkflowId` failing on any store fault. A second review then found a
    // third: a SYNCHRONOUS `RangeError` out of the content check, which the first version of this comment
    // invited by saying "every await" and counting only the async sites. Wrapped individually rather than by
    // one span around the whole preparation: the terminal branch below exits by RETURNING a closed handle, so
    // a single catch would have to model a non-throw exit, and a wrap at each site says that this line owns
    // the obligation.
    const checkpoint = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      this.#host.checkpointer.load(input.runId),
    );
    if (checkpoint === undefined) {
      // Release what we just took: the run does not exist, so holding its lease would lock a runId nobody
      // can use. Every refusal below this point does the same — an acquire that leads nowhere must not leak.
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError('unknown_run', 'no checkpoint exists for the supplied runId', {
        runId: input.runId,
      });
    }
    if (checkpoint.schemaVersion !== CHECKPOINT_SCHEMA_VERSION) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'the checkpoint derivation is unsupported; rebuild it with the current event reader',
        { runId: input.runId },
      );
    }
    // Identity guard: the workflow handed in must be the one the run started on. Comparing the surrogate
    // `workflows.id` UUID catches resuming the wrong workflow entirely (a different slug). A subtler
    // same-slug-edited-content drift needs a content hash on `run:started` — deferred (a canonical event
    // contract change; checkpoint.ts), so resuming an edited-but-same-slug workflow is the caller's risk.
    const expectedWorkflowId = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      this.#host.store.resolveWorkflowId(input.workflow.workflow.id),
    );
    if (expectedWorkflowId !== checkpoint.workflowId) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'workflow_mismatch',
        'the supplied workflow is not the one this run started on',
        { runId: input.runId },
      );
    }
    const composed = checkpoint.catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.composition;
    if (
      !validProfile(input, checkpoint.catalogAdmissionVersion, input.runId) ||
      (composed &&
        (checkpoint.executionMode !== 'local' ||
          input.composition?.parentRunId !== checkpoint.parentRunId ||
          (checkpoint.pendingDispatchHold && heldSequence === undefined)))
    ) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'Resume the complete reviewed workflow tree.',
        { runId: input.runId },
      );
    }
    if (
      !composed &&
      checkpoint.unsafeReleasedDispatch &&
      !(
        input.decision?.decision === 'rejected' &&
        checkpoint.pendingGates.some((g) => g.isBudgetGate && g.gateId === input.gateId)
      )
    ) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'A released provider attempt may have entered. Inspect its original usage before cancellation.',
        { runId: input.runId },
      );
    }
    const held = heldSequence === undefined ? undefined : checkpoint.pendingDispatchHold;
    if (
      heldSequence !== undefined &&
      (!activeTextProfile(checkpoint.catalogAdmissionVersion) ||
        checkpoint.executionMode !== 'local' ||
        checkpoint.runStatus !== 'paused' ||
        held?.sequenceNumber !== heldSequence ||
        checkpoint.lastSequenceNumber !== heldSequence ||
        checkpoint.pendingMediaJobs.length > 0 ||
        checkpoint.budgetRejections.length > 0 ||
        (input.workflow.workflow.context?.length ?? 0) > 0 ||
        (input.workflow.workflow.inputs ?? []).some((field) => field.type === 'secret'))
    ) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'the selected dispatch hold is no longer the current compatible local suspension',
        { runId: input.runId },
      );
    }
    if (TERMINAL_RUN_STATUSES.has(checkpoint.runStatus)) {
      // The run already settled in the prior process — re-delivery is a safe no-op (the terminal event
      // is in the persisted log). Returning a closed handle avoids re-emitting/re-persisting a terminal.
      //
      // **Release first.** This is a refusal like the ones above, and §4's rule covers it: an acquire that
      // leads nowhere must not leak. Holding it would convert the documented idempotent no-op into a
      // transient refusal (exit 6) for a full TTL, over a run that has been over for hours, and leave a
      // `run_leases` row per re-delivery that nothing ever deletes.
      await this.#releaseReconcileClaim(input.runId, fence);
      return createClosedRunHandle(input.runId, eventConsumption);
    }
    // The qualified hold leg is separate from historical scheduling. Unknown
    // contracts cannot dispatch; an exact pending budget rejection is the
    // existing non-dispatching exception.
    const rejectsPendingBudget =
      checkpoint.pendingDispatchHold === undefined &&
      input.decision?.decision === 'rejected' &&
      checkpoint.pendingGates.some((gate) => gate.gateId === input.gateId && gate.isBudgetGate);
    const released = input.releasedDispatchSequenceNumber !== undefined;
    if (
      released &&
      (!activeTextProfile(checkpoint.catalogAdmissionVersion) ||
        checkpoint.lastSequenceNumber !== input.releasedDispatchSequenceNumber ||
        !checkpoint.releasedDispatchBasis?.length ||
        checkpoint.pendingDispatchHold ||
        checkpoint.pendingGates.length ||
        checkpoint.runStatus !== 'running')
    ) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'The selected release has changed. Inspect the original run.',
        { runId: input.runId },
      );
    }
    const privateDecision =
      checkpoint.catalogAdmissionVersion === CATALOG_ADMISSION_VERSIONS.textData &&
      (isGateResume || released) &&
      !rejectsPendingBudget &&
      checkpoint.executionMode === 'local' &&
      (released || checkpoint.runStatus === 'paused') &&
      !checkpoint.pendingDispatchHold &&
      checkpoint.pendingMediaJobs.length === 0 &&
      !checkpoint.budgetRejections.length &&
      (released || checkpoint.pendingGates.some((gate) => gate.gateId === input.gateId)) &&
      !input.workflow.workflow.context?.length &&
      !input.workflow.workflow.inputs?.some((field) => field.type === 'secret') &&
      this.#checkDispatchAdmission !== undefined &&
      (await this.#releaseFenceOnThrow(
        input.runId,
        fence,
        () => this.#checkPrivateContinuation?.(input.runId) === true,
      ));
    if (
      checkpoint.catalogAdmissionVersion !== undefined &&
      held === undefined &&
      !privateDecision &&
      !composed &&
      !rejectsPendingBudget
    ) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'this engine cannot dispatch under this admission contract; retain the run for compatible recovery',
        { runId: input.runId },
      );
    }
    // **The graph's CONTENT, not just its id (ADR-0083 §5).** The surrogate-id guard above catches resuming
    // the wrong workflow entirely; it cannot catch the same slug with edited content, which its own comment
    // named and deferred to a content hash. The frozen definition answers it — it lives in `runs`, not in the
    // event log, which is why `RunStore` grew one read method for it. A store that holds no snapshot answers
    // `undefined`, and content verification is skipped with that fact stated rather than silently absent.
    const frozenWorkflow = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      this.#host.store.readWorkflowSnapshot(input.runId),
    );
    if ((composed || privateDecision || held !== undefined) && frozenWorkflow === undefined) {
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(
        'admission_record_unreadable',
        'the dispatch hold has no frozen workflow snapshot to verify',
        { runId: input.runId },
      );
    }
    if (frozenWorkflow !== undefined) {
      // Wrapped like every other call in this region — not because it is async (it is not) but because the
      // region's obligation is about THROWS, and a synchronous one leaks exactly as thoroughly. This was the
      // one bare call between `acquire` and `adoptLease`, and it was the one processing untrusted durable
      // data; the guard inside it is the primary fix and this is the belt.
      const contentRefusal = await this.#releaseFenceOnThrow(input.runId, fence, () =>
        verifyFrozenWorkflowContent(frozenWorkflow, input.workflow),
      );
      if (contentRefusal !== undefined) {
        await this.#releaseReconcileClaim(input.runId, fence);
        throw new EngineStateError(contentRefusal.code, contentRefusal.message, {
          runId: input.runId,
        });
      }
    }
    // **Identity, verified rather than assumed (ADR-0083 §5/§6/§8).** The caller's `inputs` and
    // `executionMode` used to be taken on trust, under an interface note that called it "the caller's
    // responsibility" — so a `relavium gate` in a fresh process that reconstructed either one differently,
    // or simply passed `{}`, continued the run under a state its own `run:started` never had. The record
    // folded from that event is the authority; the caller's copy is checked against it and then discarded.
    // Wrapped too: it is documented to RETURN every refusal, but it walks a caller-supplied map, and an
    // exotic value's trap can throw out of `deepStructuralEquals` no matter how carefully the entry guards.
    const identity = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      verifyResumeIdentity({
        workflow: input.workflow,
        recordedInputs: checkpoint.admittedInputs,
        recordedExecutionMode: checkpoint.executionMode,
        suppliedInputs: input.inputs,
        suppliedExecutionMode: input.executionMode,
      }),
    );
    if (!identity.ok) {
      // §5: a refusal releases the lease. Every identity check sits after ownership was acquired, and
      // ADR-0079 §4's rule — an acquire that leads nowhere must not leak — covers these exactly as it
      // covers `workflow_mismatch` above.
      await this.#releaseReconcileClaim(input.runId, fence);
      throw new EngineStateError(identity.refusal.code, identity.refusal.message, {
        runId: input.runId,
      });
    }
    if (composed) {
      const recovered = await this.#releaseFenceOnThrow(input.runId, fence, () =>
        this.#recoverTreeTerminal(input, fence, checkpoint),
      );
      if (recovered) {
        await this.#releaseReconcileClaim(input.runId, fence);
        return createClosedRunHandle(input.runId, eventConsumption, recovered);
      }
      if (
        checkpoint.unsafeReleasedDispatch ||
        [...checkpoint.nodeStates.values()].some((state) => state.status === 'failed')
      ) {
        await this.#releaseReconcileClaim(input.runId, fence);
        throw new EngineStateError(
          'admission_record_unreadable',
          'A workflow step failed or did not finish. Inspect the original tree before closing it.',
          { runId: input.runId },
        );
      }
    }
    // From here to `adoptLease`, ANY throw must release the claim — `buildRunPlan` on an edited workflow and
    // the `RunExecution` constructor's checkpoint rehydration both throw outside the try below, and both
    // used to strand the lease for a TTL. The claim about the CONSTRUCTOR was false until now: only
    // `buildRunPlan` was wrapped while the constructor sat bare. Constructor seeding is now passive,
    // but malformed derived state can still throw and must not strand the acquired fence.
    const plan = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      buildRunPlan(
        input.workflow,
        input.composition
          ? { agents: compositionAgents(input.composition.plan), toolGrantsFinal: true }
          : held === undefined && !privateDecision
            ? input.planOptions
            : {
                // Only frozen inline definitions are eligible. A caller's new agent
                // registry cannot widen the admitted effective graph on continuation.
                agents: new Map(),
                toolGrantsFinal: true,
              },
      ),
    );
    await this.#releaseFenceOnThrow(input.runId, fence, () => {
      if (!input.composition) assertPinnedAnswers(input.workflow, plan);
      validateReadBindings(input.workflow, plan);
      // ADR-0195. A proven budget rejection closes the run without dispatch.
      if (!rejectsPendingBudget && hasInactiveCheckpointRoute(plan, checkpoint))
        throw new EngineStateError(
          'admission_record_unreadable',
          'A completed or paused step has no active route in the stored run.',
          { runId: input.runId },
        );
      for (const [id, state] of checkpoint.nodeStates) {
        // Shell JSON is a display projection. Durable node events carry
        // their own receipt and cannot be replaced by a resolved gate.
        const config = plan.vertices.get(id)?.config;
        if (state.status !== 'completed' || config?.kind !== 'agent' || !config.node.require_answer)
          continue;
        const schema = config.node.output_schema ?? config.resolvedAgent?.output_schema;
        if (
          state.selectedTargets !== undefined ||
          answerFailure(state.evidence, state.output, schema, config.node.require_read?.tool)
        )
          throw new EngineStateError(
            'admission_record_unreadable',
            'Cannot verify the stored required answer.',
            { runId: input.runId },
          );
      }
      const required = (id: string) => {
        const config = plan.vertices.get(id)?.config;
        return config?.kind === 'agent' && config.node.require_answer;
      };
      if (
        checkpoint.pendingGates.some((g) => !g.isBudgetGate && required(g.nodeId)) ||
        checkpoint.pendingMediaJobs.some((j) => required(j.nodeId))
      )
        throw new EngineStateError(
          'admission_record_unreadable',
          'A pending human or media result cannot replace a required agent answer.',
          { runId: input.runId },
        );
    });
    const restoredNodeDeadlineStarts = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      held === undefined &&
      !((privateDecision || composed) && checkpoint.releasedDispatchBasis?.length)
        ? restoredNodeClockBases(input.runId, plan, checkpoint)
        : restoredDispatchClockBases(input.runId, plan, checkpoint, held, this.#nowMs()),
    );
    const recoveryJobs = await this.#releaseFenceOnThrow(input.runId, fence, () =>
      bindMediaRecovery(input, checkpoint, plan, this.#executor, frozenWorkflow),
    );
    const resumePreparation =
      held === undefined && !released
        ? await this.#releaseFenceOnThrow(input.runId, fence, () =>
            this.#prepareCheckpointGate(input, checkpoint, plan, identity.inputs, preparingSignal),
          )
        : undefined;
    const bus = new RunEventBus({
      ...(input.composition?.parentRunId === undefined
        ? {}
        : { parentRunId: input.composition.parentRunId }),
      now: this.#host.clock.now,
      validate: this.#validateEvents,
      includeAttemptEvidence: this.#includeAttemptEvidence,
    });
    const execution: RunExecution = await this.#releaseFenceOnThrow(
      input.runId,
      fence,
      () =>
        new RunExecution({
          runId: input.runId,
          plan,
          workflow: input.workflow,
          // The VERIFIED record, not the caller's map — built fresh with a null prototype by the same §7
          // discipline `start()` uses, so a resume and a start hand `RunExecution` the same shape.
          inputs: identity.inputs,
          // **Inert on this path today, and said out loud rather than assumed pinned.** `#executionMode` is read
          // in exactly one place — the `run:started` emit — which a resume does not repeat, so no engine-level
          // test can distinguish this line from the `?? 'local'` default it replaces; a review measured the whole
          // suite staying green under that revert. What IS pinned is the DECISION (`verifyResumeIdentity`'s unit
          // tests) and the REFUSAL (`execution_mode_mismatch`, end to end). The moment anything downstream reads
          // the mode, this is the line that has to be right, which is why it is the recorded value and not a
          // default.
          executionMode: identity.executionMode,
          ...(input.composition
            ? {
                catalogAdmissionVersion: CATALOG_ADMISSION_VERSIONS.composition,
                composition: input.composition,
              }
            : held === undefined && !privateDecision
              ? {}
              : { catalogAdmissionVersion: CATALOG_ADMISSION_VERSIONS.textData }),
          checkPrivateContinuation: this.#checkPrivateContinuation,
          ...(privateDecision && input.approvalCeilingMicrocents !== undefined
            ? { approvalCeilingMicrocents: input.approvalCeilingMicrocents }
            : {}),
          ...((!composed && !privateDecision && held === undefined) ||
          this.#checkDispatchAdmission === undefined
            ? {}
            : { checkDispatchAdmission: this.#checkDispatchAdmission }),
          eventConsumption,
          ownerId: this.#ownerId,
          ...(this.#effectJournalFactory === undefined
            ? {}
            : { effectJournal: this.#effectJournalFactory }),
          ...(this.#effectResume === undefined ? {} : { effectResume: this.#effectResume }),
          host: this.#host,
          executor: this.#executor,
          bus,
          capacity: this.#capacity,
          onSettled: (settledRunId) => this.#retainSettled(settledRunId),
          onDetached: (detachedRunId) => {
            if (this.#runs.get(detachedRunId) === execution) {
              this.#runs.delete(detachedRunId);
              const index = this.#settledOrder.indexOf(detachedRunId);
              if (index >= 0) this.#settledOrder.splice(index, 1);
            }
          },
          resolverCapabilities: this.#resolverCapabilities,
          maxTokensEstimate: this.#maxTokensEstimate,
          ...(this.#resolvePrice === undefined ? {} : { resolvePrice: this.#resolvePrice }),
          ...(this.#resolveEndpoint === undefined
            ? {}
            : { resolveEndpoint: this.#resolveEndpoint }),
          ...(this.#onUnpriced === undefined ? {} : { onUnpriced: this.#onUnpriced }),
          ...(this.#onLegacyMediaJobHold === undefined
            ? {}
            : { onLegacyMediaJobHold: this.#onLegacyMediaJobHold }),
          checkpoint,
          ...(recoveryJobs === undefined ? {} : { recoveryJobs }),
          restoredNodeDeadlineStarts,
          ...(resumePreparation === undefined ? {} : { resumePreparation }),
        }),
    );
    // A cancel while the known run is still being prepared must never schedule before lease adoption.
    // Carry that intent into the passive execution, then let the existing refused-admission path settle it.
    const cancelPreparation = (): void => execution.cancelResumePreparation();
    preparingSignal.addEventListener('abort', cancelPreparation);
    if (preparingSignal.aborted) cancelPreparation();
    try {
      const admitted =
        held === undefined
          ? await execution.prepareResumeAdmission()
          : await execution.prepareHeldResume().then(() => true);
      // Passive admission can outlive the lease TTL. Renew the EXACT acquired fence after every
      // preparation/context/effect await, before registration, checkpoint activation or any key/poll.
      // A second acquire would mint a generation and could replace a successor's claim. Heartbeat
      // instead renews the same owner/generation atomically, including an expired but untaken claim.
      // Refused admission also needs this proof before its ordered writer settles the run.
      let ownershipConfirmed: boolean;
      try {
        ownershipConfirmed = await this.#host.runLeases.heartbeat(
          input.runId,
          fence,
          RUN_LEASE_TTL_MS,
        );
      } catch (cause) {
        throw new EngineStateError(
          'run_owned_elsewhere',
          'run ownership could not be confirmed; retry the resume',
          { runId: input.runId, cause },
        );
      }
      if (!ownershipConfirmed)
        throw new EngineStateError(
          'run_owned_elsewhere',
          'run ownership changed during resume preparation; retry the resume',
          { runId: input.runId },
        );
      if (held !== undefined) {
        execution.verifyHeldResumeAdmission();
        execution.protectHeldResume();
        this.#runs.set(input.runId, execution);
        execution.adoptLease(fence);
        await execution.beginHeldResume();
        return execution.handle;
      }
      if (!admitted || preparingSignal.aborted) {
        execution.adoptLease(fence, false);
        await execution.refuseResume();
        this.#runs.set(input.runId, execution); // retain the already-closed outcome, never dispatch it
        return execution.handle;
      }
      this.#runs.set(input.runId, execution);
      // beginResume re-resolves the workflow context (not checkpointed) then drives: kick if the gate was
      // already resolved in the prior process (no re-apply), else apply the decision. A media-ONLY resume
      // (no gate) re-attaches + re-polls the parked job(s). The events buffer on the returned handle.
      // The engine acquired this fence before the checkpoint was read (§4); the execution adopts it rather
      // than acquiring again — a second acquire would bump the generation and fence the engine's own
      // in-flight claim, which is the subtlest way to get this wrong.
      execution.adoptLease(fence);
      if (isGateResume && input.gateId !== undefined && input.decision !== undefined) {
        await execution.beginResume(
          input.gateId,
          input.decision,
          checkpoint.resolvedGateIds.includes(input.gateId),
        );
      } else {
        await execution.beginResumeWaits();
      }
    } catch (error) {
      // resume() validates the gate AFTER rehydration; an unknown_gate / run_not_paused /
      // pending_gate_requires_decision throw must not strand the half-initialized execution in #runs (a retry
      // would then wrongly hit run_already_active) or leave work installed by checkpoint activation.
      // Retire and join BEFORE dropping it or releasing its fence: no returned handle exists to retain
      // a heartbeat/raw port after this rejection authorizes the caller's host teardown.
      await execution.abandon();
      this.#runs.delete(input.runId);
      // A cleanup I/O fault must not replace the safe admission refusal with raw host content.
      // This exact-fence release cannot delete a successor; failure leaves only our original TTL.
      await this.#releaseReconcileClaim(input.runId, fence);
      throw error;
    } finally {
      preparingSignal.removeEventListener('abort', cancelPreparation);
    }
    // **No release here — the resumed execution owns its own lease lifetime now.**
    //
    // This is where a `#releaseIfIdle(input.runId, fence)` used to sit, and it was wrong in a way worth
    // recording: `beginResume` returns as soon as the resume has been KICKED, not when the run has finished
    // or re-parked. Releasing on that return handed the lease back while the run was still executing, so the
    // resumed leg's very next durable write was fenced out by its own release — every cross-process gate
    // resume stopped dead with no terminal and hung its caller.
    //
    // Ownership is given up at the two moments the process actually stops working on the run, both inside
    // the execution where that is observable: `#emitPausedOnce` releases on a gate park (§4), and `#settle`
    // releases after the terminal is durable. A run abandoned without reaching either is covered by the TTL,
    // which is what the TTL is for.
    return execution.handle;
  }

  async #prepareCheckpointGate(
    input: ResumeFromCheckpointInput,
    checkpoint: CheckpointState,
    plan: RunPlan,
    inputs: Readonly<Record<string, unknown>>,
    signal: AbortSignalLike,
  ): Promise<
    | {
        readonly gateId: string;
        readonly preparation: BudgetDispatchPreparation;
        readonly context: WorkflowContextProjection;
        readonly provenance: WorkflowProvenance;
      }
    | undefined
  > {
    if (input.gateId === undefined || input.decision === undefined) {
      if (
        input.composition &&
        input.gateId === undefined &&
        input.decision === undefined &&
        checkpoint.pendingGates.length
      )
        return undefined;
      if (!checkpoint.childWaits?.size && checkpoint.pendingMediaJobs.length === 0)
        throw new EngineStateError(
          'run_not_paused',
          'the run has no pending media job to re-attach',
          { runId: input.runId },
        );
      if (checkpoint.pendingGates.length > 0)
        throw new EngineStateError(
          'pending_gate_requires_decision',
          'the run also has a pending human gate',
          { runId: input.runId },
        );
      return undefined;
    }
    if (checkpoint.resolvedGateIds.includes(input.gateId)) return undefined;
    const gate = checkpoint.pendingGates.find((candidate) => candidate.gateId === input.gateId);
    if (gate === undefined)
      throw new EngineStateError(
        checkpoint.pendingGates.length === 0 ? 'run_not_paused' : 'unknown_gate',
        'no pending gate matches the supplied gateId',
        { runId: input.runId, gateId: input.gateId },
      );
    if (!gate.isBudgetGate) return undefined;
    const pending: PendingGate = {
      vertexId: gate.nodeId,
      isBudgetGate: true,
      acknowledged: true,
      ...(gate.allowance === undefined ? {} : { allowance: gate.allowance }),
    };
    const amount = budgetApprovalAmount(pending, input.decision, input.runId, input.gateId);
    if (input.decision.decision !== 'approved' || amount === undefined) return undefined;
    const prepare = this.#executor.prepareBudgetDispatch?.bind(this.#executor);
    const vertex = plan.vertices.get(gate.nodeId);
    if (
      prepare === undefined ||
      vertex === undefined ||
      (!input.composition && plan.budget === undefined)
    )
      throw new EngineStateError(
        'invalid_decision',
        'this executor cannot prepare the quoted budget dispatch; reject remains available',
        { runId: input.runId, gateId: input.gateId },
      );
    try {
      const provenance = createWorkflowProvenance(input.workflow);
      const resolved = await resolveContext(
        provenance.contextSource,
        inputs,
        this.#resolverCapabilities,
        signal,
      );
      const context = provenance.qualifyContext(resolved);
      const outputs = new Map<string, unknown>();
      for (const [nodeId, state] of checkpoint.nodeStates)
        if (state.status === 'completed') outputs.set(nodeId, state.output);
      const prepared = await prepare.call(this.#executor, {
        vertex,
        runOutputs: outputs,
        inputs,
        ctx: context,
        secretInputNames: provenance.secretInputNames,
        toolPolicy: input.workflow.workflow.tools ?? {},
        signal,
        maxTokensEstimate: this.#maxTokensEstimate,
      });
      if (prepared.kind !== 'prepared') throw new Error('preparation refused');
      assertBudgetQuoteCurrent(
        pending,
        prepared.preparation,
        input.gateId,
        input.runId,
        plan.budget?.strict_cost_cap === true,
        this.#resolvePrice,
        checkpoint.startedAtMs,
      );
      return { gateId: input.gateId, preparation: prepared.preparation, context, provenance };
    } catch {
      if (signal.aborted) return undefined; // cancel wins; passive admission will settle without egress
      throw new EngineStateError(
        'invalid_decision',
        'the quoted dispatch or current price basis no longer matches; reject remains available',
        { runId: input.runId, gateId: input.gateId },
      );
    }
  }

  /** Request cooperative cancellation, including a known run in passive resume preparation.
   * Throws {@link EngineStateError} for an unknown/terminal run. */
  cancel(runId: string): void {
    const execution = this.#runs.get(runId);
    if (execution === undefined) {
      const preparing = this.#resumingRuns.get(runId);
      if (preparing !== undefined) {
        preparing.abort();
        return;
      }
      throw new EngineStateError('unknown_run', 'no run matches the supplied runId', { runId });
    }
    execution.requestCancel();
  }

  /**
   * Crash reconciliation (startup). First drains the terminal outbox; then, for each run the store reports as
   * interrupted-and-not-resumable (started, no terminal event, not parked at a gate), persists a terminal
   * `run:failed`, continuing that run's `sequenceNumber`: `effect_needs_attention` when the run left an external
   * effect unresolved or its effect journal cannot be read, else `budget_exceeded` when ordered gate history
   * records a budget rejection, else `internal`. Returns the reconciled events. Resumable runs (parked at a gate)
   * are left for `resume`. Also left alone, for a later reconcile: a run that started within one lease TTL of now
   * (its owner may not hold its lease yet), a run whose lease this pass could not take (another process holds a
   * live one, or the lease port failed), a run whose held terminal this pass could not write or whose outbox
   * entry appeared before the repair (or the outbox could not be read again), and every run while the outbox
   * exists but cannot be read — so in those cases a crashed run can linger until a later start.
   * Report unexpected outbox, lease or repair faults once after releasing the claims. A held terminal or
   * a live lease alone is ordinary contention and does not trigger this notice.
   */
  async reconcile(onRecoveryIncomplete?: () => void): Promise<readonly RunEvent[]> {
    // **Drain the outbox FIRST (ADR-0078 §4).** A crashed process leaves its terminal here, and draining first
    // lands it in this pass, before the repair loop looks at that run. What keeps the repair off a run whose
    // terminal is held is the look at the outbox again under the repair's claim (below): without it a repair
    // would write `run:failed{internal}` for a run that actually COMPLETED, the divergence the outbox exists to
    // close.
    //
    // **The outbox is READ before the open runs are listed.** The drain drops an entry whose run is not in the
    // list, which is right only if the list is no older than the entry: an owner puts its terminal only after it
    // has attempted its own `run:started`, so an entry read first whose run is missing from a later list either has
    // a terminal in the log by then or never had a durable `run:started`, and both are drops. Listing first let a run that started, finished and
    // had its terminal refused between the two reads lose that terminal as "already landed".
    const outbox = await this.#readOutbox();
    const interrupted = await this.#host.store.listInterruptedRuns();
    let incomplete = outbox === undefined;
    const noteFailure = () => {
      incomplete = true;
    };
    const drained = await this.#drainTerminalOutbox(interrupted, outbox, noteFailure);
    const reconciled: RunEvent[] = [...drained.written];
    for (const run of interrupted) {
      // **A run whose held terminal this pass could not write is left for the next start.** Draining first only
      // protects a completed run if the repair below then stays away from it: repairing now would write
      // `run:failed` past the held `run:completed`, and the next drain would drop that entry as already-terminal
      // — the completed run relabelled failed and its outputs gone, which is exactly what the outbox exists to
      // prevent (ADR-0078 §4). It keeps reporting `uncertain` until a drain can write what it holds.
      if (run.treeOwned || drained.handled(run.runId)) continue;
      if (run.resumable) {
        // A run parked at a gate is intentionally left for the checkpoint/resume path (1.R):
        // rehydrating its full RunExecution from the persisted step_executions + run_events is the
        // Checkpointer's job, not 1.N's, and failing it here would destroy the resumability 1.R
        // restores. Until 1.R wires that rehydration, resume() on a not-yet-rehydrated run throws
        // unknown_run by design — never silently, and never a corrupted half-run.
        continue;
      }
      // **A run younger than one lease TTL is left alone.** Its owner persists `run:started` before it can take
      // the lease (the lease row needs the run row, ADR-0079 §3), so a run with no lease yet may be one that
      // started a moment ago in another process; and a run started by a version that takes no lease at all
      // looks the same. Past one TTL, a run with no live lease is treated as crashed, as before.
      if (this.#startedWithinLeaseTtl(run)) continue;
      const repaired = await this.#repairInterrupted(run, noteFailure);
      if (repaired !== undefined) reconciled.push(repaired);
    }
    if (incomplete) onRecoveryIncomplete?.();
    return reconciled;
  }

  async #repairInterrupted(
    run: InterruptedRun,
    noteFailure: () => void,
  ): Promise<RunEvent | undefined> {
    // **Never terminate a run another process is working on (ADR-0079 §7).** `reconcile()` writes a
    // terminal for every non-resumable interrupted run, and it runs from a process that may not own any of
    // them. A run holding a LIVE lease is mid-execution somewhere else — leaving it interrupted is correct,
    // because whoever owns it will settle it.
    //
    // An EXPIRED lease is taken over rather than ignored, and the takeover is what makes this safe: the
    // acquire bumps the generation, so if the dead owner ever wakes, its every write is fenced. Reconciling
    // under the old generation would leave a zombie able to append past the terminal written here.
    const fence = await this.#claimForReconcile(run.runId, noteFailure);
    if (fence === undefined) return undefined;
    try {
      // **Look at the outbox again, under the claim.** The read above may predate this run's owner putting
      // its terminal there: the owner was still holding its lease, writing a terminal the store then refused.
      // The owner puts before it releases its lease, so with the claim taken any such entry is visible now —
      // and repairing past it would relabel a completed run failed and let the next drain drop its outputs.
      const held = await this.#readOutbox();
      if (held === undefined) {
        noteFailure();
        return undefined;
      }
      if (held.some((event) => event.runId === run.runId)) return undefined;
      const event = RunEventSchema.parse({
        type: 'run:failed',
        runId: run.runId,
        timestamp: this.#host.clock.now(),
        sequenceNumber: run.lastSequenceNumber + 1,
        error: {
          ...(await this.#reconciledFailure(run)),
          retryable: false,
          correlationId: this.#host.ids.newId(), // matches the #settle / node:failed live-failure paths
        },
        partialOutputs: {},
      });
      // **`reconcile()` is a SECOND durable write path** — it bypasses `#emitDurable` entirely, so every
      // property established at that choke point has to be re-established here or it holds for one of two
      // writers (ADR-0078 §3). It passes the guard with the belief it actually has: `listInterruptedRuns`
      // read `lastSequenceNumber` from the durable rows, so a run another process has since advanced —
      // or settled — makes this append fail closed instead of appending a second terminal past it.
      await this.#host.store.persistEvent(event, {
        expectedLastSequenceNumber: run.lastSequenceNumber,
        fence,
      });
      // Reclaim the crashed run's media references at this terminal (1.AF/D11, ADR-0042 §4): a
      // non-resumable run never ran its in-process #reclaimRunMedia (the process died), and reconcile()
      // bypasses #emitDurable, so without this the run's `run`-kind refs survive forever and the partial
      // media is never GC-eligible (refcount stuck > 0). Best-effort + idempotent like the in-process
      // sweep — a retention failure must never abandon reconciliation (mirrors RunExecution's
      // #bestEffortMediaRef; reclaimRun on a run with no rows is a harmless no-op).
      await this.#bestEffortReclaim(run.runId);
      return event;
    } catch (error) {
      if (!expectedReconcileRace(error)) noteFailure();
      // A store fault reconciling one run must not abandon the rest: skip it (it stays interrupted
      // and is retried on the next reconcile). Reconciliation is best-effort and idempotent.
      return undefined;
    } finally {
      // Give the takeover claim back either way. The run is settled (nothing left to own) or the write
      // failed (the next reconcile re-claims, bumping the generation again) — holding it would only block
      // the retry for a TTL. The generation still only moves forward, so nothing is un-fenced by this.
      await this.#releaseReconcileClaim(run.runId, fence, noteFailure);
    }
  }

  /**
   * Take ownership of an interrupted run so it can be reconciled, or decline it (ADR-0079 §7).
   *
   * Returns `undefined` — "leave this run alone" — whenever the takeover does not succeed, which is exactly
   * when another process holds a LIVE lease on the run. That is `acquire`'s own rule ("a different owner
   * holding a live lease is the only refusal"), so the acquire IS the check; an expired lease is a takeover
   * that bumps the generation, which is what fences the dead owner if it ever wakes.
   *
   * Deliberately not a `read` followed by an `acquire`. The read would be redundant with the refusal and,
   * worse, not atomic with it — the lease can expire or change hands between the two, so the pair can decide
   * on a state that no longer holds while the acquire alone decides inside one transaction.
   */
  /** Epoch-ms now, derived from the host's ISO clock — core has no second notion of time (ADR-0079 §6). */
  #nowMs(): number {
    return Date.parse(this.#host.clock.now());
  }

  /**
   * Retain a settled run, and evict the oldest once more than
   * {@link ADMISSION_CEILINGS.retainedSettledRuns} are held (`CR-33`).
   *
   * **What eviction costs, stated rather than discovered.** A retained settled run exists so `resume` and
   * `cancel` can answer `run_already_terminal` instead of `unknown_run` — that is the whole reason the map
   * kept them. After eviction those calls report `unknown_run`, which is a less specific answer to a
   * question about a run that finished long ago. That is the trade a bound buys: without it a long-lived
   * host running many workflows grows forever, and "forever" is not a nicer answer to anything.
   *
   * The run's OUTCOME is not lost — it is in the durable log, which is where a surface reads a finished
   * run's result from anyway (`relavium logs <runId>`). Only the in-memory shortcut goes.
   *
   * **It also drops `resumeFromCheckpoint`'s `run_already_active` guard for that run**, which the first
   * version of this comment did not say. That is a convenience refusal rather than a safety one, and the
   * safety it looks like it provides lives elsewhere: `resumeFromCheckpoint` independently refuses a
   * checkpoint whose `runStatus` is terminal and returns a closed handle. The one shape that slips through
   * is a run whose terminal WRITE failed — `durability: 'uncertain'`, terminal held in the outbox — where the
   * checkpoint does not yet read terminal. Re-driving that run is what `reconcile()` exists to do, so the
   * outcome is the intended recovery rather than a hazard; it is recorded here because a reader deciding
   * whether eviction is safe should not have to re-derive it.
   *
   * Idempotent on a repeated settle: `#settleFenced` and `#settle` can both reach `onSettled` for the same
   * run, and a second entry would evict a live run one slot early.
   */
  #retainSettled(runId: string): void {
    if (this.#settledOrder.includes(runId)) {
      return;
    }
    this.#settledOrder.push(runId);
    while (this.#settledOrder.length > ADMISSION_CEILINGS.retainedSettledRuns) {
      const evicted = this.#settledOrder.shift();
      if (evicted !== undefined) {
        this.#runs.delete(evicted);
      }
    }
  }

  async #claimForReconcile(runId: string, noteFailure?: () => void): Promise<RunFence | undefined> {
    // **Never claim a run THIS engine is executing.** `acquire`'s refusal rule is "a different owner holding
    // a live lease", so for our OWN runs it is not a refusal at all — it is a renewal that bumps the
    // generation, which would fence our live execution out at its next write and then delete its row in the
    // caller's `finally`. The lease cannot express this because the two claimants share an `ownerId`; the
    // in-memory run table can, and it is the authority on what this process is running.
    if (this.#runs.has(runId) || this.#resumingRuns.has(runId)) return undefined;
    try {
      return await this.#host.runLeases.acquire(runId, this.#ownerId, RUN_LEASE_TTL_MS);
    } catch {
      noteFailure?.();
      // A lease port that cannot be reached is not licence to reconcile blind — the whole point is to avoid
      // terminating somebody else's run, and an unreachable lease means we cannot tell. Fail closed.
      return undefined;
    }
  }

  /**
   * Run `body`, releasing the resume-path lease if it throws (ADR-0079 §4: "every refusal path also releases
   * what it just took"). The claim was taken before the checkpoint was read, so every exit between there and
   * `adoptLease` owns that obligation — including the ones that throw rather than return.
   *
   * **`return await`, not `return`.** The signature already returned a `Promise`, but the body was returned
   * un-awaited — so a REJECTING async body skipped the catch entirely and stranded the claim for a full TTL.
   * Latent while the only caller was the synchronous `buildRunPlan`; the store read this now also guards is
   * genuinely async, and a helper whose whole job is "release on throw" must not have a class of throw it
   * cannot see.
   */
  // Only the exact bound invocation can repair its own terminal. Generic
  // startup never sees this outbox. A refusal preserves the held entry.
  async #recoverTreeTerminal(
    input: ResumeFromCheckpointInput,
    fence: RunFence,
    cp: CheckpointState,
  ): Promise<RunEvent | undefined> {
    const { runId, composition } = input;
    const event = (await this.#host.terminalOutbox.list()).find((item) => item.runId === runId);
    if (!event) return;
    const refuse = () =>
      new EngineStateError(
        'admission_record_unreadable',
        'The held workflow outcome cannot be reconciled with its original run.',
        { runId },
      );
    if (
      !composition ||
      !composition.owns?.(fence) ||
      (event.type !== 'run:completed' &&
        event.type !== 'run:failed' &&
        event.type !== 'run:cancelled') ||
      event.parentRunId !== cp.parentRunId ||
      event.sequenceNumber <= cp.lastSequenceNumber ||
      cp.pendingDispatchHold ||
      hasBlockedDispatch(cp) ||
      cp.pendingMediaJobs.length ||
      (event.type === 'run:completed' &&
        (cp.pendingGates.length ||
          cp.childWaits?.size ||
          cp.budgetRejections.length ||
          event.totalCostMicrocents !== cp.cumulativeCostMicrocents ||
          input.workflow.workflow.nodes.some((node) => !cp.nodeStates.has(node.id))))
    )
      throw refuse();
    if (this.#effectResume && (await this.#effectResume.unresolvedForRun(runId)).length)
      throw refuse();
    composition.descendantUsage?.();
    if (!isBoundComposition(composition, runId, input.workflow) || !composition.owns(fence))
      throw refuse();
    await this.#host.store.persistEvent(event, {
      expectedLastSequenceNumber: cp.lastSequenceNumber,
      fence,
    });
    await this.#forgetOutbox(runId);
    return event;
  }

  async #releaseFenceOnThrow<T>(
    runId: string,
    fence: RunFence,
    body: () => T | Promise<T>,
  ): Promise<T> {
    try {
      return await body();
    } catch (error) {
      await this.#releaseReconcileClaim(runId, fence);
      throw error;
    }
  }

  /** Release the exact claim without replacing the primary outcome on cleanup faults. */
  async #releaseReconcileClaim(
    runId: string,
    fence: RunFence,
    noteFailure?: () => void,
  ): Promise<void> {
    try {
      await this.#host.runLeases.release(runId, fence);
    } catch {
      // Preserve the primary refusal/no-op/reconcile result; this exact claim expires on its TTL.
      noteFailure?.();
    }
  }

  /**
   * Retry every terminal a prior process could not write, and forget the ones that no longer need retrying.
   *
   * **A drained entry is reconciled against the log, not replayed blindly.** An entry whose run already
   * carries a durable terminal is DROPPED rather than appended — the original write may have committed and
   * only its acknowledgement been lost, and appending would break exactly-one-terminal in the other
   * direction. That check is why this reads the run's events before writing anything.
   *
   * Best-effort throughout: a store still refusing, or an outbox that cannot be read, leaves the entry for
   * the next start. Nothing here may throw, because `reconcile()` must repair every OTHER run even when one
   * of them cannot be repaired.
   */
  /**
   * Retry every terminal a prior process could not write — the PUBLIC entry point, and it exists because
   * without one the mechanism was unreachable.
   *
   * `reconcile()` drains as its first step, but when this was added `reconcile()` had no shipping caller: it
   * also REPAIRS every interrupted run, which is a much larger behaviour to switch on. That left `CR-92`'s
   * outbox written, tested, certified — and dead. A user who saw the `uncertain` exit code had no command
   * that would ever move their run to `durable`, while the exit code's own documentation said one would.
   * Draining is the narrow half a surface can call with no other consequence: it writes only terminals the
   * engine itself already produced, and only for runs whose log still lacks one. The CLI now calls
   * `reconcile()` itself (at `run`/`gate` start and on Home open, 2.6.G); this entry point stays for a
   * surface that wants the drain without the repair.
   */
  async drainTerminalOutbox(): Promise<readonly RunEvent[]> {
    // Outbox before list, as in `reconcile()`.
    const outbox = await this.#readOutbox();
    const interrupted = await this.#host.store.listInterruptedRuns();
    return (await this.#drainTerminalOutbox(interrupted, outbox)).written;
  }

  /** The outbox's entries, or `undefined` when it cannot be read. */
  async #readOutbox(): Promise<readonly RunEvent[] | undefined> {
    try {
      return await this.#host.terminalOutbox.list();
    } catch {
      return undefined;
    }
  }

  /**
   * Whether `run` started within one lease TTL of now by this host's clock, on either side: a start slightly in the
   * future (skew between processes) counts as recent, but one more than a TTL ahead means the clock moved, and the
   * run falls back to the lease rule rather than waiting for the clock to catch up.
   */
  #startedWithinLeaseTtl(run: InterruptedRun): boolean {
    if (run.startedAtMs === undefined) return false;
    const age = this.#nowMs() - run.startedAtMs;
    return age > -RUN_LEASE_TTL_MS && age < RUN_LEASE_TTL_MS;
  }

  /**
   * The error a reconciled run is settled with. An unresolved external effect comes first: such a run must not
   * read as an ordinary `internal` failure, because a caller re-runs those, and §8 of effect-journal.md says an
   * unresolved effect is surfaced and never retried automatically. A journal that cannot be read counts as
   * unresolved, as it does at the resume gate.
   */
  async #reconciledFailure(
    run: InterruptedRun,
  ): Promise<{ readonly code: ErrorCode; readonly message: string }> {
    if (this.#effectResume !== undefined) {
      let unresolved: readonly UnresolvedEffect[] | undefined;
      try {
        unresolved = await this.#effectResume.unresolvedForRun(run.runId);
      } catch {
        unresolved = undefined;
      }
      if (unresolved === undefined) {
        return {
          code: 'effect_needs_attention',
          message:
            'the run was interrupted before completion and its effect journal could not be read; check its ' +
            'external effects before running it again',
        };
      }
      if (unresolved.length > 0) {
        return {
          code: 'effect_needs_attention',
          message:
            `the run was interrupted before completion with ${String(unresolved.length)} external effect(s) ` +
            'unresolved: ' +
            describeUnresolvedEffects(unresolved) +
            '. Check the target before running it again.',
        };
      }
    }
    return run.budgetRejected === true
      ? {
          code: 'budget_exceeded',
          message: 'the recorded budget rejection was reconciled before completion',
        }
      : {
          code: 'internal',
          message: 'the run was interrupted before completion and reconciled on restart',
        };
  }

  /**
   * Write every held terminal it can. `written` are the terminals that landed. `handled(runId)` keeps
   * repair off every entry, including a failed write or a declined claim. A failed outbox read
   * (`held` is `undefined`) keeps repair off every run, because nothing
   * can then prove a run has no terminal waiting — {@link reconcile} repairs none of them rather than risk
   * relabelling a completed run. `held` must be read before `interrupted` is listed (see {@link reconcile}).
   */
  async #drainTerminalOutbox(
    interrupted: readonly InterruptedRun[],
    held: readonly RunEvent[] | undefined,
    noteFailure?: () => void,
  ): Promise<{
    readonly written: readonly RunEvent[];
    readonly handled: (runId: string) => boolean;
  }> {
    if (held === undefined) return { written: [], handled: () => true };
    // `listInterruptedRuns` is the port's own answer to "does this run still lack a terminal" — a run that
    // has one is not in it. Using it rather than adding a read method keeps the drain inside the three
    // methods `RunStore` already declares, which is what lets a Phase-2 cloud store implement this at all.
    const stillOpen = new Map(interrupted.map((r) => [r.runId, r]));
    const written: RunEvent[] = [];
    const handled = new Set<string>();
    for (const event of held) {
      const runId = event.runId;
      if (runId === undefined) continue;
      // The interrupted snapshot predates this drain. Never repair a run whose
      // terminal was just written, even after its outbox entry was removed.
      handled.add(runId);
      const open = stillOpen.get(runId);
      if (open === undefined) {
        // Either the terminal DID land and only its acknowledgement was lost, or the run has no durable
        // `run:started` at all. Both mean appending would make things worse — a second terminal in the first
        // case, a headless log in the second — so the entry is dropped, never replayed.
        await this.#forgetOutbox(runId, noteFailure);
        continue;
      }
      // Retain this entry for a bound tree reopen. The in-memory store
      // shares an outbox between ordinary runs and composition members.
      if (open.treeOwned) continue;
      // **A run another process is actively running must not receive a DEAD process's terminal.** The same
      // §7 hazard `reconcile()` has, and it is sharper here: the held event is a terminal a crashed process
      // built from ITS view of the run. If a live owner has since resumed that run — a gate resume, say —
      // writing this would durably contradict the run it is finishing right now. Left in the outbox and
      // re-evaluated on the next start, when it will almost always be dropped as already-terminal.
      const fence = await this.#claimForReconcile(runId, noteFailure);
      if (fence === undefined) continue;
      try {
        await this.#host.store.persistEvent(event, {
          expectedLastSequenceNumber: open.lastSequenceNumber,
          fence,
        });
        await this.#forgetOutbox(runId, noteFailure);
        // The D11 terminal sweep, exactly as `reconcile()`'s own repair arm does it (ADR-0042 §4). The
        // crashed process never ran its in-process reclaim — that is why the terminal is here — so without
        // this the run's media references survive forever and its partial media is never GC-eligible.
        await this.#bestEffortReclaim(runId);
        written.push(event);
      } catch (error) {
        if (!expectedReconcileRace(error)) noteFailure?.();
        // Still unwritable, or another process moved the log first. The entry stays for the next start; the
        // run keeps reporting `uncertain`, and `reconcile()` leaves it unrepaired.
      } finally {
        await this.#releaseReconcileClaim(runId, fence, noteFailure);
      }
    }
    return { written, handled: (runId) => handled.has(runId) };
  }

  /** Drop an outbox entry, swallowing a failure — a stale entry costs one read next start, never a wrong terminal. */
  async #forgetOutbox(runId: string, noteFailure?: () => void): Promise<void> {
    try {
      await this.#host.terminalOutbox.remove(runId);
    } catch {
      // The next drain re-evaluates it against the log and drops it again.
      noteFailure?.();
    }
  }

  /** Best-effort terminal media-ref reclaim for a reconciled run — swallows a sync throw + an async
   *  rejection so retention never breaks reconciliation (ADR-0042 §3-4; retention is never run-correctness). */
  async #bestEffortReclaim(runId: string): Promise<void> {
    const port = this.#host.mediaReferences;
    if (port === undefined) {
      return;
    }
    try {
      await port.reclaimRun(runId);
    } catch {
      // best-effort retention; reconciliation is unaffected
    }
  }
}
