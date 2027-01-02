import {
  UsageCoverageFold,
  type CostAttemptSettledEvent,
  type RunEvent,
  type UsageCoverage,
} from '@relavium/shared';
import { formatUsdExact } from './notation.js';
import { reportedCostParts } from './tui/format.js';
import { addReceipt, type Meter, usageQualification } from './usage-summary.js';

const count = new Intl.NumberFormat('en-US');
const valid = (v: number) => Number.isSafeInteger(v) && v >= 0;

interface Components {
  readonly inputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
  readonly cacheReadTokens?: number | undefined;
  readonly cacheWriteTokens?: number | undefined;
  readonly reasoningTokens?: number | undefined;
}

/** Preserve missing components, including on a receipt where zero was actually observed. */
export function tokenComponents(row: Components): string {
  const fields: readonly [number | undefined, string][] = [
    [row.inputTokens, 'in'],
    [row.outputTokens, 'out'],
    [row.cacheReadTokens, 'cache read'],
    [row.cacheWriteTokens, 'cache write'],
    [row.reasoningTokens, 'reasoning within output'],
  ];
  return fields
    .flatMap(([value, label]) =>
      value === undefined
        ? []
        : [(valid(value) ? count.format(value) : 'unavailable') + ' ' + label],
    )
    .join(' · ');
}

export function settledPrice(event: CostAttemptSettledEvent): string {
  const estimate = 'Est. ' + formatUsdExact(event.costMicrocents);
  if (event.priced) return estimate;
  return event.costMicrocents > 0 ? estimate + ' recorded · price unknown' : 'price unknown';
}

export function settledText(event: CostAttemptSettledEvent): string {
  return tokenComponents(event) + ' · ' + settledPrice(event);
}

export type RunReceiptEvent = Extract<
  RunEvent,
  { type: 'cost:usage_pending' | 'cost:usage_disposition' | 'cost:attempt_settled' }
>;

/** This identity stays fixed even if the node has already started a retry. */
export function receiptKey(event: RunReceiptEvent): string | undefined {
  return event.invocation === undefined
    ? undefined
    : JSON.stringify([
        event.invocation.producerId,
        event.invocation.ordinal,
        event.invocation.dispatchId,
        event.invocation.round,
        event.invocation.chainAttempt,
        event.nodeId,
        event.model,
      ]);
}

const emptyMeter: Meter = { tokens: 0, calls: 0, incomplete: false };

/** The durable ledger and its display must agree on which receipt retired
 * an opening. Keep legacy rows and resumed slices with no observed opening.
 * The live coverage projection still observes transient cost updates. */
export function acceptDurableReceipt(fold: UsageCoverageFold, event: RunEvent): boolean {
  if (event.type === 'cost:updated') return false;
  if (fold.highWater > 0) {
    if (event.type === 'cost:attempt_settled' && event.invocation)
      return fold.complete(event.model, event.invocation, event);
    if (event.type === 'cost:usage_disposition')
      return fold.disposition(
        event.model,
        event.invocation,
        event.disposition,
        event.receiptPending,
        event,
      );
  }
  fold.apply(event);
  return true;
}

/** The durable per-attempt event, not its transient cost update, owns each
 * token. Retain correlation only for outstanding receipts. A later
 * settlement replaces its own partial observation, never another model's. */
export class RunReceiptText {
  #complete = emptyMeter;
  #partial = emptyMeter;
  readonly #pending = new Map<string, Components>();
  #openings?: UsageCoverageFold;
  #media = false;
  #unpriced = 0;
  #hasBasis = false;
  #refused = false;

