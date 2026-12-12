import type { ModelPlanResolver } from '@relavium/core';
import type { ModelPlanEntry } from '@relavium/shared';
import type { ProviderResolver } from './providers.js';

type Intent = Parameters<ModelPlanResolver>[0];

/** Scope a capture to one session or one workflow leg. The core issues fresh frozen
 * plans at preflight and execution, including on an above-chain retry. */
export function retainModelPlans(
  resolver: ProviderResolver,
  session?: Pick<Intent, 'owner' | 'entries'>,
): ProviderResolver {
  const resolve = resolver.resolveModelEntry;
  if (resolve === undefined) return resolver;
  const plans = new Map<string, readonly ModelPlanEntry[]>();
  if (session !== undefined) plans.set(session.owner, session.entries);
  const bindings = new Map<string, string>();
  return {
    ...resolver,
    resolveModelEntry: (request) => {
      const { owner, entries, entry, operation } = request;
      if (!isModelOccurrence(request)) return undefined;
      if (
        session !== undefined &&
        (owner !== session.owner || operation === 'job-status' || request.selected !== undefined)
      )
        return undefined;
      // An accepted job names its original job, independently of generation rights.
      if (operation === 'job-status') return resolve(request);
      const prior = plans.get(owner);
      if (operation === undefined) {
        if (prior !== undefined && !samePlan(prior, entries)) return undefined;
        // Subsequent positions in this frozen expansion compare by reference.
        plans.set(owner, entries);
      }
      const adapter = resolve(request);
      if (adapter === undefined) return undefined;
      // A same-model auxiliary request belongs to the selected primary.
      // A different auxiliary model has its own independent binding.
      const slot = JSON.stringify([owner, entry.index, entry.provider, entry.model]);
      const binding = bindings.get(slot);
      if (binding !== undefined && binding !== adapter.attemptBinding) return undefined;
      if (binding === undefined && adapter.attemptBinding !== undefined)
        bindings.set(slot, adapter.attemptBinding);
      return adapter;
    },
  };
}

/** Require the actual occurrence from this expansion, including for single-operation lookups. */
export function isModelOccurrence({ entry, entries, operation }: Intent): boolean {
  return (
    entries[entry.index] === entry &&
    (operation === undefined ||
      (entries.length === 1 && entry.index === 0 && entry.maxAttempts === 1))
  );
}

function samePlan(expected: readonly ModelPlanEntry[], actual: readonly ModelPlanEntry[]): boolean {
  return (
    expected === actual ||
    (actual.length === expected.length &&
      expected.every((entry, index) => {
        const candidate = actual[index];
        return (
          candidate?.index === entry.index &&
          candidate.model === entry.model &&
          candidate.provider === entry.provider &&
          candidate.maxAttempts === entry.maxAttempts
        );
      }))
  );
}
