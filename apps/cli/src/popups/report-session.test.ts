/**
 * The four report popups' opener ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1,
 * §6, §10): a report opens only where the port holds its own member, each line opens its own popup, a refused open is the host's answer
 * passed on whole (and starts no work), a view that cannot be made opens as a state and not as a throw, and the work waits for the event loop
 * unless a test says otherwise.
 */
import { describe, expect, it, vi } from 'vitest';

import type { DelegationSnapshot } from '@relavium/shared';

import type { InlineWorkflowSnapshot } from '../chat/inline-activity.js';

import { boundAgentView } from '../chat/bound-agent-view.js';
import { withGlyphForm } from '../render/tui/glyphs.js';
import { popupBody } from './frame-model.js';
import { openReportPopup } from './report-session.js';
import type { ReportKind, ReportsPort } from './report-port.js';
import {
  catalogEntry,
  fakeCost,
  fakeWorkflows,
  reportRig,
  settleWork,
} from './report.test-support.js';

const KINDS = ['agent', 'cost', 'workflows', 'help'] as const satisfies readonly ReportKind[];

describe('delegated work in the Home /activity popup (2.6.N)', () => {
  it.each(['worker', 'inline'] as const)(
    'keeps the full %s estimate or omits it at a frame boundary',
    async (kind) => {
      for (const costComplete of [false, true]) {
        const shared = {
          id: 'work-1',
          status: 'completed' as const,
          startedAt: 1,
          endedAt: 1001,
          elapsedMs: 1000,
          costMicrocents: 1,
          costComplete,
          usageComplete: true,
          tokens: { input: 1000, output: 1000 },
        };
        const worker: DelegationSnapshot = {
          ...shared,
          name: 'reviewer',
          task: 'Compare documents.',
          source: 'catalog',
          agentId: 'reviewer',
          resultAvailable: true,
          pendingMessages: 0,
        };
        const run: InlineWorkflowSnapshot = {
          ...shared,
          workflowId: 'compare-releases',
          summary: [{ nodeId: 'start', status: 'completed' }],
        };
        const r = reportRig();
        r.open(
          {
            activity: {
              snapshot: () => ({ launching: false, active: undefined, last: undefined }),
              watch: () => Promise.resolve(),
              stop: () => Promise.resolve(),
              ...(kind === 'worker'
                ? {
                    delegations: {
                      list: () => [worker],
                      result: () => ({ status: 'ok' as const, worker, result: 'done' }),
                      stop: () => false,
                    },
                  }
                : { inline: { list: () => [run], detail: () => run, stop: () => false } }),
            },
          },
          { kind: 'activity' },
        );
        const check = (step: number, root: boolean) => {
          const page = r.content(step);
          if (page.kind !== 'list' && page.kind !== 'report')
            throw new Error('missing activity view');
          for (const plain of [true, false]) {
            for (const innerWidth of [66, 67, 68, 69, 70, 71, 72, 73, 74, 82, 108]) {
              const body = withGlyphForm(plain, () =>
                popupBody(
                  page,
                  { selected: 1, offset: 0 },
                  { bodyRows: 12, listRows: 12, innerWidth },
                ),
              );
              const words = body.lines.map((line) => line.text);
              for (const line of words) {
                if (line.includes('Est.') || line.includes('$'))
                  expect(line).toContain('Est. $0.00000001');
              }
              if (!root || innerWidth === 108)
                expect(words.join(' ')).toContain('Est. $0.00000001');
              if (root && costComplete && innerWidth === 108)
                expect(words.join(' ')).toContain(
                  plain ? ' | Est. $0.00000001' : ' · Est. $0.00000001',
                );
              if (!costComplete) expect(words.join(' ')).toContain('total unverified');
            }
          }
        };
        check(0, true);
        r.show();
        await settleWork();
        r.clock.advance(600);
        r.press('', { return: true });
        r.show();
        await settleWork();
        r.clock.advance(600);
        if (r.step() !== 0) r.press('', { escape: true });
        if (kind === 'worker') {
          // The worker summary leads with the task. Its Result report carries the full estimate.
          r.press('', { return: true });
          expect(r.step()).toBe(1);
          check(1, false);
        } else check(0, false);
      }
    },
  );

  it('lists a delegated worker beside the hosted workflow state', () => {
    const r = reportRig();
    const worker = {
      id: 'work-1',
      name: 'PR reviewer',
      agentId: 'reviewer',
      source: 'catalog' as const,
      status: 'completed' as const,
      task: 'Review the diff '.repeat(30),
      startedAt: 1,
      elapsedMs: 4_000,
      costMicrocents: 12_000_000,
      tokens: { input: 10, output: 4 },
      pendingMessages: 0,
      resultAvailable: true,
    };
    const opened = r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          delegations: {
            list: () => [worker],
            result: () => ({ status: 'ok', worker, result: 'found three issues' }),
            stop: () => true,
          },
        },
      },
      { kind: 'activity' },
    );
    expect(opened.opened).toBe(true);
    expect(r.words()).toContain('PR reviewer');
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.rows.map((row) => row.id)).toContain('delegate:work-1');
    expect(content.rows.map((row) => row.id)).toContain('close');
    for (const innerWidth of [66, 74]) {
      const body = popupBody(
        content,
        { selected: 1, offset: 0 },
        { bodyRows: 8, listRows: 8, innerWidth },
      );
      const row = body.lines.find(({ text }) => text.includes('PR reviewer'));
      expect(row?.text).toContain('$0.1200 known');
      expect(row?.text).toContain('total unverified');
    }
  });

  it('labels a restored worker as earlier work and keeps its result read-only', async () => {
    const r = reportRig();
    const worker = {
      id: 'work-old',
      name: 'Earlier reviewer',
      agentId: 'reviewer',
      source: 'catalog' as const,
      status: 'completed' as const,
      task: 'Review the diff',
      startedAt: 1,
      endedAt: 2,
      elapsedMs: 1_000,
      costMicrocents: 12,
      tokens: { input: 10, output: 4 },
      pendingMessages: 0,
      resultAvailable: true,
    };
    r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          delegations: {
            list: () => [worker],
            result: () => ({ status: 'ok', worker, result: 'the recorded result' }),
            stop: () => false,
          },
          history: { workers: new Set([worker.id]), inline: new Set() },
        },
      },
      { kind: 'activity' },
    );
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.rows.map((row) => row.id)).toContain('agents-history');
    expect(content.rows.map((row) => row.id)).toContain('delegate:work-old');
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    r.show();
    await settleWork();
    expect(r.words()).toContain('Recorded earlier in this session');
    expect(r.words()).toContain('the recorded result');
    expect(r.words()).not.toContain('Stop worker');
  });

  it('lists an inline workflow and opens its node detail', async () => {
    const r = reportRig();
    const stop = vi.fn(() => true);
    const run = {
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'running' as const,
      startedAt: 1,
      elapsedMs: 1_000,
      costMicrocents: 12,
      tokens: { input: 10, output: 4 },
      summary: [{ nodeId: 'start', status: 'completed' as const }],
      definition: {
        agents: [
          {
            id: 'reviewer',
            provider: 'anthropic',
            model: 'claude-sonnet-4-6',
            tools: [] as const,
          },
        ],
        nodes: [
          { id: 'start', type: 'input' },
          { id: 'review', type: 'agent', agentRef: 'reviewer' },
          { id: 'result', type: 'output' },
        ],
        edgeCount: 2,
      },
    };
    const opened = r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          inline: {
            list: () => [run],
            detail: () => run,
            stop,
          },
        },
      },
      { kind: 'activity' },
    );
    expect(opened.opened).toBe(true);
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.lead).toContain('1 inline workflow');
    expect(content.lead).toContain('1 running');
    expect(content.lead).not.toContain('No background work');
    expect(content.rows.map((row) => row.id)).toContain('inline:run-1');
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    r.show();
    await settleWork();
    r.clock.advance(600);
    expect(r.host.getSnapshot().frame?.spec.id).toBe('activity-inline-run-1');
    expect(r.words()).toContain('inline-review');
    expect(r.words()).toContain('reviewer · anthropic/claude-sonnet-4-6 · no tools');
    expect(r.words()).toContain('Edges  2');
    expect(r.words()).toContain('completed start');
    // Esc goes to the inline menu, where the stop action is offered.
    r.press('', { escape: true });
    r.press('', { downArrow: true });
    r.press('', { return: true });
    expect(stop).toHaveBeenCalledExactlyOnceWith('run-1');
  });

  it('opens the inline detail from the live record, not the list snapshot', async () => {
    const r = reportRig();
    const listed = {
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'running' as const,
      startedAt: 1,
      elapsedMs: 1_000,
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
      summary: [{ nodeId: 'start', status: 'completed' as const }],
    };
    const live = {
      ...listed,
      status: 'completed' as const,
      endedAt: 2,
      elapsedMs: 2_000,
      costMicrocents: 42,
      tokens: { input: 10, output: 4 },
      summary: [
        { nodeId: 'start', status: 'completed' as const },
        { nodeId: 'review', status: 'completed' as const },
      ],
    };
    r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          inline: { list: () => [listed], detail: () => live, stop: () => true },
        },
      },
      { kind: 'activity' },
    );
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    r.show();
    await settleWork();
    expect(r.host.getSnapshot().frame?.spec.id).toBe('activity-inline-run-1');
    expect(r.words()).toContain('completed · 2/2 nodes');
    expect(r.words()).toContain('completed review');
  });

  it('labels a restored inline run as earlier work and keeps its summary read-only', async () => {
    const r = reportRig();
    const run: InlineWorkflowSnapshot = {
      id: 'run-old',
      workflowId: 'inline-review',
      status: 'completed',
      startedAt: 1,
      endedAt: 2,
      elapsedMs: 2_000,
      costMicrocents: 42,
      tokens: { input: 10, output: 4 },
      summary: [{ nodeId: 'review', status: 'completed' }],
    };
    r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          inline: { list: () => [run], detail: () => run, stop: () => false },
          history: { workers: new Set(), inline: new Set([run.id]) },
        },
      },
      { kind: 'activity' },
    );
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.rows.map((row) => row.id)).toContain('workflows-history');
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    r.show();
    await settleWork();
    expect(r.words()).toContain('Recorded earlier in this session');
    expect(r.words()).not.toContain('Stop inline workflow');
  });

  it('reads the worker detail from the live read rather than the list snapshot', async () => {
    const r = reportRig();
    const listed = {
      id: 'work-1',
      name: 'PR reviewer',
      agentId: 'reviewer',
      source: 'catalog' as const,
      status: 'running' as const,
      task: 'Review the diff',
      startedAt: 1,
      elapsedMs: 1_000,
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
      pendingMessages: 0,
      resultAvailable: false,
    };
    const live = {
      ...listed,
      status: 'completed' as const,
      endedAt: 2,
      elapsedMs: 5_000,
      costMicrocents: 34,
      tokens: { input: 12, output: 5 },
      resultAvailable: true,
    };
    r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          delegations: {
            list: () => [listed],
            result: () => ({ status: 'ok', worker: live, result: 'found three issues' }),
            stop: () => true,
          },
        },
      },
      { kind: 'activity' },
    );
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    r.show();
    await settleWork();
    expect(r.host.getSnapshot().frame?.spec.id).toBe('activity-worker-work-1');
    // No transcript → the popup opens on the worker step itself, whose heading must describe the live read.
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.heading?.statusWord).toBe('completed');
    expect(content.heading?.text).not.toContain('running');
    // The live read has settled, so the offered actions come from it, not from the running list row.
    expect(content.rows.map((row) => row.id)).not.toContain('stop');
    expect(content.rows.map((row) => row.id)).toContain('read');
  });

  it('puts agents and workflows in tabs, switches them and refreshes the live lists', async () => {
    const r = reportRig();
    const worker = {
      id: 'work-1',
      name: 'PR reviewer',
      agentId: 'reviewer',
      source: 'catalog' as const,
      status: 'running' as const,
      task: 'Review the diff',
      startedAt: 1,
      elapsedMs: 1_000,
      costMicrocents: 12,
      tokens: { input: 10, output: 4 },
      pendingMessages: 0,
      resultAvailable: false,
    };
    let workers: DelegationSnapshot[] = [
      { ...worker, question: 'Which branch?' },
      { ...worker, id: 'older', status: 'completed' },
    ];
    let inlineRuns = [
      {
        id: 'run-1',
        workflowId: 'inline-review',
        status: 'completed' as const,
        startedAt: 1,
        endedAt: 2,
        elapsedMs: 1_000,
        costMicrocents: 12,
        tokens: { input: 10, output: 4 },
        summary: [{ nodeId: 'start', status: 'completed' as const }],
      },
    ];
    r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          history: { workers: new Set(['older']), inline: new Set() },
          delegations: {
            list: () => workers,
            result: () => ({ status: 'ok', worker }),
            stop: () => true,
          },
          inline: { list: () => inlineRuns, detail: () => inlineRuns[0], stop: () => true },
        },
      },
      { kind: 'activity' },
    );
    const first = r.content(0);
    expect(first.kind).toBe('list');
    if (first.kind !== 'list') return;
    expect(first.tabs?.labels).toEqual(['Agents 1', 'Workflows 1']);
    expect(first.lead).toBe('1 waiting · 1 earlier');
    expect(first.tabs?.selected).toBe(0);
    expect(first.rows.map((row) => row.id)).toContain('delegate:work-1');
    expect(first.rows.map((row) => row.id)).not.toContain('inline:run-1');

    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { rightArrow: true });
    const second = r.content(0);
    expect(second.kind).toBe('list');
    if (second.kind !== 'list') return;
    expect(second.tabs?.selected).toBe(1);
    expect(second.tabs?.labels).toEqual(['Agents 1', 'Workflows 1']);
    expect(second.rows.map((row) => row.id)).toContain('inline:run-1');
    expect(second.rows.map((row) => row.id)).not.toContain('delegate:work-1');

    workers = [{ ...worker, status: 'completed' as const, resultAvailable: true }];
    inlineRuns = [];
    r.press('r');
    const refreshed = r.content(0);
    expect(refreshed.kind).toBe('list');
    if (refreshed.kind !== 'list') return;
    expect(refreshed.tabs?.labels).toEqual(['Agents 1', 'Workflows 0']);
    expect(refreshed.rows.map((row) => row.id)).toContain('empty-workflows');
  });

  it('copies the refreshed inline report, not the opening snapshot', async () => {
    const r = reportRig();
    let copied = '';
    let live: InlineWorkflowSnapshot = {
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'running' as const,
      startedAt: 1,
      elapsedMs: 1_000,
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
      summary: [{ nodeId: 'start', status: 'completed' as const }],
    };
    r.open(
      {
        clipboard: (text) => {
          copied = text;
          return { kind: 'written', characters: text.length };
        },
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          inline: { list: () => [live], detail: () => live, stop: () => true },
        },
      },
      { kind: 'activity' },
    );
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true }); // the inline row opens on its detail
    expect(r.words()).toContain('Cost pending');
    expect(r.words()).not.toContain('$0.0000');
    r.press('', { escape: true }); // back to its menu
    live = {
      ...live,
      status: 'completed',
      endedAt: 2,
      costMicrocents: 42,
      tokens: { input: 10, output: 4 },
      outputs: { result: 'fresh output' },
      summary: [
        { nodeId: 'start', status: 'completed' },
        { nodeId: 'review', status: 'completed' },
      ],
    };
    r.show();
    r.clock.advance(600);
    r.press('', { return: true }); // the detail reads the live record now
    r.press('c');
    await settleWork();
    expect(copied).toContain('completed · 2/2 nodes');
    expect(copied).toContain('fresh output');
  });

  it('refreshes the live lists while a running row is highlighted', async () => {
    const r = reportRig();
    let run: InlineWorkflowSnapshot = {
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'running' as const,
      startedAt: 1,
      elapsedMs: 1_000,
      costMicrocents: 0,
      tokens: { input: 0, output: 0 },
      summary: [{ nodeId: 'start', status: 'completed' as const }],
    };
    r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          inline: { list: () => [run], detail: () => run, stop: () => true },
        },
      },
      { kind: 'activity' },
    );
    r.show();
    await settleWork();
    r.clock.advance(600);
    const first = r.content(0);
    if (first.kind !== 'list') throw new Error('Expected inline activity list');
    const running = first.rows.find((row) => row.id === 'inline:run-1');
    expect(running?.tag).toBeUndefined();
    expect(running?.detail).toBe('1/1 nodes');
    expect(running?.effect).toContain('Cost pending');
    run = { ...run, costMicrocents: 30_000_000, costComplete: true };
    r.press('r');
    const progress = r.content(0);
    if (progress.kind !== 'list') throw new Error('Missing progress');
    const partial = progress.rows.find((row) => row.id === 'inline:run-1');
    expect(partial?.effect).toContain('Cost pending');
    expect(partial?.effect).not.toContain('$');
    expect(partial?.estimate).toBeUndefined();
    run = {
      ...run,
      status: 'completed',
      endedAt: 2,
      costMicrocents: 10_000_000,
      costComplete: false,
      tokens: { input: 10, output: 4 },
      summary: [
        { nodeId: 'start', status: 'completed' },
        { nodeId: 'review', status: 'completed' },
      ],
    };
    r.press('r');
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    const row = content.rows.find((candidate) => candidate.id === 'inline:run-1');
    expect(row?.label).toBe('inline-review');
    expect(row?.detail).toBe('2/2 nodes');
    expect(row?.estimate).toBe('Est. $0.1000 known');
    expect(row?.tag).toBe('total unverified');
    expect(row?.previewTitle).toBe('Workflow · inline-review');
    expect(row?.effect).toContain('total unverified');
    expect(row?.effectDetails).toContain('2 completed · 0 failed');
    expect(row?.tail?.words).toBe('completed');
  });

  it('says a foreground turn is running when no background work exists', () => {
    const r = reportRig({ turn: true });
    const opened = r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
        },
      },
      { kind: 'activity' },
    );
    expect(opened.opened).toBe(true);
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.lead).toContain('foreground');
    expect(content.lead).not.toContain('No background work');
  });

  it('opens a worker and shows its bounded chat flow before its result', async () => {
    const r = reportRig();
    const worker = {
      id: 'work-1',
      name: 'PR reviewer',
      agentId: 'reviewer',
      source: 'catalog' as const,
      status: 'completed' as const,
      task: 'Review the diff',
      startedAt: 1,
      endedAt: 2,
      elapsedMs: 1_000,
      costMicrocents: 12,
      tokens: { input: 10, output: 4 },
      pendingMessages: 0,
      resultAvailable: true,
    };
    const opened = r.open(
      {
        activity: {
          snapshot: () => ({ launching: false, active: undefined, last: undefined }),
          watch: () => Promise.resolve(),
          stop: () => Promise.resolve(),
          delegations: {
            list: () => [worker],
            result: () => ({ status: 'ok', worker, result: 'found three issues' }),
            transcript: () => [
              { role: 'assistant' as const, text: 'I will read the diff.' },
              { role: 'tool' as const, toolId: 'read_file', text: '{"path":"a.ts"}' },
              { role: 'tool_result' as const, toolId: 'read_file', ok: true, text: 'ok' },
            ],
            stop: () => true,
          },
        },
      },
      { kind: 'activity' },
    );
    expect(opened.opened).toBe(true);
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true }); // the first row is the worker
    r.show();
    await settleWork();
    r.clock.advance(600);
    expect(r.host.getSnapshot().frame?.spec.id).toBe('activity-worker-work-1');
    // Inspection stays a sheet over the conversation, like the Activity view that opened it.
    expect(r.host.getSnapshot().frame?.spec.presentation).toBe('bottom');
    // The worker opens on its chat flow directly.
    expect(r.words()).toContain('Assistant');
    expect(r.words()).toContain('I will read the diff.');
    expect(r.words()).toContain('→ read_file');
    expect(r.words()).toContain('  path: a.ts');
    expect(r.words()).toContain('← read_file ok');
    // The result is the next step, not lost to the chat flow.
    r.press('', { escape: true });
    r.press('', { downArrow: true });
    r.press('', { return: true });
    expect(r.words()).toContain('found three issues');
  });

  it('lists the hosted workflow and refuses its actions while a turn runs', async () => {
    const r = reportRig({ turn: true });
    const watch = vi.fn(() => Promise.resolve());
    const stop = vi.fn(() => Promise.resolve());
    const port = {
      activity: {
        snapshot: () => ({
          launching: false,
          active: { leg: 'start' as const, runId: 'run-1', cancelling: false },
          last: undefined,
        }),
        watch,
        stop,
      },
    };
    const opened = r.open(port, { kind: 'activity' });
    expect(opened.opened).toBe(true);
    expect(r.host.getSnapshot().frame?.spec.presentation).toBe('bottom');
    const content = r.content(0);
    expect(content.kind).toBe('list');
    if (content.kind !== 'list') return;
    expect(content.rows.map((row) => row.id)).toEqual([
      'workflows-saved',
      'workflow-watch',
      'close',
    ]);
    expect(content.rows[1]?.enterVerb).toBe('refresh');
    expect(content.rows[1]?.detail).toContain('Wait for the current turn');
    expect(content.lead).toContain('Running');
    // A workflow action is never started from a view opened in a running turn: the activity view may open
    // (an inspection), its work may not.
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    await settleWork();
    expect(watch).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(r.host.getSnapshot().open).toBe(true);

    r.host.closeAll('escape');
    r.setTurn(false);
    expect(r.open(port, { kind: 'activity' }).opened).toBe(true);
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { return: true });
    await settleWork();
    expect(watch).toHaveBeenCalledWith({ runId: 'run-1', leg: 'start' });

    expect(r.open(port, { kind: 'activity' }).opened).toBe(true);
    r.show();
    await settleWork();
    r.clock.advance(600);
    r.press('', { downArrow: true });
    r.press('', { return: true });
    await settleWork();
    expect(stop).toHaveBeenCalledWith({ runId: 'run-1', leg: 'start' });
  });
});

