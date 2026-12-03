/**
 * What a withdrawn acceptance of `auto`'s risks does to a policy that is already running ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
 * §3): the record is read again on every decision (it may be withdrawn in another chat or process), a call that is being decided when it is
 * withdrawn is decided again as `ask` (a remembered command included, an answer the person gave at a card never), the host is told when a
 * decision finds `auto` gone, and a policy built without the acceptance never becomes `auto` by itself.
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
import type { ApprovalDecisionRecord, ChatMode } from '@relavium/shared';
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
    const onAutoLost = vi.fn<() => void>();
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
      onAutoLost,
    });
    applyChatMode(env, 'auto');
    const release = () => {
      gate.resolve(ACTIVE);
      grantsGate.resolve(undefined);
    };
    return { stub, prompt, entered, log, onAutoLost, release, confirm: confirmOf(policies[0]) };
  }

  it.each(windows)(
    'is still approved on its own when the record stands after $waitsFor (the control)',
    async ({ waitsFor }) => {
      const { prompt, log, onAutoLost, release, confirm } = rig(waitsFor);
      const decided = confirm(command());
      release();
      const decision = await decided;
      expect(decision).toMatchObject({
        outcome: 'approve',
        commandDisposition: { kind: 'require' },
      });
      expect(prompt).not.toHaveBeenCalled();
      expect(
        onAutoLost,
        'a call that was accepted all the way never tells the host',
      ).not.toHaveBeenCalled();
      expect(log.mock.calls.map(([entry]) => [entry.mode, entry.scope, entry.answer])).toEqual([
        ['auto', 'auto_pass', 'approve'],
      ]);
    },
  );

  it.each(windows)(
    'is not approved on its own when the record is withdrawn while it waits for $waitsFor: it is decided again as `ask`, with a card',
    async ({ waitsFor }) => {
      const { stub, prompt, entered, log, onAutoLost, release, confirm } = rig(waitsFor);
      const decided = confirm(command());
      await vi.waitFor(() => expect(entered, 'the decision is waiting').toHaveBeenCalledTimes(1));
      expect(onAutoLost, 'nothing was lost yet').not.toHaveBeenCalled();
      // The person withdraws in another process while it waits.
      stub.set(undefined);
      release();
      const decision = await decided;
      expect(
        onAutoLost,
        'the host is told, once, when the re-check finds it gone',
      ).toHaveBeenCalledTimes(1);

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

/** A policy over the withdrawal rig's pieces: `mode` applied against `stub`, with whatever else the test hands the environment. */
function policyIn(
  mode: ChatMode,
  options: {
    readonly stub: ReturnType<typeof acceptanceStub>;
    readonly prompt: ApprovalPrompt;
    readonly onAutoLost?: () => void;
    readonly commandGrants?: CommandGrantsPort;
    readonly decisionLog?: (record: ApprovalDecisionRecord) => void;
    readonly workspaceDir: string;
  },
) {
  const policies: (SessionTurnPolicy | undefined)[] = [];
  const env = makeChatModeEnv({
    session: { setTurnPolicy: (policy) => policies.push(policy) },
    tools: BUILTIN_TOOLS,
    workspaceDir: options.workspaceDir,
    prompt: options.prompt,
    commandPaths: undefined,
    instructionFloor: undefined,
    autoAcceptance: options.stub.acceptance,
    ...(options.onAutoLost === undefined ? {} : { onAutoLost: options.onAutoLost }),
    ...(options.commandGrants === undefined ? {} : { commandGrants: options.commandGrants }),
    ...(options.decisionLog === undefined
      ? {}
      : { decisionLog: { enqueue: options.decisionLog, turnIndex: () => 1 } }),
  });
  applyChatMode(env, mode);
  return confirmOf(policies[0]);
}

