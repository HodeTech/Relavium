/**
 * Remember is retired in every mode (OD-U9-38, ADR-0174): no command card offers `Ctrl+O` and none accepts it. The key is a FOREIGN key on
 * a card — it answers nothing, opens no question, confirms none and counts as typing for the answer after it — and no legend, warning or
 * question the card draws names it. What stays is proved here too, beside it: a command card's session answer (`Ctrl+G`, then Enter) and
 * its verify kind are still two-step answers, so the retirement left the other grants as they were.
 *
 * Three layers, each one the way a person could meet the key: the review model (`reviewAnswerKey`, `reduceToolReviewKey`), the legends and
 * warnings the card and its full view draw, and the chat store the REPL hosts the card in.
 */
import type { ToolApprovalRequest, ToolPreview } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CommandCardFacts } from '../../chat/command-facts.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';
import {
  acknowledgeToolReview,
  initialToolReview,
  isAffirmativeReviewKey,
  reduceToolReviewKey,
  reviewAnswerKey,
  toolReviewPage,
  APPROVAL_CONFIRM_MAX_MS,
  APPROVAL_CONFIRM_MIN_MS,
  APPROVAL_TYPEAHEAD_MS,
  type ToolReviewState,
} from './tool-review-model.js';
import {
  cardKeyLegend,
  cardKeyRows,
  cardWarnings,
  commandFactRows,
  type CardKeyInput,
} from './tool-review-card.js';
import { createReviewDocument } from './tool-review-projection.js';
import { fullAnswerLegend } from './tool-review-screen.js';

const CTRL = { ctrl: true } as const;

const REQUEST: ToolApprovalRequest = {
  toolId: 'run_command',
  action: 'process',
  preview: { command: 'npm test' },
  unredactedPreview: { command: 'npm test' },
  argv: ['npm', 'test'],
  commandAdmitted: false,
};
const PREVIEW: ToolPreview = {
  kind: 'operation',
  target: 'npm test',
  fields: [
    { name: '', value: 'npm' },
    { name: '', value: 'test' },
  ],
};
const FACTS = (offers: CommandCardFacts['offers']): CommandCardFacts => ({
  standing: 'not-pre-approved',
  runsCode: false,
  protectedPath: false,
  cwd: '/work/project',
  offers,
});
/** The three shapes of offer a command card has left: the session answer, the verify kind, and Once only. */
const OFFERS: Readonly<Record<string, CommandCardFacts['offers']>> = {
  'a session-answer card': { session: true },
  'a verify-kind card': { session: false, kind: 'verify' },
  'a once-only card': { session: false },
};
const OFFER_CASES = Object.entries(OFFERS);

// ── the model ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('the review model gives Ctrl+O no meaning on a command card', () => {
  /** A command review whose frame has been acknowledged: every approving answer is unlocked, so a key that does nothing here does nothing by choice. */
  function answerable(offers: CommandCardFacts['offers'], screen: 'card' | 'full' = 'card') {
    const base = {
      ...initialToolReview('approval', 'call', createReviewDocument(PREVIEW), FACTS(offers)),
      screen,
    };
    const page = toolReviewPage(base, 80, 24);
    return {
      state: page === undefined ? base : acknowledgeToolReview(base, page),
      page,
    };
  }
  const press = (
    at: ReturnType<typeof answerable>,
    input: string,
    key: Parameters<typeof reduceToolReviewKey>[2],
  ) => reduceToolReviewKey(at.state, input, key, true, at.page, true, 0);

  it('is no answer: `Ctrl+O` is not one of the keys that answer a card', () => {
    expect(reviewAnswerKey('o', CTRL)).toBeUndefined();
    // The answers that are left, so a "nothing answers" reading of the table cannot pass.
    expect(['y', 'g', 'n', 'r'].map((input) => reviewAnswerKey(input, CTRL))).toEqual([
      'allow',
      'always',
      'deny',
      'reason',
    ]);
  });

  it.each(OFFER_CASES)('changes nothing on %s, on the card or its full view', (_what, offers) => {
    for (const screen of ['card', 'full'] as const) {
      const at = answerable(offers, screen);
      // The controls: this very state approves with the answers that remain, so the `none` below is the key's, not the state's.
      expect(press(at, 'y', CTRL), `${screen}: Ctrl+Y`).toEqual({ kind: 'approve', scope: 'once' });
      if (offers.session || offers.kind !== undefined)
        expect(press(at, 'g', CTRL), `${screen}: Ctrl+G`).toEqual({
          kind: 'approve',
          scope: offers.kind === 'verify' ? 'kind' : 'always',
        });
      expect(press(at, 'o', CTRL), `${screen}: Ctrl+O`).toEqual({ kind: 'none' });
    }
  });

  it.each(OFFER_CASES)('is a foreign key, not an affirmative one, on %s', (_what, offers) => {
    for (const screen of ['card', 'full'] as const) {
      const { state } = answerable(offers, screen);
      expect(isAffirmativeReviewKey(state, 'o', CTRL), screen).toBe(false);
      expect(isAffirmativeReviewKey(state, 'y', CTRL), `${screen}: Ctrl+Y still is`).toBe(true);
    }
  });

  it('is nothing on a card that is not a command’s either', () => {
    const base = initialToolReview('approval', 'call', createReviewDocument(PREVIEW));
    const page = toolReviewPage(base, 80, 24);
    const state: ToolReviewState = page === undefined ? base : acknowledgeToolReview(base, page);
    expect(reduceToolReviewKey(state, 'o', CTRL, true, page, true, 0)).toEqual({ kind: 'none' });
    expect(isAffirmativeReviewKey(state, 'o', CTRL)).toBe(false);
  });
});

