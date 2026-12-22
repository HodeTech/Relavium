import { createHash, randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import {
  canonicalJson,
  ChatTitleActivationSchema,
  TitleClaimSchema,
  type TitleClaim,
  type ChatTitlePurpose,
  type ChatTitleActivation,
} from '@relavium/shared';
import { openExistingRegistryWriter, type Db, type TxDb } from './client.js';
import { databaseLocation, verifyDatabaseLocation } from './database-file-identity.js';
import {
  agentSessions,
  sessionCosts,
  sessionNames,
  sessionTitleUsage,
  sessionUsageInvocations,
  titleActivations,
} from './schema.js';
import { checkTitleSpend } from './route-spend-store.js';
import { SessionUsageError } from './session-usage-revision.js';
import type { SessionUsageReceipt } from './session-usage-receipt.js';

function refuse(): never {
  throw new SessionUsageError('receipt_invalid');
}
export function titleDatabase(db: Db) {
  if (db.$client.memory || !verifyDatabaseLocation(db)) return refuse();
  const location = databaseLocation(db.$client.name);
  if (!location?.file || !verifyDatabaseLocation(db)) return refuse();
  const { path, file, parent } = location;
  const identity = createHash('sha256')
    .update(
      canonicalJson([
        path,
        String(parent.device),
        String(parent.inode),
        String(file.device),
        String(file.inode),
      ]),
    )
    .digest('hex');
  return { path, identity };
}

/** Open only an existing file and close on every mismatch. The parent rechecks its original handle at send. */
export function openTitleDatabase(expected: ReturnType<typeof titleDatabase>) {
  const client = openExistingRegistryWriter(expected.path);
  try {
    const current = titleDatabase(client.db);
    if (current.path !== expected.path || current.identity !== expected.identity) return refuse();
    return client;
  } catch (error) {
    client.sqlite.close();
    throw error;
  }
}

function natural(n: number): number {
  return Number.isSafeInteger(n) && n >= 0 ? n : refuse();
}

function chargeTime(timestamp: number): string {
  const date = new Date(natural(timestamp));
  return Number.isFinite(date.valueOf()) ? date.toISOString() : refuse();
}

function readActivation(db: Db | TxDb, operator: string): ChatTitleActivation | null {
  const row = db
    .select()
    .from(titleActivations)
    .where(eq(titleActivations.operator, operator))
    .get();
  if (!row) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(row.activation);
  } catch {
    // Parser diagnostics can include fragments of private operator state.
    return refuse();
  }
  const parsed = ChatTitleActivationSchema.safeParse(stored);
  if (
    !parsed.success ||
    parsed.data.operator !== operator ||
    canonicalJson(parsed.data) !== row.activation
  )
    return refuse();
  return parsed.data;
}

/** Use only on the dedicated no-wait owner. Commits serialize with the native send and name publication. */
export function createTitleAuthority(db: Db) {
  return {
    read: (operator: string) => readActivation(db, operator),
    replace: (expected: string | null, value: Pick<ChatTitleActivation, 'operator' | 'grant'>) => {
      const fresh = ChatTitleActivationSchema.parse({
        ...value,
        version: 1,
        generation: randomUUID(),
      });
      if (db.$client.inTransaction || db.$client.pragma('busy_timeout', { simple: true }) !== 0)
        return refuse();
      return db.transaction(
        (tx) => {
          const operator = fresh.operator;
          if ((readActivation(tx, operator)?.generation ?? null) !== expected) return refuse();
          const activation = canonicalJson(fresh);
          const written = tx
            .insert(titleActivations)
            .values({ operator, activation })
            .onConflictDoUpdate({ target: titleActivations.operator, set: { activation } })
            .run();
          if (written.changes !== 1) return refuse();
          return fresh;
        },
        { behavior: 'immediate' },
      );
    },
  };
}

export type { TitleClaim } from '@relavium/shared';

