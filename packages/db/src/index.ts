/**
 * `@relavium/db` — the Drizzle schema, the local SQLite client, and the migration
 * runner for Relavium's run history, event log, and cost data. **One schema, two
 * dialects** ([ADR-0005](../../../docs/decisions/0005-sqlite-drizzle-local-postgres-cloud.md));
 * the canonical DDL is [database-schema.md](../../../docs/reference/shared-core/database-schema.md).
 *
 * Curated public surface: the schema tables + their inferred row types, and the client
 * factory / migration runner. Internal column helpers in `schema.ts` are not exported.
 */

export { createModelSelectionStore, ModelSelectionError } from './model-selection-store.js';
export {
  llmProviders,
  modelCatalog,
  agents,
  workflows,
  runs,
  stepExecutions,
  messages,
  runEvents,
  runCosts,
  agentSessions,
  sessionMessages,
  sessionUsageCoverage,
  sessionUsageInvocations,
  mediaObjects,
  mediaReferences,
} from './schema.js';

export type {
  LlmProviderRow,
  NewLlmProviderRow,
  ModelCatalogRow,
  NewModelCatalogRow,
  AgentRow,
  NewAgentRow,
  WorkflowRow,
  NewWorkflowRow,
  RunRow,
  NewRunRow,
  StepExecutionRow,
  NewStepExecutionRow,
  MessageRow,
  NewMessageRow,
  RunEventRow,
  NewRunEventRow,
  RunCostRow,
  NewRunCostRow,
  AgentSessionRow,
  NewAgentSessionRow,
  SessionMessageRow,
  NewSessionMessageRow,
  MediaObjectRow,
  NewMediaObjectRow,
  MediaReferenceRow,
  NewMediaReferenceRow,
} from './schema.js';

export {
  createClient,
  openReadOnlyClient,
  openExistingRegistryWriter,
  acquireProviderKeyClaim,
  acquireHistoryClaim,
  runMigrations,
  DbOpenError,
  type Db,
  type TxDb,
  type DbClient,
  type DbOpenErrorCode,
  type RunMigrationsOptions,
} from './client.js';
export {
  createProviderObservationStore,
  readCompleteProviderModelObservation,
  readProviderModelObservation,
  type ProviderObservationKey,
} from './provider-observation-store.js';
export { isOwnedStorageFailure } from './storage-failure-facts.js';
export {
  SignedCatalogStateError,
  createSignedCatalogStore,
  createSignedCatalogTrustReader,
  type SignedCatalogHead,
  type SignedCatalogKeySet,
  type SignedCatalogReceipt,
} from './signed-catalog-store.js';
export {
  createRouteSpendStore,
  nonMeteredTitleBasis,
  reserveTitleSpend,
  previewTitleSpend,
  type RouteSpendOutcome,
  spendOwnerSha256,
  spendUsageSha256,
  RouteSpendStateError,
  type RouteSpendAttempt,
  type NativeCreditSpending,
} from './route-spend-store.js';
export { createRouteUnpricedStore } from './route-unpriced-store.js';
export { createModelDiagnosticStore } from './model-diagnostic-store.js';
export {
  createRoutePriceOverrideStore,
  RoutePriceOverrideError,
  type RoutePriceScope,
} from './route-price-override-store.js';

export {
  RunAdmissionContractError,
  type RunCatalogAdmission,
  privateInvocationDigest,
  type PrivateRunOwner,
  type RunPrivateAuthorityBinding,
  type RunAuthorityPathIdentity,
} from './run-admission.js';
export { createPrivateRunCustody, type PrivateRunReceipt } from './private-run-custody.js';

// Session persistence (1.X) — the directly-stored, append-only transcript layer over the
// agent_sessions + session_messages tables. The domain ↔ row mappers double as the validation
// boundary; the platform-free engine never imports this (a host wires it over the encrypted history.db).
export {
  createSessionStore,
  toAgentSessionRow,
  fromAgentSessionRow,
  toSessionMessageRow,
  fromSessionMessageRow,
  SessionMessageBoundaryError,
  type SessionStore,
  type SessionMessageMeta,
  type SessionRecordSlot,
  LEGACY_COST_SENTINEL,
} from './session-store.js';

