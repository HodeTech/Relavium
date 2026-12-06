import { setImmediate } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { captureIo, OwnedTtyInput } from '../test-support.js';
import {
  MAX_TERMINAL_SECRET_BYTES,
  TERMINAL_SECRET_CANCELLED,
  readTerminalSecret,
} from './terminal-secret.js';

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
    const result = readTerminalSecret(input, io, 'example-ai / default', signal.signal);
    await setImmediate();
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
    const result = readTerminalSecret(input, capture.io, 'example-ai / default', signal.signal);
    await setImmediate();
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

  it('cancels before display if stopped and clears live editing on escape', async () => {
    const input = new OwnedTtyInput();
    const capture = captureIo();
    const controller = new AbortController();
    controller.abort();
    await expect(readTerminalSecret(input, capture.io, 'example', controller.signal)).resolves.toBe(
      TERMINAL_SECRET_CANCELLED,
    );
    expect(capture.out()).toBe('');
    const result = readTerminalSecret(input, capture.io, 'example', new AbortController().signal);
    await setImmediate();
    input.emit('keypress', undefined, { name: 'escape' });
    await expect(result).resolves.toBe(TERMINAL_SECRET_CANCELLED);
    expect(input.isRaw).toBe(false);
    input.destroy();
  });
});
