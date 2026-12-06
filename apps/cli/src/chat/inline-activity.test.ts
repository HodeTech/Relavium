import { describe, expect, it, vi } from 'vitest';

import { createInlineWorkflowActivity } from './inline-activity.js';

describe('the inline workflow activity store', () => {
  it('registers a started run, records node state, and exposes a bounded snapshot', () => {
    let now = 1_000;
    const store = createInlineWorkflowActivity({ now: () => now });
    const stop = vi.fn();
    store.start({ id: 'run-1', workflowId: 'inline-review', startedAt: 1_000, stop });
    store.node('run-1', 'start', 'completed');
    now = 2_500;
    expect(store.list()).toEqual([
      expect.objectContaining({
        id: 'run-1',
        workflowId: 'inline-review',
        status: 'running',
        elapsedMs: 1_500,
        summary: [{ nodeId: 'start', status: 'completed' }],
      }),
    ]);
    expect(store.stop('run-1')).toBe(true);
    expect(stop).toHaveBeenCalledOnce();
    store.finish('run-1', {
      status: 'completed',
      workflowId: 'inline-review',
      outputs: { result: 'done' },
      summary: [
        { nodeId: 'start', status: 'completed' },
        { nodeId: 'review', status: 'completed' },
      ],
      costMicrocents: 42,
      tokens: { input: 10, output: 5 },
      durationMs: 1_500,
      note: 'done',
    });
    const detail = store.detail('run-1');
    expect(detail).toMatchObject({
      status: 'completed',
      costMicrocents: 42,
      tokens: { input: 10, output: 5 },
      outputs: { result: 'done' },
    });
    expect(store.stop('run-1')).toBe(false);
  });

  it('marks a stopped or failed run and keeps only the newest eight', () => {
    const store = createInlineWorkflowActivity({ now: () => 1 });
    for (let index = 0; index < 9; index += 1)
      store.start({
        id: `run-${String(index)}`,
        workflowId: 'w',
        startedAt: 1,
        stop: () => undefined,
      });
    expect(store.list()).toHaveLength(8);
    expect(store.list()[0]?.id).toBe('run-1');
    // The explicit marker is what makes a cancellation; a failure whose untrusted message merely contains a
    // word like "stop" stays a failure.
    store.finish('run-8', { status: 'failed', reason: 'The provider stopped responding.' });
    expect(store.detail('run-8')?.status).toBe('failed');
    store.start({ id: 'run-9', workflowId: 'w', startedAt: 1, stop: () => undefined });
    store.finish('run-9', {
      status: 'failed',
      reason: 'The turn was stopped; the inline workflow was cancelled.',
      cancelled: true,
    });
    expect(store.detail('run-9')?.status).toBe('cancelled');
  });
});
