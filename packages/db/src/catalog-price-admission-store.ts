import { createHash } from 'node:crypto';

import { canonicalJson } from '@relavium/shared';
import {
  RATE_HISTORY_MS,
  admitCatalogRoutePrice,
  routePriceEconomicFacts,
} from '@relavium/shared/route-price-admission';
import { RoutePriceRecordSchema, type RoutePriceRecord } from '@relavium/shared/route-price';
import { catalogDeploymentId, type SignedCatalogChannel } from '@relavium/shared/signed-catalog';
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { catalogPriceAdmissions, catalogPriceHistory } from './schema.js';

type AdmissionRow = typeof catalogPriceAdmissions.$inferSelect;

export interface SignedPriceCandidate {
  readonly price: RoutePriceRecord;
  readonly routeKey: string;
  readonly meteredBuiltIn: boolean;
  readonly bootstrapQualified: boolean;
}

function key(channel: SignedCatalogChannel, deployment: string) {
  return and(
    eq(catalogPriceAdmissions.channel, channel),
    eq(catalogPriceAdmissions.deployment, deployment),
  );
}

function economicDigest(price: RoutePriceRecord): string {
  return createHash('sha256').update(routePriceEconomicFacts(price), 'utf8').digest('hex');
}

function readStoredPrice(json: string): RoutePriceRecord {
  const raw: unknown = JSON.parse(json);
  return RoutePriceRecordSchema.parse(raw);
}

function classify(db: Db | TxDb, row: AdmissionRow, now: number) {
  const since = now - RATE_HISTORY_MS;
  const reference = db
    .select({ json: catalogPriceHistory.priceJson })
    .from(catalogPriceHistory)
    .where(
      and(
        eq(catalogPriceHistory.channel, row.channel),
        eq(catalogPriceHistory.deployment, row.deployment),
        eq(catalogPriceHistory.routeKey, row.routeKey),
        gt(catalogPriceHistory.lastEffectiveAt, since),
      ),
    )
    .all()
    .map(({ json }) => readStoredPrice(json));
  const previous = row.baselineJson === null ? undefined : readStoredPrice(row.baselineJson);
  return admitCatalogRoutePrice({
    now,
    firstSeenAt: row.firstSeenAt,
    candidate: readStoredPrice(row.priceJson),
    ...(previous === undefined ? {} : { previous }),
    reference,
    meteredBuiltIn: row.meteredBuiltIn,
    bootstrapQualified: row.bootstrapQualified,
  });
}

function recordEffectivePrice(tx: TxDb, row: AdmissionRow, at: number): void {
  const { price } = classify(tx, row, at);
  if (price === undefined) return;
  tx.insert(catalogPriceHistory)
    .values({
      channel: row.channel,
      deployment: row.deployment,
      routeKey: row.routeKey,
      priceSha256: economicDigest(price),
      lastEffectiveAt: at,
      priceJson: canonicalJson(price),
    })
    .onConflictDoUpdate({
      target: [
        catalogPriceHistory.channel,
        catalogPriceHistory.deployment,
        catalogPriceHistory.routeKey,
        catalogPriceHistory.priceSha256,
      ],
      set: {
        lastEffectiveAt: sql`MAX(${catalogPriceHistory.lastEffectiveAt}, excluded.last_effective_at)`,
      },
    })
    .run();
}

function priceSeriesKey(row: Pick<AdmissionRow, 'deployment' | 'routeKey'>): string {
  return JSON.stringify([row.deployment, row.routeKey]);
}

function indexSeries(rows: readonly AdmissionRow[]): Map<string, AdmissionRow[]> {
  const series = new Map<string, AdmissionRow[]>();
  for (const row of rows) {
    const seriesKey = priceSeriesKey(row);
    const existing = series.get(seriesKey);
    if (existing === undefined) series.set(seriesKey, [row]);
    else existing.push(row);
  }
  return series;
}

