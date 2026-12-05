import {
  NOTE_BOUNDS,
  NoteFrontmatterSchema,
  sanitizeModelBoundText,
  utf8ByteLength,
  type NoteRecord,
  type NoteScope,
} from '@relavium/shared';

const decode = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const FRONTMATTER_LINE = /^(?<key>[a-z]+): (?<value>.+)$/u;
const BARE_TOKEN = /^[A-Za-z0-9_.:+-]+$/u;
const QUOTED_KEYS = new Set(['summary', 'quote']);

export function encodeNote(note: NoteRecord): Buffer {
  const { body, ...frontmatter } = note;
  const fields = NoteFrontmatterSchema.parse(frontmatter);
  const header = Object.entries(fields).flatMap(([key, value]) => {
    if (value === undefined) return [];
    const encoded = QUOTED_KEYS.has(key) || !BARE_TOKEN.test(value) ? JSON.stringify(value) : value;
    return [`${key}: ${encoded}`];
  });
  const bytes = Buffer.from(
    ['---', ...header, '---', ...(body === undefined ? [] : [body]), ''].join('\n'),
  );
  if (parseNote(bytes, note.id, note.scope) === undefined) throw new Error('Invalid note.');
  return bytes;
}

export function parseNote(bytes: Uint8Array, id: string, scope: NoteScope): NoteRecord | undefined {
  if (bytes.length > NOTE_BOUNDS.fileBytes) return undefined;
  try {
    const lines = decode.decode(bytes).replace(/\r\n/gu, '\n').split('\n');
    if (lines[0] !== '---') return undefined;
    if (lines.at(-1) === '') lines.pop();
    const close = lines.indexOf('---', 1);
    if (close < 2 || lines.length - close > 2) return undefined;

    const fields = new Map<string, unknown>();
    for (const line of lines.slice(1, close)) {
      const match = FRONTMATTER_LINE.exec(line);
      const key = match?.groups?.['key'];
      const raw = match?.groups?.['value'];
      if (key === undefined || raw === undefined || fields.has(key)) return undefined;
      if (QUOTED_KEYS.has(key) && !raw.startsWith('"')) return undefined;
      const value: unknown = BARE_TOKEN.test(raw) ? raw : JSON.parse(raw);
      fields.set(key, value);
    }
    const parsed = NoteFrontmatterSchema.safeParse(Object.fromEntries(fields));
    if (!parsed.success || parsed.data.id !== id || parsed.data.scope !== scope) return undefined;
    const body = lines[close + 1];
    if (body !== undefined && !plainNoteLine(body, NOTE_BOUNDS.bodyPoints, NOTE_BOUNDS.bodyBytes))
      return undefined;
    if (!plainNoteLine(parsed.data.summary, NOTE_BOUNDS.summaryPoints)) return undefined;
    if (parsed.data.quote !== undefined && !plainNoteLine(parsed.data.quote, NOTE_BOUNDS.quoteMax))
      return undefined;
    return { ...parsed.data, ...(body === undefined || body === '' ? {} : { body }) };
  } catch {
    return undefined;
  }
}

export function plainNoteLine(value: string, maxPoints: number, maxBytes = maxPoints * 4): boolean {
  return (
    [...value].length <= maxPoints &&
    utf8ByteLength(value) <= maxBytes &&
    !/[\r\n]/u.test(value) &&
    sanitizeModelBoundText(value, { singleLine: true }).findings.length === 0
  );
}

export function decodeNotesJson(bytes: Uint8Array): unknown {
  return JSON.parse(decode.decode(bytes));
}

export function encodeNotesJson(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value) + '\n');
}

export function localNoteDay(time: number): string {
  const date = new Date(time);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function isNoteStale(note: NoteRecord, staleDays: number, now: number): boolean {
  if (note.status !== 'active' || staleDays === 0) return false;
  const touched = note.touched ?? localNoteDay(Date.parse(note.created));
  const today = localNoteDay(now);
  // Compare calendar days independently of daylight saving transitions.
  return Date.parse(today) - Date.parse(touched) > staleDays * 86_400_000;
}
