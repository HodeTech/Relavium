import { createHash } from 'node:crypto';

import {
  canonicalJson,
  ownUsageEvidence,
  UsageEvidenceSchema,
  type UsageEvidence,
  type UsageInvocation,
} from '@relavium/shared';
import { RelaviumError } from '@relavium/shared/relavium-error';
import { ProviderDigestSchema } from '@relavium/shared/provider-definition';
import {
  reserveRouteSpend,
  routeUsageWithinLimits,
  settleRouteSpend,
} from '@relavium/shared/route-spend';
import {
  NON_METERED_ROUTE_EVIDENCE,
  RouteSpendBasisSchema,
  type RouteSpendBasis,
} from '@relavium/shared/route-spend-basis';
import { and, desc, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { withBusyRetry } from './retry.js';
import {
  agentSessions,
  modelDiagnostics,
  routeSpendAttempts,
  routeUnpricedGrants,
  signedCatalogHeads,
} from './schema.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

export const invocationId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
export type RouteSpendAttempt = typeof routeSpendAttempts.$inferSelect;

export function spendOwnerSha256(owner: {
  readonly kind: 'session' | 'run' | 'diagnostic';
  readonly id: string;
}): string {
  return createHash('sha256')
    .update(canonicalJson(['route-spend-owner-v1', owner.kind, owner.id]), 'utf8')
    .digest('hex');
}

export function spendUsageSha256(invocation: UsageInvocation): string {
  return createHash('sha256')
    .update(canonicalJson(['route-spend-usage-v1', invocation]), 'utf8')
    .digest('hex');
}

/** Acknowledge only the exact USD charge, inside the session's actual-cost transaction. */
export function acknowledgeRouteSessionCost(
  tx: TxDb,
  sessionId: string,
  invocation: UsageInvocation,
  amount: number,
  now: number,
): void {
  tx.update(routeSpendAttempts)
    .set({ sessionCostAcknowledgedAt: now })
    .where(
      and(
        eq(
          routeSpendAttempts.ownerScopeSha256,
          spendOwnerSha256({ kind: 'session', id: sessionId }),
        ),
        eq(routeSpendAttempts.usageSha256, spendUsageSha256(invocation)),
        eq(routeSpendAttempts.unit, 'USD'),
        eq(routeSpendAttempts.scale, 8),
        eq(routeSpendAttempts.status, 'settled'),
        eq(routeSpendAttempts.realized, amount),
      ),
    )
    .run();
}

export class RouteSpendStateError extends RelaviumError {
  constructor(
    readonly reason:
      | 'invalid_basis'
      | 'incomplete_price'
      | 'cap_required'
      | 'cap_mismatch'
      | 'cap_exhausted'
      | 'session_cap_exhausted'
      | 'clock_changed'
      | 'already_dispatched'
      | 'conflicting_receipt'
      | 'storage_unavailable',
  ) {
    super('The requested route spend could not be authorized or settled.');
  }
}

export interface ReserveInput {
  readonly invocationId: string;
  readonly ownerScopeSha256: string;
  readonly usageSha256?: string;
  readonly runNodeId?: string;
  readonly parentSessionScopeSha256?: string;
  readonly basis: RouteSpendBasis;
  readonly cap?: Readonly<{ unit: string; scale: number; maximum: number }>;
  readonly ownerCreditMaximum?: number;
  readonly sessionUsdCap?: { readonly id: string; readonly maximum: number };
  readonly dispatchIntent?: true;
  readonly view?: {
    readonly scopeSha256: string;
    readonly routeKey: string;
    readonly sha256: string;
    readonly expectedSha256?: string;
    readonly sessionTurn?: number;
  };
  readonly now: number;
}

export type RouteSpendOutcome =
  | { readonly kind: 'unsent' }
  | { readonly kind: 'uncertain' }
  | {
      readonly kind: 'measured';
      readonly usage: UsageEvidence;
      readonly from: number;
      readonly to: number;
    };

function lookup(db: Db | TxDb, id: string): RouteSpendAttempt | undefined {
  return db.select().from(routeSpendAttempts).where(eq(routeSpendAttempts.invocationId, id)).get();
}

export function basisOf(row: RouteSpendAttempt): RouteSpendBasis {
  let candidate: unknown;
  try {
    candidate = JSON.parse(row.basisJson);
  } catch {
    throw new RouteSpendStateError('invalid_basis');
  }
  const basis = RouteSpendBasisSchema.safeParse(candidate);
  if (
    !basis.success ||
    createHash('sha256').update(row.basisJson, 'utf8').digest('hex') !== row.basisSha256 ||
    basis.data.price.unit !== row.unit ||
    basis.data.price.scale !== row.scale
  )
    throw new RouteSpendStateError('invalid_basis');
  return basis.data;
}

function readLatestView(db: Db | TxDb, scopeSha256: string, routeKey: string, model: string) {
  return db
    .select()
    .from(routeSpendAttempts)
    .where(
      and(
        eq(routeSpendAttempts.viewScopeSha256, scopeSha256),
        eq(routeSpendAttempts.viewRouteKey, routeKey),
        eq(routeSpendAttempts.model, model),
      ),
    )
    .orderBy(desc(routeSpendAttempts.viewSessionTurn), desc(routeSpendAttempts.createdAt))
    .limit(1)
    .get();
}

function addExposure(
  tx: TxDb,
  unit: string,
  scale: number,
  billingScopeSha256: string,
  ownerScopeSha256?: string,
): number {
  const row = tx
    .select({
      total: sql<number>`COALESCE(SUM(
        CASE WHEN ${routeSpendAttempts.status} = 'settled' THEN ${routeSpendAttempts.realized}
        WHEN ${routeSpendAttempts.status} = 'released' THEN 0
        ELSE ${routeSpendAttempts.reserved} END
      ), 0)`,
      minScale: sql<number | null>`MIN(${routeSpendAttempts.scale})`,
      maxScale: sql<number | null>`MAX(${routeSpendAttempts.scale})`,
    })
    .from(routeSpendAttempts)
    .where(
      and(
        eq(routeSpendAttempts.unit, unit),
        eq(routeSpendAttempts.billingScopeSha256, billingScopeSha256),
        ownerScopeSha256 === undefined
          ? undefined
          : eq(routeSpendAttempts.ownerScopeSha256, ownerScopeSha256),
      ),
    )
    .get();
  if (row === undefined || !isCount(row.total)) throw new RouteSpendStateError('cap_exhausted');
  if (row.minScale !== null && (row.minScale !== scale || row.maxScale !== scale))
    throw new RouteSpendStateError('cap_mismatch');
  return row.total;
}

/** The actual-cost acknowledgement shares the transaction that moves a charge to the session total. */
function assertSessionCapacity(
  tx: TxDb,
  scope: string,
  limit: { readonly id: string; readonly maximum: number },
  reserved: number,
): void {
  const session = tx
    .select({
      actual: agentSessions.totalCostMicrocents,
      legacyHold: agentSessions.totalConservativeMicrocents,
    })
    .from(agentSessions)
    .where(eq(agentSessions.id, limit.id))
    .get();
  if (session === undefined || !isCount(session.actual) || !isCount(session.legacyHold))
    throw new RouteSpendStateError('invalid_basis');
  const route = tx
    .select({
      unsummed: sql<number>`COALESCE(SUM(
      CASE WHEN ${routeSpendAttempts.status} = 'settled' THEN ${routeSpendAttempts.realized}
      ELSE ${routeSpendAttempts.reserved} END), 0)`,
    })
    .from(routeSpendAttempts)
    .where(
      and(
        eq(routeSpendAttempts.ownerScopeSha256, scope),
        eq(routeSpendAttempts.unit, 'USD'),
        eq(routeSpendAttempts.scale, 8),
        isNull(routeSpendAttempts.sessionCostAcknowledgedAt),
        inArray(routeSpendAttempts.status, [
          'reserved',
          'pending_dispatch',
          'settled',
          'uncertain',
        ]),
      ),
    )
    .get();
  if (
    route === undefined ||
    !isCount(route.unsummed) ||
    reserved > limit.maximum - session.actual - session.legacyHold - route.unsummed
  )
    throw new RouteSpendStateError('session_cap_exhausted');
}

function checkClock(now: number, from: number, to?: number): void {
  if (!isCount(now) || now < from || (to !== undefined && now > to))
    throw new RouteSpendStateError('clock_changed');
}

export function nonMeteredTitleBasis(basis: RouteSpendBasis) {
  return (
    basis.authority.kind === 'operator' &&
    basis.price.unit === 'USD' &&
    basis.price.scale === 8 &&
    basis.price.evidenceRef === NON_METERED_ROUTE_EVIDENCE &&
    !basis.price.contextTiers.length &&
    basis.price.rates.every(({ amount }) => amount === '0')
  );
}

/** Only a new, zero-price reservation. Do not queue behind another writer. */
export function reserveTitleSpend(db: Db, input: ReserveInput) {
  if (
    db.$client.inTransaction ||
    db.$client.pragma('busy_timeout', { simple: true }) !== 0 ||
    !input.usageSha256 ||
    !input.dispatchIntent ||
    !nonMeteredTitleBasis(input.basis)
  )
    throw new RouteSpendStateError('invalid_basis');
  return withOwnedSqlite(() =>
    db.transaction(
      (tx) => {
        const result = spendWrites((work) => work(tx), false).reserve(input);
        if (result.kind !== 'reserved' || result.attempt.reserved !== 0)
          throw new RouteSpendStateError('conflicting_receipt');
        return result.attempt;
      },
      { behavior: 'immediate' },
    ),
  );
}

/** Called in the dispatch transaction, and again after both ledger writes. */
export function checkTitleSpend(
  tx: TxDb,
  id: string,
  identity: { sessionId: string; model: string; invocation: UsageInvocation },
  stage: 'handoff' | 'publication',
  usd: number,
) {
  const row = lookup(tx, id);
  const owner = spendOwnerSha256({ kind: 'session', id: identity.sessionId });
  if (
    row?.ownerScopeSha256 !== owner ||
    row.usageSha256 !== spendUsageSha256(identity.invocation) ||
    row.model !== identity.model ||
    !nonMeteredTitleBasis(basisOf(row)) ||
    row.reserved !== 0 ||
    (stage === 'handoff'
      ? row.status !== 'pending_dispatch' || row.finishedAt !== null
      : row.status !== 'settled' || row.realized !== 0 || row.sessionCostAcknowledgedAt === null)
  )
    throw new RouteSpendStateError('conflicting_receipt');
  // Require positive headroom even on a free route. This attempt contributes exactly zero.
  if (stage === 'handoff' && usd)
    assertSessionCapacity(tx, owner, { id: identity.sessionId, maximum: usd }, 1);
  return row;
}

/** Synchronous forecast only. The child must independently settle the original row. */
export function previewTitleSpend(row: RouteSpendAttempt, outcome: RouteSpendOutcome, now: number) {
  if (
    row.status !== 'pending_dispatch' ||
    row.reserved !== 0 ||
    !nonMeteredTitleBasis(basisOf(row))
  )
    throw new RouteSpendStateError('invalid_basis');
  return closeOutcome(row, outcome, now);
}

/** A reviewed free route settles independently of the token ledger. Recheck
 * the original evidence for maintenance without acknowledging a cost, changing
 * usage coverage, or treating an arbitrary zero as a free receipt. */
export function verifiedFreeIncompleteSpend(row: RouteSpendAttempt): boolean {
  if (
    row.status !== 'settled' ||
    row.unit !== 'USD' ||
    row.reserved !== 0 ||
    row.realized !== 0 ||
    row.billingScopeSha256 !== row.ownerScopeSha256 ||
    !invocationId.test(row.invocationId) ||
    !ProviderDigestSchema.safeParse(row.usageSha256).success ||
    row.dispatchAt === null ||
    row.finishedAt === null ||
    row.outcomeJson === null
  )
    return false;
  try {
    const basis = basisOf(row);
    if (
      !nonMeteredTitleBasis(basis) ||
      canonicalJson(basis) !== row.basisJson ||
      basis.provider !== row.provider ||
      basis.route !== row.route ||
      basis.model !== row.model ||
      reserveRouteSpend(basis.price, basis.metering, basis.limits, basis.window) !== 0
    )
      return false;
    checkClock(row.createdAt, basis.window.from, basis.window.to);
    checkClock(row.dispatchAt, row.createdAt);
    checkClock(row.finishedAt, row.dispatchAt);
    const raw: unknown = JSON.parse(row.outcomeJson);
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('usage' in raw) ||
      !('from' in raw) ||
      typeof raw.from !== 'number' ||
      !isCount(raw.from) ||
      !('to' in raw) ||
      typeof raw.to !== 'number' ||
      !isCount(raw.to)
    )
      return false;
    const usage = UsageEvidenceSchema.parse(raw.usage);
    if (usage.kind === 'complete') return false;
    const outcome = { kind: 'measured', from: raw.from, to: raw.to, usage } as const;
    return (
      canonicalJson(outcome) === row.outcomeJson &&
      closeOutcome(row, outcome, row.finishedAt, basis).status === 'settled'
    );
  } catch {
    return false;
  }
}

