import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RouteSpendBasisSchema } from '@relavium/shared/route-spend-basis';
import { describe, expect, it, vi } from 'vitest';

import { createClient, runMigrations, type DbClient } from './client.js';
import { createModelDiagnosticStore } from './model-diagnostic-store.js';
import {
  createRouteSpendStore,
  RouteSpendStateError,
  spendOwnerSha256,
} from './route-spend-store.js';

const now = Date.parse('2026-12-10T00:00:00Z');
const target = { provider: 'example-ai', route: 'default', model: 'Lab/Model' };
const check = {
  id: '00000000-0000-4000-8000-000000000001',
  provider: target.provider,
  model: target.model,
  routeKey: 'a'.repeat(64),
  operation: 'probe',
  bindingRevision: 2,
  startedAt: now,
  billing: 'provider-managed',
} as const;
const secondId = '00000000-0000-4000-8000-000000000002';
const cap = { unit: 'example-ai:CR', scale: 3, maximum: 300 };
const basis = RouteSpendBasisSchema.parse({
  version: 1,
  ...target,
  routeKey: check.routeKey,
  approvalRevision: 1,
  accountScopeSha256: 'b'.repeat(64),
  authority: { kind: 'operator', revisionSha256: 'c'.repeat(64) },
  price: {
    ...target,
    unit: cap.unit,
    scale: cap.scale,
    effectiveFrom: '2026-12-01T00:00:00Z',
    evidenceRef: 'fixture-rate',
    contextTiers: [],
    rates: ['input_tokens', 'output_tokens'].map((meter) => ({
      meter,
      amount: '0.1',
      per: 1_000_000,
      quantityUnit: 'tokens',
    })),
  },
  metering: {
    cachedInputPossible: false,
    useInputPriceForCacheRead: true,
    cacheWritePossible: false,
    separateReasoningPossible: false,
    mediaOutput: [],
  },
  limits: { inputTokens: 1_000_000, outputTokens: 1_000_000, requests: 1, media: {} },
  window: { from: now, to: now + 30_000 },
});
const priced = { ...check, billing: 'priced', basis, cap } as const;
const completed = {
  kind: 'complete',
  usage: { kind: 'complete', usage: { inputTokens: 100_000, outputTokens: 50_000 } },
} as const;
const missing = { kind: 'missing', reason: 'not_reported' } as const;
const pending = {
  status: 'pending',
  attempt: { status: 'pending_dispatch', reserved: 200, realized: null },
};

function expectRefusal(work: () => unknown, reason: RouteSpendStateError['reason']) {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(RouteSpendStateError);
    expect(error).toMatchObject({ reason });
    return;
  }
  expect.fail('Expected a diagnostic refusal.');
}

