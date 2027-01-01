import {
  APPROVAL_DECISION_ANSWERS,
  APPROVAL_DECISION_SCOPES,
  APPROVAL_DENIAL_CLASSES,
  APPROVAL_REVIEWER_OUTCOMES,
  CATALOG_METADATA_ORIGINS,
  CHAT_MODES,
  COMMAND_CLASSES,
  ERROR_CODES,
  EXECUTION_MODES,
  FS_SCOPE_TIERS,
  MEDIA_MODALITIES,
  MEDIA_SCOPE_KINDS,
  RunStatusSchema,
  SESSION_INTERRUPTION_REASONS,
  SESSION_RECORD_KINDS,
  TOOL_ACTION_CLASSES,
  SessionStatusSchema,
  type CatalogMetadataOrigin,
  type ExecutionMode,
  type FsScopeTier,
  type MediaModality,
  type MediaScopeKind,
  type MediaSurface,
  type ModelCatalogSource,
  type ProviderKind,
  type ReasoningEffort,
  type RunStatus,
  type SessionStatus,
} from '@relavium/shared';
import { desc, sql, type SQLWrapper } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * The Phase-1 local table set, modeling the canonical DDL in
 * [database-schema.md](../../../docs/reference/shared-core/database-schema.md) as a Drizzle
 * SQLite schema. **One schema, two dialects** ([ADR-0005](../../../docs/decisions/0005-sqlite-drizzle-local-postgres-cloud.md)):
 * table and column names are kept dialect-identical so the Phase-2 Postgres port is a
 * driver/dialect change, not a rewrite.
 *
 * Conventions enforced here (from database-schema.md §conventions):
 * - **UUID** primary keys are `TEXT`, generated in application code — never a DB default.
 * - **JSON** documents are stored as `TEXT` (a JSON string; queried with `json_extract`).
 *   Kept as `string` at this layer; typed accessors are a consumer concern (Phase 1).
 * - **Timestamps** are `INTEGER` Unix **epoch-milliseconds** (timezone handled in app code).
 * - **Money** is `INTEGER` **micro-cents** (1 micro-cent = 1e-8 USD).
 * - **Enums** are `TEXT` + a `CHECK (... IN (...))` constraint — never a native enum type.
 *   The `runs.status` and `runs.execution_mode` value sets are imported from
 *   `@relavium/shared` so the persisted CHECK can never drift from the logical contract.
 * - **Booleans** are `INTEGER` 0/1 (Drizzle `mode: 'boolean'`).
 * - **Soft delete** is a nullable `deleted_at` epoch-ms cursor with partial unique/active
 *   indexes (`WHERE deleted_at IS NULL`).
 *
 * No engine wiring lives here — this is schema/migrations only (Phase 0 workstream 0.I);
 * the FK-cascade and index choices come straight from the reference DDL.
 */

// --- Column-convention helpers (each returns a fresh builder per call) ---

/** UUID stored as TEXT, generated in application code (no DB default). */
const uuidPk = () => text('id').primaryKey();
/** Epoch-millisecond timestamp stored as INTEGER. */
const epochMs = (name: string) => integer(name);
/** Integer micro-cents (money), defaulting to 0. */
const microcents = (name: string) => integer(name).notNull().default(0);
/** A non-negative token counter, defaulting to 0. */
const tokenCount = (name: string) => integer(name).notNull().default(0);
/** A JSON document stored as a TEXT string. */
const jsonText = (name: string) => text(name);

/** An INTEGER bool (0/1) flag with a 0/1 default, matching the canonical DDL exactly
 * (Drizzle `mode: 'boolean'` reads/writes JS booleans over the 0/1 storage). */
const boolFlag = (name: string, def: boolean) =>
  integer(name, { mode: 'boolean' })
    .notNull()
    .default(def ? sql`1` : sql`0`);

/** A `CHECK (col IN ('a','b',...))` from a closed value list. Values come from our own
 * `as const` constants (never user input); the single-quote escape is belt-and-suspenders
 * so the helper is safe even if a value with a quote is ever passed. */
const inList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', '));

// --- 1. llm_providers (no FKs) ---

export const llmProviders = sqliteTable(
  'llm_providers',
  {
    id: uuidPk(),
    name: text('name').notNull(),
    displayName: text('display_name').notNull(),
    baseUrl: text('base_url').notNull(),
    // keychain `account` identifier — NEVER the key itself (ADR-0006).
    apiKeyKeychainRef: text('api_key_keychain_ref'),
    // Local publication counter, including writes by older clients to the same account (0053).
    nativeBindingRevision: integer('native_binding_revision').notNull().default(0),
    nativeBindingPending: integer('native_binding_pending', { mode: 'boolean' })
      .notNull()
      .default(false),
    defaultHeaders: jsonText('default_headers').notNull().default('{}'),
    // ADR-0065 §5: the provider's protocol `kind` (a custom OpenAI-compatible `base_url` reuses it) + a pricing
    // page `pricing_reference_url` (a UX pointer for user-supplied pricing, S10). Both NULLABLE — populated for
    // uniformity, load-bearing only for a custom provider; validated against `PROVIDER_KINDS` at the store read
    // boundary (no DB CHECK — SQLite `ALTER ADD` limitation), mirroring `model_catalog.source`.
    kind: text('kind').$type<ProviderKind>(),
    pricingReferenceUrl: text('pricing_reference_url'),
    isActive: boolFlag('is_active', true),
    deletedAt: epochMs('deleted_at'),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_llm_providers_name')
      .on(t.name)
      .where(sql`${t.deletedAt} is null`),
  ],
);

/** Positive native inventory is durable only for the registered OS keychain binding. */
export const nativeKeychainDiscovery = sqliteTable(
  'native_keychain_discovery',
  {
    providerId: text('provider_id')
      .primaryKey()
      .notNull()
      .references(() => llmProviders.id),
    bindingRevision: integer('binding_revision').notNull(),
    lastStarted: integer('last_started').notNull(),
    lastComplete: integer('last_complete').notNull(),
    checkedAt: epochMs('checked_at'),
  },
  (t) => [
    check(
      'native_keychain_discovery_order',
      sql`${t.bindingRevision} BETWEEN 1 AND 9007199254740991 AND ${t.lastStarted} BETWEEN 1 AND 9007199254740991 AND ${t.lastComplete} BETWEEN 0 AND ${t.lastStarted} AND (${t.checkedAt} IS NULL OR ${t.lastComplete} > 0)`,
    ),
  ],
);

/** Membership is independent of whether a static seed or an operator price owns the catalog row. */
export const nativeKeychainModels = sqliteTable(
  'native_keychain_models',
  {
    providerId: text('provider_id')
      .notNull()
      .references(() => nativeKeychainDiscovery.providerId),
    modelId: text('model_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.providerId, t.modelId] })],
);

/** Imported proposals have their own namespace and carry no connection authority. */
export const providerDefinitionDrafts = sqliteTable(
  'provider_definition_drafts',
  {
    providerId: text('provider_id').primaryKey().notNull(),
    schemaVersion: integer('schema_version').notNull(),
    revision: integer('revision').notNull(),
    definitionJson: jsonText('definition_json').notNull(),
    definitionSha256: text('definition_sha256').notNull(),
    createdAt: epochMs('created_at').notNull(),
    catalogManaged: integer('catalog_managed', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    check('provider_definition_drafts_schema_v1', sql`${t.schemaVersion} = 1`),
    check('provider_definition_drafts_revision', sql`${t.revision} > 0`),
    check('provider_definition_drafts_digest_length', sql`length(${t.definitionSha256}) = 64`),
  ],
);

/** Restrictive lifecycle transitions fence reviewed routes while retaining their evidence. */
export const operatorProviderLifecycle = sqliteTable(
  'operator_provider_lifecycle',
  {
    providerId: text('provider_id')
      .primaryKey()
      .notNull()
      .references(() => providerDefinitionDrafts.providerId),
    state: text('state').$type<'enabled' | 'disabled' | 'removed'>().notNull(),
    revision: integer('revision').notNull(),
    changedAt: epochMs('changed_at').notNull(),
  },
  (t) => [
    check(
      'operator_provider_lifecycle_state',
      sql`${t.state} IN ('enabled', 'disabled', 'removed')`,
    ),
    check('operator_provider_lifecycle_revision', sql`${t.revision} > 0`),
  ],
);

/** The stable local identity of a reviewed portable provider. */
export const operatorProviderIdentities = sqliteTable(
  'operator_provider_identities',
  {
    id: uuidPk().notNull(),
    providerSlug: text('provider_slug')
      .notNull()
      .references(() => providerDefinitionDrafts.providerId),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_operator_provider_identities_slug').on(t.providerSlug),
    check('operator_provider_identities_uuid_length', sql`length(${t.id}) = 36`),
  ],
);

/** Operator review evidence for a portable draft, independent of a live credential binding. */
export const providerRouteApprovals = sqliteTable(
  'provider_route_approvals',
  {
    providerId: text('provider_id')
      .notNull()
      .references(() => providerDefinitionDrafts.providerId),
    routeId: text('route_id').notNull(),
    revision: integer('revision').notNull(),
    draftRevision: integer('draft_revision').notNull(),
    definitionSha256: text('definition_sha256').notNull(),
    routeKey: text('route_key').notNull(),
    authorityJson: jsonText('authority_json').notNull(),
    approvedAt: epochMs('approved_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.providerId, t.routeId, t.revision] }),
    check('provider_route_approvals_revision', sql`${t.revision} > 0 AND ${t.draftRevision} > 0`),
    check(
      'provider_route_approvals_digests',
      sql`length(${t.definitionSha256}) = 64 AND length(${t.routeKey}) = 64`,
    ),
    check(
      'provider_route_approvals_authority_bytes',
      sql`length(CAST(${t.authorityJson} AS BLOB)) <= 4096`,
    ),
  ],
);

/** A row survives clear so an older compare-and-set cannot recreate a choice. */
export const localModelSelections = sqliteTable(
  'local_model_selections',
  {
    scope: text('scope', { enum: ['session', 'project', 'plan'] }).notNull(),
    ownerId: text('owner_id').notNull(),
    revision: integer('revision').notNull(),
    value: jsonText('value'),
    writing: integer('writing', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.scope, t.ownerId] }),
    check('model_selection_revision', sql`${t.revision} BETWEEN 1 AND 9007199254740991`),
    check('model_selection_scope', sql`${t.scope} IN ('session','project','plan')`),
    check('model_selection_live_session', sql`${t.scope} != 'session' OR ${t.value} IS NOT NULL`),
  ],
);

/** Revision-specific evidence, absent on predecessor-written drafts. */
export const providerDraftOrigins = sqliteTable('provider_draft_origins', {
  providerId: text('provider_id').primaryKey().notNull(),
  draftRevision: integer('draft_revision').notNull(),
  definitionSha256: text('definition_sha256').notNull(),
  origin: text('origin', { enum: ['operator', 'catalog'] }).notNull(),
});

// The partial index and its readers must use the same literal predicate. A bound
// status list cannot prove membership in a SQLite partial index at prepare time.
export const unresolvedDiagnostic = (status: SQLWrapper) => sql`${status} IN ('unknown','pending')`;

const safeCount = (column: SQLWrapper) =>
  sql`typeof(${column}) = 'integer' AND ${column} BETWEEN 0 AND 9007199254740991`;

/** A diagnostic owns exactly one chargeable operation, independent of a run or session. */
export const modelDiagnostics = sqliteTable(
  'model_diagnostics',
  {
    id: uuidPk(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    routeKey: text('route_key').notNull(),
    billing: text('billing', { enum: ['priced', 'provider-managed'] }).notNull(),
    operation: text('operation', { enum: ['test', 'probe', 'verify', 'doctor'] }).notNull(),
    bindingRevision: integer('binding_revision').notNull(),
    status: text('status', { enum: ['pending', 'complete', 'refused', 'unknown'] }).notNull(),
    startedAt: epochMs('started_at').notNull(),
    finishedAt: epochMs('finished_at'),
    usage: jsonText('usage'),
  },
  (t) => [
    index('idx_model_diagnostic_recent').on(t.startedAt, t.id),
    index('idx_model_diagnostic_unresolved')
      .on(t.provider, t.model, t.routeKey, t.bindingRevision)
      .where(unresolvedDiagnostic(t.status)),
    check(
      'model_diagnostic_identity',
      sql`${t.billing} IN ('priced','provider-managed')
        AND ${t.operation} IN ('test','probe','verify','doctor')
        AND ${t.status} IN ('pending','complete','refused','unknown')`,
    ),
    check(
      'model_diagnostic_bounds',
      sql`${safeCount(t.bindingRevision)} AND ${safeCount(t.startedAt)}
        AND (${t.finishedAt} IS NULL OR (${safeCount(t.finishedAt)} AND ${t.finishedAt} >= ${t.startedAt}))`,
    ),
    check(
      'model_diagnostic_completion',
      sql`(${t.status} = 'pending') = (${t.finishedAt} IS NULL)`,
    ),
  ],
);

/** A reviewed route has one bounded list scope per approved physical binding (ADR-0212). */
export const providerDiscoveryOrder = sqliteTable(
  'provider_discovery_order',
  {
    providerUuid: text('provider_uuid')
      .notNull()
      .references(() => operatorProviderIdentities.id),
    routeId: text('route_id').notNull(),
    approvalRevision: integer('approval_revision').notNull(),
    bindingRevision: integer('binding_revision').notNull(),
    lastStarted: integer('last_started').notNull(),
    lastAttempt: integer('last_attempt').notNull(),
    lastComplete: integer('last_complete').notNull(),
    committingStart: integer('committing_start'),
    formatVersion: integer('format_version').notNull(),
    listScope: text('list_scope', { enum: ['route-models'] }).notNull(),
    coverage: text('coverage', { enum: ['legacy-filtered', 'inventory'] }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.providerUuid, t.routeId, t.approvalRevision, t.bindingRevision] }),
    check(
      'provider_discovery_order_revisions',
      sql`${t.approvalRevision} > 0 AND ${t.bindingRevision} >= 0`,
    ),
    check(
      'provider_discovery_order_starts',
      sql`${t.lastStarted} BETWEEN 1 AND 9007199254740991 AND ${t.lastAttempt} BETWEEN 0 AND ${t.lastStarted} AND ${t.lastComplete} BETWEEN 0 AND ${t.lastAttempt} AND (${t.committingStart} IS NULL OR ${t.committingStart} BETWEEN 1 AND ${t.lastStarted})`,
    ),
    check(
      'provider_discovery_order_scope',
      sql`${t.formatVersion} = 1 AND ${t.listScope} = 'route-models' AND ((${t.coverage} = 'legacy-filtered' AND ${t.lastComplete} = 0) OR (${t.coverage} = 'inventory' AND ${t.lastComplete} > 0))`,
    ),
  ],
);

/** Discovery status is independent of the last complete model observation. */
export const providerDiscoveryRefreshes = sqliteTable(
  'provider_discovery_refreshes',
  {
    providerUuid: text('provider_uuid')
      .notNull()
      .references(() => operatorProviderIdentities.id),
    routeId: text('route_id').notNull(),
    approvalRevision: integer('approval_revision').notNull(),
    bindingRevision: integer('binding_revision').notNull(),
    checkedAt: integer('checked_at').notNull(),
    status: text('status', { enum: ['complete', 'partial', 'failed', 'unsupported'] }).notNull(),
    reason: text('reason'),
    lastCompleteAt: integer('last_complete_at'),
    lastCompleteFinishedAt: integer('last_complete_finished_at'),
  },
  (t) => [
    primaryKey({ columns: [t.providerUuid, t.routeId, t.approvalRevision, t.bindingRevision] }),
    check(
      'provider_discovery_refreshes_revisions',
      sql`${t.approvalRevision} > 0 AND ${t.bindingRevision} >= 0`,
    ),
    check(
      'provider_discovery_refreshes_status',
      sql`${t.status} IN ('complete', 'partial', 'failed', 'unsupported')`,
    ),
  ],
);

// Both inventories are scoped to the same discovery refresh. Construct fresh
// columns for each table so negative evidence remains separate from selectable IDs.
function observationTable<
  Name extends 'provider_model_observations' | 'provider_absent_model_restrictions',
>(name: Name) {
  return sqliteTable(
    name,
    {
      providerUuid: text('provider_uuid').notNull(),
      routeId: text('route_id').notNull(),
      approvalRevision: integer('approval_revision').notNull(),
      bindingRevision: integer('binding_revision').notNull(),
      modelId: text('model_id').notNull(),
      observationJson: jsonText('observation_json').notNull(),
    },
    (t) => [
      primaryKey({
        columns: [t.providerUuid, t.routeId, t.approvalRevision, t.bindingRevision, t.modelId],
      }),
      foreignKey({
        columns: [t.providerUuid, t.routeId, t.approvalRevision, t.bindingRevision],
        foreignColumns: [
          providerDiscoveryRefreshes.providerUuid,
          providerDiscoveryRefreshes.routeId,
          providerDiscoveryRefreshes.approvalRevision,
          providerDiscoveryRefreshes.bindingRevision,
        ],
      }),
      check(name + '_bytes', sql`length(CAST(${t.observationJson} AS BLOB)) <= 4096`),
    ],
  );
}

/** An exact model ID observed through an approved route and physical credential binding. */
export const providerModelObservations = observationTable('provider_model_observations');

/** Negative evidence for absent IDs. Never part of a selectable account inventory. */
export const providerAbsentModelRestrictions = observationTable(
  'provider_absent_model_restrictions',
);

const signedCatalogChannel = () => text('channel', { enum: ['stable', 'staging'] }).notNull();

/** Original signed envelopes retained for local verification and offline export. */
export const signedCatalogKeySets = sqliteTable(
  'signed_catalog_key_sets',
  {
    channel: signedCatalogChannel(),
    version: integer('version').notNull(),
    sha256: text('sha256').notNull(),
    envelope: text('envelope').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.channel, t.version] }),
    check('signed_catalog_keys_channel', sql`${t.channel} IN ('stable', 'staging')`),
    check('signed_catalog_keys_version', sql`${t.version} > 0`),
    check('signed_catalog_keys_digest', sql`length(${t.sha256}) = 64`),
    check('signed_catalog_keys_bytes', sql`length(CAST(${t.envelope} AS BLOB)) <= 65536`),
  ],
);

