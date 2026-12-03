import type { ToolApprovalLiveContext, ToolApprovalRequest } from '@relavium/core';
import { describe, expect, it, vi } from 'vitest';

import {
  ApprovalCache,
  buildTurnPolicy,
  nonInteractiveApprovalPrompt,
  type ApprovalAnswer,
  type ApprovalPrompt,
} from './chat-mode.js';
import type { ChatMode } from '@relavium/shared';
import type { CommandCardFacts } from './command-facts.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

/**
 * ADR-0118 §1's table for commands, row by row, through the real mode policy: what each mode does with a command that the allowlist
 * admitted, that was approved earlier this session, and with anything else. Nothing is remembered across sessions (ADR-0174).
 */
function command(argv: readonly string[], commandAdmitted: boolean): ToolApprovalRequest {
  return {
    toolId: 'run_command',
    action: 'process',
    preview: { command: argv.join(' ') },
    unredactedPreview: { command: argv.join(' ') },
    argv,
    commandAdmitted,
  };
}

interface Rig {
  readonly confirm: NonNullable<ReturnType<typeof buildTurnPolicy>['confirm']>;
  readonly prompt: ReturnType<typeof vi.fn>;
  readonly cache: ApprovalCache;
  readonly asked: () => number;
  readonly lastCacheable: () => boolean | undefined;
  readonly facts: () => CommandCardFacts | undefined;
}

function rig(
  mode: ChatMode,
  options: {
    readonly answer?: ApprovalAnswer;
    readonly sessionGrants?: boolean;
    readonly canAsk?: boolean;
    readonly notify?: (message: string) => void;
  } = {},
): Rig {
  const cache = new ApprovalCache();
  let cacheable: boolean | undefined;
  const prompt = vi.fn<ApprovalPrompt>((_request, isCacheable) => {
    cacheable = isCacheable;
    return Promise.resolve(options.answer ?? { outcome: 'approve', scope: 'once' });
  });
  const policy = buildTurnPolicy(mode, {
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    decisionLog: undefined,
    governed: new Set(['run_command']),
    prompt: options.canAsk === false ? nonInteractiveApprovalPrompt('here') : prompt,
    cache,
    ...(options.sessionGrants === undefined ? {} : { commandSessionGrants: options.sessionGrants }),
    ...(options.canAsk === undefined ? {} : { canAsk: options.canAsk }),
    ...(options.notify === undefined ? {} : { notify: options.notify }),
  });
  if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
  return {
    confirm: policy.confirm,
    prompt,
    cache,
    asked: () => prompt.mock.calls.length,
    lastCacheable: () => cacheable,
    facts: () => prompt.mock.calls.at(-1)?.[4],
  };
}

const LS = ['ls', '-la'] as const;
/** A verify command (class C1: a trusted program, operands admitted): what the live verify kind lets through. */
const VERIFY: ToolApprovalRequest = {
  ...command(['pnpm', 'test'], false),
  preparedCommand: { cwd: '/workspace', executableTrusted: true, operands: 'admitted' },
};

describe('ask and accept-edits keep asking for a command, however pre-approved (ADR-0118 §1)', () => {
  it.each<ChatMode>(['ask', 'accept-edits'])(
    '%s: an allowlisted command still shows a card',
    async (mode) => {
      const r = rig(mode);
      expect(await r.confirm(command(LS, true), undefined, undefined)).toEqual({
        outcome: 'approve',
      });
      expect(r.asked(), 'an allowlist removes the unknown, not the person’s per-call consent').toBe(
        1,
      );
    },
  );

  it.each<ChatMode>(['ask', 'accept-edits'])(
    '%s: anything else shows a card, and a rejection is final for the call',
    async (mode) => {
      const r = rig(mode, { answer: { outcome: 'reject', reason: 'no' } });
      expect(await r.confirm(command(LS, false), undefined, undefined)).toEqual({
        outcome: 'reject',
        reason: 'no',
      });
      expect(r.asked()).toBe(1);
    },
  );

  it.each<ChatMode>(['ask', 'accept-edits'])(
    '%s: an exact argv approved earlier this session runs without a card',
    async (mode) => {
      const r = rig(mode);
      r.cache.rememberAlwaysCommand(LS);
      expect(await r.confirm(command(LS, false), undefined, undefined)).toEqual({
        outcome: 'approve',
      });
      expect(r.asked()).toBe(0);
      // ...and only that argv: another command, even a longer one, still asks.
      await r.confirm(command(['ls', '-la', '/'], false), undefined, undefined);
      expect(r.asked()).toBe(1);
    },
  );
});

