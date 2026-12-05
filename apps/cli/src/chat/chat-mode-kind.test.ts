import type { ToolApprovalDecision, ToolApprovalRequest } from '@relavium/core';
import type { ApprovalDecisionRecord } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

function processRequest(argv: readonly string[]): ToolApprovalRequest {
  return {
    toolId: 'run_command',
    action: 'process',
    argv,
    preview: { command: argv.join(' ') },
    preparedCommand: { cwd: '/workspace', executableTrusted: true, operands: 'admitted' },
  };
}

const write: ToolApprovalRequest = {
  toolId: 'edit_file',
  action: 'fs_write',
  preview: { path: 'src/index.ts' },
};

function finish(decision: ToolApprovalDecision | undefined): void {
  if (decision?.outcome !== 'approve') throw new Error('Expected an approved dispatch');
  decision.onDispatchSucceeded?.();
}

describe('ADR-0154 verify grant', () => {
  it('applies across modes and pauses after an approved file write', async () => {
    const cache = new ApprovalCache();
    const decisions: ApprovalDecisionRecord[] = [];
    const answer: ApprovalPrompt = (request, _, _signal, _live, facts, presentation) => {
      presentation?.onShown();
      if (request.action === 'process') expect(facts?.offers.kind).toBe('verify');
      return Promise.resolve({
        outcome: 'approve',
        scope: request.action === 'process' ? 'kind' : 'once',
      });
    };
    const prompt = vi.fn(answer);
    const deps = {
      cache,
      prompt,
      governed: new Set(['run_command', 'edit_file']),
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      commandSessionGrants: true,
      decisionLog: {
        turnIndex: () => 7,
        enqueue: (record: ApprovalDecisionRecord) => decisions.push(record),
      },
    };
    const auto = buildTurnPolicy('auto', deps);
    const ask = buildTurnPolicy('ask', deps);
    const edits = buildTurnPolicy('accept-edits', deps);
    finish(await ask.confirm?.(processRequest(['pnpm', 'test'])));
    finish(await edits.confirm?.(processRequest(['pnpm', 'test', 'src/unit.test.ts'])));
    expect(prompt).toHaveBeenCalledTimes(1);
    finish(await edits.confirm?.(write));
    expect(cache.verifyKind()).toBe('paused');
    expect(cache.verifyPausedAt).toBeTypeOf('number');
    // `auto` acts on its own: it neither asks nor reads the kind, so the pause it finds stays as it was.
    finish(await auto.confirm?.(processRequest(['pnpm', 'run', 'lint'])));
    expect(cache.verifyKind()).toBe('paused');
    expect(prompt).toHaveBeenCalledTimes(1);
    finish(await ask.confirm?.(processRequest(['pnpm', 'run', 'lint'])));
    expect(cache.verifyKind()).toBe('live');
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(
      decisions.map(({ scope, latencyMs, turnIndex }) => [scope, latencyMs !== null, turnIndex]),
    ).toEqual([
      ['kind', true, 7],
      ['kind', false, 7],
      ['auto_pass', false, 7],
      ['auto_pass', false, 7],
      ['kind', true, 7],
    ]);
    expect(JSON.stringify(decisions)).not.toMatch(/unit\.test|src\/index|pnpm/);
  });

  it('keeps exact and kind approvals after another explicitly approved command', async () => {
    const cache = new ApprovalCache();
    cache.allowVerify(cache.writeEpoch);
    const exact = ['git', 'status'];
    cache.rememberAlwaysCommand(exact);
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'once' }),
    );
    const ask = buildTurnPolicy('ask', {
      cache,
      prompt,
      governed: new Set(['run_command']),
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      commandSessionGrants: true,
    });
    finish(await ask.confirm?.(processRequest(['git', 'pull'])));
    finish(await ask.confirm?.(processRequest(exact)));
    finish(await ask.confirm?.(processRequest(['pnpm', 'test'])));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(cache.verifyKind()).toBe('live');
    expect(cache.isAlwaysCommand(exact)).toBe(true);
  });

  it('keeps the chosen approval when the decision sink throws', async () => {
    const cache = new ApprovalCache();
    const enqueue = vi.fn(() => {
      throw new Error('fixture recorder failure');
    });
    const policy = buildTurnPolicy('ask', {
      cache,
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      commandSessionGrants: true,
      governed: new Set(['run_command']),
      decisionLog: { turnIndex: () => 1, enqueue },
      prompt: () => Promise.resolve({ outcome: 'approve', scope: 'kind' }),
    });
    finish(await policy.confirm?.(processRequest(['pnpm', 'test'])));
    expect(enqueue).toHaveBeenCalledOnce();
    expect(cache.verifyKind()).toBe('live');
  });

  it('never uses a session approval or the verify kind for C3, F or a protected operand', async () => {
    const cache = new ApprovalCache();
    cache.allowVerify(cache.writeEpoch);
    const candidates = [
      ['git', 'fetch'],
      ['mkdir', 'src/new'],
      ['pnpm', 'test', '.env'],
    ];
    for (const argv of candidates) cache.rememberAlwaysCommand(argv);
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'always' }),
    );
    const ask = buildTurnPolicy('ask', {
      cache,
      prompt,
      governed: new Set(['run_command']),
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      commandSessionGrants: true,
    });
    for (const argv of candidates) finish(await ask.confirm?.(processRequest(argv)));
    expect(prompt.mock.calls.map((call) => call[4]?.offers)).toEqual(
      candidates.map(() => ({ session: false })),
    );
    expect(prompt.mock.calls.map((call) => call[5]?.why)).toEqual([
      'c3_network',
      'file_op',
      'protected_path',
    ]);
  });

  it('cannot reactivate a kind when the write epoch changes before an approved dispatch settles', async () => {
    const cache = new ApprovalCache();
    const ask = buildTurnPolicy('ask', {
      cache,
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      commandSessionGrants: true,
      governed: new Set(['run_command']),
      prompt: () => Promise.resolve({ outcome: 'approve', scope: 'kind' }),
    });
    const dispatch = await ask.confirm?.(processRequest(['pnpm', 'test']));
    cache.noteWrite();
    finish(dispatch);
    expect(cache.verifyKind()).toBe('paused');
    expect(cache.verifyPausedAt).toBeTypeOf('number');
  });

  it('approves the epoch the person answered in when a write lands while the card is open', async () => {
    const cache = new ApprovalCache();
    const ask = buildTurnPolicy('ask', {
      cache,
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      commandSessionGrants: true,
      governed: new Set(['run_command']),
      prompt: () => {
        cache.noteWrite();
        return Promise.resolve({ outcome: 'approve', scope: 'kind' });
      },
    });
    finish(await ask.confirm?.(processRequest(['pnpm', 'test'])));
    expect(cache.verifyKind()).toBe('live');
  });

  it('keeps the verify kind live when approval only delivers an already saved file result', async () => {
    const cache = new ApprovalCache();
    cache.allowVerify(cache.writeEpoch);
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'once' }),
    );
    const edits = buildTurnPolicy('accept-edits', {
      cache,
      prompt,
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      commandSessionGrants: true,
      governed: new Set(['edit_file']),
    });
    finish(
      await edits.confirm?.(write, undefined, {
        callId: 'saved',
        preview: { kind: 'saved-result', fields: [] },
      }),
    );
    expect(prompt).toHaveBeenCalledOnce();
    expect(cache.verifyKind()).toBe('live');
  });

  it('runs a delivered saved result in auto without a card, and leaves the verify kind alone', async () => {
    const cache = new ApprovalCache();
    cache.allowVerify(cache.writeEpoch);
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'once' }),
    );
    const auto = buildTurnPolicy('auto', {
      cache,
      prompt,
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      commandSessionGrants: true,
      governed: new Set(['edit_file']),
    });
    finish(
      await auto.confirm?.(write, undefined, {
        callId: 'saved',
        preview: { kind: 'saved-result', fields: [] },
      }),
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(cache.verifyKind()).toBe('live');
  });
});
