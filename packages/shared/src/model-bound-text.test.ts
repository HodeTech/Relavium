import { describe, expect, it } from 'vitest';

import { FORMAT_OR_DEFAULT_IGNORABLE_PATTERN, sanitizeModelBoundText } from './model-bound-text.js';

const TAGS = (text: string): string =>
  Array.from(text, (char) => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join('');

describe('model-bound text', () => {
  it('bounds benign input before the fast path and preserves surrogate pairs at the cut', () => {
    const ascii = 'a'.repeat(10 * 1024 * 1024);
    expect(sanitizeModelBoundText(ascii, { maxCodeUnits: 4 })).toEqual({
      text: 'aaaa',
      truncated: true,
      findings: [],
    });
    expect(sanitizeModelBoundText('a😀z', { maxCodeUnits: 2 })).toEqual({
      text: 'a',
      truncated: true,
      findings: [],
    });
    expect(sanitizeModelBoundText('😀', { maxCodeUnits: 2 })).toEqual({
      text: '😀',
      truncated: false,
      findings: [],
    });
  });

  it('records separate tag runs and makes invisible or invalid characters visible', () => {
    const result = sanitizeModelBoundText(
      'one' + TAGS('left') + '\r\n' + TAGS('right') + '\u2065\u{e01f0}\ud800',
    );
    expect(result).toEqual({
      text: 'one\n<U+2065><U+E01F0><U+D800>',
      truncated: false,
      findings: [
        { kind: 'tag_removed', count: 4, hidden: 'left', line: 1 },
        { kind: 'tag_removed', count: 5, hidden: 'right', line: 2 },
        { kind: 'invisible_escaped', codePoint: 0x2065, count: 1, line: 2 },
        { kind: 'invisible_escaped', codePoint: 0xe01f0, count: 1, line: 2 },
        { kind: 'surrogate_escaped', codePoint: 0xd800, count: 1, line: 2 },
      ],
    });
    expect(sanitizeModelBoundText(result.text)).toEqual({
      text: result.text,
      findings: [],
      truncated: false,
    });
  });

  it('keeps contextual emoji syntax and escapes standalone invisibles', () => {
    const emoji = '👨‍👩‍👧‍👦👩🏽‍💻❤️‍🔥1️⃣';
    const result = sanitizeModelBoundText(emoji + '\na\u200db\u200c\ufe0f', { singleLine: true });
    expect(result.text).toBe(emoji + '<U+000A>a<U+200D>b<U+200C><U+FE0F>');
    expect(result.findings.map(({ codePoint }) => codePoint)).toEqual([10, 0x200d, 0x200c, 0xfe0f]);
  });

  it('bounds tag evidence and aggregates additional findings', () => {
    const result = sanitizeModelBoundText((TAGS('x'.repeat(150)) + 'a').repeat(40));
    expect(result.text).toBe('a'.repeat(40));
    expect(result.findings[0]).toMatchObject({ count: 150, hidden: 'x'.repeat(120) });
    expect(result.findings).toHaveLength(33);
    expect(result.findings.at(-1)).toEqual({ kind: 'tag_removed', count: 1200, line: 1 });
  });

  it('matches the runtime Unicode properties over every code point', () => {
    const displayClass = new RegExp(FORMAT_OR_DEFAULT_IGNORABLE_PATTERN, 'u');
    const runtimeDisplayClass = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/u;
    const runtimeNoncharacters = /[\p{Noncharacter_Code_Point}\p{Cs}]/u;
    const modified: number[] = [];
    const missed: number[] = [];
    const displayDrift: number[] = [];
    for (let cp = 0; cp <= 0x10ffff; cp += 1) {
      const char = String.fromCodePoint(cp);
      const displayInvisible = runtimeDisplayClass.test(char);
      if (displayClass.test(char) !== displayInvisible) displayDrift.push(cp);
      const expected =
        displayInvisible ||
        runtimeNoncharacters.test(char) ||
        cp < 0x20 ||
        (cp >= 0x7f && cp <= 0x9f) ||
        cp === 0x2028 ||
        cp === 0x2029;
      const changed = sanitizeModelBoundText(char, { singleLine: true }).text !== char;
      if (changed && !expected && cp !== 0x2800) modified.push(cp);
      if (expected && !changed) missed.push(cp);
    }
    expect(missed).toEqual([]);
    expect(modified).toEqual([]);
    expect(displayDrift).toEqual([]);
  });
});
