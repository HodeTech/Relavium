import { z } from 'zod';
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
  readonly text: string;
  readonly title: string;
  readonly cut: boolean;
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
    if (
      !json ||
      typeof json !== 'object' ||
      'error' in json ||
      'errors' in json ||
      !Object.keys(json).length
    )
      return undefined;
  } else if (/^\s*(?:<!doctype\s+html|<html\b|<script\b|%PDF-)/iu.test(text)) return undefined;
  return { text: text.slice(0, 24 * 1024), title: '', cut: text.length > 24 * 1024 };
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
  if (
    !text.trim() ||
    /^(?:40[134]|50[0-4]|access denied|sign in to continue|page not found|enable javascript)\b/iu.test(
      text.trimStart(),
    )
  )
    return undefined;
  const title = sanitizeUntrustedInline(data.title).trim();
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
  const lines = text.split('\n', maxLines + 1);
  for (const line of lines) {
    if (parts.length === maxLines) break;
    const next = Buffer.byteLength(JSON.stringify(line)) - 2 + (parts.length ? 2 : 0);
    if (used + next > remaining) {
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
  const passage = parts.join('\n').trimEnd();
  if (!passage.trim()) return undefined;
  return {
    ...base,
    text: passage,
    excerpt: data.cut || passage !== original.trimEnd() || title !== base.title,
  };
}
