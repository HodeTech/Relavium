import type { ToolApprovalRequest } from '@relavium/core';
import type { ApprovalDecisionRecord, ChatMode } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import type { InstructionWriteFloor } from '../instructions/write-floor.js';
import {
  ApprovalCache,
  buildTurnPolicy,
  nonInteractiveApprovalPrompt,
  type ApprovalPrompt,
} from './chat-mode.js';
import type { CommandProject } from './command-classifier.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

/**
 * `auto` acts on its own ([ADR-0174](../../../../docs/decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)): an action it is not
 * stopped at runs without a card; a hard stop, a protected path or an instruction file asks, Once only, with the reason in rank. POSIX paths.
 */
const posix = process.platform !== 'win32';

const command = (argv: readonly string[], prepared = true): ToolApprovalRequest => ({
  toolId: 'run_command',
  action: 'process',
  argv,
  preview: { command: argv.join(' ') },
  unredactedPreview: { command: argv.join(' ') },
  ...(prepared
    ? { preparedCommand: { executableTrusted: true, cwd: '/work', operands: 'admitted' as const } }
    : {}),
});

function rig(
  mode: ChatMode,
  options: {
    readonly instructionFloor?: InstructionWriteFloor;
    readonly commandProject?: CommandProject;
    readonly canAsk?: boolean;
    readonly unattendedAuto?: boolean;
    readonly prompt?: ApprovalPrompt;
    readonly protectedTargets?: readonly string[];
  } = {},
) {
  const cache = new ApprovalCache();
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const enqueue = vi.fn<(record: ApprovalDecisionRecord) => void>();
  const policy = buildTurnPolicy(mode, {
    governed: new Set(['run_command', 'write_file', 'delete_file', 'move_file', 'make_directory']),
    prompt: options.prompt ?? prompt,
    cache,
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: options.commandProject ?? TEST_COMMAND_PROJECT,
    instructionFloor: options.instructionFloor,
    decisionLog: { enqueue, turnIndex: () => 1 },
    commandSessionGrants: true,
    ...(options.canAsk === undefined ? {} : { canAsk: options.canAsk }),
    ...(options.unattendedAuto === undefined ? {} : { unattendedAuto: options.unattendedAuto }),
    isProtectedTarget: (request) =>
      (options.protectedTargets ?? []).includes(request.preview.path ?? ''),
  });
  if (policy.confirm === undefined) throw new Error('Expected an approval hook.');
  return { confirm: policy.confirm, prompt, enqueue, cache };
}

const why = (prompt: ReturnType<typeof rig>['prompt']): unknown => prompt.mock.calls[0]?.[5]?.why;