describe('plan refuses a command with the mode’s fixed text, which returns to the model (ADR-0117)', () => {
  it('whatever its standing', async () => {
    const r = rig('plan');
    for (const admitted of [true, false]) {
      expect(await r.confirm(command(LS, admitted), undefined, undefined)).toEqual({
        outcome: 'reject',
        denialClass: 'mode',
        reason: 'plan mode is read-only',
      });
    }
    expect(r.asked()).toBe(0);
  });
});

describe('auto acts on its own: a command asks only at a hard stop, a protected path or an instruction file (ADR-0174)', () => {
  it.each([true, false])(
    'an ordinary command runs with no card, whether the repository lists it (%s) or not',
    async (admitted) => {
      const r = rig('auto');
      expect(await r.confirm(command(LS, admitted), undefined, undefined)).toEqual({
        outcome: 'approve',
      });
      expect(r.asked()).toBe(0);
    },
  );

  it('runs a command of every class without a card: a verify, a file operation and a command that always asks elsewhere', async () => {
    const r = rig('auto');
    for (const argv of [
      ['pnpm', 'test'],
      ['rm', 'src/a.ts'],
      ['npm', 'install', 'x'],
      ['curl', 'https://example.com'],
    ])
      expect(await r.confirm(command(argv, false), undefined, undefined)).toEqual({
        outcome: 'approve',
      });
    expect(r.asked()).toBe(0);
  });

  it('consults no session answer: a hard stop asks even for a command the person approved for the session', async () => {
    const r = rig('auto');
    r.cache.rememberAlwaysCommand(['fly', 'deploy']);
    await r.confirm(command(['fly', 'deploy'], false), undefined, undefined);
    expect(r.asked()).toBe(1);
  });

  it('a hard-stop card offers Once only: a Session answer is floored to Once and the same command asks again', async () => {
    const r = rig('auto', { answer: { outcome: 'approve', scope: 'always' }, sessionGrants: true });
    const stop = command(['fly', 'deploy'], false);
    const decision = await r.confirm(stop, undefined, undefined);
    expect(r.asked()).toBe(1);
    expect(r.facts()?.offers).toEqual({ session: false });
    expect(r.lastCacheable()).toBe(false);
    if (decision.outcome !== 'approve') throw new Error('expected an approval');
    decision.onDispatchSucceeded?.();
    await r.confirm(stop, undefined, undefined);
    expect(r.asked(), 'nothing was remembered').toBe(2);
  });

  it('a rejection at a hard-stop card refuses the command', async () => {
    const r = rig('auto', { answer: { outcome: 'reject' } });
    expect(await r.confirm(command(['sudo', 'ls'], false), undefined, undefined)).toEqual({
      outcome: 'reject',
    });
    expect(r.asked()).toBe(1);
  });

  describe('after the session approved a file write', () => {
    const WRITE: ToolApprovalRequest = {
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: 'package.json' },
    };

    it('a session approval is not affected by a write: the person gave it knowingly', async () => {
      const r = rig('auto');
      r.cache.rememberAlwaysCommand(LS);
      await r.confirm(WRITE, undefined, undefined);
      await r.confirm(command(LS, false), undefined, undefined);
      expect(r.asked()).toBe(0);
    });

    it('a write that was approved pauses the verify kind, and a refused write or a plan-mode refusal does not', async () => {
      const withLiveKind = (mode: ChatMode, options: Parameters<typeof rig>[1] = {}) => {
        const r = rig(mode, options);
        r.cache.allowVerify(r.cache.writeEpoch);
        expect(r.cache.verifyKind(), `${mode}: the control, live before the write`).toBe('live');
        return r;
      };
      const approved = withLiveKind('auto');
      await approved.confirm(WRITE, undefined, undefined);
      expect(approved.cache.verifyKind()).toBe('paused');
      const refused = withLiveKind('ask', { answer: { outcome: 'reject' } });
      await refused.confirm(WRITE, undefined, undefined);
      expect(refused.cache.verifyKind()).toBe('live');
      const plan = withLiveKind('plan');
      await plan.confirm(WRITE, undefined, undefined);
      expect(plan.cache.verifyKind()).toBe('live');
    });
  });

  it.each([false, true])(
    'a command request that does not carry its argv asks, even with commandAdmitted %s: it cannot be judged pre-approved',
    async (admitted) => {
      const r = rig('auto');
      const request: ToolApprovalRequest = {
        toolId: 'run_command',
        action: 'process',
        preview: { command: 'rm -rf x' },
        commandAdmitted: admitted,
      };
      await r.confirm(request, undefined, undefined);
      expect(r.asked()).toBe(1);
    },
  );

  it('a non-command governed action keeps auto’s old rule: it is approved', async () => {
    const r = rig('auto');
    const request: ToolApprovalRequest = {
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: 'x.txt' },
    };
    expect(await r.confirm(request, undefined, undefined)).toEqual({ outcome: 'approve' });
  });
});

