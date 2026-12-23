#!/usr/bin/env node
// The committed @relavium/db migration must match `src/schema.ts`. Regenerate; if that produces any change
// under `packages/db/drizzle`, the committed migration was stale — a silent staleness turned into a red gate.
//
// Node rather than an inline shell one-liner for the same reason as `tools/coverage-gate/run.mjs`: the
// `test -z "$(…)" || { …; }` form is POSIX-only and fails on cmd.exe / PowerShell, and this repo runs a
// Windows CI leg. `git status --porcelain` (not `git diff`) because a NEW migration file is untracked, and
// `git diff` does not see untracked files.
import { resolveGit } from '../ci/tool-entry.mjs';
import { isolatedGitEnvironment, resolvePnpm } from '../cli-package/process.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DRIZZLE_DIR = 'packages/db/drizzle';

function run(command, args, env = process.env) {
  return spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    shell: false,
    env,
    timeout: 120_000,
    killSignal: 'SIGKILL',
    maxBuffer: 4 * 1024 * 1024,
  });
}

const controls = run(process.execPath, [
  '--test',
  'tools/db-sync/portable-checks.test.mjs',
  'tools/db-sync/scan-regressions.test.mjs',
  'tools/db-sync/generate.test.mjs',
]);
if (controls.status !== 0 || controls.error !== undefined) {
  console.error(controls.stdout, controls.stderr, controls.error ?? '');
  process.exit(1);
}

// Resolve the JS entry or standalone pnpm executable without a platform shell.
const pnpm = resolvePnpm();
const generated = run(pnpm.command, [...pnpm.prefix, '--filter', '@relavium/db', 'db:generate']);
if (generated.error !== undefined) {
  console.error(`✗ could not run db:generate — ${generated.error.message}`);
  process.exit(1);
}
if (generated.status !== 0) {
  console.error(`✗ db:generate failed (exit ${generated.status})`);
  if (generated.stderr) console.error(generated.stderr.trim());
  process.exit(1);
}

const status = run(
  resolveGit(),
  ['status', '--porcelain', '--untracked-files=all', '--', DRIZZLE_DIR],
  isolatedGitEnvironment(),
);
if (status.error !== undefined) {
  console.error(`✗ could not run git status — ${status.error.message}`);
  process.exit(1);
}

if (status.status !== 0) {
  console.error('Git status failed. Migration drift could not be checked.');
  process.exit(1);
}
const drift = (status.stdout ?? '').trim();
if (drift !== '') {
  console.error(drift);
  console.error(
    `✗ the committed @relavium/db migration is out of sync with src/schema.ts (or an upstream ` +
      `@relavium/shared enum the CHECKs derive from). Regenerate and commit: ` +
      `pnpm --filter @relavium/db db:generate`,
  );
  process.exit(1);
}

const stamps = run(pnpm.command, [
  ...pnpm.prefix,
  '--filter',
  '@relavium/db',
  'exec',
  'vitest',
  'run',
  'src/migration-stamp.test.ts',
  '--no-passWithNoTests',
]);
if (stamps.error || stamps.status !== 0) {
  console.error(
    'Migration identity verification failed.',
    stamps.error ?? '',
    stamps.stdout,
    stamps.stderr,
  );
  process.exit(1);
}
console.log('✓ the committed migration matches src/schema.ts.');
