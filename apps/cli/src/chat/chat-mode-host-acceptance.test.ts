/**
 * Applying `auto` at the host when the operator's acceptance is not there ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the mode in force is `ask`, the policy is `ask`, and a configured-`auto` selection resolved while the record stood does not turn the
 * hand-over into a fault when the record is gone by the time it is applied.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { BUILTIN_TOOLS, type SessionTurnPolicy, type ToolApprovalRequest } from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { acceptanceStub } from './auto-acceptance.test-support.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import type { ApprovalAnswer, ApprovalPrompt } from './chat-mode.js';
import {
  assertStartingModeDispatch,
  StartingModeAuthority,
  type StartingModePreference,
} from './starting-mode.js';

let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-modehost-accept-')));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

const prompt: ApprovalPrompt = () => Promise.resolve({ outcome: 'approve', scope: 'once' });

/** What the operator's file holds: `auto` as the global startup default. */
const CONFIGURED_AUTO: StartingModePreference = {
  mode: 'auto',
  source: 'global',
  globalMode: 'auto',
  hintShown: true,
};

/** A host over an interactive authority that admitted a configured `auto` start, sharing `stub` as its acceptance. */
function host(stub: ReturnType<typeof acceptanceStub>) {
  const authority = new StartingModeAuthority(true, CONFIGURED_AUTO, stub.acceptance);
  const policies: (SessionTurnPolicy | undefined)[] = [];
  const env = makeChatModeEnv({
    startingModeAuthority: authority,
    session: { setTurnPolicy: (policy) => policies.push(policy) },
    tools: BUILTIN_TOOLS,
    workspaceDir: workspace,
    prompt,
    commandPaths: undefined,
    reviewer: undefined,
    instructionFloor: undefined,
  });
  return { authority, env, policies };
}

describe('a configured `auto` start whose acceptance is gone when the mode is applied', () => {
  it('applies `ask` without a fault, and the policy it hands over is one the authority admits at dispatch', () => {
    const stub = acceptanceStub();
    const { authority, env, policies } = host(stub);
    // The start was resolved while the record stood (a configured-auto selection), and the record went before the host applied it.
    const selection = authority.resolve(() => CONFIGURED_AUTO);
    expect(selection).toMatchObject({ mode: 'auto', origin: 'configured' });
    stub.set(undefined);

    expect(() => {
      applyChatMode(env, 'auto', selection);
    }).not.toThrow();

    expect(policies).toHaveLength(1);
    expect(policies[0]?.hostLabel).toBe('ask');
    expect(() => {
      assertStartingModeDispatch(authority, policies[0]?.confirm, 'write_file', env.governed);
    }).not.toThrow();
  });

  it('applies `auto` from the same selection while the record stands (the control)', () => {
    const stub = acceptanceStub();
    const { authority, env, policies } = host(stub);
    const selection = authority.resolve(() => CONFIGURED_AUTO);

    applyChatMode(env, 'auto', selection);

    expect(policies[0]?.hostLabel).toBe('auto');
  });

  it('still refuses a selection that is not this host’s authority’s, with or without the acceptance', () => {
    const stub = acceptanceStub();
    const { env } = host(stub);
    const foreign = new StartingModeAuthority(true, CONFIGURED_AUTO, stub.acceptance).resolve(
      () => CONFIGURED_AUTO,
    );
    expect(() => {
      applyChatMode(env, 'auto', foreign);
    }).toThrow('Chat mode selection does not belong to this host.');
    stub.set(undefined);
    expect(() => {
      applyChatMode(env, 'ask', foreign);
    }).toThrow('Chat mode selection does not belong to this host.');
  });
});

describe('`auto` applied from a value the caller has just read', () => {
  it('builds the policy the footer names, and asks about the very next write once the record is gone', async () => {
    const stub = acceptanceStub();
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve<ApprovalAnswer>({ outcome: 'reject', reason: 'asked' }),
    );
    const onAutoLost = vi.fn<() => void>();
    const policies: (SessionTurnPolicy | undefined)[] = [];
    const env = makeChatModeEnv({
      session: { setTurnPolicy: (policy) => policies.push(policy) },
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      autoAcceptance: stub.acceptance,
      onAutoLost,
    });

    // The caller read the record (accepted) and set its footer to `auto`; the record is withdrawn before the policy is built.
    stub.set(undefined);
    applyChatMode(env, 'auto', undefined, true);

    expect(policies[0]?.hostLabel, 'the policy says what the footer says').toBe('auto');
    const request: ToolApprovalRequest = {
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: 'notes.md' },
      unredactedPreview: { path: 'notes.md' },
    };
    const confirm = policies[0]?.confirm;
    if (confirm === undefined) throw new Error('Expected an approval hook.');
    expect((await confirm(request)).outcome).toBe('reject');
    expect(prompt, 'the write raised a card').toHaveBeenCalledTimes(1);
    expect(onAutoLost, 'and the chat is told it left `auto`').toHaveBeenCalledTimes(1);
  });
});