describe('the session cache is keyed by the exact argv, never by tool id (ADR-0118 §2)', () => {
  it('an “always” answer approves that argv only, and never the tool', async () => {
    const r = rig('ask', { answer: { outcome: 'approve', scope: 'always' }, sessionGrants: true });
    const decision = await r.confirm(command(['cat', 'a b'], false), undefined, undefined);
    expect(r.lastCacheable()).toBe(true);
    expect(decision.outcome).toBe('approve');
    // Not remembered until the dispatch SUCCEEDED (the engine calls this after a real, successful, non-replay call).
    expect(r.cache.isAlwaysCommand(['cat', 'a b'])).toBe(false);
    if (decision.outcome === 'approve') decision.onDispatchSucceeded?.();
    expect(r.cache.isAlwaysCommand(['cat', 'a b'])).toBe(true);
    expect(r.cache.isAlwaysCommand(['cat', 'a', 'b']), 'one argument with a space is not two').toBe(
      false,
    );
    expect(r.cache.isAlwaysCommand(['cat']), 'nor a prefix').toBe(false);
    expect(r.cache.isAlways('run_command'), 'and the TOOL is never approved for the session').toBe(
      false,
    );
  });

  it('while the command card does not word “this exact command”, no session answer is offered or kept', async () => {
    const r = rig('ask', { answer: { outcome: 'approve', scope: 'always' } }); // commandSessionGrants off
    const decision = await r.confirm(command(LS, false), undefined, undefined);
    expect(r.lastCacheable()).toBe(false);
    expect(decision.outcome).toBe('approve');
    if (decision.outcome === 'approve') decision.onDispatchSucceeded?.();
    expect(r.cache.isAlwaysCommand(LS)).toBe(false);
  });

  it('a delivered saved result is never remembered for the session', async () => {
    const r = rig('ask', { answer: { outcome: 'approve', scope: 'always' }, sessionGrants: true });
    const live = {
      callId: 'c',
      preview: { kind: 'saved-result' },
    } as unknown as ToolApprovalLiveContext;
    await r.confirm(command(LS, false), undefined, live);
    expect(r.lastCacheable()).toBe(false);
  });

  it('a command card never offers a session answer over a preview that shows nothing (all redaction markers)', async () => {
    const r = rig('ask', { sessionGrants: true });
    await r.confirm(
      {
        toolId: 'run_command',
        action: 'process',
        preview: { command: '[redacted]' },
        unredactedPreview: { command: 'secret-token' },
        argv: ['secret-token'],
        commandAdmitted: false,
      },
      undefined,
      undefined,
    );
    expect(r.lastCacheable()).toBe(false);
    await r.confirm(command(LS, false), undefined, undefined);
    expect(r.lastCacheable(), 'a readable preview is offered it').toBe(true);
  });

  it('a process request with no argv (hand-built) is asked, and remembered by nothing', async () => {
    const r = rig('ask', { answer: { outcome: 'approve', scope: 'always' }, sessionGrants: true });
    const request: ToolApprovalRequest = {
      toolId: 'run_command',
      action: 'process',
      preview: { command: 'ls' },
    };
    const decision = await r.confirm(request, undefined, undefined);
    expect(decision.outcome).toBe('approve');
    if (decision.outcome === 'approve') decision.onDispatchSucceeded?.();
    expect(r.cache.isAlways('run_command')).toBe(false);
  });
});

