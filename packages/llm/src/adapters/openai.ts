import { requestEvidenceFields } from './request-evidence.js';
import { discoveryFetch } from './inventory-page.js';
import {
  openAiUsage,
  chatUsageObservation,
  type NativeUsageObservation,
  NativeStreamUsage,
  usageApplicability,
  nativeFieldPresent,
  hasChatAudio,
  requireMediaUsage,
  type UsageApplicability,
} from './native-usage.js';
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from 'openai';

import {
  canonicalMediaMimeType,
  isPrivateOrLocalHost,
  urlHasCredentials,
  type AbortSignalLike,
  type ContentPart,
  mediaModalityOf,
  type StopReason,
} from '@relavium/shared';

import {
  ProviderInvocationWork,
  retiringStream,
  isProviderInvocationCancelled,
  captureInvocationOptions,
  trackNativeInvocation,
  trackNativeMediaInvocation,
  withChatDispatchObserver,
  type ProviderFetch,
} from './invocation-work.js';
import { assertStreamable, assertSupported } from '../capabilities.js';
import {
  InvalidBaseUrlError,
  UnsupportedCapabilityError,
  UnsupportedRequestDataError,
} from '../errors.js';
import {
  LlmProviderError,
  kindFromHttpStatus,
  makeLlmError,
  missingMediaResult,
} from '../llm-error.js';
import { catalogModel, catalogModelIds, modelAccepts } from '../catalog/lookup.js';
import { isNonChatModelId } from '../model-kind.js';
import {
  InvalidOutputCapPlanError,
  mutableOutputCapNativeOptions,
  mutableOwnedRequest,
  prepareOwnedRequest,
  type EndpointKind,
  type PreparedOutputCapPlan,
} from '../output-cap.js';
import { DEEPSEEK_WIRE, acceptedTiers, openAiWireValue } from '../reasoning-wire.js';
import { normalizeToolCall, toWire } from '../tool-normalizer.js';
import type {
  CapabilityFlags,
  LlmError,
  LlmErrorKind,
  LlmMessage,
  LlmProvider,
  LlmInvocationOptions,
  LlmRequest,
  LlmResult,
  MediaGenRequest,
  MediaGenResult,
  MediaJobStatus,
  ModelListing,
  ProviderId,
  BuiltInProviderId,
  StreamChunk,
  ToolChoice,
  ToolDef,
  UsageEvidence,
} from '../types.js';

import {
  CONTEXT_SEAM_DEFAULTS,
  REASONING_ID,
  assertListModelsShape,
  assertMediaCapabilities,
  assertNoStreamingMediaOutput,
  boundedListModels,
  decodeMediaJobId,
  encodeMediaJobId,
  isAbortSignal,
  isRecord,
  schemaRecord,
  redactKey,
  toModelListing,
  readRetryAfter,
} from './shared.js';

/**
 * The shared OpenAI-compatible adapter (1.G) — one implementation over the `openai` SDK serving both
 * **OpenAI** and **DeepSeek** (DeepSeek via a custom `baseURL`, no separate dependency). Like the
 * Anthropic adapter it lives behind the `@relavium/llm` seam: the SDK is imported only here, and no
 * vendor type crosses back out (`generate` → `LlmResult`, `stream` → `StreamChunk`s, failures →
 * `LlmError`). The provider id (`openai` | `deepseek`) selects cost pricing + capabilities while one
 * fold/normalization path is shared. See
 * [llm-provider-seam.md](../../../../docs/reference/shared-core/llm-provider-seam.md).
 */

const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

/**
 * The HOSTS whose APIs are the providers' own — the ones this adapter's dialect rules are written against.
 *
 * Classified by host, not by "did a caller pass a base URL string". A user who registers OpenAI with its own
 * endpoint spelled out (`relavium provider add openai --base-url https://api.openai.com/v1/`) IS on the official
 * API, and the CLI stores the URL VERBATIM — so a trailing slash, or `/v1` versus no `/v1`, is enough to miss a
 * string comparison. Missing it would send the deprecated `max_tokens` to a reasoning model that rejects it, and
 * skip the output clamp: the exact bug this work removes, restored on the official endpoint by a typo.
 */
const OFFICIAL_HOSTS: Readonly<Record<OpenAiProviderId, string>> = {
  openai: 'api.openai.com',
  deepseek: 'api.deepseek.com',
};

/**
 * Is this base URL the provider's OWN API?
 *
 * The trailing dot is not pedantry: `api.openai.com.` is a legitimate fully-qualified spelling that DNS resolves
 * identically, the CLI stores a `--base-url` VERBATIM, and the adjacent SSRF check already normalizes it away. Left
 * unnormalized here it would classify the REAL official endpoint as custom — deprecated field, no clamp — which is
 * the bug this work removes, reinstated by a dot.
 *
 * An unparseable URL is treated as custom: the conservative side, and unreachable in practice (`assertHttpsBaseUrl`
 * has already parsed it by the time we get here). Belt only.
 */
export function endpointKindFor(
  providerId: OpenAiProviderId,
  baseURL: string | undefined,
): EndpointKind {
  if (baseURL === undefined) return 'official'; // no override at all — our own default
  try {
    const host = new URL(baseURL).hostname.toLowerCase().replace(/\.$/, '');
    return host === OFFICIAL_HOSTS[providerId] ? 'official' : 'custom';
  } catch {
    return 'custom';
  }
}

/**
 * OpenAI's common-path capability surface. 1.AE wires the real media input matrix (image, audio,
 * document in) and sets `vision` to the derived alias of `media.input.image`. DeepSeek remains
 * text-only (no multimodal support).
 */
const OPENAI_SUPPORTS: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: true,
  vision: true,
  promptCache: true,
  reasoning: false,
  media: {
    // document stays false until handle resolution lands (1.AF): base64 documents are blocked by the
    // seam ceiling (INLINE_MEDIA_CEILING.document = 0) and url/handle sources are rejected by the
    // adapter, so advertising document:true would be "advertised-but-unsendable" (ADR-0031).
    input: { image: true, audio: true, video: false, document: false },
    outputCombinations: [['text'], ['text', 'audio']],
    surface: 'chat', // inline audio is a chat turn; gpt-image-1/Sora generative endpoints are 1.AG Section C/D
  },
};

/** DeepSeek's capability surface (deepseek-v4-flash / -pro both expose thinking; text-only — no media, ADR-0031). */
const DEEPSEEK_SUPPORTS: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: true,
  vision: false,
  promptCache: true,
  reasoning: true,
  media: {
    input: { image: false, audio: false, video: false, document: false },
    outputCombinations: [],
    surface: 'chat', // DeepSeek: text-only, no media generation — 1.AG/ADR-0045 §1
  },
};

// --- Normalization: OpenAI wire → canonical ---------------------------------------------------

/** Map an OpenAI/DeepSeek finish reason to the canonical 5-value enum. */
export function mapStopReason(reason: string | null | undefined): StopReason {
  switch (reason) {
    case 'length':
      return 'length';
    case 'tool_calls':
    case 'function_call':
      return 'tool_use';
    case 'content_filter':
      return 'content_filter';
    default:
      // 'stop' / null / a future reason the SDK doesn't type → graceful 'stop' (matches Anthropic).
      return 'stop';
  }
}

/**
 * Map OpenAI/DeepSeek usage to the canonical **NET** `Usage`. `prompt_tokens` is **gross** (it
 * includes cache reads), so net input = `prompt_tokens − cached`. The cache count comes from
 * OpenAI's `prompt_tokens_details.cached_tokens` or DeepSeek's top-level `prompt_cache_hit_tokens`.
 */
export function mapUsage(
  raw: unknown,
  deepseek = false,
  applicable: UsageApplicability = {},
): UsageEvidence {
  return openAiUsage(raw, deepseek, applicable);
}

/** Read modality controls from the exact owned lowering before handing its mutable copy to the SDK. */
function billingApplicability(req: LlmRequest, body: OpenAiCompatibleBody): UsageApplicability {
  const applicable = usageApplicability(req);
  return {
    ...applicable,
    outputAudio:
      applicable.outputAudio ||
      (Array.isArray(body.modalities) && body.modalities.includes('audio')),
  };
}

/** OpenAI tool-call arguments arrive as a JSON string; parse to the canonical `args` (empty → `{}`). */
function parseToolArgs(raw: string): unknown {
  try {
    return JSON.parse(raw.length > 0 ? raw : '{}');
  } catch {
    // Deliberate (prior review decision, locked by a unit test): a malformed provider tool-arg
    // payload degrades to {} rather than throwing and failing the whole result. A stricter
    // surface-as-fatal alternative was raised in PR #9 review and intentionally not adopted.
    return {};
  }
}

/** OpenAI's accepted inline-audio output formats (a closed union on the SDK param) — used to narrow a
 *  caller-supplied `providerOptions.audio.format` to a valid value (default `wav`). */
const OPENAI_AUDIO_FORMATS = ['wav', 'aac', 'mp3', 'flac', 'opus', 'pcm16'] as const;

/** Map a requested image-out MIME (`MediaGenRequest.mimeType`) to OpenAI's image `output_format` enum, or
 *  `undefined` to leave the default (gpt-image-1 → PNG). Only the gpt-image-1-supported formats are honored. */
function imageOutputFormat(mimeType: string | undefined): 'png' | 'jpeg' | 'webp' | undefined {
  if (mimeType === undefined) return undefined;
  switch (canonicalOutputMime(mimeType)) {
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpeg';
    case 'image/webp':
      return 'webp';
    default:
      throw unsupportedOutputFormat();
  }
}

function unsupportedOutputFormat(provider: ProviderId = 'openai'): LlmProviderError {
  return new LlmProviderError(
    makeLlmError({
      provider,
      kind: 'bad_request',
      message: 'Unsupported media output format',
    }),
  );
}

function canonicalOutputMime(value: string): string {
  try {
    return canonicalMediaMimeType(value);
  } catch {
    throw unsupportedOutputFormat();
  }
}

/** gpt-image-1 frame sizes (1.AH A6). */
type ImageSize = '1024x1024' | '1024x1536' | '1536x1024' | 'auto';
/** gpt-image-1 quality tiers (1.AH A6). */
type ImageQuality = 'low' | 'medium' | 'high' | 'auto';

/** Optional gpt-image-1 `size` knob from `providerOptions.image.size` (mirrors ttsVoice's providerOptions
 *  nesting); an unrecognized value is dropped so the model default applies. providerOptions rides the
 *  REQUEST BODY only — never the SDK RequestOptions (which holds baseURL/headers) — so no SSRF surface. */
function imageSize(providerOptions: MediaGenRequest['providerOptions']): ImageSize | undefined {
  const imageOpts = isRecord(providerOptions) ? providerOptions['image'] : undefined;
  const size = isRecord(imageOpts) ? imageOpts['size'] : undefined;
  return size === '1024x1024' || size === '1024x1536' || size === '1536x1024' || size === 'auto'
    ? size
    : undefined;
}

/** Optional gpt-image-1 `quality` knob from `providerOptions.image.quality`; an unrecognized value is dropped. */
function imageQuality(
  providerOptions: MediaGenRequest['providerOptions'],
): ImageQuality | undefined {
  const imageOpts = isRecord(providerOptions) ? providerOptions['image'] : undefined;
  const quality = isRecord(imageOpts) ? imageOpts['quality'] : undefined;
  return quality === 'low' || quality === 'medium' || quality === 'high' || quality === 'auto'
    ? quality
    : undefined;
}

/** Map a requested output-audio `format` (providerOptions.audio.format) to its MIME — OpenAI's response
 *  echoes no format, so the requested one types the media part. Defaults to `audio/wav` (OpenAI's default). */
export function outputAudioMime(req: LlmRequest): string {
  const opts = req.providerOptions;
  const audio = isRecord(opts) ? opts['audio'] : undefined;
  switch (isRecord(audio) ? audio['format'] : undefined) {
    case 'mp3':
      return 'audio/mpeg';
    case 'opus':
      return 'audio/opus';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    case 'pcm16':
      return 'audio/L16';
    default:
      return 'audio/wav';
  }
}