function closeOutcome(
  row: RouteSpendAttempt,
  outcome: RouteSpendOutcome,
  now: number,
  verifiedBasis?: RouteSpendBasis,
) {
  if (outcome.kind === 'unsent') return { status: 'released' as const, realized: null };
  if (outcome.kind === 'uncertain') return { status: 'uncertain' as const, realized: null };
  const basis = verifiedBasis ?? basisOf(row);
  const inWindow =
    row.dispatchAt !== null &&
    outcome.from >= row.dispatchAt &&
    outcome.to >= outcome.from &&
    outcome.to <= now &&
    outcome.from >= basis.window.from &&
    outcome.to <= basis.window.to;
  const nonMetered =
    basis.authority.kind === 'operator' &&
    basis.price.unit === 'USD' &&
    row.reserved === 0 &&
    basis.price.evidenceRef === NON_METERED_ROUTE_EVIDENCE &&
    basis.price.contextTiers.length === 0 &&
    basis.price.rates.every(({ amount }) => amount === '0');
  // A reviewed no-charge basis proves the charge without inventing any native usage.
  // The measured outcome keeps the original partial/missing quantities for coverage.
  const evidence = ownUsageEvidence(outcome.usage);
  const known =
    evidence.kind === 'complete'
      ? evidence.usage
      : evidence.kind === 'partial'
        ? evidence.known
        : undefined;
  const withinLimits = routeUsageWithinLimits(basis.limits, known);
  const incompleteWithoutConflict =
    evidence.kind !== 'complete' &&
    (evidence.reason === 'not_reported' || evidence.reason === 'missing_fields');
  if (inWindow && withinLimits && nonMetered && incompleteWithoutConflict)
    return { status: 'settled' as const, realized: 0 };
  const realized =
    inWindow && withinLimits && evidence.kind === 'complete'
      ? settleRouteSpend(basis.price, basis.metering, evidence, outcome)
      : undefined;
  return realized === undefined || realized > row.reserved
    ? { status: 'uncertain' as const, realized: null }
    : { status: 'settled' as const, realized };
}

