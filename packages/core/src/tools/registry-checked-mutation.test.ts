import { describe, expect, it, vi } from 'vitest';

import { BUILTIN_TOOLS, BUILTIN_TOOL_IDS } from './builtins.js';
import { createToolRegistry } from './registry.js';
import type {
  FsCapability,
  ToolApprovalDecision,
  ToolCallPart,
  ToolDispatchContext,
  ToolHost,
} from './types.js';
import { createInMemoryEffectJournal } from '../engine/execution-host.js';

/**
 * The checked host reports a structural publication through the one hook the registry hands it (`onCheckedMutation`). The registry also
 * marks after the dispatch when the prepared call says it mutated, so a host that reports a mutation only through the hook is the one
 * case that pins the hand-over itself: here `didMutate` says nothing, and the person's `onMutation` still has to fire, once.
 */
function hostThatReportsOnlyThroughTheHook(calls: { hook: number }): ToolHost {
  const fs: FsCapability = {
    readFile: () =>
      Promise.resolve({ content: 'x', mimeType: 'text/plain', sizeBytes: 1, lastModified: 't' }),
    writeFile: (path, data) => Promise.resolve({ path, bytesWritten: data.length }),
    listDirectory: () => Promise.resolve({ entries: [] }),
    prepareStructural: () =>
      Promise.resolve({
        preview: { kind: 'operation' as const, fields: [] },
        coverage: { state: 'covered' as const },
        targets: ['/checked/source', '/checked/destination'],
        didMutate: () => false,
        execute: (_signal, checked) => {
          calls.hook += 1;
          checked?.onCheckedMutation?.();
          checked?.onCheckedMutation?.();
          return Promise.resolve({ from: 'source', to: 'destination', bytes: 1 });
        },
        release: () => undefined,
      }),
  };
  return { fs };
}

function context(onMutation: () => void): ToolDispatchContext {
  const confirm = (): Promise<ToolApprovalDecision> =>
    Promise.resolve({ outcome: 'approve', onMutation });
  return {
    nodeId: 'n1',
    grantedToolIds: new Set(BUILTIN_TOOL_IDS),
    config: {},
    toolPolicy: {},
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: createInMemoryEffectJournal({ kind: 'run', runId: 'r', nodeId: 'n1', attempt: 1 }),
    effectSlot: 0,
    approval: { confirm },
  };
}

const MOVE: ToolCallPart = {
  type: 'tool_call',
  id: 'c1',
  name: 'move_file',
  args: { from: './source', to: './destination' },
};

describe('the registry hands the checked host its mutation hook', () => {
  it('a mutation the host reports only through the hook reaches the approval callback, once', async () => {
    const calls = { hook: 0 };
    const observed = vi.fn<() => void>();
    const registry = createToolRegistry({
      tools: BUILTIN_TOOLS,
      host: hostThatReportsOnlyThroughTheHook(calls),
    });

    const output = await registry.dispatch(MOVE, context(observed));

    expect(output.output).toEqual({ from: 'source', to: 'destination', bytes: 1 });
    expect(calls.hook).toBe(1);
    expect(observed).toHaveBeenCalledOnce();
  });
});