export {
  listSessionActivity,
  recordSessionActivity,
  withActivityWrite,
  SESSION_ACTIVITY_LIMIT,
  type SessionActivityRecord,
} from './session-activity.js';

export {
  createSessionUsageStore,
  type FreshSessionSeed,
  type SessionUsageSnapshot,
  type SessionUsageStore,
} from './session-usage-store.js';
export type {
  ChildAssignment,
  ChildCostQuery,
  SessionChildInput,
  SessionChildOwner,
} from './session-child-usage.js';
export { SessionUsageError } from './session-usage-write.js';
export type { SessionSummary } from './session-summaries.js';

export { SessionEffectTurnError } from './session-effect-turns.js';

// Run history (2.H) — the SQLite-backed RunStore the CLI host injects (durable persist-before-deliver,
// ADR-0036) plus the list/logs/status read API (2.I) and the cross-process resume substrate (2.G). The
// platform-free engine never imports this — a host wires it over history.db (unencrypted on the CLI, ADR-0050).
export {
  compositionDescendants,
  matchingCompositionRoots,
  compositionInvocationDigest,
  loadCompositionSnapshot,
  findCompositionChild,
  type CompositionClosure,
  type CompositionOwner,
} from './composition-store.js';
export {
  createRunHistoryStore,
  createRunLeasePort,
  createRunHistoryReader,
  loadComparisonDefinition,
  comparisonContinuity,
  loadRunSnapshot,
  CorruptRunEventError,
  isCorruptRunEventError,
  UnreadableRunEventLogError,
  isUnreadableRunEventLogError,
  RunHistoryReadError,
  isRunHistoryReadError,
  MAX_RUN_SUMMARY_PAGE,
  MAX_RUN_TAIL_EVENTS,
  MAX_RUN_TAIL_SCAN_ROWS,
  MAX_RUN_STEP_SUMMARIES,
  MAX_RUN_LEASE_IDS,
  MAX_RUN_SUMMARY_IDS,
  MAX_RUN_STATE_EVENT_BATCH_IDS,
  MAX_RUN_DETAIL_DOCUMENT_BYTES,
  type RunHistoryReadErrorCode,
  type RunEventLog,
  type RunStateEventsRead,
  type SkippedRunEvent,
  type RunHistoryStore,
  type RunHistoryReader,
  type RunHistoryStoreDeps,
  type RunHistoryWorkflow,
  type InterruptedRunInfo,
  type RunRecord,
  type RunSummaryRecord,
  type RunSummaryFilter,
  type RunDetailRecord,
  type StepRecord,
  type StepSummaryRecord,
  type StepDetailRecord,
  type RunLeaseSummary,
  type RunEventTail,
  type WorkflowRunSummary,
  type RunResumeSnapshot,
} from './run-history-store.js';

// The Home's pins (ADR-0140 §5, migration 0022) — a global, capped list of pinned runs and workflows.
export {
  createRunPinStore,
  canonicalRoot,
  RunPinError,
  isRunPinError,
  MAX_RUN_PINS,
  PIN_LIST_LIMIT,
  MAX_PIN_REF_LENGTH,
  MAX_PIN_PROJECT_ROOT_LENGTH,
  OVERSIZED_PREVIEW_CODE_POINTS,
  type RunPinStore,
  type RunPinErrorCode,
  type PinKind,
  type PinKey,
  type PinRecord,
  type PinList,
  type PinResult,
} from './run-pins.js';

// The durable effect journal (ADR-0080) — its own store, following ADR-0079's lease precedent rather than
// growing `RunStore`, because a journal row is not a run event and has no `runId` on the session path.
export {
  createEffectJournalStore,
  createEffectJournalPort,
  createEffectResumePort,
} from './effect-journal-store.js';
export type {
  EffectJournalStore,
  EffectJournalStoreDeps,
  CapturedSessionEffect,
  SessionEffectDisclosure,
  SessionEffectDisclosureSnapshot,
  SessionEffectSweepResult,
} from './effect-journal-store.js';
export {
  SessionEffectPrivacyError,
  type SessionEffectCheckpoint,
} from './session-effect-privacy.js';

