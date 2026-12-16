import type { CatalogModel } from '@relavium/llm';
import { REVIEWER_UNAVAILABLE_REASONS } from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { DEFAULT_CHAT_AGENT_ID } from './default-agent.js';
import {
  isLargeReviewerModel,
  LARGE_REVIEWER_INPUT_MICROCENTS,
  modelOriginOf,
  REVIEWER_UNAVAILABLE_TEXT,
  validateReviewerModel,
  type ReviewerModelInput,
} from './reviewer-model.js';

/**
 * Whether a model can be the reviewer ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 9) and where the session's model came from.
 */
const row = (over: Partial<CatalogModel> = {}): CatalogModel => ({
  provider: 'anthropic',
  modelId: 'small',
  displayName: 'small',
  contextWindowTokens: 200_000,
  maxOutputTokens: 8_000,
  inputPerMtokMicrocents: 100_000_000,
  outputPerMtokMicrocents: 500_000_000,
  ...over,
});

const input = (
  over: Partial<ReviewerModelInput> & { readonly rows?: Record<string, CatalogModel> } = {},
): ReviewerModelInput => {
  const { rows: given, ...rest } = over;
  const rows = given ?? { small: row() };
  return {
    configured: 'session',
    session: { provider: 'anthropic', model: 'small' },
    origin: 'operator',
    endpointKind: 'official',
    hasKey: () => true,
    lookup: (id) => rows[id],
    acceptsTemperature: () => true,
    ...rest,
  };
};

describe('a model that can be the reviewer', () => {
  it('is the session’s own model by default, asked at temperature 0, 64 tokens, with nothing else', () => {
    expect(validateReviewerModel(input())).toEqual({
      ok: true,
      provider: 'anthropic',
      model: 'small',
      request: { maxOutputTokens: 64, temperature: 0 },
    });
  });

  it('is a catalog id of the same provider when one is configured', () => {
    const result = validateReviewerModel(
      input({
        configured: 'other',
        rows: { small: row(), other: row({ modelId: 'other' }) },
      }),
    );
    expect(result).toMatchObject({ ok: true, model: 'other' });
  });

  it('asks no temperature of a model that does not take one, and turns reasoning off where it can be', () => {
    expect(validateReviewerModel(input({ acceptsTemperature: () => false }))).toMatchObject({
      ok: true,
      request: { maxOutputTokens: 64 },
    });
    const result = validateReviewerModel(
      input({
        rows: {
          small: row({ reasoning: { budgetTokens: { min: 1024, max: 8000 }, toggle: true } }),
        },
      }),
    );
    expect(result).toMatchObject({ ok: true, request: { reasoningEffort: 'off' } });
    expect(
      validateReviewerModel(
        input({ rows: { small: row({ reasoning: { budgetTokens: { min: 1024, max: 8000 } } }) } }),
      ),
    ).toMatchObject({ ok: true, request: { maxOutputTokens: 512 } });
  });
});

describe('operator-selected connections (ADR-0230)', () => {
  it.each([true, false])(
    'keeps reasoning support separate from the presence of effort controls (reasoning=%s)',
    (reasoning) => {
      expect(
        validateReviewerModel(
          input({
            session: { provider: 'custom-fixture', model: 'small' },
            endpointKind: 'custom',
            reviewedRoute: true,
            boundSession: { efforts: [], reasoning },
          }),
        ),
      ).toEqual({
        ok: true,
        provider: 'custom-fixture',
        model: 'small',
        nonNative: true,
        request: { maxOutputTokens: reasoning ? 512 : 64 },
      });
    },
  );

  it.each(['meta', 'evren', 'xai', 'subq', 'openrouter', 'local-provider'])(
    'uses only the bound model on %s without inheriting a vendor price or temperature',
    (provider) => {
      const route = input({
        session: { provider, model: 'small' },
        endpointKind: 'custom',
        reviewedRoute: true,
        boundSession: { efforts: ['high', 'low'] },
        hasKey: () => false,
      });
      expect(validateReviewerModel(route)).toEqual({
        ok: true,
        provider,
        model: 'small',
        nonNative: true,
        request: { maxOutputTokens: 512, reasoningEffort: 'low' },
      });
      expect(validateReviewerModel({ ...route, configured: 'small' })).toEqual({
        ok: false,
        reason: 'route_unqualified',
      });
      expect(validateReviewerModel({ ...route, origin: 'repository' })).toEqual({
        ok: false,
        reason: 'model_not_operator',
      });
    },
  );

  it('rejects a saved session whose route differs from the operator default', () => {
    const deployment = {
      provider: 'meta',
      model: 'ember',
      route: 'default',
      routeKey: 'a'.repeat(64),
    };
    const agent = { id: DEFAULT_CHAT_AGENT_ID, provider: 'meta', model: 'ember' };
    const settings = {
      defaultDeployment: deployment,
      defaultModel: 'ember',
      defaultProvider: 'meta',
      defaultModelSource: 'global' as const,
    };
    expect(modelOriginOf(agent, settings, 'resumed', deployment)).toBe('operator');
    expect(
      modelOriginOf(agent, settings, 'resumed', { ...deployment, routeKey: 'b'.repeat(64) }),
    ).toBe('repository');
  });
});

