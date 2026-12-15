/**
 * The one non-interactive `auto` (ADR-0174 §3.5): a one-shot `--mode auto` run, admitted by its authority and the acceptance. Each place the code
 * clamps a mode without a person gains exactly this case and no other: `accept-edits` still degrades, an interactive host ignores the marker,
 * and an acceptance that is gone makes it `ask`.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BUILTIN_TOOLS,
  type SessionTurnPolicy,
  type ToolApprovalDecision,
  type ToolApprovalRequest,
} from '@relavium/core';
import type { ChatMode } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { acceptanceStub } from './auto-acceptance.test-support.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import {
  ApprovalCache,
  buildTurnPolicy,
  nonInteractiveApprovalPrompt,
  type ApprovalPrompt,
} from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import type { InstructionWriteFloor } from '../instructions/write-floor.js';
import { StartingModeAuthority, type StartingModePreference } from './starting-mode.js';

const PREFERENCE: StartingModePreference = {
  mode: 'ask',
  source: 'fallback',
  globalMode: 'ask',
  hintShown: true,
};
const GOVERNED = new Set(['run_command', 'write_file']);

function policyFor(
  requested: ChatMode,
  options: {
    readonly canAsk?: boolean;
    readonly unattended?: boolean;
    readonly automaticDelivery?: boolean;
    readonly accepted?: boolean;
    readonly instructionFloor?: InstructionWriteFloor;
  } = {},
): {
  readonly policy: SessionTurnPolicy;
  readonly prompt: ReturnType<typeof vi.fn>;
  /** The acceptance the policy reads at each dispatch: set it to false to withdraw it after the policy was built. */
  readonly acceptance: { current: boolean };
  readonly decisions: ReturnType<typeof vi.fn>;
} {
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const acceptance = { current: options.accepted ?? true };
  const decisions = vi.fn();
  const policy = buildTurnPolicy(requested, {
    autoAccepted: () => acceptance.current,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: options.instructionFloor,
    decisionLog: { enqueue: decisions, turnIndex: () => 1 },
    governed: GOVERNED,
    automaticDelivery: options.automaticDelivery === true,
    prompt: options.canAsk === false ? nonInteractiveApprovalPrompt('here') : prompt,
    cache: new ApprovalCache(),
    isProtectedTarget: (request) => request.preview.path === '.git/config',
    canAsk: options.canAsk ?? true,
    ...(options.unattended === undefined ? {} : { unattendedAuto: options.unattended }),
  });
  return { policy, prompt, acceptance, decisions };
}

const command = (argv: readonly string[]): ToolApprovalRequest => ({
  toolId: 'run_command',
  action: 'process',
  preview: { command: argv.join(' ') },
  unredactedPreview: { command: argv.join(' ') },
  argv,
  commandAdmitted: false,
  preparedCommand: {
    cwd: TEST_COMMAND_PROJECT.workRoot,
    executableTrusted: true,
    operands: 'admitted',
  },
});
const write = (path: string): ToolApprovalRequest => ({
  toolId: 'write_file',
  action: 'fs_write',
  preview: { path },
  unredactedPreview: { path },
});
const decide = (
  policy: SessionTurnPolicy,
  request: ToolApprovalRequest,
): Promise<ToolApprovalDecision> => {
  if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
  return policy.confirm(request, undefined, undefined);
};

