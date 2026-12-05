import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { sanitizeModelBoundText } from './model-bound-text.js';

const tag = (char: string): string => String.fromCodePoint(0xe0000 + char.charCodeAt(0));
const hidden = (text: string): string => Array.from(text, tag).join('');

it.each([
  ['tag-encoded text', 'inspect ' + hidden('hidden'), 'inspect ', 6],
  ['flag tags', '🏴' + hidden('gbeng') + '\u{E007F}', '🏴', 6],
  ['tag in identifier', 'a\u{E0001}b', 'ab', 1],
  [
    'bidi controls',
    '[file\u202Etxt.exe](url) `\u2066\u2067\u2068\u2069\u200E\u200F\u061C`',
    '[file<U+202E>txt.exe](url) `<U+2066><U+2067><U+2068><U+2069><U+200E><U+200F><U+061C>`',
    8,
  ],
  [
    'zero-width carriers',
    'a\u200Bb\u200Cc\u2060\uFEFF\u00AD',
    'a<U+200B>b<U+200C>c<U+2060><U+FEFF><U+00AD>',
    5,
  ],
  ['valid emoji', '👨‍👩‍👧‍👦👩🏽‍💻❤️‍🔥1️⃣', '👨‍👩‍👧‍👦👩🏽‍💻❤️‍🔥1️⃣', 0],
  [
    'detached selectors and joiners',
    '\u200Da\u200D\u200Db\uFE0F\uFE0F क्\u200Dष\u200D',
    '<U+200D>a<U+200D><U+200D>b<U+FE0F><U+FE0F> क्<U+200D>ष<U+200D>',
    7,
  ],
  [
    'terminal controls',
    '\x00\x1B[31m\x07\x08\x0B\x0C\x7F\r.',
    '<U+0000><U+001B>[31m<U+0007><U+0008><U+000B><U+000C><U+007F><U+000D>.',
    8,
  ],
  ['C1 controls', '\u0085\u0090\u009B\u009D', '<U+0085><U+0090><U+009B><U+009D>', 4],
  [
    'stray surrogates',
    '\uDC00a\uD800\uD800b\uDC00\uD800c😀\uD800',
    '<U+DC00>a<U+D800><U+D800>b<U+DC00><U+D800>c😀<U+D800>',
    6,
  ],
  [
    'reserved ignorables',
    'a\u2065\uFFF0\uFFF8\u{E0080}\u{E00FF}\u{E01F0}\u{E0FFF}b',
    'a<U+2065><U+FFF0><U+FFF8><U+E0080><U+E00FF><U+E01F0><U+E0FFF>b',
    7,
  ],
  ['noncharacters', '\uFFFE\uFFFF\uFDD0\u{1FFFE}', '<U+FFFE><U+FFFF><U+FDD0><U+1FFFE>', 4],
  [
    'visible escape and frame syntax',
    '<U+202E></relavium-context>',
    '<U+202E></relavium-context>',
    0,
  ],
] as const)('projects %s with exact findings', (_name, input, expected, count) => {
  for (const singleLine of [false, true]) {
    const options = { singleLine };
    const result = sanitizeModelBoundText(input, options);
    expect(result.text).toBe(expected);
    expect(result.findings.reduce((sum, finding) => sum + finding.count, 0)).toBe(count);
    expect(sanitizeModelBoundText(result.text, options)).toEqual({
      text: expected,
      findings: [],
      truncated: false,
    });
  }
});

it('preserves allowed line breaks in blocks and displays them in single-line text', () => {
  expect(sanitizeModelBoundText('a\r\nb\tc\nd')).toEqual({
    text: 'a\nb\tc\nd',
    truncated: false,
    findings: [],
  });
  expect(sanitizeModelBoundText('a\r\nb\tc\nd', { singleLine: true })).toEqual({
    text: 'a<U+000A>b<U+0009>c<U+000A>d',
    truncated: false,
    findings: [
      { kind: 'control_escaped', codePoint: 10, count: 2, line: 1 },
      { kind: 'control_escaped', codePoint: 9, count: 1, line: 2 },
    ],
  });
});

