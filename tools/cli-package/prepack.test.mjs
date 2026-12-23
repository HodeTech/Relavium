import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { syntheticNativeAssets } from '../native-fs/fixture.mjs';

// The orchestrator runs from a copied tooling tree with a fake tsup that only records that it ran,
// so no case can rebuild the real CLI even if the orchestration regresses.
const tooling = fileURLToPath(new URL('../', import.meta.url));
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-prepack-orchestrator-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
let count = 0;

function fixture({ buildExit = 0, tsup: installed = true, finalizer } = {}) {
  count += 1;
  const root = join(scratch, `repository-${count}`);
  for (const path of [
    'cli-package/prepack.mjs',
    'native-fs/assets.mjs',
    'native-fs/catalog.mjs',
    'cli-package/finalize.mjs',
    'cli-package/source-map.mjs',
    'ci/code-unit.mjs',
    'ci/tool-entry.mjs',
    'cli-package/files.mjs',
    'cli-package/paths.mjs',
    'bundle-closure/closure.mjs',
    'bundle-closure/inventory.mjs',
    'bundle-closure/check.mjs',
  ]) {
    mkdirSync(dirname(join(root, 'tools', path)), { recursive: true });
    copyFileSync(join(tooling, path), join(root, 'tools', path));
  }
  symlinkSync(
    fileURLToPath(new URL('../../node_modules', import.meta.url)),
    join(root, 'node_modules'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  if (finalizer !== undefined) {
    // The real staging check and error class, with a stand-in for the finalization itself.
    const tools = join(root, 'tools', 'cli-package');
    copyFileSync(join(tools, 'finalize.mjs'), join(tools, 'finalize-real.mjs'));
    writeFileSync(
      join(tools, 'finalize.mjs'),
      `export { CANDIDATE_STAGING_ENV, CandidateFinalizationError, assertPrivateStaging } from './finalize-real.mjs';\n` +
        `import { BundleClosureError } from '../bundle-closure/closure.mjs';\n` +
        `import { AssertionError } from 'node:assert/strict';\n` +
        `import { writeFileSync } from 'node:fs';\n` +
        `export function finalizeCandidate(options) {\n${finalizer}\n}\n` +
        `void BundleClosureError, AssertionError, writeFileSync;\n`,
    );
  }
  const cli = join(root, 'apps', 'cli');
  const tsup = join(cli, 'node_modules', 'tsup');
  const marker = join(root, 'build-ran');
  mkdirSync(cli, { recursive: true });
  syntheticNativeAssets(root);
  writeFileSync(join(cli, 'package.json'), JSON.stringify({ name: 'relavium', dependencies: {} }));
  if (!installed) return { root, cli, marker };
  mkdirSync(join(tsup, 'dist'), { recursive: true });
  writeFileSync(
    join(tsup, 'package.json'),
    JSON.stringify({ name: 'tsup', type: 'module', bin: { tsup: 'dist/cli.js' } }),
  );
  writeFileSync(
    join(tsup, 'dist', 'cli.js'),
    `import { appendFileSync } from 'node:fs';\n` +
      `appendFileSync(${JSON.stringify(marker)}, (process.env.RELAVIUM_CLI_CANDIDATE_STAGING ?? 'ordinary') + '\\n');\n` +
      `console.log('ESM Build start');\nprocess.exit(${buildExit});\n`,
  );
  return { root, cli, marker };
}

function prepack({ cli, root }, { cwd = cli, staging } = {}) {
  const env = { ...process.env };
  delete env.RELAVIUM_CLI_CANDIDATE_STAGING;
  if (staging !== undefined) env.RELAVIUM_CLI_CANDIDATE_STAGING = staging;
  const result = spawnSync(process.execPath, [join(root, 'tools', 'cli-package', 'prepack.mjs')], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 20_000,
  });
  assert.equal(result.error, undefined);
  return result;
}

function privateStaging() {
  count += 1;
  const staging = join(scratch, `staging-${count}`);
  mkdirSync(staging);
  chmodSync(staging, 0o700);
  return staging;
}

test('prepack runs only in the CLI package directory', () => {
  const candidate = fixture();
  const result = prepack(candidate, { cwd: candidate.root });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /✗ CLI prepack must run in its package directory/u);
  assert.equal(existsSync(candidate.marker), false);
});

test('an unusable staging directory refuses before anything is built', () => {
  for (const staging of ['relative', join(scratch, 'absent')]) {
    const candidate = fixture();
    const result = prepack(candidate, { staging });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CLI candidate finalization refused: STAGING_PATH/u);
    assert.equal(existsSync(candidate.marker), false);
  }
});

