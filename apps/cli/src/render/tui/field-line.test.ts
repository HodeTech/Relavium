import { describe, expect, it } from 'vitest';
import { displayWidth } from './viewport.js';
import { fieldFits, fieldLine } from './field-line.js';
import { editGateInput, openGateInput } from './gate-input.js';
import { createNativePromptChannel } from './native-prompt-channel.js';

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