function withFile(test: (first: DbClient, second: DbClient) => void) {
  const directory = mkdtempSync(join(tmpdir(), 'relavium-diagnostics-'));
  const path = join(directory, 'history.db');
  const first = createClient(path);
  const second = createClient(path);
  try {
    runMigrations(first.db);
    test(first, second);
  } finally {
    if (first.sqlite.open) first.sqlite.close();
    second.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('diagnostic operations (ADR-0211)', () => {
  it('finds an older unresolved check across readers and refuses stale disclosure atomically', () => {
    withFile((first, second) => {
      const writer = createModelDiagnosticStore(first.db);
      const reader = createModelDiagnosticStore(second.db);
      const disclosed = { unresolved: reader.latestUnresolved(check) };
      const original = writer.begin(check, disclosed);
      writer.finish(original, now, { kind: 'unknown', usage: missing });
      for (let i = 3; i <= 54; i++) {
        const receipt = writer.begin({
          ...check,
          id: check.id.slice(0, -2) + String(i).padStart(2, '0'),
          startedAt: now + i,
        });
        writer.finish(receipt, now + i, completed);
      }
      expect(reader.recent().some((row) => row.id === check.id)).toBe(false);
      expect(reader.history(0)).toMatchObject({ more: true });
      expect(reader.history(0).rows[0]?.id).toBe(check.id);
      expect(reader.history(1).rows).toHaveLength(3);
      expect(reader.history(1).more).toBe(false);
      expect(reader.latestUnresolved(check)).toBe(check.id);
      expect(reader.latestUnresolved({ ...check, bindingRevision: 3 })).toBeNull();
      expect(reader.latestUnresolved({ ...check, model: 'Other' })).toBeNull();
      expectRefusal(
        () => reader.begin({ ...check, id: secondId }, disclosed),
        'already_dispatched',
      );
      expect(reader.get(secondId)).toBeUndefined();
      reader.begin({ ...check, id: secondId }, { unresolved: check.id });
      expect(writer.latestUnresolved(check)).toBe(secondId);
    });
  });
  it('seeks unresolved checks by the exact target in rowid order without sorting', () => {
    withFile(({ db, sqlite }) => {
      const store = createModelDiagnosticStore(db);
      store.begin(check);
      const spy = vi.spyOn(sqlite, 'prepare');
      let query: string | undefined;
      try {
        expect(store.latestUnresolved(check)).toBe(check.id);
        query = spy.mock.calls[0]?.[0];
      } finally {
        spy.mockRestore();
      }
      if (!query) throw new Error('Missing latestUnresolved statement');
      const plan = sqlite
        .prepare<unknown[], { detail: string }>(`EXPLAIN QUERY PLAN ${query}`)
        .all(check.provider, check.model, check.routeKey, check.bindingRevision, 1);
      expect(plan).toHaveLength(1);
      expect(plan[0]?.detail).toContain(
        'SEARCH model_diagnostics USING INDEX idx_model_diagnostic_unresolved',
      );
    });
  });

  it('classifies corrupt stored usage and billing evidence without exposing parser errors', () => {
    withFile(({ db, sqlite }) => {
      const store = createModelDiagnosticStore(db);
      store.finish(store.begin(priced), now + 1, completed);
      for (const malformed of ['private input', '{"invalid":"private input"}']) {
        sqlite.prepare('UPDATE model_diagnostics SET usage = ?').run(malformed);
        expectRefusal(() => store.history(0), 'conflicting_receipt');
      }
      sqlite.prepare('UPDATE model_diagnostics SET usage = ?').run(JSON.stringify(completed.usage));
      sqlite.exec("UPDATE route_spend_attempts SET basis_json = 'private input'");
      expectRefusal(() => store.get(priced.id), 'invalid_basis');
    });
  });

  it('survives a lost acknowledgement without another start or a second charge', () => {
    withFile((first, second) => {
      const left = createModelDiagnosticStore(first.db);
      const right = createModelDiagnosticStore(second.db);
      const receipt = left.begin(priced);
      expect(right.get(receipt.id)).toMatchObject(pending);
      expectRefusal(() => right.begin(priced), 'already_dispatched');
      const finished = left.finish(receipt, now + 2, completed);
      first.sqlite.close();
      expect(finished).toMatchObject({
        status: 'complete',
        attempt: { status: 'settled', realized: 15, unit: cap.unit },
      });
      expect(right.finish(receipt, now + 3, completed)).toEqual(finished);
      expectRefusal(
        () => right.finish(receipt, now + 4, { ...completed, usage: missing }),
        'conflicting_receipt',
      );
      expectRefusal(
        () => right.finish(receipt, now + 4, { ...completed, kind: 'refused' }),
        'conflicting_receipt',
      );
      expectRefusal(() => right.begin(priced), 'already_dispatched');
      expect(right.recent()).toEqual([finished]);
      const spending = createRouteSpendStore(second.db);
      expect(
        spending.nativeCreditSpending(spendOwnerSha256({ kind: 'diagnostic', id: check.id })),
      ).toMatchObject([{ held: 0, realized: 15 }]);
      for (const kind of ['run', 'session'] as const)
        expect(spending.nativeCreditSpending(spendOwnerSha256({ kind, id: check.id }))).toEqual([]);
    });
  });

  it('retains possible dispatch and blocks a second owner against the same account after restart', () => {
    withFile((first, second) => {
      const receipt = createModelDiagnosticStore(first.db).begin(priced);
      first.sqlite.close();
      const reopened = createClient(first.path);
      try {
        runMigrations(reopened.db);
        const store = createModelDiagnosticStore(reopened.db);
        expect(store.get(receipt.id)).toMatchObject(pending);
        expectRefusal(() => store.begin(priced), 'already_dispatched');
        const usage = {
          kind: 'partial',
          reason: 'interrupted',
          known: { inputTokens: 5 },
        } as const;
        expect(store.finish(receipt, now + 1, { kind: 'unknown', usage })).toMatchObject({
          status: 'unknown',
          usage,
          attempt: { status: 'uncertain', reserved: 200, realized: null },
        });
        expectRefusal(
          () => store.finish(receipt, now + 2, { kind: 'unsent' }),
          'conflicting_receipt',
        );
        expectRefusal(() => store.begin({ ...priced, id: secondId }), 'cap_exhausted');
        expect(store.get(secondId)).toBeUndefined();
        expectRefusal(
          () =>
            createRouteSpendStore(second.db).reserve({
              basis,
              cap,
              now,
              ownerScopeSha256: spendOwnerSha256({ kind: 'run', id: secondId }),
              invocationId: secondId,
            }),
          'cap_exhausted',
        );
      } finally {
        reopened.sqlite.close();
      }
    });
  });

  it('commits the owner and money together even with a failed local write', () => {
    withFile((first, second) => {
      const store = createModelDiagnosticStore(first.db);
      const ledger = createRouteSpendStore(second.db);
      expectRefusal(() => first.db.transaction(() => store.begin(priced)), 'storage_unavailable');
      expectRefusal(
        () => store.begin({ ...priced, routeKey: 'e'.repeat(64) }),
        'conflicting_receipt',
      );
      expect(store.get(check.id)).toBeUndefined();
      expect(ledger.attempt(check.id)).toBeUndefined();
      const receipt = store.begin(priced);
      expectRefusal(
        () => ledger.settle(check.id, now + 1, { kind: 'unsent' }),
        'conflicting_receipt',
      );
      expectRefusal(
        () => store.finish({ ...receipt, bindingRevision: 3 }, now + 1, completed),
        'conflicting_receipt',
      );
      first.sqlite.exec(
        "CREATE TEMP TRIGGER fail_finish BEFORE UPDATE ON model_diagnostics BEGIN SELECT RAISE(ABORT,'fixture write'); END",
      );
      expect(() => store.finish(receipt, now + 2, completed)).toThrow();
      expect(createModelDiagnosticStore(second.db).get(check.id)).toMatchObject(pending);
      expectRefusal(() => store.begin(priced), 'already_dispatched');
      first.sqlite.exec('DROP TRIGGER fail_finish');
      expect(store.finish(receipt, now + 2, completed)).toMatchObject({
        status: 'complete',
        attempt: { realized: 15 },
      });
    });
  });

  it('separates successful execution from missing cost and keeps provider-managed use unpriced', () => {
    withFile((first, second) => {
      const store = createModelDiagnosticStore(first.db);
      const receipt = store.begin(check);
      const outcome = { kind: 'complete', usage: missing } as const;
      expect(store.finish(receipt, now + 1, outcome)).toMatchObject({
        status: 'complete',
        usage: missing,
        attempt: null,
      });
      const metered = store.begin({ ...priced, id: secondId });
      expect(store.finish(metered, now + 2, outcome)).toMatchObject({
        status: 'complete',
        usage: missing,
        attempt: { status: 'uncertain', realized: null },
      });
      const reader = createModelDiagnosticStore(second.db);
      expect(reader.recent().map((row) => row.id)).toEqual([secondId, check.id]);
      first.sqlite.exec('DELETE FROM route_spend_attempts');
      expectRefusal(() => reader.get(secondId), 'conflicting_receipt');
    });
  });

  it('releases proven unsent exposure and retains missing usage on a provider refusal', () => {
    withFile((first) => {
      const store = createModelDiagnosticStore(first.db);
      const receipt = store.begin(priced);
      expect(store.finish(receipt, now, { kind: 'unsent' })).toMatchObject({
        status: 'refused',
        usage: null,
        attempt: { status: 'released' },
      });
      expect(store.finish(receipt, now + 1, { kind: 'unsent' })).toMatchObject({ finishedAt: now });
      const second = store.begin({ ...priced, id: secondId });
      expect(store.finish(second, now + 2, { kind: 'refused', usage: missing })).toMatchObject({
        status: 'refused',
        usage: missing,
        attempt: { status: 'uncertain' },
      });
    });
  });
});
