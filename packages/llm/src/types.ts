import type { ProviderProtocol } from '@relavium/shared/provider-definition';
import type { JSONSchema7 } from 'json-schema';
import { z } from 'zod';

import {
  containsInlineMediaBytes,
  ContentPartSchema,
  DurableMediaPartSchema,
  BuiltInProviderSchema,
  ProviderSchema,
  MEDIA_BILLED_MODALITIES,
  MEDIA_SURFACES,
  REASONING_EFFORTS,
  MEDIA_HANDLE_PATTERN,
  MEDIA_MESSAGE_CAPS,
  MediaMimeTypeSchema,
  MediaPartSchema,
  OUTPUT_MODALITIES,
  refineInFlightMediaPart,
  StopReasonSchema,
  UsageEvidenceSchema,
} from '@relavium/shared';
import type { AbortSignalLike, BuiltInLlmProviderId, LlmProviderId } from '@relavium/shared';
import { isPreparedOutputCapPlan, type PreparedOutputCapPlan } from './output-cap.js';
import { LlmRequestEvidenceSchema } from './request-evidence.js';
import { PromptCacheHintSchema } from './request-cache.js';

/**
 * The **`LLMProvider` seam** — the provider-agnostic boundary every multi-LLM call in Relavium
 * crosses ([llm-provider-seam.md](../../../docs/reference/shared-core/llm-provider-seam.md),
 * [ADR-0011](../../../docs/decisions/0011-internal-llm-abstraction.md)). Every type here is a
 * Relavium/Zod type. **No vendor SDK type ever crosses this seam** — the import-zone fence allows
 * provider SDKs only under `src/adapters/*`. The seam's _shape_ is immovable; the adapters behind
 * it are reversible, and the _set_ of provider ids is meant to grow (an additive amendment).
 *
 * The data types are Zod schemas (with inferred TS types) so adapter output can be validated; the
 * one exception is `LlmProvider` itself, a behavioural interface (it carries methods). `StopReason`
 * and `ContentPart` are owned by `@relavium/shared` and re-exported here (the dependency direction
 * is `shared → llm`, so they cannot live here and also be used by the shared session schemas).
 */

/** Non-empty string — `@relavium/shared` keeps its Zod primitives internal, so the seam owns one. */
const nonEmptyString = z.string().min(1);

export const BuiltInProviderIdSchema = BuiltInProviderSchema;
export type BuiltInProviderId = BuiltInLlmProviderId;

/** The seam accepts validated identities. Only the host installs a route for one. */
export const ProviderIdSchema = ProviderSchema;
export type ProviderId = LlmProviderId;

/**
 * One canonical tool definition; the `ToolNormalizer` (1.E) reshapes `parameters` to each
 * provider's wire form. `parameters` is a JSON-Schema object — the deep subset validation/reshape
 * is the normalizer's job, so it is accepted here as any object.
 */
export const ToolDefSchema = z.object({
  name: nonEmptyString,
  description: z.string().optional(),
  parameters: z.custom<JSONSchema7>(
    (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
    { message: 'parameters must be a JSON-Schema object' },
  ),
});
export type ToolDef = z.infer<typeof ToolDefSchema>;

/** A normalized message: a role plus normalized content parts (never a raw string). */
export const LlmRoleSchema = z.enum(['user', 'assistant', 'tool']);
export type LlmRole = z.infer<typeof LlmRoleSchema>;

export const LlmMessageSchema = z
  .object({
    role: LlmRoleSchema,
    content: z.array(ContentPartSchema),
  })
  // The seam ingestion boundary for media (ADR-0031): the per-part ceiling / url landing gate /
  // modality rules, the per-message count + aggregate-decoded-bytes anti-amplification caps, and
  // the no-raw-bytes-in-`tool_result.result` rule are all enforced HERE — request-side — so there
  // is no cap-less window between the shape landing (1.AD) and capability-gating (1.AF). Result
  // content is deliberately not ceiling-bounded (a generated image legitimately exceeds it
  // in flight; the engine de-inlines it before anything durable).
  .superRefine((message, ctx) => {
    let mediaPartCount = 0;
    let inlineMediaBytes = 0;
    message.content.forEach((part, index) => {
      if (part.type === 'media') {
        mediaPartCount += 1;
        inlineMediaBytes += refineInFlightMediaPart(part, ctx, ['content', index]);
        return;
      }
      if (part.type === 'tool_result' && containsInlineMediaBytes(part.result)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'raw media bytes are forbidden inside tool_result.result — attach handle-only parts via tool_result.media instead (ADR-0031)',
          path: ['content', index, 'result'],
        });
      }
    });
    if (mediaPartCount > MEDIA_MESSAGE_CAPS.maxPartsPerMessage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `a message may carry at most ${MEDIA_MESSAGE_CAPS.maxPartsPerMessage} media parts (got ${mediaPartCount})`,
        path: ['content'],
      });
    }
    if (inlineMediaBytes > MEDIA_MESSAGE_CAPS.maxInlineBytesPerMessage) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `a message may carry at most ${MEDIA_MESSAGE_CAPS.maxInlineBytesPerMessage} decoded inline media bytes in total (got ${inlineMediaBytes})`,
        path: ['content'],
      });
    }
  });
