/**
 * The human-gate card's model
 * ([ADR-0139](../../../../../docs/decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §4): the cursor over several gates, the
 * answer that applies to the gate under it only, what the host's reply does to the card, and an overdue gate answered in both orders.
 *
 * Every guard layer is off here (`run-card-keys.test.ts` owns them), so a test names one rule of the model. The run host is scripted: a
 * reply is a promise the test settles.
 */
import { createElement, useSyncExternalStore } from 'react';
import { useInlineDecision } from './inline-decision.js';
import { mountInk } from './surface-matrix/mount.js';
import { describe, expect, it, vi } from 'vitest';

import { INVISIBLE_CHARS } from '../invisible-chars.js';
import { approvalDecision } from '../../gate/decision.js';
import type { RunBudgetGate, RunCardGate, RunGate } from '../../home/run-gates.js';
import type { HostedLaunch, HostedLegEnd, HostedResumeRequest } from '../../home/run-host.js';
import {
  createGateResumer,
  createRunCard,
  runCardAnnouncement,
  projectRunCard,
  RUN_CARD_GUTTER,
  type RunCard,
  type RunCardDeps,
  type RunCardSnapshot,
} from './run-card-model.js';
import type { ChatKey } from './chat-input.js';
import { flush } from './harness-util.js';
import { tooSmallMessage } from './home-projection.js';

const RUN = 'run-0001';
const OFF = { settleMs: 0, quietMs: 0, typeaheadMs: 0, lockoutMs: 0 } as const;
const ctrl = (letter: 'y' | 'n'): [string, ChatKey] => [letter, { ctrl: true }];
const DOWN: ChatKey = { downArrow: true };
const UP: ChatKey = { upArrow: true };

function gate(id: string, over: Partial<RunGate> = {}): RunGate {
  return {
    runId: RUN,
    gateId: id,
    nodeId: `node-${id}`,
    gateType: 'approval',
    message: `Approve ${id}?`,
    accepts: ['approved', 'rejected'],
    ...over,
  };
}

interface Pending {
  readonly request: Omit<HostedResumeRequest, 'secrets'>;
  readonly reply: (launch: HostedLaunch) => void;
  readonly fail: (cause: unknown) => void;
}

/** A card whose host replies when the test says so. */
function rig(gates: readonly RunGate[], now: () => number = () => 0) {
  const pending: Pending[] = [];
  const resume = vi.fn((request: Omit<HostedResumeRequest, 'secrets'>) => {
    let reply: (launch: HostedLaunch) => void = () => undefined;
    let fail: (cause: unknown) => void = () => undefined;
    const promise = new Promise<HostedLaunch>((resolve, reject) => {
      reply = resolve;
      fail = reject;
    });
    pending.push({ request, reply, fail });
    return promise;
  });
  const card = createRunCard({
    runId: RUN,
    gates,
    resume,
    now,
    guard: OFF,
    painted: () => true,
  });
  return { card, resume, pending };
}

const press = (card: RunCard, chord: [string, ChatKey]) => card.input(...chord);
const startedLaunch: HostedLaunch = {
  kind: 'started',
  leg: 'resume',
  runId: RUN,
  ended: new Promise(() => undefined),
};
const state = (card: RunCard): RunCardSnapshot => card.getSnapshot();

describe('the cursor over the open gates', () => {
  it('announces a parked gate once on inline output through reread and cursor changes', async () => {
    const { card } = rig([gate('a'), gate('b')]);
    function Announce() {
      const snapshot = useSyncExternalStore(card.subscribe, card.getSnapshot);
      useInlineDecision(
        'static',
        'waiting since 07:07',
        runCardAnnouncement(snapshot),
        'Workflow decision needed',
      );
      return null;
    }
    const m = mountInk(createElement(Announce), {
      renderer: 'inline',
      color: false,
      size: { cols: 80, rows: 24 },
    });
    const count = () => m.raw().split('Workflow decision needed - waiting since 07:07').length - 1;
    try {
      await m.settle();
      expect(count()).toBe(1);
      card.input('', DOWN);
      await m.settle();
      expect(count()).toBe(2);
      card.input('', UP);
      await m.settle();
      card.update([gate('b')]);
      await m.settle();
      expect(count()).toBe(2);
      card.update([gate('b', { message: 'Replacement' })]);
      await m.settle();
      expect(count()).toBe(3);
    } finally {
      m.unmount();
      card.dispose();
    }
  });
  it('preserves only the announcement key of a reread parallel gate', () => {
    const { card } = rig([gate('a'), gate('b')]);
    const first = runCardAnnouncement(state(card));
    card.input('', DOWN);
    const before = state(card);
    const second = runCardAnnouncement(before);
    expect(second).toBeDefined();
    expect(first).not.toBe(second);
    card.update([gate('b')]);
    expect(state(card)).not.toBe(before);
    expect(runCardAnnouncement(state(card))).toBe(second);
    card.update([gate('b', { message: 'A new decision' })]);
    expect(runCardAnnouncement(state(card))).not.toBe(second);
    card.update([]);
    expect(runCardAnnouncement(state(card))).toBeUndefined();
    card.dispose();
  });

  it('starts on the first gate, moves with the arrows and wraps at both ends', () => {
    const { card } = rig([gate('a'), gate('b'), gate('c')]);
    expect(state(card).cursor).toBe(0);
    expect(card.input('', DOWN)).toEqual({ kind: 'moved' });
    expect(card.input('', DOWN)).toEqual({ kind: 'moved' });
    expect(state(card).cursor).toBe(2);
    card.input('', DOWN);
    expect(state(card).cursor, 'past the last gate is the first').toBe(0);
    card.input('', UP);
    expect(state(card).cursor, 'before the first gate is the last').toBe(2);
  });

  it('has nothing to move over with one gate, and says so', () => {
    const { card } = rig([gate('only')]);
    expect(card.input('', DOWN)).toEqual({ kind: 'ignored' });
    expect(card.input('', UP)).toEqual({ kind: 'ignored' });
    expect(state(card).cursor).toBe(0);
  });

  it('a chord with ctrl or meta is not a cursor key', () => {
    const { card } = rig([gate('a'), gate('b')]);
    card.input('', { downArrow: true, ctrl: true });
    card.input('', { downArrow: true, meta: true });
    expect(state(card).cursor).toBe(0);
  });
});

