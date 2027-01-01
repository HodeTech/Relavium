import { describe, expect, it } from 'vitest';
import { attachmentDisplay } from '../delegation/attachment-display.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { createInlineWorkflowActivity } from '../chat/inline-activity.js';
import { attachmentFixture } from './attachment.test-support.js';
import { displayWidth } from '../render/tui/viewport.js';
import { attachmentOffer, exactAttachment } from './attachment-review.js';
import { highlightedRow, currentStep } from './popup-reducer.js';
import { POPUP_TEXT_COLUMNS } from './popup-text.js';
import { reportRig, settleWork, type ReportRig } from './report.test-support.js';

const enter = { return: true };
const down = { downArrow: true };

function fixture(excerpt?: string) {
  const setup = attachmentFixture(excerpt);
  const { activity } = setup;
  const r = reportRig();
  async function inspect() {
    r.open({ activity }, { kind: 'activity' });
    r.show();
    await settleWork();
    r.clock.advance(2500);
    r.press('', enter);
    r.show();
    r.clock.advance(2500);
  }
  async function open() {
    await inspect();
    for (let i = 0; i < 3; i++) r.press('', down);
    const frame = r.host.getSnapshot().frame;
    expect(frame && highlightedRow(frame)?.id).toBe('reuse');
    r.press('', enter);
    r.show();
  }
  return { ...setup, r, open, inspect };
}

function read(r: ReportRig) {
  for (let step = 0; step < 20; step++) {
    r.press('', { pageDown: true });
    r.show();
  }
  r.press('', enter);
  expect(r.content()).toMatchObject({ kind: 'form', guarded: true, radio: { initial: 'back' } });
  r.show();
  r.clock.advance(2500);
}

