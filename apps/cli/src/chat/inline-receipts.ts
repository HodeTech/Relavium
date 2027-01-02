import {
  buildRunPlan,
  type InlineWorkflowNodeStatus as Row,
  type WorkflowDefinition,
} from '@relavium/core';
import type { RunEvent, RunFailedEvent } from '@relavium/shared';
import { readDetail } from '../render/workflow-remedy.js';
import { sanitizeUntrustedInline } from '../render/sanitize.js';

type Stop = NonNullable<Row['stoppedBy']>;
type Settlement = Extract<RunEvent, { type: 'node:completed' | 'node:failed' | 'node:retrying' }>;

// Retain only the bounded facts. An absent terminal is not a skip. A
// cancelled sibling may settle earlier than the node which stopped it.
function observation(event: Settlement) {
  const lastTool =
    event.type === 'node:retrying' || event.toolActivityTruncated
      ? undefined
      : event.toolActivity?.at(-1)?.toolId;
  return {
    ...(event.attemptNumber || event.evidence || event.type === 'node:failed'
      ? { attemptNumber: event.attemptNumber ?? 1 }
      : {}),
    ...(event.evidence ? { evidence: event.evidence } : {}),
    ...(lastTool && sanitizeUntrustedInline(lastTool) === lastTool ? { lastTool } : {}),
  };
}

export class InlineReceipts {
  readonly #rows = new Map<string, Row>();
  observe(event: RunEvent): void {
    switch (event.type) {
      case 'node:started':
        this.#rows.set(event.nodeId, {
          nodeId: event.nodeId,
          status: 'unsettled',
          attemptNumber: event.attemptNumber ?? 1,
        });
        break;
      case 'node:completed':
        this.#rows.set(event.nodeId, {
          nodeId: event.nodeId,
          status: 'completed',
          ...observation(event),
        });
        break;
      case 'node:skipped':
        this.#rows.set(event.nodeId, {
          nodeId: event.nodeId,
          status: 'skipped',
          skipReason: event.reason,
        });
        break;
      case 'node:retrying':
      case 'node:failed': {
        const failedStatus = event.error.code === 'cancelled' ? 'cancelled' : 'failed';
        this.#rows.set(event.nodeId, {
          nodeId: event.nodeId,
          status: event.type === 'node:retrying' ? 'unsettled' : failedStatus,
          ...observation(event),
          code: event.error.code,
          retryable: event.error.retryable,
        });
        break;
      }
    }
  }
  finish(
    definition: WorkflowDefinition,
    stop: Stop | undefined,
    initiator?: string,
  ): readonly Row[] {
    // The admitted graph also includes implicit references and control
    // edges. Only rebuild it when the run left unstarted nodes.
    const spec = definition.workflow;
    const plan = spec.nodes.some(({ id }) => !this.#rows.has(id))
      ? buildRunPlan(definition)
      : undefined;
    const result: Row[] = [];
    const addRow = (id: string) => {
      const row = this.#rows.get(id);
      const stoppedBy = stop ?? 'unknown';
      if (!row) {
        const waiting = plan?.vertices.get(id)?.dependencies.filter((parent) => {
          const status = this.#rows.get(parent)?.status;
          return status !== 'completed' && status !== 'skipped';
        });
        result.push({
          nodeId: id,
          status: 'not-started',
          stoppedBy,
          ...(waiting?.length ? { waitingFor: waiting.slice(0, 8) } : {}),
          ...(waiting && waiting.length > 8 ? { moreDependencies: waiting.length - 8 } : {}),
        });
      } else if (
        (row.status === 'failed' || row.status === 'cancelled') &&
        row.nodeId === initiator
      ) {
        // A provider cancellation can itself have failed the run. The
        // engine's named cause takes precedence over the node's code.
        result.unshift({ ...row, status: 'failed', failure: 'initiating' });
      } else if (row.status === 'failed') {
        result.push({ ...row, failure: initiator ? 'independent' : 'unattributed' });
      } else if (row.status === 'cancelled') {
        result.push({ ...row, failure: 'cancelled', stoppedBy });
      } else if (row.status === 'unsettled') result.push({ ...row, stoppedBy });
      else result.push(row);
    };
    for (const { id } of spec.nodes) addRow(id);
    return result;
  }
}

// Never embed a provider message, tool arguments or a path in a failure hint.
export function inlineFailure(failed: RunFailedEvent, rows: readonly Row[]): string {
  const first = rows.find((row) => row.failure === 'initiating');
  const code = failed.error.code;
  const label = first
    ? 'Task ' +
      sanitizeUntrustedInline(first.nodeId).slice(0, 128) +
      ' (attempt ' +
      String(first.attemptNumber ?? 1) +
      ')'
    : 'The inline workflow';
  if (first?.evidence?.readGap && code === 'validation')
    return label + ' failed. ' + readDetail(first.evidence);
  const deployment = first?.evidence?.deploymentIndex;
  if (deployment !== undefined)
    return (
      label +
      ' failed. Review the saved deployment for ' +
      (deployment === 0 ? 'the primary model' : 'fallback ' + String(deployment)) +
      ' before continuing.'
    );
  switch (first?.evidence?.cause) {
    case 'route_admission_limit':
      return label + ' failed. Review the price and token limits for this exact provider route.';
    case 'route_request_limit':
      return label + ' exceeds the approved route limit. Shorten the prompt or lower max_tokens.';
    case 'route_usage_limit':
      return 'internal: The provider reported token usage above the approved route limits.';
  }
  const remedy = () => {
    if (first?.evidence?.cause === 'response_call_limit')
      return 'Too many tool calls in one response. Request smaller batches.';
    switch (code) {
      case 'budget_exceeded':
        return 'Review /cost before starting another run.';
      case 'context_overflow':
        return 'Split the input into smaller tasks.';
      case 'provider_auth':
        return 'Check the selected connection.';
      case 'turn_limit':
        return 'Split the work into smaller tasks.';
      default:
        return 'Review the settled tasks in /activity before trying again.';
    }
  };
  return label + ' failed (' + code + '). ' + remedy();
}
