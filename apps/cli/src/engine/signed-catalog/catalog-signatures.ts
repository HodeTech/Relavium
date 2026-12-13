import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { MAX_ENVELOPE_BYTES, digest, sha256, shape } from './catalog-bundle.js';
import {
  CatalogWireError,
  decodeBase64,
  parseWireJson,
  wireCheck,
  type WireValueRules,
} from './wire-json.js';

export const KEY_SET_TYPE = 'application/vnd.relavium.catalog.keys.v1+json';
export const MANIFEST_TYPE = 'application/vnd.relavium.catalog.manifest.v1+json';
const MAX_SIGNATURES = 8;
export const ENVELOPE_RULES: WireValueRules = {
  kind: '{',
  closed: true,
  maxBytes: MAX_ENVELOPE_BYTES,
  members: {
    payloadType: { kind: '"' },
    payload: { kind: '"' },
    signatures: {
      kind: '[',
      maxItems: MAX_SIGNATURES,
      items: { kind: '{', closed: true, members: { keyid: { kind: '"' }, sig: { kind: '"' } } },
    },
  },
};

export interface PublicKey {
  readonly id: string;
  readonly key: KeyObject;
}

export function importPublicKey(value: unknown): PublicKey {
  const raw = decodeBase64(value, 32);
  wireCheck(raw.length === 32, 'Invalid Ed25519 public key length');
  const id = sha256(raw);
  try {
    return {
      id,
      key: createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') },
        format: 'jwk',
      }),
    };
  } catch (cause) {
    throw new CatalogWireError('Invalid Ed25519 public key', { cause });
  }
}

export function decodeEnvelope(
  value: unknown,
  payloadType: string,
): {
  readonly bytes: Buffer;
  readonly signatures: readonly Buffer[];
  readonly signingBytes: Buffer;
} {
  const row = shape(value, ['payloadType', 'payload', 'signatures']);
  wireCheck(row.payloadType === payloadType, 'Unexpected signed payload type');
  const bytes = decodeBase64(row.payload, MAX_ENVELOPE_BYTES);
  wireCheck(
    Array.isArray(row.signatures) &&
      row.signatures.length > 0 &&
      row.signatures.length <= MAX_SIGNATURES,
    'Invalid signature count',
  );
  const signatures = row.signatures.map((signature: unknown) => {
    const part = shape(signature, ['sig'], ['keyid']);
    if (Object.hasOwn(part, 'keyid')) digest(part.keyid);
    const decoded = decodeBase64(part.sig, 64);
    wireCheck(decoded.length === 64, 'Invalid Ed25519 signature length');
    return decoded;
  });
  wireCheck(Buffer.byteLength(JSON.stringify(row)) <= MAX_ENVELOPE_BYTES, 'Envelope too large');
  // DSSE PAE counts bytes. The payload type is an application-defined ASCII constant.
  const signingBytes = Buffer.concat([
    Buffer.from(
      'DSSEv1 ' + Buffer.byteLength(payloadType) + ' ' + payloadType + ' ' + bytes.length + ' ',
    ),
    bytes,
  ]);
  return { bytes, signatures, signingBytes };
}

export function verifyThreshold(
  envelope: ReturnType<typeof decodeEnvelope>,
  keys: readonly PublicKey[],
  required: number,
): ReadonlySet<string> {
  const accepted = new Set<string>();
  for (const signature of envelope.signatures) {
    for (const key of keys) {
      if (!accepted.has(key.id) && verify(null, envelope.signingBytes, key.key, signature)) {
        accepted.add(key.id);
        break;
      }
    }
  }
  if (accepted.size < required) throw new CatalogWireError('Signature threshold not met');
  return accepted;
}

export function parseAuthenticatedPayload(
  envelope: ReturnType<typeof decodeEnvelope>,
  rules: WireValueRules,
): unknown {
  return parseWireJson(envelope.bytes, MAX_ENVELOPE_BYTES, rules);
}
