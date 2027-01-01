import assert from 'node:assert/strict';
import { resolveGit } from './tool-entry.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const command = packageJson.scripts['ci:workspaces'];
const workspaceTimeoutMinutes = 75;
const hostedPackages =
  "pnpm turbo run lint && pnpm turbo run typecheck && pnpm turbo run test --concurrency=1 --filter='!relavium'";

test('only CLI static checks receive the larger heap, including on the Node floor', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('apps/cli/package.json', root), 'utf8'));
  assert.equal(
    scripts.lint,
    'node --max-old-space-size=4096 node_modules/eslint/bin/eslint.js src',
  );
  assert.equal(
    scripts.typecheck,
    'node --max-old-space-size=4096 node_modules/typescript/bin/tsc -p tsconfig.json --noEmit && tsc -p tsconfig.config.json --noEmit',
  );
  assert.doesNotMatch(scripts.test, /max-old-space-size/);
});

test('actual enforced coverage entry runs the package cases in one file worker and propagates failure', () => {
  const directory = mkdtempSync(join(tmpdir(), 'relavium-coverage-scheduling-'));
  try {
    const entry = join(directory, 'tools', 'coverage-gate', 'run.mjs');
    const dependency = join(directory, 'node_modules', 'vitest');
    mkdirSync(join(directory, 'tools', 'coverage-gate'), { recursive: true });
    mkdirSync(dependency, { recursive: true });
    writeFileSync(join(directory, 'package.json'), '{}');
    writeFileSync(entry, readFileSync(new URL('tools/coverage-gate/run.mjs', root)));
    writeFileSync(
      join(dependency, 'package.json'),
      JSON.stringify({ name: 'vitest', bin: { vitest: 'entry.cjs' } }),
    );
    writeFileSync(
      join(dependency, 'entry.cjs'),
      `console.log(JSON.stringify({args:process.argv.slice(2),enforced:process.env.RELAVIUM_COVERAGE_ENFORCED_ONLY}));process.exit(37);`,
    );
    const result = spawnSync(process.execPath, [entry], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, 37);
    assert.equal(result.stderr, '');
    assert.deepEqual(JSON.parse(result.stdout), {
      // `--dir packages`: the enforced floor covers packages/llm and packages/mcp only, so the coverage job runs
      // the package tests alone and the apps tests do not run in it (the package figures were measured
      // unchanged on 2026-11-18; see docs/standards/testing.md before widening this).
      args: ['run', '--coverage', '--maxWorkers=1', '--dir', 'packages'],
      enforced: '1',
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('CI runs once per commit: push on main and development plus a manual dispatch, never pull_request', () => {
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  const workflow = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
  // `on` stays a string key here: the `yaml` package parses YAML 1.2, where `on` is not a boolean.
  // A `pull_request` trigger next to `push` ran the whole pipeline twice for every commit on a branch with
  // an open PR; a development -> main PR is satisfied by the push run on its head commit instead.
  assert.deepEqual(Object.keys(workflow.on).sort(), ['push', 'workflow_dispatch']);
  assert.deepEqual(workflow.on.push, { branches: ['main', 'development'] });
  assert.equal(
    workflow.concurrency.group,
    'ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.ref_name }}',
  );
  assert.equal(
    workflow.concurrency['cancel-in-progress'],
    "${{ github.ref != 'refs/heads/main' }}",
  );
});

for (const [lintCode, typeCode, testCode, expectedCode, calls] of [
  [0, 0, 0, 0, ['lint', 'typecheck', 'test --concurrency=1']],
  [31, 0, 0, 31, ['lint']],
  [0, 32, 0, 32, ['lint', 'typecheck']],
  [0, 0, 42, 42, ['lint', 'typecheck', 'test --concurrency=1']],
]) {
  test(`actual workspace command preserves order and failure: lint=${lintCode}, types=${typeCode}, test=${testCode}`, () => {
    const directory = mkdtempSync(join(tmpdir(), 'relavium-workspace-scheduling-'));
    try {
      const script = join(directory, 'turbo.cjs');
      const log = join(directory, 'calls.jsonl');
      writeFileSync(
        script,
        `#!/usr/bin/env node
const {appendFileSync}=require('node:fs');
const args=process.argv.slice(2);
if(args.shift()!=='run')process.exit(90);
appendFileSync(process.env.SCHEDULING_CALLS,JSON.stringify(args.join(' '))+'\\n');
if(args[0]==='lint')process.exit(${lintCode});
if(args[0]==='typecheck')process.exit(${typeCode});
if(args[0]==='test')process.exit(${testCode});
process.exit(91);
`,
      );
      if (process.platform === 'win32')
        writeFileSync(join(directory, 'turbo.cmd'), '@node "%~dp0turbo.cjs" %*\r\n');
      else {
        writeFileSync(join(directory, 'turbo'), readFileSync(script));
        chmodSync(join(directory, 'turbo'), 0o700);
      }
      const result = spawnSync(command, {
        shell: true,
        cwd: directory,
        env: {
          ...process.env,
          PATH: `${directory}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`,
          SCHEDULING_CALLS: log,
        },
        encoding: 'utf8',
        timeout: 10_000,
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, expectedCode, result.stderr);
      assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse), calls);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test('required and local CI share all workspace tasks and uncached per-invocation DB evidence', () => {
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  // TypeScript parses the repository's commented Turbo configuration without stripping strings.
  const { parseConfigFileTextToJson } = require('typescript');
  const turbo = parseConfigFileTextToJson(
    'turbo.json',
    readFileSync(new URL('turbo.json', root), 'utf8'),
  );
  assert.equal(turbo.error, undefined);
  for (const name of ['BASELINE', 'LONG_HISTORY', 'CONTEXT', 'BOUND_TEXT'])
    assert.ok(turbo.config.tasks.test.env.includes('RELAVIUM_' + name + '_REPORT'), name);
  assert.equal(command, 'turbo run lint && turbo run typecheck && turbo run test --concurrency=1');
  assert.ok(packageJson.scripts.ci.split(' && ').includes('pnpm ci:workspaces'));
  const workflow = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
  // The workspace job: the required `ci` context only aggregates it (pinned below with the guards).
  const ci = workflow.jobs['ci-work'];
  const workspace = ci.steps.find((step) => step.name === 'Lint, typecheck, test');
  assert.equal(workspace.run, hostedPackages);
  assert.equal(workspace.if, undefined);
  assert.equal(workspace['continue-on-error'], undefined);
  assert.equal(ci['timeout-minutes'], workspaceTimeoutMinutes);
  // It starts with the control jobs, after the native component only; a skipped or failed native build skips it, and the
  // aggregate refuses the skip.
  assert.equal(ci.needs, 'native-fs-hosts');
  assert.equal(ci.if, undefined);
  assert.equal(ci['continue-on-error'], undefined);
  assert.equal(ci.defaults, undefined);
  const variable = 'RELAVIUM_DB_NATIVE_DIAGNOSTICS';
  assert.deepEqual(turbo.config.tasks['@relavium/db#test'].env, [variable]);
  for (const input of [
    '$TURBO_DEFAULT$',
    '$TURBO_ROOT$/tools/fs-policy-controls/fixtures/media-source-loader.mjs',
    '$TURBO_ROOT$/tools/usage-coverage-controls/source-graph.mjs',
    '$TURBO_ROOT$/tools/ci/code-unit.mjs',
    '$TURBO_ROOT$/tools/budget-replay-compat/system-tools.mjs',
  ])
    assert.ok(turbo.config.tasks['@relavium/db#test'].inputs.includes(input), input);
  assert.deepEqual(turbo.config.tasks['@relavium/db#test'].dependsOn, [
    '^build',
    '@relavium/db#build',
  ]);
  assert.equal(turbo.config.globalEnv, undefined);
  assert.equal(turbo.config.globalPassThroughEnv, undefined);
  const initialize = ci.steps.find(
    (step) => step.name === 'Initialize native DB scheduling diagnostics',
  );
  const directory = '${{ runner.temp }}/db-native-${{ github.run_id }}-${{ github.run_attempt }}';
  assert.equal(initialize.env[variable], `${directory}/events.jsonl`);
  assert.ok(initialize.run.includes('>> "$GITHUB_ENV"'));
  assert.ok(ci.steps.indexOf(initialize) < ci.steps.indexOf(workspace));
  const validate = ci.steps.find((step) => step.name === 'Require native DB execution diagnostics');
  assert.equal(validate.run, 'node tools/ci/require-native-db-diagnostics.mjs');
  assert.equal(validate.if, undefined);
  assert.equal(validate['continue-on-error'], undefined);
  assert.ok(ci.steps.indexOf(workspace) < ci.steps.indexOf(validate));
  assert.ok(
    packageJson.scripts['test:acceptance-tools']
      .split(' ')
      .includes('tools/ci/require-native-db-diagnostics.test.mjs'),
  );
  const artifact = ci.steps.find(
    (step) => step.name === 'Preserve native DB scheduling diagnostics',
  );
  assert.equal(artifact.if, '${{ always() }}');
  assert.equal(artifact.with.path, directory);
  assert.equal(artifact.with['retention-days'], 7);
  assert.equal(
    artifact.with['if-no-files-found'],
    "${{ job.status == 'success' && 'error' || 'warn' }}",
  );
  assert.ok(ci.steps.indexOf(validate) < ci.steps.indexOf(artifact));
  const temporary = mkdtempSync(join(tmpdir(), 'relavium-ci-diagnostic-setup-'));
  try {
    const destination = join(temporary, 'diagnostic', 'events.jsonl');
    // Execute the workflow's actual Node body on every platform; its enclosing shell is Ubuntu bash.
    const source = initialize.run
      .split("node --input-type=module <<'NODE'\n")[1]
      ?.split('\nNODE\n')[0];
    assert.equal(typeof source, 'string');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
      env: { ...process.env, [variable]: destination },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const lines = readFileSync(destination, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    const context = JSON.parse(lines[0]);
    assert.equal(context.stage, 'ci-invocation');
    assert.equal(context.workspaceTestConcurrency, 1);
    // Execute the real required validator against the real setup output: setup is never execution.
    const validation = spawnSync(process.execPath, ['tools/ci/require-native-db-diagnostics.mjs'], {
      cwd: fileURLToPath(root),
      env: { ...process.env, [variable]: destination },
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(validation.error, undefined);
    assert.equal(validation.status, 1);
    assert.equal(validation.stdout, '');
    assert.equal(validation.stderr, 'Native DB execution diagnostics are missing or invalid.\n');
    assert.ok(initialize.run.includes(`echo "${variable}=$${variable}" >> "$GITHUB_ENV"`));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  const floor = workflow.jobs['floor-check'];
  assert.equal(floor['timeout-minutes'], 20);
  assert.equal(packageJson.scripts['test:node-floor'], 'node tools/ci/node-floor-tests.mjs');
  assert.equal(workflow.jobs.coverage['timeout-minutes'], 45);
  assert.equal(
    workflow.jobs.coverage.steps.find((step) => step.run === 'pnpm coverage:enforced')?.name,
    'Engine coverage floor (>=90% line+branch — llm, mcp enforced; core measured)',
  );
  assert.deepEqual(floor.env, { TURBO_TOKEN: '', TURBO_TEAM: '' });
  const floorCommand = floor.steps.find(
    (step) => step.name === 'Build, typecheck and test on the exact floor',
  );
  assert.deepEqual(floorCommand.run.trim().split('\n'), [
    'pnpm turbo run build --force',
    'pnpm turbo run typecheck --force --only',
    'pnpm test:node-floor',
  ]);
  assert.equal(floorCommand['continue-on-error'], undefined);
});

test('the nightly Node 22 workflow keeps the complete suite sharded and cache-isolated', () => {
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  const workflow = parse(
    readFileSync(new URL('.github/workflows/node-floor-full.yml', root), 'utf8'),
  );
  assert.deepEqual(Object.keys(workflow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(workflow.on.schedule, [{ cron: '0 3 * * *' }]);
  const full = workflow.jobs['floor-full'];
  assert.equal(full['timeout-minutes'], 30);
  for (const id of ['floor-full', 'undo-timings']) {
    const job = workflow.jobs[id];
    assert.equal(job.needs, 'native-fs-assets');
    const download = job.steps.find((step) => step.uses?.startsWith('actions/download-artifact@'));
    assert.deepEqual(download.with, {
      pattern: 'native-fs-${{ github.run_id }}-*-x86_64-unknown-linux-gnu',
      path: '${{ runner.temp }}/native-fs-assets',
      'merge-multiple': false,
    });
    assert.equal(
      job.steps[job.steps.indexOf(download) + 1].run,
      "node tools/native-fs/artifact.mjs select '${{ runner.temp }}/native-fs-assets' x86_64-unknown-linux-gnu",
    );
  }
  assert.deepEqual(full.strategy.matrix.shard, [1, 2, 3, 4]);
  assert.deepEqual(full.env, { TURBO_TOKEN: '', TURBO_TEAM: '' });
  const fullCommand = full.steps.find((step) =>
    step.name?.startsWith('Full compatibility suite on the exact floor'),
  );
  assert.deepEqual(fullCommand.run.trim().split('\n'), [
    'pnpm turbo run build --force',
    'if [ "${{ matrix.shard }}" = 1 ]; then',
    '  pnpm turbo run typecheck --force --only',
    '  pnpm turbo run test --filter=@relavium/authoring --concurrency=1 --force --only -- --maxWorkers=1',
    'fi',
    "pnpm turbo run test --filter='!@relavium/authoring' --concurrency=1 --force --only -- --maxWorkers=1 --shard=${{ matrix.shard }}/4",
  ]);
  assert.equal(fullCommand['continue-on-error'], undefined);
});

test('the Node floor builds every prerequisite before running only the requested tasks', () => {
  const turbo = createRequire(import.meta.url).resolve('turbo/bin/turbo');
  function plan(...args) {
    const output = execFileSync(
      process.execPath,
      [turbo, 'run', ...args, '--force', '--dry=json'],
      {
        cwd: root,
        env: { ...process.env, TURBO_TOKEN: '', TURBO_TEAM: '', TURBO_TELEMETRY_DISABLED: '1' },
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
        timeout: 30_000,
      },
    );
    return JSON.parse(output).tasks;
  }
  const builds = new Set(plan('build').map((t) => t.taskId));
  const requested = [
    ...plan('typecheck', '--only'),
    ...plan('test', '--filter=@relavium/authoring', '--only'),
    ...plan('test', '--filter=!@relavium/authoring', '--only'),
  ];
  const complete = plan('typecheck', 'test');
  assert.ok(builds.has('relavium#build') && builds.has('@relavium/db#build'));
  assert.ok(requested.length > 0);
  assert.equal(new Set(requested.map((t) => t.taskId)).size, requested.length);
  assert.ok(requested.every((t) => ['typecheck', 'test'].includes(t.task)));
  assert.deepEqual(
    new Set(requested.map((t) => t.taskId)),
    new Set(complete.filter((t) => !builds.has(t.taskId)).map((t) => t.taskId)),
  );
  for (const task of complete) {
    for (const dependency of task.dependencies) {
      assert.ok(builds.has(dependency), `${task.taskId} needs ${dependency} before --only`);
    }
  }
});

test('every sharded workspace has enough files for four nonempty Vitest slices', () => {
  const files = execFileSync(resolveGit(), ['ls-files', '-z', '--', 'packages', 'apps'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  }).split('\0');
  const single = new Set(['@relavium/authoring']);
  const workflow = readFileSync(new URL('.github/workflows/node-floor-full.yml', root), 'utf8');
  for (const path of files.filter((file) =>
    /^(?:apps|packages)\/[^/]+\/package\.json$/u.test(file),
  )) {
    const { name, scripts } = JSON.parse(readFileSync(new URL(path, root), 'utf8'));
    if (!scripts?.test?.includes('vitest')) continue;
    const directory = path.slice(0, -'package.json'.length);
    const count = files.filter(
      (file) => file.startsWith(directory) && /\.test\.tsx?$/u.test(file),
    ).length;
    assert.ok(count > 0, 'Missing tests for ' + name);
    if (single.has(name)) {
      assert.ok(workflow.includes('--filter=' + name + ' '));
      assert.ok(workflow.includes("--filter='!" + name + "'"));
      continue;
    }
    // Vitest 4 distributes remainder files one per shard.
    assert.ok(count >= 4, name + ' needs an unsharded run in node-floor-full.yml');
  }
});

test('the per-commit Node 22 slice keeps the runtime-sensitive areas', () => {
  const script = readFileSync(new URL('tools/ci/node-floor-tests.mjs', root), 'utf8');
  for (const file of [
    'src/render/tui/viewport.test.ts',
    'src/render/tui/terminal-widths.test.ts',
    'src/render/tui/selection.test.ts',
    'src/process/native-process-owner.test.ts',
    'src/engine/tool-host/fs.test.ts',
    'src/chat/persister.test.ts',
    'src/chat/title-channel.test.ts',
    'src/chat/session-resume-coverage.test.ts',
    'src/session-store.test.ts',
    'src/engine/engine.test.ts',
    'src/adapters/openai.test.ts',
    'src/terminal-safe-leaf.test.ts',
  ])
    assert.ok(script.includes(file), `missing Node 22 compatibility file: ${file}`);
});

const nativeGuard = {
  name: 'Require both native test hosts',
  env: { NATIVE_FS_RESULT: '${{ needs.native-fs-hosts.result }}' },
  run: "node -e \"require('node:assert/strict').equal(process.env.NATIVE_FS_RESULT, 'success')\"",
};
function assertNativePrerequisite(job) {
  assert.equal(job.if, "${{ always() && needs.scope.outputs.mode != 'content' }}");
  assert.deepEqual(job.needs, ['scope', 'native-fs-hosts']);
  assert.equal(job.defaults, undefined);
  assert.equal(job['continue-on-error'], undefined);
  const guards = job.steps.filter((step) => step.name === nativeGuard.name);
  assert.deepEqual(guards, [nativeGuard]);
  const index = job.steps.indexOf(guards[0]);
  const setup = job.steps.findIndex((step) => step.uses?.startsWith('actions/setup-node@'));
  const download = job.steps.findIndex((step) =>
    step.uses?.startsWith('actions/download-artifact@'),
  );
  assert.ok(setup >= 0);
  assert.equal(index, setup + 1, 'Native failure must refuse immediately after Node setup');
  assert.equal(download, index + 1, 'Artifact-dependent work must follow native admission');
}

test('required native admission refuses failed, missing and skipped dependency results before asset-dependent work', () => {
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  const workflow = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
  for (const id of ['coverage', 'windows-concurrency']) {
    assertNativePrerequisite(workflow.jobs[id]);
    for (const mutate of [
      (job) => {
        delete job.if;
      },
      (job) => {
        job.if = "${{ needs.native-fs-hosts.result == 'success' }}";
      },
      (job) => {
        delete job.needs;
      },
      (job) => {
        job['continue-on-error'] = true;
      },
      (job) => {
        job.defaults = { run: { shell: 'true {0}' } };
      },
      (job) => {
        job.steps = job.steps.filter((step) => step.name !== nativeGuard.name);
      },
      (job) => {
        job.steps.find((step) => step.name === nativeGuard.name).if = '${{ success() }}';
      },
      (job) => {
        job.steps.find((step) => step.name === nativeGuard.name)['continue-on-error'] = true;
      },
      (job) => {
        job.steps.find((step) => step.name === nativeGuard.name).run = 'node -e "process.exit(0)"';
      },
      (job) => {
        const index = job.steps.findIndex((step) => step.name === nativeGuard.name);
        [job.steps[index], job.steps[index + 1]] = [job.steps[index + 1], job.steps[index]];
      },
    ]) {
      const changed = JSON.parse(JSON.stringify(workflow.jobs[id]));
      mutate(changed);
      assert.throws(() => assertNativePrerequisite(changed));
    }
    const guard = workflow.jobs[id].steps.find((step) => step.name === nativeGuard.name);
    const program = /^node -e "(.+)"$/u.exec(guard.run)?.[1];
    assert.equal(typeof program, 'string');
    for (const result of [
      'success',
      'failure',
      'cancelled',
      'abandoned',
      'skipped',
      'pending',
      '',
      undefined,
    ]) {
      const resultEnv = { ...process.env };
      delete resultEnv.NATIVE_FS_RESULT;
      if (result !== undefined) resultEnv.NATIVE_FS_RESULT = result;
      const execution = spawnSync(process.execPath, ['-e', program], {
        env: resultEnv,
        encoding: 'utf8',
        timeout: 10_000,
      });
      assert.equal(execution.error, undefined);
      assert.equal(execution.signal, null);
      assert.equal(execution.status, result === 'success' ? 0 : 1);
      assert.equal(execution.stdout, '');
    }
  }
});

test('required checks keep their branch-protection names and cannot be skipped', () => {
  // An ordinary job-level `if` or failed dependency skips the job, which GitHub counts as passing.
  // The explicit always() + early native-result assertion keeps these required contexts fail-closed; a default or step shell can turn a step into a no-op. A rename leaves the required
  // context unreported and blocks merges, so the name pin keeps the job and branch protection in step
  // (D64 round-1 and round-3 findings on the PR #96 correction).
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  const workflow = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
  for (const [id, name] of [
    ['coverage', 'engine coverage floor (llm, mcp)'],
    ['windows-concurrency', 'windows · db concurrency + filesystem + headless smoke'],
  ]) {
    const job = workflow.jobs[id];
    assert.equal(job.name, name, id);
    assertNativePrerequisite(job);
    assert.equal(job['continue-on-error'], undefined, id);
    assert.deepEqual(job.needs, ['scope', 'native-fs-hosts'], id);
    assert.equal(job.defaults, undefined, id);
  }
  // The aggregate keeps its required context name (its `if: always()` is pinned with its needs).
  assert.equal(workflow.jobs.ci.name, 'lint · typecheck · test');
  // Its guard steps keep exactly their keys: no `if`, `continue-on-error` or `shell` can soften one.
  assert.equal(workflow.jobs.ci.defaults, undefined);
  const guards = workflow.jobs.ci.steps.filter((step) => step.name?.startsWith('Require '));
  assert.ok(guards.length >= 7);
  for (const guard of guards) {
    const keys = guard.env === undefined ? ['name', 'run'] : ['env', 'name', 'run'];
    assert.deepEqual(Object.keys(guard).sort(), keys, guard.name);
  }
  for (const step of workflow.jobs.coverage.steps) {
    assert.equal(step.if, undefined, step.name ?? step.uses);
    assert.equal(step['continue-on-error'], undefined, step.name ?? step.uses);
    assert.equal(step.shell, undefined, step.name ?? step.uses);
  }
  const steps = workflow.jobs['windows-concurrency'].steps;
  const build = steps.findIndex((step) => step.id === 'windows-build');
  assert.ok(build > 0);
  assert.ok(steps.length > build + 1);
  for (const step of steps.slice(0, build + 1)) {
    assert.equal(step.if, undefined, step.name ?? step.uses);
    assert.equal(step['continue-on-error'], undefined, step.name ?? step.uses);
  }
  for (const step of steps) {
    // Only the headless smoke names a shell, and only bash.
    const smoke = step.name?.startsWith('Headless no-TTY smoke') === true;
    assert.equal(step.shell, smoke ? 'bash' : undefined, step.name ?? step.uses);
  }
  for (const step of steps.slice(build + 1)) {
    assert.equal(
      step.if,
      "${{ !cancelled() && steps.windows-build.outcome == 'success' }}",
      step.name,
    );
    assert.equal(step['continue-on-error'], undefined, step.name);
  }
});

test('Windows cohorts retain twenty-four serial filesystem files and media cases', () => {
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  const workflow = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
  const job = workflow.jobs['windows-concurrency'];
  assert.equal(job['timeout-minutes'], 25);
  const step = job.steps.find(
    (candidate) =>
      candidate.name ===
      'Native CLI filesystem admission, containment, catalog and config (ADR-0105)',
  );
  assert.ok(step);
  assert.equal(step['continue-on-error'], undefined);
  assert.equal(step.if, "${{ !cancelled() && steps.windows-build.outcome == 'success' }}");
  const files = [
    'src/config/paths.test.ts',
    'src/engine/tool-host/fs-policy.test.ts',
    'src/engine/tool-host/fs-policy-native-paths.test.ts',
    'src/engine/tool-host/fs-ancestor-consumers.test.ts',
    'src/engine/tool-host/fs.test.ts',
    'src/engine/tool-host/fs-mvp3.test.ts',
    'src/engine/tool-host/fs-discovery-ignore-work.test.ts',
    'src/engine/tool-host/fs-path-component.test.ts',
    'src/engine/tool-host/fs-unicode-policy.test.ts',
    'src/engine/tool-host/fs-native-write.test.ts',
    'src/engine/tool-host/session-output-store.test.ts',
    'src/commands/fs-invocation.test.ts',
    'src/commands/fs-workspace-admission.test.ts',
    'src/workflows/catalog.test.ts',
    'src/config/resolve.test.ts',
    'src/engine/tool-host/fs-policy-scratch-composition.test.ts',
    'src/engine/tool-host/fs-rooted-glob.test.ts',
    'src/engine/tool-host/fs-write-floor-contract.test.ts',
    'src/engine/tool-host/fs-prepared.test.ts',
    'src/engine/tool-host/fs-creation-mask.test.ts',
    'src/engine/tool-host/fs-stage-inventory.test.ts',
    'src/engine/tool-host/fs-stage-namespace.test.ts',
    'src/engine/tool-host/prepared-replay.e2e.test.ts',
    'src/engine/host.test.ts',
  ];
  assert.equal(files.length, 24);
  for (const file of files) assert.ok(existsSync(new URL(`apps/cli/${file}`, root)), file);
  assert.deepEqual(step.run.trim().split(/\s+/), [
    'pnpm',
    '--filter',
    'relavium',
    'exec',
    'vitest',
    'run',
    '--no-file-parallelism',
    '--maxWorkers=1',
    ...files,
  ]);
  const cohorts = [
    {
      name: 'Shared chat HTTP policy on Windows',
      serial: true,
      workspace: '@relavium/shared',
      directory: 'packages/shared',
      files: ['src/chat-http.test.ts'],
    },
    {
      name: 'MCP transport admission and cancellation on Windows',
      serial: true,
      workspace: '@relavium/mcp',
      directory: 'packages/mcp',
      files: [
        'src/sdk-http-lifetime.test.ts',
        'src/sdk-sse-lifetime.test.ts',
        'src/network-adapters.test.ts',
      ],
    },
    {
      name: 'Portable Web and MCP checks on Windows',
      serial: true,
      workspace: 'relavium',
      directory: 'apps/cli',
      files: [
        'src/engine/mcp-fetch.test.ts',
        'src/mcp/network-disclosure.test.ts',
        'src/web/installed-profiles.test.ts',
        'src/web/public-search.test.ts',
        'src/web/search.test.ts',
        'src/web/page-evidence.test.ts',
        'src/web/live-sources.test.ts',
      ],
    },
    {
      name: 'Shared media byte verification and publication (ADR-0106)',
      serial: false,
      workspace: '@relavium/shared',
      directory: 'packages/shared',
      files: [
        'src/media-admission.test.ts',
        'src/media-deinline.test.ts',
        'src/media-deinline-lifecycle.test.ts',
        'src/media-iterator.test.ts',
        'src/media-publication.test.ts',
        'src/media-verifier.test.ts',
        'src/media-verifier-invalid.test.ts',
        'src/media-verifier-variants.test.ts',
        'src/media-verifier-identity.test.ts',
        'src/media-generated-result.test.ts',
        'src/media-verifier-vorbis.test.ts',
        'src/media-verifier-box-size.test.ts',
        'src/media-verifier-opus.test.ts',
        'src/media-verifier-flac.test.ts',
      ],
    },
    {
      name: 'Native CLI media publication and offline temporary maintenance (ADR-0106)',
      serial: true,
      workspace: 'relavium',
      directory: 'apps/cli',
      files: [
        'src/engine/media-paid-publication.test.ts',
        'src/engine/media-provider-admission.test.ts',
        'src/engine/media-publication.e2e.test.ts',
        'src/engine/media-retention-ack.test.ts',
        'src/engine/media-gc.test.ts',
        'src/engine/media-gc-delete-races.test.ts',
        'src/run-media-prune.test.ts',
        'src/engine/media-generated-publication.test.ts',
      ],
    },
  ];
  for (const cohort of cohorts) {
    const selected = job.steps.find((candidate) => candidate.name === cohort.name);
    assert.ok(selected);
    assert.equal(selected.if, "${{ !cancelled() && steps.windows-build.outcome == 'success' }}");
    assert.equal(selected['continue-on-error'], undefined);
    for (const file of cohort.files)
      assert.ok(existsSync(new URL(`${cohort.directory}/${file}`, root)), file);
    assert.deepEqual(selected.run.trim().split(/\s+/), [
      'pnpm',
      '--filter',
      cohort.workspace,
      'exec',
      'vitest',
      'run',
      ...(cohort.serial ? ['--no-file-parallelism', '--maxWorkers=1'] : []),
      ...cohort.files,
    ]);
  }
  const db = job.steps.find(
    (candidate) =>
      candidate.name ===
      'DB concurrency suite (BEGIN IMMEDIATE + SQLITE_BUSY retry + WAL behave identically on Windows)',
  );
  assert.ok(db);
  assert.equal(db.if, "${{ !cancelled() && steps.windows-build.outcome == 'success' }}");
  assert.equal(db['continue-on-error'], undefined);
  assert.equal(db.run, 'pnpm --filter @relavium/db test');
});

/** The required `ci` context joins the workspace job (`ci-work`) and refuses every result but success; it does no work itself. */
function checkWorkspaceJoin(workflow) {
  const ci = workflow.jobs.ci;
  assert.ok(ci.needs.includes('ci-work'));
  assert.equal(
    ci.if,
    "${{ always() && (needs.scope.result != 'success' || needs.scope.outputs.mode != 'content') }}",
  );
  assert.equal(ci.name, 'lint · typecheck · test');
  // The required result is the job's own: a job that tolerates failure would report success whatever its guards say.
  assert.equal(ci['continue-on-error'], undefined);
  // It runs repository code and needs no remote-cache credentials (the packed-CLI aggregate clears them the same way).
  assert.deepEqual(ci.env, { TURBO_TOKEN: '', TURBO_TEAM: '' });
  const guard = ci.steps.find((step) => step.name === 'Require complete workspace checks');
  assert.ok(guard);
  assert.deepEqual(Object.keys(guard).sort(), ['env', 'name', 'run']);
  assert.deepEqual(guard.env, { WORKSPACE_CHECKS_RESULT: '${{ needs.ci-work.result }}' });
  assert.equal(
    guard.run,
    "node -e \"require('node:assert/strict').equal(process.env.WORKSPACE_CHECKS_RESULT, 'success')\"",
  );
  assert.ok(
    !ci.steps.some(
      (step) =>
        step.run === 'pnpm ci:workspaces' ||
        step.run === hostedPackages ||
        step.run?.startsWith('pnpm install'),
    ),
    'the aggregate does no work of its own',
  );
  const work = workflow.jobs['ci-work'];
  assert.equal(work.needs, 'native-fs-hosts');
  assert.equal(work.if, undefined);
  assert.equal(work['continue-on-error'], undefined);
  assert.ok(work.steps.some((step) => step.run === hostedPackages));
}

const readCiWorkflow = () => {
  const require = createRequire(new URL('apps/cli/package.json', root));
  const { parse } = require('yaml');
  return parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
};

function checkCliShards({ jobs }) {
  const suite = jobs['cli-tests'];
  assert.equal(suite.needs, 'native-fs-hosts');
  assert.equal(suite['runs-on'], 'ubuntu-latest');
  assert.equal(suite.if, undefined);
  assert.equal(suite['continue-on-error'], undefined);
  assert.equal(suite.defaults, undefined);
  assert.deepEqual(suite.strategy, { 'fail-fast': false, matrix: { shard: [1, 2, 3] } });
  for (const step of suite.steps) {
    for (const key of ['if', 'continue-on-error', 'shell', 'working-directory']) {
      assert.equal(step[key], undefined, key);
    }
  }
  assert.ok(suite.steps.some((step) => step.with?.['node-version-file'] === '.nvmrc'));
  assert.deepEqual(packageJson.pnpm.onlyBuiltDependencies, ['better-sqlite3', 'esbuild']);
  assert.deepEqual(suite.steps.slice(-3), [
    { name: 'Install (frozen lockfile)', run: 'pnpm install --frozen-lockfile --ignore-scripts' },
    {
      name: 'Build the two approved native dependencies',
      run: 'pnpm -r rebuild better-sqlite3 esbuild',
    },
    {
      name: 'Run CLI tests',
      run: 'pnpm turbo run test --concurrency=1 --filter=relavium -- --shard=${{ matrix.shard }}/3',
    },
  ]);
  assert.ok(jobs.ci.needs.includes('cli-tests'));
  assert.deepEqual(
    jobs.ci.steps.find((step) => step.name === 'Require every CLI test shard'),
    {
      name: 'Require every CLI test shard',
      env: { CLI_TESTS_RESULT: '${{ needs.cli-tests.result }}' },
      run: "node -e \"require('node:assert/strict').equal(process.env.CLI_TESTS_RESULT, 'success')\"",
    },
  );
}

test('the CLI matrix runs the entire uncached test task beside the other packages', () => {
  const workflow = readCiWorkflow();
  checkCliShards(workflow);
  const cli = JSON.parse(readFileSync(new URL('apps/cli/package.json', root), 'utf8'));
  assert.equal(cli.name, 'relavium');
  assert.equal(cli.scripts.test, 'vitest run');
  const config = JSON.parse(readFileSync(new URL('apps/cli/turbo.json', root), 'utf8'));
  assert.equal(config.tasks.test.cache, false);
  assert.deepEqual(config.tasks.test.dependsOn, ['^build', 'build']);
  for (const weaken of [
    (job) => job.strategy.matrix.shard.pop(),
    (job) => (job.steps.at(-1).if = 'false'),
    (job) => (job.steps.at(-1).run += ' --passWithNoTests'),
    (job) => (job['continue-on-error'] = true),
  ]) {
    const changed = readCiWorkflow();
    weaken(changed.jobs['cli-tests']);
    assert.throws(() => checkCliShards(changed), assert.AssertionError);
  }
});

test('the required join can run its W8 guard from the three checked-out files alone', (t) => {
  const [checkout, setup] = readCiWorkflow().jobs.ci.steps;
  assert.ok(checkout.uses.startsWith('actions/checkout@'));
  assert.equal(checkout.with['persist-credentials'], false);
  assert.equal(checkout.with['sparse-checkout-cone-mode'], false);
  assert.deepEqual(checkout.env, { GIT_HTTP_LOW_SPEED_LIMIT: '1', GIT_HTTP_LOW_SPEED_TIME: '45' });
  const paths = checkout.with['sparse-checkout'].trimEnd().split('\n');
  assert.deepEqual(paths, [
    '/.nvmrc',
    '/tools/ci/require-w8-acceptance.mjs',
    '/tools/ci/tool-entry.mjs',
  ]);
  assert.equal(setup.with['node-version-file'], '.nvmrc');
  const dir = mkdtempSync(join(tmpdir(), 'relavium-join-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'tools/ci'), { recursive: true });
  for (const path of paths) {
    writeFileSync(join(dir, path), readFileSync(new URL(path.slice(1), root)));
  }
  const run = (result) =>
    spawnSync(process.execPath, ['tools/ci/require-w8-acceptance.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        RELAVIUM_W8_JOB_RESULTS: JSON.stringify({
          'wire-mutations': { result: 'success' },
          'usage-mutations': { result },
        }),
      },
    });
  assert.equal(run('success').status, 0);
  const failure = run('skipped');
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /W8_ACCEPTANCE_JOB_NOT_SUCCESSFUL: usage-mutations/u);
});

test('the required ci context joins the workspace job and refuses every result but success', () => {
  checkWorkspaceJoin(readCiWorkflow());
});

for (const [name, mutate] of [
  [
    'the workspace job dropped from needs',
    (w) => (w.jobs.ci.needs = w.jobs.ci.needs.filter((id) => id !== 'ci-work')),
  ],
  [
    'the workspace guard removed',
    (w) =>
      (w.jobs.ci.steps = w.jobs.ci.steps.filter(
        (s) => s.name !== 'Require complete workspace checks',
      )),
  ],
  [
    'the workspace guard conditional',
    (w) =>
      (w.jobs.ci.steps.find((s) => s.name === 'Require complete workspace checks').if =
        '${{ false }}'),
  ],
  [
    'the workspace guard ignoring failure',
    (w) =>
      (w.jobs.ci.steps.find((s) => s.name === 'Require complete workspace checks')[
        'continue-on-error'
      ] = true),
  ],
  [
    'the workspace guard neutered',
    (w) =>
      (w.jobs.ci.steps.find((s) => s.name === 'Require complete workspace checks').run = 'true'),
  ],
  [
    'the workspace guard reading another job',
    (w) =>
      (w.jobs.ci.steps.find(
        (s) => s.name === 'Require complete workspace checks',
      ).env.WORKSPACE_CHECKS_RESULT = '${{ needs.packed-cli.result }}'),
  ],
  [
    'the workspace guard under another shell',
    (w) =>
      (w.jobs.ci.steps.find((s) => s.name === 'Require complete workspace checks').shell =
        'true {0}'),
  ],
  ['the aggregate no longer always running', (w) => delete w.jobs.ci.if],
  ['the aggregate inheriting the remote-cache credentials', (w) => delete w.jobs.ci.env],
  ['the aggregate tolerating failure', (w) => (w.jobs.ci['continue-on-error'] = true)],
  ['the workspace job conditional', (w) => (w.jobs['ci-work'].if = '${{ false }}')],
  ['the workspace job advisory', (w) => (w.jobs['ci-work']['continue-on-error'] = true)],
  ['the workspace job without its native prerequisite', (w) => delete w.jobs['ci-work'].needs],
  [
    'the workspace job doing no checks',
    (w) =>
      (w.jobs['ci-work'].steps = w.jobs['ci-work'].steps.filter((s) => s.run !== hostedPackages)),
  ],
  [
    'the aggregate doing the work again',
    (w) => w.jobs.ci.steps.push({ run: 'pnpm ci:workspaces' }),
  ],
]) {
  test(`the workspace join refuses ${name}`, () => {
    const workflow = readCiWorkflow();
    mutate(workflow);
    assert.throws(() => checkWorkspaceJoin(workflow), assert.AssertionError);
  });
}

/** The commands the workspace job must run, each exactly once: the checks the required context stands for. */
const WORKSPACE_COMMANDS = [
  'pnpm install --frozen-lockfile',
  hostedPackages,
  'pnpm typecheck:tools',
  'pnpm turbo run build',
  'pnpm check:catalog-contract',
  'pnpm test:reviewer-eval',
  'pnpm lint:bundle-closure',
  'pnpm smoke:cli-bootstrap',
  'pnpm db:sync-check',
  'pnpm turbo run format:check',
  'pnpm lint:fence-check',
  'pnpm lint:engine-deps',
  'pnpm lint:tools',
  'pnpm lint:test-isolation',
  'pnpm smoke:cli',
  'pnpm smoke:media-packaging',
  'pnpm smoke:overflow-capture',
  'pnpm smoke:budget-replay',
];

/** Every check of the workspace job is a real, unconditional step: none can be skipped, tolerated, or turned into an echo. */
function checkWorkspaceSteps(workflow) {
  const work = workflow.jobs['ci-work'];
  const checkout = work.steps[0];
  assert.ok(checkout.uses.startsWith('actions/checkout@'));
  // The replay check verifies frozen blobs against a predecessor commit, so the whole history is needed.
  assert.deepEqual(checkout.with, { 'persist-credentials': false, 'fetch-depth': 0 });
  assert.equal(work['timeout-minutes'], workspaceTimeoutMinutes);
  for (const command of WORKSPACE_COMMANDS) {
    const steps = work.steps.filter((step) => step.run === command);
    assert.equal(steps.length, 1, `${command} must be exactly one step of the workspace job`);
  }
  const indexOf = (command) => work.steps.findIndex((step) => step.run === command);
  assert.ok(indexOf('pnpm turbo run build') < indexOf('pnpm test:reviewer-eval'));
  // The root ci script's own steps (less the controls, the acceptance tools and CI's package checks) are all among them.
  const chain = packageJson.scripts.ci.split(' && ');
  const owned = new Set(['smoke:cli-package', 'check:map-controls', 'test:acceptance-tools']);
  for (const step of chain) {
    const script = step.replace(/^pnpm /u, '');
    if (step === 'turbo run build format:check') continue;
    if (owned.has(script) || /^check:.*-mutations$/u.test(script)) continue;
    assert.ok(
      WORKSPACE_COMMANDS.includes(step === 'pnpm ci:workspaces' ? hostedPackages : step),
      `the ci script's ${step} must run in the workspace job`,
    );
  }
  for (const step of work.steps) {
    const name = step.name ?? step.uses;
    assert.equal(step['continue-on-error'], undefined, name);
    assert.equal(step['working-directory'], undefined, name);
    // Only the diagnostics upload is conditional (it must run after a failure); only the replay fetch picks a shell.
    const upload = step.name === 'Preserve native DB scheduling diagnostics';
    assert.equal(step.if, upload ? '${{ always() }}' : undefined, name);
    const bash = step.name === 'Ensure immutable replay predecessor is available';
    assert.equal(step.shell, bash ? 'bash' : undefined, name);
  }
}

test('the local gate runs the hosted publisher check before local packaging', () => {
  const step = 'pnpm check:catalog-contract';
  assert.equal(
    packageJson.scripts['check:catalog-contract'],
    'node tools/model-catalog/check-export.mjs',
  );
  const chain = packageJson.scripts.ci.split(' && ');
  assert.equal(chain.filter((s) => s === step).length, 1);
  const build = chain.indexOf('turbo run build format:check');
  assert.ok(build >= 0 && build < chain.indexOf(step));
  assert.ok(chain.indexOf(step) < chain.indexOf('pnpm smoke:cli-package'));
  const hosted = readCiWorkflow().jobs['ci-work'].steps.map((s) => s.run);
  const hostedBuild = hosted.indexOf('pnpm turbo run build');
  assert.ok(hostedBuild >= 0 && hostedBuild < hosted.indexOf(step));
});

test('every check of the workspace job is a real, unconditional step', () => {
  checkWorkspaceSteps(readCiWorkflow());
});

for (const [name, mutate] of [
  [
    'the exhausted 55-minute workspace deadline',
    (w) => (w.jobs['ci-work']['timeout-minutes'] = 55),
  ],
  [
    'a check turned into an echo',
    (w) =>
      (w.jobs['ci-work'].steps.find((s) => s.run === 'pnpm smoke:cli').run = 'echo pnpm smoke:cli'),
  ],
  [
    'a check removed',
    (w) =>
      (w.jobs['ci-work'].steps = w.jobs['ci-work'].steps.filter(
        (s) => s.run !== 'pnpm lint:tools',
      )),
  ],
  ['a check run twice', (w) => w.jobs['ci-work'].steps.push({ run: 'pnpm db:sync-check' })],
  [
    'a check tolerating failure',
    (w) =>
      (w.jobs['ci-work'].steps.find((s) => s.run === 'pnpm turbo run format:check')[
        'continue-on-error'
      ] = true),
  ],
  [
    'a check made conditional',
    (w) =>
      (w.jobs['ci-work'].steps.find((s) => s.run === 'pnpm smoke:overflow-capture').if =
        '${{ false }}'),
  ],
  [
    'a check run from another directory',
    (w) =>
      (w.jobs['ci-work'].steps.find((s) => s.run === 'pnpm lint:fence-check')['working-directory'] =
        'scratch'),
  ],
  [
    'a check under another shell',
    (w) => (w.jobs['ci-work'].steps.find((s) => s.run === 'pnpm smoke:cli').shell = 'true {0}'),
  ],
  ['the history checkout shortened', (w) => delete w.jobs['ci-work'].steps[0].with['fetch-depth']],
  [
    'the checkout keeping its credentials',
    (w) => delete w.jobs['ci-work'].steps[0].with['persist-credentials'],
  ],
  [
    'the diagnostics upload no longer unconditional',
    (w) =>
      delete w.jobs['ci-work'].steps.find(
        (s) => s.name === 'Preserve native DB scheduling diagnostics',
      ).if,
  ],
]) {
  test(`the workspace steps refuse ${name}`, () => {
    const workflow = readCiWorkflow();
    mutate(workflow);
    assert.throws(() => checkWorkspaceSteps(workflow), assert.AssertionError);
  });
}

test('only Linux workspace Turbo steps receive remote cache credentials', () => {
  const { parse } = createRequire(new URL('apps/cli/package.json', root))('yaml');
  const source = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
  const { jobs } = parse(source);
  for (const key of ['TURBO_TOKEN', 'TURBO_TEAM']) {
    const secret = 'secrets.' + key;
    const runs = jobs['ci-work'].steps
      .filter((step) => step.env?.[key]?.includes(secret))
      .map((step) => step.run);
    assert.equal(source.split(secret).length - 1, runs.length);
    assert.deepEqual(runs, [hostedPackages, 'pnpm turbo run build', 'pnpm turbo run format:check']);
    assert.equal(jobs['ci-work']['runs-on'], 'ubuntu-latest');
  }
});

// Find platform gates in calls and local predicate aliases. Explicit opt-in
// evidence runs live in their own workflows. Tests also run on Linux when a
// gate accepts either Linux or macOS.
function platformSelectors(source) {
  const platforms = new Set();
  if (!source.includes('process.platform')) return platforms;
  const ts = createRequire(new URL('apps/cli/package.json', root))('typescript');
  const doc = ts.createSourceFile('case.tsx', source, ts.ScriptTarget.Latest, true);
  const variables = new Map();
  function predicate(node, skip, seen = new Set()) {
    if (!node || seen.has(node) || node.getText(doc).includes('process.env')) return;
    seen.add(node);
    if (ts.isParenthesizedExpression(node)) return predicate(node.expression, skip, seen);
    if (ts.isIdentifier(node)) return predicate(variables.get(node.text), skip, seen);
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken)
      return predicate(node.operand, !skip, seen);
    if (!ts.isBinaryExpression(node)) return;
    const op = node.operatorToken.getText(doc);
    if (op === (skip ? '||' : '&&')) {
      predicate(node.left, skip, seen);
      predicate(node.right, skip, seen);
    }
    if (op !== (skip ? '!==' : '===')) return;
    for (const [subject, value] of [
      [node.left, node.right],
      [node.right, node.left],
    ]) {
      if (
        subject.getText(doc) === 'process.platform' &&
        ts.isStringLiteral(value) &&
        ['darwin', 'win32'].includes(value.text)
      )
        platforms.add(value.text);
    }
  }
  function visit(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name))
      variables.set(node.name.text, node.initializer);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      const arg = node.arguments[0];
      if (name === 'runIf' || name === 'skipIf') {
        const clause = arg?.getText(doc) ?? '';
        if (!/process\.env|timingMode|fixture === undefined/u.test(clause))
          predicate(arg, name === 'skipIf');
      }
      if (name === 'each' && arg && ts.isConditionalExpression(arg)) {
        for (const [branch, skip] of [
          [arg.whenFalse, false],
          [arg.whenTrue, true],
        ]) {
          if (ts.isArrayLiteralExpression(branch) && !branch.elements.length)
            predicate(arg.condition, skip);
        }
      }
    }
    if (ts.isConditionalExpression(node)) {
      if (node.whenFalse.getText(doc) === 'it.skip') predicate(node.condition, false);
      if (node.whenTrue.getText(doc) === 'it.skip') predicate(node.condition, true);
    }
    ts.forEachChild(node, visit);
  }
  visit(doc);
  return platforms;
}

test('platform scheduling follows compound predicates, aliases and conditional tables', () => {
  for (const source of [
    "it.skipIf(process.platform !== 'win32' || !available)('sample', run)",
    "const windows=process.platform==='win32'; it.runIf(windows && ready)('sample',run)",
    "const host=process.platform==='win32'?it:it.skip",
    "it.each(process.platform==='win32' ? [[1]] : [])('sample',run)",
  ])
    assert.deepEqual([...platformSelectors(source)], ['win32']);
});

test('platform, web and Undo cohorts are scheduled against existing sources', () => {
  const { parse } = createRequire(new URL('apps/cli/package.json', root))('yaml');
  const { jobs } = parse(readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8'));
  const floor = parse(readFileSync(new URL('.github/workflows/node-floor-full.yml', root), 'utf8'));
  const timing = floor.jobs['undo-timings'].steps.find(
    (step) => step.env?.RELAVIUM_UNDO_TIMINGS === '1',
  );
  assert.ok(floor.on.schedule.length && Object.hasOwn(floor.on, 'workflow_dispatch'));
  const runs = (job) => jobs[job].steps.map((step) => step.run).join('\n');
  assert.match(runs('coverage'), /pnpm coverage:web/u);
  const timingJob = floor.jobs['undo-timings'];
  assert.deepEqual(timingJob.env, { TURBO_TEAM: '', TURBO_TOKEN: '' });
  assert.ok(timingJob.steps.some(({ run }) => run === 'pnpm turbo run build --force'));
  const web = packageJson.scripts['coverage:web'].split(/\s+/u);
  for (const required of [
    'src/web/',
    'src/mcp/',
    'src/commands/mcp-registration.test.ts',
    'src/popups/mcp-registration-editor.test.ts',
    'src/popups/mcp-tool-browser.test.ts',
    '--coverage.thresholds.lines=88',
    '--coverage.thresholds.branches=82',
  ]) {
    assert.ok(web.includes(required), required);
    if (required.startsWith('src/'))
      assert.ok(existsSync(new URL('apps/cli/' + required, root)), required);
  }
  const inventory = execFileSync(resolveGit(), ['ls-files', '-z', '--', 'apps/cli/src'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
    .split('\0')
    .filter((path) => /\.test\.tsx?$/u.test(path));
  assert.ok(inventory.length > 0);
  const cohorts = {
    win32: new Set(runs('windows-concurrency').split(/\s+/u)),
    darwin: new Set(runs('macos-native-metadata').split(/\s+/u)),
  };
  for (const path of inventory) {
    const source = readFileSync(new URL(path, root), 'utf8');
    for (const platform of platformSelectors(source)) {
      assert.ok(cohorts[platform].has(path.slice('apps/cli/'.length)), platform + ' needs ' + path);
    }
  }
  const undo = ['src/engine/tool-host/fs-structural.test.ts', 'src/undo/journal.test.ts'];
  for (const [command, paths] of [
    [
      runs('windows-concurrency'),
      ['src/home/import-port-guards.test.ts', 'src/engine/tool-host/fs-report-parent.test.ts'],
    ],
    [runs('macos-native-metadata'), undo],
    [timing.run, undo],
  ]) {
    for (const path of paths) {
      assert.ok(command.split(/\s+/u).includes(path), path);
      assert.ok(existsSync(new URL('apps/cli/' + path, root)), path);
    }
  }
});

test('the real package coverage gate rejects passing tests below each enforced floor and empty selections', () => {
  // Resolve the installed provider through the repo root. Vitest 4 excludes sources
  // beneath node_modules from coverage even when the fixture is its own root.
  const scratch = fileURLToPath(new URL('.turbo/', root));
  mkdirSync(scratch, { recursive: true });
  const probe = mkdtempSync(join(scratch, 'relavium-coverage-floor-'));
  // A developer's checkout may itself live beneath a directory called worktrees.
  const directory = join(probe, 'worktrees', 'active');
  try {
    mkdirSync(directory, { recursive: true });
    const run = (...flags) =>
      spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL('node_modules/vitest/vitest.mjs', root)),
          'run',
          '--config',
          'probe.config.mjs',
          '--maxWorkers=1',
          ...flags,
        ],
        {
          cwd: directory,
          encoding: 'utf8',
          env: { ...process.env, RELAVIUM_COVERAGE_ENFORCED_ONLY: '1', NO_COLOR: '1' },
          timeout: 60000,
        },
      );
    const configUrl = new URL('vitest.config.ts', root);
    writeFileSync(
      join(directory, 'probe.config.mjs'),
      `
      import config from ${JSON.stringify(configUrl.href)};
      const {coverage,passWithNoTests} = config.test;
      export default {test:{globals:true,passWithNoTests,coverage:{...coverage,reporter:['text']}}};
    `,
    );
    const empty = run('removed-file.test.ts');
    assert.match(empty.stdout + empty.stderr, /No test files found/u);
    assert.equal(empty.status, 1);
    const cases = [];
    for (const name of ['llm', 'mcp']) {
      const source = 'packages/' + name + '/src';
      mkdirSync(join(directory, source), { recursive: true });
      writeFileSync(
        join(directory, source, 'sample.ts'),
        'export function optional(flag:boolean) {\n if (flag) {\n return 42;\n }\n return 0;\n}\n',
      );
      cases.push(
        `import {optional as ${name}} from './${source}/sample.ts'; test('${name}',()=>expect(${name}(false)).toBe(0));`,
      );
    }
    writeFileSync(join(directory, 'passing.test.ts'), cases.join('\n'));
    const below = run('--coverage');
    const output = below.stdout + below.stderr;
    assert.match(output, /2 passed/u);
    assert.equal(below.status, 1, output);
    for (const name of ['llm', 'mcp'])
      for (const metric of ['lines', 'branches']) {
        assert.ok(
          output
            .split('\n')
            .some(
              (line) =>
                line.includes(metric) &&
                line.includes('90%') &&
                line.includes('packages/' + name + '/'),
            ),
          output,
        );
      }
  } finally {
    rmSync(probe, { force: true, recursive: true });
  }
});

test('each literal Vitest path in the CI cohorts and Web gate exists in its workspace', () => {
  const { parse } = createRequire(new URL('apps/cli/package.json', root))('yaml');
  const check = (workspace, command) => {
    const prefix =
      workspace === 'relavium' ? 'apps/cli/' : workspace.replace('@relavium/', 'packages/') + '/';
    for (const [path] of command.matchAll(/\bsrc\/[a-zA-Z0-9_./-]+\.test\.tsx?\b/gu)) {
      assert.ok(existsSync(new URL(prefix + path, root)), prefix + path);
    }
  };
  check('relavium', packageJson.scripts['coverage:web']);
  for (const filename of ['ci', 'node-floor-full', 'confinement-evidence']) {
    const { jobs } = parse(
      readFileSync(new URL('.github/workflows/' + filename + '.yml', root), 'utf8'),
    );
    for (const job of Object.values(jobs))
      for (const step of job.steps ?? []) {
        const workspace = /--filter (\S+) exec vitest run/u.exec(step.run)?.[1];
        if (workspace) check(workspace, step.run);
      }
  }
});

test('the offline Windows installer builds only the locked SQLite driver after a script-free install', () => {
  const { parse } = createRequire(new URL('apps/cli/package.json', root))('yaml');
  const path = new URL('.github/workflows/website-hetzner.yml', root);
  const { steps } = parse(readFileSync(path, 'utf8')).jobs['windows-installer'];
  const commands = steps.flatMap((step) => step.run?.trim().split(/\r?\n/u) ?? []);
  assert.deepEqual(
    commands.filter((line) => line.startsWith('pnpm ')),
    [
      'pnpm --filter relavium... install --frozen-lockfile --ignore-scripts',
      'pnpm --filter relavium rebuild better-sqlite3',
      'pnpm --filter relavium... run build',
    ],
  );
  assert.equal(commands.at(-1), './tools/website/test-windows-installer.ps1');
});

test('the lightweight path requires a checked push and preserves release and code checks', () => {
  const { jobs } = readCiWorkflow();
  const { scope } = jobs;
  assert.equal(scope.if, undefined);
  assert.equal(scope['continue-on-error'], undefined);
  assert.deepEqual(scope.outputs, { mode: '${{ steps.diff.outputs.mode }}' });
  assert.equal(scope.steps[0].with['fetch-depth'], 0);
  assert.equal(scope.steps[0].with['persist-credentials'], false);
  const classifier = scope.steps.find((step) => step.id === 'diff');
  assert.equal(classifier.run, 'node tools/ci/change-scope.mjs');
  assert.deepEqual(classifier.env, {
    BEFORE: '${{ github.event.before }}',
    FORCED: '${{ toJSON(github.event.forced) }}',
  });
  const validate = scope.steps.at(-1);
  assert.equal(validate.if, undefined);
  assert.match(validate.run, /^set -euo pipefail/mu);
  assert.equal(validate['continue-on-error'], undefined);
  for (const check of [
    'markdown-links.test.mjs',
    'build-docs.py --check',
    'test-installer.py',
    'test-packaging.py',
    'test-receiver.py',
    'build-installers.py --check',
    'bash -n site/install.sh',
    'pnpm --filter @relavium/core... install --frozen-lockfile --ignore-scripts',
    'pnpm --filter @relavium/core... run build',
    'node tools/website/smoke.mjs',
    'test-native-preview.py',
  ])
    assert.ok(validate.run.includes(check), check);
  for (const id of ['native-fs-hosts', 'native-fs-assets', 'peer-dep-gate']) {
    assert.equal(jobs[id].needs, 'scope');
    assert.equal(jobs[id].if, "needs.scope.outputs.mode == 'full'");
  }
  for (const id of ['coverage', 'windows-concurrency', 'macos-native-metadata']) {
    const producer = id === 'macos-native-metadata' ? 'native-fs-assets' : 'native-fs-hosts';
    assert.deepEqual(jobs[id].needs, ['scope', producer]);
    assert.equal(jobs[id].if, "${{ always() && needs.scope.outputs.mode != 'content' }}");
  }
  assert.ok(jobs.ci.needs.includes('scope'));
  assert.equal(
    jobs.ci.if,
    "${{ always() && (needs.scope.result != 'success' || needs.scope.outputs.mode != 'content') }}",
  );
});

test('a missing Mac component fails immediately without allocating another Mac', () => {
  const job = readCiWorkflow().jobs['macos-native-metadata'];
  assert.equal(
    job['runs-on'],
    "${{ needs.native-fs-assets.result == 'success' && 'macos-26' || 'ubuntu-24.04' }}",
  );
  assert.deepEqual(job.steps[0], {
    name: 'Require the remaining native profiles',
    env: { NATIVE_FS_RESULT: '${{ needs.native-fs-assets.result }}' },
    shell: 'bash',
    run: 'test "$NATIVE_FS_RESULT" = success',
  });
  assert.equal(job['continue-on-error'], undefined);
  assert.equal(job.defaults, undefined);
  assert.ok(job.steps[1].uses.startsWith('actions/checkout@'));
});

test('all CI checkouts bound stalled Git transfers without changing later commands', () => {
  for (const [name, job] of Object.entries(readCiWorkflow().jobs)) {
    if (job.uses) continue;
    const checkouts = job.steps.filter((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkouts.length, 1, name);
    assert.deepEqual(
      checkouts[0].env,
      {
        GIT_HTTP_LOW_SPEED_LIMIT: '1',
        GIT_HTTP_LOW_SPEED_TIME: '45',
        ...(name === 'windows-concurrency'
          ? {
              GIT_CONFIG_COUNT: '1',
              GIT_CONFIG_KEY_0: 'core.autocrlf',
              GIT_CONFIG_VALUE_0: 'false',
            }
          : {}),
      },
      name,
    );
    assert.equal(checkouts[0].with['persist-credentials'], false, name);
  }
});

test('only the workspace job publishes the Linux Turbo cache for this revision', () => {
  const entries = Object.entries(readCiWorkflow().jobs).flatMap(([name, job]) =>
    (job.steps ?? [])
      .filter((step) => step.with?.path === '.turbo')
      .map((step) => ({ name, step })),
  );
  const pin = '0057852bfaa89a56745cba8c7296529d2fc39830';
  assert.deepEqual(
    entries.map(({ name }) => name),
    ['ci-work', 'coverage', 'windows-concurrency'],
  );
  for (const { name, step } of entries) {
    assert.equal(
      step.uses,
      (name === 'coverage' ? 'actions/cache/restore@' : 'actions/cache@') + pin,
    );
    assert.equal(step.with.key, 'turbo-${{ runner.os }}-${{ github.sha }}');
    assert.equal(step.with['restore-keys'].trim(), 'turbo-${{ runner.os }}-');
  }
});