export type LlmMessage = z.infer<typeof LlmMessageSchema>;

/** How the model may use tools this turn. */
export const ToolChoiceSchema = z.union([
  z.enum(['auto', 'none', 'required']),
  z.object({ name: nonEmptyString }),
]);
export type ToolChoice = z.infer<typeof ToolChoiceSchema>;

/**
 * How the model should shape its output (ADR-0030). `json` carries one canonical JSON-Schema; each
 * adapter lowers it to the provider's **native** structured-output mode (OpenAI `response_format`,
 * Gemini `responseJsonSchema`, Anthropic `output_config`/forced tool) — native-vs-forced is the
 * adapter's concern. This is the seam mechanism that realizes a node's `output_schema`.
 */
export const ResponseFormatSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text') }),
  z.object({
    type: z.literal('json'),
    schema: z.custom<JSONSchema7>(
      (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
      { message: 'responseFormat.schema must be a JSON-Schema object' },
    ),
    name: nonEmptyString.optional(), // schema name some providers require (OpenAI); adapters default it
    strict: z.boolean().optional(), // strict/exact-schema adherence where the provider supports it
  }),
]);
export type ResponseFormat = z.infer<typeof ResponseFormatSchema>;

// Shared owns usage so evidence can also cross event/DB boundaries without a dependency cycle.
export {
  UsageSchema,
  MediaUnitsEntrySchema,
  UsageEvidenceSchema,
  CompleteUsageEvidenceSchema,
  PartialUsageEvidenceSchema,
  MissingUsageEvidenceSchema,
  KnownUsageQuantitiesSchema,
  UsageEvidenceReasonSchema,
  ownUsageEvidence,
  InvalidUsageEvidenceError,
} from '@relavium/shared';
export type {
  Usage,
  MediaUnitsEntry,
  UsageEvidence,
  KnownUsageQuantities,
  UsageEvidenceReason,
} from '@relavium/shared';

/**
 * One **modality-set** a model can emit in a single turn (ADR-0031 decision #3) — an element of
 * `media.outputCombinations`. Output capability is a per-model COMBINATION constraint, not a
 * product of independent booleans: Gemini's `responseModalities` is a closed set per model
 * (image-gen accepts `['text','image']` and rejects audio; native-audio TTS accepts `['audio']`
 * alone), so independent booleans would advertise wire-invalid combinations.
 */
export const ModalitySetSchema = z.array(z.enum(OUTPUT_MODALITIES));
export type ModalitySet = z.infer<typeof ModalitySetSchema>;

/**
 * The per-modality media capability matrix (ADR-0031 decision #3). Input composability is
 * unconstrained (a turn may carry image + audio + text together), so input stays per-modality
 * booleans; `document` gates `application/pdf` DISTINCTLY from `image` (A2). Output is the closed
 * set of emittable modality-sets; `[]` = no media output (Anthropic, DeepSeek).
 * `requiredCapabilities()` gains the input check + the `outputCombinations` MEMBERSHIP check at
 * 1.AF — until then the matrix is shape, honestly all-false/empty (the real values land with the
 * input wiring, 1.AE).
 */
