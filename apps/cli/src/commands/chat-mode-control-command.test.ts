import type { ToolApprovalLiveContext, ToolApprovalRequest } from '@relavium/core';
import { afterEach, describe, expect, it } from 'vitest';

import { realModeControl, type RealModeControl } from './chat-mode-control.test-support.js';

/**
 * The production mode control (what `relavium chat` and the Home both receive) wires the command card (ADR-0118 §1): the card is
 * given the session workspace, the offers and the facts, and the answer a person gives there leaves nothing on disk. A stub of the
 * control would not prove any of this.
 */
const REQUEST: ToolApprovalRequest = {
  toolId: 'run_command',
  action: 'process',
  preview: { command: 'npm test' },
  unredactedPreview: { command: 'npm test' },
  argv: ['npm', 'test'],
  commandAdmitted: false,
};
/** What the registry hands the hook for `run_command`: the call's id and its preview (a command card is drawn from it). */
const LIVE: ToolApprovalLiveContext = {
  callId: 'call',
  preview: {
    kind: 'operation',
    target: 'npm test',
    fields: [
      { name: '', value: 'npm' },
      { name: '', value: 'test' },
    ],
  },
};
const made: RealModeControl[] = [];
afterEach(async () => {
  for (const control of made.splice(0)) {
    control.store.sealToolPreviews(); // a card still open is cancelled, not answered
    await control.dispose();
  }
});

async function control() {
  const m = await realModeControl();
  made.push(m);
  return m;
}
const notices = (m: RealModeControl): string[] =>
  m.store
    .getSnapshot()
    .state.transcript.flatMap((entry) => (entry.role === 'notice' ? [entry.text] : []));

describe('the chat mode control, command card wiring', () => {
  it('opens the card with the session workspace, the standing and the answers it offers: Once and Session, nothing more', async () => {
    const m = await control();
    const decision = m.policy()?.confirm?.(REQUEST, undefined, LIVE);
    void decision?.catch(() => undefined);
    const approval = m.store.getSnapshot().approval;
    expect(approval?.facts).toEqual({
      commandClass: 'C2',
      standing: 'not-pre-approved',
      runsCode: false,
      protectedPath: false,
      cwd: m.workspace,
      offers: { session: true },
    });
    expect(approval?.cacheable, 'the session answer is offered').toBe(true);
  });

  it('a Session answer approves the command for the rest of this chat, across a change of mode: the same command raises no second card, and nothing is announced', async () => {
    const m = await control();
    const first = m.policy()?.confirm?.(REQUEST, undefined, LIVE);
    m.store.answerApproval({ outcome: 'approve', scope: 'always' });
    const settled = await first;
    if (settled?.outcome !== 'approve') throw new Error('expected an approval');
    settled.onDispatchSucceeded?.();
    expect(m.store.getSnapshot().approval, 'the first card was answered').toBeUndefined();
    // A change of mode builds a new turn policy; the person's answer belongs to the chat, not to the policy.
    const policies = m.policyPushes();
    m.control.onModeChange('accept-edits');
    expect(m.policyPushes(), 'the mode change pushed a new policy').toBe(policies + 1);
    expect(await m.policy()?.confirm?.(REQUEST, undefined, LIVE)).toEqual({ outcome: 'approve' });
    expect(m.store.getSnapshot().approval, 'the second call needed no card').toBeUndefined();
    expect(notices(m), 'a session answer has nothing to report').toEqual([]);
  });
});
