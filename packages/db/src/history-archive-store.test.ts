import { migrateThrough } from '../test-support/migrate-through.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

import { RunEventSchema, type SessionStatus } from '@relavium/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createActiveContextStore, SessionActiveContextError } from './active-context.js';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createHistoryArchiveStore, HistoryArchiveError } from './history-archive-store.js';
import { createRunHistoryReader } from './run-history-store.js';
import {
  agentSessions,
  chatRemovals,
  historyArchives,
  mediaObjects,
  mediaReferences,
  runEffects,
  routeUnpricedGrants,
  runEvents,
  runLeases,
  routeSpendAttempts,
  runPins,
  runs,
  workflows,
  type NewRunRow,
} from './schema.js';
import { createWorkflowHistoryStore, createActivityHistoryStore } from './run-removal-store.js';
import { createRunPinStore } from './run-pins.js';
import { createChatHistoryStore, type HistoryControls } from './chat-history-store.js';
import { spendOwnerSha256, spendUsageSha256 } from './route-spend-store.js';
import { createRouteUnpricedStore } from './route-unpriced-store.js';
import { recordSessionActivity, listSessionActivity } from './session-activity.js';
import { createSessionStore } from './session-store.js';
import { SessionUnavailableError } from './session-visibility.js';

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

function run(id: string, overrides: Partial<NewRunRow> = {}, terminalSeq = 2): void {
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
  if ((overrides.status ?? 'completed') === 'completed') {
    const end = RunEventSchema.parse({
      runId: id,
      sequenceNumber: terminalSeq,
      timestamp: saved,
      type: 'run:completed',
      outputs: {},
      totalTokensUsed: { input: 0, output: 0 },
      totalCostMicrocents: 60,
      durationMs: 1,
    });
    client.db
      .insert(runEvents)
      .values({
        id: 'end-' + id,
        runId: id,
        seq: terminalSeq,
        eventType: end.type,
        payloadJson: JSON.stringify(end),
        ts: 2,
      })
      .run();
  }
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

function chats(held = new Set<string>()) {
  return createChatHistoryStore(client.db, project, {
    uuid: randomUUID,
    now: () => now,
    heldSessions: () => held,
    writerHeld: () => false,
  });
}

it('moves only reviewed chats across pages and restores current members individually', async () => {
  for (let i = 0; i < 13; i++) session('s' + String(i).padStart(2, '0'));
  session('other', 'ended', otherProject);
  session('busy', 'active');
  session('held');
  session('cost', 'ended', project, 1);
  session('unresolved');
  effect('session:unresolved:1');
  run('untouched');
  const history = chats(new Set(['held']));
  const first = history.list('move', { limit: 6 });
  if (!first.next) throw new Error('Missing next');
  const next = history.list('move', { cursor: first.next, limit: 6 });
  const a = first.rows.find((x) => !x.blocked),
    b = next.rows.find((x) => !x.blocked);
  if (!a || !b) throw new Error('Missing selection');
  const review = await history.prepare('move', [a, b]);
  expect(review.rows.map((x) => x.id)).toEqual([a.id, b.id]);
  expect(review.publish()).toMatchObject({ count: 2, connectionVerified: true });
  expect(() => review.publish()).toThrow();
  const sessions = createSessionStore(client.db);
  expect(sessions.loadFull(a.id)).toBeUndefined();
  expect(sessions.loadFull('other')).toBeDefined();
  const removed = history.list('restore').rows;
  const restoreA = removed.find((x) => x.id === a.id);
  const restoreB = removed.find((x) => x.id === b.id);
  if (!restoreA || !restoreB) throw new Error('Missing removal');
  const stale = await history.prepare('restore', [restoreA]);
  expect((await history.prepare('restore', [restoreA])).publish().count).toBe(1);
  expect(sessions.loadSession(a.id)?.totalCostMicrocents).toBe(20);
  const again = history.list('move').rows.find((x) => x.id === a.id);
  if (!again) throw new Error('Missing chat');
  (await history.prepare('move', [again])).publish();
  expect(() => stale.publish()).toThrow();
  await expect(history.prepare('restore', [restoreA])).rejects.toThrow();
  (await history.prepare('restore', [restoreB])).publish();
  expect(sessions.loadSession(a.id)).toBeUndefined();
  expect(sessions.loadSession(b.id)).toBeDefined();
  const all = await history.prepare('move', 'all');
  expect(all.rows).toHaveLength(12);
  expect(all.excluded).toEqual({ inUse: 2, unsettled: 2 });
  expect(all.publish().count).toBe(12);
  expect(
    sessions
      .listSessions()
      .map((x) => x.id)
      .sort(),
  ).toEqual(['busy', 'cost', 'held', 'other', 'unresolved']);
  expect(client.db.select().from(runs).get()?.deletedAt).toBeNull();
  expect(client.db.select().from(historyArchives).all()).toEqual([]);
});

it('invalidates the entire preview on cancellation, new work, contention or database mutation', async () => {
  session('a');
  session('b');
  const held = new Set<string>();
  const history = chats(held);
  const stop = new AbortController();
  const pending = history.prepare('move', 'all', stop.signal);
  stop.abort();
  await expect(pending).rejects.toThrow();
  const claim = await history.prepare('move', 'all');
  held.add('a');
  expect(() => claim.publish()).toThrow();
  held.clear();
  const review = await history.prepare('move', 'all');
  const peer = createClient(join(root, 'test.db'));
  try {
    peer.sqlite.exec('BEGIN IMMEDIATE');
    client.sqlite.pragma('busy_timeout = 872');
    expectBusy(() => review.publish());
    expect(client.sqlite.pragma('busy_timeout', { simple: true })).toBe(872);
    peer.sqlite.exec('ROLLBACK');
    expect(() => review.publish()).toThrow(HistoryArchiveError);
  } finally {
    peer.sqlite.close();
  }
  const changed = await history.prepare('move', 'all');
  effect('session:b:1');
  expect(() => changed.publish()).toThrow();
  expect(createSessionStore(client.db).listSessions()).toHaveLength(2);
});

it('permits idle and snapshot readers for each selective list and refreshes after the snapshot', async () => {
  session('chat');
  legacyWrite('chat', 'worker', 1);
  run('run');
  const peer = createClient(client.path);
  const idle = createClient(client.path);
  const visible = (connection: DbClient) => createSessionStore(connection.db).loadSession('chat');
  client.sqlite.pragma('busy_timeout = 924');
  try {
    peer.sqlite.exec('BEGIN');
    expect(visible(peer)).toBeDefined();
    expect(visible(idle)).toBeDefined();
    for (const history of [workflowHistory(), activityHistory(), chats()]) {
      const move = await history.prepare('move', 'all');
      expect(move.publish()).toEqual({ count: 1, connectionVerified: true });
      expect(history.list('move').rows).toHaveLength(0);
      expect(history.list('restore').rows).toHaveLength(1);
      expect(visible(peer)).toBeDefined();
      expect(visible(idle) === undefined).toBe(move.rows[0]?.id === 'chat');
      expect((await history.prepare('restore', 'all')).publish()).toEqual({
        count: 1,
        connectionVerified: true,
      });
      expect(history.list('move').rows).toHaveLength(1);
      expect(client.sqlite.pragma('locking_mode', { simple: true })).toBe('normal');
      expect(client.sqlite.pragma('busy_timeout', { simple: true })).toBe(924);
    }
    (await chats().prepare('move', 'all')).publish();
    expect(visible(peer)).toBeDefined();
    peer.sqlite.exec('COMMIT');
    expect(visible(peer)).toBeUndefined();
  } finally {
    peer.sqlite.close();
    idle.sqlite.close();
  }
});

it('rejects a peer commit between review and writer admission, even outside the selection', async () => {
  session('chat');
  client.sqlite.exec('CREATE TABLE unrelated(value INTEGER)');
  const review = await chats().prepare('move', 'all');
  const peer = createClient(client.path);
  try {
    peer.sqlite.exec('INSERT INTO unrelated VALUES(1)');
    expect(() => review.publish()).toThrow(HistoryArchiveError);
    expect(chats().list('move').rows).toHaveLength(1);
  } finally {
    peer.sqlite.close();
  }
});

it('never leaves partial membership or crosses the archive boundary', async () => {
  session('a');
  session('b');
  run('other');
  const history = chats();
  client.sqlite.exec(
    "CREATE TEMP TRIGGER refuse_move BEFORE UPDATE OF deleted_at ON agent_sessions WHEN OLD.id='b' BEGIN SELECT RAISE(ABORT,'fixture'); END",
  );
  const review = await history.prepare('move', 'all');
  expect(() => review.publish()).toThrow();
  expect(history.list('restore').rows).toEqual([]);
  expect(history.list('move').rows).toHaveLength(2);
  client.sqlite.exec('DROP TRIGGER refuse_move');
  const first = history.list('move').rows.find((x) => x.id === 'a');
  if (!first) throw new Error('Missing row');
  (await history.prepare('move', [first])).publish();
  const archive = createHistoryArchiveStore(client.db, project, {
    uuid: randomUUID,
    now: () => now,
    heldRuns: () => new Set(),
  });
  (await archive.prepare()).publish();
  expect(history.list('restore').rows.map((x) => x.id)).toEqual(['a']);
  const savedArchive = archive.list()[0];
  if (!savedArchive) throw new Error('No archive');
  archive.restore(savedArchive);
  expect(createSessionStore(client.db).loadFull('a')).toBeUndefined();
  expect(createSessionStore(client.db).loadFull('b')).toBeDefined();
});

it('bounds a large all-chats review, pages ties and never publishes an interrupted selection', async () => {
  client.sqlite.exec('BEGIN');
  try {
    const insert = client.sqlite.prepare(
      "INSERT INTO agent_sessions(id,agent_slug,working_dir,context_json,status,created_at,updated_at) VALUES (?, 'test', ?, ?, 'ended',1,1)",
    );
    const metadata = client.sqlite.prepare('INSERT INTO session_names(session_id) VALUES (?)');
    const acknowledge = client.sqlite.prepare(
      'UPDATE agent_sessions SET usage_ack_revision=usage_mutation_revision WHERE id=?',
    );
    for (let i = 0; i < 1001; i++) {
      const id = 'chat-' + String(i).padStart(4, '0');
      insert.run(id, project, JSON.stringify({ workingDir: project, fsScopeTier: 'sandboxed' }));
      metadata.run(id);
      acknowledge.run(id);
    }
    client.sqlite.exec('COMMIT');
  } catch (error) {
    client.sqlite.exec('ROLLBACK');
    throw error;
  }
  const history = chats();
  const stop = new AbortController();
  const preview = history.prepare('move', 'all', stop.signal);
  setImmediate(() => stop.abort());
  await expect(preview).rejects.toThrow();
  expect(createSessionStore(client.db).countSessions({ workingDir: project })).toBe(1001);
  const review = await history.prepare('move', 'all');
  expect(review.rows).toHaveLength(1001);
  expect(review.rows[0]?.id).toBe('chat-1000');
  expect(review.rows.at(-1)?.id).toBe('chat-0000');
  expect(review.publish().count).toBe(1001);
  expect(createSessionStore(client.db).countSessions({ workingDir: project })).toBe(0);
  expect((await history.prepare('restore', 'all')).publish().count).toBe(1001);
  expect(createSessionStore(client.db).countSessions({ workingDir: project })).toBe(1001);
  // The last owner in archive ID order is in a separate settlement batch.
  effect('session:chat-1000:1');
  expect(await maintenance().prepare()).toMatchObject({ sessionCount: 1000, excluded: 1 });
});

it('reviews exact IDs only and makes no folder-wide exclusion claim for a partial selection', async () => {
  for (const id of ['a', 'b', 'c', 'd']) session(id);
  session('held', 'active');
  const seen: string[] = [];
  const store = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => now,
    writerHeld: (id) => {
      seen.push(id);
      return false;
    },
  });
  const list = store.list('move').rows;
  const selected = list.filter((x) => x.id === 'd' || x.id === 'a');
  seen.length = 0;
  const review = await store.prepare('move', selected);
  expect([...seen].sort()).toEqual(['a', 'd']);
  expect(review).toMatchObject({ selectedOnly: true, excluded: { inUse: 0, unsettled: 0 } });
  expect(review.publish().count).toBe(2);
  expect([...new Set(seen)].sort()).toEqual(['a', 'd']);
  const all = await store.prepare('move', 'all');
  expect(all).not.toHaveProperty('selectedOnly');
  expect(all.excluded).toEqual({ inUse: 1, unsettled: 0 });
});

