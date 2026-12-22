import { expect, it } from 'vitest';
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
