import { z } from 'zod';

import { nonEmptyString, nonNegativeInt, positiveInt } from './common.js';
import { MEDIA_AUTHZ_SCOPE_KINDS, type LlmProviderId, type MediaModality } from './constants.js';

/**
 * Cross-package runtime contract types the `@relavium/llm` seam — and, later, the session
 * message schemas — build on. They live in `@relavium/shared`, the base of the dependency graph
 * (`shared → llm → core`), so the seam can re-export `ContentPart` without `@relavium/shared`
 * ever importing from `@relavium/llm` (which would invert the package dependency). See
 * [ADR-0011](../../../docs/decisions/0011-internal-llm-abstraction.md).
 *
 * The multimodal media shapes (`MediaSource`, the `media` arm, the durable fork,
 * `INLINE_MEDIA_CEILING`, the `MediaStore`/`deInlineMedia` contracts) are the ADR-0031 seam-shape
 * amendment — **shape only at 1.AD; behavior lands with 1.AE–1.AH**. Their canonical write-up is
 * [llm-provider-seam.md](../../../docs/reference/shared-core/llm-provider-seam.md).
 */

/* ------------------------------------------------------------------------------------------------
 * Media constants (ADR-0031). Platform-free: every media carrier below is a string.
 * ---------------------------------------------------------------------------------------------- */

/**
 * The canonical content-addressed `MediaStore` handle form: `media://sha256-<64 lowercase hex>`.
 * The hash IS the integrity checksum (no separate `checksum` field anywhere — Y3 amendment), and
 * validating the form here keeps bytes structurally out of every `ref`/`partialRef` position.
 */
export const MEDIA_HANDLE_PATTERN = /^media:\/\/sha256-[0-9a-f]{64}$/;

/**
 * Per-modality ceiling on **decoded** bytes for the in-flight `base64` carrier (ADR-0031 §tier
 * policy). Video and document (PDF) are **never** inline — always a handle (the worst
 * leak/amplification surfaces; deliberately below even Gemini's inline-video allowance). The
 * numeric image/audio values are tunable constants, not frozen shape (design doc §11 OQ4).
 */
export const INLINE_MEDIA_CEILING = {
  image: 256 * 1024,
  audio: 256 * 1024,
  video: 0,
  document: 0,
} as const satisfies Record<MediaModality, number>;

/**
 * Per-message anti-amplification caps (ADR-0031 §Guardrails): a message may carry at most
 * `maxPartsPerMessage` media parts and at most `maxInlineBytesPerMessage` **decoded** inline
 * (base64) bytes in total — the per-part ceiling alone would admit hundreds of individually-legal
 * parts. Enforced at the seam ingestion boundary (`LlmMessageSchema` in `@relavium/llm`), so there
 * is no cap-less window between the shape landing (1.AD) and capability-gating (1.AF) — B4.
 * Values are tunable constants, not frozen shape.
 */
export const MEDIA_MESSAGE_CAPS = {
  maxPartsPerMessage: 16,
  maxInlineBytesPerMessage: 2 * 1024 * 1024,
} as const;

/**
 * The default per-fetch upper bound on a re-hosted media `url` download (1.AF/D9,
 * [ADR-0043](../../../docs/decisions/0043-media-egress-failover-rematerialization-ssrf.md) §2): the
 * engine supplies this size-bound **policy** to the host media-egress mechanism, which streams the body
 * and aborts the moment it exceeds the bound (never fully buffered). A configurable override is a
 * config-spec concern; this is the conservative default. Tunable constant, not frozen shape.
 */
export const DEFAULT_MAX_MEDIA_DOWNLOAD_BYTES = 25 * 1024 * 1024;

/**
 * The `url` media carrier landing gate (ADR-0031 §Reserved shape): the SSRF range-primitive has
 * landed (1.AE — `extractHttpsHost`, `isPrivateOrLocalHost`, `urlHasCredentials`), so URL sources
 * are now accepted at the seam boundary. The policy half (literal format + credential + range-block
 * checks) lives in `refineInFlightMediaPart`; the mechanism half (DNS resolve + connect-by-validated-IP
 * + per-hop redirect re-validation) belongs to the host-side `EgressCapability.fetch`.
 */
export const MEDIA_URL_SOURCE_ENABLED: boolean = true;

/* ------------------------------------------------------------------------------------------------
 * Media helpers (pure, platform-free)
 * ---------------------------------------------------------------------------------------------- */

/**
 * Derive a part's modality from its MIME type (ADR-0031 decision #1: modality is the MIME prefix,
 * never a second stored field). `application/pdf` is the `document` modality (A2 — distinct from
 * `image`); anything outside the four known modalities is `undefined`, which boundary refines
 * treat as fail-closed unsupported.
 */
export function mediaModalityOf(mimeType: string): MediaModality | undefined {
  const lower = mimeType.toLowerCase();
  if (lower.startsWith('image/')) {
    return 'image';
  }
  if (lower.startsWith('audio/')) {
    return 'audio';
  }
  if (lower.startsWith('video/')) {
    return 'video';
  }
  if (lower === 'application/pdf') {
    return 'document';
  }
  return undefined;
}

/**
 * A bare RFC-2045 `type/subtype` MIME type, bounded at 255 chars. The bound is load-bearing, not
 * cosmetic: `mimeType` is interpolated into validation error messages, and an unbounded value
 * would turn the rejection MESSAGE into a bytes-smuggling channel into the very logs/events the
 * media guardrails exist to keep bytes out of (I3). Parameters (`; charset=…`) are rejected —
 * providers exchange bare types; modality derivation needs only the prefix. Exported so EVERY
 * mimeType position (the media arms here, `media_start` in `@relavium/llm`) shares the one bound.
 */
export const MediaMimeTypeSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/, 'must be a bare type/subtype MIME type');

/** Standard base64 (RFC 4648 §4, with padding): the only inline-bytes encoding the seam admits. */
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The decoded byte count of a base64 string, or `undefined` when the string is not valid padded
 * base64. The ceiling/caps bound **decoded** bytes (a 256 KB ceiling is ~341 KB of base64 string),
 * so every cap comparison goes through this one accounting. Runs an O(n) regex validation over the
 * whole string before the arithmetic. Generated-result publication prechecks encoded length against
 * its object ceiling; request ingress compares the decoded count with its inline ceiling afterward.
 */
export function decodedBase64ByteLength(data: string): number | undefined {
  if (data.length === 0 || data.length % 4 !== 0 || !BASE64_PATTERN.test(data)) {
    return undefined;
  }
  let padding = 0;
  if (data.endsWith('==')) {
    padding = 2;
  } else if (data.endsWith('=')) {
    padding = 1;
  }
  return (data.length / 4) * 3 - padding;
}

/** charCode → 6-bit value lookup for standard base64 (RFC 4648 §4); built once at module load. */
const BASE64_DECODE_TABLE = ((): Int16Array => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) {
    table[alphabet.codePointAt(i) ?? 0] = i;
  }
  return table;
})();

/**
 * Decode a standard padded base64 string to its raw bytes, or `undefined` when it is not valid
 * base64 (delegating the same validation as {@link decodedBase64ByteLength}). Pure and platform-free
 * (no `atob`/`Buffer` — `types: []` admits neither): `deInlineMedia` uses it to turn an in-flight
 * `base64` media source into the `Uint8Array` the host `MediaStore.put` content-addresses to a handle.
 */
export function decodeBase64(data: string): Uint8Array | undefined {
  const byteLength = decodedBase64ByteLength(data);
  if (byteLength === undefined) {
    return undefined;
  }
  // `data` is already validated padded base64 (alphabet + length % 4 === 0), so every position
  // exists and every non-`=` char maps to a 0..63 value; `sextet` keeps the lookup total for the
  // `noUncheckedIndexedAccess` compiler (a `-1`/undefined can never occur after that validation).
  const sextet = (charCode: number): number => {
    const value = BASE64_DECODE_TABLE[charCode];
    return value === undefined || value < 0 ? 0 : value;
  };
  const out = new Uint8Array(byteLength);
  let outIndex = 0;
  for (let i = 0; i < data.length; i += 4) {
    const c0 = sextet(data.codePointAt(i) ?? 0);
    const c1 = sextet(data.codePointAt(i + 1) ?? 0);
    const c2 = data[i + 2] === '=' ? 0 : sextet(data.codePointAt(i + 2) ?? 0);
    const c3 = data[i + 3] === '=' ? 0 : sextet(data.codePointAt(i + 3) ?? 0);
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (outIndex < byteLength) out[outIndex++] = (triple >> 16) & 0xff;
    if (outIndex < byteLength) out[outIndex++] = (triple >> 8) & 0xff;
    if (outIndex < byteLength) out[outIndex++] = triple & 0xff;
  }
  return out;
}

/**
 * A `data:[<mediatype>][;attr=value…];base64,` URI — the other way raw media bytes hide inside an
 * opaque string. RFC 2397 makes the mediatype optional and allows any number of `;attr=value`
 * parameters before `;base64`, so the scan matches `[^,]*` (anything up to the payload comma) —
 * a narrower mediatype-only form would let `data:image/png;name=x;base64,…` evade every backstop.
 */
const DATA_URI_BASE64_PATTERN = /^data:[^,]*;base64,/i;

/** A base64 `data:` URI string — a smuggled byte carrier (never durable-safe). */
export function isBase64DataUri(value: string): boolean {
  return DATA_URI_BASE64_PATTERN.test(value);
}

/**
 * Raw binary in an opaque position (a typed array, `DataView`, `ArrayBuffer`, or
 * `SharedArrayBuffer` — all ES built-ins, so the check stays platform-free) IS media bytes by
 * definition: fail closed rather than walk it (`Object.values` over a multi-MB typed array would
 * also be an OOM hazard). `SharedArrayBuffer` is typeof-guarded because hosts may hide it
 * (browser COOP/COEP gating) even though its lib type always exists.
 */
export function isBinaryBuffer(value: object): boolean {
  return (
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer)
  );
}