/** Every member a chat host can wire, each one its own and counted where it reads. */
function members() {
  const cost = fakeCost({ held: 450 });
  const workflows = fakeWorkflows(() => ({
    kind: 'catalog',
    workflows: [catalogEntry('deploy')],
    agents: [],
  }));
  const agent = vi.fn(() =>
    boundAgentView(
      {
        id: 'reviewer',
        name: 'Code reviewer',
        model: 'claude-sonnet-4-6',
        provider: 'anthropic',
        system_prompt: 'You review code.',
        tools: ['read_file'],
      },
      'high',
    ),
  );
  const all: Pick<ReportsPort, ReportKind> = {
    agent,
    cost: cost.port,
    workflows: workflows.port,
    help: { keys: [] },
  };
  return { all, cost, workflows, agent };
}

const lineOf = (kind: ReportKind) => (kind === 'cost' ? { kind, release: false } : { kind });

describe('a report opens only where the port holds its own member', () => {
  it.each(KINDS)(
    '%s: a port that holds every other member opens nothing, and the open says closed',
    (kind) => {
      const r = reportRig();
      const { all } = members();
      // Every member but this report's own.
      const others = Object.fromEntries(Object.entries(all).filter(([name]) => name !== kind));
      const result = r.open(others, lineOf(kind));
      expect(result).toEqual({ opened: false, reason: 'closed' });
      expect(r.host.getSnapshot().open).toBe(false);
      // A wiring mistake, never reachable from a typed line: the host says nothing about it either.
      expect(r.notifications.getSnapshot().current).toBeUndefined();
    },
  );

  it.each(KINDS)(
    '%s: a port that holds only its own member opens the popup of that name',
    (kind) => {
      const r = reportRig();
      const { all } = members();
      const result = r.open({ [kind]: all[kind] }, lineOf(kind));
      expect(result.opened).toBe(true);
      expect(r.host.getSnapshot().frame?.spec.id).toBe(kind);
    },
  );
});