it('rejects nested, read-only and interrupted reviews before any change', async () => {
  session('a');
  const store = chats();
  client.sqlite.exec('BEGIN');
  const nested = store.prepare('move', 'all');
  client.sqlite.exec('ROLLBACK');
  await expect(nested).rejects.toThrow(HistoryArchiveError);
  client.sqlite.pragma('query_only=ON');
  try {
    await expect(store.prepare('move', 'all')).rejects.toThrow(HistoryArchiveError);
  } finally {
    client.sqlite.pragma('query_only=OFF');
  }
  const stop = new AbortController();
  let interrupt = false;
  const cancellable = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => now,
    writerHeld: () => {
      if (interrupt) stop.abort();
      return false;
    },
  });
  const preview = await cancellable.prepare('move', 'all', stop.signal);
  interrupt = true;
  expect(() => preview.publish()).toThrow(HistoryArchiveError);
  expect(store.list('move').rows).toHaveLength(1);
  expect(client.db.select().from(chatRemovals).all()).toEqual([]);
});

it('validates the same authoritative project as the direct session reader', async () => {
  session('corrupt');
  const ambiguous =
    '{"workingDir":"/fixture/project","workingDir":"/fixture/other","fsScopeTier":"sandboxed"}';
  client.sqlite
    .prepare('UPDATE agent_sessions SET context_json=? WHERE id=?')
    .run(ambiguous, 'corrupt');
  client.sqlite.exec('UPDATE agent_sessions SET usage_ack_revision=usage_mutation_revision');
  expect(createSessionStore(client.db).loadSession('corrupt')?.context.workingDir).toBe(
    otherProject,
  );
  await expect(chats().prepare('move', 'all')).rejects.toThrow(HistoryArchiveError);
});

it('excludes only the owner of unreadable terminal evidence', async () => {
  run('healthy');
  run('broken');
  client.db.update(runEvents).set({ payloadJson: '{' }).where(eq(runEvents.runId, 'broken')).run();
  const review = await maintenance().prepare();
  expect(review).toMatchObject({ runCount: 1, excluded: 1 });
  const { archive } = review.publish();
  expect(
    client.db
      .select()
      .from(runs)
      .where(eq(runs.historyArchiveId, archive.id))
      .all()
      .map((row) => row.id),
  ).toEqual(['healthy']);
});

it('clears all previous attribution when a standalone invocation reclaims a released grant', () => {
  const grants = createRouteUnpricedStore(client.db);
  const base = {
    grantSha256: 'a'.repeat(64),
    routeKey: 'b'.repeat(64),
    provider: 'test',
    route: 'test',
    model: 'test',
    maxInputTokens: 1,
    maxOutputTokens: 1,
    expiresAt: now + 1,
    claimedAt: now,
  };
  expect(
    grants.claim({
      ...base,
      invocationId: 'first',
      ownerScopeSha256: 'c'.repeat(64),
      parentSessionScopeSha256: 'd'.repeat(64),
      runNodeId: 'node',
    }),
  ).toBe(true);
  expect(grants.close(base.grantSha256, 'first', 'released')).toBe(true);
  expect(grants.claim({ ...base, invocationId: 'next' })).toBe(true);
  expect(client.db.select().from(routeUnpricedGrants).get()).toMatchObject({
    invocationId: 'next',
    ownerScopeSha256: null,
    parentSessionScopeSha256: null,
    runNodeId: null,
  });
});

it('keeps an unpriced charge with its owner throughout claim and settlement', async () => {
  session('owner');
  session('other');
  const grants = createRouteUnpricedStore(client.db);
  const owner = {
    grantSha256: 'a'.repeat(64),
    invocationId: 'invocation',
    routeKey: 'b'.repeat(64),
    provider: 'test',
    route: 'test',
    model: 'test',
    maxInputTokens: 1,
    maxOutputTokens: 1,
    expiresAt: now + 1,
    claimedAt: now,
    ownerScopeSha256: spendOwnerSha256({ kind: 'session', id: 'owner' }),
  };
  expect(grants.claim(owner)).toBe(true);
  const archive = maintenance();
  expect(await archive.prepare()).toMatchObject({ sessionCount: 1, excluded: 1 });
  const store = chats();
  const review = await store.prepare('move', 'all');
  expect(review.rows.map((x) => x.id)).toEqual(['other']);
  expect(review.excluded.unsettled).toBe(1);
  expect(grants.close(owner.grantSha256, owner.invocationId, 'uncertain')).toBe(true);
  expect(() => review.publish()).toThrow(HistoryArchiveError);
  expect((await store.prepare('move', 'all')).publish().count).toBe(1);
  expect((await store.prepare('restore', 'all')).publish().count).toBe(1);
  expect(store.list('move').rows.find((row) => row.id === 'owner')?.blocked).toBe('unsettled');
  const saved = (await archive.prepare()).publish().archive;
  expect(saved.sessionCount).toBe(1);
  expect(createSessionStore(client.db).loadSession('owner')).toBeDefined();
  archive.restore(saved);
  expect(grants.claim(owner)).toBe(false);
});