/** A plain string-keyed record — the cast-free narrowing the deep scan walks. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The canonical in-flight base64 carrier shape, found loose inside an opaque value. */
export function isCanonicalBase64Source(record: Record<string, unknown>): boolean {
  return record['kind'] === 'base64' && typeof record['data'] === 'string';
}

/** A `{ type:'media', source:{ kind:'url' } }` part — a url media source that is NOT yet a handle. */
function isUrlMediaPart(record: Record<string, unknown>): boolean {
  const source = record['source'];
  return record['type'] === 'media' && isRecord(source) && source['kind'] === 'url';
}

/**
 * One node of the deep scan: `true` when the object itself carries inline bytes (a binary buffer
 * or a canonical base64 source), otherwise its children — array items, `Map` keys+values, `Set`
 * values, record values — are queued onto `stack` for the caller's loop. Split out of
 * `containsInlineMediaBytes` so each function stays simple (sonar S3776).
 */
function objectNodeHasInlineBytes(node: object, stack: unknown[]): boolean {
  if (isBinaryBuffer(node)) {
    return true;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      stack.push(item);
    }
    return false;
  }
  if (node instanceof Map) {
    for (const [key, item] of node) {
      stack.push(key, item);
    }
    return false;
  }
  if (node instanceof Set) {
    for (const item of node) {
      stack.push(item);
    }
    return false;
  }
  if (!isRecord(node)) {
    return false;
  }
  if (isCanonicalBase64Source(node)) {
    return true;
  }
  for (const nested of Object.values(node)) {
    stack.push(nested);
  }
  return false;
}

/**
 * Deep, cycle-safe scan of an opaque (`z.unknown()`) value for smuggled inline media bytes: a
 * canonical `{ kind: 'base64', data }` media source anywhere in the tree, a base64 `data:` URI
 * string, or a raw binary buffer. This is how the typed guard reaches the `tool_call.args` /
 * `tool_result.result` fields a Zod refine cannot recurse into (ADR-0031 decision #7) — used by
 * the durable union's backstop and the seam boundary schemas in `@relavium/llm`. Deliberately
 * limited to CANONICAL Relavium shapes plus generic binary: a vendor-native media shape (Gemini
 * `inlineData`, OpenAI `b64_json`) is an adapter-normalization obligation, never knowledge this
 * platform-free package may carry.
 */
export function containsInlineMediaBytes(value: unknown): boolean {
  try {
    const seen = new Set<object>();
    const stack: unknown[] = [value];
    while (stack.length > 0) {
      const current = stack.pop();
      if (typeof current === 'string') {
        if (DATA_URI_BASE64_PATTERN.test(current)) {
          return true;
        }
        continue;
      }
      if (typeof current !== 'object' || current === null || seen.has(current)) {
        continue;
      }
      seen.add(current);
      if (objectNodeHasInlineBytes(current, stack)) {
        return true;
      }
    }
    return false;
  } catch {
    // Fail closed, deliberately: a value that booby-traps inspection (a throwing property getter,
    // a hostile proxy/iterator) cannot be proven byte-free, and letting the throw escape would
    // turn every mounting schema's safeParse into a throwing call. Treat it as containing bytes.
    return true;
  }
}

/**
 * Deep, cycle-safe scan for anything that is NOT durable-safe in an opaque value: everything
 * {@link containsInlineMediaBytes} flags (a base64 `data:` URI, a loose `{ kind:'base64' }` source, a
 * raw binary buffer) PLUS a **url media part** (`{ type:'media', source:{ kind:'url' } }`) — a url that
 * has not been re-hosted to a handle and so cannot cross a durable / run-event / checkpoint boundary
 * (ADR-0043; the re-host *mechanism* is 1.AF/D9). The engine's de-inline fast-path + no-store guard use
 * THIS (not the byte-only scan) so a url-only payload is never silently passed through. A bare
 * `{ kind:'url' }` object that is not a media part is left alone — a plain URL string is legitimate
 * non-media data.
 */
export function containsDurableUnsafeMedia(value: unknown): boolean {
  try {
    const seen = new Set<object>();
    const stack: unknown[] = [value];
    while (stack.length > 0) {
      const current = stack.pop();
      if (typeof current === 'string') {
        if (DATA_URI_BASE64_PATTERN.test(current)) {
          return true;
        }
        continue;
      }
      if (typeof current !== 'object' || current === null || seen.has(current)) {
        continue;
      }
      seen.add(current);
      if (objectNodeIsDurableUnsafe(current, stack)) {
        return true;
      }
    }
    return false;
  } catch {
    return true; // fail closed — same posture as containsInlineMediaBytes
  }
}

/**
 * One node of the durable-unsafe scan (the {@link objectNodeHasInlineBytes} twin): `true` when the node
 * itself is durable-unsafe (a binary buffer, a canonical base64 source, or a url media part), otherwise
 * its children are queued onto `stack`. Split out so {@link containsDurableUnsafeMedia} stays simple
 * (sonar S3776).
 */
function objectNodeIsDurableUnsafe(node: object, stack: unknown[]): boolean {
  if (isBinaryBuffer(node)) {
    return true;
  }
  if (Array.isArray(node)) {
    for (const item of node) stack.push(item);
    return false;
  }
  if (node instanceof Map) {
    for (const [key, item] of node) stack.push(key, item);
    return false;
  }
  if (node instanceof Set) {
    for (const item of node) stack.push(item);
    return false;
  }
  if (!isRecord(node)) {
    return false;
  }
  if (isCanonicalBase64Source(node) || isUrlMediaPart(node)) {
    return true;
  }
  for (const nested of Object.values(node)) stack.push(nested);
  return false;
}

/**
 * The media arm's text hints must stay text: a `name`/`transcript` whose value IS a base64
 * `data:` URI would carry bytes on a TYPED media-part position — exactly where the opaque-field
 * deep scan never looks (it walks `z.unknown()` values, not parsed schema fields). Mounted by
 * both the in-flight ingestion refine and the durable refine so neither fork can smuggle.
 */
function refineMediaTextHints(
  part: { name?: string | undefined; transcript?: string | undefined },
  ctx: z.RefinementCtx,
  path: readonly (string | number)[] = [],
): void {
  for (const [field, value] of [
    ['name', part.name],
    ['transcript', part.transcript],
  ] as const) {
    if (value !== undefined && DATA_URI_BASE64_PATTERN.test(value)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${field} must not carry a base64 data: URI — media bytes ride the source carrier only (ADR-0031 I3)`,
        path: [...path, field],
      });
    }
  }
}

/**
 * The **backstop tripwire** on typed durable media positions (ADR-0031 §Guardrails — demoted from
 * "the primary mechanism"): the durable type split already makes bytes structurally impossible;
 * this catches a programming error that bypassed `deInlineMedia` (e.g. a value cast around the
 * types) when it is run at the emit choke point. `url` is rejected too — "handle-only durable is
 * absolute" (design §11 OQ7): no provider/user URL persists.
 */
export function persistableMediaRefine(
  part: { source: { kind: string } },
  ctx: z.RefinementCtx,
): void {
  if (part.source.kind === 'base64') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'media bytes (base64) may not cross a durable/event/IPC boundary; deInlineMedia must run first',
      path: ['source'],
    });
  }
  if (part.source.kind === 'url') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'a URL may not persist — the durable media form is handle-only; materialize it to a MediaStore handle first (ADR-0031)',
      path: ['source'],
    });
  }
}

/* ------------------------------------------------------------------------------------------------
 * MediaSource — the canonical media value: three in-flight carriers, one durable carrier
 * ---------------------------------------------------------------------------------------------- */

/**
 * The tiny tier: sub-ceiling decoded bytes, **in-flight only** (a request input or a transient
 * adapter materialization). Structurally absent from `DurableMediaSource`.
 */
const base64SourceSchema = z.object({ kind: z.literal('base64'), data: nonEmptyString });

/**
 * The canonical durable form: an opaque content-addressed `MediaStore` handle. The ONLY carrier
 * that may cross a durable / run-event / IPC / DB / exported-YAML boundary (ADR-0031 I3).
 */
const handleSourceSchema = z.object({
  kind: z.literal('handle'),
  ref: z.string().regex(MEDIA_HANDLE_PATTERN, 'must be a media://sha256-<64hex> handle'),
});

/**
 * A public-HTTPS passthrough (user-supplied input URL or provider-returned output URL). Gated
 * **feature-flag-OFF** (`MEDIA_URL_SOURCE_ENABLED`) until the shared SSRF range-primitive lands;
 * fetched only by the host/engine through that primitive, never by the seam or an adapter (A7).
 */
const urlSourceSchema = z.object({ kind: z.literal('url'), url: nonEmptyString });

/** The in-flight carrier union (seam request/result content): base64 | handle | url. */
export const MediaSourceSchema = z.discriminatedUnion('kind', [
  base64SourceSchema,
  handleSourceSchema,
  urlSourceSchema,
]);
export type MediaSource = z.infer<typeof MediaSourceSchema>;

/**
 * The durable carrier union: **handle only**. `base64` (and `url` — "handle-only durable is
 * absolute", design §11 OQ7) are structurally absent, so the compiler — not a runtime refine —
 * proves no bytes reach a durable schema (ADR-0031 decision #1).
 */
export const DurableMediaSourceSchema = z.discriminatedUnion('kind', [handleSourceSchema]);
export type DurableMediaSource = z.infer<typeof DurableMediaSourceSchema>;

/* ------------------------------------------------------------------------------------------------
 * The durable media arm — handle-only by construction (ADR-0031 decision #1, Y3 metadata)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The **durable** media arm: `source` narrows to handle-only (no base64 literal in its union), so
 * a durable schema cannot carry bytes by construction. The Y3 integrity metadata lives here ONLY
 * (the in-flight arm stays lean): the host populates `byteLength` (what a Range/byte-delivery
 * request is bounded against without trusting a raw file size) and probes `durationMs`
 * (audio/video render/desync metadata) at the `deInlineMedia` boundary. No `checksum` field — the
 * content-addressed `media://sha256-<hex>` handle already IS the sha256.
 */
const durableMediaPartObjectSchema = z.object({
  type: z.literal('media'),
  mimeType: MediaMimeTypeSchema,
  source: DurableMediaSourceSchema,
  // A display/filename hint — bounded like mimeType (a hint, not a payload channel). transcript
  // stays unbounded (real transcripts are legitimately long text) but is data-URI-guarded by
  // refineMediaTextHints on both forks.
  name: z.string().max(255).optional(),
  transcript: z.string().optional(),
  byteLength: nonNegativeInt.optional(),
  durationMs: positiveInt.optional(),
});

/**
 * The Y3 cross-field rules on a durable media part: the MIME must map to a known modality
 * (fail-closed) and `durationMs` is audio/video-only. Shared by the standalone
 * `DurableMediaPartSchema` and the durable union's superRefine so the two positions cannot drift.
 */
function refineDurableMediaPart(
  part: z.infer<typeof durableMediaPartObjectSchema>,
  ctx: z.RefinementCtx,
): void {
  refineMediaTextHints(part, ctx);
  const modality = mediaModalityOf(part.mimeType);
  if (modality === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `unsupported media mimeType '${part.mimeType}' — expected image/*, audio/*, video/*, or application/pdf`,
      path: ['mimeType'],
    });
    return;
  }
  if (part.durationMs !== undefined && modality !== 'audio' && modality !== 'video') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `durationMs is audio/video metadata — a ${modality} part must not carry it`,
      path: ['durationMs'],
    });
  }
}