describe('a refused open is the host’s answer, passed on as it is, and starts nothing', () => {
  it.each(KINDS)('%s: a gate that says a turn is running', async (kind) => {
    const r = reportRig();
    r.host.bindOpenGate(() => 'turn-running');
    const { all, cost, workflows } = members();
    const entered = vi.fn();
    const failure = vi.fn();
    const result = r.open(
      {
        ...all,
        workOwner: {
          enter: <T>(operation: () => Promise<T>): Promise<T> => {
            entered();
            return operation();
          },
          failure,
        },
      },
      lineOf(kind),
    );
    expect(result).toEqual({ opened: false, reason: 'turn-running' });
    expect(r.host.getSnapshot().open).toBe(false);
    // The host said so, once.
    expect(r.notifications.getSnapshot().current?.text).toContain(
      kind === 'cost' ? 'Usage & cost' : '/' + kind,
    );
    expect(r.notifications.getSnapshot().queued).toBe(0);
    // No work was entered or read for a popup that did not open, and nothing failed for it.
    await settleWork();
    expect(entered).not.toHaveBeenCalled();
    expect(failure).not.toHaveBeenCalled();
    expect(cost.read).not.toHaveBeenCalled();
    expect(workflows.read).not.toHaveBeenCalled();
  });

  it.each(KINDS)('%s: another popup that is already open', (kind) => {
    const r = reportRig();
    const { all } = members();
    expect(r.open(all, lineOf('help')).opened).toBe(true);
    expect(r.open(all, lineOf(kind))).toEqual({ opened: false, reason: 'popup-open' });
    expect(r.host.getSnapshot().frame?.spec.id).toBe('help');
  });
});

