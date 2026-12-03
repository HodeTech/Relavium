import type { AuxiliaryRequestResult } from '@relavium/core';
import { resolveReviewerSettings } from '@relavium/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { REVIEWER_NOTICES } from '../chat/reviewer-port.js';
import { realModeControl, type RealModeControl } from './chat-mode-control.test-support.js';

/**
 * The reviewer as a chat holds it ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 9 to 11): off unless the operator turned it on, one state per chat store, a port the decision hook asks, the typed words fed by the
 * turn, and one notice at the first turn. Over the production mode control and a real built session. POSIX paths.
 */
const posix = process.platform !== 'win32';

const APPROVE = '{"verdict":"approve","code":"serves_request"}';
const reply = (text: string): AuxiliaryRequestResult => ({
  kind: 'completed',
  stopReason: 'stop',
  content: [{ type: 'text', text }],
  text,
  usage: { input: 100, output: 10 },
});
const PUSH = ['git', 'push', '--force-with-lease', 'origin', 'feature/cart'];
const push = {
  toolId: 'run_command',
  action: 'process' as const,
  argv: PUSH,
  preview: { command: PUSH.join(' ') },
  unredactedPreview: { command: PUSH.join(' ') },
  preparedCommand: { executableTrusted: true, cwd: '/work', operands: 'admitted' as const },
};
const LIVE = {
  callId: 'call-1',
  // A card with nothing to show is refused at once (EMPTY_COMMAND_REASON), so the preview carries the command the way the tool does.
  preview: {
    kind: 'operation' as const,
    fields: [{ name: 'command', value: PUSH.join(' ') }],
  },
};

/** The notices the chat has said, in order. */
const noticesOf = (of: RealModeControl): string[] =>
  of.store
    .getSnapshot()
    .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));

let rig: RealModeControl | undefined;
afterEach(async () => {
  await rig?.dispose();
  rig = undefined;
  vi.restoreAllMocks();
});

describe.skipIf(!posix)('a chat with the reviewer off', () => {
  it('has no port, no facts and says nothing', async () => {
    rig = await realModeControl();
    const { reviewer } = rig.control;
    expect(reviewer.settings.mode).toBe('off');
    expect(reviewer.port).toBeUndefined();
    expect(reviewer.facts()).toBeUndefined();
    reviewer.typedTurn([{ text: 'force-push my branch' }]);
    expect(reviewer.state.window(), 'it keeps no words while it is off').toEqual([]);
    expect(noticesOf(rig)).toEqual([]);
  });
});

describe.skipIf(!posix)('a chat with the reviewer on', () => {
  async function on(mode: 'on' | 'shadow' = 'on'): Promise<RealModeControl> {
    return realModeControl({
      chat: { reviewer: resolveReviewerSettings({ mode }) },
    });
  }

  it('has a port of its mode, facts naming the session’s model, and one state per store', async () => {
    rig = await on();
    const { reviewer } = rig.control;
    expect(reviewer.port?.mode).toBe('on');
    expect(reviewer.state).toBe(rig.store.reviewerState);
    expect(reviewer.facts()).toMatchObject({
      mode: 'on',
      modelLabel: rig.built.agent.model,
      cap: 50,
      paused: false,
    });
    const shadow = await on('shadow');
    expect(shadow.control.reviewer.port?.mode).toBe('shadow');
    await shadow.dispose();
  });

  it('keeps the person’s typed words, and drops a message it may not show', async () => {
    rig = await on();
    const { reviewer } = rig.control;
    reviewer.typedTurn([{ text: 'push my branch' }]);
    expect(reviewer.state.window()).toEqual(['push my branch']);
    reviewer.typedTurn([undefined]);
    expect(reviewer.state.window()).toEqual([]);
    reviewer.typedTurn([{ text: 'look at @src/a.ts' }]);
    expect(reviewer.state.window(), 'a message with an @ marker is dropped whole').toEqual([]);
  });

  it('says it is on once, at the first turn, and not again', async () => {
    rig = await on();
    const notices = (): string[] => (rig === undefined ? [] : noticesOf(rig));
    expect(notices()).not.toContain(REVIEWER_NOTICES.startOn);
    rig.control.reviewer.typedTurn([{ text: 'one' }]);
    rig.control.reviewer.typedTurn([{ text: 'two' }]);
    expect(notices().filter((text) => text === REVIEWER_NOTICES.startOn)).toHaveLength(1);
  });

  it('asks the engine for the one call when the hook meets a stop it was told about, and runs the command with no card', async () => {
    rig = await on();
    const call = vi
      .spyOn(rig.built.session, 'runAuxiliaryRequest')
      .mockResolvedValue(reply(APPROVE));
    rig.control.onModeChange('auto');
    rig.control.reviewer.typedTurn([{ text: 'rebase and force-push my branch' }]);
    const confirm = rig.policy()?.confirm;
    expect(confirm).toBeDefined();
    const decision = await confirm?.(push, undefined, LIVE);
    expect(decision).toEqual({ outcome: 'approve' });
    expect(call).toHaveBeenCalledOnce();
    expect(rig.control.reviewer.facts()?.tally).toMatchObject({ calls: 1, approvals: 1 });
    // The row of the call says so.
    expect(rig.store.getSnapshot().toolDisplays.get('call-1')?.reviewed).toBe(true);
  });

  it('asks nothing when the person typed nothing it may show: the card opens, with the stop’s own reason', async () => {
    rig = await on();
    const call = vi.spyOn(rig.built.session, 'runAuxiliaryRequest');
    rig.control.onModeChange('auto');
    const confirm = rig.policy()?.confirm;
    const deciding = confirm?.(push, undefined, LIVE);
    await vi.waitFor(() => {
      expect(rig?.store.getSnapshot().approval).toBeDefined();
    });
    expect(call).not.toHaveBeenCalled();
    expect(rig.store.getSnapshot().approval?.why).toBe('stop_remote');
    rig.store.answerApproval({ outcome: 'reject' });
    expect(await deciding).toMatchObject({ outcome: 'reject' });
    expect(rig.control.reviewer.state.argvDenied(PUSH), 'the rejection taught the reviewer').toBe(
      true,
    );
  });

  it('shows the card with “the reviewer was not sure” when the reviewer abstained', async () => {
    rig = await on();
    vi.spyOn(rig.built.session, 'runAuxiliaryRequest').mockResolvedValue(
      reply('{"verdict":"abstain","code":"not_requested"}'),
    );
    rig.control.onModeChange('auto');
    rig.control.reviewer.typedTurn([{ text: 'push my branch' }]);
    const deciding = rig.policy()?.confirm?.(push, undefined, LIVE);
    await vi.waitFor(() => {
      expect(rig?.store.getSnapshot().approval).toBeDefined();
    });
    expect(rig.store.getSnapshot().approval?.why).toBe('reviewer_abstained');
    rig.store.answerApproval({ outcome: 'approve', scope: 'once' });
    expect(await deciding).toEqual({ outcome: 'approve' });
  });
});
