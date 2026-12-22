import { exitRow } from './legend-row.js';
/**
 * The `ask_user` card's PURE projection: state in, rows out
 * ([ADR-0132](../../../../../docs/decisions/0132-the-model-can-ask-the-user-a-structured-question.md) §2–§3). Ink-free, so the
 * guarantee the ADR rests on — the worst admissible call fits the twelve-row card at 80×24 — is a unit test over this
 * function, not a hope about a layout engine.
 *
 * A question tab's body is at most nine rows: progress/header (1) + question (≤ 2) + options (≤ 4) + the host's own-answer row
 * (1) + the highlighted row's description or hint (1). The Review tab is shorter (a title, one row per question, a hint). Every
 * model-authored line is HARD-wrapped by display width (never word-wrapped, because word wrapping can spend a third row on 150
 * bytes), so an over-long unbroken word is broken, not cut — and every row of model text sits behind the host's gutter `│ `.
 */

import { ASK_USER_BOUNDS } from '@relavium/core';

import {
  firstUnanswered,
  opensOwnField,
  ownTextOf,
  currentEntry,
  currentQuestion,
  hasReview,
  isAnswered,
  isReview,
  type QuestionCardState,
  type QuestionEntry,
} from './question-card-model.js';
import {
  exitKey,
  fitLegend,
  type LegendExit,
  type LegendRender,
  type LegendItem,
  type OptionalItem,
  legendSeparator,
  legend,
  legendItems,
} from './legend.js';
import { blankHostMarks, glyph, plainFormInForce } from './glyphs.js';
import { fieldEditorView, fieldFits } from './field-line.js';
import { escapeScreenText, screenText } from './screen-text.js';
import { sheetRule } from './sheet-frame.js';
import { displayWidth, fitColumns, measuredClusters } from './viewport.js';

/** The most body rows the card ever draws (twelve minus the rule and the two key rows). */
export const QUESTION_CARD_MAX_BODY_ROWS = 9;

export type QuestionRowTone =
  | 'header'
  | 'question'
  | 'option'
  | 'chosen'
  | 'highlight'
  | 'own'
  | 'description'
  | 'hint'
  | 'field'
  | 'pending';

export interface QuestionCardRow {
  readonly text: string;
  readonly tone: QuestionRowTone;
}

export interface QuestionCardView {
  readonly reviewPages?: number;
  readonly rule: string;
  readonly body: readonly QuestionCardRow[];
  /** Always two rows: the answer keys, then the stop keys. */
  readonly keys: readonly [string, string];
  readonly keyRows: readonly LegendRender[];
}

const ruleLabel = () =>
  `Question from the agent${legendSeparator(plainFormInForce())}not an approval`;
const cutMark = (width = 3) => (plainFormInForce() ? '...'.slice(0, width) : '…');
const OWN_DESCRIPTION = 'Type to edit. Answers are sent to the model when you submit.';
/** `Esc` and `Ctrl+C` both stop the turn: the key that leaves says so, and what it does. */
export const QUESTION_STOP: LegendExit = exitKey.decide('stops the turn', ['Esc', 'Ctrl+C']);
/** With the own-answer field open `Esc` closes it first (ADR-0115 §3), so only `Ctrl+C` is the stop key there. */
const FIELD_STOP_KEY: LegendItem = { keys: 'Ctrl+C', verb: 'stops the turn', role: 'warn' };
const FIELD_EXIT: LegendExit = exitKey.close();
/**
 * Said only where a write needs no card (`accept-edits`, `auto`): there an answer is the person's only lever and it is not a
 * veto — nothing in the card otherwise tells them the agent may still act (ADR-0132 §6).
 */
const GUIDE_NOTE: LegendItem = { text: 'an answer is guidance, not a veto' };
/**
 * The host's gutter. EVERY row of model-authored text (the header, the question, the highlighted description) starts with it, and
 * the glyph is refused inside model text, so column 0 of a wrapped line belongs to the renderer: a forged option row can neither
 * begin at the start of the header or of the question nor at any later wrap boundary (the header was drawn at column 0 until a
 * lookalike of the host's cursor row there, `˃ 1 (∗)`, was shown to pass for it). Host text (hints, the own-row note) is NOT
 * behind it, so the gutter means "the agent wrote this", and the tab strip that follows the header on its row is the one host
 * text beside it.
 */
