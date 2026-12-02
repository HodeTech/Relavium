import { flowLine } from './flow-text.js';
import { clipLine } from './sheet-frame.js';
import type { QueuedMessage, QueueState } from './type-ahead-queue.js';
import { displayWidth } from './viewport.js';

const PREVIEW_SOURCE_LIMIT = 512;
const previewCache = new WeakMap<QueuedMessage, string>();

function previewText(message: QueuedMessage): string {
  const cached = previewCache.get(message);
  if (cached !== undefined) return cached;
  const head = message.text.slice(0, PREVIEW_SOURCE_LIMIT + 1);
  const newline = head.indexOf('\n');
  const preview =
    newline < 0 && head.length > PREVIEW_SOURCE_LIMIT
      ? 'Long first line · take back to edit'
      : flowLine(newline < 0 ? head : head.slice(0, newline));
  previewCache.set(message, preview);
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
      ? 'preparing next'
      : queue.continueAfterStop
        ? 'continuing after stop'
        : queue.paused
          ? 'paused'
          : undefined;
  const waiting = `${count} message${count === 1 ? '' : 's'} waiting`;
  const base = status === undefined ? waiting : `${waiting} · ${status}`;
  let title = base;
  if (auto && (!queue.paused || queue.continueAfterStop)) {
    const autoState = `${base} · auto can continue without asking`;
    title = displayWidth(autoState) <= columns ? autoState : `${count} waiting · auto unasked`;
  } else if (auto && queue.paused && count > 1) {
    const resumed = `${base} · resume can run unasked`;
    title = displayWidth(resumed) <= columns ? resumed : `${count} paused · resume unasked`;
  }
  const rows = [clipLine(title, columns)];
  const preview = (index: number): string => {
    const message = queue.items[index];
    return message === undefined ? '' : clipLine(previewText(message), columns);
  };
  if (removing) return [...rows, preview(0)];
  if (count <= 3) return [...rows, ...queue.items.map((_, index) => preview(index))];
  return [...rows, preview(0), clipLine(`… ${count - 2} more`, columns), preview(count - 1)];
}
