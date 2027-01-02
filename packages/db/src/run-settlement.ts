import { setImmediate as yieldToLoop } from 'node:timers/promises';

import { UsageCoverageFold } from '@relavium/shared';
import { inArray, sql } from 'drizzle-orm';

import type { Db, TxDb } from './client.js';
import { scopeRange } from './effect-journal-store.js';
import { spendOwnerSha256, spendUsageSha256 } from './route-spend-store.js';
import { isCorruptRunEventError, readStoredEventRow } from './run-history-store.js';
import { runs } from './schema.js';
import { SessionUsageError } from './session-usage-revision.js';

const OWNER_BATCH_SIZE = 200;
const EVENT_PAGE_SIZE = 64;

/** Eligibility checks for an entire page. Only indexed owner and effect
 * keys are needed here, never retained arguments, outputs or replay data. */
export function unsettledRuns(on: Db | TxDb, ids: readonly string[]): Set<string> {
  const blocked = unsettledRunSpend(on, ids);
  for (let offset = 0; offset < ids.length; offset += OWNER_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + OWNER_BATCH_SIZE);
    for (const row of on.all<{ id: string }>(
      sql`SELECT run_id AS id FROM private_run_custody WHERE run_id IN ${batch}`,
    ))
      blocked.add(row.id);
  }
  return blocked;
}

/** Private result delivery itself needs the spend check without its own retention hold. */
export function unsettledRunSpend(on: Db | TxDb, ids: readonly string[]): Set<string> {
  const blocked = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += OWNER_BATCH_SIZE) {
    const values = ids.slice(offset, offset + OWNER_BATCH_SIZE).map((id) => {
      const { from, toExclusive } = scopeRange('run:' + encodeURIComponent(id) + ':');
      return sql`(${id},${from},${toExclusive},${spendOwnerSha256({ kind: 'run', id })})`;
    });
    const rows = on.all<{ id: string }>(sql`
      WITH candidates(id,first_scope,after_scope,owner) AS (VALUES ${sql.join(values, sql`,`)})
      SELECT id FROM candidates c WHERE
       EXISTS (SELECT 1 FROM run_effects e WHERE e.scope>=c.first_scope AND e.scope<c.after_scope AND e.state<>'committed')
       OR EXISTS (SELECT 1 FROM route_unpriced_grants WHERE owner_scope_sha256=c.owner
          AND status IN ('claimed','uncertain'))
       OR EXISTS (SELECT 1 FROM route_spend_attempts WHERE owner_scope_sha256=c.owner
          AND (status IN ('reserved','pending_dispatch','uncertain') OR
             (status='settled' AND unit='USD' AND (usage_sha256 IS NULL OR usage_sha256='' OR scale<>8))))`);
    for (const row of rows) blocked.add(row.id);
  }
  return blocked;
}

interface Evidence {
  readonly status: string;
  readonly fold: UsageCoverageFold;
  readonly outstanding: Map<string, Charge>;
  terminal: boolean;
}

interface Charge {
  owner: string;
  usage: string;
  realized: number;
  model: string;
  runNodeId: string | null;
}

// Two index seeks per page. A tuple comparison with owner IN (...) alone
// starts at the first row of the long owner every time in SQLite.
async function loadCharges(
  db: Db,
  batch: ReadonlyMap<string, Evidence>,
  blocked: Set<string>,
  check: () => void,
) {
  const owners = new Map(
    [...batch.keys()].map((id) => [spendOwnerSha256({ kind: 'run', id }), id]),
  );
  const keys = [...owners.keys()];
  if (!keys.length) return;
  const select = sql`SELECT owner_scope_sha256 AS owner, usage_sha256 AS usage, realized,
      model, run_node_id AS runNodeId
    FROM route_spend_attempts WHERE unit='USD' AND status='settled'`;
  let after: Charge | undefined;
  for (;;) {
    const tail = after
      ? sql`${select} AND owner_scope_sha256=${after.owner} AND usage_sha256>${after.usage} UNION ALL`
      : sql.empty();
    const page: Charge[] = db.all(sql`
      ${tail} ${select} AND ${inArray(sql`owner_scope_sha256`, keys)}
      ${after ? sql`AND owner_scope_sha256>${after.owner}` : sql.empty()}
      ORDER BY owner, usage LIMIT ${OWNER_BATCH_SIZE}`);
    const recordCharges = () => {
      for (const row of page) {
        const id = owners.get(row.owner);
        if (id === undefined) throw new SessionUsageError('history_invalid');
        if (row.usage?.length !== 64 || !Number.isSafeInteger(row.realized)) blocked.add(id);
        else batch.get(id)?.outstanding.set(row.usage, row);
      }
    };
    recordCharges();
    if (page.length < OWNER_BATCH_SIZE) break;
    after = page.at(-1);
    await yieldToLoop();
    check();
  }
}

