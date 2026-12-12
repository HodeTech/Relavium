import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import {
  createClient,
  createRoutePriceOverrideStore,
  createRouteSpendStore,
  createSignedCatalogStore,
  runMigrations,
  type EgressDeps,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { CostTracker, FallbackChain } from '@relavium/llm';
import { canonicalJson } from '@relavium/shared';
import { CatalogBundleV1Schema } from '@relavium/shared/signed-catalog';
import {
  ProviderDefinitionV1Schema,
  providerRouteCoordinates,
} from '@relavium/shared/provider-definition';
import { describe, expect, it, vi } from 'vitest';

import { globalConfigDir } from '../../config/paths.js';
import { preparePermissionState } from '../tool-host/fs-native-metadata.js';
import { openSessionStore } from '../../history/session-open.js';
import {
  BROWSE_CATALOG_PROVIDERS,
  createPortableProviderSetup,
} from '../../home/portable-provider-setup.js';
import type { NativePromptFlow } from '../../render/tui/native-prompt-channel.js';
import * as osKeychain from '../../secrets/os-keychain.js';
import { createProviderResolver } from '../providers.js';
import * as routeDiscovery from '../../providers/route-discovery.js';
import {
  admitProviderRoute,
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../../providers/approved-route.js';
import { prepareProviderRouteReview } from '../../providers/route-preview.js';
import { approvedPriceScope } from '../../providers/route-pricing.js';
import { createGovernedRouteAdapter } from '../../providers/route-spending.js';
import { sha256 } from './catalog-bundle.js';
import { updateSignedCatalog } from './catalog-download.js';
import {
  catalogUptimeMs,
  exportInstalledCatalog,
  installCatalogParts,
  installOfflineCatalog,
  pinInstalledCatalog,
  readCatalogExecutionAuthority,
  readInstalledCatalog,
  type CatalogInstallContext,
} from './catalog-install.js';
import * as catalogProfile from './catalog-profile.js';
import { KEY_SET_TYPE, MANIFEST_TYPE } from './catalog-signatures.js';
import { openCatalogExchange } from './catalog-verifier.js';
import { readCatalogConnectionOffers } from './connection-offers.js';
import { projectCatalogDirectory } from './public-directory.js';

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

function stagingPublisher(offersChat = false) {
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
    qualification: {
      streaming?: boolean;
      contextTokens?: number;
      outputTokens?: number;
      alsoSignWithSuccessor?: boolean;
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
      [
        publisher.privateKey,
        ...(qualification.alsoSignWithSuccessor ? [replacement.privateKey] : []),
      ],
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
    client: ReturnType<typeof createClient>,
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
      client,
    );
  } finally {
    client.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

function readPublisherFixtureRoots(assets: URL): readonly string[] {
  const value: unknown = JSON.parse(readFileSync(new URL('roots.json', assets), 'utf8'));
  const roots =
    typeof value === 'object' && value !== null && 'publicRoots' in value
      ? value.publicRoots
      : undefined;
  if (!Array.isArray(roots)) throw new Error('Missing fixture roots.');
  const pins: unknown[] = roots;
  return pins.map((pin) => {
    if (typeof pin !== 'string') throw new Error('Invalid fixture root.');
    return pin;
  });
}

describe('verified catalog install', () => {
  it('installs the schema-qualified independent publisher exchange with fixture root pins', async () => {
    await withCatalog(async (context) => {
      const assets = new URL('./fixtures/qualified-publisher-v1/', import.meta.url);
      const transfer = readFileSync(new URL('offline.json', assets));
      const ctx: CatalogInstallContext = {
        ...context,
        policy: {
          channel: 'staging',
          clientVersion: '0.2.0',
          publicRoots: readPublisherFixtureRoots(assets),
        },
        qualifiedSeedManifestSha256:
          '3ed719646e8bb5fdc9d5a7b9d1735af12ea966be64a4763fa6329d9006ebcd4a',
      };
      await expect(installOfflineCatalog(ctx, transfer)).resolves.toMatchObject({
        manifestSha256: ctx.qualifiedSeedManifestSha256,
        channel: 'staging',
        sequence: 1,
      });
      expect(readCatalogExecutionAuthority(ctx)).toMatchObject({
        active: { manifest: { sequence: 1 } },
      });
      expect(await readInstalledCatalog(ctx)).toMatchObject({ canExecute: true });
    });
  });

  it.each(['operator', 'legacy'] as const)(
    'retains %s origin and recipient when a release claims the same slug',
    async (origin) => {
      await withCatalog(async (ctx, publisher, client) => {
        const drafts = createProviderDraftStore(client.db);
        const privateDefinition = {
          schema_version: 1,
          id: 'catalog-fixture',
          name: 'Private',
          protocol: 'openai-chat',
          base_url: 'https://private.example.test/v1',
          auth: { mode: 'bearer' },
        };
        const staged = drafts.stage(privateDefinition);
        if (staged.kind !== 'created') throw new Error('Missing private fixture.');
        if (origin === 'legacy')
          client.sqlite
            .prepare('DELETE FROM provider_draft_origins WHERE provider_id = ?')
            .run(privateDefinition.id);
        const original = drafts.get(privateDefinition.id);
        expect(original).toMatchObject({ origin, catalogManaged: false });
        const installed = await installOfflineCatalog(ctx, publisher.generation(1).offline);
        expect(drafts.get(privateDefinition.id)).toEqual(original);
        expect(drafts.catalogManagedIds()).toContain(privateDefinition.id);
        expect(ctx.store.providerScopeRecorded(ctx.policy.channel, installed.manifestSha256)).toBe(
          true,
        );
        await installOfflineCatalog(
          ctx,
          publisher.generation(2, [
            { kind: 'provider', id: privateDefinition.id, reason: 'security' },
          ]).offline,
        );
        const reopened = createProviderDraftStore(client.db);
        expect(reopened.get(privateDefinition.id)).toEqual(original);
        expect(reopened.catalogManagedIds()).toContain(privateDefinition.id);
      });
    },
  );

  it('consumes a stream-qualified publication and rechecks qualification and price before dispatch', async () => {
    const publisher = stagingPublisher(true);
    const first = publisher.generation(1);
    const exchange = openCatalogExchange(first.offline);
    if (!Array.isArray(exchange.keySets)) throw new Error('Missing fixture key set.');
    const bootstrap: unknown = exchange.keySets[0];
    const binary = Buffer.from(String(exchange.bundle), 'base64');
    const hash = sha256(binary);
    const directory = mkdtempSync(join(tmpdir(), 'relavium-catalog-route-'));
    const manifestSha256 = sha256(Buffer.from(first.manifest.payload, 'base64url'));
    const db = createClient(join(directory, 'history.db'));
    const history = createRouteSpendStore(db.db);
    const profile = {
      channel: 'staging' as const,
      base: 'https://catalog.example.test',
      clientVersion: '0.2.0',
      publicRoots: publisher.roots,
    };
    let clock = now;
    let elapsed = 10_000;
    let attempts = 0;
    let lastValidator: string | undefined;
    let calls = 0;
    const transport: EgressDeps = {
      resolveHost: () => Promise.resolve(['93.184.215.14']),
      openConnection(request) {
        const path = new URL(request.url).pathname;
        if (request.method === 'POST') {
          calls += 1;
          expect(path).toBe('/v1/chat/completions');
          return response(
            200,
            Buffer.from(
              JSON.stringify({
                id: 'controlled',
                model: 'Lab/Model',
                choices: [
                  {
                    index: 0,
                    message: { role: 'assistant', content: 'ready' },
                    finish_reason: 'stop',
                  },
                ],
                usage: {
                  prompt_tokens: 4,
                  prompt_tokens_details: { cached_tokens: 0 },
                  completion_tokens: 2,
                  total_tokens: 6,
                },
              }),
            ),
            { 'content-type': 'application/json' },
          );
        }
        attempts += 1;
        expect(request.headers).toMatchObject({ 'user-agent': 'relavium-catalog/1' });
        if (attempts === 1) return response(429, Buffer.alloc(0), { 'retry-after': '30' });
        if (path.endsWith('/keys/latest.json'))
          return response(200, Buffer.from(JSON.stringify(bootstrap)));
        if (path.endsWith('/manifest.json')) {
          lastValidator = request.headers?.['if-none-match'];
          return response(200, Buffer.from(JSON.stringify(exchange.manifest)), {
            etag: '"fixture"',
          });
        }
        expect(path).toBe('/v1/objects/' + hash + '.json.gz');
        return response(200, binary);
      },
    };
    function response(status: number, body: Buffer, headers = {}) {
      return Promise.resolve({
        status,
        headers,
        location: undefined,
        dispose: () => undefined,
        body: (async function* () {
          yield await Promise.resolve(body);
        })(),
      });
    }
    try {
      runMigrations(db.db);
      const pending = CatalogBundleV1Schema.parse(JSON.parse(gunzipSync(binary).toString('utf8')))
        .providers[0];
      if (pending === undefined) throw new Error('Missing publisher provider definition.');
      const drafts = createProviderDraftStore(db.db);
      expect(drafts.stage(pending, { catalogManaged: true })).toMatchObject({
        kind: 'created',
        draft: { catalogManaged: true, origin: 'catalog' },
      });
      const context: CatalogInstallContext = {
        directory: join(directory, 'catalog-objects'),
        store: createSignedCatalogStore(db.db),
        policy: { ...profile, clientVersion: '0.2.0' },
        qualifiedSeedManifestSha256: manifestSha256,
        now: () => clock,
        uptimeMs: () => elapsed,
        signal: new AbortController().signal,
      };
      const source = { base: profile.base, transport };
      await expect(updateSignedCatalog(context, source)).rejects.toMatchObject({
        retryAt: now + 30_000,
      });
      await expect(updateSignedCatalog(context, source)).rejects.toMatchObject({
        retryAt: now + 30_000,
      });
      expect(attempts).toBe(1);
      clock += 30_000;
      elapsed += 30_000;
      await expect(updateSignedCatalog(context, source)).resolves.toMatchObject({ manifestSha256 });
      expect(drafts.get(pending.id)?.catalogManaged).toBe(true);
      expect(context.store.providerScopeRecorded(profile.channel, manifestSha256)).toBe(true);
      expect(drafts.stage(pending).kind).toBe('conflict');
      const complete = await readInstalledCatalog(context);
      const definition = complete?.bundle.providers[0];
      if (complete === undefined || definition === undefined)
        throw new Error('Missing fixture definition.');
      const reviewed = prepareProviderRouteReview(definition, 'default');
      const route = providerRouteCoordinates(definition, 'default');
      if (reviewed === undefined || route === undefined) throw new Error('Missing fixture route.');
      const common = {
        operation: 'generate' as const,
        route,
        definition,
        discovery: undefined,
        limits: undefined,
        providerUuid: 'catalog-fixture-account',
        draftRevision: 1,
        definitionSha256: sha256(Buffer.from(canonicalJson(definition), 'utf8')),
        routeKey: reviewed.routeKey,
        approvalRevision: 1,
        keyBindingRevision: 1,
        credentialSource: 'keychain' as const,
        assertCurrent: (signal: AbortSignal) => signal.throwIfAborted(),
        assertSnapshot: () => undefined,
        startConnection: <T>(signal: AbortSignal, start: () => Promise<T>) => {
          signal.throwIfAborted();
          return start();
        },
        readCredential: () => Promise.resolve('synthetic-fixture-key'),
      };
      const holder = 'a'.repeat(64);
      const adapter = createGovernedRouteAdapter(common, 'Lab/Model', {
        directory,
        ownerScopeSha256: holder,
        clock: () => clock,
        uptimeMs: () => elapsed,
        catalogProfile: profile,
        transport,
      });
      if (adapter === undefined) throw new Error('No adapter for the fixture route.');
      const tracker = new CostTracker();
      const chain = new FallbackChain([{ provider: adapter, model: 'Lab/Model', maxAttempts: 1 }], {
        keyFor: () => '',
        costTracker: tracker,
        sleep: () => Promise.resolve(),
      });
      const request = { model: 'Lab/Model', maxTokens: 16, messages: [] };
      await chain.generate(request);
      expect(calls).toBe(1);
      expect(tracker.cumulativeCostMicrocents).toBe(600);
      expect(history.readUsdExposure(holder)).toMatchObject([{ status: 'settled', realized: 600 }]);
      const retirement = Math.max(Date.now(), clock) + 86_400_000;
      const retirementDefinition = {
        ...definition,
        models: (definition.models ?? []).map((row) => ({
          ...row,
          retires_at: new Date(retirement).toISOString(),
        })),
      };
      let dispatchClockReads: number | undefined;
      const retiring = createGovernedRouteAdapter(
        {
          ...common,
          definition: retirementDefinition,
          definitionSha256: sha256(Buffer.from(canonicalJson(retirementDefinition), 'utf8')),
          startConnection: (signal, start) => {
            signal.throwIfAborted();
            dispatchClockReads = 0;
            try {
              return start();
            } finally {
              dispatchClockReads = undefined;
            }
          },
        },
        'Lab/Model',
        {
          directory,
          ownerScopeSha256: holder,
          clock: () => {
            if (dispatchClockReads === undefined) return clock;
            dispatchClockReads += 1;
            return dispatchClockReads === 1 ? clock : retirement;
          },
          uptimeMs: () => elapsed,
          catalogProfile: profile,
          transport,
        },
      );
      if (retiring === undefined) throw new Error('No adapter for the scheduled model.');
      const retirementChain = new FallbackChain(
        [{ provider: retiring, model: 'Lab/Model', maxAttempts: 1 }],
        { keyFor: () => '', costTracker: tracker, sleep: () => Promise.resolve() },
      );
      await expect(retirementChain.generate(request)).rejects.toMatchObject({
        llmError: { code: 'model_retired' },
      });
      expect(calls).toBe(1);
      expect(tracker.cumulativeCostMicrocents).toBe(600);

      clock -= 1;
      await expect(chain.generate(request)).rejects.toThrow();
      expect(calls).toBe(1);
      clock += 26 * 3_600_000;
      const requiresTariff = new FallbackChain(
        [{ provider: adapter, model: 'Lab/Model', maxAttempts: 1 }],
        {
          keyFor: () => '',
          sleep: () => Promise.resolve(),
          preAttempt: (info) => {
            if (info.scopedSpend?.unit !== 'USD')
              throw new Error('This request requires verified pricing.');
          },
        },
      );
      await expect(requiresTariff.generate(request)).rejects.toThrow();
      expect(calls).toBe(1);
      clock -= 26 * 3_600_000 - 1;
      await writeFile(join(context.directory, hash), 'torn');
      await expect(chain.generate(request)).rejects.toThrow();
      expect(calls).toBe(1);
      const providerUuid = randomUUID();
      db.sqlite
        .prepare(
          'INSERT INTO operator_provider_identities (id, provider_slug, created_at) VALUES (?, ?, ?)',
        )
        .run(providerUuid, definition.id, clock);
      const price = complete.bundle.prices[0];
      if (price === undefined) throw new Error('Missing tariff fixture.');
      const managed = {
        ...common,
        providerUuid,
        catalogManaged: drafts.get(definition.id)?.catalogManaged === true,
      };
      createRoutePriceOverrideStore(db.db).replace(
        approvedPriceScope(managed, request.model),
        price,
        undefined,
        clock,
        () => undefined,
      );
      const runtime = {
        directory,
        ownerScopeSha256: holder,
        clock: () => clock,
        uptimeMs: () => elapsed,
        catalogProfile: profile,
        transport,
      };
      const withOperatorTariff = createGovernedRouteAdapter(managed, request.model, runtime);
      if (withOperatorTariff === undefined) throw new Error('Missing catalog-managed adapter.');
      const modelChain = (provider: typeof adapter) =>
        new FallbackChain([{ provider, model: request.model, maxAttempts: 1 }], {
          keyFor: () => '',
          sleep: () => Promise.resolve(),
        });
      await expect(modelChain(withOperatorTariff).generate(request)).rejects.toThrow();
      expect(calls).toBe(1);

      const independent = { ...definition, id: 'independent-account' };
      const independentRoute = providerRouteCoordinates(independent, 'default');
      const independentReview = prepareProviderRouteReview(independent, 'default');
      if (independentRoute === undefined || independentReview === undefined)
        throw new Error('Missing independent route.');
      const standalone = createGovernedRouteAdapter(
        {
          ...common,
          definition: independent,
          route: independentRoute,
          routeKey: independentReview.routeKey,
        },
        request.model,
        runtime,
      );
      if (standalone === undefined) throw new Error('Missing independent adapter.');
      await expect(modelChain(standalone).generate(request)).resolves.toMatchObject({
        content: [{ type: 'text', text: 'ready' }],
      });
      expect(calls).toBe(2);
      await expect(updateSignedCatalog(context, source)).resolves.toMatchObject({ manifestSha256 });
      expect(lastValidator).toBeUndefined();
      // The same adapter is retained by an active chat. A newer signed
      // generation cannot leave its old qualified bounds or capability usable.
      await installOfflineCatalog(
        context,
        publisher.generation(2, [], '1', undefined, { contextTokens: 4096, outputTokens: 128 })
          .offline,
      );
      await expect(chain.generate(request)).rejects.toThrow();
      expect(calls).toBe(2);
      await installOfflineCatalog(
        context,
        publisher.generation(3, [], '1', undefined, { streaming: false }).offline,
      );
      await expect(chain.generate(request)).rejects.toThrow();
      expect(calls).toBe(2);
    } finally {
      db.sqlite.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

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

  it('records provider scope when an earlier verified installation is pinned', async () => {
    await withCatalog(async (ctx, publisher, client) => {
      const prior = publisher.generation(1);
      const selected = await installOfflineCatalog(ctx, prior.offline);
      await installOfflineCatalog(ctx, publisher.generation(2).offline);
      client.sqlite
        .prepare('UPDATE signed_catalog_receipts SET provider_scope_recorded = 0 WHERE sha256 = ?')
        .run(selected.manifestSha256);
      expect(ctx.store.providerScopeRecorded(ctx.policy.channel, selected.manifestSha256)).toBe(
        false,
      );
      await pinInstalledCatalog(ctx, selected.manifestSha256);
      expect(ctx.store.providerScopeRecorded(ctx.policy.channel, selected.manifestSha256)).toBe(
        true,
      );
      await writeFile(join(ctx.directory, prior.asset), 'torn fixture', 'utf8');
      expect(readCatalogExecutionAuthority(ctx)).toMatchObject({
        executionBlocked: true,
        unknownProviderScope: false,
      });
    });
  });

  it.skipIf(process.platform === 'win32')(
    'honors newly retained route withdrawals during discovery without any bundle',
    async () => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-withdrawn-discovery-'));
      const session = openSessionStore(home);
      const directory = globalConfigDir(home);
      try {
        await preparePermissionState();
        const publisher = stagingPublisher();
        const profile = {
          channel: 'staging' as const,
          publicRoots: publisher.roots,
          base: 'https://catalog.example.test',
          clientVersion: '0.2.0',
        };
        const signal = new AbortController().signal;
        const store = createSignedCatalogStore(session.db);
        const definition = ProviderDefinitionV1Schema.parse({
          schema_version: 1,
          id: 'catalog-fixture',
          name: 'Fixture',
          protocol: 'openai-chat',
          base_url: 'http://127.0.0.1:11434/v1',
          auth: { mode: 'none' },
          discovery: { enabled: true },
        });
        const drafts = createProviderDraftStore(session.db, () => now);
        const staged = drafts.stage(definition);
        const reviewed = prepareProviderRouteReview(definition, 'default');
        if (staged.kind !== 'created' || reviewed === undefined)
          throw new Error('Missing fixture draft.');
        const draft = staged.draft;
        await expect(
          drafts.approveRoute({
            provider: definition.id,
            route: 'default',
            routeKey: reviewed.routeKey,
            definitionSha256: draft.definitionSha256,
            draftRevision: draft.revision,
            expectedApprovalRevision: null,
            authority: { kind: 'interactive', credentialSource: 'none' },
          }),
        ).resolves.toMatchObject({ kind: 'approved' });
        const admit = () =>
          admitProviderRoute(
            {
              home,
              directory,
              cwd: home,
              provider: definition.id,
              route: 'default',
              operation: 'discover',
              env: {},
            },
            { catalogProfile: profile, now: () => now },
          );
        const existing = admit();
        await expect(
          existing.startConnection(signal, () => Promise.resolve('entered')),
        ).resolves.toBe('entered');
        const context = {
          directory: join(directory, 'catalog-objects'),
          store,
          policy: profile,
          now: () => now,
          signal,
        };
        const pending = async (sequence: number, revocations: readonly object[]) => {
          const exchange = openCatalogExchange(publisher.generation(sequence, revocations).offline);
          await expect(
            installCatalogParts(context, {
              keySets: exchange.keySets,
              manifest: () => Promise.resolve({ envelope: exchange.manifest }),
              download: () => Promise.reject(new Error('Fixture object unavailable')),
            }),
          ).rejects.toThrow('Fixture object unavailable');
        };
        await pending(1, [
          { kind: 'route', id: 'catalog-fixture/another-route', reason: 'security' },
        ]);
        expect(() => existing.assertCurrent(signal)).not.toThrow();
        await expect(
          existing.startConnection(signal, () => Promise.resolve('entered')),
        ).resolves.toBe('entered');
        await pending(2, [
          { kind: 'route', id: 'catalog-fixture/default', reason: 'security' },
          { kind: 'provider', id: 'other-fixture', reason: 'security' },
        ]);
        const expectWithdrawal = (read: () => unknown) => {
          try {
            read();
          } catch (error) {
            expect(error).toBeInstanceOf(ProviderRouteAdmissionError);
            expect(error).toMatchObject({ reason: 'route_withdrawn' });
            return;
          }
          throw new Error('Expected the signed withdrawal to refuse discovery');
        };
        expectWithdrawal(admit);
        expectWithdrawal(() => existing.assertCurrent(signal));
        expectWithdrawal(() =>
          existing.startConnection(signal, () => {
            throw new Error('Unexpected attempt to open a withdrawn route');
          }),
        );
        const offers = await readCatalogConnectionOffers(session.db, directory, signal, profile);
        expect(offers).toMatchObject({
          state: 'missing',
          definitions: [],
        });
        expect(new Set(offers.blockedProviderIds)).toEqual(
          new Set([definition.id, 'other-fixture']),
        );
        const entry = {
          id: definition.id,
          name: definition.name,
          modelCount: 1,
          publishedModels: 1,
        };
        expect(
          projectCatalogDirectory(offers, [
            entry,
            { ...entry, id: 'other-fixture' },
            { ...entry, id: 'independent' },
          ]),
        ).toEqual([{ ...entry, id: 'independent', verified: false }]);
      } finally {
        session.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32').each(['review', 'key'] as const)(
    'refuses a catalog setup that is withdrawn during %s',
    async (phase) => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-setup-withdrawal-'));
      const session = openSessionStore(home);
      const publisher = stagingPublisher();
      const signal = new AbortController().signal;
      const policy = {
        channel: 'staging',
        publicRoots: publisher.roots,
        base: 'https://catalog.example.test',
        clientVersion: '0.2.0',
      } satisfies catalogProfile.CatalogChannelProfile;
      const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const writeKey = vi.fn();
      const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
        get: () => null,
        set: writeKey,
        delete: () => false,
      });
      try {
        const context = {
          directory: join(globalConfigDir(home), 'catalog-objects'),
          store: createSignedCatalogStore(session.db),
          policy,
          now: Date.now,
          uptimeMs: catalogUptimeMs,
          signal,
        };
        await installOfflineCatalog(context, publisher.generation(1).offline);
        const withdraw = async () => {
          const candidate = publisher.generation(2, [
            { kind: 'route', id: 'catalog-fixture/default', reason: 'security' },
          ]);
          const exchange = openCatalogExchange(candidate.offline);
          await expect(
            installCatalogParts(context, {
              keySets: exchange.keySets,
              manifest: () => Promise.resolve({ envelope: exchange.manifest }),
              download: () => Promise.reject(new Error('Fixture object unavailable')),
            }),
          ).rejects.toThrow('Fixture object unavailable');
        };
        const messages: string[] = [];
        const password = vi.fn(async () => {
          expect(phase).toBe('key');
          await withdraw();
          return 'synthetic-fixture-key';
        });
        const flow: NativePromptFlow = {
          begin: () => signal,
          end: () => Promise.resolve(),
          cancel: () => undefined,
          note: (message) => {
            messages.push(message);
          },
          busy: () => undefined,
          confirm: () => Promise.reject(new Error('Unexpected confirmation')),
          text: () => Promise.reject(new Error('Unexpected manual entry')),
          pick: async ({ load }) => {
            expect(await load('catalog-fixture', false, signal)).toEqual({
              options: [
                {
                  value: 'catalog-fixture',
                  label: 'Catalog fixture',
                  hint: 'Account setup · chat verification pending',
                },
              ],
            });
            return 'catalog-fixture';
          },
          password,
          select: async ({ message }) => {
            expect(message).toBe('Connect to Catalog fixture?');
            if (phase === 'review') await withdraw();
            return 'continue';
          },
        };
        const setup = createPortableProviderSetup({
          db: session.db,
          home,
          cwd: home,
          now: Date.now,
          env: {},
          providers: createProviderResolver({}, undefined, { reviewedRoutes: { home, cwd: home } }),
          size: () => ({ cols: 100, rows: 35 }),
          writeDefault: () =>
            Promise.reject(new Error('Withdrawal cannot change the chat default')),
        });
        expect(
          await setup.open(BROWSE_CATALOG_PROVIDERS, {
            flow,
            prompt: flow,
            signal,
            assertAdmitting: () => signal.throwIfAborted(),
          }),
        ).toBeUndefined();
        expect(password).toHaveBeenCalledTimes(phase === 'review' ? 0 : 1);
        expect(writeKey).not.toHaveBeenCalled();
        expect(messages.at(-1)).toBe(
          'The signed catalog withdrew this route. Choose another connection.',
        );
        const approval = createProviderDraftStore(session.db).inspect(
          'catalog-fixture',
          'default',
        )?.approval;
        if (phase === 'review') expect(approval).toBeUndefined();
        else expect(approval?.revision).toBe(1);
      } finally {
        keychain.mockRestore();
        profile.mockRestore();
        clock.mockRestore();
        session.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === 'win32').each(['verified', 'unchecked', 'withdrawn'] as const)(
    'checks hosted default selection with a %s connection',
    async (scenario) => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-catalog-hosted-chat-'));
      const session = openSessionStore(home);
      const publisher = stagingPublisher(true);
      const signal = new AbortController().signal;
      const policy = {
        channel: 'staging',
        publicRoots: publisher.roots,
        base: 'https://catalog.example.test',
        clientVersion: '0.2.0',
      } satisfies catalogProfile.CatalogChannelProfile;
      const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
      const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
      const keychain = vi.spyOn(osKeychain, 'createOsKeychainStore').mockReturnValue({
        get: () => 'fixture-hosted-api-key',
        set: () => undefined,
        delete: () => false,
      });
      const discovery = vi
        .spyOn(routeDiscovery, 'discoverApprovedProviderModels')
        .mockImplementation(async (connection, signal) => {
          connection.assertCurrent(signal);
          expect(await connection.readCredential?.(signal)).toBe('fixture-hosted-api-key');
          return scenario === 'unchecked'
            ? { kind: 'unsupported' }
            : { kind: 'complete', models: [{ id: 'Lab/Model', capabilities: {} }] };
        });
      try {
        const generation = publisher.generation(1);
        const context = {
          directory: join(globalConfigDir(home), 'catalog-objects'),
          store: createSignedCatalogStore(session.db),
          policy,
          now: Date.now,
          uptimeMs: catalogUptimeMs,
          signal,
          qualifiedSeedManifestSha256: sha256(Buffer.from(generation.manifest.payload, 'base64')),
        };
        await installOfflineCatalog(context, generation.offline);
        const actions =
          scenario === 'unchecked'
            ? ['continue', 'done']
            : ['continue', 'model', 'Lab/Model', 'use'];
        const notes: string[] = [];
        let published = false;
        const flow: NativePromptFlow = {
          begin: () => signal,
          end: () => Promise.resolve(),
          cancel: () => undefined,
          note: (message) => notes.push(message),
          busy: () => undefined,
          confirm: () => Promise.reject(new Error('Unexpected confirmation')),
          text: () => Promise.reject(new Error('Unexpected manual entry')),
          pick: () => Promise.resolve('catalog-fixture'),
          password: () => Promise.resolve('fixture-hosted-api-key'),
          select: ({ message, options }) => {
            if (scenario === 'unchecked' && message === 'Catalog fixture API key saved')
              expect(options.map(({ value }) => value)).toEqual(['done']);
            const action = actions.shift();
            if (action === undefined) throw new Error('Unexpected setup screen');
            expect(
              options.map(({ value }) => value),
              message,
            ).toContain(action);
            return Promise.resolve(action);
          },
        };
        const setup = createPortableProviderSetup({
          db: session.db,
          home,
          cwd: home,
          now: Date.now,
          env: {},
          providers: createProviderResolver({}, undefined, { reviewedRoutes: { home, cwd: home } }),
          size: () => ({ cols: 100, rows: 35 }),
          writeDefault: async (model, provider, assertAdmitting, deployment) => {
            if (scenario === 'withdrawn')
              await installOfflineCatalog(
                context,
                publisher.generation(2, [
                  { kind: 'model', id: 'catalog-fixture/default/Lab/Model', reason: 'security' },
                ]).offline,
              );
            assertAdmitting();
            published = true;
            expect({ model, provider, deployment }).toMatchObject({
              model: 'Lab/Model',
              provider: 'catalog-fixture',
              deployment: { route: 'default', model: 'Lab/Model' },
            });
            return Promise.resolve({ kind: 'saved', durability: 'confirmed' });
          },
        });
        const outcome = await setup.open(BROWSE_CATALOG_PROVIDERS, {
          flow,
          prompt: flow,
          signal,
          assertAdmitting: () => signal.throwIfAborted(),
        });
        expect(actions).toEqual([]);
        expect(published).toBe(scenario === 'verified');
        if (scenario === 'verified')
          expect(outcome).toEqual({
            kind: 'account-setup',
            status: 'ready',
            defaultChoice: { kind: 'saved', durability: 'confirmed' },
          });
        else if (scenario === 'unchecked')
          expect(outcome).toEqual({ kind: 'account-setup', status: 'incomplete' });
        else {
          expect(outcome).toBeUndefined();
          expect(notes).toContain(
            'The connection changed. Reopen it to review the destination and key.',
          );
          const input = {
            directory: globalConfigDir(home),
            provider: 'catalog-fixture',
            route: 'default',
          };
          expect(() =>
            assertProviderRouteCatalogTrust(
              session.db,
              { ...input, model: 'Another/Model' },
              policy,
              Date.now,
              signal,
            ),
          ).not.toThrow();
          expect(() =>
            assertProviderRouteCatalogTrust(
              session.db,
              { ...input, model: 'Lab/Model' },
              policy,
              Date.now,
              signal,
            ),
          ).toThrow(ProviderRouteAdmissionError);
        }
      } finally {
        discovery.mockRestore();
        keychain.mockRestore();
        profile.mockRestore();
        clock.mockRestore();
        session.close();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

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
      const successor = openCatalogExchange(publisher.generation(3).offline);
      await expect(
        installCatalogParts(ctx, {
          keySets: successor.keySets,
          manifest: () => Promise.resolve({ envelope: successor.manifest }),
          download: () => Promise.reject(new Error('Successor incomplete')),
        }),
      ).rejects.toThrow('Successor incomplete');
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
      const reviewed =
        provider === undefined ? undefined : prepareProviderRouteReview(provider, 'default');
      if (reviewed === undefined) throw new Error('Missing fixture route.');
      const routeKey = reviewed.routeKey;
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
        const reviewed =
          provider === undefined ? undefined : prepareProviderRouteReview(provider, 'default');
        if (reviewed === undefined) throw new Error('Missing fixture route.');
        const routeKey = reviewed.routeKey;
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

  it('retains the observed price floor across a withdrawn price record and reintroduction', async () => {
    await withCatalog(async (context, publisher) => {
      let clock = now;
      const ctx = { ...context, now: () => clock };
      const first = publisher.generation(1);
      await installOfflineCatalog(
        {
          ...ctx,
          qualifiedSeedManifestSha256: sha256(Buffer.from(first.manifest.payload, 'base64url')),
        },
        first.offline,
      );
      const definition = (await readInstalledCatalog(ctx))?.bundle.providers[0];
      const preview =
        definition === undefined ? undefined : prepareProviderRouteReview(definition, 'default');
      if (preview === undefined) throw new Error('Missing fixture route.');
      await installOfflineCatalog(ctx, publisher.generation(2, [], '1', []).offline);
      expect(
        ctx.store.price('staging', 'catalog-fixture/default/Lab/Model', preview.routeKey, clock),
      ).toBeUndefined();
      await installOfflineCatalog(ctx, publisher.generation(3, [], '0.01').offline);
      clock += 25 * 3_600_000;
      expect(
        ctx.store.price('staging', 'catalog-fixture/default/Lab/Model', preview.routeKey, clock),
      ).toMatchObject({
        kind: 'pending',
        retryAt: now + 7 * 86_400_000,
        price: { rates: [{ amount: '1' }, { amount: '1' }] },
      });
    });
  });

  it('keeps pending reductions held after an inconsistent clock and a failed refresh', async () => {
    await withCatalog(async (context, publisher) => {
      let clock = now;
      const ctx = { ...context, now: () => clock, uptimeMs: () => 10_000 };
      const first = publisher.generation(1);
      await installOfflineCatalog(
        {
          ...ctx,
          qualifiedSeedManifestSha256: sha256(Buffer.from(first.manifest.payload, 'base64url')),
        },
        first.offline,
      );
      const provider = (await readInstalledCatalog(ctx))?.bundle.providers[0];
      const preview =
        provider === undefined ? undefined : prepareProviderRouteReview(provider, 'default');
      if (preview === undefined) throw new Error('Missing fixture route.');
      const decrease = publisher.generation(2, [], '0.8');
      await installOfflineCatalog(ctx, decrease.offline);
      const price = () =>
        ctx.store.price('staging', 'catalog-fixture/default/Lab/Model', preview.routeKey, clock);
      expect(price()).toMatchObject({
        kind: 'pending',
        price: { rates: [{ amount: '1' }, { amount: '1' }] },
      });
      clock += 25 * 3_600_000;
      expect(readCatalogExecutionAuthority(ctx)?.active).toBeUndefined();
      const exchange = openCatalogExchange(decrease.offline);
      await expect(
        installCatalogParts(ctx, {
          keySets: exchange.keySets,
          manifest: () => Promise.resolve({ envelope: exchange.manifest }),
          download: () => Promise.reject(new Error('Fixture download failed')),
        }),
      ).rejects.toThrow('Fixture download failed');
      expect(ctx.store.head('staging')?.observedAt).toBe(now);
      // Correcting the clock recovers immediately because incomplete trust
      // announcements do not write the pricing observation watermark.
      clock = now;
      await installOfflineCatalog(ctx, decrease.offline);
      expect(readCatalogExecutionAuthority(ctx)?.active).toBeDefined();
      clock += 25 * 3_600_000;
      await installOfflineCatalog(ctx, decrease.offline);
      expect(price()).toMatchObject({
        kind: 'pending',
        retryAt: clock + 86_400_000,
        price: { rates: [{ amount: '1' }, { amount: '1' }] },
      });
    });
  });

  it('rejects duplicate signed withdrawals before advancing manifest authority', async () => {
    await withCatalog(async (ctx, publisher) => {
      const withdrawal = { kind: 'route', id: 'catalog-fixture/default', reason: 'security' };
      await expect(
        installOfflineCatalog(ctx, publisher.generation(1, [withdrawal, withdrawal]).offline),
      ).rejects.toThrow();
      expect(ctx.store.snapshot('staging').latest).toBeUndefined();
    });
  });

  it('keeps a root revocation after an interrupted rotation even if the manifest has a successor signature', async () => {
    await withCatalog(async (ctx, publisher) => {
      const candidate = publisher.generation(1, [], '1', undefined, {
        alsoSignWithSuccessor: true,
      });
      const known = openCatalogExchange(candidate.offline);
      if (typeof known.bundle !== 'string') throw new Error('Missing fixture bundle.');
      const transfer = Buffer.from(known.bundle, 'base64url');
      const initial = await installCatalogParts(ctx, {
        keySets: known.keySets,
        manifest: () =>
          Promise.resolve({
            envelope: known.manifest,
            validator: { etag: 'fixture-etag', checkedAt: now },
          }),
        download: () => Promise.resolve(transfer),
      });
      expect(ctx.store.head('staging')).toMatchObject({
        etag: 'fixture-etag',
        lastFullCheckAt: now,
      });
      await expect(
        installCatalogParts(ctx, {
          keySets: publisher.rotatedTrust,
          manifest: () => Promise.reject(new Error('Fixture manifest unavailable')),
          download: () => Promise.reject(new Error('Unexpected object request')),
        }),
      ).rejects.toThrow('Fixture manifest unavailable');
      expect(ctx.store.head('staging')).toMatchObject({
        keySetVersion: 2,
        etag: null,
        lastFullCheckAt: null,
      });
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
