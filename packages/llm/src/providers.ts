import type { ProviderKind } from '@relavium/shared';

import { createAnthropicAdapter } from './adapters/anthropic.js';
import { createGeminiAdapter } from './adapters/gemini.js';
import { createOpenAiAdapter, endpointKindFor } from './adapters/openai.js';
import { createOpenAiResponsesAdapter } from './adapters/openai-responses.js';
import { createProfiledChatAdapter } from './adapters/profiled-chat.js';
import type { ProfiledRouteBinding } from './adapters/profiled-route-call.js';
import type { ProviderFetch } from './adapters/invocation-work.js';
import type { LlmProvider, BuiltInProviderId } from './types.js';
import type { EndpointKind } from './output-cap.js';
import { bindReviewedEfforts } from './reasoning-wire.js';

/**
 * Build the default **keyless** provider adapter for every authored provider id (ADR-0011 /
 * ADR-0038). A host wires these into `AgentRunnerDeps.resolveProvider` and injects the API key per
 * call via `keyFor` — so the provider→adapter mapping (including DeepSeek being served by the
 * OpenAI-compatible adapter via a custom `baseURL`) lives here, in the seam package, rather than in
 * every surface. The adapters are keyless and reusable: construct the registry once and reuse it
 * across runs. No vendor SDK type crosses the seam — the return is `Record<BuiltInProviderId, LlmProvider>`.
 */
export function defaultProviders(): Readonly<Record<BuiltInProviderId, LlmProvider>> {
  return {
    anthropic: createAnthropicAdapter(),
    openai: createOpenAiAdapter(),
    deepseek: createOpenAiAdapter({ providerId: 'deepseek' }),
    gemini: createGeminiAdapter(),
  };
}

/**
 * Derive a provider's **protocol {@link ProviderKind}** from its id (ADR-0064 §2) — the pure axis that
 * selects, once per protocol rather than per provider, the adapter factory / list-models endpoint / auth /
 * response mapper. `anthropic` and `gemini` map 1:1; `openai` and `deepseek` share `openai-compatible`
 * (DeepSeek being the OpenAI-compatible adapter at a custom base URL). Exhaustive over the closed
 * `BuiltInProviderId` union (a new id is a compile error here), so the two stay in lock-step. Consumed by the
 * later ADR-0064 steps (the refresh service + the static/live merge); the id enum stays closed.
 */
export function providerKind(id: BuiltInProviderId): ProviderKind {
  switch (id) {
    case 'anthropic':
      return 'anthropic';
    case 'gemini':
      return 'gemini';
    case 'openai':
    case 'deepseek':
      return 'openai-compatible';
  }
}

/**
 * Build a per-provider **OpenAI-compatible adapter for a CUSTOM `base_url`** (2.5.G S9,
 * [ADR-0065](../../../docs/decisions/0065-provider-economics-and-extensibility.md) §3–4) — the seam factory a
 * host wires for a provider whose stored row carries a custom endpoint, instead of the static
 * {@link defaultProviders} map. It reuses the ONE openai-compatible adapter (so its construction-time
 * `assertHttpsBaseUrl` HTTPS + private-range + no-credentials gate applies to the custom URL) and lets the host
 * inject an **SSRF-validated `fetch`** so both the streaming chat and the `models.list` refresh over that custom
 * endpoint ride the host's validated hop (§4). No vendor SDK type crosses the seam — `providerId` is a closed-enum
 * subset, `fetch` is the standard web type, and the return is a Relavium {@link LlmProvider}. Throws
 * `InvalidBaseUrlError` on a non-HTTPS / private / credential-bearing `baseURL`. The provider-id enum stays closed
 * (a custom endpoint REUSES the `openai`/`deepseek` id, per ADR-0065 §6).
 */
export function createCustomOpenAiProvider(deps: {
  readonly providerId: Extract<BuiltInProviderId, 'openai' | 'deepseek'>;
  readonly baseURL: string;
  readonly fetch?: ProviderFetch;
  /** Opt in only when the transport checks the hold and acknowledges its own native start. */
  readonly fetchChecksBeforeDispatch?: boolean;
}): LlmProvider {
  // Preserve the factory's actual-host classification: a spelled official URL stays official.
  return createOpenAiAdapter({
    providerId: deps.providerId,
    baseURL: deps.baseURL,
    ...(deps.fetch === undefined
      ? {}
      : { fetch: deps.fetch, fetchChecksBeforeDispatch: deps.fetchChecksBeforeDispatch === true }),
  });
}

/** Match adapter routing without constructing an adapter or opening credentials. */
export function configuredEndpointKind(id: BuiltInProviderId, baseUrl?: string): EndpointKind {
  return id === 'openai' || id === 'deepseek' ? endpointKindFor(id, baseUrl) : 'official';
}

/** Build a portable adapter with the exact host-reviewed profile and transport. */
export function createProfiledProvider(binding: ProfiledRouteBinding): LlmProvider | undefined {
  if (
    binding.profile.compat.prompt_cache === 'native_hint' ||
    binding.profile.compat.reasoning_continuation === 'native-opaque'
  )
    return undefined;
  switch (binding.profile.protocol) {
    case 'openai-chat':
      return bindReviewedEfforts(
        createProfiledChatAdapter(binding),
        binding.model,
        binding.effortValues,
      );
    case 'openai-responses':
      return bindReviewedEfforts(
        createOpenAiResponsesAdapter(binding),
        binding.model,
        binding.effortValues,
      );
    case 'anthropic-messages':
    case 'gemini':
      return undefined;
  }
}
