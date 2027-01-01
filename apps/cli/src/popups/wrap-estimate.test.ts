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

it('keeps a literal private-use character in an agent path, even beside a real estimate', () => {
  const path = '/work/Est.\ue000$1/reviewer.agent.yaml';
  const rows = wrapEstimate(path + ' Est. $1.2345', 60, (text) => text.split(' '));
  expect(rows).toEqual([path, 'Est. $1.2345']);
});

it('restores literal spaces even when a long word forces a break inside the placeholder', () => {
  const text = 'm'.repeat(61) + 'Est. $123.4567/alpha';
  const rows = wrapEstimate(text, 66, (grouped) => wrapRows(grouped, 66));
  expect(rows.join('')).toBe(text);
});

it.each(['界界', 'e\u0301', 'A\tB'])(
  'keeps the exact amount together beside %s in the popup',
  (prefix) => {
    const rows = wrapEstimate(prefix + ' Est. $1.2345 end', 12, (text) => wrapRows(text, 12));
    expect(rows).toContain('Est. $1.2345');
    expect(rows.join(' ')).not.toContain('\ue000');
  },
);
