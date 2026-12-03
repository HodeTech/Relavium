import type { ToolApprovalRequest } from '@relavium/core';
import type { AbortSignalLike, ApprovalDecisionRecord } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import type { ReviewerLive, ReviewerPort, ReviewerQuestion } from './reviewer-port.js';

/**
 * The person's `Esc` or `Ctrl+C` while the reviewer is deciding is their word on that command, as it would have been at its card
 * ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) section 3): the words they
 * typed are spent and this argv is denied, so an agent that retries the same command in the next turn meets a card instead of the reviewer
 * reading the old words again. POSIX paths.
 */
const posix = process.platform !== 'win32';
const PUSH = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];

const request = (argv: readonly string[]): ToolApprovalRequest => ({
  toolId: 'run_command',
  action: 'process',
  argv,
  preview: { command: argv.join(' ') },
  unredactedPreview: { command: argv.join(' ') },
  preparedCommand: { executableTrusted: true, cwd: '/work', operands: 'admitted' as const },
});
const live = { callId: 'call-1', preview: { kind: 'operation' as const, fields: [] } };

function rig() {
  const personRejected = vi.fn();
  const reviewer: ReviewerPort = {
    mode: 'on',
    consult: vi.fn<
      (
        question: ReviewerQuestion,
        state: ReviewerLive,
        signal: AbortSignalLike | undefined,
      ) => ReturnType<ReviewerPort['consult']>
    >(() => Promise.resolve({ kind: 'cancelled' })),
    shadow: () => undefined,
    personRejected,
  };
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const policy = buildTurnPolicy('auto', {
    governed: new Set(['run_command']),
    prompt,
    cache: new ApprovalCache(),
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer,
    onReviewed: vi.fn(),
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: { enqueue: vi.fn<(record: ApprovalDecisionRecord) => void>(), turnIndex: () => 1 },
    commandSessionGrants: true,
    isProtectedTarget: () => false,
  });
  if (policy.confirm === undefined) throw new Error('Expected an approval hook.');
  return { confirm: policy.confirm, personRejected, prompt };
}

describe.skipIf(!posix)('a stop while the reviewer thinks', () => {
  it('spends the person’s words and denies this argv, then ends the turn: never an approval and never a card', async () => {
    const controller = new AbortController();
    controller.abort();
    const t = rig();
    await expect(t.confirm(request(PUSH), controller.signal, live)).rejects.toBeDefined();
    expect(t.personRejected).toHaveBeenCalledWith(PUSH);
    expect(t.prompt).not.toHaveBeenCalled();
  });

  it('is not a refusal when the call ended cancelled without the person having stopped anything', async () => {
    const t = rig();
    await t.confirm(request(PUSH), undefined, live);
    expect(t.personRejected).not.toHaveBeenCalled();
  });
});
