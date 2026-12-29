import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { gzipSync } from 'node:zlib';
import { ustar } from './ustar-fixture.mjs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ReleaseGuardError, requireReleaseCandidate } from './release-guard-core.mjs';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-release-guard-')));
after(() => rmSync(scratch, { recursive: true, force: true }));
const guard = fileURLToPath(new URL('./release-guard.mjs', import.meta.url));
let count = 0;

function artifact(files) {
  count += 1;
  const directory = join(scratch, `artifact-${count}`);
  mkdirSync(directory);
  for (const [name, contents] of Object.entries(files))
    writeFileSync(join(directory, name), contents);
  return directory;
}

/** Run the guard entry as the publish job does, from `cwd` with the given script path and arguments. */
function runGuard(script, args, cwd = scratch) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', timeout: 10_000 });
}

const PACKAGE_TEST = {
  'relavium-0.1.1.tgz': 'tarball',
  'package-test-receipt.json': JSON.stringify({ mode: 'package_test' }),
};

for (const [label, files, code] of [
  ['a package-test artifact', PACKAGE_TEST, 'TAG_PUSH_REQUIRED'],
  [
    'a package-test artifact whose receipt claims release mode',
    { ...PACKAGE_TEST, 'package-test-receipt.json': JSON.stringify({ mode: 'release' }) },
    'TAG_PUSH_REQUIRED',
  ],
  ['a bare tarball', { 'relavium-0.1.1.tgz': 'tarball' }, 'RELEASE_CANDIDATE_REQUIRED'],
  ['an empty artifact', {}, 'RELEASE_CANDIDATE_REQUIRED'],
  [
    'a self-declared release candidate',
    {
      'relavium-0.1.1.tgz': 'tarball',
      'relavium-0.1.1.tgz.gpg': 'ciphertext',
      'release-binding-receipt.json': JSON.stringify({ mode: 'release' }),
    },
    'RELEASE_CUSTODY_UNAVAILABLE',
  ],
]) {
  test(`the publication guard refuses ${label}`, () => {
    const directory = artifact(files);
    assert.throws(
      () => requireReleaseCandidate(directory),
      (error) => error instanceof ReleaseGuardError && error.code === code,
    );
    const run = runGuard(guard, [directory]);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, `::error::CLI publication refused: ${code}\n`);
  });
}

test('the guard refuses an unreadable artifact and wrong usage with one fixed line', () => {
  const missing = join(scratch, 'absent');
  assert.throws(
    () => requireReleaseCandidate(missing),
    (error) => error instanceof ReleaseGuardError && error.code === 'ARTIFACT_UNREADABLE',
  );
  for (const args of [[], [scratch, scratch]]) {
    const run = runGuard(guard, args);
    assert.equal(run.status, 1);
    assert.equal(run.stderr, '::error::CLI publication refused: USAGE\n');
  }
});

test('the guard refuses however its entry point is reached', () => {
  const directory = artifact(PACKAGE_TEST);
  const expected = '::error::CLI publication refused: TAG_PUSH_REQUIRED\n';
  // A symlinked checkout directory makes the entry's argv path differ from its loaded real path.
  const linked = join(scratch, 'linked-tools');
  symlinkSync(dirname(guard), linked, process.platform === 'win32' ? 'junction' : 'dir');
  // A relative, non-canonical path reaches the same file another way.
  const relativePath = relative(scratch, join(linked, '..', 'linked-tools', 'release-guard.mjs'));
  for (const script of [join(linked, 'release-guard.mjs'), relativePath]) {
    const run = runGuard(script, [directory]);
    assert.equal(run.status, 1, script);
    assert.equal(run.stderr, expected, script);
  }
});

