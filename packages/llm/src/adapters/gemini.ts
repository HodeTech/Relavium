import { requestEvidenceFields } from './request-evidence.js';
import {
  geminiUsage,
  geminiUsageObservation,
  type NativeUsageObservation,
  nativeFieldPresent,
  requireMediaUsage,
  NativeStreamUsage,
  usageApplicability,
  type UsageApplicability,
} from './native-usage.js';

import { canonicalMediaMimeType, MediaMimeTypeSchema, mediaModalityOf } from '@relavium/shared';
import type {
  AbortSignalLike,
  ContentPart,
  OutputModality,
  ReasoningEffort,
  StopReason,
} from '@relavium/shared';

import { assertStreamable, assertSupported } from '../capabilities.js';
import { catalogModel, modelAccepts } from '../catalog/lookup.js';
import {
  InvalidOutputCapPlanError,
  mutableOutputCapNativeOptions,
  mutableOwnedRequest,
  prepareOwnedRequest,
  type PreparedOutputCapPlan,
} from '../output-cap.js';
import {
  LlmProviderError,
  kindFromHttpStatus,
  makeLlmError,
  missingMediaResult,
} from '../llm-error.js';
import {
  geminiWireValue,
  acceptedWireValue,
  canDisableReasoning,
  reasoningBudgetFor,
  thinkingCeiling,
  toGeminiThinkingLevel,
} from '../reasoning-wire.js';
import { GeminiToolCallIds, normalizeToolCall, toWire } from '../tool-normalizer.js';
import { UnsupportedCapabilityError, UnsupportedRequestDataError } from '../errors.js';
import type {
  CapabilityFlags,
  LlmError,
  LlmInvocationOptions,
  LlmMessage,
  LlmProvider,
  LlmRequest,
  LlmResult,
  MediaGenRequest,
  MediaGenResult,
  MediaJobStatus,
  ModelListing,
  StreamChunk,
  ToolChoice,
  ToolDef,
  UsageEvidence,
} from '../types.js';
import {
  chatDispatchObserver,
  chatDispatchHold,
  trackNativeInvocation,
  trackNativeMediaInvocation,
} from './invocation-work.js';

import { inventoryCursor, readInventoryPage } from './inventory-page.js';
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
  positiveModelInt,
  toModelListing,
} from './shared.js';

/**
 * The Gemini adapter (1.H) over `@google/genai` — the riskiest adapter: a restricted tool schema and
 * **no native tool-call ids** (synthesized via the 1.E `ToolNormalizer`). Like the others it lives
 * behind the seam (SDK imported only here, nothing vendor-shaped escapes). Because `GoogleGenAI` has
 * no `fetch` hook (unlike the Anthropic/OpenAI SDKs), the network call is isolated behind an injected
 * **`GeminiTransport`**: the default wraps the real SDK, while the conformance harness injects a fake
 * that replays recorded SDK-shaped responses — keeping the fold/normalization (the part conformance
 * proves) identical and the conformance module free of any vendor import. See
 * [llm-provider-seam.md](../../../../docs/reference/shared-core/llm-provider-seam.md).
 */

const PROVIDER = 'gemini';

/**
 * Gemini's common-path capability surface (restricted tool schema; ids synthesized). 1.AE wires
 * `inlineData` input (the broadest of the three providers — all four modalities) and sets the
 * real matrix; `vision` is the derived alias of `media.input.image`. `handle`/`url` sources are
 * deferred to 1.AF (MediaStore resolution).
 */
const GEMINI_SUPPORTS: CapabilityFlags = {
  tools: true,
  streaming: true,
  parallelToolCalls: true,
  vision: true,
  promptCache: true,
  reasoning: false,
  media: {
    // video/document stay false until handle resolution lands (1.AF): base64 video/document are blocked
    // by the seam ceiling (INLINE_MEDIA_CEILING = 0 for both), so advertising them would be
    // "advertised-but-unsendable" — the gate would admit a part the mapper then rejects (ADR-0031).
    input: { image: true, audio: true, video: false, document: false },
    outputCombinations: [['text'], ['text', 'image'], ['text', 'audio']],
    surface: 'chat', // inline media-out (responseModalities) is a chat turn; generative endpoints are 1.AG Section C
  },
};

/**
 * The canonical BARE media MIME (no RFC-2045 parameters) from a vendor-reported type, validated against the
 * shared {@link MediaMimeTypeSchema}; returns `''` when the value is absent, parameter-only, or illegal —
 * including a CR/LF-injected MIME that a `split(';')` alone would pass through (the chars fail the regex).
 * The vendor MIME is the de-facto guard: the production de-inline path (`MediaStore.put` /
 * `media_objects.mimeType`) runs NO MIME regex, so callers MUST fall back (`'' → default`) or skip the part
 * rather than persist an unvalidated MIME. Shared by all three Gemini media-MIME sites (inline media-out,
 * Imagen image-out, Veo video-out).
 */
function bareMimeType(raw: string | undefined): string {
  const bare = (raw ?? '').split(';')[0]?.trim() ?? '';
  return MediaMimeTypeSchema.safeParse(bare).success ? bare : '';
}

/**
 * True when the prompt was actually blocked. Gemini's `blockReason` enum includes the
 * `BLOCKED_REASON_UNSPECIFIED` sentinel that does **not** mean "blocked" — treat only a real,
 * specified reason as a content-filter block.
 */
function isPromptBlocked(promptFeedback: { blockReason?: string } | undefined): boolean {
  const reason = promptFeedback?.blockReason;
  return reason !== undefined && reason !== 'BLOCKED_REASON_UNSPECIFIED';
}

/** Remove transport-level keys the SDK exposes for URL/header/cancellation override — SSRF + signal guard.
 *  `httpOptions.baseUrl`/`headers` would redirect egress (and the API key) to an arbitrary host; an
 *  author-supplied `abortSignal` is the engine's to set (from `req.signal`), never `providerOptions`. */
function stripTransportKeys(opts: Record<string, unknown>): Record<string, unknown> {
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(opts)) {
    if (k !== 'httpOptions' && k !== 'abortSignal') {
      rest[k] = v;
    }
  }
  return rest;
}

// --- Structural views of the SDK shapes (so the fold + conformance stay vendor-type-free) -------

/** The subset of a Gemini `functionCall` part the fold reads. */
interface GeminiFunctionCall {
  name?: string;
  args?: Record<string, unknown>;
}

/** The subset of a Gemini content part the fold reads. */
interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: GeminiFunctionCall;
  // Inline media-out (responseModalities image/audio): a generated artifact returned IN the chat turn
  // as base64 (1.AG/ADR-0046). The engine de-inlines it to a handle at the #emitDurable choke point (1.AF).
  inlineData?: { mimeType?: string; data?: string };
}

/** The subset of a `GenerateContentResponse` the fold reads (the real SDK type satisfies this). */
export interface GeminiResponse {
  candidates?: Array<{ index?: number; content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  // Present (with a blockReason) when the prompt itself is blocked and no candidate is produced.
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    totalTokenCount?: number;
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    cachedContentTokenCount?: number;
    thoughtsTokenCount?: number;
    toolUsePromptTokenCount?: number;
  };
}

/** The lowered request the transport sends (a plain object the SDK accepts via a boundary cast). */
export interface GeminiRequest {
  model: string;
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>;
  config: Record<string, unknown>;
}

/** The lowered Imagen request the transport sends (1.AH A2; a plain object the SDK accepts). */
export interface GeminiImageRequest {
  model: string;
  prompt: string;
  config: Record<string, unknown>;
}

/**
 * The minimal slice of the Gemini Imagen response the fold consumes — a hand-rolled structural subset so
 * no vendor type crosses the seam (parity with {@link GeminiResponse}). `imageBytes` is base64;
 * `raiFilteredReason` is set (with no `image`) when a candidate is dropped by the safety filter.
 */
export interface GeminiImageResponse {
  generatedImages?: Array<{
    image?: { imageBytes?: string; mimeType?: string };
    raiFilteredReason?: string;
  }>;
}

/** The lowered Veo request the transport sends (1.AH A4; a plain object the SDK accepts). */
export interface GeminiVideoRequest {
  model: string;
  prompt: string;
  config: Record<string, unknown>;
}

/** The minimal slice of a Veo `generateVideos` operation the adapter mints a jobId from (1.AH A4): just
 *  the server-assigned operation name. No vendor type crosses the seam. */
export interface GeminiVideoOperation {
  name?: string | undefined;
}

/**
 * One poll of a Veo operation, normalized to a vendor-type-free subset (1.AH A4). `videoBytes` is base64
 * (inline); `uri` is a re-hostable provider URL the engine de-inlines via the one SSRF-validated
 * `fetchMediaBytes` (ADR-0045 §7 — never a second fetch site); `raiFilteredCount > 0` signals a safety
 * block (no video, no error). `error` is the Google operation error, normalized to a message.
 */
