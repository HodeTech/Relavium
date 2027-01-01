import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, it, expect } from 'vitest';
import {
  createClient,
  runMigrations,
  createSessionUsageStore,
  createSessionReviewStore,
} from '@relavium/db';
import type { ReviewRequirement } from '@relavium/core';
import { admitRecovery, quoteRecovery, recoveryHistory } from './review-recovery.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanups.splice(0).reverse()) f();
});
function fixture(count: number) {
  const dir = mkdtempSync(join(tmpdir(), 'review-reader2-'));
  cleanups.push(() => rmSync(dir, { force: true, recursive: true }));
  const path = join(dir, 'history.db');
  const open = () => {
    const client = createClient(path);
    cleanups.push(() => client.sqlite.close());
    runMigrations(client.db, { dbPath: path });
    return client;
  };
  const { db, sqlite } = open();
  const ledger = createSessionUsageStore(db);
  ledger.createFreshSession({
    id: 's',
    agentSlug: 'chat',
    context: { workingDir: '/project', fsScopeTier: 'project' },
    createdAt: '2026-12-30T00:00:00.000Z',
  });
  let revision = 0;
  let shared = true;
  const policy = {
    live: true,
    consent: true,
    time: 200,
    get shared() {
      return shared;
    },
    set shared(value: boolean) {
      if (value !== shared) revision++;
      shared = value;
    },
  };
  const access = {
    sessionId: 's',
    project: 'a'.repeat(64),
    recipient: 'b'.repeat(64),
    current: () => policy.live,
    policyRevision: () => revision,
    now: () => policy.time,
    permits: (r: ReviewRequirement) =>
      policy.shared || !r.originals.some((o) => o.member === 'common'),
  };
  const plan: ReviewRequirement[] = Array.from({ length: count }, (_, i) => ({
    position: i + 1,
    section: 'checks',
    subject: 'row' + i,
    after: [],
    role: 'fixed',
    originals: [
      {
        member: i === 41 || i === 96 ? 'common' : 'entry' + i,
        version: 'v1',
        unit: 'ms',
        value: 4,
      },
    ],
  }));
  const writer = admitRecovery(db, access, plan, 50000, () => policy.consent);
  const next = (position: number, previous = 0) => {
    const child = ledger.registerChild({
      sessionId: 's',
      workerId: 'worker' + position + '-' + previous,
      childRunId: 'child' + position + '-' + previous,
    });
    const identity = writer.begin(position, previous, previous + 1, child);
    return (kind = 'equal') =>
      writer.capture(child, {
        ...identity,
        target: position,
        reader: 2,
        procedure: 'exact',
        depends: [],
        observations: kind === 'missing' || kind === 'false' ? [] : plan[position - 1]?.originals,
        verdict: kind === 'false' ? 'equal' : kind,
      });
  };
  return { open, db, sqlite, policy, plan, access, next, writer, key: writer.key };
}
it('separates attempts without usage from pending and unresolved calls on inspection', () => {
  const { db, key, access, next } = fixture(2);
  next(1)();
  next(2)('missing');
  const inspect = () => recoveryHistory(db, access).inspect(key);
  expect(inspect().exposure).toEqual({ unlinked: 2, pending: 0, unknown: 0, unpriced: 0 });
  expect(inspect().uncertain).toBe(2);
  expect(inspect().report.supported).toBe(1);
});
it('keeps transport uncertainty separate from known spend across a late usage update', () => {
  const { open, sqlite, access, key, next } = fixture(3);
  next(1)();
  next(2)('missing');
  next(3)('disputed');
  const reader = recoveryHistory(open().db, access);
  // Inject the persisted state from a dropped stream and a still pending sibling.
  sqlite.exec(`INSERT INTO session_child_usage
 (child_run_id,assignment,cost_microcents,calls,pending_invocations,unknown_calls,unpriced_calls)
 VALUES ('child1-0',1,47,1,0,1,0), ('child2-0',1,0,0,1,0,0), ('child3-0',1,0,1,0,0,1)`);
  const before = reader.inspect(key);
  expect(before).toMatchObject({
    cost: 47,
    attempts: 3,
    uncertain: 3,
    exposure: { pending: 1, unknown: 1, unlinked: 0, unpriced: 1 },
  });
  sqlite.exec(
    "UPDATE session_child_usage SET pending_invocations=0,calls=1,cost_microcents=19 WHERE child_run_id='child2-0'",
  );
  expect(before.unchanged()).toBe(false);
  for (let i = 0; i < 2; i++)
    expect(reader.inspect(key)).toMatchObject({
      cost: 66,
      attempts: 3,
      uncertain: 2,
      exposure: { pending: 0, unknown: 1, unlinked: 0, unpriced: 1 },
      report: { supported: 1 },
    });
});
it('rolls back capture if a permission callback revokes and restores its grant', () => {
  const { db, key, access, policy, next } = fixture(1);
  const settle = next(1);
  const original = access.permits;
  access.permits = () => {
    access.permits = original;
    policy.shared = false;
    policy.shared = true;
    return true;
  };
  expect(() => settle()).toThrow();
  expect(recoveryHistory(db, access).inspect(key).report.supported).toBe(0);
});
it('retires a writer and refuses whole-review removal across a policy change', () => {
  const { db, access, writer, policy, key, next } = fixture(1);
  next(1)();
  const history = recoveryHistory(db, access);
  const revision = history.inspect(key).revision;
  expect(() =>
    history.remove(key, revision, undefined, () => {
      policy.shared = false;
      policy.shared = true;
      return true;
    }),
  ).toThrow();
  expect(() => writer.ready()).toThrow();
  expect(history.list()).toHaveLength(1);
});
it.each(['stable', 'withdraw', 'race'])(
  'recovers an authorized local repair and rechecks shared authority · %s',
  (mode) => {
    const { open, policy, access, next, key, writer } = fixture(100);
    for (let n = 1; n <= 100; n++) next(n)(n <= 96 ? 'equal' : n === 100 ? 'disputed' : 'missing');
    const earlier = recoveryHistory(open().db, access).inspect(key);
    expect(earlier.report.supported).toBe(96);
    expect(earlier.report.results.slice(96).map((r) => r.state)).toEqual([
      'gap',
      'gap',
      'gap',
      'disputed',
    ]);
    const repair = next(97, 1);
    if (mode === 'race') {
      policy.shared = false;
      expect(() => repair()).toThrow();
      expect(() => writer.ready()).toThrow();
    } else {
      repair();
      const recovered = recoveryHistory(open().db, access).inspect(key);
      expect(recovered.report.supported).toBe(97);
      expect(recovered.report.results.slice(97).map((r) => r.state)).toEqual([
        'gap',
        'gap',
        'disputed',
      ]);
      expect(recovered.evidence(97)?.revision).toBe(2);
      if (mode === 'withdraw') policy.shared = false;
    }
    const latest = recoveryHistory(open().db, access).inspect(key);
    expect(latest.report.supported).toBe(mode === 'stable' ? 97 : 95);
    expect(
      latest.report.results
        .filter((r) => r.state === 'withheld' || r.state === 'gap')
        .map((r) => r.position),
    ).toEqual(mode === 'stable' ? [98, 99] : [42, 97, 98, 99]);
    expect(earlier.unchanged()).toBe(false);
    expect(latest.unchanged()).toBe(true);
    expect(latest.affected(3)).toEqual([3]);
    if (mode !== 'stable') expect(() => latest.affected(42)).toThrow();
    expect(earlier.evidence(42)).toBeUndefined();
    expect(latest.report.complete).toBe(false);
    writer.close();
  },
);
it('reconstructs each of 186 supported positions twice and detects stale views, damaged slots and expiry', () => {
  const { open, sqlite, policy, access, next, key, writer, db } = fixture(200);
  for (let n = 1; n <= 186; n++) next(n)();
  writer.close();
  const reader = recoveryHistory(open().db, access);
  expect(reader.list()).toHaveLength(1);
  const other = recoveryHistory(open().db, access);
  const first = reader.inspect(key);
  const second = other.inspect(key);
  expect(first.report).toEqual(second.report);
  expect(first.unchanged()).toBe(true);
  expect(second.unchanged()).toBe(true);
  expect(second.report).toMatchObject({ supported: 186, observations: 186, complete: false });
  expect(second.report.results.slice(186).every((r) => r.state === 'unstarted')).toBe(true);
  expect(first.evidence(186)?.position).toBe(186);
  sqlite.exec("UPDATE session_artifacts SET payload='broken' WHERE position=1");
  expect(first.unchanged()).toBe(false);
  expect(second.unchanged()).toBe(false);
  expect(first.evidence(2)).toBeUndefined();
  const damaged = reader.inspect(key);
  expect(damaged.report.supported).toBe(185);
  expect(damaged.report.results[0]?.state).toBe('lost');
  expect(reader.remove(key, damaged.revision, [3], () => false)).toBe(false);
  expect(reader.remove(key, damaged.revision, [3], () => true)).toBe(true);
  expect(reader.inspect(key).report.results[2]?.state).toBe('withdrawn');
  policy.live = false;
  expect(() => reader.list()).toThrow();
  expect(() => reader.inspect(key)).toThrow();
  policy.live = true;
  policy.time = 50000;
  expect(() => reader.inspect(key)).toThrow();
  expect(createSessionReviewStore(db, access.now).usage('s', key.operation)).toHaveLength(186);
}, 30000);
it('does not promote a supported label, cyclic manifest or consentless job', () => {
  const { next, db, access, key, plan } = fixture(2);
  next(1)('false');
  next(2)();
  expect(recoveryHistory(db, access).inspect(key).report.supported).toBe(1);
  expect(() => admitRecovery(db, access, plan, 1000, () => false)).toThrow();
  plan[0]?.after.push(2);
  expect(quoteRecovery(plan)).toBeUndefined();
});