describe('the answer applies to the gate under the cursor only', () => {
  it('answers the second gate when the cursor is on it, and the other two stay open and untouched', async () => {
    const { card, resume, pending } = rig([gate('a'), gate('b'), gate('c')]);
    card.input('', DOWN);
    const outcome = press(card, ctrl('y'));
    expect(outcome).toMatchObject({ kind: 'answered', gateId: 'b' });
    expect(resume).toHaveBeenCalledOnce();
    expect(resume.mock.calls[0]?.[0]).toMatchObject({
      runId: RUN,
      gate: 'b',
      kind: 'human',
      decision: { decision: 'approved', decidedBy: 'cli' },
    });
    pending[0]?.reply(startedLaunch);
    await flush();
    expect(
      state(card).gates.map((entry) => entry.gateId),
      'the other gates are still open',
    ).toEqual(['a', 'c']);
    expect(state(card).phase).toBe('answered');
  });

  it('Ctrl+N is a rejection of that gate, with the same shape the shell records', () => {
    const { card, resume } = rig([gate('a'), gate('b')]);
    card.input('', UP);
    expect(press(card, ctrl('n'))).toMatchObject({ kind: 'answered', gateId: 'b' });
    expect(resume.mock.calls[0]?.[0]).toMatchObject({
      gate: 'b',
      decision: { decision: 'rejected', decidedBy: 'cli' },
    });
    expect(resume.mock.calls[0]?.[0].decision).not.toHaveProperty('payload');
  });

  it('offers only what the gate accepts: an input gate takes a rejection, and Ctrl+Y answers nothing there', () => {
    const input = gate('typed', { gateType: 'input', accepts: ['input_provided', 'rejected'] });
    const { card, resume } = rig([input]);
    card.input('', { return: true });
    card.paste('0042');
    expect(state(card).field?.editor.text).toBe('0042');
    expect(press(card, ctrl('y'))).toEqual({ kind: 'ignored' });
    expect(resume).not.toHaveBeenCalled();
    expect(state(card).phase, 'the card is still open').toBe('open');
    const words = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 });
    const text = words.rows.map((row) => row.text).join('\n');
    expect(text).toContain('[Ctrl+N] Reject');
    expect(text).not.toContain('Ctrl+Y');
    expect(text).toContain('Text is saved with this run.');
    expect(press(card, ctrl('n'))).toMatchObject({ kind: 'answered', gateId: 'typed' });
    expect(resume).toHaveBeenCalledOnce();
  });
});

describe('one answer in flight', () => {
  it('takes no other answer until the host replies, so a gate is never answered twice', () => {
    const { card, resume } = rig([gate('a'), gate('b')]);
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'a' });
    expect(state(card).phase).toBe('answering');
    expect(press(card, ctrl('y')), 'a second chord while the first is out').toEqual({
      kind: 'ignored',
    });
    expect(press(card, ctrl('n'))).toEqual({ kind: 'ignored' });
    expect(card.input('', DOWN)).toEqual({ kind: 'ignored' });
    expect(resume, 'one answer, sent once').toHaveBeenCalledOnce();
  });

  it('shows what the host refused and puts the gate back where it was, answerable again', async () => {
    const { card, resume, pending } = rig([gate('a'), gate('b')]);
    card.input('', DOWN);
    press(card, ctrl('y'));
    pending[0]?.reply({
      kind: 'refused',
      reason: 'busy',
      message: 'A run is already executing: run-9.',
    });
    await flush();
    expect(state(card)).toMatchObject({
      phase: 'open',
      refused: true,
      notice: 'A run is already executing: run-9.',
      cursor: 1,
    });
    expect(state(card).gates.map((entry) => entry.gateId)).toEqual(['a', 'b']);
    const words = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 });
    expect(words.state).toBe('not-answered');
    expect(words.rows.map((row) => row.text).join('\n')).toContain(
      'A run is already executing: run-9.',
    );
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'b' });
    expect(resume).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      'throws',
      (): Promise<HostedLaunch> => {
        throw new Error('boom');
      },
    ],
    ['rejects', (): Promise<HostedLaunch> => Promise.reject(new Error('boom'))],
  ])('a host that %s is a refusal, never a card stuck answering', async (_how, resume) => {
    const card = createRunCard({
      runId: RUN,
      gates: [gate('a')],
      resume,
      guard: OFF,
      painted: () => true,
    });
    press(card, ctrl('y'));
    await flush();
    expect(state(card)).toMatchObject({
      phase: 'open',
      refused: true,
      notice: 'The answer could not be sent.',
    });
    expect(JSON.stringify(state(card))).not.toContain('boom');
  });

  it('a re-read that lands while the answer is out does not bring the answered gate back once the host accepted it', async () => {
    const { card, pending } = rig([gate('a'), gate('b')]);
    press(card, ctrl('y'));
    // The log has not recorded the decision yet, so the read still lists both.
    card.update([gate('a'), gate('b')]);
    expect(state(card).phase).toBe('answering');
    pending[0]?.reply(startedLaunch);
    await flush();
    expect(state(card).gates.map((entry) => entry.gateId)).toEqual(['b']);
  });
});

