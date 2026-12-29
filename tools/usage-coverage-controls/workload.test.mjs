import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { mutations as secretControls } from '../secrets-controls/mutations.mjs';
import { mutations, permanentFiles } from './mutations.mjs';
import {
  aliases,
  assertCliHomeHook,
  cliHomeHook,
  captureSource,
  digest,
  instrument,
  rejectUnknownAlias,
  relativeSource,
} from './source-graph.mjs';
import {
  assertNativeReadiness,
  assertPermanentWorkload,
  finishUsage,
  ordinaryPhaseTimeoutMs,
  permanentId,
  permanentPhaseTimeoutMs,
  permanentWorkload,
  usagePlan,
} from './workload.mjs';

const mechanisms = usagePlan(['--shard', '1/2']);
const native = usagePlan(['--shard', '2/2']);
const permanent = {
  tests: Array.from({ length: permanentWorkload.cases }),
  runtime: { nativeChildren: 71, readinessTimeoutChildren: 1 },
};

function shardSummary(plan) {
  return {
    complete: false,
    shard: { ...plan.shard, complete: false },
    mechanisms: plan.selected,
    permanent: plan.permanent ? permanent : undefined,
  };
}

test('usage shards cover all three-phase mechanisms and the intact permanent cohort exactly once', () => {
  assert.deepEqual(usagePlan([]), { selected: mutations, permanent: true });
  assert.deepEqual(mechanisms.selected, mutations);
  assert.equal(mechanisms.permanent, false);
  assert.deepEqual(native.selected, []);
  assert.equal(native.permanent, true);
  assert.deepEqual(
    [...mechanisms.shard.members, ...native.shard.members],
    [...mutations.map((entry) => entry.id), permanentId],
  );
  for (const [index, plan] of [mechanisms, native].entries()) {
    assert.equal(plan.shard.index, index + 1);
    assert.equal(plan.shard.count, 2);
    assert.equal(plan.shard.declared, mutations.length + 1);
    const summary = shardSummary(plan);
    finishUsage(plan, summary);
    assert.equal(summary.shard.complete, true);
    assert.equal(summary.complete, false);
  }
  const full = { mechanisms: mutations, permanent, complete: false };
  finishUsage(usagePlan([]), full);
  assert.equal(full.complete, true);
});

test('usage shards refuse short, extra or swapped inventories before claiming success', () => {
  for (const [plan, change] of [
    [mechanisms, { mechanisms: mutations.slice(1) }],
    [mechanisms, { mechanisms: [...mutations, mutations[0]] }],
    [mechanisms, { permanent }],
    [native, { mechanisms: [mutations[0]] }],
    [native, { permanent: undefined }],
    [native, { permanent: { ...permanent, tests: [] } }],
    [native, { shard: shardSummary(mechanisms).shard }],
  ]) {
    const summary = { ...shardSummary(plan), ...change };
    assert.throws(() => finishUsage(plan, summary));
    assert.equal(summary.complete, false);
    assert.equal(summary.shard.complete, false);
  }
});

test('targeted usage still selects one mutation and ambiguous or unsupported selections fail', () => {
  assert.deepEqual(usagePlan(['--mechanism', mutations[0].id]), {
    selected: [mutations[0]],
    permanent: false,
  });
  for (const args of [
    ['--mechanism', permanentId],
    ['--mechanism', 'unknown'],
    ['--shard'],
    ['--shard', '1/2', '--mechanism', mutations[0].id],
    ['--shard', '1/1'],
    ['--shard', '1/3'],
    ['--shard', '01/2'],
    ['--shard', '0/2'],
    ['--shard', '3/2'],
    ['--other', '1/2'],
  ])
    assert.throws(() => usagePlan(args));
});