it.each([2, 4])('revalidates the first source during last result check %i', (change) => {
  const { db, access, policy, next, key } = fixture(100);
  next(42)();
  next(100)();
  let last = 0;
  const reader = recoveryHistory(db, {
    ...access,
    permits: (row) => {
      if (row.position === 100 && ++last === change) policy.shared = false;
      return access.permits(row);
    },
  });
  expect(() => reader.inspect(key)).toThrow();
  expect(reader.inspect(key).report.results[41]?.state).toBe('withheld');
});

it('refuses selective removal on policy drift, invalidates another reader and permits a whole purge', () => {
  const { db, open, access, policy, next, key, writer } = fixture(100);
  next(42)();
  const late = next(97);
  const other = recoveryHistory(open().db, access);
  const reader = recoveryHistory(db, access);
  const view = other.inspect(key);
  expect(view.evidence(42)?.position).toBe(42);
  expect(() =>
    reader.remove(key, view.revision, [42], () => {
      policy.shared = false;
      return true;
    }),
  ).toThrow();
  expect(view.unchanged()).toBe(false);
  expect(view.evidence(42)).toBeUndefined();
  policy.shared = true;
  expect(other.inspect(key).evidence(42)?.position).toBe(42);
  expect(reader.remove(key, view.revision, [42], () => true)).toBe(true);
  expect(view.unchanged()).toBe(false);
  expect(view.evidence(42)).toBeUndefined();
  policy.shared = false;
  const remaining = other.inspect(key);
  expect(remaining.report.results[96]?.state).toBe('withheld');
  expect(reader.remove(key, remaining.revision, undefined, () => true)).toBe(true);
  expect(other.remove(key, remaining.revision, undefined, () => true)).toBe(false);
  expect(remaining.unchanged()).toBe(false);
  policy.shared = true;
  expect(() => late()).toThrow();
  expect(() => writer.ready()).toThrow();
  expect(other.list()).toEqual([]);
  expect(
    createSessionReviewStore(db, access.now)
      .usage('s', key.operation)
      .map((row) => row.position),
  ).toEqual([42, 97]);
});