test('the guard refuses when its rule cannot be loaded', () => {
  // The entry point alone, without the core module beside it, still exits 1 with a fixed line.
  const lonely = join(scratch, 'lonely');
  mkdirSync(lonely);
  copyFileSync(guard, join(lonely, 'release-guard.mjs'));
  const run = runGuard(join(lonely, 'release-guard.mjs'), [artifact(PACKAGE_TEST)]);
  assert.equal(run.status, 1);
  assert.equal(run.stdout, '');
  assert.equal(run.stderr, '::error::CLI publication refused: GUARD_FAILURE\n');
});

test('the installed Web and network MCP profiles are pinned for development validation only', () => {
  const source = readFileSync(
    new URL('../../apps/cli/src/web/network-targets.ts', import.meta.url),
    'utf8',
  );
  assert.equal(
    createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex'),
    '99f503080d4b53891c7599c93a19f974814817f5d747bc367f167d7c0913efff',
    'Review the profile inventory and production qualification before updating the development pin.',
  );
});

for (const [label, rule, stderr] of [
  // Exercise the separate refusal even if the candidate rule is replaced.
  ['returns', '', '::error::CLI publication refused: NETWORK_PROFILES_UNQUALIFIED\n'],
  [
    'throws an error that is not its own',
    "const error = new Error('x'); error.code = 'ENOENT'; throw error;",
    '::error::CLI publication refused: GUARD_FAILURE\n',
  ],
  // The exit code was set to 1 before the rule ran, so a bare exit keeps it.
  ['exits the process itself', 'process.exit();', ''],
]) {
  test(`the guard refuses when its rule ${label}`, () => {
    const directory = join(scratch, `rule-${label.replaceAll(' ', '-')}`);
    mkdirSync(directory);
    copyFileSync(guard, join(directory, 'release-guard.mjs'));
    writeFileSync(
      join(directory, 'release-guard-core.mjs'),
      'export class ReleaseGuardError extends Error {\n' +
        '  constructor(code) { super(code); this.code = code; }\n' +
        '}\n' +
        `export function requireReleaseCandidate() { ${rule} }\n`,
    );
    const run = runGuard(join(directory, 'release-guard.mjs'), [artifact(PACKAGE_TEST)]);
    assert.equal(run.status, 1);
    assert.equal(run.stdout, '');
    assert.equal(run.stderr, stderr);
  });
}

