import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import {
  listSessionActivity,
  recordSessionActivity,
  SESSION_ACTIVITY_LIMIT,
} from './session-activity.js';
import { agentSessions } from './schema.js';

let client: DbClient;

beforeEach(() => {
  client = createClient();
  runMigrations(client.db);
  client.db
    .insert(agentSessions)
    .values({
      id: 'session-1',
      agentSlug: 'chatter',
      contextJson: '{}',
      createdAt: 0,
      updatedAt: 0,
    })
    .run();
});

afterEach(() => client.sqlite.close());

function record(refId: string, at: number, status = 'completed'): void {
  recordSessionActivity(client.db, {
    sessionId: 'session-1',
    kind: 'worker',
    refId,
    status,
    payloadJson: JSON.stringify({ refId }),
    createdAt: at,
    updatedAt: at,
  });
}

describe('the bounded session activity journal', () => {
  it('upserts one row per item and keeps the newest bounded set', () => {
    for (let index = 0; index < SESSION_ACTIVITY_LIMIT + 4; index += 1)
      record(`work-${String(index)}`, index);
    const rows = listSessionActivity(client.db, 'session-1');
    expect(rows).toHaveLength(SESSION_ACTIVITY_LIMIT);
    expect(rows[0]?.refId).toBe(`work-${String(SESSION_ACTIVITY_LIMIT + 3)}`);
    expect(rows.at(-1)?.refId).toBe('work-4');
  });

  it.each([0, -1, 0.5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])(
    'refuses invalid retention %s before updating an existing summary',
    (limit) => {
      record('original', 1);
      const [before] = listSessionActivity(client.db, 'session-1');
      if (!before) throw new Error('Missing activity fixture.');
      expect(() =>
        recordSessionActivity(client.db, { ...before, status: 'failed' }, limit),
      ).toThrow(RangeError);
      expect(listSessionActivity(client.db, 'session-1')).toEqual([before]);
    },
  );

  it('updates the same item without changing its creation order', () => {
    record('work-1', 10, 'running');
    record('work-1', 20, 'completed');
    const rows = listSessionActivity(client.db, 'session-1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      refId: 'work-1',
      status: 'completed',
      createdAt: 10,
      updatedAt: 20,
    });
  });
});

it('rolls back an insertion if pruning cannot finish', () => {
  for (let index = 0; index < SESSION_ACTIVITY_LIMIT; index++) record(String(index), index);
  client.sqlite.exec(
    "CREATE TRIGGER block_removal BEFORE DELETE ON session_activity BEGIN SELECT RAISE(ABORT, 'busy'); END",
  );
  expect(() => record('new', 99)).toThrow();
  expect(client.sqlite.prepare('SELECT count(*) AS n FROM session_activity').get()).toEqual({
    n: SESSION_ACTIVITY_LIMIT,
  });
  expect(listSessionActivity(client.db, 'session-1')[0]?.refId).not.toBe('new');
});

it('caps the read before decoding oversized legacy data or materializing excess old rows', () => {
  record('large', 100);
  client.db.run('UPDATE session_activity SET payload_json = hex(zeroblob(200000))');
  const add = client.sqlite.prepare(
    "INSERT INTO session_activity (id,session_id,kind,ref_id,status,payload_json,created_at,updated_at) VALUES (?1, 'session-1', 'worker', ?1, 'completed','{}', 1, 1)",
  );
  for (let i = 0; i < SESSION_ACTIVITY_LIMIT; i++) add.run({ '1': String(i) });
  const rows = listSessionActivity(client.db, 'session-1');
  expect(rows).toHaveLength(SESSION_ACTIVITY_LIMIT);
  expect(rows[0]).toMatchObject({ refId: 'large', payloadJson: '' });
});

it('fails the write instead of reporting success or pruning another row when insertion is ignored', () => {
  record('first', 1);
  client.sqlite.exec(
    'CREATE TEMP TRIGGER skip_activity BEFORE INSERT ON session_activity BEGIN SELECT RAISE(IGNORE); END',
  );
  expect(() => record('missing', 2)).toThrow('Activity summary was not saved.');
  expect(listSessionActivity(client.db, 'session-1').map((row) => row.refId)).toEqual(['first']);
});

it('retries a contended Activity write with the write lock acquired before reading its owner', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-activity-'));
  const path = join(root, 'history.db');
  client.sqlite.close();
  client = createClient(path);
  try {
    runMigrations(client.db);
    client.db
      .insert(agentSessions)
      .values({
        id: 'session-1',
        agentSlug: 'chat',
        contextJson: '{}',
        createdAt: 0,
        updatedAt: 0,
      })
      .run();
    const other = createClient(path);
    try {
      client.sqlite.pragma('busy_timeout = 0');
      other.sqlite.exec('BEGIN IMMEDIATE');
      const attempts: (string | undefined)[] = [];
      const transact = client.db.transaction.bind(client.db);
      vi.spyOn(client.db, 'transaction').mockImplementation((fn, opts) => {
        attempts.push(opts?.behavior);
        try {
          return transact(fn, opts);
        } finally {
          if (other.sqlite.inTransaction) other.sqlite.exec('COMMIT');
        }
      });
      record('retried', 123);
      expect(attempts).toEqual(['immediate', 'immediate']);
      expect(listSessionActivity(other.db, 'session-1').map((r) => r.refId)).toEqual(['retried']);
    } finally {
      other.sqlite.close();
    }
  } finally {
    client.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
});
