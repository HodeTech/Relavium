import type { WorkflowContextProjection } from '../interpolation/provenance.js';
/**
 * The `NodeExecutor` seam (1.N) — the boundary the run loop dispatches each ready vertex through, and
 * the contract the later workstreams **fill**: the `AgentRunner` (1.O) for `agent` vertices and the
 * node-type handlers (1.P) for `condition` / `transform` / `fan_out` / `fan_in` / `input` / `output` /
 * `human_in_the_loop`. 1.N owns the *loop* (readiness, skip-propagation, the event stream, the
 * exactly-one-terminal-event guarantee, cancellation); it does **not** execute node bodies. Keeping the
 * executor an injected interface lets the loop be proven end-to-end with stub executors before 1.O/1.P
 * exist, and lets a real executor plug in unchanged.
 *
 * A node sees only its **declared inputs** (its config block + the settled upstream outputs it resolves
 * `{{ … }}` against), never the whole run state or another node's transcript — context isolation
 * ([shared-core-engine.md](../../../../docs/architecture/shared-core-engine.md)). Streaming events a
 * node produces mid-execution (`agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` /
 * `cost:updated` / `agent:file_patch_proposed`) are emitted through {@link NodeExecContext.emit}; the
 * envelope (`runId` / `timestamp` / `sequenceNumber`) is stamped centrally by the bus, so a node hands
 * over only the event body. A node is responsible for sanitizing its own `toolInput` (no secrets)
 * before emitting — the producer-side translation point validates, it does not redact.
 */

import type {
  AbortSignalLike,
  ErrorCode,
  HumanGatePausedEvent,
  LlmProviderId,
  MediaBilledModality,
  TokensUsed,
  ToolPolicy,
  WorkflowAttemptEvidence,
} from '@relavium/shared';

import type { LlmInvocationOptions, MediaJobStatus } from '@relavium/llm';

import type { CheckpointPendingMediaJob } from './checkpoint.js';
import type { RunEventDraft } from './event-bus.js';
import type { PlanVertex } from '../run-plan.js';

/** The gate-type triad (`approval` | `input` | `review`), derived from the event contract. */
export type GateType = HumanGatePausedEvent['gateType'];

/** The event types a node may emit *during* its own execution (carried on the run/session envelope). */
type InNodeEventType =
  | 'agent:token'
  | 'agent:reasoning'
  | 'agent:tool_call'
  | 'agent:tool_result'
  | 'cost:updated'
  | 'agent:file_patch_proposed';
// `budget:estimate_committed` (ADR-0074 §2) is deliberately NOT here, and the reason is easy to get backwards.
// It IS produced from inside a turn — in the same callback that emits `cost:updated`, right after
// `settleAtReservedEstimate()` — so this list looks like its home. But this port is the STREAMED channel
// (`#nodeEmit` → `#bus.emit`), and §2 requires the commitment to be DURABLE: it exists precisely so the amount
// survives a crash. The governor owns its own durable hook instead (`engine.ts` wires its `emit` straight to
// `#emitDurable`), which is why adding the literal here forces `#nodeEmit`'s exhaustiveness guard to route a
// durable event down a streaming path. If you came here to add it, add it to the governor's emit type instead.

/** Distribute `Omit` across each union member so the discriminated union (and `.type` narrowing) survives. */
type DistributiveKeyOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * An in-node streaming event body — one of the in-node event types, minus the envelope the bus stamps
 * (`runId` / `sessionId` / `timestamp` / `sequenceNumber`). The executor sets the payload (incl.
 * `nodeId`); the engine attaches the correlation key + sequence. Distributive, so a consumer can narrow
 * on `event.type` and reach a member's own fields (e.g. `cost:updated`'s `costMicrocents`).
 */
export type NodeStreamEvent = DistributiveKeyOmit<
  Extract<RunEventDraft, { type: InNodeEventType }>,
  'runId' | 'sessionId'
>;