/** Fold a non-streaming assistant message into canonical content parts (text + tool_call + inline audio). */
export function mapContent(
  message: {
    content: string | null;
    // DeepSeek-R1 / Kimi return reasoning as a top-level field the OpenAI SDK does not type; the SDK
    // passes unknown response fields through, so it is present at runtime when the model emits it.
    reasoning_content?: string | null;
    tool_calls?:
      | ReadonlyArray<{ id: string; function?: { name: string; arguments: string } }>
      | undefined;
    // Inline audio-out (modalities ['text','audio']): base64 audio + its transcript (1.AG/ADR-0046).
    audio?: { data: string; transcript?: string | null } | null;
  },
  provider: ProviderId,
  audioMime = 'audio/wav',
): ContentPart[] {
  const parts: ContentPart[] = [];
  if (
    message.reasoning_content !== null &&
    message.reasoning_content !== undefined &&
    message.reasoning_content.length > 0
  ) {
    parts.push({ type: 'reasoning', text: message.reasoning_content });
  }
  if (message.content !== null && message.content.length > 0) {
    parts.push({ type: 'text', text: message.content });
  }
  // Inline audio-out (1.AG/ADR-0046): surface the spoken transcript as a text part PLUS the audio as an
  // in-flight base64 media part; the engine de-inlines the media to a handle at #emitDurable (1.AF).
  // OpenAI sets `message.content` to null when audio output is requested, so the transcript text and the
  // `content` text above are mutually exclusive in practice — the transcript is not a duplicate of `content`.
  if (message.audio !== null && message.audio !== undefined && message.audio.data.length > 0) {
    const transcript = message.audio.transcript ?? '';
    if (transcript.length > 0) {
      parts.push({ type: 'text', text: transcript });
    }
    parts.push({
      type: 'media',
      mimeType: audioMime,
      source: { kind: 'base64', data: message.audio.data },
    });
  }
  for (const call of message.tool_calls ?? []) {
    if (call.function === undefined) {
      continue; // custom (non-function) tool calls are off the common path
    }
    parts.push(
      normalizeToolCall(provider, {
        id: call.id,
        name: call.function.name,
        args: parseToolArgs(call.function.arguments),
      }),
    );
  }
  return parts;
}

/** The first non-empty string of the candidates, else undefined — the normalized error `code`. */
function firstNonEmptyString(...values: readonly unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

/** An OpenAI content-policy / moderation rejection code (image-gen + chat). Its own fatal cause, not a
 *  generic bad_request — so `codeForLlmError` yields `content_filter` (1.AG/ADR-0045 §6). */
function isContentPolicyCode(code: string | undefined): boolean {
  return code === 'content_policy_violation' || code === 'moderation_blocked';
}

/** Normalize an SDK `APIError` into an `LlmError`, typed by the structural subset it reads. */
function mapOpenAiApiError(
  err: {
    status?: unknown;
    code?: unknown;
    type?: unknown;
    message: string;
    // #W15-22: declared on the PARAMETER instead of cast back on at the call site. The old form asserted a
    // `headers` field onto a type that did not have one — an assertion that would have kept compiling if the
    // shape ever changed. `readRetryAfter` is already fully defensive about what it receives.
    headers?: { readonly get?: unknown } | undefined;
  },
  provider: ProviderId,
): LlmError {
  const status = typeof err.status === 'number' ? err.status : undefined;
  const code = firstNonEmptyString(err.code, err.type);
  // #279: the provider's own requested wait, when it sent one. A value object (not a thrown APIError) has no
  // headers, so this is genuinely optional — absent means "no instruction", never "wait zero".
  const retryAfterMs = readRetryAfter(err.headers);
  // A content-policy block normalizes to content_filter regardless of HTTP status (a moderation 400 would
  // otherwise map to bad_request) — the wired image-gen path then delivers the documented taxonomy.
  let kind: LlmErrorKind;
  if (isContentPolicyCode(code)) {
    kind = 'content_filter';
  } else if (
    status === 400 &&
    ((provider === 'openai' && code === 'context_length_exceeded') ||
      (provider === 'deepseek' &&
        code === 'invalid_request_error' &&
        /This model's maximum context length is \d+ tokens\. However, you requested \d+ tokens/u.test(
          err.message,
        )))
  ) {
    kind = 'context_overflow';
  } else if (status === undefined) {
    kind = 'unknown';
  } else {
    kind = kindFromHttpStatus(status);
  }
  return makeLlmError({
    provider,
    kind,
    message: err.message,
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    ...(status === undefined ? {} : { status }),
    ...(code === undefined ? {} : { code }),
  });
}

/** The pure classification — an SDK throwable → a normalized `LlmError` (before any key redaction). */
function classifyOpenAiError(err: unknown, provider: ProviderId): LlmError {
  if (err instanceof APIUserAbortError) {
    return makeLlmError({ provider, kind: 'cancelled', message: 'request aborted' });
  }
  if (err instanceof APIConnectionTimeoutError) {
    return makeLlmError({ provider, kind: 'timeout', message: err.message });
  }
  if (err instanceof APIConnectionError) {
    return makeLlmError({ provider, kind: 'transport', message: err.message });
  }
  if (err instanceof APIError) {
    return mapOpenAiApiError(err, provider);
  }
  // A NATIVE abort — a `DOMException`/`Error` named 'AbortError' thrown by `fetch`/`Response.arrayBuffer()`
  // when the signal fires DURING a binary body read (TTS `audio.speech`, Sora `downloadContent`). These
  // bypass the SDK's `APIUserAbortError` wrapper (the read is outside the SDK request), so classify by name
  // → `cancelled`, not the catch-all `unknown`.
  if (err instanceof Error && err.name === 'AbortError') {
    return makeLlmError({ provider, kind: 'cancelled', message: 'request aborted' });
  }
  return makeLlmError({
    provider,
    kind: 'unknown',
    message: err instanceof Error ? err.message : 'unknown provider error',
  });
}

/**
 * Classify any SDK throwable into a normalized `LlmError` — no vendor error shape escapes. When the resolved `key`
 * is passed (`generate`/`stream`/media, which have it in scope), the message/code are **exact-key-redacted**
 * (`redactKey`) before returning — the shape-based `scrubSecrets` (`Bearer …`/`sk-…`/`AIza…`) inside `makeLlmError`
 * CANNOT match a CUSTOM OpenAI-compatible endpoint's OPAQUE key (2.5.G S9, ADR-0065), so a hostile/misconfigured
 * proxy that echoes the received credential in its error body would otherwise leak the real key into the plaintext
 * `history.db` / `--json` / the TUI (CLAUDE.md #6). This mirrors `boundedListModels`'s exact-redaction for `listModels`.
 */
export function openaiErrorToLlmError(err: unknown, provider: ProviderId, key?: string): LlmError {
  if (isProviderInvocationCancelled(err)) {
    return makeLlmError({ provider, kind: 'cancelled', message: 'provider invocation cancelled' });
  }
  const base = err instanceof LlmProviderError ? err.llmError : classifyOpenAiError(err, provider);
  if (key === undefined || key.length === 0) return base;
  return makeLlmError({
    provider: base.provider,
    kind: base.kind,
    message: redactKey(base.message, key),
    ...(base.status === undefined ? {} : { status: base.status }),
    // Carried through the re-wrap: dropping it here would silently discard the provider's Retry-After on
    // exactly the custom-endpoint path that most needs a polite retry (#279).
    ...(base.retryAfterMs === undefined ? {} : { retryAfterMs: base.retryAfterMs }),
    ...(base.code === undefined ? {} : { code: redactKey(base.code, key) }),
  });
}

// --- Param-rejection self-healing (models.dev data vs the live API) ----------------------------

/**
 * models.dev is the catalog's source of truth, but a model's published capabilities can OUTRUN its real API:
 * `gpt-5.6-luna` lists `reasoning_effort: ['none','low','medium','high','xhigh','max']`, yet the live endpoint
 * 400s on `high`/`medium`. The capability gate (`modelAccepts` / `acceptedTiers`) trusts the catalog, so a wrong
 * "accepted" datum reaches the wire and the turn hard-fails `validation` — the exact class of error the maintainer
 * asked to never see again, on any model or provider.
 *
 * A 400 naming a droppable tuning parameter can trigger a bounded retry without it. The rejection
 * belongs to the current invocation and cannot change a later call's temperature or reasoning tier.
 * Only tuning parameters can be dropped.
 * `tools`, `messages`, `model`, and `response_format` are NEVER auto-stripped — losing them would silently change
 * what was asked, so they stay a loud, honest error rather than a wrong-but-quiet success.
 */
const DROPPABLE_PARAMS = ['reasoning_effort', 'temperature'] as const;
type DroppableParam = (typeof DROPPABLE_PARAMS)[number];

/** Rejections belong only to the current invocation. Even identical URLs and
 * model names can represent different credentials, profiles or entitlements. */
interface RejectionScope {
  readonly endpoint: EndpointKind;
  readonly learned: Set<string>;
}
const knownReasoningValues: ReadonlySet<unknown> = new Set([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

function rejectionKey(
  provider: ProviderId,
  scope: RejectionScope,
  model: string,
  param: DroppableParam,
  value: unknown,
): string | undefined {
  const prefix = JSON.stringify([provider, scope.endpoint, model, param]);
  if (param === 'temperature')
    return typeof value === 'number' && Number.isFinite(value) ? prefix : undefined;
  // Only store recognized wire values, never an arbitrary providerOptions string.
  return typeof value === 'string' && knownReasoningValues.has(value)
    ? `${prefix} ${value}`
    : undefined;
}

function hasLearnedRejection(
  provider: ProviderId,
  scope: RejectionScope,
  model: string,
  param: DroppableParam,
  value: unknown,
): boolean {
  const key = rejectionKey(provider, scope, model, param, value);
  return key !== undefined && scope.learned.has(key);
}

/**
 * The DROPPABLE tuning param a 400 blames, or `undefined` when the failure is not a droppable-param rejection (so
 * it surfaces normally). OpenAI names it in `error.param`; a custom OpenAI-compatible gateway may only echo it in
 * the message, so that is scanned as a fallback.
 */
function rejectedDroppableParam(err: unknown): DroppableParam | undefined {
  if (!(err instanceof APIError) || err.status !== 400) return undefined;
  const named = err.param;
  if (typeof named === 'string') {
    // The API named the EXACT param — trust it authoritatively. A droppable one is self-healed; a named
    // NON-droppable param (`model`, `messages`, `response_format`, …) surfaces normally and is NEVER re-guessed via
    // the message scan below (else a 400 on `model` whose prose merely mentions "temperature" would wrongly learn a
    // permanent temperature rejection).
    return DROPPABLE_PARAMS.find((param) => param === named);
  }
  // No structured `param` (a custom OpenAI-compatible gateway that only echoes the name in prose) — scan as a
  // fallback. Reached only when the API did NOT name a param, so it cannot override an authoritative one.
  for (const param of DROPPABLE_PARAMS) {
    if (err.message.includes(`'${param}'`)) return param;
  }
  return undefined;
}

/**
 * Run `createOnce` (which builds the body via {@link buildCommonBody} and calls the SDK), self-healing a
 * droppable-param 400: LEARN the rejected param and RETRY — `createOnce` rebuilds, and `buildCommonBody` now skips
 * the learned param, so the retry carries a body the API accepts. BOUNDED by the droppable-param count: a genuinely
 * bad request (a 400 blaming a non-droppable param, or one that keeps failing after its param is already learned)
 * surfaces after at most a couple of tries — never a loop. Serves both `generate` and the streamed create.
 */
async function createWithParamFallback<T>(
  createOnce: (captureTuning: (body: OpenAiCompatibleBody) => void) => Promise<T>,
  provider: ProviderId,
  scope: RejectionScope,
  model: string,
  assertActive?: () => void,
  beforeNativeRetry?: (error: unknown) => Promise<void>,
  work?: ProviderInvocationWork,
): Promise<T> {
  // Bound retries by parameter even when the exact wire value changes.
  const strippedHere = new Set<DroppableParam>();
  for (;;) {
    assertActive?.();
    const sent = new Map<DroppableParam, string>();
    try {
      return await createOnce((body) => {
        for (const param of DROPPABLE_PARAMS) {
          const key = rejectionKey(provider, scope, model, param, body[param]);
          if (key !== undefined) sent.set(param, key);
        }
      });
    } catch (err) {
      assertActive?.();
      if (
        provider === 'openai' &&
        scope.endpoint === 'official' &&
        err instanceof APIError &&
        err.status === 400 &&
        /^400 Function tools with reasoning_effort are not supported for [\w.-]+ in \/v1\/chat\/completions\./u.test(
          err.message,
        )
      ) {
        // Omitting the field restores the provider's default reasoning, which can reject the same tools.
        throw new LlmProviderError(
          makeLlmError({
            provider,
            kind: 'bad_request',
            status: 400,
            code: 'chat_tools_reasoning_conflict',
            message: 'OpenAI Chat Completions rejected the combination of tools and reasoning.',
          }),
        );
      }
      const param = rejectedDroppableParam(err);
      const key = param === undefined ? undefined : sent.get(param);
      if (
        param === undefined ||
        key === undefined ||
        (work !== undefined &&
          (param !== 'temperature' || !(err instanceof APIError) || err.param !== param)) ||
        (provider === 'deepseek' && param === 'reasoning_effort') ||
        strippedHere.has(param) ||
        strippedHere.size >= DROPPABLE_PARAMS.length
      ) {
        throw err;
      }
      await beforeNativeRetry?.(err);
      work?.prepareRepair();
      assertActive?.();
      strippedHere.add(param);
      scope.learned.add(key);
    }
  }
}

// --- Live model discovery: the id-only list filter (ADR-0064 §3) ------------------------------

/**
 * The CATALOG's ids for one OpenAI-compatible provider — unioned into the live list so a **cost-eligible** id
 * ALWAYS survives the id-family heuristic (ADR-0064 §3), even if a priced id does not match a
 * `gpt`/`o`/`chat`/`deepseek` family.
 *
 * Its source is now the generated catalog snapshot (ADR-0071), not the hand-typed pricing table it replaced —
 * eighty-odd models wider, which is the point. That breadth is NOT a licence to smuggle a non-chat model past the
 * deny-list, so `isNonChatModelId` still filters it (an embedding is priced, and is still not something you can
 * chat with; see `keepOpenAiModelId`).
 */
export function pricedModelIdsFor(provider: ProviderId): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const id of catalogModelIds()) {
    if (catalogModel(id)?.provider === provider) ids.add(id);
  }
  return ids;
}

