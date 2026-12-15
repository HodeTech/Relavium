import type {
  EffectiveProviderProfile,
  ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import type { CatalogFeatures } from '../engine/signed-catalog/setup-proposals.js';

type Model = NonNullable<ProviderDefinitionV1['models']>[number];

/** The caller has matched the installed deployment and its exact reviewed route.
 * Never write these interactive defaults into the saved profile or a probe. */
export function chatControls(
  model: Model,
  profile: EffectiveProviderProfile,
  facts?: CatalogFeatures,
) {
  if (!facts || model.id !== facts.id || (model.route ?? 'default') !== facts.route)
    return { model, profile };
  const evren =
    facts.provider === 'evren' &&
    profile.protocol === 'openai-chat' &&
    profile.compat.usage_layout === 'evren';
  const automatic = facts.cache === 'automatic' || facts.cache === 'automatic_and_explicit';
  const caps = model.capabilities;
  const chat = profile.protocol === 'openai-chat';
  const compatible = ['subq', 'deepinfra', 'fireworks-ai', 'togetherai', 'openrouter'].includes(
    facts.provider,
  );
  // Only use the Chat Completions field for documented routes. Some Bedrock
  // model cards instead describe controls for Converse or Messages.
  const effortRoute =
    compatible ||
    ['zai', 'nvidia', 'tencent-tokenhub'].includes(facts.provider) ||
    (facts.provider === 'alibaba' && facts.id === 'qwen4-max') ||
    (facts.provider === 'amazon-bedrock' &&
      [
        'global.amazon.ergo-1.0',
        'us.moonshotai.kimi-k3.1',
        'us.moonshotai.kimi-k3',
        'us.zai.glm-5.3',
        'us.zai.glm-5.4',
      ].includes(facts.id));
  const efforts =
    chat &&
    effortRoute &&
    facts.effortValues?.length &&
    caps?.reasoning !== false &&
    facts.reasoning !== 'unsupported'
      ? facts.effortValues
      : undefined;
  const json = chat && (evren || compatible) && facts.structuredOutput === true;
  const enhanced: Model = {
    ...model,
    ...(efforts && !model.reasoning ? { reasoning: { effortValues: efforts } } : {}),
    capabilities: {
      ...caps,
      ...(automatic && caps?.prompt_cache === undefined ? { prompt_cache: true } : {}),
      ...(facts.vision !== undefined && caps?.vision === undefined ? { vision: facts.vision } : {}),
      ...(evren && caps?.reasoning === undefined ? { reasoning: facts.toggle === true } : {}),
      ...(efforts && caps?.reasoning === undefined ? { reasoning: true } : {}),
      ...(json && caps?.structured_output === undefined ? { structured_output: true } : {}),
    },
  };
  const effective: EffectiveProviderProfile = {
    ...profile,
    compat: {
      ...profile.compat,
      ...(automatic && profile.compat.prompt_cache === 'omit'
        ? { prompt_cache: 'provider_default' as const }
        : {}),
      ...(efforts && profile.compat.reasoning_control === 'omit'
        ? { reasoning_control: 'openai-effort' as const }
        : {}),
      ...(json ? { structured_output: 'json_schema' as const } : {}),
      ...(evren
        ? {
            reasoning_control: 'evren-thinking' as const,
            reasoning_field: 'reasoning_content' as const,
            tool_choice: 'auto_required_named' as const,
          }
        : {}),
    },
  };
  return { model: enhanced, profile: effective };
}