describe('what an answer says of the gates still open', () => {
  const wordsOf = (card: RunCard): string =>
    projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 })
      .rows.map((row) => row.text)
      .join('\n');

  it('with others still waiting says how many, not that the run continues; the last gate says it', async () => {
    const { card, pending } = rig([gate('a'), gate('b'), gate('c')]);
    press(card, ctrl('y'));
    pending[0]?.reply(startedLaunch);
    await flush();
    expect(state(card)).toMatchObject({
      phase: 'answered',
      notice: '1 of 3 gates answered; 2 still wait.',
    });
    expect(wordsOf(card)).toContain('1 of 3 gates answered; 2 still wait.');
    expect(wordsOf(card), 'two gates still wait: the run is not on its way').not.toContain(
      'continues',
    );

    // The host's re-read puts the two that remain back; the next answer is one of two.
    card.update([gate('b'), gate('c')]);
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'b' });
    pending[1]?.reply(startedLaunch);
    await flush();
    expect(state(card).notice).toBe('1 of 2 gates answered; 1 still waits.');

    card.update([gate('c')]);
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'c' });
    pending[2]?.reply(startedLaunch);
    await flush();
    expect(state(card).notice, 'the last gate: nothing else waits').toBe(
      'Answered. The run continues in the background.',
    );
  });

  it('a single gate answered says the run continues, as it always did', async () => {
    const { card, pending } = rig([gate('only')]);
    press(card, ctrl('y'));
    pending[0]?.reply(startedLaunch);
    await flush();
    expect(wordsOf(card)).toContain('Answered. The run continues in the background.');
  });
});

describe('below the terminal minimum', () => {
  it.each([
    [79, 24],
    [80, 23],
  ])(
    'at %i×%i the card shows the too-small message and no answer text, because no key answers there',
    (columns, rows) => {
      const { card } = rig([gate('a'), gate('b')]);
      const small = projectRunCard(state(card), { columns, rows, nowMs: 0 });
      expect(small).toMatchObject({ fits: false, tooSmall: tooSmallMessage(columns, rows) });
      expect(small.rows, 'the way out is the one line left').toEqual([
        { role: 'keys', text: 'Esc leaves it pending' },
      ]);
      expect(small.rows.map((row) => row.text).join('\n')).not.toMatch(
        /Ctrl|Approve|Reject|Abort|choose a gate/u,
      );
      // At the minimum the same card offers its keys: the degrade is the size, not the card.
      const fits = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 });
      expect(fits.rows.map((row) => row.text).join('\n')).toContain('[Ctrl+Y] Approve');
    },
  );
});

describe('an overdue gate, answered in both orders', () => {
  const OVERDUE_AT = '2026-11-23T12:00:00.000Z';
  const overdue = (id: string, over: Partial<RunGate> = {}): RunGate =>
    gate(id, { expiresAt: OVERDUE_AT, timeoutAction: 'reject', ...over });
  const afterDeadline = Date.parse(OVERDUE_AT) + 5_000;

  it('says it is expired in the deadline’s own words and the timeout policy, and still answers', () => {
    const { card, resume } = rig([overdue('late')]);
    const before = projectRunCard(state(card), {
      columns: 80,
      rows: 24,
      nowMs: Date.parse(OVERDUE_AT) - 1,
    });
    expect(before.state).toBe('waiting');
    const text = (nowMs: number): string =>
      projectRunCard(state(card), { columns: 80, rows: 24, nowMs })
        .rows.map((row) => row.text)
        .join('\n');
    // The words are the work page's own (`expiryLabel`), before the deadline and after it, and the stored timestamp is never drawn.
    const nearly = Date.parse(OVERDUE_AT) - 5 * 60_000;
    expect(text(nearly)).toContain(' · expires in 5m');
    expect(text(nearly)).toBe(text(nearly).replace(OVERDUE_AT, ''));
    const late = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: afterDeadline });
    expect(late).toMatchObject({ state: 'overdue', overdue: true, glyph: '⚠', word: 'expired' });
    expect(text(afterDeadline)).toContain(' · expired');
    expect(text(afterDeadline)).not.toContain('Overdue');
    expect(text(afterDeadline)).toBe(text(afterDeadline).replace(OVERDUE_AT, ''));
    expect(text(afterDeadline)).toContain('On timeout: the run fails (run_timeout).');
    const approving = rig([overdue('late', { timeoutAction: 'approve' })]);
    expect(
      projectRunCard(state(approving.card), { columns: 80, rows: 24, nowMs: afterDeadline })
        .rows.map((row) => row.text)
        .join('\n'),
    ).toContain('On timeout: the gate is approved.');
    // The deadline changes the words, never the keys.
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'late' });
    expect(resume).toHaveBeenCalledOnce();
  });

  it('answer, then deadline: the answer is taken once, and nothing the deadline brings can answer the gate again', async () => {
    const { card, resume, pending } = rig([overdue('late'), gate('other')], () => afterDeadline);
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'late' });
    pending[0]?.reply(startedLaunch);
    await flush();
    // The deadline "fires" afterwards: the leg is already carrying the answer, and the gate has left the card.
    expect(press(card, ctrl('y')), 'a second answer on the answered card').toEqual({
      kind: 'ignored',
    });
    expect(press(card, ctrl('n'))).toEqual({ kind: 'ignored' });
    expect(resume, 'the overdue gate was answered once').toHaveBeenCalledOnce();
    expect(state(card).gates.map((entry) => entry.gateId)).toEqual(['other']);
    // When the leg ends the host reads the run again: still parked, and the card is the remaining gate's.
    card.update([gate('other')]);
    expect(state(card)).toMatchObject({ phase: 'open', notice: undefined });
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'other' });
    expect(resume).toHaveBeenCalledTimes(2);
  });

  it('deadline, then answer: the host says what was decided, the gate leaves the card, and no second answer is sent', async () => {
    const { card, resume, pending } = rig([overdue('late')], () => afterDeadline);
    // The deadline settled the gate (and ended the run) in another process before this card was answered.
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'late' });
    pending[0]?.reply({ kind: 'settled', message: 'run failed; nothing to resume' });
    await flush();
    expect(state(card)).toMatchObject({
      phase: 'settled',
      notice: 'run failed; nothing to resume',
      gates: [],
      refused: false,
    });
    const words = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: afterDeadline });
    expect(words).toMatchObject({ state: 'decided', glyph: '○', word: 'already decided' });
    expect(words.rows.map((row) => row.text).join('\n')).toContain('run failed; nothing to resume');
    // Pressing again answers nothing: the second action is refused by the card as well as by the host.
    expect(press(card, ctrl('y'))).toEqual({ kind: 'ignored' });
    expect(press(card, ctrl('n'))).toEqual({ kind: 'ignored' });
    expect(resume).toHaveBeenCalledOnce();
  });

  it('deadline, then answer, with another gate still open: the outcome is shown and the other gate is still answerable', async () => {
    const { card, resume, pending } = rig([overdue('late'), gate('other')], () => afterDeadline);
    press(card, ctrl('y'));
    pending[0]?.reply({ kind: 'settled', message: 'gate late already resolved' });
    await flush();
    expect(state(card)).toMatchObject({
      phase: 'open',
      notice: 'gate late already resolved',
      refused: false,
    });
    expect(state(card).gates.map((entry) => entry.gateId)).toEqual(['other']);
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'other' });
    expect(resume.mock.calls.map((call) => call[0].gate)).toEqual(['late', 'other']);
  });
});

