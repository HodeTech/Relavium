import {
  ignoreObserverRejection,
  ProviderInvocationWork,
  reportsNativeInvocation,
  requiresConfirmedOutcome,
  retiringStream,
  withChatDispatchObserver,
} from './adapters/invocation-work.js';
import { ContentPartSchema, StopReasonSchema, ownUsageEvidence } from '@relavium/shared';
import type {
  AbortSignalLike,
  BackoffStrategy,
  ContentPart,
  MediaSource,
  UsageInvocation,
} from '@relavium/shared';

import { allowsInteractionEntry, type ModelInteraction } from './interaction.js';
import { type CostTracker, type CostUpdate } from './cost-tracker.js';
import { UnknownModelError, UnsupportedRequestDataError } from './errors.js';
import {
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  openDeadline,
  type AbortControllerLike,
  type DeadlineScope,
  type SetDeadlineTimer,
} from './attempt-deadline.js';
import { waitForDispatch } from './dispatch-hold.js';
import { isRetryable, LlmProviderError, makeLlmError, snapshotLlmError } from './llm-error.js';
import { RESPONSES_TOOLS_REQUIRED } from './capabilities.js';
import { ownRequestEvidenceFields } from './request-evidence.js';
import { verifyStreamGrammar } from './stream-grammar.js';
import { ProviderIdSchema } from './types.js';
import type {
  LlmError,
  LlmMessage,
  LlmProvider,
  LlmRequest,
  LlmResult,
  ProviderId,
  StreamChunk,
  UsageEvidence,
  LlmInvocationOptions,
} from './types.js';
import { catalogModel } from './catalog/lookup.js';
import { acceptedTiers, acceptsReviewedEffort } from './reasoning-wire.js';
import { canUseExplicitPromptCache, type PricingOverlay } from './cost-tracker.js';
import {
  deriveOwnedRequestMessages,
  ownLlmRequest,
  ownedRequestSignal,
  ownedRequestSupportReason,
  outputCapPlanForRequest,
  selectOwnedRequest,
  withOwnedRequestSignal,
  withoutOwnedRequestCache,
  withoutOwnedRequestEffort,
  type OwnedLlmRequest,
  type RequestCandidate,
  InvalidOutputCapPlanError,
  type OutputCapIdentity,
  type PreparedOutputCapPlan,
} from './output-cap.js';
import {
  bindScopedSpend,
  copyScopedChargeUncertainty,
  hasScopedSpending,
  prepareScopedSpend,
  scopeUncertain,
  type ScopedAttempt,
  type ScopedSpendEstimate,
  type ScopedSpendOwner,
} from './scoped-spending.js';

export type { BackoffStrategy };

