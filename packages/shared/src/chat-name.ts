import { utf8ByteLength } from './bytes.js';
import { sanitizeModelBoundText } from './model-bound-text.js';

/** ADR-0243. Comparison text is never a display value. */
export interface ChatName {
  readonly value: string;
  readonly comparison: string;
}
export interface LocalChatName extends ChatName {
  readonly clipped: boolean;
}

export type ChatTitleSource =
  | { readonly origin: 'authored'; readonly text: string; readonly fileMarkers?: readonly string[] }
  | { readonly origin: 'unavailable' };

const MAX_UNITS = 256;
const MAX_SOURCE_UNITS = 16_384;
const COMPACT_LIMIT = 40;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });
type Projection = (value: string) => string;

export function chatNameQuery(query: string): string | undefined {
  if (query.length > MAX_UNITS || /[\p{Cs}\p{Cc}]/u.test(query)) return undefined;
  const comparison = query.normalize('NFKC');
  return comparison.length <= MAX_UNITS ? comparison : undefined;
}

export function intactChatText(value: string): boolean {
  if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return false;
  const probe = sanitizeModelBoundText(value, { singleLine: true });
  return !probe.truncated && probe.findings.length === 0;
}

/** A host supplies the same credential and display projection used at its sinks. */
export function chatName(
  raw: string,
  project: Projection,
  maxGraphemes: 60 | 80 = 80,
): ChatName | undefined {
  if (raw.length > MAX_UNITS || utf8ByteLength(raw.trim()) > 512 || !intactChatText(raw))
    return undefined;
  const value = raw.trim().normalize('NFC');
  if (!value || /^\p{M}/u.test(value) || value.length > MAX_UNITS || utf8ByteLength(value) > 512)
    return undefined;
  const comparison = chatNameQuery(value);
  if (comparison === undefined || !intactChatText(value) || !intactChatText(comparison))
    return undefined;
  let count = 0;
  for (const part of graphemes.segment(value)) {
    if (++count > maxGraphemes || /^\p{M}/u.test(part.segment)) return undefined;
  }
  for (const text of new Set([raw, value, comparison]))
    if (project(text) !== text) return undefined;
  return { value, comparison };
}

function compactChatName(text: string, project: Projection): LocalChatName | undefined {
  let count = 0;
  let cut = text.length;
  for (const part of graphemes.segment(text)) {
    count++;
    if (count === COMPACT_LIMIT) cut = part.index;
    if (count > COMPACT_LIMIT) break;
  }
  const clipped = count > COMPACT_LIMIT;
  const checked = chatName(clipped ? text.slice(0, cut).trimEnd() : text, project);
  return checked ? { ...checked, clipped } : undefined;
}

// Match the delimiter as well so an opening word inside a task is left alone.
const TURKISH_GREETING =
  /^(?:merhaba|selam)(?: (?:ekip|arkadaşlar|herkese))?(?:[,!.?…]+(?: |$)|$)/iu;
const TURKISH_WISH = /^iyi (?:günler|akşamlar|sabahlar)(?:[,!.?…]+(?: |$)|$)/iu;
// Unicode simple case folding leaves capital dotted İ distinct from i.
// Fold it only for matching. Offsets still address the original spelling.
function turkishGreetingLength(text: string) {
  const folded = text.replaceAll('İ', 'i');
  return (TURKISH_GREETING.exec(folded) ?? TURKISH_WISH.exec(folded))?.[0].length;
}
const ENGLISH_GREETING =
  /^(?:(?:hello|hi|hey)(?: (?:there|everyone|team|all))?|good (?:morning|evening|afternoon))(?:[,!.?…]+(?: |$)|$)/iu;
const GREETING =
  /^(?:hi|hello|hey|thanks|thank you|ok|okay|yes|no|selam|merhaba|teşekkürler|teşekkür ederim|tamam|evet|hayır)[\s.!,?…]*$/iu;

/** Only markers attested by the editor are removable. A literal at-sign is otherwise ordinary text. */
function authoredText(text: string, markers: readonly string[]): string | undefined {
  if (markers.length > 64) return undefined;
  const spans: { start: number; end: number }[] = [];
  for (const marker of markers) {
    if (!marker.startsWith('@') || marker.length < 2 || marker.length > text.length)
      return undefined;
    const start = text.indexOf(marker);
    const end = start + marker.length;
    if (
      start === -1 ||
      text.lastIndexOf(marker) !== start ||
      !/\s/u.test(text[start - 1] ?? ' ') ||
      !/\s/u.test(text[end] ?? ' ')
    )
      return undefined;
    spans.push({ start, end });
  }
  let next = 0;
  const parts: string[] = [];
  for (const { start, end } of spans.sort((a, b) => a.start - b.start)) {
    if (start < next) return undefined;
    parts.push(text.slice(next, start));
    next = end;
  }
  parts.push(text.slice(next));
  return parts.join(' ').replace(/\s+/gu, ' ').trim().normalize('NFC');
}