/** A node failure mapped to the closed `ErrorCode` taxonomy (`@relavium/shared`, error-handling.md). */
export interface NodeFailure {
  readonly code: ErrorCode;
  /** User-safe, secret-free; the internal correlation id rides the event, not this message. */
  readonly message: string;
  readonly retryable: boolean;
}

/** A node's request to suspend the run at a human gate (`human_in_the_loop` → `human_gate:paused`). */
export interface GateRequest {
  /** Stable id the resume path keys on; the engine generates one when the executor omits it. */
  readonly gateId?: string;
  readonly gateType: GateType;
  readonly message: string;
  readonly assignee?: string;
  readonly timeoutMs?: number;
  /**
   * What the engine does if the gate's `timeoutMs` elapses with no decision (1.Q): `approve` auto-resolves
   * the gate as approved (`decidedBy: 'timeout'`, the run continues) — except on an `input` gate, which
   * cannot be approved, so the refused auto-approval fails the run with `run_timeout`; `reject` fails the
   * run with `run_timeout` (execution-model.md `AwaitingGate → Failed`). The handler supplies it from the node's
   * `timeout_action` (defaulting to the safe `reject`); it is only acted on when `timeoutMs` is set.
   */
  readonly timeoutAction?: 'approve' | 'reject';
  /** The wall-clock deadline; the engine computes it from `timeoutMs` against its clock when omitted. */
  readonly expiresAt?: string;
  /**
   * Budget-gate only (ADR-0028, 1.AC): the figures carried on the paired `budget:paused` event so a
   * surface can show spent/limit before it decides whether to continue.
   */
  readonly spentMicrocents?: number;
  readonly limitMicrocents?: number;
  /**
   * Set by the budget governor so the engine can treat a `rejected` decision as a run-level
   * `budget_exceeded` failure rather than completing the gate vertex.
   */
  readonly isBudgetGate?: boolean;
  /** Safe frozen quote; authoritative persistence and activation are the Step 10 protocol. */
  readonly allowanceQuote?: import('./budget-allowance.js').AllowanceQuoteResult;
}

/**
 * An async media-generation job the executor submitted but cannot await synchronously (Sora/Veo,
 * minute-scale LROs — 1.AG Section D, [ADR-0045](../../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)).
 * The executor resolved the provider + submitted the job (`generateMedia` → `{ jobId }`); the ENGINE then
 * owns the poll/checkpoint/resume/cancel loop. The opaque `jobId` is re-polled (never re-submitted), so the
 * record identifies the adapter and result modality. Reopening a persisted job requires proof of
 * the original provider account. The key is never persisted. The engine freezes the billed volume
 * and accepted cost when recording the job (ADR-0074 §3).
 */
export interface MediaJobSubmission {
  readonly jobId: string;
  readonly provider: LlmProviderId;
  readonly model: string;
  readonly modality: MediaBilledModality;
  /** The authored output volume (count for image; duration_seconds for audio/video) → the realized cost addend. */
  readonly units: number;
  /** Optional override of `MEDIA_JOB_POLL_DEFAULTS.deadlineMs`; the engine computes `deadlineAt` against its clock. */
  readonly deadlineMs?: number;
}

/**
 * The result of executing one vertex. Discriminated on `kind`:
 * - `completed` — the node produced an `output` (and, for an LLM node, `tokensUsed`).
 * - `failed` — a classified failure; the run loop maps it to `node:failed` and fails the run (node
 *   retry above the provider chain is 1.S, layered later).
 * - `branch` — a `condition` node's routing: `selected` lists the immediate target vertex ids to keep
 *   live; every other dependent of the condition is skip-propagated by the loop.
 * - `paused` — a `human_in_the_loop` node suspends the run; the loop emits `human_gate:paused`, parks
 *   the gate, and continues other branches until it resumes via `engine.resume`.
 * - `media_job` — a generative node submitted an async media job; the loop emits `media_job:submitted`,
 *   parks the node (reusing the gate suspend machinery), and drives the poll loop to terminal (1.AG Section D).
 */
