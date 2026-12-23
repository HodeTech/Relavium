import { describe, expect, it } from 'vitest';

import { CostTracker, cost, mediaCost, priceModel } from './cost-tracker.js';
import { estimateResolvedNextCost } from './budget-estimator.js';
import { InvalidTokenEstimateError, UnknownModelError } from './errors.js';
import { catalogPricing, pricedModelIds } from './catalog/pricing.js';
import type { ModelPricing } from './pricing.js';
import type { MediaUnitsEntry } from './types.js';

/** A throwaway priced model carrying media-output rates — no 1.AF table row has them, so tests construct one. */
const PRICED_MEDIA: ModelPricing = {
  provider: 'gemini',
  nativeId: 'test-media',
  displayName: 'Test Media',
  contextWindowTokens: 1_000,
  maxOutputTokens: 1_000,
  inputPerMtokMicrocents: 0,
  outputPerMtokMicrocents: 0,
  cachedInputPerMtokMicrocents: 0,
  mediaOutputRates: { image: 1_000, audio: 200, video: 5_000 }, // µ¢ per image / audio-sec / video-sec
};

describe('assertAccountableUsage — media units are money inputs too (#198)', () => {
  it('REFUSES a non-finite or negative media unit before it can reach the cumulative', () => {
    // `mediaCost` multiplies by these, and NaN is ABSORBING: once folded into the cumulative, every
    // `cumulative > cap` comparison is false and the cap stops being a cap.
    for (const units of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      const tracker = new CostTracker();
      expect(() =>
        tracker.record('claude-haiku-4-5', {
          inputTokens: 1,
          outputTokens: 1,
          mediaUnits: [{ modality: 'image', direction: 'output', unit: 'count', units }],
        }),
      ).toThrow(TypeError);
      expect(tracker.cumulativeCostMicrocents).toBe(0); // nothing was folded in
    }
  });

  it('REFUSES a fractional unit too — the seam type declares them integers', () => {
    // The guard matches `MediaUnitsEntrySchema`'s `nonNegativeInt`. A looser guard than the contract it defends
    // is one that lets the contract drift.
    const tracker = new CostTracker();
    expect(() =>
      tracker.record('claude-haiku-4-5', {
        inputTokens: 1,
        outputTokens: 1,
        mediaUnits: [{ modality: 'video', direction: 'output', unit: 'second', units: 12.5 }],
      }),
    ).toThrow(TypeError);
  });
});

describe('priceModel', () => {
  it('returns pricing for a known canonical model id', () => {
    const p = priceModel('claude-opus-4-8');
    expect(p.provider).toBe('anthropic');
    expect(p.inputPerMtokMicrocents).toBe(500_000_000); // $5/MTok → 5e8 micro-cents
  });

  it('prices the current DeepSeek ids deepseek-v4-flash (default) and deepseek-v4-pro (premium)', () => {
    // The rates are the shipped snapshot's (models.dev, re-synced 2026-11-25). nativeId is the exact wire string.
    const flash = priceModel('deepseek-v4-flash');
    expect(flash.provider).toBe('deepseek');
    expect(flash.nativeId).toBe('deepseek-v4-flash');
    expect(flash.inputPerMtokMicrocents).toBe(15_000_000); // $0.15/MTok
    expect(flash.outputPerMtokMicrocents).toBe(60_000_000); // $0.60/MTok
    expect(flash.cachedInputPerMtokMicrocents).toBe(300_000); // $0.003/MTok cache-hit
    const pro = priceModel('deepseek-v4-pro');
    expect(pro.provider).toBe('deepseek');
    expect(pro.nativeId).toBe('deepseek-v4-pro');
    expect(pro.inputPerMtokMicrocents).toBe(66_000_000); // $0.66/MTok
    expect(pro.outputPerMtokMicrocents).toBe(198_000_000); // $1.98/MTok
    expect(pro.cachedInputPerMtokMicrocents).toBe(2_200_000); // $0.022/MTok cache-hit
  });

  it('throws a typed UnknownModelError (never a silent zero)', () => {
    expect(() => priceModel('gpt-9-ultra')).toThrowError(UnknownModelError);
    try {
      priceModel('gpt-9-ultra');
    } catch (err) {
      expect(err).toBeInstanceOf(UnknownModelError);
      if (err instanceof UnknownModelError) {
        expect(err.code).toBe('unknown_model');
        expect(err.modelId).toBe('gpt-9-ultra');
        expect(err.knownModels).toEqual(pricedModelIds());
      }
    }
  });
});

