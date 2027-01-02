import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { KnownUsageQuantities } from '@relavium/shared';
import {
  NON_METERED_ROUTE_EVIDENCE,
  RouteSpendBasisSchema,
} from '@relavium/shared/route-spend-basis';
import { describe, expect, it, vi } from 'vitest';

import { createClient, runMigrations } from './client.js';
import { unsettledSessions } from './history-archive-store.js';
import {
  createRouteSpendStore,
  RouteSpendStateError,
  spendOwnerSha256,
  spendUsageSha256,
} from './route-spend-store.js';
import { createSessionStore } from './session-store.js';
import { createSessionUsageStore } from './session-usage-store.js';

const ownerScopeSha256 = 'a'.repeat(64);
const account = 'b'.repeat(64);
const now = Date.parse('2026-12-07T12:00:00Z');
const id = (index: number) => '00000000-0000-4000-8000-' + String(index).padStart(12, '0');

function expectRefusal(run: () => unknown, reason: RouteSpendStateError['reason']): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(RouteSpendStateError);
    expect(error).toMatchObject({ reason });
    return;
  }
  throw new Error('Expected a route spending refusal.');
}

function exampleBasis(unit = 'USD', scale = 8, accountScopeSha256 = account) {
  return RouteSpendBasisSchema.parse({
    version: 1,
    provider: 'fixture-ai',
    route: 'default',
    model: 'Lab/Model',
    routeKey: 'c'.repeat(64),
    approvalRevision: 1,
    accountScopeSha256,
    authority: { kind: 'operator', revisionSha256: 'd'.repeat(64) },
    price: {
      provider: 'fixture-ai',
      route: 'default',
      model: 'Lab/Model',
      unit,
      scale,
      effectiveFrom: '2026-12-06T00:00:00Z',
      rates: [
        { meter: 'input_tokens', amount: '0.1', per: 1_000_000, quantityUnit: 'tokens' },
        { meter: 'output_tokens', amount: '0.1', per: 1_000_000, quantityUnit: 'tokens' },
      ],
      evidenceRef: 'fixture-rate',
      contextTiers: [],
    },
    metering: {
      cachedInputPossible: false,
      useInputPriceForCacheRead: true,
      cacheWritePossible: false,
      separateReasoningPossible: false,
      mediaOutput: [],
    },
    limits: {
      inputTokens: unit === 'USD' ? 100 : 1_000_000,
      outputTokens: unit === 'USD' ? 100 : 1_000_000,
      requests: 1,
      media: {},
    },
    window: { from: now, to: now + 30_000 },
  });
}

