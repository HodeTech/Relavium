import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import {
  createSignedCatalogStore,
  openReadOnlyClient,
  isOwnedStorageFailure,
  SignedCatalogStateError,
  type Db,
  type ModelCatalogListing,
} from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import {
  acceptedTiers,
  catalogModel,
  collapseAliasDatedPinPairs,
  evaluateModelOperation,
  type ModelPricing,
  type ProviderId,
} from '@relavium/llm';
import {
  isBuiltInLlmProviderId,
  nativeProtocols,
  type BuiltInLlmProviderId,
} from '@relavium/shared';
import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';

import { CLI_VERSION } from '../version.js';
import { containsProviderCredentialText } from '../providers/definition-text-safety.js';
import { isWithdrawn } from '../providers/catalog-route-scope.js';
import { permitsCatalogDeployment } from '../providers/catalog-model-qualification.js';
import { prepareProviderRouteReview, previewProviderRoute } from '../providers/route-preview.js';
import { isProviderModelRetired } from '../providers/model-lifecycle.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';
import { NATIVE_WIRE } from './native-provider-metadata.js';
import { nativeToolRestriction } from './native-tool-availability.js';
import type { ModelPickerEntry } from './model-catalog-view.js';
import {
  catalogUptimeMs,
  readCatalogExecutionAuthority,
  STRICT_CATALOG_AGE_MS,
} from './signed-catalog/catalog-install.js';
import { catalogChannelProfile } from './signed-catalog/catalog-profile.js';
import {
  bundledProviderDefinitions,
  filterSetup,
  bundledToolQualification,
} from './signed-catalog/setup-proposals.js';
import { CatalogWireError } from './signed-catalog/wire-json.js';

type PublishedModel = NonNullable<ProviderDefinitionV1['models']>[number];
type PublishedTariff = {
  readonly schedule?: import('../providers/route-spending.js').ReviewedModelPrice['schedule'];
  readonly label: string;
  readonly unit: string;
  readonly effectiveFrom: string;
};

export interface PublishedModelRoster {
  readonly packaged?: true;
  readonly unavailable?: true;
  readonly nativeDefinitions?: readonly ProviderDefinitionV1[];
  readonly permitsNative?: (provider: string, model: string) => boolean;
  readonly permitsSupplement?: (provider: string, route: string, model: string) => boolean;
  readonly hasToolQualification?: (deployment: string) => boolean;
  readonly tariff?: (
    definition: ProviderDefinitionV1,
    model: PublishedModel,
  ) => PublishedTariff | undefined;
  readonly definitions: readonly ProviderDefinitionV1[];
  readonly catalogProviderIds: ReadonlySet<string>;
  readonly recipients?: readonly ProviderDefinitionV1[];
}

function publishedRoster(
  packaged: readonly ProviderDefinitionV1[],
  source: readonly ProviderDefinitionV1[],
  revocations: readonly { readonly kind: string; readonly id: string }[] = [],
  activeProviders: readonly ProviderDefinitionV1[] = [],
  savedCatalogIds: readonly string[] = [],
  hasToolQualification?: (deployment: string) => boolean,
): PublishedModelRoster {
  const revoked = new Set(revocations.map(({ kind, id }) => kind + ':' + id));
  return {
    ...(hasToolQualification === undefined ? {} : { hasToolQualification }),
    permitsNative: (provider, model) =>
      !revoked.has('provider:' + provider) &&
      !revoked.has('route:' + provider + '/default') &&
      !revoked.has('model:' + catalogDeploymentId(provider, 'default', model)),
    recipients: [...packaged, ...source, ...activeProviders],
    // Keep identities that are withdrawn or missing from a current generation catalog-owned.
    catalogProviderIds: new Set([
      ...packaged.map(({ id }) => id),
      ...source.map(({ id }) => id),
      ...activeProviders.map(({ id }) => id),
      ...savedCatalogIds,
    ]),
    definitions: source
      .filter(
        (definition) =>
          !revoked.has('provider:' + definition.id) && !containsProviderCredentialText(definition),
      )
      .map((definition) => filterSetup(definition, revoked)),
  };
}

