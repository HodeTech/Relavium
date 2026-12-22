import { describe, expect, it } from 'vitest';

import { catalogPricing } from './catalog/pricing.js';
import { clearCatalogRefresh, installCatalogRefresh } from './catalog/lookup.js';
import { CATALOG_SNAPSHOT } from './catalog/snapshot.js';
import { moneyFingerprint } from './catalog/snapshot-guard.js';
import { canBillCacheWrites, canUseExplicitPromptCache, cost } from './cost-tracker.js';
import { estimateResolvedRequestCost } from './budget-estimator.js';
import type { ModelPricing } from './pricing.js';

const model = 'test-cache-pricing';
const legacyTier = {
  aboveContextTokens: 1_000_000,
  inputPerMtokMicrocents: 400,
  outputPerMtokMicrocents: 500,
  cachedInputPerMtokMicrocents: 40,
};
const tier = { ...legacyTier, cacheWritePerMtokMicrocents: 600 };
const basePrice: ModelPricing = {
  provider: 'anthropic',
  nativeId: model,
  displayName: model,
  contextWindowTokens: 2_000_000,
  maxOutputTokens: 1024,
  inputPerMtokMicrocents: 200,
  outputPerMtokMicrocents: 300,
  cachedInputPerMtokMicrocents: 20,
  contextTiers: [tier],
};
const price = { ...basePrice, cacheWritePerMtokMicrocents: 250 };

const overlay = (entry: ModelPricing) => new Map([[model, entry]]);

