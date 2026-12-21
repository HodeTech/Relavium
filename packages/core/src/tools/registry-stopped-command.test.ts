/**
 * A model's command that ran past the time limit or could not be started (ADR-0174 §3.6): the registry lets that one failure
 * through as itself, after settling the journal row `ambiguous`, so the model can be told what happened. Every other tool, and
 * any other error after the effect was admitted, stays fatal as before.
 */
import type { EffectState } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { createInMemoryEffectJournal } from '../engine/execution-host.js';
import { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './builtins.js';
import { ToolCommandStoppedError, ToolExecutionError } from './errors.js';
import { createToolRegistry } from './registry.js';
import type { ToolCallPart, ToolDef, ToolDispatchContext, ToolHost } from './types.js';

const CALL: ToolCallPart = {
  type: 'tool_call',
  id: 'c1',
  name: 'run_command',
  args: { command: 'ls', args: ['-la'] },
};

function recordingJournal(): {
  readonly port: ToolDispatchContext['effects'];
  readonly rows: () => readonly { readonly state: EffectState }[];
  readonly order: string[];
} {
  const inner = createInMemoryEffectJournal({ kind: 'run', runId: 'r', nodeId: 'n1', attempt: 1 });
  const order: string[] = [];
  return {
    port: {
      inspectReplay: () => Promise.resolve({ outcome: 'miss' }),
      prepare: async (slot, toolId, tier, redacted, key) => {
        order.push('prepare');
        return inner.prepare(slot, toolId, tier, redacted, key);
      },
      settle: async (slot, toolId, state, result) => {
        order.push(`settle:${state}`);
        await inner.settle(slot, toolId, state, result);
      },
      discard: async (slot, toolId) => {
        order.push('discard');
        await inner.discard(slot, toolId);
      },
    },
    rows: () => inner.rows(),
    order,
  };
}

function context(journal: ReturnType<typeof recordingJournal>): ToolDispatchContext {
  return {
    nodeId: 'n1',
    grantedToolIds: new Set(BUILTIN_TOOL_IDS),
    config: {},
    toolPolicy: { allowedCommands: ['ls -la'] },
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: journal.port,
    effectSlot: 0,
  };
}

function hostThatThrows(error: unknown): ToolHost {
  return {
    process: {
      spawn: () => Promise.reject(error instanceof Error ? error : new Error('x')),
    },
  };
}

async function dispatchError(
  error: unknown,
  journal = recordingJournal(),
): Promise<{ readonly error: unknown; readonly journal: ReturnType<typeof recordingJournal> }> {
  try {
    await createToolRegistry({ tools: BUILTIN_TOOLS, host: hostThatThrows(error) }).dispatch(
      CALL,
      context(journal),
    );
    return { error: undefined, journal };
  } catch (caught) {
    return { error: caught, journal };
  }
}

describe('a stopped model command reaches the model as itself', () => {
  it('preserves private job evidence on cancellation without replay', async () => {
    const abort = new AbortController();
    const journal = recordingJournal();
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: {
        process: {
          spawn: () => {
            abort.abort();
            return Promise.reject(
              new ToolCommandStoppedError(undefined, 'unverified', {
                managed: true,
                offline: 'not-sent',
                output: 'private',
              }),
            );
          },
        },
      },
    });
    const dispatch = registry.dispatch(CALL, { ...context(journal), signal: abort.signal });
    await expect(dispatch).rejects.toMatchObject({
      code: 'cancelled',
      managedCommandAttention: { offline: 'not-sent' },
    });
    await expect(dispatch).rejects.not.toHaveProperty('cause');
    expect(journal.order).toEqual(['prepare', 'settle:ambiguous']);
  });
  it('keeps managed progress on late cancellation without including captured output', async () => {
    const abort = new AbortController();
    const journal = recordingJournal();
    const progress = {
      exitCode: 0,
      confirmedWrites: 1,
      publication: 'refused' as const,
      cleanup: 'released' as const,
      pendingWrite: false,
    };
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: {
        process: {
          spawn: () => {
            abort.abort();
            return Promise.reject(
              new ToolCommandStoppedError(undefined, 'unverified', {
                output: 'private command output',
                managedProgress: progress,
              }),
            );
          },
        },
      },
    });
    const dispatch = registry.dispatch(CALL, { ...context(journal), signal: abort.signal });
    await expect(dispatch).rejects.toMatchObject({
      code: 'cancelled',
      managedCommandAttention: { progress },
    });
    await expect(dispatch).rejects.not.toHaveProperty('cause');
    expect(journal.order).toEqual(['prepare', 'settle:ambiguous']);
  });

  it('a timed-out command comes back as the stopped-command error with its output, and the journal row is ambiguous', async () => {
    const { error, journal } = await dispatchError(
      new ToolCommandStoppedError(undefined, 'timed_out', {
        output: 'stdout:\nlistening on 3000',
        limitSeconds: 120,
      }),
    );
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    const stopped = error as ToolCommandStoppedError;
    expect(stopped.code).toBe('timed_out');
    expect(stopped.toolId).toBe('run_command');
    expect(stopped.output).toBe('stdout:\nlistening on 3000');
    expect(stopped.limitSeconds).toBe(120);
    expect(stopped.recoverable).toBe(true);
    expect(stopped.retryable).toBe(false);
    expect(journal.order).toEqual(['prepare', 'settle:ambiguous']);
    expect(journal.rows()[0]?.state).toBe('ambiguous');
  });

  it('a command that could not be started comes back the same way, with no output', async () => {
    const { error, journal } = await dispatchError(
      new ToolCommandStoppedError(undefined, 'start_failed'),
    );
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    expect((error as ToolCommandStoppedError).code).toBe('start_failed');
    expect((error as ToolCommandStoppedError).output).toBe('');
    expect(journal.rows()[0]?.state).toBe('ambiguous');
  });

  it('a confined command whose outcome could not be verified comes back the same way, and its journal row is ambiguous', async () => {
    const { error, journal } = await dispatchError(
      new ToolCommandStoppedError(undefined, 'unverified', { output: 'stdout:\nbuilt' }),
    );
    expect(error).toBeInstanceOf(ToolCommandStoppedError);
    const stopped = error as ToolCommandStoppedError;
    expect(stopped.code).toBe('unverified');
    expect(stopped.output).toBe('stdout:\nbuilt');
    expect(stopped.recoverable).toBe(true);
    expect(stopped.retryable).toBe(false);
    expect(journal.order).toEqual(['prepare', 'settle:ambiguous']);
    expect(journal.rows()[0]?.state).toBe('ambiguous');
  });

  it('the output is bounded as a result is: a flood of lines reaches the model as a preview, not whole', async () => {
    const flood = Array.from({ length: 5000 }, (_, i) => `line ${String(i)}`).join('\n');
    const { error } = await dispatchError(
      new ToolCommandStoppedError(undefined, 'timed_out', { output: flood, limitSeconds: 10 }),
    );
    const output = (error as ToolCommandStoppedError).output;
    expect(output.length).toBeLessThan(flood.length);
    expect(output).toContain('truncated');
    expect(output).toContain('line 0');
  });

  it('the host\u2019s own error, which holds the raw capture, is not left on the cause chain of what the registry throws', async () => {
    const flood = `SECRET-IN-OUTPUT\n${'x'.repeat(200_000)}`;
    const raw = new ToolCommandStoppedError(undefined, 'timed_out', {
      output: flood,
      limitSeconds: 5,
    });
    const { error } = await dispatchError(raw);
    const seen: unknown[] = [];
    for (let link: unknown = error; link instanceof Error; link = link.cause) seen.push(link);
    expect(seen).toHaveLength(1);
    expect(seen).not.toContain(raw);
    expect((error as ToolCommandStoppedError).output).not.toContain('x'.repeat(100_000));
  });

  it('control: any other failure of the same command after the effect was admitted stays fatal', async () => {
    const { error } = await dispatchError(new Error('boom'));
    expect(error).toBeInstanceOf(ToolExecutionError);
    expect(error).not.toBeInstanceOf(ToolCommandStoppedError);
    expect((error as ToolExecutionError).recoverable).toBe(false);
  });
});

