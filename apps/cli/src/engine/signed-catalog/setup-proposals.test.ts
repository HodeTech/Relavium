import { expect, it } from 'vitest';
import { bundledFeatures, describePrices } from './setup-proposals.js';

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
