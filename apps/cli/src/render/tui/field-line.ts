import { POPUP_FLOOR, popupInnerWidth } from '../../popups/geometry.js';
import { sanitizeInline } from '../sanitize.js';
import type { EditorState } from './chat-input.js';
import { escapeScreenText, isNarrowEmojiBase, screenText } from './screen-text.js';
import type { SheetLine } from './sheet-frame.js';
import { displayWidth, measuredClusters, type MeasuredCluster } from './viewport.js';

/**
 * The characters a native text or masked field refuses besides the controls the display floor strips (`sanitizeInline`): the ones the `/run`
 * confirmation (`flowLine`) removes or folds when it shows a value, so the question would show another string than the one started (round 2
 * sittings #2 and #3: `a<ch>b` was started while `ab` was asked about). A CLOSED table of named, inclusive code-point ranges, never a Unicode
 * property, so what a field takes cannot change with the runtime's Unicode tables; `native-prompt-field-characters.test.ts` presses every code
 * point of every range. Two groups:
 *
 * - **Invisible and format characters**, which the confirmation removes: the soft hyphen, the combining grapheme joiner, the Hangul fillers,
 *   the Mongolian vowel separator, the zero-width space, the line and paragraph separators (folded to a space), the word joiner, the invisible
 *   operators, the byte-order mark, the interlinear annotation characters, the musical format characters and the tag characters.
 * - **Spaces the confirmation folds to an ordinary space** (its compatibility fold): the no-break space, the typographic spaces from the en
 *   quad to the hair space, the narrow no-break space, the medium mathematical space and the ideographic space. A value shown with another
 *   space than the one started is the same class. No field needs one: the pricing id and rates are a model id and numbers, a provider key
 *   and a gate's secret hold none, a `/run` input is typed with the ordinary space, and the import path's review step shows the path through
 *   the same fold (a file whose name holds one is renamed first).
 *
 * NOT here, on purpose: the zero-width non-joiner U+200C and joiner U+200D and the emoji presentation selector U+FE0F. Text really uses them
 * (an emoji sequence, scripts such as Persian and the Indic ones), so they are typed as they are; the confirmation drops them (an emoji
 * sequence may draw as its parts there), an invisible difference that does not change the words the person reads.
 */
const FIELD_REFUSED_RANGES: readonly (readonly [name: string, first: number, last: number])[] = [
  ['soft hyphen', 0xad, 0xad],
  ['combining grapheme joiner', 0x34f, 0x34f],
  ['Hangul choseong and jungseong fillers', 0x115f, 0x1160],
  ['Mongolian vowel separator', 0x180e, 0x180e],
  ['zero-width space', 0x200b, 0x200b],
  ['line and paragraph separators', 0x2028, 0x2029],
  ['word joiner', 0x2060, 0x2060],
  ['invisible function application, times, separator and plus', 0x2061, 0x2064],
  ['Hangul filler', 0x3164, 0x3164],
  ['byte-order mark', 0xfeff, 0xfeff],
  ['halfwidth Hangul filler', 0xffa0, 0xffa0],
  ['interlinear annotation anchor, separator and terminator', 0xfff9, 0xfffb],
  ['musical symbol format characters', 0x1d173, 0x1d17a],
  ['tag characters', 0xe0000, 0xe007f],
  ['no-break space', 0xa0, 0xa0],
  ['en quad to hair space', 0x2000, 0x200a],
  ['narrow no-break space', 0x202f, 0x202f],
  ['medium mathematical space', 0x205f, 0x205f],
  ['ideographic space', 0x3000, 0x3000],
];
/** Whether a field could not show `text` as it is: a control the display floor strips or folds, or a character of {@link FIELD_REFUSED_RANGES}. */
export function fieldRefuses(text: string): boolean {
  if (sanitizeInline(text) !== text || /[\uD800-\uDFFF]/u.test(text)) return true;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (FIELD_REFUSED_RANGES.some(([, first, last]) => code >= first && code <= last)) return true;
  }
  return false;
}

const prefix = '> ';
// The longest position for a 4,096-unit value, with a continuation on each side.
const maxCell =
  popupInnerWidth(POPUP_FLOOR.columns, 'standard') - prefix.length - '……  4097/4097'.length;

const ordinaryAscii = /^[\x20-\x7e]*$/u;

/** Keep the source index and measure the cells that will actually be drawn.
 * A presentation selector makes a narrow emoji base agree with the terminal.
 * Where the screen filter would discard input, show the code points instead. */
