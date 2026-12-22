import {
  AMOUNT_UNAVAILABLE,
  cutPathLead,
  cutPathNames,
  formatTokensCompact,
  PATH_ELLIPSIS,
} from '../notation.js';
import { flowLine } from './flow-text.js';
import { plainFormInForce } from './glyphs.js';
import { homeMargin } from './home-layout.js';
import { legendSeparator } from './legend.js';
import { displayWidth, fitColumns } from './viewport.js';

/**
 * ONE pure model for the status line of the Home and of a chat
 * ([ADR-0146](../../../../../docs/decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) §2): what the
 * line says, in what order, and what it gives up, in what order, when the terminal is too narrow for it. No ink, no clock, no disk, no
 * keychain: the controller resolves the provider, the model and the mode once and passes them in, so nothing on a render path reads
 * anything.
 *
 * - **The Home:** `<provider> · <model> · <mode> mode[ · effort <e>]`, then THREE spaces and the directory. The group is the default for the
 *   NEXT chat and says no more than a chat's own line does (the maintainer, 2026-11-26: the label `next chat:` was dropped, the line reads as the
 *   chat's will); the gap says the directory is not one of those defaults. With neither a provider nor a model the line says nothing about a
 *   model it does not have.
 * - **A chat:** `<provider> · <model> · <mode> mode[ · effort <e>] · <n> turn(s) · <cost>[ · Window used <p>%]`.
 * - **The budget** is `columns − homeMargin(columns)` (74 at 80 columns, the hint line's), or `columns − leftMargin` when the caller names the
 *   margin it draws at. **What goes first**, stopping as soon as the line
 *   fits. On the Home: the directory (its leading names become `…`, the last name stays whole, down to `…/<last>`), then the model id cut
 *   in its MIDDLE (never under {@link MODEL_FLOOR} columns), then the provider cut at its end (never under {@link PROVIDER_FLOOR}), and
 *   only then, for a last name wider than everything else can spare, the directory by characters (gone altogether below
 *   {@link DIRECTORY_FRAGMENT_MIN} columns). In a chat: the turns, then the context, then the cost switches to its short form, then the
 *   model and the provider as above (the ADR's refinement of OD-9: cost is the signal a person watches against a budget, and
 *   `Window used 18%` says which way it counts). **The mode word and the effort are NEVER cut or dropped**: they are words the host
 *   enumerates, not free text, so a Home line is wider than its budget only when they alone, with the two floors and the
 *   separators, are (48 columns on the Home with an effort set: a terminal the Home does not draw, it needs 80).
 * - **A chat takes back what the ladder dropped while it fits** (OB7-L3): the ladder gives the turns and then the context up until the line fits and
 *   is not minimal (it may drop both for the few columns it needs), so after it the line tries the context and then the turns again (the reverse of the
 *   loss order: the context is the one the order values more), each while the line still fits, and only while the cost is in a form its caller wrote.
 *   It does not re-expand a cost's short form.
 * - **A chat's last resort** (below the floors, where the terminal is narrower than the supported 80 columns): the provider goes, the model is
 *   cut below its floor (to {@link MODEL_LAST_FLOOR} columns) and then goes, a qualified cost that still does not fit is the fixed word
 *   `unavailable`, and any cost that still does not fit goes last. A chat line therefore fits its budget whenever the mode and the effort alone
 *   do, and below that it is exactly those words: the view never has to cut a row, and a row cut inside the cost is how an amount used to be
 *   drawn without the word that qualifies it (`$12…`).
 * - **A qualified cost never reads as a clean amount.** A cost the accounting could not verify (a lower bound; usage unverified) carries a
 *   qualifier in BOTH of its forms; the caller writes both (`full`: `$0.12 known; usage unverified`, `short`: with its own visible marker),
 *   and this model never writes one of its own. It uses the short form only when the full one does not fit, then the word `unavailable` when
 *   not even the short one does, and drops the cost only when not even that fits beside the words that are never cut; it never cuts a
 *   figure. It refuses to draw a form that has no qualifier (a bare amount or `free`) for a qualified cost: it draws `unavailable` instead, so
 *   a caller's mistake shows as a missing figure, never as a wrong one.
 * - **Every free string** (provider, model, directory, mode, effort, the cost forms) is bounded to {@link FREE_VALUE_BOUND} code points and goes
 *   through `flowLine` BEFORE it is measured or cut
 *   (secrets, control and bidirectional characters, host glyphs and chord tokens made inert, a ` · ` inside a value made a ` - `, every run of
 *   blank characters one space, so a value cannot draw the three-space gap), and every
 *   width is a DISPLAY width, so a wide character cannot overflow the budget. Cuts write the host's own `…` AFTER that pass (the pass
 *   folds an ellipsis a value brought into three dots, which is how a cut stays distinguishable from a value).
 *
 * A data module: it imports nothing from `ink`, `react`, `chalk` or `node:` (ADR-0145 §10).
 */

