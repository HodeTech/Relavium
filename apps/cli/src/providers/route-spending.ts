import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  createRoutePriceOverrideStore,
  createRouteSpendStore,
  createSignedCatalogStore,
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

import { readInstalledCatalog } from '../engine/signed-catalog/catalog-install.js';
import { catalogChannelProfile } from '../engine/signed-catalog/catalog-profile.js';
import { CLI_VERSION } from '../version.js';
import type { AdmittedProviderRoute } from './approved-route.js';
import type { ProbeSpend, ProbeSpendLease, ProbeSpendRefusal } from './route-adapter.js';
import { approvedPriceScope } from './route-pricing.js';

const PROBE_BILLING_WINDOW_MS = 30_000;
const STRICT_CATALOG_AGE_MS = 90 * 86_400_000;

function fingerprint(data: unknown): string {
  return createHash('sha256').update(canonicalJson(data), 'utf8').digest('hex');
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