describe('ADR-0150 cache write pricing', () => {
  it('charges the published write rate above the actual prompt threshold', () => {
    const write = { inputTokens: 0, outputTokens: 0, cacheWriteTokens: 1_000_000 };
    expect(cost(model, write, overlay(price)).microcents).toBe(250);
    expect(cost(model, { ...write, cacheReadTokens: 1 }, overlay(price)).microcents).toBe(600);
  });

  it('preserves older estimates for usage but suppresses explicit caching for missing tier rates', () => {
    const legacy = {
      ...price,
      contextTiers: [legacyTier],
    };
    expect(
      cost(model, { inputTokens: 1, outputTokens: 0, cacheWriteTokens: 1_000_000 }, overlay(legacy))
        .microcents,
    ).toBe(250);
    expect(canBillCacheWrites(model, overlay(legacy))).toBe(false);
  });

  it('only admits candidates with safe known write rates and a read discount in every tier', () => {
    expect(canBillCacheWrites(model)).toBe(false);
    expect(canBillCacheWrites(model, overlay(price))).toBe(true);
    expect(canBillCacheWrites(model, overlay(basePrice))).toBe(false);
    expect(canBillCacheWrites(model, overlay({ ...price, cacheWritePerMtokMicrocents: 0 }))).toBe(
      false,
    );
    expect(
      canBillCacheWrites(
        model,
        overlay({ ...price, cachedInputPerMtokMicrocents: price.inputPerMtokMicrocents }),
      ),
    ).toBe(false);
    expect(
      canBillCacheWrites(
        model,
        overlay({
          ...price,
          contextTiers: [{ ...tier, cachedInputPerMtokMicrocents: tier.inputPerMtokMicrocents }],
        }),
      ),
    ).toBe(false);
  });

  it('checks explicit caching eligibility across the shipped Anthropic snapshot', () => {
    const models = Object.values(CATALOG_SNAPSHOT).filter(
      (entry) => entry.provider === 'anthropic',
    );
    expect(models.length).toBeGreaterThan(0);
    for (const entry of models) {
      const priced = catalogPricing(entry.modelId);
      const everyTierSpecified = (entry.contextTiers ?? []).every(
        (tier) =>
          tier.cacheWritePerMtokMicrocents !== undefined &&
          tier.cachedInputPerMtokMicrocents !== undefined &&
          tier.cachedInputPerMtokMicrocents < tier.inputPerMtokMicrocents,
      );
      expect(canBillCacheWrites(entry.modelId), entry.modelId).toBe(
        priced !== undefined &&
          (priced.cacheWritePerMtokMicrocents ?? 0) > 0 &&
          priced.cachedInputPerMtokMicrocents < priced.inputPerMtokMicrocents &&
          everyTierSpecified,
      );
    }
  });

  it('requires cache prices to belong to the candidate provider in the catalog and overlay', () => {
    const candidate = {
      model: 'claude-haiku-5-5',
      provider: 'anthropic',
      endpoint: 'official',
    } as const;
    const anthropicPrice = catalogPricing(candidate.model);
    if (anthropicPrice === undefined) throw new Error('Expected an Anthropic fixture');
    expect(canUseExplicitPromptCache(candidate)).toBe(true);
    // This shipped OpenAI alias has sufficient cache prices but belongs to another provider.
    expect(canBillCacheWrites('gpt-5.6')).toBe(true);
    expect(canUseExplicitPromptCache({ ...candidate, model: 'gpt-5.6' })).toBe(false);
    const mismatched = new Map([
      [candidate.model, { ...anthropicPrice, provider: 'openai' as const }],
    ]);
    expect(canUseExplicitPromptCache(candidate, mismatched)).toBe(false);

    const shipped = CATALOG_SNAPSHOT[candidate.model];
    if (shipped === undefined) throw new Error('Expected the shipped row');
    const refreshedId = 'claude-fixture-mismatched';
    try {
      expect(
        installCatalogRefresh({
          [refreshedId]: { ...shipped, modelId: refreshedId, provider: 'openai' },
        }),
      ).toBe(1);
      expect(canBillCacheWrites(refreshedId)).toBe(true);
      expect(canUseExplicitPromptCache({ ...candidate, model: refreshedId })).toBe(false);
    } finally {
      clearCatalogRefresh();
    }
  });

  it('includes changed or newly declared tier write rates in the money fingerprint', () => {
    const row = CATALOG_SNAPSHOT['claude-haiku-5-5'];
    if (row === undefined) throw new Error('Expected a shipped Anthropic fixture');
    expect(
      moneyFingerprint({ ...row, contextTiers: [{ ...tier, cacheWritePerMtokMicrocents: 1 }] }),
    ).not.toBe(
      moneyFingerprint({ ...row, contextTiers: [{ ...tier, cacheWritePerMtokMicrocents: 2 }] }),
    );
  });

  it('reserves a maximum across all cache-write tiers and keeps the legacy estimate when off', () => {
    const pricing = overlay({
      ...price,
      contextTiers: [{ ...tier, aboveContextTokens: 10, cacheWritePerMtokMicrocents: 900 }, tier],
    });
    expect(estimateResolvedRequestCost(model, 1_000_000, 0, [], pricing)).toMatchObject({
      kind: 'priced',
      microcents: 400,
      basis: { inputPerMtokMicrocents: 400 },
    });
    expect(estimateResolvedRequestCost(model, 1_000_000, 0, [], pricing, true)).toMatchObject({
      kind: 'priced',
      microcents: 901,
      basis: { inputRateKind: 'non_cached', inputPerMtokMicrocents: 900 },
    });
  });

  it('rounds eligible cache input classes exactly at large safe-integer prices', () => {
    const rate = 9_007_199_244_839_591;
    const pricing = overlay({
      ...price,
      contextTiers: [],
      inputPerMtokMicrocents: rate,
      cachedInputPerMtokMicrocents: rate - 1,
      cacheWritePerMtokMicrocents: rate,
      outputPerMtokMicrocents: 1_000_000,
    });
    expect(estimateResolvedRequestCost(model, 876_819, 1, [], pricing, true)).toMatchObject({
      kind: 'priced',
      microcents: 7_897_683_434_661_007,
      basis: { inputPerMtokMicrocents: rate, inputRateKind: 'non_cached' },
    });
    expect(
      cost(
        model,
        {
          inputTokens: 337_311,
          cacheReadTokens: 330_675,
          cacheWriteTokens: 208_833,
          outputTokens: 1,
        },
        pricing,
        true,
      ).microcents,
    ).toBe(7_897_683_434_661_005);
  });

  it('rounds the exact half microcent up for both cache-disabled admission and settlement', () => {
    const pricing = overlay({
      ...price,
      contextTiers: [],
      inputPerMtokMicrocents: 1_259_999_500_000,
      cachedInputPerMtokMicrocents: 100_000,
      cacheWritePerMtokMicrocents: 100_000_000,
      outputPerMtokMicrocents: 1_000_000,
    });
    const usage = {
      inputTokens: 228_755,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 1,
    };
    expect(
      estimateResolvedRequestCost(model, usage.inputTokens, usage.outputTokens, [], pricing),
    ).toMatchObject({
      kind: 'priced',
      microcents: 288_231_185_624,
    });
    expect(cost(model, usage, pricing).microcents).toBe(288_231_185_624);
  });
});
