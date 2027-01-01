import { describe, expect, it, vi } from 'vitest';

import { createInlineWorkflowActivity, InlineWorkflowSnapshotSchema } from './inline-activity.js';

describe('the inline workflow activity store', () => {
  it('restores aggregate usage beyond a single call limit', () => {
    const store = createInlineWorkflowActivity({ now: () => 42 });
    store.start({ id: 'run-1', workflowId: 'inline-review', startedAt: 42, stop: vi.fn() });
    const snapshot = {
      ...store.list()[0],
      costMicrocents: 2 ** 53,
      tokens: { input: 2 ** 53, output: 0 },
    };
    expect(InlineWorkflowSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(
      InlineWorkflowSnapshotSchema.safeParse({ ...snapshot, tokens: { input: -1, output: 0 } })
        .success,
    ).toBe(false);
  });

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
        { nodeId: 'review', status: 'completed', attemptNumber: 2 },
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
    expect(detail?.summary.at(-1)?.attemptNumber).toBe(2);
    expect(store.stop('run-1')).toBe(false);
  });

  it('keeps display changes separate from one durable settlement and detaches both readers', () => {
    const store = createInlineWorkflowActivity({ now: () => 2 });
    const recorded = vi.fn();
    const display = vi.fn();
    const detach = store.observe(recorded);
    const unsubscribe = store.subscribe?.(display);
    store.subscribe?.(() => {
      throw new Error('display stopped');
    });
    const start = { id: 'a', workflowId: 'w', startedAt: 1, stop: vi.fn() };
    store.start(start);
    store.node('a', 'one', 'completed');
    store.node('a', 'one', 'completed');
    expect(display).toHaveBeenCalledTimes(2);
    expect(recorded).not.toHaveBeenCalled();
    store.finish('a', { status: 'failed', reason: 'expected' });
    store.finish('a', { status: 'failed', reason: 'stale' });
    store.node('a', 'two', 'failed');
    expect(display).toHaveBeenCalledTimes(3);
    expect(recorded).toHaveBeenCalledOnce();
    expect(store.detail('a')).toMatchObject({ reason: 'expected', summary: [{ nodeId: 'one' }] });
    detach();
    unsubscribe?.();
    store.start({ ...start, id: 'b' });
    store.finish('b', { status: 'failed', reason: 'second' });
    expect(display).toHaveBeenCalledTimes(3);
    expect(recorded).toHaveBeenCalledOnce();
  });

  it('marks a stopped or failed run and keeps only the newest eight', () => {
    const store = createInlineWorkflowActivity({ now: () => 1 });
    for (let index = 0; index < 9; index += 1) {
      store.start({
        id: `run-${String(index)}`,
        workflowId: 'w',
        startedAt: 1,
        stop: () => undefined,
      });
      if (index === 0) store.finish('run-0', { status: 'failed', reason: 'Done' });
    }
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

  it('keeps every active stop handle and trims excess records only on settlement', () => {
    const store = createInlineWorkflowActivity({ now: () => 10 });
    const observed = vi.fn();
    store.observe(observed);
    const stops = Array.from({ length: 10 }, () => vi.fn());
    for (const [index, stop] of stops.entries())
      store.start({ id: String(index), workflowId: 'w', startedAt: index, stop });
    expect(store.list()).toHaveLength(10);
    expect(store.omitted?.()).toBe(0);
    for (const [index, stop] of stops.entries()) {
      expect(store.stop(String(index))).toBe(true);
      expect(stop).toHaveBeenCalledOnce();
    }
    for (const id of ['8', '5']) store.finish(id, { status: 'failed', reason: 'Closed' });
    expect(store.list().map((run) => run.id)).toEqual(['0', '1', '2', '3', '4', '6', '7', '9']);
    expect(store.omitted?.()).toBe(2);
    expect(observed).toHaveBeenCalledTimes(2);
    for (const run of store.list()) store.finish(run.id, { status: 'failed', reason: 'Closed' });
    expect(store.list()).toHaveLength(8);
    expect(observed).toHaveBeenCalledTimes(10);
  });
});

it('replaces live progress with ordered attempt receipts on settlement', () => {
  const store = createInlineWorkflowActivity({ now: () => 10 });
  const recorded = vi.fn();
  store.observe(recorded);
  store.start({ id: 'r', workflowId: 'review', startedAt: 1, stop: vi.fn() });
  store.node('r', 'join', 'skipped');
  const summary = [
    { nodeId: 'review', status: 'failed', failure: 'initiating', attemptNumber: 2 },
    { nodeId: 'join', status: 'not-started', waitingFor: ['review'] },
  ] as const;
  store.finish('r', {
    status: 'failed',
    reason: 'Review failed.',
    summary,
    partialOutputs: { scout: 'done' },
  });
  expect(store.detail('r')).toMatchObject({ summary, outputs: { scout: 'done' } });
  expect(recorded).toHaveBeenCalledWith(expect.objectContaining({ summary }));
});
