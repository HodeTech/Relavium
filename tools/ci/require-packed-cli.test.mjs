import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { packName, uploadName } from '../cli-package/release-evidence.mjs';

const root = new URL('../../', import.meta.url);
const require = createRequire(new URL('apps/cli/package.json', root));
const { parse } = require('yaml');
const currentNode = readFileSync(new URL('.nvmrc', root), 'utf8').trim();
const artifactDirectory = '${{ runner.temp }}/packed-cli-artifact';
const reportDirectory = '${{ runner.temp }}/packed-cli-report';
const reportsDirectory = '${{ runner.temp }}/packed-cli-reports';
const packCommand = `node tools/cli-package/pack.mjs "${artifactDirectory}"`;
const consumeCommand = `node tools/cli-package/consume.mjs "${artifactDirectory}" "${reportDirectory}"`;
const aggregateCommand = `node tools/cli-package/aggregate.mjs "${artifactDirectory}" "${reportsDirectory}"`;
const outcomesCommand = `node --input-type=module -e "import { requirePackageJobResults } from './tools/cli-package/binding.mjs'; requirePackageJobResults(JSON.parse(process.env.RELAVIUM_PACKAGE_JOB_RESULTS ?? 'null'));"`;
const actions = {
  checkout: 'actions/checkout@34e114876b0b11c390a56381ad16ebd13914f8d5',
  pnpm: 'pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320',
  node: 'actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020',
  upload: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
  download: 'actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093',
};

const publicationCommand = [
  'set -euo pipefail',
  'package="$GITHUB_WORKSPACE/${TARBALL:?missing admitted package}"',
  'shopt -s nocasematch',
  'while IFS= read -r key; do',
  '  if [[ "$key" == npm_config_* ]]; then unset "$key"; fi',
  'done < <(compgen -e)',
  'shopt -u nocasematch',
  'home="$(mktemp -d "$RUNNER_TEMP/npm-publish.XXXXXXXX")"',
  'export HOME="$home"',
  'cd "$home"',
  'actual="$(sha256sum < "$package")"',
  'test "${actual%% *}" = "$RELEASE_DIGEST"',
  'npm publish "$package" --userconfig="$home/user.npmrc" --globalconfig="$home/global.npmrc" --ignore-scripts --provenance --access public --registry=https://registry.npmjs.org',
  '',
].join('\n');

function readWorkflow(name) {
  return parse(readFileSync(new URL(`.github/workflows/${name}.yml`, root), 'utf8'));
}

function requiredJob(job, always = false, condition = '${{ always() }}') {
  assert.ok(job);
  assert.equal(job.if, always ? condition : undefined);
  assert.equal(job['continue-on-error'], undefined);
  assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 20);
  assert.deepEqual(job.permissions, { contents: 'read' });
  for (const step of job.steps) {
    assert.equal(step['continue-on-error'], undefined);
    assert.equal(step.if, undefined);
    if (step.uses) assert.ok(Object.values(actions).includes(step.uses), step.uses);
  }
}

function checkConsumer(job, packId) {
  requiredJob(job);
  assert.equal(job.needs, packId);
  assert.equal(job.strategy['fail-fast'], false);
  assert.deepEqual(job.strategy.matrix, {
    include: [
      { id: 'current-linux', os: 'ubuntu-latest', node: currentNode },
      { id: 'current-macos', os: 'macos-latest', node: currentNode },
      { id: 'current-windows', os: 'windows-latest', node: currentNode },
      { id: 'minimum-linux', os: 'ubuntu-latest', node: '22.0.0' },
    ],
  });
  assert.equal(job['runs-on'], '${{ matrix.os }}');
  const setupPnpm = job.steps.filter((step) => step.uses === actions.pnpm);
  assert.equal(setupPnpm.length, 1);
  assert.deepEqual(setupPnpm[0].with, { version: '9.12.3', run_install: false });
  const setupNode = job.steps.filter((step) => step.uses === actions.node);
  assert.equal(setupNode.length, 1);
  assert.deepEqual(setupNode[0].with, {
    'node-version': "${{ matrix.node == '22.0.0' && matrix.node || '' }}",
    'node-version-file': "${{ matrix.node != '22.0.0' && '.nvmrc' || '' }}",
  });
  const download = job.steps.filter((step) => step.uses === actions.download);
  assert.equal(download.length, 1);
  assert.deepEqual(download[0].with, {
    name: '${{ needs.' + packId + '.outputs.artifact-name }}',
    path: artifactDirectory,
  });
  // One runner owns the outside-workspace install and actual installed bootstrap/run/chat/native smokes.
  // An extra shell, workspace install or build step cannot silently substitute for this consumer.
  assert.deepEqual(
    job.steps.filter((step) => step.run).map((step) => step.run),
    [consumeCommand],
  );
  const consumer = job.steps.find((step) => step.run === consumeCommand);
  assert.deepEqual(consumer.env, {
    RELAVIUM_PACKAGE_LEG: '${{ matrix.id }}',
    RELAVIUM_PACKAGE_SOURCE_SHA: '${{ github.sha }}',
  });
  const receipts = job.steps.filter((step) => step.uses === actions.upload);
  assert.equal(receipts.length, 1);
  assert.deepEqual(receipts[0].with, {
    name: '${{ needs.' + packId + '.outputs.artifact-name }}-report-${{ matrix.id }}',
    overwrite: true,
    path: `${reportDirectory}/installed-consumer.json`,
    'retention-days': 7,
    'if-no-files-found': 'error',
  });
  assert.ok(job.steps.indexOf(receipts[0]) > job.steps.indexOf(consumer));
}

function checkAggregate(job, packId, consumerId) {
  requiredJob(
    job,
    true,
    packId === 'pack-cli' ? "${{ always() && needs.pack-cli.result != 'skipped' }}" : undefined,
  );
  assert.deepEqual(job.needs, [packId, consumerId]);
  const release = packId === 'pack';
  assert.deepEqual(job.outputs, {
    'artifact-name': '${{ needs.' + packId + '.outputs.artifact-name }}',
    ...(release ? { digest: '${{ steps.verified.outputs.digest }}' } : {}),
  });
  assert.deepEqual(
    job.steps.filter((step) => step.run).map((step) => step.run),
    packId === 'pack-cli' ? [outcomesCommand, aggregateCommand] : [aggregateCommand],
  );
  const validator = job.steps.find((step) => step.run === aggregateCommand);
  if (release) assert.equal(validator.id, 'verified');
  assert.deepEqual(validator.env, {
    RELAVIUM_PACKAGE_JOB_RESULTS: '${{ toJSON(needs) }}',
    RELAVIUM_PACKAGE_SOURCE_SHA: '${{ github.sha }}',
  });
  const downloads = job.steps.filter((step) => step.uses === actions.download);
  assert.deepEqual(
    downloads.map((step) => step.with),
    [
      { name: '${{ needs.' + packId + '.outputs.artifact-name }}', path: artifactDirectory },
      {
        pattern: '${{ needs.' + packId + '.outputs.artifact-name }}-report-*',
        path: reportsDirectory,
        'merge-multiple': false,
      },
    ],
  );
  assert.ok(downloads.every((step) => job.steps.indexOf(step) < job.steps.indexOf(validator)));
  if (packId === 'pack-cli') {
    const outcomes = job.steps.find((step) => step.run === outcomesCommand);
    assert.deepEqual(outcomes.env, { RELAVIUM_PACKAGE_JOB_RESULTS: '${{ toJSON(needs) }}' });
    assert.ok(downloads.every((step) => job.steps.indexOf(outcomes) < job.steps.indexOf(step)));
  }
}

