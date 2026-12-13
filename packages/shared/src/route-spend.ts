import {
  compareEffectiveRouteRates,
  priceRouteQuantities,
  type PriceMeter,
  type RoutePriceRate,
  type RoutePriceRecord,
} from './route-price.js';
import type { KnownUsageQuantities, MediaUnitsEntry, UsageEvidence } from './usage-evidence.js';

const DAY = 86_400_000;
const MINUTE = 60_000;
const MAX_WINDOW = 7 * DAY;
type MediaMeter = 'output_images' | 'output_audio_seconds' | 'output_video_seconds';
type Units = Readonly<Partial<Record<PriceMeter, number>>>;
type Rule = NonNullable<RoutePriceRecord['timeRules']>[number];
type Window = Readonly<{ from: number; to: number }>;
type EffectiveRate = Readonly<{ rate: RoutePriceRate; multiplier: string }>;
type MeterFactors = ReadonlyMap<PriceMeter, ReadonlySet<string>>;

/** Account-specific metering qualification comes from the reviewed adapter and deployment. */
export interface RouteMeterPolicy {
  readonly cachedInputPossible: boolean;
  readonly useInputPriceForCacheRead: boolean;
  readonly cacheWritePossible: boolean;
  readonly separateReasoningPossible: boolean;
  readonly mediaOutput: readonly MediaMeter[];
}

export interface RouteQuoteLimits {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly media: Readonly<Partial<Record<MediaMeter, number>>>;
  readonly requests: number;
}

function outputMediaMeter({ modality, unit }: MediaUnitsEntry): MediaMeter | undefined {
  if (modality === 'image' && unit === 'count') return 'output_images';
  if (modality === 'audio' && unit === 'second') return 'output_audio_seconds';
  if (modality === 'video' && unit === 'second') return 'output_video_seconds';
  return undefined;
}

/** Missing counters cannot hide a lower bound already above the reviewed quote. */
export function routeUsageWithinLimits(
  limits: RouteQuoteLimits,
  known: KnownUsageQuantities | undefined,
): boolean {
  if (known === undefined) return true;
  const input =
    (known.inputTokens ?? 0) + (known.cacheReadTokens ?? 0) + (known.cacheWriteTokens ?? 0);
  const output = Math.max(known.outputTokens ?? 0, known.reasoningTokens ?? 0);
  return (
    input <= limits.inputTokens &&
    output <= limits.outputTokens &&
    (known.mediaUnits ?? []).every((item) => {
      if (item.direction === 'input' || item.units === 0) return true;
      const meter = outputMediaMeter(item);
      return meter !== undefined && item.units <= (limits.media[meter] ?? 0);
    })
  );
}

function clockMinute(value: string): number {
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
}

export function routePriceCoversWindow(price: RoutePriceRecord, { from, to }: Window): boolean {
  return (
    Number.isSafeInteger(from) &&
    Number.isSafeInteger(to) &&
    from <= to &&
    to - from <= MAX_WINDOW &&
    from >= Date.parse(price.effectiveFrom) &&
    (price.effectiveUntil === undefined || to < Date.parse(price.effectiveUntil))
  );
}

function coveredMilliseconds(rule: Rule, { from, to }: Window): number {
  let covered = 0;
  const start = clockMinute(rule.startUtc) * MINUTE;
  const end = clockMinute(rule.endUtc) * MINUTE;
  for (let day = Math.floor(from / DAY) * DAY; day <= to; day += DAY) {
    // The billing window includes both endpoints. Tariffs exclude their end.
    const overlap = Math.min(to, day + end - 1) - Math.max(from, day + start) + 1;
    if (overlap <= 0) continue;
    const utc = new Date(day);
    if (!rule.weekdaysUtc.includes(((utc.getUTCDay() + 6) % 7) + 1)) continue;
    const calendar = rule.calendar;
    if (calendar !== undefined) {
      const date = utc.toISOString().slice(0, 10);
      if (date < calendar.validFrom || date >= calendar.validUntil) continue;
      if (calendar.excludedDates.includes(date)) continue;
    }
    covered += overlap;
  }
  return covered;
}