/** The durable media part (handle-only source + Y3 metadata), with its cross-field rules mounted. */
export const DurableMediaPartSchema =
  durableMediaPartObjectSchema.superRefine(refineDurableMediaPart);
export type DurableMediaPart = z.infer<typeof DurableMediaPartSchema>;

/* ------------------------------------------------------------------------------------------------
 * The content-part arms — in-flight union (ADR-0030/0031)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The **in-flight** MIME-discriminated media arm (`LlmMessage`/`LlmResult` content). One arm
 * covers image/audio/video/`application/pdf` — modality derives from `mimeType`, so a new format
 * needs zero schema change. There is deliberately **no provider-ref field**: an ephemeral
 * provider-hosted id (Gemini `fileUri`, OpenAI `file_id`/`audio.id`) lives only in a
 * process-scoped adapter sidecar keyed by `(provider, sha256)`, never on the part — so it can
 * never be persisted or replayed by accident (ADR-0031 §Guardrails).
 *
 * A plain object schema (usable as a discriminated-union member); the ceiling / url-gate /
 * modality checks are mounted at the seam ingestion boundary via `refineInFlightMediaPart`.
 */
export const MediaPartSchema = z.object({
  type: z.literal('media'),
  mimeType: MediaMimeTypeSchema,
  source: MediaSourceSchema,
  name: z.string().max(255).optional(), // display/filename hint — bounded, like mimeType
  transcript: z.string().optional(),
});
export type MediaPart = z.infer<typeof MediaPartSchema>;

const textPartSchema = z.object({ type: z.literal('text'), text: z.string() });
const inFlightTextPartSchema = textPartSchema.extend({
  cacheBreakpoint: z.literal(true).optional(),
});

const toolCallPartSchema = z.object({
  type: z.literal('tool_call'),
  id: nonEmptyString,
  name: nonEmptyString,
  args: z.unknown(),
  // The provider ran this tool on its own side (server-side / built-in tool, e.g. web search). The
  // engine's ToolDispatcher does NOT execute it and does not apply its allowlist to it — it only
  // records/forwards. Omitted (or false) means an engine-executed call. See ADR-0030 / ADR-0029.
  providerExecuted: z.boolean().optional(),
  // An opaque provider CONTINUATION token for this call
  // ([ADR-0090](../../../docs/decisions/0090-a-continuation-token-rides-the-part-it-belongs-to.md)) —
  // Gemini's `thoughtSignature` on a `functionCall` part is the live case, and a thinking-plus-function
  // continuation can 400 without it. EPHEMERAL, exactly like `reasoning.signature`: replayed only to the
  // provider that issued it, stripped on a cross-provider failover, and structurally absent from
  // {@link DurableContentPartSchema}'s tool_call arm — the persisted type has no field to put it in.
  // The engine never interprets it.
  signature: z.string().optional(),
});

/**
 * The **durable** `tool_call` arm — identical but for the missing `signature`
 * ([ADR-0090](../../../docs/decisions/0090-a-continuation-token-rides-the-part-it-belongs-to.md)).
 *
 * The same compiler-proof move as {@link durableReasoningPartSchema} one arm over, and for the same reason:
 * a continuation token is a same-provider, same-turn value, so "it must never persist" should be a property
 * the TYPE makes impossible rather than one a test defends. Parsing an in-flight part through the durable
 * union drops the field; no durable position can express one.
 */
const durableToolCallPartSchema = z.object({
  type: z.literal('tool_call'),
  id: nonEmptyString,
  name: nonEmptyString,
  args: z.unknown(),
  providerExecuted: z.boolean().optional(),
});

const toolResultPartSchema = z.object({
  type: z.literal('tool_result'),
  toolCallId: nonEmptyString,
  result: z.unknown(),
  isError: z.boolean().optional(),
  // The provider produced this result (the counterpart of a provider-executed tool_call). ADR-0030.
  providerExecuted: z.boolean().optional(),
  // Typed, handle-only media attachments (ADR-0031 decision #7): a provider-executed media result
  // reaches consumers as durable parts here — raw media bytes inside the opaque `result` are
  // forbidden (`result` carries at most a descriptor), enforced by the boundary/backstop scans.
  media: z.array(DurableMediaPartSchema).optional(),
});

// Reasoning / "thinking" content (ADR-0030). EPHEMERAL: `signature` is a same-provider, same-turn
// continuity token — it is never persisted to a session, never replayed across a provider boundary
// on fallback, and never written to a run event or log. The engine does not interpret it; only the
// originating adapter feeds it back. `redacted` marks a provider-withheld block (data, no text).
const reasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
  signature: z.string().optional(),
  redacted: z.boolean().optional(),
});

/**
 * A normalized message content part — the one shape every provider's content is folded into,
 * shared by an LLM message (the seam's `LlmMessage`) and a persisted session message. `args`
 * and `result` are opaque (`unknown`): the engine and adapters own their JSON shapes, not this
 * contract. The `media` arm is the ADR-0031 amendment.
 */
export const ContentPartSchema = z.discriminatedUnion('type', [
  inFlightTextPartSchema,
  toolCallPartSchema,
  toolResultPartSchema,
  reasoningPartSchema,
  MediaPartSchema,
]);
export type ContentPart = z.infer<typeof ContentPartSchema>;

/* ------------------------------------------------------------------------------------------------
 * The durable content-part union (ADR-0031 decision #1)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The durable reasoning arm drops `signature` **structurally** (not just by discipline): ADR-0030
 * pins the signature as a same-provider, same-turn continuity token that is never persisted, so
 * the persisted type simply has no field to put it in — the same compiler-proof move as the
 * handle-only `DurableMediaSource`. The reasoning text/redacted flag may persist (a session can
 * render past reasoning); the continuity token cannot.
 */
const durableReasoningPartSchema = z.object({
  type: z.literal('reasoning'),
  text: z.string(),
  redacted: z.boolean().optional(),
});

// ADR-0095: session persistence refuses extra fields rather than silently stripping raw tool values or
// continuation tokens. Reuse the existing media shape/refinement; run/event/IPC durable parts stay intact.
const sessionMediaPartObjectSchema = durableMediaPartObjectSchema
  .extend({
    source: z.discriminatedUnion('kind', [handleSourceSchema.strict()]),
    byteLength: nonNegativeInt.max(Number.MAX_SAFE_INTEGER).optional(),
    durationMs: positiveInt.max(Number.MAX_SAFE_INTEGER).optional(),
  })
  .strict();

export const SessionNonToolContentPartSchema = z
  .discriminatedUnion('type', [
    textPartSchema.strict(),
    durableReasoningPartSchema.strict(),
    sessionMediaPartObjectSchema,
  ])
  .superRefine((part, ctx) => {
    if (part.type === 'media') refineDurableMediaPart(part, ctx);
  });

/** A tool attachment records only validated handle metadata, never a result's filename or transcript. */
export const SessionToolMediaPartSchema = sessionMediaPartObjectSchema
  .omit({ name: true, transcript: true })
  .superRefine(refineDurableMediaPart);

/**
 * The **durable** content-part union — what a persisted / event / IPC / exported position
 * references instead of `ContentPart` (ADR-0031 decision #1). `deInlineMedia` is the typed
 * flight→durable transform between the two. The superRefine is the **backstop tripwire**
 * (`persistableMediaRefine` + the inline-bytes scan over the opaque `args`/`result` fields a
 * typed union cannot reach) — the primary guarantee is the type split plus the active emit-time
 * pass at the one choke point (wired at 1.AF).
 */
export const DurableContentPartSchema = z
  .discriminatedUnion('type', [
    textPartSchema,
    durableToolCallPartSchema,
    toolResultPartSchema,
    durableReasoningPartSchema,
    durableMediaPartObjectSchema,
  ])
  .superRefine((part, ctx) => {
    if (part.type === 'media') {
      // Here the structural union rejection is the ACTIVE mechanism (the durable arm's source is
      // handle-only, so a base64/url part never parses this far) — the backstop fires only on the
      // cast-around/direct-invocation path; its live mounts are the typed positions and the tests.
      persistableMediaRefine(part, ctx);
      refineDurableMediaPart(part, ctx);
      return;
    }
    if (part.type === 'tool_call' && containsInlineMediaBytes(part.args)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'media bytes (base64) may not cross a durable/event/IPC boundary; deInlineMedia must run first',
        path: ['args'],
      });
    }
    if (part.type === 'tool_result' && containsInlineMediaBytes(part.result)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'media bytes (base64) may not cross a durable/event/IPC boundary; deInlineMedia must run first',
        path: ['result'],
      });
    }
  });
