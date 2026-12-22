import type { DelegationSnapshot } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';
import type { RestoredSessionActivity } from '../chat/session-activity.js';
import { activityWithHistory } from './activity-history.js';

const worker = (id: string, status: DelegationSnapshot['status']): DelegationSnapshot => ({
  id,
  name: id,
  agentId: 'reviewer',
  source: 'catalog',
  status,
  task: 'inspect',
  startedAt: 1,
  elapsedMs: 1,
  costMicrocents: 0,
  tokens: { input: 0, output: 0 },
  pendingMessages: 0,
  resultAvailable: status === 'completed',
});

const run = (id: string): InlineWorkflowSnapshot => ({
  id,
  workflowId: id,
  status: 'completed',
  startedAt: 1,
  endedAt: 2,
  elapsedMs: 1,
  costMicrocents: 0,
  tokens: { input: 0, output: 0 },
  summary: [],
});

function restored(over: Partial<RestoredSessionActivity> = {}): RestoredSessionActivity {
  return {
    workers: [],
    workerResults: new Map(),
    inline: [],
    workerIds: new Set(),
    inlineIds: new Set(),
    damaged: 0,
    ...over,
  };
}

describe('merging the activity journal into a chat’s live views', () => {
  it('keeps live work first and marks only restored rows as earlier', () => {
    const live = worker('live', 'running');
    const old = worker('old', 'completed');
    const merged = activityWithHistory(
      {
        list: () => [live],
        result: (id) =>
          id === 'live' ? { status: 'ok', worker: live } : { status: 'refused', reason: 'unknown' },
        transcript: () => [],
        stop: () => true,
      },
      { list: () => [], detail: () => undefined, stop: () => false },
      restored({
        workers: [old],
        workerResults: new Map([['old', 'recorded result']]),
        workerIds: new Set(['old']),
        inline: [run('run-old')],
        inlineIds: new Set(['run-old']),
      }),
    );
    expect(merged).toBeDefined();
    if (merged === undefined) return;
    expect(merged.delegations.list().map((entry) => entry.id)).toEqual(['live', 'old']);
    expect(merged.history.workers.has('old')).toBe(true);
    expect(merged.history.workers.has('live')).toBe(false);
    expect(merged.delegations.result('old')).toMatchObject({
      status: 'ok',
      result: 'recorded result',
    });
    expect(merged.delegations.transcript?.('old')).toBeUndefined();
    expect(merged.delegations.stop('old')).toBe(false);
    expect(merged.inline?.list().map((entry) => entry.id)).toEqual(['run-old']);
    expect(merged.history.inline.has('run-old')).toBe(true);
  });

  it('repaints a worker-only history once when the last earlier worker is pruned', () => {
    const merged = activityWithHistory(
      undefined,
      undefined,
      restored({ workers: [worker('old', 'completed')] }),
    );
    let calls = 0;
    const detach = merged?.inline?.subscribe?.(() => {
      calls++;
    });
    merged?.retain([]);
    merged?.retain([]);
    expect(calls).toBe(1);
    expect(merged?.history.earlier).toEqual([]);
    detach?.();
  });

  it('returns nothing when the chat has neither live nor restored activity', () => {
    expect(activityWithHistory(undefined, undefined, restored())).toBeUndefined();
  });
});

it('does not fall back to a prior result when the same live id refuses a read', () => {
  const active = worker('same', 'running');
  const old = worker('same', 'completed');
  const merged = activityWithHistory(
    {
      list: () => [active],
      result: () => ({ status: 'refused', reason: 'busy' }),
      stop: () => false,
    },
    undefined,
    restored({
      workers: [old],
      workerResults: new Map([['same', 'old answer']]),
      workerEvidence: new Map([['same', { delivery: 'earlier' }]]),
    }),
  );
  expect(merged?.delegations.result('same')).toEqual({ status: 'refused', reason: 'busy' });
  expect(merged?.history.workerEvidence?.has('same')).toBe(false);
});
