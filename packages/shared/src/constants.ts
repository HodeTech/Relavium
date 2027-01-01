/**
 * Canonical literal constants shared across the schema set. Two roles:
 * - **Directly validated vocabularies** — providers, execution modes, error codes, stop reasons,
 *   fs-scope tiers, and `ENGINE_NODE_TYPES` are consumed via `z.enum(...)` (e.g. `node:started.nodeType`
 *   in run-event.ts), so the constant *is* the validated set.
 * - **Parallel authoritative lists** — run-event names and `WORKFLOW_NODE_TYPES` are a single source
 *   of truth that a discriminated union re-declares by hand (`NodeSchema` carries a `z.literal` per
 *   variant); tests pin the two in lock-step so they never drift.
 */

/** Default for new workflows and exports. Existing files keep their declared version. */
export const SCHEMA_VERSION = '1.0';
export const WORKFLOW_SCHEMA_VERSIONS = [SCHEMA_VERSION, '1.1'] as const;
export type SchemaVersion = (typeof WORKFLOW_SCHEMA_VERSIONS)[number];

/**
 * Host-only admission contract identities (ADR-0195, ADR-0196).
 * Version 1 denotes the unqualified staging contract; version 2 is reserved
 * for text/data, version 3 for interactive authored composition. Another profile must receive its own explicitly assigned
 * version. Neither value alone proves execution qualification.
 */
export const CATALOG_ADMISSION_VERSIONS = {
  staging: 1,
  textData: 2,
  composition: 3,
} as const;
export type CatalogAdmissionVersion =
  (typeof CATALOG_ADMISSION_VERSIONS)[keyof typeof CATALOG_ADMISSION_VERSIONS];

/** The current marker writers accept only explicitly assigned versions. Readers retain integers. */
export function isWritableCatalogAdmissionVersion(
  value: unknown,
): value is CatalogAdmissionVersion {
  return (
    value === CATALOG_ADMISSION_VERSIONS.staging ||
    value === CATALOG_ADMISSION_VERSIONS.textData ||
    value === CATALOG_ADMISSION_VERSIONS.composition
  );
}

/**
 * The canonical, **colon-namespaced** run-event type names (sse-event-schema.md).
 * Never the legacy dotted names (`node.started`), never `node:error`/`run:error`,
 * and the per-event ordinal is always `sequenceNumber`, never `seqNo`. Order mirrors the
 * `RunEvent` union in the spec: `agent:reasoning` sits immediately after `agent:token` (the reasoning
 * host-emit, EA6/2.5.H amending [ADR-0036]); `agent:approval_requested` + `agent:file_patch_proposed`
 * sit after `agent:tool_result`, then the governance events: `run:paused`, `run:timeout`,
 * `budget:warning`, `budget:paused` (ADR-0028), `budget:authorization` (ADR-0100) and
 * `budget:estimate_committed` ([ADR-0074], dual-envelope).
 * `cost:attempt_settled` ([ADR-0076]) closes the list — the realized twin of that last one, and ADR-0104 adds the three durable coverage boundaries (`cost:updated` remains streamed).
 */