/** Signature admission and content installation are separate checkpoints. */
export const signedCatalogReceipts = sqliteTable(
  'signed_catalog_receipts',
  {
    channel: signedCatalogChannel(),
    sha256: text('sha256').notNull(),
    epoch: integer('epoch').notNull(),
    sequence: integer('sequence').notNull(),
    signedAgainstVersion: integer('signed_against_version').notNull(),
    envelope: text('envelope').notNull(),
    bundleSha256: text('bundle_sha256').notNull(),
    admittedAt: epochMs('admitted_at').notNull(),
    installedAt: epochMs('installed_at'),
    providerScopeRecorded: integer('provider_scope_recorded', { mode: 'boolean' })
      .notNull()
      .default(false),
  },
  (t) => [
    primaryKey({ columns: [t.channel, t.sha256] }),
    uniqueIndex('idx_signed_catalog_generation').on(t.channel, t.epoch, t.sequence),
    check('signed_catalog_receipts_channel', sql`${t.channel} IN ('stable', 'staging')`),
    check(
      'signed_catalog_receipts_identity',
      sql`${t.epoch} > 0 AND ${t.sequence} > 0 AND ${t.signedAgainstVersion} > 0`,
    ),
    check(
      'signed_catalog_receipts_digest',
      sql`length(${t.sha256}) = 64 AND length(${t.bundleSha256}) = 64`,
    ),
    check('signed_catalog_receipts_bytes', sql`length(CAST(${t.envelope} AS BLOB)) <= 65536`),
  ],
);

/** Latest signed trust can advance before a complete public data installation. */
export const signedCatalogHeads = sqliteTable(
  'signed_catalog_heads',
  {
    channel: signedCatalogChannel().primaryKey(),
    keySetVersion: integer('key_set_version').notNull(),
    keySetSha256: text('key_set_sha256').notNull(),
    latestSha256: text('latest_sha256'),
    latestVerifiedAgainstVersion: integer('latest_verified_against_version'),
    activeSha256: text('active_sha256'),
    pinnedSha256: text('pinned_sha256'),
    observedAt: epochMs('observed_at').notNull(),
    clockWallAt: epochMs('clock_wall_at'),
    clockUptimeMs: epochMs('clock_uptime_ms'),
    lastFullCheckAt: epochMs('last_full_check_at'),
    etag: text('etag'),
  },
  (t) => [
    check('signed_catalog_heads_channel', sql`${t.channel} IN ('stable', 'staging')`),
    check(
      'signed_catalog_heads_trust',
      sql`${t.keySetVersion} > 0 AND length(${t.keySetSha256}) = 64`,
    ),
    foreignKey({
      columns: [t.channel, t.keySetVersion],
      foreignColumns: [signedCatalogKeySets.channel, signedCatalogKeySets.version],
    }),
    ...[t.latestSha256, t.activeSha256, t.pinnedSha256].map((digest) =>
      foreignKey({
        columns: [t.channel, digest],
        foreignColumns: [signedCatalogReceipts.channel, signedCatalogReceipts.sha256],
      }),
    ),
  ],
);

/** A provider ID verified in an installed catalog cannot be claimed by an operator draft. */
export const signedCatalogProviderIds = sqliteTable('signed_catalog_provider_ids', {
  providerId: text('provider_id').primaryKey(),
});

/** A verified withdrawal persists through incomplete successor installations. */
export const signedCatalogWithdrawals = sqliteTable(
  'signed_catalog_withdrawals',
  {
    channel: signedCatalogChannel().notNull(),
    epoch: integer('epoch').notNull(),
    kind: text('kind', { enum: ['provider', 'route', 'model'] }).notNull(),
    identity: text('identity').notNull(),
    reason: text('reason', { enum: ['security', 'integrity', 'safety'] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.channel, t.epoch, t.kind, t.identity] })],
);

/** An anonymous origin can tell clients when to request the next update. */
export const catalogRetryWindows = sqliteTable(
  'catalog_retry_windows',
  {
    channel: text('channel').notNull(),
    originSha256: text('origin_sha256').notNull(),
    retryAt: epochMs('retry_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.channel, t.originSha256] })],
);

/** Installed effective-rate candidates are keyed independently of the browsed catalog pin. */
export const catalogPriceAdmissions = sqliteTable(
  'catalog_price_admissions',
  {
    channel: signedCatalogChannel(),
    deployment: text('deployment').notNull(),
    manifestSha256: text('manifest_sha256').notNull(),
    routeKey: text('route_key').notNull(),
    candidateSha256: text('candidate_sha256').notNull(),
    firstSeenAt: epochMs('first_seen_at').notNull(),
    effectiveFrom: epochMs('effective_from').notNull(),
    effectiveUntil: epochMs('effective_until'),
    priceJson: text('price_json').notNull(),
    baselineJson: text('baseline_json'),
    meteredBuiltIn: integer('metered_built_in', { mode: 'boolean' }).notNull(),
    bootstrapQualified: integer('bootstrap_qualified', { mode: 'boolean' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.channel, t.deployment, t.effectiveFrom] }),
    check(
      'catalog_price_admission_flags',
      sql`${t.meteredBuiltIn} IN (0,1) AND ${t.bootstrapQualified} IN (0,1)`,
    ),
    foreignKey({
      columns: [t.channel, t.manifestSha256],
      foreignColumns: [signedCatalogReceipts.channel, signedCatalogReceipts.sha256],
    }),
  ],
);

export const catalogPriceHistory = sqliteTable(
  'catalog_price_history',
  {
    channel: signedCatalogChannel(),
    deployment: text('deployment').notNull(),
    routeKey: text('route_key').notNull(),
    priceSha256: text('price_sha256').notNull(),
    lastEffectiveAt: epochMs('last_effective_at').notNull(),
    priceJson: text('price_json').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.channel, t.deployment, t.routeKey, t.priceSha256] }),
    index('idx_catalog_price_history_recent').on(
      t.channel,
      t.deployment,
      t.routeKey,
      t.lastEffectiveAt,
    ),
  ],
);

/** One immutable request basis with an idempotent reservation and terminal charge. */
export const routeSpendAttempts = sqliteTable(
  'route_spend_attempts',
  {
    invocationId: uuidPk().notNull(),
    ownerScopeSha256: text('owner_scope_sha256').notNull(),
    usageSha256: text('usage_sha256'),
    runNodeId: text('run_node_id'),
    viewScopeSha256: text('view_scope_sha256'),
    parentSessionScopeSha256: text('parent_session_scope_sha256'),
    viewRouteKey: text('view_route_key'),
    viewSha256: text('view_sha256'),
    viewSessionTurn: integer('view_session_turn'),
    sessionCostAcknowledgedAt: epochMs('session_cost_acknowledged_at'),
    billingScopeSha256: text('billing_scope_sha256').notNull(),
    provider: text('provider').notNull(),
    route: text('route').notNull(),
    model: text('model').notNull(),
    unit: text('unit').notNull(),
    scale: integer('scale').notNull(),
    basisSha256: text('basis_sha256').notNull(),
    basisJson: text('basis_json').notNull(),
    cap: integer('cap'),
    reserved: integer('reserved').notNull(),
    realized: integer('realized'),
    outcomeJson: text('outcome_json'),
    status: text('status', {
      enum: ['reserved', 'pending_dispatch', 'released', 'settled', 'uncertain'],
    }).notNull(),
    createdAt: epochMs('created_at').notNull(),
    dispatchAt: epochMs('dispatch_at'),
    finishedAt: epochMs('finished_at'),
  },
  (t) => [
    index('idx_route_spend_cap').on(t.unit, t.billingScopeSha256, t.status),
    index('idx_route_spend_owner').on(t.ownerScopeSha256, t.createdAt, t.invocationId),
    uniqueIndex('idx_route_spend_usage').on(t.ownerScopeSha256, t.usageSha256),
    index('idx_route_spend_parent').on(t.parentSessionScopeSha256),
    index('idx_route_spend_view').on(
      t.viewScopeSha256,
      t.viewRouteKey,
      t.model,
      t.viewSessionTurn,
      t.createdAt,
    ),
    check(
      'route_spend_hash_lengths',
      sql`length(${t.ownerScopeSha256}) = 64 AND length(${t.billingScopeSha256}) = 64 AND length(${t.basisSha256}) = 64`,
    ),
    check('route_spend_basis_bytes', sql`length(CAST(${t.basisJson} AS BLOB)) <= 65536`),
    check(
      'route_spend_outcome_bytes',
      sql`${t.outcomeJson} IS NULL OR length(CAST(${t.outcomeJson} AS BLOB)) <= 8192`,
    ),
    check(
      'route_spend_amounts',
      sql`${t.scale} BETWEEN 0 AND 8 AND ${t.reserved} BETWEEN 0 AND 9007199254740991 AND
        (${t.cap} IS NULL OR ${t.cap} BETWEEN 0 AND 9007199254740991) AND
        (${t.realized} IS NULL OR ${t.realized} BETWEEN 0 AND 9007199254740991)`,
    ),
    check(
      'route_spend_state',
      sql`(${t.status} = 'reserved' AND ${t.dispatchAt} IS NULL AND ${t.realized} IS NULL AND ${t.finishedAt} IS NULL AND ${t.outcomeJson} IS NULL)
        OR (${t.status} = 'pending_dispatch' AND ${t.dispatchAt} IS NOT NULL AND ${t.realized} IS NULL AND ${t.finishedAt} IS NULL AND ${t.outcomeJson} IS NULL)
        OR (${t.status} = 'released' AND ${t.realized} IS NULL AND ${t.finishedAt} IS NOT NULL AND ${t.outcomeJson} IS NOT NULL)
        OR (${t.status} = 'uncertain' AND ${t.dispatchAt} IS NOT NULL AND ${t.realized} IS NULL AND ${t.finishedAt} IS NOT NULL AND ${t.outcomeJson} IS NOT NULL)
        OR (${t.status} = 'settled' AND ${t.dispatchAt} IS NOT NULL AND ${t.realized} IS NOT NULL AND ${t.finishedAt} IS NOT NULL AND ${t.outcomeJson} IS NOT NULL)`,
    ),
  ],
);

