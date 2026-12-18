import { withoutStyles } from './harness-util.js';
import { createElement } from 'react';
import { Box } from 'ink';
import { cleanup, render } from 'ink-testing-library';
import type { DelegationSnapshot } from '@relavium/shared';
import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENTS_PANEL_RECENT_MS,
  AgentsPanel,
  agentsPanelHeight,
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

  it('keeps live workers and only the most recent settled ones', () => {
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
    expect(visible.map((entry) => entry.id)).toEqual(['live', 'recent']);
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
    expect(withoutStyles(collapsed.lastFrame() ?? '')).toContain('Agents | 1 working | 1 settled');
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
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('Agents | 1 working | 1 waiting');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('asker | waiting');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('Esc stops the turn');
    expect(withoutStyles(open.lastFrame() ?? '')).toContain('> ~');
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
    expect(withoutStyles(onlyWorkflows.lastFrame() ?? '')).toContain('Workflows | 2 workflows');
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
