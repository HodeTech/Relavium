import { createHash } from 'node:crypto';
import { uptime } from 'node:os';
import { gunzipSync } from 'node:zlib';

import {
  type createSignedCatalogStore,
  type SignedCatalogHead,
  type SignedCatalogReceipt,
} from '@relavium/db';
import { canonicalJson, isBuiltInLlmProviderId } from '@relavium/shared';
import { routePriceEconomicFacts } from '@relavium/shared/route-price-admission';
import {
  CatalogBundleV1Schema,
  catalogDeploymentId,
  type CatalogBundleV1,
  type CatalogRevocation,
} from '@relavium/shared/signed-catalog';

import { CatalogUpgradeRequiredError } from './catalog-version.js';
import { previewProviderRoute } from '../../providers/route-preview.js';

import {
  MAX_OFFLINE_BYTES,
  digest,
  positive,
  readBundle,
  type JsonRecord,
} from './catalog-bundle.js';
import {
  installedCatalogObjectStamp,
  readCatalogObject,
  stageCatalogObject,
  verifyInstalledCatalogObject,
} from './catalog-files.js';
import {
  manifestRetainsAuthority,
  openCatalogExchange,
  readCatalogEnvelope,
  readExchangeTransfer,
  readKeyChain,
  readManifest,
  verifyCatalogObject,
  type VerificationPolicy,
  type VerifiedCatalogManifest,
  type Watermark,
} from './catalog-verifier.js';
import { matchBundledSetup } from './setup-proposals.js';
import { CatalogWireError, wireCheck } from './wire-json.js';

type Store = ReturnType<typeof createSignedCatalogStore>;
type Snapshot = ReturnType<Store['snapshot']>;
type KeyChain = ReturnType<typeof readKeyChain>;

export interface CatalogInstallContext {
  readonly directory: string;
  readonly policy: Pick<VerificationPolicy, 'channel' | 'clientVersion' | 'publicRoots'> & {
    readonly setupOnly?: true;
  };
  readonly qualifiedSeedManifestSha256?: string;
  readonly store: Store;
  readonly now: () => number;
  readonly uptimeMs?: () => number;
  readonly signal: AbortSignal;
}

export const STRICT_CATALOG_AGE_MS = 90 * 86_400_000;

export const catalogUptimeMs = (): number => Math.floor(uptime() * 1000);

type CatalogTrustContext = Omit<CatalogInstallContext, 'store'> & {
  readonly store: Pick<Store, 'head' | 'snapshot'>;
};

function inconsistentClock(
  head: SignedCatalogHead,
  now: number,
  uptimeMs: number | undefined,
): boolean {
  if (now < head.observedAt) return true;
  if (uptimeMs === undefined || head.activeSha256 === null) return false;
  if (head.clockWallAt === null || head.clockUptimeMs === null || uptimeMs < head.clockUptimeMs)
    return true;
  // A short clock adjustment must never stand in for an observation day.
  return Math.abs(now - head.clockWallAt - (uptimeMs - head.clockUptimeMs)) > 30_000;
}

/** Trust/rollback watermarks can advance on an incomplete download. Price dwell cannot. */
function priorPriceObservation(head: SignedCatalogHead, now: number, uptimeMs: number): number {
  if (head.clockWallAt === null || head.clockUptimeMs === null) return head.observedAt;
  const elapsed = Math.max(0, uptimeMs - head.clockUptimeMs);
  const calibratedWallAt = head.clockWallAt + elapsed;
  return Math.min(head.observedAt, calibratedWallAt, now);
}

function knownWithdrawals(
  retained: readonly CatalogRevocation[],
  ...manifests: readonly (VerifiedCatalogManifest | undefined)[]
): readonly CatalogRevocation[] {
  wireCheck(retained.length <= 25_000, 'Catalog withdrawal history requires a new trust epoch');
  const scopes = new Map<string, CatalogRevocation>();
  for (const revocation of [
    ...retained,
    ...manifests.flatMap((manifest) => manifest?.revocations ?? []),
  ])
    scopes.set(canonicalJson([revocation.kind, revocation.id]), revocation);
  wireCheck(scopes.size <= 25_000, 'Catalog withdrawal history requires a new trust epoch');
  return [...scopes.values()];
}

