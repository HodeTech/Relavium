import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createClient,
  createModelCatalogStore,
  createProviderStore,
  runMigrations,
  type DbClient,
} from '@relavium/db';
import { assertReviewedRoute } from '@relavium/authoring';
import { AUTHORING_EXAMPLE } from '@relavium/core';
import { createProviderResolver, KNOWN_PROVIDERS } from '../engine/providers.js';
import { withAuthoringFacts } from './preflight.js';
import { generatePrivateDraft } from './private-drafts.js';
import type { DraftHostOptions } from './draft.js';

describe('strict text authoring with a sparse local model catalog', () => {
  let home: string;
  let client: DbClient;
  let providerId: string;
  const model = 'claude-haiku-5-5';
  const deps = { uuid: randomUUID, now: Date.now };
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'relavium-sparse-authoring-'));
    client = createClient(join(home, '.relavium', 'history.db'));
    runMigrations(client.db);
    providerId = createProviderStore(client.db, deps).upsert({
      name: 'anthropic',
      displayName: 'Anthropic',
      baseUrl: KNOWN_PROVIDERS.anthropic.baseUrl,
    }).id;
    createModelCatalogStore(client.db, deps).upsert({
      providerId,
      modelId: model,
      displayName: 'Claude Haiku 5.5',
      capabilities: {},
      mediaSurface: 'chat',
    });
  });
  afterEach(() => {
    client.sqlite.close();
    rmSync(home, { recursive: true, force: true });
  });

  it('accepts an exact official shipped text route without inventing tool capabilities', async () => {
    const resolver = createProviderResolver({});
    const keyFor = vi.fn(() => {
      throw new Error('Credentials are not needed for local validation.');
    });
    const providers = { ...resolver, keyFor };
    withAuthoringFacts(
      home,
      (facts) => {
        expect(facts.catalog(model, 'anthropic')).toBeUndefined();
        expect(facts.verifiedTextChatRoute?.('anthropic', model)).toBe(true);
        expect(() => assertReviewedRoute('anthropic', model, false, facts)).not.toThrow();
        expect(() => assertReviewedRoute('anthropic', model, true, facts)).toThrow(/capabilities/);
        expect(() => assertReviewedRoute('openai', model, false, facts)).toThrow(/capabilities/);
        expect(() => assertReviewedRoute('anthropic', 'unverified-model', false, facts)).toThrow(
          /capabilities/,
        );
      },
      providers,
    );
    const generate = vi.fn<NonNullable<DraftHostOptions['generate']>>().mockResolvedValue({
      kind: 'completed',
      stopReason: 'stop',
      text: AUTHORING_EXAMPLE.replaceAll('claude-sonnet-4-6', model),
      content: [],
      usage: { input: 1, output: 1 },
    });
    const result = await generatePrivateDraft(
      'workflow',
      'Create a workflow that summarizes supplied text.',
      {
        home,
        providers,
        route: () => ({ provider: 'anthropic', model }),
        generate,
        parentGrants: () => new Set<string>(),
        assertAdmitting: () => undefined,
      },
      new AbortController().signal,
    );
    expect(result.draft.routes).toEqual([`anthropic / ${model}`]);
    expect(result.draft.tools).toEqual([]);
    expect(result.draft.reviewOnly).toBe(true);
    expect(generate).toHaveBeenCalledOnce();
    expect(keyFor).not.toHaveBeenCalled();
    expect(
      client.sqlite.prepare('SELECT capabilities FROM model_catalog WHERE model_id = ?').get(model),
    ).toEqual({ capabilities: '{}' });
  });

  it('refuses a contradictory generative surface, custom or unverifiable route', () => {
    const resolver = createProviderResolver({});
    for (const providers of [
      { ...resolver, endpointKind: () => 'custom' as const },
      { resolveProvider: resolver.resolveProvider, keyFor: resolver.keyFor },
    ]) {
      withAuthoringFacts(
        home,
        (facts) => {
          expect(() => assertReviewedRoute('anthropic', model, false, facts)).toThrow(
            /capabilities/,
          );
        },
        providers,
      );
    }
    client.sqlite
      .prepare("UPDATE model_catalog SET media_surface = 'generative' WHERE model_id = ?")
      .run(model);
    withAuthoringFacts(
      home,
      (facts) => {
        expect(facts.verifiedTextChatRoute?.('anthropic', model)).toBe(false);
        expect(() => assertReviewedRoute('anthropic', model, false, facts)).toThrow(/capabilities/);
      },
      resolver,
    );
  });
});
