import type { RoutePriceScope } from '@relavium/db';
import type { RoutePriceRecord } from '@relavium/shared/route-price';

import type { AdmittedProviderRoute } from './approved-route.js';

export function approvedPriceScope(
  connection: AdmittedProviderRoute,
  model: string,
): RoutePriceScope {
  return {
    providerUuid: connection.providerUuid,
    provider: connection.route.provider,
    route: connection.route.route,
    model,
    routeKey: connection.routeKey,
    approvalRevision: connection.approvalRevision,
    bindingRevision: connection.keyBindingRevision ?? 0,
  };
}

/** The reviewed billing class and native account policy bound the otherwise valid rate file. */
export function routeRateUnitMatches(
  connection: AdmittedProviderRoute,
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