export interface GeminiVideoPoll {
  done: boolean;
  error?: { message?: string | undefined };
  video?: {
    videoBytes?: string | undefined;
    uri?: string | undefined;
    mimeType?: string | undefined;
  };
  raiFilteredCount?: number | undefined;
}

/**
 * The minimal slice of a Gemini `models.list()` row the mapper reads (ADR-0064 §1) — a hand-rolled
 * structural subset (parity with {@link GeminiResponse}) so no vendor `Model` type crosses the seam.
 * `name` is the resource name (`models/<id>`); `supportedActions` is the `@google/genai` projection of the
 * REST `supportedGenerationMethods` — the chat-capability filter keys on it (`includes('generateContent')`).
 */
export interface GeminiModelInfo {
  name?: string | undefined;
  displayName?: string | undefined;
  inputTokenLimit?: number | undefined;
  outputTokenLimit?: number | undefined;
  supportedActions?: string[] | undefined;
}

/**
 * The injected network seam. The default wraps `@google/genai`; the conformance harness injects a
 * replay implementation. Keeping it here lets the one adapter run on every host (ADR-0018) and lets
 * tests drive the fold without a vendor import.
 */
export interface GeminiTransport {
  generate(request: GeminiRequest, key: string): Promise<GeminiResponse>;
  stream(request: GeminiRequest, key: string): Promise<AsyncIterable<GeminiResponse>>;
  /**
   * Live model discovery (ADR-0213). The default checks the REST envelope and normalizes each row to
   * the vendor-type-free {@link GeminiModelInfo}; the conformance harness injects a replay. `signal` aborts
   * the in-flight list request.
   */
  listModels(
    key: string,
    signal?: AbortSignalLike,
    options?: LlmInvocationOptions,
    beforePage?: () => void,
  ): Promise<GeminiModelInfo[]>;
  /**
   * Imagen generative image endpoint (1.AH A2). The default wraps `ai.models.generateImages`; the
   * conformance harness injects a replay. Required so a transport honestly declares the generative
   * surface it services (sync image is Gemini's only Phase-1 generative arm; Veo video is 1.AH A4).
   */
  generateImages(request: GeminiImageRequest, key: string): Promise<GeminiImageResponse>;
  /**
   * Veo async video LRO (1.AH A4): `generateVideos` mints an operation, `pollVideo` re-polls it by name
   * (the engine re-delivers the persisted opaque jobId on resume — re-attach, ADR-0045 §3). The default
   * wraps `ai.models.generateVideos` / `ai.operations.getVideosOperation`; the harness injects a replay.
   */
  generateVideos(request: GeminiVideoRequest, key: string): Promise<GeminiVideoOperation>;
  pollVideo(operationName: string, key: string, signal?: AbortSignalLike): Promise<GeminiVideoPoll>;
}

// --- Normalization: Gemini wire → canonical --------------------------------------------------

/** Map a Gemini finish reason to the canonical enum; a `STOP` with tool calls is `tool_use`. */
export function mapStopReason(reason: string | undefined, hasToolCalls: boolean): StopReason {
  switch (reason) {
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
    case 'IMAGE_SAFETY':
      return 'content_filter';
    case 'MALFORMED_FUNCTION_CALL':
    case 'UNEXPECTED_TOOL_CALL':
      // A broken/invalid tool call is a terminal failure — surface it as 'error' rather than masking
      // it as a clean 'stop' (both are tool-call faults in the pinned SDK enum; the only adapter
      // that emits 'error').
      return 'error';
    case 'STOP':
    case undefined:
      return hasToolCalls ? 'tool_use' : 'stop';
    default:
      return 'stop'; // an unknown/future reason degrades, consistent with the other adapters
  }
}

/**
 * Map Gemini usage to the canonical **NET** `Usage`. Per the `GenerateContentResponseUsageMetadata`
 * contract (the `generateContent`/`generateContentStream` shape this adapter consumes),
 * `totalTokenCount = promptTokenCount + candidatesTokenCount + toolUsePromptTokenCount + thoughtsTokenCount`
 * — the four are **disjoint additive** terms (unlike Anthropic/OpenAI, where thinking is already inside
 * output). `promptTokenCount` includes cached content (subtracted out for NET input).
 */
export function mapUsage(
  raw: unknown,
  applicable: UsageApplicability = {},
  authoritative = true,
): UsageEvidence {
  return geminiUsage(raw, applicable, authoritative);
}

/** Freeze billing applicability from the owned request and the exact lowered thinking control. */
function billingApplicability(req: LlmRequest, lowered: GeminiRequest): UsageApplicability {
  const model = catalogModel(req.model);
  const config = lowered.config['thinkingConfig'];
  const disabled = isRecord(config) && config['thinkingBudget'] === 0;
  const applicable = usageApplicability(
    req,
    !disabled && (model === undefined || model.reasoning !== undefined),
  );
  const modalities = lowered.config['responseModalities'];
  return {
    ...applicable,
    unreportedMedia:
      applicable.unreportedMedia ||
      (Array.isArray(modalities) &&
        modalities.some(
          (value: unknown) => value === 'IMAGE' || value === 'AUDIO' || value === 'VIDEO',
        )),
  };
}

/** Fold a non-streaming Gemini response into canonical content parts (text + synthesized tool_call). */
export function mapContent(response: GeminiResponse, ids: GeminiToolCallIds): ContentPart[] {
  const parts: ContentPart[] = [];
  for (const part of response.candidates?.[0]?.content?.parts ?? []) {
    const mapped = mapGeminiPart(part, ids);
    if (mapped !== undefined) {
      parts.push(mapped);
    }
  }
  return parts;
}

/**
 * Map ONE Gemini response part to its canonical {@link ContentPart}, or `undefined` to skip it. Mirrors the
 * wire's mutual exclusivity in priority order — a `functionCall` part, else an inline-media part
 * (responseModalities), else a text/reasoning part — and the **first matching KIND consumes the part**: a
 * matched-but-unusable inline-media part (empty data/MIME) is SKIPPED, never re-interpreted as text (the early
 * returns preserve the original `if/else if` consumption semantics). Pulled out of the `mapContent` loop so
 * the per-part branching is not multiplied by the loop nesting (cognitive-complexity budget).
 */
function mapGeminiPart(part: GeminiPart, ids: GeminiToolCallIds): ContentPart | undefined {
  if (part.functionCall !== undefined) {
    const name = part.functionCall.name ?? '';
    const call = normalizeToolCall(PROVIDER, {
      id: ids.synthesize(name), // Gemini has no native id — mint a stable one (1.E)
      name,
      args: part.functionCall.args ?? {},
    });
    // Gemini attaches `thoughtSignature` to ANY part, including a `functionCall` — and a thinking-plus-
    // function-calling continuation can 400 without it replayed (ADR-0039's deferral, closed by ADR-0090).
    // The fold used to read it only for `thought: true` parts, so this one was dropped on the floor.
    return part.thoughtSignature !== undefined && part.thoughtSignature.length > 0
      ? { ...call, signature: part.thoughtSignature }
      : call;
  }
  const inline = part.inlineData;
  if (
    inline?.data !== undefined &&
    inline.data.length > 0 &&
    inline.mimeType !== undefined &&
    inline.mimeType.length > 0
  ) {
    // Inline media-out (responseModalities): a generated image/audio part, base64, IN the chat turn
    // (1.AG/ADR-0046). Emit an IN-FLIGHT media part; the engine de-inlines it to a handle at #emitDurable
    // (1.AF). No vendor shape escapes (I1) — only the normalized media ContentPart. Gemini AUDIO output carries
    // a PARAMETERIZED mime (e.g. `audio/L16;codec=pcm;rate=24000`), but the seam's MediaMimeTypeSchema admits
    // only a BARE type/subtype — bareMimeType strips parameters + validates (the modality derives from it; the
    // durable part cannot carry parameters). A pathological `;…`-only OR illegal (CR/LF) value strips/validates
    // to empty and is SKIPPED (returns undefined — still consumed, never re-interpreted as text), symmetric with
    // the empty-data skip, never emitted as a doomed part that would HARD-FAIL the de-inline.
    const bareMime = bareMimeType(inline.mimeType);
    return bareMime.length > 0
      ? { type: 'media', mimeType: bareMime, source: { kind: 'base64', data: inline.data } }
      : undefined;
  }
  if (part.text === undefined || part.text.length === 0) {
    return undefined;
  }
  if (part.thought !== true) {
    return { type: 'text', text: part.text };
  }
  // Reasoning (ADR-0030); thoughtSignature is the ephemeral same-provider continuity token.
  return part.thoughtSignature !== undefined && part.thoughtSignature.length > 0
    ? { type: 'reasoning', text: part.text, signature: part.thoughtSignature }
    : { type: 'reasoning', text: part.text };
}

/**
 * Map one Gemini `models.list()` row to a canonical {@link ModelListing}, or `undefined` to drop it
 * (ADR-0064 §3). FILTER: keep only chat-capable text models — `supportedActions` (the SDK's projection of
 * the REST `supportedGenerationMethods`) must include `generateContent`. MAP: strip the `models/` prefix
 * from `name`→id, `displayName`→displayName, `inputTokenLimit`→contextWindowTokens, `outputTokenLimit`→
 * maxOutputTokens (a non-positive limit is unknown → omitted). Lenient-inbound: every field read defensively.
 */
