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
          excluded: [...calendar.excludedDates].sort(),
        }),
  };
}

function ruleOrder(left: TimeRule, right: TimeRule): number {
  return order(canonicalJson(timeShape(left)), canonicalJson(timeShape(right)));
}

/** Scope the dwell to normalized economic facts, independent of signatures and evidence labels. */
export function routePriceEconomicFacts(price: RoutePriceRecord): string {
  const meters = price.rates.map(({ meter }) => meter).sort();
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

export interface CatalogPriceAdmission {
  readonly kind: 'applied' | 'pending' | 'review';
  readonly price?: RoutePriceRecord;
  readonly retryAt?: number;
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
  const { candidate, previous, firstSeenAt, now } = input;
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
      ...input.reference
        .filter((prior) => matchingIdentity(candidate, prior))
        .flatMap(({ contextTiers }) => contextTiers.map(({ minInputTokens }) => minInputTokens)),
    ]),
  ].sort((a, b) => a - b);
  const vectors = boundaries.map((): RoutePriceRate[] => []);
  if (boundaries.length > 17 || previous.rates.length !== candidate.rates.length)
    return { kind: 'review', ...retained };

  let review = false;
  let retryAt: number | undefined;
  const selectedRules = new Map<string, TimeRule>();
  for (const { meter } of rateVector(candidate.rates)) {
    const priorRules = rulesFor(previous, meter);
    const nextRules = rulesFor(candidate, meter);
    if (canonicalJson(priorRules.map(timeShape)) !== canonicalJson(nextRules.map(timeShape)))
      return { kind: 'review', ...retained };
    const prevFactors = ['1', ...priorRules.map(({ multiplier }) => multiplier)];
    const nextFactors = ['1', ...nextRules.map(({ multiplier }) => multiplier)];
    const changedRule = prevFactors.some(
      (factor, index) => decimal(factor) !== decimal(nextFactors[index] ?? ''),
    );
    let allowCondition = true;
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
        const references = [
          previous,
          ...input.reference.filter((reference) => matchingIdentity(candidate, reference)),
        ];
        for (const reference of references) {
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
      const wait = firstSeenAt + (low ? 7 * day : day);
      const blocksReduction =
        decrease && ((nearZero && input.meteredBuiltIn) || (changedRule && increase));
      const useNext = !decrease || (!blocksReduction && now >= wait);
      review ||= blocksReduction;
      if (!useNext && !blocksReduction) retryAt = Math.max(retryAt ?? 0, wait);
      selection.push({ next, prior, useNext });
      allowCondition &&= useNext;
    }
    for (const [index, cell] of selection.entries()) {
      vectors[index]?.push(
        cell.useNext && (!changedRule || allowCondition) ? cell.next : cell.prior,
      );
    }
    for (const rule of changedRule && !allowCondition ? priorRules : nextRules) {
      const key = canonicalJson({ ...rule, meters: [] });
      const previousRule = selectedRules.get(key);
      selectedRules.set(key, { ...rule, meters: [...(previousRule?.meters ?? []), meter] });
    }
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
    ...(retryAt === undefined ? {} : { retryAt }),
  };
}
