import { hasRouteEnvironmentCredential } from './route-credential.js';
import type { Db } from '@relavium/db';
import {
  createProviderDraftStore,
  type ProviderDraft,
  type ProviderRouteApproval,
} from '@relavium/db/provider-drafts';
import { providerRouteCoordinates } from '@relavium/shared/provider-definition';
import { approvalRegistryState } from './approval-registry.js';
import { hasSupportedKeyStorage, providerKeyRegistryScope } from './draft-registry.js';
import type { ProviderRouteReview } from './route-preview.js';
import { reviewedModelRateReader } from './route-spending.js';
import type { RoutePricingFacts } from './route-pricing.js';

/** Display facts for ordinary interactive approvals in a single registry snapshot.
 * No admitted route, key handle, credential, or method of sending is constructed.
 * Policy and discovery-only approvals still require the live inspector. */
export function reviewedInventory(
  db: Db,
  directory: string,
  env: Readonly<Record<string, string | undefined>>,
) {
  const registry = approvalRegistryState(directory);
  const scope = registry.kind === 'regular' ? providerKeyRegistryScope(registry) : undefined;
  const storage = scope !== undefined && hasSupportedKeyStorage(directory);
  const bindings = new Map(
    (storage ? createProviderDraftStore(db).projectionBindings(scope) : []).map((binding) => [
      JSON.stringify([binding.providerId, binding.routeId, binding.approvalRevision]),
      binding.revision,
    ]),
  );
  return (
    draft: ProviderDraft,
    providerUuid: string | undefined,
    route: ProviderRouteReview,
    approval: ProviderRouteApproval,
  ) => {
    const source = approval.authority.credentialSource;
    const coordinates = providerRouteCoordinates(draft.definition, route.route);
    if (
      scope === undefined ||
      providerUuid === undefined ||
      coordinates === undefined ||
      approval.authority.kind !== 'interactive' ||
      (source === 'environment' &&
        !hasRouteEnvironmentCredential(env, draft.definition.id, route.route, approval.routeKey)) ||
      (source !== 'none' && coordinates.scheme !== 'https') ||
      route.destination === 'private' ||
      route.routeKey !== approval.routeKey ||
      (source === 'none'
        ? !coordinates.loopback || route.authMode !== 'none'
        : route.authMode === 'none')
    )
      return undefined;
    const revision =
      source === 'keychain'
        ? bindings.get(JSON.stringify([draft.definition.id, route.route, approval.revision]))
        : 0;
    if (revision === undefined) return undefined;
    const facts: RoutePricingFacts = {
      providerUuid,
      definition: draft.definition,
      definitionSha256: draft.definitionSha256,
      route: coordinates,
      routeKey: route.routeKey,
      catalogManaged: draft.origin === 'catalog',
      origin: draft.origin,
      approvalRevision: approval.revision,
      keyBindingRevision: revision,
      credentialSource: source,
      operation: 'generate',
    };
    return {
      providerUuid,
      draftRevision: draft.revision,
      definitionSha256: draft.definitionSha256,
      routeId: route.route,
      routeKey: route.routeKey,
      approvalRevision: approval.revision,
      bindingRevision: revision,
      catalogToolQualification: facts.catalogManaged === true && source === 'keychain',
      modelPrices: (database: Db, now: number) =>
        reviewedModelRateReader(facts, database, directory, now),
    };
  };
}
