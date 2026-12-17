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
  readonly #media = new Map<string, { model: string; invocation?: UsageInvocation }>();
  readonly #jobs = new Set<string>();
  #mediaCost = 0;
  #cost = 0;
  #input = 0;
  #output = 0;
  #unpriced = false;
  #closingGap?: number;
  #observedCost = 0;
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
    await this.recordUsage(event);
  }

  /** Durable receipts arrive through the store, live costs through the run stream. */
  async recordUsage(event: RunEvent): Promise<void> {
    try {
      if (event.type !== 'cost:updated') this.#coverage.apply(event);
      switch (event.type) {
        // Freeze the gap at the terminal. The live reader may lag the store,
        // but a later text receipt cannot explain an earlier missing charge.
        case 'run:completed':
          this.#closingGap = event.totalCostMicrocents - this.#cost;
          break;
        case 'run:cancelled':
        case 'run:failed':
          if (event.cumulativeCostMicrocents !== undefined)
            this.#closingGap = event.cumulativeCostMicrocents - this.#cost;
          break;
        case 'media_job:submitted':
          // Submission closes usage coverage, but its reservation is not a bill.
          this.#jobs.add(event.nodeId);
          if (!this.#media.has(event.nodeId)) this.#media.set(event.nodeId, { model: event.model });
          break;
        case 'node:completed':
          // A failure after paid submission leaves only an estimate (ADR-0045 §5).
          this.#jobs.delete(event.nodeId);
          break;
        case 'cost:updated': {
          // ADR-0045 media has no attempt receipt. A text observation must
          // wait for cost:attempt_settled, even if its tokens happen to be zero.
          const { nodeId, model, costMicrocents, inputTokens, outputTokens } = event;
          this.#observedCost = Math.max(this.#observedCost, event.cumulativeCostMicrocents);
          if (event.attemptNumber !== undefined || event.invocation !== undefined) break;
          const priced = event.priced !== false;
          if (!priced) this.#unpriced = true;
          const media = this.#media.get(nodeId);
          if (media?.model !== model) break;
          this.#media.delete(nodeId);
          this.#mediaCost += costMicrocents;
          await this.#parent.onCost?.({
            invocation: media.invocation,
            nodeId,
            model,
            inputTokens,
            outputTokens,
            costMicrocents,
            priced,
          });
          break;
        }
        case 'cost:usage_pending':
          if (event.mediaSubmission)
            this.#media.set(event.nodeId, { model: event.model, invocation: event.invocation });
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
          const pending = this.#media.get(nodeId)?.invocation;
          if (pending && inlineReceiptId(pending) === inlineReceiptId(invocation))
            this.#media.delete(nodeId);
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
    const costMicrocents = this.#cost + this.#mediaCost;
    return {
      tokens,
      usageComplete,
      costMicrocents,
      failure: this.#failure,
      costComplete:
        usageComplete &&
        !this.#unpriced &&
        !this.#failure &&
        this.#media.size === 0 &&
        this.#jobs.size === 0 &&
        this.#observedCost <= costMicrocents &&
        (this.#closingGap === undefined || this.#closingGap === this.#mediaCost),
    };
  }
}
