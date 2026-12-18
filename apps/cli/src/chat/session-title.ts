import { createHash } from 'node:crypto';
import { captureChatTitle, chatName, type ChatTitleSource } from '@relavium/shared';

import type { SubmittedNoteSource } from '../notes/quote-sources.js';
import { INVISIBLE_CHARS } from '../render/invisible-chars.js';
import { looksLikeProviderKey } from '../render/provider-key-shape.js';
import { sanitizeUntrusted, sanitizeUntrustedInline } from '../render/sanitize.js';
import { flowLine } from '../render/tui/flow-text.js';
import { blankMarkerLookalikes, inertHomeField } from '../render/tui/home-row-text.js';
import { screenText } from '../render/tui/screen-text.js';

/** A comparison may fold compatibility forms. The editor must keep the
 * literal, validated spelling, including contextual emoji and punctuation. */
function project(text: string): string {
  const comparison = text.normalize('NFKC').replace(INVISIBLE_CHARS, '');
  return !looksLikeProviderKey(text) &&
    sanitizeUntrustedInline(text) === text &&
    screenText(text) === text &&
    inertHomeField(blankMarkerLookalikes(text)) === text &&
    flowLine(text) === comparison
    ? text
    : '';
}
export function editableChatName(input: string) {
  return chatName(input, project);
}
export function safeChatTitle(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return editableChatName(value)?.value === value ? value : undefined;
}
export function isDisplayableChatTitle(value: string): boolean {
  return safeChatTitle(value) !== undefined;
}
export function authoredChatName(sources: readonly (SubmittedNoteSource | undefined)[]) {
  const candidates = sources.map(
    (source): ChatTitleSource =>
      !source || source.attachmentOnly || (source.noteEligible === false && !source.literalEligible)
        ? { origin: 'unavailable' }
        : {
            origin: 'authored',
            text: source.text,
            ...(source.fileMarkers ? { fileMarkers: source.fileMarkers } : {}),
          },
  );
  // Check the entire bounded input, including both normalized forms, before
  // making a compact seed. A cut can destroy the evidence of a credential.
  return captureChatTitle(
    candidates,
    (text) => (looksLikeProviderKey(text) ? '' : sanitizeUntrusted(text)),
    project,
  );
}

/** Display only. Selection and writes always use the original bound ID. */
export function chatReference(id: string) {
  return createHash('sha256').update('chat-reference-v1\0').update(id).digest('hex').slice(0, 12);
}

/**
 * Derive a readable session title from the FIRST user message (2.5.B) so the Home list shows a glance-able label
 * instead of a bare session id. Pure + framework-free; the persister sets it on the first turn of every chat
 * session (so `relavium chat` and a Home-started chat both get one). An LLM-summarised title is Phase 3.
 *
 * The title is STORAGE-shaped here (whitespace collapsed to one line, trimmed, truncated to ~40 chars with an
 * ellipsis); CONTROL-char sanitization is the display's job (the Home projection runs `sanitizeInline` on the
 * title when it renders), mirroring the chat transcript's "raw in storage, sanitized at the boundary" rule.
 */

/** The max length of a derived session title, in Unicode code points — the readable width of the Home strip. */
export const SESSION_TITLE_MAX = 40;

/** The first user message → a one-line, trimmed, truncated title, or `undefined` for an empty/blank message. */
export function deriveSessionTitle(firstMessage: string): string | undefined {
  const oneLine = firstMessage.replace(/\s+/g, ' ').trim();
  if (oneLine.length === 0) return undefined; // a blank first message keeps the session title unset (not "")
  // Fast path: a UTF-16 length ≤ MAX implies ≤ MAX code points, so the title never truncates — and a huge pasted
  // first message (a log dump) never walks the whole string.
  if (oneLine.length <= SESSION_TITLE_MAX) return oneLine;
  // Otherwise walk by CODE POINT (not UTF-16 unit — a code-unit cut could split an astral char and leave a lone
  // surrogate / mojibake), bounded to MAX+1 points: track the UTF-16 index AFTER the (MAX-1)th point as the cut.
  let cutUnits = oneLine.length; // default: the string has ≤ MAX points (no truncation) — set below if longer
  let units = 0;
  let points = 0;
  for (const codePoint of oneLine) {
    if (points === SESSION_TITLE_MAX - 1) cutUnits = units; // remember where MAX-1 code points end
    points += 1;
    units += codePoint.length;
    if (points > SESSION_TITLE_MAX) {
      return `${oneLine.slice(0, cutUnits).trimEnd()}…`; // more than MAX points ⇒ truncate at the MAX-1 boundary
    }
  }
  return oneLine; // exactly MAX code points (or fewer after the astral-aware count) ⇒ no truncation
}