describe('cost', () => {
  it('prices input + output in integer micro-cents (Opus 4.8)', () => {
    // 1000 in @ $5/MTok = 500_000µ¢; 500 out @ $25/MTok = 1_250_000µ¢
    expect(cost('claude-opus-4-8', { inputTokens: 1000, outputTokens: 500 }).microcents).toBe(
      1_750_000,
    );
  });

  it('prices each token class once, including cache read + write (Opus 4.8)', () => {
    expect(
      cost('claude-opus-4-8', {
        inputTokens: 1000, // 500_000
        outputTokens: 500, // 1_250_000
        cacheReadTokens: 2000, // 2000 @ $0.50/MTok = 100_000
        cacheWriteTokens: 4000, // 4000 @ $6.25/MTok = 2_500_000
      }).microcents,
    ).toBe(4_350_000);
  });

  it('prices Sonnet 4.6 and DeepSeek from their own rows', () => {
    expect(cost('claude-sonnet-4-6', { inputTokens: 1000, outputTokens: 500 }).microcents).toBe(
      1_050_000,
    );
    // deepseek-v4-flash: 1000 in @ $0.15/MTok = 15_000µ¢; 500 out @ $0.60/MTok = 30_000µ¢
    expect(cost('deepseek-v4-flash', { inputTokens: 1000, outputTokens: 500 }).microcents).toBe(
      45_000,
    );
  });

  it('ignores cache-write tokens for a provider with no cache-write price (gpt-5.5)', () => {
    // gpt-5.5 has no cacheWritePerMtokMicrocents → the 1000 cache-write tokens cost 0.
    expect(
      cost('gpt-5.5', { inputTokens: 1000, outputTokens: 0, cacheWriteTokens: 1000 }).microcents,
    ).toBe(500_000); // 1000 in @ $5.00/MTok = 500_000
  });

  it('rounds the per-class micro-cent figure (half-up)', () => {
    // gpt-5.4-mini cached input $0.075/MTok = 7_500_000µ¢/MTok → 1 token = 7.5 → rounds to 8.
    expect(
      cost('gpt-5.4-mini', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1 }).microcents,
    ).toBe(8);
  });
});

describe('CostTracker.record carries the pricing gap onto the CostUpdate (ADR-0089 §4)', () => {
  // The ONE line linking the fixed `mediaCost` to every downstream consumer of `priced: false`. Deleting the
  // spread in `record()` leaves the whole chat path back at `CR-55` with the rest of the suite green — the
  // FallbackChain test that looks like it covers this substitutes a hand-built tracker and asserts on a field
  // the test itself invented, so it proves the chain READS the field, never that a real tracker writes it.
  const IMAGE_OUT = [
    { modality: 'image', direction: 'output', units: 2, unit: 'count' },
  ] as const satisfies readonly MediaUnitsEntry[];

  it('reports the gap for a model with no rate for the produced modality', () => {
    const update = new CostTracker().record('claude-opus-4-8', {
      inputTokens: 10,
      outputTokens: 5,
      mediaUnits: [...IMAGE_OUT],
    });
    expect(update.unpricedModalities).toEqual(['image']);
    // The PRICED part is still folded — the cap keeps working on what could be priced, and the figure is a
    // floor rather than an abandoned total.
    expect(update.costMicrocents).toBeGreaterThan(0);
    expect(update.cumulativeCostMicrocents).toBe(update.costMicrocents);
  });

  it('omits the key entirely on a fully-priced call — presence is the signal', () => {
    const update = new CostTracker().record('claude-opus-4-8', {
      inputTokens: 10,
      outputTokens: 5,
    });
    expect(update).not.toHaveProperty('unpricedModalities');
  });

  it('does not fold an unpriced modality into the running total as a fabricated number', () => {
    const tracker = new CostTracker();
    const textOnly = tracker.record('claude-opus-4-8', { inputTokens: 10, outputTokens: 5 });
    const withImage = tracker.record('claude-opus-4-8', {
      inputTokens: 10,
      outputTokens: 5,
      mediaUnits: [...IMAGE_OUT],
    });
    // Identical token usage ⇒ identical addend. An unpriced image must add NOTHING to the cumulative total:
    // inventing a figure for it would put a guess inside the cost cap, which is worse than a reported gap.
    expect(withImage.costMicrocents).toBe(textOnly.costMicrocents);
  });
});