/** Receipt readiness and primary publication are independent sides of the deadline race. */
class UsageReceipt {
  #observed: UsageEvidence | undefined;
  #active = false;
  #settled = false;
  constructor(readonly settle: (usage: UsageEvidence) => void) {}
  observe(read: () => unknown): void {
    try {
      const value = read();
      this.#observed =
        value === undefined
          ? ownUsageEvidence({ kind: 'missing', reason: 'interrupted' })
          : ownUsageEvidence(value);
    } catch {
      this.#observed = ownUsageEvidence({ kind: 'missing', reason: 'invalid_fields' });
    }
    this.#flush();
  }
  activate(): void {
    this.#active = true;
    this.#flush();
  }
  #flush(): void {
    if (!this.#active || this.#observed === undefined || this.#settled) return;
    this.#settled = true;
    this.settle(this.#observed);
  }
}

/** Native host failures remain privately owned even when an adapter normalizes its rejection. */
type NativeBoundaryFailure =
  | { readonly kind: 'admission' | 'observer'; readonly error: unknown }
  | { readonly kind: 'accounting'; readonly error: LlmError };

type GeneratedResultProjection =
  | { readonly ok: true; readonly result: LlmResult }
  | { readonly ok: false; readonly error: unknown };

/** Own typed output before host pricing runs, while allowing known usage to be charged on failure. */
function captureGeneratedResult(
  result: LlmResult,
  usage: UsageEvidence,
): GeneratedResultProjection {
  try {
    return {
      ok: true,
      result: {
        content: ContentPartSchema.array().parse(result.content),
        stopReason: StopReasonSchema.parse(result.stopReason),
        usage,
        ...ownRequestEvidenceFields(result),
        raw: result.raw,
      },
    };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Apply the [fallback policy](../../../docs/reference/shared-core/llm-provider-seam.md#fallback-lives-outside-the-adapter)
 * to each ordered entry. Dispatch evidence and commitment take precedence over
 * {@link isRetryable}. An empty display cannot establish non-delivery (ADR-0211).
 *
 * - Stop on a possible delivery or committed content, including a mid-stream failure.
 * - Apply the authored attempt budget and backoff to eligible failures only.
 * - Scope the one optional credential refresh and the cooldown to the connection binding.
 * - **Visible failover.** Each attempt (succeeded / failed / skipped) is reported via
 *   {@link FallbackChainOptions.onAttempt} so the engine (1.O) can emit a `cost:updated` per attempt
 *   and a structured warn log — never a silent provider switch.
 *
 * **ADR-0030 strip-on-failover:** when advancing to a *different* provider, the runner drops every
 * `reasoning` content part (and its ephemeral provider `signature`) from the request before
 * re-issuing — a provider-signed signature is a same-provider, same-turn continuity token and is
 * never replayed across a provider boundary.
 */

/**
 * One resolved entry in the fallback plan: a provider **instance** paired with the canonical model id
 * to send and the attempt budget at that entry. The engine (1.O) builds the ordered plan from the
 * agent's primary `model`/`provider` (+ `retry`) followed by each authored `fallback_chain` entry
 * (`{ model, provider, max_attempts }`); the runner consumes the normalized plan and never imports
 * the agent schema.
 */
export interface FallbackPlanEntry {
  /** The resolved adapter for this entry (its `id` selects the credential and drives cooldown state). */
  readonly provider: LlmProvider;
  /** The canonical model id sent for this entry (each entry may name a different model). */
  readonly model: string;
  /** Attempt budget at this entry — a positive integer (the primary uses `retry.max`, each fallback its `max_attempts`). */
  readonly maxAttempts: number;
  /** Same-model retry backoff curve for this entry; defaults to `'exponential'`. */
  readonly backoff?: BackoffStrategy;
}

/** How one attempt in the visible trace ended. */
export type AttemptOutcome = 'succeeded' | 'failed' | 'skipped';

/**
 * One entry in the attempt trace — the visibility payload the engine (1.O) turns into a `cost:updated`
 * per attempt and a warn log; the runner itself emits no events and imports no event bus. `error` is
 * already secret-free (the adapter redacted `message`); as everywhere, a sink must never serialize
 * `LlmError.cause` (the run-event error shape is only `{ code, message, retryable }`).
 */
interface InternalAttemptRecord {
  /** Chain-observed content/processed response, never an adapter-supplied error flag. */
  readonly contentReceived: boolean;
  /** An unresolved physical start, independent of the charge or the cancellation reason. */
  readonly deliveryUncertain?: true;
  /** True only after the chain invokes generate/stream; preparation, hooks and key failures stay false. */
  readonly providerInvoked: boolean;
  /** The actual entry's endpoint classification, captured by the chain. */
  readonly customEndpoint: boolean;
  /**
   * 1-based **positional** index of this record in the current `generate`/`stream` call's trace —
   * it counts skipped entries too, so it is NOT the run-event spec's per-real-call "retry attempt"
   * number ([sse-event-schema.md](../../../docs/reference/contracts/sse-event-schema.md)). The
   * engine (1.O) derives the `cost:updated.attemptNumber` it emits by counting provider-invoked
   * records, rather than forwarding this field verbatim. Pre-provider failures remain trace records.
   */
  readonly attemptNumber: number;
  /** The provider this attempt targeted. */
  readonly provider: ProviderId;
  /** The canonical model id this attempt used. */
  readonly model: string;
  /** Whether the attempt succeeded, failed (provider error), or was skipped (capability/cooldown). */
  readonly outcome: AttemptOutcome;
  /** Actual usage supplied by a successful or failed processed response; never a reservation. */
  readonly usage?: UsageEvidence;
  readonly invocation?: UsageInvocation;
  /** Ephemeral exact admission correlation; never persisted or reconstructed from durable data. */
  readonly preAttemptInfo?: PreAttemptInfo;
  /** Additional native repair/late receipt coverage, not another chain attempt. */
  readonly coverageOnly?: true;
  readonly receiptPending?: true;
  readonly receiptFinal?: true;
  /** The cost folded for complete evidence with an attached tracker and an available price. */
  readonly cost?: CostUpdate;
  /** The classified failure on `outcome === 'failed'` (secret-free; never serialize `.cause`). */
  readonly error?: LlmError;
  /** Why a `'skipped'` entry was skipped (provider in cooldown, or it can't satisfy the request). */
  readonly skipReason?: string;
  /**
   * `false` when the attempt produced real usage but the model could not be PRICED, so `cost` is absent for a
   * reason other than "there was nothing to charge" (2.6.Q's realized-cost half, ADR-0071 §K7).
   *
   * Without it, "no cost" was ambiguous between *could not price* and *genuinely free* — and a strict cost cap
   * cannot be enforced over a model whose spend is unknown, so the surface must be able to say so instead of
   * silently reporting zero. Absent (rather than `true`) on the ordinary priced path, so nothing changes shape
   * for existing consumers; ADR-0070's durable `unpriced_calls` counter is the same distinction, persisted.
   * This flag describes a determined price gap. Missing/partial usage has its own evidence arm;
   * absence of this flag never establishes complete usage or a free call.
   */
  readonly priced?: false;
}

/** Invoked attempts always carry explicit evidence; local failures carry none. */
export type AttemptRecord = Omit<InternalAttemptRecord, 'providerInvoked' | 'usage'> &
  (
    | { readonly providerInvoked: true; readonly usage: UsageEvidence }
    | { readonly providerInvoked: false; readonly usage?: never }
  );

/**
 * Hook called immediately before a provider attempt is actually dispatched (after skip checks,
 * after the attempt record is allocated, but before credential resolution / the seam call).
 * In 1.AC this is where the pre-egress budget governor runs; a rejected hook aborts the attempt
 * and is surfaced as a fatal chain error.
 */
export interface PreAttemptInfo extends OutputCapIdentity {
  readonly outputCapPlan: PreparedOutputCapPlan;
  readonly cacheWritePossible?: true;
  readonly scopedSpend?: ScopedSpendEstimate;
}

export type PreAttemptHook = (info: PreAttemptInfo, request: LlmRequest) => void | Promise<void>;

/** Dependencies injected into a {@link FallbackChain} — all timing is injectable so tests are deterministic. */
export interface FallbackChainOptions {
  /** A host cap or local capability decision may veto the primary alone (ADR-0071). */
  readonly withholdPrimaryEffort?: boolean;
  /** A core-owned lifetime spanning every tool round of this turn. */
  readonly interaction?: ModelInteraction;
  /** Session identity across sequential chains. It carries no account or request data. */
  readonly credentialLifetime?: object;
  /**
   * Resolve the credential for a provider at attempt time. Host-aware in value (a resolved key on
   * Node hosts, a keychain reference on the desktop, a managed token in managed mode), `string` in
   * type. The runner threads it through unchanged and never logs, stores, or inspects it.
   */
  readonly keyFor: (provider: ProviderId) => string | Promise<string>;
  /**
   * The per-node/session cost sink. `record(model, usage)` is called once per attempt that produced
   * usage, against **that attempt's** canonical model id, so cost stays accurate across a failover.
   *
   * Declared as the RECORD CONTRACT rather than the concrete `CostTracker` class, because that is all the
   * chain consumes. A real tracker satisfies it unchanged; what it removes is the reason every test double
   * needed an `as unknown as CostTracker` to stand in for a class it was never pretending to be.
   */
  readonly costTracker?: Pick<CostTracker, 'record'> &
    Partial<Pick<CostTracker, 'recordScopedUsd'>>;
  readonly cachePricing?: PricingOverlay;
  /** Visibility hook fired once per attempt (succeeded / failed / skipped). */
  readonly onAttempt?: (record: AttemptRecord) => void;
  /** Late pricing fault after public completion; latch host money health without reopening the terminal. */
  readonly onAccountingFailure?: (error: unknown) => void;
  /**
   * Pre-egress hook called before every real provider attempt (not called for skipped entries).
   * See {@link PreAttemptHook}.
   */
  readonly preAttempt?: PreAttemptHook;
  /** Synchronous host observer of the selected chat request at provider dispatch. */
  readonly admitRequest?: (request: LlmRequest, provider: ProviderId) => boolean;
  /** Only while a previously admitted request is still unsent. A
   * resumed hold revalidates the same attempt without a second charge.
   * Return undefined synchronously when ready. Never reset deadlines. */
  readonly dispatchHold?: () => Promise<void> | undefined;
  /** After asynchronous accounting gates, before each credential lookup or refresh.
   * A local refusal must never invoke credential refresh or fall back. */
  readonly admitCredentials?: (operation: 'lookup' | 'refresh') => boolean;
  readonly onProviderInvoked?: (info: PreAttemptInfo, request: LlmRequest) => undefined;
  readonly beginUsageInvocation?: (info: PreAttemptInfo) => Promise<UsageInvocation>;
  readonly scopedSpendOwner?: ScopedSpendOwner;
  /** Execution-local lifetime entry before invoking a raw producer; never request data or admission. */
  readonly retainWork?: <T>(factory: () => Promise<T>) => Promise<T>;
  /**
   * The delay primitive used for backoff between same-entry retries. **Required and host-injected**:
   * the seam is platform-free (no ambient `setTimeout`), so the host supplies the timer — a
   * `setTimeout`-based delay on every real surface, a controllable fake in tests.
   *
   * The optional `signal` must settle the delay EARLY when it aborts, and clear the underlying timer
   * (#W15-14). A provider's `Retry-After` is honoured up to a 60 s ceiling, and without this a cancel
   * during that window did nothing: the turn kept sitting in a timer no one was waiting for any more.
   * Optional so a 1-argument implementation stays assignable — but every real host takes it.
   */
  readonly sleep: (ms: number, signal?: AbortSignalLike) => Promise<void>;
  /** Injectable clock for cooldown bookkeeping (default: `Date.now`, an ECMAScript primitive). */
  readonly now?: () => number;
  /**
   * The per-attempt deadline's two host-injected primitives
   * ([ADR-0082](../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md)
   * §6). `sleep`/`now` above are not a disarmable one-shot timer and a merged abort needs a controller, so
   * the port is its own pair — platform-free, exactly like the others.
   *
   * **Both or neither.** Supplying only one leaves the deadline unarmed, and an unbounded wait is the state
   * this removes — so a chain built without them keeps the old behaviour and says so at construction rather
   * than half-applying the guarantee.
   */
  readonly newAbortController?: () => AbortControllerLike;
  readonly setTimer?: SetDeadlineTimer;
  /** Per-attempt deadline in ms (default {@link DEFAULT_ATTEMPT_TIMEOUT_MS}). Must be finite and positive. */
  readonly attemptTimeoutMs?: number;
  /** Base backoff delay in ms before the first retry of an entry (default 250). */
  readonly backoffBaseMs?: number;
  /** Backoff delay ceiling in ms (default 8000). */
  readonly backoffMaxMs?: number;
  /** How long a rate-limited binding is parked before a later call retries it (default 30000 ms). */
  readonly cooldownMs?: number;
  /**
   * Optional single out-of-band credential refresh on an `auth` failure. Called at most once per
   * provider per chain instance; returning `true` grants exactly one more attempt at that entry,
   * `false`/absent makes the auth failure fatal. Never becomes a retry loop.
   */
  readonly onAuthError?: (provider: ProviderId) => boolean | Promise<boolean>;
  /**
   * Resolve a durable media `handle` to the in-flight {@link MediaSource} a specific provider's egress
   * needs (1.AF/D8, [ADR-0043](../../../docs/decisions/0043-media-egress-failover-rematerialization-ssrf.md)).
   * Host-injected (backed by `MediaStore.resolveForEgress`) so the **chain stays byte-free + platform-free**
   * — it calls a function, never holds a `MediaStore`. Before each attempted entry the chain re-materializes
   * every `handle` source in the request for that entry's provider (so the adapter only ever sees an
   * already-resolved source); a non-base64 provider ref is cached per `(provider, handle)` and re-materialized
   * on a cross-provider advance, a base64 source is never cached (the sidecar stays byte-free). Absent ⇒ a
   * `handle` source is sent to the adapter unchanged (no-op).
   */
  readonly resolveForEgress?: (
    handle: string,
    provider: ProviderId,
    binding?: string,
  ) => Promise<MediaSource>;
}

const retainedEntryFailures = new WeakMap<object, { readonly error: unknown }>();

/** Identity lookup never reflects on an arbitrary provider/host throwable. */
function retainedEntryFailure(error: unknown): { readonly error: unknown } | undefined {
  return (typeof error === 'object' && error !== null) || typeof error === 'function'
    ? retainedEntryFailures.get(error)
    : undefined;
}

/** Private invocation provenance, unwrapped before leaving the chain; no provider/retry authority. */
class RetainedWorkEntryError extends Error {
  constructor(original: unknown) {
    super('host work registration failed');
    this.name = 'RetainedWorkEntryError';
    retainedEntryFailures.set(this, { error: original });
  }
}

const DEFAULT_BACKOFF_BASE_MS = 250;
const DEFAULT_BACKOFF_MAX_MS = 8_000;
const DEFAULT_COOLDOWN_MS = 30_000;

/**
 * What a classified failure means for the chain.
 *
 * No longer a pure function of `LlmError.kind`: `'advance'` exists because *retry this entry* and *try a
 * different provider* stopped being one decision (ADR-0082 §9). A `protocol` violation must not be
 * re-attempted against the same implementation — it will break the grammar again — but before any content
 * has been shown there is nothing to lose by trying the next entry, and `'retryable'` would first burn this
 * entry's whole attempt budget on a provider we already know is broken.
 */
type Verdict = 'fatal' | 'retryable' | 'auth-refreshed' | 'advance';

/**
 * Strip every `reasoning` content part from a request's messages — a pure transform producing a new
 * request (the input is never mutated). Dropping the whole part removes its ephemeral `signature`
 * along with `text`/`redacted`; a message left with no content is dropped. Runs on a cross-provider
 * advance so a provider-signed reasoning block never crosses a provider boundary (ADR-0030).
 */
/**
 * Drop every `tool_call` continuation token from a request, keeping the calls themselves (ADR-0090).
 *
 * Separate from {@link stripReasoningParts} because the two answer different questions. A reasoning part is
 * DROPPED WHOLE on a provider boundary — its text is the provider's, and the next one has no use for it. A
 * `tool_call` must SURVIVE: the call and its result are the conversation the next model still needs, and
 * only the opaque token is meaningless (or, on Gemini, rejected) to it. Non-mutating, like its sibling; a
 * message never empties, so no adjacent-role merge is needed.
 */
export function stripToolCallSignatures(req: LlmRequest): LlmRequest {
  return {
    ...req,
    messages: req.messages.map((message) => ({
      ...message,
      content: message.content.map((part) =>
        part.type === 'tool_call' && part.signature !== undefined
          ? stripToolCallSignature(part)
          : part,
      ),
    })),
  };
}

/**
 * Drop a `tool_call`'s ephemeral continuation token, keeping every other field (ADR-0090).
 *
 * Rebuilt field-by-field rather than destructured-and-spread: with `exactOptionalPropertyTypes` an explicit
 * `undefined` is not the same as an ABSENT key, and both the durable parse and the Gemini replay test for
 * absence — so the token has to be genuinely gone, not merely undefined.
 */
function stripToolCallSignature(part: Extract<ContentPart, { type: 'tool_call' }>): ContentPart {
  return {
    type: 'tool_call',
    id: part.id,
    name: part.name,
    args: part.args,
    ...(part.providerExecuted === undefined ? {} : { providerExecuted: part.providerExecuted }),
  };
}

export function stripReasoningParts(req: LlmRequest): LlmRequest {
  const kept = req.messages
    .map((message) => ({
      ...message,
      content: message.content.filter((part) => part.type !== 'reasoning'),
    }))
    .filter((message) => message.content.length > 0);
  // Dropping a reasoning-only message can leave two adjacent same-role messages, which strict
  // providers (e.g. Anthropic) reject as a non-alternating sequence — so a failover meant to RESCUE
  // the turn would instead 400. Merge adjacent same-role messages to keep the request well-formed.
  // (A provider that additionally collapses distinct seam roles — Anthropic maps `tool`→user — owns
  // that provider-specific normalization in its adapter; this only guarantees the seam-level shape.)
  const messages: LlmMessage[] = [];
  for (const message of kept) {
    const previous = messages.at(-1);
    if (previous !== undefined && previous.role === message.role) {
      messages[messages.length - 1] = {
        ...previous,
        content: [...previous.content, ...message.content],
      };
    } else {
      messages.push(message);
    }
  }
  return { ...req, messages };
}

/**
 * Point a request at a chain entry's model AND strip a reasoning-effort tier the entry model does NOT support
 * ([ADR-0066](../../../docs/decisions/0066-normalized-reasoning-effort-control.md) §4). A failover to a
 * non-reasoning model must not carry the primary's tier: the provider would reject the unsupported parameter, and a
 * `400` on an unsupported param is fatal + non-retryable — so the whole remaining chain would abort rather than the
 * failover rescuing the turn. The per-model capability is the SAME {@link acceptedTiers} the host projects
 * to the engine gate, so the primary is gated at the engine and each fallback entry is re-gated here. Exported for
 * a focused unit test (like {@link stripReasoningParts}).
 */
export function withEntryModel(req: LlmRequest, model: string, provider?: LlmProvider): LlmRequest {
  const next: LlmRequest = { ...req, model };
  if (next.reasoningEffort === undefined) return next;

  // ADR-0071 §6: re-gate on the tiers the ENTRY MODEL ACCEPTS — not on whether it reasons.
  //
  // This used to ask `modelSupportsReasoning(model)`, a boolean, and that is how the primary bug reached the wire
  // through a failover: `claude-opus-4-8` accepts `max`, `claude-opus-4-5` does NOT (it publishes
  // ['low','medium','high']). Both "support reasoning", so the boolean kept the tier — and the fallback, whose
  // whole job is to RESCUE a failing turn, sent a value the rescue model rejects. A 400 on an unsupported param is
  // fatal and non-retryable, so the chain aborts instead: the failover kills the turn it exists to save.
  const reviewed =
    provider === undefined
      ? undefined
      : acceptsReviewedEffort(provider, model, next.reasoningEffort);
  if (reviewed ?? catalogAcceptsEffort(model, next.reasoningEffort)) return next;

  // The entry model rejects this tier — return it stripped. A fresh object (not a mutate-then-return of `next`)
  // so the two exit paths are demonstrably distinct values.
  const stripped: LlmRequest = { ...next };
  delete stripped.reasoningEffort;
  return stripped;
}

function catalogAcceptsEffort(
  model: string,
  effort: NonNullable<LlmRequest['reasoningEffort']>,
): boolean {
  const entry = catalogModel(model);
  return acceptedTiers(entry?.provider ?? 'openai', entry?.reasoning).has(effort);
}

/** The backoff delay before the `retryIndex`-th retry of an entry (0 = before the 2nd attempt). */
function backoffDelayMs(
  strategy: BackoffStrategy,
  retryIndex: number,
  baseMs: number,
  maxMs: number,
): number {
  const raw = strategy === 'exponential' ? baseMs * 2 ** retryIndex : baseMs * (retryIndex + 1);
  return Math.min(raw, maxMs);
}

/**
 * Strip `contentCommitted` from an error the CHAIN did not set it on.
 *
 * The field rides `LlmErrorSchema`, which is the type PROVIDERS construct and put in an `error` chunk — so
 * a provider could set it on a PRE-content failure and, through the fold above the chain, delete the node's
 * entire retry budget. A review measured it: adding the flag to a pre-content timeout dropped provider calls
 * from three to one. Fail-closed, so no money hazard — it silently removes transient-failure recovery.
 *
 * This is the trust-boundary class ADR-0082 §3 is written about: a rule enforced only inside implementations
 * we happen to own is a coincidence. Stripping on ingress makes {@link committed} the field's only writer,
 * which turns a convention into an invariant.
 */
function disown(error: LlmError): LlmError {
  if (error.contentCommitted === undefined) return Object.freeze(error);
  const rest = { ...error };
  delete rest.contentCommitted;
  return Object.freeze(rest);
}

/**
 * Mark a surfaced failure as having happened PAST the first content chunk
 * ([ADR-0082](../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md) §4).
 *
 * A separate field rather than an override of `retryable`, so `makeLlmError`'s invariant — retryability is a
 * pure function of `kind` — survives. A reader seeing `kind: 'timeout', retryable: false` could not tell a
 * deliberate suppression from a bug; `contentCommitted: true` says which and why.
 */
function committed(error: LlmError): LlmError {
  const result: LlmError = Object.freeze({ ...error, contentCommitted: true });
  copyScopedChargeUncertainty(error, result);
  return result;
}

/**
 * The same request under a different signal — the merged caller-or-deadline one.
 *
 * A copy, never a mutation: `entryReq` is reused across retries of the same entry, and rewriting its signal
 * in place would leave a disposed scope's signal attached to the next attempt.
 */
function withSignal(req: LlmRequest, signal: AbortSignalLike): LlmRequest {
  return withOwnedRequestSignal(req, signal);
}

/** A content chunk commits a stream — anything other than the terminal `stop`/`error` arms. */
function isContentChunk(chunk: StreamChunk): boolean {
  return chunk.type !== 'stop' && chunk.type !== 'error';
}

/** True when any message carries a durable `handle` media source needing egress re-materialization (D8). */
function hasHandleMedia(req: LlmRequest): boolean {
  return req.messages.some((message) =>
    message.content.some((part) => part.type === 'media' && part.source.kind === 'handle'),
  );
}

type CapturedChainRequest =
  | { readonly ok: true; readonly request: OwnedLlmRequest }
  | { readonly ok: false; readonly error: LlmError };

type SelectedChainRequest =
  | { readonly ok: true; readonly request: LlmRequest }
  | { readonly ok: false; readonly error: LlmError };

/** One quota per exact binding. A model switch alone cannot replenish a shared allowance. */
function bindingScope(entry: FallbackPlanEntry): string {
  const { provider } = entry;
  return JSON.stringify([
    provider.id,
    provider.attemptBinding,
    provider.customEndpoint === true,
    provider.officialProtocol,
  ]);
}

function targetScope(entry: FallbackPlanEntry): string {
  return JSON.stringify([bindingScope(entry), entry.model]);
}

const EXHAUSTED_QUOTA = new Set([
  'quota_exhausted',
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_usage_limit_exceeded',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded',
]);

/** An HTTP refusal can establish a safe next action. An empty display never can. */
export function dispatchedFailure(error: LlmError, custom: boolean): LlmError {
  const empty = error.usage === undefined || error.usage.kind === 'missing';
  if (error.status === 429 && error.code !== undefined && EXHAUSTED_QUOTA.has(error.code))
    return Object.freeze({
      ...error,
      kind: 'auth' as const,
      retryable: false,
      code: 'quota_exhausted',
    });
  if (empty && !custom && error.status === 429 && error.kind === 'rate_limit') return error;
  if (error.kind !== 'protocol' && !isRetryable(error.kind)) return error;
  return Object.freeze({
    ...error,
    kind: 'unknown' as const,
    retryable: false,
    code: 'outcome_unknown',
    message: 'The provider may have processed the request. Check usage before sending again.',
  });
}

function candidateFor(entry: FallbackPlanEntry): RequestCandidate {
  return {
    model: entry.model,
    provider: entry.provider.id,
    endpoint: entry.provider.customEndpoint === true ? 'custom' : 'official',
  };
}

function captureResolvedSource(source: MediaSource): MediaSource {
  const kind = source.kind;
  switch (kind) {
    case 'base64':
      return Object.freeze({ kind, data: source.data });
    case 'url':
      return Object.freeze({ kind, url: source.url });
    case 'handle':
      return Object.freeze({ kind, ref: source.ref });
  }
}

/** What one `generate` attempt produced. */
type GenerateAttempt =
  | { readonly status: 'success'; readonly result: LlmResult }
  | { readonly status: 'error'; readonly error: LlmError };

export class FallbackChain {
  orderedAssistantParts(parts: ContentPart[]): ContentPart[] {
    return this.#options.interaction?.orderedParts(parts) ?? parts;
  }

  static readonly #localToolRefusal = Symbol();
  static readonly #localBindingRefusal = Symbol();

  /** Only a local refusal establishes that the reviewed account changed before dispatch. */
  static isLocalBindingRefusal(error: LlmError): boolean {
    return error.cause === FallbackChain.#localBindingRefusal;
  }

  /** Upstream error codes alone cannot establish a pre-send refusal. */
  static isLocalToolRefusal(error: LlmError): boolean {
    return error.cause === FallbackChain.#localToolRefusal;
  }

  readonly #plan: readonly FallbackPlanEntry[];
  readonly #options: FallbackChainOptions;
  readonly #scopedSpending = new WeakMap<PreAttemptInfo, ScopedAttempt>();
  readonly #sleep: (ms: number, signal?: AbortSignalLike) => Promise<void>;
  readonly #attemptTimeoutMs: number;
  readonly #newAbortController: (() => AbortControllerLike) | undefined;
  readonly #setTimer: SetDeadlineTimer | undefined;
  readonly #now: () => number;
  readonly #backoffBaseMs: number;
  readonly #backoffMaxMs: number;
  readonly #cooldownMs: number;
  /** Per-binding cooldown expiry (ms), persisted across calls on this instance (rate-limit nuance). */
  readonly #cooldownUntil = new Map<string, number>();
  readonly #dispatches = new WeakSet<PreAttemptInfo>();
  // The media egress re-materialization sidecar (ADR-0043 §4, D7): a per-`(provider, handle)` cache of
  // NON-base64 resolved sources (a provider-hosted ref). It is byte-free (a base64 source is never cached),
  // never persisted/logged/checkpointed, and survives across generate/stream calls on this instance so a
  // multi-call tool loop reuses a provider ref instead of re-uploading; a cross-provider advance misses
  // the cache (a different key) and re-materializes, so a foreign provider's ref never crosses a boundary.
  readonly #egressSidecar = new Map<string, MediaSource>();
  #mediaRecipient: FallbackPlanEntry | undefined;
  // The cross-CALL reasoning strip latch (ADR-0039). Unlike the per-call `ChainRun.#lastProvider`,
  // this survives across generate/stream calls so a multi-turn tool loop on ONE chain instance strips
  // a prior provider's signed reasoning before it can reach a different provider's next call. A chain
  // instance is **single-flight by contract** — one node execution's *sequential* tool loop; concurrent
  // generate/stream on the same instance would race this latch, so concurrent agent vertices each get
  // their own chain (the AgentRunner builds one per node execution — ADR-0038).
  #lastProviderAcrossCalls: string | undefined;
  /** Providers whose one-shot auth refresh has already been spent on this instance. */
  readonly #authRefreshed = new Set<string>();
  /** A provider id to attribute an all-skipped synthetic error to (the last plan entry's). */
  readonly #exhaustedProvider: ProviderId;

  constructor(plan: readonly FallbackPlanEntry[], options: FallbackChainOptions) {
    const lastEntry = plan.at(-1);
    if (lastEntry === undefined) {
      // A wiring invariant, not a provider failure: the engine always supplies at least the primary.
      throw new Error('FallbackChain requires at least one plan entry');
    }
    for (const planEntry of plan) {
      // The engine derives each budget from a schema-validated `retry.max` / `max_attempts`; guard
      // here too so a miswired plan fails loudly rather than silently skipping an entry with no
      // emitted attempt (which would violate the "visible, never a silent provider switch" rule).
      if (!Number.isInteger(planEntry.maxAttempts) || planEntry.maxAttempts < 1) {
        throw new Error('FallbackChain plan entry requires a positive integer maxAttempts');
      }
    }
    this.#exhaustedProvider = lastEntry.provider.id;
    this.#plan = plan;
    this.#options = options;
    this.#sleep = options.sleep;
    this.#now = options.now ?? Date.now;
    this.#backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
    this.#backoffMaxMs = options.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS;
    this.#cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    // **Both or neither** (ADR-0082 §6). Half a deadline is not a smaller guarantee, it is none — so a
    // chain given only one primitive keeps the old unbounded behaviour rather than pretending.
    const timeoutMs = options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      // A configuration error, refused at construction. There is no "disabled" value: unbounded is the
      // state this removes, and a flag restoring it would restore the defect.
      throw new Error(
        `attemptTimeoutMs must be a finite positive number of milliseconds (got ${String(timeoutMs)})`,
      );
    }
    this.#attemptTimeoutMs = timeoutMs;
    this.#newAbortController = options.newAbortController;
    this.#setTimer = options.setTimer;
  }

  #captureRequest(request: LlmRequest): CapturedChainRequest {
    try {
      return { ok: true, request: ownLlmRequest(request, this.#plan.map(candidateFor)) };
    } catch (error) {
      return { ok: false, error: this.#errorOf(error, this.#firstEntry().provider.id) };
    }
  }

  #firstEntry(): FallbackPlanEntry {
    const entry = this.#plan[0];
    if (entry === undefined) throw new Error('FallbackChain requires at least one plan entry');
    return entry;
  }

  #captureFailureRecord(): InternalAttemptRecord {
    const entry = this.#firstEntry();
    return {
      attemptNumber: 1,
      contentReceived: false,
      providerInvoked: false,
      customEndpoint: entry.provider.customEndpoint === true,
      provider: entry.provider.id,
      model: entry.model,
      outcome: 'failed',
    };
  }

  #beginEntry(entry: FallbackPlanEntry, run: ChainRun): SelectedChainRequest {
    try {
      const selected = run.beginEntry(entry);
      const request =
        this.#options.withholdPrimaryEffort === true &&
        entry === this.#firstEntry() &&
        selected.reasoningEffort !== undefined
          ? withoutOwnedRequestEffort(selected)
          : selected;
      const omitCache =
        request.cache?.enabled === true &&
        !canUseExplicitPromptCache(candidateFor(entry), this.#options.cachePricing);
      return { ok: true, request: omitCache ? withoutOwnedRequestCache(request) : request };
    } catch (error) {
      return { ok: false, error: this.#errorOf(error, entry.provider.id) };
    }
  }

  /**
   * Run the chain for a non-streaming request. Returns the first entry's `LlmResult`; throws an
   * `LlmProviderError` carrying the classified `LlmError` once the chain is exhausted or a fatal
   * error stops it. Each attempt is reported via `onAttempt`; per-attempt usage is recorded against
   * that attempt's model so cost stays accurate across a failover.
   */
  async generate(request: LlmRequest): Promise<LlmResult> {
    const captured = this.#captureRequest(request);
    if (!captured.ok) {
      throw new LlmProviderError(this.#emitFailure(this.#captureFailureRecord(), captured.error));
    }
    const req = captured.request;
    const run = new ChainRun(req, this.#lastProviderAcrossCalls);
    // Why every skip's reason is kept: when the whole plan is skipped there is no provider error to report,
    // and the synthesized one is the only thing the user sees (`CR-51` — see `#exhaustedError`).
    const skipped: string[] = [];
    try {
      for (const entry of this.#plan) {
        this.#throwIfAborted(req, entry.provider.id);
        const skip = this.#skipReason(entry, run);
        if (skip !== undefined) {
          skipped.push(skip);
          this.#emit(run.next(entry, { outcome: 'skipped', skipReason: skip }));
          continue;
        }
        const selected = this.#beginEntry(entry, run);
        if (!selected.ok) {
          throw new LlmProviderError(this.#emitFailure(run.next(entry), selected.error));
        }
        const materialized = await this.#materializeForEntry(entry, selected.request, run);
        if (materialized === undefined) {
          continue; // a failed media re-materialization advances to the next provider (retryable-advance)
        }
        const result = await this.#runEntryGenerate(entry, materialized, req, run);
        if (result !== undefined) {
          return result;
        }
      }
      throw new LlmProviderError(run.lastError ?? this.#exhaustedError(skipped));
    } finally {
      this.#lastProviderAcrossCalls = run.lastIssuer; // fold the call's latch back for the next call
    }
  }

  /**
   * Run one entry's attempt budget (+ any auth bonus) on the non-streaming path. Returns the result
   * on success, or `undefined` to advance to the next entry; throws `LlmProviderError` on a fatal
   * classification (which stops the whole chain).
   */
  async #runEntryGenerate(
    entry: FallbackPlanEntry,
    entryReq: LlmRequest,
    req: OwnedLlmRequest,
    run: ChainRun,
  ): Promise<LlmResult | undefined> {
    const budget = entry.maxAttempts;
    let bonus = 0; // one extra attempt granted by a successful auth refresh (never the retry loop)
    for (let attempt = 1; attempt <= budget + bonus; attempt += 1) {
      this.#throwIfAborted(req, entry.provider.id);
      const outcome = await this.#runGenerateAttempt(entry, entryReq, run, () => {
        if (attempt >= budget + bonus) return false;
        attempt++;
        return true;
      });
      if (outcome.status === 'success') {
        this.#cooldownUntil.delete(bindingScope(entry));
        return outcome.result;
      }
      run.lastError = outcome.error;
      const verdict = await this.#afterFailure(run, entry, outcome.error, req);
      if (typeof verdict !== 'string') throw new LlmProviderError(verdict);
      if (verdict === 'fatal') {
        throw new LlmProviderError(outcome.error);
      }
      if (verdict === 'advance') {
        return undefined; // this entry is unusable — do not spend its remaining attempts on it
      }
      if (verdict === 'auth-refreshed') {
        bonus += 1; // +1 attempt ON TOP of the configured budget; retry now (a fresh credential)
        continue;
      }
      if (attempt < budget + bonus) {
        await this.#backoff(entry, attempt - 1, req, outcome.error);
      }
    }
    return undefined; // budget exhausted → advance to the next entry
  }

  /**
   * Run the chain for a streaming request. Yields the surviving provider's chunks. Failover is only
   * attempted **before** the first content chunk is forwarded; once content has been emitted, a
   * later error chunk is surfaced to the consumer (1.S node-retry) rather than re-issued. Like the
   * seam's `stream`, a terminal failure is surfaced as an `error` chunk, not a throw.
   */
  stream(request: LlmRequest): AsyncIterable<StreamChunk> {
    // Async-generator bodies start on first next(). Own caller data now, before that handoff.
    const captured = this.#captureRequest(request);
    return retiringStream((setWork) => this.#streamOwned(captured, setWork));
  }

  async *#streamOwned(
    captured: CapturedChainRequest,
    setWork: (work: ProviderInvocationWork) => void,
  ): AsyncGenerator<StreamChunk, void, unknown> {
    if (!captured.ok) {
      yield {
        type: 'error',
        error: this.#emitFailure(this.#captureFailureRecord(), captured.error),
      };
      return;
    }
    const req = captured.request;
    const run = new ChainRun(req, this.#lastProviderAcrossCalls);
    // See the `generate` twin: a wholly-skipped plan has no provider error, so the reasons ARE the report.
    const skipped: string[] = [];
    try {
      for (const entry of this.#plan) {
        if (this.#aborted(req)) {
          yield { type: 'error', error: this.#cancelledError(entry.provider.id) };
          return;
        }
        const skip = this.#skipReason(entry, run, { streaming: true });
        if (skip !== undefined) {
          skipped.push(skip);
          this.#emit(run.next(entry, { outcome: 'skipped', skipReason: skip }));
          continue;
        }
        const selected = this.#beginEntry(entry, run);
        if (!selected.ok) {
          yield { type: 'error', error: this.#emitFailure(run.next(entry), selected.error) };
          return;
        }
        const materialized = await this.#materializeForEntry(entry, selected.request, run);
        if (materialized === undefined) {
          continue; // a failed media re-materialization advances to the next provider (retryable-advance)
        }
        const action = yield* this.#runEntryStream(entry, materialized, req, run, setWork);
        if (action === 'done') {
          return;
        }
      }
      yield { type: 'error', error: run.lastError ?? this.#exhaustedError(skipped) };
    } finally {
      this.#lastProviderAcrossCalls = run.lastIssuer; // fold the call's latch back for the next call
    }
  }

  /**
   * Run one entry's attempt budget (+ any auth bonus) on the streaming path. Yields the surviving
   * provider's chunks; returns `'done'` when the stream is complete (a success, a committed/surfaced
   * failure, a fatal pre-content stop, or a cancellation) or `'advance'` to try the next entry.
   */
  async *#runEntryStream(
    entry: FallbackPlanEntry,
    entryReq: LlmRequest,
    req: OwnedLlmRequest,
    run: ChainRun,
    setWork: (work: ProviderInvocationWork) => void,
  ): AsyncGenerator<StreamChunk, 'done' | 'advance'> {
    const budget = entry.maxAttempts;
    let bonus = 0; // one extra attempt granted by a successful auth refresh (never the retry loop)
    for (let attempt = 1; attempt <= budget + bonus; attempt += 1) {
      if (this.#aborted(req)) {
        yield { type: 'error', error: this.#cancelledError(entry.provider.id) };
        return 'done';
      }
      const record = run.next(entry);
      const attemptState: StreamAttemptState = { committed: false };
      const failure = yield* this.#runStreamAttempt(
        entry,
        entryReq,
        record,
        attemptState,
        setWork,
        () => {
          if (attempt >= budget + bonus) return false;
          attempt++;
          return true;
        },
      );
      if (attemptState.committed) {
        return 'done'; // content forwarded — any later failure was surfaced inside the attempt
      }
      if (failure === undefined) {
        return 'done'; // a clean, content-free completion (e.g. a bare `stop`) — success emitted
      }
      run.lastError = failure;
      const verdict = await this.#afterFailure(run, entry, failure, req);
      if (typeof verdict !== 'string') {
        yield { type: 'error', error: verdict };
        return 'done';
      }
      if (verdict === 'fatal') {
        yield { type: 'error', error: failure };
        return 'done';
      }
      if (verdict === 'advance') {
        // `run.lastError` is already set above, so an exhausted chain surfaces the real `protocol` cause.
        return 'advance'; // …without spending this entry's remaining attempts on a provider we know is broken
      }
      if (verdict === 'auth-refreshed') {
        bonus += 1; // +1 attempt ON TOP of the configured budget; retry now (a fresh credential)
        continue;
      }
      if (attempt < budget + bonus) {
        await this.#backoff(entry, attempt - 1, req, failure);
      }
    }
    return 'advance'; // budget exhausted → try the next entry
  }

  /** Execute one `generate` attempt and report it; returns the success/error outcome. */
  async #runGenerateAttempt(
    entry: FallbackPlanEntry,
    entryReq: LlmRequest,
    run: ChainRun,
    claimRepair: () => boolean,
  ): Promise<GenerateAttempt> {
    let record = run.next(entry);
    // The deadline covers THIS arm too, and a review caught it not doing so. ADR-0082's §5 opens with
    // `generate(): Promise<LlmResult> { return new Promise(() => {}) }` as its motivating hang, and §12.10
    // makes it the first acceptance criterion — yet the wiring landed on `stream()` only. The gap was live:
    // `agent-turn.ts` routes an inline media-out turn (ADR-0046) through `chain.generate()`, so a hung
    // provider on that path waited forever on every surface.
    let deadline: DeadlineScope | undefined;
    let cleanupFailure: { readonly error: unknown } | undefined;
    const disposeDeadline = (): void => {
      try {
        deadline?.dispose();
      } catch (error) {
        cleanupFailure ??= { error };
      }
    };
    let invocation: ProviderInvocationWork | undefined;
    let primaryClosed = false;
    let nativeBoundaryFailure: NativeBoundaryFailure | undefined;
    let providerSucceeded = false;
    let lateReceipt = false;
    const usageReceipt = new UsageReceipt((usage) => this.#settleLateReceipt(record, usage));
    let knownUsage: UsageEvidence | undefined;
    let projection: GeneratedResultProjection | undefined;
    let captureFailure: { readonly error: unknown } | undefined;
    let generatedObserved = false;
    const observeGenerated = (result: LlmResult): void => {
      if (generatedObserved) return;
      generatedObserved = true;
      try {
        knownUsage = ownUsageEvidence(result.usage);
        projection = captureGeneratedResult(result, knownUsage);
      } catch (error) {
        captureFailure = { error };
      }
    };
    let retentionFailure: { readonly error: unknown } | undefined;
    let outcome: GenerateAttempt;
    try {
      const plan = outputCapPlanForRequest(
        entryReq,
        entry.provider.id,
        record.customEndpoint ? 'custom' : 'official',
      );
      const scoped = hasScopedSpending(entry.provider)
        ? prepareScopedSpend(entry.provider, entryReq, plan, this.#options.scopedSpendOwner)
        : undefined;
      const info: PreAttemptInfo = Object.freeze({
        ...plan,
        outputCapPlan: plan,
        ...(scoped === undefined ? {} : { scopedSpend: scoped.quote.estimate }),
        ...(entryReq.cache?.enabled === true ? { cacheWritePossible: true as const } : {}),
      });
      if (scoped !== undefined) this.#scopedSpending.set(info, scoped);
      record = { ...record, preAttemptInfo: info };
      await this.#options.preAttempt?.(info, entryReq);
      const coverage = await this.#options.beginUsageInvocation?.(info);
      if (coverage !== undefined) record = { ...record, invocation: coverage };
      const key = await this.#resolveKey(entry.provider.id, entryReq);
      // Lookup and the first usage reservation both allow the operator to pause.
      for (
        let wait = this.#dispatchHold(entry.provider.id, entryReq.signal);
        wait;
        wait = this.#dispatchHold(entry.provider.id, entryReq.signal)
      ) {
        await wait;
        this.#throwIfAborted(entryReq, entry.provider.id);
      }
      // **Re-check the caller AFTER credential resolution, BEFORE the seam call.** `#resolveKey` is I/O — a
      // keychain read, and in Phase 2 a network one — so a cancel landing inside it used to be invisible
      // here: the provider was invoked, the deadline opened afterwards latched an already-aborted caller,
      // and `race()` reported `cancelled` for a request that had nonetheless gone out. A cancelled run must
      // not produce provider traffic, let alone a charge.
      if (this.#aborted(entryReq)) {
        throw new LlmProviderError(this.#cancelledError(entry.provider.id));
      }
      deadline = this.#openDeadline(entryReq);
      // eslint-disable-next-line @typescript-eslint/unbound-method -- Keep method identity, then bind before calling.
      const method = entry.provider.generate;
      const generate = method.bind(entry.provider);
      const request = deadline === undefined ? entryReq : withSignal(entryReq, deadline.signal);
      const observeInvocation = this.#observeInvocation(info, request, () => primaryClosed);
      const tracksDispatch = requiresConfirmedOutcome(method);
      const reportsNative = reportsNativeInvocation(method);
      if (this.#aborted(entryReq)) {
        throw new LlmProviderError(this.#cancelledError(entry.provider.id));
      }
      const call = this.#retainWork(() => {
        invocation = this.#openInvocation(request);
        // Registration is a synchronous host boundary and may cancel or expire this attempt.
        this.#throwIfAborted(entryReq, entry.provider.id);
        if (this.#aborted(request))
          throw new LlmProviderError(this.#classifyDeadline(deadline, entry.provider.id));
        this.#assertCurrentRequest(request, info.provider);
        this.#options.interaction?.enter(request, entry.provider);
        if (!tracksDispatch) record = { ...record, providerInvoked: true };
        return this.#callProvider(reportsNative ? undefined : observeInvocation, () =>
          generate(
            request,
            key,
            this.#invocationOptions(
              invocation,
              info,
              () => record,
              (next) => {
                record = next;
              },
              () => primaryClosed,
              () => {
                if (primaryClosed || this.#aborted(request))
                  throw new LlmProviderError(this.#classifyDeadline(deadline, entry.provider.id));
              },
              (failure) => {
                nativeBoundaryFailure = failure;
              },
              claimRepair,
              request,
              entry.provider,
              key,
              reportsNative ? observeInvocation : undefined,
              tracksDispatch,
              deadline,
            ),
          ),
        );
      });
      if (record.invocation !== undefined) {
        const receipt = this.#retainWork(() =>
          call.then(
            (result) => {
              observeGenerated(result);
              usageReceipt.observe(() => {
                if (knownUsage === undefined && captureFailure !== undefined)
                  throw captureFailure.error;
                return knownUsage;
              });
            },
            (error: unknown) => {
              usageReceipt.observe(() => this.#errorOf(error, entry.provider.id).usage);
            },
          ),
        );
        void receipt.catch(() => undefined);
      }
      // A deadline before the response still needs dispatch evidence to determine the outcome.
      const raced = deadline === undefined ? undefined : await deadline.race(call);
      if (raced?.outcome === 'deadline') {
        if (record.providerInvoked && record.invocation !== undefined) {
          lateReceipt = true;
          record = { ...record, receiptPending: true };
        }
        throw new LlmProviderError(
          this.#classifyDeadline(
            deadline,
            entry.provider.id,
            tracksDispatch && record.providerInvoked,
          ),
        );
      }
      outcome = { status: 'success', result: raced === undefined ? await call : raced.value };
      providerSucceeded = true;
      // Retirement invokes caller code synchronously. Own quantities and output before that boundary,
      // but defer capture faults so the normal post-provider path still charges known valid usage.
      observeGenerated(outcome.result);
    } catch (err) {
      if (nativeBoundaryFailure?.kind === 'observer') throw nativeBoundaryFailure.error;
      retentionFailure = retainedEntryFailure(err);
      const error =
        nativeBoundaryFailure?.kind === 'accounting'
          ? nativeBoundaryFailure.error
          : retentionFailure === undefined
            ? this.#abortAware(
                this.#errorOf(
                  nativeBoundaryFailure === undefined ? err : nativeBoundaryFailure.error,
                  entry.provider.id,
                ),
                entryReq,
                entry.provider.id,
              )
            : this.#retentionError(entry.provider.id, retentionFailure.error);
      outcome = { status: 'error', error };
    } finally {
      primaryClosed = true;
      // A successful response must be owned before another custom host callback can mutate it.
      // Failed provider/admission paths still dispose even if diagnostic normalization throws.
      try {
        invocation?.retire();
      } catch (error) {
        cleanupFailure = { error };
      }
      if (!providerSucceeded) disposeDeadline();
    }
    // All observers run outside the provider catch, including abort/deadline/failure observations.
    if (outcome.status === 'error') {
      // Native predecessor accounting already delivered its sole record before refusing repair.
      if (nativeBoundaryFailure?.kind === 'accounting') return outcome;
      // A cleanup fault is secondary to an existing provider/admission failure. Preserve its
      // original diagnosis, refusal proof and attempt observation instead of replacing them.
      // A failed generated response may carry real usage (native context-window stop).
      // Only quantity-bearing usage from an invoked provider is processed-response evidence.
      // Explicit missing evidence, like omission, says nothing about content processing. A typed
      // host-hook exception cannot establish it; provider-supplied commitment is disowned.
      const received =
        record.providerInvoked &&
        outcome.error.usage !== undefined &&
        outcome.error.usage.kind !== 'missing'
          ? { ...record, contentReceived: true }
          : record;
      const error = this.#emitFailureAndActivateReceipt(
        received,
        outcome.error,
        lateReceipt ? usageReceipt : undefined,
      );
      if (retentionFailure !== undefined) throw retentionFailure.error;
      return { status: 'error', error: received.contentReceived ? committed(error) : error };
    }
    // A returned generation, even empty, was processed. Guard accounting separately from the
    // provider attempt so a tracker/observer cannot forge a refundable HTTP refusal or cause retries.
    const receivedRecord = { ...record, contentReceived: true };
    let usage: UsageEvidence | undefined;
    let folded: FoldedUsage | undefined;
    let captured: LlmResult;
    try {
      usage = knownUsage;
      folded = knownUsage === undefined ? { unpriced: false } : this.#foldUsage(record, knownUsage);
      if (captureFailure !== undefined) throw captureFailure.error;
      if (projection === undefined) throw new Error('generated response capture is missing');
      if (!projection.ok) throw projection.error;
      captured = projection.result;
    } catch (cause) {
      disposeDeadline();
      const error = Object.freeze(
        makeLlmError({
          provider: entry.provider.id,
          kind: 'unknown',
          message:
            folded === undefined
              ? 'cost accounting failed after a successful generated attempt'
              : 'generated result access failed after provider completion',
          cause,
        }),
      );
      this.#emit({
        ...receivedRecord,
        ...(knownUsage === undefined
          ? {}
          : {
              usage: knownUsage,
              ...(folded === undefined || folded.unpriced ? { priced: false } : {}),
              ...(folded?.cost === undefined ? {} : { cost: folded.cost }),
            }),
        outcome: 'failed',
        error,
      });
      return { status: 'error', error };
    }
    disposeDeadline();
    // The observer is consumer code: its exception propagates once, outside the provider catch.
    if (cleanupFailure !== undefined) {
      const error = this.#attemptCleanupError(entry.provider.id, cleanupFailure.error);
      this.#emit({
        ...receivedRecord,
        ...(knownUsage === undefined
          ? {}
          : {
              usage: knownUsage,
              ...(folded.unpriced ? { priced: false } : {}),
              ...(folded.cost === undefined ? {} : { cost: folded.cost }),
            }),
        outcome: 'failed',
        error,
      });
      return { status: 'error', error };
    }
    if (usage === undefined) this.#emit({ ...receivedRecord, outcome: 'succeeded' });
    else this.#emitFolded(receivedRecord, usage, folded);
    return {
      status: 'success',
      result: captured,
    };
  }

  /**
   * Execute one `stream` attempt: forward every chunk, flip `state.committed` on the first content
   * chunk, and surface a post-content failure inline (no failover). Returns the pre-content failure
   * to fail over on, or `undefined` if the stream completed (a success was already emitted, or a
   * post-content failure was surfaced).
   */
  /**
   * How a failed stream attempt LEAVES — the one decision the three failure sites share.
   *
   * Committed means content already reached the caller, so the failure is SURFACED as an `error` chunk and
   * the chain reports no failover candidate. The `committed()` stamp goes on here, on the way out, because
   * this is the moment the fact becomes the node layer's problem
   * ([ADR-0082](../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md) §4):
   * the chain already refuses to fail over, and without the stamp that refusal stopped at the chain and
   * `#shouldRetry` re-dispatched a call that had already produced output.
   *
   * Uncommitted, the error is RETURNED instead, and the caller decides whether to fail over.
   *
   * Spliced with `yield*`, so the caller's `return yield* …` both forwards the chunk and adopts the return
   * value — the three sites were byte-identical, which is how the `committed()` stamp came to be missing
   * from one of them once already.
   */
  // A SYNC generator: nothing here awaits, and an async one would only add a microtask hop between the
  // emit and the surfaced chunk. An async generator delegates to it with `yield*` unchanged.
  *#failAttempt(
    record: InternalAttemptRecord,
    error: LlmError,
    state: StreamAttemptState,
    receipt?: UsageReceipt,
  ): Generator<StreamChunk, LlmError | undefined> {
    error = this.#emitFailureAndActivateReceipt(
      { ...record, contentReceived: state.committed },
      error,
      receipt,
    );
    if (state.committed) {
      yield { type: 'error', error: committed(error) };
      return undefined;
    }
    return error;
  }

  /** Primary observation cannot strand a registered receipt or lose precedence to its callback. */
  #emitFailureAndActivateReceipt(
    record: InternalAttemptRecord,
    diagnostic: LlmError,
    receipt?: UsageReceipt,
  ): LlmError {
    let error: LlmError;
    try {
      error = this.#emitFailure(record, diagnostic);
    } catch (primary) {
      try {
        receipt?.activate();
      } catch (secondary) {
        // An already observed receipt settles synchronously. Preserve the original opaque observer
        // throwable, but expose this independent settlement fault to the host's money-health latch.
        try {
          this.#options.onAccountingFailure?.(secondary);
        } catch {
          // Even a failing diagnostic sink remains subordinate to the established observer failure.
          throw primary;
        }
      }
      throw primary;
    }
    // With no primary observer failure, the receipt's exact failure still propagates normally.
    receipt?.activate();
    return error;
  }

