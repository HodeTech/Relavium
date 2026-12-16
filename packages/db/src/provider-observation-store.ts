import {
  ProviderModelObservationSchema,
  type ProviderModelObservation,
} from '@relavium/shared/provider-definition';
import { and, eq, getTableColumns, getTableName, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { ProviderDraftStorageError } from './provider-registry-error.js';
import {
  providerAbsentModelRestrictions,
  providerDiscoveryOrder,
  providerDiscoveryRefreshes,
  providerModelObservations,
} from './schema.js';
import { hasOwnedClient, withOwnedSqlite } from './storage-failure-facts.js';

export interface ProviderObservationKey {
  readonly providerUuid: string;
  readonly routeId: string;
  readonly approvalRevision: number;
  readonly bindingRevision: number;
}

type RefreshStatus = typeof providerDiscoveryRefreshes.$inferSelect.status;
type Refresh = {
  readonly start: number;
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
    table: getTableName(providerAbsentModelRestrictions),
    columns: Object.values(getTableColumns(providerAbsentModelRestrictions)).map(
      ({ name }) => name,
    ),
  },
  {
    table: getTableName(providerDiscoveryOrder),
    columns: Object.values(getTableColumns(providerDiscoveryOrder)).map(({ name }) => name),
  },
  {
    table: getTableName(providerDiscoveryRefreshes),
    columns: Object.values(getTableColumns(providerDiscoveryRefreshes)).map(({ name }) => name),
  },
  {
    table: getTableName(providerModelObservations),
    columns: Object.values(getTableColumns(providerModelObservations)).map(({ name }) => name),
  },
];

const ORDER_GUARDS = [
  getTableName(providerDiscoveryRefreshes),
  getTableName(providerModelObservations),
  getTableName(providerAbsentModelRestrictions),
].flatMap((table) => ['insert', 'update', 'delete'].map((event) => `${table}_admission_${event}`));

function assertOrderGuards(tx: Db | TxDb) {
  const result = tx.get<{ count: number }>(
    sql`SELECT count(*) AS count FROM sqlite_master WHERE type='trigger' AND name IN ${ORDER_GUARDS}`,
  );
  if (result?.count !== ORDER_GUARDS.length) throw new ProviderDraftStorageError();
}

function checkedWrite(result: { changes: number }, expected = 1) {
  if (result.changes !== expected) throw new ProviderDraftStorageError();
}

function checkedObservation(value: unknown): ProviderModelObservation {
  const parsed = ProviderModelObservationSchema.safeParse(value);
  if (!parsed.success) throw new ProviderDraftStorageError();
  return parsed.data;
}

// A single response must fit its context. Merged fields may come from
// different responses, so validate the stored output independently.
function decodeEvidence(modelId: string, observationJson: string): ProviderModelObservation {
  if (Buffer.byteLength(observationJson) > 4096) throw new ProviderDraftStorageError();
  let value: unknown;
  try {
    value = JSON.parse(observationJson);
  } catch {
    throw new ProviderDraftStorageError();
  }
  if (typeof value === 'object' && value !== null && 'maxOutputTokens' in value) {
    const { maxOutputTokens, ...rest } = value;
    const output = ProviderModelObservationSchema.shape.maxOutputTokens.safeParse(maxOutputTokens);
    if (!output.success) throw new ProviderDraftStorageError();
    const model = checkedObservation(rest);
    if (model.id !== modelId) throw new ProviderDraftStorageError();
    return { ...model, maxOutputTokens: output.data };
  }
  const model = checkedObservation(value);
  if (model.id !== modelId) throw new ProviderDraftStorageError();
  return model;
}

function decodeObservation(modelId: string, observationJson: string): ProviderModelObservation {
  const model = decodeEvidence(modelId, observationJson);
  const { contextTokens, maxOutputTokens } = model;
  return contextTokens !== undefined &&
    maxOutputTokens !== undefined &&
    maxOutputTokens > contextTokens
    ? { ...model, maxOutputTokens: contextTokens }
    : model;
}

function orderKey(key: ProviderObservationKey) {
  return and(
    eq(providerDiscoveryOrder.providerUuid, key.providerUuid),
    eq(providerDiscoveryOrder.routeId, key.routeId),
    eq(providerDiscoveryOrder.approvalRevision, key.approvalRevision),
    eq(providerDiscoveryOrder.bindingRevision, key.bindingRevision),
  );
}

function refreshKey(key: ProviderObservationKey) {
  return and(
    eq(providerDiscoveryRefreshes.providerUuid, key.providerUuid),
    eq(providerDiscoveryRefreshes.routeId, key.routeId),
    eq(providerDiscoveryRefreshes.approvalRevision, key.approvalRevision),
    eq(providerDiscoveryRefreshes.bindingRevision, key.bindingRevision),
  );
}

function observationKey(
  key: ProviderObservationKey,
  table:
    | typeof providerModelObservations
    | typeof providerAbsentModelRestrictions = providerModelObservations,
) {
  return and(
    eq(table.providerUuid, key.providerUuid),
    eq(table.routeId, key.routeId),
    eq(table.approvalRevision, key.approvalRevision),
    eq(table.bindingRevision, key.bindingRevision),
  );
}