/** Every capacity change must commit before a caller can observe success. */
function writeSpend<T>(db: Db, operation: (tx: TxDb) => T): T {
  if (db.$client.inTransaction) throw new RouteSpendStateError('storage_unavailable');
  return withOwnedSqlite(() =>
    withBusyRetry(() => db.transaction(operation, { behavior: 'immediate' })),
  );
}

/** Package-private. A diagnostic and its ledger row must move in the same transaction. */
export function withDiagnosticSpend<T>(
  db: Db,
  operation: (tx: TxDb, ledger: Pick<ReturnType<typeof spendWrites>, 'reserve' | 'settle'>) => T,
): T {
  return writeSpend(db, (tx) =>
    operation(
      tx,
      spendWrites((work) => work(tx), true),
    ),
  );
}

function spendWrites(write: <T>(work: (tx: TxDb) => T) => T, diagnostic: boolean) {
  function assertOwner(tx: TxDb, id: string) {
    const owner = tx
      .select({ id: modelDiagnostics.id })
      .from(modelDiagnostics)
      .where(eq(modelDiagnostics.id, id))
      .get();
    if ((owner !== undefined) !== diagnostic) throw new RouteSpendStateError('conflicting_receipt');
  }

  return {
    reserve(input: ReserveInput) {
      const checked = RouteSpendBasisSchema.safeParse(input.basis);
      if (
        !checked.success ||
        !invocationId.test(input.invocationId) ||
        !ProviderDigestSchema.safeParse(input.ownerScopeSha256).success ||
        (input.usageSha256 !== undefined &&
          !ProviderDigestSchema.safeParse(input.usageSha256).success)
      )
        throw new RouteSpendStateError('invalid_basis');
      const basis = checked.data;
      checkClock(input.now, basis.window.from, basis.window.to);
      const unit = basis.price.unit;
      const scale = basis.price.scale;
      const cap = input.cap;
      if (cap === undefined && unit !== 'USD') throw new RouteSpendStateError('cap_required');
      if (cap !== undefined && (cap.unit !== unit || cap.scale !== scale || !isCount(cap.maximum)))
        throw new RouteSpendStateError('cap_mismatch');
      const sessionCap = input.sessionUsdCap;
      if (
        sessionCap !== undefined &&
        (unit !== 'USD' ||
          !isCount(sessionCap.maximum) ||
          spendOwnerSha256({ kind: 'session', id: sessionCap.id }) !== input.ownerScopeSha256)
      )
        throw new RouteSpendStateError('cap_mismatch');
      const ownerLimit = input.ownerCreditMaximum;
      if (ownerLimit !== undefined && (unit === 'USD' || !isCount(ownerLimit)))
        throw new RouteSpendStateError('cap_mismatch');
      const basisJson = canonicalJson(basis);
      if (Buffer.byteLength(basisJson) > 65536) throw new RouteSpendStateError('invalid_basis');
      const basisSha256 = createHash('sha256').update(basisJson, 'utf8').digest('hex');
      const billingScopeSha256 = unit === 'USD' ? input.ownerScopeSha256 : basis.accountScopeSha256;
      const reserved = reserveRouteSpend(basis.price, basis.metering, basis.limits, basis.window);
      if (reserved === undefined) throw new RouteSpendStateError('incomplete_price');
      return write((tx) => {
        assertOwner(tx, input.invocationId);
        const view = input.view;
        if (view !== undefined) {
          const current = readLatestView(tx, view.scopeSha256, view.routeKey, basis.model);
          const previous = current?.viewSha256 ?? undefined;
          if (
            view.routeKey !== basis.routeKey ||
            (previous !== view.expectedSha256 && previous !== view.sha256)
          )
            throw new RouteSpendStateError('invalid_basis');
        }
        const existing = lookup(tx, input.invocationId);
        if (existing !== undefined) {
          if (
            existing.basisSha256 !== basisSha256 ||
            existing.ownerScopeSha256 !== input.ownerScopeSha256 ||
            existing.usageSha256 !== (input.usageSha256 ?? null) ||
            existing.runNodeId !== (input.runNodeId ?? null) ||
            existing.cap !== (cap?.maximum ?? null)
          )
            throw new RouteSpendStateError('conflicting_receipt');
          return { kind: 'existing' as const, attempt: existing };
        }
        if (
          cap !== undefined &&
          reserved > cap.maximum - addExposure(tx, unit, scale, billingScopeSha256)
        )
          throw new RouteSpendStateError('cap_exhausted');
        if (
          ownerLimit !== undefined &&
          reserved >
            ownerLimit - addExposure(tx, unit, scale, billingScopeSha256, input.ownerScopeSha256)
        )
          throw new RouteSpendStateError('cap_exhausted');
        if (sessionCap !== undefined)
          assertSessionCapacity(tx, input.ownerScopeSha256, sessionCap, reserved);
        if (basis.authority.kind === 'catalog') {
          const channel = basis.authority.generation.channel;
          // An accepted request observes this time durably. A later restart cannot
          // reselect a cheaper dated schedule by moving the wall clock backwards.
          const observed = tx
            .update(signedCatalogHeads)
            .set({ observedAt: input.now })
            .where(
              and(
                eq(signedCatalogHeads.channel, channel),
                sql`${signedCatalogHeads.observedAt} <= ${input.now}`,
              ),
            )
            .run();
          if (observed.changes !== 1) throw new RouteSpendStateError('clock_changed');
        }
        const attempt = tx
          .insert(routeSpendAttempts)
          .values({
            invocationId: input.invocationId,
            ownerScopeSha256: input.ownerScopeSha256,
            usageSha256: input.usageSha256 ?? null,
            runNodeId: input.runNodeId ?? null,
            parentSessionScopeSha256: input.parentSessionScopeSha256 ?? null,
            viewScopeSha256: view?.scopeSha256 ?? null,
            viewRouteKey: view?.routeKey ?? null,
            viewSha256: view?.sha256 ?? null,
            viewSessionTurn: view?.sessionTurn ?? null,
            billingScopeSha256,
            provider: basis.provider,
            route: basis.route,
            model: basis.model,
            unit,
            scale,
            basisSha256,
            basisJson,
            cap: cap?.maximum ?? null,
            reserved,
            status: input.dispatchIntent === true ? 'pending_dispatch' : 'reserved',
            dispatchAt: input.dispatchIntent === true ? input.now : null,
            createdAt: input.now,
          })
          .returning()
          .get();
        return { kind: 'reserved' as const, attempt };
      });
    },

    /** Commit the uncertain boundary before entering any code that may send the request. */
    markDispatch(invocationId: string, now: number): RouteSpendAttempt {
      return write((tx) => {
        const row = lookup(tx, invocationId);
        if (row?.status !== 'reserved') throw new RouteSpendStateError('already_dispatched');
        const basis = basisOf(row);
        checkClock(now, row.createdAt, basis.window.to);
        return tx
          .update(routeSpendAttempts)
          .set({ status: 'pending_dispatch', dispatchAt: now })
          .where(eq(routeSpendAttempts.invocationId, invocationId))
          .returning()
          .get();
      });
    },

    settle(invocationId: string, now: number, outcome: RouteSpendOutcome): RouteSpendAttempt {
      const owned =
        outcome.kind === 'measured'
          ? {
              kind: outcome.kind,
              usage: ownUsageEvidence(outcome.usage),
              from: outcome.from,
              to: outcome.to,
            }
          : { kind: outcome.kind };
      const outcomeJson = canonicalJson(owned);
      if (Buffer.byteLength(outcomeJson) > 8192)
        throw new RouteSpendStateError('conflicting_receipt');
      return write((tx) => {
        assertOwner(tx, invocationId);
        const row = lookup(tx, invocationId);
        if (row === undefined) throw new RouteSpendStateError('conflicting_receipt');
        checkClock(now, row.createdAt);
        if (row.finishedAt !== null) {
          if (outcomeJson !== row.outcomeJson)
            throw new RouteSpendStateError('conflicting_receipt');
          return row;
        }
        if (row.status === 'reserved' && outcome.kind !== 'unsent')
          throw new RouteSpendStateError('conflicting_receipt');
        const settled = closeOutcome(row, owned, now);
        return tx
          .update(routeSpendAttempts)
          .set({ ...settled, finishedAt: now, outcomeJson })
          .where(eq(routeSpendAttempts.invocationId, invocationId))
          .returning()
          .get();
      });
    },
  };
}