const source = 'a'.repeat(40);
const repo = 'HodeTech/Relavium';
const base = `https://api.github.com/repos/${repo}/`;
const ciPath = `actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=${source}&per_page=2`;
const checkName = 'lint · typecheck · test';
const checkPath = `check-suites/42/check-runs?check_name=${encodeURIComponent(checkName)}&filter=latest&per_page=2`;
const policiesPath = 'environments/release/deployment-branch-policies?per_page=2';
const approvals = 'actions/runs/17/approvals';
const tagPath = 'git/ref/tags/v0.2.0';
const ancestry = `compare/${source}...main?per_page=1`;
const npm = 'https://registry.npmjs.org/relavium/0.2.0';
const priorJobs = 'actions/runs/17/attempts/1/jobs?per_page=100';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fixture({
  version = '0.2.0',
  attempt = '1',
  packAttempt = '1',
  entry = '',
  map = false,
  manifestVersion = version,
} = {}) {
  const manifest = {
    name: 'relavium',
    version,
    type: 'module',
    bin: { relavium: 'dist/index.js' },
    engines: { node: '>=22' },
    dependencies: { commander: '^14.0.0' },
  };
  const files = new Map([
    [
      'package/dist/index.js',
      Buffer.from(`#!/usr/bin/env node\nthrow Error('must never run');\n${entry}`),
    ],
    [
      'package/package.json',
      Buffer.from(JSON.stringify({ ...manifest, version: manifestVersion })),
    ],
  ]);
  if (map) files.set('package/dist/index.js.map', Buffer.from('{}'));
  const binary = gzipSync(ustar(files));
  const digest = hash(binary);
  const tarball = `relavium-${version}.tgz`;
  const receipt = {
    version: 1,
    mode: 'package_test',
    dirty: false,
    source,
    packageVersion: version,
    tarball,
    tarballSha256: digest,
    archiveBytes: binary.length,
    package: manifest,
    files: Array.from(files, ([path, bytes]) => ({
      path,
      bytes: bytes.length,
      sha256: hash(bytes),
      mode: path === 'package/dist/index.js' ? 0o755 : 0o644,
    })),
    origin: {
      kind: 'github',
      repository: repo,
      workflow: 'Release CLI',
      runId: '17',
      runAttempt: packAttempt,
      event: 'push',
      source,
    },
    toolchain: { node: 'v24.11.0', pnpm: '9.12.3' },
  };
  const path = artifact({
    [tarball]: binary,
    'package-test-receipt.json': JSON.stringify(receipt),
  });
  const ref = `refs/tags/v${version}`;
  const env = {
    GITHUB_ACTIONS: 'true',
    GITHUB_REPOSITORY: repo,
    GITHUB_REPOSITORY_ID: '1258511665',
    GITHUB_JOB: 'publish',
    GITHUB_WORKFLOW: 'Release CLI',
    GITHUB_WORKFLOW_REF: `${repo}/.github/workflows/release.yml@${ref}`,
    GITHUB_WORKFLOW_SHA: source,
    GITHUB_SHA: source,
    GITHUB_REF: ref,
    GITHUB_REF_TYPE: 'tag',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_RUN_ID: '17',
    GITHUB_RUN_ATTEMPT: attempt,
    NATIVE_ENABLED: 'false',
    NATIVE_STAGE_ATTEMPT: '',
    ADMITTED_SOURCE: source,
    RELEASE_ARTIFACT: `relavium-tarball-17-${packAttempt}`,
    RELEASE_DIGEST: digest,
    RELEASE_CREATED: 'true',
    RELEASE_DELETED: 'false',
    RELEASE_FORCED: 'false',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'mock',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'mock',
    GITHUB_TOKEN: 'test-only',
  };
  const bodies = {
    'environments/release': {
      id: 5,
      name: 'release',
      deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
      protection_rules: [
        { type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 7 } }] },
      ],
    },
    [policiesPath]: { total_count: 1, branch_policies: [{ type: 'tag', name: 'v*' }] },
    [approvals]: [
      {
        state: 'approved',
        user: { id: 7 },
        environments: [{ id: 5, name: 'release' }],
        comment: `Qualified Web and network MCP v0.2.0 ${source} ${digest} attempt ${attempt} evidence MVP-10.02`,
      },
    ],
    [ciPath]: {
      total_count: 1,
      workflow_runs: [
        {
          id: 41,
          path: '.github/workflows/ci.yml',
          event: 'push',
          head_branch: 'main',
          head_sha: source,
          repository: { id: 1258511665 },
          head_repository: { id: 1258511665 },
          check_suite_id: 42,
          status: 'completed',
          conclusion: 'success',
        },
      ],
    },
    [checkPath]: {
      total_count: 1,
      check_runs: [
        {
          id: 43,
          name: checkName,
          head_sha: source,
          app: { slug: 'github-actions' },
          check_suite: { id: 42 },
          details_url: `https://github.com/${repo}/actions/runs/41/job/43`,
          status: 'completed',
          conclusion: 'success',
        },
      ],
    },
    [ancestry]: { status: 'identical', merge_base_commit: { sha: source } },
    [tagPath]: { ref, object: { type: 'commit', sha: source } },
    [priorJobs]: {
      total_count: 1,
      jobs: [
        {
          name: 'build + pack the tarball',
          run_id: 17,
          run_attempt: 1,
          head_sha: source,
          status: 'completed',
          conclusion: 'skipped',
          steps: [],
        },
      ],
    },
  };
  const requests = [];
  const request = async (url, options) => {
    requests.push({ url, options });
    if (url === npm) return new globalThis.Response(null, { status: 404 });
    return globalThis.Response.json(bodies[url.slice(base.length)]);
  };
  return { path, env, requests, request, bodies, tarball, receipt };
}

