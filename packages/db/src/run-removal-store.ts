import { changeCompositionVisibility } from './composition-store.js';
import { isUtf8 } from 'node:buffer';
import { RunStatusSchema } from '@relavium/shared';
import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Db } from './client.js';
import {
  createHistorySelection,
  type ChatHistoryAction,
  type ChatHistoryOptions,
  type ChatHistoryPage,
  type ChatHistoryRow,
  type HistoryControls,
  type HistoryPageReader,
  type SelectionSource,
} from './chat-history-store.js';
import {
  ARCHIVABLE_RUNS,
  isArchivableRun,
  HistoryArchiveError,
  unsettledSessions,
} from './history-archive-store.js';
import { blockedRunUsage, unsettledRuns } from './run-settlement.js';
import {
  agentSessions as sessions,
  chatRemovals,
  removedSessionActivity,
  runLeases,
  runRemovals,
  runs,
  sessionActivity,
  workflows,
} from './schema.js';
import {
  MAX_ACTIVITY_BYTES,
  SESSION_ACTIVITY_LIMIT,
  type SessionActivityRecord,
} from './session-activity.js';
import { sessionProject } from './session-visibility.js';

function refuse(): never {
  throw new HistoryArchiveError('changed');
}

interface RecordKey {
  id: string;
  updatedAt: number;
  sortTime: number;
  operation: string | null;
}

function windowFor(project: string, action: ChatHistoryAction, options: ChatHistoryOptions) {
  const { cursor, limit = 20 } = options;
  const restore = action === 'restore';
  const removalCursor = cursor && 'removedAt' in cursor;
  const after = cursor && ('removedAt' in cursor ? cursor.removedAt : cursor.updatedAt);
  if (
    !project ||
    (!restore && action !== 'move') ||
    options.query ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (cursor &&
      (!cursor.id ||
        cursor.id.length > 512 ||
        !Number.isSafeInteger(after) ||
        restore !== removalCursor))
  )
    refuse();
  return { limit, restore, cursor, after };
}

/** An untrusted summary never establishes a link to another owner. The review
 * compares the persisted identity and revision, independently of the display. */
function take<T extends RecordKey>(
  records: T[],
  limit: number,
  restore: boolean,
  selected?: readonly string[],
) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const members = selected
    ? selected.map((id) => byId.get(id) ?? refuse())
    : records.slice(0, limit);
  for (const item of members) {
    if (
      !item.id ||
      item.id.length > 512 ||
      !Number.isSafeInteger(item.updatedAt) ||
      !Number.isSafeInteger(item.sortTime) ||
      (restore ? !item.operation || item.sortTime <= 0 : item.operation !== null)
    )
      refuse();
  }
  return members;
}

function finish<T extends RecordKey>(
  rows: ChatHistoryRow[],
  members: T[],
  more: boolean,
  restore: boolean,
): ChatHistoryPage {
  const last = members.at(-1);
  return {
    rows,
    ...(last && more
      ? {
          next: restore
            ? { id: last.id, removedAt: last.sortTime }
            : { id: last.id, updatedAt: last.sortTime },
        }
      : {}),
  };
}

