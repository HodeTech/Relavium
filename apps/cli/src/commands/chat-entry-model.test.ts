import { describe, expect, it, vi } from 'vitest';
import { KNOWN_PROVIDERS } from '../engine/providers.js';
import {
  entryModelCandidates,
  entryProvider,
  modelMembership,
  resolveEntryModel,
} from './chat-entry-model.js';

const live = (provider: string) => ({
  modelId: 'locally-listed',
  provider,
  source: 'live',
  visible: true,
  tokenRatesStated: false,
});

describe('chat entry model selection', () => {
  it('retains provider-qualified cached models and filters hidden or unknown providers', () => {
    expect(
      modelMembership('LOCALLY-LISTED', [
        live('openai'),
        live('anthropic'),
        live('unknown-endpoint'),
        { ...live('gemini'), visible: false },
      ]),
    ).toEqual([
      { modelId: 'locally-listed', provider: 'anthropic' },
      { modelId: 'locally-listed', provider: 'openai' },
    ]);
  });

  it('checks ambiguous providers by availability without reading key values', () => {
    const candidates = modelMembership('locally-listed', [live('anthropic'), live('openai')]);
    const keyFor = vi.fn(() => 'unused-secret');
    const resolveProvider = () => undefined;
    expect(
      resolveEntryModel(candidates, {
        keyFor,
        resolveProvider,
        hasKey: (provider) => provider === 'openai',
      }),
    ).toMatchObject({ provider: 'openai' });
    expect(() =>
      resolveEntryModel(candidates, {
        keyFor,
        resolveProvider,
        hasKey: () => true,
      }),
    ).toThrow('more than one provider');
    expect(() =>
      resolveEntryModel(candidates, {
        keyFor,
        resolveProvider,
        hasKey: () => false,
      }),
    ).toThrow('no provider with a usable key');
    expect(keyFor).not.toHaveBeenCalled();
  });

  it('uses the known starter for a provider-only choice', () => {
    expect(entryModelCandidates({ provider: 'openai' }, '/unused', undefined)).toEqual([
      { provider: 'openai', modelId: KNOWN_PROVIDERS.openai.starterModel },
    ]);
    expect(() => entryProvider('private-user-value')).toThrow('unknown provider');
    expect(() => entryProvider('  ')).toThrow('--provider needs a provider id');
  });
});
