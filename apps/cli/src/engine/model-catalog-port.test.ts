import { createClient, runMigrations, type DbClient } from '@relavium/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmProvider, ModelListing } from '@relavium/llm';
import { invocationFixture } from '../process/invocation.test-support.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { SessionHomeLifetime } from '../home/session-home-lifetime.js';
import { CliError } from '../process/cli-error.js';

import { WorkerChoices } from '../delegation/worker-choices.js';
import { createModelCatalogPort } from './model-catalog-port.js';
import type { ProviderResolver } from './providers.js';

/**
 * The SHARED `/models` catalog port (the Home default-write picker + the chat reseat picker, ADR-0059/ADR-0064).
 * The refresh trio is a thin re-composition of already-tested pieces (buildMergedCatalog, the refresh service); the
 * load-bearing new behavior is that `load()` KEYS the merge off the resolver — a model whose provider has no key is
 * dimmed `no-key`, never offered as selectable. Registry-only (no db seed needed — `MODEL_PRICING` carries the id).
 */
describe('createModelCatalogPort', () => {
  let client: DbClient;
  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
  });
  afterEach(() => {
    client.sqlite.close();
  });

  const resolver = (hasKey: boolean): ProviderResolver => ({
    resolveProvider: () => undefined,
    keyFor: (): string => {
      if (!hasKey) throw new Error('no key');
      return 'k';
    },
    hasKey: () => hasKey,
  });

  it.each([false, true])(
    'skips the pricing read without reviewed choices (inspector=%s)',
    (enabled) => {
      const requiresVerifiedPricing = vi.fn(() => true);
      const providers = {
        ...resolver(true),
        ...(enabled && { inspectReviewedRoute: () => undefined }),
      };
      const port = createModelCatalogPort({
        db: client.db,
        providers,
        requiresVerifiedPricing,
        now: () => 0,
        uuid: () => 'unused',
      });
      expect(port.load('connected').entries.length).toBeGreaterThan(0);
      expect(port.load('all').entries.length).toBeGreaterThan(0);
      expect(requiresVerifiedPricing).not.toHaveBeenCalled();
    },
  );

  it('keeps a reviewed worker on its first favorite write but refuses a hidden model', async () => {
    const port = createModelCatalogPort({
      db: client.db,
      providers: {
        ...resolver(true),
        hasKey: (id) => id === 'openai',
        captureConnection: () => () => true,
      },
      now: () => 0,
      uuid: () => 'first-favorite',
    });
    const choices = new WorkerChoices({
      catalog: port,
      parent: { provider: 'openai', model: 'gpt-5.4' },
      review: (request) => {
        request.decision([0], 'chat');
        return Promise.resolve(true);
      },
      current: () => true,
      parentCurrent: () => true,
      capped: () => false,
      mode: () => 'ask',
    });
    try {
      const modelId = 'gpt-5.4-mini';
      const entry = port.load('connected').entries.find((item) => item.modelId === modelId);
      if (!entry) throw new Error('Missing model');
      const list = await choices.browse(
        { purpose: 'worker', tools: false, review: true, query: modelId },
        1,
        {},
      );
      if (!('models' in list) || !list.models[0]) throw new Error('Missing model choice');
      const route = choices.admit({ key: list.models[0].choice }, 'worker', false, {});
      if ('reason' in route) throw new Error(route.reason);
      expect(route.model).toBe(modelId);
      expect([route.valid(), route.returns()]).toEqual([true, true]);
      expect(port.changePreference(entry, { favorite: true })).toBe('saved');
      expect([route.valid(), route.returns()]).toEqual([true, true]);
      expect(port.changePreference(entry, { hidden: true })).toBe('saved');
      expect([route.valid(), route.returns()]).toEqual([false, false]);
    } finally {
      choices.close();
    }
  });
  it('revalidates the inherited native account without sampling unrelated providers', () => {
    const endpoint = vi.fn(() => undefined);
    let connected = true;
    let revision = 0;
    const keyFor: ProviderResolver['keyFor'] = (provider) => {
      if (!connected) throw new CliError('invalid_invocation', 'Disconnected');
      return 'fixture-' + provider;
    };
    const probe = vi.fn(keyFor);
    const port = createModelCatalogPort({
      db: client.db,
      providers: {
        ...resolver(true),
        keyFor: probe,
        endpointBaseIdentity: endpoint,
        availability: () => ({ status: 'missing', keychainHealth: 'available' }),
        captureConnection: () => {
          const captured = revision;
          return () => captured === revision;
        },
      },
      now: () => 0,
      uuid: () => 'native-worker',
    });
    const choices = new WorkerChoices({
      catalog: port,
      parent: { provider: 'deepseek', model: 'deepseek-flash' },
      review: () => Promise.resolve(false),
      current: () => true,
      parentCurrent: () => true,
      capped: () => false,
      mode: () => 'ask',
    });
    try {
      const route = choices.admit({ key: 'inherit' }, 'worker', true, {});
      if ('reason' in route) throw new Error(route.reason);
      const before = port.load('connected').entries;
      expect(before.some((entry) => entry.provider !== 'deepseek')).toBe(true);
      endpoint.mockClear();
      expect(port.load('connected', 'deepseek').entries).toEqual(
        before.filter((entry) => entry.provider === 'deepseek'),
      );
      expect(endpoint.mock.calls).toEqual([['deepseek']]);
      probe.mockClear();
      expect(route.valid()).toBe(true);
      expect(route.returns()).toBe(true);
      expect(probe.mock.calls.map(([id]) => id)).toEqual(['deepseek', 'deepseek']);
      connected = false;
      expect(route.valid()).toBe(false);
      connected = true;
      const selected = before.find((entry) => entry.modelId === 'deepseek-flash');
      if (!selected) throw new Error('Missing selected model');
      expect(port.changePreference(selected, { hidden: true })).toBe('saved');
      expect([route.valid(), route.returns()]).toEqual([false, false]);
      expect(port.changePreference(selected, { hidden: false })).toBe('saved');
      expect(route.valid()).toBe(true);
      revision++;
      expect(route.returns()).toBe(false);
    } finally {
      choices.close();
    }
  });

  it('scopes the chat picker to providers with keys and retains the full catalog for management', () => {
    let hasOpenAI = true;
    const port = createModelCatalogPort({
      db: client.db,
      providers: { ...resolver(false), hasKey: (id) => hasOpenAI && id === 'openai' },
      now: () => 0,
      uuid: () => 'catalog-scope',
    });
    expect(new Set(port.load('connected').entries.map(({ provider }) => provider))).toEqual(
      new Set(['openai']),
    );
    expect(port.load().entries.some(({ provider }) => provider === 'anthropic')).toBe(true);
    hasOpenAI = false;
    expect(port.load('connected').entries).toEqual([]);
  });

  it.each(['refresh', 'refreshIfStale'] as const)(
    '%s returns a rejecting Promise when its owner already stopped',
    async (method) => {
      const f = invocationFixture();
      const home = new SessionHomeLifetime(f.invocation, () => () => undefined);
      const providers = resolver(true);
      const resolveProvider = vi.spyOn(providers, 'resolveProvider');
      const port = createModelCatalogPort({
        db: client.db,
        providers,
        now: () => 0,
        uuid: () => 'stopped-catalog',
        workOwner: home.surface.work,
      });
      home.surface.work.stop();
      // An immediate .catch is part of the Promise API, including refused entry.
      const cause = await port[method]().catch((error: unknown) => error);
      expect(home.surface.work.isStoppedFailure(cause)).toBe(true);
      expect(resolveProvider).not.toHaveBeenCalled();
      await home.surface.work.close();
    },
  );

  it.each(['refresh', 'refreshIfStale'] as const)(
    '%s enters admitted discovery before returning its Promise',
    async (method) => {
      const f = invocationFixture();
      const home = new SessionHomeLifetime(f.invocation, () => () => undefined);
      const providers = resolver(false);
      const keyFor = vi.spyOn(providers, 'keyFor');
      const port = createModelCatalogPort({
        db: client.db,
        providers,
        now: () => 0,
        uuid: () => 'admitted-catalog',
        workOwner: home.surface.work,
      });
      const refresh = port[method]().catch((cause: unknown) => cause);
      try {
        expect(keyFor, 'CATALOG_ADMISSION_PRECEDES_PROMISE_RETURN').toHaveBeenCalled();
      } finally {
        await home.surface.work.close();
        await refresh;
      }
    },
  );

  it('retains the existing recoverable cache-read policy while joining its actual work', async () => {
    const f = invocationFixture();
    const home = new SessionHomeLifetime(f.invocation, () => () => undefined);
    const close = vi.fn();
    home.adoptStore({ close });
    const port = createModelCatalogPort({
      db: client.db,
      providers: resolver(true),
      now: () => 0,
      uuid: () => 'synthetic-read',
      workOwner: home.surface.work,
    });
    const cause = new Error('PRIVATE_OPTIONAL_CACHE_READ');
    const read = vi.spyOn(client.sqlite, 'prepare').mockImplementation(() => {
      throw cause;
    });
    try {
      const drive = home.execute(async () => {
        await expect(port.refreshIfStale()).rejects.toBe(cause);
        expect(f.registry.observations.exitCode(), 'CATALOG_OPTIONAL_READ_STAYS_RECOVERABLE').toBe(
          0,
        );
        return 0;
      });
      expect(await drive).toBe(0);
      expect(close).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
    }
  });

  it.each(['clock', 'store'] as const)(
    'observes a local %s failure before a held sibling discovery settles',
    async (kind) => {
      const f = invocationFixture();
      const home = new SessionHomeLifetime(f.invocation, () => () => undefined);
      const close = vi.fn();
      home.adoptStore({ close });
      const primary = new Error('PRIVATE_CATALOG_LOCAL_FAILURE');
      let finish: (models: ModelListing[]) => void = () => undefined;
      const listing = new Promise<ModelListing[]>((resolve) => {
        finish = resolve;
      });
      const provider = (id: 'anthropic' | 'openai'): LlmProvider => ({
        id,
        supports: CHAT_TEXT_CAPABILITY_FLAGS,
        generate: () => {
          throw new Error('unexpected generate');
        },
        stream: () => {
          throw new Error('unexpected stream');
        },
        listModels: () => (id === 'anthropic' ? listing : Promise.resolve([])),
      });
      let clockReads = 0;
      const port = createModelCatalogPort({
        db: client.db,
        workOwner: home.surface.work,
        providers: {
          resolveProvider: (id) =>
            id === 'anthropic' || id === 'openai' ? provider(id) : undefined,
          keyFor: (id) => {
            if (id !== 'anthropic' && id !== 'openai')
              throw new CliError('invalid_invocation', 'no synthetic key');
            return 'synthetic-catalog-key';
          },
        },
        uuid: () => {
          if (kind === 'store') throw primary;
          return 'synthetic-row';
        },
        now: () => {
          if (kind === 'clock' && ++clockReads === 2) throw primary;
          return 0;
        },
      });
      let settled = false;
      const drive = home
        .execute(async () => {
          await port.refresh();
          return 0;
        })
        .then((code) => {
          settled = true;
          return code;
        });
      await vi.waitFor(() => expect(home.surface.work.firstFailure?.cause).toBe(primary));
      expect(f.registry.observations.exitCode(), 'CATALOG_LOCAL_FAILURE_BEFORE_SIBLING_JOIN').toBe(
        9,
      );
      expect(f.registry.budget.deadline()).toBe(3000);
      expect(close).not.toHaveBeenCalled();
      expect(settled).toBe(false);
      finish([]);
      expect(await drive).toBe(9);
      expect(close).toHaveBeenCalledOnce();
    },
  );

  it('holds the shared Home database through raw discovery and refuses its post-stop write', async () => {
    const f = invocationFixture();
    const home = new SessionHomeLifetime(f.invocation, () => () => undefined);
    const close = vi.fn();
    home.adoptStore({ close });
    let finish: (models: ModelListing[]) => void = () => undefined;
    const listing = new Promise<ModelListing[]>((resolve) => {
      finish = resolve;
    });
    const provider: LlmProvider = {
      id: 'anthropic',
      supports: CHAT_TEXT_CAPABILITY_FLAGS,
      generate: () => {
        throw new Error('unexpected generate');
      },
      stream: () => {
        throw new Error('unexpected stream');
      },
      listModels: () => listing,
    };
    const port = createModelCatalogPort({
      db: client.db,
      providers: {
        resolveProvider: (id) => (id === 'anthropic' ? provider : undefined),
        keyFor: () => 'synthetic-catalog-key',
      },
      now: () => 0,
      uuid: () => 'catalog-id',
      workOwner: home.surface.work,
    });
    let refresh: ReturnType<typeof port.refresh> | undefined;
    const drive = home.execute(() => {
      refresh = port.refresh();
      void refresh.catch(() => undefined); // Observe rejection while actual discovery remains held.
      return Promise.resolve(0);
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(close, 'HOME_DISCOVERY_BEFORE_SHARED_DATABASE_CLOSE').not.toHaveBeenCalled();
    expect(f.registry.activeOwners).toBe(1);
    finish([{ id: 'synthetic-late-model' }]);
    await drive;
    expect(
      home.surface.work.isStoppedFailure(await refresh?.catch((cause: unknown) => cause)),
    ).toBe(true);
    expect(close).toHaveBeenCalledOnce();
    expect(client.sqlite.prepare('SELECT COUNT(*) AS count FROM llm_providers').get()).toEqual({
      count: 0,
    });
    expect(f.registry.activeOwners).toBe(0);
  });

  it('load() surfaces the static registry as AVAILABLE when the provider has a key', () => {
    const port = createModelCatalogPort({
      db: client.db,
      providers: resolver(true),
      now: () => 0,
      uuid: () => 'u',
    });
    const entry = port.load().entries.find((e) => e.modelId === 'claude-haiku-5-5');
    expect(entry?.available).toBe(true);
    expect(port.load().entries.some(({ modelId }) => modelId === 'claude-sonnet-4-6')).toBe(false);
  });

  it('load() DIMS a model whose provider has no key (no-key), never offering an uncallable model', () => {
    const port = createModelCatalogPort({
      db: client.db,
      providers: resolver(false),
      now: () => 0,
      uuid: () => 'u',
    });
    const entry = port.load().entries.find((e) => e.modelId === 'claude-haiku-5-5');
    expect(entry?.available).toBe(false);
    expect(entry?.unavailableReason).toBe('no-key');
  });
});
