import { homeWebRecipients } from '../home/network-recipients.js';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createClient,
  createModelCatalogStore,
  createModelMetadataStore,
  createProviderStore,
  modelCatalog,
  runMigrations,
} from '@relavium/db';
import { createProviderDraftStore } from '@relavium/db/provider-drafts';
import { ProviderDefinitionV1Schema } from '@relavium/shared/provider-definition';
import { clearCatalogRefresh, type ModelPricing } from '@relavium/llm';
import { eq } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { makeCatalogIdResolver } from '../chat/persister.js';
import { globalConfigDir } from '../config/paths.js';
import { catalogModelToRow } from '../engine/catalog-metadata.js';
import { sessionAgentPricing } from '../engine/pricing-overlay.js';
import { KNOWN_PROVIDERS } from '../engine/providers.js';
import { modelMembership, legacyDefaultModel } from '../engine/chat-model-membership.js';
import { entryModelCandidates, entryProvider, resolveEntryModel } from './chat-entry-model.js';

const priced = (provider: string) => ({
  modelId: 'locally-listed',
  provider,
  source: 'user',
  visible: true,
  tokenRatesStated: true,
});

const environment = {
  keyFor: () => 'unused',
  resolveProvider: () => undefined,
  availability: () =>
    ({
      status: 'usable',
      source: { kind: 'standard-env', name: 'OPENAI_API_KEY' },
      keychainHealth: 'available',
    }) as const,
};
const keychain = {
  ...environment,
  availability: () =>
    ({
      status: 'usable',
      source: { kind: 'keychain', label: 'OS keychain' },
      keychainHealth: 'available',
    }) as const,
};

