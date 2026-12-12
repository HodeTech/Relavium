/** Actual built-entry ownership domain and deliberately unsupported separate-copy witness. */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate, setTimeout } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
// These imports intentionally exercise built entry points, never source aliases.
import {
  createInMemoryHost,
  parseWorkflow,
  WorkflowEngine,
} from '../../../packages/core/dist/index.js';
import { FilesystemMediaStore } from '../../../packages/db/dist/index.js';
import { FilesystemMediaStore as WorkerMediaStore } from '../../../packages/db/dist/media-store.js';
import * as shared from '../../../packages/shared/dist/index.js';
import * as media from '../../../packages/shared/dist/media-store.js';

// Run each real producer before inspecting its cold source graph in the child.
async function verifyProducer(role, entry, directory) {
  const env = { ...process.env };
  delete env.RELAVIUM_USAGE_RUNTIME;
  const child = fork(
    new URL('./media-source-witness.mjs', import.meta.url),
    [directory, 'producer', role],
    {
      env,
      timeout: 30_000,
      execArgv: ['--experimental-strip-types', '--import', new URL(entry, import.meta.url).href],
    },
  );
  let writing = false;
  let published = false;
  child.on('message', (message) => {
    if (message.stage === 'writing') {
      writing = true;
      child.send('release');
    }
    if (message.done && typeof message.handle === 'string') published = true;
  });
  const [code, signal] = await once(child, 'close');
  assert.equal(code, 0, role + ' worker failed (' + signal + ')');
  assert.ok(writing && published, role + ' did not finish publishing');
}

// The narrower worker entry must preserve object identity, especially the
// iterator ownership registry and error constructors shared with the engine.
const { registerNativeMediaIterator } = shared;
assert.equal(WorkerMediaStore, FilesystemMediaStore);
for (const [name, value] of Object.entries(media))
  assert.equal(value, shared[name], 'Divergent media binding ' + name);

const scratch = await mkdtemp(join(tmpdir(), 'relavium-media-workspace-domain-'));
function latch() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}
function source(register) {
  const held = latch(),
    started = latch();
  const returned = held.promise.then(() => ({ done: true, value: undefined }));
  const iterator = register({
    next: () => Promise.resolve({ done: false, value: new Uint8Array(128) }),
    return: () => {
      started.release();
      return returned;
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  });
  return { iterator, held, started, returned };
}
async function checkpoint(promise) {
  const deadline = new globalThis.AbortController();
  try {
    await Promise.race([
      promise,
      setTimeout(10_000, undefined, { signal: deadline.signal }).then(() => {
        throw new Error('Built media-domain checkpoint missing');
      }),
    ]);
  } finally {
    deadline.abort();
  }
}
async function rawStore(register, native, directory) {
  const upstream = source(register);
  const store = new FilesystemMediaStore(directory);
  let settled = false;
  const result = store.putStream(upstream.iterator, 'image/png').then(
    () => {
      settled = true;
      return undefined;
    },
    (error) => {
      settled = true;
      return error;
    },
  );
  try {
    await checkpoint(upstream.started.promise);
    await setImmediate();
    assert.deepEqual(
      await readdir(directory),
      [],
      'Owned temporary removed before acknowledgement',
    );
    assert.equal(
      settled,
      !native,
      native ? 'MEDIA_BUILT_DB_NATIVE_JOIN' : 'MEDIA_SEPARATE_COPY_IS_FOREIGN',
    );
    upstream.held.release();
    await checkpoint(result);
    const failure = await result;
    assert.equal(failure?.code, 'invalid_format');
  } finally {
    upstream.held.release();
    await Promise.all([upstream.returned, result]);
  }
}

try {
  await verifyProducer(
    'db',
    '../../../packages/db/src/fixtures/media-temporary-register.ts',
    join(scratch, 'db'),
  );
  await verifyProducer(
    'cli',
    '../../../apps/cli/src/engine/fixtures/media-prune-register.ts',
    join(scratch, 'cli'),
  );
  await rawStore(registerNativeMediaIterator, true, join(scratch, 'native'));
  const upstream = source(registerNativeMediaIterator);
  const root = join(scratch, 'core');
  const run = new WorkflowEngine({
    host: createInMemoryHost({
      mediaStore: new FilesystemMediaStore(root),
      streamMedia: () => upstream.iterator,
    }),
    executor: {
      execute: () =>
        Promise.resolve({
          kind: 'completed',
          output: {
            type: 'media',
            mimeType: 'image/png',
            source: { kind: 'url', url: 'https://fixture.invalid/media' },
          },
        }),
    },
  }).start({
    workflow: parseWorkflow(
      "schema_version: '1.0'\nworkflow:\n  id: built-domain\n  nodes: [{ id: work, type: output }]\n  edges: []",
    ),
  });
  let settled = false;
  const consume = (async () => {
    const events = [];
    for await (const event of run.events) events.push(event);
    await run.depart();
    settled = true;
    return events;
  })();
  void consume.catch(() => undefined);
  try {
    await checkpoint(upstream.started.promise);
    await setImmediate();
    assert.deepEqual(await readdir(root), []);
    assert.equal(settled, false, 'MEDIA_BUILT_CORE_DEINLINE_NATIVE_JOIN');
    upstream.held.release();
    await checkpoint(consume);
    assert.equal((await consume).at(-1)?.type, 'run:failed');
  } finally {
    upstream.held.release();
    run.cancel();
    await Promise.allSettled([upstream.returned, consume, run.depart()]);
  }

  // A physical copy gives media-iterator.js a genuinely different module identity.
  // A query string on index.js alone would still share its relative helper module.
  const separate = join(scratch, 'separate-shared');
  await cp(new URL('../../../packages/shared/dist', import.meta.url), separate, {
    recursive: true,
  });
  await writeFile(join(separate, 'package.json'), '{"type":"module"}');
  await symlink(
    fileURLToPath(new URL('../../../packages/shared/node_modules', import.meta.url)),
    join(separate, 'node_modules'),
    'junction',
  );
  // eslint-disable-next-line no-restricted-syntax -- Exact owned physical copy is the negative module-domain fixture.
  const copy = await import(pathToFileURL(join(separate, 'index.js')).href);
  assert.notEqual(copy.registerNativeMediaIterator, registerNativeMediaIterator);
  await rawStore(copy.registerNativeMediaIterator, false, join(scratch, 'foreign'));
  process.stdout.write(
    'built shared/core/db share native ownership; separate shared copy remains foreign\n',
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
