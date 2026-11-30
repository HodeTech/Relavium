import { describe, expect, it } from 'vitest';

import { GlobalConfigSchema, ProjectConfigSchema } from './config.js';
import {
  ContentPartSchema,
  DurableContentPartSchema,
  SessionNonToolContentPartSchema,
} from './content.js';
import { CostUpdatedEventSchema, SessionContextLoadedEventSchema } from './run-event.js';

const envelope = {
  sessionId: 'test-session',
  timestamp: '2026-11-30T00:00:00Z',
  sequenceNumber: 1,
};

describe('the additive MVP-5 seam', () => {
  it('keeps the marker on in-flight text alone', () => {
    const text = { type: 'text', text: 'fixture', cacheBreakpoint: true };
    expect(ContentPartSchema.parse(text)).toEqual(text);
    expect(ContentPartSchema.safeParse({ ...text, cacheBreakpoint: false }).success).toBe(false);
    expect(SessionNonToolContentPartSchema.safeParse(text).success).toBe(false);
    expect(DurableContentPartSchema.parse(text)).toEqual({ type: 'text', text: 'fixture' });
  });

  it('admits cache preferences only in the global layer', () => {
    const config = { preferences: { prompt_cache: 'off', prompt_cache_ttl: '1h' } };
    expect(GlobalConfigSchema.parse(config)).toEqual(config);
    expect(ProjectConfigSchema.safeParse(config).success).toBe(false);
    expect(GlobalConfigSchema.safeParse({ preferences: { prompt_cache_ttl: '10m' } }).success).toBe(
      false,
    );
  });

  it('distinguishes omitted and explicitly zero event counts and refuses invalid counts', () => {
    const cost = {
      ...envelope,
      type: 'cost:updated',
      nodeId: 'node',
      model: 'model',
      inputTokens: 1,
      outputTokens: 2,
      costMicrocents: 3,
      cumulativeCostMicrocents: 4,
    };
    expect(CostUpdatedEventSchema.parse(cost)).not.toHaveProperty('cacheReadTokens');
    expect(
      CostUpdatedEventSchema.parse({ ...cost, cacheReadTokens: 0, cacheWriteTokens: 2 }),
    ).toMatchObject({
      cacheReadTokens: 0,
      cacheWriteTokens: 2,
    });
    for (const count of [-1, 0.2, Number.MAX_SAFE_INTEGER + 1]) {
      expect(CostUpdatedEventSchema.safeParse({ ...cost, cacheWriteTokens: count }).success).toBe(
        false,
      );
    }
  });

  it('emits no raw source names or text even when a future field arrives', () => {
    const empty = {
      sources: 0,
      tokens: 0,
      truncated: 0,
      skipped: 0,
      autoAccepted: 0,
      consent: 'none',
    };
    const context = {
      ...envelope,
      type: 'session:context_loaded',
      instructions: { ...empty, paths: ['/private'] },
      rules: empty,
      skills: { catalog: 0, tokens: 0, omitted: 0 },
      notes: { global: 0, project: 0, tokens: 0, inbox: 0 },
      environment: { tokens: 12, content: '/private' },
      totalTokens: 12,
    };
    expect(JSON.stringify(SessionContextLoadedEventSchema.parse(context))).not.toContain(
      '/private',
    );
    expect(SessionContextLoadedEventSchema.safeParse({ ...context, totalTokens: -1 }).success).toBe(
      false,
    );
  });
});