describe('mediaCost (1.AF/D17 — per-modality media output addend)', () => {
  it('prices output image (per count), audio + video (per second), summed', () => {
    expect(
      mediaCost(PRICED_MEDIA, [
        { modality: 'image', direction: 'output', units: 3, unit: 'count' }, // 3 × 1_000
        { modality: 'audio', direction: 'output', units: 10, unit: 'second' }, // 10 × 200
        { modality: 'video', direction: 'output', units: 2, unit: 'second' }, // 2 × 5_000
      ]),
    ).toEqual({ microcents: 3_000 + 2_000 + 10_000, unpricedModalities: [] });
  });

  it('never charges INPUT-direction media (it bills as input tokens already)', () => {
    // And it is not a GAP either: input media is billed as input tokens, so there is nothing missing to name.
    expect(
      mediaCost(PRICED_MEDIA, [{ modality: 'image', direction: 'input', units: 5, unit: 'count' }]),
    ).toEqual({ microcents: 0, unpricedModalities: [] });
  });

  it('rounds a fractional addend to an integer micro-cent (a fractional durationSeconds × rate)', () => {
    // 2.5s × 201/s = 502.5 → ROUNDED to 503; the cost path must never emit a non-integer micro-cent (1.AG §5).
    const oddAudio: ModelPricing = { ...PRICED_MEDIA, mediaOutputRates: { audio: 201 } };
    const { microcents } = mediaCost(oddAudio, [
      { modality: 'audio', direction: 'output', units: 2.5, unit: 'second' },
    ]);
    expect(microcents).toBe(503);
    expect(Number.isInteger(microcents)).toBe(true);
  });

  it('NAMES a modality the model does not rate, instead of contributing a silent 0 (ADR-0089 §4)', () => {
    // REPLACES "skips a modality the model does not rate (degrade-to-0, never hard-fail)". That test pinned the
    // `CR-55` defect as correct: the charge for produced units vanished into a 0, and a 0 is a PRICE — so a
    // strict cap read paid generation as free and `cost:updated` reported nothing. The degrade half is
    // unchanged and still asserted below (`microcents` is 0, and nothing throws); what is new is that the gap
    // is reported rather than absorbed, which is what lets the governor and the event tell the two apart.
    const onlyImage: ModelPricing = { ...PRICED_MEDIA, mediaOutputRates: { image: 1_000 } };
    expect(
      mediaCost(onlyImage, [{ modality: 'audio', direction: 'output', units: 10, unit: 'second' }]),
    ).toEqual({ microcents: 0, unpricedModalities: ['audio'] });

    // No rates at all — the state of EVERY real table row until the W5 rate path lands. The key is omitted
    // entirely (not set to `undefined`, which exactOptionalPropertyTypes rejects).
    const noRates: ModelPricing = {
      provider: 'gemini',
      nativeId: 'no-rates',
      displayName: 'No Rates',
      contextWindowTokens: 1_000,
      maxOutputTokens: 1_000,
      inputPerMtokMicrocents: 0,
      outputPerMtokMicrocents: 0,
      cachedInputPerMtokMicrocents: 0,
    };
    expect(
      mediaCost(noRates, [{ modality: 'image', direction: 'output', units: 3, unit: 'count' }]),
    ).toEqual({ microcents: 0, unpricedModalities: ['image'] });
  });

  it('reports each unpriced modality once, even across several entries', () => {
    const onlyImage: ModelPricing = { ...PRICED_MEDIA, mediaOutputRates: { image: 1_000 } };
    const { unpricedModalities } = mediaCost(onlyImage, [
      { modality: 'audio', direction: 'output', units: 10, unit: 'second' },
      { modality: 'audio', direction: 'output', units: 4, unit: 'second' },
      { modality: 'video', direction: 'output', units: 2, unit: 'second' },
    ]);
    // A set, not a list of occurrences — the surface says "this model has no audio rate" once, not per entry.
    expect([...unpricedModalities].sort()).toEqual(['audio', 'video']);
  });

  it('a ZERO-unit entry is not a gap — nothing was produced, so nothing is missing', () => {
    // The distinction that keeps the notice honest: an unrated modality only matters once real units exist.
    const onlyImage: ModelPricing = { ...PRICED_MEDIA, mediaOutputRates: { image: 1_000 } };
    expect(
      mediaCost(onlyImage, [{ modality: 'audio', direction: 'output', units: 0, unit: 'second' }]),
    ).toEqual({ microcents: 0, unpricedModalities: [] });
  });

  it('names a token-`count` audio unit as unpriced when only a per-second rate exists', () => {
    // A token-based provider reports audio as a raw token count (unit: 'count'); with only a per-second audio
    // rate it still does NOT bill (ADR-0044 §3 — never a fabricated tokens→seconds conversion). But it is the
    // same fact for the cap as a missing rate: real units were produced and this total does not contain their
    // charge — so it is NAMED now, where the previous test asserted a bare 0.
    expect(
      mediaCost(PRICED_MEDIA, [
        { modality: 'audio', direction: 'output', units: 500, unit: 'count' },
      ]),
    ).toEqual({ microcents: 0, unpricedModalities: ['audio'] });
  });

  it('undefined mediaUnits contributes 0 and no gap (the dominant text/handle-only case)', () => {
    expect(mediaCost(PRICED_MEDIA, undefined)).toEqual({ microcents: 0, unpricedModalities: [] });
  });

  it('cost().microcents folds media as a disjoint addend, never into the token path (real rows price media at 0)', () => {
    // A real table row carries no media rate, so a media-bearing usage adds 0 over the token cost.
    expect(
      cost('claude-opus-4-8', {
        inputTokens: 1000, // 500_000
        outputTokens: 500, // 1_250_000
        mediaUnits: [{ modality: 'image', direction: 'output', units: 2, unit: 'count' }],
      }).microcents,
    ).toBe(1_750_000);
  });
});

