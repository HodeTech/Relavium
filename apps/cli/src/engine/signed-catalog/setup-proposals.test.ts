import { expect, it } from 'vitest';
import { bundledFeatures, describeFeatures, describePrices } from './setup-proposals.js';

function shown(provider: string, model: string) {
  const facts = bundledFeatures(provider, 'default', model);
  if (!facts) throw new Error('Missing packaged pricing fixture');
  return describePrices(facts).join('\n');
}

it('distinguishes calendar dates and precise expiry instants on published rates', () => {
  const gemini = shown('gemini', 'gemini-3.8-flash');
  expect(gemini).toMatch(/Ends on 2026-12-31[\s\S]*Starts on 2027-01-01/u);
  expect(shown('tencent-tokenhub', 'hy4')).toContain('Effective until 2026-12-31T16:00:00Z');
});

it('discloses incomplete public rates even if no public tier remains', () => {
  expect(shown('deepinfra', 'openai/gpt-oss-120b')).toContain('Partial public pricing');
  expect(shown('deepinfra', 'google/gemma-4-31B-it')).toMatch(
    /Partial public pricing[\s\S]*Evidence /u,
  );
});

it('separates provider media from the interactive composer and shows aliases and public price conditions', () => {
  const row = bundledFeatures('meta', 'default', 'muse-spark-1.3');
  if (!row) throw new Error('Missing provider features');
  const lines = describeFeatures({ ...row, effortAliases: { max: 'xhigh' } });
  expect(lines).toContain('Provider input text, image, video, audio · Output text / JSON');
  expect(lines).toContain('Interactive chat input · Text only');
  expect(lines).toContain('Provider mapping max maps to xhigh');
  expect(describePrices({ ...row, pricingIncomplete: false, prices: [] })).toEqual([
    'No public price recorded · Check the provider for charges.',
  ]);
  const prices = describePrices({
    ...row,
    prices: [
      {
        scope: 'Input',
        route: 'default',
        unit: 'USD',
        evidence_ref: 'example',
        min_input_tokens: '20',
        max_input_tokens: '30',
        observation_only: true,
        rates: [
          {
            meter: 'input_tokens',
            amount: '2',
            per: '1000000',
            condition: 'cached',
            quantity_unit: 'tokens',
          },
        ],
      },
    ],
  });
  expect(prices).toContain('Input · from 20 through 30 input tokens');
  expect(prices).toContain('Observation only · Evidence example');
  expect(prices).toContain('input tokens (cached) · 2 USD per 1M tokens');
});
