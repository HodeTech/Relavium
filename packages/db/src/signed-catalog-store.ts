import type { CatalogRevocation, SignedCatalogChannel } from '@relavium/shared/signed-catalog';
import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, lt, lte, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { migrations, migrationStamp } from './migration-stamp.js';
import {
  readCatalogPriceAdmission,
  recordCatalogPriceCandidates,
  type SignedPriceCandidate,
} from './catalog-price-admission-store.js';
import { withBusyRetry } from './retry.js';
import {
  catalogPriceAdmissions,
  catalogPriceHistory,
  catalogRetryWindows,
  signedCatalogHeads,
  signedCatalogKeySets,
  signedCatalogProviderIds,
  signedCatalogReceipts,
  signedCatalogWithdrawals,
} from './schema.js';
import { SignedCatalogStateError } from './signed-catalog-state-error.js';
import { withOwnedSqlite } from './storage-failure-facts.js';

export type SignedCatalogHead = typeof signedCatalogHeads.$inferSelect;
export type SignedCatalogReceipt = typeof signedCatalogReceipts.$inferSelect;
export type SignedCatalogKeySet = typeof signedCatalogKeySets.$inferSelect;

export { SignedCatalogStateError } from './signed-catalog-state-error.js';

const digestPattern = /^[a-f0-9]{64}$/u;

function queryHead(db: Db | TxDb, channel: SignedCatalogChannel): SignedCatalogHead | undefined {
  // Keep an empty channel distinct from a lost trust anchor in one SQLite
  // snapshot. An HTTP 429 may precede the first key download, so the
  // channel's retry window alone is no evidence of prior trust.
  const row = db
    .select({
      entry: getTableColumns(signedCatalogHeads),
      orphaned: sql<number>`CASE WHEN ${signedCatalogHeads.channel} IS NULL THEN
        EXISTS (SELECT 1 FROM ${signedCatalogKeySets} WHERE channel = ${channel})
        OR EXISTS (SELECT 1 FROM ${signedCatalogReceipts} WHERE channel = ${channel})
        OR EXISTS (SELECT 1 FROM ${signedCatalogWithdrawals} WHERE channel = ${channel})
        OR EXISTS (SELECT 1 FROM ${catalogPriceAdmissions} WHERE channel = ${channel})
        OR EXISTS (SELECT 1 FROM ${catalogPriceHistory} WHERE channel = ${channel})
        ELSE 0 END`,
    })
    .from(sql`(SELECT 1) AS anchor`)
    .leftJoin(signedCatalogHeads, eq(signedCatalogHeads.channel, channel))
    .get();
  if (row === undefined || row.orphaned !== 0) throw new SignedCatalogStateError('unavailable');
  return row.entry?.channel == null ? undefined : row.entry;
}

const receiptColumns = {
  ...getTableColumns(signedCatalogReceipts),
  providerScopeRecorded: sql`${signedCatalogReceipts.providerScopeRecorded}`.mapWith(
    (value: unknown) => {
      if (value !== 0 && value !== 1) throw new SignedCatalogStateError('unavailable');
      return value === 1;
    },
  ),
};

function receipt(db: Db | TxDb, channel: SignedCatalogChannel, sha256: string) {
  return db
    .select(receiptColumns)
    .from(signedCatalogReceipts)
    .where(
      and(eq(signedCatalogReceipts.channel, channel), eq(signedCatalogReceipts.sha256, sha256)),
    )
    .get();
}

type TrustAnchor = Pick<SignedCatalogHead, 'keySetVersion' | 'keySetSha256' | 'latestSha256'>;

function assertAnchor(current: SignedCatalogHead | undefined, expected: TrustAnchor | undefined) {
  if (
    current?.keySetVersion !== expected?.keySetVersion ||
    current?.keySetSha256 !== expected?.keySetSha256 ||
    current?.latestSha256 !== expected?.latestSha256
  )
    throw new SignedCatalogStateError('concurrent_change');
}

function validateClock(prior: SignedCatalogHead | undefined, now: number): void {
  if (!Number.isSafeInteger(now) || now < 0 || (prior !== undefined && now < prior.observedAt))
    throw new SignedCatalogStateError('clock_changed');
}

