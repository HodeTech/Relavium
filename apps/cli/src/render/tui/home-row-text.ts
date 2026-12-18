import { inertLegendText } from './legend.js';

/** An inclusive range of code points: a block of Unicode, or the part of it that is named. */
export type CodeRange = readonly [from: number, to: number];

/** A character class (the inside of a regular expression's brackets) of `ranges`, built from the code points so no escape is written in the source. */
export function classOfRanges(ranges: readonly CodeRange[]): string {
  return ranges
    .map(([from, to]) =>
      from === to
        ? String.fromCodePoint(from)
        : `${String.fromCodePoint(from)}-${String.fromCodePoint(to)}`,
    )
    .join('');
}

/**
 * The triangles a stored name may not carry onto the work page (MVP-11 unit 7, round 2: F3): every one that draws like the page's own overflow
 * marker, `▲ N more` and `▼ N more`, which stands in the marker column of a row, where a session's or a run's name starts. The shared scrub
 * leaves `▲` and `▼` alone ({@link blankHostGlyphs}: they are ordinary text in a path, a name, a rating) so the work page blanks them in the
 * names it draws, and nowhere else. The ranges, each named:
 *
 * - U+23E9 to U+23EF the media triangles (`⏩ ⏪ ⏫ ⏬ ⏭ ⏮ ⏯`), U+23F4 to U+23F7 the medium triangles (`⏴ ⏵ ⏶ ⏷`);
 * - U+25B2 to U+25C5 the black and white triangles and pointers (`▲ △ ▴ ▵ ▶ ▷ ▸ ▹ ► ▻ ▼ ▽ ▾ ▿ ◀ ◁ ◂ ◃ ◄ ◅`);
 * - U+25E2 to U+25E5 the black corner triangles, U+25EC to U+25EE the triangles with a dot or a black half, U+25F8 to U+25FA and U+25FF the
 *   corner triangles;
 * - U+2B9C to U+2BA0 the equilateral arrowheads and the triangle-headed arrow `⮠` that follows them, U+2BC5 to U+2BC8 the centred medium
 *   triangles (`⯅ ⯆ ⯇ ⯈`);
 * - U+1F53A to U+1F53D the red triangles (`🔺 🔻 🔼 🔽`), U+1F780 to U+1F783 the black isosceles right triangles.
 */
export const MARKER_LOOKALIKE_RANGES: readonly CodeRange[] = [
  [0x23e9, 0x23ef],
  [0x23f4, 0x23f7],
  [0x25b2, 0x25c5],
  [0x25e2, 0x25e5],
  [0x25ec, 0x25ee],
  [0x25f8, 0x25fa],
  [0x25ff, 0x25ff],
  [0x2b9c, 0x2ba0],
  [0x2bc5, 0x2bc8],
  [0x1f53a, 0x1f53d],
  [0x1f780, 0x1f783],
];

const MARKER_LOOKALIKES = new RegExp(`[${classOfRanges(MARKER_LOOKALIKE_RANGES)}]`, 'gu');

/**
 * The plain form of the marker, `^ N more` and `v N more` (the form without colour draws these, never a triangle), at the START of a name: a
 * lone `^` or `v`, a space, a number and the word `more`. A name that only begins with the letter `v` (`v2 migration`, `vet`) is not this shape.
 */
const PLAIN_MARKER_SHAPE = /^(\s*)[\^v](?=\s+\d[\d,]*\s+more(?![\p{L}\p{N}]))/iu;

/**
 * A stored name with every triangle that could pass for the work page's `▲`/`▼ N more` marker replaced by a space ({@link MARKER_LOOKALIKE_RANGES}),
 * and the plain form's `^ N more` or `v N more` at its start blanked the same way: a name that was changed loses the spaces it begins with, so no
 * row of the page begins with a marker the allocator did not draw. A name with none of them comes back exactly as it was.
 */
export function blankMarkerLookalikes(text: string): string {
  const blanked = text.replace(MARKER_LOOKALIKES, ' ').replace(PLAIN_MARKER_SHAPE, '$1 ');
  return blanked === text ? text : blanked.trimStart();
}

/**
 * Blanking a marker or arrow can leave a separator between spaces. Include a space at each edge too:
 * a host key or the next field can supply the other space when the row is joined.
 */
export function inertHomeField(text: string): string {
  return inertLegendText(` ${text} `).slice(1, -1);
}
