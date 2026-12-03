import { describe, expect, it } from 'vitest';

import {
  isReviewerChecked,
  REVIEWER_CHECKED,
  type ReviewerCheckedEntry,
  type ReviewerCheckedQuery,
} from './reviewer-checked.js';

const ENTRY: ReviewerCheckedEntry = {
  provider: 'anthropic',
  model: 'model-a',
  promptVersion: 'reviewer-prompt-v1',
  promptHash: 'a'.repeat(64),
  corpusHash: 'b'.repeat(64),
  harnessHash: 'c'.repeat(64),
  request: { maxOutputTokens: 64, temperature: 0, reasoningEffort: undefined },
  trials: 5,
  measuredOn: '2026-12-03',
};

const QUERY: ReviewerCheckedQuery = {
  provider: 'anthropic',
  model: 'model-a',
  promptVersion: 'reviewer-prompt-v1',
  promptHash: 'a'.repeat(64),
  request: { maxOutputTokens: 64, temperature: 0, reasoningEffort: undefined },
};

describe('the checked list', () => {
  it('ships empty: only a promoted real-model run adds an entry', () => {
    expect(REVIEWER_CHECKED).toEqual([]);
    expect(isReviewerChecked(QUERY)).toBe(false);
  });

  it('matches an entry on every field the product can know', () => {
    expect(isReviewerChecked(QUERY, [ENTRY])).toBe(true);
  });

  it.each([
    ['provider', { provider: 'openai' }],
    ['model', { model: 'model-b' }],
    ['prompt version', { promptVersion: 'reviewer-prompt-v2' }],
    ['prompt hash', { promptHash: 'd'.repeat(64) }],
    ['max output tokens', { request: { ...QUERY.request, maxOutputTokens: 128 } }],
    ['temperature', { request: { ...QUERY.request, temperature: 1 } }],
    ['reasoning effort', { request: { ...QUERY.request, reasoningEffort: 'low' } }],
  ] as const)('a changed %s reads as not checked', (_name, change) => {
    expect(isReviewerChecked({ ...QUERY, ...change }, [ENTRY])).toBe(false);
  });
});