test('supported workspace exports map to exact owned sources, with unknown aliases refused', () => {
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  for (const name of ['shared', 'llm', 'core', 'authoring', 'db', 'mcp']) {
    const info = JSON.parse(
      readFileSync(join(repository, `packages/${name}/package.json`), 'utf8'),
    );
    for (const [subpath, target] of Object.entries(info.exports)) {
      const specifier =
        subpath === '.' ? `@relavium/${name}` : `@relavium/${name}/${subpath.slice(2)}`;
      const source = `packages/${name}/src/${target.import.slice('./dist/'.length).replace(/\.js$/, '.ts')}`;
      assert.equal(aliases[specifier], source);
      assert.equal(relativeSource({ sourceRoot: repository }, specifier), join(repository, source));
      assert.doesNotThrow(() => rejectUnknownAlias(specifier));
    }
  }
  for (const specifier of [
    '@relavium/shared/private',
    '@relavium/shared/../core',
    '@relavium/llm/private',
    '@relavium/llm/scrub-secrets/private',
    '@relavium/core/tool-dispatch-error/private',
    '@relavium/unknown',
  ])
    assert.throws(() => rejectUnknownAlias(specifier), /USAGE_UNKNOWN_WORKSPACE_ALIAS/);
});

test('the complete native/scale workload has its own calculated bound and exact inventory', () => {
  assert.equal(ordinaryPhaseTimeoutMs, 300_000);
  assert.equal(permanentPhaseTimeoutMs, 300_000 + 71 * 20_000 + 600_000);
  const result = permanent;
  assert.doesNotThrow(() => assertPermanentWorkload(result));
  for (const count of [
    0, 440, 449, 452, 454, 455, 456, 458, 459, 460, 475, 476, 477, 480, 481, 482, 485, 486, 487,
    492, 493, 494,
  ]) {
    assert.throws(
      () => assertPermanentWorkload({ ...result, tests: Array.from({ length: count }) }),
      /Permanent case inventory drift/,
    );
  }
  for (const count of [0, 69, 70, 72]) {
    assert.throws(
      () =>
        assertPermanentWorkload({
          ...result,
          runtime: { ...result.runtime, nativeChildren: count },
        }),
      /Permanent native-child inventory drift/,
    );
  }
  for (const count of [0, 2])
    assert.throws(
      () =>
        assertPermanentWorkload({
          ...result,
          runtime: { ...result.runtime, readinessTimeoutChildren: count },
        }),
      /Missing\/extra native timeout control/,
    );
});

