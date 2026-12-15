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
import { SignedCatalogStateError } from './signed-catalog-state-error.js';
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
  try {
    const raw: unknown = JSON.parse(json);
    return RoutePriceRecordSchema.parse(raw);
  } catch {
    throw new SignedCatalogStateError('unavailable');
  }
}

function references(db: Db | TxDb, row: AdmissionRow, now: number) {
  const since = now - RATE_HISTORY_MS;
  return db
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
}

function evaluate(row: AdmissionRow, now: number, reference: readonly RoutePriceRecord[]) {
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

function classify(db: Db | TxDb, row: AdmissionRow, now: number) {
  return evaluate(row, now, references(db, row, now));
}

interface Reached {
  at: number;
  price: RoutePriceRecord;
}

// Reading a later period must include earlier prices that could take effect
// without another install. Keep the samples in memory so a read never writes.
function samplePeriod(
  row: AdmissionRow,
  from: number,
  to: number,
  prior: readonly RoutePriceRecord[],
  reached: Reached[],
) {
  if (from > to) return;
  const initial = evaluate(row, from, prior);
  const before = Math.min(to, (initial.retryAt ?? from + 1) - 1);
  const last = before === to ? initial : evaluate(row, to, prior);
  if (initial.price !== undefined) reached.push({ at: before, price: initial.price });
  if (before !== to && last.price !== undefined) reached.push({ at: to, price: last.price });
  return last.price;
}

function recordEffectivePrice(tx: TxDb, row: AdmissionRow, at: number): void {
  const { price } = classify(tx, row, at);
  if (price === undefined) return;
  const stored = tx
    .insert(catalogPriceHistory)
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
  if (stored.changes !== 1) throw new SignedCatalogStateError('concurrent_change');
}

function priceSeriesKey(row: Pick<AdmissionRow, 'deployment' | 'routeKey'>): string {
  return JSON.stringify([row.deployment, row.routeKey]);
}

interface PriceSeries {
  readonly byStart: Map<number, AdmissionRow>;
  readonly timeline: AdmissionRow[];
}

function indexSeries(rows: readonly AdmissionRow[]): Map<string, PriceSeries> {
  const series = new Map<string, PriceSeries>();
  for (const row of rows) {
    const key = priceSeriesKey(row);
    const group = series.get(key) ?? { byStart: new Map<number, AdmissionRow>(), timeline: [] };
    group.byStart.set(row.effectiveFrom, row);
    group.timeline.push(row);
    series.set(key, group);
  }
  return series;
}

function pricePeriodAt(series: PriceSeries | undefined, at: number): AdmissionRow | undefined {
  if (series === undefined) return undefined;
  const rows = series.timeline;
  let lower = 0;
  let upper = rows.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    const candidate = rows[middle];
    if (candidate !== undefined && candidate.effectiveFrom <= at) lower = middle + 1;
    else upper = middle;
  }
  return rows[lower - 1];
}

/** Called in the same immediate transaction that advances the verified bundle pointer. */
export function recordCatalogPriceCandidates(
  tx: TxDb,
  channel: SignedCatalogChannel,
  manifestSha256: string,
  previousManifestSha256: string | null,
  candidates: readonly SignedPriceCandidate[],
  now: number,
  previousObservedAt?: number,
): void {
  const journalAt = Math.min(now, previousObservedAt ?? now);
  const oldest = journalAt - RATE_HISTORY_MS;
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
    const to = Math.min(
      journalAt,
      row.effectiveUntil === null ? journalAt : row.effectiveUntil - 1,
    );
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
  const reached = new Map<string, Reached[]>();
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
    const existing = previous?.byStart.get(effectiveFrom);
    const unchanged =
      previousObservedAt === undefined && existing?.candidateSha256 === candidateSha256;
    // An unchanged future candidate can acquire a different predecessor.
    // Preserve its observation time, but only reuse the active period's baseline.
    const retainBaseline = unchanged && effectiveFrom <= journalAt;
    let baselineJson = retainBaseline ? existing.baselineJson : null;
    // Replay even an unchanged predecessor, so subsequent changes see the
    // high-water mark of every period in the new schedule.
    {
      const compareAt = previousObservedAt === undefined ? Math.max(now, effectiveFrom) : journalAt;
      const predecessor = observed.get(seriesKey);
      // This generation supersedes the old one at journalAt. Its later
      // candidates never took effect and cannot supply a cheaper baseline.
      const previousPeriod = pricePeriodAt(previous, journalAt);
      const comparable =
        previousPeriod === undefined ||
        (predecessor !== undefined && predecessor.effectiveFrom >= previousPeriod.effectiveFrom)
          ? predecessor
          : previousPeriod;
      if (comparable !== undefined && (!retainBaseline || comparable === predecessor)) {
        const sampleAt = Math.min(
          comparable === predecessor ? compareAt : journalAt,
          comparable.effectiveUntil === null ? compareAt : comparable.effectiveUntil - 1,
        );
        let effective: RoutePriceRecord | undefined;
        if (comparable === predecessor) {
          const samples = (reached.get(seriesKey) ?? []).filter(
            (sample) => sample.at > sampleAt - RATE_HISTORY_MS,
          );
          const prior = [
            ...references(tx, comparable, sampleAt),
            ...samples.map((sample) => sample.price),
          ];
          effective = samplePeriod(
            comparable,
            Math.max(comparable.firstSeenAt, comparable.effectiveFrom),
            sampleAt,
            prior,
            samples,
          );
          reached.set(seriesKey, samples);
        } else effective = classify(tx, comparable, sampleAt).price;
        if (!retainBaseline && effective !== undefined) baselineJson = canonicalJson(effective);
      }
      if (!retainBaseline && baselineJson === null) {
        const retained = tx
          .select({ json: catalogPriceHistory.priceJson })
          .from(catalogPriceHistory)
          .where(
            and(
              eq(catalogPriceHistory.channel, channel),
              eq(catalogPriceHistory.deployment, deployment),
              eq(catalogPriceHistory.routeKey, routeKey),
              gt(catalogPriceHistory.lastEffectiveAt, oldest),
            ),
          )
          .orderBy(desc(catalogPriceHistory.lastEffectiveAt))
          .limit(1)
          .get();
        if (retained !== undefined) baselineJson = retained.json;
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
    const stored = tx
      .insert(catalogPriceAdmissions)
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
    if (stored.changes !== 1) throw new SignedCatalogStateError('concurrent_change');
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
  const prior = references(db, row, now);
  const earlier = db
    .select()
    .from(catalogPriceAdmissions)
    .where(
      and(
        key(channel, deployment),
        eq(catalogPriceAdmissions.manifestSha256, manifestSha256),
        eq(catalogPriceAdmissions.routeKey, routeKey),
        gt(catalogPriceAdmissions.effectiveUntil, now - RATE_HISTORY_MS),
        lte(catalogPriceAdmissions.effectiveUntil, now),
      ),
    )
    .orderBy(asc(catalogPriceAdmissions.effectiveFrom))
    .all();
  for (const period of earlier) {
    const samples: Reached[] = [];
    if (period.effectiveUntil !== null)
      samplePeriod(
        period,
        Math.max(period.effectiveFrom, period.firstSeenAt, now - RATE_HISTORY_MS + 1),
        period.effectiveUntil - 1,
        prior,
        samples,
      );
    for (const sample of samples) prior.push(sample.price);
  }
  return {
    ...evaluate(row, now, prior),
    candidateSha256: row.candidateSha256,
    manifestSha256,
    firstSeenAt: row.firstSeenAt,
  };
}