export function mapGeminiModel(model: GeminiModelInfo): ModelListing | undefined {
  if (
    !Array.isArray(model.supportedActions) ||
    !model.supportedActions.includes('generateContent')
  ) {
    return undefined; // not a chat/text model (e.g. embeddings, image-gen) — filtered out
  }
  const rawName = typeof model.name === 'string' ? model.name : '';
  const id = rawName.startsWith('models/') ? rawName.slice('models/'.length) : rawName;
  const candidate: Record<string, unknown> = { id }; // '' fails the schema's min(1) → the row is dropped
  if (typeof model.displayName === 'string' && model.displayName.length > 0) {
    candidate['displayName'] = model.displayName;
  }
  const context = positiveModelInt(model.inputTokenLimit);
  if (context !== undefined) {
    candidate['contextWindowTokens'] = context;
  }
  const maxOutput = positiveModelInt(model.outputTokenLimit);
  if (maxOutput !== undefined) {
    candidate['maxOutputTokens'] = maxOutput;
  }
  return toModelListing(candidate);
}

/** Classify any transport/SDK throwable into a normalized `LlmError` — no vendor shape escapes. */
export function geminiErrorToLlmError(err: unknown): LlmError {
  if (err instanceof LlmProviderError) return err.llmError;
  if (err instanceof Error && err.name === 'AbortError') {
    return makeLlmError({ provider: PROVIDER, kind: 'cancelled', message: 'request aborted' });
  }
  // The SDK's `ApiError` (and the conformance replay) carry a numeric `status`; classify by it.
  if (isRecord(err) && typeof err['status'] === 'number') {
    const status = err['status'];
    const message = typeof err['message'] === 'string' ? err['message'] : 'gemini API error';
    // ApiError.message retains the response JSON; the replay preserves the same body/message.
    const overflow =
      status === 400 &&
      /The input token count exceeds the maximum number of tokens allowed \d+\./u.test(message);
    return makeLlmError({
      provider: PROVIDER,
      kind: overflow ? 'context_overflow' : kindFromHttpStatus(status),
      message,
      status,
    });
  }
  return makeLlmError({
    provider: PROVIDER,
    kind: 'unknown',
    message: err instanceof Error ? err.message : 'unknown provider error',
  });
}

// --- Request building: canonical → Gemini wire -----------------------------------------------

function toGeminiToolChoice(choice: ToolChoice): Record<string, unknown> {
  // Gemini's function-calling mode: AUTO (default), NONE, or ANY (force a call; a named call uses
  // ANY + allowedFunctionNames).
  if (choice === 'none') {
    return { functionCallingConfig: { mode: 'NONE' } };
  }
  if (choice === 'required') {
    return { functionCallingConfig: { mode: 'ANY' } };
  }
  if (choice === 'auto') {
    return { functionCallingConfig: { mode: 'AUTO' } };
  }
  return { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [choice.name] } };
}

function toGeminiTool(toolDef: ToolDef): Record<string, unknown> {
  const wire = toWire(toolDef, PROVIDER);
  /* v8 ignore next 3 -- defensive: toWire('gemini') always returns the functionDeclarations shape */
  if (!('functionDeclarations' in wire)) {
    throw new Error('unreachable: the Gemini wire shape always carries functionDeclarations');
  }
  return { functionDeclarations: wire.functionDeclarations };
}

/** Build the Gemini message contents, mapping tool results back to function responses by name. */
function toGeminiContents(
  messages: readonly LlmMessage[],
): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  // Gemini references a tool result by function name, not id — recover the name from the matching
  // tool_call in this same request (its synthesized id ↔ name pairing is carried in the messages).
  const nameById = new Map<string, string>();
  for (const message of messages) {
    for (const part of message.content) {
      if (part.type === 'tool_call') {
        nameById.set(part.id, part.name);
      }
    }
  }
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const message of messages) {
    if (message.role === 'assistant' && message.content.some((part) => part.type === 'media')) {
      // Provider-output media is de-inlined to a handle and never replayed (ADR-0031); a media part on an
      // assistant turn is a misuse — fail loud before egress, matching the OpenAI/Anthropic adapters (M2).
      throw new LlmProviderError(
        makeLlmError({
          provider: PROVIDER,
          kind: 'bad_request',
          message: 'assistant-role media is not supported (provider output media is not replayed)',
        }),
      );
    }
    const parts = toGeminiParts(message, nameById);
    if (parts.length > 0) {
      contents.push({ role: message.role === 'assistant' ? 'model' : 'user', parts });
    }
  }
  return contents;
}

function toGeminiMediaPart(part: Extract<ContentPart, { type: 'media' }>): Record<string, unknown> {
  const modality = mediaModalityOf(part.mimeType);
  if (modality === undefined) {
    throw new LlmProviderError(
      makeLlmError({
        provider: PROVIDER,
        kind: 'bad_request',
        message: `unsupported media mime type: ${part.mimeType}`,
      }),
    );
  }
  if (part.source.kind === 'base64') {
    return { inlineData: { mimeType: part.mimeType, data: part.source.data } };
  }
  throw new LlmProviderError(
    makeLlmError({
      provider: PROVIDER,
      kind: 'bad_request',
      message: `${part.source.kind} source is unsupported for ${modality} media`,
    }),
  );
}

function toGeminiParts(
  message: LlmMessage,
  nameById: ReadonlyMap<string, string>,
): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = [];
  for (const part of message.content) {
    if (part.type === 'text') {
      parts.push({ text: part.text });
    } else if (part.type === 'tool_call') {
      // Replayed to the SAME provider only — the `FallbackChain` strips the token on a cross-provider
      // advance, so anything still here was issued by Gemini for this conversation (ADR-0090).
      parts.push({
        functionCall: { name: part.name, args: part.args },
        ...(part.signature === undefined ? {} : { thoughtSignature: part.signature }),
      });
    } else if (part.type === 'tool_result') {
      const name = nameById.get(part.toolCallId) ?? part.toolCallId;
      // `part.media` (handle-only durable attachments) is intentionally not lowered here — deferred to
      // 1.AF (resolve via EgressCapability before egress); gate-admitted on capable providers, not yet sent.
      parts.push({ functionResponse: { name, response: toResponseObject(part.result) } });
    } else if (part.type === 'media') {
      parts.push(toGeminiMediaPart(part));
    } else if (part.type === 'reasoning' && part.signature !== undefined && part.text.length > 0) {
      // A SIGNED reasoning part is replayed as a thought part carrying its token (`CR-52`, the second half
      // of ADR-0039's Gemini deferral). Gemini captures `thoughtSignature` on a thought part and expects it
      // back on the continuation; dropping every reasoning part meant the token was captured and then
      // discarded one function away, so a thinking-plus-tool continuation could 400 for the same reason the
      // function-call half did. Anthropic already lowers its thinking blocks; this is the Gemini twin.
      //
      // Only a SIGNED part, and only one with text. An unsigned one carries no continuity obligation, so
      // replaying it would add tokens for nothing — and the ephemerality rule still holds either way,
      // because the chain's strip latch has already removed any reasoning that crossed a provider boundary.
      parts.push({ text: part.text, thought: true, thoughtSignature: part.signature });
    }
  }
  return parts;
}

/** Gemini's `functionResponse.response` must be an object; wrap a non-object result. */
function toResponseObject(result: unknown): Record<string, unknown> {
  return isRecord(result) ? result : { result };
}

/** Map a Relavium output modality to its Gemini `responseModalities` enum value (inline media-out, 1.AG).
 *  `video` is present only to satisfy `Record<OutputModality, …>` exhaustiveness: Gemini's chat-surface
 *  `responseModalities` accepts TEXT/IMAGE/AUDIO only, and no advertised `outputCombinations` includes a
 *  video set, so the exact-membership capability gate (`assertMediaCapabilities`) rejects a video request
 *  before this map is read — the entry is unreachable, kept solely for type completeness. */
const GEMINI_RESPONSE_MODALITY: Record<OutputModality, string> = {
  text: 'TEXT',
  image: 'IMAGE',
  audio: 'AUDIO',
  video: 'VIDEO',
};

/**
 * The Gemini `thinkingConfig` for a reasoning-effort tier (ADR-0066): DEEP-merge onto a caller's
 * `providerOptions.thinkingConfig` so the canonical `thinkingLevel` wins on THAT key while the caller's sibling
 * knobs (`includeThoughts` / `thinkingBudget`) survive — a shallow replace would silently drop them, so turning
 * effort up could paradoxically SILENCE the reasoning output the caller enabled while still billing thought tokens
 * (mirrors the Anthropic adapter preserving `output_config.format`). A non-off tier defaults `includeThoughts: true`
 * — the ONLY switch that returns thought parts (the adapter's reasoning stream depends on it) — so raising effort
 * actually shows more reasoning, but never overriding a caller's explicit choice, and never forced for `'off'`.
 */
