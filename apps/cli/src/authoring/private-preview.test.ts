import { expect, it, vi } from 'vitest';
import { inspectPages } from './private-preview.js';

function review(mandatory: boolean, actions: string[], target = '5') {
  const controller = new AbortController();
  const text = vi.fn(() => Promise.resolve(target));
  const pages: string[] = [];
  const flow: Parameters<typeof inspectPages>[0] = {
    at: () => ({
      text,
      select: ({ message, options, details }) => {
        pages.push(message);
        expect(details?.length).toBeLessThanOrEqual(4);
        expect(options.some((o) => o.value === 'jump')).toBe(!mandatory);
        if (mandatory)
          expect(options.some((o) => o.value === 'finish')).toBe(message.includes('5/5'));
        const action = actions.shift();
        if (!action) throw Error('Unexpected review');
        if (action === 'abort') controller.abort();
        return Promise.resolve(action === 'abort' ? 'finish' : action);
      },
    }),
  };
  const source = Array.from({ length: 19 }, (_, i) => String(i)).join('\n');
  const done = inspectPages(flow, controller.signal, 'Workflow', source, mandatory);
  return { pages, text, done };
}
it('counts remaining pages, permits previous and requires the final reading decision', async () => {
  const result = review(true, ['next', 'previous', 'next', 'next', 'next', 'next', 'finish']);
  expect(await result.done).toBe(true);
  expect(result.pages[0]).toBe('Workflow · 1/5 · 4 left');
  expect(result.pages[2]).toBe(result.pages[0]);
  expect(result.pages.at(-1)).toBe('Workflow · 5/5 · 0 left');
});
it('cannot skip required pages, finish early or complete a cancelled read', async () => {
  for (const actions of [
    ['jump', 'finish'],
    ['finish'],
    ['next', 'back'],
    ['next', 'next', 'next', 'next', 'abort'],
  ]) {
    const result = review(true, actions);
    expect(await result.done).toBe(false);
    expect(result.text).not.toHaveBeenCalled();
  }
});
it('only jumps to a valid page in optional inspection and never approves', async () => {
  for (const page of ['5', '6', '0', '4.5']) {
    const result = review(false, ['jump', 'back'], page);
    expect(await result.done).toBe(false);
    expect(result.pages.at(-1)).toContain(page === '5' ? '5/5' : '1/5');
  }
});
