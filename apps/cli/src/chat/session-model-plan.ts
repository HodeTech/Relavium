import {
  DEFAULT_PRIMARY_MAX_ATTEMPTS,
  isBuiltInLlmProviderId,
  modelPlanEntries,
  type Agent,
  type SessionContext,
  type ModelPlanEntry,
} from '@relavium/shared';
import type { ModelPlanResolver } from '@relavium/core';
import { retainModelPlans } from '../engine/model-plan.js';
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
  owner: string,
): ProviderResolver {
  const bound = bindSessionModelDeployment(resolver, primary);
  if (!agent.fallback_chain?.length && destinations.length === 0 && !resolver.resolveModelEntry)
    return bound;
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
  function resolve(entry: ModelPlanEntry, request: Parameters<ModelPlanResolver>[0]) {
    const resolveTarget = (target?: SessionContext['modelDeployment']) => {
      if (resolver.resolveModelEntry !== undefined)
        return resolver.resolveModelEntry(
          target === undefined ? request : { ...request, selected: target },
        );
      return target === undefined
        ? resolver.resolveProvider(entry.provider, entry.model)
        : resolver.resolveProvider(entry.provider, entry.model, target);
    };
    const { provider, model, index } = entry;
    if (index === 0) {
      if (primary !== undefined && (primary.provider !== provider || primary.model !== model))
        return undefined;
      return resolveTarget(primary);
    }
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
      const { provider, model } = request.entry;
      if (request.operation !== 'auxiliary' || provider !== agent.provider) return undefined;
      if (bound.resolveModelEntry !== undefined) return bound.resolveModelEntry(request);
      return bound.resolveProvider(provider, model);
    }
    if (next !== destinations.length && (request.entry.index > 0 || entries.length === 1))
      return undefined;
    return resolve(request.entry, request);
  };
  const retained = retainModelPlans({ ...bound, resolveModelEntry }, { owner, entries });
  return {
    ...retained,
    resolveProvider: (provider, model, selected) => {
      const entry = entries.find(
        (candidate) => candidate.provider === provider && candidate.model === model,
      );
      return entry === undefined
        ? bound.resolveProvider(provider, model, selected)
        : retained.resolveModelEntry?.({ owner, entries, entry });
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
