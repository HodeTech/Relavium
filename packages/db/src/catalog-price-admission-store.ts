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

interface Reached {
  at: number;
  price: RoutePriceRecord;
}

function references(db: Db | TxDb, row: AdmissionRow, now: number): Reached[] {
  const since = now - RATE_HISTORY_MS;
  return db
    .select({ at: catalogPriceHistory.lastEffectiveAt, json: catalogPriceHistory.priceJson })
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
    .map(({ at, json }) => ({ at, price: readStoredPrice(json) }));
}

function evaluate(row: AdmissionRow, now: number, prior: readonly Reached[]) {
  const previous = row.baselineJson === null ? undefined : readStoredPrice(row.baselineJson);
  return admitCatalogRoutePrice({
    now,
    firstSeenAt: row.firstSeenAt,
    candidate: readStoredPrice(row.priceJson),
    ...(previous === undefined ? {} : { previous }),
    reference: prior.filter(({ at }) => at > now - RATE_HISTORY_MS).map(({ price }) => price),
    meteredBuiltIn: row.meteredBuiltIn,
    bootstrapQualified: row.bootstrapQualified,
  });
}

function classify(db: Db | TxDb, row: AdmissionRow, now: number) {
  return evaluate(row, now, references(db, row, now));
}

// Admission reports the last pending retry across all meters and tiers.
// A different cell can already switch at the ordinary 24-hour boundary.
// Each vector belongs to the final millisecond it was in force.
function sampleTimes(row: AdmissionRow, from: number, to: number, retryAt: number | undefined) {
  const ordinary = row.firstSeenAt + 86_400_000;
  const times: number[] = [];
  if (retryAt !== undefined) {
    if (from < ordinary && ordinary < retryAt && ordinary <= to) times.push(ordinary - 1);
    if (from < retryAt && retryAt <= to) times.push(retryAt - 1);
  }
  times.push(to);
  return times;
}

// Reading a later period must include earlier prices that could take effect
// without another install. Keep the samples in memory so a read never writes.
function samplePeriod(
  row: AdmissionRow,
  from: number,
  to: number,
  prior: readonly Reached[],
  reached: Reached[],
) {
  if (from > to) return;
  // A reference expiring can also release a held rate. Split at its
  // expiry before checking the one- and seven-day waits in each interval.
  const ends = new Set([to]);
  for (const { at } of prior) {
    const expiry = at + RATE_HISTORY_MS;
    if (from < expiry && expiry <= to) ends.add(expiry - 1);
  }
  let last: RoutePriceRecord | undefined;
  let start = from;
  for (const end of [...ends].sort((a, b) => a - b)) {
    const initial = evaluate(row, start, prior);
    for (const at of sampleTimes(row, start, end, initial.retryAt)) {
      last = (at === start ? initial : evaluate(row, at, prior)).price;
      if (last !== undefined) reached.push({ at, price: last });
    }
    start = end + 1;
  }
  return last;
}

// Within one route, equal rate vectors compare identically. Only the
// latest occurrence determines their expiry. Keep dates and evidence in
// storage but do not replay an entire repeating schedule at every boundary.
class RollingRates {
  readonly #latest = new Map<string, Reached>();

  constructor(initial: readonly Reached[]) {
    for (const sample of initial) this.add(sample);
  }

