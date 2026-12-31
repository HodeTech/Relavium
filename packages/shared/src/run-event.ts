import { z } from 'zod';

import { ChatTitlePurposeSchema } from './chat-title.js';
import { MAX_MODEL_FALLBACKS, ProviderSchema } from './agent.js';
import {
  UsageCoverageSchema,
  UsageInvocationSchema,
  UsageCoverageStartedPayloadSchema,
  UsagePendingPayloadSchema,
  UsageDispositionPayloadSchema,
} from './usage-coverage.js';
import { refineUsageDispositionReceipt } from './usage-disposition-validation.js';
import {
  BudgetAuthorizationStateSchema,
  AllowanceQuoteResultSchema,
  BudgetMicrocentsSchema,
} from './budget-authorization.js';
import { nonEmptyString, nonNegativeInt, positiveInt } from './common.js';
import { preservingStringRecord, preservingUnknownRecord } from './owned-record.js';
import {
  ENGINE_NODE_TYPES,
  ERROR_CODES,
  EXECUTION_MODES,
  FS_SCOPE_TIERS,
  MEDIA_BILLED_MODALITIES,
  REASONING_EFFORTS,
  SESSION_STOP_REASONS,
  STOP_REASONS,
  TOOL_ACTION_CLASSES,
} from './constants.js';
import { SessionToolHistorySchema } from './session-content.js';
import { ReviewedModelDeploymentSchema } from './reviewed-model-deployment.js';
import { GateTypeSchema, TimeoutActionSchema } from './node.js';

/**
 * The run-event stream contract (sse-event-schema.md). A workflow run produces one ordered
 * stream of `RunEvent` objects (keyed by `runId`); an agent session produces a `SessionEvent`
 * stream (keyed by `sessionId`). Both share one base envelope and a monotonic `sequenceNumber`.
 * Event names are the canonical **colon-namespaced** form; events are intentionally lenient
 * (not `.strict()`) so adding an optional field stays forward-compatible.
 */

// --- The base envelope (sse-event-schema.md §"Event envelope") -------------------------------
// `timestamp` is ISO-8601 (UTC `Z` or an offset); `sequenceNumber` is monotonic per run OR per
// session. Exactly one correlation key — `runId` on a run, `sessionId` on a session — is present.

const timestampSeq = {
  cumulativeCostMicrocents: nonNegativeInt.optional(),
  cumulativeUnpricedCalls: nonNegativeInt.max(Number.MAX_SAFE_INTEGER).optional(),
  usageCoverage: UsageCoverageSchema.optional(),
  timestamp: z.string().datetime({ offset: true }),
  sequenceNumber: nonNegativeInt,
};

/** A run-correlated event (`runId` required). */
const runBase = { runId: nonEmptyString, ...timestampSeq };
// ADR-0280. This is display correlation, never a continuation capability.
const lifecycleBase = { ...runBase, parentRunId: nonEmptyString.max(256).optional() };

/** A session-correlated event (`sessionId` required). */
const sessionBase = { sessionId: nonEmptyString, ...timestampSeq };

/**
 * The dual envelope for the events that may carry EITHER correlation key: the reused conversational ones
 * (`agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` / `cost:updated`), plus
 * `agent:approval_requested` (dual at the schema level, but session-only-emitted in Phase 2.5 — the chat
 * approval regime), `budget:estimate_committed` (ADR-0074 §2), and the invocation boundaries
 * `cost:usage_pending` / `cost:usage_disposition` (ADR-0104). `cost:coverage_started` is run-only;
 * a session establishes its basis in SQLite. **This spread is the definition of the set** —
 * every member is a `...dualBase` spread and nothing else, so grep it rather than trusting a hand-kept count.
 * They carry `runId` on a run and `sessionId` on a session. A `discriminatedUnion`
 * *member* can't carry a cross-field refinement, so the "exactly one of runId / sessionId" invariant is
 * enforced at the **union** level (see `RunEventSchema`). Run-only / session-only events satisfy it by
 * construction (the other key isn't declared, so it is stripped on parse), so the check only constrains
 * these `dualBase` events.
 */
const dualBase = {
  runId: nonEmptyString.optional(),
  sessionId: nonEmptyString.optional(),
  ...timestampSeq,
};

/**
 * The common envelope (the spec's `BaseEvent`): both correlation keys optional at the type level,
 * with exactly one required on parse. This is an envelope projection, not a full-event parser.
 */
export const BaseEventSchema = z
  .object({ type: z.string(), ...dualBase })
  .superRefine(refineCorrelationKey);
export type BaseEvent = z.infer<typeof BaseEventSchema>;

// --- Shared field schemas --------------------------------------------------------------------

export const TokensUsedSchema = z.object({
  input: nonNegativeInt,
  output: nonNegativeInt,
  // Present only when an LLM produced the tokens. A non-agent node (condition, transform,
  // merge, …) completes with input/output 0 and no model — so `model` is optional here.
  model: nonEmptyString.optional(),
});
export type TokensUsed = z.infer<typeof TokensUsedSchema>;

/**
 * A secret-typed `run:started` input, masked at emit time (sse-event-schema.md §Security). Never carries the
 * secret itself. The named contract every surface renders for a masked input value.
 *
 * **`ref` is a SELF-reference — `inputs.<name>` — not a keychain or env reference.** This docblock said
 * "keychain/env", which promised something the value never carried: it names the SLOT the value came from,
 * and nothing can resolve it back to a credential. The distinction is load-bearing on resume, where
 * [ADR-0083](../../../docs/decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §6
 * verifies that the same named `secret` input was re-supplied and states plainly that it cannot prove the
 * value is the same credential.
 */
export const MaskedSecretSchema = z
  .object({ secret: z.literal(true), ref: nonEmptyString })
  .strict(); // reject any extra field so a raw secret value can never ride alongside the masked shape
export type MaskedSecret = z.infer<typeof MaskedSecretSchema>;

/** A gate decision value, shared by the resumed event and `GateDecision`. */
export const GateDecisionValueSchema = z.enum(['approved', 'rejected', 'input_provided']);
export type GateDecisionValue = z.infer<typeof GateDecisionValueSchema>;

/**
 * The closed `ErrorCode` taxonomy carried by `node:failed` / `run:failed` /
 * `session:turn_completed` (sse-event-schema.md §"Error-code taxonomy"). The retryable/fatal
 * mapping is owned by docs/standards/error-handling.md.
 */
export const ErrorCodeSchema = z.enum(ERROR_CODES);

/**
 * Why a retained session turn ended without a completed answer
 * ([ADR-0119](../../../docs/decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md) §1). A CLOSED set:
 * the user's turn-level abort, a classified failure (its closed `ErrorCode` rides with it), a fatal denial, and the
 * within-turn tool-round limit. Nothing free-form can be stored or sent.
 */
export const SESSION_INTERRUPTION_REASONS = ['aborted', 'failed', 'denied', 'turn_limit'] as const;
export const SessionInterruptionReasonSchema = z.enum(SESSION_INTERRUPTION_REASONS);
export type SessionInterruptionReason = z.infer<typeof SessionInterruptionReasonSchema>;

/**
 * The content-free interruption of a retained turn: a reason from the closed set and, **only** for `failed`, the
 * closed `ErrorCode`. It rides on `session:turn_completed` (the engine says it retained the turn) and, typed, on the
 * interruption row the persister writes. A code on any other reason, or a `failed` without one, is refused.
 */
export const SessionInterruptionSchema = z
  .object({
    reason: SessionInterruptionReasonSchema,
    code: ErrorCodeSchema.optional(),
    responseLimit: z
      .object({
        requested: z.number().int().positive().safe(),
        allowed: z.number().int().positive().safe(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((interruption, ctx) => {
    const width = interruption.responseLimit;
    if (width && (interruption.reason !== 'turn_limit' || width.requested <= width.allowed))
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'only an over-wide response carries both counts',
      });
    const failed = interruption.reason === 'failed';
    if (failed !== (interruption.code !== undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: failed
          ? 'a failed interruption carries its error code'
          : 'only a failed interruption carries an error code',
      });
    }
  });
export type SessionInterruption = z.infer<typeof SessionInterruptionSchema>;

/** The five-value LLM stop reason. Canonical home — the `@relavium/llm` seam re-exports this. */
export const StopReasonSchema = z.enum(STOP_REASONS);

/** Effective adapter settings. An omitted control says nothing about a provider default. */
export const LlmRequestEvidenceSchema = z
  .object({
    effort: z.enum([...REASONING_EFFORTS, 'omitted']),
    outputTokens: z.union([z.number().int().positive().safe(), z.literal('omitted')]),
  })
  .strict()
  .readonly();
export type LlmRequestEvidence = z.infer<typeof LlmRequestEvidenceSchema>;

/** Observations about this attempt, without prompts, tool arguments or model output.
 * Invocation alone cannot prove receipt. An absent field records no claim. */
export const WorkflowAttemptEvidenceSchema = z
  .object({
    stage: z.enum(['admission', 'generation', 'tools', 'validation', 'correction', 'settlement']),
    send: z.enum(['not-invoked', 'invoked', 'received', 'unknown']),
    stopReason: StopReasonSchema.optional(),
    delivery: z
      .enum([
        'missing',
        'whitespace',
        'reasoning-only',
        'truncated',
        'malformed',
        'refused',
        'empty-collection',
        'visible',
        'structured',
        'tool-calls',
      ])
      .optional(),
    requestEvidence: LlmRequestEvidenceSchema.optional(),
    deploymentIndex: z.number().int().min(0).max(MAX_MODEL_FALLBACKS).optional(),
    cause: z
      .enum([
        'response_call_limit',
        'round_limit',
        'tool_limit',
        'correction_limit',
        'deadline',
        'route_admission_limit',
        'route_request_limit',
        'route_usage_limit',
      ])
      .optional(),
    usageCoverage: UsageCoverageSchema.optional(),
  })
  .strict();
export type WorkflowAttemptEvidence = z.infer<typeof WorkflowAttemptEvidenceSchema>;

/** The session turn stop reason — the five LLM values plus `aborted` (the EA7 mid-turn abort, ADR-0057). */
export const SessionStopReasonSchema = z.enum(SESSION_STOP_REASONS);

/**
 * The shared failure shape: a closed `code`, a user-safe `message`, `retryable`, and an optional,
 * secret-free `correlationId` the engine stamps at the single producer-side translation point so a
 * surface can quote it and an operator can join it to the structured internal log (reconciles
 * error-handling.md's "user-safe message plus an internal correlation id"; ADR-0036). Additive and
 * forward-compatible — an emitter may omit it.
 */
const eventErrorFields = {
  code: ErrorCodeSchema,
  message: z.string(),
  retryable: z.boolean(),
  correlationId: nonEmptyString.optional(),
};

/**
 * The workspace situation a session runs against (agent-session-spec.md). Self-contained (no
 * cross-package types), so it lands here with the `SessionEvent` union. The `SessionMessage` /
 * `AgentSession` schemas land with the agent-first sub-spine (1.V/1.X): they reference
 * `ContentPart`, which must be **owned by `@relavium/shared`** and re-exported by the seam
 * (the `StopReason` precedent above) — never imported by shared from `@relavium/llm`, which
 * would invert the package dependency.
 */
export const SessionContextSchema = z.object({
  /** Set by the CLI when it creates an interactive session from the built-in chat agent. */
  builtInChat: z.literal(true).optional(),
  workingDir: nonEmptyString,
  activeFile: nonEmptyString.optional(),
  selection: z
    .object({ file: nonEmptyString, startLine: nonNegativeInt, endLine: nonNegativeInt })
    .refine((sel) => sel.startLine <= sel.endLine, {
      message: 'startLine must be <= endLine',
      path: ['endLine'],
    })
    .optional(),
  gitRef: nonEmptyString.optional(),
  fsScopeTier: z.enum(FS_SCOPE_TIERS),
  modelDeployment: ReviewedModelDeploymentSchema.optional(),
  fallbackDestinations: z
    .array(
      z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('reviewed'), deployment: ReviewedModelDeploymentSchema }),
        z.strictObject({
          kind: z.literal('native'),
          provider: z.enum(['openai', 'deepseek']),
          endpointSha256: z.string().regex(/^[a-f0-9]{64}$/u),
        }),
      ]),
    )
    .max(MAX_MODEL_FALLBACKS)
    .optional(),
  // Legacy durable contexts remain readable; new invocation data is transient (ADR-0060).
  variables: preservingStringRecord.optional(),
});
export type SessionContext = z.infer<typeof SessionContextSchema>;

