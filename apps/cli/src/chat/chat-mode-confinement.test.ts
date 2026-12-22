import type { ToolApprovalDecision, ToolApprovalRequest } from '@relavium/core';
import type { ApprovalDecisionRecord } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import type {
  ConfinementAvailability,
  ConfinementState,
} from '../engine/tool-host/confinement/state.js';
import { ApprovalCache, buildTurnPolicy, type ApprovalPrompt } from './chat-mode.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';

/**
 * Confinement in `auto` ([the reference](../../../../docs/reference/cli/command-permissions.md#confinement-in-auto)): only a verify command is given
 * `require`, and only where a profile is active and its runtime verified; every other command is released unconfined, with no card and no offer.
 * POSIX paths: the hard stops measure them lexically.
 */
const posix = process.platform !== 'win32';

const VERIFY = ['npm', 'test'];
const COMMAND = ['git', 'status'];
const ACTIVE: ConfinementState = { kind: 'active', mechanism: 'seatbelt', version: '24H232' };

function request(argv: readonly string[]): ToolApprovalRequest {
  return {
    action: 'process',
    toolId: 'run_command',
    argv,
    preview: { command: argv.join(' ') },
    preparedCommand: { executableTrusted: true, cwd: '/work', operands: 'admitted' },
  };
}

function setup(
  state: ConfinementState = ACTIVE,
  cache = new ApprovalCache(),
  commandAvailable?: ConfinementAvailability['commandAvailable'],
  currentProjectRequired = false,
) {
  const prompt = vi.fn<ApprovalPrompt>(() =>
    Promise.resolve({ outcome: 'approve', scope: 'once' }),
  );
  const detect = vi.fn(() => Promise.resolve(state));
  const notify = vi.fn<(message: string) => void>();
  const enqueue = vi.fn<(record: ApprovalDecisionRecord) => void>();
  const policy = buildTurnPolicy('auto', {
    governed: new Set(['run_command']),
    prompt,
    cache,
    autoAccepted: () => true,
    commandPaths: undefined,
    reviewer: undefined,
    commandProject: TEST_COMMAND_PROJECT,
    instructionFloor: undefined,
    commandSessionGrants: true,
    decisionLog: { enqueue, turnIndex: () => 1 },
    notify,
    confinement: {
      detect,
      requiresCurrentProjectConfinement: () => currentProjectRequired,
      peek: () => state,
      ...(commandAvailable === undefined ? {} : { commandAvailable }),
    },
  });
  if (policy.confirm === undefined) throw new Error('Expected an approval hook.');
  return { confirm: policy.confirm, prompt, detect, notify, enqueue };
}

function required(decision: ToolApprovalDecision) {
  if (decision.outcome !== 'approve' || decision.commandDisposition?.kind !== 'require')
    throw new Error('Expected an attempt that requires confinement.');
  return decision.commandDisposition;
}

