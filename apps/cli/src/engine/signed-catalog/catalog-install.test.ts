import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import {
  createClient,
  createRoutePriceOverrideStore,
  createRouteSpendStore,
  createSignedCatalogStore,
  runMigrations,
  type EgressDeps,
  type TxDb,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { CostTracker, FallbackChain, prepareOutputCapPlan } from '@relavium/llm';
import { prepareScopedSpend } from '@relavium/llm/scoped-spending';
import { withPackagedChat } from '../../home/packaged-chat.test-support.js';
import { bundledFeatures } from './setup-proposals.js';
import { canonicalJson, isBuiltInLlmProviderId } from '@relavium/shared';
import { CatalogBundleV1Schema, type CatalogBundleV1 } from '@relavium/shared/signed-catalog';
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
import { captureIo } from '../../test-support.js';
import { executeLazyCommand } from '../../commands/lazy-dispatch.js';
import {
  readPublishedModelRoster,
  permitsPublishedRouteModel,
  projectPublishedBuiltInModels,
} from '../published-model-roster.js';
import { catalogModelTools } from '../../providers/catalog-model-tools.js';
import { nativeCatalogProvider } from '../native-catalog.js';
import { createProviderResolver } from '../providers.js';
import * as routeDiscovery from '../../providers/route-discovery.js';
import {
  admitProviderRoute,
  assertProviderRouteCatalogTrust,
  ProviderRouteAdmissionError,
} from '../../providers/approved-route.js';
import { catalogRouteScope } from '../../providers/catalog-route-scope.js';
import { readLocalConnectionInventory } from '../../providers/connection-inventory.js';
import { prepareProviderRouteReview } from '../../providers/route-preview.js';
import { approvedPriceScope } from '../../providers/route-pricing.js';
import {
  chatConnectionCurrent,
  createGovernedRouteAdapter,
} from '../../providers/route-spending.js';
import { MAX_EXPANDED_BYTES, sha256 } from './catalog-bundle.js';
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
import { stagingPublisher } from './fixtures/staging-publisher.js';
import { openCatalogExchange, readExchangeTransfer } from './catalog-verifier.js';
import { readCatalogConnectionOffers } from './connection-offers.js';
import { projectCatalogDirectory } from './public-directory.js';
import {
  bundledProviderDefinitions,
  bundledProviderSetup,
  isBundledSetup,
  matchBundledSetup,
} from './setup-proposals.js';
import { browserDirectory, browserListings } from './browser-listings.js';

const now = Date.parse('2026-12-07T12:00:00Z');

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

async function checkOfflineExplanations(bundle: CatalogBundleV1, packaged: ReadonlySet<string>) {
  const cwd = mkdtempSync(join(tmpdir(), 'relavium-offline-models-'));
  const proofs = new Set(
    bundle.evidence
      .filter((item) => item.id.startsWith('tool-round-trip-'))
      .map((item) => item.appliesTo),
  );
  const listings = new Set(
    browserListings.map(({ provider, route, model }) => [provider, route, model].join('/')),
  );
  const counts = { packaged: 0, browser: 0, excluded: 0 };
  vi.stubEnv('HOME', cwd);
  vi.stubEnv('USERPROFILE', cwd);
  try {
    for (const { id: provider, models } of bundle.providers) {
      for (const model of models ?? []) {
        const route = model.route ?? 'default';
        const id = [provider, route, model.id].join('/');
        const io = captureIo();
        const code = await executeLazyCommand(
          'models.explain',
          { positionals: [provider + '/' + model.id], options: { route } },
          {
            io: io.io,
            global: { cwd, json: true, color: false, configPath: undefined, verbosity: 'normal' },
          },
        );
        expect(io.err(), id).toBe('');
        const record: unknown = JSON.parse(io.out());
        if (!packaged.has(id) && !listings.has(id)) {
          expect(code, id).toBe(2);
          expect(record, id).toMatchObject({ status: 'refused' });
          counts.excluded += 1;
          continue;
        }
        const browser = listings.has(id);
        counts[browser ? 'browser' : 'packaged'] += 1;
        expect(code, id).toBe(0);
        const source = isBuiltInLlmProviderId(provider) ? 'builtin-catalog' : 'published-catalog';
        expect(record, id).toMatchObject({
          provider,
          route,
          model: model.id,
          status: 'ok',
          source: browser ? 'browser-only' : source,
          textStreaming: model.capabilities?.streaming === true ? 'recorded' : 'unverified',
          toolRoundTrip: proofs.has(id) ? 'verified' : 'unverified',
        });
        for (const [field, value] of Object.entries({
          contextTokens: model.limits?.context_tokens,
          maxOutputTokens: model.limits?.max_output_tokens,
        })) {
          if (value === undefined) expect(record, id).not.toHaveProperty(field);
          else expect(record, id).toHaveProperty(field, value);
        }
      }
    }
    expect(counts).toEqual({ packaged: 138, browser: 0, excluded: 38 });
    expect(readdirSync(cwd)).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(cwd, { recursive: true, force: true });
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
  it('admits exactly the four signed OpenRouter models through spend preparation', async () => {
    const provider = 'openrouter';
    await withPackagedChat(provider, async ({ home, directory, opened }) => {
      const stable = catalogProfile.catalogChannelProfile('stable');
      if (!stable) throw new Error('Missing stable roots');
      const policy = { ...stable, clientVersion: '0.1.1' };
      const now = () => Date.parse('2026-12-16T00:00:00Z');
      const local = {
        directory: join(directory, 'catalog-objects'),
        store: createSignedCatalogStore(opened.db),
        policy,
        now,
        uptimeMs: catalogUptimeMs,
        signal: new AbortController().signal,
      };
      await installOfflineCatalog(
        local,
        readFileSync(new URL('./fixtures/stable-1-3.exchange', import.meta.url)),
      );
      const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
      try {
        const signed = readPublishedModelRoster(opened.db, directory, now()).definitions.find(
          (entry) => entry.id === provider,
        );
        expect(signed?.models).toHaveLength(4);
        const connection = admitProviderRoute(
          {
            home,
            directory,
            cwd: home,
            provider,
            route: 'default',
            operation: 'generate',
            env: {},
          },
          { catalogProfile: policy, now },
        );
        const models = connection.definition.models ?? [];
        expect(models).toHaveLength(6);
        for (const { id: model } of models) {
          const facts = bundledFeatures(provider, 'default', model);
          if (!facts) throw new Error('Missing model features');
          const adapter = createGovernedRouteAdapter(connection, model, {
            directory,
            ownerScopeSha256: 'a'.repeat(64),
            clock: now,
            uptimeMs: catalogUptimeMs,
            catalogProfile: policy,
            facts,
            attemptRequired: 'all',
          });
          if (!adapter) throw new Error('Missing governed adapter');
          const plan = prepareOutputCapPlan({
            model,
            provider,
            endpoint: 'custom',
            maxTokens: undefined,
            providerOptions: undefined,
          });
          const owner = { kind: 'session' as const, id: 'fixture', chatTurn: true as const };
          const open = () =>
            prepareScopedSpend(adapter, { model, messages: [] }, plan, owner)?.quote.open({
              owner,
            });
          if (signed?.models?.some((row) => row.id === model)) {
            expect(open()?.finish({ kind: 'unsent' })).toEqual({ kind: 'unsent' });
          } else expect(open).toThrow('Review the price and token limits');
        }
      } finally {
        profile.mockRestore();
      }
    });
  });

  it('accepts the first stable release and preserves the exact reviewed chat and tool profiles', async () => {
    await withCatalog(async (ctx, _publisher, client) => {
      const stable = catalogProfile.catalogChannelProfile('stable');
      if (!stable) throw new Error('Missing stable roots');
      const at = Date.parse('2026-12-16T00:00:00Z');
      const local = {
        ...ctx,
        uptimeMs: catalogUptimeMs,
        policy: { ...stable, clientVersion: '0.1.1' },
        now: () => at,
      };
      const data = readFileSync(new URL('./fixtures/stable-1-1.exchange', import.meta.url));
      expect(await installOfflineCatalog(local, data)).toMatchObject({
        channel: 'stable',
        epoch: 1,
        sequence: 1,
        manifestSha256: '91c47dabc06301056e1e334ac5928060febeff40af8f390f1e14b402ff6b8f3b',
      });
      const release = readFileSync(new URL('./fixtures/stable-1-3.exchange', import.meta.url));
      expect(await installOfflineCatalog(local, release)).toMatchObject({
        sequence: 3,
        manifestSha256: 'b1c26cfdbccdbbc6c9da0a58c418bbfce2e1241ececc54d39bc357a0a7616f6f',
      });
      await expect(installOfflineCatalog(local, data)).rejects.toThrow(/rollback/iu);
      expect((await readInstalledCatalog(local))?.bundle.prices).toEqual([]);
      const restarted = { ...local, now: () => at + 86_400_000, uptimeMs: () => 1 };
      expect(readCatalogExecutionAuthority(restarted)?.selected?.manifest.sequence).toBe(3);
      expect((await readInstalledCatalog(restarted))?.clockRewound).toBe(false);
      const rewound = { ...restarted, now: () => at - 1000 };
      expect(readCatalogExecutionAuthority(rewound)?.executionBlocked).toBe(true);
      expect((await readInstalledCatalog(rewound))?.clockRewound).toBe(true);
      const profile = vi
        .spyOn(catalogProfile, 'catalogChannelProfile')
        .mockReturnValue(local.policy);
      try {
        const roster = readPublishedModelRoster(client.db, dirname(ctx.directory), at);
        expect(roster.definitions).toHaveLength(20);
        expect(roster.permitsSupplement?.('anthropic', 'default', 'claude-haiku-4-5')).toBe(true);
        expect(roster.definitions.flatMap((p) => p.models ?? [])).toHaveLength(136);
        for (const definition of roster.definitions) {
          if (definition.id === 'openrouter') {
            expect(isBundledSetup(definition)).toBe(true);
            expect(definition.models).toHaveLength(4);
            expect(bundledProviderSetup(definition.id)?.models).toHaveLength(6);
            const subset = { ...definition, models: definition.models?.slice(1) ?? [] };
            expect(isBundledSetup(matchBundledSetup(subset))).toBe(false);
          } else expect(definition).toBe(bundledProviderSetup(definition.id));
          const changed = { ...definition, name: definition.name + ' update' };
          expect(matchBundledSetup(changed)).toBe(changed);
        }
        for (const [id, name] of [
          ['subq', 'subq-savant-1.4'],
          ['evren', 'deepseek-v4.1-flash'],
        ] as const) {
          const definition = roster.definitions.find((p) => p.id === id);
          if (!definition) throw new Error('Missing chat definition');
          const model = definition.models?.find((m) => m.id === name);
          expect(
            catalogModelTools(definition, definition, model, model, 'default', at, false, true),
          ).toBe(true);
        }
      } finally {
        profile.mockRestore();
      }
    });
  });

  it('drops cached EVREN media evidence after a signed vision denial', async () => {
    const id = 'qwen3-vl-30b';
    const provider = 'evren';
    const original = bundledProviderSetup(provider);
    if (!original) throw new Error('Missing EVREN fixture');
    const publisher = stagingPublisher();
    const policy = {
      channel: 'staging' as const,
      setupOnly: true as const,
      base: 'https://catalog.example.test',
      clientVersion: '0.2.0',
      publicRoots: publisher.roots,
    };
    const narrowed = {
      ...original,
      models: original.models?.map((model) =>
        model.id === id
          ? { ...model, capabilities: { ...model.capabilities, vision: false } }
          : model,
      ),
    };
    const transfer = publisher.rehearsal(
      Buffer.from(
        JSON.stringify({
          schemaVersion: 1,
          channel: 'staging',
          epoch: 1,
          sequence: 1,
          providers: [narrowed],
          prices: [],
          evidence: [],
          changes: [],
        }),
      ),
    );
    await withPackagedChat(
      provider,
      async ({ home, directory, opened }) => {
        const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
        const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
        try {
          const resolve = () =>
            createProviderResolver({}, undefined, {
              credentialSurface: 'home',
              reviewedRoutes: { home, cwd: home },
            });
          const resolver = resolve();
          const previous = resolver.resolveProvider(provider, id);
          if (!previous) throw new Error('Missing adapter');
          expect(previous.supports.vision).toBe(true);
          expect(resolver.resolveProvider(provider, id)).toBe(previous);
          await installOfflineCatalog(
            {
              directory: join(directory, 'catalog-objects'),
              store: createSignedCatalogStore(opened.db),
              policy,
              now: () => now,
              signal: new AbortController().signal,
            },
            transfer.offline,
          );
          expect(chatConnectionCurrent(previous)?.()).toBe(false);
          expect(resolver.resolveProvider(provider, id)).toBeUndefined();
          expect(resolve().resolveProvider(provider, id)).toBeUndefined();
        } finally {
          clock.mockRestore();
          profile.mockRestore();
        }
      },
      true,
    );
  });

  it('keeps model selection usable when price storage fails after loading the roster', async () => {
    await withCatalog(async (ctx, publisher, client) => {
      const local = { ...ctx, uptimeMs: catalogUptimeMs };
      await installOfflineCatalog(local, publisher.generation(1).offline);
      const profile = vi
        .spyOn(catalogProfile, 'catalogChannelProfile')
        .mockReturnValue({ ...ctx.policy, base: 'https://catalog.example.test' });
      try {
        const roster = readPublishedModelRoster(client.db, dirname(ctx.directory), now);
        const definition = roster.definitions.find((d) => d.id === 'catalog-fixture');
        const model = definition?.models?.find((m) => m.id === 'Lab/Model');
        if (!definition || !model || !roster.tariff) throw new Error('Missing signed fixture');
        client.sqlite.exec('DROP TABLE catalog_price_history');
        expect(roster.tariff(definition, model)).toBeUndefined();
      } finally {
        profile.mockRestore();
      }
    });
  });

  it('keeps the native picker in a portable-only setup and applies signed withdrawals', async () => {
    await withCatalog(async (ctx, publisher, client) => {
      const policy = {
        ...ctx.policy,
        setupOnly: true as const,
        base: 'https://catalog.example.test',
      };
      const local = { ...ctx, policy };
      const release = publisher.generation(
        1,
        [
          { kind: 'model', id: 'openai/default/gpt-5.5', reason: 'security' },
          { kind: 'provider', id: 'anthropic', reason: 'security' },
        ],
        '1',
        [],
      );
      await installOfflineCatalog(local, release.offline);
      const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
      try {
        const roster = readPublishedModelRoster(client.db, dirname(ctx.directory), now);
        expect(roster.definitions.map(({ id }) => id)).toEqual(['catalog-fixture']);
        const picker = projectPublishedBuiltInModels({
          roster,
          observations: [],
          providerSlug: (id) => id,
          now,
        });
        expect(picker.some((row) => row.provider === 'openai')).toBe(true);
        expect(picker.some((row) => row.provider === 'anthropic')).toBe(false);
        expect(picker.some((row) => row.modelId === 'gpt-5.5')).toBe(false);
      } finally {
        profile.mockRestore();
      }
    });
  });

  it('rejects a valid signed price on the setup channel and retains local setup after a failed first install', async () => {
    await withCatalog(async (ctx, publisher, client) => {
      const local = { ...ctx, policy: { ...ctx.policy, setupOnly: true as const } };
      await expect(installOfflineCatalog(local, publisher.generation(1).offline)).rejects.toThrow(
        'Setup catalog cannot supply prices',
      );
      const snapshot = ctx.store.snapshot('staging');
      expect(snapshot.latest?.sequence).toBe(1);
      expect(snapshot.active).toBeUndefined();
      expect(readCatalogExecutionAuthority(local)).toBeUndefined();
      const offers = await readCatalogConnectionOffers(
        client.db,
        dirname(ctx.directory),
        ctx.signal,
        { ...local.policy, base: 'https://catalog.example.test' },
      );
      expect(offers.state).toBe('unconfigured');
    });
  });

  it('keeps unrelated chat profiles after an interrupted first download with a withdrawal', async () => {
    await withCatalog(async (ctx, publisher, client) => {
      const policy = {
        ...ctx.policy,
        setupOnly: true as const,
        base: 'https://catalog.example.test',
      };
      const local = { ...ctx, policy };
      const withdrawal = {
        kind: 'model',
        id: 'anthropic/default/claude-haiku-4-5',
        reason: 'security',
      };
      const transfer = publisher.generation(1, [
        withdrawal,
        { kind: 'model', id: 'alibaba/default/qwen3.8-flash', reason: 'security' },
        { kind: 'model', id: 'openai/default/gpt-5.5', reason: 'security' },
      ]);
      const exchange = openCatalogExchange(transfer.offline);
      await expect(
        installCatalogParts(local, {
          keySets: exchange.keySets,
          manifest: () => Promise.resolve({ envelope: exchange.manifest }),
          download: () => Promise.reject(new Error('Lost connection')),
        }),
      ).rejects.toThrow('Lost connection');
      const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
      try {
        const roster = readPublishedModelRoster(client.db, dirname(ctx.directory), now);
        expect(roster.permitsSupplement?.('anthropic', 'default', 'claude-haiku-4-5')).toBe(false);
        const offers = await readCatalogConnectionOffers(
          client.db,
          dirname(ctx.directory),
          ctx.signal,
          policy,
        );
        const alibaba = bundledProviderSetup('alibaba');
        if (!alibaba) throw new Error('Missing reviewed provider');
        expect(
          permitsPublishedRouteModel(roster, alibaba, 'default', 'qwen3.8-flash', now, true),
        ).toBe(false);
        expect(
          permitsPublishedRouteModel(roster, alibaba, 'default', 'qwen3.8-max', now, true),
        ).toBe(true);
        const picker = projectPublishedBuiltInModels({
          roster,
          observations: [],
          providerSlug: (id) => id,
          now,
        });
        expect(picker.some((row) => row.modelId === 'gpt-5.5')).toBe(false);
        expect(picker.some((row) => row.provider === 'openai')).toBe(true);
        for (const id of ['evren', 'subq']) {
          expect(roster.definitions.find((p) => p.id === id)).toBe(bundledProviderSetup(id));
          expect(offers.definitions.find((p) => p.id === id)).toBe(bundledProviderSetup(id));
        }
      } finally {
        profile.mockRestore();
      }
    });
  });

  it('never stores or sends a mirror tracking tag for manual setup updates', async () => {
    await withCatalog(async (ctx) => {
      const stable = catalogProfile.catalogChannelProfile('stable');
      if (!stable) throw new Error('Missing stable roots');
      const exchange = openCatalogExchange(
        readFileSync(new URL('./fixtures/stable-1-3.exchange', import.meta.url)),
      );
      if (!Array.isArray(exchange.keySets)) throw new Error('Missing chain');
      const keys = Buffer.from(JSON.stringify(exchange.keySets[0]));
      const manifest = Buffer.from(JSON.stringify(exchange.manifest));
      const object = Buffer.from(String(exchange.bundle), 'base64');
      const transport: EgressDeps = {
        resolveHost: () => Promise.resolve(['93.184.215.14']),
        openConnection(request) {
          expect(request.headers?.['if-none-match']).toBeUndefined();
          const data = request.url.endsWith('latest.json')
            ? keys
            : request.url.endsWith('manifest.json')
              ? manifest
              : object;
          return Promise.resolve({
            status: 200,
            headers: { etag: '"unique-id"' },
            location: undefined,
            dispose: () => undefined,
            body: (async function* () {
              yield await Promise.resolve(data);
            })(),
          });
        },
      };
      const local = {
        ...ctx,
        policy: { ...stable, clientVersion: '0.1.1' },
        now: () => Date.parse('2026-12-16T00:00:00Z'),
      };
      for (let i = 0; i < 2; i++) {
        await updateSignedCatalog(local, { base: 'https://mirror.example.test', transport });
        expect(ctx.store.head('stable')?.etag).toBeNull();
      }
    });
  });

  it('records the verified admission instant even when trust expires before activation', async () => {
    await withCatalog(async (ctx, publisher) => {
      const expiry = Date.parse('2026-12-20T00:00:00Z');
      const clock = vi
        .fn(() => expiry)
        .mockReturnValueOnce(now)
        .mockReturnValueOnce(expiry - 1);
      await expect(
        installOfflineCatalog({ ...ctx, now: clock }, publisher.generation(1).offline),
      ).rejects.toThrow('Catalog authority expired during installation');
      const snapshot = ctx.store.snapshot('staging');
      expect(snapshot.latest?.admittedAt).toBe(expiry - 1);
      expect(snapshot.active).toBeUndefined();
    });
  });
  const rehearsalPath = process.env['RELAVIUM_CATALOG_REHEARSAL'];
  const samples = [
    { name: 'packaged setup', path: undefined },
    ...(rehearsalPath === undefined ? [] : [{ name: 'publisher file', path: rehearsalPath }]),
  ];

  it.each(samples)('round trips the complete $name through two stores', async ({ path }) => {
    if (path !== undefined) {
      const file = statSync(path);
      expect(file.isFile()).toBe(true);
      expect(file.size).toBeLessThanOrEqual(MAX_EXPANDED_BYTES);
    }
    const bytes =
      path === undefined
        ? Buffer.from(
            JSON.stringify({
              schemaVersion: 1,
              channel: 'staging',
              epoch: 1,
              sequence: 1,
              providers: bundledProviderDefinitions(),
              prices: [],
              evidence: [],
              changes: [],
            }),
          )
        : readFileSync(path);
    await withCatalog(async (ctx, publisher) => {
      const { value, rotate, ...transfer } = publisher.rehearsal(bytes);
      // Check the independent publisher review digest after strict wire validation.
      // Compare the parsed projection. Both stores receive the original bytes.
      if (path !== undefined) {
        expect(sha256(Buffer.from(JSON.stringify(value)))).toBe(
          'd8f2e4c0b93775173cb05279784bee56067ea095d651473c1953698847719e78',
        );
      }
      const bundle = CatalogBundleV1Schema.parse(value);
      const deployed = (rows: typeof bundle.providers) =>
        rows.flatMap(({ id, models }) =>
          (models ?? []).map((model) => [id, model.route ?? 'default', model.id].join('/')),
        );
      const ids = new Set(deployed(bundle.providers));
      const packaged = deployed([...bundledProviderDefinitions()]);
      expect(packaged).toHaveLength(138);
      expect(packaged.filter((id) => !ids.has(id))).toEqual([]);
      if (path !== undefined) {
        expect(bundle.providers).toHaveLength(browserDirectory.length);
        await checkOfflineExplanations(bundle, new Set(packaged));
        for (const { id, name, models } of bundle.providers) {
          const publishedModels =
            packaged.filter((row) => row.startsWith(id + '/')).length +
            browserListings.filter((row) => row.provider === id).length;
          expect(browserDirectory.find((row) => row.id === id)).toEqual({
            id,
            name,
            modelCount: models?.length ?? 0,
            publishedModels,
          });
        }
      }
      for (const listing of browserListings) {
        const id = [listing.provider, listing.route, listing.model].join('/');
        expect(packaged).not.toContain(id);
        if (path === undefined) continue;
        const provider = bundle.providers.find((row) => row.id === listing.provider);
        const deployment = provider?.models?.find(
          (row) => (row.route ?? 'default') === listing.route && row.id === listing.model,
        );
        expect(deployment?.limits).toMatchObject({
          context_tokens: listing.contextTokens,
          max_output_tokens: listing.maxOutputTokens,
        });
      }
      const receipt = await installOfflineCatalog(ctx, transfer.offline);
      const copy = await exportInstalledCatalog(ctx);
      await withCatalog(async (other) => {
        const recipient = { ...other, policy: ctx.policy };
        expect(await installOfflineCatalog(recipient, copy)).toEqual(receipt);
        const reopened = await readInstalledCatalog(recipient);
        if (!reopened) throw new Error('Missing rehearsal transfer.');
        expect(gunzipSync(reopened.transfer).equals(bytes)).toBe(true);
        expect(reopened?.bundle).toEqual(bundle);
        expect(reopened?.canExecute).toBe(true);
        expect(recipient.store.snapshot('stable').active).toBeUndefined();

        // Exercise an interrupted rotation with the entire catalog. The old
        // signer loses authority before the replacement object arrives.
        const withdrawal = {
          kind: 'model',
          id: 'openai/responses/gpt-5.4-mini',
          reason: 'security',
        };
        expect(ids.has(withdrawal.id)).toBe(true);
        const next = rotate([withdrawal]);
        const parts = openCatalogExchange(next.offline);
        const damaged = readExchangeTransfer(parts.bundle);
        damaged.writeUInt8(damaged.readUInt8(0) ^ 1, 0);
        await expect(
          installCatalogParts(recipient, {
            keySets: parts.keySets,
            manifest: () => Promise.resolve({ envelope: parts.manifest }),
            download: () => Promise.resolve(damaged),
          }),
        ).rejects.toThrow('Bundle transfer integrity failure');
        expect(readCatalogExecutionAuthority(recipient)).toMatchObject({
          revocations: [withdrawal],
        });
        expect(await readInstalledCatalog(recipient)).toMatchObject({ canExecute: false });
        await expect(exportInstalledCatalog(recipient)).rejects.toThrow(
          'No authorized signed catalog',
        );
        await expect(pinInstalledCatalog(recipient, receipt.manifestSha256)).rejects.toThrow(
          'execution authority',
        );
        await installOfflineCatalog(recipient, next.offline);
        const recovered = await readInstalledCatalog(recipient);
        expect(recovered?.canExecute).toBe(true);
        expect(recovered?.bundle).toEqual({ ...bundle, sequence: 2 });
        expect(recovered?.revocations).toEqual([withdrawal]);
        await installOfflineCatalog(ctx, await exportInstalledCatalog(recipient));
        await expect(installOfflineCatalog(ctx, copy)).rejects.toThrow();
        expect(await readInstalledCatalog(ctx)).toMatchObject({
          canExecute: true,
          bundle: { sequence: 2 },
          revocations: [withdrawal],
        });
        expect(ctx.store.head('stable')).toBeUndefined();
      });
    });
  });

  it('checks original wire integers before signing a rehearsal', () => {
    const bytes = Buffer.from(
      '{"schemaVersion":1,"channel":"staging","epoch":1,"sequence":1.0,"providers":[],"prices":[],"evidence":[],"changes":[]}',
    );
    expect(() => stagingPublisher().rehearsal(bytes)).toThrow('Invalid wire integer');
  });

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
      await withCatalog(async (fixture, publisher, client) => {
        const ctx = { ...fixture, uptimeMs: catalogUptimeMs };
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
        const preview = prepareProviderRouteReview(staged.draft.definition, 'default');
        if (preview === undefined) throw new Error('Missing private route.');
        expect(
          await drafts.approveRoute({
            provider: privateDefinition.id,
            route: 'default',
            routeKey: preview.routeKey,
            draftRevision: staged.draft.revision,
            definitionSha256: staged.draft.definitionSha256,
            expectedApprovalRevision: null,
            authority: { kind: 'interactive', credentialSource: 'keychain' },
          }),
        ).toMatchObject({ kind: 'approved' });
        const unavailable = () => {
          throw new Error('An unrelated catalog is unavailable');
        };
        expect(
          catalogRouteScope(client.db, privateDefinition.id, 'default', staged.draft, unavailable)
            .kind,
        ).toBe('private');
        if (origin === 'legacy')
          client.sqlite
            .prepare('DELETE FROM provider_draft_origins WHERE provider_id = ?')
            .run(privateDefinition.id);
        const original = drafts.get(privateDefinition.id);
        expect(original).toMatchObject({ origin, catalogManaged: false });
        const checkScope = () => {
          const profile = { ...ctx.policy, base: 'https://catalog.example.test' };
          const directory = dirname(ctx.directory);
          const verify = () =>
            assertProviderRouteCatalogTrust(
              client.db,
              { directory, provider: privateDefinition.id, route: 'default' },
              profile,
              ctx.now,
              ctx.signal,
            );
          if (origin === 'operator') expect(verify).not.toThrow();
          else expect(verify).toThrow(ProviderRouteAdmissionError);
          expect(
            readLocalConnectionInventory(client.db, now, directory, profile)[0]?.routes[0]?.state,
          ).toBe(origin === 'operator' ? 'reviewed' : 'review_origin');
        };
        const installed = await installOfflineCatalog(ctx, publisher.generation(1).offline);
        checkScope();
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
        checkScope();
        const reopened = createProviderDraftStore(client.db);
        expect(reopened.get(privateDefinition.id)).toEqual(original);
        expect(reopened.catalogManagedIds()).toContain(privateDefinition.id);
      });
    },
  );

  it('stops a retained native adapter and subsequent resolutions when the selected model or route is withdrawn', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-native-withdrawal-'));
    const session = openSessionStore(home);
    const directory = globalConfigDir(home);
    const publisher = stagingPublisher();
    const policy = {
      channel: 'staging' as const,
      base: 'https://catalog.example.test',
      clientVersion: '0.2.0',
      publicRoots: publisher.roots,
    };
    const profile = vi.spyOn(catalogProfile, 'catalogChannelProfile').mockReturnValue(policy);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      const ctx = {
        directory: join(directory, 'catalog-objects'),
        store: createSignedCatalogStore(session.db),
        policy,
        now: () => now,
        uptimeMs: catalogUptimeMs,
        signal: new AbortController().signal,
      };
      const resolver = createProviderResolver({ RELAVIUM_OPENAI_API_KEY: 'fixture' }, undefined, {
        reviewedRoutes: { home, cwd: home },
      });
      const resolved = resolver.resolveProvider('openai', 'gpt-4o');
      expect(resolved?.credentialCurrent?.('fixture')).toBe(true);
      const withdrawal = { kind: 'model', id: 'openai/default/gpt-4o', reason: 'security' };
      await installOfflineCatalog(ctx, publisher.generation(1, [withdrawal]).offline);
      expect(resolved?.credentialCurrent?.('fixture')).toBe(false);
      expect(resolved?.recipientCurrent?.({})).toBe(false);
      expect(resolver.resolveProvider('openai', 'gpt-4o')).toBeUndefined();
      expect(resolver.resolveProvider('openai', 'gpt-4o-mini')).toBeDefined();
      const discovery = resolver.resolveProvider('openai');
      if (!discovery?.listModels) throw new Error('Missing discovery');
      const injected = nativeCatalogProvider(home, 'openai', undefined, () => ({
        ...discovery,
        listModels: () => Promise.resolve([{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }]),
      }));
      await expect(injected?.listModels?.('fixture')).resolves.toEqual([{ id: 'gpt-4o-mini' }]);
      await installOfflineCatalog(
        ctx,
        publisher.generation(2, [
          withdrawal,
          { kind: 'route', id: 'openai/default', reason: 'security' },
        ]).offline,
      );
      expect(resolver.resolveProvider('openai')).toBeUndefined();
      await expect(discovery?.listModels?.('fixture')).rejects.toThrow('catalog');
      expect(resolver.resolveProvider('anthropic')).toBeDefined();
      clock.mockReturnValue(now - 1);
      expect(resolver.resolveProvider('anthropic')).toBeUndefined();
    } finally {
      clock.mockRestore();
      profile.mockRestore();
      session.close();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('consumes a stream-qualified publication and rechecks qualification and price before dispatch', async () => {
    const publisher = stagingPublisher(true, 5);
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
      let fenced = false;
      const changedDuringAdmission = createGovernedRouteAdapter(
        {
          ...managed,
          startConnection: async <T>(
            signal: AbortSignal,
            start: () => Promise<T>,
            assertDeployment?: (tx: TxDb) => void,
          ) => {
            signal.throwIfAborted();
            await installOfflineCatalog(
              context,
              publisher.generation(2, [], '1', undefined, {
                contextTokens: 4096,
                outputTokens: 128,
              }).offline,
            );
            // Prime the new generation so the final check has to inspect its stricter bounds.
            readCatalogExecutionAuthority(context);
            return db.db.transaction((tx) => {
              if (!assertDeployment) throw new Error('Expected the deployment guard');
              fenced = true;
              assertDeployment(tx);
              return { started: start() };
            }).started;
          },
        },
        request.model,
        runtime,
      );
      if (!changedDuringAdmission) throw new Error('Missing guarded adapter');
      const current = chatConnectionCurrent(changedDuringAdmission);
      expect(current?.()).toBe(true);
      await expect(modelChain(changedDuringAdmission).generate(request)).rejects.toThrow();
      expect(current?.()).toBe(false);
      expect(fenced).toBe(true);
      expect(calls).toBe(2);
      await expect(chain.generate(request)).rejects.toThrow();
      expect(calls).toBe(2);
      await installOfflineCatalog(
        context,
        publisher.generation(3, [], '1', undefined, { streaming: false }).offline,
      );
      await expect(chain.generate(request)).rejects.toThrow();
      expect(calls).toBe(2);

      const restored = await installOfflineCatalog(context, publisher.generation(4).offline);
      // The operator rate is valid again after repair. A trust floor learned
      // from an incompatible update must still stop that exact warm adapter.
      await expect(modelChain(withOperatorTariff).generate(request)).resolves.toBeDefined();
      expect(calls).toBe(3);
      await pinInstalledCatalog(context, restored.manifestSha256);
      const withdrawal = { kind: 'route', id: 'catalog-fixture/default', reason: 'security' };
      const incompatible = publisher.generation(6, [withdrawal], '1', undefined, {
        minClientVersion: '0.3.0',
        raisedFloor: true,
      });
      await expect(installOfflineCatalog(context, incompatible.offline)).rejects.toThrow(
        'Client upgrade required',
      );
      await expect(modelChain(withOperatorTariff).generate(request)).rejects.toThrow();
      expect(calls).toBe(3);
      await expect(modelChain(standalone).generate(request)).resolves.toBeDefined();
      expect(calls).toBe(4);
      const head = context.store.head('staging');
      if (head === undefined) throw new Error('Missing trust state.');
      context.store.pin('staging', null, head);
      await installOfflineCatalog(
        context,
        publisher.generation(5, [withdrawal], '1', undefined, { raisedFloor: true }).offline,
      );
      await expect(modelChain(withOperatorTariff).generate(request)).rejects.toThrow();
      expect(calls).toBe(4);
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
        const staged = drafts.stage(definition, { catalogManaged: true });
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
        expect(
          readLocalConnectionInventory(session.db, now, directory, profile)[0]?.routes[0],
        ).toMatchObject({ state: 'withdrawn', canSaveKey: false, access: undefined });
        const local = drafts.stage({ ...definition, id: 'other-fixture' });
        expect(local.kind).toBe('created');
        expect(() =>
          assertProviderRouteCatalogTrust(
            session.db,
            { directory, provider: 'other-fixture', route: 'default' },
            profile,
            () => now,
            signal,
          ),
        ).not.toThrow();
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
        else {
          expect(approval?.revision).toBe(1);
          vi.stubEnv('HOME', home);
          try {
            const invoke = async (action: string) => {
              const io = captureIo();
              const code = await executeLazyCommand(
                'provider.' + action,
                {
                  positionals: ['catalog-fixture'],
                  options:
                    action === 'probe'
                      ? { model: 'Lab/Model' }
                      : action === 'rebind'
                        ? { bindingPolicy: 'example.toml' }
                        : {},
                },
                {
                  io: io.io,
                  global: {
                    cwd: home,
                    json: true,
                    color: false,
                    configPath: undefined,
                    verbosity: 'normal',
                  },
                },
              );
              expect(io.err()).toBe('');
              const result: unknown = JSON.parse(io.out());
              return { code, result };
            };
            expect(await invoke('explain')).toMatchObject({
              code: 0,
              result: { routeApproval: { state: 'withdrawn' } },
            });
            for (const action of ['rebind', 'set-key', 'probe']) {
              expect(await invoke(action)).toMatchObject({
                code: 2,
                result: { reason: 'route_withdrawn' },
              });
            }
            expect(writeKey).not.toHaveBeenCalled();
          } finally {
            vi.unstubAllEnvs();
          }
        }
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

  it('retains a corrected expired period through a signed installation', async () => {
    await withCatalog(async (context, publisher) => {
      const hour = 3_600_000;
      let clock = now;
      const ctx = { ...context, now: () => clock };
      const boundary = new Date(now + hour).toISOString();
      const transfer = (sequence: number, amount: string) =>
        publisher.generation(sequence, [], '1', [
          { amount, from: new Date(now).toISOString(), until: boundary },
          { amount: '20', from: boundary },
        ]);
      const seed = transfer(1, '1');
      await installOfflineCatalog(
        {
          ...ctx,
          qualifiedSeedManifestSha256: sha256(Buffer.from(seed.manifest.payload, 'base64url')),
        },
        seed.offline,
      );
      const view = await readInstalledCatalog(ctx);
      const provider = view?.bundle.providers[0];
      const route = provider && prepareProviderRouteReview(provider, 'default');
      if (!route) throw new Error('Missing fixture route');
      const price = () =>
        ctx.store.price('staging', 'catalog-fixture/default/Lab/Model', route.routeKey, clock);
      clock += hour;
      expect(price()?.price?.rates[1]?.amount).toBe('20');
      clock += hour;
      await installOfflineCatalog(ctx, transfer(2, '100').offline);
      expect(price()).toMatchObject({
        kind: 'pending',
        retryAt: now + 7 * 24 * hour,
        price: { rates: [{ amount: '1' }, { amount: '100' }] },
      });
    });
  });

  it.each([false, true])(
    'keeps reached rates across periods without a refresh (reverse %s)',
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
          { amount: '50', from: highUntil, until: '2026-12-08T18:00:00Z' },
          { amount: '30', from: '2026-12-08T18:00:00Z', until: '2026-12-09T18:00:00Z' },
          { amount: '20', from: '2026-12-09T18:00:00Z' },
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
          kind: 'pending',
          price: { rates: [{ amount: '1' }, { amount: '50' }] },
        });
        clock = now + 72 * 3_600_000;
        expect(price()).toMatchObject({
          kind: 'pending',
          retryAt: now + 7 * 86400000,
          price: { rates: [{ amount: '1' }, { amount: '50' }] },
        });
        clock = now + 7 * 86400000;
        expect(price()).toMatchObject({
          kind: 'applied',
          price: { rates: [{ amount: '1' }, { amount: '20' }] },
        });
      });
    },
  );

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
