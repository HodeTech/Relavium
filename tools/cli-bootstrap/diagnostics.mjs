import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  readdirSync,
  readFileSync,
  renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exitWithin } from '../cli-package/child-exit.mjs';
import { spawnBounded } from './process.mjs';

const route = '--internal-diagnostic-writer-v1';
function writer(home, entry) {
  const channel = randomBytes(16).toString('hex');
  const child = fork(entry, [route], {
    cwd: home,
    execArgv: [],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { RELAVIUM_DIAGNOSTIC_PARENT: String(process.pid), RELAVIUM_DIAGNOSTIC_CHANNEL: channel },
  });
  let noise = false;
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', () => {
      noise = true;
    });
  let sequence = 0;
  return {
    async request(payload, kind) {
      const message = JSON.stringify({ version: 1, channel, sequence: ++sequence, payload });
      const reply = once(child, 'message', { signal: AbortSignal.timeout(10000) });
      child.send(message);
      const [data] = await reply;
      assert.equal(typeof data, 'string');
      const result = JSON.parse(data);
      assert.ok(result.sequence === sequence && result.version === 1 && result.channel === channel);
      assert.equal(result.payload.kind, kind);
      return result.payload;
    },
    async end() {
      if (child.exitCode !== null || child.signalCode !== null)
        assert.fail('Premature diagnostic child termination');
      const exited = exitWithin(child, 5000);
      try {
        if (child.connected) child.disconnect();
        assert.deepEqual(await exited, [0, null]);
        assert.equal(noise, false);
      } finally {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }
    },
  };
}

// This requires the compiled CLI and matching native component. Run it
// with the compiled smoke suite. CI also runs the tooling unit tests
// in several clean checkouts prior to building.
export async function verifyDiagnostics(entry) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return;
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'relavium-incident-'));
  const cwd = join(home, 'work');
  mkdirSync(cwd);
  const options = { cwd, env: { HOME: home, TMPDIR: home, PATH: '/usr/bin:/bin', TERM: 'dumb' } };
  const cli = (args) => spawnBounded([entry, ...args], options, { timeoutMs: 12000 });
  const support = writer(home, entry);
  try {
    const invalid = await cli([route]);
    assert.equal(invalid.code, 2);
    assert.equal(invalid.stdout + invalid.stderr, '');
    const canary = 'PRIVATE_WORKFLOW_FIXTURE';
    const args = ['--json', 'run', canary + '.yaml'];
    const before = await cli(args);
    assert.equal(before.code, 2);
    if (process.platform !== 'darwin' || process.arch !== 'arm64') {
      const unavailable = await support.request({ kind: 'open', home }, 'failed');
      assert.equal(unavailable.reason, 'unsupported');
      assert.deepEqual(await cli(args), before);
      assert.ok(!existsSync(join(home, '.relavium', 'diagnose-control')));
      return;
    }
    await support.request({ kind: 'open', home }, 'ready');
    const { state } = await support.request({ kind: 'state' }, 'view');
    assert.equal(state.active, null);
    const review = await support.request(
      { kind: 'prepare', revision: state.revision, change: 'start', settings: state.settings },
      'review',
    );
    const { state: on } = await support.request({ kind: 'confirm', ticket: review.ticket }, 'view');
    const scope = { revision: on.revision, place: 0 };
    assert.equal((await cli(['--version'])).code, 0);
    assert.equal(
      (await support.request({ kind: 'collection', ...scope }, 'collection')).logs.length,
      0,
    );
    for (const result of await Promise.all([cli(args), cli(args)]))
      assert.deepEqual(result, before);
    const { logs } = await support.request({ kind: 'collection', ...scope }, 'collection');
    assert.equal(logs.length, 2);
    for (const log of logs) {
      assert.ok(log.closed && !log.unconfirmed);
      const items = await support.request(
        { kind: 'incidents', ...scope, recording: log.id, offset: 0 },
        'incidents',
      );
      assert.deepEqual(
        items.lines.map((text) => JSON.parse(text).site),
        ['invocation_refused'],
      );
      assert.equal(JSON.stringify(items).includes(canary), false);
    }
    const folder = state.settings.folder;
    const files = readdirSync(folder);
    assert.equal(files.filter((name) => name.endsWith('.jsonl')).length, 2);
    for (const name of files) {
      assert.equal(name.includes(canary) || name.endsWith('.tmp'), false);
      assert.equal(readFileSync(join(folder, name)).includes(canary), false);
    }
    renameSync(folder, folder + '-moved');
    assert.deepEqual(await cli(args), before);
    const withdrawn = await support.request(
      { kind: 'stop', generation: on.active.generation, revision: on.active.revision },
      'stopped',
    );
    assert.equal(withdrawn.kind, 'stopped');
    renameSync(folder + '-moved', folder);
    assert.deepEqual(await cli(args), before);
    assert.deepEqual(readdirSync(folder), files);
  } finally {
    try {
      await support.end();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
}