export const RUN_EVENT_TYPES = [
  'run:started',
  // Durable host admission contract; older strict replay readers refuse the new discriminator (ADR-0195).
  'run:admission_contract',
  'run:dispatch_blocked',
  'run:dispatch_released',
  'node:started',
  'agent:token',
  // A streaming reasoning ("thinking") delta from an agent turn (EA6, 2.5.H). A dual-envelope event like
  // `agent:token` (runId on a run, sessionId on a session); the turn core emits it per `reasoning_delta`
  // chunk. Never carries the ephemeral same-provider signature (ADR-0030). Amends [ADR-0036].
  'agent:reasoning',
  'agent:tool_call',
  'agent:tool_result',
  // A side-effecting tool dispatch is awaiting an interactive per-tool approval decision (ADR-0057 EA3/EA5).
  // A dual-envelope event (runId on a run, sessionId on a session); in Phase 2.5 it is session-only (the chat
  // approval regime). The host's ConfirmActionHook emits it before prompting; never carries a secret.
  'agent:approval_requested',
  'agent:file_patch_proposed',
  'cost:updated',
  'node:completed',
  'node:failed',
  'node:skipped',
  'node:retrying',
  'media_job:submitted',
  'human_gate:paused',
  'human_gate:resumed',
  'run:completed',
  'run:failed',
  'run:cancelled',
  'run:paused',
  'run:timeout',
  'budget:warning',
  'budget:paused',
  // Run-only durable authorization. Old replay readers refuse the unknown discriminant (ADR-0100).
  'budget:authorization',
  // A conservative budget commitment made durable (ADR-0074 §2) — a bounded ESTIMATE retained when a provider
  // may already have billed a call but supplied no trustworthy usage. Dual-envelope, like 'cost:updated': it
  // rides 'runId' on a run and 'sessionId' on a session, so it is listed here (with the run types) and reused
  // on the session envelope rather than duplicated into SESSION_EVENT_TYPES. NEVER realized spend.
  'budget:estimate_committed',
  // One settled provider attempt's REALIZED charge, made durable (ADR-0076) — the realized twin of the
  // estimate above, emitted from the same `onAttempt` callback and joined at the same barriers (ADR-0077).
  // RUN-ONLY, deliberately: the session path already records per-attempt realized spend into `session_costs`
  // on every 'cost:updated' (ADR-0070), so it needs no session arm and is NOT in SESSION_EVENT_TYPES.
  'cost:attempt_settled',
  'cost:coverage_started',
  'cost:usage_pending',
  'cost:usage_disposition',
] as const;
export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

/**
 * The **`session:*`** lifecycle event names for an agent session
 * (sse-event-schema.md §"Session event namespace", [ADR-0024]). Disjoint from
 * `RUN_EVENT_TYPES`; within a turn a session also reuses `agent:token` /
 * `agent:tool_call` / `agent:tool_result` / `cost:updated` carried on the session
 * envelope (`sessionId`).
 */
export const SESSION_EVENT_TYPES = [
  'session:started',
  'session:context_loaded',
  'session:turn_started',
  'session:turn_completed',
  'session:cancelled',
  'session:exported',
  'session:undo_applied',
  'session:compacting', // ADR-0062 — context compaction STARTED (the "Summarizing…" moment; paired with the below)
  'session:compaction_failed', // ADR-0096/0099 — closes an admitted compaction without replacing history
  'session:compaction_budget_refused', // ADR-0099 — first-admission after-turn refusal; no moment opened
  'session:compacted', // ADR-0062 — model-summarised context compaction applied
  'session:trimmed', // ADR-0062 — deterministic history trim applied (no LLM call)
] as const;
export type SessionEventType = (typeof SESSION_EVENT_TYPES)[number];

/**
 * The closed **`ErrorCode`** taxonomy (sse-event-schema.md §"Error-code taxonomy").
 * `node:failed` / `run:failed` / `session:turn_completed` carry one of these as
 * `error.code` (never a free string), so a surface can branch on cause. The
 * retryable/fatal mapping is owned by docs/standards/error-handling.md.
 * `turn_limit` is the limit-family code for a HARD agent/session turn/round cap
 * (the knob is settled at 1.V): distinct from `run_timeout`/`budget_exceeded` so a
 * capped conversation surfaces its own cause instead of a silent stop. Not to be
 * confused with `[chat].max_messages`, which is a history-trim threshold
 * (config-spec.md) — trimming continues the session and emits no error.
 */
