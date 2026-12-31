import { WorkflowAttemptEvidenceSchema, type WorkflowAttemptEvidence } from '@relavium/shared';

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
  if (
    evidence?.stage === 'validation' &&
    evidence.send === 'received' &&
    evidence.stopReason === undefined
  )
    return 'Finish unconfirmed. Check the attempt before using this answer.';
  return undefined;
}

// Keep completed attempts comparable on the live, history and shell surfaces.
export function deliveryReceipt(evidence: unknown): {
  deliveryLines?: readonly string[];
  deliveryLabel?: string;
} {
  const checked = WorkflowAttemptEvidenceSchema.safeParse(evidence);
  if (!checked.success) return {};
  const { requestEvidence: adapter, send, delivery, stopReason } = checked.data;
  return {
    deliveryLabel: (delivery ?? 'unknown') + ' / ' + (stopReason ?? 'finish unknown'),
    deliveryLines: [
      'Response ' +
        send +
        ' / output ' +
        (delivery ?? 'unknown') +
        ' / finish ' +
        (stopReason ?? 'unknown'),
      adapter
        ? 'Adapter effort ' + adapter.effort + ' / output limit ' + String(adapter.outputTokens)
        : 'Adapter settings unknown',
    ],
  };
}
