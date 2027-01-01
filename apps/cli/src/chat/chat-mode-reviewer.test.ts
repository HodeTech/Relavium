import { LiveEvidence } from './live-evidence.js';
import type { ToolApprovalRequest } from '@relavium/core';
import type { ApprovalDecisionRecord, ChatMode } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import type { InstructionWriteFloor } from '../instructions/write-floor.js';
import type { ReviewerOutcome, ReviewerPort, ShadowHandle } from './reviewer-port.js';

/**
 * Where the reviewer is asked and what the hook does with its answer ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 8, 10 and 11): one consultation per reviewable stop of an interactive `auto` chat, immediately before the card; an approval is the
 * reviewer's own record and grants nothing; every other answer is the ordinary card. POSIX paths.
 */
const posix = process.platform !== 'win32';

const command = (argv: readonly string[]): ToolApprovalRequest => ({
  toolId: 'run_command',
  action: 'process',
  argv,
  preview: { command: argv.join(' ') },
  unredactedPreview: { command: argv.join(' ') },
  preparedCommand: { executableTrusted: true, cwd: '/work', operands: 'admitted' as const },
});

const LIVE = { callId: 'call-1', preview: { kind: 'operation' as const, fields: [] } };
const PUSH = ['git', 'push', '--force', 'origin', 'main'];

function port(
  outcome: ReviewerOutcome,
  mode: 'on' | 'shadow' = 'on',
  handle?: ShadowHandle,
): {
  readonly port: ReviewerPort;
  readonly consult: ReturnType<typeof vi.fn<() => Promise<ReviewerOutcome>>>;
} & {
  readonly shadow: ReturnType<typeof vi.fn>;
  readonly personRejected: ReturnType<typeof vi.fn>;
} {
  const consult = vi.fn(() => Promise.resolve(outcome));
  const shadow = vi.fn(() => handle);
  const personRejected = vi.fn();
  return {
    port: { mode, consult, shadow, personRejected },
    consult,
    shadow,
    personRejected,
  };
}

function rig(
  reviewer: ReviewerPort | undefined,
  options: {
    readonly mode?: ChatMode;
    readonly liveEvidence?: LiveEvidence;
    readonly answer?: Awaited<ReturnType<ApprovalPrompt>>;
    readonly canAsk?: boolean;
    readonly instructionFloor?: InstructionWriteFloor;
    readonly autoAccepted?: () => boolean;
  } = {},
) {
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve(options.answer ?? { outcome: 'approve', scope: 'once' }),
  );
  const enqueue = vi.fn<(record: ApprovalDecisionRecord) => void>();
  const onReviewed = vi.fn<(callId: string) => void>();
  const onAutoLost = vi.fn();
  const policy = buildTurnPolicy(options.mode ?? 'auto', {
    governed: new Set(['run_command']),
    liveEvidence: options.liveEvidence,
    prompt,
    cache: new ApprovalCache(),
    autoAccepted: options.autoAccepted ?? (() => true),
    onAutoLost,
    commandPaths: undefined,
    reviewer,
    onReviewed,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: options.instructionFloor,
    decisionLog: { enqueue, turnIndex: () => 1 },
    commandSessionGrants: true,
    ...(options.canAsk === undefined ? {} : { canAsk: options.canAsk }),
    isProtectedTarget: () => false,
  });
  if (policy.confirm === undefined) throw new Error('Expected an approval hook.');
  return { confirm: policy.confirm, prompt, enqueue, onReviewed, onAutoLost };
}

describe.skipIf(!posix)('an approval by the reviewer', () => {
  it('runs the command with no card, as the reviewer’s own record, and says so on the row', async () => {
    const reviewer = port({ kind: 'approve' });
    const { confirm, prompt, enqueue, onReviewed } = rig(reviewer.port);
    expect(await confirm(command(PUSH), undefined, LIVE)).toEqual({ outcome: 'approve' });
    expect(prompt).not.toHaveBeenCalled();
    expect(onReviewed).toHaveBeenCalledWith('call-1');
    const [record] = enqueue.mock.calls.map(([row]) => row);
    expect(record).toMatchObject({
      mode: 'auto',
      answer: 'approve',
      scope: 'reviewer_pass',
      reviewer: 'approve',
    });
    expect(record?.latencyMs ?? null, 'no person answered').toBeNull();
  });

  it('grants nothing: the same command asks the reviewer again, and no exact approval is remembered', async () => {
    const reviewer = port({ kind: 'approve' });
    const { confirm } = rig(reviewer.port);
    await confirm(command(PUSH), undefined, LIVE);
    await confirm(command(PUSH), undefined, { ...LIVE, callId: 'call-2' });
    expect(reviewer.consult).toHaveBeenCalledTimes(2);
  });
});

