/**
 * `AgentSession` (1.V) — Relavium's **agent-first entry point**: an ongoing, multi-turn conversation
 * bound to **one** agent + its fallback chain, a first-class peer of a workflow run that **reuses the
 * same execution substrate** rather than a parallel implementation
 * ([ADR-0024](../../../../docs/decisions/0024-agent-first-entry-point-agentsession.md),
 * [agent-session-spec.md](../../../../docs/reference/contracts/agent-session-spec.md)). Each
 * `sendMessage` drives **one turn through the same turn core** a workflow `agent` node uses
 * ({@link runAgentTurn} — the correlation-agnostic core the `AgentRunner` (1.O) also wraps), so a
 * session's streaming, tool-call loop, and provider fallback are identical to a node's; only the entry
 * point and lifetime differ.
 *
 * **Scope (1.V).** This is the in-memory session DRIVER: the lifecycle (`start` / `sendMessage` /
 * `cancel`), the conversation accumulator, the session-wide cost total, the hard turn cap, and mapping a
 * classified {@link AgentTurnError} to a `session:turn_completed` error. It emits session events through
 * an **injected {@link SessionEventSink}** — wiring that sink onto the shared `RunEventBus` (per-session
 * `sequenceNumber` + gap/resync + a `SessionHandle`) is **1.W**; DB persistence + the durable
 * `SessionMessage` schema is **1.X**; resume is **1.Y**; the export serializer is **1.Z**. 1.V keeps the
 * transcript **in-memory** (`LlmMessage[]`, the in-flight content form) and persists nothing.
 *
 * The hard turn cap is the session's loud DoS fail-safe — distinct from `[chat].max_messages` (a
 * history-**trim** threshold that silently continues; later phases) and from the turn core's within-turn
 * `maxToolTurns` tool-loop guard. A `sendMessage` past the cap surfaces **loudly** with **no egress**:
 * `session:turn_completed` carrying `error.code: 'turn_limit'` — never a silent stop.
 */

import type { TurnFailureObserver } from './turn-failure.js';
import {
  executeRootCheck,
  type RootComparisonCheck,
  type RootComparisonResult,
} from './root-comparison.js';
import { HostWorkRegistry } from './host-work-registry.js';
import { LedgerDurabilityError } from './money-durability.js';
import {
  CHAT_TITLE_BYTES,
  CHAT_TITLE_OUTPUT_TOKENS,
  combineTitleExcerpts,
  modelChatName,
  type ChatTitlePurpose,
  type Agent,
  type Memory,
  type AbortSignalLike,
  type AgentApprovalRequestedEvent,
  type ContentPart,
  type ErrorCode,
  type ReasoningEffort,
  type OptionalTurnLimitKey,
  type SessionContext,
  type SessionEvidenceInput,
  type SessionInterruption,
  type SessionEvent,
  type SessionStopReason,
  type SessionToolHistoryEntry,
  type SessionTurnCompletedEvent,
  type SessionCompactionReason,
  type ToolPolicy,
  type EffectCorrelation,
  type EffectDispatchPort,
  CHAT_LIMITS,
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
  DEFAULT_COMPACT_THRESHOLD,
  RelaviumError,
  SessionInterruptionSchema,
  createSessionToolCallId,
  tighterTurnLimit,
  unwiredEffectJournal,
} from '@relavium/shared';

import {
  canUseExplicitPromptCache,
  estimateRequestTokens,
  estimateTextTokens,
  supportsRequest,
  chatTitleOutputLimit,
} from '@relavium/llm';

import { WorkflowGraphError, type GraphIssue } from '../errors.js';
import { collectAgentCeilingIssues, collectTurnLimitIssues } from '../limits.js';
import { markUntrusted, unwrapUntrusted, type Untrusted } from '../tools/untrusted.js';
import { admitInvocationInputs, invocationFrame } from './session-context.js';
import { authoredSystemPrompt, type AuthoredSystemPrompt } from './authored-system-prompt.js';
import {
  missingProviderConnection,
  resolveModelPlan,
  type ModelPlanResolver,
  resolveSingleModel,
} from './provider-resolution.js';
import {
  EvidenceProjection,
  SessionEvidenceArchive,
  structuralHistory,
  type LiveEvidence,
} from './session-evidence.js';
import { serialisedByteLength } from './size-bounds.js';
import { buildTurnMessages, type RequestMessageDecoration } from './turn-messages.js';
import {
  noRequestContext,
  renderHostNotice,
  renderTail,
  snapshotRequestContext,
  type RequestContextCapture,
  type RequestContextInput,
  type RequestContextSource,
} from './request-context.js';
import {
  admitSuppliedSpans,
  receiptsFromToolHistory,
  retainTurnReceipts,
  type TurnEvidence,
} from './turn-receipts.js';
import {
  ToolDefSchema,
  type FallbackPlanEntry,
  type LlmMessage,
  type LlmProvider,
  type PricingOverlay,
  type ProviderId,
  type ToolDef as LlmToolDef,
} from '@relavium/llm';

import {
  ToolCancelledError,
  ToolCommandStoppedError,
  ToolDeniedByUserError,
  ToolDispatchError,
  ToolPolicyError,
} from '../tools/errors.js';
import type {
  ConfirmActionHook,
  ProcessResult,
  ToolCallPart,
  ToolDef,
  ToolDispatchContext,
  ToolId,
  ToolRegistry,
} from '../tools/types.js';
import { workflowVariant } from '../tools/adaptive-workflow.js';
import { modelVisibleDescription } from '../tools/types.js';
import { newAskUserTurnState, type AskUserDelegate } from '../tools/ask-user.js';
import type { NotesSessionPort } from '../notes/tools.js';
import { READ_SKILL_FILE, USE_SKILL, type SkillSessionPort } from '../skills/tools.js';
import {
  createTextPerspectivesDelegate,
  type TextPerspectiveTurnOptions,
  type TextPerspectivesDelegate,
} from '../tools/text-perspectives.js';
import { delegateAvailable, type ToolDelegates } from '../tools/delegates.js';
import {
  AgentTurnError,
  CATALOG_DRAFT_CHANGED,
  CatalogDraftError,
  DEFAULT_AGENT_TURN_LIMITS,
  withAgentTurnLimits,
  captureAgentTurnOutcome,
  prepareAgentTurnRequest,
  type AgentTurnParams,
  type PreparedAgentTurnRequest,
  type AgentTurnLimits,
  type AgentTurnResult,
  type CatalogDraftFailureReason,
  type ChainCapabilities,
  type PreEgressHook,
  describeOfferedCommand,
} from './agent-turn.js';
import { BudgetPauseError } from './budget-governor.js';
import {
  COMPACTION_MAX_PASSES,
  authoritativeContextWindow,
  managesOwnContext,
  preparedOutputReservation,
  assertMeasuredInput,
  compactionWindows,
  compactionRequestFits,
  renderConversationToSummarise,
  prepareCompactionChunk,
} from './session-compaction.js';
import type { AbortControllerLike } from './execution-host.js';
import { effortToSend, gateReasoningEffort } from './reasoning-effort.js';
import type {
  EffortGateResult,
  ReasoningCapCheck,
  ResolveEffortTiers,
} from './reasoning-effort.js';
import type { NodeStreamEvent } from './node-executor.js';
import type { CompletedTurnSpan, SessionResumeState } from './session-resume.js';

/** The turn limits without the checkpoint: a turn that can never ask a person (compaction) keeps the hard stop. */
/** The id prefix of a tool call the PERSON typed (`!command`): it is a direct dispatch, never a model's call. */
export const USER_COMMAND_CALL_PREFIX = 'usercmd-';

/** Whether a tool call id names a command the person typed themselves (a `!` line), not one a model asked for. */
export function isUserCommandCallId(callId: string): boolean {
  return callId.startsWith(USER_COMMAND_CALL_PREFIX);
}

function withoutCheckpoint(limits: AgentTurnLimits): AgentTurnLimits {
  return {
    maxToolTurns: limits.maxToolTurns,
    maxToolCorrections: limits.maxToolCorrections,
    ...(limits.recoverToolFailures === undefined
      ? {}
      : { recoverToolFailures: limits.recoverToolFailures }),
  };
}

/** @deprecated A session cap is opt-in (ADR-0171). */
export const DEFAULT_SESSION_MAX_TURNS: number | undefined = CHAT_LIMITS.max_turns.default;

/** The auto-compaction trigger fraction when {@link SessionDeps.compactThreshold} is omitted (ADR-0062). */
export { DEFAULT_COMPACT_THRESHOLD } from '@relavium/shared';

/**
 * The hard output cap on a compaction summary (ADR-0062) — passed as the summariser turn's `maxTokens` so the
 * preamble a compaction produces is BOUNDED (an unbounded summary could defeat compaction). It also anchors
 * the auto-compaction "projected floor" thrash guard: if `base system + kept exchange + this bound` would
 * still exceed the budget, compaction cannot help and is skipped.
 */
export const COMPACTION_MAX_SUMMARY_TOKENS = 4096;

/**
 * The context-compaction summariser system prompt has MOVED to `authored-system-prompt.ts`
 * ([ADR-0081](../../../../docs/decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md) §1).
 *
 * It is authored text, and `AgentTurnParams.system` now accepts only the branded type — so it lives beside
 * the one constructor that can mint one, reachable as `authoredSystemPrompt({ kind: 'engine', prompt:
 * 'compaction' })`. It was the engine's third authored producer and the reason that arm exists at all.
 */

/** The author's request policy makes this operation ineffective; no work or lifecycle event occurs. */
export interface MemoryPolicyRefusal {
  readonly kind: 'policy_refused';
  readonly memory: 'none' | 'window';
  readonly message: string;
}

/**
 * One auxiliary request: a single, tool-less model call the HOST needs from the session's own accounted path.
 * The reviewer may call while a turn is busy ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 10);
 * draft sample evaluation is a separate foreground, idle-host operation on the bound model.
 * The prompt is named by identity, never passed as text (ADR-0081); `user` is the only dynamic input and rides a user message.
 */
export type AuxiliaryRequestInput = {
  /** The user message: framed data, never instruction. */
  readonly user: string;
  /** A model of the session's own provider. */
  readonly model: string;
  readonly maxOutputTokens: number;
  /** Sent only where the caller knows the model accepts it. */
  readonly temperature?: number;
  /** A supported tier. Reviewers prefer `off`, then the lowest verified effort. */
  readonly reasoningEffort?: ReasoningEffort;
  /** The caller's cancellation signal, including any host-enforced timeout. */
  readonly signal: AbortSignalLike;
} & (
  | {
      readonly prompt: 'chat-title';
      readonly catalogDraft?: never;
      readonly title: {
        readonly attemptId: string;
        readonly purpose: ChatTitlePurpose;
        readonly money: Required<
          Pick<
            NonNullable<SessionDeps['money']>,
            'record' | 'join' | 'beginUsageInvocation' | 'claimUsage' | 'usageDisposition'
          >
        > &
          NonNullable<SessionDeps['money']>;
        /** Host rechecks the monotonic deadline and the reviewed connection. */
        readonly current: () => boolean;
        readonly project: (text: string) => string;
      };
    }
  | {
      readonly prompt: 'authoring';
      /** The host's synchronous recheck of the exact selected catalog deployment. */
      readonly catalogDraft?: { readonly assertCurrent: () => void };
    }
  | {
      readonly prompt: 'reviewer' | 'draft-sample' | 'text-perspective';
      readonly catalogDraft?: never;
    }
);

/**
 * The closed result of an auxiliary request. `budget` is a refusal before any egress and `busy` means another auxiliary call of this session is in
 * flight (never started beside it). Nothing here carries a provider message: `failed` has a secret-free reason.
 */
type AuxiliaryUsage = { readonly input: number; readonly output: number };

export type AuxiliaryRequestResult =
  | {
      readonly kind: 'completed';
      readonly stopReason: string;
      readonly content: readonly ContentPart[];
      readonly text: string;
      readonly usage: AuxiliaryUsage;
    }
  | { readonly kind: 'budget' }
  | { readonly kind: 'busy' }
  | { readonly kind: 'cancelled'; readonly usage?: AuxiliaryUsage }
  | {
      readonly kind: 'failed';
      readonly message: string;
      readonly usage?: AuxiliaryUsage;
      readonly reason?: CatalogDraftFailureReason;
      /** The governed reservation remains held for this failed catalog draft. */
      readonly chargeUnconfirmed?: true;
    };

/**
 * The classified result of a {@link AgentSession.compact} (ADR-0062). `compacted` carries inspectable
 * deltas and summary; `nothing_to_compact` has no effective fold (including an automatic unknown-window skip); `failed` is a secret-free
 * summarisation fault; `cancelled` is an Esc/cancel mid-summary; `policy_refused` performs no work.
 */
export type CompactionResult =
  | {
      readonly kind: 'compacted';
      readonly reason: SessionCompactionReason;
      readonly summary: string;
      readonly keptMessageCount: number;
      readonly tokensBefore: number;
      readonly tokensAfter: number;
      readonly summaryUsageCoverage?: import('@relavium/shared').UsageCoverage;
      readonly summaryTokens: { readonly input: number; readonly output: number };
    }
  | { readonly kind: 'nothing_to_compact' }
  | {
      readonly kind: 'failed';
      readonly message: string;
      readonly error?: {
        readonly code: ErrorCode;
        readonly message: string;
        readonly retryable: boolean;
      };
    }
  | { readonly kind: 'budget_refused'; readonly message: string; readonly momentOpened: boolean }
  | { readonly kind: 'cancelled' }
  | MemoryPolicyRefusal;

/**
 * The result of a {@link AgentSession.trimHistory} (ADR-0062) — a deterministic, no-LLM drop. `trimmed` carries
 * the kept/dropped counts; `nothing_to_trim` means the history was already within the bound.
 */
export type TrimResult =
  | {
      readonly kind: 'trimmed';
      readonly keptMessageCount: number;
      readonly droppedMessageCount: number;
    }
  | { readonly kind: 'nothing_to_trim'; readonly messageCount: number }
  | MemoryPolicyRefusal;

/** Distribute `Omit` across each union member so the discriminated union (and `.type` narrowing) survives. */
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * A session lifecycle event body minus the envelope (`sessionId` / `timestamp` / `sequenceNumber`) the
 * transport stamps — the session counterpart of {@link NodeStreamEvent}. 1.V produces the body; 1.W's
 * bus wiring attaches the correlation key + the per-session monotonic sequence.
 */
export type SessionLifecycleEvent = DistributiveOmit<
  SessionEvent,
  'sessionId' | 'timestamp' | 'sequenceNumber'
>;

/**
 * The per-tool approval body (ADR-0057 EA5), envelope-less — a **session-carried** event the chat approval
 * regime emits through the sink. It is NOT a turn-core in-node event (so not in `NodeStreamEvent` / the run
 * path). The ENGINE emits it: the registry's `confirmDispatch` calls the dispatch context's
 * `emitApprovalRequested` port (which {@link AgentSession} wires to this sink, stamping the turn's `nodeId`)
 * for every governed dispatch, just before invoking the host's `ConfirmActionHook`.
 */
export type SessionApprovalStreamEvent = DistributiveOmit<
  AgentApprovalRequestedEvent,
  'runId' | 'sessionId' | 'timestamp' | 'sequenceNumber'
>;

/**
 * Everything a session emits, envelope-less: the `session:*` lifecycle/side bodies, the dual-envelope
 * in-turn bodies the turn core produces (`agent:token` / `agent:reasoning` / `agent:tool_call` /
 * `agent:tool_result` / `cost:updated`), and the engine-emitted `agent:approval_requested` body (ADR-0057 EA5 — the registry's
 * `confirmDispatch` emits it via the dispatch context's `emitApprovalRequested`). The injected sink receives
 * these; 1.W routes them onto the bus.
 */
export type SessionStreamEvent =
  | DistributiveOmit<
      Extract<
        import('@relavium/shared').RunEvent,
        { type: 'cost:usage_pending' | 'cost:usage_disposition' }
      >,
      'runId' | 'sessionId' | 'timestamp' | 'sequenceNumber'
    >
  | SessionLifecycleEvent
  | NodeStreamEvent
  | SessionApprovalStreamEvent;

export interface RequestComposition {
  readonly totalTokens: number;
  readonly regionTokens: number;
  readonly systemTokens: number;
  readonly memoryNone: boolean;
  readonly cacheEnabled: boolean;
}

/** The injected emission port. 1.V emits through it; 1.W implements it over the shared `RunEventBus`. */
export type SessionEventSink = (event: SessionStreamEvent) => void;

/**
 * The **reseat-less mode** projection (ADR-0057) — the engine-side, **mode-agnostic** per-turn policy a host
 * sets on the SAME session instance (no reseat, no tool-context loss). The ask / plan / accept-edits / auto
 * **enum lives in the host** (`apps/cli`, [ADR-0055](../../../../docs/decisions/0055-cli-host-capability-seam-tool-environment-factory.md)):
 * the host maps its current mode to this policy and pushes it via {@link AgentSession.setTurnPolicy}; the
 * session **snapshots it at each turn start**, so a mid-turn change applies on the next turn. Setting a policy
 * **activates the interactive-approval regime** for governed tools (the dispatch context's `approval` is
 * present), so a write/process/egress dispatch requires a `confirm` decision — fail-closed if `confirm` is
 * absent (ADR-0057 EA3). Absent (the default) ⇒ today's behavior: all granted tools advertised, no approval
 * regime (the workflow author-trust floor).
 */
export interface SessionTurnPolicy {
  readonly hostLabel?: string;
  /**
   * Whether a person can answer an approval or a question this turn. `false` marks a run where nobody can (a one-shot or non-interactive
   * run): the model's per-turn observation then says what is refused instead of what is asked. Absent ⇒ a person can answer.
   */
  readonly canAnswer?: boolean;
  readonly onToolLiveEvent?: import('../tools/types.js').ToolLiveObserver;
  /**
   * Which of the agent's granted tools to **advertise** to the model this turn (the mode advertise-filter):
   * `true` keeps the tool in the model-visible set. A tool filtered OUT is never offered, but the `confirm`
   * floor remains authoritative if the model names it anyway (best-effort filter + fail-closed gate). Absent
   * ⇒ advertise every granted tool.
   */
  readonly advertise?: (toolId: ToolId) => boolean;
  /**
   * The host's interactive per-tool approval hook ([ConfirmActionHook]{@link ConfirmActionHook}) threaded into
   * the dispatch context's approval regime. Absent **while a policy is set** ⇒ fail-closed (a governed
   * dispatch is denied — a wiring bug can't let `ask` mode write). The host's hook owns the mode policy
   * (`ask` prompts for every governed call, `plan` refuses, `accept-edits` prompts except for a file edit, `auto` approves), the once/always cache, and protected paths.
   */
  readonly confirm?: ConfirmActionHook;
}

/**
 * The session's injected dependencies — **platform capabilities only**, mirroring `AgentRunnerDeps`
 * (1.O). `resolveProvider` keeps an adapter from ever being imported by core; `keyFor` / `sleep` /
 * `now` / `onAuthError` forward into the per-turn `FallbackChain`; `preEgress` is the ADR-0028 budget
 * hook (no-op default; 1.AC supplies the estimator for both entry points through the same seam).
 */
