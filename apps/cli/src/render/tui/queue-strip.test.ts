import { expect, it } from 'vitest';
import { queuePreview } from './queue-strip.js';

it('only discounts an actual cut mark when checking preview visibility', () => {
  const draft = { text: 'hello', attachments: [], bytes: 5, noteEligible: false };
  for (const columns of [1, 2, 3])
    expect(queuePreview(draft, columns, true)).toEqual({
      text: 'hello'.slice(0, columns),
      canRemove: true,
    });
  expect(queuePreview(draft, 1)).toEqual({ text: 'h', canRemove: true });
  expect(queuePreview({ ...draft, text: '   ' }, 4, true).canRemove).toBe(false);
});
