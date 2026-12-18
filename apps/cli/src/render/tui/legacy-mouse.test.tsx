import { useInput, usePaste } from 'ink';
import { expect, it, vi } from 'vitest';
import { legacyMouseFilter } from './legacy-mouse.js';
import { mountInk } from './surface-matrix/mount.js';

const REPORT = '\x1b[M #!';
const PASTE = '\x1b[200~' + REPORT + '\x1b[201~';

it('keeps paste, ordinary brackets, SGR and adjacent Escape intact at every split', () => {
  const preserved = '[M #! /test' + PASTE + '\x1b[<0;52;17M';
  const input = REPORT + preserved + REPORT + 'x' + REPORT + '\x1b';
  for (let split = 1; split < input.length; split++) {
    const reader = legacyMouseFilter();
    expect(
      reader.push(input.slice(0, split)) + reader.push(input.slice(split)) + reader.flush(),
    ).toBe(preserved + 'x\x1b');
  }
  const reader = legacyMouseFilter();
  expect([...input].map((ch) => reader.push(ch)).join('') + reader.flush()).toBe(
    preserved + 'x\x1b',
  );
});

it('does not create a key or a selection for legacy coordinates on a mounted terminal', async () => {
  const keys: string[] = [];
  const escapes: unknown[] = [];
  const pastes: string[] = [];
  function Read() {
    useInput((input, key) => {
      if (key.escape) escapes.push(key.eventType);
      keys.push(key.escape ? 'escape' : key.return ? 'enter' : input);
    });
    usePaste((text) => {
      pastes.push(text);
    });
    return null;
  }
  const m = mountInk(<Read />, {
    size: { cols: 80, rows: 24 },
    color: false,
    renderer: 'alt',
  });
  try {
    await m.settle();
    m.key(REPORT + 'word');
    m.key(REPORT.slice(0, 3));
    await m.settle();
    m.key(REPORT.slice(3) + PASTE + REPORT + '\x1b');
    await vi.waitFor(() => expect(keys).toEqual(['word', 'escape']));
    m.key(REPORT + '\r');
    await vi.waitFor(() => expect(keys).toEqual(['word', 'escape', 'enter']));
    expect(pastes).toEqual([REPORT]);
    // Deliver a real gap inside Ink's Escape window, without scheduler jitter.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (const split of [1, 2, 3, 4, 5]) {
      keys.length = 0;
      pastes.length = 0;
      m.key(REPORT.slice(0, split));
      await vi.advanceTimersByTimeAsync(10);
      m.key(REPORT.slice(split) + '\r' + PASTE + REPORT + '\x1b');
      await vi.advanceTimersByTimeAsync(60);
      expect(keys, 'split after byte ' + String(split)).toEqual(['enter', 'escape']);
      expect(pastes).toEqual([REPORT]);
    }
    keys.length = 0;
    m.key('\x1b');
    await vi.advanceTimersByTimeAsync(41);
    expect(keys).toEqual(['escape']);
    m.key('[M #!');
    await vi.advanceTimersByTimeAsync(20);
    expect(keys).toEqual(['escape', '[M #!']);
    expect(escapes).toEqual(Array.from({ length: 7 }, () => undefined));
  } finally {
    vi.useRealTimers();
    m.unmount();
  }
});