// Account membership is the latest complete list. A missing model cannot be
// selected, but disappearance does not revoke its last explicit restrictions.
function replaceInventory(
  tx: TxDb,
  key: ProviderObservationKey,
  rows: (typeof providerModelObservations.$inferInsert)[],
) {
  const absent = providerAbsentModelRestrictions;
  const previous = new Map<string, ProviderModelObservation>();
  for (const table of [absent, providerModelObservations]) {
    const prior = tx
      .select({ modelId: table.modelId, observationJson: table.observationJson })
      .from(table)
      .where(observationKey(key, table))
      .limit(MAX_MODELS + 1)
      .all();
    if (prior.length > MAX_MODELS) throw new ProviderDraftStorageError();
    checkedWrite(tx.delete(table).where(observationKey(key, table)).run(), prior.length);
    for (const row of prior) {
      const model = decodeEvidence(row.modelId, row.observationJson);
      const denied = Object.entries(model.capabilities).filter(([, value]) => value === false);
      if (
        !denied.length &&
        model.contextTokens === undefined &&
        model.maxOutputTokens === undefined
      )
        continue;
      previous.set(model.id, {
        id: model.id,
        contextTokens: model.contextTokens,
        maxOutputTokens: model.maxOutputTokens,
        capabilities: Object.fromEntries(denied),
      });
    }
  }
  for (const row of rows) {
    const prior = previous.get(row.modelId);
    if (!prior) continue;
    previous.delete(row.modelId);
    const next = decodeObservation(row.modelId, row.observationJson);
    row.observationJson = JSON.stringify({
      ...next,
      contextTokens: next.contextTokens ?? prior.contextTokens,
      maxOutputTokens: next.maxOutputTokens ?? prior.maxOutputTokens,
      capabilities: { ...prior.capabilities, ...next.capabilities },
    });
  }
  // Refuse an unbounded history atomically rather than evict a denial.
  if (previous.size > MAX_MODELS) throw new ProviderDraftStorageError();
  const missing = Array.from(previous, ([modelId, value]) => ({
    ...key,
    modelId,
    observationJson: JSON.stringify(value),
  }));
  for (const [table, inventory] of [
    [absent, missing],
    [providerModelObservations, rows],
  ] as const) {
    for (let index = 0; index < inventory.length; index += INSERT_ROWS) {
      const batch = inventory.slice(index, index + INSERT_ROWS);
      checkedWrite(tx.insert(table).values(batch).run(), batch.length);
    }
  }
}

function readOrder(tx: TxDb, key: ProviderObservationKey) {
  const order = tx.select().from(providerDiscoveryOrder).where(orderKey(key)).get();
  return checkedOrder(order);
}

function checkedOrder(order: typeof providerDiscoveryOrder.$inferSelect | undefined) {
  if (
    order !== undefined &&
    (order.formatVersion !== 1 ||
      order.listScope !== 'route-models' ||
      order.committingStart !== null ||
      !Number.isSafeInteger(order.lastStarted) ||
      !Number.isSafeInteger(order.lastAttempt) ||
      !Number.isSafeInteger(order.lastComplete) ||
      order.coverage !== (order.lastComplete > 0 ? 'inventory' : 'legacy-filtered'))
  )
    throw new ProviderDraftStorageError();
  return order;
}

