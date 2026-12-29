#!/usr/bin/env node
/**
 * The per-commit Node 22 compatibility slice. The full Node 22 suite still runs on the nightly
 * schedule and on an explicit full-floor dispatch; this slice covers the runtime-sensitive areas
 * the full suite would otherwise be the only proof for: Unicode/terminal wrapping, native SQLite,
 * filesystem, child processes/abort, session persistence/resume and provider streaming.
 *
 * Every suite runs with one file worker. The admitted-size and native-concurrency cases in the
 * selected files keep their unchanged elapsed-time budgets; the full sharded suite is the place
 * where the rest of the repository is exercised under the same runtime.
 */
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const suites = [
  {
    filter: 'relavium',
    files: [
      'src/render/tui/viewport.test.ts',
      'src/render/tui/terminal-widths.test.ts',
      'src/render/tui/selection.test.ts',
      'src/process/native-process-owner.test.ts',
      'src/engine/tool-host/fs.test.ts',
      'src/chat/persister.test.ts',
      'src/chat/title-channel.test.ts',
      'src/chat/session-resume-coverage.test.ts',
    ],
  },
  { filter: '@relavium/db', files: ['src/session-store.test.ts'] },
  { filter: '@relavium/core', files: ['src/engine/engine.test.ts'] },
  { filter: '@relavium/llm', files: ['src/adapters/openai.test.ts'] },
  { filter: '@relavium/shared', files: ['src/terminal-safe-leaf.test.ts'] },
];

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
for (const suite of suites) {
  const workspace =
    suite.filter === 'relavium' ? 'apps/cli' : suite.filter.replace('@relavium/', 'packages/');
  for (const file of suite.files) {
    if (!existsSync(new URL('../../' + workspace + '/' + file, import.meta.url)))
      throw new Error('Missing compatibility test: ' + workspace + '/' + file);
  }
  const result = spawnSync(
    pnpm,
    ['--filter', suite.filter, 'exec', 'vitest', 'run', '--maxWorkers=1', ...suite.files],
    { stdio: 'inherit', shell: process.platform === 'win32' },
  );
  if (result.error !== undefined) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