/** Both the local seed and an optional request start from the same provenance checks. */
export function* eligibleChatTasks(
  sources: readonly ChatTitleSource[],
  mask: Projection,
): Generator<string> {
  let remaining = MAX_SOURCE_UNITS;
  if (sources.length > 64) return;
  for (const source of sources) {
    if (source.origin !== 'authored') continue;
    const { text } = source;
    remaining -= text.length;
    if (remaining < 0) return;
    if (mask(text) !== text || !intactChatText(text.replace(/[\t\n\r]/gu, ' '))) continue;
    const prose = authoredText(text, source.fileMarkers ?? []);
    if (
      !prose ||
      (turkishGreetingLength(prose) ?? ENGLISH_GREETING.exec(prose)?.[0].length) === prose.length ||
      GREETING.test(prose) ||
      GREETING.test(prose.toLocaleLowerCase('tr')) ||
      mask(prose) !== prose
    )
      continue;
    const normalized = prose.normalize('NFKC');
    if (normalized.length > MAX_SOURCE_UNITS || mask(normalized) !== normalized) continue;
    yield prose;
  }
}

// Choose words from the already checked task. Keep identifiers, versions and
// negation. Only the first retained label can seed a newly created export.
function topicClause(request: string, clause: string) {
  let topic = clause.length >= 8 && clause.includes(' ') ? clause : request;
  if (topic.length > COMPACT_LIMIT) {
    const first = topic.split(/ (?:and|ve) /iu, 1)[0];
    if (first && first.length >= 16 && first.includes(' ')) topic = first;
  }
  return topic;
}
function startsWithSalutation(clause: string) {
  return (
    /^(?:hello|hey|hi|merhaba|selam|good) /iu.test(clause) ||
    /^iyi /iu.test(clause.slice(0, 4).replaceAll('İ', 'i'))
  );
}
function localTopic(prose: string, original: LocalChatName, project: Projection) {
  const turkish = turkishGreetingLength(prose);
  const withoutGreeting = prose.slice(turkish ?? ENGLISH_GREETING.exec(prose)?.[0].length ?? 0);
  const withoutPreface = withoutGreeting.replace(
    /^(?:(?:could|can|would) you (?:please )?|please |lütfen )/iu,
    '',
  );
  if (!original.clipped && withoutPreface === prose) return original;
  // For a short launch instruction followed by a brief, keep both the
  // requested operation and its subject. Never infer a result or a target.
  const launch =
    /^([^.!?]{3,24}) çalıştır[.!] (.+)$/iu.exec(withoutPreface) ??
    /^run (?:a |the )?([^.!?]{3,24})[.!] (.+)$/iu.exec(withoutPreface);
  const request = launch?.[2] ?? withoutPreface;
  const clause = request.split(/[.!?](?: |$)|[,;] /u, 1)[0] ?? '';
  // A salutation with an unfamiliar addressee is never the whole task.
  if (clause !== request && startsWithSalutation(clause)) return original;
  let topic = topicClause(request, clause);
  if (launch?.[1]) topic = launch[1] + ' - ' + topic;
  else if (withoutPreface !== prose) {
    const locale = turkish || /^lütfen /iu.test(withoutGreeting) ? 'tr' : 'en';
    topic = topic.replace(/^[a-zçğıöşü](?=\p{Ll}+(?: |$))/u, (c) => c.toLocaleUpperCase(locale));
  }
  if (!topic || GREETING.test(topic)) return original;
  const compact = compactChatName(topic, project);
  if (!compact) return original;
  const space = compact.value.lastIndexOf(' ');
  const wholeWords =
    compact.clipped && space >= 16 && topic[compact.value.length] !== ' '
      ? chatName(compact.value.slice(0, space), project)
      : undefined;
  const heading = wholeWords ?? compact;
  if (heading.value === original.value) return original;
  return {
    ...heading,
    clipped: compact.clipped && !wholeWords,
  };
}

/** Capture from a bounded submission batch before framing. No inference from an expanded message. */
export function captureChatTitle(
  sources: readonly ChatTitleSource[],
  mask: Projection,
  project: Projection,
): LocalChatName | undefined {
  for (const prose of eligibleChatTasks(sources, mask)) {
    const name = compactChatName(prose, project);
    if (name) return localTopic(prose, name, project);
  }
  return undefined;
}
