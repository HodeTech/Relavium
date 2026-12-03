/**
 * The reviewer's rows in the approval-decision store (ADR-0158 section 7, unit 9 plan 3.8.7): the `reviewer` column and the scope
 * `reviewer_pass`, with the cross-column rules the store enforces beside the SQL checks. No migration: unit 2 created the column.
 */
import { fileURLToPath } from 'node:url';

import type { ApprovalDecisionRecord } from '@relavium/shared';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { describe, expect, it } from 'vitest';

import { createApprovalDecisionStore } from './approval-decision-store.js';
import { createClient } from './client.js';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

function open() {
  const client = createClient(':memory:');
  migrate(client.db, { migrationsFolder });
  client.sqlite
    .prepare(
      'INSERT INTO agent_sessions (id, agent_slug, working_dir, fs_scope_tier, context_json, created_at, updated_at) ' +
        "VALUES ('s', 'chat', '/workspace', 'project', '{}', 0, 0)",
    )
    .run();
  return { client, store: createApprovalDecisionStore(client.db, ['run_command']) };
}

const pass: ApprovalDecisionRecord = {
  turnIndex: 4,
  createdAt: 200,
  actionClass: 'process',
  toolLabel: 'run_command',
  mode: 'auto',
  commandClass: 'C3',
  scope: 'reviewer_pass',
  answer: 'approve',
  denialClass: null,
  latencyMs: null,
  reviewer: 'approve',
};
const card: ApprovalDecisionRecord = {
  ...pass,
  scope: 'once',
  latencyMs: 1500,
  reviewer: 'abstain',
};
const invalid = (record: ApprovalDecisionRecord): void => {
  const { store } = open();
  expect(() => store.append('s', [record])).toThrow('Invalid approval decision record');
};

describe('a reviewer approval', () => {
  it('is stored as reviewer_pass with reviewer = approve and is read back with the column', () => {
    const { store, client } = open();
    store.append('s', [pass]);
    expect(store.recent('s')).toEqual({ rows: [pass], total: 1 });
    expect(
      client.sqlite
        .prepare('SELECT scope, reviewer, latency_ms, answer FROM approval_decisions')
        .all(),
    ).toEqual([
      { scope: 'reviewer_pass', reviewer: 'approve', latency_ms: null, answer: 'approve' },
    ]);
  });
  it('has no latency: no person answered', () => invalid({ ...pass, latencyMs: 10 }));
  it('is an approval: never a rejection, never with a denial class', () => {
    invalid({ ...pass, answer: 'reject', denialClass: 'user', scope: 'once' });
    invalid({ ...pass, denialClass: 'user' });
  });
  it('exists only for a command decision in auto', () => {
    invalid({ ...pass, mode: 'ask' });
    invalid({ ...pass, mode: 'accept-edits' });
    invalid({ ...pass, mode: 'plan' });
    invalid({ ...pass, actionClass: 'fs_write', commandClass: null });
    invalid({ ...pass, actionClass: 'egress', commandClass: null });
  });
  it('the scope reviewer_pass is written if and only if the reviewer value is approve', () => {
    invalid({ ...pass, reviewer: null });
    const { reviewer, ...withoutReviewer } = pass;
    expect(reviewer).toBe('approve');
    invalid(withoutReviewer);
    invalid({ ...pass, reviewer: 'abstain' });
    invalid({ ...pass, reviewer: 'shadow_approve' });
    invalid({ ...card, reviewer: 'approve' });
    invalid({ ...card, scope: 'session', reviewer: 'approve' });
  });
});

describe('the other reviewer values, written beside a card a person answered', () => {
  it.each(['abstain', 'timeout', 'error', 'shadow_approve', 'shadow_abstain'] as const)(
    '%s is stored with the person’s own scope and latency',
    (reviewer) => {
      const { store } = open();
      const row = { ...card, reviewer };
      store.append('s', [row]);
      expect(store.recent('s').rows).toEqual([row]);
    },
  );
  it('also on a card the person refused', () => {
    const { store } = open();
    const row: ApprovalDecisionRecord = {
      ...card,
      answer: 'reject',
      denialClass: 'user',
      reviewer: 'abstain',
    };
    store.append('s', [row]);
    expect(store.recent('s').rows).toEqual([row]);
  });
  it('is refused outside a command decision in auto', () => {
    invalid({ ...card, mode: 'ask' });
    invalid({ ...card, actionClass: 'fs_write', commandClass: null });
  });
  it('is refused for a value outside the closed list', () => {
    invalid({ ...card, reviewer: 'rejected' } as unknown as ApprovalDecisionRecord);
  });
});

describe('a row from before the reviewer', () => {
  it('has no reviewer, is stored with a null column, and reads back without the key', () => {
    const { store, client } = open();
    const { reviewer, ...before } = pass;
    expect(reviewer).toBe('approve');
    const plain: ApprovalDecisionRecord = { ...before, scope: 'auto_pass', commandClass: 'C2' };
    store.append('s', [plain]);
    expect(client.sqlite.prepare('SELECT reviewer FROM approval_decisions').all()).toEqual([
      { reviewer: null },
    ]);
    expect(store.recent('s').rows).toEqual([plain]);
    expect('reviewer' in (store.recent('s').rows[0] ?? {})).toBe(false);
  });
  it('an explicit null is the same as none', () => {
    const { store } = open();
    store.append('s', [{ ...pass, scope: 'auto_pass', reviewer: null }]);
    expect(store.recent('s').total).toBe(1);
  });
  it('the scope reviewer_pass is refused when read back from a row that lacks the value (a hand-edited database)', () => {
    const { store, client } = open();
    store.append('s', [pass]);
    client.sqlite.prepare('UPDATE approval_decisions SET reviewer = NULL').run();
    expect(store.recent('s').rows).toEqual([]);
  });
});