/** A single possible charge permitted under an explicit unpriced exception. */
export const routeUnpricedGrants = sqliteTable(
  'route_unpriced_grants',
  {
    grantSha256: text('grant_sha256').primaryKey(),
    invocationId: text('invocation_id').notNull(),
    routeKey: text('route_key').notNull(),
    provider: text('provider').notNull(),
    route: text('route').notNull(),
    model: text('model').notNull(),
    maxInputTokens: integer('max_input_tokens').notNull(),
    maxOutputTokens: integer('max_output_tokens').notNull(),
    expiresAt: epochMs('expires_at').notNull(),
    claimedAt: epochMs('claimed_at').notNull(),
    ownerScopeSha256: text('owner_scope_sha256'),
    parentSessionScopeSha256: text('parent_session_scope_sha256'),
    runNodeId: text('run_node_id'),
    status: text('status', { enum: ['claimed', 'released', 'uncertain'] }).notNull(),
  },
  (t) => [
    check(
      'route_unpriced_grant_identity',
      sql`length(${t.grantSha256}) = 64 AND length(${t.routeKey}) = 64`,
    ),
    check(
      'route_unpriced_grant_limits',
      sql`${t.maxInputTokens} BETWEEN 1 AND 32768 AND ${t.maxOutputTokens} BETWEEN 1 AND 4096 AND ${t.expiresAt} > ${t.claimedAt}`,
    ),
    index('idx_route_unpriced_owner').on(t.ownerScopeSha256),
    index('idx_route_unpriced_parent').on(t.parentSessionScopeSha256),
    check('route_unpriced_grant_status', sql`${t.status} IN ('claimed', 'released', 'uncertain')`),
  ],
);

/** Explicit local price intent, bound to one approval and never rewritten by the catalog. */
export const routePriceOverrides = sqliteTable(
  'route_price_overrides',
  {
    providerUuid: text('provider_uuid')
      .notNull()
      .references(() => operatorProviderIdentities.id),
    routeId: text('route_id').notNull(),
    model: text('model').notNull(),
    revision: integer('revision').notNull(),
    routeKey: text('route_key').notNull(),
    approvalRevision: integer('approval_revision').notNull(),
    bindingRevision: integer('binding_revision').notNull(),
    priceJson: text('price_json'),
    sha256: text('sha256').notNull(),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.providerUuid, t.routeId, t.model, t.revision] }),
    check(
      'route_price_override_revisions',
      sql`${t.revision} > 0 AND ${t.approvalRevision} > 0 AND ${t.bindingRevision} >= 0 AND length(${t.routeKey}) = 64 AND length(${t.sha256}) = 64`,
    ),
    check(
      'route_price_override_bytes',
      sql`${t.priceJson} IS NULL OR length(CAST(${t.priceJson} AS BLOB)) <= 65536`,
    ),
  ],
);

/** A credential stored for one exact review. The route still needs runtime qualification. */
export const providerRouteBindings = sqliteTable(
  'provider_route_bindings',
  {
    providerId: text('provider_id').notNull(),
    routeId: text('route_id').notNull(),
    revision: integer('revision').notNull(),
    approvalRevision: integer('approval_revision').notNull(),
    source: text('source', { enum: ['keychain', 'environment', 'none'] }).notNull(),
    // A host-generated UUID selects the account in the keychain namespace.
    keyId: text('key_id'),
    registryScope: text('registry_scope'),
    createdAt: epochMs('created_at').notNull(),
    retiredAt: epochMs('retired_at'),
    cleanedAt: epochMs('cleaned_at'),
  },
  (t) => [
    primaryKey({ columns: [t.providerId, t.routeId, t.revision] }),
    foreignKey({
      columns: [t.providerId, t.routeId, t.approvalRevision],
      foreignColumns: [
        providerRouteApprovals.providerId,
        providerRouteApprovals.routeId,
        providerRouteApprovals.revision,
      ],
    }),
    uniqueIndex('idx_provider_route_bindings_key_id').on(t.keyId),
    uniqueIndex('idx_provider_route_bindings_current')
      .on(t.providerId, t.routeId)
      .where(sql`${t.retiredAt} is null`),
    check(
      'provider_route_bindings_revisions',
      sql`${t.revision} > 0 and ${t.approvalRevision} > 0`,
    ),
    check(
      'provider_route_bindings_source',
      sql`(${t.source} = 'keychain' and ${t.keyId} is not null)
        or (${t.source} in ('environment', 'none') and ${t.keyId} is null)`,
    ),
    check(
      'provider_route_bindings_cleanup',
      sql`${t.cleanedAt} is null or ${t.retiredAt} is not null`,
    ),
  ],
);

/** Durable edit intent exists before entering the platform keychain. */
export const providerMutations = sqliteTable(
  'provider_mutations',
  {
    id: uuidPk(),
    providerId: text('provider_id').notNull(),
    routeId: text('route_id').notNull(),
    approvalRevision: integer('approval_revision').notNull(),
    expectedBindingRevision: integer('expected_binding_revision'),
    ownerPid: integer('owner_pid').notNull(),
    registryScope: text('registry_scope'),
    state: text('state', { enum: ['writing', 'cleanup'] }).notNull(),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.providerId, t.routeId, t.approvalRevision],
      foreignColumns: [
        providerRouteApprovals.providerId,
        providerRouteApprovals.routeId,
        providerRouteApprovals.revision,
      ],
    }),
    uniqueIndex('idx_provider_mutations_one_writer')
      .on(t.providerId, t.routeId)
      .where(sql`${t.state} = 'writing'`),
    index('idx_provider_mutations_route').on(t.providerId, t.routeId, t.state, t.createdAt),
    check('provider_mutations_owner', sql`${t.ownerPid} > 0 and ${t.approvalRevision} > 0`),
    check('provider_mutations_state', sql`${t.state} in ('writing', 'cleanup')`),
  ],
);

// --- 2. model_catalog (-> llm_providers) ---

/** Operator presentation preferences are separate from model and route authority. */
export const modelPickerPreferences = sqliteTable(
  'model_picker_preferences',
  {
    provider: text('provider').notNull(),
    route: text('route').notNull(),
    model: text('model').notNull(),
    alias: text('alias'),
    aliasKey: text('alias_key'),
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    hidden: integer('hidden', { mode: 'boolean' }).notNull().default(false),
    lastSelectedAt: integer('last_selected_at'),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.route, t.model] }),
    uniqueIndex('idx_model_picker_preferences_alias').on(t.provider, t.aliasKey),
    check(
      'model_picker_preferences_alias_pair',
      sql`(${t.alias} IS NULL) = (${t.aliasKey} IS NULL)`,
    ),
    check('model_picker_preferences_flags', sql`${t.favorite} IN (0, 1) AND ${t.hidden} IN (0, 1)`),
  ],
);

/** Project choices are written in operator state against the admitted local project identity. */
export const projectChatModelDefaults = sqliteTable(
  'project_chat_model_defaults',
  {
    projectKey: text('project_key').primaryKey().notNull(),
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    route: text('route'),
    routeKey: text('route_key'),
    reasoningEffort: text('reasoning_effort').$type<ReasoningEffort>(),
  },
  (t) => [
    check('project_chat_model_defaults_project_key', sql`length(${t.projectKey}) = 64`),
    check(
      'project_chat_model_defaults_route_pair',
      sql`(${t.route} IS NULL) = (${t.routeKey} IS NULL)`,
    ),
  ],
);

export const modelCatalog = sqliteTable(
  'model_catalog',
  {
    id: uuidPk(),
    providerId: text('provider_id')
      .notNull()
      .references(() => llmProviders.id),
    modelId: text('model_id').notNull(),
    displayName: text('display_name').notNull(),
    contextWindowTokens: integer('context_window_tokens').notNull(),
    maxOutputTokens: integer('max_output_tokens').notNull(),
    inputCostPerMtokMicrocents: microcents('input_cost_per_mtok_microcents'),
    outputCostPerMtokMicrocents: microcents('output_cost_per_mtok_microcents'),
    cachedInputCostPerMtokMicrocents: microcents('cached_input_cost_per_mtok_microcents'),
    /**
     * Did the USER actually state a cache-read rate (ADR-0071 §10)?
     *
     * The money column is `NOT NULL DEFAULT 0`, so it cannot tell "the user typed `--cached 0`" — a genuinely free
     * cache on a self-hosted endpoint — apart from "the user never mentioned cache reads". Reading a stored `0` as
     * "free" bills a whole class of tokens at nothing; reading it as "unset" discards an explicit instruction. One
     * money column cannot hold both meanings, so the FACT of the statement gets its own flag.
     *
     * `0` ⇒ not stated: the cache rate is derived at read time from the catalog's cache DISCOUNT applied to the
     * user's own input rate (never the catalog's absolute rate — a user who negotiated $0.10/MTok on a model whose
     * catalog cache rate is $0.50 would otherwise pay 5× MORE for a cache hit than for a miss).
     */
    cachedInputStated: boolFlag('cached_input_stated', false),
    /**
     * Did the USER state the token rates (migration 0016, ADR-0089 §4)? The sibling of `cached_input_stated`,
     * for the same reason: `input_/output_cost_per_mtok_microcents` are `NOT NULL DEFAULT 0`, so "never said"
     * and "stated free" are the same bytes. `0` ⇒ a reader inherits the catalog's token rates; `1` ⇒ the
     * numbers above are the user's own, zero included. Needed only since a MEDIA-ONLY `models pricing`
     * invocation became legal — before that, a `source='user'` row always carried stated rates.
     */
    tokenRatesStated: boolFlag('token_rates_stated', false),
    // Per-modality media-OUTPUT rates (1.AF/D17, ADR-0044 §3) — integer µ¢ per billed unit (per image,
    // per audio-second, per video-second). NULLABLE, and null means UNPRICED, not free: since ADR-0089 §4 a
    // missing rate is reported as an unpriced modality and REFUSED under a strict cost cap (it used to
    // degrade to 0, which is the `CR-55` defect — a price the governor cannot tell from "nothing to charge")
    // (H4). The projection of `ModelPricing.mediaOutputRates`; no shipped model carries one yet.
    mediaImageCostMicrocents: integer('media_image_cost_microcents'),
    mediaAudioCostMicrocents: integer('media_audio_cost_microcents'),
    mediaVideoCostMicrocents: integer('media_video_cost_microcents'),
    // Inline-vs-generative media-output routing (1.AG/ADR-0045 §1): a 'generative' model routes an agent
    // node to generateMedia() (separate-endpoint sync / async-LRO); 'chat' (default) uses the normal turn
    // with output_modalities. Projects onto CapabilityFlags.media.surface; data-driven (no hardcoded ids).
    // Value-set enforced by the `MediaSurface` type + the closed `MEDIA_SURFACES` set (and, at the seam,
    // the optional `CapabilityFlags.media.surface = z.enum(MEDIA_SURFACES)`). A DB CHECK is deferred:
    // SQLite does not support adding a CHECK via `ALTER TABLE ADD COLUMN` — enforcing it would need a full
    // table-rebuild migration (the sibling enum checks live in the initial CREATE; this column is an ALTER ADD).
    mediaSurface: text('media_surface').$type<MediaSurface>().notNull().default('chat'),
    supportsToolCalling: boolFlag('supports_tool_calling', false),
    supportsVision: boolFlag('supports_vision', false),
    supportsStreaming: boolFlag('supports_streaming', true),
    supportsJsonMode: boolFlag('supports_json_mode', false),
    capabilities: jsonText('capabilities').notNull().default('{}'),
    deprecationDate: epochMs('deprecation_date'),
    // Live-discovery cache provenance (2.5.G/ADR-0064 §4): `'static'` (a hardcoded capability/media seed — the
    // default the media-routing `upsert` path writes), `'live'` (discovered via the seam's `listModels` — the
    // bulk refresh writes it), `'user'` (user-supplied pricing, ADR-0065). A text column with a CONSTANT default
    // is legal on `ALTER TABLE ADD` (the table ships EMPTY so existing rows are moot). Like `media_surface`,
    // SQLite `ALTER ADD` carries no CHECK, so the closed `MODEL_CATALOG_SOURCES` set is validated at the store
    // read boundary (`coerceModelCatalogSource`, model-catalog-store.ts) — a tampered value degrades to `'static'`.
    source: text('source').$type<ModelCatalogSource>().notNull().default('static'),
    // The epoch-ms a live refresh last wrote this row (ADR-0064 §5 TTL freshness); NULLABLE — NULL for a
    // static/user row or a never-refreshed row. Backs `providerRefreshedAt` (the max over a provider's active
    // `source='live'` rows). Additive nullable ALTER ADD, like the `media_*_cost_microcents` columns (0003).
    lastRefreshedAt: epochMs('last_refreshed_at'),
    // Per-model PICKER visibility (ADR-0072 point 4) — a HARD filter ABOVE ADR-0064 §6's "dim, never hide"
    // availability rule, and ORTHOGONAL to is_active: a reachable-but-hidden model is `is_active=1, visible=0`.
    // The `/settings > /models` toggle writes it; every write path that rewrites a row must PRESERVE it by
    // read-modify-write, so a routine availability refresh never silently un-hides a model the user hid. Additive
    // `ALTER ADD` with a constant `1` default (the table's rows are all visible until the user hides one).
    visible: boolFlag('visible', true),
    isActive: boolFlag('is_active', true),
    deletedAt: epochMs('deleted_at'),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_model_catalog_provider_model')
      .on(t.providerId, t.modelId)
      .where(sql`${t.deletedAt} is null`),
    index('idx_model_catalog_provider').on(t.providerId),
    index('idx_model_catalog_active')
      .on(t.isActive)
      .where(sql`${t.deletedAt} is null`),
  ],
);

// --- 3. agents (-> model_catalog) ---

