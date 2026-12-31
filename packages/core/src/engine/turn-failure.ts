import type { StopReason } from '@relavium/shared';
import type { AttemptRecord } from '@relavium/llm';
import { ToolChoicePausedError, ToolDispatchError } from '../tools/errors.js';
import type { ToolDispatchOutcome } from '../tools/types.js';

/** ADR-0234. A symbol lives only for this request, even with parallel nodes.
 * Hosts may number it locally. It contains no run, tool or provider data. */
export type TurnFailureObservation =
  | { readonly kind: 'receipt'; readonly reason: 'late'; readonly delivery: 'unknown' }
  | {
      readonly kind: 'provider';
      readonly operation: symbol;
      readonly occurrence: number;
      readonly attempt: number;
      readonly reason:
        | 'preparation'
        | 'auth'
        | 'rate_limit'
        | 'overloaded'
        | 'timeout'
        | 'transport'
        | 'protocol'
        | 'bad_request'
        | 'context_overflow'
        | 'content_filter'
        | 'unknown'
        | 'unresolved'
        | 'recovered';
      readonly delivery: 'not_sent' | 'refused' | 'received' | 'partial' | 'unknown';
    }
  | {
      readonly kind: 'tool';
      readonly reason:
        | 'invalid_args'
        | 'unknown_tool'
        | 'capability_unavailable'
        | 'tool_denied'
        | 'approval_error'
        | 'no_approval_hook'
        | 'effect_conflict'
        | 'effect_unrecorded'
        | 'effect_uncertain'
        | 'execution_failed'
        | 'timed_out'
        | 'start_failed'
        | 'attention'
        | 'network_response'
        | 'returned_failure';
      readonly delivery: 'not_sent' | 'unknown';
    };
export type TurnFailureObserver = (fact: TurnFailureObservation) => void | Promise<void>;

function data(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object') return;
  const field = Object.getOwnPropertyDescriptor(value, key);
  return field && Object.hasOwn(field, 'value') ? field.value : undefined;
}
function observe(
  observer: TurnFailureObserver,
  classify: () => TurnFailureObservation | undefined,
) {
  try {
    const fact = classify();
    if (!fact) return;
    const result: unknown = observer(fact);
    if (result !== undefined) void Promise.resolve(result).catch(() => undefined);
  } catch {
    // No observer or classification failure may enter accounting or dispatch.
  }
}

function providerReason(record: AttemptRecord) {
  const reason = data(record.error, 'kind');
  if (reason === 'cancelled') return record.deliveryUncertain ? 'unresolved' : undefined;
  if (!record.providerInvoked) return record.deliveryUncertain ? 'unresolved' : 'preparation';
  switch (reason) {
    case 'auth':
    case 'rate_limit':
    case 'overloaded':
    case 'timeout':
    case 'transport':
    case 'protocol':
    case 'bad_request':
    case 'context_overflow':
    case 'content_filter':
      return reason;
    default:
      return 'unknown';
  }
}

/** Constructed only for a subscribed turn. Each tool round calls the chain once.
 * The physical predecessor of native repair shares the positional number.
 * Its receipt and a skipped route do not represent further attempts. */
export function providerFailures(observer: TurnFailureObserver) {
  let operation: symbol | undefined;
  let round = -1;
  let occurrence = 0;
  // A successful transport receipt can carry a filtered or failed stop.
  // Hold only the attempt number until the normalized response arrives.
  let received: number | undefined;
  const attempt = (current: number, record: AttemptRecord, refused: boolean | undefined) => {
    if (record.receiptFinal || record.outcome === 'skipped') return;
    observe(observer, () => {
      if (round !== current) {
        round = current;
        operation = undefined;
        occurrence = 0;
      }
      received = undefined;
      if (record.outcome === 'succeeded') {
        received = record.attemptNumber;
        return;
      }
      const reason = providerReason(record);
      if (!reason) return;
      operation ??= Symbol();
      const deliveryState = () => {
        if (record.deliveryUncertain) return 'unknown';
        if (refused) return 'refused';
        if (record.contentReceived) return 'partial';
        if (record.providerInvoked) return 'unknown';
        return 'not_sent';
      };
      return {
        kind: 'provider',
        operation,
        occurrence: ++occurrence,
        attempt: record.attemptNumber,
        reason,
        delivery: deliveryState(),
      };
    });
  };
  attempt.complete = (current: number, stop: StopReason) => {
    observe(observer, () => {
      if (current !== round || received === undefined) return;
      const number = received;
      received = undefined;
      const resolveReason = () => {
        if (stop === 'content_filter') return 'content_filter';
        if (stop === 'error') return 'unknown';
        return 'recovered';
      };
      const reason = resolveReason();
      if (reason === 'recovered' && operation === undefined) return;
      operation ??= Symbol();
      return {
        kind: 'provider',
        operation,
        occurrence: ++occurrence,
        attempt: number,
        reason,
        delivery: 'received',
      };
    });
  };
  return attempt;
}

function dispatchReason(error: unknown) {
  if (error instanceof ToolChoicePausedError) return;
  if (!(error instanceof ToolDispatchError)) return 'execution_failed';
  const code = data(error, 'code');
  switch (code) {
    case 'cancelled':
      return data(error, 'managedCommandAttention') === undefined ? undefined : 'attention';
    case 'unverified':
      return 'attention';
    case 'tool_denied': {
      const reason = data(error, 'reason');
      if (
        reason === 'user_rejected' &&
        (data(error, 'repeated') === true || data(error, 'denialClass') === 'user')
      )
        return;
      if (reason === 'approval_error' || reason === 'no_approval_hook') return reason;
      return code;
    }
    case 'unknown_tool':
    case 'invalid_args':
    case 'capability_unavailable':
    case 'effect_conflict':
    case 'effect_unrecorded':
    case 'effect_uncertain':
    case 'timed_out':
    case 'start_failed':
      return code;
    default:
      return 'execution_failed';
  }
}
export function observeDispatchError(observer: TurnFailureObserver, error: unknown) {
  observe(observer, () => {
    const reason = dispatchReason(error);
    if (!reason) return;
    return {
      kind: 'tool',
      reason,
      delivery:
        error instanceof ToolDispatchError && data(error, 'refusedBeforeSend') === true
          ? 'not_sent'
          : 'unknown',
    };
  });
}
export function observeLateReceipt(observer: TurnFailureObserver) {
  observe(observer, () => ({ kind: 'receipt', reason: 'late', delivery: 'unknown' }));
}
export function observeDispatchResult(
  observer: TurnFailureObserver,
  outcome: ToolDispatchOutcome,
  network = false,
) {
  observe(observer, () =>
    !outcome.replayed && !outcome.mcpErrorObserved && outcome.events.result.success === false
      ? {
          kind: 'tool',
          reason: network ? 'network_response' : 'returned_failure',
          delivery: 'unknown',
        }
      : undefined,
  );
}
