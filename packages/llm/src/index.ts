/**
 * `@relavium/llm` public surface — the frozen `LLMProvider` seam (ADR-0011). Curated, not
 * `export *`: only the seam contract is public. Provider adapters (1.C/1.G/1.H), the
 * `FallbackChain` runner (1.K), and the `CostTracker` (1.B) extend this surface as they land.
 */

export { LlmRequestEvidenceSchema, type LlmRequestEvidence } from './request-evidence.js';

export {
  ProviderIdSchema,
  BuiltInProviderIdSchema,
  ToolDefSchema,
  LlmRoleSchema,
  LlmMessageSchema,
  ToolChoiceSchema,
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
  CapabilityFlagsSchema,
  MediaCapabilitiesSchema,
  ModalitySetSchema,
  LlmErrorKindSchema,
  LlmErrorSchema,
  ResponseFormatSchema,
  LlmRequestSchema,
  LlmResultSchema,
  StreamChunkSchema,
  MediaGenRequestSchema,
  MediaGenResultSchema,
  MediaJobStatusSchema,
  // ADR-0064 live model catalog — the seam's live-discovery projection (no vendor type crosses).
  ModelListingSchema,
} from './types.js';

export type {
  ProviderId,
  BuiltInProviderId,
  ToolDef,
  LlmRole,
  LlmMessage,
  ToolChoice,
  Usage,
  MediaUnitsEntry,
  UsageEvidence,
  KnownUsageQuantities,
  UsageEvidenceReason,
  CapabilityFlags,
  // ADR-0062 context-compaction: the seam input to LlmProvider.estimateTokens.
  EstimateTokensInput,
  MediaCapabilities,
  ModalitySet,
  LlmErrorKind,
  LlmError,
  ResponseFormat,
  LlmRequest,
  LlmResult,
  StreamChunk,
  MediaGenRequest,
  MediaGenResult,
  MediaJobStatus,
  // ADR-0064 — the live model-discovery entry returned by LlmProvider.listModels?.
  ModelListing,
  LlmProvider,
  LlmInvocationOptions,
} from './types.js';

// The shared-owned seam substrate, re-exported so callers import it from the seam (single
// canonical home — `@relavium/shared` owns it; the dependency direction is `shared → llm`).
// The media shapes (ADR-0031, 1.AD) live in `@relavium/shared/src/content.ts` for the same reason.
export {
  ContentPartSchema,
  StopReasonSchema,
  DurableContentPartSchema,
  MediaPartSchema,
  DurableMediaPartSchema,
  MediaSourceSchema,
  DurableMediaSourceSchema,
  INLINE_MEDIA_CEILING,
  MEDIA_MESSAGE_CAPS,
  MEDIA_URL_SOURCE_ENABLED,
  MEDIA_HANDLE_PATTERN,
  MEDIA_MODALITIES,
  MediaMimeTypeSchema,
  OUTPUT_MODALITIES,
  MEDIA_BILLED_MODALITIES,
  // ADR-0064 — the provider `kind` protocol vocabulary (shared-owned; the seam surfaces it here).
  PROVIDER_KINDS,
  mediaModalityOf,
  decodedBase64ByteLength,
  containsInlineMediaBytes,
  refineInFlightMediaPart,
  persistableMediaRefine,
} from '@relavium/shared';
export type {
  ContentPart,
  StopReason,
  AbortSignalLike,
  DurableContentPart,
  MediaPart,
  DurableMediaPart,
  MediaSource,
  DurableMediaSource,
  MediaModality,
  OutputModality,
  MediaBilledModality,
  ProviderKind,
  MediaStore,
  DeInlineMedia,
} from '@relavium/shared';

// Typed config/validation errors (1.B/1.E/1.D).
export {
  LlmConfigError,
  UnknownModelError,
  ToolSchemaError,
  UnsupportedCapabilityError,
  UnsupportedRequestDataError,
  InvalidBaseUrlError,
  InvalidTokenEstimateError,
} from './errors.js';
export type { LlmConfigErrorCode } from './errors.js';

export {
  evaluateModelOperation,
  restrictModelByAccount,
  compareModelDecisions,
  registrationScope,
} from './model-operation.js';
export type { ModelOperationFacts, ModelOperationDecision } from './model-operation.js';

