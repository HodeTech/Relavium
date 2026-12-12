import { createHash } from 'node:crypto';

import { canonicalJson } from '@relavium/shared';
import { RelaviumError } from '@relavium/shared/relavium-error';
import { RoutePriceRecordSchema, type RoutePriceRecord } from '@relavium/shared/route-price';
import { and, desc, eq, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { withProviderDispatchAdmission } from './provider-draft-store.js';
import { routePriceOverrides } from './schema.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

export interface RoutePriceScope {
  readonly providerUuid: string;
  readonly provider: string;
  readonly route: string;
  readonly model: string;
  readonly routeKey: string;
  readonly approvalRevision: number;
  readonly bindingRevision: number;
}

export class RoutePriceOverrideError extends RelaviumError {
  constructor(readonly reason: 'invalid_price' | 'override_changed') {
    super('The local route price could not be verified or changed.');
  }
}

function readLatest(db: TxDb | Db, scope: RoutePriceScope) {
  return db
    .select()
    .from(routePriceOverrides)
    .where(
      and(
        eq(routePriceOverrides.providerUuid, scope.providerUuid),
        eq(routePriceOverrides.routeId, scope.route),
        eq(routePriceOverrides.model, scope.model),
      ),
    )
    .orderBy(desc(routePriceOverrides.revision))
    .limit(1)
    .get();
}

function checkedPrice(scope: RoutePriceScope, value: unknown): RoutePriceRecord {
  const parsed = RoutePriceRecordSchema.safeParse(value);
  if (
    !parsed.success ||
    parsed.data.provider !== scope.provider ||
    parsed.data.route !== scope.route ||
    parsed.data.model !== scope.model
  )
    throw new RoutePriceOverrideError('invalid_price');
  return parsed.data;
}

function hash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function projectLatest(scope: RoutePriceScope, row: ReturnType<typeof readLatest>) {
  if (row === undefined) return undefined;
  const matches =
    row.routeKey === scope.routeKey &&
    row.approvalRevision === scope.approvalRevision &&
    row.bindingRevision === scope.bindingRevision;
  if (!matches || row.priceJson === null)
    return { revision: row.revision, status: matches ? 'cleared' : 'review_required' } as const;
  if (hash(row.priceJson) !== row.sha256) throw new RoutePriceOverrideError('invalid_price');
  let raw: unknown;
  try {
    raw = JSON.parse(row.priceJson);
  } catch {
    throw new RoutePriceOverrideError('invalid_price');
  }
  return {
    status: 'present' as const,
    revision: row.revision,
    sha256: row.sha256,
    createdAt: row.createdAt,
    value: checkedPrice(scope, raw),
  };
}

export function createRoutePriceOverrideStore(db: Db) {
  return {
    latest(scope: RoutePriceScope) {
      const row = withOwnedSqlite(() => readLatest(db, scope));
      return projectLatest(scope, row);
    },

    /** One query for a route inventory. Keep the newest revision even when
     * cleared or superseded by a different binding. Decode only requested models. */
    routeReader(target: Omit<RoutePriceScope, 'model'>) {
      const table = routePriceOverrides;
      const newest = db
        .select({
          model: table.model,
          revision: sql<number>`max(${table.revision})`.as('latest_revision'),
        })
        .from(table)
        .where(and(eq(table.providerUuid, target.providerUuid), eq(table.routeId, target.route)))
        .groupBy(table.model)
        .as('newest');
      const rows = withOwnedSqlite(() =>
        db
          .select({ price: table })
          .from(table)
          .innerJoin(
            newest,
            and(eq(table.model, newest.model), eq(table.revision, newest.revision)),
          )
          .where(and(eq(table.providerUuid, target.providerUuid), eq(table.routeId, target.route)))
          .all(),
      );
      const byId = new Map(rows.map(({ price }) => [price.model, price]));
      return (model: string) => projectLatest({ ...target, model }, byId.get(model));
    },

    replace(
      scope: RoutePriceScope,
      price: RoutePriceRecord | null,
      expectedRevision: number | undefined,
      now: number,
      assertCurrent: (tx: TxDb) => void,
    ) {
      const text = canonicalJson(price === null ? null : checkedPrice(scope, price));
      if (Buffer.byteLength(text) > 65536 || !Number.isSafeInteger(now) || now < 0)
        throw new RoutePriceOverrideError('invalid_price');
      const sha256 = hash(text);
      return withProviderDispatchAdmission(db, (tx) => {
        assertCurrent(tx);
        const previous = readLatest(tx, scope);
        if (previous?.revision !== expectedRevision)
          throw new RoutePriceOverrideError('override_changed');
        if (
          previous?.sha256 === sha256 &&
          previous.approvalRevision === scope.approvalRevision &&
          previous.bindingRevision === scope.bindingRevision &&
          previous.routeKey === scope.routeKey
        )
          return previous;
        return tx
          .insert(routePriceOverrides)
          .values({
            providerUuid: scope.providerUuid,
            routeId: scope.route,
            model: scope.model,
            revision: (previous?.revision ?? 0) + 1,
            routeKey: scope.routeKey,
            approvalRevision: scope.approvalRevision,
            bindingRevision: scope.bindingRevision,
            priceJson: price === null ? null : text,
            sha256,
            createdAt: now,
          })
          .returning()
          .get();
      });
    },
  };
}
