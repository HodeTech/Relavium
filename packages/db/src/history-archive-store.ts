import { changeCompositionVisibility } from './composition-store.js';
import { sessionProject } from './session-visibility.js';
import { isDeepStrictEqual } from 'node:util';

import { RelaviumError } from '@relavium/shared';
import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { verifyDatabaseLocation } from './database-file-identity.js';
import { scopeRange } from './effect-journal-store.js';
import { isRetryableLockError } from './retry.js';
import {
  spendOwnerSha256,
  verifiedFreeIncompleteSpend,
  type RouteSpendAttempt,
} from './route-spend-store.js';
import { blockedRunUsage, unsettledRuns } from './run-settlement.js';
import { SESSION_ACTIVITY_LIMIT } from './session-activity.js';
import {
  agentSessions,
  chatRemovals,
  historyArchives,
  routeSpendAttempts,
  runLeases,
  runRemovals,
  runs,
} from './schema.js';
import { maintainArchiveBatch, withSessionMaintenance } from './session-usage-write.js';

export class HistoryArchiveError extends RelaviumError {
  constructor(
    readonly code: 'busy' | 'changed' | 'storage' | 'limit' | 'unsettled' | 'release_unverified',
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

function publicationTimeout(db: Db): number {
  const client = db.$client;
  if (client.inTransaction) throw new HistoryArchiveError('storage');
  const timeout: unknown = client.pragma('busy_timeout', { simple: true });
  if (
    typeof timeout !== 'number' ||
    !Number.isSafeInteger(timeout) ||
    timeout < 0 ||
    (!client.memory && client.pragma('journal_mode', { simple: true }) !== 'wal') ||
    (!client.memory && client.pragma('locking_mode', { simple: true }) !== 'normal')
  )
    throw new HistoryArchiveError('storage');
  return timeout;
}

/** A committed change must never be presented as a failed attempt that can be replayed. */
function restoreConnection(db: Db, timeout: number): boolean {
  const client = db.$client;
  try {
    client.pragma(`busy_timeout = ${String(timeout)}`);
    return (
      client.pragma('busy_timeout', { simple: true }) === timeout &&
      (client.memory || client.pragma('locking_mode', { simple: true }) === 'normal') &&
      verifyDatabaseLocation(db)
    );
  } catch {
    return false;
  }
}

/** Selective history uses one WAL writer. Keep ordinary readers and their snapshots intact. */
export function publishSelection(
  db: Db,
  owners: readonly string[],
  checkRevision: () => void,
  apply: (tx: TxDb, hold: (release: () => void) => void) => number,
): { count: number; connectionVerified: boolean; claimReleaseUnverified?: true } {
  const timeout = publicationTimeout(db);
  let acquired = false;
  let connectionVerified: boolean;
  let result: { count: number } | { cause: unknown };
  let claimReleaseUnverified = false;
  const claims: (() => void)[] = [];
  try {
    db.$client.pragma('busy_timeout = 0');
    result = {
      count: withSessionMaintenance(
        db,
        owners,
        (tx) => apply(tx, (release) => claims.push(release)),
        () => {
          acquired = true;
          checkRevision();
        },
      ),
    };
  } catch (cause) {
    result = { cause };
  } finally {
    connectionVerified = restoreConnection(db, timeout);
    for (const release of claims) {
      try {
        release();
      } catch {
        connectionVerified = false;
        claimReleaseUnverified = true;
      }
    }
  }
  if ('cause' in result) {
    const { cause } = result;
    if (claimReleaseUnverified) throw new HistoryArchiveError('release_unverified', { cause });
    if (!acquired && isRetryableLockError(cause)) throw new HistoryArchiveError('busy', { cause });
    throw cause;
  }
  return {
    count: result.count,
    connectionVerified,
    ...(claimReleaseUnverified ? { claimReleaseUnverified: true } : {}),
  };
}

/** Only mixed project archives and their restoration need sole access. */
function exclusive<T>(db: Db, operation: () => T): { value: T; connectionVerified: boolean } {
  const client = db.$client;
  if (client.memory) {
    if (client.inTransaction) throw new HistoryArchiveError('storage');
    return { value: operation(), connectionVerified: true };
  }
  const timeout = publicationTimeout(db);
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
      connectionVerified = true;
    } catch {
      connectionVerified = false;
    }
    connectionVerified = restoreConnection(db, timeout) && connectionVerified;
  }
  return { value, connectionVerified };
}

