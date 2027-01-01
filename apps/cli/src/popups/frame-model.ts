import { wrapEstimate } from './wrap-estimate.js';
/**
 * The popup's frame, as rows of text ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §1, §4 and §5): the ONE pure model of what a popup draws, whichever driver feeds its body (the popup host's reducer, or the native prompt
 * channel's snapshot) and whichever placement it is drawn in. The view (`PopupFrameView` in `popup-slot.tsx`) only paints these rows.
 *
 * **Four parts, always in this order** (§1): the top edge (the command's name on the left, the origin on the right, and `step 2 of 3` for a
 * popup of more than one step, so a glyph is never the only carrier of the step); the step rail, only for more than one step, in the Home rail's
 * language (`✓ done ╌╌ ◉ current ╌╌ ○ to come`, each glyph from the table, with its plain form when colour is off); the body; and the legend,
 * which always ends with the way back and is the last thing truncated. A bottom edge closes the frame. While a notification is live the legend
 * row draws it in place of the legend's keys and still ends with the way back (`<notice> · Esc close`); the notification is cut with the
 * ellipsis, never wrapped, and never the way back (the hint row it is drawn on otherwise is under the popup). The rail marks a step done only
 * when the popup was on it.
 *
 * **Every row is exactly the frame's width** (§4). A row is filled with spaces to the width, because the spike showed that a row one cell short
 * lets the body behind it show through at its edge: the padding is what makes the popup opaque, and opacity is the safety property. The frame's
 * sides are open, a tray as the sheet's frame is (ADR-0147 §1): the glyph table has no vertical frame glyph, and the open sides are what the
 * inline form must draw anyway (§4: rules without side bars, which a screen reader would voice on every line). One column of margin inside
 * each side keeps a row's text off the body behind it, and the top and bottom rules keep it too (a blank cell at each end), so a rule never
 * touches a word of the backdrop and reads as part of it.
 *
 * **Text is untrusted.** A title, a row, a detail or a report line can carry a name a project, a provider or a model wrote, so every string is
 * passed through the inline sanitiser (control and bidirectional characters), the host-glyph blanking (a row cannot draw `✓`, `›` or a rule
 * the host draws) and the line-separator fold ({@link foldLineSeparators}), and is clipped to its row. The status glyphs and the selection
 * marker are drawn by the model from the table, by role. An `empty` or `error` state wraps its two sentences to the row, so what to do is
 * never cut off a row the popup still has.
 *
 * Pure and `.ts`: it reads the glyph form in force, so a view runs it inside `withGlyphForm(!color, …)` (`glyph-form-scope.test.ts`).
 */

import { TERMINAL_TOO_SMALL_TEXT } from '../render/tui/home-floor.js';
import { sanitizeInline } from '../render/sanitize.js';
import {
  blankHostGlyphs,
  glyph,
  plainFormInForce,
  statusCell,
  toneOf,
  type GlyphRole,
  type StatusGlyphRole,
} from '../render/tui/glyphs.js';
import {
  fitLegend,
  inertLegendText,
  legend,
  legendSeparator,
  legendItems,
  renderedLegendRows,
  legendSpans,
  type LegendExit,
  type LegendItem,
  type LegendRender,
} from '../render/tui/legend.js';
import {
  clampSpans,
  clipLine,
  markedWindow,
  titleRule,
  windowMarkers,
  wrappedLines,
  type SheetLine,
  type SheetRole,
  type SheetSpan,
} from '../render/tui/sheet-frame.js';
import { displayWidth, padTo, sliceDisplayColumns, wrapWords } from '../render/tui/viewport.js';
import {
  POPUP_FLOOR,
  POPUP_SIDE_MARGIN,
  popupInnerWidth,
  type PopupBoxGeometry,
} from './geometry.js';

/**
 * Where the popup was opened from, said on its top edge: the Home, a chat, the automatic first run (the provider setup the Home opens by
 * itself, which no one opened from anywhere: MVP-11 unit 6 round 2, OB-5a), or the `/workflows` popup (the `/run` and the export it hands
 * a workflow to: MVP-11 unit 8, OD-24 D1, `Esc` returns there).
 */
export type PopupOrigin = 'home' | 'chat' | 'first-run' | 'workflows';

/** The words of each origin: product constants. */
const ORIGIN_LABEL: Readonly<Record<PopupOrigin, string>> = {
  home: 'from Home',
  chat: 'from chat',
  'first-run': 'first run',
  workflows: 'from /workflows',
};

/** What `Esc` says on the first step of a popup opened from the Home: it goes back to the Home (OD-24; the frames of unit 8). A product constant. */
export const HOME_EXIT_VERB = 'back to Home';

/** The words of an origin. */
export function originLabel(origin: PopupOrigin): string {
  return ORIGIN_LABEL[origin];
}

function cutMark(): '…' | '...' {
  return plainFormInForce() ? '...' : '…';
}

function clipPopupLine(text: string, width: number): string {
  return clipLine(text, width, cutMark());
}

/** The status a row ends with ({@link PopupListRow.tail}): the role whose glyph leads it, and its words. */
export interface PopupRowTail {
  readonly status: StatusGlyphRole;
  readonly words: string;
  /** One more word after them, two spaces on (`pinned`): a state that is a word and no glyph of its own. */
  readonly after?: string | undefined;
}

/** A letter key a row answers to while it is highlighted ({@link PopupListRow.controls}); the shape of the reducer's `PopupControl`, plus a shorter verb. */
export interface PopupRowControl {
  /** One lower-case letter or digit. */
  readonly key: string;
  readonly verb: string;
  /** The verb written where the whole legend does not fit its row (`startup` for `startup default`): the frame's fit chooses, nothing is dropped. */
  readonly short?: string | undefined;
}

/** One row of a list the body draws. */
export interface PopupListRow {
  /** Host-formatted estimate. Drop the whole field before clipping a digit. */
  readonly estimate?: string | undefined;
  readonly exactMatch?: string;
  /** Inert replacement for a focused row that disappeared during a refresh. */
  readonly withdrawn?: true;
  /** This row's Enter can publish and requires a fresh press. */
  readonly deliberateEnter?: true | undefined;
  /** What the row stands for: what an `Enter` on it is answered with. */
  readonly id: string;
  readonly label: string;
  /** Words after the label (a status word, a short detail), drawn after two spaces. */
  readonly detail?: string | undefined;
  /** A status the row carries, drawn as its glyph before the label (its word belongs in `detail`, or in `statusWord`). */
  readonly status?: StatusGlyphRole | undefined;
  /**
   * The status's own word, drawn beside its glyph (`✓ ok`, `⚠ warning`), so the glyph is never the only carrier of the status; written once
   * when the glyph's plain form IS the word (`ok`, colour off). Absent ⇒ the glyph alone (the word is in the detail).
   */
  readonly statusWord?: string | undefined;
  /** A label or heading inside the list, outside ordinary row selection. */
  readonly section?: true | undefined;
  /** Mark the start of a group of controls with a titled rule. */
  readonly sectionStyle?: 'divider' | undefined;
  /**
   * A status drawn at the END of the row, after the detail: its glyph, in the form in force, and the words beside it (`✓ done 3h ago`,
   * `✗ invalid`). A catalogue says what a name is first and how it stands last (MVP-11 unit 8, the `/workflows` and `/agents` lists); the glyph is
   * never the only carrier of the state, because the words always follow it.
   */
  readonly tail?: PopupRowTail | undefined;
  /** Keep a short status at the right edge. Try whole, host-ordered summaries before cutting prose. */
  readonly columns?: {
    readonly strongLabel?: boolean;
    readonly compact?: readonly string[];
    readonly attention?: boolean;
  };
  /** A title in the existing gap above this row's preview. */
  readonly previewTitle?: string;

  /** `false` ⇒ the row cannot act: it is drawn dim with `reason`, the arrows skip it and `Enter` on it answers nothing. */
  readonly enabled?: boolean | undefined;
  readonly reason?: string | undefined;
  /**
   * What choosing the row does, in a sentence or two (ADR-0148 §3: a setting states its effect before it applies): drawn as a paragraph
   * wrapped under the list while the row is highlighted. The room of the LONGEST effect of the list is kept whichever row is highlighted (a
   * row with none leaves it blank), so the frame never jumps when the highlight moves. A list none of whose rows has one draws no room.
   */
  readonly effect?: string | undefined;
  /** Independent lines that remain visible before selecting a row. */
  readonly effectDetails?: readonly string[] | undefined;
  /**
   * `warn` ⇒ the effect is drawn as a notice (amber): the row approves something without a card (`/mode`'s `accept-edits` and `auto`), so its
   * effect is read as a warning BEFORE the key that applies it (MVP-11 unit 8, OD-25). Absent ⇒ the plain message.
   */
  readonly effectTone?: 'warn' | undefined;
  /**
   * State words at the END of the row, right-aligned and NEVER cut or dropped (`this chat · startup`: they are the point of the row): when the
   * row's own words do not leave room for them, THOSE are cut with the ellipsis, the tag keeps its columns (MVP-11 unit 8, OD-25 rule (b)). A
   * product constant, never data: it is drawn through the same floor as every row text, but a row whose tag would not fit the width alone is
   * clipped as a whole.
   */
  readonly tag?: string | undefined;
  /**
   * What `Enter` does while THIS row is highlighted, as the legend names it, in place of the step's own (`use in this chat` on another mode,
   * `keep` on the mode in force: the legend says what the key does to the row it is on). `false` ⇒ `Enter` answers nothing on this row.
   */
  readonly enterVerb?: string | false | undefined;
  /**
   * The letters this row answers to while it is highlighted, in place of the step's own (`[s] startup default` where saving it would change
   * something, none on the mode that already is the default). The key reducer, the legend and the host read the same list (`currentStep`).
   */
  readonly controls?: readonly PopupRowControl[] | undefined;
  /** More words the filter searches and the row never draws (a model's display name beside its id). */
  readonly match?: string | undefined;
  /** The row survives every filter, where it sits (a row that acts on the list itself: `Refresh the list`). */
  readonly pinned?: true | undefined;
}

