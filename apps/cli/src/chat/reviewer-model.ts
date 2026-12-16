/**
 * Whether a model can be the reviewer ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * section 9): the closed reasons `/doctor` and `/permissions` show, and the request facts the call needs.
 *
 * Run when the chat is built and again on every reseat. It reads plain values the host supplies (the catalog row, whether a key is present, where
 * the session's model came from) and returns a result, never throws: an unavailable reviewer is a state, not a fault.
 */
import {
  canDisableReasoning,
  acceptedTiers,
  catalogModel,
  modelAccepts,
  type CatalogModel,
  type EndpointKind,
} from '@relavium/llm';
import { reviewerRequestParams, type ReviewerRequestParams } from '@relavium/core';

import {
  isBuiltInLlmProviderId,
  REVIEWER_BOUNDS,
  REASONING_EFFORTS,
  type ReasoningEffort,
  REVIEWER_SESSION_MODEL,
  type LlmProviderId,
  type ReviewerUnavailableReason,
} from '@relavium/shared';

import type { ReviewedModelDeployment } from '@relavium/shared/provider-definition';
import { DEFAULT_CHAT_AGENT_ID, inferProviderFromModel } from './default-agent.js';

/** Who chose the session's model and provider: the operator's layers (global config, a `/models` pick, an invocation) or a repository's. */
export type ModelOrigin = 'operator' | 'repository';

/** How the session was built: from nothing, from a saved session (a resume), or from the chat just ended under a model the person picked in `/models`. */
export type ModelBuild = 'fresh' | 'resumed' | 'reseat';

/**
 * Where the session's model came from, read from what the host knows (ADR-0158 section 9). An authored agent is the repository's until proven
 * otherwise (its file may have come with a clone); the built-in agent's model is the repository's only when a project or workspace layer set the
 * chat's default model and the session still runs exactly that one. A model the operator picked (`/models`) or that no layer set is the operator's.
 *
 * A RESUMED chat keeps the model it was saved with, and nothing saved says who chose it: a repository default that has since gone would look like
 * the operator's. So a resumed chat's model is the operator's only when the operator's own global config names it as the default now. A RESEAT is
 * the opposite case: the person has just picked this very model in `/models`, so it is theirs by construction (the chat's start-time defaults say
 * nothing about it).
 */
export function modelOriginOf(
  agent: { readonly id: string; readonly model: string; readonly provider?: LlmProviderId },
  chat: {
    readonly defaultModel?: string | undefined;
    readonly defaultProvider?: LlmProviderId | undefined;
    readonly defaultDeployment?: ReviewedModelDeployment | undefined;
    readonly defaultModelSource?: import('../config/resolve.js').ResolvedChatConfig['defaultModelSource'];
  },
  build: ModelBuild,
  deployment?: ReviewedModelDeployment,
): ModelOrigin {
  if (agent.id !== DEFAULT_CHAT_AGENT_ID) return 'repository';
  if (build === 'reseat') return 'operator';
  if (build === 'resumed')
    return chat.defaultModelSource === 'global' &&
      deployment?.route === chat.defaultDeployment?.route &&
      deployment?.routeKey === chat.defaultDeployment?.routeKey &&
      agent.model === chat.defaultModel &&
      agent.provider === (chat.defaultProvider ?? inferProviderFromModel(agent.model))
      ? 'operator'
      : 'repository';
  const fromRepository =
    chat.defaultModelSource === 'project' || chat.defaultModelSource === 'workspace';
  return fromRepository && agent.model === chat.defaultModel ? 'repository' : 'operator';
}

export interface ReviewerModelInput {
  /** `[reviewer].model`: `session` or a catalog id. */
  readonly configured: string;
  /** The session's own provider and model, now. */
  readonly session: { readonly provider: LlmProviderId; readonly model: string };
  readonly origin: ModelOrigin;
  /** The host's observation of the bound recipient. */
  readonly endpointKind: EndpointKind | undefined;
  readonly reviewedRoute?: boolean;
  /** Available only for the exact pinned session connection. */
  readonly boundSession?: {
    readonly efforts: readonly ReasoningEffort[];
    /** A reviewed model can reason even when it exposes no effort control. */
    readonly reasoning?: boolean;
  };
  /** Whether the provider has a usable key (a boolean, never the key). */
  readonly hasKey: (provider: LlmProviderId) => boolean;
  /** The catalog lookup; the shipped catalog by default. */
  readonly lookup?: (modelId: string) => CatalogModel | undefined;
  /** Whether the model accepts a `temperature`; the catalog's answer by default. */
  readonly acceptsTemperature?: (modelId: string) => boolean;
}

export type ReviewerModelUnavailableReason =
  | ReviewerUnavailableReason
  | 'route_unqualified'
  | 'connection_pending'
  | 'connection_changed';

export type ReviewerModelResult =
  | {
      readonly ok: true;
      readonly provider: LlmProviderId;
      readonly model: string;
      readonly request: ReviewerRequestParams;
      readonly nonNative?: true;
    }
  | { readonly ok: false; readonly reason: ReviewerModelUnavailableReason };

const unavailable = (reason: ReviewerModelUnavailableReason): ReviewerModelResult => ({
  ok: false,
  reason,
});

function reasoningOf(row: CatalogModel): 'none' | 'can_disable' | 'required' {
  if (row.reasoning === undefined) return 'none';
  return canDisableReasoning(row.provider, row.reasoning) ? 'can_disable' : 'required';
}

