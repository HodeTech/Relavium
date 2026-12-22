import { describe, expect, it } from 'vitest';

import { readManagedAccount } from './account.js';

const asOf = '2026-06-07T12:00:00Z';
const expires = '2026-06-07T12:02:00Z';
const context = {
  owner: 'alice',
  version: 'pilot-2',
  now: Date.parse(asOf),
  previous: null,
} as const;
const legacy = { ...context, version: 'pilot-1' } as const;
const active = {
  state: 'active',
  interval: 'period',
  start: '2026-06-07T11:00:00Z',
  reset: '2026-06-07T16:00:00Z',
  usedBps: 317,
};
const pending = { state: 'uncertain', operation: 'op', candidate: asOf };
const body = {
  kind: 'account',
  owner: 'alice',
  term: 'term',
  revision: 8,
  plan: 'free',
  short: active,
};
const current = { version: context.version, asOf, expires, body };
const unsupported = { kind: 'refused', reason: 'unsupported' };
const stale = { kind: 'refused', reason: 'stale' };
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
const message = (short: unknown, plan = 'free') => ({ ...current, body: { ...body, plan, short } });

describe('isolated Managed account observations', () => {
  it.each([
    ['ultra', { state: 'absent' }],
    ['max', { state: 'absent' }],
    ['one', { state: 'unopened', next: 'first', usedBps: 0 }],
    ['plus', { state: 'unopened', next: 'next', usedBps: 0 }],
    ['free', { ...active, usedBps: 0 }],
    ['free', { ...active, usedBps: 9999 }],
    ['pro', { ...active, state: 'exhausted', usedBps: 10000 }],
  ] as const)('preserves the %s window %j in both accounts', (plan, short) => {
    for (const scope of [legacy, context]) {
      const snapshot = { ...message(short, plan), version: scope.version };
      expect(readManagedAccount(encode(snapshot), scope)).toEqual({ kind: 'observed', snapshot });
    }
  });

  it('keeps uncertainty across restore and requires a current attempt before lookup', () => {
    const previous = { ...message(pending), version: legacy.version };
    const next = message({ ...pending, attempt: 'try' });
    expect(readManagedAccount(encode(previous), legacy)).toEqual({
      kind: 'pending',
      snapshot: previous,
      lookup: null,
    });
    expect(readManagedAccount(encode(previous), context)).toEqual(unsupported);
    expect(readManagedAccount(encode(next), legacy)).toEqual(unsupported);
    expect(readManagedAccount(encode(message(pending)), context)).toEqual(unsupported);
    expect(readManagedAccount(encode({ ...next, version: legacy.version }), legacy)).toEqual(
      unsupported,
    );
    expect(readManagedAccount(encode(next), { ...context, previous })).toEqual(stale);
    const snapshot = { ...next, body: { ...next.body, revision: 9 } };
    expect(readManagedAccount(encode(snapshot), { ...context, previous })).toEqual({
      kind: 'pending',
      snapshot,
      lookup: { owner: 'alice', operation: 'op', attempt: 'try' },
    });
    expect(readManagedAccount(encode(previous), { ...legacy, previous: snapshot })).toEqual(stale);
  });

  it('compares integer values independently of their JSON spelling', () => {
    const snapshot = message({ ...active, pausedSeconds: 3600, reset: '2026-06-07T17:00:00Z' });
    const wire = JSON.stringify(snapshot)
      .replace('"revision":8', '"revision":8.0')
      .replace('"pausedSeconds":3600', '"pausedSeconds":36e2');
    expect(readManagedAccount(Buffer.from(wire), { ...context, previous: snapshot })).toEqual({
      kind: 'observed',
      snapshot,
    });
    expect(readManagedAccount(Buffer.from(wire.replace('36e2', '36e-2')), context)).toEqual(
      unsupported,
    );
  });

  it('rejects an impossible error lifetime before classifying a stale reply', () => {
    const error = {
      version: 'pilot-1',
      asOf,
      body: { kind: 'error', correlation: 'id', reason: 'denied' },
    };
    for (const end of [asOf, active.start]) {
      expect(readManagedAccount(encode({ ...error, expires: end }), context)).toEqual(unsupported);
    }
  });

  it('honors the server pause without changing the original start or silently downgrading', () => {
    const snapshot = message({ ...active, pausedSeconds: 3600, reset: '2026-06-07T17:00:00Z' });
    expect(readManagedAccount(encode(snapshot), context)).toEqual({ kind: 'observed', snapshot });
    expect(readManagedAccount(encode({ ...snapshot, version: 'pilot-1' }), legacy)).toEqual(
      unsupported,
    );
  });

  it.each([
    { state: 'absent' },
    { state: 'unknown' },
    { state: 'unopened', usedBps: 0 },
    { ...active, usedBps: 10000 },
    { ...active, usedBps: -1 },
    { ...active, usedBps: 0.1 },
    { ...active, state: 'exhausted' },
    { ...active, pausedSeconds: 0 },
    { ...active, pausedSeconds: 60 },
    { ...active, start: '2026-06-07T12:01:00Z', reset: '2026-06-07T17:01:00Z' },
    { ...active, start: '2026-06-07T07:01:59Z', reset: '2026-06-07T12:01:59Z' },
    { ...pending, attempt: 'try', candidate: expires },
    { ...pending, attempt: '' },
  ])('refuses inconsistent window %j', (short) => {
    expect(readManagedAccount(encode(message(short)), context)).toEqual(unsupported);
  });

  it('requires a trusted owner and a complete valid high-water mark after a restart', () => {
    const wire = encode(current);
    expect(readManagedAccount(wire, { ...context, owner: 'bob' })).toEqual({
      kind: 'refused',
      reason: 'denied',
    });
    for (const previous of [
      undefined,
      7,
      {},
      { ...current, body: { ...body, owner: 'bob', revision: 7 } },
      { ...current, body: { ...body, revision: 9 } },
      { ...current, body: { ...body, term: 'another' } },
      message({ ...active, usedBps: 318 }),
    ]) {
      expect(readManagedAccount(wire, { ...context, previous })).toEqual(stale);
    }
    const previous = { ...current, asOf: active.start, expires: asOf };
    const reordered = { ...current, body: Object.fromEntries(Object.entries(body).reverse()) };
    expect(readManagedAccount(encode(reordered), { ...context, previous })).toEqual({
      kind: 'observed',
      snapshot: current,
    });
  });

  it('checks both half-open bounds, whole UTC seconds, revision and envelope shape', () => {
    for (const now of [context.now - 1, Date.parse(expires), NaN, context.now + 0.5]) {
      expect(readManagedAccount(encode(current), { ...context, now })).toEqual(stale);
    }
    const atReset = message({ ...active, start: '2026-06-07T07:02:00Z', reset: expires });
    expect(
      readManagedAccount(encode(atReset), { ...context, now: Date.parse(expires) - 1 }).kind,
    ).toBe('observed');
    for (const value of [
      message(active, 'max'),
      message(undefined),
      { ...current, version: 'pilot-3' },
      { ...current, asOf: '2026-06-07T12:00:00.000Z' },
      { ...current, expires: asOf },
      { ...current, extra: 1 },
      { ...current, body: { ...body, revision: 0 } },
      { ...current, body: { ...body, revision: Number.MAX_SAFE_INTEGER + 1 } },
      { ...current, body: { ...body, extra: true } },
      message({ ...active, extra: 1 }),
    ])
      expect(readManagedAccount(encode(value), context)).toEqual(unsupported);
  });

  it('bounds the original bytes and rejects malformed UTF-8, duplicates and trailing input', () => {
    const text = JSON.stringify(current);
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const full = Buffer.concat([bom, Buffer.from(text.padEnd(8189))]);
    expect(readManagedAccount(full, context)).toEqual({ kind: 'observed', snapshot: current });
    for (const bytes of [
      Buffer.concat([full, Buffer.from(' ')]),
      Buffer.concat([bom, bom, encode(current)]),
      Buffer.from(text.replace('{', '{"version":"pilot-1",')),
      Buffer.from(text.replace('"owner"', '"o\\u0077ner":"bob","owner"')),
      Buffer.from(text.replace('"usedBps"', '"usedBps":0,"usedBps"')),
      Buffer.from(text + '{}'),
      Buffer.from(text.slice(0, -1)),
      Buffer.from([255]),
      Buffer.from('[]'),
    ])
      expect(readManagedAccount(bytes, context)).toEqual(unsupported);
  });

  it('accepts only the original error kind and returns a bounded refusal without private fields', () => {
    for (const reason of [
      'denied',
      'unauthenticated',
      'stale',
      'conflict',
      'cancelled',
      'unavailable',
      'expired',
      'unsupported',
    ]) {
      const error = {
        ...current,
        version: 'pilot-1',
        body: { kind: 'error', correlation: 'opaque', reason },
      };
      expect(readManagedAccount(encode(error), context)).toEqual({ kind: 'refused', reason });
      expect(readManagedAccount(encode({ ...error, version: 'pilot-2' }), context)).toEqual(
        unsupported,
      );
      expect(readManagedAccount(encode(error), { ...context, now: Date.parse(expires) })).toEqual(
        stale,
      );
    }
  });
});