/**
 * One option of a form's field: what the form is answered with (`id`), its words, and for an option of a radio group the words after them
 * (`switches the model now; the conversation stays`) and the warning drawn while it is the chosen one.
 */
export interface PopupFormOption {
  readonly preview?: import('../render/tui/display-colours.js').EffectivePalette;
  readonly id: string;
  readonly label: string;
  /** A radio option's words after its label; a tab has none. */
  readonly detail?: string | undefined;
  /** A radio option's own warning, drawn in place of the form's while the option is chosen (the room of the longest is kept). */
  readonly warning?: string | undefined;
}

/** A field of a form: a row of tabs (`←/→` changes it) or a radio group (`↑/↓` moves its choice). */
export interface PopupFormField {
  /** The field's heading (`Reasoning effort`, `Apply to`). */
  readonly label: string;
  /** What the field's keys do, as the legend names them (`←/→ effort`, `↑/↓ apply to`). */
  readonly verb: string;
  readonly options: readonly PopupFormOption[];
  /** The option the field opens on: the CURRENT value, so a bare `Enter` changes nothing (ADR-0148 §3). Absent or unknown ⇒ the first. */
  readonly initial?: string | undefined;
}

/**
 * A form ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1: "a list, a form or a
 * report"; the `/models` second step, `popup-models-step2-80x24.png`): a summary line, a row of tabs, a radio group and a warning, each
 * optional, answered as a whole by `Enter`. There is no focus to move between the fields: the tabs answer `←/→` and the radio group `↑/↓`.
 * A form is never windowed (the warning it states is part of what `Enter` applies): it is drawn whole or it offers no answer
 * ({@link formFits}).
 */
export interface PopupForm {
  readonly kind: 'form';
  /** One row above the fields that names what the form sets (`gpt-5  400k context · $1.25 / $10 per M · openai`); cut to the row. */
  readonly summary?: string | undefined;
  readonly tabs?: PopupFormField | undefined;
  readonly radio?: PopupFormField | undefined;
  /** The warning drawn under the fields (`⚠ This chat moves from Anthropic to OpenAI. …`), wrapped whole; a chosen radio option's replaces it. */
  readonly warning?: string | undefined;
  /**
   * Applying the form widens authority or sends data elsewhere (`/models` to another provider; `/mode`'s `auto` form retired in MVP-11 unit 8, OD-25,
   * and survives only as the test fixture `guarded-form.test-support.ts`): its `Enter` also waits out the
   * approval's lockout after the answer that reached it, so a key held down never applies it (`popup-host.ts`). A form that only narrows or
   * stays within one provider has the settle and the quiet gap alone: it applies as soon as it has been read.
   */
  readonly guarded?: true | undefined;
}

/**
 * What a popup's body shows: the four content states every popup draws (§5) and the three bodies that hold data.
 *
 * - `loading`: a static `…`, and the elapsed seconds once past five (a display value from the host's clock, never at the frame rate, never
 *   inline); the legend names the cancel key it really has.
 * - `empty`: what is empty, and what to do.
 * - `error`: what failed, and the next action INSIDE the TUI (never a shell command: `no-shell-remedy.test.ts` reads this directory).
 * - `list`: rows to choose from, windowed with `▲ N more` / `▼ N more` and the highlighted row always in the window; a row's effect is drawn
 *   under it ({@link PopupListRow.effect}).
 * - `report`: lines to read, windowed the same way.
 * - `form`: fields set together and applied by `Enter` ({@link PopupForm}).
 * - `done`: a flow's persistent result ({@link PopupDone}), in the one shape every flow's last step has.
 */
export type PopupContent = PopupBodyContent & {
  /** Reserve these lines on every page, including the short guarded prompt. */
  readonly safetyNotice?: string;
};
type PopupBodyContent =
  | { readonly kind: 'loading'; readonly what: string }
  | { readonly kind: 'empty'; readonly what: string; readonly next: string }
  | { readonly kind: 'error'; readonly what: string; readonly next: string }
  | {
      readonly kind: 'list';
      /** A refresh may reorder choices but cannot select a different one. */
      readonly preserveChoice?: true;
      readonly rows: readonly PopupListRow[];
      /** One line above the rows that says what they add up to (`⚠ doctor: 1 warning`), its glyph by role and its word beside it. */
      readonly heading?: PopupHeading | undefined;
      readonly tabs?:
        | {
            readonly labels: readonly string[];
            readonly selected: number;
            /** What `←/→` does, as the legend names it (`tabs` on a work sheet; `list` unless said). */
            readonly verb?: string | undefined;
            /** Prefer a host navigation hint next to the tabs when it fits. */
            readonly inlineKey?: '←/→';
            /** Offer a selected row's navigation shortcut alongside the tab hint when both fit. */
            readonly inlineControl?: string;
          }
        | undefined;
      readonly lead?: string | undefined;
      /** Separate host-supplied facts following the heading. Each is scrubbed and wrapped independently. */
      readonly leadDetails?: readonly string[];
      /**
       * The row the highlight goes to when these rows land on a step that showed none before (a list read in the popup's own work, `/workflows`
       * reopened on the workflow it was left on): by id, and only for a row that can act. Once a list is in place the highlight stays on the row it
       * was on, as always (`withContent`).
       */
      readonly initialRow?: string | undefined;
      /** Explicit navigation to a sibling page or branch can pick its first worker once. */
      readonly focusRow?: string | undefined;
      /** After saving a new row, clear a previous search only if it would hide that row. */
      readonly revealInitialRow?: true;
      /**
       * The rows are the LINES of a page (a detail), not choices of a list. A page that fits has no highlight to start with; `↓` lands on a row that
       * can act (a last run) and `Enter` answers there. A page that OVERFLOWS is walked line by line: the arrows and the pages move the highlight
       * over every line, drawn wherever it stands (so no press is blind), the page opens on its first line, and the legend says `↑/↓ scroll` and
       * names `PgUp/PgDn`. Inline the page may use the body's whole height (a list to choose from is windowed to ten rows there, ADR-0148 §4).
       */
      readonly page?: true | undefined;
    }
  | {
      readonly kind: 'report';
      /** Only the host assigns emphasis by absolute line number, never by matching provider text. */
      readonly emphasis?: ReadonlyMap<number, ReportEmphasis>;
      readonly lines: readonly string[];
      /**
       * The lines are a page of text to read (a help page, an agent's detail, a report), not a list and not a confirmation line: inline they may use
       * the body's whole height (see `list`'s `page`), where a report without it is windowed to the ten rows of a list (ADR-0148 §4). A report that
       * is a confirmation line (`chord`) never sets it: a line longer than ten rows is cut inline, and its answer is not offered then (§7).
       */
      readonly page?: true | undefined;
    }
  | PopupForm
  | PopupDone;

/**
 * A flow's persistent result ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §6) in the
 * ONE shape every flow's last step has, the native flows' (`native-popup-body.ts`, a `select` with `final`): its sentence led by its mark
 * (`✓` for what was done, `✗` for what was not; `ok` and `x` in the plain form) in its tone's kind (`done`, `failed`), the rows under it (the
 * target once, then what else stays), and the one option that closes it, highlighted (`› Close`). Drawn on a `final` step, which `Enter` and
 * `Esc` close (MVP-11 unit 6 round 2, OB-2: the in-chat `/export`'s result had neither the mark nor the option).
 */
export interface PopupDone {
  readonly kind: 'done';
  readonly tone: 'ok' | 'failed';
  readonly message: string;
  readonly lines: readonly string[];
  /** The words of the one option that closes it: a product constant (the flows' `FLOW_CLOSE_LABEL`), never data. */
  readonly close: string;
}

/**
 * The line above a list's rows: the dominant outcome's glyph, then the text. A glyph whose plain form IS the status's word (`ok`, colour off) is
 * not repeated in front of a sentence that already says it (`doctor: all checks passed`), as the doctor's text report does.
 */
export interface PopupHeading {
  readonly status: StatusGlyphRole;
  readonly statusWord: string;
  readonly text: string;
}

/** How long a loading body says nothing but `…` before it shows the elapsed seconds (§5). */
export const LOADING_ELAPSED_AFTER_MS = 5000;

/** The elapsed text of a loading body at `elapsedMs`: nothing until five seconds, then whole seconds (`12 s`). Quantised: it changes once a second. */
export function loadingElapsedText(elapsedMs: number): string | undefined {
  if (!Number.isFinite(elapsedMs) || elapsedMs < LOADING_ELAPSED_AFTER_MS) return undefined;
  return `${String(Math.floor(elapsedMs / 1000))} s`;
}

