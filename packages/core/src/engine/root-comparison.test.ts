import { it, expect } from 'vitest';
import type { LlmRequest } from '@relavium/llm';
import { comparisonInstruction, exactRootInput } from './root-comparison.js';

const check = {
  user: 'one complete packet',
  model: 'bound',
  maxOutputTokens: 512,
  signal: new AbortController().signal,
  reservation: {},
  ceiling: 1000,
  inputBound: 2000,
  current: () => true,
  pressure: () => {},
};
const request: LlmRequest = {
  model: check.model,
  system: comparisonInstruction(),
  messages: [{ role: 'user', content: [{ type: 'text', text: check.user }] }],
  maxTokens: check.maxOutputTokens,
  exactOneShot: true,
};
it('requires the sole complete reviewed message on the original controls', () => {
  expect(request.system).toContain('compare observation with expected');
  expect(request.system).toContain('If they conflict report disputed');
  expect(exactRootInput(check, request)).toBe(true);
  const changed: Partial<LlmRequest>[] = [
    { system: 'other' },
    { model: 'other' },
    { maxTokens: 513 },
    { reasoningEffort: 'high' },
    { tools: [] },
    { temperature: 0 },
    { providerOptions: {} },
    { stopSequences: ['x'] },
    { messages: [] },
    { messages: [...request.messages, ...request.messages] },
    { messages: [{ role: 'user', content: [{ type: 'text', text: check.user + 'x' }] }] },
    { messages: [{ role: 'assistant', content: [{ type: 'text', text: check.user }] }] },
    {
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: check.user },
            { type: 'text', text: 'other' },
          ],
        },
      ],
    },
  ];
  for (const change of changed)
    expect(exactRootInput(check, { ...request, ...change })).toBe(false);
});
