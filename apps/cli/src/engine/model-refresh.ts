import { incident } from '../diagnostics/source.js';
import { createHmac, randomBytes } from 'node:crypto';
import type {
  ModelCatalogLiveModel,
  ModelCatalogStore,
  ProviderRecord,
  ReplaceProviderModelsResult,
} from '@relavium/db';
import { byCodeUnit } from '@relavium/shared';
import {
  providerKind,
  type AbortSignalLike,
  type LlmInvocationOptions,
  type LlmProvider,
  type ModelListing,
  type BuiltInProviderId,
} from '@relavium/llm';

import { CliError } from '../process/cli-error.js';
import { joinAccountChecks } from '../providers/account-checks.js';
import { MAX_CONCURRENT_ACCOUNT_CHECKS } from '../providers/route-discovery.js';
import { keyHint, type ProviderKeySource } from './providers.js';

/**
 * The live model-catalog refresh orchestrator (workstream **2.5.G S5**, [ADR-0064](../../../../docs/decisions/0064-live-model-catalog.md)
 * §5). A **host service with injected deps** so desktop / VS Code reuse it later and `@relavium/llm` /
 * `@relavium/core` stay platform-free ([ADR-0038](../../../../docs/decisions/0038-agentrunner-llm-call-boundary.md)).
 * For each CONNECTED provider (a key resolves) it fetches the live model list over the S2 `listModels?` seam
 * (already bounded + abortable + secret-free). Registered native keychain checks publish in durable
 * start order. Environment and unversioned keychain results stay in this invocation.
 *
 * SECURITY (this is a key-reading, egressing surface):
 *  - A provider key is read ONLY via {@link ModelRefreshDeps.keyFor} per provider per call and handed straight
 *    to `listModels` — it is NEVER logged, persisted (the `model_catalog` holds no key), or placed in a
 *    {@link RefreshReport} / `--json` payload / error message. `listModels`'s failure is already key-redacted +
 *    cause-stripped by the seam's `boundedListModels`, so a failed provider surfaces only `error.message` (or a
 *    generic `'refresh failed'`), never `err.cause`.
 *  - Per-provider ISOLATION (`Promise.allSettled`): one provider's failure (bad key, network, drift throw, or
 *    an adapter with no `listModels`) NEVER fails the whole refresh — it is recorded as `status: 'failed'` /
 *    `'skipped-unsupported'` and the others still refresh (ADR-0064 §5/§8).
 *  - {@link ModelRefreshService.refreshInBackground} is fire-and-forget and swallows ALL errors so a rejection
 *    is never unhandled and never surfaces a stack; it sets no timer of its own (the seam owns the fetch bound).
 */

/** A provider's discovery/refresh outcome. `refreshed` updated its scoped list. `skipped-no-key` had no resolvable key
 *  (not an error); `skipped-unsupported` has no `listModels` (degrade to static); `failed` threw (isolated). */
export type RefreshProviderStatus =
  | 'refreshed'
  | 'superseded'
  | 'skipped-no-key'
  | 'skipped-unsupported'
  | 'failed';

/** One provider's line in a {@link RefreshReport} — key-free by construction (no key ever enters this shape). */
export interface RefreshProviderResult {
  readonly provider: string;
  readonly route?: string;
  readonly status: RefreshProviderStatus;
  /** When this native refresh committed, including an empty response. */
  readonly checkedAt?: number;
  /** Count checked without saving an inventory. */
  readonly invocationCount?: number;
  /** Live model ids newly added this refresh (present only on `refreshed`). */
  readonly added?: number;
  /** Live model ids that already existed and were refreshed in place (present only on `refreshed`). */
  readonly updated?: number;
  /** Previously-active live model ids soft-deactivated because they vanished from the list (present only on `refreshed`). */
  readonly deactivated?: number;
  /** A SECRET-FREE failure reason (the seam already redacts) — present only on `failed`. */
  readonly error?: string;
  /** A controlled recovery reason. Foreign provider errors are never used to choose a UI action. */
  readonly reason?:
    | 'connection-changed'
    | 'registration-changed'
    | 'unsupported-endpoint'
    | 'credential-refused';
}