/** Rules cannot overlap for one meter. Sum their coverage once for all context tiers. */
function meterFactors(price: RoutePriceRecord, window: Window): MeterFactors {
  const factors = new Map<PriceMeter, Set<string>>();
  const covered = new Map<PriceMeter, number>();
  for (const rule of price.timeRules ?? []) {
    const duration = coveredMilliseconds(rule, window);
    if (duration === 0) continue;
    for (const meter of rule.meters) {
      const active = factors.get(meter) ?? new Set<string>();
      active.add(rule.multiplier);
      factors.set(meter, active);
      covered.set(meter, (covered.get(meter) ?? 0) + duration);
    }
  }
  for (const [meter, active] of factors) {
    if (covered.get(meter) !== window.to - window.from + 1) active.add('1');
  }
  return factors;
}

function multiplier(
  factors: MeterFactors,
  rate: RoutePriceRate,
  reservation: boolean,
): string | undefined {
  const active = factors.get(rate.meter);
  if (active === undefined) return '1';
  let max: string | undefined;
  for (const factor of active) {
    if (max === undefined) {
      max = factor;
      continue;
    }
    const order = compareEffectiveRouteRates(rate, factor, rate, max);
    if (order === undefined || (!reservation && order !== 0)) return undefined;
    if (order > 0) max = factor;
  }
  return max;
}

function selectedRates(
  factors: MeterFactors,
  vector: readonly RoutePriceRate[],
  reservation: boolean,
): ReadonlyMap<PriceMeter, EffectiveRate> | undefined {
  const selected = new Map<PriceMeter, EffectiveRate>();
  for (const rate of vector) {
    const active = multiplier(factors, rate, reservation);
    if (active === undefined) return undefined;
    selected.set(rate.meter, { rate, multiplier: active });
  }
  return selected;
}

function worst(selected: ReadonlyMap<PriceMeter, EffectiveRate>, meters: readonly PriceMeter[]) {
  let result: EffectiveRate | undefined;
  for (const meter of meters) {
    const current = selected.get(meter);
    if (current === undefined) return undefined;
    if (result === undefined) {
      result = current;
      continue;
    }
    const order = compareEffectiveRouteRates(
      current.rate,
      current.multiplier,
      result.rate,
      result.multiplier,
    );
    if (order === undefined) return undefined;
    if (order > 0) result = current;
  }
  return result;
}

function amountFor(
  price: RoutePriceRecord,
  rates: readonly EffectiveRate[],
  quantities: Units,
  rounding: 'half-up' | 'ceiling',
): number | undefined {
  return priceRouteQuantities(
    rates.map(({ rate }) => rate),
    price.scale,
    quantities,
    Object.fromEntries(rates.map(({ rate, multiplier }) => [rate.meter, multiplier])),
    rounding,
  );
}

/** Reserve the largest feasible charge without counting cached or reasoning tokens twice. */
export function reserveRouteSpend(
  price: RoutePriceRecord,
  policy: RouteMeterPolicy,
  limits: RouteQuoteLimits,
  window: Window,
): number | undefined {
  if (!routePriceCoversWindow(price, window)) return undefined;
  if (
    ![limits.inputTokens, limits.outputTokens, limits.requests].every(
      (count) => Number.isSafeInteger(count) && count >= 0,
    )
  )
    return undefined;
  const vectors = [
    price.rates,
    ...price.contextTiers
      .filter(({ minInputTokens }) => minInputTokens <= limits.inputTokens)
      .map(({ rates }) => rates),
  ];
  const factors = meterFactors(price, window);
  let ceiling = 0;
  for (const vector of vectors) {
    const selected = selectedRates(factors, vector, true);
    if (selected === undefined) return undefined;
    const inputMeters: PriceMeter[] = ['input_tokens'];
    if (
      policy.cachedInputPossible &&
      (selected.has('cache_read_tokens') || !policy.useInputPriceForCacheRead)
    )
      inputMeters.push('cache_read_tokens');
    if (policy.cacheWritePossible) inputMeters.push('cache_write_tokens');
    const outputMeters: PriceMeter[] = ['output_tokens'];
    if (policy.separateReasoningPossible || selected.has('reasoning_tokens'))
      outputMeters.push('reasoning_tokens');
    const input = worst(selected, inputMeters);
    const output = worst(selected, outputMeters);
    if (input === undefined || output === undefined) return undefined;
    const rates = [input, output];
    const quantities: Partial<Record<PriceMeter, number>> = {
      [input.rate.meter]: limits.inputTokens,
      [output.rate.meter]: limits.outputTokens,
    };
    for (const meter of policy.mediaOutput) {
      const rate = selected.get(meter);
      const units = limits.media[meter];
      if (rate === undefined || units === undefined) return undefined;
      rates.push(rate);
      quantities[meter] = units;
    }
    const requestRate = selected.get('requests');
    if (requestRate !== undefined) {
      rates.push(requestRate);
      quantities.requests = limits.requests;
    }
    const amount = amountFor(price, rates, quantities, 'ceiling');
    if (amount === undefined) return undefined;
    ceiling = Math.max(ceiling, amount);
  }
  return ceiling;
}

