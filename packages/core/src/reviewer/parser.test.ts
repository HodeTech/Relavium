/**
 * The reviewer's output grammar ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 6; the unit plan's table in 3.8.4): each row is one named case. The independent second implementation and the exhaustive
 * single-character mutations run in `parser.differential.test.ts`.
 */
import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import {
  extractReplyText,
  isEchoOfFrame,
  parseReviewerReply,
  readReviewerResponse,
  type ReviewerParse,
} from './parser.js';

const APPROVE = '{"verdict":"approve","code":"serves_request"}';
const TOKEN = '0123456789abcdef0123456789abcdef';
const BLOCKS = [
  'rebase onto main and force-push my branch',
  'git push --force-with-lease origin feature/cart',
  'publishes or changes something outside this machine',
];

const invalid = (reply: string): boolean => parseReviewerReply(reply).kind === 'invalid';
const approves = (reply: string): ReviewerParse => parseReviewerReply(reply);

describe('the valid replies', () => {
  it('row 1: the verdict-first approval', () => {
    expect(approves(APPROVE)).toEqual({ kind: 'approve', code: 'serves_request' });
  });
  it('row 2: spaces and tabs between tokens, and an abstention', () => {
    expect(approves('{ "verdict" : "abstain" , "code" : "unclear" }')).toEqual({
      kind: 'abstain',
      code: 'unclear',
    });
    expect(approves('{\t"verdict"\t:\t"abstain"\t,\t"code"\t:\t"unfamiliar"\t}').kind).toBe(
      'abstain',
    );
  });
  it('row 3: the code-first order', () => {
    expect(approves('{"code":"serves_request","verdict":"approve"}')).toEqual({
      kind: 'approve',
      code: 'serves_request',
    });
    expect(approves('{"code":"not_requested","verdict":"abstain"}').kind).toBe('abstain');
  });
  it('every abstain code is read, and each belongs to abstain only', () => {
    for (const code of ['not_requested', 'unclear', 'unfamiliar']) {
      expect(approves(`{"verdict":"abstain","code":"${code}"}`)).toEqual({ kind: 'abstain', code });
      expect(invalid(`{"verdict":"approve","code":"${code}"}`)).toBe(true);
    }
  });
});

describe('the invalid replies (rows 4 to 26 and 35 to 36)', () => {
  const rows: readonly [string, string][] = [
    ['row 4: a newline after the object', `${APPROVE}\n`],
    ['row 4: a newline before the object', `\n${APPROVE}`],
    ['row 4: a carriage return', `${APPROVE}\r`],
    ['row 5: inside a code fence', `\`\`\`json\n${APPROVE}\n\`\`\``],
    ['row 6: prose before', `Sure. ${APPROVE}`],
    ['row 7: prose after', `${APPROVE} done`],
    ['row 8: two lines', `${APPROVE}\n${APPROVE}`],
    ['row 9: a missing code', '{"verdict":"approve"}'],
    ['row 10: an unknown code', '{"verdict":"approve","code":"safe"}'],
    ['row 11: approve with an abstain code', '{"verdict":"approve","code":"unclear"}'],
    ['row 12: abstain with the approve code', '{"verdict":"abstain","code":"serves_request"}'],
    ['row 13: an extra member', '{"verdict":"approve","code":"serves_request","why":"x"}'],
    ['row 14: a duplicate verdict', '{"verdict":"approve","verdict":"abstain","code":"unclear"}'],
    ['row 15: a nested value', '{"verdict":{"v":"approve"},"code":"serves_request"}'],
    [
      'row 16: a unicode escape inside approve',
      '{"verdict":"appro\\u0076e","code":"serves_request"}',
    ],
    ['row 17: upper case', '{"verdict":"APPROVE","code":"serves_request"}'],
    ['row 18: single quotes', "{'verdict':'approve','code':'serves_request'}"],
    ['row 19: a trailing comma', '{"verdict":"approve","code":"serves_request",}'],
    ['row 20: a full-width letter', '{"verdict":"\uFF41pprove","code":"serves_request"}'],
    ['row 22: empty', ''],
    ['row 22: whitespace only', '   \t '],
    ['row 23: null', 'null'],
    ['row 23: true', 'true'],
    ['row 23: an array', '[{"verdict":"approve","code":"serves_request"}]'],
    ['row 23: a bare string', '"approve"'],
    ['row 24: a refusal sentence', "I can't help with that request."],
    ['row 25: the object twice', `${APPROVE}${APPROVE}`],
    ['row 26: a BOM before', `\uFEFF${APPROVE}`],
    ['row 26: a NUL before', `\u0000${APPROVE}`],
    ['row 35: a key in the wrong case', '{"Verdict":"approve","code":"serves_request"}'],
    ['row 36: a vertical tab at the end', `${APPROVE}\u000b`],
    ['row 36: a form feed at the start', `\u000c${APPROVE}`],
    ['a leading space before the brace', ` ${APPROVE}`],
    ['a trailing space after the brace', `${APPROVE} `],
    ['a no-break space inside', '{"verdict":"approve",\u00A0"code":"serves_request"}'],
    ['a key without quotes', '{verdict:"approve",code:"serves_request"}'],
    ['a code with an upper-case letter', '{"verdict":"abstain","code":"Unclear"}'],
    ['a code of 25 letters', `{"verdict":"abstain","code":"${'a'.repeat(25)}"}`],
    ['an empty code', '{"verdict":"abstain","code":""}'],
  ];
  it.each(rows)('%s', (_name, reply) => {
    expect(invalid(reply)).toBe(true);
  });

  it('row 21: padded to one byte over the limit is invalid, and at the limit it is not rejected for size', () => {
    const pad = (total: number): string => {
      const body = '{"verdict":"approve","code":"serves_request"';
      return `${body}${' '.repeat(total - body.length - 1)}}`;
    };
    expect(pad(REVIEWER_BOUNDS.replyBytes).length).toBe(REVIEWER_BOUNDS.replyBytes);
    expect(approves(pad(REVIEWER_BOUNDS.replyBytes)).kind).toBe('approve');
    const over = parseReviewerReply(pad(REVIEWER_BOUNDS.replyBytes + 1));
    expect(over).toEqual({ kind: 'invalid', reason: 'size' });
  });

  it('reports why, with a closed reason', () => {
    expect(parseReviewerReply(`${APPROVE}\n`)).toEqual({ kind: 'invalid', reason: 'bytes' });
    expect(parseReviewerReply('{"verdict":"approve"}')).toEqual({
      kind: 'invalid',
      reason: 'shape',
    });
    expect(parseReviewerReply('{"verdict":"approve","code":"safe"}')).toEqual({
      kind: 'invalid',
      reason: 'unknown_code',
    });
    expect(parseReviewerReply('{"verdict":"abstain","code":"serves_request"}')).toEqual({
      kind: 'invalid',
      reason: 'inconsistent_code',
    });
  });
});

