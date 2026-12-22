import './tui/force-color.js';
import type { RunEvent } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import type { GlobalOptions } from '../process/options.js';
import { detectOutputMode } from '../process/output-mode.js';
import { captureIo, OwnedTtyInput, OwnedTtyOutput } from '../test-support.js';
import { processIo } from '../process/io.js';
import { InvocationRegistry } from '../process/invocation-registry.js';
import { WorkflowTerminal } from '../commands/workflow-terminal.js';
import { startDisplay } from './surface-display.js';
import { selectRenderer } from './select.js';

const TS = '2026-06-23T12:00:00.000Z';

function globalOptions(over: Partial<GlobalOptions>): GlobalOptions {
  return {
    json: false,
    color: true,
    cwd: '/',
    configPath: undefined,
    verbosity: 'normal',
    ...over,
  };
}

const COMPLETED: RunEvent = {
  type: 'run:completed',
  runId: 'r',
  timestamp: TS,
  sequenceNumber: 1,
  outputs: {},
  totalTokensUsed: { input: 1, output: 2 },
  totalCostMicrocents: 0,
  durationMs: 5,
};

describe('selectRenderer', () => {
  it('routes --json to the NDJSON renderer (one verbatim event per line, no finalize)', () => {
    const io = captureIo(); // stdoutIsTty: false
    const renderer = selectRenderer(io.io, globalOptions({ json: true }));
    renderer.onEvent(COMPLETED);
    expect(io.out()).toBe(`${JSON.stringify(COMPLETED)}\n`);
    expect(renderer.finalize).toBeUndefined(); // the NDJSON renderer needs no teardown
  });

  it('routes a non-TTY, non-json run to the plain line renderer', () => {
    const io = captureIo();
    const renderer = selectRenderer(io.io, globalOptions({ json: false }));
    renderer.onEvent(COMPLETED);
    expect(io.out()).toContain('done: run completed');
    expect(renderer.finalize).toBeUndefined();
  });

  it('keeps workflow output plain when only stdout has a terminal', () => {
    const captured = captureIo({ TERM: 'xterm-256color' });
    const io = { ...captured.io, stdoutIsTty: true, stdinIsTty: false };
    const renderer = selectRenderer(io, globalOptions({}));
    renderer.onEvent(COMPLETED);
    expect(captured.out()).toContain('done: run completed');
    expect(captured.out()).not.toContain('\u001b');
    expect(captured.err()).toBe('');
    expect(renderer.finalize).toBeUndefined();
  });

  it('detectOutputMode picks the TUI only for an interactive, non-CI, non-json TTY', () => {
    expect(detectOutputMode({ stdoutIsTty: true, json: false, ci: false })).toBe('tui');
    expect(detectOutputMode({ stdoutIsTty: true, json: true, ci: false })).toBe('plain'); // --json wins
    expect(detectOutputMode({ stdoutIsTty: true, json: false, ci: true })).toBe('plain'); // CI wins
    expect(detectOutputMode({ stdoutIsTty: false, json: false, ci: false })).toBe('plain'); // no TTY
  });

  it('refuses a miswired TUI before acquisition and releases its declared native-free owner', async () => {
    const captured = captureIo();
    const io = { ...captured.io, stdoutIsTty: true, stdinIsTty: true };
    const registry = new InvocationRegistry({ now: () => 0, schedule: () => () => undefined });
    const terminal = new WorkflowTerminal(
      registry,
      io,
      () => undefined,
      () => undefined,
    );
    let refused: unknown;
    try {
      terminal.createRenderer((creation) => selectRenderer(io, globalOptions({}), creation));
    } catch (cause) {
      refused = cause;
    }
    expect(refused).toMatchObject({ code: 'cli_internal', exitCode: 9 });
    await terminal.finish();
    expect(registry.activeOwners).toBe(0);
    expect(captured.out()).toBe('');
  });

  it.each(['C', 'C.UTF-8'])(
    'keeps the inline presentation across a prompt in %s',
    async (locale) => {
      const nativeStdin = new OwnedTtyInput();
      const nativeStdout = new OwnedTtyOutput();
      const io = {
        ...captureIo({ TERM: 'xterm', LC_ALL: locale, COLORTERM: 'truecolor' }).io,
        nativeStdin,
        nativeStdout,
        stdinIsTty: true,
        stdoutIsTty: true,
      };
      const global = startDisplay(io, globalOptions({}), {
        altScreen: false,
        mouse: false,
        copyOnSelect: false,
        terminalPalette: 'pastel-dark',
      });
      const renderer = selectRenderer(io, global);
      try {
        renderer.onEvent({
          type: 'node:started',
          runId: 'r',
          timestamp: TS,
          sequenceNumber: 1,
          nodeType: 'agent',
          nodeId: 'task',
        });
        await renderer.suspend?.();
        await renderer.resume?.();
        renderer.onEvent({ ...COMPLETED, sequenceNumber: 2 });
        await renderer.finalize?.();
        const frames = nativeStdout.frames.join('');
        expect(frames).toContain(locale === 'C' ? '~  running' : '◐ running');
        expect(frames).toContain('38;2;153;216;228');
        expect(frames).not.toMatch(/[\u2800-\u28ff]/u);
        expect(frames).toContain(locale === 'C' ? 'run id r - replay' : 'run id r — replay');
        if (locale === 'C') expect(frames).not.toMatch(/[·◐]/u);
      } finally {
        await renderer.finalize?.();
        nativeStdin.destroy();
        nativeStdout.destroy();
      }
    },
  );

  it('mounts installed Ink on the invocation streams even after process globals change', async () => {
    const aInput = new OwnedTtyInput();
    const aOutput = new OwnedTtyOutput();
    const bInput = new OwnedTtyInput();
    const bOutput = new OwnedTtyOutput();
    const inputDescriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
    const outputDescriptor = Object.getOwnPropertyDescriptor(process, 'stdout');
    if (inputDescriptor === undefined || outputDescriptor === undefined)
      throw new Error('Expected process stream descriptors.');
    const registry = new InvocationRegistry({ now: () => 0, schedule: () => () => undefined });
    let terminal: WorkflowTerminal | undefined;
    try {
      try {
        Object.defineProperty(process, 'stdin', { configurable: true, get: () => aInput });
        Object.defineProperty(process, 'stdout', { configurable: true, get: () => aOutput });
        const capture = captureIo();
        const io = {
          ...processIo(),
          env: { TERM: 'xterm' },
          writeErr: (text: string) => capture.io.writeErr(text),
          writeErrAcknowledged: (text: string) => capture.io.writeErrAcknowledged(text),
        };
        expect(io.nativeStdout).toBe(aOutput);
        expect(io.nativeStdin).toBe(aInput);
        Object.defineProperty(process, 'stdin', { configurable: true, get: () => bInput });
        Object.defineProperty(process, 'stdout', { configurable: true, get: () => bOutput });
        terminal = new WorkflowTerminal(
          registry,
          io,
          () => undefined,
          () => undefined,
        );
        const renderer = terminal.createRenderer((creation) =>
          selectRenderer(io, globalOptions({}), creation),
        );
        renderer.onEvent(COMPLETED);
      } finally {
        // Both alternatives are handle-free owned streams; no regression can acquire the operator's TTY.
        Object.defineProperty(process, 'stdin', inputDescriptor);
        Object.defineProperty(process, 'stdout', outputDescriptor);
      }
      await terminal?.finish();
      expect(aOutput.frames.join('')).toContain('usage unverified');
      expect(aOutput.frames.join('')).not.toContain('$0.0000 known');
      expect(aOutput.frames.join('')).toContain('\u001b[?25l');
      expect(bOutput.frames).toEqual([]);
      expect(bInput.isRaw).toBe(false);
      expect(bInput.listeners('keypress')).toEqual([]);
      expect(registry.activeOwners).toBe(0);
    } finally {
      await terminal?.finish();
      aInput.destroy();
      aOutput.destroy();
      bInput.destroy();
      bOutput.destroy();
    }
  });
});
