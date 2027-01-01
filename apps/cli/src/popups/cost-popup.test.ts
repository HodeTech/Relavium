/**
 * The `/cost` popup's words and steps ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §10; MVP-11 step 4b): the report is the notice's facts in the notice's words (one source, `costParts`), what is held and when the control
 * is offered, the confirmation line and the result.
 */
import { LEGACY_COST_SENTINEL } from '@relavium/db';
import { describe, expect, it } from 'vitest';

import { costNotice, costParts } from '../chat/repl-info.js';
import { CLI_ERROR_POLICY, CliError, type CliErrorCode } from '../process/cli-error.js';
import { displayWidth } from '../render/tui/viewport.js';
import {
  COST_STEP,
  costControls,
  costReportLines,
  receiptReportLines,
  costReportContent,
  costSpec,
  heldMicrocents,
  NOTHING_HELD,
  RELEASE_FAILED,
  releasable,
  releaseContent,
  releaseDoneContent,
  releaseFailedContent,
  releasedAmount,
  releaseRefusedText,
  TURN_IN_FLIGHT,
  TURN_IN_FLIGHT_NOTICE,
  HELD_CHANGED_NOTICE,
  turnInFlightContent,
} from './cost-popup.js';
import { costReadFailedContent } from './cost-session.js';
import { openFrame, railOf } from './popup-reducer.js';
import type { ChordRefusal } from './popup-host.js';
import { POPUP_NOTICE_MAX_COLUMNS } from './geometry.js';
import { POPUP_TEXT_COLUMNS, wrapPopupText } from './popup-text.js';
import { COMPLETE, costReading, costRow } from './report.test-support.js';
import type { CostReading } from './report-port.js';

/** What the notice says of a reading: the same call the host's text path makes. */
const noticeOf = (reading: CostReading): string =>
  costNotice(reading.totalCostMicrocents, reading.rows, {
    ...(reading.coverage === undefined ? {} : { coverage: reading.coverage }),
    ...(reading.models === undefined ? {} : { models: reading.models }),
    ...(reading.governor === undefined
      ? {}
      : { durabilityBroken: reading.governor.durabilityBroken }),
  });

const READINGS: Readonly<Record<string, CostReading>> = {
  nothing: costReading(0, undefined, []),
  held: costReading(450),
  twoModels: costReading(0, undefined, [
    costRow({ model: 'claude-opus-4-8', costMicrocents: 7500, callCount: 3 }),
    costRow({ model: 'claude-sonnet-4-6', costMicrocents: 2500, callCount: 1 }),
  ]),
  legacy: costReading(0, undefined, [
    costRow({ model: LEGACY_COST_SENTINEL, isLegacy: true, costMicrocents: 4200, callCount: 0 }),
    costRow({ model: 'claude-opus-4-8', costMicrocents: 6000, callCount: 3, unpricedCalls: 1 }),
  ]),
  broken: costReading(450, { microcents: 450, durabilityBroken: true }),
  usageOnly: {
    ...costReading(0, undefined, [costRow({ model: 'a-model', costMicrocents: 500 })]),
    models: [
      { model: 'a-model', coverage: COMPLETE },
      {
        model: 'usage-only',
        coverage: { unverified: false, pendingInvocations: 1, unknownCalls: 2 },
      },
    ],
  },
};