async function admit({ path, env, request, tool = '11.5.1' }) {
  return requireReleaseCandidate(path, env, request, () => tool);
}

async function refused(sample, code) {
  await assert.rejects(
    admit(sample),
    (error) => error instanceof ReleaseGuardError && error.code === code,
  );
}

test('only the reviewed archive passes and the GitHub credential stays on GitHub', async () => {
  const sample = fixture();
  assert.deepEqual(await admit(sample), { qualified: true, tarball: sample.tarball });
  assert.equal(sample.requests.length, 8);
  for (const { url, options } of sample.requests) {
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    if (url === npm) assert.equal(options.headers, undefined);
    else {
      assert.ok(url.startsWith(base));
      assert.equal(options.headers.Authorization, 'Bearer test-only');
    }
  }
});

test('an annotated tag resolves to the exact main ancestor and retries reuse the original bytes', async () => {
  const sample = fixture({ attempt: '2' });
  const sha = 'b'.repeat(40);
  sample.bodies[tagPath].object = { type: 'tag', sha };
  sample.bodies[`git/tags/${sha}`] = {
    tag: 'v0.2.0',
    sha,
    object: { type: 'commit', sha: source },
  };
  sample.bodies[ancestry].status = 'ahead';
  assert.equal((await admit(sample)).qualified, true);
  sample.bodies[`git/tags/${sha}`].object.sha = sha;
  await refused(sample, 'TAG_CHANGED');
});

test('a retry can recover a skipped build but cannot replace an earlier package', async () => {
  const sample = fixture({ attempt: '2', packAttempt: '2' });
  assert.equal((await admit(sample)).qualified, true);
  const pack = sample.bodies[priorJobs].jobs[0];
  const previous = { ...pack };
  const skippedUpload = {
    name: 'Upload the public tarball and package-test receipt',
    status: 'completed',
    conclusion: 'skipped',
  };
  for (const change of [
    { name: 'another job' },
    { run_attempt: 2 },
    { run_id: 18 },
    { head_sha: 'b'.repeat(40) },
    { conclusion: 'failure' },
    { conclusion: 'cancelled', steps: undefined },
    { conclusion: 'failure', steps: [skippedUpload, skippedUpload] },
    { conclusion: 'cancelled', steps: [{ ...skippedUpload, status: 'in_progress' }] },
    { steps: [{ ...skippedUpload, conclusion: 'success' }] },
  ]) {
    Object.assign(pack, previous, change);
    await refused(sample, 'PACK_HISTORY');
  }
  Object.assign(pack, previous, { conclusion: 'failure', steps: [skippedUpload] });
  assert.equal((await admit(sample)).qualified, true);
  sample.bodies[priorJobs].jobs.push(previous);
  sample.bodies[priorJobs].total_count = 2;
  await refused(sample, 'PACK_HISTORY');
  sample.bodies[priorJobs].jobs.pop();
  sample.bodies[priorJobs].total_count = 1;
  pack.conclusion = 'success';
  await refused(sample, 'PACK_HISTORY');
  pack.conclusion = 'failure';
  pack.steps = [
    { name: 'Upload the public tarball and package-test receipt', conclusion: 'success' },
  ];
  await refused(sample, 'PACK_HISTORY');
  sample.bodies[priorJobs].total_count = 101;
  await refused(sample, 'PACK_HISTORY');
});

