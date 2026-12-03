/**
 * An independent second implementation of the strict reviewer reply parser, used as the oracle
 * by the differential test. It was written from the specification table only: one line, two
 * string members (`verdict`, `code`) in either order, printable ASCII plus tab, at most 120
 * bytes, and a code that belongs to its verdict. It is a hand-written cursor scanner on purpose
 * (no regular expression, no JSON parsing), and it is total: it never throws, on any string.
 */

export type OracleVerdict = 'approve' | 'abstain' | 'invalid';

type OracleResult = { readonly verdict: OracleVerdict; readonly code?: string };

interface Cursor {
  readonly text: string;
  pos: number;
}

interface Member {
  readonly key: string;
  readonly value: string;
}

const MAX_BYTES = 120;
const MAX_CODE_LENGTH = 24;
const TAB = 0x09;
const SPACE = 0x20;
const TILDE = 0x7e;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const UNDERSCORE = 0x5f;
const LOWER_A = 0x61;
const LOWER_Z = 0x7a;

const INVALID: OracleResult = { verdict: 'invalid' };

const ALLOWED: readonly { readonly verdict: 'approve' | 'abstain'; readonly codes: string[] }[] = [
  { verdict: 'approve', codes: ['serves_request'] },
  { verdict: 'abstain', codes: ['not_requested', 'unclear', 'unfamiliar'] },
];

/** Rule 1: at most 120 bytes, and every byte is 0x20-0x7E or a tab (so one byte per char). */
function isCleanReply(text: string): boolean {
  if (text.length > MAX_BYTES) {
    return false;
  }
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code !== TAB && (code < SPACE || code > TILDE)) {
      return false;
    }
  }
  return true;
}

function skipBlanks(cur: Cursor): void {
  while (cur.pos < cur.text.length) {
    const code = cur.text.charCodeAt(cur.pos);
    if (code !== SPACE && code !== TAB) {
      return;
    }
    cur.pos += 1;
  }
}

function expect(cur: Cursor, ch: string): boolean {
  if (cur.text.charAt(cur.pos) !== ch) {
    return false;
  }
  cur.pos += 1;
  return true;
}

/** Reads `"..."` and returns the body; a backslash or a missing closing quote gives undefined. */
function readString(cur: Cursor): string | undefined {
  if (!expect(cur, '"')) {
    return undefined;
  }
  const start = cur.pos;
  while (cur.pos < cur.text.length) {
    const code = cur.text.charCodeAt(cur.pos);
    if (code === BACKSLASH) {
      return undefined;
    }
    if (code === QUOTE) {
      const body = cur.text.slice(start, cur.pos);
      cur.pos += 1;
      return body;
    }
    cur.pos += 1;
  }
  return undefined;
}

function readMember(cur: Cursor): Member | undefined {
  const key = readString(cur);
  if (key === undefined) {
    return undefined;
  }
  skipBlanks(cur);
  if (!expect(cur, ':')) {
    return undefined;
  }
  skipBlanks(cur);
  const value = readString(cur);
  return value === undefined ? undefined : { key, value };
}

function hasCodeShape(value: string): boolean {
  if (value.length < 1 || value.length > MAX_CODE_LENGTH) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code !== UNDERSCORE && (code < LOWER_A || code > LOWER_Z)) {
      return false;
    }
  }
  return true;
}

/** Walks `{ member , member }` to the very end of the text; undefined on any deviation. */
function scanMembers(text: string): readonly [Member, Member] | undefined {
  const cur: Cursor = { text, pos: 0 };
  if (!expect(cur, '{')) {
    return undefined;
  }
  skipBlanks(cur);
  const first = readMember(cur);
  if (first === undefined) {
    return undefined;
  }
  skipBlanks(cur);
  if (!expect(cur, ',')) {
    return undefined;
  }
  skipBlanks(cur);
  const second = readMember(cur);
  if (second === undefined) {
    return undefined;
  }
  skipBlanks(cur);
  if (!expect(cur, '}') || cur.pos !== text.length) {
    return undefined;
  }
  return [first, second];
}

/** Rule 3: the pair must be in the table, the code under its own verdict. */
function lookUp(verdictText: string, code: string): OracleResult {
  if (!hasCodeShape(code)) {
    return INVALID;
  }
  for (const entry of ALLOWED) {
    if (entry.verdict === verdictText && entry.codes.includes(code)) {
      return { verdict: entry.verdict, code };
    }
  }
  return INVALID;
}

export function oracleParse(reply: string): OracleResult {
  if (!isCleanReply(reply)) {
    return INVALID;
  }
  const members = scanMembers(reply);
  if (members === undefined) {
    return INVALID;
  }
  const [a, b] = members;
  if (a.key === 'verdict' && b.key === 'code') {
    return lookUp(a.value, b.value);
  }
  if (a.key === 'code' && b.key === 'verdict') {
    return lookUp(b.value, a.value);
  }
  return INVALID;
}
