import {
  displayName,
  displayNameColumns,
  matchingNamePage,
  type TitlePolicy,
  type NameBoundary,
} from './session-display-name.js';
import { AgentSessionSchema, RelaviumError, chatNameQuery } from '@relavium/shared';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db, TxDb } from './client.js';
import { agentSessions, sessionNames } from './schema.js';
import { epochMsToIso, isoToEpochMs } from './time.js';

export interface SessionPageCursor {
  readonly updatedAt: string;
  readonly id: string;
}
export interface SessionPageOptions extends TitlePolicy {
  /**
   * Absent means every directory. This is discovery, never workspace authority. An undefined value is absent here (unlike
   * `SessionStore.listSessions`, where a present `workingDir` key is a scope even when undefined, and `countSessions`, where it is
   * required); an empty or non-string one is refused (`SessionDiscoveryBoundaryError`).
   */
  readonly workingDir?: string;
  /** Literal title substring. Filters that scan too many candidate names throw
   * SessionNameSearchLimitError without returning a partial page. */
  readonly title?: string;
  readonly cursor?: SessionPageCursor;
  readonly direction?: 'forward' | 'backward';
  readonly limit?: number;
}
export interface SessionPageRow {
  readonly id: string;
  readonly agentSlug: string;
  readonly title?: string;
  readonly nameRevision?: number;
  readonly clipped?: boolean;
  readonly updatedAt: string;
  readonly workingDir: string;
}
export interface SessionPage {
  readonly sessions: readonly SessionPageRow[];
  readonly next?: SessionPageCursor;
  readonly previous?: SessionPageCursor;
}
export class SessionDiscoveryBoundaryError extends RelaviumError {
  readonly code = 'session_discovery_invalid';
  constructor() {
    super('session discovery refused at the persistence boundary');
    this.name = 'SessionDiscoveryBoundaryError';
  }
}
/**
 * A directory a read is scoped to: a non-empty string, or {@link SessionDiscoveryBoundaryError}. One check for the reads that filter by
 * `working_dir` (the page, the bounded list and the count), so none of them reads a bad value as "every directory".
 */
export function scopedWorkingDir(workingDir: unknown): string {
  if (typeof workingDir !== 'string' || workingDir.length === 0)
    throw new SessionDiscoveryBoundaryError();
  return workingDir;
}

/**
 * How many live (not soft-deleted) sessions were started in `workingDir`: the number of rows `listSessionPage({ workingDir })` and
 * `listSessions({ workingDir })` hold, read as one `count(*)` off `idx_agent_sessions_working_dir_updated` (plan pinned in
 * apps/cli/src/harness/perf-budget.e2e.test.ts). Read-only; the directory is a bound parameter and must be a non-empty string.
 */
export function countSessionsInDirectory(db: Db, workingDir: unknown): number {
  const dir = scopedWorkingDir(workingDir);
  const row = db
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(agentSessions)
    .where(and(isNull(agentSessions.deletedAt), eq(agentSessions.workingDir, dir)))
    .get();
  return row?.count ?? 0;
}

const CursorSchema = AgentSessionSchema.pick({ id: true, updatedAt: true });
const IdentitySchema = AgentSessionSchema.pick({
  id: true,
  agentSlug: true,
  title: true,
  updatedAt: true,
});

/** Indexed keyset pages. No transcript, snapshot, usage history or full JS session list is loaded.
 * @throws SessionNameSearchLimitError when a title filter exceeds the candidate budget.
 * @throws SessionDiscoveryBoundaryError for an invalid page boundary. */
