import { describe, expect, it } from 'vitest';

import { admitCatalogRoutePrice, routePriceEconomicFacts } from './route-price-admission.js';
import { RoutePriceRecordSchema } from './route-price.js';

const day = 86_400_000;
const firstSeenAt = Date.parse('2026-12-07T00:00:00Z');

function price(input: string, output: string) {
  return RoutePriceRecordSchema.parse({
    provider: 'openai',
    route: 'default',
    model: 'fixture/model',
    unit: 'USD',
    scale: 8,
    effectiveFrom: '2026-12-06T00:00:00Z',
    rates: [
      { meter: 'input_tokens', amount: input, per: 1_000_000, quantityUnit: 'tokens' },
      { meter: 'output_tokens', amount: output, per: 1_000_000, quantityUnit: 'tokens' },
    ],
    evidenceRef: 'reviewed-fixture',
    contextTiers: [],
  });
}

describe('effective catalog price admission', () => {
  it('admits an increase independently and applies a comparable decline after its dwell', () => {
    const input = {
      previous: price('1', '1'),
      candidate: price('2', '0.8'),
      firstSeenAt,
      reference: [],
      meteredBuiltIn: true,
      bootstrapQualified: false,
    };
    expect(admitCatalogRoutePrice({ ...input, now: firstSeenAt })).toMatchObject({
      kind: 'pending',
      retryAt: firstSeenAt + day,
      price: { rates: [{ amount: '2' }, { amount: '1' }] },
    });
    expect(admitCatalogRoutePrice({ ...input, now: firstSeenAt + day })).toMatchObject({
      kind: 'applied',
      price: { rates: [{ amount: '2' }, { amount: '0.8' }] },
    });
  });

  it('measures a decrease against the rolling high and rejects a near-zero built-in replacement', () => {
    const input = {
      previous: price('4', '1'),
      candidate: price('3', '1'),
      firstSeenAt,
      reference: [price('10', '1')],
      meteredBuiltIn: true,
      bootstrapQualified: false,
    };
    expect(admitCatalogRoutePrice({ ...input, now: firstSeenAt + day })).toMatchObject({
      kind: 'pending',
      retryAt: firstSeenAt + 7 * day,
      price: { rates: [{ amount: '4' }, { amount: '1' }] },
    });
    expect(
      admitCatalogRoutePrice({
        ...input,
        now: firstSeenAt + 20 * day,
        candidate: price('0.9', '1'),
      }),
    ).toMatchObject({ kind: 'review', price: { rates: [{ amount: '4' }, { amount: '1' }] } });
  });

  it('applies a new peak multiplier while a separately discounted cache read waits', () => {
    const previous = price('1', '1');
    const candidate = RoutePriceRecordSchema.parse({
      ...previous,
      rates: [
        ...previous.rates,
        { meter: 'cache_read_tokens', amount: '0.8', per: 1_000_000, quantityUnit: 'tokens' },
      ],
      timeRules: [
        {
          weekdaysUtc: [1, 2, 3, 4, 5],
          startUtc: '08:00',
          endUtc: '14:00',
          multiplier: '2',
          meters: ['output_tokens'],
          evidenceRef: 'reviewed-fixture',
        },
      ],
    });
    const input = {
      previous,
      candidate,
      firstSeenAt,
      reference: [],
      meteredBuiltIn: true,
      bootstrapQualified: false,
    };
    const held = admitCatalogRoutePrice({ ...input, now: firstSeenAt });
    expect(held).toMatchObject({ kind: 'pending', retryAt: firstSeenAt + day });
    expect(held.price?.rates.find(({ meter }) => meter === 'cache_read_tokens')).toMatchObject({
      amount: '1',
    });
    expect(held.price?.timeRules?.[0]).toMatchObject({
      multiplier: '2',
      meters: ['output_tokens'],
    });
    const applied = admitCatalogRoutePrice({ ...input, now: firstSeenAt + day });
    expect(applied.kind).toBe('applied');
    expect(applied.price?.rates.find(({ meter }) => meter === 'cache_read_tokens')).toMatchObject({
      amount: '0.8',
    });
  });

  it('normalizes decimal spelling and provenance while preserving changed economic dates', () => {
    const original = price('1.0', '2');
    const same = { ...price('1', '2.00'), evidenceRef: 'renewed-evidence' };
    expect(routePriceEconomicFacts(original)).toBe(routePriceEconomicFacts(same));
    expect(routePriceEconomicFacts(original)).not.toBe(
      routePriceEconomicFacts({ ...same, effectiveFrom: '2026-12-07T00:00:00Z' }),
    );
  });
});

const basis = {
  previous: price('10', '10'),
  firstSeenAt,
  now: firstSeenAt,
  reference: [],
  meteredBuiltIn: true,
  bootstrapQualified: false,
};
const calendar = {
  id: 'holidays',
  version: 1,
  validFrom: '2026-12-01',
  validUntil: '2027-01-01',
  excludedDates: ['2026-12-25'],
};
function timed(input: string, multiplier: string, excludedDates = calendar.excludedDates) {
  return RoutePriceRecordSchema.parse({
    ...price(input, '10'),
    timeRules: [
      {
        weekdaysUtc: [1, 2, 3, 4, 5],
        startUtc: '10:00',
        endUtc: '13:00',
        meters: ['input_tokens'],
        multiplier,
        calendar: { ...calendar, excludedDates },
        evidenceRef: 'reviewed-fixture',
      },
    ],
  });
}

