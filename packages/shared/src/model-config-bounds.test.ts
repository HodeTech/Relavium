import { describe, expect, it } from 'vitest';
import { ChatConfigSchema, GlobalConfigSchema, ProjectConfigSchema } from './config.js';
import { SessionContextSchema } from './run-event.js';
import { MAX_MODEL_FALLBACKS } from './agent.js';

describe('model configuration and fallback destinations', () => {
  it.each([
    'vendor/model',
    'lab/chat v1',
    'x'.repeat(512),
    'é'.repeat(257),
    'model\nname',
    'model\u202E',
    '../model',
    '',
  ])('checks the exact model id at each config layer (%#)', (model) => {
    const valid = ['vendor/model', 'lab/chat v1', 'x'.repeat(512)].includes(model);
    expect(ChatConfigSchema.safeParse({ default_model: model }).success).toBe(valid);
    expect(GlobalConfigSchema.safeParse({ preferences: { default_model: model } }).success).toBe(
      valid,
    );
    expect(ProjectConfigSchema.safeParse({ defaults: { model } }).success).toBe(valid);
  });
  it('checks destination shape and length without dropping unknown fields', () => {
    const destination = { kind: 'native', provider: 'openai', endpointSha256: 'a'.repeat(64) };
    const accepts = (fallbackDestinations: unknown[]) =>
      SessionContextSchema.safeParse({
        workingDir: '.',
        fsScopeTier: 'project',
        fallbackDestinations,
      }).success;
    expect(accepts(Array.from({ length: MAX_MODEL_FALLBACKS }, () => destination))).toBe(true);
    expect(accepts(Array.from({ length: MAX_MODEL_FALLBACKS + 1 }, () => destination))).toBe(false);
    expect(accepts([{ ...destination, unknownBinding: 'unsupported' }])).toBe(false);
  });
});
