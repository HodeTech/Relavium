import { NOTE_BOUNDS, sanitizeModelBoundText, type NoteSource } from '@relavium/shared';

export interface NoteEvidence {
  readonly source: NoteSource;
  /** Individually eligible spans of the original submitted message. */
  readonly segments: readonly string[];
}

export interface VerifiedNoteQuote {
  readonly source: NoteSource;
  readonly text: string;
}

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });

export function collapseNoteWhitespace(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function normalizeNoteText(text: string): string {
  return collapseNoteWhitespace(text.normalize('NFC').toLowerCase());
}

function foldSource(original: string): {
  readonly text: string;
  readonly boundaries: ReadonlyMap<number, number>;
} {
  let normalized = '';
  let width = 0;
  const boundaries = new Map<number, number>();
  const meaningful = original.trim();
  const leading = original.length - original.trimStart().length;
  let whitespaceStart: number | undefined;
  for (const { segment, index } of graphemes.segment(meaningful)) {
    if (/^\s+$/u.test(segment)) {
      whitespaceStart ??= index;
      continue;
    }
    if (whitespaceStart !== undefined) {
      boundaries.set(width, leading + whitespaceStart);
      normalized += ' ';
      width += 1;
      whitespaceStart = undefined;
    }
    boundaries.set(width, leading + index);
    const nfc = segment.normalize('NFC');
    normalized += nfc;
    // Context-sensitive lowercasing (such as final sigma) changes the letter, not the width.
    width += nfc.toLowerCase().length;
  }
  boundaries.set(width, leading + meaningful.length);
  return { text: normalized.toLowerCase(), boundaries };
}

function quoteLength(text: string): boolean {
  const points = [...text].length;
  return points >= NOTE_BOUNDS.quoteMin && points <= NOTE_BOUNDS.quoteMax;
}

export function verifyNoteQuote(
  quote: string,
  newestFirst: readonly NoteEvidence[],
):
  | { readonly kind: 'shape' | 'no_match' }
  | { readonly kind: 'verified'; readonly evidence: VerifiedNoteQuote } {
  const wanted = normalizeNoteText(quote);
  if (!quoteLength(quote) || !quoteLength(wanted)) return { kind: 'shape' };
  for (const source of newestFirst) {
    for (const original of source.segments) {
      if (!normalizeNoteText(original).includes(wanted)) continue;
      const folded = foldSource(original);
      for (
        let index = folded.text.indexOf(wanted);
        index !== -1;
        index = folded.text.indexOf(wanted, index + 1)
      ) {
        const start = folded.boundaries.get(index);
        const end = folded.boundaries.get(index + wanted.length);
        if (start === undefined || end === undefined) continue;
        const raw = original.slice(start, end);
        const text = collapseNoteWhitespace(raw);
        if (
          !quoteLength(raw) ||
          !quoteLength(text) ||
          sanitizeModelBoundText(text, { singleLine: true }).findings.length
        )
          return { kind: 'shape' };
        return { kind: 'verified', evidence: { source: source.source, text } };
      }
    }
  }
  return { kind: 'no_match' };
}
