import { RunSuspensionReducer, type RunEvent } from '@relavium/shared';

interface Interval {
  readonly node: string;
  readonly budget: boolean;
  readonly from?: number;
  end?: { at: number; order: number; label: string };
}

/** Only report distinct logical decisions. The authority and its
 * compatibility events can describe the same budget pause three times.
 * Wall time includes restarts and concurrent work. It is never labor. */
export function recordedPauses(types: ReadonlyMap<string, string>) {
  const replay = new RunSuspensionReducer();
  const intervals = new Map<string, Interval>();
  const budget = new Map<string, 'paused' | 'approved' | 'rejected'>();
  let order = 0;
  let last = -Infinity;
  let monotone = true;
  function observe(event: RunEvent, running: (id: string) => boolean) {
    // An approval permits a fresh start. It never completes the parked attempt.
    if (event.type === 'node:started' && budget.has(event.nodeId)) {
      if (budget.get(event.nodeId) !== 'approved') return false;
      budget.delete(event.nodeId);
    }
    if (
      (event.type === 'node:completed' || event.type === 'node:retrying') &&
      budget.has(event.nodeId)
    )
      return false;
    if (event.type === 'run:completed' && budget.size) return false;
    const at = Date.parse(event.timestamp);
    if (!Number.isSafeInteger(at) || at < last) monotone = false;
    last = at;
    const change = replay.apply(event);
    if (!change) return true;
    const { gateId, nodeId, isBudgetGate } = change.gate;
    const type = types.get(nodeId);
    if (
      !type ||
      (isBudgetGate ? type !== 'agent' || !running(nodeId) : type !== 'human_in_the_loop')
    )
      return false;
    if (isBudgetGate && change.kind === 'paused') {
      if (budget.has(nodeId) && !intervals.has(gateId)) return false;
      budget.set(nodeId, 'paused');
    } else if (change.kind === 'budget_decided') {
      if (budget.has(nodeId) && !intervals.has(gateId)) return false;
      budget.set(nodeId, change.decision);
    }
    const prior = intervals.get(gateId);
    if (prior && (prior.budget !== isBudgetGate || prior.node !== nodeId)) return false;
    const interval: Interval = prior ?? {
      node: nodeId,
      budget: isBudgetGate,
      ...(change.kind === 'paused' ? { from: at } : {}),
    };
    intervals.set(gateId, interval);
    if (change.kind !== 'paused') {
      const decision = change.kind === 'budget_decided' ? change.decision : change.event.decision;
      const timeout =
        event.type === 'human_gate:resumed'
          ? event.decidedBy === 'timeout'
          : event.type === 'budget:authorization' &&
            event.authorization.state === 'decided' &&
            event.authorization.decidedBy === 'timeout';
      const label = (timeout ? 'timeout - ' : '') + decision.replace('_', ' ');
      interval.end = { at, order: ++order, label };
    }
    return true;
  }
  function lines() {
    if (!intervals.size) return [];
    const result = ['Recorded pauses in opening order. Intervals can overlap.'];
    for (const { node, budget: isBudget, from, end } of intervals.values()) {
      const elapsed = from !== undefined && end && monotone ? end.at - from : undefined;
      const wait =
        elapsed !== undefined && Number.isSafeInteger(elapsed)
          ? elapsed + ' ms'
          : 'duration unknown';
      const outcome = end ? 'decision ' + end.order + ' - ' + end.label : 'no recorded decision';
      result.push(
        node + ' - ' + (isBudget ? 'budget' : 'authored') + ' pause - ' + wait + ' - ' + outcome,
      );
    }
    return result;
  }
  return { observe, lines };
}
