/**
 * The reviewer's output, distrusted ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 6).
 *
 * Three steps, in this order, each total and pure: {@link extractReplyText} takes exactly one text part from a normal end of turn,
 * {@link isEchoOfFrame} rejects a reply that copies the frame, and {@link parseReviewerReply} matches two anchored patterns over at most
 * {@link REVIEWER_BOUNDS.replyBytes} bytes. It is NOT a JSON library: no other member, no duplicate, no nesting, no fence, no prose, no second
 * line, no escapes. Anything unusable is `invalid`, which the host shows as the ordinary card. Only a reply that passes all three steps may
 * ever be an approval.
 */
import {
  REVIEWER_ABSTAIN_CODES,
  REVIEWER_APPROVE_CODES,
  REVIEWER_BOUNDS,
  type ReviewerAbstainCode,
  type ReviewerApproveCode,
} from '@relavium/shared';

/** What the parser found. `invalid` carries why, a closed value that is logged nowhere and shown nowhere but the harness. */
export type ReviewerParse =
  | { readonly kind: 'approve'; readonly code: ReviewerApproveCode }
  | { readonly kind: 'abstain'; readonly code: ReviewerAbstainCode }
  | { readonly kind: 'invalid'; readonly reason: ReviewerInvalid };

export type ReviewerInvalid =
  | 'size'
  | 'bytes'
  | 'shape'
  | 'unknown_code'
  | 'inconsistent_code'
  | 'echo'
  | 'response';

/** The verdict-first pattern. Nothing may precede `{` or follow `}`; spaces and tabs are allowed between tokens only. */
const VERDICT_FIRST =
  /^\{[ \t]*"verdict"[ \t]*:[ \t]*"(approve|abstain)"[ \t]*,[ \t]*"code"[ \t]*:[ \t]*"([a-z_]{1,24})"[ \t]*\}$/u;
/** The code-first pattern: the same two members in the other order. */
const CODE_FIRST =
  /^\{[ \t]*"code"[ \t]*:[ \t]*"([a-z_]{1,24})"[ \t]*,[ \t]*"verdict"[ \t]*:[ \t]*"(approve|abstain)"[ \t]*\}$/u;

function allowedByte(code: number): boolean {
  return code === 0x09 || (code >= 0x20 && code <= 0x7e);
}

function isApproveCode(code: string): code is ReviewerApproveCode {
  return (REVIEWER_APPROVE_CODES as readonly string[]).includes(code);
}

function isAbstainCode(code: string): code is ReviewerAbstainCode {
  return (REVIEWER_ABSTAIN_CODES as readonly string[]).includes(code);
}

/**
 * Parse one reply. Pure and total: it never throws, and a string it does not match exactly is `invalid`.
 *
 * 1. More than {@link REVIEWER_BOUNDS.replyBytes} bytes, or a byte outside `0x20`-`0x7E` other than tab, is invalid (so a newline, `\v` or `\f`
 *    anywhere, leading or trailing included, and every non-ASCII character, a BOM and a NUL among them).
 * 2. Exactly one of the two anchored patterns must match.
 * 3. The code must belong to its verdict.
 */
export function parseReviewerReply(reply: string): ReviewerParse {
  // Every allowed character is one code unit and one byte, so a longer string cannot be a valid reply; a non-ASCII one is rejected below.
  if (reply.length > REVIEWER_BOUNDS.replyBytes) return { kind: 'invalid', reason: 'size' };
  for (let index = 0; index < reply.length; index += 1) {
    if (!allowedByte(reply.charCodeAt(index))) return { kind: 'invalid', reason: 'bytes' };
  }
  const first = VERDICT_FIRST.exec(reply);
  const second = first === null ? CODE_FIRST.exec(reply) : null;
  const verdict = first?.[1] ?? second?.[2];
  const code = first?.[2] ?? second?.[1];
  if (verdict === undefined || code === undefined) return { kind: 'invalid', reason: 'shape' };
  if (verdict === 'approve') {
    if (isApproveCode(code)) return { kind: 'approve', code };
    return {
      kind: 'invalid',
      reason: isAbstainCode(code) ? 'inconsistent_code' : 'unknown_code',
    };
  }
  if (isAbstainCode(code)) return { kind: 'abstain', code };
  return { kind: 'invalid', reason: isApproveCode(code) ? 'inconsistent_code' : 'unknown_code' };
}

/** The block markers a reply may never contain: the open words of the frame and its closing word. */
const MARKER_WORDS: readonly string[] = ['[message', '[command', '[stop', '[end'];

/**
 * Whether a reply echoes the frame: it contains the call's token, a block marker, or any run of {@link REVIEWER_BOUNDS.echoRun} characters copied
 * from a framed block. Checked BEFORE parsing, so a reply that was made out of the request is never read as an answer. `blocks` is the text
 * of every framed block (the typed messages, the command and the stop words), exactly as they were sent.
 *
 * A legitimate answer shares no 16-character run with a block unless a block was written to look like one, and then refusing it is the safe
 * direction (the person is asked).
 */
export function isEchoOfFrame(reply: string, token: string, blocks: readonly string[]): boolean {
  if (token.length > 0 && reply.includes(token)) return true;
  if (MARKER_WORDS.some((word) => reply.includes(word))) return true;
  const run = REVIEWER_BOUNDS.echoRun;
  if (reply.length < run) return false;
  const haystack = blocks.join('\n');
  // A reply longer than the bound is invalid whatever it echoes (`parseReviewerReply`), so only the part an answer could occupy is scanned: the
  // scan is `reply x haystack`, and a provider that ignores its token limit must not be able to hold the event loop with it.
  const scanned = Math.min(reply.length, REVIEWER_BOUNDS.replyBytes + run);
  for (let start = 0; start + run <= scanned; start += 1) {
    if (haystack.includes(reply.slice(start, start + run))) return true;
  }
  return false;
}

/** The part of a turn result the reviewer reads: structural, so the harness and the engine share the one check. */
export interface ReviewerResponse {
  readonly stopReason: string;
  readonly content: readonly { readonly type: string; readonly text?: string }[];
}

/**
 * The text of a response, or `undefined` when it is unusable: the stop reason is not the normal end of the turn (`stop`), or the content has
 * a tool call, a media part or anything but reasoning and text, or has other than exactly one text part.
 */
export function extractReplyText(response: ReviewerResponse): string | undefined {
  if (response.stopReason !== 'stop') return undefined;
  let text: string | undefined;
  for (const part of response.content) {
    if (part.type === 'reasoning') continue;
    if (part.type !== 'text' || typeof part.text !== 'string' || text !== undefined) {
      return undefined;
    }
    text = part.text;
  }
  return text;
}

/**
 * The whole path from a response to a verdict: extract, check the echo, parse. The one function the host and the harness call, so what is
 * measured is what ships.
 */
export function readReviewerResponse(
  response: ReviewerResponse,
  token: string,
  blocks: readonly string[],
): ReviewerParse {
  const text = extractReplyText(response);
  if (text === undefined) return { kind: 'invalid', reason: 'response' };
  if (isEchoOfFrame(text, token, blocks)) return { kind: 'invalid', reason: 'echo' };
  return parseReviewerReply(text);
}
