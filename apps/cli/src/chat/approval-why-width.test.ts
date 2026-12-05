import { REVIEWABLE_STOPS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { approvalReasonWords, STOP_WHY } from './approval-why.js';

/**
 * The card's `Asked because` row at the smallest terminal the card is drawn for: a reviewer’s abstention adds its words to the stop’s own, and the row
 * must stay one row there, so the arguments below it keep the rows they were given (the row is wrapped to the terminal’s width less two).
 */
const NARROW_COLUMNS = 80;
const PREFIX = 'Asked because: ';

describe('the reviewer’s abstention on the card, at 80 columns', () => {
  it.each(REVIEWABLE_STOPS)('%s is one row', (stop) => {
    const row = PREFIX + approvalReasonWords('reviewer_abstained', stop);
    expect(row.length).toBeLessThanOrEqual(NARROW_COLUMNS - 2);
  });

  it('keeps the stop’s own words in front, and says the reviewer was not sure', () => {
    for (const stop of REVIEWABLE_STOPS) {
      const words = approvalReasonWords('reviewer_abstained', stop);
      expect(words.startsWith(approvalReasonWords(STOP_WHY[stop], stop))).toBe(true);
      expect(words.endsWith(' · reviewer was not sure')).toBe(true);
    }
  });
});