function readRefresh(tx: TxDb, key: ProviderObservationKey) {
  const refresh = tx.select().from(providerDiscoveryRefreshes).where(refreshKey(key)).get();
  if (refresh === undefined) return undefined;
  // A read-only client can open the previous schema before a writer runs migrations.
  const migrated = tx.get(
    sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${getTableName(providerDiscoveryOrder)}`,
  );
  const order = migrated === undefined ? undefined : readOrder(tx, key);
  return projectHeader(refresh, order);
}

function projectHeader(
  refresh: typeof providerDiscoveryRefreshes.$inferSelect,
  order: ReturnType<typeof readOrder>,
) {
  return {
    ...refresh,
    formatVersion: order?.formatVersion ?? 0,
    listScope: order?.listScope ?? 'route-models',
    coverage: order?.coverage ?? 'legacy-filtered',
    lastAttempt: order?.lastAttempt ?? 0,
    lastComplete: order?.lastComplete ?? 0,
  };
}

/** Check a complete listing and one exact model in the same snapshot. */
export function readCompleteProviderModelObservation(
  tx: TxDb,
  key: ProviderObservationKey,
  modelId: string,
) {
  const refresh = readRefresh(tx, key);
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
        assertOrderGuards(db);
        for (const { table, columns: expected } of SCHEMA) {
          const columns = db.all<{ name: string }>(
            sql`SELECT name FROM pragma_table_info(${table})`,
          );
          const found = new Set(columns.map((column) => column.name));
          if (expected.some((column) => !found.has(column))) throw new ProviderDraftStorageError();
        }
      });
    },
    header(key: ProviderObservationKey) {
      return owned(() => db.transaction((tx) => readRefresh(tx, key)));
    },
    /** Current headers for a bounded set of active connections. Old rows for
     * retired bindings and other providers never reach the caller. */
    headers(keys: readonly ProviderObservationKey[]) {
      return owned(() =>
        db.transaction((tx) => {
          const result = new Map<ProviderObservationKey, ReturnType<typeof projectHeader>>();
          if (keys.length === 0) return result;
          const migrated = tx.get(
            sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ${getTableName(providerDiscoveryOrder)}`,
          );
          const id = (key: ProviderObservationKey) =>
            JSON.stringify([
              key.providerUuid,
              key.routeId,
              key.approvalRevision,
              key.bindingRevision,
            ]);
          for (let i = 0; i < keys.length; i += 200) {
            const chunk = keys.slice(i, i + 200);
            const wanted = new Map(chunk.map((key) => [id(key), key]));
            const filter = sql`(provider_uuid,route_id,approval_revision,binding_revision) in (values ${sql.join(
              chunk.map(
                (key) =>
                  sql`(${key.providerUuid},${key.routeId},${key.approvalRevision},${key.bindingRevision})`,
              ),
              sql`,`,
            )})`;
            const rows = tx.select().from(providerDiscoveryRefreshes).where(filter).all();
            if (rows.length === 0) continue;
            const orders = new Map(
              migrated === undefined
                ? []
                : tx
                    .select()
                    .from(providerDiscoveryOrder)
                    .where(filter)
                    .all()
                    .map((order) => [id(order), order]),
            );
            for (const row of rows) {
              const key = wanted.get(id(row));
              if (key !== undefined)
                result.set(key, projectHeader(row, checkedOrder(orders.get(id(row)))));
            }
          }
          return result;
        }),
      );
    },
    load(key: ProviderObservationKey) {
      return owned(() =>
        db.transaction((tx) => {
          const refresh = readRefresh(tx, key);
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

    /** Reserve order before I/O. An interrupted refresh consumes its number without publishing. */
    start(key: ProviderObservationKey, assertCurrent: (tx: TxDb) => void): number {
      return owned(() =>
        db.transaction(
          (tx) => {
            assertCurrent(tx);
            assertOrderGuards(tx);
            const previous = readOrder(tx, key);
            const lastStarted = (previous?.lastStarted ?? 0) + 1;
            if (!Number.isSafeInteger(lastStarted)) throw new ProviderDraftStorageError();
            if (previous === undefined) {
              checkedWrite(
                tx
                  .insert(providerDiscoveryOrder)
                  .values({
                    ...key,
                    lastStarted,
                    lastAttempt: 0,
                    lastComplete: 0,
                    committingStart: null,
                    formatVersion: 1,
                    listScope: 'route-models',
                    coverage: 'legacy-filtered',
                  })
                  .run(),
              );
            } else {
              checkedWrite(
                tx.update(providerDiscoveryOrder).set({ lastStarted }).where(orderKey(key)).run(),
              );
            }
            assertCurrent(tx);
            return lastStarted;
          },
          { behavior: 'immediate' },
        ),
      );
    },

    record(
      key: ProviderObservationKey,
      result: Refresh,
      assertCurrent: (tx: TxDb) => void,
    ): 'stored' | 'superseded' {
      const finishedAt = result.finishedAt ?? result.checkedAt;
      if (
        !Number.isSafeInteger(result.start) ||
        result.start <= 0 ||
        !Number.isSafeInteger(finishedAt) ||
        finishedAt < result.checkedAt ||
        !Number.isSafeInteger(result.checkedAt) ||
        result.checkedAt < 0 ||
        result.models.length > MAX_MODELS
      )
        throw new ProviderDraftStorageError();
      // A validated terminal response may prove that this route has no models.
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
            assertOrderGuards(tx);
            const order = readOrder(tx, key);
            if (order === undefined || result.start > order.lastStarted)
              throw new ProviderDraftStorageError();
            const replacesStatus = order.lastAttempt < result.start;
            const replacesModels = complete && order.lastComplete < result.start;
            if (!replacesStatus && !replacesModels) return 'superseded';
            const previous = tx
              .select()
              .from(providerDiscoveryRefreshes)
              .where(refreshKey(key))
              .get();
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
            // The predecessor can read these tables, but its timestamp-based UPSERT must
            // never give a filtered list the coverage of an ordered inventory. The guard
            // opens only inside this immediate transaction and rolls back with the rows.
            checkedWrite(
              tx
                .update(providerDiscoveryOrder)
                .set({ committingStart: result.start })
                .where(orderKey(key))
                .run(),
            );
            checkedWrite(
              tx
                .insert(providerDiscoveryRefreshes)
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
                .run(),
            );
            if (replacesModels) replaceInventory(tx, key, rows);
            checkedWrite(
              tx
                .update(providerDiscoveryOrder)
                .set({
                  committingStart: null,
                  lastAttempt: replacesStatus ? result.start : order.lastAttempt,
                  lastComplete: replacesModels ? result.start : order.lastComplete,
                  coverage: replacesModels ? 'inventory' : order.coverage,
                })
                .where(orderKey(key))
                .run(),
            );
            assertCurrent(tx);
            return 'stored';
          },
          { behavior: 'immediate' },
        ),
      );
    },
  };
}