function buildThinkingConfig(
  reasoningEffort: ReasoningEffort,
  model: string,
  maxTokens: number | undefined,
  providerOptions: LlmRequest['providerOptions'],
): Record<string, unknown> | undefined {
  const poThinking: Record<string, unknown> =
    providerOptions !== undefined && isRecord(providerOptions['thinkingConfig'])
      ? providerOptions['thinkingConfig']
      : {};
  const surfaceThoughts = reasoningEffort !== 'off' && poThinking['includeThoughts'] === undefined;
  const withThoughts = (config: Record<string, unknown>): Record<string, unknown> => ({
    ...poThinking,
    ...config,
    ...(surfaceThoughts ? { includeThoughts: true } : {}),
  });

  const entry = catalogModel(model);
  const controls = entry?.reasoning;

  // THE MODEL DECIDES THE FIELD. `gemini-2.5-*` take `thinkingBudget`; `gemini-3.x` take `thinkingLevel`. The
  // shipped adapter sent `thinkingLevel` to every reasoning model, and our only two shipped Gemini rows are 2.5 —
  // so `/effort` on Gemini has been sending a parameter Google's docs say those models do not support.
  if (
    controls !== undefined &&
    reasoningEffort !== 'off' &&
    acceptedWireValue('gemini', reasoningEffort, controls) !== undefined
  ) {
    // MEMBERSHIP, not presence. `gemini-3-pro-preview` publishes ['low','high'] — no `medium` — and the old branch
    // tested only that an effort axis EXISTED, then sent `thinkingLevel: 'MEDIUM'` anyway.
    return withThoughts({
      thinkingLevel: toGeminiThinkingLevel(geminiWireValue(reasoningEffort, controls)),
    });
  }

  if (reasoningEffort === 'off') {
    // `off` is NOT a thinkingLevel — MINIMAL is the *lowest* level, not an off switch, and a model set to it still
    // thinks, and still bills for it. Disabling on Gemini is `thinkingBudget: 0`, available exactly when
    // {@link canDisableReasoning} says it is: a published `toggle`, or a budget range whose floor IS zero.
    //
    // Asking the one predicate is what keeps the picker and the wire in agreement. They used to disagree, and the
    // divergence cost real money: `gemini-2.5-flash-lite` publishes a toggle AND `min: 512`, so `acceptedTiers`
    // OFFERED `off` while this branch — which looked only at `min === 0` — silently withheld it. The user switched
    // reasoning off, was billed for it anyway, and nothing said so. `gemini-2.5-pro` (floor 128, no toggle) truly
    // cannot be disabled: neither the picker nor this branch will claim otherwise.
    return controls !== undefined && canDisableReasoning('gemini', controls)
      ? withThoughts({ thinkingBudget: 0 })
      : undefined;
  }

  if (entry !== undefined && controls?.budgetTokens !== undefined) {
    // The BUDGET shape — also where an effort-shaped model lands when its ladder does not contain THIS tier.
    //
    // The ceiling reserves room for the ANSWER. Spending the whole output cap on thoughts is accepted by the API
    // and useless: the model thinks to the limit, then has nothing left to reply with. The request's own cap wins
    // when it has one; otherwise the model's published output ceiling stands in for it.
    const cap = maxTokens ?? entry.maxOutputTokens;
    const budget = reasoningBudgetFor(reasoningEffort, controls.budgetTokens, thinkingCeiling(cap));
    // `undefined` ⇒ even the model's minimum budget does not fit under this cap. Withhold rather than send a value
    // the API will reject.
    return budget === undefined ? undefined : withThoughts({ thinkingBudget: budget });
  }

  // The model reasons but publishes no control (or is not in the catalog at all — a custom endpoint). Withhold
  // the field: a guess here is exactly what put a rejected value on the wire in the first place.
  return undefined;
}

/**
 * Apply the per-model thinking control onto the config (ADR-0066/0071) — `thinkingLevel` for Gemini 3,
 * `thinkingBudget` for Gemini 2.5, chosen PER MODEL in {@link buildThinkingConfig}. `undefined` there means the
 * model exposes no control we can prove, so the field is WITHHELD entirely rather than guessed at (and any caller
 * `thinkingConfig` still stands). Extracted from {@link buildGeminiRequest} to keep that lowering flat.
 */
function applyThinkingConfig(
  config: Record<string, unknown>,
  req: LlmRequest,
  maxOutputTokens: number | undefined,
): void {
  if (req.reasoningEffort === undefined) return;
  const thinkingConfig = buildThinkingConfig(
    req.reasoningEffort,
    req.model,
    maxOutputTokens, // the CLAMPED cap — the thinking budget must be carved out of what we actually send
    req.providerOptions,
  );
  if (thinkingConfig !== undefined) {
    config['thinkingConfig'] = thinkingConfig;
  }
}

/** Lower a canonical request into the Gemini request shape (system → `systemInstruction`, etc.). */
export function buildGeminiRequest(req: LlmRequest): GeminiRequest {
  const owned = prepareOwnedRequest(req, PROVIDER, 'official');
  return lowerGeminiRequest(mutableOwnedRequest(owned.request), owned.plan);
}

/** The plan belongs to the frozen source; the SDK may mutate only this fresh working graph. */
function lowerGeminiRequest(req: LlmRequest, capPlan: PreparedOutputCapPlan): GeminiRequest {
  const config: Record<string, unknown> = {};
  if (req.system !== undefined) {
    config['systemInstruction'] = req.system;
  }
  if (req.tools !== undefined) {
    config['tools'] = req.tools.map(toGeminiTool);
  }
  if (req.toolChoice !== undefined) {
    config['toolConfig'] = toGeminiToolChoice(req.toolChoice);
  }
  // Gate `structured_output`/`temperature` on the MODEL's per-model capability (ADR-0071 amendment) — a model can
  // reject a parameter its provider supports, and sending it is a 400. Withhold, don't send-and-fail; absent ⇒ ok.
  if (req.responseFormat?.type === 'json' && modelAccepts(req.model, 'structuredOutput')) {
    // Native structured output (ADR-0030): JSON mime type + the canonical schema as responseJsonSchema.
    config['responseMimeType'] = 'application/json';
    config['responseJsonSchema'] = req.responseFormat.schema;
  }
  if (req.temperature !== undefined && modelAccepts(req.model, 'temperature')) {
    config['temperature'] = req.temperature;
  }
  // The output cap, held at or below the model's own ceiling (ADR-0071 §7) — down, never up: a cap BELOW the
  // ceiling is the author's deliberate budget, and raising it would spend their money for them.
  const maxOutputTokens = capPlan.mappedValue;
  if (maxOutputTokens !== undefined) {
    config['maxOutputTokens'] = maxOutputTokens;
  }
  applyThinkingConfig(config, req, maxOutputTokens ?? capPlan.outputCeiling);
  if (req.outputModalities !== undefined && req.outputModalities.some((m) => m !== 'text')) {
    // Lower the node's non-text output_modalities to Gemini `responseModalities` (inline media-out,
    // 1.AG/ADR-0046). The per-modality capability gate (assertMediaCapabilities) has already rejected an
    // unsupported combination, so every member maps to a Gemini modality enum.
    config['responseModalities'] = req.outputModalities.map((m) => GEMINI_RESPONSE_MODALITY[m]);
  }
  if (req.stopSequences !== undefined) {
    config['stopSequences'] = req.stopSequences;
  }
  if (isAbortSignal(req.signal)) {
    config['abortSignal'] = req.signal;
  }
  // The typed escape hatch (1.D): caller-supplied Gemini config the common path doesn't model.
  // Strip httpOptions before the merge: a caller-supplied httpOptions.baseUrl is forwarded verbatim
  // to the SDK's patchHttpOptions path, which would redirect the request — and the real API key —
  // to an attacker-controlled URL (SSRF). Transport-level config is never safe to forward from an
  // untrusted providerOptions payload.
  const merged =
    req.providerOptions === undefined
      ? config
      : {
          ...stripTransportKeys(mutableOutputCapNativeOptions(capPlan, req.providerOptions) ?? {}),
          ...config, // mapped fields win
        };
  return { model: req.model, contents: toGeminiContents(req.messages), config: merged };
}

/** ADR-0213. Inspect the collection before defaults can erase a missing page.
 * The bounded outer collect owns every body read, including late completion. */
