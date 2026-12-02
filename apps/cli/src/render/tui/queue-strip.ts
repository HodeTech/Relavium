import { flowLine } from './flow-text.js';
import { clipLine } from './sheet-frame.js';
import type { QueuedMessage, QueueState } from './type-ahead-queue.js';
import { displayWidth } from './viewport.js';

const PREVIEW_SOURCE_LIMIT = 512;
interface QueuePreview {
  readonly text: string;
  readonly canRemove: boolean;
}
const previewCache = new WeakMap<QueuedMessage, QueuePreview>();

export function queuePreview(message: QueuedMessage): QueuePreview {
  const cached = previewCache.get(message);
  if (cached !== undefined) return cached;
  const head = message.text.slice(0, PREVIEW_SOURCE_LIMIT + 1).trimStart();
  const newline = head.indexOf('\n');
  const reachesLimit = newline < 0 && message.text.length > PREVIEW_SOURCE_LIMIT;
  const line = reachesLimit ? '' : flowLine(newline < 0 ? head : head.slice(0, newline));
  const canRemove = displayWidth(line.trim()) > 0;
  const preview = {
    canRemove,
    text: canRemove
      ? line
      : reachesLimit && head !== ''
        ? 'Long first line · take back to edit'
        : 'Preview unavailable · take back to edit',
  };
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
    return message === undefined ? '' : clipLine(queuePreview(message).text, columns);
  };
  if (removing) return [...rows, preview(0)];
  if (count <= 3) return [...rows, ...queue.items.map((_, index) => preview(index))];
  return [...rows, preview(0), clipLine(`… ${count - 2} more`, columns), preview(count - 1)];
}
