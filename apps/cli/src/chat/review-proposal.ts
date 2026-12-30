/** M2.7-1: a proposal has no dispatch port. Scope and reader approvals are
 * checked again before making even a local eligibility statement. */
import {
  assessReview,
  chooseReviewRoute,
  type ReviewCapacity,
  type ReviewEstimate,
  type ReviewRequirements,
  type ReviewRoute,
} from '@relavium/core';
import type { ReviewPlan, ReviewPosition } from '@relavium/shared';

import type { WorkerChoices } from '../delegation/worker-choices.js';
import { reviewIntent } from './review-intent.js';
import type { WorkMandate } from './work-mandate.js';

interface ProposalHost extends Omit<ReviewCapacity, 'quote' | 'reviewed'> {
  readonly mandate: WorkMandate;
  readonly instruction: string;
  readonly choices: Pick<WorkerChoices, 'reviewPermission'>;
  readonly requirements: Omit<
    ReviewRequirements,
    'reviewers' | 'maximumStarts' | 'maximumMicrocents' | 'availableMs'
  >;
  readonly alternatives: readonly ReviewRoute[];
  readonly reviewed: (instruction: string, plan: ReviewPlan) => boolean;
  readonly estimate: (
    job: ReviewPosition,
    repair: boolean,
  ) => { estimate: ReviewEstimate; validThrough: number } | undefined;
}

export function considerReview(host: ProposalHost, value: unknown) {
  const hint = reviewIntent(host.mandate, host.instruction);
  if (!hint || hint.purpose !== 'review' || !hint.current())
    return { state: 'inactive', purpose: hint?.purpose } as const;
  const exact = hint.count?.kind === 'exact' ? hint.count.value : undefined;
  const maximum = hint.count?.kind === 'maximum' ? hint.count.value : host.allowance.attempts;
  const limits = { ...host.allowance, attempts: Math.min(maximum, host.allowance.attempts) };
  const route = chooseReviewRoute(
    {
      ...host.requirements,
      ...(exact === undefined ? {} : { reviewers: exact }),
      maximumStarts: limits.attempts,
      maximumMicrocents: limits.microcents - host.preparationMicrocents,
      availableMs: limits.deadline - host.now,
    },
    host.alternatives,
  );
  const option = route.chosen;
  if (!option || option.kind !== 'parallel') return { state: 'route', route } as const;
  const candidate = assessReview(value, {
    ...host,
    allowance: limits,
    reviewed: (plan) =>
      plan.positions.length === option.assignments &&
      plan.positions.length + Number(plan.replacement !== undefined) === option.starts &&
      host.reviewed(hint.instruction, plan) &&
      hint.current(),
    quote: (job, repair) => {
      const permission = host.choices.reviewPermission(job.choice, job.method !== 'supplied');
      if (!permission) return;
      const quote = host.estimate(job, repair);
      if (quote) return { ...permission, ...quote };
      return;
    },
  });
  if (!hint.current()) return { state: 'inactive', purpose: hint.purpose } as const;
  if (candidate.state !== 'eligible') return candidate;
  const { summary } = candidate;
  if (
    summary.microcents - host.preparationMicrocents > option.microcents ||
    summary.durationMs > option.durationMs
  )
    return { state: 'held', reason: 'estimate' } as const;
  return { state: 'proposal', route, summary, plan: candidate.plan } as const;
}