describe('with no one to ask, nothing runs without a card, in any mode (ADR-0118 §1, headless)', () => {
  it.each<ChatMode>(['ask', 'accept-edits', 'auto'])(
    '%s degrades to a refusal that says it is unavailable',
    async (mode) => {
      const r = rig(mode, { canAsk: false });
      const decision = await r.confirm(command(LS, true), undefined, undefined);
      expect(decision).toMatchObject({ outcome: 'reject', denialClass: 'unavailable' });
    },
  );

  it.each<ChatMode>(['ask', 'accept-edits', 'auto'])(
    '%s: an exact argv approved earlier and a live verify kind are not an answer when no one can be asked',
    async (mode) => {
      const approveEarlier = (r: Rig): void => {
        r.cache.rememberAlwaysCommand(LS);
        r.cache.allowVerify(r.cache.writeEpoch);
        expect(r.cache.verifyKind(), `${mode}: the verify kind is live`).toBe('live');
      };
      // The control: the same approvals, with someone to ask, run both commands without a card.
      const attended = rig(mode);
      approveEarlier(attended);
      expect(await attended.confirm(command(LS, false), undefined, undefined)).toEqual({
        outcome: 'approve',
      });
      expect(await attended.confirm(VERIFY, undefined, undefined)).toEqual({ outcome: 'approve' });
      expect(attended.asked(), 'the approvals stand in for the card when it can be shown').toBe(0);

      // With no one to ask, `buildTurnPolicy` hands the three modes the same `ask` policy (the headless rig's prompt refuses on its own,
      // so the card is never the thing under test): the loop pins that no mode keeps an approval alive past that.
      const headless = rig(mode, { canAsk: false });
      approveEarlier(headless);
      for (const request of [command(LS, false), VERIFY]) {
        expect(await headless.confirm(request, undefined, undefined)).toMatchObject({
          outcome: 'reject',
          denialClass: 'unavailable',
        });
      }
    },
  );
});

