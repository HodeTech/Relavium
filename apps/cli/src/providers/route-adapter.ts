import {
  acceptedTiers,
  createProfiledProvider,
  openAiWireValue,
  wireValueFor,
  type CapabilityFlags,
  type LlmProvider,
  type ReasoningControls,
} from '@relavium/llm';
import type { ReasoningEffort } from '@relavium/shared';
import {
  resolveProviderProfile,
  type EffectiveProviderProfile,
  type ProviderDefinitionV1,
} from '@relavium/shared/provider-definition';
import type { EgressDeps } from '@relavium/db';

import type { AdmittedProviderRoute } from './approved-route.js';
import { createProviderRouteTransport } from './route-transport.js';
import { prepareProviderRouteReview } from './route-preview.js';

type DeclaredModel = NonNullable<ProviderDefinitionV1['models']>[number];

function qualifiedEfforts(
  model: DeclaredModel,
  settings: EffectiveProviderProfile['compat'],
): Readonly<Partial<Record<ReasoningEffort, string>>> {
  const reasoning = model.reasoning;
  if (reasoning === undefined || model.capabilities?.reasoning !== true) return {};
  const controls: ReasoningControls = {
    ...(reasoning.effortValues === undefined ? {} : { effortValues: reasoning.effortValues }),
    ...(reasoning.toggle === undefined ? {} : { toggle: reasoning.toggle }),
  };
  const result: Partial<Record<ReasoningEffort, string>> = {};
  if (
    settings.reasoning_control === 'openai-effort' ||
    settings.reasoning_control === 'evren-thinking'
  ) {
    for (const tier of acceptedTiers('openai', controls))
      result[tier] = openAiWireValue(tier, controls);
  }
  if (settings.reasoning_control === 'deepseek-thinking') {
    for (const tier of acceptedTiers('deepseek', controls)) {
      const wire = tier === 'off' ? 'disabled' : wireValueFor('deepseek', tier, controls);
      if (wire !== undefined) result[tier] = wire;
    }
  }
  return Object.freeze(result);
}

function qualifiedCapabilities(
  model: DeclaredModel,
  profile: EffectiveProviderProfile,
): CapabilityFlags {
  const declared = model.capabilities;
  const chat = profile.protocol === 'openai-chat';
  const vision = chat && declared?.vision === true;
  const tools = declared?.tools === true;
  return {
    tools,
    streaming: declared?.streaming === true,
    parallelToolCalls:
      tools && declared?.parallel_tools === true && profile.compat.parallel_tools === 'boolean',
    vision,
    promptCache: declared?.prompt_cache === true && profile.compat.prompt_cache !== 'omit',
    reasoning: declared?.reasoning === true,
    media: {
      input: {
        image: vision,
        audio: chat && declared?.audio_input === true,
        video: false,
        document: false,
      },
      outputCombinations: [],
    },
  };
}

/** Bind the exact declared model to its host-owned protocol and fixed operation. */
export function buildProviderRouteAdapter(
  connection: AdmittedProviderRoute,
  model: string,
  deps?: EgressDeps,
): LlmProvider | undefined {
  if (connection.operation === 'discover') return undefined;
  const { route, definition, limits } = connection;
  const profile = resolveProviderProfile(definition, route.route, model);
  const entry = definition.models?.find(
    (item) => item.id === model && (item.route ?? 'default') === route.route,
  );
  const review = prepareProviderRouteReview(definition, route.route);
  if (profile === undefined || entry?.kind !== 'chat' || review?.routeKey !== connection.routeKey)
    return undefined;
  const path =
    profile.protocol === 'openai-responses'
      ? '/responses'
      : profile.protocol === 'openai-chat'
        ? '/chat/completions'
        : undefined;
  if (path === undefined) return undefined;
  const fetch = createProviderRouteTransport(
    {
      route,
      operations: [{ method: 'POST', path }],
      assertCurrent: connection.assertCurrent,
      ...(connection.intranetAddresses === undefined
        ? {}
        : { intranetAddresses: connection.intranetAddresses }),
      ...(connection.readCredential === undefined
        ? {}
        : { readCredential: connection.readCredential }),
      limits: {
        ...(limits?.max_concurrency === undefined
          ? {}
          : { maxConcurrency: limits.max_concurrency }),
        ...(limits?.request_timeout_ms === undefined
          ? {}
          : { deadlineMs: limits.request_timeout_ms }),
        ...(limits?.stream_idle_ms === undefined ? {} : { idleMs: limits.stream_idle_ms }),
        ...(limits?.max_response_bytes === undefined
          ? {}
          : { maxBytes: limits.max_response_bytes }),
      },
    },
    deps,
  );
  return createProfiledProvider({
    id: route.provider,
    model,
    baseUrl: review.target,
    profile,
    support: qualifiedCapabilities(entry, profile),
    effortValues: qualifiedEfforts(entry, profile.compat),
    ...(entry.limits?.context_tokens === undefined
      ? {}
      : { contextLimit: entry.limits.context_tokens }),
    ...(entry.limits?.max_output_tokens === undefined
      ? {}
      : { outputLimit: entry.limits.max_output_tokens }),
    fetch,
  });
}
