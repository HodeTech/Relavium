import { describe, expect, it } from 'vitest';

import {
  bundledProviderSetup,
  bundledToolQualification,
} from '../engine/signed-catalog/setup-proposals.js';
import { catalogModelTools } from './catalog-model-tools.js';

describe('catalog-backed tool qualification', () => {
  const published = bundledProviderSetup('evren');
  const exact = published?.models?.find(({ id }) => id === 'deepseek-v4.1-flash');
  if (published === undefined || exact === undefined) throw Error('Missing EVREN proof fixture.');
  const now = Date.parse('2026-12-07T00:00:00Z');
  const saved = { ...published, models: [{ ...exact, capabilities: { streaming: true } }] };
  const [declared] = saved.models;

  it.each(['deepseek-v4.1-flash', 'gemma-4-31b', 'qwen3.8-flash-next', 'qwen3-vl-30b'])(
    'qualifies %s without a new connection revision',
    (id) => {
      const current = published.models?.find((model) => model.id === id);
      if (current === undefined) throw Error('Missing published model.');
      const oldDeclaration = { ...current, capabilities: { streaming: true } };
      const olderDefinition = { ...published, models: [oldDeclaration] };
      const proof = bundledToolQualification(`evren/default/${id}`);
      expect(proof).toBe(true);
      expect(
        catalogModelTools(
          olderDefinition,
          published,
          oldDeclaration,
          current,
          'default',
          now,
          proof,
        ),
      ).toBe(true);
    },
  );

  it('requires exact round-trip evidence to enable an unqualified saved route', () => {
    expect(bundledToolQualification('evren/default/deepseek-v4.1-flash')).toBe(true);
    expect(bundledToolQualification('evren/default/glm-5.3')).toBe(false);
    expect(
      catalogModelTools(saved, published, declared, exact, 'default', now, false),
    ).toBeUndefined();
    expect(
      catalogModelTools(saved, published, exact, exact, 'default', now, false),
    ).toBeUndefined();
  });

  it('distinguishes missing evidence from an explicit negative', () => {
    expect(
      catalogModelTools(saved, published, declared, declared, 'default', now, true),
    ).toBeUndefined();
    const denied = { ...exact, capabilities: { streaming: true, tools: false } };
    expect(catalogModelTools(saved, published, declared, denied, 'default', now, true)).toBe(false);
    expect(catalogModelTools(saved, published, denied, exact, 'default', now, true)).toBe(false);
  });

  it('requires the same wire profile, recipient, and exact deployment', () => {
    const differentWire = { ...saved, model_overrides: [] };
    const differentRecipient = { ...saved, base_url: 'https://example.com/v1' };
    expect(
      catalogModelTools(differentWire, published, declared, exact, 'default', now, true),
    ).toBeUndefined();
    expect(
      catalogModelTools(differentRecipient, published, declared, exact, 'default', now, true),
    ).toBeUndefined();
    expect(
      catalogModelTools(
        saved,
        published,
        declared,
        { ...exact, id: 'other' },
        'default',
        now,
        true,
      ),
    ).toBeUndefined();
  });
});