export interface SessionDeps {
  /** Optional closed incident facts (ADR-0234). No effect on turn settlement. */
  readonly onTurnFailure?: TurnFailureObserver;
  /** Live parent binding shared with private persistence and delegated tools (ADR-0245). */
  readonly liveEvidence?: LiveEvidence;
  readonly usageStop?: import('./money-durability.js').UsageStopPort;
  readonly money?: import('./money-durability.js').TurnMoneyPort;
  readonly retainWork?: import('@relavium/llm').FallbackChainOptions['retainWork'];
  /** Resolve an authored provider id to its concrete adapter instance; `undefined` ⇒ a host-wiring gap. */
  readonly resolveProvider: (providerId: ProviderId, model?: string) => LlmProvider | undefined;
  readonly resolveModelEntry?: ModelPlanResolver;
  /** The shared tool registry (1.T) the agent dispatches through (ADR-0037). */
  readonly registry: ToolRegistry;
  /** The registry's tool defs — the source of the LLM-visible schema for the agent's granted tools. */
  readonly tools: readonly ToolDef[];
  /** Host credential resolver — forwarded into the chain; never logged / stored / inspected by core. */
  readonly keyFor: ChainCapabilities['keyFor'];
  /** Host delay primitive (the engine has no ambient `setTimeout`). */
  readonly sleep: ChainCapabilities['sleep'];
  /** Optional injectable clock for the chain's cooldown bookkeeping. */
  readonly now?: ChainCapabilities['now'];
  /** Optional single out-of-band credential refresh (host-owned). */
  readonly onAuthError?: ChainCapabilities['onAuthError'];
  /**
   * ADR-0082 §6's per-attempt deadline primitives. **Both or neither** — a chain given only one keeps the
   * pre-ADR-0082 unbounded behaviour, and an unbounded wait on a provider that ignores its abort signal is
   * the hang the deadline exists to remove.
   */
  readonly setTimer?: ChainCapabilities['setTimer'];
  /** Override the per-attempt deadline (default 120s). Must be finite and positive. */
  readonly attemptTimeoutMs?: ChainCapabilities['attemptTimeoutMs'];
  /**
   * Create a fresh abort controller — injected so core never names the ambient global.
   *
   * Serves TWO purposes since ADR-0082: the per-turn cancel it was built for, and the per-attempt
   * deadline's merged signal. One dep rather than two, because a host that can make one can make both and a
   * second field would only be a way to wire half of it.
   */
  readonly newAbortController: () => AbortControllerLike;
  /** The emission port — 1.V emits session/in-turn bodies here; 1.W wires it onto the `RunEventBus`. */
  readonly emit: SessionEventSink;
  /**
   * The producer-await half of ADR-0036's no-drop, bounded-per-consumer buffering, for the SESSION path
   * (`CR-30`). Resolves once this session's consumer has drained to its ceiling.
   *
   * **This path had no backpressure at all, not merely advisory backpressure.** `SessionHandle` has always
   * exposed `whenConsumersReady`, and nothing ever awaited it — so a long streamed reply grew the buffer for
   * as long as the model talked. The workflow path at least throttled once per node. `AgentSession` is a
   * co-equal first-class entry point (ADR-0024), so the bound has to reach it too.
   *
   * Late-bound by construction on every host: the handle is created FROM the session (it closes over
   * `session.cancel()`), so the session cannot hold it at construction. A host therefore passes a thunk that
   * reads the handle once it exists. Optional — absent means "never throttle", the pre-`CR-30` behaviour.
   */
  readonly whenReady?: () => Promise<void>;
  /**
   * Builds this session's effect journal from a correlation (ADR-0080) — a FACTORY, not a port, because the
   * correlation carries the TURN and only the session knows which turn it is on.
   *
   * A port with the correlation frozen at construction was the first shape here, and it was wrong in a way a
   * review had to RUN to find: every turn shared `session:<id>:0` while the slot ordinal restarts each turn,
   * so a user's SECOND effectful request in one chat collided with their first on the journal's UNIQUE
   * identity and was refused — permanently, since nothing sweeps the row. A host that leaves this unset gets
   * `unwiredEffectJournal()`, which rejects: absence is fail-closed, not fail-open.
   *
   * This is where CR-12 EXTENDS `TurnMoneyPort`'s precedent rather than reusing it: the money port is
   * deliberately run-path-only, while a session's external effects need journaling exactly as a run's do.
   */
  readonly effects?: (correlation: EffectCorrelation) => EffectDispatchPort;
  /**
   * ADR-0098 durable effect identity allocator. The host advances the session-row high-water mark before
   * issuing a key; max_turns retains its reconstructed count. Required even on a text-only turn.
   */
  readonly reserveEffectTurnKey: (sessionId: string) => number;
  readonly requestContext: RequestContextSource;
  /** Context notices are synchronous. The host handles any work it starts while rendering them. */
  readonly onRequestContextFault?: (kind: 'capture' | 'tail') => undefined;
  readonly onRequestContextSent?: (cacheEnabled: boolean) => undefined;
  readonly promptCache?: { readonly enabled: boolean };
  /** The workflow-wide tool policy threaded into dispatch (default `{}` ⇒ deny-all for gated tools). */
  readonly toolPolicy?: ToolPolicy;
  /** Revalidate the reviewed recipient set, including tool-less follow-ups. */
  readonly networkRecipientsCurrent?: () => boolean;
  /** Runtime-only tool identities and turn lifetime. A policy change may
   * invalidate pending work, but cannot broaden this turn's captured policy. */
  readonly networkTools?: {
    readonly includes: (id: string) => boolean;
    readonly isGuidedSearch?: (id: string) => boolean;
    readonly policyChanged: (policy: SessionTurnPolicy | undefined) => void;
    readonly begin: (policy: SessionTurnPolicy | undefined) => void;
    readonly end: () => void;
  };
  /** Capture host-managed tool visibility before constructing a provider request. */
  readonly captureToolAdvertisement?: () => (toolId: string) => boolean;
  readonly describeCommand?: (offered: readonly string[]) => string;
  /** Only actual sends contribute, never an estimate or a settings preview. */
  readonly onToolsOffered?: (offered: readonly string[]) => void;
  readonly refreshToolAdvertisement?: (signal: AbortSignalLike) => Promise<void>;
  /**
   * The host's question card for `ask_user` ([ADR-0132](../../../../docs/decisions/0132-the-model-can-ask-the-user-a-structured-question.md)).
   * Optional capability: a surface with a person at it wires it; absent ⇒ the tool is never offered (`CR-73`). Each
   * turn's dispatch context gets it together with a fresh per-turn state, so "a skip closes questions" holds on every
   * surface (there is deliberately no count of cards per turn: the engine's tool-round and per-response ceilings bound it).
   */
  readonly askUser?: AskUserDelegate;
  /**
   * The host's delegation delegates (Phase 2.6.N): catalog discovery, catalog launch, ephemeral launch,
   * status/wait, control and reviewed save. Each is optional and independently advertised; a surface that
   * wires none never offers the matching tool (`CR-73`, the same contract as `askUser`). A delegated child
   * session is built without these delegates, so depth is capped by construction.
   */
  readonly invokeAgent?: ToolDispatchContext['invokeAgent'];
  readonly listWorkflows?: ToolDispatchContext['listWorkflows'];
  readonly listAgents?: ToolDispatchContext['listAgents'];
  readonly delegateTask?: ToolDispatchContext['delegateTask'];
  readonly checkToolBatch?: ToolDispatchContext['checkToolBatch'];
  readonly requireClosedCalls?: boolean;
  readonly delegationLookup?: ToolDispatchContext['delegationLookup'];
  readonly delegationStatus?: ToolDispatchContext['delegationStatus'];
  readonly delegationControl?: ToolDispatchContext['delegationControl'];
  readonly saveAgent?: ToolDispatchContext['saveAgent'];
  /** Model-facing workflow authoring/run requests (2.6.O safe precursor); absent ⇒ neither tool is offered. */
  readonly authorWorkflow?: ToolDispatchContext['authorWorkflow'];
  readonly adaptiveWorkflow?: () => ToolDispatchContext['adaptive'];
  readonly runWorkflow?: ToolDispatchContext['runWorkflow'];
  readonly notes?: NotesSessionPort;
  readonly skills?: SkillSessionPort;
  /** Whether this submission explicitly requires its selected host context at egress. */
  readonly requiresRequestContext?: () => boolean;
  /** Within-turn tool-loop bounds passed to the turn core (default {@link DEFAULT_AGENT_TURN_LIMITS}). */
  readonly limits?: AgentTurnLimits;
  /** Optional session turn cap (ADR-0171). An agent can tighten it within the published bounds. */
  readonly maxTurns?: number;
  /** Pre-egress budget hook (default no-op; 1.AC fills it — ADR-0028). */
  /** A hard operator limit applied to durable USD reservations by the host. */
  readonly scopedUsdMaximum?: number;
  /** A delegated session owns its own turns, while the durable chat owns its receipts. */
  readonly scopedParentSessionId?: string;
  /** Root selection for delegated chat turns and same-model review. Never derived from a worker's own plan. */
  readonly scopedRootChatDeployment?: NonNullable<
    AgentTurnParams['scopedSpendOwner']
  >['rootChatDeployment'];
  readonly scopedStrictPricing?: true;
  readonly preEgress?: PreEgressHook;
  readonly maxTokensEstimate?: number;
  /**
   * The user-pricing overlay (2.5.G S10, ADR-0065 §2) — host-injected (like {@link keyFor}) from the
   * `model_catalog` `source='user'` rows, threaded into the turn's REALIZED cost tracker so a user-priced model
   * the static registry lacks is folded into the cumulative cost (which `updateCost` feeds to the governor, so
   * `max_cost_microcents` enforces it). Absent ⇒ static-only pricing. `@relavium/core` never imports `@relavium/db`.
   */
  readonly resolvePrice?: PricingOverlay;
  /**
   * WHICH reasoning tiers the bound model accepts ([ADR-0071](../../../../docs/decisions/0071-models-dev-as-the-model-metadata-source.md) §6)
   * — the host-injected per-model catalog projection, the same one {@link AgentRunnerDeps.resolveEffortTiers}
   * takes. Gates the `reasoningEffort` send: the effective tier (session override → the agent's authored tier) is
   * passed to a turn only when the model is on record as taking it.
   *
   * It replaced a boolean. `gpt-5.4-pro` reasons **and rejects `low`** — a boolean answered `true` for it and the
   * tier went to the provider unexamined. Absent / `undefined` / an empty set ⇒ withheld, never guessed.
   * `@relavium/core` never imports the catalog, so the host injects the lookup.
   */
  readonly resolveEffortTiers?: ResolveEffortTiers;
  /**
   * Does a budget-shaped model withhold the accepted tier because THIS turn's `max_tokens` leaves no room for its
   * minimum thinking budget (review M6)? Host-injected (it reads the catalog's budget range); absent ⇒ the cap is
   * not checked and a small `max_tokens` withholds thinking silently, as before. Paired with `max_tokens` at the
   * gate so the withhold becomes a `capped` verdict the host can voice.
   */
  readonly withheldByCap?: ReasoningCapCheck;
  /**
   * Called when the effective tier is WITHHELD because the bound model does not take it — the session mirror of
   * {@link AgentRunnerDeps.onEffortWithheld}. The surface decides where the sentence goes (the CLI puts it in the
   * transcript's notice channel); the engine only reports that it happened, and what the model WOULD accept.
   */
  readonly onEffortWithheld?: (result: EffortGateResult, model: string) => void;
  /**
   * Feed the running session cost to a budget governor so a host that wires {@link preEgress} to
   * `BudgetGovernor.checkPreEgress` also keeps the governor's cumulative total current (ADR-0028, 1.AC).
   * Called after each `cost:updated` with the session-wide cumulative; without it the governor would stay
   * pinned at 0 and only single-call estimates would trip the cap (so a tool-looping chat would not fail
   * safe). No-op by default; the host wires it to `governor.updateCost`.
   */
  readonly updateCost?: (cumulativeCostMicrocents: number) => void;
  /**
   * Await the budget governor's conservative-commitment durability barrier (ADR-0074 §2).
   *
   * §2 requires that "the next provider attempt AND the enclosing turn completion wait for the commitment's
   * durability acknowledgement". The governor's own barrier covers the first half on every surface; the engine
   * covers the second at each node boundary. This is the SESSION's half of it, and without it a chat could
   * report a turn complete — returning from `sendMessage`, letting the process exit — while the commitment for
   * a possibly-billed call had not reached the database, or had failed to and would surface only later, blamed
   * on an unrelated turn.
   *
   * Rejects on a durability failure; the caller turns that into the turn's terminal. No-op by default; the host
   * wires it to `governor.flushCommitments`.
   */
  readonly flushBudgetCommitments?: () => Promise<void>;
  /**
   * Seed the host governor's CONSERVATIVE total on resume ([ADR-0074](../../../../docs/decisions/0074-durable-conservative-budget-commitments.md) §4).
   *
   * Separate from {@link updateCost} because the two figures are separate by design: one is realized spend, the
   * other an estimate the provider may already have billed. Folding them would present an upper bound as an
   * invoice. No-op by default; the host wires it to `governor.restoreConservativeCost`.
   */
  readonly restoreConservativeCost?: (
    conservativeCostMicrocents: number,
    routeHeldMicrocents?: number,
  ) => void;
  /**
   * Automatic compaction permission when authored memory is omitted (ADR-0095/0096). Absent means
   * enabled; explicit memory owns permission. Triggers measure the next owned request at active and
   * after-turn entry points, not billed usage. The host forwards the configured value.
   */
  readonly autoCompact?: boolean;
  /** Disable spending on an unused next turn (one-shot hosts); active-entry policy remains authored. */
  readonly afterTurnCompaction?: boolean;
  /** Await visible manual unknown-window disclosure after admission, before provider entry. */
  readonly onCompactionStart?: (info: {
    readonly reason: SessionCompactionReason;
    readonly windowUnknown: boolean;
    /** The current operation only; a queued surface publication must check it before rendering. */
    readonly signal: AbortSignalLike;
  }) => void | Promise<void>;
  /** The auto-compaction trigger fraction (`[chat].compact_threshold`; absent ⇒ {@link DEFAULT_COMPACT_THRESHOLD}). */
  readonly compactThreshold?: number;
  /**
   * The history-trim bound (`[chat].max_messages`) the auto-compaction FAILURE path degrades to (ADR-0062): a
   * summarisation fault falls back to a deterministic, zero-cost `/trim` to `maxMessages`. Absent ⇒ no
   * fallback trim (the un-compacted turn proceeds; a genuine overflow surfaces via the error taxonomy).
   */
  readonly maxMessages?: number;
}

/** Construction params: a caller-minted `sessionId`, the bound agent + its `agentRef`, the context, deps. */
export interface AgentSessionParams {
  /** Process-unique id (the caller mints it via the host id source); carried on every session event. */
  readonly sessionId: string;
  /** The agent's authored id — recorded on `session:started` and used as the in-turn event `nodeId`. */
  readonly agentRef: string;
  /** The resolved agent config the session binds for its whole lifetime (no mid-session switching). */
  readonly agent: Agent;
  /** The workspace situation the session runs against; legacy variables are transient on fresh sessions. */
  readonly context: SessionContext;
  readonly invocationInputs?: Readonly<Record<string, string>>;
  readonly deps: SessionDeps;
}

type SessionStatus = 'created' | 'idle' | 'running' | 'cancelled';

/** A typed, secret-free session API-misuse error (never a raw string throw — error-handling.md). */
export class SessionStateError extends RelaviumError {
  override readonly name = 'SessionStateError';
  constructor(
    readonly code: 'not_started' | 'already_started' | 'not_active' | 'invalid_resume_state',
    message: string,
  ) {
    super(message);
  }
}

/** `instanceof` through a guard: a hostile throwable's prototype accessors must not escape the settling path. */
function isClassifiedTurnError(error: unknown): boolean {
  try {
    return error instanceof AgentTurnError;
  } catch {
    return false;
  }
}

/**
 * Resume metadata is copied only after its bounds and text-only completed-turn shape are proven. Returns the
 * admitted spans, receipt copies frozen: host-supplied receipt metadata over a cap or of the
 * wrong shape is a programming error and is refused like any other invalid resume state (ADR-0128).
 */
function validateCompletedTurnSpans(state: SessionResumeState): CompletedTurnSpan[] {
  const invalid = (): never => {
    throw new SessionStateError(
      'invalid_resume_state',
      'The resumed completed-turn metadata is invalid.',
    );
  };
  if (
    !Array.isArray(state.completedTurnSpans) ||
    !Number.isSafeInteger(state.turnCount) ||
    state.turnCount < state.completedTurnSpans.length ||
    state.messages.some(
      (message) => message.role === 'tool' || message.content.some((part) => part.type !== 'text'),
    )
  )
    invalid();
  let previousEnd = 0;
  for (const span of state.completedTurnSpans) {
    const length = span.end - span.start;
    if (
      !Number.isSafeInteger(span.start) ||
      !Number.isSafeInteger(span.end) ||
      span.start < previousEnd ||
      (length !== 1 && length !== 2) ||
      span.end > state.messages.length ||
      state.messages[span.start]?.role !== 'user' ||
      (length === 2 && state.messages[span.end - 1]?.role !== 'assistant') ||
      // ADR-0119: an interrupted turn has no assistant answer, so its span is the user message alone.
      (span.interruption !== undefined && length !== 1)
    )
      invalid();
    previousEnd = span.end;
  }
  const admitted = admitSuppliedSpans(state.completedTurnSpans);
  return admitted ?? invalid();
}

type PlanResult =
  | { readonly ok: true; readonly entries: readonly [FallbackPlanEntry, ...FallbackPlanEntry[]] }
  | { readonly ok: false; readonly code: ErrorCode; readonly message: string };

// Keep only comparison functions and the opaque lifetime. A report may
// outlive its session, including the history, tools and dispatch plan.
function recipientCheck(checks: readonly LlmProvider['recipientCurrent'][], lifetime: object) {
  return () => {
    try {
      return checks.every((check) => check?.(lifetime) !== false);
    } catch {
      return false;
    }
  };
}

/**
 * The classified result of a `!`-shell {@link AgentSession.runUserCommand} (ADR-0061). A discriminated union so
 * the host renders each case explicitly and no raw error escapes:
 * - `ran` — the command executed; `stdout`/`stderr` are the process-arm–bounded output (the host applies a second
 *   injection bound + its own truncation marker before feeding them to the model as UNTRUSTED context — so this
 *   type does NOT carry a `truncated` flag, which would describe a different, model-facing bounding pass over data
 *   the caller never receives). `exitCode` may be non-zero (a normal command failure, still `ran`).
 * - `denied` — refused BEFORE any side effect: `allowlist: true` ⇒ the command is not in `[chat].allowed_commands`
 *   (only a dispatch with no approval regime produces it; an interactive chat asks instead, ADR-0118 §1); `false` ⇒ an interactive approval reject / protected-path denial.
 * - `failed` — a transient execution/wiring fault (a spawn error, a capability gap) — `message` is secret-free.
 * - `cancelled` — the session was cancelled/aborted mid-run.
 */
export type UserCommandOutcome =
  | {
      readonly kind: 'ran';
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }
  | {
      readonly kind: 'denied';
      readonly allowlist: boolean;
      readonly isolationBlocked?: true;
      readonly message: string;
    }
  | {
      readonly kind: 'failed';
      readonly message: string;
      readonly privateInstallFailed?: true;
      readonly attention?: ToolCancelledError['managedCommandAttention'];
    }
  | {
      readonly kind: 'cancelled';
      readonly attention?: ToolCancelledError['managedCommandAttention'];
    };

/** Structural guard for the `run_command` dispatch result (a {@link ProcessResult}) — validates the FULL shape at
 *  the boundary via `in`-narrowing (no cast), so a future tool-shape drift is caught, not silently mis-read. */
function isProcessResult(value: unknown): value is ProcessResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'exitCode' in value &&
    typeof value.exitCode === 'number' &&
    'stdout' in value &&
    typeof value.stdout === 'string' &&
    'stderr' in value &&
    typeof value.stderr === 'string' &&
    'durationMs' in value &&
    typeof value.durationMs === 'number'
  );
}

/**
 * Drive a multi-turn agent conversation over the shared turn core. Construct with a caller-minted
 * `sessionId`, call {@link start} once, then {@link sendMessage} per user turn; {@link cancel} aborts an
 * in-flight turn. Events flow through the injected {@link SessionEventSink}.
 */
export class AgentSession {
  readonly sessionId: string;

  readonly #agentRef: string;
  readonly #agent: Agent;
  readonly #authoredSystem: AuthoredSystemPrompt;
  #nextInvocationData: Untrusted<string> | undefined;
  #invocationData: Untrusted<string> | undefined;
  readonly #memory: Readonly<Memory> | undefined;
  readonly #automaticCompactionAllowed: boolean;
  readonly #context: SessionContext;
  readonly #deps: SessionDeps;
  readonly #maxTurns: number | undefined;
  readonly #limits: AgentTurnLimits;

  readonly #evidence?: SessionEvidenceArchive;
  #source: SessionEvidenceInput | undefined;
  #foreground: EvidenceProjection | undefined;
  /** The in-memory conversation (in-flight `ContentPart` form); the turn core copies it, never mutates it. */
  #messages: LlmMessage[] = [];
  #completedTurnSpans: CompletedTurnSpan[] = [];
  #pendingUser: LlmMessage | undefined;
  #textPerspectiveTurn: TextPerspectivesDelegate | undefined;
  #requestContext: RequestContextCapture | undefined;
  #requestSuffix: readonly string[] = [];
  #cacheMarks: { readonly regionIndex?: number; readonly pending: boolean } | undefined;
  #lastRequestComposition: RequestComposition | undefined;
  /**
   * Turns where a provider actually engaged — a success, or a failed canonical outcome that observed
   * provider content/an actual attempt. Error type and positive token counts are not engagement proxies.
   * The hard cap counts ONLY these, so a pre-egress failure (no plan
   * entries, a budget refusal, a pre-flight cancel) never burns a turn the model never took.
   */
  #turnCount = 0;