type Row = typeof sessionTitleUsage.$inferSelect;
function rows(tx: TxDb, sessionId: string) {
  return tx
    .select()
    .from(sessionTitleUsage)
    .where(eq(sessionTitleUsage.sessionId, sessionId))
    .all();
}
function counters(row?: Row) {
  return {
    calls: natural(row?.calls ?? 0),
    input: natural(row?.input ?? 0),
    output: natural(row?.output ?? 0),
    costMicrocents: natural(row?.costMicrocents ?? 0),
    unknown: natural(row?.unknown ?? 0),
    pending: row?.state === 'pending' ? 1 : 0,
  };
}

export function titleSubtotals(tx: TxDb, sessionId: string) {
  const values = rows(tx, sessionId);
  const name = tx
    .select({ generation: sessionNames.titleGeneration })
    .from(sessionNames)
    .where(eq(sessionNames.sessionId, sessionId))
    .get();
  return {
    fromCreation:
      name?.generation === '' ||
      ChatTitleActivationSchema.shape.generation.safeParse(name?.generation).success,
    automatic: counters(values.find((v) => v.purpose === 'automatic')),
    suggestion: counters(values.find((v) => v.purpose === 'suggestion')),
  };
}
export type TitleSubtotals = ReturnType<typeof titleSubtotals>;

export function verifyTitleScope(tx: TxDb, sessionId: string, model: string, claim: TitleClaim) {
  if (!TitleClaimSchema.safeParse(claim).success || claim.startedAt.length > 64) return refuse();
  const { operator, generation, expectedRevision } = claim;
  const live = readActivation(tx, operator);
  if ((live?.generation ?? null) !== generation) return refuse();
  const name = tx
    .select({
      revision: sessionNames.revision,
      source: sessionNames.source,
      titleGeneration: sessionNames.titleGeneration,
      // A predecessor's hidden export choice cannot accept automatic publication.
      legacy: sql<number>`${sessionNames.seed}='legacy' or
        (${sessionNames.seed}='pending' and ${agentSessions.title} is not null)`,
    })
    .from(sessionNames)
    .innerJoin(agentSessions, eq(agentSessions.id, sessionNames.sessionId))
    .where(eq(sessionNames.sessionId, sessionId))
    .get();
  if (name?.revision !== natural(expectedRevision)) return refuse();
  if (
    claim.purpose === 'automatic' &&
    (!live?.grant ||
      live.grant.process !== claim.process ||
      live.grant.connection !== claim.connection ||
      live.grant.deployment.model !== model ||
      name.legacy !== 0 ||
      name.titleGeneration !== generation ||
      (name.source !== 'none' && name.source !== 'local'))
  )
    return refuse();
}

