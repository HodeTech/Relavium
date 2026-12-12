import { createGunzip } from 'node:zlib';
import { addAbortSignal } from 'node:stream';
import { CatalogRevocationsSchema, type CatalogRevocation } from '@relavium/shared/signed-catalog';
import {
  MAX_ENVELOPE_BYTES,
  MAX_OFFLINE_BYTES,
  MAX_TRANSFER_BYTES,
  channel,
  describeBundle,
  digest,
  jsonRecords,
  positive,
  readBundle,
  sha256,
  shape,
  type BundleDescriptor,
  type Channel,
  type GenerationIdentity,
  type JsonRecord,
} from './catalog-bundle.js';
import {
  ENVELOPE_RULES,
  KEY_SET_TYPE,
  MANIFEST_TYPE,
  decodeEnvelope,
  importPublicKey,
  parseAuthenticatedPayload,
  verifyThreshold,
  type PublicKey,
} from './catalog-signatures.js';
import { requireCompatibleClient } from './catalog-version.js';
import {
  CatalogWireError,
  decodeBase64,
  integerMembers,
  parseWireJson,
  wireCheck,
  type WireValueRules,
} from './wire-json.js';

const CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_KEY_SETS = 32;
export const KEY_SET_LIST_RULES: WireValueRules = {
  kind: '[',
  maxItems: MAX_KEY_SETS,
  items: ENVELOPE_RULES,
};
const KEY_SET_RULES = {
  members: integerMembers(
    'schemaVersion',
    'keySetVersion',
    'epoch',
    'minSequence',
    'maxSequenceJump',
  ),
};
const MANIFEST_RULES = {
  members: {
    ...integerMembers('schemaVersion', 'keySetVersion', 'epoch', 'sequence'),
    bundle: { members: integerMembers('bytes', 'expandedBytes', 'payloadSchemaVersion') },
  },
};
const EXCHANGE_RULES: WireValueRules = {
  kind: '{',
  closed: true,
  members: {
    ...integerMembers('schemaVersion'),
    manifest: ENVELOPE_RULES,
    keySets: KEY_SET_LIST_RULES,
    bundle: { kind: '"' },
  },
};

export interface Watermark extends GenerationIdentity {
  readonly manifestSha256: string;
  readonly keySetVersion: number;
  readonly keySetSha256: string;
}

export interface VerificationPolicy {
  readonly channel: Channel;
  readonly publicRoots: readonly string[];
  readonly clientVersion: string;
  readonly now: number;
  readonly known?: Watermark;
  readonly knownKeys?: {
    readonly version: number;
    readonly sha256: string;
  };
}

export interface VerifiedCatalogManifest {
  readonly envelope: JsonRecord;
  readonly admittedSigners: ReadonlySet<string>;
  readonly identity: Watermark;
  readonly bundle: BundleDescriptor;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly revocations: readonly CatalogRevocation[];
}

interface Publisher extends PublicKey {
  readonly validFrom: number;
  readonly validUntil: number;
  readonly status: 'active' | 'revoked';
}

export interface KeySet {
  readonly envelope: JsonRecord;
  readonly version: number;
  readonly digest: string;
  readonly previousDigest: string | null;
  readonly epoch: number;
  readonly minSequence: number;
  readonly maxSequenceJump: number;
  readonly issuedAt: number;
  readonly expiresAt: number;
  readonly publishers: ReadonlyMap<string, Publisher>;
}

function date(value: unknown): number {
  wireCheck(
    typeof value === 'string' &&
      value.endsWith('Z') &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(value),
    'Invalid UTC time',
  );
  const time = Date.parse(value);
  wireCheck(
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19),
    'Invalid UTC time',
  );
  return time;
}

function interval(from: unknown, to: unknown): { issuedAt: number; expiresAt: number } {
  const issuedAt = date(from);
  const expiresAt = date(to);
  wireCheck(issuedAt < expiresAt, 'Invalid validity interval');
  return { issuedAt, expiresAt };
}