export const agents = sqliteTable(
  'agents',
  {
    id: uuidPk(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    modelId: text('model_id')
      .notNull()
      .references(() => modelCatalog.id),
    systemPrompt: text('system_prompt').notNull().default(''),
    tools: jsonText('tools').notNull().default('[]'),
    config: jsonText('config').notNull().default('{}'),
    inputSchema: jsonText('input_schema'),
    outputSchema: jsonText('output_schema'),
    tags: jsonText('tags').notNull().default('[]'),
    sourcePath: text('source_path'),
    isActive: boolFlag('is_active', true),
    deletedAt: epochMs('deleted_at'),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_agents_slug')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    index('idx_agents_model').on(t.modelId),
    index('idx_agents_active')
      .on(t.isActive, desc(t.createdAt))
      .where(sql`${t.deletedAt} is null`),
  ],
);

// --- 4. workflows (no FKs) ---

export const workflows = sqliteTable(
  'workflows',
  {
    id: uuidPk(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    definition: jsonText('definition').notNull(),
    inputSchema: jsonText('input_schema'),
    tags: jsonText('tags').notNull().default('[]'),
    sourcePath: text('source_path'),
    isActive: boolFlag('is_active', true),
    deletedAt: epochMs('deleted_at'),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_workflows_slug')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    index('idx_workflows_active')
      .on(t.isActive, desc(t.updatedAt))
      .where(sql`${t.deletedAt} is null`),
  ],
);

// --- Reversible history archives (ADR-0173) ---

export const historyArchives = sqliteTable(
  'history_archives',
  {
    id: uuidPk(),
    projectRoot: text('project_root').notNull(),
    archivedAt: epochMs('archived_at').notNull(),
    restoredAt: epochMs('restored_at'),
    sessionCount: integer('session_count').notNull(),
    runCount: integer('run_count').notNull(),
  },
  (t) => [
    index('idx_history_archives_project')
      .on(t.projectRoot, desc(t.archivedAt), desc(t.id))
      .where(sql`${t.restoredAt} is null`),
  ],
);

// --- 5. runs (-> workflows) ---

export const runs = sqliteTable(
  'runs',
  {
    id: uuidPk(),
    workflowId: text('workflow_id')
      .notNull()
      .references(() => workflows.id),
    workflowPath: text('workflow_path'),
    projectRoot: text('project_root'),
    // The frozen graph that actually ran — for replay/resume after the YAML changes.
    workflowDefinitionSnapshot: jsonText('workflow_definition_snapshot').notNull(),
    // Host-owned admission contract; NULL identifies historical runs, not a current default.
    catalogAdmissionVersion: integer('catalog_admission_version'),
    // Persisted-only authority ceiling for private/generated runs; never a grant by itself.
    privateAuthorityBindingJson: jsonText('private_authority_binding_json'),
    status: text('status').$type<RunStatus>().notNull().default('pending'),
    executionMode: text('execution_mode').$type<ExecutionMode>().notNull().default('local'),
    // trigger_type carries NO strict CHECK (database-schema.md) — webhook/schedule are
    // Phase-2 values that may legitimately appear; only the default is pinned here.
    triggerType: text('trigger_type').notNull().default('manual'),
    triggerMetadata: jsonText('trigger_metadata').notNull().default('{}'),
    inputJson: jsonText('input_json').notNull().default('{}'),
    outputJson: jsonText('output_json'),
    errorJson: jsonText('error_json'),
    startedAt: epochMs('started_at'),
    completedAt: epochMs('completed_at'),
    totalInputTokens: tokenCount('total_input_tokens'),
    totalOutputTokens: tokenCount('total_output_tokens'),
    totalCostMicrocents: microcents('total_cost_microcents'),
    deletedAt: epochMs('deleted_at'),
    historyArchiveId: text('history_archive_id').references(() => historyArchives.id),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    // CHECK value sets imported from @relavium/shared so the persisted enum cannot
    // drift from the logical RunSchema contract.
    check('runs_status_check', sql`${t.status} in (${inList(RunStatusSchema.options)})`),
    check('runs_execution_mode_check', sql`${t.executionMode} in (${inList(EXECUTION_MODES)})`),
    index('idx_runs_workflow').on(t.workflowId, desc(t.createdAt)),
    index('idx_runs_status')
      .on(t.status, desc(t.createdAt))
      .where(sql`${t.deletedAt} is null`),
    index('idx_runs_cost')
      .on(t.workflowId, t.createdAt, t.totalCostMicrocents)
      .where(sql`${t.deletedAt} is null`),
    // Backs the workflow-agnostic recency lists (`listRuns`/`listActiveRuns` + the 2.5.B Home strip): the
    // ORDER BY `(created_at DESC, id DESC)` over the non-deleted set is served straight off this partial index
    // instead of a `USE TEMP B-TREE` filesort, so the Home cold-open stays fast at scale (discharges the §2.I
    // perf follow-up). The `WHERE deleted_at IS NULL` partial matches every read's soft-delete predicate.
    index('idx_runs_created')
      .on(desc(t.createdAt), desc(t.id))
      .where(sql`${t.deletedAt} is null`),
    // Backs the project-scoped keyset page of the Home's History tab (ADR-0140 §2, migration 0022): the cursor
    // `(created_at, id)` order within one `project_root` is served off this partial index with no filesort. A
    // project-and-terminal-status filter rides the same index with a residual filter; a project with the status of a
    // run in flight (the Home's paused runs) reads `idx_runs_status` instead (run-history-store.ts `projectTerm`, MVP-11
    // unit 7). A second index is added only if its plan test (apps/cli/src/harness/perf-budget.e2e.test.ts) fails.
    index('idx_runs_project_created')
      .on(t.projectRoot, desc(t.createdAt), desc(t.id))
      .where(sql`${t.deletedAt} is null`),
    index('idx_runs_history_archive')
      .on(t.historyArchiveId)
      .where(sql`${t.historyArchiveId} is not null`),
  ],
);

// --- 6. step_executions (-> runs CASCADE, agents, model_catalog) ---

const STEP_STATUSES = ['pending', 'running', 'completed', 'failed', 'skipped'] as const;
type StepStatus = (typeof STEP_STATUSES)[number];

export const stepExecutions = sqliteTable(
  'step_executions',
  {
    id: uuidPk(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    nodeType: text('node_type').notNull(),
    agentId: text('agent_id').references(() => agents.id),
    agentSnapshot: jsonText('agent_snapshot'),
    modelId: text('model_id').references(() => modelCatalog.id),
    attemptNumber: integer('attempt_number').notNull().default(1),
    status: text('status').$type<StepStatus>().notNull().default('pending'),
    inputJson: jsonText('input_json').notNull().default('{}'),
    outputJson: jsonText('output_json'),
    errorJson: jsonText('error_json'),
    startedAt: epochMs('started_at'),
    completedAt: epochMs('completed_at'),
    durationMs: integer('duration_ms'),
    inputTokens: tokenCount('input_tokens'),
    outputTokens: tokenCount('output_tokens'),
    cachedTokens: tokenCount('cached_tokens'),
    costMicrocents: microcents('cost_microcents'),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    check('step_executions_status_check', sql`${t.status} in (${inList(STEP_STATUSES)})`),
    index('idx_step_exec_run').on(t.runId, t.createdAt),
    index('idx_step_exec_run_node').on(t.runId, t.nodeId, t.attemptNumber),
    index('idx_step_exec_agent')
      .on(t.agentId, desc(t.createdAt))
      .where(sql`${t.agentId} is not null`),
    index('idx_step_exec_model')
      .on(t.modelId, desc(t.createdAt))
      .where(sql`${t.modelId} is not null`),
    index('idx_step_exec_cost')
      .on(t.modelId, t.createdAt, t.costMicrocents)
      .where(sql`${t.modelId} is not null`),
  ],
);

// --- 7. messages (-> step_executions CASCADE; run_id denormalized, no FK) ---

export const messages = sqliteTable(
  'messages',
  {
    id: uuidPk(),
    stepExecutionId: text('step_execution_id')
      .notNull()
      .references(() => stepExecutions.id, { onDelete: 'cascade' }),
    // Denormalized for per-run query efficiency; the reference DDL declares no FK here.
    runId: text('run_id').notNull(),
    sequenceNumber: integer('sequence_number').notNull(),
    // role values (system|user|assistant|tool) are documented literals; the reference
    // DDL declares no CHECK on role, so none is added here.
    role: text('role').notNull(),
    content: text('content'),
    contentParts: jsonText('content_parts'),
    toolCalls: jsonText('tool_calls'),
    toolCallId: text('tool_call_id'),
    name: text('name'),
    finishReason: text('finish_reason'),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    index('idx_messages_step').on(t.stepExecutionId, t.sequenceNumber),
    index('idx_messages_run').on(t.runId, t.createdAt),
  ],
);

// --- 8. run_events (-> runs CASCADE; step_execution_id denormalized, no FK) ---

export const runEvents = sqliteTable(
  'run_events',
  {
    id: uuidPk(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    stepExecutionId: text('step_execution_id'),
    // monotonic per run — used for gap detection on reconnect/resync.
    seq: integer('seq').notNull(),
    // ADR-0296. Only a guarded nonterminal jump records the prior durable head.
    checkedPreviousSeq: integer('checked_previous_seq'),
    eventType: text('event_type').notNull(),
    level: text('level').notNull().default('info'),
    nodeId: text('node_id'),
    payloadJson: jsonText('payload_json').notNull().default('{}'),
    ts: epochMs('ts').notNull(),
  },
  (t) => [
    // UNIQUE: `seq` is monotonic per run, so (run_id, seq) must be unique — this enforces
    // the gap-detection invariant at the DB level (a double-write can't reuse a sequence).
    uniqueIndex('idx_run_events_run_seq').on(t.runId, t.seq),
    index('idx_run_events_step')
      .on(t.stepExecutionId, t.ts)
      .where(sql`${t.stepExecutionId} is not null`),
    index('idx_run_events_run_type').on(t.runId, t.eventType, t.ts),
  ],
);

/**
 * ADR-0196: current-writer witness for an active marked run. A row exists
 * only inside one guarded write transaction and is removed before commit.
 * No FK: marked creation inserts the witness before its starter row.
 */
export const runAdmissionWrites = sqliteTable('run_admission_writes', {
  runId: text('run_id').primaryKey(),
  // ADR-0285. Pre-private writers can still insert the older witness.
  privateDelivery: boolFlag('private_delivery', false),
});

/** ADR-0283. Creation and lease witnesses live for one IMMEDIATE transaction. */
export const compositionWrites = sqliteTable('composition_writes', {
  runId: text('run_id').primaryKey(),
});

/** The root owns the frozen tree. Every participating run, including the
 * root, records its own position and the exact admitted invocation. */
export const compositionRuns = sqliteTable(
  'composition_runs',
  {
    runId: text('run_id')
      .primaryKey()
      .references(() => runs.id, { onDelete: 'cascade' }),
    rootRunId: text('root_run_id')
      .notNull()
      .references(() => runs.id),
    parentRunId: text('parent_run_id').references(() => runs.id),
    parentNodeId: text('parent_node_id'),
    parentAttempt: integer('parent_attempt'),
    depth: integer('depth').notNull(),
    planDigest: text('plan_digest').notNull(),
    invocationDigest: text('invocation_digest').notNull(),
    snapshotJson: text('snapshot_json'),
  },
  (t) => [
    uniqueIndex('idx_composition_attempt').on(t.parentRunId, t.parentNodeId, t.parentAttempt),
    index('idx_composition_root').on(t.rootRunId, t.depth),
    check(
      'composition_position',
      sql`(${t.runId} = ${t.rootRunId} AND ${t.depth}=0 AND ${t.snapshotJson} IS NOT NULL AND ${t.parentRunId} IS NULL AND ${t.parentNodeId} IS NULL AND ${t.parentAttempt} IS NULL) OR
 (${t.runId} <> ${t.rootRunId} AND ${t.depth} BETWEEN 1 AND 3 AND ${t.snapshotJson} IS NULL AND ${t.parentRunId} IS NOT NULL AND ${t.parentRunId} <> ${t.runId} AND ${t.parentNodeId} IS NOT NULL AND ${t.parentAttempt} IS NOT NULL AND ${t.parentAttempt} >= 1)`,
    ),
  ],
);

// ADR-0284. A receipt can precede run creation. Keep the original run
// pinned through delivery and interrupted scratch cleanup.
export const privateRunCustody = sqliteTable(
  'private_run_custody',
  {
    runId: text('run_id').primaryKey(),
    artifactId: text('artifact_id').notNull(),
    ownerSessionId: text('owner_session_id').notNull(),
    sourceDigest: text('source_digest').notNull(),
    invocationDigest: text('invocation_digest').notNull(),
    enteredRunId: text('entered_run_id').references(() => runs.id),
    retiring: integer('retiring', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [
    uniqueIndex('idx_private_run_artifact').on(t.artifactId),
    index('idx_private_run_owner').on(t.ownerSessionId, t.runId),
    index('idx_private_run_entered').on(t.enteredRunId),
    check('private_run_identity', sql`${t.enteredRunId} IS NULL OR ${t.enteredRunId} = ${t.runId}`),
    check('private_run_retiring', sql`${t.retiring} IN (0, 1)`),
  ],
);

// --- 9. run_costs (-> runs CASCADE, model_catalog) ---

export const runCosts = sqliteTable(
  'run_costs',
  {
    id: uuidPk(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    nodeId: text('node_id').notNull(),
    modelId: text('model_id').references(() => modelCatalog.id),
    inputTokens: tokenCount('input_tokens'),
    outputTokens: tokenCount('output_tokens'),
    costMicrocents: microcents('cost_microcents'),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [index('idx_run_costs_run').on(t.runId)],
);

// --- 10. agent_sessions (-> agents, model_catalog; the agent-first chat session, ADR-0024) ---

export const agentSessions = sqliteTable(
  'agent_sessions',
  {
    id: uuidPk(),
    agentId: text('agent_id').references(() => agents.id),
    agentSlug: text('agent_slug').notNull(),
    agentSnapshot: jsonText('agent_snapshot'),
    title: text('title'),
    modelId: text('model_id').references(() => modelCatalog.id),
    // working_dir / git_ref / fs_scope_tier are denormalized out of context_json for indexing/filtering;
    // context_json remains the authoritative frozen SessionContext.
    workingDir: text('working_dir'),
    gitRef: text('git_ref'),
    fsScopeTier: text('fs_scope_tier').$type<FsScopeTier>().notNull().default('sandboxed'),
    status: text('status').$type<SessionStatus>().notNull().default('active'),
    contextJson: jsonText('context_json').notNull().default('{}'),
    totalInputTokens: tokenCount('total_input_tokens'),
    totalOutputTokens: tokenCount('total_output_tokens'),
    totalCostMicrocents: microcents('total_cost_microcents'),
    // ADR-0074 §1/§4 — money a provider MAY already have billed for an attempt that returned no trustworthy
    // usage. Deliberately a SEPARATE column from `total_cost_microcents`, never folded into it: this is an
    // ESTIMATE, and mixing it in would present an upper bound as an invoice and break ADR-0070's
    // `SUM(session_costs.cost_microcents) == total_cost_microcents`. It consumes cap capacity on resume without
    // ever inflating a reported cost. Single-writer, like its realized sibling.
    totalConservativeMicrocents: microcents('total_conservative_microcents'),
    // ADR-0098: advanced only by the effect-turn allocator; transcript/session flushes never SET it.
    effectTurnHighWater: integer('effect_turn_high_water').notNull().default(0),
    // ADR-0104: all historical/predecessor inserts are unverified. Only the explicit fresh-owner
    // operation may establish complete zero, in the insertion transaction. Revision triggers are
    // migration-owned SQLite DDL; they track business writes, never money or coverage arithmetic.
    usageMutationRevision: integer('usage_mutation_revision').notNull().default(0),
    usageAckRevision: integer('usage_ack_revision').notNull().default(0),
    usageUnverified: boolFlag('usage_unverified', true),
    usagePendingInvocations: integer('usage_pending_invocations').notNull().default(0),
    usageUnknownCalls: integer('usage_unknown_calls').notNull().default(0),
    usageInvocationHighWater: integer('usage_invocation_high_water').notNull().default(0),
    exportedWorkflowPath: text('exported_workflow_path'),
    deletedAt: epochMs('deleted_at'),
    historyArchiveId: text('history_archive_id').references(() => historyArchives.id),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    // CHECK value sets imported from @relavium/shared so the persisted enum cannot drift from the
    // logical contract: the shared FS_SCOPE_TIERS list and the SessionStatus contract (session.ts).
    check(
      'agent_sessions_fs_scope_tier_check',
      sql`${t.fsScopeTier} in (${inList(FS_SCOPE_TIERS)})`,
    ),
    check(
      'agent_sessions_status_check',
      sql`${t.status} in (${inList(SessionStatusSchema.options)})`,
    ),
    index('idx_agent_sessions_status')
      .on(t.status, desc(t.updatedAt))
      .where(sql`${t.deletedAt} is null`),
    index('idx_agent_sessions_agent')
      .on(t.agentId, desc(t.createdAt))
      .where(sql`${t.agentId} is not null`),
    // Backs `listSessions` + the 2.5.B Home "recent sessions" strip: the ORDER BY `(updated_at DESC, id DESC)`
    // over the non-deleted set is served off this partial index rather than a filesort (the session counterpart
    // of `idx_runs_created`; §2.I perf discharge). `WHERE deleted_at IS NULL` matches the read's soft-delete filter.
    index('idx_agent_sessions_updated')
      .on(desc(t.updatedAt), desc(t.id))
      .where(sql`${t.deletedAt} is null`),
    index('idx_agent_sessions_working_dir_updated')
      .on(t.workingDir, desc(t.updatedAt), desc(t.id))
      .where(sql`${t.deletedAt} is null`),
    index('idx_agent_sessions_history_archive')
      .on(t.historyArchiveId)
      .where(sql`${t.historyArchiveId} is not null`),
  ],
);

// ADR-0243. The original agent_sessions.title is the export seed alone.
export const sessionNames = sqliteTable(
  'session_names',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    // Null on upgrade, empty for a fresh chat started with titles Off.
    titleGeneration: text('title_generation'),
    seed: text('seed').$type<'legacy' | 'pending' | 'fixed'>().notNull().default('legacy'),
    source: text('source').$type<'none' | 'local' | 'model' | 'user'>().notNull().default('none'),
    value: text('value'),
    comparison: text('comparison'),
    clipped: boolFlag('clipped', false),
    revision: integer('revision').notNull().default(0),
  },
  (t) => [
    check('session_names_seed', sql`${t.seed} in ('legacy','pending','fixed')`),
    check('session_names_origin', sql`${t.source} in ('none','local','model','user')`),
    check('session_names_revision', sql`${t.revision} between 0 and 9007199254740991`),
    check(
      'session_names_clipped',
      sql`${t.clipped} = 0 or (${t.clipped} = 1 and ${t.source} = 'local')`,
    ),
    check(
      'session_names_value',
      sql`(${t.source} = 'none' and ${t.revision} = 0 and ${t.value} is null and ${t.comparison} is null) or
  (${t.source} <> 'none' and ${t.revision} > 0 and ${t.value} is not null and length(${t.value}) between 1 and 256 and ${t.comparison} is not null and length(${t.comparison}) between 1 and 256)`,
    ),
  ],
);

// ADR-0244. Private operator authority and at most two accounting rows per session.
export const titleActivations = sqliteTable(
  'title_activations',
  {
    operator: text('operator').primaryKey(),
    activation: text('activation').notNull(),
  },
  (t) => [check('title_activation_bound', sql`length(${t.activation}) between 1 and 32768`)],
);

export const sessionTitleUsage = sqliteTable(
  'session_title_usage',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    purpose: text('purpose', { enum: ['automatic', 'suggestion'] }).notNull(),
    attemptId: text('attempt_id').notNull(),
    invocation: text('invocation').notNull(),
    state: text('state', { enum: ['pending', 'incomplete', 'closed', 'settled'] }).notNull(),
    revision: integer('revision').notNull(),
    input: integer('input').notNull().default(0),
    output: integer('output').notNull().default(0),
    costMicrocents: integer('cost_microcents').notNull().default(0),
    calls: integer('calls').notNull().default(0),
    unknown: integer('unknown').notNull().default(0),
    startedAt: text('started_at').notNull(),
    chargedAt: text('charged_at'),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.purpose] }),
    check('session_title_purpose', sql`${t.purpose} in ('automatic','suggestion')`),
    check('session_title_state', sql`${t.state} in ('pending','incomplete','closed','settled')`),
    check(
      'session_title_bounds',
      sql`${t.input} between 0 and 9007199254740991 and ${t.output} between 0 and 9007199254740991 and ${t.revision} between 0 and 9007199254740991 and ${t.costMicrocents} between 0 and 9007199254740991 and ${t.calls} between 0 and 9007199254740991 and ${t.unknown} between 0 and 9007199254740991`,
    ),
  ],
);

// ADR-0232. Each removed chat belongs to exactly one current removal.
// Restoring a subset leaves the other memberships intact.
export const chatRemovals = sqliteTable(
  'chat_removals',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    operationId: text('operation_id').notNull(),
    workingDir: text('working_dir').notNull(),
    removedAt: integer('removed_at').notNull(),
  },
  (t) => [
    index('idx_chat_removals_scope').on(t.workingDir, desc(t.removedAt), desc(t.sessionId)),
    check(
      'chat_removals_identity',
      sql`length(${t.operationId}) > 0 and length(${t.workingDir}) > 0`,
    ),
  ],
);

// --- 11. session_messages (-> agent_sessions CASCADE, model_catalog; append-only transcript) ---

export const sessionMessages = sqliteTable(
  'session_messages',
  {
    id: uuidPk(),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    sequenceNumber: integer('sequence_number').notNull(),
    // role values (system|user|assistant|tool) are documented literals; the reference DDL declares no
    // CHECK on role (mirrors the run `messages` table), so none is added — the SessionMessageSchema
    // (@relavium/shared) enforces the closed role set at the mapper boundary.
    role: text('role').notNull(),
    content: text('content'),
    // The canonical durable transcript: SessionMessage.content (DurableContentPart[]) is stored here as
    // JSON (database-schema.md §"Mapping SessionMessage to the row"). The other scalar columns below are
    // optional denormalized metadata (NULL when the durable parts array is the sole source of a row).
    contentParts: jsonText('content_parts'),
    toolCalls: jsonText('tool_calls'),
    toolCallId: text('tool_call_id'),
    name: text('name'),
    finishReason: text('finish_reason'),
    // ADR-0123: optional host-recorded presentation metadata, never canonical/model content.
    userDisplayText: text('user_display_text'),
    // The model that produced an assistant turn (fallback-aware); NULL for non-assistant rows.
    modelId: text('model_id').references(() => modelCatalog.id),
    // NOTE (ADR-0070 §5): the per-message `input_tokens` / `output_tokens` / `cost_microcents` columns were DROPPED.
    // They were never written (the persister never passed a meta payload, so every row shipped 0), never read back,
    // and — decisively — a per-message cost column is STRUCTURALLY incapable of holding the truth for a turn whose
    // tool loop billed two models. Money attribution lives in `session_costs`. `model_id` STAYS: it is written
    // (ADR-0059) and remains the per-message "which model wrote this reply" label.
    // Present ONLY on a compaction/trim boundary marker row (role='system', ADR-0062): the durable
    // sequence_number THROUGH which older messages are superseded. NULL on every normal transcript row.
    // Additive nullable column — an older reader that lacks it reads the marker as an inert system row.
    compactionDroppedThroughSequence: integer('compaction_dropped_through_sequence'),
    // ADR-0119: present ONLY on an INTERRUPTION row (role='system', empty content) — the terminal row of a retained
    // aborted/failed/denied/turn_limit turn. A closed reason, and a closed ErrorCode only for 'failed'. NULL on every
    // other row. Additive nullable columns; CHECK-constrained so a forged value cannot be stored (see the checks below).
    interruptionReason: text('interruption_reason'),
    interruptionCode: text('interruption_code'),
    // ADR-0300. Both or neither, checked by the interruption schema on write and read.
    responseRequested: integer('response_requested'),
    responseAllowed: integer('response_allowed'),
    // ADR-0148 §6: present ONLY on a RECORD row (role='system', empty content) — a content-free fact about the session: an
    // effective mode change (`mode_change`: from → to, two different closed modes) or a released estimate (`cost_release`: the
    // durable amount in micro-cents). NULL on every other row. Additive nullable columns, CHECK-constrained like the interruption's.
    recordKind: text('record_kind'),
    recordFrom: text('record_from'),
    recordTo: text('record_to'),
    recordMicrocents: integer('record_microcents'),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    // UNIQUE: sequence_number is monotonic per session (append-only), so (session_id, sequence_number)
    // must be unique — enforcing the gap-free transcript invariant at the DB level (no double-write).
    uniqueIndex('idx_session_messages_seq').on(t.sessionId, t.sequenceNumber),
    index('idx_session_messages_session').on(t.sessionId, t.createdAt),
    check(
      'session_messages_interruption_reason_check',
      sql`${t.interruptionReason} is null or ${t.interruptionReason} in (${inList(SESSION_INTERRUPTION_REASONS)})`,
    ),
    check(
      'session_messages_interruption_code_check',
      sql`${t.interruptionCode} is null or ${t.interruptionCode} in (${inList(ERROR_CODES)})`,
    ),
    // The row's SHAPE, at rest: no reason means no code; a reason belongs to a system row that is not also a
    // compaction boundary marker; and the code is present exactly when the reason is 'failed'.
    check(
      'session_messages_interruption_shape_check',
      sql`(${t.interruptionReason} is null and ${t.interruptionCode} is null) or (${t.interruptionReason} is not null and ${t.role} = 'system' and ${t.compactionDroppedThroughSequence} is null and (${t.contentParts} is null or ${t.contentParts} = '[]') and ((${t.interruptionReason} = 'failed') = (${t.interruptionCode} is not null)))`,
    ),
    // ADR-0148 §6, the record row. Each column holds only its closed set, and the amount only a non-negative integer.
    check(
      'session_messages_record_kind_check',
      sql`${t.recordKind} is null or ${t.recordKind} in (${inList(SESSION_RECORD_KINDS)})`,
    ),
    check(
      'session_messages_record_from_check',
      sql`${t.recordFrom} is null or ${t.recordFrom} in (${inList(CHAT_MODES)})`,
    ),
    check(
      'session_messages_record_to_check',
      sql`${t.recordTo} is null or ${t.recordTo} in (${inList(CHAT_MODES)})`,
    ),
    check(
      'session_messages_record_microcents_check',
      sql`${t.recordMicrocents} is null or (typeof(${t.recordMicrocents}) = 'integer' and ${t.recordMicrocents} between 0 and 9007199254740991)`,
    ),
    // The record row's SHAPE, at rest: no kind means no field; a kind belongs to a system row that is neither a compaction boundary
    // marker nor an interruption row (the mutual exclusion the interruption shape check above cannot state from its side without a
    // rebuild) and carries no content; a mode change names two different modes and no amount; a release names an amount and no mode.
    check(
      'session_messages_record_shape_check',
      sql`(${t.recordKind} is null and ${t.recordFrom} is null and ${t.recordTo} is null and ${t.recordMicrocents} is null) or (${t.recordKind} is not null and ${t.role} = 'system' and ${t.compactionDroppedThroughSequence} is null and ${t.interruptionReason} is null and ${t.interruptionCode} is null and (${t.contentParts} is null or ${t.contentParts} = '[]') and ((${t.recordKind} = 'mode_change' and ${t.recordFrom} is not null and ${t.recordTo} is not null and ${t.recordFrom} <> ${t.recordTo} and ${t.recordMicrocents} is null) or (${t.recordKind} = 'cost_release' and ${t.recordMicrocents} is not null and ${t.recordFrom} is null and ${t.recordTo} is null)))`,
    ),
  ],
);

// --- 11a. session_activity (bounded operator-facing history of delegated workers and inline runs) ---
// The live delegation host and inline activity store are process-local. This table keeps the small, bounded
// summary each settled item needs so `/activity` can still name it after `chat resume`. It is deliberately NOT a
// child transcript: no messages, tool arguments or raw outputs beyond the same bounded result the activity view
// already shows. `payload_json` is parsed and validated by the CLI; a damaged row is skipped, never trusted.
// ADR-0256. The same bounded summary moves between two lists.
const activityColumns = () => ({
  id: uuidPk(),
  sessionId: text('session_id')
    .notNull()
    .references(() => agentSessions.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'worker' | 'inline_workflow'>().notNull(),
  refId: text('ref_id').notNull(),
  status: text('status').notNull(),
  payloadJson: jsonText('payload_json').notNull(),
  createdAt: epochMs('created_at').notNull(),
  updatedAt: epochMs('updated_at').notNull(),
});
export const sessionActivity = sqliteTable(
  'session_activity',
  {
    ...activityColumns(),
    // The migration fills this paging key on older writers' inserts too.
    workingDir: text('working_dir'),
  },
  (t) => [
    index('idx_session_activity_scope').on(t.workingDir, desc(t.updatedAt), desc(t.id)),
    uniqueIndex('idx_session_activity_ref').on(t.sessionId, t.kind, t.refId),
    index('idx_session_activity_session').on(t.sessionId, desc(t.createdAt)),
    check('session_activity_kind_check', sql`${t.kind} in ('worker', 'inline_workflow')`),
  ],
);

export const removedSessionActivity = sqliteTable(
  'removed_session_activity',
  {
    ...activityColumns(),
    workingDir: text('working_dir').notNull(),
    operationId: text('operation_id').notNull(),
    removedAt: epochMs('removed_at').notNull(),
  },
  (t) => [
    uniqueIndex('idx_removed_session_activity_ref').on(t.sessionId, t.kind, t.refId),
    index('idx_removed_session_activity_scope').on(t.workingDir, desc(t.removedAt), desc(t.id)),
    check('removed_session_activity_kind', sql`${t.kind} in ('worker','inline_workflow')`),
    check(
      'removed_session_activity_identity',
      sql`length(${t.operationId}) > 0 and length(${t.workingDir}) > 0 and ${t.removedAt} > 0`,
    ),
  ],
);

export const runRemovals = sqliteTable(
  'run_removals',
  {
    runId: text('run_id')
      .primaryKey()
      .references(() => runs.id, { onDelete: 'cascade' }),
    operationId: text('operation_id').notNull(),
    projectRoot: text('project_root').notNull(),
    removedAt: epochMs('removed_at').notNull(),
  },
  (t) => [
    index('idx_run_removals_scope').on(t.projectRoot, desc(t.removedAt), desc(t.runId)),
    check(
      'run_removals_identity',
      sql`length(${t.operationId}) > 0 and length(${t.projectRoot}) > 0 and ${t.removedAt} > 0`,
    ),
  ],
);

// --- 11b. session_costs (per-(session, model) money attribution, ADR-0070) ---
// The durable per-model spend of a chat session. It exists because a `session_messages` row holds exactly ONE
// `model_id`, and a single turn can bill TWO models: the tool loop makes a fresh fallback-chain call per iteration,
// so iteration 1 can succeed on model A and iteration 2 fail over to B. A per-message cost column cannot represent
// that turn without lying — which is why `session_messages`' own token/cost columns were dropped (ADR-0070 §5).
//
// THE INVARIANT (ADR-0070 §3): SUM(session_costs.cost_microcents) == agent_sessions.total_cost_microcents, for every
// session. It holds because both sides are fed by the SAME `cost:updated` event, with the same arithmetic, in the
// SAME transaction, from the single emitter — including errored turns, aborted turns, and compaction spend.
export const sessionCosts = sqliteTable(
  'session_costs',
  {
    id: uuidPk(),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    // The RAW provider model string from `cost:updated.model` — the KEY, deliberately NOT the catalog FK (a divergence
    // from `run_costs`, and a reviewer must not "fix" it back). The FK target is a catalog UUID that resolves to NULL
    // for an UNCATALOGED model (custom, self-hosted, brand-new), and NULLs are DISTINCT under UNIQUE in both SQLite
    // and Postgres — so keying on it would make `ON CONFLICT` never match: every uncataloged egress would insert a
    // NEW row, and two different uncataloged models would collapse into one indistinguishable bucket.
    model: text('model').notNull(),
    // Nullable, WRITTEN (never a dead column, unlike `run_costs.model_id`) join column for catalog enrichment only.
    modelCatalogId: text('model_catalog_id').references(() => modelCatalog.id),
    inputTokens: tokenCount('input_tokens'),
    outputTokens: tokenCount('output_tokens'),
    cacheReadTokens: tokenCount('cache_read_tokens'),
    cacheWriteTokens: tokenCount('cache_write_tokens'),
    costMicrocents: microcents('cost_microcents'),
    // ADR-0074 §4's per-model conservative attribution, keyed by the SAME `(session_id, model, is_legacy)` unique
    // index as the realized figure — so the two are joinable per model with no second key to keep in step. Kept
    // out of `cost_microcents` for the same reason the session total keeps them apart: an estimate is not spend.
    conservativeMicrocents: microcents('conservative_microcents'),
    // COUNTERS, not booleans: 2.6.Q can price a model MID-SESSION, so a single (session, model) row folds both priced
    // and unpriced egresses. A boolean would become meaningless the moment that happens (ADR-0070 §6).
    callCount: tokenCount('call_count'),
    unpricedCalls: tokenCount('unpriced_calls'),
    // The legacy discriminator (ADR-0070 §4; column added by migration 0010). 0009's backfill wrote ONE aggregate
    // row per pre-2.6.C session — a
    // real total with no per-model breakdown behind it — and it must be distinguishable from a real model row by the
    // SCHEMA, never by its `model` string. The sentinel string alone cannot do it: `model` is the RAW provider id
    // precisely BECAUSE a custom/self-hosted id can be any non-empty string (see `model` above), so "no real id looks
    // like the sentinel" is the one assumption this table is built to refuse. It rides in the unique index, so a real
    // egress (always `false`) can never upsert ONTO the legacy row — not even one whose model is literally the
    // sentinel. `/cost` branches on this column, not on a string compare.
    isLegacy: integer('is_legacy', { mode: 'boolean' }).notNull().default(false),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    // The upsert target. One row per (session, model, isLegacy) — the shape the additive fold needs, with the legacy
    // aggregate held apart from the real rows by construction rather than by convention.
    uniqueIndex('idx_session_costs_session_model').on(t.sessionId, t.model, t.isLegacy),
    // Covering the `/cost` read: per-session, ordered by spend.
    index('idx_session_costs_session').on(t.sessionId, t.costMicrocents),
    // The DB is the system of record: an empty-string model would be a silent, un-attributable money bucket. The
    // event type already forbids it (`cost:updated.model` is a Zod nonEmptyString) — this is the last line.
    check('session_costs_model_nonempty', sql`${t.model} <> ''`),
  ],
);

/** Content-free, bounded local measurement of governed chat approvals (ADR-0154). */
export const approvalDecisions = sqliteTable(
  'approval_decisions',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    turnIndex: integer('turn_index').notNull(),
    createdAt: epochMs('created_at').notNull(),
    actionClass: text('action_class', { enum: TOOL_ACTION_CLASSES }).notNull(),
    toolLabel: text('tool_label').notNull(),
    mode: text('mode', { enum: CHAT_MODES }).notNull(),
    commandClass: text('command_class', { enum: COMMAND_CLASSES }),
    scope: text('scope', { enum: APPROVAL_DECISION_SCOPES }).notNull(),
    answer: text('answer', { enum: APPROVAL_DECISION_ANSWERS }).notNull(),
    denialClass: text('denial_class', { enum: APPROVAL_DENIAL_CLASSES }),
    latencyMs: integer('latency_ms'),
    reviewer: text('reviewer', { enum: APPROVAL_REVIEWER_OUTCOMES }),
  },
  (t) => [
    index('idx_approval_decisions_session').on(t.sessionId, desc(t.id)),
    check(
      'approval_decisions_turn_index',
      sql`typeof(${t.turnIndex}) = 'integer' and ${t.turnIndex} between 0 and 9007199254740991`,
    ),
    check(
      'approval_decisions_action_class',
      sql`${t.actionClass} in (${inList(TOOL_ACTION_CLASSES)})`,
    ),
    check('approval_decisions_mode', sql`${t.mode} in (${inList(CHAT_MODES)})`),
    check(
      'approval_decisions_command_class',
      sql`${t.commandClass} is null or (${t.actionClass} = 'process' and ${t.commandClass} in (${inList(COMMAND_CLASSES)}))`,
    ),
    check('approval_decisions_scope', sql`${t.scope} in (${inList(APPROVAL_DECISION_SCOPES)})`),
    check('approval_decisions_answer', sql`${t.answer} in (${inList(APPROVAL_DECISION_ANSWERS)})`),
    check(
      'approval_decisions_denial_class',
      sql`(${t.answer} = 'approve' and ${t.denialClass} is null) or (${t.answer} = 'reject' and ${t.denialClass} is not null and ${t.denialClass} in (${inList(APPROVAL_DENIAL_CLASSES)}))`,
    ),
    check(
      'approval_decisions_latency',
      sql`${t.latencyMs} is null or (typeof(${t.latencyMs}) = 'integer' and ${t.latencyMs} between 0 and 9007199254740991)`,
    ),
    check(
      'approval_decisions_reviewer',
      sql`${t.reviewer} is null or ${t.reviewer} in (${inList(APPROVAL_REVIEWER_OUTCOMES)})`,
    ),
  ],
);

/** ADR-0152 stores checked routes and activation order. The bodies stay in the host's projection. */
export const sessionActiveContext = sqliteTable(
  'session_active_context',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['skill', 'rule', 'nested_instruction'] }).notNull(),
    relPath: text('rel_path').notNull(),
    rootKey: text('root_key').notNull(),
    sha256: text('sha256').notNull(),
    realDigest: text('real_digest').notNull(),
    state: text('state', { enum: ['active', 'suppressed'] }).notNull(),
    activatedSeq: integer('activated_seq').notNull(),
    activatedOrdinal: integer('activated_ordinal').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.kind, t.relPath] }),
    index('idx_session_active_context_order').on(t.sessionId, t.activatedSeq, t.activatedOrdinal),
    check('session_active_context_kind', sql`${t.kind} in ('skill', 'rule', 'nested_instruction')`),
    check(
      'session_active_context_state',
      sql`${t.state} = 'active' or (${t.state} = 'suppressed' and ${t.kind} = 'rule')`,
    ),
    check('session_active_context_path', sql`length(${t.relPath}) between 1 and 1024`),
    check(
      'session_active_context_root',
      sql`length(${t.rootKey}) = 64 and ${t.rootKey} not glob '*[^0-9a-f]*'`,
    ),
    check(
      'session_active_context_hash',
      sql`length(${t.sha256}) = 64 and ${t.sha256} not glob '*[^0-9a-f]*'`,
    ),
    check(
      'session_active_context_route',
      sql`length(${t.realDigest}) = 64 and ${t.realDigest} not glob '*[^0-9a-f]*'`,
    ),
    check(
      'session_active_context_seq',
      sql`typeof(${t.activatedSeq}) = 'integer' and ${t.activatedSeq} between 0 and 9007199254740991`,
    ),
    check(
      'session_active_context_ordinal',
      sql`typeof(${t.activatedOrdinal}) = 'integer' and ${t.activatedOrdinal} between 0 and 9007199254740991`,
    ),
  ],
);