function checkUnprivilegedPackageJobs(workflow) {
  for (const id of ['pack-cli', 'packed-cli-consumer', 'packed-cli', 'map-controls']) {
    const job = workflow.jobs[id];
    for (const key of ['TURBO_TOKEN', 'TURBO_TEAM']) {
      assert.equal(job.env?.[key], '', `${id} must clear inherited ${key}`);
      for (const step of job.steps)
        if (Object.hasOwn(step.env ?? {}, key))
          assert.equal(step.env[key], '', `${id} step reintroduced ${key}`);
    }
  }
}

test('all PR-controlled installed-package jobs clear inherited remote-cache credentials', () => {
  checkUnprivilegedPackageJobs(readWorkflow('ci'));
});

for (const id of ['pack-cli', 'packed-cli-consumer', 'packed-cli', 'map-controls'])
  for (const key of ['TURBO_TOKEN', 'TURBO_TEAM'])
    for (const value of [undefined, '${{ secrets.REMOTE_CACHE_CREDENTIAL }}'])
      test(`package privilege guard refuses ${id} ${key}: ${String(value)}`, () => {
        const workflow = readWorkflow('ci');
        workflow.jobs[id].env[key] = value;
        assert.throws(() => checkUnprivilegedPackageJobs(workflow));
      });

for (const [name, mutate] of [
  ['removed outcome gate', (job, gate) => job.steps.splice(job.steps.indexOf(gate), 1)],
  [
    'outcome gate after downloads',
    (job, gate) => {
      job.steps.splice(job.steps.indexOf(gate), 1);
      job.steps.push(gate);
    },
  ],
  [
    'disabled outcome gate',
    (_job, gate) => {
      gate.if = '${{ false }}';
    },
  ],
])
  test(`aggregate refuses ${name}`, () => {
    const job = readWorkflow('ci').jobs['packed-cli'];
    mutate(
      job,
      job.steps.find((step) => step.run === outcomesCommand),
    );
    assert.throws(() => checkAggregate(job, 'pack-cli', 'packed-cli-consumer'));
  });

for (const [name, packId, consumerId] of [
  ['ci', 'pack-cli', 'packed-cli-consumer'],
  ['release', 'pack', 'smoke'],
]) {
  test(`${name} packs once without a duplicate CLI build or build cache`, () => {
    const workflow = readWorkflow(name);
    const job = workflow.jobs[packId];
    assert.deepEqual(job.outputs, {
      'artifact-name': 'relavium-tarball-${{ github.run_id }}-${{ github.run_attempt }}',
    });
    // Release has existing explicit tag/main admission steps, which are preserved below.
    assert.equal(job['continue-on-error'], undefined);
    assert.equal(job.if, undefined);
    assert.deepEqual(job.permissions, { contents: 'read' });
    assert.ok(job.steps.every((step) => step['continue-on-error'] === undefined));
    assert.ok(job.steps.every((step) => !step.uses || Object.values(actions).includes(step.uses)));
    const commands = job.steps.filter((step) => step.run).map((step) => step.run);
    assert.equal(commands.filter((command) => command === packCommand).length, 1);
    assert.equal(
      commands.filter((command) => command === 'pnpm install --frozen-lockfile').length,
      1,
    );
    assert.ok(commands.indexOf('pnpm install --frozen-lockfile') < commands.indexOf(packCommand));
    assert.ok(
      commands.every(
        (command) => !/\b(?:turbo|prepack|pnpm\s+pack|pnpm\s+[^\n]*\bbuild)\b/.test(command),
      ),
    );
    assert.equal(job.steps.find((step) => step.run === packCommand).if, undefined);
    const uploads = job.steps.filter((step) => step.uses === actions.upload);
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].if, undefined);
    assert.deepEqual(uploads[0].with, {
      name: 'relavium-tarball-${{ github.run_id }}-${{ github.run_attempt }}',
      path: `${artifactDirectory}/*.tgz\n${artifactDirectory}/package-test-receipt.json\n`,
      'retention-days': 7,
      'if-no-files-found': 'error',
    });
    assert.ok(
      job.steps.indexOf(uploads[0]) > job.steps.findIndex((step) => step.run === packCommand),
    );
  });

  test(`${name} requires three current platforms and the separate exact public Node floor`, () => {
    checkConsumer(readWorkflow(name).jobs[consumerId], packId);
  });

  test(`${name} always aggregates actual pack/matrix outcomes and all same-artifact receipts`, () => {
    checkAggregate(readWorkflow(name).jobs['packed-cli'], packId, consumerId);
  });
}

const mapControlsCommand = 'pnpm check:map-controls';
const mapControlsGuard = 'Require complete product map controls';

