import { expect, it } from 'vitest';
import { directLaunchHeld, forecastReviewCost } from './review-cost.js';

const serial = {
  cap: 1_000_000_000,
  spent: 0,
  outstanding: 0,
  close: 0,
  starts: Array.from({ length: 200 }, () => ({ direct: true, microcents: 4_750_000 })),
};
it('forecasts direct launches through the last start, independently of the final charge', () => {
  expect(forecastReviewCost(serial)).toEqual({
    state: 'launch',
    start: 191,
    committed: 902_500_000,
  });
  expect(forecastReviewCost({ ...serial, cap: 1_050_000_000 })).toEqual({
    state: 'launch',
    start: 200,
    committed: 945_250_000,
  });
  expect(forecastReviewCost({ ...serial, cap: 1_051_000_000 })).toEqual({
    state: 'fits',
    includingClose: 950_000_000,
  });
  expect(forecastReviewCost({ ...serial, cap: 0 })).toMatchObject({ state: 'fits' });
  expect(directLaunchHeld(serial.cap, 899_999_999)).toBe(false);
  expect(directLaunchHeld(serial.cap, 900_000_000)).toBe(true);
});
it('keeps outstanding and nested charges and the close without imposing a nested launch threshold', () => {
  const start = {
    ...serial,
    spent: 899_999_999,
    outstanding: 1,
    starts: [{ direct: false, microcents: 1 }],
  };
  expect(forecastReviewCost(start)).toEqual({ state: 'fits', includingClose: 900_000_001 });
  expect(
    forecastReviewCost({ ...start, starts: [...start.starts, { direct: true, microcents: 0 }] }),
  ).toMatchObject({ state: 'launch', start: 2 });
  expect(forecastReviewCost({ ...start, close: 100_000_000 })).toMatchObject({ state: 'budget' });
  expect(forecastReviewCost({ ...start, close: undefined })).toEqual({ state: 'unknown' });
  expect(forecastReviewCost({ ...start, spent: Number.MAX_SAFE_INTEGER })).toEqual({
    state: 'close',
  });
});
