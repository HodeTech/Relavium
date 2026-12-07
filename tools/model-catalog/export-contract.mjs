import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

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
execFileSync('pnpm', ['--filter', '@relavium/shared', 'build'], {
  cwd: repo,
  stdio: ['ignore', 2, 2],
});
execFileSync(
  'pnpm',
  [
    '--filter',
    'relavium',
    'exec',
    'tsup',
    '--config',
    '../../tools/model-catalog/contract.tsup.mjs',
    '--out-dir',
    outputDirectory,
  ],
  { cwd: repo, stdio: ['ignore', 2, 2] },
);

const validator = 'catalog-contract-v1.mjs';
const schema = 'catalog-bundle-v1.schema.json';
const examples = 'catalog-bundle-v1.cases.json';
const validatorPath = join(outputDirectory, validator);
const zodLicense = readFileSync(join(repo, 'packages/shared/node_modules/zod/LICENSE'), 'utf8');
const bundledCode = readFileSync(validatorPath, 'utf8');
writeFileSync(validatorPath, '/* Bundled dependency: Zod\n' + zodLicense + '\n*/\n' + bundledCode);
// eslint-disable-next-line no-restricted-syntax -- Load the standalone artifact built above in the newly created directory.
const { describeCatalogV1, validateCatalogV1, validateCatalogRevocations } = await import(
  pathToFileURL(validatorPath).href
);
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
const cases = [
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
if (
  cases.some(
    ({ subject, valid, payload }) =>
      (subject === 'bundle' ? validateCatalogV1(payload) : validateCatalogRevocations(payload)) !==
      valid,
  )
)
  throw new Error('The catalog contract fixture results have changed.');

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
process.stdout.write(JSON.stringify(artifact(manifest)) + '\n');