describe.skipIf(!posix)('auto runs what it is not stopped at, and says why when it asks', () => {
  it('runs a command of any class, with no card, recording the pass', async () => {
    const { confirm, prompt, enqueue } = rig('auto');
    for (const argv of [
      ['pnpm', 'test'],
      ['git', 'fetch'],
      ['rm', 'src/a'],
      ['node', 'x.js'],
    ])
      expect(await confirm(command(argv))).toEqual({ outcome: 'approve' });
    expect(prompt).not.toHaveBeenCalled();
    expect(enqueue.mock.calls.map(([record]) => [record.mode, record.scope])).toEqual(
      Array.from({ length: 4 }, () => ['auto', 'auto_pass']),
    );
  });

  const egress: ToolApprovalRequest = {
    toolId: 'mcp_call',
    action: 'egress',
    preview: { host: 'api.example.com' },
  };
  it('never prompts or sends authored HTTP in Auto including one-shot and delivery turns', async () => {
    for (const options of [{ canAsk: true }, { canAsk: false, unattendedAuto: true }]) {
      const { confirm, prompt } = rig('auto', options);
      expect(await confirm({ ...egress, toolId: 'http_request' })).toMatchObject({
        outcome: 'reject',
        denialClass: 'mode',
      });
      expect(prompt).not.toHaveBeenCalled();
    }
  });

  const osAction: ToolApprovalRequest = { toolId: 'notify', action: 'os', preview: {} };

  it('passes an egress or an OS action with no card, recording the pass, where a person is there to ask and in a one-shot run where none is', async () => {
    for (const options of [{ canAsk: true }, { canAsk: false, unattendedAuto: true }]) {
      const { confirm, prompt, enqueue } = rig('auto', options);
      expect(await confirm(egress)).toEqual({ outcome: 'approve' });
      expect(await confirm(osAction)).toEqual({ outcome: 'approve' });
      expect(prompt).not.toHaveBeenCalled();
      expect(enqueue.mock.calls.map(([record]) => record.scope)).toEqual([
        'auto_pass',
        'auto_pass',
      ]);
    }
  });

  it('control: auto with no one to ask and no one-shot authority is not a pass: it is decided as ask decides', async () => {
    const { confirm, prompt, enqueue } = rig('auto', { canAsk: false });
    await confirm(egress);
    expect(prompt).toHaveBeenCalledOnce();
    expect(enqueue.mock.calls.map(([record]) => record.scope)).not.toContain('auto_pass');
  });

  it.each(['ask', 'accept-edits'] as const)(
    'control: %s asks about the same egress and OS actions',
    async (mode) => {
      const { confirm, prompt } = rig(mode);
      await confirm(egress);
      await confirm(osAction);
      expect(prompt).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    [['sudo', 'ls'], 'stop_privilege'],
    [['git', 'push', '--force'], 'stop_remote'],
    [['rm', '-rf', '/etc/x'], 'stop_outside'],
    [['git', 'reset', '--hard'], 'stop_discard'],
  ] as const)('asks about %j because %s, Once only', async (argv, expected) => {
    const { confirm, prompt } = rig('auto');
    await confirm(command(argv));
    expect(why(prompt)).toBe(expected);
    expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
    expect(prompt.mock.calls[0]?.[1], 'not cacheable').toBe(false);
  });

  it('ranks an instruction file above a protected path above a stop, and a stop above the class', async () => {
    const floor: InstructionWriteFloor = {
      namesWrite: () => false,
      namesCommand: (argv) => argv.includes('AGENTS.md'),
    };
    const a = rig('auto', { instructionFloor: floor });
    await a.confirm(command(['sudo', 'cat', '.env', 'AGENTS.md']));
    expect(why(a.prompt)).toBe('instruction_file');
    const b = rig('auto');
    await b.confirm(command(['sudo', 'cat', '.env']));
    expect(why(b.prompt)).toBe('protected_path');
    const c = rig('auto');
    await c.confirm(command(['sudo', 'npm', 'install']));
    expect(why(c.prompt), 'a stop ranks above the class (c3_privilege)').toBe('stop_privilege');
  });

  it('asks about a command that names an instruction file, Once only, though no stop or protected path is named', async () => {
    const { confirm, prompt } = rig('auto', {
      instructionFloor: {
        namesWrite: () => false,
        namesCommand: (argv) => argv.includes('AGENTS.md'),
      },
    });
    await confirm(command(['cat', 'AGENTS.md']));
    expect(why(prompt)).toBe('instruction_file');
    expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
  });

  it('checks named files in the working directory selected by a wrapper', async () => {
    const floor: InstructionWriteFloor = {
      namesWrite: () => false,
      namesCommand: (argv, cwd) => cwd === '/work/guides' && argv.includes('checks.md'),
    };
    const { confirm, prompt } = rig('auto', { instructionFloor: floor });
    await confirm(command(['env', '-C', 'guides', 'cat', 'checks.md']));
    expect(why(prompt)).toBe('instruction_file');
    expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
  });

  it('consults no session answer: an approved stop command still asks, and its card offers Once only', async () => {
    const stop = ['fly', 'deploy'];
    const { confirm, prompt, cache } = rig('auto');
    cache.rememberAlwaysCommand(stop);
    await confirm(command(stop));
    expect(why(prompt)).toBe('stop_remote');
    expect(prompt.mock.calls[0]?.[4]).toMatchObject({
      commandClass: 'C2',
      offers: { session: false },
    });
    // The control: the same command in `ask` is waved through by the person's own session answer, with the card's Session offered elsewhere.
    const ask = rig('ask');
    ask.cache.rememberAlwaysCommand(stop);
    expect(await ask.confirm(command(stop))).toEqual({ outcome: 'approve' });
    expect(ask.prompt).not.toHaveBeenCalled();
  });

  it('reads the stops against the work root when the command pins no directory', async () => {
    const outside = rig('auto');
    await outside.confirm(command(['rm', '../sibling'], false));
    expect(why(outside.prompt)).toBe('stop_outside');
    const inside = rig('auto', {
      commandProject: {
        ...TEST_COMMAND_PROJECT,
        workRoot: '/work/sub',
        authorisedRoots: ['/work'],
      },
    });
    await inside.confirm(command(['rm', '../sibling'], false));
    expect(inside.prompt, 'from /work/sub, ../sibling is inside /work').not.toHaveBeenCalled();
  });

  it('runs a file operation by command even where undo does not cover it, and a delivered saved result', async () => {
    const { confirm, prompt } = rig('auto');
    for (const toolId of ['delete_file', 'move_file', 'make_directory'])
      expect(
        await confirm({
          toolId,
          action: 'fs_write',
          preview: { path: 'a.txt' },
          coverage: { state: 'uncovered', reason: 'undo_off' },
        }),
      ).toEqual({ outcome: 'approve', onMutation: expect.any(Function) as unknown });
    expect(prompt).not.toHaveBeenCalled();
    const saved = await confirm(
      { toolId: 'write_file', action: 'fs_write', preview: { path: 'a.txt' } },
      undefined,
      { callId: 'saved', preview: { kind: 'saved-result', fields: [] } },
    );
    expect(saved.outcome).toBe('approve');
    const savedCommand = await confirm(command(['git', 'status']), undefined, {
      callId: 'saved-command',
      preview: { kind: 'saved-result', fields: [] },
    });
    expect(savedCommand.outcome).toBe('approve');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('keeps every other mode asking: an uncovered structural write in accept-edits, a command in ask', async () => {
    const edits = rig('accept-edits');
    await edits.confirm({
      toolId: 'delete_file',
      action: 'fs_write',
      preview: { path: 'a.txt' },
      coverage: { state: 'uncovered', reason: 'undo_off' },
    });
    expect(why(edits.prompt)).toBe('undo_uncovered');
    const ask = rig('ask');
    await ask.confirm(command(['git', 'status']));
    expect(why(ask.prompt)).toBe('mode_ask');
  });

  it('asks about a saved result that names a stop, and a protected write, in auto', async () => {
    const { confirm, prompt } = rig('auto', { protectedTargets: ['.git/config'] });
    await confirm(command(['git', 'push', '--force']), undefined, {
      callId: 'saved-stop',
      preview: { kind: 'saved-result', fields: [] },
    });
    expect(why(prompt)).toBe('stop_remote');
    prompt.mockClear();
    await confirm({ toolId: 'write_file', action: 'fs_write', preview: { path: '.git/config' } });
    expect(why(prompt)).toBe('protected_path');
  });

  it('refuses, and never runs, a command when no one can answer, whatever it is (one-shot `auto` is step 4)', async () => {
    const { confirm } = rig('auto', {
      canAsk: false,
      prompt: nonInteractiveApprovalPrompt('here'),
    });
    for (const argv of [
      ['git', 'push', '--force'],
      ['git', 'status'],
    ])
      expect(await confirm(command(argv))).toMatchObject({
        outcome: 'reject',
        denialClass: 'unavailable',
      });
  });
});
