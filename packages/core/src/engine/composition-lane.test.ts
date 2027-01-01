import { describe, it, expect } from 'vitest';
import { prepareOutputCapPlan } from '@relavium/llm';
import type { Budget } from '@relavium/shared';
import {
  BudgetGovernor,
  BudgetExceededError,
  BudgetPauseError,
  type GovernorEventDraft,
} from './budget-governor.js';
import { CompositionLane } from './composition-lane.js';
import type { TextPreEgressInfo } from './agent-turn.js';

const candidate = {
  provider: 'anthropic',
  model: 'claude-haiku-4-5',
  endpoint: 'official',
  maxTokens: 40,
  providerOptions: undefined,
} as const;
const info: TextPreEgressInfo = {
  ...candidate,
  route: 'text',
  inputTokensEstimate: 20,
  maxTokensEstimate: undefined,
  outputCapPlan: prepareOutputCapPlan(candidate),
};
let index = 0;
function create(
  parent?: CompositionLane,
  limit = 1,
  action: Budget['on_exceed'] = 'fail',
  cap: number | null = 1000000000,
) {
  const runId = '517c8c69-3820-404f-8cdc-' + String(++index).padStart(12, '0');
  const events: GovernorEventDraft[] = [];
  const governor = new BudgetGovernor({
    budget: { ...(cap === null ? {} : { max_cost_microcents: cap }), on_exceed: action },
    emit: (e) => {
      events.push(e);
      return Promise.resolve();
    },
  });
  let current = true;
  const lane = new CompositionLane(
    { runId, limit, governor, current: () => current, pause: action === 'pause_for_approval' },
    parent,
  );
  return {
    lane,
    runId,
    governor,
    events,
    revoke: () => {
      current = false;
    },
  };
}
const request = (lane: CompositionLane, signal = new AbortController().signal) =>
  lane.admit(info, { signal, current: () => true });
async function cost() {
  const { lane } = create();
  const attempt = await request(lane);
  attempt.release();
  if (!attempt.reservedMicrocents) throw new Error('No estimate.');
  return attempt.reservedMicrocents;
}
describe('one physical request across nested workflow owners', () => {
  it('joins three levels under one slot, drains cancelled waiters and fences revoked grants', async () => {
    const parent = create(),
      child = create(parent.lane),
      grandchild = create(child.lane),
      sibling = create(parent.lane);
    const first = await request(grandchild.lane);
    const stop = new AbortController();
    const second = request(sibling.lane, stop.signal);
    const next = request(sibling.lane);
    stop.abort();
    await expect(second).rejects.toThrow();
    sibling.revoke();
    first.release();
    await expect(next).rejects.toThrow();
    (await request(parent.lane)).release();
  });
  it('keeps the last reservation visible to siblings and releases precisely once', async () => {
    const price = await cost();
    const parent = create(undefined, 2, 'fail', price);
    const left = create(parent.lane),
      right = create(parent.lane);
    const [a, b] = await Promise.allSettled([request(left.lane), request(right.lane)]);
    if (a.status !== 'fulfilled') throw new Error('First request lost');
    expect(b.status).toBe('rejected');
    a.value.release();
    const held = await request(right.lane);
    a.value.settle(price);
    held.settle(price);
    held.release();
    expect(parent.governor.realizedCostMicrocents).toBe(price);
    expect(left.governor.realizedCostMicrocents).toBe(0);
    await expect(request(left.lane)).rejects.toBeInstanceOf(BudgetExceededError);
  });
  it('applies failure before pause, keeps both warnings and records uncertain spend only at its origin', async () => {
    const root = create(undefined, 2, 'pause_for_approval', 1);
    const fail = create(root.lane, 1, 'fail', 1);
    await expect(request(fail.lane)).rejects.toBeInstanceOf(BudgetExceededError);
    await expect(request(root.lane)).rejects.toBeInstanceOf(BudgetPauseError);
    const parent = create(undefined, 2, 'warn', 1),
      child = create(parent.lane, 1, 'warn', 1);
    const first = await request(child.lane);
    first.settleAtReservedEstimate();
    first.settleAtReservedEstimate();
    (await request(parent.lane)).settleAtReservedEstimate();
    await Promise.all([parent.governor.flushCommitments(), child.governor.flushCommitments()]);
    for (const owner of [parent, child]) {
      expect(owner.events.some((e) => e.type === 'budget:warning')).toBe(true);
      expect(owner.events.filter((e) => e.type === 'budget:estimate_committed')).toMatchObject([
        { cumulativeConservativeMicrocents: first.reservedMicrocents },
      ]);
    }
  });
  it('persists one estimate at an uncapped origin and restores it under its capped ancestor', async () => {
    const price = await cost();
    const parent = create(undefined, 1, 'fail', price);
    const child = create(parent.lane, 1, 'fail', null);
    const admission = await request(child.lane);
    expect(admission.reservedMicrocents).toBe(price);
    admission.settleAtReservedEstimate();
    await child.governor.flushCommitments();
    expect(child.events.filter((e) => e.type === 'budget:estimate_committed')).toMatchObject([
      { cumulativeConservativeMicrocents: price },
    ]);
    expect(parent.events.some((e) => e.type === 'budget:estimate_committed')).toBe(false);
    const reopened = create(undefined, 1, 'fail', price);
    reopened.governor.restoreDescendantUsage(0, child.governor.conservativeCostMicrocents);
    await expect(request(create(reopened.lane).lane)).rejects.toBeInstanceOf(BudgetExceededError);
  });
  it('charges a restored descendant once and retains uncertain usage through the next check', async () => {
    const price = await cost();
    const parent = create(undefined, 1, 'fail', price * 2);
    parent.governor.restoreDescendantUsage(1, price - 1);
    parent.governor.updateCost(0);
    const admission = await request(create(parent.lane).lane);
    admission.settleAtReservedEstimate();
    await expect(request(parent.lane)).rejects.toBeInstanceOf(BudgetExceededError);
  });
});
