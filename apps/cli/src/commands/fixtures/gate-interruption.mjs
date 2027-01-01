// Private test writer. The controller owns the temporary project and has
// closed its connections before this child attempts the first decision.
import assert from 'node:assert/strict';
import { writeSync } from 'node:fs';
import { register } from 'node:module';
import process from 'node:process';
import { createClient } from '@relavium/db';
import '../../engine/fixtures/usage-coverage-crash-register.mjs';

if (process.features.typescript === false)
  register('../../chat/fixtures/title-source-loader.mjs', import.meta.url);
const { gateCommand } = await import('../gate.ts');
const { buildEngine } = await import('../../engine/build-engine.ts');
const { captureIo } = await import('../../test-support.ts');
const [, , runId, gate, boundary] = process.argv;
assert.ok(runId && gate && ['uncommitted', 'committed', 'parked'].includes(boundary));
assert.equal(process.env['TMPDIR'], process.cwd());
const { db, sqlite } = createClient('two-decisions.db');
const interrupt = (stage) => {
  if (boundary !== stage) return;
  writeSync(1, stage);
  try {
    process.kill(process.pid, 'SIGKILL');
  } finally {
    // A thrown signal error or ordinary exit must not pass as an
    // interruption on systems that report only a nonzero exit code.
    writeSync(1, ' failed to interrupt');
  }
};
sqlite.function('interrupt_answer', () => {
  interrupt('uncommitted');
  return 0;
});
sqlite.exec(`CREATE TEMP TRIGGER interrupt_answer AFTER INSERT ON run_events
  WHEN NEW.event_type = 'human_gate:resumed' BEGIN SELECT interrupt_answer(); END`);
const captured = captureIo();
await gateCommand(
  { runId, gate, approve: true },
  {
    io: captured.io,
    global: {
      cwd: process.cwd(),
      configPath: undefined,
      verbosity: 'normal',
      json: true,
      color: false,
    },
    openDb: () => ({ db, close: () => {} }),
    buildEngine: (options) => {
      const { host } = options;
      return buildEngine({
        ...options,
        host: {
          ...host,
          store: {
            ...host.store,
            persistEvent: async (...args) => {
              await host.store.persistEvent(...args);
              if (args[0].type === 'human_gate:resumed') interrupt('committed');
              if (args[0].type === 'run:paused') interrupt('parked');
            },
          },
        },
      });
    },
  },
);
throw new Error('The decision did not reach the requested boundary.');