/** The whole-refresh report: one {@link RefreshProviderResult} per considered provider, ordered by provider id. */
export interface RefreshReport {
  readonly providers: readonly RefreshProviderResult[];
}

/** Options common to {@link ModelRefreshService.refresh} / `refreshIfStale` / `refreshInBackground`. */
export interface RefreshOptions {
  /** Restrict the refresh to these provider ids (default: {@link ModelRefreshDeps.knownProviderIds}). */
  readonly providers?: readonly BuiltInProviderId[];
  /** Aborts each in-flight `listModels` request (threaded to the seam). */
  readonly signal?: AbortSignalLike;
}

/** The non-secret provider metadata the refresh needs to (re)register the `llm_providers` FK-target row. */
export interface RefreshProviderMeta {
  readonly displayName: string;
  readonly baseUrl: string;
}

type RefreshRegistration = Pick<
  ProviderRecord,
  'id' | 'baseUrl' | 'apiKeyKeychainRef' | 'nativeBindingRevision' | 'updatedAt'
>;

/** The narrow provider-store surface the refresh needs (an existing binding or a new FK target). */
export interface RefreshProviderStore {
  readonly upsert: (input: {
    readonly name: string;
    readonly displayName: string;
    readonly baseUrl: string;
  }) => { readonly id: string };
  readonly get: (name: string) => RefreshRegistration | undefined;
}

/** The narrow catalog-store surface the refresh needs (the S4 live-refresh write + the freshness read). The
 *  live-refresh returns its own atomic {@link ReplaceProviderModelsResult} tallies, so the orchestrator no longer
 *  needs a `listByProvider` before/after diff (which would double-count under a concurrent same-provider refresh). */
export interface RefreshCatalogStore extends Partial<
  Pick<
    ModelCatalogStore,
    'startKeychainDiscovery' | 'publishKeychainDiscovery' | 'keychainCheckedAt'
  >
> {
  readonly replaceProviderModels: (
    providerId: string,
    rows: ReadonlyArray<ModelCatalogLiveModel>,
    now: number,
  ) => ReplaceProviderModelsResult;
  readonly providerRefreshedAt: (providerId: string) => number | undefined;
}

export interface ModelRefreshDeps {
  /** Invoked only for an admitted blocking account listing. */
  readonly beforeListing?: () => void;
  readonly accountOwner?: object;
  /** Original invocation's transitive SDK/transport work; never part of catalog data. */
  readonly invocationOptions?: LlmInvocationOptions;
  /** Original long-lived session admission; recheck after discovery before any shared-database write. */
  readonly assertAdmitting?: () => void;
  /** Observe local clock/key/store faults before sibling discovery can hold the refresh result. */
  readonly onHostFailure?: (cause: unknown) => void;
  /** The keyless `@relavium/llm` adapter for a provider id (from the injected {@link ProviderResolver}). */
  readonly resolveProvider: (id: BuiltInProviderId) => LlmProvider | undefined;
  /** Resolve a provider's key (keychain → env → throw). Thrown ⇒ the provider is skipped (`skipped-no-key`). */
  readonly keyFor: (
    id: BuiltInProviderId,
    observeSource?: (source: ProviderKeySource['kind']) => void,
  ) => string;
  readonly providerStore: RefreshProviderStore;
  /** Holds the registration check and live-model replacement in one local write transaction. */
  readonly atomically: <T>(write: () => T) => T;
  /** The host adapter's pinned base, independent from newer registry reads. */
  readonly discoveryBaseUrl?: (id: BuiltInProviderId) => string;
  readonly catalogStore: RefreshCatalogStore;
  /** The provider ids to consider by default (production: `KNOWN_PROVIDER_IDS`). */
  readonly knownProviderIds: readonly BuiltInProviderId[];
  /** Non-secret display/base-URL metadata for the FK-target `llm_providers` row (production: `KNOWN_PROVIDERS`). */
  readonly knownProviders: Readonly<Record<BuiltInProviderId, RefreshProviderMeta>>;
  /** Injected clock — the `last_refreshed_at` stamp + the TTL comparison read from here (never `Date.now()`). */
  readonly now: () => number;
}

