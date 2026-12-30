import { randomUUID } from 'node:crypto';
import { RUN_LEASE_TTL_MS, canonicalJson, type RunEvent } from '@relavium/shared';
import {
  compositionDescendants,
  compositionInvocationDigest,
  createEffectJournalStore,
  createRunHistoryStore,
  loadCompositionSnapshot,
  loadRunSnapshot,
  type CompositionClosure,
  type Db,
  type RunHistoryStore,
} from '@relavium/db';
import { compositionOutboxPath, createFileTerminalOutbox } from '../engine/terminal-outbox.js';
import { readHistoryCheckpoint } from '../engine/checkpointer.js';
import { CliError } from '../process/errors.js';

function refuse(): never {
  throw new CliError(
    'invalid_invocation',
    'This tree changed, is still in use or has unresolved charges. Review its history before closing it.',
  );
}
function terminal(store: RunHistoryStore, runId: string) {
  let result: RunEvent | undefined;
  store.visitRunEventsForReplay(runId, (event) => {
    if (
      event.type === 'run:completed' ||
      event.type === 'run:failed' ||
      event.type === 'run:cancelled'
    )
      result = event;
  });
  return result;
}

// An append can commit just before a crash prevents its tombstone.
// Ordinary startup may acknowledge that exact duplicate. It cannot
// synthesize, repair or otherwise write a workflow event.
export async function clearCommittedTreeTerminals(store: RunHistoryStore, path: string) {
  const held = createFileTerminalOutbox(compositionOutboxPath(path));
  for (const event of await held.list()) {
    if (!event.runId || store.leases.read(event.runId)?.live) continue;
    const cp = readHistoryCheckpoint(store, event.runId);
    if (cp?.catalogAdmissionVersion !== 3) continue;
    const saved = terminal(store, event.runId);
    if (saved && canonicalJson(saved) === canonicalJson(event)) await held.remove(event.runId);
  }
}

/** Retire the exact tree shown to the operator. No credentials, runner,
 * workflow file reads or new dispatches are involved. */
export async function reviewTreeClosure(db: Db, projectRoot: string, runId: string, path: string) {
  const root = loadRunSnapshot(db, runId);
  if (!root || root.projectRoot !== projectRoot || root.catalogAdmissionVersion !== 3)
    return refuse();
  const { planDigest, snapshotJson } = loadCompositionSnapshot(db, runId);
  const inputs: unknown = JSON.parse(root.inputJson);
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return refuse();
  const composition = {
    planDigest,
    snapshotJson,
    runId,
    ancestors: [],
    invocationDigest: compositionInvocationDigest(
      planDigest,
      projectRoot,
      root.workflowDefinitionSnapshot,
      Object.fromEntries(Object.entries(inputs)),
    ),
  };
  const store = createRunHistoryStore(db, {
    uuid: randomUUID,
    now: Date.now,
    composition,
    projectRoot,
    workflow: { slug: 'close', name: 'Close', definitionJson: root.workflowDefinitionSnapshot },
  });
  const journal = createEffectJournalStore(db, { uuid: randomUUID, now: Date.now });
  const held = createFileTerminalOutbox(compositionOutboxPath(path));
  async function inspect() {
    const pending = new Map((await held.list()).map((e) => [e.runId, e]));
    const rows: CompositionClosure[] = [];
    for (const member of [
      { runId, parentRunId: undefined },
      ...compositionDescendants(db, composition, projectRoot),
    ]) {
      const { runId: id, parentRunId } = member;
      const cp = readHistoryCheckpoint(store, id);
      // The v3 creation marker and position are verified by the tree
      // reader and again by the transaction. A starter predating its
      // barrier can only be cancelled after the initial owner window.
      const starter =
        cp?.catalogAdmissionVersion === undefined &&
        cp?.lastSequenceNumber === 0 &&
        cp.runStatus === 'running' &&
        Date.now() - cp.startedAtMs >= RUN_LEASE_TTL_MS;
      if (
        !cp ||
        cp.parentRunId !== parentRunId ||
        (cp.catalogAdmissionVersion !== 3 && !starter) ||
        cp.executionMode !== 'local' ||
        store.leases.read(id)?.live ||
        cp.unresolvedDispatches?.length ||
        cp.providerManagedDispatches?.length ||
        cp.pendingMediaJobs.length ||
        journal.unresolvedForRun(id).length
      )
        return refuse();
      const event = pending.get(id);
      if (starter && event && event.type !== 'run:cancelled' && event.type !== 'run:failed')
        return refuse();
      const settled = ['cancelled', 'completed', 'failed'].includes(cp.runStatus);
      if (event) {
        if (
          (event.type !== 'run:completed' &&
            event.type !== 'run:failed' &&
            event.type !== 'run:cancelled') ||
          event.parentRunId !== parentRunId
        )
          return refuse();
        if (settled) {
          const durable = terminal(store, id);
          if (!durable || canonicalJson(event) !== canonicalJson(durable)) return refuse();
        } else if (
          event.sequenceNumber <= cp.lastSequenceNumber ||
          cp.pendingDispatchHold ||
          (event.type === 'run:completed' &&
            (cp.childWaits?.size ||
              cp.pendingGates.length ||
              cp.budgetRejections.length ||
              event.totalCostMicrocents !== cp.cumulativeCostMicrocents))
        )
          return refuse();
      }
      rows.push({
        runId: id,
        settled,
        lastSequenceNumber: cp.lastSequenceNumber,
        ...(parentRunId ? { parentRunId } : {}),
        ...(cp.pendingDispatchHold ? { blocked: cp.pendingDispatchHold.sequenceNumber } : {}),
        ...(event ? { terminal: event } : {}),
      });
    }
    return rows;
  }
  const rows = await inspect();
  if (rows.every((item) => item.settled)) return refuse();
  const details = [
    'No further model calls. History and recorded charges stay available.',
    'Review ' + planDigest,
    ...rows.map(
      (row) =>
        row.runId +
        ' · ' +
        (row.settled
          ? 'finished'
          : row.terminal
            ? 'record held result'
            : row.blocked !== undefined
              ? 'abandon blocked dispatch'
              : 'cancel unfinished work'),
    ),
  ];
  let used = false;
  return {
    card: { message: 'Close this workflow tree permanently?', details, action: 'Close tree' },
    async close(signal: AbortSignal) {
      if (used) return refuse();
      used = true;
      const fresh = await inspect();
      if (canonicalJson(rows) !== canonicalJson(fresh)) return refuse();
      signal.throwIfAborted();
      store.closeTree(fresh);
      for (const row of fresh) if (row.terminal) await held.remove(row.runId);
      return terminal(store, runId) ?? refuse();
    },
  };
}
