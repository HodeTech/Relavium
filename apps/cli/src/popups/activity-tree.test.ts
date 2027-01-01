import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import { SiblingWaits } from '../delegation/sibling-wait.js';
import { describe, it, expect, vi } from 'vitest';
import { LiveEvidence } from '../chat/live-evidence.js';
import { createInlineWorkflowActivity } from '../chat/inline-activity.js';
import { activityWithHistory } from '../home/activity-history.js';
import { countWorkers } from '../delegation/worker-counts.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { activityAvailable, visibleWorkerCount } from '../render/tui/agents-panel.js';
import { displayWidth } from '../render/tui/viewport.js';
import { reportLinesFit } from './frame-model.js';
import { POPUP_TEXT_COLUMNS } from './popup-text.js';
import { highlightedRow, popupLegend } from './popup-reducer.js';
import { reportRig, settleWork, type ReportRig } from './report.test-support.js';
import { assignmentLines } from './worker-inspector.js';
import { ActivityTree } from './activity-tree.js';

function worker(id: string, depth = 1, effort: 'off' | null = 'off') {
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
    ...(effort ? { effort } : {}),
    turns: 0,
    turnModels: [],
    calls: 0,
    successes: 0,
    errors: 0,
    usageComplete: false,
  };
}

function select(r: ReportRig) {
  const frame = r.host.getSnapshot().frame;
  if (!frame) throw new Error('Missing popup');
  return highlightedRow(frame)?.id;
}
async function painted(r: ReportRig) {
  r.show();
  await settleWork();
  r.clock.advance(2500);
}

function arrange(
  wait?: SiblingWaits['controls'],
  surface: 'standalone-chat' | 'home-chat' = 'standalone-chat',
) {
  const projection = new WorkerProjection();
  const stop = vi.fn(() => true);
  const transcript = vi.fn(() => [{ role: 'assistant' as const, text: 'Read only' }]);
  const owner = {
    stop,
    canStop: () => true,
    result: () => ({ status: 'refused' as const, reason: 'Not ready' }),
    transcript,
  };
  const fallbackStop = vi.fn(() => true);
  const list = vi.fn(() => []);
  const port = createDelegationsActivityPort({
    operator: wait ? { ...projection.operator, wait } : projection.operator,
    list,
    result: projection.operator.result,
    stop: fallbackStop,
  });
  const rig = reportRig({ turn: true });
  const copy = vi.fn((text: string) => ({ kind: 'written' as const, characters: text.length }));
  function open() {
    rig.open({ surface, activity: port, clipboard: copy }, { kind: 'activity' });
  }
  return { projection, stop, transcript, owner, fallbackStop, list, port, rig, copy, open };
}