describe('a remembered command that is being decided when the record is withdrawn', () => {
  /** A fresh remembered grant whose preparation the test holds open: the decision is parked there, past nothing that asks the person. */
  function rememberedRig() {
    const stub = acceptanceStub();
    const prompt = refusingPrompt();
    const hold = deferred<undefined>();
    const entered = vi.fn<() => void>();
    const log = vi.fn<(record: ApprovalDecisionRecord) => void>();
    const onAutoLost = vi.fn<() => void>();
    const commandGrants: CommandGrantsPort = {
      matches: () => true,
      standing: () => 'fresh',
      prepare: () => {
        entered();
        return hold.promise;
      },
    };
    const confirm = policyIn('auto', {
      stub,
      prompt,
      onAutoLost,
      commandGrants,
      decisionLog: log,
      workspaceDir: workspace,
    });
    return { stub, prompt, entered, log, onAutoLost, hold, confirm };
  }
  const answers = (log: ReturnType<typeof rememberedRig>['log']) =>
    log.mock.calls.map(([entry]) => [entry.mode, entry.scope, entry.answer]);

  it('is still run without a card when the record stands after the wait (the control)', async () => {
    const { prompt, entered, log, onAutoLost, hold, confirm } = rememberedRig();
    const decided = confirm(command());
    await vi.waitFor(() => expect(entered).toHaveBeenCalledTimes(1));
    hold.resolve(undefined);
    expect((await decided).outcome).toBe('approve');
    expect(prompt).not.toHaveBeenCalled();
    expect(onAutoLost).not.toHaveBeenCalled();
    expect(answers(log)).toEqual([['auto', 'remember', 'approve']]);
  });

  it('is not run without a card when the record is withdrawn while its grants are being prepared: it is decided again as `ask`, with a card', async () => {
    const { stub, prompt, entered, log, onAutoLost, hold, confirm } = rememberedRig();
    const decided = confirm(command());
    await vi.waitFor(() => expect(entered).toHaveBeenCalledTimes(1));
    stub.set(undefined); // withdrawn in another process while the decision waits
    hold.resolve(undefined);
    const decision = await decided;

    expect(prompt, 'a card was raised for the remembered command').toHaveBeenCalledTimes(1);
    expect(decision.outcome).toBe('reject');
    expect(onAutoLost).toHaveBeenCalledTimes(1);
    // What is measured is what happened: one decision, made in `ask`, answered by the person.
    expect(answers(log)).toEqual([['ask', 'once', 'reject']]);
  });
});

describe('an answer the person gave at a card while the record is withdrawn', () => {
  /** What `auto` still asks about: a command no grant or confinement covers, and a structural write to a protected path. */
  const cards = [
    { what: 'a command that needs a card', request: command },
    {
      what: 'a protected path',
      request: (): ToolApprovalRequest => ({
        toolId: 'make_directory',
        action: 'fs_write',
        preview: { path: '.git/hooks' },
        unredactedPreview: { path: '.git/hooks' },
      }),
    },
  ] as const;

  it.each(cards)(
    'stands for $what: allowed once while the card was open, it is approved once and not asked a second time',
    async ({ request }) => {
      const stub = acceptanceStub();
      const log = vi.fn<(record: ApprovalDecisionRecord) => void>();
      // The person withdraws elsewhere while the card is open, then allows it. The card was shown (`onShown`), so the answer is theirs.
      const prompt = vi.fn<ApprovalPrompt>(
        async (_request, _cacheable, _signal, _live, _facts, presentation) => {
          presentation?.onShown();
          stub.set(undefined);
          await Promise.resolve();
          return { outcome: 'approve', scope: 'once' };
        },
      );
      const confirm = policyIn('auto', {
        stub,
        prompt,
        decisionLog: log,
        workspaceDir: workspace,
      });

      const decision = await confirm(request());

      expect(decision.outcome).toBe('approve');
      expect(prompt, 'the answer stands: the call was not asked about again').toHaveBeenCalledTimes(
        1,
      );
      expect(log.mock.calls.map(([entry]) => [entry.mode, entry.answer])).toEqual([
        ['auto', 'approve'],
      ]);
    },
  );
});

describe('the host is told when a decision finds `auto` gone', () => {
  function lostRig(mode: ChatMode) {
    const stub = acceptanceStub();
    const prompt = refusingPrompt();
    const onAutoLost = vi.fn<() => void>();
    const confirm = policyIn(mode, { stub, prompt, onAutoLost, workspaceDir: workspace });
    return { stub, prompt, onAutoLost, confirm };
  }

  it('is told before the person is asked, and once, when the first look at the record finds it gone', async () => {
    const { stub, prompt, onAutoLost, confirm } = lostRig('auto');
    stub.set(undefined);

    expect((await confirm(write())).outcome).toBe('reject');

    expect(onAutoLost).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(
      onAutoLost.mock.invocationCallOrder[0] ?? Infinity,
      'the chat leaves `auto` before the card is drawn',
    ).toBeLessThan(prompt.mock.invocationCallOrder[0] ?? 0);
  });

  it('is never told while the record stands, however many writes `auto` approves', async () => {
    const { prompt, onAutoLost, confirm } = lostRig('auto');
    for (let call = 0; call < 3; call += 1)
      expect(await confirm(write())).toEqual({ outcome: 'approve' });
    expect(prompt).not.toHaveBeenCalled();
    expect(onAutoLost).not.toHaveBeenCalled();
  });

  it.each(['ask', 'accept-edits', 'plan'] as const)(
    'is never told by a policy built for `%s`, withdrawn or not: it has no `auto` to lose',
    async (mode) => {
      const { stub, onAutoLost, confirm } = lostRig(mode);
      stub.set(undefined);
      await confirm(write());
      await confirm(command());
      expect(onAutoLost).not.toHaveBeenCalled();
    },
  );
});
