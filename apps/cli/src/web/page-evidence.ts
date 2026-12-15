import { z } from 'zod';
import { codePointBoundary } from '../render/output-masking.js';
import { sanitizeUntrusted, sanitizeUntrustedInline } from '../render/sanitize.js';
import { searchDestination } from './search-evidence.js';

const input = z.object({ url: z.string().min(1).max(4096) }).strict();

export function pageRequest(raw: unknown) {
  const args = input.safeParse(raw);
  if (!args.success) return undefined;
  const destination = searchDestination(args.data.url);
  if (!destination) return undefined;
  const url = destination.split('#', 1)[0];
  return url ? Object.freeze({ url }) : undefined;
}

const maxBytes = 16 * 1024;
const maxLines = 400;
export type PageType = 'text/plain' | 'text/markdown' | 'application/json' | 'text/html';
interface Passage {
  readonly rows?: ReadonlySet<number>;
  readonly text: string;
  readonly title: string;
  readonly cut: boolean;
  readonly omitted?: boolean;
}

export interface PageEvidence {
  readonly kind: 'Page read';
  readonly id: string;
  readonly url: string;
  readonly retrieved: string;
  readonly title: string;
  readonly format: PageType;
  readonly excerpt: boolean;
  readonly text: string;
}

// Recognize explicit failure envelopes at the top level. A nested
// example in documentation is not the status of the document itself.
function usableJson(json: unknown) {
  if (!json || typeof json !== 'object') return false;
  if (Array.isArray(json)) return json.length > 0;
  const keys = Object.keys(json);
  let errorCode = false,
    description = false;
  for (const key of keys) {
    const name = key.trim().toLowerCase();
    if (name === 'error' || name === 'errors') return false;
    if (name === 'message' || name === 'detail' || name === 'title') description = true;
    const value: unknown = Reflect.get(json, key);
    if ((name === 'success' || name === 'ok') && value === false) return false;
    if (name !== 'status' && name !== 'statuscode' && name !== 'status_code' && name !== 'code')
      continue;
    if (typeof value !== 'number' && typeof value !== 'string') continue;
    const status = String(value).trim().toLowerCase();
    const failed = /^(?:[45][0-9]{2}|error|failed|failure)$/u.test(status);
    if (failed && name !== 'code') return false;
    if (failed) errorCode = true;
  }
  return keys.length > 0 && !(errorCode && description);
}

async function decode(
  text: string,
  type: PageType,
  signal: AbortSignal,
): Promise<Passage | undefined> {
  // eslint-disable-next-line no-control-regex -- reject binary data before parsing.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text)) return undefined;
  if (type === 'text/html') {
    const { htmlPassage } = await import('./page-html.js');
    return htmlPassage(text, signal);
  }
  if (type === 'application/json') {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (!usableJson(json)) return undefined;
  } else if (/^\s*(?:<!doctype\s+html|<html\b|<script\b|%PDF-)/iu.test(text)) return undefined;
  const limit = 24 * 1024;
  const end = codePointBoundary(text, limit);
  return { text: text.slice(0, end), title: '', cut: text.length > end };
}

// Check both the page label and the visible lead. A successful HTTP
// status alone does not make a sign-in wall or an error document useful.
function unavailable(value: string) {
  const lead = value.trimStart().replace(/^#{1,6}\s+/u, '');
  // A number can also be the subject of a guide. Require a status
  // marker, a standalone code or a recognizable failure heading.
  if (
    /^(?:http(?:\/\d(?:\.\d)?)?\s+(?:(?:status|error)[ :]+)?|(?:status|error)[ :]+)[45]\d\d\b/iu.test(
      lead,
    )
  )
    return true;
  if (/^[45]\d\d(?:[.! ]*(?:$|\n)|\s*[|:–—]|\s+-)/u.test(lead)) return true;
  const heading = lead.replace(/^[45]\d\d[ \t]+/u, '');
  return (
    /^sayfa bulunamadı(?:$|[.!\s])/iu.test(heading) ||
    /^(?:access denied|(?:sign|log) in to continue|page not found|(?:please )?enable javascript|javascript (?:is )?required)\b/iu.test(
      heading,
    ) ||
    /^(?:not found|(?:sign|log) in|bad request|forbidden|unauthorized|authorization required|payment required|request timeout|gone|too many requests|rate limit exceeded|unavailable for legal reasons|bad gateway|gateway timeout|(?:internal )?server error|service (?:temporarily )?unavailable)(?:[.!](?=\s|$)|[.! ]*(?:$|\n)|\s*:|\s+[|–—-])/iu.test(
      heading,
    )
  );
}

// Markdown tables can omit the outside pipes. Only treat lines as
// complete rows after a matching header and a separator of the same width.
function markdownRows(lines: readonly string[]) {
  const rows = new Set<number>();
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/gu, '')
      .split('|');
  let width = 0;
  for (let i = 0; i < lines.length; i++) {
    const columns = cells(lines[i] ?? '');
    if (width && columns.length === width) rows.add(i + 1);
    else width = 0;
    if (
      i > 0 &&
      columns.length > 1 &&
      columns.every((cell) => /^:?-+:?$/u.test(cell.trim())) &&
      cells(lines[i - 1] ?? '').length === columns.length
    )
      width = columns.length;
  }
  return rows;
}

