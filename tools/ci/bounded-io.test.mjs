import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { captureOutput, readBoundedText } from './bounded-io.mjs';
import { stopHost } from '../cli-smoke/host-exit.mjs';
import { fetchUpstreamBody } from '../sync-models-dev/fetch.mjs';

test('UTF-8 reads enforce the byte cap across chunk boundaries and reject incomplete input', async () => {
  const bytes = Buffer.from('é');
  assert.equal(await readBoundedText([bytes.subarray(0, 1), bytes.subarray(1)], 2), 'é');
  await assert.rejects(readBoundedText([bytes], 1), RangeError);
  await assert.rejects(readBoundedText([bytes.subarray(0, 1)], 1), TypeError);
});

test('the upstream sync closes oversized responses even without a trustworthy declared length', async () => {
  const limit = 16 * 1024 * 1024;
  let closed = false;
  let extra = false;
  async function* chunks() {
    try {
      yield Buffer.alloc(limit);
      yield Buffer.from('é');
      extra = true;
    } finally {
      closed = true;
    }
  }
  const response = (length, body) => async () => ({
    ok: true,
    headers: { get: () => length },
    body,
  });
  await assert.rejects(fetchUpstreamBody(response('1', chunks())), /byte cap/u);
  assert.equal(closed, true);
  assert.equal(extra, false);
  let cancelled = false;
  await assert.rejects(
    fetchUpstreamBody(
      response(String(limit + 1), {
        cancel() {
          cancelled = true;
        },
      }),
    ),
    /declares/u,
  );
  assert.equal(cancelled, true);
  assert.equal(await fetchUpstreamBody(response(null, [Buffer.from('{}')])), '{}');
});

test('bounded phase logs keep exact byte prefixes and report overflow once across both pipes', () => {
  const child = { stdout: new EventEmitter(), stderr: new EventEmitter() };
  let kills = 0;
  const output = captureOutput(
    child,
    () => {
      kills += 1;
    },
    4,
  );
  child.stdout.emit('data', Buffer.from('é'));
  child.stdout.emit('data', Buffer.from('ab'));
  assert.equal(output().outputExceeded, false);
  child.stderr.emit('data', Buffer.from('12345'));
  child.stdout.emit('data', Buffer.from('c'));
  assert.equal(kills, 1);
  assert.deepEqual(output(), {
    stdout: Buffer.from('éab'),
    stderr: Buffer.from('1234'),
    outputExceeded: true,
  });
});

test('a smoke host that ignores TERM fails even when forced cleanup works', async () => {
  for (const accepts of ['SIGTERM', 'SIGKILL', 'none']) {
    const host = new EventEmitter();
    const signals = [];
    host.exitCode = host.signalCode = null;
    host.kill = (signal) => {
      signals.push(signal);
      if (signal === accepts) host.emit('exit');
    };
    let unref = false;
    host.unref = () => {
      unref = true;
    };
    const error = await stopHost(host, 10, 10);
    assert.equal(error === undefined, accepts === 'SIGTERM');
    assert.deepEqual(signals, accepts === 'SIGTERM' ? ['SIGTERM'] : ['SIGTERM', 'SIGKILL']);
    assert.equal(unref, accepts === 'none');
  }
});

test('the qualification checker refuses oversized records without printing any input', () => {
  const script = fileURLToPath(new URL('../web-qualification/cli.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'score', 'guided'], {
    encoding: 'utf8',
    timeout: 10_000,
    input: 'private' + ' '.repeat(4 * 1024 * 1024),
  });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^Invalid arguments or incomplete record\./u);
  assert.doesNotMatch(result.stderr, /private/u);
});

test('real child overflow is joined and the capture listeners retire', async () => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const child = spawn(
    process.execPath,
    ['-e', "process.stdout.write('abcde');setInterval(()=>{},1000)"],
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 10000, killSignal: 'SIGKILL' },
  );
  let calls = 0;
  const result = captureOutput(
    child,
    () => {
      calls++;
      child.kill('SIGTERM');
    },
    4,
  );
  await once(child, 'close');
  assert.equal(calls, 1);
  assert.equal(result().stdout.toString(), 'abcd');
  assert.equal(result().outputExceeded, true);
  for (const pipe of [child.stdout, child.stderr]) assert.equal(pipe.listenerCount('data'), 0);
});

test('a replay worker exceeding its output limit leaves bounded logs and a closed process record', async (t) => {
  const { mkdtempSync, mkdirSync, writeFileSync, statSync, rmSync, readFileSync } =
    await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const owned = mkdtempSync(join(tmpdir(), 'bounded-replay-'));
  t.after(() => rmSync(owned, { recursive: true, force: true }));
  mkdirSync(join(owned, 'logs'));
  writeFileSync(join(owned, 'register.mjs'), '');
  writeFileSync(join(owned, 'worker.mjs'), 'process.stdout.write(Buffer.alloc(9*1024*1024));');
  const url = new URL('../budget-replay-compat/worker-stage.mjs', import.meta.url);
  const source = `import {runReplayStage} from ${JSON.stringify(url.href)};
    try {await runReplayStage({owned:process.cwd(),stage:'over',script:'worker.mjs',source:'test',environment:{},processes:[]});}
    catch(error){if(error.message.includes('output exceeded'))process.exitCode=7;else throw error;}`;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: owned,
    stdio: 'ignore',
    timeout: 30000,
  });
  assert.equal(run.status, 7);
  const record = JSON.parse(readFileSync(join(owned, 'logs/over.process.json'), 'utf8'));
  assert.equal(record.outputExceeded, true);
  assert.equal(record.workerClosed, true);
  assert.equal(statSync(join(owned, 'logs/over.stdout.log')).size, 8 * 1024 * 1024);
});

test('tool lookup skips relative entries and executables in an alternate checkout', async (t) => {
  const { resolveDocker, resolveGit } = await import('./tool-entry.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, symlinkSync } =
    await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { delimiter, join } = await import('node:path');
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'tool-path-')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const checkout = join(parent, 'alternate');
  const trusted = join(parent, 'alternate-tools');
  mkdirSync(checkout);
  mkdirSync(trusted);
  for (const [name, lookup] of [
    ['git', resolveGit],
    ['docker', resolveDocker],
  ]) {
    const filename = process.platform === 'win32' ? name + '.exe' : name;
    for (const dir of [checkout, trusted]) writeFileSync(join(dir, filename), '', { mode: 0o700 });
    const entry = join(parent, name + '-link');
    symlinkSync(checkout, entry, process.platform === 'win32' ? 'junction' : 'dir');
    const bad = ['.', checkout, entry];
    assert.throws(() => lookup({ PATH: bad.join(delimiter) }, checkout), /outside the repository/u);
    assert.equal(
      lookup({ PATH: [...bad, trusted].join(delimiter) }, checkout),
      join(trusted, filename),
    );
  }
});