it('refuses an archive restore that would revive a chat with removal evidence', async () => {
  session('a');
  run('run');
  const store = maintenance();
  const { archive } = (await store.prepare()).publish();
  client.db
    .insert(chatRemovals)
    .values({ sessionId: 'a', operationId: 'move', removedAt: now, workingDir: project })
    .run();
  expect(() => store.restore(archive)).toThrow(HistoryArchiveError);
  expect(createSessionStore(client.db).loadSession('a')).toBeUndefined();
  expect(client.db.select().from(runs).get()?.historyArchiveId).toBe(archive.id);
  expect(store.list()).toEqual([archive]);
});

it('orders Deleted chats by removal time with a distinct cursor while keeping the chat timestamp', async () => {
  session('a');
  session('b');
  session('c');
  let at = now;
  const store = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => at,
    writerHeld: () => false,
  });
  const visible = store.list('move', { limit: 1 });
  if (!visible.next) throw new Error('Missing visible cursor');
  (await store.prepare('move', visible.rows)).publish();
  at++;
  (await store.prepare('move', 'all')).publish();
  const page = store.list('restore', { limit: 1 });
  expect(page.rows.map((row) => row.id)).toEqual(['b']);
  expect(page.rows[0]?.updatedAt).toBe(new Date(saved).getTime());
  expect(page.next).toEqual({ removedAt: at, id: 'b' });
  if (!page.next) throw new Error('Missing removal cursor');
  const visibleCursor = visible.next;
  const removedCursor = page.next;
  expect(() => store.list('restore', { cursor: visibleCursor })).toThrow(HistoryArchiveError);
  expect(() => store.list('move', { cursor: removedCursor })).toThrow(HistoryArchiveError);
  expect(store.list('restore', { cursor: page.next }).rows.map((row) => row.id)).toEqual([
    'a',
    'c',
  ]);
});

it('rechecks selected writers and folder-wide exclusions before visibility changes', async () => {
  session('saved');
  session('held');
  const external = new Set(['held']);
  const store = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => now,
    writerHeld: (id) => external.has(id),
  });
  const preview = await store.prepare('move', 'all');
  expect(preview.excluded.inUse).toBe(1);
  external.clear();
  expect(() => preview.publish()).toThrow(HistoryArchiveError);
  const all = await store.prepare('move', 'all');
  external.add('saved');
  expect(() => all.publish()).toThrow(HistoryArchiveError);
  expect(store.list('move').rows).toHaveLength(2);
});

it('restores a withheld name beside a visible one without relaxing filtered or damaged reads', async () => {
  session('a');
  session('b');
  const name = client.sqlite.prepare(
    "UPDATE session_names SET revision=1,source='user',value=?,comparison=? WHERE session_id=?",
  );
  const hidden = 'Check password=synthetic-fixture';
  const ordinary = 'Check queue';
  name.run(hidden, hidden, 'a');
  name.run(ordinary, ordinary, 'b');
  const previous = chats();
  expect((await previous.prepare('move', 'all')).publish().count).toBe(2);
  const history = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => now,
    writerHeld: () => false,
    acceptTitle: (value) => value !== hidden,
    withholdRejectedTitle: true,
  });
  const page = history.list('restore');
  expect(page.rows).toHaveLength(2);
  expect(page.rows.find((row) => row.id === 'a')).not.toHaveProperty('title');
  expect(page.rows.find((row) => row.id === 'b')?.title).toBe(ordinary);
  expect(JSON.stringify(page)).not.toContain('synthetic');
  expect(history.list('restore', { query: 'password' })).toEqual({ rows: [] });
  const matches = history.list('restore', { query: 'Check', limit: 1 });
  expect(matches.rows.map((row) => row.id)).toEqual(['b']);
  expect(matches.next).toBeUndefined();
  const stale = await history.prepare('restore', 'all');
  expect(JSON.stringify(stale.rows)).not.toContain('synthetic');
  name.run(hidden, 'Different', 'a');
  expect(() => stale.publish()).toThrow(HistoryArchiveError);
  expect(() => history.list('restore')).toThrow(HistoryArchiveError);
  await expect(history.prepare('restore', 'all')).rejects.toThrow(HistoryArchiveError);
  name.run(hidden, hidden, 'a');
  const reviewed = await history.prepare('restore', page.rows);
  expect(reviewed.publish().count).toBe(2);
  expect(JSON.stringify(history.list('move'))).not.toContain('synthetic');
  expect((await history.prepare('move', 'all')).publish().count).toBe(2);
  expect((await history.prepare('restore', 'all')).publish().count).toBe(2);
});

it('refuses an undisplayable or noncanonical name before it enters a filtered page', async () => {
  session('a');
  const name = client.sqlite.prepare(
    "UPDATE session_names SET revision=1,source='user',value=?,comparison=? WHERE session_id='a'",
  );
  name.run('Hidden', 'Hidden');
  const store = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => now,
    writerHeld: () => false,
    acceptTitle: () => false,
  });
  expect(() => store.list('move', { query: 'Hidden' })).toThrow(HistoryArchiveError);
  await expect(store.prepare('move', 'all')).rejects.toThrow(HistoryArchiveError);
  name.run('e\u0301', 'é');
  expect(() => chats().list('move')).toThrow(HistoryArchiveError);
});

