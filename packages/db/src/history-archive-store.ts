import { isDeepStrictEqual } from 'node:util';

import { RelaviumError, UsageCoverageFold } from '@relavium/shared';
import { and, asc, desc, eq, gt, inArray, isNull } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { hasUnsettledHistoryEffect } from './effect-journal-store.js';
import { isRetryableLockError } from './retry.js';
import {
  createRunHistoryReader,
  isCorruptRunEventError,
  isUnreadableRunEventLogError,
} from './run-history-store.js';
import {
  agentSessions,
  historyArchives,
  runLeases,
  runs,
  sessionUsageInvocations,
} from './schema.js';
import { withSessionUsageWrite } from './session-usage-write.js';

export class HistoryArchiveError extends RelaviumError {
  constructor(
    readonly code: 'busy' | 'changed' | 'storage',
    options?: ErrorOptions,
  ) {
    super('Local history maintenance was refused.', options);
    this.name = 'HistoryArchiveError';
  }
}

export interface HistoryArchiveCounts {
  readonly sessionCount: number;
  readonly runCount: number;
}

export interface HistoryArchive extends HistoryArchiveCounts {
  readonly id: string;
  readonly archivedAt: number;
}

export interface HistoryArchiveResult {
  readonly archive: HistoryArchive;
  readonly connectionVerified: boolean;
}

export interface PreparedHistoryArchive extends HistoryArchiveCounts {
  readonly excluded: number;
  publish(): HistoryArchiveResult;
}

export interface HistoryArchiveStore {
  list(): readonly HistoryArchive[];
  prepare(): PreparedHistoryArchive;
  restore(reviewed: HistoryArchive): HistoryArchiveResult;
}

/** A normally opened WAL connection refuses EXCLUSIVE acquisition while another connection holds it. */
function exclusive<T>(db: Db, operation: () => T): { value: T; connectionVerified: boolean } {
  const client = db.$client;
  if (client.inTransaction) throw new HistoryArchiveError('storage');
  if (client.memory) return { value: operation(), connectionVerified: true };
  const timeout: unknown = client.pragma('busy_timeout', { simple: true });
  if (
    typeof timeout !== 'number' ||
    !Number.isSafeInteger(timeout) ||
    timeout < 0 ||
    client.pragma('journal_mode', { simple: true }) !== 'wal' ||
    client.pragma('locking_mode', { simple: true }) !== 'normal'
  )
    throw new HistoryArchiveError('storage');
  client.pragma('busy_timeout = 0');
  let connectionVerified = false;
  let acquired = false;
  let value: T;
  try {
    client.pragma('main.locking_mode = EXCLUSIVE');
    // Acquire before entering the publisher. EXCLUSIVE mode retains the lock after COMMIT.
    client.transaction(() => {}).immediate();
    acquired = true;
    value = operation();
  } catch (cause) {
    if (!acquired && isRetryableLockError(cause)) throw new HistoryArchiveError('busy', { cause });
    throw cause;
  } finally {
    try {
      client.pragma('main.locking_mode = NORMAL');
      // The pragma alone leaves the lock held until the connection accesses the database.
      if (acquired) client.pragma('main.schema_version', { simple: true });
      client.pragma(`busy_timeout = ${String(timeout)}`);
      connectionVerified = client.pragma('locking_mode', { simple: true }) === 'normal';
    } catch {
      // The transaction may already be committed. Qualify the receipt independently of that outcome.
      connectionVerified = false;
    }
  }
  return { value, connectionVerified };
}

interface ArchiveMember {
  readonly id: string;
  readonly updatedAt: number;
}

const ARCHIVABLE_RUNS = ['completed', 'failed', 'cancelled'] as const;

