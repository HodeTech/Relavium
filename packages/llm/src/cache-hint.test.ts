import { describe, expect, it, vi } from 'vitest';

import { LlmProviderError, makeLlmError } from './llm-error.js';
import { CostTracker } from './cost-tracker.js';
import { FallbackChain, type PreAttemptInfo } from './fallback-chain.js';
import { LlmRequestSchema, type LlmProvider, type LlmRequest } from './types.js';

const request = {
  model: 'claude-haiku-4-5',
  maxTokens: 7,
  messages: [{ role: 'user', content: [{ type: 'text', text: 'fixture' }] }],
  cache: { enabled: true },
} satisfies LlmRequest;

function adapter(
  id: LlmProvider['id'],
  generate: LlmProvider['generate'],
  custom = false,
): LlmProvider {
  return {
    id,
    ...(custom ? { customEndpoint: true } : {}),
    supports: {
      tools: true,
      streaming: true,
      parallelToolCalls: true,
      vision: false,
      promptCache: true,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
    generate,
    stream() {
      throw new Error('This fixture drives generate');
    },
  };
}

describe('candidate-specific prompt-cache admission', () => {
  it('uses the strict provider-neutral hint schema', () => {
    expect(LlmRequestSchema.parse(request).cache).toEqual({ enabled: true });
    expect(
      LlmRequestSchema.safeParse({ ...request, cache: { enabled: true, ttl: '1h' } }).success,
    ).toBe(true);
    expect(
      LlmRequestSchema.safeParse({ ...request, cache: { enabled: true, ttl: '10m' } }).success,
    ).toBe(false);
    expect(
      LlmRequestSchema.safeParse({ ...request, cache: { enabled: true, vendor: 'value' } }).success,
    ).toBe(false);
  });

  it.each([
    { ...request, cache: { enabled: true, ttl: '2h' } },
    { ...request, cache: { enabled: true, vendor: 'value' } },
    { ...request, cache: { enabled: 'true' } },
    {
      ...request,
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'fixture', cacheBreakpoint: false }] },
      ],
    },
    {
      ...request,
      messages: [
        {
          role: 'tool',
          content: [
            { type: 'tool_result', toolCallId: 'fixture', result: 'done', cacheBreakpoint: true },
          ],
        },
      ],
    },
  ])(
    'refuses malformed inert authority before preflight, key lookup or adapter invocation %#',
    async (invalid) => {
      const generate = vi.fn<LlmProvider['generate']>();
      const preAttempt = vi.fn();
      const keyFor = vi.fn(() => 'fixture');
      const chain = new FallbackChain(
        [{ model: request.model, provider: adapter('anthropic', generate), maxAttempts: 1 }],
        { keyFor, preAttempt, sleep: () => Promise.resolve() },
      );
      const input: LlmRequest = { ...request };
      Object.defineProperties(input, Object.getOwnPropertyDescriptors(invalid));
      await expect(chain.generate(input)).rejects.toMatchObject({
        llmError: { kind: 'bad_request' },
      });
      expect(preAttempt).not.toHaveBeenCalled();
      expect(keyFor).not.toHaveBeenCalled();
      expect(generate).not.toHaveBeenCalled();
    },
  );

  it('drops the hint on non-Anthropic and custom attempts and restores it on an eligible fallback', async () => {
    const requests: LlmRequest[] = [];
    const preflight: PreAttemptInfo[] = [];
    const costTracker = new CostTracker();
    const record = vi.spyOn(costTracker, 'record');
    const refusing =
      (id: LlmProvider['id']): LlmProvider['generate'] =>
      (input) => {
        requests.push(input);
        return Promise.reject(
          new LlmProviderError(
            makeLlmError({
              provider: id,
              kind: 'transport',
              message: 'fixture error',
            }),
          ),
        );
      };
    const chain = new FallbackChain(
      [
        { model: 'gpt-4o', provider: adapter('openai', refusing('openai')), maxAttempts: 1 },
        {
          model: request.model,
          provider: adapter('anthropic', refusing('anthropic'), true),
          maxAttempts: 1,
        },
        {
          model: request.model,
          provider: adapter('anthropic', (input) => {
            requests.push(input);
            return Promise.resolve({
              content: [{ type: 'text', text: 'ok' }],
              stopReason: 'stop',
              raw: undefined,
              usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
            });
          }),
          maxAttempts: 1,
        },
      ],
      {
        costTracker,
        keyFor: () => 'fixture',
        sleep: () => Promise.resolve(),
        preAttempt: (info) => {
          preflight.push(info);
        },
      },
    );
    await chain.generate(request);
    expect(requests.map(({ cache }) => cache)).toEqual([undefined, undefined, { enabled: true }]);
    expect(requests.map(({ maxTokens }) => maxTokens)).toEqual([7, 7, 7]);
    expect(preflight.map(({ cacheWritePossible }) => cacheWritePossible)).toEqual([
      undefined,
      undefined,
      true,
    ]);
    expect(record).toHaveBeenCalledExactlyOnceWith(
      request.model,
      { inputTokens: 1, outputTokens: 1 },
      true,
    );
  });
});
