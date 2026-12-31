import { describe, expect, it } from 'vitest';
import type { AttemptRecord } from '@relavium/llm';
import {
  ToolArgsInvalidError,
  ToolChoicePausedError,
  ToolDeniedByUserError,
  ToolEffectConflictError,
  ToolEffectNeedsAttentionError,
  ToolNetworkOutcomeUnknownError,
  ToolCancelledError,
  ToolCommandStoppedError,
  ToolUnavailableError,
  ToolPolicyError,
  UnknownToolError,
} from '../tools/errors.js';
import { markUntrusted } from '../tools/untrusted.js';
import type { ToolDispatchOutcome } from '../tools/types.js';
import {
  providerFailures,
  observeDispatchError,
  observeDispatchResult,
  type TurnFailureObservation,
} from './turn-failure.js';

const secret = 'LOCAL_PRIVATE_FIXTURE';
const base = {
  provider: 'anthropic',
  model: secret,
  customEndpoint: false,
  attemptNumber: 1,
  contentReceived: false,
  outcome: 'failed',
} as const;
const invoked = {
  ...base,
  providerInvoked: true,
  usage: { kind: 'missing', reason: 'not_reported' },
} as const satisfies AttemptRecord;
const error = { provider: 'anthropic', message: secret, retryable: false, kind: 'auth' } as const;
const success = { ...invoked, outcome: 'succeeded' } as const;
function collect() {
  const facts: TurnFailureObservation[] = [];
  const observe = (fact: TurnFailureObservation) => {
    facts.push(fact);
  };
  return { facts, observe, attempt: providerFailures(observe) };
}
describe('private turn observations', () => {
  it('retains physical predecessors, ignores receipts and only links recovery in the same operation', () => {
    const { facts, attempt } = collect();
    attempt(0, success, false);
    attempt(0, { ...base, providerInvoked: false, outcome: 'skipped' }, false);
    attempt(0, { ...invoked, receiptFinal: true, coverageOnly: true }, false);
    expect(facts).toEqual([]);
    attempt(0, { ...invoked, error, coverageOnly: true }, true);
    attempt(0, { ...invoked, error: { ...error, kind: 'protocol' }, contentReceived: true }, false);
    attempt(0, { ...success, attemptNumber: 2 }, false);
    attempt.complete(0, 'stop');
    attempt(1, { ...base, providerInvoked: false, error }, false);
    attempt(2, success, false);
    expect(facts.map((f) => [f.reason, f.delivery])).toEqual([
      ['auth', 'refused'],
      ['protocol', 'partial'],
      ['recovered', 'received'],
      ['preparation', 'not_sent'],
    ]);
    const p = facts.filter((f) => f.kind === 'provider');
    expect(p.map((f) => [f.attempt, f.occurrence])).toEqual([
      [1, 1],
      [1, 2],
      [2, 3],
      [1, 1],
    ]);
    expect(p[0]?.operation).toBe(p[2]?.operation);
    expect(p[3]?.operation).not.toBe(p[2]?.operation);
    expect(JSON.stringify(facts)).not.toContain(secret);
  });
  it('ignores routine cancellation and keeps unresolved starts and distinct overlapping rounds', () => {
    const { facts, observe, attempt } = collect();
    const other = providerFailures(observe);
    const cancellation = { ...error, kind: 'cancelled' } as const;
    attempt(0, { ...invoked, error: cancellation }, false);
    attempt(0, { ...invoked, error: cancellation, deliveryUncertain: true }, false);
    other(0, { ...invoked, error }, false);
    other(0, success, false);
    other.complete(0, 'stop');
    attempt(0, success, false);
    attempt.complete(0, 'stop');
    const p = facts.filter((f) => f.kind === 'provider');
    expect(p.map((f) => f.reason)).toEqual(['unresolved', 'auth', 'recovered', 'recovered']);
    expect(p[0]?.operation).toBe(p[3]?.operation);
    expect(p[1]?.operation).toBe(p[2]?.operation);
    expect(p[0]?.operation).not.toBe(p[1]?.operation);
    expect(p[0]?.delivery).toBe('unknown');
  });
  it('only reports reviewed reasons, without accessing messages, causes or explanations', () => {
    const { facts, observe } = collect();
    let reads = 0;
    const getter = () => {
      reads++;
      throw new Error(secret);
    };
    for (const failure of [
      new ToolChoicePausedError(secret),
      new ToolDeniedByUserError(secret, 'user_rejected', secret),
      new ToolDeniedByUserError(secret, 'user_rejected', secret, { repeated: true }),
      new ToolCancelledError(secret),
    ])
      observeDispatchError(observe, failure);
    expect(facts).toEqual([]);
    const cases = [
      new ToolDeniedByUserError(secret, 'approval_error', secret),
      new ToolDeniedByUserError(secret, 'no_approval_hook', secret),
      new ToolDeniedByUserError(secret, 'user_rejected', secret, { denialClass: 'unavailable' }),
      new ToolPolicyError(secret, 'not_granted', secret),
      new ToolEffectConflictError(secret),
      new ToolEffectNeedsAttentionError(secret),
      new ToolNetworkOutcomeUnknownError(secret),
      new ToolCancelledError(secret, secret, {}),
      new ToolCommandStoppedError(secret, 'unverified', {}),
      new ToolArgsInvalidError(secret, [], secret),
      new UnknownToolError(secret, []),
      new ToolUnavailableError(secret, secret),
      new ToolCommandStoppedError(secret, 'timed_out', {}),
      new ToolCommandStoppedError(secret, 'start_failed', {}),
      Object.defineProperty(new ToolEffectConflictError(secret), 'code', { get: getter }),
      Object.defineProperty({}, 'code', { get: getter }),
    ];
    for (const failure of cases) {
      Object.defineProperty(failure, 'message', { get: getter });
      Object.defineProperty(failure, 'cause', { get: getter });
      observeDispatchError(observe, failure);
    }
    expect(facts.map((f) => f.reason)).toEqual([
      'approval_error',
      'no_approval_hook',
      'tool_denied',
      'tool_denied',
      'effect_conflict',
      'effect_unrecorded',
      'effect_uncertain',
      'attention',
      'attention',
      'invalid_args',
      'unknown_tool',
      'capability_unavailable',
      'timed_out',
      'start_failed',
      'execution_failed',
      'execution_failed',
    ]);
    expect(facts.every((f) => f.delivery === 'unknown')).toBe(true);
    expect(reads).toBe(0);
    expect(JSON.stringify(facts)).not.toContain(secret);
  });
  it('observes unsuccessful returns only on the original dispatch and contains faulty observers', () => {
    const { facts, observe } = collect();
    const outcome: ToolDispatchOutcome = {
      output: secret,
      mediaAttachments: markUntrusted([]),
      toolResult: markUntrusted({ type: 'tool_result', toolCallId: secret, result: secret }),
      truncated: false,
      events: {
        call: { toolId: secret, toolInput: {} },
        result: { toolId: secret, success: false, outputSummary: secret },
      },
    };
    observeDispatchResult(observe, { ...outcome, replayed: true });
    observeDispatchResult(observe, { ...outcome, mcpErrorObserved: true });
    observeDispatchResult(observe, {
      ...outcome,
      events: { ...outcome.events, result: { ...outcome.events.result, success: true } },
    });
    observeDispatchResult(observe, outcome);
    expect(facts).toEqual([{ kind: 'tool', reason: 'returned_failure', delivery: 'unknown' }]);
    observeDispatchResult(observe, outcome, true);
    expect(facts.at(-1)).toEqual({ kind: 'tool', reason: 'network_response', delivery: 'unknown' });
    observeDispatchResult(() => {
      throw new Error(secret);
    }, outcome);
    observeDispatchResult(() => Promise.reject(new Error(secret)), outcome);
  });
});