  apply(event: RunEvent): void {
    // A failed workflow ledger append is still delivered, with unchanged
    // authoritative coverage. It supplies no receipt (ADR-0078).
    if (event.type.startsWith('cost:') && event.usageCoverage !== undefined) return;
    if (event.type === 'cost:usage_pending') this.#openings ??= new UsageCoverageFold();
    if (this.#openings && !acceptDurableReceipt(this.#openings, event)) return;
    if (event.type === 'cost:coverage_started') this.#hasBasis = event.basis === 'complete';
    if (
      event.type === 'media_job:submitted' ||
      (event.type === 'cost:usage_pending' && event.mediaSubmission)
    )
      this.#media = true;
    if (event.type !== 'cost:attempt_settled' && event.type !== 'cost:usage_disposition') return;
    const key = receiptKey(event);
    if (event.type === 'cost:attempt_settled') {
      const settleReceipt = () => {
        if (key !== undefined) this.#pending.delete(key);
        this.#complete = addReceipt(this.#complete, event);
        if (!event.priced) this.#unpriced++;
      };
      settleReceipt();
      return;
    }
    if (event.disposition.kind === 'official_refusal') this.#refused = true;
    if (key === undefined || event.disposition.kind !== 'incomplete') return;
    const prior = this.#pending.get(key);
    const evidence = event.disposition.evidence;
    const row = evidence.kind === 'partial' ? { ...prior, ...evidence.known } : prior;
    if (!row) return;
    if (event.receiptPending) this.#pending.set(key, row);
    else {
      this.#pending.delete(key);
      this.#partial = addPartial(this.#partial, row);
    }
  }

  /** The display owns a snapshot, never the live correlation map. */
  snapshot() {
    let partial = this.#partial;
    for (const row of this.#pending.values()) partial = addPartial(partial, row);
    return {
      settled: this.#complete,
      partial,
      unpriced: this.#unpriced,
      media: this.#media,
      hasBasis: this.#hasBasis,
      refused: this.#refused,
    } as const;
  }

  summary(
    coverage: UsageCoverage | undefined,
    amount: number | undefined,
    unpriced: number,
  ): string {
    return receiptParts(this.snapshot(), coverage, amount, unpriced).join(' · ');
  }
}

export type RunReceipts = ReturnType<RunReceiptText['snapshot']>;

/** Only the run-wide cost snapshot survives a resume without its earlier
 * receipts. Never divide that amount by just the calls in the current leg.
 * Return whole facts so the live and persistent views can fit them intact. */
export function receiptParts(
  { settled, partial, media, hasBasis, unpriced, refused }: RunReceipts,
  coverage: UsageCoverage | undefined,
  amount: number | undefined,
  missing: number,
  options: { readonly gap?: boolean; readonly live?: boolean } = {},
): string[] {
  const known = settled.tokens + partial.tokens;
  const reasons = usageQualification(coverage);
  const missingPrices = Math.max(missing, unpriced);
  const hasCalls = settled.calls + partial.calls > 0;
  const wholeStream = hasBasis && !options.gap;
  if (
    wholeStream &&
    !options.live &&
    amount === 0 &&
    reasons.length === 0 &&
    !media &&
    !refused &&
    !missingPrices &&
    !hasCalls
  )
    return ['No model calls'];
  const incomplete = reasons.length > 0 || partial.calls > 0 || !wholeStream;
  const tokenCount = () => {
    if (!valid(known) || partial.incomplete || settled.incomplete)
      return 'Token total out of range';
    if (hasCalls)
      return count.format(known) + (incomplete ? ' known tokens · incomplete' : ' tokens');
    return 'Usage unavailable';
  };
  const tokens = tokenCount();
  // A resumed, verified zero run amount can be shown without reconstructing
  // earlier token receipts. An empty live prefix cannot establish a zero.
  const inherited = !hasBasis && !options.live && reasons.length === 0;
  if (
    amount === undefined ||
    (amount === 0 && !media && !settled.calls && !missingPrices && !inherited)
  ) {
    if (missingPrices > 0)
      reasons.push(
        'price unknown for ' +
          count.format(missingPrices) +
          (missingPrices === 1 ? ' call' : ' calls'),
      );
    return [tokens, ...reasons];
  }
  const priced = settled.calls - missingPrices;
  if (!incomplete && !media && priced > 0 && missingPrices > 0 && valid(amount)) {
    return [
      tokens,
      ...reasons,
      'Est. ' +
        formatUsdExact(amount) +
        ' recorded · ' +
        count.format(priced) +
        ' of ' +
        count.format(settled.calls) +
        ' calls fully priced',
      'price unknown for ' + count.format(missingPrices),
    ];
  }
  return [tokens, ...reportedCostParts(amount, coverage, missingPrices)];
}

function addPartial(meter: Meter, row: Components): Meter {
  // Reasoning alone proves a subset, not the output count. Display that
  // evidence in the event detail without treating it as another meter.
  const { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens } = row;
  if ([inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens].every((v) => v === undefined))
    return meter;
  return addReceipt(meter, {
    inputTokens: inputTokens ?? 0,
    outputTokens: outputTokens ?? 0,
    cacheReadTokens,
    cacheWriteTokens,
  });
}
