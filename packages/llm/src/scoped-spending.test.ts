import { describe, expect, it, vi } from 'vitest';
import { createOpenAiAdapter } from './adapters/openai.js';
import { LlmProviderError } from './llm-error.js';
import { prepareOutputCapPlan } from './output-cap.js';
import {
  bindScopedSpend,
  prepareScopedSpend,
  protectScopedProvider,
  quoteScopedSpend,
  type ScopedSpendReceipt,
  type ScopedSpendEstimate,
} from './scoped-spending.js';
import type { LlmRequest } from './types.js';

const request: LlmRequest = {
  model: 'gpt-4o',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
  maxTokens: 28,
};
const plan = prepareOutputCapPlan({
  model: request.model,
  provider: 'openai',
  endpoint: 'official',
  maxTokens: request.maxTokens,
  providerOptions: undefined,
});

function setup(overrides?: Partial<ScopedSpendEstimate>) {
  const estimate = {
    unit: 'USD',
    scale: 8,
    reserved: 42,
    routeKey: 'route',
    priceSha256: 'price',
    inputLimit: 2048,
    outputLimit: 28,
    ...overrides,
  };
  const fetch = vi.fn(() =>
    Promise.resolve(
      Response.json({
        model: request.model,
        choices: [
          { index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } },
        ],
        usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
      }),
    ),
  );
  const finish = vi.fn((): ScopedSpendReceipt => ({ kind: 'settled' as const, amount: 42 }));
  const beforeDispatch = vi.fn();
  const open = vi.fn(() => ({ beforeDispatch, finish }));
  const provider = protectScopedProvider(
    createOpenAiAdapter({ fetch, maxRetries: 0 }),
    () => ({ estimate, open }),
    () => {},
  );
  const options = () =>
    bindScopedSpend(
      { retainWork: (factory) => factory() },
      prepareScopedSpend(provider, request, plan),
      {},
    );
  return { estimate, fetch, finish, beforeDispatch, open, provider, options };
}

describe('scoped spending admission', () => {
  it.each([
    { reserved: -1 },
    { reserved: 1.5 },
    { reserved: Number.MAX_SAFE_INTEGER + 1 },
    { scale: 7 },
    { scale: 9 },
    { scale: -1 },
    { providerManaged: true as const },
  ])('refuses an invalid quote %j before opening or sending', (bad) => {
    const { provider, open, fetch, options } = setup(bad);
    expect(() => quoteScopedSpend(provider, request, plan)).toThrow(LlmProviderError);
    expect(options).toThrow(LlmProviderError);
    expect(open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('freezes the quote and permits one dispatch exclusively on its own provider', async () => {
    const { provider, open, fetch, finish, estimate, options } = setup();
    const quote = quoteScopedSpend(provider, request, plan);
    const approved = options();
    estimate.reserved = 0;
    expect(quote?.reserved).toBe(42);
    expect(Object.isFrozen(quote)).toBe(true);
    await expect(setup().provider.generate(request, 'local', approved)).rejects.toThrow(
      LlmProviderError,
    );
    await expect(provider.generate(request, 'local', approved)).resolves.toMatchObject({
      stopReason: 'stop',
    });
    await expect(provider.generate(request, 'local', approved)).rejects.toThrow(LlmProviderError);
    expect(open).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
    expect(finish.mock.calls).toMatchObject([[{ kind: 'measured' }]]);
  });
  it('records an unsent request on refusal before dispatch', async () => {
    const { provider, fetch, beforeDispatch, finish, options } = setup();
    beforeDispatch.mockImplementationOnce(() => {
      throw new Error('refused');
    });
    finish.mockReturnValueOnce({ kind: 'unsent' });
    await expect(provider.generate(request, 'local', options())).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(finish.mock.calls).toEqual([[{ kind: 'unsent' }]]);
  });
  it('retains evidence if a delivered charge cannot be settled and never sends twice', async () => {
    const { provider, fetch, finish, options } = setup();
    finish.mockImplementationOnce(() => {
      throw new Error('private settlement details');
    });
    const approved = options();
    await expect(provider.generate(request, 'local', approved)).rejects.toMatchObject({
      llmError: { code: 'route_spend_uncertain', usage: { kind: 'partial' } },
    });
    await expect(provider.generate(request, 'local', approved)).rejects.toThrow(LlmProviderError);
    expect(fetch).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledOnce();
  });
});
