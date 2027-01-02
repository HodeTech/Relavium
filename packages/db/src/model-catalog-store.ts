import {
  RelaviumError,
  MEDIA_SURFACES,
  MODEL_CATALOG_SOURCES,
  type MediaSurface,
  type ModelCatalogSource,
} from '@relavium/shared';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import type { Db } from './client.js';
import { withBusyRetry } from './retry.js';
import {
  llmProviders,
  modelCatalog,
  nativeKeychainDiscovery,
  nativeKeychainModels,
  type ModelCatalogRow,
  type NewModelCatalogRow,
} from './schema.js';

/**
 * Model-catalog reader (workstream **2.S**, ADR-0045 §1 / ADR-0044 §2-3) — the host source for the two
 * media routing/validation projections: `AgentRunnerDeps.resolveMediaSurface` (generative-vs-chat routing) and
 * the `WorkflowModelCatalog` `CapabilityFlags` load-check. Until this lands the `model_catalog` table has **no
 * reader**, so every model routes inline and no generative model is reachable.
 *
 * `@relavium/db` depends only on `@relavium/shared`, never on `@relavium/llm` (the `CapabilityFlags` home) or
 * `@relavium/core`. So this store returns a **validated row record** + the pure `MediaSurface` routing; the
 * `CapabilityFlags` projection (which needs the `@relavium/llm` schema) is the **host's** job — the engine stays
 * portable (CLAUDE.md rule 5) and `db` stays vendor-SDK-free. Mirrors `provider-store.ts` (the mapper is the
 * single row↔domain + validation boundary; ids/timestamps are store-minted via injected deps).
 */

/**
 * One active `model_catalog` row, validated at the read boundary; the host projects it → `CapabilityFlags`.
 * This is a DELIBERATE projection of the two consumers — the D15 load-check (the capability flags + the parsed
 * `capabilities`) and the media-cost governor (the per-modality rates) — NOT a full row mirror: descriptive/
 * pricing columns the seam does not need (`displayName`, context/token sizes, text-token costs) are omitted by
 * design. Widen this only when a documented consumer needs the field.
 */
export interface ModelCatalogRecord {
  readonly modelId: string;
  readonly providerId: string;
  /** Media-output routing surface (validated against `MEDIA_SURFACES`; a malformed value degrades to `'chat'`). */
  readonly mediaSurface: MediaSurface;
  readonly supportsToolCalling: boolean;
  readonly supportsVision: boolean;
  readonly supportsStreaming: boolean;
  readonly supportsJsonMode: boolean;
  /** The parsed `capabilities` JSON object (validated to be a JSON object here; the host validates it against
   *  the `@relavium/llm` `CapabilityFlagsSchema`). */
  readonly capabilities: Record<string, unknown>;
  /** Per-modality media-output rates in integer µ¢; `null` ⇒ no metered rate ⇒ the modality is UNPRICED —
   *  counted, and refused under a strict cap (ADR-0089 §4). Not a price of zero; a stated `0` is that. */
  readonly mediaImageCostMicrocents: number | null;
  readonly mediaAudioCostMicrocents: number | null;
  readonly mediaVideoCostMicrocents: number | null;
}

/**
 * Fields a caller supplies to seed/replace a catalog row (the store mints id + timestamps + column defaults).
 * Intentionally scoped to what the generative acceptance fixture + an initial sync need; the remaining capability
 * flags (`supportsToolCalling`/`supportsStreaming`/`supportsJsonMode`) fall to their column defaults until a
 * provider-sync needs to set them, so they read back on {@link ModelCatalogRecord} but are not settable here yet.
 */
export interface ModelCatalogUpsert {
  readonly providerId: string;
  readonly modelId: string;
  /** OMITTED on update ⇒ PRESERVE the existing row's value (a pricing-only patch keeps the discovered name/limits,
   *  incl. a soft-deactivated row's); on a true INSERT ⇒ default (`displayName` → the model id, tokens → the `0`
   *  "unknown" sentinel). A full-row caller (the media fixture / a sync) always passes them, so it is unchanged. */
  readonly displayName?: string;
  readonly contextWindowTokens?: number;
  readonly maxOutputTokens?: number;
  readonly mediaSurface?: MediaSurface;
  readonly supportsVision?: boolean;
  readonly capabilities?: Record<string, unknown>;
  readonly mediaImageCostMicrocents?: number | null;
  readonly mediaAudioCostMicrocents?: number | null;
  readonly mediaVideoCostMicrocents?: number | null;
  /** USER-supplied TEXT-token pricing (2.5.G S10, ADR-0065 §1) — integer micro-cents per Mtok. Written under
   *  `source='user'` (a live refresh NEVER clobbers a user row, §1); OMITTED ⇒ the DB default `0`. */
  readonly inputCostPerMtokMicrocents?: number;
  readonly outputCostPerMtokMicrocents?: number;
  readonly cachedInputCostPerMtokMicrocents?: number;
  /** Did the USER state the cache rate (ADR-0071 §10)? Absent ⇒ preserve whatever the row already says. */
  readonly cachedInputStated?: boolean;
  /** The provenance discriminant ([ADR-0064] §4). OMITTED ⇒ `'static'` (a hardcoded seed), so every existing
   *  media-routing caller is unchanged; the live refresh writes `'live'`; user pricing writes `'user'`. */
  readonly source?: ModelCatalogSource;
  /** The epoch-ms this row was live-refreshed (ADR-0064 §5). OMITTED ⇒ `null` (a static/user or never-refreshed row). */
  readonly lastRefreshedAt?: number;
}

/**
 * The picker/refresh read view of a catalog row ([ADR-0064] §4/§5) — DISTINCT from the narrow media-routing
 * {@link ModelCatalogRecord}: this is the discovery/economics projection the `/models` picker and the
 * `models refresh` reporter consume (id + display + context/limits + the text-token cost columns + provenance
 * + freshness). A stored context/maxOutput of `0` is the NOT-NULL "unknown" sentinel and reads back as
 * `undefined` (ADR-0064 §3, matching `@relavium/llm`'s `ModelListing`, which omits an unknown limit). Cost
 * columns are integer µ¢ (never float); they are `0` for a `live` row (the static registry is the pricing
 * authority — ADR-0064 §6) and carry user pricing only on a `source='user'` row (ADR-0065).
 */
