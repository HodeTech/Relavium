import { z } from 'zod';
import { secretShapedRanges } from '@relavium/core';
import { extractChatHttpAuthority } from '@relavium/shared';
import { sanitizeUntrusted, untrustedSecretMaskRanges } from '../render/sanitize.js';

const maximum = 8192;
function size(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value));
}
function bytes(value: string) {
  return size(value) - 2;
}
const ellipsis = ' …';

/** Work on scalar boundaries and account for JSON escapes. Never emit a
 * truncated URL token, even in prose with no recognizable result layout. */
function excerpt(value: string, limit: number) {
  if (bytes(value) <= limit) return value;
  if (limit < bytes(ellipsis)) return '';
  let remaining = limit - bytes(ellipsis);
  let at = 0;
  for (const scalar of value) {
    remaining -= bytes(scalar);
    if (remaining < 0) break;
    at += scalar.length;
  }
  if (at && !/\s/u.test(value.charAt(at))) {
    let token = at;
    while (token > 0 && !/\s/u.test(value.charAt(token - 1))) token--;
    let end = at;
    while (end < value.length && !/\s/u.test(value.charAt(end))) end++;
    if (/(?:https?:|www\.|\/\/|\]\()/iu.test(value.slice(token, end))) at = token;
  }
  return value.slice(0, at).trimEnd() + ellipsis;
}

function unsafe(text: string) {
  return (
    /[\p{Cs}\p{Cf}]/u.test(text.replace(/[\u200c\u200d]/gu, '')) ||
    !!secretShapedRanges(text).length ||
    !!untrustedSecretMaskRanges(text).length
  );
}

