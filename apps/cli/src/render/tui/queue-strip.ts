import { flowLine } from './flow-text.js';
import { clipLine } from './sheet-frame.js';
import type { QueuedMessage, QueueState } from './type-ahead-queue.js';
import { BLANK_DISPLAY_CODE_POINTS, displayWidth } from './viewport.js';

const PREVIEW_SOURCE_LIMIT = 512;
const BLANK_DISPLAY_CELLS = new RegExp(
  `[${String.fromCodePoint(...BLANK_DISPLAY_CODE_POINTS)}]`,
  'gu',
);
interface QueuePreview {
  readonly text: string;
  readonly canRemove: boolean;
}
const previewCache = new WeakMap<QueuedMessage, { columns: number; preview: QueuePreview }>();

export function queuePreview(message: QueuedMessage, columns: number): QueuePreview {
  const cached = previewCache.get(message);
  if (cached?.columns === columns) return cached.preview;
  const head = message.text.slice(0, PREVIEW_SOURCE_LIMIT + 1).trimStart();
  const newline = head.indexOf('\n');
  const reachesLimit = newline < 0 && message.text.length > PREVIEW_SOURCE_LIMIT;
  const source = reachesLimit ? '' : flowLine(newline < 0 ? head : head.slice(0, newline));
  // Host glyphs and blank terminal cells must not crowd the readable text out of a preview.
  const line = source.replace(BLANK_DISPLAY_CELLS, ' ').trim();
  const clipped = clipLine(line, columns);
  const shown = clipped !== line && columns > 1 ? clipped.slice(0, -1) : clipped;
  const canRemove = displayWidth(shown.trim()) > 0;
  const preview = {
    canRemove,
    text: canRemove
      ? clipped
      : clipLine(
          reachesLimit && head !== ''
            ? 'Long first line · take back to edit'
            : 'Preview unavailable · take back to edit',
          columns,
        ),
  };
  previewCache.set(message, { columns, preview });
  return preview;
}

export function queueStripRows(
  queue: QueueState,
  columns: number,
  auto: boolean,
  removing = false,
): readonly string[] {
  const count = queue.items.length;
  if (count === 0) return [];
  const status =
    queue.release !== undefined
      ? 'preparing to send'
      : queue.continueAfterStop
        ? 'continuing after stop'
        : queue.paused
          ? 'paused'
          : undefined;
  const waiting = `${count} message${count === 1 ? '' : 's'} waiting`;
  const base = status === undefined ? waiting : `${waiting} · ${status}`;
  const compact = status === undefined ? `${count} waiting` : `${count} waiting · ${status}`;
  let title = base;
  if (auto && (!queue.paused || queue.continueAfterStop)) {
    const autoState = `${base} · auto can continue without asking`;
    title = displayWidth(autoState) <= columns ? autoState : `${compact} · auto unasked`;
  } else if (auto && queue.paused) {
    const resumed = `${base} · resume can run unasked`;
    title =
      displayWidth(resumed) <= columns
        ? resumed
        : queue.release === undefined
          ? `${count} paused · resume unasked`
          : `${compact} · auto unasked`;
  }
  const rows = [clipLine(title, columns)];
  const preview = (index: number): string => {
    const message = queue.items[index];
    return message === undefined ? '' : queuePreview(message, columns).text;
  };
  if (removing) return [...rows, preview(0)];
  if (count <= 3) return [...rows, ...queue.items.map((_, index) => preview(index))];
  return [...rows, preview(0), clipLine(`… ${count - 2} more`, columns), preview(count - 1)];
}