/**
 * The line and paragraph separators (the `Zl` and `Zp` categories: U+2028 and U+2029). The inline sanitiser and the author-text scrub keep them,
 * the width measure counts each as one column and a terminal draws them as nothing, so a row that carried N of them would be drawn N cells
 * short and the body behind the popup would show through its edge (ADR-0148 §4: the padding is what makes the popup opaque).
 */
const LINE_SEPARATORS = /[\p{Zl}\p{Zp}]/gu;

/** `text` with every line or paragraph separator folded to one space (one UTF-16 unit for one: a span over the text does not move). */
export function foldLineSeparators(text: string): string {
  return text.replace(LINE_SEPARATORS, ' ');
}

/**
 * Text from a command, a project, a provider or a model, made safe to draw beside the host's own marks: sanitised, host-glyph blanked, and its
 * line separators folded (the last step for every row of untrusted text the frame draws).
 */
export function popupText(text: string): string {
  return foldLineSeparators(blankHostGlyphs(sanitizeInline(text)));
}

/** The body as the frame needs it: its rows (not yet padded) and the window's position, for a caller that keeps the selection in view. */
export interface PopupBody {
  readonly lines: readonly SheetLine[];
}

export interface PopupBodyState {
  /** The highlighted row of a list (an index into the rows its filter leaves), or the chosen option of a form's radio group. */
  readonly selected: number;
  /** The first line of a report that is shown. */
  readonly offset: number;
  /** The filter's text, when the step has a filter line (`undefined` ⇒ no filter line). */
  readonly filter?: string | undefined;
  readonly integerEntry?: true | undefined;
  readonly entryLabel?: string | undefined;
  readonly entryDisplay?: ((value: string) => string) | undefined;
  /** The chosen option of a form's tabs (absent ⇒ the first). */
  readonly tab?: number | undefined;
}

interface ListSearchIndex {
  lastQuery?: string;
  lastRows?: readonly PopupListRow[];
}

// A row can survive sorting, filtering and reopening. Retain its normalized
// words once for as long as that row lives, independent of the viewport.
const searchFields = new WeakMap<PopupListRow, readonly string[]>();
const listSearch = new WeakMap<readonly PopupListRow[], ListSearchIndex>();

/**
 * The rows of a list a filter leaves: the rows whose label, detail or match words contain it, case folded, and the rows pinned to the list
 * whatever is typed; every row with no filter typed. The ONE filter of a list: the key fold reads it (the highlighted row is an index into
 * what it leaves) and the body draws what it leaves.
 */
export function filterListRows(
  rows: readonly PopupListRow[],
  filter: string | undefined,
): readonly PopupListRow[] {
  const exactQuery = (filter ?? '').trim();
  const query = exactQuery.toLowerCase();
  if (query.length === 0) return rows;
  let index = listSearch.get(rows);
  if (index === undefined) {
    index = {};
    listSearch.set(rows, index);
  }
  if (index.lastQuery === exactQuery && index.lastRows !== undefined) return index.lastRows;
  const exact: PopupListRow[] = [];
  const matches: PopupListRow[] = [];
  for (const row of rows) {
    let fields = searchFields.get(row);
    if (fields === undefined) {
      fields = [
        row.label.toLowerCase(),
        row.detail?.toLowerCase() ?? '',
        row.match?.toLowerCase() ?? '',
      ];
      searchFields.set(row, fields);
    }
    if (row.exactMatch === exactQuery) exact.push(row);
    else if (row.pinned === true || fields.some((text) => text.includes(query))) matches.push(row);
  }
  const shown = exact.length === 0 ? matches : [...exact, ...matches];
  index.lastQuery = exactQuery;
  index.lastRows = shown;
  return shown;
}

/** The columns a row is counted at when a caller gives none: the inner width of a standard popup at the floor (80 columns). */
const FLOOR_INNER_WIDTH = popupInnerWidth(POPUP_FLOOR.columns, 'standard');

/**
 * The effect of `row` as its rows of `width` columns: none for a row that has no effect (or a heading). A `warn` effect (it approves without a card)
 * is amber where colour is on; where it is off nothing else tells it from a plain effect, so it leads with the warning mark's plain form (`! `, two
 * columns: a leading WORD would push the longest effect, `auto`'s, past its three rows at the floor's width) (W1 P-10).
 */
function effectRows(row: PopupListRow | undefined, width: number): readonly string[] {
  if (row?.effect === undefined || row.section === true) return [];
  const cue = row.effectTone === 'warn' && plainFormInForce() ? `${glyph('warning')} ` : '';
  return [
    ...wrapEstimate(`${cue}${popupText(row.effect)}`, width, (text) => wrapRows(text, width)),
    ...(row.effectDetails ?? []).flatMap((line) =>
      wrapEstimate(popupText(line), width, (text) => wrapRows(text, width)),
    ),
  ];
}

/** The rows the effect paragraph keeps under a list of `rows` at `width`: the longest effect's, or 0 when no row has one. */
const listEffectRoom = new WeakMap<
  readonly PopupListRow[],
  { width: number; plain: boolean; rows: number }
>();

function effectRoom(rows: readonly PopupListRow[], width: number): number {
  const plain = plainFormInForce();
  const cached = listEffectRoom.get(rows);
  if (cached?.width === width && cached.plain === plain) return cached.rows;
  const needed = rows.reduce((room, row) => Math.max(room, effectRows(row, width).length), 0);
  listEffectRoom.set(rows, { width, plain, rows: needed });
  return needed;
}

/**
 * The paragraph under a list: a blank row, then the highlighted row's effect, padded with blank rows to the room of the longest effect of the
 * list (counted over EVERY row, the ones a filter hides included, so neither the highlight nor the filter makes the frame jump). Nothing for a
 * list none of whose rows has an effect.
 */
function effectBlock(
  rows: readonly PopupListRow[],
  highlighted: PopupListRow | undefined,
  width: number,
  hint?: LegendRender,
): SheetLine[] {
  const room = effectRoom(rows, width);
  if (room === 0) return [];
  const tone = highlighted?.effectTone === 'warn' ? 'notice' : 'message';
  const shown = effectRows(highlighted, width).map((text) => bodyLine(tone, text, width));
  while (shown.length < room) shown.push(bodyLine('text', '', width));
  const divider = highlighted?.previewTitle;
  if (!divider) return [bodyLine('text', '', width), ...shown];
  const at = width - (hint ? displayWidth(hint.text) : 0);
  const rule = titleRule(popupText(divider), hint ? at - 1 : width);
  return [hint ? appendHint(rule, hint, at) : rule, ...shown];
}

/** The index of `field`'s option `id`, else of its `initial` option, else the first: where a field opens and where it stays when it is rebuilt. */
export function formOptionIndex(field: PopupFormField | undefined, id?: string): number {
  if (field === undefined) return 0;
  const at = (wanted: string | undefined): number =>
    wanted === undefined ? -1 : field.options.findIndex((option) => option.id === wanted);
  const kept = at(id);
  if (kept >= 0) return kept;
  return Math.max(0, at(field.initial));
}

/** `index` kept inside a field of `count` options (0 for a field with none). */
function clampOption(index: number | undefined, count: number): number {
  if (count <= 0) return 0;
  return Math.max(0, Math.min(Math.trunc(index ?? 0), count - 1));
}

/** The warning a form draws now: the chosen radio option's own, else the form's. */
function formWarning(form: PopupForm, radio: number): string | undefined {
  return (
    form.radio?.options[clampOption(radio, form.radio.options.length)]?.warning ?? form.warning
  );
}

/** `text` as the warning's rows of `width` columns: the warning glyph, then the sentence, its later rows under the sentence's first word. */
function warningRows(text: string, width: number): readonly string[] {
  const lead = `${glyph('warning')} `;
  const hang = ' '.repeat(displayWidth(lead));
  return wrapRows(popupText(text), Math.max(1, width - displayWidth(lead))).map(
    (row, index) => `${index === 0 ? lead : hang}${row}`,
  );
}

/** The rows the warning keeps: the longest of the form's own and every radio option's, so moving the choice never makes the frame jump. */
function warningRoom(form: PopupForm, width: number): number {
  const candidates = [form.warning, ...(form.radio?.options.map((option) => option.warning) ?? [])];
  return candidates.reduce(
    (room, text) => (text === undefined ? room : Math.max(room, warningRows(text, width).length)),
    0,
  );
}

/** A line cut to `width`, its spans cut with it (a span past the cut is dropped, one across it shortened). */
function clippedLine(
  kind: SheetLine['kind'],
  text: string,
  spans: SheetSpan[],
  width: number,
): SheetLine {
  const clipped = clipPopupLine(text, width);
  return { kind, text: clipped, spans: [...clampSpans(spans, clipped.length)] };
}

type ListTabs = NonNullable<Extract<PopupContent, { kind: 'list' }>['tabs']>;