  /** Account invoked-provider evidence before observation; local diagnostics cannot invent usage. */
  #emitFailure(
    record: InternalAttemptRecord,
    diagnostic: LlmError,
    accountingFailed?: (error: LlmError) => void,
  ): LlmError {
    if (!record.providerInvoked) {
      // This catch also handles admission, credentials and host setup. Even a genuine provider
      // error class thrown there is not evidence of usage from this attempt. Strip its quantities
      // before pricing, observation and surfacing, while retaining diagnosis and private cause.
      const localDiagnostic = { ...diagnostic };
      delete localDiagnostic.usage;
      diagnostic = Object.freeze(localDiagnostic);
    }
    const info = record.preAttemptInfo;
    if (info !== undefined && this.#dispatches.has(info))
      diagnostic = dispatchedFailure(diagnostic, record.customEndpoint);
    const scoped = info === undefined ? undefined : this.#scopedSpending.get(info);
    // A cancelled stream can still be suspended at a text yield. Settle its
    // delivered receipt before pricing the attempt, without another read.
    // A pending read can still deliver a conflicting footer before it settles.
    if (record.providerInvoked && !record.receiptPending) scoped?.finishDelivered?.();
    if (
      record.providerInvoked &&
      diagnostic.kind !== 'cancelled' &&
      info?.scopedSpend !== undefined &&
      info.scopedSpend.providerManaged !== true &&
      scoped?.receipt?.kind !== 'settled'
    ) {
      diagnostic = scopeUncertain(
        record.provider,
        scoped?.refusalStatus,
        diagnostic.usage,
        info.scopedSpend,
      ).llmError;
    }
    let error =
      record.customEndpoint && diagnostic.kind === 'context_overflow'
        ? Object.freeze({ ...diagnostic, kind: 'bad_request' as const, retryable: false })
        : diagnostic;
    let usage: UsageEvidence | undefined;
    let folded: FoldedUsage | undefined;
    try {
      if (error.usage !== undefined) {
        usage = ownUsageEvidence(error.usage);
        folded = this.#foldUsage(record, usage);
      }
    } catch (cause) {
      error = Object.freeze({
        ...makeLlmError({
          provider: record.provider,
          kind: 'unknown',
          message: 'cost accounting failed after a failed provider response',
          cause,
        }),
        ...(usage === undefined ? {} : { usage }),
      });
      accountingFailed?.(error);
    }
    // The observer is outside the accounting catch, and its exact exception escapes once.
    this.#emit({
      ...record,
      outcome: 'failed',
      error,
      ...(usage === undefined
        ? {}
        : {
            usage,
            ...(folded === undefined || folded.unpriced ? { priced: false as const } : {}),
            ...(folded?.cost === undefined ? {} : { cost: folded.cost }),
          }),
    });
    return error;
  }

  async *#runStreamAttempt(
    entry: FallbackPlanEntry,
    entryReq: LlmRequest,
    record: InternalAttemptRecord,
    state: StreamAttemptState,
    setWork: (work: ProviderInvocationWork) => void,
    claimRepair: () => boolean,
  ): AsyncGenerator<StreamChunk, LlmError | undefined> {
    let usage: UsageEvidence | undefined;
    // A native terminal can precede another footer. Keep its evidence for consumer return,
    // but only the grammar can finish a read that was already in flight (ADR-0104).
    let nativeReceipt: UsageEvidence | undefined;
    let lateReceipt: UsageReceipt | undefined;
    let failure: LlmError | undefined;
    let retentionFailure: { readonly error: unknown } | undefined;
    let cleanupFailure: { readonly error: unknown } | undefined;
    // Declared outside the `try` so the `finally` can dispose it on EVERY exit path — including success,
    // which is the one most likely to forget. A leaked timer holds the process awake, which on a CLI is a
    // hang the user cannot explain.
    let deadline: DeadlineScope | undefined;
    // Declared beside `deadline`, and for the same reason: the `finally` has to be able to close it on
    // EVERY exit, and a `let` inside the `try` would not be in scope there.
    let iterator: AsyncIterator<StreamChunk> | undefined;
    let invocation: ProviderInvocationWork | undefined;
    let primaryClosed = false;
    let attemptExited = false;
    let nativeBoundaryFailure: NativeBoundaryFailure | undefined;
    try {
      const plan = outputCapPlanForRequest(
        entryReq,
        entry.provider.id,
        record.customEndpoint ? 'custom' : 'official',
      );
      const scoped = hasScopedSpending(entry.provider)
        ? prepareScopedSpend(entry.provider, entryReq, plan, this.#options.scopedSpendOwner)
        : undefined;
      const info: PreAttemptInfo = Object.freeze({
        ...plan,
        outputCapPlan: plan,
        ...(scoped === undefined ? {} : { scopedSpend: scoped.quote.estimate }),
        ...(entryReq.cache?.enabled === true ? { cacheWritePossible: true as const } : {}),
      });
      if (scoped !== undefined) this.#scopedSpending.set(info, scoped);
      record = { ...record, preAttemptInfo: info };
      await this.#options.preAttempt?.(info, entryReq);
      const coverage = await this.#options.beginUsageInvocation?.(info);
      if (coverage !== undefined) record = { ...record, invocation: coverage };
      const key = await this.#resolveKey(entry.provider.id, entryReq);
      // Lookup and the first usage reservation both allow the operator to pause.
      for (
        let wait = this.#dispatchHold(entry.provider.id, entryReq.signal);
        wait;
        wait = this.#dispatchHold(entry.provider.id, entryReq.signal)
      ) {
        await wait;
        this.#throwIfAborted(entryReq, entry.provider.id);
      }
      // **Re-check the caller AFTER credential resolution, BEFORE the seam call.** `#resolveKey` is I/O — a
      // keychain read, and in Phase 2 a network one — so a cancel landing inside it used to be invisible
      // here: the provider was invoked, the deadline opened afterwards latched an already-aborted caller,
      // and `race()` reported `cancelled` for a request that had nonetheless gone out. A cancelled run must
      // not produce provider traffic, let alone a charge.
      if (this.#aborted(entryReq)) {
        throw new LlmProviderError(this.#cancelledError(entry.provider.id));
      }
      // **The grammar is verified HERE, where the seam is crossed** (ADR-0082 §3). The audited adapters
      // already detect a truncated stream and keep doing so — better-attributed, since an adapter knows it
      // was reading SSE — but the chain accepts ANY `LLMProvider`: a cassette, a test double, and in Phase 2
      // a managed gateway. A rule enforced only inside implementations we happen to own is a coincidence.
      deadline = this.#openDeadline(entryReq);
      // eslint-disable-next-line @typescript-eslint/unbound-method -- Keep method identity, then bind before calling.
      const method = entry.provider.stream;
      const stream = method.bind(entry.provider);
      const request = deadline === undefined ? entryReq : withSignal(entryReq, deadline.signal);
      const observeInvocation = this.#observeInvocation(info, request, () => primaryClosed);
      const tracksDispatch = requiresConfirmedOutcome(method);
      const reportsNative = reportsNativeInvocation(method);
      if (this.#aborted(entryReq)) {
        throw new LlmProviderError(this.#cancelledError(entry.provider.id));
      }
      // Enter the first raw read before even constructing the provider's stream. A seam may begin
      // work synchronously in stream(), so a refused lifetime entry must still prove no invocation.
      const openIterator = (): AsyncIterator<StreamChunk> => {
        if (iterator !== undefined) return iterator;
        invocation = this.#openInvocation(request);
        if (invocation !== undefined) setWork(invocation);
        this.#throwIfAborted(entryReq, entry.provider.id);
        if (this.#aborted(request))
          throw new LlmProviderError(this.#classifyDeadline(deadline, entry.provider.id));
        this.#assertCurrentRequest(request, info.provider);
        this.#options.interaction?.enter(request, entry.provider);
        if (!tracksDispatch) record = { ...record, providerInvoked: true };
        const source = this.#callProvider(reportsNative ? undefined : observeInvocation, () =>
          stream(
            request,
            key,
            this.#invocationOptions(
              invocation,
              info,
              () => record,
              (next) => {
                record = next;
              },
              () => primaryClosed,
              () => {
                if (primaryClosed || this.#aborted(request))
                  throw new LlmProviderError(this.#classifyDeadline(deadline, entry.provider.id));
              },
              (failure) => {
                nativeBoundaryFailure = failure;
              },
              claimRepair,
              request,
              entry.provider,
              key,
              reportsNative ? observeInvocation : undefined,
              tracksDispatch,
              deadline,
              reportsNative
                ? (receipt) => {
                    nativeReceipt = ownUsageEvidence(receipt);
                  }
                : undefined,
            ),
          ),
        );
        const verified = verifyStreamGrammar(
          invocation === undefined ? source : invocation.ownIterator(source),
          entry.provider.id,
          entry.model,
          (observed) => {
            usage = observed;
          },
        );
        iterator = verified[Symbol.asyncIterator]();
        return iterator;
      };
      // Manual iteration, not `for await`: every `next()` is raced against the ABSOLUTE deadline. A
      // `for await` can only be bounded by a signal, and a signal is a request the provider may ignore.
      for (;;) {
        const readReceipt = new UsageReceipt((observed) =>
          this.#settleLateReceipt(record, observed),
        );
        const step = await this.#raceStep(
          openIterator,
          deadline,
          this.#options.beginUsageInvocation === undefined
            ? undefined
            : (failure) => {
                readReceipt.observe(
                  () =>
                    usage ??
                    (failure === undefined
                      ? undefined
                      : this.#errorOf(failure.error, entry.provider.id).usage) ??
                    nativeReceipt,
                );
              },
        );
        if (step.kind === 'timeout') {
          // Request teardown immediately, followed by the independently
          // retained return in finally (ADR-0103). Only close an acquired
          // iterator. Retrying construction after a throw can orphan the
          // first invocation when a deadline wins the race.
          this.#closeIterator(iterator);
          // Without an invocation identity there is no safe late correction.
          // An adapter footer can still be contradicted by the outstanding
          // read. Only the verified stream can make that count final.
          // A fully buffered response can already have settled before
          // its text is consumed. Cancellation cannot undo that receipt.
          if (
            !record.invocation &&
            !usage &&
            !scoped?.receipt &&
            nativeReceipt?.kind === 'complete'
          ) {
            usage = ownUsageEvidence({ kind: 'missing', reason: 'interrupted' });
            // The spending lease must not settle the same provisional footer.
            this.#scopedSpending.get(info)?.finishDelivered?.(usage);
          }
          if (
            record.providerInvoked &&
            record.invocation !== undefined &&
            usage?.kind !== 'complete'
          ) {
            lateReceipt = readReceipt;
            record = { ...record, receiptPending: true };
          }
          throw new LlmProviderError(
            this.#classifyDeadline(
              deadline,
              entry.provider.id,
              tracksDispatch && record.providerInvoked,
            ),
          );
        }
        if (step.kind === 'done') break;
        const chunk = step.chunk;
        if (chunk.type === 'error') {
          throw new LlmProviderError(chunk.error);
        }
        if (chunk.type === 'stop') {
          usage = ownUsageEvidence(chunk.usage);
          state.committed = state.committed || isContentChunk(chunk);
          yield { ...chunk, usage };
          continue;
        }
        state.committed = state.committed || isContentChunk(chunk);
        yield chunk;
      }
      attemptExited = true;
    } catch (err) {
      attemptExited = true;
      if (nativeBoundaryFailure?.kind === 'observer') throw nativeBoundaryFailure.error;
      retentionFailure = retainedEntryFailure(err);
      failure =
        nativeBoundaryFailure?.kind === 'accounting'
          ? nativeBoundaryFailure.error
          : retentionFailure === undefined
            ? this.#abortAware(
                this.#errorOf(
                  nativeBoundaryFailure === undefined ? err : nativeBoundaryFailure.error,
                  entry.provider.id,
                ),
                entryReq,
                entry.provider.id,
              )
            : this.#retentionError(entry.provider.id, retentionFailure.error);
      // A raced confirming read can replace the diagnostic while the verifier still owns a
      // valid first terminal. Retain that observation; do not account here or invent a clean stop.
      const evidence =
        usage ?? (lateReceipt === undefined ? (failure.usage ?? nativeReceipt) : undefined);
      if (evidence !== undefined) failure = Object.freeze({ ...failure, usage: evidence });
    } finally {
      primaryClosed = true;
      // Every exit path — success, pre-content failure, surfaced failure, an early consumer `break` that
      // calls this generator's `return()`. Idempotent, so the success path below can be reached having
      // already disposed nothing.
      try {
        deadline?.dispose();
      } catch (error) {
        cleanupFailure = { error };
      }
      // **And close the source.** Converting `for await` to manual iteration removed the language's own
      // teardown: `for await` calls `return()` on ANY abrupt completion of the body, while the hand-rolled
      // loop only did so on the deadline branch. A review measured two live leaks — a grammar VIOLATION
      // (where the verifier is suspended mid-`yield`, so its own `for await` over the source is still open)
      // and an early consumer `break` — each leaving the provider's body reader uncancelled, the socket
      // held, and tokens still arriving on a call we are still billed for.
      //
      // In the `finally` rather than per branch so a future exit cannot miss it, and best-effort without an
      // unbounded await for the same reason `#raceStep`'s teardown is: caller liveness, not resource
      // termination (ADR-0082 §5). `return()` on an already-completed iterator is a no-op.
      try {
        invocation?.retire();
      } catch (error) {
        cleanupFailure ??= { error };
      }
      const returnFailure = this.#closeIterator(iterator);
      // Actual provider/deadline diagnosis stays primary. A standalone host-entry fault escapes only
      // after the attempt observer has accounted any terminal usage already observed by the verifier.
      const predecessorSettled =
        nativeBoundaryFailure?.kind === 'observer' || nativeBoundaryFailure?.kind === 'accounting';
      if (!predecessorSettled && failure === undefined && returnFailure !== undefined)
        retentionFailure = returnFailure;
      // Consumer return bypasses code after finally even after delivery of a stop. Settle that
      // engaged invocation here, using only already-owned evidence: never pull more SDK data or
      // yield another terminal from cleanup. Ordinary provider exits settle below instead.
      if (!predecessorSettled && (retentionFailure !== undefined || !attemptExited)) {
        const error =
          failure ??
          (retentionFailure !== undefined
            ? this.#retentionError(entry.provider.id, retentionFailure.error)
            : cleanupFailure !== undefined
              ? this.#attemptCleanupError(entry.provider.id, cleanupFailure.error)
              : this.#cancelledError(entry.provider.id));
        const evidence =
          usage ??
          (lateReceipt === undefined ? nativeReceipt : undefined) ??
          (!attemptExited && retentionFailure === undefined
            ? ownUsageEvidence({ kind: 'missing', reason: 'interrupted' })
            : undefined);
        try {
          this.#emitFailure(
            { ...record, contentReceived: state.committed },
            evidence === undefined ? error : Object.freeze({ ...error, usage: evidence }),
          );
        } finally {
          lateReceipt?.activate();
        }
      }
      if (retentionFailure !== undefined) {
        // Consumer return must reject this entry refusal; overriding its abrupt completion is intentional.
        // eslint-disable-next-line no-unsafe-finally -- Preserve the exact host refusal after accounting.
        throw retentionFailure.error;
      }
    }
    if (nativeBoundaryFailure?.kind === 'accounting') {
      // Pricing and observation already happened inside the repair boundary. Preserve the
      // ordinary streamed accounting terminal without another predecessor settlement.
      if (state.committed) {
        yield { type: 'error', error: committed(nativeBoundaryFailure.error) };
        return undefined;
      }
      return nativeBoundaryFailure.error;
    }
    // An existing provider failure keeps its diagnosis and financial evidence; cleanup cannot
    // replace it with an unrelated host exception or prevent its attempt record.
    if (failure !== undefined) return yield* this.#failAttempt(record, failure, state, lateReceipt);
    return yield* this.#settleUsage(entry, record, usage, state, cleanupFailure);
  }

  /**
   * The attempt SUCCEEDED — now account for what it cost, and surface a fold failure rather than throw it.
   *
   * Sits outside the attempt's `try`/`finally` deliberately, but needs its own guard (#W15-9). `#foldUsage`
   * re-throws anything that is not `UnknownModelError` so a money bug is loud: a provider returning
   * non-integer usage trips `assertAccountableUsage`, and a broken overlay or a custom tracker throws. On the
   * `generate()` path has its own separate fold guard. Here it once escaped the async generator raw —
   * breaking `#runStreamAttempt`'s own contract ("a terminal
   * failure is surfaced as an `error` chunk, not a throw") and taking down a turn whose content had already
   * been produced and billed for.
   *
   * Only the FOLD is guarded. A throw from the attempt OBSERVER is the consumer's bug and keeps propagating
   * on both paths exactly as before — narrowing here means this guard cannot quietly become the handler for
   * someone else's defect.
   */
  *#settleUsage(
    entry: FallbackPlanEntry,
    record: InternalAttemptRecord,
    usage: UsageEvidence | undefined,
    state: StreamAttemptState,
    cleanupFailure?: { readonly error: unknown },
  ): Generator<StreamChunk, undefined> {
    record = { ...record, contentReceived: state.committed };
    if (usage === undefined) {
      if (cleanupFailure !== undefined) {
        const error = this.#attemptCleanupError(entry.provider.id, cleanupFailure.error);
        this.#emit({ ...record, outcome: 'failed', error });
        yield { type: 'error', error: state.committed ? committed(error) : error };
        return undefined;
      }
      this.#cooldownUntil.delete(bindingScope(entry));
      this.#emit({ ...record, outcome: 'succeeded' }); // no provider usage to fold
      return undefined;
    }
    let folded: FoldedUsage;
    try {
      folded = this.#foldUsage(record, usage);
    } catch (err) {
      // A FIXED message, with the original only as `cause`. The raw text is arbitrary — a custom tracker's
      // throw — and this message is serialized into `session:turn_completed.error` / `node:failed.error`,
      // where `cause` never goes. `kind: 'unknown'` derives `retryable: false`, so the node-retry layer does
      // not re-run a call the provider already billed for.
      const error = makeLlmError({
        provider: entry.provider.id,
        kind: 'unknown',
        message: 'cost accounting failed after a successful streamed attempt',
        cause: err,
      });
      // The fold runs BEFORE the emit, so no success record was written — this `failed` record is the
      // attempt's only one, not a duplicate.
      this.#emit({ ...record, usage, priced: false, outcome: 'failed', error });
      // SURFACED, not returned. `#runEntryStream` checks `state.committed` before it looks at the returned
      // failure, so on the committed path a returned error is dropped on the floor — silence, in the one
      // place the money path was made loud on purpose.
      //
      // Stamped like the other two surfaced failures. `kind: 'unknown'` already derives `retryable: false`,
      // so nothing changes today — but leaving this one bare made "every error the chain surfaces past
      // content carries `contentCommitted`" untrue, and rested this point's no-retry guarantee on a second,
      // unrelated mechanism that a future kind change would quietly break.
      yield { type: 'error', error: state.committed ? committed(error) : error };
      return undefined;
    }
    if (cleanupFailure !== undefined) {
      const error = this.#attemptCleanupError(entry.provider.id, cleanupFailure.error);
      this.#emit({
        ...record,
        usage,
        ...(folded.unpriced ? { priced: false } : {}),
        ...(folded.cost === undefined ? {} : { cost: folded.cost }),
        outcome: 'failed',
        error,
      });
      yield { type: 'error', error: state.committed ? committed(error) : error };
      return undefined;
    }
    this.#cooldownUntil.delete(bindingScope(entry));
    this.#emitFolded(record, usage, folded);
    return undefined;
  }

  /** Cleanup is a host fault, with no authority to retry, pause or attribute a money writer. */
  #attemptCleanupError(provider: ProviderId, cause: unknown): LlmError {
    return makeLlmError({
      provider,
      kind: 'unknown',
      message: 'the provider attempt cleanup could not be completed',
      cause,
    });
  }

  /**
   * Check commitment and delivery before retry classification. Apply the binding-specific
   * credential refresh limit and cooldown only to eligible refusals.
   */
  async #afterFailure(
    run: ChainRun,
    entry: FallbackPlanEntry,
    error: LlmError,
    req: OwnedLlmRequest,
  ): Promise<Verdict | LlmError> {
    if (
      error.contentCommitted === true ||
      error.code === 'outcome_unknown' ||
      error.code === 'quota_exhausted'
    )
      return 'fatal';
    const scope = bindingScope(entry);
    if (error.kind === 'auth') {
      // Never a blind retry loop — at most ONE out-of-band credential refresh, then fatal.
      const hook = this.#options.onAuthError;
      if (
        entry.provider.customEndpoint === true ||
        (error.usage !== undefined && error.usage.kind !== 'missing') ||
        (error.status !== 401 &&
          (error.status !== undefined ||
            entry.provider.attemptBinding !== undefined ||
            // eslint-disable-next-line @typescript-eslint/unbound-method -- Compare method identity only.
            requiresConfirmedOutcome(entry.provider.generate) ||
            // eslint-disable-next-line @typescript-eslint/unbound-method -- Compare method identity only.
            requiresConfirmedOutcome(entry.provider.stream)))
      )
        return 'fatal';
      if (hook !== undefined && !this.#authRefreshed.has(scope)) {
        // Attempt observers may have invalidated the destination since the failure.
        const refusal = this.#credentialRefusal(entry.provider.id, req, 'refresh');
        // A real 401 already crossed the provider boundary. Block the refresh
        // without reclassifying that response as an unsent local request.
        if (refusal)
          return error.status === 401 && refusal.kind !== 'cancelled' ? 'fatal' : refusal;
        this.#authRefreshed.add(scope);
        if (await this.#refreshCredential(hook, entry.provider.id)) {
          return 'auth-refreshed';
        }
      }
      return 'fatal';
    }
    if (error.kind === 'rate_limit') {
      // Park the saturated provider so a later call on this chain skips it (does not hammer it).
      this.#cooldownUntil.set(
        scope,
        this.#now() + Math.max(this.#cooldownMs, error.retryAfterMs ?? 0),
      );
      return 'retryable';
    }
    if (error.kind === 'protocol') {
      run.broken.add(targetScope(entry));
      // Reached only PRE-content: the committed path returns before `#afterFailure` is consulted. Skip the
      // rest of this entry's budget — re-attempting an implementation that cannot keep the grammar is
      // pointless — and give the next provider a turn.
      return 'advance';
    }
    return isRetryable(error.kind) ? 'retryable' : 'fatal';
  }

  /**
   * Invoke the optional credential-refresh hook, treating any throw/rejection as a declined refresh.
   * A misbehaving host hook must not break the runner's error contract (generate rejects with an
   * `LlmProviderError`; stream yields an `error` chunk) — on a hook failure the original auth error
   * stays fatal and the engine surfaces it to the run-event/log, so the throw is deliberately not
   * re-raised here (the runner has no log sink of its own).
   */
  async #refreshCredential(
    hook: (provider: ProviderId) => boolean | Promise<boolean>,
    provider: ProviderId,
  ): Promise<boolean> {
    try {
      return await hook(provider);
    } catch {
      return false;
    }
  }

  /**
   * Re-materialize every durable `handle` media source in `entryReq` to the in-flight source `provider`
   * needs (D8), via the injected {@link FallbackChainOptions.resolveForEgress} hook. Returns the resolved
   * request, or `undefined` when the resolution failed — recorded as a visible failed attempt so the caller
   * advances to the next provider (retryable-advance, ADR-0043 §4). A secret-free message names the reason
   * only — never the handle, a resolved path, a host stack, or bytes.
   */
  async #materializeForEntry(
    entry: FallbackPlanEntry,
    entryReq: LlmRequest,
    run: ChainRun,
  ): Promise<LlmRequest | undefined> {
    try {
      // Invalidate before preparation, including when the new preparation fails.
      if (
        this.#mediaRecipient?.provider !== entry.provider ||
        this.#mediaRecipient.model !== entry.model
      ) {
        this.#egressSidecar.clear();
        this.#mediaRecipient = entry;
      }
      this.#options.interaction?.enter(entryReq, entry.provider);
      return await this.#materializeMedia(
        entryReq,
        entry.provider.id,
        entry.provider.attemptBinding,
      );
    } catch (failure) {
      const error = makeLlmError({
        provider: entry.provider.id,
        kind: failure instanceof LlmProviderError ? 'bad_request' : 'unknown',
        message:
          failure instanceof LlmProviderError
            ? 'The tool interaction cannot move to another destination. Start a new turn.'
            : 'media re-materialization failed before egress',
      });
      run.lastError = error;
      this.#emit({ ...run.next(entry), error });
      return undefined;
    }
  }

  /**
   * Resolve every `handle` media source in the request to the in-flight source `provider` needs, leaving
   * `base64`/`url` sources untouched. Non-mutating (returns a fresh request) and allocates only when the
   * request actually carries a handle source (the dominant text/base64 case pays a cheap scan).
   */
  async #materializeMedia(
    req: LlmRequest,
    provider: ProviderId,
    binding: string | undefined,
  ): Promise<LlmRequest> {
    const resolve = this.#options.resolveForEgress;
    if (resolve === undefined || !hasHandleMedia(req)) {
      return req;
    }
    const messages: LlmMessage[] = [];
    for (const message of req.messages) {
      const content: ContentPart[] = [];
      for (const part of message.content) {
        content.push(
          part.type === 'media' && part.source.kind === 'handle'
            ? {
                ...part,
                source: await this.#resolveHandle(part.source.ref, provider, resolve, binding),
              }
            : part,
        );
      }
      messages.push({ ...message, content });
    }
    return deriveOwnedRequestMessages(req, { route: 'media', messages });
  }

  /** Resolve one handle for `provider`, caching only a non-base64 ref in the byte-free egress sidecar. */
  async #resolveHandle(
    handle: string,
    provider: ProviderId,
    resolve: (handle: string, provider: ProviderId, binding?: string) => Promise<MediaSource>,
    binding: string | undefined,
  ): Promise<MediaSource> {
    const key = `${provider}\u0000${handle}`; // NUL joiner: cannot occur in a provider id or a handle
    const cached = binding === undefined ? this.#egressSidecar.get(key) : undefined;
    if (cached !== undefined) {
      return cached;
    }
    // The old two-argument cache cannot establish expiry for a bound reference.
    // Ask the binding-aware host for a current reference on every such use.
    const returned =
      binding === undefined
        ? await resolve(handle, provider)
        : await resolve(handle, provider, binding);
    // Resolver ownership ends at its return. Copy the typed scalar slots immediately, before
    // cache insertion or a later media await can expose the returned object to host mutation.
    const resolved = captureResolvedSource(returned);
    if (resolved.kind !== 'base64' && binding === undefined) {
      // Cache only a provider ref (url/handle) — a base64 source carries bytes and is never cached, so the
      // sidecar stays byte-free (ADR-0043 §4). A later same-provider re-use then skips the re-upload.
      this.#egressSidecar.set(key, resolved);
    }
    return resolved;
  }

  /** Skip before beginEntry can strip signatures or retire the issuer of a required tool result. */
  #skipReason(
    entry: FallbackPlanEntry,
    run: ChainRun,
    opts?: { readonly streaming?: boolean },
  ): string | undefined {
    const interaction = this.#options.interaction;
    if (
      interaction !== undefined &&
      !allowsInteractionEntry(interaction, entry.provider, entry.model)
    )
      return 'the tool result requires its original destination';
    if (run.broken.has(targetScope(entry)))
      return 'this deployment already failed the stream protocol';
    const req = run.source;
    const cooldownUntil = this.#cooldownUntil.get(bindingScope(entry));
    if (cooldownUntil !== undefined && this.#now() < cooldownUntil) {
      return COOLDOWN_SKIP_REASON;
    }
    if (opts?.streaming === true && !entry.provider.supports.streaming) {
      return 'provider does not support streaming';
    }
    // The catalog is authoritative only for the OFFICIAL endpoint: a custom `base_url` reusing a known
    // model id must not inherit that id's verdicts (`LlmProvider.customEndpoint`).
    const unsupported = ownedRequestSupportReason(
      req,
      candidateFor(entry),
      entry.provider.supports,
      entry.provider.officialProtocol,
    );
    if (unsupported !== null) {
      // Per-modality (1.AF): an incapable provider is SKIPPED with the specific reason, never silently
      // flattened; the reason matches the adapter-entry `assertMediaCapabilities` throw (one predicate).
      return unsupported === RESPONSES_TOOLS_REQUIRED
        ? unsupported
        : `provider cannot serve the request: ${unsupported}`;
    }
    return undefined;
  }

  #dispatchHold(
    provider: ProviderId,
    signal: AbortSignalLike | undefined,
    onFailure?: (failure: NativeBoundaryFailure) => void,
    deadline?: DeadlineScope,
  ) {
    const interrupted = () =>
      deadline ? this.#classifyDeadline(deadline, provider) : this.#cancelledError(provider);
    const refuse = (): never => {
      const error = new LlmProviderError(
        signal?.aborted
          ? interrupted()
          : makeLlmError({
              provider,
              kind: 'bad_request',
              code: 'dispatch_admission_refused',
              message: 'The request could not be authorized for dispatch.',
            }),
      );
      onFailure?.({ kind: 'admission', error });
      throw error;
    };
    try {
      const pending = this.#options.dispatchHold?.();
      if (!pending) return undefined;
      return waitForDispatch(pending, signal, () => new LlmProviderError(interrupted())).catch(
        refuse,
      );
    } catch {
      return refuse();
    }
  }

  #throwIfAborted(req: OwnedLlmRequest | LlmRequest, provider: ProviderId): void {
    if (this.#aborted(req)) {
      throw new LlmProviderError(this.#cancelledError(provider));
    }
  }

  #aborted(req: OwnedLlmRequest | LlmRequest): boolean {
    return ownedRequestSignal(req)?.aborted === true;
  }

  #cancelledError(provider: ProviderId): LlmError {
    return Object.freeze(makeLlmError({ provider, kind: 'cancelled', message: 'request aborted' }));
  }

  /**
   * If the request was aborted (a run cancel), a surfaced provider error is a CANCELLATION regardless of how
   * the SDK classified it. A mid-stream abort can reach an adapter as a wrapped connection/transport error
   * (not the SDK's user-abort type), which would otherwise mis-classify as `transport` → `provider_unavailable`
   * — so the cancelled node would read as a provider outage. Reclassifying here (provider-agnostic) keeps a
   * cancel showing as `cancelled` end-to-end.
   */
  /**
   * Open a deadline for one attempt, or `undefined` when the host wired no timer port.
   *
   * The window opens HERE — immediately before the seam call, after `preAttempt`, after media
   * re-materialization, after credential resolution (ADR-0082 §6). Those are Relavium's own work and must
   * not consume the provider's budget.
   */
  #openDeadline(req: LlmRequest): DeadlineScope | undefined {
    const newController = this.#newAbortController;
    const setTimer = this.#setTimer;
    if (newController === undefined || setTimer === undefined) return undefined;
    return openDeadline(this.#attemptTimeoutMs, newController, setTimer, req.signal);
  }

  /**
   * One `next()`, raced against the attempt's absolute deadline.
   *
   * Without a deadline scope this is a plain `await` — the pre-ADR-0082 behaviour, kept for a host that
   * wired no timer port, and the reason the port is optional rather than required.
   */
  async #raceStep(
    openIterator: () => AsyncIterator<StreamChunk>,
    deadline: DeadlineScope | undefined,
    onReadSettled?: (failure?: { readonly error: unknown }) => void,
  ): Promise<{ kind: 'chunk'; chunk: StreamChunk } | { kind: 'done' } | { kind: 'timeout' }> {
    const next = this.#retainWork(() => openIterator().next());
    if (onReadSettled !== undefined) {
      const receipt = this.#retainWork(() =>
        next.then(
          () => onReadSettled(),
          (error: unknown) => onReadSettled({ error }),
        ),
      );
      void receipt.catch(() => undefined);
    }
    if (deadline === undefined) {
      const plain = await next;
      return plain.done === true ? { kind: 'done' } : { kind: 'chunk', chunk: plain.value };
    }
    const raced = await deadline.race(next);
    if (raced.outcome === 'deadline') return { kind: 'timeout' };
    return raced.value.done === true
      ? { kind: 'done' }
      : { kind: 'chunk', chunk: raced.value.value };
  }

  #openInvocation(request: LlmRequest): ProviderInvocationWork | undefined {
    return this.#options.retainWork === undefined
      ? undefined
      : new ProviderInvocationWork(
          { retainWork: <T>(factory: () => Promise<T>) => this.#retainWork(factory) },
          request.signal,
        );
  }

  #observeInvocation(
    info: PreAttemptInfo,
    request: LlmRequest,
    isClosed: () => boolean,
  ): (() => void) | undefined {
    let observer: FallbackChainOptions['onProviderInvoked'];
    try {
      observer = this.#options.onProviderInvoked;
    } catch {
      return undefined;
    }
    if (observer === undefined) return undefined;
    let reported = false;
    return () => {
      if (reported || isClosed() || this.#aborted(request)) return;
      reported = true;
      try {
        ignoreObserverRejection(observer(info, request));
      } catch {
        // Observation cannot adopt or replace the provider's result, or influence accounting.
      }
    };
  }

  // One private identity per sequential tool loop. The host sees no request data here.
  readonly #credentialLifetime = Object.freeze({});

  #assertBinding(provider: LlmProvider, key: string): void {
    try {
      if (
        provider.credentialCurrent === undefined ||
        provider.credentialCurrent(
          key,
          this.#options.credentialLifetime ?? this.#credentialLifetime,
        )
      )
        return;
    } catch {
      // A failed recheck is never a reason to send or expose a custody error.
    }
    throw new LlmProviderError(
      makeLlmError({
        provider: provider.id,
        kind: 'bad_request',
        code: 'binding_changed',
        cause: FallbackChain.#localBindingRefusal,
        message: 'The provider connection changed. Review the selected model before sending again.',
      }),
    );
  }

  #assertCurrentRequest(request: LlmRequest, provider: ProviderId): void {
    if (this.#options.admitRequest?.(request, provider) === false)
      throw new LlmProviderError(
        makeLlmError({
          provider,
          kind: 'bad_request',
          message:
            'The tools available to this chat changed before the request was sent. Try again.',
        }),
      );
  }

  #callProvider<T>(observeInvocation: (() => void) | undefined, invoke: () => T): T {
    const result = invoke();
    observeInvocation?.();
    return result;
  }

  /** Register exact producer Promise before invoking it; host-entry failure cannot become failover. */
  #retainWork<T>(factory: () => Promise<T>): Promise<T> {
    const retain = this.#options.retainWork;
    if (retain === undefined) return factory();
    let factoryFailure: { readonly error: unknown } | undefined;
    try {
      return retain(() => {
        try {
          return factory();
        } catch (error) {
          factoryFailure = { error };
          throw error;
        }
      });
    } catch (error) {
      // A synchronous provider throw stays a provider error, including on the no-hook path.
      if (factoryFailure !== undefined && Object.is(factoryFailure.error, error)) throw error;
      throw new RetainedWorkEntryError(error);
    }
  }

  /** Cleanup lifetime is registered even when its rejection is best-effort and its await unbounded. */
  #closeIterator(
    iterator: AsyncIterator<StreamChunk> | undefined,
  ): { readonly error: unknown } | undefined {
    const close = iterator?.return?.bind(iterator);
    if (iterator === undefined || close === undefined) return;
    try {
      const closing = this.#retainWork(() => close(undefined));
      void closing.catch(() => undefined);
    } catch (error) {
      const retainedFailure = retainedEntryFailure(error);
      if (retainedFailure !== undefined) return retainedFailure;
      // Source cleanup is best-effort; it never replaces an established provider/accounting failure.
    }
    return undefined;
  }

  #retentionError(provider: ProviderId, cause: unknown): LlmError {
    return Object.freeze(
      makeLlmError({ provider, kind: 'unknown', message: 'host work registration failed', cause }),
    );
  }

  /** A deadline abort is `timeout`; a caller abort in the same window stays `cancelled` (ADR-0082 §5). */
  #classifyDeadline(
    deadline: DeadlineScope | undefined,
    provider: ProviderId,
    dispatched = false,
  ): LlmError {
    if (deadline?.classify() === 'caller') return this.#cancelledError(provider);
    if (dispatched)
      return makeLlmError({
        provider,
        kind: 'unknown',
        code: 'outcome_unknown',
        message: 'The dispatched provider request did not confirm its outcome before the deadline.',
      });
    return makeLlmError({
      provider,
      kind: 'timeout',
      message: `the provider did not respond within the ${String(this.#attemptTimeoutMs)}ms attempt deadline`,
    });
  }

  #abortAware(error: LlmError, req: LlmRequest, provider: ProviderId): LlmError {
    return this.#aborted(req)
      ? Object.freeze({
          ...this.#cancelledError(provider),
          ...(error.usage === undefined ? {} : { usage: error.usage }),
        })
      : disown(error);
  }

  /**
   * The terminal error when every entry was SKIPPED — no provider error exists to surface, so one is
   * synthesized from the skip reasons that were collected on the way past.
   *
   * **The reasons are carried, and the kind is `bad_request`, because this is the common case now** (`CR-51`).
   * A node with no authored `fallback_chain` builds a ONE-entry plan, so a single capability mismatch — a tool
   * grant on a model the catalog says rejects tools, an attached image on a model that rejects attachments —
   * exhausts the chain immediately. Reporting that as `kind: 'unknown'` mapped it to the engine's `internal`
   * code: the opaque-bug bucket, with the precise reason discarded and nothing for the user to act on. The
   * skip is the right behaviour (it is free, where the old path bought a 400) but only if it can be explained,
   * and the explanation was already computed one line away.
   *
   * Deduped, so a five-entry chain that fails the same way five times says it once.
   *
   * **`reasons` is non-empty by construction, so there is no opaque fallback branch.** Reaching here means
   * `run.lastError` was never set, which means no entry was ATTEMPTED, which means every entry was skipped —
   * and the constructor refuses an empty plan. A branch for the empty case would be unreachable code with an
   * unwritable test, which is worse than the invariant stated here.
   */
  #exhaustedError(reasons: readonly string[]): LlmError {
    // **A cooldown skip is TRANSIENT, and classifying it `bad_request` told the user a lie they could not
    // act on.** `#skipReason` produces three kinds: a capability mismatch and a missing-streaming arm, both
    // of which mean the request cannot be served AS WRITTEN — and a rate-limit cooldown, which means it
    // cannot be served RIGHT NOW. Folding all three into `bad_request` mapped a chain that was merely
    // resting into the engine's non-retryable `validation` code, reporting "no provider could serve the
    // request" for a request that was fine and would have succeeded on the next attempt.
    //
    // ANY cooldown makes it retryable, not only an all-cooldown set: a mixed plan of [cooled-down, incapable]
    // still has an entry that will come back, so a retry has a real chance. The reverse default would be the
    // damaging one — a permanent failure for a temporary condition.
    const cooledDown = reasons.includes(COOLDOWN_SKIP_REASON);
    if (reasons.every((reason) => reason === RESPONSES_TOOLS_REQUIRED)) {
      return makeLlmError({
        provider: this.#exhaustedProvider,
        kind: 'bad_request',
        code: 'tools_require_responses',
        cause: FallbackChain.#localToolRefusal,
        message: RESPONSES_TOOLS_REQUIRED,
      });
    }
    return makeLlmError({
      provider: this.#exhaustedProvider,
      kind: cooledDown ? 'rate_limit' : 'bad_request',
      message: `fallback chain exhausted: no provider could serve the request (${[...new Set(reasons)].join('; ')})`,
    });
  }

  /** Preserve provider errors, classify local cap refusals as `bad_request`, and keep other diagnostics fixed. */
  #errorOf(caught: unknown, provider: ProviderId): LlmError {
    try {
      if (caught instanceof LlmProviderError) {
        // Detach and validate nested diagnostics while reflection is still guarded. Cause stays private.
        return snapshotLlmError(caught.llmError);
      }
      if (
        caught instanceof InvalidOutputCapPlanError ||
        caught instanceof UnsupportedRequestDataError
      ) {
        return makeLlmError({
          provider,
          kind: 'bad_request',
          message: caught.message,
          cause: caught,
        });
      }
    } catch {
      // Hostile reflection belongs to the original untyped failure, never a replacement exception.
    }
    return makeLlmError({
      provider,
      kind: 'unknown',
      message: 'unknown provider failure',
      cause: caught,
    });
  }

  /**
   * Wait before re-attempting an entry. The provider's OWN `Retry-After` wins when it sent one (#279): on a
   * rate limit it knows when its window reopens, and computing our own delay was guesswork that either
   * hammered it early or waited longer than needed.
   *
   * Deliberately NO jitter, in either branch. ADR-0040 pins this backoff as deterministic — no jitter, never
   * `Math.random` — so a replay reproduces the same schedule; `retry.ts` follows the same convention. The
   * thundering-herd risk that jitter would address is therefore accepted and left documented rather than
   * silently traded away here: parallel branches that hit one provider's rate limit together will retry
   * together. Revisiting that is an ADR-0040 amendment, not a local edit.
   *
   * The honoured value is already normalized and CLAMPED at the seam ({@link retryAfterMsFromHeaders}): a
   * hostile `retry-after: 999999999` arrives as the 60 s ceiling, not as `undefined`. This docblock used to
   * claim the opposite — that an oversized value was dropped and we fell back to our own curve (#W15-14) —
   * which is exactly the behaviour `clampRetryAfter` was changed AWAY from, because falling back meant
   * retrying after ~250 ms against an endpoint that had just asked for two minutes.
   *
   * That ceiling is why the wait must be abort-aware: 60 s is long enough that a cancel arriving mid-wait
   * has to be honoured. The signal is threaded to the host's timer, which clears it and settles early; the
   * caller's next loop iteration then sees `#aborted(req)` and emits the cancellation.
   */
  async #backoff(
    entry: FallbackPlanEntry,
    retryIndex: number,
    req: OwnedLlmRequest,
    error?: LlmError,
  ): Promise<void> {
    const requested = error?.retryAfterMs;
    const delay =
      requested ??
      backoffDelayMs(
        entry.backoff ?? 'exponential',
        retryIndex,
        this.#backoffBaseMs,
        this.#backoffMaxMs,
      );
    await this.#sleep(delay, ownedRequestSignal(req));
  }

  #credentialRefusal(
    provider: ProviderId,
    req: LlmRequest | OwnedLlmRequest,
    operation: 'lookup' | 'refresh' = 'lookup',
  ): LlmError | undefined {
    if (this.#aborted(req)) return this.#cancelledError(provider);
    const admit = this.#options.admitCredentials;
    if (!admit) return undefined;
    let allowed = false;
    try {
      allowed = admit(operation) === true;
    } catch {
      // The local plan could not be verified. Keep host details private.
    }
    if (this.#aborted(req)) return this.#cancelledError(provider);
    return allowed
      ? undefined
      : makeLlmError({
          provider,
          kind: 'bad_request',
          code: 'credential_admission_refused',
          message: 'The request is no longer authorized for this destination.',
        });
  }

  async #resolveKey(provider: ProviderId, req: LlmRequest | OwnedLlmRequest): Promise<string> {
    const refusal = this.#credentialRefusal(provider, req);
    if (refusal) throw new LlmProviderError(refusal);
    try {
      return await this.#options.keyFor(provider);
    } catch {
      const changed = this.#credentialRefusal(provider, req);
      if (changed) throw new LlmProviderError(changed);
      // A host credential-resolution failure must NEVER surface its (possibly secret-bearing) message
      // as a downstream error (rule 6). Replace it with a fixed, secret-free `auth` failure; the
      // original is dropped — not carried as `cause`, which a sink could serialize.
      throw new LlmProviderError(
        makeLlmError({
          provider,
          kind: 'auth',
          message: `credential resolution failed for provider ${provider}`,
        }),
      );
    }
  }

  /**
   * Fold usage into the cost tracker, and return the priced/unpriced outcome.
   *
   * `priceModel` throws `UnknownModelError` for a model id outside the pricing table (a new snapshot, an
   * OpenAI-compatible / self-hosted / custom-base-URL model). The attempt has ALREADY succeeded and its
   * tokens were delivered — an unpriced model must degrade to no cost, never fail the call. Cost accuracy for
   * unlisted models is a pricing-table concern, not a runtime error.
   *
   * NARROW, not bare (#194): the catch used to swallow EVERY exception, so a genuine defect in the money path —
   * a bad `Usage`, a broken overlay, a throwing custom tracker — silently produced "no cost" and looked exactly
   * like an unpriced model. Anything that is not `UnknownModelError` propagates, because a money bug must be
   * loud (`docs/standards/error-handling.md` — no silent catches).
   *
   * Kept separate from observer delivery for #W15-9: the streaming path needs to guard THIS — an accounting
   * defect — without also swallowing a throw from the attempt observer, which is the consumer's bug and keeps
   * propagating on both paths exactly as before.
   */
  #foldUsage(record: InternalAttemptRecord, usage: UsageEvidence): FoldedUsage {
    if (usage.kind !== 'complete') return { unpriced: false };
    if (record.preAttemptInfo?.scopedSpend !== undefined) {
      const receipt = this.#scopedSpending.get(record.preAttemptInfo)?.receipt;
      if (receipt?.kind !== 'settled' || receipt.amount === undefined) return { unpriced: true };
      if (record.preAttemptInfo.scopedSpend.unit !== 'USD') return { unpriced: true };
      const cost = this.#options.costTracker?.recordScopedUsd?.(
        record.model,
        usage.usage,
        receipt.amount,
      );
      return cost === undefined ? { unpriced: true } : { unpriced: false, cost };
    }
    let cost: CostUpdate | undefined;
    try {
      const tracker = this.#options.costTracker;
      cost =
        record.preAttemptInfo?.cacheWritePossible === true
          ? tracker?.record(record.model, usage.usage, true)
          : tracker?.record(record.model, usage.usage);
    } catch (error_) {
      let unknownModel = false;
      try {
        unknownModel = error_ instanceof UnknownModelError;
      } catch {
        // Reflection cannot replace the original accounting failure.
      }
      if (!unknownModel) throw error_;
      return { unpriced: true };
    }
    // TWO ways an egress fails to be priced, and they arrive by different routes (ADR-0089 §4). The throw above
    // is an unpriced MODEL — nothing about the call could be priced. This is an unpriced MODALITY on a model
    // that IS priced: the tokens were costed correctly and a produced image/audio/video was not, so
    // `costMicrocents` is a floor. Both are `priced: false` to a reader, because the question that field answers
    // — "is this figure the charge?" — has the same answer either way.
    const unpriced = (cost?.unpricedModalities?.length ?? 0) > 0;
    return { unpriced, ...(cost === undefined ? {} : { cost }) };
  }

  /** Emit the success record for an attempt whose usage has already been folded by {@link #foldUsage}. */
  #emitFolded(record: InternalAttemptRecord, usage: UsageEvidence, folded: FoldedUsage): void {
    this.#emit({
      ...record,
      // 2.6.Q's realized-cost half: distinguish "could not price" from "nothing to charge".
      ...(folded.unpriced ? { priced: false as const } : {}),
      outcome: 'succeeded',
      usage,
      ...(folded.cost === undefined ? {} : { cost: folded.cost }),
    });
  }

  /** A registered producer receipt can refine coverage without reopening its public result. */
  #settleLateReceipt(record: InternalAttemptRecord, value: unknown): void {
    let usage: UsageEvidence;
    try {
      usage = ownUsageEvidence(value);
    } catch {
      usage = ownUsageEvidence({
        kind: 'missing',
        reason: value === undefined ? 'interrupted' : 'invalid_fields',
      });
    }
    if (record.preAttemptInfo !== undefined)
      this.#scopedSpending.get(record.preAttemptInfo)?.finishDelivered?.();
    const { receiptPending, ...finalRecord } = record;
    void receiptPending;
    let folded: FoldedUsage;
    try {
      folded = this.#foldUsage(record, usage);
    } catch (cause) {
      const error = makeLlmError({
        provider: record.provider,
        kind: 'unknown',
        message: 'cost accounting failed after a late provider receipt',
        cause,
      });
      try {
        this.#emit({
          ...finalRecord,
          receiptFinal: true,
          coverageOnly: true,
          usage,
          priced: false,
          outcome: 'failed',
          error,
        });
      } finally {
        this.#options.onAccountingFailure?.(cause);
      }
      return;
    }
    this.#emit({
      ...finalRecord,
      receiptFinal: true,
      coverageOnly: true,
      usage,
      ...(folded.cost === undefined ? {} : { cost: folded.cost }),
      ...(folded.unpriced ? { priced: false } : {}),
      outcome: 'failed',
    });
  }

  #invocationOptions(
    work: ProviderInvocationWork | undefined,
    info: PreAttemptInfo,
    getRecord: () => InternalAttemptRecord,
    setRecord: (record: InternalAttemptRecord) => void,
    isClosed: () => boolean,
    assertActive: () => void,
    boundaryFailure: (failure: NativeBoundaryFailure) => void,
    claimRepair: () => boolean,
    request: LlmRequest,
    provider: LlmProvider,
    key: string,
    observeInvocation: (() => void) | undefined,
    tracksDispatch: boolean,
    deadline: DeadlineScope | undefined,
    observeReceipt?: (receipt: UsageEvidence) => void,
  ): LlmInvocationOptions {
    const assertCurrentRequest = () => {
      try {
        assertActive();
        this.#assertCurrentRequest(request, info.provider);
      } catch (error) {
        boundaryFailure({ kind: 'admission', error });
        throw error;
      }
    };
    const acknowledgeDispatch = tracksDispatch
      ? () => {
          const record = getRecord();
          const admitted = record.preAttemptInfo;
          if (admitted === undefined || this.#dispatches.has(admitted))
            throw new LlmProviderError(this.#cancelledError(info.provider));
          try {
            assertActive();
            this.#assertBinding(provider, key);
            // Resolving the live binding can consume the remaining time
            // or re-enter an operator hold. This final synchronous commit
            // cannot wait. Refuse locally before marking any dispatch.
            assertActive();
            this.#assertCurrentRequest(request, info.provider);
            const held = this.#dispatchHold(info.provider, request.signal, undefined, deadline);
            if (held) {
              ignoreObserverRejection(held);
              throw new LlmProviderError(
                makeLlmError({
                  provider: info.provider,
                  kind: 'bad_request',
                  code: 'dispatch_admission_refused',
                  message: 'The request was paused before dispatch.',
                }),
              );
            }
            assertActive();
          } catch (error) {
            boundaryFailure({ kind: 'admission', error });
            throw error;
          }
          this.#dispatches.add(admitted);
          setRecord({ ...record, providerInvoked: true });
          observeInvocation?.();
        }
      : observeInvocation;
    const options: LlmInvocationOptions = {
      retainWork:
        work === undefined
          ? <T>(factory: () => Promise<T>) => this.#retainWork(factory)
          : work.retainWork.bind(work),
      nativeInvocationStarted: () => {
        assertCurrentRequest();
        if (!tracksDispatch) setRecord({ ...getRecord(), providerInvoked: true });
      },
      beforeNativeRetry: async (error) => {
        const previous = getRecord();
        if (info.scopedSpend !== undefined)
          throw new LlmProviderError(
            makeLlmError({
              provider: previous.provider,
              kind: 'unknown',
              message: 'A scoped route must settle before another invocation can be admitted.',
            }),
          );
        const owned = snapshotLlmError(error);
        if (
          tracksDispatch &&
          (previous.customEndpoint ||
            !previous.providerInvoked ||
            owned.kind !== 'bad_request' ||
            owned.status !== 400 ||
            (owned.usage !== undefined && owned.usage.kind !== 'missing') ||
            !claimRepair())
        )
          throw new LlmProviderError(owned);
        let accountingFailure: LlmError | undefined;
        try {
          this.#emitFailure(
            {
              ...previous,
              coverageOnly: true,
              providerInvoked: true,
              // Preserve actual content proof and partial/complete observations, including zero.
              // A missing-evidence marker alone cannot turn a refused predecessor into processed content.
              contentReceived:
                previous.contentReceived ||
                (owned.usage !== undefined && owned.usage.kind !== 'missing'),
            },
            owned,
            (failure) => {
              accountingFailure = failure;
            },
          );
        } catch (error) {
          // Observation ran inside the native adapter stack, but it is host code. Its exact
          // throwable must escape once after cleanup, regardless of SDK error normalization.
          boundaryFailure({ kind: 'observer', error });
          throw error;
        }
        if (accountingFailure !== undefined) {
          boundaryFailure({ kind: 'accounting', error: accountingFailure });
          throw new LlmProviderError(accountingFailure);
        }
        // The old call has settled. A failed new pending acknowledgement must not settle it twice.
        const nextInfo: PreAttemptInfo = Object.freeze({ ...info });
        const next = { ...previous, preAttemptInfo: nextInfo, providerInvoked: false };
        delete next.invocation;
        setRecord(next);
        let coverage: UsageInvocation | undefined;
        try {
          await this.#options.preAttempt?.(nextInfo, request);
          assertActive();
          coverage = await this.#options.beginUsageInvocation?.(nextInfo);
        } catch (error) {
          // Preserve only this explicitly owned host boundary's opaque cause through adapter normalization.
          boundaryFailure({ kind: 'admission', error });
          throw error;
        }
        const acknowledged = {
          ...next,
          ...(coverage === undefined ? {} : { invocation: coverage }),
        };
        setRecord(acknowledged);
        if (isClosed() && coverage !== undefined) {
          // The public timeout/cancellation preceded this durable ACK. No native retry was invoked.
          this.#emit({
            ...acknowledged,
            coverageOnly: true,
            receiptFinal: true,
            outcome: 'failed',
            error: this.#cancelledError(previous.provider),
          });
        }
        assertActive();
        for (
          let wait = this.#dispatchHold(provider.id, request.signal, boundaryFailure, deadline);
          wait;
          wait = this.#dispatchHold(provider.id, request.signal, boundaryFailure, deadline)
        ) {
          await wait;
          assertActive();
        }
      },
    };
    const effective =
      work === undefined || options.beforeNativeRetry === undefined
        ? options
        : Object.assign(work, {
            beforeNativeRetry: options.beforeNativeRetry,
            ...(options.nativeInvocationStarted === undefined
              ? {}
              : { nativeInvocationStarted: options.nativeInvocationStarted }),
          });
    const owner = this.#options.scopedSpendOwner;
    const invocation = getRecord().invocation;
    return bindScopedSpend(
      withChatDispatchObserver(
        effective,
        acknowledgeDispatch,
        assertActive,
        observeReceipt,
        this.#options.dispatchHold === undefined
          ? undefined
          : () => {
              assertActive();
              return this.#dispatchHold(provider.id, request.signal, boundaryFailure, deadline);
            },
      ),
      this.#scopedSpending.get(info),
      {
        ...(owner === undefined ? {} : { owner }),
        ...(invocation === undefined ? {} : { invocation }),
      },
    );
  }

  #emit(record: InternalAttemptRecord): void {
    // Provider snapshots, locally synthesized failures and cancellation diagnostics all pass this
    // observer boundary. Preserve their classification before an observer can change retry policy.
    if (record.error !== undefined) Object.freeze(record.error);
    if (record.providerInvoked) {
      const unresolved =
        record.outcome === 'failed' &&
        record.preAttemptInfo !== undefined &&
        this.#dispatches.has(record.preAttemptInfo) &&
        ((record.customEndpoint &&
          record.preAttemptInfo.scopedSpend === undefined &&
          (record.usage === undefined || record.usage.kind !== 'complete')) ||
          record.error?.kind === 'cancelled' ||
          record.error?.kind === 'unknown' ||
          record.error?.code === 'route_spend_uncertain');
      this.#options.onAttempt?.({
        ...record,
        ...(unresolved ? { deliveryUncertain: true } : {}),
        providerInvoked: true,
        usage: record.usage ?? ownUsageEvidence({ kind: 'missing', reason: 'not_reported' }),
      });
    } else {
      const { usage, ...local } = record;
      void usage;
      this.#options.onAttempt?.({ ...local, providerInvoked: false });
    }
  }
}

