import { AsyncResource } from 'node:async_hooks';
import { incident, observeTurn } from '../../diagnostics/source.js';
import { recordingCase, verifyRecording } from '../../diagnostics/recording.test-support.js';
import { useInput, usePaste } from 'ink';
import { expect, it, vi } from 'vitest';
import { OwnedTtyInput } from '../../test-support.js';
import { legacyMouseFilter, withoutLegacyMouse } from './legacy-mouse.js';
import { mountInk } from './surface-matrix/mount.js';

recordingCase(
  'restores the initiating invocation for native keys and paste from an older stream',
  async () => {
    const stream = new AsyncResource('input-before-enrollment');
    function Read() {
      useInput(() => {
        const attached = observeTurn().onTurnFailure;
        void Promise.resolve().then(() => {
          if (attached) incident('tool_failed');
        });
      });
      usePaste(() => {
        incident('worker_failed');
      });
      return null;
    }
    try {
      await verifyRecording(['tool_failed', 'worker_failed'], async () => {
        const m = mountInk(<Read />, {
          size: { cols: 80, rows: 24 },
          color: false,
          renderer: 'alt',
        });
        try {
          await m.settle();
          stream.runInAsyncScope(() => m.key('x'));
          await m.settle();
          stream.runInAsyncScope(() => m.key('\x1b[200~hello\x1b[201~'));
          await m.settle();
          stream.runInAsyncScope(() => incident('cleanup_failed'));
        } finally {
          m.unmount();
        }
      });
    } finally {
      stream.emitDestroy();
    }
  },
);

const REPORT = '\x1b[M #!';
const PASTE = '\x1b[200~' + REPORT + '\x1b[201~';

it('holds an identified X10 packet across delayed reads without delaying ambiguous Escape', () => {
  const reader = legacyMouseFilter();
  expect(reader.push(REPORT.slice(0, 4))).toBe('');
  expect(reader.flushDelay()).toBeGreaterThan(200);
  expect(reader.push(REPORT.slice(4) + 'draft')).toBe('draft');
  expect(reader.push(REPORT.slice(0, 5))).toBe('');
  expect(reader.flush()).toBe('');
  expect(reader.push('x')).toBe('x');
  expect(reader.push('\x1b')).toBe('');
  expect(reader.flushDelay()).toBe(20);
});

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