// Share the fit decision with the footer. Never remove a tab or the
// selected marker to make room for a hint.
export function listTabHint(tabs: ListTabs, width: number, row?: PopupListRow) {
  if (!tabs.inlineKey) return;
  const plain = plainFormInForce();
  const tab = { keys: tabs.inlineKey, verb: 'tabs' };
  const used = tabs.labels.reduce((n, label) => n + 4 + displayWidth(popupText(label)), -1);
  const extra = row?.controls?.find((control) => control.key === tabs.inlineControl);
  if (extra) {
    const combined = legendItems([{ keys: extra.key, verb: extra.verb }, tab], plain);
    const at = width - displayWidth(combined.text);
    if (used + 2 <= at) return { ...combined, at, control: extra.key, preview: undefined };
  }
  const hint = legendItems([tab], plain);
  const at = width - displayWidth(hint.text);
  if (used + 2 > at) return;
  // Three tabs can fill the entire header. Reuse the preview divider in
  // that case without consuming a worker slot or displacing the tab keys.
  const preview =
    extra && row?.previewTitle && row.effect !== undefined
      ? legendItems([{ keys: extra.key, verb: extra.verb }], plain)
      : undefined;
  if (preview && displayWidth(preview.text) + 12 <= width)
    return { ...hint, at, control: extra?.key, preview };
  return { ...hint, at, control: undefined, preview: undefined };
}

function appendHint(row: SheetLine, hint: LegendRender, at: number): SheetLine {
  const prefix = row.text + ' '.repeat(Math.max(0, at - displayWidth(row.text)));
  return {
    ...row,
    text: prefix + hint.text,
    spans: [
      ...(row.spans ?? []),
      ...hint.spans.map((span) => ({
        ...span,
        from: span.from + prefix.length,
        to: span.to + prefix.length,
      })),
    ],
  };
}

/**
 * The tabs of a form as one row: each option's label, the chosen one led by the selection glyph and drawn as the selected item of the row
 * (bold and inverse, ADR-0145 §5: the glyph is not the only carrier). When the row is wider than `width` the options farthest from the chosen
 * one are left out first, and a side that lost one ends in the ellipsis, so the chosen option is always on the row.
 */
function tabsLine(labels: readonly string[], chosen: number, width: number): SheetLine {
  const parts = labels.map(
    (label, index) => `${index === chosen ? glyph('selection') : ' '} ${popupText(label)}`,
  );
  const ellipsis = cutMark();
  const build = (from: number, to: number): { text: string; spans: SheetSpan[] } => {
    let text = from > 0 ? ` ${ellipsis} ` : ' ';
    const spans: SheetSpan[] = [];
    for (let index = from; index < to; index += 1) {
      if (index > from) text += '  ';
      const part = parts[index] ?? '';
      if (index === chosen)
        spans.push({
          from: text.length,
          to: text.length + part.length,
          role: 'strong',
          selected: true,
        });
      text += part;
    }
    if (to < parts.length) text += `  ${ellipsis}`;
    return { text, spans };
  };
  let from = 0;
  let to = parts.length;
  let line = build(from, to);
  // Leave out the option farthest from the chosen one until the row fits, never the chosen one itself.
  while (displayWidth(line.text) > width && to - from > 1) {
    if (chosen - from >= to - 1 - chosen) from += 1;
    else to -= 1;
    line = build(from, to);
  }
  return clippedLine('row', line.text, line.spans, width);
}

/**
 * A radio group's rows: `(•) This chat   switches the model now; …`, the chosen option's mark and label strong, every detail dim, the labels
 * padded to the longest so the details stand in one column. The mark is the table's bullet in parentheses (`(*)` with colour off).
 */
function radioLines(field: PopupFormField, chosen: number, width: number): SheetLine[] {
  const labelWidth = field.options.reduce(
    (widest, option) => Math.max(widest, displayWidth(popupText(option.label))),
    0,
  );
  return field.options.map((option, index) => {
    const head = `(${index === chosen ? glyph('bullet') : ' '}) ${padTo(popupText(option.label), labelWidth)}`;
    const detail = option.detail === undefined ? '' : popupText(option.detail);
    const text = detail.length === 0 ? head.trimEnd() : `${head}   ${detail}`;
    const spans: SheetSpan[] = [];
    if (index === chosen) spans.push({ from: 0, to: head.trimEnd().length, role: 'strong' });
    if (detail.length > 0) spans.push({ from: head.length + 3, to: text.length, role: 'dim' });
    return clippedLine('row', text, spans, width);
  });
}

/** How a form is laid out: its blocks with a blank row between each two (`spacious`), or one under the other (`compact`). */
export type FormLayout = 'spacious' | 'compact';

/**
 * The rows of a form at `width` in `layout`, with the tab and the radio option `state` chose: its summary, its tabs (heading and row), its
 * radio group (heading and rows) and its warning (padded to the room of the longest it can show). The ONE layout of a form: the rows the
 * geometry is asked for and the rows drawn are counted by it, so the two cannot disagree.
 */
export function formLines(
  form: PopupForm,
  state: Pick<PopupBodyState, 'selected' | 'tab'>,
  width: number,
  layout: FormLayout,
): SheetLine[] {
  const blocks: SheetLine[][] = [];
  if (form.summary !== undefined) blocks.push([bodyLine('row', popupText(form.summary), width)]);
  const tabs = form.tabs;
  if (tabs !== undefined)
    blocks.push([
      bodyLine('text', popupText(tabs.label), width),
      tabsLine(
        tabs.options.map(({ label }) => label),
        clampOption(state.tab, tabs.options.length),
        width,
      ),
    ]);
  const radio = form.radio;
  const chosen = clampOption(state.selected, radio?.options.length ?? 0);
  if (radio !== undefined)
    blocks.push([
      bodyLine('text', popupText(radio.label), width),
      ...radioLines(radio, chosen, width),
    ]);
  const option = radio?.options[chosen];
  if (option?.preview !== undefined) {
    const preview = option.preview;
    const first = 'Sample text    Selected    Hint';
    const second = 'Running   Waiting   Completed   Failed   let x = 1';
    blocks.push([
      {
        kind: 'row',
        preview,
        text: first,
        spans: [
          { from: 15, to: 23, role: 'accent', selected: true },
          { from: 27, to: 31, role: 'strong' },
        ],
      },
      {
        kind: 'row',
        preview,
        text: second,
        spans: [
          { from: 0, to: 7, role: 'accent' },
          { from: 10, to: 17, role: 'warn' },
          { from: 20, to: 29, role: 'ok' },
          { from: 32, to: 38, role: 'danger' },
          { from: 41, to: second.length, role: 'code' },
        ],
      },
    ]);
  }
  const room = warningRoom(form, width);
  if (room > 0) {
    const warning = formWarning(form, chosen);
    const rows = (warning === undefined ? [] : warningRows(warning, width)).map((text) =>
      bodyLine('notice', text, width),
    );
    while (rows.length < room) rows.push(bodyLine('text', '', width));
    blocks.push(rows);
  }
  const blank = (): SheetLine => bodyLine('text', '', width);
  return blocks.flatMap((block, index) =>
    layout === 'spacious' && index > 0 ? [blank(), ...block] : block,
  );
}

/** The rows a form takes at `width` in `layout` (the same for every choice: its warning's room is the longest it can show). */
export function formRowCount(form: PopupForm, width: number, layout: FormLayout): number {
  return formLines(form, { selected: 0, tab: 0 }, width, layout).length;
}

/**
 * Whether a form is WHOLLY on a page of `pageRows` rows of `innerWidth` columns, in its compact layout at least: a form is never windowed, so
 * one that is not whole offers no `Enter` (the legend names none and the host takes none), as a confirmation line cut short offers no
 * answer. The host's rule and the legend's are this one function.
 */
export function formFits(content: PopupContent, pageRows: number, innerWidth: number): boolean {
  return content.kind === 'form' && formRowCount(content, innerWidth, 'compact') <= pageRows;
}

/** The layout a form is drawn in on a page of `rows`: spacious when it fits, else compact. */
function formLayoutFor(form: PopupForm, width: number, rows: number): FormLayout {
  return formRowCount(form, width, 'spacious') <= rows ? 'spacious' : 'compact';
}

/**
 * `text` as rows of at most `width` columns, nothing cut (a long word is broken where it must be); never an empty list. A row after the first
 * starts at its first word: the word wrap breaks AFTER a row that fills the width exactly and so leaves the space of that break at the start of
 * the next row, which would be drawn one cell to the right of the rows around it. The one wrap of a popup's body rows: the reducer driver's
 * states and effects, and the native prompt's notes, messages, hints and details (`native-popup-body.ts`).
 */
export function wrapRows(text: string, width: number): readonly string[] {
  const rows = wrapWords(text, Math.max(1, width)).map((row, index) =>
    (index === 0 ? row : row.trimStart()).trimEnd(),
  );
  return rows.length === 0 ? [''] : rows;
}

function listLeadRows(
  content: Extract<PopupContent, { kind: 'list' }>,
  width: number,
): SheetLine[] {
  const lines: SheetLine[] = [];
  const add = (text: string) => {
    const rows = wrapEstimate(popupText(text), width, (grouped) => wrapRows(grouped, width));
    for (const row of rows) lines.push(bodyLine('message', row, width));
  };
  if (content.lead !== undefined) add(content.lead);
  if (content.heading)
    lines.push(
      bodyLine(content.leadDetails ? 'heading' : 'message', headingText(content.heading), width),
    );
  for (const fact of content.leadDetails ?? []) add(fact);
  return lines;
}

/**
 * The rows an `empty` or an `error` state draws at `width`: what it says (an error's first row carries the failed glyph), then what to do, each
 * wrapped whole. One function for the count the geometry is asked for and for the rows drawn, so the two cannot disagree.
 */