/** The product map controls job: uncached, unprivileged, no upload, joined to required CI only. */
function checkMapControls(workflow) {
  const job = workflow.jobs['map-controls'];
  requiredJob(job);
  // Every step runs in the default shell with only the job's own environment.
  assert.equal(workflow.defaults, undefined);
  assert.equal(job.defaults, undefined);
  assert.equal(workflow.jobs.ci.defaults, undefined);
  assert.deepEqual(job.env, { TURBO_TOKEN: '', TURBO_TEAM: '' });
  assert.deepEqual(job.needs, ['native-fs-hosts', 'native-fs-assets']);
  assert.equal(job.strategy, undefined);
  assert.equal(job['runs-on'], 'ubuntu-latest');
  // The sole download is the source-bound native input; maps, caches and uploads remain absent.
  assert.deepEqual(
    job.steps.filter((step) => step.uses).map((step) => step.uses),
    [actions.checkout, actions.pnpm, actions.node, actions.download],
  );
  assert.deepEqual(job.steps.find((step) => step.uses === actions.checkout).with, {
    'persist-credentials': false,
  });
  assert.equal(job.steps.find((step) => step.uses === actions.pnpm).with, undefined);
  assert.deepEqual(job.steps.find((step) => step.uses === actions.node).with, {
    'node-version-file': '.nvmrc',
  });
  assert.deepEqual(
    job.steps.filter((step) => step.run).map((step) => step.run),
    [
      'pnpm install --frozen-lockfile',
      "node tools/native-fs/assemble.mjs '${{ runner.temp }}/native-fs-assets'",
      mapControlsCommand,
    ],
  );
  assert.deepEqual(job.steps.find((step) => step.uses === actions.download).with, {
    pattern: 'native-fs-${{ github.run_id }}-*',
    path: '${{ runner.temp }}/native-fs-assets',
    'merge-multiple': false,
  });
  const download = job.steps.find((step) => step.uses === actions.download);
  const assembly = job.steps[job.steps.indexOf(download) + 1];
  assert.deepEqual(Object.keys(assembly).sort(), ['name', 'run']);
  assert.equal(
    assembly.run,
    "node tools/native-fs/assemble.mjs '${{ runner.temp }}/native-fs-assets'",
  );
  // Native assembly receives protected own-run/source/attempt context from GitHub, with no
  // step-local identity override. The later map controls retain the exact package source SHA.
  assert.equal(assembly.env, undefined);
  const controls = job.steps.find((step) => step.run === mapControlsCommand);
  assert.deepEqual(Object.keys(controls).sort(), ['env', 'name', 'run']);
  assert.deepEqual(controls.env, { RELAVIUM_PACKAGE_SOURCE_SHA: '${{ github.sha }}' });
  // Required CI waits for it and refuses every result except success; the package aggregate does not.
  const ci = workflow.jobs.ci;
  assert.ok(ci.needs.includes('map-controls'));
  assert.ok(![workflow.jobs['packed-cli'].needs].flat().includes('map-controls'));
  const guard = ci.steps.find((step) => step.name === mapControlsGuard);
  assert.ok(guard, mapControlsGuard);
  assert.deepEqual(Object.keys(guard).sort(), ['env', 'name', 'run']);
  assert.deepEqual(guard.env, { MAP_CONTROLS_RESULT: '${{ needs.map-controls.result }}' });
  assert.equal(
    guard.run,
    "node -e \"require('node:assert/strict').equal(process.env.MAP_CONTROLS_RESULT, 'success')\"",
  );
  assert.equal(guard.if, undefined);
  assert.equal(guard['continue-on-error'], undefined);
}

test('required CI runs the product map controls uncached and without uploads; release does not', () => {
  checkMapControls(readWorkflow('ci'));
  // The release workflow's graph belongs to Step 9d (the 2026-10-24 ruling).
  assert.equal(readWorkflow('release').jobs['map-controls'], undefined);
});

for (const [name, mutate] of [
  [
    'current-consumer-attempt native selection',
    (job) =>
      (job.steps.find((step) => step.uses === actions.download).with.pattern =
        'native-fs-${{ github.run_id }}-${{ github.run_attempt }}-*'),
  ],
  [
    'merged native artifact directories',
    (job) =>
      (job.steps.find((step) => step.uses === actions.download).with['merge-multiple'] = true),
  ],
  [
    'another workflow run for native artifacts',
    (job) => (job.steps.find((step) => step.uses === actions.download).with['run-id'] = '12345'),
  ],
  [
    'a forged native assembly source context',
    (job) =>
      (job.steps.find((step) => step.run?.startsWith('node tools/native-fs/assemble.mjs')).env = {
        GITHUB_SHA: 'c'.repeat(40),
      }),
  ],
  [
    'a native artifact copy that bypasses validated complete assembly',
    (job) =>
      (job.steps.find((step) => step.run?.startsWith('node tools/native-fs/assemble.mjs')).run =
        'cp -R native-fs-assets apps/cli/native/fs-metadata/runtime'),
  ],
  [
    'a pnpm cache',
    (job) => (job.steps.find((step) => step.uses === actions.node).with.cache = 'pnpm'),
  ],
  [
    'a cache action',
    (job) =>
      job.steps.splice(3, 0, {
        uses: 'actions/cache@0057852bfaa89a56745cba8c7296529d2fc39830',
        with: { path: '.turbo', key: 'turbo' },
      }),
  ],
  [
    'an upload',
    (job) => job.steps.push({ uses: actions.upload, with: { name: 'maps', path: 'x' } }),
  ],
  ['credentials kept in the checkout', (job) => (job.steps[0].with['persist-credentials'] = true)],
  ['a build before the controls', (job) => job.steps.splice(4, 0, { run: 'pnpm turbo run build' })],
  ['a tolerated failure', (job) => (job['continue-on-error'] = true)],
  ['a disabled job', (job) => (job.if = '${{ false }}')],
  ['a longer deadline', (job) => (job['timeout-minutes'] = 30)],
  [
    'no source identity',
    (job) => delete job.steps.find((step) => step.run === mapControlsCommand).env,
  ],
  [
    'a tolerated controls step',
    (job) =>
      (job.steps.find((step) => step.run === mapControlsCommand)['continue-on-error'] = true),
  ],
  [
    'a custom shell on the controls step',
    (job) => (job.steps.find((step) => step.run === mapControlsCommand).shell = 'true {0}'),
  ],
  ['a default shell for the job', (job) => (job.defaults = { run: { shell: 'true {0}' } })],
  ['a preload in the job environment', (job) => (job.env.NODE_OPTIONS = '--import ./x.mjs')],
  ['write permissions', (job) => (job.permissions = { contents: 'write' })],
  ['another platform', (job) => (job['runs-on'] = 'macos-latest')],
  ['a dependency', (job) => (job.needs = 'pack-cli')],
  ['a matrix', (job) => (job.strategy = { matrix: { os: ['ubuntu-latest'] } })],
  [
    'pnpm setup inputs',
    (job) => (job.steps.find((step) => step.uses === actions.pnpm).with = { version: '9.12.3' }),
  ],
])
  test(`map controls job refuses ${name}`, () => {
    const workflow = readWorkflow('ci');
    mutate(workflow.jobs['map-controls']);
    assert.throws(() => checkMapControls(workflow), assert.AssertionError);
  });

