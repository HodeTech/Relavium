import {
  createModelCatalogStore,
  createModelPickerPreferenceStore,
  createProviderStore,
  modelPickerPreferenceIdentity,
  type Db,
  type ModelPickerPreferencePatch,
} from '@relavium/db';
import type { BuiltInProviderId } from '@relavium/llm';

import {
  buildUserPricing,
  type MergedCatalogView,
  type ModelPickerEntry,
} from './model-catalog-view.js';
import {
  projectPublishedBuiltInModels,
  readPublishedModelRoster,
} from './published-model-roster.js';
import { readReviewedModelChoices } from './reviewed-model-catalog-view.js';
import { createModelRefreshService, type RefreshReport } from './model-refresh.js';
import type { SessionWorkOwner } from '../chat/session-work-owner.js';
import { containsCredentialText } from '../providers/definition-text-safety.js';
import {
  KNOWN_PROVIDERS,
  KNOWN_PROVIDER_IDS,
  providerHasKey,
  type ProviderResolver,
} from './providers.js';

/**
 * The catalog-loading trio shared by the Home `/models` picker (ADR-0064 §10 — writes the next-session default) and
 * the chat `/models` reseat picker (ADR-0059 — rebinds the live session). Built over the ONE open `history.db`
 * handle + the provider resolver so both surfaces read the SAME merged catalog + run the SAME long-lived-process
 * TTL background refresh; each surface layers its own accept action on top. Factored here so the two surfaces can
 * never drift on how the catalog is loaded, keyed (which provider has a key), or refreshed.
 */
export interface ModelCatalogPort {
  /** Chat pickers use connected routes. Catalog and pricing management retain the full view. */
  readonly load: (scope?: 'all' | 'connected') => MergedCatalogView;
  /** TTL-bounded background refresh (ADR-0064 §5c) — refreshes empty/stale providers; `undefined` when none were. */
  readonly refreshIfStale: (signal?: AbortSignal) => Promise<RefreshReport | undefined>;
  /** User-initiated refresh, per-provider-isolated; an owned invocation can refuse entry after stop. */
  readonly refresh: (signal?: AbortSignal) => Promise<RefreshReport>;
  readonly refreshNative: (
    provider: BuiltInProviderId,
    signal: AbortSignal,
  ) => Promise<RefreshReport>;
  readonly inspectPrice?: ProviderResolver['inspectModelPrice'];
  readonly endpointKind?: ProviderResolver['endpointKind'];
  readonly changePreference: (
    entry: ModelPickerEntry,
    patch: ModelPickerPreferencePatch,
  ) => 'saved' | 'invalid' | 'alias_in_use';
}