export interface ModelRefreshService {
  /** Force-refresh every connected provider (or `opts.providers`), with isolated discovery failures.
   *  Original-owner admission refusals reject rather than admitting more work after stop. The
   *  UNBOUNDED, user-initiated refresh (no TTL backoff) — this is what a one-shot CLI invocation must use
   *  (`relavium models` / `models refresh` do). */
  refresh(opts?: RefreshOptions): Promise<RefreshReport>;
  /**
   * Refresh only providers whose live cache is empty/never-refreshed or older than {@link TTL_MS}; `undefined`
   * when nothing was stale.
   *
   * @remarks The TTL backoff is bounded by an **IN-MEMORY, per-host-process** last-attempt map (plus the durable
   * per-provider `providerRefreshedAt` stamp for successful rows). It is correct ONLY within a **long-lived** host
   * process (the ADR-0064 §5c Home/picker background trigger), where the map persists across triggers so a failed/
   * empty provider is not re-egressed every trigger. In a **process-per-invocation** CLI the map starts empty every
   * run, so it provides ZERO cross-process bounding — a one-shot invocation must therefore use the unbounded
   * {@link refresh} instead (which `models`/`models refresh` do). A durable per-provider last-ATTEMPT stamp is the
   * named follow-up if per-process background bounding is ever required.
   */
  refreshIfStale(opts?: RefreshOptions): Promise<RefreshReport | undefined>;
  /**
   * Fire-and-forget non-blocking TTL refresh (ADR-0064 §5c). Swallows ALL errors; sets no timer of its own.
   *
   * @remarks HARD CONSTRAINT for S7 wiring: wire this ONLY into the **long-lived** Home process, NEVER a one-shot
   * CLI invocation. A fresh-process background refresh would (a) not back off — the {@link refreshIfStale}
   * last-attempt map is in-memory and starts empty each run — and (b) not exit promptly — the in-flight
   * `listModels` request (and its open socket) keeps the event loop alive past the command's logical end. The
   * one-shot commands already use the unbounded, awaited {@link refresh}; per-process background would need the
   * durable last-attempt stamp named on {@link refreshIfStale} first.
   */
  refreshInBackground(opts?: RefreshOptions): void;
}

/** The staleness TTL (ADR-0064 §5): a provider's live cache older than 24h (or empty) is refreshed. */
export const TTL_MS = 24 * 60 * 60 * 1000;

/** Map a seam {@link ModelListing} → the S4 store's live-model shape (discovery half only; no pricing/media). */
function toLiveModel(listing: ModelListing): ModelCatalogLiveModel {
  return {
    modelId: listing.id,
    // The store falls back to the model id on an empty display name — pass `''` when the provider gave none.
    displayName: listing.displayName ?? '',
    ...(listing.contextWindowTokens === undefined
      ? {}
      : { contextWindowTokens: listing.contextWindowTokens }),
    ...(listing.maxOutputTokens === undefined ? {} : { maxOutputTokens: listing.maxOutputTokens }),
  };
}

/**
 * A SECRET-FREE failure reason. The seam's `boundedListModels` already redacts the key AND strips the cause, so
 * its `error.message` is safe to surface; a non-Error / empty message degrades to a generic string. As
 * DEFENCE-IN-DEPTH — for a non-seam adapter, or a future direct throw that bypasses the seam's redaction — we
 * ALSO redact any literal occurrence of the known key from the surfaced message (mirroring
 * `validateProviderKey`'s `raw.split(key).join(keyHint(key))`), so even a raw adapter error that embeds the key
 * can never reach a {@link RefreshReport} / `--json` payload / a log. We NEVER read `err.cause` (it could carry a
 * nested field a verbose render might expose — the `validateProviderKey` rule).
 */
function secretFreeReason(err: unknown, key: string): string {
  const raw = err instanceof Error && err.message.trim() !== '' ? err.message : 'refresh failed';
  // An empty key can never occur (the resolver rejects `''`), but guard the `split('')`-garbles-everything footgun.
  return key === '' ? raw : raw.split(key).join(keyHint(key));
}

/** The larger of two optional epoch-ms stamps (`undefined` only when BOTH are absent). */
function maxDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

const CHANGED_CONNECTION =
  'Provider connection changed. Restart Relavium or rerun the command, then refresh models.';
const CHANGED_REGISTRATION = 'Provider registration changed. Refresh models again.';

