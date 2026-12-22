import { legendItems, legendSeparator, type LegendRender } from './legend.js';
import { sentenceRow } from './legend-row.js';
import { QUEUE_KEYS } from './queue-controls.js';
import { flowLine } from './flow-text.js';
import { clipLine } from './sheet-frame.js';
import type { QueuedMessage, QueueState } from './type-ahead-queue.js';
import { displayWidth, spaceBlankCells } from './viewport.js';

const PREVIEW_SOURCE_LIMIT = 512;
interface QueuePreview {
  readonly text: string;
  readonly canRemove: boolean;
}
const previewCache = new WeakMap<
  QueuedMessage,
  { columns: number; plain: boolean; preview: QueuePreview }
>();

export function queuePreview(message: QueuedMessage, columns: number, plain = false): QueuePreview {
  const cut = plain ? '...' : '…';
  const cached = previewCache.get(message);
  if (cached?.columns === columns && cached.plain === plain) return cached.preview;
  const head = message.text.slice(0, PREVIEW_SOURCE_LIMIT + 1).trimStart();
  const newline = head.indexOf('\n');
  const reachesLimit = newline < 0 && message.text.length > PREVIEW_SOURCE_LIMIT;
  const source = reachesLimit ? '' : flowLine(newline < 0 ? head : head.slice(0, newline));
  // Host glyphs and blank terminal cells must not crowd the readable text out of a preview.
  const line = spaceBlankCells(source).trim();
  const clipped = clipLine(line, columns, cut);
  const shown = clipped !== line && columns > cut.length ? clipped.slice(0, -cut.length) : clipped;
  const canRemove = displayWidth(shown.trim()) > 0;
  const preview = {
    canRemove,
    text: canRemove
      ? clipped
      : clipLine(
          reachesLimit && head !== ''
            ? `Long first line${legendSeparator(plain)}take back to edit`
            : `Preview unavailable${legendSeparator(plain)}take back to edit`,
          columns,
          cut,
        ),
  };
  previewCache.set(message, { columns, plain, preview });
  return preview;
}

export function queueStripRows(
  queue: QueueState,
  columns: number,
  auto: boolean,
  removing = false,
  controls = false,
  plain = false,
): readonly LegendRender[] {
  const separator = legendSeparator(plain);
  const cut = plain ? '...' : '…';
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
      ? `${preparing} preparing to send${separator}${later} waiting`
      : status === undefined
        ? waiting
        : `${waiting}${separator}${status}`;
  const compact =
    later > 0
      ? `${preparing} preparing${separator}${later} waiting`
      : status === undefined
        ? `${count} waiting`
        : `${count} waiting${separator}${status}`;
  let title = base;
  // Claim space for the running queue controls without clipping the Auto disclosure.
  const action = { keys: QUEUE_KEYS, verb: 'Queue' };
  const suffix = controls ? separator + legendItems([action], plain).text : '';
  const available = columns - displayWidth(suffix);
  if (auto) {
    const paused = queue.paused && !queue.continueAfterStop && preparing === 0;
    const candidates = paused
      ? [`${base}${separator}resume can run unasked`, `${count} paused${separator}resume unasked`]
      : [
          `${base}${separator}auto can continue without asking`,
          `${compact}${separator}auto unasked`,
          `${count} waiting${separator}auto unasked`,
        ];
    title =
      candidates.find((candidate) => displayWidth(candidate) <= available) ??
      candidates.find((candidate) => displayWidth(candidate) <= columns) ??
      'auto unasked';
  }
  const rows = [
    controls && displayWidth(title) <= available
      ? legendItems([{ text: title }, action], plain)
      : sentenceRow(clipLine(title, columns, cut)),
  ];
  const preview = (index: number): LegendRender => {
    const message = messages[index];
    return sentenceRow(message === undefined ? '' : queuePreview(message, columns, plain).text);
  };
  if (removing && queue.opening === undefined) return [...rows, preview(0)];
  if (count <= 3) return [...rows, ...messages.map((_, index) => preview(index))];
  return [
    ...rows,
    preview(0),
    sentenceRow(clipLine(`${cut} ${count - 2} more`, columns, cut)),
    preview(count - 1),
  ];
}