for (const [code, values] of Object.entries({
  TAG_PUSH_REQUIRED: {
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_REPOSITORY: 'other/Relavium',
    GITHUB_REPOSITORY_ID: '1',
    GITHUB_REF_PROTECTED: 'false',
    GITHUB_REF_TYPE: 'branch',
    GITHUB_WORKFLOW: 'CI',
    RELEASE_CREATED: 'false',
    RELEASE_DELETED: 'true',
    RELEASE_FORCED: 'true',
  },
  NATIVE_STAGE_REQUIRED: { NATIVE_ENABLED: undefined, NATIVE_STAGE_ATTEMPT: '1' },
  SOURCE_MISMATCH: {
    ADMITTED_SOURCE: '',
    GITHUB_WORKFLOW_REF: 'other.yml',
    GITHUB_WORKFLOW_SHA: '0'.repeat(40),
  },
  ARTIFACT_MISMATCH: {
    RELEASE_DIGEST: '0'.repeat(64),
    RELEASE_ARTIFACT: 'relavium-tarball-17-2',
    GITHUB_RUN_ID: '18',
  },
  TRUSTED_PUBLISHER_REQUIRED: {
    NODE_AUTH_TOKEN: 'fallback',
    NPM_TOKEN: 'fallback',
    NPM_ID_TOKEN: 'another-identity',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: undefined,
  },
  GITHUB_UNAVAILABLE: { GITHUB_TOKEN: '' },
})) {
  test(`${code} refuses mismatched release inputs before HTTP`, async () => {
    for (const [key, value] of Object.entries(values)) {
      const sample = fixture();
      sample.env[key] = value;
      await refused(sample, code);
      assert.equal(sample.requests.length, 0);
    }
  });
}

test('rejects the sunset, prereleases, older npm and noncanonical versions', async () => {
  for (const version of ['1.0.0', '2.0.1', '0.2.0-rc.1', '0.2.0+ci', '0.02.0'])
    await refused(fixture({ version }), 'TAG_PUSH_REQUIRED');
  for (const tool of ['11.5.0', '10.9.7', '11.5.1-beta', 'unknown'])
    await refused({ ...fixture(), tool }, 'NPM_VERSION');
});

test('archive contents are checked even when the outer digest and receipt agree', async () => {
  for (const options of [
    { manifestVersion: '0.2.1' },
    { map: true },
    { entry: '//# sourceMappingURL=index.js.map' },
    { packAttempt: '2' },
  ]) {
    await refused(fixture(options), 'ARTIFACT_MISMATCH');
  }
  const sample = fixture();
  writeFileSync(join(sample.path, sample.tarball), 'changed');
  await refused(sample, 'ARTIFACT_MISMATCH');
});

for (const [code, changes] of Object.entries({
  RELEASE_ENVIRONMENT: [
    (b) => (b['environments/release'].protection_rules = []),
    (b) => (b[policiesPath].branch_policies[0].type = 'branch'),
    (b) => (b[policiesPath].total_count = 2),
    (b) => (b[policiesPath].branch_policies[0].name = '*'),
  ],
  NETWORK_PROFILES_UNQUALIFIED: [
    (b) => (b[approvals] = []),
    (b) => (b[approvals][0].state = 'rejected'),
    (b) => (b[approvals][0].user.id = 4),
    (b) => (b[approvals][0].environments[0].id = 6),
    ...['attempt 1', 'v0.2.0', 'MVP-10.02', source].map(
      (part) => (b) =>
        (b[approvals][0].comment = b[approvals][0].comment.replace(part, '<record>')),
    ),
    (b) =>
      (b[approvals][0].comment = b[approvals][0].comment.replace(/[a-f0-9]{64}/u, '0'.repeat(64))),
  ],
  MAIN_CI_REQUIRED: [
    (b) => (b[ciPath].total_count = 2),
    (b) => (b[ciPath].workflow_runs = []),
    (b) => (b[ciPath].workflow_runs[0].event = 'pull_request'),
    (b) => (b[ciPath].workflow_runs[0].head_branch = 'development'),
    (b) => (b[ciPath].workflow_runs[0].head_sha = '0'.repeat(40)),
    (b) => (b[ciPath].workflow_runs[0].path = '.github/workflows/other.yml'),
    (b) => (b[ciPath].workflow_runs[0].head_repository.id = 42),
    (b) => (b[ciPath].workflow_runs[0].status = 'in_progress'),
    (b) => (b[ciPath].workflow_runs[0].conclusion = 'failure'),
  ],
  CI_CHECK_REQUIRED: [
    (b) => (b[checkPath].check_runs[0].conclusion = 'skipped'),
    (b) => (b[checkPath].check_runs[0].app.slug = 'another'),
    (b) => (b[checkPath].check_runs[0].head_sha = '0'.repeat(40)),
    (b) => (b[checkPath].check_runs[0].check_suite.id = 6),
    (b) => (b[checkPath].check_runs[0].details_url = 'https://example.invalid'),
    (b) => (b[checkPath].total_count = 0),
  ],
  MAIN_ANCESTRY: [
    (b) => (b[ancestry].status = 'behind'),
    (b) => (b[ancestry].merge_base_commit.sha = ''),
  ],
  TAG_CHANGED: [(b) => (b[tagPath].object.sha = ''), (b) => (b[tagPath].ref = 'refs/tags/v0.2.1')],
})) {
  test(`${code} refuses missing, stale or mismatched remote proof`, async () => {
    for (const change of changes) {
      const sample = fixture();
      change(sample.bodies);
      await refused(sample, code);
    }
  });
}