function checkedWrite(result: { changes: number }) {
  if (result.changes !== 1) throw new SignedCatalogStateError('concurrent_change');
}

function recordProviderScope(
  tx: TxDb,
  channel: SignedCatalogChannel,
  digest: string,
  providers: readonly string[],
): void {
  if (providers.length > 0) {
    // Retain withdrawal scope across offline reopens. A slug match is not
    // adoption and cannot change the origin of an existing draft (ADR-0212).
    const inserted = tx
      .insert(signedCatalogProviderIds)
      .values(providers.map((providerId) => ({ providerId })))
      .onConflictDoNothing()
      .run();
    if (inserted.changes !== providers.length) {
      const ids = [...new Set(providers)];
      const retained = tx
        .select()
        .from(signedCatalogProviderIds)
        .where(inArray(signedCatalogProviderIds.providerId, ids))
        .all();
      if (retained.length !== ids.length) throw new SignedCatalogStateError('concurrent_change');
    }
  }
  checkedWrite(
    tx
      .update(signedCatalogReceipts)
      .set({ providerScopeRecorded: true })
      .where(
        and(eq(signedCatalogReceipts.channel, channel), eq(signedCatalogReceipts.sha256, digest)),
      )
      .run(),
  );
}

// Read-only commands can open a registry from before migration 0037. Only
// treat a missing head table as legacy when the journal and schema agree.
// Writes always require the current migrations. Keep the warm path one query.
function readTrustHead(
  db: Db | TxDb,
  channel: SignedCatalogChannel,
): SignedCatalogHead | undefined | 'legacy';
function readTrustHead(
  db: TxDb,
  channel: SignedCatalogChannel,
  mode: 'write',
): SignedCatalogHead | undefined;
function readTrustHead(db: Db | TxDb, channel: SignedCatalogChannel, mode?: 'write') {
  try {
    return queryHead(db, channel);
  } catch (cause) {
    if (!(cause instanceof Error && 'code' in cause && cause.code === 'SQLITE_ERROR')) throw cause;
    if (mode !== 'write') {
      const trace = db.get(sql`SELECT 1 FROM sqlite_schema
        WHERE name GLOB 'signed_catalog_*' OR name GLOB 'catalog_price_*'
           OR name = 'catalog_retry_windows' LIMIT 1`);
      const latest = migrationStamp(db);
      if (
        trace === undefined &&
        typeof latest === 'number' &&
        latest < migrations['0037_signed_catalog_installation']
      )
        return 'legacy' as const;
    }
    const error = new SignedCatalogStateError('unavailable');
    // Keep the native diagnostic out of serialized errors and public messages.
    throw Object.defineProperty(error, 'cause', {
      value: cause,
      configurable: true,
      writable: true,
    });
  }
}

/** Share the retained trust read with routes inside their dispatch transaction. */
export function createSignedCatalogTrustReader(db: Db | TxDb) {
  return {
    snapshot(channel: SignedCatalogChannel) {
      return withOwnedSqlite(() =>
        db.transaction((tx) => {
          const current = readTrustHead(tx, channel);
          if (current === 'legacy')
            return {
              head: undefined,
              withdrawals: [],
              keys: [],
              latest: undefined,
              active: undefined,
              pinned: undefined,
            };
          const keys = tx
            .select()
            .from(signedCatalogKeySets)
            .where(eq(signedCatalogKeySets.channel, channel))
            .orderBy(asc(signedCatalogKeySets.version))
            .limit(33)
            .all();
          const read = (digest: string | null | undefined) =>
            digest == null ? undefined : receipt(tx, channel, digest);
          const withdrawals = tx
            .select({
              kind: signedCatalogWithdrawals.kind,
              id: signedCatalogWithdrawals.identity,
              reason: signedCatalogWithdrawals.reason,
            })
            .from(signedCatalogWithdrawals)
            .where(eq(signedCatalogWithdrawals.channel, channel))
            .limit(25_001)
            .all();
          return {
            withdrawals,
            head: current,
            keys,
            latest: read(current?.latestSha256),
            active: read(current?.activeSha256),
            pinned: read(current?.pinnedSha256),
          };
        }),
      );
    },
    providerScopeRecorded(channel: SignedCatalogChannel, digest: string): boolean {
      return withOwnedSqlite(() => receipt(db, channel, digest)?.providerScopeRecorded === true);
    },
    head(channel: SignedCatalogChannel) {
      return withOwnedSqlite(() => {
        const current = readTrustHead(db, channel);
        return current === 'legacy' ? undefined : current;
      });
    },
  };
}

