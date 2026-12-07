import Database from 'better-sqlite3';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { createModelMetadataStore, llmProviders, modelCatalog } from '@relavium/db';
import { catalogModel, catalogModelIds, type BuiltInProviderId } from '@relavium/llm';
import { UsageModelSchema } from '@relavium/shared';
import { parseQualifiedModelReference } from '@relavium/shared/provider-definition';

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
import { modelIdFault } from './pricing-fields.js';

export interface EntryModelSelection {
  readonly modelId: string;
  readonly provider: BuiltInProviderId;
}

export function entryProvider(value: string): BuiltInProviderId {
  const trimmed = value.trim();
  if (trimmed.length === 0)
    throw new CliError('invalid_invocation', 'chat: --provider needs a provider id.');
  const provider = KNOWN_PROVIDER_IDS.find((id) => id === trimmed);
  if (provider === undefined)
    throw new CliError(
      'invalid_invocation',
      'chat: unknown provider or inactive connection. List providers with relavium provider list or inspect a draft with relavium provider explain <id>.',
    );
  return provider;
}

type MembershipRow = {
  readonly modelId: string;
  readonly provider: string;
  readonly source: string;
  readonly visible: boolean;
  readonly active?: boolean;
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

function missingCatalogSchema(cause: unknown): boolean {
  return (
    cause instanceof Database.SqliteError &&
    cause.code === 'SQLITE_ERROR' &&
    /^(?:no such table|no such column):/u.test(cause.message)
  );
}

/** Read only matching operator catalogue rows, without initializing or migrating a session database. */
function readMembershipRows(
  homeDir: string,
  modelIds: readonly string[],
  invocation: CliInvocation | undefined,
  explicitProvider?: BuiltInProviderId,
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
        if (!missingCatalogSchema(cause)) throw cause;
      }
      try {
        const columns: unknown = sqlite.pragma('table_info(model_catalog)');
        // Use the same Unicode fold as in-memory metadata. Resolution still
        // prefers the exact spelling and treats explicit model input as opaque.
        sqlite.function('relavium_model_fold', { deterministic: true }, (value) =>
          typeof value === 'string' ? value.toLowerCase() : null,
        );
        const membership = and(
          explicitProvider === undefined ? undefined : eq(llmProviders.name, explicitProvider),
          inArray(sql<string>`relavium_model_fold(${modelCatalog.modelId})`, [
            ...new Set(modelIds.map((id) => id.toLowerCase())),
          ]),
        );
        return db
          .select({
            modelId: modelCatalog.modelId,
            provider: llmProviders.name,
            source: modelCatalog.source,
            visible: hasColumn(columns, 'visible') ? modelCatalog.visible : sql<boolean>`1`,
            active: sql<boolean>`${modelCatalog.isActive} AND ${modelCatalog.deletedAt} IS NULL
              AND ${llmProviders.isActive} AND ${llmProviders.deletedAt} IS NULL`.mapWith(Boolean),
            tokenRatesStated: hasColumn(columns, 'token_rates_stated')
              ? modelCatalog.tokenRatesStated
              : sql<number>`1`.mapWith(Boolean),
          })
          .from(modelCatalog)
          .innerJoin(llmProviders, eq(llmProviders.id, modelCatalog.providerId))
          .where(membership)
          .all();
      } catch (cause) {
        // Old or empty stores do not have all of the catalogue fields yet.
        if (!missingCatalogSchema(cause)) throw cause;
        return [];
      }
    },
  );
}

/** Matches use the provider's exact spelling and keep shipped pricing ownership intact. */
function exactModelMembership(
  modelId: string,
  rows: readonly MembershipRow[],
  selectedProvider?: BuiltInProviderId,
): readonly EntryModelSelection[] {
  if (modelIdFault(modelId) !== undefined || !UsageModelSchema.safeParse(modelId).success)
    return [];
  const lookup = catalogModel(modelId);
  const catalogued = lookup?.modelId === modelId ? lookup : undefined;
  const candidates: EntryModelSelection[] = [];
  const providers = selectedProvider === undefined ? KNOWN_PROVIDER_IDS : [selectedProvider];
  for (const provider of providers) {
    // The legacy money and wire paths still treat a shipped ID as owned by its provider.
    if (catalogued !== undefined && catalogued.provider !== provider) continue;
    const offered = rows.filter(
      (row) => row.active !== false && row.provider === provider && row.modelId === modelId,
    );
    if (offered.some((row) => !row.visible)) continue;
    if (
      catalogued !== undefined ||
      offered.some(
        (row) => row.source === 'live' || (row.source === 'user' && row.tokenRatesStated),
      )
    )
      candidates.push({ provider, modelId });
  }
  return candidates;
}

