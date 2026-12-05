import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

import { RunEventSchema, type SessionStatus } from '@relavium/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import { createHistoryArchiveStore, HistoryArchiveError } from './history-archive-store.js';
import { createRunHistoryReader } from './run-history-store.js';
import {
  agentSessions,
  historyArchives,
  mediaObjects,
  mediaReferences,
  runEffects,
  runEvents,
  runLeases,
  runPins,
  runs,
  workflows,
  type NewRunRow,
} from './schema.js';
import { createSessionStore } from './session-store.js';

const project = '/fixture/project';
const otherProject = '/fixture/other';
const now = 2_000_000;
const saved = new Date(1_000_000).toISOString();

let root: string;
let client: DbClient;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relavium-history-archive-'));
  client = createClient(join(root, 'test.db'));
  runMigrations(client.db);
  client.db
    .insert(workflows)
    .values({
      id: 'test-workflow',
      name: 'Test',
      slug: 'test',
      definition: '{}',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
});
afterEach(() => {
  client.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

const maintenance = (scope = project, heldRuns = new Set<string>()) =>
  createHistoryArchiveStore(client.db, scope, {
    uuid: randomUUID,
    now: () => now,
    heldRuns: () => heldRuns,
  });

function expectBusy(run: () => unknown): void {
  try {
    run();
  } catch (cause) {
    if (!(cause instanceof HistoryArchiveError)) throw cause;
    expect(cause.code).toBe('busy');
    return;
  }
  expect.unreachable('The other connection should have prevented history publication.');
}

function session(
  id: string,
  status: SessionStatus = 'ended',
  workingDir = project,
  conservative = 0,
): void {
  createSessionStore(client.db).createSession({
    id,
    status,
    agentSlug: 'test',
    context: { workingDir, fsScopeTier: 'sandboxed' },
    createdAt: saved,
    updatedAt: saved,
    totalInputTokens: 40,
    totalOutputTokens: 30,
    totalCostMicrocents: 20,
    totalConservativeMicrocents: conservative,
  });
}

function run(id: string, overrides: Partial<NewRunRow> = {}): void {
  client.db
    .insert(runs)
    .values({
      id,
      workflowId: 'test-workflow',
      workflowDefinitionSnapshot: '{}',
      status: 'completed',
      projectRoot: project,
      createdAt: 1,
      updatedAt: 2,
      completedAt: 2,
      totalCostMicrocents: 60,
      ...overrides,
    })
    .run();
}

function effect(scope: string): void {
  client.db
    .insert(runEffects)
    .values({
      id: randomUUID(),
      scope,
      slot: 0,
      toolId: 'file_edit',
      tier: 3,
      state: 'ambiguous',
      argsDigest: 'digest',
      attemptJson: '{}',
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
}

it('archives a project atomically and restores original records with their costs, pins and media', async () => {
  session('chat');
  session('exported', 'exported');
  session('other-chat', 'ended', otherProject);
  session('live-chat', 'active');
  session('pending-chat', 'ended', project, 20);
  run('completed');
  run('other-run', { projectRoot: otherProject });
  run('paused', { status: 'paused' });
  run('leased');
  run('held');
  run('effect');
  run('usage');
  run('estimated');
  effect('run:effect:node');
  effect('session:chat-similar:0');
  const pending = RunEventSchema.parse({
    runId: 'usage',
    sequenceNumber: 1,
    timestamp: saved,
    type: 'cost:usage_pending',
    nodeId: 'test',
    model: 'test-model',
    invocation: {
      round: 1,
      chainAttempt: 1,
      ordinal: 1,
      producerId: 'fixture',
      dispatchId: 'test',
    },
  });
  const conservative = RunEventSchema.parse({
    type: 'budget:estimate_committed',
    runId: 'estimated',
    timestamp: saved,
    sequenceNumber: 0,
    model: 'test-model',
    estimateMicrocents: 100,
    cumulativeConservativeMicrocents: 100,
  });
  client.db
    .insert(runEvents)
    .values({
      id: 'estimate-event',
      runId: 'estimated',
      seq: 0,
      eventType: conservative.type,
      payloadJson: JSON.stringify(conservative),
      ts: 1,
    })
    .run();
  client.db
    .insert(runEvents)
    .values({
      id: 'pending-event',
      runId: 'usage',
      seq: 1,
      eventType: pending.type,
      payloadJson: JSON.stringify(pending),
      ts: 1,
    })
    .run();
  client.db
    .insert(runLeases)
    .values({
      runId: 'leased',
      ownerId: 'other-process',
      generation: 1,
      expiresAt: now + 1,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  client.db.insert(runPins).values({ kind: 'run', ref: 'completed', pinnedAt: 1 }).run();
  const handle = `media://sha256-${'a'.repeat(64)}`;
  client.db
    .insert(mediaObjects)
    .values({
      id: 'media',
      handle,
      modality: 'image',
      mimeType: 'image/png',
      byteLength: 1,
      lastReferencedAt: 1,
      createdAt: 1,
    })
    .run();
  client.db
    .insert(mediaReferences)
    .values({ id: 'reference', handle, scopeKind: 'session', scopeId: 'chat', createdAt: 1 })
    .run();

  const store = maintenance(project, new Set(['held']));
  const preview = await store.prepare();
  expect(preview).toMatchObject({ sessionCount: 2, runCount: 1, excluded: 8 });
  const chat = createSessionStore(client.db);
  const history = createRunHistoryReader(client.db);
  const beforeCosts = chat.loadSessionCostBreakdown('chat');
  expect(chat.loadFull('chat')).toBeDefined();
  expect(history.loadRun('completed')?.totalCostMicrocents).toBe(60);
  const { archive, connectionVerified } = preview.publish();
  expect(connectionVerified).toBe(true);
  expect(chat.loadSession('chat')).toBeUndefined();
  expect(chat.loadSession('exported')).toBeUndefined();
  expect(chat.loadFull('chat')).toBeUndefined();
  expect(history.loadRun('completed')).toBeUndefined();
  expect(history.loadRun('leased')).toBeDefined();
  expect(history.loadRun('usage')).toBeDefined();
  expect(history.loadRun('estimated')).toBeDefined();
  expect(history.loadRun('other-run')).toBeDefined();
  expect(chat.loadSession('live-chat')).toBeDefined();
  expect(chat.loadSessionCostBreakdown('chat')).toEqual(beforeCosts);
  expect(client.db.select().from(runPins).all()).toHaveLength(1);
  expect(client.db.select().from(mediaReferences).all()).toHaveLength(1);
  expect(store.list()).toEqual([archive]);
  expect(maintenance(otherProject).list()).toEqual([]);
  expect(() => maintenance(otherProject).restore(archive)).toThrow('maintenance was refused');

  expect(store.restore(archive).archive).toEqual(archive);
  expect(chat.loadFull('chat')?.session.totalCostMicrocents).toBe(20);
  expect(chat.loadSession('exported')?.status).toBe('exported');
  expect(history.loadRun('completed')?.totalCostMicrocents).toBe(60);
  expect(store.list()).toEqual([]);
  const second = (await store.prepare()).publish().archive;
  expect(second.id).not.toBe(archive.id);
  expect(() => store.restore(archive)).toThrow('maintenance was refused');
  expect(store.restore(second).archive).toEqual(second);
});

it('refuses a stale selection and rolls back both record kinds after a publication failure', async () => {
  session('chat');
  run('run');
  const store = maintenance();
  const stale = await store.prepare();
  client.db.update(runs).set({ updatedAt: 42 }).where(eq(runs.id, 'run')).run();
  expect(() => stale.publish()).toThrow('maintenance was refused');
  expect(store.list()).toEqual([]);
  expect(client.db.select().from(agentSessions).get()?.deletedAt).toBeNull();
  expect(client.db.select().from(runs).get()?.deletedAt).toBeNull();

  const fresh = await store.prepare();
  client.sqlite.exec(`CREATE TEMP TRIGGER refuse_archive BEFORE UPDATE OF history_archive_id ON runs
    BEGIN SELECT RAISE(ABORT, 'fixture publication failure'); END`);
  expect(() => fresh.publish()).toThrow('fixture publication failure');
  expect(client.db.select().from(historyArchives).all()).toEqual([]);
  expect(client.db.select().from(agentSessions).get()?.deletedAt).toBeNull();
  expect(client.sqlite.pragma('locking_mode', { simple: true })).toBe('normal');
  client.sqlite.exec('DROP TRIGGER refuse_archive');
  expect((await store.prepare()).publish().archive).toMatchObject({ sessionCount: 1, runCount: 1 });
});

it('refuses to archive or restore while another live WAL connection has admitted reads', async () => {
  session('chat');
  const store = maintenance();
  const preview = await store.prepare();
  const other = createClient(client.path);
  try {
    expect(createSessionStore(other.db).loadSession('chat')).toBeDefined();
    expectBusy(() => preview.publish());
    expect(store.list()).toEqual([]);
  } finally {
    other.sqlite.close();
  }
  const { archive } = preview.publish();
  const next = createClient(client.path);
  try {
    expect(createSessionStore(next.db).loadSession('chat')).toBeUndefined();
    expectBusy(() => store.restore(archive));
  } finally {
    next.sqlite.close();
  }
  expect(store.restore(archive).archive).toEqual(archive);
});

it('holds history visible while a different process has the database open, then retries', async () => {
  session('chat');
  const store = maintenance();
  const preview = await store.prepare();
  const require = createRequire(import.meta.url);
  const child = spawn(
    process.execPath,
    [
      '-e',
      `
    const Database = require(process.argv[1]);
    const db = new Database(process.argv[2]);
    db.prepare('SELECT id FROM agent_sessions WHERE id = ?').get('chat');
    process.stdout.write('ready');
    process.stdin.once('data', () => { db.close(); process.stdin.unref(); });
  `,
      require.resolve('better-sqlite3'),
      client.path,
    ],
    { timeout: 5000 },
  );
  const closed = once(child, 'close');
  try {
    const result = await Promise.race([once(child.stdout, 'data'), closed]);
    expect(String(result[0])).toBe('ready');
    expectBusy(() => preview.publish());
    expect(createSessionStore(client.db).loadSession('chat')).toBeDefined();
  } finally {
    child.stdin.end('close');
    await closed;
  }
  expect(preview.publish().archive.sessionCount).toBe(1);
});

it.skipIf(process.platform === 'win32')(
  'refuses a preview after the database pathname is replaced',
  async () => {
    session('chat');
    const store = maintenance();
    const preview = await store.prepare();
    const moved = join(root, 'moved.db');
    renameSync(client.path, moved);
    try {
      writeFileSync(client.path, 'replacement');
      expect(() => preview.publish()).toThrow(HistoryArchiveError);
      await expect(store.prepare()).rejects.toThrow(HistoryArchiveError);
      await expect(maintenance().prepare()).rejects.toThrow(HistoryArchiveError);
    } finally {
      rmSync(client.path, { force: true });
      renameSync(moved, client.path);
    }
    expect(createSessionStore(client.db).loadSession('chat')).toBeDefined();
    expect(store.list()).toEqual([]);
  },
);

it('lets cancellation interrupt a paged preview before publication', async () => {
  run('run');
  const work = new AbortController();
  const loading = maintenance().prepare(work.signal);
  work.abort();
  await expect(loading).rejects.toThrow('aborted');
  expect(createRunHistoryReader(client.db).loadRun('run')).toBeDefined();
});

it('refuses nested previews and rechecks chat owners before publishing', async () => {
  session('chat');
  const held = new Set<string>();
  const store = createHistoryArchiveStore(client.db, project, {
    uuid: randomUUID,
    now: () => now,
    heldRuns: () => new Set(),
    heldSessions: () => held,
  });
  client.sqlite.exec('BEGIN');
  const nested = store.prepare();
  client.sqlite.exec('ROLLBACK');
  await expect(nested).rejects.toThrow(HistoryArchiveError);
  const preview = await store.prepare();
  held.add('chat');
  expect((await store.prepare()).sessionCount).toBe(0);
  expect(() => preview.publish()).toThrow(HistoryArchiveError);
  expect(createSessionStore(client.db).loadSession('chat')).toBeDefined();
  held.clear();
  expect((await store.prepare()).publish().archive.sessionCount).toBe(1);
});

it.skipIf(process.platform === 'win32')(
  'refuses maintenance when SQLite opens a different file from the lexical path',
  async () => {
    const east = join(root, 'east');
    const west = join(root, 'west');
    mkdirSync(east);
    mkdirSync(join(west, 'out'), { recursive: true });
    symlinkSync(join(west, 'out'), join(east, 'link'));
    const expected = createClient(join(east, 'fixture.db'));
    expected.sqlite.close();
    const other = createClient(`${east}/link/../fixture.db`);
    try {
      const store = createHistoryArchiveStore(other.db, project, {
        uuid: randomUUID,
        now: () => now,
        heldRuns: () => new Set(),
      });
      await expect(store.prepare()).rejects.toThrow(HistoryArchiveError);
    } finally {
      other.sqlite.close();
    }
  },
);
