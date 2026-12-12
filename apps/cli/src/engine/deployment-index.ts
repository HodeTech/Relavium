import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';
type Model = NonNullable<ProviderDefinitionV1['models']>[number];

interface Index {
  readonly byRoute: ReadonlyMap<string, ReadonlyMap<string, Model>>;
  readonly byModel: ReadonlyMap<string, ReadonlyMap<string, Model>>;
}

const indexes = new WeakMap<ProviderDefinitionV1, Index>();

/** The provider has already been selected. Keep route and opaque ID in
 * separate maps so case, slashes and repeated upstream names survive. */
export function deploymentIndex(definition: ProviderDefinitionV1): Index {
  const existing = indexes.get(definition);
  if (existing) return existing;
  const byRoute = new Map<string, Map<string, Model>>();
  const byModel = new Map<string, Map<string, Model>>();
  for (const model of definition.models ?? []) {
    const route = model.route ?? 'default';
    const variants = byModel.get(model.id) ?? new Map<string, Model>();
    const models = byRoute.get(route) ?? new Map<string, Model>();
    models.set(model.id, model);
    variants.set(route, model);
    byModel.set(model.id, variants);
    byRoute.set(route, models);
  }
  const index = { byRoute, byModel };
  indexes.set(definition, index);
  return index;
}