const gutter = () => (plainFormInForce() ? '| ' : '│ ');
const arrow = () => (plainFormInForce() ? ' -> ' : ' → ');
const ASCII_LINE = /^[\x20-\x7e]*$/u;

/**
 * The heavy rule that opens the card (ADR-0147 §1), fixed host text the model cannot touch, with the wait clock on its right (`clock`, the host's
 * display value; empty: none). As wide as the thin rule it replaced, so the card's rows do not move; the label survives word for word.
 */
export function questionRule(columns: number, clock = ''): string {
  return sheetRule(ruleLabel(), clock, Math.max(1, columns - 1)).text;
}

/**
 * The columns an option row spends before its label: the cursor, its number, the radio or the box (three columns in every form), and the spaces
 * between (`› 1 (•) `). One digit: a question has at most four options (`ASK_USER_BOUNDS.optionsPerQuestion`).
 */
const OPTION_PREFIX_COLUMNS = 8;

/**
 * The ASCII characters of the card's own shapes (the radio's parentheses, the plain form's `>`; what `blankHostShapes` in `glyphs.ts` would blank): written
 * as tokens where labels are escaped. The host's glyphs need no entry: none is a letter, a digit or ASCII in either form, so
 * {@link escapeScreenText} writes every one of them as a token already (a test scans every code point for it).
 */
const isHostMark = (character: string): boolean =>
  character === '(' || character === ')' || character === '>';

/** `text` cut to `room` columns keeping its start AND its end (`…` between): where two cut forms are alike at the start, they differ at the end. */
function middleCut(text: string, room: number): string {
  if (displayWidth(text) <= room) return text;
  const cut = cutMark(room);
  const left = Math.max(0, Math.floor((room - cut.length) / 2));
  const right = Math.max(0, room - cut.length - left);
  return `${fitColumns(text, left, 'start', room)}${cut}${fitColumns(text, right, 'end', room)}`;
}

/**
 * What the person decides on, the labels of a question's options or the headers of a call's questions, as the card draws them (MVP-11 unit 9,
 * review rounds 3 and 4, R3S-4, R4-S-3): through the screen's filter before the card lays them out, and the host's marks blanked. The filter drops
 * and rewrites, the blanking turns the card's own glyphs and shapes into spaces, and the row cuts a long label at `room` columns, so two labels the
 * core admits as different can DRAW alike (`Ok` and `Ok🏽`, `A●B` and `A B`, `☝` and `☝️`, two labels alike up to the cut); a label can draw
 * empty (`🏽`). Judged on the form as DRAWN AND CUT: when any two of the set would draw alike, or one would draw empty, every one of them is
 * written ONE-TO-ONE instead ({@link escapeScreenText} with the card's glyphs and shapes as tokens too), and if two of those are still alike at the
 * cut they are cut in the middle, keeping their ends. A set with no such pair draws as every other row does: an escape only where it decides
 * something. What holds: no two labels of the set draw alike at the start or at the end of what the row shows; two long labels that differ
 * only in a middle the row cannot show are not told apart (a residual, recorded).
 */
function decisionTexts(texts: readonly string[], room: number): readonly string[] {
  const alike = (forms: readonly string[]): boolean =>
    forms.some((form, index) => {
      const first = forms.indexOf(form);
      return first !== index && texts[first] !== texts[index];
    });
  const drawn = texts.map((text) => blankHostMarks(screenText(text)));
  if (!alike(drawn.map((text) => head(text, room))) && drawn.every((text) => text.trim() !== ''))
    return drawn;
  const escaped = texts.map((text) => escapeScreenText(text, isHostMark));
  return alike(escaped.map((text) => head(text, room)))
    ? escaped.map((text) => middleCut(text, room))
    : escaped;
}

/** The drawn labels of `question`'s options in a card `width` wide ({@link decisionTexts}; the room an option row leaves its label). */
const drawnLabels = (
  question: { readonly options: readonly { readonly label: string }[] },
  width: number,
): readonly string[] =>
  decisionTexts(
    question.options.map((option) => option.label),
    Math.max(1, width - OPTION_PREFIX_COLUMNS),
  );

/** The drawn headers of a call's questions in a card `width` wide ({@link decisionTexts}; the room the header row leaves). */
const drawnHeaders = (state: QuestionCardState, width: number): readonly string[] =>
  decisionTexts(
    state.request.questions.map((question) => question.header),
    Math.max(1, width - displayWidth(gutter())),
  );

