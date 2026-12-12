import { createHash, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { canonicalJson, isPrivateOrLocalHost } from '@relavium/shared';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  ProviderDigestSchema,
  ProviderRouteApprovalAuthoritySchema,
  ProviderRouteApprovalInputSchema,
  providerRouteCoordinates,
  normalizeProviderIntranetAddress,
  providerRouteIdentity,
  type ProviderDefinitionV1,
  type ProviderRouteApprovalAuthority,
} from '@relavium/shared/provider-definition';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { ProviderDraftStorageError, verifyRegistryUuid } from './provider-registry-error.js';
import { custodySchemaReady, verifyKeyId, safeKeyRevision } from './provider-key-evidence.js';

export { ProviderDraftStorageError } from './provider-registry-error.js';
import { withBusyRetry, withBusyRetryAsync, type AsyncBusyRetryOptions } from './retry.js';
import {
  llmProviders,
  operatorProviderIdentities,
  operatorProviderLifecycle,
  providerDefinitionDrafts,
  providerDraftOrigins,
  providerRouteApprovals,
  providerRouteBindings,
  signedCatalogProviderIds,
} from './schema.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';
import { epochMsToIso } from './time.js';

export interface ProviderDraft {
  readonly definition: ProviderDefinitionV1;
  readonly definitionSha256: string;
  readonly revision: number;
  readonly createdAt: string;
  readonly catalogManaged: boolean;
  readonly origin?: 'catalog' | 'operator' | 'legacy';
}

export interface ProviderDraftVersion {
  readonly revision: number;
  readonly definitionSha256: string;
}

export type StageProviderDraftResult =
  | { readonly kind: 'created' | 'unchanged'; readonly draft: ProviderDraft }
  | {
      readonly kind: 'updated';
      readonly draft: ProviderDraft;
      readonly removedRoutes: readonly string[];
    }
  | {
      readonly kind:
        | 'reserved_id'
        | 'legacy_provider'
        | 'draft_not_found'
        | 'conflict'
        | 'invalid_definition'
        | 'registry_changed';
    };

export interface ProviderRouteApproval {
  readonly revision: number;
  readonly draftRevision: number;
  readonly definitionSha256: string;
  readonly routeKey: string;
  readonly authority: ProviderRouteApprovalAuthority;
  readonly approvedAt: string;
}

export type ApproveProviderRouteResult =
  | { readonly kind: 'approved' | 'unchanged'; readonly approval: ProviderRouteApproval }
  | { readonly kind: 'stale' }
  | { readonly kind: 'invalid_approval' }
  | { readonly kind: 'policy_expired' }
  | { readonly kind: 'registry_upgrade_required' };

type PolicyAuthority = Extract<ProviderRouteApprovalAuthority, { kind: 'policy' }>;
interface ApproveRouteGuards {
  readonly assertAdmitting?: () => void;
  readonly assertRouteCurrent?: (tx: TxDb) => void;
  readonly verifyRegistry?: () => boolean;
  readonly verifyPolicy?: (authority: PolicyAuthority) => boolean;
  readonly sleep?: AsyncBusyRetryOptions['sleep'];
}

type ReconnectLifecycle = ProviderLifecycle & { readonly state: 'removed' | 'disabled' };
type DraftReplacementGuards = Pick<ApproveRouteGuards, 'assertAdmitting' | 'sleep'> & {
  readonly verifyRegistry: () => boolean;
  readonly reconnect?: ReconnectLifecycle;
  readonly catalogManaged?: true;
};

// Canonical JSON can expand whitespace escapes from the bounded TOML or YAML.
const MAX_DRAFT_JSON_BYTES = 1024 * 1024;
const draftColumns = {
  ...getTableColumns(providerDefinitionDrafts),
  // Drizzle's boolean decoder would silently turn an invalid legacy flag into false.
  catalogManaged: sql`${providerDefinitionDrafts.catalogManaged}`.mapWith((value: unknown) => {
    if (value !== 0 && value !== 1) throw new ProviderDraftStorageError();
    return value === 1;
  }),
  definitionJson: sql<string | null>`
    CASE WHEN length(CAST(${providerDefinitionDrafts.definitionJson} AS BLOB)) <= ${MAX_DRAFT_JSON_BYTES}
    THEN ${providerDefinitionDrafts.definitionJson} ELSE NULL END
  `,
};
const approvalColumns = {
  ...getTableColumns(providerRouteApprovals),
  authorityJson: sql<string | null>`
    CASE WHEN length(CAST(${providerRouteApprovals.authorityJson} AS BLOB)) <= 4096
    THEN ${providerRouteApprovals.authorityJson} ELSE NULL END
  `,
};

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type DraftRow = Omit<typeof providerDefinitionDrafts.$inferSelect, 'definitionJson'> & {
  readonly definitionJson: string | null;
  readonly origin?: string | null;
};

