import { sessionProject } from './session-visibility.js';
import { createHash } from 'node:crypto';
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import { chatNameQuery } from '@relavium/shared';
import { and, desc, eq, inArray, isNull, isNotNull, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { verifyDatabaseLocation } from './database-file-identity.js';
import {
  databaseRevision,
  publishSelection,
  HistoryArchiveError,
  unsettledSessions,
} from './history-archive-store.js';
import {
  agentSessions as sessions,
  chatRemovals as removals,
  sessionNames as names,
} from './schema.js';
import {
  displayName,
  displayNameColumns,
  matchingNamePage,
  type TitlePolicy,
  type NameBoundary,
} from './session-display-name.js';

export type ChatHistoryAction = 'move' | 'restore';
export interface ChatHistoryRow {
  readonly id: string;
  readonly agentSlug: string;
  /** Only activity summaries have a parent chat. */
  readonly parentId?: string;
  /** Stable identity within an earlier Activity list, never worker output. */
  readonly activityId?: string;
  readonly startedAt?: number;
  readonly leaseUntil?: number;
  readonly kind?: 'workflow' | 'worker' | 'inline_workflow';
  readonly status?: string;
  readonly updatedAt: number;
  readonly title?: string;
  readonly clipped: boolean;
  readonly revision: string;
  readonly blocked?: 'inUse' | 'unsettled';
  readonly unverified?: 'terminal' | 'summary' | 'lineage';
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
  publish(): {
    readonly count: number;
    readonly connectionVerified: boolean;
    readonly claimReleaseUnverified?: true;
  };
}
export interface ChatHistoryOptions {
  readonly cursor?: ChatHistoryCursor;
  readonly limit?: number;
  readonly query?: string;
}
export interface HistoryControls extends TitlePolicy {
  readonly heldSessions: () => ReadonlySet<string>;
  /** Only a preview may briefly tolerate a concurrent ownership probe. */
  readonly writerHeld: (id: string, phase?: 'preview') => boolean;
  /** External session owners keep their existing claim through commit or rollback. */
  readonly reserveWriter?: (id: string) => () => void;
  readonly now: () => number;
  readonly uuid: () => string;
}

const BATCH = 100;
export const CHAT_HISTORY_SELECTION_LIMIT = 2048;

function refuse(): never {
  throw new HistoryArchiveError('changed');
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
  deps: HistoryControls,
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
  const pattern = '%' + query.replace(/[\\%_]/gu, String.raw`\$&`) + '%';
  const pageBoundary = (anchor: NameBoundary | undefined) => {
    if (anchor) return sql`(${time}, ${identity}) < (${anchor.time}, ${anchor.id})`;
    if (cursor) return sql`(${time}, ${identity}) < (${after}, ${cursor.id})`;
    return undefined;
  };
  const fetch = (anchor: NameBoundary | undefined, size: number) =>
    on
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
        nameRevision: sql<number>`case when ${names.sessionId} is null then 0 else ${names.revision} end`,
        ...displayNameColumns,
        // An absent name may pass review. A damaged label hidden by the
        // discovery projection must never become an unnamed selection.
        unnamed: sql<number>`case when ${names.sessionId} is null then 1 when ${names.source}='none' and ${names.revision}=0
        and ${names.value} is null and ${names.comparison} is null and ${names.clipped}=0
        and (${names.seed} in ('legacy','pending') or
          (${names.seed}='fixed' and ${sessions.title} is null)) then 1 else 0 end`,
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
          pageBoundary(anchor),
        ),
      )
      .orderBy(...(selected ? [] : [desc(time), desc(identity)]))
      .limit(size)
      .all();
  const result = query
    ? matchingNamePage(
        fetch,
        (row) => (restore ? (row.removedAt ?? refuse()) : row.updatedAt),
        deps,
        limit,
        refuse,
      )
    : fetch(undefined, limit + 1);
  const byId = new Map(result.map((row) => [row.id, row]));
  const included = selected
    ? selected.map((id) => byId.get(id) ?? refuse())
    : result.slice(0, limit);
  const pending = unsettledSessions(
    on,
    included.map((row) => row.id),
  );
  const rows = included.map((row): ChatHistoryRow => {
    // Structural validation always precedes the live display policy. A
    // valid earlier spelling may be private under a newer terminal policy.
    const name = query ? row.title : displayName(row);
    const withheld = !query && name !== null && deps.acceptTitle?.(name) === false;
    if (withheld && !deps.withholdRejectedTitle) refuse();
    const title = withheld ? null : name;
    if (
      !row.id ||
      row.id.length > 512 ||
      !row.agentSlug ||
      row.agentSlug.length > 512 ||
      !Number.isSafeInteger(row.updatedAt) ||
      row.canonical !== project ||
      !Number.isSafeInteger(row.nameRevision) ||
      row.nameRevision < 0 ||
      (name === null && row.unnamed !== 1) ||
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
    const resolveBlocked = () => {
      if (held.has(row.id) || !['ended', 'exported'].includes(row.status)) return 'inUse';
      if (unresolved) return 'unsettled';
      if (deps.writerHeld(row.id)) return 'inUse';
      return undefined;
    };
    const blocked = resolveBlocked();
    return Object.freeze({
      id: row.id,
      agentSlug: row.agentSlug,
      updatedAt: row.updatedAt,
      clipped: !withheld && row.nameClipped === true,
      revision: createHash('sha256').update(JSON.stringify(row)).digest('hex'),
      ...(title === null ? {} : { title }),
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

function changeChats(
  tx: TxDb,
  project: string,
  action: ChatHistoryAction,
  batch: string[],
  operationId: string | undefined,
  now: number,
) {
  if (operationId !== undefined) {
    const inserted = tx
      .insert(removals)
      .values(
        batch.map((sessionId) => ({
          sessionId,
          workingDir: project,
          operationId,
          removedAt: now,
        })),
      )
      .run();
    if (inserted.changes !== batch.length) refuse();
  } else if (
    tx
      .delete(removals)
      .where(and(inArray(removals.sessionId, batch), eq(removals.workingDir, project)))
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

export function createChatHistoryStore(db: Db, project: string, deps: HistoryControls) {
  return createHistorySelection(db, project, deps, {
    startRead: () => page,
    apply: changeChats,
    owner: (row) => row.id,
  });
}

export type HistoryPageReader = typeof page;
export interface SelectionSource {
  readonly startRead: () => HistoryPageReader;
  readonly apply: typeof changeChats;
  readonly owner: (row: ChatHistoryRow) => string | undefined;
  readonly checkUsage?: (
    db: Db,
    ids: readonly string[],
    check: () => void,
  ) => Promise<ReadonlySet<string>>;
  readonly batchSize?: number;
}

// Each read phase probes existing SQLite writer files once per owner.
// Never carry a result across the publication boundary.
function claimsForRead(deps: HistoryControls): HistoryControls {
  const writers = new Map<string, boolean>();
  return {
    ...deps,
    writerHeld(id) {
      const known = writers.get(id);
      if (known !== undefined) return known;
      const held = deps.writerHeld(id);
      writers.set(id, held);
      return held;
    },
  };
}

/** Every maintenance list shares the same revision, external claim and single-writer publish boundary. */
export function createHistorySelection(
  db: Db,
  project: string,
  deps: HistoryControls,
  source: SelectionSource,
) {
  const batchSize = source.batchSize ?? BATCH;
  const preview = { ...deps, writerHeld: (id: string) => deps.writerHeld(id, 'preview') };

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
      return db.transaction((tx) =>
        source.startRead()(
          tx,
          project,
          action,
          options,
          deps.heldSessions(),
          claimsForRead(preview),
        ),
      );
    },
    async prepare(
      action: ChatHistoryAction,
      selection: readonly ChatHistoryRow[] | 'all',
      signal?: AbortSignal,
    ): Promise<ChatHistoryReview> {
      writable();
      const revision = databaseRevision(db);
      const read = source.startRead();
      const held = new Set(deps.heldSessions());
      let leaseDeadline = Infinity;
      const checkHolders = (at?: number) => {
        if (leaseDeadline !== Infinity && (at ?? deps.now()) >= leaseDeadline) refuse();
        if (signal?.aborted || !isDeepStrictEqual(held, new Set(deps.heldSessions()))) refuse();
      };
      const checkRevision = () => {
        if (signal?.aborted || !isDeepStrictEqual(revision, databaseRevision(db))) refuse();
      };
      const check = () => {
        // The hosted outbox can be large. Take full snapshots at the review
        // boundaries and under lock, without reparsing it for each event page.
        if (db.$client.inTransaction) refuse();
        checkRevision();
      };
      const selectionRevisions = () => {
        if (selection !== 'all') {
          if (selection.length > CHAT_HISTORY_SELECTION_LIMIT)
            throw new HistoryArchiveError('limit');
          if (
            !selection.length ||
            selection.some((row) => row.blocked || !row.id || row.id.length > 512)
          )
            refuse();
        }
        const wanted =
          selection === 'all' ? undefined : new Map(selection.map((row) => [row.id, row.revision]));
        if (wanted && selection !== 'all' && wanted.size !== selection.length) refuse();

        return wanted;
      };
      const wanted = selectionRevisions();
      const selectedIds = wanted && Array.from(wanted.keys());
      const excluded = { inUse: 0, unsettled: 0 };
      const rows: ChatHistoryRow[] = [];
      let cursor: ChatHistoryCursor | undefined;
      let scanned = 0;
      const blockedWriters = new Set<string>();
      const unsettledPositions: number[] = [];
      const observe = claimsForRead({
        ...deps,
        writerHeld(id) {
          const blocked = preview.writerHeld(id);
          if (blocked) blockedWriters.add(id);
          return blocked;
        },
      });
      do {
        await yieldToLoop();
        check();
        const current: ChatHistoryPage = read(
          db,
          project,
          action,
          { limit: batchSize, ...(cursor ? { cursor } : {}) },
          held,
          observe,
          selectedIds?.slice(scanned, scanned + batchSize),
        );
        if (
          selectedIds &&
          current.rows.length !== Math.min(batchSize, selectedIds.length - scanned)
        )
          refuse();
        const blockedByUsage = await source.checkUsage?.(
          db,
          current.rows.filter((row) => !row.blocked).map((row) => row.id),
          check,
        );
        const collectEligible = (row: ChatHistoryRow) => {
          if (++scanned > 20000 && !wanted) throw new HistoryArchiveError('limit');
          if (!wanted && row.leaseUntil !== undefined)
            leaseDeadline = Math.min(leaseDeadline, row.leaseUntil);
          if (row.blocked || blockedByUsage?.has(row.id)) {
            if (wanted && blockedByUsage?.has(row.id)) unsettledPositions.push(scanned - 1);
            excluded[row.blocked ?? 'unsettled']++;
            return;
          }
          if (wanted && wanted.get(row.id) !== row.revision) refuse();
          rows.push(row);
          if (rows.length > CHAT_HISTORY_SELECTION_LIMIT) throw new HistoryArchiveError('limit');
        };
        for (const row of current.rows) collectEligible(row);
        cursor = current.next;
      } while (selectedIds ? scanned < selectedIds.length : cursor);
      checkHolders();
      check();
      const verifySelection = () => {
        if (unsettledPositions.length)
          throw new HistoryArchiveError('unsettled', undefined, unsettledPositions);
        if (!rows.length && excluded.unsettled && !wanted)
          throw new HistoryArchiveError('unsettled');
        if ((wanted && wanted.size !== rows.length) || !rows.length) refuse();
      };
      verifySelection();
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
          const owners = [...new Set(rows.map(source.owner).filter((id) => id !== undefined))];
          return publishSelection(
            db,
            owners,
            () => {
              verify();
              checkRevision();
            },
            (tx, hold) => {
              // Keep all selected lease comparisons and the removal timestamp
              // on the same side of expiry, including across a clock correction.
              const now = deps.now();
              if (!Number.isSafeInteger(now) || now <= 0) refuse();
              checkHolders(now);
              if (
                selection === 'all' &&
                Array.from(blockedWriters).some((id) => !deps.writerHeld(id))
              )
                refuse();
              const claims = claimsForRead({
                ...deps,
                now: () => now,
                writerHeld(id) {
                  if (!deps.reserveWriter) return deps.writerHeld(id);
                  hold(deps.reserveWriter(id));
                  return false;
                },
              });
              // The revision still matches, so lineage remains valid. Probe live
              // writer claims afresh before the first visibility change.
              for (let i = 0; i < rows.length; i += batchSize) {
                const batch = rows.slice(i, i + batchSize);
                const current = read(
                  tx,
                  project,
                  action,
                  { limit: batchSize },
                  held,
                  claims,
                  batch.map((x) => x.id),
                );
                if (!isDeepStrictEqual(batch, current.rows)) refuse();
              }
              checkHolders();
              const operationId = action === 'move' ? deps.uuid() : undefined;
              for (let i = 0; i < rows.length; i += batchSize) {
                const batch = ids.slice(i, i + batchSize);
                source.apply(tx, project, action, batch, operationId, now);
              }
              verify();
              checkHolders();
              return ids.length;
            },
          );
        },
      };
    },
  };
}
export type ChatHistoryStore = ReturnType<typeof createChatHistoryStore>;
