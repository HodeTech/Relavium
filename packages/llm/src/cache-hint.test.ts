import { describe, expect, it } from 'vitest';

import { LlmProviderError, makeLlmError } from './llm-error.js';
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

  it('drops the hint on non-Anthropic and custom attempts and restores it on an eligible fallback', async () => {
    const requests: LlmRequest[] = [];
    const preflight: PreAttemptInfo[] = [];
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
  });
});