for (const [name, mutate] of [
  [
    'removal from required CI',
    (jobs) => (jobs.ci.needs = jobs.ci.needs.filter((id) => id !== 'map-controls')),
  ],
  [
    'joining the package aggregate',
    (jobs) => (jobs['packed-cli'].needs = [...jobs['packed-cli'].needs, 'map-controls']),
  ],
  [
    'a removed guard',
    (jobs) => (jobs.ci.steps = jobs.ci.steps.filter((step) => step.name !== mapControlsGuard)),
  ],
  [
    'a disabled guard',
    (jobs) => (jobs.ci.steps.find((step) => step.name === mapControlsGuard).if = '${{ false }}'),
  ],
  [
    'a guard that admits other results',
    (jobs) => (jobs.ci.steps.find((step) => step.name === mapControlsGuard).run = 'true'),
  ],
  [
    'a guard reading another result',
    (jobs) =>
      (jobs.ci.steps.find((step) => step.name === mapControlsGuard).env = {
        MAP_CONTROLS_RESULT: '${{ needs.packed-cli.result }}',
      }),
  ],
  [
    'a tolerated guard',
    (jobs) =>
      (jobs.ci.steps.find((step) => step.name === mapControlsGuard)['continue-on-error'] = true),
  ],
  [
    'a custom shell on the guard',
    (jobs) => (jobs.ci.steps.find((step) => step.name === mapControlsGuard).shell = 'true {0}'),
  ],
  ['a default shell for ci', (jobs) => (jobs.ci.defaults = { run: { shell: 'true {0}' } })],
])
  test(`required CI refuses ${name} of the map controls`, () => {
    const workflow = readWorkflow('ci');
    mutate(workflow.jobs);
    assert.throws(() => checkMapControls(workflow), assert.AssertionError);
  });

test('a workflow-wide default shell refuses the map controls', () => {
  const workflow = readWorkflow('ci');
  workflow.defaults = { run: { shell: 'true {0}' } };
  assert.throws(() => checkMapControls(workflow), assert.AssertionError);
});

test('required CI joins packed acceptance and explicitly refuses every result except success', () => {
  const job = readWorkflow('ci').jobs.ci;
  assert.ok(job.needs.includes('packed-cli'));
  assert.equal(
    job.if,
    "${{ always() && (needs.scope.result != 'success' || needs.scope.outputs.mode != 'content') }}",
  );
  const guard = job.steps.find((step) => step.name === 'Require complete packed CLI controls');
  assert.deepEqual(guard.env, { PACKED_CLI_RESULT: '${{ needs.packed-cli.result }}' });
  assert.equal(
    guard.run,
    "node -e \"require('node:assert/strict').equal(process.env.PACKED_CLI_RESULT, 'success')\"",
  );
  assert.equal(guard.if, undefined);
  assert.equal(guard['continue-on-error'], undefined);
});

test('release keeps main ancestry, version, real-push publication and npm provenance on the same tarball', () => {
  const jobs = readWorkflow('release').jobs;
  const admission = jobs['native-admission'].steps;
  const setup = admission.findIndex((step) => step.uses === actions.node);
  const reachability = admission.findIndex(
    (step) => step.name === 'Release ref is reachable from `main`',
  );
  const match = admission.findIndex((step) => step.name === 'Tag matches the CLI package version');
  const policy = admission.findIndex(
    (step) => step.run === 'node tools/cli-package/native-release-admission.mjs',
  );
  assert.ok(setup >= 0 && setup < reachability && reachability < match && match < policy);
  assert.deepEqual(admission.slice(policy + 1), [
    {
      name: 'Check the bundled npm before release builds',
      run: 'node --input-type=module -e "import { requirePublishingNpm } from \'./tools/cli-package/release-guard-core.mjs\'; requirePublishingNpm();"',
    },
  ]);
  assert.equal(jobs.pack.name, packName);
  assert.equal(jobs.pack.steps.find((step) => step.uses === actions.upload).name, uploadName);
  const ancestry = jobs.pack.steps.find(
    (step) => step.name === 'Release ref is reachable from `main`',
  );
  assert.equal(
    ancestry.if,
    "${{ startsWith(github.ref, 'refs/tags/v') || !inputs.allow_off_main }}",
  );
  assert.match(ancestry.run, /git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/);
  const version = jobs.pack.steps.find(
    (step) => step.name === 'Tag matches the CLI package version',
  );
  assert.equal(version.if, "startsWith(github.ref, 'refs/tags/v')");
  assert.match(version.run, /test "\$TAG" = "\$PKG"/);
  checkNativeDelivery(jobs);
  assert.deepEqual(jobs.publish.permissions, {
    contents: 'read',
    actions: 'read',
    checks: 'read',
    'id-token': 'write',
  });
  assert.equal(
    jobs.publish.steps.find((step) => step.uses === actions.download).with.name,
    '${{ needs.packed-cli.outputs.artifact-name }}',
  );
  assert.deepEqual(
    jobs.publish.steps.filter((step) => step.run).map((step) => step.run),
    ['node tools/cli-package/release-guard.mjs ./artifact', publicationCommand],
  );
});

const tagPush = "github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')";
const nativeInputs = {
  INVENTORY_SHA256: '${{ needs.native-signing.outputs.inventory }}',
  APPROVAL_SHA256: '${{ needs.native-signing.outputs.approval }}',
};
const nativeSetup = [
  {
    uses: actions.checkout,
    with: { 'persist-credentials': false, 'sparse-checkout': 'tools/native-cli' },
  },
  {
    uses: 'actions/setup-python@a26af69be951a213d495a4c3e4e4022e16d87065',
    with: { 'python-version': '3.13' },
  },
];
const rootVerifier = {
  name: 'Prepare the root verifier for a configured repository',
  shell: 'bash',
  run: `set -euo pipefail
if [[ -d tools/native-cli/host/production ]]; then
  python -m pip install --require-hashes --only-binary=:all: -r tools/native-cli/requirements.txt
fi
`,
};
const nativePlan = { id: 'plan', run: 'python -B tools/native-cli/delivery.py plan' };
const nativeGate = `set -euo pipefail
reject() {
  echo "::error::$1"
  exit 1
}
[[ "$PLAN_RESULT" == success ]] || reject "Check tag protection and the native delivery plan."
case "$ENABLED" in
  false)
    [[ "$SIGNING_RESULT" == skipped && "$STAGE_RESULT" == skipped ]] || reject "Unexpected native jobs for this npm-only release."
    [[ -z "$INVENTORY_SHA256" && -z "$APPROVAL_SHA256" ]] || reject "Unexpected signing outputs for this npm-only release."
    ;;
  true)
    [[ "$SIGNING_RESULT" == success && "$STAGE_RESULT" == success ]] || reject "Native signing and staging must both succeed before npm publication."
    [[ "$INVENTORY_SHA256" =~ ^[0-9a-f]{64}$ && "$APPROVAL_SHA256" =~ ^[0-9a-f]{64}$ ]] || reject "Missing or invalid inventory or approval digest."
    ;;
  *) reject "Missing or invalid native delivery decision." ;;
esac
`;

