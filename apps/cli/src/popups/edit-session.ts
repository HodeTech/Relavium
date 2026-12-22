import { sanitizeUntrusted } from '../render/sanitize.js';
import { transcriptDocument } from '../render/tui/chat-projection.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { popupText, wrapRows, type PopupContent, type PopupListRow } from './frame-model.js';
import { COPY_CONTROL, copyPopupText } from './popup-copy.js';
import type { PopupOpenResult } from './popup-host.js';
import { POPUP_TEXT_COLUMNS, scrubPopupText } from './popup-text.js';
import type { ReportOpenRequest, ReportsPort } from './report-port.js';

type TranscriptPort = NonNullable<ReportsPort['edit']>;
const LABELS = { user: 'You', assistant: 'Assistant', tools: 'Tools', notice: 'Note' };
const MAX_ENTRIES = 500;
const MAX_TEXT = 256 * 1024;
const MAX_LINES = 8192;

function entryDocument(entry: ReturnType<TranscriptPort['read']>['transcript'][number]) {
  // Mask the original before transcript formatting removes control boundaries.
  return transcriptDocument([
    entry.role === 'tools' ? entry : { ...entry, text: sanitizeUntrusted(entry.text) },
  ]);
}
// Keep only complete entries. Scrub the entire document for each entry before
// splitting lines, measuring a preview or building the filter's search fields.
function transcriptIndex({ transcript, viewBoundary }: ReturnType<TranscriptPort['read']>) {
  const rows: PopupListRow[] = [];
  const entries = new Map<string, { label: string; text: string }>();
  let remaining = MAX_TEXT;
  let remainingLines = MAX_LINES;
  for (let i = transcript.length - 1; i >= 0 && rows.length < MAX_ENTRIES; i--) {
    const entry = transcript[i];
    if (!entry || entry.text.length > remaining) break;
    const document = entryDocument(entry);
    if (document.length > remaining) break;
    const lines = sanitizeUntrusted(document).split('\n', remainingLines + 1);
    if (lines.length > remainingLines) break;
    // The popup's Unicode fold can form a new sensitive token. Check the complete result again.
    const text = sanitizeUntrusted(
      lines.map((line) => (line ? popupText(scrubPopupText(line)) : '')).join('\n'),
    );
    const cost = Math.max(document.length, text.length);
    if (cost > remaining) break;
    remaining -= cost;
    remainingLines -= lines.length;
    const id = String(i);
    const label = LABELS[entry.role] + ' · ' + String(i + 1);
    entries.set(id, { label, text });
    rows.push({ id, label, detail: clipLine(text.replace(/\s+/gu, ' ').trim(), 96), match: text });
  }
  const lead = [
    rows.length < transcript.length
      ? `Latest ${rows.length} of ${transcript.length} entries · /scrollback for all`
      : 'Read only · Newest first · Type to search',
    viewBoundary,
  ]
    .filter(Boolean)
    .join(' · ');
  const emptyIndex = (): PopupContent => ({
    kind: 'empty',
    what: transcript.length
      ? 'Latest entry too large for search.'
      : 'This view has no messages yet.',
    next: transcript.length
      ? ['Use /scrollback to read the current view.', viewBoundary].filter(Boolean).join(' ')
      : (viewBoundary ?? 'Send a message, then open /edit again.'),
  });
  const content: PopupContent = rows.length ? { kind: 'list', rows, lead } : emptyIndex();
  return { entries, content };
}

/** The local reader has no file, editor, history or model capability. */
export function openTranscriptPopup(
  { host, port, origin }: ReportOpenRequest,
  edit: TranscriptPort,
): PopupOpenResult {
  const { entries, content } = transcriptIndex(edit.read());
  let selected: string | undefined;
  return host.openForUser(
    {
      id: 'edit',
      title: 'Chat transcript',
      origin,
      rail: 'path',
      steps: [
        { name: 'Entries', content, ...(entries.size ? { filter: true, enter: 'read' } : {}) },
        {
          name: 'Read only',
          back: 0,
          content: { kind: 'report', page: true, lines: [] },
          controls: [COPY_CONTROL],
        },
      ],
    },
    {
      enter(context, row) {
        if (!row || context.stepIndex() !== 0) return;
        const item = entries.get(row.id);
        if (!item) return;
        selected = item.text;
        context.setContent(1, {
          kind: 'report',
          page: true,
          emphasis: new Map([[0, 'heading']]),
          lines: [
            item.label,
            ...item.text.split('\n').flatMap((line) => wrapRows(line, POPUP_TEXT_COLUMNS)),
          ],
        });
        context.goToStep(1);
      },
      control(context, key) {
        if (key === 'c' && context.stepIndex() === 1 && selected !== undefined)
          copyPopupText(context, port, 'Entry', selected);
      },
    },
  );
}
