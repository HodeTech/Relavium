import { activityReference } from '../chat/session-title.js';
import { describe, expect, it, vi } from 'vitest';
import { createInlineWorkflowActivity } from '../chat/inline-activity.js';
import { activityWithHistory } from '../home/activity-history.js';
import { createDelegationsActivityPort, type HostedActivityPort } from '../home/hosted-activity.js';
import type { RunHostSnapshot } from '../home/run-host.js';
import { workflowCount } from '../render/tui/agents-panel.js';
import { reportRig, settleWork } from './report.test-support.js';

function fixture(truncated = false) {
  const store = createInlineWorkflowActivity({ now: () => 99 });
  const merged = activityWithHistory(undefined, store, {
    workers: [],
    workerResults: new Map(),
    workerIds: new Set(),
    damaged: 0,
    inlineIds: new Set(['old']),
    inline: [
      {
        id: 'old',
        workflowId: 'older-run',
        status: truncated ? 'failed' : 'completed',
        startedAt: 1,
        endedAt: 2,
        elapsedMs: 1,
        summary: truncated ? [{ nodeId: 'init', status: 'failed' }] : [],
        costMicrocents: 0,
        tokens: { input: 0, output: 0 },
        historyNote: truncated
          ? 'History limit reached. Details omitted. Showing 1 of 2 nodes.'
          : 'Output omitted.',
      },
    ],
  });
  if (!merged) throw new Error('Missing workflow history');
  const port = createDelegationsActivityPort(merged.delegations, merged.inline, merged.history);
  const rig = reportRig({ turn: true });
  const paint = async () => {
    rig.show();
    await settleWork();
    rig.clock.advance(600);
  };
  const stop = vi.fn();
  const start = (i: number) =>
    store.start({ id: String(i), workflowId: 'current-' + String(i), startedAt: i, stop });
  return { rig, port, paint, store, stop, start, merged };
}

