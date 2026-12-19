import { sessionProject } from './session-visibility.js';
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import { RelaviumError, UsageCoverageFold } from '@relavium/shared';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { verifyDatabaseLocation } from './database-file-identity.js';
import { hasUnsettledHistoryEffect, scopeRange } from './effect-journal-store.js';
import { isRetryableLockError } from './retry.js';
import { spendOwnerSha256, spendUsageSha256 } from './route-spend-store.js';
import { isCorruptRunEventError, readStoredEventRow } from './run-history-store.js';
import {
  agentSessions,
  chatRemovals,
  historyArchives,
  runEvents,
  runLeases,
  runRemovals,
  runs,
} from './schema.js';
import { withSessionMaintenance } from './session-usage-write.js';

export class HistoryArchiveError extends RelaviumError {
  constructor(
    readonly code: 'busy' | 'changed' | 'storage' | 'limit' | 'unsettled',
    options?: ErrorOptions,
    /** Positions in an explicit selection. Never carry operator identifiers in errors. */
    readonly unsettledPositions: readonly number[] = [],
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
  prepare(signal?: AbortSignal): Promise<PreparedHistoryArchive>;
  restore(reviewed: HistoryArchive): HistoryArchiveResult;
}

/** A normally opened WAL connection refuses EXCLUSIVE acquisition while another connection holds it. */
export function exclusive<T>(
  db: Db,
  operation: () => T,
): { value: T; connectionVerified: boolean } {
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
      connectionVerified =
        client.pragma('locking_mode', { simple: true }) === 'normal' && verifyDatabaseLocation(db);
    } catch {
      // The transaction may already be committed. Qualify the receipt independently of that outcome.
      connectionVerified = false;
    }
    try {
      client.pragma(`busy_timeout = ${String(timeout)}`);
    } catch {
      connectionVerified = false;
    }
  }
  return { value, connectionVerified };
}

export const ARCHIVABLE_RUNS = ['completed', 'failed', 'cancelled'] as const;
const ARCHIVABLE_SESSIONS = ['ended', 'exported'] as const;
const OWNER_BATCH_SIZE = 200;
const EVENT_PAGE_SIZE = 64;

export function databaseRevision(db: Db): readonly [number, number, number] {
  const external: unknown = db.$client.pragma('main.data_version', { simple: true });
  const local: unknown = db.$client.prepare('SELECT total_changes()').pluck().get();
  const schema: unknown = db.$client.pragma('main.schema_version', { simple: true });
  if (
    typeof external !== 'number' ||
    typeof local !== 'number' ||
    typeof schema !== 'number' ||
    !Number.isSafeInteger(external) ||
    !Number.isSafeInteger(local) ||
    !Number.isSafeInteger(schema)
  )
    throw new HistoryArchiveError('storage');
  return [external, local, schema];
}

export function hasPendingRunCharge(db: Db | TxDb, owner: string): boolean {
  return (
    db.get(sql`SELECT 1 WHERE EXISTS (
       SELECT 1 FROM route_unpriced_grants WHERE owner_scope_sha256=${owner}
        AND status IN ('claimed','uncertain'))
    OR EXISTS (SELECT 1 FROM route_spend_attempts WHERE owner_scope_sha256=${owner}
        AND (status IN ('reserved','pending_dispatch','uncertain') OR
          (status='settled' AND unit='USD' AND (usage_sha256 IS NULL OR usage_sha256='' OR scale<>8))))`) !==
    undefined
  );
}

function outsideDeletedRuns() {
  return sql`NOT EXISTS (SELECT 1 FROM ${runRemovals} WHERE ${runRemovals.runId}=${runs.id})`;
}

