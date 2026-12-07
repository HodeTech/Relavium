import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  createProviderObservationStore,
  isOwnedStorageFailure,
  openReadOnlyClient,
  RoutePriceOverrideError,
  type Db,
  type EgressWorkOptions,
  type ProviderObservationKey,
} from '@relavium/db';
import { createProviderDraftStore, ProviderDraftStorageError } from '@relavium/db/provider-drafts';
import type { LlmProvider, ProviderId } from '@relavium/llm';
import {
  CustomProviderIdentitySchema,
  UpstreamModelIdSchema,
  resolveProviderProfile,
  type ReviewedModelDeployment,
} from '@relavium/shared/provider-definition';

import {
  permitsPublishedRouteModel,
  publishedRouteModelIds,
  readPublishedModelRoster,
} from '../engine/published-model-roster.js';
import { globalConfigDir } from '../config/paths.js';
import type { RefreshProviderResult } from '../engine/model-refresh.js';
import {
  prepareReviewedProviderRegistry,
  readLocalConnectionInventory,
} from './connection-inventory.js';
import {
  discoverApprovedProviderModels,
  MAX_CONCURRENT_ACCOUNT_CHECKS,
  recordReviewedProviderModels,
} from './route-discovery.js';
import { reviewedModelEffortTiers } from './route-adapter.js';
import { isProviderModelRetired } from './model-lifecycle.js';
import {
  admitProviderRoute,
  ProviderRouteAdmissionError,
  type AdmittedProviderRoute,
} from './approved-route.js';
import { catalogModelTools } from './catalog-model-tools.js';
import {
  createGovernedRouteAdapter,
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

function readModelTools(connection: AdmittedProviderRoute, directory: string, model: string) {
  const { provider, route } = connection.route;
  const matches = ({ id, route: name = 'default' }: { id: string; route?: string | undefined }) =>
    id === model && name === route;
  const declared = connection.definition.models?.find(matches);
  if (!canUsePublishedToolQualification(connection)) return declared?.capabilities?.tools;
  return readRegistry(directory, (db) => {
    const now = Date.now();
    const published = readPublishedModelRoster(db, directory, now).definitions.find(
      ({ id }) => id === provider,
    );
    return published === undefined
      ? undefined
      : catalogModelTools(
          connection.definition,
          published,
          declared,
          published.models?.find(matches),
          route,
          now,
        );
  });
}

function withPublishedToolQualification(
  connection: AdmittedProviderRoute,
  directory: string,
  model: string,
): AdmittedProviderRoute {
  if (!canUsePublishedToolQualification(connection)) return connection;
  const { route } = connection.route;
  const declared = connection.definition.models?.find(
    (entry) => entry.id === model && (entry.route ?? 'default') === route,
  );
  if (declared === undefined) return connection;
  const currentTools = () => readModelTools(connection, directory, model) === true;
  const tools = currentTools();
  const assertQualification = () => {
    if (tools && !currentTools()) throw new ProviderRouteAdmissionError('route_changed');
  };
  return {
    ...connection,
    definition: {
      ...connection.definition,
      models:
        connection.definition.models?.map((entry) =>
          entry === declared
            ? {
                ...entry,
                capabilities: {
                  ...entry.capabilities,
                  tools,
                  ...(declared.capabilities?.tools === true ? {} : { parallel_tools: false }),
                },
              }
            : entry,
        ) ?? [],
    },
    assertCurrent: (signal) => {
      connection.assertCurrent(signal);
      assertQualification();
    },
    startConnection: (signal, start) =>
      connection.startConnection(signal, () => {
        assertQualification();
        return start();
      }),
  };
}

/** Resolve a unique declared deployment without sampling a key. */
export function createReviewedModelResolver(options: ReviewedModelResolverOptions) {
  const directory = globalConfigDir(options.home);
  const ownerScopeSha256 = createHash('sha256')
    .update(JSON.stringify(['reviewed-model-owner-v1', options.ownerScope ?? randomUUID()]), 'utf8')
    .digest('hex');
  const cache = new Map<
    string,
    {
      readonly adapter: LlmProvider;
      readonly assertCurrent: (signal: AbortSignal) => void;
    }
  >();
  const declaredRoutes = (provider: ProviderId, model: string): readonly string[] => {
    return readRegistry(directory, (db) => {
      const draft = createProviderDraftStore(db).get(provider);
      if (draft === undefined) return [];
      const roster = readPublishedModelRoster(db, directory, Date.now());
      return (draft.definition.models ?? [])
        .filter((item) => item.id === model)
        .map(({ route }) => route ?? 'default')
        .filter((route) => permitsPublishedRouteModel(roster, draft.definition, route, model));
    });
  };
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
    let declared: readonly string[];
    try {
      declared = declaredRoutes(provider, model);
    } catch (error) {
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        return undefined;
      throw error;
    }
    const route =
      selected === undefined
        ? declared.length === 1
          ? declared[0]
          : undefined
        : declared.includes(selected.route)
          ? selected.route
          : undefined;
    if (route === undefined) return undefined;
    const key = JSON.stringify([provider, route, model, selected]);
    const saved = cache.get(key);
    if (saved !== undefined) {
      try {
        saved.assertCurrent(new AbortController().signal);
        return saved.adapter;
      } catch (error) {
        if (!(error instanceof ProviderRouteAdmissionError)) throw error;
        cache.delete(key);
      }
    }
    try {
      const approved = openReviewedRoute(options, directory, provider, route);
      if (selected !== undefined && selected.routeKey !== approved.routeKey) return undefined;
      const connection = withPublishedToolQualification(approved, directory, model);
      const adapter = createGovernedRouteAdapter(connection, model, {
        directory,
        ownerScopeSha256,
      });
      if (adapter !== undefined) {
        const declaration = connection.definition.models?.find(
          (item) => item.id === model && (item.route ?? 'default') === route,
        );
        cache.set(key, {
          adapter,
          assertCurrent: (signal) => {
            connection.assertCurrent(signal);
            if (
              canUsePublishedToolQualification(approved) &&
              !adapter.supports.tools &&
              readModelTools(approved, directory, model) === true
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
      if (connection.credentialSource === 'environment') return undefined;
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
      if (connection.credentialSource === 'environment') return undefined;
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
        connection.credentialSource === 'environment'
      )
        return [];
      const entry = connection.definition.models?.find(
        (model) => model.id === selected.model && (model.route ?? 'default') === selected.route,
      );
      const profile = resolveProviderProfile(connection.definition, selected.route, selected.model);
      return entry === undefined ||
        profile === undefined ||
        isProviderModelRetired(entry, Date.now())
        ? []
        : reviewedModelEffortTiers(entry, profile);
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
      if (connection.routeKey === selected.routeKey)
        return readModelTools(connection, directory, selected.model);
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
      const routes = declaredRoutes(provider, model);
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
  ): Promise<readonly RefreshProviderResult[]> => {
    const preparation = prepareReviewedProviderRegistry(db);
    if (preparation !== undefined) await preparation;
    signal.throwIfAborted();
    const routes = readLocalConnectionInventory(db, now(), directory).flatMap((connection) =>
      connection.routes
        .filter(
          ({ state, access, requiresKey, canDiscoverWithPolicy }) =>
            state === 'reviewed' &&
            (access !== undefined || (!requiresKey && canDiscoverWithPolicy)),
        )
        .map(({ id }) => ({ provider: connection.name, route: id })),
    );
    if (routes.length === 0) return [];
    const cacheFailure = { status: 'failed', error: 'Could not save the account check.' } as const;
    try {
      createProviderObservationStore(db).assertAvailable();
    } catch (error) {
      if (error instanceof ProviderDraftStorageError || isOwnedStorageFailure(error))
        return routes.map((target) => ({ ...target, ...cacheFailure }));
      throw error;
    }
    const refresh = async (target: (typeof routes)[number]): Promise<RefreshProviderResult> => {
      try {
        const { provider, route } = target;
        const connection = openReviewedRoute(options, directory, provider, route, 'discover', now);
        if (connection.credentialSource === 'environment')
          return { ...target, status: 'skipped-no-key' };
        const checkedAt = now();
        const ids = publishedRouteModelIds(
          readPublishedModelRoster(db, directory, checkedAt),
          provider,
          route,
          connection.routeKey,
        );
        const result = await discoverApprovedProviderModels(connection, signal, work, ids);
        signal.throwIfAborted();
        if (result.kind === 'unsupported') return { ...target, status: 'skipped-unsupported' };
        if (
          !recordReviewedProviderModels(
            db,
            connection,
            result,
            checkedAt,
            signal,
            Math.max(checkedAt, now()),
          )
        )
          return { ...target, status: 'superseded' };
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
        results.push(result.value);
      }
    }
    return results;
  };
  return Object.assign(resolve, {
    inspectRoute,
    inspectDiscovery,
    inspectEffort,
    inspectTools,
    inspectModel,
    inspectPrice,
    refreshReviewedModels,
  });
}