function sameRegistration(
  before: RefreshRegistration | undefined,
  after: RefreshRegistration | undefined,
): boolean {
  return (
    before?.id === after?.id &&
    before?.baseUrl === after?.baseUrl &&
    before?.apiKeyKeychainRef === after?.apiKeyKeychainRef &&
    before?.nativeBindingRevision === after?.nativeBindingRevision &&
    before?.updatedAt === after?.updatedAt
  );
}

function registrationConflict(
  provider: BuiltInProviderId,
  before: RefreshRegistration | undefined,
  after: RefreshRegistration | undefined,
  pinnedBase: string,
  defaultBase: string,
): RefreshProviderResult | undefined {
  const currentBase = after?.baseUrl ?? defaultBase;
  // The published client stored official URLs verbatim, including the optional trailing slash.
  const isSameBase =
    pinnedBase === currentBase || (pinnedBase === defaultBase && currentBase === `${defaultBase}/`);
  if (!isSameBase) {
    if (currentBase !== defaultBase && providerKind(provider) !== 'openai-compatible') {
      return {
        provider,
        status: 'failed',
        error:
          'This client cannot discover models at the stored custom endpoint. Choose a compatible provider connection.',
        reason: 'unsupported-endpoint',
      };
    }
    return { provider, status: 'failed', error: CHANGED_CONNECTION, reason: 'connection-changed' };
  }
  if (!sameRegistration(before, after)) {
    return {
      provider,
      status: 'failed',
      error: CHANGED_REGISTRATION,
      reason: 'registration-changed',
    };
  }
  return undefined;
}

// Retained pickers can share one database handle. Only that owner may compare
// keychain observations. No credential-derived identifier is persisted.
const keychainObservations = new WeakMap<
  object,
  {
    salt: Uint8Array;
    published: Map<BuiltInProviderId, { registration: string; revision: number; identity: string }>;
  }
>();