export interface ModelCatalogListing {
  readonly modelId: string;
  readonly providerId: string;
  readonly displayName: string;
  /** `undefined` when unknown (a stored `0` sentinel, ADR-0064 §3). */
  readonly contextWindowTokens?: number;
  /** `undefined` when unknown (a stored `0` sentinel, ADR-0064 §3). */
  readonly maxOutputTokens?: number;
  readonly inputCostPerMtokMicrocents: number;
  readonly outputCostPerMtokMicrocents: number;
  readonly cachedInputCostPerMtokMicrocents: number;
  /** `true` ⇒ the number above is the user's own; `false` ⇒ they never said, so a reader derives it (ADR-0071 §10). */
  readonly cachedInputStated: boolean;
  /**
   * `true` ⇒ the INPUT/OUTPUT rates above are the user's own, zero included; `false` ⇒ they never stated them,
   * so a reader must inherit the catalog's rather than read the `NOT NULL DEFAULT 0` columns as values
   * (migration 0016, [ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4).
   *
   * The sibling of {@link cachedInputStated}, and it exists for the same reason that one does. It became
   * load-bearing when a MEDIA-ONLY `models pricing` invocation became legal: without it, pricing an image rate
   * on a model the catalog prices for tokens writes `0`/`0`, the user row outranks the catalog, and every token
   * on that model bills at nothing — `CR-55`'s own defect, reintroduced by its remedy, on the bigger cost axis.
   */
  readonly tokenRatesStated: boolean;
  /**
   * Per-modality media-OUTPUT rates in integer µ¢ per billed unit — per image, per audio-second, per
   * video-second ([ADR-0089](../../../docs/decisions/0089-media-correctness-four-boundaries.md) §4).
   *
   * **`null` and `0` are different answers, and no `…Stated` flag is needed to tell them apart.** Unlike the
   * token columns (`NOT NULL DEFAULT 0`, which is why `cachedInputStated` exists), these are NULLABLE: `null`
   * is "nobody has priced this modality" and `0` is "it is free, and someone said so". A reader that collapses
   * them re-creates `CR-55` one layer down — a cap that cannot be enforced would look like a call that costs
   * nothing. They were on the ROW since 1.AF and never on this projection, which is why the cost path could
   * not see a rate even once one existed.
   */
  readonly mediaImageCostMicrocents: number | null;
  readonly mediaAudioCostMicrocents: number | null;
  readonly mediaVideoCostMicrocents: number | null;
  /** Live-discovered deprecation epoch-ms (ADR-0064 §7); `undefined` when none. */
  readonly deprecationDate?: number;
  /** Provenance, validated at the read boundary (a foreign value degrades to `'static'`). */
  readonly source: ModelCatalogSource;
  /** The last live-refresh epoch-ms; `undefined` for a static/user or never-refreshed row. */
  readonly lastRefreshedAt?: number;
  readonly isActive: boolean;
  /** Per-model PICKER visibility (ADR-0072 point 4) — a HARD filter above §6's "dim, never hide", orthogonal to
   *  `isActive`. `false` ⇒ the user hid this model from the picker; the host projection removes it entirely. */
  readonly visible: boolean;
}

/** One model to seed in a bulk live refresh ({@link ModelCatalogStore.replaceProviderModels}) — the discovery
 *  half only. An absent `contextWindowTokens`/`maxOutputTokens` stores as the `0` "unknown" sentinel; an empty
 *  `displayName` falls back to the model id. Pricing/media columns are NOT set by a live refresh (ADR-0064 §6). */
export interface ModelCatalogLiveModel {
  readonly modelId: string;
  readonly displayName: string;
  readonly contextWindowTokens?: number;
  readonly maxOutputTokens?: number;
}

/**
 * The row tallies a {@link ModelCatalogStore.replaceProviderModels} refresh applied, counted ATOMICALLY inside its
 * own transaction and returned to the caller ([ADR-0064] §5). Returning them here — rather than the host diffing a
 * before/after `listByProvider` snapshot — is what makes the counts correct under two CONCURRENT same-provider
 * refreshes: an external diff reads a stale `before` and can double-count the same rows, whereas these tallies are
 * observed from within the serialized write. Counts LIVE rows only (a non-`live` `static`/`user` row is skipped and
 * never contributes — the same provenance protection the write itself enforces). `added` = INSERTed live rows,
 * `updated` = existing live rows refreshed in place, `deactivated` = vanished live rows soft-deactivated.
 */
export interface ReplaceProviderModelsResult {
  readonly added: number;
  readonly updated: number;
  readonly deactivated: number;
}

export interface ModelCatalogStoreDeps {
  readonly uuid: () => string;
  readonly now: () => number;
}

