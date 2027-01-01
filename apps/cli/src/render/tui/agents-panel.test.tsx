import { WorkerProjection } from '../../delegation/worker-activity.js';
import { withoutStyles } from './harness-util.js';
import { createElement } from 'react';
import { Box, useApp } from 'ink';
import { cleanup, render } from 'ink-testing-library';
import type { DelegationSnapshot } from '@relavium/shared';
import { createInlineWorkflowActivity } from '../../chat/inline-activity.js';
import type { HostedActivityPort } from '../../home/hosted-activity.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENTS_PANEL_RECENT_MS,
  AgentsPanel,
  agentsPanelHeight,
  useWorkerDock,
  workflowCount,
  visibleAgents,
} from './agents-panel.js';

afterEach(cleanup);

const worker = (overrides: Partial<DelegationSnapshot> = {}): DelegationSnapshot => ({
  id: 'work-1',
  name: 'reviewer',
  agentId: 'reviewer',
  source: 'ephemeral',
  status: 'running',
  task: 'review the diff',
  startedAt: 0,
  elapsedMs: 12_000,
  costMicrocents: 12_000_000,
  tokens: { input: 10, output: 5 },
  pendingMessages: 0,
  resultAvailable: false,
  ...overrides,
});

describe('the delegated-agents dock', () => {
  it('flushes a new review label once and leaves progress on the normal frame clock', async () => {
    let app: ReturnType<typeof useApp> | undefined;
    function Dock({ review, workflows }: { review?: string; workflows: number }) {
      app = useApp();
      return (
        <AgentsPanel
          workers={[]}
          review={review}
          workflows={workflows}
          state={{ open: false, selected: 0 }}
          nowMs={0}
          color={false}
        />
      );
    }
    const view = render(<Dock workflows={1} />);
    await new Promise((resolve) => setImmediate(resolve));
    if (!app) throw Error('No renderer');
    const flush = vi.spyOn(app, 'waitUntilRenderFlush').mockRejectedValueOnce(new Error('Closed'));
    try {
      view.rerender(<Dock workflows={1} review="Release review" />);
      await new Promise((resolve) => setImmediate(resolve));
      expect(flush).toHaveBeenCalledOnce();
      expect(view.lastFrame()).toContain('Release review');
      view.rerender(<Dock workflows={2} review="Release review" />);
      await new Promise((resolve) => setImmediate(resolve));
      expect(view.lastFrame()).toContain('2 workflows');
      expect(flush).toHaveBeenCalledOnce();
      view.rerender(<Dock workflows={2} review="2 reviews" />);
      await new Promise((resolve) => setImmediate(resolve));
      expect(view.lastFrame()).toContain('2 reviews');
      expect(flush).toHaveBeenCalledTimes(2);
      view.rerender(<Dock workflows={2} />);
      await new Promise((resolve) => setImmediate(resolve));
      expect(flush).toHaveBeenCalledTimes(2);
      view.rerender(<Dock workflows={2} review="Independent readings" />);
      await new Promise((resolve) => setImmediate(resolve));
      expect(flush).toHaveBeenCalledTimes(3);
    } finally {
      flush.mockRestore();
    }
  });

  it('updates a still dock on a workflow start, ignores node churn and detaches on unmount', async () => {
    const inline = createInlineWorkflowActivity({ now: () => 3 });
    let launching = false;
    let notify = () => {};
    const detach = vi.fn();
    const activity: HostedActivityPort = {
      inline,
      snapshot: () => ({ launching, last: undefined, active: undefined }),
      subscribe: (listener) => {
        notify = listener;
        return detach;
      },
      watch: vi.fn(),
      stop: vi.fn(),
    };
    const rendered = vi.fn();
    function Dock() {
      useWorkerDock(activity);
      rendered();
      return createElement(AgentsPanel, {
        workers: [],
        state: { open: false, selected: 0 },
        nowMs: 3,
        color: false,
        workflows: workflowCount(activity),
      });
    }
    const view = render(createElement(Dock));
    await new Promise((resolve) => setImmediate(resolve));
    inline.start({ id: 'run', workflowId: 'inline', startedAt: 1, stop: vi.fn() });
    await vi.waitFor(() => expect(withoutStyles(view.lastFrame() ?? '')).toContain('1 workflow'));
    const count = rendered.mock.calls.length;
    inline.node('run', 'one', 'completed');
    await new Promise((resolve) => setImmediate(resolve));
    expect(rendered).toHaveBeenCalledTimes(count);
    launching = true;
    notify();
    await vi.waitFor(() => expect(withoutStyles(view.lastFrame() ?? '')).toContain('2 workflows'));
    view.unmount();
    await vi.waitFor(() => expect(detach).toHaveBeenCalledOnce());
  });

  it('keeps the cost qualification on the worker row at 80 columns', () => {
    const task = 'Review a long task '.repeat(30);
    const workers = [
      worker({ id: 'partial', costComplete: false, task }),
      worker({ id: 'legacy', costMicrocents: 0, task }),
      worker({ id: 'complete', costComplete: true, task }),
    ];
    const view = render(
      createElement(
        Box,
        { width: 80 },
        createElement(AgentsPanel, {
          workers,
          state: { open: true, selected: 0 },
          nowMs: 1,
          color: false,
        }),
      ),
    );
    const lines = withoutStyles(view.lastFrame() ?? '')?.split('\n');
    expect(lines).toHaveLength(agentsPanelHeight({ open: true, selected: 0 }, workers.length));
    expect(lines?.[1]).toContain('$0.1200 known | total unverified');
    expect(lines?.[2]).toContain('Cost unverified');
    expect(lines?.[2]).not.toContain('$0.0000');
    expect(lines?.[3]).toContain('$0.1200');
    expect(lines?.[3]).not.toContain('unverified');
  });

  it('counts all current workers while any one keeps the dock visible', () => {
    const now = 100_000;
    const visible = visibleAgents(
      [
        worker({ id: 'live', status: 'running', endedAt: undefined }),
        worker({
          id: 'old',
          status: 'completed',
          endedAt: now - AGENTS_PANEL_RECENT_MS - 1,
        }),
        worker({ id: 'recent', status: 'completed', endedAt: now - 1_000 }),
      ],
      now,
    );
    expect(visible.map((entry) => entry.id)).toEqual(['live', 'old', 'recent']);
  });

  it('draws one header row when collapsed and a bounded list when open', async () => {
    const now = 1_000;
    const workers = [
      worker({ id: 'one', name: 'reviewer', status: 'running' }),
      worker({ id: 'two', name: 'tester', status: 'completed', endedAt: now }),
    ];
    expect(agentsPanelHeight({ open: false, selected: 0 }, workers.length)).toBe(1);
    expect(agentsPanelHeight({ open: false, selected: 0 }, 0, 2)).toBe(1);
    expect(agentsPanelHeight({ open: true, selected: 0 }, 8)).toBe(8);

    const collapsed = render(
      createElement(AgentsPanel, {
        workers,
        state: { open: false, selected: 0 },
        nowMs: now,
        color: false,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(withoutStyles(collapsed.lastFrame() ?? '')).toContain(
      'Activity | 1 running | 1 finished',
    );
    expect(withoutStyles(collapsed.lastFrame() ?? '')).toContain('Down open');
    expect(withoutStyles(collapsed.lastFrame() ?? '')).not.toContain('tester');

    const open = render(
      createElement(AgentsPanel, {
        workers,
        state: { open: true, selected: 0 },
        nowMs: now,
        color: false,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('reviewer | running');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('tester | completed');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('Up/Down select');
  });

  it('counts a waiting question apart from working, names the mid-turn Esc, and marks the selection', async () => {
    const now = 1_000;
    const workers = [
      worker({ id: 'one', name: 'reviewer', status: 'running' }),
      worker({
        id: 'two',
        name: 'asker',
        status: 'running',
        question: 'Environment: Which environment?',
      }),
    ];
    const open = render(
      createElement(AgentsPanel, {
        workers,
        state: { open: true, selected: 1 },
        nowMs: now,
        color: false,
        running: true,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('Activity | 1 running | 1 waiting');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('asker | waiting');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('Esc stops the turn');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('> ~');
  });

  it('keeps the streaming legend clear of the expanded title at 80 columns', () => {
    const workers = Array.from({ length: 20 }, (_, i) => worker({ id: String(i) }));
    const view = render(
      createElement(
        Box,
        { width: 80, flexDirection: 'column' },
        createElement(AgentsPanel, {
          workers,
          workflows: 2,
          columns: 80,
          running: true,
          state: { open: true, selected: 5 },
          nowMs: 100000,
          color: false,
        }),
      ),
    );
    expect(withoutStyles(view.lastFrame() ?? '')?.split('\n')[0]).toMatch(
      /^ +Activity +Up\/Down select.*Esc stops the turn *$/u,
    );
    view.unmount();
  });

  it('keeps the waiting count and opener on one line when a large mixed tree overflows', () => {
    const workers = [
      worker({ id: 'question', question: 'Which project?' }),
      worker({ id: 'active' }),
      ...Array.from({ length: 29 }, (_, i) =>
        worker({ id: String(i), status: 'completed', endedAt: 1 }),
      ),
    ];
    const view = render(
      createElement(
        Box,
        { width: 64 },
        createElement(AgentsPanel, {
          workers,
          workflows: 2,
          nowMs: 2,
          state: { open: false, selected: 0 },
          columns: 64,
          color: false,
        }),
      ),
    );
    const text = withoutStyles(view.lastFrame() ?? '');
    expect(text).toContain('1 waiting');
    expect(text).toContain('1 running');
    expect(text).toContain('2 workflows');
    expect(text).toContain('Down open');
    expect(text.split('\n')).toHaveLength(1);
    view.unmount();
  });

  it('shows newly active and waiting workers ahead of old settlements on overflow', () => {
    const workers = [
      ...Array.from({ length: 7 }, (_, index) =>
        worker({
          id: 'done-' + String(index),
          name: 'earlier ' + String(index),
          status: 'completed',
          endedAt: 1,
        }),
      ),
      worker({ id: 'live', name: 'new work', status: 'running' }),
      worker({ id: 'ask', name: 'new question', status: 'running', question: 'Which?' }),
    ];
    const view = render(
      createElement(AgentsPanel, {
        workers,
        state: { open: true, selected: 6 },
        nowMs: 2,
        color: false,
      }),
    );
    const lines = withoutStyles(view.lastFrame() ?? '')?.split('\n');
    expect(lines?.[1]).toContain('new question');
    expect(lines?.[2]).toContain('new work');
    expect(lines?.[6]).toContain('earlier 6');
    expect(lines?.at(-1)).toContain('3 more');
    view.unmount();
  });

  it('keeps six rows plus the overflow row when more workers exist', async () => {
    const now = 1_000;
    const workers = Array.from({ length: 9 }, (_, index) =>
      worker({ id: `w${String(index)}`, name: `worker ${String(index)}` }),
    );
    expect(agentsPanelHeight({ open: true, selected: 0 }, workers.length)).toBe(8);
    const open = render(
      createElement(AgentsPanel, {
        workers,
        state: { open: true, selected: 0 },
        nowMs: now,
        color: false,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('3 more | /activity');
    expect(withoutStyles(open.lastFrame() ?? '')).not.toContain('worker 6');
  });

  it('draws a workflow-only work status beside the agents line', async () => {
    const onlyWorkflows = render(
      createElement(AgentsPanel, {
        workers: [],
        workflows: 2,
        state: { open: false, selected: 0 },
        nowMs: 1,
        color: false,
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));
    expect(withoutStyles(onlyWorkflows.lastFrame() ?? '')).toContain('Activity | 2 workflows');
    expect(withoutStyles(onlyWorkflows.lastFrame() ?? '')).toContain('Down open');
  });

  it('draws nothing when no worker is live or recent', () => {
    const view = render(
      createElement(AgentsPanel, {
        workers: [worker({ status: 'completed', endedAt: 0 })],
        state: { open: true, selected: 0 },
        nowMs: AGENTS_PANEL_RECENT_MS + 1,
        color: false,
      }),
    );
    expect(withoutStyles(view.lastFrame() ?? '')).toBe('');
  });
});

it('keeps all five settlements beside nine running workers as the age boundary moves', () => {
  const now = 100_000;
  const workers = [
    ...Array.from({ length: 9 }, (_, i) => worker({ id: 'live-' + String(i) })),
    ...[59999, 60000, 60001, 70000, 80000].map((age) =>
      worker({ id: 'done-' + String(age), status: 'completed', endedAt: now - age }),
    ),
  ];
  for (const nowMs of [now, now + 2]) {
    expect(visibleAgents(workers, nowMs)).toHaveLength(14);
    for (const columns of [80, 40]) {
      const view = render(
        createElement(
          Box,
          { width: columns },
          createElement(AgentsPanel, {
            workers,
            state: { open: false, selected: 0 },
            nowMs,
            color: false,
            columns,
          }),
        ),
      );
      const frame = withoutStyles(view.lastFrame() ?? '');
      expect(frame).toContain(
        columns === 80 ? 'Activity | 9 running | 5 finished' : 'Activity | 14 workers',
      );
      expect(frame).toContain('Down open');
      expect(frame?.split('\n')).toHaveLength(1);
      view.unmount();
    }
  }
  expect(visibleAgents(workers.slice(9), now + 1)).toHaveLength(5);
  expect(visibleAgents(workers.slice(9), now + 2)).toHaveLength(0);
});

it.each([40, 80])(
  'shows a delivery alert past expiry until acknowledged at %i columns',
  (columns) => {
    const p = new WorkerProjection();
    const row = {
      ...worker({ status: 'completed', endedAt: 1 }),
      revision: 1,
      depth: 1,
      provider: 'provider',
      model: 'model',
      usageComplete: true,
      calls: 0,
      successes: 0,
      errors: 0,
      turns: 0,
      turnModels: [],
    };
    p.register(row, undefined, {
      canStop: () => false,
      stop: () => false,
      transcript: () => [],
      result: () => ({ status: 'ok', worker: row }),
    });
    p.recordDelivery(row.id, row.revision, 'Clipped', true);
    const frame = (review?: 'Independent readings' | '2 reviews') => {
      const view = render(
        createElement(
          Box,
          { width: columns },
          createElement(AgentsPanel, {
            workers: [],
            page: p.operator.snapshot(),
            ...(review ? { review } : {}),
            state: { open: false, selected: 0 },
            nowMs: 70_000,
            color: false,
            columns,
          }),
        ),
      );
      const text = withoutStyles(view.lastFrame() ?? '');
      view.unmount();
      return text;
    };
    const text = frame();
    expect(text).toContain('1 alert');
    expect(text).toContain(columns === 80 ? '1 finished' : '1 worker');
    expect(text).toContain('Down open');
    expect(text.split('\n')).toHaveLength(1);
    for (const label of ['Independent readings', '2 reviews'] as const) {
      const combined = frame(label);
      expect(combined).toContain('1 alert');
      expect(combined).toContain('Down open');
      if (columns === 80) {
        expect(combined).toContain(label);
        expect(combined).toContain('with draft');
      }
      expect(combined.split('\n')).toHaveLength(1);
    }
    const alert = p.operator.alert?.(row.id);
    if (!alert) throw new Error('Expected delivery alert');
    expect(p.operator.acknowledge?.(alert)).toBe(true);
    expect(frame()).toBe('');
  },
);
