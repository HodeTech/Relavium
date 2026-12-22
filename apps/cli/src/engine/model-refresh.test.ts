import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { randomUUID } from 'node:crypto';

import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
  type Db,
  type DbClient,
} from '@relavium/db';
import type { LlmProvider, ModelListing, BuiltInProviderId } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CliError } from '../process/cli-error.js';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { createProviderResolver, KNOWN_PROVIDERS } from './providers.js';
import { createModelRefreshService, TTL_MS, type ModelRefreshDeps } from './model-refresh.js';

/**
 * S5 refresh-orchestrator tests (ADR-0064 §5). All NETWORK-FREE: a stub resolver whose `listModels` returns
 * canned {@link ModelListing}s or throws, over a real in-memory `history.db` (so the store's atomic tally / TTL /
 * FK ordering are exercised end-to-end). Asserts per-provider isolation, the skip statuses, the added/updated/
 * deactivated tally, the TTL, and — the security invariant — that no provider key ever appears in a report.
 */

const SECRET_KEY = 'sk-super-secret-key-value';

/** A minimal {@link LlmProvider} — only `id` + the optional `listModels` matter to the refresh; the required
 *  seam methods throw (never reached here). No `any` / unsafe `as`: the object satisfies the interface. */
function stubProvider(id: BuiltInProviderId, listModels?: LlmProvider['listModels']): LlmProvider {
  return {
    id,
    generate: () => Promise.reject(new Error('stub generate not used')),
    stream: () => {
      throw new Error('stub stream not used');
    },
    supports: CHAT_TEXT_CAPABILITY_FLAGS,
    ...(listModels === undefined ? {} : { listModels }),
  };
}

/** A resolver stub: `adapters[id]` is the (keyless) adapter; `keys[id]` is that provider's key (absent ⇒ throw). */
function stubResolver(config: {
  readonly adapters: Partial<Record<BuiltInProviderId, LlmProvider>>;
  readonly keys: Partial<Record<BuiltInProviderId, string>>;
}): Pick<ModelRefreshDeps, 'resolveProvider' | 'keyFor'> {
  return {
    resolveProvider: (id) => config.adapters[id],
    keyFor: (id) => {
      const key = config.keys[id];
      if (key === undefined) {
        throw new Error(`no key for ${id}`);
      }
      return key;
    },
  };
}

/** A single canned listing. */
function listing(id: string, contextWindowTokens?: number): ModelListing {
  return {
    id,
    displayName: id,
    ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
  };
}