/** The three spaces between the next chat's defaults and the directory: the gap says the directory is not one of the defaults. */
const HOME_DIRECTORY_GAP = '   ';

/** The narrowest a model id is cut to; one that is already narrower is not cut. */
export const MODEL_FLOOR = 12;

/** The narrowest a provider name is cut to: its first column and the ellipsis. */
export const PROVIDER_FLOOR = 2;

/** The narrowest a chat's model id is cut to when the line is below the floors and the provider is already gone (it is dropped under it). */
const MODEL_LAST_FLOOR = 4;

/** The narrowest a directory that was cut by characters is kept at (`…` and three characters); narrower, it is dropped. */
const DIRECTORY_FRAGMENT_MIN = 4;

/** What the line can lose or shorten, in the names a caller can show in a `title` or a test can assert. */
export type StatusPart =
  | 'directory'
  | 'model'
  | 'provider'
  | 'turns'
  | 'context'
  | 'cost'
  | 'limit'
  | 'notes'
  | 'instructionWarning'
  | 'instr'
  | 'instrTokens';

/** The cost of a chat in the two forms the caller wrote, and whether it is a qualified figure (a lower bound, or usage unverified). */
export interface StatusCost {
  readonly full: string;
  readonly short: string;
  readonly qualified: boolean;
}

export interface HomeStatusInput {
  readonly surface: 'home';
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly mode: string;
  readonly effort?: string | undefined;
  /** The directory as a label (`directoryLabel` of `notation.ts`); a leading `…` the label itself wrote is kept as a host ellipsis. */
  readonly directory: string;
}

export interface ChatStatusInput {
  readonly surface: 'chat';
  readonly provider?: string | undefined;
  readonly model: string;
  readonly mode: string;
  readonly effort?: string | undefined;
  readonly turns: number;
  readonly cost: StatusCost;
  readonly limit?: string | undefined;
  /** 0 to 100; absent when the model's window is unknown or no turn has completed (the segment is then not drawn). */
  readonly contextPercent?: number | undefined;
  readonly notesInbox?: number | undefined;
  readonly instructionSources?: number | undefined;
  readonly instructionTokens?: number | undefined;
  readonly instructionsPending?: boolean | undefined;
  readonly instructionsPartial?: boolean | undefined;
}

export type StatusLineInput = HomeStatusInput | ChatStatusInput;

export interface StatusLine {
  readonly text: string;
  /** What was dropped or shortened, in the order it happened: empty when the whole line fits. */
  readonly cut: readonly StatusPart[];
}

// ── measuring and cutting ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The first `columns` display columns of `text` as whole grapheme clusters that fit ({@link fitColumns}: one that would straddle the edge is left out). */
function headWithin(text: string, columns: number, whole: number = columns): string {
  return fitColumns(text, columns, 'start', whole);
}

/** The last `columns` display columns of `text` as whole grapheme clusters (the same rule, from the end). */
function tailWithin(text: string, columns: number, whole: number = columns): string {
  return fitColumns(text, columns, 'end', whole);
}