describe('the command card: facts and offers (ADR-0118 §1)', () => {
  const PROJECT = '/work/project';

  /** A rig whose prompt records the facts it was given and answers as told. */
  function cardRig(options: {
    readonly mode?: ChatMode;
    readonly answer: ApprovalAnswer;
    readonly sessionGrants?: boolean;
  }) {
    const cache = new ApprovalCache();
    const prompt = vi.fn<ApprovalPrompt>(() => Promise.resolve(options.answer));
    const policy = buildTurnPolicy(options.mode ?? 'ask', {
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      governed: new Set(['run_command']),
      prompt,
      cache,
      commandSessionGrants: options.sessionGrants ?? true,
      commandCwd: PROJECT,
    });
    if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
    return { confirm: policy.confirm, prompt, cache };
  }
  const asked = (r: ReturnType<typeof cardRig>) => r.prompt.mock.calls[0]?.[4];
  const ONCE: ApprovalAnswer = { outcome: 'approve', scope: 'once' };

  it('gives the card its facts: standing, directory, and the answers it may offer', async () => {
    const r = cardRig({ answer: ONCE });
    await r.confirm(command(['npm', 'test'], false), undefined, undefined);
    expect(asked(r)).toEqual({
      commandClass: 'C2',
      standing: 'not-pre-approved',
      runsCode: false,
      protectedPath: false,
      cwd: PROJECT,
      offers: { session: true },
    });
    expect(r.prompt.mock.calls[0]?.[1], 'the cacheable flag is the session offer').toBe(true);
  });

  it.each([
    [{ commandAdmitted: true }, 'allowlisted'],
    [{ commandAdmitted: false }, 'not-pre-approved'],
  ] as const)('says %j as the standing %s', async (change, standing) => {
    const r = cardRig({ answer: ONCE });
    await r.confirm(command(['npm', 'test'], change.commandAdmitted), undefined, undefined);
    expect(asked(r)?.standing).toBe(standing);
  });

  it.each<ChatMode>(['ask', 'accept-edits'])(
    '%s: the card offers Session for an ordinary command and the verify kind for a test command, and no other answer',
    async (mode) => {
      const ordinary = cardRig({ mode, answer: ONCE });
      await ordinary.confirm(command(['npm', 'run', 'deploy'], false), undefined, undefined);
      expect(Object.keys(asked(ordinary)?.offers ?? {})).toEqual(['session']);
      expect(asked(ordinary)?.offers.session).toBe(true);

      const verify = cardRig({ mode, answer: ONCE });
      await verify.confirm(
        {
          ...command(['pnpm', 'test'], false),
          preparedCommand: { cwd: PROJECT, executableTrusted: true, operands: 'admitted' },
        },
        undefined,
        undefined,
      );
      expect(asked(verify)?.offers).toEqual({ session: false, kind: 'verify' });
    },
  );

  it('a Session answer to a card that did not offer it is Once: a protected path is answered once only', async () => {
    const r = cardRig({ answer: { outcome: 'approve', scope: 'always' } });
    const decision = await r.confirm(command(['cat', '.env'], false), undefined, undefined);
    expect(asked(r)?.protectedPath).toBe(true);
    expect(asked(r)?.offers).toEqual({ session: false });
    if (decision.outcome === 'approve') decision.onDispatchSucceeded?.();
    expect(r.cache.isAlwaysCommand(['cat', '.env'])).toBe(false);
  });

  it('a code carrier is answered Once only, and says so', async () => {
    const r = cardRig({ answer: { outcome: 'approve', scope: 'always' } });
    const decision = await r.confirm(
      command(['env', 'FOO=1', 'make'], false),
      undefined,
      undefined,
    );
    expect(asked(r)?.runsCode).toBe(true);
    expect(asked(r)?.offers).toEqual({ session: false });
    if (decision.outcome === 'approve') decision.onDispatchSucceeded?.();
    expect(r.cache.isAlwaysCommand(['env', 'FOO=1', 'make'])).toBe(false);
  });

  it('a denial is a denial: nothing is approved for the session', async () => {
    const r = cardRig({ answer: { outcome: 'reject', reason: 'no' } });
    expect(await r.confirm(command(['npm', 'test'], false), undefined, undefined)).toEqual({
      outcome: 'reject',
      reason: 'no',
    });
    expect(r.cache.isAlwaysCommand(['npm', 'test'])).toBe(false);
  });

  it('with the session offer off the card offers neither Session nor anything else', async () => {
    const r = cardRig({ answer: ONCE, sessionGrants: false });
    await r.confirm(command(['npm', 'test'], false), undefined, undefined);
    expect(asked(r)?.offers).toEqual({ session: false });
  });

  it('auto asks only at a hard stop, and that card offers Once only whatever the host offers', async () => {
    const r = cardRig({ mode: 'auto', answer: ONCE });
    await r.confirm(command(['npm', 'test'], false), undefined, undefined);
    expect(r.prompt, 'an ordinary command runs').not.toHaveBeenCalled();
    await r.confirm(command(['git', 'push', '--force'], false), undefined, undefined);
    expect(r.prompt).toHaveBeenCalledOnce();
    expect(asked(r)).toMatchObject({ standing: 'not-pre-approved', offers: { session: false } });
    expect(r.prompt.mock.calls[0]?.[5]?.why).toBe('stop_remote');
  });

  it.each([
    [['sudo', 'ls'], 'stop_privilege'],
    [['git', 'push', '--force'], 'stop_remote'],
    [['rm', '-rf', '/etc/x'], 'stop_outside'],
    [['git', 'reset', '--hard'], 'stop_discard'],
    [['sudo', 'cat', '.env'], 'protected_path'],
  ] as const)('%j is asked because %s, in every mode', async (argv, why) => {
    for (const mode of ['ask', 'accept-edits', 'auto'] as const) {
      const r = cardRig({ mode, answer: ONCE });
      await r.confirm(command(argv, false), undefined, undefined);
      expect(r.prompt.mock.calls[0]?.[5]?.why, mode).toBe(why);
    }
  });
});