function revision(record: RecordKey) {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

const workflowPage: HistoryPageReader = (on, project, action, options, held, deps, selected) => {
  const { limit, restore, cursor, after } = windowFor(project, action, options);
  const time = restore ? runRemovals.removedAt : runs.createdAt;
  const identity = restore ? runRemovals.runId : runs.id;
  const projectFilter = () => {
    if (restore) {
      if (selected) return eq(sql<string>`+${runRemovals.projectRoot}`, project);
      return eq(runRemovals.projectRoot, project);
    }
    return undefined;
  };
  const source = on
    .select({
      id: runs.id,
      updatedAt: runs.updatedAt,
      createdAt: runs.createdAt,
      startedAt: runs.startedAt,
      sortTime: sql<number>`${time}`,
      status: runs.status,
      workflow: runs.workflowId,
      slug: workflows.slug,
      lease: runLeases.expiresAt,
      removed: runs.deletedAt,
      operation: runRemovals.operationId,
      removedFrom: runRemovals.projectRoot,
      terminal: sql<number>`exists(select 1 from run_events as e where e.run_id=${runs.id} and e.event_type='run:'||${runs.status})`,
    })
    .from(runs)
    .innerJoin(workflows, eq(workflows.id, runs.workflowId))
    .leftJoin(runLeases, eq(runLeases.runId, runs.id))
    .leftJoin(runRemovals, eq(runRemovals.runId, runs.id))
    .where(
      and(
        // Preserve the project check while forcing selected lookups by
        // primary key, even before SQLite has planner statistics.
        selected ? eq(sql<string>`+${runs.projectRoot}`, project) : eq(runs.projectRoot, project),
        isNull(runs.historyArchiveId),
        restore ? isNotNull(runs.deletedAt) : isNull(runs.deletedAt),
        projectFilter(),
        selected ? inArray(runs.id, [...selected]) : undefined,
        cursor ? sql`(${time},${identity})<(${after},${cursor.id})` : undefined,
      ),
    )
    .orderBy(...(selected ? [] : [desc(time), desc(identity)]))
    .limit(limit + 1)
    .all();
  const members = take(source, limit, restore, selected);
  const pending = unsettledRuns(
    on,
    members.map((row) => row.id),
  );
  const rows = members.map((record): ChatHistoryRow => {
    if (restore && (record.removed !== record.sortTime || record.removedFrom !== project)) refuse();
    if (!RunStatusSchema.safeParse(record.status).success) refuse();
    const leased = record.lease !== null && record.lease > deps.now();
    const inUse =
      held.has(record.id) ||
      !isArchivableRun(record.status) ||
      leased ||
      deps.writerHeld(record.id);
    const resolveBlocked = () => {
      if (inUse) return 'inUse';
      if (!record.terminal || pending.has(record.id)) return 'unsettled';
      return undefined;
    };
    const blocked = resolveBlocked();
    const title =
      record.slug.length <= 256 && deps.acceptTitle?.(record.slug) !== false
        ? record.slug
        : undefined;
    return Object.freeze({
      id: record.id,
      kind: 'workflow',
      ...(blocked === 'unsettled' && !record.terminal ? { unverified: 'terminal' as const } : {}),
      agentSlug: 'Workflow',
      status: record.status,
      ...(leased && record.lease !== null && isArchivableRun(record.status)
        ? { leaseUntil: record.lease }
        : {}),
      startedAt: record.startedAt ?? record.createdAt,
      updatedAt: record.updatedAt,
      revision: revision(record),
      clipped: false,
      ...(title ? { title } : {}),
      ...(blocked ? { blocked } : {}),
    });
  });
  return finish(rows, members, source.length > limit, restore);
};

const changeRuns: SelectionSource['apply'] = (tx, project, action, ids, operationId, now) => {
  if (operationId !== undefined) {
    if (
      tx
        .insert(runRemovals)
        .values(ids.map((runId) => ({ runId, projectRoot: project, operationId, removedAt: now })))
        .run().changes !== ids.length
    )
      refuse();
  } else if (
    tx
      .delete(runRemovals)
      .where(
        and(inArray(runRemovals.runId, ids), eq(sql<string>`+${runRemovals.projectRoot}`, project)),
      )
      .run().changes !== ids.length
  )
    refuse();
  if (
    changeCompositionVisibility(
      tx,
      ids,
      now,
      () =>
        tx
          .update(runs)
          .set({ deletedAt: action === 'move' ? now : null })
          .where(
            and(
              inArray(runs.id, ids),
              eq(sql<string>`+${runs.projectRoot}`, project),
              isNull(runs.historyArchiveId),
              inArray(runs.status, ARCHIVABLE_RUNS),
              action === 'move' ? isNull(runs.deletedAt) : isNotNull(runs.deletedAt),
            ),
          )
          .run().changes,
    ) !== ids.length
  )
    refuse();
};

export function createWorkflowHistoryStore(
  db: Db,
  project: string,
  controls: Pick<HistoryControls, 'uuid' | 'now' | 'acceptTitle'> & {
    heldRuns: () => ReadonlySet<string>;
    runHeld?: HistoryControls['writerHeld'];
    reserveRun?: HistoryControls['reserveWriter'];
  },
) {
  return createHistorySelection(
    db,
    project,
    {
      now: controls.now,
      uuid: controls.uuid,
      ...(controls.acceptTitle ? { acceptTitle: controls.acceptTitle } : {}),
      heldSessions: controls.heldRuns,
      ...(controls.reserveRun ? { reserveWriter: controls.reserveRun } : {}),
      writerHeld: controls.runHeld ?? (() => false),
    },
    {
      startRead: () => workflowPage,
      apply: changeRuns,
      owner: () => undefined,
      checkUsage: blockedRunUsage,
    },
  );
}

// Only the CLI knows the versioned worker and inline payload formats. It
// returns a checked label or refuses a damaged or unfinished summary.
type InspectActivity = (record: SessionActivityRecord) => string | undefined;

type ConsistentWorkers = (workers: Iterable<SessionActivityRecord>) => boolean;

// Inspect both sides of the recovery boundary. Moving a parent must never
// rehabilitate a contradictory descendant. Keep only bounded lineage facts
// across windows, without materializing an entire folder of worker reports.
function* retainedWorkers(on: Parameters<HistoryPageReader>[0], session: string) {
  let count = 0;
  for (const table of [sessionActivity, removedSessionActivity]) {
    for (let offset = 0; ; offset += 8) {
      const rows = on.all<SessionActivityRecord>(sql`
        SELECT id,session_id AS sessionId,kind,ref_id AS refId,status,
          created_at AS createdAt, updated_at AS updatedAt,
          CASE WHEN length(CAST(payload_json AS blob)) <= ${MAX_ACTIVITY_BYTES} THEN payload_json ELSE '' END AS payloadJson
        FROM ${table} WHERE session_id=${session} AND kind='worker'
        ORDER BY ref_id LIMIT 8 OFFSET ${offset}`);
      for (const row of rows) {
        if (++count > SESSION_ACTIVITY_LIMIT) refuse();
        yield row;
      }
      if (rows.length < 8) break;
    }
  }
}

function activityPage(
  inspect: InspectActivity,
  consistentWorkers: ConsistentWorkers,
): HistoryPageReader {
  // One boolean per parent within this database revision only. Publication
  // verifies the revision under exclusive access before re-reading members.
  const consistent = new Map<string, boolean>();
  return (on, project, action, options, held, deps, selected) => {
    const { limit, restore, cursor, after } = windowFor(project, action, options);
    const a = restore ? removedSessionActivity : sessionActivity;
    const time = restore ? removedSessionActivity.removedAt : a.updatedAt;
    const source = on
      .select({
        id: a.id,
        sessionId: a.sessionId,
        kind: a.kind,
        refId: a.refId,
        status: a.status,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        payload: sql<Buffer | null>`case when typeof(${a.payloadJson})='text' and length(cast(${a.payloadJson} as blob))<=${MAX_ACTIVITY_BYTES} then cast(${a.payloadJson} as blob) end`,
        sortTime: time,
        operation: restore ? removedSessionActivity.operationId : sql<null>`null`,
        canonical: sessionProject(),
        parentStatus: sessions.status,
        usage: sessions.usageMutationRevision,
        ack: sessions.usageAckRevision,
        pending: sessions.usagePendingInvocations,
        conservative: sessions.totalConservativeMicrocents,
      })
      .from(a)
      .innerJoin(sessions, eq(sessions.id, a.sessionId))
      .where(
        and(
          selected ? eq(sql<string>`+${a.workingDir}`, project) : eq(a.workingDir, project),
          eq(sql<string>`+${sessions.workingDir}`, project),
          isNull(sessions.deletedAt),
          isNull(sessions.historyArchiveId),
          sql`NOT EXISTS (SELECT 1 FROM ${chatRemovals} WHERE ${chatRemovals.sessionId}=${sessions.id})`,
          selected ? inArray(a.id, [...selected]) : undefined,
          cursor ? sql`(${time},${a.id})<(${after},${cursor.id})` : undefined,
        ),
      )
      .orderBy(...(selected ? [] : [desc(time), desc(a.id)]))
      .limit(limit + 1)
      .all();
    const members = take(source, limit, restore, selected);
    const parents = unsettledSessions(on, [...new Set(members.map((r) => r.sessionId))]);
    const rows = members.map(({ payload, ...item }): ChatHistoryRow => {
      // Only round-trippable text may be copied through the SQLite JS driver.
      const record = {
        ...item,
        payloadJson:
          payload && isUtf8(payload) && !payload.includes(0) ? payload.toString('utf8') : '',
      };
      if (record.canonical !== project || !record.sessionId || record.sessionId.length > 512)
        refuse();
      const inUse =
        held.has(record.sessionId) ||
        !['ended', 'exported'].includes(record.parentStatus) ||
        deps.writerHeld(record.sessionId);
      const label = record.payloadJson ? inspect(record) : undefined;
      if (label && record.kind === 'worker' && !consistent.has(record.sessionId))
        consistent.set(record.sessionId, consistentWorkers(retainedWorkers(on, record.sessionId)));
      const resolveUnverified = () => {
        if (!label) return 'summary';
        if (record.kind === 'worker' && consistent.get(record.sessionId) === false)
          return 'lineage';
        return undefined;
      };
      const unverified = resolveUnverified();
      const pending =
        record.usage !== record.ack ||
        record.pending !== 0 ||
        record.conservative !== 0 ||
        parents.has(record.sessionId) ||
        unverified !== undefined;
      const resolveBlocked = () => {
        if (inUse) return 'inUse';
        if (pending) return 'unsettled';
        return undefined;
      };
      const blocked = resolveBlocked();
      const title =
        label && label.length <= 256 && deps.acceptTitle?.(label) !== false ? label : undefined;
      return Object.freeze({
        id: record.id,
        kind: record.kind,
        agentSlug: record.kind === 'worker' ? 'Agent' : 'Inline workflow',
        parentId: record.sessionId,
        ...(blocked === 'unsettled' && unverified ? { unverified } : {}),
        startedAt: record.createdAt,
        ...(label ? { status: record.status, activityId: record.refId } : {}),
        updatedAt: record.updatedAt,
        revision: revision(record),
        clipped: false,
        ...(title ? { title } : {}),
        ...(blocked ? { blocked } : {}),
      });
    });
    return finish(rows, members, source.length > limit, restore);
  };
}

const changeActivity: SelectionSource['apply'] = (tx, project, action, ids, operationId, now) => {
  const source = action === 'move' ? sessionActivity : removedSessionActivity;
  const activityId = sql`a.id`;
  // A restore must never prune an unrelated member in a damaged journal.
  if (
    tx.get(sql`SELECT 1 FROM ${source} AS a WHERE ${inArray(activityId, ids)}
     AND ((SELECT count(*) FROM session_activity WHERE session_id=a.session_id)
       + (SELECT count(*) FROM removed_session_activity WHERE session_id=a.session_id)) > ${SESSION_ACTIVITY_LIMIT} LIMIT 1`)
  )
    refuse();
  const records = tx
    .delete(source)
    .where(and(eq(sql<string>`+${source.workingDir}`, project), inArray(source.id, ids)))
    .returning({
      id: source.id,
      sessionId: source.sessionId,
      kind: source.kind,
      refId: source.refId,
      status: source.status,
      payloadJson: source.payloadJson,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
    })
    .all();
  if (records.length !== ids.length) refuse();
  const result =
    operationId === undefined
      ? tx.insert(sessionActivity).values(records).run()
      : tx
          .insert(removedSessionActivity)
          .values(
            records.map((record) => ({
              ...record,
              workingDir: project,
              operationId,
              removedAt: now,
            })),
          )
          .run();
  if (result.changes !== ids.length) refuse();
};

export function createActivityHistoryStore(
  db: Db,
  project: string,
  controls: HistoryControls & { inspect: InspectActivity; consistentWorkers: ConsistentWorkers },
) {
  return createHistorySelection(db, project, controls, {
    startRead: () => activityPage(controls.inspect, controls.consistentWorkers),
    apply: changeActivity,
    owner: (row) => row.parentId ?? refuse(),
    batchSize: 8,
  });
}