it('never lets a cached page retain an expired or removed review or expose caller edits', () => {
  const { open, db, access, key, policy } = fixture(1);
  const reader = recoveryHistory(db, access);
  const other = recoveryHistory(open().db, access);
  const before = other.inspect(key);
  reader.page().entries.length = 0;
  expect(reader.list()).toHaveLength(1);
  other.remove(key, before.revision, undefined, () => true);
  expect(reader.list()).toEqual([]);
  policy.time = before.expiresAt;
  expect(reader.list()).toEqual([]);
});

it.each(['delete', 'expire'])('refuses stale history metadata on concurrent %s', (mode) => {
  const { open, db, access, policy, key } = fixture(1);
  const other = recoveryHistory(open().db, access);
  const before = other.inspect(key);
  let checks = 0;
  const reader = recoveryHistory(db, {
    ...access,
    current: () => {
      if (++checks === 2) {
        if (mode === 'expire') policy.time = before.expiresAt;
        else other.remove(key, before.revision, undefined, () => true);
      }
      return true;
    },
  });
  expect(() => reader.page()).toThrow();
  expect(reader.list()).toEqual([]);
});

it.each(['restored', 'inside'] as const)(
  'refuses a stale removal even if policy changed %s',
  (mode) => {
    const { db, sqlite, access, key, policy, next } = fixture(42);
    next(42)();
    let armed = false;
    const reader = recoveryHistory(db, {
      ...access,
      now: () => {
        if (armed && sqlite.inTransaction) policy.shared = false;
        return access.now();
      },
    });
    const before = reader.inspect(key);
    expect(() =>
      reader.remove(key, before.revision, [42], () => {
        armed = true;
        if (mode === 'restored') {
          policy.shared = false;
          policy.shared = true;
        }
        return true;
      }),
    ).toThrow();
    armed = false;
    policy.shared = true;
    expect(reader.inspect(key).evidence(42)?.position).toBe(42);
  },
);

it('refreshes an unchanged selection once if a different root writes during inspection', () => {
  const { open, db, access, key, next } = fixture(1);
  next(1)();
  const other = createSessionUsageStore(open().db);
  let written = false;
  const reader = recoveryHistory(db, {
    ...access,
    permits: () => {
      if (!written) {
        written = true;
        other.createFreshSession({
          id: 'unrelated',
          agentSlug: 'chat',
          context: { workingDir: '/project', fsScopeTier: 'project' },
          createdAt: '2026-12-30T00:00:00.000Z',
        });
      }
      return true;
    },
  });
  expect(reader.inspect(key).evidence(1)?.position).toBe(1);
  expect(written).toBe(true);
});

it('keeps the candidate page when a different chat writes between checks', () => {
  const { db, open, access, key } = fixture(1);
  const other = createSessionUsageStore(open().db);
  let checks = 0;
  const history = recoveryHistory(db, {
    ...access,
    current: () => {
      if (++checks === 2)
        other.createFreshSession({
          id: 'another',
          agentSlug: 'chat',
          context: { workingDir: '/project', fsScopeTier: 'project' },
          createdAt: '2026-12-30T00:00:00.000Z',
        });
      return true;
    },
  });
  expect(history.page().entries.map((e) => e.key)).toEqual([key]);
  expect(checks).toBeGreaterThan(2);
});