it('confirms a single durable removal across process death and recovers only a reviewed member', async () => {
  session('a');
  session('b');
  const path = client.path;
  client.sqlite.close();
  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { randomUUID } from 'node:crypto';
      const {createClient,createChatHistoryStore}=await import(process.argv[1]);
      const client=createClient(process.argv[2]);
      const store=createChatHistoryStore(client.db,process.argv[3],{
        heldSessions:()=>new Set(),uuid:randomUUID,now:Date.now,writerHeld:()=>false,
      });
      const preview=await store.prepare('move','all');
      const receipt=preview.publish();
      process.stdin.resume();
      process.stdout.write(String(receipt.count));
    `,
      new URL('../dist/index.js', import.meta.url).href,
      path,
      project,
    ],
    { timeout: 10000 },
  );
  const closed = once(child, 'close');
  try {
    const result = await Promise.race([once(child.stdout, 'data'), closed]);
    expect(String(result[0])).toBe('2');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
    client = createClient(path);
  }
  if (process.platform !== 'win32') expect(child.signalCode).toBe('SIGKILL');
  const membership = client.db.select().from(chatRemovals).all();
  expect(membership).toHaveLength(2);
  expect(new Set(membership.map((row) => row.operationId)).size).toBe(1);
  const store = chats();
  expect(store.list('move').rows).toEqual([]);
  const deleted = store.list('restore').rows;
  const [first] = deleted;
  if (!first) throw new Error('Missing removed member');
  expect((await store.prepare('restore', [first])).publish().count).toBe(1);
  expect(store.list('restore').rows).toEqual(deleted.slice(1));
  await expect(store.prepare('restore', [first])).rejects.toThrow(HistoryArchiveError);
  expect(createSessionStore(client.db).loadSession(first.id)?.totalCostMicrocents).toBe(20);
}, 15000);

it('keeps unresolved exclusions stable when an external writer arrives during review', async () => {
  session('settled');
  session('cost', 'ended', project, 1);
  const writers = new Set<string>();
  const store = createChatHistoryStore(client.db, project, {
    heldSessions: () => new Set(),
    uuid: randomUUID,
    now: () => now,
    writerHeld: (id) => writers.has(id),
  });
  const before = await store.prepare('move', 'all');
  writers.add('cost');
  const after = await store.prepare('move', 'all');
  expect(before.excluded).toEqual({ inUse: 0, unsettled: 1 });
  expect(after.excluded).toEqual(before.excluded);
  expect(before.publish().count).toBe(1);
  expect(store.list('move').rows).toMatchObject([{ id: 'cost', blocked: 'unsettled' }]);
});

it('rolls back earlier batches if a later removal record was silently skipped', async () => {
  // Tied timestamps put 'a' alone in the final batch.
  session('a');
  for (let i = 0; i < 100; i++) session('b' + String(i));
  client.sqlite.exec(
    "CREATE TEMP TRIGGER skip_member BEFORE INSERT ON chat_removals WHEN NEW.session_id='a' BEGIN SELECT RAISE(IGNORE); END",
  );
  const store = chats();
  const preview = await store.prepare('move', 'all');
  expect(preview.rows.at(-1)?.id).toBe('a');
  expect(() => preview.publish()).toThrow(HistoryArchiveError);
  expect(createSessionStore(client.db).countSessions({ workingDir: project })).toBe(101);
  expect(client.db.select().from(chatRemovals).all()).toEqual([]);
});

it.each(['move', 'restore'] as const)(
  'does not publish a filtered %s cursor from an invalid matching lookahead',
  async (action) => {
    for (let i = 0; i < 7; i++) session('s' + String(i));
    const store = chats();
    if (action === 'restore') (await store.prepare('move', 'all')).publish();
    client.sqlite.exec(
      "UPDATE session_names SET revision=1,source='user',value='Match',comparison='Match'",
    );
    const options = { query: 'Match', limit: 6 };
    expect(store.list(action, options).next?.id).toBe('s1');
    client.sqlite.exec("UPDATE session_names SET value='Other' WHERE session_id='s0'");
    expect(() => store.list(action, options)).toThrow(HistoryArchiveError);
  },
);

it.each([true, false])('refuses inconsistent fixed metadata (local label %s)', async (named) => {
  session('a');
  client.sqlite.exec(
    "UPDATE agent_sessions SET title='Old'; UPDATE session_names SET seed='fixed'",
  );
  if (named)
    client.sqlite.exec(
      "UPDATE session_names SET revision=1,source='local',value='Other',comparison='Other'",
    );
  expect(createSessionStore(client.db).listSessionPage().sessions[0]?.title).toBeUndefined();
  await expect(chats().prepare('move', 'all')).rejects.toThrow(HistoryArchiveError);
});
it('refuses a local name on an undecided seed even if its display spelling is valid', async () => {
  session('a');
  // Simulate a damaged row written before the storage guard.
  client.sqlite.exec('DROP TRIGGER session_names_shape_update');
  client.sqlite.exec(
    "UPDATE session_names SET revision=1,source='local',value='Match',comparison='Match'",
  );
  expect(createSessionStore(client.db).listSessionPage().sessions[0]?.title).toBeUndefined();
  const store = chats();
  expect(() => store.list('move', { query: 'Match' })).toThrow(HistoryArchiveError);
  await expect(store.prepare('move', 'all')).rejects.toThrow(HistoryArchiveError);
});

it.each(['move', 'archive'] as const)(
  'rejects stale idle context writes after %s and restores the original skills',
  async (action) => {
    const sessionId = 'saved';
    session(sessionId);
    const context = createActiveContextStore(client.db);
    const original = {
      kind: 'skill',
      relPath: 'before',
      rootKey: 'a'.repeat(64),
      sha256: 'b'.repeat(64),
      realDigest: 'c'.repeat(64),
      state: 'active',
      activatedSeq: 0,
      activatedOrdinal: 0,
    } as const;
    context.commitIdle({ sessionId, expected: [], next: [original] });
    const stale = () =>
      context.commitIdle({ sessionId, expected: [], next: [{ ...original, relPath: 'after' }] });
    expect(stale).toThrow(SessionActiveContextError);
    const store = chats();
    const archive = maintenance();
    const batch = action === 'archive' ? (await archive.prepare()).publish().archive : undefined;
    if (!batch) (await store.prepare('move', 'all')).publish();
    expect(context.load(sessionId)).toEqual([]);
    expect(stale).toThrow(SessionActiveContextError);
    if (batch) archive.restore(batch);
    else (await store.prepare('restore', 'all')).publish();
    expect(context.load(sessionId)).toEqual([original]);
  },
);

it.each(['move', 'archive'] as const)(
  'refuses stale flushes, appends and activity writes after %s',
  async (action) => {
    const sessionId = 'stale';
    session(sessionId);
    session('other');
    const sessions = createSessionStore(client.db);
    const cached = sessions.loadSession(sessionId);
    if (!cached) throw new Error('No fixture');
    const activity = {
      sessionId,
      kind: 'worker' as const,
      refId: 'before',
      status: 'done',
      payloadJson: '{}',
      createdAt: 1,
      updatedAt: 1,
    };
    recordSessionActivity(client.db, activity);
    const archive = maintenance();
    const history = chats();
    const batch = action === 'archive' ? (await archive.prepare()).publish().archive : undefined;
    if (!batch) (await history.prepare('move', 'all')).publish();
    const stale = { ...cached, status: 'active' as const };
    const message = {
      id: 'hidden-0',
      sessionId,
      role: 'user' as const,
      sequenceNumber: 0,
      timestamp: saved,
      content: [{ type: 'text' as const, text: 'invisible' }],
    };
    expect(() =>
      sessions.recordSessionConservativeCommitment({
        id: 'late-hold',
        model: 'test',
        sessionId,
        estimateMicrocents: 400,
        ts: now,
      }),
    ).toThrow(SessionUnavailableError);
    expect(() => sessions.releaseSessionConservativeCommitments(sessionId, now)).toThrow(
      SessionUnavailableError,
    );
    expect(sessions.loadSessionCosts(sessionId)).toEqual([]);
    expect(() => sessions.updateSession(stale)).toThrow();
    expect(() => sessions.writeTurn({ messages: [], session: stale })).toThrow();
    expect(() => sessions.appendMessage(message)).toThrow();
    expect(() => sessions.writeTurn({ messages: [{ message }] })).toThrow();
    expect(() =>
      recordSessionActivity(
        client.db,
        { ...activity, refId: 'after', createdAt: 2, updatedAt: 2 },
        1,
      ),
    ).toThrow();
    if (batch) archive.restore(batch);
    else (await history.prepare('restore', 'all')).publish();
    expect(sessions.loadSession(sessionId)).toEqual(cached);
    expect(sessions.loadMessages(sessionId)).toEqual([]);
    expect(listSessionActivity(client.db, sessionId).map((entry) => entry.refId)).toEqual([
      'before',
    ]);
  },
);

const workflowHistory = (held = new Set<string>()) =>
  createWorkflowHistoryStore(client.db, project, {
    uuid: randomUUID,
    now: () => now,
    heldRuns: () => held,
  });
function activityHistory(held = new Set<string>(), writers = new Set<string>()) {
  return createActivityHistoryStore(client.db, project, {
    uuid: randomUUID,
    now: () => now,
    heldSessions: () => held,
    writerHeld: (id) => writers.has(id),
    consistentWorkers: () => true,
    inspect: (r) => (r.payloadJson === '{}' ? r.refId : undefined),
  });
}

it('moves exact cross-page workflow selections, preserving durable runs, events and pins', async () => {
  for (const id of ['a', 'b', 'c']) run(id);
  run('other', { projectRoot: otherProject });
  run('paused', { status: 'paused' });
  client.db
    .insert(runPins)
    .values([
      { kind: 'run', ref: 'b', pinnedAt: 1 },
      { kind: 'run', ref: 'missing', pinnedAt: 2 },
    ])
    .run();
  const pins = createRunPinStore(client.db);
  const visible = () => pins.listPins({ excludeArchivedRuns: true }).map((x) => x.ref);
  const history = workflowHistory();
  const first = history.list('move', { limit: 2 });
  expect(first.rows.map((r) => r.id)).toEqual(['paused', 'c']);
  expect(first.rows[0]?.blocked).toBe('inUse');
  if (!first.next) throw new Error('Missing cursor');
  const second = history.list('move', { limit: 2, cursor: first.next });
  expect(second.rows.map((r) => r.id)).toEqual(['b', 'a']);
  const chosen = [...first.rows.slice(1), ...second.rows.slice(0, 1)];
  const review = await history.prepare('move', chosen);
  expect(review.publish().count).toBe(2);
  expect(() => review.publish()).toThrow();
  expect(visible()).toEqual(['missing']);
  // Older Homes can list an orphan pin. The stored pin and timestamp survive.
  expect(pins.listPins().map((row) => row.ref)).toEqual(['missing', 'b']);
  const reader = createRunHistoryReader(client.db);
  expect(reader.loadRun('b')).toBeUndefined();
  expect(reader.loadRun('other')).toBeDefined();
  expect(client.db.select().from(runEvents).all()).toHaveLength(4);
  const archive = maintenance();
  const saved = (await archive.prepare()).publish().archive;
  expect(saved.runCount).toBe(1);
  const removed = history.list('restore', { limit: 1 });
  expect(removed.rows.map((row) => row.id)).toEqual(['c']);
  if (!removed.next) throw new Error('Missing removed cursor');
  const removedCursor = removed.next;
  expect(() => history.list('move', { cursor: removedCursor })).toThrow();
  const b = history.list('restore', { cursor: removed.next }).rows;
  expect((await history.prepare('restore', b)).publish().count).toBe(1);
  expect(visible()).toEqual(['missing', 'b']);
  expect(reader.loadRun('b')).toBeDefined();
  archive.restore(saved);
  expect(reader.loadRun('c')).toBeUndefined();
  expect(history.list('restore').rows.map((row) => row.id)).toEqual(['c']);
  await expect(history.prepare('move', chosen)).rejects.toThrow();
});

it('keeps missing terminal, held, effects and outstanding route grants out of both workflow operations', async () => {
  for (const id of ['missing', 'held', 'pending', 'grant', 'ok']) run(id);
  client.db.delete(runEvents).where(eq(runEvents.runId, 'missing')).run();
  effect('run:pending:node');
  expect(
    createRouteUnpricedStore(client.db).claim({
      grantSha256: 'a'.repeat(64),
      invocationId: 'workflow-grant',
      routeKey: 'b'.repeat(64),
      provider: 'test',
      route: 'test',
      model: 'test',
      maxInputTokens: 1,
      maxOutputTokens: 1,
      expiresAt: now + 1,
      claimedAt: now,
      ownerScopeSha256: spendOwnerSha256({ kind: 'run', id: 'grant' }),
    }),
  ).toBe(true);
  const held = new Set(['held']);
  const store = workflowHistory(held);
  expect(
    store
      .list('move')
      .rows.filter((row) => !row.blocked)
      .map((row) => row.id),
  ).toEqual(['ok']);
  const all = await store.prepare('move', 'all');
  expect(all.excluded).toEqual({ inUse: 1, unsettled: 3 });
  expect(await maintenance(project, held).prepare()).toMatchObject({ runCount: 1, excluded: 4 });
  held.add('ok');
  expect(() => all.publish()).toThrow();
  expect(store.list('restore').rows).toHaveLength(0);
});

function legacyWrite(
  sessionId: string,
  ref: string,
  createdAt: number,
  kind = 'worker',
  id = sessionId + '-' + ref,
) {
  client.sqlite
    .prepare(
      'INSERT INTO session_activity(id,session_id,kind,ref_id,status,payload_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
    )
    .run(id, sessionId, kind, ref, 'completed', '{}', createdAt, createdAt);
}
it('moves only the selected worker and inline summaries and needs the original visible chat for recovery', async () => {
  session('owner');
  session('other', 'ended', otherProject);
  legacyWrite('owner', 'one', 1);
  legacyWrite('owner', 'two', 2, 'inline_workflow');
  legacyWrite('owner', 'three', 3);
  legacyWrite('other', 'one', 3);
  const before = listSessionActivity(client.db, 'owner');
  const writers = new Set<string>();
  const activities = activityHistory(new Set(), writers);
  const all = activities.list('move').rows;
  expect(all.map((r) => r.title)).toEqual(['three', 'two', 'one']);
  expect(JSON.stringify(all)).not.toContain('payloadJson');
  const guarded = await activities.prepare('move', all.slice(1));
  writers.add('owner');
  expect(() => guarded.publish()).toThrow();
  expect(activities.list('move').rows.every((r) => r.blocked === 'inUse')).toBe(true);
  writers.clear();
  expect((await activities.prepare('move', all.slice(1))).publish().count).toBe(2);
  expect(listSessionActivity(client.db, 'owner')).toEqual(before.slice(0, 1));
  expect(listSessionActivity(client.db, 'other')).toHaveLength(1);
  const chatsStore = chats();
  (await chatsStore.prepare('move', 'all')).publish();
  expect(activities.list('restore').rows).toEqual([]);
  (await chatsStore.prepare('restore', 'all')).publish();
  expect((await activities.prepare('restore', 'all')).publish().count).toBe(2);
  expect(listSessionActivity(client.db, 'owner')).toEqual(before);
});

it('shares the 32 summary limit with earlier writers and refuses duplicate removed identities', async () => {
  session('owner');
  for (let n = 1; n <= 32; n++) legacyWrite('owner', String(n), n);
  const history = activityHistory();
  (await history.prepare('move', 'all')).publish();
  expect(listSessionActivity(client.db, 'owner')).toHaveLength(0);
  expect(() => legacyWrite('owner', '1', 33, 'worker', 'different')).toThrow();
  expect(() => legacyWrite('owner', 'different', 33, 'worker', 'owner-1')).toThrow();
  legacyWrite('owner', 'new', 33);
  const restore = history.list('restore', { limit: 32 });
  expect(restore.rows).toHaveLength(31);
  expect(restore.rows.map((row) => row.title)).not.toContain('1');
  expect((await history.prepare('restore', 'all')).publish().count).toBe(31);
  expect(listSessionActivity(client.db, 'owner')).toHaveLength(32);
});

it('refuses a late change and rolls back every activity batch on a late storage failure', async () => {
  session('owner');
  for (let i = 0; i < 12; i++) legacyWrite('owner', String(i), i + 1);
  const history = activityHistory();
  const stale = await history.prepare('move', 'all');
  legacyWrite('owner', 'new', 14);
  expect(() => stale.publish()).toThrow();
  client.sqlite.exec(
    "CREATE TRIGGER test_stop BEFORE INSERT ON removed_session_activity WHEN NEW.ref_id='0' BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  const next = await history.prepare('move', 'all');
  expect(() => next.publish()).toThrow();
  expect(history.list('restore').rows).toHaveLength(0);
  expect(listSessionActivity(client.db, 'owner')).toHaveLength(13);
});

const ledgerInvocation = {
  round: 1,
  chainAttempt: 1,
  ordinal: 1,
  producerId: 'fixture',
  dispatchId: 'ledger',
};

function recordCharge(
  id: string,
  realized: number,
  state: 'settled' | 'reserved' | 'wrong-scale' = 'settled',
  route: { model: string; runNodeId?: string } = { model: 'test' },
) {
  client.db
    .insert(routeSpendAttempts)
    .values({
      invocationId: id,
      ownerScopeSha256: spendOwnerSha256({ kind: 'run', id }),
      usageSha256: spendUsageSha256(ledgerInvocation),
      provider: 'test',
      route: 'test',
      ...route,
      unit: 'USD',
      scale: state === 'wrong-scale' ? 7 : 8,
      billingScopeSha256: 'a'.repeat(64),
      basisSha256: 'b'.repeat(64),
      basisJson: '{}',
      reserved: Math.max(1, realized),
      createdAt: 1,
      ...(state === 'reserved'
        ? { status: 'reserved' as const }
        : {
            status: 'settled' as const,
            dispatchAt: 1,
            finishedAt: 2,
            realized,
            outcomeJson: '{}',
          }),
    })
    .run();
}

function ledgerRow(runId: string, seq: number, fields: Readonly<Record<string, unknown>>) {
  const event = RunEventSchema.parse({ ...fields, runId, timestamp: saved, sequenceNumber: seq });
  client.db
    .insert(runEvents)
    .values({
      id: 'ledger-' + runId + '-' + seq,
      runId,
      seq,
      eventType: event.type,
      payloadJson: JSON.stringify(event),
      ts: 1,
    })
    .run();
}

function ledgerPayment(cost: number) {
  return {
    type: 'cost:attempt_settled',
    nodeId: 'test',
    model: 'test',
    invocation: ledgerInvocation,
    attemptNumber: 1,
    inputTokens: 1,
    outputTokens: 1,
    costMicrocents: cost,
    cumulativeCostMicrocents: cost,
    priced: true,
  };
}

it('requires the exact realized USD ledger event even at zero before removal or archive', async () => {
  for (const id of ['match', 'mismatch', 'missing', 'reserved', 'wrong-scale']) {
    run(id);
    recordCharge(id, 0, id === 'reserved' || id === 'wrong-scale' ? id : 'settled');
    if (id !== 'missing') ledgerRow(id, 1, ledgerPayment(id === 'mismatch' ? 1 : 0));
  }
  const store = workflowHistory();
  await expect(
    store.prepare(
      'move',
      store.list('move').rows.filter((r) => r.id === 'mismatch'),
    ),
  ).rejects.toMatchObject({ code: 'unsettled', unsettledPositions: [0] });
  const selection = store
    .list('move')
    .rows.filter((r) => ['missing', 'match', 'mismatch'].includes(r.id));
  await expect(store.prepare('move', selection)).rejects.toMatchObject({
    code: 'unsettled',
    unsettledPositions: selection.flatMap((row, i) => (row.id === 'match' ? [] : [i])),
  });
  expect((await store.prepare('move', 'all')).rows.map((r) => r.id)).toEqual(['match']);
  expect(await maintenance().prepare()).toMatchObject({ runCount: 1, excluded: 4 });
});

it('requires an accepted owner receipt for the route charge across mismatched rows', async () => {
  const owner = { nodeId: 'test', model: 'test', invocation: ledgerInvocation };
  const final = { ...owner, type: 'cost:usage_disposition' };
  const paid = ledgerPayment(60);
  const crossed = { ...paid, nodeId: 'sibling' };
  const cancelled = { ...final, disposition: { kind: 'not_invoked', reason: 'cancelled' } };
  const incomplete = {
    ...final,
    disposition: { kind: 'incomplete', evidence: { kind: 'missing', reason: 'interrupted' } },
  };
  // Every opening is closed. Only the last owner has a valid receipt matching the route amount.
  const cases = {
    cancelled: [crossed, cancelled],
    incomplete: [crossed, incomplete],
    underpaid: [crossed, ledgerPayment(0)],
    wrongModel: [{ ...paid, model: 'other' }, cancelled],
    stale: [cancelled, paid],
    recovered: [crossed, paid],
  };
  for (const [id, rows] of Object.entries(cases)) {
    run(id, {}, 4);
    recordCharge(id, 60);
    ledgerRow(id, 0, { type: 'cost:coverage_started', basis: 'complete' });
    ledgerRow(id, 1, { type: 'cost:usage_pending', ...owner });
    rows.forEach((row, index) => ledgerRow(id, index + 2, row));
  }
  const store = workflowHistory();
  expect((await store.prepare('move', 'all')).rows.map((row) => row.id)).toEqual(['recovered']);
  expect(await maintenance().prepare()).toMatchObject({ runCount: 1, excluded: 5 });
});

it('keeps a modern route charge until its exact node and model settle after opening', async () => {
  const owner = { nodeId: 'test', model: 'test', invocation: ledgerInvocation };
  const opening = { type: 'cost:usage_pending', ...owner };
  const cancel = {
    ...owner,
    type: 'cost:usage_disposition',
    disposition: { kind: 'not_invoked', reason: 'cancelled' },
  };
  const paid = ledgerPayment(60);
  const cases = {
    missingOpening: [paid],
    premature: [paid, opening, cancel],
    wrongRouteNode: [opening, paid],
    wrongRouteModel: [opening, paid],
    confirmed: [opening, paid],
  };
  for (const [id, rows] of Object.entries(cases)) {
    run(id, {}, rows.length + 1);
    recordCharge(id, 60, 'settled', {
      model: id === 'wrongRouteModel' ? 'Test' : owner.model,
      runNodeId: id === 'wrongRouteNode' ? 'sibling' : owner.nodeId,
    });
    ledgerRow(id, 0, { type: 'cost:coverage_started', basis: 'complete' });
    rows.forEach((row, index) => ledgerRow(id, index + 1, row));
  }
  const archive = await workflowHistory().prepare('move', 'all');
  expect(archive.rows.map((row) => row.id)).toEqual(['confirmed']);
  expect(await maintenance().prepare()).toMatchObject({ runCount: 1, excluded: 4 });
});

it('keeps invalid summary bytes and refuses to prune outside a reviewed selection', async () => {
  session('owner');
  legacyWrite('owner', 'invalid', 1);
  client.sqlite.exec("UPDATE session_activity SET payload_json=cast(x'7BFF7D' as text)");
  const history = createActivityHistoryStore(client.db, project, {
    now: () => now,
    uuid: randomUUID,
    heldSessions: () => new Set(),
    writerHeld: () => false,
    consistentWorkers: () => true,
    inspect: () => 'name',
  });
  expect(history.list('move').rows[0]?.blocked).toBe('unsettled');
  for (let i = 0; i < 32; i++) legacyWrite('owner', 'extra-' + i, 10 + i);
  const first = history.list('move', { limit: 1 }).rows;
  const review = await history.prepare('move', first);
  expect(() => review.publish()).toThrow(HistoryArchiveError);
  expect(history.list('restore').rows).toHaveLength(0);
  expect(history.list('move', { limit: 40 }).rows).toHaveLength(33);
});

it('backfills only missing Activity project keys and leaves populated rows untouched on replay', () => {
  session('owner');
  session('other', 'ended', otherProject);
  legacyWrite('owner', 'worker', 1);
  legacyWrite('other', 'inline', 2, 'inline_workflow');
  client.sqlite.exec("UPDATE session_activity SET working_dir = NULL WHERE session_id = 'other'");

  // Execute the shipped statement against mixed state. Checking SQLite's
  // write count detects even a rewrite that assigns the same value.
  const statement = readFileSync(
    new URL('../drizzle/0064_recoverable_run_history.sql', import.meta.url),
    'utf8',
  )
    .split('--> statement-breakpoint')
    .find((part) => part.includes('UPDATE session_activity SET working_dir'));
  if (!statement) throw new Error('Missing 0064 Activity backfill');
  const backfill = client.sqlite.prepare(statement);
  expect(backfill.run().changes).toBe(1);
  expect(
    client.sqlite
      .prepare('SELECT session_id, working_dir FROM session_activity ORDER BY session_id')
      .all(),
  ).toEqual([
    { session_id: 'other', working_dir: otherProject },
    { session_id: 'owner', working_dir: project },
  ]);
  expect(backfill.run().changes).toBe(0);
});

it('rolls back 0064 together and backfills project paging for existing activity on replay', async () => {
  client.sqlite.close();
  client = createClient(join(root, 'through-0063.db'));
  migrateThrough(client.db, '0063_chat_title_authority_and_usage');
  session('owner');
  client.sqlite.exec(`
   CREATE TRIGGER session_activity_shared_retention AFTER INSERT ON session_activity BEGIN SELECT 1; END;
  `);
  legacyWrite('owner', 'original', 1);
  session('hidden');
  legacyWrite('hidden', 'later', 2);
  const sessions = createSessionStore(client.db);
  const hidden = sessions.loadSession('hidden');
  if (!hidden) throw new Error('Missing archive fixture');
  sessions.updateSession({ ...hidden, deletedAt: saved });
  // The FK physically cascades, unlike a soft removal.
  session('purged');
  legacyWrite('purged', 'gone', 3);
  client.sqlite.exec("DELETE FROM agent_sessions WHERE id='purged'");
  expect(() => runMigrations(client.db)).toThrow();
  expect(client.sqlite.inTransaction).toBe(false);
  expect(
    client.sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE name IN ('removed_session_activity','run_removals','idx_session_activity_scope')",
      )
      .all(),
  ).toEqual([]);
  expect(
    client.sqlite
      .prepare("SELECT name FROM pragma_table_info('session_activity') WHERE name='working_dir'")
      .all(),
  ).toEqual([]);
  client.sqlite.exec('DROP TRIGGER session_activity_shared_retention');
  runMigrations(client.db);
  runMigrations(client.db);
  expect(
    client.sqlite
      .prepare('SELECT session_id, working_dir FROM session_activity ORDER BY session_id')
      .all(),
  ).toEqual([
    { session_id: 'hidden', working_dir: project },
    { session_id: 'owner', working_dir: project },
  ]);
  expect(activityHistory().list('move').rows[0]?.id).toBe('owner-original');
  expect((await activityHistory().prepare('move', 'all')).publish().count).toBe(1);
  expect(client.sqlite.pragma('foreign_key_check')).toEqual([]);
});

it('expires folder-wide reviews when a terminal lease lapses without a database write', async () => {
  let clock = now;
  run('leased');
  run('ready');
  client.db
    .insert(runLeases)
    .values({
      runId: 'leased',
      ownerId: 'other',
      generation: 1,
      expiresAt: now + 1,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  const deps = { uuid: randomUUID, now: () => clock, heldRuns: () => new Set<string>() };
  const store = createWorkflowHistoryStore(client.db, project, deps);
  const explicit = await store.prepare(
    'move',
    store.list('move').rows.filter((row) => row.id === 'ready'),
  );
  const folder = await store.prepare('move', 'all');
  const archive = await createHistoryArchiveStore(client.db, project, deps).prepare();
  expect(folder.excluded.inUse).toBe(1);
  clock++;
  expect((await store.prepare('move', 'all')).rows).toHaveLength(2);
  expect(() => archive.publish()).toThrow(HistoryArchiveError);
  expect(() => folder.publish()).toThrow(HistoryArchiveError);
  expect(explicit.publish().count).toBe(1);
  expect(store.list('move').rows[0]?.id).toBe('leased');
});

it('does not read the terminal outbox once per workflow or event page', async () => {
  for (let n = 0; n < 15; n++) run('item-' + n);
  const heldRuns = vi.fn(() => new Set<string>());
  const store = createWorkflowHistoryStore(client.db, project, {
    uuid: randomUUID,
    now: () => now,
    heldRuns,
  });
  expect((await store.prepare('move', 'all')).publish().count).toBe(15);
  expect(heldRuns.mock.calls.length).toBeLessThanOrEqual(6);
});

it('uses primary keys when rechecking and moving selected runs or summaries in either direction', async () => {
  run('one');
  session('owner');
  legacyWrite('owner', 'w', 1);
  for (const store of [workflowHistory(), activityHistory()]) {
    for (const action of ['move', 'restore'] as const) {
      const selection = store.list(action).rows;
      const spy = vi.spyOn(client.sqlite, 'prepare');
      const review = await store.prepare(action, selection);
      expect(review.publish().count).toBe(1);
      const queries = spy.mock.calls
        .map(([q]) => q)
        .filter(
          (q) =>
            /^(select|delete|update)/i.test(q) &&
            /\b(runs|session_activity|removed_session_activity|run_removals)\b/.test(q) &&
            /\bin\s*\(\?/i.test(q),
        );
      spy.mockRestore();
      expect(queries.length).toBeGreaterThanOrEqual(3);
      for (const q of queries) {
        const details = client.sqlite
          .prepare<unknown[], { detail: string }>('EXPLAIN QUERY PLAN ' + q)
          .all(...Array.from(q.matchAll(/\?/g), () => null))
          .map((row) => row.detail);
        expect(details.join(' '), q).not.toMatch(
          /(?:SCAN (?:runs|session_activity|removed_session_activity|run_removals)\b|idx_(?:runs_project|session_activity_scope|removed_session_activity_scope|run_removals_scope))/i,
        );
      }
    }
  }
});

it('reads worker lineage once per parent and reviewed revision, including across batches', async () => {
  session('owner');
  for (let i = 0; i < 32; i++) legacyWrite('owner', String(i), i + 1);
  let checks = 0;
  const store = createActivityHistoryStore(client.db, project, {
    now: () => now,
    uuid: randomUUID,
    heldSessions: () => new Set(),
    writerHeld: () => false,
    inspect: (r) => r.refId,
    consistentWorkers: (workers) => {
      checks++;
      return Array.from(workers).length === 32;
    },
  });
  const stale = await store.prepare('move', 'all');
  expect(checks).toBe(1);
  session('other');
  expect(() => stale.publish()).toThrow(HistoryArchiveError);
  expect((await store.prepare('move', 'all')).publish().count).toBe(32);
  expect(checks).toBe(2);
  expect((await store.prepare('restore', 'all')).publish().count).toBe(32);
  expect(checks).toBe(3);
});

it('checks each Activity writer once per owner and phase across batches without reusing stale claims', async () => {
  const claims = new Set<string>();
  const writerHeld = vi.fn<HistoryControls['writerHeld']>((id) => claims.has(id));
  for (const owner of ['one', 'two']) {
    session(owner);
    for (let i = 0; i < 32; i++) legacyWrite(owner, String(i), i + 1);
  }
  const store = createActivityHistoryStore(client.db, project, {
    now: () => now,
    uuid: randomUUID,
    heldSessions: () => new Set(),
    writerHeld,
    inspect: (r) => r.refId,
    consistentWorkers: () => true,
  });
  expect(store.list('move', { limit: 6 }).rows).toHaveLength(6);
  expect(writerHeld.mock.calls.map(([, phase]) => phase)).toEqual(['preview', 'preview']);
  writerHeld.mockClear();
  const stale = await store.prepare('move', 'all');
  expect(writerHeld).toHaveBeenCalledTimes(2);
  claims.add('one');
  expect(() => stale.publish()).toThrow(HistoryArchiveError);
  const excluded = await store.prepare('move', 'all');
  claims.clear();
  expect(() => excluded.publish()).toThrow(HistoryArchiveError);
  for (const action of ['move', 'restore'] as const) {
    writerHeld.mockClear();
    const review = await store.prepare(action, 'all');
    expect(writerHeld).toHaveBeenCalledTimes(2);
    expect(review.publish().count).toBe(64);
    expect(writerHeld.mock.calls.map(([, phase]) => phase)).toEqual([
      'preview',
      'preview',
      undefined,
      undefined,
    ]);
  }
});

it('rechecks newly held and released archive members in both directions and only in scope', async () => {
  session('a');
  session('b');
  run('c');
  run('d');
  session('other', 'ended', otherProject);
  run('otherRun', { projectRoot: otherProject });
  const held = new Set(['other', 'otherRun']);
  const archive = createHistoryArchiveStore(client.db, project, {
    now: () => now,
    uuid: randomUUID,
    heldSessions: () => held,
    heldRuns: () => held,
  });
  for (const id of ['a', 'c']) {
    const all = await archive.prepare();
    held.add(id);
    expect(() => all.publish()).toThrow(HistoryArchiveError);
    const fewer = await archive.prepare();
    expect(fewer.excluded).toBe(1);
    held.delete(id);
    expect(() => fewer.publish()).toThrow(HistoryArchiveError);
  }
  expect(archive.list()).toEqual([]);
  const saved = (await archive.prepare()).publish().archive;
  for (const id of ['b', 'd']) {
    held.add(id);
    expect(() => archive.restore(saved)).toThrow(HistoryArchiveError);
    expect(archive.list()).toEqual([saved]);
    held.delete(id);
  }
  expect(archive.restore(saved).archive).toEqual(saved);
});

it('restores no archive member while a run lease is live again after a clock correction', async () => {
  let clock = now;
  run('leased');
  session('sibling');
  client.db
    .insert(runLeases)
    .values({
      runId: 'leased',
      ownerId: 'previous',
      generation: 1,
      expiresAt: now,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  const archive = createHistoryArchiveStore(client.db, project, {
    uuid: randomUUID,
    now: () => clock,
    heldRuns: () => new Set(),
  });
  const saved = (await archive.prepare()).publish().archive;
  expect(saved).toMatchObject({ runCount: 1, sessionCount: 1 });
  clock--;
  expect(() => archive.restore(saved)).toThrow(HistoryArchiveError);
  expect(archive.list()).toEqual([saved]);
  expect(createSessionStore(client.db).loadSession('sibling')).toBeUndefined();
  expect(createRunHistoryReader(client.db).loadRun('leased')).toBeUndefined();
  clock++;
  expect(archive.restore(saved).archive).toEqual(saved);
});

it('uses the same publication instant for every selected lease and the visibility change', async () => {
  run('leased');
  run('sibling');
  client.db
    .insert(runLeases)
    .values({
      runId: 'leased',
      ownerId: 'old',
      generation: 1,
      expiresAt: now,
      createdAt: 1,
      updatedAt: 1,
    })
    .run();
  const clock = vi.fn(() => now);
  const store = createWorkflowHistoryStore(client.db, project, {
    now: clock,
    uuid: randomUUID,
    heldRuns: () => new Set(),
  });
  for (const action of ['move', 'restore'] as const) {
    clock.mockReturnValue(now);
    const review = await store.prepare(action, 'all');
    // The first locked read sees an expired lease. A second timestamp
    // would put this change on the wrong side of the lease boundary.
    clock
      .mockClear()
      .mockReturnValueOnce(now)
      .mockReturnValue(now - 1);
    expect(review.publish().count).toBe(2);
    for (const saved of client.db.select().from(runs).all())
      expect(saved.deletedAt).toBe(action === 'move' ? now : null);
    expect(clock).toHaveBeenCalledTimes(1);
  }
});

it('keeps both chat lists usable for an owner added by a predecessor after migration', async () => {
  session('normal');
  client.sqlite
    .prepare(
      "INSERT INTO agent_sessions(id,agent_slug,working_dir,context_json,created_at,updated_at,title,status) VALUES (?, 'chat', ?, ?, 0, 0, 'Legacy prefix', 'ended')",
    )
    .run('old', project, JSON.stringify({ workingDir: project, fsScopeTier: 'project' }));
  const store = chats();
  const visible = store.list('move').rows;
  expect(visible).toHaveLength(2);
  expect(visible.find((row) => row.id === 'old')).toMatchObject({ blocked: 'unsettled' });
  expect(JSON.stringify(visible)).not.toContain('Legacy prefix');
  const sessions = createSessionStore(client.db);
  const before = sessions.loadSession('old');
  if (!before) throw new Error('Missing owner');
  sessions.updateSession(before);
  expect((await store.prepare('move', 'all')).publish().count).toBe(2);
  expect(store.list('restore').rows).toHaveLength(2);
  expect((await store.prepare('restore', 'all')).publish().count).toBe(2);
  expect(sessions.loadSession('old')).toEqual(before);
});

it.each(['linked', 'previous', 'effect'] as const)(
  'keeps an inline owner visible while the %s run has unresolved work across both Activity lists',
  async (kind) => {
    session('owner');
    session('other');
    const runId = 'inline %:α';
    const grants = createRouteUnpricedStore(client.db);
    const grant = {
      grantSha256: 'a'.repeat(64),
      invocationId: 'request',
      routeKey: 'b'.repeat(64),
      provider: 'test',
      route: 'test',
      model: 'test',
      maxInputTokens: 1,
      maxOutputTokens: 1,
      expiresAt: now + 1,
      claimedAt: now,
      ownerScopeSha256: spendOwnerSha256({ kind: 'run', id: runId }),
      runNodeId: 'node',
    };
    // New writers retain a parent even if no summary was saved.
    if (kind === 'linked') {
      const parentSessionScopeSha256 = spendOwnerSha256({ kind: 'session', id: 'owner' });
      expect(grants.claim({ ...grant, parentSessionScopeSha256 })).toBe(true);
      expect(
        chats()
          .list('move')
          .rows.find((r) => r.id === 'owner')?.blocked,
      ).toBe('unsettled');
      expect(grants.close(grant.grantSha256, grant.invocationId, 'released')).toBe(true);
      expect(grants.claim({ ...grant, invocationId: 'fresh' })).toBe(true);
      expect(
        chats()
          .list('move')
          .rows.every((r) => !r.blocked),
      ).toBe(true);
      expect(grants.close(grant.grantSha256, 'fresh', 'released')).toBe(true);
      expect(grants.claim({ ...grant, parentSessionScopeSha256 })).toBe(true);
    }
    legacyWrite('owner', 'worker', 1);
    if (kind !== 'linked') {
      legacyWrite('owner', runId, 2, 'inline_workflow');
      const first = activityHistory().list('move').rows.slice(0, 1);
      expect((await activityHistory().prepare('move', first)).publish().count).toBe(1);
      if (kind === 'effect') effect('run:' + encodeURIComponent(runId) + ':node');
      else expect(grants.claim(grant)).toBe(true);
      expect(activityHistory().list('restore').rows[0]?.blocked).toBe('unsettled');
    }
    if (kind !== 'effect')
      expect(grants.close(grant.grantSha256, grant.invocationId, 'uncertain')).toBe(true);
    expect((await chats().prepare('move', 'all')).rows.map((r) => r.id)).toEqual(['other']);
    expect(await maintenance().prepare()).toMatchObject({ sessionCount: 1, excluded: 1 });
    expect(activityHistory().list('move').rows[0]?.blocked).toBe('unsettled');
  },
);

it('checks 200 independent runs in bounded SQL pages using the event sequence index', async () => {
  client.sqlite.transaction(() => {
    for (let n = 0; n < 200; n++) run('item-' + n);
  })();
  const store = workflowHistory();
  const spy = vi.spyOn(client.sqlite, 'prepare');
  expect(store.list('move', { limit: 100 }).rows).toHaveLength(100);
  expect(spy.mock.calls.length).toBeLessThan(10);
  spy.mockClear();
  const all = await store.prepare('move', 'all');
  expect(all.rows).toHaveLength(200);
  expect(spy.mock.calls.length).toBeLessThan(60);
  const queries = spy.mock.calls
    .map(([q]) => q)
    .filter((q) => /from run_events\s/i.test(q) && /payload_json/i.test(q));
  spy.mockClear();
  expect(all.publish().count).toBe(200);
  expect(spy.mock.calls.length).toBeLessThan(35);
  spy.mockRestore();
  expect(queries.length).toBeGreaterThan(1);
  const details = queries.flatMap((q) =>
    client.sqlite
      .prepare<unknown[], { detail: string }>('EXPLAIN QUERY PLAN ' + q)
      .all(...Array.from(q.matchAll(/\?/g), () => null))
      .map((r) => r.detail),
  );
  expect(details.join(' ')).toMatch(/idx_run_events_run_seq \(run_id=\? AND seq>\?\)/);
  expect(details.join(' ')).not.toMatch(/SCAN run_events|TEMP B-TREE/);
});

it('seeks the rest of one long owner and the next owner without sharing their charge evidence', async () => {
  client.sqlite.transaction(() => {
    for (const id of ['long', 'unmatched', 'other']) {
      run(id, {}, 500);
      for (let n = 1; n <= (id === 'other' ? 1 : 205); n++) {
        const invocation = {
          round: 1,
          chainAttempt: 1,
          ordinal: n,
          producerId: 'fixture',
          dispatchId: 'ledger',
        };
        const identity = id + n;
        client.db
          .insert(routeSpendAttempts)
          .values({
            invocationId: identity,
            ownerScopeSha256: spendOwnerSha256({ kind: 'run', id }),
            usageSha256: spendUsageSha256(invocation),
            provider: 'test',
            route: 'test',
            model: 'test',
            unit: 'USD',
            scale: 8,
            billingScopeSha256: 'a'.repeat(64),
            basisSha256: 'b'.repeat(64),
            basisJson: '{}',
            reserved: 1,
            createdAt: 1,
            status: 'settled',
            dispatchAt: 1,
            finishedAt: 2,
            realized: 0,
            outcomeJson: '{}',
          })
          .run();
        if (id === 'unmatched' && n === 202) continue;
        const event = RunEventSchema.parse({
          type: 'cost:attempt_settled',
          runId: id,
          timestamp: saved,
          sequenceNumber: n,
          nodeId: 'test',
          model: 'test',
          invocation,
          attemptNumber: 1,
          inputTokens: 1,
          outputTokens: 1,
          costMicrocents: 0,
          cumulativeCostMicrocents: 0,
          priced: true,
        });
        client.db
          .insert(runEvents)
          .values({
            id: identity,
            runId: id,
            seq: n,
            eventType: event.type,
            payloadJson: JSON.stringify(event),
            ts: 1,
          })
          .run();
      }
    }
  })();
  const review = await workflowHistory().prepare('move', 'all');
  expect(review.rows.map((r) => r.id)).toEqual(['other', 'long']);
  expect(review.excluded.unsettled).toBe(1);
  expect((await maintenance().prepare()).runCount).toBe(2);
  expect(review.publish().count).toBe(2);
  expect(
    workflowHistory()
      .list('move')
      .rows.map((r) => r.id),
  ).toEqual(['unmatched']);
});

it('checks external run holders in both directions through archive preview, publication and restore', async () => {
  run('ready');
  run('retained');
  session('kept');
  const holders = new Set(['retained']);
  const runHeld = vi.fn((id: string) => holders.has(id));
  const controls = { now: () => now, uuid: randomUUID, heldRuns: () => new Set<string>(), runHeld };
  const archive = createHistoryArchiveStore(client.db, project, controls);
  const history = createWorkflowHistoryStore(client.db, project, controls);
  expect(history.list('move').rows.find((x) => x.id === 'retained')?.blocked).toBe('inUse');
  runHeld.mockClear();
  const first = await archive.prepare();
  expect(first).toMatchObject({ runCount: 1, sessionCount: 1, excluded: 1 });
  expect(runHeld.mock.calls).toEqual([
    ['ready', 'preview'],
    ['retained', 'preview'],
  ]);
  holders.clear();
  expect(() => first.publish()).toThrow(HistoryArchiveError);
  const second = await archive.prepare();
  holders.add('retained');
  expect(() => second.publish()).toThrow(HistoryArchiveError);
  expect(archive.list()).toEqual([]);
  const saved = (await archive.prepare()).publish().archive;
  expect(createRunHistoryReader(client.db).loadRun('retained')).toBeDefined();
  holders.add('ready');
  expect(() => archive.restore(saved)).toThrow(HistoryArchiveError);
  expect(archive.list()).toEqual([saved]);
  holders.clear();
  expect(archive.restore(saved).archive).toEqual(saved);
});

it('restores bounded owner groups together or rolls every group back', async () => {
  for (let i = 0; i < 201; i++) session('chat-' + String(i));
  run('one');
  const archive = maintenance();
  const saved = (await archive.prepare()).publish().archive;
  client.sqlite
    .exec(`CREATE TEMP TRIGGER refuse_restore BEFORE UPDATE OF deleted_at ON agent_sessions
    WHEN NEW.deleted_at IS NULL AND (SELECT count(*) FROM agent_sessions WHERE deleted_at IS NULL) = 200
    BEGIN SELECT RAISE(ABORT, 'fixture_restore'); END`);
  expect(() => archive.restore(saved)).toThrow('fixture_restore');
  expect(archive.list()).toEqual([saved]);
  expect(createSessionStore(client.db).listSessions()).toHaveLength(0);
  expect(createRunHistoryReader(client.db).loadRun('one')).toBeUndefined();
  client.sqlite.exec('DROP TRIGGER refuse_restore');
  expect(archive.restore(saved).archive).toEqual(saved);
  expect(createSessionStore(client.db).listSessions({ limit: 300 })).toHaveLength(201);
});

it('reserves run claims through selective commit and reports an unverified release without replay', async () => {
  run('a');
  run('b');
  const release = vi.fn((id: string) => {
    expect(client.sqlite.inTransaction).toBe(false);
    if (id === 'b') throw new Error('unverified close');
  });
  let refuse = true;
  const history = createWorkflowHistoryStore(client.db, project, {
    now: () => now,
    uuid: randomUUID,
    heldRuns: () => new Set(),
    reserveRun: (id: string) => {
      expect(client.sqlite.inTransaction).toBe(true);
      if (refuse && id === 'a') throw new HistoryArchiveError('changed');
      return () => release(id);
    },
  });
  const first = await history.prepare('move', 'all');
  try {
    first.publish();
    expect.unreachable('A failed reservation must roll the selection back.');
  } catch (error) {
    if (!(error instanceof HistoryArchiveError)) throw error;
    expect(error.code).toBe('release_unverified');
    expect(error.cause).toMatchObject({ code: 'changed' });
  }
  expect(history.list('move').rows).toHaveLength(2);
  expect(release).toHaveBeenCalledWith('b');
  refuse = false;
  release.mockClear();
  const second = await history.prepare('move', 'all');
  expect(second.publish()).toEqual({
    count: 2,
    connectionVerified: false,
    claimReleaseUnverified: true,
  });
  expect(history.list('restore').rows).toHaveLength(2);
  expect(release.mock.calls).toEqual([['b'], ['a']]);
  expect(() => second.publish()).toThrow(HistoryArchiveError);
});
