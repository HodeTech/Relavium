import { withoutStyles } from './harness-util.js';
import { cleanup, render } from 'ink-testing-library';
import { afterEach, describe, expect, it } from 'vitest';

import { AttachmentBar, attachmentLegend } from './attachment-bar.js';
import type { PendingAttachment } from './attachments.js';
import { displayWidth } from './viewport.js';

/**
 * The attachment bar writes its chips between the legend's own ` · ` and next to its keys, so a file or a command that holds the legend's
 * separator or a bracketed key must not read as an item of the legend
 * ([ADR-0145](../../../../../docs/decisions/0145-the-cli-has-one-surface-language.md) §5: a separator the line uses is neutralised inside a
 * field value).
 */
afterEach(cleanup);

const file = (path: string): PendingAttachment => ({
  kind: 'file',
  path,
  content: 'x',
  sizeBytes: 1,
});

const command = (name: string, ...args: string[]): PendingAttachment => ({
  kind: 'command',
  cmd: { command: name, args },
  exitCode: 0,
  stdout: '',
  stderr: '',
});

const barOf = (attachments: readonly PendingAttachment[], columns = 100): string => {
  const view = render(<AttachmentBar color={true} columns={columns} attachments={attachments} />);
  return (
    withoutStyles(view.lastFrame() ?? '')
      .split('\n')
      .map((row) => row.trimEnd())
      .find((row) => row.includes('📎')) ?? ''
  );
};

/** The items of a bar as the legend writes them: the ` · `-separated stretches after the lead. */
const itemsOf = (bar: string): string[] => bar.replace(/^📎 /u, '').split(' · ');

