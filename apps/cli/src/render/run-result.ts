import type { HumanGatePausedEvent } from '@relavium/shared';
import {
  budgetIdentifier,
  budgetPromptLabel,
  budgetResumeHints,
  type BudgetPromptContext,
} from '../gate/budget.js';
import { humanGateResumeHints } from '../gate/pending.js';
import { displayRunId, relaviumRunCommand } from './run-command-text.js';
import { RUN_WORD } from './run-words.js';
import { sanitizeInline } from './sanitize.js';

interface End {
  readonly outcome: 'completed' | 'failed' | 'cancelled' | 'paused';
  readonly errorCode?: string;
  readonly dispatchBlocked?: boolean;
  readonly pausedGateIds?: readonly string[];
}
export interface GateNotice {
  readonly runId: string;
  readonly gateId: string;
  readonly nodeId: string;
  readonly gateType?: HumanGatePausedEvent['gateType'];
  readonly allowance?: BudgetPromptContext;
}

const shown = 8;

/** A node waiting for input does not park the run. Only the aggregate
 * event identifies outstanding gates. Never infer a decision from the
 * existence of a gate, or completion from the end of a stream. */
export function runHeadline(end: End | undefined, separator = ' - ') {
  if (!end) return 'run ' + RUN_WORD.ended;
  let line = 'run ' + RUN_WORD[end.outcome];
  if (end.outcome === 'failed' && end.errorCode !== undefined)
    line += ' (' + sanitizeInline(end.errorCode) + ')';
  if (end.outcome === 'paused') {
    if (end.dispatchBlocked) return line + separator + 'model admission needs review';
    const ids = end.pausedGateIds ?? [];
    if (ids.length) line += ' at gate ' + ids.slice(0, shown).map(budgetIdentifier).join(', ');
  }
  return line;
}

export function runContinuation(
  runId: string,
  end: End | undefined,
  notices: readonly GateNotice[],
  plain: boolean,
) {
  const prefix = '  run id ' + displayRunId(runId) + (plain ? ' - ' : ' — ');
  const status = relaviumRunCommand('status', runId);
  if (end && end.outcome !== 'paused')
    return [prefix + 'replay with ' + relaviumRunCommand('logs', runId)];
  if (end?.dispatchBlocked)
    return [prefix + 'work retained. Check it with ' + status + ' before continuing'];
  const lines = [prefix + 'check it with ' + status];
  const ids = end?.pausedGateIds;
  if (!ids?.length) return lines;
  const lookup = new Map<string, GateNotice | null>();
  for (const gate of notices)
    if (gate.runId === runId) lookup.set(gate.gateId, lookup.has(gate.gateId) ? null : gate);
  for (const id of ids.slice(0, shown)) {
    const gate = lookup.get(id);
    const label = '    ' + budgetIdentifier(id) + ' - ';
    if (gate?.allowance)
      lines.push(
        label +
          budgetPromptLabel(gate.allowance) +
          '. ' +
          budgetResumeHints(runId, id, gate.allowance, 'describe').join(' '),
      );
    else if (gate?.gateType)
      lines.push(
        label +
          'Human gate. ' +
          humanGateResumeHints(runId, id, gate.gateType, 'describe').join(' '),
      );
    else lines.push(label + 'Check the recorded gate type and choices in status.');
  }
  if (ids.length > shown)
    lines.push('    ' + String(ids.length - shown) + ' more gates. Inspect all with ' + status);
  return lines;
}