export function readPublishedModelRoster(
  db: Db | undefined,
  directory: string | undefined,
  now: number,
): PublishedModelRoster {
  const packaged = bundledProviderDefinitions();
  const profile = catalogChannelProfile('stable');
  if (db === undefined)
    return {
      ...(profile === undefined || profile.setupOnly ? { packaged: true as const } : {}),
      definitions: packaged,
      catalogProviderIds: new Set(packaged.map(({ id }) => id)),
      hasToolQualification: bundledToolQualification,
    };
  let savedCatalogIds: readonly string[] = [];
  try {
    savedCatalogIds = createProviderDraftStore(db).catalogManagedIds();
  } catch (cause) {
    if (!(cause instanceof ProviderDraftStorageError) && !isOwnedStorageFailure(cause)) throw cause;
  }
  if (profile === undefined || directory === undefined)
    return {
      packaged: true,
      definitions: packaged,
      hasToolQualification: bundledToolQualification,
      catalogProviderIds: new Set([...packaged.map(({ id }) => id), ...savedCatalogIds]),
    };
  try {
    const trust = readCatalogExecutionAuthority({
      directory: join(directory, 'catalog-objects'),
      store: createSignedCatalogStore(db),
      policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
      now: () => now,
      uptimeMs: catalogUptimeMs,
      signal: new AbortController().signal,
    });
    if (trust === undefined && profile.setupOnly)
      return {
        packaged: true,
        definitions: packaged,
        hasToolQualification: bundledToolQualification,
        catalogProviderIds: new Set([...packaged.map(({ id }) => id), ...savedCatalogIds]),
      };
    const local = trust === undefined || trust.useBundledSetup;
    const roster = publishedRoster(
      packaged,
      local ? packaged : (trust.selected?.providerDefinitions ?? []),
      trust?.revocations,
      trust?.active?.providerDefinitions,
      savedCatalogIds,
      local ? bundledToolQualification : trust.selected?.hasToolQualification,
    );
    if (profile.setupOnly && trust !== undefined) {
      if (trust.executionBlocked) return { ...roster, unavailable: true };
      return {
        ...roster,
        // A setup-only generation cannot replace the native inventory. The
        // verified withdrawals still apply to both default and named routes.
        nativeDefinitions: publishedRoster(packaged, packaged, trust.revocations).definitions,
        permitsSupplement: (provider, route, model) => !isWithdrawn(trust, provider, route, model),
      };
    }
    if (
      trust?.active === undefined ||
      trust.selected === undefined ||
      now - trust.active.admittedAt > STRICT_CATALOG_AGE_MS
    )
      return roster;
    const { active, selected } = trust;
    const store = createSignedCatalogStore(db);
    return {
      ...roster,
      tariff: (definition, model) => {
        const routeId = model.route ?? 'default';
        const route = previewProviderRoute(definition, routeId);
        if (route === undefined) return undefined;
        const deployment = catalogDeploymentId(definition.id, routeId, model.id);
        if (!selected.hasRoute(route.routeKey, deployment)) return undefined;
        let effective: ReturnType<typeof store.price>;
        try {
          effective = store.price(active.manifest.channel, deployment, route.routeKey, now);
        } catch (cause) {
          // Price projection runs later, outside the roster read transaction.
          // Never substitute an unverified price or discard an otherwise valid model.
          if (cause instanceof SignedCatalogStateError || isOwnedStorageFailure(cause))
            return undefined;
          throw cause;
        }
        if (
          effective === undefined ||
          effective.manifestSha256 !== active.manifest.manifestSha256 ||
          !active.hasCandidate(route.routeKey, deployment, effective.candidateSha256) ||
          (effective.kind === 'review' && effective.enforceable !== true)
        )
          return undefined;
        const rate = effective.price;
        if (rate === undefined) return undefined;
        const input = rate.rates.find(({ meter }) => meter === 'input_tokens');
        const output = rate.rates.find(({ meter }) => meter === 'output_tokens');
        return {
          label:
            input?.per === 1_000_000 && output?.per === 1_000_000
              ? `${input.amount} / ${output.amount} ${rate.unit} per 1M · signed catalog`
              : `${rate.unit} schedule · signed catalog`,
          unit: rate.unit,
          schedule: {
            unit: rate.unit,
            rates: rate.rates,
            contextTiers: rate.contextTiers,
            ...(rate.timeRules?.length ? { timeRules: rate.timeRules } : {}),
          },
          effectiveFrom: rate.effectiveFrom,
        };
      },
    };
  } catch (cause) {
    if (
      cause instanceof CatalogWireError ||
      cause instanceof SignedCatalogStateError ||
      isOwnedStorageFailure(cause)
    )
      return { ...publishedRoster(packaged, [], [], [], savedCatalogIds), unavailable: true };
    throw cause;
  }
}