export const ERROR_CODES = [
  'validation',
  // ADR-0096: a classified context-window refusal is fatal; only a session may recover explicitly.
  'context_overflow',
  // A provider content-policy rejection (text or media-generation) — a FATAL cause distinct from
  // `validation` (an authoring/shape error), so a surface shows the right reason/remediation. The
  // `content_filter` LlmErrorKind maps here (1.AG/ADR-0045 §6); not in RETRYABLE_ERROR_CODES.
  'content_filter',
  'provider_auth',
  'provider_rate_limit',
  'provider_unavailable',
  'tool_denied',
  'tool_failed',
  // A required `ToolHost` capability arm (`fs` / `process` / `egress` / …) was not wired — a host/config
  // gap, not the model's fault (EA1, ADR-0055; the dispatch-layer `ToolUnavailableError`). FATAL and NOT in
  // RETRYABLE_ERROR_CODES — re-issuing the same call against the same host just re-fails. Distinct from
  // `internal` (an unexpected engine fault) so a surface names the missing capability + the tool actionably,
  // and from `tool_denied` (a policy/grant denial of a *present* capability).
  'tool_unavailable',
  'budget_exceeded',
  // A durable EXTERNAL side effect whose outcome this process cannot establish, on a tool the engine may not
  // safely retry ([ADR-0080](../decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md)).
  // The run stops and a human decides; it is deliberately NOT in RETRYABLE_ERROR_CODES, because retrying is
  // the duplicate the effect journal exists to prevent. Distinct from `tool_failed` (the call demonstrably
  // did not happen) and from `internal` (an engine fault): here the effect may well have SUCCEEDED, and that
  // ambiguity is the whole content of the code.
  'effect_needs_attention',
  'run_timeout',
  'turn_limit',
  'cancelled',
  'sandbox_error',
  'internal',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const PROVIDER_KEY_REJECTED = 'The provider rejected the saved API key (HTTP 400).';

const REQUEST_NOTICES = /* @__PURE__ */ Object.freeze({
  400: 'The provider rejected the request (HTTP 400).',
  409: 'The provider reported a request conflict (HTTP 409).',
  413: 'The provider rejected the request size (HTTP 413).',
  422: 'The provider could not process the request fields (HTTP 422).',
});

/** Only these host-authored diagnostics can explain an HTTP refusal alongside unresolved spend. */
function refusalNotices(suffix: string) {
  return Object.freeze({
    invalid_key: PROVIDER_KEY_REJECTED + suffix,
    400: REQUEST_NOTICES[400] + suffix,
    409: REQUEST_NOTICES[409] + suffix,
    413: REQUEST_NOTICES[413] + suffix,
    422: REQUEST_NOTICES[422] + suffix,
    401: 'Check the credential for this provider.' + suffix,
    402: 'Check the provider balance, account credits and usage limit.' + suffix,
    403: 'Check the account permissions for this model.' + suffix,
    404: 'Check the model ID and provider endpoint.' + suffix,
  });
}

// Allow consumers such as the published catalog validator to omit chat diagnostics.
export const SCOPED_REFUSAL_NOTICE = /* @__PURE__ */ refusalNotices(
  ' The charge remains unconfirmed. Check the account before retrying.',
);
export const NO_CHARGE_REFUSAL_NOTICE = /* @__PURE__ */ refusalNotices(
  ' No-charge route. No amount reserved.',
);
export const NO_CHARGE_UNCONFIRMED =
  'Request outcome unconfirmed. No-charge route. No amount reserved.';

/** Static request diagnostics. Neither the response body nor a provider-supplied field name is safe to display. */
export function providerRequestNotice(value: number | string | undefined): string | undefined {
  if (typeof value === 'string')
    return Object.values(REQUEST_NOTICES).find((notice) => notice === value);
  return value === 400 || value === 409 || value === 413 || value === 422
    ? REQUEST_NOTICES[value]
    : undefined;
}

/** Closed, host-authored vocabulary shared by the wire decoders and chat renderers. */
export const RESPONSE_PROTOCOL_NOTICES = /* @__PURE__ */ Object.freeze({
  missingTerminal: 'The provider stream ended before the response was confirmed.',
  unexpectedEnd: 'The provider sent an unexpected stream end marker.',
  invalidResponse: 'The provider returned an invalid response.',
  invalidId: 'The response had an invalid identifier.',
  invalidStatus: 'The response had an invalid completion status.',
  invalidModel: 'The response had an invalid model identifier.',
  invalidOutput: 'The response had an invalid output item.',
  invalidContent: 'The response had invalid message content.',
  invalidReasoning: 'The response had invalid reasoning metadata.',
  invalidFunction: 'The response had invalid function call metadata.',
  responseIdentity: 'The provider returned an unverified response identity.',
  streamEvent: 'The provider sent an invalid Responses stream event.',
  eventIdentity: 'The provider changed or omitted a Responses event identity.',
  afterCompletion: 'The provider sent an event after completing the response.',
  textMismatch: 'The provider text disagrees with its completed response.',
  malformed: 'The provider returned malformed response data.',
  unknownTool: 'The provider returned an unknown or duplicate tool call.',
  toolShape: 'Tool arguments must be an object.',
  toolFinish: 'The provider returned a tool call with a different finish reason.',
  toolResult: 'The provider returned an unsupported tool result.',
  missingTool: 'The provider omitted the requested tool call.',
  missingFinish: 'The provider omitted the finish reason.',
  chatIdentity: 'The provider returned an unverified Chat Completions response.',
  protocol: 'The response did not match the expected protocol.',
});

export function responseProtocolNotice(message: string | undefined): string | undefined {
  return Object.values(RESPONSE_PROTOCOL_NOTICES).find((notice) => notice === message);
}

export function noChargeNotice(message: string | undefined): string | undefined {
  if (message === NO_CHARGE_UNCONFIRMED) return message;
  return Object.values(NO_CHARGE_REFUSAL_NOTICE).find((notice) => notice === message);
}

export function scopedRefusalNotice(message: string | undefined): string | undefined {
  return (
    noChargeNotice(message) ??
    Object.values(SCOPED_REFUSAL_NOTICE).find((notice) => notice === message)
  );
}

/**
 * The `ErrorCode`s a node-retry budget (1.S, [ADR-0040](../decisions/0040-node-retry-budget-above-the-chain.md))
 * may re-attempt — the **transient** failures of [error-handling.md](../standards/error-handling.md): a
 * provider rate-limit / unavailability that exhausted the fallback chain, a transient tool-execution failure,
 * and a sandbox **wall-clock-timeout** (`sandbox_error`; the deterministic sandbox failures are
 * `retryable: false` and excluded at the engine gate, not here). The single source of which authored
 * `retry_on` codes are valid — a `retry_on` member outside this set is rejected at parse (ADR-0040 A.4).
 * Retryability of a *runtime* failure is still decided by `NodeFailure.retryable`; this set only bounds the
 * authored `retry_on` filter.
 */
export const RETRYABLE_ERROR_CODES = [
  'provider_rate_limit',
  'provider_unavailable',
  'tool_failed',
  'sandbox_error',
] as const satisfies readonly ErrorCode[];
export type RetryableErrorCode = (typeof RETRYABLE_ERROR_CODES)[number];

/**
 * The side-effecting **tool ACTION classes** a per-tool approval governs (ADR-0057 EA3). Derived from a
 * tool's `ToolPolicyClass` (tool-registry.md): `fs_write` (a `write_file`), `process` (a model-controlled
 * `run_command` — **not** the pre-approved `git_status`, which exposes no model command), `egress`
 * (`http_request` / `web_search` / `mcp_call`), and `os` (`read_clipboard` / `notify` — the clipboard is
 * ambient, un-jailed OS state that routinely holds a freshly-copied secret, so a READ is an exfiltration
 * sink, and `notify` paints a native desktop notification; both are gated like any governed action, ADR-0057
 * §security review). Read-only fs reads + `git_status` are **not** governed (mirrors
 * [ADR-0041](../decisions/0041-external-action-governance-seam.md) §ActionClass). Carried by
 * `agent:approval_requested` and the engine's `ConfirmActionHook`; it lives here so `@relavium/shared` owns
 * the vocabulary and the engine derives its `ToolActionClass` type from this one list (no second home).
 */
export const TOOL_ACTION_CLASSES = ['fs_write', 'process', 'egress', 'os'] as const;
export type ToolActionClass = (typeof TOOL_ACTION_CLASSES)[number];

/**
 * The five-value LLM **stop reason** vocabulary, used today by `session:turn_completed`.
 * Intended canonical home: `@relavium/shared`, with the `@relavium/llm` seam re-exporting it
 * rather than redefining it. (The seam doc still defines it locally; codifying the re-export is
 * tracked in deferred-tasks alongside `ContentPart`.)
 */
export const STOP_REASONS = ['stop', 'length', 'tool_use', 'content_filter', 'error'] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/**
 * The **session** turn stop-reason vocabulary — the five LLM {@link STOP_REASONS} **plus** `aborted`, the
 * user's **mid-turn abort** (ADR-0057 EA7: `Esc` ends the in-flight turn but keeps the session alive, so the
 * turn settles with `session:turn_completed{stopReason:'aborted'}`, **not** `session:cancelled`). `aborted` is
 * a session-lifecycle concept, **not** an LLM stop reason, so it lives here and the `@relavium/llm` seam's
 * `StopReason` stays the clean five-value set. Only `session:turn_completed.stopReason` uses this superset.
 */
export const SESSION_STOP_REASONS = [...STOP_REASONS, 'aborted'] as const;
export type SessionStopReason = (typeof SESSION_STOP_REASONS)[number];

/**
 * The four **media input modalities** a `media` content part can carry (ADR-0031). The modality
 * of a part is derived from its MIME type (`image/*`, `audio/*`, `video/*`, `application/pdf`),
 * never stored as a second field; `document` (PDF) is deliberately distinct from `image` — a
 * separate modality with a separate token/cost profile (maintainer decision A2). The matching
 * `CapabilityFlags.media.input` booleans in `@relavium/llm` gate each one.
 */
export const MEDIA_MODALITIES = ['image', 'audio', 'video', 'document'] as const;
export type MediaModality = (typeof MEDIA_MODALITIES)[number];

/**
 * The **output modalities** a request may ask an inline-surface model to emit
 * (`LlmRequest.outputModalities`, ADR-0031 decision #5) and the member vocabulary of a
 * `CapabilityFlags.media.outputCombinations` modality-set. Also the future vocabulary of the
 * authored `output_modalities` node field (1.AF), which is why it lives in `@relavium/shared`.
 * `document` is input-only — no provider emits a PDF as a chat-turn output.
 */
export const OUTPUT_MODALITIES = ['text', 'image', 'audio', 'video'] as const;
export type OutputModality = (typeof OUTPUT_MODALITIES)[number];

/**
 * The modalities billed as **media units** rather than tokens (`Usage.mediaUnits`, ADR-0031
 * decision #4). A deliberately **complete closed set**: `document` (PDF) and `text` bill as
 * tokens, so they are intentionally excluded, not forgotten (ADR-0031 §Freeze-criticality —
 * this inner enum is breaking-to-extend, like a union arm, so it ships complete now).
 */
export const MEDIA_BILLED_MODALITIES = ['image', 'audio', 'video'] as const;
export type MediaBilledModality = (typeof MEDIA_BILLED_MODALITIES)[number];

/**
 * A model's **media-output surface** (`model_catalog.media_surface`, 1.AG/ADR-0045 §1). `'chat'`
 * (default) routes an agent node to the normal turn with `output_modalities`; `'generative'` routes
 * it to the separate-endpoint `generateMedia()` (sync or async LRO). Data-drives the inline-vs-generative
 * dispatch (no hardcoded model ids). Projects onto `CapabilityFlags.media.surface` in `@relavium/llm`.
 */
export const MEDIA_SURFACES = ['chat', 'generative'] as const;
export type MediaSurface = (typeof MEDIA_SURFACES)[number];

/**
 * How long ONE `generateMedia` SUBMISSION may take before the engine stops waiting (`CR-21b`).
 *
 * A number of its own rather than a borrow, and the borrow was the first attempt. `@relavium/llm`'s
 * `DEFAULT_ATTEMPT_TIMEOUT_MS` is the obvious candidate — same value — but
 * [ADR-0085](../../../docs/decisions/0085-the-node-executor-owes-liveness-and-the-engine-enforces-it.md)
 * §9 kept it in that package on purpose: "the deadline MECHANISM is generic, this NUMBER is a statement about
 * provider latency and belongs with the seam that knows about providers." Reaching across for it would have
 * widened the LLM package's public surface to let the ENGINE bound a media call — and would have coupled
 * two budgets that answer different questions, so a future change to chat latency would silently move the
 * media bound. [ADR-0082](../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md)
 * §10 named this call and explicitly declined to decide its bound, which is the decision recorded here.
 *
 * Set to the same 120 s for the same reason that one is: a generative model's first byte can legitimately be
 * a long way off, and a too-tight default turns a working model into an unexplained failure — worse than the
 * unbounded wait it replaces. Equal today, independent by construction.
 */
export const MEDIA_GEN_SUBMIT_TIMEOUT_MS = 120_000;

/**
 * The absolute ceiling on an authored `connect_timeout_ms` for an MCP server
 * ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §1.4).
 *
 * The field exists because the canonical authored example is `command: npx`, and a cold `npx` resolution
 * routinely outruns any sane default before the child speaks MCP at all — so an author needs a way to say
 * "this one is slow". The ceiling exists because the field would otherwise be a way to say "wait forever",
 * which is the unbounded connect this ADR closes.
 *
 * Ten minutes: far above any real cold start, far below "the user has walked away". Over-ceiling is a
 * **rejection at admission, never a clamp** — the shape
 * [ADR-0086](../../../docs/decisions/0086-absolute-admission-ceilings-on-authored-values.md) established, and
 * for its reason: silently running a workflow under a limit its author did not write is how a bound becomes
 * a surprise instead of a contract.
 */
export const MCP_CONNECT_TIMEOUT_CEILING_MS = 600_000;

/**
 * The async media-job poll cadence and bounds (1.AG Section D,
 * [ADR-0045](../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md) §7) — the
 * single source of these magic numbers. The engine poll loop uses them directly: poll at `pollInitialMs`,
 * exponential back-off (no jitter) capped at `pollMaxMs`, bound each individual call at
 * `pollCallTimeoutMs`, and abandon a job past `deadlineMs` (from submit) as a retryable timeout.
 *
 * The `[defaults].media_job_poll_initial_ms` / `_max_ms` / `_deadline_ms` config OVERRIDES exist and
 * validate (`config.ts`), but the engine does NOT yet read them — wiring the host-resolved overrides into the
 * run loop (the `max_tokens_estimate` pattern) is 1.AH host-wiring, like the other `[defaults].*` reads.
 */
export const MEDIA_JOB_POLL_DEFAULTS = {
  pollInitialMs: 5_000,
  pollMaxMs: 30_000,
  /**
   * How long ONE `pollMediaJob` call may take before the engine stops waiting for it (`CR-21c`).
   *
   * Distinct from `pollMaxMs`, which is the maximum INTERVAL BETWEEN polls — a different quantity that
   * happens to carry the same number today. Deriving this from that one was the first proposal and was
   * withdrawn: it would lock two values that may legitimately diverge, so a later change to the polling
   * cadence would silently move a liveness bound.
   *
   * **Generous on purpose, and the instinct to tighten it is backwards here.** A single failed poll settles
   * the WHOLE job (`#settleMediaJobFailed`, a retryable `provider_unavailable`), and a parked media node does
   * not re-enter the node-retry wrapper, so the automatic re-submit is deferred, not shipped. Too tight
   * converts one slow status check into a dead, already-paid thirty-minute job; too loose only makes the run
   * wait longer before failing. `LIST_MODELS_TIMEOUT_MS` (15 s) is the closest precedent by SHAPE — a
   * bounded provider GET on the same seam — and the wrong one by STAKE: a failed `listModels` degrades to
   * the static catalog.
   *
   * Each call is additionally clamped to the job's own remaining `deadlineAt`, which is what stops a job
   * outliving its deadline by up to one call (the deadline is only consulted at the top of each poll tick).
   */
  pollCallTimeoutMs: 30_000,
  deadlineMs: 1_800_000, // 30 min
} as const;

/**
 * The **media reference scope kinds** persisted in the `media_references` junction (ADR-0042 §3).
 * A deliberate **superset** with two roles: `run` / `node` references are refcount + terminal-sweep
 * lifetime entries only, while `session` / `workspace` are **also** the `read_media` authz `Scope`
 * kinds (ADR-0044). The refcount derives from ALL rows; the terminal sweep reclaims the `run` rows;
 * `read_media` authz consults ONLY {@link MEDIA_AUTHZ_SCOPE_KINDS} rows — a `run`/`node` reference
 * never grants read. `workspace` is **reserved** (documented, not implemented) so cross-session
 * shared-asset reads are an additive scope kind with no handle-model migration.
 */
export const MEDIA_SCOPE_KINDS = ['run', 'node', 'session', 'workspace'] as const;
export type MediaScopeKind = (typeof MEDIA_SCOPE_KINDS)[number];

/** The subset of {@link MEDIA_SCOPE_KINDS} that GRANTS `read_media` access (ADR-0044, A8). */
export const MEDIA_AUTHZ_SCOPE_KINDS = ['session', 'workspace'] as const;
export type MediaAuthzScopeKind = (typeof MEDIA_AUTHZ_SCOPE_KINDS)[number];

/** Authored types through 1.1. Only 1.1 can declare a subworkflow. */
export const WORKFLOW_NODE_TYPES = [
  'input',
  'agent',
  'human_gate',
  'condition',
  'transform',
  'parallel',
  'merge',
  'output',
  'subworkflow',
] as const;
export type WorkflowNodeType = (typeof WORKFLOW_NODE_TYPES)[number];

/**
 * The eleven **engine** node types (node-types.md §"engine enum") — the runtime taxonomy the
 * engine executes and the `node:started` run event carries. It differs from the authored set
 * above: `parallel`/`merge` expand to `fan_out`/`fan_in`, and `tool`/`loop` are
 * engine-only. node-types.md is the canonical home for the taxonomy.
 */
export const ENGINE_NODE_TYPES = [
  'agent',
  'condition',
  'tool',
  'transform',
  'input',
  'output',
  'loop',
  'fan_out',
  'fan_in',
  'human_in_the_loop',
  'subworkflow',
] as const;
export type EngineNodeType = (typeof ENGINE_NODE_TYPES)[number];

/** Providers with a built-in adapter and default endpoint. */
export const LLM_PROVIDERS = ['anthropic', 'openai', 'gemini', 'deepseek'] as const;
export type BuiltInLlmProviderId = (typeof LLM_PROVIDERS)[number];

/** Validated provider identities may outlive their currently installed connection. */
export type LlmProviderId = string;

const builtInProviderIds: ReadonlySet<string> = new Set(LLM_PROVIDERS);

export function isBuiltInLlmProviderId(id: string | undefined): id is BuiltInLlmProviderId {
  return id !== undefined && builtInProviderIds.has(id);
}

export const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,31}$/u;
const reservedProviderId =
  /^(?:(?:relavium|builtin|host|system|mcp|secrets?)(?:-|$)|(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$)/u;

export function isReservedProviderId(id: string): boolean {
  return reservedProviderId.test(id);
}

/**
 * The normalized, provider-agnostic **reasoning-effort** tiers ([ADR-0066](../decisions/0066-normalized-reasoning-effort-control.md)).
 * A closed vocabulary the caller picks; each `@relavium/llm` adapter maps it to its provider's NATIVE tier control
 * (OpenAI `reasoning_effort`, Anthropic `output_config` effort, Gemini thinking-level, DeepSeek-v4 thinking on/off).
 * `off` disables reasoning where the provider allows it (an always-on model degrades to the lowest); `low`/`medium`/
 * `high` map to the matching tier; `max` maps to the provider's HIGHEST available tier. Absent on a request ⇒ the
 * provider default (unchanged behavior). It rides `LlmRequest.reasoningEffort` (the seam), the authored agent
 * `reasoning_effort`, and the `[chat].reasoning_effort` config default — all one vocabulary. Owned here (like
 * {@link STOP_REASONS}/{@link FS_SCOPE_TIERS}) so `@relavium/llm` + `@relavium/core` derive the enum from one home.
 */
export const REASONING_EFFORTS = ['off', 'low', 'medium', 'high', 'max'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/**
 * The one-line hint for each reasoning-effort tier — display-only text (latency/cost vs depth), so a surface (the
 * CLI `/models` effort sub-list, the `/effort` command) can explain each tier without the user consulting the docs.
 * Owned here beside {@link REASONING_EFFORTS} so it is a neutral, surface-agnostic home (no `render/tui` dependency).
 */
export const EFFORT_TIER_HINT: Record<ReasoningEffort, string> = {
  off: 'no reasoning — fastest, lowest cost',
  low: 'brief reasoning',
  medium: 'balanced reasoning',
  high: 'deep reasoning',
  max: 'maximum reasoning — slowest, highest cost',
};

/**
 * The built-in protocol kinds (ADR-0064 §2) group adapter and model-listing
 * implementations. Provider identities have an independent authored and
 * durable grammar. Portable definitions select their own qualified protocol.
 */
export const PROVIDER_KINDS = ['anthropic', 'openai-compatible', 'gemini'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

/**
 * The provenance discriminant of a `model_catalog` row ([ADR-0064] §4) — the live-discovery cache's
 * `source` column. `static` is a hardcoded capability/media seed (the media-routing upsert path's default);
 * `live` is discovered via the seam's `listModels` (the refresh writes it); `user` is user-supplied pricing
 * ([ADR-0065], a later step). A closed set mirroring {@link LLM_PROVIDERS}/{@link MEDIA_SURFACES}; because
 * SQLite `ALTER TABLE ADD` cannot carry a CHECK, `@relavium/db` validates it at the store read boundary
 * (`coerceModelCatalogSource`, degrading a foreign value to the safe `static` default). Lives here so the DB
 * layer derives the vocabulary from `@relavium/shared`, never restating it.
 */
export const MODEL_CATALOG_SOURCES = ['static', 'live', 'user'] as const;
export type ModelCatalogSource = (typeof MODEL_CATALOG_SOURCES)[number];

/**
 * The provenance discriminant of a `model_metadata` row ([ADR-0072]) — the DB mirror of the models.dev
 * catalog. `shipped` is a row seeded at boot from the generated `CATALOG_SNAPSHOT` (its money + wire fields
 * are pinned to the reviewed binary and NEVER rewritten by a refresh — only its pure-enrichment columns are);
 * `refreshed` is a long-tail model the snapshot does not carry, written by a models.dev refresh through the
 * shared additive-admission gate. This is DISTINCT from a `model_catalog` row's {@link ModelCatalogSource}:
 * `source` is about *availability provenance* (static seed vs live discovery vs user pricing); `origin` is
 * about *which store is authoritative for this metadata* (the binary snapshot vs a live refresh). A closed set
 * mirroring {@link MODEL_CATALOG_SOURCES}; `@relavium/db` enforces it with a CHECK in the initial `CREATE
 * TABLE` (unlike `source`, which is an `ALTER ADD` column) and coerces at the read boundary. Lives here so the
 * DB layer derives the vocabulary from `@relavium/shared`, never restating it.
 */
export const CATALOG_METADATA_ORIGINS = ['shipped', 'refreshed'] as const;
export type CatalogMetadataOrigin = (typeof CATALOG_METADATA_ORIGINS)[number];

/**
 * The three filesystem permission tiers (built-in-tools.md). The canonical vocabulary
 * for the config `fs_scope` (config-spec.md) and a session's `fsScopeTier`
 * (agent-session-spec.md), so both derive their enum from this one list.
 */
export const FS_SCOPE_TIERS = ['sandboxed', 'project', 'full'] as const;
export type FsScopeTier = (typeof FS_SCOPE_TIERS)[number];

/** CLI chat policy modes and their operator cycle order (ADR-0116). */
export const CHAT_MODES = ['ask', 'plan', 'accept-edits', 'auto'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

/** The three execution modes (local BYOK, cloud BYOK-central, managed gateway). */
export const EXECUTION_MODES = ['local', 'cloud', 'managed'] as const;
export type ExecutionMode = (typeof EXECUTION_MODES)[number];

/**
 * What a resource-governance cap does when exceeded (ADR-0028). Shared by a workflow
 * `budget.on_exceed` (workflow-yaml-spec.md) and a chat session's `[chat].on_exceed`
 * (config-spec.md) — the same governor backs both.
 */
export const ON_EXCEED_ACTIONS = ['fail', 'pause_for_approval', 'warn'] as const;
export type OnExceedAction = (typeof ON_EXCEED_ACTIONS)[number];