/** Create the refresh orchestrator over its injected deps. Pure of platform I/O beyond the injected ports. */
export function createModelRefreshService(deps: ModelRefreshDeps): ModelRefreshService & {
  readNative: (
    id: BuiltInProviderId,
    registration: RefreshRegistration | undefined,
  ) =>
    | {
        readonly revision?: number;
        readonly generation: number;
        readonly local?: { readonly checkedAt: number; readonly ids: ReadonlySet<string> };
      }
    | undefined;
} {
  // In-service (NEVER persisted — FIX 3 / ADR-0064 §5c) last-ATTEMPT stamp per provider `refreshOne` actually
  // ran (ANY outcome: refreshed / failed / skipped-unsupported / empty). `catalogStore.providerRefreshedAt` is
  // `undefined` for a provider whose refresh FAILED (threw before any live row was written) or returned `[]`
  // (all live rows soft-deactivated), so deriving staleness from it ALONE would treat such a provider as
  // PERPETUALLY stale and re-egress on every background trigger — defeating the 24h TTL. Bounding on the last
  // attempt caps a failed/empty provider's background re-egress to once per TTL per process while PRESERVING the
  // successful-row freshness signal. Only `refreshIfStale`/`refreshInBackground` is bounded — an explicit
  // `refresh()` always attempts.
  type Source = ProviderKeySource['kind'];
  // Per-service comparison only. Keep neither credentials nor a reusable digest
  // in the cache. No comparison material reaches SQLite, a report or a view.
  const salt = randomBytes(32);
  const owner = deps.accountOwner ?? deps;
  const observations = keychainObservations.get(owner) ?? {
    salt: randomBytes(32),
    published: new Map<
      BuiltInProviderId,
      { registration: string; revision: number; identity: string }
    >(),
  };
  keychainObservations.set(owner, observations);
  const tag = (key: string, source: Source, registration: RefreshRegistration | undefined) =>
    createHmac('sha256', salt)
      .update(
        JSON.stringify([
          source,
          registration?.id,
          registration?.nativeBindingRevision,
          registration?.baseUrl,
        ]),
      )
      .update(key, 'utf16le')
      .digest('hex');
  const observedBinding = (
    id: BuiltInProviderId,
    registration: RefreshRegistration | undefined,
    revision: number | undefined,
    key: string,
    completed = false,
  ): boolean => {
    if (registration === undefined || revision === undefined) return false;
    const identity = createHmac('sha256', observations.salt).update(key, 'utf16le').digest('hex');
    const previous = observations.published.get(id);
    if (!completed && previous?.registration === registration.id && previous.revision === revision)
      return previous.identity === identity;
    observations.published.set(id, { registration: registration.id, revision, identity });
    return true;
  };
  const publishedRevision = (
    source: Source,
    id: BuiltInProviderId,
    registration: RefreshRegistration | undefined,
  ) =>
    source === 'keychain' &&
    registration?.apiKeyKeychainRef === id + ':default' &&
    (registration.nativeBindingRevision ?? 0) > 0
      ? registration.nativeBindingRevision
      : undefined;
  let localSequence = 0;
  const localLists = new Map<
    BuiltInProviderId,
    {
      readonly tag: string;
      readonly start: number;
      readonly checkedAt: number;
      readonly ids: ReadonlySet<string>;
    }
  >();
  interface Attempt {
    readonly at: number;
    readonly revision: number;
    readonly source: Source;
    readonly tag: string;
    registrationId: string | undefined;
    changed: boolean;
  }
  const lastAttempt = new Map<BuiltInProviderId, Attempt>();
  const readCredential = (id: BuiltInProviderId): { key: string; source: Source } => {
    let source: Source = 'injected';
    const key = deps.keyFor(id, (selected) => {
      source = selected;
    });
    return { key, source };
  };
  // Expose only an opaque, per-invocation ordinal to a rendered confirmation.
  // Key bytes and comparison material stay inside this service.
  const generations = new Map<BuiltInProviderId, { identity: string; generation: number }>();
  const readNative = (id: BuiltInProviderId, registration: RefreshRegistration | undefined) => {
    try {
      const { key, source } = readCredential(id);
      const revision = publishedRevision(source, id, registration);
      const identity = tag(key, source, registration);
      const previous = generations.get(id);
      const generation =
        previous?.identity === identity ? previous.generation : (previous?.generation ?? 0) + 1;
      generations.set(id, { identity, generation });
      if (revision !== undefined)
        return observedBinding(id, registration, revision, key)
          ? { revision, generation }
          : { generation };
      const local = localLists.get(id);
      if (local?.tag !== identity) return { generation };
      return { generation, local: { checkedAt: local.checkedAt, ids: local.ids } };
    } catch (cause) {
      if (cause instanceof CliError && cause.code === 'invalid_invocation') return undefined;
      throw cause;
    }
  };
  // A keychain write can succeed before its local registry write fails.
  // Re-sample precedence too. An environment fallback can have the same value.
  // Keep OS credential reads outside the SQLite writer transaction.
  const recheckCredential = (
    provider: BuiltInProviderId,
    key: string,
    attempt: Attempt,
  ): RefreshProviderResult | undefined => {
    try {
      const current = readCredential(provider);
      if (current.key === key && current.source === attempt.source) return undefined;
      attempt.changed = true;
      return {
        provider,
        status: 'failed',
        reason: 'connection-changed',
        error: CHANGED_CONNECTION,
      };
    } catch (cause) {
      if (cause instanceof CliError && cause.code === 'invalid_invocation') {
        attempt.changed = true;
        return { provider, status: 'skipped-no-key' };
      }
      deps.onHostFailure?.(cause);
      return { provider, status: 'failed', error: 'Could not recheck the provider connection.' };
    }
  };

  /** Refresh one already-selected provider; stopped admission rejects before any new attempt work. */
  const refreshOne = async (
    id: BuiltInProviderId,
    { key, source }: ReturnType<typeof readCredential>,
    registration: RefreshRegistration | undefined,
    signal: AbortSignalLike | undefined,
    waitedForBatch: boolean,
  ): Promise<RefreshProviderResult> => {
    deps.assertAdmitting?.();
    // Stamp the ATTEMPT before anything can throw — `refreshOne` runs only for a connected provider, and every
    // outcome (refreshed / failed / skipped-unsupported / empty) counts as an attempt for the TTL backoff (FIX 3).
    let attempt: Attempt;
    try {
      attempt = {
        at: deps.now(),
        source,
        tag: tag(key, source, registration),
        revision: registration?.nativeBindingRevision ?? 0,
        registrationId: registration?.id,
        changed: false,
      };
      lastAttempt.set(id, attempt);
    } catch (cause) {
      deps.onHostFailure?.(cause);
      throw cause;
    }
    try {
      deps.assertAdmitting?.();
      let adapter: LlmProvider | undefined;
      try {
        adapter = deps.resolveProvider(id);
      } catch (cause) {
        deps.onHostFailure?.(cause);
        throw cause;
      }
      deps.assertAdmitting?.();
      if (adapter?.listModels === undefined) {
        // No adapter, or an adapter without the optional list capability — degrade to static (ADR-0064 §1/§5).
        return { provider: id, status: 'skipped-unsupported' };
      }
      const meta = deps.knownProviders[id];
      let pinnedBase: string;
      try {
        pinnedBase = deps.discoveryBaseUrl?.(id) ?? registration?.baseUrl ?? meta.baseUrl;
        const current = deps.providerStore.get(id);
        const conflict = registrationConflict(id, registration, current, pinnedBase, meta.baseUrl);
        if (conflict !== undefined) return conflict;
      } catch (cause) {
        deps.onHostFailure?.(cause);
        throw cause;
      }
      deps.assertAdmitting?.();
      if (waitedForBatch) {
        const refusal = recheckCredential(id, key, attempt);
        if (refusal !== undefined) return refusal;
        deps.assertAdmitting?.();
      }
      const revision = publishedRevision(source, id, registration);
      observedBinding(id, registration, revision, key);
      let start = ++localSequence;
      if (revision !== undefined && registration !== undefined) {
        try {
          const allocated = deps.catalogStore.startKeychainDiscovery?.(registration.id, revision);
          if (allocated === undefined)
            return {
              provider: id,
              status: 'failed',
              reason: 'registration-changed',
              error: CHANGED_REGISTRATION,
            };
          start = allocated;
          deps.assertAdmitting?.();
        } catch (cause) {
          deps.onHostFailure?.(cause);
          throw cause;
        }
      }
      // The key reaches ONLY this call; the seam bounds + aborts + redacts it.
      let transferFailure: { readonly cause: unknown } | undefined;
      const invocationOptions = deps.invocationOptions;
      const ownedOptions: LlmInvocationOptions | undefined =
        invocationOptions === undefined
          ? undefined
          : {
              retainWork: (factory) => {
                try {
                  return invocationOptions.retainWork(factory);
                } catch (cause) {
                  transferFailure = { cause };
                  deps.onHostFailure?.(cause);
                  throw cause;
                }
              },
            };
      let listings: ModelListing[];
      deps.beforeListing?.();
      try {
        listings = await adapter.listModels(key, signal, ownedOptions);
      } catch (cause) {
        // A host-entry refusal is not a vendor diagnostic. Its original owner
        // observes it above; do not inspect or render the opaque throwable.
        if (transferFailure !== undefined && Object.is(cause, transferFailure.cause))
          return { provider: id, status: 'failed', error: 'refresh failed' };
        throw cause;
      }
      deps.assertAdmitting?.();

      const rows = listings.map(toLiveModel);
      if (signal?.aborted === true)
        return { provider: id, status: 'failed', error: 'Model refresh was cancelled.' };
      const refusal = recheckCredential(id, key, attempt);
      if (refusal !== undefined) return refusal;
      deps.assertAdmitting?.();
      try {
        // No registry bootstrap and no durable TTL for environment credentials
        // or legacy OS accounts lacking a locally published key revision.
        if (source !== 'injected' && revision === undefined) {
          const conflict = registrationConflict(
            id,
            registration,
            deps.providerStore.get(id),
            pinnedBase,
            meta.baseUrl,
          );
          if (conflict !== undefined) return conflict;
          const previous = localLists.get(id);
          if (previous !== undefined && previous.start > start)
            return { provider: id, status: 'superseded' };
          const ids = new Set(rows.map((row) => row.modelId));
          const checkedAt = deps.now();
          deps.assertAdmitting?.();
          localLists.set(id, { tag: attempt.tag, start, checkedAt, ids });
          return {
            provider: id,
            status: 'refreshed',
            checkedAt,
            invocationCount: ids.size,
          };
        }
        const result = deps.atomically<RefreshProviderResult>(() => {
          deps.assertAdmitting?.();
          if (signal?.aborted === true) {
            return { provider: id, status: 'failed', error: 'Model refresh was cancelled.' };
          }
          const current = deps.providerStore.get(id);
          const conflict = registrationConflict(
            id,
            registration,
            current,
            pinnedBase,
            meta.baseUrl,
          );
          if (conflict !== undefined) return conflict;
          // A registered connection owns its address and credentials. Only bootstrap the implicit
          // built-in row when none was present at discovery or at commit.
          const providerUuid =
            current?.id ??
            deps.providerStore.upsert({
              name: id,
              displayName: meta.displayName,
              baseUrl: meta.baseUrl,
            }).id;
          deps.assertAdmitting?.();
          const checkedAt = deps.now();
          const tally =
            revision === undefined
              ? deps.catalogStore.replaceProviderModels(providerUuid, rows, checkedAt)
              : deps.catalogStore.publishKeychainDiscovery?.(
                  providerUuid,
                  revision,
                  start,
                  rows,
                  checkedAt,
                );
          if (tally === undefined) return { provider: id, status: 'superseded' };
          attempt.registrationId = providerUuid;
          return { provider: id, status: 'refreshed', checkedAt, ...tally };
        });
        if (result.status === 'refreshed') observedBinding(id, registration, revision, key, true);
        return result;
      } catch (cause) {
        deps.onHostFailure?.(cause);
        throw cause;
      }
    } catch (err) {
      // Stopped owner admission is not a provider failure report.
      deps.assertAdmitting?.();
      return { provider: id, status: 'failed', error: secretFreeReason(err, key) };
    }
  };

  const join = joinAccountChecks<RefreshProviderResult>(deps.accountOwner ?? deps);
  const refresh = async (opts?: RefreshOptions): Promise<RefreshReport> => {
    deps.assertAdmitting?.();
    const candidates = [...new Set(opts?.providers ?? deps.knownProviderIds)];
    const signal = opts?.signal;
    const checkSignal = () => {
      if (signal instanceof AbortSignal) signal.throwIfAborted();
      if (signal?.aborted === true) throw new Error('The model check was stopped.');
    };
    checkSignal();

    // Partition: a provider whose key does NOT resolve is skipped (not an error); the rest are connected and run
    // in parallel with per-provider isolation.
    const results: RefreshProviderResult[] = [];
    const connected: {
      readonly id: BuiltInProviderId;
      readonly credential: ReturnType<typeof readCredential>;
      readonly registration: RefreshRegistration | undefined;
    }[] = [];
    for (const id of candidates) {
      deps.assertAdmitting?.();
      checkSignal();
      let registration: RefreshRegistration | undefined;
      try {
        registration = deps.providerStore.get(id);
      } catch (cause) {
        incident('storage_failed');
        deps.onHostFailure?.(cause);
        deps.assertAdmitting?.();
        results.push({
          provider: id,
          status: 'failed',
          error: 'Could not read the provider connection.',
        });
        continue;
      }
      deps.assertAdmitting?.();
      let credential: ReturnType<typeof readCredential>;
      try {
        credential = readCredential(id);
      } catch (cause) {
        deps.onHostFailure?.(cause);
        deps.assertAdmitting?.();
        results.push({ provider: id, status: 'skipped-no-key' });
        continue;
      }
      deps.assertAdmitting?.();
      connected.push({ id, credential, registration });
    }

    for (let offset = 0; offset < connected.length; offset += MAX_CONCURRENT_ACCOUNT_CHECKS) {
      checkSignal();
      deps.assertAdmitting?.();
      const batch = connected.slice(offset, offset + MAX_CONCURRENT_ACCOUNT_CHECKS);
      const settled = await Promise.allSettled(
        batch.map(({ id, credential, registration }) =>
          join(
            JSON.stringify([
              id,
              registration?.updatedAt,
              tag(credential.key, credential.source, registration),
            ]),
            signal,
            candidates.length === 1,
            async (active, waited) => {
              try {
                const result = await refreshOne(
                  id,
                  credential,
                  registration,
                  active,
                  waited || offset > 0,
                );
                if (
                  !active.aborted &&
                  result.status === 'failed' &&
                  result.reason !== 'connection-changed'
                )
                  incident('discovery_failed');
                return result;
              } catch (error) {
                if (!active.aborted) incident('discovery_failed');
                throw error;
              }
            },
          ),
        ),
      );
      deps.assertAdmitting?.();
      checkSignal();
      settled.forEach((outcome, index) => {
        const entry = batch[index];
        if (entry !== undefined)
          results.push(
            outcome.status === 'fulfilled'
              ? outcome.value
              : { provider: entry.id, status: 'failed', error: 'refresh failed' },
          );
      });
    }

    // Deterministic order regardless of settle timing (a stable report for the human table + the --json stream).
    results.sort((a, b) => byCodeUnit(a.provider, b.provider));
    return { providers: results };
  };

  const refreshIfStale = async (opts?: RefreshOptions): Promise<RefreshReport | undefined> => {
    deps.assertAdmitting?.();
    if (opts?.signal?.aborted === true) return undefined;
    const candidates = opts?.providers ?? deps.knownProviderIds;
    let now: number;
    try {
      now = deps.now();
    } catch (cause) {
      deps.onHostFailure?.(cause);
      throw cause;
    }
    const stale: BuiltInProviderId[] = [];
    let cacheFailure: { cause: unknown } | undefined;
    for (const id of candidates) {
      deps.assertAdmitting?.();
      // Only a CONNECTED provider can be refreshed — an unconnected one is never "stale" (nothing to fetch).
      let credential: ReturnType<typeof readCredential>;
      try {
        credential = readCredential(id);
      } catch (cause) {
        deps.onHostFailure?.(cause);
        deps.assertAdmitting?.();
        continue;
      }
      deps.assertAdmitting?.();
      try {
        const record = deps.providerStore.get(id);
        const { source, key } = credential;
        const revision = publishedRevision(source, id, record);
        const refreshedAt =
          record === undefined
            ? undefined
            : revision !== undefined
              ? observedBinding(id, record, revision, key)
                ? deps.catalogStore.keychainCheckedAt?.(record.id, revision)
                : undefined
              : source === 'injected'
                ? deps.catalogStore.providerRefreshedAt(record.id)
                : undefined;
        // Freshest of the successful-row stamp AND the last-attempt stamp: a provider that FAILED (no row written)
        // or returned `[]` (all live rows deactivated) has no `refreshedAt`, but IS bounded by its attempt stamp
        // (FIX 3 / ADR-0064 §5c) — so it is not re-egressed within the TTL despite `providerRefreshedAt` being
        // undefined. A never-attempted, never-refreshed provider stays stale (both undefined).
        const attempt = lastAttempt.get(id);
        const sameBinding =
          attempt?.source === source &&
          (source === 'injected' || attempt.tag === tag(key, source, record)) &&
          !attempt.changed &&
          attempt.revision === (record?.nativeBindingRevision ?? 0) &&
          attempt.registrationId === record?.id;
        const newest =
          attempt === undefined || sameBinding ? maxDefined(refreshedAt, attempt?.at) : undefined;
        if (newest === undefined || now - newest >= TTL_MS) {
          stale.push(id);
        }
      } catch (cause) {
        // A freshness read is optional. Never treat an unreadable binding
        // as permission to refresh or fail the owner's active session.
        if (!cacheFailure) incident('storage_failed');
        cacheFailure ??= { cause };
      }
    }
    if (stale.length === 0) {
      if (cacheFailure) throw cacheFailure.cause;
      return undefined;
    }
    return refresh({
      providers: stale,
      ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
    });
  };

  const refreshInBackground = (opts?: RefreshOptions): void => {
    // Fire-and-forget: the `.catch` swallows ALL errors so a rejection is never unhandled and never surfaces a
    // stack. We set NO timer here (the seam owns the per-request bound), so nothing of ours can keep a
    // short-lived CLI process alive; the caller (S7 picker/Home) governs process lifecycle.
    void refreshIfStale(opts).catch(() => {
      /* intentionally swallowed — a background refresh must stay silent and non-fatal */
    });
  };

  return { refresh, refreshIfStale, refreshInBackground, readNative };
}