function parseKeySet(
  value: JsonRecord,
  roots: readonly PublicKey[],
  policy: VerificationPolicy,
): KeySet {
  const envelope = decodeEnvelope(value, KEY_SET_TYPE);
  verifyThreshold(envelope, roots, 2);
  const row = shape(parseAuthenticatedPayload(envelope, KEY_SET_RULES), [
    'schemaVersion',
    'channel',
    'keySetVersion',
    'previousKeySetSha256',
    'epoch',
    'minSequence',
    'maxSequenceJump',
    'issuedAt',
    'expiresAt',
    'publishers',
  ]);
  wireCheck(
    row.schemaVersion === 1 && row.channel === policy.channel,
    'Key set schema or channel mismatch',
  );
  const time = interval(row.issuedAt, row.expiresAt);
  wireCheck(time.issuedAt <= policy.now + CLOCK_SKEW_MS, 'Key set issued in the future');
  const publishers = new Map<string, Publisher>();
  for (const entry of jsonRecords(row.publishers, 64)) {
    const item = shape(entry, ['id', 'publicKey', 'validFrom', 'validUntil', 'status']);
    const key = importPublicKey(item.publicKey);
    wireCheck(
      item.id === key.id && !publishers.has(key.id),
      'Invalid or repeated publisher identity',
    );
    wireCheck(!roots.some((root) => root.id === key.id), 'Publisher must differ from pinned roots');
    wireCheck(item.status === 'active' || item.status === 'revoked', 'Invalid publisher status');
    const range = interval(item.validFrom, item.validUntil);
    publishers.set(key.id, {
      ...key,
      validFrom: range.issuedAt,
      validUntil: range.expiresAt,
      status: item.status,
    });
  }

  return {
    envelope: value,
    version: positive(row.keySetVersion),
    digest: sha256(envelope.bytes),
    previousDigest: row.previousKeySetSha256 === null ? null : digest(row.previousKeySetSha256),
    epoch: positive(row.epoch),
    minSequence: positive(row.minSequence),
    maxSequenceJump: positive(row.maxSequenceJump),
    ...time,
    publishers,
  };
}

export function readKeyChain(
  value: unknown,
  policy: VerificationPolicy,
  freshness: 'fresh' | 'retained' = 'fresh',
): {
  latest: KeySet;
  all: ReadonlyMap<number, KeySet>;
  revoked: ReadonlySet<string>;
} {
  wireCheck(Number.isSafeInteger(policy.now), 'Invalid verification clock');
  channel(policy.channel);
  const roots = pinnedRoots(policy);
  const values = jsonRecords(value, MAX_KEY_SETS);
  const all = new Map<number, KeySet>();
  const revoked = new Set<string>();
  let latest: KeySet | undefined;

  for (const member of values) {
    const next = parseKeySet(member, roots, policy);
    if (latest === undefined) {
      wireCheck(
        next.version === 1 && next.previousDigest === null,
        'Key chain does not begin at version 1',
      );
    } else {
      wireCheck(
        next.version === latest.version + 1 &&
          next.previousDigest === latest.digest &&
          next.issuedAt >= latest.issuedAt &&
          next.epoch >= latest.epoch &&
          (next.epoch > latest.epoch || next.minSequence >= latest.minSequence),
        'Invalid key chain continuity',
      );
    }
    for (const publisher of next.publishers.values()) {
      wireCheck(
        publisher.status === 'revoked' || !revoked.has(publisher.id),
        'Revoked publisher reauthorized',
      );
      if (publisher.status === 'revoked') revoked.add(publisher.id);
    }
    all.set(next.version, next);
    latest = next;
  }

  wireCheck(
    latest !== undefined && (freshness === 'retained' || latest.expiresAt > policy.now),
    'Missing or expired latest key set',
  );
  wireCheck(
    policy.known === undefined || policy.known.channel === policy.channel,
    'Watermark channel mismatch',
  );
  const known =
    policy.knownKeys ??
    (policy.known === undefined
      ? undefined
      : {
          version: policy.known.keySetVersion,
          sha256: policy.known.keySetSha256,
        });
  wireCheck(
    known === undefined || all.get(known.version)?.digest === known.sha256,
    'Key set rollback or conflict',
  );
  return { latest, all, revoked };
}

