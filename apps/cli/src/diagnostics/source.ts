import { AsyncLocalStorage } from 'node:async_hooks';
import type { DiagnosticFact, DiagnosticSite } from '@relavium/shared';
import type { TurnFailureObservation, McpCapability } from '@relavium/core';
import type { CliErrorCode } from '../process/cli-error.js';
import type { DiagnosticController } from './controller.js';

export const CLI_FAILURE_SITE: Readonly<Record<CliErrorCode, DiagnosticSite>> = {
  config_error: 'configuration_invalid',
  config_write_refused: 'access_failed',
  storage_unavailable: 'storage_failed',
  invalid_invocation: 'invocation_refused',
  not_implemented: 'invocation_refused',
  run_owned_elsewhere: 'recovery_failed',
  output_unavailable: 'output_failed',
  mcp_consent_unavailable: 'mcp_failed',
  cli_internal: 'unknown_failure',
  internal: 'command_failed',
};

export interface Slot {
  current?: DiagnosticController;
  changed?: Set<() => void>;
}
const observed = new WeakMap<Slot, WeakSet<object>>();
export function wasClassified(slot: Slot | undefined, error: unknown) {
  return (
    slot !== undefined &&
    typeof error === 'object' &&
    error !== null &&
    observed.get(slot)?.has(error) === true
  );
}
/** Mark a fresh command error that presents an observed outcome or a normal decision. */
export function propagateFailure<E extends object>(error: E): E {
  observation.getStore()?.seen.add(error);
  return error;
}
/** Transfer only an existing observation of this exact cause to its
 * presentation wrapper. Never inspect properties or follow a cause chain. */
export function relayClassification<E extends object>(cause: unknown, wrapper: E): E {
  return typeof cause === 'object' && cause !== null && observation.getStore()?.seen.has(cause)
    ? propagateFailure(wrapper)
    : wrapper;
}
export function classified<E>(
  site: DiagnosticSite,
  error: E,
  evidence?: Omit<DiagnosticFact, 'site'>,
): E {
  const target = observation.getStore();
  if (target) {
    if (typeof error === 'object' && error !== null) {
      if (target.seen.has(error)) return error;
      target.seen.add(error);
    }
    incident(site, evidence);
  }
  return error;
}
interface Observer {
  seen: WeakSet<object>;
  emit: (value: DiagnosticFact) => void;
  operation: (key: symbol, recovery: boolean) => number | undefined;
  stream: (key: object) => number | undefined;
}
const observation = new AsyncLocalStorage<Observer>();

/** Context supplies passive classified facts only. No review, enable, stop,
 * preview or storage operation is available to the producers. */
export function duringCommand<T>(slot: Slot, body: () => T) {
  const seen = new WeakSet<object>();
  observed.set(slot, seen);
  return observation.run(
    {
      seen,
      emit: (value) => slot.current?.observe(value),
      operation: (key, recovery) => slot.current?.queue?.operation(key, recovery),
      stream: (key) => slot.current?.queue?.stream(key),
    },
    body,
  );
}
// A terminal's native stream predates command activation. Restore only
// this passive observer, including for asynchronous work started by Ink.
export function captureCommandObservation() {
  const owner = observation.getStore();
  return owner ? <T>(body: () => T) => observation.run(owner, body) : undefined;
}
export function incident(site: DiagnosticSite, evidence?: Omit<DiagnosticFact, 'site'>) {
  try {
    observation.getStore()?.emit({ site, ...evidence });
  } catch {
    /* Preserve the original outcome. */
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
  network_response: 'network_failed',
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
      if (event.kind === 'receipt') {
        target.emit({ site: 'receipt_late', stage: 'settlement' });
        return;
      }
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
export function streamSink(source: object) {
  const observer = observation.getStore();
  if (!observer) return;
  return (
    sequence: number,
    event: NonNullable<DiagnosticFact['event']>,
    site: DiagnosticSite,
    details: Partial<Omit<DiagnosticFact, 'site' | 'stream' | 'sequence' | 'event'>> = {},
  ) => {
    const stream = observer.stream(source);
    if (stream === undefined) return false;
    observer.emit({ site, stream, sequence, event, ...details });
    return true;
  };
}
/** Local MCP can fulfil the call while reporting an application error.
 * The dispatch owner still handles throws and network receipts. */
export function observeMcp(capability: McpCapability): McpCapability {
  const target = observation.getStore();
  if (!target) return capability;
  const returned = (output: unknown) => {
    try {
      const descriptor =
        output !== null && typeof output === 'object'
          ? Object.getOwnPropertyDescriptor(output, 'isError')
          : undefined;
      if (descriptor && Object.hasOwn(descriptor, 'value') && descriptor.value === true)
        target.emit({ site: 'mcp_returned_error', stage: 'tools', delivery: 'received' });
    } catch {
      /* A host response never gains control of the observer. */
    }
    return output;
  };
  const discovered = capability.callDiscovered?.bind(capability);
  return {
    call: (...args) => capability.call(...args).then(returned),
    ...(discovered
      ? {
          callDiscovered: (...args: Parameters<typeof discovered>) =>
            discovered(...args).then(returned),
        }
      : {}),
  };
}