describe('the interactive cost overview', () => {
  const limits = { chatCost: 0, warnOnly: false, strict: false, worker: { tokens: 0, cost: 0 } };
  const example = (activeBudgets = limits): CostReading => ({
    ...costReading(0, undefined, [
      costRow({
        model: 'deepseek-v4-pro',
        inputTokens: 18539,
        outputTokens: 6491,
        cacheReadTokens: 87040,
        costMicrocents: 2700280,
        callCount: 5,
      }),
    ]),
    totalCostMicrocents: 2700280,
    presentation: { budget: { kind: 'off' }, activeBudgets },
  });
  it('separates usage, model, context and limits without four inactive rows', () => {
    const report = costReportContent(example());
    if (report.kind !== 'report') throw new Error('Expected report');
    expect(report.lines.slice(0, 3)).toEqual([
      '112,070 tokens · Est. $0.0270028',
      '18,539 net input · 6,491 output',
      '87,040 cache read · 0 cache write',
    ]);
    expect(report.lines).toContain('Chat and workers · Token and cost limits off');
    expect(report.lines).toContain('Models');
    expect(report.lines).toContain('Context');
    expect(report.lines).toContain('Budgets');
    expect(report.lines.join(' ')).toContain(
      'deepseek-v4-pro  (5 calls, 112,070 tokens)  Est. $0.0270028',
    );
    for (const line of report.lines)
      expect(displayWidth(line)).toBeLessThanOrEqual(POPUP_TEXT_COLUMNS);
  });
  it('never groups away strict pricing or an active limit', () => {
    for (const budgets of [
      { ...limits, strict: true },
      { ...limits, warnOnly: true, chatCost: 75000 },
      { ...limits, worker: { tokens: 999, cost: 10 } },
    ]) {
      const words = costReportLines(example(budgets)).join(' ');
      expect(words).not.toContain('Token and cost limits off');
      expect(words).toContain(
        budgets.strict ? 'strict pricing' : budgets.warnOnly ? 'warn only' : '999 per worker',
      );
    }
  });
});
describe('the report preserves the notice’s usage, coverage and estimates', () => {
  it.each(Object.entries(READINGS))(
    '%s: at full width and the popup floor, no figure, qualifier or model is lost',
    (_name, reading) => {
      const notice = noticeOf(reading);
      const expected = notice
        .split('\n')
        .filter(
          (line) => !line.startsWith('Your provider') && !line.startsWith('Check your provider'),
        );
      const words = (text: string) =>
        text.replaceAll(' output · ', ' output ').split(/\s+/u).filter(Boolean);
      for (const width of [1000, POPUP_TEXT_COLUMNS]) {
        const report = costReportContent(reading, width);
        for (const line of report.lines)
          expect(displayWidth(line), line).toBeLessThanOrEqual(width);
        const body = report.lines
          .slice(0, -1)
          .filter((_, i) => report.emphasis.get(i) !== 'section');
        expect(words(body.join(' '))).toEqual(words(expected.join(' ')));
        expect(report.lines.at(-1)).toContain('billing');
        expect(report.lines.at(-1)?.includes('Rates may vary')).toBe(
          notice.includes('different rates'),
        );
      }
    },
  );

  it.each([{ unknownCalls: 1 }, { pendingInvocations: 1 }, { unverified: true }])(
    'shows missing usage coverage and a live hold in receipt review %o',
    (state) => {
      const reading = costReading();
      const body = receiptReportLines({
        ...reading,
        coverage: { ...COMPLETE, ...state },
        presentation: { ...reading.presentation, receipts: [] },
        governor: { microcents: 7, durabilityBroken: false, routeHeldMicrocents: 7 },
      }).join(' ');
      expect(body).toContain('Usage unresolved');
      expect(body).toContain('live hold');
      expect(body).not.toContain('No open USD');
    },
  );

  it('a row wider than the popup continues under itself, and every continuation is indented', () => {
    const lines = costReportLines(READINGS['legacy'] ?? costReading());
    const continued = lines.filter((line) => line.startsWith('    ') && !line.startsWith('     '));
    expect(continued.length).toBeGreaterThan(0);
    expect(lines).toContain('Cache: no cache tokens recorded');
    const firstRow = lines.findIndex((line) => line.startsWith('  Est. '));
    expect(firstRow).toBeGreaterThan(0);
    for (const line of lines.slice(firstRow, lines.indexOf('Context')))
      expect(line.startsWith('  ')).toBe(true);
  });
});