/**
 * Keep an OpenAI/DeepSeek model id iff it is a chat-capable text model (ADR-0064 §3). A priced id is kept
 * unconditionally (cost-eligibility wins); otherwise `ft:` fine-tunes and every non-chat family ({@link isNonChatModelId})
 * family are denied, and only the `gpt` / `o<digit>` / `deepseek` / `*chat*` families are kept. Pure +
 * unit-tested.
 */
export function keepOpenAiModelId(id: string, pricedIds: ReadonlySet<string>): boolean {
  if (pricedIds.has(id)) {
    return true;
  }
  const lower = id.toLowerCase();
  if (lower.startsWith('ft:')) {
    return false;
  }
  if (isNonChatModelId(id)) {
    return false;
  }
  return (
    lower.startsWith('gpt') ||
    /^o\d/.test(lower) ||
    lower.startsWith('deepseek') ||
    lower.includes('chat')
  );
}

// --- Request building: canonical → OpenAI wire -----------------------------------------------

type ToolCallPart = Extract<ContentPart, { type: 'tool_call' }>;
type ToolResultPart = Extract<ContentPart, { type: 'tool_result' }>;

/**
 * The §1.4 fix: unflatten user content from `textOf()` to `ChatCompletionContentPart[]`,
 * preserving `image_url` and `input_audio` media parts. When no media parts are present,
 * emit the existing simple `{ role: 'user', content: string }` (backwards-compat).
 */
function toOpenAiUserContent(
  content: readonly ContentPart[],
  provider: ProviderId,
): string | OpenAI.ChatCompletionContentPart[] {
  // Single pass: build the structured parts while noting whether any media is present. A media-free
  // user message stays a plain string (backwards-compat); otherwise the structured array is sent.
  const parts: OpenAI.ChatCompletionContentPart[] = [];
  let hasMedia = false;
  for (const part of content) {
    if (part.type === 'text') {
      parts.push({ type: 'text', text: part.text });
    } else if (part.type === 'media') {
      hasMedia = true;
      parts.push(toOpenAiMediaPart(part, provider));
    }
    // tool_call / tool_result / reasoning are not user content — handled per-role elsewhere.
  }
  if (!hasMedia) {
    return parts.map((part) => (part.type === 'text' ? part.text : '')).join('');
  }
  return parts;
}

/** A typed `bad_request` for an unsendable media shape (never a silent drop — ADR-0031). Carries the real
 *  provider so the shared OpenAI/DeepSeek adapter attributes the error correctly. */
function openAiBadRequest(provider: ProviderId, message: string): LlmProviderError {
  return new LlmProviderError({ kind: 'bad_request', retryable: false, message, provider });
}

/** Map OpenAI's two accepted input-audio formats; reject any other audio subtype rather than mis-tagging
 *  it as `wav` (so `audio/mpeg` — the canonical MP3 MIME — is `mp3`, and `audio/ogg` etc. fail loud). */
function openAiAudioFormat(provider: ProviderId, mimeType: string): 'mp3' | 'wav' {
  const subtype = mimeType.split('/')[1]?.split(';')[0]?.toLowerCase() ?? '';
  if (subtype === 'mp3' || subtype === 'mpeg') return 'mp3';
  if (subtype === 'wav' || subtype === 'wave' || subtype === 'x-wav') return 'wav';
  throw openAiBadRequest(
    provider,
    `OpenAI input audio supports only mp3 and wav, not '${mimeType}'`,
  );
}

/**
 * Lower one media part to an OpenAI content part. Only **base64** sources are sent: a `url` source is
 * NEVER forwarded (ADR-0031 §A7 — a media url is fetched by the host/engine, never the adapter), and a
 * `handle` is resolved before egress (1.AF). image → `image_url`, audio → `input_audio`; video/document
 * are not input-supported (the capability gate rejects them — this throws as a fail-closed backstop).
 */
function toOpenAiMediaPart(
  part: Extract<ContentPart, { type: 'media' }>,
  provider: ProviderId,
): OpenAI.ChatCompletionContentPart {
  const modality = mediaModalityOf(part.mimeType);
  if (modality === 'image') {
    if (part.source.kind !== 'base64') {
      throw openAiBadRequest(
        provider,
        `OpenAI does not support ${part.source.kind}-source image input — use base64 (1.AF)`,
      );
    }
    return {
      type: 'image_url',
      image_url: { url: `data:${part.mimeType};base64,${part.source.data}` },
    };
  }
  if (modality === 'audio') {
    if (part.source.kind !== 'base64') {
      throw openAiBadRequest(
        provider,
        `OpenAI does not support ${part.source.kind}-source audio input — use base64 (1.AF)`,
      );
    }
    return {
      type: 'input_audio',
      input_audio: { data: part.source.data, format: openAiAudioFormat(provider, part.mimeType) },
    };
  }
  throw openAiBadRequest(provider, `OpenAI does not support ${modality ?? 'unknown'} media input`);
}