/** Called in the same immediate transaction that advances the verified bundle pointer. */
export function recordCatalogPriceCandidates(
  tx: TxDb,
  channel: SignedCatalogChannel,
  manifestSha256: string,
  previousManifestSha256: string | null,
  candidates: readonly SignedPriceCandidate[],
  now: number,
): void {
  const oldest = now - RATE_HISTORY_MS;
  tx.delete(catalogPriceHistory)
    .where(
      and(
        eq(catalogPriceHistory.channel, channel),
        lte(catalogPriceHistory.lastEffectiveAt, oldest),
      ),
    )
    .run();
  const previousRows =
    previousManifestSha256 === null
      ? []
      : tx
          .select()
          .from(catalogPriceAdmissions)
          .where(
            and(
              eq(catalogPriceAdmissions.channel, channel),
              eq(catalogPriceAdmissions.manifestSha256, previousManifestSha256),
            ),
          )
          .orderBy(asc(catalogPriceAdmissions.effectiveFrom))
          .all();
  const previousSeries = indexSeries(previousRows);
  for (const row of previousRows) {
    const from = Math.max(row.effectiveFrom, row.firstSeenAt, oldest + 1);
    const to = Math.min(now, row.effectiveUntil === null ? now : row.effectiveUntil - 1);
    if (from > to) continue;
    // Recover periods that took effect without a refresh or any model invocation.
    const initial = classify(tx, row, from);
    const lowerAt = Math.min(to, (initial.retryAt ?? from + 1) - 1);
    recordEffectivePrice(tx, row, lowerAt);
    if (to > lowerAt) recordEffectivePrice(tx, row, to);
  }

  // The manifest array does not define the schedule order. Only this generation
  // and the immutable preceding generation can supply a baseline.
  const observed = new Map<string, AdmissionRow>();
  const chronological = [...candidates].sort(
    (left, right) => Date.parse(left.price.effectiveFrom) - Date.parse(right.price.effectiveFrom),
  );
  for (const { price, routeKey, meteredBuiltIn, bootstrapQualified } of chronological) {
    const deployment = catalogDeploymentId(price.provider, price.route, price.model);
    const seriesKey = priceSeriesKey({ deployment, routeKey });
    const previous = previousSeries.get(seriesKey);
    const candidateSha256 = economicDigest(price);
    const effectiveFrom = Date.parse(price.effectiveFrom);
    const effectiveUntil =
      price.effectiveUntil === undefined ? null : Date.parse(price.effectiveUntil);
    const existing = previous?.find((row) => row.effectiveFrom === effectiveFrom);
    const unchanged = existing?.candidateSha256 === candidateSha256;
    let baselineJson = unchanged ? existing.baselineJson : null;
    if (!unchanged) {
      const compareAt = Math.max(now, effectiveFrom);
      const predecessor = observed.get(seriesKey);
      const previousPeriod = previous?.findLast((row) => row.effectiveFrom <= compareAt);
      const comparable =
        previousPeriod === undefined ||
        (predecessor !== undefined && predecessor.effectiveFrom >= previousPeriod.effectiveFrom)
          ? predecessor
          : previousPeriod;
      if (comparable !== undefined) {
        const sampleAt = Math.min(
          compareAt,
          comparable.effectiveUntil === null ? compareAt : comparable.effectiveUntil - 1,
        );
        const effective = classify(tx, comparable, sampleAt).price;
        if (effective !== undefined) baselineJson = canonicalJson(effective);
      }
    }
    const next: AdmissionRow = {
      channel,
      deployment,
      manifestSha256,
      routeKey,
      candidateSha256,
      effectiveFrom,
      effectiveUntil,
      priceJson: canonicalJson(price),
      firstSeenAt: unchanged ? existing.firstSeenAt : now,
      baselineJson,
      meteredBuiltIn,
      bootstrapQualified: unchanged ? existing.bootstrapQualified : bootstrapQualified,
    };
    tx.insert(catalogPriceAdmissions)
      .values(next)
      .onConflictDoUpdate({
        target: [
          catalogPriceAdmissions.channel,
          catalogPriceAdmissions.deployment,
          catalogPriceAdmissions.effectiveFrom,
        ],
        set: next,
      })
      .run();
    observed.set(seriesKey, next);
  }
}

export function readCatalogPriceAdmission(
  db: Db | TxDb,
  channel: SignedCatalogChannel,
  deployment: string,
  manifestSha256: string,
  routeKey: string,
  now: number,
) {
  const current = and(
    key(channel, deployment),
    eq(catalogPriceAdmissions.manifestSha256, manifestSha256),
    eq(catalogPriceAdmissions.routeKey, routeKey),
    or(
      isNull(catalogPriceAdmissions.effectiveUntil),
      gt(catalogPriceAdmissions.effectiveUntil, now),
    ),
  );
  const row =
    db
      .select()
      .from(catalogPriceAdmissions)
      .where(and(current, lte(catalogPriceAdmissions.effectiveFrom, now)))
      .orderBy(desc(catalogPriceAdmissions.effectiveFrom))
      .get() ??
    db
      .select()
      .from(catalogPriceAdmissions)
      .where(and(current, gt(catalogPriceAdmissions.effectiveFrom, now)))
      .orderBy(asc(catalogPriceAdmissions.effectiveFrom))
      .get();
  if (row === undefined) return undefined;
  return {
    ...classify(db, row, now),
    candidateSha256: row.candidateSha256,
    manifestSha256,
    firstSeenAt: row.firstSeenAt,
  };
}
