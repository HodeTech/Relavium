import { randomUUID, createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';
import type { RunEvent } from '@relavium/shared';
import { createClient, type DbClient, runMigrations } from './client.js';
import { createRunHistoryStore } from './run-history-store.js';
import {
  compositionDescendants,
  compositionInvocationDigest,
  findCompositionChild,
  loadCompositionSnapshot,
  type CompositionOwner,
} from './composition-store.js';
import { compositionRuns, compositionWrites } from './schema.js';

const timestamp = '2026-12-30T00:00:00.000Z';
const definitionJson = '{"workflow":{"id":"daily"}}';
const projectRoot = '/work';
const snapshotJson = '{"tree":["daily","child"]}';
const planDigest = createHash('sha256').update(snapshotJson).digest('hex');
const invocationDigest = compositionInvocationDigest(planDigest, projectRoot, definitionJson, {});
const root: CompositionOwner = {
  runId: 'root',
  planDigest,
  invocationDigest,
  ancestors: [],
  snapshotJson,
};
function fixture(client: DbClient, composition: CompositionOwner) {
  const store = createRunHistoryStore(client.db, {
    workflow: { slug: 'daily', name: 'Daily', definitionJson },
    projectRoot,
    uuid: randomUUID,
    now: () => Date.parse(timestamp),
    composition,
  });
  const parent = composition.ancestors.at(-1)?.runId;
  const envelope = {
    runId: composition.runId,
    timestamp,
    ...(parent ? { parentRunId: parent } : {}),
  };
  async function start() {
    store.armCatalogAdmission({ definitionJson, version: 3 });
    const workflowId = await store.resolveWorkflowId('daily');
    const event: RunEvent = {
      ...envelope,
      workflowId,
      type: 'run:started',
      executionMode: 'local',
      inputs: {},
      sequenceNumber: 0,
    };
    await store.persistEvent(event);
  }
  async function claim() {
    const lease = store.leases.acquire(composition.runId, 'operator', 10000);
    if (!lease) throw new Error('Missing owner');
    const fence = { ownerId: lease.ownerId, generation: lease.generation };
    await store.persistEvent(
      { ...envelope, type: 'run:admission_contract', version: 3, sequenceNumber: 1 },
      { fence, expectedLastSequenceNumber: 0 },
    );
    return fence;
  }
  return { store, start, claim };
}

it('binds the starter, exact pending dispatch and child once, including across a reopen', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'workflow-owner-'));
  const path = join(folder, 'history.db');
  const client = createClient(path);
  let other: DbClient | undefined;
  try {
    runMigrations(client.db);
    const parent = fixture(client, root);
    await parent.start();
    const fence = await parent.claim();
    other = createClient(path);
    const ancestors = [{ ...fence, runId: 'root', nodeId: 'stage', attempt: 1 }];
    const child: CompositionOwner = { runId: 'child', planDigest, invocationDigest, ancestors };
    await expect(fixture(client, child).start()).rejects.toThrow(/active owner/u);
    await parent.store.persistEvent(
      {
        timestamp,
        runId: 'root',
        sequenceNumber: 2,
        type: 'node:started',
        nodeId: 'stage',
        nodeType: 'subworkflow',
      },
      { fence, expectedLastSequenceNumber: 1 },
    );
    const one = fixture(client, child);
    const two = fixture(other, { ...child, runId: 'duplicate' });
    const results = await Promise.allSettled([one.start(), two.start()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const connection = other.db;
    const id = findCompositionChild(connection, 'root', 'stage', 1, invocationDigest);
    if (!id) throw new Error('Missing committed child');
    expect(() => findCompositionChild(connection, 'root', 'stage', 1, 'changed')).toThrow();
    expect(client.db.select().from(compositionRuns).all()).toHaveLength(2);
    expect(client.db.select().from(compositionWrites).all()).toEqual([]);
    const current = id === 'child' ? one : two;
    const own = await current.claim();
    expect(compositionDescendants(connection, root, projectRoot)).toEqual([
      { runId: id, parentRunId: 'root' },
    ]);
    expect(compositionDescendants(connection, { ...child, runId: id }, projectRoot)).toEqual([]);
    expect(() => compositionDescendants(connection, root, '/other')).toThrow();
    expect(await parent.store.listInterruptedRuns()).toEqual([]);
    parent.store.leases.release('root', fence.ownerId, fence.generation);
    expect(() => current.store.leases.heartbeat(id, own.ownerId, own.generation, 1000)).toThrow();
    other.sqlite.close();
    client.sqlite.close();
    other = createClient(path);
    const reopened = other;
    expect(loadCompositionSnapshot(reopened.db, 'root')).toEqual({ snapshotJson, planDigest });
    expect(findCompositionChild(other.db, 'root', 'stage', 1, invocationDigest)).toBe(id);
    expect(() =>
      fixture(reopened, { ...child, runId: id }).store.leases.acquire(id, 'direct', 1000),
    ).toThrow();
  } finally {
    if (client.sqlite.open) client.sqlite.close();
    if (other?.sqlite.open) other.sqlite.close();
    rmSync(folder, { force: true, recursive: true });
  }
});

