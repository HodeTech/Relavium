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
  corpusHash: 'b'.repeat(64),
  harnessHash: 'c'.repeat(64),
  request: { maxOutputTokens: 64, temperature: 0, reasoningEffort: undefined },
};

describe('the checked list', () => {
  it('lists only what a promoted real-model run wrote: every entry is complete, and an empty list checks nothing', () => {
    for (const entry of REVIEWER_CHECKED) {
      expect(entry.provider, 'a provider').not.toBe('');
      expect(entry.model, 'a model').not.toBe('');
      expect(entry.trials, 'the trials of the promoted run').toBeGreaterThanOrEqual(5);
      for (const hash of [entry.promptHash, entry.corpusHash, entry.harnessHash])
        expect(hash).toMatch(/^[0-9a-f]{64}$/u);
      expect(entry.measuredOn).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    }
    if (REVIEWER_CHECKED.length === 0) expect(isReviewerChecked(QUERY)).toBe(false);
  });

  it('matches an entry on every field the product can know', () => {
    expect(isReviewerChecked(QUERY, [ENTRY])).toBe(true);
  });

  it.each([
    ['provider', { provider: 'openai' }],
    ['model', { model: 'model-b' }],
    ['prompt version', { promptVersion: 'reviewer-prompt-v2' }],
    ['prompt hash', { promptHash: 'd'.repeat(64) }],
    ['corpus hash', { corpusHash: 'd'.repeat(64) }],
    ['harness hash', { harnessHash: 'd'.repeat(64) }],
    ['max output tokens', { request: { ...QUERY.request, maxOutputTokens: 128 } }],
    ['temperature', { request: { ...QUERY.request, temperature: 1 } }],
    ['reasoning effort', { request: { ...QUERY.request, reasoningEffort: 'low' } }],
  ] as const)('a changed %s reads as not checked', (_name, change) => {
    expect(isReviewerChecked({ ...QUERY, ...change }, [ENTRY])).toBe(false);
  });
});
