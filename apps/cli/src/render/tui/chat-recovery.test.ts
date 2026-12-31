import { NO_CHARGE_UNCONFIRMED } from '@relavium/shared';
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

it('limits pre-dispatch evidence to the last attempt after fallback', () => {
  const hint = errorRecoveryHint(
    'validation',
    'The request exceeds the approved route limit.',
    context,
  );
  expect(hint).toContain('last attempt was not sent');
  expect(hint).toContain('Earlier attempts may have reached a provider');
});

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
    expect(text).toMatch(/\/exit.*\/providers.*\/resume/u);
    const credit = errorRecoveryHint(
      'provider_rate_limit',
      'The provider reported a credit or account usage limit.',
      { advice: { host, saved: 'saved' } },
    );
    expect(credit).toMatch(/\/exit.*\/providers.*\/resume/u);
    expect(text).toContain('repeat an action');
    for (const saved of ['empty', 'failed'] as const) {
      const unknown = errorRecoveryHint('provider_auth', undefined, { advice: { host, saved } });
      expect(unknown).not.toContain('/resume');
      expect(unknown).toMatch(/Copy .*before leaving.*\/exit.*\/providers/u);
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
  const protocol = 'The provider returned an invalid response.';
  const advice = errorRecoveryHint('provider_unavailable', protocol, {
    advice: { host: 'home-chat' },
  });
  expect(advice).toContain('request history if available');
  expect(advice).toContain('/details and affected files');
  expect(advice).toContain('/activity');
  expect(advice).toContain('/models');
  expect(errorRecoveryHint('provider_unavailable', protocol, context)).not.toMatch(
    /\/models|\/activity/u,
  );
  expect(errorRecoveryHint('validation', NO_CHARGE_UNCONFIRMED, context)).not.toContain('/cost');
  expect(errorRecoveryHint('budget_exceeded')).not.toMatch(/project|workspace|raise|\/clear/iu);
});

it.each([
  ['the model requested 17 tool calls in one response, its limit of 16', 'fewer tool calls'],
  [
    "the response's tool calls produced 13 media attachments, over the limit of 12",
    'fewer media attachments',
  ],
  ['the tool-round checkpoint could not be answered, so the turn was stopped', 'checkpoint'],
  ['another limit with private text', 'smaller step'],
])('does not blame a configured round limit for %s', (message, remedy) => {
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  store.bindTurnAdvice?.(() => ({
    host: 'standalone-chat',
    toolRounds: 50,
    sources: driverSources({
      globalConfig: undefined,
      projectConfig: { chat: { max_tool_turns: 50 } },
    }),
  }));
  const stamp = { sessionId: 'one', timestamp: '2026-10-02T12:00:00.000Z' };
  store.apply({ type: 'session:turn_started', ...stamp, sequenceNumber: 0 });
  store.apply({
    type: 'session:turn_completed',
    ...stamp,
    sequenceNumber: 1,
    stopReason: 'error',
    tokensUsed: { input: 1, output: 1 },
    error: { code: 'turn_limit', message, retryable: false },
  });
  const text = transcriptDocument(store.getSnapshot().state.transcript);
  expect(text).toContain(remedy);
  expect(text).not.toMatch(/Project limit|Tool rounds|\/settings limits|private text/u);
});

it('shows the effective round ceiling only for a matching engine stop', () => {
  const advice = {
    host: 'home-chat' as const,
    toolRounds: 3,
    sources: driverSources({
      globalConfig: undefined,
      projectConfig: { chat: { max_tool_turns: 5 } },
    }),
  };
  const stop = (rounds: number) =>
    errorRecoveryHint('turn_limit', 'agent exceeded the ' + rounds + '-round tool-call limit', {
      advice,
    });
  expect(stop(3)).toContain('Tool rounds · 3');
  expect(stop(3)).toContain('lower limit');
  expect(stop(3)).toContain('/settings limits');
  expect(stop(2)).not.toMatch(/Tool rounds · 3|lower limit/u);
});