describe('the command card hook: what reaches the prompt', () => {
  function make(answer: ApprovalAnswer) {
    const cache = new ApprovalCache();
    const prompt = vi.fn<ApprovalPrompt>(() => Promise.resolve(answer));
    const policy = buildTurnPolicy('ask', {
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      governed: new Set(['run_command']),
      prompt,
      cache,
      commandSessionGrants: true,
      commandCwd: '/work/project',
    });
    if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
    return { confirm: policy.confirm, prompt, cache };
  }

  it('hands the prompt the abort signal and the live preview it was given', async () => {
    const r = make({ outcome: 'approve', scope: 'once' });
    const controller = new AbortController();
    const live = {
      callId: 'c',
      preview: { kind: 'operation', target: 'npm test', fields: [] },
    } as const;
    await r.confirm(command(['npm', 'test'], false), controller.signal, live);
    expect(r.prompt.mock.calls[0]?.[2]).toBe(controller.signal);
    expect(r.prompt.mock.calls[0]?.[3]).toBe(live);
  });

  it('no session answer is offered over a preview that shows nothing, or a delivered saved result', async () => {
    const blank = make({ outcome: 'approve', scope: 'always' });
    await blank.confirm(
      {
        toolId: 'run_command',
        action: 'process',
        preview: { command: '[redacted]' },
        argv: ['x'],
        commandAdmitted: false,
      },
      undefined,
      undefined,
    );
    expect(blank.prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
    const saved = make({ outcome: 'approve', scope: 'always' });
    await saved.confirm(command(['npm', 'test'], false), undefined, {
      callId: 'c',
      preview: { kind: 'saved-result', fields: [] },
    });
    expect(saved.prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
  });
});

describe('a session approval and the protected path of the directory this chat runs in (PR #101 review)', () => {
  const WRITE: ToolApprovalRequest = {
    toolId: 'write_file',
    action: 'fs_write',
    preview: { path: 'a.txt' },
    unredactedPreview: { path: 'a.txt' },
  };

  function build(mode: ChatMode, cwd: string) {
    const cache = new ApprovalCache();
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'once' }),
    );
    const policy = buildTurnPolicy(mode, {
      autoAccepted: () => true,
      commandPaths: undefined,
      reviewer: undefined,
      commandProject: TEST_COMMAND_PROJECT,
      instructionFloor: undefined,
      decisionLog: undefined,
      governed: new Set(['run_command', 'fs_write']),
      prompt,
      cache,
      commandSessionGrants: true,
      commandCwd: cwd,
    });
    if (policy.confirm === undefined) throw new Error('a policy always has a confirm hook');
    return { confirm: policy.confirm, prompt, cache };
  }

  it('an approval does not run an argument that reaches a protected path from the directory this chat runs in: `cat id_rsa` from ~/.ssh asks', async () => {
    const argv = ['cat', 'id_rsa'];
    const fromSsh = build('auto', '/home/u/.ssh');
    fromSsh.cache.rememberAlwaysCommand(argv);
    await fromSsh.confirm(command(argv, false), undefined, undefined);
    expect(fromSsh.prompt).toHaveBeenCalledTimes(1);
    const fromProject = build('auto', '/home/u/project');
    fromProject.cache.rememberAlwaysCommand(argv);
    expect(await fromProject.confirm(command(argv, false), undefined, undefined)).toEqual({
      outcome: 'approve',
    });
    expect(fromProject.prompt).not.toHaveBeenCalled();
  });

  it('a command approved on a card is not a file write: it pauses nothing, and an approved write does', async () => {
    const inAsk = build('ask', '/work/project');
    inAsk.cache.allowVerify(inAsk.cache.writeEpoch);
    await inAsk.confirm(command(['npm', 'test'], false), undefined, undefined);
    expect(inAsk.cache.verifyKind(), 'a command is not a write').toBe('live');
    await inAsk.confirm(WRITE, undefined, undefined);
    expect(inAsk.cache.verifyKind(), 'a card-approved write in ask counts').toBe('paused');
    expect(inAsk.prompt).toHaveBeenCalledTimes(2);

    const edits = build('accept-edits', '/work/project');
    edits.cache.allowVerify(edits.cache.writeEpoch);
    await edits.confirm(WRITE, undefined, undefined);
    expect(edits.cache.verifyKind(), 'an accept-edits write counts').toBe('paused');
    expect(edits.prompt).not.toHaveBeenCalled();
  });
});

