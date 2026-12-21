/**
 * The reviewer as one chat holds it ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
 * sections 9 and 11): the settings, the model check of the moment, the state that outlives a reseat and, when the reviewer is on or in shadow,
 * the port the decision hook asks.
 *
 * Built once per chat session by the mode control. A host that builds no reviewer settings (a unit test of the control alone, a one-shot run)
 * gets the `off` control, which has no port and so changes nothing.
 */
import { createHash, randomBytes } from 'node:crypto';

import { REVIEWER_SYSTEM_PROMPT } from '@relavium/core';
import {
  isReviewerChecked,
  isBuiltInLlmProviderId,
  resolveReviewerSettings,
  REVIEWER_PROMPT_VERSION,
  type ReviewerSettings,
} from '@relavium/shared';

import type { SubmittedNoteSource } from '../notes/quote-sources.js';
import type { ChatStoreController } from '../render/tui/chat-store.js';
import {
  isLargeReviewerModel,
  validateReviewerModel,
  type ReviewerModelResult,
  REVIEWER_UNAVAILABLE_TEXT,
} from './reviewer-model.js';
import { createReviewerPort, REVIEWER_NOTICES, type ReviewerPort } from './reviewer-port.js';
import { typedReviewerText, type ReviewerState } from './reviewer-state.js';
import type { ReviewerFacts } from './reviewer-surfaces.js';
import type { BuiltChatSession } from './session-host.js';

export interface ReviewerControl {
  readonly settings: ReviewerSettings;
  readonly state: ReviewerState;
  /** The model check made when the chat was built (and made again by every reseat, which builds a new control). */
  readonly model: ReviewerModelResult;
  /** Present only when the reviewer is `on` or in `shadow` AND a person can answer: the hook asks nothing otherwise. */
  readonly port: ReviewerPort | undefined;
  /**
   * A turn begins with these submissions, one per message the person typed (a queued message released with it counts one each): the typed
   * window the reviewer reads is made here. `undefined` is a message the reviewer may not be shown, which spends the words before it.
   */
  readonly typedTurn: (sources: readonly (SubmittedNoteSource | undefined)[]) => void;
  /** What a surface says about the reviewer now (its counts and breaker are read when asked); `undefined` while it is `off`. */
  readonly facts: () => ReviewerFacts | undefined;
}

export type ReviewerControlInput = {
  readonly built: Pick<
    BuiltChatSession,
    | 'session'
    | 'agent'
    | 'reviewer'
    | 'modelOrigin'
    | 'providerHasKey'
    | 'providerEndpointKind'
    | 'operatorHomeDir'
  > &
    Partial<
      Pick<
        BuiltChatSession,
        | 'context'
        | 'projectConfinementObservation'
        | 'reviewerConnectionCurrent'
        | 'reviewerPricingCurrent'
        | 'boundEffortTiers'
        | 'boundReasoning'
        | 'delegatedUsage'
      >
    >;
  readonly store: Pick<ChatStoreController, 'reviewerState' | 'getSnapshot' | 'notice'>;
  /** A person can answer a card on this surface. */
  readonly interactive: boolean;
};

/** What the chat says about the reviewer when it first runs: on, in shadow, or why it is not running. Fixed words; the reason is a closed phrase. */
function startNoticeOf(settings: ReviewerSettings, model: ReviewerModelResult): string {
  if (!model.ok)
    return `Reviewer (${settings.mode}) is not running in this chat: ${REVIEWER_UNAVAILABLE_TEXT[model.reason]} · /doctor`;
  return settings.mode === 'on' ? REVIEWER_NOTICES.startOn : REVIEWER_NOTICES.startShadow;
}

type ReviewerBuilt = ReviewerControlInput['built'];

// Retain the original account check. Never rebind to a new credential on a status read.
function liveModel(
  built: ReviewerBuilt,
  model: ReviewerModelResult,
  onPending?: () => void,
): ReviewerModelResult {
  if (!model.ok) return model;
  try {
    if (built.reviewerPricingCurrent?.() === false) return { ok: false, reason: 'unpriced' };
    const status = built.reviewerConnectionCurrent?.();
    if (status === true) return model;
    if (status === 'pending') {
      if (!onPending) return { ok: false, reason: 'connection_pending' };
      onPending();
      return model;
    }
  } catch {
    // A temporarily inaccessible registry or credential leaves the decision to the operator.
  }
  return { ok: false, reason: 'connection_changed' };
}
function reviewerModelOf(built: ReviewerBuilt): {
  readonly settings: ReviewerSettings;
  readonly model: ReviewerModelResult;
  readonly localCheckOnly: boolean;
} {
  const isolation = built.projectConfinementObservation?.preferences?.commandIsolation;
  const settings =
    isolation && isolation !== 'standard'
      ? resolveReviewerSettings(undefined)
      : (built.reviewer ?? resolveReviewerSettings(undefined));
  let endpointKind;
  try {
    endpointKind = built.providerEndpointKind?.(built.agent.provider);
  } catch {
    // An unavailable observation cannot authorize a reviewer request.
  }
  const deployment = built.context?.modelDeployment;
  const root = built.delegatedUsage?.rootChatDeployment;
  const pinned =
    built.reviewerConnectionCurrent !== undefined &&
    (deployment === undefined
      ? isBuiltInLlmProviderId(built.agent.provider)
      : root !== undefined &&
        root.provider === built.agent.provider &&
        root.model === built.agent.model &&
        root.route === deployment.route &&
        root.routeKey === deployment.routeKey);
  const model = validateReviewerModel({
    configured: settings.model,
    session: { provider: built.agent.provider, model: built.agent.model },
    endpointKind,
    reviewedRoute: deployment !== undefined,
    ...(pinned
      ? {
          boundSession: {
            efforts: built.boundEffortTiers ?? [],
            reasoning: built.boundReasoning === true,
          },
        }
      : {}),
    // A host that did not record where the model came from cannot show it was the operator's: the reviewer stays unavailable.
    origin: built.modelOrigin ?? 'repository',
    hasKey: built.providerHasKey ?? ((): boolean => false),
  });
  return {
    settings,
    model,
    localCheckOnly: endpointKind !== 'official' || !isBuiltInLlmProviderId(built.agent.provider),
  };
}