// ADR-0104 coverage-only foundations. Neither table writes/deduplicates realized money. Step 4
// leaves provider invocation production inactive; pending and settlement activation is a later,
// atomic vertical slice through the engine and shipping persister.
export const sessionUsageCoverage = sqliteTable(
  'session_usage_coverage',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    pendingInvocations: integer('pending_invocations').notNull().default(0),
    unknownCalls: integer('unknown_calls').notNull().default(0),
  },
  (t) => [
    uniqueIndex('idx_session_usage_coverage_model').on(t.sessionId, t.model),
    check('session_usage_coverage_model_check', sql`length(${t.model}) between 1 and 4096`),
    check(
      'session_usage_coverage_pending_check',
      sql`typeof(${t.pendingInvocations}) = 'integer' and ${t.pendingInvocations} between 0 and 9007199254740991`,
    ),
    check(
      'session_usage_coverage_unknown_check',
      sql`typeof(${t.unknownCalls}) = 'integer' and ${t.unknownCalls} between 0 and 9007199254740991`,
    ),
  ],
);

/** Selection identity copied at admission. Totals remain in the existing usage ledger. */
export const sessionModelAttempts = sqliteTable(
  'session_model_attempts',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    producerId: text('producer_id').notNull(),
    selectionRevision: integer('selection_revision').notNull(),
    slot: integer('slot').notNull(),
    deployment: jsonText('deployment').notNull(),
    model: text('model').notNull(),
    state: text('state', {
      enum: ['pending', 'not_invoked', 'official_refusal', 'incomplete', 'complete'],
    }).notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    costMicrocents: integer('cost_microcents'),
    priced: integer('priced', { mode: 'boolean' }),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.ordinal] }),
    check(
      'session_model_attempt_identity',
      sql`${safeCount(t.ordinal)} AND ${t.ordinal} > 0
        AND ${safeCount(t.selectionRevision)} AND ${t.selectionRevision} > 0
        AND ${safeCount(t.slot)}`,
    ),
    check(
      'session_model_attempt_outcome',
      sql`(${t.state} IN ('pending','not_invoked','official_refusal','incomplete')
        AND ${t.inputTokens} IS NULL AND ${t.outputTokens} IS NULL AND ${t.priced} IS NULL AND ${t.costMicrocents} IS NULL)
        OR (${t.state} = 'complete' AND ${safeCount(t.inputTokens)} AND ${safeCount(t.outputTokens)}
          AND ${t.priced} IS NOT NULL AND ${t.priced} IN (0,1) AND ${safeCount(t.costMicrocents)})`,
    ),
  ],
);

