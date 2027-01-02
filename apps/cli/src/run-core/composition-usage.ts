import type { CheckpointState } from '@relavium/core';
import { UsageCoverageFold, type RunEvent, type UsageCoverage } from '@relavium/shared';

type ChildState = Pick<
  CheckpointState,
  'usageCoverage' | 'cumulativeCostMicrocents' | 'cumulativeUnpricedCalls' | 'lastSequenceNumber'
>;

export interface ChildProgress {
  readonly runId: string;
  readonly status: 'active' | 'waiting' | 'completed' | 'cancelled' | 'failed';
  readonly paid?: number;
  readonly coverage?: UsageCoverage;
  readonly unpricedCalls?: number;
  readonly warning?: boolean;
}

export function childCharges(state: ChildState) {
  return {
    paid: state.cumulativeCostMicrocents,
    unpricedCalls: state.cumulativeUnpricedCalls ?? 0,
    ...(state.usageCoverage ? { coverage: state.usageCoverage.coverage } : {}),
  };
}

/** The parent display sees one running total per child. Keep only the
 * outstanding identities for this leg. Restore inherited uncertainty
 * from the same checkpoint as the child, without another database read. */
export class ChildProgressTracker {
  readonly #runId: string;
  #coverage = new UsageCoverageFold();
  #unpriced = 0;
  #snapshotUnpriced = 0;
  #amount = 0;
  #waiting = false;
  #lastSequence = -1;

  constructor(runId: string) {
    this.#runId = runId;
  }

  restore(state: ChildState, waiting: boolean) {
    this.#coverage = new UsageCoverageFold(state.usageCoverage);
    this.#unpriced = state.cumulativeUnpricedCalls ?? 0;
    this.#snapshotUnpriced = this.#unpriced;
    this.#amount = state.cumulativeCostMicrocents;
    this.#lastSequence = state.lastSequenceNumber;
    this.#waiting = waiting;
  }

  observe(event: RunEvent): ChildProgress | undefined {
    if (event.runId !== this.#runId || event.sequenceNumber <= this.#lastSequence) return;
    this.#lastSequence = event.sequenceNumber;
    switch (event.type) {
      case 'human_gate:paused':
      case 'run:dispatch_blocked':
        this.#waiting = true;
        break;
      case 'human_gate:resumed':
      case 'run:dispatch_released':
        this.#waiting = false;
        break;
      case 'budget:warning':
        break;
      case 'cost:coverage_started':
      case 'cost:usage_pending':
      case 'cost:usage_disposition':
      case 'cost:attempt_settled':
        if (event.usageCoverage !== undefined || !this.#coverage.applyDurable(event)) return;
        if (event.type === 'cost:attempt_settled') {
          this.#amount = Math.max(this.#amount, event.cumulativeCostMicrocents);
          if (!event.priced) this.#unpriced++;
        }
        break;
      default:
        return;
    }
    // A sibling snapshot can already include a later unpriced receipt.
    this.#snapshotUnpriced = Math.max(this.#snapshotUnpriced, event.cumulativeUnpricedCalls ?? 0);
    return {
      runId: this.#runId,
      status: this.#waiting ? 'waiting' : 'active',
      paid: this.#amount,
      unpricedCalls: Math.max(this.#unpriced, this.#snapshotUnpriced),
      coverage: this.#coverage.snapshot().coverage,
      ...(event.type === 'budget:warning' ? { warning: true } : {}),
    };
  }
}