export const MediaCapabilitiesSchema = z.object({
  input: z.object({
    image: z.boolean(),
    audio: z.boolean(),
    video: z.boolean(),
    document: z.boolean(), // application/pdf (A2) — distinct token/cost profile from image
  }),
  outputCombinations: z.array(ModalitySetSchema),
  // The model's media-output SURFACE (1.AG/ADR-0045 §1): `'chat'` routes an agent node to the normal
  // turn with `output_modalities`; `'generative'` routes it to the separate-endpoint `generateMedia()`
  // (sync or async LRO). The seam projection of `model_catalog.media_surface`. **Absent ⇒ `'chat'`** (the
  // column's NOT NULL default + the read-site `?? 'chat'`); optional so a CapabilityFlags literal that
  // predates routing stays valid. `surface` is a per-MODEL catalog property, not an adapter capability — the
  // OpenAI adapter implements sync `generateMedia` (gpt-image-1 image, 1.AG Section C), yet its capability
  // surface here is still `'chat'`; which models route generative is catalog state, not an adapter flag.
  surface: z.enum(MEDIA_SURFACES).optional(),
});
export type MediaCapabilities = z.infer<typeof MediaCapabilitiesSchema>;

/** What a provider supports; features off the common path are reached via `providerOptions`. */
export const CapabilityFlagsSchema = z
  .object({
    tools: z.boolean(),
    streaming: z.boolean(),
    parallelToolCalls: z.boolean(),
    // TEMPORARY derived alias of `media.input.image` (ADR-0031) — kept for live consumers
    // (`db.supports_vision`, adapter `supports.vision`); scheduled for removal once they migrate.
    // The refine below pins the alias so the two cannot drift.
    vision: z.boolean(),
    promptCache: z.boolean(),
    reasoning: z.boolean(),
    media: MediaCapabilitiesSchema,
  })
  .refine((flags) => flags.vision === flags.media.input.image, {
    message: 'vision is a derived alias of media.input.image — the two must not drift (ADR-0031)',
    path: ['vision'],
  });
export type CapabilityFlags = z.infer<typeof CapabilityFlagsSchema>;

/**
 * The classified discriminant the `FallbackChain` narrows on (never `error.message`). The first
 * four kinds are `retryable: true`; the rest are fatal. The per-provider native→kind mapping lives
 * inside each adapter (error-handling.md).
 */
export const LlmErrorKindSchema = z.enum([
  'rate_limit',
  'overloaded',
  'timeout',
  'transport',
  // The provider broke the STREAM GRAMMAR — a chunk after the terminal, or a second terminal
  // ([ADR-0082](../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md)
  // §1-§2). Deliberately NOT in `RETRYABLE_KINDS`: an implementation that cannot keep the grammar will not
  // keep it on the second call, so a node re-dispatch burns the budget and names the wrong cause. The chain
  // still ADVANCES to the next entry on a pre-content violation — a different provider may be well-behaved —
  // which is why failover is no longer derived from `retryable` alone.
  'protocol',
  'auth',
  'bad_request',
  'context_overflow',
  'content_filter',
  'cancelled',
  'unknown',
]);
export type LlmErrorKind = z.infer<typeof LlmErrorKindSchema>;

/** The one error shape that crosses the seam — no vendor SDK error escapes an adapter. */
export const LlmErrorSchema = z.object({
  kind: LlmErrorKindSchema,
  retryable: z.boolean(),
  code: nonEmptyString.optional(), // normalized provider/transport code, e.g. 'rate_limit'
  status: z.number().int().optional(), // upstream HTTP status, when there was one
  /**
   * How long the PROVIDER asked us to wait, in milliseconds, normalized from its `Retry-After` /
   * `retry-after-ms` header (#279). Present only when the provider actually said so — never guessed.
   *
   * A plain `number`, so no vendor header type crosses the seam. `FallbackChain` prefers it over its own
   * computed backoff, which is the whole point: on a 429 the provider knows when its window reopens and we
   * were previously ignoring that and retrying on our own schedule.
   */
  retryAfterMs: z.number().int().nonnegative().optional(),
  provider: ProviderIdSchema,
  message: z.string(), // human-readable, already redacted of any secret material
  // INTERNAL diagnostic only — may hold a raw vendor error and is NOT scrubbed by `makeLlmError`
  // (unlike `message`/`code`). Never log, serialize, or put it in a run event: any sink must strip
  // `cause` first (the run-event error shape `{ code, message, retryable }` already excludes it).
  cause: z.unknown().optional(), // original error for debugging — never re-thrown across the seam
  /**
   * The attempt had already yielded a non-terminal chunk, or a rejected generation carried actual usage
   * ([ADR-0082](../../../docs/decisions/0082-the-stream-grammar-is-a-seam-obligation-and-every-attempt-has-a-deadline.md)
   * §4). Set by `FallbackChain` when it SURFACES a failure past that point; absent otherwise.
   *
   * **Why this is a separate field and not `retryable: false`.** `makeLlmError` derives `retryable` from
   * `kind` so a miswired adapter cannot produce an inconsistent pair, and that invariant is worth keeping: a
   * reader seeing `kind: 'timeout', retryable: false` would have no way to tell a deliberate suppression
   * from a bug, and the reason would be nowhere in the value. Commitment is a fact about the ATTEMPT, not
   * about the error class, so it is carried as one.
   *
   * The chain already refuses to fail over past content. This is what carries the same fact to the
   * node-retry budget ABOVE the chain, which otherwise re-dispatches — a second answer and a second charge
   * for a call the user already saw output from.
   */
  contentCommitted: z.literal(true).optional(),
  /** Actual canonical usage supplied with a failed response (e.g. a native context-window stop).
   * Never inferred from a reservation; consumers account it even when the diagnostic changes. */
  usage: UsageEvidenceSchema.optional(),
});
export type LlmError = z.infer<typeof LlmErrorSchema>;