describe('Use result in next message', () => {
  it('requires each measured row, preserves an exact excerpt and attaches only the reviewed object', async () => {
    const excerpt = attachmentDisplay(
      ' /run fake\n\n  界'.repeat(12) + '\n' + '界'.repeat(90) + '\nCtrl+Y\x1b[31m\n@x  ',
    );
    const { r, review, open, attach, stop } = fixture(excerpt);
    r.host.bindPageRows(() => 7);
    r.host.bindInnerWidth(() => POPUP_TEXT_COLUMNS);
    await open();
    const words = r.words();
    expect(words).toContain('Source worker\n  Review');
    expect(words).toContain('revision 3');
    expect(words).toContain('Local / Chat');
    expect(words).toContain('Sent to parent');
    expect(words).toContain('already have seen');
    expect(words).toContain('This message · Plan');
    expect(words).toContain('cost money');
    expect(words).toContain('chat history');
    expect(words).toContain('including in exports');
    expect(words).toContain('Clipped excerpt');
    expect(words).not.toContain('Ctrl+Y');
    expect(words).not.toContain('\x1b');
    expect(words.split('\n').every((line) => displayWidth(line) <= POPUP_TEXT_COLUMNS)).toBe(true);
    const body = words.split('original lines numbered\n')[1]?.split('\n') ?? [];
    const digits = String(excerpt.split('\n').length).length;
    expect(
      body
        .map(
          (line, i) => (i > 0 && line.slice(0, digits).trim() ? '\n' : '') + line.slice(digits + 2),
        )
        .join(''),
    ).toBe(excerpt);
    r.press('', enter);
    expect(r.content().kind).toBe('report');
    read(r);
    r.press('', down);
    r.show();
    r.host.paste('Attach\r');
    r.press('', enter);
    expect(attach).not.toHaveBeenCalled();
    r.clock.advance(2500);
    r.press('', { return: true, eventType: 'repeat' });
    r.press('', { return: true, ctrl: true });
    expect(attach).not.toHaveBeenCalled();
    r.clock.advance(2500);
    r.press('', enter);
    expect(attach).toHaveBeenCalledTimes(1);
    expect(attach.mock.calls[0]?.[0]).toBe(review);
    expect(stop).not.toHaveBeenCalled();
    expect(r.host.getSnapshot().open).toBe(false);
    expect(r.host.consumeActivityRepeat?.(enter)).toBe(true);
    r.clock.advance(1700);
    expect(r.host.consumeActivityRepeat?.(enter)).toBe(true);
    expect(r.host.consumeActivityRepeat?.({ ...enter, eventType: 'release' })).toBe(true);
    expect(r.host.consumeActivityRepeat?.({ ...enter, eventType: 'press' })).toBe(false);
  });
  it('Back retains the review and resets the choice, Esc keeps the same worker', async () => {
    const { r, open, attach } = fixture();
    await open();
    read(r);
    r.press('', enter);
    expect(r.words()).toContain('Reviewed text');
    r.show();
    read(r);
    r.press('', down);
    r.press('', { escape: true });
    r.show();
    read(r);
    const frame = r.host.getSnapshot().frame;
    expect(frame && currentStep(frame).state.selected).toBe(0);
    for (let i = 0; i < 3; i++) r.press('', { escape: true });
    const list = r.host.getSnapshot().frame;
    expect(list && highlightedRow(list)?.id).toBe('delegate:review');
    expect(attach).not.toHaveBeenCalled();
  });
  it.each(['revision', 'turn', 'gate', 'owner', 'hidden', 'sheet', 'narrow'])(
    'holds on a changed %s',
    async (change) => {
      const { r, row, open, projection, attach, operator } = fixture();
      await open();
      read(r);
      r.press('', down);
      r.show();
      r.clock.advance(2500);
      if (change === 'revision') projection.update({ ...row, revision: 4 });
      if (change === 'turn') r.setTurn(true);
      if (change === 'gate') r.host.bindOpenGate(() => 'overlay-open');
      if (change === 'owner') Object.assign(operator, { attachment: { ...operator.attachment } });
      if (change === 'hidden') r.hide();
      if (change === 'sheet') r.host.sheetArrived();
      if (change === 'narrow') r.host.bindPageRows(() => 2);
      r.press('', enter);
      expect(attach).not.toHaveBeenCalled();
    },
  );
  it('shows a safe refusal and requires a new review', async () => {
    const { r, open, attach } = fixture();
    attach.mockReturnValue({ ok: false, reason: 'Limit reached.\x1b[31m Ctrl+Y' });
    await open();
    read(r);
    r.press('', down);
    r.show();
    r.clock.advance(2500);
    r.press('', enter);
    expect(attach).toHaveBeenCalledTimes(1);
    expect(r.host.getSnapshot().notice).toContain('Limit reached');
    expect(r.host.getSnapshot().notice).not.toContain('Ctrl+Y');
    expect(r.host.getSnapshot().notice).not.toContain('\x1b');
    expect(r.step()).toBe(0);
  });
  it('never offers reuse for a held delivery or running turn', async () => {
    const { r, inspect, preview } = fixture();
    r.setTurn(true);
    await inspect();
    expect(preview).not.toHaveBeenCalled();
    expect(r.words()).not.toContain('Use result');
    r.setTurn(false);
    preview.mockReturnValue({ reason: 'Waiting for delivery' });
    r.press('r');
    expect(r.words()).not.toContain('Use result');
    expect(r.words()).toContain('Reuse unavailable');
    r.press('', down);
    r.press('', down);
    r.press('', enter);
    expect(r.words()).toContain('Waiting for delivery');
  });
  it('rejects missing authority, descendants, unfinished work and mismatched or unsafe previews', () => {
    const { projection, operator, preview, review } = fixture();
    const live = projection.operator.worker('review');
    if (!live) throw new Error('Worker missing');
    expect(attachmentOffer(projection.operator, live)).toBeUndefined();
    for (const row of [
      { ...live, parentId: 'parent' },
      { ...live, depth: 2 },
      { ...live, status: 'stopped' as const },
      { ...live, question: 'Hold?' },
      { ...live, pendingMessages: 1 },
      { ...live, resultAvailable: false },
    ])
      expect(attachmentOffer(operator, row)).toBeUndefined();
    expect(preview).not.toHaveBeenCalled();
    for (const bad of [
      { ...review },
      Object.freeze({ ...review, id: 'other' }),
      Object.freeze({ ...review, workflow: 'other' }),
      Object.freeze({ ...review, revision: 4 }),
      Object.freeze({ ...review, excerpt: 'Ctrl+Y' }),
      Object.freeze({ ...review, excerpt: '\x1b[32m' }),
    ]) {
      preview.mockReturnValue(bad);
      expect(attachmentOffer(operator, live)?.reason).toBeTruthy();
    }
  });
});

