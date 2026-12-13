import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { gzipSync } from 'node:zlib';

import { MAX_EXPANDED_BYTES, readBundle, sha256 } from '../catalog-bundle.js';
import { KEY_SET_TYPE, MANIFEST_TYPE } from '../catalog-signatures.js';

const issuedAt = '2026-12-06T00:00:00Z';
const expiresAt = '2026-12-20T00:00:00Z';
const publication = {
  schemaVersion: 1,
  channel: 'staging',
  epoch: 1,
};

function signingKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const encoded = publicKey.export({ format: 'jwk' }).x;
  if (encoded === undefined) throw new Error('Missing fixture public key.');
  return { id: sha256(Buffer.from(encoded, 'base64url')), encoded, privateKey };
}

function seal(type: string, payload: object, signers: readonly KeyObject[]) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const preauth = Buffer.concat([
    Buffer.from(['DSSEv1', Buffer.byteLength(type), type, body.length, ''].join(' '), 'ascii'),
    body,
  ]);
  return {
    payloadType: type,
    payload: body.toString('base64url'),
    signatures: signers.map((key) => ({ sig: sign(null, preauth, key).toString('base64url') })),
  };
}

export function stagingPublisher(offersChat = false, raisedMinSequence = 2) {
  const roots = [signingKey(), signingKey(), signingKey()];
  const publisher = signingKey();
  const replacement = signingKey();
  const authority = { ...publication, minSequence: 1, maxSequenceJump: 16, issuedAt, expiresAt };
  const signer = (key: ReturnType<typeof signingKey>, status: 'active' | 'revoked') => ({
    id: key.id,
    publicKey: key.encoded,
    validFrom: issuedAt,
    validUntil: expiresAt,
    status,
  });
  const rootSigners = roots.slice(0, 2).map(({ privateKey }) => privateKey);
  const bootstrap = seal(
    KEY_SET_TYPE,
    {
      ...authority,
      keySetVersion: 1,
      previousKeySetSha256: null,
      publishers: [signer(publisher, 'active')],
    },
    rootSigners,
  );
  const revoked = seal(
    KEY_SET_TYPE,
    {
      ...authority,
      keySetVersion: 2,
      previousKeySetSha256: sha256(Buffer.from(bootstrap.payload, 'base64url')),
      publishers: [signer(publisher, 'revoked'), signer(replacement, 'active')],
    },
    rootSigners,
  );

  const raised = seal(
    KEY_SET_TYPE,
    {
      ...authority,
      keySetVersion: 2,
      minSequence: raisedMinSequence,
      previousKeySetSha256: sha256(Buffer.from(bootstrap.payload, 'base64url')),
      publishers: [signer(publisher, 'active')],
    },
    rootSigners,
  );

  function generation(
    sequence: number,
    revocations: readonly object[] = [],
    outputRate = '1',
    periods: readonly { amount: string; from: string; until?: string }[] = [
      { amount: outputRate, from: issuedAt },
    ],
    qualification: {
      streaming?: boolean;
      contextTokens?: number;
      outputTokens?: number;
      alsoSignWithSuccessor?: boolean;
      minClientVersion?: string;
      raisedFloor?: boolean;
    } = {},
  ) {
    const provider = {
      schema_version: 1,
      id: 'catalog-fixture',
      name: 'Catalog fixture',
      protocol: 'openai-chat',
      base_url: 'https://inference.example.test/v1',
      auth: { mode: 'bearer' },
      ...(offersChat ? { discovery: { enabled: true } } : {}),
      models: [
        {
          id: 'Lab/Model',
          limits: {
            context_tokens: qualification.contextTokens ?? 8192,
            max_output_tokens: qualification.outputTokens ?? 512,
          },
          ...(offersChat
            ? { kind: 'chat', capabilities: { streaming: qualification.streaming ?? true } }
            : {}),
        },
      ],
    };
    const id = 'catalog-fixture/default/Lab/Model';
    const evidence = {
      id: 'fixture-source',
      provider: provider.id,
      appliesTo: id,
      sourceUrl: 'https://inference.example.test/prices',
      retrievedAt: issuedAt,
      effectiveFrom: issuedAt,
      method: 'published_documentation',
    };
    const decoded = Buffer.from(
      JSON.stringify({
        ...publication,
        sequence,
        providers: [provider],
        prices: periods.map(({ amount, from, until }) => ({
          provider: provider.id,
          route: 'default',
          model: 'Lab/Model',
          unit: 'USD',
          scale: 8,
          effectiveFrom: from,
          ...(until === undefined ? {} : { effectiveUntil: until }),
          evidenceRef: evidence.id,
          contextTiers: [],
          rates: [
            { meter: 'input_tokens', amount: '1', per: 1_000_000, quantityUnit: 'tokens' },
            {
              meter: 'output_tokens',
              amount,
              per: 1_000_000,
              quantityUnit: 'tokens',
            },
          ],
        })),
        evidence: [evidence],
        changes: [],
      }),
    );
    return exchange(sequence, decoded, revocations, qualification);
  }

  function rehearsal(bytes: Buffer) {
    const { identity, value } = readBundle(bytes, MAX_EXPANDED_BYTES);
    if (identity.channel !== 'staging' || identity.epoch !== 1 || identity.sequence !== 1)
      throw new Error('Expected the first staging generation.');
    return {
      value,
      ...exchange(1, bytes, [], {}),
      rotate: (withdrawals: readonly object[]) =>
        exchange(2, Buffer.from(JSON.stringify({ ...value, sequence: 2 })), withdrawals, {
          useSuccessor: true,
        }),
    };
  }

  function exchange(
    sequence: number,
    decoded: Buffer,
    revocations: readonly object[],
    qualification: {
      alsoSignWithSuccessor?: boolean;
      minClientVersion?: string;
      raisedFloor?: boolean;
      useSuccessor?: boolean;
    },
  ) {
    const keySets = [bootstrap];
    if (qualification.useSuccessor) keySets.push(revoked);
    else if (qualification.raisedFloor) keySets.push(raised);
    const object = gzipSync(decoded);
    const asset = sha256(object);
    const manifest = seal(
      MANIFEST_TYPE,
      {
        ...publication,
        sequence,
        keySetVersion: keySets.length,
        issuedAt,
        expiresAt,
        minClientVersion: qualification.minClientVersion ?? '0.2.0',
        bundle: {
          sha256: asset,
          bytes: object.length,
          expandedBytes: decoded.length,
          compression: 'gzip',
          payloadSchemaVersion: 1,
        },
        revocations,
      },
      [
        qualification.useSuccessor ? replacement.privateKey : publisher.privateKey,
        ...(qualification.alsoSignWithSuccessor ? [replacement.privateKey] : []),
      ],
    );
    const offline = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        manifest,
        keySets,
        bundle: object.toString('base64'),
      }),
    );
    return { offline, manifest, asset };
  }
  return {
    generation,
    rehearsal,
    raisedTrust: [bootstrap, raised],
    rotatedTrust: [bootstrap, revoked],
    roots: roots.map(({ encoded }) => encoded),
  };
}
