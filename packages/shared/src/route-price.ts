import { z } from 'zod/v4';

import {
  ProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
} from './provider-definition.js';

const LIMIT = (1n << 256n) - 1n;
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);
// Two decimal factors of at most 12 places and a quantity denominator of at most 10^6.
const RATE_DENOMINATOR = 10n ** 30n;
const DECIMAL = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,12})?$/u;
const HOURS = /^([01][0-9]|2[0-3]):[0-5][0-9]$/u;

/** Use the wire's exact UTC spelling, including its millisecond precision ceiling. */
export const CatalogUtcTimeSchema = z.iso.datetime().refine((text) => {
  const instant = Date.parse(text);
  return (
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(text) &&
    Number.isFinite(instant) &&
    new Date(instant).toISOString().slice(0, 19) === text.slice(0, 19)
  );
});
export const CatalogEvidenceIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,126}$/u);

const decimal = z
  .string()
  .max(79)
  .regex(DECIMAL)
  .refine((value) => DECIMAL.test(value) && BigInt(value.replace('.', '')) <= LIMIT)
  .meta({ description: 'Nonnegative decimal with up to 12 fractional digits' });
const positiveDecimal = decimal.refine((value) => /[1-9]/u.test(value));
const compactUnit = z
  .string()
  .max(65)
  .regex(/^(?:USD|[a-z0-9][a-z0-9-]{1,31}:[a-zA-Z0-9][a-zA-Z0-9_-]{0,31})$/u);

export const PRICE_METERS = [
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'reasoning_tokens',
  'output_images',
  'output_audio_seconds',
  'output_video_seconds',
  'requests',
] as const;
export const PriceMeterSchema = z.enum(PRICE_METERS);
export type PriceMeter = z.infer<typeof PriceMeterSchema>;

const denominators = {
  input_tokens: [1_000_000, 'tokens'],
  output_tokens: [1_000_000, 'tokens'],
  cache_read_tokens: [1_000_000, 'tokens'],
  cache_write_tokens: [1_000_000, 'tokens'],
  reasoning_tokens: [1_000_000, 'tokens'],
  output_images: [1, 'images'],
  output_audio_seconds: [1, 'seconds'],
  output_video_seconds: [1, 'seconds'],
  requests: [1, 'requests'],
} as const satisfies Record<PriceMeter, readonly [number, string]>;

const rate = z
  .strictObject({
    meter: PriceMeterSchema,
    amount: decimal,
    per: z.union([z.literal(1), z.literal(1_000_000)]),
    quantityUnit: z.enum(['tokens', 'images', 'seconds', 'requests']),
  })
  .refine(({ meter, per, quantityUnit }) => {
    const [expectedPer, expectedUnit] = denominators[meter];
    return per === expectedPer && quantityUnit === expectedUnit;
  }, 'Use the quantity unit and denominator for this meter.');

function unique<T>(items: readonly T[]): boolean {
  return new Set(items).size === items.length;
}

const rates = z
  .array(rate)
  .min(1)
  .max(12)
  .refine((items) => unique(items.map(({ meter }) => meter)), 'A meter occurs once per vector.');

const calendar = z
  .strictObject({
    id: CatalogEvidenceIdSchema,
    version: z.int().positive(),
    validFrom: z.iso.date(),
    validUntil: z.iso.date(),
    excludedDates: z.array(z.iso.date()).max(366),
  })
  .refine(
    ({ validFrom, validUntil, excludedDates }) =>
      validFrom < validUntil &&
      unique(excludedDates) &&
      excludedDates.every((date) => date >= validFrom && date < validUntil),
    'Use distinct exclusions inside the calendar interval.',
  );

const timeRule = z
  .strictObject({
    weekdaysUtc: z.array(z.int().min(1).max(7)).min(1).max(7).refine(unique),
    startUtc: z.string().regex(HOURS),
    endUtc: z.string().regex(/^(?:24:00|([01][0-9]|2[0-3]):[0-5][0-9])$/u),
    multiplier: positiveDecimal,
    meters: z.array(PriceMeterSchema).min(1).max(12).refine(unique),
    evidenceRef: CatalogEvidenceIdSchema,
    calendar: calendar.optional(),
  })
  .refine(({ startUtc, endUtc }) => startUtc < endUtc, 'Split overnight intervals at midnight.');

