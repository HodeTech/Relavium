import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BUILTIN_TOOLS,
  type SessionTurnPolicy,
  type ToolActionPreview,
  type ToolApprovalRequest,
} from '@relavium/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { acceptanceStub } from './auto-acceptance.test-support.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import { type ApprovalPrompt } from './chat-mode.js';

let workspace: string;
beforeEach(async () => {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-modehost-')));
});
afterEach(async () => {
  await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
});

/** A fake session that records every pushed turn policy. */
function fakeSession(): {
  session: { setTurnPolicy: (p: SessionTurnPolicy | undefined) => void };
  policies: (SessionTurnPolicy | undefined)[];
} {
  const policies: (SessionTurnPolicy | undefined)[] = [];
  return { session: { setTurnPolicy: (p) => policies.push(p) }, policies };
}

const prompt: ApprovalPrompt = () => Promise.resolve({ outcome: 'approve', scope: 'once' });

describe('makeChatModeEnv + applyChatMode', () => {
  it('derives the governed hide-set from the session tools and pushes the mapped policy on apply', () => {
    const { session, policies } = fakeSession();
    const env = makeChatModeEnv({
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    applyChatMode(env, 'plan');
    expect(policies).toHaveLength(1);
    const policy = policies[0];
    expect(policy?.confirm).toBeDefined(); // the regime is active (fail-closed) in every mode
    expect(policy?.advertise?.('read_file')).toBe(true);
    expect(policy?.advertise?.('write_file')).toBe(false); // governed hidden in plan
  });

  it('ask advertises every granted tool — the person decides each call (ADR-0130)', () => {
    const { session, policies } = fakeSession();
    const env = makeChatModeEnv({
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    applyChatMode(env, 'ask');
    expect(policies[0]?.advertise).toBeUndefined();
    expect(policies[0]?.confirm).toBeDefined();
  });

  it('applies a new policy on every mode change (accept-edits advertises all)', () => {
    const { session, policies } = fakeSession();
    const env = makeChatModeEnv({
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    applyChatMode(env, 'ask');
    applyChatMode(env, 'accept-edits');
    expect(policies).toHaveLength(2);
    expect(policies[1]?.advertise).toBeUndefined(); // accept-edits advertises every granted tool
    expect(policies[1]?.confirm).toBeDefined();
  });

  it('shares ONE cache across mode changes — an "always" grant persists across re-applies', () => {
    const { session } = fakeSession();
    const env = makeChatModeEnv({
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    applyChatMode(env, 'accept-edits');
    env.cache.rememberAlways('write_file');
    applyChatMode(env, 'ask'); // switch mode — a fresh policy, but over the SAME env/cache
    applyChatMode(env, 'accept-edits');
    expect(env.cache.isAlways('write_file')).toBe(true); // the cache lives on the env, not per-policy
  });

  /** A minimal approval request: the classifier reads `target`, never `preview` (#91). */
  const req = (
    unredactedPreview: ToolActionPreview,
    preview: ToolActionPreview = {},
  ): ToolApprovalRequest => ({
    toolId: 'write_file',
    action: 'fs_write',
    preview,
    unredactedPreview,
  });

  it('isProtectedTarget resolves the TARGET path against the workspace and matches a protected target', () => {
    const { session } = fakeSession();
    const env = makeChatModeEnv({
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    expect(env.isProtectedTarget(req({ path: '.git/config' }))).toBe(true);
    expect(env.isProtectedTarget(req({ path: '.ssh/authorized_keys' }))).toBe(true);
    expect(env.isProtectedTarget(req({ path: 'notes.md' }))).toBe(false);
    expect(env.isProtectedTarget(req({}))).toBe(false); // no path (egress/process) ⇒ never protected
    expect(env.isProtectedTarget(req({ command: 'ls' }))).toBe(false);
  });

  it('classifies from the TARGET even when the redacted preview no longer looks protected (#91)', () => {
    const { session } = fakeSession();
    const env = makeChatModeEnv({
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    // Exactly the collapse a whole-string scrub produces on this path: the display copy has lost its `.ssh`
    // segment entirely. Reading `preview` here would return false and silently auto-approve; reading `target`
    // — which is what the classifier does — still sees the real path.
    expect(
      env.isProtectedTarget(
        req(
          { path: 'Access Token Backup/.ssh/authorized_keys' },
          { path: 'Access Token [redacted]' },
        ),
      ),
    ).toBe(true);
  });

  it('auto uses isProtectedTarget: a protected write prompts, a normal write auto-approves', async () => {
    const { session, policies } = fakeSession();
    const promptSpy = vi.fn<ApprovalPrompt>(() => Promise.resolve({ outcome: 'reject' }));
    const env = makeChatModeEnv({
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt: promptSpy,
      autoAcceptance: acceptanceStub().acceptance,
    });
    applyChatMode(env, 'auto');
    const confirm = policies[0]?.confirm;
    expect(confirm).toBeDefined();
    // A normal write auto-approves without prompting…
    expect(await confirm!(req({ path: 'ok.md' }, { path: 'ok.md' }))).toEqual({
      outcome: 'approve',
    });
    expect(promptSpy).not.toHaveBeenCalled();
    // …a protected write falls back to the prompt.
    await confirm!(req({ path: '.git/config' }, { path: '.git/config' }));
    expect(promptSpy).toHaveBeenCalledTimes(1);
  });

  it('without the operator’s acceptance a request for `auto` is applied as `ask` (ADR-0174 §3 backstop): the policy is labelled `ask` and cards every write', async () => {
    const { session, policies } = fakeSession();
    const promptSpy = vi.fn<ApprovalPrompt>(() => Promise.resolve({ outcome: 'reject' }));
    const env = makeChatModeEnv({
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt: promptSpy,
      autoAcceptance: acceptanceStub(undefined).acceptance,
    });
    applyChatMode(env, 'auto');
    expect(policies[0]?.hostLabel).toBe('ask');
    await policies[0]?.confirm?.(req({ path: 'ok.md' }, { path: 'ok.md' }));
    expect(
      promptSpy,
      'an unaccepted auto must not approve a write without a card',
    ).toHaveBeenCalledTimes(1);
  });

  it('a host that is given no acceptance at all runs no `auto` (it is not accepted by default)', () => {
    const { session, policies } = fakeSession();
    const env = makeChatModeEnv({
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
    });
    applyChatMode(env, 'auto');
    expect(policies[0]?.hostLabel).toBe('ask');
  });

  it('the acceptance is read when `auto` is applied: a record withdrawn before the apply gives `ask`, one accepted gives `auto`', () => {
    const { session, policies } = fakeSession();
    const stub = acceptanceStub();
    const env = makeChatModeEnv({
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      session,
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      autoAcceptance: stub.acceptance,
    });
    applyChatMode(env, 'auto');
    stub.set(undefined); // the record is gone from the file
    applyChatMode(env, 'auto');
    stub.set(AUTO_RISKS_VERSION); // and accepted again
    applyChatMode(env, 'auto');
    expect(policies.map((policy) => policy?.hostLabel)).toEqual(['auto', 'ask', 'auto']);
  });

  it('the policy says whether a person can answer, so the model’s per-turn text matches the host: yes where it is interactive, no where it is not', () => {
    for (const interactive of [true, false]) {
      const { session, policies } = fakeSession();
      const env = makeChatModeEnv({
        commandPaths: undefined,
        reviewer: undefined,
        instructionFloor: undefined,
        session,
        tools: BUILTIN_TOOLS,
        workspaceDir: workspace,
        prompt,
        autoAcceptance: acceptanceStub().acceptance,
        interactive,
      });
      applyChatMode(env, 'auto');
      expect(policies[0]?.canAnswer, `interactive ${String(interactive)}`).toBe(interactive);
    }
  });
});