/** Only the dispatch check may subtract its own confirmed pending row. */
function verifyAdmission(
  tx: TxDb,
  receipt: SessionUsageReceipt,
  claim: TitleClaim,
  ownPending: 0 | 1,
) {
  const { sessionId, model } = receipt;
  verifyTitleScope(tx, sessionId, model, claim);
  const admittedSession = () => {
    const a = agentSessions;
    const root = tx
      .select({
        input: a.totalInputTokens,
        output: a.totalOutputTokens,
        cost: a.totalCostMicrocents,
        conservative: a.totalConservativeMicrocents,
        pending: a.usagePendingInvocations,
        unknown: a.usageUnknownCalls,
        taint: a.usageUnverified,
        revision: a.usageMutationRevision,
        ack: a.usageAckRevision,
        deleted: a.deletedAt,
        cwd: a.workingDir,
        status: a.status,
      })
      .from(a)
      .where(eq(a.id, sessionId))
      .get();
    if (
      root?.deleted !== null ||
      root.cwd !== claim.workingDir ||
      root.status !== 'active' ||
      root.pending !== ownPending
    )
      return refuse();

    return root;
  };
  const root = admittedSession();
  const tokens = natural(claim.limits.tokens);
  const usd = natural(claim.limits.usd);
  const totals = titleSubtotals(tx, sessionId);
  const { automatic, suggestion } = totals;
  if (automatic.pending + suggestion.pending !== ownPending) return refuse();
  if (
    (tokens || usd) &&
    (root.taint ||
      root.revision !== root.ack ||
      root.unknown !== 0 ||
      automatic.unknown !== 0 ||
      suggestion.unknown !== 0)
  )
    throw new SessionUsageError('title_limit');
  if (tokens || usd) {
    const recordedCharges = () => {
      // A managed session update can leave perfectly valid coverage flags while
      // its saved counters disagree with the model ledger. Compare both axes
      // separately. Worker and other auxiliary usage may add extra observations.
      let input = 0,
        output = 0,
        cache = 0,
        calls = 0,
        cost = 0;
      const c = sessionCosts;
      for (const row of tx
        .select({
          legacy: c.isLegacy,
          input: c.inputTokens,
          output: c.outputTokens,
          read: c.cacheReadTokens,
          written: c.cacheWriteTokens,
          calls: c.callCount,
          cost: c.costMicrocents,
          unpriced: c.unpricedCalls,
        })
        .from(c)
        .where(eq(c.sessionId, sessionId))
        .all()) {
        if (row.legacy) return refuse();
        calls = natural(calls + natural(row.calls));
        if (usd) {
          if (row.unpriced !== 0) return refuse();
          cost = natural(cost + natural(row.cost));
        }
        if (tokens) {
          input = natural(input + natural(row.input));
          output = natural(output + natural(row.output));
          cache = natural(cache + natural(row.read) + natural(row.written));
          if (!row.calls && (row.input || row.output || row.read || row.written)) return refuse();
        }
      }

      return { input, output, cache, calls, cost };
    };
    const { input, output, cache, calls, cost } = recordedCharges();
    const verifyTotals = () => {
      if (automatic.calls + suggestion.calls > calls) return refuse();
      if (
        usd &&
        (cost !== root.cost || automatic.costMicrocents + suggestion.costMicrocents > cost)
      )
        return refuse();
      if (
        tokens &&
        (!Number.isSafeInteger(input + output + cache) ||
          natural(root.input) + automatic.input + suggestion.input > input ||
          natural(root.output) + automatic.output + suggestion.output > output)
      )
        return refuse();
    };
    verifyTotals();
  }
  if (
    tokens &&
    (!totals.fromCreation ||
      natural(
        natural(root.input) +
          natural(root.output) +
          automatic.input +
          automatic.output +
          suggestion.input +
          suggestion.output,
      ) >= tokens)
  )
    throw new SessionUsageError('title_limit');
  if (usd && natural(natural(root.cost) + natural(root.conservative)) >= usd)
    throw new SessionUsageError('title_limit');
}

function key(receipt: SessionUsageReceipt, purpose: ChatTitlePurpose) {
  return and(
    eq(sessionTitleUsage.sessionId, receipt.sessionId),
    eq(sessionTitleUsage.purpose, purpose),
  );
}
// Match the original review even if a second valid claim is supplied. The live
// budget is deliberately re-evaluated and never acts as an identity.
function correlation(receipt: SessionUsageReceipt, claim: TitleClaim) {
  const authority = createHash('sha256')
    .update(
      canonicalJson({ ...claim, limits: null, model: receipt.model, sessionId: receipt.sessionId }),
    )
    .digest('hex');
  return canonicalJson({ invocation: receipt.invocation, authority });
}

function matching(tx: TxDb, receipt: SessionUsageReceipt, claim: TitleClaim) {
  const row = tx.select().from(sessionTitleUsage).where(key(receipt, claim.purpose)).get();
  if (
    !row ||
    row.attemptId !== claim.attemptId ||
    row.revision !== claim.expectedRevision ||
    row.invocation !== correlation(receipt, claim)
  )
    return refuse();
  return row;
}

