import { deliveryRemedy, readDetail } from '../workflow-remedy.js';
import {
  isUsageCoverageComplete,
  TOOL_ACTIVITY_TOOL_ID_PATTERN,
  type WorkflowAttemptEvidence,
} from '@relavium/shared';

import { clipLine } from './sheet-frame.js';
import { sanitizeUntrustedInline } from '../sanitize.js';
import type { RunViewState } from './run-view-model.js';

const SEND = {
  'not-invoked': 'Model not invoked',
  invoked: 'Call started, response unconfirmed',
  received: 'Model response received',
  unknown: 'Model call unconfirmed',
} satisfies Record<WorkflowAttemptEvidence['send'], string>;

function label(id: string): string {
  if (!TOOL_ACTIVITY_TOOL_ID_PATTERN.test(id)) return '[withheld]';
  const text = sanitizeUntrustedInline(id);
  return clipLine(text, 30, '...');
}

function attemptUsage({ usageCoverage: coverage }: WorkflowAttemptEvidence): string {
  if (!coverage || coverage.unverified) return 'attempt usage unverified';
  if (coverage.pendingInvocations || coverage.unknownCalls) return 'attempt usage incomplete';
  return 'attempt usage complete';
}

function nextAction(code: string, evidence?: WorkflowAttemptEvidence): string {
  if (code === 'effect_needs_attention')
    return 'Do not retry. Inspect the target and resolve the effect record.';
  if (evidence?.cause === 'route_request_limit') return 'Shorten the prompt or lower max_tokens.';
  if (evidence?.cause === 'route_admission_limit')
    return 'Check connection pricing and token limits.';
  if (evidence?.cause === 'route_usage_limit') return 'Check reported usage before repeating work.';
  if (
    evidence?.send === 'unknown' ||
    evidence?.send === 'invoked' ||
    (evidence?.usageCoverage && !isUsageCoverageComplete(evidence.usageCoverage))
  )
    return evidence.stage === 'tools' || evidence.stage === 'correction'
      ? 'Check provider activity and billing first. Check the tool inputs and results.'
      : 'Check provider activity and billing before repeating work.';
  const delivery = deliveryRemedy(evidence);
  if (delivery) return delivery;
  const read = evidence?.readGap && readDetail(evidence);
  if (read) return read;
  if (evidence?.deploymentIndex !== undefined && evidence.stage !== 'validation')
    return evidence.deploymentIndex === 0
      ? 'Review the primary model connection.'
      : 'Review the connection for fallback ' + String(evidence.deploymentIndex) + '.';
  if (evidence?.stage === 'admission') return 'Check model access and run limits.';
  if (evidence?.stage === 'tools' || evidence?.stage === 'correction')
    return 'Check the tool inputs, permissions and recorded results.';
  if (evidence?.stage === 'validation')
    return 'Compare the result with the required output format.';
  return 'Inspect the run log before repeating work.';
}

/** Use only the terminal's named cause. Sibling failures can arrive on either
 * side of that event's node failure. Keep each row inside the 80-column rail. */
export function runFailureRows(state: RunViewState, plain: boolean): string[] {
  const summary = state.summary;
  if (summary?.outcome !== 'failed' || !summary.failedNodeId || !summary.errorCode) return [];
  const id = summary.failedNodeId;
  const code = summary.errorCode;
  const separator = plain ? ' | ' : ' · ';
  const rows = ['Failed at ' + label(id) + separator + label(code)];
  const node = state.nodes[id];
  const failure = node?.status === 'failed' && node.errorCode === code ? node.failure : undefined;
  if (node && failure) {
    const appendFailureDetails = () => {
      const { evidence, retryable, lastTool } = failure;
      const attempt = Number.isSafeInteger(node.attempt) ? String(node.attempt) : 'unknown';
      rows.push(
        [
          'Attempt ' + attempt,
          evidence.stage,
          retryable ? 'error marked retryable' : 'not retryable',
        ].join(separator),
        SEND[evidence.send] + separator + attemptUsage(evidence),
      );
      if (evidence.cause) rows.push('Stopped at ' + evidence.cause.replaceAll('_', ' '));
      if (lastTool) rows.push('Last tool ' + label(lastTool));
      const output = [];
      if (evidence.delivery) output.push('Output ' + evidence.delivery);
      if (evidence.stopReason) output.push('Stop reason ' + evidence.stopReason);
      if (output.length) rows.push(output.join(separator));
    };
    appendFailureDetails();
  }
  rows.push(nextAction(code, failure?.evidence));
  return rows;
}