/** Seek by run and event sequence. Never walk old pages again while checking a long log. */
export async function blockedRunUsage(
  db: Db,
  ids: readonly string[],
  check: () => void,
): Promise<ReadonlySet<string>> {
  const blocked = new Set<string>();
  const loadPage = db
    .select({
      seq: runEvents.seq,
      eventType: runEvents.eventType,
      payloadJson: runEvents.payloadJson,
    })
    .from(runEvents)
    .where(
      and(
        eq(runEvents.runId, sql.placeholder('runId')),
        gt(runEvents.seq, sql.placeholder('after')),
      ),
    )
    .orderBy(asc(runEvents.seq))
    .limit(EVENT_PAGE_SIZE)
    .prepare();

  for (const runId of ids) {
    const status = db
      .select({ status: runs.status })
      .from(runs)
      .where(eq(runs.id, runId))
      .get()?.status;
    const owner = spendOwnerSha256({ kind: 'run', id: runId });
    if (!status || hasPendingRunCharge(db, owner)) {
      blocked.add(runId);
      continue;
    }
    // A zero-valued USD receipt still needs a matching realized ledger event.
    // A session acknowledgement is not evidence for a workflow.
    const outstanding = new Map<string, number>();
    let afterUsage = '';
    for (;;) {
      const charges = db.all<{ usage: string | null; realized: number }>(sql`
        SELECT usage_sha256 AS usage,realized FROM route_spend_attempts
        WHERE owner_scope_sha256=${owner} AND unit='USD' AND status='settled'
          AND usage_sha256 > ${afterUsage}
        ORDER BY usage_sha256 LIMIT ${OWNER_BATCH_SIZE}`);
      for (const { usage, realized } of charges) {
        if (!usage || usage.length !== 64) {
          blocked.add(runId);
          break;
        }
        outstanding.set(usage, realized);
        afterUsage = usage;
      }
      if (blocked.has(runId) || charges.length < OWNER_BATCH_SIZE) break;
      await yieldToLoop();
      check();
    }
    if (blocked.has(runId)) continue;
    let terminal = false;
    const fold = new UsageCoverageFold();
    let after = Number.NEGATIVE_INFINITY;
    try {
      for (;;) {
        await yieldToLoop();
        check();
        const page = loadPage.all({ runId, after });
        for (const row of page) {
          const event = readStoredEventRow(runId, row);
          after = row.seq;
          if (event === undefined || event.type === 'budget:estimate_committed') {
            blocked.add(runId);
            break;
          }
          if (
            event.type === 'run:completed' ||
            event.type === 'run:failed' ||
            event.type === 'run:cancelled'
          ) {
            if (terminal || event.type !== 'run:' + status) {
              blocked.add(runId);
              break;
            }
            terminal = true;
          }
          if (
            outstanding.size &&
            event.type === 'cost:attempt_settled' &&
            event.invocation &&
            event.priced !== false
          ) {
            const key = spendUsageSha256(event.invocation);
            if (outstanding.get(key) === event.costMicrocents) outstanding.delete(key);
          }
          fold.apply(event);
        }
        if (blocked.has(runId) || page.length < EVENT_PAGE_SIZE) break;
      }
      if (
        !terminal ||
        outstanding.size > 0 ||
        fold.retainedInvocations > 0 ||
        fold.snapshot().coverage.pendingInvocations > 0
      )
        blocked.add(runId);
    } catch (cause) {
      if (!isCorruptRunEventError(cause)) throw cause;
      blocked.add(runId);
    }
  }
  return blocked;
}

// Resolve effects and pending receipts for the whole page using the indexed
// owner keys. No transcript, arguments, model payload or response is read.
export function unsettledSessions(on: Db | TxDb, ids: readonly string[]): Set<string> {
  if (!ids.length) return new Set();
  const values = ids.map((id) => {
    const { from, toExclusive } = scopeRange('session:' + encodeURIComponent(id) + ':');
    return sql`(${id},${from},${toExclusive},${spendOwnerSha256({ kind: 'session', id })})`;
  });
  const rows = on.all<{ id: string }>(sql`
  WITH candidates(id,first_scope,after_scope,owner) AS (VALUES ${sql.join(values, sql`, `)})
  SELECT c.id FROM candidates c WHERE
   EXISTS (SELECT 1 FROM session_usage_invocations u WHERE u.session_id=c.id)
   OR EXISTS (SELECT 1 FROM session_model_attempts m WHERE m.session_id=c.id AND m.state='pending')
   OR EXISTS (SELECT 1 FROM run_effects e WHERE e.scope>=c.first_scope AND e.scope<c.after_scope AND e.state<>'committed')
   OR EXISTS (SELECT 1 FROM route_unpriced_grants g
      WHERE g.owner_scope_sha256=c.owner AND g.status IN ('claimed','uncertain'))
   OR EXISTS (SELECT 1 FROM route_spend_attempts a
     WHERE (a.owner_scope_sha256=c.owner OR a.parent_session_scope_sha256=c.owner)
     AND (a.status IN ('reserved','pending_dispatch','uncertain') OR
       (a.owner_scope_sha256=c.owner AND a.unit='USD' AND a.status='settled' AND a.session_cost_acknowledged_at IS NULL)))`);
  return new Set(rows.map((row) => row.id));
}

function outsideDeletedChats() {
  return sql`NOT EXISTS (SELECT 1 FROM ${chatRemovals} WHERE ${chatRemovals.sessionId} = ${agentSessions.id})`;
}