function stateRows(
  content: Extract<PopupContent, { readonly kind: 'empty' | 'error' }>,
  width: number,
): { readonly what: readonly string[]; readonly next: readonly string[] } {
  const lead = content.kind === 'error' ? `${glyph('failed')} ` : '';
  return {
    what: wrapRows(`${lead}${popupText(content.what)}`, width),
    next: wrapRows(popupText(content.next), width),
  };
}

/**
 * The rows a `done` result ({@link PopupDone}) draws at `width`, in the native flows' shape: its sentence led by its mark, in its tone's kind;
 * each of its lines (wrapped whole, a row of its own); and the one option that closes it, highlighted. One function for the count the
 * geometry is asked for and for the rows drawn.
 */
function doneLines(content: PopupDone, width: number): SheetLine[] {
  const failed = content.tone === 'failed';
  const kind: SheetLine['kind'] = failed ? 'failed' : 'done';
  const mark = glyph(failed ? 'failed' : 'completed');
  return [
    ...wrapRows(`${mark} ${popupText(content.message)}`, width).map((text) => ({ kind, text })),
    ...content.lines.flatMap((line) =>
      wrapRows(popupText(line), width).map((text): SheetLine => ({ kind: 'row', text })),
    ),
    bodyLine('selected', `${glyph('selection')} ${popupText(content.close)}`, width),
  ];
}

/**
 * A `done` result in a body of `rows` rows: whole when it fits; else its sentence and lines cut to the rows left above the option that closes
 * it, the last one kept ending in the ellipsis (as a state's sentences are), so the way out is always drawn.
 */
function doneBody(content: PopupDone, rows: number, width: number): SheetLine[] {
  const drawn = doneLines(content, width);
  if (drawn.length <= rows) return drawn;
  const close = drawn.at(-1);
  const kept = drawn.slice(0, Math.max(0, rows - 1));
  const last = kept.at(-1);
  if (last !== undefined)
    kept[kept.length - 1] = bodyLine(last.kind, `${last.text}${cutMark()}`, width);
  return close === undefined ? kept : [...kept, close];
}

/**
 * How many body rows `content` would like: what the geometry is asked for. A list or a report asks for every row it has, or `maxListRows`
 * (a block in the flow windows a list to ten rows, `INLINE_LIST_MAX_ROWS`), so the block is never padded with rows its list cannot use; a list
 * whose rows have an effect adds its paragraph (a blank row and the room of the longest effect at `innerWidth`). An `empty` or `error` state
 * asks for the rows its two sentences wrap to at `innerWidth` (the geometry's, from `popupInnerWidth`); without one it asks for one row each,
 * and the body cuts what does not fit with the ellipsis. A form is never windowed: it asks for its spacious layout where that is within
 * `maxListRows` (inline, the ten rows of the page), else for its compact one (which the geometry gives it whole up to its tallest body).
 */
export function naturalBodyRows(
  content: PopupContent,
  state: PopupBodyState,
  maxListRows = Number.POSITIVE_INFINITY,
  innerWidth?: number,
): number {
  const filterRows =
    (state.filter === undefined ? 0 : 1) + noticeHeight(content, innerWidth ?? FLOOR_INNER_WIDTH);
  switch (content.kind) {
    case 'loading':
      return filterRows + 1;
    case 'empty':
    case 'error': {
      if (innerWidth === undefined) return filterRows + 2;
      const { what, next } = stateRows(content, innerWidth);
      return filterRows + what.length + next.length;
    }
    case 'list': {
      const room = effectRoom(content.rows, innerWidth ?? FLOOR_INNER_WIDTH);
      const cap = content.page === true ? Number.POSITIVE_INFINITY : maxListRows;
      return (
        filterRows +
        (content.tabs === undefined ? 0 : 1) +
        listLeadRows(content, innerWidth ?? FLOOR_INNER_WIDTH).length +
        Math.min(cap, Math.max(1, content.rows.length)) +
        (room === 0 ? 0 : 1 + room)
      );
    }
    case 'report': {
      const cap = content.page === true ? Number.POSITIVE_INFINITY : maxListRows;
      return filterRows + Math.min(cap, Math.max(1, content.lines.length));
    }
    case 'form': {
      const width = innerWidth ?? FLOOR_INNER_WIDTH;
      const spacious = formRowCount(content, width, 'spacious');
      return (
        filterRows + (spacious <= maxListRows ? spacious : formRowCount(content, width, 'compact'))
      );
    }
    case 'done':
      return filterRows + doneLines(content, innerWidth ?? FLOOR_INNER_WIDTH).length;
  }
}

/**
 * The rows of the page a step's body is drawn in, in `geometry`: a report's page ({@link reportPageRows}), a form's whole body, or the window
 * a list draws its rows in (below its filter line and its heading, above its effect paragraph, and at most the list window). What a page
 * moves by and what a confirmation line or a form must fit whole to be answered: the slot binds it, and the legend is judged on it.
 */
function noticeHeight(content: PopupContent, width: number) {
  return content.safetyNotice === undefined ? 0 : warningRows(content.safetyNotice, width).length;
}
export function bodyPageRows(
  content: PopupContent,
  hasFilter: boolean,
  geometry: Pick<PopupBoxGeometry, 'bodyRows' | 'listRows' | 'innerWidth'>,
): number {
  const filterRows = (hasFilter ? 1 : 0) + noticeHeight(content, geometry.innerWidth);
  switch (content.kind) {
    case 'report':
      return reportPageRows(
        { ...geometry, bodyRows: geometry.bodyRows - noticeHeight(content, geometry.innerWidth) },
        hasFilter,
        content.page === true,
      );
    case 'form':
      return Math.max(1, geometry.bodyRows - filterRows);
    case 'list': {
      const room = effectRoom(content.rows, geometry.innerWidth);
      const above =
        filterRows +
        Number(content.tabs !== undefined) +
        listLeadRows(content, geometry.innerWidth).length;
      const free = Math.max(1, geometry.bodyRows - above - (room === 0 ? 0 : 1 + room));
      return content.page === true ? free : Math.min(geometry.listRows, free);
    }
    case 'loading':
    case 'empty':
    case 'error':
    case 'done':
      return geometry.listRows;
  }
}

/** A row of the body: `text` clipped to the inner width (the frame pads it), in a kind the painter styles. */
function bodyLine(kind: SheetLine['kind'], text: string, width: number): SheetLine {
  return { kind, text: clipPopupLine(text, width) };
}

const statusRoles = {
  green: 'ok',
  red: 'danger',
  yellow: 'warn',
  cyan: 'accent',
  gray: 'dim',
  magenta: 'code',
} as const;

/** Match the terminal's cell widths for layout and UTF-16 offsets for styling. */
function columnLine(
  row: PopupListRow,
  tail: PopupRowTail,
  selected: boolean,
  width: number,
): SheetLine {
  const state = tailText(row).trimStart();
  const room = width - displayWidth(state) - TAG_GAP;
  if (room < 3) return bodyLine(rowKind(row, selected), state, width);
  const name = marker(selected) + ' ' + popupText(row.label);
  const detailRoom = room - displayWidth(name) - 2;
  const options = [row.detail ?? '', ...(row.columns?.compact ?? [])];
  const detail = options.map(popupText).find((item) => displayWidth(item) <= detailRoom);
  // An omitted metric is available in the selected preview. Never imply
  // a smaller count by slicing its digits or its unit.
  const fallback = row.columns?.compact?.length ? '' : popupText(row.detail ?? '');
  const left = clipPopupLine(name + '  ' + (detail ?? fallback), room).trimEnd();
  const text = left + ' '.repeat(room - displayWidth(left) + TAG_GAP) + state;
  if (selected) return bodyLine('selected', text, width);
  const spans: SheetSpan[] = [];
  if (row.columns?.strongLabel && left.length > 2)
    spans.push({ from: 2, to: Math.min(name.trimEnd().length, left.length), role: 'strong' });
  if (row.columns?.attention && left.length > name.length + 2)
    spans.push({ from: name.length + 2, to: left.length, role: 'warn' });
  spans.push({
    from: text.length - state.length,
    to: text.length,
    role: statusRoles[toneOf(tail.status)],
  });
  return clippedLine('row', text, spans, width);
}

/** The marker column of a list row: the selection glyph when selected, a space otherwise. */
function marker(selected: boolean): string {
  return selected ? glyph('selection') : ' ';
}

/**
 * A row's status, as it leads the row: its glyph, with its word where it has one, and two spaces; nothing for a row with no status. A row that
 * carries a word draws its glyph in the list's status cell (one column, two in the plain form: `ok`, `||`, `x`), so the words of the rows under one
 * another, and what follows them, stand in one column in either form (review round 2, P2-4).
 */
function statusText(row: PopupListRow): string {
  if (row.status === undefined) return '';
  const mark = glyph(row.status);
  if (row.statusWord === undefined) return `${mark}  `;
  const word = popupText(row.statusWord);
  return `${mark === word ? word : `${statusCell(row.status)} ${word}`}  `;
}

/** What follows a row's label: its detail, or, for a row that cannot act, why. */
function detailText(row: PopupListRow): string {
  if (row.enabled === false) return `  ${popupText(row.reason ?? 'unavailable')}`;
  return row.detail === undefined ? '' : `  ${popupText(row.detail)}`;
}

/** What ends a row: its tail's glyph and words (two spaces before), or nothing; a row that cannot act ends with its reason alone. */
function tailText(row: PopupListRow): string {
  if (row.enabled === false || row.tail === undefined) return '';
  const after = row.tail.after === undefined ? '' : `  ${popupText(row.tail.after)}`;
  return `  ${glyph(row.tail.status)} ${popupText(row.tail.words)}${after}`;
}

