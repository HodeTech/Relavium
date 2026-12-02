import Database from 'better-sqlite3';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { createModelMetadataStore, llmProviders, modelCatalog } from '@relavium/db';
import { catalogModel, catalogModelIds, type PricingOverlay, type ProviderId } from '@relavium/llm';

import { globalConfigDir } from '../config/paths.js';
import { installCatalogFromDb } from '../engine/catalog-metadata.js';
import {
  KNOWN_PROVIDER_IDS,
  KNOWN_PROVIDERS,
  providerKeyAvailability,
  providerKeyAvailabilityMessage,
  type ProviderResolver,
} from '../engine/providers.js';
import { CliError } from '../process/cli-error.js';
import type { CliInvocation } from '../process/invocation.js';
import { withSynchronousResource } from '../process/synchronous-resource.js';

export interface EntryModelSelection {
  readonly modelId: string;
  readonly provider: ProviderId;
}

export function entryProvider(value: string): ProviderId {
  const trimmed = value.trim();
  if (trimmed.length === 0)
    throw new CliError('invalid_invocation', 'chat: --provider needs a provider id.');
  const provider = KNOWN_PROVIDER_IDS.find((id) => id === trimmed);
  if (provider === undefined)
    throw new CliError(
      'invalid_invocation',
      'chat: unknown provider. List providers with relavium provider list.',
    );
  return provider;
}

type MembershipRow = {
  readonly modelId: string;
  readonly provider: string;
  readonly source: string;
  readonly visible: boolean;
  readonly tokenRatesStated: boolean;
};

function hasColumn(columns: unknown, name: string): boolean {
  return (
    Array.isArray(columns) &&
    columns.some(
      (column: unknown) =>
        column !== null && typeof column === 'object' && 'name' in column && column.name === name,
    )
  );
}

/** Read only matching operator catalogue rows, without initializing or migrating a session database. */
function readMembershipRows(
  homeDir: string,
  modelId: string,
  invocation: CliInvocation | undefined,
): readonly MembershipRow[] {
  const path = join(globalConfigDir(homeDir), 'history.db');
  if (!existsSync(path)) return [];
  return withSynchronousResource(
    invocation,
    (captureClose) => {
      try {
        const sqlite = new Database(path, {
          readonly: true,
          fileMustExist: true,
        });
        const close = () => sqlite.close();
        captureClose(close);
        return { sqlite, close };
      } catch (cause) {
        if (!existsSync(path)) return { sqlite: undefined, close: () => undefined };
        if (!(cause instanceof Database.SqliteError) || cause.code !== 'SQLITE_CANTOPEN')
          throw cause;
        return { sqlite: undefined, close: () => undefined };
      }
    },
    ({ sqlite }) => {
      if (sqlite === undefined) return [];
      const db = drizzle(sqlite);
      try {
        // Use the same authoritative refreshed metadata and admission checks as session pricing.
        installCatalogFromDb(createModelMetadataStore(db, { now: Date.now }));
      } catch (cause) {
        // Legacy stores may have no model_metadata table. The packaged and file-cache catalogue still answer.
        if (!(cause instanceof Database.SqliteError) || cause.code !== 'SQLITE_ERROR') throw cause;
      }
      try {
        const columns: unknown = sqlite.pragma('table_info(model_catalog)');
        // SQLite lower() only folds ASCII. Use the same fold as the in-memory catalogue.
        sqlite.function('relavium_model_fold', { deterministic: true }, (value) =>
          typeof value === 'string' ? value.toLowerCase() : null,
        );
        return db
          .select({
            modelId: modelCatalog.modelId,
            provider: llmProviders.name,
            source: modelCatalog.source,
            visible: hasColumn(columns, 'visible') ? modelCatalog.visible : sql<boolean>`1`,
            tokenRatesStated: hasColumn(columns, 'token_rates_stated')
              ? modelCatalog.tokenRatesStated
              : sql<number>`1`.mapWith(Boolean),
          })
          .from(modelCatalog)
          .innerJoin(llmProviders, eq(llmProviders.id, modelCatalog.providerId))
          .where(
            and(
              eq(modelCatalog.isActive, true),
              isNull(modelCatalog.deletedAt),
              isNull(llmProviders.deletedAt),
              eq(llmProviders.isActive, true),
              sql`relavium_model_fold(${modelCatalog.modelId}) = ${modelId}`,
            ),
          )
          .all();
      } catch (cause) {
        // Old or empty stores do not have all of the catalogue fields yet.
        if (!(cause instanceof Database.SqliteError) || cause.code !== 'SQLITE_ERROR') throw cause;
        return [];
      }
    },
  );
}

