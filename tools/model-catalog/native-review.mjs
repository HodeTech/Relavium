// Review data only. Never include a second price source in the wire validator.
import { CATALOG_SNAPSHOT } from '../../packages/llm/src/catalog/snapshot.ts';
import { nativeProtocols } from '../../packages/shared/dist/model-selection.js';
import {
  resolveProviderProfile,
  ProviderDefinitionV1Schema,
} from '../../packages/shared/dist/provider-definition.js';
import {
  KNOWN_PROVIDERS,
  KNOWN_PROVIDER_IDS,
  NATIVE_WIRE,
} from '../../apps/cli/src/engine/native-provider-metadata.ts';

// The two Chat Completions adapters use distinct official profiles.
// Always resolve the settings with the same reader as the candidate.
// Reflect the native request builders where they go beyond the portable
// preset. Keep the transport comparison distinct from per-model support.
const nativeProfiles = {
  openai: { preset: 'openai-official-chat-v1' },
  // adapters/openai.ts requests usage for both official Chat adapters.
  deepseek: { preset: 'deepseek-chat-v1', compat: { stream_usage: 'include_usage' } },
  // adapters/anthropic.ts maps JSON output and explicit cache directives.
  anthropic: {
    preset: 'anthropic-messages-v1',
    compat: { structured_output: 'json_schema', prompt_cache: 'native_hint' },
  },
  gemini: { preset: 'gemini-v1' },
};

const providers = KNOWN_PROVIDER_IDS.map((id) => {
  const { baseUrl, starterModel } = KNOWN_PROVIDERS[id];
  const { auth, path } = NATIVE_WIRE[id];
  const definition = ProviderDefinitionV1Schema.parse({
    schema_version: 1,
    id,
    name: KNOWN_PROVIDERS[id].displayName,
    protocol: nativeProtocols[id],
    base_url: baseUrl.replace(/\/$/u, '') + path,
    auth: { mode: auth },
    ...nativeProfiles[id],
  });
  const profile = resolveProviderProfile(definition, 'default');
  if (profile === undefined || !Object.hasOwn(nativeProfiles, id))
    throw new Error('Missing native profile for ' + id);
  return {
    id,
    starterModel,
    protocol: profile.protocol,
    profile: { preset: profile.preset, compat: profile.compat },
    baseUrl: definition.base_url,
    auth,
  };
});

const models = Object.values(CATALOG_SNAPSHOT).map((model) => ({
  provider: model.provider,
  model: model.modelId,
  limits: {
    context_tokens: model.contextWindowTokens,
    max_output_tokens: model.maxOutputTokens,
  },
  reasoning: model.reasoning,
  requestCapabilities: model.requestCapabilities,
  microcentsPerMillionTokens: {
    input_tokens: model.inputPerMtokMicrocents,
    output_tokens: model.outputPerMtokMicrocents,
    cache_read_tokens: model.cachedInputPerMtokMicrocents,
    cache_write_tokens: model.cacheWritePerMtokMicrocents,
  },
  contextTiers: model.contextTiers ?? [],
}));

export const nativeReview = { version: 1, providers, models };
