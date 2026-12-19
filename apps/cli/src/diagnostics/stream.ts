import type { SessionStreamHandleEvent } from '@relavium/core';
import type { DiagnosticFact, DiagnosticSite, RunEvent } from '@relavium/shared';
import { streamSink } from './source.js';

type Event = RunEvent | SessionStreamHandleEvent;
const MAX_OPEN_RECEIPTS = 256;

/** Bind once on the existing live reader. No replay or renderer subscription.
 * Projection uses only stamped, validated event fields. */
export function observeStream(source: object = {}) {
  const sink = streamSink(source);
  if (!sink) return;
  let timedOut = false;
  let lastCompletion = -1;
  // The ledger mints increasing ordinals for the whole stream. A late
  // retirement of an open partial receipt is still the same unknown call.
  // Keep only bounded numeric correlation, never a model or dispatch ID.
  const provisional = new Set<number>();
  // A failure while preparing or settling a run can name a node without a
  // preceding terminal. Keep a bounded correlation local to this reader.
  const failures = new Map<string, Extract<RunEvent, { type: 'node:failed' }>['error']['code']>();
  return (event: Event): void => {
    try {
      switch (event.type) {
        case 'cost:updated':
        case 'cost:attempt_settled':
          if (event.invocation) provisional.delete(event.invocation.ordinal);
          return;
        case 'cost:usage_disposition': {
          const { ordinal } = event.invocation;
          if (provisional.has(ordinal)) {
            if (!event.receiptPending) provisional.delete(ordinal);
            return;
          }
          if (
            event.disposition.kind === 'incomplete' &&
            sink(event.sequenceNumber, event.type, 'usage_unknown', { stage: 'settlement' }) &&
            event.receiptPending &&
            provisional.size < MAX_OPEN_RECEIPTS
          )
            provisional.add(ordinal);
          return;
        }
        case 'budget:warning':
          sink(event.sequenceNumber, event.type, 'budget_warning');
          return;
        case 'node:retrying':
          sink(event.sequenceNumber, event.type, 'node_retry', {
            attempt: event.attemptNumber,
            recovery: 'retrying',
          });
          return;
        case 'node:failed': {
          if (event.error.code === 'cancelled') return;
          const evidence = event.evidence;
          const detail: Partial<DiagnosticFact> = {};
          if (event.attemptNumber !== undefined) detail.attempt = event.attemptNumber;
          if (evidence) {
            detail.stage = evidence.stage;
            detail.delivery = evidence.send === 'received' ? 'received' : 'unknown';
          }
          if (
            sink(
              event.sequenceNumber,
              event.type,
              event.error.code === 'budget_exceeded' ? 'budget_exhausted' : 'node_failed',
              detail,
            )
          ) {
            if (failures.size < MAX_OPEN_RECEIPTS || failures.has(event.nodeId))
              failures.set(event.nodeId, event.error.code);
          }
          return;
        }
        case 'run:dispatch_blocked':
          if (event.reason === 'catalog_unavailable')
            sink(event.sequenceNumber, event.type, 'catalog_unavailable', { stage: 'admission' });
          return;
        case 'run:timeout':
          timedOut = sink(event.sequenceNumber, event.type, 'run_timeout');
          return;
        case 'run:failed':
          // A typed root node already owns this occurrence. Do not merge
          // unrelated failures merely because they occurred close together.
          if (
            (event.error.nodeId !== undefined &&
              failures.get(event.error.nodeId) === event.error.code) ||
            event.error.code === 'cancelled' ||
            (timedOut && event.error.code === 'run_timeout')
          )
            return;
          sink(
            event.sequenceNumber,
            event.type,
            event.error.code === 'budget_exceeded' ? 'budget_exhausted' : 'run_failed',
          );
          return;
        case 'session:compaction_failed':
          if (event.error.code !== 'cancelled' || event.deliveryUncertain)
            sink(
              event.sequenceNumber,
              event.type,
              'compaction_failed',
              event.deliveryUncertain ? { delivery: 'unknown' } : {},
            );
          return;
        case 'session:compaction_budget_refused':
          sink(event.sequenceNumber, event.type, 'budget_exhausted');
          return;
        case 'session:turn_completed': {
          // Session terminals are ordered within this live reader. A
          // repeated notification does not represent another attempt.
          if (event.sequenceNumber <= lastCompletion) return;
          lastCompletion = event.sequenceNumber;
          const code = event.error?.code;
          let site: DiagnosticSite | undefined;
          if (event.toolStop?.uncertain) site = 'write_uncertain';
          else if (event.deliveryUncertain) site = 'delivery_unknown';
          else if (code === 'budget_exceeded') site = 'budget_exhausted';
          else if (
            code === 'cancelled' ||
            event.stopReason === 'aborted' ||
            event.toolStop?.refusal === 'declined'
          )
            return;
          else if (code || event.stopReason !== 'stop') site = 'turn_failed';
          if (site)
            sink(
              event.sequenceNumber,
              event.type,
              site,
              event.toolStop?.uncertain || event.deliveryUncertain ? { delivery: 'unknown' } : {},
            );
          return;
        }
      }
    } catch {
      /* The consumer retains the original delivery, including sink failures. */
    }
  };
}
