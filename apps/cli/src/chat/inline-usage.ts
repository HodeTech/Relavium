import { InMemoryRunStore } from '@relavium/core';
import {
  isUsageCoverageComplete,
  UsageCoverageFold,
  type RunEvent,
  type UsageInvocation,
} from '@relavium/shared';

import type { InlineWorkflowInput } from './inline-workflow.js';

export const inlineReceiptId = ({ producerId, ordinal }: UsageInvocation) =>
  JSON.stringify([producerId, ordinal]);

type Parent = Pick<InlineWorkflowInput, 'onUsagePending' | 'onUsageDisposition' | 'onCost'>;

/**
 * The event stream can end before the last receipt. The run store sees
 * each settled attempt with its child identity until host departure.
 */
export class InlineUsageRunStore extends InMemoryRunStore {
  readonly #parent: Parent;
  readonly #coverage = new UsageCoverageFold();
  readonly #partial = new Map<string, { input: number; output: number }>();
  #cost = 0;
  #input = 0;
  #output = 0;
  #unpriced = false;
  #unmatchedCost = false;
  #failure?: Error;

  constructor(parent: Parent) {
    super();
    this.#parent = parent;
  }

  override async persistEvent(
    event: RunEvent,
    context?: Parameters<InMemoryRunStore['persistEvent']>[1],
  ): Promise<void> {
    await super.persistEvent(event, context);
    try {
      this.#coverage.apply(event);
      switch (event.type) {
        // Compare at the terminal boundary. A later receipt can add to the
        // subtotal, but cannot account for an earlier non-attempt charge.
        case 'run:completed':
          this.#unmatchedCost = event.totalCostMicrocents !== this.#cost;
          break;
        case 'run:cancelled':
        case 'run:failed':
          this.#unmatchedCost =
            event.cumulativeCostMicrocents !== undefined &&
            event.cumulativeCostMicrocents !== this.#cost;
          break;
        case 'cost:usage_pending':
          if (event.providerManaged === true && this.#parent.onUsagePending === undefined)
            throw new Error('Durable usage for the inline request is unavailable.');
          await this.#parent.onUsagePending?.({
            invocation: event.invocation,
            nodeId: event.nodeId,
            model: event.model,
            ...(event.providerManaged === true ? { providerManaged: true } : {}),
          });
          break;
        case 'cost:usage_disposition': {
          const { disposition, invocation, nodeId, model } = event;
          if (disposition.kind === 'incomplete') {
            const known =
              disposition.evidence.kind === 'partial' ? disposition.evidence.known : undefined;
            const key = inlineReceiptId(invocation);
            const prior = this.#partial.get(key);
            const input = known?.inputTokens ?? prior?.input ?? 0;
            const output = known?.outputTokens ?? prior?.output ?? 0;
            if (event.receiptPending) this.#partial.set(key, { input, output });
            else {
              this.#partial.delete(key);
              this.#input += input;
              this.#output += output;
            }
          }
          await this.#parent.onUsageDisposition?.({
            invocation,
            nodeId,
            model,
            disposition,
            ...(event.receiptPending === true ? { receiptPending: true } : {}),
          });
          break;
        }
        case 'cost:attempt_settled': {
          const {
            invocation,
            nodeId,
            model,
            inputTokens,
            outputTokens,
            cacheReadTokens,
            cacheWriteTokens,
            costMicrocents,
            priced,
          } = event;
          // A late complete receipt replaces its own partial counts. Other
          // attempts on this node may already have finished in the meantime.
          if (invocation) this.#partial.delete(inlineReceiptId(invocation));
          this.#cost += costMicrocents;
          this.#input += inputTokens;
          this.#output += outputTokens;
          if (!priced) this.#unpriced = true;
          await this.#parent.onCost?.({
            invocation,
            nodeId,
            model,
            inputTokens,
            outputTokens,
            costMicrocents,
            priced,
            ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
            ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
          });
          break;
        }
      }
    } catch (cause) {
      this.#failure ??=
        cause instanceof Error ? cause : new Error('The parent ledger write failed.');
      throw this.#failure;
    }
  }

  summary() {
    const tokens = { input: this.#input, output: this.#output };
    for (const partial of this.#partial.values()) {
      tokens.input += partial.input;
      tokens.output += partial.output;
    }
    const usageComplete = isUsageCoverageComplete(this.#coverage.snapshot().coverage);
    return {
      tokens,
      usageComplete,
      costMicrocents: this.#cost,
      failure: this.#failure,
      costComplete: usageComplete && !this.#unpriced && !this.#unmatchedCost && !this.#failure,
    };
  }
}