/**
 * `text` cut to at most `width` display columns at its END: the start kept, one `…` after it (`anthropi…`). A text that fits is returned as
 * it is; a width of 1 is the ellipsis alone, and a width of zero or less is the empty string.
 */
export function keepStart(text: string, width: number): string {
  if (displayWidth(text) <= width) return text;
  if (width < 1) return '';
  const mark = cutMark().slice(0, width);
  return headWithin(text, width - mark.length, width) + mark;
}

/**
 * `text` cut to at most `width` display columns in its MIDDLE: both ends kept, one `…` between (`claude-ha…5-5` for `claude-haiku-5-5` in 13
 * columns). The tail takes a quarter of what is kept (a version, an extension), the head the rest; the cut is by whole grapheme clusters,
 * so a wide character is left out rather than split and the result never exceeds `width`. A text that fits is returned as it is. Below three
 * columns there is no room for two ends and the ellipsis, so the start is kept ({@link keepStart}).
 */
export function keepEnds(text: string, width: number): string {
  if (displayWidth(text) <= width) return text;
  const mark = cutMark();
  if (width < 2 + mark.length) return keepStart(text, width);
  const kept = width - mark.length;
  const tailColumns = Math.max(1, Math.floor(kept / 4));
  // each end is a piece of the row: what is too wide to show at all is judged against the row, not the piece
  return `${headWithin(text, kept - tailColumns, width)}${mark}${tailWithin(text, tailColumns, width)}`;
}

/**
 * The most a free value of the line keeps: 256 code points (SE7-6). The line is rebuilt on every render of a chat, and every width it measures
 * and every cut it tries walks the whole of a value, so a 10,000-character model id (a project's agent file chooses it) cost 31 ms a call.
 */
export const FREE_VALUE_BOUND = 256;

/**
 * What is scrubbed to find those 256: four times as much. A secret that straddles the displayed bound is then whole inside the window and is
 * redacted BEFORE the cut, so the cut never leaves the front of a key (SE7-7's straddling key); one that begins beyond the window is not drawn.
 */
const FREE_VALUE_WINDOW = FREE_VALUE_BOUND * 4;

/**
 * A run of blank characters in a free value (round 2: F5): every character `\s` matches (the space, the tab, the no-break space, U+2000 to
 * U+200A, U+3000, the line breaks) and the braille blank (U+2800, which the scrub leaves and a terminal draws as a space). The scrub folds
 * most of them to the space but keeps each one, so a value of three of them drew the Home's own three-space gap and a fake second directory.
 * Built from its code point, never an escape in the source.
 */
const BLANK_RUN = new RegExp(`[\\s${String.fromCodePoint(0x2800)}]+`, 'gu');

/** The first `count` code points of `text` (the text itself when it has no more), never splitting a surrogate pair. */
function headCodePoints(text: string, count: number): string {
  if (text.length <= count) return text;
  let end = 0;
  for (let taken = 0; taken < count && end < text.length; taken += 1)
    end += (text.codePointAt(end) ?? 0) > 0xffff ? 2 : 1;
  return text.slice(0, end);
}

/**
 * One free string made safe to draw and measure: bounded to a window, the one scrub of a Home flow, one line, every run of blank characters
 * one space ({@link BLANK_RUN}: a value can never draw the Home's three-space gap, or a second directory after it), trimmed, and bounded again
 * to {@link FREE_VALUE_BOUND} code points with the host's ellipsis in the last of them, so a cut value shows that it was cut. A value with
 * no run of blanks under the bound comes back exactly as the scrub leaves it.
 */
function clean(text: string): string {
  const scrubbed = flowLine(headCodePoints(text, FREE_VALUE_WINDOW)).replace(BLANK_RUN, ' ').trim();
  const bounded = headCodePoints(scrubbed, FREE_VALUE_BOUND);
  return bounded === scrubbed
    ? scrubbed
    : `${headCodePoints(scrubbed, FREE_VALUE_BOUND - cutMark().length)}${cutMark()}`;
}