describe('what is held, and when the release is offered', () => {
  it('is the larger of the rows’ estimates and the live governor’s, in micro-cents', () => {
    expect(heldMicrocents(costReading(0, undefined, []))).toBe(0);
    expect(heldMicrocents(costReading(450))).toBe(450);
    // Two rows add up.
    expect(
      heldMicrocents(
        costReading(0, undefined, [
          costRow({ model: 'a', conservativeMicrocents: 100 }),
          costRow({ model: 'b', conservativeMicrocents: 250 }),
        ]),
      ),
    ).toBe(350);
    // The governor holds what the record could not write.
    expect(heldMicrocents(costReading(0, { microcents: 700, durabilityBroken: true }, []))).toBe(
      700,
    );
    expect(heldMicrocents(costReading(450, { microcents: 100 }))).toBe(450);
  });

  it('offers the release for a held estimate and for nothing else: a record known not to be durable, with nothing held, has nothing to release', () => {
    expect(releasable(costReading(0, undefined, []))).toBe(false);
    expect(costControls(costReading(0, undefined, []))).toEqual([{ key: 'c', verb: 'copy' }]);
    expect(releasable(costReading(450))).toBe(true);
    expect(costControls(costReading(450))).toEqual([
      { key: 'r', verb: 'release held estimates' },
      { key: 'c', verb: 'copy' },
    ]);
    // The warning is a fact of the report's text; with nothing held `[r]` would only lead to "nothing to release".
    const broken = costReading(0, { microcents: 0, durabilityBroken: true }, []);
    expect(releasable(broken)).toBe(false);
    expect(costControls(broken)).toEqual([{ key: 'c', verb: 'copy' }]);
    expect(costReportLines(broken).join(' ')).toContain('could not be written durably');
    expect(releasable(costReading(0, { microcents: 0, durabilityBroken: false }, []))).toBe(false);
    // Held in the governor alone (the record could not be written) it is offered, whether or not the record is known broken.
    expect(releasable(costReading(0, { microcents: 700, durabilityBroken: true }, []))).toBe(true);
    expect(releasable(costReading(0, { microcents: 700, durabilityBroken: false }, []))).toBe(true);
  });
});

describe('the confirmation line and the result', () => {
  it('the line names the amount in its exact notation, what changes and that it cannot be undone', () => {
    const content = releaseContent(costReading(450));
    if (content.kind !== 'report') throw new Error('a line');
    const text = content.lines.join(' ').replaceAll(/\s+/gu, ' ');
    expect(text).toContain('This lifts about $0.0000045 of estimated-but-unconfirmed spend');
    expect(text).toContain('from this session’s cap, so later turns can spend that much more.');
    expect(text.endsWith('It cannot be undone.')).toBe(true);
    // What the line does and the sentence that it cannot be undone are two paragraphs: one blank row between them.
    const at = content.lines.indexOf('It cannot be undone.');
    expect(at).toBeGreaterThan(1);
    expect(content.lines[at - 1]).toBe('');
    expect(content.lines.slice(0, at - 1).every((line) => line !== '')).toBe(true);
    // The amount is never rounded down: 1,999,999 micro-cents is $0.01999999, not $0.0200.
    const odd = releaseContent(costReading(1_999_999));
    expect(odd.kind === 'report' && odd.lines.join(' ')).toContain('$0.01999999');
  });

  it('with nothing held the step is an empty state, which takes no chord', () => {
    expect(releaseContent(costReading(0, undefined, [])).kind).toBe('empty');
  });

  it('a held figure that is not a positive number is nothing held: no line is drawn that its own answer could never release (the line exists exactly where `[r]` is offered)', () => {
    for (const microcents of [Number.NaN, -1, 0]) {
      const reading = costReading(0, { microcents, durabilityBroken: false }, []);
      expect(releasable(reading), String(microcents)).toBe(false);
      expect(releaseContent(reading).kind, String(microcents)).toBe('empty');
    }
    expect(releaseContent(costReading(450)).kind).toBe('report');
  });

  it('the result says what was released and the total read again; the larger half is the amount', () => {
    expect(releasedAmount({ durable: 450, live: 450 })).toBe(450);
    expect(releasedAmount({ durable: 0, live: 700 })).toBe(700);
    expect(releasedAmount({ durable: 300, live: undefined })).toBe(300);
    // The durable half is the larger one as often as the live half is: whichever is larger is the amount, whether the other is smaller or zero.
    expect(releasedAmount({ durable: 5000, live: 1000 })).toBe(5000);
    expect(releasedAmount({ durable: 5000, live: 0 })).toBe(5000);
    expect(releasedAmount({ durable: 1000, live: 5000 })).toBe(5000);
    expect(releasedAmount({ durable: 0, live: undefined })).toBe(0);
    // Money cleared from the durable record alone is a release, never "nothing was held".
    const durableOnly = releaseDoneContent({ durable: 5_000_000, live: 0 }, undefined);
    expect(durableOnly.kind === 'report' && durableOnly.lines[0]).toBe(
      'Released ~$0.0500 back to the cap.',
    );
    const done = releaseDoneContent({ durable: 450, live: 450 }, costReading(0, undefined, []));
    if (done.kind !== 'report') throw new Error('a report');
    expect(done.lines[0]).toBe('Released ~$0.0000045 back to the cap.');
    expect(done.lines.join('\n')).toContain('Est. $0.0001');
    const zero = releaseDoneContent({ durable: 0, live: undefined }, undefined);
    expect(zero.kind === 'report' && zero.lines[0]).toBe(
      'Nothing was held against the cap, so nothing was released.',
    );
  });
});

