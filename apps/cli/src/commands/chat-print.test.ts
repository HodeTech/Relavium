import { expect, it } from 'vitest';
import { printFailure } from './chat-print.js';

it('offers human route-limit advice only for the exact local validation message', () => {
  const local = 'The request exceeds the approved route limit.';
  const summary = 'turn failed: validation\n';
  for (const verbosity of ['normal', 'verbose'] as const) {
    const text = printFailure('validation', local, verbosity);
    expect(text.startsWith(summary)).toBe(true);
    expect(text).toContain('Shorten the input');
    expect(text).toContain('/models');
    expect(printFailure('validation', local + ' private detail', verbosity)).toBe(summary);
    expect(printFailure('tool_failed', local, verbosity)).toBe('turn failed: tool_failed\n');
  }
  expect(printFailure('validation', local, 'quiet')).toBe(summary);
});