/** A chat model: it writes text, and it can say the reviewer's whole answer. Absent modality data is read as text, like every other consumer of it. */
function writesText(row: CatalogModel): boolean {
  if (row.outputModalities !== undefined && !row.outputModalities.includes('text')) return false;
  return row.maxOutputTokens >= REVIEWER_BOUNDS.maxOutputTokens;
}

function hasPrice(row: CatalogModel): boolean {
  return (
    Number.isFinite(row.inputPerMtokMicrocents) &&
    Number.isFinite(row.outputPerMtokMicrocents) &&
    row.inputPerMtokMicrocents > 0 &&
    row.outputPerMtokMicrocents > 0
  );
}

/** Decide whether `input.configured` can serve as the reviewer, in the order of the closed list of reasons. */
export function validateReviewerModel(input: ReviewerModelInput): ReviewerModelResult {
  const lookup = input.lookup ?? catalogModel;
  const model =
    input.configured === REVIEWER_SESSION_MODEL ? input.session.model : input.configured;
  const session = input.configured === REVIEWER_SESSION_MODEL;
  if (session && input.endpointKind === 'custom' && input.boundSession !== undefined) {
    if (input.origin !== 'operator') return unavailable('model_not_operator');
    const tiers = input.boundSession.efforts;
    const effort = REASONING_EFFORTS.find((tier) => tiers.includes(tier));
    const request = reviewerRequestParams({
      acceptsTemperature: false,
      reasoning:
        effort === 'off'
          ? 'can_disable'
          : effort !== undefined || input.boundSession.reasoning === true
            ? 'required'
            : 'none',
      session: effort === undefined ? {} : { effort },
    });
    if (!request.ok) return unavailable(request.reason);
    return {
      ok: true,
      provider: input.session.provider,
      model,
      request: request.params,
      nonNative: true,
    };
  }
  if (
    input.endpointKind !== 'official' ||
    input.reviewedRoute === true ||
    !isBuiltInLlmProviderId(input.session.provider)
  )
    return unavailable('route_unqualified');
  const row = lookup(model);
  if (row === undefined || (session && row.provider !== input.session.provider)) {
    if (!session) return unavailable('model_unknown');
    if (input.origin !== 'operator') return unavailable('model_not_operator');
    if (!input.hasKey(input.session.provider)) return unavailable('no_key');
    return {
      ok: true,
      provider: input.session.provider,
      model,
      request: { maxOutputTokens: REVIEWER_BOUNDS.maxOutputTokens },
    };
  }
  if (!writesText(row)) return unavailable('not_chat');
  if (!session && !hasPrice(row)) return unavailable('unpriced');
  // The words go to the provider the session already uses and nowhere else: no second provider, no fallback.
  if (row.provider !== input.session.provider) return unavailable('provider_differs');
  if (!input.hasKey(row.provider)) return unavailable('no_key');
  // A model or provider a repository chose never reads the person's words for the reviewer (ADR-0158 section 9).
  if (input.origin !== 'operator') return unavailable('model_not_operator');
  const tiers = acceptedTiers(row.provider, row.reasoning);
  const effort = REASONING_EFFORTS.find((tier) => tiers.has(tier));
  const request = reviewerRequestParams({
    ...(session
      ? {
          session: {
            outputLimit: row.maxOutputTokens,
            ...(effort === undefined ? {} : { effort }),
          },
        }
      : {}),
    acceptsTemperature: (input.acceptsTemperature ?? ((id) => modelAccepts(id, 'temperature')))(
      model,
    ),
    reasoning: reasoningOf(row),
  });
  if (!request.ok) return unavailable(request.reason);
  return { ok: true, provider: row.provider, model, request: request.params };
}

/**
 * Whether a model is large for this job (ADR-0158 section 12): it is priced at or above $2 per million input tokens (200,000,000 micro-cents), the
 * range of the mid-size and large models, where the words of up to eight messages and a cap of fifty calls are real money and a slower answer.
 * A small, fast model is the better reviewer; `/doctor` says so.
 */
export const LARGE_REVIEWER_INPUT_MICROCENTS = 200_000_000;

export function isLargeReviewerModel(
  model: string,
  lookup: (modelId: string) => CatalogModel | undefined = catalogModel,
): boolean {
  const row = lookup(model);
  return row !== undefined && row.inputPerMtokMicrocents >= LARGE_REVIEWER_INPUT_MICROCENTS;
}

/** One closed phrase per reason, for `/doctor` and `/permissions`. Fixed text: no model, repository or provider word reaches it. */
export const REVIEWER_UNAVAILABLE_TEXT: Readonly<Record<ReviewerModelUnavailableReason, string>> = {
  model_unknown: 'its model is not in the catalog',
  connection_pending: 'waiting for the first chat request to verify the selected account',
  connection_changed:
    'the connection changed or could not be verified. Reconnect in /models. You decide each eligible stop',
  route_unqualified:
    'reviewer requests are unverified for this connection. Use Session model on a verified connection. You decide each eligible stop',
  not_chat: 'its model is not a chat model',
  unpriced: 'its model has no price, so its cost cannot be counted',
  provider_differs: 'its model belongs to another provider than this chat',
  no_key: 'the provider has no key',
  model_not_operator:
    'this chat’s model is not proven to be your choice (a repository default, or a resumed chat)',
  reasoning_required: 'its model reasons and cannot turn that off · choose a small, fast model',
};