function fieldCell(part: MeasuredCluster, text: string): MeasuredCluster {
  // A literal token opener must remain distinct from a character the
  // terminal cannot display. Keep the cursor on the whole original cell.
  if (part.segment === '<' && text.startsWith('<U+', part.index)) {
    const segment = escapeScreenText(part.segment);
    return { segment, index: part.index, width: segment.length };
  }
  if (ordinaryAscii.test(part.segment)) return part;
  // A wide base plus one skin tone takes at most four cells even if the
  // terminal draws the tone separately. Keep both where the layout paid for both.
  if (part.width >= 4 && /^\p{Emoji_Presentation}\p{Emoji_Modifier}$/u.test(part.segment))
    return part;
  // A dangling joiner can glue the next projected pictograph or keycap
  // into the preceding cell, even when its selector was added by us.
  // Show that joiner explicitly. Keep shaping before letters and joins
  // within a grapheme (e.g. Indic scripts and emoji sequences) intact.
  if (part.segment.endsWith('\u200d')) {
    const next = text.codePointAt(part.index + part.segment.length);
    if (next !== undefined && !/^\p{L}$/u.test(String.fromCodePoint(next))) {
      const segment = escapeScreenText(part.segment);
      return { segment, index: part.index, width: displayWidth(segment) };
    }
  }
  const shown = screenText(part.segment);
  if (shown === part.segment) return part;
  const segment = isNarrowEmojiBase(part.segment) ? shown : escapeScreenText(part.segment);
  return { segment, index: part.index, width: displayWidth(segment) };
}

/** Only a display projection of an ordinary field. Cursor movement, submission
 * and recall always use the original editor. Do not pass a password. */
export function fieldEditorView(editor: EditorState): EditorState {
  if (ordinaryAscii.test(editor.text) && !editor.text.includes('<U+')) return editor;
  let text = '';
  let cursor = 0;
  for (const part of measuredClusters(editor.text)) {
    const cell = fieldCell(part, editor.text);
    text += cell.segment;
    if (part.index < editor.cursor) cursor = text.length;
  }
  return { text, cursor };
}

/** Admission for ordinary text only. A single indivisible grapheme can
 * exceed even a whole terminal row. Test the resulting edit because a
 * joiner can connect text on either side. Never measure a password. */
export function fieldFits(text: string): boolean {
  if (ordinaryAscii.test(text)) return true;
  for (const part of measuredClusters(text))
    if (part.width > maxCell || fieldCell(part, text).width > maxCell) return false;
  return true;
}

/** One visible line around a grapheme caret. Masked fields supply only
 * the bounded display and its relative cursor. The masked buffer never
 * crosses into a view. */
export function fieldLine(
  field: {
    readonly display: string;
    readonly fieldCursor?: number | undefined;
    readonly kind: string;
  },
  width: number,
): SheetLine {
  const text = sanitizeInline(field.display);
  const cursor = field.fieldCursor ?? text.length;
  const parts = Array.from(measuredClusters(text), (part) =>
    field.kind === 'text' ? fieldCell(part, text) : part,
  );
  const found = parts.findIndex((part) => part.index >= cursor);
  const at = found < 0 ? parts.length : found;
  const cell = parts[at];
  // Below the supported size keep the cell bounded even if the host
  // asks for a projection during a resize.
  if (width < prefix.length + 3) return { kind: 'row', text: width > 0 ? '?' : '' };
  const available = width - prefix.length;
  const position =
    field.kind === 'text' &&
    available > 22 &&
    parts.reduce((n, part) => n + part.width, 0) + 1 > available
      ? '  ' + String(at + 1) + '/' + String(parts.length + 1)
      : '';
  const caretText = () => {
    if (cell?.width) {
      if (cell.width > available - position.length - 2) return '?';
      return cell.segment;
    }
    return ' ';
  };
  const caret = caretText();
  const visibleWindow = () => {
    let room = available - position.length - displayWidth(caret);
    let start = at,
      end = at + 1;
    // Prefer the preceding text, with room for content following the caret.
    const leftCost = () => parts[start - 1]?.width ?? 0;
    const rightCost = () => parts[end]?.width ?? 0;
    const fits = (cost: number, left: boolean, right: boolean) =>
      cost + Number(left) + Number(right) <= room;
    while (start > 0 || end < parts.length) {
      const left = start > 0 && fits(leftCost(), start > 1, end < parts.length);
      const right = end < parts.length && fits(rightCost(), start > 0, end + 1 < parts.length);
      if (!left && !right) break;
      if (left && (!right || at - start <= end - at)) {
        room -= leftCost();
        start--;
      } else {
        room -= rightCost();
        end++;
      }
    }
    return { start, end };
  };
  const { start, end } = visibleWindow();
  const slice = (from: number, to: number) =>
    parts
      .slice(from, to)
      .map((part) => part.segment)
      .join('');
  const before = prefix + (start > 0 ? '…' : '') + slice(start, at);
  const after = slice(at + 1, end) + (end < parts.length ? '…' : '');
  return {
    kind: 'row',
    text: before + caret + after + position,
    spans: [
      { from: before.length, to: before.length + caret.length, role: 'strong', selected: true },
    ],
  };
}