function pinnedRoots(policy: VerificationPolicy): readonly PublicKey[] {
  wireCheck(policy.publicRoots.length === 3, 'Expected three trusted root pins');
  const roots = policy.publicRoots.map(importPublicKey);
  wireCheck(new Set(roots.map((root) => root.id)).size === 3, 'Root pins must be distinct');
  return roots;
}

/** Authenticate the pointer before deriving any numbered recovery paths. */
export function readLatestCatalogKeySet(value: JsonRecord, policy: VerificationPolicy): KeySet {
  wireCheck(Number.isSafeInteger(policy.now), 'Invalid verification clock');
  const latest = parseKeySet(value, pinnedRoots(policy), policy);
  wireCheck(latest.expiresAt > policy.now, 'Latest catalog keys expired');
  return latest;
}

export function readManifest(
  input: unknown,
  keys: ReturnType<typeof readKeyChain>,
  policy: VerificationPolicy,
): VerifiedCatalogManifest {
  // Manifest download can outlive the key set verified at the start of the exchange.
  // Stored manifests are replayed at their original admission time.
  wireCheck(keys.latest.expiresAt > policy.now, 'Latest catalog keys expired');
  const envelope = decodeEnvelope(input, MANIFEST_TYPE);
  // Authenticate the original bytes before parsing. Then constrain the signer
  // to the historical authorization named by those authenticated bytes.
  const currentKeys = [...keys.latest.publishers.values()].filter(
    (key) => key.status === 'active' && !keys.revoked.has(key.id) && policy.now < key.validUntil,
  );
  verifyThreshold(envelope, currentKeys, 1);
  const row = shape(parseAuthenticatedPayload(envelope, MANIFEST_RULES), [
    'schemaVersion',
    'channel',
    'keySetVersion',
    'epoch',
    'sequence',
    'issuedAt',
    'expiresAt',
    'minClientVersion',
    'bundle',
    'revocations',
  ]);
  const keySet = keys.all.get(positive(row.keySetVersion));
  wireCheck(keySet !== undefined, 'Unknown manifest key set');
  const time = interval(row.issuedAt, row.expiresAt);
  const active = [...keySet.publishers.values()].filter((key) => {
    const current = keys.latest.publishers.get(key.id);
    return (
      key.status === 'active' &&
      current?.status === 'active' &&
      !keys.revoked.has(key.id) &&
      time.issuedAt >= key.validFrom &&
      time.issuedAt < key.validUntil &&
      time.issuedAt >= current.validFrom &&
      time.issuedAt < current.validUntil &&
      policy.now < current.validUntil
    );
  });
  const admittedSigners = verifyThreshold(envelope, active, 1);
  wireCheck(
    row.schemaVersion === 1 && row.channel === policy.channel,
    'Manifest schema or channel mismatch',
  );
  wireCheck(
    time.issuedAt >= keySet.issuedAt &&
      time.issuedAt < keySet.expiresAt &&
      time.issuedAt <= policy.now + CLOCK_SKEW_MS &&
      time.expiresAt > policy.now,
    'Manifest outside its validity interval',
  );
  requireCompatibleClient(policy.clientVersion, row.minClientVersion);

  const epoch = positive(row.epoch);
  const sequence = positive(row.sequence);
  const manifestSha256 = sha256(envelope.bytes);
  wireCheck(
    epoch === keySet.epoch && epoch === keys.latest.epoch && sequence >= keys.latest.minSequence,
    'Unauthorized generation',
  );
  const known = policy.known;
  let baseline = keys.latest.minSequence - 1;
  if (known !== undefined) {
    wireCheck(epoch >= known.epoch, 'Epoch rollback');
    if (known.epoch === epoch) {
      wireCheck(sequence >= known.sequence, 'Sequence rollback');
      wireCheck(
        sequence !== known.sequence || manifestSha256 === known.manifestSha256,
        'Manifest conflict',
      );
      baseline = Math.max(baseline, known.sequence);
    }
  }
  wireCheck(sequence - baseline <= keys.latest.maxSequenceJump, 'Sequence jump exceeds its limit');

  const parsedRevocations = CatalogRevocationsSchema.safeParse(
    jsonRecords(row.revocations, 25_000),
  );
  wireCheck(parsedRevocations.success, 'Invalid or duplicate catalog revocation');
  const revocations = parsedRevocations.data;

  return {
    envelope: shape(input, ['payloadType', 'payload', 'signatures']),
    admittedSigners,
    identity: {
      channel: policy.channel,
      epoch,
      sequence,
      manifestSha256,
      keySetVersion: keys.latest.version,
      keySetSha256: keys.latest.digest,
    },
    ...time,
    revocations,
    bundle: describeBundle(row.bundle),
  };
}

