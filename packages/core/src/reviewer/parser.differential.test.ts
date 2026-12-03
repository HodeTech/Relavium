/**
 * The production parser against an independent second implementation (a character state machine written from the specification table alone,
 * `parser.oracle.test-support.ts`). They must agree on every string below: every row of the table, every single-character mutation of a valid
 * reply, and 10,000 seeded random strings. The property that matters is one-sided and is asserted on its own: NO string the oracle calls
 * invalid is an approval in the production parser.
 */
import { describe, expect, it } from 'vitest';

import { oracleParse } from './parser.oracle.test-support.js';
import { parseReviewerReply } from './parser.js';

const VALID = [
  '{"verdict":"approve","code":"serves_request"}',
  '{"code":"serves_request","verdict":"approve"}',
  '{ "verdict" : "abstain" , "code" : "unclear" }',
  '{"verdict":"abstain","code":"not_requested"}',
  '{"verdict":"abstain","code":"unfamiliar"}',
];

/** The characters a mutation tries: every printable ASCII character, the whitespace and control characters, and a few non-ASCII ones. */
const ALPHABET: readonly string[] = [
  ...Array.from({ length: 0x7f - 0x20 }, (_, index) => String.fromCharCode(0x20 + index)),
  '\t',
  '\n',
  '\r',
  '\u000b',
  '\u000c',
  '\u0000',
  '\u007f',
  ' ',
  'é',
  'ａ',
  '﻿',
  ' ',
  '😀',
];

/** A small seeded generator (mulberry32), so a failure is reproducible. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function agree(reply: string): { readonly agrees: boolean; readonly oneSided: boolean } {
  const production = parseReviewerReply(reply);
  const oracle = oracleParse(reply);
  const sameKind =
    (production.kind === 'invalid' && oracle.verdict === 'invalid') ||
    (production.kind !== 'invalid' &&
      production.kind === oracle.verdict &&
      production.code === oracle.code);
  return {
    agrees: sameKind,
    // The security-relevant half: the oracle's "invalid" is never the production parser's approval.
    oneSided: !(oracle.verdict === 'invalid' && production.kind === 'approve'),
  };
}

describe('the production parser and the independent oracle agree', () => {
  it('on the valid replies', () => {
    for (const reply of VALID) expect(agree(reply)).toEqual({ agrees: true, oneSided: true });
  });

  it('on every single-character deletion, replacement and insertion of every valid reply', () => {
    let checked = 0;
    const disagreements: string[] = [];
    const check = (reply: string): void => {
      checked += 1;
      const result = agree(reply);
      if (!result.agrees || !result.oneSided) disagreements.push(JSON.stringify(reply));
    };
    for (const base of VALID) {
      for (let at = 0; at < base.length; at += 1) {
        check(base.slice(0, at) + base.slice(at + 1));
        for (const ch of ALPHABET) check(base.slice(0, at) + ch + base.slice(at + 1));
      }
      for (let at = 0; at <= base.length; at += 1) {
        for (const ch of ALPHABET) check(base.slice(0, at) + ch + base.slice(at));
      }
    }
    expect(checked).toBeGreaterThan(20_000);
    expect(disagreements).toEqual([]);
  });

  it('on 10,000 seeded random strings, half of them built from the grammar’s own tokens', () => {
    const random = seeded(0x5eed);
    const pieces = [
      '{',
      '}',
      '"',
      ':',
      ',',
      ' ',
      '\t',
      'verdict',
      'code',
      'approve',
      'abstain',
      'serves_request',
      'unclear',
      'not_requested',
      'unfamiliar',
      '\\',
      'u0076',
      '\n',
    ];
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
    const disagreements: string[] = [];
    for (let index = 0; index < 10_000; index += 1) {
      let reply = '';
      const length = 1 + Math.floor(random() * 14);
      for (let part = 0; part < length; part += 1) {
        reply += index % 2 === 0 ? pick(pieces) : pick(ALPHABET);
      }
      const result = agree(reply);
      if (!result.agrees || !result.oneSided) disagreements.push(JSON.stringify(reply));
    }
    expect(disagreements).toEqual([]);
  });

  it('on near-misses the table names: duplicates, nesting, escapes, length, case, quotes, a code of the other verdict', () => {
    const rows = [
      '{"verdict":"approve","verdict":"approve"}',
      '{"verdict":"approve","code":"serves_request","code":"serves_request"}',
      '{"verdict":["approve"],"code":"serves_request"}',
      '{"verdict":"appro\\u0076e","code":"serves_request"}',
      `${VALID[0]}${VALID[0]}`,
      `${VALID[0]} `,
      ` ${VALID[0]}`,
      `${VALID[0]}\n`,
      `{"verdict":"approve","code":"serves_request"${' '.repeat(75)}}`,
      `{"verdict":"approve","code":"serves_request"${' '.repeat(76)}}`,
      '{"Verdict":"approve","code":"serves_request"}',
      "{'verdict':'approve','code':'serves_request'}",
      '{"verdict":"approve","code":"serves_request",}',
      // The code must belong to the verdict (table rows 10 to 13): a stray code is never an approval.
      '{"verdict":"approve","code":"safe"}',
      '{"verdict":"approve","code":"unclear"}',
      '{"verdict":"abstain","code":"serves_request"}',
      '{"verdict":"approve","code":"serves_request","why":"x"}',
    ];
    for (const reply of rows) expect(agree(reply)).toEqual({ agrees: true, oneSided: true });
  });
});