describe.skipIf(!posix)('confinement in auto', () => {
  it('stops an eligible current-project call when its grant or profile cannot be used', async () => {
    const pending = setup(
      { kind: 'unavailable', reason: 'current-project-grant-changed' },
      undefined,
      undefined,
      true,
    );
    const command = request([
      'node',
      '--test',
      '--experimental-test-isolation=none',
      'check.test.mjs',
    ]);
    await expect(pending.confirm(command)).resolves.toMatchObject({
      outcome: 'reject',
      denialClass: 'mode',
    });
    expect(pending.notify).toHaveBeenCalledWith(expect.stringContaining('project grant changed'));
    expect(pending.prompt).not.toHaveBeenCalled();
    await expect(pending.confirm(request(VERIFY))).resolves.toMatchObject({ outcome: 'approve' });
  });

  it('stops an eligible call with a protected operand before the Auto approval card', async () => {
    const granted = setup(
      {
        ...ACTIVE,
        nodeTestsOnly: true,
        currentProject: true,
        currentProjectNodeMajors: ['22'],
      },
      undefined,
      undefined,
      true,
    );
    await expect(
      granted.confirm(request(['node', '--test', '--experimental-test-isolation=none', '.env'])),
    ).resolves.toMatchObject({ outcome: 'reject', denialClass: 'mode' });
    expect(granted.prompt).not.toHaveBeenCalled();
    expect(granted.notify).toHaveBeenCalledWith(
      expect.stringContaining('outside the admitted project view'),
    );
  });

  it('uses the strict launch with no release callback for the current project', async () => {
    const current = setup(
      {
        ...ACTIVE,
        nodeTestsOnly: true,
        currentProject: true,
        currentProjectNodeMajors: ['22'],
      },
      undefined,
      undefined,
      true,
    );
    const decision = await current.confirm(
      request(['node', '--test', '--experimental-test-isolation=none', 'check.test.mjs']),
    );
    expect(required(decision).offerToolchainRelease).toBeUndefined();
    expect(required(decision).offerRelease).toBeUndefined();
  });

  it('confines only the explicit version-matched tests on a limited profile', async () => {
    const { confirm, prompt } = setup({ ...ACTIVE, nodeTestsOnly: true, nodeTestExecution: '22' });
    required(
      await confirm(
        request(['node', '--test', '--experimental-test-isolation=none', 'check.test.mjs']),
      ),
    );
    for (const argv of [VERIFY, ['node', '--test'], ['node', '--test', '--test-isolation=none']]) {
      await expect(confirm(request(argv))).resolves.toMatchObject({
        outcome: 'approve',
        commandDisposition: { kind: 'release' },
      });
    }
    expect(prompt).not.toHaveBeenCalled();
  });

  it('requires the separate opt-in on a generally qualified profile', async () => {
    const argv = ['node', '--test', '--experimental-test-isolation=none', 'check.test.mjs'];
    const broad = setup({ ...ACTIVE, nodeTestMajor: '22' });
    required(await broad.confirm(request(VERIFY)));
    await expect(broad.confirm(request(argv))).resolves.toMatchObject({
      outcome: 'approve',
      commandDisposition: { kind: 'release' },
    });
    const combined = setup({ ...ACTIVE, nodeTestMajor: '22', nodeTestExecution: '22' });
    required(await combined.confirm(request(argv)));
  });

  it('confines a verify command where a profile is active and its runtime is verified, with no card', async () => {
    const { confirm, prompt, enqueue } = setup();
    const disposition = required(await confirm(request(VERIFY)));
    expect(prompt).not.toHaveBeenCalled();
    // The unit-8 offers do not exist in `auto`: nothing asks after a failed confined run.
    expect(disposition.offerRelease).toBeUndefined();
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({ mode: 'auto', scope: 'auto_pass' });
  });

  it('says once per chat that a verify command ran confined', async () => {
    const { confirm, notify } = setup();
    required(await confirm(request(VERIFY))).onConfined?.();
    required(await confirm(request(VERIFY))).onConfined?.();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'Command ran confined: no network, writes inside the workspace and scratch.',
    );
  });

  it('runs every other command unconfined with an explicit release, and never asks the confinement state', async () => {
    const { confirm, prompt, detect } = setup();
    for (const argv of [
      COMMAND,
      ['npm', 'install', 'fixture'],
      ['rm', 'src/a.ts'],
      ['node', 'x.js'],
    ])
      await expect(confirm(request(argv))).resolves.toMatchObject({
        outcome: 'approve',
        commandDisposition: { kind: 'release' },
      });
    expect(prompt).not.toHaveBeenCalled();
    expect(detect).not.toHaveBeenCalled();
  });

  it('runs a verify command unconfined where confinement is unavailable, off or its runtime is not verified', async () => {
    for (const state of [
      { kind: 'unavailable', reason: 'userns-denied' },
      { kind: 'off' },
    ] as const) {
      const { confirm, prompt } = setup(state);
      await expect(confirm(request(VERIFY))).resolves.toMatchObject({
        commandDisposition: { kind: 'release' },
      });
      expect(prompt).not.toHaveBeenCalled();
    }
    const commandAvailable = vi.fn((executable: string) => Promise.resolve(executable === 'git'));
    const linux: ConfinementState = { kind: 'active', mechanism: 'bubblewrap', version: 'fixture' };
    const { confirm, prompt } = setup(linux, new ApprovalCache(), commandAvailable);
    await expect(confirm(request(VERIFY))).resolves.toMatchObject({
      commandDisposition: { kind: 'release' },
    });
    expect(commandAvailable).toHaveBeenCalledWith('npm', '/work');
    expect(prompt).not.toHaveBeenCalled();
  });

  it('runs a verify command unconfined once, with one notice, when its confined launch is refused before any process exists', async () => {
    const { confirm, prompt, notify } = setup();
    const first = required(await confirm(request(VERIFY)));
    await expect(first.offerToolchainRelease?.()).resolves.toBe('approve');
    await expect(first.offerToolchainRelease?.('workspace')).resolves.toBe('approve');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(
      'Verify commands could not run confined (its toolchain is not verified); they ran unconfined.',
    );
    expect(prompt).not.toHaveBeenCalled();
  });

  it('names the workspace as the reason when that is what the profile could not verify', async () => {
    const { confirm, notify } = setup();
    const disposition = required(await confirm(request(VERIFY)));
    await disposition.offerToolchainRelease?.('workspace');
    expect(notify).toHaveBeenCalledWith(
      'Verify commands could not run confined (the workspace is not verified); they ran unconfined.',
    );
  });

  it('does not read a session answer or the verify kind in auto, and a stop keeps its card with Once only', async () => {
    const cache = new ApprovalCache();
    cache.rememberAlwaysCommand(['terraform', 'apply']);
    cache.allowVerify(cache.writeEpoch);
    const { confirm, prompt, detect, enqueue } = setup(ACTIVE, cache);
    await expect(confirm(request(['terraform', 'apply']))).resolves.toMatchObject({
      outcome: 'approve',
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt.mock.calls[0]?.[4]?.offers).toEqual({ session: false });
    expect(prompt.mock.calls[0]?.[5]?.why).toBe('stop_remote');
    expect(detect).not.toHaveBeenCalled();
    // The answer a person gave at the card is recorded as theirs, once; a pass is recorded as `auto_pass`.
    expect(enqueue.mock.calls[0]?.[0]).toMatchObject({
      mode: 'auto',
      scope: 'once',
      answer: 'approve',
    });
    await confirm(request(VERIFY));
    expect(enqueue.mock.calls[1]?.[0]).toMatchObject({ scope: 'auto_pass' });
  });
});