export function createHistoryArchiveStore(
  db: Db,
  projectRoot: string,
  deps: {
    readonly uuid: () => string;
    readonly now: () => number;
    readonly heldRuns: () => ReadonlySet<string>;
    readonly heldSessions?: () => ReadonlySet<string>;
    readonly writerHeld?: (sessionId: string) => boolean;
  },
): HistoryArchiveStore {
  const assertDatabase = () => {
    if (!verifyDatabaseLocation(db)) throw new HistoryArchiveError('storage');
  };
  const visibleSessions = and(
    eq(agentSessions.workingDir, projectRoot),
    eq(sessionProject(), projectRoot),
    outsideDeletedChats(),
    isNull(agentSessions.deletedAt),
    isNull(agentSessions.historyArchiveId),
  );
  const visibleRuns = and(
    outsideDeletedRuns(),
    eq(runs.projectRoot, projectRoot),
    isNull(runs.deletedAt),
    isNull(runs.historyArchiveId),
  );
  const restorable = and(
    eq(historyArchives.projectRoot, projectRoot),
    isNull(historyArchives.restoredAt),
  );

  const sessionHeld = (held: ReadonlySet<string> | undefined, id: string) =>
    held?.has(id) === true || deps.writerHeld?.(id) === true;
  function selection(tx: TxDb) {
    const held = deps.heldRuns();
    const heldSessions = deps.heldSessions?.();
    const now = deps.now();
    const savedSessions = tx
      .select({
        id: agentSessions.id,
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
        status: runs.status,
        expiresAt: runLeases.expiresAt,
      })
      .from(runs)
      .leftJoin(runLeases, and(eq(runLeases.runId, runs.id), gt(runLeases.expiresAt, now)))
      .where(visibleRuns)
      .orderBy(asc(runs.id))
      .all();
    const candidates = savedSessions
      .filter(
        (row) =>
          ARCHIVABLE_SESSIONS.some((status) => status === row.status) &&
          row.pending === 0 &&
          row.conservative === 0 &&
          row.usageRevision === row.acknowledged,
      )
      .map(({ id }) => id);
    // Use the same settlement evidence as selective removal. Four parameters
    // per owner keep each group below SQLite's portable variable limit.
    const sessions: string[] = [];
    const heldChats: string[] = [];
    for (let offset = 0; offset < candidates.length; offset += OWNER_BATCH_SIZE) {
      const batch = candidates.slice(offset, offset + OWNER_BATCH_SIZE);
      const blocked = unsettledSessions(tx, batch);
      for (const id of batch)
        if (!blocked.has(id)) (sessionHeld(heldSessions, id) ? heldChats : sessions).push(id);
    }
    const runCandidates = savedRuns
      .filter(
        (row) =>
          ARCHIVABLE_RUNS.some((status) => status === row.status) &&
          row.expiresAt === null &&
          !hasUnsettledHistoryEffect(tx, 'run', row.id),
      )
      .map(({ id }) => id);
    const workflowRuns = runCandidates.filter((id) => !held.has(id));
    return {
      sessions,
      heldChats,
      heldRuns: runCandidates.filter((id) => held.has(id)),
      workflowRuns,
      // Expiry changes eligibility without writing to SQLite.
      leaseDeadline: savedRuns.reduce(
        (deadline, row) =>
          row.expiresAt !== null && ARCHIVABLE_RUNS.some((s) => s === row.status)
            ? Math.min(deadline, row.expiresAt)
            : deadline,
        Infinity,
      ),
      excluded: savedSessions.length + savedRuns.length - sessions.length - workflowRuns.length,
    };
  }

  return {
    list: () => {
      assertDatabase();
      return db
        .select({
          id: historyArchives.id,
          archivedAt: historyArchives.archivedAt,
          sessionCount: historyArchives.sessionCount,
          runCount: historyArchives.runCount,
        })
        .from(historyArchives)
        .where(restorable)
        .orderBy(desc(historyArchives.archivedAt), desc(historyArchives.id))
        .all();
    },
    prepare: async (signal) => {
      assertDatabase();
      const revision = databaseRevision(db);
      const check = () => {
        signal?.throwIfAborted();
        if (db.$client.inTransaction) throw new HistoryArchiveError('storage');
        if (!isDeepStrictEqual(databaseRevision(db), revision))
          throw new HistoryArchiveError('changed');
      };
      check();
      const plan = db.transaction(selection);
      const blocked = await blockedRunUsage(db, plan.workflowRuns, check);
      check();
      assertDatabase();
      const sessionIds = plan.sessions;
      const runIds = plan.workflowRuns.filter((id) => !blocked.has(id));
      const counts = { sessionCount: sessionIds.length, runCount: runIds.length };
      return {
        ...counts,
        excluded: plan.excluded + blocked.size,
        publish() {
          if (counts.sessionCount + counts.runCount === 0) throw new HistoryArchiveError('changed');
          assertDatabase();
          const result = exclusive(db, () => {
            check();
            const held = deps.heldRuns();
            const heldSessions = deps.heldSessions?.();
            const currentTime = deps.now();
            if (
              currentTime >= plan.leaseDeadline ||
              runIds.some((id) => held.has(id)) ||
              plan.heldRuns.some((id) => !held.has(id)) ||
              plan.heldChats.some((id) => !sessionHeld(heldSessions, id)) ||
              sessionIds.some((id) => sessionHeld(heldSessions, id))
            )
              throw new HistoryArchiveError('changed');
            return withSessionMaintenance(db, sessionIds, (tx) => {
              assertDatabase();
              for (let index = 0; index < runIds.length; index += OWNER_BATCH_SIZE) {
                if (
                  tx
                    .select({ id: runLeases.runId })
                    .from(runLeases)
                    .where(
                      and(
                        inArray(runLeases.runId, runIds.slice(index, index + OWNER_BATCH_SIZE)),
                        gt(runLeases.expiresAt, currentTime),
                      ),
                    )
                    .get() !== undefined
                )
                  throw new HistoryArchiveError('changed');
              }
              const archive = { ...counts, id: deps.uuid(), archivedAt: currentTime };
              tx.insert(historyArchives)
                .values({ ...archive, projectRoot })
                .run();
              // Keep statements below SQLite's bound-parameter limit on every supported build.
              let storedSessions = 0;
              for (let index = 0; index < sessionIds.length; index += OWNER_BATCH_SIZE) {
                storedSessions += tx
                  .update(agentSessions)
                  .set({ deletedAt: archive.archivedAt, historyArchiveId: archive.id })
                  .where(
                    and(
                      visibleSessions,
                      inArray(agentSessions.status, ARCHIVABLE_SESSIONS),
                      inArray(agentSessions.id, sessionIds.slice(index, index + OWNER_BATCH_SIZE)),
                    ),
                  )
                  .run().changes;
              }
              let storedRuns = 0;
              for (let index = 0; index < runIds.length; index += OWNER_BATCH_SIZE) {
                storedRuns += tx
                  .update(runs)
                  .set({ deletedAt: archive.archivedAt, historyArchiveId: archive.id })
                  .where(
                    and(
                      visibleRuns,
                      inArray(runs.status, ARCHIVABLE_RUNS),
                      inArray(runs.id, runIds.slice(index, index + OWNER_BATCH_SIZE)),
                    ),
                  )
                  .run().changes;
              }
              if (storedSessions !== counts.sessionCount || storedRuns !== counts.runCount)
                throw new HistoryArchiveError('changed');
              assertDatabase();
              return archive;
            });
          });
          return { archive: result.value, connectionVerified: result.connectionVerified };
        },
      };
    },
    restore: (reviewed) => {
      const { id } = reviewed;
      assertDatabase();
      const result = exclusive(db, () => {
        assertDatabase();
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
          eq(sessionProject(), projectRoot),
          outsideDeletedChats(),
          eq(agentSessions.historyArchiveId, id),
          eq(agentSessions.deletedAt, archive.archivedAt),
        );
        const runScope = and(
          outsideDeletedRuns(),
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
        const heldChats = deps.heldSessions?.();
        const heldRuns = deps.heldRuns();
        // A prior writer can renew a lease, or the clock can move back
        // across expiry. Restore the reviewed batch only when all are free.
        const restoredAt = deps.now();
        const leased = db
          .select({ id: runs.id })
          .from(runs)
          .innerJoin(runLeases, eq(runLeases.runId, runs.id))
          .where(and(runScope, gt(runLeases.expiresAt, restoredAt)))
          .get();
        if (
          leased !== undefined ||
          sessionIds.some((session) => sessionHeld(heldChats, session)) ||
          (heldRuns.size &&
            db
              .select({ id: runs.id })
              .from(runs)
              .where(runScope)
              .all()
              .some((run) => heldRuns.has(run.id)))
        )
          throw new HistoryArchiveError('changed');
        return withSessionMaintenance(db, sessionIds, (tx) => {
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
          tx.update(historyArchives).set({ restoredAt }).where(eq(historyArchives.id, id)).run();
          assertDatabase();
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