describe('Activity worker inspection', () => {
  it.each(['standalone-chat', 'home-chat'] as const)(
    'starts and leaves a wait during a turn without stopping direct workers on %s',
    async (surface) => {
      const seen: string[] = [];
      let question = false;
      const waits = new SiblingWaits(
        () => 0,
        ({ id, revision }) => {
          seen.push(id + '-' + String(revision));
          return () =>
            question ? { id, state: 'question', questionRevision: 1 } : { id, state: 'running' };
        },
        vi.fn(),
      );
      try {
        const { projection, stop, owner, open, rig: r } = arrange(waits.controls, surface);
        projection.register(worker('first'), undefined, owner);
        projection.register(worker('nested', 2), 'first', owner);
        projection.register(worker('second'), undefined, owner);
        open();
        await painted(r);
        expect(r.words()).toContain('Wait for 2 direct workers');
        r.press('', { end: true });
        r.press('', { upArrow: true });
        expect(select(r)).toMatch(/^start-wait-/u);
        await painted(r);
        r.press('', { return: true });
        await painted(r);
        expect(seen.sort()).toEqual(['first-1', 'second-1']);
        expect(r.words()).toContain('Leave wait');
        question = true;
        waits.changed('second');
        await painted(r);
        expect(r.words()).toContain('waiting for an answer');
        r.press('', { home: true });
        expect(select(r)).toMatch(/^leave-wait-/u);
        await painted(r);
        r.press('', { return: true });
        await painted(r);
        expect(waits.controls.current()).toBeUndefined();
        expect(stop).not.toHaveBeenCalled();
        expect(r.words()).toContain('Wait for 2 direct workers');
      } finally {
        waits.close();
      }
    },
  );

  it('separates six live agents from actions and keeps the selected assignment in view', async () => {
    const waits = new SiblingWaits(
      () => 0,
      () => () => ({ id: 'lead', state: 'running' }),
      vi.fn(),
    );
    const { projection, owner, open, rig } = arrange(waits.controls);
    const startedAt = Date.now() - 5000;
    for (const [lead, children] of [
      ['docs-lead', ['readme-glossary', 'root-roadmap']],
      ['standards-lead', ['claude-commit-style', 'standards-index']],
    ] as const) {
      projection.register({ ...worker(lead), name: lead, startedAt, calls: 2 }, undefined, owner);
      for (const name of children) {
        projection.register(
          {
            ...worker(name, 2),
            name,
            startedAt,
            calls: 2,
            task: 'Check ' + name,
            ...(name === 'readme-glossary'
              ? { status: 'completed' as const, elapsedMs: 5000, resultAvailable: true }
              : {}),
          },
          lead,
          owner,
        );
      }
    }
    projection.recordDelivery('readme-glossary', 1, 'Ready for immediate parent', false);
    open();
    await painted(rig);
    rig.press('', { downArrow: true });
    expect(select(rig)).toBe('delegate:readme-glossary');
    const screen = (cols: number, renderer: 'inline' | 'alt', color: boolean) => {
      const frame = rig.host.getSnapshot().frame;
      if (!frame) throw new Error('Missing Activity');
      return popupBoxOf(frame, { renderer, color, size: { cols, rows: 24 } }).rows.join('\n');
    };
    for (const renderer of ['inline', 'alt'] as const) {
      for (const cols of [80, 120]) {
        for (const color of [false, true]) {
          const text = screen(cols, renderer, color);
          expect(text).toContain('5 running · 1 finished · 2 top-level · 4 nested');
          expect(text).toMatch(/docs-lead +1\/2 finished · 2 calls +[^ ]+ running/u);
          expect(text).toContain('L2 claude-commit-style');
          expect(text).toMatch(/Actions[\s\S]+Wait for 2 direct workers/u);
          expect(text).toContain('Agent · readme-glossary');
          expect(text).toContain('Task · Check readme-glossary');
          expect(text).toContain('Parent · docs-lead');
          expect(text).toContain('Ready for immediate parent');
        }
      }
    }
    rig.press('', { return: true });
    await painted(rig);
    rig.press('', { downArrow: true });
    const inspector = screen(80, 'alt', false);
    expect(inspector).toMatch(/readme-glossary · completed/u);
    expect(inspector).toContain('2 calls · 5s');
    expect(inspector).toMatch(/\n +Task · Check readme-glossary/u);
    expect(inspector).toContain('Level 2 · from docs-lead');
    rig.press('', { escape: true });
    expect(select(rig)).toBe('delegate:readme-glossary');
  });

  it('jumps between visible issues without acting on them, including folded branches', async () => {
    const { projection, owner, open, rig, stop } = arrange();
    projection.register({ ...worker('parent'), name: 'Parent' }, undefined, owner);
    projection.register(
      { ...worker('leaf', 2), name: 'Leaf', question: 'Ready?' },
      'parent',
      owner,
    );
    projection.register({ ...worker('ordinary'), name: 'Ordinary' }, undefined, owner);
    projection.register(
      { ...worker('review'), name: 'Review', reducedGrant: true },
      undefined,
      owner,
    );
    open();
    await painted(rig);
    const checkShortcut = (count: number) => {
      const frame = rig.host.getSnapshot().frame;
      if (!frame) throw new Error('Missing Activity');
      for (const color of [false, true]) {
        const text = popupBoxOf(frame, {
          renderer: 'inline',
          color,
          size: { cols: 80, rows: 24 },
        }).rows.join('\n');
        expect(text.split('[n] next issue').length - 1).toBe(count);
      }
    };
    checkShortcut(1);
    rig.press('', { end: true });
    checkShortcut(0);
    rig.press('', { home: true });
    expect(select(rig)).toBe('delegate:parent');
    rig.press('n');
    expect(select(rig)).toBe('delegate:leaf');
    rig.press('n');
    expect(select(rig)).toBe('delegate:review');
    rig.press('n');
    expect(select(rig)).toBe('delegate:leaf');
    rig.press('', { home: true });
    rig.press(' ');
    rig.press('n');
    expect(select(rig)).toBe('delegate:review');
    rig.press('n');
    expect(select(rig)).toBe('delegate:parent');
    expect(rig.words()).toContain('1 hidden · 1 waiting');
    expect(projection.operator.alert?.('review')).toBeDefined();
    expect(projection.operator.worker('leaf')?.question).toBe('Ready?');
    expect(stop).not.toHaveBeenCalled();
  });

  it('keeps the next issue shortcut beside the preview when Offline takes the remaining tab space', async () => {
    const { projection, owner, port, rig } = arrange();
    projection.register(worker('root'), undefined, owner);
    projection.register({ ...worker('leaf', 2), question: 'Review?' }, 'root', owner);
    rig.open(
      { activity: { ...port, offline: () => [{ id: 1, title: 'One', details: [] }] } },
      { kind: 'activity' },
    );
    await painted(rig);
    const frame = rig.host.getSnapshot().frame;
    if (!frame) throw new Error('Missing Activity');
    const text = popupBoxOf(frame, {
      renderer: 'inline',
      color: false,
      size: { cols: 80, rows: 24 },
    }).rows.join('\n');
    expect(text).toMatch(/Offline 1 +Left\/Right tabs/u);
    expect(text).toMatch(/Agent · Review .*\[n\] next issue/u);
    rig.press('n');
    expect(select(rig)).toBe('delegate:leaf');
  });

  it('keeps a seen failure on screen but out of the issue cycle, even in a folded branch', () => {
    const { projection, owner, port } = arrange();
    projection.register(worker('other'), undefined, owner);
    projection.register(worker('root'), undefined, owner);
    projection.register({ ...worker('leaf', 2), status: 'failed' }, 'root', owner);
    const tree = new ActivityTree(port);
    expect(tree.nextIssue('other')).toBe('delegate:leaf');
    tree.toggle('root');
    expect(tree.nextIssue('other')).toBe('delegate:root');
    const alert = projection.operator.alert?.('leaf');
    if (!alert) throw new Error('Missing failure');
    expect(projection.operator.acknowledge?.(alert)).toBe(true);
    tree.refresh();
    expect(tree.nextIssue('other')).toBeUndefined();
    expect(tree.rows().find((row) => row.id === 'delegate:root')?.detail).toContain('1 failed');
    tree.toggle('root');
    expect(tree.nextIssue('other')).toBeUndefined();
  });

  it('keeps the parent reference if only a namesake is on the page', () => {
    const { projection, owner, port } = arrange();
    projection.register(worker('parent'), undefined, owner);
    for (let i = 0; i < 101; i++) {
      const name = i === 0 ? 'Review' : 'Item ' + String(i);
      projection.register({ ...worker(String(i), 2), name }, 'parent', owner);
    }
    const tree = new ActivityTree(port);
    tree.children('parent');
    expect(tree.rows()[0]?.effectDetails?.join(' ')).toMatch(/Parent · Review · #[a-f0-9]{12}/u);
  });

  it('drops whole metrics for a long, folded label and preserves all the child counts in the preview', async () => {
    const { projection, owner, open, rig } = arrange();
    const name = 'long-coordinator-name';
    projection.register({ ...worker('parent'), name }, undefined, owner);
    for (let i = 0; i < 9; i++)
      projection.register(
        { ...worker(String(i), 2), status: i ? 'running' : 'idle' },
        'parent',
        owner,
      );
    open();
    await painted(rig);
    const frame = rig.host.getSnapshot().frame;
    if (!frame) throw new Error('Missing Activity');
    for (const color of [false, true]) {
      const { rows } = popupBoxOf(frame, { renderer: 'alt', color, size: { cols: 80, rows: 24 } });
      const line = rows.find((row) => row.includes('L1 ' + name));
      expect(line).toContain('9 hidden · 8 running');
      expect(line).not.toMatch(/…|\.\.\./u);
      expect(rows.join('\n')).toContain('9 hidden · 8 running · 1 idle');
    }
  });

  it('starts the 29-agent drill at branch level, keeps the focus and exposes progress at 80 columns', async () => {
    const { projection, owner, open, rig } = arrange();
    for (let i = 1; i <= 10; i++) {
      const name = 'branch-' + String(i);
      const settled = {
        ...worker(name),
        name,
        startedAt: i,
        status: 'completed' as const,
        resultAvailable: true,
        effort: 'max' as const,
        calls: 3,
        costMicrocents: 213328,
        costComplete: true,
        task: 'Read-only delegation drill in the Relavium workspace',
      };
      projection.register(settled, undefined, owner);
      projection.recordDelivery(name, 1, 'Ready for main agent', false);
      for (const leaf of i === 9 ? ['a'] : ['a', 'b']) {
        const id = 'b' + String(i) + '-leaf-' + leaf;
        projection.register(
          { ...settled, id, name: id, depth: 2, calls: 2, successes: 2 },
          name,
          owner,
        );
      }
    }
    open();
    await painted(rig);
    const screen = (cols: number, renderer: 'inline' | 'alt', color: boolean) => {
      const frame = rig.host.getSnapshot().frame;
      if (!frame) throw new Error('Missing Activity');
      return popupBoxOf(frame, { renderer, color, size: { cols, rows: 24 } }).rows.join('\n');
    };
    expect(select(rig)).toBe('delegate:branch-1');
    for (const renderer of ['alt', 'inline'] as const) {
      for (const cols of [80, 120]) {
        const text = screen(cols, renderer, false);
        expect(text).toContain('10 top-level');
        expect(text).toContain('19 nested');
        expect(text).toContain('29 finished');
        // The inline list keeps ten slots including the overflow affordance.
        if (renderer === 'alt') expect(text).toContain('branch-10');
        else expect(text).toContain('branch-9');
        expect(text).toContain('2 hidden');
        expect(text).toContain('Space');
        expect(text.match(/Left\/Right tabs/gu)).toHaveLength(1);
        expect(text).toMatch(/Agents 29 .*Left\/Right tabs/u);
        expect(text).toContain('return to chat');
        expect(text).not.toContain('leaf-');
        expect(text).toContain('Host max');
        expect(text).toContain('0.00213328');
        expect(text).toContain('Ready for main agent');
      }
    }
    rig.press(' ');
    expect(select(rig)).toBe('delegate:branch-1');
    const expanded = screen(80, 'alt', true);
    expect(expanded).toContain('L2 b1-leaf-a');
    expect(expanded).toContain('2 calls');
    expect(expanded).toContain('←/→ tabs');
    expect(expanded).not.toContain('b2-leaf');
    rig.press('', { downArrow: true });
    rig.press('r');
    await settleWork();
    expect(select(rig)).toBe('delegate:b1-leaf-a');
    rig.press('', { upArrow: true });
    rig.press(' ');
    expect(screen(80, 'alt', true)).not.toContain('leaf-');
    for (let i = 1; i < 10; i++) rig.press('', { downArrow: true });
    expect(select(rig)).toBe('delegate:branch-10');
    expect(screen(80, 'inline', false)).toContain('branch-10');
  });

  it('shows each host assignment, its own cost and missing reports across a 20-worker page', async () => {
    const { projection, owner, port, open, rig } = arrange();
    for (let i = 0; i < 20; i++)
      projection.register(
        {
          ...worker(String(i)),
          name: 'Shared reviewer label',
          task: i < 2 ? 'stock' : 'part ' + String(i),
          status: 'completed',
          costMicrocents: i + 1,
          costComplete: true,
          resultAvailable: i !== 1,
        },
        undefined,
        owner,
      );
    const page = new ActivityTree(port).rows();
    expect(page).toHaveLength(20);
    expect(page.filter((item) => item.detail?.includes('same task summary'))).toHaveLength(2);
    expect(page.filter((item) => item.detail?.includes('local report'))).toHaveLength(19);
    const missing = page.find((item) => item.id === 'delegate:1');
    expect(missing?.detail).toContain('no report');
    expect(missing?.detail).toContain('host off');
    expect(missing?.effect).toContain('0.00000002');
    open();
    await painted(rig);
    for (let i = 0; i < 20 && select(rig) !== 'delegate:1'; i++) rig.press('', { downArrow: true });
    expect(select(rig)).toBe('delegate:1');
    const frame = rig.host.getSnapshot().frame;
    if (!frame) throw new Error('no Activity frame');
    for (const renderer of ['alt', 'inline'] as const)
      for (const cols of [80, 120]) {
        const text = popupBoxOf(frame, {
          renderer,
          color: false,
          size: { cols, rows: 24 },
        }).rows.join('\n');
        expect(text).toContain('Host off');
        expect(text).toContain('Est.');
        expect(text).toContain('Task (same task summary) · stock');
        expect(text).toContain('no report');
        expect(text).toContain('0.00000002');
      }
  });
  it('distinguishes partial reports from missing failed replies and keeps zero-cost uncertainty', () => {
    const { projection, owner, port } = arrange();
    for (const resultAvailable of [true, false])
      projection.register(
        {
          ...worker(String(resultAvailable)),
          status: 'failed',
          resultAvailable,
          costComplete: false,
        },
        undefined,
        owner,
      );
    const rows = new ActivityTree(port).rows();
    expect(rows.find((r) => r.id === 'delegate:true')?.effect).toContain('partial report');
    expect(rows.find((r) => r.id === 'delegate:false')?.effect).toContain('no report');
    expect(rows.every((r) => r.effect?.includes('Cost unverified'))).toBe(true);
  });
  it('keeps mixed child conditions visible on a compact folded branch', async () => {
    const { projection, owner, rig, open } = arrange();
    for (const name of ['A', 'other-top-worker']) {
      projection.register({ ...worker(name), name }, undefined, owner);
      for (let i = 0; i < 4; i++)
        projection.register(
          {
            ...worker(name + String(i), 2),
            ...(i === 0 ? { question: 'Continue?' } : {}),
            ...(i === 1 ? { status: 'failed' as const } : {}),
          },
          name,
          owner,
        );
    }
    open();
    await painted(rig);
    expect(select(rig)).toBe('delegate:A');
    rig.press(' ');
    const frame = rig.host.getSnapshot().frame;
    if (!frame) throw new Error('Missing Activity');
    for (const renderer of ['alt', 'inline'] as const) {
      const rows = popupBoxOf(frame, { renderer, color: false, size: { cols: 80, rows: 24 } }).rows;
      expect(rows.join('\n')).toMatch(/1 waiting .* 1 alert .* 1 failed/u);
    }
  });

  it('keeps the child alert and selected parent legible with duplicate long names', async () => {
    const { projection, owner, rig, open } = arrange();
    for (const id of ['one', 'two']) {
      projection.register(
        {
          ...worker(id),
          name: 'copywriter-review',
          status: 'completed',
        },
        undefined,
        owner,
      );
      for (let i = 0; i < 16; i++)
        projection.register(
          {
            ...worker(id + String(i), 2),
            startedAt: i + 2,
            ...(id === 'one' && i === 15 ? { reducedGrant: true } : {}),
          },
          id,
          owner,
        );
    }
    open();
    await painted(rig);
    const screen = () => {
      const frame = rig.host.getSnapshot().frame;
      if (!frame) throw new Error('Missing Activity');
      return popupBoxOf(frame, {
        renderer: 'alt',
        color: false,
        size: { cols: 80, rows: 24 },
      }).rows.join('\n');
    };
    expect(select(rig)).toBe('delegate:one');
    rig.press(' ');
    expect(screen()).toMatch(/16 hidden .* 1 alert/u);
    rig.press(' ');
    for (let i = 0; i < 16; i++) rig.press('', { downArrow: true });
    expect(select(rig)).toBe('delegate:one15');
    expect(screen()).toMatch(/Parent .*copywriter-review .*#[a-f0-9]{12}/u);
  });

  it('keeps duplicate-name labels with their worker across order changes and suffix collisions', () => {
    const first = 'alpha-123456';
    const second = 'beta-123456';
    const labels = (ids: string[]) => {
      const { projection, owner, port } = arrange();
      for (const [startedAt, id] of ids.entries())
        projection.register({ ...worker(id), startedAt }, undefined, owner);
      const tree = new ActivityTree(port);
      return new Map(tree.rows().map((row) => [row.id, row.label]));
    };
    const original = labels([first, second]);
    expect(new Set(original.values()).size).toBe(2);
    expect(labels([second, first])).toEqual(original);
    expect(labels(['other', second, first]).get('delegate:' + first)).toBe(
      original.get('delegate:' + first),
    );
  });
  it.each([
    ['gemini-2.5-pro', 'Reasoning required · Minimum 128 tokens'],
    ['unknown-variant', 'Reasoning unknown'],
  ] as const)(
    'distinguishes catalog reasoning on %s from the actual request',
    async (model, expected) => {
      const { projection, owner, rig: r, open } = arrange();
      const row = worker('root', 1, null);
      projection.register({ ...row, provider: 'gemini', model }, undefined, {
        ...owner,
        attempts: () => [{ ordinal: 1, purpose: 'turn', effort: 'default' }],
      });
      open();
      await painted(r);
      r.press('', { return: true });
      await painted(r);
      for (let i = 0; i < 8 && select(r) !== 'read'; i++) r.press('', { downArrow: true });
      r.press('', { return: true });
      await painted(r);
      expect(r.words()).toContain(expected);
      expect(r.words()).toContain('Client effort default');
      expect(r.words()).toContain('Provider setting unverified');
    },
  );
  it.each([64, 65, 66])('discloses the physical request window at %i requests', async (total) => {
    const { projection, owner, rig: r, open } = arrange();
    const evidence = new LiveEvidence(
      { provider: 'openai', model: 'example' },
      () => true,
      () => {},
    );
    for (let i = 0; i < total; i++) evidence.invoked('turn', 'low', 'example', 'openai');
    projection.register(worker('root'), undefined, { ...owner, attempts: () => evidence.attempts });
    open();
    await painted(r);
    r.press('', { return: true });
    await painted(r);
    for (let i = 0; i < 8 && select(r) !== 'read'; i++) r.press('', { downArrow: true });
    expect(select(r)).toBe('read');
    r.press('', { return: true });
    await painted(r);
    const text = r.words();
    expect(text).toContain('Request ' + String(total) + ' · turn');
    expect(reportLinesFit(text.split('\n'), POPUP_TEXT_COLUMNS)).toBe(true);
    expect(
      text.split('\n').filter((line) => line.includes('Provider setting unverified')),
    ).toHaveLength(64);
    if (total === 64) expect(text).not.toContain('earlier request');
    else
      expect(text).toContain(
        total === 65 ? '1 earlier request omitted' : '2 earlier requests omitted',
      );
  });
  it('reviews the affected context and defaults to cancel before local disposal', async () => {
    const { projection, owner, rig: r, open } = arrange();
    const forget = vi.fn();
    projection.register(
      { ...worker('root'), status: 'completed', resultAvailable: true, endedAt: 2 },
      undefined,
      {
        ...owner,
        canStop: () => false,
        contextStatus: () => 'idle',
        forgetScope: () => [
          { id: 'root', revision: 1 },
          { id: 'leaf', revision: 2 },
        ],
        forget,
      },
    );
    open();
    await painted(r);
    r.press('', { return: true });
    await painted(r);
    for (let i = 0; i < 8 && select(r) !== 'forget'; i++) r.press('', { downArrow: true });
    expect(select(r)).toBe('forget');
    r.press('', { return: true });
    await painted(r);
    expect(r.words()).toContain('leaf');
    expect(r.host.getSnapshot().frame?.steps[5]?.selected).toBe(0);
    r.press('', { downArrow: true });
    await painted(r);
    r.press('', { return: true, eventType: 'repeat' });
    expect(forget).not.toHaveBeenCalled();
    await painted(r);
    r.press('', { return: true });
    expect(forget).toHaveBeenCalledOnce();
  });

  it.each(['chat', 'read'] as const)(
    'samples live elapsed time on opening and refreshing %s',
    async (section) => {
      const { projection, owner, rig: r, open } = arrange();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(30001);
      try {
        const row = { ...worker('root'), question: 'Ready?' };
        projection.register(row, undefined, owner);
        open();
        await painted(r);
        r.press('', { return: true });
        await painted(r);
        r.press('', { downArrow: true });
        if (section === 'read') r.press('', { downArrow: true });
        expect(select(r)).toBe(section);
        r.press('', { return: true });
        await painted(r);
        expect(r.words()).toContain('waiting · 30s');
        clock.mockReturnValue(45001);
        r.press('r');
        await painted(r);
        expect(r.words()).toContain('waiting · 45s');
        projection.update({
          ...worker('root'),
          status: 'completed',
          endedAt: 47001,
          elapsedMs: 47000,
        });
        clock.mockReturnValue(58001);
        r.press('r');
        await painted(r);
        expect(r.words()).toContain('completed · 47s');
        expect(projection.operator.worker('root')?.elapsedMs).toBe(47000);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('keeps a folded tree, earlier counts, attention order and the selected id across refresh', async () => {
    const { projection: p, rig: r, owner, open, list } = arrange();
    p.register(worker('solo'), undefined, owner);
    p.register(worker('root'), undefined, owner);
    p.register(worker('child', 2), 'root', owner);
    p.register({ ...worker('leaf', 3), question: 'Ready?' }, 'child', owner);
    open();
    await painted(r);
    expect(select(r)).toBe('delegate:root');
    expect(r.content()).toMatchObject({ lead: '3 running · 1 waiting · 2 top-level · 2 nested' });
    expect(list).not.toHaveBeenCalled();
    r.press(' ');
    expect(r.words()).toContain('2 hidden · 1 waiting');
    r.press('', { downArrow: true });
    expect(select(r)).toBe('delegate:solo');
    p.register({ ...worker('new'), question: 'Another?' }, undefined, owner);
    await settleWork();
    expect(select(r)).toBe('delegate:solo');
    r.press('', { rightArrow: true });
    r.press('', { leftArrow: true });
    expect(select(r)).toBe('delegate:solo');
    r.press('', { upArrow: true });
    expect(select(r)).toBe('delegate:root');
    r.press(' ');
    r.press('', { downArrow: true });
    r.press('', { downArrow: true });
    expect(select(r)).toBe('delegate:leaf');
  });

  it('renders an inert assignment, copies only the selected view and returns to the same leaf', async () => {
    const { projection: p, owner, rig: r, open, copy, stop, fallbackStop } = arrange();
    p.register(worker('root'), undefined, owner);
    p.register(worker('child', 2), 'root', owner);
    p.register(worker('leaf', 3), 'child', owner);
    p.assignments.add(
      'leaf',
      {
        task: 'First\n\n' + '界'.repeat(90) + '\nCtrl+Y\n\x1b[32mRead\x1b[0m',
        files: ['src/a.ts'],
        context: 'Input',
      },
      'Proofreader',
    );
    p.assignments.dispatch('leaf');
    p.assignments.queue('leaf', 'Check the rest');
    open();
    await painted(r);
    r.press('', { downArrow: true });
    r.press('', { downArrow: true });
    r.press('', { return: true });
    await painted(r);
    const summary = r.content();
    expect(summary.kind === 'list' && summary.leadDetails).toContain(
      'Selected model · Launch effort off',
    );
    expect(select(r)).toBe('assignment');
    r.press('', { return: true });
    expect(r.words()).toContain('First\n  \n');
    expect(r.words()).toContain('Follow-up 1 · queued');
    expect(r.words()).toContain('Proofreader');
    expect(r.words()).not.toContain('Ctrl+Y');
    expect(r.words()).not.toContain('\x1b');
    expect(
      r
        .words()
        .split('\n')
        .every((row) => displayWidth(row) <= 66),
    ).toBe(true);
    r.press('', { upArrow: true });
    r.press('s');
    expect(r.host.getSnapshot().depth).toBe(2);
    expect(copy).not.toHaveBeenCalled();
    r.press('c');
    expect(copy).toHaveBeenCalledTimes(1);
    expect(copy.mock.calls[0]?.[0]).toContain('src/a.ts');
    r.press('', { escape: true });
    r.press('', { escape: true });
    expect(select(r)).toBe('delegate:leaf');
    expect(stop).not.toHaveBeenCalled();
    expect(fallbackStop).not.toHaveBeenCalled();
  });

  it('marks omitted sections and never attributes a startup failure to a sent task', () => {
    const text = assignmentLines({
      sent: false,
      task: 'Failed',
      truncated: true,
      files: [],
      omittedFiles: 1,
      omittedRoleBytes: 40,
      omittedContextBytes: 80,
      followUps: [{ order: 33, status: 'discarded', text: '', omitted: true }],
      omittedFollowUps: 32,
    }).join('\n');
    expect(text).toContain('not sent');
    expect(text).toContain('40 UTF-8 bytes omitted');
    expect(text).toContain('80 UTF-8 bytes omitted');
    expect(text).toContain('32 earlier follow-ups omitted');
    expect(text).toContain('Follow-up 33 · discarded');
  });

  it('returns from Stop to the same inspector when Cancel is selected', async () => {
    const { projection: p, owner, rig: r, open, stop } = arrange();
    p.register(worker('a'), undefined, owner);
    open();
    await painted(r);
    r.press('s');
    await painted(r);
    const inspector = r.host.getSnapshot().frame?.spec.id;
    r.press('', { return: true });
    await painted(r);
    expect(r.host.getSnapshot().frame?.spec.id).toBe(inspector);
    expect(r.host.getSnapshot().frame?.stepIndex).toBe(0);
    expect(stop).not.toHaveBeenCalled();
  });

  it('rejects a stale preview, resets to Cancel and stops only the reviewed owner', async () => {
    const { projection: p, owner, rig: r, open, stop, fallbackStop } = arrange();
    const other = vi.fn(() => true);
    p.register(worker('a'), undefined, owner);
    p.register(worker('b'), undefined, { ...owner, stop: other });
    p.register(worker('x', 2), 'a', owner);
    open();
    await painted(r);
    r.press('s');
    await painted(r);
    expect(r.words()).toContain('1 active descendant affected');
    r.press('', { upArrow: true });
    r.press('', { downArrow: true });
    await painted(r);
    p.register(worker('y', 2), 'a', owner);
    r.press('', { return: true });
    expect(r.words()).toContain('Work changed');
    expect(r.words()).toContain('2 active descendants affected');
    expect(r.host.getSnapshot().frame?.steps[2]?.selected).toBe(0);
    expect(stop).not.toHaveBeenCalled();
    await painted(r);
    r.press('', { downArrow: true });
    await painted(r);
    r.press('', { return: true, eventType: 'repeat' });
    expect(stop).not.toHaveBeenCalled();
    await painted(r);
    r.press('', { return: true });
    expect(stop).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    expect(fallbackStop).not.toHaveBeenCalled();
  });

  it('lets a newly arriving question dismiss an unanswered stop review', async () => {
    const { projection: p, owner, rig: r, open, stop } = arrange();
    p.register(worker('a'), undefined, owner);
    open();
    await painted(r);
    r.press('s');
    await painted(r);
    r.press('', { downArrow: true });
    await painted(r);
    r.host.sheetArrived();
    r.press('', { return: true });
    expect(r.host.getSnapshot().open).toBe(false);
    expect(stop).not.toHaveBeenCalled();
  });

  it('keeps all page totals and goes to an earlier page before chat', async () => {
    const { projection: p, owner, rig: r, open } = arrange();
    for (let i = 0; i < 102; i++) p.register(worker(String(i).padStart(3, '0')), undefined, owner);
    open();
    await painted(r);
    expect(r.content()).toMatchObject({ lead: '102 running' });
    r.press('', { end: true });
    r.press('', { upArrow: true });
    expect(select(r)).toBe('next-workers');
    r.press('', { return: true });
    expect(select(r)).toBe('delegate:100');
    expect(r.content()).toMatchObject({ lead: '102 running' });
    r.press('', { upArrow: true });
    expect(select(r)).toBe('previous-workers');
    r.press('', { upArrow: true });
    expect(select(r)).toBe('delegate:000');
    const frame = r.host.getSnapshot().frame;
    expect(frame && popupLegend(frame).items).toContainEqual({ keys: '↑', verb: 'return to chat' });
    r.press('', { upArrow: true });
    expect(r.host.getSnapshot().open).toBe(false);
  });

  it('keeps modified, repeated, pasted and wheel input out of the return gesture', async () => {
    const { rig: r, open } = arrange();
    open();
    r.press('', { upArrow: true });
    expect(r.host.getSnapshot().open).toBe(true);
    await painted(r);
    r.host.paste('\x1b[A');
    for (const flags of [
      { ctrl: true },
      { meta: true },
      { super: true },
      { hyper: true },
      { shift: true },
      { eventType: 'repeat' as const },
      { eventType: 'release' as const },
      { wheelUp: true },
    ])
      r.press('', { upArrow: true, ...flags });
    expect(r.host.getSnapshot().open).toBe(true);
    r.press('', { rightArrow: true });
    expect(select(r)).toBe('close');
    r.press('', { upArrow: true });
    expect(r.host.getSnapshot().open).toBe(false);
    expect(r.host.consumeActivityRepeat?.({ upArrow: true })).toBe(true);
    expect(r.host.consumeActivityRepeat?.({ upArrow: true, eventType: 'repeat' })).toBe(true);
    expect(r.host.consumeActivityRepeat?.({ upArrow: true, eventType: 'release' })).toBe(true);
    expect(r.host.consumeActivityRepeat?.({ upArrow: true })).toBe(false);
  });

  it('never gives a historical row chat or stop controls, even if a fallback offers them', async () => {
    const { rig: r, owner, fallbackStop } = arrange();
    const earlier = { ...worker('old'), status: 'completed' as const };
    const port = createDelegationsActivityPort(
      {
        list: () => [earlier],
        result: () => ({ status: 'ok', worker: earlier, result: 'Recorded report' }),
        transcript: owner.transcript,
        stop: fallbackStop,
      },
      undefined,
      { workers: new Set(['old']), inline: new Set(), note: 'Older work omitted' },
    );
    r.open({ activity: port }, { kind: 'activity' });
    await painted(r);
    const list = r.content();
    expect(list.kind === 'list' && list.lead).toContain('Older work omitted');
    expect(r.controls()).not.toContain('s');
    r.press('s');
    r.press('', { return: true });
    await painted(r);
    expect(r.words()).not.toMatch(/Stop worker|Chat flow/u);
    r.press('s');
    r.press('', { return: true });
    expect(r.words()).toContain('Delivery unknown');
    expect(r.words()).toContain('Recorded report');
    expect(owner.transcript).not.toHaveBeenCalled();
    expect(fallbackStop).not.toHaveBeenCalled();
    expect(activityAvailable(port, undefined, 2)).toBe(false);
  });

  it('expires Down and the dock together one millisecond after the inclusive boundary', () => {
    const { projection: p, owner, port } = arrange();
    p.register({ ...worker('a'), status: 'completed', endedAt: 1000 }, undefined, owner);
    const page = p.operator.snapshot();
    for (const time of [60999, 61000, 61001]) {
      expect(visibleWorkerCount(page, [], time)).toBe(time <= 61000 ? 1 : 0);
      expect(activityAvailable(port, undefined, time)).toBe(time <= 61000);
    }
  });
});

it('retains a deeply selected worker while two sibling lists overflow behind its assignment', async () => {
  const { projection: p, owner, rig: r, open } = arrange();
  p.register(worker('root'), undefined, owner);
  p.register(worker('child', 2), 'root', owner);
  p.register(worker('leaf', 3), 'child', owner);
  p.assignments.add('leaf', { task: 'Original review' });
  open();
  await painted(r);
  r.press('', { downArrow: true });
  r.press('', { downArrow: true });
  r.press('', { return: true });
  await painted(r);
  r.press('', { return: true });
  for (let i = 0; i < 101; i++) {
    p.register(worker('extra-' + String(i), 2), 'root', owner);
    p.register(worker('nested-' + String(i), 3), 'child', owner);
  }
  await settleWork();
  expect(r.words()).toContain('Original review');
  r.press('', { escape: true });
  r.press('', { escape: true });
  expect(select(r)).toBe('delegate:leaf');
  expect(r.content()).toMatchObject({ lead: '205 running' });
  r.press('', { home: true });
  r.press('', { upArrow: true });
  expect(select(r)).toBe('delegate:child');
  r.press('', { home: true });
  r.press('', { upArrow: true });
  expect(select(r)).toBe('delegate:root');
  expect(r.words()).toContain('204 hidden');
});

it('keeps a folded first branch after a new nested arrival and a worker inspection', async () => {
  const { projection: p, owner, rig: r, open } = arrange();
  p.register(worker('root'), undefined, owner);
  p.register(worker('child', 2), 'root', owner);
  open();
  await painted(r);
  r.press(' ');
  r.press('', { return: true });
  await painted(r);
  p.register({ ...worker('leaf', 3), question: 'Ready?' }, 'child', owner);
  await settleWork();
  r.press('', { escape: true });
  expect(select(r)).toBe('delegate:root');
  expect(r.words()).toContain('2 hidden · 1 waiting');
  r.press('', { upArrow: true });
  expect(r.host.getSnapshot().open).toBe(false);
});

it('uses the selected descendant owner and never the direct fallback', async () => {
  const { projection: p, owner, rig: r, open, stop, fallbackStop } = arrange();
  const childStop = vi.fn(() => true);
  p.register(worker('root'), undefined, owner);
  p.register(worker('child', 2), 'root', { ...owner, stop: childStop });
  open();
  await painted(r);
  r.press('', { downArrow: true });
  r.press('s');
  await painted(r);
  expect(r.words()).toContain('0 active descendants affected');
  r.press('', { downArrow: true });
  await painted(r);
  r.press('text\r', { return: true });
  r.press('', { super: true, return: true });
  expect(childStop).not.toHaveBeenCalled();
  await painted(r);
  r.press('', { return: true });
  expect(childStop).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();
  expect(fallbackStop).not.toHaveBeenCalled();
});

it('keeps revised delivery and observed models bound to the worker while a stopped result stays previous', async () => {
  const { projection: p, owner, rig: r, port } = arrange();
  const settled = {
    ...worker('review'),
    status: 'stopped' as const,
    turns: 3,
    turnModels: ['fallback', undefined],
    revision: 3,
  };
  p.register(settled, undefined, {
    ...owner,
    canStop: () => false,
    result: () => ({ status: 'ok', worker: settled, result: 'Previous answer', truncated: true }),
  });
  const delivery = vi.fn(() => 'Recipient unavailable');
  const activity = createDelegationsActivityPort({
    list: () => [],
    stop: () => false,
    result: p.operator.result,
    operator: { ...p.operator, delivery },
  });
  r.open({ activity: { ...port, ...activity } }, { kind: 'activity' });
  await painted(r);
  expect(r.controls()).not.toContain('s');
  r.press('', { return: true });
  await painted(r);
  r.press('', { downArrow: true });
  r.press('', { downArrow: true });
  r.press('', { return: true });
  expect(delivery).toHaveBeenCalledWith('review', 3);
  expect(r.words()).toContain('Recipient unavailable');
  expect(r.words()).toContain('Turn 2 model\n  fallback');
  expect(r.words()).toContain('Turn 3 model\n  unknown');
  expect(r.words()).toContain('Previous result · worker stopped');
  expect(r.words()).toContain('Result truncated at capture');
  expect(r.words()).toContain('Previous answer');
});

it('keeps recorded results static across an id collision and offers no historical action', async () => {
  const { projection: p, owner, rig: r } = arrange();
  const earlier = {
    ...worker('same'),
    provider: 'openai',
    model: 'o3',
    status: 'completed' as const,
  };
  const activity = createDelegationsActivityPort(
    {
      operator: p.operator,
      list: () => [earlier],
      stop: owner.stop,
      result: () => ({
        status: 'ok',
        worker: earlier,
        result: p.operator.worker('same') ? 'New' : 'Original',
      }),
    },
    undefined,
    {
      workers: new Set(['same']),
      inline: new Set(),
      earlier: [earlier],
      workerEvidence: new Map([
        [
          'same',
          {
            delivery: 'Recorded earlier',
            activity: { ...earlier, rootId: 'same', descendants: countWorkers([]) },
          },
        ],
      ]),
    },
  );
  r.open({ activity }, { kind: 'activity' });
  await painted(r);
  r.press('', { return: true });
  await painted(r);
  p.register(worker('same'), undefined, owner);
  await settleWork();
  r.press('r');
  r.press('s');
  r.press('', { return: true });
  expect(r.words()).toContain('Catalog · Reasoning unknown');
  expect(r.words()).not.toContain('Reasoning required');
  expect(r.words()).toContain('Original');
  expect(r.words()).not.toContain('New');
  expect(owner.stop).not.toHaveBeenCalled();
});

it('excludes restored inline runs from Down and gives a current workflow priority over journal workers', async () => {
  const { rig: r, owner } = arrange();
  const old = { ...worker('old'), status: 'completed' as const };
  const run = { ...old, id: 'workflow', workflowId: 'Demo', summary: [] };
  const history = { workers: new Set(['old']), inline: new Set(['workflow']) };
  const activity = createDelegationsActivityPort(
    { list: () => [old], result: owner.result, stop: owner.stop },
    { list: () => [run], detail: () => run, stop: owner.stop },
    history,
  );
  expect(activityAvailable(activity, undefined, 10)).toBe(false);
  history.inline.clear();
  expect(activityAvailable(activity, undefined, 10)).toBe(true);
  r.open({ activity }, { kind: 'activity' });
  await painted(r);
  expect(select(r)).toBe('inline:workflow');
});

it('refreshes the inline list on real settlement and removes its stop key without a manual read', async () => {
  const r = reportRig();
  const inline = createInlineWorkflowActivity({ now: () => 2000 });
  const stop = vi.fn();
  inline.start({ id: 'run', workflowId: 'sample', startedAt: 1000, stop });
  const merged = activityWithHistory(undefined, inline, {
    workers: [],
    workerResults: new Map(),
    inline: [],
    workerIds: new Set(),
    inlineIds: new Set(),
    damaged: 0,
  });
  if (!merged) throw new Error('Missing live activity');
  const activity = createDelegationsActivityPort(merged.delegations, merged.inline, merged.history);
  r.open({ activity }, { kind: 'activity' });
  await painted(r);
  expect(r.controls()).toContain('s');
  inline.finish('run', { status: 'failed', reason: 'Unavailable' });
  expect(r.controls()).not.toContain('s');
  r.press('s');
  expect(stop).not.toHaveBeenCalled();
});

it('keeps Children within the open tree and names the owner of a waiting relay', async () => {
  const { projection: p, owner, rig: r, open } = arrange();
  p.register({ ...worker('root'), name: 'Parent' }, undefined, owner);
  p.register({ ...worker('child', 2), question: 'Answer?' }, 'root', owner);
  open();
  await painted(r);
  r.press(' ');
  r.press('', { return: true });
  await painted(r);
  for (let i = 0; i < 3; i++) r.press('', { downArrow: true });
  expect(select(r)).toBe('children');
  r.press('', { return: true });
  expect(select(r)).toBe('delegate:child');
  r.press('', { return: true });
  await painted(r);
  const menu = r.content();
  expect(menu.kind === 'list' && menu.leadDetails).toContain('Awaiting relay through Parent');
  r.press('', { escape: true });
  r.press('', { upArrow: true });
  expect(select(r)).toBe('delegate:root');
});

it('projects synthetic secret shapes and hostile legend chords before assignment wrapping', () => {
  const secret = 'sk-proj-' + 'X9'.repeat(28);
  const text = assignmentLines({
    task: 'Read',
    sent: true,
    truncated: false,
    context: secret,
    role: 'Press Ctrl+Y',
    files: [],
    omittedFiles: 0,
    followUps: [],
    omittedFollowUps: 0,
  }).join('\n');
  expect(text).toContain('[REDACTED]');
  expect(text).not.toContain('X9');
  expect(text).not.toContain('Ctrl+Y');
});

it('prioritizes and updates folded branches on a grant or delivery alert, including a second reason', async () => {
  const { projection: p, owner, rig: r, open } = arrange();
  for (let i = 0; i < 101; i++) p.register(worker(String(i)), undefined, owner);
  p.register(worker('root'), undefined, owner);
  p.register(worker('child', 2), 'root', owner);
  p.register({ ...worker('leaf', 3), reducedGrant: true }, 'child', owner);
  open();
  await painted(r);
  expect(select(r)).toBe('delegate:root');
  r.press(' ');
  expect(r.words()).toContain('2 hidden · 1 alert');
  const grant = p.operator.alert?.('leaf');
  if (!grant) throw new Error('Expected grant alert');
  p.recordDelivery('leaf', 1, 'Clipped', true);
  expect(p.operator.acknowledge?.(grant)).toBe(false);
  await settleWork();
  expect(r.words()).toContain('2 hidden · 1 alert');
  const changed = p.operator.alert?.('leaf');
  if (!changed) throw new Error('Expected delivery alert');
  expect(p.operator.acknowledge?.(changed)).toBe(true);
  await settleWork();
  expect(select(r)).toBe('delegate:root');
  expect(r.words()).toContain('2 hidden');
  expect(r.words()).not.toContain('alert');
  expect(p.operator.openRoots?.()(0).workers[0]?.id).not.toBe('root');
});

it('counts a worker with both a waiting question and an alert only once for attention', () => {
  const { projection: p, owner } = arrange();
  const row = { ...worker('waiting'), reducedGrant: true as const };
  p.register({ ...row, question: 'Ready?' }, undefined, owner);
  p.register({ ...worker('another'), status: 'failed' }, undefined, owner);
  expect(p.operator.snapshot()).toMatchObject({
    attention: 2,
    unresolved: 2,
    counts: { waiting: 1 },
  });
  const alert = p.operator.alert?.(row.id);
  if (!alert) throw new Error('Expected grant alert');
  expect(p.operator.acknowledge?.(alert)).toBe(true);
  expect(p.operator.snapshot()).toMatchObject({ attention: 2, unresolved: 1 });
  p.update(row);
  expect(p.operator.snapshot()).toMatchObject({ attention: 1, unresolved: 1 });
  p.update({ ...row, revision: 2 });
  expect(p.operator.snapshot()).toMatchObject({ attention: 2, unresolved: 2 });
  p.clear();
  expect(p.operator.snapshot()).toMatchObject({ attention: 0, unresolved: 0 });
});

it('opens a delivery warning and marks it seen without altering the outcome or stopping work', async () => {
  const { projection: p, owner, rig: r, open, port, stop } = arrange();
  p.register({ ...worker('worker'), status: 'completed', endedAt: 1 }, undefined, {
    ...owner,
    canStop: () => false,
  });
  p.recordDelivery('worker', 1, 'Clipped', true);
  open();
  await painted(r);
  expect(r.content()).toMatchObject({ lead: '1 finished · 1 alert' });
  expect(activityAvailable(port, undefined, 70_000)).toBe(true);
  r.press('', { return: true });
  await painted(r);
  r.press('', { end: true });
  r.press('', { upArrow: true });
  r.press('', { upArrow: true });
  expect(select(r)).toBe('acknowledge');
  await painted(r);
  r.press('', { return: true });
  await settleWork();
  expect(p.operator.delivery?.('worker', 1)).toBe('Clipped');
  expect(p.operator.worker('worker')?.status).toBe('completed');
  expect(stop).not.toHaveBeenCalled();
  expect(activityAvailable(port, undefined, 70_000)).toBe(false);
  r.press('', { escape: true });
  expect(r.content()).toMatchObject({ lead: '1 finished' });
  expect(select(r)).toBe('delegate:worker');
});

it('pages every exact agent identity before confirming a full idle tree', async () => {
  const { projection, owner, rig: r, open } = arrange();
  const forget = vi.fn();
  const scope = Array.from({ length: 16 }, (_, i) => ({
    id: 'work-cdc6050a-4dee-4435-a87c-cb1a1f6cdf' + String(i).padStart(2, '0'),
    revision: i + 1,
  }));
  projection.register(
    { ...worker('root'), status: 'completed', resultAvailable: true, endedAt: 2 },
    undefined,
    {
      ...owner,
      canStop: () => false,
      contextStatus: () => 'idle',
      forgetScope: () => scope,
      forget,
    },
  );
  open();
  await painted(r);
  r.press('', { return: true });
  await painted(r);
  for (let i = 0; i < 8 && select(r) !== 'forget'; i++) r.press('', { downArrow: true });
  r.press('', { return: true });
  await painted(r);
  expect(r.content()).toMatchObject({ kind: 'report' });
  r.press('', { return: true });
  await painted(r);
  expect(forget).not.toHaveBeenCalled();
  for (let i = 0; i < 12; i++) {
    r.press('', { pageDown: true });
    await painted(r);
  }
  expect(r.words()).toContain('revision 16');
  r.press('', { return: true });
  await painted(r);
  expect(r.content()).toMatchObject({ kind: 'form', guarded: true });
  r.press('', { downArrow: true });
  await painted(r);
  r.press('', { return: true });
  expect(forget).toHaveBeenCalledOnce();
});

function historyTree() {
  const { projection, owner, rig } = arrange();
  function saved(id: string, rootId: string, depth: number, parentId?: string) {
    return {
      ...worker(id, depth),
      rootId,
      status: 'completed' as const,
      name: 'Recorded ' + id,
      ...(parentId ? { parentId } : {}),
      descendants: countWorkers([]),
    };
  }
  const earlier = [
    saved('leaf', 'root', 3, 'child'),
    saved('child', 'root', 2, 'root'),
    saved('unrelated', 'other', 2, 'root'),
    saved('root', 'root', 1),
  ];
  const workers = new Set(earlier.map((row) => row.id));
  const activity = createDelegationsActivityPort(
    {
      operator: projection.operator,
      list: () => earlier,
      stop: owner.stop,
      result: owner.result,
    },
    undefined,
    {
      workers,
      inline: new Set(),
      earlier,
      workerEvidence: new Map(earlier.map((row) => [row.id, { activity: row }])),
    },
  );
  return { activity, rig, owner, workers, projection };
}
it('navigates a restored branch and refuses to fold a mismatched child or stop a historical parent', async () => {
  const { rig: r, activity, owner } = historyTree();
  r.open({ activity }, { kind: 'activity' });
  await painted(r);
  expect(r.words()).toContain('L3 Recorded leaf');
  expect(r.words()).toContain('L2 Recorded unrelated');
  // The detached branch keeps its position. The recorded child belongs under its actual parent.
  expect(select(r)).toBe('delegate:unrelated');
  r.press('', { downArrow: true });
  expect(select(r)).toBe('delegate:root');
  r.press(' ');
  expect(r.words()).not.toContain('Recorded child');
  expect(r.words()).not.toContain('Recorded leaf');
  expect(r.words()).toContain('Recorded unrelated');
  r.press('r');
  await painted(r);
  expect(select(r)).toBe('delegate:root');
  expect(r.words()).not.toContain('Recorded child');
  r.press('s');
  expect(owner.stop).not.toHaveBeenCalled();
  r.press(' ');
  r.press('', { downArrow: true });
  expect(select(r)).toBe('delegate:child');
});
it('leaves surviving descendants readable after removal or a live identifier collision', async () => {
  const { rig: r, activity, workers, projection, owner } = historyTree();
  workers.delete('root');
  r.open({ activity }, { kind: 'activity' });
  await painted(r);
  expect(r.words()).not.toContain('Recorded root');
  expect(r.words()).toContain('L2 Recorded child');
  expect(r.words()).toContain('L3 Recorded leaf');
  projection.register({ ...worker('child'), name: 'Live' }, undefined, owner);
  await painted(r);
  r.press('r');
  await painted(r);
  expect(r.words()).toContain('L3 Recorded leaf');
  expect(r.words()).not.toContain('Recorded child');
});
it.each([undefined, 'repeat'] as const)(
  'keeps a closing Escape repeat out of the restored card · %s',
  async (eventType) => {
    const { rig: r, open } = arrange();
    try {
      open();
      await painted(r);
      r.press('', { escape: true });
      expect(r.host.getSnapshot().open).toBe(false);
      r.clock.advance(550);
      if (eventType) {
        expect(r.host.consumeActivityRepeat?.({ downArrow: true })).toBe(false);
        r.clock.advance(5000);
      }
      expect(
        r.host.consumeActivityRepeat?.({ escape: true, ...(eventType ? { eventType } : {}) }),
      ).toBe(true);
      expect(r.host.consumeActivityRepeat?.({ escape: true, eventType: 'press' })).toBe(false);
    } finally {
      r.host.dispose();
    }
  },
);

it.each(['n', 'y', 'r', 'g', 's'])(
  'leaves a held Ctrl+%s with Activity until release or a fresh press',
  async (input) => {
    const { rig: r, open } = arrange();
    try {
      open();
      await painted(r);
      r.press(input, { ctrl: true, eventType: 'press' });
      r.press('', { escape: true });
      expect(r.host.getSnapshot().open).toBe(false);
      r.clock.advance(5000);
      expect(r.host.consumeActivityRepeat?.({ ctrl: true, eventType: 'repeat' }, input)).toBe(true);
      expect(r.host.consumeActivityRepeat?.({ ctrl: true, eventType: 'release' }, input)).toBe(
        true,
      );
      expect(r.host.consumeActivityRepeat?.({ ctrl: true, eventType: 'press' }, input)).toBe(false);
    } finally {
      r.host.dispose();
    }
  },
);
