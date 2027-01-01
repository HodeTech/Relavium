import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSessionReviewStore, reviewRetentionBytes } from './session-review.js';
import { createSessionUsageStore } from './session-usage-store.js';
import { createSessionArtifactStore, SessionArtifactError } from './session-artifacts.js';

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

const access = { sessionId: 's', project: 'b'.repeat(64), recipient: 'c'.repeat(64) };
const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ requirement: 'row-' + i, allowance: 512 }));
const reviews = () => createSessionReviewStore(history.db, () => time);

it('recovers 186 independent captures twice and hides the group from reader one and another root', () => {
  const owner = reviews().create(access, scope, rows(200), 100000);
  const { key } = owner;
  for (let i = 1; i <= 186; i++) {
    const child = bind(i);
    expect(owner.begin(i, 0, 1, child)).toBe(1);
    owner.capture(i, 1, child, 'evidence-' + i);
  }
  owner.close();
  for (let i = 0; i < 2; i++) {
    history.sqlite.close();
    reopen();
    expect(store().remove(key)).toBe(0);
    expect(() => store().inspect(key)).toThrow(SessionArtifactError);
    expect(
      reviews()
        .list(access)
        .map((entry) => entry.key),
    ).toEqual([key]);
    for (const change of [
      { project: 'f'.repeat(64) },
      { recipient: 'd'.repeat(64) },
      { sessionId: 'other' },
    ]) {
      expect(reviews().list({ ...access, ...change })).toHaveLength(0);
      expect(() => reviews().inspect({ ...key, ...change })).toThrow();
    }
    const view = reviews().inspect(key);
    expect(view.items.filter((r) => r.state === 'captured')).toHaveLength(186);
    expect(view.items.filter((r) => r.state === 'unstarted').map((r) => r.position)).toEqual(
      Array.from({ length: 14 }, (_, i) => 187 + i),
    );
    expect(view.charges).toHaveLength(186);
  }
  history.sqlite.exec("UPDATE session_artifacts SET payload='damage' WHERE position=11");
  expect(
    reviews()
      .inspect(key)
      .items.filter((s) => s.state === 'lost'),
  ).toEqual([{ state: 'lost', position: 11 }]);
  time = 100000;
  expect(reviews().list(access)).toHaveLength(0);
  expect(() => reviews().inspect(key)).toThrow();
  expect(store().collect()).toBe(1);
  expect(store().collect()).toBe(0);
  expect(reviews().usage('s', key.operation)).toHaveLength(186);
}, 30000);
it.each(['pending', 'captured', 'failed'] as const)(
  'preserves prior identity until a replacement commits · %s',
  (kind) => {
    const writer = reviews().create(access, scope, rows(2), 10000);
    const { key } = writer;
    const first = bind(1),
      second = bind(2);
    writer.begin(1, 0, 1, first);
    writer.capture(1, 1, first, 'first');
    const initial = reviews().inspect(key);
    const remote = createClient(path);
    try {
      const other = createSessionReviewStore(remote.db, () => time);
      writer.begin(1, 1, 2, second);
      expect(() => other.remove(key, initial.revision, [1])).toThrow();
      if (kind === 'captured') writer.capture(1, 2, second, 'second');
      if (kind === 'failed') {
        history.sqlite.exec(
          "CREATE TRIGGER storage_full BEFORE UPDATE ON session_review_positions BEGIN SELECT RAISE(ABORT,'disk full'); END",
        );
        expect(() => writer.capture(1, 2, second, 'second')).toThrow();
        history.sqlite.exec('DROP TRIGGER storage_full');
        expect(() => writer.check()).toThrow();
      }
      const view = other.inspect(key);
      expect(view.items[0]).toMatchObject(
        kind === 'captured'
          ? { state: 'captured', revision: 2, payload: 'second', committed: { childRunId: 'c-2' } }
          : {
              state: 'pending',
              revision: 1,
              payload: 'first',
              committed: { childRunId: 'c-1' },
              staged: { childRunId: 'c-2' },
            },
      );
      expect(view.charges.map((l) => [l.assignment, l.attempt, l.revision])).toEqual([
        [1, 1, 1],
        [2, 2, 2],
      ]);
      expect(other.remove(key, view.revision, [1])).toBe(true);
      expect(reviews().inspect(key).items[0]).toEqual({ position: 1, state: 'withdrawn' });
      expect(() => writer.capture(1, 2, second, 'late')).toThrow();
      expect(other.remove(key, other.inspect(key).revision)).toBe(true);
      expect(other.remove(key, view.revision)).toBe(false);
      expect(other.usage('s', key.operation)).toHaveLength(2);
      expect(other.usage('other', key.operation)).toHaveLength(0);
    } finally {
      remote.sqlite.close();
    }
  },
);
it('charges the requirement, both payloads and the index in advance', () => {
  const large = rows(200).map((r) => ({ ...r, allowance: 21000 }));
  expect(reviewRetentionBytes(large)).toBeGreaterThan(8388608);
  expect(() => reviews().create(access, scope, large, 500)).toThrow();
  expect(reviews().list(access)).toEqual([]);
  const writer = reviews().create(access, scope, rows(1), 500);
  const child = bind(1);
  writer.begin(1, 0, 1, child);
  expect(() => writer.capture(1, 1, child, 'ç'.repeat(257))).toThrow();
  expect(reviews().inspect(writer.key).items[0]).toMatchObject({ state: 'pending' });
});
it('fences an incorrect child with no charge and rejects an earlier artifact version', () => {
  const writer = reviews().create(access, scope, rows(1), 500);
  expect(() => writer.begin(1, 0, 1, bind(1, 'other'))).toThrow();
  expect(reviews().usage('s', writer.key.operation)).toEqual([]);
  expect(() => writer.check()).toThrow();
  const old = store().create('s', scope, 1, 500);
  expect(() => reviews().inspect({ ...old.key, ...access })).toThrow();
  expect(store().inspect(old.key).items[0]?.state).toBe('unstarted');
});