describe('the reasons a model cannot be the reviewer, in order', () => {
  it.each(['custom', undefined] as const)(
    'route_unqualified: the actual endpoint is %s',
    (endpointKind) => {
      expect(validateReviewerModel(input({ endpointKind }))).toEqual({
        ok: false,
        reason: 'route_unqualified',
      });
    },
  );

  it('model_unknown: the catalog has no such id', () => {
    expect(validateReviewerModel(input({ configured: 'nope' }))).toEqual({
      ok: false,
      reason: 'model_unknown',
    });
  });

  it('not_chat: it cannot write text, or its output ceiling is below the reply it must make', () => {
    for (const over of [{ outputModalities: ['image'] }, { maxOutputTokens: 32 }])
      expect(
        validateReviewerModel(input({ rows: { small: row(over) } })),
        JSON.stringify(over),
      ).toEqual({ ok: false, reason: 'not_chat' });
  });

  it('unpriced: only an independent model requires separate price qualification', () => {
    for (const over of [{ inputPerMtokMicrocents: 0 }, { outputPerMtokMicrocents: Number.NaN }])
      expect(
        validateReviewerModel(input({ configured: 'small', rows: { small: row(over) } })),
      ).toEqual({
        ok: false,
        reason: 'unpriced',
      });
  });

  it('provider_differs: the words go to the provider the chat already uses and nowhere else', () => {
    expect(
      validateReviewerModel(
        input({
          configured: 'foreign',
          rows: { small: row(), foreign: row({ modelId: 'foreign', provider: 'openai' }) },
        }),
      ),
    ).toEqual({ ok: false, reason: 'provider_differs' });
  });

  it('no_key: the provider has no key (a boolean, never the key)', () => {
    expect(validateReviewerModel(input({ hasKey: () => false }))).toEqual({
      ok: false,
      reason: 'no_key',
    });
  });

  it('model_not_operator: a repository chose the chat’s model', () => {
    expect(validateReviewerModel(input({ origin: 'repository' }))).toEqual({
      ok: false,
      reason: 'model_not_operator',
    });
  });

  it('reasoning_required: the model reasons and cannot turn it off', () => {
    expect(
      validateReviewerModel(
        input({ configured: 'small', rows: { small: row({ reasoning: {} }) } }),
      ),
    ).toEqual({
      ok: false,
      reason: 'reasoning_required',
    });
  });

  it('checks the earlier reason first: an unknown model with no key is unknown', () => {
    expect(validateReviewerModel(input({ configured: 'nope', hasKey: () => false }))).toEqual({
      ok: false,
      reason: 'model_unknown',
    });
  });

  it('has a fixed phrase for every reason, and none carries a model, a path or a command', () => {
    for (const reason of REVIEWER_UNAVAILABLE_REASONS) {
      expect(REVIEWER_UNAVAILABLE_TEXT[reason], reason).toMatch(/^[a-z]/u);
      expect(REVIEWER_UNAVAILABLE_TEXT[reason], reason).not.toMatch(/[/\\<>]/u);
    }
  });
});

describe('where the session’s model came from', () => {
  const builtIn = { id: DEFAULT_CHAT_AGENT_ID, model: 'chosen' };

  it('is the operator’s for the built-in agent when no layer chose the model, or the operator’s own layer did', () => {
    expect(modelOriginOf(builtIn, {}, 'fresh')).toBe('operator');
    expect(
      modelOriginOf(builtIn, { defaultModel: 'chosen', defaultModelSource: 'global' }, 'fresh'),
    ).toBe('operator');
    expect(
      modelOriginOf(builtIn, { defaultModel: 'chosen', defaultModelSource: 'none' }, 'fresh'),
    ).toBe('operator');
  });

  it('is the repository’s when a project or workspace layer chose the model the session still runs', () => {
    for (const source of ['project', 'workspace'] as const)
      expect(
        modelOriginOf(builtIn, { defaultModel: 'chosen', defaultModelSource: source }, 'fresh'),
      ).toBe('repository');
  });

  it('is the operator’s once they switched away from the repository’s choice', () => {
    expect(
      modelOriginOf(
        builtIn,
        { defaultModel: 'repo-choice', defaultModelSource: 'project' },
        'fresh',
      ),
    ).toBe('operator');
  });

  it('is the repository’s for an authored agent, whatever the layers say', () => {
    expect(
      modelOriginOf({ id: 'my-agent', model: 'chosen' }, { defaultModelSource: 'global' }, 'fresh'),
    ).toBe('repository');
  });
});

describe('a large model', () => {
  const lookup = (inputPrice: number) => () => row({ inputPerMtokMicrocents: inputPrice });

  it('is priced at or above the line, and not one micro-cent below', () => {
    expect(isLargeReviewerModel('m', lookup(LARGE_REVIEWER_INPUT_MICROCENTS))).toBe(true);
    expect(isLargeReviewerModel('m', lookup(LARGE_REVIEWER_INPUT_MICROCENTS - 1))).toBe(false);
  });

  it('is not a model the catalog does not know', () => {
    expect(isLargeReviewerModel('unknown', () => undefined)).toBe(false);
  });
});
