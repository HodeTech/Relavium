export type TextFindingKind =
  | 'tag_removed'
  | 'invisible_escaped'
  | 'control_escaped'
  | 'separator_escaped'
  | 'surrogate_escaped';

export interface TextFinding {
  readonly kind: TextFindingKind;
  readonly codePoint?: number;
  readonly count: number;
  readonly line: number;
  readonly hidden?: string;
}

export interface ModelBoundResult {
  readonly text: string;
  readonly findings: readonly TextFinding[];
  readonly truncated: boolean;
}

interface ModelBoundOptions {
  readonly maxCodeUnits?: number;
  readonly singleLine?: boolean;
}

interface CountedFinding extends TextFinding {
  count: number;
}

const MAX_CODE_UNITS = 262_144;
const MAX_DETAILED_FINDINGS = 32;
const MAX_DECODED_TAGS = 120;
const TAG_START = 0xe0000;
const TAG_END = 0xe007f;
const VS16 = 0xfe0f;
const JOINER = 0x200d;
const LF = 0x0a;
const TAB = 0x09;
const CR = 0x0d;

// ADR-0149's explicit table. Only emoji recognition depends on the runtime's Unicode properties.
const FORMAT_OR_DEFAULT_IGNORABLE =
  // The combining marks are deliberate separate members of the explicit table.
  // eslint-disable-next-line no-misleading-character-class
  /[\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u115f-\u1160\u17b4-\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{110bd}\u{110cd}\u{13430}-\u{1343f}\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]/u;
/** Shared class source. Callers select their own treatment and RegExp flags. */
export const FORMAT_OR_DEFAULT_IGNORABLE_PATTERN = FORMAT_OR_DEFAULT_IGNORABLE.source;
const CONTROL_OR_BOUNDARY =
  // This fast-path guard deliberately detects control characters in untrusted text.
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029\u2800\ud800-\udfff\ufdd0-\ufdef]/u;
const NONCHARACTER_END =
  /[\ufffe\uffff\u{1fffe}\u{1ffff}\u{2fffe}\u{2ffff}\u{3fffe}\u{3ffff}\u{4fffe}\u{4ffff}\u{5fffe}\u{5ffff}\u{6fffe}\u{6ffff}\u{7fffe}\u{7ffff}\u{8fffe}\u{8ffff}\u{9fffe}\u{9ffff}\u{afffe}\u{affff}\u{bfffe}\u{bffff}\u{cfffe}\u{cffff}\u{dfffe}\u{dffff}\u{efffe}\u{effff}\u{ffffe}\u{fffff}\u{10fffe}\u{10ffff}]/u;
const PICTOGRAPHIC = /^\p{Extended_Pictographic}$/u;
const EMOJI_MODIFIER = /^\p{Emoji_Modifier}$/u;

function usesEmojiSyntax(
  cp: number,
  previous: number,
  next: number,
  previousWasSelector: boolean,
): boolean {
  const previousChar = previous < 0 ? '' : String.fromCodePoint(previous);
  if (cp === VS16) {
    const keycap = previous === 0x23 || previous === 0x2a || (previous >= 0x30 && previous <= 0x39);
    return PICTOGRAPHIC.test(previousChar) || (keycap && next === 0x20e3);
  }
  return (
    next >= 0 &&
    PICTOGRAPHIC.test(String.fromCodePoint(next)) &&
    (previousWasSelector || PICTOGRAPHIC.test(previousChar) || EMOJI_MODIFIER.test(previousChar))
  );
}

function escapeKind(cp: number, char: string, singleLine: boolean): TextFindingKind | undefined {
  if (cp === LF || cp === TAB) return singleLine ? 'control_escaped' : undefined;
  if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) return 'control_escaped';
  if (cp === 0x2028 || cp === 0x2029) return 'separator_escaped';
  if (cp >= 0xd800 && cp <= 0xdfff) return 'surrogate_escaped';
  if (
    FORMAT_OR_DEFAULT_IGNORABLE.test(char) ||
    cp === 0x2800 ||
    (cp >= 0xfdd0 && cp <= 0xfdef) ||
    (cp & 0xffff) >= 0xfffe
  )
    return 'invisible_escaped';
  return undefined;
}