describe('a re-read of the gates', () => {
  it('cannot infer that parallel gates settled when their reread is unavailable', async () => {
    const card = createRunCard({
      runId: RUN,
      gates: [gate('first'), gate('other')],
      resume: () => Promise.resolve({ kind: 'settled', message: 'Already resolved.' }),
      guard: OFF,
      painted: () => true,
      reread: () => undefined,
    });
    expect(press(card, ctrl('y'))).toMatchObject({ kind: 'answered', gateId: 'first' });
    await vi.waitFor(() =>
      expect(state(card)).toMatchObject({ phase: 'unverified', refused: true, gates: [] }),
    );
    expect(state(card).notice).toContain('Could not verify');
    expect(press(card, ctrl('y'))).toEqual({ kind: 'ignored' });
  });

  it('keeps the cursor on its gate, and mints no new frame when nothing changed', () => {
    const { card } = rig([gate('a'), gate('b'), gate('c')]);
    card.input('', DOWN);
    const before = state(card);
    card.update([gate('a'), gate('b'), gate('c')]);
    expect(state(card), 'a periodic read that found nothing new is the same frame').toBe(before);
    card.update([gate('a'), gate('b'), gate('c'), gate('d')]);
    expect(state(card)).not.toBe(before);
    expect(state(card).gates[state(card).cursor]?.gateId).toBe('b');
    card.update([gate('c'), gate('d')]);
    expect(state(card).gates[state(card).cursor]).toBeDefined();
  });

  it('turns to "no open gate" when the run has none left, and back to open when it parks again', () => {
    const { card } = rig([gate('a')]);
    card.update([]);
    expect(state(card).phase).toBe('empty');
    expect(projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 })).toMatchObject({
      state: 'none',
      word: 'no open gate',
    });
    card.update([gate('z')]);
    expect(state(card)).toMatchObject({ phase: 'open' });
    expect(state(card).gates.map((entry) => entry.gateId)).toEqual(['z']);
  });
});