/** Extract the text content of a message for contexts where only text is expected (assistant, tool). */
function textOf(content: readonly ContentPart[]): string {
  return content.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

/** Neither compatible chat protocol lowers tool-result attachments to wire content. */
function assertToolResultMediaSupported(provider: ProviderId, req: LlmRequest): void {
  if (
    req.messages.some((message) =>
      message.content.some((part) => part.type === 'tool_result' && (part.media?.length ?? 0) > 0),
    )
  )
    throw new UnsupportedCapabilityError(
      provider,
      'media',
      'tool-result media is not supported by this adapter',
    );
}

/** Map one canonical message to one or more OpenAI message params (tool results split out). */
function toOpenAiMessages(
  message: LlmMessage,
  provider: ProviderId,
): OpenAI.ChatCompletionMessageParam[] {
  switch (message.role) {
    case 'user': {
      const content = toOpenAiUserContent(message.content, provider);
      return [{ role: 'user', content }];
    }
    case 'assistant': {
      if (message.content.some((part) => part.type === 'media')) {
        // Provider-OUTPUT media is de-inlined to a handle and never replayed (ADR-0031); a media part on
        // an assistant turn is a misuse — fail loud rather than silently drop it via textOf.
        throw openAiBadRequest(
          provider,
          'assistant-role media is not supported (provider output media is not replayed)',
        );
      }
      const toolCalls = message.content
        .filter((part): part is ToolCallPart => part.type === 'tool_call')
        .map((part) => ({
          id: part.id,
          type: 'function' as const,
          function: { name: part.name, arguments: JSON.stringify(part.args) ?? '{}' },
        }));
      const msg: OpenAI.ChatCompletionAssistantMessageParam = { role: 'assistant' };
      const text = textOf(message.content);
      if (text.length > 0) {
        msg.content = text;
      }
      if (toolCalls.length > 0) {
        msg.tool_calls = toolCalls;
      }
      // An assistant message that lowered to neither text nor tool calls (e.g. reasoning-only — reasoning
      // is ephemeral and never replayed, ADR-0030) would be wire-invalid; emit empty content instead.
      if (msg.content === undefined && msg.tool_calls === undefined) {
        msg.content = '';
      }
      return [msg];
    }
    case 'tool':
      // Each tool_result rides in its own {role:'tool'} message keyed by the tool-call id.
      // Nonempty attachments on the part were refused by the adapter-entry gate.
      return message.content
        .filter((part): part is ToolResultPart => part.type === 'tool_result')
        .map((part) => ({
          role: 'tool',
          tool_call_id: part.toolCallId,
          content:
            typeof part.result === 'string' ? part.result : (JSON.stringify(part.result) ?? ''),
        }));
  }
}

/** Lower reviewed Chat Completions messages using the same role and tool mapping as built-ins. */
export function profiledChatMessages(
  request: LlmRequest,
  provider: ProviderId,
  systemRole: 'system' | 'developer',
  textParts: boolean,
  evren?: { readonly video: boolean },
): readonly object[] {
  assertToolResultMediaSupported(provider, request);
  const serialize = (message: OpenAI.ChatCompletionMessageParam): object =>
    textParts && 'content' in message && typeof message.content === 'string'
      ? { ...message, content: [{ type: 'text', text: message.content }] }
      : message;
  let images = 0;
  let videos = 0;
  const messages = request.messages.flatMap((message) => {
    if (evren && message.content.some((part) => part.type === 'media')) {
      if (message.role !== 'user')
        throw openAiBadRequest(provider, 'EVREN media requires a user message.');
      return [
        {
          role: 'user',
          content: message.content.map((part) => {
            if (part.type === 'text') return { type: 'text', text: part.text };
            if (part.type !== 'media' || part.source.kind !== 'base64')
              throw openAiBadRequest(provider, 'Use inline EVREN media.');
            if (evren.video && part.mimeType === 'video/mp4') {
              if (++videos > 1)
                throw openAiBadRequest(provider, 'Only one EVREN video per request is supported.');
              return {
                type: 'video_url',
                video_url: { url: 'data:video/mp4;base64,' + part.source.data },
              };
            }
            if (++images > 8)
              throw openAiBadRequest(
                provider,
                'Use at most eight images in the conversation to avoid dropping older images.',
              );
            return toOpenAiMediaPart(part, provider);
          }),
        },
      ];
    }
    return toOpenAiMessages(message, provider).map(serialize);
  });
  return request.system === undefined
    ? messages
    : [serialize({ role: systemRole, content: request.system }), ...messages];
}

function toOpenAiTool(toolDef: ToolDef, provider: ProviderId): OpenAI.ChatCompletionTool {
  const wire = toWire(toolDef, 'openai');
  if (!('function' in wire)) {
    throw new Error('unreachable: the OpenAI wire shape always carries a function');
  }
  const fn: OpenAI.ChatCompletionFunctionTool['function'] = {
    name: wire.function.name,
    parameters: schemaRecord(wire.function.parameters, provider),
  };
  if (wire.function.description !== undefined) {
    fn.description = wire.function.description;
  }
  return { type: 'function', function: fn };
}

function toOpenAiToolChoice(choice: ToolChoice): OpenAI.ChatCompletionToolChoiceOption {
  if (choice === 'auto') {
    return 'auto';
  }
  if (choice === 'none') {
    return 'none';
  }
  if (choice === 'required') {
    return 'required';
  }
  return { type: 'function', function: { name: choice.name } };
}

/** OpenAI requires the json_schema `name` to match `^[a-zA-Z0-9_-]{1,64}$`; sanitize a caller's name. */
function toJsonSchemaName(name: string | undefined): string {
  if (name === undefined) {
    return 'response';
  }
  const sanitized = name.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return sanitized.length > 0 ? sanitized : 'response';
}

/** The shared request body: the OpenAI non-streaming params PLUS DeepSeek's `thinking` extension (a Relavium-local
 *  optional field the OpenAI-compatible endpoint accepts; assignable to the SDK create() param as an extra key). */
type OpenAiCompatibleBody = Omit<OpenAI.ChatCompletionCreateParamsNonStreaming, 'stream'> & {
  thinking?: { readonly type: 'disabled' };
};

function chatRequestEvidence(req: LlmRequest, body: OpenAiCompatibleBody) {
  const legacy = Object.hasOwn(body, 'max_tokens') ? body.max_tokens : undefined;
  const current = Object.hasOwn(body, 'max_completion_tokens')
    ? body.max_completion_tokens
    : undefined;
  if (legacy !== undefined && current !== undefined) return {};
  return requestEvidenceFields(
    req,
    legacy === undefined ? current : legacy,
    Object.hasOwn(body, 'reasoning_effort') || Object.hasOwn(body, 'thinking'),
  );
}

/** The shared request body (everything except the `stream` discriminant each method sets). */
function buildCommonBody(
  req: LlmRequest,
  provider: ProviderId,
  capPlan: PreparedOutputCapPlan,
  scope: RejectionScope,
  preserveEffort = false,
): OpenAiCompatibleBody {
  const messages: OpenAI.ChatCompletionMessageParam[] = [];
  if (req.system !== undefined) {
    messages.push({ role: 'system', content: req.system });
  }
  for (const message of req.messages) {
    messages.push(...toOpenAiMessages(message, provider));
  }
  const body: OpenAiCompatibleBody = {
    model: req.model,
    messages,
  };
  if (req.tools !== undefined) {
    body.tools = req.tools.map((tool) => toOpenAiTool(tool, provider));
  }
  if (req.toolChoice !== undefined) {
    body.tool_choice = toOpenAiToolChoice(req.toolChoice);
  }
  // Gate the request parameters on the MODEL's per-model capability (ADR-0071 amendment): a model can reject
  // `structured_output` or `temperature` even though its provider supports them (`gpt-5.6-luna` rejects
  // `temperature`), and sending one it rejects is a 400. Withhold rather than send-and-fail; absent data ⇒ accepted.
  if (req.responseFormat?.type === 'json' && modelAccepts(req.model, 'structuredOutput')) {
    body.response_format = toOpenAiResponseFormat(req.responseFormat, provider);
  }
  if (
    req.temperature !== undefined &&
    modelAccepts(req.model, 'temperature') &&
    (req.exactOneShot === true ||
      !hasLearnedRejection(provider, scope, req.model, 'temperature', req.temperature))
  ) {
    body.temperature = req.temperature;
  }
  if (capPlan.mappedValue !== undefined) {
    if (capPlan.mappedField === 'max_completion_tokens')
      body.max_completion_tokens = capPlan.mappedValue;
    else body.max_tokens = capPlan.mappedValue;
  }
  applyReasoningControl(body, req, provider, scope, preserveEffort);
  if (req.stopSequences !== undefined) {
    body.stop = req.stopSequences;
  }
  if (req.outputModalities?.includes('audio')) {
    // Inline audio-out (1.AG/ADR-0046): request the text+audio combination. `body` is spread last below, so
    // these win over a raw providerOptions echo.
    body.modalities = ['text', 'audio'];
    body.audio = resolveOpenAiAudio(req.providerOptions, provider);
  }
  if (req.providerOptions === undefined) {
    return body;
  }
  // The typed escape hatch (1.D): `body` is spread LAST so mapped common-path fields always win.
  //
  // "Win" used to be automatic, because the mapped key and the escape-hatch key were the SAME STRING — a
  // `providerOptions.max_tokens` was simply overwritten. Renaming the mapped key to `max_completion_tokens` on the
  // official endpoint quietly broke that: the old key no longer shadows anything, so BOTH fields went out, and
  // OpenAI rejects a request carrying both. It was a 400 on exactly the population §10a exists to rescue.
  //
  // So the two cap keys are reconciled explicitly. Whichever field we mapped wins outright; the other is dropped.
  // If the caller mapped NO cap and reached for a cap through `providerOptions`, theirs stands untouched — that is
  // the §10a escape hatch, and the way an exotic gateway asks for the field its server actually implements.
  const escape = { ...mutableOutputCapNativeOptions(capPlan, req.providerOptions) };
  if (
    provider === 'deepseek' &&
    (body.thinking !== undefined || body.reasoning_effort !== undefined)
  ) {
    // An explicit thinking object takes precedence over the selected grade on the DeepSeek API.
    delete escape['thinking'];
    delete escape['reasoning_effort'];
  }
  // A param the live API has PROVABLY rejected for this (endpoint, model) is dropped from the escape hatch too.
  // The escape hatch is spread BEFORE the mapped body, so withholding the mapped field is not enough on its own:
  // with `body` omitting the key there is nothing left to shadow an override of that SAME key, and it sails through
  // to re-trigger the very 400 the self-heal exists to rescue — an "explicit verbatim override" that is
  // guaranteed to fail is not one worth honouring. Scoped to the two droppable keys; every other providerOptions
  // key is left untouched, and a param that was never rejected still overrides exactly as before.
  for (const param of DROPPABLE_PARAMS) {
    if (hasLearnedRejection(provider, scope, req.model, param, escape[param])) delete escape[param];
  }
  const effective = { ...escape, ...body };
  // Validate the owned effective native selector even without canonical outputModalities.
  if (effective.audio !== undefined) resolveOpenAiAudio({ audio: effective.audio }, provider);
  return effective;
}

/**
 * ADR-0066: map the normalized reasoning-effort tier to each provider's NATIVE control. OpenAI takes a
 * `reasoning_effort` tier. DeepSeek uses the same top-level field for grades and a `thinking`
 * object for disabling reasoning. The host gates this to reasoning-capable models (a non-reasoning model
 * would reject it), and `body` is spread LAST in {@link buildCommonBody} so the mapped field wins over any
 * providerOptions echo.
 *
 * ADR-0071 §6: a model the CATALOG cannot describe gets no reasoning field at all — a custom `base_url` endpoint,
 * or one so new we have no metadata for it. The host's gate already withholds in that case, but the adapter is a
 * public seam and must not depend on a caller having run it: sending a reasoning parameter to a model that may not
 * take one is the exact class of bug this work exists to close, and a guess is what put a rejected value on the
 * wire in the first place. (`off` is inside this gate too — `thinking: {disabled}` is still a field, and still a
 * 400 on a model with no reasoning surface.)
 *
 * The gate asks `acceptedTiers` — the same function the picker and the engine's gate ask — rather than
 * re-deriving the answer from the descriptor's fields, because two copies of that logic are two chances to
 * disagree, and this file already shipped that bug twice: the OpenAI arm tested that an effort axis EXISTED
 * rather than that the tier was IN it, and the DeepSeek arm tested nothing at all.
 */
function applyReasoningControl(
  body: OpenAiCompatibleBody,
  req: LlmRequest,
  provider: ProviderId,
  scope: RejectionScope,
  preserveEffort: boolean,
): void {
  const reasoningControls = catalogModel(req.model)?.reasoning;
  if (req.reasoningEffort === undefined || reasoningControls === undefined) return;
  if (!acceptedTiers(provider, reasoningControls).has(req.reasoningEffort)) return;
  if (provider === 'openai') {
    const wireEffort = openAiWireValue(req.reasoningEffort, reasoningControls);
    if (
      !preserveEffort &&
      req.exactOneShot !== true &&
      hasLearnedRejection(provider, scope, req.model, 'reasoning_effort', wireEffort)
    )
      return;
    // `off` IS an effort value on OpenAI (`'none'`), so it needs no branch of its own: `gpt-5.4-pro` publishes
    // ['medium','high','xhigh'] and rejects BOTH `low` and `off`, and one membership test covers them.
    // `openAiWireValue` reads the MODEL's ladder so `max` reaches a published `'max'` (the gpt-5.6 family) instead
    // of stopping at the static `'xhigh'` (review M1) — the same per-model truth `acceptedTiers` gated on above.
    //
    // The cast bridges a VENDOR-TYPE LAG, not a Relavium type hole: models.dev (the ADR-0071 source of truth) lists
    // `'max'` in gpt-5.6's effort values, but the pinned OpenAI SDK's `ReasoningEffort` union tops out at `'xhigh'`.
    // The value is always one `acceptedTiers` (⇒ the catalog) proved the model accepts; the SDK's JSON body carries
    // the string verbatim. Narrowed to the field's own type, so it can never widen to an arbitrary string.
    // NOTE: widening `OpenAiCompatibleBody['reasoning_effort']` to the full wire union (so this needs no cast) was
    // tried and REVERTED — the body is passed straight to `chat.completions.create`, whose streaming/non-streaming
    // OVERLOADS require the SDK's own narrower `ReasoningEffort`. A widened field stops matching either overload, so
    // the call's return type collapses to a `ChatCompletion | Stream<…>` union and every downstream `.choices` /
    // `.usage` read breaks. Casting the VALUE here is the minimal bridge that keeps the SDK contract intact.
    body.reasoning_effort = wireEffort as Exclude<
      OpenAiCompatibleBody['reasoning_effort'],
      undefined
    >;
  } else if (provider === 'deepseek') {
    // `deepseek-reasoner`'s descriptor is EMPTY (`{}`): it reasons, but publishes no controllable tier.
    // `acceptedTiers` returns the empty set for `{}`, so nothing goes on the wire and the picker offers nothing:
    // they agree by construction rather than by two people remembering the same rule.
    if (req.reasoningEffort === 'off' && reasoningControls.toggle === true) {
      body.thinking = { type: 'disabled' };
    } else {
      const value = req.reasoningEffort === 'off' ? 'none' : DEEPSEEK_WIRE[req.reasoningEffort];
      // The DeepSeek wire also accepts 'max', which the pinned SDK union omits.
      if (value !== undefined) {
        body.reasoning_effort = value as Exclude<
          OpenAiCompatibleBody['reasoning_effort'],
          undefined
        >;
      }
    }
  }
}

/** Lower a canonical `responseFormat: json` to OpenAI's `response_format`: DeepSeek supports only
 *  `json_object` (json_schema 400s — ADR-0030; it also needs the word "json" in the prompt); OpenAI uses
 *  native `json_schema` (the canonical JSON-Schema bridges here). */
function toOpenAiResponseFormat(
  responseFormat: Extract<NonNullable<LlmRequest['responseFormat']>, { type: 'json' }>,
  provider: ProviderId,
): NonNullable<OpenAI.ChatCompletionCreateParams['response_format']> {
  if (provider === 'deepseek') {
    return { type: 'json_object' };
  }
  return {
    type: 'json_schema',
    json_schema: {
      name: toJsonSchemaName(responseFormat.name),
      schema: schemaRecord(responseFormat.schema, provider),
      strict: responseFormat.strict ?? true,
    },
  };
}

/** Resolve OpenAI inline-audio `voice` (any string) + `format` (a closed union) from
 *  `providerOptions.audio` when supplied, else OpenAI's defaults (1.AG/ADR-0046). */
function resolveOpenAiAudio(
  providerOptions: LlmRequest['providerOptions'],
  provider: ProviderId = 'openai',
): {
  voice: string;
  format: (typeof OPENAI_AUDIO_FORMATS)[number];
} {
  const audioOpts = isRecord(providerOptions) ? providerOptions['audio'] : undefined;
  if (audioOpts !== undefined && !isRecord(audioOpts)) throw unsupportedOutputFormat(provider);
  const voice =
    isRecord(audioOpts) && typeof audioOpts['voice'] === 'string' ? audioOpts['voice'] : 'alloy';
  const rawFormat = isRecord(audioOpts) ? audioOpts['format'] : undefined;
  const format =
    rawFormat === undefined ? 'wav' : OPENAI_AUDIO_FORMATS.find((f) => f === rawFormat);
  if (format === undefined) throw unsupportedOutputFormat(provider);
  return { voice, format };
}

/** The TTS `response_format` values `audio.speech` accepts, mapped to the bare MIME the seam admits (1.AH).
 *  NOTE on `pcm`: OpenAI's pcm output is headerless 16-bit LE PCM at **24 kHz**, but the seam's
 *  `MediaMimeTypeSchema` forbids MIME parameters (no `;rate=24000`), so the bare `audio/L16` cannot carry the
 *  rate (RFC 2586's default is 8 kHz) — a downstream consumer of an `audio/L16` part MUST assume 24 kHz. This
 *  mirrors the pre-existing chat-audio `pcm16 → audio/L16` convention; the self-describing containers (mp3/
 *  opus/aac/flac/wav) carry their own rate. Tracked: deferred-tasks.md (a rate-carrying media representation). */
const TTS_FORMAT_TO_MIME = {
  mp3: 'audio/mpeg',
  opus: 'audio/opus',
  aac: 'audio/aac',
  flac: 'audio/flac',
  wav: 'audio/wav',
  pcm: 'audio/L16',
} as const satisfies Record<string, string>;

/** Map a requested output `mimeType` to a TTS `response_format` — the inverse of {@link TTS_FORMAT_TO_MIME}.
 *  Default mp3 only for an unspecified request; explicit unsupported formats refuse. */
function ttsResponseFormat(mimeType: string | undefined): keyof typeof TTS_FORMAT_TO_MIME {
  if (mimeType === undefined) return 'mp3';
  switch (canonicalOutputMime(mimeType)) {
    case 'audio/mpeg':
      return 'mp3';
    case 'audio/opus':
      return 'opus';
    case 'audio/aac':
      return 'aac';
    case 'audio/flac':
      return 'flac';
    case 'audio/wav':
      return 'wav';
    case 'audio/L16':
      return 'pcm';
    default:
      throw unsupportedOutputFormat();
  }
}

/** The TTS voice from `providerOptions.audio.voice` (any string the vendor accepts), else OpenAI's `alloy`. */
function ttsVoice(providerOptions: MediaGenRequest['providerOptions']): string {
  const audioOpts = isRecord(providerOptions) ? providerOptions['audio'] : undefined;
  return isRecord(audioOpts) && typeof audioOpts['voice'] === 'string'
    ? audioOpts['voice']
    : 'alloy';
}

function buildRequestOptions(req: LlmRequest): { signal?: AbortSignal } {
  return isAbortSignal(req.signal) ? { signal: req.signal } : {};
}

/**
 * Throw if a caller-supplied `baseURL` is not a safe public HTTPS endpoint — a construction-time SSRF
 * guard so a hostile base URL can't redirect egress (with the real key) to an internal/metadata host.
 * Uses `new URL()` for normalization (decimal/hex/octal IPs, case, trailing dots) — this lives in the
 * adapter layer where the URL global is available — then delegates the range-block to the shared
 * `isPrivateOrLocalHost` (security-review.md, 1.AE). The host-side EgressCapability.fetch adds DNS
 * resolution + connect-by-validated-IP + per-hop redirect re-validation.
 */
function assertHttpsBaseUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new InvalidBaseUrlError(url, 'not a valid URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new InvalidBaseUrlError(url, `must use HTTPS, got '${parsed.protocol}'`);
  }
  if (urlHasCredentials(url)) {
    throw new InvalidBaseUrlError(url, 'must not contain embedded credentials');
  }
  // Strip IPv6 brackets; the trailing-dot FQDN normalization is handled inside isPrivateOrLocalHost.
  const host = parsed.hostname.toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (isPrivateOrLocalHost(host)) {
    throw new InvalidBaseUrlError(url, 'resolves to a private, loopback, or link-local address');
  }
}

