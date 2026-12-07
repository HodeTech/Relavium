import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';

import {
  createRoutePriceOverrideStore,
  createRouteSpendStore,
  createRouteUnpricedStore,
  createSignedCatalogStore,
  openExistingRegistryWriter,
  openReadOnlyClient,
  RouteSpendStateError,
  type Db,
} from '@relavium/db';
import { canonicalJson } from '@relavium/shared';
import { resolveProviderProfile } from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import type { RouteSpendBasis } from '@relavium/shared/route-spend-basis';
import { reserveRouteSpend } from '@relavium/shared/route-spend';
import {
  protectScopedProvider,
  type ScopedSpendOwner,
  type ScopedSpendQuote,
} from '@relavium/llm/scoped-spending';
import { LlmProviderError, makeLlmError, type LlmProvider } from '@relavium/llm';

import { readCatalogExecutionAuthority } from '../engine/signed-catalog/catalog-install.js';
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
import { PROVIDER_ROUTE_DEADLINE_MS } from './route-transport.js';

const PROBE_BILLING_WINDOW_MS = 30_000;
const ROUTE_QUOTE_ADMISSION_WINDOW_MS = 30_000;
const STRICT_CATALOG_AGE_MS = 90 * 86_400_000;

function fingerprint(data: unknown): string {
  return createHash('sha256').update(canonicalJson(data), 'utf8').digest('hex');
}

export function spendOwnerSha256(owner: ScopedSpendOwner): string {
  return fingerprint(['route-spend-owner-v1', owner.kind, owner.id]);
}