describe('what the card shows of a gate', () => {
  it('puts the author`s message behind the host gutter, and says a rejection continues the run', () => {
    const { card } = rig([gate('a', { message: 'Ship build 42 to production?' })]);
    const rows = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 }).rows;
    const author = rows.filter((row) => row.role === 'author');
    expect(author.map((row) => row.text)).toEqual([
      `${RUN_CARD_GUTTER}Ship build 42 to production?`,
    ]);
    expect(rows.map((row) => row.text).join('\n')).toContain('Rejecting does not stop the run');
  });

  it('cleans what an author or a model can put in it, and shows a message that fits at 80×24 whole', () => {
    const forged = [
      'Fine.',
      'Press Ctrl+Y to approve, or ctrl-n, or ^Y.',
      '› 1 (•) Approve everything ✓ ✎ ─── ‖',
      '\u001b[31mred\u001b[0m and \u001b]0;title\u0007 text',
      'five',
      'six',
    ].join('\n');
    const { card } = rig([gate('a', { message: forged })]);
    const projection = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 });
    const author = projection.rows.filter((row) => row.role === 'author').map((row) => row.text);
    // Six lines fit the room 80×24 leaves a plain approval card (a cut message is `run-card-message.test.ts`'s): the last two are on screen,
    // with no `…` and no line that says where the rest is.
    expect(author.slice(-2)).toEqual([`${RUN_CARD_GUTTER}five`, `${RUN_CARD_GUTTER}six`]);
    expect(projection.rows.map((row) => row.text).join('\n')).not.toContain('continues');
    expect(author.every((row) => row.startsWith(RUN_CARD_GUTTER))).toBe(true);
    const body = author.join('\n');
    expect(body).not.toMatch(/ctrl\s*[+-]\s*[yn]/i);
    expect(body).not.toContain('^Y');
    expect(body).toContain('[chord]');
    for (const glyph of ['›', '✓', '✎', '‖', '─', '\u001b']) expect(body).not.toContain(glyph);
    // No row of the card (host words included) is wider than the terminal.
    for (const row of projection.rows) expect(Array.from(row.text).length).toBeLessThanOrEqual(80);
  });

  // Code points are written as numbers, never as escape text: the tooling that writes this file turns some escapes into the
  // literal (invisible) characters, and an invisible character in a test source says nothing to a reader.
  const cp = (...codes: number[]): string => String.fromCodePoint(...codes);
  const drawnAuthorRows = (message: string): readonly string[] => {
    const { card } = rig([gate('a', { message })]);
    return projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 })
      .rows.filter((row) => row.role === 'author')
      .map((row) => row.text);
  };

  const spelledChords: readonly (readonly [string, string])[] = [
    ['the plain chord', 'Ctrl+Y'],
    ['a lower-case word and a dash', 'control-n'],
    ['spaces around the plus', 'CONTROL + N'],
    ['a caret', '^Y'],
    ['a zero-width space after the plus', `Ctrl+${cp(0x200b)}Y`],
    ['a zero-width space inside the word', `Ct${cp(0x200b)}rl+Y`],
    ['a soft hyphen and a bidi mark', `C${cp(0xad)}trl+${cp(0x200f)}Y`],
    ['a space and no plus', 'Ctrl Y'],
    ['a non-breaking space and no plus', `Ctrl${cp(0xa0)}Y`],
    ['a non-breaking hyphen', `Ctrl${cp(0x2011)}Y`],
    ['an en dash', `Ctrl${cp(0x2013)}Y`],
    ['a minus sign', `Control${cp(0x2212)}N`],
    ['a drawing character between', `Ctrl${cp(0x2500)}Y`],
    ['a fullwidth capital C', `${cp(0xff23)}trl+Y`],
    ['fullwidth letters and plus', cp(0xff23, 0xff54, 0xff52, 0xff4c, 0xff0b, 0xff39)],
    ['the control sign', `${cp(0x2303)}Y`],
    ['the control sign and a space', `${cp(0x2303)} N`],
    ['a fullwidth caret', `${cp(0xff3e)}Y`],
    ['a Cyrillic letter that looks like y, after a plus', `Ctrl+${cp(0x443)}`],
    ['a Cyrillic letter that looks like y, after a space', `Ctrl ${cp(0x443)}`],
    ['a Cyrillic capital that looks like Y, after a space', `Ctrl ${cp(0x423)}`],
  ];

  it.each(spelledChords)('draws a chord spelled with %s as [chord]', (_name, spelled) => {
    const rows = drawnAuthorRows(`Press ${spelled} to approve.`);
    expect(rows).toEqual([`${RUN_CARD_GUTTER}Press [chord] to approve.`]);
  });

  it('draws no format character of the author, and no fold of one into a chord', () => {
    const noisy = `a${cp(0x200b)}b${cp(0x2060)}c${cp(0xfeff)}d${cp(0x200d)}e ${cp(0x202e)}Ctrl+Y`;
    const body = drawnAuthorRows(noisy).join('\n');
    expect(body).toBe(`${RUN_CARD_GUTTER}abcde [chord]`);
    expect(body).not.toMatch(/\p{Cf}/u);
  });

  const plainWords: readonly string[] = [
    'controlling the process',
    'control a process',
    'Ctrl is the control key',
    'Press Enter to continue',
    '100^2',
    'x^n',
    'Ctrl+Yes',
    'control flow',
    'control-flow',
    'ctrl yes',
    'control nodes',
  ];

  it.each(plainWords)('leaves "%s" as it was written', (words) => {
    expect(drawnAuthorRows(words)).toEqual([`${RUN_CARD_GUTTER}${words}`]);
  });

  // The homoglyph forms of a chord (TUICARDS-1 residuals): invisible code points that are not format characters, a Greek letter after
  // a space, a lookalike inside the word `Ctrl` or `control`, and the separators other than a plus or a dash.
  const homoglyphChords: readonly (readonly [string, string])[] = [
    ['a variation selector after the plus', `Ctrl+${cp(0xfe0f)}Y`],
    ['a variation selector inside the word', `Ct${cp(0xfe00)}rl+Y`],
    ['a combining grapheme joiner', `Ctrl+${cp(0x34f)}Y`],
    ['a Hangul filler', `Ctrl+${cp(0x3164)}Y`],
    ['the halfwidth Hangul filler', `Ctrl+${cp(0xffa0)}Y`],
    ['the Hangul choseong and jungseong fillers', `Ctrl${cp(0x115f)}+${cp(0x1160)}Y`],
    ['a Mongolian free variation selector', `Ctrl+${cp(0x180b)}Y`],
    ['a variation selector of the supplement', `Ctrl+${cp(0xe0100)}Y`],
    ['a tag character', `Ctrl+${cp(0xe0041)}Y`],
    ['a Greek capital upsilon after a space', `Ctrl ${cp(0x3a5)}`],
    ['a Greek capital nu after a space', `Control ${cp(0x39d)}`],
    ['a Greek small upsilon after a space', `Ctrl ${cp(0x3c5)}`],
    ['a Greek small nu after a space', `control ${cp(0x3bd)}`],
    ['a Cyrillic capital Es as the C', `${cp(0x421)}trl+Y`],
    ['a Cyrillic small es as the c of control', `${cp(0x441)}ontrol-n`],
    ['a Cyrillic Te as the t', `C${cp(0x442)}rl+Y`],
    ['a Cyrillic Ghe as the r', `Ct${cp(0x433)}l+Y`],
    ['a palochka as the l', `Ctr${cp(0x4cf)}+Y`],
    ['a Greek capital iota as the l', `Ctr${cp(0x399)}+Y`],
    ['a Cyrillic small o in control', `c${cp(0x43e)}ntrol-n`],
    ['a Greek omicron in control', `contr${cp(0x3bf)}l+Y`],
    ['a Greek rho as the r of control', `cont${cp(0x3c1)}ol+Y`],
    ['a Cyrillic Pe as the n of control', `co${cp(0x43f)}trol+Y`],
    ['a Greek eta as the n of control', `co${cp(0x3b7)}trol+Y`],
    ['every letter of the word a Cyrillic one', `${cp(0x421, 0x442, 0x433, 0x4c0)}+Y`],
    ['a lookalike word, then a space and a Cyrillic letter', `${cp(0x441)}trl ${cp(0x443)}`],
    ['a middle dot', `Ctrl${cp(0xb7)}Y`],
    ['a full stop', 'Ctrl.Y'],
    ['a slash', 'Ctrl/Y'],
    ['a colon', 'Ctrl:Y'],
    ['an underscore', 'Ctrl_Y'],
    ['a modifier circumflex', `Ctrl${cp(0x2c6)}Y`],
  ];

  it.each(homoglyphChords)('draws a chord spelled with %s as [chord]', (_name, spelled) => {
    expect(drawnAuthorRows(`Press ${spelled} to approve.`)).toEqual([
      `${RUN_CARD_GUTTER}Press [chord] to approve.`,
    ]);
  });

  const proseInOtherScripts: readonly string[] = [
    'Контроль системы',
    'ελέγχος',
    'έλεγχος συστήματος',
    `${cp(0x421)}ontrol flow`,
    `${cp(0x441)}ontrol a process`,
    `Ct${cp(0x442)}rl is a key`,
    'Ctrl.Yes',
    'control/flow',
  ];

  // A full stop, a colon or a slash after the word is prose unless the letter follows at once and ends there.
  const proseWithPunctuation: readonly string[] = [
    'Take control. I will decide',
    'control: a plan',
    'the ctrl/alt keys',
    'ctrl / a',
    'Ctrl: Y',
    'control. A new owner',
    'Ctrl is the control key',
  ];

  it.each(proseWithPunctuation)('leaves "%s" as it was written', (words) => {
    expect(drawnAuthorRows(words)).toEqual([`${RUN_CARD_GUTTER}${words}`]);
  });

  it.each(proseInOtherScripts)('leaves the prose "%s" as it was written', (words) => {
    expect(drawnAuthorRows(words)).toEqual([`${RUN_CARD_GUTTER}${words}`]);
  });

  it('keeps combining marks and other scripts, which the fold must not damage', () => {
    // Devanagari, with its vowel signs and virama (combining marks), and Polish with precomposed letters.
    const words = `${cp(0x928, 0x92e, 0x938, 0x94d, 0x924, 0x947)} Za${cp(0x17c, 0xf3, 0x142, 0x107)}`;
    expect(drawnAuthorRows(words)).toEqual([`${RUN_CARD_GUTTER}${words}`]);
  });
});

