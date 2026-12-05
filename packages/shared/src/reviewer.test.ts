/** The reviewer's constants and its operator-only `[reviewer]` table (ADR-0158 sections 6 and 9). */
import { describe, expect, it } from 'vitest';

import {
  GlobalConfigSchema,
  ProjectConfigSchema,
  REVIEWER_ABSTAIN_CODES,
  REVIEWER_APPROVE_CODES,
  REVIEWER_BOUNDS,
  REVIEWER_MODES,
  REVIEWER_SKIPS,
  REVIEWER_STOP_WORDS,
  REVIEWER_UNAVAILABLE_REASONS,
  REVIEWABLE_STOPS,
  ReviewerConfigSchema,
  resolveReviewerSettings,
} from './index.js';

describe('the closed lists', () => {
  it('has one approve code and three abstain codes, none shared', () => {
    expect(REVIEWER_APPROVE_CODES).toEqual(['serves_request']);
    expect(REVIEWER_ABSTAIN_CODES).toEqual(['not_requested', 'unclear', 'unfamiliar']);
  });
  it('is off, shadow or on', () => expect(REVIEWER_MODES).toEqual(['off', 'shadow', 'on']));
  it('is consulted about three stops only, each with its fixed words', () => {
    expect(REVIEWABLE_STOPS).toEqual(['remote', 'outside', 'discard']);
    expect(Object.keys(REVIEWER_STOP_WORDS).sort()).toEqual([...REVIEWABLE_STOPS].sort());
  });
  it('names every skip once, and the seven unavailable reasons', () => {
    expect(new Set(REVIEWER_SKIPS).size).toBe(REVIEWER_SKIPS.length);
    expect(REVIEWER_UNAVAILABLE_REASONS).toEqual([
      'model_unknown',
      'not_chat',
      'unpriced',
      'provider_differs',
      'no_key',
      'model_not_operator',
      'reasoning_required',
    ]);
  });
  it('the bounds are the ADR’s', () => {
    expect(REVIEWER_BOUNDS).toMatchObject({
      messages: 8,
      messageBytes: 4096,
      argvElements: 12,
      argvElementChars: 80,
      pasteCodePoints: 200,
      chunkCodePoints: 80,
      maxOutputTokens: 64,
      replyBytes: 120,
      echoRun: 16,
      approvalsPerTurn: 3,
      breaker: 3,
      trials: 5,
      timeoutMs: { min: 2000, max: 30000, default: 8000 },
      maxCalls: { min: 1, max: 1000, default: 50 },
    });
  });
});

describe('the [reviewer] table', () => {
  it('is optional and carries no default: an absent table parses to nothing', () => {
    expect(GlobalConfigSchema.parse({}).reviewer).toBeUndefined();
    expect(ReviewerConfigSchema.parse({})).toEqual({});
  });
  it('accepts each key within its bounds', () => {
    expect(
      GlobalConfigSchema.parse({
        reviewer: {
          mode: 'on',
          model: 'claude-haiku-5-5',
          timeout_ms: 2000,
          max_calls_per_session: 1000,
        },
      }).reviewer,
    ).toEqual({
      mode: 'on',
      model: 'claude-haiku-5-5',
      timeout_ms: 2000,
      max_calls_per_session: 1000,
    });
  });
  it.each([
    ['an unknown mode', { mode: 'always' }],
    ['an unknown key', { enabled: true }],
    ['a timeout under 2000', { timeout_ms: 1999 }],
    ['a timeout over 30000', { timeout_ms: 30001 }],
    ['a fractional timeout', { timeout_ms: 2500.5 }],
    ['zero calls', { max_calls_per_session: 0 }],
    ['over 1000 calls', { max_calls_per_session: 1001 }],
    ['an empty model', { model: '' }],
  ])('refuses %s', (_name, reviewer) => {
    expect(GlobalConfigSchema.safeParse({ reviewer }).success).toBe(false);
  });
  it('is operator-only: a project or workspace file that names it fails the strict parse', () => {
    expect(ProjectConfigSchema.safeParse({ reviewer: { mode: 'on' } }).success).toBe(false);
  });
  it('applies the defaults in code: off, the session’s model, 8000 ms, 50 calls', () => {
    expect(resolveReviewerSettings(undefined)).toEqual({
      mode: 'off',
      model: 'session',
      timeoutMs: 8000,
      maxCalls: 50,
    });
    expect(resolveReviewerSettings({ mode: 'shadow', timeout_ms: 3000 })).toEqual({
      mode: 'shadow',
      model: 'session',
      timeoutMs: 3000,
      maxCalls: 50,
    });
  });
});