/** A reservation survives process exit. */
export function createRouteSpendStore(db: Db) {
  return {
    ...spendWrites((work) => writeSpend(db, work), false),

    attempt(id: string) {
      return withOwnedSqlite(() => lookup(db, id));
    },

    latestPriceView(scopeSha256: string, routeKey: string, model: string) {
      return withOwnedSqlite(() => {
        const row = readLatestView(db, scopeSha256, routeKey, model);
        return row?.viewSha256 == null
          ? undefined
          : {
              basis: basisOf(row),
              sha256: row.viewSha256,
              sessionTurn: row.viewSessionTurn,
            };
      });
    },

    nativeCreditSpending(ownerScopeSha256: string) {
      return withOwnedSqlite(() => {
        const rows = db
          .select({
            provider: routeSpendAttempts.provider,
            unit: routeSpendAttempts.unit,
            scale: routeSpendAttempts.scale,
            realized: sql<number>`SUM(CASE WHEN ${routeSpendAttempts.status} = 'settled' THEN ${routeSpendAttempts.realized} ELSE 0 END)`,
            held: sql<number>`SUM(CASE WHEN ${routeSpendAttempts.status} = 'settled' THEN 0 ELSE ${routeSpendAttempts.reserved} END)`,
          })
          .from(routeSpendAttempts)
          .where(
            and(
              or(
                eq(routeSpendAttempts.ownerScopeSha256, ownerScopeSha256),
                eq(routeSpendAttempts.parentSessionScopeSha256, ownerScopeSha256),
              ),
              ne(routeSpendAttempts.unit, 'USD'),
              inArray(routeSpendAttempts.status, [
                'reserved',
                'pending_dispatch',
                'uncertain',
                'settled',
              ]),
            ),
          )
          .groupBy(routeSpendAttempts.provider, routeSpendAttempts.unit, routeSpendAttempts.scale)
          .orderBy(routeSpendAttempts.provider, routeSpendAttempts.unit, routeSpendAttempts.scale)
          .all();
        if (
          rows.some(
            (row) => !isCount(row.realized) || !isCount(row.held) || row.scale < 0 || row.scale > 8,
          )
        )
          throw new RouteSpendStateError('invalid_basis');
        return rows;
      });
    },

    /** Operator review only. Never expose the request, price basis, account,
     * provider response or usage digest. Neither this read nor estimate release
     * can settle a provider receipt. */
    reviewSessionUsdReceipts(sessionId: string) {
      const owner = spendOwnerSha256({ kind: 'session', id: sessionId });
      return withOwnedSqlite(() => {
        const rows = db
          .select({
            localId: routeSpendAttempts.invocationId,
            provider: routeSpendAttempts.provider,
            route: routeSpendAttempts.route,
            model: routeSpendAttempts.model,
            at: routeSpendAttempts.createdAt,
            status: routeSpendAttempts.status,
            reserved: routeSpendAttempts.reserved,
            realized: routeSpendAttempts.realized,
          })
          .from(routeSpendAttempts)
          .where(
            and(
              eq(routeSpendAttempts.ownerScopeSha256, owner),
              eq(routeSpendAttempts.unit, 'USD'),
              eq(routeSpendAttempts.scale, 8),
              isNull(routeSpendAttempts.sessionCostAcknowledgedAt),
              inArray(routeSpendAttempts.status, [
                'reserved',
                'pending_dispatch',
                'uncertain',
                'settled',
              ]),
            ),
          )
          .orderBy(desc(routeSpendAttempts.createdAt), desc(routeSpendAttempts.invocationId))
          .all();
        return rows.flatMap(({ reserved, realized, status, ...row }) => {
          const amount = status === 'settled' ? realized : reserved;
          if (
            amount === null ||
            !isCount(amount) ||
            !invocationId.test(row.localId) ||
            !isCount(row.at) ||
            !Number.isFinite(new Date(row.at).getTime())
          )
            throw new RouteSpendStateError('invalid_basis');
          return amount === 0 ? [] : [{ ...row, status, amount }];
        });
      });
    },

    /** One session-scoped fact, never a total or an inference from missing receipts.
     * Check at most one saved price basis, including after the spend was acknowledged.
     * No request fields or billing identifiers cross the operator display boundary. */
    reviewSessionNoChargeAttempt(sessionId: string): 'settled' | 'unconfirmed' | undefined {
      const owner = spendOwnerSha256({ kind: 'session', id: sessionId });
      return withOwnedSqlite(() => {
        const row = db
          .select()
          .from(routeSpendAttempts)
          .where(
            and(
              eq(routeSpendAttempts.ownerScopeSha256, owner),
              eq(routeSpendAttempts.unit, 'USD'),
              eq(routeSpendAttempts.scale, 8),
              eq(routeSpendAttempts.reserved, 0),
              inArray(routeSpendAttempts.status, ['pending_dispatch', 'uncertain', 'settled']),
            ),
          )
          .orderBy(desc(routeSpendAttempts.createdAt), desc(routeSpendAttempts.invocationId))
          .limit(1)
          .get();
        if (!row || !nonMeteredTitleBasis(basisOf(row))) return undefined;
        if (row.status === 'settled') return row.realized === 0 ? 'settled' : undefined;
        return row.realized === null ? 'unconfirmed' : undefined;
      });
    },

    readUsdExposure(ownerScopeSha256: string) {
      return withOwnedSqlite(() =>
        db
          .select({
            usageSha256: routeSpendAttempts.usageSha256,
            model: routeSpendAttempts.model,
            runNodeId: routeSpendAttempts.runNodeId,
            sessionCostAcknowledgedAt: routeSpendAttempts.sessionCostAcknowledgedAt,
            status: routeSpendAttempts.status,
            reserved: routeSpendAttempts.reserved,
            realized: routeSpendAttempts.realized,
          })
          .from(routeSpendAttempts)
          .where(
            and(
              eq(routeSpendAttempts.ownerScopeSha256, ownerScopeSha256),
              eq(routeSpendAttempts.unit, 'USD'),
              eq(routeSpendAttempts.scale, 8),
              inArray(routeSpendAttempts.status, ['pending_dispatch', 'uncertain', 'settled']),
            ),
          )
          .all(),
      );
    },

    /** Both priced and unpriced sends may have crossed the native boundary. */
    readPossiblyDispatchedRunNodes(ownerScopeSha256: string): readonly (string | null)[] {
      return withOwnedSqlite(() => {
        const priced = db
          .selectDistinct({ nodeId: routeSpendAttempts.runNodeId })
          .from(routeSpendAttempts)
          .where(
            and(
              eq(routeSpendAttempts.ownerScopeSha256, ownerScopeSha256),
              inArray(routeSpendAttempts.status, ['pending_dispatch', 'uncertain', 'settled']),
            ),
          )
          .all();
        const exceptions = db
          .selectDistinct({ nodeId: routeUnpricedGrants.runNodeId })
          .from(routeUnpricedGrants)
          .where(
            and(
              eq(routeUnpricedGrants.ownerScopeSha256, ownerScopeSha256),
              inArray(routeUnpricedGrants.status, ['claimed', 'uncertain']),
            ),
          )
          .all();
        return [...priced, ...exceptions].map(({ nodeId }) => nodeId);
      });
    },
  };
}

export type NativeCreditSpending = ReturnType<
  ReturnType<typeof createRouteSpendStore>['nativeCreditSpending']
>[number];
