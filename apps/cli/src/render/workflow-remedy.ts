import type { WorkflowAttemptEvidence } from '@relavium/shared';

// A received answer can fail independently of a healthy route. Check
// outstanding effects and uncertain usage first on either host.
export function deliveryRemedy(evidence: WorkflowAttemptEvidence | undefined): string | undefined {
  if (evidence?.stopReason === 'length' || evidence?.delivery === 'truncated')
    return 'Review the output limit and split the task if needed.';
  if (
    evidence?.stage === 'validation' &&
    ['missing', 'reasoning-only', 'whitespace'].includes(evidence.delivery ?? '')
  )
    return 'No usable answer. Inspect the attempt before starting another run.';
  if (evidence?.stage === 'validation' && evidence.delivery === 'refused')
    return 'Answer refused. Review the request before continuing.';
  return undefined;
}
