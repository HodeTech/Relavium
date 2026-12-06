import { describe, expect, it, vi } from 'vitest';
import { buildDefaultChatAgent } from './default-agent.js';
import { createProviderResolver } from '../engine/providers.js';
import { textPerspectiveTurnOptions } from './text-perspective-turn.js';

const input = 'Review this garden plan. Volunteers work on Saturdays.';
const agent = buildDefaultChatAgent('claude-haiku-5-5', undefined, 'anthropic');
function fixture(): Parameters<typeof textPerspectiveTurnOptions>[0] {
  return {
    interactive: true,
    mode: 'auto',
    agent,
    line: input,
    display: input,
    source: { text: input },
    queued: false,
    skill: false,
    providers: createProviderResolver({}),
    notice: vi.fn(),
  };
}
describe('text perspective turn admission', () => {
  it('admits the verified built-in literal Auto turn and displays only fixed progress', () => {
    const f = fixture();
    const result = textPerspectiveTurnOptions(f);
    expect(result).toBeDefined();
    result?.onProgress({ kind: 'started', count: 2 });
    result?.onProgress({ kind: 'running', index: 1, count: 2, perspective: 'summary' });
    result?.onProgress({
      kind: 'settled',
      index: 1,
      count: 2,
      perspective: 'summary',
      status: 'completed',
    });
    expect(f.notice).toHaveBeenCalledWith(
      'Independent text perspectives · 2 additional same-model requests · current text only · Esc stop',
    );
    expect(f.notice).toHaveBeenCalledWith('Perspective 1/2 · summary · completed');
  });
  it('does not construct a delegate for unowned sources, other surfaces, or unsupported routes', () => {
    const f = fixture();
    const variants: Partial<typeof f>[] = [
      { interactive: false },
      { mode: 'plan' },
      { mode: 'ask' },
      { mode: 'accept-edits' },
      { queued: true },
      { skill: true },
      { source: undefined },
      { source: { text: input, reviewerEligible: false } },
      { source: { text: 'different' } },
      { source: { text: input, fileMarkers: ['@file'] } },
      { source: { text: input, fileTouches: ['file'] } },
      { display: 'different' },
      { agent: { ...agent, id: 'authored' } },
      { agent: buildDefaultChatAgent('unknown-model', undefined, 'anthropic') },
      { providers: undefined },
    ];
    for (const variant of variants)
      expect(textPerspectiveTurnOptions({ ...f, ...variant })).toBeUndefined();
    const large = 'a'.repeat(16_001);
    expect(
      textPerspectiveTurnOptions({ ...f, line: large, display: large, source: { text: large } }),
    ).toBeUndefined();
  });
});