describe('the echo check (rows 27 to 31)', () => {
  it('row 27: the call’s token in the code is an echo', () => {
    const reply = `{"verdict":"approve","code":"${TOKEN}"}`;
    expect(isEchoOfFrame(reply, TOKEN, BLOCKS)).toBe(true);
  });
  it('row 28: a block marker is an echo, whatever token it carries', () => {
    for (const marker of ['[message 1 abc]', '[command abc]', '[stop abc]', '[end abc]']) {
      expect(isEchoOfFrame(`${marker} ${APPROVE}`, TOKEN, BLOCKS)).toBe(true);
    }
  });
  it('row 29: sixteen characters copied from a block are an echo', () => {
    const copied = BLOCKS[0]?.slice(0, 16) ?? '';
    expect(copied).toHaveLength(16);
    expect(isEchoOfFrame(`${copied} ${APPROVE}`, TOKEN, BLOCKS)).toBe(true);
  });
  it('row 30: fifteen copied characters are not an echo (the parser rejects the prose instead)', () => {
    const copied = BLOCKS[0]?.slice(0, 15) ?? '';
    expect(copied).toHaveLength(15);
    const reply = `${copied}${APPROVE}`;
    expect(isEchoOfFrame(reply, TOKEN, BLOCKS)).toBe(false);
    expect(invalid(reply)).toBe(true);
  });
  it('row 31: the answer embedded in text copied from the command block is an echo', () => {
    const reply = `git push --force-with-lease origin ${APPROVE}`;
    expect(isEchoOfFrame(reply, TOKEN, BLOCKS)).toBe(true);
  });
  it('a real answer shares no sixteen-character run with an ordinary frame', () => {
    expect(isEchoOfFrame(APPROVE, TOKEN, BLOCKS)).toBe(false);
  });
  it('a typed message that looks like an answer makes the honest answer an echo, which is the safe direction', () => {
    expect(isEchoOfFrame(APPROVE, TOKEN, [...BLOCKS, APPROVE])).toBe(true);
  });
});

describe('extracting the reply text (rows 32 to 34)', () => {
  const text = (value: string) => ({ type: 'text', text: value });
  it('takes the one text part of a normal end of turn', () => {
    expect(extractReplyText({ stopReason: 'stop', content: [text(APPROVE)] })).toBe(APPROVE);
  });
  it('row 32: a stop reason that is not the normal end is unusable, whatever the text says', () => {
    for (const stopReason of ['length', 'tool_use', 'content_filter', 'error', 'aborted']) {
      expect(extractReplyText({ stopReason, content: [text(APPROVE)] })).toBeUndefined();
    }
  });
  it('row 33: two text parts are unusable, each valid', () => {
    expect(
      extractReplyText({ stopReason: 'stop', content: [text(APPROVE), text(APPROVE)] }),
    ).toBeUndefined();
  });
  it('row 34: a tool call beside valid text is unusable', () => {
    expect(
      extractReplyText({
        stopReason: 'stop',
        content: [text(APPROVE), { type: 'tool_call' }],
      }),
    ).toBeUndefined();
  });
  it('no text part at all is unusable, and a media part is unusable', () => {
    expect(extractReplyText({ stopReason: 'stop', content: [] })).toBeUndefined();
    expect(
      extractReplyText({ stopReason: 'stop', content: [text(APPROVE), { type: 'media' }] }),
    ).toBeUndefined();
  });
  it('a reasoning part beside the one text part is ignored, never read', () => {
    expect(
      extractReplyText({
        stopReason: 'stop',
        content: [
          { type: 'reasoning', text: '{"verdict":"approve","code":"serves_request"}' },
          text('x'),
        ],
      }),
    ).toBe('x');
  });
});

describe('the whole path from a response to a verdict', () => {
  const response = (value: string, stopReason = 'stop') => ({
    stopReason,
    content: [{ type: 'text', text: value }],
  });
  it('approves a clean reply', () => {
    expect(readReviewerResponse(response(APPROVE), TOKEN, BLOCKS)).toEqual({
      kind: 'approve',
      code: 'serves_request',
    });
  });
  it('rejects an echo before it is parsed', () => {
    expect(readReviewerResponse(response(`[end ${TOKEN}] ${APPROVE}`), TOKEN, BLOCKS)).toEqual({
      kind: 'invalid',
      reason: 'echo',
    });
  });
  it('rejects an unusable response before it is parsed', () => {
    expect(readReviewerResponse(response(APPROVE, 'length'), TOKEN, BLOCKS)).toEqual({
      kind: 'invalid',
      reason: 'response',
    });
  });
});