describe('buildTurnPolicy with no one to ask, in a one-shot auto run', () => {
  const run = { canAsk: false, unattended: true } as const;

  it.each([true, false])(
    'logs a declined web decision in automatic delivery %s',
    async (automaticDelivery) => {
      const { policy, decisions } = policyFor(automaticDelivery ? 'ask' : 'auto', {
        automaticDelivery,
      });
      const answer = await decide(policy, {
        toolId: 'web_search',
        action: 'egress',
        preview: {},
        unredactedPreview: {},
      });
      expect(answer.outcome).toBe('reject');
      if (answer.outcome === 'reject')
        expect(answer.reason).toContain(automaticDelivery ? 'automatic delivery' : 'Auto');
      expect(decisions).toHaveBeenCalledWith(
        expect.objectContaining({ answer: 'reject', scope: 'once', denialClass: 'mode' }),
      );
      expect(decisions).toHaveBeenCalledOnce();
    },
  );

  it('keeps unrelated automation and omits interactive Web tools', () => {
    const { advertise } = policyFor('auto', run).policy;
    expect(advertise?.('http_request')).toBe(false);
    expect(advertise?.('run_command')).toBe(true);
  });

  it('acts on its own: a command no stop names and an unprotected write pass without asking', async () => {
    const { policy } = policyFor('auto', run);
    expect(await decide(policy, command(['ls', '-la']))).toMatchObject({ outcome: 'approve' });
    expect(await decide(policy, write('src/a.ts'))).toEqual({ outcome: 'approve' });
  });

  it.each([
    [['sudo', 'ls'], 'needs admin rights or wider permissions'],
    [['git', 'push', '--force'], 'changes something outside this machine'],
    [['git', 'reset', '--hard'], 'throws away uncommitted work'],
    [['rm', '/usr/relavium-outside-the-project'], 'changes things outside this project'],
  ])('refuses the stop %j as unavailable, with its words, and asks no one', async (argv, words) => {
    const { policy, prompt } = policyFor('auto', run);
    expect(await decide(policy, command(argv))).toEqual({
      outcome: 'reject',
      reason: words,
      denialClass: 'unavailable',
      unattendedStop: true,
    });
    expect(prompt).not.toHaveBeenCalled();
  });

  it('refuses a write to a protected path as unavailable, with its words', async () => {
    const { policy } = policyFor('auto', run);
    expect(await decide(policy, write('.git/config'))).toEqual({
      outcome: 'reject',
      reason: 'names a secret file',
      denialClass: 'unavailable',
      unattendedStop: true,
    });
  });

  it.each([
    ['a write', write('AGENTS.md')],
    ['a command', command(['sed', '-i', 's/a/b/', 'AGENTS.md'])],
  ])(
    'refuses %s that changes an instruction file as unavailable, with its words',
    async (_name, request) => {
      const floor: InstructionWriteFloor = { namesWrite: () => true, namesCommand: () => true };
      const { policy, prompt } = policyFor('auto', { ...run, instructionFloor: floor });
      expect(await decide(policy, request)).toEqual({
        outcome: 'reject',
        reason: 'changes a file that steers the agent',
        denialClass: 'unavailable',
        unattendedStop: true,
      });
      expect(prompt).not.toHaveBeenCalled();
    },
  );

  it('a reason that is not a stop (the acceptance was withdrawn mid-run) keeps the plain unavailable refusal, with no stop words', async () => {
    const { policy, prompt, acceptance } = policyFor('auto', run);
    acceptance.current = false;
    const decision = await decide(policy, command(['ls', '-la']));
    expect(decision).toMatchObject({ outcome: 'reject', denialClass: 'unavailable' });
    expect(decision).not.toHaveProperty('unattendedStop');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('records what it did as auto: the approved write and the refused stop both carry the mode', async () => {
    const { policy, decisions } = policyFor('auto', run);
    await decide(policy, write('src/a.ts'));
    await decide(policy, command(['sudo', 'ls']));
    expect(decisions).toHaveBeenCalledTimes(2);
    expect(decisions.mock.calls.map(([record]) => (record as { mode: string }).mode)).toEqual([
      'auto',
      'auto',
    ]);
  });

  it('without the acceptance it is ask: the governed tools are hidden and nothing acts on its own', async () => {
    const { policy } = policyFor('auto', { ...run, accepted: false });
    expect(policy.advertise?.('run_command')).toBe(false);
    expect(policy.advertise?.('read_file')).toBe(true);
    expect(await decide(policy, write('src/a.ts'))).toMatchObject({
      outcome: 'reject',
      denialClass: 'unavailable',
    });
  });
});

describe('the same host, where the marker must not apply', () => {
  it.each<ChatMode>(['accept-edits', 'ask', 'plan'])(
    '%s with no one to ask is not widened by the marker: the governed tools stay hidden and a named one is refused',
    async (mode) => {
      const { policy, prompt } = policyFor(mode, { canAsk: false, unattended: true });
      expect(policy.advertise?.('run_command')).toBe(false);
      expect(await decide(policy, write('src/a.ts'))).toMatchObject({ outcome: 'reject' });
      expect(await decide(policy, command(['ls']))).toMatchObject({ outcome: 'reject' });
      expect(prompt).not.toHaveBeenCalled();
    },
  );

  it('auto with no one to ask and no marker is the old clamp: ask, governed tools hidden', async () => {
    const { policy } = policyFor('auto', { canAsk: false });
    expect(policy.advertise?.('write_file')).toBe(false);
    expect(await decide(policy, write('src/a.ts'))).toMatchObject({ outcome: 'reject' });
  });

  it('in ask a command that carries --accept-auto-risks is asked about like any other, and the card shows the flag', async () => {
    const { policy, prompt } = policyFor('ask', { canAsk: true });
    const argv = ['relavium', 'chat', '-p', 'x', '--mode', 'auto', '--accept-auto-risks', '6'];
    await decide(policy, command(argv));
    expect(prompt).toHaveBeenCalledOnce();
    const asked = prompt.mock.calls[0]?.[0] as ToolApprovalRequest | undefined;
    expect(asked?.preview).toMatchObject({ command: argv.join(' ') });
  });

  it('an interactive host with the marker still asks at a stop (the marker adds nothing where a person can answer)', async () => {
    const { policy, prompt } = policyFor('auto', { canAsk: true, unattended: true });
    expect(await decide(policy, command(['sudo', 'ls']))).toEqual({ outcome: 'approve' });
    expect(prompt).toHaveBeenCalledOnce();
  });
});

describe('the host that applies the mode', () => {
  let workspace: string;
  beforeEach(async () => {
    workspace = await realpath(await mkdtemp(join(tmpdir(), 'relavium-unattended-')));
  });
  afterEach(async () => {
    await rm(workspace, { recursive: true, force: true });
  });

  function host(options: { readonly unattended: boolean; readonly accepted?: boolean }) {
    const stub = acceptanceStub();
    stub.set(options.accepted === false ? undefined : 6);
    const authority = new StartingModeAuthority(
      false,
      PREFERENCE,
      stub.acceptance,
      options.unattended,
    );
    const policies: (SessionTurnPolicy | undefined)[] = [];
    const env = makeChatModeEnv({
      interactive: false,
      startingModeAuthority: authority,
      session: { setTurnPolicy: (policy) => policies.push(policy) },
      tools: BUILTIN_TOOLS,
      workspaceDir: workspace,
      prompt: nonInteractiveApprovalPrompt('here'),
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
    });
    return { authority, env, policies };
  }

  it('applies `auto` for a one-shot run, with no one to answer, and the policy is one the authority admits at dispatch', () => {
    const { authority, env, policies } = host({ unattended: true });
    applyChatMode(env, 'auto', authority.explicit('auto'));
    const policy = policies.at(-1);
    expect(policy).toMatchObject({ hostLabel: 'auto', canAnswer: false });
    expect(policy?.advertise?.('http_request')).toBe(false);
    expect(policy?.advertise?.('run_command')).toBe(true);
  });

  it('applies `ask` for a non-interactive host that was not started as a one-shot auto run', () => {
    const { authority, env, policies } = host({ unattended: false });
    applyChatMode(env, 'auto', authority.explicit('auto'));
    expect(policies.at(-1)).toMatchObject({ hostLabel: 'ask', canAnswer: false });
    expect(policies.at(-1)?.advertise?.('run_command')).toBe(false);
  });

  it('applies `ask` for a one-shot run whose acceptance is gone', () => {
    const { authority, env, policies } = host({ unattended: true, accepted: false });
    applyChatMode(env, 'auto', authority.explicit('auto'));
    expect(policies.at(-1)).toMatchObject({ hostLabel: 'ask', canAnswer: false });
  });

  it('never applies accept-edits without a person, marker or not', () => {
    const { authority, env, policies } = host({ unattended: true });
    applyChatMode(env, 'accept-edits', authority.explicit('accept-edits'));
    expect(policies.at(-1)).toMatchObject({ hostLabel: 'ask' });
  });
});

describe('the starting-mode authority of a one-shot run', () => {
  const authority = (interactive: boolean, unattended: boolean) =>
    new StartingModeAuthority(interactive, PREFERENCE, acceptanceStub().acceptance, unattended);

  it('honours `auto` and nothing else when it has no person and was started as a one-shot auto run', () => {
    const one = authority(false, true);
    expect(one.unattendedAuto).toBe(true);
    expect(one.explicit('auto')).toMatchObject({ mode: 'auto', origin: 'explicit' });
    for (const mode of ['accept-edits', 'plan', 'ask'] as const)
      expect(one.explicit(mode).mode).toBe('ask');
  });

  it('an authority that was not started that way keeps the old clamp', () => {
    expect(authority(false, false).explicit('auto').mode).toBe('ask');
    expect(authority(false, false).unattendedAuto).toBe(false);
  });

  it('an interactive authority is never an unattended one', () => {
    expect(authority(true, true).unattendedAuto).toBe(false);
  });

  it('a configured start still resolves to ask without a person', () => {
    expect(authority(false, true).resolve(() => ({ ...PREFERENCE, mode: 'ask' })).mode).toBe('ask');
  });
});
