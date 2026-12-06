import { createHash } from 'node:crypto';
import { canonicalJson, RelaviumError } from '@relavium/shared';
import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { eq, sql } from 'drizzle-orm';

import type { Db } from './client.js';
import { withBusyRetry } from './retry.js';
import { llmProviders, providerDefinitionDrafts } from './schema.js';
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

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function readDraft(row: typeof providerDefinitionDrafts.$inferSelect): ProviderDraft {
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
  return {
    get(providerId: string): ProviderDraft | undefined {
      const table = db.get(
        sql`SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'provider_definition_drafts'`,
      );
      if (table === undefined) return undefined;
      const row = db
        .select()
        .from(providerDefinitionDrafts)
        .where(eq(providerDefinitionDrafts.providerId, providerId))
        .get();
      return row === undefined ? undefined : readDraft(row);
    },
    stage(input: unknown): StageProviderDraftResult {
      const definition = ProviderDefinitionV1Schema.safeParse(input);
      if (!definition.success) return { kind: 'invalid_definition' };
      const providerId = definition.data.id;
      if (!CustomProviderIdentitySchema.safeParse(providerId).success)
        return { kind: 'reserved_id' };
      const definitionJson = canonicalJson(definition.data);
      const definitionSha256 = sha256(definitionJson);
      const createdAt = now();
      return withBusyRetry(() =>
        db.transaction(
          (tx): StageProviderDraftResult => {
            const legacy = tx
              .select({ id: llmProviders.id })
              .from(llmProviders)
              .where(eq(llmProviders.name, providerId))
              .get();
            if (legacy !== undefined) return { kind: 'legacy_provider' };
            const existing = tx
              .select()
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
    },
  };
}