// Preserve elapsed periods for the store's predecessor comparison. The
// store selects live intervals and never backdates an observation.
function installPrices(bundle: CatalogBundleV1, bootstrapQualified: boolean) {
  const definitions = new Map(bundle.providers.map((provider) => [provider.id, provider]));
  return bundle.prices.flatMap((price) => {
    const definition = definitions.get(price.provider);
    const route =
      definition === undefined ? undefined : previewProviderRoute(definition, price.route);
    if (route === undefined) return [];
    return [
      {
        price,
        routeKey: route.routeKey,
        meteredBuiltIn: isBuiltInLlmProviderId(price.provider),
        bootstrapQualified,
      },
    ];
  });
}

function storedWatermark(current: Snapshot): Watermark | undefined {
  const receipt = current.latest;
  const head = current.head;
  if (receipt === undefined || head === undefined) return undefined;
  return {
    channel: receipt.channel,
    epoch: receipt.epoch,
    sequence: receipt.sequence,
    manifestSha256: receipt.sha256,
    keySetVersion: head.keySetVersion,
    keySetSha256: head.keySetSha256,
  };
}

function withKnownState(ctx: CatalogInstallContext, prior: Snapshot): VerificationPolicy {
  const known = storedWatermark(prior);
  return {
    ...ctx.policy,
    now: ctx.now(),
    ...(known === undefined ? {} : { known }),
    ...(prior.head === undefined
      ? {}
      : { knownKeys: { version: prior.head.keySetVersion, sha256: prior.head.keySetSha256 } }),
  };
}

function storedEnvelopes(ctx: CatalogTrustContext, snapshot: Snapshot): readonly JsonRecord[] {
  return snapshot.keys.map(({ envelope }) =>
    readCatalogEnvelope(Buffer.from(envelope, 'utf8'), ctx.signal),
  );
}

function readStoredManifest(
  ctx: CatalogTrustContext,
  envelopes: readonly JsonRecord[],
  expected: SignedCatalogReceipt,
): VerifiedCatalogManifest {
  const policy = { ...ctx.policy, now: expected.admittedAt };
  const keys = readKeyChain(envelopes.slice(0, expected.signedAgainstVersion), policy);
  const manifest = readManifest(
    readCatalogEnvelope(Buffer.from(expected.envelope, 'utf8'), ctx.signal),
    keys,
    {
      ...policy,
      known: {
        channel: expected.channel,
        epoch: expected.epoch,
        sequence: expected.sequence,
        manifestSha256: expected.sha256,
        keySetVersion: keys.latest.version,
        keySetSha256: keys.latest.digest,
      },
    },
  );
  wireCheck(
    manifest.identity.manifestSha256 === expected.sha256 &&
      manifest.identity.epoch === expected.epoch &&
      manifest.identity.sequence === expected.sequence &&
      manifest.bundle.sha256 === expected.bundleSha256,
    'Stored manifest identity changed',
  );
  return manifest;
}