describe('/agent: a view that cannot be made', () => {
  it('opens the popup saying so, tells the owner, and does not throw', () => {
    const r = reportRig();
    const cause = new TypeError('the view cannot be made');
    const failure = vi.fn();
    const result = r.open(
      {
        agent: () => {
          throw cause;
        },
        workOwner: { enter: <T>(operation: () => Promise<T>) => operation(), failure },
      },
      { kind: 'agent' },
    );
    expect(result.opened).toBe(true);
    expect(r.content().kind).toBe('error');
    expect(r.words()).toContain('The agent could not be shown.');
    expect(failure).toHaveBeenCalledExactlyOnceWith(cause);
  });
});

describe('the work waits for the event loop unless it is told how', () => {
  /** One turn of the event loop: what a `setImmediate` started earlier has run by the time this resolves. */
  const turnOfTheLoop = (): Promise<void> =>
    new Promise<void>((resolve) => {
      setImmediate(resolve);
    });

  it('/workflows and /cost read after a macrotask by default, never in the same turn that opened them', async () => {
    const r = reportRig();
    const { all, cost, workflows } = members();
    for (const kind of ['workflows', 'cost'] as const) {
      const result = openReportPopup({
        host: r.host,
        port: { surface: 'standalone-chat', ...all },
        line: lineOf(kind),
        origin: 'chat',
        turnInFlight: () => false,
      });
      expect(result.opened).toBe(true);
      // Microtasks alone do not reach the read: it waits for the loop to give the frame back.
      for (let hop = 0; hop < 50; hop += 1) await Promise.resolve();
      const read = kind === 'cost' ? cost.read : workflows.read;
      expect(read, kind).not.toHaveBeenCalled();
      await turnOfTheLoop();
      await settleWork();
      expect(read, kind).toHaveBeenCalledOnce();
      r.host.closeAll('command');
    }
  });
});
