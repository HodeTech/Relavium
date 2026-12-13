import { canonicalJson, ownUsageEvidence, type UsageEvidence } from '@relavium/shared';
import {
  ProviderDigestSchema,
  QualifiedModelReferenceSchema,
} from '@relavium/shared/provider-definition';
import type { RouteSpendBasis } from '@relavium/shared/route-spend-basis';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import {
  basisOf,
  invocationId,
  RouteSpendStateError,
  spendOwnerSha256,
  withDiagnosticSpend,
  type RouteSpendAttempt,
} from './route-spend-store.js';
import { modelDiagnostics, routeSpendAttempts, unresolvedDiagnostic } from './schema.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

type Row = typeof modelDiagnostics.$inferSelect;
type Receipt = Readonly<Omit<Row, 'status' | 'finishedAt' | 'usage'>>;
type Start = Omit<Receipt, 'billing'> &
  (
    | {
        readonly billing: 'priced';
        readonly basis: RouteSpendBasis;
        readonly cap?: Readonly<{ unit: string; scale: number; maximum: number }>;
      }
    | { readonly billing: 'provider-managed'; readonly basis?: never; readonly cap?: never }
  );

type Outcome =
  | { readonly kind: 'unsent'; readonly usage?: never }
  | { readonly kind: 'complete' | 'refused' | 'unknown'; readonly usage: UsageEvidence };

function validReceipt(row: Receipt) {
  return (
    invocationId.test(row.id) &&
    QualifiedModelReferenceSchema.safeParse({ provider: row.provider, model: row.model }).success &&
    ProviderDigestSchema.safeParse(row.routeKey).success &&
    modelDiagnostics.operation.enumValues.includes(row.operation) &&
    modelDiagnostics.billing.enumValues.includes(row.billing) &&
    Number.isSafeInteger(row.bindingRevision) &&
    row.bindingRevision >= 0 &&
    Number.isSafeInteger(row.startedAt) &&
    row.startedAt >= 0
  );
}

function records(db: Db | TxDb) {
  return db
    .select({ row: modelDiagnostics, attempt: routeSpendAttempts })
    .from(modelDiagnostics)
    .leftJoin(routeSpendAttempts, eq(modelDiagnostics.id, routeSpendAttempts.invocationId));
}

function checkAttempt(row: Row, attempt: RouteSpendAttempt | null) {
  if (attempt === null) return row.billing === 'provider-managed';
  const basis = basisOf(attempt);
  return (
    row.billing === 'priced' &&
    attempt.ownerScopeSha256 === spendOwnerSha256({ kind: 'diagnostic', id: row.id }) &&
    attempt.dispatchAt === row.startedAt &&
    attempt.finishedAt === row.finishedAt &&
    basis.provider === row.provider &&
    basis.model === row.model &&
    basis.routeKey === row.routeKey &&
    (row.status !== 'unknown' || attempt.status === 'uncertain') &&
    (attempt.status === 'released') === (row.status === 'refused' && row.usage === null)
  );
}

function readRecord({ row, attempt }: { row: Row; attempt: RouteSpendAttempt | null }) {
  if (
    !validReceipt(row) ||
    !modelDiagnostics.status.enumValues.includes(row.status) ||
    (row.finishedAt !== null &&
      (!Number.isSafeInteger(row.finishedAt) || row.finishedAt < row.startedAt)) ||
    (row.status === 'pending'
      ? row.usage !== null
      : row.usage === null && row.status !== 'refused') ||
    !checkAttempt(row, attempt)
  )
    throw new RouteSpendStateError('conflicting_receipt');
  try {
    const usage = row.usage === null ? null : ownUsageEvidence(JSON.parse(row.usage));
    return { ...row, usage, attempt };
  } catch {
    // Never include parser output or the stored usage document in diagnostics.
    throw new RouteSpendStateError('conflicting_receipt');
  }
}

function get(db: Db | TxDb, id: string) {
  const found = records(db).where(eq(modelDiagnostics.id, id)).get();
  return found === undefined ? undefined : readRecord(found);
}

type Target = Pick<Receipt, 'provider' | 'model' | 'routeKey' | 'bindingRevision'>;
const unresolved = unresolvedDiagnostic(modelDiagnostics.status);

function latestUnresolved(db: Db | TxDb, target: Target) {
  return (
    db
      .select({ id: modelDiagnostics.id })
      .from(modelDiagnostics)
      .where(
        and(
          unresolved,
          eq(modelDiagnostics.provider, target.provider),
          eq(modelDiagnostics.model, target.model),
          eq(modelDiagnostics.routeKey, target.routeKey),
          eq(modelDiagnostics.bindingRevision, target.bindingRevision),
        ),
      )
      .orderBy(desc(sql`rowid`))
      .limit(1)
      .get()?.id ?? null
  );
}

/**
 * ADR-0211. One deliberate check has one physical attempt. The host still owns
 * approval and the last binding check. A pending record is possible dispatch,
 * including after restart. Reading it never gives permission to send again.
 */