describe('workflow Activity', () => {
  it('keeps package and private job evidence in a separate tab with a stable detail', async () => {
    const { rig, paint } = fixture();
    const offline = () => [
      {
        id: 7,
        title: 'pnpm test - exit 7',
        details: ['Private Linux job removed.', 'Network limited to private loopback.'],
      },
    ];
    rig.open(
      { activity: createDelegationsActivityPort(undefined, undefined, undefined, offline) },
      { kind: 'activity' },
    );
    expect(rig.content()).toMatchObject({
      tabs: { selected: 2, labels: ['Agents 0', 'Workflows 0', 'Offline 1'] },
    });
    expect(rig.words()).toContain('pnpm test');
    await paint();
    rig.press('', { return: true });
    await paint();
    expect(rig.words()).toContain('Private Linux job removed');
    rig.press('', { escape: true });
    expect(rig.words()).toContain('pnpm test');
    rig.press('', { leftArrow: true });
    expect(rig.content()).toMatchObject({ tabs: { selected: 1 } });
  });
  it('qualifies retained workflow evidence in the list, preview and detail', async () => {
    const { rig, port, paint } = fixture(true);
    rig.open({ activity: port }, { kind: 'activity' });
    await paint();
    const list = rig.content();
    if (list.kind !== 'list') throw new Error('Missing Activity');
    const row = list.rows.find((item) => item.id === 'inline:old');
    expect(row?.detail).toBe('1 node retained');
    expect(row?.effectDetails?.join(' ')).toContain('Showing 1 of 2 nodes');
    expect(row?.effectDetails?.join(' ')).not.toContain('0 completed');
    rig.press('', { return: true });
    await paint();
    expect(rig.words()).toContain('1 node retained');
    expect(rig.words()).not.toContain('0/1 nodes');
    rig.press('', { escape: true });
    await paint();
    const menu = rig.content();
    if (menu.kind !== 'list') throw new Error('Missing workflow controls');
    expect(menu.lead).toContain('1 node retained');
    expect(menu.lead).not.toContain('0/1 nodes');
  });

  it('keeps earlier runs separate and follows starts, node changes and settlement with a paged reader', async () => {
    const { rig, port, store, start, paint, stop } = fixture();
    rig.open({ activity: port }, { kind: 'activity' });
    expect(workflowCount(port)).toBe(0);
    expect(rig.content()).toMatchObject({
      tabs: { selected: 1, labels: ['Agents 0', 'Workflows 0'] },
    });
    expect(rig.words()).toContain('Earlier in this session');
    expect(JSON.stringify(rig.content())).toContain(
      'History #' + activityReference('inline_workflow', 'old') + ' · 1970-01-01 00:00 UTC',
    );
    start(2);
    expect(rig.words()).toContain('current-2');
    expect(workflowCount(port)).toBe(1);
    await paint();
    rig.press('', { home: true });
    rig.press('', { return: true });
    await paint();
    for (let i = 0; i < 40; i++) store.node('2', 'node-' + String(i), 'completed');
    expect(rig.words()).toContain('completed node-39');
    rig.press('', { pageDown: true });
    const offset = rig.host.getSnapshot().frame?.steps[1]?.offset;
    expect(offset).toBeGreaterThan(0);
    store.finish('2', { status: 'failed', reason: 'Could not finish' });
    expect(rig.words()).toContain('Could not finish');
    expect(rig.host.getSnapshot().frame?.steps[1]?.offset).toBe(offset);
    rig.press('', { escape: true });
    expect(rig.words()).not.toContain('Stop inline workflow');
    rig.host.sheetArrived();
    store.node('2', 'late', 'completed');
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(stop).not.toHaveBeenCalled();
  });
  it('retires an open earlier detail on pruning without turning it into a live stop', async () => {
    const { rig, port, paint, merged, stop } = fixture();
    rig.open({ activity: port }, { kind: 'activity' });
    await paint();
    rig.press('', { return: true });
    expect(rig.words()).toContain('Output omitted');
    merged.retain([]);
    expect(rig.words()).not.toContain('Output omitted');
    expect(rig.words()).toContain('No workflows');
    expect(stop).not.toHaveBeenCalled();
  });
  it('discloses the inline history limit, preserves selection and detaches both popup subscriptions on a question', async () => {
    const { rig, port, store, start, paint, stop } = fixture();
    const detach = vi.fn();
    const inline = port.inline;
    const subscribe = inline?.subscribe;
    if (!inline || !subscribe) throw new Error('missing workflow view');
    const activity: HostedActivityPort = {
      ...port,
      inline: {
        ...inline,
        subscribe: (listener) => {
          const end = subscribe(listener);
          return () => {
            detach();
            end();
          };
        },
      },
    };
    for (let i = 1; i < 9; i++) {
      start(i);
      store.finish(String(i), { status: 'failed', reason: 'Failed' });
    }
    rig.open({ activity }, { kind: 'activity' });
    await paint();
    start(9);
    expect(rig.words()).toContain('8 recent');
    expect(rig.words()).not.toContain('current-1');
    rig.press('', { return: true });
    expect(rig.words()).toContain('current-8');
    rig.host.sheetArrived();
    start(10);
    rig.press('s');
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(detach).toHaveBeenCalledTimes(2);
  });
  it('prefers the tab with a verified decision, keeps tie preference, and never answers or steals selection on updates', async () => {
    const { rig, port, paint } = fixture();
    let waiting = false;
    let decision: 'pending' | 'none' | 'unavailable' = 'pending';
    let changed = () => {};
    const detached = vi.fn();
    const snapshot: RunHostSnapshot = {
      launching: false,
      active: undefined,
      last: {
        leg: 'start',
        runId: 'saved',
        terminal: {
          disposition: 'paused',
          headline: 'Paused',
          safety: undefined,
          remedy: undefined,
        },
        handedOff: true,
        retirement: 'retired',
        fault: undefined,
      },
    };
    const activity: HostedActivityPort = {
      ...port,
      snapshot: () => snapshot,
      subscribe: (notify) => {
        changed = notify;
        return detached;
      },
      decision: () => decision,
      watch: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      delegations: {
        list: () => [
          {
            id: 'worker',
            name: 'Worker',
            source: 'catalog',
            agentId: 'a',
            task: 'look',
            status: 'running',
            startedAt: 1,
            elapsedMs: 1,
            costMicrocents: 0,
            tokens: { input: 0, output: 0 },
            pendingMessages: 0,
            resultAvailable: false,
            ...(waiting ? { question: 'Who?' } : {}),
          },
        ],
        result: () => ({ status: 'refused', reason: 'Unavailable' }),
        stop: vi.fn(() => false),
      },
    };
    const open = () => rig.open({ activity }, { kind: 'activity' });
    open();
    expect(rig.content()).toMatchObject({ tabs: { selected: 1 } });
    expect(rig.words()).toContain('decision pending');
    await paint();
    rig.press('', { leftArrow: true });
    decision = 'unavailable';
    changed();
    expect(rig.content()).toMatchObject({ tabs: { selected: 0 } });
    rig.press('', { rightArrow: true });
    expect(rig.words()).toContain('unavailable');
    rig.host.closeAll('escape');
    expect(detached).toHaveBeenCalledOnce();
    waiting = true;
    decision = 'pending';
    open();
    expect(rig.content()).toMatchObject({ tabs: { selected: 1 } });
    rig.host.closeAll('escape');
    decision = 'none';
    open();
    expect(rig.content()).toMatchObject({ tabs: { selected: 0 } });
    rig.host.sheetArrived();
    changed();
    expect(rig.host.getSnapshot().open).toBe(false);
    expect(activity.stop).not.toHaveBeenCalled();
    expect(activity.watch).not.toHaveBeenCalled();
  });
});
