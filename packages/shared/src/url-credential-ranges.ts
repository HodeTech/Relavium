/**
 * ADR-0237. Additional password masks only. The older authority, query and
 * key rules must see the original text independently of these spans.
 */
interface Span {
  readonly start: number;
  readonly end: number;
  /** A public path could differ within this mask. Never reuse it as an effect identity. */
  readonly ambiguous?: true;
}

type PublicContact = (prefix: string, query: number) => boolean;

function scan(text: string, publicContact: PublicContact): Span[] {
  const spans: Span[] = [];
  if (!text.includes('://')) return spans;
  // Search for the literal separator first. A pattern starting with a
  // letter would retry a 32-character suffix at every byte of long prose.
  const scheme = /:\/\//g;
  // Every interval between separators is read at most twice, even on a miss.
  const boundary = /:\/\/|[\s"'}\]]/g;
  while (scheme.exec(text) !== null) {
    const start = scheme.lastIndex;
    const end = start - 3;
    if (!/[a-z][\w+.-]*$/i.test(text.slice(Math.max(0, end - 32), end))) continue;
    boundary.lastIndex = start;
    const stopAt = boundary.exec(text);
    let token = text.slice(start, stopAt?.index ?? text.length);
    // In u:p://tail@host the first slash itself splits the password.
    // The older mask covered that spelling. Permit one overlapping interval,
    // but never follow a separate URL after a path or list delimiter.
    const overlaps = stopAt?.[0] === '://' && token.includes(':') && !/[,/@]/.test(token);
    if (overlaps) token = text.slice(start, boundary.exec(text)?.index ?? text.length);
    const split = token.search(/[,/]/);
    if (split < 0) continue;
    const prefix = token.slice(0, split);
    const colon = prefix.indexOf(':');
    if (colon < 0) continue;
    // A dotted authority followed by a path can contain public contacts.
    // Bound the host probe even on many MiB of dotted input.
    const authority = prefix.lastIndexOf('@');
    if (
      authority >= 0 &&
      prefix.length - authority <= 261 &&
      /^(?:[a-z\d-]+(?:\.[a-z\d-]+)+\.?|localhost)(?::\d{1,5})?$/i.test(prefix.slice(authority + 1))
    )
      continue;
    // After a split password, keep the host, path and query (including
    // contacts in them). Inside the same segment the last @ wins.
    const after = token.indexOf('@', split + 1);
    if (after < 0) continue;
    const suffix = token.slice(after + 1);
    const stop = suffix.search(/[/?#]/);
    const at = token.lastIndexOf('@', stop < 0 ? token.length : after + stop);
    const query = prefix.search(/[?#]/);
    if (query >= 0 && publicContact(prefix, query)) continue;
    // An empty password prefix is not a port. A comma after a port on a
    // recognizable host can separate public destinations.
    const password = prefix.slice(colon + 1);
    if (
      /^\d{1,5}$/.test(password) &&
      Number(password) <= 65535 &&
      (token[split] === '/' || prefix.includes('.') || /^localhost:/i.test(prefix))
    )
      continue;
    // A short authority before a path can also be part of the password
    // (p@ss/word@host). A port placeholder can equally be a credential.
    const ambiguous = overlaps || authority >= 0 || /^(?:\$\w+|<[^<>]+>)$/.test(password);
    // Coalesce overlaps before translating joined offsets back to source.
    const previous = spans.at(-1);
    if (previous && previous.end > start) {
      spans[spans.length - 1] = {
        start: previous.start,
        end: Math.max(previous.end, start + at),
        ambiguous: true,
      };
    } else spans.push({ start, end: start + at, ...(ambiguous && { ambiguous: true }) });
  }
  return spans;
}

/** Coordinates always index the unmodified source. Join LF/TAB in a second
 * reading and translate by two monotone cursors without a per-character map. */
export function additionalUrlCredentials(
  text: string,
  publicContact: PublicContact,
): readonly Span[] {
  if (!text.includes('@') || text.indexOf(':') === text.lastIndexOf(':') || !text.includes('/'))
    return [];
  const raw = scan(text, publicContact);
  if (!/[\n\t]/.test(text)) return raw;
  const joined = scan(text.replace(/[\n\t]+/g, ''), publicContact);
  if (!joined.length) return raw;
  const breaks = /[\n\t]+/g;
  let next = breaks.exec(text);
  let removed = 0;
  const offset = (position: number, includeEdge: boolean): number => {
    while (next !== null && next.index - removed < position + (includeEdge ? 1 : 0)) {
      removed += next[0].length;
      next = breaks.exec(text);
    }
    return position + removed;
  };
  for (const span of joined)
    raw.push({ ...span, start: offset(span.start, false), end: offset(span.end, true) });
  return raw;
}
