import {
  type ApprovalDecisionRecord,
  APPROVAL_DECISION_SCOPES,
  APPROVAL_DECISION_ANSWERS,
  APPROVAL_DENIAL_CLASSES,
  APPROVAL_REVIEWER_OUTCOMES,
  CHAT_MODES,
  COMMAND_CLASSES,
  TOOL_ACTION_CLASSES,
} from '@relavium/shared';
import { count, desc, eq, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { approvalDecisions } from './schema.js';

const RETAINED_ROWS = 5_000;
const PRUNE_INTERVAL = 100;
const LATEST_ROWS = 20;
export const MAX_APPROVAL_DECISION_BATCH = 200;

export interface ApprovalDecisionStore {
  append(sessionId: string, records: readonly ApprovalDecisionRecord[]): void;
  prune(): void;
  recent(sessionId: string): {
    readonly rows: readonly ApprovalDecisionRecord[];
    readonly total: number;
  };
}

function natural(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * The reviewer column's rules (ADR-0158 section 7, unit 9 plan 3.8.7): a value only on a command decision in `auto`; the scope `reviewer_pass`
 * if and only if the value is `approve`, and then the row is an approval with no denial class and no latency (no person answered). The
 * other values are written beside a card a person answered (an abstention, a timeout, an error, a shadow verdict), never with `reviewer_pass`.
 */
function reviewerColumnValid(record: ApprovalDecisionRecord): boolean {
  const reviewer = record.reviewer ?? null;
  if (reviewer === null) return record.scope !== 'reviewer_pass';
  return (
    APPROVAL_REVIEWER_OUTCOMES.includes(reviewer) &&
    record.actionClass === 'process' &&
    record.mode === 'auto' &&
    (record.scope === 'reviewer_pass') === (reviewer === 'approve') &&
    (reviewer !== 'approve' ||
      (record.answer === 'approve' && record.denialClass === null && record.latencyMs === null))
  );
}

function valid(record: ApprovalDecisionRecord, toolLabels: ReadonlySet<string>): boolean {
  return (
    natural(record.createdAt) &&
    natural(record.turnIndex) &&
    (record.latencyMs === null || natural(record.latencyMs)) &&
    record.toolLabel.length <= 64 &&
    toolLabels.has(record.toolLabel) &&
    TOOL_ACTION_CLASSES.includes(record.actionClass) &&
    CHAT_MODES.includes(record.mode) &&
    (record.actionClass === 'process'
      ? record.commandClass !== null &&
        record.commandClass !== 'C0' &&
        COMMAND_CLASSES.includes(record.commandClass)
      : record.commandClass === null) &&
    APPROVAL_DECISION_ANSWERS.includes(record.answer) &&
    (record.answer === 'reject'
      ? record.scope === 'once' &&
        record.denialClass !== null &&
        APPROVAL_DENIAL_CLASSES.includes(record.denialClass)
      : record.denialClass === null) &&
    APPROVAL_DECISION_SCOPES.includes(record.scope) &&
    reviewerColumnValid(record) &&
    ((record.scope !== 'session' && record.scope !== 'remember') ||
      record.actionClass === 'process') &&
    (record.scope !== 'kind' || record.commandClass === 'C1')
  );
}

function prune(db: Db | TxDb): void {
  const rows = approvalDecisions;
  db.delete(rows)
    .where(
      sql`${rows.id} <= (
    select ${rows.id} from ${rows} order by ${rows.id} desc limit 1 offset ${RETAINED_ROWS}
  )`,
    )
    .run();
}

/** Advisory writes give up immediately on a busy database, then restore the shared connection's setting. */
function withoutLockWait<T>(db: Db, operation: () => T): T {
  if (db.$client.inTransaction) throw new Error('Approval decision store is busy');
  const timeout: unknown = db.$client.pragma('busy_timeout', { simple: true });
  if (typeof timeout !== 'number' || !natural(timeout))
    throw new Error('Approval decision store is unavailable');
  db.$client.pragma('busy_timeout = 0');
  try {
    return operation();
  } finally {
    db.$client.pragma('busy_timeout = ' + String(timeout));
  }
}

export function createApprovalDecisionStore(
  db: Db,
  builtInLabels: readonly string[],
): ApprovalDecisionStore {
  const toolLabels = new Set([
    ...builtInLabels.filter((label) => label.length !== 0),
    'other_tool',
  ]);
  return {
    append: (sessionId, records) => {
      if (records.length === 0) return;
      if (
        records.length > MAX_APPROVAL_DECISION_BATCH ||
        !records.every((record) => valid(record, toolLabels))
      )
        throw new Error('Invalid approval decision record');
      withoutLockWait(db, () =>
        db.transaction(
          (tx) => {
            const insert = tx
              .insert(approvalDecisions)
              .values({
                sessionId,
                turnIndex: sql.placeholder('turnIndex'),
                createdAt: sql.placeholder('createdAt'),
                actionClass: sql.placeholder('actionClass'),
                toolLabel: sql.placeholder('toolLabel'),
                mode: sql.placeholder('mode'),
                commandClass: sql.placeholder('commandClass'),
                scope: sql.placeholder('scope'),
                answer: sql.placeholder('answer'),
                denialClass: sql.placeholder('denialClass'),
                latencyMs: sql.placeholder('latencyMs'),
                reviewer: sql.placeholder('reviewer'),
              })
              .prepare();
            let needsPrune = false;
            for (const record of records) {
              const { lastInsertRowid } = insert.run({
                ...record,
                reviewer: record.reviewer ?? null,
              });
              if (BigInt(lastInsertRowid) % BigInt(PRUNE_INTERVAL) === 0n) needsPrune = true;
            }
            if (needsPrune) prune(tx);
          },
          { behavior: 'immediate' },
        ),
      );
    },
    prune: () => withoutLockWait(db, () => prune(db)),
    recent: (sessionId) => {
      const decisions = approvalDecisions;
      const rows = db
        .select({
          turnIndex: decisions.turnIndex,
          createdAt: decisions.createdAt,
          actionClass: decisions.actionClass,
          toolLabel: decisions.toolLabel,
          mode: decisions.mode,
          commandClass: decisions.commandClass,
          scope: decisions.scope,
          answer: decisions.answer,
          denialClass: decisions.denialClass,
          latencyMs: decisions.latencyMs,
          reviewer: decisions.reviewer,
        })
        .from(decisions)
        .where(eq(decisions.sessionId, sessionId))
        .orderBy(desc(decisions.id))
        .limit(LATEST_ROWS)
        .all();
      return {
        // A row carries `reviewer` only when the reviewer took part: the other rows read as they always have.
        rows: rows
          .filter((row) => valid(row, toolLabels))
          .map(({ reviewer, ...rest }) => (reviewer === null ? rest : { ...rest, reviewer })),
        total:
          db
            .select({ count: count() })
            .from(decisions)
            .where(eq(decisions.sessionId, sessionId))
            .get()?.count ?? 0,
      };
    },
  };
}
