/**
 * A key row a card draws, as text and as the stretches a view colours
 * ([ADR-0145](../../../../../docs/decisions/0145-the-cli-has-one-surface-language.md) §3).
 *
 * The cards of a consent path (the approval card, the question card, the checkpoint card) lay their keys out over TWO rows: the answers
 * on the first, and on the second the refusals with the key that leaves. {@link legend} always ends in the key that leaves, so the first
 * row of such a block cannot be built by it alone. These three constructors build a row from the same items and the same spans the
 * builder gives, so a row carries the builder's brackets, separator and roles whether or not it carries the exit:
 *
 * - {@link exitRow}: items and the key that leaves, by `legend` and `legendSpans`;
 * - `legendItems` of `legend.ts`: items only (the grants row);
 * - {@link sentenceRow}: a sentence in the place of a legend (the question a wider grant asks, the lock that says Allow is off), in the normal foreground.
 *
 * Framework-free and pure.
 */

import {
  exitKey,
  fitLegend,
  legend,
  legendSpans,
  legendSeparator,
  type LegendExit,
  type LegendItem,
  type LegendKey,
  type LegendRender,
} from './legend.js';
import { clipLine, type SheetRole } from './sheet-frame.js';
import { displayWidth } from './viewport.js';

/** The row of `items` and the key that leaves, exactly as {@link legend} and {@link legendSpans} write it. */
export function exitRow(
  items: readonly LegendItem[],
  exit: LegendExit,
  plain = false,
): LegendRender {
  return { text: legend(items, exit, plain), spans: legendSpans(items, exit, plain) };
}

/** Reserve the close action before offering a picker's other shortcuts. */
export function pickerLegend(
  navigate: LegendKey,
  accept: LegendKey,
  columns: number | undefined,
  plain: boolean,
): LegendRender {
  const exit = exitKey.close();
  const room = columns ?? Number.POSITIVE_INFINITY;
  const items = fitLegend(
    [],
    [
      { item: navigate, priority: 1 },
      { item: accept, priority: 2 },
    ],
    exit,
    room,
    displayWidth,
    plain,
  );
  return exitRow(items, exit, plain);
}

/** A persistent notification may yield space to the action, never the other way round. */
export function noticeWithExit(
  notice: string,
  exit: LegendExit,
  columns: number,
  plain: boolean,
  canUseLead = false,
): LegendRender & { readonly lead?: string } {
  const action = exitRow([], exit, plain);
  const room = columns - displayWidth(action.text) - displayWidth(legendSeparator(plain));
  if (canUseLead && displayWidth(notice) > room)
    return { ...action, lead: clipLine(notice, columns, plain ? '...' : '…') };
  return room > 0 && notice
    ? exitRow([{ text: clipLine(notice, room, plain ? '...' : '…') }], exit, plain)
    : action;
}

/** A sentence drawn where a legend would be: normal foreground, no keys. */
export function sentenceRow(text: string): LegendRender {
  return { text, spans: text.length === 0 ? [] : [{ from: 0, to: text.length, role: 'body' }] };
}

/** The row cut at its spans' edges: each stretch of text with the role it is drawn in. A stretch no span covers is dim. */
export function rowSegments(
  row: LegendRender,
): readonly { readonly text: string; readonly role: SheetRole }[] {
  const out: { text: string; role: SheetRole }[] = [];
  let at = 0;
  for (const span of [...row.spans].sort((a, b) => a.from - b.from)) {
    const from = Math.max(span.from, at);
    const to = Math.min(span.to, row.text.length);
    if (to <= from) continue;
    if (from > at) out.push({ text: row.text.slice(at, from), role: 'dim' });
    out.push({ text: row.text.slice(from, to), role: span.role });
    at = to;
  }
  if (at < row.text.length) out.push({ text: row.text.slice(at), role: 'dim' });
  return out;
}