describe('a file moved, created or deleted pauses the verify kind once it happened (ADR-0154)', () => {
  const structural = (toolId: string): ToolApprovalRequest => ({
    toolId,
    action: 'fs_write',
    preview: { path: 'a.txt' },
    coverage: { state: 'covered' },
  });
  const MODES: readonly ChatMode[] = ['ask', 'accept-edits', 'auto'];
  const CHANGES = ['move_file', 'make_directory', 'delete_file'] as const;

  it.each(MODES.flatMap((mode) => CHANGES.map((toolId) => ({ mode, toolId }))))(
    '$mode, $toolId: the approval carries the hook that pauses it, and the hook says so once',
    async ({ mode, toolId }) => {
      const notices: string[] = [];
      const r = rig(mode, { notify: (message) => notices.push(message) });
      r.cache.allowVerify(r.cache.writeEpoch);
      expect(r.cache.verifyKind(), 'the control: live before the change').toBe('live');

      const decision = await r.confirm(structural(toolId), undefined, undefined);
      if (decision.outcome !== 'approve') throw new Error('the structural change was not approved');
      const onMutation = decision.onMutation;
      if (onMutation === undefined) throw new Error('the approval carries no hook for the change');
      expect(r.cache.verifyKind(), 'approving is not the change: nothing is paused yet').toBe(
        'live',
      );
      expect(notices).toEqual([]);

      onMutation();
      expect(r.cache.verifyKind(), 'the change happened: the kind is paused').toBe('paused');
      onMutation();
      expect(
        notices,
        'said once, however often the engine reports it, and not where nothing asks',
      ).toEqual(
        mode === 'auto' ? [] : ['A file was written: verify commands ask again in this chat.'],
      );
      // The next verify command asks, as it does after any file write.
      const askedBefore = r.asked();
      await r.confirm(VERIFY, undefined, undefined);
      expect(r.asked() - askedBefore, 'in auto nothing asks').toBe(mode === 'auto' ? 0 : 1);
    },
  );
});