it('rolls back the whole creation when the binding cannot commit', async () => {
  const client = createClient();
  try {
    runMigrations(client.db);
    client.sqlite.exec(
      "CREATE TRIGGER refuse_link BEFORE INSERT ON composition_runs BEGIN SELECT RAISE(ABORT,'failed link'); END",
    );
    const fixtureRoot = fixture(client, root);
    await expect(fixtureRoot.start()).rejects.toThrow(/failed link/u);
    for (const table of ['runs', 'run_events', 'composition_writes', 'composition_runs']) {
      expect(client.sqlite.prepare('SELECT count(*) AS n FROM ' + table).get()).toEqual({ n: 0 });
    }
  } finally {
    client.sqlite.close();
  }
});

it('protects the unowned starter from a prepared predecessor writer and a fresh unqualified connection', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'workflow-predecessor-'));
  const path = join(folder, 'history.db');
  const client = createClient(path);
  const old = createClient(path);
  let next: DbClient | undefined;
  try {
    const batch = readMigrationFiles({
      migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)),
    });
    const apply = (from: number, to: number) =>
      client.sqlite.transaction(() => {
        for (const migration of batch.slice(from, to))
          for (const fragment of migration.sql) client.sqlite.exec(fragment);
      })();
    apply(0, 70);
    const statement = "UPDATE runs SET status='failed' WHERE id='root'";
    const mutation = old.sqlite.prepare(statement);
    const takeover = old.sqlite.prepare(
      "INSERT INTO run_leases (run_id,owner_id,generation,expires_at,created_at,updated_at) VALUES ('root','other',1,2,1,1)",
    );
    // Keep the prepared statements from 0069, then use today's writer
    // only on today's schema (including checked event predecessors).
    apply(70, batch.length);
    const current = fixture(client, root);
    await current.start();
    next = createClient(path);
    for (const op of [mutation, takeover, next.sqlite.prepare(statement)])
      expect(() => op.run()).toThrow(/compatible writer/u);
    await current.claim();
    expect(() => old.sqlite.exec("DELETE FROM run_events WHERE run_id='root'")).toThrow(
      /compatible writer/u,
    );
    expect(() => old.sqlite.exec("DELETE FROM run_leases WHERE run_id='root'")).toThrow(
      /compatible writer/u,
    );
  } finally {
    next?.sqlite.close();
    old.sqlite.close();
    client.sqlite.close();
    rmSync(folder, { force: true, recursive: true });
  }
});

