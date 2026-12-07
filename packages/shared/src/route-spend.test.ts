import { describe, expect, it } from 'vitest';

import { RoutePriceRecordSchema, type PriceMeter } from './route-price.js';
import { reserveRouteSpend, settleRouteSpend, type RouteMeterPolicy } from './route-spend.js';
import type { UsageEvidence } from './usage-evidence.js';

const tokenRate = (meter: PriceMeter, amount: string) => ({
  meter,
  amount,
  per: 1_000_000,
  quantityUnit: 'tokens',
});
const fixture = {
  provider: 'catalog-fixture',
  model: 'Lab/Model',
  route: 'default',
  effectiveFrom: '2026-12-06T00:00:00Z',
  unit: 'USD',
  scale: 8,
  rates: [
    tokenRate('input_tokens', '1'),
    tokenRate('output_tokens', '2'),
    tokenRate('cache_read_tokens', '0.5'),
    tokenRate('cache_write_tokens', '1.5'),
    tokenRate('reasoning_tokens', '3'),
  ],
  contextTiers: [],
  evidenceRef: 'fixture-price',
};
const metering: RouteMeterPolicy = {
  cachedInputPossible: true,
  useInputPriceForCacheRead: true,
  cacheWritePossible: true,
  separateReasoningPossible: true,
  mediaOutput: [],
};
const volume = { inputTokens: 1000, outputTokens: 1000, requests: 1, media: {} };
const receipt: UsageEvidence = {
  kind: 'complete',
  usage: {
    inputTokens: 600,
    cacheReadTokens: 300,
    cacheWriteTokens: 100,
    outputTokens: 1000,
    reasoningTokens: 200,
  },
};
const utc = (time: string) => Date.parse('2026-12-07T' + time + ':00Z');

describe('route-scoped price calculations', () => {
  it('reserves the highest feasible meters and settles only their disjoint quantities', () => {
    const price = RoutePriceRecordSchema.parse(fixture);
    const window = { from: utc('00:00'), to: utc('00:01') };
    expect(reserveRouteSpend(price, metering, volume, window)).toBe(450_000);
    expect(settleRouteSpend(price, metering, receipt, window)).toBe(310_000);
    expect(
      settleRouteSpend(
        price,
        metering,
        { kind: 'partial', known: { outputTokens: 10 }, reason: 'missing_fields' },
        window,
      ),
    ).toBeUndefined();
  });

  it('keeps native credit integer units separate from USD', () => {
    const credit = RoutePriceRecordSchema.parse({
      ...fixture,
      unit: 'catalog-fixture:CR',
      scale: 3,
    });
    const window = { from: utc('00:00'), to: utc('00:01') };
    expect(reserveRouteSpend(credit, metering, volume, window)).toBe(5);
    expect(settleRouteSpend(credit, metering, receipt, window)).toBe(3);
    expect(RoutePriceRecordSchema.safeParse({ ...fixture, unit: 'other:CR' }).success).toBe(false);
  });

  it('prices each feasible context tier and reserves a possible time surcharge', () => {
    const price = RoutePriceRecordSchema.parse({
      ...fixture,
      contextTiers: [
        {
          minInputTokens: 1000,
          rates: fixture.rates.map((rate) =>
            rate.meter === 'output_tokens' ? { ...rate, amount: '4' } : rate,
          ),
        },
      ],
      timeRules: [
        {
          weekdaysUtc: [1],
          startUtc: '09:00',
          endUtc: '14:00',
          multiplier: '2',
          meters: ['output_tokens'],
          evidenceRef: 'fixture-price',
        },
      ],
    });
    const boundary = { from: utc('08:59'), to: utc('09:01') };
    expect(reserveRouteSpend(price, metering, volume, boundary)).toBe(950_000);
    expect(settleRouteSpend(price, metering, receipt, boundary)).toBeUndefined();
    expect(
      settleRouteSpend(price, metering, receipt, { from: utc('09:01'), to: utc('09:02') }),
    ).toBe(790_000);
  });

  it('refuses incomplete required meters and values beyond finite accounting units', () => {
    const missing = RoutePriceRecordSchema.parse({
      ...fixture,
      rates: fixture.rates.filter(({ meter }) => meter !== 'cache_write_tokens'),
    });
    const window = { from: utc('00:00'), to: utc('00:01') };
    expect(reserveRouteSpend(missing, metering, volume, window)).toBeUndefined();
    expect(settleRouteSpend(missing, metering, receipt, window)).toBeUndefined();
    const unrepresentable = RoutePriceRecordSchema.parse({
      ...fixture,
      rates: fixture.rates.map((rate) => ({ ...rate, amount: '100000000000000000000000' })),
    });
    expect(reserveRouteSpend(unrepresentable, metering, volume, window)).toBeUndefined();
  });
});