/** Only unresolved or receipt-eligible identities survive; this is not a historical money ledger. */
export const sessionUsageInvocations = sqliteTable(
  'session_usage_invocations',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    producerId: text('producer_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    dispatchId: text('dispatch_id').notNull(),
    round: integer('round').notNull(),
    chainAttempt: integer('chain_attempt').notNull(),
    model: text('model').notNull(),
    coverageState: text('coverage_state', { enum: ['pending', 'incomplete'] })
      .notNull()
      .default('pending'),
  },
  (t) => [
    uniqueIndex('idx_session_usage_invocations_identity').on(t.sessionId, t.producerId, t.ordinal),
    check(
      'session_usage_invocations_state_check',
      sql`${t.coverageState} in ('pending', 'incomplete')`,
    ),
    check(
      'session_usage_invocations_producer_check',
      sql`length(${t.producerId}) between 1 and 256`,
    ),
    check(
      'session_usage_invocations_dispatch_check',
      sql`length(${t.dispatchId}) between 1 and 256`,
    ),
    check('session_usage_invocations_model_check', sql`length(${t.model}) between 1 and 4096`),
    check(
      'session_usage_invocations_ordinal_check',
      sql`typeof(${t.ordinal}) = 'integer' and ${t.ordinal} between 1 and 9007199254740991`,
    ),
    check(
      'session_usage_invocations_round_check',
      sql`typeof(${t.round}) = 'integer' and ${t.round} between 0 and 9007199254740991`,
    ),
    check(
      'session_usage_invocations_attempt_check',
      sql`typeof(${t.chainAttempt}) = 'integer' and ${t.chainAttempt} between 1 and 9007199254740991`,
    ),
  ],
);

/** ADR-0280. Live chat identities, independent of the rotating activity display. */
export const sessionChildren = sqliteTable(
  'session_children',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    childRunId: text('child_run_id').primaryKey().notNull(),
    parentChildRunId: text('parent_child_run_id'),
    workerId: text('worker_id').notNull(),
    depth: integer('depth').notNull(),
  },
  (t) => [
    uniqueIndex('idx_session_children_ref').on(t.sessionId, t.workerId),
    uniqueIndex('idx_session_children_owner').on(t.sessionId, t.childRunId),
    index('idx_session_children_parent').on(t.sessionId, t.parentChildRunId, t.childRunId),
    foreignKey({
      columns: [t.sessionId, t.parentChildRunId],
      foreignColumns: [t.sessionId, t.childRunId],
    }),
    check(
      'session_children_identity',
      sql`length(${t.childRunId}) between 1 and 256
      and length(${t.workerId}) between 1 and 256
      and ${t.childRunId} <> ${t.sessionId} and ${t.childRunId} <> ${t.workerId}
      and typeof(${t.depth}) = 'integer'
      and ((${t.depth} = 1 and ${t.parentChildRunId} is null) or
        (${t.depth} between 2 and 3 and ${t.parentChildRunId} is not null
          and ${t.childRunId} <> ${t.parentChildRunId}))`,
    ),
  ],
);