// --- Run events (sse-event-schema.md §"The RunEvent union") -----------------------------------

export const RunStartedEventSchema = z.object({
  type: z.literal('run:started'),
  ...lifecycleBase,
  workflowId: z.string().uuid(), // FK to workflows.id (surrogate UUID), matching RunSchema — ADR-0022
  // `preservingUnknownRecord`, not `z.record`: an input name may legitimately be `__proto__`, and Zod's
  // record rebuild drops it — which made the durable ADMISSION RECORD differ from what the run ran with.
  // A secret-typed input is masked at emit time as MaskedSecret ({ secret: true, ref }); a non-secret
  // keeps its raw value.
  inputs: preservingUnknownRecord,
  executionMode: z.enum(EXECUTION_MODES),
});

/**
 * ADR-0195: the state-bearing downgrade barrier for a host-admitted execution
 * contract. Current writers explicitly select a version (ADR-0196); readers
 * retain the positive integer independently checked against the persisted
 * host marker before continuation.
 */
export const RunAdmissionContractEventSchema = z.object({
  type: z.literal('run:admission_contract'),
  ...lifecycleBase,
  version: positiveInt.max(Number.MAX_SAFE_INTEGER),
});

/** ADR-0196: durable suspension of genuinely runnable, unadmitted work. */
export const RunDispatchBlockedEventSchema = z.object({
  type: z.literal('run:dispatch_blocked'),
  ...lifecycleBase,
  reason: z.enum(['catalog_unavailable', 'route_changed', 'authority_changed']),
  nodes: z
    .array(
      z
        .object({
          nodeId: nonEmptyString,
          nextAttemptNumber: positiveInt.max(Number.MAX_SAFE_INTEGER),
          /** ADR-0285. Resume this exact durable start only after proof of no provider entry. */
          startedSequenceNumber: positiveInt.max(Number.MAX_SAFE_INTEGER).optional(),
          /** Original absolute deadline, when an attempt has already consumed its start basis. */
          deadlineAt: z.string().datetime({ offset: true }).optional(),
        })
        .strict(),
    )
    .min(1)
    .max(512),
});

export const RunDispatchReleasedEventSchema = z.object({
  type: z.literal('run:dispatch_released'),
  ...lifecycleBase,
  blockedSequenceNumber: nonNegativeInt.max(Number.MAX_SAFE_INTEGER),
  disposition: z.enum(['continue', 'abandon']),
});

export const NodeStartedEventSchema = z.object({
  type: z.literal('node:started'),
  ...runBase,
  nodeId: nonEmptyString,
  // The engine node type (node-types.md is the canonical taxonomy), not the authored YAML type —
  // `parallel`/`merge` have already expanded to `fan_out`/`fan_in` by the time the engine runs.
  nodeType: z.enum(ENGINE_NODE_TYPES),
  // 1-based dispatch attempt (1.S, ADR-0040). Absent ⇒ attempt 1; present + >1 ⇒ a node-retry re-dispatch,
  // so a surface distinguishes "attempt N starting" from a replay. The node may emit several of these.
  attemptNumber: positiveInt.optional(),
});

export const AgentTokenEventSchema = z.object({
  type: z.literal('agent:token'),
  ...dualBase,
  nodeId: nonEmptyString,
  token: z.string(),
  model: nonEmptyString,
});

/**
 * A streaming reasoning ("thinking") delta from an agent turn (EA6, 2.5.H — amends
 * [ADR-0036](../../docs/decisions/0036-run-loop-substrate-event-bus-and-execution-host.md); the
 * `@relavium/llm` seam already carries the reasoning chunks, so this is a pure host-emit). The reasoning
 * counterpart of `agent:token`: a **dual-envelope** event (`runId` on a run, `sessionId` on a session)
 * the correlation-agnostic turn core emits per `reasoning_delta` chunk. Carries the delta `text` + the
 * emitting `model` — never the ephemeral same-provider `signature` (a same-turn continuity token that is
 * never written to an event or log, ADR-0030). Surfaces render a bounded thinking region; consumers of the closed event union
 * explicitly handle it or name their deliberate ignore disposition. No signature becomes display data.
 */
export const AgentReasoningEventSchema = z.object({
  type: z.literal('agent:reasoning'),
  ...dualBase,
  nodeId: nonEmptyString,
  text: z.string(),
  model: nonEmptyString,
});
export type AgentReasoningEvent = z.infer<typeof AgentReasoningEventSchema>;

export const AgentToolCallEventSchema = z.object({
  type: z.literal('agent:tool_call'),
  ...dualBase,
  nodeId: nonEmptyString,
  model: nonEmptyString, // the invoking model — attributable across a failover
  toolId: nonEmptyString,
  toolInput: z.unknown(), // sanitized — no secrets
  attemptNumber: positiveInt.optional(), // 1-based within-chain (FallbackChain) attempt — matches cost:updated
});

/** Content-free evidence of a managed command's exit, publication and cleanup. */
export const ManagedCommandProgressSchema = z.object({
  exitCode: nonNegativeInt.max(255),
  confirmedWrites: nonNegativeInt.max(64),
  pendingWrite: z.boolean(),
  publication: z.enum(['pending', 'complete', 'refused']),
  cleanup: z.enum(['pending', 'released', 'unconfirmed']),
});
export type ManagedCommandProgress = Readonly<z.infer<typeof ManagedCommandProgressSchema>>;

const AgentToolResultEventObjectSchema = z.object({
  type: z.literal('agent:tool_result'),
  ...dualBase,
  nodeId: nonEmptyString,
  toolId: nonEmptyString,
  success: z.boolean(),
  outputSummary: z.string(),
  /** ADR-0269. A confirmed private workflow command exit after job removal. */
  offlineExit: nonNegativeInt.max(255).optional(),
  /** Only on a managed command the operator needs to inspect, including a late cancellation. */
  managedCommandAttention: z
    .object({
      progress: ManagedCommandProgressSchema.optional(),
      offline: z.enum(['not-sent', 'unconfirmed', 'retired', 'install-failed']).optional(),
    })
    .optional(),
  // How long the registry's dispatch of THIS call took, in whole milliseconds (ADR-0140 §4): the engine reads its
  // clock before and after `registry.dispatch` and the node's `toolActivity` records the difference. ADDITIVE and
  // OPTIONAL, and the event is streamed, never persisted. Present on a result whose dispatch RAN, whether it
  // succeeded or threw; absent when the call never dispatched (an unknown tool, a grant or policy refusal, a user
  // denial, invalid arguments), when the emitting host supplied no clock (a session turn today), or when a reading
  // failed — and an absent value is recorded as NO duration, never as a guessed 0.
  durationMs: nonNegativeInt.optional(),
  attemptNumber: positiveInt.optional(), // 1-based within-chain attempt — matches cost:updated
});

function refineOfflineExit(
  event: z.infer<typeof AgentToolResultEventObjectSchema>,
  ctx: z.RefinementCtx,
): void {
  if (
    event.offlineExit !== undefined &&
    (!event.runId ||
      event.sessionId !== undefined ||
      event.toolId !== 'run_command' ||
      !event.success ||
      event.managedCommandAttention !== undefined)
  )
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['offlineExit'],
      message: 'An offline exit needs a confirmed workflow command result.',
    });
}

export const AgentToolResultEventSchema =
  AgentToolResultEventObjectSchema.superRefine(refineOfflineExit);

/** The closed side-effecting action class a per-tool approval governs (ADR-0057 EA3). The `ToolActionClass`
 *  TYPE is owned by constants.ts (the `TOOL_ACTION_CLASSES` tuple); this is its validating schema. */
export const ToolActionClassSchema = z.enum(TOOL_ACTION_CLASSES);

/**
 * A GOVERNED tool dispatch reached the per-tool approval gate (ADR-0057 EA3/EA5) — a durable trace that the
 * governed action was gated. The engine's `confirmDispatch` emits it just before invoking the host's
 * `ConfirmActionHook`, whether that hook then PROMPTS a human (accept-edits / auto's protected-path fallback)
 * or DECIDES without one (ask/plan auto-deny, auto auto-approve) — so a `--json` consumer should read it as
 * "a governed action was gated", NOT "the user was asked N times". The registry then awaits the verdict
 * (approve ⇒ dispatch, reject ⇒ a fatal `tool_denied`). A **dual-envelope** event (`runId` on a run,
 * `sessionId` on a session) in the `agent:*` namespace, like `agent:tool_call` — in Phase 2.5 it is emitted
 * only on the chat session path (the approval regime), and the session sink carries it (not run-only, so it
 * is NOT dropped like `agent:file_patch_proposed`). The `preview` is **secret-free and display-only**: the
 * resolved target path / command / host (never a full URL+query, never a secret). `attemptNumber` is absent on
 * the session path today (the registry's `ToolApprovalRequest` carries no chain-attempt index — a cross-seam
 * concept); a `--json` consumer correlates to the following `agent:tool_call` by `sequenceNumber` proximity.
 */
export const AgentApprovalRequestedEventSchema = z.object({
  type: z.literal('agent:approval_requested'),
  ...dualBase,
  nodeId: nonEmptyString,
  toolId: nonEmptyString,
  action: ToolActionClassSchema,
  // `.strict()` (the MaskedSecretSchema precedent) makes this secret-hygiene boundary REJECT an unexpected
  // field (a stray `url` / `query` a host wiring bug might add) LOUDLY rather than silently stripping it.
  preview: z
    .object({
      path: nonEmptyString.optional(), // fs_write — the resolved target path
      command: nonEmptyString.optional(), // process — the resolved command as one quoted line (never empty: a program name is at least one character)
      host: nonEmptyString.optional(), // egress — the target host only (never the full URL / query string)
    })
    .strict(),
  attemptNumber: positiveInt.optional(), // 1-based within-chain attempt — matches cost:updated/agent:tool_call
});
export type AgentApprovalRequestedEvent = z.infer<typeof AgentApprovalRequestedEventSchema>;

/**
 * The preview field a per-tool approval action class produces — `fs_write` → path, `process` → command,
 * `egress` → host, `os` → none (a blank preview). Consumed by the union-level `superRefine` (a
 * discriminatedUnion member can't carry its own cross-field refinement) to reject an action-preview DRIFT a
 * host-wiring bug could introduce (e.g. an `egress` approval must never surface a `path`) — `.strict()` on the
 * preview already bars an UNKNOWN key; this bars a KNOWN-but-wrong-for-the-action one.
 */