// Provider registry (2.C) — API keys are OS-keychain refs, never values (ADR-0006/0019).
// Trusted records retain sensitive inert legacy headers; ADR-0108 gates new writes and public projections.
export {
  createProviderStore,
  ProviderHeaderPolicyError,
  NativeProviderStateError,
  isProviderHeaderPolicyError,
  type ProviderStore,
  type ProviderStoreDeps,
  type ProviderRecord,
  type ProviderUpsert,
} from './provider-store.js';

// Media store (1.AF, ADR-0042) — the host-side content-addressed blob store the engine references by
// handle. Node-side (node:crypto + node:fs); a host wires one into ExecutionHost.mediaStore. The pure
// engine never imports this — it depends only on the @relavium/shared `MediaStore` interface.
export { FilesystemMediaStore, InMemoryMediaStore } from './media-store.js';
export { MediaTemporaryMaintenanceError } from './media-store-temporaries.js';
export type {
  MediaTemporarySweepResult,
  MediaTemporaryRetentionReason,
} from './media-store-temporaries.js';

// Media egress (1.AF/D9, ADR-0043) — the host-side SSRF-validated, size-bounded URL fetch the engine
// binds into a `MediaUrlFetch` hook so `deInlineMedia` can re-host a url media source to a handle.
// Node-side (node:dns + node:https + node:net). The pure engine never imports this.
export {
  fetchMediaBytes,
  streamMediaBytes,
  nodeMediaEgressDeps,
  MediaEgressError,
  type FetchMediaBytesOptions,
  type MediaEgressDeps,
  type MediaEgressErrorCode,
  // `HopRequest`/`HopResponse` are exported directly from the shared safe-egress block below (their true home).
} from './media-egress.js';

// The shared SSRF egress mechanism (ADR-0029(d)/0043/0057) — `connectValidated` (one validated hop) +
// `readBounded` + `withEgressTimeout`, reused by media egress AND the CLI tool-egress text fetch (2.5.E) so
// there is exactly one connect-by-validated-IP implementation. Node-side; the pure engine never imports it.
export {
  connectValidated,
  readBounded,
  withEgressTimeout,
  isRedirectStatus,
  nodeEgressDeps,
  SafeEgressError,
  SAFE_EGRESS_ERROR_CODES,
  type SafeEgressErrorCode,
  type EgressDeps,
  type EgressWorkOptions,
  type EgressMethod,
  // `HopRequest`/`HopResponse` are part of THIS mechanism's public surface (the CLI egress arm + its test
  // consume them from `@relavium/db`); export them directly here rather than only via the media-egress alias.
  type HopRequest,
  type HopResponse,
  // The one local-endpoint relaxation (ADR-0088 §4) — the MCP host builds one per opted-in server.
  type LocalEndpoint,
} from './safe-egress.js';

// Media references (1.AF/D12c + D11, ADR-0042/0044) — the media_objects/media_references retention + authz
// junction store. A host wires `describe` behind the read_media MediaReadAccess delegate + `removeRunReferences`
// behind the engine's terminal sweep; the pure engine never imports it.
export {
  createMediaReferenceStore,
  createMediaReferencePort,
  type MediaReferenceStore,
  type MediaObjectInput,
  type MediaHandleRecord,
} from './media-reference-store.js';

// Media write (1.AF/D16, ADR-0044 §2) — the host-side fail-closed `save_to` write port (realpath+commonpath
// jail under a scope root, symlinks off, atomic publish). A host wires it into `ExecutionHost.mediaWrite`;
// the pure engine never imports it (Node `node:fs` — it depends only on the @relavium/shared `MediaWritePort`).
export { createFilesystemMediaWrite, MediaWriteError } from './media-write.js';
export type { CapturedMediaWriteGuard, FilesystemMediaWriteGuard } from './media-write.js';

