import Database from 'better-sqlite3';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
import {
  createModelMetadataStore,
  llmProviders,
  modelCatalog,
  openReadOnlyClient,
} from '@relavium/db';
import {
  inspectProviderDraftSnapshot,
  ProviderDraftStorageError,
} from '@relavium/db/provider-drafts';
import {
  catalogModel,
  catalogModelIds,
  type BuiltInProviderId,
  type ProviderId,
} from '@relavium/llm';
import { isBuiltInLlmProviderId, UsageModelSchema } from '@relavium/shared';
import type {
  QualifiedModelReference,
  ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import { modelIdFault } from '../commands/pricing-fields.js';
import { globalConfigDir } from '../config/paths.js';
import { CliError } from '../process/cli-error.js';
import type { CliInvocation } from '../process/invocation.js';
import { withSynchronousResource } from '../process/synchronous-resource.js';
import { installCatalogFromDb } from './catalog-metadata.js';
import {
  KNOWN_PROVIDER_IDS,
  providerKeyAvailability,
  type ProviderResolver,
  type ProviderKeySource,
  type ProviderKeyAvailability,
} from './providers.js';

export interface EntryModelSelection {
  readonly modelId: string;
  readonly provider: ProviderId;
  readonly deployment?: ReviewedModelDeployment;
  /** Ephemeral admission only. Recheck after prompt input and source selection. */
  readonly admittedBy?: (source: ProviderKeySource['kind']) => boolean;
}

type MembershipRow = {
  readonly modelId: string;
  readonly provider: string;
  readonly source: string;
  readonly binding?: string | null;
  readonly current?: () => boolean;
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
export function readMembershipRows(
  homeDir: string,
  modelIds: readonly string[],
  invocation: CliInvocation | undefined,
  explicitProvider?: BuiltInProviderId,
  qualified?: QualifiedModelReference,
): readonly MembershipRow[] {
  const path = join(globalConfigDir(homeDir), 'history.db');
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return [];
  return withSynchronousResource(
    invocation,
    (captureClose) => {
      const client = openReadOnlyClient(path);
      const close = () => client.sqlite.close();
      captureClose(close);
      return { client, close };
    },
    ({ client: { db, sqlite } }) =>
      sqlite.transaction(() => {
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
          // Older homes keep their exact IDs for ambiguity and explicit manual use.
          // A live row alone has neither an account binding nor a completed check.
          const registry: unknown = sqlite.pragma('table_info(llm_providers)');
          const hasRevision = hasColumn(registry, 'native_binding_revision');
          const hasIntent = hasColumn(registry, 'native_binding_pending');
          const scoped =
            hasRevision &&
            hasIntent &&
            hasColumn(columns, 'last_refreshed_at') &&
            hasColumn(sqlite.pragma('table_info(native_keychain_discovery)'), 'checked_at');
          const unbound = and(
            hasRevision ? eq(llmProviders.nativeBindingRevision, 0) : sql`1`,
            hasIntent ? eq(llmProviders.nativeBindingPending, false) : undefined,
          );
          const binding = scoped
            ? sql<string | null>`(
              SELECT json_array(d.provider_id, d.binding_revision, d.last_complete)
              FROM native_keychain_discovery d
              WHERE d.provider_id = ${llmProviders.id}
                AND d.binding_revision = ${llmProviders.nativeBindingRevision}
                AND d.checked_at = ${modelCatalog.lastRefreshedAt}
                AND ${llmProviders.nativeBindingPending} = 0
                AND ${llmProviders.apiKeyKeychainRef} = ${llmProviders.name} || ':default'
            )`
            : sql<null>`NULL`;
          const rows: MembershipRow[] = db
            .select({
              modelId: modelCatalog.modelId,
              provider: llmProviders.name,
              source: sql<string>`CASE WHEN ${modelCatalog.source} = 'live' AND ${unbound} THEN 'unbound' ELSE ${modelCatalog.source} END`,
              binding,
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
          if (qualified !== undefined && !isBuiltInLlmProviderId(qualified.provider)) {
            const snapshot = inspectProviderDraftSnapshot(db, qualified.provider);
            if (
              snapshot?.draft.definition.models?.some(({ id }) => id === qualified.model) === true
            ) {
              rows.push({
                modelId: qualified.model,
                provider: qualified.provider,
                source: 'draft',
                visible: false,
                active: false,
                tokenRatesStated: false,
              });
            }
          }
          return rows.map((row) => {
            if (row.source !== 'unbound' && (row.source !== 'live' || !row.binding)) return row;
            return {
              ...row,
              current: () =>
                readMembershipRows(homeDir, [row.modelId], invocation).some(
                  (other) =>
                    other.provider === row.provider &&
                    other.modelId === row.modelId &&
                    other.source === row.source &&
                    other.active &&
                    other.visible &&
                    other.binding === row.binding,
                ),
            };
          });
        } catch (cause) {
          if (cause instanceof ProviderDraftStorageError) {
            throw new CliError(
              'invalid_invocation',
              'The saved provider definition could not be verified. Review the local provider registration.',
            );
          }
          // Old or empty stores do not have all of the catalogue fields yet.
          if (!missingCatalogSchema(cause)) throw cause;
          return [];
        }
      })(),
  );
}

export function usableLegacyModelId(id: string): boolean {
  return (
    modelIdFault(id) === undefined &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(id) &&
    UsageModelSchema.safeParse(id).success
  );
}

/** Matches use the provider's exact spelling and keep shipped pricing ownership intact. */
export function exactModelMembership(
  modelId: string,
  rows: readonly MembershipRow[],
  selectedProvider?: BuiltInProviderId,
): readonly EntryModelSelection[] {
  if (!usableLegacyModelId(modelId)) return [];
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
      offered.some((row) => row.source === 'user' && row.tokenRatesStated)
    ) {
      candidates.push({ provider, modelId });
      continue;
    }
    const current = offered.find(
      (row) => row.source === 'live' && row.current !== undefined,
    )?.current;
    if (current !== undefined)
      candidates.push({
        provider,
        modelId,
        admittedBy: (source) => source === 'keychain' && current(),
      });
  }
  return candidates;
}

/** An exact historical ID may be entered manually with environment credentials.
 * It cannot prove account membership or supply an inferred provider/default. */
export function manualEnvironmentSelection(
  provider: BuiltInProviderId,
  modelId: string,
  rows: readonly MembershipRow[],
): EntryModelSelection | undefined {
  if (catalogModel(modelId)?.modelId === modelId) return undefined;
  const exact = rows.filter((row) => row.provider === provider && row.modelId === modelId);
  if (exact.length !== 1 || !exact[0]?.active || !exact[0].visible || exact[0].source !== 'unbound')
    return undefined;
  const current = exact[0].current;
  return {
    provider,
    modelId,
    admittedBy: (source) =>
      (source === 'relavium-env' || source === 'standard-env') && current?.() === true,
  };
}

export const UNAVAILABLE_MODEL =
  'The exact model selection is unavailable. Choose an available provider and model.';

export function retainedProviders(
  model: string,
  rows: readonly MembershipRow[],
  provider?: string,
): ReadonlySet<string> {
  const providers = new Set(
    rows
      .filter(
        (row) => row.modelId === model && (provider === undefined || row.provider === provider),
      )
      .map((row) => row.provider),
  );
  const catalogued = catalogModel(model, provider);
  if (catalogued?.modelId === model) providers.add(catalogued.provider);
  return providers;
}

/** Use the exact spelling first, including when it was retained but is now unavailable. */
export function modelMembership(
  requested: string,
  rows: readonly MembershipRow[],
  provider?: BuiltInProviderId,
): readonly EntryModelSelection[] {
  const exact = exactModelMembership(requested, rows, provider);
  if (exact.length > 0) return exact;
  if (retainedProviders(requested, rows, provider).size > 0)
    throw new CliError('invalid_invocation', UNAVAILABLE_MODEL);
  return legacyModelMembership(requested, rows, provider);
}

export function legacyModelMembership(
  requested: string,
  rows: readonly MembershipRow[],
  provider?: BuiltInProviderId,
): readonly EntryModelSelection[] {
  const folded = requested.toLowerCase();
  const spellings = new Set<string>();
  for (const id of catalogModelIds()) {
    if (id.toLowerCase() === folded && catalogModel(id, provider)?.modelId === id)
      spellings.add(id);
  }
  for (const row of rows) {
    if (
      (provider === undefined || row.provider === provider) &&
      row.modelId.toLowerCase() === folded
    )
      spellings.add(row.modelId);
  }
  if (spellings.size > 1)
    throw new CliError(
      'invalid_invocation',
      'Several model IDs match this spelling. Choose the exact model ID and provider.',
    );
  const spelling = spellings.values().next().value;
  if (spelling === undefined) return [];
  const matches = exactModelMembership(spelling, rows, provider);
  if (matches.length === 0) throw new CliError('invalid_invocation', UNAVAILABLE_MODEL);
  return matches;
}

/** An unqualified saved default may use inference only in the absence of inventory evidence. */
export function legacyDefaultModel(
  model: string,
  homeDir: string,
  providers?: ProviderResolver,
  displayAvailability?: (id: ProviderId) => ProviderKeyAvailability | undefined,
): EntryModelSelection | undefined {
  const rows = readMembershipRows(homeDir, [model], undefined);
  const matches = modelMembership(model, rows);
  const first = matches[0];
  if (first === undefined) return undefined;
  if (matches.length !== 1 || retainedProviders(first.modelId, rows).size !== 1)
    throw new CliError(
      'invalid_invocation',
      'chat: the saved default identifies more than one provider. Choose a default in Models or set default_provider with the exact default_model.',
    );
  if (first.admittedBy !== undefined) {
    const availability = displayAvailability
      ? displayAvailability(first.provider)
      : providers && providerKeyAvailability(providers, first.provider);
    if (availability?.status !== 'usable' || !first.admittedBy(availability.source.kind))
      throw new CliError('invalid_invocation', UNAVAILABLE_MODEL);
  }
  return { provider: first.provider, modelId: first.modelId };
}
