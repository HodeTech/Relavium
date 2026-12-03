import type { ToolApprovalRequest } from '@relavium/core';
import type { AbortSignalLike, ApprovalDecisionRecord, ChatMode } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import type { ReviewerLive, ReviewerPort, ReviewerQuestion } from './reviewer-port.js';

/**
 * The hook's own guards in front of the reviewer ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 2, 3 and 8), each pinned where it is made rather than where the port repeats it: a command the person typed, a run with no one to ask, the
 * facts the question is built from, and what a card that is stopped by `Esc` teaches. POSIX paths.
 */
const posix = process.platform !== 'win32';

const PUSH = ['git', 'push', '--force', 'origin', 'main'];
const request = (argv: readonly string[], preview?: string): ToolApprovalRequest => ({
  toolId: 'run_command',
  action: 'process',
  argv,
  preview: { command: preview ?? argv.join(' ') },
  unredactedPreview: { command: argv.join(' ') },
  preparedCommand: { executableTrusted: true, cwd: '/work', operands: 'admitted' as const },
});
const live = (callId: string) => ({
  callId,
  preview: { kind: 'operation' as const, fields: [] },
});

function rig(
  options: {
    readonly mode?: ChatMode;
    readonly canAsk?: boolean;
    readonly unattendedAuto?: boolean;
    readonly accepted?: boolean | (() => boolean);
    readonly outcome?: Awaited<ReturnType<ReviewerPort['consult']>>;
    readonly prompt?: ApprovalPrompt;
  } = {},
) {
  const consult = vi.fn<
    (
      question: ReviewerQuestion,
      state: ReviewerLive,
      signal: AbortSignalLike | undefined,
    ) => Promise<Awaited<ReturnType<ReviewerPort['consult']>>>
  >(() => Promise.resolve(options.outcome ?? { kind: 'approve' }));
  const personRejected = vi.fn();
  const reviewer: ReviewerPort = {
    mode: 'on',
    consult,
    shadow: () => undefined,
    personRejected,
  };
  const prompt = vi.fn<ApprovalPrompt>(
    options.prompt ?? (() => Promise.resolve({ outcome: 'approve', scope: 'once' })),
  );
  const enqueue = vi.fn<(record: ApprovalDecisionRecord) => void>();
  const policy = buildTurnPolicy(options.mode ?? 'auto', {
    governed: new Set(['run_command']),
    prompt,
    cache: new ApprovalCache(),
    autoAccepted: () =>
      typeof options.accepted === 'function' ? options.accepted() : (options.accepted ?? true),
    commandPaths: undefined,
    reviewer,
    onReviewed: vi.fn(),
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: { enqueue, turnIndex: () => 1 },
    commandSessionGrants: true,
    ...(options.canAsk === undefined ? {} : { canAsk: options.canAsk }),
    ...(options.unattendedAuto === undefined ? {} : { unattendedAuto: options.unattendedAuto }),
    isProtectedTarget: () => false,
  });
  if (policy.confirm === undefined) throw new Error('Expected an approval hook.');
  return { confirm: policy.confirm, consult, personRejected, prompt };
}

describe.skipIf(!posix)('a command the person typed themselves', () => {
  it('is theirs already: the reviewer is not asked about a `!` line', async () => {
    const t = rig();
    await t.confirm(request(PUSH), undefined, live('usercmd-3'));
    expect(t.consult).not.toHaveBeenCalled();
    expect(t.prompt, 'the person’s own card opens as it always did').toHaveBeenCalledOnce();
  });

  it('is told apart from a model’s call by its id alone: a model’s call is asked about', async () => {
    const t = rig();
    await t.confirm(request(PUSH), undefined, live('call-3'));
    expect(t.consult).toHaveBeenCalledOnce();
  });
});

describe.skipIf(!posix)('a one-shot `auto` run with no one to answer', () => {
  it('never asks the reviewer, even though auto acts on its own there', async () => {
    const t = rig({ canAsk: false, unattendedAuto: true });
    const decision = await t.confirm(request(PUSH), undefined, live('call-1'));
    expect(t.consult).not.toHaveBeenCalled();
    expect(decision.outcome, 'the stop is refused with its fixed words, not approved').toBe(
      'reject',
    );
  });
});

describe.skipIf(!posix)('the question the hook builds', () => {
  const asked = async (options: Parameters<typeof rig>[0], req: ToolApprovalRequest) => {
    const t = rig(options);
    await t.confirm(req, undefined, live('call-1'));
    const call = t.consult.mock.calls[0];
    if (call === undefined) throw new Error('The reviewer was not asked.');
    return { question: call[0], state: call[1] };
  };

  it('carries a preview that is the whole command exactly when it is the argv, quoted', async () => {
    const whole = await asked({}, request(PUSH));
    expect(whole.question.previewIsWhole).toBe(true);
    const shortened = await asked({}, request(PUSH, 'git push --force origin main …'));
    expect(shortened.question.previewIsWhole).toBe(false);
  });

  it('reads the acceptance as it stands NOW, so a withdrawal while the reviewer thinks is seen at the verdict', async () => {
    let accepted = true;
    const t = rig({ accepted: () => accepted });
    await t.confirm(request(PUSH), undefined, live('call-1'));
    const state = t.consult.mock.calls[0]?.[1];
    expect(state?.acceptanceCurrent()).toBe(true);
    accepted = false;
    expect(state?.acceptanceCurrent()).toBe(false);
    expect(state?.chatMode()).toBe('auto');
  });

  it('a withdrawn acceptance is not asked at all', async () => {
    const t = rig({ accepted: false });
    await t.confirm(request(PUSH), undefined, live('call-1'));
    expect(t.consult).not.toHaveBeenCalled();
  });
});

describe.skipIf(!posix)('a card stopped by Esc or Ctrl+C', () => {
  it('spends the person’s words and still stops the turn', async () => {
    const stop = new Error('aborted');
    const t = rig({
      outcome: { kind: 'skip', reason: 'no_typed_words' },
      prompt: () => Promise.reject(stop),
    });
    await expect(t.confirm(request(PUSH), undefined, live('call-1'))).rejects.toBe(stop);
    expect(t.personRejected).toHaveBeenCalledWith(PUSH);
  });
});

describe.skipIf(!posix)('the person’s own stop while the reviewer thinks', () => {
  it('ends the turn like any other stop, never as an approval or a card', async () => {
    const controller = new AbortController();
    controller.abort();
    const t = rig({ outcome: { kind: 'cancelled' } });
    await expect(t.confirm(request(PUSH), controller.signal, live('call-1'))).rejects.toBeDefined();
    expect(t.prompt).not.toHaveBeenCalled();
  });
});
