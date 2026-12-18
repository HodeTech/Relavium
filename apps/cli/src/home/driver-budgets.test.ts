import { appendFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { answerModelsPopup } from './models-popup.test-support.js';
import { fixture } from './starting-mode.test-support.js';

it('Home captures worker limits on start, resume and model change, and reads the live chat cap separately', async () => {
  const f = await fixture();
  const limits = (chat: number, child: number) => {
    f.writeMode('ask');
    appendFileSync(
      f.configPath,
      `chat_max_total_tokens=${chat}\ndelegation_child_max_total_tokens=${child}\n`,
    );
  };
  try {
    limits(100, 15);
    f.command('first');
    const first = await f.ready();
    expect(f.freshOptions[0]?.chat).toMatchObject({
      maxTotalTokens: 100,
      delegationChildMaxTotalTokens: 15,
    });
    limits(15, 30);
    const paused = first.reports?.cost?.checkBudget?.();
    expect(paused).toMatchObject({
      kind: 'reached',
      used: 15,
      cap: 15,
    });
    expect(paused?.kind === 'reached' && paused.message).toContain('Operator limit');
    expect((await first.reports?.cost?.read())?.presentation).toMatchObject({
      budget: { kind: 'reached', cap: 15 },
      activeBudgets: { worker: { tokens: 15 } },
    });
    expect(first.settings?.operator?.activeBudgets?.delegation_child_max_total_tokens).toBe(15);
    expect(
      first.settings?.operator?.activeSources?.delegation_child_max_total_tokens,
    ).toMatchObject({
      source: 'Operator',
      value: 15,
    });
    f.command('/exit');
    await vi.waitFor(() => expect(f.props.controller.getSnapshot().mode).toBe('home'));
    const resumed = await f.resume();
    expect(resumed.settings?.operator?.activeBudgets?.delegation_child_max_total_tokens).toBe(30);
    expect(f.resumedOptions[0]?.chat).toMatchObject({
      maxTotalTokens: 15,
      delegationChildMaxTotalTokens: 30,
    });
    limits(200, 45);
    await answerModelsPopup(f.props, 'claude-opus-5-5', { live: true });
    const switched = await f.ready(resumed);
    expect((await switched.reports?.cost?.read())?.presentation).toMatchObject({
      budget: { kind: 'available', cap: 200 },
      activeBudgets: { worker: { tokens: 45 } },
    });
    expect(switched.sessionId).toBe(first.sessionId);
    expect(switched.settings?.operator?.activeBudgets?.delegation_child_max_total_tokens).toBe(45);
    expect(
      switched.settings?.operator?.activeSources?.delegation_child_max_total_tokens,
    ).toMatchObject({
      source: 'Operator',
      value: 45,
    });
    expect(f.resumedOptions[1]?.chat).toMatchObject({
      maxTotalTokens: 200,
      delegationChildMaxTotalTokens: 45,
    });
    expect(switched.reports?.cost?.checkBudget?.()).toMatchObject({
      kind: 'available',
      used: 15,
      cap: 200,
    });
  } finally {
    await f.close();
  }
});