export function createSignedCatalogStore(db: Db) {
  function write<T>(operation: (tx: TxDb) => T): T {
    if (db.$client.inTransaction) throw new SignedCatalogStateError('unavailable');
    return withOwnedSqlite(() =>
      withBusyRetry(() => db.transaction(operation, { behavior: 'immediate' })),
    );
  }

  return {
    ...createSignedCatalogTrustReader(db),

    retryAt(channel: SignedCatalogChannel, originSha256: string): number | undefined {
      return withOwnedSqlite(
        () =>
          db
            .select({ retryAt: catalogRetryWindows.retryAt })
            .from(catalogRetryWindows)
            .where(
              and(
                eq(catalogRetryWindows.channel, channel),
                eq(catalogRetryWindows.originSha256, originSha256),
              ),
            )
            .get()?.retryAt,
      );
    },

    deferOrigin(
      channel: SignedCatalogChannel,
      originSha256: string,
      now: number,
      retryAt: number,
    ): void {
      if (
        !Number.isSafeInteger(now) ||
        now < 0 ||
        !Number.isSafeInteger(retryAt) ||
        retryAt <= now ||
        !digestPattern.test(originSha256)
      )
        throw new SignedCatalogStateError('stale_candidate');
      write((tx) => {
        tx.delete(catalogRetryWindows).where(lte(catalogRetryWindows.retryAt, now)).run();
        checkedWrite(
          tx
            .insert(catalogRetryWindows)
            .values({ channel, originSha256, retryAt })
            .onConflictDoUpdate({
              target: [catalogRetryWindows.channel, catalogRetryWindows.originSha256],
              set: { retryAt: sql`MAX(${catalogRetryWindows.retryAt}, excluded.retry_at)` },
            })
            .run(),
        );
      });
    },

    generation(channel: SignedCatalogChannel, sha256: string) {
      return withOwnedSqlite(() => receipt(db, channel, sha256));
    },

    price(channel: SignedCatalogChannel, deployment: string, routeKey: string, now: number) {
      return withOwnedSqlite(() =>
        db.transaction((tx) => {
          const active = readTrustHead(tx, channel);
          if (active === 'legacy' || active?.activeSha256 == null || now < active.observedAt)
            return undefined;
          return readCatalogPriceAdmission(
            tx,
            channel,
            deployment,
            active.activeSha256,
            routeKey,
            now,
            active.observedAt,
          );
        }),
      );
    },

    installed(channel: SignedCatalogChannel) {
      return withOwnedSqlite(() =>
        db
          .select(receiptColumns)
          .from(signedCatalogReceipts)
          .where(
            and(
              eq(signedCatalogReceipts.channel, channel),
              isNotNull(signedCatalogReceipts.installedAt),
            ),
          )
          .orderBy(desc(signedCatalogReceipts.epoch), desc(signedCatalogReceipts.sequence))
          .limit(128)
          .all(),
      );
    },

    /** Publish independently verified root trust even if public generation bytes are unavailable. */
    acceptKeys(
      channel: SignedCatalogChannel,
      keys: readonly SignedCatalogKeySet[],
      expected: TrustAnchor | undefined,
      now: number,
    ) {
      return write((tx) => {
        const prior = readTrustHead(tx, channel, 'write');
        assertAnchor(prior, expected);
        validateClock(prior, now);
        const latest = keys.at(-1);
        if (
          latest === undefined ||
          keys.length > 32 ||
          keys.some(
            (key, index) =>
              key.channel !== channel ||
              key.version !== index + 1 ||
              !digestPattern.test(key.sha256) ||
              Buffer.byteLength(key.envelope) > 65536,
          ) ||
          (prior !== undefined && keys[prior.keySetVersion - 1]?.sha256 !== prior.keySetSha256)
        )
          throw new SignedCatalogStateError('stale_candidate');
        for (const key of keys.slice(prior?.keySetVersion ?? 0))
          checkedWrite(tx.insert(signedCatalogKeySets).values(key).run());
        const anchor = {
          keySetVersion: latest.version,
          keySetSha256: latest.sha256,
        };
        checkedWrite(
          tx
            .insert(signedCatalogHeads)
            .values({ channel, ...anchor, observedAt: prior?.observedAt ?? 0 })
            .onConflictDoUpdate({
              target: signedCatalogHeads.channel,
              set:
                prior?.keySetSha256 === latest.sha256
                  ? anchor
                  : { ...anchor, etag: null, lastFullCheckAt: null },
            })
            .run(),
        );
        return { ...anchor, latestSha256: prior?.latestSha256 ?? null };
      });
    },

    /** Keep manifest lineage and scoped withdrawals even when object staging is interrupted. */
    acceptManifest(
      candidate: Omit<SignedCatalogReceipt, 'installedAt' | 'providerScopeRecorded'>,
      expected: TrustAnchor,
      validator?: { readonly etag: string | null; readonly checkedAt: number },
      revocations: readonly CatalogRevocation[] = [],
    ) {
      return write((tx) => {
        const { channel, sha256 } = candidate;
        const prior = readTrustHead(tx, channel, 'write');
        if (prior === undefined) throw new SignedCatalogStateError('concurrent_change');
        assertAnchor(prior, expected);
        validateClock(prior, candidate.admittedAt);
        if (
          candidate.signedAgainstVersion !== prior.keySetVersion ||
          !Number.isSafeInteger(candidate.epoch) ||
          candidate.epoch < 1 ||
          !Number.isSafeInteger(candidate.sequence) ||
          candidate.sequence < 1 ||
          !digestPattern.test(sha256) ||
          !digestPattern.test(candidate.bundleSha256) ||
          Buffer.byteLength(candidate.envelope) > 65536
        )
          throw new SignedCatalogStateError('stale_candidate');
        const newest =
          prior.latestSha256 === null ? undefined : receipt(tx, channel, prior.latestSha256);
        if (prior.latestSha256 !== null && newest === undefined)
          throw new SignedCatalogStateError('unavailable');
        if (
          newest !== undefined &&
          (candidate.epoch < newest.epoch ||
            (candidate.epoch === newest.epoch &&
              (candidate.sequence < newest.sequence ||
                (candidate.sequence === newest.sequence && sha256 !== newest.sha256))))
        )
          throw new SignedCatalogStateError('stale_candidate');
        const inserted = tx
          .insert(signedCatalogReceipts)
          .values(candidate)
          .onConflictDoNothing()
          .run();
        if (inserted.changes !== 1) {
          // Re-verification under rotated keys may keep the original receipt.
          // A generation or digest collision must never point the head elsewhere.
          const existing = receipt(tx, channel, sha256);
          if (
            existing === undefined ||
            existing.epoch !== candidate.epoch ||
            existing.sequence !== candidate.sequence ||
            existing.bundleSha256 !== candidate.bundleSha256
          )
            throw new SignedCatalogStateError('stale_candidate');
        }
        for (const { kind, id, reason } of revocations) {
          const stored = tx
            .insert(signedCatalogWithdrawals)
            .values({ channel, epoch: candidate.epoch, kind, identity: id, reason })
            .onConflictDoNothing()
            .run();
          if (
            stored.changes !== 1 &&
            !tx
              .select()
              .from(signedCatalogWithdrawals)
              .where(
                and(
                  eq(signedCatalogWithdrawals.channel, channel),
                  eq(signedCatalogWithdrawals.epoch, candidate.epoch),
                  eq(signedCatalogWithdrawals.kind, kind),
                  eq(signedCatalogWithdrawals.identity, id),
                ),
              )
              .get()
          )
            throw new SignedCatalogStateError('concurrent_change');
        }
        const changed = tx
          .update(signedCatalogHeads)
          .set({
            latestSha256: sha256,
            latestVerifiedAgainstVersion: expected.keySetVersion,
            ...(validator === undefined
              ? { etag: null, lastFullCheckAt: null }
              : { etag: validator.etag, lastFullCheckAt: validator.checkedAt }),
          })
          .where(eq(signedCatalogHeads.channel, channel))
          .run();
        if (changed.changes !== 1) throw new SignedCatalogStateError('concurrent_change');
        return { ...expected, latestSha256: sha256 };
      });
    },

    /** Called after a complete validated object has been written and synchronized to disk. */
    activate(
      channel: SignedCatalogChannel,
      expected: TrustAnchor,
      now: number,
      prices: readonly SignedPriceCandidate[] = [],
      observation?: {
        readonly uptimeMs: number;
        readonly previousObservedAt?: number;
        readonly restartPriceDwell?: true;
      },
      verifiedProviders?: readonly string[],
    ) {
      return write((tx) => {
        const prior = readTrustHead(tx, channel, 'write');
        assertAnchor(prior, expected);
        validateClock(prior, now);
        const digest = expected.latestSha256;
        const candidate = digest === null ? undefined : receipt(tx, channel, digest);
        if (
          candidate === undefined ||
          prior?.latestVerifiedAgainstVersion !== expected.keySetVersion
        )
          throw new SignedCatalogStateError('stale_candidate');
        checkedWrite(
          tx
            .update(signedCatalogReceipts)
            .set({ installedAt: candidate.installedAt ?? now })
            .where(
              and(
                eq(signedCatalogReceipts.channel, channel),
                eq(signedCatalogReceipts.sha256, candidate.sha256),
              ),
            )
            .run(),
        );
        recordCatalogPriceCandidates(
          tx,
          channel,
          candidate.sha256,
          prior.activeSha256,
          prices,
          now,
          observation?.restartPriceDwell === true
            ? (observation.previousObservedAt ?? now)
            : undefined,
          prior.observedAt,
        );
        if (verifiedProviders !== undefined)
          recordProviderScope(tx, channel, candidate.sha256, verifiedProviders);
        tx.delete(signedCatalogWithdrawals)
          .where(
            and(
              eq(signedCatalogWithdrawals.channel, channel),
              lt(signedCatalogWithdrawals.epoch, candidate.epoch),
            ),
          )
          .run();
        checkedWrite(
          tx
            .update(signedCatalogHeads)
            .set({
              activeSha256: candidate.sha256,
              observedAt: now,
              ...(observation === undefined
                ? {}
                : { clockWallAt: now, clockUptimeMs: observation.uptimeMs }),
            })
            .where(eq(signedCatalogHeads.channel, channel))
            .run(),
        );
      });
    },

    /** Backfill a previous installation from a fully reverified installed object. */
    backfillProviderScope(
      channel: SignedCatalogChannel,
      expected: TrustAnchor,
      digest: string,
      verifiedProviders: readonly string[],
    ): void {
      write((tx) => {
        const current = readTrustHead(tx, channel, 'write');
        assertAnchor(current, expected);
        if (current?.activeSha256 !== digest && current?.pinnedSha256 !== digest)
          throw new SignedCatalogStateError('stale_candidate');
        if (receipt(tx, channel, digest)?.providerScopeRecorded !== true)
          recordProviderScope(tx, channel, digest, verifiedProviders);
      });
    },

    pin(
      channel: SignedCatalogChannel,
      digest: string | null,
      expected: TrustAnchor,
      verifiedProviders?: readonly string[],
    ) {
      write((tx) => {
        assertAnchor(readTrustHead(tx, channel, 'write'), expected);
        if (digest !== null) {
          const selected = receipt(tx, channel, digest);
          if (selected?.installedAt == null) throw new SignedCatalogStateError('unavailable');
          if (verifiedProviders !== undefined && !selected.providerScopeRecorded)
            recordProviderScope(tx, channel, digest, verifiedProviders);
        }
        checkedWrite(
          tx
            .update(signedCatalogHeads)
            .set({ pinnedSha256: digest })
            .where(eq(signedCatalogHeads.channel, channel))
            .run(),
        );
      });
    },
  };
}