async function listGeminiModels(key: string, signal: AbortSignal, beforePage: () => void) {
  const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
  url.searchParams.set('pageSize', '500');
  const rows: (GeminiModelInfo | null)[] = [];
  const seen = new Set<string>();
  // Hand the collection to its owner before transport. Allow an immediate abort.
  await Promise.resolve();
  for (;;) {
    beforePage();
    requireLiveTransport(signal);
    let response: Response;
    try {
      response = await globalThis.fetch(url.href, {
        method: 'GET',
        redirect: 'error',
        headers: { 'x-goog-api-key': key },
        ...(isAbortSignal(signal) ? { signal } : {}),
      });
    } catch {
      throw new LlmProviderError(
        makeLlmError({
          provider: PROVIDER,
          kind: 'transport',
          message: 'Model inventory request failed.',
        }),
      );
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new LlmProviderError(
        makeLlmError({
          provider: PROVIDER,
          kind: kindFromHttpStatus(response.status),
          status: response.status,
          message: 'Model inventory request was refused.',
        }),
      );
    }
    const { body } = await readInventoryPage(response, signal);
    if (
      body['has_more'] === true ||
      !Array.isArray(body['models']) ||
      rows.length + body['models'].length > 5000
    )
      throw new Error('Incomplete Gemini inventory.');
    for (const item of body['models']) {
      const value: unknown = item;
      if (!isRecord(value)) {
        rows.push(null); // Count the malformed row in the shared shape check below.
        continue;
      }
      rows.push({
        name: typeof value['name'] === 'string' ? value['name'] : undefined,
        displayName: typeof value['displayName'] === 'string' ? value['displayName'] : undefined,
        inputTokenLimit:
          typeof value['inputTokenLimit'] === 'number' ? value['inputTokenLimit'] : undefined,
        outputTokenLimit:
          typeof value['outputTokenLimit'] === 'number' ? value['outputTokenLimit'] : undefined,
        supportedActions: Array.isArray(value['supportedGenerationMethods'])
          ? value['supportedGenerationMethods'].filter(
              (m: unknown): m is string => typeof m === 'string',
            )
          : undefined,
      });
    }
    if (body['nextPageToken'] === undefined) return rows;
    if (rows.length >= 5000 || body['models'].length === 0)
      throw new Error('Incomplete Gemini inventory.');
    url.searchParams.set('pageToken', inventoryCursor(body['nextPageToken'], seen));
  }
}

// --- The default transport (the only place the SDK is used) -----------------------------------

// Loading a vendor client is local work. Merely opening Home or inspecting a model
// must not evaluate the SDK. Only a keyless transport is shared across accounts.
type GenerationTransport = Omit<GeminiTransport, 'listModels'>;
let loadedTransport: GenerationTransport | undefined;
async function loadTransport(): Promise<GenerationTransport> {
  if (loadedTransport !== undefined) return loadedTransport;
  const { GoogleGenAI, GenerateVideosOperation } = await import('@google/genai');
  /* v8 ignore start -- the live-only real-SDK transport; the fold it feeds is fully covered offline via an injected GeminiTransport */

  /**
   * **Gemini needs no `maxRetries: 0` (#276) — verified, not assumed.** `@google/genai`'s `ApiClient.apiCall`
   * issues a bare `fetch` unless `clientOptions.httpOptions.retryOptions` is supplied at construction, and this
   * adapter supplies only a pinned base URL, without retry options. So `FallbackChain` is the sole retry authority on every path
   * used here (`generateContent`, `generateContentStream`, `generateImages`, `generateVideos`,
   * `operations.getVideosOperation`).
   *
   * Two traps for whoever edits this next. **Never pass `httpOptions.retryOptions`** — the SDK's defaults behind
   * it are 5 attempts over 408/429/500/502/503/504. And `client.interactions` / `.webhooks` / `.agents` route
   * through a different, Stainless-style client that DOES default to `maxRetries: 2`; moving any call to those
   * surfaces silently reopens #276 and would need an explicit 0.
   */
  // Pin both route and backend; SDK environment/global defaults must not change official cap/refund evidence.
  const createSdkClient = (key: string) =>
    new GoogleGenAI({
      apiKey: key,
      vertexai: false,
      httpOptions: { baseUrl: 'https://generativelanguage.googleapis.com' },
    });

  return (loadedTransport ??= {
    async generate(request: GeminiRequest, key: string): Promise<GeminiResponse> {
      const client = createSdkClient(key);
      return await client.models.generateContent(request);
    },
    async stream(request: GeminiRequest, key: string): Promise<AsyncIterable<GeminiResponse>> {
      const client = createSdkClient(key);
      return await client.models.generateContentStream(request);
    },
    async generateImages(request: GeminiImageRequest, key: string): Promise<GeminiImageResponse> {
      const client = createSdkClient(key);
      return await client.models.generateImages(request);
    },
    async generateVideos(request: GeminiVideoRequest, key: string): Promise<GeminiVideoOperation> {
      const client = createSdkClient(key);
      const op = await client.models.generateVideos(request);
      return { name: op.name };
    },
    async pollVideo(
      operationName: string,
      key: string,
      signal?: AbortSignalLike,
    ): Promise<GeminiVideoPoll> {
      const client = createSdkClient(key);
      // getVideosOperation reads ONLY operation.name (verified in the SDK), so a fresh operation carrying
      // just the persisted name re-attaches across a process restart with no in-memory handle (ADR-0045 §3).
      const operation = new GenerateVideosOperation();
      operation.name = operationName;
      const op = await client.operations.getVideosOperation({
        operation,
        ...(isAbortSignal(signal) ? { config: { abortSignal: signal } } : {}),
      });
      if (op.done !== true) {
        return { done: false };
      }
      if (op.error !== undefined && op.error !== null) {
        const message = op.error['message'];
        return {
          done: true,
          error: { message: typeof message === 'string' ? message : undefined },
        };
      }
      const video = op.response?.generatedVideos?.[0]?.video;
      return {
        done: true,
        ...(video === undefined
          ? {}
          : {
              video: {
                videoBytes: video.videoBytes,
                uri: video.uri,
                mimeType: video.mimeType,
              },
            }),
        ...(op.response?.raiMediaFilteredCount === undefined
          ? {}
          : { raiFilteredCount: op.response.raiMediaFilteredCount }),
      };
    },
  });
  /* v8 ignore stop */
}

function requireLiveTransport(signal: AbortSignalLike | undefined, current?: () => boolean): void {
  let valid = current === undefined;
  if (!signal?.aborted && current !== undefined) {
    try {
      valid = current();
    } catch {
      /* Never expose a host diagnostic. */
    }
  }
  if (signal?.aborted)
    throw new LlmProviderError(
      makeLlmError({ provider: PROVIDER, kind: 'cancelled', message: 'request aborted' }),
    );
  if (!valid) {
    throw new LlmProviderError(
      makeLlmError({
        provider: PROVIDER,
        kind: 'auth',
        message: 'The Gemini connection changed. Review the provider before continuing.',
      }),
    );
  }
}

// --- Streaming fold --------------------------------------------------------------------------

/** Mutable fold state threaded across the streamed Gemini responses. */
interface GeminiStreamState {
  reasoningOpen: boolean;
  reasoningSignature: string | undefined;
  hasToolCalls: boolean;
  /** A terminal signal (candidate finishReason or prompt block) was seen — else the stream truncated. */
  sawTerminal: boolean;
  /** The prompt was blocked (content_filter), not a normal completion. */
  blocked: boolean;
  finishReason: string | undefined;
  readonly usage: NativeStreamUsage;
  applicability: UsageApplicability;
  readonly ids: GeminiToolCallIds;
}

/** Emit `reasoning_end` (with the accumulated signature) if reasoning is open, then reset the track. */
function closeReasoning(state: GeminiStreamState, out: StreamChunk[]): void {
  if (!state.reasoningOpen) {
    return;
  }
  out.push(
    state.reasoningSignature === undefined
      ? { type: 'reasoning_end', id: REASONING_ID }
      : { type: 'reasoning_end', id: REASONING_ID, signature: state.reasoningSignature },
  );
  state.reasoningOpen = false;
  state.reasoningSignature = undefined; // reset so a later reasoning segment starts with a fresh signature
}

/** Fold one Gemini content part into the chunks to emit, mutating the streamed fold state. */
function foldGeminiPart(part: GeminiPart, state: GeminiStreamState): StreamChunk[] {
  const out: StreamChunk[] = [];
  if (part.functionCall !== undefined) {
    const name = part.functionCall.name ?? '';
    if (name.length === 0) {
      // A functionCall with no name can't form a valid (nonEmptyString) tool_call chunk — skip it,
      // matching the OpenAI stream guard. (The non-streaming path is stricter: normalizeToolCall
      // throws on an empty name; in a stream we drop the malformed part and continue.)
      return out;
    }
    closeReasoning(state, out);
    const id = state.ids.synthesize(name);
    // Gemini delivers the whole args object in one event — emit start/delta/end together.
    const signed =
      part.thoughtSignature !== undefined && part.thoughtSignature.length > 0
        ? { signature: part.thoughtSignature }
        : {};
    out.push(
      { type: 'tool_call_start', id, name },
      { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(part.functionCall.args ?? {}) },
      // The token rides the TERMINATING chunk (ADR-0090), mirroring `reasoning_end` — it belongs to the
      // completed call. The turn core's accumulator carries it onto the assembled `tool_call` part.
      { type: 'tool_call_end', id, ...signed },
    );
    state.hasToolCalls = true;
    return out;
  }
  if (part.text === undefined || part.text.length === 0) {
    return out;
  }
  if (part.thought === true) {
    if (!state.reasoningOpen) {
      out.push({ type: 'reasoning_start', id: REASONING_ID });
      state.reasoningOpen = true;
    }
    if (part.thoughtSignature !== undefined && part.thoughtSignature.length > 0) {
      state.reasoningSignature = part.thoughtSignature;
    }
    out.push({ type: 'reasoning_delta', id: REASONING_ID, text: part.text });
    return out;
  }
  closeReasoning(state, out);
  out.push({ type: 'text_delta', text: part.text });
  return out;
}

