import { expect, it } from 'vitest';
import { createNoticeKeys } from './notice-keys.js';

it('distinguishes a deliberate interaction from releases, held keys and terminal packets', () => {
  const next = createNoticeKeys();
  expect(next('', { return: true }, 1)).toBe(true);
  expect(next('', { return: true }, 1200)).toBe(false);
  expect(next('', { return: true, eventType: 'repeat' }, 3300)).toBe(false);
  expect(next('', { return: true, eventType: 'release' }, 3500)).toBe(false);
  expect(next('', { return: true, eventType: 'press' }, 3510)).toBe(true);
  expect(next('', { downArrow: true }, 3550)).toBe(true);
  expect(next('c', {}, 3560)).toBe(true);
  expect(next('c', {}, 3570)).toBe(false);
  expect(next('ccc', {}, 3590)).toBe(false);
  expect(next('\x1b[<0;2;3M', {}, 4000)).toBe(false);
  expect(next('c', {}, 5900)).toBe(true);
});
