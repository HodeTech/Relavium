import { RelaviumError } from '@relavium/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { TxDb } from './client.js';
import { agentSessions } from './schema.js';

// SQLite json_extract chooses the first duplicate key. Session reads use
// JSON.parse, which chooses the last one. Require one unambiguous owner
// without loading model context or other private fields into the preview.
export function sessionProject() {
  return sql<string | null>`CASE WHEN json_valid(${agentSessions.contextJson}) THEN
    (SELECT CASE WHEN count(*) = 1 AND min(path.type) = 'text' THEN min(path.value) END
      FROM json_each(${agentSessions.contextJson}) AS path WHERE path.key = 'workingDir')
    END`;
}

export function visibleSession(id: string) {
  return and(eq(agentSessions.id, id), isNull(agentSessions.deletedAt));
}

export class SessionUnavailableError extends RelaviumError {
  constructor() {
    super('Session no longer available for editing.');
    this.name = 'SessionUnavailableError';
  }
}

/** Business writes only. Settlement has a separate owner and may complete late. */
export function requireVisibleSession(tx: TxDb, id: string) {
  if (!tx.select({ id: agentSessions.id }).from(agentSessions).where(visibleSession(id)).get())
    throw new SessionUnavailableError();
}
