/**
 * ADR-0237. Additional password masks only. The older authority, query and
 * key rules must see the original text independently of these spans.
 */
interface Span {
  readonly start: number;
  readonly end: number;
  /** A public path could differ within this mask. Never reuse it as an effect identity. */
  readonly ambiguous?: true;
  /** A nested scheme can change which keys are owned by the outer userinfo. */
  readonly overlaps?: true;
}

type PublicContact = (prefix: string, query: number) => boolean;

// A dotted authority followed by a path can contain public contacts.
// Bound the host probe even on many MiB of dotted input.
function hasPublicHost(prefix: string, authority: number): boolean {
  return (
    authority >= 0 &&
    prefix.length - authority <= 261 &&
    /^(?:[a-z\d-]+(?:\.[a-z\d-]+)+\.?|localhost)(?::\d{1,5})?$/i.test(prefix.slice(authority + 1))
  );
}

// A slash inside a password can precede more :// fragments. Inspect each
// interval once before the ordinary scan skips to the two nearest separators.
// The final @ also covers passwords containing an earlier @.
function splitBeforeScheme(text: string): boolean {
  for (const [token] of text.matchAll(/:\/\/[^\s"'}\]]*/g)) {
    const last = token.lastIndexOf('://', token.lastIndexOf('@'));
    for (let separator = 0; separator < last; ) {
      const start = separator + 3;
      separator = token.indexOf('://', start);
      const part = token.slice(start, separator);
      // Keep separate links in a list or an explicit HTTP path.
      if (/[,;|][a-z][\w+.-]*$|\/https?$/i.test(part)) continue;
      const colon = part.indexOf(':');
      if (colon < 0 || /[/?#]/.test(part.slice(0, colon))) continue;
      const slash = part.indexOf('/');
      // The first slash may itself belong to an intermediate ://.
      if (slash < 0 && separator === last) continue;
      const prefix = slash < 0 ? part : part.slice(0, slash);
      if (hasPublicHost(prefix, prefix.lastIndexOf('@'))) continue;
      const password = prefix.slice(colon + 1);
      if (slash >= 0 && /^\d+$/.test(password) && Number(password) <= 65535) continue;
      return true;
    }
  }
  return false;
}

function scan(text: string, publicContact: PublicContact): Span[] {
  const spans: Span[] = [];
  const first = text.indexOf('://');
  if (first < 0) return spans;
  if (text.includes('://', first + 3) && splitBeforeScheme(text))
    return [{ start: 0, end: text.length, ambiguous: true, overlaps: true }];
  // Search for the literal separator first. A pattern starting with a
  // letter would retry a 32-character suffix at every byte of long prose.
  const scheme = /:\/\//g;
  // Every interval between separators is read at most twice, even on a miss.
  const boundary = /:\/\/|[\s"'}\]]/g;
  let nextAt = -1;
  while (scheme.exec(text) !== null) {
    const start = scheme.lastIndex;
    const end = start - 3;
    // Only the two nearest separators can yield an ordinary span. On dense misses
    // skip directly to the earlier of them. Each backward search stops
    // by the current separator and runs only once per new @.
    if (nextAt < start) {
      nextAt = text.indexOf('@', start);
      if (nextAt < 0) break;
      const last = text.lastIndexOf('://', nextAt);
      const previous = last > end ? text.lastIndexOf('://', last - 1) : end;
      if (previous > end) {
        scheme.lastIndex = previous;
        continue;
      }
    }
    if (!/[a-z][\w+.-]*$/i.test(text.slice(Math.max(0, end - 32), end))) continue;
    boundary.lastIndex = start;
    const stopAt = boundary.exec(text);
    let token = text.slice(start, stopAt?.index ?? text.length);
    // In u:p://tail@host the first slash itself splits the password.
    // The older mask covered that spelling. Permit one overlapping interval,
    // but never follow a separate URL after a path or list delimiter.
    // The password itself can start with //, as in app://secret@host
    // immediately after the outer scheme. Keep list and path boundaries.
    const inside = token.indexOf(':');
    const colon =
      inside < 0 && stopAt?.[0] === '://' && !/[,/;|?#]/.test(token) ? token.length : inside;
    if (colon < 0 || token.slice(0, colon).includes('/')) continue;
    const overlaps =
      stopAt?.[0] === '://' && !token.includes('@') && !/[,/]/.test(token.slice(colon + 1));
    if (overlaps) token = text.slice(start, boundary.exec(text)?.index ?? text.length);
    const firstAt = token.indexOf('@', colon + 1);
    if (firstAt < 0) continue;
    // Explicitly protect an intact inner authority. A consumer may not
    // recognize the inner scheme. Keep the public prefix on display but
    // refuse either interpretation for replay.
    const inner =
      inside < 0 &&
      /^[a-z][a-z\d+.-]*$/i.test(token.slice(0, colon)) &&
      /^[^,/?#:@]+:[^,/?#@]+$/.test(token.slice(colon + 3, firstAt));
    // A comma can occur in the username, the password or both. If the
    // username alone caused the older authority scan to stop, start the
    // supplemental reading at the password and preserve the public path.
    const commaUser = token.slice(0, colon).includes(',');
    const tail = token.slice(colon + 1).search(/[,/]/);
    if (tail < 0 && !commaUser) continue;
    const split = commaUser && (tail < 0 || firstAt < colon + 1 + tail) ? colon : colon + 1 + tail;
    const prefix = token.slice(0, split);
    const authority = prefix.lastIndexOf('@');
    if (hasPublicHost(prefix, authority)) continue;
    // After a split password, keep the host, path and query (including
    // contacts in them). Inside the same segment the last @ wins.
    const after = token.indexOf('@', split + 1);
    if (after < 0) continue;
    const suffix = token.slice(after + 1);
    const stop = suffix.search(/[/?#]/);
    const at = token.lastIndexOf('@', stop < 0 ? token.length : after + stop);
    const query = prefix.search(/[?#]/);
    if (query >= 0 && publicContact(prefix, query)) continue;
    // A slash can start a numeric port's path. A comma can be part of a
    // valid password even after a dotted name and digits. Hide that case
    // without treating a possible public list as an effect identity.
    const password = prefix.slice(colon + 1);
    const port = /^\d+$/.test(password) && Number(password) <= 65535;
    if (port && token[split] === '/') continue;
    const ambiguous =
      query >= 0 ||
      // HTTP parsers can turn a backslash into a public path separator.
      prefix.includes('\\') ||
      overlaps ||
      authority >= 0 ||
      after !== at ||
      port ||
      !password ||
      // A port can combine digits and expansions, including PowerShell
      // scopes and cmd.exe delayed expansion. Never settle the public path
      // hidden by the password reading in those cases.
      /\$|%[^%]+%|![^!]+!|<[^<>]+>/.test(password);
    // Coalesce overlaps before translating joined offsets back to source.
    const previous = spans.at(-1);
    if (previous && previous.end > start) {
      spans[spans.length - 1] = {
        start: previous.start,
        end: Math.max(previous.end, start + at),
        ambiguous: true,
        overlaps: true,
      };
    } else
      spans.push({
        start: inner ? start + colon + 3 : start,
        end: start + at,
        ...(ambiguous && { ambiguous: true }),
        ...(overlaps && !inner && { overlaps: true }),
      });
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
  for (const span of joined) {
    const start = offset(span.start, false);
    const end = offset(span.end, true);
    // A joined credential may consume a complete public host and the
    // beginning of the next field. Keep its display mask but refuse replay.
    const acrossFields = /[\n\t]/.test(text.slice(start, end));
    raw.push({ ...span, start, end, ...(acrossFields && { ambiguous: true }) });
  }
  return raw;
}
