import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BudgetGovernor, ReviewWindow } from '@relavium/core';
import { prepareOutputCapPlan } from '@relavium/llm';
import { DelegationTree } from '../delegation/host.js';
import { ComparisonRun, type ComparisonPort, type ComparisonCall } from './comparison-run.js';

const identity = {
  provider: 'anthropic',
  model: 'claude-sonnet-4-6',
  maxTokens: 100,
  providerOptions: undefined,
  endpoint: 'official',
} as const;
const seat = 1000000;
const request = {
  ...identity,
  route: 'text' as const,
  outputCapPlan: prepareOutputCapPlan(identity),
  inputTokensEstimate: 0,
  maxTokensEstimate: undefined,
};
const table = Array.from(
  { length: 6 },
  (_, i) => 's' + Math.floor(i / 2) + ' m' + i + ' v1 ms 1 ' + (i === 2 ? 2 : 1),
).join('\n');
function setup(
  options: {
    replacement?: string;
    gap?: string;
    bad?: string;
    uncertain?: string;
    tree?: DelegationTree;
    window?: ReviewWindow;
    delay?: number;
    current?: () => boolean;
  } = {},
) {
  const requests: string[] = [];
  const tree = options.tree ?? new DelegationTree(2);
  const window = options.window ?? new ReviewWindow(2);
  const root = new BudgetGovernor({
    budget: { max_cost_microcents: seat * 10, on_exceed: 'fail' },
    emit: () => Promise.resolve(),
  });
  let peak = 0;
  const dispatch = vi.fn(async ({ preEgress, lease, row }: ComparisonCall) => {
    const accepted = await preEgress(request);
    if (!accepted) throw new Error('missing reservation');
    requests.push(lease.position);
    peak = Math.max(peak, tree.active);
    await new Promise((resolve) =>
      setTimeout(resolve, options.delay ?? (row.member === 'm3' ? 40 : 5)),
    );
    const unknown = options.uncertain === row.member;
    if (unknown) accepted.settleAtReservedEstimate();
    else accepted.settle(101);
    const response =
      row.member === options.bad
        ? 'broken'
        : row.member +
          ' v1 ms ' +
          (row.member === options.gap && !lease.repair
            ? 'missing'
            : String(row.value) + ' ' + (row.value === row.baseline ? 'equal' : 'different'));
    return {
      status: 'completed' as const,
      notSent: false,
      usageComplete: !unknown,
      costMicrocents: unknown ? 0 : 101,
      text: response,
      clipped: false,
    };
  });
  const host: ComparisonPort = {
    quote: {
      provider: identity.provider,
      model: identity.model,
      attempts: 6 + Number(!!options.replacement),
      close: 0,
      perAttempt: seat,
    },
    tree,
    window,
    reserve: root.reserveReview.bind(root),
    residents: 2,
    deadline: Date.now() + 300000,
    attemptMs: 30000,
    now: Date.now,
    current: options.current ?? (() => true),
    dispatch,
  };
  const begin = () => {
    const run = ComparisonRun.start(host, table, options.replacement);
    if (!run) throw new Error('comparison not admitted');
    return run;
  };
  return { host, root, requests, begin, tree, window, peak: () => peak, dispatch };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
});
afterEach(() => {
  vi.useRealTimers();
});

