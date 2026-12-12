import {
  ProviderModelObservationSchema,
  type ProviderModelObservation,
} from '@relavium/shared/provider-definition';
import { and, eq, getTableColumns, getTableName, sql } from 'drizzle-orm';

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
  readonly finishedAt?: number;
  readonly status: RefreshStatus;
  readonly reason?: string;
  readonly models: readonly ProviderModelObservation[];
};

const MAX_MODELS = 5_000;
const INSERT_ROWS = 128;
const SCHEMA = [
  {
    table: getTableName(providerDiscoveryRefreshes),
    columns: Object.values(getTableColumns(providerDiscoveryRefreshes)).map(({ name }) => name),
  },
  {
    table: getTableName(providerModelObservations),
    columns: Object.values(getTableColumns(providerModelObservations)).map(({ name }) => name),
  },
];

function checkedObservation(value: unknown): ProviderModelObservation {
  const parsed = ProviderModelObservationSchema.safeParse(value);
  if (!parsed.success) throw new ProviderDraftStorageError();
  return parsed.data;
}

function decodeObservation(modelId: string, observationJson: string): ProviderModelObservation {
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

/** Check a complete listing and one exact model in the same snapshot. */
export function readCompleteProviderModelObservation(
  tx: TxDb,
  key: ProviderObservationKey,
  modelId: string,
) {
  const refresh = tx.select().from(providerDiscoveryRefreshes).where(refreshKey(key)).get();
  if (refresh?.lastCompleteAt == null) return undefined;
  const row = tx
    .select()
    .from(providerModelObservations)
    .where(and(observationKey(key), eq(providerModelObservations.modelId, modelId)))
    .get();
  return {
    refresh,
    model: row === undefined ? undefined : decodeObservation(row.modelId, row.observationJson),
  };
}

/** Lookup one exact listed model in the same snapshot as route and credential authority. */
export function readProviderModelObservation(
  tx: TxDb,
  key: ProviderObservationKey,
  modelId: string,
) {
  const observation = readCompleteProviderModelObservation(tx, key, modelId);
  return observation?.model === undefined
    ? undefined
    : { refresh: observation.refresh, model: observation.model };
}

export function createProviderObservationStore(db: Db) {
  const owned = <Value>(action: () => Value): Value =>
    hasOwnedClient(db) ? withOwnedSqlite(action) : action();

  return {
    readSnapshot: <Value>(read: (tx: TxDb) => Value): Value => owned(() => db.transaction(read)),
    assertAvailable(): void {
      owned(() => {
        for (const { table, columns: expected } of SCHEMA) {
          const columns = db.all<{ name: string }>(
            sql`SELECT name FROM pragma_table_info(${table})`,
          );
          const found = new Set(columns.map((column) => column.name));
          if (expected.some((column) => !found.has(column))) throw new ProviderDraftStorageError();
        }
      });
    },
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
          const models = rows.map(({ modelId, observationJson }) =>
            decodeObservation(modelId, observationJson),
          );
          return { refresh, models };
        }),
      );
    },

    record(
      key: ProviderObservationKey,
      result: Refresh,
      assertCurrent: (tx: TxDb) => void,
    ): 'stored' | 'superseded' {
      const finishedAt = result.finishedAt ?? result.checkedAt;
      if (
        !Number.isSafeInteger(finishedAt) ||
        finishedAt < result.checkedAt ||
        !Number.isSafeInteger(result.checkedAt) ||
        result.checkedAt < 0 ||
        result.models.length > MAX_MODELS
      )
        throw new ProviderDraftStorageError();
      // A catalog intersection can be complete with no matching model IDs.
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
            const replacesStatus = previous === undefined || previous.checkedAt < result.checkedAt;
            const replacesModels =
              complete &&
              (previous?.lastCompleteAt == null || previous.lastCompleteAt < result.checkedAt);
            if (!replacesStatus && !replacesModels) return 'superseded';
            const latest =
              replacesStatus || previous === undefined
                ? {
                    checkedAt: result.checkedAt,
                    status: result.status,
                    reason: result.reason ?? null,
                  }
                : {
                    checkedAt: previous.checkedAt,
                    status: previous.status,
                    reason: previous.reason,
                  };
            const state = {
              ...latest,
              lastCompleteAt: replacesModels
                ? result.checkedAt
                : (previous?.lastCompleteAt ?? null),
              lastCompleteFinishedAt: replacesModels
                ? finishedAt
                : (previous?.lastCompleteFinishedAt ?? null),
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
            if (replacesModels) {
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