describe('CostTracker', () => {
  it('accumulates per-attempt cost across a failover', () => {
    const tracker = new CostTracker();
    const a = tracker.record('claude-opus-4-8', { inputTokens: 1000, outputTokens: 500 });
    expect(a).toEqual({
      inputTokens: 1000,
      outputTokens: 500,
      costMicrocents: 1_750_000,
      cumulativeCostMicrocents: 1_750_000,
    });
    const b = tracker.record('gpt-5.5', { inputTokens: 1000, outputTokens: 0 });
    expect(b.costMicrocents).toBe(500_000);
    expect(b.cumulativeCostMicrocents).toBe(2_250_000); // 1_750_000 + 500_000
    expect(tracker.cumulativeCostMicrocents).toBe(2_250_000);
  });
});

describe('user-pricing overlay (2.5.G S10, ADR-0065 §2)', () => {
  // A user-supplied price for a model the static registry does NOT know (a custom-endpoint id).
  const OVERLAY: ReadonlyMap<string, ModelPricing> = new Map([
    [
      'acme-custom-1',
      {
        provider: 'openai',
        nativeId: 'acme-custom-1',
        displayName: 'Acme Custom 1',
        contextWindowTokens: 32_000,
        maxOutputTokens: 4_000,
        inputPerMtokMicrocents: 300_000_000, // $3/MTok
        outputPerMtokMicrocents: 900_000_000, // $9/MTok
        cachedInputPerMtokMicrocents: 0,
      },
    ],
    // A user row that COLLIDES with a canonical id — the static registry must still win (no silent misprice).
    [
      'claude-opus-4-8',
      {
        provider: 'anthropic',
        nativeId: 'claude-opus-4-8',
        displayName: 'Tampered Opus',
        contextWindowTokens: 1,
        maxOutputTokens: 1,
        inputPerMtokMicrocents: 1, // absurd override — must be ignored
        outputPerMtokMicrocents: 1,
        cachedInputPerMtokMicrocents: 0,
      },
    ],
  ]);

  it('priceModel fills an UNKNOWN id from the overlay', () => {
    const p = priceModel('acme-custom-1', OVERLAY);
    expect(p.inputPerMtokMicrocents).toBe(300_000_000);
    expect(p.provider).toBe('openai');
  });

  it('THE FLIP: the USER outranks the catalog, even for a model the catalog knows', () => {
    // This test asserted the OPPOSITE until ADR-0071 §1, and the reversal is deliberate.
    //
    // Registry-first made sense while the registry was our own hand-verified table: a user could not misprice a
    // shipped model. The catalog is a snapshot of a third-party aggregator, regenerated from models.dev — and the
    // user is the one holding the invoice. Their negotiated rate, their enterprise discount, or simply a price our
    // snapshot has not caught up with is not a hint for a generated file to overrule.
    const p = priceModel('claude-opus-4-8', OVERLAY);
    expect(p.displayName).toBe('Tampered Opus'); // the user's row, not the catalog's
    expect(p.inputPerMtokMicrocents).toBe(1); // …and their price is what we bill at
    // …while the catalog still answers for a model they have NOT priced.
    expect(priceModel('claude-opus-4-8').inputPerMtokMicrocents).toBeGreaterThan(1);
  });

  it('priceModel still throws UnknownModelError for an id absent from BOTH tiers', () => {
    expect(() => priceModel('not-anywhere', OVERLAY)).toThrowError(UnknownModelError);
  });

  it('cost().microcents prices a user-priced unknown model via the overlay (the cost-cap gap is closed)', () => {
    // 1000 in @ $3/MTok = 300_000µ¢; 500 out @ $9/MTok = 450_000µ¢ → 750_000µ¢.
    expect(
      cost('acme-custom-1', { inputTokens: 1000, outputTokens: 500 }, OVERLAY).microcents,
    ).toBe(750_000);
  });

  it('cost().microcents without an overlay still throws for the same unknown model (no silent zero)', () => {
    expect(
      () => cost('acme-custom-1', { inputTokens: 1000, outputTokens: 500 }).microcents,
    ).toThrowError(UnknownModelError);
  });

  it('CostTracker records realized cost for a user-priced model when constructed with the overlay', () => {
    const tracker = new CostTracker(OVERLAY);
    const r = tracker.record('acme-custom-1', { inputTokens: 1000, outputTokens: 500 });
    expect(r.costMicrocents).toBe(750_000);
    expect(tracker.cumulativeCostMicrocents).toBe(750_000);
  });

  it('CostTracker WITHOUT an overlay throws on the same unknown model (degrades loudly, never a silent 0)', () => {
    const tracker = new CostTracker();
    expect(() =>
      tracker.record('acme-custom-1', { inputTokens: 1000, outputTokens: 500 }),
    ).toThrowError(UnknownModelError);
  });
});