function readDraft(row: DraftRow): ProviderDraft {
  if (row.definitionJson === null) throw new ProviderDraftStorageError();
  let data: unknown;
  try {
    data = JSON.parse(row.definitionJson);
  } catch {
    throw new ProviderDraftStorageError();
  }
  const definition = ProviderDefinitionV1Schema.safeParse(data);
  if (
    !definition.success ||
    definition.data.id !== row.providerId ||
    !CustomProviderIdentitySchema.safeParse(row.providerId).success ||
    definition.data.schema_version !== row.schemaVersion ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !Number.isSafeInteger(row.createdAt) ||
    row.createdAt < 0 ||
    row.createdAt > 8_640_000_000_000_000 ||
    canonicalJson(definition.data) !== row.definitionJson ||
    sha256(row.definitionJson) !== row.definitionSha256
  ) {
    throw new ProviderDraftStorageError();
  }
  return {
    definition: definition.data,
    definitionSha256: row.definitionSha256,
    revision: row.revision,
    createdAt: epochMsToIso(row.createdAt),
    // An older catalog installer can set the legacy bit when a name collides.
    // An exact, revision-bound origin always wins over that bit.
    catalogManaged: row.origin === 'catalog' || (row.origin !== 'operator' && row.catalogManaged),
    origin: row.origin === 'operator' || row.origin === 'catalog' ? row.origin : 'legacy',
  };
}

function currentApproval(db: Db | TxDb, provider: string, route: string) {
  return db
    .select(approvalColumns)
    .from(providerRouteApprovals)
    .where(
      and(
        eq(providerRouteApprovals.providerId, provider),
        eq(providerRouteApprovals.routeId, route),
      ),
    )
    .orderBy(desc(providerRouteApprovals.revision))
    .limit(1)
    .get();
}

type ApprovalRow = Omit<typeof providerRouteApprovals.$inferSelect, 'authorityJson'> & {
  readonly authorityJson: string | null;
};

function readApproval(row: ApprovalRow, draft?: ProviderDraft): ProviderRouteApproval {
  if (row.authorityJson === null) throw new ProviderDraftStorageError();
  let data: unknown;
  try {
    data = JSON.parse(row.authorityJson);
  } catch {
    throw new ProviderDraftStorageError();
  }
  const authority = ProviderRouteApprovalAuthoritySchema.safeParse(data);
  if (
    !authority.success ||
    canonicalJson(authority.data) !== row.authorityJson ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1 ||
    !Number.isSafeInteger(row.draftRevision) ||
    row.draftRevision < 1 ||
    !/^[a-f0-9]{64}$/u.test(row.definitionSha256) ||
    !/^[a-f0-9]{64}$/u.test(row.routeKey) ||
    !Number.isSafeInteger(row.approvedAt) ||
    row.approvedAt < 0 ||
    row.approvedAt > 8_640_000_000_000_000 ||
    (authority.data.kind === 'policy' && authority.data.expiresAt <= row.approvedAt)
  )
    throw new ProviderDraftStorageError();
  if (
    draft !== undefined &&
    (row.draftRevision > draft.revision ||
      (row.draftRevision === draft.revision &&
        (row.definitionSha256 !== draft.definitionSha256 ||
          !matchesRoute(draft, row.routeId, row.routeKey, authority.data))))
  )
    throw new ProviderDraftStorageError();
  return {
    revision: row.revision,
    draftRevision: row.draftRevision,
    definitionSha256: row.definitionSha256,
    routeKey: row.routeKey,
    authority: authority.data,
    approvedAt: epochMsToIso(row.approvedAt),
  };
}

function matchesRoute(
  draft: ProviderDraft,
  routeId: string,
  routeKey: string,
  authority: ProviderRouteApprovalAuthority,
): boolean {
  const route = providerRouteCoordinates(draft.definition, routeId);
  if (route === undefined) return false;
  const addresses = authority.kind === 'policy' ? authority.intranetAddresses : undefined;
  if (addresses !== undefined) {
    if (route.loopback || route.scheme !== 'https') return false;
    if (isIP(route.host) !== 0) {
      const literal = normalizeProviderIntranetAddress(route.host);
      if (
        literal === undefined ||
        !addresses.some((address) => normalizeProviderIntranetAddress(address) === literal)
      )
        return false;
    }
  } else if (!route.loopback && isPrivateOrLocalHost(route.host)) return false;
  return (
    (route.authMode === 'none') === (authority.credentialSource === 'none') &&
    sha256(JSON.stringify(providerRouteIdentity(route))) === routeKey
  );
}