export async function installCatalogParts(
  ctx: CatalogInstallContext,
  parts: {
    readonly keySets: unknown;
    readonly manifest: () => Promise<
      | {
          readonly envelope: unknown;
          readonly validator?: { readonly etag: string | null; readonly checkedAt: number };
        }
      | undefined
    >;
    readonly download: (manifest: VerifiedCatalogManifest) => Promise<Uint8Array>;
  },
): Promise<Watermark> {
  const { store, signal } = ctx;
  const { channel } = ctx.policy;
  const previous = store.snapshot(channel);
  const policy = withKnownState(ctx, previous);
  signal.throwIfAborted();
  const keys = readKeyChain(parts.keySets, policy);
  signal.throwIfAborted();
  const anchor = store.acceptKeys(
    channel,
    [...keys.all.values()].map((key) => ({
      channel,
      version: key.version,
      sha256: key.digest,
      envelope: JSON.stringify(key.envelope),
    })),
    previous.head,
    policy.now,
  );
  const received = await parts.manifest();
  if (received === undefined) {
    wireCheck(
      previous.active !== undefined && previous.active.sha256 === previous.latest?.sha256,
      'A full catalog response is required',
    );
    const view = await readInstalledCatalog(ctx, previous.active.sha256);
    wireCheck(view?.canExecute === true, 'A full catalog response is required');
    if (!store.providerScopeRecorded(channel, view.manifest.identity.manifestSha256))
      store.backfillProviderScope(
        channel,
        anchor,
        view.manifest.identity.manifestSha256,
        view.bundle.providers.map(({ id }) => id),
      );
    return view.manifest.identity;
  }
  // Replay must verify this exact instant, even if the next clock read is outside the interval.
  const admittedAt = ctx.now();
  const manifest = readManifest(received.envelope, keys, { ...policy, now: admittedAt });
  signal.throwIfAborted();
  const admitted = store.acceptManifest(
    {
      channel,
      epoch: manifest.identity.epoch,
      sequence: manifest.identity.sequence,
      sha256: manifest.identity.manifestSha256,
      signedAgainstVersion: anchor.keySetVersion,
      envelope: JSON.stringify(manifest.envelope),
      bundleSha256: manifest.bundle.sha256,
      admittedAt,
    },
    anchor,
    received.validator,
    manifest.revocations,
  );
  const transfer = await parts.download(manifest);
  const payload = await verifyCatalogObject(transfer, manifest.bundle, manifest.identity, signal);
  // Discard raw Zod diagnostics at the host boundary.
  const bundle = CatalogBundleV1Schema.safeParse(payload);
  wireCheck(bundle.success, 'Catalog record validation failed');
  checkCatalogScope(ctx.policy, bundle.data);
  signal.throwIfAborted();
  await stageCatalogObject(ctx.directory, manifest.bundle.sha256, transfer, signal);
  signal.throwIfAborted();
  const now = ctx.now();
  wireCheck(
    now < manifest.expiresAt && now < keys.latest.expiresAt,
    'Catalog authority expired during installation',
  );
  const uptimeMs = ctx.uptimeMs?.();
  const clockFault = previous.head !== undefined && inconsistentClock(previous.head, now, uptimeMs);
  store.activate(
    channel,
    admitted,
    now,
    installPrices(
      bundle.data,
      ctx.qualifiedSeedManifestSha256 === manifest.identity.manifestSha256,
    ),
    uptimeMs === undefined
      ? undefined
      : {
          uptimeMs,
          ...(clockFault && previous.head !== undefined
            ? {
                previousObservedAt: priorPriceObservation(previous.head, now, uptimeMs),
                restartPriceDwell: true as const,
              }
            : {}),
        },
    bundle.data.providers.map(({ id }) => id),
  );
  return manifest.identity;
}

export function installOfflineCatalog(
  ctx: CatalogInstallContext,
  bytes: Uint8Array,
): Promise<Watermark> {
  const exchange = openCatalogExchange(bytes, ctx.signal);
  return installCatalogParts(ctx, {
    keySets: exchange.keySets,
    manifest: () => Promise.resolve({ envelope: exchange.manifest }),
    download: () => Promise.resolve(readExchangeTransfer(exchange.bundle)),
  });
}

function currentState(ctx: CatalogTrustContext, snapshot: Snapshot) {
  const head = snapshot.head;
  wireCheck(head !== undefined, 'No verified catalog trust');
  const envelopes = storedEnvelopes(ctx, snapshot);
  const now = Math.max(head.observedAt, ctx.now());
  const keys = readKeyChain(
    envelopes,
    {
      ...ctx.policy,
      now,
      knownKeys: { version: head.keySetVersion, sha256: head.keySetSha256 },
    },
    'retained',
  );
  wireCheck(keys.latest.version === head.keySetVersion, 'Stored catalog trust changed');
  return { head, envelopes, keys };
}

interface PreparedObject {
  readonly manifest: VerifiedCatalogManifest;
  readonly installedAt: number;
  retainedRoutes?: ReadonlySet<string>;
  proof?:
    | {
        readonly stamp: string;
        readonly routes: ReadonlySet<string>;
        readonly candidates: ReadonlySet<string>;
        readonly toolQualifications: ReadonlySet<string>;
        readonly providerDefinitions: CatalogBundleV1['providers'];
      }
    | undefined;
}

interface PreparedCatalogAuthority {
  readonly anchor: string;
  readonly revocations: readonly CatalogRevocation[];
  readonly active?: PreparedObject;
  readonly pinned?: PreparedObject;
}

const preparedByDirectory = new Map<string, PreparedCatalogAuthority>();

function executionAnchor(head: SignedCatalogHead): string {
  return canonicalJson([
    head.keySetVersion,
    head.keySetSha256,
    head.latestSha256,
    head.activeSha256,
    head.pinnedSha256,
  ]);
}

