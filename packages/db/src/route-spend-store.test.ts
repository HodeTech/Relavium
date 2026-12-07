import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RouteSpendBasisSchema } from '@relavium/shared/route-spend-basis';
import { describe, expect, it } from 'vitest';

import { createClient, runMigrations } from './client.js';
import { createRouteSpendStore, RouteSpendStateError } from './route-spend-store.js';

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
