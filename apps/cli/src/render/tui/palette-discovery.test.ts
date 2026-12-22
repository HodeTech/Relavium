import { describe, expect, it } from 'vitest';
import { buildPaletteEntries, filterPaletteEntries } from './palette-entries.js';
import { openPalette, refreshPaletteEntries, stepPalette } from './palette-reducer.js';

describe('command discovery from the current host', () => {
  const empty = { hasSession: false, hasSavedSessions: false, hasWorkflows: false, hasKey: true };
  it('knows an empty catalog only after reading it, while keeping key setup and resume first', () => {
    for (const [ctx, expected] of [
      [empty, 'create'],
      [{ ...empty, hasKey: false }, 'providers'],
      [{ ...empty, hasSavedSessions: true }, 'resume'],
    ] as const) {
      const rows = buildPaletteEntries('home', ctx);
      expect(rows[0]?.command.name).toBe(expected);
      expect(rows.find((row) => row.command.name === 'run')?.enabled).toBe(false);
      expect(rows.at(-1)?.command.name).toBe('exit');
      for (const term of ['runs', 'history'])
        expect(filterPaletteEntries(rows, term)[0]?.command.name).toBe('workflows');
    }
    expect(buildPaletteEntries('home', {}).find((row) => row.command.name === 'run')?.enabled).toBe(
      true,
    );
  });
  it.each(['Starts fresh', 'Reverts files'])(
    'even navigating onto %s requires a command name',
    (query) => {
      const start = openPalette(buildPaletteEntries('standalone-chat', { hasSession: true }), 'up');
      const edited = stepPalette(start, { kind: 'append', char: query });
      if (edited.kind !== 'state') throw new Error('expected matching rows');
      const moved = stepPalette(edited.palette, { kind: 'jump', to: 'last' });
      if (moved.kind !== 'state') throw new Error('expected navigation');
      expect(stepPalette(moved.palette, { kind: 'select' })).toMatchObject({ kind: 'unavailable' });
    },
  );
  it('never submits a replacement target from a late read', () => {
    const before = openPalette(buildPaletteEntries('home', {}), 'down');
    const after = refreshPaletteEntries(before, buildPaletteEntries('home', empty));
    expect(stepPalette(after, { kind: 'select' })).toMatchObject({ kind: 'unavailable' });
    const moved = stepPalette(after, { kind: 'jump', to: 'first' });
    if (moved.kind !== 'state') throw new Error('expected navigation');
    expect(stepPalette(moved.palette, { kind: 'select' })).toMatchObject({
      kind: 'run',
      command: { name: 'create' },
    });
  });
});