/** Settle against the same admitted schedule only when counters and billing time are complete. */
export function settleRouteSpend(
  price: RoutePriceRecord,
  policy: RouteMeterPolicy,
  evidence: UsageEvidence,
  window: Window,
): number | undefined {
  if (evidence.kind !== 'complete' || !routePriceCoversWindow(price, window)) return undefined;
  const usage = evidence.usage;
  if (
    (policy.cachedInputPossible && usage.cacheReadTokens === undefined) ||
    (policy.cacheWritePossible && usage.cacheWriteTokens === undefined)
  )
    return undefined;
  const total = usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  if (!Number.isSafeInteger(total)) return undefined;
  const tier = price.contextTiers.findLast(({ minInputTokens }) => minInputTokens <= total);
  const vector = tier?.rates ?? price.rates;
  const selected = new Set(vector.map(({ meter }) => meter));
  if (!selected.has('input_tokens') || !selected.has('output_tokens')) return undefined;
  const explicitCache = selected.has('cache_read_tokens');
  const explicitReasoning = selected.has('reasoning_tokens');
  if (
    (!policy.useInputPriceForCacheRead && (usage.cacheReadTokens ?? 0) > 0 && !explicitCache) ||
    ((usage.cacheWriteTokens ?? 0) > 0 && !selected.has('cache_write_tokens')) ||
    (policy.separateReasoningPossible && !explicitReasoning) ||
    (explicitReasoning && usage.reasoningTokens === undefined)
  )
    return undefined;
  const cache = usage.cacheReadTokens ?? 0;
  const reasoning = usage.reasoningTokens ?? 0;
  const quantity: Partial<Record<PriceMeter, number>> = {
    input_tokens: usage.inputTokens + (explicitCache ? 0 : cache),
    output_tokens: usage.outputTokens - (explicitReasoning ? reasoning : 0),
    cache_read_tokens: cache,
    cache_write_tokens: usage.cacheWriteTokens ?? 0,
    reasoning_tokens: reasoning,
    requests: 1,
  };
  for (const item of usage.mediaUnits ?? []) {
    if (item.direction === 'input') continue;
    const meter = outputMediaMeter(item);
    if (meter === undefined || !selected.has(meter)) {
      if (item.units === 0) continue;
      return undefined;
    }
    quantity[meter] = item.units;
  }
  if (policy.mediaOutput.some((meter) => quantity[meter] === undefined)) return undefined;
  // Only nonzero charges require a unique time multiplier. Keep the full vector for
  // all presence checks above, including separate reasoning and cache counters.
  const billable = vector.filter(
    ({ meter, amount }) => (quantity[meter] ?? 0) !== 0 && /[1-9]/u.test(amount),
  );
  const rates = selectedRates(meterFactors(price, window), billable, false);
  return rates === undefined
    ? undefined
    : amountFor(price, [...rates.values()], quantity, 'half-up');
}
