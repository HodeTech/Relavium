import type { RunHistoryReader } from '@relavium/db';
import type {
  HostedExitFact,
  HostedLaunch,
  HostedLegEnd,
  HostedRefusal,
} from '../home/run-host.js';
import { safetyRank, type WorkflowSafetyExit } from '../process/exit-observations.js';
import { formatUsdExact } from '../render/notation.js';

/** Private hosts are short lived. Keep the strongest notice across chat swaps.
 * The hosted lifetime remains the sole publisher of the actual exit code. */
export class PrivateExitReport {
  #rank = 0;
  get abandoned() {
    return this.#abandoned !== undefined;
  }
  #safety: HostedExitFact | undefined;
  #abandoned: HostedExitFact | undefined;
  observe(facts: readonly HostedExitFact[], safety: WorkflowSafetyExit | undefined) {
    for (const fact of facts) {
      if (fact.kind === 'abandoned') this.#abandoned = fact;
      else if (safetyRank(safety) > this.#rank) {
        this.#rank = safetyRank(safety);
        this.#safety = fact;
      }
    }
  }
  facts(): readonly HostedExitFact[] {
    return [this.#safety, this.#abandoned].filter((fact) => fact !== undefined);
  }
}

export const PRIVATE_WORKFLOW_SCOPE = [
  'Private text v2 - official models only.',
  'No tools or media. Legacy runs unchanged.',
  'Held? Restore original folder and routes.',
  'Or abandon, then review a new run.',
] as const;

const refusals: Record<HostedRefusal, string> = {
  busy: 'Another workflow is active.',
  closing: 'The session is closing.',
  other_project: 'Return to the original workspace.',
  directory_changed: 'Restore the reviewed workspace.',
  stopped: 'Stopped before launch.',
  unavailable: 'Private execution is unavailable in this session.',
  rejected: 'Check the original workspace, model access, spending limit and latest decision.',
};
export function privateRefusal(result: Exclude<HostedLaunch, { kind: 'started' }>): string {
  return result.kind === 'settled'
    ? 'Workflow already settled. Refresh /author.'
    : 'Workflow did not start. ' + refusals[result.reason] + ' Review /author.';
}
export function privateOutcome(end: HostedLegEnd, held = false): string {
  const { terminal } = end;
  return [
    held ? 'Private workflow paused before dispatch.' : terminal.headline,
    held
      ? 'Review the blocked request or abandon it in /author.'
      : terminal.remedy?.replaceAll('/workflows', '/author'),
    end.fault
      ? 'The workflow host reported a fault. Check its recorded state before retrying.'
      : undefined,
    end.retirement === 'retained' ? 'Cleanup is unconfirmed. Do not restart.' : undefined,
    'Inspect private work and costs in /author.',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Keep model and charge evidence for inspected attempts only. A successful
 * workflow lifecycle does not imply complete text delivery. */
export function privateDelivery(
  reader: Pick<RunHistoryReader, 'visitRunEventsForReplay'>,
  runId: string,
  expectedOutput?: string,
) {
  let verified = false;
  let warning: string | undefined;
  const lines: string[] = [];
  let omitted = 0;
  const agents = new Set<string>();
  const add = (line: string) => {
    if (lines.length < 512) lines.push(line);
    else omitted++;
  };
  reader.visitRunEventsForReplay(runId, (event) => {
    if (expectedOutput && event.type === 'run:completed')
      verified = JSON.stringify(event.outputs) === expectedOutput;
    if (event.type === 'node:started' && event.nodeType === 'agent') agents.add(event.nodeId);
    if (event.type === 'cost:attempt_settled') {
      add(
        [
          event.nodeId,
          event.model,
          event.priced === false ? 'unpriced' : formatUsdExact(event.costMicrocents),
        ].join(' - '),
      );
    } else if (event.type === 'cost:usage_disposition') {
      add([event.nodeId, event.model, event.disposition.kind].join(' - '));
    } else if (
      (event.type === 'node:completed' ||
        event.type === 'node:failed' ||
        event.type === 'node:retrying') &&
      agents.has(event.nodeId)
    ) {
      const evidence = event.evidence;
      const delivery = evidence?.delivery;
      const model = event.type === 'node:completed' ? event.tokensUsed.model : undefined;
      if (event.type === 'node:completed' && delivery !== 'visible' && delivery !== 'structured')
        warning ??= 'Check response - ' + (delivery ?? 'delivery unverified');
      else if (
        event.type === 'node:completed' &&
        (evidence?.stopReason !== 'stop' ||
          evidence.send !== 'received' ||
          evidence.stage !== 'generation' ||
          evidence.cause !== undefined)
      )
        warning ??= 'Check response - finish unconfirmed';
      add(
        [
          event.nodeId + ' #' + String(event.attemptNumber ?? 1),
          event.type.slice(5),
          model,
          delivery,
          evidence?.stopReason,
          evidence?.requestEvidence ? 'effort ' + evidence.requestEvidence.effort : undefined,
          evidence?.requestEvidence
            ? 'adapter output limit ' + String(evidence.requestEvidence.outputTokens)
            : undefined,
        ]
          .filter(Boolean)
          .join(' - '),
      );
    }
  });
  if (omitted) lines.push(String(omitted) + ' more records in run history.');
  return { warning, lines, verified };
}
