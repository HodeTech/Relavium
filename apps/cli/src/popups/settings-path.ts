import { flowLine } from '../render/tui/flow-text.js';
import { blankHostGlyphs } from '../render/tui/glyphs.js';
import { escapeReviewCharacter } from '../render/tui/tool-review-projection.js';

import { wrapRows } from './frame-model.js';

export const SETTINGS_REPORT_WIDTH = 58;

export function reviewedPath(path: string): string {
  const chars = [...path];
  const numeric = path !== path.normalize('NFKC');
  return flowLine(
    chars
      .map((char, index) => {
        // Encode labels and spaces that the popup renderer would otherwise normalize.
        const point = char.codePointAt(0);
        if (point !== undefined && ('[]<>+ ·'.includes(char) || blankHostGlyphs(char) !== char))
          return `<U+${point.toString(16).toUpperCase().padStart(4, '0')}>`;
        return escapeReviewCharacter(char, false, numeric, chars[index - 1], chars[index + 1]);
      })
      .join(''),
  );
}

export function pathLines(path: string): string[] {
  return wrapRows(reviewedPath(path), SETTINGS_REPORT_WIDTH).slice();
}
