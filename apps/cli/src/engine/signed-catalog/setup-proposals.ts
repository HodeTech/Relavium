import { isDeepStrictEqual } from 'node:util';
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
const publishedText = z
  .string()
  .max(768)
  .regex(/^[^\p{Cc}\p{Cf}\u2028\u2029]+$/u);
const numeric = z
  .string()
  .regex(/^\d+(?:\.\d+)?$/u)
  .max(48);
// Informational prices must never enter the spend ledger as a verified rate.
const observation = z.strictObject({
  scope: publishedText,
  unit: publishedText,
  route: ProviderRouteIdSchema,
  evidence_ref: publishedText,
  observation_only: z.boolean().optional(),
  notes: z.array(publishedText).optional(),
  effective_from: publishedText.optional(),
  effective_until: publishedText.optional(),
  starts_on: publishedText.optional(),
  ends_on: publishedText.optional(),
  min_input_tokens: numeric.optional(),
  max_input_tokens: numeric.optional(),
  rates: z.array(
    z.strictObject({
      meter: publishedText,
      amount: numeric,
      per: numeric,
      quantity_unit: publishedText,
      condition: publishedText.optional(),
    }),
  ),
});
const features = z.strictObject({
  contextLabel: publishedText.optional(),
  pricingIncomplete: z.boolean().optional(),
  prices: z.array(observation),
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

// Only normalize a fully verified definition. Mixed or edited providers must
// not acquire chat capabilities from a matching model ID alone.
export function matchBundledSetup(definition: ProviderDefinitionV1): ProviderDefinitionV1 {
  const local = bundledProviderSetup(definition.id);
  if (local === undefined) return definition;
  if (isDeepStrictEqual(local, definition)) return local;
  // Stable 1/1–1/3 shipped the exact previous OpenRouter definition.
  // Reconstruct it from the reviewed local data only. Never add models
  // to an installed generation or match an arbitrary signed subset.
  if (local.id === 'openrouter') {
    const prior = filterSetup(
      local,
      new Set([
        'model:' + catalogDeploymentId('openrouter', 'default', 'juice/juice-1'),
        'model:' + catalogDeploymentId('openrouter', 'default', 'qwen/qwen3.8-flash-next'),
      ]),
    );
    if (isDeepStrictEqual(prior, definition)) return prior;
  }
  return definition;
}

const filteredBundled = new WeakSet<ProviderDefinitionV1>();

export function isBundledSetup(definition: ProviderDefinitionV1): boolean {
  return definition === bundledProviderSetup(definition.id) || filteredBundled.has(definition);
}

/** Only this subtractive projection can preserve a previously verified match.
 * Never compare a reduced, untrusted definition against the bundled subset. */
export function filterSetup(
  definition: ProviderDefinitionV1,
  blocked: ReadonlySet<string>,
): ProviderDefinitionV1 {
  if (blocked.size === 0) return definition;
  const routeAllowed = (route: string) => !blocked.has('route:' + definition.id + '/' + route);
  const routes = definition.routes?.filter(({ id }) => routeAllowed(id));
  const models = definition.models?.filter(
    ({ id, route = 'default' }) =>
      routeAllowed(route) && !blocked.has('model:' + catalogDeploymentId(definition.id, route, id)),
  );
  if (models?.length === definition.models?.length && routes?.length === definition.routes?.length)
    return definition;
  const filtered = {
    ...definition,
    ...(routes === undefined ? {} : { routes }),
    ...(models === undefined ? {} : { models }),
  };
  if (isBundledSetup(definition)) filteredBundled.add(filtered);
  return filtered;
}

function setupProposals() {
  if (prepared !== undefined) return prepared;
  // Decode the packaged JSON only when the setup directory is first needed.
  const data: unknown = JSON.parse(generated);
  const setup = manifest.parse(data);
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
  const aliases = Object.entries(row.effortAliases ?? {}).map(
    ([from, to]) => from + ' maps to ' + to,
  );
  const effort = row.effortForwarded
    ? 'forwarded'
    : (row.effortValues?.join(', ') ?? (row.toggle ? 'on/off' : undefined));
  return [
    'Provider input ' +
      inputs.join(', ') +
      ' · Output text' +
      (row.structuredOutput ? ' / JSON' : ''),
    ...(row.audioInput || row.videoInput || row.vision
      ? ['Interactive chat input · Text only']
      : []),
    'Provider tools ' + row.tools + ' · Cache ' + row.cache.replaceAll('_', ' '),
    'Reasoning ' + row.reasoning.replaceAll('_', ' ') + (effort ? ' · Effort ' + effort : ''),
    ...(row.contextLabel ? ['Provider context ' + row.contextLabel] : []),
    ...(aliases.length ? ['Provider mapping ' + aliases.join(', ')] : []),
  ];
}

export function describePrices(facts: CatalogFeatures): string[] {
  const scope = facts.pricingIncomplete
    ? [
        'Partial public pricing · Some rates are unavailable. Check the provider for applicable charges.',
      ]
    : [];
  if (facts.prices.length === 0)
    return scope.length ? scope : ['No public price recorded · Check the provider for charges.'];
  return [
    ...scope,
    'Published prices · Check your account for actual charges',
    ...facts.prices.flatMap((item) => {
      const bounds = [
        item.min_input_tokens ? 'from ' + item.min_input_tokens : undefined,
        item.max_input_tokens ? 'through ' + item.max_input_tokens : undefined,
      ]
        .filter(Boolean)
        .join(' ');
      return [
        item.scope + (bounds ? ' · ' + bounds + ' input tokens' : ''),
        ...(item.starts_on ? ['Starts on ' + item.starts_on] : []),
        ...(item.ends_on ? ['Ends on ' + item.ends_on] : []),
        ...(item.effective_from ? ['Effective from ' + item.effective_from] : []),
        ...(item.effective_until ? ['Effective until ' + item.effective_until] : []),
        (item.observation_only ? 'Observation only · ' : '') + 'Evidence ' + item.evidence_ref,
        ...item.rates.map(
          (rate) =>
            rate.meter.replaceAll('_', ' ') +
            (rate.condition ? ' (' + rate.condition + ')' : '') +
            ' · ' +
            rate.amount +
            ' ' +
            item.unit +
            ' per ' +
            (rate.per === '1000000' ? '1M' : rate.per) +
            ' ' +
            rate.quantity_unit.replaceAll('_', ' '),
        ),
        ...(item.notes ?? []),
      ];
    }),
  ];
}
