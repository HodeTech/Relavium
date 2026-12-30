import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSessionUsageStore } from './session-usage-store.js';
import {
  maintainSessionArtifacts,
  createSessionArtifactStore,
  SessionArtifactError,
} from './session-artifacts.js';

let path: string;
let root: string;
let history: DbClient;
let time: number;
const scope = 'a'.repeat(64);
const store = () => createSessionArtifactStore(history.db, () => time);
function reopen() {
  history = createClient(path);
  runMigrations(history.db, { dbPath: path });
}
function bind(n: number, sessionId = 's') {
  return createSessionUsageStore(history.db).registerChild({
    sessionId,
    childRunId: 'c-' + String(n),
    workerId: 'work-' + String(n),
  });
}
beforeEach(() => {
  time = 100;
  root = mkdtempSync(join(tmpdir(), 'relavium-review-'));
  path = join(root, 'history.db');
  reopen();
  for (const id of ['s', 'other'])
    createSessionUsageStore(history.db).createFreshSession({
      id,
      agentSlug: 'chat',
      context: { workingDir: '/project', fsScopeTier: 'project' },
      createdAt: '2026-12-30T00:00:00.000Z',
    });
});
afterEach(() => {
  history.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});

it('persists 186 exact captures and 14 unstarted positions through two reopens without reviving a writer', () => {
  const writer = store().create('s', scope, 200, Number.MAX_SAFE_INTEGER);
  expect(writer.expiresAt).toBe(time + 86_400_000);
  for (let i = 1; i <= 186; i++) {
    const owner = bind(i);
    const content = JSON.stringify({ values: [i, i + 1, i + 2, i + 3, i + 4] });
    expect(writer.begin(i, 0, owner)).toBe(1);
    expect(writer.capture(i, 1, owner, content)).toBe('captured');
    expect(writer.capture(i, 1, owner, content)).toBe('duplicate');
  }
  for (let pass = 0; pass < 2; pass++) {
    history.sqlite.close();
    reopen();
    const saved = store().inspect(writer.key);
    expect(Object.keys(saved).sort()).toEqual(['expiresAt', 'items']);
    expect(saved.items).toHaveLength(200);
    for (let i = 1; i <= 200; i++)
      expect(saved.items[i - 1]).toEqual(
        i > 186
          ? { state: 'unstarted', position: i, revision: 0, childRunId: null, payload: null }
          : {
              state: 'captured',
              position: i,
              revision: 1,
              childRunId: 'c-' + String(i),
              payload: JSON.stringify({ values: [i, i + 1, i + 2, i + 3, i + 4] }),
            },
      );
    expect(history.sqlite.pragma('foreign_key_check')).toEqual([]);
  }
  history.sqlite.exec(
    "UPDATE session_artifacts SET payload='different' WHERE position=15; DELETE FROM session_artifacts WHERE position=3",
  );
  store().withdraw(writer.key, 6, 1);
  const retained = store().inspect(writer.key).items;
  expect(retained.filter((e) => e.state === 'lost').map((e) => e.position)).toEqual([3, 15]);
  expect(retained.filter((e) => e.state === 'withdrawn')).toEqual([
    { position: 6, revision: 1, childRunId: null, payload: null, state: 'withdrawn' },
  ]);
  expect(retained.filter((e) => e.state === 'captured')).toHaveLength(183);
  expect(retained.filter((e) => e.state === 'unstarted')).toHaveLength(14);
});
it('allows only the exact registered child and current revision, with an explicit gap across capture failure', () => {
  const s = store(),
    writer = s.create('s', scope, 1, 500);
  const first = bind(1),
    next = bind(2),
    foreign = bind(3, 'other');
  expect(() => writer.begin(1, 0, foreign)).toThrow();
  expect(() => writer.begin(1, 0, { ...first })).toThrow();
  expect(() => writer.begin(2, 0, first)).toThrow();
  expect(writer.begin(1, 0, first)).toBe(1);
  expect(() => writer.begin(1, 1, first)).toThrow();
  expect(() => writer.capture(1, 1, next, 'result')).toThrow();
  history.sqlite.exec(
    "CREATE TRIGGER refuse BEFORE UPDATE ON session_artifacts BEGIN SELECT RAISE(ABORT,'storage offline'); END",
  );
  expect(() => writer.capture(1, 1, first, 'result')).toThrow();
  expect(s.inspect(writer.key).items[0]).toMatchObject({
    state: 'pending',
    payload: null,
    childRunId: 'c-1',
  });
  history.sqlite.exec('DROP TRIGGER refuse');
  writer.capture(1, 1, first, 'result');
  expect(() => writer.capture(1, 1, first, 'other')).toThrow();
  expect(() => writer.begin(1, 0, next)).toThrow();
  expect(writer.begin(1, 1, next)).toBe(2);
  expect(() => writer.capture(1, 1, first, 'late')).toThrow();
  expect(() => s.withdraw(writer.key, 1, 1)).toThrow();
  s.withdraw(writer.key, 1, 2);
  s.withdraw(writer.key, 1, 2);
  expect(() => writer.capture(1, 2, next, 'late')).toThrow();
  expect(() => writer.begin(1, 2, next)).toThrow();
});
it('rechecks visibility, reader, scope, deletion and the exclusive deadline on another connection', () => {
  const s = store(),
    writer = s.create('s', scope, 1, 500);
  const child = bind(1);
  const key = writer.key;
  const remote = createClient(path);
  try {
    const other = createSessionArtifactStore(remote.db, () => time);
    writer.begin(1, 0, child);
    expect(() => other.inspect({ ...key, sessionId: 'other' })).toThrow();
    expect(() => other.inspect({ ...key, scope: 'b'.repeat(64) })).toThrow();
    remote.sqlite.exec("UPDATE agent_sessions SET deleted_at=2 WHERE id='s'");
    expect(() => s.inspect(key)).toThrow();
    expect(() => writer.capture(1, 1, child, 'hidden')).toThrow();
    remote.sqlite.exec("UPDATE agent_sessions SET deleted_at=NULL WHERE id='s'");
    writer.capture(1, 1, child, 'restored');
    expect(other.inspect(key).items[0]).toMatchObject({ payload: 'restored' });
    remote.sqlite.exec('UPDATE session_artifact_sets SET reader=2');
    expect(() => s.inspect(key)).toThrow(SessionArtifactError);
    remote.sqlite.exec('UPDATE session_artifact_sets SET reader=1');
    time = 99;
    expect(() => other.inspect(key)).toThrow();
    time = 499;
    expect(s.inspect(key).items).toHaveLength(1);
    time = 500;
    expect(() => other.inspect(key)).toThrow();
    expect(() => writer.begin(1, 1, child)).toThrow();
    expect(s.collect()).toBe(1);
    expect(other.collect()).toBe(0);
    expect(history.sqlite.prepare('SELECT * FROM session_artifacts').all()).toEqual([]);
    expect(history.sqlite.prepare('SELECT * FROM session_children').all()).toHaveLength(1);
    const second = s.create('s', scope, 1, 900);
    second.begin(1, 0, child);
    expect(other.remove(second.key)).toBe(1);
    expect(other.remove(second.key)).toBe(0);
    expect(() => second.capture(1, 1, child, 'late')).toThrow();
  } finally {
    remote.sqlite.close();
  }
});
it('rolls back the entire index when admission fails mid-batch', () => {
  history.sqlite.exec(
    "CREATE TRIGGER refuse BEFORE INSERT ON session_artifacts WHEN NEW.position=101 BEGIN SELECT RAISE(ABORT,'storage offline'); END",
  );
  expect(() => store().create('s', scope, 200, 500)).toThrow();
  for (const table of ['session_artifact_sets', 'session_artifacts'])
    expect(history.sqlite.prepare('SELECT * FROM ' + table).all()).toEqual([]);
});
it('rejects the first excess Unicode byte, accounting for the complete reserved index', () => {
  const s = store();
  for (const n of [0, 201]) expect(() => s.create('s', scope, n, 500)).toThrow();
  const writer = s.create('s', scope, 32, 500);
  const owner = bind(1);
  const chunk = 'ü'.repeat(131072);
  for (let i = 1; i <= 32; i++) {
    writer.begin(i, 0, owner);
    if (i < 32) writer.capture(i, 1, owner, chunk);
  }
  const last = chunk.slice(33 * 1024);
  expect(() => writer.capture(32, 1, owner, last + 'x')).toThrow(SessionArtifactError);
  expect(writer.capture(32, 1, owner, last)).toBe('captured');
});

it('defers expiry without waiting for an unrelated writer and restores the connection timeout', () => {
  const writer = store().create('s', scope, 1, 500);
  const other = createClient(path);
  time = 501;
  history.sqlite.pragma('busy_timeout = 3');
  const settings = vi.spyOn(history.sqlite, 'pragma');
  const count = () =>
    history.sqlite.prepare('SELECT COUNT(*) AS total FROM session_artifact_sets').get();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let close: (() => void) | undefined;
  try {
    other.sqlite.exec('BEGIN IMMEDIATE');
    close = maintainSessionArtifacts(history.db, () => time);
    expect(count()).toEqual({ total: 1 });
    expect(settings).toHaveBeenCalledWith('busy_timeout = 0');
    expect(history.sqlite.pragma('busy_timeout', { simple: true })).toBe(3);
    expect(() => store().inspect(writer.key)).toThrow();
    other.sqlite.exec('ROLLBACK');
    time += 1000;
    vi.advanceTimersByTime(1000);
    expect(count()).toEqual({ total: 0 });
    expect(history.sqlite.pragma('busy_timeout', { simple: true })).toBe(3);
  } finally {
    close?.();
    vi.useRealTimers();
    settings.mockRestore();
    other.sqlite.close();
  }
});