/**
 * Host-injected cancellation; the raw key/transport is host-aware (ADR-0018), the type is not.
 * Validated structurally so a non-signal value is rejected at the seam, not later when it is
 * observed. Shared by `LlmRequest` and the reserved `MediaGenRequest` (ADR-0031).
 */
const abortSignalLikeSchema = z.custom<AbortSignalLike>(
  (v: unknown) =>
    typeof v === 'object' &&
    v !== null &&
    'aborted' in v &&
    typeof v.aborted === 'boolean' &&
    'addEventListener' in v &&
    typeof v.addEventListener === 'function' &&
    'removeEventListener' in v &&
    typeof v.removeEventListener === 'function',
  {
    message:
      'signal must be an AbortSignalLike (aborted: boolean; add/removeEventListener: function)',
  },
);

/** The normalized, provider-agnostic request. `system` is always one top-level field. */
export const LlmRequestSchema = z.object({
  model: nonEmptyString, // canonical model id, mapped per adapter
  system: z.string().optional(),
  messages: z.array(LlmMessageSchema),
  tools: z.array(ToolDefSchema).optional(),
  toolChoice: ToolChoiceSchema.optional(),
  responseFormat: ResponseFormatSchema.optional(), // structured-output request (ADR-0030)
  // Request non-text output on the INLINE path (chat-surface models), default ['text'] —
  // the symmetric mechanism to responseFormat (ADR-0031 decision #5). Validated for MEMBERSHIP in
  // `media.outputCombinations` by requiredCapabilities() at 1.AF. The one exception: OpenAI
  // image-out routes through the Responses `image_generation` BUILT-IN TOOL (the providerExecuted
  // arm), never through this field; separate-endpoint generators use generateMedia() instead.
  outputModalities: z.array(z.enum(OUTPUT_MODALITIES)).optional(),
  temperature: z.number().optional(),
  maxTokens: z.number().int().positive().optional(), // required downstream for Anthropic — adapters default it
  // Normalized, provider-agnostic reasoning-effort TIER (ADR-0066). Each adapter maps it to the provider's native
  // tier control (OpenAI reasoning_effort, Anthropic output_config effort, Gemini thinking-level, DeepSeek-v4
  // thinking on/off). Absent ⇒ provider default. On a COLLISION with a providerOptions key the adapter's mapping
  // wins (canonical last in `{...providerOptions, ...body}`). A non-reasoning model never receives it (host-gated).
  reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
  /** Auxiliary calls require one native request with their authored controls and an explicit normal completion. */
  exactOneShot: z.literal(true).optional(),
  stopSequences: z.array(z.string()).optional(),
  signal: abortSignalLikeSchema.optional(),
  providerOptions: z.record(z.string(), z.unknown()).optional(), // typed escape hatch
  cache: PromptCacheHintSchema.optional(),
  // Ephemeral, Relavium-owned measured candidate plans, never forwarded as vendor options.
  preparedOutputCaps: z.array(z.custom<PreparedOutputCapPlan>(isPreparedOutputCapPlan)).optional(),
});
export type LlmRequest = z.infer<typeof LlmRequestSchema>;

