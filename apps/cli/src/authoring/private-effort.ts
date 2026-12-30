import { acceptedTiers, catalogModel, reasoningWithheldByCap } from '@relavium/llm';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import type { AgentDefinition } from '@relavium/core';
import { CliError } from '../process/errors.js';

/** An explicitly reviewed tier must survive the same provider and output
 * cap checks as the runner, including every eligible failover. */
export function assertPrivateEffort(
  provider: string,
  model: string,
  effort: AgentDefinition['reasoning_effort'],
  maxTokens: number | undefined,
): void {
  if (effort === undefined) return;
  if (isBuiltInLlmProviderId(provider)) {
    const controls = catalogModel(model, provider)?.reasoning;
    if (
      controls &&
      acceptedTiers(provider, controls).has(effort) &&
      (effort === 'off' ||
        maxTokens === undefined ||
        !reasoningWithheldByCap(provider, controls, effort, maxTokens))
    )
      return;
  }
  throw new CliError(
    'invalid_invocation',
    'The selected effort is unavailable with this model or output limit. Review the primary and fallback models or remove the effort setting.',
  );
}
