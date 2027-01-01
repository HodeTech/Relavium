import type { SessionCostRow } from '@relavium/db';
import { isUsageCoverageComplete, type UsageCoverage } from '@relavium/shared';

import { UNREADABLE_BUDGET } from '../config/errors.js';
import { formatUsdExact } from './notation.js';

export type UsageRow = Pick<
  SessionCostRow,
  | 'isLegacy'
  | 'inputTokens'
  | 'outputTokens'
  | 'cacheReadTokens'
  | 'cacheWriteTokens'
  | 'callCount'
  | 'unpricedCalls'
  | 'costMicrocents'
  | 'conservativeMicrocents'
>;

const grouped = new Intl.NumberFormat('en-US');
const natural = (v: number) => Number.isSafeInteger(v) && v >= 0;

function collectUsage(rows: readonly UsageRow[]) {
  let input = 0,
    output = 0,
    read = 0,
    written = 0,
    calls = 0,
    unknown = 0,
    cost = 0;
  let legacy = false,
    held = false,
    overflow = false,
    pricesUnavailable = false;

  for (const row of rows) {
    if (row.isLegacy) {
      legacy = true;
      continue;
    }
    held ||= row.conservativeMicrocents > 0;
    const units = [
      row.inputTokens,
      row.outputTokens,
      row.cacheReadTokens,
      row.cacheWriteTokens,
      row.callCount,
    ];
    overflow ||= !units.every(natural) || (row.callCount === 0 && units.some((unit) => unit > 0));
    pricesUnavailable ||=
      !natural(row.costMicrocents) ||
      !natural(row.unpricedCalls) ||
      row.unpricedCalls > row.callCount;
    input += row.inputTokens;
    output += row.outputTokens;
    read += row.cacheReadTokens;
    written += row.cacheWriteTokens;
    calls += row.callCount;
    unknown += row.unpricedCalls;
    cost += row.costMicrocents;
  }

  const total = input + output + read + written;
  overflow ||= !natural(total) || !natural(calls);
  pricesUnavailable ||= !natural(cost) || !natural(unknown);
  return {
    input,
    output,
    read,
    written,
    calls,
    total,
    unknown,
    cost,
    legacy,
    held,
    overflow,
    pricesUnavailable,
  };
}

function observedPrice(calls: number, unknown: number, cost: number, complete: boolean): string {
  const priced = calls - unknown;
  // ADR-0089 §4: an unpriced modality may still contribute a token subtotal.
  if (priced === 0 && cost === 0) return 'price unknown';
  const estimate = 'Est. ' + formatUsdExact(cost);
  if (priced === 0)
    return (
      estimate +
      ' recorded · price unknown for ' +
      grouped.format(unknown) +
      (unknown === 1 ? ' call' : ' calls')
    );
  if (unknown > 0)
    return (
      estimate +
      ' recorded · ' +
      grouped.format(priced) +
      ' of ' +
      grouped.format(calls) +
      ' calls fully priced · price unknown for ' +
      grouped.format(unknown)
    );
  return complete ? estimate : estimate + ' recorded';
}

/** Fold normalized receipt rows, never display strings or estimates. Cache
 * meters exclude net input. Reasoning is already included in output. */
export function observedUsage(rows: readonly UsageRow[], coverage?: UsageCoverage) {
  const {
    input,
    output,
    read,
    written,
    calls,
    total,
    unknown,
    cost,
    legacy,
    held,
    overflow,
    pricesUnavailable,
  } = collectUsage(rows);
  const complete =
    !legacy && !overflow && coverage?.unverified === false && isUsageCoverageComplete(coverage);
  // A refusal before content retires its invocation without a usage row.
  // Even complete coverage cannot establish that no request was sent.
  const noRecordedUsage =
    complete && calls === 0 && !held && cost === 0 && total === 0 && !pricesUnavailable;
  const hasUsage = calls > 0 || total > 0;
  const usageTokens = () => {
    if (overflow) return 'Token total out of range';
    if (noRecordedUsage) return 'No recorded usage';
    if (!hasUsage) {
      if (coverage?.pendingInvocations) return 'Usage pending';
      return 'Usage unavailable';
    }
    return grouped.format(total) + (complete ? ' tokens' : ' known tokens · incomplete');
  };
  const tokens = usageTokens();
  const price =
    calls > 0 && !overflow && !pricesUnavailable
      ? observedPrice(calls, unknown, cost, complete)
      : undefined;
  return {
    complete,
    tokens,
    price,
    input,
    output,
    read,
    written,
    calls,
    total,
    overflow,
    legacy,
    unknown,
    pricesUnavailable,
  };
}

export interface SavedTurnCounter {
  readonly input: number;
  readonly output: number;
}

/** ADR-0233. A receipt is evidence for a check, but is not itself a
 * saved turn. Check the saved units without charging caches or a worker
 * again. A token cap never authorizes the corresponding financial spend. */
export function checkChatBudget(
  cap: number | undefined,
  evidence: () => {
    readonly saved?: SavedTurnCounter;
    readonly coverage: UsageCoverage;
    readonly rows: readonly UsageRow[];
  },
) {
  const hold = (reason: string) => ({
    kind: 'hold' as const,
    message: 'Cannot verify the token budget. ' + reason,
  });
  if (cap === undefined || cap === 0) return { kind: 'off' as const };
  if (!natural(cap)) return hold('Check the chat limit.');
  try {
    const { saved, coverage, rows } = evidence();
    if (!saved) return hold('The saved chat total is missing.');
    const used = saved.input + saved.output;
    if (![used, saved.input, saved.output].every(natural))
      return hold('The saved chat total is invalid.');
    const observed = observedUsage(rows, coverage);
    if (coverage.pendingInvocations > 0) return hold('Usage is still pending.');
    if (!observed.complete) return hold('Recorded usage is incomplete.');
    if (saved.input > observed.input || saved.output > observed.output)
      return hold('The saved totals disagree with the recorded attempts.');
    if (used >= cap)
      return {
        kind: 'reached' as const,
        used,
        cap,
        message:
          grouped.format(used) +
          ' of ' +
          grouped.format(cap) +
          ' tokens used · Next message paused',
      };
    return { kind: 'available' as const, used, cap };
  } catch {
    return hold('The saved chat total could not be read.');
  }
}