  /**
   * The last turn's real accumulated usage, captured on the success path just before the durability flush.
   *
   * Exists so an unclassified failure AFTER a provider engaged — in practice a `flushBudgetCommitments`
   * rejection — can report what was actually billed instead of `{0,0}` (`CR-02`). Cleared at the top of each
   * turn so a later failure can never inherit an earlier turn's numbers.
   */
  #lastEngagedUsage: { input: number; output: number } | undefined;
  /** Available only while an otherwise successful turn awaits its final acknowledgements. */
  #completedWrite = false;
  /** Failed turn accounting is independent of raw/pause/money exception identity. */
  #failedTurnAccounting:
    | {
        readonly engaged: boolean;
        readonly deliveryUncertain?: true;
        readonly usage: { readonly input: number; readonly output: number };
        readonly observerFailure?: { readonly error: unknown };
        /** The settled tool history of the failed attempt, structure only (ADR-0119; a retained `ask_user` call also carries its question record, ADR-0133); `[]` means none dispatched. */
        readonly toolHistory?: readonly SessionToolHistoryEntry[] | undefined;
        /**
         * `true` when a call that dispatched is NOT in {@link toolHistory}, so the list cannot vouch for itself and the
         * turn is not retained: the next request would otherwise say no call was recorded for a turn in which one ran.
         */
        readonly toolHistoryUncertain?: boolean;
        readonly toolStop?: SessionTurnCompletedEvent['toolStop'];
        readonly responseLimit?: SessionInterruption['responseLimit'];
        /**
         * `true` once the provider returned any non-error chunk: it ACCEPTED the request. A turn that ended before that —
         * a refusal under any error code (overflow, a content filter, a validation error, a token-per-minute 429), a
         * timeout, or an Esc before the first chunk — is not retained: the message may be one the provider will refuse
         * again, and keeping it would resend it in every later request while compaction and trim, which never fold the
         * latest exchange, could not remove it. Rolled back, exactly as before ADR-0119.
         */
        readonly contentReceived?: boolean;
      }
    | undefined;
  /** Session-wide running cost total, authoritatively stamped onto every `cost:updated`. */
  #cumulativeCostMicrocents = 0;
  #status: SessionStatus = 'created';
  /** The in-flight turn's controller, so {@link cancel} can abort it; `undefined` between turns. */
  #abort: AbortControllerLike | undefined;
  /**
   * The reseat-less mode policy (ADR-0057), mutated by {@link setTurnPolicy} and **snapshotted per turn**.
   * Present ⇒ the interactive-approval regime is active + the advertise-filter applies. `undefined` ⇒
   * today's behavior (all granted tools advertised, no approval regime).
   */
  #turnPolicy: SessionTurnPolicy | undefined;
  /**
   * The session-level reasoning-effort OVERRIDE ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md) §5),
   * mutated by {@link setReasoningEffort} and read per turn (like {@link #turnPolicy}). It is the top tier of the
   * per-turn resolution `session override → agent.reasoning_effort → unset`, so an interactive surface (the
   * `/models` effort sub-step, a `/effort` command) changes effort mid-session with **no reseat** — effort is a
   * per-turn field (never plan-changing), so a reseat (which exists for a *model* change) would be unwarranted
   * teardown. `undefined` ⇒ no override (fall through to the agent's authored tier).
   */
  #reasoningEffort: ReasoningEffort | undefined;
  /**
   * Set by {@link abort} to mark the in-flight turn as **user-aborted** (EA7) — distinct from `cancel()`'s
   * terminal `'cancelled'` status. The `sendMessage` catch reads it to settle the turn as
   * `session:turn_completed{stopReason:'aborted'}` and keep the session alive (→ `idle`). Cleared each turn.
   */
  #abortingTurn = false;
  /** Foreground auxiliary calls serialize with each other (ADR-0158 section 10). */
  #auxiliaryInFlight = false;
  #comparisonAbort: AbortControllerLike | undefined;
  readonly #comparisonClaims = new WeakSet<object>();
  /** The foreground catalog draft belongs to this session's lifetime as well as to its caller. */
  #catalogDraftAbort: AbortControllerLike | undefined;
  #titleAbort: AbortControllerLike | undefined;
  // The durable claim also covers a copied or reconstructed input.
  readonly #consumedTitles = new WeakSet<object>();
  /** Monotonic counter for the synthetic `run_command` tool-call id of a `!`-shell dispatch ({@link runUserCommand}). */
  #userCommandSeq = 0;
  readonly #maxTokensEstimate: number | undefined;
  #effectTurnKey: number | undefined;
  #lastEffectTurnKey = 0;
  /** Memoized provider fallback plan (the agent binding is fixed for the session). */
  #plan: PlanResult | undefined;
  readonly #credentialLifetime = Object.freeze({});