export type DurableContentPart = z.infer<typeof DurableContentPartSchema>;

/* ------------------------------------------------------------------------------------------------
 * The seam ingestion-side media rules (mounted by `LlmMessageSchema` in `@relavium/llm`)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The seam **ingestion-side** rules for one in-flight media part, mounted by the boundary schemas
 * that accept authored/request content (`LlmMessageSchema` in `@relavium/llm`): the MIME must map
 * to a known modality; the `url` carrier is rejected while `MEDIA_URL_SOURCE_ENABLED` is off; a
 * `base64` source must be valid base64, is forbidden outright for video/document (ceiling 0), and
 * is bounded by `INLINE_MEDIA_CEILING` decoded bytes otherwise. Returns the part's decoded inline
 * byte count (0 for handle/url carriers) so the caller can enforce the per-message aggregate cap
 * with the same accounting.
 */
export function refineInFlightMediaPart(
  part: MediaPart,
  ctx: z.RefinementCtx,
  path: readonly (string | number)[] = [],
): number {
  refineMediaTextHints(part, ctx, path);
  const modality = mediaModalityOf(part.mimeType);
  if (modality === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `unsupported media mimeType '${part.mimeType}' — expected image/*, audio/*, video/*, or application/pdf`,
      path: [...path, 'mimeType'],
    });
    return 0;
  }
  if (part.source.kind === 'url' && !MEDIA_URL_SOURCE_ENABLED) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message:
        'the url media carrier is feature-flag-OFF until the shared SSRF range-primitive lands (ADR-0031; 1.AE)',
      path: [...path, 'source'],
    });
    return 0;
  }
  if (part.source.kind === 'url') {
    const host = extractHttpsHost(part.source.url);
    if (host === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'media url source must be a valid HTTPS URL',
        path: [...path, 'source', 'url'],
      });
      return 0;
    }
    if (host.hasCredentials) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'media url source must not contain embedded credentials',
        path: [...path, 'source', 'url'],
      });
      return 0;
    }
    if (isPrivateOrLocalHost(host.host)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'media url source must not resolve to a private, loopback, or link-local address',
        path: [...path, 'source', 'url'],
      });
      return 0;
    }
  }
  if (part.source.kind !== 'base64') {
    return 0;
  }
  const ceiling = INLINE_MEDIA_CEILING[modality];
  if (ceiling === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `${modality} media is never inline — pass a media://sha256-<hex> handle (INLINE_MEDIA_CEILING.${modality} = 0)`,
      path: [...path, 'source'],
    });
    return 0;
  }
  const decodedBytes = decodedBase64ByteLength(part.source.data);
  if (decodedBytes === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'source.data is not valid padded base64',
      path: [...path, 'source', 'data'],
    });
    return 0;
  }
  if (decodedBytes > ceiling) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `inline ${modality} media is ${decodedBytes} decoded bytes — over the ${ceiling}-byte INLINE_MEDIA_CEILING; pass a handle instead`,
      path: [...path, 'source', 'data'],
    });
    return 0;
  }
  return decodedBytes;
}

/* ------------------------------------------------------------------------------------------------
 * MediaStore + deInlineMedia — host-injected contracts, shape reserved at 1.AD (ADR-0031)
 * ---------------------------------------------------------------------------------------------- */

/**
 * The host-injected blob store the engine references only by the handle string (ADR-0031 I2/I4 —
 * the same "one engine, injected transport" pattern as ADR-0018). Implementations: a filesystem
 * CAS on CLI/VS Code, the Rust-side CAS on desktop (ADR-0032), the user's local store in managed
 * mode. `Uint8Array` is an ES-lib built-in, so the contract stays platform-free (`types: []`).
 * **Shape only at 1.AD** — the implementations, the `media_objects` retention/GC table, and the
 * refcount surface land with 1.AF; partial-write semantics for `media_delta.partialRef` are
 * deliberately NOT specified here (A3 — reserved, host-implementation-defined).
 */
export interface MediaStore {
  /** Independently scan bounded bytes and return owned actual metadata (ADR-0106). */
  validateMedia(
    handle: string,
    descriptor: Omit<DurableMediaMeta, 'handle' | 'byteLength'> & { readonly byteLength?: number },
  ): Promise<DurableMediaMeta>;
  /**
   * Content-address `bytes` and return the canonical `media://sha256-<64hex>` handle.
   *
   * **For a body already known to be under {@link INLINE_MEDIA_CEILING}** — a small base64 carrier or
   * generated image ([ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §2). It is
   * NOT the general fallback for {@link putStream}: taking a whole `Uint8Array` is precisely the shape that
   * makes "never fully buffered" impossible, so the large-media path must not reach it.
   */
  put(bytes: Uint8Array, mimeType: string): Promise<string>;
  /**
   * Content-address a STREAMED body without ever holding it whole
   * ([ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §2, fulfilling
   * [ADR-0043](../../../docs/decisions/0043-media-egress-failover-rematerialization-ssrf.md) §2's
   * "never fully buffered in process").
   *
   * Optional and absent-tolerant, like the sibling ports on `ExecutionHost`: a host with no streaming write
   * leaves it undefined. What that host may NOT do is silently fall back to {@link put} for a large body —
   * an optional guarantee with a buffering fallback is not a guarantee. The engine refuses the large-media
   * path loudly instead.
   *
   * The implementation writes as it consumes, cleans up a partial write on failure, and publishes the
   * content-addressed handle only once the whole object is durable — so a failed stream leaves no
   * half-object and no handle anyone could resolve.
   */
  putStream?(bytes: AsyncIterable<Uint8Array>, mimeType: string): Promise<string>;
  /** Resolve a handle back to its bytes (display, `save_to`, provider re-upload on failover). */
  get(handle: string): Promise<Uint8Array>;
  /**
   * Resolve a handle to the in-flight carrier a specific provider's egress needs (inline base64
   * under the ceiling, a provider-file re-upload, …). Called by the **engine** before egress —
   * adapters stay pure string→string and never hold a `MediaStore` (ADR-0031 §adapter rule).
   */
  resolveForEgress(handle: string, provider: LlmProviderId): Promise<MediaSource>;
  /**
   * Read a validated byte {@link ByteRange} of a handle's bytes (1.AF/D13,
   * [ADR-0044](../../../docs/decisions/0044-media-access-governance-read-media-save-to-cost.md) §1) — the
   * host byte-delivery **mechanism**: `realpath`+`commonpath` fail-closed path resolution, symlinks OFF,
   * streamed + size-bounded I/O. The engine owns the **policy** — it validates the range against the
   * handle's `byteLength` ({@link validateByteRange}) BEFORE calling this; the host re-bounds defensively
   * against the actual stored size (fail-closed, never trusting a client size). The `read_media` built-in
   * (1.AF) and the 1.AH desktop `read_media(ref)` command share this one mechanism — the gate is never
   * written twice.
   */
  readRange(handle: string, range: ByteRange, signal?: AbortSignalLike): Promise<Uint8Array>;
}

/**
 * A byte range over a handle's bytes (1.AF/D13, ADR-0044 §1) — **inclusive** of both ends (HTTP
 * `Range: bytes=start-end` semantics), so the served length is `end - start + 1`. The engine validates it
 * against the handle's `byteLength` ({@link validateByteRange}) before the host reads it.
 */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/**
 * Validate a requested {@link ByteRange} against a handle's known `byteLength` (1.AF/D13) — the engine-pure
 * byte-delivery **policy** (security-review.md §Media byte delivery). Fail-closed: rejects a non-integer,
 * negative, reversed (`end < start`), or out-of-bounds (`end >= byteLength`) range — never a raw `parseInt`
 * without a bound, never trusting a client-supplied size. Returns the validated range, or a secret-free
 * reason (a range bound, never bytes). Reused by the `read_media` tool + the 1.AH desktop command, so the
 * Range gate is written once.
 */
export function validateByteRange(
  range: ByteRange,
  byteLength: number,
): { ok: true; range: ByteRange } | { ok: false; reason: string } {
  // Guard the policy's OWN `byteLength` input first — this exported primitive fails closed on a bad bound
  // rather than trusting its caller (a future `read_media` caller passes a `nonNegativeInt.optional()`).
  // `Number.isInteger` also rejects NaN/Infinity, which would otherwise make the `end >= byteLength` check
  // silently pass an out-of-bounds range.
  if (!Number.isInteger(byteLength) || byteLength < 0) {
    return { ok: false, reason: 'byteLength must be a non-negative integer' };
  }
  const { start, end } = range;
  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return { ok: false, reason: 'range bounds must be integers' };
  }
  if (start < 0 || end < 0) {
    return { ok: false, reason: 'range bounds must be non-negative' };
  }
  if (end < start) {
    return { ok: false, reason: 'range end must be >= start (not reversed)' };
  }
  if (end >= byteLength) {
    return { ok: false, reason: 'range end is out of bounds for the stored byte length' };
  }
  return { ok: true, range: { start, end } };
}

/**
 * A `read_media` authz scope (1.AF/D12,
 * [ADR-0044](../../../docs/decisions/0044-media-access-governance-read-media-save-to-cost.md) §1): a
 * `session` scope today; `workspace` is **reserved** (documented-not-implemented). A handle's
 * `allowedScopes` is the set of its `session`/`workspace` `media_references` rows ({@link MEDIA_AUTHZ_SCOPE_KINDS}
 * only — a `run`/`node` lifetime row never grants read). Read is granted by scope-set **membership**, never
 * owner-equality — knowing a sha256 is not authorization.
 */
