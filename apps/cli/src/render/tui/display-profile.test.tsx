import './force-color.js';
import { expect, it } from 'vitest';
import { SurfacePalette, Text } from './text.js';
import { mountInk } from './surface-matrix/mount.js';

it.each([
  ['pastel-dark', '38;2;153;216;228'],
  ['pastel-light', '38;2;33;101;121'],
  ['terminal', '36'],
  ['off', undefined],
] as const)(
  'paints the requested accent and keeps body text neutral in %s',
  async (profile, expected) => {
    const m = mountInk(
      <SurfacePalette.Provider value={profile}>
        <Text>
          <Text color="cyan">A</Text>Body
        </Text>
      </SurfacePalette.Provider>,
      {
        size: { cols: 80, rows: 24 },
        color: profile !== 'off',
        renderer: 'alt',
      },
    );
    try {
      await m.settle();
      const frame = m.cells().flat();
      expect(m.frame().join('')).toContain('ABody');
      expect(frame.find((cell) => cell.char === 'A')?.style.fg).toBe(expected);
      expect(frame.find((cell) => cell.char === 'B')?.style.fg).toBeUndefined();
      expect(frame.every((cell) => cell.style.bg === undefined)).toBe(true);
    } finally {
      m.unmount();
    }
  },
);
