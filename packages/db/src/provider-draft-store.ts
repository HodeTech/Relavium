import { createHash } from 'node:crypto';
import { canonicalJson, RelaviumError } from '@relavium/shared';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { eq, getTableColumns, sql } from 'drizzle-orm';

import type { Db } from './client.js';
import { withBusyRetry } from './retry.js';
import { llmProviders, providerDefinitionDrafts } from './schema.js';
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

/** Store portable proposals separately from the existing executable provider registry. */
export function createProviderDraftStore(db: Db, now: () => number = Date.now) {
  const owned = <Value>(operation: () => Value): Value =>
    hasOwnedClient(db) ? withOwnedSqlite(operation) : operation();
  return {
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