const APPROVAL_PREVIEW_FIELD: Record<
  (typeof TOOL_ACTION_CLASSES)[number],
  'path' | 'command' | 'host' | undefined
> = { fs_write: 'path', process: 'command', egress: 'host', os: undefined };

export const AgentFilePatchProposedEventSchema = z.object({
  type: z.literal('agent:file_patch_proposed'),
  ...runBase,
  nodeId: nonEmptyString,
  // Gated — no write until the user accepts (e.g. the VS Code inline-diff review).
  // At least one patch — an empty proposal is meaningless (mirrors run:paused.gateIds).
  patches: z.array(z.object({ uri: nonEmptyString, unifiedDiff: z.string() })).min(1),
  attemptNumber: positiveInt.optional(), // 1-based within-chain attempt — matches cost:updated
});

const CostUpdatedEventObjectSchema = z.object({
  type: z.literal('cost:updated'),
  titlePurpose: ChatTitlePurposeSchema.optional(),
  delegated: z.literal(true).optional(),
  childRunId: nonEmptyString.max(256).optional(),
  invocation: UsageInvocationSchema.optional(),
  ...dualBase,
  nodeId: nonEmptyString,
  model: nonEmptyString,
  inputTokens: nonNegativeInt,
  outputTokens: nonNegativeInt,
  cacheReadTokens: nonNegativeInt.max(Number.MAX_SAFE_INTEGER).optional(),
  cacheWriteTokens: nonNegativeInt.max(Number.MAX_SAFE_INTEGER).optional(),
  costMicrocents: nonNegativeInt, // integer micro-cents (canonical unit); from Relavium's pricing table, never the provider
  cumulativeCostMicrocents: nonNegativeInt, // integer micro-cents running total for the whole run
  // 1-based WITHIN-CHAIN (FallbackChain) attempt this cost belongs to; resets to 1 on each node-retry
  // re-dispatch. DISTINCT from node:*.attemptNumber (the node-retry dispatch index) — the two do NOT join.
  // To attribute cost to a node-retry attempt, partition the sequenceNumber-ordered stream at the
  // node:started / node:retrying boundaries; do not key by (nodeId, attemptNumber) across the two families.
  attemptNumber: positiveInt.optional(),
  // Whether this egress could be PRICED (ADR-0070 §6). ADDITIVE and OPTIONAL — an older reader ignores it.
  //
  // An unpriced MODEL still emits this event with its REAL tokens and `costMicrocents: 0` (the CostTracker's
  // UnknownModelError is swallowed on the cost path), which makes `cost 0 + tokens > 0` ambiguous between "we could
  // not price it" and "the model is genuinely free" — an ambiguity that cannot be resolved from the event without
  // this flag.
  //
  // Since [ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4 it ALSO covers a
  // priced model whose produced media modality has no rate. There `costMicrocents` is **not** 0 — it is a
  // FLOOR carrying the token cost and omitting the media charge — so a consumer must read `priced: false` as
  // "this figure is not the whole charge", never as "this figure is 0". Absent ⇒ fully priced, which is why the
  // flag is only ever emitted as `false`. The durable `session_costs` row records it as an `unpriced_calls` COUNTER rather than a boolean,
  // because 2.6.Q can price a model MID-session, and a boolean on a per-(session, model) aggregate would become
  // meaningless the moment a row folds both priced and unpriced egresses.
  priced: z.boolean().optional(),
});
export const CostUpdatedEventSchema = CostUpdatedEventObjectSchema.superRefine(refineCostOrigin);
export type CostUpdatedEvent = z.infer<typeof CostUpdatedEventSchema>;

/**
 * The most `toolActivity` entries one node terminal keeps; a call beyond it is only COUNTED, in
 * `toolActivityTruncated` ([ADR-0140](../../../docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §4).
 */
export const TOOL_ACTIVITY_MAX_ENTRIES = 50;

/**
 * The only characters, and the only length, a `toolActivity` entry's `toolId` may have: a registered tool id, which is
 * a built-in name or an MCP `mcp_{server}_{tool}` id already held to the LLM tool-name charset (`[A-Za-z0-9_-]`, at
 * most 128). `.` and `:` are allowed beyond that charset as headroom for a namespaced id; nothing registered needs
 * them today. Text the model chose for a tool that is NOT registered never reaches the field: the source maps it to
 * {@link TOOL_ACTIVITY_UNKNOWN_TOOL_ID}, and the tracker maps anything outside this pattern the same way, so the
 * schema never rejects a node event the engine wrote.
 */
export const TOOL_ACTIVITY_TOOL_ID_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

/** Why a node was skipped — `branch_not_taken` (a `condition` routed away) or `upstream_unreachable`. */
export const NodeSkippedReasonSchema = z.enum(['branch_not_taken', 'upstream_unreachable']);
export type NodeSkippedReason = z.infer<typeof NodeSkippedReasonSchema>;

/** Closed facts for a node in a foreground run. No raw error, arguments or output. */
export const InlineWorkflowNodeSchema = z
  .object({
    nodeId: nonEmptyString,
    status: z.enum(['completed', 'failed', 'skipped', 'cancelled', 'not-started', 'unsettled']),
    attemptNumber: positiveInt.optional(),
    skipReason: NodeSkippedReasonSchema.optional(),
    failure: z.enum(['initiating', 'independent', 'cancelled', 'unattributed']).optional(),
    code: ErrorCodeSchema.optional(),
    retryable: z.boolean().optional(),
    evidence: WorkflowAttemptEvidenceSchema.optional(),
    lastTool: z.string().max(128).regex(TOOL_ACTIVITY_TOOL_ID_PATTERN).optional(),
    waitingFor: z.array(nonEmptyString).max(8).readonly().optional(),
    moreDependencies: nonNegativeInt.optional(),
    stoppedBy: z
      .enum(['run-failure', 'operator', 'timeout', 'budget', 'accounting', 'pause', 'unknown'])
      .optional(),
  })
  .strict();
export type InlineWorkflowNodeReceipt = z.infer<typeof InlineWorkflowNodeSchema>;

/** The fixed id recorded for a call whose name is not a registered tool (a hallucinated or hostile name). */
export const TOOL_ACTIVITY_UNKNOWN_TOOL_ID = 'unknown_tool';

/**
 * One tool call of a node, kept **content-free** on its durable terminal (`node:completed` / `node:failed`):
 * the tool's id, whether a result was recorded for it, whether that result succeeded and how long the dispatch took
 * — never its arguments, its result text or a summary (a tool's result is not kept as durable content anywhere else
 * either, ADR-0132). Three outcomes, told apart by `resultRecorded` and `durationMs`:
 *
 * - **refused** — a result was recorded but the call never dispatched: `resultRecorded: true`, `ok: false`,
 *   `durationMs` absent. In a workflow node only an unknown tool and invalid arguments reach this state, because
 *   they are the only two refusals the turn hands back to the model there; a grant, policy or user denial ends the
 *   turn and is **unpaired** (below);
 * - **finished** — a result was recorded for a dispatch that ran, whether it succeeded or threw: `resultRecorded:
 *   true`, `ok` = the result's `success`, `durationMs` present when the dispatch was measured (a failed dispatch that
 *   ran is `ok: false` WITH a duration);
 * - **unpaired** — the node ended with the call still without a result (it was in flight when the node was cut by its
 *   deadline or abandoned, or a fatal failure ended the turn): `resultRecorded: false`, `ok: false`, `durationMs`
 *   absent.
 *
 * `ok` is therefore the result's `success` and `false` for an unpaired call; only `resultRecorded` says which of the
 * two `false`s it is. The schema REFUSES the two combinations that follow from that and that no writer produces: an
 * unpaired entry with `ok: true`, and an unpaired entry with a `durationMs`. The optional offline exit additionally
 * requires a paired, successful run_command result. The `toolId` is bounded to {@link TOOL_ACTIVITY_TOOL_ID_PATTERN}, so text a model invented
 * cannot be stored in it. The lenient-read rule of the header applies: no `.strict()`, so an unknown key is stripped
 * on read and never kept. `resultRecorded` is REQUIRED: the field was added in the same increment that introduced
 * `toolActivity`, before any release wrote an entry without it.
 */
export const ToolActivityEntrySchema = z
  .object({
    toolId: z.string().max(128).regex(TOOL_ACTIVITY_TOOL_ID_PATTERN),
    ok: z.boolean(),
    resultRecorded: z.boolean(),
    durationMs: nonNegativeInt.optional(),
    offlineExit: nonNegativeInt.max(255).optional(),
  })
  .superRefine((entry, ctx) => {
    // The two states the tracker can never write and the reference rules out (sse-event-schema.md, "A node's tool
    // trace"): an UNPAIRED call has no result, so it has no success and no measured duration. Nothing else is
    // refused — a recorded result may or may not carry a duration (`durationMs` is present only when it was
    // measured), and `ok` is the result's own `success`, true or false.
    if (
      entry.offlineExit !== undefined &&
      (!entry.resultRecorded || !entry.ok || entry.toolId !== 'run_command')
    )
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['offlineExit'],
        message: 'An offline exit needs a paired command result.',
      });
    if (entry.resultRecorded) return;
    if (entry.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'a tool call with no recorded result cannot be ok',
        path: ['ok'],
      });
    }
    if (entry.durationMs !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'a tool call with no recorded result has no measured duration',
        path: ['durationMs'],
      });
    }
  });
export type ToolActivityEntry = z.infer<typeof ToolActivityEntrySchema>;

export const NodeCompletedEventSchema = z.object({
  type: z.literal('node:completed'),
  ...runBase,
  evidence: WorkflowAttemptEvidenceSchema.optional(),
  nodeId: nonEmptyString,
  output: z.unknown(),
  tokensUsed: TokensUsedSchema,
  durationMs: nonNegativeInt,
  // The content-free tool trace of the attempt that produced this terminal (ADR-0140 §4): at most
  // `TOOL_ACTIVITY_MAX_ENTRIES` entries plus the count of calls beyond them. ADDITIVE and OPTIONAL — the engine
  // ALWAYS writes `toolActivity` (an empty array for a node that made no tool call), so ABSENCE means only "a log
  // written before this field existed", and `toolActivityTruncated` is written only when it is above 0. An older
  // binary's schema is not strict, so it ignores both fields on read (ADR-0075: only an unknown `type` or an
  // unreadable known body matters to a replay, and neither applies to an extra optional key).
  toolActivity: z.array(ToolActivityEntrySchema).max(TOOL_ACTIVITY_MAX_ENTRIES).optional(),
  toolActivityTruncated: nonNegativeInt.optional(),
  // The run-wide cost running total AT this node boundary (integer micro-cents) — the SAME counter
  // cost:updated carries, snapshotted onto the durable node:completed so checkpoint/resume (1.R) restores a
  // run's cumulative cost across a process boundary (cost:updated itself is streamed, not persisted). Optional
  // for backward-compat with logs persisted before this field existed; the engine always populates it.
  cumulativeCostMicrocents: nonNegativeInt.optional(),
  // 1-based NODE-RETRY dispatch attempt (1.S, ADR-0040) — the same counter as node:started/node:failed.
  // Absent ⇒ attempt 1. DISTINCT from cost:updated/agent:* attemptNumber (the within-chain FallbackChain
  // index, which resets per node re-dispatch); the two counters do NOT join — see cost:updated above.
  attemptNumber: positiveInt.optional(),
  // The immediate downstream ids a `condition` kept live (its branch selection). Present ONLY for a
  // condition's branch outcome — it is the authoritative record checkpoint/resume (1.R) reconstructs
  // `selectedTargets` from, so a selected branch that was mid-flight at a crash re-runs (not skipped).
  // NOT `.min(1)`: an EMPTY `selected` is a valid outcome — a condition that routes to no branch, which
  // the engine skip-propagates across all downstream (engine.ts `#hasLiveEdge`); only the standard
  // condition handler never emits it (it fails without a default), but the engine contract allows it.
  selected: z.array(nonEmptyString).optional(),
});

