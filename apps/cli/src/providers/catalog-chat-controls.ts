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
  const enhanced: Model = {
    ...model,
    capabilities: {
      ...caps,
      ...(automatic && caps?.prompt_cache === undefined ? { prompt_cache: true } : {}),
      ...(facts.vision !== undefined && caps?.vision === undefined ? { vision: facts.vision } : {}),
      ...(evren && caps?.reasoning === undefined ? { reasoning: facts.toggle === true } : {}),
      ...(evren && facts.structuredOutput === true && caps?.structured_output === undefined
        ? { structured_output: true }
        : {}),
    },
  };
  const effective: EffectiveProviderProfile = {
    ...profile,
    compat: {
      ...profile.compat,
      ...(automatic && profile.compat.prompt_cache === 'omit'
        ? { prompt_cache: 'provider_default' as const }
        : {}),
      ...(evren
        ? {
            reasoning_control: 'evren-thinking' as const,
            reasoning_field: 'reasoning_content' as const,
            structured_output: 'json_schema' as const,
            tool_choice: 'auto_required_named' as const,
          }
        : {}),
    },
  };
  return { model: enhanced, profile: effective };
}
