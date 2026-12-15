import { canonicalJson } from '@relavium/shared';
import {
  resolveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';

import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { isProviderModelRetired } from './model-lifecycle.js';
import { previewProviderRoute } from './route-preview.js';

type Model = NonNullable<ProviderDefinitionV1['models']>[number];

/** A newly narrower catalog limit must not be bypassed by an older approved declaration. */
export function catalogRequiresModelReview(published: Model, declared: Model | undefined): boolean {
  return (
    (published.kind === 'chat' && declared?.kind !== 'chat') ||
    (published.capabilities?.streaming === true && declared?.capabilities?.streaming !== true) ||
    (published.limits?.context_tokens !== undefined &&
      (declared?.limits?.context_tokens === undefined ||
        declared.limits.context_tokens > published.limits.context_tokens)) ||
    (published.limits?.max_output_tokens !== undefined &&
      (declared?.limits?.max_output_tokens === undefined ||
        declared.limits.max_output_tokens > published.limits.max_output_tokens))
  );
}

export function catalogProfilesMatch(
  saved: ProviderDefinitionV1,
  published: ProviderDefinitionV1,
  route: string,
  model: string,
): boolean {
  const local = resolveProviderProfile(saved, route, model);
  const current = resolveProviderProfile(published, route, model);
  return (
    local !== undefined && current !== undefined && canonicalJson(local) === canonicalJson(current)
  );
}

// Object identity deliberately excludes signed updates, directory listings and private drafts.
export function packagedChat(published: ProviderDefinitionV1 | undefined): boolean {
  return published !== undefined && published === bundledProviderSetup(published.id);
}

export function tryStreaming(model: Model): Model {
  if (model.capabilities?.streaming !== undefined) return model;
  return { ...model, capabilities: { ...model.capabilities, streaming: true } };
}

/** Match the exact qualified route and numeric bounds, not merely a roster row. */
export function permitsCatalogDeployment(
  published: ProviderDefinitionV1 | undefined,
  saved: ProviderDefinitionV1,
  route: string,
  model: string,
  now: number,
  interactive = false,
): boolean {
  if (published === undefined || published.id !== saved.id) return false;
  const matches = ({ id, route: declared = 'default' }: Model) =>
    id === model && declared === route;
  const current = published.models?.find(matches);
  const local = saved.models?.find(matches);
  const qualified = (entry: Model | undefined): entry is Model =>
    entry?.kind === 'chat' &&
    (entry.capabilities?.streaming === true ||
      (interactive && packagedChat(published) && entry.capabilities?.streaming === undefined)) &&
    ((entry.limits?.context_tokens !== undefined && entry.limits.max_output_tokens !== undefined) ||
      (interactive && packagedChat(published))) &&
    !isProviderModelRetired(entry, now);
  if (!qualified(current) || !qualified(local) || catalogRequiresModelReview(current, local))
    return false;
  const expected = previewProviderRoute(published, route);
  return (
    expected !== undefined &&
    expected.routeKey === previewProviderRoute(saved, route)?.routeKey &&
    catalogProfilesMatch(saved, published, route, model)
  );
}
