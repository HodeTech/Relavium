import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import { sessionChildUsage, removedSessionActivity, sessionChildInvocations } from './schema.js';
import { recordSessionActivity } from './session-activity.js';
import { createSessionStore, type SessionCostEntry } from './session-store.js';
import { createSessionUsageStore } from './session-usage-store.js';
import type { SessionChildOwner } from './session-child-usage.js';
import { SessionUsageError } from './session-usage-write.js';
import type { SessionUsageReceipt } from './session-usage-receipt.js';

let root: string;
let path: string;
let client: DbClient;
function open() {
  client = createClient(path);
  runMigrations(client.db, { dbPath: path });
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'relavium-child-usage-'));
  path = join(root, 'history.db');
  open();
  for (const id of ['r', 'other'])
    createSessionUsageStore(client.db).createFreshSession({
      id,
      agentSlug: 'chat',
      context: { workingDir: '/project', fsScopeTier: 'project' },
      createdAt: '2026-12-30T00:00:00.000Z',
    });
});
afterEach(() => {
  client.sqlite.close();
  rmSync(root, { recursive: true, force: true });
});
const register = (childRunId: string, parent?: SessionChildOwner, sessionId = 'r') =>
  createSessionUsageStore(client.db).registerChild({
    sessionId,
    childRunId,
    workerId: 'work-' + childRunId,
    ...(parent ? { parent } : {}),
  });
const read = (parentChildRunId?: string, after?: string) =>
  createSessionUsageStore(client.db).loadChildCosts({
    sessionId: 'r',
    ...(parentChildRunId ? { parentChildRunId } : {}),
    ...(after ? { after } : {}),
  });
const begin = (owner: SessionChildOwner, assignment = 1) =>
  createSessionUsageStore(client.db).beginInvocation({
    sessionId: 'r',
    model: 'example',
    producerId: 'p',
    dispatchId: 'd',
    round: 1,
    chainAttempt: 1,
    child: { owner, assignment },
  });
const cost = (usageReceipt: SessionUsageReceipt, priced = true): SessionCostEntry => ({
  id: 'cost-' + String(usageReceipt.invocation.ordinal),
  sessionId: 'r',
  model: 'example',
  inputTokens: 7,
  outputTokens: 2,
  cacheReadTokens: 3,
  cacheWriteTokens: 1,
  costMicrocents: priced ? 19 : 0,
  priced,
  ts: 1,
  usageReceipt,
});
const missing = {
  kind: 'incomplete',
  evidence: { kind: 'missing', reason: 'not_reported' },
} as const;

