import type { ToolApprovalDecision, ToolApprovalRequest } from '@relavium/core';
import type { ApprovalDecisionRecord } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import type {
  ConfinementAvailability,
  ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';

const VERIFY = ['npm', 'test'];
const COMMAND = ['git', 'status'];
const ACTIVE: ConfinementState = { kind: 'active', mechanism: 'seatbelt', version: '24H232' };

function request(argv: readonly string[]): ToolApprovalRequest {
  return {
    action: 'process',
    toolId: 'run_command',
    argv,
    preview: { command: argv.join(' ') },
    preparedCommand: { executableTrusted: true, cwd: '/fixture', operands: 'admitted' },
  };
}

function setup(
  state = ACTIVE,
  cache = new ApprovalCache(),
  peek: () => ConfinementState | undefined = () => state,
  commandAvailable?: ConfinementAvailability['commandAvailable'],
) {
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const detect = vi.fn(() => Promise.resolve(state));
  const enqueue = vi.fn<(record: ApprovalDecisionRecord) => void>();
  const policy = buildTurnPolicy('auto', {
    governed: new Set(['run_command']),
    prompt,
    cache,
    autoAccepted: () => true,
    commandPaths: undefined,
    instructionFloor: undefined,
    commandSessionGrants: true,
    decisionLog: { enqueue, turnIndex: () => 1 },
    confinement: {
      detect,
      peek,
      ...(commandAvailable === undefined ? {} : { commandAvailable }),
    },
  });
  if (policy.confirm === undefined) throw new Error('Expected an approval hook.');
  return { confirm: policy.confirm, prompt, detect, enqueue };
}

function required(decision: ToolApprovalDecision) {
  if (decision.outcome !== 'approve' || decision.commandDisposition?.kind !== 'require')
    throw new Error('Expected an attempt that requires confinement.');
  return decision.commandDisposition;
}

describe('attempt-bound confinement in auto', () => {
  it('uses a current session approval without waiting for detection', async () => {
    const cache = new ApprovalCache();
    cache.rememberAlwaysCommand(COMMAND);
    const { confirm, prompt, detect } = setup(ACTIVE, cache);
    await expect(confirm(request(COMMAND))).resolves.toMatchObject({
      outcome: 'approve',
      commandDisposition: { kind: 'release' },
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(detect).not.toHaveBeenCalled();
  });

  it('preserves a live verify grant through a confined command', async () => {
    const cache = new ApprovalCache();
    cache.allowVerify(cache.writeEpoch);
    const { confirm, prompt } = setup(ACTIVE, cache);
    required(await confirm(request(COMMAND))).onConfined?.();
    await expect(confirm(request(VERIFY))).resolves.toMatchObject({
      commandDisposition: { kind: 'release' },
    });
    expect(cache.verifyKind()).toBe('live');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('falls back to the current approval when a backend is unavailable', async () => {
    const { confirm, prompt } = setup({ kind: 'unavailable', reason: 'userns-denied' });
    await expect(confirm(request(COMMAND))).resolves.toMatchObject({
      commandDisposition: { kind: 'release' },
    });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('asks about an unsupported executable while continuing to confine supported commands', async () => {
    const linux: ConfinementState = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' };
    const commandAvailable = vi.fn((executable: string) => Promise.resolve(executable === 'git'));
    const { confirm, prompt } = setup(linux, new ApprovalCache(), () => linux, commandAvailable);
    await expect(confirm(request(['custom-tool', '--version']))).resolves.toMatchObject({
      commandDisposition: { kind: 'release' },
    });
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('auto_unverified_toolchain');
    required(await confirm(request(COMMAND)));
    expect(commandAvailable).toHaveBeenCalledWith('git', '/fixture');
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('offers a one-time approval for a toolchain refused before launch', async () => {
    const { confirm, prompt, enqueue } = setup({
      kind: 'active',
      mechanism: 'bubblewrap',
      version: 'fixture',
    });
    prompt.mockResolvedValue({ outcome: 'reject' });
    const first = required(await confirm(request(VERIFY)));
    await expect(first.offerToolchainRelease?.()).resolves.toBe('reject');
    const later = required(await confirm(request(VERIFY)));
    await expect(later.offerToolchainRelease?.()).resolves.toBe('unavailable');
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false, remember: false });
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('auto_unverified_toolchain');
    expect(enqueue.mock.calls.map(([entry]) => entry.answer)).toEqual([
      'approve',
      'reject',
      'approve',
    ]);
  });

  it('keeps the toolchain card rejection when Escape also aborts the turn', async () => {
    const { confirm, prompt, enqueue } = setup({
      kind: 'active',
      mechanism: 'bubblewrap',
      version: 'fixture',
    });
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const controller = new AbortController();
    prompt.mockImplementation(store.requestApproval);
    const disposition = required(
      await confirm(request(VERIFY), controller.signal, {
        callId: 'test-command',
        preview: {
          kind: 'operation',
          target: VERIFY.join(' '),
          fields: VERIFY.map((value) => ({ name: '', value })),
        },
      }),
    );
    const answer = disposition.offerToolchainRelease?.();
    await vi.waitFor(() =>
      expect(store.getSnapshot().approval?.request.toolId).toBe('run_command'),
    );
    expect(store.handleReviewInput('', { escape: true })).toBe('abort');
    controller.abort();
    await expect(answer).resolves.toBe('reject');
    expect(enqueue.mock.lastCall?.[0].answer).toBe('reject');
  });

  it('discloses once-only execution outside confinement before releasing a refused workspace', async () => {
    const { confirm, prompt } = setup({
      kind: 'active',
      mechanism: 'bubblewrap',
      version: 'fixture',
    });
    prompt.mockResolvedValue({ outcome: 'approve', scope: 'once' });
    const disposition = required(await confirm(request(VERIFY)));
    await expect(disposition.offerToolchainRelease?.('workspace')).resolves.toBe('approve');
    expect(prompt.mock.calls[0]?.[4]).toMatchObject({
      offers: { session: false, remember: false },
      confinementEscalation: { phase: 'before', reason: 'unverified workspace' },
    });
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('auto_no_confinement');
  });

  it('offers one fresh escalation and records a denial without remembering it', async () => {
    const { confirm, prompt, enqueue } = setup();
    prompt.mockResolvedValue({ outcome: 'reject' });
    const refused = { exitCode: 1, stderr: 'Read-only file system', stdout: '', durationMs: 1 };
    const first = required(await confirm(request(COMMAND)));
    await expect(first.offerRelease?.(refused)).resolves.toBe(false);
    const later = required(await confirm(request(COMMAND)));
    await expect(later.offerRelease?.(refused)).resolves.toBe(false);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false, remember: false });
    expect(prompt.mock.calls[0]?.[4]?.confinementEscalation).toEqual({
      phase: 'after',
      reason: 'write access',
      exitCode: 1,
    });
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('escalation');
    expect(enqueue.mock.calls.map(([entry]) => entry.answer)).toEqual([
      'approve',
      'reject',
      'approve',
    ]);
  });

  it('recognizes denied network operations when the operating system names the error first', async () => {
    const { confirm, prompt } = setup();
    const attempt = required(await confirm(request(COMMAND)));
    await expect(
      attempt.offerRelease?.({
        exitCode: 2,
        stderr: 'socket: Operation not permitted',
        stdout: '',
        durationMs: 1,
      }),
    ).resolves.toBe(true);
    expect(prompt.mock.calls[0]?.[4]?.confinementEscalation).toEqual({
      phase: 'after',
      reason: 'network',
      exitCode: 2,
    });
  });

  it.each([['-l'], ['-pl'], ['-p', '-l']].map((flags) => ({ flags })))(
    'offers a one-time release for the Seatbelt hard-link refusal from cp $flags',
    async ({ flags }) => {
      const { confirm, prompt } = setup();
      const refused = {
        exitCode: 1,
        stderr: 'cp: fixture-copy.txt: Operation not permitted',
        stdout: '',
        durationMs: 1,
      };
      const copy = required(await confirm(request(['cp', 'fixture.txt', 'fixture-copy.txt'])));
      await expect(copy.offerRelease?.(refused)).resolves.toBe(false);
      expect(prompt).not.toHaveBeenCalled();
      const link = required(
        await confirm(request(['cp', ...flags, 'fixture.txt', 'fixture-link.txt'])),
      );
      await expect(link.offerRelease?.(refused)).resolves.toBe(true);
      expect(prompt.mock.calls[0]?.[4]).toMatchObject({
        offers: { session: false, remember: false },
        confinementEscalation: { phase: 'after', reason: 'write access', exitCode: 1 },
      });
    },
  );

  it('keeps commands that always ask outside the automatic confinement branch', async () => {
    const { confirm, detect, prompt } = setup();
    await expect(confirm(request(['npm', 'install', 'fixture']))).resolves.toMatchObject({
      commandDisposition: { kind: 'release' },
    });
    expect(detect).not.toHaveBeenCalled();
    expect(prompt.mock.calls[0]?.[4]?.confinementEscalation).toEqual({
      phase: 'before',
      reason: 'network',
    });
  });

  it('discloses the outside-confinement command while detection is pending', async () => {
    const { confirm, detect, prompt } = setup(ACTIVE, new ApprovalCache(), () => undefined);
    await confirm(request(['npm', 'install', 'fixture']));
    expect(detect).not.toHaveBeenCalled();
    expect(prompt.mock.calls[0]?.[4]?.confinementEscalation).toEqual({
      phase: 'before',
      reason: 'network',
    });
  });
});
