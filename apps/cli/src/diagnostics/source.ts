import { AsyncLocalStorage } from 'node:async_hooks';
import type { DiagnosticFact, DiagnosticSite } from '@relavium/shared';
import type { TurnFailureObservation } from '@relavium/core';
import type { DiagnosticController } from './controller.js';

export interface Slot {
  current?: DiagnosticController;
}
interface Observer {
  emit: (value: DiagnosticFact) => void;
  operation: (key: symbol, recovery: boolean) => number | undefined;
  stream: (key: object) => number | undefined;
}
const observation = new AsyncLocalStorage<Observer>();

/** Context supplies passive classified facts only. No review, enable, stop,
 * preview or storage operation is available to the producers. */
export function duringCommand<T>(slot: Slot, body: () => T) {
  return observation.run(
    {
      emit: (value) => slot.current?.observe(value),
      operation: (key, recovery) => slot.current?.queue?.operation(key, recovery),
      stream: (key) => slot.current?.queue?.stream(key),
    },
    body,
  );
}
export function incident(site: DiagnosticSite, evidence?: Omit<DiagnosticFact, 'site'>) {
  try {
    observation.getStore()?.emit({ site, ...evidence });
  } catch {
    /* Preserve the original outcome. */
  }
}
export function stamped(
  stream: object,
  sequence: number,
  event: NonNullable<DiagnosticFact['event']>,
  site: DiagnosticSite,
) {
  try {
    const target = observation.getStore();
    const number = target?.stream(stream);
    if (number !== undefined) target?.emit({ site, stream: number, sequence, event });
  } catch {
    /* No delivery or stream control. */
  }
}
const toolSites = {
  invalid_args: 'tool_invalid',
  unknown_tool: 'tool_unavailable',
  capability_unavailable: 'tool_unavailable',
  tool_denied: 'access_failed',
  approval_error: 'approval_failed',
  no_approval_hook: 'approval_missing',
  effect_conflict: 'effect_conflict',
  effect_unrecorded: 'effect_unrecorded',
  effect_uncertain: 'effect_uncertain',
  execution_failed: 'tool_failed',
  timed_out: 'command_timeout',
  start_failed: 'sandbox_failed',
  attention: 'command_attention',
  returned_failure: 'tool_failed',
} satisfies Record<Extract<TurnFailureObservation, { kind: 'tool' }>['reason'], DiagnosticSite>;
const providerSites = {
  preparation: 'provider_preparation',
  auth: 'provider_refused',
  rate_limit: 'provider_limited',
  overloaded: 'provider_overloaded',
  timeout: 'provider_timeout',
  transport: 'provider_transport',
  protocol: 'provider_protocol',
  bad_request: 'provider_request',
  context_overflow: 'provider_context',
  content_filter: 'provider_filter',
  unknown: 'provider_failed',
  unresolved: 'delivery_unknown',
  recovered: 'provider_recovered',
} satisfies Record<Extract<TurnFailureObservation, { kind: 'provider' }>['reason'], DiagnosticSite>;

export function observeTurn(): { onTurnFailure?: (event: TurnFailureObservation) => void } {
  const target = observation.getStore();
  if (!target) return {};
  return {
    onTurnFailure: (event) => {
      if (event.kind === 'tool') {
        target.emit({ site: toolSites[event.reason], stage: 'tools', delivery: event.delivery });
        return;
      }
      const operation = target.operation(event.operation, event.reason === 'recovered');
      if (operation === undefined) return;
      target.emit({
        site: providerSites[event.reason],
        operation,
        attempt: event.attempt,
        occurrence: event.occurrence,
        delivery: event.delivery,
        stage: event.reason === 'preparation' ? 'admission' : 'generation',
        ...(event.reason === 'recovered' ? { recovery: 'continued' } : {}),
      });
    },
  };
}