/** The question and a description (prose): through the screen's filter before the card lays it out (review round 3, R3S-1); the host's marks blanked. */
const proseText = (text: string): string => blankHostMarks(screenText(text));

/**
 * Hard-wrap `text` to rows of at most `width` display columns, breaking at a grapheme boundary. A wide grapheme that does
 * not fit the room left on a row starts the next row (that row is then one column short — never wider than `width`).
 */
export function hardWrap(text: string, width: number): string[] {
  const limit = Math.max(1, width);
  if (ASCII_LINE.test(text)) {
    // Printable ASCII is one column per code unit: slice, no segmentation.
    const rows: string[] = [];
    for (let at = 0; at < text.length; at += limit) rows.push(text.slice(at, at + limit));
    return rows.length === 0 ? [''] : rows;
  }
  const rows: string[] = [];
  let row = '';
  let used = 0;
  for (const { segment, width: cells } of measuredClusters(text)) {
    if (used + cells > limit && row.length > 0) {
      rows.push(row);
      row = '';
      used = 0;
    }
    row += segment;
    used += cells;
  }
  if (row.length > 0 || rows.length === 0) rows.push(row);
  return rows;
}

/** The LAST `width` columns of `text` (the end of a long own-text line, so the cursor stays visible), with a leading ellipsis. */
function tail(text: string, width: number): string {
  if (displayWidth(text) <= width) return text;
  const cut = cutMark(width - 1);
  return `${cut}${fitColumns(text, width - cut.length, 'end')}`;
}

/** The first `width` columns of `text`, with a trailing ellipsis when it was cut. */
function head(text: string, width: number): string {
  if (displayWidth(text) <= width) return text;
  const cut = cutMark(width);
  return `${fitColumns(text, width - cut.length)}${cut}`;
}

function mark(multiSelect: boolean, chosen: boolean): string {
  if (multiSelect) return chosen ? '[x]' : '[ ]';
  return chosen ? `(${glyph('bullet')})` : '( )';
}

/**
 * The tab strip: one dot per question (filled once answered) and the Review tab. The dot on screen is bracketed, but in the plain form
 * it is drawn `<o>` and `<+>`, not `[o]` and `[+]`: a letter in brackets is a key under the legend's grammar, and `o` really types into the
 * own-answer field (ADR-0145 §3).
 */
function tabs(state: QuestionCardState): string {
  const plain = plainFormInForce();
  const dots = state.request.questions.map((_, index) => {
    const dot = glyph(isAnswered(state, index) ? 'answered' : 'pending');
    if (state.index !== index) return dot;
    return plain ? `<${dot}>` : `[${dot}]`;
  });
  return `${dots.join(' ')}${legendSeparator(plain)}${isReview(state) ? '[Review]' : 'Review'}`;
}

function answerTone(focused: boolean, chosen: boolean, base: 'own' | 'option'): QuestionRowTone {
  if (focused) return 'highlight';
  return chosen ? 'chosen' : base;
}

function optionRow(
  state: QuestionCardState,
  entry: QuestionEntry,
  index: number,
  width: number,
): QuestionCardRow {
  const question = currentQuestion(state);
  const option = question.options[index];
  const chosen = entry.ticked.includes(index);
  const focused = !state.skipFocused && entry.highlight === index;
  const cursor = focused ? glyph('selection') : ' ';
  const prefix = `${cursor} ${String(index + 1)} ${mark(question.multiSelect, chosen)} `;
  const label = option === undefined ? '' : (drawnLabels(question, width)[index] ?? '');
  // one row: a label the escapes made wider than the row is cut with an ellipsis, never silently
  const text = head(`${prefix}${label}`, width);
  return { text, tone: answerTone(focused, chosen, 'option') };
}

/** An own answer can contain a single grapheme wider than a row. Keep the
 * answer intact and display code points that can wrap even in that case. */
function wideAnswerTokens(text: string): string | undefined {
  if (fieldFits(text) && fieldEditorView({ text, cursor: text.length }).text === text)
    return undefined;
  return escapeScreenText(
    text,
    (character) => !ASCII_LINE.test(character) || isHostMark(character),
  );
}