// Capability gating + the providerOptions escape hatch (1.D).
export {
  toolProtocolRestriction,
  requiredCapabilities,
  supportsRequest,
  isOutputCombinationSupported,
  assertSupported,
  assertStreamable,
} from './capabilities.js';
export type { Capability } from './capabilities.js';

// LlmError classification — the fallback contract (1.I).
export {
  RETRYABLE_KINDS,
  isRetryable,
  kindFromHttpStatus,
  makeLlmError,
  snapshotLlmError,
  LlmProviderError,
  // The defense-in-depth secret backstop `makeLlmError` already applies to every adapter error. Exported so a
  // SURFACE can run it on arbitrary text it is about to print — a CLI failure path can carry a provider
  // response body, an MCP error or a tool result, and terminal-control sanitization does nothing about a key.
  scrubSecrets,
} from './llm-error.js';

// CostTracker + the canonical model-pricing table (1.B).
// The hand-typed price table is GONE from this surface (ADR-0071 §1), and so are the id guards it fed:
// `MODEL_PRICING`, `KNOWN_MODEL_IDS`, `isCanonicalModelId`, `CanonicalModelId`, and `modelSupportsReasoning`.
//
// `isCanonicalModelId` asked "is this one of OUR models". The honest question is "can we price this one", and a
// user-priced model is perfectly billable while never having been canonical — `priceModel`'s own throw answers it.
// `modelSupportsReasoning` asked "does this model reason", which is not the question the wire asks at all
// (`gpt-5.4-pro` reasons AND rejects `low`); `effortTiersFor` is the answer.
//
// `ModelPricing` survives as the CONTRACT — the CostTracker bills against it and a `models pricing` row IS one.
export { contextWindowForModel } from './pricing.js';
export type { ModelPricing } from './pricing.js';
// The pure live/static/user merge helper (ADR-0064 §6) — reused by every surface's model catalog / picker.
export { collapseAliasDatedPinPairs, datedPinBase, mergeModelCatalog } from './model-catalog.js';
export type { ModelCatalogEntry, MergeModelCatalogInput, PricingSource } from './model-catalog.js';
export {
  canBillCacheWrites,
  canUseExplicitPromptCache,
  priceModel,
  cost,
  mediaCost,
  CostTracker,
} from './cost-tracker.js';
export type { CostUpdate, MediaCost, PricingOverlay } from './cost-tracker.js';
export {
  estimateMaxNextCost,
  estimateResolvedNextCost,
  estimateResolvedRequestCost,
  estimateMediaCost,
} from './budget-estimator.js';
export type {
  MediaUnitsEstimate,
  MediaEstimateBasis,
  RequestEstimateBasis,
  ResolvedRequestEstimate,
} from './budget-estimator.js';

// FallbackChain runner — fallback policy outside the adapters (1.K).
export { ModelInteraction } from './interaction.js';
export {
  dispatchedFailure,
  FallbackChain,
  withFallback,
  stripReasoningParts,
} from './fallback-chain.js';
export {
  hasScopedSpending,
  supportsChatTitle,
  chatTitleOutputLimit,
  quoteScopedSpend,
  scopedChargeUncertainty,
} from './scoped-spending.js';
export type {
  FallbackPlanEntry,
  FallbackChainOptions,
  AttemptRecord,
  AttemptOutcome,
  BackoffStrategy,
  PreAttemptHook,
  PreAttemptInfo,
} from './fallback-chain.js';

// ToolNormalizer (1.E).
export {
  toWire,
  reshapeForGemini,
  GeminiToolCallIds,
  normalizeToolCall,
} from './tool-normalizer.js';
export type {
  ToolWire,
  OpenAiToolWire,
  AnthropicToolWire,
  GeminiToolWire,
} from './tool-normalizer.js';

// Default keyless provider registry — the provider→adapter mapping a host wires into
// `resolveProvider` (ADR-0038); the key is injected per call via `keyFor`, never here (ADR-0011).
// `providerKind` derives the ADR-0064 protocol `kind` from a provider id (used by the later merge/refresh steps).
// `createCustomOpenAiProvider` builds a per-provider OpenAI-compatible adapter for a custom base_url (ADR-0065 §3, S9).
export {
  configuredEndpointKind,
  createCustomOpenAiProvider,
  createProfiledProvider,
  defaultProviders,
  providerKind,
} from './providers.js';