/** The case-insensitive form is a legacy fallback and must identify one exact spelling. */
export function modelMembership(
  requested: string,
  rows: readonly MembershipRow[],
  provider?: BuiltInProviderId,
): readonly EntryModelSelection[] {
  const exact = exactModelMembership(requested, rows, provider);
  return exact.length > 0 ? exact : legacyModelMembership(requested, rows, provider);
}

function legacyModelMembership(
  requested: string,
  rows: readonly MembershipRow[],
  provider?: BuiltInProviderId,
): readonly EntryModelSelection[] {
  const folded = requested.toLowerCase();
  const known = catalogModelIds().filter((id) => id.toLowerCase() === folded);
  const offered = rows.map((row) => row.modelId).filter((id) => id.toLowerCase() === folded);
  const candidates = [...new Set([...known, ...offered])].flatMap((id) =>
    exactModelMembership(id, rows, provider),
  );
  if (new Set(candidates.map(({ modelId }) => modelId)).size > 1)
    throw new CliError(
      'invalid_invocation',
      'chat: several model IDs match this spelling. Use the exact ID and --provider.',
    );
  return candidates;
}

export function entryModelCandidates(
  selection: { readonly model?: string; readonly provider?: BuiltInProviderId },
  homeDir: string,
  invocation: CliInvocation | undefined,
): readonly EntryModelSelection[] | undefined {
  const { model, provider } = selection;
  if (model === undefined) {
    return provider === undefined
      ? undefined
      : [{ provider, modelId: KNOWN_PROVIDERS[provider].starterModel }];
  }
  if (modelIdFault(model) !== undefined || !UsageModelSchema.safeParse(model).success)
    throw new CliError(
      'invalid_invocation',
      'chat: use a visible, exact model ID from relavium models.',
    );
  if (provider !== undefined) {
    const rows = readMembershipRows(homeDir, [model], invocation, provider);
    const candidates = modelMembership(model, rows, provider);
    if (candidates.length > 0) return candidates;
    throw new CliError(
      'invalid_invocation',
      'chat: this provider has no matching model. Check case and spelling in relavium models.',
    );
  }

  const qualified = parseQualifiedModelReference(model);
  const qualifiedProvider = KNOWN_PROVIDER_IDS.find((id) => id === qualified?.provider);
  const lookupIds = [model];
  if (qualified !== undefined) lookupIds.push(qualified.model);
  const rows = readMembershipRows(homeDir, lookupIds, invocation);
  const bare = exactModelMembership(model, rows);
  const named =
    qualified === undefined || qualifiedProvider === undefined
      ? []
      : exactModelMembership(qualified.model, rows, qualifiedProvider);
  if (bare.length > 0 && named.length > 0)
    throw new CliError(
      'invalid_invocation',
      'chat: this ID matches both a complete model ID and a provider/model pair. Pass the intended provider with --provider and its exact upstream model ID.',
    );
  // A retired or hidden spelling can establish ambiguity even though it
  // cannot be used. A stale command must not move to the other connection.
  const retainedFull = rows.some((row) => row.modelId === model);
  const retainedPair =
    qualified !== undefined &&
    (catalogModel(qualified.model, qualified.provider) !== undefined ||
      rows.some((row) => row.provider === qualified.provider && row.modelId === qualified.model));
  const chosen =
    bare.length > 0 ? bare : named.length > 0 ? named : legacyModelMembership(model, rows);
  if (chosen.length > 0) {
    if (named.length > 0 ? retainedFull : retainedPair)
      throw new CliError(
        'invalid_invocation',
        'chat: this spelling also identifies an unavailable model selection. Pass the intended provider with --provider and its exact upstream model ID.',
      );
    return chosen;
  }
  if (qualified !== undefined && qualifiedProvider === undefined)
    throw new CliError(
      'invalid_invocation',
      'chat: no active provider matches this pair. Use relavium provider explain or relavium provider list.',
    );
  throw new CliError(
    'invalid_invocation',
    'chat: no model matches this selection. List models with relavium models.',
  );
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