function prepareAuthority(ctx: CatalogTrustContext, snapshot: Snapshot): PreparedCatalogAuthority {
  const state = currentState(ctx, snapshot);
  const verified = new Map<string, VerifiedCatalogManifest>();
  const read = (receipt: SignedCatalogReceipt) => {
    const prior = verified.get(receipt.sha256);
    if (prior !== undefined) return prior;
    const manifest = readStoredManifest(ctx, state.envelopes, receipt);
    verified.set(receipt.sha256, manifest);
    return manifest;
  };
  const installed = (receipt: SignedCatalogReceipt | undefined) => {
    if (receipt?.installedAt == null) return undefined;
    const manifest = read(receipt);
    return manifestRetainsAuthority(manifest, state.keys)
      ? { manifest, installedAt: receipt.installedAt }
      : undefined;
  };
  const active = installed(snapshot.active);
  const pinned =
    snapshot.pinned?.sha256 === snapshot.active?.sha256 ? active : installed(snapshot.pinned);
  return {
    anchor: executionAnchor(state.head),
    revocations: knownWithdrawals(
      snapshot.withdrawals,
      snapshot.latest === undefined ? undefined : read(snapshot.latest),
      snapshot.active === undefined ? undefined : read(snapshot.active),
      snapshot.pinned === undefined ? undefined : read(snapshot.pinned),
    ),
    ...(active === undefined ? {} : { active }),
    ...(pinned === undefined ? {} : { pinned }),
  };
}

function routeFactKey(routeKey: string, deployment: string, priceSha256?: string) {
  return canonicalJson([routeKey, deployment, priceSha256 ?? null]);
}

function checkCatalogScope(policy: CatalogTrustContext['policy'], bundle: CatalogBundleV1) {
  wireCheck(!policy.setupOnly || bundle.prices.length === 0, 'Setup catalog cannot supply prices');
}

function decodeRetainedFacts(
  policy: CatalogTrustContext['policy'],
  transfer: Buffer,
  manifest: VerifiedCatalogManifest,
  signal: AbortSignal,
) {
  const descriptor = manifest.bundle;
  let bytes: Buffer;
  try {
    bytes =
      descriptor.compression === 'gzip'
        ? gunzipSync(transfer, { maxOutputLength: descriptor.expandedBytes })
        : transfer;
  } catch {
    throw new CatalogWireError('Retained catalog bundle could not be expanded');
  }
  wireCheck(bytes.length === descriptor.expandedBytes, 'Retained catalog length changed');
  const raw = readBundle(bytes, descriptor.expandedBytes, signal);
  const bundle = CatalogBundleV1Schema.safeParse(raw.value);
  wireCheck(
    bundle.success &&
      raw.identity.channel === manifest.identity.channel &&
      raw.identity.epoch === manifest.identity.epoch &&
      raw.identity.sequence === manifest.identity.sequence,
    'Retained catalog generation no longer verifies',
  );
  checkCatalogScope(policy, bundle.data);
  const routes = new Set<string>();
  for (const definition of bundle.data.providers) {
    for (const model of definition.models ?? []) {
      const route = model.route ?? 'default';
      const reviewed = previewProviderRoute(definition, route);
      if (reviewed !== undefined)
        routes.add(
          routeFactKey(reviewed.routeKey, catalogDeploymentId(definition.id, route, model.id)),
        );
    }
  }
  const candidates = new Set(
    installPrices(bundle.data, false).map(({ price, routeKey }) => {
      const digest = createHash('sha256')
        .update(routePriceEconomicFacts(price), 'utf8')
        .digest('hex');
      return routeFactKey(
        routeKey,
        catalogDeploymentId(price.provider, price.route, price.model),
        digest,
      );
    }),
  );
  const toolQualifications = new Set<string>();
  for (const evidence of bundle.data.evidence) {
    if (evidence.method !== 'contract' || !evidence.appliesTo.startsWith(evidence.provider + '/'))
      continue;
    const digest = createHash('sha256').update(evidence.appliesTo, 'utf8').digest('hex');
    if (evidence.id === 'tool-round-trip-' + digest) toolQualifications.add(evidence.appliesTo);
  }
  return {
    routes,
    candidates,
    toolQualifications,
    providerDefinitions: policy.setupOnly
      ? bundle.data.providers.map(matchBundledSetup)
      : bundle.data.providers,
  };
}