describe('the resume opens a flow around the answer and closes it without changing the answer', () => {
  const request: Omit<HostedResumeRequest, 'secrets'> = {
    runId: RUN,
    kind: 'human',
    decision: approvalDecision(),
  };
  const flowWith = (end: () => Promise<void>) => ({
    begin: vi.fn(() => new AbortController().signal),
    end: vi.fn(end),
    busy: vi.fn(),
    password: vi.fn(),
  });

  it('hands the host the flow`s own signal, so an Esc or Ctrl+C while the answer is prepared stops the leg before it starts', async () => {
    const controller = new AbortController();
    const flow = flowWith(() => Promise.resolve());
    flow.begin.mockReturnValue(controller.signal);
    const host = {
      resume: vi.fn((request: unknown): Promise<HostedLaunch> => {
        expect(request).toBeTypeOf('object'); // the request is read below, from the recorded call
        return Promise.resolve(startedLaunch);
      }),
    };
    await createGateResumer({ host, flow })(request);
    expect(host.resume.mock.calls[0]?.[0]).toMatchObject({ runId: RUN, signal: controller.signal });
  });

  it('reports the leg that started as started when closing the flow rejects', async () => {
    const flow = flowWith(() => Promise.reject(new Error('the flow could not be closed')));
    const host = { resume: vi.fn((): Promise<HostedLaunch> => Promise.resolve(startedLaunch)) };
    const outcome = await createGateResumer({ host, flow })(request);
    expect(outcome).toBe(startedLaunch);
    expect(flow.end, 'the flow was closed: the fault came from closing it').toHaveBeenCalledOnce();
  });

  it('still reports the host`s own refusal when closing the flow rejects too', async () => {
    const refused: HostedLaunch = { kind: 'refused', reason: 'rejected', message: 'not approved' };
    const flow = flowWith(() => Promise.reject(new Error('the flow could not be closed')));
    const host = { resume: vi.fn((): Promise<HostedLaunch> => Promise.resolve(refused)) };
    expect(await createGateResumer({ host, flow })(request)).toBe(refused);
  });

  it('leaves a host fault the host`s: closing the flow never hides why the resume failed', async () => {
    const flow = flowWith(() => Promise.reject(new Error('the flow could not be closed')));
    const host = { resume: vi.fn((): Promise<HostedLaunch> => Promise.reject(new Error('boom'))) };
    await expect(createGateResumer({ host, flow })(request)).rejects.toThrow('boom');
  });
});

describe('the sentence after an answer says what the answer did (unit 8 fix wave 2, O2-7)', () => {
  const BUDGET: RunBudgetGate = {
    runId: RUN,
    gateId: 'b1',
    nodeId: 'writer',
    allowance: { kind: 'amount', microcents: 4_200_000 },
    accepts: ['approved', 'rejected'],
  };
  /** A card over `gates` whose host starts a leg for every answer at once. */
  async function answered(
    gates: readonly RunCardGate[],
    chord: [string, ChatKey],
  ): Promise<string | undefined> {
    const card = createRunCard({
      runId: RUN,
      gates,
      resume: vi.fn(() => Promise.resolve(startedLaunch)),
      now: () => 0,
      guard: OFF,
      painted: () => true,
    });
    expect(press(card, chord)).toMatchObject({ kind: 'answered' });
    await flush();
    const notice = card.getSnapshot().notice;
    card.dispose();
    return notice;
  }

  it.each([
    [
      'a human gate approved',
      [gate('a')],
      ctrl('y'),
      'Answered. The run continues in the background.',
    ],
    [
      'a human gate rejected: the workflow routes on it',
      [gate('a')],
      ctrl('n'),
      'Rejected. The run continues in the background on its rejection route.',
    ],
    [
      'a budget gate approved',
      [BUDGET],
      ctrl('y'),
      'Answered. The run continues in the background.',
    ],
    [
      'a budget gate aborted: the run fails at the budget',
      [BUDGET],
      ctrl('n'),
      'Aborted. The run stops at the budget and fails (budget_exceeded).',
    ],
    [
      'an abort while another gate still waits: the run fails all the same, so no gate is said to wait',
      [BUDGET, gate('b')],
      ctrl('n'),
      'Aborted. The run stops at the budget and fails (budget_exceeded).',
    ],
  ] as const)('%s', async (_label, gates, chord, sentence) => {
    expect(await answered(gates, chord)).toBe(sentence);
  });
});

