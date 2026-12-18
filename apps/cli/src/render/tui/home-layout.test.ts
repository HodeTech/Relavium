import { describe, expect, it } from 'vitest';

import {
  EXAMPLE_PROMPT,
  exampleText,
  HOME_BLOCK_ROWS,
  HOME_RAIL_MAX_WIDTH,
  homeMargin,
  homeRailWidth,
  homeTopGap,
  thinRule,
  WORDMARK,
} from './home-layout.js';
import { displayWidth } from './viewport.js';

describe('the Home margin and the rail width', () => {
  it('is 6 columns from 80 up to 99 and anything below 100, and 8 from 100', () => {
    for (const columns of [20, 79, 80, 90, 99]) expect(homeMargin(columns)).toBe(6);
    for (const columns of [100, 101, 120, 200]) expect(homeMargin(columns)).toBe(8);
  });

  it('is the columns the two margins leave, 68 at 80 and 84 at 100', () => {
    expect(homeRailWidth(80)).toBe(68);
    expect(homeRailWidth(99)).toBe(87);
    expect(homeRailWidth(100)).toBe(84);
  });

  it('is capped at 96 from 112 columns, however wide the terminal is', () => {
    expect(HOME_RAIL_MAX_WIDTH).toBe(96);
    expect(homeRailWidth(111)).toBe(95);
    expect(homeRailWidth(112)).toBe(96);
    expect(homeRailWidth(120)).toBe(96);
    expect(homeRailWidth(200)).toBe(96);
  });

  it('is never negative and never a NaN for a terminal narrower than its margins', () => {
    expect(homeRailWidth(10)).toBe(0);
    expect(homeRailWidth(0)).toBe(0);
    expect(homeRailWidth(Number.NaN)).toBe(0);
  });
});

describe('the wordmark and the block', () => {
  it('is the spaced wordmark, two spaces between its eight letters, 22 columns', () => {
    expect(WORDMARK).toBe('R  E  L  A  V  I  U  M');
    expect(displayWidth(WORDMARK)).toBe(22);
  });

  it('reserves twelve rows including summary, secondary routes and prompt', () => {
    expect(HOME_BLOCK_ROWS).toBe(12);
  });
});

describe('the block above the middle of the screen', () => {
  it('has no gap inline, whatever the height: nothing blank is pushed into the scrollback', () => {
    for (const rows of [10, 24, 30, 40, 100]) expect(homeTopGap(rows, false)).toBe(0);
  });

  it('is 3 rows at 24, 6 at 30 and 11 at 40 in the alternate screen, as the frames draw it', () => {
    expect(homeTopGap(24, true)).toBe(3);
    expect(homeTopGap(30, true)).toBe(6);
    expect(homeTopGap(40, true)).toBe(11);
  });

  it('is zero for a terminal as short as the block or shorter', () => {
    for (const rows of [0, 5, 12, 13, 14, 17, 18])
      expect(homeTopGap(rows, true), String(rows)).toBe(0);
    expect(homeTopGap(19, true)).toBe(0);
    expect(homeTopGap(20, true)).toBe(1);
  });

  it('keeps the block a row short of the screen: gap + 12 never passes rows - 1 for a terminal the block fits', () => {
    for (let rows = HOME_BLOCK_ROWS + 1; rows <= 300; rows += 1) {
      const gap = homeTopGap(rows, true);
      expect(gap, `rows ${String(rows)}`).toBeGreaterThanOrEqual(0);
      expect(gap + HOME_BLOCK_ROWS, `rows ${String(rows)}`).toBeLessThanOrEqual(rows - 1);
    }
  });

  it('is zero for a height that is not a number', () => {
    expect(homeTopGap(Number.NaN, true)).toBe(0);
    expect(homeTopGap(Number.POSITIVE_INFINITY, true)).toBe(0);
  });
});

describe('the prompt example and its rule', () => {
  it('is "summarize the files in this folder"', () => {
    expect(EXAMPLE_PROMPT).toBe('summarize the files in this folder');
  });

  it('is the bare example where colour dims it, and has an "e.g." in front where it cannot', () => {
    expect(exampleText(false)).toBe('summarize the files in this folder');
    expect(exampleText(true)).toBe('e.g. summarize the files in this folder');
  });

  it('is the thin rule of the glyph table repeated, and its plain form without colour', () => {
    expect(thinRule(5, false)).toBe('─────');
    expect(thinRule(5, true)).toBe('-----');
    expect(thinRule(68, false)).toHaveLength(68);
    expect(thinRule(0, false)).toBe('');
    expect(thinRule(-3, true)).toBe('');
  });
});
