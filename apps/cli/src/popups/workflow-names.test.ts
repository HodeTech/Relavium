import { describe, expect, it, vi } from 'vitest';

import { CTRL, DOWN, ENTER, ESC } from './doctor.test-support.js';
import type { WorkflowNamesPort, WorkflowNamesReview } from './report-port.js';
import { catalogEntry, reportRig, settleWork, type ReportRig } from './report.test-support.js';

const DEFAULT: WorkflowNamesReview = {
  destination: 'Chat 4 / pilot-2',
  names: ['alpha', 'beta'],
  selected: [],
};

function shown(r: ReportRig) {
  r.show();
  r.clock.advance(2500);
}

async function open(
  view: WorkflowNamesReview = DEFAULT,
  over: Partial<WorkflowNamesPort> = {},
  failed = false,
) {
  const r = reportRig();
  const apply = vi.fn<WorkflowNamesPort['apply']>(over.apply ?? (() => true));
  const review = vi.fn<WorkflowNamesPort['review']>(over.review ?? (() => view));
  const opened = r.open(
    {
      workflows: {
        read: () =>
          failed
            ? { kind: 'fault', reason: 'catalog unavailable' }
            : {
                kind: 'catalog',
                workflows: [catalogEntry('wrong-source'), catalogEntry('invalid', false)],
                agents: [catalogEntry('agent')],
              },
        sharing: { review, apply },
      },
    },
    { kind: 'workflows' },
  );
  expect(opened.opened).toBe(true);
  await settleWork();
  shown(r);
  expect(review).not.toHaveBeenCalled();
  r.press('s');
  await settleWork();
  shown(r);
  expect(review).toHaveBeenCalledOnce();
  return { r, apply };
}

function choose(r: ReportRig) {
  r.press('', ENTER);
  shown(r);
  r.press('r');
  shown(r);
}

function arm(r: ReportRig) {
  r.press('', ENTER);
  shown(r);
  expect(r.words()).toContain('this chat?');
}