export const NodeFailedEventSchema = z.object({
  type: z.literal('node:failed'),
  ...runBase,
  evidence: WorkflowAttemptEvidenceSchema.optional(),
  nodeId: nonEmptyString,
  error: z.object(eventErrorFields),
  // 1-based attempt this terminal failure belongs to (1.S, ADR-0040) — the last attempt when a node-retry
  // budget is exhausted. `node:failed` stays the single TERMINAL failure per node; per-attempt failures
  // surface as `node:retrying` (below).
  attemptNumber: positiveInt.optional(),
  // The run-wide cost running total AT this node boundary (integer micro-cents) — the SAME counter
  // cost:updated carries, snapshotted onto the durable node:failed (2.S/D-GC, ADR-0045 §5) so a billed-but-
  // failed PAID media job's realized cost survives on the durable terminal (cost:updated itself is streamed,
  // never persisted — it was the only carrier). Optional for backward-compat with logs persisted before this
  // field existed; the engine always populates it. Mirrors node:completed.cumulativeCostMicrocents.
  cumulativeCostMicrocents: nonNegativeInt.optional(),
  // The content-free tool trace of the attempt that ended in this terminal failure — the same optional,
  // additive, older-binary-ignores-it pair as node:completed (ADR-0140 §4), written under the same rule: always
  // present on a new log (`[]` for no calls), absent only on an older one. `node:retrying` never carries it.
  toolActivity: z.array(ToolActivityEntrySchema).max(TOOL_ACTIVITY_MAX_ENTRIES).optional(),
  toolActivityTruncated: nonNegativeInt.optional(),
});

/**
 * A retryable node attempt failed and the engine will re-dispatch the whole node (1.S,
 * [ADR-0040](../decisions/0040-node-retry-budget-above-the-chain.md)) — **non-terminal**: it does NOT end the
 * node (the terminal is `node:failed`, emitted only when the budget is exhausted). Carries the failed attempt's
 * error (the `NodeFailure` shape, **no** `correlationId` — that anchors the terminal failure) and the `delayMs`
 * backoff before the next attempt. Checkpoint/resume folds it as non-state-bearing (like `node:started`).
 */
export const NodeRetryingEventSchema = z.object({
  type: z.literal('node:retrying'),
  ...runBase,
  evidence: WorkflowAttemptEvidenceSchema.optional(),
  nodeId: nonEmptyString,
  /** The attempt that just failed (1-based). The next attempt is `attemptNumber + 1`. */
  attemptNumber: positiveInt,
  // Derived from the canonical `eventErrorFields` (single source of truth) minus `correlationId` — which
  // anchors only the TERMINAL failure (`node:failed`), never a per-attempt retry. Deriving keeps this in
  // lockstep if a field is later added to the shared failure shape, instead of silently drifting.
  error: z.object(eventErrorFields).omit({ correlationId: true }),
  /** The backoff delay (ms) before the next attempt is dispatched. */
  delayMs: nonNegativeInt,
});

/**
 * An async media-generation job was submitted to a provider; the engine now owns its
 * poll/checkpoint/resume/cancel loop (1.AG, ADR-0045 §2). **Durable** so a crash-resume RE-ATTACHES
 * (re-polls the persisted opaque `jobId`) rather than re-submitting (which would double-bill + orphan
 * the vendor job). The node parks — a NON-terminal suspension — until its terminal
 * `node:completed | node:failed | node:skipped`. Per-poll progress is transient (never persisted).
 * `jobId` is Relavium-opaque, never the vendor operation-name (ADR-0011 I1).
 */
export const MediaJobSubmittedEventSchema = z.object({
  type: z.literal('media_job:submitted'),
  ...runBase,
  nodeId: nonEmptyString,
  jobId: nonEmptyString, // the Relavium-opaque job id the engine polls (never the vendor op-name)
  provider: ProviderSchema,
  model: nonEmptyString, // canonical model id
  modality: z.enum(MEDIA_BILLED_MODALITIES), // image | audio | video
  startedAt: z.string().datetime({ offset: true }), // ISO-8601 job-SUBMIT time (when generateMedia returned the jobId; the deadlineAt anchor), not the node-start time
  // deadlineAt = startedAt + [defaults].media_job_deadline_ms; on resume `now > deadlineAt` short-circuits a
  // doomed re-poll. An offset is allowed, so a consumer MUST compare via Date.parse, never lexicographically.
  deadlineAt: z.string().datetime({ offset: true }),
  /**
   * The exact authored billed volume at SUBMIT time (count for image, `duration_seconds` for audio/video) —
   * frozen here by [ADR-0074](../../docs/decisions/0074-durable-conservative-budget-commitments.md) §3.
   *
   * Resume used to recompute this from the workflow definition, so editing the node between processes silently
   * changed the basis of a job the provider had already accepted. Optional because rows written before §3 do not
   * carry it; absent means LEGACY, and a resumed legacy job is handled fail-closed rather than re-derived.
   */
  // NOT `positiveInt`: this is a VOLUME, not micro-cents. `duration_seconds` is `z.number().positive()` —
  // fractional by contract — and `units = duration × count`, so a 12.5-second video job would fail validation at
  // the bus, the `media_job:submitted` row would never be written, and a job the provider had already ACCEPTED
  // AND BILLED would be unpollable and unresumable. Rounding at the freeze site is equally wrong: `units` also
  // drives the one terminal cost addend, so rounding would move the realized charge away from what was priced.
  units: z.number().positive().optional(),
  /**
   * The priced amount actually reserved for this job's admission at submit time — the number a resume restores
   * WITHOUT a pricing lookup (ADR-0074 §3).
   *
   * `nonNegativeInt`, not `positiveInt`: `0` is meaningful and distinct from absent. It says the submission was
   * priced and reserved nothing — an unpriced model under a non-strict cap takes the documented allow-degrade
   * path and holds no admission. Absent says the row predates §3 and the basis is simply unknown.
   *
   * A user-price or catalog change after submission cannot move an already accepted commitment, and cannot
   * rewrite the job's historical cost.
   */
  acceptedCostMicrocents: nonNegativeInt.optional(),
});
export type MediaJobSubmittedEvent = z.infer<typeof MediaJobSubmittedEventSchema>;

/**
 * A vertex the run loop skip-propagated (a `condition` routed away from it, or every in-edge is dead
 * because an upstream was skipped/failed). Emitted so the event log is a **complete, replayable** record
 * — checkpoint/resume (1.R) reconstructs a skipped vertex from this event, and a surface can render the
 * dimmed path instead of seeing the node silently vanish.
 */
export const NodeSkippedEventSchema = z.object({
  type: z.literal('node:skipped'),
  ...runBase,
  nodeId: nonEmptyString,
  reason: NodeSkippedReasonSchema,
});

export const HumanGatePausedEventSchema = z.object({
  type: z.literal('human_gate:paused'),
  ...runBase,
  nodeId: nonEmptyString,
  gateId: nonEmptyString,
  gateType: GateTypeSchema,
  message: z.string(),
  assignee: z.string().optional(),
  timeoutMs: nonNegativeInt.optional(),
  // The on-timeout policy (present only with timeoutMs). Carried on the event so a surface can show how a
  // gate auto-resolves AND so a Phase-2 crash-resume can re-arm the timer from the persisted log (the
  // engine derives no separate gate record — execution-model.md). Absent ⇒ no timeout configured.
  timeoutAction: TimeoutActionSchema.optional(),
  expiresAt: z.string().datetime({ offset: true }).optional(),
  allowanceQuote: AllowanceQuoteResultSchema.optional(),
});
export type HumanGatePausedEvent = z.infer<typeof HumanGatePausedEventSchema>;

export const HumanGateResumedEventSchema = z.object({
  type: z.literal('human_gate:resumed'),
  ...runBase,
  nodeId: nonEmptyString,
  decision: GateDecisionValueSchema,
  decidedBy: nonEmptyString, // user id, or 'timeout' when a gate auto-resolves on timeout
  payload: z.unknown().optional(),
  allowanceQuote: AllowanceQuoteResultSchema.optional(),
  gateId: nonEmptyString.optional(),
  approvedAmountMicrocents: BudgetMicrocentsSchema.optional(),
});
export type HumanGateResumedEvent = z.infer<typeof HumanGateResumedEventSchema>;

/** Either human-gate event (convenience union). */
export type HumanGateEvent = HumanGatePausedEvent | HumanGateResumedEvent;

export const RunCompletedEventSchema = z.object({
  type: z.literal('run:completed'),
  ...lifecycleBase,
  outputs: preservingUnknownRecord,
  totalTokensUsed: z.object({ input: nonNegativeInt, output: nonNegativeInt }),
  totalCostMicrocents: nonNegativeInt, // integer micro-cents closing total for the run
  durationMs: nonNegativeInt,
});

export const RunFailedEventSchema = z.object({
  type: z.literal('run:failed'),
  ...lifecycleBase,
  error: z.object({ ...eventErrorFields, nodeId: nonEmptyString.optional() }), // nodeId = root-cause node
  partialOutputs: preservingUnknownRecord,
  // The run-wide cost running total at failure (integer micro-cents). The root-cause node's node:failed snapshots
  // the cumulative as of THAT node, but a SIBLING node's paid media job abandoned by the failure is still billed
  // provider-side and its lone estimate addend is folded only just BEFORE this terminal (ADR-0045 §5) — after that
  // node:failed was already emitted. Snapshotting the cumulative here makes that fail-cost durable (2.S/D-GC);
  // cost:updated, its only other carrier, is streamed, never persisted. Optional for backward-compat; the engine
  // always populates it. Mirrors run:cancelled.cumulativeCostMicrocents and run:completed.totalCostMicrocents.
  cumulativeCostMicrocents: nonNegativeInt.optional(),
});

export const RunCancelledEventSchema = z.object({
  type: z.literal('run:cancelled'),
  ...lifecycleBase,
  // The run-wide cost running total at cancellation (integer micro-cents). A PAID media job still pending at
  // the cancel was billed provider-side (its lone estimate addend is emitted just BEFORE this terminal,
  // ADR-0045 §5), so snapshotting the cumulative here makes that fail-cost durable (2.S/D-GC) — cost:updated,
  // its only other carrier, is streamed, never persisted. Optional for backward-compat; the engine always
  // populates it. The run-completed counterpart is run:completed.totalCostMicrocents.
  cumulativeCostMicrocents: nonNegativeInt.optional(),
});

export const RunPausedEventSchema = z.object({
  type: z.literal('run:paused'),
  ...lifecycleBase,
  // The multi-gate aggregate — gates pending while the run parks (parallel branches each gate). `0`/empty
  // when the run parks ONLY on an async media job (1.AG Section D); the engine emits `run:paused` only while
  // genuinely parked (a gate OR a media job OR BOTH — AG-A-FC-3), so ≥1 reason holds by construction.
  pendingGateCount: z.number().int().min(0),
  gateIds: z.array(nonEmptyString),
  // The async media-job park (1.AG Section D, [ADR-0045](../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §2):
  // node ids parked on an engine-owned `pollMediaJob` loop, reusing the gate-suspend machinery.
  pendingMediaJobNodeIds: z.array(nonEmptyString).min(1).optional(),
  // A bound child has parked on work that cannot proceed in this process.
  pendingChildRunIds: z
    .array(z.string().uuid())
    .min(1)
    .max(500)
    .refine((ids) => new Set(ids).size === ids.length)
    .optional(),
});

