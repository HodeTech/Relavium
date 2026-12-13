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

  it('ignores a zero audio count and unused meters at a tariff boundary', () => {
    const price = RoutePriceRecordSchema.parse({
      ...fixture,
      timeRules: [
        {
          weekdaysUtc: [1],
          startUtc: '09:00',
          endUtc: '14:00',
          multiplier: '0.5',
          meters: ['cache_read_tokens'],
          evidenceRef: 'fixture-price',
        },
      ],
    });
    const window = { from: utc('08:59'), to: utc('09:01') };
    const usage = {
      inputTokens: 7,
      outputTokens: 3,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      mediaUnits: [
        {
          modality: 'audio' as const,
          direction: 'output' as const,
          unit: 'count' as const,
          units: 0,
        },
      ],
    };
    expect(settleRouteSpend(price, metering, { kind: 'complete', usage }, window)).toBe(1300);
    const freeReads = RoutePriceRecordSchema.parse({
      ...price,
      rates: price.rates.map((rate) =>
        rate.meter === 'cache_read_tokens' ? { ...rate, amount: '0.000' } : rate,
      ),
    });
    expect(
      settleRouteSpend(
        freeReads,
        metering,
        { kind: 'complete', usage: { ...usage, cacheReadTokens: 1 } },
        window,
      ),
    ).toBe(1300);
    expect(
      settleRouteSpend(
        price,
        metering,
        { kind: 'complete', usage: { ...usage, cacheReadTokens: 1 } },
        window,
      ),
    ).toBeUndefined();
    expect(
      settleRouteSpend(
        price,
        metering,
        {
          kind: 'complete',
          usage: {
            ...usage,
            mediaUnits: [{ modality: 'audio', direction: 'output', unit: 'count', units: 1 }],
          },
        },
        window,
      ),
    ).toBeUndefined();
  });

  it.each([
    ['2026-12-06', 310_000],
    ['2026-12-07', 420_000],
    ['2026-12-08', 310_000],
    ['2026-12-09', 420_000],
    ['2026-12-10', 310_000],
    ['2026-12-11', 310_000],
  ] as const)('applies calendar validity and exclusions on %s', (date, expected) => {
    const price = RoutePriceRecordSchema.parse({
      ...fixture,
      timeRules: [
        {
          weekdaysUtc: [1, 2, 3, 4, 5, 6, 7],
          startUtc: '00:00',
          endUtc: '24:00',
          multiplier: '1.5',
          meters: ['output_tokens', 'reasoning_tokens'],
          evidenceRef: 'fixture-price',
          calendar: {
            id: 'fixture-calendar',
            version: 1,
            validFrom: '2026-12-07',
            validUntil: '2026-12-10',
            excludedDates: ['2026-12-08'],
          },
        },
      ],
    });
    const from = Date.parse(date + 'T00:00:00Z');
    expect(settleRouteSpend(price, metering, receipt, { from, to: from + 1000 })).toBe(expected);
    if (date === '2026-12-10') {
      expect(
        settleRouteSpend(price, metering, receipt, { from: from - 1, to: from }),
      ).toBeUndefined();
      expect(reserveRouteSpend(price, metering, volume, { from: from - 1, to: from })).toBe(
        600_000,
      );
    }
  });

  it('settles successive days of the same tariff until an excluded midnight', () => {
    const price = RoutePriceRecordSchema.parse({
      ...fixture,
      timeRules: [
        {
          weekdaysUtc: [1, 2, 3, 4, 5, 6, 7],
          startUtc: '00:00',
          endUtc: '24:00',
          multiplier: '0.5',
          meters: ['output_tokens', 'reasoning_tokens'],
          evidenceRef: 'fixture-price',
          calendar: {
            id: 'fixture-calendar',
            version: 1,
            validFrom: '2026-12-07',
            validUntil: '2026-12-11',
            excludedDates: ['2026-12-09'],
          },
        },
      ],
    });
    const from = utc('23:59');
    const excluded = Date.parse('2026-12-09T00:00:00Z');
    const covered = { from, to: excluded - 1 };
    expect(settleRouteSpend(price, metering, receipt, covered)).toBe(200_000);
    expect(reserveRouteSpend(price, metering, volume, covered)).toBe(300_000);
    const mixed = { from, to: excluded };
    expect(settleRouteSpend(price, metering, receipt, mixed)).toBeUndefined();
    expect(reserveRouteSpend(price, metering, volume, mixed)).toBe(450_000);
  });

  it.each([
    ['00:00', '0.500', 200_000, 300_000],
    ['00:00', '0.75', undefined, 375_000],
    ['00:01', '0.5', undefined, 450_000],
  ] as const)(
    'prices an overnight discount followed by %s at factor %s',
    (startUtc, multiplier, settled, reserved) => {
      const rule = { meters: ['output_tokens', 'reasoning_tokens'], evidenceRef: 'fixture-price' };
      const price = RoutePriceRecordSchema.parse({
        ...fixture,
        timeRules: [
          { ...rule, weekdaysUtc: [2], startUtc, endUtc: '06:00', multiplier },
          { ...rule, weekdaysUtc: [1], startUtc: '22:00', endUtc: '24:00', multiplier: '0.5' },
        ],
      });
      const window = { from: utc('23:59'), to: Date.parse('2026-12-08T00:01:00Z') };
      expect(settleRouteSpend(price, metering, receipt, window)).toBe(settled);
      expect(reserveRouteSpend(price, metering, volume, window)).toBe(reserved);
    },
  );

  it('joins touching rules per meter and keeps the exact end instant at base price', () => {
    const rule = {
      weekdaysUtc: [1],
      meters: ['output_tokens', 'reasoning_tokens'],
      multiplier: '0.5',
      evidenceRef: 'fixture-price',
    };
    const price = RoutePriceRecordSchema.parse({
      ...fixture,
      timeRules: [
        { ...rule, startUtc: '09:00', endUtc: '12:00' },
        { ...rule, startUtc: '12:00', endUtc: '13:00' },
      ],
    });
    const from = utc('09:00');
    const to = utc('13:00');
    expect(settleRouteSpend(price, metering, receipt, { from, to: to - 1 })).toBe(200_000);
    expect(settleRouteSpend(price, metering, receipt, { from, to })).toBeUndefined();
    expect(settleRouteSpend(price, metering, receipt, { from: to, to })).toBe(310_000);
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
