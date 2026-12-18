/** Home Help gives navigation before overflow and follows the current palette. */
import { describe, expect, it } from 'vitest';

import { HOME_PALETTE_COMMANDS } from '../commands/repl-commands.js';
import { HOME_KEYS } from '../render/tui/help-sheet.js';
import { popupBoxOf } from '../render/tui/surface-matrix/popup-fixture.js';
import type { Variant } from '../render/tui/surface-matrix/variants.js';
import { homeHelpContent, homeHelpLines, homeHelpSpec } from './home-help-popup.js';
import { openFrame } from './popup-reducer.js';
import { ESC, homeRig } from './home-popups.test-support.js';

const KEYS = Object.values(HOME_KEYS).map((key) => ({ keys: key.keys, verb: key.short }));

describe('the page', () => {
  it('leads with Home keys then lists the groups, tasks and usable syntax in order', () => {
    const lines = homeHelpLines(KEYS);
    expect(lines[0]).toBe('Keys');
    const commands = lines.slice(lines.indexOf('Commands') + 1, lines.indexOf('Elsewhere'));
    expect(
      commands.filter((line) => line.startsWith('  /')).map((line) => line.trim().split(/\s+/u)[0]),
    ).toEqual(HOME_PALETTE_COMMANDS.map((command) => '/' + command.name));
    const words = commands.join(' ').replaceAll(/\s+/gu, ' ');
    expect(words).toContain('/doctor --deep');
    expect(words).toContain('/settings [section]');
    expect(words).toContain('/mode Choose the mode new chats start in.');
    expect(words).not.toContain('/mode [mode]');
    expect(words).toContain('[h] Runs');
    expect(words).toContain('no conversation to clear');
    expect(lines).toContain('Forced exit loses unsent work.');
    expect(lines).toEqual(expect.arrayContaining(['Work', 'Set up', 'Check', 'End or start over']));
  });

  it('fits the page width at 80×24', () => {
    for (const line of homeHelpLines(KEYS)) expect([...line].length, line).toBeLessThanOrEqual(66);
  });

  it('a key name and a verb the port hands in are scrubbed: a hostile one forges no key, no separator and no glyph of the host', () => {
    const lines = homeHelpLines([
      { keys: `[Ctrl+Y] ${String.fromCharCode(27)}[31mx`, verb: 'Press Ctrl+Y now ▼ 9 more' },
    ]).join('\n');
    expect(lines.includes(String.fromCharCode(27))).toBe(false);
    expect(lines).not.toMatch(/Ctrl\+Y now/u);
  });
});

describe('inline (the accessible mode), the page is the body’s whole height, not the ten rows of a list (review round 2, O2-2)', () => {
  const CELLS: readonly Variant[] = [
    { renderer: 'inline', color: false, size: { cols: 80, rows: 24 } },
    { renderer: 'inline', color: false, size: { cols: 100, rows: 30 } },
    { renderer: 'inline', color: false, size: { cols: 100, rows: 40 } },
    { renderer: 'alt', color: false, size: { cols: 80, rows: 24 } },
  ];

  it.each(CELLS)(
    'at $renderer $size.cols×$size.rows navigation and accessibility are visible on the first page',
    (variant) => {
      const frame = openFrame(homeHelpSpec('home', homeHelpContent(KEYS)), 1);
      const { rows, text } = {
        rows: popupBoxOf(frame, variant).rows,
        text: popupBoxOf(frame, variant).rows.join('\n'),
      };
      expect(text).toMatch(/(\^|v|▲|▼) \d+ more/u);
      expect(text).toContain('PgDn');
      expect(text).toContain('--no-alt-screen');
      expect(text).toContain('Esc');
      expect(text).toContain('back to Home');
      expect(rows.length).toBeGreaterThan(15);
    },
  );
});

describe('the popup', () => {
  it('opens as one report step whose way back names the Home and whose one control is `[c] copy`; `Esc` closes', () => {
    const rig = homeRig();
    expect(rig.open('help', { help: { keys: KEYS } }).opened).toBe(true);
    expect(rig.content().kind).toBe('report');
    expect(rig.host.getSnapshot().frame?.spec.origin).toBe('home');
    expect(rig.host.getSnapshot().frame?.spec.steps[0]?.exitVerb).toBe('back to Home');
    expect(rig.controls()).toEqual(['c']);
    rig.settle();
    rig.press('', ESC);
    expect(rig.isOpen()).toBe(false);
  });

  it('`[c]` copies the page as drawn', () => {
    const rig = homeRig();
    const written: string[] = [];
    expect(
      rig.open('help', {
        help: { keys: KEYS },
        clipboard: (text: string) => {
          written.push(text);
          return true;
        },
      } as never).opened,
    ).toBe(true);
    rig.settle();
    rig.press('c');
    expect(written.join('')).toContain('Commands');
  });
});
