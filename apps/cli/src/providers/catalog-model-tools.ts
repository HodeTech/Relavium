import { canonicalJson } from '@relavium/shared';
import {
  resolveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';

import { isProviderModelRetired } from './model-lifecycle.js';
import { prepareProviderRouteReview } from './route-preview.js';

type Model = NonNullable<ProviderDefinitionV1['models']>[number];

/** The catalog can qualify tools on an unchanged public, interactively reviewed wire profile. */
export function catalogModelTools(
  saved: ProviderDefinitionV1,
  published: ProviderDefinitionV1 | undefined,
  declared: Model | undefined,
  model: Model | undefined,
  route: string,
  now: number,
  roundTripVerified: boolean,
): boolean | undefined {
  if (declared?.capabilities?.tools === false || model?.capabilities?.tools === false) return false;
  if (published === undefined) return declared?.capabilities?.tools;
  if (
    model?.kind !== 'chat' ||
    declared?.kind !== 'chat' ||
    saved.id !== published.id ||
    declared.id !== model.id ||
    (declared.route ?? 'default') !== route ||
    (model.route ?? 'default') !== route ||
    model.capabilities?.tools !== true ||
    (declared.capabilities?.tools !== true && !roundTripVerified) ||
    model.capabilities.streaming !== true ||
    declared.capabilities?.streaming !== true ||
    isProviderModelRetired(model, now)
  )
    return undefined;
  const current = prepareProviderRouteReview(saved, route);
  const expected = prepareProviderRouteReview(published, route);
  if (
    current?.destination !== 'public' ||
    current.authMode === 'none' ||
    current.routeKey !== expected?.routeKey
  )
    return undefined;
  const currentProfile = resolveProviderProfile(saved, route, model.id);
  const expectedProfile = resolveProviderProfile(published, route, model.id);
  return currentProfile !== undefined &&
    expectedProfile !== undefined &&
    canonicalJson(currentProfile) === canonicalJson(expectedProfile)
    ? true
    : undefined;
}
