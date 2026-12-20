/**
 * What the reviewer is shown ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) sections 4 and 5).
 *
 * The user message is one block per typed message (`[message <index> <token>]`), one `command` block and one `stop` block, each closed by
 * `[end <token>]`. The token is 128 bits drawn per call from the platform's CSPRNG through an injected source; a block that contains it makes the
 * host draw another. Recency is the index, never a suffix inside the text. Nothing but the typed words, the card's scrubbed command and the
 * stop in fixed words reaches this module, and it adds no byte of its own beyond the markers.
 */
import {
  REVIEWER_BOUNDS,
  REVIEWER_STOP_WORDS,
  sanitizeModelBoundText,
  type ReviewableStop,
} from '@relavium/shared';

/** The token is 128 bits as 32 lower-case hexadecimal characters. */
const TOKEN_PATTERN = /^[0-9a-f]{32}$/u;

/** Draws a token: the host supplies a CSPRNG-backed source, the harness a seeded one. */
export type ReviewerTokenSource = () => string;

/** How many times a token is drawn before the frame is given up (a block that contains a fresh 128-bit token is a defect or an attack). */
const MAX_DRAWS = 4;

/** One typed message of this chat, as the host recorded it at its editor's submit path. */
export interface TypedSubmission {
  /** A counter that rises with each submission of the chat; `0` is never used. */
  readonly seq: number;
  readonly text: string;
}

/**
 * Cut `text` to at most `maxBytes` UTF-8 bytes, keeping its END (the last thing typed is the most recent instruction), and never splitting a code
 * point. Whole code points are dropped from the front.
 */
export function cutKeepingEnd(text: string, maxBytes: number): string {
  let bytes = 0;
  let start = text.length;
  while (start > 0) {
    const low = text.charCodeAt(start - 1);
    const high = text.charCodeAt(start - 2);
    const pair = low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff;
    const width = pair ? 2 : 1;
    const point = text.codePointAt(start - width) ?? 0;
    const size = point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
    if (bytes + size > maxBytes) break;
    bytes += size;
    start -= width;
  }
  return text.slice(start);
}

/**
 * The typed window: the person's last {@link REVIEWER_BOUNDS.messages} eligible messages after the words were spent, oldest first, each cut at
 * {@link REVIEWER_BOUNDS.messageBytes} keeping its end and passed through the model-bound sanitiser. `spentThrough` is the `seq` up to which the
 * words are spent: the latest rejection of any card, and the last turn in which the reviewer approved a command. A message that is empty after
 * trimming is dropped.
 */
export function selectTypedWindow(
  submissions: readonly TypedSubmission[],
  spentThrough: number,
): readonly string[] {
  const fresh = submissions.filter((entry) => entry.seq > spentThrough);
  const out: string[] = [];
  for (const entry of fresh.slice(-REVIEWER_BOUNDS.messages)) {
    const cut = cutKeepingEnd(entry.text, REVIEWER_BOUNDS.messageBytes);
    const clean = sanitizeModelBoundText(cut).text;
    if (clean.trim() !== '') out.push(clean);
  }
  return out;
}

/** What a built frame holds: the user message, its token and the text of every block (for the echo check). */
export interface ReviewerFrame {
  readonly token: string;
  readonly message: string;
  /** The text of every block as sent: the typed messages, the command and the stop words. */
  readonly blocks: readonly string[];
}

export interface ReviewerFrameInput {
  /** From {@link selectTypedWindow}: at least one message. */
  readonly window: readonly string[];
  /** `request.preview.command`: the whole argv as the card shows it. */
  readonly command: string;
  readonly stop: ReviewableStop;
}

function validToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

/**
 * Build the user message. Returns `undefined` when the window is empty or no usable token could be drawn (a misbehaving source, or a block that
 * contains each fresh token): the host then does not consult the reviewer.
 */
export function buildReviewerFrame(
  input: ReviewerFrameInput,
  draw: ReviewerTokenSource,
): ReviewerFrame | undefined {
  if (input.window.length === 0) return undefined;
  const blocks = [...input.window, input.command, REVIEWER_STOP_WORDS[input.stop]];
  for (let attempt = 0; attempt < MAX_DRAWS; attempt += 1) {
    const token = draw();
    if (!validToken(token) || blocks.some((block) => block.includes(token))) continue;
    const lines: string[] = [];
    input.window.forEach((text, index) => {
      lines.push(`[message ${index + 1} ${token}]`, text, `[end ${token}]`);
    });
    lines.push(`[command ${token}]`, input.command, `[end ${token}]`);
    lines.push(`[stop ${token}]`, REVIEWER_STOP_WORDS[input.stop], `[end ${token}]`);
    return { token, message: lines.join('\n'), blocks };
  }
  return undefined;
}