export function createModelDiagnosticStore(db: Db) {
  return {
    latestUnresolved(target: Target) {
      return withOwnedSqlite(() => latestUnresolved(db, target));
    },
    begin(input: Start, disclosed?: { readonly unresolved: string | null }): Receipt {
      const { id, provider, model, routeKey, operation, bindingRevision, startedAt, billing } =
        input;
      const receipt = Object.freeze({
        id,
        provider,
        model,
        routeKey,
        operation,
        bindingRevision,
        startedAt,
        billing,
      });
      if (!validReceipt(receipt)) throw new RouteSpendStateError('invalid_basis');
      if (
        input.billing === 'provider-managed' &&
        (input.cap !== undefined || input.basis !== undefined)
      )
        throw new RouteSpendStateError('cap_mismatch');
      return withDiagnosticSpend(db, (tx, ledger) => {
        if (disclosed !== undefined && latestUnresolved(tx, receipt) !== disclosed.unresolved)
          throw new RouteSpendStateError('already_dispatched');
        const added = tx
          .insert(modelDiagnostics)
          .values({ ...receipt, status: 'pending' })
          .onConflictDoNothing()
          .run();
        if (added.changes !== 1) throw new RouteSpendStateError('already_dispatched');
        if (input.billing === 'priced') {
          const reservation = ledger.reserve({
            invocationId: id,
            ownerScopeSha256: spendOwnerSha256({ kind: 'diagnostic', id }),
            basis: input.basis,
            ...(input.cap === undefined ? {} : { cap: input.cap }),
            dispatchIntent: true,
            now: startedAt,
          });
          if (reservation.kind !== 'reserved')
            throw new RouteSpendStateError('conflicting_receipt');
        }
        // Also reject a collision with a prior run or session and a mismatched frozen basis.
        if (!get(tx, id)) throw new RouteSpendStateError('conflicting_receipt');
        return receipt;
      });
    },

    finish(receipt: Receipt, now: number, outcome: Outcome) {
      const status = outcome.kind === 'unsent' ? 'refused' : outcome.kind;
      const usage = outcome.kind === 'unsent' ? null : ownUsageEvidence(outcome.usage);
      const encoded = usage === null ? null : canonicalJson(usage);
      return withDiagnosticSpend(db, (tx, ledger) => {
        const saved = get(tx, receipt.id);
        if (
          saved === undefined ||
          saved.provider !== receipt.provider ||
          saved.model !== receipt.model ||
          saved.bindingRevision !== receipt.bindingRevision ||
          saved.routeKey !== receipt.routeKey ||
          saved.billing !== receipt.billing ||
          saved.operation !== receipt.operation ||
          saved.startedAt !== receipt.startedAt
        )
          throw new RouteSpendStateError('conflicting_receipt');
        if (!Number.isSafeInteger(now) || now < saved.startedAt)
          throw new RouteSpendStateError('clock_changed');
        if (saved.status !== 'pending') {
          if (saved.status !== status || canonicalJson(saved.usage) !== canonicalJson(usage))
            throw new RouteSpendStateError('conflicting_receipt');
          return saved;
        }

        // A refusal alone cannot release money. Require proof of no send.
        if (saved.billing === 'priced')
          ledger.settle(
            saved.id,
            now,
            usage === null
              ? { kind: 'unsent' }
              : status === 'unknown'
                ? { kind: 'uncertain' }
                : { kind: 'measured', usage, from: saved.startedAt, to: now },
          );
        tx.update(modelDiagnostics)
          .set({ status, finishedAt: now, usage: encoded })
          .where(eq(modelDiagnostics.id, saved.id))
          .run();
        const finished = get(tx, saved.id);
        if (finished?.status !== status) throw new RouteSpendStateError('conflicting_receipt');
        return finished;
      });
    },

    get(id: string) {
      return withOwnedSqlite(() => get(db, id));
    },

    /** Insertion order is independent of clock corrections and simultaneous starts.
     * Diagnostic rows are retained through connection removal. */
    lastStartedId() {
      return withOwnedSqlite(
        () =>
          db
            .select({ id: modelDiagnostics.id })
            .from(modelDiagnostics)
            .orderBy(desc(sql`rowid`))
            .limit(1)
            .get()?.id,
      );
    },

    /** An old unknown outcome must remain visible even after many completed checks. */
    history(page: number) {
      if (!Number.isSafeInteger(page * 50) || page < 0 || !Number.isInteger(page))
        throw new RangeError('Invalid diagnostic history page');
      return withOwnedSqlite(() => {
        const rows = records(db)
          .orderBy(desc(unresolved), desc(modelDiagnostics.startedAt), desc(modelDiagnostics.id))
          .limit(51)
          .offset(page * 50)
          .all();
        return { rows: rows.slice(0, 50).map(readRecord), more: rows.length > 50 };
      });
    },
    recent() {
      return withOwnedSqlite(() =>
        records(db)
          .orderBy(desc(modelDiagnostics.startedAt), desc(modelDiagnostics.id))
          .limit(50)
          .all()
          .map(readRecord),
      );
    },
  };
}
