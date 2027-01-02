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

interface ProposalHost extends Omit<ReviewCapacity, 'quote' | 'reviewed' | 'residency'> {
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

/** Host callbacks may refresh a quote or its constraints synchronously.
 * Compare only the finite reviewed fields, never an arbitrary host object. */
function snapshot(host: ProposalHost) {
  const { allowance: a, close: c, requirements: r } = host;
  return JSON.stringify([
    host.instruction,
    host.preparationMicrocents,
    host.now,
    a.attempts,
    a.residents,
    a.requests,
    a.questions,
    a.evidenceBytes,
    a.microcents,
    a.deadline,
    c.requests,
    c.questions,
    c.evidenceBytes,
    c.microcents,
    c.durationMs,
    r.complete,
    r.workflow,
    r.deterministic,
    r.independentSections,
    host.alternatives.map((row) => [
      row.kind,
      row.assignments,
      row.starts,
      row.recipients,
      row.durationMs,
      row.microcents,
      row.current,
      row.independentJoin,
      row.provenBenefit,
      row.quality,
    ]),
  ]);
}

export function considerReview(host: ProposalHost, value: unknown) {
  const hint = reviewIntent(host.mandate, host.instruction);
  if (hint?.purpose !== 'review' || !hint.current())
    return { state: 'inactive', purpose: hint?.purpose } as const;
  if ('residency' in host) return { state: 'held', reason: 'scope' } as const;
  const revision = snapshot(host);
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
  if (!hint.current()) return { state: 'inactive', purpose: hint.purpose } as const;
  if (!option) return { state: 'held', reason: 'route', route } as const;
  if (!host.inventory.current()) return { state: 'held', reason: 'inventory' } as const;
  if (revision !== snapshot(host)) return { state: 'held', reason: 'estimate' } as const;
  // Other paths have their own admission. No local suggestion is an eligibility decision.
  if (option.kind !== 'parallel') return { state: 'suggestion', verified: false, route } as const;
  const turn = host.mandate.turn;
  const { inventory, preparationMicrocents, now, close } = host;
  const inspection = {};
  const permissions = new Map<string, NonNullable<ReturnType<WorkerChoices['reviewPermission']>>>();

  const candidate = assessReview(value, {
    inventory,
    preparationMicrocents,
    now,
    close,
    allowance: limits,
    reviewed: (plan) =>
      plan.positions.length === option.assignments &&
      (exact === undefined || plan.positions.every((job) => !job.when)) &&
      plan.positions.length + Number(plan.replacement !== undefined) === option.starts &&
      host.reviewed(hint.instruction, plan) &&
      hint.current(),
    quote: (job, repair) => {
      const tools = job.method !== 'supplied';
      const key = JSON.stringify([job.choice.key, job.choice.effort, tools]);
      const permission =
        permissions.get(key) ?? host.choices.reviewPermission(job.choice, tools, turn, inspection);
      if (!permission) return;
      permissions.set(key, permission);
      const quote = host.estimate(job, repair);
      if (quote)
        return {
          permission: permission.permission,
          scope: permission.scope,
          estimate: quote.estimate,
          validThrough: quote.validThrough,
        };
      return undefined;
    },
  });
  if (!hint.current()) return { state: 'inactive', purpose: hint.purpose } as const;
  if (candidate.state !== 'eligible') return candidate;
  const finalInspection = {};
  for (const permission of permissions.values())
    if (!permission.current(finalInspection))
      return { state: 'held', reason: 'permission' } as const;
  if (!hint.current()) return { state: 'inactive', purpose: hint.purpose } as const;
  if (host.inventory.id !== inventory.id || !inventory.current() || !host.inventory.current())
    return { state: 'held', reason: 'inventory' } as const;
  if (!host.reviewed(hint.instruction, candidate.plan) || !hint.current())
    return { state: 'held', reason: 'scope' } as const;
  const summary = Object.freeze(candidate.summary);
  if (
    'residency' in host ||
    revision !== snapshot(host) ||
    summary.microcents - preparationMicrocents > option.microcents ||
    summary.durationMs > option.durationMs
  )
    return { state: 'held', reason: 'estimate' } as const;
  return { state: 'proposal', route, summary, plan: candidate.plan } as const;
}