export interface ModelCatalogStore {
  /** Allocate before egress. Only a current, published native keychain binding can publish. */
  startKeychainDiscovery: (providerId: string, revision: number) => number | undefined;
  publishKeychainDiscovery: (
    providerId: string,
    revision: number,
    start: number,
    rows: readonly ModelCatalogLiveModel[],
    now: number,
  ) => ReplaceProviderModelsResult | undefined;
  keychainCheckedAt: (providerId: string, revision: number) => number | undefined;
  /** Last completed check, including empty lists and positive IDs with independent pricing rows. */
  keychainInventories: (
    bindings: ReadonlyMap<string, number>,
  ) => ReadonlyMap<string, { readonly checkedAt: number; readonly ids: ReadonlySet<string> }>;
  /** Preserve pricing and seeds. Read only positive observations from the selected keychain bindings. */
  listForBindings: (bindings: ReadonlyMap<string, number>) => ModelCatalogListing[];
  /** The `AgentRunnerDeps.resolveMediaSurface` projection: a model's media-output surface, or `undefined` when
   *  the model is not in the catalog (the host then defaults to `'chat'` — the safe inline path, never generative). */
  resolveMediaSurface: (modelId: string, providerId?: string) => MediaSurface | undefined;
  /** The active catalog record for a model id (the host projects it → `CapabilityFlags` for the D15 load-check).
   *  THROWS a {@link ModelCatalogCapabilitiesError} on a corrupt `capabilities` row (non-object / non-JSON) —
   *  fail-closed; the host catches THAT type per-model (so one tampered row degrades that model, not the
   *  whole-catalog projection) while a genuine store/DB fault propagates. Unlike {@link resolveMediaSurface},
   *  which never parses `capabilities` and so stays usable for routing. */
  getByModelId: (modelId: string, providerId?: string) => ModelCatalogRecord | undefined;
  /**
   * The active catalog ROW ID — the `model_catalog.id` UUID that is the FK target of `session_messages.model_id`
   * and `agent_sessions.model_id` — for a model STRING, or `undefined` when the model is not cataloged. Uses the
   * SAME source-ranked authoritative-row selection as {@link getByModelId}. Lets a caller resolve a model string
   * (a bound model, or a failover-aware `cost:updated.model`) to the referential id a transcript row stores for
   * per-model cost attribution ([ADR-0059]), degrading to `undefined` → a NULL column (the "unknown" bucket) when
   * the model has not been discovered into the catalog yet.
   */
  catalogIdByModelId: (modelId: string) => string | undefined;
  /** Seed/replace a catalog row (by provider + model) — used by the generative acceptance fixture and a future
   *  provider-sync; the store mints the id + timestamps. */
  upsert: (input: ModelCatalogUpsert) => ModelCatalogRecord;
  /** Active, non-deleted rows for one provider, ordered deterministically (by model id) — the `/models` picker /
   *  `models refresh` view ([ADR-0064] §4). Returns the wide {@link ModelCatalogListing}, NOT the media record. */
  listByProvider: (providerId: string) => ModelCatalogListing[];
  /** Active, non-deleted rows across every provider, ordered by model id — the cross-provider `/models` catalog. */
  listAll: () => ModelCatalogListing[];
  /**
   * Retire a `source='user'` pricing row (ADR-0071 §5) — `relavium models pricing <model> --clear`.
   *
   * SOFT-deactivates (`is_active = 0`), like the live refresh does: `model_catalog.id` is an FK target from five
   * tables, so a hard DELETE would orphan history. The active-only readers stop seeing it, so the overlay drops the
   * price and the model falls back to the catalog's — which is exactly what "clear" means.
   *
   * Returns `false` when there was no active user row to clear (an honest no-op, never a lie).
   */
  clearUserPricing: (modelId: string, providerId: string) => boolean;
  /** Retry a complete registration check and live-list write as one immediate local transaction. */
  withRefreshWrite: <T>(write: () => T) => T;
  /**
   * Bulk live-upsert for one provider's discovered models ([ADR-0064] §5), in ONE transaction: each `rows` entry
   * is upserted as `source='live'` with `lastRefreshedAt=now` (reusing the existing (provider, model) row id so
   * the FK graph stays stable, reactivating a previously-deactivated live row); every currently-active
   * `source='live'` row of THIS provider whose model id is ABSENT from `rows` is SOFT-DEACTIVATED (`isActive=false`,
   * `deletedAt` untouched). `source='user'`/`source='static'` rows are NEVER touched (the ADR-0065 §1 "a refresh
   * never clobbers a user row" invariant + the media-routing seed's integrity), and nothing is ever hard-DELETED
   * (`model_catalog.id` is an FK target from SIX tables — `session_costs` joined them at ADR-0070).
   *
   * Returns the {@link ReplaceProviderModelsResult} tallies (added/updated/deactivated), counted ATOMICALLY inside
   * the transaction — so a concurrent same-provider refresh can never miscount (an external before/after diff would
   * read a stale `before`). Only LIVE rows are counted; a `static`/`user` row is provenance-skipped and excluded.
   */
  replaceProviderModels: (
    providerId: string,
    rows: ReadonlyArray<ModelCatalogLiveModel>,
    now: number,
  ) => ReplaceProviderModelsResult;
  /** The freshness read for the TTL ([ADR-0064] §5): the max `lastRefreshedAt` among a provider's active
   *  `source='live'` rows, or `undefined` when the provider has none. */
  providerRefreshedAt: (providerId: string) => number | undefined;
}

/**
 * Validate the stored `media_surface` against the closed `MEDIA_SURFACES` set. The column is `$type<MediaSurface>`
 * but carries no DB CHECK (a SQLite `ALTER ADD` limitation, schema.ts), so a tampered/foreign value must not be
 * trusted. A non-member degrades to `'chat'` — the SAFE inline surface — so a malformed value can never route a
 * node to the generative `generateMedia` path (fail-closed toward the lower-capability surface).
 */
function coerceMediaSurface(value: string): MediaSurface {
  return MEDIA_SURFACES.find((surface) => surface === value) ?? 'chat';
}

/**
 * Validate the stored `source` against the closed `MODEL_CATALOG_SOURCES` set. Like `media_surface`, the column
 * is `$type<ModelCatalogSource>` but carries no DB CHECK (a SQLite `ALTER ADD` limitation, schema.ts), so a
 * tampered/foreign value must not be trusted. A non-member degrades to `'static'` — the safe, lowest-provenance
 * default: a foreign value is never mistaken for authoritative `'live'` discovery or a `'user'` pricing override.
 * Mirrors {@link coerceMediaSurface} (fail-closed toward the safe default).
 */
function coerceModelCatalogSource(value: string): ModelCatalogSource {
  return MODEL_CATALOG_SOURCES.find((source) => source === value) ?? 'static';
}