function withFile(
  checks: (
    left: ReturnType<typeof createRouteSpendStore>,
    right: ReturnType<typeof createRouteSpendStore>,
  ) => void,
) {
  const directory = mkdtempSync(join(tmpdir(), 'relavium-route-spend-'));
  const path = join(directory, 'history.db');
  const first = createClient(path);
  const second = createClient(path);
  try {
    runMigrations(first.db);
    checks(createRouteSpendStore(first.db), createRouteSpendStore(second.db));
  } finally {
    second.sqlite.close();
    first.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('route spending receipts', () => {
  it('reviews only this session’s open USD receipts without changing release or recovery evidence', () => {
    withFile((left, right) => {
      const sessionId = 'this-chat';
      const scope = spendOwnerSha256({ kind: 'session', id: sessionId });
      const input = {
        ownerScopeSha256: scope,
        now,
        basis: exampleBasis(),
        dispatchIntent: true as const,
      };
      left.reserve({ ...input, invocationId: id(1) });
      left.settle(id(1), now + 1, { kind: 'uncertain' });
      left.reserve({ ...input, invocationId: id(2) });
      left.reserve({ ...input, invocationId: id(3) });
      left.settle(id(3), now + 1, { kind: 'unsent' });
      left.reserve({ ...input, invocationId: id(4), ownerScopeSha256, runNodeId: 'scout' });
      expect(right.readUsdExposure(ownerScopeSha256)).toMatchObject([
        { model: 'Lab/Model', runNodeId: 'scout' },
      ]);
      const before = right.readUsdExposure(scope);
      const fields = {
        provider: 'fixture-ai',
        route: 'default',
        model: 'Lab/Model',
        amount: 2000,
        at: now,
      };
      expect(right.reviewSessionUsdReceipts(sessionId)).toEqual([
        { ...fields, localId: id(2), status: 'pending_dispatch' },
        { ...fields, localId: id(1), status: 'uncertain' },
      ]);
      expect(left.readUsdExposure(scope)).toEqual(before);
    });
  });

  it('separates reviewed zero-price attempts from open receipts even after settlement', () => {
    withFile((writer, reader) => {
      const sessionId = 'mixed-session';
      const scope = spendOwnerSha256({ kind: 'session', id: sessionId });
      const basis = exampleBasis();
      const price = {
        ...basis.price,
        rates: basis.price.rates.map((rate) => ({ ...rate, amount: '0' })),
      };
      const input = { ownerScopeSha256: scope, now, dispatchIntent: true as const };
      writer.reserve({ ...input, invocationId: id(1), basis: { ...basis, price } });
      expect(reader.reviewSessionNoChargeAttempt(sessionId)).toBeUndefined();
      writer.reserve({
        ...input,
        invocationId: id(2),
        basis: { ...basis, price: { ...price, evidenceRef: NON_METERED_ROUTE_EVIDENCE } },
      });
      expect(reader.reviewSessionNoChargeAttempt('another')).toBeUndefined();
      expect(reader.reviewSessionNoChargeAttempt(sessionId)).toBe('unconfirmed');
      writer.settle(id(2), now + 1, {
        kind: 'measured',
        usage: { kind: 'missing', reason: 'not_reported' },
        from: now,
        to: now + 1,
      });
      writer.reserve({ ...input, invocationId: id(3), basis });
      expect(reader.reviewSessionNoChargeAttempt(sessionId)).toBe('settled');
      expect(reader.reviewSessionUsdReceipts(sessionId)).toMatchObject([
        { localId: id(3), amount: 2000 },
      ]);
    });
  });

  it('settles a reviewed no-charge route without completing missing usage', () => {
    withFile((store) => {
      const basis = exampleBasis();
      const price = {
        ...basis.price,
        evidenceRef: NON_METERED_ROUTE_EVIDENCE,
        rates: basis.price.rates.map((rate) => ({ ...rate, amount: '0' })),
      };
      const usage = { kind: 'missing', reason: 'not_reported' } as const;
      store.reserve({ invocationId: id(1), ownerScopeSha256, basis: { ...basis, price }, now });
      store.markDispatch(id(1), now + 1);
      const row = store.settle(id(1), now + 2, {
        kind: 'measured',
        usage,
        from: now + 1,
        to: now + 2,
      });
      expect(row).toMatchObject({ status: 'settled', realized: 0 });
      expect(row.outcomeJson).toContain('"kind":"missing"');

      store.reserve({ invocationId: id(2), ownerScopeSha256, basis, now });
      store.markDispatch(id(2), now + 1);
      expect(
        store.settle(id(2), now + 2, { kind: 'measured', usage, from: now + 1, to: now + 2 }),
      ).toMatchObject({ status: 'uncertain', realized: null });

      const partialCases: readonly [number, KnownUsageQuantities, boolean][] = [
        [3, { inputTokens: 70, cacheReadTokens: 20 }, false],
        [4, { inputTokens: 80, cacheReadTokens: 21 }, true],
        [5, { outputTokens: 101 }, true],
        [6, { reasoningTokens: 101 }, true],
        [
          7,
          { mediaUnits: [{ modality: 'audio', direction: 'output', unit: 'second', units: 1 }] },
          true,
        ],
        [
          8,
          { mediaUnits: [{ modality: 'audio', direction: 'output', unit: 'count', units: 4 }] },
          true,
        ],
      ];
      for (const [index, known, overLimit] of partialCases) {
        const invocationId = id(index);
        store.reserve({ invocationId, ownerScopeSha256, basis: { ...basis, price }, now });
        store.markDispatch(invocationId, now + 1);
        const result = store.settle(invocationId, now + 2, {
          kind: 'measured',
          usage: { kind: 'partial', known, reason: 'missing_fields' },
          from: now + 1,
          to: now + 2,
        });
        expect(result).toMatchObject(
          overLimit ? { status: 'uncertain', realized: null } : { status: 'settled', realized: 0 },
        );
        expect(result.outcomeJson).toContain('"kind":"partial"');
      }
      for (const [index, reason] of [
        [9, 'invalid_fields'],
        [10, 'contradictory_fields'],
        [11, 'interrupted'],
      ] as const) {
        const invocationId = id(index);
        store.reserve({ invocationId, ownerScopeSha256, basis: { ...basis, price }, now });
        store.markDispatch(invocationId, now + 1);
        expect(
          store.settle(invocationId, now + 2, {
            kind: 'measured',
            usage: { kind: 'partial', known: { outputTokens: 2 }, reason },
            from: now + 1,
            to: now + 2,
          }),
        ).toMatchObject({ status: 'uncertain', realized: null });
      }
    });
  });

  it('reserves atomically across handles and settles only once against the frozen basis', () => {
    withFile((left, right) => {
      const input = {
        invocationId: id(1),
        ownerScopeSha256,
        basis: exampleBasis(),
        cap: { unit: 'USD', scale: 8, maximum: 3500 },
        now,
      };
      expect(left.reserve(input)).toMatchObject({ kind: 'reserved', attempt: { reserved: 2000 } });
      expect(right.reserve(input)).toMatchObject({ kind: 'existing' });
      expectRefusal(() => right.reserve({ ...input, invocationId: id(2) }), 'cap_exhausted');
      expect(left.markDispatch(id(1), now + 1)).toMatchObject({ status: 'pending_dispatch' });
      expectRefusal(() => right.markDispatch(id(1), now + 1), 'already_dispatched');
      const measured = {
        kind: 'measured',
        usage: { kind: 'complete', usage: { inputTokens: 60, outputTokens: 80 } },
        from: now + 1,
        to: now + 2,
      } as const;
      const settled = left.settle(id(1), now + 2, measured);
      expect(settled).toMatchObject({ status: 'settled', realized: 1400 });
      expect(right.settle(id(1), now + 2, measured)).toEqual(settled);
      expectRefusal(
        () =>
          right.settle(id(1), now + 2, {
            ...measured,
            usage: { kind: 'complete', usage: { inputTokens: 61, outputTokens: 79 } },
          }),
        'conflicting_receipt',
      );
      expect(right.reserve({ ...input, invocationId: id(2) })).toMatchObject({ kind: 'reserved' });
    });
  });

  it('holds uncertain native credits across owners and refuses a different credit scale', () => {
    withFile((left, right) => {
      const basis = exampleBasis('fixture-ai:CR', 3);
      const auth = { invocationId: id(1), ownerScopeSha256, basis, now };
      expectRefusal(() => left.reserve(auth), 'cap_required');
      const input = { ...auth, cap: { unit: 'fixture-ai:CR', scale: 3, maximum: 300 } };
      expect(left.reserve(input)).toMatchObject({ kind: 'reserved', attempt: { reserved: 200 } });
      left.markDispatch(id(1), now);
      left.settle(id(1), now, { kind: 'uncertain' });
      expectRefusal(
        () => right.reserve({ ...input, invocationId: id(2), ownerScopeSha256: 'e'.repeat(64) }),
        'cap_exhausted',
      );
      expectRefusal(
        () =>
          right.reserve({
            ...input,
            invocationId: id(2),
            basis: exampleBasis('fixture-ai:CR', 2),
            cap: { ...input.cap, scale: 2 },
          }),
        'cap_mismatch',
      );
      expect(
        right.reserve({
          ...input,
          invocationId: id(2),
          basis: exampleBasis('fixture-ai:CR', 3, 'f'.repeat(64)),
        }),
      ).toMatchObject({ kind: 'reserved' });
    });
  });

  it('enforces the workflow and native account caps against the same reserved credit exposure', () => {
    withFile((left, right) => {
      const basis = exampleBasis('fixture-ai:CR', 3);
      const input = {
        invocationId: id(1),
        ownerScopeSha256,
        basis,
        now,
        cap: { unit: 'fixture-ai:CR', scale: 3, maximum: 500 },
        ownerCreditMaximum: 200,
      };
      expect(left.reserve(input)).toMatchObject({ kind: 'reserved', attempt: { reserved: 200 } });
      left.markDispatch(id(1), now);
      left.settle(id(1), now, { kind: 'uncertain' });
      expectRefusal(() => right.reserve({ ...input, invocationId: id(2) }), 'cap_exhausted');
      expect(
        right.reserve({ ...input, invocationId: id(2), ownerScopeSha256: 'e'.repeat(64) }),
      ).toMatchObject({ kind: 'reserved' });
      expectRefusal(
        () => right.reserve({ ...input, invocationId: id(3), ownerScopeSha256: 'f'.repeat(64) }),
        'cap_exhausted',
      );
    });
  });
});

describe('session accounting for a governed request', () => {
  it('enforces shared USD headroom across two concurrent session handles', () => {
    const directory = mkdtempSync(join(tmpdir(), 'relavium-session-usd-'));
    const path = join(directory, 'history.db');
    const first = createClient(path);
    const second = createClient(path);
    try {
      runMigrations(first.db);
      const sessionId = 'session-usd-fixture';
      createSessionUsageStore(first.db).createFreshSession({
        id: sessionId,
        agentSlug: 'chatter',
        context: { workingDir: '/work', fsScopeTier: 'sandboxed' },
        createdAt: new Date(now).toISOString(),
      });
      const quote = {
        ownerScopeSha256: spendOwnerSha256({ kind: 'session', id: sessionId }),
        basis: exampleBasis(),
        now,
        dispatchIntent: true as const,
        sessionUsdCap: { id: sessionId, maximum: 3500 },
      };
      const a = createRouteSpendStore(first.db);
      const b = createRouteSpendStore(second.db);
      expect(a.reserve({ ...quote, invocationId: id(7) })).toMatchObject({
        attempt: { reserved: 2000 },
      });
      expectRefusal(() => b.reserve({ ...quote, invocationId: id(8) }), 'session_cap_exhausted');
      a.settle(id(7), now, { kind: 'unsent' });
      expect(b.reserve({ ...quote, invocationId: id(8) })).toMatchObject({
        attempt: { reserved: 2000 },
      });
    } finally {
      second.sqlite.close();
      first.sqlite.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('allows only verifiable free incomplete receipts after usage retires, across pages', () => {
    const opened = createClient(':memory:');
    try {
      runMigrations(opened.db);
      const usage = createSessionUsageStore(opened.db);
      const spending = createRouteSpendStore(opened.db);
      const sessionId = 'local-session';
      usage.createFreshSession({
        id: sessionId,
        agentSlug: 'chatter',
        context: { workingDir: '/work', fsScopeTier: 'sandboxed' },
        createdAt: new Date(now).toISOString(),
      });
      const basis = exampleBasis();
      const price = {
        ...basis.price,
        evidenceRef: NON_METERED_ROUTE_EVIDENCE,
        rates: basis.price.rates.map((rate) => ({ ...rate, amount: '0' })),
      };
      const blocked = () => unsettledSessions(opened.db, [sessionId]).has(sessionId);
      for (let i = 1; i <= 65; i++) {
        const receipt = usage.beginInvocation({
          sessionId,
          model: basis.model,
          producerId: id(300),
          dispatchId: id(400 + i),
          round: 1,
          chainAttempt: 1,
        });
        const evidence =
          i === 1
            ? ({ kind: 'partial', reason: 'missing_fields', known: { inputTokens: 10 } } as const)
            : ({ kind: 'missing', reason: 'not_reported' } as const);
        spending.reserve({
          invocationId: id(i),
          ownerScopeSha256: spendOwnerSha256({ kind: 'session', id: sessionId }),
          usageSha256: spendUsageSha256(receipt.invocation),
          now,
          basis: { ...basis, price },
          dispatchIntent: true,
        });
        spending.settle(id(i), now + 1, {
          kind: 'measured',
          from: now,
          to: now + 1,
          usage: evidence,
        });
        usage.disposition(receipt, { kind: 'incomplete', evidence });
        if (i === 1) expect(blocked()).toBe(true);
        usage.retire(receipt);
      }
      const spy = vi.spyOn(opened.sqlite, 'prepare');
      expect(blocked()).toBe(false);
      const calls = spy.mock.calls.map(([query]) => query);
      spy.mockRestore();
      opened.sqlite.exec('SAVEPOINT conflicting');
      opened.sqlite.exec('UPDATE agent_sessions SET usage_unknown_calls=0');
      expect(blocked()).toBe(true);
      opened.sqlite.exec('ROLLBACK TO conflicting; RELEASE conflicting');
      const next = calls.find(
        (query) =>
          /route_spend_attempts/.test(query) && /order by/i.test(query) && query.includes('>'),
      );
      if (!next) throw new Error('Missing later spend page');
      const plan = opened.sqlite
        .prepare<unknown[], { detail: string }>('EXPLAIN QUERY PLAN ' + next)
        .all(...Array.from(next.matchAll(/\?/g), () => null))
        .map((row) => row.detail)
        .join(' ');
      expect(plan).toMatch(/idx_route_spend_owner .*created_at.*>/i);
      expect(plan).not.toMatch(/SCAN route_spend_attempts|TEMP B-TREE/);
      expect(spending.attempt(id(1))?.sessionCostAcknowledgedAt).toBeNull();
      for (const change of [
        'basis_sha256=lower(hex(zeroblob(32)))',
        'usage_sha256=NULL',
        "outcome_json='{}'",
        "outcome_json=json_set(outcome_json,'$.to',0)",
        `outcome_json=json_set(outcome_json,'$.usage',json('{"kind":"complete","usage":{"inputTokens":1,"outputTokens":1}}'))`,
        "model='other'",
      ]) {
        opened.sqlite.exec('SAVEPOINT corrupt');
        opened.sqlite
          .prepare('UPDATE route_spend_attempts SET ' + change + ' WHERE id = ?')
          .run(id(65));
        expect(blocked(), change).toBe(true);
        opened.sqlite.exec('ROLLBACK TO corrupt; RELEASE corrupt');
      }
      opened.sqlite.exec('UPDATE session_usage_coverage SET unknown_calls=64');
      expect(blocked()).toBe(true);
    } finally {
      opened.sqlite.close();
    }
  });

  it('requires a committed actual-cost write even if pending usage was retired', () => {
    const opened = createClient(':memory:');
    try {
      runMigrations(opened.db);
      const usage = createSessionUsageStore(opened.db);
      const spending = createRouteSpendStore(opened.db);
      const sessionId = 'route-fixture-session';
      usage.createFreshSession({
        id: sessionId,
        agentSlug: 'chatter',
        context: { workingDir: '/work', fsScopeTier: 'sandboxed' },
        createdAt: new Date(now).toISOString(),
      });
      const scope = spendOwnerSha256({ kind: 'session', id: sessionId });
      const append = (index: number) => {
        const usageReceipt = usage.beginInvocation({
          sessionId,
          model: 'Lab/Model',
          producerId: id(300),
          dispatchId: id(400 + index),
          round: 1,
          chainAttempt: 1,
        });
        spending.reserve({
          invocationId: id(index),
          ownerScopeSha256: scope,
          usageSha256: spendUsageSha256(usageReceipt.invocation),
          now,
          basis: exampleBasis(),
          dispatchIntent: true,
        });
        spending.settle(id(index), now + 1, {
          kind: 'measured',
          from: now,
          to: now + 1,
          usage: { kind: 'complete', usage: { inputTokens: 60, outputTokens: 80 } },
        });
        return usageReceipt;
      };
      usage.retire(append(1));
      expect(spending.readUsdExposure(scope)).toMatchObject([
        { sessionCostAcknowledgedAt: null, realized: 1400, model: 'Lab/Model', runNodeId: null },
      ]);
      const usageReceipt = append(2);
      const cost = {
        id: id(9),
        sessionId,
        model: 'Lab/Model',
        inputTokens: 60,
        outputTokens: 80,
        costMicrocents: 1400,
        priced: true,
        ts: now + 1,
        usageReceipt,
      };
      const sessions = createSessionStore(opened.db);
      opened.sqlite.exec(
        "CREATE TEMP TRIGGER fail_route_cost BEFORE INSERT ON session_costs BEGIN SELECT RAISE(ABORT, 'fixture write'); END",
      );
      expect(() => sessions.recordSessionCost(cost)).toThrow();
      expect(spending.attempt(id(2))?.sessionCostAcknowledgedAt).toBeNull();
      opened.sqlite.exec('DROP TRIGGER fail_route_cost');
      expect(sessions.recordSessionCost(cost)).toBe(true);
      expect(spending.attempt(id(2))?.sessionCostAcknowledgedAt).toBe(now + 1);
      expect(spending.attempt(id(1))?.sessionCostAcknowledgedAt).toBeNull();
      expect(spending.reviewSessionUsdReceipts(sessionId)).toMatchObject([
        { localId: id(1), status: 'settled', amount: 1400 },
      ]);
    } finally {
      opened.sqlite.close();
    }
  });
});
