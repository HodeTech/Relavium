import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runProviderCommand } from '../commands/provider.js';
import { captureIo } from '../test-support.js';
import { createHomeController } from '../render/tui/home-controller.js';
import { createPopupHost } from '../popups/popup-host.js';
import { openSettings } from '../popups/settings-port.js';
import { isolateSdkEnvironment } from './fixtures/provider-header-fixture.js';
import { createModelCatalogPort } from './model-catalog-port.js';
import { createProviderResolver, providerHasKey } from './providers.js';
import { createStandardEnvKeyPolicy } from './standard-env-policy.js';
import type { KeychainStore } from '../secrets/keychain.js';
import type { FetchLike } from './validated-fetch.js';

const first = ['synthetic', 'credential', 'first'].join('-');
const second = ['synthetic', 'credential', 'second'].join('-');

describe('retained catalog credential changes', () => {
  let client: DbClient;
  beforeEach(() => {
    isolateSdkEnvironment();
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
    vi.unstubAllEnvs();
  });

  function fixture() {
    let ordinal = 0;
    let stored: string | null = null;
    let time = 1_000;
    const storeDeps = { uuid: () => `catalog-credential-${++ordinal}`, now: () => time };
    const providerStore = createProviderStore(client.db, storeDeps);
    const provider = providerStore.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1/',
    });
    const catalogStore = createModelCatalogStore(client.db, storeDeps);
    const get = vi.fn((account: string) => (account === 'openai:default' ? stored : null));
    const keychain: KeychainStore = {
      claimBuiltIn: () => Promise.resolve({ verify: () => true, close: () => {} }),
      get,
      set: (account, value) => {
        if (account === 'openai:default') stored = value;
      },
      delete: (account) => {
        if (account !== 'openai:default') return false;
        const existed = stored !== null;
        stored = null;
        return existed;
      },
    };
    const env: Record<string, string | undefined> = { OPENAI_API_KEY: first };
    const policy = createStandardEnvKeyPolicy();
    const authorizations: Array<string | null> = [];
    const fetch: FetchLike = vi.fn((input: Parameters<FetchLike>[0], init?: RequestInit) => {
      const request = new Request(input, init);
      expect(request.url).toBe('https://api.openai.com/v1/models');
      authorizations.push(request.headers.get('authorization'));
      return Promise.resolve(
        new Response(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'gpt-5.4-mini', object: 'model' },
              { id: 'gpt-upstream-only', object: 'model' },
            ],
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    // Actual resolver/SDK adapter: explicit official spelling permits a fully injected offline transport.
    const resolver = createProviderResolver(env, keychain, {
      providerStore,
      standardEnvPolicy: policy,
      validatedFetch: fetch,
    });
    const makePort = () =>
      createModelCatalogPort({ db: client.db, providers: resolver, ...storeDeps });
    const port = makePort();
    const openai = () => port.load().entries.filter((entry) => entry.provider === 'openai');
    const expectCurrent = (available: boolean) => {
      const entries = openai();
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.some((entry) => entry.available)).toBe(available);
      expect(entries.every((entry) => entry.unavailableReason === 'no-key')).toBe(!available);
      // The fresh port sees durable rows only. An invocation may add its own observation.
      expect(entries.map((entry) => ({ ...entry, observedAt: undefined }))).toEqual(
        makePort()
          .load()
          .entries.filter((entry) => entry.provider === 'openai')
          .map((entry) => ({ ...entry, observedAt: undefined })),
      );
      return entries;
    };
    return {
      port,
      provider,
      providerStore,
      catalogStore,
      policy,
      resolver,
      env,
      keychain,
      get,
      authorizations,
      fetch,
      makePort,
      expectCurrent,
      advance: () => {
        time += 1000;
      },
    };
  }

  it('keeps environment listings and TTL in the invocation while retaining user pricing', async () => {
    const f = fixture();
    f.policy.allowForInvocation('openai');
    f.catalogStore.upsert({
      providerId: f.provider.id,
      modelId: 'gpt-5.4-mini',
      source: 'user',
      inputCostPerMtokMicrocents: 42,
      outputCostPerMtokMicrocents: 85,
    });
    const seen = (port: ReturnType<typeof f.makePort>) =>
      port.load().entries.find((entry) => entry.modelId === 'gpt-5.4-mini');
    await f.port.refresh();
    expect(seen(f.port)).toMatchObject({ observedAt: 1000, pricingSource: 'user' });
    expect(await f.port.refreshIfStale()).toBeUndefined();
    expect(f.catalogStore.listAll()).toMatchObject([
      { source: 'user', inputCostPerMtokMicrocents: 42 },
    ]);
    expect(f.catalogStore.providerRefreshedAt(f.provider.id)).toBeUndefined();
    const reopened = f.makePort();
    expect(seen(reopened)?.observedAt).toBeUndefined();
    await reopened.refreshIfStale();
    f.env['OPENAI_API_KEY'] = second;
    expect(seen(f.port)?.observedAt).toBeUndefined();
    await f.port.refreshIfStale();
    expect(f.authorizations).toEqual([`Bearer ${first}`, `Bearer ${first}`, `Bearer ${second}`]);
    expect(client.sqlite.prepare('SELECT * FROM native_keychain_discovery').all()).toEqual([]);
  });

  it.each(['set-key', 'remove-key'] as const)(
    'retires evidence before %s, even if registry publication fails',
    async (action) => {
      const f = fixture();
      f.keychain.set('openai:default', first);
      f.providerStore.setKeychainRef('openai', 'openai:default');
      await f.port.refresh();
      expect(f.makePort().load().refreshedAt).toBe(1000);
      const pending = f.catalogStore.startKeychainDiscovery(f.provider.id, 1);
      if (pending === undefined) throw new Error('expected pending discovery');
      client.sqlite
        .exec(`CREATE TRIGGER fail_registry BEFORE UPDATE OF api_key_keychain_ref ON llm_providers
      BEGIN SELECT RAISE(ABORT,'failed registry'); END`);
      const beforeWrite = vi.fn(() => {
        expect(f.catalogStore.keychainCheckedAt(f.provider.id, 1)).toBeUndefined();
        expect(f.providerStore.get('openai')?.nativeBindingRevision).toBe(0);
      });
      const deps = {
        io: captureIo().io,
        global: {
          cwd: process.cwd(),
          verbosity: 'normal',
          json: false,
          color: false,
          configPath: undefined,
        } as const,
        readSecret: () => Promise.resolve(second),
        store: f.providerStore,
        keychain: {
          ...f.keychain,
          set: (account: string, key: string) => {
            beforeWrite();
            f.keychain.set(account, key);
          },
          delete: (account: string) => {
            beforeWrite();
            return f.keychain.delete(account);
          },
        },
        resolver: f.resolver,
      };
      await expect(
        runProviderCommand({ action, name: 'openai', force: action === 'remove-key' }, deps),
      ).rejects.toThrow();
      expect(beforeWrite).toHaveBeenCalledTimes(action === 'set-key' ? 2 : 1);
      expect(
        f.catalogStore.publishKeychainDiscovery(f.provider.id, 1, pending, [], 1000),
      ).toBeUndefined();
      expect(f.catalogStore.startKeychainDiscovery(f.provider.id, 1)).toBeUndefined();
      expect(f.keychain.get('openai:default')).toBe(action === 'set-key' ? first : null);
      if (action === 'set-key') {
        expect(f.providerStore.get('openai')?.nativeBindingRevision).toBe(2);
        expect(f.makePort().load().refreshedAt).toBeUndefined();
      } else {
        // Simulate an OS account present after an interrupted removal.
        f.keychain.set('openai:default', second);
        const reopened = f.makePort();
        expect(reopened.load().refreshedAt).toBeUndefined();
        f.env['RELAVIUM_OPENAI_API_KEY'] = first;
        expect(f.resolver.availability?.('openai')?.status).toBe('repair-required');
        expect(() => f.resolver.keyFor('openai')).toThrow('provider set-key openai');
        expect(reopened.load('connected').entries.some((row) => row.provider === 'openai')).toBe(
          false,
        );
        const count = f.authorizations.length;
        expect(await reopened.refreshIfStale()).toBeUndefined();
        await reopened.refresh();
        expect(f.authorizations).toHaveLength(count);
        expect(reopened.load().refreshedAt).toBeUndefined();
        expect(f.makePort().load().refreshedAt).toBeUndefined();
      }
      const reopened = f.makePort();
      client.sqlite.exec('DROP TRIGGER fail_registry');
      await runProviderCommand({ action: 'set-key', name: 'openai' }, deps);
      expect(f.providerStore.get('openai')?.nativeBindingRevision).toBe(
        action === 'set-key' ? 3 : 2,
      );
      await reopened.refreshIfStale();
      expect(f.makePort().load().refreshedAt).toBe(1000);
    },
  );

  it('retains an empty or priced-only completed check across reopen without replacing prices', async () => {
    const f = fixture();
    f.keychain.set('openai:default', first);
    f.providerStore.setKeychainRef('openai', 'openai:default');
    const modelId = 'gpt-5.4-mini';
    f.catalogStore.upsert({
      providerId: f.provider.id,
      modelId,
      source: 'user',
      inputCostPerMtokMicrocents: 42,
      outputCostPerMtokMicrocents: 85,
    });
    for (const listed of [true, false]) {
      const start = f.catalogStore.startKeychainDiscovery(f.provider.id, 1);
      if (start === undefined) throw new Error('expected pending discovery');
      f.catalogStore.publishKeychainDiscovery(
        f.provider.id,
        1,
        start,
        listed ? [{ modelId, displayName: modelId }] : [],
        1000,
      );
      const port = f.makePort();
      const view = port.load();
      expect(view.refreshedAt).toBe(1000);
      const row = view.entries.find((entry) => entry.modelId === modelId);
      expect(row?.observedAt).toBe(listed ? 1000 : undefined);
      expect(row?.pricingSource).toBe('user');
      expect(await port.refreshIfStale()).toBeUndefined();
    }
    f.providerStore.beginNativeKeyChange('openai');
    expect(f.makePort().load().refreshedAt).toBeUndefined();
    expect(f.catalogStore.listAll()).toMatchObject([
      { source: 'user', inputCostPerMtokMicrocents: 42 },
    ]);
  });

  it('suppresses stale observations after an external OS edit at the same revision until a successful check', async () => {
    const f = fixture();
    f.keychain.set('openai:default', first);
    f.providerStore.setKeychainRef('openai', 'openai:default');
    await f.port.refresh();
    const peer = f.makePort();
    const seen = (port: typeof peer) =>
      port.load().entries.find((row) => row.modelId === 'gpt-5.4-mini')?.observedAt;
    expect(seen(f.port)).toBe(1000);
    f.advance();
    f.keychain.set('openai:default', second);
    expect(seen(f.port)).toBeUndefined();
    expect(seen(peer)).toBeUndefined();
    expect(peer.load().refreshedAt).toBeUndefined();
    expect(f.providerStore.get('openai')?.nativeBindingRevision).toBe(1);
    await peer.refreshIfStale();
    expect(f.authorizations).toEqual([`Bearer ${first}`, `Bearer ${second}`]);
    expect(seen(f.port)).toBe(2000);
    expect(seen(peer)).toBe(2000);
    expect(await peer.refreshIfStale()).toBeUndefined();
  });

  it('separates keychain history from a fallback with identical bytes in both directions', async () => {
    const f = fixture();
    f.policy.allowForInvocation('openai');
    f.keychain.set('openai:default', first);
    f.providerStore.setKeychainRef('openai', 'openai:default');
    await f.port.refresh();
    const reopened = f.makePort();
    expect(reopened.load().refreshedAt).toBe(1000);
    expect(await reopened.refreshIfStale()).toBeUndefined();
    f.keychain.delete('openai:default');
    expect(reopened.load().refreshedAt).toBeUndefined();
    f.advance();
    await reopened.refreshIfStale();
    expect(reopened.load().refreshedAt).toBe(2000);
    expect(f.makePort().load().refreshedAt).toBeUndefined();
    f.keychain.set('openai:default', first);
    expect(reopened.load().refreshedAt).toBe(1000);
    expect(f.catalogStore.providerRefreshedAt(f.provider.id)).toBe(1000);
    expect(f.authorizations).toHaveLength(2);
  });

  it('updates a retained static/live catalog after named-source grant, manual key changes, and removal', async () => {
    const f = fixture();
    f.catalogStore.replaceProviderModels(
      f.provider.id,
      [{ modelId: 'gpt-5.4-mini', displayName: 'Fixture' }],
      1000,
    );
    const original = f.expectCurrent(false);
    expect(providerHasKey(f.resolver, 'openai')).toBe(false);
    expect(
      (await f.port.refresh()).providers.find((result) => result.provider === 'openai')?.status,
    ).toBe('skipped-no-key');
    expect(f.fetch).not.toHaveBeenCalled();
    f.policy.allowForInvocation('openai');
    expect(providerHasKey(f.resolver, 'openai')).toBe(true);
    const granted = f.expectCurrent(true);
    expect(original.every((entry) => entry.unavailableReason === 'no-key')).toBe(true);
    expect(granted.some((entry) => entry.modelId === 'gpt-5.4-mini' && entry.available)).toBe(true);
    expect(
      (await f.port.refresh()).providers.find((result) => result.provider === 'openai')?.status,
    ).toBe('refreshed');
    expect(f.authorizations).toEqual([`Bearer ${first}`]);
    // Current values are resolved at discovery, not captured by the granted source or catalog view.
    f.env['OPENAI_API_KEY'] = second;
    await f.port.refresh();
    expect(f.authorizations.at(-1)).toBe(`Bearer ${second}`);
    f.env['OPENAI_API_KEY'] = '';
    f.expectCurrent(false);
    expect(
      (await f.port.refresh()).providers.find((result) => result.provider === 'openai')?.status,
    ).toBe('skipped-no-key');
    expect(f.authorizations).toHaveLength(2);
    f.keychain.set('openai:default', first);
    f.expectCurrent(true);
    await f.port.refresh();
    expect(f.authorizations.at(-1)).toBe(`Bearer ${first}`);
    f.keychain.set('openai:default', second);
    await f.port.refresh();
    expect(f.authorizations.at(-1)).toBe(`Bearer ${second}`);
    f.keychain.delete('openai:default');
    f.expectCurrent(false);
    expect(
      (await f.port.refresh()).providers.find((result) => result.provider === 'openai')?.status,
    ).toBe('skipped-no-key');
    expect(f.authorizations).toHaveLength(4);
  });

  it('makes a later manual key usable without granting a pending standard source, then returns to pending after removal', async () => {
    const f = fixture();
    f.expectCurrent(false);
    f.keychain.set('openai:default', second);
    f.expectCurrent(true);
    const report = await f.port.refresh();
    expect(report.providers.find((result) => result.provider === 'openai')?.status).toBe(
      'refreshed',
    );
    expect(f.authorizations).toEqual([`Bearer ${second}`]);
    f.keychain.delete('openai:default');
    f.expectCurrent(false);
    expect(() => f.resolver.keyFor('openai')).toThrow('has not been allowed');
    expect(
      (await f.port.refresh()).providers.find((result) => result.provider === 'openai')?.status,
    ).toBe('skipped-no-key');
    expect(f.authorizations).toHaveLength(1);
  });

  it('re-evaluates TTL refresh eligibility after a formerly pending source becomes authorized', async () => {
    const f = fixture();
    f.expectCurrent(false);
    expect(await f.port.refreshIfStale()).toBeUndefined();
    expect(f.fetch).not.toHaveBeenCalled();
    f.policy.allowForInvocation('openai');
    const report = await f.port.refreshIfStale();
    expect(report?.providers.find((result) => result.provider === 'openai')?.status).toBe(
      'refreshed',
    );
    f.expectCurrent(true);
    expect(f.authorizations).toEqual([`Bearer ${first}`]);
    f.env['OPENAI_API_KEY'] = '';
    f.expectCurrent(false);
    expect(await f.port.refreshIfStale()).toBeUndefined();
    expect(f.authorizations).toHaveLength(1);
  });

  it('samples on actual Home /models open and refresh events while repeated renderer snapshot reads do not probe keys', async () => {
    const f = fixture();
    // The `/models` popup over the Home's own port, on a popup host the test is the slot of (ADR-0148 §3: the catalog is read when the
    // popup opens and after a refresh, never while a frame is drawn).
    const host = createPopupHost({ placement: 'overlay' });
    host.bindOpenGate(() => undefined);
    host.bindVisibility(() => true);
    host.bindPageRows(() => 17);
    host.bindInnerWidth(() => 66);
    const controller = createHomeController({
      startChat: () => Promise.reject(new Error('chat is not exercised')),
      homeStore: {
        read: () => ({
          failedRuns: [],
          recentSessions: [],
          recentRuns: [],
          recentAgents: [],
          unreadableRuns: [],
          totals: { attention: 0, sessions: 0, runs: 0 },
          isEmpty: true,
        }),
      },
      onExit: vi.fn(),
      onError: vi.fn(),
      announce: vi.fn(),
      openSettings: ({ command, chat }) => {
        void openSettings({ host, port: chat, command, origin: 'home' });
      },
      models: {
        ...f.port,
        currentDefault: () => undefined,
        currentEffort: () => undefined,
        writeDefault: () => undefined,
      },
    });
    /** The rows of the open list once its refresh has settled (the line above them no longer says a refresh is in flight). */
    const settledRows = async () => {
      // Lazy popup loading can exceed a poll interval on a cold worker. Wait for the
      // actual model-list publication and let the suite's outer deadline guard hangs.
      await new Promise<void>((resolve) => {
        const check = () => {
          const content = host.getSnapshot().frame?.steps[0]?.content;
          if (content?.kind !== 'list' || content.heading?.status === 'running') return;
          unsubscribe();
          resolve();
        };
        const unsubscribe = host.subscribe(check);
        check();
      });
      const content = host.getSnapshot().frame?.steps[0]?.content;
      return content?.kind === 'list' ? content.rows : [];
    };
    const openai = (rows: Awaited<ReturnType<typeof settledRows>>) =>
      rows.filter((row) => row.section !== true && (row.detail ?? '').includes('OpenAI'));
    const open = () => {
      for (const char of '/models') controller.handleKey(char, {});
      controller.handleKey('', { return: true });
    };
    open();
    const keyless = await settledRows();
    expect(openai(keyless)).toEqual([]);
    const firstView = host.getSnapshot();
    const reads = f.get.mock.calls.length;
    for (let frame = 0; frame < 100; frame++) expect(host.getSnapshot()).toBe(firstView);
    expect(f.get).toHaveBeenCalledTimes(reads);
    host.input('', { escape: true });
    f.policy.allowForInvocation('openai');
    open();
    const second = await settledRows();
    expect(
      openai(second).some((row) => row.label === 'gpt-5.4-mini' && row.reason === undefined),
    ).toBe(true);
    expect(openai(second).some((row) => row.label === 'gpt-upstream-only')).toBe(false);
    expect(f.authorizations).toEqual([`Bearer ${first}`]);
    const secondView = host.getSnapshot();
    const afterRefresh = f.get.mock.calls.length;
    for (let frame = 0; frame < 100; frame++) expect(host.getSnapshot()).toBe(secondView);
    expect(f.get).toHaveBeenCalledTimes(afterRefresh);
    host.input('', { escape: true });
    f.env['OPENAI_API_KEY'] = '';
    open();
    const third = await settledRows();
    expect(openai(third)).toEqual([]);
    expect(f.authorizations).toHaveLength(1);
    host.dispose();
    await controller.teardownActive();
  });
});