export function readCatalogEnvelope(bytes: Uint8Array, signal?: AbortSignal): JsonRecord {
  return shape(parseWireJson(bytes, MAX_ENVELOPE_BYTES, ENVELOPE_RULES, signal), [
    'payloadType',
    'payload',
    'signatures',
  ]);
}

/** Historic signature verification is separate from current permission to execute. */
export function manifestRetainsAuthority(
  manifest: VerifiedCatalogManifest,
  trust: ReturnType<typeof readKeyChain>,
): boolean {
  if (
    manifest.identity.epoch !== trust.latest.epoch ||
    manifest.identity.sequence < trust.latest.minSequence
  )
    return false;
  const signers = [...trust.latest.publishers.values()].filter(
    (key) =>
      manifest.admittedSigners.has(key.id) &&
      key.status === 'active' &&
      !trust.revoked.has(key.id) &&
      manifest.issuedAt >= key.validFrom &&
      manifest.issuedAt < key.validUntil,
  );
  try {
    verifyThreshold(decodeEnvelope(manifest.envelope, MANIFEST_TYPE), signers, 1);
    return true;
  } catch (cause) {
    if (cause instanceof CatalogWireError) return false;
    throw cause;
  }
}

export function openCatalogExchange(
  bytes: Uint8Array,
  signal?: AbortSignal,
): { readonly keySets: unknown; readonly manifest: unknown; readonly bundle: unknown } {
  const exchange = shape(parseWireJson(bytes, MAX_OFFLINE_BYTES, EXCHANGE_RULES, signal), [
    'schemaVersion',
    'manifest',
    'keySets',
    'bundle',
  ]);
  wireCheck(exchange.schemaVersion === 1, 'Unsupported offline schema');
  return { keySets: exchange.keySets, manifest: exchange.manifest, bundle: exchange.bundle };
}

export function readExchangeTransfer(value: unknown): Buffer {
  return decodeBase64(value, MAX_TRANSFER_BYTES);
}

export async function verifyCatalogObject(
  transfer: Uint8Array,
  descriptor: BundleDescriptor,
  generation: GenerationIdentity,
  signal: AbortSignal,
): Promise<JsonRecord> {
  signal.throwIfAborted();
  wireCheck(
    transfer.length === descriptor.bytes && sha256(transfer) === descriptor.sha256,
    'Bundle transfer integrity failure',
  );
  let expanded = transfer;
  if (descriptor.compression === 'gzip') {
    const unzip = addAbortSignal(signal, createGunzip());
    const parts: Buffer[] = [];
    let total = 0;
    try {
      unzip.end(transfer);
      for await (const chunk of unzip) {
        const part: unknown = chunk;
        wireCheck(Buffer.isBuffer(part), 'Invalid decompression stream');
        total += part.length;
        wireCheck(total <= descriptor.expandedBytes, 'Expanded bundle exceeds verified length');
        parts.push(part);
      }
      expanded = Buffer.concat(parts, total);
    } catch {
      signal.throwIfAborted();
      throw new CatalogWireError('Bundle decompression failed');
    } finally {
      unzip.destroy();
    }
  }
  wireCheck(expanded.length === descriptor.expandedBytes, 'Bundle expanded length mismatch');
  const { identity, value } = readBundle(expanded, descriptor.expandedBytes, signal);
  wireCheck(
    identity.channel === generation.channel &&
      identity.epoch === generation.epoch &&
      identity.sequence === generation.sequence,
    'Bundle generation mismatch',
  );
  return value;
}
