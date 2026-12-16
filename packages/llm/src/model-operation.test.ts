import { describe, expect, it } from 'vitest';
import {
  resolveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import {
  compareModelDecisions,
  evaluateModelOperation,
  registrationScope,
  type ModelOperationFacts,
} from './model-operation.js';

const model = {
  id: 'Vendor/Exact',
  kind: 'chat',
  capabilities: { streaming: true, tools: true, reasoning: true },
  limits: { context_tokens: 8192, max_output_tokens: 1024 },
} satisfies ModelOperationFacts['model'];
const definition: ProviderDefinitionV1 = {
  schema_version: 1,
  id: 'example',
  name: 'Example',
  protocol: 'openai-chat',
  auth: { mode: 'bearer' },
  base_url: 'https://example.test/v1',
  routes: [
    {
      id: 'second',
      protocol: 'openai-chat',
      auth: { mode: 'bearer' },
      base_url: 'https://second.example.test/v1',
      compat: { output_field: 'max_tokens' },
    },
  ],
};
const catalog = { kind: 'metered', source: 'catalog', selectable: true, unit: 'USD' } as const;
const facts = {
  provider: definition.id,
  model,
  route: 'default',
  now: 1234,
  consumer: 'chat',
  installed: {
    consumer: 'chat',
    protocol: 'openai-chat',
    activation: 'existing',
    qualified: true,
    tools: true,
    vision: false,
    effortTiers: ['low', 'high'],
  },
  target: {
    kind: 'reviewed',
    declared: model,
    approved: true,
    profile: resolveProviderProfile(definition, 'default', model.id),
    enabled: true,
    requiresUpdate: false,
    effortTiers: ['high', 'max'],
  },
  prices: [catalog],
  requiresUsdRate: true,
  requiresStreaming: true,
  connection: 'connected',
} as const satisfies ModelOperationFacts;

describe('conditional model operation evidence (ADR-0210)', () => {
  it('uses an installed output bound only for chat and never invents a model limit', () => {
    const declared = { ...model, limits: { context_tokens: 4096 } };
    const partial = {
      ...facts,
      model: declared,
      target: { ...facts.target, declared },
      measurement: { inputTokens: 20, outputTokens: 10 },
    };
    expect(evaluateModelOperation(partial).reason).toBe('limits_required');
    const installed = { ...facts.installed, boundedChatOutput: true as const };
    const chat = evaluateModelOperation({ ...partial, installed });
    expect(chat.reasons).toEqual([]);
    expect(chat.fit).toBe('unknown');
    expect(chat.limits.output).toBeUndefined();
    const over = evaluateModelOperation({
      ...partial,
      installed,
      measurement: { inputTokens: 4096, outputTokens: 1 },
    });
    expect(over.reason).toBe('request_limit');
    for (const consumer of ['workflow', 'draft', 'reviewer', 'probe'] as const) {
      const other = evaluateModelOperation({
        ...partial,
        consumer,
        installed: { ...installed, consumer },
      });
      expect(other.reason).toBe('limits_required');
    }
  });

  it('selects an approved occurrence before checking the key, account or price', () => {
    for (const kind of ['unbound', 'bound', 'generated'] as const) {
      const selection = { kind, approvedCount: 2 };
      const ready = evaluateModelOperation({ ...facts, selection });
      const unavailable = evaluateModelOperation({
        ...facts,
        selection,
        connection: 'missing',
        prices: [],
        account: { coverage: 'inventory', manual: false, observed: undefined },
      });
      expect(ready.reason).toBe(
        kind === 'bound' ? undefined : kind === 'unbound' ? 'ambiguous' : 'unique_required',
      );
      expect(unavailable.reason).toBe(ready.reason ?? 'connect');
      expect(unavailable.reasons).toEqual(
        expect.arrayContaining(['connect', 'excluded', 'usd_rate_required']),
      );
      expect(unavailable.remedy).toBeTruthy();
    }
  });

  it('keeps native and named routes separate, including the official tool incompatibility', () => {
    const native = {
      ...facts,
      provider: 'openai',
      model: { ...model, id: 'gpt-6.1-terra', route: 'responses' },
      target: { kind: 'native', context: 4096, output: 256, destination: 'official' },
      selection: { kind: 'unbound', approvedCount: 2 },
    } as const;
    const text = evaluateModelOperation(native);
    expect(text).toMatchObject({
      reason: undefined,
      protocol: 'openai-chat',
      capabilities: { tools: false },
      limits: { context: 4096, authoritativeContext: 4096, output: 256 },
      fit: 'unmeasured',
    });
    expect(evaluateModelOperation({ ...native, requiresTools: true }).reason).toBe(
      'tools_required',
    );
    const custom = evaluateModelOperation({
      ...native,
      requiresTools: true,
      target: { ...native.target, destination: 'other' },
    });
    expect(custom.reason).toBeUndefined();
    expect(custom.limits.authoritativeContext).toBeUndefined();
    expect(
      evaluateModelOperation({
        ...native,
        installed: { ...facts.installed, protocol: 'openai-responses' },
      }).reason,
    ).toBe('unsupported');
  });

  it.each(['existing', 'comparing', 'suspended', 'activated'] as const)(
    'limits the official path to its activated consumer (%s)',
    (activation) => {
      const named = { ...model, route: 'responses' };
      const profile = resolveProviderProfile(
        {
          ...definition,
          routes: [
            {
              id: 'responses',
              protocol: 'openai-responses',
              base_url: definition.base_url,
              auth: definition.auth,
            },
          ],
        },
        'responses',
        model.id,
      );
      const request = {
        ...facts,
        provider: 'openai',
        model: named,
        route: 'responses',
        installed: { ...facts.installed, activation, protocol: 'openai-responses' },
        target: { ...facts.target, kind: 'official', declared: named, profile },
      } as const;
      expect(evaluateModelOperation(request).reason).toBe(
        activation === 'activated' ? undefined : 'unsupported',
      );
      expect(evaluateModelOperation({ ...request, consumer: 'worker' }).reason).toBe('unsupported');
      expect(
        evaluateModelOperation({
          ...request,
          installed: { ...request.installed, qualified: false },
        }).reason,
      ).toBe('unsupported');
    },
  );

  it('records a complete negative only for a covered ID and preserves manual declarations', () => {
    const account = { coverage: 'legacy-filtered', manual: false, observed: undefined } as const;
    expect(evaluateModelOperation({ ...facts, account }).reason).toBe('excluded');
    expect(
      evaluateModelOperation({ ...facts, account: { ...account, manual: true } }).reason,
    ).toBeUndefined();
    expect(
      evaluateModelOperation({ ...facts, account: { ...account, coverage: 'positive-only' } })
        .account,
    ).toBe('unknown');
    const added = { ...facts, target: { ...facts.target, declared: undefined } };
    expect(evaluateModelOperation({ ...added, account }).account).toBe('unknown');
    expect(
      evaluateModelOperation({ ...added, account: { ...account, coverage: 'inventory' } }).account,
    ).toBe('not-listed');
  });

  it('narrows declared capabilities with account negatives and never grants the opposite', () => {
    const result = evaluateModelOperation({
      ...facts,
      account: {
        manual: false,
        coverage: 'inventory',
        observed: {
          id: model.id,
          capabilities: { tools: false, streaming: false, reasoning: false, vision: true },
        },
      },
    });
    expect(result.reason).toBe('streaming_required');
    expect(result.capabilities).toMatchObject({
      tools: false,
      streaming: false,
      reasoning: false,
      vision: false,
    });
    expect(result.controls.effortTiers).toEqual([]);
  });

  it('intersects controls and limits while keeping context authority and positive observations separate', () => {
    const limited = {
      ...facts,
      installed: { ...facts.installed, tools: undefined },
      requiresTools: true,
      effort: 'low',
      account: {
        coverage: 'inventory',
        manual: false,
        observed: {
          id: model.id,
          capabilities: { tools: true },
          contextTokens: 2048,
          maxOutputTokens: 512,
        },
      },
      target: {
        ...facts.target,
        declared: { ...model, limits: { context_tokens: 4096, max_output_tokens: 256 } },
      },
    } as const;
    const result = evaluateModelOperation({
      ...limited,
      measurement: { inputTokens: 1792, outputTokens: 256 },
    });
    expect(result).toMatchObject({
      limits: {
        context: 2048,
        output: 256,
        declaredContext: 8192,
        authoritativeContext: undefined,
      },
      fit: 'within-declared-limits',
      controls: { effortTiers: ['high'] },
      capabilities: { tools: undefined },
      reasons: ['tools_required', 'effort_required'],
    });
    expect(
      evaluateModelOperation({ ...limited, measurement: { inputTokens: 1793, outputTokens: 256 } })
        .fit,
    ).toBe('exceeds');
    expect(
      evaluateModelOperation({ ...limited, measurement: { inputTokens: 1, outputTokens: 257 } })
        .fit,
    ).toBe('exceeds');
  });

  it('never claims a fit for malformed measurements or a custom endpoint using an official name', () => {
    const native = {
      ...facts,
      provider: 'openai',
      target: { kind: 'native', context: 4096, output: 256, destination: 'official' },
      measurement: { inputTokens: 3840, outputTokens: 256 },
    } as const;
    const official = evaluateModelOperation(native);
    expect(official.fit).toBe('fits');
    const custom = evaluateModelOperation({
      ...native,
      target: { ...native.target, destination: 'other' },
    });
    expect(compareModelDecisions(official, custom)).toEqual(['fit', 'limits']);
    for (const inputTokens of [NaN, -1, Infinity, 0.5, Number.MAX_SAFE_INTEGER]) {
      expect(
        evaluateModelOperation({ ...native, measurement: { inputTokens, outputTokens: 256 } }),
      ).toMatchObject({
        fit: 'invalid',
        reason: 'measurement_required',
      });
    }
  });

  it('compares the incumbent and proposed evidence without reusing chat support on another consumer', () => {
    const current = evaluateModelOperation(facts);
    const shadow = evaluateModelOperation({
      ...facts,
      installed: { ...facts.installed, activation: 'comparing' },
    });
    expect(compareModelDecisions(current, shadow)).toEqual([]);
    const alternate = evaluateModelOperation({
      ...facts,
      consumer: 'draft',
      installed: { ...facts.installed, protocol: 'openai-responses', tools: false },
      prices: [{ ...catalog, unit: 'credits', source: 'organization' }],
    });
    expect(compareModelDecisions(current, alternate)).toEqual([
      'protocol',
      'consumer',
      'reason',
      'reasons',
      'capabilities',
      'price',
    ]);
  });

  it('refuses at the earliest retirement and respects scoped permission', () => {
    const declared = { ...model, retires_at: new Date(facts.now).toISOString() };
    const input = { ...facts, target: { ...facts.target, declared }, permission: false };
    expect(evaluateModelOperation({ ...input, now: facts.now - 1 }).reason).toBe(
      'permission_required',
    );
    expect(evaluateModelOperation(input).reasons).toEqual(['retired', 'permission_required']);
  });

  it('keeps the applicable unit and source even when a lower priority rate could satisfy a cap', () => {
    const organization = { ...catalog, source: 'organization' } as const;
    const operator = { ...catalog, source: 'operator', unit: 'credits' } as const;
    for (const prices of [
      [catalog, operator, organization],
      [operator, organization, catalog],
    ]) {
      expect(evaluateModelOperation({ ...facts, prices })).toMatchObject({
        price: { source: 'operator', unit: 'credits' },
        reason: 'usd_rate_required',
      });
    }
    expect(evaluateModelOperation({ ...facts, prices: [catalog, organization] }).price.source).toBe(
      'organization',
    );
    expect(evaluateModelOperation({ ...facts, prices: [], requiresUsdRate: false })).toMatchObject({
      price: { known: false, kind: 'unpriced' },
      reason: undefined,
    });
    expect(
      evaluateModelOperation({
        ...facts,
        prices: [{ kind: 'unpriced', selectable: false }],
        requiresUsdRate: false,
      }).reason,
    ).toBe('price_required');
  });

  it('classifies the affected profiles of a V1 override without changing price or unrelated proofs', () => {
    const patched: ProviderDefinitionV1 = {
      ...definition,
      model_overrides: [{ model: model.id, compat: { output_field: 'max_completion_tokens' } }],
    };
    for (const route of ['default', 'second']) {
      for (const id of [model.id, model.id.toLowerCase()]) {
        const exact = { ...model, id, route };
        const evaluate = (source: ProviderDefinitionV1) =>
          evaluateModelOperation({
            ...facts,
            route,
            model: exact,
            target: {
              ...facts.target,
              declared: exact,
              profile: resolveProviderProfile(source, route, id),
            },
          });
        const current = evaluate(definition);
        const proposed = evaluate(patched);
        expect(compareModelDecisions(current, proposed)).toEqual(
          id === model.id ? ['controls'] : [],
        );
        expect(proposed.price).toEqual(current.price);
      }
    }
  });

  it('preserves registration origin across publication, withdrawal and offline reopen', () => {
    expect(registrationScope('operator', false, false)).toBe('local');
    expect(registrationScope('operator', true, true)).toBe('private-conflict');
    expect(registrationScope('operator', true, false)).toBe('private-conflict');
    expect(registrationScope('legacy', true, true)).toBe('review-origin');
    expect(registrationScope('catalog', false, false)).toBe('withdrawn');
    expect(registrationScope('catalog', true, true)).toBe('catalog');
  });
});
