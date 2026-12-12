import { expect, it } from 'vitest';
import { accountCheck } from './account-checks.js';

it('bounds simultaneous discoveries, promotes focused work and skips a cancelled queue entry', async () => {
  const db = {};
  const seen: number[] = [];
  const done: (() => void)[] = [];
  const live = new AbortController();
  const queued = new AbortController();
  const submit = (id: number) =>
    accountCheck(db, id === 4 ? queued.signal : live.signal, id === 5, async (waited) => {
      expect(waited).toBe(id > 2);
      seen.push(id);
      if (id < 3) await new Promise<void>((resolve) => done.push(resolve));
    });
  const all = Promise.allSettled(Array.from({ length: 6 }, (_, id) => submit(id)));
  expect(seen).toEqual([0, 1, 2]);
  queued.abort();
  for (const finish of done) finish();
  const outcomes = await all;
  expect(outcomes.map(({ status }) => status)).toEqual([
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'fulfilled',
    'rejected',
    'fulfilled',
  ]);
  expect(seen).toEqual([0, 1, 2, 5, 3]);
});