function ownRow(state: QuestionCardState, entry: QuestionEntry, width: number): QuestionCardRow {
  const question = currentQuestion(state);
  const index = question.options.length;
  const focused = !state.skipFocused && entry.highlight === index;
  const cursor = focused ? glyph('selection') : ' ';
  const chosen = entry.own !== undefined;
  const prefix = `${cursor}   ${mark(question.multiSelect, chosen)} ${glyph('pencil')} `;
  const room = Math.max(1, width - displayWidth(prefix));
  if (state.field !== undefined) {
    const counter =
      [...state.field.text].length >= 400
        ? ` ${String([...state.field.text].length)}/${String(ASK_USER_BOUNDS.ownTextCodePoints)}`
        : '';
    const typed = tail(
      `${wideAnswerTokens(state.field.text) ?? state.field.text}${glyph('caret')}`,
      Math.max(1, room - displayWidth(counter)),
    );
    return { text: `${prefix}${typed}${counter}`, tone: 'field' };
  }
  const label =
    entry.own === undefined
      ? `Type your own answer${cutMark()}`
      : (wideAnswerTokens(entry.own) ?? entry.own);
  return {
    text: `${prefix}${head(label, room)}`,
    tone: answerTone(focused, chosen, 'own'),
  };
}

/** What a question's answer reads as on the Review tab: the chosen labels, then the person's own text in quotes. */
function summaryOf(
  state: QuestionCardState,
  index: number,
  width: number,
  ownTokens: string | undefined,
): string {
  const question = state.request.questions[index];
  const entry = state.entries[index];
  if (question === undefined || entry === undefined) return '';
  const drawn = drawnLabels(question, width);
  // Keep option numbers when labels could read as multiple choices or as typed text.
  const numbered = drawn.some(
    (label) => label.includes('“') || (question.multiSelect && label.includes(',')),
  );
  const labels = [...entry.ticked]
    .sort((a, b) => a - b)
    .flatMap((optionIndex) => {
      const label = drawn[optionIndex];
      if (label === undefined) return [];
      return [numbered ? String(optionIndex + 1) + '. ' + label : label];
    });
  if (entry.own !== undefined) labels.push(`“${ownTokens ?? entry.own}”`);
  return labels.join(', ');
}

/**
 * The first key row: the keys that answer, the optional ones dropped (the lowest priority first) when they do not fit, and the whole row
 * cut with an ellipsis only when the essentials alone are too wide. The stop keys are on the second row, so the room this row has is the
 * width, not the width less the exit's.
 */
function answerRow(
  essentials: readonly LegendItem[],
  optional: readonly OptionalItem[],
  width: number,
): LegendRender {
  const exitRoom =
    legendSeparator(plainFormInForce()).length + displayWidth(legend([], QUESTION_STOP));
  const kept = fitLegend(
    essentials,
    optional,
    QUESTION_STOP,
    width + exitRoom,
    displayWidth,
    plainFormInForce(),
  );
  return legendItems(kept, plainFormInForce());
}

function keyRows(
  state: QuestionCardState,
  columns: number,
  guideNote: boolean,
  pages = 0,
): readonly [LegendRender, LegendRender] {
  const width = columns - 2;
  const several = hasReview(state);
  const skip: LegendItem = { keys: 'Ctrl+S', verb: 'skip all' };
  const questions: LegendItem = { keys: '←/→', verb: 'questions' };
  const tab = { keys: 'Tab', verb: `skip${cutMark()}` };
  if (state.skipFocused)
    return [
      answerRow(
        [
          { keys: 'Enter', verb: 'skip all questions' },
          { keys: 'Tab', verb: 'back' },
        ],
        [],
        width,
      ),
      stopRow(state, guideNote, width),
    ];
  let first: LegendRender;
  if (isReview(state)) {
    const missing = firstUnanswered(state);
    const verb = missing === undefined ? 'send answers' : 'fix question ' + String(missing + 1);
    const review = pages > 0 ? [{ keys: '↑/↓', verb: 'full text' }] : [];
    first = answerRow(
      [{ keys: 'Enter', verb }, ...review, { keys: '←', verb: 'questions' }, tab],
      [{ item: skip, priority: 1 }],
      width,
    );
  } else {
    const entryHints = () => {
      const question = currentQuestion(state);
      const entry = currentEntry(state);
      const effect = several ? 'continue' : 'send';
      if (state.field !== undefined) {
        const field = state.field;
        const fieldAction = () => {
          if (!ownTextOf(field.text)) {
            if (entry.own === undefined) return 'close empty field';
            return 'clear text';
          }
          if (question.multiSelect) return 'save extra text';
          return effect;
        };
        const verb = fieldAction();
        return answerRow(
          [{ keys: 'Enter', verb }, { keys: '↑', verb: 'back to the list' }, skip],
          [],
          width,
        );
      } else {
        const choiceHints = () => {
          const own = entry.highlight === question.options.length;
          const opens = opensOwnField(state);
          const digits = (plainFormInForce() ? '1-' : '1–') + String(question.options.length);
          const choice = question.multiSelect && !own ? [{ keys: 'Space', verb: 'toggle' }] : [];
          const select = opens ? 'edit text' : effect;
          const pick =
            question.multiSelect && !opens && !isAnswered(state, state.index)
              ? { text: 'pick one or more' }
              : { keys: own || question.multiSelect ? 'Enter' : ['Enter', digits], verb: select };
          const essentials: LegendItem[] = [{ keys: '↑/↓', verb: 'move' }, ...choice, pick];
          if (own && !question.multiSelect) essentials.push({ keys: digits, verb: effect });
          essentials.push(several ? questions : tab);
          return answerRow(
            essentials,
            [
              { item: skip, priority: 2 },
              { item: { text: 'type your own' }, priority: 1 },
            ],
            width,
          );
        };
        return choiceHints();
      }
    };
    first = entryHints();
  }
  return [first, stopRow(state, guideNote, width)];
}

