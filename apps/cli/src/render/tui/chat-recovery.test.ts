import { expect, it } from 'vitest';
import { driverSources } from '../../delegation/driver-limits.js';
import { errorRecoveryHint, transcriptDocument } from './chat-projection.js';
import { createChatStore } from './chat-store.js';
import { INLINE_TRANSCRIPT_BOUND } from './session-view-model.js';

const sources = driverSources({
  globalConfig: { preferences: { chat_max_cost_microcents: 200_000_000, max_turns: 20 } },
  projectConfig: { chat: { max_cost_microcents: 100_000_000, max_turns: 10 } },
  workspaceConfig: { chat: { strict_cost_cap: true } },
});
const context = { advice: { host: 'home-chat' as const, sources } };

it('keeps the binding spending policy on an old turn after the loaded settings change', () => {
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  store.bindTurnAdvice?.(() => context.advice);
  const stamp = { sessionId: 'one', timestamp: '2026-10-02T12:00:00.000Z' };
  store.apply({ type: 'session:turn_started', ...stamp, sequenceNumber: 0 });
  store.apply({
    type: 'session:turn_completed',
    ...stamp,
    sequenceNumber: 1,
    stopReason: 'error',
    tokensUsed: { input: 0, output: 0 },
    error: { code: 'budget_exceeded', message: 'undisclosed', retryable: false },
  });
  store.bindTurnAdvice?.(() => ({
    host: 'standalone-chat',
    sources: driverSources({ globalConfig: undefined }),
  }));
  const text = transcriptDocument(store.getSnapshot().state.transcript);
  expect(text).toContain('Project chat budget · $1.0000');
  expect(text).toContain('/settings delegation');
  expect(text).toContain('No automatic retry');
  expect(text).not.toMatch(/undisclosed|\/clear|raise|\[chat\]/u);
});

it('separates pricing, route credit, account credit and a lower session maximum', () => {
  const priced = errorRecoveryHint(
    'budget_exceeded',
    "model 'private' has no price (strict_cost_cap is on).",
    context,
  );
  expect(priced).toContain('Workspace strict pricing');
  expect(priced).toContain('/models');
  expect(priced).not.toContain('private');
  const credit = errorRecoveryHint(
    'budget_exceeded',
    'This route needs a matching native credit cap.',
    context,
  );
  expect(credit).toContain('matching credit limit');
  expect(credit).not.toContain('/settings delegation');
  const account = errorRecoveryHint(
    'provider_rate_limit',
    'The provider reported a credit or account usage limit.',
    context,
  );
  expect(account).toContain('Account usage');
  expect(account).not.toContain('chat budget');
  const stop = (sessionTurnCap: number) =>
    errorRecoveryHint('turn_limit', undefined, { ...context, sessionTurnCap });
  expect(stop(10)).toContain('Project limit');
  expect(stop(4)).toContain('lower limit');
  expect(stop(4)).toContain('/settings limits');
  expect(stop(4)).toContain('Saved turns still count');
});

it.each(['home-chat', 'standalone-chat'] as const)(
  'uses the actual provider route on %s',
  (host) => {
    const text = errorRecoveryHint('provider_auth', undefined, {
      advice: { host, saved: 'saved' },
      toolsRan: true,
    });
    expect(text).toContain(host === 'home-chat' ? '/exit' : 'without arguments');
    expect(text).toContain('/resume');
    expect(text).toContain('repeat an action');
    for (const saved of ['empty', 'failed'] as const) {
      const unknown = errorRecoveryHint('provider_auth', undefined, { advice: { host, saved } });
      expect(unknown).not.toContain('/resume');
      expect(unknown).toContain(saved === 'failed' ? 'Saving failed' : 'No saved turns');
    }
  },
);

it('keeps missing context and plain diagnostics independent of interactive capabilities', () => {
  const context = { advice: { host: 'plain' as const } };
  for (const code of ['provider_auth', 'budget_exceeded', 'turn_limit']) {
    expect(errorRecoveryHint(code, undefined, context)).not.toMatch(
      /\/providers|\/settings|\/models|\/resume/u,
    );
  }
  expect(errorRecoveryHint('budget_exceeded')).not.toMatch(/project|workspace|raise|\/clear/iu);
});
