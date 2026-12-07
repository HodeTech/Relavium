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
    expect(admitCatalogRoutePrice({ ...input, now: firstSeenAt })).toMatchObject({
      kind: 'pending',
      retryAt: firstSeenAt + day,
      price: {
        rates: expect.arrayContaining([
          { meter: 'cache_read_tokens', amount: '1', per: 1_000_000, quantityUnit: 'tokens' },
        ]),
        timeRules: [expect.objectContaining({ multiplier: '2', meters: ['output_tokens'] })],
      },
    });
    expect(admitCatalogRoutePrice({ ...input, now: firstSeenAt + day })).toMatchObject({
      kind: 'applied',
      price: {
        rates: expect.arrayContaining([
          expect.objectContaining({ meter: 'cache_read_tokens', amount: '0.8' }),
        ]),
      },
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
