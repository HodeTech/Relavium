import { describe, expect, it } from 'vitest';
import { ProviderSchema } from './agent.js';

import {
  accountModelListing,
  CustomProviderIdentitySchema,
  ProviderDefinitionV1Schema,
  ProviderIdentitySchema,
  QualifiedModelReferenceSchema,
  providerDefinitionV1JsonSchema,
  resolveProviderProfile,
} from './provider-definition.js';

const definition = {
  schema_version: 1,
  id: 'example-ai',
  name: 'Example AI',
  protocol: 'openai-chat',
  base_url: 'https://api.example.com/v1',
  auth: { mode: 'bearer' },
  models: [{ id: 'Team/Model-1' }, { id: 'Team/model-1' }],
};

describe('portable provider definitions v1 (ADR-0186)', () => {
  it('keeps minute precision without admitting compact provider offsets', () => {
    const at = (retires_at: string) =>
      ProviderDefinitionV1Schema.safeParse({
        ...definition,
        models: [{ id: 'Team/Model-1', retires_at }],
      }).success;
    expect(at('2026-12-31T21:00Z')).toBe(true);
    expect(at('2026-12-31T21:00+0300')).toBe(false);
  });

  it('shares exact account coverage across presentation and spending decisions', () => {
    const model = 'Team/Model';
    const row = { id: model, capabilities: {} };
    expect(accountModelListing(model, 'default', 'inventory', undefined, undefined)).toBe(
      'not-listed',
    );
    expect(accountModelListing(model, 'default', 'positive-only', undefined, row)).toBe('unknown');
    expect(accountModelListing(model, 'default', 'legacy-filtered', undefined, row)).toBe(
      'not-listed',
    );
    expect(accountModelListing(model, 'responses', 'legacy-filtered', undefined, row)).toBe(
      'unknown',
    );
    expect(
      accountModelListing(model, 'responses', 'legacy-filtered', undefined, {
        ...row,
        route: 'responses',
      }),
    ).toBe('not-listed');
    expect(
      accountModelListing(model, 'default', 'inventory', { ...row, id: model.toLowerCase() }, row),
    ).toBe('unknown');
    expect(accountModelListing(model, 'responses', 'positive-only', row, undefined)).toBe('listed');
  });
  it('preserves the model spelling and separates built-in identity from custom registration', () => {
    expect(ProviderDefinitionV1Schema.parse(definition)).toEqual(definition);
    expect(
      QualifiedModelReferenceSchema.parse({ provider: 'retired-ai', model: 'X/model-1' }),
    ).toEqual({ provider: 'retired-ai', model: 'X/model-1' });
    expect(ProviderIdentitySchema.parse('openai')).toBe('openai');
    expect(CustomProviderIdentitySchema.safeParse('openai').success).toBe(false);
    expect(CustomProviderIdentitySchema.safeParse('mcp-service').success).toBe(false);
  });

  it('validates the destination and disallows remote keyless declarations and inline credentials', () => {
    expect(
      ProviderDefinitionV1Schema.safeParse({
        ...definition,
        base_url: 'http://127.0.0.1:11434/v1',
        auth: { mode: 'none' },
      }).success,
    ).toBe(true);
    for (const invalid of [
      { auth: { mode: 'none' } },
      { auth: { mode: 'bearer', token: 'fixture-only' } },
      { base_url: 'https://api.example.com/v1?token=fixture-only' },
      { base_url: 'http://api.example.com/v1' },
      { discovery: { path: 'https://example.com/models' } },
    ])
      expect(ProviderDefinitionV1Schema.safeParse({ ...definition, ...invalid }).success).toBe(
        false,
      );
  });

  it('limits an on-device declaration to the exact deployment on a keyless loopback route', () => {
    const local = {
      id: 'local',
      protocol: 'openai-chat',
      auth: { mode: 'none' },
      base_url: 'http://127.0.0.1:11434/v1',
    };
    const model = { id: 'Team/Model', route: 'local', local_execution: true };
    const authored = { ...definition, routes: [local], models: [model, { id: model.id }] };
    expect(ProviderDefinitionV1Schema.parse(authored).models).toEqual(authored.models);
    expect(
      ProviderDefinitionV1Schema.safeParse({
        ...authored,
        models: [{ ...model, route: 'default' }],
      }).success,
    ).toBe(false);
    expect(
      ProviderDefinitionV1Schema.safeParse({
        ...authored,
        routes: [{ ...local, auth: { mode: 'bearer' } }],
      }).success,
    ).toBe(false);
  });

  it('checks authored URL syntax before URL parsing and keeps the accepted spelling', () => {
    const authored = 'https://API.example.com:443/v1/';
    expect(ProviderDefinitionV1Schema.parse({ ...definition, base_url: authored }).base_url).toBe(
      authored,
    );
    const route = (base_url: string) =>
      ProviderDefinitionV1Schema.safeParse({ ...definition, base_url, auth: { mode: 'none' } });
    expect(route('http://127.0.0.1:11434/v1').success).toBe(true);
    expect(route('http://127.1:11434/v1').success).toBe(false);
    for (const base_url of [
      'https://api.example.com/a/../v1',
      'https://api.example.com/a/%2e%2e/v1',
      'https://api.example.com/a\\v1',
      'https://api.example.com/\tv1',
    ]) {
      expect(ProviderDefinitionV1Schema.safeParse({ ...definition, base_url }).success).toBe(false);
    }
    for (const docs of [
      'https://docs.example.com/signup?invite=test',
      'https://docs.example.com/signup#test',
      'https://１２７。０。０。１/signup',
    ]) {
      expect(ProviderDefinitionV1Schema.safeParse({ ...definition, links: { docs } }).success).toBe(
        false,
      );
    }
  });

  it('rejects over-limit arrays before validating their individual entries', () => {
    const probe = ProviderDefinitionV1Schema.safeParse({
      ...definition,
      models: Array.from({ length: 501 }, () => ({})),
      routes: Array.from({ length: 16 }, () => ({})),
    });
    if (probe.success) throw new Error('Expected bounds violations.');
    expect(probe.error.issues.map(({ path }) => path).sort()).toEqual([['models'], ['routes']]);
    expect(
      ProviderDefinitionV1Schema.safeParse({ ...definition, billing: { description: 'Example' } })
        .success,
    ).toBe(true);
  });

  it('checks native compatibility field values on default, named and model-scoped profiles', () => {
    const probe = ProviderDefinitionV1Schema.safeParse({
      ...definition,
      compat: { usage_layout: 'anthropic' },
      routes: [
        {
          id: 'responses',
          protocol: 'openai-responses',
          base_url: definition.base_url,
          auth: definition.auth,
          compat: { error_profile: 'evren' },
        },
      ],
      models: [{ id: 'Team/Model-1', route: 'responses' }],
      model_overrides: [
        { model: 'Team/Model-1', compat: { reasoning_control: 'gemini-thinking' } },
      ],
    });
    if (probe.success) throw new Error('Expected incompatible profile settings.');
    expect(probe.error.issues.map(({ path }) => path)).toEqual([
      ['compat', 'usage_layout'],
      ['routes', 0, 'compat', 'error_profile'],
      ['model_overrides', 0, 'compat', 'reasoning_control'],
    ]);
  });

  it('applies preset, provider, route and exact model compatibility in order', () => {
    const parsed = ProviderDefinitionV1Schema.parse({
      ...definition,
      preset: 'openai-official-chat-v1',
      compat: { system_role: 'developer', parallel_tools: 'omit' },
      routes: [
        {
          id: 'secondary',
          protocol: 'openai-chat',
          base_url: 'https://secondary.example.com/v1',
          auth: { mode: 'bearer' },
          compat: { system_role: 'system', stream_usage: 'omit' },
        },
        {
          id: 'responses',
          protocol: 'openai-responses',
          base_url: 'https://other.example.com/v1',
          auth: { mode: 'api-key' },
        },
      ],
      model_overrides: [{ model: 'Team/Model-1', compat: { output_field: 'max_tokens' } }],
    });
    expect(resolveProviderProfile(parsed, 'default', 'Team/model-1')).toMatchObject({
      compat: {
        system_role: 'developer',
        output_field: 'max_completion_tokens',
        parallel_tools: 'omit',
      },
    });
    const named = resolveProviderProfile(parsed, 'secondary', 'Team/Model-1');
    expect(named).toMatchObject({
      route: 'secondary',
      preset: 'openai-official-chat-v1',
      compat: { system_role: 'system', output_field: 'max_tokens', stream_usage: 'omit' },
    });
    expect(Object.isFrozen(named)).toBe(true);
    expect(Object.isFrozen(named?.compat)).toBe(true);
    // A discovered model can have a provider-local override that is incompatible
    // with the selected protocol. Reject the merged result before wire preparation.
    expect(resolveProviderProfile(parsed, 'responses', 'Team/Model-1')).toBeUndefined();
    const responses = resolveProviderProfile(parsed, 'responses', 'Team/model-1');
    expect(responses).toMatchObject({
      preset: 'openai-responses-stateless-v1',
      compat: { usage_layout: 'responses', parallel_tools: 'boolean' },
    });
    expect(responses?.compat).not.toHaveProperty('system_role');
    expect(resolveProviderProfile(parsed, 'missing')).toBeUndefined();
    expect(resolveProviderProfile(parsed, 'default', 'Team/../Model-1')).toBeUndefined();
  });

  it('preserves an identical opaque model ID on distinct routes', () => {
    const overlay = {
      ...definition,
      routes: [
        {
          id: 'other-region',
          protocol: 'openai-chat',
          base_url: 'https://another.example.com/v1',
          auth: definition.auth,
        },
      ],
      models: [{ id: 'Team/Model-1' }, { id: 'Team/Model-1', route: 'other-region' }],
    };
    expect(ProviderDefinitionV1Schema.parse(overlay)).toEqual(overlay);
  });

  it('refuses ambiguous route, model and alias declarations with field-specific issues', () => {
    const result = ProviderDefinitionV1Schema.safeParse({
      ...definition,
      routes: [
        {
          id: 'default',
          protocol: 'openai-chat',
          base_url: definition.base_url,
          auth: definition.auth,
        },
      ],
      models: [
        { id: 'X/a', alias: 'X/b', route: 'missing' },
        { id: 'X/b', limits: { context_tokens: 8, max_output_tokens: 9 } },
        { id: 'X/b' },
      ],
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        ['routes', 0, 'id'],
        ['models', 0, 'route'],
        ['models', 0, 'alias'],
        ['models', 1, 'limits', 'max_output_tokens'],
        ['models', 2, 'id'],
      ]),
    );
  });

  it('exports the versioned structural schema from the same decoder', () => {
    const schema = providerDefinitionV1JsonSchema();
    expect(schema).toMatchObject({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      additionalProperties: false,
      properties: { schema_version: { const: 1 } },
    });
    expect(schema.required).toEqual([
      'schema_version',
      'id',
      'name',
      'protocol',
      'base_url',
      'auth',
    ]);
  });
});

it.each([
  ['0x', true],
  ['openai', true],
  ['a'.repeat(32), true],
  ['a'.repeat(33), false],
  ['-ab', false],
  ['a', false],
  ['Mixed', false],
  ['host-abc', false],
  ['mcp', false],
  ['com3', false],
] as const)('checks the same authored and portable provider identity for %s', (id, valid) => {
  for (const schema of [ProviderSchema, ProviderIdentitySchema]) {
    expect(schema.safeParse(id).success).toBe(valid);
  }
});