function availableObject(
  ctx: Pick<CatalogInstallContext, 'directory' | 'signal' | 'policy'>,
  object: PreparedObject | undefined,
  preparedOnly: boolean,
) {
  if (object === undefined) return undefined;
  const { manifest, installedAt } = object;
  const descriptor = manifest.bundle;
  try {
    const stamp = installedCatalogObjectStamp(ctx.directory, descriptor.sha256, descriptor.bytes);
    if (stamp !== object.proof?.stamp) {
      if (preparedOnly) return undefined;
      const verified = verifyInstalledCatalogObject(
        ctx.directory,
        descriptor.sha256,
        descriptor.bytes,
        ctx.signal,
      );
      object.proof = {
        stamp: verified.stamp,
        ...decodeRetainedFacts(ctx.policy, verified.bytes, manifest, ctx.signal),
      };
    }
    const { routes, candidates, providerDefinitions, toolQualifications } = object.proof;
    object.retainedRoutes = routes;
    return {
      manifest: manifest.identity,
      admittedAt: installedAt,
      providerDefinitions,
      hasToolQualification: (deployment: string) => toolQualifications.has(deployment),
      hasRoute: (routeKey: string, deployment: string) =>
        routes.has(routeFactKey(routeKey, deployment)),
      hasCandidate: (routeKey: string, deployment: string, sha256: string) =>
        candidates.has(routeFactKey(routeKey, deployment, sha256)),
    };
  } catch (error) {
    ctx.signal.throwIfAborted();
    object.proof = undefined;
    if (error instanceof CatalogWireError || (error instanceof Error && 'code' in error))
      return undefined;
    throw error;
  }
}

function readPreparedAuthority(ctx: CatalogTrustContext, preparedOnly: boolean) {
  ctx.signal.throwIfAborted();
  const current = ctx.store.head(ctx.policy.channel);
  if (current === undefined) return undefined;
  const key = canonicalJson([
    ctx.directory,
    ctx.policy.channel,
    ctx.policy.clientVersion,
    ctx.policy.publicRoots,
    ctx.policy.setupOnly === true,
  ]);
  let prepared = preparedByDirectory.get(key);
  if (prepared?.anchor !== executionAnchor(current)) {
    wireCheck(!preparedOnly, 'Catalog authority changed before dispatch');
    const snapshot = ctx.store.snapshot(ctx.policy.channel);
    prepared = prepareAuthority(ctx, snapshot);
    wireCheck(
      prepared.anchor === executionAnchor(current),
      'Catalog authority changed during preparation',
    );
    preparedByDirectory.delete(key);
    if (preparedByDirectory.size >= 8) {
      const oldest = preparedByDirectory.keys().next().value;
      if (oldest !== undefined) preparedByDirectory.delete(oldest);
    }
    preparedByDirectory.set(key, prepared);
  }
  return { current, prepared };
}

/** Signed withdrawals stay authoritative without a selected bundle or a valid wall clock. */
export function readCatalogWithdrawals(ctx: CatalogTrustContext) {
  return readPreparedAuthority(ctx, false)?.prepared.revocations ?? [];
}

/** A warm dispatch reads one small trust row and checks the immutable object's file identity. */
export function readCatalogExecutionAuthority(
  ctx: CatalogTrustContext & { readonly store: Pick<Store, 'providerScopeRecorded'> },
  preparedOnly = false,
) {
  const trust = readPreparedAuthority(ctx, preparedOnly);
  if (trust === undefined) return undefined;
  const { current, prepared } = trust;
  // A failed first download may already have advanced the key or manifest
  // watermark. Keep the local setup until installation, never past withdrawals.
  if (
    ctx.policy.setupOnly &&
    current.activeSha256 === null &&
    current.pinnedSha256 === null &&
    prepared.revocations.length === 0
  )
    return undefined;
  // Uptime continuity protects price dwell. Setup-only metadata carries no
  // price authority and survives reboots. Keep the wall-clock rollback check.
  const clockValid = !inconsistentClock(
    current,
    ctx.now(),
    ctx.policy.setupOnly ? undefined : ctx.uptimeMs?.(),
  );
  const active = clockValid ? availableObject(ctx, prepared.active, preparedOnly) : undefined;
  const selected =
    current.pinnedSha256 === null
      ? active
      : clockValid
        ? availableObject(ctx, prepared.pinned, preparedOnly)
        : undefined;
  const selectedDigest = current.pinnedSha256 ?? current.activeSha256;
  const executionBlocked = selectedDigest !== null && selected === undefined;
  const unknownProviderScope =
    executionBlocked && !ctx.store.providerScopeRecorded(ctx.policy.channel, selectedDigest);
  // A prior verified route can identify which connection depends on this catalog.
  // This information cannot admit a request or provide a price from unavailable bytes.
  const hasRetainedRoute = (routeKey: string, deployment: string) => {
    const key = routeFactKey(routeKey, deployment);
    return (
      prepared.active?.retainedRoutes?.has(key) === true ||
      prepared.pinned?.retainedRoutes?.has(key) === true
    );
  };
  return {
    useBundledSetup:
      ctx.policy.setupOnly === true && selectedDigest === null && current.activeSha256 === null,
    revocations: prepared.revocations,
    active,
    selected,
    executionBlocked,
    unknownProviderScope,
    hasRetainedRoute,
  };
}