  add(sample: Reached) {
    const { unit, scale, rates, contextTiers, timeRules } = sample.price;
    const key = canonicalJson([unit, scale, rates, contextTiers, timeRules ?? []]);
    if ((this.#latest.get(key)?.at ?? -1) <= sample.at) this.#latest.set(key, sample);
  }

  at(time: number): Reached[] {
    for (const [key, sample] of this.#latest) {
      if (sample.at <= time - RATE_HISTORY_MS) this.#latest.delete(key);
    }
    return [...this.#latest.values()];
  }
}

// Start at installation, where durable history ends. Even a period that has
// since expired can explain why a later price remained high inside the window.
function replayPeriods(
  db: Db | TxDb,
  periods: readonly AdmissionRow[],
  installedAt: number,
  through: number,
  save?: (row: AdmissionRow, sample: Reached) => void,
) {
  let prior: RollingRates | undefined;
  for (const row of periods) {
    const from = Math.max(installedAt, row.effectiveFrom, row.firstSeenAt);
    const to = Math.min(through, row.effectiveUntil === null ? through : row.effectiveUntil - 1);
    if (from > to) continue;
    prior ??= new RollingRates(references(db, row, from));
    const samples: Reached[] = [];
    samplePeriod(row, from, to, prior.at(from), samples);
    for (const sample of samples) {
      prior.add(sample);
      if (sample.at > through - RATE_HISTORY_MS) save?.(row, sample);
    }
  }
  return prior?.at(through);
}

function recordEffectivePrice(tx: TxDb, row: AdmissionRow, { at, price }: Reached): void {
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

// A correction for an elapsed period can tighten the current bound. Compare
// at the end of that period with zero elapsed dwell so no newly published
// discount can reach the active period. Never journal this comparison as
// historical usage or backdate the correction's stored observation.
function correctedBound(tx: TxDb, predecessor: AdmissionRow, activeFrom: number) {
  const at = Math.min(activeFrom, predecessor.effectiveUntil ?? activeFrom) - 1;
  return classify(tx, { ...predecessor, firstSeenAt: at }, at).price;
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
  installedAt = 0,
): void {
  const journalAt = Math.min(now, previousObservedAt ?? now);
  const oldest = journalAt - RATE_HISTORY_MS;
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
  for (const { timeline } of previousSeries.values())
    replayPeriods(tx, timeline, installedAt, journalAt, (row, sample) =>
      recordEffectivePrice(tx, row, sample),
    );
  // An expired reference may still have delayed a rate within the retained
  // window. Only remove it after replaying the preceding generation.
  tx.delete(catalogPriceHistory)
    .where(
      and(
        eq(catalogPriceHistory.channel, channel),
        lte(catalogPriceHistory.lastEffectiveAt, oldest),
      ),
    )
    .run();

  // The manifest array does not define the schedule order. Only this generation
  // and the immutable preceding generation can supply a baseline.
  const observed = new Map<string, AdmissionRow>();
  const reached = new Map<string, RollingRates>();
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
    // Keep elapsed periods for future comparison only. The replay bounds
    // exclude them from both bootstrap and effective price history.
    const existing = previous?.byStart.get(effectiveFrom);
    const unchanged =
      previousObservedAt === undefined && existing?.candidateSha256 === candidateSha256;
    const predecessor = observed.get(seriesKey);
    const active =
      effectiveFrom <= journalAt && (effectiveUntil === null || journalAt < effectiveUntil);
    // A concurrent change to another meter resets dwell, but must not
    // make the corrected preceding rate disappear as a bound.
    const previousPeriod = pricePeriodAt(previous, journalAt);
    const revisedPredecessor =
      previousPeriod !== undefined &&
      active &&
      pricePeriodAt(previous, effectiveFrom - 1)?.candidateSha256 !== predecessor?.candidateSha256;
    const retainBaseline = unchanged && effectiveFrom <= journalAt && !revisedPredecessor;
    let baselineJson = retainBaseline ? existing.baselineJson : null;
    // Replay even an unchanged predecessor, so subsequent changes see the
    // high-water mark of every period in the new schedule.
    {
      const compareAt = previousObservedAt === undefined ? Math.max(now, effectiveFrom) : journalAt;
      // This generation supersedes the old one at journalAt. Its later
      // candidates never took effect and cannot supply a cheaper baseline.
      const comparable =
        previousPeriod === undefined ||
        (predecessor !== undefined && predecessor.effectiveFrom >= previousPeriod.effectiveFrom)
          ? predecessor
          : previousPeriod;
      if (revisedPredecessor && predecessor !== undefined) {
        const bound = correctedBound(tx, predecessor, effectiveFrom);
        if (bound !== undefined) baselineJson = canonicalJson(bound);
      } else if (comparable !== undefined && (!retainBaseline || comparable === predecessor)) {
        const sampleAt = Math.min(
          comparable === predecessor ? compareAt : journalAt,
          comparable.effectiveUntil === null ? compareAt : comparable.effectiveUntil - 1,
        );
        let effective: RoutePriceRecord | undefined;
        if (comparable === predecessor) {
          const start = Math.max(comparable.firstSeenAt, comparable.effectiveFrom, journalAt);
          const prior =
            reached.get(seriesKey) ?? new RollingRates(references(tx, comparable, start));
          const samples: Reached[] = [];
          effective = samplePeriod(comparable, start, sampleAt, prior.at(start), samples);
          for (const sample of samples) prior.add(sample);
          reached.set(seriesKey, prior);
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
  installedAt = 0,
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
  const earlier = db
    .select()
    .from(catalogPriceAdmissions)
    .where(
      and(
        key(channel, deployment),
        eq(catalogPriceAdmissions.manifestSha256, manifestSha256),
        eq(catalogPriceAdmissions.routeKey, routeKey),
        gt(catalogPriceAdmissions.effectiveUntil, installedAt),
        lte(catalogPriceAdmissions.effectiveUntil, now),
      ),
    )
    .orderBy(asc(catalogPriceAdmissions.effectiveFrom))
    .all();
  const prior = replayPeriods(db, earlier, installedAt, now) ?? references(db, row, now);
  return {
    ...evaluate(row, now, prior),
    candidateSha256: row.candidateSha256,
    manifestSha256,
    firstSeenAt: row.firstSeenAt,
  };
}
