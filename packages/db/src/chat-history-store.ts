import { createHash } from 'node:crypto';
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import { chatNameQuery, chatName } from '@relavium/shared';
import { and, desc, eq, inArray, isNull, isNotNull, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { verifyDatabaseLocation } from './database-file-identity.js';
import { scopeRange } from './effect-journal-store.js';
import {
  databaseRevision,
  exclusive,
  HistoryArchiveError,
  sessionProject,
} from './history-archive-store.js';
import { spendOwnerSha256 } from './route-spend-store.js';
import {
  agentSessions as sessions,
  chatRemovals as removals,
  sessionNames as names,
} from './schema.js';
import { withSessionMaintenance } from './session-usage-write.js';

export type ChatHistoryAction = 'move' | 'restore';
export interface ChatHistoryRow {
  readonly id: string;
  readonly agentSlug: string;
  readonly updatedAt: number;
  readonly title?: string;
  readonly clipped: boolean;
  readonly revision: string;
  readonly blocked?: 'inUse' | 'unsettled';
}
/** Keep the activity timestamp on the row even when paging removals. */
export type ChatHistoryCursor =
  | { readonly id: string; readonly updatedAt: number }
  | { readonly id: string; readonly removedAt: number };
export interface ChatHistoryPage {
  readonly rows: readonly ChatHistoryRow[];
  readonly next?: ChatHistoryCursor;
}
export interface ChatHistoryReview {
  /** For selected IDs only, exclusions do not describe other chats in the folder. */
  readonly selectedOnly?: true;
  readonly rows: readonly ChatHistoryRow[];
  readonly excluded: { readonly inUse: number; readonly unsettled: number };
  publish(): { readonly count: number; readonly connectionVerified: boolean };
}
export interface ChatHistoryOptions {
  readonly cursor?: ChatHistoryCursor;
  readonly limit?: number;
  readonly query?: string;
}
interface Controls {
  readonly heldSessions: () => ReadonlySet<string>;
  readonly writerHeld: (id: string) => boolean;
  /** Bind the same terminal safety policy used by ordinary discovery. */
  readonly acceptTitle?: (value: string) => boolean;
  readonly now: () => number;
  readonly uuid: () => string;
}

const BATCH = 100;
export const CHAT_HISTORY_SELECTION_LIMIT = 2048;

function refuse(): never {
  throw new HistoryArchiveError('changed');
}

// Resolve effects and pending receipts for the whole page using the indexed
// owner keys. No transcript, arguments, model payload or response is read.
function unsettled(on: Db | TxDb, ids: readonly string[]): Set<string> {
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

function scope(action: ChatHistoryAction, project: string, byId: boolean) {
  if (!project || (action !== 'move' && action !== 'restore')) refuse();
  return and(
    // With no planner statistics, SQLite otherwise prefers walking the
    // whole folder index for an IN lookup. Unary + disqualifies only this
    // predicate as an index, leaving the text equality check in place.
    byId ? eq(sql<string>`+${sessions.workingDir}`, project) : eq(sessions.workingDir, project),
    isNull(sessions.historyArchiveId),
    action === 'move' ? isNull(sessions.deletedAt) : isNotNull(sessions.deletedAt),
  );
}

function page(
  on: Db | TxDb,
  project: string,
  action: ChatHistoryAction,
  opts: ChatHistoryOptions,
  held: ReadonlySet<string>,
  deps: Controls,
  selected?: readonly string[],
): ChatHistoryPage {
  const { cursor, limit = 20 } = opts;
  const query = chatNameQuery(opts.query ?? '');
  const restore = action === 'restore';
  const time = restore ? removals.removedAt : sessions.updatedAt;
  const identity = restore ? removals.sessionId : sessions.id;
  const after = cursor && ('updatedAt' in cursor ? cursor.updatedAt : cursor.removedAt);
  const removalCursor = cursor && 'removedAt' in cursor;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > BATCH ||
    query === undefined ||
    (cursor &&
      (!Number.isSafeInteger(after) ||
        !cursor.id ||
        cursor.id.length > 512 ||
        restore !== removalCursor))
  )
    refuse();
  const pattern = '%' + query.replace(/[\\%_]/gu, '\\$&') + '%';
  const result = on
    .select({
      id: sessions.id,
      agentSlug: sessions.agentSlug,
      updatedAt: sessions.updatedAt,
      status: sessions.status,
      canonical: sessionProject(),
      removed: sessions.deletedAt,
      operation: removals.operationId,
      removedAt: removals.removedAt,
      removedFrom: removals.workingDir,
      nameRevision: names.revision,
      title: names.value,
      comparison: names.comparison,
      clipped: names.clipped,
      usage: sessions.usageMutationRevision,
      ack: sessions.usageAckRevision,
      pending: sessions.usagePendingInvocations,
      conservative: sessions.totalConservativeMicrocents,
    })
    .from(sessions)
    .leftJoin(removals, eq(removals.sessionId, sessions.id))
    .leftJoin(names, eq(names.sessionId, sessions.id))
    .where(
      and(
        scope(action, project, !!selected),
        restore && !selected ? eq(removals.workingDir, project) : undefined,
        selected ? inArray(sessions.id, [...selected]) : undefined,
        query ? sql`${names.comparison} like ${pattern} escape '\\'` : undefined,
        cursor ? sql`(${time}, ${identity}) < (${after}, ${cursor.id})` : undefined,
      ),
    )
    .orderBy(...(selected ? [] : [desc(time), desc(identity)]))
    .limit(limit + 1)
    .all();
  const byId = new Map(result.map((row) => [row.id, row]));
  const included = selected
    ? selected.map((id) => byId.get(id) ?? refuse())
    : result.slice(0, limit);
  const pending = unsettled(
    on,
    included.map((row) => row.id),
  );
  const rows = included.map((row): ChatHistoryRow => {
    const checked = row.title === null ? undefined : chatName(row.title, (x) => x);
    if (
      !row.id ||
      row.id.length > 512 ||
      !row.agentSlug ||
      row.agentSlug.length > 512 ||
      !Number.isSafeInteger(row.updatedAt) ||
      row.canonical !== project ||
      row.nameRevision === null ||
      !Number.isSafeInteger(row.nameRevision) ||
      row.nameRevision < 0 ||
      row.clipped === null ||
      (row.title === null
        ? row.comparison !== null
        : checked?.value !== row.title ||
          checked.comparison !== row.comparison ||
          deps.acceptTitle?.(row.title) === false) ||
      (action === 'move'
        ? row.operation !== null
        : !row.operation ||
          row.removedAt === null ||
          row.removedAt <= 0 ||
          !Number.isSafeInteger(row.removedAt) ||
          row.removedAt !== row.removed ||
          row.removedFrom !== project)
    )
      refuse();
    // A later external claim cannot change the category of a row already
    // excluded by the database snapshot or a held host identity. Only the
    // remaining claims need probing and rechecking under the WAL lock.
    const unresolved =
      row.usage !== row.ack || row.pending !== 0 || row.conservative !== 0 || pending.has(row.id);
    const blocked =
      held.has(row.id) || !['ended', 'exported'].includes(row.status)
        ? 'inUse'
        : unresolved
          ? 'unsettled'
          : deps.writerHeld(row.id)
            ? 'inUse'
            : undefined;
    return Object.freeze({
      id: row.id,
      agentSlug: row.agentSlug,
      updatedAt: row.updatedAt,
      clipped: row.clipped,
      revision: createHash('sha256').update(JSON.stringify(row)).digest('hex'),
      ...(row.title === null ? {} : { title: row.title }),
      ...(blocked ? { blocked } : {}),
    });
  });
  const last = included.at(-1);
  return {
    rows,
    ...(result.length > limit && last
      ? {
          next: restore
            ? { id: last.id, removedAt: last.removedAt ?? refuse() }
            : { id: last.id, updatedAt: last.updatedAt },
        }
      : {}),
  };
}

export function createChatHistoryStore(db: Db, project: string, deps: Controls) {
  const verify = () => {
    if (!verifyDatabaseLocation(db)) throw new HistoryArchiveError('storage');
  };
  const writable = () => {
    verify();
    if (
      db.$client.inTransaction ||
      db.$client.readonly ||
      db.$client.pragma('query_only', { simple: true }) !== 0
    )
      throw new HistoryArchiveError('storage');
  };
  return {
    list(action: ChatHistoryAction, options: ChatHistoryOptions = {}): ChatHistoryPage {
      verify();
      return db.transaction((tx) => page(tx, project, action, options, deps.heldSessions(), deps));
    },
    async prepare(
      action: ChatHistoryAction,
      selection: readonly ChatHistoryRow[] | 'all',
      signal?: AbortSignal,
    ): Promise<ChatHistoryReview> {
      writable();
      const revision = databaseRevision(db);
      const held = new Set(deps.heldSessions());
      const checkHolders = () => {
        if (signal?.aborted || !isDeepStrictEqual(held, new Set(deps.heldSessions()))) refuse();
      };
      const check = () => {
        checkHolders();
        if (db.$client.inTransaction || !isDeepStrictEqual(revision, databaseRevision(db)))
          refuse();
      };
      if (selection !== 'all') {
        if (selection.length > CHAT_HISTORY_SELECTION_LIMIT) throw new HistoryArchiveError('limit');
        if (
          !selection.length ||
          selection.some((row) => row.blocked || !row.id || row.id.length > 512)
        )
          refuse();
      }
      const wanted =
        selection === 'all' ? undefined : new Map(selection.map((row) => [row.id, row.revision]));
      if (wanted && selection !== 'all' && wanted.size !== selection.length) refuse();
      const selectedIds = wanted && Array.from(wanted.keys());
      const excluded = { inUse: 0, unsettled: 0 };
      const rows: ChatHistoryRow[] = [];
      let cursor: ChatHistoryCursor | undefined;
      let scanned = 0;
      const blockedWriters = new Set<string>();
      const observe: Controls = {
        ...deps,
        writerHeld(id) {
          const blocked = deps.writerHeld(id);
          if (blocked) blockedWriters.add(id);
          return blocked;
        },
      };
      do {
        await yieldToLoop();
        check();
        const current: ChatHistoryPage = page(
          db,
          project,
          action,
          { limit: BATCH, ...(cursor ? { cursor } : {}) },
          held,
          observe,
          selectedIds?.slice(scanned, scanned + BATCH),
        );
        for (const row of current.rows) {
          if (++scanned > 20000 && !wanted) throw new HistoryArchiveError('limit');
          if (row.blocked) {
            excluded[row.blocked]++;
            continue;
          }
          if (wanted && wanted.get(row.id) !== row.revision) refuse();
          rows.push(row);
          if (rows.length > CHAT_HISTORY_SELECTION_LIMIT) throw new HistoryArchiveError('limit');
        }
        cursor = current.next;
      } while (selectedIds ? scanned < selectedIds.length : cursor);
      if ((wanted && wanted.size !== rows.length) || !rows.length) refuse();
      writable();
      check();
      let used = false;
      return {
        ...(selectedIds ? { selectedOnly: true as const } : {}),
        rows: Object.freeze(rows),
        excluded: Object.freeze(excluded),
        publish() {
          if (used) refuse();
          used = true;
          writable();
          const ids = rows.map((row) => row.id);
          const result = exclusive(db, () => {
            check();
            if (
              selection === 'all' &&
              Array.from(blockedWriters).some((id) => !deps.writerHeld(id))
            )
              refuse();
            return withSessionMaintenance(db, ids, (tx) => {
              verify();
              // The WAL snapshot is exclusive. Recheck selected members, including
              // external writer claims, before the first visibility change.
              for (let i = 0; i < rows.length; i += BATCH) {
                const batch = rows.slice(i, i + BATCH);
                const current = page(
                  tx,
                  project,
                  action,
                  { limit: BATCH },
                  held,
                  deps,
                  batch.map((x) => x.id),
                );
                if (!isDeepStrictEqual(batch, current.rows)) refuse();
              }
              checkHolders();
              const now = deps.now();
              const operationId = action === 'move' ? deps.uuid() : undefined;
              if (!Number.isSafeInteger(now) || now <= 0) refuse();
              for (let i = 0; i < rows.length; i += BATCH) {
                const batch = ids.slice(i, i + BATCH);
                if (operationId !== undefined) {
                  tx.insert(removals)
                    .values(
                      batch.map((sessionId) => ({
                        sessionId,
                        workingDir: project,
                        operationId,
                        removedAt: now,
                      })),
                    )
                    .run();
                } else if (
                  tx
                    .delete(removals)
                    .where(
                      and(inArray(removals.sessionId, batch), eq(removals.workingDir, project)),
                    )
                    .run().changes !== batch.length
                )
                  refuse();
                if (
                  tx
                    .update(sessions)
                    .set({ deletedAt: action === 'move' ? now : null })
                    .where(and(scope(action, project, true), inArray(sessions.id, batch)))
                    .run().changes !== batch.length
                )
                  refuse();
              }
              verify();
              checkHolders();
              return ids.length;
            });
          });
          return { count: result.value, connectionVerified: result.connectionVerified };
        },
      };
    },
  };
}
export type ChatHistoryStore = ReturnType<typeof createChatHistoryStore>;