export const RoutePriceRecordSchema = z
  .strictObject({
    provider: ProviderIdentitySchema,
    model: UpstreamModelIdSchema,
    route: ProviderRouteIdSchema,
    effectiveFrom: CatalogUtcTimeSchema,
    effectiveUntil: CatalogUtcTimeSchema.optional(),
    unit: compactUnit,
    scale: z.int().min(0).max(8),
    rates,
    contextTiers: z.array(z.strictObject({ minInputTokens: z.int().positive(), rates })).max(16),
    timeRules: z.array(timeRule).max(16).optional(),
    evidenceRef: CatalogEvidenceIdSchema,
  })
  .superRefine((price, context) => {
    const fail = (path: (string | number)[], message: string) =>
      context.addIssue({ code: 'custom', path, message });
    if (price.unit === 'USD' ? price.scale !== 8 : !price.unit.startsWith(price.provider + ':'))
      fail(['unit'], 'Use USD at scale eight or an exact unit scoped to this provider.');
    if (
      price.effectiveUntil !== undefined &&
      Date.parse(price.effectiveUntil) <= Date.parse(price.effectiveFrom)
    )
      fail(['effectiveUntil'], 'The end of the rate interval must follow its start.');
    const baseMeters = new Set(price.rates.map(({ meter }) => meter));
    let previous = 0;
    for (const [index, tier] of price.contextTiers.entries()) {
      if (tier.minInputTokens <= previous)
        fail(['contextTiers', index, 'minInputTokens'], 'Use strictly increasing tier thresholds.');
      if (
        tier.rates.length !== baseMeters.size ||
        !tier.rates.every((r) => baseMeters.has(r.meter))
      )
        fail(['contextTiers', index, 'rates'], 'State every meter in each tier.');
      previous = tier.minInputTokens;
    }
    const rules = price.timeRules ?? [];
    for (const [index, rule] of rules.entries()) {
      if (!rule.meters.every((meter) => baseMeters.has(meter)))
        fail(['timeRules', index, 'meters'], 'A condition must reference a priced meter.');
      if (
        rules
          .slice(0, index)
          .some(
            (prior) =>
              prior.endUtc > rule.startUtc &&
              rule.endUtc > prior.startUtc &&
              prior.weekdaysUtc.some((day) => rule.weekdaysUtc.includes(day)) &&
              prior.meters.some((meter) => rule.meters.includes(meter)),
          )
      )
        fail(['timeRules', index], 'Time conditions for a meter cannot overlap.');
    }
  });

export type RoutePriceRecord = z.infer<typeof RoutePriceRecordSchema>;
export type RoutePriceRate = z.infer<typeof rate>;

function decimalRatio(decimal: string): { numerator: bigint; denominator: bigint } {
  const point = decimal.indexOf('.');
  return {
    numerator: BigInt(decimal.replace('.', '')),
    denominator: point === -1 ? 1n : 10n ** BigInt(decimal.length - point - 1),
  };
}

function boundedProduct(left: bigint, right: bigint): bigint | undefined {
  return left !== 0n && right > LIMIT / left ? undefined : left * right;
}

function effectiveCoefficient(rate: RoutePriceRate, factor: string): bigint | undefined {
  const amount = decimalRatio(rate.amount);
  const multiplier = decimalRatio(factor);
  const divisor = amount.denominator * multiplier.denominator * BigInt(rate.per);
  const numerator = boundedProduct(amount.numerator, multiplier.numerator);
  if (numerator === undefined || RATE_DENOMINATOR % divisor !== 0n) return undefined;
  return boundedProduct(numerator, RATE_DENOMINATOR / divisor);
}

/** Compare effective rates exactly, including sub-microcent schedules. */
export function compareEffectiveRouteRates(
  left: RoutePriceRate,
  leftMultiplier: string,
  right: RoutePriceRate,
  rightMultiplier: string,
): -1 | 0 | 1 | undefined {
  const first = effectiveCoefficient(left, leftMultiplier);
  const second = effectiveCoefficient(right, rightMultiplier);
  if (first === undefined || second === undefined) return undefined;
  return first < second ? -1 : first > second ? 1 : 0;
}

/** Compare a rate against an exact integer ratio of another effective rate. */
export function compareEffectiveRouteRateRatio(
  candidate: RoutePriceRate,
  candidateMultiplier: string,
  reference: RoutePriceRate,
  referenceMultiplier: string,
  numerator: bigint,
  denominator: bigint,
): -1 | 0 | 1 | undefined {
  const current = effectiveCoefficient(candidate, candidateMultiplier);
  const referenceValue = effectiveCoefficient(reference, referenceMultiplier);
  if (current === undefined || referenceValue === undefined) return undefined;
  const left = boundedProduct(current, denominator);
  const right = boundedProduct(referenceValue, numerator);
  if (left === undefined || right === undefined) return undefined;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** The caller supplies one qualified complete rate vector and its applicable multipliers. */
export function priceRouteQuantities(
  rates: readonly RoutePriceRate[],
  scale: number,
  quantities: Readonly<Partial<Record<PriceMeter, number>>>,
  multipliers: Readonly<Partial<Record<PriceMeter, string>>>,
  rounding: 'half-up' | 'ceiling',
): number | undefined {
  if (!Number.isSafeInteger(scale) || scale < 0 || scale > 8) return undefined;
  const unit = 10n ** BigInt(scale);
  let sum = 0n;
  for (const rate of rates) {
    const quantity = quantities[rate.meter];
    if (quantity === undefined || !Number.isSafeInteger(quantity) || quantity < 0) return undefined;
    const coefficient = effectiveCoefficient(rate, multipliers[rate.meter] ?? '1');
    const scaled = coefficient === undefined ? undefined : boundedProduct(coefficient, unit);
    const term = scaled === undefined ? undefined : boundedProduct(scaled, BigInt(quantity));
    if (term === undefined || term > LIMIT - sum) return undefined;
    sum += term;
  }
  const remainder = sum % RATE_DENOMINATOR;
  const threshold = rounding === 'ceiling' ? 1n : RATE_DENOMINATOR / 2n;
  const rounded = sum / RATE_DENOMINATOR + (remainder >= threshold ? 1n : 0n);
  return rounded <= SAFE ? Number(rounded) : undefined;
}