describe.skipIf(!posix)('a consultation that does not approve', () => {
  it('narrows before opening the single card if consent is withdrawn during the reviewer request', async () => {
    let accepted = true;
    const reviewer = port({ kind: 'not_approved', record: 'abstain' });
    reviewer.consult.mockImplementationOnce(async () => {
      await Promise.resolve();
      accepted = false;
      return { kind: 'not_approved', record: 'abstain' };
    });
    const { confirm, enqueue, prompt, onAutoLost } = rig(reviewer.port, {
      autoAccepted: () => accepted,
      answer: { outcome: 'reject' },
    });
    expect(await confirm(command(PUSH), undefined, LIVE)).toMatchObject({ outcome: 'reject' });
    expect(onAutoLost).toHaveBeenCalledOnce();
    expect(prompt).toHaveBeenCalledOnce();
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({ mode: 'ask', answer: 'reject' });
  });
  it.each(['abstain', 'timeout', 'error'] as const)(
    'is the ordinary card for %s: Once only, "reviewer was not sure", the outcome on the record',
    async (record) => {
      const reviewer = port({ kind: 'not_approved', record });
      const { confirm, prompt, enqueue, onReviewed } = rig(reviewer.port);
      await confirm(command(PUSH), undefined, LIVE);
      expect(prompt).toHaveBeenCalledOnce();
      expect(prompt.mock.calls[0]?.[5]?.why).toBe('reviewer_abstained');
      expect(prompt.mock.calls[0]?.[4]?.stop, 'the card still carries the stop it asks about').toBe(
        'remote',
      );
      expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
      expect(onReviewed).not.toHaveBeenCalled();
      expect(enqueue.mock.calls[0]?.[0]).toMatchObject({ scope: 'once', reviewer: record });
    },
  );

  it('is the ordinary card, with its own stop reason, when the gate skipped', async () => {
    const reviewer = port({ kind: 'skip', reason: 'no_typed_words' });
    const { confirm, prompt, enqueue } = rig(reviewer.port);
    await confirm(command(PUSH), undefined, LIVE);
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('stop_remote');
    expect(enqueue.mock.calls[0]?.[0].reviewer ?? null).toBeNull();
  });

  it('is the same card when no reviewer is wired', async () => {
    const { confirm, prompt } = rig(undefined);
    await confirm(command(PUSH), undefined, LIVE);
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('stop_remote');
  });
});

describe.skipIf(!posix)('the stops it is never asked about', () => {
  it.each([
    ['admin rights', ['sudo', 'ls']],
    ['a protected path beside a stop', ['git', 'push', '--force', 'origin', '.env']],
    ['no stop at all', ['pnpm', 'test']],
  ] as const)('%s', async (_name, argv) => {
    const reviewer = port({ kind: 'approve' });
    const { confirm } = rig(reviewer.port);
    await confirm(command(argv), undefined, LIVE);
    expect(reviewer.consult).not.toHaveBeenCalled();
  });

  it('an instruction file', async () => {
    const reviewer = port({ kind: 'approve' });
    const { confirm } = rig(reviewer.port, {
      instructionFloor: { namesWrite: () => false, namesCommand: () => true },
    });
    await confirm(command(PUSH), undefined, LIVE);
    expect(reviewer.consult).not.toHaveBeenCalled();
  });

  it.each(['ask', 'accept-edits', 'plan'] as const)('a chat in %s', async (mode) => {
    const reviewer = port({ kind: 'approve' });
    const { confirm } = rig(reviewer.port, { mode });
    await confirm(command(PUSH), undefined, LIVE);
    expect(reviewer.consult).not.toHaveBeenCalled();
  });

  it('a chat with no one to answer', async () => {
    const reviewer = port({ kind: 'approve' });
    const { confirm } = rig(reviewer.port, { canAsk: false });
    await confirm(command(PUSH), undefined, LIVE);
    expect(reviewer.consult).not.toHaveBeenCalled();
  });

  it('a delivered saved result', async () => {
    const reviewer = port({ kind: 'approve' });
    const { confirm } = rig(reviewer.port);
    await confirm(command(PUSH), undefined, {
      callId: 'saved',
      preview: { kind: 'saved-result', fields: [] },
    });
    expect(reviewer.consult).not.toHaveBeenCalled();
  });
});