export type NodeOutcome =
  | {
      readonly kind: 'completed';
      readonly output: unknown;
      readonly tokensUsed?: TokensUsed;
      readonly evidence?: WorkflowAttemptEvidence;
    }
  | {
      readonly kind: 'failed';
      readonly error: NodeFailure;
      readonly evidence?: WorkflowAttemptEvidence;
    }
  | {
      readonly kind: 'branch';
      readonly output?: unknown;
      readonly selected: readonly string[];
      readonly tokensUsed?: TokensUsed;
    }
  | { readonly kind: 'waiting_child'; readonly runId: string }
  | { readonly kind: 'paused'; readonly gate: GateRequest }
  | { readonly kind: 'media_job'; readonly job: MediaJobSubmission };

/** A registered receipt scope has accounting/settlement authority only (ADR-0103). */
export interface NodeReceiptContext {
  readonly money: import('./money-durability.js').TurnMoneyPort;
  readonly effects?: Pick<import('@relavium/shared').EffectDispatchPort, 'settle' | 'discard'>;
  readonly updateCost: (event: Extract<NodeStreamEvent, { type: 'cost:updated' }>) => void;
  readonly continueReceipt: <T>(
    operation: (receipt: NodeReceiptContext) => Promise<T>,
  ) => Promise<T>;
}

