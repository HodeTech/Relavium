/** Local routing. The caller supplies reviewed candidates for a single
 * section of one scope. Scoring cannot create a missing capability. */
type Route = 'local' | 'individual' | 'parallel' | 'discovery' | 'workflow';
export interface ReviewRoute {
  readonly kind: Route;
  readonly assignments: number;
  readonly starts: number;
  readonly recipients: number;
  readonly durationMs: number;
  readonly microcents: number;
  readonly current: boolean;
  readonly independentJoin: boolean;
  readonly provenBenefit: boolean;
}
export interface ReviewRequirements {
  readonly complete: boolean;
  readonly deterministic: boolean;
  readonly workflow: boolean;
  readonly independentSections: number;
  readonly reviewers?: number;
  readonly maximumStarts: number;
  readonly maximumMicrocents: number;
  readonly availableMs: number;
}

function obstacle(candidate: ReviewRoute, scope: ReviewRequirements) {
  const { kind, starts, assignments, recipients, microcents, durationMs } = candidate;
  if (!candidate.current) return 'unavailable';
  if (
    ![
      starts,
      assignments,
      recipients,
      microcents,
      durationMs,
      scope.independentSections,
      scope.reviewers ?? 0,
      scope.maximumStarts,
      scope.availableMs,
      scope.maximumMicrocents,
    ].every((value) => Number.isSafeInteger(value) && value >= 0)
  )
    return 'estimate';
  if (
    starts > scope.maximumStarts ||
    durationMs > scope.availableMs ||
    microcents > scope.maximumMicrocents
  )
    return 'allowance';
  if (scope.workflow !== (kind === 'workflow')) return 'workflow';
  if (scope.reviewers !== undefined && assignments !== scope.reviewers) return 'reviewers';
  if (!scope.complete && kind !== 'discovery') return 'membership';
  if (kind === 'discovery' && scope.complete) return 'known';
  if (
    kind === 'local' &&
    (!scope.deterministic || starts || assignments || recipients || microcents)
  )
    return 'interpretation';
  if (kind === 'individual' && (assignments !== 1 || starts > 1)) return 'individual';
  if (kind === 'parallel') {
    if (assignments < 2 || starts < assignments || scope.independentSections === 0)
      return 'dependency';
    // An exact team can check one subject independently (ADR-0278).
    // A voluntary split still needs separate work for each assignment.
    // The reviewed candidate and the later admission own independence.
    if (scope.reviewers === undefined && assignments > scope.independentSections)
      return 'dependency';
    if (!candidate.independentJoin) return 'unchecked';
    if (!candidate.provenBenefit && !scope.reviewers) return 'unproven';
  }
  return undefined;
}

export function chooseReviewRoute(scope: ReviewRequirements, alternatives: readonly ReviewRoute[]) {
  if (alternatives.length > 16)
    return { chosen: undefined, judgments: [], reason: 'too-many-options' } as const;
  const judgments = Object.freeze(
    alternatives.map((option) => {
      const candidate = Object.freeze({ ...option });
      return Object.freeze({ candidate, reason: obstacle(candidate, scope) });
    }),
  );
  const eligible = judgments.filter((row) => !row.reason).map((row) => row.candidate);
  // Keep known deterministic inputs local. Otherwise compare end-to-end
  // forecasts through the verified join, then exposure, cost and starts.
  eligible.sort(
    (a, b) =>
      Number(b.kind === 'local') - Number(a.kind === 'local') ||
      a.durationMs - b.durationMs ||
      a.recipients - b.recipients ||
      a.microcents - b.microcents ||
      a.starts - b.starts,
  );
  const chosen = eligible[0];
  return Object.freeze({ chosen, judgments, reason: chosen?.kind ?? 'no-eligible-route' });
}