export function createHistoryArchiveStore(
  db: Db,
  projectRoot: string,
  deps: {
    readonly uuid: () => string;
    readonly now: () => number;
    readonly heldRuns: () => ReadonlySet<string>;
  },
): HistoryArchiveStore {
  const reader = createRunHistoryReader(db);
  const visibleSessions = and(
    eq(agentSessions.workingDir, projectRoot),
    isNull(agentSessions.deletedAt),
    isNull(agentSessions.historyArchiveId),
  );
  const visibleRuns = and(
    eq(runs.projectRoot, projectRoot),
    isNull(runs.deletedAt),
    isNull(runs.historyArchiveId),
  );
  const restorable = and(
    eq(historyArchives.projectRoot, projectRoot),
    isNull(historyArchives.restoredAt),
  );

  function runUsageSettled(runId: string): boolean {
    const fold = new UsageCoverageFold();
    try {
      const owner = reader.visitRunEventsForReplay(runId, (event) => fold.apply(event), {
        streamingIncluded: false,
      });
      return (
        owner !== undefined &&
        fold.retainedInvocations === 0 &&
        fold.snapshot().coverage.pendingInvocations === 0
      );
    } catch (cause) {
      if (isCorruptRunEventError(cause) || isUnreadableRunEventLogError(cause)) return false;
      throw cause;
    }
  }

  function selection(tx: TxDb) {
    const held = deps.heldRuns();
    const now = deps.now();
    const savedSessions = tx
      .select({
        id: agentSessions.id,
        updatedAt: agentSessions.updatedAt,
        status: agentSessions.status,
        pending: agentSessions.usagePendingInvocations,
        conservative: agentSessions.totalConservativeMicrocents,
        usageRevision: agentSessions.usageMutationRevision,
        acknowledged: agentSessions.usageAckRevision,
      })
      .from(agentSessions)
      .where(visibleSessions)
      .orderBy(asc(agentSessions.id))
      .all();
    const savedRuns = tx
      .select({
        id: runs.id,
        updatedAt: runs.updatedAt,
        status: runs.status,
        expiresAt: runLeases.expiresAt,
      })
      .from(runs)
      .leftJoin(runLeases, and(eq(runLeases.runId, runs.id), gt(runLeases.expiresAt, now)))
      .where(visibleRuns)
      .orderBy(asc(runs.id))
      .all();
    const sessions: ArchiveMember[] = savedSessions
      .filter(
        (row) =>
          row.status === 'ended' &&
          row.pending === 0 &&
          row.conservative === 0 &&
          row.usageRevision === row.acknowledged &&
          tx
            .select({ id: sessionUsageInvocations.sessionId })
            .from(sessionUsageInvocations)
            .where(eq(sessionUsageInvocations.sessionId, row.id))
            .get() === undefined &&
          !hasUnsettledHistoryEffect(tx, 'session', row.id),
      )
      .map(({ id, updatedAt }) => ({ id, updatedAt }));
    const workflowRuns: ArchiveMember[] = savedRuns
      .filter(
        (row) =>
          ARCHIVABLE_RUNS.some((status) => status === row.status) &&
          row.expiresAt === null &&
          !held.has(row.id) &&
          !hasUnsettledHistoryEffect(tx, 'run', row.id) &&
          runUsageSettled(row.id),
      )
      .map(({ id, updatedAt }) => ({ id, updatedAt }));
    return {
      sessions,
      workflowRuns,
      excluded: savedSessions.length + savedRuns.length - sessions.length - workflowRuns.length,
    };
  }

  return {
    list: () =>
      db
        .select({
          id: historyArchives.id,
          archivedAt: historyArchives.archivedAt,
          sessionCount: historyArchives.sessionCount,
          runCount: historyArchives.runCount,
        })
        .from(historyArchives)
        .where(restorable)
        .orderBy(desc(historyArchives.archivedAt), desc(historyArchives.id))
        .all(),
    prepare: () => {
      const plan = db.transaction(selection);
      const sessionIds = plan.sessions.map(({ id }) => id);
      const runIds = plan.workflowRuns.map(({ id }) => id);
      const counts = { sessionCount: sessionIds.length, runCount: runIds.length };
      return {
        ...counts,
        excluded: plan.excluded,
        publish() {
          if (counts.sessionCount + counts.runCount === 0) throw new HistoryArchiveError('changed');
          const result = exclusive(db, () =>
            withSessionUsageWrite(db, sessionIds, (tx) => {
              if (!isDeepStrictEqual(selection(tx), plan)) throw new HistoryArchiveError('changed');
              const archive = { ...counts, id: deps.uuid(), archivedAt: deps.now() };
              tx.insert(historyArchives)
                .values({ ...archive, projectRoot })
                .run();
              // Keep statements below SQLite's bound-parameter limit on every supported build.
              let storedSessions = 0;
              for (let index = 0; index < sessionIds.length; index += 200) {
                storedSessions += tx
                  .update(agentSessions)
                  .set({ deletedAt: archive.archivedAt, historyArchiveId: archive.id })
                  .where(
                    and(
                      visibleSessions,
                      inArray(agentSessions.id, sessionIds.slice(index, index + 200)),
                    ),
                  )
                  .run().changes;
              }
              let storedRuns = 0;
              for (let index = 0; index < runIds.length; index += 200) {
                storedRuns += tx
                  .update(runs)
                  .set({ deletedAt: archive.archivedAt, historyArchiveId: archive.id })
                  .where(and(visibleRuns, inArray(runs.id, runIds.slice(index, index + 200))))
                  .run().changes;
              }
              if (storedSessions !== counts.sessionCount || storedRuns !== counts.runCount)
                throw new HistoryArchiveError('changed');
              return archive;
            }),
          );
          return { archive: result.value, connectionVerified: result.connectionVerified };
        },
      };
    },
    restore: (reviewed) => {
      const { id } = reviewed;
      const result = exclusive(db, () => {
        const archive = db
          .select()
          .from(historyArchives)
          .where(and(restorable, eq(historyArchives.id, id)))
          .get();
        if (
          archive === undefined ||
          archive.archivedAt !== reviewed.archivedAt ||
          archive.sessionCount !== reviewed.sessionCount ||
          archive.runCount !== reviewed.runCount
        )
          throw new HistoryArchiveError('changed');
        const sessionScope = and(
          eq(agentSessions.workingDir, projectRoot),
          eq(agentSessions.historyArchiveId, id),
          eq(agentSessions.deletedAt, archive.archivedAt),
        );
        const runScope = and(
          eq(runs.projectRoot, projectRoot),
          eq(runs.historyArchiveId, id),
          eq(runs.deletedAt, archive.archivedAt),
        );
        const sessionIds = db
          .select({ id: agentSessions.id })
          .from(agentSessions)
          .where(sessionScope)
          .all()
          .map(({ id: sessionId }) => sessionId);
        return withSessionUsageWrite(db, sessionIds, (tx) => {
          const sessions = tx
            .update(agentSessions)
            .set({ deletedAt: null, historyArchiveId: null })
            .where(sessionScope)
            .run();
          const restoredRuns = tx
            .update(runs)
            .set({ deletedAt: null, historyArchiveId: null })
            .where(runScope)
            .run();
          if (
            sessions.changes !== archive.sessionCount ||
            restoredRuns.changes !== archive.runCount
          )
            throw new HistoryArchiveError('changed');
          tx.update(historyArchives)
            .set({ restoredAt: deps.now() })
            .where(eq(historyArchives.id, id))
            .run();
          return {
            id: archive.id,
            archivedAt: archive.archivedAt,
            sessionCount: archive.sessionCount,
            runCount: archive.runCount,
          };
        });
      });
      return { archive: result.value, connectionVerified: result.connectionVerified };
    },
  };
}
