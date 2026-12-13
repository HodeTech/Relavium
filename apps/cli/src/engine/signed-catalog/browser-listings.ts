import { CATALOG_DIRECTORY_SEED } from './directory-seed.js';

// Reviewed public additions in relavium-catalog 99a7e23, projection
// e5ac08609a5778cb992d08a930345d37e32664dd0cd56ab1f96dbd3948330ded.
// Keep display metadata outside ProviderDefinitionV1 and all route registries.
export const browserListings = [
  {
    provider: 'amazon-bedrock',
    route: 'responses',
    model: 'global.openai.gpt-6.3-astra',
    contextTokens: 1_050_000,
    maxOutputTokens: 130_000,
  },
  {
    provider: 'amazon-bedrock',
    route: 'responses',
    model: 'us.openai.gpt-6.3-astra',
    contextTokens: 1_050_000,
    maxOutputTokens: 130_000,
  },
  {
    provider: 'openai',
    route: 'responses',
    model: 'gpt-6.3-astra',
    contextTokens: 1_050_000,
    maxOutputTokens: 128_000,
  },
  {
    provider: 'openrouter',
    route: 'default',
    model: 'openai/gpt-6.3-astra',
    contextTokens: 1_050_000,
    maxOutputTokens: 128_000,
  },
] as const;

export const browserDirectory = CATALOG_DIRECTORY_SEED.map((row) => {
  const added = browserListings.filter((item) => item.provider === row.id).length;
  return {
    ...row,
    modelCount: row.modelCount + added,
    publishedModels: row.publishedModels + added,
  };
});
