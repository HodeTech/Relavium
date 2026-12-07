import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { createClient, createSignedCatalogStore, runMigrations } from '@relavium/db';
import { canonicalJson } from '@relavium/shared';
import {
  providerRouteCoordinates,
  providerRouteIdentity,
} from '@relavium/shared/provider-definition';
import { describe, expect, it } from 'vitest';

import { sha256 } from './catalog-bundle.js';
import {
  exportInstalledCatalog,
  installCatalogParts,
  installOfflineCatalog,
  pinInstalledCatalog,
  readCatalogExecutionAuthority,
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

  function generation(
    sequence: number,
    revocations: readonly object[] = [],
    outputRate = '1',
    periods: readonly { amount: string; from: string; until?: string }[] = [
      { amount: outputRate, from: issuedAt },
    ],
  ) {
    const provider = {
      schema_version: 1,
      id: 'catalog-fixture',
      name: 'Catalog fixture',
      protocol: 'openai-chat',
      base_url: 'https://inference.example.test/v1',
      auth: { mode: 'bearer' },
      models: [{ id: 'Lab/Model', limits: { context_tokens: 8192, max_output_tokens: 512 } }],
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
      expect(readCatalogExecutionAuthority(ctx)).toMatchObject({ revocations });
      await writeFile(join(ctx.directory, publisher.generation(1).asset), 'unavailable');
      expect(readCatalogExecutionAuthority(ctx, true)).toMatchObject({
        active: undefined,
        revocations,
      });
      await expect(installOfflineCatalog(ctx, publisher.generation(1).offline)).rejects.toThrow(
        'Sequence rollback',
      );
    });
  });

  it('keeps a prior rate across pinning and does not restart equivalent price dwell', async () => {
    await withCatalog(async (context, publisher) => {
      let clock = now;
      const ctx = { ...context, now: () => clock };
      const bootstrap = publisher.generation(1);
      const admittedSeed = sha256(Buffer.from(bootstrap.manifest.payload, 'base64url'));
      const initial = await installOfflineCatalog(
        {
          ...ctx,
          qualifiedSeedManifestSha256: admittedSeed,
        },
        bootstrap.offline,
      );
      const view = await readInstalledCatalog(ctx);
      const provider = view?.bundle.providers[0];
      const coordinates =
        provider === undefined ? undefined : providerRouteCoordinates(provider, 'default');
      if (coordinates === undefined) throw new Error('Missing fixture route.');
      const routeKey = sha256(Buffer.from(canonicalJson(providerRouteIdentity(coordinates))));
      const price = () =>
        ctx.store.price('staging', 'catalog-fixture/default/Lab/Model', routeKey, clock);
      expect(price()).toMatchObject({
        kind: 'applied',
        price: { rates: [{ amount: '1' }, { amount: '1' }] },
      });
      await pinInstalledCatalog(ctx, initial.manifestSha256);
      await installOfflineCatalog(ctx, publisher.generation(2, [], '0.8').offline);
      expect(price()).toMatchObject({
        kind: 'pending',
        firstSeenAt: now,
        price: { rates: [{ amount: '1' }, { amount: '1' }] },
      });
      clock += 12 * 60 * 60 * 1000;
      await installOfflineCatalog(ctx, publisher.generation(3, [], '0.80').offline);
      expect(price()).toMatchObject({ kind: 'pending', firstSeenAt: now });
      clock += 12 * 60 * 60 * 1000;
      expect(price()).toMatchObject({
        kind: 'applied',
        price: { rates: [{ amount: '1' }, { amount: '0.80' }] },
      });
      expect((await readInstalledCatalog(ctx))?.manifest.identity.sequence).toBe(1);
    });
  });

  it.each([false, true])(
    'keeps reached rates in the 30-day rolling reference (reverse %s)',
    async (reverse) => {
      await withCatalog(async (context, publisher) => {
        let clock = now;
        const ctx = { ...context, now: () => clock };
        const bootstrap = publisher.generation(1);
        await installOfflineCatalog(
          {
            ...ctx,
            qualifiedSeedManifestSha256: sha256(
              Buffer.from(bootstrap.manifest.payload, 'base64url'),
            ),
          },
          bootstrap.offline,
        );
        const view = await readInstalledCatalog(ctx);
        const provider = view?.bundle.providers[0];
        const coordinates =
          provider === undefined ? undefined : providerRouteCoordinates(provider, 'default');
        if (coordinates === undefined) throw new Error('Missing fixture route.');
        const routeKey = sha256(Buffer.from(canonicalJson(providerRouteIdentity(coordinates))));
        const price = () =>
          ctx.store.price('staging', 'catalog-fixture/default/Lab/Model', routeKey, clock);
        const highUntil = '2026-12-07T13:00:00Z';
        const periods = [
          { amount: '100', from: '2026-12-07T12:00:00Z', until: highUntil },
          { amount: '50', from: highUntil },
        ];
        await installOfflineCatalog(
          ctx,
          publisher.generation(2, [], '1', reverse ? periods.reverse() : periods).offline,
        );
        clock = Date.parse(highUntil);
        expect(price()).toMatchObject({
          kind: 'pending',
          price: { rates: [{ amount: '1' }, { amount: '100' }] },
        });
        clock = now + 48 * 3_600_000;
        expect(price()).toMatchObject({
          kind: 'applied',
          price: { rates: [{ amount: '1' }, { amount: '50' }] },
        });
        await installOfflineCatalog(ctx, publisher.generation(3, [], '30').offline);
        clock += 25 * 3_600_000;
        expect(price()).toMatchObject({
          kind: 'pending',
          price: { rates: [{ amount: '1' }, { amount: '50' }] },
          retryAt: now + (48 + 7 * 24) * 3_600_000,
        });
      });
    },
  );

  it('rejects duplicate signed withdrawals before advancing manifest authority', async () => {
    await withCatalog(async (ctx, publisher) => {
      const withdrawal = { kind: 'route', id: 'catalog-fixture/default', reason: 'security' };
      await expect(
        installOfflineCatalog(ctx, publisher.generation(1, [withdrawal, withdrawal]).offline),
      ).rejects.toThrow();
      expect(ctx.store.snapshot('staging').latest).toBeUndefined();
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
      expect(readCatalogExecutionAuthority(ctx)).toMatchObject({
        active: { manifest: { sequence: 1 } },
      });
      await writeFile(join(ctx.directory, generation.asset), 'torn fixture', 'utf8');
      expect(readCatalogExecutionAuthority(ctx, true)?.active).toBeUndefined();
      expect(readCatalogExecutionAuthority(ctx)?.active).toBeUndefined();
      await expect(readInstalledCatalog(ctx)).rejects.toThrow('failed verification');
      await installOfflineCatalog(ctx, generation.offline);
      expect(await readInstalledCatalog(ctx)).toMatchObject({ canExecute: true });
    });
  });
});