describe('the spec', () => {
  it('has the report, a chord step that holds its answer, and a final result; a typed release opens on the line', () => {
    const spec = costSpec('chat', false);
    expect(spec.title).toBe('Usage & cost');
    expect(spec.steps.map((step) => step.name)).toEqual(['Cost', 'Release', 'Done', 'Receipts']);
    expect(spec.steps[COST_STEP.receipts]?.back).toBe(COST_STEP.cost);
    expect(costSpec('chat', false, true).initialStep).toBe(COST_STEP.receipts);
    expect(spec.steps[COST_STEP.release]).toMatchObject({
      holds: 'chord',
      chord: { verb: 'release' },
      back: COST_STEP.cost,
    });
    expect(spec.steps[COST_STEP.done]).toMatchObject({ final: true, enter: 'close' });
    expect(spec.initialStep).toBe(COST_STEP.cost);
    expect(costSpec('chat', true).initialStep).toBe(COST_STEP.release);
    // The report is not offered a control before its reading says something is held.
    expect(spec.steps[COST_STEP.cost]?.controls).toBeUndefined();
    // The copy outlasts the release and the scroll hint on a short legend row.
    expect(spec.steps[COST_STEP.cost]?.legendKeep).toEqual(['c', 'r', 'v']);
  });
});

describe('the total wraps like every other line (the notice’s words, the popup’s width)', () => {
  it('wraps every estimate with its amount while retaining incomplete coverage', () => {
    const reading = { ...costReading(), coverage: { ...COMPLETE, unknownCalls: 1 } };
    for (const width of [12, 25, 30, 45, 60]) {
      const lines = costReportLines(reading, width);
      const amounts = lines.filter((line) => line.includes('$'));
      expect(amounts).toHaveLength(2);
      for (const amount of amounts)
        expect(amount).toContain(width === 12 ? '$0.00012' : 'Est. $0.00012');
      expect(lines.join(' ').replaceAll(/\s+/gu, ' ').split('Est. $0.00012')).toHaveLength(3);
      expect(lines.join(' ').replaceAll(/\s+/gu, ' ')).toContain('usage unknown for 1 call');
    }
  });
  it('a total wider than the popup continues on the next line and no word is lost', () => {
    const reading: CostReading = {
      ...costReading(0, undefined, []),
      coverage: { unverified: true, pendingInvocations: 12, unknownCalls: 34 },
    };
    const total = costParts(reading.totalCostMicrocents, reading.rows, {
      ...(reading.coverage === undefined ? {} : { coverage: reading.coverage }),
    }).total;
    // The precondition: this total is wider than the popup, so a report that did not wrap it would draw it cut.
    expect(displayWidth(total)).toBeGreaterThan(POPUP_TEXT_COLUMNS);
    const lines = costReportLines(reading);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines)
      expect(displayWidth(line), line).toBeLessThanOrEqual(POPUP_TEXT_COLUMNS);
    expect(lines.join(' ').replaceAll(/\s+/gu, ' ')).toContain(total);
  });
});