function hasInlineMedia(candidates: GeminiResponse['candidates']): boolean {
  return (
    Array.isArray(candidates) &&
    candidates.some((candidate) => {
      const parts = candidate?.content?.parts;
      return Array.isArray(parts) && parts.some((part) => nativeFieldPresent(part, 'inlineData'));
    })
  );
}

/** A prompt block may arrive with the finish or later. Confirm that frame's counters exactly once. */
function confirmGeminiTerminal(
  state: GeminiStreamState,
  ownedUsage: NativeUsageObservation | undefined,
): void {
  if (state.sawTerminal) return;
  if (ownedUsage !== undefined) state.usage.observe(ownedUsage, true);
  state.sawTerminal = true;
}

function invalidCandidate(): never {
  throw new LlmProviderError(
    makeLlmError({
      provider: PROVIDER,
      kind: 'protocol',
      message: 'The provider sent an invalid candidate selection.',
    }),
  );
}

/** A sole Gemini candidate can omit the zero index. Empty frames can still carry usage or a block. */
function selectedCandidate(candidates: GeminiResponse['candidates']) {
  if (candidates === undefined) return undefined;
  if (!Array.isArray(candidates) || candidates.length > 1) invalidCandidate();
  if (candidates.length === 0) return undefined;
  const candidate = candidates[0];
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate))
    invalidCandidate();
  const index = candidate.index;
  if (index !== undefined && index !== 0) invalidCandidate();
  const finish = candidate.finishReason;
  if (finish !== undefined && (typeof finish !== 'string' || finish.trim().length === 0))
    invalidCandidate();
  return { candidate, finishReason: finish === 'FINISH_REASON_UNSPECIFIED' ? undefined : finish };
}

function observeGeminiMedia(
  state: GeminiStreamState,
  candidates: GeminiResponse['candidates'],
): void {
  if (hasInlineMedia(candidates)) {
    state.applicability = { ...state.applicability, unreportedMedia: true };
    state.usage.requireMedia(state.applicability);
  }
}

/** Fold one streamed Gemini response into chunks, updating the terminal/usage tracking on `state`. */
function foldGeminiResponse(response: GeminiResponse, state: GeminiStreamState): StreamChunk[] {
  const out: StreamChunk[] = [];
  // Own counters before any other native getter can resume transport code. Until terminal
  // metadata is captured, even a complete set of counters is only a nonfinal observation.
  const nativeUsage = response.usageMetadata;
  const ownedUsage =
    nativeUsage === undefined
      ? undefined
      : geminiUsageObservation(nativeUsage, state.applicability);
  if (ownedUsage !== undefined) state.usage.observe(ownedUsage, state.sawTerminal);
  const candidates = response.candidates;
  const alreadyFinished = state.sawTerminal;
  // A rejected footer can reveal a missing billing axis. On the first
  // terminal, own the finish before a content getter can fail instead.
  if (alreadyFinished) observeGeminiMedia(state, candidates);
  const selected = selectedCandidate(candidates);
  const candidate = selected?.candidate;
  const finishReason = selected?.finishReason;
  if (alreadyFinished) {
    if (finishReason !== undefined || isPromptBlocked(response.promptFeedback))
      throw new LlmProviderError(
        makeLlmError({
          provider: PROVIDER,
          kind: 'protocol',
          message:
            finishReason !== undefined
              ? 'The provider sent a candidate after the final response.'
              : 'The provider sent a prompt block after the final response.',
        }),
      );
    return out;
  }
  if (finishReason !== undefined) {
    confirmGeminiTerminal(state, ownedUsage);
    state.finishReason = finishReason;
  }
  if (isPromptBlocked(response.promptFeedback)) {
    confirmGeminiTerminal(state, ownedUsage);
    state.blocked = true;
  }
  observeGeminiMedia(state, candidates);
  for (const part of candidate?.content?.parts ?? []) {
    out.push(...foldGeminiPart(part, state));
  }
  return out;
}

async function* streamChunks(
  transport: GeminiTransport | undefined,
  signal: AbortSignalLike | undefined,
  evidence: ReturnType<typeof requestEvidenceFields>,
  request: GeminiRequest,
  key: string,
  applicability: UsageApplicability,
  {
    chatDispatched,
    assertAdmitting,
    hold,
  }: {
    readonly chatDispatched: (() => void) | undefined;
    readonly assertAdmitting: (() => void) | undefined;
    readonly hold: ReturnType<typeof chatDispatchHold>;
  },
): AsyncIterable<StreamChunk> {
  const state: GeminiStreamState = {
    reasoningOpen: false,
    reasoningSignature: undefined,
    hasToolCalls: false,
    sawTerminal: false,
    blocked: false,
    finishReason: undefined,
    usage: new NativeStreamUsage(PROVIDER),
    applicability,
    ids: new GeminiToolCallIds(),
  };
  let sdkStream: AsyncIterable<GeminiResponse>;
  try {
    const active = transport ?? (await loadTransport());
    // The chain owns cancellation and the deadline of each hold. No
    // asynchronous gap is allowed between the final check and SDK entry.
    for (let pending = hold?.(); pending; pending = hold?.()) await pending;
    requireLiveTransport(signal);
    assertAdmitting?.();
    // This SDK owns fetch. Entering it is the last point where zero starts are provable.
    chatDispatched?.();
    sdkStream = await active.stream(request, key);
  } catch (err) {
    yield { type: 'error', error: geminiErrorToLlmError(err) };
    return;
  }
  try {
    for await (const response of sdkStream) {
      yield* foldGeminiResponse(response, state);
    }
  } catch (err) {
    yield { type: 'error', error: { ...geminiErrorToLlmError(err), usage: state.usage.evidence } };
    return;
  }
  const tail: StreamChunk[] = [];
  closeReasoning(state, tail);
  yield* tail;
  // No finishReason and no block → truncated stream; surface a retryable transport error.
  if (!state.sawTerminal) {
    yield {
      type: 'error',
      error: {
        ...makeLlmError({
          provider: PROVIDER,
          kind: 'transport',
          message: 'stream ended before a finishReason (truncated response)',
        }),
        usage: state.usage.evidence,
      },
    };
    return;
  }
  const stopReason: StopReason = state.blocked
    ? 'content_filter'
    : mapStopReason(state.finishReason, state.hasToolCalls);
  yield {
    type: 'stop',
    stopReason,
    ...(stopReason === 'stop' && state.finishReason !== 'STOP' ? { unconfirmedStop: true } : {}),
    ...evidence,
    usage: state.usage.evidence,
  };
}

// --- Generative media (Imagen, sync) ---------------------------------------------------------

/**
 * Imagen sync image generation (1.AH A2) — mirrors the OpenAI image arm: ONE artifact per call, base64
 * in flight (the engine de-inlines it to a `media://` handle at the durable boundary — I3). `count > 1`
 * is rejected loud rather than billing N and dropping N-1 (a multi-image `MediaGenResult` is a deferred
 * seam amend). A safety-filtered candidate (`raiFilteredReason`, no `image`) maps to `content_filter`,
 * reusing the one failure vocabulary instead of a generic empty-bytes error. `numberOfImages` is pinned
 * to 1 AFTER any `providerOptions` spread so an author-supplied count can't smuggle past the guard.
 *
 * Taxonomy note: only the IN-BODY safety channel (`raiFilteredReason` on a 200) maps to `content_filter`.
 * An HTTP-level Imagen safety rejection (a moderation 4xx) routes through `geminiErrorToLlmError` →
 * `kindFromHttpStatus` and normalizes to `bad_request` — Gemini's `ApiError` carries no structured
 * content-policy code (unlike OpenAI's `isContentPolicyCode`), so a status-only block has no reliable
 * content-policy signal to key on; message-sniffing would be fragile. The OpenAI sibling can map both
 * paths; this is a documented, behaviorally-inert divergence (both kinds are fatal/non-retryable).
 */
function admittedGenerationMime(value: unknown, allowed: readonly string[]): string | undefined {
  if (value === undefined) return undefined;
  try {
    if (typeof value === 'string') {
      const canonical = canonicalMediaMimeType(value);
      if (allowed.includes(canonical)) return canonical;
    }
  } catch {
    /* Fixed format-only refusal below. */
  }
  throw new LlmProviderError(
    makeLlmError({
      provider: PROVIDER,
      kind: 'bad_request',
      message: 'Unsupported media output format',
    }),
  );
}