interface StoredEvent {
  id: string;
  seq: number;
  eventType: string;
  payloadJson: string;
}

function applyEvent(state: Evidence, row: StoredEvent): boolean {
  try {
    const event = readStoredEventRow(row.id, row);
    if (event === undefined || event.type === 'budget:estimate_committed') return false;
    if (
      event.type === 'run:completed' ||
      event.type === 'run:failed' ||
      event.type === 'run:cancelled'
    ) {
      if (state.terminal || event.type !== 'run:' + state.status) return false;
      state.terminal = true;
    }
    // The route digest identifies the invocation, but a sibling or stale
    // ledger row can repeat it. Match the opening before retiring a charge.
    const accepted = state.fold.applyDurable(event);
    if (
      accepted &&
      state.outstanding.size &&
      event.type === 'cost:attempt_settled' &&
      event.invocation &&
      event.priced !== false
    ) {
      const key = spendUsageSha256(event.invocation);
      const charge = state.outstanding.get(key);
      // Older attempts predate the route's node column. Check every
      // dimension the stored charge actually supplies.
      if (
        charge?.realized === event.costMicrocents &&
        charge.model === event.model &&
        (charge.runNodeId === null || charge.runNodeId === event.nodeId)
      )
        state.outstanding.delete(key);
    }
    return true;
  } catch (cause) {
    if (!isCorruptRunEventError(cause)) throw cause;
    return false;
  }
}

async function loadEvents(
  db: Db,
  batch: ReadonlyMap<string, Evidence>,
  blocked: Set<string>,
  check: () => void,
) {
  const select = sql`SELECT run_id AS id, seq, event_type AS eventType, payload_json AS payloadJson FROM run_events`;
  let after: StoredEvent | undefined;
  for (;;) {
    const ids = [...batch.keys()].filter((id) => !blocked.has(id));
    if (!ids.length) return;
    await yieldToLoop();
    check();
    const tail =
      after && !blocked.has(after.id)
        ? sql`${select} WHERE run_id=${after.id} AND seq>${after.seq} UNION ALL`
        : sql.empty();
    const page: StoredEvent[] = db.all(sql`
      ${tail} ${select} WHERE ${inArray(sql`run_id`, ids)}
      ${after ? sql`AND run_id>${after.id}` : sql.empty()}
      ORDER BY id, seq LIMIT ${EVENT_PAGE_SIZE}`);
    const applyPage = () => {
      for (const row of page) {
        if (blocked.has(row.id)) continue;
        const state = batch.get(row.id);
        if (!state || !Number.isSafeInteger(row.seq) || !applyEvent(state, row))
          blocked.add(row.id);
      }
    };
    applyPage();
    if (page.length < EVENT_PAGE_SIZE) break;
    after = page.at(-1);
  }
}

/** After unsettledRuns, on the same checked database revision, prove
 * terminal state and each realized USD receipt (including zero) per owner.
 * A missing or malformed run blocks only itself. Never mix adjacent folds. */
export async function blockedRunUsage(
  db: Db,
  ids: readonly string[],
  check: () => void,
): Promise<ReadonlySet<string>> {
  const blocked = new Set<string>();
  for (let offset = 0; offset < ids.length; offset += OWNER_BATCH_SIZE) {
    const group = ids.slice(offset, offset + OWNER_BATCH_SIZE);
    const batch = new Map<string, Evidence>();
    for (const { id, status } of db
      .select({ id: runs.id, status: runs.status })
      .from(runs)
      .where(inArray(runs.id, group))
      .all()) {
      batch.set(id, {
        status,
        fold: new UsageCoverageFold(),
        outstanding: new Map(),
        terminal: false,
      });
    }
    for (const id of group) if (!batch.has(id)) blocked.add(id);
    await loadCharges(db, batch, blocked, check);
    await loadEvents(db, batch, blocked, check);
    for (const [id, state] of batch) {
      if (
        !state.terminal ||
        state.outstanding.size > 0 ||
        state.fold.retainedInvocations > 0 ||
        state.fold.snapshot().coverage.pendingInvocations > 0
      )
        blocked.add(id);
    }
  }
  return blocked;
}
