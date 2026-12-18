import { expect, it, vi } from 'vitest';

import type { GlobalOptions } from '../process/options.js';
import { captureIo } from '../test-support.js';
import { budgetCommand, gateCommand } from './gate.js';
import { runCommand } from './run.js';

it.each(['gate', 'budget', 'run'])(
  'reports SIGINT while %s loads the interactive renderer, before opening history',
  async (command) => {
    const captured = captureIo({ TERM: 'xterm-256color' });
    const removeSignals = vi.fn();
    const openDb = vi.fn((): never => {
      throw new Error('history accessed after interrupt');
    });
    const global: GlobalOptions = {
      json: false,
      color: false,
      cwd: '.',
      configPath: undefined,
      verbosity: 'normal',
    };
    let interrupt: (() => void) | undefined;
    const deps = {
      io: { ...captured.io, stdinIsTty: true, stdoutIsTty: true },
      global,
      openDb,
      subscribeSignals: (onSignal: (signo: number) => void) => {
        interrupt = () => onSignal(2);
        return removeSignals;
      },
    };
    const pending =
      command === 'gate'
        ? gateCommand({ runId: 'synthetic', approve: true }, deps)
        : command === 'budget'
          ? budgetCommand({ runId: 'synthetic', abort: true }, deps)
          : runCommand({ workflow: 'unused', input: [], allowMcpStdio: [] }, deps);

    // Even a cached dynamic import yields. Interrupt before its first continuation.
    interrupt?.();
    await expect(pending).resolves.toBe(1);
    expect(openDb).not.toHaveBeenCalled();
    expect(removeSignals).toHaveBeenCalledOnce();
    expect(captured.out()).toBe('');
    expect(captured.err()).toBe(
      command === 'run'
        ? 'run interrupted before the workflow started\n'
        : 'resume interrupted before this command recorded a decision\n',
    );
  },
);