/** Provider-qualified membership survives the display catalogue's model-id deduplication. */
export function modelMembership(
  requested: string,
  rows: readonly MembershipRow[],
): readonly EntryModelSelection[] {
  const id = requested.toLowerCase();
  const canonicalId = catalogModelIds().find((candidate) => candidate.toLowerCase() === id);
  const catalogued = canonicalId === undefined ? undefined : catalogModel(canonicalId);
  const candidates: EntryModelSelection[] = [];
  for (const provider of KNOWN_PROVIDER_IDS) {
    // Described IDs use provider-specific wire metadata and a model-keyed catalogue price.
    if (catalogued !== undefined && catalogued.provider !== provider) continue;
    const offered = rows.filter(
      (row) => row.provider === provider && row.modelId.toLowerCase() === id,
    );
    if (offered.some((row) => !row.visible)) continue;
    const live = offered.find((row) => row.source === 'live');
    const authored = offered.find(
      (row) => row.source === 'user' && row.tokenRatesStated && catalogued === undefined,
    );
    const modelId =
      catalogued?.provider === provider ? catalogued.modelId : (live?.modelId ?? authored?.modelId);
    if (modelId !== undefined) candidates.push({ provider, modelId });
  }
  return candidates;
}

export function entryModelCandidates(
  selection: { readonly model?: string; readonly provider?: ProviderId },
  homeDir: string,
  invocation: CliInvocation | undefined,
): readonly EntryModelSelection[] | undefined {
  const { model, provider } = selection;
  if (model === undefined) {
    return provider === undefined
      ? undefined
      : [{ provider, modelId: KNOWN_PROVIDERS[provider].starterModel }];
  }
  const candidates = modelMembership(
    model,
    readMembershipRows(homeDir, model.toLowerCase(), invocation),
  ).filter((candidate) => provider === undefined || candidate.provider === provider);
  if (candidates.length === 0)
    throw new CliError(
      'invalid_invocation',
      'chat: no model matches this selection. List models with relavium models.',
    );
  return candidates;
}

export function resolveEntryModel(
  candidates: readonly EntryModelSelection[] | undefined,
  providers: ProviderResolver,
): EntryModelSelection | undefined {
  if (candidates === undefined) return undefined;
  const observations = candidates.map((candidate) => ({
    candidate,
    availability: providerKeyAvailability(providers, candidate.provider),
  }));
  const usable = observations.filter(({ availability }) => availability.status === 'usable');
  if (usable.length === 1) return usable[0]?.candidate;
  const only = observations.length === 1 ? observations[0] : undefined;
  if (only !== undefined)
    throw new CliError(
      'invalid_invocation',
      providerKeyAvailabilityMessage(
        only.candidate.provider,
        only.availability,
        providers.credentialSurface,
      ),
    );
  throw new CliError(
    'invalid_invocation',
    usable.length > 1
      ? 'chat: that model is offered by more than one provider with a usable key. Add --provider.'
      : 'chat: no provider with a usable key offers that model. Connect a provider key or add --provider.',
  );
}

/** Live IDs can collide across providers. An authored price belongs to its original endpoint. */
export function entryPricing(
  selection: EntryModelSelection | undefined,
  prices: PricingOverlay | undefined,
): PricingOverlay | undefined {
  if (selection === undefined || prices === undefined) return prices;
  const price = prices.get(selection.modelId);
  if (price === undefined || price.provider === selection.provider) return prices;
  const scoped = new Map(prices);
  scoped.delete(selection.modelId);
  return scoped;
}