export const ARCHIVABLE_RUNS = ['completed', 'failed', 'cancelled'] as const;
export function isArchivableRun(status: string): boolean {
  const eligible: readonly string[] = ARCHIVABLE_RUNS;
  return eligible.includes(status);
}
const ARCHIVABLE_SESSIONS = ['ended', 'exported'] as const;
const OWNER_BATCH_SIZE = 200;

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

function outsideDeletedRuns() {
  return sql`NOT EXISTS (SELECT 1 FROM ${runRemovals} WHERE ${runRemovals.runId}=${runs.id})`;
}

// Recheck only unacknowledged receipts, in bounded pages using the owner index.
// A session with an invalid receipt remains blocked even if its other rows pass.
function verifyIncompleteCosts(on: Db | TxDb, owners: Map<string, string>, blocked: Set<string>) {
  const a = routeSpendAttempts;
  const select = (scope: SQL | undefined) =>
    on
      .select()
      .from(a)
      .where(
        and(scope, eq(a.status, 'settled'), eq(a.unit, 'USD'), isNull(a.sessionCostAcknowledgedAt)),
      );
  let after: RouteSpendAttempt | undefined;
  while (owners.size) {
    // An IN plus a three-column cursor rescans the same owner's earlier
    // rows on each page. Seek the tail and subsequent owners separately.
    const key: string | undefined = after?.ownerScopeSha256;
    const readOwnerPage = () => {
      const page: RouteSpendAttempt[] =
        after && owners.has(after.ownerScopeSha256)
          ? select(
              and(
                eq(a.ownerScopeSha256, after.ownerScopeSha256),
                sql`(${a.createdAt},${a.invocationId}) > (${after.createdAt},${after.invocationId})`,
              ),
            )
              .orderBy(a.createdAt, a.invocationId)
              .limit(64)
              .all()
          : [];

      return page;
    };
    const page = readOwnerPage();
    if (page.length < 64) {
      const later = [...owners.keys()].filter((owner) => key === undefined || owner > key);
      if (later.length)
        page.push(
          ...select(inArray(a.ownerScopeSha256, later))
            .orderBy(a.ownerScopeSha256, a.createdAt, a.invocationId)
            .limit(64 - page.length)
            .all(),
        );
    }
    for (const row of page) {
      const id = owners.get(row.ownerScopeSha256);
      if (id !== undefined && !verifiedFreeIncompleteSpend(row)) {
        blocked.add(id);
        owners.delete(row.ownerScopeSha256);
      }
    }
    if (page.length < 64) return;
    after = page.at(-1);
  }
}