// Model catalog (2.S, ADR-0045 §1 / ADR-0044 §2-3) — the host reader the media routing/load-check projections
// source from: `resolveMediaSurface` (generative-vs-chat) + the validated record the host turns into a
// `@relavium/llm` `CapabilityFlags`. `db` stays free of `@relavium/llm`/`@relavium/core` — the projection is the host's.
export {
  createModelCatalogStore,
  ModelCatalogCapabilitiesError,
  type ModelCatalogStore,
  type ModelCatalogStoreDeps,
  type ModelCatalogRecord,
  type ModelCatalogUpsert,
  // Live-discovery cache (2.5.G, ADR-0064) — the picker/refresh listing projection + the bulk live-refresh input +
  // the atomic add/updated/deactivated tallies the live refresh returns.
  type ModelCatalogListing,
  type ModelCatalogLiveModel,
  type ReplaceProviderModelsResult,
} from './model-catalog-store.js';
export {
  createModelPickerPreferenceStore,
  modelPickerPreferenceIdentity,
  type ModelPickerPreferenceKey,
  type ModelPickerPreferencePatch,
  type ProjectChatModelDefault,
} from './model-picker-preferences.js';

export type { SessionCostEntry, SessionCostRow } from './session-store.js';

// The DB-backed model-metadata mirror (ADR-0072) — the durable overlay backing that replaces the `~/.relavium`
// file cache. `db`-pure: returns raw rows; the host projects them to `CatalogModel` and applies the
// `admitRefreshedModels` gate (both `@relavium/llm`), keeping the engine portable.
export {
  createModelMetadataStore,
  coerceCatalogMetadataOrigin,
  type ModelMetadataStore,
  type ModelMetadataStoreDeps,
  type EnrichmentUpdate,
  type CatalogMetaPatch,
} from './metadata-store.js';
export type {
  ModelMetadataRow,
  NewModelMetadataRow,
  CatalogMetaRow,
  NewCatalogMetaRow,
} from './schema.js';

export type {
  SessionUsageReceipt,
  SessionUsageInvocationInput,
  SessionUsageOwner,
} from './session-usage-receipt.js';
export {
  createTitleAuthority,
  titleDatabase,
  openTitleDatabase,
  checkTitlePublication,
  checkTitleHandoff,
  type TitleClaim,
  type TitleSubtotals,
} from './chat-title-accounting.js';
export { ChatNameError, createChatNameStore, type SavedChatName } from './chat-name-store.js';
export { createActivityHistoryStore, createWorkflowHistoryStore } from './run-removal-store.js';
export {
  createChatHistoryStore,
  CHAT_HISTORY_SELECTION_LIMIT,
  type ChatHistoryAction,
  type ChatHistoryCursor,
  type ChatHistoryPage,
  type ChatHistoryReview,
  type ChatHistoryRow,
  type ChatHistoryOptions,
  type ChatHistoryStore,
} from './chat-history-store.js';
export { SessionNameSearchLimitError } from './session-display-name.js';
export { SessionDiscoveryBoundaryError } from './session-discovery.js';
export type {
  SessionPage,
  SessionPageRow,
  SessionPageCursor,
  SessionPageOptions,
} from './session-discovery.js';
export {
  createApprovalDecisionStore,
  MAX_APPROVAL_DECISION_BATCH,
  type ApprovalDecisionStore,
} from './approval-decision-store.js';
export {
  createActiveContextStore,
  SessionActiveContextError,
  type SessionActiveContextCommit,
  type SessionActiveContextItem,
} from './active-context.js';
export {
  createHistoryArchiveStore,
  HistoryArchiveError,
  type HistoryArchive,
  type HistoryArchiveCounts,
  type HistoryArchiveResult,
  type HistoryArchiveStore,
  type PreparedHistoryArchive,
} from './history-archive-store.js';
export {
  McpAuthorityDatabaseError,
  withMcpAuthorityDatabase,
  type McpAuthorityDatabase,
  type McpAuthorityDecision,
  type McpDecisionSubject,
} from './mcp-authority-store.js';

export {
  createSessionArtifactStore,
  maintainSessionArtifacts,
  SessionArtifactError,
  type SessionArtifactKey,
  type SessionArtifactSlot,
} from './session-artifacts.js';
export {
  createSessionReviewStore,
  reviewRetentionBytes,
  type ReviewAudience,
  type ReviewKey,
} from './session-review.js';
