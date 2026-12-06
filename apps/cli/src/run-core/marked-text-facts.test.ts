import { describe, expect, it, vi } from 'vitest';
import { createProviderResolver } from '../engine/providers.js';
import { verifiedOfficialTextRoute } from './marked-text-facts.js';

describe('positive text route facts', () => {
  it('records an official exact route from local metadata without reading credentials', () => {
    const resolver = createProviderResolver({});
    const keyFor = vi.fn(() => {
      throw new Error('No credentials needed.');
    });
    const route = verifiedOfficialTextRoute(
      { ...resolver, keyFor },
      'anthropic',
      'claude-sonnet-4-6',
    );
    expect(route?.provider).toBe('anthropic');
    expect(route?.model).toBe('claude-sonnet-4-6');
    expect(route?.endpointKind).toBe('official');
    expect(route?.endpointIdentity).toMatch(/^[a-f0-9]{64}$/u);
    expect(keyFor).not.toHaveBeenCalled();
  });
  it('binds the official API path and accepts an equivalent trailing slash', () => {
    const resolver = createProviderResolver({});
    const expectedRoute = verifiedOfficialTextRoute(resolver, 'openai', 'gpt-5.4');
    expect(expectedRoute).toBeDefined();
    const make = (baseUrl: string) =>
      createProviderResolver({}, undefined, {
        providerStore: {
          list: () => [
            {
              id: 'id-openai',
              name: 'openai',
              displayName: 'OpenAI',
              baseUrl,
              defaultHeaders: {},
              isActive: true,
              createdAt: '2026-01-01T00:00:00Z',
              updatedAt: '2026-01-01T00:00:00Z',
            },
          ],
        },
      });
    expect(
      verifiedOfficialTextRoute(make('https://api.openai.com/v1/'), 'openai', 'gpt-5.4'),
    ).toEqual(expectedRoute);
    expect(
      verifiedOfficialTextRoute(make('https://api.openai.com/another-api'), 'openai', 'gpt-5.4'),
    ).toBeUndefined();
  });

  it('refuses unknown, wrong-provider, unverified and custom endpoint routes', () => {
    const resolver = createProviderResolver({});
    expect(verifiedOfficialTextRoute(resolver, 'anthropic', 'unknown-model')).toBeUndefined();
    expect(verifiedOfficialTextRoute(resolver, 'openai', 'claude-sonnet-4-6')).toBeUndefined();
    expect(
      verifiedOfficialTextRoute(
        {
          resolveProvider: resolver.resolveProvider,
          keyFor: resolver.keyFor,
        },
        'anthropic',
        'claude-sonnet-4-6',
      ),
    ).toBeUndefined();
    expect(
      verifiedOfficialTextRoute(
        {
          ...resolver,
          endpointKind: () => 'custom',
        },
        'anthropic',
        'claude-sonnet-4-6',
      ),
    ).toBeUndefined();
    expect(
      verifiedOfficialTextRoute(
        {
          ...resolver,
          endpointContext: () => 'Official endpoint: https://example.test',
        },
        'anthropic',
        'claude-sonnet-4-6',
      ),
    ).toBeUndefined();
  });
});