/** `unpriced` records a determined model/modality price gap, independently of evidence completeness.
 * Incomplete evidence is never priced: it has no cost and does not invent a missing-price count. */
interface FoldedUsage {
  readonly cost?: CostUpdate;
  readonly unpriced: boolean;
}

/** Mutable per-attempt flag: whether any content chunk has been forwarded (commits the stream). */
interface StreamAttemptState {
  committed: boolean;
}

/**
 * The one skip reason that is TRANSIENT rather than a statement about the request. Hoisted to a constant
 * because `#exhaustedError` classifies on it: a string literal in two places is a latch waiting to drift,
 * and the failure mode of drifting is a temporary condition reported as a permanent one.
 */
const COOLDOWN_SKIP_REASON = 'provider in rate-limit cooldown';

/**
 * Per-call mutable state: the running (possibly reasoning-stripped) request, the per-provider strip
 * latch, the attempt counter, and the most recent failure for exhaustion surfacing.
 */
class ChainRun {
  #req: OwnedLlmRequest | LlmRequest;
  #lastProvider: ProviderId | undefined;
  /** `provider\0model` of the last ATTEMPTED entry — the strip latch's real key (ADR-0090, `CR-52`). */
  #lastIssuer: string | undefined;
  readonly broken = new Set<string>();
  #attemptNumber = 0;
  lastError: LlmError | undefined;