function checkNativeDelivery(jobs) {
  const checks = ['native-admission', 'packed-cli', 'native-cli'];
  assert.deepEqual(jobs['native-plan'], {
    needs: checks,
    if:
      '${{ ' +
      tagPush +
      ' && github.ref_protected && github.event.created && !github.event.deleted && !github.event.forced }}',
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 5,
    permissions: { contents: 'read' },
    outputs: { enabled: '${{ steps.plan.outputs.enabled }}' },
    steps: [
      ...nativeSetup,
      rootVerifier,
      { ...nativePlan, env: { NPM_SHA256: '${{ needs.packed-cli.outputs.digest }}' } },
    ],
  });
  for (const [id, phase, needs] of [
    ['native-signing', 'sign', ['packed-cli', 'native-plan']],
    ['native-stage', 'stage', ['packed-cli', 'native-plan', 'native-signing']],
    [
      'native-finalize',
      'finalize',
      ['packed-cli', 'native-plan', 'native-signing', 'native-stage', 'publish'],
    ],
  ]) {
    const signing = phase === 'sign';
    const conditions = [
      tagPush,
      "needs.native-plan.outputs.enabled == 'true'",
      "needs.packed-cli.outputs.digest != ''",
    ];
    if (!signing) {
      conditions.push(
        "needs.native-signing.outputs.inventory != ''",
        "needs.native-signing.outputs.approval != ''",
      );
    }
    if (phase === 'finalize')
      conditions.push(
        "needs.native-stage.result == 'success'",
        "needs.native-stage.outputs.attempt == format('{0}', github.run_attempt)",
        "needs.publish.result == 'success'",
      );
    assert.deepEqual(jobs[id], {
      needs,
      if: '${{ ' + conditions.join(' && ') + ' }}',
      'runs-on': 'ubuntu-24.04',
      'timeout-minutes': 35,
      environment: signing ? 'native-signing' : 'native-publish',
      permissions: { contents: 'read', 'id-token': 'write' },
      ...(phase === 'stage' ? { outputs: { attempt: '${{ steps.stage.outputs.attempt }}' } } : {}),
      ...(signing
        ? {
            outputs: {
              inventory: '${{ steps.sign.outputs.inventory }}',
              approval: '${{ steps.sign.outputs.approval }}',
            },
          }
        : {}),
      steps: [
        ...nativeSetup,
        {
          id: phase,
          env: {
            NPM_SHA256: '${{ needs.packed-cli.outputs.digest }}',
            ...(signing ? {} : nativeInputs),
            ...(phase === 'finalize'
              ? { NATIVE_STAGE_ATTEMPT: '${{ needs.native-stage.outputs.attempt }}' }
              : {}),
          },
          run: `python -B tools/native-cli/delivery.py ${phase}`,
        },
      ],
    });
  }
  assert.deepEqual(jobs['native-ready'], {
    outputs: {
      enabled: '${{ needs.native-plan.outputs.enabled }}',
      attempt: '${{ needs.native-stage.outputs.attempt }}',
    },
    needs: ['native-plan', 'native-signing', 'native-stage'],
    if: '${{ !cancelled() && ' + tagPush + ' }}',
    'runs-on': 'ubuntu-24.04',
    'timeout-minutes': 5,
    permissions: {},
    steps: [
      {
        name: 'Require a complete native decision',
        shell: 'bash',
        env: {
          PLAN_RESULT: '${{ needs.native-plan.result }}',
          ENABLED: '${{ needs.native-plan.outputs.enabled }}',
          SIGNING_RESULT: '${{ needs.native-signing.result }}',
          STAGE_RESULT: '${{ needs.native-stage.result }}',
          ...nativeInputs,
        },
        run: nativeGate,
      },
    ],
  });
  assert.deepEqual(jobs.publish.needs, [...checks, 'native-ready']);
  assert.equal(
    jobs.publish.if,
    '${{ ' +
      tagPush +
      ' && !cancelled() && ' +
      "needs.native-admission.result == 'success' && needs.packed-cli.result == 'success' && " +
      "needs.native-cli.result == 'success' && needs.native-ready.result == 'success' }}",
  );
}

test(
  'npm accepts only a disabled native plan with skips or complete native staging',
  {
    skip: process.platform === 'win32',
  },
  () => {
    const script = readWorkflow('release').jobs['native-ready'].steps[0].run;
    const disabled = {
      PLAN_RESULT: 'success',
      ENABLED: 'false',
      SIGNING_RESULT: 'skipped',
      STAGE_RESULT: 'skipped',
      INVENTORY_SHA256: '',
      APPROVAL_SHA256: '',
    };
    const staged = {
      PLAN_RESULT: 'success',
      ENABLED: 'true',
      SIGNING_RESULT: 'success',
      STAGE_RESULT: 'success',
      INVENTORY_SHA256: 'a'.repeat(64),
      APPROVAL_SHA256: 'b'.repeat(64),
    };
    const accepts = (env) => {
      const result = spawnSync('bash', ['-c', script], { env });
      assert.ifError(result.error);
      return result.status === 0;
    };
    for (const state of [disabled, staged]) {
      assert.equal(accepts(state), true);
      for (const key of ['PLAN_RESULT', 'SIGNING_RESULT', 'STAGE_RESULT']) {
        for (const result of ['failure', 'cancelled', 'skipped', 'success', '']) {
          if (result !== state[key]) assert.equal(accepts({ ...state, [key]: result }), false);
        }
      }
      for (const enabled of ['false', 'true', '', 'TRUE', 'unknown']) {
        if (enabled !== state.ENABLED) assert.equal(accepts({ ...state, ENABLED: enabled }), false);
      }
    }
    for (const key of Object.keys(nativeInputs)) {
      assert.equal(accepts({ ...disabled, [key]: staged[key] }), false);
      for (const digest of ['', 'a'.repeat(63), 'g'.repeat(64)]) {
        assert.equal(accepts({ ...staged, [key]: digest }), false);
      }
    }
  },
);