// Resolve effects and pending receipts for the whole page using the indexed
// owner keys. No transcript, arguments, model payload or response is read.
export function unsettledSessions(on: Db | TxDb, ids: readonly string[]): Set<string> {
  if (!ids.length) return new Set();
  const owners = new Map<string, string>();
  const values = ids.map((id) => {
    const { from, toExclusive } = scopeRange('session:' + encodeURIComponent(id) + ':');
    const owner = spendOwnerSha256({ kind: 'session', id });
    owners.set(owner, id);
    return sql`(${id},${from},${toExclusive},${owner})`;
  });
  const rows = on.all<{ id: string }>(sql`
  WITH candidates(id,first_scope,after_scope,owner) AS (VALUES ${sql.join(values, sql`, `)})
  SELECT c.id FROM candidates c WHERE
   EXISTS (SELECT 1 FROM private_run_custody p WHERE p.owner_session_id=c.id)
   OR EXISTS (SELECT 1 FROM session_usage_invocations u WHERE u.session_id=c.id)
   OR EXISTS (SELECT 1 FROM session_model_attempts m WHERE m.session_id=c.id AND m.state='pending')
   OR EXISTS (SELECT 1 FROM run_effects e WHERE e.scope>=c.first_scope AND e.scope<c.after_scope AND e.state<>'committed')
   OR EXISTS (SELECT 1 FROM route_unpriced_grants g
      WHERE (g.owner_scope_sha256=c.owner OR g.parent_session_scope_sha256=c.owner) AND g.status IN ('claimed','uncertain'))
   OR EXISTS (SELECT 1 FROM route_spend_attempts a
     WHERE (a.owner_scope_sha256=c.owner OR a.parent_session_scope_sha256=c.owner)
     AND a.status IN ('reserved','pending_dispatch','uncertain'))
   OR (SELECT count(*) FROM route_spend_attempts a
     WHERE a.owner_scope_sha256=c.owner AND a.unit='USD' AND a.status='settled'
       AND a.session_cost_acknowledged_at IS NULL) >
       COALESCE((SELECT s.usage_unknown_calls FROM agent_sessions s WHERE s.id=c.id),0)
   OR EXISTS (SELECT 1 FROM route_spend_attempts a
     WHERE a.owner_scope_sha256=c.owner AND a.unit='USD' AND a.status='settled'
       AND a.session_cost_acknowledged_at IS NULL
     GROUP BY a.model HAVING count(*) > COALESCE((SELECT u.unknown_calls
       FROM session_usage_coverage u WHERE u.session_id=c.id AND u.model=a.model
       AND u.pending_invocations=0),0))`);
  const blocked = new Set(rows.map((row) => row.id));
  for (const [owner, id] of owners) if (blocked.has(id)) owners.delete(owner);
  verifyIncompleteCosts(on, owners, blocked);
  // Prior unpriced grants and run-scoped effects may have only a run
  // identity. A retained inline reference on either side can only block
  // its parent, never prove eligibility or authorize access to a run.
  const limit = SESSION_ACTIVITY_LIMIT * ids.length;
  const childId = sql`CASE WHEN typeof(ref_id)='text' AND length(CAST(ref_id AS BLOB)) BETWEEN 1 AND 2048
    AND length(ref_id)<=512 AND instr(ref_id,char(0))=0 THEN ref_id END`;
  const children = on.all<{ parent: string; id: string | null }>(sql`
    SELECT session_id AS parent, ${childId} AS id
      FROM session_activity WHERE kind='inline_workflow' AND ${inArray(sql`session_id`, [...ids])}
    UNION ALL
    SELECT session_id AS parent, ${childId} AS id
      FROM removed_session_activity WHERE kind='inline_workflow' AND ${inArray(sql`session_id`, [...ids])}
    LIMIT ${limit + 1}`);
  if (children.length > limit) throw new HistoryArchiveError('changed');
  const unresolved = unsettledRuns(
    on,
    children.flatMap(({ id }) => (id ? [id] : [])),
  );
  for (const { parent, id } of children) if (!id || unresolved.has(id)) blocked.add(parent);
  return blocked;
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
    readonly runHeld?: (id: string, phase?: 'preview') => boolean;
    readonly heldSessions?: () => ReadonlySet<string>;
    readonly writerHeld?: (sessionId: string, phase?: 'preview') => boolean;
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

  const sessionHeld = (held: ReadonlySet<string> | undefined, id: string, phase?: 'preview') =>
    held?.has(id) === true || deps.writerHeld?.(id, phase) === true;
  // A retained host can outlive its engine lease and the Home's last-run slot.
  // Exclusive WAL access prevents new hosts from opening history during publication.
  const runHeld = (held: ReadonlySet<string>, id: string, phase?: 'preview') =>
    held.has(id) || deps.runHeld?.(id, phase) === true;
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
    const selectIdleSessions = () => {
      for (let offset = 0; offset < candidates.length; offset += OWNER_BATCH_SIZE) {
        const batch = candidates.slice(offset, offset + OWNER_BATCH_SIZE);
        const blocked = unsettledSessions(tx, batch);
        for (const id of batch)
          if (!blocked.has(id))
            (sessionHeld(heldSessions, id, 'preview') ? heldChats : sessions).push(id);
      }
    };
    selectIdleSessions();
    const runCandidates = savedRuns
      .filter((row) => isArchivableRun(row.status) && row.expiresAt === null)
      .map(({ id }) => id);
    const pending = unsettledRuns(tx, runCandidates);
    const workflowRuns: string[] = [];
    const heldRuns: string[] = [];
    for (const id of runCandidates)
      if (!pending.has(id)) (runHeld(held, id, 'preview') ? heldRuns : workflowRuns).push(id);
    return {
      sessions,
      heldChats,
      heldRuns,
      workflowRuns,
      // Expiry changes eligibility without writing to SQLite.
      leaseDeadline: savedRuns.reduce(
        (deadline, row) =>
          row.expiresAt !== null && isArchivableRun(row.status)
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
              runIds.some((id) => runHeld(held, id)) ||
              plan.heldRuns.some((id) => !runHeld(held, id)) ||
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
                storedRuns += changeCompositionVisibility(
                  tx,
                  runIds.slice(index, index + OWNER_BATCH_SIZE),
                  currentTime,
                  () =>
                    tx
                      .update(runs)
                      .set({ deletedAt: archive.archivedAt, historyArchiveId: archive.id })
                      .where(
                        and(
                          visibleRuns,
                          inArray(runs.status, ARCHIVABLE_RUNS),
                          inArray(runs.id, runIds.slice(index, index + OWNER_BATCH_SIZE)),
                        ),
                      )
                      .run().changes,
                );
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
        if (leased !== undefined) throw new HistoryArchiveError('changed');
        return withSessionMaintenance(db, [], (tx) => {
          // Consume the archive index in bounded groups. Each restored group leaves
          // the index. Any late conflict rolls back all groups, including usage guards.
          let restoredChats = 0;
          let restoredRuns = 0;
          for (;;) {
            const ids = tx
              .select({ id: agentSessions.id })
              .from(agentSessions)
              .where(sessionScope)
              .limit(OWNER_BATCH_SIZE)
              .all()
              .map((row) => row.id);
            if (!ids.length) break;
            if (ids.some((owner) => sessionHeld(heldChats, owner)))
              throw new HistoryArchiveError('changed');
            const changes = maintainArchiveBatch(
              tx,
              ids,
              () =>
                tx
                  .update(agentSessions)
                  .set({ deletedAt: null, historyArchiveId: null })
                  .where(and(sessionScope, inArray(agentSessions.id, ids)))
                  .run().changes,
            );
            restoredChats += changes;
            if (changes !== ids.length || restoredChats > archive.sessionCount)
              throw new HistoryArchiveError('changed');
          }
          for (;;) {
            const ids = tx
              .select({ id: runs.id })
              .from(runs)
              .where(runScope)
              .limit(OWNER_BATCH_SIZE)
              .all()
              .map((row) => row.id);
            if (!ids.length) break;
            if (ids.some((owner) => runHeld(heldRuns, owner)))
              throw new HistoryArchiveError('changed');
            const changes = changeCompositionVisibility(
              tx,
              ids,
              restoredAt,
              () =>
                tx
                  .update(runs)
                  .set({ deletedAt: null, historyArchiveId: null })
                  .where(and(runScope, inArray(runs.id, ids)))
                  .run().changes,
            );
            restoredRuns += changes;
            if (changes !== ids.length || restoredRuns > archive.runCount)
              throw new HistoryArchiveError('changed');
          }
          if (restoredChats !== archive.sessionCount || restoredRuns !== archive.runCount)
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