describe('createModelRefreshService', () => {
  let client: DbClient;
  let db: Db;
  const nowRef = { value: 1_700_000_000_000 };

  beforeEach(() => {
    client = createClient(':memory:');
    runMigrations(client.db);
    db = client.db;
    nowRef.value = 1_700_000_000_000;
  });
  afterEach(() => {
    client.sqlite.close();
  });

  function service(
    resolver: Pick<ModelRefreshDeps, 'resolveProvider' | 'keyFor' | 'discoveryBaseUrl'>,
    ids: BuiltInProviderId[],
  ) {
    const storeDeps = { uuid: () => randomUUID(), now: () => nowRef.value };
    const providerStore = createProviderStore(db, storeDeps);
    const catalogStore = createModelCatalogStore(db, storeDeps);
    const svc = createModelRefreshService({
      ...resolver,
      atomically: catalogStore.withRefreshWrite,
      providerStore,
      catalogStore,
      knownProviderIds: ids,
      knownProviders: KNOWN_PROVIDERS,
      now: () => nowRef.value,
    });
    return { svc, providerStore, catalogStore };
  }

  it('does not refresh a provider whose freshness could not be read', async () => {
    const resolver = stubResolver({ adapters: {}, keys: { anthropic: SECRET_KEY } });
    const { svc, providerStore } = service(resolver, ['anthropic']);
    const read = vi.spyOn(providerStore, 'get').mockImplementation(() => {
      throw new Error('unreadable');
    });
    await expect(svc.refreshIfStale()).rejects.toThrow('unreadable');
    expect(read).toHaveBeenCalledOnce();
  });

  it('still refreshes a stale sibling when an optional freshness read fails', async () => {
    const resolver = stubResolver({
      adapters: {
        openai: stubProvider('openai', () => Promise.resolve([listing('gpt-x', 100)])),
      },
      keys: { anthropic: SECRET_KEY, openai: SECRET_KEY },
    });
    const { svc, providerStore } = service(resolver, ['anthropic', 'openai']);
    vi.spyOn(providerStore, 'get').mockImplementationOnce(() => {
      throw new Error('unreadable');
    });
    expect((await svc.refreshIfStale())?.providers).toMatchObject([
      { provider: 'openai', status: 'refreshed' },
    ]);
  });

  recordingCase('counts an account list failure once', async () => {
    await verifyRecording(['discovery_failed'], async () => {
      const resolver = stubResolver({
        adapters: {
          anthropic: stubProvider('anthropic', () => Promise.reject(new Error('PRIVATE_REPLY'))),
        },
        keys: { anthropic: SECRET_KEY },
      });
      const { svc } = service(resolver, ['anthropic']);
      await svc.refresh();
    });
  });
  it('isolates a per-provider failure — one provider throws, the others still refresh', async () => {
    const resolver = stubResolver({
      adapters: {
        anthropic: stubProvider('anthropic', () =>
          Promise.reject(new Error('anthropic list failed')),
        ),
        openai: stubProvider('openai', () => Promise.resolve([listing('gpt-x', 100)])),
      },
      keys: { anthropic: SECRET_KEY, openai: SECRET_KEY },
    });
    const { svc, catalogStore } = service(resolver, ['anthropic', 'openai']);

    const report = await svc.refresh();
    const byId = new Map(report.providers.map((p) => [p.provider, p]));
    expect(byId.get('anthropic')?.status).toBe('failed');
    expect(byId.get('anthropic')?.error).toBe('anthropic list failed');
    expect(byId.get('openai')).toMatchObject({ status: 'refreshed', added: 1 });
    // openai still wrote its row despite anthropic failing.
    expect(catalogStore.listAll().map((m) => m.modelId)).toEqual(['gpt-x']);
  });

  it('skips a provider with no resolvable key (skipped-no-key, not an error)', async () => {
    const resolver = stubResolver({
      adapters: { openai: stubProvider('openai', () => Promise.resolve([listing('gpt-x')])) },
      keys: { openai: SECRET_KEY }, // anthropic has no key
    });
    const { svc } = service(resolver, ['anthropic', 'openai']);

    const report = await svc.refresh();
    const byId = new Map(report.providers.map((p) => [p.provider, p]));
    expect(byId.get('anthropic')?.status).toBe('skipped-no-key');
    expect(byId.get('openai')?.status).toBe('refreshed');
  });

  it('does not recreate an implicit connection removed while its model listing was in flight', async () => {
    let keyAvailable = true;
    const { svc, providerStore, catalogStore } = service(
      {
        keyFor: () => {
          if (!keyAvailable) throw new CliError('invalid_invocation', 'No key is configured.');
          return SECRET_KEY;
        },
        resolveProvider: () =>
          stubProvider('openai', () => {
            keyAvailable = false;
            return Promise.resolve([listing('old-account-model')]);
          }),
      },
      ['openai'],
    );
    const report = await svc.refresh();
    expect(report.providers).toEqual([{ provider: 'openai', status: 'skipped-no-key' }]);
    expect(providerStore.get('openai')).toBeUndefined();
    expect(catalogStore.listAll()).toEqual([]);
  });

  it('skips a connected provider whose adapter has no listModels (skipped-unsupported)', async () => {
    const resolver = stubResolver({
      adapters: { gemini: stubProvider('gemini') }, // adapter present but no listModels
      keys: { gemini: SECRET_KEY },
    });
    const { svc, catalogStore } = service(resolver, ['gemini']);

    const report = await svc.refresh();
    expect(report.providers).toEqual([{ provider: 'gemini', status: 'skipped-unsupported' }]);
    expect(catalogStore.listAll()).toEqual([]);
  });

  it('refreshes models on an existing connection without rewriting its registration', async () => {
    const baseUrl = 'https://gateway.example/v1';
    const { svc, providerStore, catalogStore } = service(
      {
        ...stubResolver({
          adapters: { openai: stubProvider('openai', () => Promise.resolve([listing('model-a')])) },
          keys: { openai: SECRET_KEY },
        }),
        discoveryBaseUrl: () => baseUrl,
      },
      ['openai'],
    );
    const saved = providerStore.upsert({ name: 'openai', displayName: 'Team gateway', baseUrl });
    nowRef.value += 1_000;

    expect(await svc.refresh()).toMatchObject({
      providers: [{ provider: 'openai', status: 'refreshed', added: 1 }],
    });
    expect(providerStore.get('openai')).toEqual(saved);
    expect(catalogStore.listByProvider(saved.id).map((model) => model.modelId)).toEqual([
      'model-a',
    ]);
  });

  it('keeps the previous list when a connection changes while its refresh is pending', async () => {
    const baseUrl = 'https://gateway.example/v1';
    let finishDiscovery: (models: ModelListing[]) => void = () => {};
    const modelList = new Promise<ModelListing[]>((resolve) => {
      finishDiscovery = resolve;
    });
    const { svc, providerStore, catalogStore } = service(
      {
        ...stubResolver({
          adapters: { openai: stubProvider('openai', () => modelList) },
          keys: { openai: SECRET_KEY },
        }),
        discoveryBaseUrl: () => baseUrl,
      },
      ['openai'],
    );
    const saved = providerStore.upsert({ name: 'openai', displayName: 'Gateway', baseUrl });
    catalogStore.replaceProviderModels(
      saved.id,
      [{ modelId: 'prior', displayName: 'Prior' }],
      nowRef.value,
    );

    const pending = svc.refresh();
    const updated = providerStore.upsert({
      name: 'openai',
      displayName: 'New connection',
      baseUrl: 'https://new-gateway.example/v1',
    });
    finishDiscovery([listing('new-listing')]);

    expect(await pending).toMatchObject({
      providers: [{ provider: 'openai', status: 'failed' }],
    });
    expect(providerStore.get('openai')).toEqual(updated);
    expect(catalogStore.listByProvider(saved.id).map((model) => model.modelId)).toEqual(['prior']);
  });

  it('requires a reopened connection when the resolver still holds a previous address', async () => {
    let listCalls = 0;
    const { svc, providerStore } = service(
      {
        ...stubResolver({
          adapters: {
            openai: stubProvider('openai', () => {
              listCalls += 1;
              return Promise.resolve([]);
            }),
          },
          keys: { openai: SECRET_KEY },
        }),
        discoveryBaseUrl: () => 'https://gateway.example/v1',
      },
      ['openai'],
    );
    providerStore.upsert({
      name: 'openai',
      displayName: 'Gateway',
      baseUrl: 'https://replacement.example/v1',
    });

    const report = await svc.refresh();
    expect(report.providers).toMatchObject([{ provider: 'openai', status: 'failed' }]);
    expect(report.providers[0]?.error).toContain('Restart Relavium');
    expect(listCalls).toBe(0);
  });

  it('rejects a late response after same-clock replacement even when key, account and clock match', async () => {
    const resolver = stubResolver({
      adapters: { openai: stubProvider('openai', () => Promise.resolve([listing('seen')])) },
      keys: { openai: SECRET_KEY },
    });
    const { svc, providerStore, catalogStore } = service(resolver, ['openai']);
    providerStore.upsert({
      name: 'openai',
      displayName: 'A',
      baseUrl: KNOWN_PROVIDERS.openai.baseUrl,
    });
    providerStore.setKeychainRef('openai', 'openai:default');
    const old = svc.refresh();
    providerStore.setKeychainRef('openai', 'openai:default');
    expect((await old).providers[0]).toMatchObject({
      status: 'failed',
      reason: 'registration-changed',
    });
    expect(catalogStore.listAll()).toEqual([]);
    // The retired attempt cannot suppress the replacement for a full day.
    expect((await svc.refreshIfStale())?.providers[0]?.status).toBe('refreshed');
    expect(await svc.refreshIfStale()).toBeUndefined();
    providerStore.clearKeychainRef('openai');
    expect(catalogStore.listAll()).toEqual([]);
    expect((await svc.refreshIfStale())?.providers[0]?.status).toBe('refreshed');
  });

  it.each([false, true])(
    'orders distinct native services by start even on rollback (newer empty %s)',
    async (empty) => {
      const native = createProviderResolver(
        {},
        {
          get: () => SECRET_KEY,
          set: () => {},
          delete: () => false,
        },
      );
      const make = (listModels: LlmProvider['listModels']) =>
        service(
          {
            keyFor: native.keyFor,
            resolveProvider: () => stubProvider('openai', listModels),
          },
          ['openai'],
        );
      let finish: (models: ModelListing[]) => void = () => {};
      const older = make(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
      const provider = older.providerStore.upsert({
        name: 'openai',
        displayName: 'A',
        baseUrl: KNOWN_PROVIDERS.openai.baseUrl,
      });
      older.providerStore.setKeychainRef('openai', 'openai:default');
      const pending = older.svc.refresh();
      nowRef.value -= 1000;
      const newer = make(() => Promise.resolve(empty ? [] : [listing('winner')]));
      expect((await newer.svc.refresh()).providers[0]?.status).toBe('refreshed');
      nowRef.value += 5000;
      finish([listing('late')]);
      expect((await pending).providers[0]?.status).toBe('superseded');
      expect(older.catalogStore.listByProvider(provider.id).map((row) => row.modelId)).toEqual(
        empty ? [] : ['winner'],
      );
      expect(
        await make(() => Promise.resolve([listing('unexpected')])).svc.refreshIfStale(),
      ).toBeUndefined();
    },
  );

  it.each(['keychain', 'relavium-env', 'standard-env'] as const)(
    'discards a late response when %s changes without a local registry publication',
    async (initial) => {
      const env = {
        RELAVIUM_OPENAI_API_KEY: initial === 'standard-env' ? '' : SECRET_KEY,
        OPENAI_API_KEY: SECRET_KEY,
      };
      let saved = initial === 'keychain' ? SECRET_KEY : null;
      const { keyFor } = createProviderResolver(env, {
        get: () => saved,
        set: () => {},
        delete: () => false,
      });
      const { svc, providerStore, catalogStore } = service(
        {
          keyFor,
          resolveProvider: () => stubProvider('openai', () => Promise.resolve([listing('old')])),
        },
        ['openai'],
      );
      providerStore.upsert({
        name: 'openai',
        displayName: 'A',
        baseUrl: KNOWN_PROVIDERS.openai.baseUrl,
      });
      const old = svc.refresh();
      // Preserve identical bytes across a source transition. A new environment
      // value in the same source must also discard the previous observation.
      if (initial === 'keychain') saved = null;
      else if (initial === 'relavium-env') env.RELAVIUM_OPENAI_API_KEY = '';
      else env.OPENAI_API_KEY = 'synthetic-replacement';
      const report = await old;
      expect(report.providers[0]).toMatchObject({
        status: 'failed',
        reason: 'connection-changed',
      });
      expect(JSON.stringify(report)).not.toContain(SECRET_KEY);
      expect(catalogStore.listAll()).toEqual([]);
      expect((await svc.refreshIfStale())?.providers[0]?.status).toBe('refreshed');
    },
  );

  it('rechecks a queued provider after the preceding discovery batch finishes', async () => {
    const env = { RELAVIUM_GEMINI_API_KEY: SECRET_KEY };
    const native = createProviderResolver(env);
    const sent: string[] = [];
    const { svc } = service(
      {
        keyFor: (id, observe) => (id === 'gemini' ? native.keyFor(id, observe) : SECRET_KEY),
        resolveProvider: (id) =>
          stubProvider(id, () => {
            sent.push(id);
            return Promise.resolve([]);
          }),
      },
      ['openai', 'anthropic', 'deepseek', 'gemini'],
    );
    const report = svc.refresh();
    env.RELAVIUM_GEMINI_API_KEY = 'synthetic-replacement';
    expect((await report).providers.find((result) => result.provider === 'gemini')).toMatchObject({
      status: 'failed',
      reason: 'connection-changed',
    });
    expect(sent).toEqual(['openai', 'anthropic', 'deepseek']);
  });

  it('ignores a key selection if its registration changes before adapter admission', async () => {
    let listCalls = 0;
    let recordNewCredential = (): void => {};
    const { svc, providerStore, catalogStore } = service(
      {
        resolveProvider: () =>
          stubProvider('openai', () => {
            listCalls += 1;
            return Promise.resolve([listing('current-model')]);
          }),
        keyFor: () => {
          recordNewCredential();
          return SECRET_KEY;
        },
      },
      ['openai'],
    );
    const registration = providerStore.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: KNOWN_PROVIDERS.openai.baseUrl,
    });
    recordNewCredential = () => {
      providerStore.setKeychainRef('openai', 'test-credential-reference');
    };

    const report = await svc.refresh();
    expect(report.providers).toMatchObject([
      { provider: 'openai', status: 'failed', reason: 'registration-changed' },
    ]);
    expect(listCalls).toBe(0);
    expect(catalogStore.listByProvider(registration.id)).toEqual([]);
  });

  it.each(['anthropic', 'gemini'] as const)(
    'refreshes %s when the stored official address retains a legacy trailing slash',
    async (id) => {
      const baseUrl = KNOWN_PROVIDERS[id].baseUrl;
      const { svc, providerStore, catalogStore } = service(
        {
          resolveProvider: () => stubProvider(id, () => Promise.resolve([listing('model-a')])),
          keyFor: () => SECRET_KEY,
          discoveryBaseUrl: () => baseUrl,
        },
        [id],
      );
      const saved = providerStore.upsert({ name: id, displayName: id, baseUrl: `${baseUrl}/` });

      expect((await svc.refresh()).providers).toMatchObject([
        { provider: id, status: 'refreshed' },
      ]);
      expect(providerStore.get(id)).toEqual(saved);
      expect(catalogStore.listByProvider(saved.id).map((model) => model.modelId)).toEqual([
        'model-a',
      ]);
    },
  );

  it('preserves an unsupported legacy endpoint and offers a compatible connection', async () => {
    let listCalls = 0;
    const { svc, providerStore, catalogStore } = service(
      {
        ...stubResolver({
          adapters: {
            anthropic: stubProvider('anthropic', () => {
              listCalls += 1;
              return Promise.resolve([]);
            }),
          },
          keys: { anthropic: SECRET_KEY },
        }),
        discoveryBaseUrl: () => KNOWN_PROVIDERS.anthropic.baseUrl,
      },
      ['anthropic'],
    );
    const saved = providerStore.upsert({
      name: 'anthropic',
      displayName: 'Existing gateway',
      baseUrl: 'https://legacy-gateway.example/v1',
    });

    const report = await svc.refresh();
    expect(report.providers).toMatchObject([
      { provider: 'anthropic', status: 'failed', reason: 'unsupported-endpoint' },
    ]);
    expect(report.providers[0]?.error).toContain('compatible provider connection');
    expect(providerStore.get('anthropic')).toEqual(saved);
    expect(catalogStore.listByProvider(saved.id)).toEqual([]);
    expect(listCalls).toBe(0);
  });

  it('asks for a retry when a different refresh registers the implicit route first', async () => {
    let complete: (rows: ModelListing[]) => void = () => {};
    const results = new Promise<ModelListing[]>((resolve) => {
      complete = resolve;
    });
    const resolver = stubResolver({
      adapters: { openai: stubProvider('openai', () => results) },
      keys: { openai: SECRET_KEY },
    });
    const { svc, providerStore } = service(resolver, ['openai']);
    const first = svc.refresh();
    // Different service owners cannot share the invocation. Same-service
    // requests for the same binding are tested separately below.
    const second = service(resolver, ['openai']).svc.refresh();
    complete([listing('model-a')]);

    expect((await first).providers).toMatchObject([{ provider: 'openai', status: 'refreshed' }]);
    expect((await second).providers).toMatchObject([
      { provider: 'openai', status: 'failed', reason: 'registration-changed' },
    ]);
    expect(providerStore.list()).toHaveLength(1);
    expect((await svc.refresh()).providers).toMatchObject([
      { provider: 'openai', status: 'refreshed', updated: 1 },
    ]);
  });

  it('joins one model listing and lets one caller leave without cancelling another', async () => {
    let finish: (rows: ModelListing[]) => void = () => undefined;
    let calls = 0;
    const { svc } = service(
      stubResolver({
        adapters: {
          openai: stubProvider('openai', (_key, signal) => {
            calls++;
            return new Promise((resolve) => {
              finish = (rows) => {
                expect(signal?.aborted).toBe(false);
                resolve(rows);
              };
            });
          }),
        },
        keys: { openai: SECRET_KEY },
      }),
      ['openai'],
    );
    const caller = new AbortController();
    const first = svc.refresh({ signal: caller.signal });
    const second = svc.refresh();
    caller.abort();
    await expect(first).rejects.toBe(caller.signal.reason);
    expect(calls).toBe(1);
    finish([listing('model-a')]);
    await expect(second).resolves.toMatchObject({ providers: [{ status: 'refreshed', added: 1 }] });
  });

  it('reports added / updated / deactivated across two refreshes', async () => {
    let models: ModelListing[] = [listing('m1'), listing('m2'), listing('m3')];
    const resolver = stubResolver({
      adapters: { openai: stubProvider('openai', () => Promise.resolve(models)) },
      keys: { openai: SECRET_KEY },
    });
    const { svc } = service(resolver, ['openai']);

    const first = await svc.refresh();
    expect(first.providers[0]).toMatchObject({
      status: 'refreshed',
      added: 3,
      updated: 0,
      deactivated: 0,
    });

    // Drop m3, keep m1/m2, add m4.
    models = [listing('m1'), listing('m2'), listing('m4')];
    const second = await svc.refresh();
    expect(second.providers[0]).toMatchObject({
      status: 'refreshed',
      added: 1,
      updated: 2,
      deactivated: 1,
    });
  });

  it('counts only the LIVE delta — a source=static / source=user row is excluded (store atomic tally)', async () => {
    let models: ModelListing[] = [listing('m1'), listing('m2')];
    const resolver = stubResolver({
      adapters: { openai: stubProvider('openai', () => Promise.resolve(models)) },
      keys: { openai: SECRET_KEY },
    });
    const { svc, providerStore, catalogStore } = service(resolver, ['openai']);

    // Seed a static (media-routing) row and a user (pricing) row for the SAME provider BEFORE any refresh; a live
    // refresh must NEVER count them in its added/updated/deactivated tally (they are provenance-protected — S4).
    // The counts now come from the store's atomic transaction (the provenance `continue` skip + the
    // `source='live'`-scoped deactivate), so a static/user row is excluded by construction — this pins that.
    const providerUuid = providerStore.upsert({
      name: 'openai',
      displayName: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
    }).id;
    catalogStore.upsert({
      providerId: providerUuid,
      modelId: 'static-model',
      displayName: 'Static',
      contextWindowTokens: 1000,
      maxOutputTokens: 100,
      source: 'static',
    });
    catalogStore.upsert({
      providerId: providerUuid,
      modelId: 'user-model',
      displayName: 'User',
      contextWindowTokens: 1000,
      maxOutputTokens: 100,
      source: 'user',
    });

    // First refresh: two LIVE models. added=2, updated=0, deactivated=0. Without the store's LIVE-only count logic
    // (the provenance skip), the pre-existing static/user rows would be counted as "updated" (→ 2) — so this pins it.
    const first = await svc.refresh();
    expect(first.providers[0]).toMatchObject({
      status: 'refreshed',
      added: 2,
      updated: 0,
      deactivated: 0,
    });

    // Second refresh: drop m1, keep m2, add m3. added=1, updated=1 (only m2), deactivated=1 (only m1) — the
    // static/user rows stay out of every count (without the LIVE-only logic, `updated` would be 3).
    models = [listing('m2'), listing('m3')];
    const second = await svc.refresh();
    expect(second.providers[0]).toMatchObject({
      status: 'refreshed',
      added: 1,
      updated: 1,
      deactivated: 1,
    });

    // The static + user rows survived every live refresh (never deactivated).
    const ids = catalogStore.listByProvider(providerUuid).map((m) => m.modelId);
    expect(ids).toContain('static-model');
    expect(ids).toContain('user-model');
  });

  it('refreshIfStale refreshes on an empty cache, no-ops within the TTL, and refreshes again once stale', async () => {
    const resolver = stubResolver({
      adapters: { openai: stubProvider('openai', () => Promise.resolve([listing('m1')])) },
      keys: { openai: SECRET_KEY },
    });
    const { svc } = service(resolver, ['openai']);

    // Never-refreshed (empty) ⇒ stale ⇒ refreshes.
    const first = await svc.refreshIfStale();
    expect(first?.providers[0]?.status).toBe('refreshed');

    // Same clock ⇒ fresh ⇒ undefined (nothing stale).
    expect(await svc.refreshIfStale()).toBeUndefined();

    // Just under the TTL ⇒ still fresh.
    nowRef.value += TTL_MS - 1;
    expect(await svc.refreshIfStale()).toBeUndefined();

    // At/after the TTL ⇒ stale ⇒ refreshes again.
    nowRef.value += 1;
    const third = await svc.refreshIfStale();
    expect(third?.providers[0]?.status).toBe('refreshed');
  });

  it('bounds re-egress: refreshIfStale does NOT re-attempt a FAILED provider within the TTL, but does past it (FIX 3)', async () => {
    let calls = 0;
    const resolver = stubResolver({
      adapters: {
        openai: stubProvider('openai', () => {
          calls += 1;
          return Promise.reject(new Error('bad key'));
        }),
      },
      keys: { openai: SECRET_KEY },
    });
    const { svc } = service(resolver, ['openai']);

    // First refreshIfStale: empty cache ⇒ stale ⇒ attempts ⇒ FAILS. It writes NO live row, so
    // `providerRefreshedAt` stays undefined — the failure mode ADR-0064 §5c warns re-egresses on every trigger.
    const first = await svc.refreshIfStale();
    expect(first?.providers[0]?.status).toBe('failed');
    expect(calls).toBe(1);

    // Within the TTL: `providerRefreshedAt` is still undefined, but the in-service last-ATTEMPT stamp bounds it
    // ⇒ NOT stale ⇒ NO re-attempt (`listModels` call count unchanged).
    nowRef.value += TTL_MS - 1;
    expect(await svc.refreshIfStale()).toBeUndefined();
    expect(calls).toBe(1);

    // Past the TTL: the attempt stamp is now stale ⇒ re-attempts exactly once more.
    nowRef.value += 1;
    const third = await svc.refreshIfStale();
    expect(third?.providers[0]?.status).toBe('failed');
    expect(calls).toBe(2);

    // An explicit `refresh()` is NOT bounded — it always re-attempts (only background/if-stale is throttled).
    const forced = await svc.refresh();
    expect(forced.providers[0]?.status).toBe('failed');
    expect(calls).toBe(3);
  });

  it('never leaks a provider key — redacts the key in the error message AND never reads the cause (FIX 5b)', async () => {
    const resolver = stubResolver({
      adapters: {
        anthropic: stubProvider('anthropic', () =>
          // A NON-seam / raw adapter error that embeds the key in BOTH its `message` AND a key-bearing `cause`
          // (the real seam would redact first — this proves the SERVICE defends regardless): `secretFreeReason`
          // must redact the message occurrence AND never fold `cause` into the report.
          Promise.reject(
            new Error(`auth failed for key ${SECRET_KEY}`, {
              cause: new Error(`nested token=${SECRET_KEY}`),
            }),
          ),
        ),
        openai: stubProvider('openai', () => Promise.resolve([listing('gpt-x')])),
      },
      keys: { anthropic: SECRET_KEY, openai: SECRET_KEY },
    });
    const { svc } = service(resolver, ['anthropic', 'openai']);

    const report = await svc.refresh();
    const failed = report.providers.find((p) => p.provider === 'anthropic');
    expect(failed?.status).toBe('failed');
    // Neither the whole report nor the specific `.error` field carries the secret (message redacted, cause dropped).
    expect(JSON.stringify(report)).not.toContain(SECRET_KEY);
    expect(failed?.error ?? '').not.toContain(SECRET_KEY);
  });

  it('refreshInBackground never throws and swallows a rejecting refresh', async () => {
    // providerStore.get throws inside refreshIfStale ⇒ the refresh promise rejects ⇒ the fire-and-forget `.catch`
    // swallows it (no unhandled rejection, no thrown stack).
    const svc = createModelRefreshService({
      resolveProvider: () => stubProvider('openai', () => Promise.resolve([])),
      keyFor: () => SECRET_KEY,
      atomically: (write) => write(),
      providerStore: {
        upsert: () => ({ id: 'u' }),
        get: () => {
          throw new Error('db unavailable');
        },
      },
      catalogStore: {
        replaceProviderModels: () => ({ added: 0, updated: 0, deactivated: 0 }),
        providerRefreshedAt: () => undefined,
      },
      knownProviderIds: ['openai'],
      knownProviders: KNOWN_PROVIDERS,
      now: () => 0,
    });

    expect(() => svc.refreshInBackground()).not.toThrow();
    // Let the rejected promise settle; the `.catch` must have handled it (an unhandled rejection would fail CI).
    await Promise.resolve();
    await Promise.resolve();
  });
});