it('consumes byte coordinates before decoding Unicode and preserves adjacent input', async () => {
  const keys: string[] = [];
  const pastes: string[] = [];
  function Read() {
    useInput((input, key) => {
      keys.push(key.escape ? 'escape' : key.return ? 'enter' : input);
    });
    usePaste((text) => {
      pastes.push(text);
    });
    return null;
  }
  const m = mountInk(<Read />, {
    size: { cols: 220, rows: 110 },
    color: false,
    renderer: 'alt',
  });
  try {
    await m.settle();
    // X10 is byte-oriented. Coordinates (162, 96) encode one UTF-8 code point.
    // The second pair looks like the beginning of a three-byte code point.
    const pair = Buffer.from([27, 91, 77, 32, 194, 128]);
    const prefix = Buffer.from([27, 91, 77, 32, 225, 128]);
    m.stdin.push(Buffer.concat([pair, Buffer.from('hello')]));
    await vi.waitFor(() => expect(keys).toEqual(['hello']));
    keys.length = 0;
    const paste = '\x1b[200~' + REPORT + '🪴' + '\x1b[201~';
    const text = Buffer.concat([
      prefix,
      Buffer.from('界'),
      pair,
      Buffer.from(paste),
      pair,
      Buffer.from('\x1b'),
    ]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (const byte of text) {
      m.stdin.push(Buffer.from([byte]));
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    await vi.advanceTimersByTimeAsync(41);
    expect(keys).toEqual(['界', 'escape']);
    expect(pastes).toEqual([REPORT + '🪴']);
    expect(m.stdin.readableEncoding).toBeNull();
  } finally {
    vi.useRealTimers();
    m.unmount();
  }
  expect(m.stdin.isRaw).toBe(false);
  expect(m.stdin.listenerCount('readable')).toBe(0);
});

it.each([false, true])(
  'preserves a local command and Return immediately after a wide X10 report (prior UTF-8 owner %s)',
  (encoded) => {
    const tty = new OwnedTtyInput();
    if (encoded) tty.setEncoding('utf8');
    const input = withoutLegacyMouse(tty);
    try {
      input.setEncoding('utf8');
      for (const [x, y] of [
        [194, 128],
        [128, 37],
        [37, 128],
        [128, 129],
      ] as const) {
        const report = Buffer.from([27, 91, 77, 32, x, y]);
        for (const key of ['/cost\r', '\r', '\ufffd界']) {
          tty.push(Buffer.concat([report, Buffer.from(key)]));
          expect(input.read()).toBe(key);
          tty.push(Buffer.concat([Buffer.from('\x1b[200~'), report, Buffer.from('\x1b[201~')]));
          expect(input.read()).toBe('\x1b[200~' + report.toString('utf8') + '\x1b[201~');
        }
      }
      expect(tty.readableEncoding).toBe(encoded ? 'utf8' : null);
    } finally {
      input.setRawMode(false);
      tty.destroy();
    }
  },
);

it('retires delayed reports and partial UTF-8 with the raw input owner', async () => {
  const tty = new OwnedTtyInput();
  const input = withoutLegacyMouse(tty);
  const keys: unknown[] = [];
  const read = () => {
    const key: unknown = input.read();
    if (key !== null) keys.push(key);
  };
  const write = async (bytes: Buffer) => {
    tty.push(bytes);
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    expect(input.setEncoding('utf8')).toBe(input);
    input.setRawMode(true);
    input.addListener('readable', read);
    const head = Buffer.from([27, 91, 77, 32, 194]);
    await write(head);
    await vi.advanceTimersByTimeAsync(190);
    await write(Buffer.from([128, 65]));
    expect(keys).toEqual(['A']);
    await write(Buffer.from([240, 159]));
    await write(head);
    input.setRawMode(false);
    input.removeListener('readable', read);
    expect(tty.listenerCount('readable')).toBe(0);
    expect(tty.readableEncoding).toBeNull();
    input.setRawMode(true);
    input.addListener('readable', read);
    await vi.advanceTimersByTimeAsync(300);
    await write(Buffer.from('again'));
    expect(keys).toEqual(['A', 'again']);
  } finally {
    input.removeListener('readable', read);
    input.setRawMode(false);
    tty.destroy();
    vi.useRealTimers();
  }
});

it('flushes partial delimiters without losing the paste boundary across delayed reads', () => {
  const reader = legacyMouseFilter();
  const start = '\x1b[200~';
  const end = '\x1b[201~';
  for (const split of [1, 2, 3, 4, 5]) {
    expect(reader.push(start.slice(0, split))).toBe('');
    expect(reader.flushDelay()).toBe(split === 1 ? 20 : 200);
    expect(reader.flush()).toBe(start.slice(0, split));
    expect(reader.push(start.slice(split) + REPORT)).toBe(start.slice(split) + REPORT);
    expect(reader.push(end.slice(0, split))).toBe('');
    expect(reader.flushDelay()).toBe(split === 1 ? 20 : 200);
    expect(reader.flush()).toBe(end.slice(0, split));
    expect(reader.push(end.slice(split) + REPORT + 'x')).toBe(end.slice(split) + 'x');
  }
});

it('preserves pasted X10 bytes only while Ink still holds the start marker', async () => {
  const keys: string[] = [];
  const pastes: string[] = [];
  function Read() {
    useInput((text) => {
      keys.push(text);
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
  const send = async (chunk: string) => {
    m.key(chunk);
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  const start = '\x1b[200~';
  const tail = 'a' + REPORT + 'b\x1b[201~' + REPORT + 'x';
  try {
    await m.settle();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    for (const split of [1, 2, 3, 4, 5]) {
      await send(start.slice(0, split));
      await vi.advanceTimersByTimeAsync((split === 1 ? 20 : 200) + (split === 5 ? 100 : 10));
      await send(start.slice(split) + tail);
      expect(pastes.splice(0), 'split ' + String(split)).toEqual(['a' + REPORT + 'b']);
      expect(keys.splice(0)).toEqual(['x']);
    }
    // Each partial continuation restarts Ink's timer until the fifth byte.
    await send('\x1b[2');
    await vi.advanceTimersByTimeAsync(210);
    await send('0');
    await vi.advanceTimersByTimeAsync(15);
    await send('0');
    await vi.advanceTimersByTimeAsync(100);
    await send('~' + tail);
    expect(pastes.splice(0)).toEqual(['a' + REPORT + 'b']);
    expect(keys.splice(0)).toEqual(['x']);
    // Once Ink has already emitted the escape, the suffix is ordinary text.
    await send('\x1b[20');
    await vi.advanceTimersByTimeAsync(221);
    expect(keys.splice(0)).toHaveLength(1);
    await send('0~' + REPORT + 'x');
    expect(keys).toEqual(['0~x']);
    expect(pastes).toEqual([]);
  } finally {
    vi.useRealTimers();
    m.unmount();
  }
});

it('wakes the native reader after 200 ms for a truncated paste prefix', async () => {
  const input = new OwnedTtyInput();
  const channel = withoutLegacyMouse(input);
  const read: unknown[] = [];
  const consume = () => {
    const item: unknown = channel.read();
    if (item) read.push(item);
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    channel.setRawMode(true);
    channel.addListener('readable', consume);
    input.push('\x1b[20');
    consume();
    await vi.advanceTimersByTimeAsync(199);
    expect(read).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toEqual(['\x1b[20']);
  } finally {
    channel.removeListener('readable', consume);
    input.destroy();
    vi.useRealTimers();
  }
});