/**
 * The second key row: the keys that stop, and the note that an answer is guidance where one is wanted. The keys that leave are required and
 * the note is the one thing that gives way, so in a narrow terminal it is the note that is dropped and the exit that stays whole (the old
 * order cut the exit and kept the note: `…Esc / [Ctrl…`). Written by {@link fitLegend}, the one fit-to-width rule.
 */
export function questionExit(state: QuestionCardState) {
  const inField = state.field !== undefined && !isReview(state);
  const normalExit = inField ? FIELD_EXIT : QUESTION_STOP;
  const exit = state.skipFocused ? exitKey.close('Esc', 'back') : normalExit;
  const required = inField || state.skipFocused ? [FIELD_STOP_KEY] : [];
  return { required, exit };
}
function stopRow(state: QuestionCardState, guideNote: boolean, width: number): LegendRender {
  const { required, exit } = questionExit(state);
  const note: readonly OptionalItem[] = guideNote ? [{ item: GUIDE_NOTE, priority: 1 }] : [];
  return exitRow(
    fitLegend(required, note, exit, width, displayWidth, plainFormInForce()),
    exit,
    plainFormInForce(),
  );
}

/** The Review tab's rows for answers: the body bound minus its title, and minus its closing hint when it has one (otherwise the row is theirs). */
const REVIEW_ANSWER_ROWS = QUESTION_CARD_MAX_BODY_ROWS - 1;
/** A wrapped answer continues under its own row, indented, so column 0 stays the host's (no answer text can pose as a new row). */
const REVIEW_INDENT = '    ';

/** `text` as rows, the first `firstWidth` columns wide and the rest `restWidth`, each cut at a grapheme boundary. */
function wrapRows(text: string, firstWidth: number, restWidth: number): string[] {
  const first = hardWrap(text, firstWidth)[0] ?? '';
  const rest = text.slice(first.length);
  return rest === '' ? [first] : [first, ...hardWrap(rest, restWidth)];
}

/** How many rows each answer is given out of `budget`: one each, then the rest to whichever still needs the most. */
function shareRows(needs: readonly number[], budget: number): number[] {
  const given = needs.map(() => 1);
  for (let spare = budget - needs.length; spare > 0; spare -= 1) {
    let pick = -1;
    let most = 0;
    needs.forEach((need, index) => {
      const unmet = need - (given[index] ?? 1);
      if (unmet > most) {
        most = unmet;
        pick = index;
      }
    });
    if (pick < 0) break;
    given[pick] = (given[pick] ?? 1) + 1;
  }
  return given;
}

/** What the last shown row of a cut answer says it left out: a count, never a bare ellipsis. */
function hiddenNotice(hidden: number): string {
  return `${cutMark()} ${String(hidden)} more character${hidden === 1 ? '' : 's'} not shown`;
}