function unfinishedValue(line: string, type: PageType, following: string | undefined) {
  // A Markdown newline is often just a soft wrap. Do not try to
  // interpret every possible annotation following a numeric value.
  // Retain numeric lines before an independent block or list item.
  if (type === 'text/markdown' && /\p{N}/u.test(line)) {
    const boundary =
      following !== undefined && /^\s*(?:$|#{1,6}\s|(?:[-+*]|\d{1,9}[.)])\s|\||>)/u.test(following);
    return !boundary && !/[.!?。！？]\s*$/u.test(line);
  }
  // A unit may follow on a separate line even with markup or a footnote.
  const end = line.replace(/\[(?:sup|sub) [^\]\n]*\]/gu, '').replace(/\]\([^()\n]*\)/gu, ']');
  return !end.trim() || /\p{N}[\p{P}\p{S}\s]*$/u.test(end);
}

/** Cut only between lines or complete sentences. Never end an excerpt
 * mid-value, in a URL or between a quantity and the following unit. */
export async function extractPage(
  raw: Uint8Array,
  type: PageType,
  url: string,
  id: string,
  signal: AbortSignal,
): Promise<PageEvidence | undefined> {
  signal.throwIfAborted();
  if (raw.length > 1024 * 1024) return undefined;
  let decoded: string;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  } catch {
    return undefined;
  }
  const data = await decode(decoded, type, signal);
  signal.throwIfAborted();
  if (!data) return undefined;
  const original = data.text.replace(/\r\n?/gu, '\n');
  const text = sanitizeUntrusted(original).trimEnd();
  const title = sanitizeUntrustedInline(data.title).trim();
  if (!text.trim() || unavailable(text) || unavailable(title)) return undefined;
  const base: PageEvidence = {
    id,
    url,
    kind: 'Page read',
    format: type,
    retrieved: new Date().toISOString(),
    title: title.length > 512 ? '' : title,
    text: '',
    excerpt: false,
  };
  const remaining = maxBytes - Buffer.byteLength(JSON.stringify(base));
  const parts: string[] = [];
  let used = 0;
  let shortened = false;
  const lines = text.split('\n', maxLines + 1);
  for (const line of lines) {
    if (parts.length === maxLines) break;
    const next = Buffer.byteLength(JSON.stringify(line)) - 2 + (parts.length ? 2 : 0);
    if (used + next > remaining) {
      shortened = true;
      // Keep a usable lead from a long introductory paragraph.
      if (parts.length === 0) {
        const sentences = line.matchAll(/[.!?。！？](?:\s+|$)/gu);
        let cut = 0;
        for (const match of sentences) {
          const end = match.index + 1;
          used += Buffer.byteLength(JSON.stringify(line.slice(cut, end))) - 2;
          if (used > remaining) break;
          cut = end;
        }
        if (cut) parts.push(line.slice(0, cut));
      }
      break;
    }
    used += next;
    parts.push(line);
  }
  // Even a short visible line may be a partial value after the parser
  // prefix was normalized or sanitized. Only keep a proved boundary.
  if (data.cut && !shortened && parts.length === lines.length) parts.pop();
  if (data.cut || parts.length < lines.length) {
    // A line boundary can be inside a quantity. Drop dangling values
    // when the next line cannot fit, including at the byte boundary.
    // Only use parser line numbers when the text projection preserved
    // line boundaries. A complete row may derive its unit from a header.
    const rows =
      type === 'text/markdown'
        ? markdownRows(parts)
        : text === original.trimEnd()
          ? data.rows
          : undefined;
    while (
      parts.length &&
      !rows?.has(parts.length) &&
      unfinishedValue(parts.at(-1) ?? '', type, lines[parts.length])
    )
      parts.pop();
  }
  const passage = parts.join('\n').trimEnd();
  if (!passage.trim() || (type === 'text/html' && !passage.replaceAll('|', '').trim()))
    return undefined;
  return {
    ...base,
    text: passage,
    excerpt: !!data.omitted || data.cut || passage !== original.trimEnd() || title !== base.title,
  };
}