/** A directory label cleaned, with the ellipsis the LABEL wrote at its front (`…/app`) kept: `clean` would fold it into three dots. */
function cleanDirectory(label: string): string {
  if (!label.startsWith(PATH_ELLIPSIS)) return clean(label);
  return `${cutMark()}${clean(label.slice(PATH_ELLIPSIS.length))}`;
}

export const cutMark = (): string => (plainFormInForce() ? '...' : PATH_ELLIPSIS);
function cutDirectory(
  label: string,
  room: number,
  cut: (value: string, width: number) => string,
): string {
  if (!plainFormInForce()) return cut(label, room);
  if (displayWidth(label) <= room) return label;
  if (room < 3) return '';
  const shorter = cut(label, room - 2);
  return shorter.startsWith(PATH_ELLIPSIS) ? cutMark() + shorter.slice(1) : shorter;
}

const isText = (text: string | undefined): text is string => text !== undefined && text !== '';

/** `<mode> mode`: a mode is never a bare word, so `auto` reads `auto mode` with or without colour. */
const modeWord = (mode: string): string | undefined => (mode === '' ? undefined : `${mode} mode`);

const effortWord = (effort: string | undefined): string | undefined =>
  isText(effort) ? `effort ${effort}` : undefined;

const joinSegments = (segments: readonly (string | undefined)[]): string =>
  segments.filter(isText).join(legendSeparator(plainFormInForce()));

// ── the fit loop ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One thing the line gives up: it returns the shape it would draw given by how many columns the line is over, or the same shape when it has nothing to give. */
interface CutStep<Shape> {
  readonly part: StatusPart;
  readonly apply: (shape: Shape, over: number) => Shape;
}

/**
 * Runs `steps` in order over a shape until `measure` says it fits `budget`. A step counts only when it made the line strictly narrower
 * (a short form wider than the full one is not taken, and a part that is already at its floor is not "cut").
 */
function fit<Shape>(
  start: Shape,
  steps: readonly CutStep<Shape>[],
  measure: (shape: Shape) => number,
  budget: number,
): { readonly shape: Shape; readonly cut: readonly StatusPart[] } {
  let shape = start;
  let width = measure(shape);
  const cut: StatusPart[] = [];
  for (const step of steps) {
    const over = width - budget;
    if (over <= 0) break;
    const next = step.apply(shape, over);
    const nextWidth = measure(next);
    if (nextWidth >= width) continue;
    shape = next;
    width = nextWidth;
    if (!cut.includes(step.part)) cut.push(step.part);
  }
  return { shape, cut };
}

/**
 * The columns the line has: the terminal's width less the left margin (0 for a width that is not a number). The margin is
 * {@link homeMargin} unless the caller says it draws the line at another left edge (a chat before it has a margin: 0).
 */
function budgetOf(columns: number, leftMargin: number | undefined): number {
  if (!Number.isFinite(columns)) return 0;
  const margin =
    leftMargin !== undefined && Number.isFinite(leftMargin)
      ? Math.max(0, Math.floor(leftMargin))
      : homeMargin(columns);
  return Math.max(0, Math.floor(columns) - margin);
}

/**
 * `text` made `over` columns narrower by `cutter`, but never narrower than `floor` columns: a text that is already within `floor` comes back
 * as it is (the cutter returns a text that fits unchanged).
 */
function narrowed(
  text: string,
  over: number,
  floor: number,
  cutter: (text: string, width: number) => string,
): string {
  return cutter(text, Math.max(floor, displayWidth(text) - over));
}

// ── the Home ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface HomeShape {
  readonly provider: string | undefined;
  readonly model: string | undefined;
  readonly mode: string;
  readonly effort: string | undefined;
  readonly directory: string;
}

function homeText(shape: HomeShape): string {
  const defaults = joinSegments([
    shape.provider,
    shape.model,
    modeWord(shape.mode),
    effortWord(shape.effort),
  ]);
  if (shape.directory === '') return defaults;
  return defaults === '' ? shape.directory : `${defaults}${HOME_DIRECTORY_GAP}${shape.directory}`;
}

