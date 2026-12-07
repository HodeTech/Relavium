import {
  ProviderDefinitionV1Schema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { z } from 'zod/v4';

import { containsProviderCredentialText } from '../../providers/definition-text-safety.js';

import generated from './setup-proposals.generated.json' with { type: 'json' };

const manifest = z.strictObject({
  sourceCommit: z.string().regex(/^[a-f0-9]{40}$/u),
  publicationCommit: z.string().regex(/^[a-f0-9]{40}$/u),
  providers: z
    .array(ProviderDefinitionV1Schema)
    .min(1)
    .max(256)
    .refine(
      (providers) =>
        new Set(providers.map(({ id }) => id)).size === providers.length &&
        !providers.some(containsProviderCredentialText),
    ),
});
let byId: ReadonlyMap<string, ProviderDefinitionV1> | undefined;

/** Release-reviewed setup data. The signed catalog alone can supply catalog rate authority. */
export function bundledProviderSetup(id: string): ProviderDefinitionV1 | undefined {
  return bundledProviderDefinitionsById().get(id);
}

function bundledProviderDefinitionsById(): ReadonlyMap<string, ProviderDefinitionV1> {
  return (byId ??= new Map(
    manifest.parse(generated).providers.map((definition) => [definition.id, definition]),
  ));
}

export function bundledProviderDefinitions(): readonly ProviderDefinitionV1[] {
  return [...bundledProviderDefinitionsById().values()];
}