it('isolates damaged headers, makes page progress and handles repeated withdrawal', () => {
  const owner = reviews().create(access, scope, rows(2), 5000);
  for (let i = 0; i < 21; i++) reviews().create(access, scope, rows(1), 5000);
  const first = reviews().page(access);
  if (!first.next) throw Error();
  history.sqlite
    .prepare('UPDATE session_review_owners SET digest=? WHERE operation<=?')
    .run('e'.repeat(64), first.next);
  const damaged = reviews().page(access);
  expect(damaged.entries).toEqual([]);
  expect(damaged.next).toBe(first.next);
  const [healthy] = reviews().list(access, damaged.next);
  if (!healthy) throw Error();
  const store = reviews();
  expect(store.remove(healthy.key, store.inspect(healthy.key).revision, [1])).toBe(true);
  expect(store.remove(healthy.key, store.inspect(healthy.key).revision, [1])).toBe(false);
  owner.close();
});

it.each(['one', 'all'])('rolls back %s removal if the last local access check fails', (mode) => {
  const owner = reviews().create(access, scope, rows(2), 100000);
  const child = bind(1);
  owner.begin(1, 0, 1, child);
  owner.capture(1, 1, child, 'original');
  owner.close();
  const before = reviews().inspect(owner.key);
  let checks = 0;
  const current = () => {
    expect(history.sqlite.inTransaction).toBe(true);
    return ++checks === 1;
  };
  expect(() =>
    reviews().remove(owner.key, before.revision, mode === 'all' ? undefined : [1], current),
  ).toThrow(SessionArtifactError);
  expect(checks).toBe(2);
  expect(reviews().inspect(owner.key)).toEqual(before);
});

it('rechecks the original authority on retry after a busy removal rolls back', () => {
  const owner = reviews().create(access, scope, rows(1), 100000);
  owner.close();
  const before = reviews().inspect(owner.key);
  let checks = 0;
  const current = () => {
    expect(history.sqlite.inTransaction).toBe(true);
    checks++;
    if (checks === 2) throw Object.assign(Error('Contended'), { code: 'SQLITE_BUSY' });
    return checks === 1;
  };
  expect(() => reviews().remove(owner.key, before.revision, [1], current)).toThrow(
    SessionArtifactError,
  );
  expect(checks).toBe(3);
  expect(reviews().inspect(owner.key)).toEqual(before);
});
