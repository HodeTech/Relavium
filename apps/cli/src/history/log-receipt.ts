import type { RunEvent } from '@relavium/shared';
import { createUsageAccumulator, UNVERIFIED_USAGE } from './usage-coverage.js';
import { readPerRunOrDegrade } from './per-run-read.js';
import { receiptParts, RunReceiptText } from '../render/receipt-text.js';
import { formatDuration } from '../render/notation.js';

/** Feed the original read and every followed batch in sequence.
 * A cumulative snapshot covers overlapping attempts. Keep any
 * conservative estimate and reserved allowance out of recorded spend. */
export class LogReceipt {
  readonly #usage = createUsageAccumulator();
  readonly #text = new RunReceiptText();
  #amount: number | undefined;
  #duration: number | undefined;
  #unreadable = false;
  #terminal = false;
  #gap = false;

  apply(events: readonly RunEvent[], skipped: number) {
    this.#gap ||= skipped > 0;
    if (this.#unreadable) return;
    // Discard contradictory historical evidence as a unit. A host error
    // must still reach the existing failure boundary.
    this.#unreadable = readPerRunOrDegrade(undefined, () => {
      for (const event of events) {
        this.#usage.apply(event);
        this.#text.apply(event);
        if (event.type === 'run:completed') {
          this.#amount = event.totalCostMicrocents;
          this.#duration = event.durationMs;
          this.#terminal = true;
        } else {
          if (event.type === 'run:failed' || event.type === 'run:cancelled') this.#terminal = true;
          if ('cumulativeCostMicrocents' in event && event.cumulativeCostMicrocents !== undefined)
            this.#amount = Math.max(this.#amount ?? 0, event.cumulativeCostMicrocents);
        }
      }
      return undefined;
    }).degraded;
  }
  summary() {
    if (this.#unreadable) return 'Usage unavailable. The recorded usage events disagree.';
    const live = !this.#terminal;
    return [
      ...(this.#duration === undefined ? [] : [formatDuration(this.#duration)]),
      ...(this.#gap ? ['Partial log'] : []),
      ...(live ? ['Not final'] : []),
      ...receiptParts(
        this.#text.snapshot(),
        this.#gap ? UNVERIFIED_USAGE : this.#usage.coverage(),
        this.#amount,
        this.#usage.unpricedCalls(),
        { gap: this.#gap, live },
      ),
    ]
      .join(' - ')
      .replaceAll(' · ', ' - ');
  }
}