/** The columns between a row's own words and its state words ({@link PopupListRow.tag}). */
const TAG_GAP = 2;

/**
 * A row's own words and its state words as ONE row of `width` columns: the tag right-aligned at the row's end and never cut, what comes before
 * it cut with the ellipsis to leave it room ({@link PopupListRow.tag}). A row that cannot act has no tag (it says why instead), and a tag wider
 * than the row alone is the row's whole text, clipped.
 */
function withTag(own: string, row: PopupListRow, width: number): string {
  if (row.tag === undefined || row.enabled === false) return own;
  const tag = popupText(row.tag);
  const room = width - displayWidth(tag) - TAG_GAP;
  if (room < 1) return clipPopupLine(tag, width);
  const lead = clipPopupLine(own, room);
  return `${lead}${' '.repeat(room - displayWidth(lead) + TAG_GAP)}${tag}`;
}

function listRowText(row: PopupListRow, selected: boolean, width: number, caret = false): string {
  if (row.section === true)
    return caret && selected
      ? `${marker(true)} ${popupText(row.label)}`
      : `  ${popupText(row.label)}`;
  const start = marker(selected) + ' ' + statusText(row) + popupText(row.label);
  const rest = detailText(row) + tailText(row);
  if (row.estimate !== undefined && row.enabled !== false) {
    // Reserve the coverage tag before deciding whether the amount fits.
    // Put a known subtotal before variable prose and the exact total after it.
    const price = popupText(row.estimate);
    if (row.tag !== undefined) {
      const prefix = start + '  ' + price;
      const room = width - displayWidth(popupText(row.tag)) - TAG_GAP;
      if (displayWidth(prefix) <= room) return withTag(prefix + rest, row, width);
    } else {
      const full = start + rest + legendSeparator(plainFormInForce()) + price;
      if (displayWidth(full) <= width) return full;
    }
  }
  return withTag(start + rest, row, width);
}

/** `caret`: the highlight is drawn on any line it stands on (a page of lines that overflows: the arrows walk every line). */
function rowKind(row: PopupListRow, selected: boolean, caret = false): SheetLine['kind'] {
  if (caret && selected) return 'selected';
  if (row.enabled === false || row.section === true) return 'text';
  return selected ? 'selected' : 'row';
}

/** How many of `rows[from..to)` are entries: a heading, a sentence or a blank row is a row of the page, not one of the things the list lists. */
function entriesIn(rows: readonly PopupListRow[], from: number, to: number): number {
  return rows.slice(from, to).filter((row) => row.section !== true).length;
}

/**
 * The marker rows of a list's window, counting what a person counts: the ENTRIES a marker stands for (`▲ 9 more` over 32 workflows after a page
 * down is nine workflows, not ten rows with the heading in them), the entry under the marker included. A marker that would stand for no entry (only
 * a heading is hidden above) is not drawn, and the row stays what it is (review round 1, O-9). A `page` (a detail the arrows walk line by line) has
 * no entries to count: its lines are what a marker stands for, and a hidden line is always said.
 */
function listMarkers(
  rows: readonly PopupListRow[],
  window: ReturnType<typeof markedWindow>,
  page: boolean,
): ReturnType<typeof windowMarkers> {
  const counted = (from: number, to: number): number =>
    page ? to - from : entriesIn(rows, from, to);
  const above = window.above === undefined ? 0 : counted(0, window.start + 1);
  const below = window.below === undefined ? 0 : counted(window.end - 1, rows.length);
  return windowMarkers({
    start: window.start,
    end: window.end,
    ...(above > 0 ? { above } : {}),
    ...(below > 0 ? { below } : {}),
  });
}

/** `count` rows of `total` from `start`, as a list window would draw them, the marker rows in the glyph form in force. */
function listLines(
  rows: readonly PopupListRow[],
  selected: number,
  height: number,
  width: number,
  page: boolean,
): SheetLine[] {
  if (rows.length === 0) return [bodyLine('text', 'Nothing to show.', width)];
  const window = markedWindow(rows.length, selected, height);
  const markers = listMarkers(rows, window, page);
  // A page that overflows its page is walked line by line (`popup-reducer.ts` `walkable`), so the highlight is drawn wherever it stands: no press is blind.
  const caret = page && rows.length > height;
  const out: SheetLine[] = [];
  for (let index = window.start; index < window.end; index += 1) {
    const first = index === window.start && markers.above !== undefined;
    const last = index === window.end - 1 && markers.below !== undefined;
    if (first && markers.above !== undefined)
      out.push(bodyLine('marker', `  ${markers.above}`, width));
    else if (last && markers.below !== undefined)
      out.push(bodyLine('marker', `  ${markers.below}`, width));
    else {
      const row = rows[index];
      if (row === undefined) continue;
      if (row.section === true && row.sectionStyle === 'divider' && !caret) {
        out.push(titleRule(popupText(row.label), width));
        continue;
      }
      if (
        row.columns &&
        row.tail &&
        row.enabled !== false &&
        row.estimate === undefined &&
        row.tag === undefined
      ) {
        out.push(columnLine(row, row.tail, index === selected, width));
        continue;
      }
      out.push(
        bodyLine(
          rowKind(row, index === selected, caret),
          listRowText(row, index === selected, width, caret),
          width,
        ),
      );
    }
  }
  return out;
}

/**
 * Whether a page of `height` rows draws its marker rows (`▲ N more` at the top while lines are hidden above, `▼ N more` at the bottom while
 * lines are hidden below), each in place of the line under it: from three rows on, so that a page always keeps at least one line of the report.
 */
function reportDrawsMarkers(height: number): boolean {
  return height >= 3;
}

/**
 * How far `PgUp` and `PgDn` move a report drawn in a page of `height` rows (at least one line): so far that the first line the next page draws
 * under its `▲` row is the line after the last one this page drew above its `▼` row, and nothing is skipped. Each marker row covers the line
 * under it, so a page that draws them moves by the rows between them, its content rows (`height` less its two marker rows), and moving by the
 * whole page would leave the two lines under the markers of each page boundary never on screen. Moving down from the first page (one marker)
 * is the same move: the next page's `▲` row covers the first page's last line.
 */
export function reportPageStep(height: number): number {
  const rows = Math.max(1, Math.trunc(height));
  return reportDrawsMarkers(rows) ? rows - 2 : rows;
}

/**
 * Whether every line of a report is drawn whole in a row of `innerWidth` columns: the line AS DRAWN ({@link popupText}: sanitised, host glyphs
 * blanked, separators folded) is no wider than the row, so `reportLines` cuts none of them with the ellipsis.
 */
export function reportLinesFit(lines: readonly string[], innerWidth: number): boolean {
  return lines.every((line) => displayWidth(popupText(line)) <= innerWidth);
}

/** Offsets of the page and the actual report lines within it after accounting for scroll markers. */
export function reportWindow(total: number, offset: number, height: number) {
  const start = Math.max(0, Math.min(offset, total - height));
  const end = Math.min(total, start + height);
  const markers = reportDrawsMarkers(height);
  return {
    start,
    end,
    visibleStart: start + Number(markers && start > 0),
    visibleEnd: end - Number(markers && end < total),
  };
}

export type ReportEmphasis = 'heading' | 'total' | 'section' | 'warning' | 'hint';

/** A report's lines from `offset`, `height` of them, with a marker row where lines are hidden (the line under it counted, as a list counts). */

function reportLines(
  lines: readonly string[],
  emphasis: ReadonlyMap<number, ReportEmphasis> | undefined,
  offset: number,
  height: number,
  width: number,
): SheetLine[] {
  const total = lines.length;
  if (total === 0) return [bodyLine('text', 'Nothing to show.', width)];
  const lineAt = (index: number): SheetLine => {
    const text = popupText(lines[index] ?? '');
    switch (emphasis?.get(index)) {
      case 'section':
        return titleRule(text, width);
      case 'heading':
        return bodyLine('heading', text, width);
      case 'total': {
        const line = bodyLine('heading', text, width);
        return { ...line, spans: [{ from: 0, to: line.text.length, role: 'accent' }] };
      }
      case 'hint':
        return bodyLine('marker', text, width);
      case 'warning':
        return bodyLine('notice', text, width);
      default:
        return bodyLine('row', text, width);
    }
  };
  if (total <= height) return lines.map((_, index) => lineAt(index));
  const { start, end, visibleStart, visibleEnd } = reportWindow(total, offset, height);
  const out: SheetLine[] = [];
  for (let index = start; index < end; index += 1) {
    if (index < visibleStart)
      out.push(bodyLine('marker', `  ${glyph('moreAbove')} ${String(start + 1)} more`, width));
    else if (index >= visibleEnd)
      out.push(
        bodyLine('marker', `  ${glyph('moreBelow')} ${String(total - end + 1)} more`, width),
      );
    else out.push(lineAt(index));
  }
  return out;
}

/** A list's heading as it is drawn, in the glyph form in force: the mark, unless it is the very word of the status, then the text. */
function headingText(heading: PopupHeading): string {
  const mark = glyph(heading.status);
  const lead = mark === heading.statusWord ? '' : `${mark} `;
  return `${lead}${popupText(heading.text)}`;
}

