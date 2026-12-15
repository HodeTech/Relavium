import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, createSignedCatalogStore, nodeEgressDeps } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CatalogOperation } from '../../commands/descriptors.js';
import { runCatalogOperation } from '../../commands/signed-catalog.js';
import {
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../../providers/approved-route.js';
import { sha256 } from './catalog-bundle.js';
import { catalogUptimeMs, readCatalogExecutionAuthority } from './catalog-install.js';
import { catalogChannelProfile } from './catalog-profile.js';
import { openCatalogExchange } from './catalog-verifier.js';
import { stagingPublisher } from './fixtures/staging-publisher.js';

const withdrawal = { kind: 'route', id: 'catalog-fixture/default', reason: 'security' };
const now = Date.parse('2026-12-07T12:00:00Z');
type Generation = ReturnType<ReturnType<typeof stagingPublisher>['generation']>;
const digest = (item: Generation) => sha256(Buffer.from(item.manifest.payload, 'base64url'));

describe('catalog withdrawal across a reader upgrade (ADR-0187)', () => {
  let directory: string;
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'relavium-catalog-recovery-'));
    vi.spyOn(Date, 'now').mockReturnValue(now);
    vi.spyOn(nodeEgressDeps, 'resolveHost').mockResolvedValue(['93.184.215.14']);
    vi.spyOn(nodeEgressDeps, 'openConnection').mockRejectedValue(new Error('Unexpected request'));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  function publication() {
    const publisher = stagingPublisher(true);
    const first = publisher.generation(1);
    const bridge = publisher.generation(2, [withdrawal]);
    const next = publisher.generation(3, [withdrawal], '2', undefined, {
      minClientVersion: '0.3.0',
      raisedFloor: true,
    });
    const profile = {
      channel: 'staging' as const,
      publicRoots: publisher.roots,
      base: 'https://catalog.example.test',
      clientVersion: '0.2.0',
    };
    const signal = new AbortController().signal;
    for (const item of [first, bridge, next])
      writeFileSync(join(directory, item.asset), item.offline);

    // Each command opens and closes its own history connection.
    function reader(home: string, version = profile.clientVersion) {
      const local = join(directory, home);
      const policy = { ...profile, clientVersion: version };
      const run = (action: CatalogOperation, raw?: string) =>
        runCatalogOperation(action, raw, {
          directory: local,
          cwd: directory,
          signal,
          profile: policy,
        });
      function inspect() {
        const client = createClient(join(local, 'history.db'));
        try {
          const store = createSignedCatalogStore(client.db);
          const authority = readCatalogExecutionAuthority({
            store,
            directory: join(local, 'catalog-objects'),
            policy,
            signal,
            now: Date.now,
            uptimeMs: catalogUptimeMs,
          });
          const check = (provider: string) =>
            assertProviderRouteCatalogTrust(
              client.db,
              { directory: local, provider, route: 'default' },
              policy,
              Date.now,
              signal,
            );
          expect(() => check('private-fixture')).not.toThrow();
          if (authority?.revocations.length)
            expect(() => check('catalog-fixture')).toThrow(ProviderRouteAdmissionError);
          return { authority, ...store.snapshot('staging') };
        } finally {
          client.sqlite.close();
        }
      }
      return { run, inspect };
    }

    function serve(item: Generation, fail?: 'manifest' | 'bundle') {
      const exchange = openCatalogExchange(item.offline);
      const paths: string[] = [];
      vi.mocked(nodeEgressDeps.openConnection).mockImplementation(({ url, method }) => {
        const path = new URL(url).pathname;
        expect(method).toBe('GET');
        paths.push(path);
        const keys = path === '/v1/staging/keys/latest.json';
        const bootstrap = path === '/v1/staging/keys/1.json';
        const manifest = path === '/v1/staging/manifest.json';
        if (!keys && !bootstrap && !manifest)
          expect(path).toBe('/v1/objects/' + item.asset + '.json.gz');
        const failed =
          (manifest && fail === 'manifest') ||
          (!manifest && !keys && !bootstrap && fail === 'bundle');
        const metadata = manifest ? item.manifest : publisher.raisedTrust[bootstrap ? 0 : 1];
        const body =
          keys || bootstrap || manifest
            ? Buffer.from(JSON.stringify(metadata))
            : Buffer.from(String(exchange.bundle), 'base64');
        return Promise.resolve({
          status: failed ? 503 : 200,
          location: undefined,
          dispose: () => undefined,
          body: (async function* () {
            yield await Promise.resolve(body);
          })(),
        });
      });
      return paths;
    }
    return { publisher, first, bridge, next, reader, serve };
  }

  it('commits the floor before either a missing or incompatible manifest, even under a pin', async () => {
    const { first, next, reader, serve } = publication();
    const old = reader('skipped');
    expect((await old.run('import', first.asset)).exit).toBe(0);
    expect((await old.run('pin', digest(first))).exit).toBe(0);
    expect(old.inspect().authority?.selected?.manifest.sequence).toBe(1);
    for (const failure of ['manifest', undefined] as const) {
      const paths = serve(next, failure);
      expect(await old.run('update')).toMatchObject({
        exit: failure ? 1 : 2,
        record: {
          channel: 'staging',
          reason: failure ? 'verification_failed' : 'upgrade_required',
        },
      });
      expect(paths).toEqual(['/v1/staging/keys/latest.json', '/v1/staging/manifest.json']);
      expect(old.inspect()).toMatchObject({
        head: { keySetVersion: 2 },
        latest: { sequence: 1 },
        pinned: { sequence: 1 },
        authority: { executionBlocked: true, revocations: [] },
      });
      expect((await old.run('verify')).record).toMatchObject({ reason: 'revoked' });
      const status = await old.run('status');
      expect(status.record).toMatchObject({
        verified: false,
        trustEpoch: 1,
        minSequence: 2,
        minimumImportSequence: 2,
        downloadPending: false,
        withdrawals: 0,
        keySetVersion: 2,
      });
      expect(status.message).toContain('current key chain');
    }
  });

  it('recovers a skipped bridge with its original manifest and the current complete key chain', async () => {
    const { first, bridge, next, publisher, reader, serve } = publication();
    const healthy = reader('healthy');
    expect((await healthy.run('import', bridge.asset)).exit).toBe(0);
    const skipped = reader('skipped');
    expect((await skipped.run('import', first.asset)).exit).toBe(0);
    expect((await skipped.run('pin', digest(first))).exit).toBe(0);
    serve(next);
    for (const old of [healthy, skipped]) expect((await old.run('update')).exit).toBe(2);
    expect(healthy.inspect().authority).toMatchObject({
      executionBlocked: false,
      revocations: [withdrawal],
      selected: { manifest: { sequence: 2 } },
    });
    expect((await skipped.run('import', bridge.asset)).exit).toBe(1);
    expect(skipped.inspect().authority?.executionBlocked).toBe(true);
    expect((await healthy.run('export', 'recovery.json')).exit).toBe(0);
    expect(openCatalogExchange(readFileSync(join(directory, 'recovery.json')))).toMatchObject({
      keySets: publisher.raisedTrust,
      manifest: bridge.manifest,
    });
    const restored = await skipped.run('import', 'recovery.json');
    expect(restored).toMatchObject({ exit: 0, record: { pinnedManifestSha256: digest(first) } });
    expect(restored.message).toContain('catalog unpin');
    const status = await skipped.run('status');
    expect(status.record).toMatchObject({
      pinnedManifestSha256: digest(first),
      activeManifestSha256: digest(bridge),
      verified: false,
    });
    expect(status.message).toContain('catalog diff ' + digest(bridge));
    expect(skipped.inspect()).toMatchObject({
      active: { sequence: 2 },
      pinned: { sequence: 1 },
      authority: { executionBlocked: true, revocations: [withdrawal] },
    });
    expect((await skipped.run('unpin')).exit).toBe(0);
    expect(skipped.inspect().authority?.selected?.manifest.sequence).toBe(2);
    expect((await skipped.run('pin', digest(first))).exit).toBe(1);
  });

  it('keeps an accepted manifest after failed download, retries it and permits forward correction', async () => {
    const { first, bridge, next, publisher, reader, serve } = publication();
    const upgraded = reader('new', '0.3.0');
    expect((await upgraded.run('import', first.asset)).exit).toBe(0);
    const paths = serve(next, 'bundle');
    expect((await upgraded.run('update')).exit).toBe(1);
    expect(paths.at(-1)).toBe('/v1/objects/' + next.asset + '.json.gz');
    expect(upgraded.inspect()).toMatchObject({
      active: { sequence: 1 },
      latest: { sequence: 3, installedAt: null },
      authority: { executionBlocked: true, revocations: [withdrawal] },
    });
    const status = await upgraded.run('status');
    expect(status.record).toMatchObject({
      minSequence: 2,
      minimumImportSequence: 3,
      downloadPending: true,
      latestManifestSha256: digest(next),
      verified: false,
    });
    expect(status.message).toContain('exact manifest');
    // Even a full current chain cannot restore a lower sequence after admission.
    writeFileSync(
      join(directory, 'recovery.json'),
      JSON.stringify({
        schemaVersion: 1,
        ...openCatalogExchange(bridge.offline),
        keySets: publisher.raisedTrust,
      }),
    );
    expect((await upgraded.run('import', 'recovery.json')).exit).toBe(1);
    expect(upgraded.inspect().latest?.sequence).toBe(3);
    serve(next);
    expect((await upgraded.run('update')).exit).toBe(0);
    expect(upgraded.inspect().active?.sequence).toBe(3);
    const corrected = publisher.generation(4, [withdrawal], '3', undefined, { raisedFloor: true });
    serve(corrected);
    expect((await upgraded.run('update')).exit).toBe(0);
    expect(upgraded.inspect()).toMatchObject({
      active: { sequence: 4 },
      authority: { executionBlocked: false, revocations: [withdrawal] },
    });
  });

  it('reports the required recovery even when the first object fails', async () => {
    const { next, reader, serve } = publication();
    const fresh = reader('empty', '0.3.0');
    const paths = serve(next, 'bundle');
    expect((await fresh.run('update')).exit).toBe(1);
    expect(paths).toContain('/v1/staging/keys/1.json');
    const pending = await fresh.run('status');
    expect(pending.record).toMatchObject({
      status: 'partial',
      activeManifestSha256: null,
      latestManifestSha256: digest(next),
      downloadPending: true,
      withdrawals: 1,
      minimumImportSequence: 3,
    });
    expect(pending.message).toContain('exact manifest');
    vi.mocked(Date.now).mockReturnValue(now + 1000);
    expect((await fresh.run('import', next.asset)).exit).toBe(0);
    expect((await fresh.run('status')).record).toMatchObject({
      admittedAt: now,
      installedAt: now + 1000,
      verified: true,
      downloadPending: false,
      withdrawals: 1,
    });
  });

  it('includes pinned withdrawals in a named diff even on a legacy receipt without its index', async () => {
    const { bridge, reader, publisher, serve } = publication();
    const client = reader('local');
    expect((await client.run('import', bridge.asset)).exit).toBe(0);
    expect((await client.run('pin', digest(bridge))).exit).toBe(0);
    const later = publisher.generation(3);
    serve(later);
    expect((await client.run('update')).exit).toBe(0);
    const stored = createClient(join(directory, 'local', 'history.db'));
    try {
      stored.sqlite.exec('DELETE FROM signed_catalog_withdrawals');
    } finally {
      stored.sqlite.close();
    }
    const diff = await client.run('diff', digest(later));
    expect(diff.record).toMatchObject({ pinned: false, revocations: [withdrawal] });
    expect(diff.record).toHaveProperty('bundledModelsSha256');
    expect(diff.record).not.toHaveProperty('seedSha256');
    expect(client.inspect().authority?.revocations).toEqual([withdrawal]);
  });

  it('renders retained withdrawal labels on one line without changing the structured record', async () => {
    const { first, reader } = publication();
    const client = reader('local');
    expect((await client.run('import', first.asset)).exit).toBe(0);
    const stored = createClient(join(directory, 'local', 'history.db'));
    try {
      stored.sqlite
        .prepare(
          'insert into signed_catalog_withdrawals(channel,epoch,kind,identity,reason) values(?,?,?,?,?)',
        )
        .run('staging', 1, 'model', 'example/default/row\nname', 'integrity');
    } finally {
      stored.sqlite.close();
    }
    const diff = await client.run('diff', digest(first));
    expect(diff.exit).toBe(0);
    expect(diff.message).toContain('Withdrawn model example/default/row name · integrity');
    expect(diff.record).toMatchObject({ revocations: [{ id: 'example/default/row\nname' }] });
  });

  it('does not attest a compatible pin over an unreadable active generation during repair', async () => {
    const { bridge, next, reader, publisher, serve } = publication();
    const old = reader('shared');
    const newer = reader('shared', '0.3.0');
    expect((await old.run('import', bridge.asset)).exit).toBe(0);
    expect((await old.run('pin', digest(bridge))).exit).toBe(0);
    expect((await newer.run('import', next.asset)).exit).toBe(0);
    const correction = publisher.generation(4, [withdrawal], '3', undefined, { raisedFloor: true });
    serve(correction, 'bundle');
    expect((await newer.run('update')).exit).toBe(1);
    expect(() => old.inspect()).toThrow('Client upgrade required');
    const status = await old.run('status');
    expect(status.record).toMatchObject({
      status: 'partial',
      verified: false,
      downloadPending: true,
      minimumImportSequence: 4,
      activeManifestSha256: digest(next),
      pinnedManifestSha256: digest(bridge),
    });
    expect(status.message).toContain('catalog update');
    expect(status.message).not.toContain('catalog unpin');
    expect((await old.run('verify')).exit).toBe(2);
    serve(correction);
    expect((await old.run('update')).exit).toBe(0);
    expect((await old.run('verify')).exit).toBe(0);
    expect(old.inspect().authority?.executionBlocked).toBe(false);
  });

  it('distinguishes an incompatible pin or requested digest from a compatible latest installation', async () => {
    const { publisher, next, reader, serve } = publication();
    const old = reader('shared');
    const newer = reader('shared', '0.3.0');
    expect((await newer.run('import', next.asset)).exit).toBe(0);
    expect((await newer.run('pin', digest(next))).exit).toBe(0);
    const corrected = publisher.generation(4, [withdrawal], '3', undefined, { raisedFloor: true });
    serve(corrected);
    expect((await newer.run('update')).exit).toBe(0);
    const status = await old.run('status');
    expect(status.record).toMatchObject({
      status: 'partial',
      verified: false,
      compatibleActiveManifestSha256: digest(corrected),
      pinnedManifestSha256: digest(next),
    });
    expect(status.message).toContain(digest(next));
    expect(status.message).toContain('catalog diff ' + digest(corrected));
    expect(status.message).toContain('catalog unpin');
    expect((await old.run('verify')).exit).toBe(2);
    const diff = await old.run('diff', digest(corrected));
    expect(diff.exit).toBe(0);
    expect(diff.message).toContain('Withdrawn route catalog-fixture/default · security');
    expect(diff.message).not.toContain('no published changes');
    expect((await old.run('unpin')).exit).toBe(0);
    expect((await old.run('verify')).exit).toBe(0);
    for (const action of ['diff', 'pin'] as const) {
      const historical = await old.run(action, digest(next));
      expect(historical.exit).toBe(2);
      expect(historical.message).toContain(digest(next));
      expect(historical.message).not.toContain('catalog unpin');
      expect(historical.message).not.toContain('before using the signed catalog');
      expect(historical.record).toMatchObject({
        requestedManifestSha256: digest(next),
        compatibleActiveManifestSha256: digest(corrected),
      });
    }
    expect((await old.run('verify')).exit).toBe(0);
  });

  it.each(['installed', 'pending', 'first download'] as const)(
    'reports the accepted watermark to a returning older reader after a newer %s manifest',
    async (state) => {
      const { bridge, next, reader, serve } = publication();
      const old = reader('shared');
      const newer = reader('shared', '0.3.0');
      if (state !== 'first download') {
        expect((await old.run('import', bridge.asset)).exit).toBe(0);
        expect((await old.run('pin', digest(bridge))).exit).toBe(0);
      }
      if (state === 'installed') {
        expect((await newer.run('import', next.asset)).exit).toBe(0);
      } else {
        serve(next, 'bundle');
        expect((await newer.run('update')).exit).toBe(1);
      }
      for (const action of ['status', 'verify'] as const) {
        const result = await old.run(action);
        expect(result.exit).toBe(action === 'status' ? 0 : 2);
        expect(result.record).toMatchObject({
          status: action === 'status' ? 'partial' : 'refused',
          reason: 'upgrade_required',
          incompatibleLocalManifest: true,
          verified: false,
          trustEpoch: 1,
          minSequence: 2,
          minimumImportSequence: 3,
          latestManifestSha256: digest(next),
          acceptedEpoch: 1,
          acceptedSequence: 3,
          keySetVersion: 2,
          pinnedManifestSha256: state === 'first download' ? null : digest(bridge),
          downloadPending: state !== 'installed',
        });
        expect(result.message).toContain('already accepted 1/3');
        expect(result.message).toContain('Upgrade');
        expect(result.message).not.toMatch(/catalog status|catalog import|catalog unpin/u);
      }
      expect(() => old.inspect()).toThrow('Client upgrade required');
      expect((await old.run('export', 'refused.json')).exit).toBe(
        state === 'first download' ? 1 : 2,
      );
      expect((await old.run('import', bridge.asset)).exit).toBe(1);
      expect((await newer.run('status')).record).toMatchObject({
        latestManifestSha256: digest(next),
        minimumImportSequence: 3,
        withdrawals: 1,
      });
    },
  );

  it('does not export a generation that omits a known withdrawal', async () => {
    const { bridge, publisher, reader, serve } = publication();
    const old = reader('held');
    expect((await old.run('import', bridge.asset)).exit).toBe(0);
    const incomplete = publisher.generation(3, [], '1', undefined, { raisedFloor: true });
    serve(incomplete);
    expect((await old.run('update')).exit).toBe(0);
    expect(old.inspect().authority?.revocations).toEqual([withdrawal]);
    expect(await old.run('export', 'unsafe.json')).toMatchObject({
      exit: 2,
      record: { reason: 'withdrawals_missing' },
    });
    expect(existsSync(join(directory, 'unsafe.json'))).toBe(false);
  });

  it('pins only stable, keeps roots on a mirror and refuses absent profiles', async () => {
    const mirror = 'https://mirror.example.test';
    expect(catalogChannelProfile('staging', mirror)).toBeUndefined();
    const stable = catalogChannelProfile('stable');
    expect(new Set(stable?.publicRoots).size).toBe(3);
    expect(catalogChannelProfile('stable', mirror)).toEqual({
      ...stable,
      base: mirror,
      setupOnly: true,
    });
    const access = { directory, cwd: directory, signal: new AbortController().signal };
    expect((await runCatalogOperation('status', undefined, access)).record).toMatchObject({
      status: 'partial',
      reason: 'unconfigured',
      source: 'shipped_seed',
    });
    expect((await runCatalogOperation('update', undefined, access)).exit).toBe(2);
    expect(nodeEgressDeps.resolveHost).not.toHaveBeenCalled();
  });
});