export function createModelCatalogPort(params: {
  readonly db: Db;
  readonly providers: ProviderResolver;
  readonly now: () => number;
  readonly directory?: string;
  readonly uuid: () => string;
  readonly workOwner?: SessionWorkOwner;
  readonly requiresVerifiedPricing?: () => boolean;
}): ModelCatalogPort {
  const workOwner = params.workOwner;
  const storeDeps = { uuid: params.uuid, now: params.now };
  const providerStore = createProviderStore(params.db, storeDeps);
  const catalogStore = createModelCatalogStore(params.db, storeDeps);
  const preferences = createModelPickerPreferenceStore(params.db);
  const keyOf = (entry: ModelPickerEntry) => ({
    provider: entry.provider,
    route: entry.routeId ?? 'default',
    model: entry.modelId,
  });
  const refreshService = createModelRefreshService({
    resolveProvider: params.providers.resolveProvider,
    keyFor: params.providers.keyFor,
    ...(params.providers.discoveryBaseUrl === undefined
      ? {}
      : { discoveryBaseUrl: params.providers.discoveryBaseUrl }),
    atomically: catalogStore.withRefreshWrite,
    providerStore,
    catalogStore,
    knownProviderIds: KNOWN_PROVIDER_IDS,
    knownProviders: KNOWN_PROVIDERS,
    now: params.now,
    ...(params.workOwner === undefined
      ? {}
      : {
          assertAdmitting: params.workOwner.assertAdmitting,
          onHostFailure: params.workOwner.failure,
          invocationOptions: params.workOwner.work,
        }),
  });
  const retain = async <T>(operation: () => Promise<T>): Promise<T> => {
    if (workOwner === undefined) return operation();
    workOwner.assertAdmitting();
    // Discovery/cache reads preserve their recoverable UI policy. Local publication,
    // clock and key faults report through onHostFailure before any sibling join.
    return workOwner.work.retainWork(operation);
  };
  const refreshSignal = (popupSignal: AbortSignal | undefined): AbortSignal =>
    AbortSignal.any(
      [popupSignal, workOwner?.signal].filter(
        (signal): signal is AbortSignal => signal !== undefined,
      ),
    );
  return {
    endpointKind: params.providers.endpointKind,
    ...(params.providers.inspectModelPrice === undefined
      ? {}
      : { inspectPrice: params.providers.inspectModelPrice }),
    load: (scope = 'all') => {
      params.workOwner?.assertAdmitting();
      // Rebuild the UUID→slug map on every load (NOT memoized): a refresh may register a provider's FK row, and the
      // next load must resolve its live rows' provider — not drop them (mirrors the Home's load).
      const slugByUuid = new Map(providerStore.list().map((p) => [p.id, p.name] as const));
      // `load` is an explicit picker-open/refresh-completion event in Home and chat, never a render
      // callback. Sample once per load so in-process consent/key changes update retained ports; the
      // published catalog snapshot is then reused for rendering without native keychain probes.
      const keyedProviders = new Set<string>(
        KNOWN_PROVIDER_IDS.filter((id) => providerHasKey(params.providers, id)),
      );
      const now = params.now();
      const roster = readPublishedModelRoster(params.db, params.directory, now);
      const observations =
        scope === 'connected' && keyedProviders.size === 0
          ? []
          : catalogStore
              .listAll()
              .filter(
                (row) =>
                  scope === 'all' ||
                  keyedProviders.has(slugByUuid.get(row.providerId) ?? row.providerId),
              );
      const providerSlug = (uuid: string) => slugByUuid.get(uuid) ?? uuid;
      let refreshedAt: number | undefined;
      for (const row of observations) {
        if (row.source === 'live' && row.lastRefreshedAt !== undefined)
          refreshedAt = Math.max(refreshedAt ?? row.lastRefreshedAt, row.lastRefreshedAt);
      }
      const builtInEntries =
        scope === 'connected' && keyedProviders.size === 0
          ? []
          : projectPublishedBuiltInModels({
              presentation: 'picker',
              roster,
              observations,
              providerSlug,
              keyedProviders,
              prices: buildUserPricing({ rows: observations, providerSlug }),
              endpointBaseIdentity: params.providers.endpointBaseIdentity,
              now,
            }).filter((entry) => scope === 'all' || entry.unavailableReason !== 'no-key');
      const reviewed = readReviewedModelChoices(
        params.db,
        params.providers,
        now,
        scope === 'connected',
        roster,
        params.requiresVerifiedPricing?.() === true,
      );
      for (const entry of reviewed) {
        if (entry.observedAt !== undefined)
          refreshedAt = Math.max(refreshedAt ?? entry.observedAt, entry.observedAt);
      }
      const preferenceByKey = new Map(
        preferences.list().map((row) => [modelPickerPreferenceIdentity(row), row]),
      );
      const entries = [...builtInEntries, ...reviewed].map((entry): ModelPickerEntry => {
        const saved = preferenceByKey.get(modelPickerPreferenceIdentity(keyOf(entry)));
        if (saved === undefined) return entry;
        return {
          ...entry,
          favorite: saved.favorite,
          hidden: saved.hidden,
          ...(saved.alias === null || containsCredentialText(saved.alias)
            ? {}
            : { alias: saved.alias }),
          ...(saved.lastSelectedAt === null ? {} : { lastSelectedAt: saved.lastSelectedAt }),
        };
      });
      return { entries, refreshedAt };
    },
    changePreference: (entry, patch) => {
      workOwner?.assertAdmitting();
      if (containsCredentialText(patch.alias)) return 'invalid';
      return preferences.change(keyOf(entry), patch);
    },
    refreshIfStale: (popupSignal) =>
      retain(async () => {
        const signal = refreshSignal(popupSignal);
        const native = await refreshService.refreshIfStale({ signal });
        if (signal.aborted) return native;
        const reviewed = await params.providers.refreshReviewedModels?.(
          params.db,
          params.now,
          signal,
          workOwner?.work,
          true,
        );
        if (reviewed === undefined || reviewed.length === 0) return native;
        return { providers: [...(native?.providers ?? []), ...reviewed] };
      }),
    refreshNative: (provider, signal) =>
      retain(() =>
        refreshService.refresh({ providers: [provider], signal: refreshSignal(signal) }),
      ),
    refresh: (popupSignal) =>
      retain(async () => {
        const signal = refreshSignal(popupSignal);
        signal.throwIfAborted();
        // Each service bounds its own batch. Joining native work first keeps the same cap
        // across both stores and avoids leaving a discovery alive after cancellation.
        const native = await refreshService.refresh({ signal });
        signal.throwIfAborted();
        const reviewed = await params.providers.refreshReviewedModels?.(
          params.db,
          params.now,
          signal,
          workOwner?.work,
        );
        return { providers: [...native.providers, ...(reviewed ?? [])] };
      }),
  };
}