describe('delegated assignment accounting (ADR-0280)', () => {
  it('keeps one attributed charge across a follow-up, a late receipt, duplicates and two reopens', () => {
    const usage = createSessionUsageStore(client.db);
    const store = createSessionStore(client.db);
    const parent = register('a');
    const child = register('b', parent);
    const earlier = begin(child);
    expect(read('a')?.rows[0]).toMatchObject({ pendingInvocations: 1, calls: 0 });
    expect(usage.disposition(earlier, missing)).toBe(true);
    expect(usage.disposition(earlier, missing)).toBe(false);
    const newer = begin(child, 2);
    expect(read('a')?.rows[0]).toMatchObject({
      pendingInvocations: 1,
      unknownCalls: 1,
      assignments: 2,
    });
    expect(store.recordSessionCost(cost(newer, false))).toBe(true);
    expect(store.recordSessionCost(cost(earlier))).toBe(true);
    expect(store.recordSessionCost(cost(earlier))).toBe(false);
    expect(() => store.recordSessionCost({ ...cost(earlier), costMicrocents: 91 })).toThrow(
      SessionUsageError,
    );
    expect(client.db.select().from(sessionChildInvocations).all()).toHaveLength(0);
    expect(
      client.db.select().from(sessionChildUsage).orderBy(sessionChildUsage.assignment).all(),
    ).toMatchObject([
      { assignment: 1, costMicrocents: 19 },
      { assignment: 2, costMicrocents: 0, unpricedCalls: 1 },
    ]);
    for (let pass = 0; pass < 2; pass++) {
      client.sqlite.close();
      open();
      expect(read()?.rows).toMatchObject([
        { childRunId: 'a', depth: 1, calls: 0, costMicrocents: 0 },
      ]);
      expect(read('a')?.rows).toMatchObject([
        {
          childRunId: 'b',
          depth: 2,
          calls: 2,
          costMicrocents: 19,
          cacheReadTokens: 6,
          cacheWriteTokens: 2,
          inputTokens: 14,
          outputTokens: 4,
          unpricedCalls: 1,
          pendingInvocations: 0,
          unknownCalls: 0,
        },
      ]);
      expect(createSessionStore(client.db).loadSessionCostBreakdown('r').totalCostMicrocents).toBe(
        19,
      );
      expect(() => begin(child)).toThrow(SessionUsageError);
      expect(() => register('a')).toThrow(SessionUsageError);
    }
  });
  it('fails closed on duplicate allocation, a foreign or copied parent, invalid depth and cross-owner attempts', () => {
    const a = register('a'),
      b = register('b', a),
      c = register('c', b);
    const other = register('foreign', undefined, 'other');
    for (const invalid of [
      () => register('r'),
      () => register('other'),
      () => register('a', b),
      () => register('a', undefined, 'other'),
      () => register('d', c),
      () => register('d', other),
      () => register('d', { ...a }),
      () => begin({ ...a }),
      () => begin(other),
      () => begin(a, 0),
      () => begin(b, 1.1),
    ])
      expect(invalid).toThrow(SessionUsageError);
    expect(createSessionUsageStore(client.db).loadCoverage('r')).toMatchObject({
      coverage: { pendingInvocations: 0 },
    });
    expect(
      client.sqlite
        .prepare("SELECT usage_invocation_high_water FROM agent_sessions WHERE id='r'")
        .get(),
    ).toEqual({ usage_invocation_high_water: 0 });
    expect(read('b')?.rows).toMatchObject([{ childRunId: 'c', depth: 3 }]);
    expect(read('foreign')).toBeUndefined();
  });
  it('rolls back the root, coverage and child together when the root write fails, then accepts a retry', () => {
    const worker = register('a');
    const receipt = begin(worker);
    const store = createSessionStore(client.db);
    client.sqlite.exec(
      "CREATE TRIGGER block_entry BEFORE INSERT ON session_costs BEGIN SELECT RAISE(ABORT,'retry'); END",
    );
    expect(() => store.recordSessionCost(cost(receipt))).toThrow();
    expect(read()?.rows[0]).toMatchObject({ pendingInvocations: 1, calls: 0, costMicrocents: 0 });
    expect(store.loadSessionCostBreakdown('r').totalCostMicrocents).toBe(0);
    expect(client.db.select().from(sessionChildInvocations).all()).toHaveLength(1);
    client.sqlite.exec('DROP TRIGGER block_entry');
    expect(store.recordSessionCost(cost(receipt))).toBe(true);
    expect(read()?.rows[0]).toMatchObject({ pendingInvocations: 0, calls: 1, costMicrocents: 19 });
  });
  it('preserves uncertainty after live receipt retirement without retaining pending identities', () => {
    const worker = register('a');
    const usage = createSessionUsageStore(client.db);
    const first = begin(worker);
    usage.disposition(first, missing);
    usage.retire(first);
    usage.retire(begin(worker));
    expect(read()?.rows[0]).toMatchObject({ unknownCalls: 1, pendingInvocations: 1, calls: 0 });
    expect(client.db.select().from(sessionChildInvocations).all()).toHaveLength(0);
    expect(usage.loadCoverage('r')?.coverage).toMatchObject({
      unknownCalls: 1,
      pendingInvocations: 1,
    });
  });
  it('hides only the selected activity reference through eviction and keeps visible descendants', () => {
    const a = register('a');
    const b = register('b', a);
    createSessionStore(client.db).recordSessionCost(cost(begin(b)));
    const record = (refId: string) =>
      recordSessionActivity(client.db, {
        sessionId: 'r',
        kind: 'worker',
        refId,
        status: 'done',
        payloadJson: '{}',
        createdAt: 1,
        updatedAt: 1,
      });
    record(b.workerId);
    client.db
      .insert(removedSessionActivity)
      .values({
        id: 'id',
        sessionId: 'r',
        kind: 'worker',
        refId: a.workerId,
        status: 'done',
        payloadJson: '{}',
        createdAt: 1,
        updatedAt: 1,
        workingDir: '/project',
        operationId: 'op',
        removedAt: 2,
      })
      .run();
    expect(read()?.rows).toMatchObject([{ workerId: null, hasChildren: true }]);
    expect(read('a')?.rows).toMatchObject([{ workerId: b.workerId, costMicrocents: 19 }]);
    client.db.delete(removedSessionActivity).run();
    expect(read()?.rows).toMatchObject([{ workerId: null }]);
    record(a.workerId);
    expect(read()?.rows).toMatchObject([{ workerId: a.workerId }]);
    client.sqlite.exec("UPDATE agent_sessions SET deleted_at=42 WHERE id='r'");
    expect(read('a')).toBeUndefined();
    expect(() => register('c')).toThrow(SessionUsageError);
    client.sqlite.exec("UPDATE agent_sessions SET deleted_at=NULL WHERE id='r'");
    expect(read('a')?.rows[0]).toMatchObject({ costMicrocents: 19 });
  });
  it('keeps the report in tree order under the same root snapshot with a bounded projection', () => {
    const a = register('a');
    const b = register('c', a);
    register('d', b);
    register('b');
    const store = createSessionStore(client.db);
    store.recordSessionCost(cost(begin(b)));
    const summary = () => store.loadSessionCostBreakdown('r', { includeWorkers: true });
    expect(store.loadSessionCostBreakdown('r')).not.toHaveProperty('workers');
    expect(summary()).toMatchObject({
      totalCostMicrocents: 19,
      workers: {
        more: false,
        rows: [
          { childRunId: 'a', depth: 1, costMicrocents: 0 },
          { childRunId: 'c', depth: 2, costMicrocents: 19 },
          { childRunId: 'd', depth: 3, costMicrocents: 0 },
          { childRunId: 'b', depth: 1, costMicrocents: 0 },
        ],
      },
    });
    for (let i = 0; i < 196; i++) register('w' + String(i));
    expect(summary().workers?.more).toBe(false);
    register('z');
    expect(summary().workers?.rows).toHaveLength(200);
    expect(summary().workers?.more).toBe(true);
  });
  it('paginates direct children without counting grandchildren or duplicating the cursor', () => {
    for (let i = 0; i < 33; i++) register('w' + String(i).padStart(2, '0'));
    const page = read();
    expect(page?.rows).toHaveLength(32);
    expect(page?.more).toBe(true);
    expect(read(undefined, page?.rows.at(-1)?.childRunId)).toMatchObject({
      more: false,
      rows: [{ childRunId: 'w32' }],
    });
  });
});