test('native trust watches reviewed metadata hourly with read-only, hash-locked tooling', () => {
  const workflow = readWorkflow('native-trust');
  assert.deepEqual(workflow, {
    name: 'Native CLI trust and expiry',
    on: { schedule: [{ cron: '17 * * * *' }], workflow_dispatch: null },
    permissions: { contents: 'read' },
    concurrency: { group: 'native-trust-${{ github.ref }}', 'cancel-in-progress': false },
    jobs: {
      watch: {
        if: "${{ github.repository == 'HodeTech/Relavium' && github.ref == 'refs/heads/main' && (github.event_name == 'schedule' || (github.event_name == 'workflow_dispatch' && github.actor == 'cemililik' && github.triggering_actor == 'cemililik')) }}",
        'runs-on': 'ubuntu-24.04',
        'timeout-minutes': 10,
        steps: [
          ...nativeSetup,
          rootVerifier,
          nativePlan,
          {
            name: 'Check live trust and renewal deadlines',
            shell: 'bash',
            env: { ENABLED: '${{ steps.plan.outputs.enabled }}' },
            run: `set -euo pipefail
if [[ "$ENABLED" == false ]]; then
  echo "Native delivery is not configured. No metadata was checked."
  exit 0
fi
[[ "$ENABLED" == true ]] || exit 1
python -B tools/native-cli/trust_status.py watch
`,
          },
        ],
      },
    },
  });
});

function checkPublication(workflow) {
  const job = workflow.jobs.publish;
  const paths = [
    '.nvmrc',
    'tools/cli-package/release-guard.mjs',
    'tools/cli-package/release-guard-core.mjs',
    'tools/cli-package/release-policy.mjs',
    'tools/cli-package/release-evidence.mjs',
    'tools/cli-package/package-artifact.mjs',
    'tools/cli-package/archive.mjs',
    'tools/cli-package/binding.mjs',
    'tools/cli-package/ustar.mjs',
    'tools/cli-package/smoke/cases.mjs',
    'tools/cli-bootstrap/inventory.mjs',
    'tools/native-fs/catalog.mjs',
  ];
  assert.deepEqual(Object.keys(workflow).sort(), ['concurrency', 'jobs', 'name', 'on']);
  assert.equal(workflow.name, 'Release CLI');
  assert.deepEqual(workflow.concurrency, {
    group: "release-${{ github.event_name == 'push' && 'publication' || github.ref }}",
    'cancel-in-progress': false,
  });
  assert.equal(job.environment, 'release');
  assert.equal(job['runs-on'], 'ubuntu-latest');
  assert.deepEqual(Object.keys(job).sort(), [
    'environment',
    'if',
    'name',
    'needs',
    'permissions',
    'runs-on',
    'steps',
    'timeout-minutes',
  ]);
  // No inherited defaults, auxiliary run steps, conditional guards or long-lived npm credentials.
  assert.deepEqual(job.steps, [
    {
      uses: actions.checkout,
      with: {
        'persist-credentials': false,
        'sparse-checkout': paths.join('\n') + '\n',
        'sparse-checkout-cone-mode': false,
      },
    },
    {
      name: 'Set up Node for trusted publishing',
      uses: actions.node,
      with: { 'node-version-file': '.nvmrc' },
    },
    {
      name: 'Download the smoked tarball',
      uses: actions.download,
      with: { name: '${{ needs.packed-cli.outputs.artifact-name }}', path: 'artifact' },
    },
    {
      name: 'Refuse anything but a verified release candidate',
      id: 'admission',
      env: {
        GITHUB_TOKEN: '${{ github.token }}',
        ADMITTED_SOURCE: '${{ needs.native-admission.outputs.source }}',
        NATIVE_ENABLED: '${{ needs.native-ready.outputs.enabled }}',
        NATIVE_STAGE_ATTEMPT: '${{ needs.native-ready.outputs.attempt }}',
        RELEASE_ARTIFACT: '${{ needs.packed-cli.outputs.artifact-name }}',
        RELEASE_DIGEST: '${{ needs.packed-cli.outputs.digest }}',
        RELEASE_CREATED: '${{ github.event.created }}',
        RELEASE_DELETED: '${{ github.event.deleted }}',
        RELEASE_FORCED: '${{ github.event.forced }}',
      },
      run: 'node tools/cli-package/release-guard.mjs ./artifact',
    },
    {
      name: 'Publish',
      shell: 'bash',
      env: {
        TARBALL: '${{ steps.admission.outputs.tarball }}',
        RELEASE_DIGEST: '${{ needs.packed-cli.outputs.digest }}',
      },
      run: publicationCommand,
    },
  ]);
  checkNativeDelivery(workflow.jobs);
  assert.deepEqual(
    Object.entries(workflow.jobs)
      .filter(([, other]) => other.permissions?.['id-token'] !== undefined)
      .map(([id]) => id)
      .sort(),
    ['native-finalize', 'native-signing', 'native-stage', 'publish'],
  );
  assert.doesNotMatch(JSON.stringify(workflow), /NODE_AUTH_TOKEN|NPM_TOKEN|NPM_ID_TOKEN/);
  return paths;
}

test(
  'the publish shell isolates npm settings and rechecks the admitted bytes',
  { skip: process.platform === 'win32' },
  () => {
    const rootDir = mkdtempSync(join(tmpdir(), 'release shell-'));
    try {
      const bytes = 'fixture only';
      const name = 'artifact/relavium-0.2.0.tgz';
      mkdirSync(join(rootDir, 'artifact'));
      writeFileSync(join(rootDir, name), bytes);
      const digest = createHash('sha256').update(bytes).digest('hex');
      const shell = readWorkflow('release').jobs.publish.steps.at(-1).run;
      assert.equal(shell, publicationCommand);
      // Replace the command before starting Bash. No invocation of npm is possible here.
      const probe =
        `
      verify_args() {
        [[ "$1" == publish && "$2" == "$GITHUB_WORKSPACE/$TARBALL" ]]
        [[ "$PWD" == "$HOME" && "$PWD" != "$GITHUB_WORKSPACE" ]]
        [[ -z "\${Npm_Config_userconfig+x}" && -z "\${npm_config_registry+x}" ]]
        [[ "$3" == "--userconfig=$HOME/user.npmrc" && "$4" == "--globalconfig=$HOME/global.npmrc" ]]
        [[ "$#" == 9 && "$5" == --ignore-scripts && "$6" == --provenance ]]
        [[ "$7" == --access && "$8" == public && "$9" == --registry=https://registry.npmjs.org ]]
        [[ ! -e "$HOME/user.npmrc" && ! -e "$HOME/global.npmrc" ]]
        echo checked
      }
    ` + shell.replace('npm publish ', 'verify_args publish ');
      assert.doesNotMatch(probe, /npm publish/u);
      function tryPublish(hash) {
        return spawnSync('/bin/bash', ['-c', probe], {
          cwd: rootDir,
          encoding: 'utf8',
          timeout: 10000,
          env: {
            PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
            TARBALL: name,
            GITHUB_WORKSPACE: rootDir,
            RUNNER_TEMP: rootDir,
            RELEASE_DIGEST: hash,
            Npm_Config_userconfig: '/unused',
            npm_config_registry: 'unused',
          },
        });
      }
      const result = tryPublish(digest);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, 'checked\n');
      const changed = tryPublish('0'.repeat(64));
      assert.notEqual(changed.status, 0);
      assert.equal(changed.stdout, '');
    } finally {
      rmSync(rootDir, { recursive: true, force: true });
    }
  },
);

