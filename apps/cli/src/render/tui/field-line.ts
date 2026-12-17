import { POPUP_FLOOR, popupInnerWidth } from '../../popups/geometry.js';
import { sanitizeInline } from '../sanitize.js';
import type { SheetLine } from './sheet-frame.js';
import { displayWidth, measuredClusters } from './viewport.js';

const prefix = '> ';
// The longest position for a 4,096-unit value, with a continuation on each side.
const maxCell =
  popupInnerWidth(POPUP_FLOOR.columns, 'standard') - prefix.length - '……  4097/4097'.length;

/** Admission for ordinary text only. A single indivisible grapheme can
 * exceed even a whole terminal row. Test the resulting edit because a
 * joiner can connect text on either side. Never measure a password. */
export function fieldFits(text: string): boolean {
  if (!/[^\x20-\x7e]/u.test(text)) return true;
  for (const part of measuredClusters(text)) if (part.width > maxCell) return false;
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
  const parts = Array.from(measuredClusters(text));
  const found = parts.findIndex((part) => part.index >= cursor);
  const at = found < 0 ? parts.length : found;
  const cell = parts[at];
  // Below the supported size keep the cell bounded even if the host
  // asks for a projection during a resize.
  if (width < prefix.length + 3) return { kind: 'row', text: width > 0 ? '?' : '' };
  const available = width - prefix.length;
  const position =
    field.kind === 'text' && available > 22 && displayWidth(text) + 1 > available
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
  const before =
    prefix +
    (start > 0 ? '…' : '') +
    text.slice(parts[start]?.index ?? text.length, cell?.index ?? text.length);
  const after =
    text.slice(parts[at + 1]?.index ?? text.length, parts[end]?.index ?? text.length) +
    (end < parts.length ? '…' : '');
  return {
    kind: 'row',
    text: before + caret + after + position,
    spans: [
      { from: before.length, to: before.length + caret.length, role: 'strong', selected: true },
    ],
  };
}
