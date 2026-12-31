import { budgetStatusLine, USAGE_HOLD } from '../render/usage-summary.js';
import type { BudgetPause, ChatBudget, CostPort, ParsedReportLine } from './report-port.js';

/** A check on a draft, before handing it to the send path. The authoritative
 * boundary in the serialized turn must still check again after any wait. */
export function pauseForBudget(
  cost: CostPort | undefined,
  show: (line: ParsedReportLine) => void,
  review?: () => void,
  retain?: () => void,
  refused?: BudgetPause,
): boolean {
  const check = cost?.checkBudget;
  if (!check) return false;
  const current = refused ?? budgetReading(() => check('submit'));
  if (current.kind === 'off' || current.kind === 'available') return false;
  retain?.();
  show({ kind: 'cost', budgetPause: { current, review } });
  return true;
}

export function budgetReading(check: () => ChatBudget): ChatBudget {
  try {
    return check();
  } catch {
    return { kind: 'hold', message: 'Cannot verify the token budget. Check the current settings.' };
  }
}

export function budgetLines(status: ChatBudget) {
  if (status.kind === 'hold' && status.message === USAGE_HOLD)
    return [USAGE_HOLD, 'Your message has not been sent.'];
  return [
    budgetStatusLine(status),
    'Your message has not been sent.',
    status.kind === 'off' || status.kind === 'available'
      ? 'Go back to your draft to send it when ready.'
      : 'Check the chat limit and any lower project or workspace limit.',
  ];
}
