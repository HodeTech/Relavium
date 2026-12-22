import type { NoteEvidence } from '@relavium/core';
import {
  REVIEWER_BOUNDS,
  sanitizeModelBoundText,
  utf8ByteLength,
  type NoteSource,
} from '@relavium/shared';

const MAX_PASTE = 200;
const MAX_ENTRIES = 50;
const MAX_BYTES = 65_536;

/** The source is the editor text before attachment expansion. */
export interface SubmittedNoteSource {
  readonly text: string;
  /** A bulk terminal input can reach Notes without being eligible for a reviewer request. */
  readonly reviewerEligible?: false;
  /** A clean bracketed paste can be literal without qualifying as a Notes quote. */
  readonly noteEligible?: false;
  readonly literalEligible?: true;
  /** No human instructions remain after excluding the consumed markers. */
  readonly attachmentOnly?: true;
  /** Host routing only. Never evidence for Notes, reviewer, titles or execution. */
  readonly intentText?: string;
  readonly fileMarkers?: readonly string[];
  /** Host-private canonical paths of the file attachments that were sent. */
  readonly fileTouches?: readonly string[];
}

export function oversizedNotePaste(text: string): boolean {
  if (text.length <= MAX_PASTE) return false;
  let points = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (++points > MAX_PASTE) return true;
    if ((text.codePointAt(index) ?? 0) > 0xffff) index += 1;
  }
  return false;
}

/**
 * One chunk of keyboard input longer than the reviewer's bound that did not arrive as a bracketed paste: typing delivers a few characters at a
 * time, so a long chunk is a paste the terminal did not mark, and the message that holds it is not the person's typed words
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 4).
 */
export function isUnmarkedBulkInput(raw: string): boolean {
  if (raw.length <= REVIEWER_BOUNDS.chunkCodePoints) return false;
  let points = 0;
  for (let index = 0; index < raw.length; index += 1) {
    if (++points > REVIEWER_BOUNDS.chunkCodePoints) return true;
    if ((raw.codePointAt(index) ?? 0) > 0xffff) index += 1;
  }
  return false;
}

/** Reject a draft whose visible characters could have crossed an erased input character. */
export function hasLossyNoteInput(raw: string, editorText: string): boolean {
  const normalEndings = raw.replace(/\r\n?/gu, '\n');
  if (normalEndings !== editorText) return true;
  return (
    sanitizeModelBoundText(normalEndings.replace(/[\n\t]/gu, ' '), {
      singleLine: true,
    }).findings.length > 0
  );
}

interface PickedMarker {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

interface DraftPosition {
  readonly text: string;
  readonly cursor: number;
}

function intactMarker(draft: string, marker: PickedMarker): boolean {
  return (
    draft.indexOf(marker.text) === marker.start &&
    draft.lastIndexOf(marker.text) === marker.start &&
    /\s/u.test(draft[marker.start - 1] ?? ' ') &&
    /\s/u.test(draft[marker.end] ?? ' ')
  );
}

/** Track picker positions. Identical occurrences make the source ambiguous to a text edit. */
export class NoteDraftMarkers {
  #picked: PickedMarker[] = [];

  add(draft: string, start: number, text: string): boolean {
    const marker = { start, end: start + text.length, text };
    if (draft.length > MAX_BYTES || this.#picked.length >= 64 || !intactMarker(draft, marker))
      return false;
    this.#picked.push(marker);
    return true;
  }

  edit(previous: DraftPosition, draft: DraftPosition): boolean {
    if (draft.text === '') this.#picked = [];
    if (this.#picked.length === 0 || draft.text === previous.text) return true;

    const shift = draft.text.length - previous.text.length;
    // Insertions start at the old cursor. Deletes leave the cursor at the cut point.
    const from = shift > 0 ? previous.cursor : draft.cursor;
    const oldEnd = from + Math.max(0, -shift);
    const newEnd = from + Math.max(0, shift);
    if (
      draft.text.length > MAX_BYTES ||
      shift === 0 ||
      (shift > 0 ? draft.cursor !== newEnd : previous.cursor < from || previous.cursor > oldEnd) ||
      previous.text.slice(0, from) !== draft.text.slice(0, from) ||
      previous.text.slice(oldEnd) !== draft.text.slice(newEnd)
    ) {
      this.#picked = [];
      return false;
    }
    const moved = [];
    for (const marker of this.#picked) {
      if (from < marker.end && oldEnd > marker.start) {
        this.#picked = [];
        return false;
      }
      const next =
        oldEnd > marker.start
          ? marker
          : { ...marker, start: marker.start + shift, end: marker.end + shift };
      if (!intactMarker(draft.text, next)) {
        this.#picked = [];
        return false;
      }
      moved.push(next);
    }
    this.#picked = moved;
    return true;
  }
}

export function eligibleNoteSegments({
  text,
  fileMarkers = [],
  noteEligible,
}: SubmittedNoteSource): string[] {
  if (noteEligible === false) return [];
  const ranges: { start: number; end: number }[] = [];
  for (const match of text.matchAll(/^.+$/gmu)) {
    // Match the shell entry's whitespace rules within each original line.
    const line = match[0];
    if (line.trimStart().startsWith('!'))
      ranges.push({ start: match.index, end: match.index + line.length });
  }
  for (const marker of fileMarkers) {
    if (!marker.startsWith('@')) continue;
    for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + marker.length)) {
      const end = at + marker.length;
      if (/\s/u.test(text[at - 1] ?? ' ') && /\s/u.test(text[end] ?? ' '))
        ranges.push({ start: at, end });
    }
  }
  // A typed marker awaiting a file pick is also a boundary; email-like mid-word @ is plain text.
  for (const match of text.matchAll(/(?<!\S)@\S+/gu)) {
    ranges.push({ start: match.index, end: match.index + match[0].length });
  }
  const eligible: string[] = [];
  let start = 0;
  for (const range of ranges.sort((a, b) => a.start - b.start)) {
    if (range.start > start) eligible.push(text.slice(start, range.start));
    start = Math.max(start, range.end);
  }
  eligible.push(text.slice(start));
  return eligible.filter((segment) => segment.trim() !== '');
}

export class NoteQuoteSources {
  readonly #entries: { readonly source: NoteEvidence; readonly bytes: number }[] = [];
  #bytes = 0;

  add(source: NoteSource, submitted: SubmittedNoteSource): void {
    if (utf8ByteLength(submitted.text) > MAX_BYTES) return;
    const segments = eligibleNoteSegments(submitted);
    if (segments.length === 0) return;
    const bytes = segments.reduce((sum, segment) => sum + utf8ByteLength(segment), 0);
    this.#entries.unshift({ source: { source, segments }, bytes });
    this.#bytes += bytes;
    while (this.#entries.length > MAX_ENTRIES || this.#bytes > MAX_BYTES)
      this.#bytes -= this.#entries.pop()?.bytes ?? 0;
  }

  recent(): readonly NoteEvidence[] {
    return this.#entries.map(({ source }) => source);
  }
}
