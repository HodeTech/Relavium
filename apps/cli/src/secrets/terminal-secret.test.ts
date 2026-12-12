import { setImmediate } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';

import { captureIo, OwnedTtyInput } from '../test-support.js';
import {
  MAX_TERMINAL_SECRET_BYTES,
  TERMINAL_SECRET_CANCELLED,
  TERMINAL_SECRET_UNSUPPORTED,
  readTerminalSecret,
} from './terminal-secret.js';

function terminalEmulator(
  input: OwnedTtyInput,
  sink: ReturnType<typeof captureIo>['io'],
  states: readonly string[] = ['2', '1'],
) {
  let replies = 0;
  return {
    ...sink,
    writeOutAcknowledged: async (text: string) => {
      await sink.writeOutAcknowledged(text);
      if (text.includes('\x1b[?2004$p')) {
        const state = states[replies++];
        if (state !== undefined) input.push(Buffer.from(`\x1b[?2004;${state}$y`));
      }
    },
  };
}

async function waitForPrompt(capture: ReturnType<typeof captureIo>): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await setImmediate();
    if (capture.out().includes('Input hidden')) return;
  }
  throw new Error('Expected a negotiated masked prompt.');
}

describe('bounded terminal credential input', () => {
  it('acquires raw mode before showing the prompt and restores it after submission', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const signal = new AbortController();
    const io = {
      ...capture.io,
      writeOutAcknowledged: async (text: string) => {
        expect(input.isRaw).toBe(true);
        await capture.io.writeOutAcknowledged(text);
      },
    };
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, io),
      'example-ai / default',
      signal.signal,
    );
    await waitForPrompt(capture);
    const key = 'synthetic-terminal-secret';
    input.push(Buffer.from(key + '\r'));
    await expect(result).resolves.toBe(key);
    expect(input.isRaw).toBe(false);
    expect(input.listenerCount('keypress')).toBe(0);
    expect(capture.out()).not.toContain(key);
    input.destroy();
  });

  it('refuses a large paste with bounded display and restores the input promptly', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const signal = new AbortController();
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, capture.io),
      'example-ai / default',
      signal.signal,
    );
    await waitForPrompt(capture);
    input.push(Buffer.alloc(MAX_TERMINAL_SECRET_BYTES, '$'));
    input.push(Buffer.from('$'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    expect(capture.out()).toContain('API key is too long');
    input.push(Buffer.from('still-part-of-the-paste'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    input.push(Buffer.from('\r'));
    await expect(result).resolves.toBeUndefined();
    expect(input.isRaw).toBe(false);
    expect(input.listenerCount('keypress')).toBe(0);
    expect(capture.out().length).toBeLessThan(240);
    input.destroy();
  });

  it('keeps a split bracketed paste hidden and refuses embedded newlines', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, capture.io),
      'example',
      new AbortController().signal,
    );
    await waitForPrompt(capture);
    expect(capture.out()).toContain('\x1b[?2004h');
    input.push(Buffer.from('\x1b[20'));
    input.push(Buffer.from('0~synthetic-prefix\r'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    input.push(Buffer.from('synthetic-tail\x1b[201~\r'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    expect(capture.out()).toContain('Paste a single-line API key.');
    input.push(Buffer.from('\r'));
    await expect(result).resolves.toBe('');
    expect(input.isRaw).toBe(false);
    expect(capture.out()).toContain('\x1b[?2004l');
    expect(capture.out()).not.toContain('synthetic-prefix');
    expect(capture.out()).not.toContain('synthetic-tail');
    input.destroy();
  });

  it('accepts a framed single-line paste only after a later submit event', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, capture.io),
      'example',
      new AbortController().signal,
    );
    await waitForPrompt(capture);
    input.push(Buffer.from('\x1b[200~synthetic-framed-key\x1b[201~\r'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    input.push(Buffer.from('\r'));
    await expect(result).resolves.toBe('synthetic-framed-key');
    expect(input.isRaw).toBe(false);
    input.destroy();
  });

  it('keeps echo off after cancellation until a split paste closes', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const controller = new AbortController();
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, capture.io),
      'example',
      controller.signal,
    );
    await waitForPrompt(capture);
    input.push(Buffer.from('\x1b[200~synthetic-cancelled-prefix'));
    await setImmediate();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      controller.abort();
      await vi.advanceTimersByTimeAsync(550);
    } finally {
      vi.useRealTimers();
    }
    expect(input.isRaw).toBe(true);
    expect(capture.out()).not.toContain('\x1b[?2004l');
    input.push(Buffer.from('synthetic-cancelled-tail\x1b[201~'));
    await expect(result).resolves.toBe(TERMINAL_SECRET_CANCELLED);
    expect(input.isRaw).toBe(false);
    expect(capture.out()).not.toContain('synthetic-cancelled');
    input.destroy();
  });

  it('discards a paste started before the prompt acknowledgment', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const emulator = terminalEmulator(input, capture.io);
    let show = (): void => undefined;
    let acknowledge = (): void => undefined;
    const shown = new Promise<void>((resolve) => {
      show = resolve;
    });
    const waitForAck = new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    const io = {
      ...emulator,
      writeOutAcknowledged: async (text: string) => {
        await emulator.writeOutAcknowledged(text);
        if (text.includes('Input hidden')) {
          show();
          await waitForAck;
        }
      },
    };
    const result = readTerminalSecret(input, io, 'example', new AbortController().signal);
    await shown;
    input.push(Buffer.from('\x1b[200~synthetic-before-ack'));
    await setImmediate();
    acknowledge();
    await setImmediate();
    input.push(Buffer.from('synthetic-after-ack\r'));
    input.push(Buffer.from('synthetic-tail\x1b[201~'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    input.push(Buffer.from('\r'));
    await expect(result).resolves.toBe('');
    expect(input.isRaw).toBe(false);
    expect(capture.out()).not.toContain('synthetic-');
    input.destroy();
  });

  it('does not restore echo if a stop arrives between opener fragments', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const controller = new AbortController();
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, capture.io),
      'example',
      controller.signal,
    );
    await waitForPrompt(capture);
    input.push(Buffer.from('\x1b[20'));
    await setImmediate();
    controller.abort();
    await setImmediate();
    expect(input.isRaw).toBe(true);
    input.push(Buffer.from('0~synthetic-partial-opener'));
    await setImmediate();
    expect(input.isRaw).toBe(true);
    input.push(Buffer.from('\x1b[201~'));
    await expect(result).resolves.toBe(TERMINAL_SECRET_CANCELLED);
    expect(input.isRaw).toBe(false);
    expect(capture.out()).not.toContain('synthetic-partial-opener');
    input.destroy();
  });

  it('declines to display a prompt when the terminal rejects paste mode', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const io = terminalEmulator(input, capture.io, ['2', '2']);
    await expect(
      readTerminalSecret(input, io, 'example', new AbortController().signal),
    ).resolves.toBe(TERMINAL_SECRET_UNSUPPORTED);
    expect(capture.out()).not.toContain('Input hidden');
    expect(capture.out()).toContain('\x1b[?2004l');
    expect(input.isRaw).toBe(false);
    input.destroy();
  });

  it('cancels before display if stopped and clears live editing on the cancel chord', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const controller = new AbortController();
    controller.abort();
    await expect(
      readTerminalSecret(input, terminalEmulator(input, capture.io), 'example', controller.signal),
    ).resolves.toBe(TERMINAL_SECRET_CANCELLED);
    expect(capture.out()).toBe('');
    const result = readTerminalSecret(
      input,
      terminalEmulator(input, capture.io),
      'example',
      new AbortController().signal,
    );
    await waitForPrompt(capture);
    input.emit('keypress', undefined, { name: 'c', ctrl: true });
    await expect(result).resolves.toBe(TERMINAL_SECRET_CANCELLED);
    expect(input.isRaw).toBe(false);
    input.destroy();
  });
});
