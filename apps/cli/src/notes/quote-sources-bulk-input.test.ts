/**
 * A chunk of keyboard input over the reviewer's bound that was not a bracketed paste ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 4): typing arrives a few characters at a time, so a long unmarked chunk is a paste the terminal did not mark.
 */
import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { isUnmarkedBulkInput } from './quote-sources.js';

const BOUND = REVIEWER_BOUNDS.chunkCodePoints;

describe('isUnmarkedBulkInput', () => {
  it('is false at the bound and for anything shorter, true one code point past it', () => {
    expect(isUnmarkedBulkInput('')).toBe(false);
    expect(isUnmarkedBulkInput('a')).toBe(false);
    expect(isUnmarkedBulkInput('a'.repeat(BOUND))).toBe(false);
    expect(isUnmarkedBulkInput('a'.repeat(BOUND + 1))).toBe(true);
  });

  it('counts code points, not UTF-16 units: a chunk of astral characters at the bound is still typing', () => {
    // Each of these is two UTF-16 units and one code point: BOUND of them is `2 * BOUND` units but only BOUND points.
    expect('😀'.repeat(BOUND).length).toBe(BOUND * 2);
    expect(isUnmarkedBulkInput('😀'.repeat(BOUND))).toBe(false);
    expect(isUnmarkedBulkInput('😀'.repeat(BOUND + 1))).toBe(true);
  });

  it('control: a mixed chunk counts every point once', () => {
    expect(isUnmarkedBulkInput('a😀'.repeat(BOUND / 2))).toBe(false);
    expect(isUnmarkedBulkInput(`${'a😀'.repeat(BOUND / 2)}b`)).toBe(true);
  });
});