export const ScopeSchema = z.object({
  kind: z.enum(MEDIA_AUTHZ_SCOPE_KINDS),
  // Bounded like the other authored ids (a session/workspace id is a UUID / short slug) so it cannot bloat a
  // `media_references.scope_id` row — matching the mimeType/name ≤255 convention elsewhere in this file.
  id: nonEmptyString.max(255),
});
export type Scope = z.infer<typeof ScopeSchema>;

/**
 * Scope-set membership — the engine-pure half of the `read_media` byte-delivery authz (ADR-0044 §1): is the
 * requesting scope present in a handle's `allowedScopes`? Matched by `kind` **and** `id`; owner-equality is
 * not expressible (the set is the host-read `media_references` session/workspace rows). Reused by the
 * `read_media` built-in tool + the 1.AH desktop command, so the authz check is written once.
 */
export function scopeSetIncludes(allowed: readonly Scope[], requesting: Scope): boolean {
  return allowed.some((scope) => scope.kind === requesting.kind && scope.id === requesting.id);
}

/** Metadata for a produced durable media handle (mirrors the `media_objects` row), collected at the
 *  de-inline choke point so the engine can record the producing run's reference (1.AF/D12c). */
export interface DurableMediaMeta {
  readonly handle: string;
  readonly mimeType: string;
  readonly modality: MediaModality;
  readonly byteLength: number;
  readonly durationMs?: number;
}

/**
 * The host media-reference lifecycle port (1.AF/D12c + D11,
 * [ADR-0042](../../../docs/decisions/0042-engine-media-storage-substrate-mediastore-deinline-retention.md)
 * §3-4): the engine records a produced handle's reference for the producing **run** at the de-inline choke
 * point ({@link recordRunMedia}) and reclaims a run's references at its terminal event ({@link reclaimRun},
 * the D11 sweep). The port itself is optional. When present, `admitProducedMedia` is REQUIRED
 * before publication and a failure refuses that media-bearing value (ADR-0106). Only post-ACK
 * record/reclaim operations are best-effort retention concerns and must never fail the run. The Node
 * reference is `@relavium/db`'s `MediaReferenceStore` behind a host adapter; the pure engine calls only
 * this interface. (A `session`/`workspace` read-grant is the surface/`AgentSession` concern, not this.)
 */
export interface MediaReferencePort {
  /** Mandatory admission before publication; does not grant reads or create run references. */
  admitProducedMedia(batch: readonly DurableMediaMeta[]): void | Promise<void>;
  recordRunMedia(meta: DurableMediaMeta, runId: string): void | Promise<void>;
  reclaimRun(runId: string): void | Promise<void>;
}

/** The result of a {@link MediaWritePort} write — the byte count written, for an observability log only
 *  (never the resolved path or the bytes themselves; security-review.md §Media byte delivery). */
export interface MediaWriteResult {
  readonly bytesWritten: number;
}

/**
 * The host-injected media-write port (1.AF/D16,
 * [ADR-0044](../../../docs/decisions/0044-media-access-governance-read-media-save-to-cost.md) §2) — the
 * `save_to` write **mechanism**. The platform-pure engine resolves an `output` node's `save_to` template
 * (the `{{ run.id }}` namespace) to a **relative** path, resolves its single produced media handle to bytes
 * via {@link MediaStore.get}, and hands `(relativePath, bytes)` to this host port. The **host owns the
 * mechanism**: `realpath`+`commonpath` fail-closed jailing under a configured scope root, symlinks OFF, and
 * the actual filesystem write — the same policy/mechanism delegation as {@link MediaStore.readRange} and
 * `ResolverCapabilities.readFile` (security-review.md §Media byte delivery). The engine never does
 * filesystem I/O and never knows the scope root; it passes a relative path the host jails (so a host with a
 * different sandbox root cannot be escaped from the engine side). **Not** best-effort — `save_to` is a real
 * deliverable, so a write failure fails the `output` node (and the run), unlike the best-effort
 * {@link MediaReferencePort}. A host with no write surface leaves `ExecutionHost.mediaWrite` `undefined`;
 * a `save_to` on such a host fails the node with a clear configuration error (never a silent skip). The
 * Node reference is `@relavium/db`'s `createFilesystemMediaWrite(scopeRoot)`.
 */
export type MediaWritePort = (
  relativePath: string,
  bytes: Uint8Array,
  signal?: AbortSignalLike,
) => Promise<MediaWriteResult>;

/** Queue a walked node's children (array items / Map keys+values / Set values / record values) onto `stack`. */
export function pushMediaWalkChildren(node: object, stack: unknown[]): void {
  // A raw binary buffer has no children worth walking — it cannot contain a media part — and descending
  // into one is actively harmful: `isRecord` is true for a `Uint8Array` (an object, not an Array) and
  // `Object.values` on one yields ONE ENTRY PER BYTE, so a multi-megabyte buffer allocates an array as long
  // as itself and pushes every byte onto the caller's stack. Guarded here rather than at each call site so
  // every walk built on this gets it (`CR-54` found the same hazard in a sibling walk that had its own copy
  // of this function; that copy is now gone).
  if (isBinaryBuffer(node)) {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) stack.push(item);
  } else if (node instanceof Map) {
    for (const [key, item] of node) stack.push(key, item);
  } else if (node instanceof Set) {
    for (const item of node) stack.push(item);
  } else if (isRecord(node)) {
    for (const item of Object.values(node)) stack.push(item);
  }
}

/** A node's {@link DurableMediaMeta} when it is a handle-only durable media part, else `undefined`. */
function durableMediaMetaOf(node: object): DurableMediaMeta | undefined {
  if (!isRecord(node) || node['type'] !== 'media') {
    return undefined;
  }
  const source = node['source'];
  const mimeType = node['mimeType'];
  const byteLength = node['byteLength'];
  if (
    !isRecord(source) ||
    source['kind'] !== 'handle' ||
    typeof source['ref'] !== 'string' ||
    !MEDIA_HANDLE_PATTERN.test(source['ref']) // only a well-formed media://sha256-<64hex> ref is durable-recordable
  ) {
    return undefined;
  }
  if (typeof mimeType !== 'string' || typeof byteLength !== 'number') {
    return undefined; // a handle media part missing its Y3 byteLength is not a recordable durable part
  }
  const modality = mediaModalityOf(mimeType);
  if (modality === undefined) {
    return undefined;
  }
  const meta: DurableMediaMeta = { handle: source['ref'], mimeType, modality, byteLength };
  return typeof node['durationMs'] === 'number'
    ? { ...meta, durationMs: node['durationMs'] }
    : meta;
}

/**
 * Collect the **distinct** durable media handles (+ their metadata) in an already-de-inlined value — every
 * `{ type:'media', mimeType, source:{ kind:'handle', ref }, byteLength }` part. Cycle-safe, deduped by
 * handle. The engine uses it at the emit choke point to record each produced handle's run reference
 * (1.AF/D12c). A part whose mimeType maps to no known modality, or that lacks `byteLength`, is skipped.
 */
export function collectDurableMediaHandles(value: unknown): DurableMediaMeta[] {
  const out: DurableMediaMeta[] = [];
  const seenHandles = new Set<string>();
  const seen = new Set<object>();
  const stack: unknown[] = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (typeof node !== 'object' || node === null || seen.has(node)) {
      continue;
    }
    seen.add(node);
    const meta = durableMediaMetaOf(node);
    if (meta !== undefined && !seenHandles.has(meta.handle)) {
      seenHandles.add(meta.handle);
      out.push(meta);
    }
    pushMediaWalkChildren(node, stack);
  }
  return out;
}

/**
 * The engine-owned flight→durable transform (ADR-0031 §Guardrails B1): replaces every in-flight
 * base64 (or unresolved url) media part with a handle by writing bytes to the `MediaStore`, so
 * the compiler proves what leaves the one emit/persist choke point is handle-only. **Signature
 * reserved at 1.AD; the implementation and the choke-point wiring land with 1.AF** (the typed
 * overload covers seam content; the `unknown` overload covers event payloads / node outputs /
 * checkpoint snapshots a refine cannot reach).
 */
export interface DeInlineMedia {
  (
    parts: readonly ContentPart[],
    store: MediaStore | undefined,
    egress?: MediaEgressHooks,
    beforeStoreWrite?: (unpinnedCount: number) => void,
  ): Promise<DurableContentPart[]>;
  (
    value: unknown,
    store: MediaStore | undefined,
    egress?: MediaEgressHooks,
    beforeStoreWrite?: (unpinnedCount: number) => void,
  ): Promise<unknown>;
}

/**
 * The host-injected media-egress fetch (1.AF/D9, [ADR-0043](../../../docs/decisions/0043-media-egress-failover-rematerialization-ssrf.md)
 * §2/§3): re-host a public-HTTPS `url` media source to its raw bytes, which the engine then
 * content-addresses via {@link MediaStore.put}. The **host** performs the validated I/O — DNS resolve,
 * connect by the validated IP, and re-run the one shared SSRF primitive ({@link isPrivateOrLocalHost} /
 * {@link extractHttpsHost}) on **every redirect hop** — and enforces a streamed, size-bounded body so
 * an over-size response is aborted and never fully buffered. The platform-pure engine supplies only the
 * **decision** to fetch (and binds the per-fetch size bound + `AbortSignal` when it constructs the hook),
 * so the seam type stays a narrow `url → bytes` function — never a socket in `@relavium/shared`. When no
 * hook is wired, `deInlineMedia` hard-fails a `url` source (an un-re-hosted url may never persist, I3).
 */
export interface HostMediaRequest {
  readonly url: string;
  readonly mimeType: string;
  readonly maxBytes: number;
  readonly signal?: AbortSignalLike;
}
export type MediaUrlFetch = (request: HostMediaRequest) => Promise<Uint8Array>;