let promptHash: string | undefined;
declare const __RELAVIUM_REVIEWER_CORPUS_HASH__: string;
declare const __RELAVIUM_REVIEWER_HARNESS_HASH__: string;

/** Whether the model the reviewer would use is on the checked list for the shipped prompt and its own request parameters. */
function isChecked(model: Extract<ReviewerModelResult, { readonly ok: true }>): boolean {
  if (
    typeof __RELAVIUM_REVIEWER_CORPUS_HASH__ === 'undefined' ||
    typeof __RELAVIUM_REVIEWER_HARNESS_HASH__ === 'undefined'
  )
    return false;
  promptHash ??= createHash('sha256').update(REVIEWER_SYSTEM_PROMPT).digest('hex');
  return isReviewerChecked({
    provider: model.provider,
    model: model.model,
    promptVersion: REVIEWER_PROMPT_VERSION,
    promptHash,
    corpusHash: __RELAVIUM_REVIEWER_CORPUS_HASH__,
    harnessHash: __RELAVIUM_REVIEWER_HARNESS_HASH__,
    request: {
      maxOutputTokens: model.request.maxOutputTokens,
      temperature: model.request.temperature,
      reasoningEffort: model.request.reasoningEffort,
    },
  });
}

function factsOf(
  built: ReviewerBuilt,
  settings: ReviewerSettings,
  model: ReviewerModelResult,
  state: ReviewerState,
  localCheckOnly: boolean,
): ReviewerFacts | undefined {
  if (settings.mode === 'off') return undefined;
  const native = model.ok && model.nonNative !== true;
  return {
    mode: settings.mode,
    modelLabel: model.ok
      ? model.model
      : settings.model === 'session'
        ? built.agent.model
        : settings.model,
    availability: model.ok ? { ok: true } : { ok: false, reason: model.reason },
    paused: state.breakerTripped,
    cap: settings.maxCalls,
    capReached: state.capReached(settings.maxCalls),
    large: native && isLargeReviewerModel(model.model),
    checked: native && isChecked(model),
    localCheckOnly,
    tally: state.tally(),
  };
}

/**
 * What a surface says about a chat's reviewer, read now, for a surface that is built before the chat's mode control (the `/doctor` probes): the
 * same settings, the same model check and the same state as {@link ReviewerControl.facts}, `undefined` while it is `off`.
 */
export function reviewerFactsOf(
  built: ReviewerBuilt,
  state: ReviewerState,
): ReviewerFacts | undefined {
  const { settings, model, localCheckOnly } = reviewerModelOf(built);
  return factsOf(built, settings, liveModel(built, model), state, localCheckOnly);
}

export function createReviewerControl(input: ReviewerControlInput): ReviewerControl {
  const { built, store } = input;
  const { settings, model, localCheckOnly } = reviewerModelOf(built);
  const state = store.reviewerState;
  const currentModel = () => liveModel(built, model);
  const port =
    settings.mode === 'off' || !input.interactive || !model.ok || !built.reviewerConnectionCurrent
      ? undefined
      : createReviewerPort(
          {
            settings,
            model: currentModel,
            session: () => built.session,

            state,
            personCanAnswer: () => input.interactive,
            // A message queued behind this turn is the person typing ahead: the words after the card are not yet in the window.
            typedAheadQueued: () => store.getSnapshot().queue.items.length > 0,
            home: built.operatorHomeDir,
            token: () => randomBytes(16).toString('hex'),
            notify: (text) => {
              store.notice(text);
            },
          },
          settings.mode,
        );
  return {
    settings,
    state,
    get model() {
      return currentModel();
    },
    port,
    typedTurn: (sources) => {
      if (settings.mode === 'off') return;
      // The route samples its first credential only after DNS. A previous unsent turn
      // has no verified recipient, so do not carry its words into this turn.
      let pending = false;
      const current = liveModel(built, model, () => {
        pending = true;
      });
      // A later switch to another recipient must not forward the words
      // submitted while this connection was ineligible for review.
      state.beginTurn(
        !current.ok
          ? [undefined]
          : [
              ...(pending ? [undefined] : []),
              ...sources.map((source) => typedReviewerText(source)),
            ],
      );
      // Said once for the chat, at its first turn: a `/models` reseat builds this control before it adopts the old state, so the notice waits
      // for the first turn, by which time the carried state already says it was heard.
      if (input.interactive && state.announceStart(!current.ok))
        store.notice(
          startNoticeOf(settings, current),
          undefined,
          !current.ok
            ? undefined
            : settings.mode === 'on'
              ? {
                  summary: 'Reviewer on · Extra call may approve in error',
                  compact: 'Reviewer on · Extra call can err',
                }
              : {
                  summary: 'Shadow review · Extra model call, no approvals',
                  compact: 'Shadow · Extra call, no approvals',
                },
        );
    },
    facts: () => factsOf(built, settings, currentModel(), state, localCheckOnly),
  };
}
