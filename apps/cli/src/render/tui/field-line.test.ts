import { describe, expect, it } from 'vitest';
import { terminalColumns } from './terminal-wrap.test-support.js';
import { displayWidth } from './viewport.js';
import { fieldEditorView, fieldFits, fieldLine } from './field-line.js';
import { editGateInput, openGateInput } from './gate-input.js';
import { createNativePromptChannel } from './native-prompt-channel.js';

it.each([
  { ctrl: true, delete: true },
  { ctrl: true, backspace: true },
])('ignores a modified deletion in a durable field %o', (key) => {
  const initial = editGateInput(openGateInput(false), 'e\u0301B', {});
  const field = editGateInput(initial, '', { leftArrow: true });
  expect(field.editor.cursor).toBe(2);
  expect(editGateInput(field, '', key)).toEqual(field);
});
it('does not detach an emoji selector when deleting the next word', () => {
  const initial = editGateInput(openGateInput(false), '✈️abc', {});
  const symbol = editGateInput(initial, 'w', { ctrl: true });
  expect(symbol.editor.text).toBe('✈️');
  expect(editGateInput(symbol, 'w', { ctrl: true }).editor.text).toBe('');
  expect(editGateInput(symbol, '', { ctrl: true, leftArrow: true }).editor.cursor).toBe(0);
});

it('keeps a literal code point token distinct at the caret', () => {
  const text = '<U+261D>';
  expect(fieldEditorView({ text, cursor: 1 })).toEqual({ text: '<U+003C>U+261D>', cursor: 8 });
  const row = fieldLine({ kind: 'text', display: text, fieldCursor: 0 }, 72);
  expect(row).toMatchObject({ text: '> <U+003C>U+261D>', spans: [{ from: 2, to: 10 }] });
});

describe('a long ordinary field', () => {
  it.each(['👩‍'.repeat(60) + '👩', 'क्'.repeat(100) + 'क', 'ᄀ'.repeat(100)])(
    'refuses a whole edit when one grapheme cannot fit',
    (cluster) => {
      expect(fieldFits(cluster)).toBe(false);
      const { flow, ui } = createNativePromptChannel();
      flow.begin();
      void flow.text({ message: 'Region', initialValue: 'east' });
      ui.paste(cluster);
      expect(ui.getSnapshot().display).toBe('east');
      expect(ui.getSnapshot().error).toContain('too wide');
      expect(ui.getSnapshot().error).toContain('Backspace / Delete');
      ui.dispose();
      const gate = editGateInput(openGateInput(false), 'east', {});
      const next = editGateInput(gate, cluster, {});
      expect(next.editor).toEqual(gate.editor);
      expect(next.problem).toContain('too wide');
      const line = fieldLine({ display: 'a' + cluster + 'b', fieldCursor: 1, kind: 'text' }, 64);
      expect(displayWidth(line.text)).toBeLessThanOrEqual(64);
      expect(line.text).toContain('a?b');
    },
  );
  it('keeps joined text and a selected cell visible around a moving cursor', () => {
    const display = '漢'.repeat(80) + '👩‍🔬' + '漢'.repeat(80);
    expect(fieldFits(display)).toBe(true);
    for (const width of [64, 66, 78]) {
      const line = fieldLine({ display, fieldCursor: 80, kind: 'text' }, width);
      expect(displayWidth(line.text)).toBeLessThanOrEqual(width);
      expect(line.text).toMatch(/^> …漢+👩‍🔬漢+… {2}81\/162$/u);
      expect(line.spans?.[0]?.selected).toBe(true);
    }
  });
});

describe('ordinary fields use the terminal width at the raw caret', () => {
  it('maps the display caret without changing a wide emoji or the submitted editor', () => {
    const editor = { text: '\u261d👍🏽ok', cursor: 1 };
    expect(fieldEditorView(editor)).toEqual({ text: '\u261d\ufe0f👍🏽ok', cursor: 2 });
    expect(editor).toEqual({ text: '\u261d👍🏽ok', cursor: 1 });
  });

  it.each([
    '\u261d',
    'a\ufe0f',
    'a\u302e',
    'ก\u0e33',
    'x🏽',
    '👩‍🔬',
    'a\u200d\u261d',
    'a\u200d1\ufe0f\u20e3',
  ])('keeps %s inside the field', (cluster) => {
    const display = cluster.repeat(40);
    for (const cursor of [0, 20, 40]) {
      for (const width of [64, 66, 78, 80]) {
        const line = fieldLine(
          { display, fieldCursor: cursor * cluster.length, kind: 'text' },
          width,
        );
        expect(terminalColumns(line.text)).toBeLessThanOrEqual(width);
        const span = line.spans?.[0];
        if (!span) throw new Error('Missing field caret');
        expect(span.selected).toBe(true);
        const cell = line.text.slice(span.from, span.to);
        expect(cell === ' ').toBe(cursor === 40);
        if (cluster === '\u261d' && cursor < 40) expect(cell).toBe('\u261d\ufe0f');
      }
    }
  });
});
