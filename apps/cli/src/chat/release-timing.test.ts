import { expect, it } from 'vitest';
import { releaseTiming } from './release-timing.js';

it('reserves concurrent excess before a new slot and rounds fractional time against admission', () => {
  const wave = releaseTiming(5000, 10000, 25000, 30000, 8100.01);
  expect(wave.claimBefore).toBe(21899);
  expect(wave.allowance(21899)).toBeUndefined();
  expect(wave.allowance(21898)).toBe(6551);
  expect(wave.allowance(0)).toBe(10000);
  expect(wave.allowance(NaN)).toBeUndefined();
});

it('reserves the entire serial chain and gives only occupied readers credit', () => {
  const last = releaseTiming(5000, 10000, 25000, 30000, 1000);
  expect(last.resumeBefore).toBe(29000);
  expect(last.allowance(25000)).toBeUndefined();
  expect(last.allowance(24999)).toBe(5000);
  expect(releaseTiming(5000, 10000, 25000, 25000, 1000).resumeBefore).toBe(25000);
  expect(releaseTiming(5000, 5000, 25000, 30000, 5000).allowance(0)).toBe(5000);
});

it('fits every admitted reader and its longest sibling without crossing the original schedule', () => {
  for (const base of [5000, 5400, 9800, 10000]) {
    for (const left of [0, 1, 4900, 5000, 5400.5, 8000, 9999.5, 10000]) {
      for (const margin of [0, 1, 2, 3, 4000, 5000, 5001, 9000, 10000, 25000]) {
        const wave = releaseTiming(base, 10000, 30000, 30000 + base, left);
        const now = 30000 - margin;
        const granted = wave.allowance(now);
        if (granted === undefined) {
          expect(now + Math.max(0, Math.ceil(left) - base)).toBeGreaterThanOrEqual(30000);
          continue;
        }
        expect(granted).toBeGreaterThanOrEqual(base);
        expect(granted).toBeLessThanOrEqual(10000);
        expect(now + Math.max(Math.ceil(left), granted) - base).toBeLessThan(30000);
      }
    }
  }
});
