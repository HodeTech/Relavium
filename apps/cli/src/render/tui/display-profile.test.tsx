// Simulate a process where the painter would suppress or approximate RGB.
// The invocation's resolved palette still determines the host foreground.
import { vi } from 'vitest';
vi.hoisted(() => {
  vi.stubEnv('FORCE_COLOR', '0');
});
import { expect, it, afterAll } from 'vitest';
afterAll(() => vi.unstubAllEnvs());
import { BackdropDim, SurfacePalette, Text } from './text.js';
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

it('restores a parent foreground after a nested outcome and leaves the next cell neutral', async () => {
  const m = mountInk(
    <SurfacePalette.Provider value="pastel-light">
      <Text>
        <Text color="cyan">
          A<Text color="red">B</Text>C
        </Text>
        D
      </Text>
    </SurfacePalette.Provider>,
    { size: { cols: 80, rows: 24 }, color: true, renderer: 'alt' },
  );
  try {
    await m.settle();
    expect(
      m
        .cells()
        .flat()
        .filter((c) => 'ABCD'.includes(c.char) && c.char !== '')
        .map((c) => c.style.fg),
    ).toEqual(['38;2;33;101;121', '38;2;150;63;80', '38;2;33;101;121', undefined]);
  } finally {
    m.unmount();
  }
});

it.each(['terminal', 'pastel-light', 'off'] as const)(
  'uses the selected palette for both dim hints and dim backdrops in %s',
  async (profile) => {
    const m = mountInk(
      <SurfacePalette.Provider value={profile}>
        <Text>
          <Text dimColor>A</Text>
          <BackdropDim dimmed>
            <Text color="cyan" bold>
              B
            </Text>
          </BackdropDim>
          C
        </Text>
      </SurfacePalette.Provider>,
      { size: { cols: 80, rows: 24 }, renderer: 'alt', color: profile !== 'off' },
    );
    try {
      await m.settle();
      const row = m
        .cells()
        .flat()
        .filter((c) => c.char && 'ABC'.includes(c.char));
      expect(row.map((c) => c.style.dim)).toEqual([profile !== 'off', profile !== 'off', false]);
      expect(row[1]?.style.bold).toBe(false);
    } finally {
      m.unmount();
    }
  },
);