async function geminiGenerateImage(
  transport: GenerationTransport,
  req: MediaGenRequest,
  key: string,
  beforeDispatch: () => void,
): Promise<MediaGenResult> {
  if (req.count !== undefined && req.count > 1) {
    throw new LlmProviderError(
      makeLlmError({
        provider: PROVIDER,
        kind: 'bad_request',
        message: `Gemini image generateMedia delivers a single image; count ${String(req.count)} > 1 is not supported on the SYNC seam`,
      }),
    );
  }
  const nativeMime = req.providerOptions?.['outputMimeType'];
  const outputMimeType = admittedGenerationMime(
    req.mimeType === undefined ? nativeMime : req.mimeType,
    ['image/png', 'image/jpeg'],
  );
  const request: GeminiImageRequest = {
    model: req.model,
    prompt: req.prompt,
    // stripTransportKeys: a caller-supplied httpOptions.baseUrl would redirect egress + the API key to
    // an arbitrary host (SSRF) — strip it before the spread, exactly as the generate() path does.
    // numberOfImages pinned AFTER the spread (the single-artifact seam); abortSignal threaded so a run
    // cancel reaches the in-flight Imagen call (parity with the generate() path).
    config: {
      ...stripTransportKeys(req.providerOptions ?? {}),
      numberOfImages: 1,
      ...(outputMimeType === undefined ? {} : { outputMimeType }),
      ...(isAbortSignal(req.signal) ? { abortSignal: req.signal } : {}),
    },
  };
  beforeDispatch();
  let response: GeminiImageResponse;
  try {
    response = await transport.generateImages(request, key);
  } catch (err) {
    throw new LlmProviderError({ ...geminiErrorToLlmError(err) });
  }
  const first = response.generatedImages?.[0];
  const b64 = first?.image?.imageBytes;
  if (typeof b64 !== 'string' || b64.trim().length === 0) {
    // A dropped candidate carries the RAI reason but no bytes — surface it as content_filter, not the
    // generic no-data path below (which is a genuine provider-contract violation).
    if (first?.raiFilteredReason !== undefined && first.raiFilteredReason.length > 0) {
      throw new LlmProviderError(
        makeLlmError({
          provider: PROVIDER,
          kind: 'content_filter',
          message: `Gemini image generation was filtered: ${first.raiFilteredReason}`,
        }),
      );
    }
    throw missingMediaResult(PROVIDER);
  }
  // The vendor reports the ACTUAL bytes' MIME; bareMimeType strips `;`-parameters + validates (the
  // production de-inline path runs no MIME regex), defaulting to png (Imagen's default) on an absent/illegal
  // value. (`first?.` only narrows the type — the non-empty-b64 guard above already proves `first` exists.)
  const mimeType = bareMimeType(first?.image?.mimeType) || 'image/png';
  return {
    media: { type: 'media', mimeType, source: { kind: 'base64', data: b64 } },
    raw: response,
  };
}

// --- Generative media: Veo video (ASYNC LRO, 1.AH A4, ADR-0045) ------------------------------

/**
 * Veo async video generation (1.AH A4) — `generateVideos` mints an operation; the adapter ALWAYS returns
 * an opaque `{ jobId }` (encoding the operation name) the engine polls, never `{ media }` (even if Veo
 * somehow completed instantly — completion is the poll loop's job, ADR-0045 §3). `numberOfVideos` is
 * pinned to 1 AFTER the stripTransportKeys spread (single-artifact seam + SSRF guard, the A2 lesson);
 * `durationSeconds` rides the typed config. `raw` carries only the non-byte operation name.
 */
async function geminiGenerateVideo(
  transport: GenerationTransport,
  req: MediaGenRequest,
  key: string,
  beforeDispatch: () => void,
): Promise<MediaGenResult> {
  admittedGenerationMime(req.mimeType, ['video/mp4']);
  // The installed Veo config has no output MIME selector; an explicit escape hatch cannot be ignored.
  if (req.providerOptions?.['outputMimeType'] !== undefined)
    admittedGenerationMime(req.providerOptions['outputMimeType'], []);
  const request: GeminiVideoRequest = {
    model: req.model,
    prompt: req.prompt,
    config: {
      ...stripTransportKeys(req.providerOptions ?? {}),
      numberOfVideos: 1,
      ...(req.durationSeconds === undefined ? {} : { durationSeconds: req.durationSeconds }),
      ...(isAbortSignal(req.signal) ? { abortSignal: req.signal } : {}),
    },
  };
  beforeDispatch();
  let op: GeminiVideoOperation;
  try {
    op = await transport.generateVideos(request, key);
  } catch (err) {
    throw new LlmProviderError(geminiErrorToLlmError(err));
  }
  if (typeof op?.name !== 'string' || op.name.trim().length === 0) {
    throw missingMediaResult(PROVIDER);
  }
  return { jobId: encodeMediaJobId(op.name), raw: { name: op.name } };
}

/**
 * Poll one Veo job by its opaque jobId (ADR-0045 §3). Decode → `pollVideo`; on completion deliver the
 * video as base64 (if Veo returned inline `videoBytes`) or as a re-hostable `url` source the engine
 * de-inlines via the single SSRF-validated `fetchMediaBytes` (ADR-0045 §7 — never a second fetch site). A
 * safety block (`raiFilteredCount > 0`, no video) maps to `content_filter`; an operation error to the
 * fatal `unknown`. A malformed jobId returns a FATAL `failed` (not a throw — a throw is engine-classified
 * retryable and would loop on a structurally-dead token).
 */
async function geminiPollVideo(
  transport: GenerationTransport,
  jobId: string,
  key: string,
  signal: AbortSignalLike | undefined,
): Promise<MediaJobStatus> {
  const operationName = decodeMediaJobId(jobId);
  if (operationName === undefined) {
    return {
      state: 'failed',
      error: makeLlmError({
        provider: PROVIDER,
        kind: 'bad_request',
        message: 'unrecognized Veo media job token',
      }),
    };
  }
  let poll: GeminiVideoPoll;
  try {
    poll = await transport.pollVideo(operationName, key, signal);
  } catch (err) {
    throw new LlmProviderError(geminiErrorToLlmError(err));
  }
  if (!poll.done) {
    return { state: 'pending' };
  }
  if (poll.error) {
    // Truthy guard (not `!== undefined`): defends against a null error from a deviating transport before
    // the `poll.error.message` read below.
    return {
      state: 'failed',
      error: makeLlmError({
        provider: PROVIDER,
        kind: 'unknown',
        message: poll.error.message ?? 'Veo video job failed',
      }),
    };
  }
  const video = poll.video;
  // bareMimeType strips `;`-parameters + validates the vendor MIME, defaulting to video/mp4 — same shared
  // helper as the inline + Imagen arms.
  const mimeType = bareMimeType(video?.mimeType) || 'video/mp4';
  if (video?.videoBytes !== undefined && video.videoBytes.length > 0) {
    return {
      state: 'done',
      media: { type: 'media', mimeType, source: { kind: 'base64', data: video.videoBytes } },
    };
  }
  if (video?.uri !== undefined && video.uri.length > 0) {
    return {
      state: 'done',
      media: { type: 'media', mimeType, source: { kind: 'url', url: video.uri } },
    };
  }
  if ((poll.raiFilteredCount ?? 0) > 0) {
    return {
      state: 'failed',
      error: makeLlmError({
        provider: PROVIDER,
        kind: 'content_filter',
        message: `Veo filtered ${String(poll.raiFilteredCount)} video(s) by safety policy`,
      }),
    };
  }
  return {
    state: 'failed',
    error: makeLlmError({
      provider: PROVIDER,
      kind: 'bad_request',
      message: 'Veo completed with no video output',
    }),
  };
}

// --- The adapter -----------------------------------------------------------------------------

/** Dependencies the conformance replayer / tests inject (the network transport). */
export interface GeminiAdapterDeps {
  /** Override the network transport (the replayer injects a recorded-response transport). */
  readonly transport?: GeminiTransport;
}

