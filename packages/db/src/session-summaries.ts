import { displayName, displayNameColumns } from './session-display-name.js';
import {
  AgentSessionSchema,
  UsageCoverageSchema,
  type UsageCoverage,
  type AgentSessionRecord,
} from '@relavium/shared';
import { and, desc, eq, inArray, isNull, sql, type SQLWrapper } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { agentSessions, sessionNames, sessionCosts } from './schema.js';
import { validateUsageRevision } from './session-usage-write.js';
import { epochMsToIso } from './time.js';

const summaryFields = {
  id: true,
  agentSlug: true,
  title: true,
  status: true,
  modelId: true,
  createdAt: true,
  updatedAt: true,
  totalCostMicrocents: true,
} as const;
const SummaryIdentitySchema = AgentSessionSchema.pick(summaryFields);

type SummaryIdentity = Pick<AgentSessionRecord, keyof typeof summaryFields>;

/** Discovery/accounting only: no transcript, context or per-model attribution is loaded. */
export type SessionSummary = SummaryIdentity & {
  readonly titleClipped?: true;
  readonly usageCoverage: UsageCoverage;
  readonly unpricedCalls: number;
};

// TOTAL avoids SQLite integer overflow on a large history. Nonnegative integers remain
// exact throughout the safe range. Preserve invalid inputs as invalid instead of letting
// another model offset them, so the caller can qualify the corresponding meter.
function total(field: SQLWrapper, valid = sql`1`) {
  return sql<number>`case when min(typeof(${field}) = 'integer' and ${field} >= 0 and (${valid}))
    then total(${field}) else -1 end`;
}

const usageFields = {
  isLegacy: sessionCosts.isLegacy,
  inputTokens: total(sessionCosts.inputTokens),
  outputTokens: total(sessionCosts.outputTokens),
  cacheReadTokens: total(sessionCosts.cacheReadTokens),
  cacheWriteTokens: total(sessionCosts.cacheWriteTokens),
  callCount: total(
    sessionCosts.callCount,
    sql`${sessionCosts.callCount} > 0 or
    (${sessionCosts.inputTokens} = 0 and ${sessionCosts.outputTokens} = 0
      and ${sessionCosts.cacheReadTokens} = 0 and ${sessionCosts.cacheWriteTokens} = 0)`,
  ),
  unpricedCalls: total(
    sessionCosts.unpricedCalls,
    sql`${sessionCosts.unpricedCalls} <= ${sessionCosts.callCount}`,
  ),
  costMicrocents: total(sessionCosts.costMicrocents),
  conservativeMicrocents: total(sessionCosts.conservativeMicrocents),
};

type UsageSummary = Pick<typeof sessionCosts.$inferSelect, keyof typeof usageFields>;

export type SummaryVisitor =
  | ((summary: SessionSummary) => void)
  | {
      readonly start: (count: number) => void;
      readonly row: (
        summary: Omit<SessionSummary, 'unpricedCalls'>,
        usage: readonly UsageSummary[],
      ) => void;
    };

/** At most two groups per owner. The legacy aggregate is never a real model's usage. */
function readUsage(tx: TxDb, ids: string[]) {
  const groups = new Map<string, UsageSummary[]>();
  for (const { sessionId, ...usage } of tx
    .select({ sessionId: sessionCosts.sessionId, ...usageFields })
    .from(sessionCosts)
    .where(inArray(sessionCosts.sessionId, ids))
    .groupBy(sessionCosts.sessionId, sessionCosts.isLegacy)
    .all()) {
    const group = groups.get(sessionId);
    if (group) group.push(usage);
    else groups.set(sessionId, [usage]);
  }
  return groups;
}

/**
 * Exhaust all live owners in indexed 256-row keyset pages under ONE read snapshot. The visitor is
 * synchronous and must finish promptly, without blocking I/O or reentrant writes. A slow visitor
 * pins the WAL snapshot and can defer a privacy checkpoint. Rows are not accumulated by the store. Page size bounds working memory, not results.
 */
