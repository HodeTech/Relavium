import { POPUP_FLOOR, popupInnerWidth } from '../../popups/geometry.js';
import { sanitizeInline } from '../sanitize.js';
import type { EditorState } from './chat-input.js';
import { escapeScreenText, isNarrowEmojiBase, screenText } from './screen-text.js';
import type { SheetLine } from './sheet-frame.js';
import { displayWidth, measuredClusters, type MeasuredCluster } from './viewport.js';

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
  const caret = cell?.width
    ? cell.width > available - position.length - 2
      ? '?'
      : cell.segment
    : ' ';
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