export const sessionChildUsage = sqliteTable(
  'session_child_usage',
  {
    childRunId: text('child_run_id')
      .notNull()
      .references(() => sessionChildren.childRunId, { onDelete: 'cascade' }),
    assignment: integer('assignment').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    costMicrocents: integer('cost_microcents').notNull().default(0),
    calls: integer('calls').notNull().default(0),
    unpricedCalls: integer('unpriced_calls').notNull().default(0),
    pendingInvocations: integer('pending_invocations').notNull().default(0),
    unknownCalls: integer('unknown_calls').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.childRunId, t.assignment] }),
    check(
      'session_child_usage_counts',
      sql`${safeCount(t.assignment)} and ${t.assignment} > 0
      and ${safeCount(t.inputTokens)} and ${safeCount(t.outputTokens)}
      and ${safeCount(t.cacheReadTokens)} and ${safeCount(t.cacheWriteTokens)}
      and ${safeCount(t.costMicrocents)} and ${safeCount(t.calls)}
      and ${safeCount(t.unpricedCalls)} and ${t.unpricedCalls} <= ${t.calls}
      and ${safeCount(t.pendingInvocations)} and ${safeCount(t.unknownCalls)}`,
    ),
  ],
);

/** Exactly one current charge owner per unresolved, attributed receipt. */
export const sessionChildInvocations = sqliteTable(
  'session_child_invocations',
  {
    sessionId: text('session_id').notNull(),
    producerId: text('producer_id').notNull(),
    ordinal: integer('ordinal').notNull(),
    childRunId: text('child_run_id').notNull(),
    assignment: integer('assignment').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.producerId, t.ordinal] }),
    index('idx_session_child_invocations_usage').on(t.childRunId, t.assignment),
    foreignKey({
      columns: [t.sessionId, t.producerId, t.ordinal],
      foreignColumns: [
        sessionUsageInvocations.sessionId,
        sessionUsageInvocations.producerId,
        sessionUsageInvocations.ordinal,
      ],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.sessionId, t.childRunId],
      foreignColumns: [sessionChildren.sessionId, sessionChildren.childRunId],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.childRunId, t.assignment],
      foreignColumns: [sessionChildUsage.childRunId, sessionChildUsage.assignment],
    }).onDelete('cascade'),
  ],
);

// --- 12. media_objects (no FK; the host-owned media retention/GC store, ADR-0042) ---
// The FIRST persisted mutable state outside the ADR-0003 derived-from-run_events model — a retention
// store, NOT a checkpoint store. The content-addressed `media://sha256-<64hex>` handle is the integrity
// hash (no separate checksum). `deleted_at` (the table soft-delete convention) is set by refcount-GC
// byte-reclamation once the grace window (default 7 days, from `last_referenced_at`) has elapsed.
export const mediaObjects = sqliteTable(
  'media_objects',
  {
    id: uuidPk(),
    // A UNIQUE CONSTRAINT (not merely a unique index): the media_references FK targets handle, and a
    // Postgres FK target must be a unique constraint / PK (a bare unique index is insufficient) — so
    // `.unique()` keeps the SQLite↔Postgres parity ([ADR-0005]/[ADR-0042]).
    handle: text('handle').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    modality: text('modality').$type<MediaModality>().notNull(),
    byteLength: integer('byte_length').notNull(),
    durationMs: integer('duration_ms'),
    lastReferencedAt: epochMs('last_referenced_at').notNull(),
    deletedAt: epochMs('deleted_at'),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    check('media_objects_modality_check', sql`${t.modality} in (${inList(MEDIA_MODALITIES)})`),
    // GC sweep cursor: live objects ordered by recency-of-reference (grace-window candidates first).
    index('idx_media_objects_gc')
      .on(t.lastReferencedAt)
      .where(sql`${t.deletedAt} is null`),
  ],
);

// --- 13. media_references (-> media_objects.handle CASCADE; per-distinct-reference junction, ADR-0042) ---
// One junction serves BOTH refcount/sweep and read_media authz. `scope_kind` is a superset:
// `run`/`node` are refcount + terminal-sweep lifetime entries; `session`/`workspace` are ALSO the
// ADR-0044 read_media authz Scope kinds (authz consults session/workspace rows ONLY — a run/node
// reference never grants read). The refcount derives from the row count; the terminal sweep removes
// the run's `run` rows.
export const mediaReferences = sqliteTable(
  'media_references',
  {
    id: uuidPk(),
    handle: text('handle')
      .notNull()
      .references(() => mediaObjects.handle, { onDelete: 'cascade' }),
    scopeKind: text('scope_kind').$type<MediaScopeKind>().notNull(),
    scopeId: text('scope_id').notNull(),
    createdAt: epochMs('created_at').notNull(),
  },
  (t) => [
    check(
      'media_references_scope_kind_check',
      sql`${t.scopeKind} in (${inList(MEDIA_SCOPE_KINDS)})`,
    ),
    // A scope references a handle at most once (per-distinct-reference; the refcount = row count).
    uniqueIndex('idx_media_references_unique').on(t.handle, t.scopeKind, t.scopeId),
    // Terminal-state sweep (reclaim a run's refs) + read_media authz lookup (by scope).
    index('idx_media_references_scope').on(t.scopeKind, t.scopeId),
    index('idx_media_references_handle').on(t.handle),
  ],
);

