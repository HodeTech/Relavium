import assert from 'node:assert/strict';
import { register } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import { MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

// Take the cold import snapshot before deliberately loading the shared root.
const { port1, port2 } = new MessageChannel();
register('./media-source-trace.mjs', import.meta.url, { data: port2, transferList: [port2] });
const role = process.argv.pop();
if (role === 'db') await import('../../../packages/db/src/fixtures/media-temporary-worker.js');
else if (role === 'cli')
  await import('../../../apps/cli/src/engine/fixtures/media-prune-producer.js');
else throw new Error('Expected a native media producer');
const sharedBase = new URL('../../../packages/shared/', import.meta.url).href;
const storeUrl = new URL('../../../packages/db/src/media-store.ts', import.meta.url).href;
let loadedStore = false;
const loaded = new Set();
for (let packet; (packet = receiveMessageOnPort(port1)); ) {
  const url = packet.message;
  if (url === storeUrl) loadedStore = true;
  if (url.startsWith(sharedBase)) loaded.add(url.slice(sharedBase.length));
}
port1.close();
assert.ok(loadedStore, 'Producer did not load the DB store from source');
for (const required of ['src/media-store.ts', 'src/relavium-error.ts'])
  assert.ok(loaded.has(required), 'Missing media worker source ' + required);
for (const name of loaded)
  assert.doesNotMatch(name, /^(?:dist\/|src\/(?:index\.ts|provider-|model-))/, name);

const { InMemoryMediaStore } = await import('../../../packages/db/src/media-store.js');
const shared = await import('@relavium/shared');
const media = await import('@relavium/shared/media-store');
for (const [name, value] of Object.entries(media)) assert.equal(value, shared[name], name);
const { MediaStoreFilesystemError } = await import('../../../packages/db/src/media-store-paths.js');
assert.ok(new MediaStoreFilesystemError('io') instanceof shared.RelaviumError);

// A registered iterator's return acknowledgement must be joined even on invalid input.
const started = Promise.withResolvers();
const release = Promise.withResolvers();
const source = shared.registerNativeMediaIterator({
  next: async () => ({ done: false, value: new Uint8Array(128) }),
  return() {
    started.resolve();
    return release.promise;
  },
  [Symbol.asyncIterator]() {
    return this;
  },
});
let settled = false;
const result = new InMemoryMediaStore().putStream(source, 'image/png').catch((error) => {
  settled = true;
  return error;
});
await started.promise;
await setImmediate();
assert.equal(settled, false, 'Worker retired before the native iterator acknowledged close');
release.resolve({ done: true });
const error = await result;
assert.ok(error instanceof shared.MediaAdmissionError);
assert.equal(error.code, 'invalid_format');
