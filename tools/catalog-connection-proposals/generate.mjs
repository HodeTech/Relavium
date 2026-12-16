// Package setup proposals from the catalog publisher's audited normalized candidate.
// The executable verifies these as provider definitions and stages operator drafts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { proposalData, proposalModule } from './module.mjs';

const [
  candidatePath,
  sourceCommit,
  publicPath,
  publicationCommit,
  baselinePath,
  providerId,
  routeId,
  modelId,
] = process.argv.slice(2);
const validCommit = (value) => /^[a-f0-9]{40}$/u.test(value ?? '');
if (
  candidatePath === undefined ||
  publicPath === undefined ||
  !validCommit(sourceCommit) ||
  !validCommit(publicationCommit)
) {
  throw new Error(
    'Supply the normalized candidate, publisher SHA, reviewed Pages catalog and Pages SHA.',
  );
}
const candidate = JSON.parse(readFileSync(candidatePath, 'utf8'));
if (candidate.schemaVersion !== 1 || !Array.isArray(candidate.providers)) {
  throw new Error('Expected a version 1 normalized catalog candidate.');
}
const publication = JSON.parse(readFileSync(publicPath, 'utf8'));
if (
  publication.schema !== 1 ||
  publication.mode !== 'public' ||
  !Array.isArray(publication.models)
) {
  throw new Error('Expected the reviewed public Pages catalog.');
}
const deployment = (provider, route, model) => JSON.stringify([provider, route, model]);
const remaining = new Set(
  publication.models.map(({ provider, route, id }) => deployment(provider, route, id)),
);
if (remaining.size !== publication.models.length)
  throw new Error('Duplicate published deployment.');
const providers = candidate.providers
  .flatMap((provider) => {
    const models = provider.models.filter(({ route = 'default', id }) =>
      remaining.delete(deployment(provider.id, route, id)),
    );
    if (models.length === 0) return [];
    const routes = new Set(models.map(({ route = 'default' }) => route));
    return [
      {
        ...provider,
        ...(provider.routes === undefined
          ? {}
          : { routes: provider.routes.filter(({ id }) => routes.has(id)) }),
        ...(provider.model_overrides === undefined
          ? {}
          : {
              model_overrides: provider.model_overrides.filter((patch) =>
                models.some((model) => model.id === patch.model),
              ),
            }),
        models,
      },
    ];
  })
  .sort((first, second) => (first.id < second.id ? -1 : Number(first.id > second.id)));
if (remaining.size > 0)
  throw new Error('A published deployment is missing from the source candidate.');
const proofs = new Map((candidate.evidence ?? []).map((record) => [record.id, record]));
const hasToolProof = (provider, route, model) => {
  const target = [provider, route, model].join('/');
  const proof = proofs.get('tool-round-trip-' + createHash('sha256').update(target).digest('hex'));
  return proof?.method === 'contract' && proof.provider === provider && proof.appliesTo === target;
};
const toolQualifications = providers.flatMap(({ id: provider, models }) =>
  models.flatMap(({ route = 'default', id: model, capabilities }) =>
    capabilities?.tools === true && hasToolProof(provider, route, model)
      ? [{ provider, route, model, sourceCommit }]
      : [],
  ),
);
// Release-reviewed local projection. HTTP directory data never reaches this generator.
const features = publication.models.map(
  ({
    provider,
    route,
    id,
    capabilities,
    toolCalling,
    reasoning,
    cache,
    prices,
    pricingIncomplete,
    limits,
  }) => {
    if (!capabilities || !toolCalling || !reasoning || !cache)
      throw new Error('Missing model evidence.');
    const { streaming, vision, videoInput, audioInput, structuredOutput } = capabilities;
    const { effortValues, effortForwarded, effortAliases, toggle } = reasoning;
    return {
      provider,
      route,
      id,
      tools: toolCalling.status,
      streaming,
      vision,
      videoInput,
      audioInput,
      structuredOutput,
      reasoning: reasoning.status,
      effortValues,
      effortForwarded,
      effortAliases,
      toggle,
      cache: cache.mode,
      contextLabel: limits?.context_label,
      pricingIncomplete,
      prices,
    };
  },
);
let output = {
  sourceCommit,
  publicationCommit,
  features,
  ...(toolQualifications.length === 0 ? {} : { toolQualifications }),
  providers,
};
if (baselinePath !== undefined) {
  const baseline = proposalData(readFileSync(baselinePath, 'utf8'));
  if (
    baseline.publicationCommit !== publicationCommit ||
    !Array.isArray(baseline.features) ||
    JSON.stringify(baseline.features) !== JSON.stringify(features) ||
    !validCommit(baseline.sourceCommit) ||
    !providerId ||
    !routeId ||
    !modelId
  )
    throw new Error('Supply the matching baseline and exact provider, route and model.');
  const matches = ({ route = 'default', id }) => route === routeId && id === modelId;
  const before = baseline.providers.find(({ id }) => id === providerId);
  const after = providers.find(({ id }) => id === providerId);
  const original = before?.models.find(matches);
  const qualified = after?.models.find(matches);
  const core = (definition, model) => [
    { ...definition, models: undefined },
    { ...model, capabilities: undefined },
  ];
  if (
    original?.capabilities?.streaming !== true ||
    original.capabilities.tools === false ||
    !hasToolProof(providerId, routeId, modelId) ||
    qualified?.capabilities?.streaming !== true ||
    qualified.capabilities.tools !== true ||
    JSON.stringify(core(before, original)) !== JSON.stringify(core(after, qualified))
  )
    throw new Error('Expected tool qualification for the same reviewed deployment.');
  original.capabilities.tools = true;
  output = {
    sourceCommit: baseline.sourceCommit,
    features: baseline.features,
    publicationCommit,
    toolQualifications: [
      ...(baseline.toolQualifications ?? []).filter(
        ({ provider, route, model }) =>
          provider !== providerId || route !== routeId || model !== modelId,
      ),
      { provider: providerId, route: routeId, model: modelId, sourceCommit },
    ],
    providers: baseline.providers,
  };
}
process.stdout.write(proposalModule(output));