/** Offline inspection of the same roster used by both model lists. */
export function readInstalledModelRoster(directory: string, now: number): PublishedModelRoster {
  const path = join(directory, 'history.db');
  const state = lstatSync(path, { throwIfNoEntry: false });
  if (state === undefined) return readPublishedModelRoster(undefined, directory, now);
  if (!state.isFile())
    return { ...publishedRoster(bundledProviderDefinitions(), []), unavailable: true };
  try {
    const reader = openReadOnlyClient(path);
    try {
      return readPublishedModelRoster(reader.db, directory, now);
    } finally {
      reader.sqlite.close();
    }
  } catch (cause) {
    if (isOwnedStorageFailure(cause))
      return { ...publishedRoster(bundledProviderDefinitions(), []), unavailable: true };
    throw cause;
  }
}

export function publishedRouteModelIds(
  roster: PublishedModelRoster,
  provider: string,
  route: string,
  routeKey?: string,
): ReadonlySet<string> | undefined {
  if (!roster.catalogProviderIds.has(provider)) return undefined;
  const definition = roster.definitions.find(({ id }) => id === provider);
  if (
    routeKey !== undefined &&
    (definition === undefined || previewProviderRoute(definition, route)?.routeKey !== routeKey)
  )
    return new Set<string>();
  return new Set(
    definition?.models?.filter((model) => (model.route ?? 'default') === route).map(({ id }) => id),
  );
}

/** New catalog-backed execution needs the publishing deployment's current stream qualification.
 * Account discovery and display use the separate roster membership operation. Local connections
 * retain their operator-reviewed declarations. */
export function permitsPublishedRouteModel(
  roster: PublishedModelRoster,
  definition: ProviderDefinitionV1,
  route: string,
  model: string,
  now: number = Date.now(),
  interactive = false,
): boolean {
  if (!roster.catalogProviderIds.has(definition.id)) return true;
  const published = roster.definitions.find(({ id }) => id === definition.id);
  return permitsCatalogDeployment(published, definition, route, model, now, interactive);
}

interface PublishedBuiltInInput {
  readonly connectedOnly?: boolean;
  readonly presentation?: 'picker' | 'inventory';
  readonly roster: PublishedModelRoster;
  readonly observations: readonly ModelCatalogListing[];
  readonly invocation?: ReadonlyMap<string, { checkedAt: number; ids: ReadonlySet<string> }>;
  readonly providerSlug: (id: string) => string;
  readonly keyedProviders?: ReadonlySet<ProviderId>;
  readonly prices?: ReadonlyMap<string, ModelPricing>;
  readonly endpointBaseIdentity?: ((id: ProviderId) => string | undefined) | undefined;
  readonly now: number;
}

export function nativeApiFacts(
  provider: BuiltInLlmProviderId,
  model: string,
  destination: 'official' | 'other' | 'unchecked',
) {
  const protocol = nativeProtocols[provider];
  const nativeApi = {
    'openai-chat': 'Chat Completions',
    'anthropic-messages': 'Messages',
    gemini: 'Generate Content',
  }[protocol];
  const restriction = nativeToolRestriction(provider, model, protocol, destination !== 'other');
  return {
    nativeApi,
    ...(restriction === undefined
      ? {}
      : {
          toolRestriction:
            destination === 'unchecked' ? 'Official endpoint only · ' + restriction : restriction,
        }),
  };
}