it('requires the current generation and head on every owned write after the barrier', async () => {
  const client = createClient();
  try {
    runMigrations(client.db);
    const parent = fixture(client, root);
    await parent.start();
    const fence = await parent.claim();
    const next: RunEvent = {
      type: 'node:started',
      timestamp,
      runId: 'root',
      nodeId: 'one',
      nodeType: 'input',
      sequenceNumber: 2,
    };
    await expect(parent.store.persistEvent(next, { fence })).rejects.toThrow();
    parent.store.leases.release('root', fence.ownerId, fence.generation);
    await expect(parent.store.persistEvent(next)).rejects.toThrow();
    await expect(
      parent.store.persistEvent(next, { expectedLastSequenceNumber: 1 }),
    ).rejects.toThrow();
    await expect(
      parent.store.persistEvent(next, { fence, expectedLastSequenceNumber: 1 }),
    ).rejects.toThrow();
    expect(client.sqlite.prepare('SELECT count(*) n FROM run_events').get()).toEqual({ n: 2 });
  } finally {
    client.sqlite.close();
  }
});

it('drains accepted receipts after the parent grace window without admitting another call', async () => {
  const client = createClient();
  try {
    runMigrations(client.db);
    const parent = fixture(client, root);
    await parent.start();
    const fence = await parent.claim();
    const base = { runId: 'root', nodeId: 'stage', timestamp };
    await parent.store.persistEvent(
      { ...base, type: 'node:started', nodeType: 'subworkflow', sequenceNumber: 2 },
      { fence, expectedLastSequenceNumber: 1 },
    );
    const child = fixture(client, {
      runId: 'child',
      ancestors: [{ ...fence, ...base, attempt: 1 }],
      planDigest,
      invocationDigest,
    });
    await child.start();
    const own = await child.claim();
    await child.store.persistEvent(
      {
        type: 'node:started',
        timestamp,
        runId: 'child',
        nodeId: 'reader',
        nodeType: 'agent',
        sequenceNumber: 2,
      },
      { fence: own, expectedLastSequenceNumber: 1 },
    );
    const error = { code: 'cancelled', message: 'Stopped after grace', retryable: false } as const;
    await parent.store.persistEvent(
      { ...base, type: 'node:failed', sequenceNumber: 3, error },
      { fence, expectedLastSequenceNumber: 2 },
    );
    await parent.store.persistEvent(
      { runId: 'root', timestamp, type: 'run:cancelled', sequenceNumber: 4 },
      { fence, expectedLastSequenceNumber: 3 },
    );
    expect(() => child.store.leases.acquire('child', 'new', 5000)).toThrow();
    expect(child.store.leases.heartbeat('child', own.ownerId, own.generation, 1000)).toBe(true);
    const leg = { timestamp, runId: 'child', nodeId: 'reader' };
    await expect(
      child.store.persistEvent(
        { ...leg, type: 'node:started', nodeType: 'output', sequenceNumber: 3 },
        { fence: own, expectedLastSequenceNumber: 2 },
      ),
    ).rejects.toThrow();
    await child.store.persistEvent(
      {
        ...leg,
        type: 'cost:attempt_settled',
        sequenceNumber: 3,
        model: 'reader',
        attemptNumber: 1,
        inputTokens: 12,
        outputTokens: 3,
        costMicrocents: 72,
        cumulativeCostMicrocents: 72,
        priced: true,
      },
      { fence: own, expectedLastSequenceNumber: 2 },
    );
    await child.store.persistEvent(
      { ...leg, type: 'node:failed', error, sequenceNumber: 4 },
      { fence: own, expectedLastSequenceNumber: 3 },
    );
    await child.store.persistEvent(
      {
        timestamp,
        runId: 'child',
        parentRunId: 'root',
        type: 'run:cancelled',
        sequenceNumber: 5,
        cumulativeCostMicrocents: 72,
      },
      { fence: own, expectedLastSequenceNumber: 4 },
    );
    expect(
      client.sqlite.prepare("SELECT status,total_cost_microcents FROM runs WHERE id='child'").get(),
    ).toEqual({ status: 'cancelled', total_cost_microcents: 72 });
    parent.store.leases.release('root', fence.ownerId, fence.generation);
    expect(() =>
      child.store.leases.heartbeat('child', own.ownerId, own.generation, 1000),
    ).toThrow();
  } finally {
    client.sqlite.close();
  }
});
