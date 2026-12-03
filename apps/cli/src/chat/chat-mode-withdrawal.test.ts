/**
 * What a withdrawn acceptance of `auto`'s risks does to a policy that is already running ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the record is read again on every decision (it may be withdrawn in another chat or process), a call that is being decided when it is
 * withdrawn is decided again as `ask`, and a policy built without the acceptance never becomes `auto` by itself.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BUILTIN_TOOLS,
  type SessionTurnPolicy,
  type ToolApprovalDecision,
  type ToolApprovalRequest,
} from '@relavium/core';
import type { ApprovalDecisionRecord } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConfinementState } from '../engine/tool-host/confinement/state.js';
import { acceptanceStub } from './auto-acceptance.test-support.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import {
  ApprovalCache,
  buildTurnPolicy,
  governedToolIds,
  type ApprovalAnswer,
  type ApprovalPrompt,
  type CommandGrantsPort,
} from './chat-mode.js';

let workspace: string;
beforeEach(() => {
  workspace = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-withdrawal-')));
});
afterEach(() => {
  rmSync(workspace, { recursive: true, force: true });
});

const ACTIVE: ConfinementState = { kind: 'active', mechanism: 'seatbelt', version: '24H232' };

const write = (): ToolApprovalRequest => ({
  toolId: 'write_file',
  action: 'fs_write',
  preview: { path: 'notes.md' },
  unredactedPreview: { path: 'notes.md' },
});

const command = (): ToolApprovalRequest => ({
  toolId: 'run_command',
  action: 'process',
  argv: ['git', 'status'],
  preview: { command: 'git status' },
  preparedCommand: { executableTrusted: true, cwd: '/fixture', operands: 'admitted' },
});

/** A prompt that refuses and counts: a card that was raised is a call that was decided by the person, never by the mode. */
function refusingPrompt() {
  return vi.fn<ApprovalPrompt>(() =>
    Promise.resolve<ApprovalAnswer>({ outcome: 'reject', reason: 'asked' }),
  );
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function confirmOf(policy: SessionTurnPolicy | undefined) {
  const confirm = policy?.confirm;
  if (confirm === undefined) throw new Error('Expected an approval hook.');
  return (request: ToolApprovalRequest): Promise<ToolApprovalDecision> => confirm(request);
}

describe('a policy built while the acceptance stood', () => {
  it('asks about the very next write once the record was withdrawn elsewhere, and acts on its own again when it is accepted again', async () => {
    const stub = acceptanceStub();
    const prompt = refusingPrompt();
    const policies: (SessionTurnPolicy | undefined)[] = [];
    const env = makeChatModeEnv({
      session: { setTurnPolicy: (policy) => policies.push(policy) },
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      instructionFloor: undefined,
      autoAcceptance: stub.acceptance,
    });
    applyChatMode(env, 'auto');
    expect(policies[0]?.hostLabel).toBe('auto');
    const confirm = confirmOf(policies[0]);

    expect(await confirm(write())).toEqual({ outcome: 'approve' });
    expect(prompt).not.toHaveBeenCalled();

    // Another chat (or process) withdrew: this policy was built before, and nothing re-applied it.
    stub.set(undefined);
    expect((await confirm(write())).outcome).toBe('reject');
    expect(
      prompt,
      'the write raised a card instead of being approved on its own',
    ).toHaveBeenCalledTimes(1);

    stub.set(1);
    expect(await confirm(write())).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(1);
  });
});

describe('a command the person remembered', () => {
  it('runs unasked in `auto` while the record stands, and asks again from the next call once it was withdrawn elsewhere', async () => {
    const stub = acceptanceStub();
    const prompt = refusingPrompt();
    const policies: (SessionTurnPolicy | undefined)[] = [];
    const env = makeChatModeEnv({
      session: { setTurnPolicy: (policy) => policies.push(policy) },
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      instructionFloor: undefined,
      autoAcceptance: stub.acceptance,
      commandGrants: { matches: () => true, standing: () => 'fresh' },
    });
    applyChatMode(env, 'auto');
    const confirm = confirmOf(policies[0]);

    expect((await confirm(command())).outcome).toBe('approve');
    expect(
      prompt,
      'the control: a remembered command is not asked about in auto',
    ).not.toHaveBeenCalled();

    stub.set(undefined);
    expect((await confirm(command())).outcome).toBe('reject');
    expect(prompt, 'the same command raised a card').toHaveBeenCalledTimes(1);
  });
});

describe('a call that is being decided when the record is withdrawn', () => {
  /** What the decision waits for: the confinement check of the host, or the preparation of the remembered grants. */
  const windows = [
    { waitsFor: 'the confinement check' },
    { waitsFor: 'the preparation of the remembered grants' },
  ] as const;

  function rig(waitsFor: (typeof windows)[number]['waitsFor']) {
    const stub = acceptanceStub();
    const prompt = refusingPrompt();
    const gate = deferred<ConfinementState>();
    const grantsGate = deferred<undefined>();
    // Counts the times the decision reached the step it then waits for.
    const entered = vi.fn<() => void>();
    const detect = vi.fn(() => {
      if (waitsFor !== 'the confinement check') return Promise.resolve(ACTIVE);
      entered();
      return gate.promise;
    });
    const commandGrants: CommandGrantsPort = {
      matches: () => false,
      prepare: () => {
        if (waitsFor === 'the confinement check') return undefined;
        entered();
        return grantsGate.promise;
      },
    };
    const log = vi.fn<(record: ApprovalDecisionRecord) => void>();
    const policies: (SessionTurnPolicy | undefined)[] = [];
    const env = makeChatModeEnv({
      session: { setTurnPolicy: (policy) => policies.push(policy) },
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt,
      commandPaths: undefined,
      instructionFloor: undefined,
      autoAcceptance: stub.acceptance,
      confinement: { detect, peek: () => ACTIVE },
      commandGrants,
      decisionLog: { enqueue: log, turnIndex: () => 1 },
    });
    applyChatMode(env, 'auto');
    const release = () => {
      gate.resolve(ACTIVE);
      grantsGate.resolve(undefined);
    };
    return { stub, prompt, entered, log, release, confirm: confirmOf(policies[0]) };
  }

  it.each(windows)(
    'is still approved on its own when the record stands after $waitsFor (the control)',
    async ({ waitsFor }) => {
      const { prompt, log, release, confirm } = rig(waitsFor);
      const decided = confirm(command());
      release();
      const decision = await decided;
      expect(decision).toMatchObject({
        outcome: 'approve',
        commandDisposition: { kind: 'require' },
      });
      expect(prompt).not.toHaveBeenCalled();
      expect(log.mock.calls.map(([entry]) => [entry.mode, entry.scope, entry.answer])).toEqual([
        ['auto', 'auto_pass', 'approve'],
      ]);
    },
  );

  it.each(windows)(
    'is not approved on its own when the record is withdrawn while it waits for $waitsFor: it is decided again as `ask`, with a card',
    async ({ waitsFor }) => {
      const { stub, prompt, entered, log, release, confirm } = rig(waitsFor);
      const decided = confirm(command());
      expect(entered, 'the decision is waiting').toHaveBeenCalledTimes(1);
      // The person withdraws in another process while it waits.
      stub.set(undefined);
      release();
      const decision = await decided;

      expect(prompt, 'a card was raised for the command').toHaveBeenCalledTimes(1);
      expect(decision.outcome).toBe('reject');
      expect(decision).not.toHaveProperty('commandDisposition');
      // What is measured is what happened: one decision, made in `ask`, answered by the person.
      expect(log.mock.calls.map(([entry]) => [entry.mode, entry.scope, entry.answer])).toEqual([
        ['ask', 'once', 'reject'],
      ]);
    },
  );
});

describe('a policy built while the acceptance did not stand', () => {
  it('asks about every write for as long as it lives, even when the acceptance arrives afterwards (a new policy is needed)', async () => {
    let accepted = false;
    const prompt = refusingPrompt();
    const policy = buildTurnPolicy('auto', {
      governed: governedToolIds(BUILTIN_TOOLS),
      prompt,
      cache: new ApprovalCache(),
      autoAccepted: () => accepted,
      commandPaths: undefined,
      instructionFloor: undefined,
      decisionLog: undefined,
    });
    const confirm = confirmOf(policy);

    expect((await confirm(write())).outcome).toBe('reject');
    accepted = true;
    expect((await confirm(write())).outcome).toBe('reject');
    expect(prompt, 'both writes raised a card').toHaveBeenCalledTimes(2);

    // The control: the same flag read by a policy built after the acceptance does approve on its own.
    const later = confirmOf(
      buildTurnPolicy('auto', {
        governed: governedToolIds(BUILTIN_TOOLS),
        prompt,
        cache: new ApprovalCache(),
        autoAccepted: () => accepted,
        commandPaths: undefined,
        instructionFloor: undefined,
        decisionLog: undefined,
      }),
    );
    expect(await later(write())).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledTimes(2);
  });
});
