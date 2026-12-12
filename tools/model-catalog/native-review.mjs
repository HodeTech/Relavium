// Review data only. Never include a second price source in the wire validator.
import { CATALOG_SNAPSHOT } from '../../packages/llm/src/catalog/snapshot.ts';
import { nativeProtocols } from '../../packages/shared/dist/model-selection.js';
import {
  KNOWN_PROVIDERS,
  KNOWN_PROVIDER_IDS,
  NATIVE_WIRE,
} from '../../apps/cli/src/engine/native-provider-metadata.ts';

const providers = KNOWN_PROVIDER_IDS.map((id) => {
  const { baseUrl, starterModel } = KNOWN_PROVIDERS[id];
  const { auth, path } = NATIVE_WIRE[id];
  return {
    id,
    starterModel,
    protocol: nativeProtocols[id],
    baseUrl: baseUrl.replace(/\/$/u, '') + path,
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
