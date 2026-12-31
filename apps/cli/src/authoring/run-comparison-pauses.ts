import {
  RunSuspensionReducer,
  BudgetAuthorizationStateSchema,
  type RunEvent,
  type GateTransition,
} from '@relavium/shared';

// A legacy companion may be the only witness. Missing amounts do not
// create grants. A present amount must satisfy the ordinary grant schema.
function consistentDecision(change: Exclude<GateTransition, { kind: 'paused' }>, event: RunEvent) {
  if (change.kind === 'human_decided')
    return (
      change.gate.allowance === undefined && change.event.approvedAmountMicrocents === undefined
    );
  if (event.type !== 'human_gate:resumed') return true;
  const allowance = change.gate.allowance;
  if (!allowance) return false;
  if (
    change.decision === 'approved' &&
    allowance.kind === 'frozen' &&
    event.approvedAmountMicrocents === undefined
  ) {
    return (
      allowance.quote.kind === 'quoted' && allowance.quote.quote.amount.kind === 'representable'
    );
  }
  return BudgetAuthorizationStateSchema.safeParse({
    state: 'decided',
    decision: change.decision,
    decidedBy: event.decidedBy,
    allowance,
    approvedAmountMicrocents: event.approvedAmountMicrocents,
  }).success;
}
interface Interval {
  readonly node: string;
  readonly budget: boolean;
  readonly from?: number;
  end?: { at: number; order: number; label: string };
}

/** Only report distinct logical decisions. The authority and its
 * compatibility events can describe the same budget pause three times.
 * Wall time includes restarts and concurrent work. It is never labor. */
export function recordedPauses(
  types: ReadonlyMap<string, string>,
  autoApproval: ReadonlyMap<string, number>,
) {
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
    if (event.type === 'run:paused') {
      // Inline decisions need no aggregate. A recorded park must name
      // exactly the open gates once each, independent of arrival order.
      const expected = new Set(replay.pendingGates(event.runId).map((gate) => gate.gateId));
      return (
        !event.pendingChildRunIds?.length &&
        event.gateIds.length === expected.size &&
        event.gateIds.every((id) => expected.delete(id))
      );
    }
    if (!change) return true;
    const { gateId, nodeId, isBudgetGate } = change.gate;
    const type = types.get(nodeId);
    if (
      !type ||
      (isBudgetGate ? type !== 'agent' || !running(nodeId) : type !== 'human_in_the_loop')
    )
      return false;
    if (!isBudgetGate && change.gate.allowance) return false;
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
      if (!consistentDecision(change, event)) return false;
      const decision = change.kind === 'budget_decided' ? change.decision : change.event.decision;
      const timeout =
        event.type === 'human_gate:resumed'
          ? event.decidedBy === 'timeout'
          : event.type === 'budget:authorization' &&
            event.authorization.state === 'decided' &&
            event.authorization.decidedBy === 'timeout';
      if (
        timeout &&
        (decision !== 'approved' ||
          change.gate.timeoutAction !== 'approve' ||
          change.gate.timeoutMs === undefined ||
          (!isBudgetGate && autoApproval.get(nodeId) !== change.gate.timeoutMs))
      )
        return false;
      const label = (timeout ? 'timeout - ' : '') + decision.replace('_', ' ');
      interval.end = { at, order: ++order, label };
    }
    return true;
  }
  function lines() {
    if (!intervals.size) return [];
    const result = ['Gates by first recorded event. Intervals can overlap.'];
    for (const { node, budget: isBudget, from, end } of intervals.values()) {
      const elapsed = from !== undefined && end && monotone ? end.at - from : undefined;
      const wait =
        elapsed !== undefined && Number.isSafeInteger(elapsed)
          ? elapsed + ' ms'
          : 'duration unknown';
      const outcome = end ? 'decision ' + end.order + ' - ' + end.label : 'no recorded decision';
      result.push(
        node +
          ' - ' +
          (isBudget ? 'budget' : 'authored') +
          (from === undefined ? ' opening unrecorded - ' : ' pause - ') +
          wait +
          ' - ' +
          outcome,
      );
    }
    return result;
  }
  return { observe, lines };
}
