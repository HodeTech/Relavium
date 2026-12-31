import type { LlmProvider, LlmRequest } from '@relavium/llm';

export function scriptProvider(
  requests: LlmRequest[],
  answer: (request: LlmRequest) => unknown,
): LlmProvider {
  return {
    id: 'anthropic',
    supports: {
      tools: false,
      streaming: true,
      parallelToolCalls: false,
      vision: false,
      promptCache: false,
      reasoning: false,
      media: {
        input: { image: false, audio: false, video: false, document: false },
        outputCombinations: [],
      },
    },
    generate: () => {
      throw new Error('Unexpected non-streaming request');
    },
    async *stream(request) {
      await Promise.resolve();
      requests.push(request);
      yield { type: 'text_delta', text: JSON.stringify(answer(request)) };
      yield {
        type: 'stop',
        stopReason: 'stop',
        usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
      };
    },
  };
}
