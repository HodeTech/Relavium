import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  createRoutePriceOverrideStore,
  createRouteSpendStore,
  createSignedCatalogStore,
  openExistingRegistryWriter,
  openReadOnlyClient,
  RouteSpendStateError,
  type Db,
} from '@relavium/db';
import { canonicalJson } from '@relavium/shared';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
  resolveProviderProfile,
} from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import type { RouteSpendBasis } from '@relavium/shared/route-spend-basis';
import { reserveRouteSpend } from '@relavium/shared/route-spend';
import { protectScopedProvider } from '@relavium/llm/scoped-spending';
import { LlmProviderError, makeLlmError, type LlmProvider } from '@relavium/llm';

import { readInstalledCatalog } from '../engine/signed-catalog/catalog-install.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { CLI_VERSION } from '../version.js';
import type { AdmittedProviderRoute } from './approved-route.js';
import {
  buildProviderRouteAdapter,
  type ProbeSpend,
  type ProbeSpendLease,
  type ProbeSpendRefusal,
} from './route-adapter.js';
import { approvedPriceScope } from './route-pricing.js';

const PROBE_BILLING_WINDOW_MS = 30_000;
const ROUTE_BILLING_WINDOW_MS = 120_000;
const STRICT_CATALOG_AGE_MS = 90 * 86_400_000;

function fingerprint(data: unknown): string {
  return createHash('sha256').update(canonicalJson(data), 'utf8').digest('hex');
}

interface RuntimeSpending {
  readonly directory: string;
  readonly ownerScopeSha256: string;
  readonly clock?: () => number;
}

function registryWork<T>(directory: string, run: (db: Db) => T): T {
  const opened = openExistingRegistryWriter(join(directory, 'history.db'));
  try {
    return run(opened.db);
  } finally {
    opened.sqlite.close();
  }
}

