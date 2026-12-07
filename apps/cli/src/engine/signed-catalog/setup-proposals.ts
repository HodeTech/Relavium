import {
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import { z } from 'zod/v4';

import { containsProviderCredentialText } from '../../providers/definition-text-safety.js';

import generated from './setup-proposals.generated.json' with { type: 'json' };

const commit = z.string().regex(/^[a-f0-9]{40}$/u);
const manifest = z.strictObject({
  sourceCommit: commit,
  publicationCommit: commit,
  toolQualifications: z
    .array(
      z.strictObject({
        provider: CustomProviderIdentitySchema,
        route: ProviderRouteIdSchema,
        model: UpstreamModelIdSchema,
        sourceCommit: commit,
      }),
    )
    .optional(),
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
let prepared:
  | {
      readonly byId: ReadonlyMap<string, ProviderDefinitionV1>;
      readonly toolQualifications: ReadonlySet<string>;
    }
  | undefined;

/** Release-reviewed setup data. The signed catalog alone can supply catalog rate authority. */
export function bundledProviderSetup(id: string): ProviderDefinitionV1 | undefined {
  return setupProposals().byId.get(id);
}

function setupProposals() {
  if (prepared !== undefined) return prepared;
  const setup = manifest.parse(generated);
  prepared = {
    byId: new Map(setup.providers.map((definition) => [definition.id, definition])),
    toolQualifications: new Set(
      setup.toolQualifications?.map(({ provider, route, model }) =>
        catalogDeploymentId(provider, route, model),
      ),
    ),
  };
  return prepared;
}

export function bundledToolQualification(deployment: string): boolean {
  return setupProposals().toolQualifications.has(deployment);
}

export function bundledProviderDefinitions(): readonly ProviderDefinitionV1[] {
  return [...setupProposals().byId.values()];
}