/** The context handed to a node executor for one dispatch of one vertex. */
export interface NodeExecContext {
  /** The child must already be bound to this dispatch. Never allocate on this path. */
  readonly rejoinChild?: true;
  /** Only a subworkflow handler may present this parent lease for a child creation. */
  readonly parentLane?: import('./composition-lane.js').CompositionLane;
  readonly parentFence?: import('@relavium/shared').RunFence;
  readonly scopedSpendOwner?: NonNullable<
    import('./agent-turn.js').AgentTurnParams['scopedSpendOwner']
  >;
  /**
   * Register a child before invoking it. Raw execute settlement ends this context's future receipt entry;
   * transferred children keep their own authority. Supplied by WorkflowEngine; absent on context doubles.
   */
  readonly continueReceipt?: <T>(
    operation: (receipt: NodeReceiptContext) => Promise<T>,
  ) => Promise<T>;
  /** The vertex being executed — its engine type, config block, and un-evaluated input templates. */
  readonly vertex: PlanVertex;
  /** Settled upstream outputs by vertex id — the data the node resolves its `{{ run.outputs }}` against. */
  readonly runOutputs: ReadonlyMap<string, unknown>;
  /** The run-wide inputs (the `input` namespace); a `secret`-typed input is carried per the taint rules. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** Engine-owned clean context strings and explicit denied-key/order metadata (ADR-0113). */
  readonly ctx: WorkflowContextProjection;
  /**
   * Engine-owned immutable declared secret-input membership. Public templates preflight references;
   * expression scope construction excludes raw values and supplies denied keys. Input-node/display
   * output retains markers. Raw inputs remain trusted host data, not safe custom-executor output.
   */
  readonly secretInputNames: ReadonlySet<string>;
  /**
   * The workflow-wide tool policy (`allowedCommands` / `allowedCommandGlobs` / `allowedDomains` —
   * [ADR-0029](../../../../docs/decisions/0029-tool-policy-hardening.md)) a tool-dispatching node
   * (the `AgentRunner` 1.O, the `tool` handler 1.P) threads into the `ToolHost` dispatch. The engine
   * sources it from `workflow.tools` (empty ⇒ deny-all for allowlist-gated tools, the secure default).
   */
  readonly toolPolicy: ToolPolicy;
  /** Emit a streaming event mid-execution; the engine stamps the envelope and routes it to the bus. */
  emit: (event: NodeStreamEvent) => void;
  /**
   * The producer-await half of ADR-0036's no-drop, bounded-per-consumer buffering (`CR-30`): resolves once
   * the run's consumer has drained to its ceiling. An executor that emits an unbounded number of events —
   * a streaming agent turn is the only one today — must await this between them, or the "bounded per
   * consumer" the ADR guarantees is not enforced by anything.
   *
   * `emit` stays synchronous on purpose: making it async would push a contract change through every
   * executor to bound one producer. Optional so a test double that emits nothing need not supply it;
   * absent means "never throttle", which is the pre-`CR-30` behaviour.
   */
  readonly whenReady?: () => Promise<void>;
  /**
   * The run's elapsed-milliseconds clock — the engine's own, the one its event timestamps and node durations come
   * from. An executor that dispatches tools reads it around each dispatch and reports the span on
   * `agent:tool_result.durationMs` (the agent runner forwards it to the turn core), which is where the node's durable
   * `toolActivity` takes a call's duration from (ADR-0140 §4). Optional: a test double need not supply it, and
   * absent means "no duration is recorded", never a guess.
   */
  readonly elapsedMs?: () => number;
  /**
   * An executor that dispatches tools calls this once for EVERY tool call it attempts, BEFORE it decides anything
   * about the call (a refused or denied call is announced too) and before it enters the registry, with the id the call
   * is attributed to — a registered tool's id, or the fixed `unknown_tool` (the agent runner forwards it to the turn
   * core). The engine records the call on the node's `toolActivity` from here, so a call still running when the node
   * is cut by its deadline or abandoned after its grace window is on the terminal as an unpaired entry instead of
   * missing from it (ADR-0140 §4). Optional: a test double need not supply it, and absent means the node's trace holds
   * no call it did not announce. A call announced after the node is no longer live is ignored.
   */
  readonly onToolStart?: (toolId: string) => void;
  /** Aborts when the run is cancelled, fails elsewhere, or times out — thread it into provider/tool calls. */
  readonly signal: AbortSignalLike;
  /** 1-based attempt number for this dispatch (always 1 in 1.N; node-level retry is 1.S). */
  readonly attemptNumber: number;
  /**
   * Pre-egress budget hook (ADR-0028, 1.AC). Supplied by the run loop when a workflow `budget` is
   * configured; the agent runner forwards it into the turn core / fallback chain so every provider
   * attempt is gated before egress.
   */
  readonly preEgress?: import('./agent-turn.js').PreEgressHook;
  /** Synchronous final dispatch check after key lookup and accounting. */
  readonly admitProviderRequest?: import('./agent-turn.js').AgentTurnParams['admitProviderRequest'];
  readonly maxTokensEstimate?: number;
  /**
   * The run's money-durability port (ADR-0076 / ADR-0077) — the realized-cost ledger's START hook and the
   * single barrier the turn core joins at.
   *
   * Optional on this seam so a stub executor and the session path stay unchanged, but the run loop supplies it
   * UNCONDITIONALLY. {@link preEgress} is budget-scoped and remains installed after approval;
   * a run with no `budget` still spends real money.
   */
  readonly money?: import('./money-durability.js').TurnMoneyPort;
  /**
   * The durable effect journal for this node's dispatches (ADR-0080), with the run-path correlation already
   * closed over — only the run loop knows the `runId` and the node-retry attempt, exactly as only it knows
   * the ledger's run.
   *
   * Optional HERE and required at `ToolDispatchContext`, which is not a contradiction: a host that leaves it
   * unset gets `unwiredEffectJournal()`, which THROWS the moment an effect would go unrecorded. Absence is
   * fail-closed, not fail-open.
   */
  readonly effects?: import('@relavium/shared').EffectDispatchPort;
}

/** No execution, accounting or effect capability is available while preparing an approval. */
export type NodePreparationContext = Pick<
  NodeExecContext,
  | 'vertex'
  | 'runOutputs'
  | 'inputs'
  | 'ctx'
  | 'secretInputNames'
  | 'toolPolicy'
  | 'signal'
  | 'maxTokensEstimate'