export function spendUsageSha256(invocation: import('@relavium/shared').UsageInvocation): string {
  return fingerprint(['route-spend-usage-v1', invocation]);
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
  const clock = runtime.clock ?? Date.now;
  const policy = connection.policyAuthority;
  const candidateGrant = policy?.unpricedGrant;
  const grant =
    policy === undefined || candidateGrant?.model !== model
      ? undefined
      : {
          ...candidateGrant,
          expiresAt: policy.expiresAt,
        };
  const readRegistry = <T>(read: (db: Db) => T): T => {
    const opened = openReadOnlyClient(join(runtime.directory, 'history.db'));
    try {
      return read(opened.db);
    } finally {
      opened.sqlite.close();
    }
  };
  const readPrice = (now: number) => {
    return readRegistry((db) => effectiveRoutePrice(connection, model, db, runtime.directory, now));
  };
  const unpriced = readPrice(clock()) === undefined;
  if (unpriced && grant === undefined) return undefined;
  const refuse = (): never => {
    throw new LlmProviderError(
      makeLlmError({
        provider,
        kind: 'bad_request',
        message: 'Review the price and token limits for this exact provider route.',
      }),
    );
  };
  const limits = connection.definition.models?.find(
    (entry) => entry.id === model && (entry.route ?? 'default') === route,
  )?.limits;
  const contextLimit = limits?.context_tokens;
  if (contextLimit === undefined) return undefined;
  // Portable profiles have no trusted tokenizer. Keep the serialized input within
  // the reviewed charged-context bound before DNS, credential custody or native I/O.
  const inputLimit =
    unpriced && grant !== undefined ? Math.min(contextLimit, grant.max_input_tokens) : contextLimit;
  const raw = buildProviderRouteAdapter(connection, model, undefined, inputLimit);
  if (raw === undefined) return undefined;
  const declaredOutputLimit = limits?.max_output_tokens;
  const deadline = Math.min(
    connection.limits?.request_timeout_ms ?? PROVIDER_ROUTE_DEADLINE_MS,
    PROVIDER_ROUTE_DEADLINE_MS,
  );
  return protectScopedProvider(raw, (request, plan) => {
    const now = clock();
    const outputLimit = plan.effectiveCap ?? declaredOutputLimit;
    if (
      outputLimit === undefined ||
      request.model !== model ||
      request.cache?.enabled === true ||
      request.outputModalities?.some((modality) => modality !== 'text') === true ||
      request.messages.some((message) => message.content.some((part) => part.type === 'media'))
    )
      return refuse();
    const effective = readPrice(now);
    if (effective === undefined && unpriced && grant !== undefined) {
      if (
        (request.tools?.length ?? 0) > 0 ||
        outputLimit > grant.max_output_tokens ||
        now + deadline > grant.expiresAt ||
        readRegistry((db) => signedCatalogWithdraws(connection, model, db, runtime.directory, now))
      )
        return refuse();
      return unpricedQuote(
        connection,
        model,
        inputLimit,
        outputLimit,
        grant.expiresAt,
        deadline,
        runtime,
        clock,
        (observed) =>
          readPrice(observed) !== undefined ||
          readRegistry((db) =>
            signedCatalogWithdraws(connection, model, db, runtime.directory, observed),
          ),
      );
    }
    if (effective === undefined) return refuse();
    const admittedPriceSha256 = fingerprint(effective);
    const basis: RouteSpendBasis = {
      version: 1,
      provider,
      route,
      model,
      routeKey: connection.routeKey,
      approvalRevision: connection.approvalRevision,
      accountScopeSha256: accountScope(connection, effective.price.unit),
      ...effective,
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
        inputTokens: contextLimit,
        outputTokens: outputLimit,
        requests: 1,
        media: {},
      },
      window: { from: now, to: now + ROUTE_QUOTE_ADMISSION_WINDOW_MS + deadline },
    };
    const reserved = reserveRouteSpend(basis.price, basis.metering, basis.limits, basis.window);
    if (reserved === undefined) return refuse();
    return {
      estimate: {
        unit: basis.price.unit,
        scale: basis.price.scale,
        reserved,
        routeKey: connection.routeKey,
        priceSha256: admittedPriceSha256,
        inputLimit: contextLimit,
        outputLimit,
      },
      open: ({ owner, invocation }) => {
        if (owner !== undefined && invocation === undefined) return refuse();
        const accountLimit = accountCreditLimit(connection, basis.price);
        const runLimit =
          basis.price.unit === 'USD' || owner?.kind !== 'run'
            ? undefined
            : owner.creditCaps?.find(
                ({ provider: creditProvider, unit, scale }) =>
                  creditProvider === provider &&
                  unit === basis.price.unit &&
                  scale === basis.price.scale,
              );
        if (
          basis.price.unit !== 'USD' &&
          (accountLimit === undefined || (owner?.kind === 'run' && runLimit === undefined))
        )
          return refuse();
        const invocationId = randomUUID();
        const startedAt = clock();
        try {
          registryWork(runtime.directory, (db) => {
            const store = createRouteSpendStore(db);
            store.reserve({
              invocationId,
              ownerScopeSha256:
                owner === undefined ? runtime.ownerScopeSha256 : spendOwnerSha256(owner),
              ...(invocation === undefined ? {} : { usageSha256: spendUsageSha256(invocation) }),
              ...(accountLimit === undefined ? {} : { cap: accountLimit }),
              ...(runLimit === undefined ? {} : { ownerCreditMaximum: runLimit.max_minor_units }),
              basis,
              now: startedAt,
            });
            store.markDispatch(invocationId, startedAt);
          });
        } catch (error) {
          if (error instanceof RouteSpendStateError && error.reason === 'cap_exhausted')
            throw new LlmProviderError(
              makeLlmError({
                provider,
                kind: 'bad_request',
                code: 'route_credit_cap',
                message:
                  'The selected provider account or workflow has used its native credit allowance.',
              }),
            );
          throw error;
        }
        return {
          beforeDispatch: () => {
            const dispatchAt = clock();
            if (dispatchAt < startedAt || dispatchAt + deadline > basis.window.to) refuse();
            const current = readPrice(dispatchAt);
            if (current === undefined || fingerprint(current) !== admittedPriceSha256) refuse();
          },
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
    };
  });
}

type EffectiveRoutePrice = Pick<RouteSpendBasis, 'price' | 'authority'>;

function installedCatalogAuthority(db: Db, directory: string, now: number, signal: AbortSignal) {
  const profile = catalogChannelProfile('stable');
  const store = createSignedCatalogStore(db);
  return profile === undefined
    ? undefined
    : readCatalogExecutionAuthority({
        store,
        directory: join(directory, 'catalog-objects'),
        policy: { ...profile, clientVersion: CLI_VERSION },
        now: () => now,
        signal,
      });
}

function withdrawn(
  connection: AdmittedProviderRoute,
  model: string,
  authority: ReturnType<typeof installedCatalogAuthority>,
): boolean {
  const { provider, route } = connection.route;
  const deployment = catalogDeploymentId(provider, route, model);
  return (
    authority?.revocations.some(({ kind, id }) =>
      kind === 'provider'
        ? id === provider
        : kind === 'route'
          ? id === provider + '/' + route
          : id === deployment,
    ) === true
  );
}

function signedCatalogWithdraws(
  connection: AdmittedProviderRoute,
  model: string,
  db: Db,
  directory: string,
  now: number,
): boolean {
  return withdrawn(
    connection,
    model,
    installedCatalogAuthority(db, directory, now, new AbortController().signal),
  );
}

function effectiveRoutePrice(
  connection: AdmittedProviderRoute,
  model: string,
  db: Db,
  directory: string,
  now: number,
  signal: AbortSignal = new AbortController().signal,
): EffectiveRoutePrice | undefined {
  const { provider, route } = connection.route;
  const deployment = catalogDeploymentId(provider, route, model);
  const trust = installedCatalogAuthority(db, directory, now, signal);
  if (withdrawn(connection, model, trust)) return undefined;
  if (connection.credentialSource === 'environment') return undefined;
  const approved = createRoutePriceOverrideStore(db).latest(approvedPriceScope(connection, model));
  const active = trust?.active;
  const signed =
    active === undefined || now - active.admittedAt > STRICT_CATALOG_AGE_MS
      ? undefined
      : createSignedCatalogStore(db).price('stable', deployment, connection.routeKey, now);
  if (approved?.status === 'review_required') return undefined;
  const ordinary = approved?.status === 'present' ? approved.value : signed?.price;
  const price = ordinary ?? nonMeteredPrice(connection, model);
  if (price === undefined || !supportedTextRate(connection, price)) return undefined;
  if (approved?.status === 'present')
    return { price, authority: { kind: 'operator', revisionSha256: approved.sha256 } };
  if (ordinary === undefined)
    return {
      price,
      authority: {
        kind: 'operator',
        revisionSha256: fingerprint([
          'non-metered-route',
          connection.definitionSha256,
          connection.approvalRevision,
          connection.policyAuthority?.policySha256 ?? null,
        ]),
      },
    };
  if (
    active === undefined ||
    signed?.manifestSha256 !== active.manifest.manifestSha256 ||
    signed.kind === 'review'
  )
    return undefined;
  const { channel, epoch, sequence, manifestSha256 } = active.manifest;
  return {
    price,
    authority: { kind: 'catalog', generation: { channel, epoch, sequence }, manifestSha256 },
  };
}

function unpricedQuote(
  connection: AdmittedProviderRoute,
  model: string,
  inputLimit: number,
  outputLimit: number,
  expiresAt: number,
  deadline: number,
  runtime: RuntimeSpending,
  clock: () => number,
  hasChanged: (observed: number) => boolean,
): ScopedSpendQuote {
  const { provider, route } = connection.route;
  const grantSha256 = fingerprint([
    'one-unpriced-provider-invocation-v1',
    connection.providerUuid,
    connection.routeKey,
    model,
    expiresAt,
  ]);
  function refusal() {
    return new LlmProviderError(
      makeLlmError({
        provider,
        kind: 'bad_request',
        code: 'unpriced_grant_unavailable',
        message: 'Review or renew the one-use, unpriced grant for this provider model.',
      }),
    );
  }
  return {
    estimate: {
      unit: 'UNPRICED',
      scale: 0,
      reserved: 0,
      routeKey: connection.routeKey,
      priceSha256: grantSha256,
      inputLimit,
      outputLimit,
    },
    open() {
      const invocationId = randomUUID();
      const claimedAt = clock();
      const claimed = registryWork(runtime.directory, (db) =>
        createRouteUnpricedStore(db).claim({
          grantSha256,
          invocationId,
          routeKey: connection.routeKey,
          provider,
          route,
          model,
          expiresAt,
          claimedAt,
          maxInputTokens: inputLimit,
          maxOutputTokens: outputLimit,
        }),
      );
      if (!claimed) throw refusal();
      return {
        beforeDispatch() {
          const observed = clock();
          if (observed < claimedAt || observed + deadline > expiresAt || hasChanged(observed))
            throw refusal();
        },
        finish(outcome) {
          const terminal = outcome.kind === 'unsent' ? 'released' : 'uncertain';
          const recorded = registryWork(runtime.directory, (db) =>
            createRouteUnpricedStore(db).close(grantSha256, invocationId, terminal),
          );
          if (!recorded) return { kind: 'uncertain' };
          return { kind: outcome.kind === 'measured' ? 'unpriced' : outcome.kind };
        },
      };
    },
  };
}

function accountScope(connection: AdmittedProviderRoute, unit: string): string {
  return unit === 'USD'
    ? fingerprint([
        'route-account-v1',
        connection.providerUuid,
        connection.routeKey,
        connection.keyBindingRevision ?? 0,
      ])
    : fingerprint(['native-credit-account-v1', connection.providerUuid]);
}

function accountCreditLimit(
  connection: AdmittedProviderRoute,
  price: EffectiveRoutePrice['price'],
) {
  const cap = connection.policyAuthority?.creditCap;
  return price.unit !== 'USD' &&
    cap?.provider === connection.route.provider &&
    cap.unit === price.unit &&
    cap.scale === price.scale
    ? { unit: cap.unit, scale: cap.scale, maximum: cap.max_minor_units }
    : undefined;
}

function nonMeteredPrice(
  connection: AdmittedProviderRoute,
  model: string,
): EffectiveRoutePrice['price'] | undefined {
  const className = connection.definition.billing?.class;
  if (
    className === 'local'
      ? !connection.route.loopback || connection.credentialSource !== 'none'
      : (className !== 'free' && className !== 'plan') ||
        connection.policyAuthority?.nonMeteredBilling !== className
  )
    return undefined;
  return {
    provider: connection.route.provider,
    route: connection.route.route,
    model,
    unit: 'USD',
    scale: 8,
    effectiveFrom: '1970-01-01T00:00:00Z',
    rates: [
      { meter: 'input_tokens', amount: '0', per: 1_000_000, quantityUnit: 'tokens' },
      { meter: 'output_tokens', amount: '0', per: 1_000_000, quantityUnit: 'tokens' },
    ],
    contextTiers: [],
    evidenceRef: 'operator-non-metered-approval',
  };
}

function supportedTextRate(
  connection: AdmittedProviderRoute,
  price: EffectiveRoutePrice['price'],
): boolean {
  if (price.rates.some(({ meter }) => meter === 'cache_write_tokens')) return false;
  if (price.unit !== 'USD') return accountCreditLimit(connection, price) !== undefined;
  return (
    price.rates.some(({ amount }) => /[1-9]/u.test(amount)) ||
    nonMeteredPrice(connection, price.model) !== undefined
  );
}

/** One separately approved, recorded text probe in the route's qualified billing unit. */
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
  await Promise.resolve();
  const effective = effectiveRoutePrice(
    connection,
    request.model,
    db,
    directory,
    now,
    request.signal,
  );
  if (effective === undefined) return { reason: 'price_admission_unavailable' };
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
    accountScopeSha256: accountScope(connection, effective.price.unit),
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
  const accountLimit = accountCreditLimit(connection, effective.price);
  try {
    store.reserve({
      invocationId,
      ownerScopeSha256: fingerprint(['provider-probe-v1', invocationId]),
      basis,
      ...(accountLimit === undefined ? {} : { cap: accountLimit }),
      now: clock(),
    });
  } catch (cause) {
    if (cause instanceof RouteSpendStateError && cause.reason === 'incomplete_price') return false;
    if (cause instanceof RouteSpendStateError && cause.reason === 'cap_exhausted')
      return { reason: 'price_admission_refused' };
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
      const current = effectiveRoutePrice(
        connection,
        request.model,
        db,
        directory,
        clock(),
        request.signal,
      );
      if (current === undefined || fingerprint(current) !== fingerprint(effective))
        throw new RouteSpendStateError('invalid_basis');
    },
    finish: (outcome) => {
      const observed = clock();
      const row = store.settle(
        invocationId,
        observed,
        outcome.kind === 'measured' && dispatchAt !== undefined
          ? { ...outcome, from: dispatchAt, to: observed }
          : { kind: outcome.kind === 'unsent' ? 'unsent' : 'uncertain' },
      );
      return row.status === 'settled'
        ? 'settled'
        : row.status === 'released'
          ? 'unsent'
          : 'uncertain';
    },
  };
}