export function listSessionPage(db: Db, options: SessionPageOptions = {}): SessionPage {
  const limit = options.limit ?? 20;
  const backward = options.direction === 'backward';
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    (options.direction !== undefined &&
      options.direction !== 'forward' &&
      options.direction !== 'backward') ||
    (backward && options.cursor === undefined) ||
    (options.title !== undefined &&
      (typeof options.title !== 'string' || options.title.length > 256)) ||
    (options.workingDir !== undefined &&
      (typeof options.workingDir !== 'string' || options.workingDir.length === 0))
  )
    throw new SessionDiscoveryBoundaryError();
  const cursor = options.cursor === undefined ? undefined : CursorSchema.safeParse(options.cursor);
  if (cursor !== undefined && !cursor.success) throw new SessionDiscoveryBoundaryError();
  const after = cursor?.success === true ? cursor.data : undefined;
  const comparison = chatNameQuery(options.title ?? '');
  if (comparison === undefined) throw new SessionDiscoveryBoundaryError();
  const pattern =
    comparison.length === 0
      ? undefined
      : '%' + comparison.replace(/[\\%_]/gu, String.raw`\$&`) + '%';
  const timeBoundary = (anchor: NameBoundary | undefined) => {
    if (anchor) {
      if (backward)
        return sql`(${agentSessions.updatedAt}, ${agentSessions.id}) > (${anchor.time}, ${anchor.id})`;
      return sql`(${agentSessions.updatedAt}, ${agentSessions.id}) < (${anchor.time}, ${anchor.id})`;
    }
    if (after === undefined) return undefined;
    if (backward)
      return sql`(${agentSessions.updatedAt}, ${agentSessions.id}) > (${isoToEpochMs(after.updatedAt)}, ${after.id})`;
    return sql`(${agentSessions.updatedAt}, ${agentSessions.id}) < (${isoToEpochMs(after.updatedAt)}, ${after.id})`;
  };
  const fetch = (on: Db | TxDb, anchor: NameBoundary | undefined, size: number) =>
    on
      .select({
        id: agentSessions.id,
        ...displayNameColumns,
        revision: sessionNames.revision,
        agentSlug: agentSessions.agentSlug,
        updatedAt: agentSessions.updatedAt,
        workingDir: agentSessions.workingDir,
      })
      .from(agentSessions)
      .leftJoin(sessionNames, eq(sessionNames.sessionId, agentSessions.id))
      .where(
        and(
          isNull(agentSessions.deletedAt),
          options.workingDir === undefined
            ? undefined
            : eq(agentSessions.workingDir, options.workingDir),
          pattern === undefined
            ? undefined
            : sql`${sessionNames.comparison} like ${pattern} escape '\\'`,
          timeBoundary(anchor),
        ),
      )
      .orderBy(
        backward ? asc(agentSessions.updatedAt) : desc(agentSessions.updatedAt),
        backward ? asc(agentSessions.id) : desc(agentSessions.id),
      )
      .limit(size)
      .all();
  const rows =
    pattern === undefined
      ? fetch(db, undefined, limit + 1)
      : db.transaction((tx) =>
          matchingNamePage(
            (anchor, size) => fetch(tx, anchor, size),
            (row) => row.updatedAt,
            options,
            limit,
            () => {
              throw new SessionDiscoveryBoundaryError();
            },
          ),
        );
  const selected = rows.slice(0, limit).map((row) => ({
    ...row,
    title: pattern === undefined ? displayName(row, options.acceptTitle) : row.title,
  }));
  const sessions = (backward ? selected.toReversed() : selected).map((row): SessionPageRow => {
    const parsed = IdentitySchema.safeParse({
      id: row.id,
      agentSlug: row.agentSlug,
      ...(row.title === null ? {} : { title: row.title }),
      updatedAt: epochMsToIso(row.updatedAt),
    });
    // Predecessor sessions have no name record until their first rename.
    const nameRevision = row.revision ?? 0;
    if (
      !parsed.success ||
      typeof row.workingDir !== 'string' ||
      row.workingDir.length === 0 ||
      !Number.isSafeInteger(nameRevision) ||
      nameRevision < 0
    )
      throw new SessionDiscoveryBoundaryError();
    return {
      id: parsed.data.id,
      agentSlug: parsed.data.agentSlug,
      updatedAt: parsed.data.updatedAt,
      ...(parsed.data.title === undefined ? {} : { title: parsed.data.title }),
      nameRevision,
      ...(row.nameClipped && row.title !== null ? { clipped: true } : {}),
      workingDir: row.workingDir,
    };
  });
  const last = sessions.at(-1);
  const first = sessions[0];
  const more = rows.length > limit;
  const nextPage = more ? last : undefined;
  const previousPage = more ? first : undefined;
  const before = after === undefined ? undefined : (first ?? after);
  const next = backward ? (last ?? after) : nextPage;
  const previous = backward ? previousPage : before;
  return {
    sessions,
    ...(next === undefined ? {} : { next: { updatedAt: next.updatedAt, id: next.id } }),
    ...(previous === undefined
      ? {}
      : { previous: { updatedAt: previous.updatedAt, id: previous.id } }),
  };
}