describe.skipIf(!posix)('what a person’s answer teaches the reviewer', () => {
  it('a rejection reaches it with the command’s argv', async () => {
    const reviewer = port({ kind: 'skip', reason: 'no_typed_words' });
    const { confirm } = rig(reviewer.port, {
      answer: { outcome: 'reject', denialClass: 'user' },
    });
    await confirm(command(PUSH), undefined, LIVE);
    expect(reviewer.personRejected).toHaveBeenCalledWith(PUSH);
  });

  it('an approval does not', async () => {
    const reviewer = port({ kind: 'skip', reason: 'no_typed_words' });
    const { confirm } = rig(reviewer.port);
    await confirm(command(PUSH), undefined, LIVE);
    expect(reviewer.personRejected).not.toHaveBeenCalled();
  });
});

describe.skipIf(!posix)('shadow', () => {
  const handleOf = (seen: 'shadow_approve' | 'shadow_abstain' | undefined) => {
    const cancel = vi.fn();
    return { handle: { peek: () => seen, cancel } satisfies ShadowHandle, cancel };
  };

  it('shows the ordinary card, records what the reviewer would have done, and cancels the call after the answer', async () => {
    const { handle, cancel } = handleOf('shadow_approve');
    const reviewer = port({ kind: 'approve' }, 'shadow', handle);
    const { confirm, prompt, enqueue, onReviewed } = rig(reviewer.port);
    await confirm(command(PUSH), undefined, LIVE);
    expect(reviewer.consult, 'shadow never consults').not.toHaveBeenCalled();
    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt.mock.calls[0]?.[5]?.why, 'the card is the ordinary one').toBe('stop_remote');
    expect(onReviewed).not.toHaveBeenCalled();
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      scope: 'once',
      reviewer: 'shadow_approve',
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('records nothing of a verdict that had not arrived when the person answered', async () => {
    const { handle, cancel } = handleOf(undefined);
    const reviewer = port({ kind: 'approve' }, 'shadow', handle);
    const { confirm, enqueue } = rig(reviewer.port);
    await confirm(command(PUSH), undefined, LIVE);
    expect(enqueue.mock.calls[0]?.[0].reviewer ?? null).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('cancels the call when the card throws', async () => {
    const { handle, cancel } = handleOf('shadow_abstain');
    const reviewer = port({ kind: 'approve' }, 'shadow', handle);
    const { confirm, prompt } = rig(reviewer.port);
    prompt.mockImplementationOnce(() => Promise.reject(new Error('card failed')));
    await expect(confirm(command(PUSH), undefined, LIVE)).rejects.toThrow();
    expect(cancel).toHaveBeenCalledOnce();
  });
});

describe.skipIf(!posix)('a chat the reviewer is not asked in', () => {
  // The card is a state of the store the moment the hook reaches it: a host (and the tests of the card) read it with no tick between the call and
  // the card. The reviewer's own consultation is the only await before it, so a command it is never asked about must not wait for a tick.
  it.each([
    ['no reviewer', undefined, 'auto'],
    ['a reviewer, in ask mode', port({ kind: 'approve' }).port, 'ask'],
    [
      'a reviewer, for a privilege stop it is never asked about',
      port({ kind: 'approve' }).port,
      'auto',
    ],
  ] as const)('opens the card in the same tick: %s', (_name, reviewer, mode) => {
    const { confirm, prompt } = rig(reviewer, { mode });
    const argv = mode === 'auto' && reviewer !== undefined ? ['sudo', 'ls'] : PUSH;
    void confirm(command(argv), undefined, LIVE);
    expect(prompt).toHaveBeenCalledOnce();
  });
});

it.skipIf(!posix).each(['on', 'shadow'] as const)(
  'keeps a protected command out of the %s reviewer without changing the session mode',
  async (mode) => {
    const liveEvidence = new LiveEvidence(
      { model: 'main', provider: 'test' },
      () => true,
      () => undefined,
    );
    const reviewer = port({ kind: 'approve' }, mode);
    const { confirm, prompt } = rig(reviewer.port, { liveEvidence });
    liveEvidence.protect();
    await confirm(command(PUSH), undefined, LIVE);
    expect(prompt).toHaveBeenCalledOnce();
    expect(reviewer.consult).not.toHaveBeenCalled();
    expect(reviewer.shadow).not.toHaveBeenCalled();
    liveEvidence.select(undefined);
    await confirm(command(PUSH), undefined, LIVE);
    expect(mode === 'on' ? reviewer.consult : reviewer.shadow).toHaveBeenCalledOnce();
  },
);
