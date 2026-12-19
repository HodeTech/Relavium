import { hasRouteEnvironmentCredential } from './route-credential.js';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { join } from 'node:path';

import {
  createProviderObservationStore,
  createSignedCatalogTrustReader,
  isOwnedStorageFailure,
  openReadOnlyClient,
  RoutePriceOverrideError,
  type Db,
  type EgressWorkOptions,
  type ProviderObservationKey,
  type TxDb,
} from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import type { LlmProvider, ProviderId } from '@relavium/llm';
import {
  CustomProviderIdentitySchema,
  UpstreamModelIdSchema,
  resolveProviderProfile,
  type ReviewedModelDeployment,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';

import {
  permitsPublishedRouteModel,
  readPublishedModelRoster,
  type PublishedModelRoster,
} from '../engine/published-model-roster.js';
import {
  bundledProviderSetup,
  bundledToolQualification,
} from '../engine/signed-catalog/setup-proposals.js';
import {
  catalogUptimeMs,
  readCatalogExecutionAuthority,
} from '../engine/signed-catalog/catalog-install.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { CatalogWireError } from '../engine/signed-catalog/wire-json.js';
import { CLI_VERSION } from '../version.js';
import { globalConfigDir } from '../config/paths.js';
import type { RefreshProviderResult } from '../engine/model-refresh.js';
import { prepareReviewedProviderRegistry, reviewedAccountTargets } from './connection-inventory.js';
import { reviewedInventory } from './reviewed-inventory.js';
import { MAX_CONCURRENT_ACCOUNT_CHECKS } from './route-discovery.js';
import { refreshReviewedProviderModels } from './reviewed-model-refresh.js';
import { reviewedModelEffortTiers } from './route-adapter.js';
import { isProviderModelRetired } from './model-lifecycle.js';
import {
  admitProviderRoute,
  ProviderRouteAdmissionError,
  type AdmittedProviderRoute,
} from './approved-route.js';
import { bundledFeatures } from '../engine/signed-catalog/setup-proposals.js';
import {
  packagedChat,
  permitsCatalogDeployment,
  tryStreaming,
} from './catalog-model-qualification.js';
import { catalogModelTools } from './catalog-model-tools.js';
import {
  createGovernedRouteAdapter,
  readRouteAccountLimits,
  reviewedModelRateReader,
  type ReviewedModelPrice,
} from './route-spending.js';

export interface ReviewedRouteInspection extends ProviderObservationKey {
  readonly routeKey: string;
  readonly draftRevision: number;
  readonly definitionSha256: string;
}

function projectRouteInspection(
  connection: ReturnType<typeof openReviewedRoute>,
): ReviewedRouteInspection {
  return {
    providerUuid: connection.providerUuid,
    routeId: connection.route.route,
    routeKey: connection.routeKey,
    draftRevision: connection.draftRevision,
    definitionSha256: connection.definitionSha256,
    approvalRevision: connection.approvalRevision,
    bindingRevision: connection.keyBindingRevision ?? 0,
  };
}

export interface ReviewedModelResolverOptions {
  readonly home: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly bindingPolicy?: string;
  readonly ownerScope?: string;
  readonly interactiveChat?: boolean;
  /** Run and resume commands can use their own approved catalog deployment (ADR-0239). */
  readonly workflow?: boolean;
}

export function reviewedRouteOptions(
  home: string,
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): Omit<ReviewedModelResolverOptions, 'env'> {
  const policy = env['RELAVIUM_PROVIDER_BINDING_POLICY'];
  return { home, cwd, ...(policy === undefined || policy === '' ? {} : { bindingPolicy: policy }) };
}

function openReviewedRoute(
  options: ReviewedModelResolverOptions,
  directory: string,
  provider: ProviderId,
  route: string,
  operation: 'generate' | 'discover' = 'generate',
  now?: () => number,
) {
  return admitProviderRoute(
    {
      ...options,
      directory,
      provider,
      route,
      operation,
      ...(options.bindingPolicy === undefined ? {} : { policyFile: options.bindingPolicy }),
    },
    now === undefined ? {} : { now },
  );
}

function readRegistry<T>(directory: string, read: (db: Db) => T): T {
  const opened = openReadOnlyClient(join(directory, 'history.db'));
  try {
    return read(opened.db);
  } finally {
    opened.sqlite.close();
  }
}

function canUsePublishedToolQualification(connection: AdmittedProviderRoute): boolean {
  return (
    connection.catalogManaged === true &&
    connection.credentialSource === 'keychain' &&
    connection.policyAuthority === undefined
  );
}

function isToolRoundTrip(
  lookup: PublishedModelRoster['hasToolQualification'],
  provider: ProviderId,
  route: string,
  model: string,
): boolean {
  return lookup?.(catalogDeploymentId(provider, route, model)) === true;
}

function modelTools(
  connection: AdmittedProviderRoute,
  model: string,
  published: ProviderDefinitionV1 | undefined,
  now: number,
  roundTripVerified: boolean,
  catalogAttempt: boolean,
) {
  const { route } = connection.route;
  const matches = ({ id, route: name = 'default' }: { id: string; route?: string | undefined }) =>
    id === model && name === route;
  const declared = connection.definition.models?.find(matches);
  if (!canUsePublishedToolQualification(connection)) return declared?.capabilities?.tools;
  if (published === undefined) return undefined;
  return catalogModelTools(
    connection.definition,
    published,
    declared,
    published.models?.find(matches),
    route,
    now,
    roundTripVerified,
    catalogAttempt,
  );
}

function assertPublishedTools(
  transaction: TxDb,
  connection: AdmittedProviderRoute,
  directory: string,
  model: string,
  signal: AbortSignal,
  catalogAttempt: boolean,
) {
  const { provider, route } = connection.route;
  const now = Date.now();
  const profile = catalogChannelProfile('stable');
  try {
    const trust =
      profile === undefined
        ? undefined
        : readCatalogExecutionAuthority(
            {
              directory: join(directory, 'catalog-objects'),
              store: createSignedCatalogTrustReader(transaction),
              policy: { ...profile, clientVersion: profile.clientVersion ?? CLI_VERSION },
              now: () => now,
              uptimeMs: catalogUptimeMs,
              signal,
            },
            true,
          );
    const deployment = catalogDeploymentId(provider, route, model);
    const packaged = trust === undefined || trust.useBundledSetup;
    const published = packaged
      ? bundledProviderSetup(provider)
      : trust.selected?.providerDefinitions.find(({ id }) => id === provider);
    const roundTrip = packaged
      ? bundledToolQualification(deployment)
      : trust.selected?.hasToolQualification(deployment) === true;
    if (
      modelTools(connection, model, published, now, roundTrip, catalogAttempt) === true &&
      (trust === undefined ||
        ((packaged || trust.selected?.hasRoute(connection.routeKey, deployment) === true) &&
          !trust.revocations.some(({ kind, id }) =>
            kind === 'provider'
              ? id === provider
              : kind === 'route'
                ? id === provider + '/' + route
                : id === deployment,
          )))
    )
      return;
  } catch (error) {
    if (!(error instanceof CatalogWireError)) throw error;
  }
  throw new ProviderRouteAdmissionError('route_changed');
}

function withPublishedToolQualification(
  connection: AdmittedProviderRoute,
  directory: string,
  model: string,
  tools: boolean,
  catalogAttempt: boolean,
): AdmittedProviderRoute {
  if (!canUsePublishedToolQualification(connection)) return connection;
  const { route } = connection.route;
  return {
    ...connection,
    definition: {
      ...connection.definition,
      models:
        connection.definition.models?.map((entry) =>
          entry.id === model && (entry.route ?? 'default') === route
            ? {
                ...entry,
                capabilities: {
                  ...(catalogAttempt ? tryStreaming(entry) : entry).capabilities,
                  tools,
                },
              }
            : entry,
        ) ?? [],
    },
    startConnection: (signal, start, assertDeployment) =>
      connection.startConnection(signal, start, (transaction, writer) => {
        assertDeployment?.(transaction, writer);
        if (tools)
          assertPublishedTools(transaction, connection, directory, model, signal, catalogAttempt);
      }),
  };
}

/** Resolve a unique declared deployment without sampling a key. */
export function createReviewedModelResolver(options: ReviewedModelResolverOptions) {
  const directory = globalConfigDir(options.home);
  const allowAttempts = options.interactiveChat === true || options.workflow === true;
  const ownerScopeSha256 = createHash('sha256')
    .update(JSON.stringify(['reviewed-model-owner-v1', options.ownerScope ?? randomUUID()]), 'utf8')
    .digest('hex');
  const cache = new Map<
    string,
    {
      readonly adapter: LlmProvider;
      readonly observe: (signal: AbortSignal) => Promise<void>;
      readonly observed: () => boolean;
      readonly assertCurrent: (
        signal: AbortSignal,
        published: ProviderDefinitionV1 | undefined,
        roundTrip: boolean,
      ) => void;
    }
  >();
  const declaredRoutes = (provider: ProviderId, model: string) =>
    readRegistry(directory, (db) => {
      const draft = createProviderDraftStore(db).get(provider);
      if (draft === undefined)
        return { routes: [], published: undefined, toolQualification: undefined };
      const now = Date.now();
      // Admission separately verifies any name collision. Operator-owned routes
      // must never acquire a public account listing, tool proof or deployment.
      const roster =
        draft.origin === 'operator' ? undefined : readPublishedModelRoster(db, directory, now);
      const routes = (draft.definition.models ?? [])
        .filter((item) => item.id === model)
        .map(({ route }) => route ?? 'default')
        .filter(
          (route) =>
            roster === undefined ||
            permitsPublishedRouteModel(roster, draft.definition, route, model, now, allowAttempts),
        );
      return {
        routes,
        published: roster?.definitions.find(({ id }) => id === provider),
        toolQualification: roster?.hasToolQualification,
      };
    });
  const resolve = (
    provider: ProviderId,
    model: string | undefined,
    selected?: ReviewedModelDeployment,
  ): LlmProvider | undefined => {
    if (
      !CustomProviderIdentitySchema.safeParse(provider).success ||
      !UpstreamModelIdSchema.safeParse(model).success ||
      model === undefined
    )
      return undefined;
    if (selected !== undefined && (selected.provider !== provider || selected.model !== model))
      return undefined;
    let candidates: ReturnType<typeof declaredRoutes>;
    try {
      candidates = declaredRoutes(provider, model);
    } catch (error) {
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        return undefined;
      throw error;
    }
    const { routes: declared, published, toolQualification } = candidates;
    const route =
      selected === undefined
        ? declared.length === 1
          ? declared[0]
          : undefined
        : declared.includes(selected.route)
          ? selected.route
          : undefined;
    if (route === undefined) return undefined;
    const roundTrip = isToolRoundTrip(toolQualification, provider, route, model);
    const key = JSON.stringify([provider, route, model, selected?.routeKey]);
    const saved = cache.get(key);
    if (saved !== undefined) {
      try {
        saved.assertCurrent(new AbortController().signal, published, roundTrip);
        return saved.adapter;
      } catch (error) {
        if (!(error instanceof ProviderRouteAdmissionError)) throw error;
        cache.delete(key);
      }
    }
    try {
      const approved = openReviewedRoute(options, directory, provider, route);
      if (selected !== undefined && selected.routeKey !== approved.routeKey) return undefined;
      const account = readRegistry(directory, (db) =>
        readRouteAccountLimits(db, approved, model, published !== undefined),
      );
      if (account.excluded) return undefined;
      const catalogAttempt =
        allowAttempts && canUsePublishedToolQualification(approved) && packagedChat(published);
      const entry = published?.models?.find(
        (item) => item.id === model && (item.route ?? 'default') === route,
      );
      if (
        entry !== undefined &&
        (entry.capabilities?.streaming !== true ||
          entry.limits?.context_tokens === undefined ||
          entry.limits.max_output_tokens === undefined) &&
        !catalogAttempt
      )
        return undefined;
      const tools =
        modelTools(approved, model, published, Date.now(), roundTrip, catalogAttempt) === true;
      const connection = withPublishedToolQualification(
        approved,
        directory,
        model,
        tools,
        catalogAttempt,
      );
      const facts =
        catalogAttempt &&
        permitsCatalogDeployment(published, approved.definition, route, model, Date.now(), true)
          ? bundledFeatures(provider, route, model)
          : undefined;
      const adapter = createGovernedRouteAdapter(connection, model, {
        ...(facts ? { facts, workflowOnly: options.interactiveChat !== true } : {}),
        ...(catalogAttempt &&
        (entry?.capabilities?.streaming !== true ||
          entry.limits?.context_tokens === undefined ||
          entry.limits.max_output_tokens === undefined)
          ? { attemptRequired: 'all' as const }
          : catalogAttempt && tools && !roundTrip
            ? { attemptRequired: 'tools' as const }
            : {}),
        directory,
        ownerScopeSha256,
      });
      if (adapter !== undefined) {
        const declaration = connection.definition.models?.find(
          (item) => item.id === model && (item.route ?? 'default') === route,
        );
        cache.set(key, {
          adapter,
          observe: async (signal) => {
            await connection.readCredential?.(signal);
          },
          observed: () => connection.assertAccountCurrent?.() !== 'pending',
          assertCurrent: (signal, current, currentRoundTrip) => {
            connection.assertCurrent(signal);
            if (
              packagedChat(published) !== packagedChat(current) ||
              currentRoundTrip !== roundTrip ||
              !isDeepStrictEqual(
                current?.models?.find(
                  (item) => item.id === model && (item.route ?? 'default') === route,
                ),
                entry,
              )
            )
              throw new ProviderRouteAdmissionError('route_changed');
            if (
              !isDeepStrictEqual(
                readRegistry(directory, (db) =>
                  readRouteAccountLimits(db, approved, model, current !== undefined),
                ),
                account,
              )
            )
              throw new ProviderRouteAdmissionError('route_changed');
            if (
              canUsePublishedToolQualification(approved) &&
              (modelTools(
                approved,
                model,
                current,
                Date.now(),
                currentRoundTrip,
                catalogAttempt,
              ) ===
                true) !==
                tools
            )
              throw new ProviderRouteAdmissionError('route_changed');
            if (declaration !== undefined && isProviderModelRetired(declaration, Date.now()))
              throw new ProviderRouteAdmissionError('model_retired');
          },
        });
      }
      return adapter;
    } catch (error) {
      if (
        error instanceof ProviderRouteAdmissionError ||
        error instanceof ProviderDraftStorageError ||
        error instanceof RoutePriceOverrideError ||
        isOwnedStorageFailure(error)
      )
        return undefined;
      throw error;
    }
  };
  const inspectRoute = (
    provider: ProviderId,
    route: string,
  ):
    | (ReviewedRouteInspection & {
        readonly modelPrices: (db: Db, now: number) => (model: string) => ReviewedModelPrice;
        readonly catalogToolQualification: boolean;
      })
    | undefined => {
    try {
      const connection = openReviewedRoute(options, directory, provider, route);
      if (
        connection.credentialSource === 'environment' &&
        !hasRouteEnvironmentCredential(options.env, provider, route, connection.routeKey)
      )
        return undefined;
      return {
        ...projectRouteInspection(connection),
        catalogToolQualification: canUsePublishedToolQualification(connection),
        modelPrices: (db, now) => reviewedModelRateReader(connection, db, directory, now),
      };
    } catch (error) {
      if (
        error instanceof ProviderRouteAdmissionError ||
        error instanceof ProviderDraftStorageError ||
        isOwnedStorageFailure(error)
      )
        return undefined;
      throw error;
    }
  };
  const inspectDiscovery = (
    provider: ProviderId,
    route: string,
  ): ReviewedRouteInspection | undefined => {
    try {
      const connection = openReviewedRoute(options, directory, provider, route, 'discover');
      if (
        connection.credentialSource === 'environment' &&
        !hasRouteEnvironmentCredential(options.env, provider, route, connection.routeKey)
      )
        return undefined;
      return projectRouteInspection(connection);
    } catch (error) {
      if (
        error instanceof ProviderRouteAdmissionError ||
        error instanceof ProviderDraftStorageError ||
        isOwnedStorageFailure(error)
      )
        return undefined;
      throw error;
    }
  };
  const inspectEffort = (selected: ReviewedModelDeployment) => {
    try {
      const connection = openReviewedRoute(options, directory, selected.provider, selected.route);
      if (
        connection.routeKey !== selected.routeKey ||
        (connection.credentialSource === 'environment' &&
          !hasRouteEnvironmentCredential(
            options.env,
            selected.provider,
            selected.route,
            connection.routeKey,
          ))
      )
        return [];
      const entry = connection.definition.models?.find(
        (model) => model.id === selected.model && (model.route ?? 'default') === selected.route,
      );
      const profile = resolveProviderProfile(connection.definition, selected.route, selected.model);
      if (entry === undefined || profile === undefined || isProviderModelRetired(entry, Date.now()))
        return [];
      const account = readRegistry(directory, (db) =>
        readRouteAccountLimits(db, connection, selected.model, connection.catalogManaged === true),
      );
      if (account.excluded || account.capabilities?.reasoning === false) return [];
      if (!connection.catalogManaged) return reviewedModelEffortTiers(entry, profile);
      const { routes, published } = declaredRoutes(selected.provider, selected.model);
      if (!routes.includes(selected.route) || published === undefined) return [];
      const publishedProfile = resolveProviderProfile(published, selected.route, selected.model);
      const publishedEntry = published.models?.find(
        (model) => model.id === selected.model && (model.route ?? 'default') === selected.route,
      );
      if (publishedEntry === undefined || publishedProfile === undefined) return [];
      const facts =
        allowAttempts &&
        canUsePublishedToolQualification(connection) &&
        packagedChat(published) &&
        permitsCatalogDeployment(
          published,
          connection.definition,
          selected.route,
          selected.model,
          Date.now(),
          true,
        )
          ? bundledFeatures(selected.provider, selected.route, selected.model)
          : undefined;
      const accepted = reviewedModelEffortTiers(entry, profile, facts);
      const publishedTiers = reviewedModelEffortTiers(publishedEntry, publishedProfile, facts);
      return accepted.filter((tier) => publishedTiers.includes(tier));
    } catch (error) {
      if (
        error instanceof ProviderRouteAdmissionError ||
        error instanceof ProviderDraftStorageError ||
        isOwnedStorageFailure(error)
      )
        return [];
      throw error;
    }
  };
  const inspectTools = (selected: ReviewedModelDeployment): boolean | undefined => {
    try {
      const connection = openReviewedRoute(options, directory, selected.provider, selected.route);
      if (connection.routeKey === selected.routeKey) {
        const { published, toolQualification } = declaredRoutes(selected.provider, selected.model);
        const account = readRegistry(directory, (db) =>
          readRouteAccountLimits(db, connection, selected.model, published !== undefined),
        );
        if (account.excluded || account.capabilities?.tools === false) return false;
        return modelTools(
          connection,
          selected.model,
          published,
          Date.now(),
          isToolRoundTrip(toolQualification, selected.provider, selected.route, selected.model),
          allowAttempts,
        );
      }
    } catch (error) {
      if (
        !(error instanceof ProviderRouteAdmissionError) &&
        !(error instanceof ProviderDraftStorageError) &&
        !isOwnedStorageFailure(error)
      )
        throw error;
    }
    return undefined;
  };
  const inspectPrice = (selected: ReviewedModelDeployment) => {
    try {
      const connection = openReviewedRoute(options, directory, selected.provider, selected.route);
      if (
        connection.routeKey !== selected.routeKey ||
        connection.credentialSource === 'environment'
      )
        return undefined;
      const reader = openReadOnlyClient(join(directory, 'history.db'));
      try {
        return reviewedModelRateReader(
          connection,
          reader.db,
          directory,
          Date.now(),
        )(selected.model);
      } finally {
        reader.sqlite.close();
      }
    } catch (error) {
      if (
        error instanceof ProviderRouteAdmissionError ||
        error instanceof ProviderDraftStorageError ||
        error instanceof RoutePriceOverrideError ||
        isOwnedStorageFailure(error)
      )
        return undefined;
      throw error;
    }
  };
  const inspectModel = (
    provider: ProviderId,
    model: string,
  ): ReviewedModelDeployment | undefined => {
    try {
      const { routes } = declaredRoutes(provider, model);
      const route = routes.length === 1 ? routes[0] : undefined;
      if (route === undefined) return undefined;
      const ready = inspectRoute(provider, route);
      return ready === undefined ? undefined : { provider, model, route, routeKey: ready.routeKey };
    } catch (error) {
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        return undefined;
      throw error;
    }
  };
  const refreshReviewedModels = async (
    db: Db,
    now: () => number,
    signal: AbortSignal,
    work?: EgressWorkOptions,
    staleOnly = false,
    beforeListing?: () => void,
  ): Promise<readonly RefreshProviderResult[]> => {
    const preparation = prepareReviewedProviderRegistry(db);
    if (preparation !== undefined) await preparation;
    signal.throwIfAborted();
    const checkedAt = now();
    const targets = reviewedAccountTargets(db, checkedAt, directory);
    if (targets.length === 0) return [];
    const cacheFailure = { status: 'failed', error: 'Could not save the account check.' } as const;
    let routes: { provider: string; route: string }[];
    try {
      const observations = createProviderObservationStore(db);
      observations.assertAvailable();
      const headers = observations.headers(
        staleOnly ? targets.flatMap(({ key }) => (key === undefined ? [] : [key])) : [],
      );
      routes = targets.flatMap(({ provider, route, key }) => {
        const prior = key === undefined ? undefined : headers.get(key);
        return prior !== undefined &&
          checkedAt >= prior.checkedAt &&
          checkedAt - prior.checkedAt < 24 * 60 * 60 * 1000
          ? []
          : [{ provider, route }];
      });
    } catch (error) {
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        return targets.map(({ provider, route }) => ({ provider, route, ...cacheFailure }));
      throw error;
    }
    const refresh = async (
      target: (typeof routes)[number],
    ): Promise<RefreshProviderResult | undefined> => {
      try {
        const { provider, route } = target;
        const connection = openReviewedRoute(options, directory, provider, route, 'discover', now);
        if (connection.credentialSource === 'environment')
          return { ...target, status: 'skipped-no-key' };
        beforeListing?.();
        const { result, superseded } = await refreshReviewedProviderModels(
          db,
          connection,
          now,
          signal,
          work,
          undefined,
          false,
        );
        signal.throwIfAborted();
        if (superseded) return { ...target, status: 'superseded' };
        if (result.kind === 'unsupported') return { ...target, status: 'skipped-unsupported' };
        if (result.kind === 'complete') return { ...target, status: 'refreshed' };
        return {
          ...target,
          status: 'failed',
          ...(result.reason === 'credential_refused' ? { reason: 'credential-refused' } : {}),
        };
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ProviderRouteAdmissionError)
          return { ...target, status: 'failed', reason: 'registration-changed' };
        if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
          return { ...target, ...cacheFailure };
        throw error;
      }
    };
    const results: RefreshProviderResult[] = [];
    for (let at = 0; at < routes.length; at += MAX_CONCURRENT_ACCOUNT_CHECKS) {
      signal.throwIfAborted();
      // Join the batch before unwinding so a sibling cannot retain this database after the popup closes.
      const batch = await Promise.allSettled(
        routes.slice(at, at + MAX_CONCURRENT_ACCOUNT_CHECKS).map(refresh),
      );
      signal.throwIfAborted();
      for (const result of batch) {
        if (result.status === 'rejected') throw result.reason;
        if (result.value !== undefined) results.push(result.value);
      }
    }
    return results;
  };
  return Object.assign(resolve, {
    // Bind the exact cached transport to the local account before a worker
    // permission takes effect. No credential or fingerprint leaves the resolver.
    captureWorkerAccount: async (selected: ReviewedModelDeployment, signal: AbortSignal) => {
      const { provider, model, route, routeKey } = selected;
      signal.throwIfAborted();
      const adapter = resolve(provider, model, selected);
      const key = JSON.stringify([provider, route, model, routeKey]);
      const saved = cache.get(key);
      if (!saved || saved.adapter !== adapter) return;
      await saved.observe(signal);
      signal.throwIfAborted();
      return () => {
        try {
          return cache.get(key) === saved && saved.observed();
        } catch {
          return false;
        }
      };
    },
    inspectRoute,
    inspectInventory: (db: Db) =>
      options.bindingPolicy === undefined
        ? reviewedInventory(db, directory, options.env)
        : undefined,
    inspectDiscovery,
    inspectEffort,
    inspectTools,
    inspectModel,
    inspectPrice,
    refreshReviewedModels,
  });
}
