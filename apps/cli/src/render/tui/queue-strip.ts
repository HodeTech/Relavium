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
  actions?: string,
): readonly string[] {
  const messages =
    queue.opening === undefined ? queue.items : [...queue.opening.messages, ...queue.items];
  const count = messages.length;
  if (count === 0) return [];
  const preparing = (queue.opening ?? queue.release)?.messages.length ?? 0;
  const status =
    preparing > 0
      ? 'preparing to send'
      : queue.continueAfterStop
        ? 'continuing after stop'
        : queue.paused
          ? 'paused'
          : undefined;
  const waiting = `${count} message${count === 1 ? '' : 's'} waiting`;
  const later = preparing === 0 ? 0 : count - preparing;
  const base =
    later > 0
      ? `${preparing} preparing to send · ${later} waiting`
      : status === undefined
        ? waiting
        : `${waiting} · ${status}`;
  const compact =
    later > 0
      ? `${preparing} preparing · ${later} waiting`
      : status === undefined
        ? `${count} waiting`
        : `${count} waiting · ${status}`;
  let title = base;
  // Claim space for the running queue controls without clipping the Auto disclosure.
  const suffix = actions === undefined ? '' : ' · ' + actions;
  const available = columns - displayWidth(suffix);
  if (auto) {
    const paused = queue.paused && !queue.continueAfterStop && preparing === 0;
    const candidates = paused
      ? [`${base} · resume can run unasked`, `${count} paused · resume unasked`]
      : [
          `${base} · auto can continue without asking`,
          `${compact} · auto unasked`,
          `${count} waiting · auto unasked`,
        ];
    title =
      candidates.find((candidate) => displayWidth(candidate) <= available) ??
      candidates.find((candidate) => displayWidth(candidate) <= columns) ??
      'auto unasked';
  }
  const rows = [clipLine(displayWidth(title) <= available ? title + suffix : title, columns)];
  const preview = (index: number): string => {
    const message = messages[index];
    return message === undefined ? '' : queuePreview(message, columns).text;
  };
  if (removing && queue.opening === undefined) return [...rows, preview(0)];
  if (count <= 3) return [...rows, ...messages.map((_, index) => preview(index))];
  return [...rows, preview(0), clipLine(`… ${count - 2} more`, columns), preview(count - 1)];
}
