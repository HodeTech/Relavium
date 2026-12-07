import type { ProviderDefinitionV1 } from '@relavium/shared/provider-definition';

// Exact setup fields reviewed in relavium-catalog 152df93806b26156c8164fe3fe685bfba947ae7b.
// curation/providers/evren.toml SHA-256 6032eba40a512f73f3b925066fa9e04ddb08d54de2c1c19ffb51a17572de42da.
const evren: ProviderDefinitionV1 = {
  schema_version: 1,
  id: 'evren',
  name: 'EVREN',
  protocol: 'openai-chat',
  base_url: 'https://evren-llmapi.ssyz.org.tr/v1',
  auth: { mode: 'bearer' },
  links: { docs: 'https://evren.ssyz.org.tr/llm/models' },
  discovery: { enabled: true, shape: 'openai-data' },
  billing: { class: 'credits' },
};

/** Before signed rollout, a pinned wizard template can stage a normal operator draft. */
export function bundledProviderSetup(id: string): ProviderDefinitionV1 | undefined {
  return id === evren.id ? evren : undefined;
}
