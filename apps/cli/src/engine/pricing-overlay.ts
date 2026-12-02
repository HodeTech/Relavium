import { closeQuietly } from '../process/close-quietly.js';
import type { CliIo } from '../process/io.js';
import type { CliInvocation } from '../process/invocation.js';
import { withSynchronousResource } from '../process/synchronous-resource.js';
import { toUserFacing } from '../process/errors.js';
import { randomUUID } from 'node:crypto';

import {
  createModelCatalogStore,
  createModelMetadataStore,
  createProviderStore,
  type Db,
} from '@relavium/db';
import type { PricingOverlay, ProviderId } from '@relavium/llm';
import type { AgentDefinition } from '@relavium/core';

import { openLocalDb } from '../db/open.js';
import { installCatalogFromDb, syncCatalogFromDb } from './catalog-metadata.js';
import { buildUserPricing } from './model-catalog-view.js';

/**
 * The host loader for the ADR-0065 §2 USER-pricing overlay (workstream **2.5.G S10**) — the `ReadonlyMap<modelId,
 * ModelPricing>` every cost-enforcing surface injects into its budget governor + realized `CostTracker` so a model
 * with no static price, once user-priced, is enforced by `max_cost_microcents` (the cost-cap gap ADR-0064 §6 left
 * open). It is the DB-facing counterpart of the pure {@link buildUserPricing}: it projects the `model_catalog`
 * `source='user'` rows (translating each internal provider UUID → its slug) into the one overlay that serves both
 * the pre-egress estimate and the realized fold. The USER tier OUTRANKS the catalog (ADR-0071 §1); what it may not
 * do is override it SILENTLY, which is why `models pricing` names the catalog price it replaces.
 *
 * Living in the host (not `@relavium/core`/`@relavium/llm`) is what keeps the engine platform-free: the engine
 * receives a plain injected map, exactly like `keyFor`, and never imports `@relavium/db`.
 */

/** Fresh store deps for a transient read — a self-generated UUID source + wall clock (no row is written here). */
const readStoreDeps = { uuid: () => randomUUID(), now: () => Date.now() } as const;

type SessionPricingBinding = Pick<AgentDefinition, 'model' | 'provider' | 'fallback_chain'>;

/** A model-keyed accounting event identifies a provider only when the bound ID has one route. */
export function providerForBoundModel(binding: SessionPricingBinding): ProviderId | undefined {
  return binding.fallback_chain?.some(
    (fallback) => fallback.model === binding.model && fallback.provider !== binding.provider,
  ) === true
    ? undefined
    : binding.provider;
}

/** A live model id can belong to several providers. Keep an authored price on its original route. */
export function sessionAgentPricing(
  binding: SessionPricingBinding,
  prices: PricingOverlay | undefined,
): PricingOverlay | undefined {
  if (prices === undefined) return undefined;
  const provider = providerForBoundModel(binding);
  const price = prices.get(binding.model);
  if (provider === undefined || price === undefined || price.provider === provider) return prices;
  const scoped = new Map(prices);
  scoped.delete(binding.model);
  return scoped;
}

/**
 * Build the overlay over an ALREADY-OPEN local db — the caller owns the db lifecycle (the Home + the run path both
 * already hold a `history.db` handle for the session/run store). Reads a fresh `listAll()` snapshot so a mid-session
 * `models pricing` write is reflected on the next build. Never writes; never throws on data (a non-`user` or
 * non-enum-provider row is skipped by {@link buildUserPricing}).
 */
export function buildUserPricingOverlay(db: Db): PricingOverlay {
  const catalogStore = createModelCatalogStore(db, readStoreDeps);
  const providerStore = createProviderStore(db, readStoreDeps);
  // Eager (not the lazy-memoized dispatch resolver): there is no refresh-then-render window here — the map is built
  // and consumed in one breath, so a plain snapshot of the current provider rows is correct.
  const slugByUuid = new Map(providerStore.list().map((p): [string, string] => [p.id, p.name]));
  return buildUserPricing({
    rows: catalogStore.listAll(),
    providerSlug: (uuid) => slugByUuid.get(uuid) ?? uuid,
  });
}

/**
 * The NON-FATAL variant of {@link buildUserPricingOverlay} for a surface that ALREADY holds an open db (`run`,
 * `gate`, `chat-resume`, and the `/clear` rebuild): a READ fault (a corrupt provider/catalog row — e.g.
 * `providerStore.list()` throwing on a tampered `default_headers`) degrades to an EMPTY overlay rather than
 * propagating, so the overlay is never the thing that fails an otherwise-valid run/resume. It mirrors the same
 * best-effort contract {@link loadUserPricingOverlay} gives the transient-open surfaces — the caller's own store /
 * run path is the authoritative fault report. Returns a non-`undefined` empty map (the db is already open here, so
 * there is no open-fault case to signal).
 */
export function readUserPricingOverlay(db: Db): PricingOverlay {
  // A priced surface: this is where the resolved command is known to price, so it is the M4-safe place to make the
  // DB the catalog's authoritative backing (ADR-0072 point 7) — seed the shipped rows (SHA-gated) and install the
  // long-tail overlay from the DB, superseding the boot file-cache overlay. Best-effort: a DB fault leaves the
  // snapshot floor answering. `--help`/`--version` never reach here, so they never open the DB for the catalog.
  syncCatalogFromDb(db, readStoreDeps.now);
  return readPricingRows(db);
}

/** Read current quote prices before approval preparation, without seeding or writing durable rows. */
export function readBudgetPricingOverlay(db: Db): PricingOverlay {
  try {
    // Install existing refreshed prices in memory, using the same admission policy as the final read.
    // Shipped rows are unnecessary here: the immutable catalog already supplies their prices.
    installCatalogFromDb(createModelMetadataStore(db, readStoreDeps));
  } catch {
    // Keep the existing catalog floor, exactly as the later best-effort synchronization does.
  }
  return readPricingRows(db);
}

function readPricingRows(db: Db): PricingOverlay {
  try {
    return buildUserPricingOverlay(db);
  } catch {
    return new Map();
  }
}

/**
 * Load the overlay via a SELF-CONTAINED transient open→read→close, for a surface with no db handle of its own yet
 * (`relavium chat`, one-shot `agent run`). A classified operational storage refusal yields `undefined`;
 * an unknown acquisition or failed native cleanup remains an infrastructure failure. The authoritative
 * store reports its own operational refusal. The
 * transient handle closes before the surface opens its real store — sequential opens of the one SQLite file.
 */
export function loadUserPricingOverlay(
  homeDir: string,
  io: Pick<CliIo, 'writeErr' | 'writeErrAcknowledged'>,
  invocation?: CliInvocation,
): PricingOverlay | undefined {
  return withSynchronousResource(
    invocation,
    (captureClose) => {
      let opened: { db: Db; close: () => void };
      try {
        opened = openLocalDb(homeDir, undefined, captureClose, { io, invocation });
      } catch (cause) {
        // An optional cache cannot launder partial construction or a failed native close into success.
        if (toUserFacing(cause).code !== 'storage_unavailable') throw cause;
        return { db: undefined, close: () => undefined };
      }
      return {
        db: opened.db,
        close: () =>
          invocation === undefined
            ? closeQuietly(io, 'history database', () => opened.close())
            : opened.close(),
      };
    },
    ({ db }) => {
      if (db === undefined) return undefined;
      try {
        syncCatalogFromDb(db, readStoreDeps.now);
        return buildUserPricingOverlay(db);
      } catch {
        return undefined;
      }
    },
  );
}
