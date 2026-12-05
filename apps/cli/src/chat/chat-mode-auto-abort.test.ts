/**
 * Esc while `auto` waits for the host's confinement check (ADR-0174 §1): a verify command is approved confined only once the check answers, and an
 * abort that arrives meanwhile ends the decision as a cancellation, never as an approval the engine would then run.
 */
import type { ToolApprovalRequest } from '@relavium/core';
import { describe, expect, it, vi } from 'vitest';

import type { ConfinementState } from '../engine/tool-host/confinement/state.js';
import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

const ACTIVE: ConfinementState = { kind: 'active', mechanism: 'seatbelt', version: '24H232' };

/** A verify command (class C1), the one kind `auto` confines. */
const VERIFY: ToolApprovalRequest = {
  toolId: 'run_command',
  action: 'process',
  preview: { command: 'pnpm test' },
  unredactedPreview: { command: 'pnpm test' },
  argv: ['pnpm', 'test'],
  commandAdmitted: false,
  preparedCommand: { cwd: '/work', executableTrusted: true, operands: 'admitted' },
};

function rig(confinement: {
  readonly detect: () => Promise<ConfinementState>;
  readonly commandAvailable?: (program: string, cwd: string) => Promise<boolean>;
}) {
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const policy = buildTurnPolicy('auto', {
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
    governed: new Set(['run_command']),
    prompt,
    cache: new ApprovalCache(),
    commandCwd: '/work',
    confinement: { ...confinement, peek: () => ACTIVE },
  });
  if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
  return { confirm: policy.confirm, prompt };
}

describe('an abort while auto waits for the confinement check', () => {
  it('approves the verify command confined when nothing aborts (the control)', async () => {
    const r = rig({
      detect: () => Promise.resolve(ACTIVE),
      commandAvailable: () => Promise.resolve(true),
    });
    const decision = await r.confirm(VERIFY, new AbortController().signal, undefined);
    expect(decision).toMatchObject({ outcome: 'approve', commandDisposition: { kind: 'require' } });
  });

  it('ends as a cancellation when the abort comes while the host detects its confinement', async () => {
    const controller = new AbortController();
    const r = rig({
      // A check that finds nothing to confine with: only the abort test after it keeps the approval from standing.
      detect: () => {
        controller.abort();
        return Promise.resolve({ kind: 'off' });
      },
    });
    await expect(r.confirm(VERIFY, controller.signal, undefined)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(r.prompt).not.toHaveBeenCalled();
  });

  it('ends as a cancellation when the abort comes while the host checks the command’s runtime', async () => {
    const controller = new AbortController();
    const r = rig({
      detect: () => Promise.resolve(ACTIVE),
      commandAvailable: () => {
        controller.abort();
        return Promise.resolve(true);
      },
    });
    await expect(r.confirm(VERIFY, controller.signal, undefined)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(r.prompt).not.toHaveBeenCalled();
  });
});