function tableExists(db: Db | TxDb, table: string): boolean {
  return (
    db.get(sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ${table}`) !==
    undefined
  );
}

function requireTableColumns(db: Db | TxDb, table: string, required: readonly string[]): void {
  const names = db.all<{ name: string }>(sql`SELECT name FROM pragma_table_info(${table})`);
  const available = new Set(names.map(({ name }) => name));
  if (required.some((name) => !available.has(name))) throw new ProviderDraftStorageError();
}

// Strictly increasing Drizzle journal timestamps for the registry migrations.
const DRAFT_MIGRATION = 1796589842809;
const ROUTE_APPROVAL_MIGRATION = 1796592989549;
const OPERATOR_IDENTITY_MIGRATION = 1796606916883;
const PROVIDER_LIFECYCLE_MIGRATION = 1796629773769;
const CATALOG_ORIGIN_MIGRATION = 1796662884437;

export type ProviderLifecycleState = 'enabled' | 'disabled' | 'removed';
export interface ProviderLifecycle {
  readonly state: ProviderLifecycleState;
  readonly revision: number;
}

const INITIAL_LIFECYCLE: ProviderLifecycle = Object.freeze({ state: 'enabled', revision: 0 });

function hasProviderLifecycleTable(db: Db | TxDb): boolean {
  if (!recordedMigration(db, PROVIDER_LIFECYCLE_MIGRATION)) return false;
  requireTableColumns(db, 'operator_provider_lifecycle', [
    'provider_id',
    'state',
    'revision',
    'changed_at',
  ]);
  return true;
}

function readLifecycle(row: typeof operatorProviderLifecycle.$inferSelect): ProviderLifecycle {
  if (
    (row.state !== 'enabled' && row.state !== 'disabled' && row.state !== 'removed') ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 1
  )
    throw new ProviderDraftStorageError();
  return { state: row.state, revision: row.revision };
}

function providerLifecycle(db: Db | TxDb, provider: string): ProviderLifecycle {
  if (!hasProviderLifecycleTable(db)) return INITIAL_LIFECYCLE;
  const row = db
    .select()
    .from(operatorProviderLifecycle)
    .where(eq(operatorProviderLifecycle.providerId, provider))
    .get();
  return row === undefined ? INITIAL_LIFECYCLE : readLifecycle(row);
}

function hasOperatorIdentityTable(db: Db | TxDb): boolean {
  if (!recordedMigration(db, OPERATOR_IDENTITY_MIGRATION)) return false;
  requireTableColumns(db, 'operator_provider_identities', ['id', 'provider_slug', 'created_at']);
  const key = db.get(sql`
    SELECT 1 FROM pragma_table_info('operator_provider_identities')
    WHERE name = 'id' AND pk = 1
      AND (SELECT count(*) FROM pragma_table_info('operator_provider_identities') WHERE pk > 0) = 1
  `);
  const slug = db.get(sql`
    SELECT 1 FROM pragma_index_list('operator_provider_identities')
    WHERE "unique" = 1 AND partial = 0
      AND name = 'idx_operator_provider_identities_slug'
      AND (SELECT count(*) FROM pragma_index_info('idx_operator_provider_identities_slug')) = 1
      AND EXISTS (
        SELECT 1 FROM pragma_index_info('idx_operator_provider_identities_slug')
        WHERE name = 'provider_slug'
      )
  `);
  if (key === undefined || slug === undefined) throw new ProviderDraftStorageError();
  return true;
}

function readOperatorIdentity(db: Db | TxDb, provider: string): string | undefined {
  const entry = db
    .select({ id: operatorProviderIdentities.id })
    .from(operatorProviderIdentities)
    .where(eq(operatorProviderIdentities.providerSlug, provider))
    .get();
  return entry === undefined ? undefined : verifyRegistryUuid(entry.id);
}

function ensureOperatorIdentity(tx: TxDb, provider: string, createdAt: number): void {
  if (readOperatorIdentity(tx, provider) !== undefined) return;
  tx.insert(operatorProviderIdentities)
    .values({ id: randomUUID(), providerSlug: provider, createdAt })
    .run();
}

function recordedMigration(db: Db | TxDb, introducedAt: number): boolean {
  requireTableColumns(db, '__drizzle_migrations', ['created_at']);
  return (
    db.get(sql`SELECT 1 FROM __drizzle_migrations WHERE created_at >= ${introducedAt} LIMIT 1`) !==
    undefined
  );
}

function hasApprovalTable(db: Db | TxDb): boolean {
  if (tableExists(db, 'provider_route_approvals')) {
    requireTableColumns(
      db,
      'provider_route_approvals',
      Object.values(getTableColumns(providerRouteApprovals)).map(({ name }) => name),
    );
    return true;
  }
  // A staged draft needs an initialized journal. Another import cannot
  // repair a table whose migration was already marked as applied.
  if (!tableExists(db, '__drizzle_migrations') || recordedMigration(db, ROUTE_APPROVAL_MIGRATION))
    throw new ProviderDraftStorageError();
  return false;
}

const CATALOG_SCOPE_MIGRATION = 1796670024500;

function hasSignedProviderScope(db: Db | TxDb): boolean {
  const table = 'signed_catalog_provider_ids';
  if (tableExists(db, table)) {
    requireTableColumns(db, table, [signedCatalogProviderIds.providerId.name]);
    return true;
  }
  if (tableExists(db, '__drizzle_migrations') && recordedMigration(db, CATALOG_SCOPE_MIGRATION))
    throw new ProviderDraftStorageError();
  return false;
}

function draftTableState(db: Db | TxDb): 'missing' | 'operator-only' | 'current' {
  if (!tableExists(db, 'provider_definition_drafts')) {
    if (tableExists(db, '__drizzle_migrations') && recordedMigration(db, DRAFT_MIGRATION))
      throw new ProviderDraftStorageError();
    return 'missing';
  }
  const names = new Set(
    db
      .all<{ name: string }>(sql`SELECT name FROM pragma_table_info('provider_definition_drafts')`)
      .map(({ name }) => name),
  );
  const originColumn = providerDefinitionDrafts.catalogManaged.name;
  const required = Object.values(getTableColumns(providerDefinitionDrafts))
    .map(({ name }) => name)
    .filter((name) => name !== originColumn);
  if (required.some((name) => !names.has(name))) throw new ProviderDraftStorageError();
  if (names.has(originColumn)) return 'current';
  if (tableExists(db, '__drizzle_migrations') && recordedMigration(db, CATALOG_ORIGIN_MIGRATION))
    throw new ProviderDraftStorageError();
  return 'operator-only';
}

function selectedDraftColumns(db: Db | TxDb, state: 'operator-only' | 'current') {
  const columns =
    state === 'current'
      ? draftColumns
      : { ...draftColumns, catalogManaged: sql<boolean>`0`.mapWith(() => false) };
  if (!tableExists(db, 'provider_draft_origins')) return columns;
  return {
    ...columns,
    origin: sql<string | null>`(SELECT origin FROM provider_draft_origins AS history
    WHERE history.provider_id = provider_definition_drafts.provider_id
      AND history.draft_revision = provider_definition_drafts.revision
      AND history.definition_sha256 = provider_definition_drafts.definition_sha256)`,
  };
}

function currentDraftRow(
  db: Db | TxDb,
  provider: string,
  state = draftTableState(db),
): DraftRow | undefined {
  if (state === 'missing') return undefined;
  return db
    .select(selectedDraftColumns(db, state))
    .from(providerDefinitionDrafts)
    .where(eq(providerDefinitionDrafts.providerId, provider))
    .get();
}

function currentDraft(db: Db | TxDb, provider: string): ProviderDraft | undefined {
  const row = currentDraftRow(db, provider);
  return row === undefined ? undefined : readDraft(row);
}

export interface ProviderDraftInspection {
  readonly draft: ProviderDraft;
  readonly providerUuid?: string;
  readonly catalogConflict?: true;
  readonly lifecycle: ProviderLifecycle;
  readonly approval: ProviderRouteApproval | undefined;
}

export function hasCatalogProviderScope(db: Db | TxDb, provider: string): boolean {
  return (
    hasSignedProviderScope(db) &&
    db
      .select({ id: signedCatalogProviderIds.providerId })
      .from(signedCatalogProviderIds)
      .where(eq(signedCatalogProviderIds.providerId, provider))
      .get() !== undefined
  );
}

/** Use the caller's snapshot when another authority operation must also check the approval. */
export function inspectProviderDraftSnapshot(
  db: Db | TxDb,
  provider: string,
  route?: string,
): ProviderDraftInspection | undefined {
  const draft = currentDraft(db, provider);
  if (draft === undefined) return undefined;
  const row =
    route !== undefined && hasApprovalTable(db) ? currentApproval(db, provider, route) : undefined;
  const providerUuid = hasOperatorIdentityTable(db)
    ? readOperatorIdentity(db, provider)
    : undefined;
  return {
    draft,
    ...(draft.origin !== 'catalog' &&
    draft.origin !== 'operator' &&
    (draft.catalogManaged || hasCatalogProviderScope(db, provider))
      ? { catalogConflict: true as const }
      : {}),
    lifecycle: providerLifecycle(db, provider),
    ...(providerUuid === undefined ? {} : { providerUuid }),
    approval: row === undefined ? undefined : readApproval(row, draft),
  };
}

function saveRouteApproval(
  tx: TxDb,
  input: ReturnType<typeof ProviderRouteApprovalInputSchema.parse>,
  now: () => number,
  verifyPolicy?: (authority: PolicyAuthority) => boolean,
): ApproveProviderRouteResult {
  if (input.authority.kind === 'policy' && input.authority.expiresAt <= now())
    return { kind: 'policy_expired' };
  if (!hasApprovalTable(tx) || !hasOperatorIdentityTable(tx))
    return { kind: 'registry_upgrade_required' };
  const draft = currentDraft(tx, input.provider);
  if (
    draft === undefined ||
    providerLifecycle(tx, input.provider).state === 'removed' ||
    draft.definitionSha256 !== input.definitionSha256 ||
    draft.revision !== input.draftRevision
  )
    return { kind: 'stale' };
  // Existing records remain inspectable for repair. New plaintext routes must be keyless.
  if (
    (providerRouteCoordinates(draft.definition, input.route)?.scheme === 'http' &&
      input.authority.credentialSource !== 'none') ||
    !matchesRoute(draft, input.route, input.routeKey, input.authority)
  )
    return { kind: 'invalid_approval' };

  const current = currentApproval(tx, input.provider, input.route);
  if ((current?.revision ?? null) !== input.expectedApprovalRevision) return { kind: 'stale' };
  const policyValid = input.authority.kind !== 'policy' || verifyPolicy?.(input.authority) === true;
  const approvedAt = now();
  if (input.authority.kind === 'policy' && input.authority.expiresAt <= approvedAt)
    return { kind: 'policy_expired' };
  if (!policyValid) return { kind: 'stale' };
  ensureOperatorIdentity(tx, input.provider, approvedAt);
  const authorityJson = canonicalJson(input.authority);
  if (current !== undefined) {
    const previous = readApproval(current, draft);
    if (
      current.draftRevision === draft.revision &&
      current.definitionSha256 === draft.definitionSha256 &&
      current.routeKey === input.routeKey &&
      current.authorityJson === authorityJson
    )
      return { kind: 'unchanged', approval: previous };
  }
  const next = {
    providerId: input.provider,
    routeId: input.route,
    revision: (current?.revision ?? 0) + 1,
    draftRevision: draft.revision,
    definitionSha256: draft.definitionSha256,
    routeKey: input.routeKey,
    authorityJson,
    approvedAt,
  };
  const approval = readApproval(next);
  tx.insert(providerRouteApprovals).values(next).run();
  return { kind: 'approved', approval };
}

/** Validation is done once and then the complete proposal is reused across lock attempts. */
function prepareDraftWrite(
  db: Db,
  input: unknown,
  createdAt: number,
  options?: Partial<DraftReplacementGuards> & { readonly expected?: ProviderDraftVersion },
): () => StageProviderDraftResult {
  const { expected, verifyRegistry, reconnect, catalogManaged = false } = options ?? {};
  if (
    expected !== undefined &&
    (!Number.isSafeInteger(expected.revision) ||
      expected.revision < 1 ||
      !ProviderDigestSchema.safeParse(expected.definitionSha256).success)
  )
    return () => ({ kind: 'invalid_definition' });
  const definition = ProviderDefinitionV1Schema.safeParse(input);
  if (!definition.success) return () => ({ kind: 'invalid_definition' });
  const providerId = definition.data.id;
  if (!CustomProviderIdentitySchema.safeParse(providerId).success)
    return () => ({ kind: 'reserved_id' });
  const definitionJson = canonicalJson(definition.data);
  if (Buffer.byteLength(definitionJson, 'utf8') > MAX_DRAFT_JSON_BYTES)
    return () => ({ kind: 'invalid_definition' });
  const definitionSha256 = sha256(definitionJson);
  return () =>
    db.transaction(
      (tx): StageProviderDraftResult => {
        if (verifyRegistry?.() === false) return { kind: 'registry_changed' };
        const table = draftTableState(tx);
        const rememberOrigin = (draft: ProviderDraft): ProviderDraft => {
          if (!tableExists(tx, 'provider_draft_origins')) return draft;
          const origin = catalogManaged ? ('catalog' as const) : ('operator' as const);
          const facts = {
            providerId,
            draftRevision: draft.revision,
            definitionSha256: draft.definitionSha256,
            origin,
          };
          tx.insert(providerDraftOrigins)
            .values(facts)
            .onConflictDoUpdate({ target: providerDraftOrigins.providerId, set: facts })
            .run();
          return { ...draft, origin };
        };
        if (catalogManaged && table !== 'current') throw new ProviderDraftStorageError();
        const existing = currentDraftRow(tx, providerId, table);
        if (!catalogManaged && hasCatalogProviderScope(tx, providerId)) {
          // A later public name reservation cannot transfer or expand a private registration.
          const prior = existing === undefined ? undefined : readDraft(existing);
          if (prior?.origin !== 'operator') return { kind: 'conflict' };
          for (const id of ['default', ...(definition.data.routes ?? []).map((item) => item.id)]) {
            const before = providerRouteCoordinates(prior.definition, id);
            const after = providerRouteCoordinates(definition.data, id);
            if (
              before === undefined ||
              after === undefined ||
              canonicalJson(providerRouteIdentity(before)) !==
                canonicalJson(providerRouteIdentity(after))
            )
              return { kind: 'conflict' };
          }
        }
        if (existing === undefined && expected !== undefined) return { kind: 'draft_not_found' };
        requireTableColumns(tx, 'llm_providers', ['id', 'name']);
        const legacy = tx
          .select({ id: llmProviders.id })
          .from(llmProviders)
          .where(eq(llmProviders.name, providerId))
          .get();
        if (legacy !== undefined) return { kind: 'legacy_provider' };
        if (existing !== undefined) {
          const draft = readDraft(existing);
          // Before 0052 a signed name match alone could set the management bit.
          // Re-review through an explicit revision change, even for identical bytes.
          const reviewLegacy = catalogManaged && draft.origin === 'legacy';
          if (draft.catalogManaged !== catalogManaged || (reviewLegacy && expected === undefined))
            return { kind: 'conflict' };
          const lifecycle = providerLifecycle(tx, providerId);
          if (
            reconnect === undefined
              ? lifecycle.state === 'removed'
              : lifecycle.state !== reconnect.state || lifecycle.revision !== reconnect.revision
          )
            return { kind: 'conflict' };
          if (
            expected !== undefined &&
            (expected.revision !== draft.revision ||
              expected.definitionSha256 !== draft.definitionSha256)
          )
            return { kind: 'conflict' };
          if (
            !reviewLegacy &&
            reconnect === undefined &&
            existing.definitionJson === definitionJson
          ) {
            return { kind: 'unchanged', draft };
          }
          if (expected === undefined) return { kind: 'conflict' };
          const revision = draft.revision + 1;
          const settings = { revision, definitionJson, definitionSha256, catalogManaged };
          const updated = readDraft({ ...existing, ...settings });
          tx.update(providerDefinitionDrafts)
            .set(table === 'current' ? settings : { revision, definitionJson, definitionSha256 })
            .where(eq(providerDefinitionDrafts.providerId, providerId))
            .run();
          if (reconnect !== undefined) {
            // The new revision invalidates old route approvals and their credential bindings.
            const revision = lifecycle.revision + 1;
            if (!Number.isSafeInteger(revision)) throw new ProviderDraftStorageError();
            tx.update(operatorProviderLifecycle)
              .set({ state: 'enabled', revision, changedAt: createdAt })
              .where(eq(operatorProviderLifecycle.providerId, providerId))
              .run();
          }
          const configured = new Set(updated.definition.routes?.map(({ id }) => id));
          const removedRoutes = (draft.definition.routes ?? [])
            .map(({ id }) => id)
            .filter((id) => !configured.has(id))
            .sort();
          return { kind: 'updated', draft: rememberOrigin(updated), removedRoutes };
        }
        const row = {
          providerId,
          schemaVersion: definition.data.schema_version,
          revision: 1,
          definitionJson,
          definitionSha256,
          createdAt,
          catalogManaged,
        };
        const draft = readDraft(row);
        if (table === 'operator-only') {
          tx.run(sql`
            INSERT INTO provider_definition_drafts
              (provider_id, schema_version, revision, definition_json, definition_sha256, created_at)
            VALUES (${providerId}, ${row.schemaVersion}, 1, ${definitionJson}, ${definitionSha256}, ${createdAt})
          `);
        } else {
          tx.insert(providerDefinitionDrafts).values(row).run();
        }
        return { kind: 'created', draft: rememberOrigin(draft) };
      },
      { behavior: 'immediate' },
    );
}

/** Read authority and a private keychain reference in the caller's existing SQLite snapshot. */
export function inspectProviderConnectionSnapshot(
  tx: Db | TxDb,
  provider: string,
  route?: string,
  registryScope?: string,
):
  | (ProviderDraftInspection & {
      readonly keyBinding?: { readonly id: string; readonly revision: number };
    })
  | undefined {
  const snapshot = inspectProviderDraftSnapshot(tx, provider, route);
  if (snapshot === undefined) return undefined;
  const approval = snapshot.approval;
  if (
    route === undefined ||
    approval?.authority.credentialSource !== 'keychain' ||
    registryScope === undefined ||
    !custodySchemaReady(tx)
  )
    return snapshot;
  const row = tx
    .select({
      revision: providerRouteBindings.revision,
      keyId: providerRouteBindings.keyId,
    })
    .from(providerRouteBindings)
    .where(
      and(
        eq(providerRouteBindings.providerId, provider),
        eq(providerRouteBindings.routeId, route),
        eq(providerRouteBindings.approvalRevision, approval.revision),
        eq(providerRouteBindings.source, 'keychain'),
        eq(providerRouteBindings.registryScope, registryScope),
        isNull(providerRouteBindings.retiredAt),
      ),
    )
    .get();
  if (row === undefined) return snapshot;
  return {
    ...snapshot,
    keyBinding: { id: verifyKeyId(row.keyId), revision: safeKeyRevision(row.revision) },
  };
}

/** Store portable proposals separately from the existing executable provider registry. */
export function createProviderDraftStore(db: Db, now: () => number = Date.now) {
  const owned = <Value>(operation: () => Value): Value =>
    hasOwnedClient(db) ? withOwnedSqlite(operation) : operation();

  return {
    /** A connection-local invalidation token, never durable identity. data_version
     * observes other connections, total_changes covers writes on this handle. */
    projectionRevision(): string {
      const revision = owned(() =>
        db.get<{ version: number; local: number }>(
          sql`select data_version as version, total_changes() as local from pragma_data_version`,
        ),
      );
      if (revision === undefined) throw new ProviderDraftStorageError();
      return revision.version + '/' + revision.local;
    },

    /** Collect only active key revisions for the display projection. No handle leaves the store. */
    projectionBindings(registryScope: string) {
      return owned(() =>
        db.transaction((tx) => {
          if (!custodySchemaReady(tx)) return [];
          return tx
            .select()
            .from(providerRouteBindings)
            .where(
              and(
                eq(providerRouteBindings.source, 'keychain'),
                eq(providerRouteBindings.registryScope, registryScope),
                isNull(providerRouteBindings.retiredAt),
              ),
            )
            .all()
            .map(({ providerId, routeId, approvalRevision, revision, keyId }) => {
              verifyKeyId(keyId);
              return { providerId, routeId, approvalRevision, revision: safeKeyRevision(revision) };
            });
        }),
      );
    },

    /** Detect reviewed provider registrations without decoding their model definitions. */
    hasReviewedProviders(): boolean {
      return owned(
        () =>
          hasOperatorIdentityTable(db) &&
          db
            .select({ id: operatorProviderIdentities.id })
            .from(operatorProviderIdentities)
            .get() !== undefined,
      );
    },

    /** One local snapshot for the connection and model browsers. Approvals are evidence, not a live key check. */
    list(scope: 'all' | 'approved' = 'all') {
      return owned(() =>
        db.transaction((tx) => {
          const table = draftTableState(tx);
          if (table === 'missing') return [];
          const hasApprovals = hasApprovalTable(tx);
          if (scope === 'approved' && !hasApprovals) return [];
          const drafts = tx
            .select(selectedDraftColumns(tx, table))
            .from(providerDefinitionDrafts)
            .where(
              scope === 'all'
                ? undefined
                : inArray(
                    providerDefinitionDrafts.providerId,
                    tx
                      .selectDistinct({ provider: providerRouteApprovals.providerId })
                      .from(providerRouteApprovals),
                  ),
            )
            .orderBy(asc(providerDefinitionDrafts.providerId))
            .all()
            .map(readDraft);
          const approvals = new Map<string, Map<string, ProviderRouteApproval>>();
          if (drafts.length > 0 && hasApprovals) {
            const draftById = new Map(drafts.map((draft) => [draft.definition.id, draft]));
            const newest = tx
              .select({
                providerId: providerRouteApprovals.providerId,
                routeId: providerRouteApprovals.routeId,
                revision: sql<number>`max(${providerRouteApprovals.revision})`.as(
                  'latest_revision',
                ),
              })
              .from(providerRouteApprovals)
              .groupBy(providerRouteApprovals.providerId, providerRouteApprovals.routeId)
              .as('latest');
            const rows = tx
              .select(approvalColumns)
              .from(providerRouteApprovals)
              .innerJoin(
                newest,
                and(
                  eq(providerRouteApprovals.providerId, newest.providerId),
                  eq(providerRouteApprovals.routeId, newest.routeId),
                  eq(providerRouteApprovals.revision, newest.revision),
                ),
              )
              .all();
            for (const row of rows) {
              const draft = draftById.get(row.providerId);
              if (draft === undefined) throw new ProviderDraftStorageError();
              const routes =
                approvals.get(row.providerId) ?? new Map<string, ProviderRouteApproval>();
              routes.set(row.routeId, readApproval(row, draft));
              approvals.set(row.providerId, routes);
            }
          }
          const states =
            drafts.length > 0 && hasProviderLifecycleTable(tx)
              ? new Map(
                  tx
                    .select()
                    .from(operatorProviderLifecycle)
                    .all()
                    .map((row) => [row.providerId, readLifecycle(row)]),
                )
              : new Map<string, ProviderLifecycle>();
          const identities =
            drafts.length > 0 && hasOperatorIdentityTable(tx)
              ? new Map(
                  tx
                    .select()
                    .from(operatorProviderIdentities)
                    .all()
                    .map(({ id, providerSlug }) => [providerSlug, verifyRegistryUuid(id)]),
                )
              : new Map<string, string>();
          return drafts.map((draft) => ({
            providerUuid: identities.get(draft.definition.id),
            draft,
            lifecycle: states.get(draft.definition.id) ?? INITIAL_LIFECYCLE,
            approvals:
              approvals.get(draft.definition.id) ?? new Map<string, ProviderRouteApproval>(),
          }));
        }),
      );
    },
    inspect(provider: string, route?: string, registryScope?: string) {
      const snapshot = owned(() =>
        db.transaction((tx) =>
          inspectProviderConnectionSnapshot(tx, provider, route, registryScope),
        ),
      );
      if (snapshot === undefined) return undefined;
      const { keyBinding, ...facts } = snapshot;
      return {
        ...facts,
        ...(keyBinding === undefined ? {} : { keyBindingRevision: keyBinding.revision }),
      };
    },
    /** The host alone consumes the scoped keychain reference. */
    inspectForConnection(provider: string, route: string, registryScope: string) {
      return owned(() =>
        db.transaction((tx) =>
          inspectProviderConnectionSnapshot(tx, provider, route, registryScope),
        ),
      );
    },
    async approveRoute(
      input: unknown,
      guards: ApproveRouteGuards = {},
    ): Promise<ApproveProviderRouteResult> {
      const checked = ProviderRouteApprovalInputSchema.safeParse(input);
      if (!checked.success) return { kind: 'invalid_approval' };
      const data = checked.data;
      return withBusyRetryAsync(
        () => {
          guards.assertAdmitting?.();
          return owned(() =>
            db.transaction(
              (tx): ApproveProviderRouteResult => {
                if (guards.verifyRegistry?.() === false) return { kind: 'stale' };
                guards.assertRouteCurrent?.(tx);
                return saveRouteApproval(tx, data, now, guards.verifyPolicy);
              },
              { behavior: 'immediate' },
            ),
          );
        },
        {
          maxAttempts: 8,
          baseDelayMs: 40,
          ...(guards.sleep === undefined ? {} : { sleep: guards.sleep }),
        },
      );
    },
    get(providerId: string): ProviderDraft | undefined {
      return owned(() => currentDraft(db, providerId));
    },
    changeLifecycle(
      input: {
        readonly provider: string;
        readonly expectedVersion: ProviderDraftVersion;
        readonly expectedLifecycle: ProviderLifecycle;
        readonly state: ProviderLifecycleState;
      },
      verifyRegistry: () => boolean,
      stageRetirement?: (transaction: TxDb) => boolean,
    ) {
      return withProviderDispatchAdmission(db, (tx) => {
        if (!verifyRegistry()) return { kind: 'changed' } as const;
        if (!hasProviderLifecycleTable(tx)) return { kind: 'upgrade_required' } as const;
        const draft = currentDraft(tx, input.provider);
        if (draft === undefined) return { kind: 'missing' } as const;
        const current = providerLifecycle(tx, input.provider);
        if (
          draft.revision !== input.expectedVersion.revision ||
          draft.definitionSha256 !== input.expectedVersion.definitionSha256 ||
          current.revision !== input.expectedLifecycle.revision ||
          current.state !== input.expectedLifecycle.state
        )
          return { kind: 'changed' } as const;
        if (current.state === 'removed' && input.state !== 'removed')
          return { kind: 'removed' } as const;
        const changedAt = now();
        if (input.state === 'enabled') {
          const reviewed = ['default', ...(draft.definition.routes ?? []).map(({ id }) => id)].some(
            (route) => {
              const row = currentApproval(tx, input.provider, route);
              if (row === undefined) return false;
              const approval = readApproval(row, draft);
              return (
                approval.draftRevision === draft.revision &&
                approval.definitionSha256 === draft.definitionSha256 &&
                (approval.authority.kind !== 'policy' || approval.authority.expiresAt > changedAt)
              );
            },
          );
          if (!reviewed) return { kind: 'needs_review' } as const;
        }
        if (input.state === 'removed' && stageRetirement?.(tx) === false)
          return { kind: 'changed' } as const;
        if (current.state === input.state) return { kind: 'saved', lifecycle: current } as const;
        const lifecycle = { state: input.state, revision: current.revision + 1 };
        if (!Number.isSafeInteger(lifecycle.revision)) throw new ProviderDraftStorageError();
        const changes = { ...lifecycle, changedAt };
        tx.insert(operatorProviderLifecycle)
          .values({ providerId: input.provider, ...changes })
          .onConflictDoUpdate({ target: operatorProviderLifecycle.providerId, set: changes })
          .run();
        return { kind: 'saved', lifecycle } as const;
      });
    },
    catalogManagedIds(): readonly string[] {
      return owned(() => {
        const local =
          draftTableState(db) === 'current'
            ? db
                .select({
                  id: providerDefinitionDrafts.providerId,
                  managed: draftColumns.catalogManaged,
                })
                .from(providerDefinitionDrafts)
                .where(sql`${providerDefinitionDrafts.catalogManaged} != 0`)
                .all()
            : [];
        const signed = hasSignedProviderScope(db)
          ? db
              .select({ id: signedCatalogProviderIds.providerId })
              .from(signedCatalogProviderIds)
              .all()
          : [];
        return [...new Set([...local, ...signed].map(({ id }) => id))];
      });
    },
    stage(input: unknown, options?: { readonly catalogManaged: true }): StageProviderDraftResult {
      const attempt = prepareDraftWrite(db, input, now(), options);
      return owned(() => withBusyRetry(attempt));
    },
    async replace(
      input: unknown,
      expected: ProviderDraftVersion,
      guards: DraftReplacementGuards,
    ): Promise<StageProviderDraftResult> {
      const attempt = prepareDraftWrite(db, input, now(), { ...guards, expected });
      return withBusyRetryAsync(
        () => {
          guards.assertAdmitting?.();
          return owned(attempt);
        },
        {
          maxAttempts: 8,
          baseDelayMs: 40,
          ...(guards.sleep === undefined ? {} : { sleep: guards.sleep }),
        },
      );
    },
  };
}

/** Keep the last authority check and synchronous native admission under one registry write fence. */
export function withProviderDispatchAdmission<T>(db: Db, admit: (tx: TxDb) => T): T {
  const write = () => db.transaction(admit, { behavior: 'immediate' });
  return hasOwnedClient(db) ? withOwnedSqlite(write) : write();
}
