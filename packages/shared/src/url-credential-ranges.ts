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
function hostShaped(host: string): boolean {
  return (
    host.length <= 260 && /^(?:[a-z\d-]+(?:\.[a-z\d-]+)+\.?|localhost)(?::\d{1,5})?$/i.test(host)
  );
}

function hasPublicHost(prefix: string, authority: number): boolean {
  return authority >= 0 && hostShaped(prefix.slice(authority + 1));
}

function isPort(value: string): boolean {
  return /^\d+$/.test(value) && Number(value) <= 65535;
}

// A slash after a host and an unrecognized port can start a public path.
// Even for a single-label host, a port placeholder or malformed number
// cannot safely identify a password. Ordinary user:pass remains supported.
function uncertainPort(user: string, value: string): boolean {
  return (
    hostShaped(user) ||
    /^(?:(?:[a-z_][\w-]*[_-])?port$|[+:.-]*\d)/i.test(value) ||
    /\$|%[^%]+%|![^!]+!|<[^<>]+>/.test(value)
  );
}

// A list separator may belong to a password. Only a public host or an
// explicit HTTP path gives us a boundary after an ambiguous authority.
function possiblePassword(part: string): boolean {
  const list = /[,;|][a-z][\w+.-]*$/i.exec(part);
  const colon = part.indexOf(':');
  const slash = part.indexOf('/');
  const prefix = part.slice(0, slash < 0 ? list?.index : slash);
  if ((slash >= 0 || list) && hasPublicHost(prefix, prefix.lastIndexOf('@'))) return false;
  if (colon < 0) {
    // The next :// may start a password after a comma or @ in the
    // username. A bare username is handled by the ordinary scan below.
    if (slash >= 0 || /[?#]/.test(part) || !/[,@]/.test(part)) return false;
    return !list || !hostShaped(prefix);
  }
  if (/[/?#]/.test(part.slice(0, colon))) return false;
  if (slash < 0) return true;
  if (/^\/https?$/i.test(part.slice(slash)) && !/[,@]/.test(prefix)) return false;
  return !isPort(prefix.slice(colon + 1));
}

// A password can contain :// fragments. Inspect each interval once
// before the ordinary scan skips to the two nearest separators.
// The final @ also covers passwords containing an earlier @.
function splitBeforeScheme(text: string, publicContact: PublicContact): boolean {
  for (const [token] of text.matchAll(/:\/\/[^\s"'}\]]*/g)) {
    const at = token.lastIndexOf('@');
    const last = token.lastIndexOf('://', at);
    let afterPublicQuery = false;
    for (let separator = 0; separator < last; ) {
      const start = separator + 3;
      separator = token.indexOf('://', start);
      const part = token.slice(start, separator);
      // A bare username followed by :// can open a password beginning
      // with two slashes. Another separator before the final @ would
      // otherwise discard the username and expose that password. The
      // same risk applies to the final pair inside a public redirect.
      if ((separator < last || afterPublicQuery) && !/[:/,;|?#@]/.test(part)) return true;
      if (!possiblePassword(part)) continue;
      // Never borrow '=' after a possible password split or userinfo terminator.
      const boundary = part.search(/[,;|/@]/);
      const contact = boundary < 0 ? part : part.slice(0, boundary);
      const query = contact.search(/[?#]/);
      if (query < 0 || !publicContact(contact, query)) return true;
      // A public redirect can contain inner user:password text that the
      // older scheme-specific masks miss. Check the suffix once per token.
      if (!afterPublicQuery && /:(?!\/\/)/.test(token.slice(separator + 3, at))) return true;
      afterPublicQuery = true;
    }
  }
  return false;
}

function scan(text: string, publicContact: PublicContact): Span[] {
  const spans: Span[] = [];
  const first = text.indexOf('://');
  if (first < 0) return spans;
  if (text.includes('://', first + 3) && splitBeforeScheme(text, publicContact))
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
    const port = isPort(password);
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
      uncertainPort(prefix.slice(0, colon), password);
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

/** Coordinates always index the unmodified source. Join line breaks and tabs in a second
 * reading and translate by two monotone cursors without a per-character map. */
export function additionalUrlCredentials(
  text: string,
  publicContact: PublicContact,
): readonly Span[] {
  if (!text.includes('@') || text.indexOf(':') === text.lastIndexOf(':') || !text.includes('/'))
    return [];
  const raw = scan(text, publicContact);
  const breaks = /[\r\n\t\u2028\u2029]+/g;
  if (text.search(breaks) < 0) return raw;
  const joined = scan(text.replace(breaks, ''), publicContact);
  if (!joined.length) return raw;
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
    const acrossFields = text.slice(start, end).search(breaks) >= 0;
    raw.push({ ...span, start, end, ...(acrossFields && { ambiguous: true }) });
  }
  return raw;
}
