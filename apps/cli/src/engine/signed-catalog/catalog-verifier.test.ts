import { readFileSync } from 'node:fs';

import { CatalogBundleV1Schema, SignedCatalogChannelSchema } from '@relavium/shared/signed-catalog';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/v4';

import {
  openCatalogExchange,
  readExchangeTransfer,
  readKeyChain,
  readLatestCatalogKeySet,
  readManifest,
  verifyCatalogObject,
  type VerificationPolicy,
} from './catalog-verifier.js';
import { parseWireJson } from './wire-json.js';

const fixturePins = z.strictObject({
  channel: SignedCatalogChannelSchema,
  publicRoots: z.array(z.string()).length(3),
});
const fixtureByteSource = (directory: string, name: string) =>
  readFileSync(new URL('./fixtures/' + directory + '/' + name + '.json', import.meta.url));
const policyAt = (directory: string, now: string): VerificationPolicy => ({
  ...fixturePins.parse(parseWireJson(fixtureByteSource(directory, 'roots'), 1024)),
  now: Date.parse(now),
  clientVersion: '0.2.0',
});

describe('signed catalog publisher compatibility', () => {
  it('authenticates the independently issued publisher wire exchange', async () => {
    const fixture = 'publisher-v1';
    const policy = policyAt(fixture, '2026-12-06T12:00:00Z');
    const exchange = openCatalogExchange(fixtureByteSource(fixture, 'offline'));
    const keys = readKeyChain(exchange.keySets, policy);
    const manifest = readManifest(exchange.manifest, keys, policy);
    const transfer = readExchangeTransfer(exchange.bundle);
    const signal = new AbortController().signal;
    const payload = await verifyCatalogObject(transfer, manifest.bundle, manifest.identity, signal);
    expect(manifest.identity).toMatchObject({
      channel: 'staging',
      epoch: 1,
      sequence: 1,
      keySetVersion: 1,
    });
    expect(payload['providers']).toEqual([{ id: 'example-ai', name: 'Örnek AI' }]);
    expect(CatalogBundleV1Schema.safeParse(payload).success).toBe(false);
    await expect(
      verifyCatalogObject(transfer.subarray(0, -1), manifest.bundle, manifest.identity, signal),
    ).rejects.toThrow('transfer integrity');
    expect(() => readKeyChain(exchange.keySets, { ...policy, channel: 'stable' })).toThrow(
      'channel mismatch',
    );
  });

  it('requires two distinct trusted roots on the same key set', () => {
    const fixture = 'publisher-v1';
    const policy = policyAt(fixture, '2026-12-06T12:00:00Z');
    const exchange = openCatalogExchange(fixtureByteSource(fixture, 'offline'));
    const [set] = z
      .tuple([z.object({ signatures: z.array(z.unknown()) }).passthrough()])
      .parse(exchange.keySets);
    expect(readKeyChain([set], policy).latest.version).toBe(1);
    const first = set.signatures[0];
    for (const signatures of [[first], [first, first]]) {
      expect(() => readKeyChain([{ ...set, signatures }], policy)).toThrow(
        'Signature threshold not met',
      );
    }
  });

  it('ends online admission at each signed expiry instant', () => {
    const fixture = 'publisher-v1';
    const exchange = openCatalogExchange(fixtureByteSource(fixture, 'offline'));
    const prior = policyAt(fixture, '2026-12-31T23:59:59.999Z');
    const keys = readKeyChain(exchange.keySets, prior);
    const manifest = readManifest(exchange.manifest, keys, prior);
    expect(manifest.expiresAt).toBe(prior.now + 1);
    expect(() =>
      readManifest(exchange.manifest, keys, { ...prior, now: manifest.expiresAt }),
    ).toThrow('Manifest outside its validity interval');
    const expiry = { ...prior, now: keys.latest.expiresAt };
    expect(() => readKeyChain(exchange.keySets, expiry)).toThrow('expired latest key set');
    expect(() => readLatestCatalogKeySet(keys.latest.envelope, expiry)).toThrow(
      'Latest catalog keys expired',
    );
    expect(() => readManifest(exchange.manifest, keys, expiry)).toThrow(
      'Latest catalog keys expired',
    );
    const retained = readKeyChain(exchange.keySets, expiry, 'retained');
    expect(() => readManifest(exchange.manifest, retained, expiry)).toThrow(
      'Latest catalog keys expired',
    );
  });

  it('proves root-authorized rotation and rejects a previous trust version', () => {
    const fixture = 'publisher-rotation-v1';
    const policy = policyAt(fixture, '2026-12-06T12:00:00Z');
    const initial = openCatalogExchange(fixtureByteSource(fixture, 'initial'));
    const baseline = readManifest(initial.manifest, readKeyChain(initial.keySets, policy), policy);
    const after = openCatalogExchange(fixtureByteSource(fixture, 'updated'));
    const known = { ...policy, known: baseline.identity };
    const current = readKeyChain(after.keySets, known);
    const manifest = readManifest(after.manifest, current, known);
    expect(manifest.identity).toMatchObject({ epoch: 1, sequence: 2, keySetVersion: 2 });
    expect(current.latest.publishers.size).toBe(2);
    expect(() =>
      readKeyChain(initial.keySets, {
        ...known,
        knownKeys: { version: current.latest.version, sha256: current.latest.digest },
      }),
    ).toThrow('rollback or conflict');
    expect(() =>
      readManifest(initial.manifest, current, { ...policy, known: manifest.identity }),
    ).toThrow('Sequence rollback');
  });

  it('rejects duplicate decoded keys before reading any envelope', () => {
    const repeated = Buffer.from('{"schemaVersion":1,"schemaVers\\u0069on":1}');
    expect(() => openCatalogExchange(repeated)).toThrow('Duplicate JSON key');
  });
});
