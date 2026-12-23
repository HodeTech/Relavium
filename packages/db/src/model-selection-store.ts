import { visibleSession } from './session-visibility.js';
import { createHash } from 'node:crypto';
import {
  canonicalJson,
  LocalModelSelectionSchema,
  RelaviumError,
  type LocalModelSelection,
} from '@relavium/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db, TxDb } from './client.js';
import { migrations, migrationStamp } from './migration-stamp.js';
import {
  agentSessions,
  sessionMessages,
  sessionModelAttempts,
  sessionUsageInvocations,
  localModelSelections as selections,
  projectChatModelDefaults,
} from './schema.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

import { latchEntryTaint, acknowledgeFinalRevision } from './session-usage-revision.js';

type Scope = LocalModelSelection['scope'];
type Owner = Readonly<{ scope: Scope; ownerId: string }>;
type Choice = Readonly<{ revision: number; selection: LocalModelSelection | null }>;
const maxBytes = 1024 * 1024;

export class ModelSelectionError extends RelaviumError {
  constructor(readonly reason: 'invalid' | 'stale' | 'unavailable') {
    super('The saved model selection needs review.');
    this.name = 'ModelSelectionError';
  }
}

function key({ scope, ownerId }: Owner) {
  if (
    ownerId.length === 0 ||
    ownerId.length > 512 ||
    (scope !== 'session' && !/^[0-9a-f]{64}$/u.test(ownerId))
  )
    throw new ModelSelectionError('invalid');
  return and(eq(selections.scope, scope), eq(selections.ownerId, ownerId));
}

function validate(scope: Scope, data: unknown): LocalModelSelection {
  const parsed = LocalModelSelectionSchema.safeParse(data);
  if (!parsed.success || parsed.data.scope !== scope) throw new ModelSelectionError('invalid');
  return parsed.data;
}

function savedSelection(scope: Scope, value: string) {
  try {
    const selection = validate(scope, JSON.parse(value));
    if (canonicalJson(selection) !== value) throw new ModelSelectionError('invalid');
    return selection;
  } catch {
    throw new ModelSelectionError('invalid');
  }
}

