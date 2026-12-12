import type { RoutePriceScope } from '@relavium/db';
import type { RoutePriceRecord } from '@relavium/shared/route-price';

import type { AdmittedProviderRoute } from './approved-route.js';

/** Read-only pricing needs facts, never the credential, sender or dispatch authority. */
export type RoutePricingFacts = Pick<
  AdmittedProviderRoute,
  | 'providerUuid'
  | 'route'
  | 'routeKey'
  | 'approvalRevision'
  | 'keyBindingRevision'
  | 'operation'
  | 'catalogManaged'
  | 'origin'
  | 'credentialSource'
  | 'definition'
  | 'definitionSha256'
  | 'policyAuthority'
>;

export function approvedPriceScope(connection: RoutePricingFacts, model: string): RoutePriceScope {
  return { ...routePriceScope(connection), model };
}

export function routePriceScope(connection: RoutePricingFacts): Omit<RoutePriceScope, 'model'> {
  return {
    providerUuid: connection.providerUuid,
    provider: connection.route.provider,
    route: connection.route.route,
    routeKey: connection.routeKey,
    approvalRevision: connection.approvalRevision,
    bindingRevision: connection.keyBindingRevision ?? 0,
  };
}

/** The reviewed billing class and native account policy bound the otherwise valid rate file. */
export function routeRateUnitMatches(
  connection: RoutePricingFacts,
  price: RoutePriceRecord,
): boolean {
  const billing = connection.definition.billing;
  const credit = connection.policyAuthority?.creditCap;
  if (price.unit === 'USD')
    return (
      billing?.class !== 'credits' &&
      credit === undefined &&
      (billing?.unit === undefined || billing.unit === 'USD')
    );
  if (billing?.class !== undefined && billing.class !== 'credits' && billing.class !== 'unknown')
    return false;
  return (
    credit?.provider === connection.route.provider &&
    credit.unit === price.unit &&
    credit.scale === price.scale &&
    (billing?.unit === undefined ||
      billing.unit === price.unit ||
      price.unit === connection.route.provider + ':' + billing.unit)
  );
}