/**
 * The normalized non-streaming result. A media-only turn reports `stopReason: 'stop'` — the
 * presence of a `media` part in `content` is the signal, deliberately NOT a new StopReason
 * (ADR-0031 decision #8: closed enum, breaking to extend, and consumers must inspect `content`
 * anyway). Result content may carry over-ceiling in-flight media (a generated image) — the engine
 * de-inlines it at the seam return, before anything durable.
 */
export const LlmResultSchema = z
  .object({
    content: z.array(ContentPartSchema), // text + any tool_call/media parts
    stopReason: StopReasonSchema,
    // ADR-0301. The compatibility stop is not a confirmed normal terminal.
    unconfirmedStop: z.literal(true).optional(),
    requestEvidence: LlmRequestEvidenceSchema.optional(),
    usage: UsageEvidenceSchema,
    // INTERNAL diagnostic only — the raw provider response, for debugging / the escape hatch.
    // Never log, serialize, checkpoint, or put it in a run event: any sink must strip `raw` first
    // (the same rule as LlmError.cause). From 1.AE/1.AG on it is the highest-volume media-bytes
    // carrier (vendor b64_json / inlineData), and VENDOR shapes inside it are invisible to the
    // canonical-shape backstop scans — stripping at the sink is the only guarantee.
    raw: z.unknown().optional(),
  })
  // Raw media bytes are forbidden inside the opaque tool_result.result on the way OUT too — a
  // provider-executed image-gen result must be normalized into a typed media part, never smuggled
  // through z.unknown() where the de-inline pass and the refines cannot reach it (ADR-0031 #7).
  .superRefine((result, ctx) => {
    result.content.forEach((part, index) => {
      if (part.type === 'tool_result' && containsInlineMediaBytes(part.result)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            'raw media bytes are forbidden inside tool_result.result — normalize them into a typed media part (ADR-0031)',
          path: ['content', index, 'result'],
        });
      }
    });
  });
export type LlmResult = z.infer<typeof LlmResultSchema>;

/**
 * The single discriminated chunk union every provider's stream is folded into. A union-level
 * superRefine backs the `tool_result` arm's no-raw-bytes rule, so the member list is read via
 * `.options` (the same pattern as `RunEventSchema`).
 */
export const StreamChunkSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('text_delta'), text: z.string() }),
    z.object({ type: z.literal('tool_call_start'), id: nonEmptyString, name: nonEmptyString }),
    z.object({ type: z.literal('tool_call_delta'), id: nonEmptyString, argsJsonDelta: z.string() }),
    z.object({
      type: z.literal('tool_call_end'),
      id: nonEmptyString,
      // The ephemeral provider continuation token for the COMPLETED call (ADR-0090) — the streamed twin of
      // `ContentPart.tool_call.signature`, mirroring `reasoning_end.signature`. It rides the TERMINATING
      // chunk because the token belongs to the finished call, not to a fragment of its arguments; the turn
      // core's accumulator carries it onto the assembled `tool_call` part. Without it a streamed tool loop
      // would silently lose the token and close `CR-52` only on the non-streaming half.
      signature: z.string().optional(),
    }),
    // Reasoning channel (ADR-0030) — mirrors the tool_call_* triad; `id` correlates the deltas to the
    // terminating reasoning_end, which carries the optional ephemeral provider signature.
    z.object({ type: z.literal('reasoning_start'), id: nonEmptyString }),
    z.object({ type: z.literal('reasoning_delta'), id: nonEmptyString, text: z.string() }),
    z.object({
      type: z.literal('reasoning_end'),
      id: nonEmptyString,
      signature: z.string().optional(),
      redacted: z.boolean().optional(),
    }),
    // Media output channel (ADR-0031) — mirrors the tool_call_*/reasoning_* triads; `id` correlates
    // the deltas to the terminating media_end. NO base64 rides the normalized stream: media_delta
    // carries progress plus an optional partial-preview HANDLE, and media_end carries the finished
    // media as a handle-only durable part (the engine's de-inline boundary wrote the bytes to the
    // MediaStore). The raw desktop IPC path is ADR-0032's concern, not this union's.
    // mimeType shares the one bounded bare-MIME schema — every mimeType position does, so a
    // metadata field can never become the bytes channel the no-base64 stream rule forbids.
    z.object({ type: z.literal('media_start'), id: nonEmptyString, mimeType: MediaMimeTypeSchema }),
    z.object({
      type: z.literal('media_delta'),
      id: nonEmptyString,
      progress: z.number().min(0).max(1).optional(),
      // RESERVED, host-implementation-defined (A3): ships in the frozen triad so a later add is
      // non-breaking; unset by every adapter until a surface renders progressive previews (1.AH).
      partialRef: z
        .string()
        .regex(MEDIA_HANDLE_PATTERN, 'must be a media://sha256-<64hex> handle')
        .optional(),
    }),
    z.object({ type: z.literal('media_end'), id: nonEmptyString, media: DurableMediaPartSchema }),
    // A provider-executed (server-side) tool result carried inline (ADR-0030) — distinct from the
    // engine-executed tool_call_* triad. Reserved shape; the engine dispatcher records it, never runs
    // it. `media` carries any provider-generated media as typed handle-only parts (ADR-0031 #7).
    z.object({
      type: z.literal('tool_result'),
      id: nonEmptyString,
      name: nonEmptyString,
      result: z.unknown(),
      isError: z.boolean().optional(),
      providerExecuted: z.literal(true),
      media: z.array(DurableMediaPartSchema).optional(),
    }),
    z.object({
      type: z.literal('stop'),
      stopReason: StopReasonSchema,
      // ADR-0301. The compatibility stop is not a confirmed normal terminal.
      unconfirmedStop: z.literal(true).optional(),
      requestEvidence: LlmRequestEvidenceSchema.optional(),
      usage: UsageEvidenceSchema,
    }),
    z.object({ type: z.literal('error'), error: LlmErrorSchema }),
  ])
  .superRefine((chunk, ctx) => {
    if (chunk.type === 'tool_result' && containsInlineMediaBytes(chunk.result)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'raw media bytes are forbidden inside tool_result.result — normalize them into a typed media part (ADR-0031)',
        path: ['result'],
      });
    }
  });