export function usageQualification(coverage?: UsageCoverage): string[] {
  const result: string[] = [];
  if (coverage?.unverified !== false) result.push('usage unverified');
  if (coverage?.pendingInvocations)
    result.push(String(coverage.pendingInvocations) + ' usage pending');
  if (coverage?.unknownCalls)
    result.push(
      'usage unknown for ' +
        String(coverage.unknownCalls) +
        (coverage.unknownCalls === 1 ? ' call' : ' calls'),
    );
  return result;
}

/** Do not reprice an unattributed legacy amount or add held exposure to it. */
export function usageHeadline(
  rows: readonly UsageRow[],
  amount: number,
  coverage?: UsageCoverage,
): string {
  const usage = observedUsage(rows, coverage);
  const reconciled = rows.reduce((sum, row) => sum + row.costMicrocents, 0) === amount;
  const parts = [usage.tokens, ...usageQualification(coverage)];
  if (parts[0] === 'Usage pending' && coverage?.pendingInvocations) parts[0] = 'Usage unavailable';
  if (!natural(amount) || usage.pricesUnavailable) parts.push('Cost unavailable');
  else if (!reconciled || usage.legacy || usage.overflow) {
    if (amount > 0)
      parts.push('Est. ' + formatUsdExact(amount) + ' recorded · breakdown incomplete');
    if (usage.unknown > 0)
      parts.push(
        'price unknown for ' +
          grouped.format(usage.unknown) +
          (usage.unknown === 1 ? ' call' : ' calls'),
      );
  } else if (usage.price !== undefined) parts.push(usage.price);
  return parts.join(' · ');
}

/** Read live policy at the turn boundary. Probing this state never sends the turn. */
export function readChatBudget(
  policy: () => number | undefined,
  evidence: Parameters<typeof checkChatBudget>[1],
) {
  try {
    return checkChatBudget(policy(), evidence);
  } catch {
    return {
      kind: 'hold' as const,
      message: UNREADABLE_BUDGET,
    };
  }
}

export const USAGE_HOLD =
  'Spending stopped for this chat. Check /cost and provider usage. Reopen only after settlement. Unresolved usage still blocks requests.';

export function budgetStatusLine(result: ReturnType<typeof readChatBudget>): string {
  switch (result.kind) {
    case 'off':
      return 'Chat token budget off';
    case 'hold':
      return result.message;
    case 'reached':
      return result.message;
    case 'available':
      return (
        'Chat token budget · ' +
        grouped.format(result.used) +
        ' of ' +
        grouped.format(result.cap) +
        ' tokens used'
      );
  }
}

/** The root accumulator includes each delegated receipt once. A receipt
 * updates these display facts without altering the foreground context. */
export interface Meter {
  readonly tokens: number;
  readonly calls: number;
  readonly incomplete: boolean;
}

export function seedMeter(rows: readonly UsageRow[]): Meter {
  const { total, calls, legacy, overflow } = observedUsage(rows);
  return { tokens: total, calls, incomplete: legacy || overflow };
}

export function addReceipt(
  before: Meter,
  receipt: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens?: number | undefined;
    readonly cacheWriteTokens?: number | undefined;
  },
): Meter {
  const units = [
    receipt.inputTokens,
    receipt.outputTokens,
    receipt.cacheReadTokens ?? 0,
    receipt.cacheWriteTokens ?? 0,
  ];
  const tokens = units.reduce((sum, n) => sum + n, before.tokens);
  const calls = before.calls + 1;
  return {
    tokens,
    calls,
    incomplete: before.incomplete || !units.every(natural) || !natural(tokens) || !natural(calls),
  };
}

/** Keep the coverage words in the compact form. Degrade by dropping
 * price and estimate as a unit instead of truncating the amount. */
export function meterForms(
  meter: Meter,
  coverage: UsageCoverage | undefined,
  amount: number,
  unknown: number,
) {
  const { tokens, calls } = meter;
  const incomplete =
    meter.incomplete || coverage === undefined || !isUsageCoverageComplete(coverage);
  const partial = unknown > 0 || incomplete;
  const tokenCount = () => {
    if (!natural(tokens)) return 'Token total out of range';
    if (calls === 0) {
      if (coverage?.pendingInvocations) return 'Usage pending';
      if (incomplete || amount > 0) return 'Usage unavailable';
      return 'No recorded usage';
    }
    return grouped.format(tokens) + (incomplete ? ' known tokens · incomplete' : ' tokens');
  };
  const count = tokenCount();
  const short = count + (unknown > 0 ? ' · price unknown' : '');
  const showCost = natural(amount) && natural(unknown) && (calls > unknown || amount > 0);
  const recordedPrice = () => {
    if (showCost) return 'Est. ' + formatUsdExact(amount) + (partial ? ' recorded' : '');
    return undefined;
  };
  const price = recordedPrice();
  const details = usageQualification(coverage);
  if (unknown > 0)
    details.push(
      'price unknown for ' + grouped.format(unknown) + (unknown === 1 ? ' call' : ' calls'),
    );
  if (price) details.push(price);
  const full = [count === 'Usage pending' ? 'Usage unavailable' : count, ...details].join(' · ');
  return { short, full, qualified: partial };
}