test('installed Vitest collection matches the permanent and secrets inventories', () => {
  const repository = realpathSync(fileURLToPath(new URL('../../', import.meta.url)));
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-usage-inventory-')));
  const graph = join(scratch, 'source');
  const output = join(scratch, 'collected.json');
  const config = join(scratch, 'vitest.config.mjs');
  try {
    const manifest = captureSource(repository, graph);
    const hook = manifest.files.find((file) => file.path === cliHomeHook);
    assert.equal(hook?.sha256, digest(readFileSync(join(graph, cliHomeHook))));
    assert.equal(new Set(permanentFiles).size, permanentFiles.length, 'Duplicate permanent file');
    const files = [
      ...new Set([...permanentFiles, ...secretControls.flatMap((control) => control.files)]),
    ];
    const homes = [
      '',
      ...new Set([...Object.values(aliases), ...files].map((file) => file.split('/src/')[0])),
    ];
    // Exercise a clean install-only tree even when the developer has build outputs.
    // Link public external packages only: workspace aliases must resolve the copied source.
    for (const home of homes) {
      assert.equal(existsSync(join(graph, home, 'dist')), false);
      const original = join(repository, home, 'node_modules');
      const destination = join(graph, home, 'node_modules');
      mkdirSync(destination, { recursive: true });
      if (!existsSync(original)) continue;
      for (const entry of readdirSync(original)) {
        if (entry.startsWith('.') || entry === '@relavium') continue;
        const target = realpathSync(join(original, entry));
        assert.ok(statSync(target).isDirectory());
        symlinkSync(
          target,
          join(destination, entry),
          process.platform === 'win32' ? 'junction' : 'dir',
        );
      }
    }
    const common = {
      root: graph,
      test: {
        environment: 'node',
        include: permanentFiles,
        setupFiles: [join(graph, cliHomeHook)],
        passWithNoTests: false,
        fileParallelism: false,
        maxWorkers: 1,
      },
    };
    const collect = () =>
      execFileSync(
        process.execPath,
        [
          join(repository, 'node_modules/vitest/vitest.mjs'),
          'list',
          '--config',
          config,
          `--json=${output}`,
        ],
        { cwd: graph, timeout: 120_000, maxBuffer: 4 * 1024 * 1024, stdio: 'pipe' },
      );
    writeFileSync(config, `export default ${JSON.stringify(common)};`);
    assert.throws(
      collect,
      (cause) =>
        cause instanceof Error &&
        'stderr' in cause &&
        /Failed to resolve|Cannot find|Failed to load/.test(String(cause.stderr)),
      'A source-only collector without aliases must refuse missing workspace packages',
    );
    // The positive collection also covers secrets-only files, even when
    // the usage suite has no dependency on them. Collect shared files once.
    common.test.include = files;
    const mappings = Object.entries(aliases)
      .map(
        ([name, path]) =>
          `{find:new RegExp(${JSON.stringify('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$')}),replacement:${JSON.stringify(join(graph, path))}}`,
      )
      .join(',');
    const forbidden = homes
      .filter(Boolean)
      .map((home) => join(repository, home).replaceAll('\\', '/') + '/');
    writeFileSync(
      config,
      `import {existsSync,realpathSync} from 'node:fs';
      export default {...${JSON.stringify(common)},resolve:{alias:[${mappings}]},
      plugins:[{name:'no-original-workspace',enforce:'pre',transform(_code,id){
        const file=id.split('?')[0];if(existsSync(file)){
          const physical=realpathSync(file).replaceAll('\\\\','/');
          if(${JSON.stringify(forbidden)}.some(root=>physical.startsWith(root)))
            throw new Error('PERMANENT_COLLECTOR_WORKSPACE_ESCAPE');
        }
      }}]};`,
    );
    // Vitest's optional --json argument is a filename, including the literal string "true".
    // Always give an owned output path: no filter may become the reporter's destination.
    collect();
    const collected = JSON.parse(readFileSync(output, 'utf8'));
    assert.ok(Array.isArray(collected));
    const counts = new Map();
    for (const item of collected) {
      const file = relative(graph, realpathSync(item.file)).replaceAll('\\', '/');
      counts.set(file, (counts.get(file) ?? 0) + 1);
    }
    assert.deepEqual([...counts.keys()].sort(), files.sort(), 'Collected file inventory drift');
    // Report all stale cohorts together, including files used by several controls.
    const drift = new Set();
    const checkCount = (label, paths, expected) => {
      const actual = paths.reduce((n, file) => n + counts.get(file), 0);
      if (actual !== expected) drift.add(`${label} expected ${expected}, collected ${actual}`);
    };
    checkCount('Permanent usage suite', permanentFiles, permanentWorkload.cases);
    for (const control of secretControls) {
      checkCount(control.files.join(', '), control.files, control.expectedTests);
    }
    assert.equal(drift.size, 0, [...drift].join('\n'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('only the loaded-but-unready timeout control may omit a real readiness barrier', () => {
  const child = { pid: 123, callerPid: 456, mode: 'readiness-timeout-control', stage: 'spawn' };
  const records = [
    child,
    { ...child, stage: 'not-ready', kind: 'WAITING' },
    { ...child, stage: 'readiness-timeout' },
    { ...child, stage: 'close', signal: 'SIGKILL', code: null },
  ];
  assert.doesNotThrow(() => assertNativeReadiness(child, records));
  for (let index = 0; index < records.length; index++)
    assert.throws(() =>
      assertNativeReadiness(
        child,
        records.filter((_, i) => i !== index),
      ),
    );
  for (const changed of [
    records.map((r) => (r.stage === 'not-ready' ? { ...r, kind: 'CUT' } : r)),
    records.map((r) => (r.stage === 'close' ? { ...r, signal: null, code: 0 } : r)),
    records.map((r) => (r.stage === 'readiness-timeout' ? { ...r, pid: 124 } : r)),
    records.map((r) => (r.stage === 'not-ready' ? { ...r, callerPid: 457 } : r)),
    [...records, { ...child, stage: 'barrier', kind: 'CUT' }],
    [records[0], records[2], records[1], records[3]],
  ])
    assert.throws(() => assertNativeReadiness(child, changed));
  const ordinary = { ...child, mode: 'lock-release' };
  assert.throws(
    () => assertNativeReadiness(ordinary, records),
    /Native child did not reach real barrier/,
  );
  assert.doesNotThrow(() =>
    assertNativeReadiness(ordinary, [{ ...ordinary, stage: 'barrier', kind: 'LOCKED' }]),
  );
});

test('compiler reuse is state-local and never bypasses physical source or compiler admission', () => {
  const repository = fileURLToPath(new URL('../../', import.meta.url));
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-compiler-reuse-')));
  const original = Module.prototype.require;
  let loads = 0;
  try {
    writeFileSync(join(scratch, 'package.json'), '{"type":"module"}');
    symlinkSync(
      join(repository, 'node_modules'),
      join(scratch, 'node_modules'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const path = join(scratch, 'owned.ts');
    const source = 'export const value: number = 1;';
    writeFileSync(path, source);
    const compiler = realpathSync(
      createRequire(join(scratch, 'package.json')).resolve('typescript'),
    );
    const compilerBytes = readFileSync(compiler);
    const state = {
      sourceRoot: scratch,
      files: new Map([[path, { bytes: Buffer.byteLength(source), sha256: digest(source) }]]),
      external: new Map([
        [compiler, { path: compiler, bytes: compilerBytes.length, sha256: digest(compilerBytes) }],
      ]),
      infrastructure: new Map(),
      admitted: new Set(),
      evaluationDirectory: scratch,
      evaluationHelper: new URL('./evaluation.mjs', import.meta.url).href,
      manifestSha256: 'test',
      phase: 'fixed',
      mutationId: 'compiler-control',
    };
    Module.prototype.require = function observedRequire(specifier) {
      if (specifier === 'typescript') loads++;
      return original.call(this, specifier);
    };
    const first = instrument(state, path);
    assert.match(first.code, /value = 1/);
    assert.deepEqual(instrument(state, path), first);
    assert.equal(loads, 1);
    assert.match(
      readFileSync(join(scratch, `${process.pid}.dependencies.jsonl`), 'utf8'),
      /dependency-load-verification/,
    );
    const unownedCompiler = { ...state, external: new Map(), admitted: new Set() };
    assert.throws(() => instrument(unownedCompiler, path), /USAGE_SOURCE_ESCAPE/);
    assert.equal(loads, 1);
    writeFileSync(path, source.replace('1;', '2;'));
    assert.throws(() => instrument(state, path), /USAGE_SOURCE_BYTES_CHANGED/);
  } finally {
    Module.prototype.require = original;
    rmSync(scratch, { recursive: true, force: true });
  }
});

test('CLI controls require the copied isolation hook to run in the worker', () => {
  const files = ['apps/cli/src/commands/chat.test.ts'];
  const receipt = { relativePath: cliHomeHook, pid: 1, threadId: 0, stage: 'module-body-entry' };
  const entry = { ...receipt, relativePath: files[0] };
  assert.doesNotThrow(() => assertCliHomeHook([receipt, entry], files));
  assert.throws(() => assertCliHomeHook([entry, receipt], files), /isolation setup/);
  assert.throws(() => assertCliHomeHook([receipt, { ...entry, pid: 2 }], files), /isolation setup/);
  assert.throws(() => assertCliHomeHook([receipt], files), /isolation setup/);
  assert.throws(() => assertCliHomeHook([], files), /isolation setup/);
  assert.throws(() => assertCliHomeHook([{ ...receipt, threadId: 1 }], files), /isolation setup/);
  assert.doesNotThrow(() =>
    assertCliHomeHook([], ['packages/core/src/engine/agent-session.test.ts']),
  );
});