test('the sparse publisher loads its entire verifier without installing workspace code', () => {
  const paths = checkPublication(readWorkflow('release'));
  const checkout = mkdtempSync(join(tmpdir(), 'release-checkout-'));
  try {
    for (const path of paths) {
      const destination = join(checkout, path);
      mkdirSync(dirname(destination), { recursive: true });
      copyFileSync(new URL(path, root), destination);
    }
    const result = spawnSync(
      process.execPath,
      ['tools/cli-package/release-guard.mjs', './absent'],
      {
        cwd: checkout,
        encoding: 'utf8',
        timeout: 10000,
      },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '::error::CLI publication refused: ARTIFACT_UNREADABLE\n');
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});

test('release can publish only the admitted file using protected OIDC and provenance', () => {
  checkPublication(readWorkflow('release'));
  for (const mutate of [
    (job) => (job.steps[3].if = 'false'),
    (job) => (job.steps[3]['continue-on-error'] = true),
    (job) => (job.steps[3].env.RELEASE_DIGEST = 'other'),
    (job) => (job.steps[4].env.NODE_AUTH_TOKEN = 'long-lived'),
    (job) => (job.steps[4].env.TARBALL = './other.tgz'),
    (job) => job.steps.reverse(),
    (job) => (job.environment = 'testing'),
  ]) {
    const workflow = readWorkflow('release');
    mutate(workflow.jobs.publish);
    assert.throws(() => checkPublication(workflow), assert.AssertionError);
  }
});

for (const [label, alter] of [
  ['missing minimum-runtime leg', (job) => job.strategy.matrix.include.pop()],
  ['advisory platform job', (job) => (job['continue-on-error'] = true)],
  ['hidden workspace install', (job) => job.steps.push({ run: 'pnpm install --frozen-lockfile' })],
  ['hidden CLI build', (job) => job.steps.push({ run: 'pnpm --filter relavium build' })],
  [
    'pnpm implicit install',
    (job) => (job.steps.find((step) => step.uses === actions.pnpm).with.run_install = true),
  ],
  [
    'always-upload receipt',
    (job) => (job.steps.find((step) => step.uses === actions.upload).if = '${{ always() }}'),
  ],
  [
    'private report directory upload',
    (job) => (job.steps.find((step) => step.uses === actions.upload).with.path = reportDirectory),
  ],
  [
    'different tarball',
    (job) =>
      (job.steps.find((step) => step.uses === actions.download).with.name = 'rebuilt-tarball'),
  ],
]) {
  test(`workflow structure refuses ${label}`, () => {
    const job = readWorkflow('ci').jobs['packed-cli-consumer'];
    alter(job);
    assert.throws(() => checkConsumer(job, 'pack-cli'));
  });
}

const platformChecks = [
  [
    'windows-concurrency',
    'windows-build',
    'Compiled title guard and unsupported diagnostic recording on Windows',
    `node --input-type=module -e "import { verifyDiagnostics } from './tools/cli-bootstrap/diagnostics.mjs'; import { resolve } from 'node:path'; await verifyDiagnostics(resolve('apps/cli/dist/index.js'));"`,
  ],
  [
    'macos-native-metadata',
    'macos-build',
    'Compiled private recording and title bootstrap',
    'pnpm smoke:cli-bootstrap',
  ],
];
for (const [jobId, buildId, name, command] of platformChecks) {
  test(`${jobId} checks the compiled diagnostic and title workers after its build`, () => {
    const { steps } = readWorkflow('ci').jobs[jobId];
    const built = steps.findIndex((step) => step.id === buildId);
    assert.ok(built >= 0);
    assert.deepEqual(
      steps.filter((step) => step.name === name),
      [
        {
          name,
          if: '${{ !cancelled() && steps.' + buildId + ".outcome == 'success' }}",
          run: command,
        },
      ],
    );
    assert.ok(steps.findIndex((step) => step.name === name) > built);
  });
}

function checkRequiredSourceSmokes(workflow) {
  // The smokes run in the workspace job, which the required `ci` context joins and refuses unless it succeeded.
  const job = workflow.jobs['ci-work'];
  assert.ok(job, 'source smokes must run in the workspace job the required ci context joins');
  assert.equal(job.if, undefined);
  assert.equal(job['continue-on-error'], undefined);
  assert.equal(job['timeout-minutes'], 75);
  assert.equal(workflow.defaults?.run?.['working-directory'], undefined);
  assert.equal(job.defaults?.run?.['working-directory'], undefined);
  const commands = [
    'pnpm install --frozen-lockfile',
    'pnpm turbo run build',
    'pnpm smoke:cli-bootstrap',
    'pnpm smoke:budget-replay',
  ];
  const indices = commands.map((command) => {
    const steps = job.steps.filter((step) => step.run === command);
    assert.equal(steps.length, 1, `${command} must be one actual required step`);
    const step = steps[0];
    assert.equal(step.if, undefined);
    assert.equal(step['continue-on-error'], undefined);
    assert.equal(step['working-directory'], undefined);
    assert.equal(step.uses, undefined);
    return job.steps.indexOf(step);
  });
  assert.ok(indices[0] < indices[1]);
  assert.ok(indices[1] < indices[2] && indices[1] < indices[3]);
}

test('required CI executes bootstrap and replay source smokes after install/build', () => {
  checkRequiredSourceSmokes(readWorkflow('ci'));
  const scripts = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).scripts;
  assert.equal(scripts['smoke:cli-bootstrap'], 'node tools/cli-bootstrap/check.mjs');
  assert.equal(scripts['smoke:budget-replay'], 'node tools/budget-replay-compat/check.mjs');
});

for (const command of ['pnpm smoke:cli-bootstrap', 'pnpm smoke:budget-replay']) {
  for (const [name, mutate] of [
    ['removed', (job, step) => job.steps.splice(job.steps.indexOf(step), 1)],
    [
      'name-only',
      (_job, step) => {
        step.name = command;
        delete step.run;
      },
    ],
    [
      'echo-only',
      (_job, step) => {
        step.run = `echo ${command}`;
      },
    ],
    [
      'conditional',
      (_job, step) => {
        step.if = '${{ false }}';
      },
    ],
    [
      'ignored failure',
      (_job, step) => {
        step['continue-on-error'] = true;
      },
    ],
    [
      'different checkout directory',
      (_job, step) => {
        step['working-directory'] = 'scratch';
      },
    ],
    [
      'before build',
      (job, step) => {
        job.steps.splice(job.steps.indexOf(step), 1);
        job.steps.unshift(step);
      },
    ],
    [
      'advisory job',
      (job) => {
        job['continue-on-error'] = true;
      },
    ],
    [
      'disabled job',
      (job) => {
        job.if = '${{ false }}';
      },
    ],
  ]) {
    test(`required source smoke guard rejects ${command}: ${name}`, () => {
      const workflow = readWorkflow('ci');
      const job = workflow.jobs['ci-work'];
      const step = job.steps.find((step) => step.run === command);
      mutate(job, step);
      assert.throws(() => checkRequiredSourceSmokes(workflow));
    });
  }
}

