/**
 * A hard stop ranks above every other reason a command is asked (ADR-0174 §2): a file operation the host admitted, which asks in
 * `ask` and `accept-edits` for its class and runs in `auto`, still raises the stop's card when it is a stop in any mode; and the same
 * command without the stop is not asked about in `auto` at all.
 */
import type { ToolApprovalRequest } from '@relavium/core';
import type { ChatMode } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import type { CommandProject } from './command-classifier.js';

/** A project with a nested authorised root: removing it is removing a root, which the lexical rule counts as outside. */
const PROJECT: CommandProject = {
  workRoot: '/work',
  authorisedRoots: ['/work', '/work/sub'],
  tempDir: undefined,
};

const MODES: readonly ChatMode[] = ['ask', 'accept-edits', 'auto'];

/** A command the host admitted as a file operation of a trusted program (class F). */
function fileOperation(argv: readonly string[]): ToolApprovalRequest {
  return {
    toolId: 'run_command',
    action: 'process',
    preview: { command: argv.join(' ') },
    unredactedPreview: { command: argv.join(' ') },
    argv,
    commandAdmitted: false,
    preparedCommand: { cwd: '/work', executableTrusted: true, operands: 'admitted' },
  };
}

async function reasonFor(mode: ChatMode, request: ToolApprovalRequest) {
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const policy = buildTurnPolicy(mode, {
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
    governed: new Set(['run_command']),
    prompt,
    cache: new ApprovalCache(),
    commandSessionGrants: true,
    commandCwd: '/work',
  });
  if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
  await policy.confirm(request, undefined, undefined);
  return { asked: prompt.mock.calls.length, why: prompt.mock.calls[0]?.[5]?.why };
}

describe('a hard stop outranks the file-operation reason', () => {
  it.each(MODES)('%s: removing an authorised root is asked as stop_outside', async (mode) => {
    // `rmdir sub` is a file operation of an admitted operand, and a root that is removed is outside by the lexical rule.
    const read = await reasonFor(mode, fileOperation(['rmdir', 'sub']));
    expect(read).toEqual({ asked: 1, why: 'stop_outside' });
  });

  it.each(MODES)(
    '%s: an ordinary file operation keeps its own reason, and auto does not ask',
    async (mode) => {
      const read = await reasonFor(mode, fileOperation(['rmdir', 'other']));
      expect(read.asked).toBe(mode === 'auto' ? 0 : 1);
      expect(read.why).toBe(mode === 'auto' ? undefined : 'file_op');
    },
  );
});
