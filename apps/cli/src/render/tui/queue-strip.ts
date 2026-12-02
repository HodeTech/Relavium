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
): readonly string[] {
  const count = queue.items.length;
  if (count === 0) return [];
  const status =
    queue.release !== undefined
      ? 'preparing next message'
      : queue.paused
        ? 'paused'
        : 'next after a clean turn';
  const base = `Queued ${count} · ${status}`;
  const autoState = `Queued ${count} · ${queue.release === undefined ? 'after clean turn' : 'preparing'} · auto can continue without asking`;
  let title = base;
  if (auto && !queue.paused)
    title = displayWidth(autoState) <= columns ? autoState : `Queued ${count} · auto unasked`;
  else if (auto && queue.paused && count > 1) {
    const resumed = `${base} · resume can run unasked`;
    title = displayWidth(resumed) <= columns ? resumed : `${count} paused · resume unasked`;
  }
  const rows = [clipLine(title, columns)];
  const preview = (index: number): string => {
    const message = queue.items[index];
    return clipLine(`${index + 1}  ${message === undefined ? '' : previewText(message)}`, columns);
  };
  if (count <= 3) return [...rows, ...queue.items.map((_, index) => preview(index))];
  return [...rows, preview(0), clipLine(`… ${count - 2} more`, columns), preview(count - 1)];
}
