import type { ProviderId } from '@relavium/llm';
import { isBuiltInLlmProviderId } from '@relavium/shared';
import {
  parseQualifiedModelReference,
  ProviderIdentitySchema,
  ProviderRouteIdSchema,
  UpstreamModelIdSchema,
} from '@relavium/shared/provider-definition';

import {
  exactModelMembership,
  legacyModelMembership,
  modelMembership,
  manualEnvironmentSelection,
  readMembershipRows,
  retainedProviders,
  UNAVAILABLE_MODEL,
  usableLegacyModelId,
  type EntryModelSelection,
} from '../engine/chat-model-membership.js';
import {
  KNOWN_PROVIDER_IDS,
  KNOWN_PROVIDERS,
  providerKeyAvailability,
  providerKeyAvailabilityMessage,
  providerModelAvailable,
  bindSessionModelDeployment,
  unavailableProviderMessage,
  type ProviderResolver,
} from '../engine/providers.js';
import { CliError } from '../process/cli-error.js';
import type { CliInvocation } from '../process/invocation.js';

export function entryProvider(value: string): ProviderId {
  const trimmed = value.trim();
  if (trimmed.length === 0)
    throw new CliError('invalid_invocation', 'chat: --provider needs a provider id.');
  const provider = ProviderIdentitySchema.safeParse(trimmed);
  if (!provider.success)
    throw new CliError(
      'invalid_invocation',
      'chat: unknown provider or inactive connection. List providers with relavium provider list or inspect a draft with relavium provider explain <id>.',
    );
  return provider.data;
}

export function entryModelCandidates(
  selection: { readonly model?: string; readonly provider?: ProviderId },
  homeDir: string,
  invocation: CliInvocation | undefined,
): readonly EntryModelSelection[] | undefined {
  const { model, provider } = selection;
  if (provider !== undefined && !isBuiltInLlmProviderId(provider)) {
    const exact = UpstreamModelIdSchema.safeParse(model);
    if (!exact.success)
      throw new CliError(
        'invalid_invocation',
        'chat: choose the exact upstream model with --model for this provider.',
      );
    return [{ provider, modelId: exact.data }];
  }
  if (model === undefined)
    return provider === undefined
      ? undefined
      : [{ provider, modelId: KNOWN_PROVIDERS[provider].starterModel }];
  if (!usableLegacyModelId(model))
    throw new CliError(
      'invalid_invocation',
      'chat: use a visible, exact model ID from relavium models.',
    );
  if (provider !== undefined) {
    const rows = readMembershipRows(homeDir, [model], invocation, provider);
    const manual = manualEnvironmentSelection(provider, model, rows);
    if (manual !== undefined) return [manual];
    const candidates = modelMembership(model, rows, provider);
    if (candidates.length > 0) return candidates;
    throw new CliError(
      'invalid_invocation',
      'chat: this provider has no matching model. Check case and spelling in relavium models. Environment checks last for one invocation. For a new ID, save a provider key and run relavium models refresh.',
    );
  }

  const qualified = parseQualifiedModelReference(model);
  const qualifiedProvider = KNOWN_PROVIDER_IDS.find((id) => id === qualified?.provider);
  const lookupIds = [model];
  if (qualified !== undefined) lookupIds.push(qualified.model);
  const rows = readMembershipRows(homeDir, lookupIds, invocation, undefined, qualified);
  const bare = exactModelMembership(model, rows);
  const named =
    qualified === undefined || qualifiedProvider === undefined
      ? []
      : exactModelMembership(qualified.model, rows, qualifiedProvider);
  if (bare.length > 0 && named.length > 0)
    throw new CliError(
      'invalid_invocation',
      'chat: this ID matches both a complete model ID and a provider/model pair. Pass the intended provider with --provider and its exact upstream model ID.',
    );
  // History and drafts are ambiguity evidence only. An unavailable exact
  // spelling cannot be redirected through either qualification or case folding.
  const retainedFull = retainedProviders(model, rows).size > 0;
  const retainedPair =
    qualified !== undefined &&
    retainedProviders(qualified.model, rows, qualified.provider).size > 0;
  if ((named.length > 0 && retainedFull) || (bare.length > 0 && retainedPair))
    throw new CliError(
      'invalid_invocation',
      'chat: this spelling also identifies an unavailable model selection. Pass the intended provider with --provider and its exact upstream model ID.',
    );
  if (bare.length > 0) return bare;
  if (named.length > 0) return named;
  if (qualified !== undefined && qualifiedProvider === undefined && !retainedFull)
    return [{ provider: qualified.provider, modelId: qualified.model }];
  if (retainedFull || retainedPair) throw new CliError('invalid_invocation', UNAVAILABLE_MODEL);
  const legacy = legacyModelMembership(model, rows);
  if (legacy.length > 0) return legacy;
  throw new CliError(
    'invalid_invocation',
    'chat: no model matches this selection. List models with relavium models.',
  );
}