/**
 * The STREAMING sibling of {@link MediaUrlFetch}
 * ([ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §2).
 *
 * The buffering this closes was never at the store — it was here. A `url → Promise<Uint8Array>` materializes
 * the whole asset before `MediaStore.put` is ever called, so adding a streaming write alone would have left
 * ADR-0043 §2's obligation exactly as unmet as it was. The host enforces the same SSRF-validated connect,
 * per-hop redirect re-validation, size ceiling, timeout and `AbortSignal` as its whole-buffer twin — the
 * difference is only that the bound is applied to the stream as it is consumed, so an over-size response is
 * aborted mid-flight rather than completed and then rejected.
 *
 * The whole-buffer form is kept for sub-ceiling callers; it is not the media path.
 */
export type MediaUrlStream = (request: HostMediaRequest) => AsyncIterable<Uint8Array>;

/**
 * The host media-egress hooks `deInlineMedia` may use to re-host a `url` media source.
 *
 * A bag rather than positional parameters because the two are not interchangeable: `streamUrl` is the one
 * the url path REQUIRES (a url is the unbounded carrier), and `fetchUrl` remains for a caller that already
 * knows its body is sub-ceiling. Absent hooks are not a silent degrade — a url source with no `streamUrl`
 * is refused, per [ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §2.
 */
export interface MediaEgressHooks {
  /** Streamed, SSRF-validated, size-bounded — the media path. */
  readonly streamUrl?: MediaUrlStream;
  /** Whole-buffer form, kept for sub-ceiling callers; never used for a `url` media source. */
  readonly fetchUrl?: MediaUrlFetch;
}

/* ------------------------------------------------------------------------------------------------
 * SSRF range-block — the one shared primitive (1.AE, security-review.md, ADR-0031 §Guardrails)
 *
 * The policy half of the SSRF guard: given a hostname string (post-URL-parse, lowercased,
 * bracket-stripped for IPv6), return whether it is a private, loopback, link-local, CGNAT,
 * or cloud-metadata address that must never be an egress target. The mechanism half
 * (DNS resolution + connect-by-validated-IP + per-hop redirect re-validation) lives in the
 * host-side EgressCapability.fetch implementation — see docs/standards/security-review.md.
 *
 * Every egress caller (provider baseURL, http_request, MCP server URLs, and the media url
 * carrier) reuses this one function — never a second hand-rolled parser.
 * ---------------------------------------------------------------------------------------------- */

/**
 * Returns `true` when `host` is a private, loopback, link-local, CGNAT, or cloud-metadata
 * target under the product's egress policy. This closed list does not establish
 * general routability or classify all reserved and multicast addresses.
 *
 * Accepts an IPv4 dotted-decimal, an IPv6 literal (with or without brackets), or a
 * hostname. IPv4-mapped IPv6 forms like `::ffff:127.0.0.1` and NAT64 `64:ff9b::127.0.0.1`
 * are decoded and re-checked against the IPv4 rules so they cannot bypass the block.
 *
 * This is the **literal-hostname check** only (no DNS resolution). The host-side
 * EgressCapability.fetch resolves the hostname and re-runs this check on every resolved IP,
 * then pins the connection to a validated IP — closing the DNS-rebinding and
 * post-resolution-redirect TOCTOU windows.
 *
 * Canonical test surface: docs/standards/testing.md §Security-critical primitive tests.
 */
export function isPrivateOrLocalHost(host: string): boolean {
  // Normalize BEFORE range-checking so an alternate encoding of a blocked address cannot bypass the
  // block: lowercase, strip the FQDN trailing dot(s) (`localhost.` ≡ `localhost`), decode IPv6 literals
  // to their 8 groups, and canonicalize any numeric-IPv4 form (decimal `2130706433`, hex `0x7f000001`,
  // octal `0177.0.0.1`, inet_aton short forms `a` / `a.b` / `a.b.c`) to dotted-decimal.
  let h = stripTrailingDots(host.toLowerCase());
  if (h.startsWith('[') && h.endsWith(']')) {
    h = h.slice(1, -1); // unbracket an IPv6 literal so parseIpv6Groups sees the bare address
  }

  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }

  if (h.includes(':')) {
    const groups = parseIpv6Groups(h);
    return groups !== null && isPrivateIpv6Groups(groups);
  }

  // Range-check ONLY a successfully-canonicalized dotted-decimal IPv4. A non-numeric host (e.g. `10.ai`,
  // `192.168.fm`) returns null here and must NOT be matched by the dotted-prefix tests — the private
  // hostname suffixes were already handled above, and a resolvable name's authoritative range block is
  // the host-side DNS-resolve+pin (1.AF). (Without this guard the `?? h` fallback wrongly blocked public
  // FQDNs whose first label spells a private-range prefix.)
  const dotted = canonicalizeNumericIpv4(h);
  if (dotted === null) {
    return false;
  }
  return (
    dotted.startsWith('0.') ||
    dotted.startsWith('127.') ||
    dotted.startsWith('10.') ||
    isPrivate172(dotted) ||
    dotted.startsWith('192.168.') ||
    isCgnat100(dotted) ||
    dotted.startsWith('169.254.')
  );
}

/**
 * Whether a host names the **link-local / cloud-metadata** space — a subset of what
 * {@link isPrivateOrLocalHost} blocks, separated out because it is the subset no opt-in may ever reach.
 *
 * `169.254.169.254` is the cloud instance-metadata address on AWS, GCP, Azure and DigitalOcean: an
 * unauthenticated HTTP endpoint that hands out credentials. `0.0.0.0/8` resolves to "this host" on Linux. A
 * local-development MCP server is never at either, so a `host:port` opt-in that could name one is an opt-in
 * to credential theft rather than to local development
 * ([ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §4).
 *
 * The IPv6 forms are covered too, including the IPv4-mapped and 6to4 tunnels that would otherwise smuggle
 * `169.254.169.254` past a dotted-decimal check.
 */
export function isMetadataOrLinkLocal(host: string): boolean {
  let h = stripTrailingDots(host.toLowerCase());
  if (h.startsWith('[') && h.endsWith(']')) {
    h = h.slice(1, -1); // unbracket an IPv6 literal, exactly as the sibling predicate does
  }
  if (h.includes(':')) {
    const groups = parseIpv6Groups(h);
    return groups === null ? false : ipv6IsMetadataOrLinkLocal(groups);
  }
  // Only a canonicalized numeric IPv4 — a NAME is never metadata by its own text, and a name that resolves
  // there is caught where every resolved address is range-checked.
  const dotted = canonicalizeNumericIpv4(h);
  return dotted === null ? false : ipv4IsMetadata(dotted);
}

/**
 * The IPv4 half: the ranges no local-endpoint opt-in may name.
 *
 * Split from the IPv6 half rather than sharing one long body, because the two answer the same question from
 * completely different evidence — and this predicate has already shipped one bug (`::1` read as metadata)
 * that came from an IPv6 case falling through into IPv4 reasoning.
 */
function ipv4IsMetadata(dotted: string): boolean {
  // `169.254.0.0/16` (link-local, and the IMDS address every cloud shares) and `0.0.0.0/8` ("this host").
  if (dotted.startsWith('169.254.') || dotted.startsWith('0.')) return true;
  // **Alibaba Cloud's metadata service at `100.100.100.200`**, inside `100.64.0.0/10` — the CGNAT range,
  // which `isPrivateOrLocalHost` treats as private. Same reasoning as the AWS IPv6 address: private is what
  // the opt-in lifts, so a metadata endpoint inside the private space is reachable through it unless this
  // predicate names it. The whole `/24` rather than the single host, because Alibaba documents sibling
  // endpoints there and a one-address carve-out would be a bypass with a different last octet.
  return dotted.startsWith('100.100.100.');
}

/** AWS IMDS over IPv6 — the fixed `fd00:ec2::254`, inside the ULA range treated as private elsewhere. */
function isAwsImdsV6(groups: readonly number[]): boolean {
  return (
    groups[0] === 0xfd00 &&
    groups[1] === 0x0ec2 &&
    groups.slice(2, 7).every((g) => g === 0) &&
    groups[7] === 0x254
  );
}

/** `::` and `::1` — the unspecified and loopback addresses, neither of them metadata. */
function isUnspecifiedOrLoopbackV6(groups: readonly number[]): boolean {
  if (groups.every((g) => g === 0)) return true;
  return groups.slice(0, 7).every((g) => g === 0) && groups[7] === 1;
}

/**
 * The embedded-IPv4 tunnel forms, or `null` when this is not one.
 *
 * Same order and same reasoning as `isPrivateIpv6Groups`: `::ffff:a.b.c.d` (mapped), `::a.b.c.d` (compatible)
 * and `64:ff9b::/96` (NAT64) put the address in the low 32 bits; `2002::/16` (6to4) puts it in bits 16–47.
 * Without them `::ffff:169.254.169.254` would walk straight past a dotted-decimal check.
 */
function tunnelledIpv4(groups: readonly number[]): string | null {
  const first = groups[0] ?? 0;
  const zeroHigh = groups.slice(0, 5).every((g) => g === 0);
  if (zeroHigh && (groups[5] === 0xffff || groups[5] === 0)) {
    return ipv4FromGroups(groups[6] ?? 0, groups[7] ?? 0);
  }
  if (first === 0x0064 && groups[1] === 0xff9b && groups.slice(2, 6).every((g) => g === 0)) {
    return ipv4FromGroups(groups[6] ?? 0, groups[7] ?? 0);
  }
  if (first === 0x2002) return ipv4FromGroups(groups[1] ?? 0, groups[2] ?? 0);
  return null;
}

/**
 * The IPv6 half.
 *
 * **Order is load-bearing.** `::`/`::1` must be answered BEFORE the tunnel forms — without that, `::1` falls
 * into the IPv4-compatible branch, reads as `0.0.0.1`, matches the `0.` prefix and is reported as metadata,
 * which is how a plain loopback MCP endpoint once got refused with the wrong reason.
 */
function ipv6IsMetadataOrLinkLocal(groups: readonly number[]): boolean {
  const first = groups[0] ?? 0;
  if (first >= 0xfe80 && first <= 0xfebf) return true; // fe80::/10
  if (isAwsImdsV6(groups)) return true;
  if (isUnspecifiedOrLoopbackV6(groups)) return false;
  const tunnelled = tunnelledIpv4(groups);
  return tunnelled === null ? false : isMetadataOrLinkLocal(tunnelled);
}