/**
 * One answer's rows within `allowed` rows. An answer that fits is shown whole; one that does not ends its last row with the
 * number of characters (code points) it left out, so the Review tab never shows less than it will send without saying so.
 */
function answerRows(lines: readonly string[], allowed: number, width: number): string[] {
  const indent = (line: string, at: number): string =>
    at === 0 ? line : `${REVIEW_INDENT}${line}`;
  if (lines.length <= allowed) return lines.map((line, at) => indent(line, at));
  const shown = lines.slice(0, allowed);
  const last = shown.length - 1;
  const total = [...lines.join('')].length;
  const lastWidth = last === 0 ? width : width - REVIEW_INDENT.length;
  const room = Math.max(0, lastWidth - displayWidth(hiddenNotice(total)) - 1);
  const kept = fitColumns(shown[last] ?? '', room);
  const before = [...shown.slice(0, last).join('')].length + [...kept].length;
  const rows = [...shown.slice(0, last), `${kept} ${hiddenNotice(total - before)}`];
  return rows.map((row, at) => head(indent(row, at), width));
}

/**
 * The Review tab: every answer as it will be sent, wrapped over as many rows as the body bound leaves (a short answer takes one,
 * a long one takes what the short ones left), and where even that is not enough the answer says how much it hides. The title and
 * the closing hint (when there is one) are one row each; the keys are the first key row's, never repeated in the body.
 */
function projectReview(
  state: QuestionCardState,
  width: number,
): { body: readonly QuestionCardRow[]; reviewPages: number } {
  const rest = Math.max(1, width - REVIEW_INDENT.length);
  const answers = state.request.questions.map((question, index) => {
    const answered = isAnswered(state, index);
    const own = state.entries[index]?.own;
    const ownTokens = own === undefined ? undefined : wideAnswerTokens(own);
    const line = `${glyph(answered ? 'answered' : 'pending')} ${String(index + 1)} ${drawnHeaders(state, width)[index] ?? ''}${arrow()}${answered ? summaryOf(state, index, width, ownTokens) : 'not answered yet'}`;
    return {
      ownTokens,
      tone: answered ? ('chosen' as const) : ('pending' as const),
      lines: wrapRows(line, width, rest),
    };
  });
  const allowed = shareRows(
    answers.map((answer) => answer.lines.length),
    REVIEW_ANSWER_ROWS - (state.hint === undefined ? 0 : 1),
  );
  // A bounded overview keeps every question visible together. When that
  // would shorten or rewrite an answer, offer its full text as well.
  const shortened = answers.some((answer, i) => answer.lines.length > (allowed[i] ?? 1));
  const rewritten = state.request.questions.some((question, index) => {
    const entry = state.entries[index];
    if (answers[index]?.ownTokens !== undefined) return true;
    return entry?.ticked.some(
      (i) => question.options[i]?.label !== drawnLabels(question, width)[i],
    );
  });
  let reviewPages = 0;
  if (shortened || rewritten) {
    const fullAnswers = () => {
      const content: QuestionCardRow[] = [];
      const exact = (text: string) =>
        blankHostMarks(screenText(text)) === text ? text : escapeScreenText(text, isHostMark);
      for (const [i, q] of state.request.questions.entries()) {
        const entry = state.entries[i];
        const selected = [...(entry?.ticked ?? [])]
          .sort((a, b) => a - b)
          .flatMap((k) => {
            const label = q.options[k]?.label;
            return label === undefined ? [] : [String(k + 1) + '. ' + exact(label)];
          });
        if (entry?.own !== undefined)
          selected.push('“' + (answers[i]?.ownTokens ?? exact(entry.own)) + '”');
        const values = selected.length ? selected : ['not answered yet'];
        const appendAnswers = () => {
          for (const [index, value] of values.entries()) {
            const line =
              (index === 0 ? String(i + 1) + ' ' + exact(q.header) + arrow() : '') + value;
            for (const row of hardWrap(line, width - displayWidth(gutter())))
              content.push({ text: gutter() + row, tone: selected.length ? 'chosen' : 'pending' });
          }
        };
        appendAnswers();
      }
      return content;
    };
    const content = fullAnswers();
    reviewPages = Math.ceil(content.length / REVIEW_ANSWER_ROWS);
    const page = Math.min(state.reviewPage ?? 0, reviewPages);
    if (page > 0) {
      const from = (page - 1) * REVIEW_ANSWER_ROWS;
      return {
        reviewPages,
        body: [
          {
            text: headerRow(
              state,
              'Full answers ' + String(page) + '/' + String(reviewPages),
              width,
            ),
            tone: 'header',
          },
          ...content.slice(from, from + REVIEW_ANSWER_ROWS),
        ],
      };
    }
  }
  const rows: QuestionCardRow[] = [
    // The same title line as the question pages (ADR-0147 §1): behind the gutter, the strip flush right.
    { text: headerRow(state, 'Review your answers', width), tone: 'header' },
    ...answers.flatMap((answer, index) =>
      answerRows(answer.lines, allowed[index] ?? 1, width).map(
        (text): QuestionCardRow => ({ text, tone: answer.tone }),
      ),
    ),
  ];
  // The keys of this tab are the first key row's (`Enter send answers · ←/→ questions · [Ctrl+S] skip all`): a second row that said them
  // again in other words (`send them`, `[1-2] change one`) is not drawn. The one thing this row can still say is a hint.
  if (state.hint !== undefined) rows.push({ text: head(state.hint, width), tone: 'hint' });
  return { body: rows, reviewPages };
}