export const RunTimeoutEventSchema = z.object({
  type: z.literal('run:timeout'),
  ...lifecycleBase,
  elapsedMs: nonNegativeInt,
  timeoutMs: nonNegativeInt,
});

export const BudgetWarningEventSchema = z.object({
  type: z.literal('budget:warning'),
  ...runBase,
  spentMicrocents: nonNegativeInt,
  limitMicrocents: nonNegativeInt,
  thresholdPct: z.number().int().min(0).max(100), // a whole-percent figure (e.g. 90), clamped to [0, 100]
});

export const BudgetAuthorizationEventSchema = z.object({
  type: z.literal('budget:authorization'),
  ...runBase,
  nodeId: nonEmptyString,
  gateId: nonEmptyString,
  authorization: BudgetAuthorizationStateSchema,
});
export type BudgetAuthorizationEvent = z.infer<typeof BudgetAuthorizationEventSchema>;

export const BudgetPausedEventSchema = z.object({
  type: z.literal('budget:paused'),
  ...runBase,
  nodeId: nonEmptyString, // the agent node whose next LLM call would exceed the cap
  spentMicrocents: nonNegativeInt,
  limitMicrocents: nonNegativeInt,
  gateId: nonEmptyString, // stable id of the budget gate; required by engine.resume(runId, gateId, decision)
  allowanceQuote: AllowanceQuoteResultSchema.optional(),
});

/**
 * A **conservative budget commitment** made durable ([ADR-0074](../../../docs/decisions/0074-durable-conservative-budget-commitments.md) §2).
 *
 * Emitted when a provider may already have accepted or billed a call but the response supplies no trustworthy
 * usage — a clean EOF with no terminal usage, a partial-stream failure, a cost-tracker failure. The reservation
 * is retained at its bounded estimate instead of being released, because releasing it would reopen a strict cap
 * against money that may already be owed. Persisting it is what makes that survive a crash or a resume: keeping
 * the amount only in memory means the cap reopens the moment the process dies.
 *
 * **This is an estimate, never realized spend, and the split is the whole point of the ADR.** It is deliberately
 * a new `type` rather than a field on `cost:updated`, because folding it into actual-cost reporting would present
 * an upper bound as an invoice — ADR-0074's first rejected alternative. `cost:updated`, the per-model actual-cost
 * attribution, `runs.total_cost_microcents` and `agent_sessions.total_cost_microcents` all stay realized-only
 * ([ADR-0070](../../../docs/decisions/0070-durable-per-model-session-cost-attribution.md)'s
 * `SUM(session_costs) == total_cost_microcents` invariant is therefore untouched). A surface renders this amount
 * as *estimated, possibly billed*.
 *
 * **Dual-envelope** (`runId` on a run, `sessionId` on a session): the governor is shared by workflows and
 * resumable chat, and a safety guarantee that vanished after `chat-resume` would not be a first-class cost cap.
 */
export const BudgetEstimateCommittedEventSchema = z.object({
  type: z.literal('budget:estimate_committed'),
  ...dualBase,
  /** The inline run forwards this amount to the session whose route receipt already owns durability. */
  routeLedgerOwnsCommitment: z.literal(true).optional(),
  /**
   * The agent node that owned the attempt. On a SESSION turn this is the agent ref — the same thing
   * `cost:updated` carries there — so realized and conservative money are attributable the same way on both
   * surfaces. Optional so a future emitter with no owning node stays legal.
   */
  nodeId: nonEmptyString.optional(),
  /**
   * 1-based WITHIN-CHAIN (`FallbackChain`) attempt — matches `cost:updated`. Without it, two commitments from
   * the SAME callback and the same failover chain are byte-identical apart from the cumulative, and on the
   * session path (no `nodeId`, no `node:retrying` boundary to partition on) the attempt identity is simply
   * unrecoverable. Realized money from a failover attempt is attributable; conservative money must be too.
   */
  attemptNumber: positiveInt.optional(),
  /** The canonical model id the uncertain attempt ran on — the per-model conservative attribution key (§4). */
  model: nonEmptyString,
  /**
   * THIS commitment's bounded amount: the reservation that was retained rather than released. **This is the
   * field checkpoint reconstruction adds up** — see {@link cumulativeConservativeMicrocents}.
   *
   * `positiveInt`, not `nonNegativeInt`: a zero commitment is meaningless and unreachable by construction
   * (`BudgetGovernor`'s `#admit` refuses `estimateMicrocents <= 0`, so every admission holds at least 1). The
   * bound has to be right on the first version — loosening later is additive, but TIGHTENING later would turn
   * every historical zero row into a known type with an invalid body, which {@link parseStoredRunEvent} is
   * required to THROW on. That is a one-way door.
   */
  estimateMicrocents: positiveInt,
  /**
   * The owner-local running total of conservative commitments after this one — a producer-side snapshot for
   * DISPLAY and cross-checking. **Not the restore source.**
   *
   * Reconstruction sums `estimateMicrocents` (less any release) instead, because a last-wins read of this
   * snapshot is order-dependent and the engine explicitly refuses to guarantee the order it would need:
   * `#emitDurable` awaits the media de-inline BEFORE `#bus.next` assigns the `sequenceNumber`, and its own
   * comment says "concurrent events have no canonical order". Under a `fan_out`, two branches committing 100
   * and 150 can land with the LOWER seq carrying the HIGHER cumulative; restoring from the last one then hands
   * already-owed money back to the cap as headroom — the exact bypass ADR-0074 exists to close.
   *
   * `Math.max` over the snapshots (the trick `node:completed.cumulativeCostMicrocents` uses) is genuinely
   * order-independent and would be correct today — each snapshot is read right after its own increment, so the
   * largest is the true total. It is not chosen because it stops being correct the moment §1's deliberate release
   * DECREASES the total. A sum of signed deltas is correct in both worlds. (`cost:updated` gets away with
   * last-wins only because it is streamed, never persisted — `checkpoint.ts` says so — so it is not the
   * precedent for a durable event.)
   */
  cumulativeConservativeMicrocents: nonNegativeInt,
});
export type BudgetEstimateCommittedEvent = z.infer<typeof BudgetEstimateCommittedEventSchema>;

/**
 * One SETTLED provider attempt's REALIZED charge, made durable
 * ([ADR-0076](../../../docs/decisions/0076-durable-per-attempt-realized-cost-ledger.md)).
 *
 * The realized twin of {@link BudgetEstimateCommittedEventSchema}, and the pairing is the point:
 * `budget:estimate_committed` records money that MIGHT have been billed, this records money that WAS. Both are
 * emitted from the SAME synchronous `onAttempt` callback a few lines apart (`agent-turn.ts`), which is why
 * [ADR-0077](../../../docs/decisions/0077-realized-cost-ledger-uses-the-conservative-commitment-barrier.md)
 * gives them the same barrier mechanism rather than two.
 *
 * **Why it exists at all.** `cost:updated` is the only other carrier of a realized per-attempt charge, and it
 * is streamed, never persisted. The durable record is otherwise reconstructed from a LATER boundary —
 * `node:completed.cumulativeCostMicrocents`. An agent turn is a loop, so a node can make many paid calls
 * before it completes, and a crash mid-loop discarded every one of them. Worse than forgetting: the resumed
 * run SPENT IT AGAIN, because the cap it re-evaluated against was understated by exactly the amount already
 * charged.
 *
 * **RUN PATH ONLY — `...runBase`, deliberately not `...dualBase`.** `cost:updated` is dual-envelope, so the
 * absence of a session arm is a choice, not an oversight: the session path ALREADY has this ledger.
 * `persister.ts` attaches `recordSessionCost` directly to the required money port, carrying the PER-ATTEMPT increment (not a
 * cumulative snapshot) into `session_costs`, and since `#W15-4` that write is latched so a failure gates
 * further egress. This event closes the RUN path's equivalent gap.
 *
 * **Scope, so the omission is not read as a gap.** This covers the provider attempts of an AGENT TURN. A media
 * job's realized cost (ADR-0045 §5) does NOT emit one and does not need to: it is already durable through the
 * `node:completed` / `node:failed` / `run:*` cumulative snapshots `#W15-6` added for exactly that reason. And
 * no cost event of any kind makes a TOOL EFFECT idempotent — that is the durable effect journal, a different
 * decision about a different failure (ADR-0076 scopes it out by name).
 */
export const CostAttemptSettledEventSchema = z.object({
  type: z.literal('cost:attempt_settled'),
  invocation: UsageInvocationSchema.optional(),
  ...runBase,
  /** The agent node that owned the attempt. Required — on the run path every attempt has an owning vertex. */
  nodeId: nonEmptyString,
  /** The canonical model id this attempt actually ran on — the per-model attribution key. */
  model: nonEmptyString,
  /**
   * 1-based WITHIN-CHAIN (`FallbackChain`) attempt, matching `cost:updated` — it resets to 1 on each node-retry
   * re-dispatch, and does NOT join `node:*.attemptNumber` (the node-retry dispatch index). To attribute a
   * charge to a node-retry attempt, partition the `sequenceNumber`-ordered stream at the
   * `node:started` / `node:retrying` boundaries.
   *
   * **REQUIRED here, unlike on `cost:updated` and `budget:estimate_committed`, and the divergence is
   * deliberate.** Those two carry it optionally because they predate this event and their historical rows may
   * lack it. This type is new, so it has no historical rows — and a per-ATTEMPT ledger whose row cannot say
   * which attempt it belongs to is not a ledger. The emitter always has it (`onAttempt`'s `nonSkippedAttempts`).
   * Requiring it now is free; requiring it LATER would be the one-way door {@link parseStoredRunEvent}
   * describes — every historical row without it becomes a known type with an invalid body, which must throw.
   */
  attemptNumber: positiveInt,
  inputTokens: nonNegativeInt,
  outputTokens: nonNegativeInt,
  // A late settlement may have no corresponding live cost update.
  cacheReadTokens: nonNegativeInt.max(Number.MAX_SAFE_INTEGER).optional(),
  cacheWriteTokens: nonNegativeInt.max(Number.MAX_SAFE_INTEGER).optional(),
  /**
   * THIS attempt's realized charge — the exact per-attempt record, and what the derived `run_costs` row and
   * any "why did this run cost that" answer are built from. **It is NOT the restore path**: reconstruction
   * maxes {@link cumulativeCostMicrocents} instead, and that field's doc explains why summing this one both
   * double-counts and under-counts depending on which route you take.
   *
   * `nonNegativeInt`, NOT the `positiveInt` its estimate twin uses, and the asymmetry is real rather than an
   * oversight. A conservative commitment of zero is unreachable by construction (`BudgetGovernor#admit`
   * refuses `estimateMicrocents <= 0`). A realized charge of zero is routinely reachable: an UNPRICED model
   * (the chain swallows the cost tracker's `UnknownModelError`) and a genuinely FREE one both settle here at
   * zero with real tokens. {@link priced} is what separates those two — which is precisely why it is required.
   */
  costMicrocents: nonNegativeInt,
  /**
   * The run-wide realized running total after this attempt — an ABSOLUTE total, read immediately after this
   * attempt was folded into the counter, and **this is the field reconstruction restores from**, via
   * `Math.max` against every other absolute total in the log (the node-boundary snapshots and
   * `budget:paused.spentMicrocents`).
   *
   * `Math.max`, never LAST-WINS: under a `fan_out` concurrent events have no canonical `seq` order, so the
   * lower `seq` can carry the higher total and a last-wins read would hand already-spent money back to the cap
   * as headroom. Maxing over absolutes is order-independent because realized spend is monotonic — which is
   * exactly the property `budget:estimate_committed` lacks, and the whole reason its fold sums signed deltas
   * instead.
   *
   * **Do not restore by summing {@link costMicrocents}.** Into this same total it double-counts, because a
   * node terminal's snapshot already contains the attempts it covers. Into a separate accumulator maxed
   * against the snapshots it UNDER-counts, which is the subtler failure: the two sources cover different
   * money — a media node writes a snapshot and emits no attempt row at all — so every attempt after the last
   * node boundary disappears whenever earlier media spend is the larger figure, which is precisely the
   * crash-mid-agent-loop case this event exists for. `costMicrocents` remains the exact per-attempt record for
   * accounting and for the derived `run_costs` row; it is not the restore path.
   *
   * (`cost:updated` carries the same figure but is streamed and never persisted, so it is not a restore source
   * at all.)
   */
  cumulativeCostMicrocents: nonNegativeInt,
  /**
   * Whether this egress could be PRICED (ADR-0070 §6). **REQUIRED here, unlike on `cost:updated`.**
   *
   * On `cost:updated` the flag is additive-and-optional because it was added to an event that already had
   * historical rows. This type has none. And without it `costMicrocents: 0` with real tokens is ambiguous
   * between "we could not price this" and "this model is genuinely free" — an ambiguity a LEDGER must not
   * carry, since the whole reason to write the row is to answer "what did this run cost, and do we know".
   */
  priced: z.boolean(),
});
export type CostAttemptSettledEvent = z.infer<typeof CostAttemptSettledEventSchema>;

