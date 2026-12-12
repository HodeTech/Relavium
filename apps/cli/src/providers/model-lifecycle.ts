import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';

type ModelDeclaration = NonNullable<ProviderDefinitionV1['models']>[number];

export function isProviderModelRetired(model: ModelDeclaration, now: number): boolean {
  return (
    model.status === 'retired' ||
    (model.retires_at !== undefined && Date.parse(model.retires_at) <= now)
  );
}