export function visitSessionSummaries(db: Db, visit: SummaryVisitor): void {
  db.transaction((tx) => {
    if (typeof visit !== 'function') {
      const count = tx
        .select({ value: sql<number>`count(*)` })
        .from(agentSessions)
        .where(isNull(agentSessions.deletedAt))
        .get();
      visit.start(count?.value ?? 0);
    }
    let cursor: { readonly updatedAt: number; readonly id: string } | undefined;
    for (;;) {
      const rows = tx
        .select({
          id: agentSessions.id,
          agentSlug: agentSessions.agentSlug,
          ...displayNameColumns,
          status: agentSessions.status,
          modelId: agentSessions.modelId,
          createdAt: agentSessions.createdAt,
          updatedAt: agentSessions.updatedAt,
          totalCostMicrocents: agentSessions.totalCostMicrocents,
          revision: agentSessions.usageMutationRevision,
          acknowledged: agentSessions.usageAckRevision,
          unverified: agentSessions.usageUnverified,
          pendingInvocations: agentSessions.usagePendingInvocations,
          unknownCalls: agentSessions.usageUnknownCalls,
        })
        .from(agentSessions)
        .leftJoin(sessionNames, eq(sessionNames.sessionId, agentSessions.id))
        .where(
          and(
            isNull(agentSessions.deletedAt),
            cursor === undefined
              ? undefined
              : sql`(${agentSessions.updatedAt}, ${agentSessions.id}) < (${cursor.updatedAt}, ${cursor.id})`,
          ),
        )
        .orderBy(desc(agentSessions.updatedAt), desc(agentSessions.id))
        .limit(256)
        .all();
      if (rows.length === 0) return;
      const pageUsage = () => {
        const ids = rows.map((row) => row.id);
        const usage = typeof visit === 'function' ? undefined : readUsage(tx, ids);
        const unpriced = usage
          ? undefined
          : new Map(
              tx
                .select({
                  sessionId: sessionCosts.sessionId,
                  count: sql<number>`sum(${sessionCosts.unpricedCalls})`,
                })
                .from(sessionCosts)
                .where(inArray(sessionCosts.sessionId, ids))
                .groupBy(sessionCosts.sessionId)
                .all()
                .map<[string, number]>((row) => [row.sessionId, row.count]),
            );

        return { usage, unpriced };
      };
      const { usage, unpriced } = pageUsage();
      const visitPage = () => {
        for (const row of rows) {
          validateUsageRevision(row.revision, row.acknowledged);
          const title = displayName(row);
          const identity = SummaryIdentitySchema.parse({
            id: row.id,
            agentSlug: row.agentSlug,
            ...(title === null ? {} : { title }),
            status: row.status,
            ...(row.modelId === null ? {} : { modelId: row.modelId }),
            createdAt: epochMsToIso(row.createdAt),
            updatedAt: epochMsToIso(row.updatedAt),
            totalCostMicrocents: row.totalCostMicrocents,
          });
          const summary = {
            ...identity,
            ...(title !== null && row.nameClipped ? { titleClipped: true as const } : {}),
            usageCoverage: UsageCoverageSchema.parse({
              unverified: row.unverified || row.revision !== row.acknowledged,
              pendingInvocations: row.pendingInvocations,
              unknownCalls: row.unknownCalls,
            }),
          };
          if (typeof visit === 'function') {
            visit({
              ...summary,
              unpricedCalls: UsageCoverageSchema.shape.unknownCalls.parse(
                unpriced?.get(row.id) ?? 0,
              ),
            });
          } else visit.row(summary, usage?.get(row.id) ?? []);
        }
      };
      visitPage();
      const last = rows.at(-1);
      if (last === undefined || rows.length < 256) return;
      cursor = { updatedAt: last.updatedAt, id: last.id };
    }
  });
}