async function readCurrentObject(
  ctx: CatalogInstallContext,
  receipt: SignedCatalogReceipt,
  catalog: { readonly envelopes: readonly JsonRecord[]; readonly keys: KeyChain },
) {
  wireCheck(receipt.installedAt !== null, 'Catalog generation is not installed');
  const manifest = readStoredManifest(ctx, catalog.envelopes, receipt);
  const transfer = await readCatalogObject(ctx.directory, manifest.bundle.sha256, ctx.signal);
  const raw = await verifyCatalogObject(transfer, manifest.bundle, manifest.identity, ctx.signal);
  const bundle = CatalogBundleV1Schema.safeParse(raw);
  wireCheck(bundle.success, 'Stored catalog data failed record validation');
  checkCatalogScope(ctx.policy, bundle.data);
  return {
    manifest,
    bundle: bundle.data,
    transfer,
    installedAt: receipt.installedAt,
    canExecute: manifestRetainsAuthority(manifest, catalog.keys),
  };
}

function recoveryLimits(keys: KeyChain, accepted: Watermark | undefined) {
  const { epoch, minSequence } = keys.latest;
  return {
    trustEpoch: epoch,
    minSequence,
    minimumImportSequence:
      accepted?.epoch === epoch ? Math.max(minSequence, accepted.sequence) : minSequence,
  };
}

/** Diagnostics only. A newer reader already committed this receipt. Verify the retained
 * key chain, but never reinterpret an incompatible manifest or grant it authority. */
export function readIncompatibleCatalogReceipt(ctx: CatalogInstallContext) {
  const snapshot = ctx.store.snapshot(ctx.policy.channel);
  const { head, keys } = currentState(ctx, snapshot);
  const accepted = storedWatermark(snapshot);
  wireCheck(
    accepted !== undefined && accepted.manifestSha256 === head.latestSha256,
    'Missing accepted catalog receipt',
  );
  return {
    ...recoveryLimits(keys, accepted),
    acceptedEpoch: positive(accepted.epoch),
    acceptedSequence: positive(accepted.sequence),
    keySetVersion: keys.latest.version,
    latestManifestSha256: digest(accepted.manifestSha256),
    activeManifestSha256: head.activeSha256 === null ? null : digest(head.activeSha256),
    pinnedManifestSha256: head.pinnedSha256 === null ? null : digest(head.pinnedSha256),
    downloadPending: snapshot.latest?.installedAt === null,
    withdrawals: knownWithdrawals(snapshot.withdrawals).length,
  };
}

function recoveryState(
  keys: KeyChain,
  head: SignedCatalogHead,
  latest: VerifiedCatalogManifest | undefined,
) {
  return {
    ...recoveryLimits(keys, latest?.identity),
    downloadPending:
      latest !== undefined &&
      latest.identity.manifestSha256 !== head.activeSha256 &&
      manifestRetainsAuthority(latest, keys),
  };
}

/** A first download or a repair can fail before there is any readable selected object. */
export function readCatalogRecovery(ctx: CatalogInstallContext) {
  const snapshot = ctx.store.snapshot(ctx.policy.channel);
  if (snapshot.head === undefined) return undefined;
  const { head, keys, envelopes } = currentState(ctx, snapshot);
  const latest =
    snapshot.latest === undefined ? undefined : readStoredManifest(ctx, envelopes, snapshot.latest);
  return {
    head,
    recovery: recoveryState(keys, head, latest),
    withdrawals: knownWithdrawals(snapshot.withdrawals, latest).length,
  };
}