// ── the legends and the warnings ──────────────────────────────────────────────────────────────────────────────────────────────────────
describe('no legend, question or warning a command card draws names Ctrl+O or remembering', () => {
  const NAMES_IT = /ctrl\+o|remember/iu;

  /** Every shape of the card's key input that a command can reach: each offer, locked or open, unread or inspected, asking or not, at each width. */
  function* inputs(): Generator<CardKeyInput> {
    for (const kind of [undefined, 'verify'] as const)
      for (const inspected of [true, false])
        for (const cacheable of [true, false])
          for (const confirmAlways of [true, false])
            for (const locked of [true, false])
              for (const columns of [undefined, 78, 120])
                yield {
                  inspected,
                  cacheable,
                  scope: 'run_command calls',
                  command: true,
                  confirmAlways,
                  locked,
                  ...(kind === undefined ? {} : { kind }),
                  ...(columns === undefined ? {} : { columns }),
                };
  }

  it('the card’s two key rows say nothing of it in any state a command card can be in', () => {
    let seen = 0;
    for (const input of inputs()) {
      for (const row of cardKeyRows(input))
        expect(row, JSON.stringify(input)).not.toMatch(NAMES_IT);
      seen += 1;
    }
    expect(seen, 'the sweep covered every shape').toBe(2 * 2 * 2 * 2 * 2 * 3);
  });

  it('the full view’s answer rows say nothing of it either', () => {
    for (const input of inputs())
      for (const row of fullAnswerLegend(input))
        expect(row.text, JSON.stringify(input)).not.toMatch(NAMES_IT);
  });

  it('the grants row of an open command card names Allow once and the session answer, and nothing past them', () => {
    const [grants] = cardKeyLegend({
      inspected: true,
      cacheable: true,
      scope: 'run_command calls',
      command: true,
    });
    expect(grants.text).toBe('[Ctrl+Y] Allow once · [Ctrl+G] Review access for this chat');
  });

  it('the warnings name no remembering, with every row on screen or not, for a code carrier, a protected path and a verify command', () => {
    const document = createReviewDocument(PREVIEW);
    for (const offers of [
      { session: true },
      { session: false, kind: 'verify' as const },
      { session: false },
    ]) {
      for (const change of [
        {},
        { runsCode: true },
        { protectedPath: true },
        { commandClass: 'C1' as const },
        { commandClass: 'C3' as const },
        { standing: 'allowlisted' as const },
      ]) {
        const commandFacts: CommandCardFacts = { ...FACTS(offers), ...change };
        for (const linesNotShown of [0, 3]) {
          const rows = cardWarnings({
            document,
            shortenedTarget: false,
            targetHiddenBytes: 0,
            inspected: true,
            changesNotShown: 0,
            linesNotShown,
            columns: 400,
            commandFacts,
          });
          for (const row of rows) expect(row, JSON.stringify(commandFacts)).not.toMatch(NAMES_IT);
        }
        for (const compact of [false, true])
          for (const row of commandFactRows(commandFacts, 78, compact))
            expect(row, JSON.stringify(commandFacts)).not.toMatch(NAMES_IT);
      }
    }
  });
});