/** Bind this normal engine adapter to an exact model and one reviewed price revision. */
export function createGovernedRouteAdapter(
  connection: AdmittedProviderRoute,
  model: string,
  runtime: RuntimeSpending,
): LlmProvider | undefined {
  const { provider, route } = connection.route;
  const profile = resolveProviderProfile(connection.definition, route, model);
  if (
    profile === undefined ||
    profile.compat.usage_layout === 'evren' ||
    connection.credentialSource === 'environment'
  )
    return undefined;
  const scope = approvedPriceScope(connection, model);
  const readPrice = () => {
    const opened = openReadOnlyClient(join(runtime.directory, 'history.db'));
    try {
      return createRoutePriceOverrideStore(opened.db).latest(scope);
    } finally {
      opened.sqlite.close();
    }
  };
  const approved = readPrice();
  if (
    approved?.status !== 'present' ||
    approved.value.unit !== 'USD' ||
    approved.value.rates.some(({ meter }) => meter === 'cache_write_tokens') ||
    !approved.value.rates.some(({ amount }) => /[1-9]/u.test(amount))
  )
    return undefined;
  const refuse = (): never => {
    throw new LlmProviderError(
      makeLlmError({
        provider,
        kind: 'bad_request',
        message: 'Review the price and token limits for this exact provider route.',
      }),
    );
  };
  function assertPrice(): void {
    const current = readPrice();
    if (current?.status !== 'present' || current.sha256 !== approved?.sha256) refuse();
  }
  const raw = buildProviderRouteAdapter(
    {
      ...connection,
      startConnection: (signal, start) =>
        connection.startConnection(signal, () => {
          assertPrice();
          return start();
        }),
    },
    model,
  );
  if (raw === undefined) return undefined;
  const contextLimit = raw.contextLimit?.(model);
  const clock = runtime.clock ?? Date.now;
  return protectScopedProvider(raw, (request, plan) => {
    const now = clock();
    const outputLimit = plan.effectiveCap ?? plan.outputCeiling;
    if (
      contextLimit === undefined ||
      outputLimit === undefined ||
      request.model !== model ||
      request.cache?.enabled === true ||
      request.outputModalities?.some((modality) => modality !== 'text') === true ||
      request.messages.some((message) => message.content.some((part) => part.type === 'media'))
    )
      return refuse();
    assertPrice();
    const basis: RouteSpendBasis = {
      version: 1,
      provider,
      route,
      model,
      routeKey: connection.routeKey,
      approvalRevision: connection.approvalRevision,
      accountScopeSha256: fingerprint([
        'route-account-v1',
        connection.providerUuid,
        connection.routeKey,
        connection.keyBindingRevision ?? 0,
      ]),
      authority: { kind: 'operator', revisionSha256: approved.sha256 },
      price: approved.value,
      metering: {
        cachedInputPossible: true,
        useInputPriceForCacheRead: true,
        cacheWritePossible: false,
        separateReasoningPossible: approved.value.rates.some(
          ({ meter }) => meter === 'reasoning_tokens',
        ),
        mediaOutput: [],
      },
      limits: {
        inputTokens: contextLimit,
        outputTokens: outputLimit,
        requests: 1,
        media: {},
      },
      window: { from: now, to: now + ROUTE_BILLING_WINDOW_MS },
    };
    const reserved = reserveRouteSpend(basis.price, basis.metering, basis.limits, basis.window);
    if (reserved === undefined) return refuse();
    return Promise.resolve({
      estimate: { unit: 'USD', scale: 8, reserved, routeKey: connection.routeKey },
      open: () => {
        const invocationId = randomUUID();
        const startedAt = clock();
        registryWork(runtime.directory, (db) => {
          const store = createRouteSpendStore(db);
          store.reserve({
            invocationId,
            ownerScopeSha256: runtime.ownerScopeSha256,
            basis,
            now: startedAt,
          });
          store.markDispatch(invocationId, startedAt);
        });
        return {
          finish: (outcome) => {
            const finishedAt = clock();
            const row = registryWork(runtime.directory, (db) =>
              createRouteSpendStore(db).settle(
                invocationId,
                finishedAt,
                outcome.kind === 'measured'
                  ? { ...outcome, from: startedAt, to: finishedAt }
                  : { kind: outcome.kind },
              ),
            );
            return row.status === 'settled' && row.realized !== null
              ? { kind: 'settled', amount: row.realized }
              : { kind: row.status === 'released' ? 'unsent' : 'uncertain' };
          },
        };
      },
    });
  });
}

async function effectiveProbePrice(
  connection: AdmittedProviderRoute,
  request: ProbeSpend,
  db: Db,
  directory: string,
  now: number,
): Promise<Pick<RouteSpendBasis, 'price' | 'authority'> | undefined> {
  const { provider, route } = connection.route;
  const deployment = catalogDeploymentId(provider, route, request.model);
  const profile = catalogChannelProfile('stable');
  const view =
    profile === undefined
      ? undefined
      : await readInstalledCatalog({
          store: createSignedCatalogStore(db),
          directory: join(directory, 'catalog-objects'),
          policy: { ...profile, clientVersion: CLI_VERSION },
          now: () => now,
          signal: request.signal,
        });
  if (
    view?.revocations.some(({ kind, id }) =>
      kind === 'provider'
        ? id === provider
        : kind === 'route'
          ? id === provider + '/' + route
          : id === deployment,
    )
  )
    return undefined;
  const candidate = view?.bundle.providers.find(({ id }) => id === provider);
  const published =
    candidate === undefined ? undefined : providerRouteCoordinates(candidate, route);
  const matchesPublication =
    published !== undefined &&
    fingerprint(providerRouteIdentity(published)) === connection.routeKey;
  if (
    matchesPublication &&
    (view?.canExecute !== true ||
      view.clockRewound ||
      now - view.admittedAt > STRICT_CATALOG_AGE_MS)
  )
    return undefined;
  if (connection.credentialSource !== 'environment') {
    const override = createRoutePriceOverrideStore(db).latest(
      approvedPriceScope(connection, request.model),
    );
    if (override?.status === 'present')
      return {
        price: override.value,
        authority: { kind: 'operator', revisionSha256: override.sha256 },
      };
    if (override?.status === 'review_required') return undefined;
  }
  return undefined;
}