/** The native selector cannot bind a named route or change the adapter's protocol. */
function matchesNativeEndpoint(
  definition: ProviderDefinitionV1,
  provider: BuiltInLlmProviderId,
  endpoint: string | undefined,
): boolean {
  if (endpoint === undefined) return false;
  const route = prepareProviderRouteReview(definition, 'default');
  const wire = NATIVE_WIRE[provider];
  if (
    route === undefined ||
    route.protocol !== nativeProtocols[provider] ||
    route.authMode !== wire.auth
  )
    return false;
  const base = new URL(endpoint);
  const published = new URL(route.target);
  return (
    published.origin === base.origin &&
    published.pathname.replace(/\/$/u, '') === base.pathname.replace(/\/$/u, '') + wire.path
  );
}

// Display only. relavium-catalog at 3d7f957a95da8d5403afcacb0d353d2a87e530c4,
// curation/models/anthropic/{id}.toml and each limits.context_evidence_ref,
// dated 2026-12-17. Remove as signed setup supplies the missing facts.
const anthropicMillionTokenReferences = new Set([
  'claude-fable-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
  'claude-haiku-5-5',
  'claude-opus-5',
  'claude-opus-5-5',
  'claude-sonnet-5',
  'claude-sonnet-5-5',
]);

/** Project published model facts. The native cache can confirm an ID was seen, but has no complete account marker. */
export function projectPublishedBuiltInModels(
  input: PublishedBuiltInInput,
): readonly ModelPickerEntry[] {
  const seenAt = new Map<string, number>();
  for (const [provider, snapshot] of input.invocation ?? []) {
    for (const model of snapshot.ids)
      seenAt.set(modelIdentity(provider, model), snapshot.checkedAt);
  }
  const hidden = new Set<string>();
  for (const row of input.observations) {
    const identity = modelIdentity(input.providerSlug(row.providerId), row.modelId);
    if (!row.visible) hidden.add(identity);
    if (row.source === 'live' && row.lastRefreshedAt !== undefined)
      seenAt.set(identity, Math.max(row.lastRefreshedAt, seenAt.get(identity) ?? 0));
  }

  const entries: ModelPickerEntry[] = [];
  let collapsePins = false;
  for (const definition of input.roster.nativeDefinitions ?? input.roster.definitions) {
    const provider = definition.id;
    if (!isBuiltInLlmProviderId(provider)) continue;
    const keyed = input.keyedProviders?.has(provider) ?? true;
    // Alias suppression is provider-local. Skip only entire unconnected
    // providers, never individual pins or hidden rows within one.
    if (input.connectedOnly && !keyed) continue;
    const endpoint = input.endpointBaseIdentity?.(provider);
    const matchesEndpoint = matchesNativeEndpoint(definition, provider, endpoint);
    if (provider === 'anthropic' && input.presentation === 'picker' && endpoint !== undefined)
      collapsePins = true;
    const seen = new Set<string>();
    const models = definition.models ?? [];
    const nativeDefaults = new Set(
      models.filter(({ route }) => route === undefined || route === 'default').map(({ id }) => id),
    );
    for (const model of models) {
      const id = model.id;
      // A named listing can still run through the native default adapter.
      if (input.roster.permitsNative?.(provider, id) === false) continue;
      const identity = modelIdentity(provider, id);
      if (model.route !== undefined && model.route !== 'default' && nativeDefaults.has(id))
        continue;
      if (seen.has(id) || isProviderModelRetired(model, input.now)) continue;
      seen.add(id);
      const price = input.prices?.get(id);
      const override = price?.provider === provider ? price : undefined;
      const exactNativeRoute = matchesEndpoint && (model.route ?? 'default') === 'default';
      const tariff =
        override === undefined && input.roster.tariff !== undefined && exactNativeRoute
          ? input.roster.tariff(definition, model)
          : undefined;
      const nativeModel = catalogModel(id, provider);
      // Existing built-in adapters have their own qualified model inventory. A new
      // named-only deployment cannot make an unrecognized model native-callable.
      const nativeSupported =
        model.kind === 'chat' && (nativeModel !== undefined || exactNativeRoute);
      const observedAt = keyed ? seenAt.get(identity) : undefined;
      const destination =
        input.endpointBaseIdentity === undefined
          ? 'unchecked'
          : endpoint === undefined
            ? 'other'
            : 'official';
      const native = nativeApiFacts(provider, id, destination);
      const decision = evaluateModelOperation({
        provider,
        model,
        route: 'default',
        now: input.now,
        consumer: 'chat',
        installed: {
          consumer: 'chat',
          activation: 'existing',
          protocol: nativeProtocols[provider],
          qualified: nativeSupported,
          effortTiers: [...acceptedTiers(provider, nativeModel?.reasoning)],
          tools:
            endpoint !== undefined && nativeModel?.requestCapabilities?.toolCall === false
              ? false
              : model.capabilities?.tools,
          vision:
            endpoint !== undefined && nativeModel?.requestCapabilities?.attachment === false
              ? false
              : model.capabilities?.vision,
        },
        target: {
          kind: 'native',
          destination,
          context: nativeModel?.contextWindowTokens,
          output: nativeModel?.maxOutputTokens,
        },
        connection: keyed ? 'connected' : 'missing',
        prices:
          override !== undefined
            ? [{ kind: 'metered', selectable: true, unit: 'USD', source: 'operator' }]
            : tariff === undefined
              ? []
              : [{ kind: 'metered', selectable: true, unit: tariff.unit, source: 'catalog' }],
        requiresUsdRate: false,
        requiresStreaming: false,
      });
      const features = (['reasoning', 'tools', 'vision'] as const).filter(
        (feature) => decision.capabilities[feature] === true,
      );
      // This surface reports published bounds. An adapter ceiling alone must not
      // manufacture a missing publication field, particularly for custom URLs.
      const context =
        model.limits?.context_tokens === undefined ? undefined : decision.limits.context;
      const output =
        model.limits?.max_output_tokens === undefined ? undefined : decision.limits.output;
      // A coincidentally equal native ceiling does not verify a named deployment.
      const verifiedWindow = exactNativeRoute;
      entries.push({
        modelId: id,
        provider,
        ...native,
        catalogRouteId: model.route ?? 'default',
        ...(input.presentation === 'picker' && !verifiedWindow
          ? { unverifiedWindow: true as const }
          : {}),
        ...(input.presentation === 'picker' &&
        provider === 'anthropic' &&
        exactNativeRoute &&
        model.limits?.context_tokens === undefined &&
        anthropicMillionTokenReferences.has(id)
          ? { catalogContextReference: 1_000_000 }
          : {}),
        displayName: sanitizeUntrustedInline(model.name ?? id),
        ...(context === undefined ? {} : { contextWindowTokens: context }),
        ...(output === undefined ? {} : { maxOutputTokens: output }),
        ...(override === undefined
          ? {
              ...(tariff
                ? {
                    verifiedUsd: tariff.unit === 'USD',
                    ...(tariff.schedule ? { schedule: tariff.schedule } : {}),
                  }
                : {}),
              effectiveRateLabel: tariff?.label ?? 'No verified catalog tariff for this connection',
            }
          : { pricing: override }),
        ...(tariff === undefined ? {} : { rateEffectiveFrom: tariff.effectiveFrom }),
        pricingSource: override !== undefined ? 'user' : tariff === undefined ? 'none' : 'catalog',
        priceKnown: decision.price.known,
        ...(model.capabilities?.prompt_cache === undefined
          ? {}
          : { promptCacheSupported: model.capabilities.prompt_cache }),
        ...(observedAt === undefined ? {} : { observedAt }),
        available: decision.reason === undefined,
        ...(keyed ? {} : { unavailableReason: 'no-key' }),
        ...(nativeSupported ? {} : { connectionStatus: 'unsupported' }),
        deprecated: decision.lifecycle === 'deprecated',
        features,
        effortTiers: decision.controls.effortTiers,
      });
    }
  }
  // Removing a hidden rolling alias must not reveal its dated pin.
  const rows = collapsePins ? collapseAliasDatedPinPairs(entries) : entries;
  return rows.filter(({ provider, modelId }) => !hidden.has(modelIdentity(provider, modelId)));
}

function modelIdentity(provider: string, model: string): string {
  return provider + '/' + model;
}
