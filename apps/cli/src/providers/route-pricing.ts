import type { RoutePriceScope } from '@relavium/db';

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
