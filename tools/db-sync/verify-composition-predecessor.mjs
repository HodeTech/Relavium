// Exercise the actual earlier JS writer against a temporary file. Pass a
// trusted build of packages/db/dist/index.js with its own matching shared
// package and migration directory. Never accepts a database path.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as current from '../../packages/db/dist/index.js';

const file = process.argv[2];
assert.ok(file, 'Supply the built predecessor DB module.');
const entry = resolve(file);
assert.ok(
  entry.endsWith(sep + join('packages', 'db', 'dist', 'index.js')),
  'Use the database entry point of a trusted predecessor build.',
);
// eslint-disable-next-line no-restricted-syntax -- Load the DB entry from the trusted predecessor under test, as in verify-held-predecessor.
const prior = await import(pathToFileURL(entry).href);
assert.equal(prior.compositionInvocationDigest, undefined, 'Choose a build before composition.');
const folder = mkdtempSync(join(tmpdir(), 'relavium-admission-check-'));
const path = join(folder, 'history.db');
const definitionJson = JSON.stringify({
  schema_version: '1.0',
  workflow: { id: 'daily', nodes: [{ id: 'in', type: 'input' }], edges: [] },
});
const deps = {
  workflow: { slug: 'daily', name: 'Daily', definitionJson },
  projectRoot: folder,
  uuid: randomUUID,
  now: Date.now,
};
const handles = [];
function connect(version) {
  const client = version.createClient(path);
  handles.push(client.sqlite);
  version.runMigrations(client.db, { dbPath: path });
  return client;
}
const runId = randomUUID();
const timestamp = new Date().toISOString();
const snapshotJson = JSON.stringify({ tree: 'baseline' });
const planDigest = createHash('sha256').update(snapshotJson).digest('hex');
try {
  const existing = connect(prior);
  const live = prior.createRunHistoryStore(existing.db, deps);
  const upgraded = connect(current);
  const bound = current.createRunHistoryStore(upgraded.db, {
    ...deps,
    composition: {
      runId,
      snapshotJson,
      planDigest,
      ancestors: [],
      invocationDigest: current.compositionInvocationDigest(planDigest, folder, definitionJson, {}),
    },
  });
  const workflowId = await bound.resolveWorkflowId('daily');
  const start = {
    runId,
    type: 'run:started',
    workflowId,
    executionMode: 'local',
    inputs: {},
    timestamp,
    sequenceNumber: 0,
  };
  bound.armCatalogAdmission({ definitionJson, version: 3 });
  await bound.persistEvent(start);
  const fresh = prior.createRunHistoryStore(connect(prior).db, deps);
  const blocked = async (seq) => {
    for (const writer of [live, fresh]) {
      assert.throws(() => writer.leases.acquire(runId, 'old', 60000), /compatible writer/u);
      await assert.rejects(
        writer.persistEvent({ runId, timestamp, type: 'run:cancelled', sequenceNumber: seq }),
      );
      assert.equal(bound.leases.read(runId), undefined);
      assert.equal(bound.loadRunEventLogForReplay(runId).length, seq);
    }
  };
  await blocked(1);
  const lease = bound.leases.acquire(runId, 'new', 60000);
  assert.ok(lease);
  await bound.persistEvent(
    { type: 'run:admission_contract', runId, version: 3, timestamp, sequenceNumber: 1 },
    { fence: lease, expectedLastSequenceNumber: 0 },
  );
  bound.leases.release(runId, lease.ownerId, lease.generation);
  await blocked(2);
  for (const writer of [live, fresh]) {
    const ordinary = randomUUID();
    await writer.persistEvent({ ...start, runId: ordinary });
    assert.ok(writer.leases.acquire(ordinary, 'ordinary', 60000));
    assert.equal(bound.loadRunEventLogForReplay(ordinary).length, 1);
  }
  console.log(
    'Both predecessor connections retained ordinary runs and refused both protected states.',
  );
} finally {
  for (const handle of handles.reverse()) handle.close();
  rmSync(folder, { force: true, recursive: true });
}
