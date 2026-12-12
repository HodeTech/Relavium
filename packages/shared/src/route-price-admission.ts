import { canonicalJson } from './canonical.js';
import {
  type PriceMeter,
  type RoutePriceRate,
  type RoutePriceRecord,
  compareEffectiveRouteRateRatio,
  compareEffectiveRouteRates,
} from './route-price.js';

const day = 86_400_000;
export const RATE_HISTORY_MS = 30 * day;

function decimal(value: string): string {
  return value.includes('.') ? value.replace(/0+$/u, '').replace(/\.$/u, '') : value;
}

function order(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function rateVector(rates: readonly RoutePriceRate[]) {
  return [...rates]
    .sort((a, b) => order(a.meter, b.meter))
    .map((rate) => ({
      ...rate,
      amount: decimal(rate.amount),
    }));
}

type TimeRule = NonNullable<RoutePriceRecord['timeRules']>[number];

function timeShape(rule: TimeRule) {
  const calendar = rule.calendar;
  return {
    days: [...rule.weekdaysUtc].sort((a, b) => a - b),
    start: rule.startUtc,
    end: rule.endUtc,
    ...(calendar === undefined
      ? {}
      : {
          validFrom: calendar.validFrom,
          validUntil: calendar.validUntil,
          excluded: [...calendar.excludedDates].sort(order),
        }),
  };
}

function ruleOrder(left: TimeRule, right: TimeRule): number {
  return order(canonicalJson(timeShape(left)), canonicalJson(timeShape(right)));
}

/** Scope the dwell to normalized economic facts, independent of signatures and evidence labels. */
export function routePriceEconomicFacts(price: RoutePriceRecord): string {
  const meters = price.rates.map(({ meter }) => meter).sort(order);
  return canonicalJson({
    provider: price.provider,
    route: price.route,
    model: price.model,
    unit: price.unit,
    scale: price.scale,
    from: Date.parse(price.effectiveFrom),
    to: price.effectiveUntil === undefined ? null : Date.parse(price.effectiveUntil),
    rates: rateVector(price.rates),
    tiers: price.contextTiers.map(({ minInputTokens, rates }) => ({
      minInputTokens,
      rates: rateVector(rates),
    })),
    rules: meters.map((meter) => ({
      meter,
      rules: rulesFor(price, meter).map((rule) => ({
        ...timeShape(rule),
        multiplier: decimal(rule.multiplier),
      })),
    })),
  });
}

function rulesFor(price: RoutePriceRecord, meter: PriceMeter): readonly TimeRule[] {
  return (price.timeRules ?? []).filter(({ meters }) => meters.includes(meter)).sort(ruleOrder);
}

function matchingIdentity(left: RoutePriceRecord, right: RoutePriceRecord): boolean {
  return (
    left.provider === right.provider &&
    left.route === right.route &&
    left.model === right.model &&
    left.scale === right.scale &&
    left.unit === right.unit
  );
}

function selectRate(price: RoutePriceRecord, meter: PriceMeter, context: number) {
  return (
    price.contextTiers.findLast(({ minInputTokens }) => minInputTokens <= context)?.rates ??
    price.rates
  ).find((rate) => rate.meter === meter);
}

/** Ordinary text routes charge cached input at the input rate when absent. */
function withCacheReadFallback(price: RoutePriceRecord): RoutePriceRecord {
  if (price.rates.some(({ meter }) => meter === 'cache_read_tokens')) return price;
  const expand = (rates: RoutePriceRate[]): RoutePriceRate[] => {
    const input = rates.find(({ meter }) => meter === 'input_tokens');
    return input === undefined ? rates : [...rates, { ...input, meter: 'cache_read_tokens' }];
  };
  if (!price.rates.some(({ meter }) => meter === 'input_tokens')) return price;
  return {
    ...price,
    rates: expand(price.rates),
    contextTiers: price.contextTiers.map((tier) => ({ ...tier, rates: expand(tier.rates) })),
    ...(price.timeRules === undefined
      ? {}
      : {
          timeRules: price.timeRules.map((rule) =>
            rule.meters.includes('input_tokens')
              ? { ...rule, meters: [...rule.meters, 'cache_read_tokens'] }
              : rule,
          ),
        }),
  };
}

function factors(rules: readonly TimeRule[]): string[] {
  return ['1', ...rules.map(({ multiplier }) => multiplier)];
}

/** A topology change can still be monotone when every new cell covers every possible old cell. */
function coversPriorFactors(
  next: RoutePriceRate,
  nextFactors: readonly string[],
  prior: RoutePriceRate,
  priorFactors: readonly string[],
): boolean {
  return nextFactors.every((nextFactor) =>
    priorFactors.every((priorFactor) => {
      const comparison = compareEffectiveRouteRates(next, nextFactor, prior, priorFactor);
      return comparison !== undefined && comparison >= 0;
    }),
  );
}

function mergeRule(rules: Map<string, TimeRule>, rule: TimeRule, meter: PriceMeter): void {
  const key = canonicalJson({ ...rule, meters: [] });
  const existing = rules.get(key);
  rules.set(key, { ...rule, meters: [...(existing?.meters ?? []), meter] });
}

export interface CatalogPriceAdmission {
  readonly kind: 'applied' | 'pending' | 'review';
  readonly price?: RoutePriceRecord;
  readonly retryAt?: number;
  readonly enforceable?: true;
}

interface AdmissionInput {
  readonly now: number;
  readonly firstSeenAt: number;
  readonly candidate: RoutePriceRecord;
  readonly previous?: RoutePriceRecord;
  readonly reference: readonly RoutePriceRecord[];
  readonly meteredBuiltIn: boolean;
  readonly bootstrapQualified: boolean;
}

/**
 * Build the enforceable part of a signed schedule. UTC rule topology and meter changes
 * that cannot be proved equivalent retain the prior floor and require local review.
 */
export function admitCatalogRoutePrice(input: AdmissionInput): CatalogPriceAdmission {
  const usesCacheRead = [
    input.candidate,
    ...(input.previous === undefined ? [] : [input.previous]),
    ...input.reference,
  ].some(({ rates }) => rates.some(({ meter }) => meter === 'cache_read_tokens'));
  const normalize = usesCacheRead ? withCacheReadFallback : (price: RoutePriceRecord) => price;
  const candidate = normalize(input.candidate);
  const previous = input.previous === undefined ? undefined : normalize(input.previous);
  const references = input.reference
    .map(normalize)
    .filter((price) => matchingIdentity(candidate, price));
  const { firstSeenAt, now } = input;
  const effective = Date.parse(candidate.effectiveFrom);
  const retained = previous === undefined ? {} : { price: previous };
  if (
    now < firstSeenAt ||
    (candidate.effectiveUntil !== undefined && now >= Date.parse(candidate.effectiveUntil))
  )
    return { kind: 'review', ...retained };
  if (now < effective) return { kind: 'pending', retryAt: effective, ...retained };
  if (previous === undefined) {
    const retryAt = firstSeenAt + day;
    return input.bootstrapQualified || now >= retryAt
      ? { kind: 'applied', price: candidate }
      : { kind: 'pending', retryAt };
  }
  if (!matchingIdentity(candidate, previous)) return { kind: 'review', ...retained };

  const boundaries = [
    ...new Set([
      0,
      ...candidate.contextTiers.map(({ minInputTokens }) => minInputTokens),
      ...previous.contextTiers.map(({ minInputTokens }) => minInputTokens),
      ...references.flatMap(({ contextTiers }) =>
        contextTiers.map(({ minInputTokens }) => minInputTokens),
      ),
    ]),
  ].sort((a, b) => a - b);
  const vectors = boundaries.map((): RoutePriceRate[] => []);
  if (boundaries.length > 17 || previous.rates.length !== candidate.rates.length)
    return { kind: 'review', ...retained };

  let review = false;
  let enforceable = true;
  let retryAt: number | undefined;
  const selectedRules = new Map<string, TimeRule>();
  for (const { meter } of rateVector(candidate.rates)) {
    const priorRules = rulesFor(previous, meter);
    const nextRules = rulesFor(candidate, meter);
    const sameTopology =
      canonicalJson(priorRules.map(timeShape)) === canonicalJson(nextRules.map(timeShape));
    const prevFactors = factors(priorRules);
    const nextFactors = factors(nextRules);
    if (!sameTopology) {
      for (const [index, context] of boundaries.entries()) {
        const prior = selectRate(previous, meter, context);
        const next = selectRate(candidate, meter, context);
        if (
          prior === undefined ||
          next === undefined ||
          !coversPriorFactors(next, nextFactors, prior, prevFactors)
        )
          return { kind: 'review', ...retained };
        vectors[index]?.push(next);
      }
      for (const rule of nextRules) mergeRule(selectedRules, rule, meter);
      continue;
    }
    const changedRule = prevFactors.some(
      (factor, index) => decimal(factor) !== decimal(nextFactors[index] ?? ''),
    );
    let allowCondition = true;
    let meterIncrease = false;
    const selection: {
      readonly next: RoutePriceRate;
      readonly prior: RoutePriceRate;
      readonly useNext: boolean;
    }[] = [];
    for (const context of boundaries) {
      const prior = selectRate(previous, meter, context);
      const next = selectRate(candidate, meter, context);
      if (prior === undefined || next === undefined) return { kind: 'review', ...retained };
      let decrease = false;
      let increase = false;
      let low = false;
      let nearZero = false;
      for (const [index, priorFactor] of prevFactors.entries()) {
        const nextFactor = nextFactors[index];
        if (nextFactor === undefined) return { kind: 'review', ...retained };
        const cmp = compareEffectiveRouteRates(next, nextFactor, prior, priorFactor);
        if (cmp === undefined) return { kind: 'review', ...retained };
        increase ||= cmp > 0;
        decrease ||= cmp < 0;
        if (cmp >= 0) continue;
        for (const reference of [previous, ...references]) {
          const rate = selectRate(reference, meter, context);
          const rules = rulesFor(reference, meter);
          if (
            rate === undefined ||
            canonicalJson(rules.map(timeShape)) !== canonicalJson(priorRules.map(timeShape))
          )
            return { kind: 'review', ...retained };
          const factor = index === 0 ? '1' : rules[index - 1]?.multiplier;
          if (factor === undefined) return { kind: 'review', ...retained };
          const steep = compareEffectiveRouteRateRatio(next, nextFactor, rate, factor, 2n, 5n);
          const negligible = compareEffectiveRouteRateRatio(
            next,
            nextFactor,
            rate,
            factor,
            1n,
            10n,
          );
          if (steep === undefined || negligible === undefined)
            return { kind: 'review', ...retained };
          low ||= steep < 0;
          nearZero ||= negligible < 0;
        }
      }
      meterIncrease ||= increase;
      const wait = firstSeenAt + (low ? 7 * day : day);
      const blocksReduction =
        decrease && ((nearZero && input.meteredBuiltIn) || (changedRule && increase));
      const useNext = !decrease || (!blocksReduction && now >= wait);
      review ||= blocksReduction;
      if (!useNext && !blocksReduction) retryAt = Math.max(retryAt ?? 0, wait);
      selection.push({ next, prior, useNext });
      allowCondition &&= useNext;
    }
    if (changedRule && !allowCondition && meterIncrease) {
      review = true;
      enforceable = false;
    }
    for (const [index, cell] of selection.entries()) {
      vectors[index]?.push(
        cell.useNext && (!changedRule || allowCondition) ? cell.next : cell.prior,
      );
    }
    for (const rule of changedRule && !allowCondition ? priorRules : nextRules)
      mergeRule(selectedRules, rule, meter);
  }
  const rates = vectors[0];
  if (rates === undefined || selectedRules.size > 16) return { kind: 'review', ...retained };
  const price: RoutePriceRecord = {
    ...candidate,
    rates,
    timeRules: [...selectedRules.values()],
    contextTiers: boundaries.flatMap((minInputTokens, index) => {
      const tier = vectors[index];
      return index === 0 || tier === undefined ? [] : [{ minInputTokens, rates: tier }];
    }),
  };
  return {
    kind: review ? 'review' : retryAt === undefined ? 'applied' : 'pending',
    price,
    ...(enforceable ? { enforceable: true as const } : {}),
    ...(retryAt === undefined ? {} : { retryAt }),
  };
}
