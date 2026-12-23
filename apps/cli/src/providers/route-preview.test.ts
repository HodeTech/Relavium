import { ProviderDefinitionV1Schema } from '@relavium/shared/provider-definition';
import { displayWidth } from '../render/tui/viewport.js';
import { describe, expect, it } from 'vitest';

import { prepareProviderRouteReview, previewProviderRoute } from './route-preview.js';
import { routeReviewPages } from './route-review-pages.js';

const declared = {
  schema_version: 1,
  id: 'example-ai',
  name: 'Example AI',
  protocol: 'openai-chat',
  base_url: 'HTTPS://BÜCHER.EXAMPLE:443/v1/',
  auth: { mode: 'bearer' },
  routes: [
    {
      id: 'local',
      protocol: 'openai-chat',
      base_url: 'http://[::1]:11434/v1/',
      auth: { mode: 'none' },
    },
  ],
};

describe('portable provider route preview', () => {
  it('gives equivalent spellings the same expected deployment fingerprint', () => {
    const recipe = ProviderDefinitionV1Schema.parse(declared);
    const equivalent = ProviderDefinitionV1Schema.parse({
      ...declared,
      base_url: 'https://xn--bcher-kva.example/v1',
    });
    expect(previewProviderRoute(recipe)).toEqual({
      route: 'default',
      routeKey: '620eeca69d237a460eaf14208bafa53540980697be32e399055d2d3a90098044',
      protocol: 'openai-chat',
    });
    expect(previewProviderRoute(recipe)).toEqual(previewProviderRoute(equivalent));
  });

  it('fingerprints a named loopback route by its exact port and auth mode', () => {
    const recipe = ProviderDefinitionV1Schema.parse(declared);
    expect(previewProviderRoute(recipe, 'local')).toEqual({
      route: 'local',
      routeKey: '912429c924fc50caf5a33211c7875c6c32467e0240b821e5b8a526135627e76f',
      protocol: 'openai-chat',
    });
    expect(previewProviderRoute(recipe, 'absent')).toBeUndefined();
  });

  it.each([
    { base_url: 'https://xn--bcher-kva.example:8443/v1' },
    { base_url: 'https://xn--bcher-kva.example/v2' },
    { auth: { mode: 'api-key' } },
    { protocol: 'openai-responses' },
    { id: 'another-ai' },
  ])('changes the fingerprint when a deployment field changes', (variation) => {
    const basis = ProviderDefinitionV1Schema.parse(declared);
    const changed = ProviderDefinitionV1Schema.parse({ ...declared, ...variation });
    expect(previewProviderRoute(changed)?.routeKey).not.toBe(previewProviderRoute(basis)?.routeKey);
  });

  it('keeps the origin and all of a long API path readable at 80×24', () => {
    const apiPath = `/v1/${'catalog-'.repeat(230)}`;
    const definition = ProviderDefinitionV1Schema.parse({
      ...declared,
      base_url: 'https://api.example.com' + apiPath,
    });
    const review = prepareProviderRouteReview(definition, 'default');
    if (review === undefined) throw new Error('Expected a reviewed route.');
    const pages = routeReviewPages('example-ai', review, 80, 24);
    if (pages === undefined) throw new Error('Expected a paginated review.');
    expect(pages.length).toBeGreaterThan(1);
    let reviewedPath = '';
    for (const page of pages) {
      const lines = page.trimEnd().split('\n');
      expect(lines).toContain('Origin https://api.example.com:443');
      expect(lines.length).toBeLessThanOrEqual(15);
      expect(lines.every((line) => line.length < 80)).toBe(true);
      const marker = lines.findIndex((line) => line.startsWith('API path review'));
      expect(marker).toBeGreaterThanOrEqual(0);
      reviewedPath += lines.slice(marker + 1).join('');
    }
    expect(reviewedPath).toBe('API path ' + apiPath);
  });
});

it('keeps operator metadata within the terminal in display cells', () => {
  const review = prepareProviderRouteReview(ProviderDefinitionV1Schema.parse(declared), 'default');
  if (!review) throw new Error('Missing review');
  const name = '界👨‍💻é'.repeat(24);
  const pages = routeReviewPages('example-ai', { ...review, metadata: [name] }, 80, 24);
  expect(pages?.join('').replaceAll('\n', '')).toContain(name);
  expect(pages?.every((page) => page.split('\n').every((line) => displayWidth(line) < 80))).toBe(
    true,
  );
});
