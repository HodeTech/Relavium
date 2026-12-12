import {
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
  isBuiltInLlmProviderId,
  modelPlanEntries,
  type Agent,
  type SessionContext,
  type ModelPlanEntry,
} from '@relavium/shared';
import type { ModelPlanResolver } from '@relavium/core';
import {
  bindSessionModelDeployment,
  unavailableProviderConnection,
  type ProviderResolver,
} from '../engine/providers.js';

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
  function resolve(entry: ModelPlanEntry, request?: Parameters<ModelPlanResolver>[0]) {
    const resolveTarget = (target?: SessionContext['modelDeployment']) => {
      if (resolver.resolveModelEntry !== undefined && request !== undefined)
        return resolver.resolveModelEntry(request);
      return target === undefined
        ? resolver.resolveProvider(entry.provider, entry.model)
        : resolver.resolveProvider(entry.provider, entry.model, target);
    };
    const { provider, model, index } = entry;
    const requested = entries[index];
    if (
      !requested ||
      requested.provider !== provider ||
      requested.model !== model ||
      requested.maxAttempts !== entry.maxAttempts ||
      (index > 0 && next !== destinations.length)
    )
      return undefined;
    if (index === 0) return resolveTarget(primary);
    const target = slots[index];
    if (!isBuiltInLlmProviderId(provider)) {
      if (
        target?.kind !== 'reviewed' ||
        target.deployment.provider !== provider ||
        target.deployment.model !== model
      )
        return undefined;
      return resolveTarget(target.deployment);
    }
    if (provider === 'openai' || provider === 'deepseek') {
      if (target === undefined && resolver.endpointSha256 === undefined) return resolveTarget();
      if (
        target?.kind !== 'native' ||
        target.provider !== provider ||
        resolver.endpointSha256?.(provider) !== target.endpointSha256
      )
        return undefined;
    }
    return resolveTarget();
  }
  const resolveModelEntry: ModelPlanResolver = (request) => {
    if (request.operation !== undefined) {
      if (resolver.resolveModelEntry !== undefined) return resolver.resolveModelEntry(request);
      const { provider, model } = request.entry;
      if (request.operation !== 'auxiliary' || provider !== agent.provider) return undefined;
      return bound.resolveProvider(provider, model);
    }
    return request.entries.length === entries.length ? resolve(request.entry, request) : undefined;
  };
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

export function unavailableSessionEntry(
  agent: Agent,
  resolver: ProviderResolver,
  owner: string,
): ReturnType<typeof unavailableProviderConnection> {
  if (!resolver.resolveModelEntry) return unavailableProviderConnection(agent, resolver);
  const entries = modelPlanEntries(agent, DEFAULT_PRIMARY_MAX_ATTEMPTS);
  for (const entry of entries) {
    if (resolver.resolveModelEntry({ owner, entries, entry })?.id !== entry.provider) {
      return {
        provider: entry.provider,
        model: entry.model,
        ...(entry.index === 0 ? {} : { fallbackIndex: entry.index - 1 }),
      };
    }
  }
  return undefined;
}