/** Block the 172.16/12 private range (172.16.0.0 – 172.31.255.255) on a dotted-decimal host. */
function isPrivate172(h: string): boolean {
  const m = /^172\.(\d{1,3})\./.exec(h);
  if (m === null) return false;
  const octet = Number(m[1]);
  return octet >= 16 && octet <= 31;
}

/** Block the 100.64/10 CGNAT range (100.64.0.0 – 100.127.255.255) on a dotted-decimal host. */
function isCgnat100(h: string): boolean {
  const m = /^100\.(\d{1,3})\./.exec(h);
  if (m === null) return false;
  const octet = Number(m[1]);
  return octet >= 64 && octet <= 127;
}

/** Strip FQDN trailing dot(s) without a quantified regex (`host.` ≡ `host`; ReDoS-free, S5852-clean). */
function stripTrailingDots(host: string): string {
  let result = host;
  while (result.endsWith('.')) {
    result = result.slice(0, -1);
  }
  return result;
}

/** Parse one inet_aton IPv4 part — decimal, `0x`-hex, or `0`-octal — to its value, or `null` if non-numeric. */
function parseIpv4Octet(part: string): number | null {
  let value: number;
  if (/^0x[0-9a-f]+$/.test(part)) {
    value = Number.parseInt(part.slice(2), 16);
  } else if (/^0[0-7]*$/.test(part)) {
    value = part.length === 1 ? 0 : Number.parseInt(part.slice(1), 8);
  } else if (/^[1-9]\d*$/.test(part)) {
    value = Number.parseInt(part, 10);
  } else {
    return null;
  }
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Pack inet_aton parts to dotted-decimal: each leading part is one byte, the last fills the remaining
 * low-order bytes. Returns `null` if a leading part exceeds one byte or the final part overflows its bytes.
 */
function packIpv4(values: readonly number[]): string | null {
  const lastIndex = values.length - 1;
  for (let i = 0; i < lastIndex; i++) {
    if ((values[i] ?? 0) > 0xff) {
      return null;
    }
  }
  if ((values[lastIndex] ?? 0) >= 2 ** (8 * (4 - lastIndex))) {
    return null;
  }
  let ipNum = values[lastIndex] ?? 0;
  for (let i = 0; i < lastIndex; i++) {
    ipNum += (values[i] ?? 0) * 2 ** (8 * (3 - i));
  }
  return `${Math.floor(ipNum / 2 ** 24) % 256}.${Math.floor(ipNum / 2 ** 16) % 256}.${
    Math.floor(ipNum / 2 ** 8) % 256
  }.${ipNum % 256}`;
}

/**
 * Canonicalize a numeric IPv4 authority — decimal, `0x`-hex, or `0`-octal parts, in inet_aton's 1–4
 * part short forms (`a`, `a.b`, `a.b.c`, `a.b.c.d`) — to dotted-decimal, or `null` when the host is not
 * an all-numeric IPv4 form. Closes the decimal/hex/octal encoding bypasses a prefix-only check would miss.
 */
function canonicalizeNumericIpv4(host: string): string | null {
  const parts = host.split('.');
  if (parts.length < 1 || parts.length > 4) {
    return null;
  }
  const values: number[] = [];
  for (const part of parts) {
    const value = parseIpv4Octet(part);
    if (value === null) {
      return null;
    }
    values.push(value);
  }
  return packIpv4(values);
}

/**
 * Substitute a trailing embedded IPv4 (`…:a.b.c.d`) with two hex groups IN PLACE — keeping the preceding
 * colons (incl. a `::`) intact (`64:ff9b::127.0.0.1` → `64:ff9b::7f00:1`). Returns the string unchanged
 * when there is no embedded IPv4, or `null` if the embedded tail is not a valid IPv4.
 */
function substituteEmbeddedIpv4(s: string): string | null {
  const lastColon = s.lastIndexOf(':');
  if (lastColon === -1 || !s.slice(lastColon + 1).includes('.')) {
    return s;
  }
  const dotted = canonicalizeNumericIpv4(s.slice(lastColon + 1));
  if (dotted === null) {
    return null;
  }
  const o = dotted.split('.').map(Number);
  const hi = (((o[0] ?? 0) << 8) | (o[1] ?? 0)).toString(16);
  const lo = (((o[2] ?? 0) << 8) | (o[3] ?? 0)).toString(16);
  return `${s.slice(0, lastColon + 1)}${hi}:${lo}`;
}

/** Expand an all-hex IPv6 literal (with at most one `::`) to its 16-bit groups, or `null` if malformed. */
function expandIpv6(s: string): number[] | null {
  const doubleColon = s.indexOf('::');
  if (doubleColon === -1) {
    return s === '' ? [] : s.split(':').map((seg) => Number.parseInt(seg, 16));
  }
  const beforeSegs = s.slice(0, doubleColon) === '' ? [] : s.slice(0, doubleColon).split(':');
  const afterSegs = s.slice(doubleColon + 2) === '' ? [] : s.slice(doubleColon + 2).split(':');
  const known = beforeSegs.length + afterSegs.length;
  if (known >= 8) {
    return null; // a `::` must elide ≥1 zero group (RFC 4291 §2.2); 8 explicit groups + `::` is malformed
  }
  return [
    ...beforeSegs.map((seg) => Number.parseInt(seg, 16)),
    ...new Array<number>(8 - known).fill(0),
    ...afterSegs.map((seg) => Number.parseInt(seg, 16)),
  ];
}

/**
 * Parse an IPv6 literal (bracket-stripped; optional `%zone`; optional trailing embedded IPv4) into its
 * eight 16-bit groups, expanding `::`. Returns `null` if it is not a well-formed IPv6 literal — so a
 * compressed/expanded/zero-padded form (`0::1`, `0000:…:0001`) decodes to the same groups as `::1`.
 */
function parseIpv6Groups(host: string): number[] | null {
  const substituted = substituteEmbeddedIpv4(host.split('%')[0] ?? host);
  if (substituted === null) {
    return null;
  }
  const groups = expandIpv6(substituted);
  if (groups?.length !== 8) {
    return null;
  }
  for (const group of groups) {
    if (!Number.isInteger(group) || group < 0 || group > 0xffff) {
      return null;
    }
  }
  return groups;
}

/**
 * Range-check decoded IPv6 groups: unspecified (`::`), loopback (`::1`), link-local (`fe80::/10`),
 * unique-local (`fc00::/7`), and the IPv4-embedding forms — IPv4-mapped (`::ffff:a.b.c.d`), the deprecated
 * IPv4-compatible (`::a.b.c.d`, RFC 4291 §2.5.5.1), NAT64 (`64:ff9b::a.b.c.d`), and 6to4 (`2002:a.b.c.d::/48`,
 * the IPv4 in bits 16-47) — which are re-checked through the IPv4 rules so a private/loopback IPv4 cannot
 * tunnel past the block inside an IPv6 literal.
 */
function isPrivateIpv6Groups(g: number[]): boolean {
  if (g.every((x) => x === 0)) {
    return true; // ::
  }
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) {
    return true; // ::1 loopback
  }
  if (((g[0] ?? 0) & 0xffc0) === 0xfe80) {
    return true; // fe80::/10 link-local
  }
  if (((g[0] ?? 0) & 0xfe00) === 0xfc00) {
    return true; // fc00::/7 unique-local
  }
  const zeroHigh = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  if (zeroHigh && g[4] === 0 && g[5] === 0xffff) {
    return isPrivateOrLocalHost(ipv4FromGroups(g[6] ?? 0, g[7] ?? 0)); // ::ffff:a.b.c.d (IPv4-mapped)
  }
  if (zeroHigh && g[4] === 0 && g[5] === 0) {
    // ::a.b.c.d — deprecated IPv4-COMPATIBLE IPv6 (high 96 bits zero, NOT the ::ffff: mapped form). `::` and
    // `::1` already returned above, so any remaining low-32-bits value re-checks the embedded IPv4 — else
    // `::127.0.0.1` (`::7f00:1`) / `::169.254.169.254` would tunnel a private/metadata IPv4 past the block.
    return isPrivateOrLocalHost(ipv4FromGroups(g[6] ?? 0, g[7] ?? 0));
  }
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return isPrivateOrLocalHost(ipv4FromGroups(g[6] ?? 0, g[7] ?? 0)); // 64:ff9b::/96 NAT64
  }
  if (g[0] === 0x2002) {
    return isPrivateOrLocalHost(ipv4FromGroups(g[1] ?? 0, g[2] ?? 0)); // 2002::/16 6to4 — IPv4 in bits 16-47
  }
  return false;
}

