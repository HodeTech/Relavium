import { createHash } from 'node:crypto';

import { canonicalJson, ownUsageEvidence, type UsageEvidence } from '@relavium/shared';
import { RelaviumError } from '@relavium/shared/relavium-error';
import { ProviderDigestSchema } from '@relavium/shared/provider-definition';
import { reserveRouteSpend, settleRouteSpend } from '@relavium/shared/route-spend';
import { RouteSpendBasisSchema, type RouteSpendBasis } from '@relavium/shared/route-spend-basis';
import { and, eq, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { withBusyRetry } from './retry.js';
import { routeSpendAttempts } from './schema.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

const invocationId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const isCount = (value: number): boolean => Number.isSafeInteger(value) && value >= 0;
export type RouteSpendAttempt = typeof routeSpendAttempts.$inferSelect;

export class RouteSpendStateError extends RelaviumError {
  constructor(
    readonly reason:
      | 'invalid_basis'
      | 'incomplete_price'
      | 'cap_required'
      | 'cap_mismatch'
      | 'cap_exhausted'
      | 'clock_changed'
      | 'already_dispatched'
      | 'conflicting_receipt'
      | 'storage_unavailable',
  ) {
    super('The requested route spend could not be authorized or settled.');
  }
}

interface ReserveInput {
  readonly invocationId: string;
  readonly ownerScopeSha256: string;
  readonly basis: RouteSpendBasis;
  readonly cap?: Readonly<{ unit: string; scale: number; maximum: number }>;
  readonly now: number;
}

type RouteSpendOutcome =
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

function basisOf(row: RouteSpendAttempt): RouteSpendBasis {
  const candidate: unknown = JSON.parse(row.basisJson);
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

function addExposure(tx: TxDb, unit: string, scale: number, billingScopeSha256: string): number {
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
      ),
    )
    .get();
  if (row === undefined || !isCount(row.total)) throw new RouteSpendStateError('cap_exhausted');
  if (row.minScale !== null && (row.minScale !== scale || row.maxScale !== scale))
    throw new RouteSpendStateError('cap_mismatch');
  return row.total;
}

function checkClock(now: number, from: number, to?: number): void {
  if (!isCount(now) || now < from || (to !== undefined && now > to))
    throw new RouteSpendStateError('clock_changed');
}

function closeOutcome(row: RouteSpendAttempt, outcome: RouteSpendOutcome, now: number) {
  if (outcome.kind === 'unsent') return { status: 'released' as const, realized: null };
  if (outcome.kind === 'uncertain') return { status: 'uncertain' as const, realized: null };
  const basis = basisOf(row);
  const realized =
    row.dispatchAt === null ||
    outcome.from < row.dispatchAt ||
    outcome.to > now ||
    outcome.from < basis.window.from ||
    outcome.to > basis.window.to
      ? undefined
      : settleRouteSpend(basis.price, basis.metering, ownUsageEvidence(outcome.usage), outcome);
  return realized === undefined
    ? { status: 'uncertain' as const, realized: null }
    : { status: 'settled' as const, realized };
}

/** A reservation survives process exit. Every capacity change shares one immediate transaction. */
export function createRouteSpendStore(db: Db) {
  function write<T>(operation: (tx: TxDb) => T): T {
    if (db.$client.inTransaction) throw new RouteSpendStateError('storage_unavailable');
    return withOwnedSqlite(() =>
      withBusyRetry(() => db.transaction(operation, { behavior: 'immediate' })),
    );
  }

  return {
    reserve(input: ReserveInput) {
      const checked = RouteSpendBasisSchema.safeParse(input.basis);
      if (
        !checked.success ||
        !invocationId.test(input.invocationId) ||
        !ProviderDigestSchema.safeParse(input.ownerScopeSha256).success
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
      const basisJson = canonicalJson(basis);
      if (Buffer.byteLength(basisJson) > 65536) throw new RouteSpendStateError('invalid_basis');
      const basisSha256 = createHash('sha256').update(basisJson, 'utf8').digest('hex');
      const billingScopeSha256 = unit === 'USD' ? input.ownerScopeSha256 : basis.accountScopeSha256;
      const reserved = reserveRouteSpend(basis.price, basis.metering, basis.limits, basis.window);
      if (reserved === undefined) throw new RouteSpendStateError('incomplete_price');
      return write((tx) => {
        const existing = lookup(tx, input.invocationId);
        if (existing !== undefined) {
          if (
            existing.basisSha256 !== basisSha256 ||
            existing.ownerScopeSha256 !== input.ownerScopeSha256 ||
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
        const attempt = tx
          .insert(routeSpendAttempts)
          .values({
            invocationId: input.invocationId,
            ownerScopeSha256: input.ownerScopeSha256,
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
            status: 'reserved',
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

    attempt(id: string) {
      return withOwnedSqlite(() => lookup(db, id));
    },
  };
}