/** Only a display destination. Any eventual GET still needs its own approval. */
export function searchDestination(value: string) {
  if (
    value.length > 4096 ||
    Buffer.byteLength(value) > 4096 ||
    /[\s\p{C}\\]/u.test(value) ||
    !extractChatHttpAuthority(value) ||
    /\/(?:\.|%2e){1,2}(?:\/|$)/iu.test(value.split(/[?#]/u, 1)[0] ?? '')
  )
    return undefined;
  try {
    const decoded = decodeURIComponent(value);
    const url = new URL(value);
    if (
      unsafe(value) ||
      unsafe(decoded) ||
      /[\p{C}]/u.test(decoded) ||
      /[?&#](?:token|key|password|secret|access_token|auth|api[_-]?key|signature|session)=/iu.test(
        decoded,
      ) ||
      (!url.search && url.href.split('#', 1)[0]?.endsWith('?')) ||
      Buffer.byteLength(url.href) > 4096 ||
      url.username ||
      url.password
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

function distribute(values: readonly string[], budget: number) {
  const lengths = values.map(bytes);
  const offers = Array<number>(values.length).fill(0);
  const order = values
    .map((_, index) => index)
    .sort((a, b) => (lengths[a] ?? 0) - (lengths[b] ?? 0));
  for (const [i, index] of order.entries()) {
    const take = Math.min(lengths[index] ?? 0, Math.floor(budget / (order.length - i)));
    offers[index] = take;
    budget -= take;
  }
  return values.map((value, index) => excerpt(value, offers[index] ?? 0));
}

function withoutIndent(text: string) {
  return text.replace(/^\p{White_Space}+/u, '');
}

function blocks(value: string) {
  const lines = value.split('\n', 8193);
  if (lines.length > 8192) return undefined;
  const entries: { header: string; text: string[] }[] = [];
  let current: (typeof entries)[number] | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.startsWith('Title: ')) {
      const start = i;
      const url = lines[++i];
      // The public service can put these labels between the link and its
      // highlights. Keep them with that link, never as verified metadata.
      for (const label of ['Published:', 'Author:']) {
        const next = lines[i + 1];
        if (next === label || next?.startsWith(label + ' ')) {
          if (next.length > 300) return undefined;
          i++;
        }
      }
      const body = lines[++i];
      const label = body?.match(/^(Text:|Highlights:)/u)?.[0];
      if (
        entries.length === 5 ||
        line.length > 300 ||
        !line.slice(7).trim() ||
        !url?.startsWith('URL: ') ||
        !searchDestination(url.slice(5)) ||
        !body ||
        !label
      )
        return undefined;
      const header = lines.slice(start, i).join('\n') + '\n' + label;
      current = { header, text: [body.slice(label.length)] };
      entries.push(current);
    } else {
      if (!current || /^\s*(?:Title|URL|Text|Highlights|Author|Published):/iu.test(line))
        return undefined;
      current.text.push(line);
    }
  }
  // Keep a single separator in the reserved header. A long indent on
  // the same line or the next must not consume the passage's share.
  return entries.map(({ header, text }) => ({
    header: header + ' ',
    text: withoutIndent(text.join('\n')),
  }));
}

function serverText(text: string, truncated: boolean) {
  return {
    source: 'Exa MCP · web_search_exa',
    kind: 'Unverified server text',
    truncated,
    text,
  } as const;
}

/** A passage cannot use more than the whole display budget. Keep lookahead
 * for screening and discard only at a word boundary. No incomplete URL or
 * token at this cut may reach the final excerpt. */
function candidateText(raw: string, limit = maximum + 1024): string {
  if (raw.length <= limit) return raw;
  const input = withoutIndent(raw);
  if (input.length <= limit) return input;
  let cut = limit;
  while (cut > 0 && !/\s/u.test(input.charAt(cut))) cut--;
  // A line break or list marker before a long passage is a poor cut.
  // Prefer a later complete ideograph when it cannot split a link.
  const token = input.slice(cut, limit);
  if (!/(?:https?:|www\.|\/\/|\]\()/iu.test(token)) {
    const boundary = token.search(
      /[\p{Unified_Ideograph}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}][^\p{Unified_Ideograph}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]{0,16}$/u,
    );
    if (boundary > 0) cut += boundary;
  }
  return cut > 0 ? input.slice(0, cut) + ellipsis : '';
}

function candidateServerText(input: string) {
  if (input.length <= maximum + 1024) return input;
  const entries = blocks(input);
  if (!entries?.length) return candidateText(input);
  return entries.map(({ header, text }) => header + candidateText(text)).join('\n');
}

export function guidedEvidence(input: string) {
  if (Buffer.byteLength(input) > 1024 * 1024) return undefined;
  const candidate = candidateServerText(input);
  if (unsafe(candidate)) return undefined;
  const safe = sanitizeUntrusted(candidate).trim();
  if (!safe) return undefined;
  const complete = serverText(safe, candidate !== input);
  if (size(complete) <= maximum) return complete;
  const entries = blocks(safe);
  if (entries?.length) {
    const skeleton = entries.map((row) => row.header).join('\n');
    const budget = maximum - size(serverText(skeleton, true));
    if (budget >= entries.length * bytes(ellipsis)) {
      const texts = distribute(
        entries.map((row) => row.text),
        budget,
      );
      return serverText(entries.map((row, i) => row.header + (texts[i] ?? '')).join('\n'), true);
    }
  }
  return serverText(excerpt(safe, maximum - size(serverText('', true))), true);
}

const hit = z.object({
  title: z.string().nullable().optional(),
  url: z.string(),
  highlights: z.array(z.string()).max(32).optional(),
});
const response = z.object({ results: z.array(z.unknown()).max(10), error: z.never().optional() });
interface SearchHit {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly snippet: string | null;
}
function hits(results: readonly SearchHit[], omitted: number, truncated: boolean) {
  return { source: 'Exa API', kind: 'Search hits', omitted, truncated, results } as const;
}

/** The adapter checks wire bounds, status, JSON and credential reflection
 * before passing the decoded response. Ignore unrelated metadata. */
export function keyedEvidence(
  value: unknown,
  count: number,
  identifier: (ordinal: number) => string,
) {
  const parsed = response.safeParse(value);
  if (
    !parsed.success ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 10 ||
    parsed.data.results.length > count
  )
    return { state: 'invalid' } as const;
  const { results } = parsed.data;
  if (!results.length) return { state: 'empty', evidence: hits([], 0, false) } as const;
  const targets = new Set<string>();
  const rows: SearchHit[] = [];
  const titles: string[] = [];
  const excerpts: string[] = [];
  let cut = false;
  for (const entry of results) {
    const candidate = hit.safeParse(entry);
    if (!candidate.success) continue;
    const url = searchDestination(candidate.data.url);
    if (!url || targets.has(url)) continue;
    const rawTitle = candidate.data.title ?? '';
    const rawPassage = candidate.data.highlights?.join(' ') ?? '';
    const titleText = candidateText(rawTitle, 1024);
    const passageText = candidateText(rawPassage);
    if (titleText !== rawTitle || passageText !== rawPassage) cut = true;
    const title = sanitizeUntrusted(titleText).trim();
    const passage = sanitizeUntrusted(passageText).trim();
    if (unsafe(title) || unsafe(passage)) continue;
    const label = excerpt(title, 256);
    const row = { id: identifier(rows.length), url, title: '', snippet: passage ? '' : null };
    if (size(hits([...rows, row], results.length, false)) > maximum) break;
    targets.add(url);
    rows.push(row);
    titles.push(label);
    excerpts.push(passage);
    if (label !== title) cut = true;
  }
  if (!rows.length) return { state: 'unusable' } as const;
  const omitted = results.length - rows.length;
  const remaining = maximum - size(hits(rows, omitted, false));
  const parts = distribute([...titles, ...excerpts], remaining);
  const bounded = rows.map((row, i) => {
    const title = parts[i] ?? '';
    const snippet = parts[i + rows.length] ?? '';
    if (title !== titles[i] || snippet !== excerpts[i]) cut = true;
    return { ...row, title, snippet: row.snippet === null ? null : snippet };
  });
  return { state: 'results', evidence: hits(bounded, omitted, cut || omitted !== 0) } as const;
}
