/** ADR-0161 prototype for synthetic fixtures. This script never opens an operator workspace. */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { cp, link, mkdir, mkdtemp, readFile, rm, statfs, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { arch, release } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';

const BWRAP = '/usr/bin/bwrap';
const TRUE = '/usr/bin/true';
const ENV = { HOME: '/home/fixture', TMPDIR: '/scratch', PATH: '/usr/bin:/bin', LANG: 'C' };
const DISTRO_NODE_BUILTINS = [
  '/usr/share/nodejs/cjs-module-lexer/dist/lexer.js',
  '/usr/share/nodejs/cjs-module-lexer/lexer.js',
  '/usr/share/nodejs/undici/undici-fetch.js',
  '/usr/share/nodejs/acorn/dist/acorn.js',
  '/usr/share/nodejs/acorn-walk/dist/walk.js',
];

function mountsFor(executables) {
  const paths = new Set(executables);
  if (process.execPath === '/usr/bin/node' && process.config.variables.node_shared === true)
    for (const path of DISTRO_NODE_BUILTINS) paths.add(path);
  for (const executable of executables) {
    const libraries = execFileSync('/usr/bin/ldd', [executable], {
      env: { LANG: 'C', PATH: '/usr/bin:/bin' },
      encoding: 'utf8',
      timeout: 2_000,
      maxBuffer: 32_768,
    });
    assert.doesNotMatch(libraries, /not found/u);
    for (const line of libraries.split('\n')) {
      const dependency = /(?:^\s*|=>\s*)(\/\S+)\s+\(0x[\da-f]+\)/iu.exec(line)?.[1];
      if (dependency !== undefined) paths.add(dependency);
    }
  }
  return [...paths]
    .sort((left, right) => {
      if (left < right) return -1;
      return left > right ? 1 : 0;
    })
    .flatMap((path) => ['--ro-bind', path, path]);
}

function runInView(worktree, scratch, toolchain, args) {
  const result = spawnSync(
    BWRAP,
    [
      '--json-status-fd',
      '3',
      '--die-with-parent',
      '--new-session',
      '--unshare-all',
      '--cap-drop',
      'ALL',
      '--dev',
      '/dev',
      '--proc',
      '/proc',
      '--tmpfs',
      '/tmp',
      '--dir',
      ENV.HOME,
      ...toolchain,
      '--bind',
      worktree,
      '/workspace',
      '--ro-bind',
      join(worktree, 'AGENTS.md'),
      '/workspace/AGENTS.md',
      '--bind',
      scratch,
      ENV.TMPDIR,
      '--chdir',
      '/workspace',
      '--',
      ...args,
    ],
    {
      env: ENV,
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
      encoding: 'utf8',
      timeout: 3_000,
      maxBuffer: 32_768,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  const records = (result.output[3] ?? '').trim().split('\n').map(JSON.parse);
  assert.equal(records.length, 2);
  assert.ok(Number.isSafeInteger(records[0]['child-pid']) && records[0]['child-pid'] > 0);
  assert.equal(records[1]['exit-code'], 0);
  return result.stdout;
}

function summary(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  const percentile = (p) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { samples: sorted.length, medianMs: percentile(0.5), p95Ms: percentile(0.95) };
}

async function publishNew(source, candidate, pending, file) {
  // This pilot covers one newly created, predetermined fixture file. The host creates
  // the publication staging entry outside the namespace's writable paths.
  await writeFile(pending, await readFile(join(candidate, file)), { flag: 'wx', mode: 0o600 });
  try {
    await link(pending, join(source, file));
    return 'published';
  } catch (error) {
    if (error?.code === 'EEXIST') return 'conflict';
    throw error;
  } finally {
    await rm(pending, { force: true });
  }
}

async function publishExisting(addon, source, candidate, home, file, before) {
  const target = join(source, file);
  const cancellation = addon.createWriteCancellation();
  const mask = process.umask();
  const prepared = await addon.prepareExistingMetadata(target, false, mask);
  let stage;
  try {
    stage = await addon.stageExistingMetadata(
      prepared,
      home,
      before,
      await readFile(join(candidate, file)),
      randomBytes(16).toString('hex'),
      mask,
      cancellation,
    );
    await addon.publishMetadata(stage, mask, cancellation);
  } finally {
    try {
      if (stage !== undefined) await addon.releaseMetadataStage(stage);
    } finally {
      await addon.releaseExistingMetadata(prepared);
    }
  }
}

const TASK = `
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const input = readFileSync('input.txt', 'utf8');
assert.equal(input, 'source');
assert.equal(readFileSync('AGENTS.md', 'utf8'), 'fixture instructions');
writeFileSync('output.txt', input.toUpperCase(), { flag: 'wx' });
writeFileSync('concurrent.txt', 'candidate', { flag: 'wx' });
writeFileSync('replacement.txt', 'candidate replacement');
writeFileSync('edited-by-user.txt', 'candidate replacement');
writeFileSync(join(tmpdir(), 'tool-cache.txt'), 'scratch');
process.stdout.write('complete');
`;

assert.equal(process.platform, 'linux');
assert.ok(process.getuid?.() > 0, 'Run the synthetic prototype as an unprivileged fixture user.');
const addonPath = process.argv[2];
assert.ok(addonPath === undefined || (isAbsolute(addonPath) && addonPath.endsWith('.node')));
const addon = addonPath === undefined ? undefined : createRequire(import.meta.url)(addonPath);
const fixtureParent = process.argv[3] ?? '/var/tmp';
assert.ok(isAbsolute(fixtureParent));
const root = await mkdtemp(join(fixtureParent, 'relavium-linux-view-'));
try {
  const source = join(root, 'source');
  const candidate = join(root, 'candidate');
  const scratch = join(root, 'scratch');
  const pending = join(root, 'publication');
  const before = Buffer.from('baseline');
  await Promise.all([mkdir(source, { mode: 0o700 }), mkdir(scratch, { mode: 0o700 })]);
  await Promise.all([
    writeFile(join(source, 'AGENTS.md'), 'fixture instructions'),
    writeFile(join(source, 'input.txt'), 'source'),
    writeFile(join(source, 'task.mjs'), TASK),
    writeFile(join(source, 'replacement.txt'), before),
    writeFile(join(source, 'edited-by-user.txt'), before),
  ]);
  const copy = (from, to) => cp(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE });
  await copy(source, candidate);

  const mounts = mountsFor([process.execPath, TRUE]);
  assert.equal(runInView(candidate, scratch, mounts, [process.execPath, 'task.mjs']), 'complete');
  await assert.rejects(readFile(join(source, 'output.txt')), { code: 'ENOENT' });
  assert.equal(await readFile(join(scratch, 'tool-cache.txt'), 'utf8'), 'scratch');
  assert.equal(await publishNew(source, candidate, pending, 'output.txt'), 'published');
  assert.equal(await readFile(join(source, 'output.txt'), 'utf8'), 'SOURCE');
  await writeFile(join(source, 'concurrent.txt'), 'operator', { flag: 'wx' });
  assert.equal(await publishNew(source, candidate, pending, 'concurrent.txt'), 'conflict');
  assert.equal(await readFile(join(source, 'concurrent.txt'), 'utf8'), 'operator');
  assert.equal(await readFile(join(source, 'AGENTS.md'), 'utf8'), 'fixture instructions');

  let nativePublication;
  if (addon !== undefined) {
    const home = join(root, 'native-home');
    await mkdir(home, { mode: 0o700 });
    assert.deepEqual(await readFile(join(source, 'replacement.txt')), before);
    await publishExisting(addon, source, candidate, home, 'replacement.txt', before);
    assert.equal(await readFile(join(source, 'replacement.txt'), 'utf8'), 'candidate replacement');
    await writeFile(join(source, 'edited-by-user.txt'), 'operator edit');
    await assert.rejects(
      publishExisting(addon, source, candidate, home, 'edited-by-user.txt', before),
      {
        message: 'RELAVIUM_NATIVE_WRITE:changed:not_needed',
      },
    );
    assert.equal(await readFile(join(source, 'edited-by-user.txt'), 'utf8'), 'operator edit');
    nativePublication = { replacedExactBytes: true, preservedConcurrentEdit: true };
  }

  const measure = (wrapped) => {
    const started = performance.now();
    if (wrapped) runInView(candidate, scratch, mounts, [TRUE]);
    else execFileSync(TRUE, [], { cwd: candidate, env: ENV, timeout: 2_000 });
    return performance.now() - started;
  };
  for (let pair = 0; pair < 5; pair++) {
    measure(false);
    measure(true);
  }
  const warm = [];
  for (let pair = 0; pair < 40; pair++) {
    const wrappedFirst = pair % 2 === 0;
    const first = measure(wrappedFirst);
    const second = measure(!wrappedFirst);
    warm.push(wrappedFirst ? first - second : second - first);
  }

  const snapshots = [];
  const cohort = join(root, 'cohort');
  await mkdir(cohort, { mode: 0o700 });
  for (let offset = 0; offset < 5_000; offset += 100)
    await Promise.all(
      Array.from({ length: 100 }, (_, index) =>
        writeFile(join(cohort, `${offset + index}.txt`), 'a synthetic project source file\n'),
      ),
    );
  for (let index = 0; index < 20; index++) {
    const worktree = join(root, `measurement-${index}`);
    const started = performance.now();
    await copy(cohort, worktree);
    snapshots.push(performance.now() - started);
    await rm(worktree, { recursive: true, force: true });
  }
  process.stdout.write(
    `${JSON.stringify({
      arch: arch(),
      kernel: release(),
      node: process.version,
      filesystemMagic: (await statfs(root)).type.toString(16),
      wrapper: execFileSync(BWRAP, ['--version'], { encoding: 'utf8', timeout: 2_000 }).trim(),
      checked: {
        nodeScript: true,
        scratch: true,
        hostUnchangedBeforePublication: true,
        newFilePublication: true,
        preservesConcurrentFile: true,
      },
      nativePublication,
      warmAdded: summary(warm),
      snapshotOf5000Files: summary(snapshots),
    })}\n`,
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
