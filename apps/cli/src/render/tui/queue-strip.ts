import { flowLine } from './flow-text.js';
import { clipLine } from './sheet-frame.js';
import type { QueueState } from './type-ahead-queue.js';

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
  const guidance = auto && !queue.paused ? ' · auto can continue without asking' : '';
  const rows = [clipLine(`Queued ${count} · ${status}${guidance}`, columns)];
  const preview = (index: number): string => {
    const draft = queue.items[index]?.text ?? '';
    const newline = draft.indexOf('\n');
    const first = newline < 0 ? draft : draft.slice(0, newline);
    return clipLine(`${index + 1}  ${flowLine(first)}`, columns);
  };
  if (count <= 3) return [...rows, ...queue.items.map((_, index) => preview(index))];
  return [...rows, preview(0), clipLine(`… ${count - 2} more`, columns), preview(count - 1)];
}