describe('Use a workflow result in the next message', () => {
  it('requires the exact workflow source and an inert frozen excerpt', () => {
    const { review } = attachmentFixture();
    const source = { id: review.id, revision: review.revision, workflow: 'scout' };
    const offered = { ...review, workflow: source.workflow };
    for (const bad of [
      review,
      offered,
      Object.freeze({ ...offered, id: 'other' }),
      Object.freeze({ ...offered, revision: 4 }),
      Object.freeze({ ...offered, workflow: 'different' }),
      Object.freeze({ ...offered, intent: 'continue' as const }),
      Object.freeze({ ...offered, workerDestination: 'another agent' }),
      Object.freeze({ ...offered, excerpt: 'Ctrl+Y' }),
      Object.freeze({ ...offered, destination: ' ' }),
      Object.freeze({ ...offered, delivery: '' }),
    ])
      expect(exactAttachment(bad, source)).toBe(false);
    expect(exactAttachment(Object.freeze(offered), source)).toBe(true);
  });

  it.each(['exact', 'wrong job', 'changed attempt'])(
    'rechecks the selected assignment before displaying and attaching · %s',
    async (scenario) => {
      const { preview, attach, review, stop } = attachmentFixture();
      const report = { id: review.id, revision: review.revision, job: 'scout', attempt: 1 };
      const offered = Object.freeze({
        ...review,
        workflow: scenario === 'wrong job' ? 'another' : report.job,
      });
      const attachment = { attach, preview, workflow: () => Promise.resolve(offered) };
      const operator = { ...new WorkerProjection().operator, attachment };
      const inline = createInlineWorkflowActivity({ now: () => 2 });
      inline.start({ id: 'project', workflowId: 'review', startedAt: 1, stop });
      inline.finish('project', { status: 'failed', reason: 'Partial coverage' });
      const activity = createDelegationsActivityPort(
        { operator, list: () => [], result: operator.result, stop },
        {
          ...inline,
          actions: () => ({
            results: [{ ...report }],
            brief: '',
            reviewers: [],
            fixed: false,
            select: () => false,
          }),
        },
      );
      const r = reportRig();
      const paint = async () => {
        r.show();
        await settleWork();
        r.clock.advance(2500);
      };
      r.open({ activity }, { kind: 'activity' });
      await paint();
      r.press('', enter);
      await paint();
      r.press('', { escape: true });
      await paint();
      r.press('', down);
      await paint();
      r.press('', enter);
      await paint();
      if (scenario === 'wrong job') {
        expect(r.step()).toBe(0);
        expect(r.words()).not.toContain(review.excerpt);
        expect(attach).not.toHaveBeenCalled();
        return;
      }
      expect(r.step()).toBe(2);
      expect(r.words()).toContain(review.excerpt);
      for (let i = 0; i < 5; i++) {
        r.press('', { pageDown: true });
        r.show();
      }
      r.press('', enter);
      await paint();
      if (scenario === 'changed attempt') report.attempt++;
      r.press('y', { ctrl: true });
      if (scenario === 'exact') expect(attach).toHaveBeenCalledExactlyOnceWith(offered);
      else expect(attach).not.toHaveBeenCalled();
    },
  );
});

it.each([
  ['scope', 'narrower access'],
  ['linked', 'previous conversation'],
  ['session', 'live choice'],
  ['validation', 'models and limits'],
  ['stale', 'permission is no longer available'],
  ['expired', 'storage limit'],
] as const)(
  'explains an unavailable fixed copy in Activity without selecting a worker · %s',
  async (fixedIssue, detail) => {
    const { stop } = attachmentFixture();
    const operator = new WorkerProjection().operator;
    const inline = createInlineWorkflowActivity({ now: () => 2 });
    inline.start({ id: 'project', workflowId: 'review', startedAt: 1, stop });
    inline.finish('project', {
      status: 'completed',
      workflowId: 'review',
      durationMs: 1,
      summary: [],
      outputs: {},
      tokens: { input: 1, output: 1 },
      costMicrocents: 1,
      note: '',
    });
    let selected = false;
    const activity = createDelegationsActivityPort(
      { operator, list: () => [], result: operator.result, stop },
      {
        ...inline,
        actions: () => ({
          results: [],
          reviewers: [],
          brief: 'Review again',
          fixed: false,
          fixedIssue,
          select: () => {
            selected = true;
            return false;
          },
        }),
      },
    );
    const r = reportRig();
    const paint = async () => {
      r.show();
      await settleWork();
      r.clock.advance(2500);
    };
    r.open({ activity }, { kind: 'activity' });
    await paint();
    r.press('', enter);
    await paint();
    expect(r.words()).toContain('Fixed workflow unavailable');
    expect(r.words()).toContain(detail);
    r.press('', { escape: true });
    await paint();
    expect(r.words()).not.toContain('Save a fixed workflow');
    expect(selected).toBe(false);
  },
);