export function resolveEntryModel(
  candidates: readonly EntryModelSelection[] | undefined,
  providers: ProviderResolver,
  route?: string,
): EntryModelSelection | undefined {
  if (route !== undefined) {
    const candidate = candidates?.length === 1 ? candidates[0] : undefined;
    if (
      candidate === undefined ||
      isBuiltInLlmProviderId(candidate.provider) ||
      !ProviderRouteIdSchema.safeParse(route).success
    )
      throw new CliError(
        'invalid_invocation',
        'chat: choose an exact custom provider, model and route.',
      );
    const reference = providers.inspectReviewedRoute?.(candidate.provider, route);
    if (reference !== undefined) {
      const deployment = {
        provider: candidate.provider,
        model: candidate.modelId,
        route,
        routeKey: reference.routeKey,
      };
      if (
        providerModelAvailable(
          bindSessionModelDeployment(providers, deployment),
          candidate.provider,
          candidate.modelId,
        )
      )
        return { ...candidate, deployment };
    }
    throw new CliError(
      'invalid_invocation',
      'chat: this model has no usable connection on the selected route. Inspect the route with relavium provider explain.',
    );
  }
  if (candidates === undefined) return undefined;
  const observations = candidates.map((candidate) => {
    const availability = isBuiltInLlmProviderId(candidate.provider)
      ? providerKeyAvailability(providers, candidate.provider)
      : undefined;
    return { candidate, availability };
  });
  const usable = observations.filter(({ candidate, availability }) =>
    availability === undefined
      ? providerModelAvailable(providers, candidate.provider, candidate.modelId)
      : availability.status === 'usable' &&
        (candidate.admittedBy?.(availability.source.kind) ?? true),
  );
  if (usable.length === 1 && usable[0] !== undefined) {
    const { provider, modelId } = usable[0].candidate;
    return { provider, modelId };
  }
  const only = observations.length === 1 ? observations[0] : undefined;
  if (only?.availability?.status === 'usable' && only.candidate.admittedBy !== undefined)
    throw new CliError('invalid_invocation', UNAVAILABLE_MODEL);
  if (only !== undefined && only.availability === undefined)
    throw new CliError(
      'invalid_invocation',
      unavailableProviderMessage(
        {
          provider: only.candidate.provider,
          model: only.candidate.modelId,
        },
        providers.credentialSurface ?? 'shell',
      ),
    );
  if (only !== undefined)
    throw new CliError(
      'invalid_invocation',
      providerKeyAvailabilityMessage(
        only.candidate.provider,
        only.availability ?? { status: 'missing', keychainHealth: 'unknown' },
        providers.credentialSurface,
      ),
    );
  throw new CliError(
    'invalid_invocation',
    usable.length > 1
      ? 'chat: that model is offered by more than one provider with a usable key. Add --provider.'
      : 'chat: no provider with a usable key offers that model. Connect a provider key or add --provider.',
  );
}