export async function readInstalledCatalog(ctx: CatalogInstallContext, selected?: string) {
  const snapshot = ctx.store.snapshot(ctx.policy.channel);
  const receipt =
    selected === undefined
      ? (snapshot.pinned ?? snapshot.active)
      : ctx.store.generation(ctx.policy.channel, selected);
  if (receipt === undefined) return undefined;
  const catalog = currentState(ctx, snapshot);
  const view = await readCurrentObject(ctx, receipt, catalog);
  const newest =
    snapshot.latest === undefined
      ? undefined
      : readStoredManifest(ctx, catalog.envelopes, snapshot.latest);
  // A diff of a named object must also include withdrawals from a distinct
  // active generation and pin, including receipts predating the retained index.
  const related = (other: SignedCatalogReceipt | undefined) => {
    if (
      other === undefined ||
      other.sha256 === receipt.sha256 ||
      other.sha256 === snapshot.latest?.sha256
    )
      return undefined;
    try {
      return readStoredManifest(ctx, catalog.envelopes, other);
    } catch (error) {
      // An older reader can inspect a compatible repair by digest. It must
      // never interpret an incompatible pin or default to the repair.
      if (selected !== undefined && error instanceof CatalogUpgradeRequiredError) return undefined;
      throw error;
    }
  };
  const revocations = knownWithdrawals(
    snapshot.withdrawals,
    newest,
    view.manifest,
    related(snapshot.active),
    snapshot.pinned?.sha256 === snapshot.active?.sha256 ? undefined : related(snapshot.pinned),
  );
  return {
    ...view,
    revocations,
    pinned: snapshot.pinned?.sha256 === receipt.sha256,
    clockRewound: inconsistentClock(
      catalog.head,
      ctx.now(),
      ctx.policy.setupOnly ? undefined : ctx.uptimeMs?.(),
    ),
    anchor: catalog.head,
    admittedAt: receipt.admittedAt,
    recovery: recoveryState(catalog.keys, catalog.head, newest),
    keySets: catalog.envelopes,
  };
}

export class CatalogExportWithdrawalError extends CatalogWireError {
  constructor() {
    super('The selected manifest omits a known withdrawal');
  }
}

export async function exportInstalledCatalog(ctx: CatalogInstallContext): Promise<Buffer> {
  const view = await readInstalledCatalog(ctx);
  wireCheck(view !== undefined && view.canExecute, 'No authorized signed catalog to export');
  const current = ctx.store.head(ctx.policy.channel);
  wireCheck(
    current !== undefined && executionAnchor(current) === executionAnchor(view.anchor),
    'Catalog authority changed during export',
  );
  // A recipient has no copy of our withdrawal history. The original signed
  // manifest must carry every known scope. Both sets are unique and the
  // retained union includes the selected manifest's own scopes.
  if (view.revocations.length !== view.manifest.revocations.length)
    throw new CatalogExportWithdrawalError();
  // Historical authority can keep a local view readable after its network
  // expiry. A portable exchange must also pass fresh bootstrap admission.
  const now = ctx.now();
  const policy = { ...ctx.policy, now };
  const keys = readKeyChain(view.keySets, policy);
  readManifest(view.manifest.envelope, keys, policy);

  const bytes = Buffer.from(
    JSON.stringify({
      schemaVersion: 1,
      manifest: view.manifest.envelope,
      keySets: view.keySets,
      bundle: Buffer.from(view.transfer).toString('base64'),
    }),
    'utf8',
  );
  wireCheck(bytes.length <= MAX_OFFLINE_BYTES, 'Offline catalog exchange exceeds its byte limit');
  return bytes;
}

export async function pinInstalledCatalog(
  ctx: CatalogInstallContext,
  digest: string,
): Promise<void> {
  const view = await readInstalledCatalog(ctx, digest);
  wireCheck(view?.canExecute === true, 'Catalog generation no longer has execution authority');
  ctx.signal.throwIfAborted();
  ctx.store.pin(
    ctx.policy.channel,
    digest,
    view.anchor,
    view.bundle.providers.map(({ id }) => id),
  );
}