it('separates verified reply counts, prior calls, root registrations and unknown usage', () => {
  const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
  store.bindTurnAdvice?.(() => ({
    host: 'home-chat',
    directWorkers: { registered: 3, ongoing: 2 },
  }));
  const stamp = { sessionId: 'one', timestamp: '2026-10-02T12:00:00.000Z' };
  store.apply({ type: 'session:turn_started', ...stamp, sequenceNumber: 0 });
  store.apply({
    type: 'session:turn_completed',
    ...stamp,
    sequenceNumber: 1,
    stopReason: 'error',
    error: { code: 'turn_limit', message: 'private', retryable: false },
    tokensUsed: { input: 1, output: 1 },
    usageCoverage: { unverified: false, pendingInvocations: 1, unknownCalls: 2 },
    toolHistory: Array.from({ length: 12 }, (_, i) => ({
      call: { type: 'tool_call', id: 'session-tool:1:' + i, name: 'list_directory', argsBytes: 1 },
      result: {
        type: 'tool_result',
        toolCallId: 'session-tool:1:' + i,
        resultBytes: 2,
        outcome: 'ok',
      },
    })),
    interruption: { reason: 'turn_limit', responseLimit: { requested: 20, allowed: 16 } },
  });
  const text = transcriptDocument(store.getSnapshot().state.transcript);
  expect(text).toContain('12 of 12 recorded calls returned OK');
  expect(text).toContain('3 registered, 2 ongoing');
  expect(text).toContain('1 pending, 2 unknown');
  expect(text).not.toContain('private');
});

it('reports refused reply width independently from earlier calls and hides diagnostics', () => {
  const responseLimit = { requested: 20, allowed: 16 };
  const hint = errorRecoveryHint('turn_limit', 'sensitive', { responseLimit, toolsRan: true });
  expect(hint).toContain('20 tool calls in one reply (limit 16). None from that reply ran.');
  expect(hint).toContain('Repeating the request');
  expect(hint).not.toMatch(/sensitive|settings/u);
  expect(
    errorRecoveryHint('turn_limit', 'sensitive', { responseLimit, advice: { host: 'plain' } }),
  ).not.toContain('/activity');
});

it('warns against repeating actions after tools completed before a limit', () => {
  expect(
    errorRecoveryHint(
      'turn_limit',
      'the model requested 17 tool calls in one response, its limit of 16',
      { toolsRan: true },
    ),
  ).toContain('Repeating the request could repeat an action.');
});

it.each([
  ['The native credit limit blocked this model route.', 'native credit', '/models'],
  ['The chat USD limit blocked this model route.', 'Project chat budget', '/settings delegation'],
  ['The model route could not admit this request.', 'token limits', '/models'],
  ['The request exceeds the approved route limit.', 'Shorten', '/models'],
  ['The model route price changed.', 'price', '/models'],
  ['The model route charge remains unconfirmed.', 'Usage unconfirmed', '/cost'],
])('explains a root chat hold without provider details: %s', (message, fact, command) => {
  const advice = errorRecoveryHint('validation', message, { ...context, toolsRan: true });
  expect(advice).toContain(fact);
  expect(advice).toContain(command);
  expect(advice).toContain('Repeating the request could repeat an action.');
  if (command !== '/settings delegation') expect(advice).not.toContain('/settings delegation');
  expect(errorRecoveryHint('validation', message, { advice: { host: 'plain' } })).not.toMatch(
    /\/models|\/settings|\/cost/u,
  );
});

it('keeps an unconfirmed model charge distinct from a confirmed zero in the transcript', () => {
  const text = transcriptDocument([
    {
      role: 'assistant',
      text: '',
      summary: {
        stopReason: 'error',
        tokensUsed: { input: 0, output: 0 },
        errorCode: 'validation',
        errorMessage: 'The model route charge remains unconfirmed.',
        advice: context.advice,
      },
    },
  ]);
  expect(text).toContain('charge remains unconfirmed');
  expect(text).toContain('token usage unconfirmed');
  expect(text).toContain('/cost');
  expect(text).not.toContain('error: validation');
});

it('separates a verified no-charge route from unreported usage and unknown delivery', () => {
  const text = transcriptDocument([
    {
      role: 'assistant',
      text: '',
      summary: {
        stopReason: 'error',
        tokensUsed: { input: 0, output: 0 },
        errorCode: 'validation',
        errorMessage: NO_CHARGE_UNCONFIRMED,
        advice: context.advice,
      },
    },
  ]);
  expect(text).toContain('No amount reserved');
  expect(text).toContain('token usage unconfirmed');
  expect(text).toContain('/cost');
  expect(text).not.toContain('open receipts');
});
