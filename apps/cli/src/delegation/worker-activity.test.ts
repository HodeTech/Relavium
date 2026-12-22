import { expect, it } from 'vitest';
import { ACTIVITY_PAGE_SIZE, WorkerProjection } from './worker-activity.js';

function worker(id: string, depth = 1) {
  return {
    id,
    depth,
    name: 'Review',
    source: 'ephemeral' as const,
    agentId: 'review',
    status: 'running' as const,
    task: 'Check wording',
    startedAt: 1,
    elapsedMs: 0,
    costMicrocents: 0,
    tokens: { input: 0, output: 0 },
    pendingMessages: 0,
    resultAvailable: false,
    revision: 1,
    provider: 'Provider',
    model: 'Selected model',
    turns: 0,
    turnModels: [],
    calls: 0,
    successes: 0,
    errors: 0,
    usageComplete: false,
  };
}
const owner = {
  stop: () => true,
  canStop: () => true,
  result: () => ({ status: 'refused' as const, reason: 'Not ready' }),
  transcript: () => [],
};

it('bounds released history and updates nested counts, priority, alerts and stop witnesses', () => {
  const projection = new WorkerProjection();
  const view = projection.operator;
  projection.register(worker('lead'), undefined, owner);
  projection.register(worker('later'), undefined, owner);
  projection.register(worker('first', 2), 'lead', owner);
  const preview = view.previewStop('first');
  if (!preview) throw new Error('No stop review');
  projection.update({ ...worker('first', 2), status: 'failed', endedAt: 999 });
  projection.detach('first');
  expect(view.worker('lead')?.descendantAlerts).toBe(1);
  expect(view.snapshot().unresolved).toBe(1);
  const read = view.openRoots?.();
  expect(read?.(0).workers[0]?.id).toBe('lead');
  projection.register({ ...worker('stale'), status: 'failed', endedAt: 3 }, undefined, owner);
  projection.detach('stale');
  const ranked = view.openRoots?.();
  expect(ranked?.(0).workers.map((row) => row.id)).toContain('stale');
  for (let n = 0; n <= ACTIVITY_PAGE_SIZE * 2; n++) {
    const id = 'history-' + String(n);
    projection.register({ ...worker(id), status: 'completed', endedAt: 2 }, undefined, owner);
    projection.detach(id);
  }
  expect(view.worker('first')).toBeUndefined();
  expect(view.worker('history-0')).toBeUndefined();
  expect(ranked?.(0).workers.map((row) => row.id)).not.toContain('stale');
  expect(view.worker('lead')).toMatchObject({ descendants: { current: 0 }, descendantAlerts: 0 });
  expect(view.snapshot()).toMatchObject({
    attention: 0,
    unresolved: 0,
    latestEndedAt: 2,
    counts: { running: 2, finished: 200, failed: 0 },
  });
  expect(read?.(0).workers.map((row) => row.id)).not.toContain('history-0');
  expect(view.branch?.('lead').workers).toEqual([]);
  expect(projection.register(worker('first', 2), 'lead', owner)).toBe(true);
  expect(view.confirmStop(preview)).toBe('changed');
  projection.update({ ...worker('lead'), status: 'completed', endedAt: 3 });
  projection.detach('lead');
  expect(view.branch?.('lead').workers[0]?.id).toBe('first');
  expect(view.previewStop('first')).toBeDefined();
});