function needsScan(text: string, singleLine: boolean): boolean {
  return (
    FORMAT_OR_DEFAULT_IGNORABLE.test(text) ||
    CONTROL_OR_BOUNDARY.test(text) ||
    NONCHARACTER_END.test(text) ||
    (singleLine && /[\t\n]/u.test(text))
  );
}

/** Bound raw input before scanning. Visible escapes can expand the result beyond that input limit. */
export function sanitizeModelBoundText(
  input: string,
  options: ModelBoundOptions = {},
): ModelBoundResult {
  const rawLimit = options.maxCodeUnits ?? MAX_CODE_UNITS;
  const limit = Number.isFinite(rawLimit)
    ? Math.max(0, Math.min(MAX_CODE_UNITS, Math.floor(rawLimit)))
    : MAX_CODE_UNITS;
  const truncated = input.length > limit;
  const end =
    truncated && limit > 0 && (input.codePointAt(limit - 1) ?? 0) > 0xffff ? limit - 1 : limit;
  const text = truncated ? input.slice(0, end) : input;
  const singleLine = options.singleLine ?? false;
  if (!needsScan(text, singleLine)) return { text, findings: [], truncated };

  const findings: CountedFinding[] = [];
  const seen = new Map<number, CountedFinding>();
  const overflow = new Map<TextFindingKind, CountedFinding>();
  const record = (finding: CountedFinding): void => {
    if (findings.length < MAX_DETAILED_FINDINGS) {
      findings.push(finding);
      if (finding.codePoint !== undefined) seen.set(finding.codePoint, finding);
      return;
    }
    const aggregate = overflow.get(finding.kind);
    if (aggregate === undefined) {
      overflow.set(finding.kind, { kind: finding.kind, count: finding.count, line: finding.line });
    } else {
      aggregate.count += finding.count;
    }
  };
  const parts: string[] = [];
  let untouchedStart = 0;
  let offset = 0;
  let line = 1;
  let previous = -1;
  let previousWasSelector = false;
  while (offset < text.length) {
    const cp = text.codePointAt(offset);
    if (cp === undefined) break;
    const width = cp > 0xffff ? 2 : 1;
    if (cp >= TAG_START && cp <= TAG_END) {
      parts.push(text.slice(untouchedStart, offset));
      let tag = cp;
      let count = 0;
      let hidden = '';
      while (tag >= TAG_START && tag <= TAG_END) {
        if (tag >= 0xe0020 && tag <= 0xe007e && hidden.length < MAX_DECODED_TAGS) {
          hidden += String.fromCharCode(tag - TAG_START);
        }
        count += 1;
        offset += 2;
        tag = text.codePointAt(offset) ?? -1;
      }
      record({ kind: 'tag_removed', count, line, hidden });
      untouchedStart = offset;
      previous = -1;
      previousWasSelector = false;
      continue;
    }

    const next = text.codePointAt(offset + width) ?? -1;
    const collapsibleCr = cp === CR && next === LF;
    const emojiSyntax: boolean =
      (cp === JOINER || cp === VS16) && usesEmojiSyntax(cp, previous, next, previousWasSelector);
    const char = text.slice(offset, offset + width);
    const kind = collapsibleCr || emojiSyntax ? undefined : escapeKind(cp, char, singleLine);
    if (collapsibleCr || kind !== undefined) {
      parts.push(text.slice(untouchedStart, offset));
      if (kind !== undefined) {
        parts.push('<U+' + cp.toString(16).toUpperCase().padStart(4, '0') + '>');
        const prior = seen.get(cp);
        if (prior === undefined) record({ kind, codePoint: cp, count: 1, line });
        else prior.count += 1;
      }
      untouchedStart = offset + width;
    }
    if (cp === LF) line += 1;
    previous = cp;
    previousWasSelector = cp === VS16 && emojiSyntax;
    offset += width;
  }
  parts.push(text.slice(untouchedStart));
  return { text: parts.join(''), findings: [...findings, ...overflow.values()], truncated };
}