/** ADR-0104 required accounting boundaries; strict records reject accidental payload additions. */
export const CostCoverageStartedEventSchema = UsageCoverageStartedPayloadSchema.extend({
  type: z.literal('cost:coverage_started'),
  ...runBase,
}).strict();
const CostUsagePendingEventObjectSchema = UsagePendingPayloadSchema.extend({
  type: z.literal('cost:usage_pending'),
  titlePurpose: ChatTitlePurposeSchema.optional(),
  mediaSubmission: z.literal(true).optional(),
  ...dualBase,
  nodeId: nonEmptyString,
}).strict();
const CostUsageDispositionEventObjectSchema = UsageDispositionPayloadSchema.innerType()
  .extend({
    type: z.literal('cost:usage_disposition'),
    titlePurpose: ChatTitlePurposeSchema.optional(),
    ...dualBase,
    nodeId: nonEmptyString,
  })
  .strict();
function refineCostOrigin(
  event:
    | z.infer<typeof CostUpdatedEventObjectSchema>
    | z.infer<typeof CostUsagePendingEventObjectSchema>
    | z.infer<typeof CostUsageDispositionEventObjectSchema>,
  ctx: z.RefinementCtx,
) {
  if (
    event.type === 'cost:updated' &&
    event.childRunId !== undefined &&
    (!event.delegated ||
      !event.invocation ||
      !event.sessionId ||
      event.runId !== undefined ||
      event.sessionId === event.childRunId ||
      event.titlePurpose !== undefined)
  )
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['childRunId'],
      message: 'A child charge requires a delegated root chat invocation.',
    });
  if (
    event.titlePurpose !== undefined &&
    (!event.sessionId ||
      event.runId !== undefined ||
      !event.invocation ||
      (event.type === 'cost:usage_pending' && event.mediaSubmission) ||
      (event.type === 'cost:updated' && event.delegated))
  )
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['titlePurpose'],
      message: 'A title requires its own root chat invocation.',
    });
}
export const CostUsageDispositionEventSchema = CostUsageDispositionEventObjectSchema.superRefine(
  (event, ctx) => {
    refineUsageDispositionReceipt(event, ctx);
    refineCostOrigin(event, ctx);
  },
);
export type CostCoverageStartedEvent = z.infer<typeof CostCoverageStartedEventSchema>;
export const CostUsagePendingEventSchema =
  CostUsagePendingEventObjectSchema.superRefine(refineCostOrigin);
export type CostUsagePendingEvent = z.infer<typeof CostUsagePendingEventSchema>;
export type CostUsageDispositionEvent = z.infer<typeof CostUsageDispositionEventSchema>;

/** The run-event variants, discriminated on `type` (exposed via `RunEventSchema.innerType()`). */
const RunEventUnionSchema = z.discriminatedUnion('type', [
  RunStartedEventSchema,
  RunAdmissionContractEventSchema,
  RunDispatchBlockedEventSchema,
  RunDispatchReleasedEventSchema,
  NodeStartedEventSchema,
  AgentTokenEventSchema,
  AgentReasoningEventSchema,
  AgentToolCallEventSchema,
  AgentToolResultEventObjectSchema,
  AgentApprovalRequestedEventSchema,
  AgentFilePatchProposedEventSchema,
  CostUpdatedEventObjectSchema,
  NodeCompletedEventSchema,
  NodeFailedEventSchema,
  NodeSkippedEventSchema,
  NodeRetryingEventSchema,
  MediaJobSubmittedEventSchema,
  HumanGatePausedEventSchema,
  HumanGateResumedEventSchema,
  RunCompletedEventSchema,
  RunFailedEventSchema,
  RunCancelledEventSchema,
  RunPausedEventSchema,
  RunTimeoutEventSchema,
  BudgetWarningEventSchema,
  BudgetPausedEventSchema,
  BudgetAuthorizationEventSchema,
  BudgetEstimateCommittedEventSchema,
  CostAttemptSettledEventSchema,
  CostCoverageStartedEventSchema,
  CostUsagePendingEventObjectSchema,
  CostUsageDispositionEventObjectSchema,
]);

/** The pre-refinement union value — the input every cross-field refinement helper below receives. */
type RunEventUnion = z.infer<typeof RunEventUnionSchema>;

/**
 * The **exactly one of `runId` / `sessionId`** correlation-key invariant (sse-event-schema.md §"Correlation
 * key"). Run-only / session-only events satisfy it by construction — a stray opposite key is stripped by their
 * `z.object` before this refine runs (the deliberate non-strict, forward-compatible posture). The `dualBase`
 * events (every `...dualBase` member — see its definition above) declare both keys as optional, so
 * this is where neither/both is rejected.
 */
function refineCorrelationKey(
  event: { readonly runId?: string | undefined; readonly sessionId?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  const hasRunId = 'runId' in event && event.runId !== undefined;
  const hasSessionId = 'sessionId' in event && event.sessionId !== undefined;
  if (hasRunId === hasSessionId) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'exactly one of runId / sessionId must be present',
      path: [hasRunId ? 'sessionId' : 'runId'],
    });
  }
}

/**
 * A conservative commitment's cumulative total must already INCLUDE it (ADR-0074 §2).
 *
 * It holds by construction — the producer reads the counter after adding this commitment to it — and that is
 * precisely why it is worth pinning: the single most likely bug at the emit site is reading the counter BEFORE
 * the `+=`. That mistake emits a first commitment as `{ estimate: 500, cumulative: 0 }`, restores 0 on resume,
 * hands 500 micro-cents of already-owed money back to the cap as headroom, and nothing else anywhere complains.
 * A structural cross-field check a `discriminatedUnion` member cannot carry — the `refineRunPaused` precedent.
 */
function refineBudgetEstimateCommitted(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (
    event.type === 'budget:estimate_committed' &&
    event.cumulativeConservativeMicrocents < event.estimateMicrocents
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'cumulativeConservativeMicrocents must already include estimateMicrocents (read the counter AFTER adding this commitment)',
      path: ['cumulativeConservativeMicrocents'],
    });
  }
}

/**
 * A settled attempt's cumulative total must already INCLUDE its own charge (ADR-0076).
 *
 * The same invariant, and the same single most likely emit-site bug, as {@link refineBudgetEstimateCommitted}:
 * reading the run-wide counter BEFORE folding this attempt into it. That mistake emits
 * `{ cost: 500, cumulative: 0 }` — and since the cumulative IS the restore path here (reconstruction maxes it;
 * see the field's own doc), such a row would restore a total missing this charge and hand the cap headroom for
 * money already spent. Pinned here because nothing else anywhere would complain.
 *
 * (An earlier revision of this comment said reconstruction "sums the deltas, so the RESTORE survives it".
 * That described the design ADR-0076 originally staged and step 5 retracted — summing double-counts against a
 * node terminal's snapshot. The restore has never summed since the code landed.)
 */
function refineCostAttemptSettled(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (
    event.type === 'cost:attempt_settled' &&
    event.cumulativeCostMicrocents < event.costMicrocents
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'cumulativeCostMicrocents must already include costMicrocents (read the counter AFTER folding this attempt)',
      path: ['cumulativeCostMicrocents'],
    });
  }
}

/** A gate's on-timeout policy only has meaning when a timeout is configured. */
function refineHumanGateTimeout(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (
    event.type === 'human_gate:paused' &&
    event.timeoutAction !== undefined &&
    event.timeoutMs === undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'timeoutAction is only valid when timeoutMs is also present',
      path: ['timeoutAction'],
    });
  }
}

/**
 * The two `run:paused` structural invariants the relaxed member constraints (a media-only park has 0 gates)
 * dropped: a pause carries ≥1 reason (a gate OR a media job — 1.AG Section D), and `pendingGateCount` agrees
 * with `gateIds.length` (a consumer that reads the aggregate count must not diverge from the list it pairs
 * with). The engine never emits a malformed one; this rejects it.
 */
function refineRunPaused(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (event.type !== 'run:paused') return;
  if (
    event.gateIds.length === 0 &&
    !event.pendingChildRunIds?.length &&
    (event.pendingMediaJobNodeIds?.length ?? 0) === 0
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'run:paused must carry at least one suspension reason (a gate, child run or media job)',
      path: ['gateIds'],
    });
  }
  if (event.pendingGateCount !== event.gateIds.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'run:paused pendingGateCount must equal gateIds.length',
      path: ['pendingGateCount'],
    });
  }
}

/**
 * `deadlineAt = startedAt + media_job_deadline_ms` by construction, so deadlineAt < startedAt is a malformed
 * durable event that would invert the resume `now > deadlineAt` short-circuit. Compare via Date.parse (an
 * offset is allowed, so never lexically).
 */
function refineMediaJobDeadline(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (
    event.type === 'media_job:submitted' &&
    Date.parse(event.deadlineAt) < Date.parse(event.startedAt)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'media_job:submitted deadlineAt must be >= startedAt',
      path: ['deadlineAt'],
    });
  }
}

/**
 * A frozen media-job cost must sit on a frozen basis (#W15-7). ADR-0074 §3 freezes both `units` and
 * `acceptedCostMicrocents` at SUBMIT time, but they were independently optional, so a row could carry a frozen
 * cost with no frozen volume — and a resume would then restore the old reservation while RE-DERIVING the volume
 * from a workflow definition the user may have edited in between. That is the exact drift §3 exists to prevent,
 * reintroduced through the half-populated case.
 *
 * The invariant is NOT "both or neither". `units` alone is legitimate: the approved-bypass path (H3) freezes the
 * volume and deliberately omits the cost, because no pricing hook ran and `0` would freeze "priced at zero" for
 * a job that was never priced. The one-way implication is what holds — a cost implies a basis.
 */