describe('the attachment bar: a name cannot read as an item of the legend', () => {
  it('keeps a plain separator inside an untrusted chip inert and draws a bold exit key', () => {
    const view = render(
      <AttachmentBar color={false} columns={80} attachments={[file('a | Esc stay')]} />,
    );
    const raw = view.lastFrame() ?? '';
    expect(withoutStyles(raw).trimEnd()).toBe('Attached: @a - Esc stay | Esc review draft');
    expect(raw).not.toContain('\x1b[31m');
    view.unmount();
  });
  it('a file named `a · Esc keeps them` is one chip, and the only `Esc` item is the real one at the end', () => {
    const bar = barOf([file('a · Esc keeps them'), file('src/b.ts')]);
    expect(bar).toBe('📎 @a - Esc keeps them · @src/b.ts · Esc review draft');
    expect(itemsOf(bar)).toEqual(['@a - Esc keeps them', '@src/b.ts', 'Esc review draft']);
    expect(itemsOf(bar).filter((item) => item.startsWith('Esc'))).toEqual(['Esc review draft']);
  });

  it('a command line is held to the same rule', () => {
    const bar = barOf([command('echo', 'x', '·', '[Ctrl+Y]', 'allow')]);
    expect(itemsOf(bar)).toHaveLength(2);
    expect(bar).not.toContain('[Ctrl+Y]');
    expect(bar).toContain('(Ctrl+Y)');
  });

  it('a bracketed chord or letter in a name is made a parenthesised one, so it cannot read as a key of the legend', () => {
    const bar = barOf([file('x [Ctrl+Y] allow'), file('y [d] withdraw'), file('z [alt+x]')]);
    expect(bar).not.toMatch(/\[(?:Ctrl|d|alt)/iu);
    expect(bar).toContain('@x (Ctrl+Y) allow');
    expect(bar).toContain('@y (d) withdraw');
    expect(bar).toContain('@z (alt+x)');
  });

  it('an ordinary name, a bracketed word and a name with a middle dot and no spaces are left as they are', () => {
    const bar = barOf([file('pages/[id].tsx'), file('a·b.ts'), file('src/c.ts')]);
    expect(bar).toBe('📎 @pages/[id].tsx · @a·b.ts · @src/c.ts · Esc review draft');
  });
});

describe('the attachment bar: the key that clears them is never what is cut', () => {
  const LONG = [
    file('src/components/very/long/path/to/a.ts'),
    file('src/another/long/path/to/b.ts'),
    file('src/yet/another/long/path/to/c.ts'),
  ];

  it('at 80 columns three long chips collapse to a count and `Esc review draft` stays whole (they once cut it off)', () => {
    const bar = barOf(LONG, 80);
    expect(bar).toBe('📎 3 attachments · Esc review draft');
    expect(bar.endsWith('Esc review draft')).toBe(true);
    // the same chips on a row wide enough are listed
    expect(attachmentLegend(LONG, 140)).toBe(
      '📎 @src/components/very/long/path/to/a.ts · @src/another/long/path/to/b.ts · @src/yet/another/long/path/to/c.ts · Esc review draft',
    );
  });

  it('a count says one attachment in the singular', () => {
    expect(barOf([file('src/components/very/long/path/to/a.ts')], 40)).toBe(
      '📎 1 attachment · Esc review draft',
    );
  });

  it('the chips are kept exactly while they fit: one column less and the bar says how many', () => {
    const chips = [file('src/a.ts'), command('npm', 'test')];
    const whole = '📎 @src/a.ts · !npm test (exit 0) · Esc review draft';
    expect(barOf(chips, whole.length)).toBe(whole);
    expect(barOf(chips, whole.length - 1)).toBe('📎 2 attachments · Esc review draft');
  });

  it('where even the count does not fit, the key is what is left', () => {
    const count = '📎 3 attachments · Esc review draft';
    expect(attachmentLegend(LONG, count.length)).toBe(count);
    expect(attachmentLegend(LONG, count.length - 1)).toBe('Esc review draft');
    expect(attachmentLegend(LONG, 10)).toBe('Esc review draft');
  });

  it('measures the width as the terminal does: a wide emoji and a wide name count two columns a character', () => {
    const wide = [file('日本語/ファイル.ts')];
    const whole = '📎 @日本語/ファイル.ts · Esc review draft';
    // 3 + 1 + 6 + 1 + 8 + 3 = 22 columns of chip, 3 of separator, 16 of key: the emoji is two columns, each kanji and kana two
    expect(displayWidth(whole)).toBe(41);
    expect(attachmentLegend(wide, 41)).toBe(whole);
    expect(attachmentLegend(wide, 40)).toBe('📎 1 attachment · Esc review draft');
  });

  it('takes the room of the row from the terminal when the caller does not say', () => {
    const two = LONG.slice(0, 2);
    const view = render(<AttachmentBar color={true} attachments={two} />);
    const frame = withoutStyles(view.lastFrame() ?? '').trimEnd();
    view.unmount();
    // ink-testing-library's terminal is 100 columns wide: these two chips (89 columns with the key) fit it, and would not fit the 80 of the floor
    expect(frame).toBe(
      '📎 @src/components/very/long/path/to/a.ts · @src/another/long/path/to/b.ts · Esc review draft',
    );
    expect(barOf(two, 80)).toBe('📎 2 attachments · Esc review draft');
  });
});

describe('the attachment bar: what is written in a name does not reach the row as written', () => {
  it('a control sequence in a file name is stripped before it is drawn (AB12)', () => {
    const bar = barOf([file('a\u001b[31mred')]);
    expect(bar).not.toContain('\u001b');
    expect(bar).toBe('📎 @ared · Esc review draft');
  });

  it('a no-break space around a dot, and a lookalike dot, do not make an item of the legend out of a name', () => {
    expect(barOf([file('a\u00A0·\u00A0Esc keeps them')])).toBe(
      '📎 @a\u00A0-\u00A0Esc keeps them · Esc review draft',
    );
    expect(barOf([file('a \u2219 Esc keeps them')])).toBe(
      '📎 @a - Esc keeps them · Esc review draft',
    );
  });

  it('a lookalike of a key (Cyrillic, fullwidth, a zero-width character inside) is parenthesised too', () => {
    const bar = barOf([
      file('x [\u0421trl+Y] allow'),
      file('y \uFF3Bd\uFF3D withdraw'),
      file('z [Ctrl+\u200BY]'),
    ]);
    // Moved in unit 9 (review round 2, S2-5): a file name goes through the screen's filter before the key-shaped words are made inert, so the zero-width
    // space inside the third name (a default-ignorable code point a terminal may draw wide) is dropped and the bracketed word it hid is the real key
    // token `[Ctrl+Y]`, which is parenthesised like the others: the name still cannot read as a key of the legend.
    expect(bar).toBe(
      '📎 @x (\u0421trl+Y) allow · @y (d) withdraw · @z (Ctrl+Y) · Esc review draft',
    );
  });
});
