import { isDeepStrictEqual } from 'node:util';
import {
  loadRunSnapshot,
  createPrivateRunCustody,
  createRunHistoryReader,
  type Db,
} from '@relavium/db';
import { CATALOG_ADMISSION_VERSIONS } from '@relavium/shared';
import { PrivateRunSourceStore } from '../authoring/private-run-source.js';
import { readHistoryCheckpoint } from '../engine/checkpointer.js';
import { readHeldTerminalRunIds } from '../engine/terminal-outbox.js';
import { terminalOutboxPath } from '../history/open.js';
import { CliError } from '../process/errors.js';
import { abandonProtectedDispatch } from './abandon-dispatch.js';

function refuse(): never {
  throw new CliError(
    'invalid_invocation',
    'Private delivery unavailable, changed or still in use. Check the owner, run and pending charges.',
  );
}

const opaqueRun = /^[0-9a-f-]{36}$/u;
export function privateDeliveryList(db: Db, ownerSessionId: string): string {
  const { entries: rows, more } = createPrivateRunCustody(db).page(ownerSessionId);
  if (!rows.length) return 'No private deliveries for that chat.';
  const lines = rows.map((row) => {
    if (!opaqueRun.test(row.runId)) return refuse();
    return (
      row.runId +
      '  ' +
      (row.state === 'pending'
        ? 'reserved'
        : row.state === 'retiring'
          ? 'cleanup pending'
          : 'run recorded')
    );
  });
  if (more) lines.push('More deliveries remain. Finish cleanup and list again.');
  return lines.join('\n');
}

/** The terminal operator can give up an exact delivery without reopening
 * a missing workspace. Never read or display its contents, resolve a route,
 * answer a gate or release scratch as a side effect of cancellation. */
export function reviewPrivateClosure(
  db: Db,
  home: string,
  runId: string,
  ownerSessionId: string,
  assertAdmitting: () => void,
) {
  const custody = createPrivateRunCustody(db);
  const reader = createRunHistoryReader(db);
  const inspect = () => {
    assertAdmitting();
    if (readHeldTerminalRunIds(terminalOutboxPath(home)).has(runId)) refuse();
    return db.transaction(() => {
      const receipt = custody.lookup(ownerSessionId, runId);
      if (!receipt || receipt.ownerSessionId !== ownerSessionId || !opaqueRun.test(receipt.runId))
        return refuse();
      if ((reader.loadRunLeases([runId]).get(runId)?.expiresAt ?? 0) > Date.now()) return refuse();
      if (receipt.state === 'pending') return { receipt, reason: 'cancel-start' as const };
      if (receipt.state === 'retiring') return { receipt, reason: 'finish-retirement' as const };
      const cp = readHistoryCheckpoint(reader, runId);
      if (
        !cp ||
        loadRunSnapshot(db, runId)?.catalogAdmissionVersion !==
          CATALOG_ADMISSION_VERSIONS.textData ||
        cp.executionMode !== 'local' ||
        cp.pendingMediaJobs.length
      )
        return refuse();
      const sequence = cp.lastSequenceNumber;
      if (cp.catalogAdmissionVersion !== CATALOG_ADMISSION_VERSIONS.textData) {
        // A failed barrier append may already have claimed seq 1.
        // Only the direct terminal can retire this exact v2 reservation.
        if (
          cp.catalogAdmissionVersion !== undefined ||
          sequence > 2 ||
          !['failed', 'cancelled'].includes(cp.runStatus)
        )
          return refuse();
        const events = reader.loadRunEventLogForReplay(runId);
        if (
          events.length !== 2 ||
          events[0]?.type !== 'run:started' ||
          events[0].sequenceNumber !== 0 ||
          events[1]?.type !== 'run:' + cp.runStatus
        )
          return refuse();
      }
      if (['completed', 'failed', 'cancelled'].includes(cp.runStatus))
        return { receipt, reason: 'discard-result' as const, sequence, status: cp.runStatus };
      if (!['paused', 'running'].includes(cp.runStatus) || cp.budgetRejections.length)
        return refuse();
      if (cp.pendingDispatchHold?.sequenceNumber === sequence)
        return { receipt, reason: 'hold' as const, sequence };
      if (!cp.pendingDispatchHold && (cp.releasedDispatchBasis?.length || cp.pendingGates.length))
        return { receipt, reason: 'interrupt' as const, sequence };
      return refuse();
    });
  };
  const plan = inspect();
  const cancel = plan.reason === 'hold' || plan.reason === 'interrupt';
  const store = new PrivateRunSourceStore({
    home,
    ownerSessionId,
    workspaceDir: refuse,
    providers: refuse,
    currentDraft: () => undefined,
    canPrepare: () => true,
    canDispatch: () => false,
    assertAdmitting,
  });
  let used = false;
  return {
    card: {
      message: cancel
        ? 'Cancel this private workflow permanently?'
        : 'Remove this private delivery and temporary definition?',
      action: cancel ? 'Cancel workflow' : 'Remove delivery',
      details: [
        'Private workflow ' + runId,
        'Invocation ' + plan.receipt.invocationDigest,
        ...('sequence' in plan ? ['History revision ' + String(plan.sequence)] : []),
        cancel
          ? 'No gate answer or new requests. Charges may still settle.'
          : 'This removes access in the original chat. Run history and charges remain.',
        cancel
          ? 'To release temporary files, review again after settlement.'
          : 'No workflow or model calls.',
      ],
    },
    notice: cancel
      ? 'Workflow cancelled. Review again after settlement to remove the delivery.'
      : 'Private delivery removed. Run history and recorded charges retained.',
    async close(signal: AbortSignal) {
      if (used) return refuse();
      used = true;
      signal.throwIfAborted();
      if (!isDeepStrictEqual(plan, inspect())) return refuse();
      if (plan.reason === 'hold' || plan.reason === 'interrupt') {
        await abandonProtectedDispatch(
          db,
          plan.reason === 'hold'
            ? {
                runId,
                reviewedBlockedSequence: plan.sequence,
                privateReview: { store, receipt: plan.receipt, lastSequenceNumber: plan.sequence },
              }
            : {
                runId,
                released: { store, receipt: plan.receipt, lastSequenceNumber: plan.sequence },
              },
          signal,
        );
      } else {
        await store.settle(db, plan.receipt, plan.reason);
      }
    },
  };
}