test('unavailable, oversized or ambiguous responses never authorize publication', async () => {
  for (const request of [
    async () => {
      throw Error('sensitive detail');
    },
    async () => new globalThis.Response('not JSON'),
    async () => new globalThis.Response('x'.repeat(4 * 1024 * 1024 + 1)),
    async () => new globalThis.Response(null, { status: 403 }),
  ])
    await refused({ ...fixture(), request }, 'GITHUB_UNAVAILABLE');
  for (const status of [200, 302, 429, 503]) {
    const sample = fixture();
    await refused(
      {
        ...sample,
        request: (url, options) =>
          url === npm ? new globalThis.Response(null, { status }) : sample.request(url, options),
      },
      'CHECK_REGISTRY',
    );
  }
});

test('the entry writes one checked path only for a successful verification in the publish directory', () => {
  const cwd = join(scratch, 'positive-entry');
  mkdirSync(cwd);
  copyFileSync(guard, join(cwd, 'release-guard.mjs'));
  writeFileSync(
    join(cwd, 'release-guard-core.mjs'),
    'export class ReleaseGuardError extends Error {constructor(code){super(code);this.code=code}}\n' +
      "export async function requireReleaseCandidate(){return {qualified:true,tarball:'relavium-0.2.0.tgz'}}\n",
  );
  const output = join(cwd, 'output.txt');
  function run(path, file = output) {
    return spawnSync(process.execPath, ['release-guard.mjs', path], {
      cwd,
      encoding: 'utf8',
      timeout: 10000,
      env: { ...process.env, GITHUB_OUTPUT: file },
    });
  }
  assert.equal(run('./other').status, 1);
  assert.equal(run('./artifact', cwd).status, 1);
  const result = run('./artifact');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'tarball=./artifact/relavium-0.2.0.tgz\n');
});

test('native staging cannot be reused by an npm-only rerun', async () => {
  const sample = fixture({ attempt: '2' });
  assert.equal(sample.env.NATIVE_ENABLED, 'false');
  for (const prior of ['1', '2', '0', 'garbage', undefined]) {
    sample.env.NATIVE_STAGE_ATTEMPT = prior;
    await refused(sample, 'NATIVE_STAGE_REQUIRED');
  }
  sample.env.NATIVE_ENABLED = 'true';
  for (const prior of ['', undefined, '1']) {
    sample.env.NATIVE_STAGE_ATTEMPT = prior;
    await refused(sample, 'NATIVE_STAGE_REQUIRED');
  }
  sample.env.NATIVE_STAGE_ATTEMPT = '2';
  assert.equal((await admit(sample)).qualified, true);
});
