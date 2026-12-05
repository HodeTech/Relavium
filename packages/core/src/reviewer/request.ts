/**
 * The reviewer's request parameters ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) sections 9 and 10).
 *
 * One pure function of what the catalog says about the model: no tools, no history, no retry, at most
 * {@link REVIEWER_BOUNDS.maxOutputTokens} output tokens, `temperature` only where the model accepts it, reasoning disabled where the catalog says it
 * can be. A model that reasons and cannot be told not to is unavailable for this job: its hidden reasoning would spend the output cap and
 * the time limit, and an unfinished reply is an abstention at best.
 */
import { REVIEWER_BOUNDS } from '@relavium/shared';

/** What the catalog says about the model, as plain values the host reads from the model's descriptor. */
export interface ReviewerModelFacts {
  /** `false` when the model rejects a `temperature` parameter. */
  readonly acceptsTemperature: boolean;
  /** `none`: the model does not reason. `can_disable`: it reasons and the catalog says that can be turned off. `required`: it reasons and cannot. */
  readonly reasoning: 'none' | 'can_disable' | 'required';
}

export interface ReviewerRequestParams {
  readonly maxOutputTokens: number;
  /** Present only where the model accepts it; `0`, for the most repeatable reply the model offers. */
  readonly temperature?: 0;
  /** `off` where the model reasons and the catalog says it can be disabled; absent where it does not reason. */
  readonly reasoningEffort?: 'off';
}

export type ReviewerRequestResult =
  | { readonly ok: true; readonly params: ReviewerRequestParams }
  | { readonly ok: false; readonly reason: 'reasoning_required' };

/** The parameters of one reviewer call, or why the model cannot serve. */
export function reviewerRequestParams(facts: ReviewerModelFacts): ReviewerRequestResult {
  if (facts.reasoning === 'required') return { ok: false, reason: 'reasoning_required' };
  return {
    ok: true,
    params: {
      maxOutputTokens: REVIEWER_BOUNDS.maxOutputTokens,
      ...(facts.acceptsTemperature ? { temperature: 0 as const } : {}),
      ...(facts.reasoning === 'can_disable' ? { reasoningEffort: 'off' as const } : {}),
    },
  };
}