/** One separately approved, recorded USD text probe. Native credits need their own account cap. */
export async function authorizeProviderProbeSpend(
  connection: AdmittedProviderRoute,
  request: ProbeSpend,
  db: Db,
  directory: string,
  clock: () => number = Date.now,
): Promise<ProbeSpendLease | ProbeSpendRefusal | false> {
  const { provider, route } = connection.route;
  const profile = resolveProviderProfile(connection.definition, route, request.model);
  if (
    profile === undefined ||
    profile.compat.usage_layout === 'evren' ||
    request.providerUuid !== connection.providerUuid ||
    request.routeKey !== connection.routeKey ||
    request.approvalRevision !== connection.approvalRevision
  )
    return false;
  const now = clock();
  const effective = await effectiveProbePrice(connection, request, db, directory, now);
  if (effective === undefined) return { reason: 'price_admission_unavailable' };
  if (
    effective.price.unit !== 'USD' ||
    effective.price.rates.some(({ meter }) => meter === 'cache_write_tokens') ||
    !effective.price.rates.some(({ amount }) => /[1-9]/u.test(amount))
  )
    return false;
  request.signal.throwIfAborted();
  connection.assertCurrent(request.signal);
  const basis: RouteSpendBasis = {
    ...effective,
    version: 1,
    provider,
    route,
    model: request.model,
    routeKey: connection.routeKey,
    approvalRevision: connection.approvalRevision,
    accountScopeSha256: fingerprint([
      'provider-probe-account-v1',
      connection.providerUuid,
      connection.routeKey,
      connection.keyBindingRevision ?? 0,
    ]),
    metering: {
      cachedInputPossible: true,
      useInputPriceForCacheRead: true,
      cacheWritePossible: false,
      separateReasoningPossible: effective.price.rates.some(
        ({ meter }) => meter === 'reasoning_tokens',
      ),
      mediaOutput: [],
    },
    limits: {
      inputTokens: request.maxInputTokens,
      outputTokens: request.maxOutputTokens,
      requests: request.maxRequests,
      media: {},
    },
    window: { from: now, to: now + PROBE_BILLING_WINDOW_MS },
  };
  const invocationId = randomUUID();
  const store = createRouteSpendStore(db);
  try {
    store.reserve({
      invocationId,
      ownerScopeSha256: fingerprint(['provider-probe-v1', invocationId]),
      basis,
      now: clock(),
    });
  } catch (cause) {
    if (cause instanceof RouteSpendStateError && cause.reason === 'incomplete_price') return false;
    throw cause;
  }
  let dispatchAt: number | undefined;
  return {
    markDispatch: () => {
      request.signal.throwIfAborted();
      const observed = clock();
      store.markDispatch(invocationId, observed);
      dispatchAt = observed;
    },
    assertCurrent: () => {
      request.signal.throwIfAborted();
      const current = createRoutePriceOverrideStore(db).latest(
        approvedPriceScope(connection, request.model),
      );
      if (
        effective.authority.kind !== 'operator' ||
        current?.status !== 'present' ||
        current.sha256 !== effective.authority.revisionSha256
      )
        throw new RouteSpendStateError('invalid_basis');
    },
    finish: (outcome) => {
      const observed = clock();
      store.settle(
        invocationId,
        observed,
        outcome.kind === 'measured' && dispatchAt !== undefined
          ? { ...outcome, from: dispatchAt, to: observed }
          : { kind: outcome.kind === 'unsent' ? 'unsent' : 'uncertain' },
      );
    },
  };
}