function refineMediaJobFrozenBasis(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (
    event.type === 'media_job:submitted' &&
    event.acceptedCostMicrocents !== undefined &&
    event.units === undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'acceptedCostMicrocents requires units — a frozen cost with an unfrozen basis resumes against a re-derived volume (ADR-0074 §3)',
      path: ['units'],
    });
  }
}

/**
 * Bind an approval preview to its action class (ADR-0057 EA5). Two rules:
 *  1. DRIFT — a preview may carry ONLY the field its action produces (see {@link APPROVAL_PREVIEW_FIELD}); an
 *     `egress` approval must never surface a `path`, etc. (`.strict()` on the preview already bars an UNKNOWN
 *     key; this bars a KNOWN-but-wrong-for-the-action one.)
 *  2. MISSING — `fs_write` and `process` ALWAYS resolve their target before the gate (the registry's
 *     `previewFor` sets `path`/`command` from a mandatory policy target), so a BLANK preview there is a
 *     host-wiring bug — reject it. `egress` is exempt (its `host` is legitimately absent for `mcp_call` /
 *     `web_search`, a valid blank preview), and `os` carries no target field at all.
 */
function refineApprovalPreview(event: RunEventUnion, ctx: z.RefinementCtx): void {
  if (event.type !== 'agent:approval_requested') return;
  const allowed = APPROVAL_PREVIEW_FIELD[event.action];
  for (const key of ['path', 'command', 'host'] as const) {
    if (key !== allowed && event.preview[key] !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `preview.${key} is not valid for a ${event.action} approval`,
        path: ['preview', key],
      });
    }
  }
  if (
    (event.action === 'fs_write' || event.action === 'process') &&
    allowed !== undefined &&
    event.preview[allowed] === undefined
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `a ${event.action} approval requires preview.${allowed}`,
      path: ['preview', allowed],
    });
  }
}

/**
 * The full run-event schema every surface consumes: the discriminated union plus the cross-field invariants a
 * `discriminatedUnion` member cannot carry (a member-level `.refine()` would make it a ZodEffects and break the
 * union). Each concern lives in its own named helper above; this composes them so the schema stays a thin,
 * readable pipeline.
 */
export const RunEventSchema = RunEventUnionSchema.superRefine((event, ctx) => {
  refineCorrelationKey(event, ctx);
  if (event.type === 'agent:tool_result') refineOfflineExit(event, ctx);
  if (event.type === 'cost:updated' || 'titlePurpose' in event) refineCostOrigin(event, ctx);
  if (
    'parentRunId' in event &&
    event.parentRunId !== undefined &&
    event.parentRunId === event.runId
  )
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['parentRunId'],
      message: 'A run cannot be its own parent.',
    });
  refineHumanGateTimeout(event, ctx);
  refineRunPaused(event, ctx);
  refineMediaJobDeadline(event, ctx);
  refineMediaJobFrozenBasis(event, ctx);
  refineApprovalPreview(event, ctx);
  refineBudgetEstimateCommitted(event, ctx);
  refineCostAttemptSettled(event, ctx);
  if (event.type === 'cost:usage_disposition') refineUsageDispositionReceipt(event, ctx);
});
export type RunEvent = z.infer<typeof RunEventSchema>;

// --- Session events (sse-event-schema.md §"Session event namespace") --------------------------

export const SessionStartedEventSchema = z.object({
  type: z.literal('session:started'),
  ...sessionBase,
  agentRef: nonEmptyString,
  model: nonEmptyString,
  context: SessionContextSchema,
});

const contextCount = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const contextSourceCounts = z
  .object({
    sources: contextCount,
    tokens: contextCount,
    truncated: contextCount,
    skipped: contextCount,
    autoAccepted: contextCount,
    consent: z.enum(['none', 'ledger', 'trust_flag', 'declined']),
  })
  .strip();

export const SessionContextLoadedEventSchema = z
  .object({
    type: z.literal('session:context_loaded'),
    ...sessionBase,
    instructions: contextSourceCounts,
    rules: contextSourceCounts,
    skills: z
      .object({ catalog: contextCount, tokens: contextCount, omitted: contextCount })
      .strip(),
    notes: z
      .object({
        global: contextCount,
        project: contextCount,
        tokens: contextCount,
        inbox: contextCount,
      })
      .strip(),
    environment: z.object({ tokens: contextCount }).strip(),
    totalTokens: contextCount,
  })
  .strip();

export const SessionTurnStartedEventSchema = z.object({
  type: z.literal('session:turn_started'),
  ...sessionBase,
});

export const SessionTurnCompletedEventSchema = z.object({
  type: z.literal('session:turn_completed'),
  ...sessionBase,
  // The session superset of `StopReason` — the five LLM values plus `aborted` (the EA7 mid-turn abort: the
  // turn ends but the session stays alive, ADR-0057). `aborted` carries NO `error` (it is user-initiated,
  // not a failure); a failed turn uses `stopReason: 'error'` + the `error` field.
  stopReason: SessionStopReasonSchema,
  // ADR-0211: a composer stop still pauses automatic follow-ups if a send may have run.
  deliveryUncertain: z.literal(true).optional(),
  tokensUsed: TokensUsedSchema,
  toolHistory: SessionToolHistorySchema.optional(),
  // Live only. The limit and the outcome of a file operation are independent (ADR-0222).
  toolStop: z
    .object({
      limit: z.enum(['corrections_disabled', 'correction_limit', 'stopped_commands']).optional(),
      refusal: z.enum(['missing_parent', 'declined', 'mode', 'protected']).optional(),
      written: z.literal(true).optional(),
      uncertain: z.literal(true).optional(),
    })
    .strict()
    .refine((facts) => Object.values(facts).some((value) => value !== undefined))
    .optional(),
  // ADR-0119: present exactly when the engine RETAINED this aborted/failed/denied/turn_limit turn in the session. The
  // persister writes the interruption row iff this is set, so the engine and the store never re-derive the rule.
  interruption: SessionInterruptionSchema.optional(),
  // A failed turn (provider error, rate limit, cancellation) still completes — with an error.
  error: z.object(eventErrorFields).optional(),
});

export const SessionCancelledEventSchema = z.object({
  type: z.literal('session:cancelled'),
  ...sessionBase,
});

export const SessionExportedEventSchema = z.object({
  type: z.literal('session:exported'),
  ...sessionBase,
  workflowPath: nonEmptyString,
});

/** ADR-0155: the outcome counts of a user-started revert that changed the filesystem. */
export const SessionUndoAppliedEventSchema = z
  .object({
    type: z.literal('session:undo_applied'),
    ...sessionBase,
    turn: positiveInt,
    files: positiveInt,
    restored: nonNegativeInt,
    deleted: nonNegativeInt,
    skipped: nonNegativeInt,
  })
  .strip();

/** One compaction lifecycle across idle, pre-send and one-shot overflow recovery (ADR-0096/0099). */
export const SessionCompactionReasonSchema = z.enum([
  'manual',
  'auto-threshold',
  'pre-send',
  'overflow-recovery',
]);
export type SessionCompactionReason = z.infer<typeof SessionCompactionReasonSchema>;

/** Opens only after the first summariser admission; each opened moment has exactly one terminal. */
export const SessionCompactingEventSchema = z.object({
  type: z.literal('session:compacting'),
  ...sessionBase,
  reason: SessionCompactionReasonSchema,
  /** Manual unknown-window operation; the surface discloses best-effort fit before egress. */
  windowUnknown: z.boolean().optional(),
});

/**
 * Context compaction applied ([ADR-0062](../../decisions/0062-context-compaction-and-cli-history-commands.md)) —
 * the engine summarised the earlier working context into `summary` and now carries it as UNTRUSTED content
 * in the first user-role turn ([ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md),
 * superseding ADR-0062 §1 — it used to be concatenated into the system prompt, which is the defect that ADR
 * removes). `summary` is a plain string here because the event crosses to the HOST, which persists it and
 * renders it; it is re-marked untrusted at the reconstruction boundary on the way back in, and the marker
 * row's `role: 'system'` is a storage encoding, never model-facing system authority. The host writes the
 * append-only boundary marker row on this event. `keptMessageCount` is how many
 * trailing in-memory messages the engine RETAINED verbatim (the host maps it to the durable
 * `droppedThroughSequence`). `tokensUsed` is the summarization call's REAL usage — accounted to the session
 * budget (ADR-0028); it is NOT a user turn and does not count against `max_turns`.
 */
export const SessionCompactedEventSchema = z.object({
  type: z.literal('session:compacted'),
  summaryUsageCoverage: UsageCoverageSchema.optional(),
  ...sessionBase,
  reason: SessionCompactionReasonSchema,
  summary: nonEmptyString,
  keptMessageCount: nonNegativeInt,
  /** Whole completed turns retained; optional only for pre-W7 event compatibility. */
  keptTurnCount: nonNegativeInt.optional(),
  tokensBefore: nonNegativeInt,
  tokensAfter: nonNegativeInt,
  tokensUsed: TokensUsedSchema,
});

/** Failed opened compaction; history and summary are unchanged, admitted spend remains accounted. */
export const SessionCompactionFailedEventSchema = z.object({
  type: z.literal('session:compaction_failed'),
  ...sessionBase,
  // An idle summary has no following turn terminal to hold automatic work (ADR-0211).
  deliveryUncertain: z.literal(true).optional(),
  reason: SessionCompactionReasonSchema,
  error: z.object(eventErrorFields),
});

/** First-pass idle budget refusal opens no moment and never changes a successful user terminal. */
export const SessionCompactionBudgetRefusedEventSchema = z.object({
  type: z.literal('session:compaction_budget_refused'),
  ...sessionBase,
  reason: z.literal('auto-threshold'),
  error: z.object({ ...eventErrorFields, code: z.literal('budget_exceeded') }),
});

/**
 * Deterministic history trim applied ([ADR-0062](../../decisions/0062-context-compaction-and-cli-history-commands.md)) —
 * the engine dropped older messages with NO LLM call (revives `[chat].max_messages`); the host writes a
 * summary-less boundary marker. `keptMessageCount` (the host maps it to the durable boundary) +
 * `droppedMessageCount` are the deterministic counts. No `tokensUsed` — a trim spends nothing.
 */
export const SessionTrimmedEventSchema = z.object({
  type: z.literal('session:trimmed'),
  ...sessionBase,
  // `manual` = the `/trim` command (the surface notices its own result); `auto-fallback` = the deterministic
  // trim the engine degrades to when an auto-compaction summariser FAILS — the view surfaces this one so the
  // fallback is never silent (ADR-0062 §5). Symmetric with `session:compacted.reason`.
  reason: z.enum(['manual', 'auto-fallback']),
  keptMessageCount: nonNegativeInt,
  /** Whole completed turns retained; optional only for pre-W7 event compatibility. */
  keptTurnCount: nonNegativeInt.optional(),
  droppedMessageCount: nonNegativeInt,
});

/**
 * The `session:*` lifecycle events. Within a turn a session also reuses the dual-envelope events
 * above (`agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` / `cost:updated`) plus,
 * on the chat approval path, `agent:approval_requested` (ADR-0057) — all carried with `sessionId` — so the
 * complete session stream is this union plus those. Adding an arm is additive; a consumer with a `default` arm
 * ignores an unknown event forward-compatibly (there is no `assertNever` over this union — a new arm is a
 * silent no-op for existing consumers until each opts in, ADR-0062).
 */