describe('catalog price refusal and effective boundaries', () => {
  it.each([
    ['settlement unit', { unit: 'openai:credits' }],
    ['deployment', { route: 'another' }],
    ['expired interval', { effectiveUntil: new Date(firstSeenAt).toISOString() }],
    ['missing meter', { rates: price('1', '1').rates.slice(0, 1) }],
    [
      'replaced meter',
      {
        rates: price('1', '1').rates.map((rate) =>
          rate.meter === 'input_tokens' ? { ...rate, meter: 'reasoning_tokens' } : rate,
        ),
      },
    ],
    ['arithmetic overflow', price('9'.repeat(60), '1')],
  ] as const)('keeps the last floor without asserting enforceability on %s', (_, change) => {
    const candidate = RoutePriceRecordSchema.parse({ ...basis.previous, ...change });
    expect(admitCatalogRoutePrice({ ...basis, candidate })).toEqual({
      kind: 'review',
      price: basis.previous,
    });
  });

  it('observes both clock rollback and the exact effective date', () => {
    const candidate = {
      ...price('11', '10'),
      effectiveFrom: new Date(firstSeenAt + day).toISOString(),
    };
    expect(admitCatalogRoutePrice({ ...basis, candidate, now: firstSeenAt - 1 })).toEqual({
      kind: 'review',
      price: basis.previous,
    });
    expect(admitCatalogRoutePrice({ ...basis, candidate })).toEqual({
      kind: 'pending',
      price: basis.previous,
      retryAt: firstSeenAt + day,
    });
    expect(admitCatalogRoutePrice({ ...basis, candidate, now: firstSeenAt + day })).toMatchObject({
      kind: 'applied',
      enforceable: true,
    });
  });

  it('requires a changed calendar to cover every prior rate, including the peak', () => {
    const previous = timed('10', '2');
    const changed = (input: string) =>
      admitCatalogRoutePrice({ ...basis, previous, candidate: timed(input, '2', []) });
    expect(changed('19.99')).toEqual({ kind: 'review', price: previous });
    expect(changed('20')).toMatchObject({
      kind: 'applied',
      enforceable: true,
      price: { timeRules: [{ calendar: { excludedDates: [] } }] },
    });
  });

  it('withholds enforceability if the same condition raises one cell and lowers another', () => {
    const previous = timed('10', '2');
    const result = admitCatalogRoutePrice({
      ...basis,
      previous,
      candidate: timed('15', '1'),
      now: firstSeenAt + 8 * day,
    });
    expect(result).toEqual({ kind: 'review', price: previous });
  });

  it('preserves the union of tier boundaries and refuses more than 16 combined tiers', () => {
    const tier = (minInputTokens: number, amount: string) => ({
      minInputTokens,
      rates: price(amount, '10').rates,
    });
    const previous = { ...basis.previous, contextTiers: [tier(1024, '20')] };
    const candidate = { ...basis.previous, contextTiers: [tier(512, '12'), tier(2048, '24')] };
    expect(admitCatalogRoutePrice({ ...basis, previous, candidate })).toMatchObject({
      kind: 'pending',
      enforceable: true,
      price: { contextTiers: [tier(512, '12'), tier(1024, '20'), tier(2048, '24')] },
    });
    const crowded = {
      ...candidate,
      contextTiers: Array.from({ length: 16 }, (_, i) => tier(i + 1, '12')),
    };
    expect(admitCatalogRoutePrice({ ...basis, previous, candidate: crowded })).toEqual({
      kind: 'review',
      price: previous,
    });
  });

  it('never reduces an enforceable meter during dwell across independently changing input and output', () => {
    // Include values exactly at each decline boundary and one tick below.
    const samples = [0, 0.99, 1, 3.99, 4, 9, 10, 12];
    for (const input of samples)
      for (const output of samples) {
        const candidate = price(String(input), String(output));
        const admitted = admitCatalogRoutePrice({
          ...basis,
          candidate,
          now: firstSeenAt + day - 1,
        });
        expect(admitted.enforceable).toBe(true);
        expect(admitted.price?.rates.map((rate) => Number(rate.amount))).toEqual([
          Math.max(10, input),
          Math.max(10, output),
        ]);
        for (const elapsed of [day, 7 * day]) {
          const result = admitCatalogRoutePrice({
            ...basis,
            candidate,
            now: firstSeenAt + elapsed,
          });
          const expected = [input, output].map((rate) =>
            rate < 1 || (elapsed < 7 * day && rate < 4) ? 10 : rate,
          );
          expect(result.price?.rates.map((rate) => Number(rate.amount))).toEqual(expected);
        }
      }
  });
});
