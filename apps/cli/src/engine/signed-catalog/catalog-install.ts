import { createHash } from 'node:crypto';

import { type createSignedCatalogStore, type SignedCatalogReceipt } from '@relavium/db';
import { canonicalJson, isBuiltInLlmProviderId } from '@relavium/shared';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
} from '@relavium/shared/provider-definition';
import {
  CatalogBundleV1Schema,
  type CatalogBundleV1,
  type CatalogRevocation,
} from '@relavium/shared/signed-catalog';

import { MAX_OFFLINE_BYTES, type JsonRecord } from './catalog-bundle.js';
import { readCatalogObject, stageCatalogObject } from './catalog-files.js';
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
import { wireCheck } from './wire-json.js';

type Store = ReturnType<typeof createSignedCatalogStore>;
type Snapshot = ReturnType<Store['snapshot']>;
type KeyChain = ReturnType<typeof readKeyChain>;

export interface CatalogInstallContext {
  readonly directory: string;
  readonly policy: Pick<VerificationPolicy, 'channel' | 'clientVersion' | 'publicRoots'>;
  readonly qualifiedSeedManifestSha256?: string;
  readonly store: Store;
  readonly now: () => number;
  readonly signal: AbortSignal;
}

function installPrices(bundle: CatalogBundleV1, now: number, bootstrapQualified: boolean) {
  const definitions = new Map(bundle.providers.map((provider) => [provider.id, provider]));
  return bundle.prices.flatMap((price) => {
    if (price.effectiveUntil !== undefined && Date.parse(price.effectiveUntil) <= now) return [];
    const definition = definitions.get(price.provider);
    const coordinates =
      definition === undefined ? undefined : providerRouteCoordinates(definition, price.route);
    if (coordinates === undefined) return [];
    return [
      {
        price,
        routeKey: createHash('sha256')
          .update(canonicalJson(providerRouteIdentity(coordinates)), 'utf8')
          .digest('hex'),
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

function storedEnvelopes(ctx: CatalogInstallContext, snapshot: Snapshot): readonly JsonRecord[] {
  return snapshot.keys.map(({ envelope }) =>
    readCatalogEnvelope(Buffer.from(envelope, 'utf8'), ctx.signal),
  );
}

function readStoredManifest(
  ctx: CatalogInstallContext,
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
    return view.manifest.identity;
  }
  const manifest = readManifest(received.envelope, keys, { ...policy, now: ctx.now() });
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
      admittedAt: ctx.now(),
    },
    anchor,
    received.validator,
  );
  const transfer = await parts.download(manifest);
  const payload = await verifyCatalogObject(transfer, manifest.bundle, manifest.identity, signal);
  // Discard raw Zod diagnostics at the host boundary.
  const bundle = CatalogBundleV1Schema.safeParse(payload);
  wireCheck(bundle.success, 'Catalog record validation failed');
  signal.throwIfAborted();
  await stageCatalogObject(ctx.directory, manifest.bundle.sha256, transfer, signal);
  signal.throwIfAborted();
  const now = ctx.now();
  wireCheck(
    now < manifest.expiresAt && now < keys.latest.expiresAt,
    'Catalog authority expired during installation',
  );
  store.activate(
    channel,
    admitted,
    now,
    installPrices(
      bundle.data,
      now,
      ctx.qualifiedSeedManifestSha256 === manifest.identity.manifestSha256,
    ),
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

function currentState(ctx: CatalogInstallContext, snapshot: Snapshot) {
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

/** Signed withdrawals apply even while the newest bundle is unavailable. */
export function readCatalogExecutionAuthority(ctx: CatalogInstallContext) {
  const snapshot = ctx.store.snapshot(ctx.policy.channel);
  if (snapshot.head === undefined) return undefined;
  const state = currentState(ctx, snapshot);
  const latest =
    snapshot.latest === undefined
      ? undefined
      : readStoredManifest(ctx, state.envelopes, snapshot.latest);
  const active =
    snapshot.active === undefined
      ? undefined
      : readStoredManifest(ctx, state.envelopes, snapshot.active);
  const now = ctx.now();
  return {
    revocations: latest?.revocations ?? [],
    active:
      active === undefined ||
      now < state.head.observedAt ||
      !manifestRetainsAuthority(active, state.keys)
        ? undefined
        : { manifest: active.identity, admittedAt: snapshot.active?.installedAt ?? 0 },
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
  return {
    manifest,
    bundle: bundle.data,
    transfer,
    canExecute: manifestRetainsAuthority(manifest, catalog.keys),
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
  const revocations: readonly CatalogRevocation[] = newest?.revocations ?? [];
  return {
    ...view,
    revocations,
    pinned: snapshot.pinned?.sha256 === receipt.sha256,
    clockRewound: ctx.now() < catalog.head.observedAt,
    anchor: catalog.head,
    admittedAt: receipt.admittedAt,
    keySets: catalog.envelopes.slice(0, receipt.signedAgainstVersion),
  };
}

export async function exportInstalledCatalog(ctx: CatalogInstallContext): Promise<Buffer> {
  const view = await readInstalledCatalog(ctx);
  wireCheck(view !== undefined && view.canExecute, 'No authorized signed catalog to export');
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
  ctx.store.pin(ctx.policy.channel, digest, view.anchor);
}
