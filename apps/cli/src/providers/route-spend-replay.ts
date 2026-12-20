import { isDeepStrictEqual } from 'node:util';
import {
  createRouteSpendStore,
  createModelSelectionStore,
  ModelSelectionError,
  createRunHistoryReader,
  type createSessionStore,
  spendOwnerSha256,
  spendUsageSha256,
  type Db,
} from '@relavium/db';
import type { CheckpointState } from '@relavium/core';

import { CliError } from '../process/errors.js';

type ExposureRow = ReturnType<ReturnType<typeof createRouteSpendStore>['readUsdExposure']>[number];

function sumExposure(rows: readonly ExposureRow[], reflected: (digest: string) => boolean): number {
  let amount = 0;
  for (const row of rows) {
    if (row.status === 'settled' && row.usageSha256 !== null && reflected(row.usageSha256))
      continue;
    amount += row.status === 'settled' ? (row.realized ?? row.reserved) : row.reserved;
  }
  return addRecoveredExposure(0, amount);
}

export function addRecoveredExposure(existing: number, restored: number): number {
  const amount = existing + restored;
  if (!Number.isSafeInteger(amount) || amount < 0)
    throw new CliError(
      'invalid_invocation',
      'The retained provider spending could not be verified.',
    );
  return amount;
}

/** Include a route receipt until the matching realized run event acknowledges its charge. */
export function restoreRunRouteExposure(db: Db, runId: string, sequence: number): number {
  const store = createRouteSpendStore(db);
  const rows = store.readUsdExposure(spendOwnerSha256({ kind: 'run', id: runId }));
  if (rows.length === 0) return 0;
  const keys = new Set(
    rows.flatMap(({ usageSha256, status }) =>
      status === 'settled' && usageSha256 !== null ? [usageSha256] : [],
    ),
  );
  const reflected = new Set<string>();
  if (keys.size > 0)
    createRunHistoryReader(db).visitRunEventsForReplay(runId, (event) => {
      if (
        event.sequenceNumber > sequence ||
        event.type !== 'cost:attempt_settled' ||
        event.invocation === undefined ||
        event.priced === false
      )
        return;
      const digest = spendUsageSha256(event.invocation);
      if (keys.has(digest)) reflected.add(digest);
    });
  return sumExposure(rows, (digest) => reflected.has(digest));
}

type DispatchCheckpoint = Pick<
  CheckpointState,
  'nodeStates' | 'providerManagedDispatches' | 'unresolvedDispatches'
> &
  Partial<Pick<CheckpointState, 'pendingMediaJobs' | 'catalogAdmissionVersion'>>;

/** A missing or paused checkpoint node does not prove its previous paid send completed. */
export function assertNoRunRouteRedispatch(
  db: Db,
  runId: string,
  checkpoint: DispatchCheckpoint,
): void {
  const refusal = runRouteRedispatchRefusal(db, runId, checkpoint);
  if (refusal) throw refusal;
}

/** The initial read can distinguish a live owner from an abandoned send.
 * Database and data integrity errors always propagate normally. */
export function runRouteRedispatchRefusal(
  db: Db,
  runId: string,
  checkpoint: DispatchCheckpoint,
): CliError | undefined {
  const store = createRouteSpendStore(db);
  const jobs = new Set(checkpoint.pendingMediaJobs?.map((job) => job.nodeId));
  const interrupted = new Set([
    ...(checkpoint.providerManagedDispatches ?? []),
    ...(checkpoint.unresolvedDispatches ?? []),
  ]);
  // The unmarked CLI record carries no proof of the original account.
  // Reject before preparing a mixed leg, including on the under-lease read.
  if (
    checkpoint.catalogAdmissionVersion === undefined &&
    jobs.size > 0 &&
    [...interrupted].some((id) => !jobs.has(id))
  ) {
    return new CliError(
      'invalid_invocation',
      'This run remains parked. Its history cannot verify the original provider account. Check the job and any charges with that provider before starting a new run.',
    );
  }
  const nodes = [
    ...store.readPossiblyDispatchedRunNodes(spendOwnerSha256({ kind: 'run', id: runId })),
    ...interrupted,
  ];
  if (
    nodes.some((id) => {
      // A durable job permits a status read. The engine will restore its original handle.
      if (id === null) return true;
      if (jobs.has(id)) return false;
      const status = checkpoint.nodeStates.get(id)?.status;
      return status === undefined || status === 'paused';
    })
  ) {
    return new CliError(
      'invalid_invocation',
      'A provider request may already have been charged before this run stopped. Inspect the run and start a new run only after reconciling the charge.',
    );
  }
  return undefined;
}