  /**
   * Seed the strip latch from the chain instance's cross-call one ([ADR-0039](../../../docs/decisions/0039-same-provider-reasoning-replay.md)):
   * a tool loop is a sequence of separate `generate`/`stream` calls, so the strip latch must survive
   * across them. With the seed, the first attempted entry strips this call's incoming reasoning when
   * the previous call settled on a *different* provider — closing the multi-turn cross-provider replay
   * hole a fresh-per-call latch left open.
   */
  constructor(req: OwnedLlmRequest, seedLastIssuer?: string) {
    this.#req = req;
    this.#lastIssuer = seedLastIssuer;
    // Derived so `lastProvider` keeps its meaning for any consumer that only cares about the provider half.
    // PARSED, not asserted: the seed is a string this class folded back from a previous call, and an `as
    // ProviderId` would silently accept a malformed one — then compare unequal to every real id and strip
    // reasoning on every first attempt forever. A failed parse leaves it `undefined`, which is the same
    // no-seed behaviour a first call has (CLAUDE.md rule 1).
    const seededProvider = ProviderIdSchema.safeParse(seedLastIssuer?.split('\u0000')[0]);
    this.#lastProvider = seededProvider.success ? seededProvider.data : undefined;
  }

  /** The `provider\0model` of the last attempted entry — folded back as the next call's seed. */
  get lastIssuer(): string | undefined {
    return this.#lastIssuer;
  }

