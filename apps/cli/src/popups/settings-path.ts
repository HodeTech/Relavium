import { basename } from 'node:path';

import { flowLine } from '../render/tui/flow-text.js';
import { blankHostGlyphs } from '../render/tui/glyphs.js';
import { clipLine } from '../render/tui/sheet-frame.js';
import { escapeReviewCharacter } from '../render/tui/tool-review-projection.js';
import { displayWidth } from '../render/tui/viewport.js';

import { wrapRows } from './frame-model.js';

export const SETTINGS_REPORT_WIDTH = 58;

function encodePath(path: string): string {
  const chars = [...path];
  const numeric = path !== path.normalize('NFKC');
  return chars
    .map((char, index) => {
      // Encode labels and spaces that the popup renderer would otherwise normalize.
      const point = char.codePointAt(0);
      if (point !== undefined && ('[]<>+ ·'.includes(char) || blankHostGlyphs(char) !== char))
        return `<U+${point.toString(16).toUpperCase().padStart(4, '0')}>`;
      return escapeReviewCharacter(char, false, numeric, chars[index - 1], chars[index + 1]);
    })
    .join('');
}

export function reviewedPath(path: string): string {
  return flowLine(encodePath(path));
}

/** A redacted label cannot establish the identity of a recipient or operator. */
export function exactReviewPath(path: string): string | undefined {
  const label = encodePath(path);
  return flowLine(label) === label ? label : undefined;
}

export function pathLines(path: string): string[] {
  return wrapRows(reviewedPath(path), SETTINGS_REPORT_WIDTH).slice();
}

export function concisePath(path: string, width: number): string {
  const full = reviewedPath(path);
  return displayWidth(full) <= width ? full : clipLine(`…/${reviewedPath(basename(path))}`, width);
}