/**
 * The rows a report is drawn in by {@link popupBody} in `geometry`: the body's rows less the filter line, and, unless the report is a `page` of
 * text to read, at most the list window. A report of more lines than this overflows its page (it scrolls, and the legend names `↑/↓ scroll`).
 */
export function reportPageRows(
  geometry: Pick<PopupBoxGeometry, 'bodyRows' | 'listRows'>,
  hasFilter: boolean,
  page = false,
): number {
  const free = Math.max(1, geometry.bodyRows - (hasFilter ? 1 : 0));
  return page ? free : Math.min(free, geometry.listRows);
}

/** The furthest a report of `total` lines scrolls in a body of `height` rows. */
export function reportMaxOffset(total: number, height: number): number {
  return Math.max(0, total - height);
}

/**
 * The body rows of `content` in a body of `bodyRows` rows, a list in at most `listRows` of them (fewer inline): what the frame draws between
 * its rail and its legend. `elapsed` is the loading clock's text (the host's display value; absent inline, where nothing ticks).
 */
function inputRow(state: PopupBodyState, input: string, width: number): string {
  const caret = glyph('caret');
  const label = state.entryLabel;
  const value = popupText(state.entryDisplay?.(input) ?? input);
  const prefix = popupText(label ?? (state.integerEntry === true ? 'Value' : 'Filter')) + ': ';
  const available = width - displayWidth(prefix + caret);
  const used = displayWidth(value);
  const visible =
    used <= available
      ? value
      : cutMark() +
        sliceDisplayColumns(value, Math.max(0, used - available + cutMark().length + 1), used);
  return prefix + visible + caret;
}

export function popupBody(
  content: PopupContent,
  state: PopupBodyState,
  geometry: Pick<PopupBoxGeometry, 'bodyRows' | 'listRows' | 'innerWidth'>,
  elapsed?: string,
): PopupBody {
  const width = geometry.innerWidth;
  const lines: SheetLine[] = [];
  if (state.filter !== undefined)
    lines.push(bodyLine('row', inputRow(state, state.filter, width), width));
  const notice =
    content.safetyNotice === undefined
      ? []
      : warningRows(content.safetyNotice, width).map((text) => bodyLine('notice', text, width));
  const available = geometry.bodyRows - notice.length;
  const room = Math.max(1, available - lines.length);
  switch (content.kind) {
    case 'loading': {
      const clock = elapsed === undefined ? '' : `  ${elapsed}`;
      lines.push(bodyLine('message', `${popupText(content.what)}${cutMark()}${clock}`, width));
      break;
    }
    case 'empty':
    case 'error': {
      // Both sentences whole, wrapped to the row; only a popup that has no more rows cuts them, the last row it keeps ending in the ellipsis.
      const { what, next } = stateRows(content, width);
      const wrapped: SheetLine[] = [
        ...what.map((text) =>
          bodyLine(content.kind === 'error' ? 'failed' : 'message', text, width),
        ),
        ...next.map((text) => bodyLine('text', text, width)),
      ];
      if (wrapped.length > room) {
        const kept = wrapped.slice(0, room);
        const last = kept.at(-1);
        if (last !== undefined)
          kept[kept.length - 1] = bodyLine(last.kind, `${last.text}${cutMark()}`, width);
        lines.push(...kept);
      } else lines.push(...wrapped);
      break;
    }
    case 'list': {
      const shown = filterListRows(content.rows, state.filter);
      const tabs = content.tabs;
      const hint = tabs && listTabHint(tabs, width, shown[state.selected]);
      if (tabs) {
        const line = tabsLine(tabs.labels, tabs.selected, width);
        lines.push(hint ? appendHint(line, hint, hint.at) : line);
      }
      lines.push(...listLeadRows(content, width));
      lines.push(
        ...listLines(
          shown,
          state.selected,
          bodyPageRows(content, state.filter !== undefined, geometry),
          width,
          content.page === true,
        ),
        ...effectBlock(content.rows, shown[state.selected], width, hint?.preview),
      );
      break;
    }
    case 'report':
      lines.push(
        ...reportLines(
          content.lines,
          content.emphasis,
          state.offset,
          bodyPageRows(content, state.filter !== undefined, geometry),
          width,
        ),
      );
      break;
    case 'form':
      lines.push(...formBody(content, state, room, width));
      break;
    case 'done':
      lines.push(...doneBody(content, room, width));
      break;
  }
  if (notice.length) {
    while (lines.length < available) lines.push(bodyLine('text', '', width));
    return {
      lines: [...lines.slice(0, Math.max(0, available)), ...notice].slice(0, geometry.bodyRows),
    };
  }
  return { lines: lines.slice(0, geometry.bodyRows) };
}

/**
 * A form in a body of `rows` rows: spacious when it fits, else compact; and a form that does not fit even then is drawn cut, its last row a
 * `▼ N more` marker (it offers no `Enter` then: {@link formFits}).
 */
function formBody(
  form: PopupForm,
  state: Pick<PopupBodyState, 'selected' | 'tab'>,
  rows: number,
  width: number,
): SheetLine[] {
  const drawn = formLines(form, state, width, formLayoutFor(form, width, rows));
  if (drawn.length <= rows) return drawn;
  const kept = drawn.slice(0, Math.max(0, rows - 1));
  return [
    ...kept,
    bodyLine('marker', `  ${glyph('moreBelow')} ${String(drawn.length - kept.length)} more`, width),
  ];
}

/** The frame's parts besides its body: the title and origin of its top edge, its steps, and its legend. */
export interface PopupFrameParts {
  /** The command's name (`/doctor`), drawn on the top edge. */
  readonly title: string;
  readonly origin: PopupOrigin;
  /** The steps' names, in order; the rail is drawn for more than one. */
  readonly steps: readonly string[];
  readonly stepIndex: number;
  /**
   * Parallel to `steps`: whether each step before the current one was done (the popup was on it). One that was not is drawn as a step not done
   * (`○`), never `✓`. Absent ⇒ every step before the current one was.
   */
  readonly done?: readonly boolean[] | undefined;
  /**
   * The legend's items and its way back, built from the same constants the key fold reads. Items are dropped from the end when they do not fit
   * (or by `priority`, parallel to `items`, higher kept longer); the way back never is.
   */
  readonly legend: {
    readonly items: readonly LegendItem[];
    readonly exit: LegendExit;
    readonly priority?: readonly number[] | undefined;
  };
  /**
   * The live notification while a popup is open (the host's channel, through the popup host's snapshot), drawn in the legend row for its
   * lifetime in place of the legend's keys, with the way back still at the end (`<notice> · Esc close`): the hint row it is drawn on otherwise
   * is under the popup. Absent ⇒ the legend.
   */
  readonly notice?: string | undefined;
}

/**
 * A row of the frame: the margin, the content clipped to the inner width, then spaces to the frame's width. Spans move with the margin. The
 * content's line separators are folded first, whatever built it: the width measure and the terminal must agree on every cell.
 */
function framedRow(line: SheetLine, geometry: PopupBoxGeometry): SheetLine {
  const margin = ' '.repeat(POPUP_SIDE_MARGIN);
  const content = clipPopupLine(foldLineSeparators(line.text), geometry.innerWidth);
  const spans = line.spans
    ?.map(
      (span): SheetSpan => ({
        ...span,
        from: span.from + margin.length,
        to: span.to + margin.length,
      }),
    )
    .filter((span) => span.from < margin.length + content.length)
    .map((span) =>
      span.to <= margin.length + content.length
        ? span
        : { ...span, to: margin.length + content.length },
    );
  return {
    kind: line.kind,
    ...(line.preview === undefined ? {} : { preview: line.preview }),
    text: padTo(`${margin}${content}`, geometry.width),
    ...(spans === undefined ? {} : { spans }),
  };
}

/**
 * The top edge: ` ─ title ───── from Home · step 2 of 3 ─ `, exactly the frame's width; the title is clipped first. The rule spans the inner
 * width, with the side margin's blank cell at each end: it never touches a word of the body behind the popup (a backdrop drawn without dim,
 * colour off, would read as part of the title row otherwise).
 */
function topEdge(parts: PopupFrameParts, geometry: PopupBoxGeometry): SheetLine {
  const rule = glyph('thinRule');
  const width = geometry.innerWidth;
  const right =
    parts.steps.length > 1
      ? `${originLabel(parts.origin)}${legendSeparator(plainFormInForce())}step ${String(parts.stepIndex + 1)} of ${String(parts.steps.length)}`
      : originLabel(parts.origin);
  // `─ ` + title + ` ` + at least two rules + ` ` + right + ` ─`
  const room = width - displayWidth(right) - 7;
  const title = clipPopupLine(popupText(parts.title), Math.max(1, room));
  const lead = `${rule} ${title} `;
  const tail = ` ${right} ${rule}`;
  const between = Math.max(0, width - displayWidth(lead) - displayWidth(tail));
  const text = clipPopupLine(`${lead}${rule.repeat(between)}${tail}`, width);
  const gutter = ' '.repeat(POPUP_SIDE_MARGIN);
  const at = gutter.length;
  // The rule and the origin are dim; the command's name is what the eye looks for.
  const titleEnd = Math.min(at + text.length, at + 2 + title.length);
  return {
    kind: 'rule',
    text: padTo(`${gutter}${text}`, geometry.width),
    spans: [
      { from: at, to: at + 2, role: 'dim' },
      { from: at + 2, to: titleEnd, role: 'strong' },
      { from: titleEnd, to: at + text.length, role: 'dim' },
    ],
  };
}