/**
 * The directory when nothing else is left to give: the end of its label by characters, to what remains of the budget, and gone altogether
 * (with its gap) when fewer than {@link DIRECTORY_FRAGMENT_MIN} columns remain: a lone `…` or one letter after the gap says nothing.
 */
function lastResortDirectory(directory: string, over: number): string {
  const cutDown = cutDirectory(directory, displayWidth(directory) - over, cutPathLead);
  return displayWidth(cutDown) < DIRECTORY_FRAGMENT_MIN ? '' : cutDown;
}

const HOME_STEPS: readonly CutStep<HomeShape>[] = [
  {
    part: 'directory',
    apply: (shape, over) => ({
      ...shape,
      directory: narrowed(shape.directory, over, 1, (label, room) =>
        cutDirectory(label, room, cutPathNames),
      ),
    }),
  },
  {
    part: 'model',
    apply: (shape, over) => ({
      ...shape,
      model:
        shape.model === undefined ? undefined : narrowed(shape.model, over, MODEL_FLOOR, keepEnds),
    }),
  },
  {
    part: 'provider',
    apply: (shape, over) => ({
      ...shape,
      provider:
        shape.provider === undefined
          ? undefined
          : narrowed(shape.provider, over, PROVIDER_FLOOR, keepStart),
    }),
  },
  {
    part: 'directory',
    apply: (shape, over) => ({ ...shape, directory: lastResortDirectory(shape.directory, over) }),
  },
];

function homeStatus(input: HomeStatusInput, budget: number): StatusLine {
  const start: HomeShape = {
    provider: isText(input.provider) ? clean(input.provider) : undefined,
    model: isText(input.model) ? clean(input.model) : undefined,
    mode: clean(input.mode),
    effort: isText(input.effort) ? clean(input.effort) : undefined,
    directory: cleanDirectory(input.directory),
  };
  const fitted = fit(start, HOME_STEPS, (shape) => displayWidth(homeText(shape)), budget);
  return { text: homeText(fitted.shape), cut: fitted.cut };
}

// ── a chat ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface ChatShape {
  readonly provider: string | undefined;
  readonly model: string;
  readonly mode: string;
  readonly effort: string | undefined;
  readonly turns: string | undefined;
  /** The cost as drawn now: the full form first, the short one after the step that switches; empty once the last resort has dropped it. */
  readonly cost: string;
  readonly shortCost: string;
  readonly limit: string | undefined;
  /** Whether the cost is a qualified figure: the last resort then writes the fixed word instead of a figure it cannot fit. */
  readonly qualified: boolean;
  readonly context: string | undefined;
  readonly instructionWarning: string | undefined;
  readonly instr: string | undefined;
  readonly notes: string | undefined;
  readonly instrTokens: string | undefined;
}

function chatText(shape: ChatShape): string {
  return joinSegments([
    shape.provider,
    shape.model,
    modeWord(shape.mode),
    effortWord(shape.effort),
    shape.turns,
    shape.cost,
    shape.limit,
    shape.context,
    shape.instructionWarning,
    shape.instr,
    shape.instr === undefined ? undefined : shape.instrTokens,
    shape.notes,
  ]);
}

