import type { LlmProvider, FallbackPlanEntry } from '@relavium/llm';
import { modelPlanEntries, type Agent, type ModelPlanEntry } from '@relavium/shared';
import { isBuiltInLlmProviderId, type ErrorCode, type LlmProviderId } from '@relavium/shared';

/** Unavailable portable identities need an operator choice. A missing built-in adapter is a host fault. */
export function missingProviderConnection(
  provider: LlmProviderId,
  fallback = false,
): { readonly code: ErrorCode; readonly message: string } {
  if (isBuiltInLlmProviderId(provider)) {
    return {
      code: 'internal',
      message: fallback
        ? `no provider wired for fallback '${provider}'`
        : `no provider wired for '${provider}'`,
    };
  }
  return {
    code: 'validation',
    message: fallback
      ? 'A fallback provider has no active connection. Review the agent fallback and select an available provider and model.'
      : 'The agent provider has no active connection. Review its registration or select an available provider and model.',
  };
}

/** A portable id must bind to the adapter for that exact identity. */
export function resolveProviderConnection(
  dependencies: {
    readonly resolveProvider: (provider: LlmProviderId, model?: string) => LlmProvider | undefined;
  },
  provider: LlmProviderId,
  model?: string,
): LlmProvider | undefined {
  const adapter =
    model === undefined
      ? dependencies.resolveProvider(provider)
      : dependencies.resolveProvider(provider, model);
  // Established hosts may supply a shared compatibility adapter for a built-in.
  // A portable registration and every explicitly resolved occurrence require exact identity.
  return isBuiltInLlmProviderId(provider) || adapter?.id === provider ? adapter : undefined;
}

export type ModelPlanResolver = (
  intent: Readonly<{
    owner: string;
    operation?: 'auxiliary' | 'job-status';
    entries: readonly ModelPlanEntry[];
    entry: ModelPlanEntry;
  }>,
) => LlmProvider | undefined;

export interface ModelPlanDependencies {
  readonly resolveProvider: (provider: LlmProviderId, model?: string) => LlmProvider | undefined;
  /** An installed resolver owns the entire plan. A missing binding cannot fall through to a legacy call. */
  readonly resolveModelEntry?: ModelPlanResolver;
}

/** A reviewer or accepted job has its own exact request and no generation fallback. */
export function resolveSingleModel(
  deps: ModelPlanDependencies,
  owner: string,
  operation: 'auxiliary' | 'job-status',
  provider: LlmProviderId,
  model: string,
): LlmProvider | undefined {
  if (deps.resolveModelEntry === undefined) return resolveProviderConnection(deps, provider, model);
  const entries = modelPlanEntries({ provider, model }, 1);
  const adapter = deps.resolveModelEntry(
    Object.freeze({ owner, operation, entry: entries[0], entries }),
  );
  return adapter?.id === provider ? adapter : undefined;
}

type ResolvedPlan =
  | { ok: true; entries: [FallbackPlanEntry, ...FallbackPlanEntry[]] }
  | { ok: false; code: ErrorCode; message: string; deploymentIndex?: number };

/** Both session and workflow hosts see the same post-override order and attempt budgets. */
export function resolveModelPlan(
  deps: ModelPlanDependencies,
  owner: string,
  agent: Agent,
  model: string,
  primaryAttempts: number,
): ResolvedPlan {
  const entries = modelPlanEntries(agent, primaryAttempts, model);
  const resolve = (entry: ModelPlanEntry): FallbackPlanEntry | undefined => {
    const provider =
      deps.resolveModelEntry === undefined
        ? resolveProviderConnection(deps, entry.provider, entry.model)
        : deps.resolveModelEntry(Object.freeze({ owner, entries, entry }));
    if (
      provider === undefined ||
      (deps.resolveModelEntry !== undefined && provider.id !== entry.provider)
    )
      return undefined;
    return { provider, model: entry.model, maxAttempts: entry.maxAttempts };
  };
  const missing = (entry: ModelPlanEntry): ResolvedPlan =>
    deps.resolveModelEntry === undefined
      ? { ok: false, ...missingProviderConnection(entry.provider, entry.index > 0) }
      : {
          ok: false,
          code: 'validation',
          deploymentIndex: entry.index,
          message: `Review the saved deployment for ${entry.index === 0 ? 'the primary model' : 'fallback ' + entry.index} before continuing.`,
        };
  const primary = resolve(entries[0]);
  if (primary === undefined) return missing(entries[0]);
  const resolved: [FallbackPlanEntry, ...FallbackPlanEntry[]] = [primary];
  for (const entry of entries.slice(1)) {
    const candidate = resolve(entry);
    if (candidate === undefined) return missing(entry);
    resolved.push(candidate);
  }
  return { ok: true, entries: resolved };
}