describe('the rail follows the path (rail: path)', () => {
  const names = (onRelease: boolean, step?: number) => {
    const frame = openFrame(costSpec('chat', onRelease), 1);
    return railOf({ ...frame, stepIndex: step ?? frame.stepIndex });
  };

  it('names only the steps from the first to the current one: the report alone, then the report and the line, then all three', () => {
    expect(names(false).names).toEqual(['Cost']);
    expect(names(true)).toMatchObject({ names: ['Cost', 'Release'], index: 1 });
    expect(names(false, COST_STEP.done)).toMatchObject({
      names: ['Cost', 'Release', 'Done'],
      index: 2,
    });
    expect(costSpec('chat', false).rail).toBe('path');
  });

  it('a typed /cost --release opens on its line and never says it went through the report: the step before it is not marked done', () => {
    // The frame's own visited steps: opened on the line, the report was never on screen (the host's rail rule, `railOf`).
    expect(names(true).done).toEqual([false, false]);
  });
});

describe('every text the popup composes fits the popup at the 80-column floor', () => {
  const REASONS: Readonly<Record<ChordRefusal, true>> = {
    unseen: true,
    early: true,
    expired: true,
    typed: true,
    cut: true,
  };

  /** The room a line has: the popup's text columns, and two fewer where the frame puts a glyph in front of it (an error’s first line). */
  const ROOM = POPUP_TEXT_COLUMNS;

  it.each([
    ['TURN_IN_FLIGHT', TURN_IN_FLIGHT],
    ['RELEASE_FAILED', RELEASE_FAILED],
  ])('%s: each of its two lines fits, with room for the glyph of an error', (_name, texts) => {
    expect(displayWidth(texts.what)).toBeLessThanOrEqual(ROOM - 2);
    expect(displayWidth(texts.next)).toBeLessThanOrEqual(ROOM);
  });

  it('with nothing held the step says why there is nothing to release once, in these words, wrapped whole', () => {
    // Pinned by literal, not by the constant: the sentence is the product's, and it says the reason in one sentence and not twice.
    expect(NOTHING_HELD).toEqual({
      what: 'Nothing is held against this session’s cap, so there is nothing to release.',
      next: 'A release lifts estimated spend that no turn has confirmed.',
    });
    expect(releaseContent(costReading(0, undefined, []))).toEqual({
      kind: 'empty',
      ...NOTHING_HELD,
    });
    // The sentence is wider than a row, and the popup wraps it whole: no row of it is cut, and the words rejoin.
    const rows = wrapPopupText(NOTHING_HELD.what);
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(displayWidth(row)).toBeLessThanOrEqual(ROOM);
    expect(rows.join(' ')).toBe(NOTHING_HELD.what);
    expect(displayWidth(NOTHING_HELD.next)).toBeLessThanOrEqual(ROOM);
  });

  it('the empty, in-flight and failed contents carry exactly those lines, and none of them says what the legend already says', () => {
    expect(releaseContent(costReading(0, undefined, []))).toEqual({
      kind: 'empty',
      ...NOTHING_HELD,
    });
    expect(turnInFlightContent()).toEqual({ kind: 'empty', ...TURN_IN_FLIGHT });
    expect(releaseFailedContent()).toEqual({ kind: 'error', ...RELEASE_FAILED });
    for (const texts of [NOTHING_HELD, TURN_IN_FLIGHT, RELEASE_FAILED])
      expect(`${texts.what} ${texts.next}`).not.toMatch(/\bEsc\b/u);
  });

  it('the read failure names the code and fits whatever the code is', () => {
    const isCode = (code: string): code is CliErrorCode => code in CLI_ERROR_POLICY;
    const codes = Object.keys(CLI_ERROR_POLICY).filter(isCode);
    expect(codes.length).toBeGreaterThan(5);
    for (const code of codes) {
      const content = costReadFailedContent(new CliError(code, 'x'));
      expect(content.what, code).toContain(code);
      expect(displayWidth(content.what), code).toBeLessThanOrEqual(ROOM - 2);
      expect(displayWidth(content.next)).toBeLessThanOrEqual(ROOM);
    }
    expect(displayWidth(costReadFailedContent(new Error('x')).what)).toBeLessThanOrEqual(ROOM - 2);
  });

  it('every notification fits the legend row, and says that nothing was released and why', () => {
    expect(displayWidth(TURN_IN_FLIGHT_NOTICE)).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
    // The answer found another amount held than the line named: nothing released, what is held now is in the report, `[r]` asks about it. Pinned by literal.
    expect(HELD_CHANGED_NOTICE).toBe('Nothing released: the amount changed. [r] asks again.');
    expect(displayWidth(HELD_CHANGED_NOTICE)).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
    for (const reason of Object.keys(REASONS) as ChordRefusal[]) {
      const text = releaseRefusedText(reason);
      expect(displayWidth(text), reason).toBeLessThanOrEqual(POPUP_NOTICE_MAX_COLUMNS);
      expect(text, reason).toMatch(/^Nothing released: /u);
    }
  });

  it.each([
    ['unseen', 'Nothing released: too soon. [r] asks again.'],
    ['early', 'Nothing released: too soon. [r] asks again.'],
    ['expired', 'Nothing released: time ran out. [r] asks again.'],
    ['typed', 'Nothing released: a key was typed. [r] asks again.'],
    ['cut', 'Nothing released: the line was cut. [r] asks again.'],
  ] as const satisfies readonly (readonly [ChordRefusal, string])[])(
    'a refused answer (%s) says why, that nothing changed and what asks again, in these words',
    (reason, words) => {
      expect(releaseRefusedText(reason)).toBe(words);
    },
  );
});