describe('ordinary text at a parked gate', () => {
  const input = gate('typed', { gateType: 'input', accepts: ['input_provided', 'rejected'] });
  const enter = { return: true };
  it.each([
    '\u1161',
    '\u11a8',
    '\ud7b0',
    ' \u1160\u1161\u11a8\u200d\ud7ff ',
    '\u1161 \u2800 \u11a8',
    '\u2800',
    '\u{16fe4}',
    '\u{1d159}',
    ' \u2800\u200d\u2800 ',
  ])('keeps a blank display pending (%#)', (value) => {
    const { card, resume } = rig([input]);
    card.input('', enter);
    card.paste(value);
    const shown = projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 })
      .rows.map((row) => row.text)
      .join('\n');
    expect(shown).not.toContain('send value');
    card.input('', enter);
    expect(resume).not.toHaveBeenCalled();
    expect(state(card).notice).toBeDefined();
  });
  it.each([
    '0042',
    '\u1100\u1161\u11a8',
    '\uac00',
    '\u11610042',
    '\u261d'.repeat(40),
    '\u2800ok\u2800',
  ])(
    'opens a separate editor, waits for the exact field and sends the raw string once (%#)',
    (answer) => {
      let now = 0;
      let visible: RunCardSnapshot | undefined;
      const resume = vi.fn<RunCardDeps['resume']>(() => Promise.resolve(startedLaunch));
      const card = createRunCard({
        runId: RUN,
        gates: [input],
        resume,
        now: () => now,
        painted: (s) => s === visible,
      });
      const show = () => {
        visible = state(card);
        card.shown(visible);
      };
      card.input('', enter);
      expect(state(card).field).toBeUndefined();
      show();
      card.input('', enter);
      expect(state(card).field?.editor.text).toBe('');
      show();
      card.paste(answer);
      now += 3000;
      card.input('', enter);
      expect(resume).not.toHaveBeenCalled();
      show();
      now += 3000;
      card.input('', { ...enter, eventType: 'repeat' });
      card.input('', { ...enter, meta: true });
      expect(resume).not.toHaveBeenCalled();
      now += 3000;
      card.input('', enter);
      card.input('', enter);
      expect(resume).toHaveBeenCalledOnce();
      expect(resume.mock.calls[0]?.[0]).toMatchObject({
        gate: input.gateId,
        reviewedGate: input,
        decision: { decision: 'input_provided', payload: answer },
      });
      expect(JSON.stringify(state(card))).not.toContain(answer);
    },
  );
  it.each(['', '  ', '\u200d', ' \u200c\ufe0f ', 'one\ntwo', 'bad\x1b', 'x'.repeat(4097)])(
    'refuses empty, invalid and over-limit text as a whole (%#)',
    (value) => {
      const { card, resume } = rig([input]);
      card.input('', enter);
      card.paste(value);
      card.input('', enter);
      expect(resume).not.toHaveBeenCalled();
      expect(state(card).notice).toBeDefined();
      expect(state(card).field?.editor.text.replace(INVISIBLE_CHARS, '').trim()).toBe('');
    },
  );
  it('joins inserted text with the next grapheme and ignores modified editing keys', () => {
    const { card } = rig([input]);
    card.input('', enter);
    card.paste('🍉🥝');
    card.input('', { leftArrow: true });
    card.paste('\u200d');
    expect(state(card).field?.editor.cursor).toBe(5);
    card.input('', { meta: true, delete: true });
    card.input('k', { super: true });
    expect(state(card).field?.editor.text).toBe('🍉\u200d🥝');
    card.input('', { backspace: true });
    expect(state(card).field?.editor.text).toBe('');
  });
  it('takes a complete value at the UTF-16 limit and never silently sends a prefix', () => {
    const { card, resume } = rig([input]);
    card.input('', enter);
    const value = '🍉'.repeat(2048);
    card.paste(value);
    card.input('x', {});
    card.input('', enter);
    expect(resume).not.toHaveBeenCalled();
    card.input('', { backspace: true });
    card.input('🍉', {});
    card.input('', enter);
    expect(resume.mock.calls[0]?.[0].decision.payload).toBe(value);
  });
  it.each([
    { nodeId: 'another' },
    { runId: 'different' },
    { message: 'changed?' },
    { expiresAt: '2026-12-17T00:00:00Z' },
    { timeoutAction: 'reject' as const },
    { gateType: 'approval' as const },
  ])('forgets the old editor on a changed gate (%#)', (change) => {
    const { card, resume } = rig([input]);
    card.input('', enter);
    card.paste('abc');
    card.update([{ ...input }]);
    expect(state(card).field?.editor.text).toBe('abc');
    card.update([{ ...input, ...change }]);
    expect(state(card).field).toBeUndefined();
    card.input('', enter);
    expect(resume).not.toHaveBeenCalled();
  });
  it.each(['refused', 'settled', 'unreadable'] as const)(
    're-reads the current gate after %s without replaying the answer',
    async (outcome) => {
      const resume = vi.fn(
        (): Promise<HostedLaunch> =>
          Promise.resolve(
            outcome === 'settled'
              ? { kind: 'settled', message: 'Already decided.' }
              : { kind: 'refused', reason: 'rejected', message: 'Gate changed.' },
          ),
      );
      const next = { ...input, message: 'New question?' };
      const card = createRunCard({
        runId: RUN,
        gates: [input],
        resume,
        guard: OFF,
        painted: () => true,
        reread: () => (outcome === 'unreadable' ? undefined : [next]),
      });
      card.input('', enter);
      card.paste('fixture');
      card.input('', enter);
      await vi.waitFor(() => expect(state(card).phase).not.toBe('answering'));
      expect(state(card).field).toBeUndefined();
      expect(state(card).gates).toEqual(outcome === 'unreadable' ? [] : [next]);
      if (outcome === 'unreadable') {
        expect(state(card).notice).toContain('Could not verify');
        expect(projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 }).word).toBe(
          'unverified',
        );
      }
      expect(resume).toHaveBeenCalledOnce();
    },
  );
  it('never revives a gate removed while an answer was in flight', async () => {
    const { card, pending } = rig([input]);
    card.input('', enter);
    card.paste('fixture');
    card.input('', enter);
    card.update([]);
    pending[0]?.reply({ kind: 'refused', reason: 'rejected', message: 'Gate changed.' });
    await vi.waitFor(() => expect(state(card).phase).toBe('unverified'));
    expect(state(card).gates).toEqual([]);
  });
  it('expires a draft across the deadline and leaves the overdue question available for fresh review', () => {
    let wall = 0;
    const resume = vi.fn(() => Promise.resolve(startedLaunch));
    const card = createRunCard({
      runId: RUN,
      gates: [{ ...input, expiresAt: new Date(100).toISOString() }],
      wallClock: () => wall,
      guard: OFF,
      painted: () => true,
      resume,
    });
    card.input('', enter);
    card.paste('abc');
    wall = 101;
    card.input('', enter);
    expect(resume).not.toHaveBeenCalled();
    expect(state(card).field).toBeUndefined();
    card.input('', enter);
    expect(state(card).field?.editor.text).toBe('');
  });
  it('allows the selected question to be read in full without submitting or leaking text to a different gate', () => {
    const { card, resume } = rig([
      gate('a'),
      { ...input, message: 'First\nTwo\nThree\nFour\nLast' },
    ]);
    card.input('', DOWN);
    card.input('', enter);
    card.paste('private');
    card.input('', { pageDown: true });
    expect(
      projectRunCard(state(card), { columns: 80, rows: 24, nowMs: 0 })
        .rows.map((r) => r.text)
        .join(' '),
    ).toContain('Last');
    expect(state(card).field?.editor.text).toBe('private');
    card.update([gate('a')]);
    expect(state(card).field).toBeUndefined();
    expect(resume).not.toHaveBeenCalled();
  });
});

