import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { createClient, createSignedCatalogStore, runMigrations } from '@relavium/db';
import { describe, expect, it } from 'vitest';

import { sha256 } from './catalog-bundle.js';
import {
  exportInstalledCatalog,
  installCatalogParts,
  installOfflineCatalog,
  pinInstalledCatalog,
  readInstalledCatalog,
  type CatalogInstallContext,
} from './catalog-install.js';
import { KEY_SET_TYPE, MANIFEST_TYPE } from './catalog-signatures.js';
import { openCatalogExchange } from './catalog-verifier.js';

const now = Date.parse('2026-12-07T12:00:00Z');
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

function stagingPublisher() {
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

  function generation(sequence: number, revocations: readonly object[] = []) {
    const provider = {
      schema_version: 1,
      id: 'catalog-fixture',
      name: 'Catalog fixture',
      protocol: 'openai-chat',
      base_url: 'https://inference.example.test/v1',
      auth: { mode: 'bearer' },
      models: [{ id: 'Lab/Model', limits: { context_tokens: 8192, max_output_tokens: 512 } }],
    };
    const decoded = Buffer.from(
      JSON.stringify({
        ...publication,
        sequence,
        providers: [provider],
        prices: [],
        evidence: [],
        changes: [],
      }),
    );
    const object = gzipSync(decoded);
    const asset = sha256(object);
    const manifest = seal(
      MANIFEST_TYPE,
      {
        ...publication,
        sequence,
        keySetVersion: 1,
        issuedAt,
        expiresAt,
        minClientVersion: '0.2.0',
        bundle: {
          sha256: asset,
          bytes: object.length,
          expandedBytes: decoded.length,
          compression: 'gzip',
          payloadSchemaVersion: 1,
        },
        revocations,
      },
      [publisher.privateKey],
    );
    const offline = Buffer.from(
      JSON.stringify({
        schemaVersion: 1,
        manifest,
        keySets: [bootstrap],
        bundle: object.toString('base64'),
      }),
    );
    return { offline, manifest, asset };
  }
  return {
    generation,
    rotatedTrust: [bootstrap, revoked],
    roots: roots.map(({ encoded }) => encoded),
  };
}

async function withCatalog<T>(
  exercise: (
    ctx: CatalogInstallContext,
    publisher: ReturnType<typeof stagingPublisher>,
  ) => Promise<T>,
): Promise<T> {
  const client = createClient(':memory:');
  const directory = mkdtempSync(join(tmpdir(), 'relavium-catalog-install-'));
  try {
    runMigrations(client.db);
    const publisher = stagingPublisher();
    return await exercise(
      {
        policy: { channel: 'staging', publicRoots: publisher.roots, clientVersion: '0.2.0' },
        store: createSignedCatalogStore(client.db),
        directory: join(directory, 'catalog-objects'),
        now: () => now,
        signal: new AbortController().signal,
      },
      publisher,
    );
  } finally {
    client.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('verified catalog install', () => {
  it('writes and verifies an immutable object before activating, exporting and pinning it', async () => {
    await withCatalog(async (ctx, publisher) => {
      const generation = publisher.generation(1);
      const active = await installOfflineCatalog(ctx, generation.offline);
      await pinInstalledCatalog(ctx, active.manifestSha256);
      const view = await readInstalledCatalog(ctx);
      expect(view).toMatchObject({ canExecute: true, pinned: true });
      expect(view?.bundle.providers[0]?.models?.[0]?.id).toBe('Lab/Model');
      expect(openCatalogExchange(await exportInstalledCatalog(ctx))).toMatchObject({
        manifest: generation.manifest,
      });
    });
  });

  it('preserves the complete view and immediately records a newer authenticated withdrawal', async () => {
    await withCatalog(async (ctx, publisher) => {
      const initial = await installOfflineCatalog(ctx, publisher.generation(1).offline);
      const revocations = [
        { kind: 'model', id: 'catalog-fixture/default/Lab/Model', reason: 'security' },
      ];
      const candidate = publisher.generation(2, revocations);
      const exchange = openCatalogExchange(candidate.offline);
      await expect(
        installCatalogParts(ctx, {
          keySets: exchange.keySets,
          manifest: () => Promise.resolve({ envelope: exchange.manifest }),
          download: () => Promise.reject(new Error('Fixture object unavailable')),
        }),
      ).rejects.toThrow('Fixture object unavailable');
      expect(ctx.store.snapshot('staging')).toMatchObject({
        active: { sha256: initial.manifestSha256, sequence: 1 },
        latest: { sequence: 2, installedAt: null },
      });
      expect(await readInstalledCatalog(ctx)).toMatchObject({ revocations });
      await expect(installOfflineCatalog(ctx, publisher.generation(1).offline)).rejects.toThrow(
        'Sequence rollback',
      );
    });
  });

  it('keeps a root revocation when the pending manifest request fails', async () => {
    await withCatalog(async (ctx, publisher) => {
      const initial = await installOfflineCatalog(ctx, publisher.generation(1).offline);
      await expect(
        installCatalogParts(ctx, {
          keySets: publisher.rotatedTrust,
          manifest: () => Promise.reject(new Error('Fixture manifest unavailable')),
          download: () => Promise.reject(new Error('Unexpected object request')),
        }),
      ).rejects.toThrow('Fixture manifest unavailable');
      expect(ctx.store.snapshot('staging').head?.keySetVersion).toBe(2);
      expect(await readInstalledCatalog(ctx)).toMatchObject({ canExecute: false });
      await expect(pinInstalledCatalog(ctx, initial.manifestSha256)).rejects.toThrow(
        'execution authority',
      );
    });
  });

  it('replaces a torn object only with the exact verified content', async () => {
    await withCatalog(async (ctx, publisher) => {
      const generation = publisher.generation(1);
      await installOfflineCatalog(ctx, generation.offline);
      await writeFile(join(ctx.directory, generation.asset), 'torn fixture', 'utf8');
      await expect(readInstalledCatalog(ctx)).rejects.toThrow('failed verification');
      await installOfflineCatalog(ctx, generation.offline);
      expect(await readInstalledCatalog(ctx)).toMatchObject({ canExecute: true });
    });
  });
});