test('every CLI package, closure, bootstrap and CI tooling test runs in test:acceptance-tools', () => {
  // The list is the only place CI runs these files, so an unlisted test would silently never run.
  const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const listed = new Set(manifest.scripts['test:acceptance-tools'].split(' '));
  for (const directory of [
    'tools/cli-package',
    'tools/cli-package/smoke',
    'tools/bundle-closure',
    'tools/native-fs',
    'tools/native-cli',
    'tools/cli-bootstrap',
    'tools/ci',
  ]) {
    for (const name of readdirSync(new URL(directory, root))) {
      if (name.endsWith('.test.mjs')) assert.ok(listed.has(`${directory}/${name}`), name);
    }
  }
});

test('native rehearsals consume the same candidate without signing or publishing permissions', () => {
  const rehearsal = readWorkflow('native-cli');
  assert.deepEqual(rehearsal.permissions, { contents: 'read' });
  assert.deepEqual(rehearsal.on, {
    workflow_call: {
      inputs: {
        artifact: { required: true, type: 'string' },
        'ci-macos-26': { type: 'boolean', default: false },
      },
    },
  });
  assert.deepEqual(Object.keys(rehearsal.jobs), ['rehearse']);
  const job = rehearsal.jobs.rehearse;
  assert.equal(job.permissions, undefined);
  assert.equal(job['timeout-minutes'], 45);
  assert.deepEqual(
    job.steps.flatMap((step) => (step.uses ? [step.uses] : [])),
    [actions.checkout, nativeSetup[1].uses, actions.pnpm, actions.node, actions.download],
  );
  assert.equal(job['continue-on-error'], undefined);
  assert.equal(job.environment, undefined);
  assert.equal(job['runs-on'], '${{ matrix.os }}');
  const targets = {
    'aarch64-apple-darwin': "${{ inputs.ci-macos-26 && 'macos-26' || 'macos-15' }}",
    'aarch64-pc-windows-msvc': 'windows-11-arm',
    'aarch64-unknown-linux-gnu': 'ubuntu-24.04-arm',
    'x86_64-apple-darwin': 'macos-15-intel',
    'x86_64-pc-windows-msvc': 'windows-2022',
    'x86_64-unknown-linux-gnu': 'ubuntu-24.04',
  };
  const matrix = job.strategy.matrix.include;
  assert.deepEqual(matrix.map(({ target }) => target).sort(), Object.keys(targets));
  for (const { target, arch, os, scope } of matrix) {
    assert.equal(os, targets[target]);
    assert.equal(arch, target.startsWith('aarch64-') ? 'arm64' : 'x64');
    assert.equal(scope, target === 'x86_64-apple-darwin' ? 'install only' : 'install and update');
  }
  for (const tool of ['python', 'node']) {
    const setup = job.steps.find((step) => step.uses?.startsWith(`actions/setup-${tool}@`));
    assert.equal(setup.with.architecture, '${{ matrix.arch }}');
  }
  const candidate = job.steps.find((step) => step.uses === actions.download);
  assert.deepEqual(candidate.with, {
    name: '${{ inputs.artifact }}',
    path: '${{ runner.temp }}/native-candidate',
  });
  const verification = job.steps.find((step) => step.run?.includes('trust::tests::python_tuf'));
  assert.equal(verification.if, "matrix.scope == 'install and update'");
  assert.match(
    verification.run,
    /pip install --require-hashes --only-binary=:all: -r tools\/native-cli\/requirements\.txt/u,
  );
  assert.match(verification.run, /python -B -m unittest discover -s tools\/native-cli/u);
  assert.equal(
    job.steps.some((step) => step.uses?.startsWith('actions/upload-artifact@')),
    false,
  );
  const pilot = job.steps.at(-1);
  assert.equal(pilot.run, 'python -B tools/native-cli/pilot.py');
  assert.equal(pilot.shell, 'bash');
  assert.equal(pilot.if, undefined);
  assert.equal(pilot['continue-on-error'], undefined);
  assert.deepEqual(pilot.env, { EXPECTED_TARGET: '${{ matrix.target }}' });
  for (const step of job.steps.filter((item) => item.run?.trim().includes('\n'))) {
    assert.equal(step.shell, 'bash');
  }
  for (const [workflow, pack] of [
    ['ci', 'pack-cli'],
    ['release', 'pack'],
  ]) {
    const jobs = readWorkflow(workflow).jobs;
    assert.deepEqual(jobs['native-cli'], {
      needs: pack,
      permissions: { contents: 'read' },
      uses: './.github/workflows/native-cli.yml',
      with: {
        artifact: '${{ needs.' + pack + '.outputs.artifact-name }}',
        ...(workflow === 'ci' ? { 'ci-macos-26': true } : {}),
      },
    });
    if (workflow === 'ci') {
      assert.deepEqual(
        jobs.ci.steps.find((step) => step.name === 'Require native CLI rehearsals'),
        {
          name: 'Require native CLI rehearsals',
          env: { NATIVE_CLI_RESULT: '${{ needs.native-cli.result }}' },
          run: `node -e "require('node:assert/strict').equal(process.env.NATIVE_CLI_RESULT, 'success')"`,
        },
      );
    }
  }
});

test(
  'the watch runs verification only for an enabled plan and propagates failure',
  {
    skip: process.platform === 'win32',
  },
  () => {
    const check = readWorkflow('native-trust').jobs.watch.steps.at(-1).run;
    const probe = 'python() { echo "$@"; return 19; }\n' + check;
    for (const enabled of ['false', '', 'garbage', 'true']) {
      const result = spawnSync('bash', ['-c', probe], {
        env: { ENABLED: enabled },
        encoding: 'utf8',
        timeout: 5000,
      });
      assert.equal(
        result.status,
        enabled === 'true' ? 19 : enabled === 'false' ? 0 : 1,
        result.stderr,
      );
      assert.equal(
        result.stdout.includes('-B tools/native-cli/trust_status.py watch'),
        enabled === 'true',
      );
    }
  },
);
