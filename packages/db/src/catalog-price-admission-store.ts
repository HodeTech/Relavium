import { createHash } from 'node:crypto';

import { canonicalJson } from '@relavium/shared';
import {
  RATE_HISTORY_MS,
  admitCatalogRoutePrice,
  routePriceEconomicFacts,
} from '@relavium/shared/route-price-admission';
import { RoutePriceRecordSchema, type RoutePriceRecord } from '@relavium/shared/route-price';
import { catalogDeploymentId, type SignedCatalogChannel } from '@relavium/shared/signed-catalog';
import { and, asc, desc, eq, gt, isNull, lte, or } from 'drizzle-orm';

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

/** Called in the same immediate transaction that advances the verified bundle pointer. */
export function recordCatalogPriceCandidates(
  tx: TxDb,
  channel: SignedCatalogChannel,
  manifestSha256: string,
  previousManifestSha256: string | null,
  candidates: readonly SignedPriceCandidate[],
  now: number,
): void {
  tx.delete(catalogPriceHistory)
    .where(
      and(
        eq(catalogPriceHistory.channel, channel),
        lte(catalogPriceHistory.lastEffectiveAt, now - RATE_HISTORY_MS),
      ),
    )
    .run();
  for (const candidate of candidates) {
    const { price, routeKey, meteredBuiltIn, bootstrapQualified } = candidate;
    const deployment = catalogDeploymentId(price.provider, price.route, price.model);
    const candidateSha256 = economicDigest(price);
    const effectiveFrom = Date.parse(price.effectiveFrom);
    const effectiveUntil =
      price.effectiveUntil === undefined ? null : Date.parse(price.effectiveUntil);
    const identity = and(key(channel, deployment), eq(catalogPriceAdmissions.routeKey, routeKey));
    const existing = tx
      .select()
      .from(catalogPriceAdmissions)
      .where(and(identity, eq(catalogPriceAdmissions.effectiveFrom, effectiveFrom)))
      .get();
    const unchanged =
      existing?.candidateSha256 === candidateSha256 &&
      existing.manifestSha256 === previousManifestSha256;
    let baselineJson = unchanged ? existing.baselineJson : null;
    if (!unchanged) {
      const comparable = tx
        .select()
        .from(catalogPriceAdmissions)
        .where(and(identity, lte(catalogPriceAdmissions.effectiveFrom, now)))
        .orderBy(desc(catalogPriceAdmissions.effectiveFrom))
        .get();
      const effective =
        comparable === undefined
          ? undefined
          : classify(
              tx,
              comparable,
              Math.min(
                now,
                comparable.effectiveUntil === null ? now : comparable.effectiveUntil - 1,
              ),
            ).price;
      if (effective !== undefined) {
        baselineJson = canonicalJson(effective);
        tx.insert(catalogPriceHistory)
          .values({
            channel,
            deployment,
            routeKey,
            priceSha256: economicDigest(effective),
            lastEffectiveAt: now,
            priceJson: baselineJson,
          })
          .onConflictDoUpdate({
            target: [
              catalogPriceHistory.channel,
              catalogPriceHistory.deployment,
              catalogPriceHistory.routeKey,
              catalogPriceHistory.priceSha256,
            ],
            set: { lastEffectiveAt: now },
          })
          .run();
      }
    }
    const next = {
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