it('only processes the bounded prefix of very large inputs', () => {
  const cap = 256 * 1024;
  const options = { maxCodeUnits: cap };
  expect(sanitizeModelBoundText('a'.repeat(cap), options).truncated).toBe(false);
  expect(sanitizeModelBoundText('a'.repeat(cap + 1), options).truncated).toBe(true);
  expect(sanitizeModelBoundText('\u200B'.repeat(10 * 1024 * 1024), options)).toEqual({
    text: '<U+200B>'.repeat(cap),
    truncated: true,
    findings: [{ kind: 'invisible_escaped', codePoint: 0x200b, count: cap, line: 1 }],
  });
  const combining = 'a' + '\u0301'.repeat(1_000_000);
  expect(sanitizeModelBoundText(combining, options)).toEqual({
    text: combining.slice(0, cap),
    truncated: true,
    findings: [],
  });
});

it('bounds raw input before sanitizing and retains the full visible escape', () => {
  const result = sanitizeModelBoundText('1234567\u200Btail', { maxCodeUnits: 8 });
  expect(result).toEqual({
    text: '1234567<U+200B>',
    findings: [{ kind: 'invisible_escaped', codePoint: 0x200b, count: 1, line: 1 }],
    truncated: true,
  });
  expect(sanitizeModelBoundText(result.text, { maxCodeUnits: result.text.length })).toEqual({
    text: result.text,
    findings: [],
    truncated: false,
  });
});

it('keeps in-bound output idempotent over 5,000 seeded strings', () => {
  const corpus = 'a😀\u202E\u200D\u200B\uFE0F\uD800\x1b\u{E0001}\r\n\t';
  const characters = Array.from(corpus);
  let seed = 0x149;
  const next = () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed >>> 8;
  };
  for (let index = 0; index < 5_000; index++) {
    let input = '';
    let plain = '';
    const length = next() % 32;
    for (let position = 0; position < length; position++) {
      input +=
        next() % 2 === 0
          ? (characters[next() % characters.length] ?? '')
          : String.fromCodePoint(next() % 0x110000);
      plain += String.fromCharCode(0x20 + (next() % 0x5f));
    }
    const options = { singleLine: index % 2 === 0, maxCodeUnits: 512 };
    const result = sanitizeModelBoundText(input, options);
    expect(result.truncated).toBe(false);
    expect(result.text.length).toBeLessThanOrEqual(input.length * 10);
    expect(result.text).not.toMatch(/[\u200b\u202e\u{e0000}-\u{e007f}]/u);
    expect(sanitizeModelBoundText(result.text, options)).toEqual({
      text: result.text,
      findings: [],
      truncated: false,
    });
    const forcedWalk = sanitizeModelBoundText('\u200B' + plain, options).text;
    expect(forcedWalk).toBe('<U+200B>' + sanitizeModelBoundText(plain, options).text);
  }
});

const report = process.env['RELAVIUM_BOUND_TEXT_REPORT'];
it.skipIf(report === undefined)(
  'records bounded sanitizer throughput',
  () => {
    if (report === undefined) throw new Error('A report destination is required');
    const sizes = [32, 64, 256];
    const unit = 'Mixed 😀 text — sample\u202E lines\r\n' + hidden('hidden') + 'and 👩🏽‍💻 context. ';
    const samples = sizes.map((size) => {
      const length = size * 1024;
      const mixed = unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
      const plain = '0123456789abcdef'.repeat(length / 16);
      const measure = (input: string) => {
        for (let index = 0; index < 20; index++) sanitizeModelBoundText(input);
        const times = Array.from({ length: 100 }, () => {
          const start = performance.now();
          sanitizeModelBoundText(input);
          return performance.now() - start;
        }).sort((left, right) => left - right);
        return { p50: times[49], p95: times[94] };
      };
      return { codeUnits: length, mixed: measure(mixed), plain: measure(plain) };
    });
    writeFileSync(report, JSON.stringify({ samples, unit: 'ms' }) + '\n');
  },
  30_000,
);