/**
 * Map a stored context/maxOutput token count to the picker view: `0` is the NOT-NULL "unknown" sentinel
 * (ADR-0064 §3) and reads back as `undefined`, matching `@relavium/llm`'s `ModelListing` (which omits an
 * unknown limit rather than storing a `0`). A positive value passes through unchanged.
 */
function tokensOrUndefined(value: number): number | undefined {
  return value > 0 ? value : undefined;
}

/**
 * The wide picker/refresh projection ({@link ModelCatalogListing}) — DISTINCT from {@link fromRow} (the narrow
 * media-routing record). Validates `source` at the read boundary and applies the `0 ⇒ undefined` token
 * convention. Optional fields are OMITTED (never assigned `undefined`) under `exactOptionalPropertyTypes`.
 */
function toListing(row: ModelCatalogRow): ModelCatalogListing {
  const contextWindowTokens = tokensOrUndefined(row.contextWindowTokens);
  const maxOutputTokens = tokensOrUndefined(row.maxOutputTokens);
  return {
    modelId: row.modelId,
    providerId: row.providerId,
    displayName: row.displayName,
    ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    inputCostPerMtokMicrocents: row.inputCostPerMtokMicrocents,
    outputCostPerMtokMicrocents: row.outputCostPerMtokMicrocents,
    cachedInputCostPerMtokMicrocents: row.cachedInputCostPerMtokMicrocents,
    cachedInputStated: row.cachedInputStated,
    tokenRatesStated: row.tokenRatesStated,
    // Carried verbatim, `null` included — the projection must not decide what a missing rate means (ADR-0089 §4).
    mediaImageCostMicrocents: row.mediaImageCostMicrocents,
    mediaAudioCostMicrocents: row.mediaAudioCostMicrocents,
    mediaVideoCostMicrocents: row.mediaVideoCostMicrocents,
    ...(row.deprecationDate === null ? {} : { deprecationDate: row.deprecationDate }),
    source: coerceModelCatalogSource(row.source),
    ...(row.lastRefreshedAt === null ? {} : { lastRefreshedAt: row.lastRefreshedAt }),
    isActive: row.isActive,
    visible: row.visible,
  };
}

/**
 * A `model_catalog.capabilities` column that is not a JSON object — invalid JSON, or valid JSON that is `null` /
 * an array / a scalar. A typed DOMAIN fault (mirrors {@link MediaWriteError}/`MediaEgressError`), DISTINCT from an
 * infrastructure error (a closed/locked DB connection, an IO fault). The distinction matters to a caller that
 * isolates a single corrupt row: the host D15 capability projection swallows THIS to defer one model, but must
 * let a genuine store fault propagate. Names a reason only — never the column bytes.
 */
export class ModelCatalogCapabilitiesError extends RelaviumError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ModelCatalogCapabilitiesError';
  }
}

/**
 * Parse a stored `capabilities` JSON-text column into a JSON object — `unknown` + a runtime shape check at the
 * DB read boundary (no unsafe `as`; same `unknown` + runtime-shape-check boundary posture as `provider-store.ts`'s
 * `parseStringRecord`). UNLIKE that sibling (which still throws a bare TypeError / lets `JSON.parse`'s SyntaxError
 * escape), a corrupt/non-object value here aborts the read with a typed {@link ModelCatalogCapabilitiesError} —
 * so a caller can isolate a corrupt row from a genuine DB fault; the host then validates the object against
 * `CapabilityFlagsSchema`.
 */
function parseCapabilities(json: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new ModelCatalogCapabilitiesError('model_catalog.capabilities is not valid JSON', {
      cause: err,
    });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ModelCatalogCapabilitiesError('model_catalog.capabilities is not a JSON object');
  }
  return { ...parsed };
}

function fromRow(row: ModelCatalogRow): ModelCatalogRecord {
  return {
    modelId: row.modelId,
    providerId: row.providerId,
    mediaSurface: coerceMediaSurface(row.mediaSurface),
    supportsToolCalling: row.supportsToolCalling,
    supportsVision: row.supportsVision,
    supportsStreaming: row.supportsStreaming,
    supportsJsonMode: row.supportsJsonMode,
    capabilities: parseCapabilities(row.capabilities),
    mediaImageCostMicrocents: row.mediaImageCostMicrocents,
    mediaAudioCostMicrocents: row.mediaAudioCostMicrocents,
    mediaVideoCostMicrocents: row.mediaVideoCostMicrocents,
  };
}

/**
 * The `token_rates_stated` half of an upsert: supplying BOTH rates counts as stating them; otherwise the
 * column is left alone (which is what lets a media-only re-price preserve rates stated earlier).
 *
 * **The store DERIVES it and a caller cannot override it** — the guarantee `database-schema.md` states as
 * "the store derives it, no writer can forget". An `ModelCatalogUpsert.tokenRatesStated` field used to sit
 * beside the rates and win over this derivation, which made the guarantee false in two directions: setting
 * it true with no rates marked the DB's `0`/`0` as a deliberate free price, and setting it false with real
 * rates stored numbers every reader then discarded. No caller ever wrote it, so removing the field costs
 * nothing and makes the invariant structural rather than documented (ADR-0089 §4).
 */
function tokenRatesStatedPatch(input: ModelCatalogUpsert): { tokenRatesStated?: boolean } {
  const bothRates =
    input.inputCostPerMtokMicrocents !== undefined &&
    input.outputCostPerMtokMicrocents !== undefined;
  // Omitting both leaves the flag untouched, which is what makes a media-only re-price preserve token rates
  // the user stated earlier.
  return bothRates ? { tokenRatesStated: true } : {};
}