/** The bottom edge: the rule over the inner width, the side margin's blank cell at each end (as the top edge). */
function bottomEdge(geometry: PopupBoxGeometry): SheetLine {
  const at = POPUP_SIDE_MARGIN;
  return {
    kind: 'rule',
    text: padTo(
      `${' '.repeat(at)}${glyph('thinRule').repeat(geometry.innerWidth)}`,
      geometry.width,
    ),
    spans: [{ from: at, to: at + geometry.innerWidth, role: 'dim' }],
  };
}

/**
 * How a rail node is drawn: the current step strong, a step before it that was done (visited, {@link PopupFrameParts.done}) with the
 * completed glyph, and every other step, one the popup opened past included, as a step not done.
 */
function railNode(
  parts: PopupFrameParts,
  index: number,
): { readonly glyph: GlyphRole; readonly role: SheetRole } {
  if (index === parts.stepIndex) return { glyph: 'currentStep', role: 'strong' };
  if (index < parts.stepIndex && parts.done?.[index] !== false)
    return { glyph: 'completed', role: 'ok' };
  return { glyph: 'pending', role: 'dim' };
}

/** The rail: `✓ done ╌╌ ◉ current ╌╌ ○ to come`, each node's glyph from the table by its state. */
function rail(parts: PopupFrameParts, geometry: PopupBoxGeometry): SheetLine {
  const spans: SheetSpan[] = [];
  let text = '';
  const join = ` ${glyph('railLine').repeat(2)} `;
  parts.steps.forEach((name, index) => {
    if (index > 0) {
      spans.push({ from: text.length, to: text.length + join.length, role: 'dim' });
      text += join;
    }
    const look = railNode(parts, index);
    const node = `${glyph(look.glyph)} ${popupText(name)}`;
    spans.push({ from: text.length, to: text.length + node.length, role: look.role });
    text += node;
  });
  return framedRow({ kind: 'row', text, spans }, geometry);
}

/**
 * The legend row while a notification is live ([ADR-0148](../../../../docs/decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
 * §1.4: the legend always ends with the way back): the notification, then the separator and the step's way back, whole. The notification
 * is what is cut, with the ellipsis, when the two do not fit the inner width together (`POPUP_NOTICE_MAX_COLUMNS` is the room it has beside
 * `Esc close` at the floor); it is never wrapped (the frame's height is the geometry's). Its line separators are folded by `framedRow` (one
 * unit for one: the measure is the same before and after).
 */
function noticeRow(notice: string, exit: LegendExit, geometry: PopupBoxGeometry): SheetLine {
  const plain = plainFormInForce();
  const separator = legendSeparator(plain);
  const way = `${separator}${legend([], exit, plain)}`;
  const room = Math.max(1, geometry.innerWidth - displayWidth(way));
  const said = clipPopupLine(notice, room);
  const at = said.length + separator.length;
  const spans: SheetSpan[] = [
    { from: said.length, to: at, role: 'dim' },
    ...legendSpans([], exit, plain).map((span) => ({
      ...span,
      from: span.from + at,
      to: span.to + at,
    })),
  ];
  return framedRow({ kind: 'notice', text: `${said}${way}`, spans }, geometry);
}

/**
 * How long a legend item is kept when the row does not fit (higher is kept longer): the keys that leave to the last (they are how out); a key
 * that waits (`LegendKey.wait`: its guard holds it, `(wait)`) next, before every other key, so the row still says which key answers and that it
 * is not taken yet (the maintainer's ruling of 2026-11-26: the longer part drops a key that matters less, such as a chord's `[Ctrl+N]`, which
 * `Esc` also gives); then `priority` (default: from the end).
 */
function keptFor(
  item: LegendItem,
  index: number,
  count: number,
  priority: readonly number[] | undefined,
): number {
  if ('keys' in item && (item.keys === 'Ctrl+C' || item.keys === 'Esc'))
    return Number.MAX_SAFE_INTEGER;
  if ('keys' in item && item.wait === true) return Number.MAX_SAFE_INTEGER - 1;
  return priority?.[index] ?? count - index;
}

/**
 * The items a legend keeps in a row of `innerWidth` columns (the ONE fit of a popup's legend row): a text item made inert, the keys that leave
 * kept to the last (they are how out), a key that waits next, and the others dropped from the lowest `priority` (default: from the end) first
 * ({@link keptFor}). What the legend row draws, and what a native chord step asks to know whether its answer is on the row
 * (`native-popup-body.ts`).
 */
export function fittedLegendItems(
  parts: PopupFrameParts['legend'],
  innerWidth: number,
): readonly LegendItem[] {
  const items = parts.items.map((item) =>
    'text' in item ? { text: inertLegendText(sanitizeInline(item.text)) } : item,
  );
  return fitLegend(
    [],
    items.map((item, index) => ({
      item,
      priority: keptFor(item, index, items.length, parts.priority),
    })),
    parts.exit,
    innerWidth,
    displayWidth,
    plainFormInForce(),
  );
}

/**
 * The legend, fitted to the inner width: the way back is always kept and the other items go from the end first. While a notification is live
 * the row draws it in place of the other items ({@link noticeRow}).
 */
function legendRow(parts: PopupFrameParts, geometry: PopupBoxGeometry): SheetLine {
  if (parts.notice !== undefined) return noticeRow(parts.notice, parts.legend.exit, geometry);
  const kept = fittedLegendItems(parts.legend, geometry.innerWidth);
  return framedRow(
    {
      kind: 'legend',
      text: legend(kept, parts.legend.exit, plainFormInForce()),
      spans: legendSpans(kept, parts.legend.exit, plainFormInForce()),
    },
    geometry,
  );
}

/**
 * The popup's rows: exactly `geometry.height` of them, each exactly `geometry.width` wide. The body is padded with blank rows to its height,
 * or cut to it; nothing a body says can make the frame taller or wider (the measured-frame check refuses a frame that is either).
 */
export function popupFrameLines(
  parts: PopupFrameParts,
  body: PopupBody,
  geometry: PopupBoxGeometry,
): readonly SheetLine[] {
  const blank: SheetLine = { kind: 'row', text: ' '.repeat(geometry.width) };
  const bodyRows = body.lines.slice(0, geometry.bodyRows).map((line) => framedRow(line, geometry));
  while (bodyRows.length < geometry.bodyRows) bodyRows.push(blank);
  return [
    topEdge(parts, geometry),
    ...(geometry.railRows > 0 ? [rail(parts, geometry)] : []),
    ...bodyRows,
    legendRow(parts, geometry),
    bottomEdge(geometry),
  ];
}

/**
 * The keys a notice in a popup's place names: the popup's own leaving keys on its step (`[Ctrl+C] close` where `Esc` does not close) and its
 * way back, so the notice says what they do there. Every other key does nothing on a frame nobody can see.
 */
export function popupNoticeLegend(parts: {
  readonly items: readonly LegendItem[];
  readonly exit: LegendExit;
}): { readonly items: readonly LegendItem[]; readonly exit: LegendExit } {
  return {
    items: parts.items.filter(
      (item) => 'keys' in item && (item.keys === 'Esc' || item.keys === 'Ctrl+C'),
    ),
    exit: parts.exit,
  };
}

/**
 * Why a popup is drawn as a notice: the terminal is below the floor, it has no room for this popup now (`no-room`: a larger terminal would hold
 * it), or what the popup would show does not fit even the largest popup any terminal gives (`too-long`: 76 columns, 21 rows), so enlarging the
 * terminal cannot help.
 */
export type PopupNoticeReason = 'below-floor' | 'no-room' | 'too-long';

/** What a popup says in place of its frame when it cannot be drawn whole. */
export function popupNoticeText(reason: PopupNoticeReason): string {
  if (reason === 'below-floor') return TERMINAL_TOO_SMALL_TEXT;
  return reason === 'no-room'
    ? 'No room for this popup - enlarge the terminal'
    : 'This is too long for a popup';
}

/**
 * The notice a popup draws in place of its frame (§4: below 80×24, or a block with no room): the reason and the way back, each row filled to
 * the terminal's width, `columns`, so the notice is opaque as the frame is and no cell of the body it covers is left at the end of its rows.
 */
export function popupNoticeLines(
  reason: PopupNoticeReason,
  keys: { readonly items: readonly LegendItem[]; readonly exit: LegendExit },
  columns: number,
): readonly SheetLine[] {
  const width = Number.isFinite(columns) ? Math.max(1, Math.trunc(columns)) : 1;
  // Keep the complete exit on a separate row when two leaving keys do not fit side by side.
  const indent = width > 16 ? ' ' : '';
  const room = width - indent.length;
  const reasonRows = wrappedLines(popupNoticeText(reason), room, 3);
  const rows = renderedLegendRows(keys.items, keys.exit, room, displayWidth, plainFormInForce());
  return [
    ...reasonRows.map((text): SheetLine => ({ kind: 'notice', text: padTo(indent + text, width) })),
    ...rows.map(({ text, spans }): SheetLine => {
      const row = clipPopupLine(indent + text, width);
      return {
        kind: 'legend',
        text: padTo(row, width),
        spans: clampSpans(
          spans.map((span) => ({
            ...span,
            from: span.from + indent.length,
            to: span.to + indent.length,
          })),
          row.length,
        ),
      };
    }),
  ];
}