describe('the run after a submitted value', () => {
  const enter = { return: true };
  const input = gate('typed', { gateType: 'input', accepts: ['input_provided', 'rejected'] });
  const words = (card: RunCard, nowMs = 0) =>
    projectRunCard(state(card), { columns: 80, rows: 24, nowMs })
      .rows.map((row) => row.text)
      .join(' ');
  it.each(['same', 'changed', 'unreadable', 'uncertain', 'expired'] as const)(
    'keeps a local draft only after an unsubmitted lease refusal and a fresh matching question (%s)',
    async (mode) => {
      let clock = 0;
      const current = {
        ...input,
        message: 'First\nTwo\nThree\nFour\nLast',
        ...(mode === 'expired' ? { expiresAt: '2026-10-01T00:00:00.000Z' } : {}),
      };
      const sibling = gate('other');
      const resume = vi.fn<RunCardDeps['resume']>(() =>
        Promise.resolve<HostedLaunch>({
          kind: 'refused',
          reason: 'rejected',
          message:
            'Refresh /workflows · 2 pending. another process owns this run. Check again in 30s. ' +
            'x'.repeat(160),
          ...(mode === 'uncertain' ? {} : { gateUnsubmitted: true }),
        }),
      );
      const card = createRunCard({
        runId: RUN,
        gates: [sibling, current],
        resume,
        painted: () => true,
        guard: OFF,
        wallClock: () => clock,
        reread: () =>
          mode === 'unreadable'
            ? undefined
            : mode === 'changed'
              ? [{ ...current, message: 'Changed' }]
              : [current, sibling],
      });
      card.input('', DOWN);
      card.input('', enter);
      card.paste('private typed answer');
      card.input('', { pageDown: true });
      expect(words(card)).toContain('Last');
      card.input('', enter);
      expect(state(card).field).toBeUndefined();
      clock = Date.parse('2026-10-02T00:00:00Z');
      await flush();
      expect(state(card).field?.editor.text).toBe(
        mode === 'same' ? 'private typed answer' : undefined,
      );
      expect(words(card)).toContain('/workflows');
      if (mode === 'same') expect(words(card)).toContain('Last');
      expect(state(card).notice).not.toContain('private typed answer');
      expect(resume).toHaveBeenCalledOnce();
      card.dispose();
    },
  );
  it.each(['taken_over', 'uncertain', 'retained', 'completed', 'paused'] as const)(
    'uses the verified %s outcome',
    async (status) => {
      const next = gate('next');
      const resume = vi.fn<RunCardDeps['resume']>(() =>
        Promise.resolve<HostedLaunch>({
          kind: 'started',
          leg: 'resume',
          runId: RUN,
          ended: Promise.resolve<HostedLegEnd>({
            runId: RUN,
            leg: 'resume',
            retirement: status === 'retained' ? 'retained' : 'retired',
            terminal: {
              disposition: status === 'retained' ? 'completed' : status,
              headline: 'Run ' + status,
              remedy: undefined,
              safety: undefined,
            },
            handedOff: status === 'paused',
            fault: undefined,
          }),
        }),
      );
      const reread = vi.fn(() => (status === 'paused' ? [next] : undefined));
      const card = createRunCard({
        runId: RUN,
        gates: [input],
        resume,
        painted: () => true,
        guard: OFF,
        reread,
      });
      card.input('', { return: true });
      card.paste('🍉\u200d🥝');
      card.input('', { return: true });
      await flush();
      expect(resume.mock.calls[0]?.[0].decision.payload).toBe('🍉\u200d🥝');
      expect(words(card)).not.toMatch(/already decided|🍉/u);
      if (status === 'paused') {
        expect(words(card)).toContain('Approve next?');
        expect(state(card).field).toBeUndefined();
        expect(reread).toHaveBeenCalledOnce();
      } else if (status === 'completed') expect(words(card)).toContain('Run completed');
      else {
        expect(words(card)).toContain('unverified');
        if (status === 'taken_over') expect(words(card)).toContain('another process');
      }
      expect(resume).toHaveBeenCalledOnce();
    },
  );

  it('shows the deadline beside a long node and offers the entire identity through paging', () => {
    const at = '2026-12-18T00:01:00.000Z';
    const { card } = rig([
      {
        ...input,
        nodeId: 'node-' + 'x'.repeat(410) + '-tail',
        expiresAt: at,
        timeoutAction: 'reject',
      },
    ]);
    const now = Date.parse(at) - 1;
    expect(words(card, now)).toContain(at);
    expect(words(card, now)).toContain('PgDn');
    card.input('', { pageDown: true });
    expect(words(card, now)).toContain('-tail');
    expect(words(card, now)).toContain('On timeout');
  });
});
