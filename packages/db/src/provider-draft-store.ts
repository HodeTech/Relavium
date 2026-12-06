import { createHash } from 'node:crypto';
import { canonicalJson, isPrivateOrLocalHost, RelaviumError } from '@relavium/shared';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  ProviderRouteApprovalAuthoritySchema,
  ProviderRouteApprovalInputSchema,
  providerRouteCoordinates,
  providerRouteIdentity,
  type ProviderDefinitionV1,
  type ProviderRouteApprovalAuthority,
} from '@relavium/shared/provider-definition';
import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { withBusyRetry } from './retry.js';
import { llmProviders, providerDefinitionDrafts, providerRouteApprovals } from './schema.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';
import { epochMsToIso } from './time.js';

export interface ProviderDraft {
  readonly definition: ProviderDefinitionV1;
  readonly definitionSha256: string;
  readonly revision: number;
  readonly createdAt: string;
}

export type StageProviderDraftResult =
  | { readonly kind: 'created' | 'unchanged'; readonly draft: ProviderDraft }
  | { readonly kind: 'reserved_id' | 'legacy_provider' | 'conflict' | 'invalid_definition' };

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
  | { readonly kind: 'policy_expired' };

export class ProviderDraftStorageError extends RelaviumError {
  readonly code = 'provider_draft_invalid';
  constructor() {
    super('The saved provider draft is invalid. Inspect the registration before using it.');
    this.name = 'ProviderDraftStorageError';
  }
}

// Canonical JSON can expand whitespace escapes from the bounded TOML or YAML.
const MAX_DRAFT_JSON_BYTES = 1024 * 1024;
const draftColumns = {
  ...getTableColumns(providerDefinitionDrafts),
  definitionJson: sql<string | null>`
    CASE WHEN length(CAST(${providerDefinitionDrafts.definitionJson} AS BLOB)) <= ${MAX_DRAFT_JSON_BYTES}
    THEN ${providerDefinitionDrafts.definitionJson} ELSE NULL END
  `,
};

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

type DraftRow = Omit<typeof providerDefinitionDrafts.$inferSelect, 'definitionJson'> & {
  readonly definitionJson: string | null;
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
  };
}

function currentApproval(db: Db | TxDb, provider: string, route: string) {
  return db
    .select()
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

function readApproval(row: typeof providerRouteApprovals.$inferSelect): ProviderRouteApproval {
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
    row.approvedAt > 8_640_000_000_000_000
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

function saveRouteApproval(
  tx: TxDb,
  input: ReturnType<typeof ProviderRouteApprovalInputSchema.parse>,
  approvedAt: number,
): ApproveProviderRouteResult {
  if (input.authority.kind === 'policy' && input.authority.expiresAt <= approvedAt)
    return { kind: 'policy_expired' };
  const row = tx
    .select(draftColumns)
    .from(providerDefinitionDrafts)
    .where(eq(providerDefinitionDrafts.providerId, input.provider))
    .get();
  if (row === undefined) return { kind: 'stale' };
  const draft = readDraft(row);
  if (draft.definitionSha256 !== input.definitionSha256 || draft.revision !== input.draftRevision)
    return { kind: 'stale' };
  const route = providerRouteCoordinates(draft.definition, input.route);
  if (
    route === undefined ||
    (!route.loopback && isPrivateOrLocalHost(route.host)) ||
    (route.authMode === 'none') !== (input.authority.credentialSource === 'none') ||
    sha256(JSON.stringify(providerRouteIdentity(route))) !== input.routeKey
  )
    return { kind: 'invalid_approval' };

  const current = currentApproval(tx, input.provider, input.route);
  if ((current?.revision ?? null) !== input.expectedApprovalRevision) return { kind: 'stale' };
  const authorityJson = canonicalJson(input.authority);
  if (current !== undefined) {
    const previous = readApproval(current);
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

/** Store portable proposals separately from the existing executable provider registry. */
export function createProviderDraftStore(db: Db, now: () => number = Date.now) {
  const owned = <Value>(operation: () => Value): Value =>
    hasOwnedClient(db) ? withOwnedSqlite(operation) : operation();
  return {
    getRouteApproval(provider: string, route: string): ProviderRouteApproval | undefined {
      return owned(() => {
        if (
          db.get(
            sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'provider_route_approvals'`,
          ) === undefined
        )
          return undefined;
        const row = currentApproval(db, provider, route);
        return row === undefined ? undefined : readApproval(row);
      });
    },
    approveRoute(input: unknown): ApproveProviderRouteResult {
      const checked = ProviderRouteApprovalInputSchema.safeParse(input);
      if (!checked.success) return { kind: 'invalid_approval' };
      const data = checked.data;
      return owned(() =>
        withBusyRetry(() =>
          db.transaction((tx) => saveRouteApproval(tx, data, now()), { behavior: 'immediate' }),
        ),
      );
    },
    get(providerId: string): ProviderDraft | undefined {
      return owned(() => {
        const table = db.get(
          sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'provider_definition_drafts'`,
        );
        if (table === undefined) return undefined;
        const row = db
          .select(draftColumns)
          .from(providerDefinitionDrafts)
          .where(eq(providerDefinitionDrafts.providerId, providerId))
          .get();
        return row === undefined ? undefined : readDraft(row);
      });
    },
    stage(input: unknown): StageProviderDraftResult {
      const definition = ProviderDefinitionV1Schema.safeParse(input);
      if (!definition.success) return { kind: 'invalid_definition' };
      const providerId = definition.data.id;
      if (!CustomProviderIdentitySchema.safeParse(providerId).success)
        return { kind: 'reserved_id' };
      const definitionJson = canonicalJson(definition.data);
      if (Buffer.byteLength(definitionJson, 'utf8') > MAX_DRAFT_JSON_BYTES)
        return { kind: 'invalid_definition' };
      const definitionSha256 = sha256(definitionJson);
      const createdAt = now();
      const write = (): StageProviderDraftResult =>
        withBusyRetry(() =>
          db.transaction(
            (tx): StageProviderDraftResult => {
              const legacy = tx
                .select({ id: llmProviders.id })
                .from(llmProviders)
                .where(eq(llmProviders.name, providerId))
                .get();
              if (legacy !== undefined) return { kind: 'legacy_provider' };
              const existing = tx
                .select(draftColumns)
                .from(providerDefinitionDrafts)
                .where(eq(providerDefinitionDrafts.providerId, providerId))
                .get();
              if (existing !== undefined) {
                const draft = readDraft(existing);
                return existing.definitionJson === definitionJson
                  ? { kind: 'unchanged', draft }
                  : { kind: 'conflict' };
              }
              const row = {
                providerId,
                schemaVersion: definition.data.schema_version,
                revision: 1,
                definitionJson,
                definitionSha256,
                createdAt,
              };
              const draft = readDraft(row);
              tx.insert(providerDefinitionDrafts).values(row).run();
              return { kind: 'created', draft };
            },
            { behavior: 'immediate' },
          ),
        );
      return owned(write);
    },
  };
}
