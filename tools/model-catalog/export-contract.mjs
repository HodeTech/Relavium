import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { proposalData } from '../catalog-connection-proposals/module.mjs';

const [output, ...rest] = process.argv.slice(2);
if (output === undefined || rest.length !== 0) {
  process.stderr.write(
    'Usage: node tools/model-catalog/export-contract.mjs <new-output-directory>\n',
  );
  process.exit(2);
}

const repo = fileURLToPath(new URL('../../', import.meta.url));
const outputDirectory = resolve(output);
mkdirSync(outputDirectory);
const shared = join(repo, 'packages/shared');
const cli = join(repo, 'apps/cli');
execFileSync(
  process.execPath,
  [join(shared, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
  {
    cwd: shared,
    stdio: ['ignore', 2, 2],
  },
);
execFileSync(
  process.execPath,
  [
    join(cli, 'node_modules/tsup/dist/cli-default.js'),
    '--config',
    '../../tools/model-catalog/contract.tsup.mjs',
    '--out-dir',
    outputDirectory,
  ],
  { cwd: cli, stdio: ['ignore', 2, 2] },
);

const validator = 'catalog-contract-v1.mjs';
const schema = 'catalog-bundle-v1.schema.json';
const examples = 'catalog-bundle-v1.cases.json';
const validatorPath = join(outputDirectory, validator);
const zodLicense = readFileSync(join(repo, 'packages/shared/node_modules/zod/LICENSE'), 'utf8');
const bundledCode = readFileSync(validatorPath, 'utf8');
writeFileSync(validatorPath, '/* Bundled dependency: Zod\n' + zodLicense + '\n*/\n' + bundledCode);
// eslint-disable-next-line no-restricted-syntax -- Load the standalone artifact built above in the newly created directory.
const validatorModule = await import(pathToFileURL(validatorPath).href);
const { describeCatalogV1, validateCatalogV1, validateCatalogRevocations, reviewCatalogV1 } =
  validatorModule;
const exchange = JSON.parse(
  readFileSync(
    join(repo, 'apps/cli/src/engine/signed-catalog/fixtures/publisher-v1/offline.json'),
    'utf8',
  ),
);
const manifestPayload = JSON.parse(
  Buffer.from(exchange.manifest.payload, 'base64').toString('utf8'),
);
const transfer = Buffer.from(exchange.bundle, 'base64');
const payload = manifestPayload.bundle.compression === 'gzip' ? gunzipSync(transfer) : transfer;
const bundle = JSON.parse(payload.toString('utf8'));
const provider = {
  schema_version: 1,
  id: 'catalog-fixture',
  name: 'Catalog fixture',
  protocol: 'openai-chat',
  base_url: 'https://inference.example.test/v1',
  auth: { mode: 'bearer' },
  models: [
    { id: 'Lab/Model', kind: 'chat', limits: { context_tokens: 8192, max_output_tokens: 512 } },
  ],
};
const effectiveFrom = '2026-12-06T00:00:00Z';
const source = {
  id: 'fixture-rate',
  provider: provider.id,
  appliesTo: 'catalog-fixture/default/Lab/Model',
  sourceUrl: 'https://inference.example.test/prices',
  retrievedAt: effectiveFrom,
  effectiveFrom,
  method: 'published_documentation',
};
const reviewed = {
  ...bundle,
  providers: [provider],
  prices: [
    {
      provider: provider.id,
      route: 'default',
      model: 'Lab/Model',
      unit: 'USD',
      scale: 8,
      effectiveFrom,
      rates: [
        { meter: 'input_tokens', amount: '0.1', per: 1_000_000, quantityUnit: 'tokens' },
        { meter: 'output_tokens', amount: '0.1', per: 1_000_000, quantityUnit: 'tokens' },
      ],
      evidenceRef: source.id,
      contextTiers: [],
    },
  ],
  evidence: [source],
};
const model = provider.models[0];
const responses = {
  id: 'responses',
  protocol: 'openai-responses',
  base_url: 'https://responses.example.test/v1',
  auth: { mode: 'bearer' },
};
const mixed = {
  ...reviewed,
  providers: [
    {
      ...provider,
      routes: [responses],
      models: [
        { ...model, capabilities: { tools: true, streaming: true } },
        { ...model, route: responses.id },
      ],
    },
  ],
};
const proof = {
  ...source,
  id: 'tool-round-trip-' + createHash('sha256').update(source.appliesTo).digest('hex'),
  method: 'contract',
};
const cases = [
  {
    name: 'same exact model on Chat and Responses',
    subject: 'bundle',
    valid: true,
    payload: mixed,
  },
  {
    name: 'duplicate deployment on one route',
    subject: 'bundle',
    valid: false,
    payload: {
      ...reviewed,
      providers: [{ ...provider, models: [model, { ...model, route: 'default' }] }],
    },
  },
  {
    name: 'incompatible cross-protocol model patch',
    subject: 'bundle',
    valid: false,
    payload: {
      ...mixed,
      providers: [
        {
          ...mixed.providers[0],
          model_overrides: [{ model: model.id, compat: { output_field: 'max_tokens' } }],
        },
      ],
    },
  },
  {
    name: 'unknown required behavior',
    subject: 'bundle',
    valid: false,
    payload: { ...reviewed, requiredFeatures: ['unsupported'] },
  },
  {
    name: 'proof on the exact qualified deployment',
    subject: 'review',
    valid: true,
    payload: { ...mixed, evidence: [source, proof] },
  },
  {
    name: 'stale tool proof moved to a different route',
    subject: 'review',
    valid: false,
    payload: {
      ...mixed,
      evidence: [source, { ...proof, appliesTo: 'catalog-fixture/responses/Lab/Model' }],
    },
  },
  {
    name: 'price moved across routes with unchanged evidence',
    subject: 'bundle',
    valid: false,
    payload: { ...mixed, prices: [{ ...reviewed.prices[0], route: responses.id }] },
  },
  {
    name: 'route withdrawal cannot include a model',
    subject: 'revocations',
    valid: false,
    payload: [{ kind: 'route', id: source.appliesTo, reason: 'security' }],
  },
  { name: 'reviewed deployment and rate', subject: 'bundle', valid: true, payload: reviewed },
  { name: 'wire-only publisher fixture', subject: 'bundle', valid: false, payload: bundle },
  {
    name: 'rate evidence for a different deployment',
    subject: 'bundle',
    valid: false,
    payload: { ...reviewed, evidence: [{ ...source, appliesTo: 'catalog-fixture/default/Other' }] },
  },
  {
    name: 'exact model withdrawal',
    subject: 'revocations',
    valid: true,
    payload: [{ kind: 'model', id: 'catalog-fixture/default/Lab/Model', reason: 'integrity' }],
  },
  {
    name: 'duplicate scope',
    subject: 'revocations',
    valid: false,
    payload: [
      { kind: 'provider', id: 'catalog-fixture', reason: 'security' },
      { kind: 'provider', id: 'catalog-fixture', reason: 'integrity' },
    ],
  },
  {
    name: 'missing route part',
    subject: 'revocations',
    valid: false,
    payload: [{ kind: 'model', id: 'catalog-fixture/Lab', reason: 'integrity' }],
  },
];
const validators = {
  bundle: validateCatalogV1,
  revocations: validateCatalogRevocations,
  review: (payload) => reviewCatalogV1(payload) !== null,
};
for (const { name, subject, valid, payload } of cases) {
  if (validators[subject](payload) !== valid)
    throw new Error('Unexpected catalog contract result for ' + name);
}

function writeJson(path, value) {
  writeFileSync(join(outputDirectory, path), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
writeJson(schema, describeCatalogV1());
writeJson(examples, cases);

function artifact(name) {
  return {
    name,
    sha256: createHash('sha256')
      .update(readFileSync(join(outputDirectory, name)))
      .digest('hex'),
  };
}
const manifest = 'contract.json';
writeJson(manifest, {
  version: 1,
  validator: artifact(validator),
  schema: artifact(schema),
  examples: artifact(examples),
});
// The setup and directory are review inputs only. Keep them outside the executable contract.
const directoryPath = join(outputDirectory, 'directory-seed.mjs');
// eslint-disable-next-line no-restricted-syntax -- Import the bundled directory in this export's fresh directory.
const { CATALOG_DIRECTORY_SEED } = await import(pathToFileURL(directoryPath).href);
unlinkSync(directoryPath);
const client = 'client-review-v1.json';
const setup = proposalData(
  readFileSync(
    join(repo, 'apps/cli/src/engine/signed-catalog/setup-proposals.generated.ts'),
    'utf8',
  ),
);
writeJson(client, { version: 1, setup, directory: CATALOG_DIRECTORY_SEED });
const nativePath = join(outputDirectory, 'native-review.mjs');
// eslint-disable-next-line no-restricted-syntax -- Import the metadata built alongside the directory.
const { nativeReview } = await import(pathToFileURL(nativePath).href);
unlinkSync(nativePath);
const native = 'native-review-v1.json';
writeJson(native, nativeReview);
process.stdout.write(
  JSON.stringify({ ...artifact(manifest), client: artifact(client), native: artifact(native) }) +
    '\n',
);
