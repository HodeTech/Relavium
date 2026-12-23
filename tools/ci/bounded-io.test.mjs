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