/**
 * The card's title line (ADR-0147 §1): the header behind the gutter on the left and the question strip (host text: the dots and `Review`) flush
 * right, when both fit `width` with two columns between them; otherwise the strip follows the header as before, on the header's first row.
 */
function headerRow(state: QuestionCardState, header: string, width: number): string {
  // Full answer pages have no spare row for a hint. Keep every answer and the page count stable.
  if (state.heldChoice && isReview(state)) header = RELEASE_KEY;
  const gutterWidth = displayWidth(gutter());
  if (!hasReview(state)) return `${gutter()}${hardWrap(header, width - gutterWidth)[0] ?? ''}`;
  const strip = tabs(state);
  const left = `${gutter()}${header}`;
  const gap = width - displayWidth(left) - displayWidth(strip);
  if (gap >= 2) return `${left}${' '.repeat(gap)}${strip}`;
  return `${gutter()}${hardWrap(header + '  ' + strip, width - gutterWidth)[0] ?? ''}`;
}

const RELEASE_KEY = 'Release the key. Wait 2 seconds, then press again.';

/** Project the card. `columns` is the terminal width; the drawable width is two less (the card's own margin). */
export function projectQuestionCard(
  state: QuestionCardState,
  columns: number,
  options: { readonly guideNote?: boolean } = {},
): QuestionCardView {
  const width = Math.max(1, columns - 2);
  const gutterWidth = displayWidth(gutter());
  const review = isReview(state) ? projectReview(state, width) : undefined;
  const rows = keyRows(state, columns, options.guideNote === true, review?.reviewPages);
  const keys = [head(rows[0].text, width), head(rows[1].text, width)] as const;
  if (review) return { rule: questionRule(columns), ...review, keys, keyRows: rows };
  const question = currentQuestion(state);
  const entry = currentEntry(state);
  const body: QuestionCardRow[] = [
    {
      text: headerRow(state, drawnHeaders(state, width)[state.index] ?? '', width),
      tone: 'header',
    },
    ...hardWrap(proseText(question.question), width - gutterWidth).map(
      (text): QuestionCardRow => ({ text: `${gutter()}${text}`, tone: 'question' }),
    ),
    ...question.options.map((_, index) => optionRow(state, entry, index, width)),
    ownRow(state, entry, width),
  ];
  const ownIndex = question.options.length;
  const highlighted = question.options[entry.highlight];
  if (state.heldChoice) {
    body.push({ text: `  ${head(RELEASE_KEY, Math.max(1, width - 2))}`, tone: 'hint' });
  } else if (state.skipFocused) {
    body.push({ text: '  Skip all questions and discard any answers?', tone: 'highlight' });
  } else if (state.hint !== undefined) {
    body.push({ text: `  ${head(state.hint, Math.max(1, width - 2))}`, tone: 'hint' });
  } else if (entry.highlight === ownIndex || highlighted === undefined) {
    body.push({ text: `  ${head(OWN_DESCRIPTION, Math.max(1, width - 2))}`, tone: 'description' });
  } else {
    body.push({
      text: `${gutter()}${head(proseText(highlighted.description), Math.max(1, width - gutterWidth))}`,
      tone: 'description',
    });
  }
  return { rule: questionRule(columns), body, keys, keyRows: rows };
}
