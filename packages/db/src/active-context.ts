import { RelaviumError, SKILL_BOUNDS, deepStructuralEquals } from '@relavium/shared';
import { and, isNull, asc, eq } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { agentSessions, sessionActiveContext } from './schema.js';
import { withSessionUsageWrite } from './session-usage-write.js';

export type SessionActiveContextItem = Omit<typeof sessionActiveContext.$inferSelect, 'sessionId'>;

export interface SessionActiveContextCommit {
  readonly sessionId: string;
  readonly expected: readonly SessionActiveContextItem[];
  readonly next: readonly SessionActiveContextItem[];
}

export class SessionActiveContextError extends RelaviumError {
  constructor(readonly code: 'changed' | 'limit' | 'invalid_turn') {
    super(
      code === 'changed'
        ? 'The saved session context changed.'
        : code === 'limit'
          ? 'The session context limit was reached.'
          : 'Session context changes require a completed turn.',
    );
    this.name = 'SessionActiveContextError';
  }
}

const maximumRows = SKILL_BOUNDS.visitedNames + SKILL_BOUNDS.activeItems;

function readActiveContext(db: Db | TxDb, sessionId: string): SessionActiveContextItem[] {
  const records = db
    .select({
      kind: sessionActiveContext.kind,
      relPath: sessionActiveContext.relPath,
      rootKey: sessionActiveContext.rootKey,
      sha256: sessionActiveContext.sha256,
      realDigest: sessionActiveContext.realDigest,
      state: sessionActiveContext.state,
      activatedSeq: sessionActiveContext.activatedSeq,
      activatedOrdinal: sessionActiveContext.activatedOrdinal,
    })
    .from(sessionActiveContext)
    .innerJoin(agentSessions, eq(agentSessions.id, sessionActiveContext.sessionId))
    .where(and(eq(sessionActiveContext.sessionId, sessionId), isNull(agentSessions.deletedAt)))
    .orderBy(
      asc(sessionActiveContext.activatedSeq),
      asc(sessionActiveContext.activatedOrdinal),
      asc(sessionActiveContext.kind),
      asc(sessionActiveContext.relPath),
    )
    .limit(maximumRows + 1)
    .all();
  if (records.length > maximumRows) throw new SessionActiveContextError('limit');
  return records;
}

const keyOf = ({ kind, relPath }: SessionActiveContextItem): string => `${kind}\0${relPath}`;

/** Called inside the completed transcript transaction or a separately owned idle transaction. */
export function applyActiveContext(tx: TxDb, update: SessionActiveContextCommit): void {
  if (update.next.length > maximumRows) throw new SessionActiveContextError('limit');
  const active = update.next.filter(({ state }) => state === 'active');
  if (
    active.length > SKILL_BOUNDS.activeItems ||
    active.filter(({ kind }) => kind === 'rule').length > SKILL_BOUNDS.activeRules
  )
    throw new SessionActiveContextError('limit');
  const after = new Map(update.next.map((item) => [keyOf(item), item]));
  if (after.size !== update.next.length) throw new SessionActiveContextError('limit');

  // A hidden owner's empty projection cannot prove an empty context.
  // Check visibility in the same write transaction as the comparison.
  const owner = tx
    .select({ id: agentSessions.id })
    .from(agentSessions)
    .where(and(eq(agentSessions.id, update.sessionId), isNull(agentSessions.deletedAt)))
    .get();
  if (!owner) throw new SessionActiveContextError('changed');
  const previous = readActiveContext(tx, update.sessionId);
  if (!deepStructuralEquals(previous, update.expected))
    throw new SessionActiveContextError('changed');
  for (const item of previous) {
    const key = keyOf(item);
    if (after.has(key) && deepStructuralEquals(item, after.get(key))) {
      after.delete(key);
      continue;
    }
    tx.delete(sessionActiveContext)
      .where(
        and(
          eq(sessionActiveContext.sessionId, update.sessionId),
          eq(sessionActiveContext.kind, item.kind),
          eq(sessionActiveContext.relPath, item.relPath),
        ),
      )
      .run();
  }
  for (const item of after.values())
    tx.insert(sessionActiveContext)
      .values({ ...item, sessionId: update.sessionId })
      .run();
}

export function createActiveContextStore(db: Db) {
  return {
    load: (sessionId: string): readonly SessionActiveContextItem[] =>
      readActiveContext(db, sessionId),
    commitIdle: (update: SessionActiveContextCommit): void => {
      withSessionUsageWrite(db, [update.sessionId], (tx) => applyActiveContext(tx, update));
    },
  };
}
