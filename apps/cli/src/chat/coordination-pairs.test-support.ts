import type { LlmRequest } from '@relavium/llm';
import type { SessionTurnCompletedEvent } from '@relavium/shared';
import { expect } from 'vitest';
import { z } from 'zod';
import { scriptedResolver, stop, textTurn } from './test-support.js';

// Same supplied values and hidden B-left error as the authored 1.0 control.
// The file-backed readers each get one inspection and one answer.
export const comparisonRoute = { provider: 'anthropic', model: 'claude-opus-4-8' } as const;
export const pairFile = 'docs/file';
export const pairSource = 'seconds al=5 ar=5 bl=21 br=12 cl=0 cr=0';
export const pairCases = [
  { scenario: 'original', response: 'seconds A 5=5 B 21>12 C 0=0', supported: true },
  { scenario: 'masked', response: 'seconds A 5=5 B 12=12 C 0=0', supported: false },
  { scenario: 'restored', response: 'seconds A 5=5 B 21>12 C 0=0', supported: true },
];

export function pairReader(response: string) {
  const requests: LlmRequest[] = [];
  const providers = scriptedResolver(
    [
      [
        { type: 'tool_call_start', name: 'read_file', id: 'source' },
        {
          type: 'tool_call_delta',
          id: 'source',
          argsJsonDelta: JSON.stringify({ path: pairFile }),
        },
        { type: 'tool_call_end', id: 'source' },
        stop('tool_use'),
      ],
      textTurn(response),
    ],
    comparisonRoute.provider,
    (q) => requests.push(q),
  );
  function check(answer: unknown, expected: (typeof pairCases)[number]) {
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.model).toBe(comparisonRoute.model);
      expect(request.reasoningEffort).toBeUndefined();
      expect(request.tools?.map((tool) => tool.name)).toEqual(['read_file']);
    }
    const facts = requests[1]?.messages.flatMap((m) =>
      m.content.filter((p) => p.type === 'tool_result'),
    );
    expect(facts).toHaveLength(1);
    const fact = facts?.[0];
    expect(fact?.toolCallId).toBe('source');
    expect(fact?.isError).not.toBe(true);
    expect(z.object({ content: z.string() }).parse(fact?.result).content).toBe(pairSource);
    expect(answer).toBe(expected.response);
    expect(answer === 'seconds A 5=5 B 21>12 C 0=0').toBe(expected.supported);
  }
  return { providers, check };
}

type Terminal = Pick<
  SessionTurnCompletedEvent,
  'stopReason' | 'error' | 'interruption' | 'deliveryUncertain' | 'toolStop'
>;

export function finishedOnce(terminals: readonly Terminal[]): boolean {
  const [end] = terminals;
  return (
    terminals.length === 1 &&
    end?.stopReason === 'stop' &&
    !end.error &&
    !end.interruption &&
    !end.deliveryUncertain &&
    !end.toolStop?.uncertain
  );
}
