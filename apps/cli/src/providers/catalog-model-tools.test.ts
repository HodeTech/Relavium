import { describe, expect, it } from 'vitest';

import { bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { catalogModelTools } from './catalog-model-tools.js';

describe('catalog-backed tool qualification', () => {
  const published = bundledProviderSetup('evren');
  const exact = published?.models?.find(({ id }) => id === 'deepseek-v4.1-flash');
  if (published === undefined || exact === undefined) throw Error('Missing EVREN proof fixture.');
  const now = Date.parse('2026-12-07T00:00:00Z');
  const saved = { ...published, models: [{ ...exact, capabilities: { streaming: true } }] };
  const [declared] = saved.models;

  it('qualifies tools without a new connection revision', () => {
    expect(catalogModelTools(saved, published, declared, exact, 'default', now)).toBe(true);
  });

  it('distinguishes missing evidence from an explicit negative', () => {
    expect(catalogModelTools(saved, published, declared, declared, 'default', now)).toBeUndefined();
    const denied = { ...exact, capabilities: { streaming: true, tools: false } };
    expect(catalogModelTools(saved, published, declared, denied, 'default', now)).toBe(false);
    expect(catalogModelTools(saved, published, denied, exact, 'default', now)).toBe(false);
  });

  it('requires the same wire profile, recipient, and exact deployment', () => {
    const differentWire = { ...saved, model_overrides: [] };
    const differentRecipient = { ...saved, base_url: 'https://example.com/v1' };
    expect(
      catalogModelTools(differentWire, published, declared, exact, 'default', now),
    ).toBeUndefined();
    expect(
      catalogModelTools(differentRecipient, published, declared, exact, 'default', now),
    ).toBeUndefined();
    expect(
      catalogModelTools(saved, published, declared, { ...exact, id: 'other' }, 'default', now),
    ).toBeUndefined();
  });
});