  /** The provider of the last attempted (non-skipped) entry — the chain folds it back as the next seed. */
  get lastProvider(): ProviderId | undefined {
    return this.#lastProvider;
  }

  /**
   * The request a skip check sees — the running (already-stripped) request with this entry's model,
   * **without** advancing the strip latch. A skipped entry is not a provider boundary, so it must not
   * pollute `#lastProvider` (which would wrongly strip reasoning for a later same-provider entry).
   */
  get source(): OwnedLlmRequest | LlmRequest {
    return this.#req;
  }

  /**
   * Begin an entry that will actually be attempted: return the request to send (its model), stripping
   * reasoning parts once a provider boundary is crossed (ADR-0030). The strip mutates the running
   * request permanently for the rest of the call (idempotent), so reasoning never reaches any provider
   * past the originating one. Called once per attempted entry — after the skip check, never for a
   * skipped entry — so the latch tracks only providers that were actually invoked.
   */
  beginEntry(entry: FallbackPlanEntry): LlmRequest {
    const providerId = entry.provider.id;
    const audience = bindingScope(entry);
    const issuer = `${providerId}\u0000${audience}\u0000${entry.model}`;
    let selected = selectOwnedRequest(this.#req, candidateFor(entry)).request;
    // TWO latches, at deliberately different granularities.
    //
    // REASONING strips on a PROVIDER boundary — ADR-0039's accepted rule, unchanged. Narrowing it to the
    // model would be a real behaviour change to an Accepted decision and belongs in its own ADR, not here.
    //
    // A `tool_call` SIGNATURE strips on a (provider, MODEL) boundary (`CR-52`, ADR-0090). The stricter rule
    // is warranted because the risk profile differs: a `reasoning` part is optional in a response, while a
    // `tool_call` part is UNCONDITIONALLY replayed — it is the conversation — so a token issued by
    // `gemini-3-pro` rides onto an authorable `gemini-2.5-flash` rescue attempt with no boundary to catch it.
    // Gemini validates thought signatures, so that is a `400 INVALID_ARGUMENT`: the failover killing the turn
    // it exists to save, which is the shape `withEntryModel` was written to prevent one field over.
    //
    // Conservative in the other direction too: returning to an entry after a foreign hop strips a token that
    // entry itself issued, so a continuation is LOST rather than rejected. That is the pre-`CR-52` behaviour
    // — never worse — and closing it needs per-part issuer provenance the seam does not carry. Recorded.
    if (
      this.#lastProvider !== undefined &&
      (this.#lastProvider !== providerId || this.#lastIssuer?.split('\u0000')[1] !== audience)
    ) {
      selected = deriveOwnedRequestMessages(selected, {
        route: 'reasoning',
        messages: stripReasoningParts(selected).messages,
      });
    }
    if (this.#lastIssuer !== undefined && this.#lastIssuer !== issuer) {
      selected = deriveOwnedRequestMessages(selected, {
        route: 'reasoning',
        messages: stripToolCallSignatures(selected).messages,
      });
    }
    // Keep the pre-effort source for the next candidate; an incapable tier here does not
    // erase the authored tier for a later model which accepts it.
    this.#req = selected;
    this.#lastProvider = providerId;
    this.#lastIssuer = issuer;
    return withEntryModel(selected, entry.model, entry.provider).reasoningEffort ===
      selected.reasoningEffort
      ? selected
      : withoutOwnedRequestEffort(selected);
  }

  /** Allocate the next 1-based attempt record skeleton for this entry. */
  next(
    entry: FallbackPlanEntry,
    extra?: Pick<InternalAttemptRecord, 'outcome' | 'skipReason'>,
  ): InternalAttemptRecord {
    this.#attemptNumber += 1;
    return {
      attemptNumber: this.#attemptNumber,
      contentReceived: false,
      providerInvoked: false,
      customEndpoint: entry.provider.customEndpoint === true,
      provider: entry.provider.id,
      model: entry.model,
      outcome: extra?.outcome ?? 'failed',
      ...(extra?.skipReason === undefined ? {} : { skipReason: extra.skipReason }),
    };
  }
}

/**
 * Single-shot façade over {@link FallbackChain} for the common non-streaming case — constructs a
 * transient chain and runs `generate`. Use the class directly when you need streaming or want the
 * per-binding rate-limit cooldown to persist across calls.
 */
export function withFallback(
  plan: readonly FallbackPlanEntry[],
  req: LlmRequest,
  options: FallbackChainOptions,
): Promise<LlmResult> {
  return new FallbackChain(plan, options).generate(req);
}