/** Reassemble two 16-bit IPv6 groups into a dotted-decimal IPv4 (the embedded-IPv4 low 32 bits). */
function ipv4FromGroups(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

/** The HTTPS authority — everything between `https://` and the first `/`, `?`, or `#`. The single source
 *  for the two URL policy helpers below, so their scheme + capture can never drift apart. */
const HTTPS_AUTHORITY_PATTERN = /^https:\/\/([^/?#]+)/i;

/** The `http`/`https`/`ws`/`wss` authority, with the scheme captured. One grammar, four schemes — see
 *  {@link extractEgressAuthority} for why the plaintext and websocket forms are parsed at all. */
const EGRESS_AUTHORITY_PATTERN = /^(https?|wss?):\/\/([^/?#]+)/i;

/** An egress target's scheme, host and port — the shape a connect-by-validated-IP dialer needs. */
export interface EgressAuthority {
  /** Lowercased. `ws`/`wss` are parsed because MCP declares them; a dialer must still refuse what it cannot dial. */
  readonly scheme: 'http' | 'https' | 'ws' | 'wss';
  /** Lowercased, brackets stripped, trailing FQDN dots removed. */
  readonly host: string;
  /** The explicit port, or the scheme default (443 / 80). */
  readonly port: number;
  readonly hasCredentials: boolean;
}

/**
 * Parse an `http(s)` URL's authority into scheme + host + **port**.
 *
 * **The port is why this exists.** `extractHttpsHost` deliberately drops it, which is right for an
 * exact-FQDN allowlist and wrong for the one place a policy is scoped to a `host:port` pair: the MCP
 * `allow_local_endpoint` opt-in, where relaxing the private-range block for `localhost:4000` must NOT also
 * reach `localhost:6379` or `localhost:22` (`SEC-EGRESS-3`,
 * [ADR-0053](../../../docs/decisions/0053-mcp-network-transport-egress-security.md) §3,
 * [ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md) §2.2/§4).
 *
 * **The plaintext scheme is the other half**, and it is admitted here rather than in a caller because a
 * second URL parser beside this one is precisely what [ADR-0029](../../../docs/decisions/0029-tool-policy-hardening.md) (d)'s
 * one-primitive rule exists to prevent. Admitting `http` at the PARSE level grants nothing: the policy that
 * decides whether plaintext is acceptable lives in the dialer, which permits it only for a target that
 * resolves private AND matches an authored `host:port`.
 *
 * **`ws`/`wss` are parsed too**, because MCP's authored transport vocabulary includes them
 * ([ADR-0053](../../../docs/decisions/0053-mcp-network-transport-egress-security.md) §1) and the authority
 * grammar is identical — the alternative was normalizing `ws://` to `http://` before parsing, which is a
 * rewrite of the very bytes a security check is about. Parsing a scheme grants nothing: a dialer that cannot
 * speak it must still refuse it, and `connectValidated` does.
 *
 * Returns `null` for any other scheme or a malformed authority — the same fail-closed answer, and for the same
 * reasons, as its HTTPS-only sibling: a smuggling character or a percent-encoded authority is never a literal
 * host.
 */
function normalizeScheme(raw: string): EgressAuthority['scheme'] | null {
  const lower = raw.toLowerCase();
  // A lookup rather than a cast — the project forbids an unsafe `as`, and a member the pattern could match
  // but this list forgot must fail closed rather than be coerced into the nearest neighbour.
  const schemes: readonly EgressAuthority['scheme'][] = ['http', 'https', 'ws', 'wss'];
  return schemes.find((candidate) => candidate === lower) ?? null;
}

/** The stricter chat ceiling is applied to the raw host before the generic parser folds it. */
export function normalizeChatHttpDomain(value: string): string | null {
  if (value.length > 254 || /[^A-Za-z0-9.-]/u.test(value)) return null;
  const host = (value.endsWith('.') ? value.slice(0, -1) : value).toLowerCase();
  if (host.length > 253) return null;
  const labels = host.split('.');
  const last = labels.at(-1);
  // WHATWG treats a final run of digits or a hexadecimal number (including bare 0x)
  // as an IPv4 candidate. Never grant such a spelling as a DNS name.
  if (
    labels.length < 2 ||
    last === undefined ||
    /^(?:[0-9]+|0x[0-9a-f]*|local|localhost|internal)$/u.test(last)
  )
    return null;
  return labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))
    ? host
    : null;
}

export function extractChatHttpAuthority(url: string): EgressAuthority | null {
  // Chat requires the original DNS spelling. The common parser folds case
  // and root dots, and its code also ships in the pinned catalog validator.
  // Keep chat policy here and leave all port and credential parsing to it.
  const raw = EGRESS_AUTHORITY_PATTERN.exec(url)?.[2];
  if (!raw || raw.endsWith(':')) return null;
  const colon = raw.indexOf(':');
  const domain = normalizeChatHttpDomain(colon < 0 ? raw : raw.slice(0, colon));
  if (domain === null) return null;
  const parsed = extractEgressAuthority(url);
  return parsed?.scheme === 'https' && !parsed.hasCredentials && parsed.host === domain
    ? parsed
    : null;
}

/** Exact DNS membership. The independent HTTPS origin check may additionally constrain the port. */
export function chatHttpPermits(domains: readonly string[], url: string): boolean {
  const parsed = extractChatHttpAuthority(url);
  return (
    parsed !== null && domains.some((domain) => normalizeChatHttpDomain(domain) === parsed.host)
  );
}

export function extractEgressAuthority(url: string): EgressAuthority | null {
  const match = EGRESS_AUTHORITY_PATTERN.exec(url);
  if (match === null) {
    return null;
  }
  const scheme = normalizeScheme(match[1] ?? '');
  if (scheme === null) {
    return null;
  }
  const rawAuthority = match[2] ?? '';
  if (hasSmugglingChar(rawAuthority) || rawAuthority.includes('%')) {
    return null;
  }
  let authority = rawAuthority;
  let hasCredentials = false;
  const at = authority.lastIndexOf('@');
  if (at !== -1) {
    hasCredentials = true;
    authority = authority.slice(at + 1);
  }
  let host: string;
  let portPart: string;
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end === -1) {
      return null; // unmatched IPv6 bracket — malformed authority, fail closed
    }
    host = authority.slice(1, end);
    const rest = authority.slice(end + 1);
    if (rest !== '' && !rest.startsWith(':')) {
      return null; // trailing junk after the bracket is not a port — fail closed
    }
    portPart = rest.startsWith(':') ? rest.slice(1) : '';
  } else {
    const colon = authority.indexOf(':');
    host = colon === -1 ? authority : authority.slice(0, colon);
    portPart = colon === -1 ? '' : authority.slice(colon + 1);
  }
  if (host === '') {
    return null;
  }
  const defaultPort = scheme === 'https' || scheme === 'wss' ? 443 : 80;
  let port = defaultPort;
  if (portPart !== '') {
    // Digits only: a `:80abc` or a `:` with nothing after it is a malformed authority, not a default.
    if (!/^\d+$/.test(portPart)) return null;
    port = Number.parseInt(portPart, 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  }
  return { scheme, host: stripTrailingDots(host.toLowerCase()), port, hasCredentials };
}

/**
 * Returns `true` when an **HTTPS** URL string contains credentials (`user:pass@`) in its authority component.
 * Used by the SSRF policy to reject URLs that embed secrets in the URL itself (security-review.md).
 *
 * **HTTPS-only, and that is now a real limitation rather than a tautology.** It matches
 * {@link extractHttpsHost}, and its callers — the OpenAI adapter's base-url check and `relavium provider` —
 * are HTTPS-only by their own rules, so for them a non-HTTPS url is refused on scheme before this is
 * consulted. That was the whole story until [ADR-0088](../../../docs/decisions/0088-the-mcp-boundary-is-hostile.md)
 * §4 admitted a plaintext local endpoint: `validateEgressTarget` calls this AND then checks
 * `parsed.hasCredentials` from {@link extractEgressAuthority}, which is scheme-agnostic, and it is that second
 * check — not this one — that catches `http://user:pass@localhost:4000`. A new caller on a path that can carry
 * `http`, `ws` or `wss` must use `extractEgressAuthority`; this function will answer `false` for all three.
 */
export function urlHasCredentials(url: string): boolean {
  const match = HTTPS_AUTHORITY_PATTERN.exec(url);
  if (match === null) return false;
  return match[1]?.includes('@') ?? false;
}

/**
 * Extract the lowercased host from an HTTPS URL, plus whether the URL's authority contains embedded
 * credentials. Pure string parsing (no URL global — the engine-purity `lib` has no DOM). Returns
 * `null` for a non-HTTPS URL or a malformed authority. The host has any FQDN trailing dot(s) stripped
 * (`host.` ≡ `host`) so a trailing-dot form cannot bypass an exact-FQDN allowlist or the range block.
 *
 * This is the exact-FQDN **policy** half; the SSRF range-block ({@link isPrivateOrLocalHost} +
 * host-side DNS resolution) is the host's job. Shared by the media-url validator
 * ({@link refineInFlightMediaPart}) and the engine's `enforceHttpEgress`.
 */
export function extractHttpsHost(url: string): { host: string; hasCredentials: boolean } | null {
  // ONE parser. This was a near-copy of {@link extractEgressAuthority}'s body until the local-endpoint
  // policy needed the port; keeping both would have been the second URL parser ADR-0029 (d) forbids, and
  // the two would have drifted at the first fix applied to only one of them.
  const authority = extractEgressAuthority(url);
  // `authority?.scheme` reads the two failures as one — malformed and not-https both mean "not a usable
  // HTTPS authority" here, and neither needs to be distinguished by the caller.
  if (authority?.scheme !== 'https') {
    return null;
  }
  return { host: authority.host, hasCredentials: authority.hasCredentials };
}

/**
 * Reject authority strings containing C0 controls, DEL, or backslash — smuggling
 * attacks that exploit URL parser differences (e.g. `\r`, `\n`, `\0`, `\\`).
 */
function hasSmugglingChar(authority: string): boolean {
  for (let i = 0; i < authority.length; i++) {
    const code = authority.codePointAt(i) ?? Number.NaN;
    if (code <= 0x20 || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------------------------------------
 * Cancellation
 * ---------------------------------------------------------------------------------------------- */

/**
 * The minimal structural cancellation handle the seam and the engine thread through. A real
 * `AbortSignal` (Node ≥15, browsers, Bun) structurally satisfies it, so the platform-free code —
 * `shared`, `core`, and the `@relavium/llm` **seam** — needs neither the DOM lib nor `@types/node`
 * (the strict base's `lib: ["ES2023"]` has no `AbortSignal`); cancellation is expressed in this type
 * instead. (`@relavium/llm`'s *adapters* import the provider SDKs and so do pull in `@types/node`,
 * but the seam types never name a Node/DOM type — enforced by tsconfig.seam.json.) The surface
 * passes a real signal; engine code only observes `aborted` and (de)registers an abort listener.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  addEventListener(type: 'abort', listener: () => void): void;
  removeEventListener(type: 'abort', listener: () => void): void;
}
