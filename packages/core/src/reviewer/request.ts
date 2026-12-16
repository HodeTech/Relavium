/**
 * The reviewer's request parameters ([ADR-0158](../../../../docs/decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) sections 9 and 10).
 *
 * A session model with required reasoning receives a bounded allowance (ADR-0230).
 * The visible verdict still has the same strict parser.
 */
import { REVIEWER_BOUNDS, type ReasoningEffort } from '@relavium/shared';

/** What the catalog says about the model, as plain values the host reads from the model's descriptor. */
export interface ReviewerModelFacts {
  /** `false` when the model rejects a `temperature` parameter. */
  readonly acceptsTemperature: boolean;
  /** `none`: the model does not reason. `can_disable`: it reasons and the catalog says that can be turned off. `required`: it reasons and cannot. */
  readonly reasoning: 'none' | 'can_disable' | 'required';
  readonly session?: { readonly effort?: ReasoningEffort; readonly outputLimit?: number };
}

export interface ReviewerRequestParams {
  readonly maxOutputTokens: number;
  /** Present only where the model accepts it; `0`, for the most repeatable reply the model offers. */
  readonly temperature?: 0;
  readonly reasoningEffort?: ReasoningEffort;
}

export type ReviewerRequestResult =
  | { readonly ok: true; readonly params: ReviewerRequestParams }
  | { readonly ok: false; readonly reason: 'reasoning_required' };

/** The parameters of one reviewer call, or why the model cannot serve. */
export function reviewerRequestParams(facts: ReviewerModelFacts): ReviewerRequestResult {
  if (facts.reasoning === 'required') {
    if (!facts.session) return { ok: false, reason: 'reasoning_required' };
    return {
      ok: true,
      params: {
        maxOutputTokens: Math.min(
          REVIEWER_BOUNDS.reasoningOutputTokens,
          facts.session.outputLimit ?? REVIEWER_BOUNDS.reasoningOutputTokens,
        ),
        ...(facts.session.effort === undefined ? {} : { reasoningEffort: facts.session.effort }),
      },
    };
  }
  return {
    ok: true,
    params: {
      maxOutputTokens: REVIEWER_BOUNDS.maxOutputTokens,
      ...(facts.acceptsTemperature ? { temperature: 0 as const } : {}),
      ...(facts.reasoning === 'can_disable' ? { reasoningEffort: 'off' as const } : {}),
    },
  };
}