const CHAT_STEPS: readonly CutStep<ChatShape>[] = [
  { part: 'instrTokens', apply: (shape) => ({ ...shape, instrTokens: undefined }) },
  { part: 'instr', apply: (shape) => ({ ...shape, instr: undefined }) },
  { part: 'notes', apply: (shape) => ({ ...shape, notes: undefined }) },
  { part: 'turns', apply: (shape) => ({ ...shape, turns: undefined }) },
  { part: 'context', apply: (shape) => ({ ...shape, context: undefined }) },
  {
    part: 'cost',
    // a short form that is empty is no form: the cost is never dropped
    apply: (shape) => (isText(shape.shortCost) ? { ...shape, cost: shape.shortCost } : shape),
  },
  {
    part: 'model',
    apply: (shape, over) => ({
      ...shape,
      model: narrowed(shape.model, over, MODEL_FLOOR, keepEnds),
    }),
  },
  {
    part: 'provider',
    apply: (shape, over) => ({
      ...shape,
      provider:
        shape.provider === undefined
          ? undefined
          : narrowed(shape.provider, over, PROVIDER_FLOOR, keepStart),
    }),
  },
  // The usage qualifier and a readable model take priority over a cap also available in /cost.
  { part: 'limit', apply: (shape) => ({ ...shape, limit: undefined }) },
  // The last resort (SE7-2): below every floor above. Each step applies only if it makes the line narrower, so a chat with no provider, or a
  // cost already written as the fixed word, passes the step that has nothing to give.
  { part: 'provider', apply: (shape) => ({ ...shape, provider: undefined }) },
  {
    part: 'model',
    apply: (shape, over) => ({
      ...shape,
      model: narrowed(shape.model, over, MODEL_LAST_FLOOR, keepEnds),
    }),
  },
  { part: 'model', apply: (shape) => ({ ...shape, model: '' }) },
  {
    part: 'cost',
    // a qualified cost that does not fit is the fixed word (never a figure cut short); an unqualified one has no such word and goes below
    apply: (shape) => (shape.qualified ? { ...shape, cost: AMOUNT_UNAVAILABLE } : shape),
  },
  { part: 'cost', apply: (shape) => ({ ...shape, cost: '' }) },
  // Only below the supported floor, when even mode, effort and the
  // warning alone no longer fit. Counts never displace this warning.
  { part: 'instructionWarning', apply: (shape) => ({ ...shape, instructionWarning: undefined }) },
];

/**
 * The parts a chat line takes back after the ladder, in the order it tries them (OB7-L3): the reverse of the loss order (the turns go first, then the
 * context), so when only one fits it is the context, which the ADR's order values over the turns. Changing the order is this one line.
 */
const RESTORE_ORDER = ['limit', 'context', 'turns', 'notes', 'instr', 'instrTokens'] as const;

/**
 * The ladder gives up the turns and then the context until the line fits, and is not minimal: it may drop both for the few columns it needs and
 * leave more free than the turns need (the observed `55` of `80` columns used while `3 turns` would have fit). This takes the dropped parts back, in
 * {@link RESTORE_ORDER}, each while the line still fits.
 *
 * It does so only while the cost is in a form its caller wrote: the full form, or the short one with its marker, which is never re-expanded into a
 * clean-looking amount. Once the last resort replaced the cost with its word or dropped it, the loss order (the turns go before the cost) forbids
 * showing a counter in the room that gave up. The provider and the model need no such check: the ladder narrows them to exactly what it needs, and
 * the most their last-resort drops can free (7 columns: the model's last 4 and its separator) is short of what the smallest counter takes (9), so a line whose model or
 * provider was cut has no room to give back (`status-line-restore.test.ts` holds the arithmetic to every width).
 */
function restoreDropped(
  fitted: { readonly shape: ChatShape; readonly cut: readonly StatusPart[] },
  start: ChatShape,
  budget: number,
): { readonly shape: ChatShape; readonly cut: readonly StatusPart[] } {
  const costIntact = fitted.shape.cost === start.cost || fitted.shape.cost === start.shortCost;
  if (!costIntact) return fitted;
  let { shape, cut } = fitted;
  for (const part of RESTORE_ORDER) {
    if (!cut.includes(part) || start[part] === undefined) continue;
    if (part === 'instrTokens' && shape.instr === undefined) continue;
    const restored: ChatShape = { ...shape, [part]: start[part] };
    if (displayWidth(chatText(restored)) > budget) continue;
    shape = restored;
    cut = cut.filter((dropped) => dropped !== part);
  }
  return { shape, cut };
}

/** A figure with nothing but its amount: `$0.1234`, `$12`, `$1,200.50`, and `free` (the compact form of a verified zero). */
const BARE_AMOUNT = /^(?:\$\s?\d[\d,]*(?:\.\d+)?|free)$/iu;