/** Build a Gemini `LlmProvider`. Exposed as `geminiAdapter`; the factory enables DI for 1.F. */
export function createGeminiAdapter(deps: GeminiAdapterDeps = {}): LlmProvider {
  const transport = deps.transport;
  const provider = trackNativeInvocation({
    id: PROVIDER,
    supports: GEMINI_SUPPORTS,
    async generate(
      req: LlmRequest,
      key: string,
      options?: LlmInvocationOptions,
    ): Promise<LlmResult> {
      const owned = prepareOwnedRequest(req, PROVIDER, 'official');
      req = owned.request;
      assertSupported(PROVIDER, GEMINI_SUPPORTS, req); // fail fast on an unsupported feature
      assertMediaCapabilities(PROVIDER, GEMINI_SUPPORTS, req); // per-modality input/output gate (ADR-0031, 1.AE)
      let usage: UsageEvidence | undefined;
      try {
        const lowered = lowerGeminiRequest(mutableOwnedRequest(req), owned.plan);
        const evidence = requestEvidenceFields(
          req,
          Object.hasOwn(lowered.config, 'maxOutputTokens')
            ? lowered.config['maxOutputTokens']
            : undefined,
          Object.hasOwn(lowered.config, 'thinkingConfig'),
        );
        const applicable = billingApplicability(req, lowered);
        const hold = chatDispatchHold(options);
        const active = transport ?? (await loadTransport());
        for (let pending = hold?.(); pending; pending = hold?.()) await pending;
        requireLiveTransport(req.signal);
        options?.nativeInvocationStarted?.();
        chatDispatchObserver(options)?.();
        const response = await active.generate(lowered, key);
        usage = mapUsage(response.usageMetadata, applicable);
        if (hasInlineMedia(response.candidates)) {
          usage = requireMediaUsage(usage, { ...applicable, unreportedMedia: true });
        }
        const ids = new GeminiToolCallIds();
        const content = mapContent(response, ids);
        const hasToolCalls = content.some((part) => part.type === 'tool_call');
        const candidate = response.candidates?.[0];
        const parts = candidate?.content?.parts;
        // A blocked prompt yields no candidate but a promptFeedback.blockReason — normalize it to
        // content_filter, not a clean stop that masks the block as an empty success.
        const blocked = candidate === undefined && isPromptBlocked(response.promptFeedback);
        const unexpectedEnd =
          req.exactOneShot === true &&
          (response.candidates?.length !== 1 ||
            candidate?.finishReason !== 'STOP' ||
            parts?.filter((part) => part.thought !== true).length !== 1 ||
            parts?.every(
              (part) =>
                typeof part.text === 'string' &&
                (part.thought === undefined || typeof part.thought === 'boolean') &&
                Object.keys(part).every(
                  (name) => name === 'text' || name === 'thought' || name === 'thoughtSignature',
                ),
            ) !== true);
        return {
          content,
          stopReason: blocked
            ? 'content_filter'
            : unexpectedEnd
              ? 'error'
              : mapStopReason(candidate?.finishReason, hasToolCalls),
          ...(!blocked &&
          !unexpectedEnd &&
          mapStopReason(candidate?.finishReason, hasToolCalls) === 'stop' &&
          candidate?.finishReason !== 'STOP'
            ? { unconfirmedStop: true }
            : {}),
          usage,
          ...evidence,
          raw: response,
        };
      } catch (err) {
        throw new LlmProviderError({
          ...geminiErrorToLlmError(err),
          ...(usage === undefined ? {} : { usage }),
        });
      }
    },
    stream(
      req: LlmRequest,
      key: string,
      options?: LlmInvocationOptions,
    ): AsyncIterable<StreamChunk> {
      let owned: ReturnType<typeof prepareOwnedRequest>;
      try {
        owned = prepareOwnedRequest(req, PROVIDER, 'official');
      } catch (error) {
        return (async function* (): AsyncIterable<StreamChunk> {
          await Promise.resolve();
          yield {
            type: 'error',
            error: makeLlmError({
              provider: PROVIDER,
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
      assertSupported(PROVIDER, GEMINI_SUPPORTS, req); // fail fast on an unsupported feature
      assertStreamable(PROVIDER, GEMINI_SUPPORTS);
      assertMediaCapabilities(PROVIDER, GEMINI_SUPPORTS, req); // per-modality input/output gate (ADR-0031, 1.AE)
      assertNoStreamingMediaOutput(PROVIDER, req); // media-out is generate()-only; streaming triad deferred (ADR-0046 §4)
      const lowered = lowerGeminiRequest(mutableOwnedRequest(req), owned.plan);
      return streamChunks(
        transport,
        req.signal,
        requestEvidenceFields(
          req,
          Object.hasOwn(lowered.config, 'maxOutputTokens')
            ? lowered.config['maxOutputTokens']
            : undefined,
          Object.hasOwn(lowered.config, 'thinkingConfig'),
        ),
        lowered,
        key,
        billingApplicability(req, lowered),
        {
          chatDispatched: chatDispatchObserver(options),
          assertAdmitting: options?.nativeInvocationStarted?.bind(options),
          hold: chatDispatchHold(options),
        },
      );
    },
    /**
     * Live model discovery (ADR-0213) over the bounded GET or injected transport.
     * Each vendor-type-free `GeminiModelInfo` is mapped + filtered to a chat-capable
     * `ModelListing` (`supportedActions` must include `generateContent`, `models/` prefix stripped); a
     * per-row parse failure drops only that row. Bounded + abortable + secret-free via `boundedListModels`.
     */
    async listModels(
      key: string,
      signal?: AbortSignalLike,
      options?: LlmInvocationOptions,
    ): Promise<ModelListing[]> {
      return boundedListModels({
        provider: PROVIDER,
        key,
        signal,
        options,
        current: () => this?.credentialCurrent?.(key) !== false,
        classify: geminiErrorToLlmError,
        collect: async (innerSignal, work) => {
          const beforePage = () =>
            requireLiveTransport(innerSignal, () => this?.credentialCurrent?.(key) !== false);
          if (transport !== undefined) beforePage();
          const rows =
            transport === undefined
              ? await listGeminiModels(key, innerSignal, beforePage)
              : await transport.listModels(key, innerSignal, work, beforePage);
          if (!Array.isArray(rows) || rows.length > 5000)
            throw new Error('Invalid model inventory.');
          const listings: ModelListing[] = [];
          const seen = new Set<string>();
          let rawCount = 0;
          let droppedForShape = 0;
          for (const row of rows) {
            rawCount += 1;
            if (!isRecord(row)) {
              droppedForShape += 1; // a non-object row — drop it, never dereference
              continue;
            }
            // A row filtered out for NOT being chat-capable is a legitimate CONTENT drop (never counted
            // toward the §8 shape tally); only a chat-capable-but-id-less row is a shape drop.
            const actions = row['supportedActions'];
            if (!Array.isArray(actions) || !actions.includes('generateContent')) {
              continue;
            }
            const listing = mapGeminiModel(row);
            if (listing === undefined) {
              droppedForShape += 1; // chat-capable but no usable id ⇒ shape-invalid
              continue;
            }
            if (!seen.has(listing.id)) {
              seen.add(listing.id);
              listings.push(listing);
            }
          }
          // ADR-0064 §8: a systemic id-removal (rows present, none usable, some shape-broken) THROWS so the
          // host's per-provider isolation shows "last-known" rather than an empty picker.
          assertListModelsShape(PROVIDER, { rawCount, kept: listings.length, droppedForShape });
          return listings;
        },
      });
    },
    async generateMedia(
      req: MediaGenRequest,
      key: string,
      options?: LlmInvocationOptions,
    ): Promise<MediaGenResult> {
      // Separate-endpoint generation, dispatched by modality (ADR-0045 §1): image → Imagen (generateImages,
      // SYNC); video → Veo (generateVideos, ASYNC LRO — returns an opaque jobId the engine polls via
      // pollMediaJob below). Audio is not a Gemini generative surface — fail loud, never a silent drop.
      if (req.modality === 'image' || req.modality === 'video') {
        const owned = {
          ...req,
          ...(req.providerOptions && { providerOptions: { ...req.providerOptions } }),
        };
        const active = transport ?? (await loadTransport());
        const beforeDispatch = (): void => {
          requireLiveTransport(owned.signal, () => this?.credentialCurrent?.(key) !== false);
          // A host recheck can itself cancel the operation.
          requireLiveTransport(owned.signal);
          options?.nativeInvocationStarted?.();
        };
        return owned.modality === 'image'
          ? geminiGenerateImage(active, owned, key, beforeDispatch)
          : geminiGenerateVideo(active, owned, key, beforeDispatch);
      }
      throw new UnsupportedCapabilityError(
        PROVIDER,
        'media',
        `Gemini generateMedia has no surface for '${req.modality}' (image is Imagen; video is Veo; audio is unsupported)`,
      );
    },
    /**
     * Poll one async media job (Veo video LRO, 1.AH A4, [ADR-0045](../../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)).
     * The engine re-delivers the persisted opaque jobId on resume (re-attach, §3); the adapter recovers the
     * Veo operation name by DECODING the token (stateless bijection — no instance Map — so a cold-process
     * restart resolves it). `signal` aborts the in-flight poll so a run cancel reaches the open request.
     */
    async pollMediaJob(
      jobId: string,
      key: string,
      signal?: AbortSignalLike,
    ): Promise<MediaJobStatus> {
      const active = transport ?? (await loadTransport());
      requireLiveTransport(signal, () => this?.credentialCurrent?.(key) !== false);
      return geminiPollVideo(active, jobId, key, signal);
    },
    // ADR-0062 context-compaction seam — the shared defaults (Gemini's countTokens endpoint could specialize
    // estimateTokens later; current requests drive live context estimates, usage drives realized billing).
    ...CONTEXT_SEAM_DEFAULTS,
  });
  return trackNativeMediaInvocation(provider);
}

/** The production Gemini adapter. */
export const geminiAdapter: LlmProvider = createGeminiAdapter();