it('shows direct contributions under a root total, preserves nested positions and qualifies incomplete calls', () => {
  const row = {
    childRunId: 'internal-session',
    workerId: 'work-first',
    depth: 1,
    assignments: 1,
    calls: 1,
    hasChildren: true,
    inputTokens: 7,
    outputTokens: 3,
    cacheReadTokens: 4,
    cacheWriteTokens: 2,
    costMicrocents: 5000000,
    unpricedCalls: 0,
    unknownCalls: 0,
    pendingInvocations: 0,
  };
  const workerUsage = {
    more: true,
    rows: [
      row,
      {
        ...row,
        depth: 2,
        workerId: 'work-inner',
        hasChildren: false,
        costMicrocents: 0,
        pendingInvocations: 1,
        unknownCalls: 1,
        unpricedCalls: 1,
      },
      { ...row, workerId: 'bad\u001b[31m', hasChildren: false },
    ],
  };
  const reading = { ...costReading(0), presentation: { workerUsage } };
  const notice = costNotice(reading.totalCostMicrocents, reading.rows, { workerUsage });
  for (const words of [
    notice,
    costReportLines(reading, 38).join(' '),
    costReportLines(reading, 68).join(' '),
  ]) {
    const text = words.replace(/\s+/gu, ' ');
    expect(text).toContain('direct usage already included in the total');
    expect(text).toContain('1 work-first');
    expect(text).toContain('1.1 work-inner');
    expect(text).toContain('Amount incomplete · 16 tokens · 1 unpriced · 1 unknown · 1 pending');
    expect(text).toContain('2 reference unavailable');
    expect(text).toContain('Showing the first 200 workers');
    expect(text).not.toMatch(/internal-session|bad/u);
    expect(text).not.toContain('\u001b');
  }
});