export const SessionEventSchema = z.discriminatedUnion('type', [
  SessionStartedEventSchema,
  SessionContextLoadedEventSchema,
  SessionTurnStartedEventSchema,
  SessionTurnCompletedEventSchema,
  SessionCancelledEventSchema,
  SessionExportedEventSchema,
  SessionUndoAppliedEventSchema,
  SessionCompactingEventSchema,
  SessionCompactedEventSchema,
  SessionCompactionFailedEventSchema,
  SessionCompactionBudgetRefusedEventSchema,
  SessionTrimmedEventSchema,
]);
export type SessionEvent = z.infer<typeof SessionEventSchema>;

/**
 * ADR-0119's cross-field rule for `session:turn_completed`, which a `discriminatedUnion` member cannot carry as a
 * refinement (it would make the member a ZodEffects and break the union — the `RunEventSchema` precedent): a retained
 * turn's `interruption` must agree with the event it rides on. `aborted` is the user-initiated abort (`stopReason:
 * 'aborted'`, no error); every other reason is an error turn whose `error.code` is the one the reason names (`failed`
 * carries its own code; `denied` is `tool_denied`; `turn_limit` is `turn_limit`). An event without `interruption` is
 * always consistent. The persister writes the interruption row iff the event carries one, so it checks this first and
 * fails closed on a disagreement instead of persisting a row the event contradicts.
 */
export function interruptionMatchesTurnCompleted(event: {
  readonly stopReason: z.infer<typeof SessionStopReasonSchema>;
  readonly error?: { readonly code: z.infer<typeof ErrorCodeSchema> } | undefined;
  readonly interruption?: SessionInterruption | undefined;
}): boolean {
  const interruption = event.interruption;
  if (interruption === undefined) return true;
  switch (interruption.reason) {
    case 'aborted':
      return event.stopReason === 'aborted' && event.error === undefined;
    case 'failed':
      return (
        event.stopReason === 'error' &&
        interruption.code !== undefined &&
        event.error?.code === interruption.code
      );
    case 'denied':
      return event.stopReason === 'error' && event.error?.code === 'tool_denied';
    case 'turn_limit':
      return event.stopReason === 'error' && event.error?.code === 'turn_limit';
  }
}
export type SessionCompactingEvent = z.infer<typeof SessionCompactingEventSchema>;
export type SessionCompactedEvent = z.infer<typeof SessionCompactedEventSchema>;
export type SessionCompactionFailedEvent = z.infer<typeof SessionCompactionFailedEventSchema>;
export type SessionCompactionBudgetRefusedEvent = z.infer<
  typeof SessionCompactionBudgetRefusedEventSchema
>;
export type SessionTrimmedEvent = z.infer<typeof SessionTrimmedEventSchema>;

/**
 * The combined event the shared `RunEventBus` carries — the `run:*`/`node:*` family **and** the
 * `session:*` family on **one** bus (ADR-0036 "one bus, two namespaces"). A `z.union` (not a flat
 * discriminated union) so each family keeps its own refinements — notably `RunEventSchema`'s correlation-key
 * cross-check and its `dualBase` members (the reused `agent:*`/`cost:updated` events plus
 * `agent:approval_requested` and `budget:estimate_committed`, which carry `sessionId` when session-emitted and
 * `runId` on a run); a
 * `session:*` lifecycle event matches the `SessionEventSchema` arm. This is the single validation gate the
 * bus parses against; the per-correlation-key `sequenceNumber` is assigned there.
 */
export const RunOrSessionEventSchema = z.union([RunEventSchema, SessionEventSchema]);
export type RunOrSessionEvent = RunEvent | SessionEvent;

// Per-variant inferred types, for consumers that handle a specific event. NOTE: this block is the
// rest of the per-variant exports — a few (CostUpdatedEvent, the HumanGate* events, SessionContext)
// are exported inline next to their schemas above; this trailing block is NOT the exhaustive set.
export type RunStartedEvent = z.infer<typeof RunStartedEventSchema>;
export type RunAdmissionContractEvent = z.infer<typeof RunAdmissionContractEventSchema>;
export type NodeStartedEvent = z.infer<typeof NodeStartedEventSchema>;
export type AgentTokenEvent = z.infer<typeof AgentTokenEventSchema>;
export type AgentToolCallEvent = z.infer<typeof AgentToolCallEventSchema>;
export type AgentToolResultEvent = z.infer<typeof AgentToolResultEventSchema>;
export type AgentFilePatchProposedEvent = z.infer<typeof AgentFilePatchProposedEventSchema>;
export type NodeCompletedEvent = z.infer<typeof NodeCompletedEventSchema>;
export type NodeFailedEvent = z.infer<typeof NodeFailedEventSchema>;
export type NodeSkippedEvent = z.infer<typeof NodeSkippedEventSchema>;
export type NodeRetryingEvent = z.infer<typeof NodeRetryingEventSchema>;
export type RunCompletedEvent = z.infer<typeof RunCompletedEventSchema>;
export type RunFailedEvent = z.infer<typeof RunFailedEventSchema>;
export type RunCancelledEvent = z.infer<typeof RunCancelledEventSchema>;
export type RunPausedEvent = z.infer<typeof RunPausedEventSchema>;
export type RunDispatchBlockedEvent = z.infer<typeof RunDispatchBlockedEventSchema>;
export type RunDispatchReleasedEvent = z.infer<typeof RunDispatchReleasedEventSchema>;
export type RunTimeoutEvent = z.infer<typeof RunTimeoutEventSchema>;
export type BudgetWarningEvent = z.infer<typeof BudgetWarningEventSchema>;
export type BudgetPausedEvent = z.infer<typeof BudgetPausedEventSchema>;
export type SessionStartedEvent = z.infer<typeof SessionStartedEventSchema>;
export type SessionContextLoadedEvent = z.infer<typeof SessionContextLoadedEventSchema>;
export type SessionTurnStartedEvent = z.infer<typeof SessionTurnStartedEventSchema>;
export type SessionTurnCompletedEvent = z.infer<typeof SessionTurnCompletedEventSchema>;
export type SessionCancelledEvent = z.infer<typeof SessionCancelledEventSchema>;
export type SessionExportedEvent = z.infer<typeof SessionExportedEventSchema>;
export type SessionUndoAppliedEvent = z.infer<typeof SessionUndoAppliedEventSchema>;

/** The decision applied to resume a human gate (`engine.resume(runId, gateId, decision)`). */
export const GateDecisionSchema = z.object({
  approvedAmountMicrocents: BudgetMicrocentsSchema.optional(),
  decision: GateDecisionValueSchema,
  decidedBy: nonEmptyString, // user id, or 'timeout' when a gate auto-resolves on timeout
  payload: z.unknown().optional(),
  comment: z.string().optional(),
});
export type GateDecision = z.infer<typeof GateDecisionSchema>;

/**
 * The forward-compatible READ of a stored run event (ADR-0074 §5).
 *
 * `RunEventSchema` is a `z.discriminatedUnion('type', …)`, so it **throws** on a `type` it does not know —
 * and `SessionEventSchema` and the `RunOrSessionEventSchema` union over both behave the same way. That
 * contradicts this contract's own promise: [sse-event-schema.md](../../../docs/reference/contracts/sse-event-schema.md)
 * §Forward-compatibility states that adding a new event `type` — or a new optional field on an existing one — is
 * "always v1.0-legal and never a breaking change, **provided consumers ignore unknown `type`s and unknown
 * fields**". Until ADR-0074, no consumer did the first half — so one row written by a newer binary made an entire
 * run unreadable to an older one, rather than partially understood. (The second half already held: Zod object
 * schemas strip unknown keys by default, which is what lets a newer binary add a field like ADR-0074 §3's
 * `media_job:submitted.units` without breaking this reader.)
 *
 * The rule is one distinction, and it is the whole of §5:
 *
 * - an **unknown discriminator** is a newer writer ⇒ `undefined`, and the caller drops the row;
 * - a **known `type` with an unparseable body** is corruption ⇒ **throws**, because
 *   [ADR-0050](../../../docs/decisions/0050-cli-history-db-at-rest-posture.md)'s durability-first posture must
 *   never silently swallow a damaged row.
 *
 * Deliberately READ-only. Every WRITE-side parse (the bus's producer gate, `persistEvent`'s validate-on-the-way-in,
 * the engine's own construction) stays strict: a producer emitting a `type` the schema does not know is our bug,
 * not forward evolution, and tolerating it there would hide exactly the drift the gate exists to catch.
 *
 * There is no `parseStoredSessionEvent` twin because there is nothing for it to read: `run_events` is the only
 * table that stores serialized events, and a session's history persists as message rows, not as `SessionEvent`s.
 * `RunOrSessionEventSchema` is parsed in exactly one place — the bus's producer gate — which is a write. Should a
 * stored-session-event or dual-envelope read ever appear, it needs this same treatment before it ships, for the
 * same reason: the tolerant read has to precede the first new `type` on the wire, or the log becomes a one-way door.
 */
export function parseStoredRunEvent(candidate: unknown): RunEvent | undefined {
  const parsed = RunEventSchema.safeParse(candidate);
  if (parsed.success) {
    return parsed.data;
  }
  if (isUnknownDiscriminator(parsed.error, candidate)) {
    return undefined;
  }
  throw parsed.error;
}

/**
 * Whether `error` says exactly one thing: "`type` is a value I do not recognize".
 *
 * **Only the last condition is currently falsifiable, and it is the one that matters.** Zod raises the same
 * `invalid_union_discriminator` for `type: undefined` as it does for `type: 'some:future_event'` — but those are
 * opposites. No writer of ours has ever omitted `type`, so a row missing it is damaged and must throw; only a
 * non-empty string can be a newer writer's event name. That check is what separates the two.
 *
 * The first three are defensive. A `z.discriminatedUnion` aborts on the discriminator, so today an unrecognized
 * `type` *always* yields exactly one issue, coded `invalid_union_discriminator`, anchored at `['type']` — there is
 * no input that reaches this function and fails one of them. They are kept because each pins an assumption that a
 * future edit could break silently: a nested discriminated union inside a variant's body would report the same code
 * at a *deeper* path, and a Zod upgrade could start reporting body issues alongside the discriminator. Losing an
 * assumption there means silently dropping a damaged row, so they are cheap insurance — not live guards.
 *
 * **This helper does NOT generalize to `RunOrSessionEventSchema`.** That is a `z.union` of two discriminated
 * unions, and a `z.union` reports an unknown `type` as a single `invalid_union` issue at the ROOT — not
 * `invalid_union_discriminator` at `['type']`. Pointing this function at it would reject every forward-written row
 * while looking correct. A dual-envelope read needs its own arm-level distinction.
 */
function isUnknownDiscriminator(error: z.ZodError, candidate: unknown): boolean {
  const [issue, ...rest] = error.issues;
  if (issue === undefined || rest.length > 0) return false;
  if (issue.code !== z.ZodIssueCode.invalid_union_discriminator) return false;
  if (issue.path.length !== 1 || issue.path[0] !== 'type') return false;
  // Cast-free narrowing (the shape `content.ts` and `media-deinline.ts` use), so no `as` sits at this boundary.
  if (typeof candidate !== 'object' || candidate === null || !('type' in candidate)) return false;
  const type: unknown = candidate.type;
  return typeof type === 'string' && type.length > 0;
}
