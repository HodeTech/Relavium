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
  readonly #gates = new Map<string, string>();
  #dispatchHold: number | undefined;
  #lastSequence = -1;

  constructor(runId: string) {
    this.#runId = runId;
  }

  get status(): 'waiting' | 'active' {
    return this.#gates.size || this.#dispatchHold !== undefined ? 'waiting' : 'active';
  }

  restore(state: ChildState & Pick<CheckpointState, 'pendingGates' | 'pendingDispatchHold'>) {
    this.#coverage = new UsageCoverageFold(state.usageCoverage);
    this.#unpriced = state.cumulativeUnpricedCalls ?? 0;
    this.#snapshotUnpriced = this.#unpriced;
    this.#amount = state.cumulativeCostMicrocents;
    this.#lastSequence = state.lastSequenceNumber;
    this.#gates.clear();
    for (const gate of state.pendingGates) this.#gates.set(gate.gateId, gate.nodeId);
    this.#dispatchHold = state.pendingDispatchHold?.sequenceNumber;
  }

  #resume(node: string, gateId?: string) {
    if (gateId !== undefined) {
      if (this.#gates.get(gateId) === node) this.#gates.delete(gateId);
      return;
    }
    // A legacy decision without an ID can only target one unambiguous gate.
    const matches = [...this.#gates].filter(([, id]) => id === node);
    if (matches.length === 1 && matches[0]) this.#gates.delete(matches[0][0]);
  }

  observe(event: RunEvent): ChildProgress | undefined {
    if (event.runId !== this.#runId || event.sequenceNumber <= this.#lastSequence) return;
    this.#lastSequence = event.sequenceNumber;
    switch (event.type) {
      case 'human_gate:paused':
        this.#gates.set(event.gateId, event.nodeId);
        break;
      case 'human_gate:resumed':
        this.#resume(event.nodeId, event.gateId);
        break;
      case 'run:dispatch_blocked':
        this.#dispatchHold = event.sequenceNumber;
        break;
      case 'run:dispatch_released':
        if (this.#dispatchHold === event.blockedSequenceNumber) this.#dispatchHold = undefined;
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
      status: this.status,
      paid: this.#amount,
      unpricedCalls: Math.max(this.#unpriced, this.#snapshotUnpriced),
      coverage: this.#coverage.snapshot().coverage,
      ...(event.type === 'budget:warning' ? { warning: true } : {}),
    };
  }
}
