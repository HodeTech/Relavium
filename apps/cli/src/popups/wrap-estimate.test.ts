import { expect, it } from 'vitest';
import { wrapRows } from './frame-model.js';
import { wrapEstimate } from './wrap-estimate.js';

it('keeps fitting estimates together and lets wider ones wrap without losing digits', () => {
  const text = 'Est. $1.2345 and Est. $123.4567';
  expect(wrapEstimate(text, 12, (grouped) => grouped.split(' '))).toEqual([
    'Est. $1.2345',
    'and',
    'Est.',
    '$123.4567',
  ]);
});

it.each(['界界', 'e\u0301', 'A\tB'])(
  'keeps the exact amount together beside %s in the popup',
  (prefix) => {
    const rows = wrapEstimate(prefix + ' Est. $1.2345 end', 12, (text) => wrapRows(text, 12));
    expect(rows).toContain('Est. $1.2345');
    expect(rows.join(' ')).not.toContain('\ue000');
  },
);
