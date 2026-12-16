/** The reviewer's request parameters: a pure function of what the catalog says about the model. */
import { REVIEWER_BOUNDS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { reviewerRequestParams } from './request.js';

describe('the reviewer request parameters', () => {
  it('asks for at most 64 output tokens, whatever the model', () => {
    for (const reasoning of ['none', 'can_disable'] as const) {
      const result = reviewerRequestParams({ acceptsTemperature: true, reasoning });
      expect(result.ok && result.params.maxOutputTokens).toBe(REVIEWER_BOUNDS.maxOutputTokens);
    }
    expect(REVIEWER_BOUNDS.maxOutputTokens).toBe(64);
  });
  it('sends temperature 0 only where the model accepts one', () => {
    expect(reviewerRequestParams({ acceptsTemperature: true, reasoning: 'none' })).toEqual({
      ok: true,
      params: { maxOutputTokens: 64, temperature: 0 },
    });
    expect(reviewerRequestParams({ acceptsTemperature: false, reasoning: 'none' })).toEqual({
      ok: true,
      params: { maxOutputTokens: 64 },
    });
  });
  it('turns reasoning off where the catalog says it can be, and sends nothing for a model that does not reason', () => {
    expect(reviewerRequestParams({ acceptsTemperature: false, reasoning: 'can_disable' })).toEqual({
      ok: true,
      params: { maxOutputTokens: 64, reasoningEffort: 'off' },
    });
    const none = reviewerRequestParams({ acceptsTemperature: false, reasoning: 'none' });
    expect(none.ok && 'reasoningEffort' in none.params).toBe(false);
  });
  it('caps mandatory reasoning at the smaller of the model and reviewer limits', () => {
    for (const [outputLimit, expected] of [
      [128, 128],
      [4096, 512],
    ] as const)
      expect(
        reviewerRequestParams({
          acceptsTemperature: true,
          reasoning: 'required',
          session: { effort: 'low', outputLimit },
        }),
      ).toEqual({
        ok: true,
        params: { reasoningEffort: 'low', maxOutputTokens: expected },
      });
  });
  it('an independent model that reasons and cannot be told not to is unavailable', () => {
    expect(reviewerRequestParams({ acceptsTemperature: true, reasoning: 'required' })).toEqual({
      ok: false,
      reason: 'reasoning_required',
    });
  });
});