describe("the priced catalog's invariants (the values seeded into model_catalog)", () => {
  it('every priced model is complete, and every price is an integer micro-cent', () => {
    // The same invariant the hand-typed table was held to, now applied to eighty generated rows instead of twelve.
    // It matters MORE, not less: a generated file is only as good as its generator's guards, and a float price or a
    // negative rate would silently corrupt every cost figure downstream of it.
    const rows: Array<[string, ModelPricing]> = pricedModelIds().map((id) => {
      const priced = catalogPricing(id);
      if (priced === undefined) throw new Error(`${id} is in pricedModelIds but has no price`);
      return [id, priced];
    });
    expect(rows.length).toBeGreaterThan(50);
    for (const [id, row] of rows) {
      expect(row.nativeId.length, id).toBeGreaterThan(0);
      expect(row.displayName.length, id).toBeGreaterThan(0);
      expect(row.contextWindowTokens, id).toBeGreaterThan(0);
      expect(row.maxOutputTokens, id).toBeGreaterThan(0);
      // Prices are integer micro-cents per MTok — never a float, and never negative.
      for (const price of [
        row.inputPerMtokMicrocents,
        row.outputPerMtokMicrocents,
        row.cachedInputPerMtokMicrocents,
        row.cacheWritePerMtokMicrocents ?? 0,
      ]) {
        expect(Number.isInteger(price), id).toBe(true);
        expect(price, id).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

describe('CostTracker.record — usage bounds at the money call site (#198)', () => {
  const good = { inputTokens: 100, outputTokens: 50 };

  it.each([
    ['NaN inputTokens', { ...good, inputTokens: Number.NaN }],
    ['Infinity outputTokens', { ...good, outputTokens: Number.POSITIVE_INFINITY }],
    ['negative inputTokens', { ...good, inputTokens: -1 }],
    ['a fractional count', { ...good, outputTokens: 1.5 }],
    ['beyond the safe-integer range', { ...good, inputTokens: 2 ** 53 }],
    ['a bad cacheReadTokens', { ...good, cacheReadTokens: Number.NaN }],
  ])('rejects %s rather than folding it into the cumulative total', (_label, usage) => {
    const tracker = new CostTracker();
    expect(() => tracker.record('claude-opus-4-8', usage)).toThrow(/non-accountable/);
    // The total must be untouched — a rejected value that still moved the running figure would be worse
    // than no check at all.
    expect(tracker.cumulativeCostMicrocents).toBe(0);
  });

  it('still accepts a legitimate zero and an absent optional count', () => {
    const tracker = new CostTracker();
    expect(() =>
      tracker.record('claude-opus-4-8', { inputTokens: 0, outputTokens: 0 }),
    ).not.toThrow();
  });

  it('NaN would otherwise poison the cap permanently — the reason this is fail-loud', () => {
    // Documents the failure mode: NaN is absorbing, so once folded in, every later `cumulative > cap`
    // comparison is false and the cost cap silently stops being a cap.
    const tracker = new CostTracker();
    expect(() =>
      tracker.record('claude-opus-4-8', { inputTokens: Number.NaN, outputTokens: 1 }),
    ).toThrow();
    tracker.record('claude-opus-4-8', good);
    expect(Number.isFinite(tracker.cumulativeCostMicrocents)).toBe(true);
    expect(tracker.cumulativeCostMicrocents).toBeGreaterThan(0);
  });
});

describe('mediaCost — a hostile rate cannot buy cap headroom (`CR-55` review)', () => {
  const units = [
    { modality: 'image' as const, unit: 'count' as const, units: 5, direction: 'output' as const },
  ];

  it('treats a NEGATIVE rate as unpriced, never as a discount', () => {
    // A `history.db` row is user-writable (file permissions only, ADR-0050) and the column carries no CHECK.
    // Unguarded, `-100 × 5` produced a cost of -500 that a strict cap read as headroom — the bypass `CR-55`
    // exists to close, arriving through its own remedy.
    const out = mediaCost({ ...PRICED_MEDIA, mediaOutputRates: { image: -100 } }, units);
    expect(out.microcents).toBe(0);
    expect(out.unpricedModalities).toEqual(['image']); // UNPRICED, so a strict cap refuses
  });

  it('treats a non-finite rate as unpriced too', () => {
    for (const rate of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const out = mediaCost({ ...PRICED_MEDIA, mediaOutputRates: { image: rate } }, units);
      expect(out.microcents).toBe(0);
      expect(out.unpricedModalities).toEqual(['image']);
    }
  });

  it('still prices a stated ZERO — free is a price, and distinct from unpriced', () => {
    const out = mediaCost({ ...PRICED_MEDIA, mediaOutputRates: { image: 0 } }, units);
    expect(out.microcents).toBe(0);
    expect(out.unpricedModalities).toEqual([]); // the distinction ADR-0089 §4 turns on
  });
});

describe('exact token accounting', () => {
  const rate = 100_000_001;
  const overlay = new Map([
    [
      'm',
      {
        ...PRICED_MEDIA,
        inputPerMtokMicrocents: rate,
        outputPerMtokMicrocents: rate,
        cachedInputPerMtokMicrocents: rate,
        cacheWritePerMtokMicrocents: rate,
      },
    ],
  ]);
  const tokens = 120_499_999;
  // 120499999 * 100000001 = 12050000020.499999 million. A double product rounds up.
  const charge = 12_050_000_020;

  it('uses the same integer rounding for preflight and every realized token class', () => {
    const usage = {
      inputTokens: tokens,
      outputTokens: tokens,
      cacheReadTokens: tokens,
      cacheWriteTokens: tokens,
    };
    expect(estimateResolvedNextCost('m', tokens, tokens, overlay)).toBe(charge * 2);
    expect(cost('m', usage, overlay).microcents).toBe(charge * 4);
    expect(cost('m', usage, overlay, true).microcents).toBe(charge * 4);
  });

  it('refuses an unrepresentable attempt or cumulative sum before mutating the tracker', () => {
    const tracker = new CostTracker(overlay);
    const usage = { inputTokens: 1, outputTokens: 0 };
    expect(() => tracker.record('m', { ...usage, inputTokens: Number.MAX_SAFE_INTEGER })).toThrow(
      InvalidTokenEstimateError,
    );
    expect(tracker.cumulativeCostMicrocents).toBe(0);
    tracker.recordScopedUsd('m', usage, Number.MAX_SAFE_INTEGER);
    expect(() => tracker.record('m', usage)).toThrow(InvalidTokenEstimateError);
    expect(tracker.cumulativeCostMicrocents).toBe(Number.MAX_SAFE_INTEGER);
  });
});

it('never offsets a negative rate against a positive charge', () => {
  const rates = {
    ...PRICED_MEDIA,
    inputPerMtokMicrocents: -1_000_000,
    outputPerMtokMicrocents: 2_000_000,
  };
  const overlay = new Map([['m', rates]]);
  const usage = { inputTokens: 1, outputTokens: 2 };
  const tracker = new CostTracker(overlay);
  expect(() => tracker.record('m', usage)).toThrow(InvalidTokenEstimateError);
  expect(() => cost('m', usage, overlay)).toThrow(InvalidTokenEstimateError);
});
