import { resolveProviderProfile } from '@relavium/shared/provider-definition';
import { expect, it } from 'vitest';

import { bundledFeatures, bundledProviderSetup } from '../engine/signed-catalog/setup-proposals.js';
import { chatControls, needsInteractiveJson } from './catalog-chat-controls.js';
import { reviewedModelEffortTiers } from './route-adapter.js';

function fixture() {
  const id = 'glm-5.3';
  const provider = bundledProviderSetup('evren');
  const model = provider?.models?.find((entry) => entry.id === id);
  const facts = bundledFeatures('evren', 'default', id);
  const profile = provider && resolveProviderProfile(provider, 'default', id);
  if (!model || !facts || !profile) throw new Error('Missing EVREN fixture');
  return { model, profile, facts };
}

it('applies matching interactive evidence only, preserving explicit denials', () => {
  const { model, profile, facts } = fixture();
  expect(chatControls(model, profile, { ...facts, route: 'other' })).toEqual({ model, profile });
  expect(reviewedModelEffortTiers(model, profile, facts)).toContain('high');
  const denied = {
    ...facts,
    tools: 'unsupported' as const,
    reasoning: 'unsupported' as const,
    cache: 'unsupported' as const,
    streaming: false,
    vision: false,
    structuredOutput: false,
    audioInput: false,
  };
  expect(chatControls(model, profile, denied).model.capabilities).toMatchObject({
    tools: false,
    reasoning: false,
    streaming: false,
    vision: false,
    structured_output: false,
    prompt_cache: false,
    audio_input: false,
  });
  expect(reviewedModelEffortTiers(model, profile, denied)).toEqual([]);
  expect(
    reviewedModelEffortTiers({ ...model, capabilities: { reasoning: false } }, profile, facts),
  ).toEqual([]);
});

it('keeps previously declared JSON on an independently qualified Responses profile', () => {
  const provider = bundledProviderSetup('meta');
  const model = provider?.models?.find((entry) => entry.id === 'muse-spark-1.3');
  const profile = provider && model && resolveProviderProfile(provider, 'default', model.id);
  if (!model || !profile) throw new Error('Missing Meta fixture');
  expect(profile.protocol).toBe('openai-responses');
  expect(needsInteractiveJson(model, profile)).toBe(false);
  expect(needsInteractiveJson({ ...model, capabilities: {} }, profile)).toBe(true);
  expect(
    needsInteractiveJson(model, {
      ...profile,
      compat: { ...profile.compat, structured_output: 'omit' },
    }),
  ).toBe(true);
});