function read(db: Db | TxDb, owner: Owner): Choice {
  if (
    db.get(
      sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'local_model_selections'`,
    ) === undefined
  ) {
    const latest = migrationStamp(db);
    if (
      latest === 'invalid' ||
      (typeof latest === 'number' && latest >= migrations['0052_model_selection_and_discovery']) ||
      db.get(sql`SELECT 1 FROM sqlite_schema WHERE name IN (
        'provider_discovery_order', 'model_diagnostics', 'provider_draft_origins',
        'project_chat_model_defaults_admission_insert'
      )`) !== undefined
    )
      throw new ModelSelectionError('unavailable');
    return { revision: 0, selection: null };
  }
  const row = db
    .select({
      revision: selections.revision,
      writing: sql<number>`${selections.writing}`,
      size: sql<number | null>`length(CAST(${selections.value} as BLOB))`,
      value: sql<
        string | null
      >`CASE WHEN length(CAST(${selections.value} as BLOB))<=${maxBytes} THEN ${selections.value} END`,
    })
    .from(selections)
    .where(key(owner))
    .get();
  if (row === undefined) return { revision: 0, selection: null };
  if (row.writing !== 0 || !Number.isSafeInteger(row.revision) || row.revision < 1)
    throw new ModelSelectionError('invalid');
  if (row.size === null && owner.scope !== 'session')
    return { revision: row.revision, selection: null };
  if (row.value === null) throw new ModelSelectionError('invalid');
  return { revision: row.revision, selection: savedSelection(owner.scope, row.value) };
}

function persist(
  tx: TxDb,
  owner: Owner,
  expected: number,
  input: LocalModelSelection | null,
): Choice {
  const current = read(tx, owner);
  if (current.revision !== expected || !Number.isSafeInteger(expected + 1))
    throw new ModelSelectionError('stale');
  if (input === null && owner.scope === 'session') throw new ModelSelectionError('invalid');
  const selection = input === null ? null : validate(owner.scope, input);
  const value = selection === null ? null : canonicalJson(selection);
  if (value !== null && Buffer.byteLength(value, 'utf8') > maxBytes)
    throw new ModelSelectionError('invalid');
  const revision = expected + 1;
  const result =
    expected === 0
      ? tx
          .insert(selections)
          .values({ scope: owner.scope, ownerId: owner.ownerId, revision, value })
          .run()
      : tx
          .update(selections)
          .set({ revision, value })
          .where(and(key(owner), eq(selections.revision, expected)))
          .run();
  if (result.changes !== 1) throw new ModelSelectionError('stale');
  return { revision, selection };
}

/** A predecessor row has no generation. Compare all of its persisted facts at conversion. */
function snapshotToken(db: Db | TxDb, row: typeof agentSessions.$inferSelect): string {
  const transcript = db
    .select({
      count: sql<number>`count(*)`,
      last: sql<number | null>`max(${sessionMessages.sequenceNumber})`,
    })
    .from(sessionMessages)
    .where(eq(sessionMessages.sessionId, row.id))
    .get();
  return createHash('sha256').update(canonicalJson({ row, transcript })).digest('hex');
}

function legacySession(db: Db | TxDb, ownerId: string) {
  const row = db
    .select()
    .from(agentSessions)
    .where(and(eq(agentSessions.id, ownerId), isNull(agentSessions.deletedAt)))
    .get();
  if (
    row === undefined ||
    row.agentSnapshot === null ||
    row.status !== 'ended' ||
    db
      .select({ ordinal: sessionUsageInvocations.ordinal })
      .from(sessionUsageInvocations)
      // An incomplete invocation still owns the right to post a late cost.
      // Its row disappears only after final accounting or retirement.
      .where(eq(sessionUsageInvocations.sessionId, ownerId))
      .get() !== undefined
  )
    throw new ModelSelectionError('unavailable');
  return row;
}

function sameSnapshot(stored: string, agent: unknown): boolean {
  try {
    return canonicalJson(JSON.parse(stored)) === canonicalJson(agent);
  } catch {
    throw new ModelSelectionError('invalid');
  }
}

export function publishFreshSelection(
  tx: TxDb,
  sessionId: string,
  snapshot: string | null | undefined,
  input: Extract<LocalModelSelection, { scope: 'session' }>,
) {
  if (snapshot == null || !sameSnapshot(snapshot, input.agent))
    throw new ModelSelectionError('invalid');
  persist(tx, { scope: 'session', ownerId: sessionId }, 0, input);
}

/** Internal, selection-independent archive or accounting mutation. */
export const maintainSession = Symbol('maintainSession');
export const settleSelectedAttempt = Symbol('settleSelectedAttempt');

/** Open only within the caller's immediate transaction. Never expose an unlocked store.
 * A live receipt may settle after a model switch. New sends and appends require the current revision.
 */
export function protectSelectionWrite(
  tx: TxDb,
  sessionId: string,
  expected: number | typeof settleSelectedAttempt | typeof maintainSession,
) {
  const owner = { scope: 'session', ownerId: sessionId } as const;
  const current = read(tx, owner);
  if (expected === maintainSession && current.revision === 0) return undefined;
  if (
    current.selection?.scope !== 'session' ||
    (expected !== maintainSession &&
      expected !== settleSelectedAttempt &&
      (typeof expected !== 'number' || current.revision !== expected))
  )
    throw new ModelSelectionError('stale');
  const toggle = (writing: boolean) => {
    if (
      tx
        .update(selections)
        .set({ writing })
        .where(
          and(
            key(owner),
            eq(selections.revision, current.revision),
            eq(selections.writing, !writing),
          ),
        )
        .run().changes !== 1
    )
      throw new ModelSelectionError('stale');
  };
  toggle(true);
  return () => {
    const row = tx
      .select({ snapshot: agentSessions.agentSnapshot })
      .from(agentSessions)
      .where(eq(agentSessions.id, sessionId))
      .get();
    if (row?.snapshot !== null) throw new ModelSelectionError('invalid');
    toggle(false);
  };
}

export function captureSessionAttempt(
  tx: TxDb,
  sessionId: string,
  model: string,
  producerId: string,
  ordinal: number,
  revision: number,
  slot: number,
) {
  // The write barrier is already held. Take the slot from the persisted choice.
  const row = tx
    .select({ value: selections.value })
    .from(selections)
    .where(
      and(
        key({ scope: 'session', ownerId: sessionId }),
        eq(selections.writing, true),
        eq(selections.revision, revision),
      ),
    )
    .get();
  if (!row?.value || !Number.isSafeInteger(slot) || slot < 0)
    throw new ModelSelectionError('invalid');
  const selection = savedSelection('session', row.value);
  const entry = selection.entries[slot];
  if (entry === undefined || entry.model !== model) throw new ModelSelectionError('stale');
  const inserted = tx
    .insert(sessionModelAttempts)
    .values({
      sessionId,
      ordinal,
      producerId,
      selectionRevision: revision,
      slot,
      model,
      deployment: canonicalJson(entry.deployment),
      state: 'pending',
    })
    .run();
  if (inserted.changes !== 1) throw new ModelSelectionError('unavailable');
}

/** Storage mechanism only. Product writers remain off until each consumer is qualified. */
export function createModelSelectionStore(db: Db) {
  const transaction = <T>(operation: (tx: TxDb) => T) =>
    withOwnedSqlite(() => db.transaction(operation, { behavior: 'immediate' }));
  return {
    recentAttempts: (sessionId: string) =>
      withOwnedSqlite(() =>
        db
          .select()
          .from(sessionModelAttempts)
          .where(eq(sessionModelAttempts.sessionId, sessionId))
          .orderBy(sql`${sessionModelAttempts.ordinal} DESC`)
          .limit(50)
          .all(),
      ),
    read: (owner: Owner) => withOwnedSqlite(() => read(db, owner)),
    legacyToken: (sessionId: string) =>
      withOwnedSqlite(() => snapshotToken(db, legacySession(db, sessionId))),
    adoptSession: (
      sessionId: string,
      token: string,
      selection: Extract<LocalModelSelection, { scope: 'session' }>,
    ) =>
      transaction((tx) => {
        const original = legacySession(tx, sessionId);
        if (
          snapshotToken(tx, original) !== token ||
          original.agentSnapshot === null ||
          !sameSnapshot(original.agentSnapshot, selection.agent)
        )
          throw new ModelSelectionError('stale');
        const owner = { scope: 'session', ownerId: sessionId } as const;
        // Check the predecessor token before latching any inherited uncertainty.
        latchEntryTaint(tx, sessionId);
        if (
          tx
            .update(agentSessions)
            .set({ agentSnapshot: null })
            .where(eq(agentSessions.id, sessionId))
            .run().changes !== 1
        )
          throw new ModelSelectionError('stale');
        acknowledgeFinalRevision(tx, sessionId);
        return persist(tx, owner, 0, selection);
      }),
    compareAndSet: (owner: Owner, expected: number, input: LocalModelSelection | null) =>
      transaction((tx) => {
        if (
          owner.scope === 'session' &&
          (expected === 0 ||
            !tx
              .select({ id: agentSessions.id })
              .from(agentSessions)
              .where(visibleSession(owner.ownerId))
              .get())
        )
          throw new ModelSelectionError('unavailable');
        if (
          owner.scope === 'project' &&
          expected === 0 &&
          tx
            .select({ key: projectChatModelDefaults.projectKey })
            .from(projectChatModelDefaults)
            .where(eq(projectChatModelDefaults.projectKey, owner.ownerId))
            .get() !== undefined
        )
          throw new ModelSelectionError('unavailable');
        return persist(tx, owner, expected, input);
      }),
  };
}
