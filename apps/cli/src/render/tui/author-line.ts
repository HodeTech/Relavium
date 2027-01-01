// Shared by transcript notices and review surfaces. Keep these functions
// independent of run cards, prompt channels and their timing constants.
import { INVISIBLE_CHARS } from '../invisible-chars.js';
import { sanitizeInline, sanitizeUntrustedInline } from '../sanitize.js';
import { blankHostGlyphs } from './glyphs.js';
import { inertLegendText } from './legend.js';
import { screenText } from './screen-text.js';

/**
 * The letters of `ctrl` and `control`, each with the Cyrillic and Greek letters that read as it (capital and small). They are
 * spelled into the chord word below and nowhere else, so ordinary Cyrillic or Greek prose is never rewritten or matched: only a word
 * whose every letter is the Latin letter or one of these can be a chord's word. Every letter here survives the NFKC fold (the text
 * is matched after it): one that folds into another letter is drawn as that letter and needs no entry.
 */
const CHORD_WORD_LOOKALIKES: Readonly<Record<'c' | 't' | 'r' | 'l' | 'o' | 'n', string>> = {
  // Cyrillic Es (the Greek lunate sigmas fold to Σ and ς before the match, and are drawn as those)
  c: '\u0421\u0441',
  // Cyrillic Te, Greek Tau
  t: '\u0422\u0442\u03A4\u03C4',
  // Cyrillic Ghe, Greek Rho
  r: '\u0413\u0433\u03A1\u03C1',
  // Cyrillic palochka and Ukrainian I, Greek capital Iota
  l: '\u04C0\u04CF\u0406\u0399',
  // Cyrillic O, Greek Omicron
  o: '\u041E\u043E\u039F\u03BF',
  // Cyrillic Pe, Greek Eta
  n: '\u043F\u03B7',
};

type ChordLetter = keyof typeof CHORD_WORD_LOOKALIKES;

/** The chord word's letters in order, each as the Latin letter or one of its lookalikes. */
function spell(...letters: readonly ChordLetter[]): string {
  return letters.map((letter) => `[${letter}${CHORD_WORD_LOOKALIKES[letter]}]`).join('');
}

/** `ctrl` or `control`. */
const CHORD_WORD = `(?:${spell('c', 't', 'r', 'l')}|${spell('c', 'o', 'n', 't', 'r', 'o', 'l')})`;

/** A plus, any dash or the minus sign: the forms of a chord a person writes, so spaces may stand around them (`Ctrl + Y`). */
const CHORD_JOINER = String.raw`[+\p{Pd}\u2212]`;
/**
 * A middle dot, a full stop, `/`, `:`, `_` or U+02C6: they end sentences and join words in ordinary prose (`control. I will`,
 * `control: a plan`), so no space may stand on either side of them (`Ctrl.Y`, not `Ctrl. Y`).
 */
const CHORD_PUNCTUATION = String.raw`[\u00B7./:_\u02C6]`;
/** The letter that ends a token: a letter or digit after it makes the token a word (`controlling`, `Ctrl+Yes`), not a chord. */
const CHORD_END = String.raw`(?![\p{L}\p{N}])`;

/**
 * An answer-chord token, matched on the FOLDED text (see {@link foldAuthorText}), so the four forms read the way a
 * person reads them:
 * - `ctrl`/`control` ({@link CHORD_WORD}: a lookalike letter of Cyrillic or Greek counts as the Latin one), then {@link CHORD_JOINER}
 *   (spaces allowed around it) or {@link CHORD_PUNCTUATION} (none allowed), then one letter of any script: `Ctrl+Y`, `control-n`,
 *   `Ctrl.Y`, `Ctrl·Y`, and Ctrl+ with a Cyrillic letter that looks like Y;
 * - `ctrl`/`control`, then only spaces, then y, n or one Cyrillic or Greek letter: `Ctrl Y`, and not `control a process`;
 * - the control sign U+2303 (the Mac key legend), then one letter;
 * - `^`, then one letter: `^Y` (not `100^2`, not `x^n`).
 * The word starts where no ASCII word character stands before it (`(?<!\w)`, because a lookalike letter is not one, so `\b` would not
 * see it start).
 */
const CHORD_TOKENS = new RegExp(
  [
    String.raw`(?<!\w)${CHORD_WORD}(?:\s*${CHORD_JOINER}\s*|${CHORD_PUNCTUATION})\p{L}${CHORD_END}`,
    String.raw`(?<!\w)${CHORD_WORD}\s+(?:[yn]|(?=\p{L})[\u0370-\u03FF\u0400-\u04FF])${CHORD_END}`,
    String.raw`\u2303\s*\p{L}${CHORD_END}`,
    String.raw`(?<![\w^])\^\p{L}${CHORD_END}`,
  ].join('|'),
  'giu',
);

/**
 * The text as a person reads it, so that a chord cannot be spelled past the match: compatibility forms folded
 * (fullwidth letters, the non-breaking hyphen, wide spaces) and the invisible code points removed.
 * Combining marks stay: removing them would damage real text in other scripts.
 */
function foldAuthorText(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE_CHARS, '');
}

/**
 * One line of author text, safe to put behind the gutter: untrusted-text floor, folded, the screen's filter (what a terminal draws wider than the
 * card measures, a skin tone on a letter or indicators that are not a flag, would wrap the card's row: MVP-11 unit 9, review round 2, S2-4), no
 * host glyph, no answer chord.
 */
export function authorLine(text: string): string {
  // Host glyphs and card-drawing characters, none of which an author's text may carry: the core's refusal set, the box-drawing block and
  // every glyph of the table, so a gate's message cannot draw a status, a marker or a rule of the host's own (ADR-0145 §5, "Host glyphs").
  return projectAuthorLine(sanitizeUntrustedInline(text));
}

/** Terminal/legend projection of rows whose individual output leaves were already redacted. */
export function authorLineFromMaskedOutput(text: string): string {
  return projectAuthorLine(sanitizeInline(text));
}

function projectAuthorLine(text: string): string {
  return blankHostGlyphs(screenText(foldAuthorText(text))).replace(CHORD_TOKENS, '[chord]');
}

/** The same author-text floor for review surfaces that also carry live keyboard legends. */
export function scrubConsentText(text: string): string {
  return inertLegendText(authorLine(text));
}
