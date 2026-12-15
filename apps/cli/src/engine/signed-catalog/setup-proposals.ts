import {
  ProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import { catalogDeploymentId } from '@relavium/shared/signed-catalog';
import { z } from 'zod/v4';

import { containsProviderCredentialText } from '../../providers/definition-text-safety.js';

import generated from './setup-proposals.generated.js';

const commit = z.string().regex(/^[a-f0-9]{40}$/u);
const effort = z.string().regex(/^[a-z0-9_-]{1,32}$/u);
const features = z.strictObject({
  provider: ProviderIdentitySchema,
  route: ProviderRouteIdSchema,
  id: UpstreamModelIdSchema,
  tools: z.enum(['verified', 'advertised', 'documented', 'unsupported', 'unverified']),
  streaming: z.boolean().optional(),
  vision: z.boolean().optional(),
  videoInput: z.boolean().optional(),
  audioInput: z.boolean().optional(),
  structuredOutput: z.boolean().optional(),
  reasoning: z.enum(['documented', 'advertised', 'unsupported', 'unverified', 'no_effort_control']),
  effortValues: z.array(effort).max(16).optional(),
  effortForwarded: z.literal(true).optional(),
  effortAliases: z.record(effort, effort).optional(),
  toggle: z.literal(true).optional(),
  cache: z.enum(['unverified', 'automatic', 'explicit', 'automatic_and_explicit', 'unsupported']),
});
export type CatalogFeatures = z.infer<typeof features>;
const manifest = z.strictObject({
  features: z.array(features),
  sourceCommit: commit,
  publicationCommit: commit,
  toolQualifications: z
    .array(
      z.strictObject({
        provider: ProviderIdentitySchema,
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
      readonly facts: ReadonlyMap<string, CatalogFeatures>;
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
  const facts = new Map(
    setup.features.map((row) => [catalogDeploymentId(row.provider, row.route, row.id), row]),
  );
  const selected = setup.providers.flatMap((provider) =>
    (provider.models ?? []).map((row) =>
      catalogDeploymentId(provider.id, row.route ?? 'default', row.id),
    ),
  );
  if (
    facts.size !== setup.features.length ||
    facts.size !== selected.length ||
    selected.some((key) => !facts.has(key))
  )
    throw new Error('Invalid packaged capability inventory.');
  prepared = {
    facts,
    byId: new Map(setup.providers.map((definition) => [definition.id, definition])),
    toolQualifications: new Set(
      setup.toolQualifications?.map(({ provider, route, model }) =>
        catalogDeploymentId(provider, route, model),
      ),
    ),
  };
  return prepared;
}

export function bundledFeatures(provider: string, route: string, model: string) {
  return setupProposals().facts.get(catalogDeploymentId(provider, route, model));
}

export function bundledToolQualification(deployment: string): boolean {
  return setupProposals().toolQualifications.has(deployment);
}

export function bundledProviderDefinitions(): readonly ProviderDefinitionV1[] {
  return [...setupProposals().byId.values()];
}

/** Public model facts describe the provider, separately from installed/account support. */
export function describeFeatures(row: CatalogFeatures): string[] {
  const inputs = [
    'text',
    ...(row.vision ? ['image'] : []),
    ...(row.videoInput ? ['video'] : []),
    ...(row.audioInput ? ['audio'] : []),
  ];
  const aliases = Object.entries(row.effortAliases ?? {}).map(([from, to]) => from + ' → ' + to);
  const effort = row.effortForwarded
    ? 'forwarded'
    : (row.effortValues?.join(', ') ?? (row.toggle ? 'on/off' : undefined));
  return [
    'Provider input ' +
      inputs.join(', ') +
      ' · Output text' +
      (row.structuredOutput ? ' / JSON' : ''),
    'Provider tools ' + row.tools + ' · Cache ' + row.cache.replaceAll('_', ' '),
    'Reasoning ' + row.reasoning.replaceAll('_', ' ') + (effort ? ' · Effort ' + effort : ''),
    ...(aliases.length ? ['Provider mapping ' + aliases.join(', ')] : []),
  ];
}