describe('chat entry model selection', () => {
  it('reads admitted metadata and requires explicit manual entry of an unbound Unicode ID', () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-entry-model-'));
    const config = globalConfigDir(home);
    mkdirSync(config, { recursive: true });
    const client = createClient(join(config, 'history.db'));
    const deps = { now: () => 0, uuid: () => 'model-fixture' };
    try {
      runMigrations(client.db);
      const name = 'Ünique-Long-Tail';
      createModelMetadataStore(client.db, deps).upsert([
        catalogModelToRow(
          {
            modelId: name,
            provider: 'openai',
            displayName: name,
            contextWindowTokens: 100_000,
            maxOutputTokens: 10_000,
            inputPerMtokMicrocents: 1_000_000,
            outputPerMtokMicrocents: 2_000_000,
          },
          'refreshed',
          0,
        ),
      ]);
      expect(entryModelCandidates({ model: name.toLowerCase() }, home, undefined)).toEqual([
        { modelId: name, provider: 'openai' },
      ]);
      createModelMetadataStore(client.db, deps).upsert([
        catalogModelToRow(
          {
            modelId: '__proto__',
            provider: 'openai',
            displayName: 'Opaque model',
            contextWindowTokens: 100_000,
            maxOutputTokens: 10_000,
            inputPerMtokMicrocents: 1_000_000,
            outputPerMtokMicrocents: 2_000_000,
          },
          'refreshed',
          0,
        ),
      ]);
      expect(entryModelCandidates({ model: '__proto__' }, home, undefined)).toEqual([
        { modelId: '__proto__', provider: 'openai' },
      ]);
      const provider = createProviderStore(client.db, { ...deps, uuid: () => 'provider' }).upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://api.openai.com',
      });
      createModelCatalogStore(client.db, deps).replaceProviderModels(
        provider.id,
        [{ modelId: 'Ünique-Live', displayName: 'Live' }],
        0,
      );
      // A pre-migration model_catalog can lack token_rates_stated while listing a live model.
      client.sqlite.exec(`
        DROP TABLE model_metadata;
        ALTER TABLE model_catalog RENAME TO model_catalog_current;
        CREATE TABLE model_catalog AS
          SELECT id, model_id, provider_id, source, visible, is_active, deleted_at
          FROM model_catalog_current;
      `);
      clearCatalogRefresh();
      expect(() => entryModelCandidates({ model: 'ünIQUE-live' }, home, undefined)).toThrow(
        'unavailable',
      );
      expect(() => legacyDefaultModel('Ünique-Live', home, environment)).toThrow('unavailable');
      const availability = vi.fn(environment.availability);
      const resolver = { ...environment, availability, keyFor: vi.fn(environment.keyFor) };
      for (const defaultModel of [undefined, 'Ünique-Live']) {
        expect(
          homeWebRecipients({ defaultModel, defaultProvider: undefined }, home, resolver),
        ).toBeUndefined();
      }
      expect(availability).not.toHaveBeenCalled();
      expect(resolver.keyFor).not.toHaveBeenCalled();
      const manual = entryModelCandidates(
        { model: 'Ünique-Live', provider: 'openai' },
        home,
        undefined,
      );
      expect(resolveEntryModel(manual, environment)).toEqual({
        modelId: 'Ünique-Live',
        provider: 'openai',
      });
      expect(() => resolveEntryModel(manual, keychain)).toThrow('unavailable');
      expect(() =>
        entryModelCandidates({ model: 'ünIQUE-live', provider: 'openai' }, home, undefined),
      ).toThrow('unavailable');
      expect(() =>
        entryModelCandidates({ model: 'never-seen', provider: 'openai' }, home, undefined),
      ).toThrow('save a provider key');
    } finally {
      client.sqlite.close();
      clearCatalogRefresh();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('scopes selected-model pricing and history to the selected provider', () => {
    const modelId = 'shared-id';
    const deps = {
      now: () => 0,
      uuid: (() => {
        let n = 0;
        return () => `row-${++n}`;
      })(),
    };
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const endpoints = createProviderStore(client.db, deps);
      const catalog = createModelCatalogStore(client.db, deps);
      const first = endpoints.upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://api.openai.com',
      });
      const second = endpoints.upsert({
        name: 'deepseek',
        displayName: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com',
      });
      catalog.upsert({
        providerId: first.id,
        modelId,
        displayName: modelId,
        contextWindowTokens: 100_000,
        maxOutputTokens: 10_000,
      });
      catalog.replaceProviderModels(second.id, [{ modelId, displayName: modelId }], 0);
      const price: ModelPricing = {
        provider: 'openai',
        nativeId: modelId,
        displayName: modelId,
        contextWindowTokens: 100_000,
        maxOutputTokens: 10_000,
        inputPerMtokMicrocents: 1,
        outputPerMtokMicrocents: 2,
        cachedInputPerMtokMicrocents: 1,
      };
      const overlay = new Map([[modelId, price]]);
      expect(
        sessionAgentPricing({ model: modelId, provider: 'deepseek' }, overlay)?.get(modelId),
      ).toBeUndefined();
      expect(sessionAgentPricing({ model: modelId, provider: 'openai' }, overlay)).toBe(overlay);
      expect(
        makeCatalogIdResolver(client.db, deps, { model: modelId, provider: 'deepseek' })(modelId),
      ).toBe(
        client.db
          .select({ id: modelCatalog.id })
          .from(modelCatalog)
          .where(eq(modelCatalog.providerId, second.id))
          .get()?.id,
      );
      expect(
        makeCatalogIdResolver(client.db, deps, { model: modelId, provider: 'anthropic' })(modelId),
      ).toBeUndefined();
      const authored = {
        model: modelId,
        provider: 'deepseek',
        fallback_chain: [{ model: modelId, provider: 'openai', max_attempts: 1 }],
      } satisfies Parameters<typeof sessionAgentPricing>[0];
      expect(sessionAgentPricing(authored, overlay)).toBe(overlay);
      const resolve = makeCatalogIdResolver(client.db, deps, authored);
      expect(resolve(modelId)).toBeUndefined();
      expect(resolve(modelId, 'deepseek')).toBe(
        client.db
          .select({ id: modelCatalog.id })
          .from(modelCatalog)
          .where(eq(modelCatalog.providerId, second.id))
          .get()?.id,
      );

      const retired = makeCatalogIdResolver(client.db, deps, {
        model: modelId,
        provider: 'example-relay',
        fallback_chain: [{ model: modelId, provider: 'retired-relay', max_attempts: 1 }],
      });
      client.db
        .update(modelCatalog)
        .set({ isActive: false })
        .where(eq(modelCatalog.providerId, second.id))
        .run();
      expect(catalog.catalogIdByModelId(modelId)).toBeDefined();
      expect(retired(modelId)).toBeUndefined();
      expect(retired(modelId, 'example-relay')).toBeUndefined();
    } finally {
      client.sqlite.close();
    }
  });

  it('retains provider-qualified cached models and filters hidden or unknown providers', () => {
    expect(
      modelMembership('LOCALLY-LISTED', [
        priced('openai'),
        priced('anthropic'),
        priced('unknown-endpoint'),
        { ...priced('gemini'), visible: false },
      ]),
    ).toEqual([
      { modelId: 'locally-listed', provider: 'anthropic' },
      { modelId: 'locally-listed', provider: 'openai' },
    ]);
  });

  it('checks ambiguous providers by availability without reading key values', () => {
    const candidates = modelMembership('locally-listed', [priced('anthropic'), priced('openai')]);
    const keyFor = vi.fn(() => 'unused-secret');
    const resolveProvider = () => undefined;
    expect(
      resolveEntryModel(candidates, {
        keyFor,
        resolveProvider,
        hasKey: (provider) => provider === 'openai',
      }),
    ).toMatchObject({ provider: 'openai' });
    expect(() =>
      resolveEntryModel(candidates, {
        keyFor,
        resolveProvider,
        hasKey: () => true,
      }),
    ).toThrow('more than one provider');
    expect(() =>
      resolveEntryModel(candidates, {
        keyFor,
        resolveProvider,
        hasKey: () => false,
      }),
    ).toThrow('no provider with a usable key');
    expect(keyFor).not.toHaveBeenCalled();
  });

  it('resolves qualified models and refuses to reinterpret an existing full slash ID', () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-entry-qualified-'));
    const config = globalConfigDir(home);
    mkdirSync(config, { recursive: true });
    const client = createClient(join(config, 'history.db'));
    let row = 0;
    const deps = { now: () => 0, uuid: () => 'fixture-' + ++row };
    try {
      runMigrations(client.db);
      const providers = createProviderStore(client.db, deps);
      const catalog = createModelCatalogStore(client.db, deps);
      const openai = providers.upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://api.openai.com',
      });
      const anthropic = providers.upsert({
        name: 'anthropic',
        displayName: 'Anthropic',
        baseUrl: 'https://api.anthropic.com',
      });
      providers.setKeychainRef('openai', 'openai:default');
      providers.setKeychainRef('anthropic', 'anthropic:default');
      const publish = (
        id: string,
        rows: Parameters<typeof catalog.replaceProviderModels>[1],
        at: number,
      ) => {
        const start = catalog.startKeychainDiscovery(id, 1);
        if (start === undefined) throw new Error('missing fixture binding');
        expect(catalog.publishKeychainDiscovery(id, 1, start, rows, at)).toBeDefined();
      };
      const modelId = 'Org/Model-v1';
      const qualified = 'openai/' + modelId;
      publish(openai.id, [{ modelId, displayName: 'Opaque ID' }], 0);
      const selected = [{ modelId, provider: 'openai' }];
      expect(entryModelCandidates({ model: qualified }, home, undefined)).toMatchObject(selected);
      expect(
        entryModelCandidates({ model: modelId, provider: 'openai' }, home, undefined),
      ).toMatchObject(selected);
      expect(
        entryModelCandidates({ model: modelId.toLowerCase(), provider: 'openai' }, home, undefined),
      ).toMatchObject(selected);

      publish(
        anthropic.id,
        [
          { modelId: 'OpenAI/' + modelId, displayName: 'Mixed case' },
          { modelId: 'OPENAI/' + modelId, displayName: 'Uppercase' },
          { modelId: 'tenant/model#2026', displayName: 'Legacy external ID' },
        ],
        0,
      );
      expect(entryModelCandidates({ model: qualified }, home, undefined)).toMatchObject(selected);
      for (const selection of [
        { model: 'tenant/model#2026' },
        { model: 'tenant/model#2026', provider: 'anthropic' as const },
      ]) {
        expect(entryModelCandidates(selection, home, undefined)).toMatchObject([
          { modelId: 'tenant/model#2026', provider: 'anthropic' },
        ]);
      }

      publish(anthropic.id, [{ modelId: qualified, displayName: 'Full ID' }], 0);
      expect(() => entryModelCandidates({ model: qualified }, home, undefined)).toThrow(
        /both a complete model ID and a provider\/model pair/u,
      );
      expect(
        entryModelCandidates({ model: qualified, provider: 'anthropic' }, home, undefined),
      ).toMatchObject([{ modelId: qualified, provider: 'anthropic' }]);
      expect(
        entryModelCandidates({ model: modelId, provider: 'openai' }, home, undefined),
      ).toMatchObject(selected);
      for (const state of [{ visible: false }, { visible: true, isActive: false }]) {
        client.db.update(modelCatalog).set(state).where(eq(modelCatalog.modelId, qualified)).run();
        expect(() => entryModelCandidates({ model: qualified }, home, undefined)).toThrow(
          /also identifies an unavailable model selection/u,
        );
        expect(
          entryModelCandidates({ model: modelId, provider: 'openai' }, home, undefined),
        ).toMatchObject(selected);
      }

      const draftPair = 'draft-ai/' + modelId;
      expect(entryModelCandidates({ model: draftPair }, home, undefined)).toMatchObject([
        { modelId, provider: 'draft-ai' },
      ]);
      const retained = providers.upsert({
        name: 'draft-ai',
        displayName: 'Retained provider',
        baseUrl: 'https://example.com',
      });
      catalog.replaceProviderModels(retained.id, [{ modelId, displayName: 'Retained model' }], 0);
      publish(openai.id, [{ modelId: draftPair, displayName: 'Literal vendor ID' }], 0);
      expect(() => entryModelCandidates({ model: draftPair }, home, undefined)).toThrow(
        /also identifies an unavailable model selection/u,
      );
      expect(
        entryModelCandidates({ model: draftPair, provider: 'openai' }, home, undefined),
      ).toMatchObject([{ modelId: draftPair, provider: 'openai' }]);

      const draft = ProviderDefinitionV1Schema.parse({
        schema_version: 1,
        id: 'portable-relay',
        name: 'Portable relay',
        protocol: 'openai-chat',
        base_url: 'https://example.com/v1',
        auth: { mode: 'bearer' },
        models: [{ id: modelId }],
      });
      expect(createProviderDraftStore(client.db).stage(draft).kind).toBe('created');
      const draftCollision = 'portable-relay/' + modelId;
      publish(
        openai.id,
        [{ modelId: draftCollision, displayName: 'Another literal vendor ID' }],
        0,
      );
      expect(() => entryModelCandidates({ model: draftCollision }, home, undefined)).toThrow(
        /also identifies an unavailable model selection/u,
      );
      expect(
        entryModelCandidates({ model: draftCollision, provider: 'openai' }, home, undefined),
      ).toMatchObject([{ modelId: draftCollision, provider: 'openai' }]);

      const pending = entryModelCandidates(
        { model: draftCollision, provider: 'openai' },
        home,
        undefined,
      );
      expect(resolveEntryModel(pending, keychain)).toEqual({
        modelId: draftCollision,
        provider: 'openai',
      });
      expect(() => resolveEntryModel(pending, environment)).toThrow('unavailable');
      expect(legacyDefaultModel(draftCollision, home, keychain)).toEqual({
        modelId: draftCollision,
        provider: 'openai',
      });
      expect(() => legacyDefaultModel(draftCollision, home, environment)).toThrow('unavailable');
      providers.upsert({
        name: 'openai',
        displayName: 'OpenAI',
        baseUrl: 'https://changed.example/v1',
      });
      expect(() => resolveEntryModel(pending, keychain)).toThrow('unavailable');
      expect(() =>
        entryModelCandidates({ model: draftCollision, provider: 'openai' }, home, undefined),
      ).toThrow('unavailable');
      expect(() => legacyDefaultModel(draftCollision, home, keychain)).toThrow('unavailable');
    } finally {
      client.sqlite.close();
      clearCatalogRefresh();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('prefers an exact spelling and rejects a folded input with two distinct spellings', () => {
    const rows = [
      { ...priced('anthropic'), modelId: 'Team/Model' },
      { ...priced('openai'), modelId: 'team/model' },
    ];
    expect(modelMembership('team/model', rows)).toEqual([
      { modelId: 'team/model', provider: 'openai' },
    ]);
    expect(() => modelMembership('TEAM/MODEL', rows)).toThrow(/several model IDs/iu);
  });

  it('does not repair an inactive exact spelling or an ambiguous retained fold silently', () => {
    const rows = [
      { ...priced('anthropic'), modelId: 'Relay/Model', active: false },
      { ...priced('openai'), modelId: 'relay/model' },
    ];
    expect(() => modelMembership('Relay/Model', rows)).toThrow(
      /exact model selection is unavailable/u,
    );
    expect(() => modelMembership('RELAY/MODEL', rows)).toThrow(/several model IDs/iu);
    expect(modelMembership('relay/model', rows)).toEqual([
      { modelId: 'relay/model', provider: 'openai' },
    ]);
    const scoped = rows.map((row) => ({ ...row, provider: 'openai' }));
    expect(() => modelMembership('Relay/Model', scoped, 'openai')).toThrow(
      /exact model selection is unavailable/u,
    );
  });

  it('rejects control characters in a retained model identifier', () => {
    const id = 'first\nsecond';
    expect(() => modelMembership(id, [{ ...priced('openai'), modelId: id }])).toThrow(
      /exact model selection is unavailable/u,
    );
  });

  it('uses the known starter for a provider-only choice', () => {
    expect(entryModelCandidates({ provider: 'openai' }, '/unused', undefined)).toEqual([
      { provider: 'openai', modelId: KNOWN_PROVIDERS.openai.starterModel },
    ]);
    expect(() => entryProvider('private user value')).toThrow('unknown provider');
    expect(entryProvider('local-fixture')).toBe('local-fixture');
    expect(() => entryProvider('  ')).toThrow('--provider needs a provider id');
  });
});
