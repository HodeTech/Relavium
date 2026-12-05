import {
  cost,
  prepareOutputCapPlan,
  type LlmProvider,
  type LlmRequest,
  type ModelPricing,
} from '@relavium/llm';
import { describe, expect, it } from 'vitest';

import type { TextPreEgressInfo } from './agent-turn.js';
import { quoteBudgetAllowance } from './budget-allowance.js';
import { BudgetExceededError, BudgetGovernor } from './budget-governor.js';

const model = 'claude-haiku-4-5';
const provider: LlmProvider = {
  id: 'anthropic',
  supports: {
    tools: false,
    streaming: true,
    parallelToolCalls: false,
    vision: false,
    promptCache: true,
    reasoning: false,
    media: {
      input: { audio: false, document: false, image: false, video: false },
      outputCombinations: [],
    },
  },
  generate: () => Promise.reject(new Error('No provider egress in this test')),
  async *stream() {
    await Promise.resolve();
    yield { type: 'stop', stopReason: 'stop', usage: { kind: 'missing', reason: 'not_reported' } };
  },
};
const prices = new Map<string, ModelPricing>([
  [
    model,
    {
      nativeId: model,
      displayName: model,
      provider: 'anthropic',
      contextWindowTokens: 100_000,
      maxOutputTokens: 1_024,
      inputPerMtokMicrocents: 1_000_000,
      cacheWritePerMtokMicrocents: 2_000_000,
      cachedInputPerMtokMicrocents: 100_000,
      outputPerMtokMicrocents: 1_000_000,
    },
  ],
]);
const identity = {
  model,
  provider: 'anthropic',
  endpoint: 'official',
  maxTokens: 1,
  providerOptions: undefined,
} as const;
const info: TextPreEgressInfo = {
  ...identity,
  route: 'text',
  inputTokensEstimate: 10,
  maxTokensEstimate: undefined,
  outputCapPlan: prepareOutputCapPlan(identity),
};

describe('ADR-0150 cache-write admission and quotes', () => {
  it('blocks on the write premium alone', async () => {
    const governor = new BudgetGovernor({
      budget: { max_cost_microcents: 15, on_exceed: 'fail', strict_cost_cap: true },
      resolvePrice: prices,
      emit: () => Promise.resolve(),
    });
    await expect(
      governor.checkPreEgress({ ...info, cacheWritePossible: true }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(governor.checkPreEgress(info)).resolves.toBeDefined();
  });

  it('uses the same rate in the frozen quote and suppresses the premium for a custom candidate', () => {
    const request: LlmRequest = {
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'fixture' }] }],
      maxTokens: 1,
      cache: { enabled: true },
    };
    const quoteFor = (candidate: LlmProvider) =>
      quoteBudgetAllowance({
        route: 'text',
        entries: [{ provider: candidate, model, maxAttempts: 1 }],
        request,
        inputTokensEstimate: 10,
        maxTokensEstimate: undefined,
        maxToolTurns: 0,
        overlay: prices,
        strictCostCap: true,
      });
    expect(quoteFor(provider)).toMatchObject({
      kind: 'quoted',
      quote: {
        amount: { kind: 'representable', microcents: 22 },
      },
    });
    expect(quoteFor({ ...provider, customEndpoint: true })).toMatchObject({
      kind: 'quoted',
      quote: {
        amount: { kind: 'representable', microcents: 11 },
      },
    });
  });

  it('covers the independently rounded prompt classes even when estimated counts are exact', async () => {
    const basePrice = prices.get(model);
    if (basePrice === undefined) throw new Error('missing fixture price');
    const overlay = new Map([
      [
        model,
        {
          ...basePrice,
          inputPerMtokMicrocents: 500_000,
          cacheWritePerMtokMicrocents: 500_100,
        },
      ],
    ]);
    const settled = cost(
      model,
      {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 2047,
      },
      overlay,
    ).microcents;
    expect(settled).toBe(1026);
    const governor = new BudgetGovernor({
      budget: { max_cost_microcents: settled - 1, on_exceed: 'fail', strict_cost_cap: true },
      resolvePrice: overlay,
      emit: () => Promise.resolve(),
    });
    await expect(
      governor.checkPreEgress({ ...info, inputTokensEstimate: 2048, cacheWritePossible: true }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
  });
});