export type StreamChunk = z.infer<typeof StreamChunkSchema>;

/**
 * The request for a separate-endpoint media generation (`media_surface: 'generative'` models —
 * gpt-image-1, Imagen, TTS, Sora, Veo). Seam shape defined at 1.AD (A5); the BEHAVIOR is WIRED at
 * 1.AG — sync `generateMedia` de-inline (Section C) + the engine-owned async poll/checkpoint/resume/
 * cancel loop (ADR-0045, Section D). Deliberately minimal: provider-specific generation knobs (voice,
 * aspect ratio, fps, …) ride `providerOptions`; conditioning-media inputs can be ADDED later (an
 * optional field is additive).
 */
export const MediaGenRequestSchema = z.object({
  model: nonEmptyString, // canonical model id, mapped per adapter
  prompt: nonEmptyString,
  modality: z.enum(MEDIA_BILLED_MODALITIES), // the artifact class to generate: image | audio | video
  mimeType: MediaMimeTypeSchema.optional(), // requested output format hint, e.g. 'image/png' — the one shared bare-MIME bound
  count: z.number().int().positive().optional(), // artifacts per call (image generators)
  durationSeconds: z.number().positive().optional(), // target duration (audio/video generators)
  signal: abortSignalLikeSchema.optional(),
  providerOptions: z.record(z.string(), z.unknown()).optional(), // typed escape hatch
});
export type MediaGenRequest = z.infer<typeof MediaGenRequestSchema>;

/**
 * What a `generateMedia` call resolves: a SYNC generator resolves `media` immediately (an
 * in-flight part — the engine de-inlines it to a handle before anything durable); an ASYNC
 * generator (Sora, Veo) resolves a **Relavium-opaque** `jobId` the engine polls — the adapter
 * mints the id and NEVER echoes the vendor operation-name across the seam (ADR-0031 decision #6).
 * Exactly one of the two is present.
 */
export const MediaGenResultSchema = z
  .object({
    media: MediaPartSchema.optional(),
    jobId: nonEmptyString.optional(),
    // INTERNAL diagnostic only — never log/serialize/persist; sinks strip it first (see
    // LlmResult.raw / LlmError.cause for the same binding rule).
    raw: z.unknown().optional(),
  })
  .refine((result) => (result.media === undefined) !== (result.jobId === undefined), {
    message: 'exactly one of media (sync) or jobId (async) must be present',
    path: ['media'],
  });
export type MediaGenResult = z.infer<typeof MediaGenResultSchema>;