/** A form of a QUALIFIED cost: as the caller wrote it when it carries a qualifier, `unavailable` when it is a bare amount. */
const qualifiedForm = (form: string): string =>
  BARE_AMOUNT.test(form) ? AMOUNT_UNAVAILABLE : form;

function costForms(cost: StatusCost): { readonly full: string; readonly short: string } {
  const full = clean(cost.full);
  const short = clean(cost.short);
  return cost.qualified
    ? { full: qualifiedForm(full), short: qualifiedForm(short) }
    : { full, short };
}

const turnsWord = (turns: number): string => {
  const count = Number.isFinite(turns) ? Math.max(0, Math.trunc(turns)) : 0;
  return `${count} ${count === 1 ? 'turn' : 'turns'}`;
};

/** The context figure as the line says it, clamped to 0 to 100; nothing for a figure that is not a number. */
function contextWord(percent: number | undefined): string | undefined {
  if (percent === undefined || !Number.isFinite(percent)) return undefined;
  return `Window used ${Math.min(100, Math.max(0, Math.round(percent)))}%`;
}

function chatStatus(input: ChatStatusInput, budget: number): StatusLine {
  const cost = costForms(input.cost);
  const sources = input.instructionSources ?? 0;
  const partial = input.instructionsPartial === true;
  const instructionCount = () => {
    if (sources > 0) {
      if (partial || input.instructionsPending)
        return String(sources) + (sources === 1 ? ' source' : ' sources');
      return 'instr ' + String(sources);
    }
    return undefined;
  };
  const instructionWarning = () => {
    if (partial) return 'instr partial';
    if (input.instructionsPending) return 'instr pending';
    return undefined;
  };
  const start: ChatShape = {
    provider: isText(input.provider) ? clean(input.provider) : undefined,
    model: clean(input.model),
    mode: clean(input.mode),
    effort: isText(input.effort) ? clean(input.effort) : undefined,
    turns: turnsWord(input.turns),
    cost: cost.full,
    shortCost: cost.short,
    limit: input.limit === undefined ? undefined : clean(input.limit),
    qualified: input.cost.qualified,
    context: contextWord(input.contextPercent),
    notes:
      input.notesInbox !== undefined && input.notesInbox > 0
        ? `notes +${input.notesInbox}`
        : undefined,
    instructionWarning: instructionWarning(),
    instr: instructionCount(),
    instrTokens:
      input.instructionTokens === undefined || sources === 0
        ? undefined
        : formatTokensCompact(input.instructionTokens),
  };
  const fitted = restoreDropped(
    fit(start, CHAT_STEPS, (shape) => displayWidth(chatText(shape)), budget),
    start,
    budget,
  );
  return { text: chatText(fitted.shape), cut: fitted.cut };
}

/**
 * The status line for a surface in `columns` columns: its text, and which parts were dropped or shortened to make it fit
 * (`['turns', 'context']`), for a `title` hint and for a test. See the module header for the wording and the order of loss.
 *
 * `leftMargin` is the columns the caller leaves at the line's left edge; absent, it is the Home's margin ({@link homeMargin}). A chat that draws
 * its status line at column 0 (before it has a margin) passes 0 and has the whole width.
 */
export function statusLine(
  input: StatusLineInput,
  columns: number,
  leftMargin?: number,
  diagnostic?: string,
): StatusLine {
  const budget = budgetOf(columns, leftMargin);
  const render = (space: number) =>
    input.surface === 'home' ? homeStatus(input, space) : chatStatus(input, space);
  if (input.surface === 'home' && diagnostic && budget >= 48) {
    const badge = flowLine(diagnostic);
    for (const label of [badge, badge.replace(/^Diagnostics /u, 'Diag ')]) {
      const prefix = label + (plainFormInForce() ? ' | ' : ' · ');
      const rest = budget - displayWidth(prefix);
      if (rest >= 30) {
        const fitted = render(rest);
        if (displayWidth(fitted.text) <= rest) return { ...fitted, text: prefix + fitted.text };
      }
    }
  }
  return render(budget);
}