/** A receipt remains exposed until the exact realized charge commits to session history. */
export function restoreSessionRouteExposure(db: Db, sessionId: string): number {
  const store = createRouteSpendStore(db);
  const rows = store.readUsdExposure(spendOwnerSha256({ kind: 'session', id: sessionId }));
  return sumExposure(
    rows.filter((row) => row.sessionCostAcknowledgedAt === null),
    () => false,
  );
}

/** Read the session money and its route acknowledgments in one SQLite snapshot. */
export function loadSessionSpendSnapshot(
  db: Db,
  store: Pick<ReturnType<typeof createSessionStore>, 'loadFull'>,
  id: string,
) {
  return db.transaction(() => {
    const loaded = store.loadFull(id);
    if (loaded !== undefined && loaded.session.agentSnapshot === undefined) {
      try {
        if (
          createModelSelectionStore(db).read({ scope: 'session', ownerId: id }).selection !== null
        )
          throw new CliError(
            'invalid_invocation',
            'This conversation uses a protected model selection. Use a compatible version to resume it. History is unchanged.',
          );
      } catch (error) {
        if (error instanceof ModelSelectionError)
          throw new CliError(
            'invalid_invocation',
            'This saved model selection cannot be read. Check the client version before resuming.',
          );
        throw error;
      }
    }
    return loaded === undefined
      ? undefined
      : {
          ...loaded,
          recoveredRouteExposure: restoreSessionRouteExposure(db, id),
        };
  });
}

export function readNativeCreditSpending(db: Db, kind: 'run' | 'session', id: string) {
  return createRouteSpendStore(db).nativeCreditSpending(spendOwnerSha256({ kind, id }));
}

export function verifyAdoptedSessionSpend(
  db: Db,
  store: Pick<ReturnType<typeof createSessionStore>, 'loadFull'>,
  id: string,
  expected: {
    readonly cumulativeCostMicrocents: number;
    readonly conservativeCostMicrocents: number;
  },
  nextSequence: number,
  observed: Pick<NonNullable<ReturnType<typeof loadSessionSpendSnapshot>>, 'session' | 'messages'>,
) {
  return db.transaction(() => {
    // Re-read the whole exchange under the writer claim. An unchanged high
    // water mark says nothing about a replaced message or its restrictions.
    const loaded = store.loadFull(id);
    const session = loaded?.session;
    const sequence: unknown = db.$client
      .prepare(
        'SELECT COALESCE(MAX(sequence_number), -1) + 1 AS next FROM session_messages WHERE session_id = ?',
      )
      .get(id);
    if (
      loaded === undefined ||
      session === undefined ||
      !isDeepStrictEqual(loaded.messages, observed.messages) ||
      // Compare the parsed record, including workspace, scope and agent identity.
      // A change can narrow authority without advancing the message sequence.
      !isDeepStrictEqual(session, observed.session) ||
      session.totalCostMicrocents !== expected.cumulativeCostMicrocents ||
      addRecoveredExposure(
        session.totalConservativeMicrocents,
        restoreSessionRouteExposure(db, id),
      ) !== expected.conservativeCostMicrocents ||
      typeof sequence !== 'object' ||
      sequence === null ||
      !('next' in sequence) ||
      sequence.next !== nextSequence
    )
      throw new CliError(
        'invalid_invocation',
        'The conversation changed while it was opening. Resume it again.',
      );
    return loaded.messages;
  });
}