it.each([undefined, 'm1', 'm3'])(
  'keeps six local positions with only the approved repair %s',
  async (replacement) => {
    const rig = setup({ ...(replacement ? { replacement } : {}), gap: 'm3' });
    const run = rig.begin();
    const updates: number[] = [];
    run.subscribe(() => {
      updates.push(run.inspect().supported);
    });
    for (let i = 0; i < 60; i++) run.wake();
    await vi.advanceTimersByTimeAsync(30);
    expect(rig.requests.slice(0, 3)).toEqual(['m0', 'm2', 'm4']);
    expect(run.inspectRow('m0')?.report).toEqual(run.inspectRow('m0')?.report);
    expect(run.inspect().supported).toBe(5);
    expect(run.inspect().active).toBe(1);
    expect(run.inspectRow('m3')?.report).toBeUndefined();
    await vi.advanceTimersByTimeAsync(100);
    const fixed = replacement === 'm3';
    const count = fixed ? 7 : 6;
    expect(rig.requests).toHaveLength(count);
    expect(new Set(rig.requests).size).toBe(6);
    expect(rig.peak()).toBe(2);
    expect(rig.root.exposureMicrocents).toBe(count * 101);
    expect(run.inspect()).toMatchObject({
      finished: true,
      required: 6,
      supported: fixed ? 6 : 5,
      attempts: count,
      spent: count * 101,
      remaining: 0,
      complete: fixed,
      gaps: fixed ? [] : ['m3'],
      differences: ['m2'],
      disputes: [],
    });
    expect(updates).toContain(5);
    expect(rig.tree.active).toBe(0);
    expect(rig.window.active).toBe(0);
    run.close();
    expect(run.inspectRow('m0')).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('keeps the operator result independent of malformed replies and repeated view events', async () => {
  const rig = setup({ bad: 'm3', replacement: 'm3' });
  const run = rig.begin();
  await vi.advanceTimersByTimeAsync(200);
  for (let i = 0; i < 30; i++) {
    run.wake();
    run.inspectRow('m0');
  }
  expect(run.inspect()).toMatchObject({
    disputes: ['m3'],
    supported: 5,
    complete: false,
    finished: true,
  });
  expect(rig.requests).toHaveLength(6);
  run.close();
});

it('shares a request window across chats and counts cancelled readers until teardown', async () => {
  const window = new ReviewWindow(2);
  const a = setup({ window, delay: 40 }),
    b = setup({ window });
  const first = a.begin(),
    second = b.begin();
  await vi.advanceTimersByTimeAsync(5);
  expect(a.requests).toHaveLength(2);
  expect(second.inspect()).toMatchObject({ reason: 'request limit', active: 0 });
  expect(b.requests).toHaveLength(0);
  expect(first.stop()).toBe(true);
  expect(first.stop()).toBe(false);
  second.wake();
  await vi.advanceTimersByTimeAsync(10);
  expect(window.active).toBe(2);
  expect(a.tree.active).toBe(2);
  expect(b.requests).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(30);
  expect(window.active).toBe(0);
  expect(a.tree.active).toBe(0);
  expect(first.inspect()).toMatchObject({ finished: true, supported: 0, spent: 202 });
  // No notification from the other chat.
  await vi.advanceTimersByTimeAsync(1100);
  expect(second.inspect().complete).toBe(true);
  first.close();
  second.close();
  expect(vi.getTimerCount()).toBe(0);
});

it('observes the parent tree and keeps independent controls through late settlement', async () => {
  const tree = new DelegationTree(1);
  expect(tree.admit()).toBe(true);
  const rig = setup({ tree, delay: 100 });
  const run = rig.begin();
  await vi.advanceTimersByTimeAsync(1);
  expect(run.inspect().reason).toBe('agent limit');
  tree.release();
  await vi.advanceTimersByTimeAsync(1000);
  expect(rig.requests).toHaveLength(1);
  expect(run.hold('starts', true)).toBe(true);
  expect(run.hold('spending', true)).toBe(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(run.inspect()).toMatchObject({
    supported: 1,
    active: 0,
    spent: 101,
    reason: 'spending paused',
  });
  run.hold('spending', false);
  await vi.advanceTimersByTimeAsync(100);
  expect(run.inspect().reason).toBe('new agents paused');
  run.hold('starts', false);
  await vi.advanceTimersByTimeAsync(800);
  expect(rig.peak()).toBe(1);
  expect(run.inspect().complete).toBe(true);
  run.close();
});

it('fences unconfirmed cost and counts later receipts without new work', async () => {
  const rig = setup({ uncertain: 'm0', replacement: 'm0' });
  const run = rig.begin();
  await vi.advanceTimersByTimeAsync(100);
  expect(rig.requests).toHaveLength(2);
  expect(run.inspect()).toMatchObject({
    spent: 101,
    uncertain: true,
    stopped: true,
    reason: 'usage unknown',
    complete: false,
  });
  expect(rig.root.conservativeCostMicrocents).toBeGreaterThan(0);
  run.close();
});

it('expires while paused without spending or renewing the original approval', async () => {
  const rig = setup();
  const run = rig.begin();
  run.hold('spending', true);
  await vi.advanceTimersByTimeAsync(300001);
  expect(run.inspect()).toMatchObject({
    finished: true,
    supported: 0,
    stopped: true,
    reason: 'expired',
  });
  expect(run.hold('spending', false)).toBe(false);
  expect(rig.requests).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it('removes the view on withdrawal and never reuses the old approval', async () => {
  let valid = true;
  const rig = setup({ current: () => valid });
  const run = rig.begin();
  await vi.advanceTimersByTimeAsync(8);
  expect(run.inspectRow('m0')?.report).toBeDefined();
  valid = false;
  expect(run.inspectRow('m0')).toBeUndefined();
  valid = true;
  await vi.advanceTimersByTimeAsync(100);
  expect(run.inspect()).toMatchObject({
    finished: true,
    history: [],
    positions: [],
    supported: 0,
    reason: 'withdrawn',
  });
  expect(rig.requests).toHaveLength(4);
  expect(rig.root.exposureMicrocents).toBe(404);
});

it('refuses an unsupported envelope before claiming any child', () => {
  const rig = setup();
  for (const change of [
    { current: () => false },
    { residents: 0 },
    { deadline: Date.now() + 6 * 30000 },
    { deadline: Date.now() + 300001 },
    { quote: { ...rig.host.quote, close: 1 } },
    { quote: { ...rig.host.quote, attempts: 7 } },
    { quote: { ...rig.host.quote, perAttempt: seat * 2 } },
  ]) {
    expect(ComparisonRun.start({ ...rig.host, ...change }, table)).toBeUndefined();
  }
  expect(rig.dispatch).not.toHaveBeenCalled();
  expect(rig.tree.active).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['early stop', 'stop', 'done'])(
  'expires retained inspection with no further interaction (%s)',
  async (action) => {
    const rig = setup();
    const run = rig.begin();
    let expired = false;
    run.subscribe(() => {
      expired ||= run.inspect().reason === 'expired';
    });
    if (action === 'early stop') run.stop();
    await vi.advanceTimersByTimeAsync(9);
    if (action === 'stop') run.stop();
    await vi.advanceTimersByTimeAsync(300000);
    expect(expired).toBe(true);
    expect(run.inspectRow('m0')).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it.each([0, 1])(
  'refuses paid starts when a pause consumes the remaining envelope after %i results',
  async (completed) => {
    const tree = new DelegationTree(1);
    const rig = setup({ tree, replacement: 'm3' });
    const run = rig.begin();
    if (completed) await vi.advanceTimersByTimeAsync(2);
    run.hold('spending', true);
    await vi.advanceTimersByTimeAsync(299995);
    expect(rig.requests).toHaveLength(completed);
    run.hold('spending', false);
    await vi.advanceTimersByTimeAsync(1);
    expect(run.inspect()).toMatchObject({
      reason: 'time remaining',
      finished: true,
      supported: completed,
      remaining: 0,
    });
    expect(rig.requests).toHaveLength(completed);
    expect(rig.root.exposureMicrocents).toBe(101 * completed);
    run.close();
  },
);

it('withdraws an acquired permit before a delayed first send on shared pressure', async () => {
  const rig = setup();
  const run = ComparisonRun.start(
    {
      ...rig.host,
      dispatch: async (call) => {
        await new Promise((r) => setTimeout(r, 10));
        return rig.dispatch(call);
      },
    },
    table,
  );
  if (!run) throw new Error('no comparison');
  await vi.advanceTimersByTimeAsync(2);
  expect(rig.window.active).toBe(2);
  rig.window.throttle(Date.now());
  await vi.advanceTimersByTimeAsync(30);
  expect(rig.requests).toHaveLength(0);
  expect(rig.window.active).toBe(0);
  expect(run.inspect().reason).toBe('provider review');
  run.close();
});