/** Wire a {@link ModelCatalogStore} over a `@relavium/db` connection. */
export function createModelCatalogStore(db: Db, deps: ModelCatalogStoreDeps): ModelCatalogStore {
  const currentBinding = (id: string, revision: number) =>
    Number.isSafeInteger(revision) &&
    revision > 0 &&
    db
      .select({ id: llmProviders.id })
      .from(llmProviders)
      .where(
        and(
          eq(llmProviders.id, id),
          eq(llmProviders.nativeBindingRevision, revision),
          eq(llmProviders.nativeBindingPending, false),
          isNull(llmProviders.deletedAt),
          eq(llmProviders.isActive, true),
          sql`${llmProviders.apiKeyKeychainRef} = ${llmProviders.name} || ':default'`,
        ),
      )
      .get() !== undefined;
  const order = nativeKeychainDiscovery;
  // Keep the statement local to this store. Execute inside the current
  // transaction on every lookup, including after rotation and rollback.
  const prepareBoundModels = () =>
    db
      .select({ row: modelCatalog, revision: order.bindingRevision, checked: order.checkedAt })
      .from(modelCatalog)
      .leftJoin(order, eq(order.providerId, modelCatalog.providerId))
      .where(and(eq(modelCatalog.isActive, true), isNull(modelCatalog.deletedAt)))
      .orderBy(asc(modelCatalog.modelId), asc(modelCatalog.id))
      .prepare();
  let bindingsQuery: ReturnType<typeof prepareBoundModels> | undefined;
  // The authoritative active, non-deleted row for a (non-unique-alone) model id — `model_catalog` is unique on
  // (provider, model), so a model offered by two providers yields more than one active row. A SOURCE-RANK
  // tiebreaker orders FIRST: a `source='live'` row (rank 1) always loses to a non-live `source='static'`/
  // `'user'` row (rank 0) for the same model id. For media/capability resolution the static/user row is
  // AUTHORITATIVE over live — so a `source='live'` chat row (media_surface default 'chat', e.g. a cross-provider
  // live-discovery hit) can never sort ahead of and silently shadow a `source='static'` generative media seed
  // (or a `source='user'` capability/pricing row) and disable `generateMedia()` routing. Within a rank,
  // `asc(createdAt)` with a stable `asc(id)` tiebreaker (the `run-history-store.ts` convention) keeps the
  // resolved row — hence the routing surface + capability record — deterministic across reads even when two
  // rows share a createdAt (two static rows stay rank 0 = 0 and fall through to createdAt/id, unchanged).
  const activeRow = (modelId: string, providerId?: string): ModelCatalogRow | undefined =>
    db
      .select()
      .from(modelCatalog)
      .where(
        and(
          eq(modelCatalog.modelId, modelId),
          providerId === undefined ? undefined : eq(modelCatalog.providerId, providerId),
          eq(modelCatalog.isActive, true),
          isNull(modelCatalog.deletedAt),
        ),
      )
      .orderBy(
        sql`CASE WHEN ${modelCatalog.source} = 'live' THEN 1 ELSE 0 END`,
        asc(modelCatalog.createdAt),
        asc(modelCatalog.id),
      )
      .get();

  const rowById = (id: string): ModelCatalogRow | undefined =>
    db.select().from(modelCatalog).where(eq(modelCatalog.id, id)).get();

  const getByModelId = (modelId: string, providerId?: string): ModelCatalogRecord | undefined => {
    const row = activeRow(modelId, providerId);
    return row === undefined ? undefined : fromRow(row);
  };

  // The `replaceProviderModels` write body, hoisted out of the `withBusyRetry(db.transaction(…))` nest so its
  // per-row loop/branches stay within the function-nesting budget (2.5.I close-out). Runs INSIDE one BEGIN
  // IMMEDIATE, and RETURNS the tallies so they are observed from within the serialized write (a concurrent
  // same-provider refresh can never miscount them; drizzle returns the callback value).
  const replaceProviderModelsTxn = (
    providerId: string,
    rows: ReadonlyArray<ModelCatalogLiveModel>,
    now: number,
  ): ReplaceProviderModelsResult => {
    // Only LIVE rows are tallied: `added` on a true INSERT, `updated` on an existing-live-row UPDATE (a non-live
    // `static`/`user` row hits the provenance `continue` below and is counted in NEITHER), `deactivated` from the
    // soft-deactivate UPDATE's `.changes` (its WHERE is already `source='live'`-scoped) — so the counts carry the
    // same LIVE-only intent the write enforces, with no separate source filter needed.
    let added = 0;
    let updated = 0;
    for (const input of rows) {
      const displayName = input.displayName.trim() === '' ? input.modelId : input.displayName;
      // `0` is the NOT-NULL "unknown" sentinel (ADR-0064 §3) — an absent live limit stores as 0.
      const contextWindowTokens = input.contextWindowTokens ?? 0;
      const maxOutputTokens = input.maxOutputTokens ?? 0;
      // Find the existing (provider, model) row (deletedAt IS NULL — the partial-unique scope), whether it is
      // active or soft-deactivated. Reuse its id so FK targets stay stable.
      const existing = db
        .select()
        .from(modelCatalog)
        .where(
          and(
            eq(modelCatalog.providerId, providerId),
            eq(modelCatalog.modelId, input.modelId),
            isNull(modelCatalog.deletedAt),
          ),
        )
        .get();
      // A RETIRED user override no longer protects anything, so a refresh may take the id back. Without
      // this, `clearUserPricing` left the row `source='user'` + inactive, the refresh skipped it as
      // non-live, and the model DISAPPEARED from every active-only reader permanently — a live model
      // deleted from the catalog by the act of un-pricing it. Only an INACTIVE `user` row qualifies:
      // `clearUserPricing` is the sole writer of that combination, and a `static` seed is never deactivated.
      const retiredOverride =
        existing !== undefined && existing.source === 'user' && !existing.isActive;
      if (existing !== undefined && existing.source !== 'live' && !retiredOverride) {
        // A `source='user'` (user pricing, ADR-0065 §1) or `source='static'` (a media-routing seed —
        // media_surface/capabilities/rates) row already represents this model. A live refresh must NEVER clobber
        // it (that would drop user pricing or regress media routing), so it is left UNTOUCHED and, being non-`live`,
        // is also never deactivated below. Counted in neither `added` nor `updated` (provenance-protected).
        continue;
      }
      if (existing === undefined) {
        const row: NewModelCatalogRow = {
          id: deps.uuid(),
          providerId,
          modelId: input.modelId,
          displayName,
          contextWindowTokens,
          maxOutputTokens,
          source: 'live',
          lastRefreshedAt: now,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        db.insert(modelCatalog).values(row).run();
        added += 1;
      } else {
        // Reactivate + refresh the existing live row in place (id/created_at/FK refs preserved); only the discovery
        // columns + provenance/freshness are written — pricing/media columns are left as-is.
        db.update(modelCatalog)
          .set({
            displayName,
            contextWindowTokens,
            maxOutputTokens,
            source: 'live',
            lastRefreshedAt: now,
            isActive: true,
            updatedAt: now,
          })
          .where(eq(modelCatalog.id, existing.id))
          .run();
        updated += 1;
      }
    }
    // Soft-deactivate the vanished live rows: every currently-active `source='live'` row of THIS provider whose
    // model id is absent from the new list. `isActive=false` with `deletedAt` untouched keeps the partial-unique
    // slot occupied so a reappearing model reuses the SAME row (reactivated above). NEVER a hard-DELETE (FK target
    // from SIX tables); NEVER touches `source='user'`/`source='static'` unless the override was retired.
    const incomingModelIds = rows.map((r) => r.modelId);
    const deactivateScope = and(
      eq(modelCatalog.providerId, providerId),
      eq(modelCatalog.isActive, true),
      eq(modelCatalog.source, 'live'),
      isNull(modelCatalog.deletedAt),
    );
    const deactivateResult = db
      .update(modelCatalog)
      .set({ isActive: false, updatedAt: now })
      // An empty new list deactivates ALL of the provider's live rows (no `notInArray([])` — its semantics vary;
      // the guard makes the "everything vanished" case explicit).
      .where(
        incomingModelIds.length === 0
          ? deactivateScope
          : and(deactivateScope, notInArray(modelCatalog.modelId, incomingModelIds)),
      )
      .run();
    // better-sqlite3's `RunResult.changes` = the rows the UPDATE matched (each flips isActive true→false, so every
    // matched row is genuinely modified) = the number of live rows soft-deactivated this refresh.
    return { added, updated, deactivated: deactivateResult.changes };
  };

  return {
    resolveMediaSurface: (modelId, providerId) => {
      const row = activeRow(modelId, providerId);
      return row === undefined ? undefined : coerceMediaSurface(row.mediaSurface);
    },

    getByModelId,

    // The authoritative active row's UUID (the FK target) for a model string, or `undefined` when uncataloged —
    // the same source-ranked selection `getByModelId` uses, projected to just the id (ADR-0059 attribution).
    catalogIdByModelId: (modelId) => activeRow(modelId)?.id,

    upsert: (input) => {
      const t = deps.now();
      // Read-then-write upsert under ONE IMMEDIATE transaction (the twin of provider `upsert`): a `models
      // pricing` write racing a concurrent `models refresh` (`replaceProviderModels`) on the same
      // (provider, model) must not straddle the read→write — BEGIN IMMEDIATE serializes them, avoiding both a
      // lost update and a UNIQUE(provider_id, model_id) crash from two concurrent INSERTs; `withBusyRetry`
      // waits out residual cross-process contention (ADR-0064 amendment note — DB write-path concurrency).
      return withBusyRetry(() =>
        db.transaction(
          () => {
            const existing = db
              .select()
              .from(modelCatalog)
              .where(
                and(
                  eq(modelCatalog.providerId, input.providerId),
                  eq(modelCatalog.modelId, input.modelId),
                  isNull(modelCatalog.deletedAt),
                ),
              )
              .get();
            const id = existing?.id ?? deps.uuid();
            const shared = {
              // Display name + token limits also follow the "never clobber an omitted field on update" invariant (2.5.G
              // S10): a pricing-only `models pricing` patch omits them, so they PRESERVE the existing row's values — incl.
              // a soft-deactivated live row the command's active-only read cannot see (else a re-price would silently zero
              // the discovered name/context). A true INSERT defaults `displayName` → the model id, tokens → the `0`
              // "unknown" sentinel; a full-row caller (media fixture / a sync) passes all three, so it is unchanged.
              displayName: input.displayName ?? existing?.displayName ?? input.modelId,
              contextWindowTokens: input.contextWindowTokens ?? existing?.contextWindowTokens ?? 0,
              maxOutputTokens: input.maxOutputTokens ?? existing?.maxOutputTokens ?? 0,
              // Media routing / capability columns follow the SAME "never clobber an omitted field on update" invariant
              // as the pricing + provenance columns below (2.5.G S10): a partial upsert — e.g. `models pricing` writing a
              // `source='user'` row over a model the live refresh discovered — must NOT reset a live/seed row's
              // `media_surface` back to `'chat'` (silently disabling generative routing) or blank its capabilities. On a
              // true INSERT (`existing` undefined) each still falls to its documented default, so every full-row caller
              // (the media fixture, a re-seed) is byte-for-byte unchanged (it always passes these).
              mediaSurface: input.mediaSurface ?? existing?.mediaSurface ?? 'chat',
              supportsVision: input.supportsVision ?? existing?.supportsVision ?? false,
              capabilities:
                input.capabilities !== undefined
                  ? JSON.stringify(input.capabilities)
                  : (existing?.capabilities ?? JSON.stringify({})),
              // The media cost fields are `number | null` (unlike the NOT-NULL text-token prices below): OMITTED
              // (`undefined`) preserves the existing row's value (the "never clobber" invariant), an explicit `null`
              // CLEARS it, and a number writes it — so a `!== undefined` check (not `??`, which would treat a clearing
              // `null` as an omission and preserve the old rate). A true INSERT (`existing` undefined) still defaults to
              // `null`.
              mediaImageCostMicrocents:
                input.mediaImageCostMicrocents !== undefined
                  ? input.mediaImageCostMicrocents
                  : (existing?.mediaImageCostMicrocents ?? null),
              mediaAudioCostMicrocents:
                input.mediaAudioCostMicrocents !== undefined
                  ? input.mediaAudioCostMicrocents
                  : (existing?.mediaAudioCostMicrocents ?? null),
              mediaVideoCostMicrocents:
                input.mediaVideoCostMicrocents !== undefined
                  ? input.mediaVideoCostMicrocents
                  : (existing?.mediaVideoCostMicrocents ?? null),
              // USER text-token pricing (2.5.G S10) — write the supplied prices, else PRESERVE the existing row's (an
              // update that omits them must not zero a hand-entered price), else the NOT-NULL default `0`.
              inputCostPerMtokMicrocents:
                input.inputCostPerMtokMicrocents ?? existing?.inputCostPerMtokMicrocents ?? 0,
              outputCostPerMtokMicrocents:
                input.outputCostPerMtokMicrocents ?? existing?.outputCostPerMtokMicrocents ?? 0,
              ...(input.cachedInputStated === undefined
                ? {}
                : { cachedInputStated: input.cachedInputStated }),
              // The rates and the FACT of stating them ride together, or neither does — and the store DERIVES the
              // fact rather than trusting a caller to remember it (ADR-0089 §4). Supplying both rates IS stating
              // them, so a caller that writes them and forgets the flag would otherwise leave a row whose real
              // numbers a reader discards in favour of the catalog's. An explicit value still wins, so a caller
              // with a reason can say otherwise. Omitting both leaves the flag alone, which is what makes a
              // media-only re-price preserve token rates the user stated earlier.
              ...tokenRatesStatedPatch(input),
              cachedInputCostPerMtokMicrocents:
                input.cachedInputCostPerMtokMicrocents ??
                existing?.cachedInputCostPerMtokMicrocents ??
                0,
              // Provenance + freshness (ADR-0064 §4/§5). On a true INSERT (`existing` undefined) these fall to
              // `'static'` / `null`, so every existing media-routing caller (which passes neither) writes a static,
              // never-refreshed row unchanged. On an UPDATE they PRESERVE the existing row's `source`/`lastRefreshedAt`
              // when the caller omits them — a caller that omits `source` (e.g. a future provider-sync patch) must
              // NEVER demote a live-refreshed row back to `'static'` or null its stamp (the "never clobber" invariant,
              // symmetric with `replaceProviderModels`).
              source: input.source ?? existing?.source ?? 'static',
              lastRefreshedAt: input.lastRefreshedAt ?? existing?.lastRefreshedAt ?? null,
              // An upsert (re)activates the row: keep `isActive` in lockstep with `activeRow`'s `isActive = true`
              // filter so a re-upserted, previously-deactivated row is reachable again and the returned record never
              // disagrees with a subsequent `getByModelId` (which filters inactive rows out).
              isActive: true,
              updatedAt: t,
            } satisfies Partial<NewModelCatalogRow>;
            if (existing === undefined) {
              const row: NewModelCatalogRow = {
                id,
                providerId: input.providerId,
                modelId: input.modelId,
                createdAt: t,
                ...shared,
              };
              db.insert(modelCatalog).values(row).run();
            } else {
              db.update(modelCatalog).set(shared).where(eq(modelCatalog.id, id)).run();
            }
            // Re-read by the exact id written (not by modelId — that would return the earliest row for a model id
            // offered by multiple providers, not necessarily the one just upserted).
            const row = rowById(id);
            if (row === undefined) {
              throw new Error(`model_catalog '${input.modelId}' not found after upsert`); // unreachable — just inserted/updated
            }
            return fromRow(row);
          },
          { behavior: 'immediate' },
        ),
      );
    },

    listByProvider: (providerId) =>
      db
        .select()
        .from(modelCatalog)
        .where(
          and(
            eq(modelCatalog.providerId, providerId),
            eq(modelCatalog.isActive, true),
            isNull(modelCatalog.deletedAt),
          ),
        )
        // Deterministic by model id, with `id` as a stable tiebreak (the `activeRow`/`run-history-store`
        // convention) so the picker order never flips between reads for two rows sharing a model id.
        .orderBy(asc(modelCatalog.modelId), asc(modelCatalog.id))
        .all()
        .map(toListing),

    listForBindings: (bindings) =>
      (bindingsQuery ??= prepareBoundModels())
        .all()
        .filter(
          ({ row, revision, checked }) =>
            row.source !== 'live' ||
            (checked !== null &&
              checked === row.lastRefreshedAt &&
              revision === bindings.get(row.providerId)),
        )
        .map(({ row }) => toListing(row)),

    listAll: () =>
      db
        .select()
        .from(modelCatalog)
        .where(and(eq(modelCatalog.isActive, true), isNull(modelCatalog.deletedAt)))
        .orderBy(asc(modelCatalog.modelId), asc(modelCatalog.id))
        .all()
        .map(toListing),

    clearUserPricing: (modelId, providerId) =>
      // `withBusyRetry` for residual cross-process contention, matching `upsert` / `replaceProviderModels`: a
      // `--clear` can race a concurrent `models refresh` on the same row and hit SQLITE_BUSY.
      withBusyRetry(() => {
        // SOFT-deactivate, never DELETE — `model_catalog.id` is an FK target from five tables, so removing the row
        // would orphan the history that references it. Deactivating is enough: every reader is active-only, so the
        // overlay stops carrying the price and the model falls back to the catalog's, which is what "clear" means.
        //
        // RESET the user pricing columns while deactivating (review M3): `upsert` looks the row up by
        // `(provider, model)` with `deletedAt IS NULL` — it ignores `isActive` — so a later partial re-price
        // (`--input`/`--output`, no `--cached`) REUSES this FK-stable row and PRESERVES any column it omits. Left
        // intact, a cleared `cachedInputCostPerMtokMicrocents`/`cachedInputStated` would resurrect as if the user
        // had just stated it, silently billing cache-read tokens at the cleared rate. Zeroing them here means a
        // reused row starts from a clean baseline, so an omitted cache rate derives from the catalog discount.
        const result = db
          .update(modelCatalog)
          .set({
            isActive: false,
            inputCostPerMtokMicrocents: 0,
            outputCostPerMtokMicrocents: 0,
            cachedInputCostPerMtokMicrocents: 0,
            cachedInputStated: false,
            // Reset with its rates, for the reason the comment above gives: a reused row must start from a clean
            // baseline, or a later media-only re-price would resurrect a cleared `0`/`0` AS IF the user had
            // stated it — billing every token on that model at nothing (ADR-0089 §4).
            tokenRatesStated: false,
            // The media rates reset for exactly the same reason, and they were missed when `W5` added them.
            // They are NULLABLE — null IS "unpriced" here, distinct from a stated `0` — so the clean baseline
            // is null, not zero. Without this, a cleared row that is later re-priced for TOKENS only would
            // resurrect the user's old image/audio/video rates as if they had just been stated, and bill
            // generation at a price the user had explicitly retired.
            mediaImageCostMicrocents: null,
            mediaAudioCostMicrocents: null,
            mediaVideoCostMicrocents: null,
            updatedAt: deps.now(),
          })
          .where(
            and(
              eq(modelCatalog.modelId, modelId),
              eq(modelCatalog.providerId, providerId),
              eq(modelCatalog.source, 'user'), // never touch a live/static row — those are not the user's to clear
              eq(modelCatalog.isActive, true),
              isNull(modelCatalog.deletedAt),
            ),
          )
          .run();
        return result.changes > 0;
      }),

    withRefreshWrite: (write) =>
      withBusyRetry(() => db.transaction(write, { behavior: 'immediate' })),

    startKeychainDiscovery: (providerId, revision) =>
      withBusyRetry(() =>
        db.transaction(
          () => {
            if (!currentBinding(providerId, revision)) return undefined;
            return db
              .insert(order)
              .values({ providerId, bindingRevision: revision, lastStarted: 1, lastComplete: 0 })
              .onConflictDoUpdate({
                target: order.providerId,
                set: { bindingRevision: revision, lastStarted: sql`${order.lastStarted} + 1` },
              })
              .returning({ start: order.lastStarted })
              .get().start;
          },
          { behavior: 'immediate' },
        ),
      ),

    publishKeychainDiscovery: (providerId, revision, start, rows, now) =>
      withBusyRetry(() =>
        db.transaction(
          () => {
            if (!Number.isSafeInteger(start) || start <= 0 || !currentBinding(providerId, revision))
              return undefined;
            const state = db.select().from(order).where(eq(order.providerId, providerId)).get();
            if (
              state?.bindingRevision !== revision ||
              start > state.lastStarted ||
              start <= state.lastComplete
            )
              return undefined;
            // An older successful list may still improve the inventory after a newer failure.
            // A newer completed list, including an empty one, always wins.
            const tally = replaceProviderModelsTxn(providerId, rows, now);
            // Live rows cannot replace operator prices. Keep the positive IDs separately
            // so a priced ID and an empty list survive reopening with the same binding.
            db.delete(nativeKeychainModels)
              .where(eq(nativeKeychainModels.providerId, providerId))
              .run();
            const ids = [...new Set(rows.map((row) => row.modelId))];
            for (let offset = 0; offset < ids.length; offset += 128) {
              db.insert(nativeKeychainModels)
                .values(ids.slice(offset, offset + 128).map((modelId) => ({ providerId, modelId })))
                .run();
            }
            db.update(order)
              .set({ lastComplete: start, checkedAt: now })
              .where(eq(order.providerId, providerId))
              .run();
            return tally;
          },
          { behavior: 'immediate' },
        ),
      ),

    keychainInventories: (bindings) => {
      const inventories = new Map<string, { checkedAt: number; ids: Set<string> }>();
      if (bindings.size === 0) return inventories;
      const rows = db
        .select({
          id: order.providerId,
          revision: order.bindingRevision,
          checkedAt: order.checkedAt,
          modelId: nativeKeychainModels.modelId,
        })
        .from(order)
        .leftJoin(nativeKeychainModels, eq(nativeKeychainModels.providerId, order.providerId))
        .where(inArray(order.providerId, [...bindings.keys()]))
        .all();
      for (const { id, revision, checkedAt, modelId } of rows) {
        if (checkedAt === null || bindings.get(id) !== revision) continue;
        const entry = inventories.get(id) ?? { checkedAt, ids: new Set<string>() };
        if (modelId !== null) entry.ids.add(modelId);
        inventories.set(id, entry);
      }
      return inventories;
    },

    keychainCheckedAt: (providerId, revision) =>
      db
        .select({ at: order.checkedAt })
        .from(order)
        .where(and(eq(order.providerId, providerId), eq(order.bindingRevision, revision)))
        .get()?.at ?? undefined,

    replaceProviderModels: (providerId, rows, now) =>
      // `BEGIN IMMEDIATE` — this reads existing rows then writes, so a DEFERRED begin would hit the read→write
      // lock-upgrade race — plus `withBusyRetry` for residual cross-process contention (ADR-0064 amendment note).
      // The body (hoisted above) RETURNS the tallies, observed from WITHIN the serialized write so a concurrent
      // same-provider refresh can never miscount them (drizzle's better-sqlite3 `transaction()` returns the value).
      withBusyRetry(() =>
        db.transaction(() => replaceProviderModelsTxn(providerId, rows, now), {
          behavior: 'immediate',
        }),
      ),

    providerRefreshedAt: (providerId) => {
      const row = db
        .select({ max: sql<number | null>`max(${modelCatalog.lastRefreshedAt})` })
        .from(modelCatalog)
        .where(
          and(
            eq(modelCatalog.providerId, providerId),
            eq(modelCatalog.isActive, true),
            eq(modelCatalog.source, 'live'),
            isNull(modelCatalog.deletedAt),
          ),
        )
        .get();
      // A bare aggregate returns one row; `max()` over no matching rows is NULL ⇒ undefined.
      const max = row?.max ?? null;
      return max === null ? undefined : max;
    },
  };
}