// --- The generated model catalog (ADR-0071) ------------------------------------------------
// The reasoning CONTROL is per-model data now, not a per-adapter assumption. The host projects a model's
// ACCEPTED TIERS from it (`resolveEffortTiers`), so a tier the model would reject never reaches the wire.
export { catalogModel, effortTiersFor, modelAccepts } from './catalog/lookup.js';
// The generated snapshot itself + its pricing projection (ADR-0071 §1) — what `MODEL_PRICING` used to be.
// `CATALOG_SHA256` is the snapshot's content hash — the host gates its SHA-based DB re-seed on it (ADR-0072 §6).
export { CATALOG_SNAPSHOT, CATALOG_SHA256 } from './catalog/snapshot.js';
// The version of the normalized CatalogModel SHAPE stored in the DB mirror; the host admits a stored row only when
// it matches (ADR-0072 §6). Bumped when the normalizer's money/wire output shape changes.
export { CATALOG_SCHEMA_VERSION } from './catalog/catalog-model.js';
export { catalogPricing, toPricing, pricedModelIds } from './catalog/pricing.js';
// The refresh seam (ADR-0071 §4): the HOST fetches models.dev and installs the result; `@relavium/llm` does no I/O.
// Additive only — the shipped snapshot is the floor, so a bad payload degrades to it rather than to a blank catalog.
// `admitRefreshedModels` is the SHARED pure gate (ADR-0072 point 3): the host DB writer applies the identical
// additive-admission rule the in-memory install does, so neither path can lower a shipped price or admit an unpriced
// long-tail row — and the dependency direction stays apps/cli → @relavium/llm.
export {
  admitRefreshedModels,
  installCatalogRefresh,
  clearCatalogRefresh,
  catalogModelIds,
} from './catalog/lookup.js';
export { CATALOG_PROVIDER_KEYS } from './catalog/catalog-providers.js';
export { normalizeCatalog, ModelsDevPayloadSchema } from './catalog/models-dev-schema.js';
export type {
  CatalogModel,
  CatalogPriceTier,
  ReasoningControls,
  RequestCapabilities,
} from './catalog/catalog-model.js';
export {
  acceptedTiers,
  canDisableReasoning,
  openAiWireValue,
  reasoningControlShape,
  reasoningWithheldByCap,
  wireValueFor,
  CANONICAL_ON_TIER,
} from './reasoning-wire.js';
// The shared captured wire-cap/reservation policy (ADR-0071/0101), including native escape-hatch evidence.
export {
  cappedMaxTokens,
  DEFAULT_OUTPUT_TOKENS_ESTIMATE,
  prepareOutputCapPlan,
  outputTokensReservation,
  outputCapPlanForRequest,
  prepareOutputCapRequest,
  assertOutputCapPlanMatches,
  InvalidOutputCapPlanError,
  ownLlmRequest,
  selectOwnedRequest,
  withOwnedRequestSignal,
  withoutOwnedRequestTools,
  ownedRequestSupportReason,
  ownedRequestShape,
  ownedRequestSource,
} from './output-cap.js';
export type {
  EndpointKind,
  OutputCapInputs,
  OutputCapIdentity,
  PreparedOutputCapPlan,
  OwnedLlmRequest,
  LlmRequestConstruction,
  RequestCandidate,
} from './output-cap.js';
// The per-attempt provider deadline (ADR-0082 §5–§7) and the deadline vocabulary it reads from
// `@relavium/shared` (ADR-0085 §9). §9 says this package "re-exports it" — `attempt-deadline.ts` did, but
// nothing re-exported `attempt-deadline.ts` from the root, so no consumer of `@relavium/llm` could reach
// either symbol and the obligation was satisfied only on paper. `DEFAULT_ATTEMPT_TIMEOUT_MS` is the half
// that genuinely belongs here: the mechanism is generic, but this NUMBER is a statement about provider
// latency and belongs with the seam that knows about providers.
export {
  openDeadline,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  type AbortControllerLike,
  type DeadlineOutcome,
  type DeadlineScope,
  type SetDeadlineTimer,
} from './attempt-deadline.js';

export {
  estimateRequestTokens,
  estimateTextTokens,
  MEDIA_INPUT_TOKENS,
  UNSERIALIZABLE_INPUT_TOKENS,
} from './request-estimator.js';

export { invokeMediaWithDispatch, ProviderInvocationWork } from './adapters/invocation-work.js';