  /** A queued turn may resume only against a still-current session. A failed
   * preflight keeps drafts local. The dispatch guard also checks late changes. */
  canContinueRecipient(): boolean {
    const plan = this.#plan;
    if (plan === undefined) return true;
    if (!plan.ok) return false;
    try {
      return plan.entries.every(
        ({ provider }) => provider.recipientCurrent?.(this.#credentialLifetime) !== false,
      );
    } catch {
      return false;
    }
  }

  /** Capture after dispatch. A retained report cannot establish a first
   * recipient or authorize a new request with this comparison alone. */
  captureRecipientCheck(): () => boolean {
    const plan = this.#plan;
    if (!plan?.ok) return () => false;
    return recipientCheck(
      plan.entries.map(({ provider }) => provider.recipientCurrent),
      this.#credentialLifetime,
    );
  }
  /**
   * The compaction summary (ADR-0062, **placed** per [ADR-0081](../../../../docs/decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md))
   * — the folded-away earlier conversation. Set by {@link compact}, restored on {@link resume}, untouched by
   * {@link trimHistory} (a trim drops older turns without summarising, so a prior compact's summary survives).
   *
   * **`Untrusted<string>`, and named for what it is rather than where it used to go.** It was
   * `#contextPreamble: string`, prepended to the agent's system prompt — and "preamble" names exactly the
   * placement ADR-0081 removes, so keeping the name is how the next reader puts it back. It carries the
   * engine's existing untrusted brand (no new primitive), and exactly one place unwraps it:
   * {@link buildTurnMessages}, which puts it in a user-role content part.
   */
  #compactionSummary: Untrusted<string> | undefined;

  constructor(params: AgentSessionParams, opts?: { readonly admit?: boolean }) {
    // **The session's half of ADR-0086 §6, and it is a CONSTRUCTOR check on purpose.** `relavium agent run`
    // and `relavium chat` never build a workflow graph, so the compiler's ceiling pass never sees their
    // agent — and `retry.max` / `fallback_chain` / `max_attempts` are exactly the values this path consumes.
    // Rejecting here, before any turn, is the session's equivalent of "the run never starts": no provider
    // call, no tool dispatch, no money. The SAME validator the compiler calls, so an agent file cannot be
    // admitted by `chat` and rejected by a workflow that references it.
    //
    // **A RESUME does not re-admit, and that is not a loophole — it is the only humane answer.** A resumed
    // session runs the agent SNAPSHOT frozen at session start: the file it came from may have changed or be
    // gone, so an author has nothing to edit. Applying a ceiling here would make every transcript persisted
    // before this ADR permanently unopenable, with no lever for the user and no warning. Admission governs
    // what is ADMITTED; ADR-0083 draws the same line for a run resume, which verifies what it was admitted
    // with rather than admitting it again. The snapshot keeps its old budget; every ceiling still applies to
    // the next session the user starts.
    if (opts?.admit !== false) {
      const ceilingIssues: GraphIssue[] = [];
      collectAgentCeilingIssues(params.agent, ceilingIssues);
      if (ceilingIssues.length > 0) {
        throw new WorkflowGraphError(ceilingIssues);
      }
    }
    this.sessionId = params.sessionId;
    this.#agentRef = params.agentRef;
    this.#agent = params.agent;
    this.#authoredSystem = authoredSystemPrompt({ kind: 'session-agent', agent: params.agent });
    const { variables, ...context } = params.context;
    this.#nextInvocationData = invocationFrame(
      admitInvocationInputs(
        params.agent,
        params.invocationInputs,
        opts?.admit === false ? undefined : variables,
      ),
    );
    this.#memory =
      params.agent.memory === undefined ? undefined : Object.freeze({ ...params.agent.memory });
    this.#automaticCompactionAllowed =
      this.#memory?.type === 'summary' ||
      (this.#memory === undefined && params.deps.autoCompact !== false);
    this.#context = context;
    this.#deps = params.deps;
    if (params.deps.liveEvidence)
      this.#evidence = new SessionEvidenceArchive(params.deps.liveEvidence);
    this.#maxTokensEstimate = params.deps.maxTokensEstimate;
    // The host-supplied turn limits are ADMITTED, never clamped (ADR-0136 §1): outside its published bound a value is a
    // rejection naming the field. A resume re-reads the same host configuration, not a frozen agent file, so it admits
    // them too — a bad limit is the host's to fix, and nothing persisted depends on it.
    const turnLimitIssues: GraphIssue[] = [];
    const hostLimits = params.deps.limits ?? DEFAULT_AGENT_TURN_LIMITS;
    collectTurnLimitIssues(hostLimits, params.deps.maxTurns, turnLimitIssues);
    const agentLimits = params.agent.limits;
    if (agentLimits !== undefined)
      collectTurnLimitIssues(
        {
          maxToolTurns: agentLimits.max_tool_turns,
          checkpointToolTurns: agentLimits.checkpoint_tool_turns,
          maxToolCorrections: CHAT_LIMITS.max_tool_corrections.default,
        },
        agentLimits.max_turns,
        turnLimitIssues,
      );
    if (turnLimitIssues.length > 0) throw new WorkflowGraphError(turnLimitIssues);
    this.#maxTurns = tighterTurnLimit(params.deps.maxTurns, agentLimits?.max_turns);
    // A frozen COPY of what was admitted: the host's own object can be changed later, and that must not reach the loop unchecked.
    this.#limits = Object.freeze({ ...withAgentTurnLimits(hostLimits, agentLimits) });
  }

  /**
   * Resume a session in a NEW process (1.Y) from its reconstructed state
   * ({@link reconstructSessionState}, built from the persisted transcript). Preloads the in-flight
   * transcript, the hard-cap turn count, and the running cost, then lands directly at `idle` **without**
   * emitting `session:started` — the session already started in the prior process; re-emitting it would
   * double a terminal-less lifecycle event. The next {@link sendMessage} continues the conversation. This
   * **replaces** {@link start}: the returned session is past `created`, so calling `start()` on it throws.
   */
  static resume(params: AgentSessionParams, state: SessionResumeState): AgentSession {
    // `admit: false` — see the constructor. A resume continues a session that was already admitted, on a
    // frozen snapshot its user cannot edit; re-admitting it would strand their transcript.
    const session = new AgentSession(params, { admit: false });
    const spans = validateCompletedTurnSpans(state);
    session.#messages = state.messages.map((message) => ({
      ...message,
      content: message.content.map((part) => ({ ...part })),
    }));
    session.#completedTurnSpans = spans;
    session.#turnCount = state.turnCount;
    // Commands restart negative slots under a NEW durable turn key on resume/reseat.
    session.#cumulativeCostMicrocents = state.cumulativeCostMicrocents;
    // ADR-0062: restore the compaction preamble so a compacted session stays compacted across resume AND a
    // model reseat (which reuses this same reconstruct→resume path); without it, resume would silently
    // re-expand the folded history into the (possibly smaller-window) new model.
    session.#compactionSummary = state.compactionSummary;
    // Sync a host-wired budget governor with the carried-over spend so the FIRST resumed turn's pre-egress
    // check sees the real cumulative — not 0 — before any cost:updated fires (mirrors #onTurnEmit). Without
    // this, a resumed session's first turn could bypass a near-exhausted budget cap.
    session.#deps.updateCost?.(state.cumulativeCostMicrocents);
    // ADR-0074 §2/§4: BOTH totals, together, before the session is idle and can take a turn. The realized sync
    // above is not enough on its own — a conservative commitment is money the provider may ALREADY have billed
    // for an attempt that returned no trustworthy usage, so a resumed cap that forgets it hands already-owed
    // headroom back on the first turn, which is the bypass ADR-0074 exists to close. The governor takes the
    // maximum rather than assigning, so this can never LOWER a total a live governor already holds.
    if (state.routeHeldMicrocents === undefined)
      session.#deps.restoreConservativeCost?.(state.conservativeCostMicrocents);
    else
      session.#deps.restoreConservativeCost?.(
        state.conservativeCostMicrocents,
        state.routeHeldMicrocents,
      );
    session.#status = 'idle';
    return session;
  }

  /** Frozen at construction/resume; callers cannot alter the author's memory contract mid-session. */
  get memoryPolicy(): Readonly<Memory> | undefined {
    return this.#memory;
  }

  /** Host-only retention evidence. Do not expose message or summary bodies.
   * The omission slots are small. Charge their separate protected values too. */
  get retainedConversation() {
    const evidence = this.#evidence;
    const summary = this.#compactionSummary;
    const bytes = serialisedByteLength([
      this.#messages,
      this.#completedTurnSpans,
      summary,
      summary && evidence?.summaries.get(summary),
      evidence && this.#messages.map((message) => evidence.messages.get(message)),
      this.#requestContext,
      this.#requestSuffix,
      this.#lastRequestComposition,
      this.#nextInvocationData,
      this.#invocationData,
    ]);
    return { bytes, ...this.conversationVisibility };
  }

  /** The inspector and context list need no byte accounting or message traversal. */
  get conversationVisibility() {
    const memory = this.#memory;
    const n = this.#completedTurnSpans.length;
    const resolveVisible = () => {
      if (memory?.type === 'none') return 0;
      if (memory?.type === 'window') return Math.min(memory.window_size, n);
      return n;
    };
    const visible = resolveVisible();
    const summarized =
      !!this.#compactionSummary && memory?.type !== 'none' && memory?.type !== 'window';
    return {
      visible,
      summarized,
      complete: this.#turnCount > 0 && visible === this.#turnCount && !summarized,
    };
  }

  /** Index of the next decision within this session, including decisions from a user command. */
  get completedTurnCount(): number {
    return this.#turnCount;
  }

  /** Effective limits snapshotted for this session, displayed separately from operator preferences. */
  get turnLimits(): Readonly<Record<OptionalTurnLimitKey, number | undefined>> {
    return {
      max_turns: this.#maxTurns,
      max_tool_turns: this.#limits.maxToolTurns,
      checkpoint_tool_turns:
        this.#limits.onToolRoundLimit === undefined ? undefined : this.#limits.checkpointToolTurns,
    };
  }

  /** Effective no-progress correction count held by this driver. */
  get maxToolCorrections(): number {
    return this.#limits.maxToolCorrections;
  }

  /** The one permission gate consumed by every automatic compaction entry point. */
  get automaticCompactionAllowed(): boolean {
    return this.#automaticCompactionAllowed;
  }

  get compactionRefusal(): MemoryPolicyRefusal | undefined {
    const memory = this.#memory?.type;
    if (memory !== 'none' && memory !== 'window') return undefined;
    return {
      kind: 'policy_refused',
      memory,
      message:
        memory === 'none'
          ? 'memory: none sends only the current message; compaction cannot change the request.'
          : 'memory: window sends completed turns directly; a compaction summary would not reach the request.',
    };
  }

  get trimRefusal(): MemoryPolicyRefusal | undefined {
    return this.#memory?.type === 'none'
      ? {
          kind: 'policy_refused',
          memory: 'none',
          message:
            'memory: none sends only the current message; trimming cannot change the request.',
        }
      : undefined;
  }

  /** Open the session: emit `session:started` and move to idle. Idempotent-guarded (one start per session). */
  start(): void {
    if (this.#status !== 'created') {
      throw new SessionStateError(
        'already_started',
        `session ${this.sessionId} is already started`,
      );
    }
    this.#status = 'idle';
    this.#deps.emit({
      type: 'session:started',
      agentRef: this.#agentRef,
      model: this.#agent.model,
      context: this.#context,
    });
  }

  /**
   * Set (or clear) the **reseat-less mode policy** (ADR-0057) — the advertise-filter + the interactive
   * approval hook — on this SAME session instance. The host calls it when its mode changes (e.g. `Shift+Tab`);
   * the change is **lossless** (no reseat, no tool-context loss) and applies on the **next** turn (each
   * `sendMessage` snapshots the policy at turn start). Pass `undefined` to clear it (back to advertise-all /
   * no-approval-regime). Callable in **any** state, including mid-turn (it takes effect next turn); it is
   * **inert once `cancelled`** (a cancelled session runs no further turn, so the policy is never read again).
   */
  setTurnPolicy(policy: SessionTurnPolicy | undefined): void {
    this.#turnPolicy = policy;
    this.#deps.networkTools?.policyChanged(policy);
  }

  /**
   * Set (or clear) the **session-level reasoning-effort override** ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md) §5)
   * on this SAME session instance — the interactive `/models` effort sub-step + a `/effort` command call it. The
   * change is **lossless** (no reseat, no tool/reasoning-context loss — effort changes neither the provider, the
   * pricing, nor the memoized `#plan`) and applies on the **next** turn (each `sendMessage` reads the override at
   * turn start). Pass `undefined` to clear it (fall back to the agent's authored `reasoning_effort`). Callable in
   * **any** state incl. mid-turn (takes effect next turn); **inert once `cancelled`** (no further turn reads it).
   * The tier is still gated per turn against the tiers the bound model accepts ({@link SessionDeps.resolveEffortTiers}),
   * so a tier the model does not take is withheld at send — and {@link SessionDeps.onEffortWithheld} says so, rather
   * than leaving the user to wonder why the knob did nothing.
   */
  setReasoningEffort(effort: ReasoningEffort | undefined): void {
    this.#reasoningEffort = effort;
  }

  /**
   * The session's EFFECTIVE reasoning-effort tier ([ADR-0066](../../../../docs/decisions/0066-normalized-reasoning-effort-control.md) §5)
   * — the session override, else the agent's authored `reasoning_effort`, else `undefined`. This is the resolved
   * tier BEFORE the per-model capability gate ({@link gateReasoningEffort}); a surface reads it to show the active
   * tier (a footer indicator, the `/models` effort sub-list's ✓/highlight) without having to track it itself.
   */
  get reasoningEffort(): ReasoningEffort | undefined {
    return this.#reasoningEffort ?? this.#agent.reasoning_effort;
  }

  /** A host controller factory cannot leave an operation running when initialization fails. */
  #armTurnController(): AbortControllerLike {
    this.#status = 'running';
    this.#comparisonAbort?.abort();
    this.#titleAbort?.abort();
    try {
      const abort = this.#deps.newAbortController();
      this.#abort = abort;
      // A trusted host can cancel/abort synchronously while constructing the controller. Carry
      // that already-recorded intent onto the returned signal before any operation can consume it.
      if (this.#statusIs('cancelled') || this.#abortingTurn) abort.abort();
      return abort;
    } catch (error) {
      this.#releaseTurnController();
      throw error;
    }
  }

  #releaseTurnController(): void {
    this.#abort = undefined;
    this.#abortingTurn = false;
    if (this.#statusIs('running')) this.#status = 'idle';
  }

  /** Guard the send preconditions: the session must be started and idle (not running/cancelled/ended). */
  #assertSendable(): void {
    if (this.#status === 'created') {
      throw new SessionStateError('not_started', `session ${this.sessionId}: call start() first`);
    }
    if (this.#status !== 'idle') {
      throw new SessionStateError(
        'not_active',
        `session ${this.sessionId} is ${this.#status}; cannot send a message`,
      );
    }
  }

  #prepareTextPerspectiveTurn(
    text: string,
    perspectives: TextPerspectiveTurnOptions | undefined,
    turnPolicy: SessionTurnPolicy | undefined,
  ): TextPerspectivesDelegate | undefined {
    return perspectives !== undefined &&
      turnPolicy?.hostLabel === 'auto' &&
      turnPolicy.canAnswer === true &&
      this.#agent.tools?.includes('text_perspectives') === true
      ? createTextPerspectivesDelegate({
          text,
          model: this.#agent.model,
          generate: (request) => this.runAuxiliaryRequest(request),
          onProgress: perspectives.onProgress,
        })
      : undefined;
  }

  /**
   * Run one user turn end to end: append the user message, drive the turn core (streaming + tool loop +
   * fallback), append the assistant reply, and emit `session:turn_started` → `session:turn_completed`.
   * A turn past the hard cap is blocked **loudly** with `turn_limit` and **no egress**. A classified
   * turn failure still **completes** — with `stopReason: 'error'` and the mapped error code. Resolves
   * when the turn settles; a cancel mid-turn resolves quietly (the terminal is `session:cancelled`).
   */
  async sendMessage(
    text: string,
    perspectives?: TextPerspectiveTurnOptions,
    source?: SessionEvidenceInput,
  ): Promise<void> {
    this.#assertSendable();
    // The initial wire frame may contain ephemeral routing data. Capture its
    // inert counterpart before any observer or asynchronous host callback.
    const input = source === undefined ? undefined : this.#evidence?.capture(source);
    if (source !== undefined && !input)
      throw new AgentTurnError(
        'validation',
        'This session cannot retain delegated evidence.',
        false,
      );
    const invocationData = this.#nextInvocationData;
    this.#nextInvocationData = undefined;

    // Clear any stale EA7 abort marker BEFORE arming the turn, so an `abort()` a prior turn's synchronous
    // turn_started-emit sink set (which then took a pre-`try` early return, bypassing the `finally` reset)
    // can never leak into this turn's catch path and misclassify a real failure as an abort.
    this.#abortingTurn = false;
    // Arm the abort controller BEFORE the turn_started emit. A host whose sink calls abort() synchronously
    // inside that emit must abort THIS turn's real signal — if #abort were still undefined, abort()'s
    // `#abort?.abort()` would be a no-op while still setting #abortingTurn, and a later GENUINE failure would
    // then be misclassified as `aborted`. The cancel-bail + cap block release it on their early returns.
    const abort = this.#armTurnController();
    if (this.#statusIs('cancelled')) {
      this.#releaseTurnController();
      return;
    }
    try {
      this.#deps.emit({ type: 'session:turn_started' });
    } catch (error) {
      this.#releaseTurnController();
      throw error;
    }
    // A cancel can fire SYNCHRONOUSLY inside the turn_started emit (a host whose sink calls cancel()). If it
    // did, session:cancelled is the terminal — bail before the cap block and before any egress, else we would
    // overwrite the 'cancelled' status back to 'idle' and emit a second terminal, or silently egress an
    // already-cancelled turn. (cancel() already cleared #abort.)
    if (this.#statusIs('cancelled')) return;

    // Hard turn cap — checked AFTER turn_started (the turn was attempted) but BEFORE any egress: the
    // blocked turn completes loudly with turn_limit and never calls a provider.
    if (this.#completeIfTurnCapReached()) return;

    this.#source = input;
    this.#invocationData = invocationData;
    this.#pendingUser = { role: 'user', content: [{ type: 'text', text }] };
    this.#messages.push(this.#pendingUser);
    // Snapshot the reseat-less mode policy for the whole turn (ADR-0057): a mid-turn setTurnPolicy applies
    // only on the NEXT turn, so the advertise-filter + approval regime stay consistent within this turn.
    const turnPolicy = this.#turnPolicy;
    this.#textPerspectiveTurn = input
      ? undefined
      : this.#prepareTextPerspectiveTurn(text, perspectives, turnPolicy);
    this.#failedTurnAccounting = undefined;
    this.#lastEngagedUsage = undefined;
    let lifecycleObserverFailure: { readonly error: unknown } | undefined;
    let completedRequestContext: RequestContextCapture | undefined;
    let completeReply = false;
    try {
      this.#reserveEffectTurnKey();
      this.#deps.networkTools?.begin(turnPolicy);
      const result = await this.#runTurn(abort.signal, turnPolicy);
      // A cancel landed mid-turn — the cancel path owns the terminal session:cancelled; stay quiet, but
      // roll the user message back so a cancelled turn leaves no dangling user turn in the transcript
      // (the "only completed exchanges" invariant — matters for 1.X persistence / 1.Z export).
      if (this.#statusIs('cancelled')) {
        this.#rollbackPendingUser();
        return;
      }
      // EA7 note: an `abort()` that lands AFTER the turn fully resolved (a late `Esc`, past the turn core's
      // last `throwIfAborted`) is a no-op — the turn already produced its reply, so it completes NORMALLY
      // (the reply is kept, the turn is counted). `abort()` interrupts an IN-FLIGHT turn only; a turn the
      // model already finished is not discarded. This success path **never reads `#abortingTurn`** — that is
      // precisely what makes a late abort structurally invisible here; the `finally` still clears the marker.
      // Counted HERE, BEFORE the durability flush below, and that ordering is a decision rather than an
      // accident (`CR-02`). The rule both catch paths already apply is *count a turn against the hard cap
      // only when a provider actually ENGAGED* — and by this line `#runTurn` has resolved, so one did. A
      // `flushBudgetCommitments` rejection past this point is a durability failure, not evidence the turn
      // never happened; moving the increment below the flush would hand back a turn the provider billed.
      // Pinned by "a turn whose durability flush REJECTS still consumes its slot against the cap".
      this.#turnCount += 1;
      // Append the assistant reply to the cross-turn transcript as TEXT-ONLY. The turn core keeps the
      // within-turn tool_use/tool_result pairs internal (they never leave runAgentTurn — it returns only the
      // final, non-tool_use content), so the transcript carries no orphaned tool_use and stays protocol-valid
      // across turns. Reasoning parts are dropped here on purpose: a reasoning `signature` is a within-turn,
      // same-provider replay token (ADR-0030/0039) and must NOT span turns — a turn that failed over would
      // otherwise carry a fallback-provider signature into the next turn's primary request. Faithful
      // cross-turn tool/reasoning history is the 1.X/1.Z deferral (it needs the turn core to expose the
      // intermediate messages, which the concurrent 1.AC work currently owns in agent-turn.ts).
      // ADR-0074 §2: the enclosing turn completion WAITS for the commitment's durability acknowledgement.
      // Before this, a chat reported a turn complete — `sendMessage` returned, the process could exit — while
      // the commitment for a possibly-billed call had not reached the database. A failure here fails THIS turn,
      // which is the point: §2 says a durability failure fails the active owner loudly, and surfacing it on some
      // later unrelated turn is exactly the misattribution the barrier exists to prevent.
      //
      // Only the SUCCESS path awaits it this way. An abort or a classified turn error already carries its own
      // terminal, and replacing a `provider_auth` failure with a durability failure would hide the cause the
      // user needs; the governor keeps the debit and its sticky `conservativeDurabilityBroken` regardless.
      //
      // It runs BEFORE the assistant append and completion notification below. A rejection cannot publish
      // a completed exchange. Rollback restores the entire pre-turn length, including when a later
      // completion sink throws after the assistant was appended.
      // Captured BEFORE the flush, so a rejection below still knows what the provider billed (`CR-02`).
      this.#lastEngagedUsage = { input: result.usage.input, output: result.usage.output };
      try {
        await this.#deps.money?.join();
        await this.#deps.flushBudgetCommitments?.();
      } catch (error) {
        lifecycleObserverFailure = { error };
        throw error;
      }
      // Durability acknowledgement is another asynchronous handoff. Terminal cancellation owns
      // the session even when the paid result and its accounting are already known.
      if (this.#statusIs('cancelled')) {
        this.#rollbackPendingUser();
        return;
      }
      const appendAssistant = () => {
        const scope = this.#foreground?.settle();
        const toolHistory = scope ? structuralHistory(result.toolHistory) : result.toolHistory;
        if (result.text.length > 0) {
          this.#messages.push(
            scope && this.#evidence
              ? this.#evidence.answer(result.text, scope)
              : { role: 'assistant', content: [{ type: 'text', text: result.text }] },
          );
        }

        return toolHistory;
      };
      const toolHistory = appendAssistant();
      try {
        this.#emitTurnCompleted(
          result.stopReason,
          {
            input: result.usage.input,
            output: result.usage.output,
            model: result.model,
          },
          undefined,
          { toolHistory },
        );
      } catch (error) {
        lifecycleObserverFailure = { error };
        throw error;
      }
      this.#recordCompletedTurn(toolHistory);
      completeReply = result.stopReason === 'stop' && !!result.text.trim();
      completedRequestContext = this.#requestContext;
    } catch (err) {
      const finishFailedTurn = () => {
        // The turn did not complete. Unless it is RETAINED as an interrupted turn (ADR-0119, below), the user message
        // is rolled back so the transcript holds only COMPLETED exchanges on every such exit, including a
        // cancel-during-turn or a throwing completion sink after the assistant append: the entire attempted exchange
        // goes. That also keeps a non-AgentTurnError from orphaning it — a pre-egress `BudgetPauseError` is settled loudly as
        // `budget_exceeded` by `#settleTurnError` below (a session has no pause/resume gate machinery), and an
        // unclassified throw is settled and re-raised.
        //
        // ADR-0119 narrows "roll back" to the turns that never reached the provider's answer or ended in a way the engine
        // cannot vouch for: a turn the session accepted, that the provider ACCEPTED (it returned content), and that ended by
        // the turn-level abort or a classified error is RETAINED instead — its user message stays, with the content-free
        // structure of the tools it dispatched, and the terminal event carries the `interruption` the persister writes.
        // Every other exit — including an Esc or a refusal before the first chunk — still rolls back exactly as before,
        // so the decision to retain lives in `#mayRetain` and the two branches that call it, and nowhere else.
        if (this.#statusIs('cancelled')) {
          // cancel-during-turn: session:cancelled is the terminal, and a session-ending cancel keeps today's rollback.
          this.#rollbackPendingUser();
          return;
        }
        if (this.#abortingTurn) {
          this.#finishAbortedTurn(err);
          return;
        }
        this.#settleTurnError(err, lifecycleObserverFailure);
      };
      finishFailedTurn();
      return;
    } finally {
      this.#deps.networkTools?.end();
      this.#failedTurnAccounting = undefined;
      this.#completedWrite = false;
      this.#pendingUser = undefined;
      this.#source = undefined;
      this.#foreground = undefined;
      this.#textPerspectiveTurn = undefined;
      this.#invocationData = undefined;
      this.#requestContext = undefined;
      this.#requestSuffix = [];
      this.#cacheMarks = undefined;
      this.#effectTurnKey = undefined; // consumed even by an errored, aborted or crashed turn
      this.#userCommandSeq = 0;
      this.#abort = undefined;
      this.#abortingTurn = false; // clear the per-turn EA7 marker (no stale abort leaks into the next turn)
      if (this.#statusIs('running')) this.#status = 'idle';
      this.#evidence?.host.select(undefined);
    }
    // ADR-0062. Only a successful turn reaches this point. The session
    // is idle again, and the caller still waits for compaction to finish.
    if (completeReply) await this.#maybeAutoCompact(completedRequestContext);
  }

  #recordCompletedTurn(toolHistory: readonly SessionToolHistoryEntry[]) {
    const completedStart =
      this.#pendingUser === undefined ? -1 : this.#messages.indexOf(this.#pendingUser);
    if (completedStart >= 0) {
      // ADR-0128: the typed `toolHistory` (structure only, plus an `ask_user` call's question record, ADR-0133) becomes this turn's receipts, and the same retention
      // rule a restart applies evicts the oldest block if the payload would now exceed its cap. The span is
      // pushed only AFTER the completion sink accepted the turn, so a rejected turn leaves no receipts.
      if (this.#source && this.#evidence)
        this.#messages[completedStart] = this.#evidence.retain(this.#source);
      this.#completedTurnSpans.push({
        start: completedStart,
        end: this.#messages.length,
        receipts: receiptsFromToolHistory(toolHistory),
      });
      this.#completedTurnSpans = retainTurnReceipts(this.#completedTurnSpans);
    }
  }
  #finishAbortedTurn(err: unknown) {
    // EA7 mid-turn abort: the turn core threw on the aborted signal (an AgentTurnError 'cancelled').
    // Settle as ONE `session:turn_completed{stopReason:'aborted'}` — NO error (user-initiated, not a
    // failure) — and keep the session alive; the `finally` returns #status to idle. Count the turn
    // against the hard cap only when a provider engaged + report its real EA2 usage (consistent with
    // #settleTurnError). It is NOT `cancel()`/`session:cancelled` (which is terminal).
    const failedAccounting = this.#readFailedTurnAccounting();
    if (failedAccounting?.engaged === true) this.#turnCount += 1;
    const abortUsage = failedAccounting?.usage ?? this.#lastEngagedUsage ?? { input: 0, output: 0 };
    // Only a classified turn error is retained as an abort. A raw throw that raced the Esc cannot vouch for its
    // tool list (ADR-0119 §1), exactly like an unclassified throw outside an abort.
    if (this.#mayRetain() && isClassifiedTurnError(err)) {
      this.#completeInterruptedTurn('aborted', abortUsage, undefined, { reason: 'aborted' });
    } else {
      this.#rollbackPendingUser();
      this.#emitTurnCompleted('aborted', abortUsage);
    }
  }

  /**
   * The hard turn-cap gate, factored out of {@link sendMessage}. When the session has already spent its
   * `#maxTurns`, complete the just-armed turn LOUDLY with `turn_limit` and no egress, release the armed abort
   * controller (this path is an early return that skips `sendMessage`'s `finally`), and return `true` so the
   * caller bails before touching a provider. Returns `false` (turn may proceed) when under the cap.
   */
  #completeIfTurnCapReached(): boolean {
    if (this.#maxTurns === undefined || this.#turnCount < this.#maxTurns) return false;
    this.#status = 'idle';
    this.#abort = undefined; // no turn ran — release the armed controller (this early return skips finally)
    this.#emitTurnCompleted(
      'error',
      { input: 0, output: 0 },
      {
        code: 'turn_limit',
        message: `session reached its hard cap of ${this.#maxTurns} turns`,
        retryable: false,
      },
    );
    return true;
  }

  /**
   * Settle a turn that ended in a throw onto a terminal `session:turn_completed`, by error class. The caller has
   * already ruled out a cancel-during-turn; this method rolls the user message back, or — for a turn the provider
   * accepted that ended in a classified error whose tool list can vouch for itself — RETAINS it as an interrupted
   * turn (ADR-0119).
   * - A classified {@link AgentTurnError} completes with its mapped code, counting the turn against the cap ONLY
   *   when canonical accounting proves provider engagement and reporting its real EA2 usage.
   * - A {@link BudgetPauseError} completes as `budget_exceeded`; earlier engagement/usage is retained.
   * - Any other (unclassified) error completes as `internal` and is **re-thrown** so the caller still sees the bug.
   */
  #settleTurnError(err: unknown, lifecycleObserverFailure?: { readonly error: unknown }): void {
    // Failed canonical outcomes count once regardless of exception class. A successful turn was
    // already counted before flushing; its known usage outranks any unrelated host-error metadata.
    if (this.#failedTurnAccounting?.engaged === true) this.#turnCount += 1;
    const usage = this.#failedTurnAccounting?.usage ??
      this.#lastEngagedUsage ?? { input: 0, output: 0 };
    let presentation: { code: ErrorCode; message: string; retryable: boolean } | undefined;
    const observerFailure = lifecycleObserverFailure ?? this.#failedTurnAccounting?.observerFailure;
    let rethrowObserver = false;
    if (observerFailure !== undefined && Object.is(observerFailure.error, err)) {
      // Preserve the session's classified-error delivery contract, with fixed internal presentation.
      // The callback's prototype grants neither its message/code nor a budget or retry decision.
      presentation = {
        code: 'internal',
        message: 'the session turn failed with an unexpected error',
        retryable: false,
      };
      rethrowObserver = !this.#hasReadableObserverDiagnostic(err);
    } else {
      try {
        if (err instanceof AgentTurnError) {
          presentation = { code: err.code, message: err.message, retryable: err.retryable };
        } else if (err instanceof BudgetPauseError) {
          // Sessions have no resumable budget gate. A later pause still retains canonical engagement/usage.
          presentation = { code: 'budget_exceeded', message: err.message, retryable: false };
        }
      } catch {
        // The original throwable can have hostile prototype/diagnostic accessors. Presentation must not
        // replace it or suppress the raw terminal; canonical accounting was already settled above.
      }
    }
    if (presentation !== undefined) {
      const regionTokens = this.#requestContext?.tokens ?? 0;
      if (presentation.code === 'context_overflow' && regionTokens > 0) {
        presentation = {
          ...presentation,
          message:
            presentation.message +
            ` Workspace context adds about ${regionTokens} tokens. See /cost for its share.`,
        };
      }
      const interruption =
        observerFailure === undefined ? this.#interruptionFor(presentation.code) : undefined;
      if (interruption === undefined) {
        this.#rollbackPendingUser();
        this.#emitTurnCompleted('error', usage, presentation);
      } else this.#completeInterruptedTurn('error', usage, presentation, interruption);
      if (rethrowObserver) throw err;
      return;
    }
    // An unexpected (non-classified) error — settle the turn LOUDLY first so the stream stays balanced (every
    // session:turn_started gets a terminal), then re-raise so the caller still sees the bug.
    //
    // A failed canonical outcome consumes its engaged slot here. A successful turn whose later
    // durability/completion callback failed was already counted before that callback; no outcome is
    // stored for it, so do not count twice. Both paths retain known usage and preserve the raw error.
    //
    // ADR-0119: an unclassified throw is NOT retained — the turn cannot vouch for its tool list.
    this.#rollbackPendingUser();
    this.#emitTurnCompleted('error', usage, {
      code: 'internal',
      message: 'the session turn failed with an unexpected error',
      retryable: false,
    });
    throw err;
  }

  /** Preserve legacy classified delivery; hostile reflection rethrows the original, never its trap. */
  #hasReadableObserverDiagnostic(error: unknown): boolean {
    try {
      if (error instanceof AgentTurnError) {
        return (
          typeof error.code === 'string' &&
          typeof error.message === 'string' &&
          typeof error.retryable === 'boolean'
        );
      }
      if (error instanceof BudgetPauseError) return typeof error.message === 'string';
    } catch {
      // The diagnostic is not used for presentation or authority; preserve its original raw escape.
    }
    return false;
  }

  /**
   * The accounting half of ADR-0119's retention rule, shared by the abort branch and {@link #interruptionFor} so the two
   * can never drift: a provider engaged AND accepted the request (it returned content), no host or observer fault was
   * recorded, and the turn's tool list can vouch for itself.
   */
  #mayRetain(): boolean {
    const accounting = this.#failedTurnAccounting;
    return (
      accounting?.engaged === true &&
      accounting.contentReceived === true &&
      accounting.observerFailure === undefined &&
      accounting.toolHistoryUncertain !== true
    );
  }

  /**
   * The ADR-0119 retention predicate for a CLASSIFIED error: the session accepted the message (it is pending),
   * {@link #mayRetain} holds (the provider accepted the request and the tool list can vouch for itself), and the error
   * is classified. `tool_denied` and the within-turn `turn_limit` get their own reasons; every other code is `failed`
   * with that code. `undefined` ⇒ the turn is rolled back as before.
   */
  #interruptionFor(code: ErrorCode): SessionInterruption | undefined {
    if (this.#pendingUser === undefined || !this.#mayRetain()) return undefined;
    // A context overflow in a turn that ran no tool says the MESSAGE does not fit the window — even when it arrives after
    // the first chunk (a provider that streams until the window is exhausted). Keeping it would resend that message,
    // plus the note and the next one, strictly larger than the request that overflowed, so every later turn would
    // overflow and compaction and trim, which never fold the latest exchange, could not remove it. Rolled back.
    if (code === 'context_overflow' && (this.#failedTurnAccounting?.toolHistory?.length ?? 0) === 0)
      return undefined;
    if (code === 'tool_denied') return { reason: 'denied' };
    if (code === 'turn_limit') {
      const width = this.#failedTurnAccounting?.responseLimit;
      return { reason: 'turn_limit', ...(width && { responseLimit: width }) };
    }
    return { reason: 'failed', code };
  }

  /**
   * Complete a RETAINED interrupted turn (ADR-0119): the user message stays in the transcript, the terminal event
   * carries the `toolHistory` (structure only, plus an `ask_user` question record) and the `interruption` (the persister writes the interruption row iff the
   * event carries it, so the engine and the store cannot disagree), and the turn becomes a one-message span whose
   * receipts and interruption the request projection renders. The span is pushed only AFTER the completion sink
   * accepted the turn, exactly as for a completed turn; a sink that throws leaves the transcript rolled back.
   */
  #completeInterruptedTurn(
    stopReason: SessionStopReason,
    tokensUsed: { input: number; output: number },
    error: { code: ErrorCode; message: string; retryable: boolean } | undefined,
    interruption: SessionInterruption,
  ): void {
    const start = this.#pendingUser === undefined ? -1 : this.#messages.indexOf(this.#pendingUser);
    // Callers retain only when the history can vouch for itself, so a missing list means none dispatched.
    let toolHistory = this.#failedTurnAccounting?.toolHistory ?? [];
    // The closed vocabulary is enforced here too, not only by the types: a code that is not an `ErrorCode`, or a value a
    // sink later mutates, must never reach the request text. The span keeps its own frozen copy of the parsed value.
    const parsed = SessionInterruptionSchema.safeParse(interruption);
    if (start < 0 || !parsed.success) {
      if (start >= 0) this.#rollbackPendingUser();
      this.#emitTurnCompleted(stopReason, tokensUsed, error);
      return;
    }
    if (parsed.data.responseLimit) Object.freeze(parsed.data.responseLimit);
    const kept: SessionInterruption = Object.freeze({ ...parsed.data });
    try {
      if (this.#foreground?.settle()) toolHistory = structuralHistory(toolHistory);
      this.#emitTurnCompleted(stopReason, tokensUsed, error, {
        toolHistory,
        interruption: { ...kept },
      });
    } catch (sinkFailure) {
      this.#rollbackPendingUser();
      throw sinkFailure;
    }
    if (this.#source && this.#evidence) this.#messages[start] = this.#evidence.retain(this.#source);
    this.#completedTurnSpans.push({
      start,
      end: start + 1,
      receipts: receiptsFromToolHistory(toolHistory),
      interruption: kept,
    });
    this.#completedTurnSpans = retainTurnReceipts(this.#completedTurnSpans);
  }

  /** Read through a method: a called/awaited turn mutates this private field outside TS narrowing. */
  #readFailedTurnAccounting() {
    return this.#failedTurnAccounting;
  }

  /**
   * Read the current status WITHOUT control-flow narrowing — `#status` can change across an `await` in
   * {@link sendMessage} (a {@link cancel} fired from the emit sink), which TS cannot model after the literal
   * `this.#status = 'running'` assignment. Routing post-await reads through a call keeps them sound.
   */
  #statusIs(status: SessionStatus): boolean {
    return this.#status === status;
  }

  /** Abort an in-flight turn (if any) and end the session, emitting `session:cancelled`. Idempotent. */
  cancel(): void {
    if (this.#status === 'cancelled') return;
    this.#status = 'cancelled';
    this.#nextInvocationData = undefined;
    this.#abort?.abort();
    this.#abort = undefined;
    this.#comparisonAbort?.abort();
    this.#catalogDraftAbort?.abort();
    this.#titleAbort?.abort();
    this.#deps.emit({ type: 'session:cancelled' });
  }

  /**
   * **Mid-turn abort** (ADR-0057 EA7) — `Esc` ends the *in-flight turn* but **keeps the session alive**
   * (unlike {@link cancel}, which is terminal). It aborts the turn's signal; the turn core then throws on
   * the abort and the `sendMessage` catch settles the turn as **one** `session:turn_completed{stopReason:
   * 'aborted'}` (no `error` — it is user-initiated, not a failure), and returns `#status` to `idle` so the next
   * `sendMessage` continues the conversation. A turn the provider had already ACCEPTED (it returned at least one stream
   * chunk) is RETAINED as an interrupted turn (ADR-0119: the user message stays, with the content-free structure of the
   * tools it dispatched, and the event carries `interruption`); one aborted before the provider returned anything rolls
   * its user message back. A **late** abort that
   * lands after the turn already RESOLVED is a no-op — that turn completes normally (its reply is kept), so
   * a just-finished reply is never discarded. No-op unless a turn is in flight (`running`); a `cancel()`
   * already in progress wins (terminal precedence). There is **no** new session status.
   */
  abort(): void {
    if (this.#status !== 'running') return; // nothing in flight (or already terminal) — nothing to abort
    this.#abortingTurn = true;
    this.#abort?.abort();
  }

  /**
   * Build the per-dispatch {@link ToolDispatchContext} (sans `signal`) shared by {@link #runTurn} and the
   * {@link runUserCommand} `!`-shell path ([ADR-0061](../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)):
   * the granted set, the session `toolPolicy` (the `allowedCommands` allowlist), the `fsScope`, `gateApproved:
   * false`, and — under a set mode policy (ADR-0057) — the interactive-approval regime (`confirm` + the EA5
   * `agent:approval_requested` emit). Factored so the `!`-shell reuses the SAME regime VERBATIM rather than a
   * dispatch context re-assembled in `apps/cli` (the one command boundary, never a fork).
   */
  #buildDispatchContext(
    grantedToolIds: ReadonlySet<ToolId>,
    turnPolicy: SessionTurnPolicy | undefined,
    purpose: 'turn' | 'auxiliary' = 'turn',
  ): Omit<ToolDispatchContext, 'signal'> {
    const adaptive = purpose === 'turn' ? this.#deps.adaptiveWorkflow?.() : undefined;
    return {
      ...(adaptive ? { adaptive } : {}),
      ...(this.#memory?.type === 'none' ? {} : this.#deps.notes?.beginTurn()),
      ...(this.#memory?.type === 'none' ? {} : this.#deps.skills?.beginTurn()),
      // A monotonic host-issued key, independent of the reconstructed max_turns counter.
      effects:
        this.#effectTurnKey === undefined
          ? unwiredEffectJournal()
          : (this.#deps.effects?.({
              kind: 'session',
              sessionId: this.sessionId,
              turn: this.#effectTurnKey,
            }) ?? unwiredEffectJournal()),
      effectSlot: 0, // per-CALL; the dispatch sites override it with the tool call's ordinal
      nodeId: this.#agentRef,
      grantedToolIds,
      ...(grantedToolIds.has('text_perspectives') &&
      turnPolicy?.hostLabel === 'auto' &&
      this.#textPerspectiveTurn !== undefined
        ? { textPerspectives: this.#textPerspectiveTurn }
        : {}),
      config: {}, // an agent-invoked tool carries no per-tool config block in v1.0
      toolPolicy: this.#deps.toolPolicy ?? {},
      fsScope: this.#context.fsScopeTier,
      ...(turnPolicy?.onToolLiveEvent === undefined
        ? {}
        : { onToolLiveEvent: turnPolicy.onToolLiveEvent }),
      gateApproved: false, // a chat loop provides no human gate — git_commit stays denied (parity with 1.O)
      // ADR-0132: the delegate and its per-turn state travel together, built ONCE per session turn (this method runs
      // once before the tool loop), so an overflow-recovery re-run shares the state and nothing is held in a module.
      ...(this.#deps.askUser === undefined
        ? {}
        : { askUser: this.#deps.askUser, askUserTurn: newAskUserTurnState() }),
      // Delegation delegates (2.6.N): the host decides whether the surface can start, inspect, steer,
      // stop or save work. A child session is built without any of them, so the engine enforces depth 1
      // even if a host forgets its own filter.
      ...(this.#deps.invokeAgent === undefined ? {} : { invokeAgent: this.#deps.invokeAgent }),
      ...(this.#deps.listWorkflows === undefined
        ? {}
        : { listWorkflows: this.#deps.listWorkflows }),
      ...(this.#deps.listAgents === undefined ? {} : { listAgents: this.#deps.listAgents }),
      ...(this.#deps.delegateTask === undefined ? {} : { delegateTask: this.#deps.delegateTask }),
      ...(this.#deps.checkToolBatch ? { checkToolBatch: this.#deps.checkToolBatch } : {}),
      ...(this.#deps.requireClosedCalls && { requireClosedCalls: true }),
      ...(this.#deps.delegationLookup === undefined
        ? {}
        : { delegationLookup: this.#deps.delegationLookup }),
      ...(this.#deps.delegationStatus === undefined
        ? {}
        : { delegationStatus: this.#deps.delegationStatus }),
      ...(this.#deps.delegationControl === undefined
        ? {}
        : { delegationControl: this.#deps.delegationControl }),
      ...(this.#deps.saveAgent === undefined ? {} : { saveAgent: this.#deps.saveAgent }),
      ...(this.#deps.authorWorkflow === undefined
        ? {}
        : { authorWorkflow: this.#deps.authorWorkflow }),
      ...(this.#deps.runWorkflow === undefined ? {} : { runWorkflow: this.#deps.runWorkflow }),
      // ADR-0057: a set mode policy ACTIVATES the interactive-approval regime — a governed (write/process/
      // egress) dispatch then requires the host's `confirm` decision, fail-closed when `confirm` is absent
      // (`approval: {}`). No policy ⇒ no `approval` key ⇒ the workflow author-trust floor, unchanged.
      ...(turnPolicy === undefined
        ? {}
        : {
            // No confirm hook ⇒ `approval: {}` (the fail-closed floor — a governed dispatch is denied with
            // no_approval_hook, before any emit). WITH a hook, also wire EA5: the engine emits
            // `agent:approval_requested` (stamping this turn's nodeId) through the same session sink the in-turn
            // bodies use, just before the host's confirm hook prompts — a durable observability trace of the
            // pending decision on the session / `--json` stream (ADR-0057).
            approval:
              turnPolicy.confirm === undefined
                ? {}
                : {
                    confirm: turnPolicy.confirm,
                    emitApprovalRequested: (request) => {
                      this.#deps.emit({
                        type: 'agent:approval_requested',
                        nodeId: this.#agentRef,
                        toolId: request.toolId,
                        action: request.action,
                        preview: request.preview,
                      });
                    },
                  },
          }),
    };
  }

  #reserveEffectTurnKey(): number {
    if (this.#effectTurnKey !== undefined) return this.#effectTurnKey;
    try {
      const key = this.#deps.reserveEffectTurnKey(this.sessionId);
      if (!Number.isSafeInteger(key) || key <= this.#lastEffectTurnKey)
        throw new Error('invalid key');
      this.#lastEffectTurnKey = key;
      this.#effectTurnKey = key;
      return key;
    } catch {
      throw new AgentTurnError('internal', 'session effect identity could not be reserved', false);
    }
  }

  /**
   * Run a USER-invoked `!`-shell command (2.5.D, [ADR-0061](../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md))
   * — the additive engine method that routes the shell escape through the ONE `run_command` boundary:
   * `enforcePolicy(allowedCommands)` (the exact-match allowlist; under an approval regime a miss reaches the mode-aware
   * `confirmAction` hook as a request instead of failing, ADR-0118 §1) → the `confirmAction` gate → the hardened process arm
   * (`spawn`, `shell:false`). It reuses {@link #runTurn}'s
   * dispatch-context construction VERBATIM (`this.#turnPolicy`, the session `toolPolicy`, `fsScope`,
   * `gateApproved: false`), so the `!`-shell can never diverge from the audited command sandbox. The caller
   * pre-tokenizes the line into `command` + `args` (no shell metachar expansion). The classified result is a
   * discriminated union — the host renders the output (untrusted context), the fixed "not allowed here" line, or
   * a failure. Dispatch failures use that result; host controller initialization preserves its original
   * throwable after releasing operation state. Callable only when started + idle (a `!` never races a turn).
   */
  async runUserCommand(command: string, args: readonly string[]): Promise<UserCommandOutcome> {
    this.#assertSendable(); // started + idle — a `!` never runs concurrently with a model turn
    const abort = this.#armTurnController(); // so cancel()/abort() can interrupt a long-running command
    if (this.#statusIs('cancelled')) {
      this.#releaseTurnController();
      return { kind: 'cancelled' };
    }
    this.#userCommandSeq += 1; // disjoint negative slots under the next model turn key
    const toolCall: ToolCallPart = {
      type: 'tool_call',
      id: `${USER_COMMAND_CALL_PREFIX}${this.#userCommandSeq}`,
      name: 'run_command',
      args: { command, args: [...args] },
    };
    try {
      const key = this.#reserveEffectTurnKey();
      if (!Number.isSafeInteger(this.#userCommandSeq))
        throw new AgentTurnError('internal', 'session command identity is exhausted', false);
      // The user-initiated `!` GRANTS `run_command` for THIS one-off dispatch (the user typed it — the grant is
      // implicit), regardless of whether the bound agent lists it in `tools`. This never reaches the model: it is a
      // direct dispatch, not a turn, so the model's granted/advertised set is untouched. The security gate stays the
      // allowlist (`enforcePolicy`) + the mode-aware `confirmAction`, never this grant.
      const grantedToolIds = new Set<ToolId>([...(this.#agent.tools ?? []), 'run_command']);
      const outcome = await this.#deps.registry.dispatch(toolCall, {
        ...this.#buildDispatchContext(grantedToolIds, this.#turnPolicy),
        // The `!`-command sequence IS the effect slot here (ADR-0080). Slot 0 would be wrong: two `!`
        // commands within one turn share a correlation, so they would collide on the journal's UNIQUE
        // identity and the second would be refused as a duplicate of the first. The counter already exists
        // for the synthetic tool-call id and is exactly the per-command ordinal the slot wants.
        // **A DISJOINT slot space from the model's, and negative for exactly that reason.** A `!`-command and
        // a model tool call live in the same correlation, so a shared ordinal collides them: `!`-command 1
        // and the model's second tool call of that turn would both be slot 1 on the journal's UNIQUE
        // identity, and the second to arrive would be refused as a duplicate of an unrelated effect.
        // Negative ordinals cannot meet the model's non-negative ones, whatever either counter does.
        effectSlot: -this.#userCommandSeq,
        effectAttempt: {
          providerAttempt: 0,
          toolCallId: `session-command:${String(key)}:${String(this.#userCommandSeq)}`,
        },
        signal: abort.signal,
      });
      const result = outcome.output;
      if (!isProcessResult(result)) {
        return { kind: 'failed', message: 'run_command returned an unexpected result shape' };
      }
      // Return the process-arm–bounded stdout/stderr (the identity `output`, no `outputMapping`). NOT
      // `outcome.truncated` — that flag comes from the SEPARATE model-facing `boundForModel` pass whose bounded
      // value is discarded here, so it would describe data the caller never receives. The host re-bounds on inject.
      return {
        kind: 'ran',
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    } catch (err) {
      return this.#commandFailure(err);
    } finally {
      this.#abort = undefined;
      this.#abortingTurn = false; // an Esc-abort during the command set this marker — clear it (mirrors sendMessage)
      if (this.#status === 'running') this.#status = 'idle'; // a cancel() may have set 'cancelled' — don't revert it
    }
  }

  #commandFailure(err: unknown): UserCommandOutcome {
    if (err instanceof AgentTurnError) return { kind: 'failed', message: err.message };
    if (err instanceof ToolCancelledError)
      return {
        kind: 'cancelled',
        ...(err.managedCommandAttention ? { attention: err.managedCommandAttention } : {}),
      };
    if (err instanceof ToolCommandStoppedError && err.needsManagedAttention)
      return {
        kind: 'failed',
        message: err.message,
        attention: {
          ...(err.offline ? { offline: err.offline } : {}),
          ...(err.managedProgress ? { progress: err.managedProgress } : {}),
        },
      };
    return this.#dispatchFailure(err);
  }
  #dispatchFailure(err: unknown): UserCommandOutcome {
    // An allowlist MISS with no approval regime is a policy denial with `command_not_allowed` — the host shows its fixed
    // "not allowed here" line (under a regime the miss is a request to the hook instead); any other `tool_denied` (an approval reject / protected path) is a plain
    // decline. Both messages are secret-free (the error classes never echo the resolved command value).
    if (err instanceof ToolPolicyError) {
      return {
        kind: 'denied',
        allowlist: err.reason === 'command_not_allowed',
        message: err.message,
      };
    }
    if (err instanceof ToolDeniedByUserError) {
      return {
        kind: 'denied',
        allowlist: false,
        ...(err.isolationBlocked ? { isolationBlocked: true } : {}),
        message: err.message,
      };
    }
    if (err instanceof ToolDispatchError)
      return {
        kind: 'failed',
        message: err.message,
        ...(err.privateInstallFailed ? { privateInstallFailed: true } : {}),
      };
    throw err; // an unexpected non-tool error (a wiring bug) — surface loudly, never swallow
  }

  /**
   * The frozen session system prompt: authored text and its admitted literal substitutions only.
   *
   * It used to concatenate the compaction summary here, XML-wrapped
   * ([ADR-0062](../../../../docs/decisions/0062-context-compaction-and-cli-history-commands.md) §1). That is
   * the defect ADR-0081 removes: the summary is model output over untrusted input, an XML fence is not a
   * trust boundary, and the bytes survived a restart because the summary is persisted. The summary now goes
   * through {@link buildTurnMessages} into a user-role part, and the branded return type is what keeps a
   * dynamic string from reaching this field again.
   */
  #systemPrompt(): AuthoredSystemPrompt {
    return this.#authoredSystem;
  }

  #captureRequestContext(
    operation: RequestContextInput['operation'],
    turnPolicy: SessionTurnPolicy | undefined,
    firstAttempt?: RequestContextInput['firstAttempt'],
  ): void {
    if (this.#memory?.type === 'none') return;
    let fault: 'capture' | 'tail' | undefined;
    try {
      const capture = snapshotRequestContext(
        this.#deps.requestContext({
          operation,
          turnPolicy,
          ...(firstAttempt === undefined ? {} : { firstAttempt }),
        }),
      );
      const tail = capture.tail === undefined ? undefined : renderTail(capture.tail);
      this.#requestSuffix = (capture.notices ?? []).flatMap(
        (notice) => renderHostNotice(notice) ?? [],
      );
      if (tail !== undefined) this.#requestSuffix = [...this.#requestSuffix, tail];
      this.#requestContext = capture;
      if (capture.tail !== undefined && tail === undefined) fault = 'tail';
    } catch {
      this.#requestContext = undefined;
      this.#requestSuffix = [];
      fault = 'capture';
    }
    if (fault !== undefined) {
      try {
        this.#deps.onRequestContextFault?.(fault);
      } catch {
        // The content-free surface notice is advisory and cannot make a turn fail.
      }
    }
  }

  lastRequestComposition(): RequestComposition | undefined {
    return this.#lastRequestComposition;
  }

  #proposeCacheMarks(entries: AgentTurnParams['planEntries']): boolean {
    if (
      this.#memory?.type === 'none' ||
      this.#deps.promptCache?.enabled !== true ||
      !entries.some((entry) =>
        canUseExplicitPromptCache(
          {
            model: entry.model,
            provider: entry.provider.id,
            endpoint: entry.provider.customEndpoint === true ? 'custom' : 'official',
          },
          this.#deps.resolvePrice,
        ),
      )
    )
      return false;
    const context = this.#requestContext;
    const prefixCount = context === undefined ? 0 : context.stableCount || context.sections.length;
    this.#cacheMarks = {
      ...(prefixCount > 0 ? { regionIndex: prefixCount - 1 } : {}),
      pending: true,
    };
    return true;
  }

  /** Evaluate the floor after ADR-0102 ownership. The marker adds no measured tokens. */
  #limitCacheMarks(
    prepared: PreparedAgentTurnRequest,
    params: AgentTurnParams,
  ): PreparedAgentTurnRequest {
    const marks = this.#cacheMarks;
    if (marks === undefined) return prepared;
    const { system, tools } = prepared.request;
    const fixedTokens = estimateRequestTokens({
      system: system ?? '',
      messages: [],
      ...(tools === undefined ? {} : { tools }),
    });
    const regionTokens =
      this.#requestContext?.sectionTokens
        .slice(0, (marks.regionIndex ?? -1) + 1)
        .reduce((sum, count) => sum + count, 0) ?? 0;
    const regionIndex = fixedTokens + regionTokens >= 2_048 ? marks.regionIndex : undefined;
    const invocationTokens =
      this.#invocationData === undefined
        ? 0
        : estimateTextTokens(
            JSON.stringify({ type: 'text', text: unwrapUntrusted(this.#invocationData) }),
          );
    const suffixTokens = this.#requestSuffix.reduce(
      (sum, text) => sum + estimateTextTokens(JSON.stringify({ type: 'text', text })),
      invocationTokens,
    );
    const pending = prepared.inputTokensEstimate - suffixTokens >= 2_048;
    if (regionIndex === marks.regionIndex && pending === marks.pending) return prepared;
    this.#cacheMarks = { ...(regionIndex === undefined ? {} : { regionIndex }), pending };
    return prepareAgentTurnRequest({
      ...params,
      ...(tools === undefined ? {} : { tools }),
      messages: this.#turnMessages({ evidence: this.#foreground }),
    });
  }

  /** One projection for egress, compaction estimates, and the irreducible context floor. */
  #turnMessages({
    evidence,
    summary = this.#compactionSummary,
    messages = this.#messages,
    spans = this.#completedTurnSpans,
    context = this.#requestContext,
    decorate,
  }: {
    readonly evidence?: EvidenceProjection | undefined;
    readonly summary?: Untrusted<string>;
    readonly messages?: readonly LlmMessage[];
    readonly spans?: readonly CompletedTurnSpan[];
    readonly context?: RequestContextCapture | undefined;
    readonly decorate?: ((messages: readonly LlmMessage[]) => RequestMessageDecoration) | undefined;
  } = {}): LlmMessage[] {
    const plan = this.#plan;
    const projection =
      evidence ??
      (this.#evidence && plan?.ok
        ? new EvidenceProjection(this.#evidence, plan.entries[0], 'turn', this.#source)
        : undefined);
    // Keep the inventory token local to this synchronous selection.
    // Activation and every admission recheck take fresh snapshots.
    const historyRead = {};
    if (projection && summary && this.#memory?.type !== 'none' && this.#memory?.type !== 'window')
      summary = projection.summary(summary, historyRead);
    return buildTurnMessages(summary, messages, {
      ...(projection
        ? { project: (message: LlmMessage) => projection.message(message, historyRead) }
        : {}),
      ...(this.#memory === undefined ? {} : { memory: this.#memory }),
      completedTurnSpans: spans,
      ...(this.#pendingUser === undefined ? {} : { pendingUser: this.#pendingUser }),
      ...(decorate === undefined ? this.#decorateMessages(context) : { decorate }),
    });
  }

  #decorateMessages(context: RequestContextCapture | undefined): RequestMessageDecoration {
    return {
      ...(this.#pendingUser === undefined || this.#invocationData === undefined
        ? {}
        : { invocationData: this.#invocationData }),
      ...(context === undefined
        ? {}
        : {
            region: {
              parts: context.sections,
              ...(this.#cacheMarks?.regionIndex === undefined
                ? {}
                : { markIndex: this.#cacheMarks.regionIndex }),
            },
            pendingSuffix: this.#requestSuffix,
          }),
      ...(this.#cacheMarks?.pending === true ? { markPendingText: true } : {}),
    };
  }

  /** Compact/trim keep a suffix; rebase only whole proven turns, preserving legacy gaps as gaps. */
  #rebasedHistorySpans(keptMessageCount: number): CompletedTurnSpan[] {
    const dropped = this.#messages.length - keptMessageCount;
    return this.#completedTurnSpans
      .filter((span) => span.start >= dropped)
      .map((span) => ({
        start: span.start - dropped,
        end: span.end - dropped,
        receipts: span.receipts,
        ...(span.interruption === undefined ? {} : { interruption: span.interruption }),
      }));
  }

  /**
   * Evidence for the foldable prefix, aligned by index: set only at a retained turn's user message (its receipts
   * and, for an interrupted turn, its interruption — ADR-0119).
   */
  #foldableEvidence(count: number): (TurnEvidence | undefined)[] {
    const aligned = new Array<TurnEvidence | undefined>(count).fill(undefined);
    for (const span of this.#completedTurnSpans)
      if (span.start < count)
        aligned[span.start] = { receipts: span.receipts, interruption: span.interruption };
    return aligned;
  }

  #replaceHistory(kept: readonly LlmMessage[]): void {
    this.#completedTurnSpans = this.#rebasedHistorySpans(kept.length);
    this.#messages = [...kept];
  }

  /** Idle manual/after-turn entry; active turn paths use the same bounded primitive and signal. */
  async compact(reason: 'manual' | 'auto-threshold' = 'manual'): Promise<CompactionResult> {
    this.#assertSendable();
    const refusal = this.compactionRefusal;
    if (refusal !== undefined) return refusal;
    if (this.#splitFoldable() === undefined) return { kind: 'nothing_to_compact' };
    const plan = this.#resolvePlan();
    if (this.#statusIs('cancelled')) return { kind: 'cancelled' };
    this.#assertSendable();
    if (!plan.ok) return { kind: 'failed', message: plan.message };
    this.#comparisonAbort?.abort();
    const abort = this.#armTurnController();
    try {
      this.#captureRequestContext('idle', this.#turnPolicy);
      return await this.#compactInner(reason, abort.signal, false);
    } finally {
      this.#requestContext = undefined;
      this.#requestSuffix = [];
      this.#abort = undefined;
      this.#abortingTurn = false;
      if (this.#statusIs('running')) this.#status = 'idle';
    }
  }

  /**
   * Make one isolated auxiliary request for the reviewer or authoring ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
   * section 10). The reviewer may call while a tool dispatch awaits its hook. Catalog drafting requires an idle
   * session and follows both caller cancellation and session closure. Auxiliary requests never arm the turn
   * controller. An optional title request is preemptible. Other auxiliary
   * requests share one slot and cancel any title without waiting for its settlement.
   *
   * It is not a copy of `compact`'s plan: it builds its OWN single entry, one attempt, no fallback chain, no authentication-error callback and no
   * per-attempt timeout of the chain, so the person's words never go to another provider or model and a failed call is not retried. It is admitted by
   * the session's pre-egress gate, priced and folded into the session's cost like any other spend, and announced by an ordinary `cost:updated` (the
   * only event it forwards). It sends no tools and no history, and never touches the transcript, the pending message, the turn totals or the
   * effect journal. After a call it awaits the shared money port like a primary call does, so what was billed is durable before the verdict is read;
   * a ledger durability failure is NOT a reviewer failure and propagates (ADR-0074).
   */
  async runAuxiliaryRequest(input: AuxiliaryRequestInput): Promise<AuxiliaryRequestResult> {
    if (input.prompt === 'chat-title') return this.#runChatTitle(input);
    this.#titleAbort?.abort();
    const admission = this.#admitAuxiliaryRequest(input);
    if (admission.kind !== 'admitted') return admission;
    const catalogDraft = input.prompt === 'authoring' && input.catalogDraft !== undefined;
    this.#auxiliaryInFlight = true;
    let onAbort: (() => void) | undefined;
    try {
      let signal = input.signal;
      if (catalogDraft) {
        const controller = this.#deps.newAbortController();
        this.#catalogDraftAbort = controller;
        signal = controller.signal;
        onAbort = () => controller.abort();
        input.signal.addEventListener('abort', onAbort);
        if (input.signal.aborted || this.#statusIs('cancelled')) onAbort();
      }
      const params = this.#auxiliaryParams(input, admission.provider, signal);
      const outcome = await captureAgentTurnOutcome(params);
      // What was billed is durable before the verdict is read, exactly as a primary call's (the shared money port; ADR-0074 section 2).
      await this.#deps.money?.join();
      await this.#deps.flushBudgetCommitments?.();
      if (outcome.kind === 'succeeded') {
        const { result } = outcome;
        if (catalogDraft && signal.aborted) return { kind: 'cancelled', usage: result.usage };
        return {
          kind: 'completed',
          stopReason: result.stopReason,
          content: result.content,
          text: result.text,
          usage: result.usage,
        };
      }
      // Keep observer/ledger faults distinct from classified provider refusals, even if the final join succeeds.
      if (
        (input.prompt === 'text-perspective' || catalogDraft) &&
        outcome.failureOrigin === 'observer'
      )
        throw outcome.error;
      const result = classifyAuxiliaryFailure(outcome.error, signal, catalogDraft);
      if (
        (result.kind === 'failed' || result.kind === 'cancelled') &&
        (outcome.usage.input > 0 || outcome.usage.output > 0)
      )
        return { ...result, usage: outcome.usage };
      return result;
    } finally {
      this.#auxiliaryInFlight = false;
      this.#catalogDraftAbort = undefined;
      if (onAbort !== undefined) input.signal.removeEventListener('abort', onAbort);
    }
  }

  /** ADR-0244. A title has its own slot and receipt owner. A reviewer never waits
   * for it. Only the title owner publishes acknowledged session costs. */
  async #runChatTitle(
    input: Extract<AuxiliaryRequestInput, { prompt: 'chat-title' }>,
  ): Promise<AuxiliaryRequestResult> {
    const captured = { ...input };
    const { title, signal, user, model } = captured;
    const { attemptId, purpose, money, current, project } = title;
    const root = this.#deps.scopedRootChatDeployment;
    const refused = { kind: 'failed', message: 'Chat title unavailable.' } as const;
    const blocked = (): AuxiliaryRequestResult | undefined => {
      if (this.#consumedTitles.has(title)) return refused;
      if (signal.aborted || this.#statusIs('cancelled')) return { kind: 'cancelled' };
      if (!this.#statusIs('idle') || this.#titleAbort || this.#auxiliaryInFlight)
        return { kind: 'busy' };
      return undefined;
    };
    const checkEligibility = () => {
      const initial = blocked();
      if (initial) return initial;
      if (!current.call(title)) return { kind: 'cancelled' as const };
      const afterEligibility = blocked();
      if (afterEligibility) return afterEligibility;

      return undefined;
    };
    const unavailable = checkEligibility();
    if (unavailable) return unavailable;
    const invalidGeneration = () =>
      captured.reasoningEffort !== undefined ||
      captured.temperature !== 0 ||
      !Number.isSafeInteger(captured.maxOutputTokens) ||
      captured.maxOutputTokens < 1 ||
      captured.maxOutputTokens > CHAT_TITLE_OUTPUT_TOKENS;
    if (
      !root ||
      this.#deps.scopedParentSessionId !== undefined ||
      root.provider !== this.#agent.provider ||
      root.model !== model ||
      model !== this.#agent.model ||
      !attemptId ||
      invalidGeneration() ||
      user.length > CHAT_TITLE_BYTES ||
      combineTitleExcerpts(user.split('\n'), (text) => text) !== user
    )
      return refused;
    const admission = this.#admitAuxiliaryRequest(captured);
    if (admission.kind !== 'admitted') return refused;
    const outputLimit = chatTitleOutputLimit(admission.provider, model);
    if (!outputLimit) return refused;
    const controller = this.#deps.newAbortController();
    const abort = () => controller.abort();
    // Eligibility, provider resolution and controller construction can all
    // synchronously call back into this session. Claim only an available slot.
    const beforeClaim = blocked();
    if (beforeClaim) return beforeClaim;
    this.#consumedTitles.add(title);
    this.#titleAbort = controller;
    try {
      signal.addEventListener('abort', abort);
      const active = () =>
        !signal.aborted &&
        !controller.signal.aborted &&
        this.#statusIs('idle') &&
        current.call(title) &&
        !signal.aborted &&
        !controller.signal.aborted &&
        this.#statusIs('idle');
      if (!active()) return { kind: 'cancelled' };
      const params = this.#auxiliaryParams(
        {
          ...captured,
          maxOutputTokens: Math.min(
            captured.maxOutputTokens,
            outputLimit,
            this.#agent.max_tokens ?? CHAT_TITLE_OUTPUT_TOKENS,
          ),
        },
        admission.provider,
        controller.signal,
      );
      const pending = new HostWorkRegistry(this.sessionId);
      const retain = params.retainWork;
      // Cancellation ends display eligibility immediately. The registered
      // provider can still refine a provisional receipt. Keep its owner
      // alive through settlement, independent of process shutdown limits.
      const drain = () => pending.join();
      // The turn drains its money owner even on cancellation. A failed join
      // reports only once, so retain the failure across that drain.
      let failed: LedgerDurabilityError | undefined;
      let verified = false;
      const observe = async <T>(run: () => Promise<T>) => {
        try {
          return await run();
        } catch (error) {
          failed ??= new LedgerDurabilityError(error);
          throw failed;
        }
      };
      const outcome = await captureAgentTurnOutcome({
        ...params,
        retainWork: <T>(factory: () => Promise<T>) =>
          pending.invoke(() => (retain ? retain(factory) : factory())),
        chainCapabilities: { ...params.chainCapabilities, keyFor: () => '' },
        scopedSpendOwner: {
          ...this.#scopedSpendOwner(),
          rootChatDeployment: root,
          chatTitle: { attemptId, purpose },
          requiresVerifiedPricing: true,
        },
        money: {
          beginUsageInvocation: (draft) => observe(() => money.beginUsageInvocation(draft)),
          claimUsage: money.claimUsage.bind(money),
          usageDisposition: money.usageDisposition.bind(money),
          record(draft) {
            money.record(draft);
            verified = !!draft.invocation && draft.priced && draft.costMicrocents === 0;
          },
          accountingFailure(error) {
            failed ??= new LedgerDurabilityError(error);
            money.accountingFailure?.(error);
          },
          join: () => observe(() => money.join()),
        },
        emit: () => {},
      }).finally(drain);
      await observe(() => money.join());
      if (failed) throw failed;
      if (outcome.kind !== 'succeeded' && outcome.failureOrigin === 'observer') throw outcome.error;
      if (!active()) return { kind: 'cancelled' };
      if (outcome.kind !== 'succeeded' || !verified) return refused;
      const { result } = outcome;
      const [part] = result.content;
      if (result.stopReason !== 'stop' || result.content.length !== 1 || part?.type !== 'text')
        return refused;
      const checked = modelChatName(part.text, user, project.bind(title));
      if (!checked) return refused;
      return {
        kind: 'completed',
        stopReason: 'stop',
        text: checked.value,
        content: [{ type: 'text', text: checked.value }],
        usage: result.usage,
      };
    } finally {
      if (this.#titleAbort === controller) this.#titleAbort = undefined;
      signal.removeEventListener('abort', abort);
    }
  }

  /** Pin the same effective limit for the review, reservation and send. */
  get comparisonOutputLimit(): number {
    return Math.min(this.#agent.max_tokens ?? 1024, 1024);
  }

  /** ADR-0287. A root check never adds a message, title or user turn. */
  async checkComparison(input: RootComparisonCheck): Promise<RootComparisonResult> {
    const check = Object.freeze({ ...input });
    const { model, signal, reservation } = check;
    if (
      !this.#statusIs('idle') ||
      this.#auxiliaryInFlight ||
      this.#titleAbort ||
      this.#deps.scopedParentSessionId !== undefined ||
      this.#deps.scopedRootChatDeployment ||
      signal.aborted ||
      model !== this.#agent.model ||
      check.reasoningEffort !== this.reasoningEffort ||
      this.#comparisonClaims.has(reservation) ||
      !Number.isSafeInteger(input.maxOutputTokens) ||
      input.maxOutputTokens <= 0 ||
      input.maxOutputTokens > this.comparisonOutputLimit ||
      !check.user ||
      check.user.length > 16384
    )
      return { kind: 'refused' };
    this.#comparisonClaims.add(reservation);
    const fixed = { ...check, prompt: 'comparison' as const };
    const admission = this.#admitAuxiliaryRequest(fixed);
    if (admission.kind !== 'admitted' || admission.provider.customEndpoint === true)
      return { kind: 'refused' };
    const controller = this.#deps.newAbortController();
    const abort = () => controller.abort();
    this.#comparisonAbort = controller;
    this.#auxiliaryInFlight = true;
    try {
      signal.addEventListener('abort', abort);
      const active = () =>
        !signal.aborted &&
        !controller.signal.aborted &&
        this.#statusIs('idle') &&
        this.#comparisonAbort === controller;
      const current = () => active() && check.current() && active();
      if (!current()) return { kind: 'refused' };
      return await executeRootCheck(
        this.sessionId,
        this.#agent.provider,
        { ...check, current },
        this.#auxiliaryParams(fixed, admission.provider, controller.signal),
        this.#deps.flushBudgetCommitments,
      );
    } finally {
      signal.removeEventListener('abort', abort);
      this.#auxiliaryInFlight = false;
      this.#comparisonAbort = undefined;
    }
  }

  #admitAuxiliaryRequest(
    input: AuxiliaryRequestInput | (RootComparisonCheck & { readonly prompt: 'comparison' }),
  ): AuxiliaryRequestResult | { readonly kind: 'admitted'; readonly provider: LlmProvider } {
    if (this.#statusIs('cancelled') || input.signal.aborted) return { kind: 'cancelled' };
    if (this.#auxiliaryInFlight) return { kind: 'busy' };
    if (input.prompt === 'authoring' && input.catalogDraft !== undefined) {
      if (!this.#statusIs('idle')) return { kind: 'busy' };
      if (input.model !== this.#agent.model)
        return {
          kind: 'failed',
          reason: 'model_unavailable',
          message: 'Catalog drafting requires the model selected in chat.',
        };
      try {
        input.catalogDraft.assertCurrent();
      } catch {
        return { kind: 'failed', reason: 'connection_changed', message: CATALOG_DRAFT_CHANGED };
      }
      if (this.#statusIs('cancelled') || input.signal.aborted) return { kind: 'cancelled' };
    }
    if (input.prompt === 'draft-sample') {
      if (!this.#statusIs('idle')) return { kind: 'busy' };
      if (input.model !== this.#agent.model)
        return { kind: 'failed', message: 'sample evaluation requires the bound model' };
    }
    if (
      input.prompt === 'text-perspective' &&
      (!this.#statusIs('running') ||
        this.#textPerspectiveTurn === undefined ||
        input.model !== this.#agent.model)
    )
      return { kind: 'failed', message: 'text perspectives require the active bound turn' };
    const provider = resolveSingleModel(
      this.#deps,
      this.sessionId,
      'auxiliary',
      this.#agent.provider,
      input.model,
    );
    if (provider === undefined)
      return {
        kind: 'failed',
        ...(input.prompt === 'authoring' && input.catalogDraft !== undefined
          ? { reason: 'connection_changed' as const }
          : {}),
        message: missingProviderConnection(this.#agent.provider).message,
      };
    if (
      (input.prompt === 'draft-sample' || input.prompt === 'text-perspective') &&
      provider.customEndpoint === true
    )
      return {
        kind: 'failed',
        message:
          input.prompt === 'draft-sample'
            ? 'sample evaluation requires an official endpoint'
            : 'text perspectives require an official endpoint',
      };
    return { kind: 'admitted', provider };
  }

  #auxiliaryParams(
    input:
      | AuxiliaryRequestInput
      | (RootComparisonCheck & { readonly prompt: 'comparison'; readonly temperature?: never }),
    provider: LlmProvider,
    signal: AbortSignalLike,
  ): AgentTurnParams {
    const deps = this.#deps;
    const catalogDraft = input.prompt === 'authoring' ? input.catalogDraft : undefined;
    const reviewer =
      input.prompt === 'reviewer' &&
      input.model === this.#agent.model &&
      deps.scopedParentSessionId === undefined
        ? deps.scopedRootChatDeployment
        : undefined;
    // The one-entry plan, one attempt: no fallback, no retry, no authentication-error callback, no per-attempt timeout of the chain (so this is
    // NOT `#chainCapabilities()`, which carries both).
    const capabilities: ChainCapabilities = {
      keyFor: deps.keyFor,
      credentialLifetime: this.#credentialLifetime,
      sleep: deps.sleep,
      ...(deps.now === undefined ? {} : { now: deps.now }),
      ...(deps.setTimer === undefined
        ? {}
        : { newAbortController: deps.newAbortController, setTimer: deps.setTimer }),
    };
    return {
      system: authoredSystemPrompt({ kind: 'engine', prompt: input.prompt }),
      ...(input.prompt === 'chat-title' || deps.onTurnFailure === undefined
        ? {}
        : { onTurnFailure: deps.onTurnFailure }),
      messages: [{ role: 'user', content: [{ type: 'text', text: input.user }] }],
      planEntries: [{ provider, model: input.model, maxAttempts: 1 }],
      chainCapabilities: capabilities,
      ...(this.#deps.usageStop ? { usageStop: this.#deps.usageStop } : {}),
      ...(this.#deps.money === undefined ? {} : { money: this.#deps.money }),
      ...(this.#deps.retainWork === undefined ? {} : { retainWork: this.#deps.retainWork }),
      nodeId: this.#agentRef,
      maxTokens: input.maxOutputTokens,
      singleResponse: catalogDraft ?? true,
      ...(reviewer !== undefined
        ? {
            scopedSpendOwner: {
              ...this.#scopedSpendOwner(),
              reviewer: true as const,
              rootChatDeployment: reviewer,
            },
          }
        : catalogDraft === undefined && input.prompt !== 'reviewer'
          ? {}
          : { scopedSpendOwner: this.#scopedSpendOwner() }),
      ...(input.temperature === undefined ? {} : { temperature: input.temperature }),
      ...(input.reasoningEffort === undefined ? {} : { reasoningEffort: input.reasoningEffort }),
      // Only the cost reaches the session's accounting; nothing else a request emits is forwarded.
      emit: (event) => {
        if (event.type === 'cost:updated') this.#onTurnEmit(event);
      },
      ...(this.#deps.whenReady === undefined ? {} : { whenReady: this.#deps.whenReady }),
      signal,
      registry: this.#deps.registry,
      dispatchContext: this.#buildDispatchContext(new Set(), undefined, 'auxiliary'),
      // One request, never a loop: the request declares no tools, so a tool call in the reply is not a call to run and not an error to correct. Zero
      // rounds stop the turn at the first one, whatever the session's own limits are (ADR-0158 sections 6 and 10).
      limits: { maxToolTurns: 0, maxToolCorrections: 0 },
      ...(this.#deps.preEgress === undefined ? {} : { preEgress: this.#deps.preEgress }),
      ...(this.#deps.resolvePrice === undefined ? {} : { resolvePrice: this.#deps.resolvePrice }),
    };
  }

  #scopedSpendOwner(): NonNullable<AgentTurnParams['scopedSpendOwner']> {
    return {
      kind: 'session',
      id: this.sessionId,
      ...(this.#effectTurnKey === undefined ? {} : { sessionTurn: this.#effectTurnKey }),
      ...(this.#deps.scopedParentSessionId === undefined
        ? {}
        : { inlineSessionId: this.#deps.scopedParentSessionId }),
      ...(this.#deps.scopedUsdMaximum === undefined
        ? {}
        : { sessionUsdMaximum: this.#deps.scopedUsdMaximum }),
      ...(this.#deps.scopedStrictPricing === true ? { requiresVerifiedPricing: true } : {}),
    };
  }

  /** Keep the latest proven completed exchange, following legacy context and the explicit pending user. */
  #splitFoldable(): { foldable: LlmMessage[]; kept: LlmMessage[] } | undefined {
    const pending =
      this.#pendingUser === undefined
        ? this.#messages.length
        : this.#messages.indexOf(this.#pendingUser);
    const last = this.#completedTurnSpans.filter((span) => span.end <= pending).at(-1);
    let keptStart = last?.start;
    if (keptStart === undefined) {
      for (let index = pending - 1; index >= 0; index--) {
        if (this.#messages[index]?.role === 'user') {
          keptStart = index;
          break;
        }
      }
    }
    if (keptStart === undefined || keptStart <= 0) return undefined;
    return { foldable: this.#messages.slice(0, keptStart), kept: this.#messages.slice(keptStart) };
  }

  /** Each admitted pass is billed; context is installed once, only after the entire fold succeeds. */
  async #compactInner(
    reason: SessionCompactionReason,
    signal: AbortSignalLike,
    active: boolean,
  ): Promise<CompactionResult> {
    const refusal = this.compactionRefusal;
    if (refusal !== undefined) return refusal;
    const split = this.#splitFoldable();
    if (split === undefined) return { kind: 'nothing_to_compact' };
    const plan = this.#resolvePlan();
    if (!plan.ok) return { kind: 'failed', message: plan.message };
    let summaryUncertain = false;
    let opened = false,
      closed = false;
    let observerFailure: { readonly error: unknown; readonly original: unknown } | undefined;
    const settleObserver = (original: unknown): CompactionResult => {
      if (active) {
        this.#failedTurnAccounting = {
          ...(this.#failedTurnAccounting ?? { engaged: false, usage: { input: 0, output: 0 } }),
          observerFailure: { error: original },
        };
        throw original;
      }
      if (this.#hasReadableObserverDiagnostic(original))
        return {
          kind: 'failed',
          message: 'the compaction failed with an unexpected observer error',
        };
      throw original;
    };
    const observe = async (callback: () => void | Promise<void>): Promise<void> => {
      try {
        await callback();
      } catch (original) {
        const error = new AgentTurnError('internal', 'the compaction notification failed', false);
        observerFailure = { error, original };
        throw error;
      }
    };
    const checkCancelled = (): void => {
      if (signal.aborted || this.#statusIs('cancelled'))
        throw new AgentTurnError('cancelled', 'compaction cancelled', false);
    };
    const previous = this.#evidence?.host.current();
    const evidence = this.#evidence
      ? new EvidenceProjection(this.#evidence, plan.entries[0], 'summary')
      : undefined;
    const summaryEffort = this.#evidence?.host.summaryEffort?.();
    const params: AgentTurnParams = {
      ...(this.#deps.onTurnFailure === undefined
        ? {}
        : { onTurnFailure: this.#deps.onTurnFailure }),
      ...(summaryEffort !== undefined ? { reasoningEffort: summaryEffort } : {}),
      system: authoredSystemPrompt({ kind: 'engine', prompt: 'compaction' }),
      messages: [],
      planEntries: plan.entries,
      chainCapabilities: this.#chainCapabilities(),
      scopedSpendOwner: this.#scopedSpendOwner(),
      ...(this.#deps.usageStop ? { usageStop: this.#deps.usageStop } : {}),
      ...(this.#deps.money === undefined ? {} : { money: this.#deps.money }),
      ...(this.#deps.retainWork === undefined ? {} : { retainWork: this.#deps.retainWork }),
      nodeId: this.#agentRef,
      maxTokens: COMPACTION_MAX_SUMMARY_TOKENS,
      emit: (event) => {
        if (event.type === 'cost:updated') this.#onTurnEmit(event);
      },
      ...(this.#deps.whenReady === undefined ? {} : { whenReady: this.#deps.whenReady }),
      signal,
      registry: this.#deps.registry,
      dispatchContext: this.#buildDispatchContext(new Set(), undefined, 'auxiliary'),
      // Compaction offers no tools, so it never asks a person anything: it keeps the bounds but not the checkpoint hook.
      limits: withoutCheckpoint(this.#limits),
      ...(this.#maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: this.#maxTokensEstimate }),
      ...(this.#deps.resolvePrice === undefined ? {} : { resolvePrice: this.#deps.resolvePrice }),
    };
    try {
      checkCancelled();
      const historyRead = {};
      const foldable = evidence
        ? split.foldable.map((message) => evidence.message(message, historyRead))
        : split.foldable;
      let running = this.#compactionSummary;
      if (evidence && running) running = evidence.summary(running, historyRead);
      if (evidence?.missing) return { kind: 'nothing_to_compact' };
      evidence?.activate();
      const operation = {
        ...params,
        ...(evidence ? { evidence } : {}),
        ...(evidence?.primaryOnly ? { planEntries: [plan.entries[0]] } : {}),
      };
      const prepare = (message: LlmMessage): PreparedAgentTurnRequest => {
        evidence?.check();
        checkCancelled();
        return prepareAgentTurnRequest({ ...operation, messages: [message] });
      };
      const windows = compactionWindows(prepare(renderConversationToSummarise(undefined, [])));
      checkCancelled();
      if (reason !== 'manual' && windows.unknown) return { kind: 'nothing_to_compact' };
      const fits = (prepared: PreparedAgentTurnRequest): boolean =>
        compactionRequestFits(prepared, windows, this.#maxTokensEstimate);
      const tokensBefore = this.#estimateContextTokens();
      checkCancelled();
      // ADR-0128: the same bounded receipts a request carries, aligned with the foldable messages.
      const foldableEvidence = this.#foldableEvidence(split.foldable.length);
      let offset = 0;
      const usage = { input: 0, output: 0 };
      const summaryUsageCoverage = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };
      for (let pass = 0; pass < COMPACTION_MAX_PASSES && offset < split.foldable.length; pass++) {
        const chunk = prepareCompactionChunk(
          foldable,
          offset,
          running,
          prepare,
          fits,
          foldableEvidence,
        );
        checkCancelled();
        const outcome = await captureAgentTurnOutcome({
          ...operation,
          preparedRequest: chunk.prepared.request,
          preEgress: async (info) => {
            const admission = await this.#deps.preEgress?.(info);
            try {
              checkCancelled();
              if (!opened) {
                await observe(() => {
                  this.#deps.emit({
                    type: 'session:compacting',
                    reason,
                    ...(windows.unknown ? { windowUnknown: true } : {}),
                  });
                  opened = true;
                });
                // The surface owns visible delivery; a failed acknowledgement admits no provider call.
                await awaitCompactionDisclosure(signal, () =>
                  observe(() =>
                    this.#deps.onCompactionStart?.({
                      reason,
                      windowUnknown: windows.unknown,
                      signal,
                    }),
                  ),
                );
              }
              checkCancelled();
              return admission;
            } catch (error) {
              admission?.release();
              throw error;
            }
          },
        });
        if (outcome.kind === 'failed') {
          // A summary has its own spend and never counts as the user's turn. Its delivery
          // uncertainty still holds the queue, even if closing the compaction moment throws.
          summaryUncertain = outcome.deliveryUncertain === true;
          if (active && summaryUncertain)
            this.#failedTurnAccounting = {
              ...(this.#failedTurnAccounting ?? { engaged: false, usage: { input: 0, output: 0 } }),
              deliveryUncertain: true,
            };
          if (outcome.failureOrigin === 'observer')
            observerFailure = { error: outcome.error, original: outcome.error };
          throw outcome.error;
        }
        summaryUsageCoverage.unknownCalls += outcome.result.usageCoverage.unknownCalls;
        usage.input += outcome.result.usage.input;
        usage.output += outcome.result.usage.output;
        checkCancelled();
        const summary = outcome.result.text.trim();
        if (summary.length === 0)
          throw new AgentTurnError(
            'provider_unavailable',
            'the summarisation produced no summary text',
            false,
          );
        running = markUntrusted(
          evidence?.protected && this.#evidence ? this.#evidence.host.inert(summary) : summary,
        );
        offset = chunk.end;
      }
      if (offset < split.foldable.length || running === undefined)
        throw new AgentTurnError(
          'validation',
          'the conversation requires more than four summarisation passes',
          false,
        );
      const scope = evidence?.settle();
      if (scope && this.#evidence)
        running = this.#evidence.summary(unwrapUntrusted(running), scope);
      // The archived slot contains only the omission in the protected
      // case. The public event and compact() result must use that slot.
      const summary = unwrapUntrusted(running);
      const retained = this.#evidence?.summaries.get(running);
      const tokensAfter = this.#estimateTokens(
        this.#systemPrompt(),
        this.#turnMessages({
          summary: running,
          messages: split.kept,
          spans: this.#rebasedHistorySpans(split.kept.length),
        }),
      );
      checkCancelled();
      const priorSummary = this.#compactionSummary;
      const priorMessages = this.#messages;
      const priorSpans = this.#completedTurnSpans;
      this.#compactionSummary = running;
      this.#replaceHistory(split.kept);
      try {
        await observe(() => {
          if (retained) this.#evidence?.host.select(scope, retained);
          try {
            this.#emitProjectionEvent({
              type: 'session:compacted',
              reason,
              summary,
              keptMessageCount: split.kept.length,
              // Legacy retained exchange slots belong in the durable boundary; a pending user never does.
              keptTurnCount: split.kept.filter(
                (message) => message.role === 'user' && message !== this.#pendingUser,
              ).length,
              tokensBefore,
              tokensAfter,
              tokensUsed: usage,
              summaryUsageCoverage,
            });
            closed = true;
          } finally {
            if (retained) this.#evidence?.host.select(scope);
          }
        });
      } catch (error) {
        // The synchronous sink must accept the boundary before the replacement is committed.
        // Restore only the projection: reentrant cancellation and already-billed usage remain real.
        this.#compactionSummary = priorSummary;
        this.#messages = priorMessages;
        this.#completedTurnSpans = priorSpans;
        throw error;
      }
      return {
        kind: 'compacted',
        reason,
        summary,
        keptMessageCount: split.kept.length,
        tokensBefore,
        tokensAfter,
        summaryTokens: usage,
        summaryUsageCoverage,
      };
    } catch (error) {
      const observer = observerFailure !== undefined && Object.is(observerFailure.error, error);
      const cancelled = this.#statusIs('cancelled') || this.#abortingTurn || signal.aborted;
      let classified: AgentTurnError | ToolCancelledError | BudgetPauseError | undefined;
      if (!observer) {
        try {
          if (
            error instanceof AgentTurnError ||
            error instanceof ToolCancelledError ||
            error instanceof BudgetPauseError
          )
            classified = error;
        } catch {
          /* Opaque reflection never replaces the original; close the moment before rethrow. */
        }
      }
      const budget =
        classified instanceof BudgetPauseError ||
        (classified instanceof AgentTurnError && classified.code === 'budget_exceeded');
      const failure = {
        code:
          cancelled || classified instanceof ToolCancelledError
            ? 'cancelled'
            : budget
              ? 'budget_exceeded'
              : observer
                ? 'internal'
                : classified instanceof AgentTurnError
                  ? classified.code
                  : 'internal',
        message: cancelled
          ? 'compaction cancelled'
          : budget && classified instanceof BudgetPauseError
            ? `the summarisation request would exceed the cap of ${classified.limitMicrocents} micro-cents (spent ${classified.spentMicrocents})`
            : budget && classified instanceof AgentTurnError
              ? classified.message
              : observer
                ? 'the compaction failed with an unexpected observer error'
                : classified instanceof AgentTurnError
                  ? classified.message
                  : 'the compaction failed unexpectedly',
        retryable: false,
      } satisfies { code: ErrorCode; message: string; retryable: boolean };
      if (opened && !closed && !this.#statusIs('cancelled')) {
        closed = true;
        try {
          await observe(() =>
            this.#deps.emit({
              type: 'session:compaction_failed',
              reason,
              error: failure,
              ...(summaryUncertain ? { deliveryUncertain: true } : {}),
            }),
          );
        } catch {
          return settleObserver(observerFailure?.original);
        }
      }
      if (observer) return settleObserver(observerFailure?.original);
      // Ordinary summary failures can fall back to the original context. An unresolved
      // dispatch must stop the turn before the main request or an overflow retry (ADR-0211).
      if (active && this.#failedTurnAccounting?.deliveryUncertain === true) throw error;
      if (
        cancelled ||
        classified instanceof ToolCancelledError ||
        (classified instanceof AgentTurnError && classified.code === 'cancelled')
      )
        return { kind: 'cancelled' };
      if (budget) return { kind: 'budget_refused', message: failure.message, momentOpened: opened };
      if (classified instanceof AgentTurnError)
        return { kind: 'failed', message: failure.message, error: failure };
      throw error;
    } finally {
      this.#evidence?.host.select(previous);
    }
  }

  /**
   * **Deterministically trim history** to the last `maxMessages` messages (ADR-0062, `/trim`) — NO LLM call,
   * no cost. The kept slice is snapped to start on a `user` message (an orphan leading `assistant` is dropped)
   * so the next turn stays protocol-valid. Leaves {@link #compactionSummary} untouched (a trim drops older turns
   * without summarising — a prior `/compact` summary survives). Emits `session:trimmed`; the host writes a
   * summary-less boundary marker. Callable only when started + idle.
   */
  trimHistory(maxMessages: number, reason: 'manual' | 'auto-fallback' = 'manual'): TrimResult {
    this.#assertSendable();
    const refusal = this.trimRefusal;
    if (refusal !== undefined) return refusal;
    const kept = tailFromUserBoundary(this.#messages, maxMessages);
    const dropped = this.#messages.length - kept.length;
    if (dropped <= 0) return { kind: 'nothing_to_trim', messageCount: this.#messages.length };
    this.#replaceHistory(kept);
    this.#emitProjectionEvent({
      type: 'session:trimmed',
      reason, // `auto-fallback` when the auto-compaction summariser failed → the view surfaces it (never silent)
      keptMessageCount: kept.length,
      keptTurnCount: kept.filter((message) => message.role === 'user').length,
      droppedMessageCount: dropped,
    });
    return { kind: 'trimmed', keptMessageCount: kept.length, droppedMessageCount: dropped };
  }

  /** The next exact construction drives after-turn compaction; billed/cache/tool-round usage does not. */
  async #maybeAutoCompact(context: RequestContextCapture | undefined): Promise<void> {
    if (
      this.#deps.usageStop?.stopped() ||
      !this.automaticCompactionAllowed ||
      this.#deps.afterTurnCompaction === false ||
      this.#status !== 'idle'
    )
      return;
    let trigger = false;
    try {
      const controller = this.#deps.newAbortController();
      const params = this.#turnParams(controller.signal, this.#turnPolicy, {
        notifyEffort: false,
        context,
      });
      // A completed project owns only its final reply slot. Leave compaction
      // to ordinary preflight on the next send instead of failing a synthetic
      // extra request and falling back to a destructive history trim.
      if (params.dispatchContext.adaptive?.started) return;
      const prepared = prepareAgentTurnRequest(params);
      trigger = this.#compactionDecision(prepared, params, context) === 'compact';
    } catch {
      return;
    } // This whole preparation is best-effort after a committed turn, including request ownership and
    // optional metadata. A later foreground send still validates its own request and refuses loudly;
    // failure here cannot rewrite the completed turn or invent a compaction lifecycle moment.
    if (!trigger || this.#status !== 'idle') return;
    let result: CompactionResult;
    try {
      result = await this.compact('auto-threshold');
    } catch {
      result = { kind: 'failed', message: 'auto-compaction summariser threw' };
    }
    if (result.kind === 'budget_refused') {
      if (!result.momentOpened && this.#status === 'idle')
        this.#deps.emit({
          type: 'session:compaction_budget_refused',
          reason: 'auto-threshold',
          error: { code: 'budget_exceeded', message: result.message, retryable: false },
        });
      return;
    }
    if (
      result.kind === 'failed' &&
      !this.#deps.usageStop?.stopped() &&
      this.#deps.maxMessages !== undefined &&
      this.#status === 'idle'
    )
      this.trimHistory(this.#deps.maxMessages, 'auto-fallback');
  }

  /** Threshold triggers work; the irreducible floor is compared with the full window. */
  #compactionDecision(
    prepared: PreparedAgentTurnRequest,
    params: AgentTurnParams,
    context = this.#requestContext,
  ): 'none' | 'skip' | 'compact' {
    if (!this.automaticCompactionAllowed) return 'none';
    const first = prepared.firstEntry;
    const window = authoritativeContextWindow(first);
    if (first === undefined || window === undefined || managesOwnContext(first)) return 'none';
    const input = assertMeasuredInput(prepared);
    const output = preparedOutputReservation(prepared, first, this.#maxTokensEstimate);
    if (
      input <= window * (this.#deps.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD) &&
      input + output <= window
    )
      return 'none';
    const split = this.#splitFoldable();
    if (split === undefined) return 'skip';
    // Construct the same untrusted-summary wrapper, kept exchange, tools and pending user that dispatch sees.
    const floor = prepareAgentTurnRequest({
      ...params,
      ...(prepared.request.tools === undefined ? {} : { tools: prepared.request.tools }),
      messages: this.#turnMessages({
        summary: markUntrusted('S'.repeat(COMPACTION_MAX_SUMMARY_TOKENS * 4)),
        messages: split.kept,
        spans: this.#rebasedHistorySpans(split.kept.length),
        context,
      }),
    });
    return assertMeasuredInput(floor) +
      preparedOutputReservation(floor, first, this.#maxTokensEstimate) <=
      window
      ? 'compact'
      : 'skip';
  }

  #rollbackPendingUser(): void {
    if (this.#pendingUser === undefined) return;
    const index = this.#messages.indexOf(this.#pendingUser);
    if (index >= 0) this.#messages.splice(index);
  }

  /** A rough token estimate of the current working context (system-with-preamble + messages) — for the
   *  before/after deltas on `session:compacted`. Best-effort; 0 if absent. */
  #estimateContextTokens(): number {
    // The same projection the request uses — an estimator measuring a different array than the request is
    // how a context-window guard drifts from the thing it is guarding.
    return this.#estimateTokens(this.#systemPrompt(), this.#turnMessages());
  }

  /**
   * Estimate the tokens of `system + messages` via the primary provider's optional seam estimator
   * (provider-agnostic in practice). Best-effort and **never throws** — a provider-supplied `estimateTokens`
   * that throws is swallowed to 0, so an estimate can never wedge `#status`, escape `compact()`'s `finally`,
   * or crash the auto-compaction gate (the value only drives the before/after observability delta).
   */
  #estimateTokens(system: string, messages: readonly LlmMessage[]): number {
    const plan = this.#resolvePlan();
    if (!plan.ok) return 0;
    try {
      // The before/after display includes a pending turn that the summariser
      // did not receive. Keep its approximate count inside the engine.
      if (this.#evidence) return estimateRequestTokens({ system, messages });
      // Call inline (not via an extracted method reference) so `estimateTokens` stays bound to its provider.
      const estimate = plan.entries[0]?.provider.estimateTokens?.({ system, messages });
      return estimate !== undefined && Number.isSafeInteger(estimate) && estimate >= 0
        ? estimate
        : 0;
    } catch {
      return 0; // a best-effort estimate — never let a throwing seam estimator break compaction
    }
  }

  #turnParams(
    signal: AbortSignalLike,
    turnPolicy: SessionTurnPolicy | undefined,
    {
      notifyEffort = true,
      context = this.#requestContext,
      capture = false,
    }: {
      readonly notifyEffort?: boolean;
      readonly context?: RequestContextCapture | undefined;
      readonly capture?: boolean;
    } = {},
  ): AgentTurnParams {
    const plan = this.#resolvePlan();
    if (!plan.ok) {
      throw new AgentTurnError(plan.code, plan.message, false);
    }
    const grantedToolIds = new Set(this.#agent.tools ?? []);
    const dispatchContext = this.#buildDispatchContext(grantedToolIds, turnPolicy);
    // Advertise-filter (ADR-0057): narrow the model-visible tool set per the host's mode (best-effort; the
    // confirm floor stays authoritative). No policy / no filter ⇒ advertise every granted tool.
    const hostAdvertise = this.#deps.captureToolAdvertisement?.();
    const advertise = turnPolicy?.advertise;
    let llmTools = buildLlmTools(
      this.#deps.tools,
      grantedToolIds,
      dispatchContext,
      hostAdvertise === undefined
        ? advertise
        : (id) => hostAdvertise(id) && (advertise?.(id) ?? true),
    );
    if (this.#deps.describeCommand)
      llmTools = describeOfferedCommand(llmTools, this.#deps.describeCommand);
    // ADR-0066/0071: resolve the effective reasoning-effort tier (session override → agent's authored tier) and
    // gate it on WHICH TIERS the bound model accepts. Read at turn start so a mid-session setReasoningEffort
    // applies to the NEXT turn — the no-reseat per-turn semantics (§5).
    const effortGate = gateReasoningEffort(
      this.#reasoningEffort ?? this.#agent.reasoning_effort,
      this.#agent.model,
      this.#deps.resolveEffortTiers,
      this.#deps.withheldByCap !== undefined && this.#agent.max_tokens !== undefined
        ? { maxTokens: this.#agent.max_tokens, withheldByCap: this.#deps.withheldByCap }
        : undefined,
    );
    // Withholding is right; withholding silently is not. The host gets the verdict and says so — otherwise a tier
    // the user set is dropped, the turn runs at the provider's default, and nothing anywhere admits it. `capped`
    // (a budget model whose tier the request's cap withholds, review M6) is voiced through the same channel.
    if (
      notifyEffort &&
      (effortGate.kind === 'rejected' ||
        effortGate.kind === 'uncontrollable' ||
        effortGate.kind === 'capped')
    ) {
      this.#deps.onEffortWithheld?.(effortGate, this.#agent.model);
    }
    const primaryEffort = effortToSend(effortGate);
    // A primary-only veto must survive retries without erasing the operator's
    // requested tier for an eligible fallback on this same turn.
    const reasoningEffort = plan.entries.length > 1 ? this.reasoningEffort : primaryEffort;
    let cacheEnabled = false;
    const evidence = this.#evidence
      ? new EvidenceProjection(this.#evidence, plan.entries[0], 'turn', this.#source)
      : undefined;
    const entries = () => (evidence?.primaryOnly ? [plan.entries[0]] : plan.entries);
    const messages = this.#turnMessages({
      evidence,
      context,
      decorate: capture
        ? (selected) => {
            if (this.#memory?.type !== 'none' && this.#deps.requestContext !== noRequestContext) {
              // Everything that follows selection adds text or cache marks. Neither changes
              // capability admission. The owned request still independently guards dispatch.
              const first = entries().find(
                ({ model, provider }) =>
                  provider.supports.streaming &&
                  supportsRequest(
                    provider.supports,
                    { model, messages: selected, tools: llmTools },
                    {
                      provider: provider.id,
                      officialProtocol: provider.officialProtocol,
                      catalogAuthoritative: provider.customEndpoint !== true,
                    },
                  ),
              );
              this.#captureRequestContext('turn', turnPolicy, {
                windowTokens: authoritativeContextWindow(first),
              });
            }
            if (
              this.#deps.requiresRequestContext?.() === true &&
              this.#requestContext?.requiredContext !== true
            )
              throw new AgentTurnError(
                'validation',
                'The requested context does not fit. No message was sent.',
                false,
              );
            if (this.#deps.skills !== undefined && this.#requestContext?.skillCatalog !== true) {
              grantedToolIds.delete(USE_SKILL);
              grantedToolIds.delete(READ_SKILL_FILE);
              llmTools = llmTools.filter(
                ({ name }) => name !== USE_SKILL && name !== READ_SKILL_FILE,
              );
            }
            cacheEnabled = this.#proposeCacheMarks(entries());
            return this.#decorateMessages(this.#requestContext);
          }
        : undefined,
    });
    if (capture && evidence) {
      this.#foreground = evidence;
      evidence.activate();
    }
    const adaptiveMode = () => {
      if (dispatchContext.adaptive?.previewOnly) return 'preview' as const;
      return dispatchContext.adaptive?.linked ? ('linked' as const) : ('review' as const);
    };
    const systemPromptForDispatch = () => {
      if (dispatchContext.adaptive && llmTools.some((tool) => tool.name === 'run_workflow'))
        return authoredSystemPrompt({
          kind: 'project',
          base: this.#systemPrompt(),
          mode: adaptiveMode(),
          discovery: llmTools.some((tool) => tool.name === 'delegation_status'),
          reads: {
            file: grantedToolIds.has('read_file'),
            list: grantedToolIds.has('list_directory'),
            find: grantedToolIds.has('find_files'),
            search: grantedToolIds.has('search_files'),
          },
          finalRole: dispatchContext.adaptive.finalRole ?? 'optional',
        });
      return this.#systemPrompt();
    };
    return {
      ...(evidence ? { evidence } : {}),
      system: systemPromptForDispatch(),
      messages,
      ...(llmTools.length > 0 ? { tools: llmTools } : {}),
      ...(this.#deps.describeCommand ? { describeCommand: this.#deps.describeCommand } : {}),
      ...(this.#deps.networkTools === undefined
        ? {}
        : {
            networkTool: this.#deps.networkTools.includes,
            ...(this.#deps.networkTools.isGuidedSearch
              ? { isGuidedSearch: this.#deps.networkTools.isGuidedSearch }
              : {}),
          }),
      ...(this.#deps.networkRecipientsCurrent === undefined
        ? {}
        : { networkRecipientsCurrent: this.#deps.networkRecipientsCurrent }),
      ...(this.#deps.captureToolAdvertisement === undefined
        ? {}
        : {
            captureToolAdvertisement: this.#deps.captureToolAdvertisement,
          }),
      ...(this.#deps.refreshToolAdvertisement === undefined
        ? {}
        : { refreshToolAdvertisement: this.#deps.refreshToolAdvertisement }),
      planEntries: entries(),
      chainCapabilities: this.#chainCapabilities(),
      scopedSpendOwner: {
        ...this.#scopedSpendOwner(),
        // The root turn can also fall back. Do not extend its interactive
        // privileges to an independent deployment in the same plan.
        ...(this.#deps.scopedRootChatDeployment !== undefined
          ? { chatTurn: true as const, rootChatDeployment: this.#deps.scopedRootChatDeployment }
          : plan.entries.length === 1
            ? { chatTurn: true as const }
            : {}),
      },
      ...(this.#deps.usageStop ? { usageStop: this.#deps.usageStop } : {}),
      ...(this.#deps.money === undefined ? {} : { money: this.#deps.money }),
      ...(this.#deps.retainWork === undefined ? {} : { retainWork: this.#deps.retainWork }),
      ...(this.#agent.temperature === undefined ? {} : { temperature: this.#agent.temperature }),
      ...(this.#agent.max_tokens === undefined ? {} : { maxTokens: this.#agent.max_tokens }),
      ...(reasoningEffort === undefined ? {} : { reasoningEffort }),
      ...(primaryEffort === undefined && reasoningEffort !== undefined
        ? { withholdPrimaryEffort: true }
        : {}),
      ...(cacheEnabled ? { cache: { enabled: true } } : {}),
      nodeId: this.#agentRef,
      emit: (event) => {
        this.#onTurnEmit(event);
      },
      // The session path's producer-await (`CR-30`) — this is the turn that streams a reply, so this is the
      // one that could grow a consumer's buffer without a bound.
      ...(this.#deps.whenReady === undefined ? {} : { whenReady: this.#deps.whenReady }),
      signal,
      registry: this.#deps.registry,
      dispatchContext,
      sessionToolCallId: (slot) => createSessionToolCallId(this.#reserveEffectTurnKey(), slot),
      limits: this.#limits,
      ...(this.#deps.preEgress === undefined ? {} : { preEgress: this.#deps.preEgress }),
      ...(this.#maxTokensEstimate === undefined
        ? {}
        : { maxTokensEstimate: this.#maxTokensEstimate }),
      ...(this.#deps.resolvePrice === undefined ? {} : { resolvePrice: this.#deps.resolvePrice }),
    };
  }

  /** One user turn owns one prepared construction; only a successful compaction creates another. */
  async #runTurn(
    signal: AbortSignalLike,
    turnPolicy: SessionTurnPolicy | undefined,
  ): Promise<AgentTurnResult> {
    if (this.#deps.refreshToolAdvertisement !== undefined)
      await this.#deps.refreshToolAdvertisement(signal);
    const initial = this.#turnParams(signal, turnPolicy, { capture: true });
    const requiresContext = this.#deps.requiresRequestContext?.() === true;
    let prepared = this.#limitCacheMarks(prepareAgentTurnRequest(initial), initial);
    const tools = prepared.request.tools;
    const regionTokens = this.#requestContext?.tokens ?? 0;
    const systemTokens = estimateTextTokens(prepared.request.system ?? '');
    const sendsHostNotice =
      this.#requestContext?.notices?.some((notice) => renderHostNotice(notice) !== undefined) ===
      true;
    const memoryNone = this.#memory?.type === 'none';
    const params: AgentTurnParams = {
      ...initial,
      ...(this.#deps.onTurnFailure === undefined
        ? {}
        : { onTurnFailure: this.#deps.onTurnFailure }),
      ...(tools === undefined ? {} : { tools }),
      ...(this.#requestContext?.privateContext === true || this.#invocationData !== undefined
        ? { privateContext: true }
        : {}),
      onRequestInvoked: ({ totalTokens, cacheEnabled, offered }) => {
        // An adapter may settle after the turn ends. Its receipt belongs to its originating turn.
        if (this.#abort?.signal !== signal) return;
        this.#deps.onToolsOffered?.(offered);
        this.#lastRequestComposition = Object.freeze({
          totalTokens,
          regionTokens,
          systemTokens,
          memoryNone,
          cacheEnabled,
        });
        if (regionTokens > 0 || sendsHostNotice) this.#deps.onRequestContextSent?.(cacheEnabled);
      },
    };
    const compactionDecision = this.#compactionDecision(prepared, params);
    let suppressRecovery = compactionDecision === 'skip';
    const handleCompaction = (result: CompactionResult): void => {
      if (result.kind === 'budget_refused')
        throw new AgentTurnError('budget_exceeded', result.message, false);
      if (result.kind === 'cancelled')
        throw new AgentTurnError('cancelled', 'turn cancelled during compaction', false);
    };
    if (compactionDecision === 'compact') {
      const compacted = await this.#compactInner('pre-send', signal, true);
      handleCompaction(compacted);
      if (compacted.kind === 'compacted')
        prepared = prepareAgentTurnRequest({
          ...params,
          messages: this.#turnMessages({ evidence: this.#foreground }),
        });
      else suppressRecovery = true;
    }
    const capture = (current: PreparedAgentTurnRequest) => {
      let planEntries = params.planEntries;
      if (requiresContext) {
        const input = assertMeasuredInput(current);
        const tooSmall = new Set(
          current.attemptableEntries.filter((entry) => {
            const window = authoritativeContextWindow(entry);
            return (
              window !== undefined &&
              input + preparedOutputReservation(current, entry, this.#maxTokensEstimate) > window
            );
          }),
        );
        if (current.firstEntry !== undefined && tooSmall.has(current.firstEntry))
          throw new AgentTurnError(
            'validation',
            'The requested context does not fit. No message was sent.',
            false,
          );
        if (tooSmall.size > 0) planEntries = planEntries.filter((entry) => !tooSmall.has(entry));
      }
      return captureAgentTurnOutcome({ ...params, planEntries, preparedRequest: current.request });
    };
    const outcome = await capture(prepared);
    if (outcome.kind === 'succeeded') {
      this.#completedWrite = outcome.written === true;
      return outcome.result;
    }
    this.#failedTurnAccounting = {
      engaged: outcome.engaged,
      ...(outcome.deliveryUncertain === true ? { deliveryUncertain: true } : {}),
      usage: outcome.usage,
      // ADR-0119: a failure before the first tool round never created a history, which means "none dispatched".
      toolHistory: outcome.toolHistory ?? [],
      responseLimit: outcome.responseLimit,
      toolStop: outcome.toolStop,
      ...(outcome.toolHistoryUncertain === true ? { toolHistoryUncertain: true } : {}),
      ...(outcome.contentReceived === true ? { contentReceived: true } : {}),
      ...(outcome.failureOrigin === 'observer'
        ? { observerFailure: { error: outcome.error } }
        : {}),
    };
    const error = outcome.error;
    if (
      !suppressRecovery &&
      this.automaticCompactionAllowed &&
      outcome.deliveryUncertain !== true &&
      outcome.failureOrigin !== 'observer' &&
      outcome.overflowEntry !== undefined &&
      authoritativeContextWindow(outcome.overflowEntry) !== undefined &&
      !managesOwnContext(outcome.overflowEntry)
    ) {
      const compacted = await this.#compactInner('overflow-recovery', signal, true);
      handleCompaction(compacted);
      if (compacted.kind === 'compacted') {
        prepared = prepareAgentTurnRequest({
          ...params,
          messages: this.#turnMessages({ evidence: this.#foreground }),
        });
        const retry = await capture(prepared);
        const usage = {
          input:
            outcome.usage.input +
            (retry.kind === 'succeeded' ? retry.result.usage.input : retry.usage.input),
          output:
            outcome.usage.output +
            (retry.kind === 'succeeded' ? retry.result.usage.output : retry.usage.output),
        };
        if (retry.kind === 'failed') {
          this.#failedTurnAccounting = {
            engaged: outcome.engaged || retry.engaged,
            ...(retry.deliveryUncertain === true ? { deliveryUncertain: true } : {}),
            usage,
            // Overflow recovery is only attempted before the first tool round (`recoverableOverflow` requires
            // `!turnCommitted`), so the first attempt dispatched nothing and the retry's list is the whole turn's. The
            // retry restarts the engine's tool ordinals, so the two lists could not be merged by id if that ever
            // changed: should the first attempt ever have dispatched a call, the turn cannot vouch for its list.
            toolHistory: retry.toolHistory ?? [],
            responseLimit: retry.responseLimit,
            toolStop: retry.toolStop,
            // Overflow recovery only runs when the first attempt returned no content, so the retry decides it.
            ...(outcome.contentReceived === true || retry.contentReceived === true
              ? { contentReceived: true }
              : {}),
            ...((outcome.toolHistory?.length ?? 0) > 0 ||
            outcome.toolHistoryUncertain === true ||
            retry.toolHistoryUncertain === true
              ? { toolHistoryUncertain: true }
              : {}),
            ...(retry.failureOrigin === 'observer'
              ? { observerFailure: { error: retry.error } }
              : {}),
          };
          throw retry.error;
        }
        // Success owns both main attempts; a later durability/notification fault cannot count the first twice.
        this.#failedTurnAccounting = undefined;
        this.#completedWrite = retry.written === true;
        return { ...retry.result, usage };
      }
    }
    throw error;
  }

  /**
   * Forward an in-turn streaming body, stamping the session-wide running total onto `cost:updated`.
   * `cost:updated.costMicrocents` is the **per-attempt increment** the turn core emits (one event per
   * non-skipped attempt, agent-turn.ts), with a `0` cumulative placeholder; summing the increments is the
   * correct running total and mirrors how the `WorkflowEngine` owns it for a run (engine.ts `#nodeEmit`:
   * `#cumulativeCostMicrocents += event.costMicrocents`). It is robust to multiple cost events per turn
   * (e.g. a fallback or a tool round-trip), so it does not depend on exactly one event per turn.
   */
  #onTurnEmit(event: NodeStreamEvent): void {
    if (event.type === 'cost:updated') {
      this.#cumulativeCostMicrocents += event.costMicrocents;
      // Keep a host-wired budget governor's running total current so its pre-egress check sees the real
      // session spend (ADR-0028) — without this the governor would stay at 0 and a tool-looping chat would
      // not fail safe.
      this.#deps.updateCost?.(this.#cumulativeCostMicrocents);
      // Session consumers match usage_pending to this receipt by invocation (including
      // interleaved tool rounds). The workflow path has a separate durable receipt for that job.
      this.#deps.emit({ ...event, cumulativeCostMicrocents: this.#cumulativeCostMicrocents });
      return;
    }
    // A tool can echo the model's arguments or be the first protected
    // source itself. Preserve the structural event, never the quotation.
    if (
      (event.type === 'agent:tool_call' || event.type === 'agent:tool_result') &&
      (this.#foreground?.protected || this.#evidence?.host.current())
    ) {
      this.#deps.emit(
        event.type === 'agent:tool_call'
          ? { ...event, toolInput: {} }
          : { ...event, outputSummary: 'Tool output withheld.' },
      );
      return;
    }
    this.#deps.emit(event);
  }

  /** New producers always carry the whole-turn boundary; the public schema still accepts older events. */
  #emitProjectionEvent(
    event: Extract<SessionLifecycleEvent, { type: 'session:compacted' | 'session:trimmed' }> & {
      readonly keptTurnCount: number;
    },
  ): void {
    this.#deps.emit(event);
  }

  #emitTurnCompleted(
    stopReason: SessionStopReason,
    tokensUsed: { input: number; output: number; model?: string },
    error?: { code: ErrorCode; message: string; retryable: boolean },
    retained?: {
      readonly toolHistory?: readonly SessionToolHistoryEntry[] | undefined;
      readonly interruption?: SessionInterruption;
    },
  ): void {
    const toolHistory = retained?.toolHistory;
    const facts: SessionTurnCompletedEvent['toolStop'] =
      this.#failedTurnAccounting?.toolStop ??
      (this.#completedWrite && (error || stopReason === 'aborted') ? { written: true } : undefined);
    // A composer abort can beat a limit. Keep the operation facts in either case.
    const toolStop = facts && {
      ...(facts.written ? { written: true as const } : {}),
      ...(facts.uncertain ? { uncertain: true as const } : {}),
      ...(facts.refusal ? { refusal: facts.refusal } : {}),
      ...(facts.limit && error?.code === 'tool_failed' ? { limit: facts.limit } : {}),
    };
    this.#deps.emit({
      type: 'session:turn_completed',
      stopReason,
      ...(this.#failedTurnAccounting?.deliveryUncertain === true
        ? { deliveryUncertain: true }
        : {}),
      tokensUsed,
      ...(toolStop && Object.keys(toolStop).length > 0 ? { toolStop } : {}),
      ...(toolHistory === undefined ? {} : { toolHistory: [...toolHistory] }),
      ...(retained?.interruption === undefined ? {} : { interruption: retained.interruption }),
      ...(error === undefined ? {} : { error }),
    });
  }

  /**
   * Build the ordered fallback plan once: primary (maxAttempts 1, ADR-0040) + each authored fallback.
   * Memoized — including a FAILED resolution. A failure here means a provider the agent names was never
   * wired by the host (a construction-time wiring gap, fixed configuration for the session's lifetime), so
   * retrying per turn cannot change the outcome; caching it makes every `sendMessage` fail fast and
   * identically rather than re-walking the chain each turn.
   */
  #resolvePlan(): PlanResult {
    if (this.#plan !== undefined) return this.#plan;
    const agent = this.#agent;
    // ADR-0040 makes node retry the engine's ABOVE-chain budget, and the primary entry does not consume it.
    // But a SESSION has no such loop (this comment used to end there, with `maxAttempts: 1`), so on the chat
    // and one-shot `agent run` surfaces the chain was the ONLY place a retry could happen — and with a budget
    // of 1 the guard `attempt < budget` is false, so `#backoff` is unreachable and nothing retried at all.
    // That was masked until #276: the vendor SDK's own retry was silently absorbing transient 429/5xx here.
    // With the SDK's retry correctly off, a bare 429 would fail the turn outright with no wait, so the primary
    // carries a minimal budget of 2 on this path. The WORKFLOW path deliberately stays at 1 (see
    // `agent-runner.ts`) because the engine retries above it there — raising both would multiply the authored
    // budget. Recorded as a dated amendment on ADR-0040.
    this.#plan = resolveModelPlan(
      this.#deps,
      this.sessionId,
      agent,
      agent.model,
      DEFAULT_PRIMARY_MAX_ATTEMPTS,
    );
    return this.#plan;
  }

  /** Forward only the platform-level chain capabilities the host supplies (mirrors the 1.O runner). */
  #chainCapabilities(): ChainCapabilities {
    const deps = this.#deps;
    return {
      keyFor: deps.keyFor,
      credentialLifetime: this.#credentialLifetime,
      sleep: deps.sleep,
      ...(deps.now === undefined ? {} : { now: deps.now }),
      ...(deps.onAuthError === undefined ? {} : { onAuthError: deps.onAuthError }),
      // The deadline is armed only when the host supplied a TIMER — the controller is always present (it
      // serves the per-turn cancel too), so `setTimer` is what expresses "both or neither" here.
      ...(deps.setTimer === undefined
        ? {}
        : { newAbortController: deps.newAbortController, setTimer: deps.setTimer }),
      ...(deps.attemptTimeoutMs === undefined ? {} : { attemptTimeoutMs: deps.attemptTimeoutMs }),
    };
  }
}

/** Map a failed auxiliary call to its closed result: a budget refusal, a cancellation, or a secret-free reason. */
function classifyAuxiliaryFailure(
  error: unknown,
  signal: AbortSignalLike,
  catalogDraft: boolean,
): AuxiliaryRequestResult {
  // Read by the stable `code` discriminant, never by `instanceof` across a bundle seam (budget-governor.ts).
  const code: unknown =
    typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  if (catalogDraft && signal.aborted) return { kind: 'cancelled' };
  if (code === 'budget_exceeded' || code === 'budget_paused') return { kind: 'budget' };
  if (code === 'cancelled' || signal.aborted) return { kind: 'cancelled' };
  if (catalogDraft) {
    return error instanceof CatalogDraftError
      ? {
          kind: 'failed',
          reason: error.reason,
          message: error.message,
          ...(error.chargeUnconfirmed ? { chargeUnconfirmed: true } : {}),
        }
      : { kind: 'failed', reason: 'unknown', message: 'The draft request could not complete.' };
  }
  if (error instanceof AgentTurnError) return { kind: 'failed', message: error.message };
  return { kind: 'failed', message: 'the request failed' };
}

/**
 * The last `maxKeep` messages, snapped to start on a `user` message so the trimmed transcript stays
 * protocol-valid (an orphan leading `assistant` — from slicing mid-exchange — is dropped; ADR-0062). It never
 * returns an EMPTY slice when there was history to keep: `maxKeep = 1` on a transcript ending in `assistant`
 * would forward-snap to empty (WIPING the whole transcript) — instead it floors at the last complete exchange
 * (the last `user` onward), so `/trim` keeps at least that exchange rather than silently erasing everything.
 */
function tailFromUserBoundary(messages: readonly LlmMessage[], maxKeep: number): LlmMessage[] {
  if (maxKeep <= 0 || messages.length === 0) return [];
  const windowStart = Math.max(0, messages.length - maxKeep);
  // Forward-snap: the first `user` at/after the window start (drops an orphan leading `assistant`). O(N).
  for (let i = windowStart; i < messages.length; i += 1) {
    if (messages[i]?.role === 'user') return messages.slice(i);
  }
  // The window held no `user` (all trailing assistants) — floor at the LAST `user` so a `/trim` never wipes the
  // transcript (the maxKeep=1-on-a-trailing-assistant case); an empty return only when there is no user at all.
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') return messages.slice(i);
  }
  return [];
}

/** Cancellation releases an unused admission without waiting for a blocked terminal write/flush.
 * Promise.race observes the late acknowledgement too; its completion cannot resume provider entry. */
async function awaitCompactionDisclosure(
  signal: AbortSignalLike,
  publish: () => Promise<void>,
): Promise<void> {
  let onAbort = (): void => undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new AgentTurnError('cancelled', 'compaction cancelled', false));
    signal.addEventListener('abort', onAbort);
  });
  try {
    const acknowledgement = Promise.resolve().then(() => {
      if (signal.aborted) throw new AgentTurnError('cancelled', 'compaction cancelled', false);
      return publish();
    });
    if (signal.aborted) onAbort();
    await Promise.race([acknowledgement, cancelled]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * The agent's granted tools as LLM-visible defs, validated through the seam schema (no unsafe cast).
 * `advertise` is the optional mode advertise-filter (ADR-0057): a granted tool it rejects is **not** offered
 * to the model this turn (the `confirm` floor stays authoritative if the model names it anyway). Absent ⇒
 * every granted tool is advertised.
 */
function buildLlmTools(
  defs: readonly ToolDef[],
  granted: ReadonlySet<string>,
  delegates: ToolDelegates,
  advertise?: (toolId: string) => boolean,
): LlmToolDef[] {
  const out: LlmToolDef[] = [];
  for (const original of defs) {
    const def = workflowVariant(original, delegates.adaptive);
    if (!granted.has(def.id)) continue;
    // A tool whose dispatch DELEGATE is absent cannot succeed, so it is never offered (`CR-73`). Before the
    // mode filter: this one is not best-effort and not mode-dependent — the delegate is either there or the
    // call is guaranteed to answer `tool_unavailable`.
    if (!delegateAvailable(def, delegates)) continue;
    if (advertise !== undefined && !advertise(def.id)) continue; // mode advertise-filter (ADR-0057)
    // The model-visible description carries a provenance line for a server-supplied tool (ADR-0088 §7.2).
    const description = modelVisibleDescription(def);
    const parsed = ToolDefSchema.safeParse({
      name: def.id,
      ...(description.length > 0 ? { description } : {}),
      parameters: def.llmVisibleParams,
    });
    if (!parsed.success) {
      // A registered tool carries an invalid LLM-visible schema — a host-wiring bug, not a model failure.
      // Classify it (rather than let a raw ZodError escape the turn) so it surfaces as a session error turn.
      throw new AgentTurnError(
        'internal',
        `granted tool '${def.id}' has an invalid LLM schema`,
        false,
      );
    }
    out.push(parsed.data);
  }
  return out;
}