// --- Streaming fold --------------------------------------------------------------------------

/**
 * Fold one streamed `tool_calls` delta into chunks, tracking the tool id by its stream index. OpenAI
 * sends `id`/`name` only on the first delta for an index; subsequent deltas carry argument fragments.
 */
function foldToolCallDelta(
  delta: { index: number; id?: string; function?: { name?: string; arguments?: string } },
  toolIdByIndex: Map<number, string>,
): StreamChunk[] {
  const chunks: StreamChunk[] = [];
  const args = delta.function?.arguments ?? '';
  const existing = toolIdByIndex.get(delta.index);
  if (existing === undefined) {
    const id = delta.id;
    const name = delta.function?.name;
    if (id === undefined || name === undefined) {
      return chunks; // defensive: can't start a tool call without an id + name
    }
    toolIdByIndex.set(delta.index, id);
    chunks.push({ type: 'tool_call_start', id, name });
    if (args.length > 0) {
      chunks.push({ type: 'tool_call_delta', id, argsJsonDelta: args });
    }
    return chunks;
  }
  if (args.length > 0) {
    chunks.push({ type: 'tool_call_delta', id: existing, argsJsonDelta: args });
  }
  return chunks;
}

/** Read a DeepSeek/Kimi `reasoning_content` delta the OpenAI SDK does not type (present at runtime). */
function readReasoningContent(delta: unknown): string | undefined {
  if (typeof delta === 'object' && delta !== null && 'reasoning_content' in delta) {
    const value = (delta as { reasoning_content?: unknown }).reasoning_content;
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

/** Mutable fold state threaded across the streamed chunks. */
interface OpenAiStreamState {
  reasoningOpen: boolean;
  stopReason: StopReason;
  unconfirmedStop?: true;
  /** True once a terminal `finish_reason` is seen — a stream that ends without one was truncated. */
  sawTerminal: boolean;
  /** True once the provider streamed a refusal (delta.refusal) — the stop normalizes to content_filter. */
  refused: boolean;
  readonly usage: NativeStreamUsage;
  applicable: UsageApplicability;
  readonly toolIdByIndex: Map<number, string>;
}

/** Emit a `reasoning_end` (closing the ephemeral reasoning channel) if one is open. */
function closeReasoning(state: OpenAiStreamState, out: StreamChunk[]): void {
  if (state.reasoningOpen) {
    out.push({ type: 'reasoning_end', id: REASONING_ID });
    state.reasoningOpen = false;
  }
}

type StreamChoice = OpenAI.ChatCompletionChunk['choices'][number];

/** The stream projects one choice. Only its own finish may confirm usage. */
function selectedChoice(choices: OpenAI.ChatCompletionChunk['choices'], provider: ProviderId) {
  if (Array.isArray(choices) && choices.length === 0) return undefined;
  const choice = Array.isArray(choices) && choices.length === 1 ? choices[0] : undefined;
  if (choice && typeof choice === 'object' && !Array.isArray(choice)) {
    // Compatible endpoints may omit the index for their only choice.
    const index = choice.index;
    const finish = choice.finish_reason;
    if (
      (index === undefined || index === 0) &&
      (finish == null || (typeof finish === 'string' && finish.trim().length > 0))
    )
      return { choice, finish };
  }
  throw new LlmProviderError(
    makeLlmError({
      provider,
      kind: 'protocol',
      message: 'The provider sent an invalid choice selection.',
    }),
  );
}

/** Fold only the choice and finish that were validated together. */
function foldChatChunk(
  choice: StreamChoice,
  finish: StreamChoice['finish_reason'],
  state: OpenAiStreamState,
): StreamChunk[] {
  const out: StreamChunk[] = [];
  // A streamed refusal (delta.refusal) is a safety decline, not an answer — record it so the terminal
  // stop normalizes to content_filter rather than masking the refusal as a successful stop.
  const refusal = choice.delta.refusal;
  if (typeof refusal === 'string' && refusal.length > 0) {
    state.refused = true;
  }
  // DeepSeek-R1 / Kimi stream reasoning first (content null) — open the ephemeral reasoning channel.
  const reasoning = readReasoningContent(choice.delta);
  if (reasoning !== undefined && reasoning.length > 0) {
    if (!state.reasoningOpen) {
      out.push({ type: 'reasoning_start', id: REASONING_ID });
      state.reasoningOpen = true;
    }
    out.push({ type: 'reasoning_delta', id: REASONING_ID, text: reasoning });
  }
  // Gate on length: an empty-string content delta is not real text, and emitting it would also close
  // the reasoning channel prematurely.
  if (choice.delta.content != null && choice.delta.content.length > 0) {
    closeReasoning(state, out);
    out.push({ type: 'text_delta', text: choice.delta.content });
  }
  for (const toolCall of choice.delta.tool_calls ?? []) {
    closeReasoning(state, out);
    out.push(...foldToolCallDelta(toolCall, state.toolIdByIndex));
  }
  if (finish != null) {
    closeReasoning(state, out);
    state.sawTerminal = true;
    state.stopReason = state.refused ? 'content_filter' : mapStopReason(finish);
    if (state.stopReason === 'stop' && finish !== 'stop') state.unconfirmedStop = true;
    // OpenAI has no per-tool end event — every tracked tool finalizes at finish_reason.
    for (const id of state.toolIdByIndex.values()) {
      out.push({ type: 'tool_call_end', id });
    }
    state.toolIdByIndex.clear();
  }
  return out;
}

function observeChatAudio(state: OpenAiStreamState): void {
  state.applicable = { ...state.applicable, outputAudio: true };
  state.usage.requireMedia(state.applicable);
}

function foldNativeChatChunk(
  chunk: OpenAI.ChatCompletionChunk,
  provider: ProviderId,
  state: OpenAiStreamState,
): StreamChunk[] {
  const { usage } = state;
  // Own counters before content/choice access can fail. Native audio presence remains an
  // applicable billing axis even when a later cumulative frame omits or repairs its value.
  const nativeUsage = chunk.usage;
  let ownedUsage: NativeUsageObservation | undefined;
  if (nativeUsage) {
    state.applicable = {
      ...state.applicable,
      inputAudio:
        state.applicable.inputAudio ||
        nativeFieldPresent(nativeUsage.prompt_tokens_details, 'audio_tokens'),
      outputAudio:
        state.applicable.outputAudio ||
        nativeFieldPresent(nativeUsage.completion_tokens_details, 'audio_tokens'),
    };
    usage.requireMedia(state.applicable);
    ownedUsage = chatUsageObservation(nativeUsage, provider === 'deepseek', state.applicable);
    usage.observe(ownedUsage, state.sawTerminal);
  }
  // Once a receipt is confirmed even a rejected choice can make its
  // token-only totals insufficient. Preserve first-finish ordering below.
  const choices = chunk.choices;
  if (state.sawTerminal && hasChatAudio(choices)) observeChatAudio(state);
  const selected = selectedChoice(choices, provider);
  if (selected === undefined) return [];
  const { choice, finish } = selected;
  if (ownedUsage !== undefined && !state.sawTerminal && finish != null)
    usage.observe(ownedUsage, true);
  if (!state.sawTerminal && nativeFieldPresent(choice.delta, 'audio')) observeChatAudio(state);
  // A usage or media footer still supplies billing evidence. Never emit its
  // contents or let a second finish change whether a tool would execute.
  if (state.sawTerminal) {
    if (finish != null || choice.delta.refusal)
      throw new LlmProviderError(
        makeLlmError({
          provider,
          kind: 'protocol',
          message: 'The provider sent a second final response.',
        }),
      );
    return [];
  }
  return foldChatChunk(choice, finish, state);
}

/** Fold the OpenAI chat-completion event stream into the canonical `StreamChunk` sequence. `key` is threaded solely
 *  to exact-redact it from an error message (a custom endpoint's opaque key the shape-based scrub can't match). */
async function* streamChunks(
  client: OpenAI,
  req: LlmRequest,
  provider: ProviderId,
  capPlan: PreparedOutputCapPlan,
  scope: RejectionScope,
  key: string,
  work?: ProviderInvocationWork,
  options?: LlmInvocationOptions,
): AsyncGenerator<StreamChunk, void, unknown> {
  const state: OpenAiStreamState = {
    reasoningOpen: false,
    stopReason: 'stop',
    sawTerminal: false,
    refused: false,
    usage: new NativeStreamUsage(provider),
    applicable: usageApplicability(req),
    toolIdByIndex: new Map<number, string>(),
  };
  const { usage } = state;
  let evidence: ReturnType<typeof requestEvidenceFields> = {};
  let sdkStream: AsyncIterable<OpenAI.ChatCompletionChunk>;
  try {
    const open = () =>
      createWithParamFallback(
        (captureTuning) => {
          // A learned-parameter retry must never reuse an SDK-mutated envelope.
          const working = mutableOwnedRequest(req);
          const body = {
            ...buildCommonBody(working, provider, capPlan, scope, work !== undefined),
            stream: true as const,
            stream_options: { include_usage: true },
          };
          evidence = chatRequestEvidence(req, body);
          state.applicable = billingApplicability(req, body);
          const requestOptions = buildRequestOptions(working);
          captureTuning(body);
          work?.assertActive();
          options?.nativeInvocationStarted?.();
          return client.chat.completions.create(body, requestOptions);
        },
        provider,
        scope,
        req.model,
        work?.assertActive.bind(work),
        (error) =>
          options?.beforeNativeRetry?.(openaiErrorToLlmError(error, provider, key)) ??
          Promise.resolve(),
        work,
      );
    sdkStream = await (work === undefined ? open() : work.retainWork(open));
    work?.markChatDispatched();
  } catch (err) {
    yield { type: 'error', error: openaiErrorToLlmError(err, provider, key) };
    return;
  }
  try {
    for await (const chunk of work === undefined ? sdkStream : work.ownIterator(sdkStream)) {
      for (const out of foldNativeChatChunk(chunk, provider, state)) yield out;
    }
  } catch (err) {
    yield {
      type: 'error',
      error: {
        ...openaiErrorToLlmError(err, provider, key),
        usage: usage.evidence,
      },
    };
    return;
  }
  // A stream that ends without a terminal finish_reason was truncated (dropped connection, partial
  // body) — surface it as a retryable transport error, never a clean stop that hides lost content.
  if (!state.sawTerminal) {
    yield {
      type: 'error',
      error: {
        ...makeLlmError({
          provider,
          kind: 'transport',
          message: 'stream ended before a terminal finish_reason (truncated response)',
        }),
        usage: usage.evidence,
      },
    };
    return;
  }
  const finalUsage = usage.evidence;
  try {
    work?.finishSuccess(provider, finalUsage);
  } catch (error) {
    if (!(error instanceof LlmProviderError)) throw error;
    yield { type: 'error', error: error.llmError };
    return;
  }
  yield {
    type: 'stop',
    ...evidence,
    stopReason: state.stopReason,
    ...(state.unconfirmedStop ? { unconfirmedStop: true } : {}),
    usage: finalUsage,
  };
}

// --- The adapter -----------------------------------------------------------------------------

/** The two provider ids the OpenAI-compatible adapter can serve (a strict subset of `ProviderId`). */
type OpenAiProviderId = Extract<BuiltInProviderId, 'openai' | 'deepseek'>;

/** Dependencies the conformance replayer / tests inject (and the provider id + base URL selector). */
export interface OpenAiAdapterDeps {
  /** Which provider this instance serves — selects capabilities, cost pricing, and the default base URL. */
  readonly providerId?: OpenAiProviderId;
  /** Override the API base URL (DeepSeek defaults to `api.deepseek.com`). Validated HTTPS-only. */
  readonly baseURL?: string;
  /** Inject a `fetch` (the replayer/recorder) in place of the network. */
  readonly fetch?: ProviderFetch;
  /** The host fetch has local checks. It reports admission when it enters the connection. */
  readonly fetchChecksBeforeDispatch?: boolean;
  /**
   * Override the SDK's own retry count. **Defaults to `0`** — the vendor SDK's built-in retry is deliberately
   * OFF in production, because `FallbackChain` owns the retry/fallback policy (ADR-0011: "the runner — not the
   * adapter — owns the retry/fallback policy"). Left at the SDK default it silently retried a 429/5xx two more
   * times INSIDE the adapter: the chain never saw the first failure, so failover was delayed by the SDK's own
   * backoff, the node retry budget was double-counted, and a rate limit looked like a slow call rather than a
   * reason to move to the next provider (#276). Tests that want the SDK's behaviour can still set it.
   *
   * This governs the **chain-governed** calls (`generate` / `stream`) only. The surfaces `FallbackChain` does
   * NOT sit above — live model discovery and the async media-job poll — run with `maxRetries: 0` as well. A
   * small SDK retry there was tried and REVERTED: the SDK's sleep honours `retry-after` with no ceiling and no
   * abort awareness, so a hostile `retry-after-ms` parks the call for days. See the note below.
   */
  readonly maxRetries?: number;
}

function mediaTransport(
  provider: LlmProvider | undefined,
  key: string,
  signal: AbortSignalLike | undefined,
  options: LlmInvocationOptions | undefined,
  submit: boolean,
) {
  let stale = false;
  const guard = () => {
    try {
      if (provider?.credentialCurrent?.(key) !== false) return;
    } catch {
      // Do not propagate a credential resolver's diagnostic through the SDK.
    }
    stale = true;
    throw new Error('The OpenAI connection changed.');
  };
  // Polling can also download the completed artifact. Check both reads, while
  // a submission owns exactly one physical start.
  const work = new ProviderInvocationWork(
    withChatDispatchObserver(
      {
        retainWork: (factory) => (options === undefined ? factory() : options.retainWork(factory)),
      },
      submit ? () => options?.nativeInvocationStarted?.() : undefined,
      guard,
    ),
    signal,
  );
  return {
    work,
    async run<T>(invoke: () => Promise<T>): Promise<T> {
      try {
        return await work.retainWork(invoke);
      } catch (error) {
        if (stale)
          throw new LlmProviderError(
            makeLlmError({
              provider: 'openai',
              kind: 'auth',
              message: 'The OpenAI connection changed. Review the provider before continuing.',
            }),
          );
        throw error;
      } finally {
        work.retire();
      }
    },
  };
}

/** Build an OpenAI-compatible `LlmProvider`. Exposed as `openaiAdapter` / `deepseekAdapter`. */
// The SDK owns the reader after it sees a response. Fetch cancellation
// alone may leave that reader blocked after headers. Keep ownership of
// the source until the body closes or its cancellation actually settles.
function cancellableChatFetch(fetcher: ProviderFetch, work: ProviderInvocationWork): ProviderFetch {
  return (input, init) =>
    work.retainWork(async () => {
      const response = await fetcher(input, init);
      const { body } = response;
      if (!body) return response;
      if (work.signal.aborted) {
        await body.cancel();
        work.assertActive();
      }
      if (
        !response.ok ||
        response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !==
          'text/event-stream'
      )
        return response;
      const stream = new TransformStream<Uint8Array, Uint8Array>();
      const pipe = work.retainWork(() => body.pipeTo(stream.writable, { signal: work.signal }));
      // pipeTo propagates source errors to the SDK. The invocation separately
      // retains the raw promise even after the consumer has already returned.
      void pipe.catch(() => undefined);
      return new Response(stream.readable, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    });
}

/**
 * **The off-chain paths deliberately run with NO SDK retry either — and that is a knowing residual, not an
 * oversight.** `listModels` and the media-job poll are not governed by `FallbackChain`, so nothing retries a
 * transient fault on them: one 500 fails a `/models refresh`, and one 429 on a status poll settles an
 * already-billed media node. Giving them the SDK's retry (an earlier attempt at this) was worse: that sleep is
 * neither abort-aware nor ceiling-bounded and the SDK parses `Retry-After` itself, so a cancel was ignored for
 * the whole wait and a hostile `retry-after-ms` could park the call indefinitely — past both
 * `boundedListModels`'s timeout and the seam's `RETRY_AFTER_CEILING_MS`. Resilience here needs a retry WE own,
 * abort-aware and ceiling-bounded; until that lands, no retry is the safer of the two failure modes.
 */
export function createOpenAiAdapter(deps: OpenAiAdapterDeps = {}): LlmProvider {
  const providerId: OpenAiProviderId = deps.providerId ?? 'openai';
  const supports = providerId === 'deepseek' ? DEEPSEEK_SUPPORTS : OPENAI_SUPPORTS;
  // Pin the classified route: the SDK otherwise accepts an unvalidated OPENAI_BASE_URL at call time.
  const baseURL =
    deps.baseURL ?? (providerId === 'deepseek' ? DEEPSEEK_BASE_URL : 'https://api.openai.com/v1');
  // Validate caller-supplied base URLs at construction time: HTTPS-only, no internal addresses.
  if (deps.baseURL !== undefined) {
    assertHttpsBaseUrl(deps.baseURL);
  }
  // OFFICIAL vs CUSTOM — decided ONCE, here, where the base URL is actually known (ADR-0071 §7/§10a).
  //
  // A CUSTOM endpoint is another server speaking OpenAI's protocol: LM Studio, Ollama, vLLM, an enterprise
  // gateway. It governs two things downstream — the output-cap FIELD NAME (only OpenAI's own API takes
  // `max_completion_tokens`) and whether we CLAMP that cap against the catalog at all (a proxy may serve something
  // quite different under a familiar model id, and silently lowering a number the user typed is a behaviour change
  // we have no right to make on a model we cannot describe).
  //
  // By HOST, not by "was a string passed": DeepSeek's own `api.deepseek.com` is official (it is our default), and
  // so is `https://api.openai.com/v1/` typed out by hand. See {@link endpointKindFor}.
  const endpoint: EndpointKind = endpointKindFor(providerId, deps.baseURL);
  // Host-level catalog authority is broader than proof of the exact official API base.
  const api = new URL(baseURL);
  const official =
    providerId === 'openai' &&
    api.origin === 'https://api.openai.com' &&
    api.pathname.replace(/\/$/u, '') === '/v1' &&
    !api.username &&
    !api.password &&
    !/[?#]/u.test(baseURL)
      ? { officialProtocol: 'openai-chat' as const }
      : {};
  const catalogAuthority = {
    catalogAuthoritative: endpoint !== 'custom',
    provider: providerId,
    ...official,
  };
  const createClient = (
    key: string,
    maxRetries = deps.maxRetries ?? 0,
    work?: ProviderInvocationWork,
    purpose?: { current: () => boolean; signal: AbortSignal } | 'stream',
  ): OpenAI => {
    const discovery = purpose === 'stream' ? undefined : purpose;
    const send = discovery
      ? discoveryFetch(
          deps.fetch ?? globalThis.fetch,
          discovery.current,
          discovery.signal,
          'openai',
        )
      : deps.fetch;
    const bound = work?.bindFetch(send ?? globalThis.fetch, deps.fetchChecksBeforeDispatch) ?? send;
    const sdkFetch =
      purpose === 'stream' && work && bound ? cancellableChatFetch(bound, work) : bound;
    return new OpenAI({
      apiKey: key,
      baseURL,
      // The SDK's ambient debug mode prints request bodies. Relavium owns public diagnostics.
      logLevel: 'off',
      // The SDK probes multipart support with this exact local data URL.
      // It consumes neither the provider's send nor the host's network grant.
      ...(sdkFetch === undefined
        ? {}
        : {
            fetch: (input, init) =>
              input === 'data:,' && init === undefined
                ? Promise.resolve(new Response(''))
                : sdkFetch(input, init),
          }),
      // ALWAYS passed, never conditionally: an absent option means the SDK's own default (2), which is
      // exactly the pre-emption #276 is about. Explicit beats implicit. Floored, because a negative value
      // makes the SDK's retry loop unbounded (`retriesRemaining - 1` stays truthy at -1).
      // `Math.trunc(NaN)` is NaN and `Math.max(0, NaN)` is NaN, so a non-finite budget would reach the SDK as
      // one. Normalise to 0 first: a caller who cannot name a retry count gets none, which is this seam's
      // documented default (the runner owns retry policy — ADR-0011).
      maxRetries: Number.isFinite(maxRetries) ? Math.max(0, Math.trunc(maxRetries)) : 0,
    });
  };

  const adapter = trackNativeInvocation({
    id: providerId,
    customEndpoint: endpoint === 'custom',
    ...(providerId === 'openai' ? { defaultVideoDurationSeconds: SORA_DEFAULT_SECONDS } : {}),
    ...official,
    supports,
    async generate(
      req: LlmRequest,
      key: string,
      options?: LlmInvocationOptions,
    ): Promise<LlmResult> {
      const owned = prepareOwnedRequest(req, providerId, endpoint);
      req = owned.request;
      assertSupported(providerId, supports, req, catalogAuthority); // fail fast, never silently drop an unsupported feature
      assertMediaCapabilities(providerId, supports, req, catalogAuthority); // per-modality input/output gate (ADR-0031, 1.AE)
      assertToolResultMediaSupported(providerId, req);
      const work =
        options === undefined ? undefined : new ProviderInvocationWork(options, req.signal);
      let usage: UsageEvidence | undefined;
      let evidence: ReturnType<typeof requestEvidenceFields> = {};
      let applicable = usageApplicability(req);
      const rejectionScope: RejectionScope = { endpoint, learned: new Set() };
      let audioMime = 'audio/wav';
      let result: LlmResult;
      let cleanupFailure: { readonly cause: unknown } | undefined;
      try {
        const client = createClient(
          key,
          work !== undefined || req.exactOneShot === true ? 0 : undefined,
          work,
        );
        const create = (captureTuning?: (body: OpenAiCompatibleBody) => void) => {
          const working = mutableOwnedRequest(req);
          const body = {
            ...buildCommonBody(working, providerId, owned.plan, rejectionScope, work !== undefined),
            stream: false as const,
          };
          evidence = chatRequestEvidence(req, body);
          applicable = billingApplicability(req, body);
          audioMime = outputAudioMime({ ...req, providerOptions: { audio: body.audio } });
          const requestOptions = buildRequestOptions(working);
          captureTuning?.(body);
          work?.assertActive();
          options?.nativeInvocationStarted?.();
          return client.chat.completions.create(body, requestOptions);
        };
        // The SDK's APIPromise parses through its own then(). The lifetime owner observes
        // native promises, so adopt that result here just as the async retry path does.
        const invoke = () =>
          req.exactOneShot === true
            ? Promise.resolve(create())
            : createWithParamFallback(
                create,
                providerId,
                rejectionScope,
                req.model,
                work?.assertActive.bind(work),
                (error) =>
                  options?.beforeNativeRetry?.(openaiErrorToLlmError(error, providerId, key)) ??
                  Promise.resolve(),
                work,
              );
        const completion = await (work === undefined ? invoke() : work.retainWork(invoke));
        work?.markChatDispatched();
        usage = mapUsage(completion.usage, providerId === 'deepseek', applicable);
        const choice = completion.choices[0];
        if (nativeFieldPresent(choice?.message, 'audio'))
          usage = requireMediaUsage(usage, { ...applicable, outputAudio: true });
        // A non-null refusal is a safety decline — normalize to content_filter, not a clean stop.
        const refused =
          typeof choice?.message.refusal === 'string' && choice.message.refusal.length > 0;
        const unexpectedEnd =
          req.exactOneShot === true &&
          (completion.choices.length !== 1 ||
            nativeFieldPresent(completion, 'error') ||
            nativeFieldPresent(choice, 'error') ||
            nativeFieldPresent(choice, 'delta') ||
            nativeFieldPresent(choice?.message, 'error') ||
            (endpoint === 'custom' &&
              (completion.model !== req.model || choice?.message.role !== 'assistant')) ||
            choice?.finish_reason !== 'stop' ||
            typeof choice?.message.content !== 'string' ||
            choice.message.function_call != null ||
            choice.message.audio != null ||
            (choice.message.tool_calls?.length ?? 0) !== 0);
        // Response MIME is captured from the admitted owned effective wire selector above.
        result = {
          // An empty `choices` array is a complete-but-empty 200 — a clean empty stop, not an error.
          content: choice === undefined ? [] : mapContent(choice.message, providerId, audioMime),
          ...evidence,
          stopReason: refused
            ? 'content_filter'
            : unexpectedEnd
              ? 'error'
              : mapStopReason(choice?.finish_reason),
          ...(!refused &&
          !unexpectedEnd &&
          mapStopReason(choice?.finish_reason) === 'stop' &&
          choice?.finish_reason !== 'stop'
            ? { unconfirmedStop: true }
            : {}),
          usage,
          raw: completion,
        };
      } catch (err) {
        throw new LlmProviderError({
          ...openaiErrorToLlmError(err, providerId, key),
          ...(usage === undefined ? {} : { usage }),
        });
      } finally {
        try {
          work?.retire();
        } catch (cause) {
          // Retirement cannot replace the established failure or discard already owned evidence.
          cleanupFailure = { cause };
        }
      }
      if (cleanupFailure !== undefined) {
        throw new LlmProviderError({
          ...makeLlmError({
            provider: providerId,
            kind: 'unknown',
            message: 'the provider attempt cleanup could not be completed',
            cause: cleanupFailure.cause,
          }),
          ...(usage === undefined ? {} : { usage }),
        });
      }
      return result;
    },
    stream(
      req: LlmRequest,
      key: string,
      options?: LlmInvocationOptions,
    ): AsyncIterable<StreamChunk> {
      options = captureInvocationOptions(options);
      let owned: ReturnType<typeof prepareOwnedRequest>;
      try {
        // Capture at invocation, before the caller can defer the first iterator pull.
        owned = prepareOwnedRequest(req, providerId, endpoint);
      } catch (error) {
        return (async function* (): AsyncIterable<StreamChunk> {
          await Promise.resolve();
          yield {
            type: 'error',
            error: makeLlmError({
              provider: providerId,
              kind: 'bad_request',
              message:
                error instanceof UnsupportedRequestDataError
                  ? new UnsupportedRequestDataError().message
                  : new InvalidOutputCapPlanError().message,
              cause: error,
            }),
          };
        })();
      }
      req = owned.request;
      assertSupported(providerId, supports, req, catalogAuthority); // fail fast on an unsupported feature or no streaming
      assertStreamable(providerId, supports);
      assertMediaCapabilities(providerId, supports, req, catalogAuthority); // per-modality input/output gate (ADR-0031, 1.AE)
      assertToolResultMediaSupported(providerId, req);
      assertNoStreamingMediaOutput(providerId, req); // media-out is generate()-only; streaming triad deferred (ADR-0046 §4)
      const rejectionScope: RejectionScope = { endpoint, learned: new Set() };
      if (options === undefined) {
        return streamChunks(createClient(key), req, providerId, owned.plan, rejectionScope, key);
      }
      return retiringStream(async function* (setWork) {
        const work = new ProviderInvocationWork(options, req.signal);
        setWork(work);
        try {
          yield* streamChunks(
            createClient(key, 0, work, 'stream'),
            req,
            providerId,
            owned.plan,
            rejectionScope,
            key,
            work,
            options,
          );
        } finally {
          work.retireAfterOutcome();
        }
      });
    },
    /**
     * Live model discovery (ADR-0064 §1) over the SDK's `models.list()`. The OpenAI/DeepSeek list is
     * ID-ONLY (no context/price metadata), so each row maps to a bare `{ id }` `ModelListing` and is
     * filtered to chat-capable text families via `keepOpenAiModelId` (unioned with the generated catalog's
     * priced ids for cost-eligibility). The provider id (`openai` | `deepseek`) selects the priced-id union set. Bounded +
     * abortable + secret-free via `boundedListModels`; a per-row parse failure drops only that row.
     */
    async listModels(
      key: string,
      signal?: AbortSignalLike,
      options?: LlmInvocationOptions,
    ): Promise<ModelListing[]> {
      const current = () => this?.credentialCurrent?.(key) !== false;
      return boundedListModels({
        current,
        provider: providerId,
        key,
        signal,
        options,
        classify: (err) => openaiErrorToLlmError(err, providerId),
        collect: async (innerSignal, work) => {
          const client = createClient(key, undefined, work, { current, signal: innerSignal });
          const priced = pricedModelIdsFor(providerId);
          const listings: ModelListing[] = [];
          const seen = new Set<string>();
          let rawCount = 0;
          let droppedForShape = 0;
          const source = client.models.list({ signal: innerSignal });
          for await (const model of work?.ownIterator(source) ?? source) {
            rawCount += 1;
            if (rawCount > 5_000) throw new Error('Model discovery exceeded the row limit.');
            if (!isRecord(model)) {
              droppedForShape += 1; // a non-object row — drop it, never dereference
              continue;
            }
            const id = typeof model.id === 'string' ? model.id : '';
            if (id.length === 0) {
              droppedForShape += 1; // no usable id ⇒ shape-invalid (counts toward the §8 drift tally)
              continue;
            }
            if (seen.has(id) || !keepOpenAiModelId(id, priced)) {
              continue; // a duplicate or a CONTENT-filter drop — legitimate, never a shape drop
            }
            const listing = toModelListing({ id });
            if (listing === undefined) {
              droppedForShape += 1; // rejected by the strict-outbound schema ⇒ shape-invalid
              continue;
            }
            seen.add(id);
            listings.push(listing);
          }
          // ADR-0064 §8: a systemic id-removal (rows present, none usable, some shape-broken) THROWS so the
          // host's per-provider isolation shows "last-known" rather than an empty picker.
          assertListModelsShape(providerId, { rawCount, kept: listings.length, droppedForShape });
          return listings;
        },
      });
    },
    /**
     * Separate-endpoint media generation (1.AG/1.AH, [ADR-0045](../../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)).
     * SYNC image (gpt-image-1 `client.images.generate` → base64) and SYNC TTS audio (`audio.speech` → base64,
     * 1.AH A1) are wired; **video** is the ASYNC Sora path and is NOT a sync surface here — it fails loud with a
     * typed capability error, never a silent drop. DeepSeek generates no media. No vendor type crosses the seam:
     * the result is a normalized `MediaGenResult` whose `raw` is strip-discarded by sinks.
     */
    async generateMedia(
      req: MediaGenRequest,
      key: string,
      options?: LlmInvocationOptions,
    ): Promise<MediaGenResult> {
      // DeepSeek (the same adapter pointed at a different baseURL) generates no media.
      if (providerId !== 'openai') {
        throw new UnsupportedCapabilityError(
          providerId,
          'media',
          `${providerId} generates no media (only OpenAI generateMedia is wired)`,
        );
      }
      if (
        req.modality === 'video' &&
        req.mimeType !== undefined &&
        canonicalOutputMime(req.mimeType) !== 'video/mp4'
      )
        throw unsupportedOutputFormat();
      const native = req.providerOptions;
      const nested = isRecord(native) ? native[req.modality] : undefined;
      if (
        (isRecord(native) &&
          (native['output_format'] !== undefined || native['response_format'] !== undefined)) ||
        (isRecord(nested) &&
          (nested['format'] !== undefined ||
            nested['output_format'] !== undefined ||
            nested['response_format'] !== undefined))
      )
        throw unsupportedOutputFormat();
      // The SDK can defer its first fetch. Check the exact credential at the
      // transport boundary, after both budget admission and request preparation.
      const binding = mediaTransport(this, key, req.signal, options, true);
      const { work } = binding;
      const invoke = async (): Promise<MediaGenResult> => {
        const client = createClient(key, 0, work);
        // Separate-endpoint generation, dispatched by modality (1.AG/1.AH, ADR-0045 §1): image → gpt-image-1
        // (images.generate, SYNC); audio → TTS (audio.speech, SYNC); video → Sora (videos.create, ASYNC LRO —
        // returns an opaque jobId the engine polls via pollMediaJob below).
        if (req.modality === 'image') {
          return openAiGenerateImage(client, req, providerId, key);
        }
        if (req.modality === 'audio') {
          return openAiGenerateSpeech(client, req, providerId, key, work);
        }
        if (req.modality === 'video') {
          return openAiGenerateVideo(client, req, providerId, key);
        }
        // Exhaustiveness: MEDIA_BILLED_MODALITIES is image|audio|video, so `modality` is `never` here. A new
        // member makes this assignment a COMPILE error — a future modality fails at build, never silently at
        // runtime; the throw is the runtime backstop.
        const unhandled: never = req.modality;
        throw new UnsupportedCapabilityError(
          providerId,
          'media',
          `OpenAI generateMedia has no surface for modality '${String(unhandled)}'`,
        );
      };
      return binding.run(invoke);
    },
    /**
     * Poll one async media job (Sora video LRO, 1.AH A3, [ADR-0045](../../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)).
     * The engine drives this loop and re-delivers the persisted opaque jobId on resume (re-attach, §3); the
     * adapter recovers the vendor video id by DECODING the token (stateless bijection — no instance Map — so
     * a cold-process restart resolves it). `signal` aborts the in-flight poll/download so a run cancel reaches
     * the open request, not just the next schedule.
     */
    async pollMediaJob(
      jobId: string,
      key: string,
      signal?: AbortSignalLike,
      options?: LlmInvocationOptions,
    ): Promise<MediaJobStatus> {
      if (providerId !== 'openai') {
        // DeepSeek (same adapter, different baseURL) has no async media jobs.
        return {
          state: 'failed',
          error: makeLlmError({
            provider: providerId,
            kind: 'unknown',
            message: `${providerId} has no async media jobs (only OpenAI/Sora is wired)`,
          }),
        };
      }
      // Deliberately maxRetries 0 (the default), NOT the off-chain budget. Giving the poll SDK retry looked
      // right — nothing else retries it — but it opened a worse hole than it closed: the SDK's retry sleep is
      // neither abort-aware nor ceiling-bounded, and it parses `Retry-After` ITSELF, so the seam's
      // RETRY_AFTER_CEILING_MS never runs. A hostile or broken gateway (`base_url` is user-configurable,
      // ADR-0065) answering one status poll with `retry-after-ms: 999999999` parked the poll for ~11.6 days,
      // ignoring the user's cancel and holding a run slot and an event-loop timer. Resilience here has to be a
      // retry WE own — abort-aware and ceiling-bounded — which is the follow-up; an unbounded one is worse
      // than none.
      const binding = mediaTransport(this, key, signal, options, false);
      return binding.run(() =>
        pollMediaJobSora(
          createClient(key, 0, binding.work),
          jobId,
          providerId,
          signal,
          key,
          binding.work,
        ),
      );
    },
    // ADR-0062 context-compaction seam — the shared defaults (covers both OpenAI and DeepSeek via this one
    // factory; current requests drive live context estimates, usage drives realized billing).
    ...CONTEXT_SEAM_DEFAULTS,
  });
  return trackNativeMediaInvocation(adapter);
}

/**
 * SYNC image generation (gpt-image-1 via `images.generate` → base64). Honors a requested output format
 * (`req.mimeType` → png/jpeg/webp; else gpt-image-1's PNG default). The single-`MediaPart` SYNC seam carries
 * one image, so `count > 1` is rejected loud rather than billing N and dropping N-1 (a multi-image array is a
 * deferred ADR-0031 amendment). No vendor type crosses the seam — the normalized `MediaGenResult.raw` is
 * strip-discarded by sinks.
 */
async function openAiGenerateImage(
  client: OpenAI,
  req: MediaGenRequest,
  providerId: ProviderId,
  key: string, // threaded solely to exact-redact it from an error (a custom endpoint's opaque key, 2.5.G S9)
): Promise<MediaGenResult> {
  if (req.count !== undefined && req.count > 1) {
    throw new LlmProviderError(
      makeLlmError({
        provider: providerId,
        kind: 'bad_request',
        message: `OpenAI image generateMedia delivers a single image; count ${String(req.count)} > 1 is not supported on the SYNC seam`,
      }),
    );
  }
  const outputFormat = imageOutputFormat(req.mimeType);
  const size = imageSize(req.providerOptions);
  const quality = imageQuality(req.providerOptions);
  let response: OpenAI.ImagesResponse;
  try {
    response = await client.images.generate(
      {
        model: req.model,
        prompt: req.prompt,
        ...(outputFormat === undefined ? {} : { output_format: outputFormat }),
        ...(size === undefined ? {} : { size }),
        ...(quality === undefined ? {} : { quality }),
      },
      isAbortSignal(req.signal) ? { signal: req.signal } : {},
    );
  } catch (err) {
    throw new LlmProviderError(openaiErrorToLlmError(err, providerId, key));
  }
  const b64 = response.data?.[0]?.b64_json;
  if (typeof b64 !== 'string' || b64.trim().length === 0) {
    throw missingMediaResult(providerId);
  }
  const mimeType = outputFormat === undefined ? 'image/png' : `image/${outputFormat}`;
  return {
    media: { type: 'media', mimeType, source: { kind: 'base64', data: b64 } },
    raw: response,
  };
}

/**
 * SYNC text-to-speech (1.AH): `audio.speech` returns BINARY audio bytes, so the adapter base64-encodes them
 * into an in-flight `MediaPart` (the engine de-inlines it to a handle). `req.mimeType` selects the vendor
 * `response_format` (default mp3); `providerOptions.audio.voice` selects the voice (default `alloy`). The raw
 * audio bytes NEVER cross the seam — `raw` carries only a tiny non-byte diagnostic (and sinks strip it anyway).
 */
async function openAiGenerateSpeech(
  client: OpenAI,
  req: MediaGenRequest,
  providerId: ProviderId,
  key: string, // threaded solely to exact-redact it from an error (a custom endpoint's opaque key, 2.5.G S9)
  work?: ProviderInvocationWork,
): Promise<MediaGenResult> {
  // `count` (images-per-call) is a no-op for TTS — `audio.speech` is billed per input character and yields a
  // single audio stream, so there is no bill-N-deliver-1 hazard (unlike the image path's loud count>1 reject).
  const format = ttsResponseFormat(req.mimeType);
  let bytes: Uint8Array;
  try {
    const response = await client.audio.speech.create(
      {
        model: req.model,
        voice: ttsVoice(req.providerOptions),
        input: req.prompt,
        response_format: format,
      },
      isAbortSignal(req.signal) ? { signal: req.signal } : {},
    );
    // The BINARY body download happens HERE (audio.speech is a __binaryResponse — create() returns the raw
    // Response unconsumed), so the read MUST be inside the try: a mid-download socket reset / abort would
    // otherwise escape unclassified and flatten to an opaque `internal` instead of a classified LlmError.
    work?.assertActive();
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch (err) {
    throw new LlmProviderError(openaiErrorToLlmError(err, providerId, key));
  }
  if (bytes.length === 0) {
    throw missingMediaResult(providerId);
  }
  return {
    media: {
      type: 'media',
      mimeType: TTS_FORMAT_TO_MIME[format],
      source: { kind: 'base64', data: Buffer.from(bytes).toString('base64') },
    },
    raw: { responseFormat: format }, // diagnostic only — never the audio bytes (I3 / strip-on-sink)
  };
}

// --- Generative media: Sora video (ASYNC LRO, 1.AH A3, ADR-0045) -----------------------------
// The opaque-jobId encode/decode bijection (ADR-0045 §7) is provider-agnostic and lives in ./shared.ts
// (encodeMediaJobId/decodeMediaJobId), shared with the Gemini/Veo adapter (1.AH A4).

const SORA_DEFAULT_SECONDS = 4;
/** Sora accepts only 4/8/12s clips — reject anything else loud (never round; cost-integrity, ADR-0045 §5). */
const SORA_SECONDS: Readonly<Record<number, OpenAI.VideoSeconds>> = { 4: '4', 8: '8', 12: '12' };
function soraSeconds(
  durationSeconds: number | undefined,
  providerId: ProviderId,
): OpenAI.VideoSeconds {
  const n = durationSeconds ?? SORA_DEFAULT_SECONDS;
  const seconds = SORA_SECONDS[n];
  if (seconds === undefined) {
    throw new LlmProviderError(
      makeLlmError({
        provider: providerId,
        kind: 'bad_request',
        message: `Sora durationSeconds must be 4, 8, or 12; got ${String(n)}`,
      }),
    );
  }
  return seconds;
}

/** Optional Sora frame size from `providerOptions.video.size` (mirrors ttsVoice's `providerOptions.audio`
 *  nesting); an unrecognized value is dropped so Sora's default applies. */
function soraSize(
  providerOptions: MediaGenRequest['providerOptions'],
): OpenAI.VideoSize | undefined {
  const videoOpts = isRecord(providerOptions) ? providerOptions['video'] : undefined;
  const size = isRecord(videoOpts) ? videoOpts['size'] : undefined;
  return size === '720x1280' || size === '1280x720' || size === '1024x1792' || size === '1792x1024'
    ? size
    : undefined;
}

/**
 * ASYNC video generation (Sora via `videos.create` → an opaque jobId the engine polls; ADR-0045 §3). ALWAYS
 * returns `{ jobId }` — even if Sora reports `status:'completed'` synchronously — so completion is owned by
 * the engine's poll loop (returning `{ media }` would put it on the SYNC path and orphan the LRO). `raw`
 * carries only a non-byte diagnostic. providerOptions is NOT spread into the SDK call — only the explicit
 * size/seconds knobs are extracted (no transport-key surface, unlike the genai config path).
 */
async function openAiGenerateVideo(
  client: OpenAI,
  req: MediaGenRequest,
  providerId: ProviderId,
  key: string, // threaded solely to exact-redact it from an error (a custom endpoint's opaque key, 2.5.G S9)
): Promise<MediaGenResult> {
  const seconds = soraSeconds(req.durationSeconds, providerId); // throws bad_request if not 4/8/12
  const size = soraSize(req.providerOptions);
  let video: OpenAI.Video;
  try {
    video = await client.videos.create(
      {
        model: req.model,
        prompt: req.prompt,
        seconds,
        ...(size === undefined ? {} : { size }),
      },
      isAbortSignal(req.signal) ? { signal: req.signal } : {},
    );
  } catch (err) {
    throw new LlmProviderError(openaiErrorToLlmError(err, providerId, key));
  }
  if (typeof video?.id !== 'string' || video.id.trim().length === 0) {
    throw missingMediaResult(providerId);
  }
  return { jobId: encodeMediaJobId(video.id), raw: { id: video.id, status: video.status } };
}

/** Map a Sora `VideoCreateError` VALUE object (not a thrown `APIError`) to a normalized `LlmError`; a
 *  content-policy code → `content_filter`, else the fatal `unknown` (ADR-0045 §6). */
function mapVideoCreateError(
  err: OpenAI.VideoCreateError | null | undefined,
  provider: ProviderId,
): LlmError {
  // `err == null` catches BOTH null and a runtime-absent `error` (the SDK types it required-nullable, but
  // a provider response may omit it on a failed status); `err.code`/`err.message` are likewise read
  // defensively (typed required, but guard against a deviating response rather than risk a TypeError).
  if (err == null) {
    return makeLlmError({
      provider,
      kind: 'unknown',
      message: 'Sora video job failed with no error detail',
    });
  }
  const kind: LlmErrorKind = isContentPolicyCode(err.code) ? 'content_filter' : 'unknown';
  return makeLlmError({
    provider,
    kind,
    message: err.message ?? 'Sora video job failed',
    ...(err.code ? { code: err.code } : {}),
  });
}

/**
 * Poll one Sora job by its opaque jobId (ADR-0045 §3). Decode → `videos.retrieve`; on `completed` download
 * the MP4 bytes in the SAME try (a mid-download abort must classify as `cancelled`, never escape raw) → a
 * base64 `media` part the engine de-inlines to a `media://` handle (I3 permits base64 IN FLIGHT; the durable
 * boundary gets the handle). A malformed jobId returns a FATAL `failed` (not a throw — a throw is engine-
 * classified retryable and would loop on a structurally-dead token).
 */
async function pollMediaJobSora(
  client: OpenAI,
  jobId: string,
  providerId: ProviderId,
  signal: AbortSignalLike | undefined,
  key: string, // threaded solely to exact-redact it from an error (a custom endpoint's opaque key, 2.5.G S9)
  work?: ProviderInvocationWork,
): Promise<MediaJobStatus> {
  const vendorId = decodeMediaJobId(jobId);
  if (vendorId === undefined) {
    return {
      state: 'failed',
      error: makeLlmError({
        provider: providerId,
        kind: 'bad_request',
        message: 'unrecognized Sora media job token',
      }),
    };
  }
  let video: OpenAI.Video;
  let bytes: Uint8Array | undefined;
  try {
    video = await client.videos.retrieve(vendorId, isAbortSignal(signal) ? { signal } : {});
    work?.assertActive();
    if (video.status === 'completed') {
      // downloadContent is a __binaryResponse (raw Response) — the body read happens HERE, so it must be
      // inside this try or a mid-download abort/reset would escape unclassified.
      const response = await client.videos.downloadContent(
        vendorId,
        undefined,
        isAbortSignal(signal) ? { signal } : {},
      );
      work?.assertActive();
      bytes = new Uint8Array(await response.arrayBuffer());
    }
  } catch (err) {
    throw new LlmProviderError(openaiErrorToLlmError(err, providerId, key));
  }
  switch (video.status) {
    case 'queued':
      return { state: 'pending' };
    case 'in_progress':
      // Sora reports 0-100; the seam expects 0-1. Clamp defends against an out-of-range value that would
      // fail the engine's z.number().min(0).max(1) boundary.
      // `?? 0`: a runtime-absent progress would make `undefined / 100` NaN, which fails the engine's
      // z.number().min(0).max(1) on the pending status — clamp a missing value to 0.
      return { state: 'pending', progress: Math.min(1, Math.max(0, (video.progress ?? 0) / 100)) };
    case 'completed': {
      // `bytes` is assigned in the SAME `if (status === 'completed')` block above, so at runtime it is
      // always set here; the `=== undefined` half is the TS narrowing guard (bytes is typed
      // `Uint8Array | undefined` because the assignment is control-flow-conditional) — `length === 0` is
      // the live defensive check for an empty download.
      if (bytes === undefined || bytes.length === 0) {
        return {
          state: 'failed',
          error: makeLlmError({
            provider: providerId,
            kind: 'bad_request',
            message: 'Sora downloadContent returned no video bytes',
          }),
        };
      }
      return {
        state: 'done',
        media: {
          type: 'media',
          mimeType: 'video/mp4',
          source: { kind: 'base64', data: Buffer.from(bytes).toString('base64') },
        },
      };
    }
    case 'failed':
      return { state: 'failed', error: mapVideoCreateError(video.error, providerId) };
    default:
      // The SDK types status as a closed union, but a future/unknown status string must NOT fall through
      // to `undefined` (which would break the Promise<MediaJobStatus> contract). Fail fatal (non-retryable
      // `unknown`), mirroring the decode-failure and engine `#applyMediaJobStatus` defaults.
      return {
        state: 'failed',
        error: makeLlmError({
          provider: providerId,
          kind: 'unknown',
          message: `Sora returned an unrecognized job status '${String(video.status)}'`,
        }),
      };
  }
}

/** The production OpenAI adapter. */
export const openaiAdapter: LlmProvider = createOpenAiAdapter();

/** The production DeepSeek adapter (the shared OpenAI-compatible impl pointed at DeepSeek). */
export const deepseekAdapter: LlmProvider = createOpenAiAdapter({ providerId: 'deepseek' });