test('a second prepack into a sealed staging refuses before anything is built', () => {
  // The staging of a sealed candidate: the finalizer's record, the metafile, the staged maps and the
  // private manifest (ADR-0111's post-receipt rebuild refusal; Step 9a.2b).
  const candidate = fixture();
  const staging = privateStaging();
  const sealed = {
    'finalized.json': '{"version":1}',
    'metafile-esm.json': '{"outputs":{}}',
    'manifest.json': '{"version":1}',
  };
  for (const [name, text] of Object.entries(sealed)) writeFileSync(join(staging, name), text);
  mkdirSync(join(staging, 'maps'));
  writeFileSync(join(staging, 'maps', 'index.js.map'), '{"version":3}');
  const result = prepack(candidate, { staging });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /CLI candidate finalization refused: STAGING_NOT_EMPTY/u);
  assert.equal(existsSync(candidate.marker), false);
  assert.deepEqual(readdirSync(staging).sort(), [...Object.keys(sealed), 'maps'].sort());
  for (const [name, text] of Object.entries(sealed)) {
    assert.equal(readFileSync(join(staging, name), 'utf8'), text);
  }
  assert.equal(readFileSync(join(staging, 'maps', 'index.js.map'), 'utf8'), '{"version":3}');
});

test('a failed build stops before the closure gate or finalization', () => {
  const candidate = fixture({ buildExit: 3 });
  const staging = privateStaging();
  const result = prepack(candidate, { staging });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /✗ CLI build failed/u);
  assert.equal(readFileSync(candidate.marker, 'utf8'), `${staging}\n`);
  assert.equal(existsSync(join(staging, 'maps')), false);
});

test('one build runs, then the ordinary closure gate or the candidate finalizer judges its output', () => {
  // The fake build emits nothing, so both judges must refuse the missing output after one build.
  const ordinary = fixture();
  const plain = prepack(ordinary);
  assert.equal(plain.status, 1);
  assert.equal(readFileSync(ordinary.marker, 'utf8'), 'ordinary\n');
  assert.match(plain.stdout, /ESM Build start/u);
  assert.match(plain.stderr, /✗ CLI bundle closure: cannot read valid build inventory/u);

  const candidate = fixture();
  const staging = privateStaging();
  const mapped = prepack(candidate, { staging });
  assert.equal(mapped.status, 1);
  assert.equal(readFileSync(candidate.marker, 'utf8'), `${staging}\n`);
  assert.match(
    mapped.stderr,
    /✗ CLI candidate finalization refused: UNREADABLE_FILE \(metafile\)/u,
  );
  assert.doesNotMatch(mapped.stdout, /CLI candidate finalized/u);
});

test('an unexpected error prints only its code, never its message or a host path', () => {
  // Without an installed tsup the resolution fails with an error whose message names absolute
  // fixture paths; only its code may reach the pack log.
  const candidate = fixture({ tsup: false });
  const staging = privateStaging();
  const result = prepack(candidate, { staging });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '✗ CLI candidate finalization failed: MODULE_NOT_FOUND\n');
  assert.equal(existsSync(candidate.marker), false);
});

test('a staging directory inside the repository but outside the CLI refuses before the build', () => {
  const candidate = fixture();
  const staging = join(candidate.root, `staging-${count}`);
  mkdirSync(staging);
  chmodSync(staging, 0o700);
  const result = prepack(candidate, { staging });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /CLI candidate finalization refused: STAGING_PATH/u);
  assert.equal(existsSync(candidate.marker), false);
});

test('a successful finalization gets the repository and staging and reports on stdout', () => {
  const record = join(scratch, `finalizer-options-${count + 1}.json`);
  const candidate = fixture({
    finalizer:
      `writeFileSync(${JSON.stringify(record)}, JSON.stringify(options));\n` +
      `return { outputs: [1, 2], maps: [1, 2], upstreamMaps: 5 };`,
  });
  const staging = privateStaging();
  const result = prepack(candidate, { staging });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(record, 'utf8')), {
    repository: candidate.root,
    staging,
  });
  // The pipeline counts exactly this line on stdout.
  assert.equal(
    (result.stdout.match(/^✓ CLI candidate finalized: /gmu) ?? []).length,
    1,
    result.stdout,
  );
  assert.match(
    result.stdout,
    /^✓ CLI candidate finalized: 2 output\(s\), 2 private map\(s\), 5 upstream map\(s\)$/mu,
  );
});

for (const [label, thrown, printed] of [
  [
    'a closure refusal',
    `throw new BundleClosureError('MAP_LINK', 'runtime output links a source map: dist/index.js');`,
    '✗ CLI candidate closure: MAP_LINK: runtime output links a source map: dist/index.js\n',
  ],
  [
    'an assertion',
    `throw new AssertionError({ message: 'PACKED_CLI_SYNTHETIC_ASSERTION' });`,
    '✗ CLI candidate finalization: PACKED_CLI_SYNTHETIC_ASSERTION\n',
  ],
])
  test(`${label} prints its fixed line and nothing else`, () => {
    const candidate = fixture({ finalizer: thrown });
    const result = prepack(candidate, { staging: privateStaging() });
    assert.equal(result.status, 1);
    assert.equal(result.stderr, printed);
  });