describe.skipIf(!posix)('stricter command preferences', () => {
  function scoped(
    argv: readonly string[],
    isolation: NonNullable<ToolApprovalRequest['preparedCommand']>['isolation'],
  ): ToolApprovalRequest {
    return {
      ...request(argv),
      preparedCommand: {
        cwd: '/work',
        executableTrusted: true,
        operands: 'admitted',
        ...(isolation ? { isolation } : {}),
      },
    };
  }
  it('does not accept Auto or verify family approval as local access', async () => {
    const rig = setup();
    rig.prompt.mockResolvedValue({ outcome: 'approve', scope: 'always' });
    const local = scoped(VERIFY, { route: 'local', binding: 'one' });
    await expect(rig.confirm(local)).resolves.toMatchObject({
      commandDisposition: { kind: 'release', localReview: 'one' },
    });
    // A cancelled dispatch or a failed recheck never commits the proposed grant.
    const approved = await rig.confirm(local);
    expect(rig.prompt).toHaveBeenCalledTimes(2);
    expect(rig.prompt.mock.calls[0]?.[5]?.why).toBe('protected_local');
    if (approved.outcome !== 'approve') throw new Error('Expected approval.');
    approved.onDispatchSucceeded?.();
    await rig.confirm(local);
    expect(rig.prompt).toHaveBeenCalledTimes(2);
    await rig.confirm(scoped(VERIFY, { route: 'local', binding: 'two' }));
    expect(rig.prompt).toHaveBeenCalledTimes(3);
    await expect(rig.confirm(scoped(VERIFY, { route: 'blocked' }))).resolves.toMatchObject({
      outcome: 'reject',
      isolationBlocked: true,
    });
  });
  it('distinguishes an unavailable program from missing isolation', async () => {
    const rig = setup();
    await expect(
      rig.confirm(scoped(VERIFY, { route: 'blocked', inspection: true })),
    ).resolves.toMatchObject({ outcome: 'reject', isolationBlocked: 'inspection' });
    expect(rig.notify).toHaveBeenCalledWith(
      'Not started. Check the program installation and working directory.',
    );
  });
  it('never offers a local retry on a profile failure', async () => {
    const node = scoped(['node', '--test', '--experimental-test-isolation=none'], {
      route: 'node',
    });
    const rig = setup({ kind: 'off' });
    await expect(rig.confirm(node)).resolves.toMatchObject({
      outcome: 'reject',
      isolationBlocked: true,
    });
    const requiredProject = setup({ kind: 'off' }, undefined, undefined, true);
    await expect(requiredProject.confirm(node)).resolves.toMatchObject({
      outcome: 'reject',
      reason: 'Current-project confinement is required.',
      isolationBlocked: true,
    });
    expect(requiredProject.notify).toHaveBeenCalledOnce();
    const ready = setup({ ...ACTIVE, nodeTestsOnly: true, nodeTestExecution: '22' });
    expect(required(await ready.confirm(node))).toEqual({ kind: 'require' });
  });
});