describe('sharing project workflow names with a chat (ADR-0222)', () => {
  it('starts off, never imports the catalog or copies the selection, and applies exactly the reviewed snapshot once', async () => {
    const { r, apply } = await open();
    const initial = r.content();
    expect(initial.kind === 'list' && initial.rows.map((row) => [row.label, row.tag])).toEqual([
      ['alpha', 'off'],
      ['beta', 'off'],
    ]);
    expect(r.controls()).toEqual([]);
    r.press('', DOWN);
    choose(r);
    expect(r.words()).toContain(DEFAULT.destination);
    expect(r.words()).toContain('beta');
    expect(r.words()).not.toContain('alpha');
    expect(r.words()).toContain('chat history');
    expect(r.controls()).toEqual([]);
    arm(r);
    expect(apply).not.toHaveBeenCalled();
    r.press('y', CTRL);
    r.press('y', CTRL);
    await settleWork();
    expect(apply).toHaveBeenCalledExactlyOnceWith(DEFAULT, ['beta'], expect.any(AbortSignal));
    expect(apply.mock.calls[0]?.[0]).toBe(DEFAULT);
    expect(r.words()).toContain('Shared workflow names in this chat');
  });

  it.each(['deny', 'escape', 'paste', 'early', 'busy'] as const)(
    'does not change sharing on %s',
    async (action) => {
      const { r, apply } = await open();
      choose(r);
      r.press('', ENTER);
      r.show();
      expect(r.words()).toContain('this chat?');
      if (action !== 'early') r.clock.advance(2500);
      if (action === 'deny') r.press('n', CTRL);
      if (action === 'escape') r.press('', ESC);
      if (action === 'paste') r.host.paste('y');
      if (action === 'busy') r.setTurn(true);
      r.press('y', CTRL);
      await settleWork();
      expect(apply).not.toHaveBeenCalled();
      if (action === 'busy') expect(r.words()).toContain('could not be applied');
    },
  );

  it('keeps withdrawal available during a failed catalog scan', async () => {
    const prior = { ...DEFAULT, names: [], selected: ['alpha'], unavailable: true as const };
    const { r, apply } = await open(prior, {}, true);
    expect(r.words()).toContain('unavailable');
    r.press('', ENTER);
    shown(r);
    expect(r.words()).toContain('Withdraw · 1');
    expect(r.words()).toContain('alpha');
    arm(r);
    r.press('y', CTRL);
    await settleWork();
    expect(apply).toHaveBeenCalledExactlyOnceWith(prior, [], expect.any(AbortSignal));
    expect(r.words()).toContain('sharing is off');
  });

  it('requires the full paged review and caps the selection at 32 of 256', async () => {
    const names = Array.from({ length: 256 }, (_, i) => `project-${i}`);
    const prior = { ...DEFAULT, names, selected: names.slice(0, 32) };
    const { r, apply } = await open(prior);
    r.press('', { end: true });
    shown(r);
    r.press('', ENTER);
    expect(r.controls()).not.toContain('r');
    r.press('', { home: true });
    shown(r);
    r.press('', ENTER);
    r.press('', { end: true });
    shown(r);
    choose(r);
    expect(r.words()).toContain('Shared after confirmation · 32');
    expect(r.words()).toContain('project-255');
    r.press('', ENTER);
    expect(r.words()).toContain('Shared after confirmation · 32');
    expect(apply).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) {
      r.press('', { pageDown: true });
      shown(r);
    }
    arm(r);
    r.press('y', CTRL);
    await settleWork();
    expect(apply.mock.calls[0]?.[1]).toEqual([...names.slice(1, 32), 'project-255']);
  });

  it('drops a late review after returning to the catalog', async () => {
    let finish: ((view: WorkflowNamesReview) => void) | undefined;
    const waiting = new Promise<WorkflowNamesReview>((resolve) => {
      finish = resolve;
    });
    const { r, apply } = await open(DEFAULT, { review: () => waiting });
    expect(r.content().kind).toBe('loading');
    r.press('', ESC);
    finish?.(DEFAULT);
    await settleWork();
    expect(r.words()).toContain('wrong-source');
    expect(r.words()).not.toContain('alpha');
    expect(apply).not.toHaveBeenCalled();
  });

  it('aborts an outstanding update when the chat host closes', async () => {
    const { r, apply } = await open(DEFAULT, {
      apply: (_review, _names, signal) =>
        new Promise((resolve) => {
          signal.addEventListener('abort', () => resolve(false), { once: true });
        }),
    });
    choose(r);
    arm(r);
    r.press('y', CTRL);
    await settleWork();
    expect(apply.mock.calls[0]?.[2].aborted).toBe(false);
    r.host.dispose();
    await settleWork();
    expect(apply.mock.calls[0]?.[2].aborted).toBe(true);
    expect(r.step()).toBeUndefined();
  });

  it('does not retry a refused selection', async () => {
    const { r, apply } = await open(DEFAULT, { apply: () => Promise.resolve(false) });
    choose(r);
    arm(r);
    r.press('y', CTRL);
    await settleWork();
    expect(r.words()).toContain('could not be applied');
    r.press('y', CTRL);
    expect(apply).toHaveBeenCalledOnce();
  });

  it.each([
    { names: ['alpha', 'alpha'] },
    { names: ['a'.repeat(64)] },
    { names: ['bad/name'] },
    { names: Array.from({ length: 257 }, (_, i) => `item-${i}`) },
    { selected: ['missing'] },
    { destination: '[Ctrl+Y]' },
    { destination: 'd'.repeat(513) },
  ])('refuses an ambiguous or oversized review %#', async (over) => {
    const { r, apply } = await open({ ...DEFAULT, ...over });
    expect(r.content().kind).toBe('error');
    expect(r.controls()).toEqual([]);
    expect(apply).not.toHaveBeenCalled();
  });

  it('distinguishes empty and unavailable without rendering a thrown reason', async () => {
    const empty = await open({ ...DEFAULT, names: [] });
    expect(empty.r.content().kind).toBe('empty');
    const failed = await open(DEFAULT, { review: () => Promise.reject(new Error('private path')) });
    expect(failed.r.content().kind).toBe('error');
    expect(failed.r.words()).not.toContain('private path');
  });
});