/**
 * One poll of an async media job (A5; the engine-owned poll/checkpoint/resume/cancel loop is wired at
 * 1.AG Section D, [ADR-0045](../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)).
 * `failed` carries the existing classified `LlmError` — a content-policy rejection maps to `content_filter`,
 * a deadline to the retryable `timeout` — so the job path reuses the one failure vocabulary instead of
 * inventing a second. The job path never uses StopReason.
 */
export const MediaJobStatusSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('pending'), progress: z.number().min(0).max(1).optional() }),
  z.object({ state: z.literal('done'), media: MediaPartSchema }),
  z.object({ state: z.literal('failed'), error: LlmErrorSchema }),
]);
export type MediaJobStatus = z.infer<typeof MediaJobStatusSchema>;

/**
 * One entry in a provider's **live model listing** (ADR-0064 §1) — the Relavium/Zod projection of a vendor
 * `models.list()` row, mapped INSIDE each adapter so **no vendor SDK type crosses the seam** (ADR-0011).
 * The live tier decides **availability** (which ids a key can reach); **pricing** stays with the static
 * registry ([pricing.ts](./pricing.ts)), so this shape carries **no price**. Deliberately MINIMAL and
 * **lenient-inbound / strict-outbound** (ADR-0064 §3/§8): only `id` is required (a row that yields none is
 * dropped, never thrown); the rest are provider-varying — Anthropic returns a display name + context/output
 * limits, Gemini a display name + limits, OpenAI/DeepSeek are id-only. A vendor `0`/absent limit means
 * "unknown" and is **omitted** (never a stored `0`), which is why the limits are `.positive()`.
 */
export const ModelListingSchema = z.object({
  id: nonEmptyString,
  displayName: nonEmptyString.optional(),
  contextWindowTokens: z.number().int().positive().optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  // ISO-8601 deprecation date. The LIVE list leaves this UNDEFINED — the static registry supplies the
  // deprecation half, unioned at merge time (ADR-0064 §7); present in the shape so a future provider that
  // returns a live deprecation date maps cleanly with no seam change. Never invented from the live list.
  deprecatedAt: z.string().optional(),
});
export type ModelListing = z.infer<typeof ModelListingSchema>;

/**
 * Input to {@link LlmProvider.estimateTokens} (ADR-0062) — a prospective request the engine has NOT yet
 * sent. Expressed in seam types only (no vendor type crosses — CLAUDE.md #4). The constructed request,
 * rather than a previous response's usage, is the input to live context decisions (ADR-0096).
 * Realized usage remains authoritative for billing, never a substitute for prospective request size.
 */
export interface EstimateTokensInput {
  readonly system: string;
  readonly messages: readonly LlmMessage[];
  readonly tools?: readonly ToolDef[] | undefined;
  /** Authored structured-output schema sent as model input, measured before dialect-specific lowering. */
  readonly responseFormat?: ResponseFormat | undefined;
}

/** Trusted, process-local lifetime authority, separate from request data and durable records. */
export interface LlmInvocationOptions {
  readonly retainWork: <T>(factory: () => Promise<T>) => Promise<T>;
  /** Native parameter repair must settle prior coverage, re-admit and acknowledge the next call before egress. */
  readonly beforeNativeRetry?: (error: LlmError) => Promise<void>;
  /** Mark an acknowledged repaired invocation only at the next native create. */
  readonly nativeInvocationStarted?: () => void;
}

/**
 * The provider seam itself. A behavioural interface (it carries methods), so it is not a Zod
 * schema. `key` is "the credential the implementation needs" — a resolved provider key on
 * Node-style hosts, a key reference on the desktop (Rust egress), a managed token in managed mode
 * (ADR-0018); the `string` type is identical across all of them.
 */