// ── the store ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('the chat store treats Ctrl+O at a command card as a foreign key', () => {
  const START = Date.parse('2026-12-03T10:00:00.000Z');
  let origin = 0;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    vi.setSystemTime(START);
    origin = performance.now();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const at = (ms: number): void => {
    const delta = origin + ms - performance.now();
    if (delta < -1e-6) throw new Error('the clock cannot run backwards');
    vi.advanceTimersByTime(Math.max(0, delta));
  };
  const flush = async (): Promise<void> => {
    await Promise.resolve();
  };

  function rig(facts: CommandCardFacts | undefined) {
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const answers: unknown[] = [];
    void store
      .requestApproval(
        REQUEST,
        facts !== undefined && (facts.offers.session || facts.offers.kind !== undefined),
        undefined,
        { callId: 'call', preview: PREVIEW },
        facts,
      )
      .then((answer) => answers.push(answer));
    // The host flushes a frame for every review object the store publishes (a refusal note replaces it) and the frame it flushed is the one
    // that counts as visible: `show` is that flush.
    let shown: unknown;
    store.bindReviewVisibility(() => shown !== undefined && store.getSnapshot().review === shown);
    const show = (): void => {
      const current = store.getSnapshot().review;
      if (current === undefined) return;
      shown = current;
      store.acknowledgeReviewFrame(current, toolReviewPage(current, 80, 24));
    };
    if (store.getSnapshot().review === undefined) throw new Error('the card did not open');
    show();
    return {
      store,
      answers,
      show,
      chord: (letter: string) => String(store.handleReviewInput(letter, { ctrl: true })),
      enter: () => String(store.handleReviewInput('', { return: true })),
      key: (input: string) => String(store.handleReviewInput(input, {})),
      pending: () => store.getSnapshot().approval !== undefined,
      snapshot: () => store.getSnapshot(),
    };
  }

  const STORE_CASES = [
    ...OFFER_CASES.map(([what, offers]) => [what, FACTS(offers)] as const),
    ['a card that is not a command’s', undefined] as const,
  ];

  it.each(STORE_CASES)(
    'on %s Ctrl+O asks nothing, and an Enter after it grants nothing',
    async (_what, facts) => {
      const r = rig(facts);
      at(1000);
      expect(r.chord('o'), 'the key is consumed, never composer text').toBe('handled');
      expect(r.snapshot().alwaysConfirm, 'no question opened').toBe(false);
      expect(r.pending()).toBe(true);
      // An Enter inside the confirm window: it would grant had Ctrl+O asked a question.
      at(1000 + APPROVAL_CONFIRM_MIN_MS);
      r.enter();
      await flush();
      expect(r.answers).toEqual([]);
      expect(r.pending(), 'the card is still waiting for the person').toBe(true);
    },
  );

  it.each(STORE_CASES)(
    'on %s Ctrl+O counts as typing: a Ctrl+Y so soon after it is refused, and a deliberate one later allows once',
    async (_what, facts) => {
      const r = rig(facts);
      at(1000);
      r.chord('o');
      at(1000 + APPROVAL_TYPEAHEAD_MS - 100); // inside the typeahead window of the stray key
      r.chord('y');
      await flush();
      expect(
        r.answers,
        'Ctrl+Y so soon after a stray key is refused, as after any foreign key',
      ).toEqual([]);
      r.show(); // the refusal note replaced the review; the host flushes the new frame
      at(1000 + APPROVAL_TYPEAHEAD_MS - 100 + APPROVAL_TYPEAHEAD_MS + 100);
      r.chord('y');
      await flush();
      expect(r.answers).toEqual([{ outcome: 'approve', scope: 'once' }]);
    },
  );

  it('Ctrl+O while the session question waits ends it instead of confirming it, and the Enter after it grants nothing', async () => {
    const r = rig(FACTS({ session: true }));
    at(1000);
    r.chord('g');
    expect(r.snapshot().alwaysConfirm, 'the session question is open').toBe(true);
    at(1000 + APPROVAL_CONFIRM_MIN_MS - 200);
    expect(r.chord('o')).toBe('handled');
    expect(r.snapshot().alwaysConfirm, 'Ctrl+O cancelled it and asked nothing in its place').toBe(
      false,
    );
    // Late enough that an Enter would confirm a question ASKED AGAIN by the interrupting key, so this fails if it asked again.
    at(1000 + APPROVAL_CONFIRM_MIN_MS - 200 + APPROVAL_CONFIRM_MIN_MS + 100);
    r.enter();
    await flush();
    expect(r.answers).toEqual([]);
    expect(r.pending()).toBe(true);
  });

  it('Ctrl+Y still allows a command once, and Ctrl+G then Enter in the window is still its session answer', async () => {
    const once = rig(FACTS({ session: true }));
    at(1000);
    once.chord('y');
    await flush();
    expect(once.answers).toEqual([{ outcome: 'approve', scope: 'once' }]);

    origin = performance.now();
    const session = rig(FACTS({ session: true }));
    at(1000);
    session.chord('g');
    session.show();
    expect(session.snapshot().alwaysConfirm).toBe(true);
    expect(session.answers, 'the first press only asks').toEqual([]);
    at(1000 + APPROVAL_CONFIRM_MIN_MS);
    session.enter();
    await flush();
    expect(session.answers).toEqual([{ outcome: 'approve', scope: 'always' }]);
    expect(session.snapshot().alwaysConfirm).toBe(false);
  });

  it('Ctrl+G on a verify command is still the two-step kind answer, and an Enter outside the window grants nothing', async () => {
    const kind = rig(FACTS({ session: false, kind: 'verify' }));
    at(1000);
    kind.chord('g');
    kind.show();
    expect(kind.snapshot().alwaysConfirm).toBe(true);
    at(1000 + APPROVAL_CONFIRM_MIN_MS);
    kind.enter();
    await flush();
    expect(kind.answers).toEqual([{ outcome: 'approve', scope: 'kind' }]);

    for (const gap of [APPROVAL_CONFIRM_MIN_MS - 100, APPROVAL_CONFIRM_MAX_MS + 100]) {
      origin = performance.now();
      const late = rig(FACTS({ session: false, kind: 'verify' }));
      at(1000);
      late.chord('g');
      late.show();
      at(1000 + gap);
      late.enter();
      await flush();
      expect(late.answers, `an Enter ${String(gap)} ms after the chord`).toEqual([]);
      expect(late.pending()).toBe(true);
    }
  });
});