>;

/** Process-local first-request preparation. Neither callback nor request data is durable. */
export interface BudgetDispatchPreparation {
  quote(context: {
    readonly strictCostCap: boolean;
    readonly scopedSpendOwner?: NonNullable<NodeExecContext['scopedSpendOwner']>;
    readonly resolvePrice?: import('@relavium/llm').PricingOverlay;
  }): import('@relavium/shared').AllowanceQuoteResult;
  execute(ctx: NodeExecContext): Promise<NodeOutcome>;
}

export type BudgetDispatchPreparationResult =
  | { readonly kind: 'prepared'; readonly preparation: BudgetDispatchPreparation }
  | Extract<NodeOutcome, { kind: 'failed' }>;

/** A status capability scoped to one accepted submission, with no generation authority. */
export type MediaStatusReader = (
  signal: AbortSignalLike,
  options: LlmInvocationOptions,
) => Promise<MediaJobStatus>;

/** The injected per-vertex executor. 1.O (`AgentRunner`) and 1.P (node handlers) implement it. */
export interface NodeExecutor {
  /**
   * Execute one vertex.
   *
   * **You owe the run LIVENESS, and this is where the obligation is stated**
   * ([ADR-0085](../../../../docs/decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md)
   * §1): this promise MUST settle — with any {@link NodeOutcome}, a failure included — within the grace
   * window after `ctx.signal` aborts. It is written here, at the signature an implementor actually reads,
   * rather than only in an ADR nobody opens while writing an executor.
   *
   * **And the engine does not rely on you keeping it.** It hard-races this promise, exactly as
   * [ADR-0082](../../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md)
   * §5 races a provider call, because "an `AbortSignal` is a request, not a guarantee" is as true of an
   * executor as of a provider. An implementation that ignores the signal and never settles is abandoned:
   * its vertex is closed `node:failed`, and the run reaches its bounded terminal. Registered raw/child
   * work still retains its separate host-retirement lifetime until actual settlement. Returning a
   * failure promptly is strictly better than being abandoned — the abandoned path cannot report WHY.
   *
   * A vertex carrying an authored `agent.timeout_ms` is additionally bounded by that value, absolute across
   * every attempt and re-dispatch of the node (§2).
   */
  execute(ctx: NodeExecContext): Promise<NodeOutcome>;
  /** Resolve and lower the same first request, without credentials, tools, notices or provider calls. */
  prepareBudgetDispatch?(ctx: NodePreparationContext): Promise<BudgetDispatchPreparationResult>;
  /**
   * Poll an async media job the executor previously submitted (1.AG Section D, ADR-0045 §3). The ENGINE owns
   * the poll/checkpoint/resume/cancel loop, but provider + credential resolution lives in the executor (the
   * `resolveProvider`/`keyFor` capabilities), so the engine delegates the actual poll here. The executor
   * re-resolves the adapter + key from `job.provider` and calls `provider.pollMediaJob(job.jobId, key, signal)`.
   * `signal` aborts the in-flight poll on a run cancel. Optional — an executor with no generative providers
   * (or before Section D is wired) omits it; the engine treats its absence as a host-wiring gap (`internal`).
   */
  pollMediaJob?(
    job: MediaJobSubmission,
    signal: AbortSignalLike,
    options?: LlmInvocationOptions,
  ): Promise<MediaJobStatus>;
  /**
   * ADR-0211, required for every restored job. Bind without I/O from immutable host evidence
   * matching the run, node, submission, original target and account. Return
   * undefined if proof or status authority is missing. Each read must recheck
   * access and reject on a lookup fault. A fulfilled failed status is a
   * conclusive result of the job. Never delegate to the current default route.
   */
  bindMediaJobStatus?(
    runId: string,
    job: Required<CheckpointPendingMediaJob>,
  ): MediaStatusReader | undefined;
}
