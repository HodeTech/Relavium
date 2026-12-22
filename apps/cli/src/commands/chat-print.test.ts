import { expect, it } from 'vitest';
import { createSessionHandle, RunEventBus } from '@relavium/core';
import { captureIo } from '../test-support.js';
import { drivePrint, printFailure } from './chat-print.js';

it('offers human route-limit advice only for the exact local validation message', () => {
  const local = 'The request exceeds the approved route limit.';
  const summary = 'turn failed: validation\n';
  for (const verbosity of ['normal', 'verbose'] as const) {
    const text = printFailure('validation', local, verbosity);
    expect(text.startsWith(summary)).toBe(true);
    expect(text).toContain('Shorten the input');
    expect(text).toContain('/models');
    expect(printFailure('validation', local + ' private detail', verbosity)).toBe(summary);
    expect(printFailure('tool_failed', local, verbosity)).toBe('turn failed: tool_failed\n');
  }
  expect(printFailure('validation', local, 'quiet')).toBe(summary);
});

it('warns about earlier effects after a tool and a later route rejection only for human output', async () => {
  for (const format of ['normal', 'quiet', 'json']) {
    const sessionId = 'limit';
    const bus = new RunEventBus({ now: () => new Date(0).toISOString() });
    const handle = createSessionHandle(bus, sessionId, () => {}, 16, 'subscribe-only');
    const { io, out, err } = captureIo();
    await drivePrint({
      handle,
      io,
      start: () => {},
      activate: () => {},
      finalize: () => {},
      global: {
        configPath: undefined,
        cwd: process.cwd(),
        json: format === 'json',
        color: false,
        verbosity: format === 'quiet' ? 'quiet' : 'normal',
        noAltScreen: true,
      },
      send: () => {
        bus.emit({
          type: 'agent:tool_call',
          sessionId,
          nodeId: 'a',
          model: 'm',
          toolId: 'write_file',
          toolInput: {},
        });
        bus.emit({
          type: 'session:turn_completed',
          sessionId,
          stopReason: 'error',
          tokensUsed: { input: 0, output: 0 },
          error: {
            code: 'validation',
            message: 'The request exceeds the approved route limit.',
            retryable: false,
          },
        });
        return Promise.resolve();
      },
    });
    expect(err().includes('Check earlier tool effects')).toBe(format === 'normal');
    expect(out()).not.toContain('Check earlier tool effects');
    if (format === 'quiet') expect(err()).toBe('turn failed: validation\n');
    if (format === 'json') {
      expect(err()).toBe('');
      expect(out()).toContain('session:turn_completed');
    }
  }
});