/** Claim and durable pending evidence commit together. Never replace an outstanding attempt. */
export function claimTitle(tx: TxDb, receipt: SessionUsageReceipt, claim: TitleClaim) {
  const purpose = claim.purpose;
  verifyAdmission(tx, receipt, claim, 0);
  for (const row of rows(tx, receipt.sessionId)) {
    if (
      row.state === 'pending' ||
      row.state === 'incomplete' ||
      row.attemptId === claim.attemptId ||
      (row.purpose === 'automatic' && purpose === 'automatic')
    )
      return refuse();
  }
  const detail = {
    attemptId: claim.attemptId,
    invocation: correlation(receipt, claim),
    state: 'pending' as const,
    revision: claim.expectedRevision,
    startedAt: claim.startedAt,
  };
  const written = tx
    .insert(sessionTitleUsage)
    .values({ sessionId: receipt.sessionId, purpose, ...detail })
    .onConflictDoUpdate({
      target: [sessionTitleUsage.sessionId, sessionTitleUsage.purpose],
      set: detail,
    })
    .run();
  if (written.changes !== 1) return refuse();
}

export function checkTitleHandoff(tx: TxDb, receipt: SessionUsageReceipt, claim: TitleClaim) {
  if (matching(tx, receipt, claim).state !== 'pending') return refuse();
  const inv = receipt.invocation;
  const u = sessionUsageInvocations;
  const pending = tx
    .select()
    .from(u)
    .where(
      and(
        eq(u.sessionId, receipt.sessionId),
        eq(u.producerId, inv.producerId),
        eq(u.ordinal, inv.ordinal),
      ),
    )
    .get();
  if (
    pending?.coverageState !== 'pending' ||
    pending.model !== receipt.model ||
    pending.dispatchId !== inv.dispatchId ||
    pending.round !== inv.round ||
    pending.chainAttempt !== inv.chainAttempt
  )
    return refuse();
  verifyAdmission(tx, receipt, claim, 1);
  checkTitleSpend(tx, claim.attemptId, receipt, 'handoff', claim.limits.usd);
}

export function checkTitlePublication(tx: TxDb, receipt: SessionUsageReceipt, claim: TitleClaim) {
  verifyTitleScope(tx, receipt.sessionId, receipt.model, claim);
  const row = matching(tx, receipt, claim);
  checkTitleSpend(tx, claim.attemptId, receipt, 'publication', 0);
  // The association and state describe this invocation. Lifetime unknowns
  // still gate a binding budget, but cannot invalidate a later verified receipt.
  if (row.state !== 'settled' || row.calls < 1 || !row.chargedAt) return refuse();
}

/** Caller has already proved possession of the receipt on the original connection. */
export function settleTitle(
  tx: TxDb,
  receipt: SessionUsageReceipt,
  claim: TitleClaim,
  result:
    | 'incomplete'
    | 'closed'
    | {
        inputTokens: number;
        outputTokens: number;
        costMicrocents: number;
        priced: boolean;
        ts: number;
      },
) {
  const prior = matching(tx, receipt, claim);
  if (prior.state !== 'pending' && prior.state !== 'incomplete') return refuse();
  const change =
    typeof result === 'string'
      ? {
          state: result,
          unknown: natural(prior.unknown + (result === 'incomplete' ? 1 : 0)),
        }
      : {
          // Only a verified zero-rate receipt is publishable. Keep all
          // counters even for an unpriced or unexpectedly billed attempt.
          state:
            result.priced && result.costMicrocents === 0
              ? ('settled' as const)
              : ('closed' as const),
          unknown: natural(
            prior.unknown - (prior.state === 'incomplete' ? 1 : 0) + (result.priced ? 0 : 1),
          ),
          input: natural(prior.input + natural(result.inputTokens)),
          output: natural(prior.output + natural(result.outputTokens)),
          costMicrocents: natural(prior.costMicrocents + natural(result.costMicrocents)),
          calls: natural(prior.calls + 1),
          chargedAt: chargeTime(result.ts),
        };
  if (
    tx.update(sessionTitleUsage).set(change).where(key(receipt, claim.purpose)).run().changes !== 1
  )
    return refuse();
}
