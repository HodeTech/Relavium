// Package setup proposals from the catalog publisher's audited normalized candidate.
// The executable verifies these as provider definitions and stages operator drafts.
import { readFileSync } from 'node:fs';

const [candidatePath, sourceCommit, publicPath, publicationCommit] = process.argv.slice(2);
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
        models,
      },
    ];
  })
  .sort((first, second) => (first.id < second.id ? -1 : Number(first.id > second.id)));
if (remaining.size > 0)
  throw new Error('A published deployment is missing from the source candidate.');
process.stdout.write(
  JSON.stringify({ sourceCommit, publicationCommit, providers }, null, 2) + '\n',
);