// --- 14. model_metadata (NO FK — the DB mirror of the models.dev catalog, ADR-0072) ---
// The durable overlay backing that replaces the `~/.relavium` file cache: price/limits/reasoning/capabilities +
// pure enrichment for EVERY model, refreshed from models.dev. Keyed by `model_id` alone — the SAME key space as the
// generated `CATALOG_SNAPSHOT` (`Record<string, CatalogModel>`), NOT the `model_catalog` UUID — so an entry is
// stored ONCE, provider-agnostic (a `CatalogModel` carries its own `provider`). A LEAF table: no FK referrers, and
// deliberately NO FK to `model_catalog` (keyed `(provider_id, model_id)`) — a models.dev long-tail model may name a
// provider the user has not registered. This table is NEVER the terminal money source: the binary snapshot floor
// stays authoritative for shipped ids; this only BACKS the additive overlay (ADR-0072 point 2).
export const modelMetadata = sqliteTable(
  'model_metadata',
  {
    modelId: text('model_id').primaryKey(),
    // Provider as COERCED text (a `ProviderId`) — no FK, validated against the closed set at the read boundary.
    provider: text('provider').notNull(),
    displayName: text('display_name').notNull(),
    contextWindowTokens: integer('context_window_tokens').notNull(),
    maxOutputTokens: integer('max_output_tokens').notNull(),
    // MONEY — micro-cents per Mtok. Base input/output are NOT NULL: the additive-admission gate requires both
    // FINITE and > 0 (ADR-0072 point 3b), so a row missing either is not a valid catalog entry.
    inputCostPerMtokMicrocents: integer('input_cost_per_mtok_microcents').notNull(),
    outputCostPerMtokMicrocents: integer('output_cost_per_mtok_microcents').notNull(),
    // Cache rates: NULLABLE, and the DB→CatalogModel projection maps NULL → `undefined`, NEVER `0` (ADR-0071 §10 /
    // ADR-0072 point 3c) — `0` means "no discount" and would price a cached read at zero. This is DISTINCT from
    // `model_catalog.cached_input_*` (NOT NULL DEFAULT 0 + a `stated` flag): here NULL carries "absent" directly.
    cachedInputCostPerMtokMicrocents: integer('cached_input_cost_per_mtok_microcents'),
    cacheWriteCostPerMtokMicrocents: integer('cache_write_cost_per_mtok_microcents'),
    // Context-size pricing tiers (`CatalogPriceTier[]`), JSON. NULL ⇒ the flat rate applies at every length.
    contextTiers: jsonText('context_tiers'),
    // Reasoning control shape (`ReasoningControls`), JSON. NULL ⇒ the SAFE default (no reasoning / no knob). It MUST
    // NOT be conflated with `model_catalog.supports_*` booleans, whose default is REJECT — here absent ⇒ safe.
    reasoning: jsonText('reasoning'),
    // Per-model request capabilities (`RequestCapabilities`), JSON. NULL ⇒ accept-ALL (a field is present only when
    // the model REJECTS that parameter) — again the opposite default from the `supports_*` flags.
    requestCapabilities: jsonText('request_capabilities'),
    // --- Pure ENRICHMENT (ADR-0072 point 5): never on the pricing/wire path; freely auto-refreshed for ALL rows. ---
    inputModalities: jsonText('input_modalities'),
    outputModalities: jsonText('output_modalities'),
    knowledgeCutoff: text('knowledge_cutoff'),
    // models.dev publishes no per-model description today; carried NULLABLE at the maintainer's explicit request,
    // populated only when a Relavium-owned overlay or a second source exists (ADR-0072 Negative).
    description: text('description'),
    // --- Bookkeeping ---
    // WHICH store is authoritative for this row's money+wire: `shipped` (pinned to the binary snapshot — money+wire
    // NEVER rewritten by a refresh, only pure-enrichment columns are) vs `refreshed` (a long-tail model admitted
    // through the shared gate). CHECK'd here — unlike `model_catalog.source`, this is an initial CREATE.
    origin: text('origin').$type<CatalogMetadataOrigin>().notNull(),
    // The normalizer version that WROTE this row. A row written by an older normalizer is treated as ABSENT (falls
    // to the snapshot) until a refresh rewrites it (ADR-0072 points 6-7) — checked BEFORE admission.
    catalogSchemaVersion: integer('catalog_schema_version').notNull(),
    refreshedAt: epochMs('refreshed_at'),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [
    check('model_metadata_origin_check', sql`${t.origin} in (${inList(CATALOG_METADATA_ORIGINS)})`),
    // Money floor AT REST (belt-and-suspenders to the runtime gate). A REFRESHED long-tail row must be priced on
    // both sides (the gate refuses it otherwise); a SHIPPED row is whatever the reviewed snapshot says — a free
    // shipped model (input 0) is legitimate and pinned, so the positivity check is scoped to refreshed rows only.
    check(
      'model_metadata_refreshed_base_price_positive',
      sql`${t.origin} = 'shipped' OR (${t.inputCostPerMtokMicrocents} > 0 AND ${t.outputCostPerMtokMicrocents} > 0)`,
    ),
    index('idx_model_metadata_provider').on(t.provider),
  ],
);

// --- 15. catalog_meta (NO FK — the singleton cursor for the DB-backed catalog, ADR-0072 points 6-7) ---
// AT MOST one row (id = 1): the PK + the `id = 1` CHECK together forbid a second row and any id ≠ 1, but neither
// FORCES a row to exist — it is created LAZILY by the host's first `upsertMeta` (there is no bootstrap seed or
// migration insert), so the table is 0-or-1 rows, never guaranteed-present. Holds the durable state the refresh +
// boot-seed need: the SHA of the
// snapshot the shipped rows were last seeded from (gates re-seeding after a binary upgrade), the normalizer version
// of the stored rows (a read admits DB rows only when it matches the running binary), the two independent per-axis
// TTL cursors (availability = first-party provider lists; catalog = third-party models.dev), and the last upstream
// ETag for conditional revalidation.
export const catalogMeta = sqliteTable(
  'catalog_meta',
  {
    id: integer('id').primaryKey(),
    seededSnapshotSha: text('seeded_snapshot_sha'),
    catalogSchemaVersion: integer('catalog_schema_version'),
    availabilityCheckedAt: epochMs('availability_checked_at'),
    catalogCheckedAt: epochMs('catalog_checked_at'),
    catalogSourceEtag: text('catalog_source_etag'),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (t) => [check('catalog_meta_singleton', sql`${t.id} = 1`)],
);

// --- 16. run_leases (-> runs CASCADE; cross-process run ownership, ADR-0079) ---

/**
 * Which process currently OWNS a run, and the monotonic token that makes a stale owner harmless
 * ([ADR-0079](../../../docs/decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §1).
 *
 * **A table, not columns on `runs`.** That row is a DERIVED projection the event fold rewrites
 * (`applyDerived`), so authoritative, non-derived ownership state in it mixes two lifetimes in one row and
 * invites a fold to clobber it. A table is also queryable — by a human diagnosing a stuck run, and by the
 * lease-aware `reconcile()`.
 *
 * **`generation` is the fence.** It increments on every successful acquire — including `reconcile()`'s
 * takeover of an expired lease — and never resets, so a stale owner's token is recognisably OLD rather than
 * merely different. That is the property a `last_seq` CAS cannot give: a CAS stops two processes writing the
 * same row, the fence is what stops the loser continuing to act.
 */
export const runLeases = sqliteTable('run_leases', {
  /** The run this lease owns. PK, not a surrogate id: at most one lease row per run, enforced by the PK. */
  runId: text('run_id')
    .primaryKey()
    .references(() => runs.id, { onDelete: 'cascade' }),
  /** Opaque per-process identity, for the error message a loser shows ("held by …") and for diagnosis. */
  ownerId: text('owner_id').notNull(),
  /**
   * The fencing token, carried on every durable write and checked in the same transaction as the append.
   *
   * Bumps on every successful acquire, but **not monotonic across a run's whole life**: `release` deletes the
   * row, and §4 releases on every gate park, so the next acquire starts at 1 again. What keeps a stale owner
   * out is `(owner_id, generation)` pair-equality plus fail-closed-on-a-missing-row — see ADR-0079 §1's
   * 2026-08-17 amendment, which records the residual risk and what a genuinely monotonic token would cost.
   */
  generation: integer('generation').notNull(),
  /**
   * When this lease stops being live, in epoch ms — compared STORE-SIDE against the injected `deps.now`, so
   * every process on the machine measures against one clock and the platform-free engine gains no second
   * notion of time (ADR-0079 §6). The heartbeat pushes it forward; a takeover requires it to be in the past.
   */
  expiresAt: epochMs('expires_at').notNull(),
  createdAt: epochMs('created_at').notNull(),
  updatedAt: epochMs('updated_at').notNull(),
});

/**
 * The durable effect journal ([ADR-0080](../../../docs/decisions/0080-durable-effect-journal-and-the-tiered-effect-contract.md),
 * canonical contract in [effect-journal.md](../../../docs/reference/shared-core/effect-journal.md)).
 *
 * One row per effect OCCURRENCE. Its purpose is to make a resumed run or session refuse to re-fire an
 * external effect it cannot prove is safe to repeat — a duplicate ticket, deploy, payment or commit.
 *
 * **No foreign key to `runs`, deliberately.** An `ambiguous` / `needs_attention` row is precisely the record
 * an operator needs *after* the run is gone, and `run_leases`' `ON DELETE cascade` would take it with the
 * purge. The correlation is carried as an opaque `scope` string instead, which also lets a SESSION effect —
 * which has no run at all — live in the same table.
 */
export const runEffects = sqliteTable(
  'run_effects',
  {
    id: text('id').primaryKey(),
    /**
     * The correlation with the retry attempt DROPPED — `run:<runId>:<nodeId>` or `session:<sessionId>:<turn>`.
     *
     * The exclusion is the property the resume gate turns on: the node-retry attempt resets to 1 on both a
     * crash-resume and a budget approval, so a scope containing it would miss the very row the gate looks for.
     */
    scope: text('scope').notNull(),
    /** Which effect within the correlation — an ordinal over one model response's tool calls. */
    slot: integer('slot').notNull(),
    toolId: text('tool_id').notNull(),
    /** `1` | `2` | `3` — what the engine can honestly promise for this target. Everything ships as `3` today. */
    tier: integer('tier').notNull(),
    /** `prepared` | `dispatched` | `committed` | `ambiguous` | `needs_attention`. */
    state: text('state').notNull(),
    /**
     * A SHA-256 digest of a canonical JSON serialization of the effective args with every secret-tainted key
     * REMOVED before hashing — not hashed and hidden. A digest is a permanent equality oracle, and a
     * low-entropy secret is recoverable from one by dictionary attack on a `history.db` that may be
     * unencrypted at rest. A collision guard and audit fingerprint, never a replay key.
     */
    argsDigest: text('args_digest').notNull(),
    /** Tier 1 only: what was handed to the target, so a retry reuses it verbatim rather than minting a new one. */
    targetIdempotencyKey: text('target_idempotency_key'),
    /** RUN replay result only. SESSION scopes always write NULL and never replay (ADR-0098). */
    resultJson: text('result_json'),
    /** The audit occurrence: node attempt, provider attempt, tool-call id, owning fence. Never used for dedup. */
    attemptJson: text('attempt_json').notNull(),
    createdAt: epochMs('created_at').notNull(),
    updatedAt: epochMs('updated_at').notNull(),
  },
  (table) => [
    // THE dedup constraint. Two processes preparing the same effect collide here, so one loses and learns
    // another attempt exists — which is what makes `prepare` the concurrency boundary rather than a log line.
    uniqueIndex('idx_run_effects_identity').on(table.scope, table.slot, table.toolId),
    // The resume gate's read: every prior record for one correlation, in slot order.
    index('idx_run_effects_scope').on(table.scope),
  ],
);

// --- 17. run_pins (NO FK; the operator's pinned runs and workflows for the Home, ADR-0140 §5) ---

/** The two things a pin can name — the CHECK on `run_pins.kind` and the store's `PinKind` share this list. */
export const PIN_KINDS = ['run', 'workflow'] as const;
export type PinKind = (typeof PIN_KINDS)[number];

/**
 * A pinned run or workflow ([ADR-0140](../../../docs/decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md)
 * §5, migration `0022`). Pins are global to the home database like the runs they name, and a pin never changes
 * a run.
 *
 * **No foreign key, deliberately.** A `workflow` pin names a catalog slug that lives on disk, in a project, not a
 * `workflows` row; and a `run` pin must survive (and be displayed as gone) after its run is purged rather than
 * vanish with a cascade. `project_root` is `''` for a run pin (the run id is globally unique) and the project
 * directory for a workflow pin (the same slug in another project is a different pin). The primary key is the
 * identity, so pinning twice is a no-op, not a second row.
 */
export const runPins = sqliteTable(
  'run_pins',
  {
    kind: text('kind').$type<PinKind>().notNull(),
    projectRoot: text('project_root').notNull().default(''),
    ref: text('ref').notNull(),
    pinnedAt: epochMs('pinned_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.kind, t.projectRoot, t.ref] }),
    check('run_pins_kind_check', sql`${t.kind} in (${inList(PIN_KINDS)})`),
  ],
);

// --- Inferred row types (select + insert) for each table ---

export type LlmProviderRow = typeof llmProviders.$inferSelect;
export type NewLlmProviderRow = typeof llmProviders.$inferInsert;
export type ModelCatalogRow = typeof modelCatalog.$inferSelect;
export type NewModelCatalogRow = typeof modelCatalog.$inferInsert;
export type AgentRow = typeof agents.$inferSelect;
export type NewAgentRow = typeof agents.$inferInsert;
export type WorkflowRow = typeof workflows.$inferSelect;
export type NewWorkflowRow = typeof workflows.$inferInsert;
export type RunRow = typeof runs.$inferSelect;
export type NewRunRow = typeof runs.$inferInsert;
export type StepExecutionRow = typeof stepExecutions.$inferSelect;
export type NewStepExecutionRow = typeof stepExecutions.$inferInsert;
export type MessageRow = typeof messages.$inferSelect;
export type NewMessageRow = typeof messages.$inferInsert;
export type RunEventRow = typeof runEvents.$inferSelect;
export type NewRunEventRow = typeof runEvents.$inferInsert;
export type RunCostRow = typeof runCosts.$inferSelect;
export type NewRunCostRow = typeof runCosts.$inferInsert;
export type AgentSessionRow = typeof agentSessions.$inferSelect;
export type NewAgentSessionRow = typeof agentSessions.$inferInsert;
export type SessionMessageRow = typeof sessionMessages.$inferSelect;
export type NewSessionMessageRow = typeof sessionMessages.$inferInsert;
export type MediaObjectRow = typeof mediaObjects.$inferSelect;
export type NewMediaObjectRow = typeof mediaObjects.$inferInsert;
export type MediaReferenceRow = typeof mediaReferences.$inferSelect;
export type NewMediaReferenceRow = typeof mediaReferences.$inferInsert;
export type ModelMetadataRow = typeof modelMetadata.$inferSelect;
export type NewModelMetadataRow = typeof modelMetadata.$inferInsert;
export type CatalogMetaRow = typeof catalogMeta.$inferSelect;
export type NewCatalogMetaRow = typeof catalogMeta.$inferInsert;
export type RunLeaseRow = typeof runLeases.$inferSelect;
export type NewRunLeaseRow = typeof runLeases.$inferInsert;
export type RunEffectRow = typeof runEffects.$inferSelect;
export type NewRunEffectRow = typeof runEffects.$inferInsert;
export type RunPinRow = typeof runPins.$inferSelect;
export type NewRunPinRow = typeof runPins.$inferInsert;

/** ADR-0282. No grants, account names or conversation text in the operation index. */
export const sessionArtifactSets = sqliteTable(
  'session_artifact_sets',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSessions.id, { onDelete: 'cascade' }),
    operation: text('operation').notNull().primaryKey(),
    reader: integer('reader').notNull(),
    scope: text('scope').notNull(),
    positions: integer('positions').notNull(),
    admittedAt: epochMs('admitted_at').notNull(),
    expiresAt: epochMs('expires_at').notNull(),
    digest: text('digest').notNull(),
  },
  (t) => [
    uniqueIndex('idx_artifacts_owner').on(t.sessionId, t.operation),
    index('idx_artifacts_expiry').on(t.expiresAt, t.operation),
    check(
      'session_artifact_set_bounds',
      sql`length(${t.operation}) between 1 and 96 and
    length(${t.scope}) = 64 and length(${t.digest}) = 64 and
    typeof(${t.reader}) = 'integer' and ${t.reader} >= 1 and
    typeof(${t.positions}) = 'integer' and ${t.positions} between 1 and 200 and
    typeof(${t.admittedAt}) = 'integer' and typeof(${t.expiresAt}) = 'integer' and
    ${t.admittedAt} >= 0 and ${t.admittedAt} < ${t.expiresAt} and
    ${t.expiresAt} - ${t.admittedAt} <= 86400000`,
    ),
  ],
);

/** An empty slot is materialized at admission. Missing rows therefore mean loss. */
export const sessionArtifacts = sqliteTable(
  'session_artifacts',
  {
    sessionId: text('session_id').notNull(),
    operation: text('operation').notNull(),
    position: integer('position').notNull(),
    revision: integer('revision').notNull(),
    childRunId: text('child_run_id'),
    state: text('state', { enum: ['unstarted', 'pending', 'captured', 'withdrawn'] }).notNull(),
    payload: text('payload'),
    digest: text('digest').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.operation, t.position] }),
    foreignKey({
      columns: [t.sessionId, t.operation],
      foreignColumns: [sessionArtifactSets.sessionId, sessionArtifactSets.operation],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.sessionId, t.childRunId],
      foreignColumns: [sessionChildren.sessionId, sessionChildren.childRunId],
    }).onDelete('cascade'),
    index('idx_artifacts_child').on(t.sessionId, t.childRunId),
    check(
      'session_artifact_bounds',
      sql`
    typeof(${t.position}) = 'integer' and ${t.position} between 1 and 200 and
    typeof(${t.revision}) = 'integer' and ${t.revision} between 0 and 201 and
    length(${t.digest}) = 64 and
    ((${t.state} = 'unstarted' and ${t.revision} = 0 and ${t.childRunId} is null and ${t.payload} is null)
      or (${t.state} = 'pending' and ${t.revision} > 0 and ${t.childRunId} is not null and ${t.payload} is null)
      or (${t.state} = 'captured' and ${t.revision} > 0 and ${t.childRunId} is not null and typeof(${t.payload}) = 'text' and length(cast(${t.payload} as blob)) between 1 and 262144)
      or (${t.state} = 'withdrawn' and ${t.payload} is null and ${t.childRunId} is null))`,
    ),
  ],
);

/** One fresh, explicitly linked assignment after an interrupted inspection.
 * Keep only accounting identities after the private result expires. */
export const sessionChildContinuations = sqliteTable(
  'session_child_continuations',
  {
    sessionId: text('session_id').notNull(),
    previousChildRunId: text('previous_child_run_id').primaryKey().notNull(),
    nextChildRunId: text('next_child_run_id').notNull(),
  },
  (t) => [
    uniqueIndex('idx_child_continuation_next').on(t.nextChildRunId),
    foreignKey({
      columns: [t.sessionId, t.previousChildRunId],
      foreignColumns: [sessionChildren.sessionId, sessionChildren.childRunId],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.sessionId, t.nextChildRunId],
      foreignColumns: [sessionChildren.sessionId, sessionChildren.childRunId],
    }).onDelete('cascade'),
    check(
      'session_child_continuation_distinct',
      sql`${t.previousChildRunId} <> ${t.nextChildRunId}`,
    ),
  ],
);

/** ADR-0290. Reader 2 uses the original private artifact lifetime.
 * The candidate index contains no receipt or display text. */
export const sessionReviewOwners = sqliteTable(
  'session_review_owners',
  {
    operation: text('operation').primaryKey().notNull(),
    sessionId: text('session_id').notNull(),
    project: text('project').notNull(),
    recipient: text('recipient').notNull(),
    digest: text('digest').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.sessionId, t.operation],
      foreignColumns: [sessionArtifactSets.sessionId, sessionArtifactSets.operation],
    }).onDelete('cascade'),
    index('idx_review_candidates').on(t.sessionId, t.project, t.recipient, t.operation),
    check(
      'review_owner_hashes',
      sql`length(${t.project})=64 and length(${t.recipient})=64 and length(${t.digest})=64`,
    ),
  ],
);

/** A replacement leaves the earlier capture intact until promotion.
 * Removing the requirement and its capture is a single transaction. */
export const sessionReviewPositions = sqliteTable(
  'session_review_positions',
  {
    sessionId: text('session_id').notNull(),
    operation: text('operation').notNull(),
    position: integer('position').notNull(),
    requirement: text('requirement'),
    allowance: integer('allowance').notNull(),
    pending: text('pending'),
    digest: text('digest').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.operation, t.position] }),
    foreignKey({
      columns: [t.sessionId, t.operation],
      foreignColumns: [sessionArtifactSets.sessionId, sessionArtifactSets.operation],
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.sessionId, t.pending],
      foreignColumns: [sessionChildren.sessionId, sessionChildren.childRunId],
    }).onDelete('cascade'),
    index('idx_review_pending').on(t.sessionId, t.pending),
    check(
      'review_position_bounds',
      sql`typeof(${t.position})='integer' and ${t.position} between 1 and 200 and
 length(${t.digest})=64 and typeof(${t.allowance})='integer' and ${t.allowance} between 1 and 262144 and
 ((${t.requirement} is null and ${t.pending} is null) or (typeof(${t.requirement})='text' and length(cast(${t.requirement} as blob)) between 1 and 262144))`,
    ),
  ],
);

/** Opaque attribution belongs to the session usage lifetime, including
 * when the observation and its private operation have been removed. */
export const sessionReviewLinks = sqliteTable(
  'session_review_links',
  {
    sessionId: text('session_id').notNull(),
    childRunId: text('child_run_id').primaryKey().notNull(),
    operation: text('operation').notNull(),
    position: integer('position').notNull(),
    revision: integer('revision').notNull(),
    assignment: integer('assignment').notNull(),
    attempt: integer('attempt').notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.sessionId, t.childRunId],
      foreignColumns: [sessionChildren.sessionId, sessionChildren.childRunId],
    }).onDelete('cascade'),
    uniqueIndex('idx_review_attempt').on(t.sessionId, t.operation, t.attempt),
    uniqueIndex('idx_review_version').on(t.sessionId, t.operation, t.position, t.revision),
    check(
      'review_link_bounds',
      sql`length(${t.operation})=36 and typeof(${t.position})='integer' and ${t.position} between 1 and 200 and
 typeof(${t.revision})='integer' and ${t.revision} between 1 and 201 and typeof(${t.assignment})='integer' and ${t.assignment} between 1 and 32 and
 typeof(${t.attempt})='integer' and ${t.attempt} between 1 and 201`,
    ),
  ],
);
