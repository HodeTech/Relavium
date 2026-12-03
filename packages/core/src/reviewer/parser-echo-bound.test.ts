/**
 * The echo scan is bounded ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 6): it is `reply x frame`, and a provider that ignores its token limit must not hold the event loop with a long reply. A reply longer than
 * the bound is invalid whatever it echoes, so only the part an answer could occupy is scanned. Nothing here measures time.
 */
import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { isEchoOfFrame, readReviewerResponse } from './parser.js';

const TOKEN = '0123456789abcdef0123456789abcdef';
const COPIED = 'git push --force origin main'; // 28 characters of a framed command
const BLOCKS = [COPIED];
const respond = (text: string) =>
  readReviewerResponse({ stopReason: 'stop', content: [{ type: 'text', text }] }, TOKEN, BLOCKS);

describe('a reply longer than the bound', () => {
  const bound = REVIEWER_BOUNDS.replyBytes + REVIEWER_BOUNDS.echoRun;

  it('is invalid for its size when what it copies lies beyond the part an answer could occupy', () => {
    const reply = `${'x'.repeat(bound + 10)} ${COPIED}`;
    expect(isEchoOfFrame(reply, TOKEN, BLOCKS)).toBe(false);
    expect(respond(reply)).toEqual({ kind: 'invalid', reason: 'size' });
  });

  it('is still an echo when it copies the frame inside that part', () => {
    const reply = `${COPIED} ${'x'.repeat(bound + 10)}`;
    expect(isEchoOfFrame(reply, TOKEN, BLOCKS)).toBe(true);
    expect(respond(reply)).toEqual({ kind: 'invalid', reason: 'echo' });
  });

  it('still carries its token or a marker anywhere: those are not bounded', () => {
    expect(isEchoOfFrame(`${'x'.repeat(bound * 4)}${TOKEN}`, TOKEN, BLOCKS)).toBe(true);
    expect(isEchoOfFrame(`${'x'.repeat(bound * 4)}[message`, TOKEN, BLOCKS)).toBe(true);
  });
});
