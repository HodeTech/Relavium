import {
  ProviderModelObservationSchema,
  type ProviderModelObservation,
} from '@relavium/shared/provider-definition';
import { and, eq } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { ProviderDraftStorageError } from './provider-registry-error.js';
import { providerDiscoveryRefreshes, providerModelObservations } from './schema.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';

export interface ProviderObservationKey {
  readonly providerUuid: string;
  readonly routeId: string;
  readonly approvalRevision: number;
  readonly bindingRevision: number;
}

type RefreshStatus = typeof providerDiscoveryRefreshes.$inferSelect.status;
type Refresh = {
  readonly checkedAt: number;
  readonly status: RefreshStatus;
  readonly reason?: string;
  readonly models: readonly ProviderModelObservation[];
};

const MAX_MODELS = 5_000;
const INSERT_ROWS = 128;

function checkedObservation(value: unknown): ProviderModelObservation {
  const parsed = ProviderModelObservationSchema.safeParse(value);
  if (!parsed.success) throw new ProviderDraftStorageError();
  return parsed.data;
}

function refreshKey(key: ProviderObservationKey) {
  return and(
    eq(providerDiscoveryRefreshes.providerUuid, key.providerUuid),
    eq(providerDiscoveryRefreshes.routeId, key.routeId),
    eq(providerDiscoveryRefreshes.approvalRevision, key.approvalRevision),
    eq(providerDiscoveryRefreshes.bindingRevision, key.bindingRevision),
  );
}

function observationKey(key: ProviderObservationKey) {
  return and(
    eq(providerModelObservations.providerUuid, key.providerUuid),
    eq(providerModelObservations.routeId, key.routeId),
    eq(providerModelObservations.approvalRevision, key.approvalRevision),
    eq(providerModelObservations.bindingRevision, key.bindingRevision),
  );
}

export function createProviderObservationStore(db: Db) {
  const owned = <Value>(action: () => Value): Value =>
    hasOwnedClient(db) ? withOwnedSqlite(action) : action();

  return {
    load(key: ProviderObservationKey) {
      return owned(() =>
        db.transaction((tx) => {
          const refresh = tx.select().from(providerDiscoveryRefreshes).where(refreshKey(key)).get();
          if (refresh === undefined) return undefined;
          const rows = tx
            .select()
            .from(providerModelObservations)
            .where(observationKey(key))
            .orderBy(providerModelObservations.modelId)
            .limit(MAX_MODELS + 1)
            .all();
          if (rows.length > MAX_MODELS) throw new ProviderDraftStorageError();
          const models = rows.map(({ modelId, observationJson }) => {
            if (Buffer.byteLength(observationJson) > 4096) throw new ProviderDraftStorageError();
            let value: unknown;
            try {
              value = JSON.parse(observationJson);
            } catch {
              throw new ProviderDraftStorageError();
            }
            const model = checkedObservation(value);
            if (model.id !== modelId) throw new ProviderDraftStorageError();
            return model;
          });
          return { refresh, models };
        }),
      );
    },

    record(
      key: ProviderObservationKey,
      result: Refresh,
      assertCurrent: (tx: TxDb) => void,
    ): 'stored' | 'superseded' {
      if (
        !Number.isSafeInteger(result.checkedAt) ||
        result.checkedAt < 0 ||
        result.models.length > MAX_MODELS ||
        (result.status === 'complete' && result.models.length === 0)
      )
        throw new ProviderDraftStorageError();
      const complete = result.status === 'complete';
      const rows = complete
        ? result.models.map((value) => {
            const model = checkedObservation(value);
            return { ...key, modelId: model.id, observationJson: JSON.stringify(model) };
          })
        : [];
      if (new Set(rows.map(({ modelId }) => modelId)).size !== rows.length)
        throw new ProviderDraftStorageError();
      return owned(() =>
        db.transaction(
          (tx) => {
            assertCurrent(tx);
            const previous = tx
              .select()
              .from(providerDiscoveryRefreshes)
              .where(refreshKey(key))
              .get();
            if (previous !== undefined && previous.checkedAt >= result.checkedAt)
              return 'superseded';
            const state = {
              checkedAt: result.checkedAt,
              status: result.status,
              reason: result.reason ?? null,
              lastCompleteAt: complete ? result.checkedAt : (previous?.lastCompleteAt ?? null),
            };
            tx.insert(providerDiscoveryRefreshes)
              .values({ ...key, ...state })
              .onConflictDoUpdate({
                target: [
                  providerDiscoveryRefreshes.providerUuid,
                  providerDiscoveryRefreshes.routeId,
                  providerDiscoveryRefreshes.approvalRevision,
                  providerDiscoveryRefreshes.bindingRevision,
                ],
                set: state,
              })
              .run();
            if (complete) {
              tx.delete(providerModelObservations).where(observationKey(key)).run();
              for (let index = 0; index < rows.length; index += INSERT_ROWS)
                tx.insert(providerModelObservations)
                  .values(rows.slice(index, index + INSERT_ROWS))
                  .run();
            }
            assertCurrent(tx);
            return 'stored';
          },
          { behavior: 'immediate' },
        ),
      );
    },
  };
}