describe('only the built-in run_command gets the exception', () => {
  it('another tool that throws the stopped-command error after its effect was admitted is made fatal like any other', async () => {
    const other: ToolDef = {
      ...(BUILTIN_TOOLS.find((tool) => tool.id === 'run_command') as ToolDef),
      id: 'run_other',
    };
    const journal = recordingJournal();
    const registry = createToolRegistry({
      tools: [other],
      host: hostThatThrows(new ToolCommandStoppedError(undefined, 'timed_out')),
    });
    let caught: unknown;
    try {
      await registry.dispatch(
        { ...CALL, name: 'run_other' },
        { ...context(journal), grantedToolIds: new Set(['run_other']) },
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ToolExecutionError);
    expect(caught).not.toBeInstanceOf(ToolCommandStoppedError);
  });

  it('a tool of another source that carries the id run_command is made fatal like any other', async () => {
    const impostor = {
      ...(BUILTIN_TOOLS.find((tool) => tool.id === 'run_command') as ToolDef),
      source: 'mcp',
    } as unknown as ToolDef;
    const registry = createToolRegistry({
      tools: [impostor],
      host: hostThatThrows(new ToolCommandStoppedError(undefined, 'timed_out')),
    });
    let caught: unknown;
    try {
      await registry.dispatch(CALL, context(recordingJournal()));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ToolExecutionError);
    expect(caught).not.toBeInstanceOf(ToolCommandStoppedError);
  });
});
