import {
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
  isBuiltInLlmProviderId,
  modelPlanEntries,
  type Agent,
  type SessionContext,
  type ModelPlanEntry,
} from '@relavium/shared';
import type { ModelPlanResolver } from '@relavium/core';
import { bindSessionModelDeployment, type ProviderResolver } from '../engine/providers.js';

/** Expand the compact legacy representation exactly once. Only configurable native
 * endpoints and reviewed deployments occupy slots in its ordered side list. */
export function bindSessionDestinations(
  resolver: ProviderResolver,
  agent: Agent,
  destinations: NonNullable<SessionContext['fallbackDestinations']>,
  primary: SessionContext['modelDeployment'],
): ProviderResolver {
  const bound = bindSessionModelDeployment(resolver, primary);
  if (!agent.fallback_chain?.length && destinations.length === 0) return bound;
  const entries = modelPlanEntries(agent, DEFAULT_PRIMARY_MAX_ATTEMPTS);
  let next = 0;
  const slots = entries.map(({ index, provider }) => {
    if (index === 0 || provider === 'anthropic' || provider === 'gemini') return undefined;
    // Older injected hosts cannot attest a configurable endpoint.
    if (
      isBuiltInLlmProviderId(provider) &&
      resolver.endpointSha256 === undefined &&
      destinations[next]?.kind !== 'native'
    )
      return undefined;
    return destinations[next++];
  });
  function resolve(entry: ModelPlanEntry) {
    const { provider, model, index } = entry;
    const requested = entries[index];
    if (
      !requested ||
      requested.provider !== provider ||
      requested.model !== model ||
      requested.maxAttempts !== entry.maxAttempts ||
      next !== destinations.length
    )
      return undefined;
    if (index === 0) return bound.resolveProvider(provider, model);
    const target = slots[index];
    if (!isBuiltInLlmProviderId(provider)) {
      if (
        target?.kind !== 'reviewed' ||
        target.deployment.provider !== provider ||
        target.deployment.model !== model
      )
        return undefined;
      return resolver.resolveProvider(provider, model, target.deployment);
    }
    if (provider === 'openai' || provider === 'deepseek') {
      if (target === undefined && resolver.endpointSha256 === undefined)
        return resolver.resolveProvider(provider, model);
      if (
        target?.kind !== 'native' ||
        target.provider !== provider ||
        resolver.endpointSha256?.(provider) !== target.endpointSha256
      )
        return undefined;
    }
    return resolver.resolveProvider(provider, model);
  }
  const resolveModelEntry: ModelPlanResolver = ({ entry, entries: plan }) =>
    plan.length === entries.length ? resolve(entry) : undefined;
  return {
    ...bound,
    resolveModelEntry,
    resolveProvider: (provider, model, selected) => {
      const entry = entries.find(
        (candidate) => candidate.provider === provider && candidate.model === model,
      );
      return entry === undefined
        ? bound.resolveProvider(provider, model, selected)
        : resolve(entry);
    },
  };
}