export interface LlmProvider {
  readonly id: ProviderId;
  /** Exact clip duration sent when a video request omits it. Leave absent for service-selected defaults. */
  readonly defaultVideoDurationSeconds?: number;
  /**
   * True when this adapter targets a NON-official `base_url` (`CR-51` review).
   *
   * The shipped model catalog is keyed by model id ALONE, so a custom OpenAI-compatible endpoint that
   * reuses a well-known id inherits that id's verdicts. An endpoint that genuinely accepts tools, serving a
   * model it calls `gpt-3.5-turbo`, was refused at load and skipped in the chain on the strength of OpenAI's
   * metadata for a different service — which breaks the supported custom-`base_url` feature outright.
   *
   * Optional and absent-means-official, so every existing adapter and every host that builds one is
   * unchanged. Set it and the catalog stops being authoritative for this provider's models: they fall back
   * to the same degrade-to-ACCEPTED default an un-described model already gets, because missing metadata
   * must never withhold a capability a model actually has.
   */
  readonly customEndpoint?: boolean;
  /** Exact official target verified by the adapter. Absence conveys no protocol evidence. */
  readonly officialProtocol?: ProviderProtocol;
  /** Opaque, non-secret quota/continuation scope. Never sent to a provider or written to history. */
  readonly attemptBinding?: string;
  /** Native host recheck at the last synchronous dispatch boundary. No key is retained by the chain. */
  readonly credentialCurrent?: (key: string, lifetime?: object) => boolean;
  /** Check an already observed recipient before accepting queued input. Cannot establish a new binding. */
  readonly recipientCurrent?: (lifetime: object) => boolean;
  generate(req: LlmRequest, key: string, options?: LlmInvocationOptions): Promise<LlmResult>;
  stream(req: LlmRequest, key: string, options?: LlmInvocationOptions): AsyncIterable<StreamChunk>;
  readonly supports: CapabilityFlags;
  /**
   * The model's context window in tokens, or `undefined` for an unrated / custom-base-URL model (ADR-0062) —
   * the engine then skips auto-compaction (an unknown window cannot yield a threshold). OPTIONAL (the seam's
   * capability-varying pattern, cf. `generateMedia?`); the real adapters derive it from the pricing catalog.
   */
  contextLimit?(model: string): number | undefined;
  /**
   * Whether this provider bounds the context window itself (⇒ the engine skips compaction entirely, ADR-0062).
   * `false` for every current provider; present so the auto-compaction gate stays honest for a future one.
   */
  managesOwnContext?(): boolean;
  /**
   * A per-provider heuristic for a prospective request (ADR-0096). Current constructed requests,
   * rather than previous response usage, drive context decisions. A missing/invalid estimator is
   * handled by the session's entry-point policy; realized billing always uses actual usage.
   */
  estimateTokens?(input: EstimateTokensInput): number;
  /**
   * Separate-endpoint media generation (`media_surface: 'generative'`), OPTIONAL on the one seam —
   * deliberately not a sibling `GenerativeMediaProvider` (that would duplicate the
   * id/key/capability/error/fallback registry). Shape at 1.AD; WIRED at 1.AG — the OpenAI adapter
   * implements SYNC image generation (Section C) and the engine owns the async poll/checkpoint/resume/
   * cancel loop (Section D, A5). The Sora/Veo/Imagen/TTS adapters are 1.AH host-wiring.
   */
  generateMedia?(
    req: MediaGenRequest,
    key: string,
    options?: LlmInvocationOptions,
  ): Promise<MediaGenResult>;
  /**
   * Poll an async media job by its Relavium-opaque id (A5, [ADR-0045](../../../docs/decisions/0045-async-media-job-loop-poll-checkpoint-resume-cancel.md)).
   * `signal` aborts the IN-FLIGHT poll so a run cancel reaches the open provider request, not just the
   * next schedule. The engine drives this loop (1.AG Section D); the OpenAI/Sora adapter implements it at
   * 1.AH A3 (`pollMediaJobSora`), the Gemini/Veo adapter at 1.AH A4.
   */
  pollMediaJob?(
    jobId: string,
    key: string,
    signal?: AbortSignalLike,
    options?: LlmInvocationOptions,
  ): Promise<MediaJobStatus>;
  /**
   * **Live model discovery** (ADR-0064 §1) — return the models this `key` can currently reach, each mapped
   * to the Relavium {@link ModelListing} INSIDE the adapter (the vendor `models.list()` row is normalized
   * here, so no vendor SDK type crosses the seam — ADR-0011). OPTIONAL (the seam's capability-varying
   * pattern, cf. `generateMedia?` / `contextLimit?`): a provider without a list endpoint omits it and the
   * host degrades to static-only for that provider. The call is **bounded + abortable + secret-free**
   * (mirroring `validateProviderKey`): `signal` aborts the in-flight request; a per-row parse failure drops
   * that one row (never throws for it — ADR-0064 §8); a breaking endpoint/shape change throws a classified,
   * key-redacted `LlmProviderError` the host's per-provider refresh isolation catches (ADR-0064 §5).
   */
  listModels?(
    key: string,
    signal?: AbortSignalLike,
    options?: LlmInvocationOptions,
  ): Promise<ModelListing[]>;
}
