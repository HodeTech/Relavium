import { FRAME_MS } from '../render/tui/tui-constants.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mountHostedChat, mountStandaloneChat } from '../render/tui/surface-matrix/chat-host.js';
import { KEYS } from '../render/tui/surface-matrix/home-host.js';
import { createDelegationsActivityPort } from '../home/hosted-activity.js';
import { WorkerProjection } from '../delegation/worker-activity.js';
import type { RootCheckPort } from './comparison-check.js';
import { BudgetGovernor, ReviewWindow, ReviewDelivery } from '@relavium/core';
import { prepareOutputCapPlan } from '@relavium/llm';
import { reportRig } from '../popups/report.test-support.js';
import { highlightedRow } from '../popups/popup-reducer.js';
import { openComparison } from '../popups/comparison-session.js';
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
it('refuses to reserve a comparison when the root usage stop is active', () => {
  const { host, requests } = setup();
  const reserve = vi.fn(host.reserve);
  expect(
    ComparisonRun.start({ ...host, reserve, usageStopped: () => true }, table),
  ).toBeUndefined();
  expect(reserve).not.toHaveBeenCalled();
  expect(requests).toHaveLength(0);
});

function setup(
  options: {
    check?: RootCheckPort;
    seats?: number;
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
    budget: { max_cost_microcents: seat * (options.seats ?? 10), on_exceed: 'fail' },
    emit: () => Promise.resolve(),
  });
  let peak = 0;
  const dispatch = vi.fn(async ({ preEgress, lease, row }: ComparisonCall) => {
    const accepted = await preEgress(request);
    if (!accepted) throw new Error('missing reservation');
    requests.push(lease.position);
    peak = Math.max(peak, tree.active);
    if (options.delay !== 0)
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
    ...(options.check ? { check: options.check } : {}),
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

it('coalesces counts into one fresh frame while the next readers are active', async () => {
  const run = setup({ delay: 160 }).begin();
  const frames: ReturnType<ComparisonRun['inspect']>[] = [];
  run.subscribeDisplay(() => frames.push(run.inspect()));
  await vi.advanceTimersByTimeAsync(162);
  const initial = frames.length;
  expect(frames.at(-1)?.supported).toBe(2);
  await vi.advanceTimersByTimeAsync(3 * FRAME_MS - 2);
  expect(run.inspect().supported).toBe(4);
  expect(frames).toHaveLength(initial);
  await vi.advanceTimersByTimeAsync(2);
  expect(frames).toHaveLength(initial + 1);
  expect(frames.at(-1)).toMatchObject({ supported: 4, active: 2, finished: false });
  await vi.advanceTimersByTimeAsync(200);
  await run.done;
  expect(frames.at(-1)?.complete).toBe(true);
  run.close();
  expect(vi.getTimerCount()).toBe(0);
});

it.each(['update', 'withdraw', 'unsubscribe', 'stop'] as const)(
  'coalesces display work while preserving the live state on %s',
  async (action) => {
    const rig = setup({ delay: 10 });
    const run = rig.begin();
    const states: ReturnType<ComparisonRun['inspect']>[] = [];
    const unsubscribe = run.subscribeDisplay(() => states.push(run.inspect()));
    await vi.advanceTimersByTimeAsync(12);
    // The next pair has already started. No second progress paint
    // after the first supported result and first difference.
    expect(run.inspect().attempts).toBe(4);
    expect(states.at(-1)?.differences).toEqual(['m2']);
    expect(states.at(-1)?.attempts).toBe(2);
    const before = states.length;
    if (action === 'withdraw') {
      run.close();
      expect(states.at(-1)).toMatchObject({ positions: [], reason: 'withdrawn' });
    } else if (action === 'unsubscribe') {
      unsubscribe();
    } else if (action === 'stop') {
      run.stop();
      expect(states.at(-1)?.stopped).toBe(true);
    } else {
      expect(run.hold('spending', true)).toBe(true);
      expect(states.at(-1)?.held).toBe(true);
      run.hold('spending', false);
    }
    await vi.advanceTimersByTimeAsync(100);
    await run.done;
    if (action === 'unsubscribe') expect(states).toHaveLength(before);
    else expect(states.at(-1)?.finished).toBe(true);
    const end = states.length;
    await vi.advanceTimersByTimeAsync(3 * FRAME_MS);
    expect(states).toHaveLength(end);
    run.close();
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

it.each(['complete', 'cancel', 'silent'] as const)(
  'keeps the only shared request permit until the root check settles · %s',
  async (mode) => {
    const window = new ReviewWindow(1);
    const shared = setup({ window });
    const other = setup();
    let resume = () => {};
    const teardown = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let selection = '';
    const execute = vi.fn<RootCheckPort['execute']>(async ({ signal }) => {
      await teardown;
      if (signal.aborted) return { kind: 'unconfirmed', cost: 7 };
      return {
        kind: 'used',
        cost: 7,
        reply:
          selection +
          '\n' +
          Array.from(
            { length: 6 },
            (_, i) => 'm' + i + ' v1 ' + (i === 2 ? 'different' : 'equal'),
          ).join('\n'),
      };
    });
    const parent = setup({ window, check: consumer(execute) }).begin();
    await vi.advanceTimersByTimeAsync(200);
    const check = parent.check;
    if (!check || !parent.inspect().complete) throw Error('Missing root check');
    if (mode !== 'silent') {
      const view = preview(parent);
      selection = view.id;
      expect(check.confirm(view)).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(execute).toHaveBeenCalledOnce();
    }
    const child = shared.begin();
    const unrelated = other.begin();
    try {
      await vi.advanceTimersByTimeAsync(200);
      expect(unrelated.inspect().complete).toBe(true);
      if (mode === 'silent') {
        expect(child.inspect().complete).toBe(true);
        expect(window.active).toBe(0);
        return;
      }
      expect(child.inspect()).toMatchObject({
        active: 0,
        reason: 'request limit',
        deadline: shared.host.deadline,
      });
      if (mode === 'cancel') check.stop();
      expect(execute.mock.calls[0]?.[0].signal.aborted).toBe(mode === 'cancel');
      child.wake();
      await vi.advanceTimersByTimeAsync(200);
      expect(shared.requests).toHaveLength(0);
      expect(window.active).toBe(1);
      resume();
      await check.done;
      expect(check.inspect()?.state).toBe(mode === 'cancel' ? 'unconfirmed' : 'agrees');
      // No parent wake. The comparison's own timer must make progress.
      await vi.advanceTimersByTimeAsync(1200);
      expect(child.inspect().complete).toBe(true);
      expect(shared.requests).toHaveLength(6);
    } finally {
      resume();
      await check.done;
      parent.close();
      child.close();
      unrelated.close();
      await vi.advanceTimersByTimeAsync(100);
      await Promise.all([child.done, unrelated.done]);
      expect(window.active).toBe(0);
      expect(shared.tree.active).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    }
  },
);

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
  expect(rig.dispatch.mock.calls.map(([call]) => call.signal.aborted)).toEqual([false, false]);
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

it.each(['withdrawn', 'expired'] as const)(
  'publishes the final settlement after %s without retaining the source',
  async (reason) => {
    const rig = setup({ delay: 50 });
    const run = rig.begin();
    const seen: ReturnType<ComparisonRun['inspect']>[] = [];
    run.subscribe(() => seen.push(run.inspect()));
    await vi.advanceTimersByTimeAsync(5);
    expect(rig.requests).toHaveLength(2);
    run.close(reason);
    expect(run.inspectRow('m0')).toBeUndefined();
    await vi.advanceTimersByTimeAsync(100);
    await run.done;
    expect(seen.at(-1)).toMatchObject({
      reason,
      active: 0,
      finished: true,
      spent: 202,
      positions: [],
      history: [],
    });
  },
);
it.each(['resume', 'stop', 'expiry'])(
  'keeps unsent first reads on a spending hold until %s',
  async (mode) => {
    const rig = setup();
    const run = ComparisonRun.start(
      {
        ...rig.host,
        dispatch: async (call) => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          if (!call.current()) throw Error('lost eligibility');
          return rig.dispatch(call);
        },
      },
      table,
    );
    if (!run) throw Error('missing review');
    await vi.advanceTimersByTimeAsync(2);
    expect(run.hold('spending', true)).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(rig.requests).toHaveLength(0);
    expect(run.inspect()).toMatchObject({ held: true, active: 2, finished: false });
    if (mode === 'resume') expect(run.hold('spending', false)).toBe(true);
    if (mode === 'stop') run.stop();
    await vi.advanceTimersByTimeAsync(mode === 'expiry' ? 300000 : 1000);
    await run.done;
    expect(rig.requests).toHaveLength(mode === 'resume' ? 6 : 0);
    if (mode === 'resume') expect(run.inspect()).toMatchObject({ complete: true, attempts: 6 });
    expect(rig.tree.active).toBe(0);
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

function consumer(execute: RootCheckPort['execute']): RootCheckPort {
  return {
    inputBound: 8192,
    output: 1024,
    ceiling: seat,
    enabled: () => true,
    execute,
    retain: (work) => work(),
  };
}
it('allows sent comparisons to settle after a sibling usage stop', async () => {
  const { host, requests, dispatch, tree } = setup({ delay: 100 });
  let held = false;
  const run = ComparisonRun.start({ ...host, usageStopped: () => held }, table);
  if (!run) throw Error('Missing review');
  await vi.advanceTimersByTimeAsync(5);
  expect(requests).toHaveLength(2);
  held = true;
  run.wake();
  await vi.advanceTimersByTimeAsync(15);
  expect(dispatch.mock.calls.map(([call]) => call.signal.aborted)).toEqual([false, false]);
  await vi.advanceTimersByTimeAsync(200);
  expect(requests).toHaveLength(2);
  expect(run.inspect()).toMatchObject({
    spent: 202,
    uncertain: false,
    finished: true,
    reason: 'usage unknown',
  });
  expect(tree.active).toBe(0);
  run.close();
});

it('retains a paid closing answer when a sibling subsequently stops spending', async () => {
  let held = false;
  let reply = '';
  const execute = vi.fn<RootCheckPort['execute']>(async (input) => {
    expect(input.canSpend?.()).toBe(true);
    await Promise.resolve();
    held = true;
    expect(input.canSpend?.()).toBe(false);
    expect(input.current()).toBe(true);
    return { kind: 'used', cost: 7, reply };
  });
  const { host } = setup({ check: consumer(execute) });
  const run = ComparisonRun.start({ ...host, usageStopped: () => held }, table);
  if (!run) throw Error('Missing comparison');
  await vi.advanceTimersByTimeAsync(200);
  const view = preview(run);
  reply = [
    view.id,
    ...Array.from({ length: 6 }, (_, i) => 'm' + i + ' v1 ' + (i === 2 ? 'different' : 'equal')),
  ].join('\n');
  expect(run.check?.confirm(view)).toBe(true);
  await run.check?.done;
  expect(run.inspect().check).toMatchObject({ state: 'agrees', cost: 7 });
  expect(execute).toHaveBeenCalledOnce();
  run.close();
});

it('keeps the verified readings but withdraws a paid closing check on a usage stop', async () => {
  const execute = vi.fn<RootCheckPort['execute']>();
  const { host, requests } = setup({ check: consumer(execute) });
  let held = false;
  const run = ComparisonRun.start({ ...host, usageStopped: () => held }, table);
  if (!run) throw Error('Missing comparison');
  await vi.advanceTimersByTimeAsync(200);
  const view = preview(run);
  held = true;
  expect(run.check?.confirm(view)).toBe(false);
  expect(run.check?.preview()).toContain('Inspect the readings locally');
  expect(requests).toHaveLength(6);
  expect(execute).not.toHaveBeenCalled();
  run.close();
});

function preview(run: ComparisonRun) {
  const view = run.check?.preview();
  if (!view || typeof view === 'string') throw new Error(view ?? 'No check');
  return view;
}
it.each([
  'agrees',
  'replay',
  'omission',
  'trailing',
  'order',
  'wrong',
  'duplicate',
  'version',
  'dispute',
  'missing',
  'short',
  'uncertain',
])('verifies an entire selection exactly once · %s', async (change) => {
  let reply = '';
  const execute = vi.fn<RootCheckPort['execute']>((input) => {
    expect(input.current()).toBe(true);
    expect(input.user).toContain('"member":"m3"');
    expect(input.user).not.toContain('broken');
    return Promise.resolve(
      change === 'uncertain' ? { kind: 'unconfirmed' } : { kind: 'used', cost: 7, reply },
    );
  });
  const rig = setup({
    check: consumer(execute),
    ...(change === 'missing'
      ? { gap: 'm3' }
      : change === 'dispute'
        ? { bad: 'm3' }
        : { gap: 'm3', replacement: 'm3' }),
  });
  const run = rig.begin();
  expect(typeof run.check?.preview()).toBe('string');
  await vi.advanceTimersByTimeAsync(200);
  const old = preview(run);
  run.check?.discard();
  const view = preview(run);
  expect(run.check?.confirm(old)).toBe(false);
  expect(run.check?.confirm({ ...view })).toBe(false);
  const lines = Array.from(
    { length: 6 },
    (_, i) => 'm' + String(i) + ' v1 ' + (i === 2 ? 'different' : 'equal'),
  );
  switch (change) {
    case 'omission':
      lines.pop();
      break;
    case 'trailing':
      lines.push('extra');
      break;
    case 'order':
      lines.reverse();
      break;
    case 'duplicate':
      lines[5] = 'm0 v1 equal';
      break;
    case 'wrong':
      lines[2] = 'm2 v1 equal';
      break;
    case 'version':
      lines[4] = 'm4 v2 equal';
      break;
    case 'dispute':
      lines[3] = 'm3 v1 disputed';
      break;
    case 'missing':
      lines[3] = 'm3 v1 missing';
      break;
    case 'short':
      lines.splice(0);
      break;
  }
  if (change === 'missing' || change === 'dispute') {
    expect(view.user).toContain(
      change === 'missing' ? '"exception":"missing"' : '"exception":"disputed"',
    );
    expect(view.supported).toBe(5);
    expect(view.exceptions).toEqual([change === 'missing' ? 'm3 · missing' : 'm3 · disputed']);
  } else expect(view.user).toContain('"attempt":7');
  reply = [change === 'replay' ? old.id : view.id, ...lines].join('\n') + '\n';
  expect(run.check?.confirm(view)).toBe(true);
  expect(run.check?.confirm(view)).toBe(false);
  await run.check?.done;
  const accepted = ['agrees', 'missing', 'dispute'].includes(change);
  expect(execute).toHaveBeenCalledOnce();
  expect(run.inspect().check?.state).toBe(
    change === 'uncertain' ? 'unconfirmed' : accepted ? 'agrees' : 'unverified',
  );
  expect(run.inspectRow('m0')?.report).toBeDefined();
  expect(typeof run.check?.preview()).toBe('string');
  expect(rig.window.active).toBe(0);
  run.close();
  expect(run.inspect().check).toBeUndefined();
});
it.each([
  'revision',
  'attempt',
  'version',
  'source',
  'operation',
  'assignment',
  'observation',
  'position',
])('invalidates the entire grant on a changed last receipt · %s', async (field) => {
  const execute = vi.fn<RootCheckPort['execute']>();
  const rig = setup({ check: consumer(execute), gap: 'm5', replacement: 'm5' });
  const run = rig.begin();
  await vi.advanceTimersByTimeAsync(200);
  const view = preview(run);
  const saved = new Map(run.inspect().positions.map(({ id }) => [id, run.inspectRow(id)?.report]));
  const changed = vi.spyOn(ReviewDelivery.prototype, 'select').mockImplementation((position) => {
    const r = saved.get(position);
    if (!r) return;
    if (position !== 'm5') return { report: r, handle: {} };
    return {
      handle: {},
      report: {
        ...r,
        ...(field === 'observation'
          ? { observations: [] }
          : field === 'version'
            ? { contentVersion: 'v2' }
            : { [field]: 999 }),
      },
    };
  });
  try {
    run.check?.confirm(view);
    await run.check?.done;
    expect(execute).not.toHaveBeenCalled();
    expect(run.inspect().check?.state).toBe('refused');
  } finally {
    changed.mockRestore();
    run.close();
  }
});
it.each(['stop', 'expiry', 'timeout', 'withdraw', 'root only', 'close'])(
  'keeps the permit through delayed release after %s',
  async (reason) => {
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let current = true;
    const execute = vi.fn<RootCheckPort['execute']>(async (input) => {
      await pending;
      expect(input.signal.aborted).toBe(true);
      return { kind: 'unconfirmed', cost: 10 };
    });
    let enabled = true;
    const rig = setup({
      check: { ...consumer(execute), enabled: () => enabled },
      current: () => current,
    });
    const run = rig.begin();
    await vi.advanceTimersByTimeAsync(200);
    run.check?.confirm(preview(run));
    await vi.advanceTimersByTimeAsync(1);
    const { r, show } = openCheck(run);
    if (reason === 'withdraw' || reason === 'root only' || reason === 'expiry') {
      const frame = () => r.host.getSnapshot().frame;
      for (let i = 0; i < 20; i++) {
        const live = frame();
        if (live && highlightedRow(live)?.id === 'cancelCheck') break;
        r.press('', { downArrow: true });
      }
      show();
      r.press('', { return: true });
      expect(r.words()).toContain('Stop the extra model check');
    }
    if (reason === 'root only') {
      enabled = false;
      await vi.advanceTimersByTimeAsync(1100);
      expect(run.inspect().supported).toBe(6);
      expect(run.inspect().check).toBeUndefined();
      enabled = true;
    }
    if (reason === 'stop') run.check?.stop();
    if (reason === 'close') run.close();
    if (reason === 'withdraw') {
      current = false;
      run.inspect();
    }
    if (reason === 'timeout' || reason === 'expiry')
      await vi.advanceTimersByTimeAsync(reason === 'timeout' ? 30000 : 300000);
    expect(execute).toHaveBeenCalledOnce();
    expect(rig.window.active).toBe(1);
    expect(run.check?.busy).toBe(true);
    expect(r.words()).not.toMatch(/Dismiss|Discard results/u);
    if (reason !== 'timeout') expect(r.words()).toContain('Stopping model check');
    release();
    await run.check?.done;
    expect(rig.window.active).toBe(0);
    expect(run.check?.busy).toBe(false);
    expect(r.words()).toMatch(/Dismiss|Discard results/u);
    expect(r.words()).toContain('Model check unconfirmed');
    expect(run.inspect().checkUsage).toMatchObject({ busy: false, cost: 10 });
    r.host.dispose();
    expect(typeof run.check?.preview()).toBe('string');
    run.close();
  },
);

it.each(['last', 'all', 'withdrawn', 'expired'] as const)(
  'reconciles a held foreground group on the clock alone after lost wakes · %s',
  async (mode) => {
    let current = true;
    const h = setup({ delay: 10, current: () => current });
    const run = ComparisonRun.start(
      {
        ...h.host,
        attemptMs: 100,
        deadline: Date.now() + (mode === 'expired' ? 800 : 300000),
        dispatch: async (call) => {
          if (call.row.member === 'm2') await new Promise((resolve) => setTimeout(resolve, 20));
          return h.host.dispatch(call);
        },
      },
      table,
    );
    if (!run) throw Error('Missing comparison');
    const drain = vi.spyOn(ReviewDelivery.prototype, 'reconcile');
    const items = () =>
      drain.mock.results.flatMap((result) =>
        result.type === 'return' ? (result.value?.items ?? []) : [],
      );
    const wake = vi.spyOn(run, 'wake');
    try {
      await vi.advanceTimersByTimeAsync(1);
      expect(run.hold('starts', true)).toBe(true);
      await vi.advanceTimersByTimeAsync(mode === 'last' ? 15 : 1);
      wake.mockClear();
      const lost = mode === 'last' ? 1 : 2;
      for (let i = 0; i < lost; i++) wake.mockImplementationOnce(() => {});
      await vi.advanceTimersByTimeAsync(30);
      expect(wake).toHaveBeenCalledTimes(lost);
      expect(items()).toHaveLength(2 - lost);
      if (mode === 'withdrawn') current = false;
      // No inspection, input or unrelated activity before the scheduled check.
      await vi.advanceTimersByTimeAsync(1000);
      const visible = mode === 'last' || mode === 'all';
      const expected = visible
        ? [
            { position: 'm0', attempt: 1, state: 'equal' },
            { position: 'm2', attempt: 2, state: 'different' },
          ]
        : [];
      expect(items()).toEqual(expected);
      if (visible) {
        // The two responses were released at +10 and +30 respectively.
        const checkedAt = drain.mock.calls.at(-1)?.[2];
        if (checkedAt === undefined) throw Error('No timed reconciliation');
        expect(checkedAt).toBeLessThanOrEqual(1000 + (mode === 'last' ? 30 : 10) + 1001);
      } else {
        expect(vi.getTimerCount()).toBe(0);
      }
      expect(h.requests).toEqual(['m0', 'm2']);
      expect(h.tree.active).toBe(0);
      expect(h.window.active).toBe(0);
      expect(run.inspect()).toMatchObject({
        attempts: 2,
        active: 0,
        reconciled: expected.length,
        supported: expected.length,
        spent: 202,
        reason: visible ? 'new agents paused' : mode,
      });
      run.wake();
      run.wake();
      await vi.advanceTimersByTimeAsync(1);
      expect(items()).toEqual(expected);
      expect(h.requests).toHaveLength(2);
    } finally {
      wake.mockRestore();
      drain.mockRestore();
      run.close();
      await run.done;
    }
    expect(vi.getTimerCount()).toBe(0);
  },
);

it.each(['starts', 'spending'] as const)(
  'publishes the last reader hold immediately and finishes locally under %s',
  async (mode) => {
    const execute = vi.fn<RootCheckPort['execute']>();
    const rig = setup({ check: consumer(execute) });
    const run = rig.begin();
    await vi.advanceTimersByTimeAsync(25);
    expect(rig.requests).toHaveLength(6);
    expect(run.inspect().active).toBe(1);
    const changed = vi.fn();
    run.subscribe(changed);
    expect(run.hold(mode, true)).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(100);
    await run.done;
    expect(run.inspect()).toMatchObject({ complete: true, finished: true, check: undefined });
    expect(typeof run.check?.preview()).toBe('string');
    expect(run.inspectRow('m0')?.report).toBeDefined();
    expect(execute).not.toHaveBeenCalled();
    run.close();
  },
);
it('does one ordered inventory read for all twenty lanes before yielding', async () => {
  const current = vi.fn(() => true);
  const rig = setup({ current });
  const count = 20;
  const root = new BudgetGovernor({
    budget: { max_cost_microcents: seat * 30, on_exceed: 'fail' },
    emit: () => Promise.resolve(),
  });
  const data = Array.from({ length: count }, (_, i) => 's m' + i + ' v1 ms 1 1').join('\n');
  const run = ComparisonRun.start(
    {
      ...rig.host,
      current,
      attemptMs: 14000,
      quote: { ...rig.host.quote, attempts: count },
      reserve: root.reserveReview.bind(root),
    },
    data,
  );
  if (!run) throw new Error('Missing comparison');
  expect(current.mock.calls.length).toBeLessThanOrEqual(16);
  expect(rig.requests).toHaveLength(0);
  run.close();
  await run.done;
});

it.each(
  (['home', 'chat'] as const).flatMap((origin) => [1, 100, 199].map((at) => ({ origin, at }))),
)(
  'surfaces difference $at while another position stays active · $origin',
  async ({ origin, at }) => {
    let available = true;
    const rig = setup({ delay: 1, current: () => available });
    const root = new BudgetGovernor({
      budget: { max_cost_microcents: seat * 240, on_exceed: 'fail' },
      emit: () => Promise.resolve(),
    });
    const body = Array.from(
      { length: 200 },
      (_, i) => 's m' + i + ' v1 ms 1 ' + (i === at ? '2' : '1'),
    ).join('\n');
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const run = ComparisonRun.start(
      {
        ...rig.host,
        dispatch: async (input) => {
          if (input.row.member === 'm0') await held;
          return rig.host.dispatch(input);
        },
        attemptMs: 1200,
        quote: { ...rig.host.quote, attempts: 200 },
        reserve: root.reserveReview.bind(root),
      },
      body,
    );
    if (!run) throw Error('No job');
    const r = reportRig();
    r.host.bindPageRows(() => 8);
    const show = () => {
      r.show();
      r.clock.advance(2300);
    };
    try {
      const parent = r.host.openForUser({
        id: 'activity',
        title: 'Activity',
        origin,
        steps: [
          { name: 'Group', content: { kind: 'list', rows: [{ id: 'job', label: 'Compare' }] } },
        ],
      });
      if (!parent.opened) throw Error('Missing parent');
      show();
      openComparison(
        parent.context,
        origin,
        {
          current: run,
          maxReaders: 20,
          review: vi.fn(),
          confirm: vi.fn(),
          decide: vi.fn(),
          subscribe: (listener) => run.subscribeDisplay(listener),
          dismiss: () => false,
          discard: vi.fn(),
        },
        () => true,
      );
      show();
      // A new checked difference must not take the selection from a
      // pause control. Its first announcement is content-free.
      r.press('', { downArrow: true });
      show();
      const key = () => {
        const current = r.host.getSnapshot().frame;
        return current && highlightedRow(current)?.id;
      };
      expect(key()).toBe('starts');
      await vi.advanceTimersByTimeAsync(2 * at - 1);
      expect(run.inspect()).toMatchObject({
        supported: at,
        complete: false,
        differences: ['m' + at],
      });
      expect(key()).toBe('starts');
      expect(r.notifications.getSnapshot().current?.text).toBe('Checked difference available.');
      r.press('', { home: true });
      show();
      const before = rig.requests.length;
      const page = r.content();
      if (page.kind !== 'list') throw Error('Missing progress');
      expect(page.rows.slice(0, 3).map((x) => x.id)).toContain('row/m' + at);
      r.press('', { downArrow: true });
      show();
      const frame = r.host.getSnapshot().frame;
      expect(frame && highlightedRow(frame)?.id).toBe('row/m' + at);
      r.press('', { return: true });
      show();
      expect(r.words()).toContain('Observed 2');
      expect(r.words()).toContain(at + '/200 supported');
      expect(rig.requests).toHaveLength(before);
      r.host.bindPageRows(() => 3);
      r.press('', { downArrow: true });
      const offset = () => r.host.getSnapshot().frame?.steps[6]?.offset;
      expect(offset()).toBe(1);
      await vi.advanceTimersByTimeAsync(409 - 2 * at);
      expect(run.inspect()).toMatchObject({ supported: 199, active: 1, complete: false });
      expect(r.words()).toContain('199/200 supported');
      expect(r.notifications.getSnapshot().queued).toBe(0);
      expect(r.words()).toContain('Observed 2');
      release();
      await vi.advanceTimersByTimeAsync(10);
      await run.done;
      expect(run.inspect()).toMatchObject({ supported: 200, active: 0, complete: true });
      expect(r.words()).toContain('200/200 supported');
      expect(rig.requests).toHaveLength(200);
      expect(offset()).toBe(1);
      available = false;
      const stale = JSON.stringify(r.host.getSnapshot());
      expect(stale).not.toContain('row/m');
      expect(stale).not.toContain('Observed 2');
      await vi.advanceTimersByTimeAsync(1100);
      expect(r.words()).toContain('no longer available');
      expect(r.notifications.getSnapshot().current?.text).not.toBe('Checked difference available.');
      expect(JSON.stringify(r.host.getSnapshot())).not.toContain('Observed 2');
    } finally {
      release();
      run.close();
      r.host.dispose();
    }
  },
  20000,
);
it.each(
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    [1, 100, 199].map((at) => ({ surface, at })),
  ),
)(
  'withdraws finding $at with its detail mounted before the last reader returns · $surface',
  async ({ surface, at }) => {
    vi.useRealTimers();
    let available = true;
    const rig = setup({ delay: 0, current: () => available });
    const root = new BudgetGovernor({
      budget: { max_cost_microcents: seat * 240, on_exceed: 'fail' },
      emit: () => Promise.resolve(),
    });
    const barrier = () => {
      let release = () => {};
      const ready = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { ready, release };
    };
    const timed = process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1';
    const last = barrier();
    const held = barrier(),
      finding = barrier();
    const body = Array.from(
      { length: 200 },
      (_, i) => 's m' + i + ' v1 ms 1 ' + (i === at ? '2' : '1'),
    ).join('\n');
    let blocked: ComparisonCall | undefined;
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const run = ComparisonRun.start(
      {
        ...rig.host,
        dispatch: async (input) => {
          if (input.row.member === 'm199' && at < 199) await last.ready;
          if (input.row.member === 'm0') {
            blocked = input;
            await held.ready;
          }
          if (input.row.member === 'm' + at) await finding.ready;
          return rig.host.dispatch(input);
        },
        attemptMs: 1450,
        quote: { ...rig.host.quote, attempts: 200 },
        reserve: root.reserveReview.bind(root),
      },
      body,
    );
    if (!run) throw Error('Missing comparison');
    // No attempt clock may be consumed by host construction or opening Activity.
    expect(run.hold('starts', true)).toBe(true);
    let verified: number | undefined;
    const unsubscribe = run.subscribe(() => {
      if (
        verified === undefined &&
        rig.requests.length >= at &&
        run.inspect().differences.includes('m' + at)
      )
        verified = elapsed();
    });
    const operator = {
      ...new WorkerProjection().operator,
      comparison: {
        current: run,
        maxReaders: 20 as const,
        review: vi.fn(),
        confirm: vi.fn(),
        decide: vi.fn(),
        subscribe: (fn: () => void) => run.subscribeDisplay(fn),
        dismiss: () => false,
        discard: vi.fn(),
      },
    };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      result: operator.result,
      stop: () => false,
    });
    const options = { reports: { surface, activity } };
    const variant = {
      renderer: surface === 'home-chat' ? ('alt' as const) : ('inline' as const),
      color: false,
      size: { cols: 80, rows: 24 },
    };
    const cadence = timed ? { maxFps: Math.round(1000 / FRAME_MS) } : {};
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, options, cadence)
        : mountStandaloneChat(variant, options, cadence);
    const wait = (verify: () => void) => vi.waitFor(verify, { timeout: 8000, interval: 30 });
    const selected = () => {
      const frame = m.popups.getSnapshot().frame;
      return frame && highlightedRow(frame)?.id;
    };
    const press = async (key: string) => {
      m.skip(2200);
      m.key(key);
      if (!timed) await m.settle();
    };
    const shown = vi.spyOn(m.popups, 'shown');
    let first: number | undefined, ten: number | undefined, warning: number | undefined;
    const sample = () => {
      const text = m.text();
      const count = Number(/(\d+)\/200 supported/u.exec(text)?.[1]);
      if (count > 0) first ??= elapsed();
      if (count >= 10 && count < 199) ten ??= elapsed();
      if (text.includes('Checked difference')) warning ??= elapsed();
    };
    const watch = timed ? setInterval(sample, 10) : undefined;
    try {
      await m.settle();
      await press(KEYS.down);
      await wait(() => expect(selected()).toBe('comparison'));
      await wait(() => expect(m.text()).toContain('Independent readings'));
      await press(KEYS.enter);
      await wait(() => expect(selected()).toBe('overview'));
      await wait(() => expect(m.text()).toContain('0/200 supported'));
      await press(KEYS.down);
      await wait(() => expect(selected()).toBe('resume-starts'));
      await wait(() => expect(m.text()).toContain('> Resume new readers'));
      expect(rig.requests).toHaveLength(0);
      expect(run.hold('starts', false)).toBe(true);
      await wait(() => expect(run.inspect().supported).toBe(at - 1));
      expect(run.inspect().differences).toEqual([]);
      expect(m.text()).not.toContain('Checked difference');
      if (at === 199)
        await wait(() => {
          sample();
          expect(ten).toBeDefined();
        });
      finding.release();
      await wait(() => expect(m.text()).toContain('Checked difference'));
      sample();
      expect(verified).toBeDefined();
      expect(warning).toBeGreaterThanOrEqual(verified ?? Infinity);
      expect(m.notifications.getSnapshot()).toMatchObject({
        current: { text: 'Checked difference available.' },
        queued: 0,
      });

      expect(selected()).toBe('starts');
      const diagnosis = elapsed();
      // The toast can precede the refreshed list. A key sent before that
      // exact popup frame is acknowledged is deliberately ignored.
      await wait(() => {
        expect(m.text()).toContain('m' + at + '  Checked difference');
        expect(shown.mock.calls.at(-1)?.[0] === m.popups.getSnapshot()).toBe(true);
      });
      await press(KEYS.up);
      await wait(() => expect(selected()).toBe('row/m' + at));
      await wait(() => expect(m.text()).toContain('> m' + at + '  Checked difference'));
      await press(KEYS.enter);
      const independent = 'm' + at + ' · v1 · 2 ms · different';
      await wait(() => {
        expect(m.text()).toContain('Observed 2');
        expect(m.text()).toContain(independent);
      });
      const opened = elapsed();
      const atOpen = run.inspect().supported;
      if (at < 199) {
        expect(atOpen).toBeLessThan(199);
        await wait(() => {
          sample();
          expect(ten).toBeDefined();
        });
        expect(run.inspect().supported).toBeLessThan(199);
        last.release();
      }
      await wait(() => expect(m.text()).toContain('199/200 supported'));
      sample();
      expect(run.inspect()).toMatchObject({ supported: 199, active: 1, complete: false });
      expect(m.text()).toContain('Observed 2');
      expect(m.text()).toContain(independent);
      const timedOut = blocked?.signal.aborted;
      if (timed) {
        expect(first).toBeDefined();
        expect(ten).toBeDefined();
        expect(timedOut).toBe(false);
      }
      expect(rig.requests).toHaveLength(199);
      available = false;
      run.close();
      await wait(() => expect(m.text()).toContain('no longer available'));
      const withdrawn = elapsed();
      expect(m.text()).not.toContain('Observed 2');
      expect(m.text()).not.toContain(independent);
      expect(m.text()).not.toContain('Checked difference');
      expect(m.notifications.getSnapshot().current?.text).not.toBe('Checked difference available.');
      expect(JSON.stringify(m.popups.getSnapshot())).not.toContain('row/m');
      held.release();
      await run.done;
      expect(run.inspect()).toMatchObject({
        active: 0,
        complete: false,
        supported: 0,
        reason: 'withdrawn',
        finished: true,
      });
      expect(rig.requests).toHaveLength(199);
      expect(m.submitted).toEqual([]);
      if (timed)
        process.stdout.write(
          'Comparison timing ' +
            JSON.stringify({
              surface,
              at,
              first,
              ten,
              verified,
              warning,
              diagnosis,
              opened,
              atOpen,
              timedOut,
              withdrawn,
            }) +
            '\n',
        );
    } finally {
      shown.mockRestore();
      clearInterval(watch);
      unsubscribe();
      last.release();
      held.release();
      finding.release();
      run.close();
      await run.done;
      m.unmount();
    }
  },
  30000,
);

function openCheck(run: ComparisonRun, origin: 'chat' | 'home' = 'chat') {
  const r = reportRig();
  const show = () => {
    r.show();
    r.clock.advance(2500);
  };
  const parent = r.host.openForUser({
    id: 'activity',
    title: 'Activity',
    origin,
    steps: [{ name: 'Group', content: { kind: 'list', rows: [{ id: 'open', label: 'Open' }] } }],
  });
  if (!parent.opened) throw Error();
  show();
  openComparison(
    parent.context,
    origin,
    {
      current: run,
      maxReaders: 6,
      review: vi.fn(),
      confirm: vi.fn(),
      decide: vi.fn(),
      subscribe: (listener) => run.subscribeDisplay(listener),
      dismiss: () => false,
      discard: vi.fn(),
    },
    () => true,
  );
  show();
  return { r, show };
}
it.each(['preview', 'complete'])(
  'removes only the root check on withdrawal during %s',
  async (phase) => {
    let enabled = true,
      reply = '';
    const execute = vi.fn<RootCheckPort['execute']>(() =>
      Promise.resolve({ kind: 'used', cost: 10, reply }),
    );
    const rig = setup({ check: { ...consumer(execute), enabled: () => enabled } });
    const run = rig.begin();
    await vi.advanceTimersByTimeAsync(200);
    if (phase === 'complete') {
      const view = preview(run);
      reply = [
        view.id,
        ...Array.from(
          { length: 6 },
          (_, i) => 'm' + i + ' v1 ' + (i === 2 ? 'different' : 'equal'),
        ),
      ].join('\n');
      run.check?.confirm(view);
      await run.check?.done;
    }
    const { r, show } = openCheck(run);
    try {
      if (phase === 'preview') {
        for (let i = 0; i < 15; i++) {
          const f = r.host.getSnapshot().frame;
          if (f && highlightedRow(f)?.id === 'check') break;
          r.press('', { downArrow: true });
        }
        show();
        r.press('', { return: true });
        show();
        expect(r.words()).toContain('Exact data');
      } else expect(r.words()).toContain('Model agrees');
      const exposed = vi.fn();
      const unsubscribe = r.host.subscribe(() => {
        if (/Model agrees|Exact data/u.test(JSON.stringify(r.host.getSnapshot()))) exposed();
      });
      enabled = false;
      await vi.advanceTimersByTimeAsync(1100);
      unsubscribe();
      expect(exposed).not.toHaveBeenCalled();
      enabled = true;
      expect(run.inspect()).toMatchObject({ supported: 6, check: undefined });
      expect(r.words()).not.toMatch(/Model agrees|Exact data|Review one model check/u);
      expect(r.words()).toContain('6/6 supported');
      expect(JSON.stringify(r.host.getSnapshot())).not.toMatch(/Model agrees|Exact data/u);
      expect(execute).toHaveBeenCalledTimes(phase === 'complete' ? 1 : 0);
      if (phase === 'complete') expect(run.inspect().checkUsage?.cost).toBe(10);
    } finally {
      run.close();
      r.host.dispose();
    }
  },
);

it('returns to the authorized reading after the optional check disappears', async () => {
  let enabled = true;
  const run = setup({ check: { ...consumer(vi.fn()), enabled: () => enabled } }).begin();
  try {
    await vi.advanceTimersByTimeAsync(200);
    const { r, show } = openCheck(run);
    try {
      const selected = () => {
        const frame = r.host.getSnapshot().frame;
        return frame && highlightedRow(frame)?.id;
      };
      for (let i = 0; i < 15 && selected() !== 'row/m4'; i++) r.press('', { downArrow: true });
      show();
      expect(selected()).toBe('row/m4');
      r.press('', { return: true });
      show();
      expect(r.words()).toContain('m4');
      r.host.bindPageRows(() => 3);
      r.press('', { downArrow: true });
      const offset = () => r.host.getSnapshot().frame?.steps[6]?.offset;
      expect(offset()).toBe(1);
      enabled = false;
      await vi.advanceTimersByTimeAsync(1100);
      show();
      expect(r.words()).toContain('m4');
      expect(offset()).toBe(1);
      r.press('', { escape: true });
      show();
      expect(selected()).toBe('row/m4');
    } finally {
      r.host.dispose();
    }
  } finally {
    run.close();
  }
});

const closeOutcomes = ['complete', 'disputed', 'stopped', 'failed', 'partial', 'expired'] as const;
it.each(
  (['home-chat', 'standalone-chat'] as const).flatMap((surface) =>
    closeOutcomes.map((outcome) => ({ surface, outcome })),
  ),
)(
  'keeps reader results and final review separate · $surface $outcome',
  async ({ surface, outcome }) => {
    vi.useRealTimers();
    const member = outcome === 'expired' ? 'm3' : 'release-check-for-slow-responses';
    const partial = outcome === 'partial';
    const held = outcome === 'complete' || outcome === 'expired';
    let shift = 0;
    const disputed = outcome === 'disputed';
    const stopped = outcome === 'stopped';
    const execute = vi.fn<RootCheckPort['execute']>((input) => {
      const id = /^\{"id":"([^"]+)"/u.exec(input.user)?.[1];
      const rows = ['m0', 'm1', 'm2', member, 'm4', 'm5'].map(
        (name, i) =>
          name + ' v1 ' + (i === 2 ? 'different' : i === 3 && partial ? 'missing' : 'equal'),
      );
      return Promise.resolve({
        kind: 'used',
        cost: 7,
        reply: outcome === 'failed' ? 'wrong' : [id, ...rows].join('\n'),
      });
    });
    let release = () => {};
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    const total = outcome === 'expired' ? 10 : 6;
    const probe = setup({
      seats: total + 4,
      check: {
        ...consumer(execute),
        retain: async (work) => {
          if (held) await wait;
          await work();
        },
      },
      ...(partial ? { gap: member } : disputed ? { bad: member } : {}),
    });
    const run = ComparisonRun.start(
      {
        ...probe.host,
        quote: { ...probe.host.quote, attempts: total },
        attemptMs: 20000,
        now: () => Date.now() + shift,
      },
      table.replace('m3', member) +
        Array.from({ length: total - 6 }, (_, i) => '\ns3 m' + (i + 6) + ' v1 ms 1 1').join(''),
    );
    if (!run) throw Error('Missing group');
    if (stopped) run.hold('starts', true);
    else await run.done;
    const operator = {
      ...new WorkerProjection().operator,
      comparison: {
        current: run,
        maxReaders: 20 as const,
        review: vi.fn(),
        confirm: vi.fn(),
        decide: vi.fn(),
        subscribe: (fn: () => void) => run.subscribeDisplay(fn),
        dismiss: () => false,
        discard: vi.fn(),
      },
    };
    const activity = createDelegationsActivityPort({
      operator,
      list: () => [],
      result: operator.result,
      stop: () => false,
    });
    const options = { reports: { surface, activity } };
    const variant = {
      renderer: surface === 'home-chat' ? ('alt' as const) : ('inline' as const),
      color: false,
      size: { cols: 80, rows: 24 },
    };
    const m =
      surface === 'home-chat'
        ? await mountHostedChat(variant, options)
        : mountStandaloneChat(variant, options);
    const notices = vi.spyOn(m.notifications, 'notifyFromPopup');
    const press = async (value: string) => {
      m.skip(2500);
      m.key(value);
      await m.settle();
    };
    const select = async (id: string) => {
      for (let n = 0; n < 10; n++) {
        const frame = m.popupFrame();
        if (frame && highlightedRow(frame)?.id === id) return press(KEYS.enter);
        await press(KEYS.down);
      }
      throw Error('Cannot select ' + id + '\n' + m.text());
    };
    const visible = (text: string) =>
      vi.waitFor(() => expect(m.text()).toContain(text), { timeout: 3500 });
    const draft = 'Sürüm için henüz gönderilmemiş taslak';
    try {
      await m.settle();
      await press(draft);
      await press('\u001b[1;5B');
      await visible('Independent readings');
      await select('comparison');
      const supported = stopped ? 0 : partial || disputed ? 5 : total;
      const count = supported + '/' + total + ' supported';
      await visible(count);
      m.resize(101, 30);
      await m.settle();
      await visible(count);
      m.resize(80, 24);
      await m.settle();
      await visible(count);
      if (stopped) {
        await select('stop');
        await visible('Stop all outstanding readers?');
        await press(KEYS.enter);
        await visible('Stop all remaining readers?');
        await press(KEYS.ctrlY);
        await run.done;
        await visible('interrupted');
        expect(run.inspect().stopped).toBe(true);
      } else if (disputed) {
        await select('row/' + member);
        await visible(member);
        await visible('No verified observation.');
        await visible('disputed');
        expect(run.inspect().disputes).toEqual([member]);
      } else {
        await select('check');
        await visible('One extra model check');
        if (partial) await visible('Partial · approve this exact set only.');
        let report = m.text();
        for (let page = 0; page < 15; page++) {
          const previous = m.text();
          await press(KEYS.pageDown);
          if (previous === m.text()) break;
          report += m.text();
        }
        expect(report).toContain('Exact data');
        const cutoff = new Date(probe.host.deadline - 30000)
          .toISOString()
          .slice(0, -1)
          .replace('T', ' ');
        expect(report).toContain('Approve before ' + cutoff + ' UTC');
        if (partial) expect(report).toContain('Unresolved · ' + member + ' · missing');
        expect(report.replaceAll(/\s/gu, '')).toContain(member);
        expect(execute).not.toHaveBeenCalled();
        await press(KEYS.enter);
        await visible('Send all ' + total + ' rows with ' + supported + ' supported?');
        expect(execute).not.toHaveBeenCalled();
        await press(KEYS.ctrlY);
        if (held) {
          await visible('Pause model check spending');
          await select('hold-check');
          const state = run.inspect().check;
          if (state?.state !== 'waiting' || !state.held) throw Error('Missing check hold');
          const until = new Date(state.until).toISOString().slice(11, -1) + ' UTC';
          await visible('Unsent only · ' + until);
          await visible('Paused · sent calls can still settle');
          await press(KEYS.escape);
          await visible('Paused ' + until);
          expect(execute).not.toHaveBeenCalled();
          if (outcome === 'expired') {
            shift = 30000;
            expect(run.hold('spending', false)).toBe(false);
            await visible('Stopping model check');
            release();
            await visible('No send · inspect');
            expect(execute).not.toHaveBeenCalled();
            expect(run.inspect().spent).toBe(101 * total);
            await press(KEYS.escape);
            await visible(draft);
            expect(m.submitted).toEqual([]);
            return;
          }
          release();
          await select('comparison');
          await visible('Resume model check spending');
          await select('resume-check');
        }
        await visible(outcome === 'failed' ? 'Sent · reply unverified' : 'Model agrees · ' + count);
        expect(execute).toHaveBeenCalledOnce();
        const expectedNotice = 'Model check finished. Inspect the result.';
        expect(notices.mock.calls.filter(([text]) => text === expectedNotice)).toHaveLength(1);
        const payload = execute.mock.calls[0]?.[0].user;
        expect(payload).toContain('"member":"' + member + '"');
        expect(payload).not.toContain('taslak');
        expect(payload?.includes('"exception":"missing"')).toBe(partial);
        expect(run.inspect().check).toMatchObject({
          state: outcome === 'failed' ? 'unverified' : 'agrees',
          cost: 7,
        });
      }
      if (stopped || disputed) expect(execute).not.toHaveBeenCalled();
      expect(run.inspect()).toMatchObject({
        supported,
        complete: supported === 6,
        spent: stopped ? 0 : 606,
      });
      expect(probe.requests).toHaveLength(stopped ? 0 : 6);
      for (let n = 0; n < 4 && m.popupFrame(); n++) {
        const before = m.popupFrame();
        await press(KEYS.escape);
        await vi.waitFor(() =>
          expect(m.popupFrame()?.spec.id + '/' + m.popupFrame()?.stepIndex).not.toBe(
            before?.spec.id + '/' + before?.stepIndex,
          ),
        );
      }
      await visible(draft);
      expect(m.submitted).toEqual([]);
    } finally {
      release();
      run.close();
      await run.done;
      m.unmount();
    }
  },
  20000,
);

it('retires an armed stop when the final review finishes and clears its notice on withdrawal', async () => {
  let release = () => {};
  let enabled = true;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const execute = vi.fn<RootCheckPort['execute']>(async () => {
    await pending;
    return { kind: 'used', cost: 10, reply: 'wrong' };
  });
  const { begin } = setup({ check: { ...consumer(execute), enabled: () => enabled } });
  const run = begin();
  await vi.advanceTimersByTimeAsync(200);
  expect(run.check?.confirm(preview(run))).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  const { r, show } = openCheck(run);
  try {
    for (let i = 0; i < 10; i++) {
      const frame = r.host.getSnapshot().frame;
      if (frame && highlightedRow(frame)?.id === 'cancelCheck') break;
      r.press('', { downArrow: true });
    }
    show();
    r.press('', { return: true });
    show();
    r.press('', { return: true });
    show();
    expect(r.words()).toContain('Stop this model check?');
    release();
    await run.check?.done;
    expect(r.words()).toContain('Sent · reply unverified');
    const notice = 'Model check finished. Inspect the result.';
    expect(r.notifications.getSnapshot().current?.text).toBe(notice);
    r.press('y', { ctrl: true });
    expect(execute).toHaveBeenCalledOnce();
    const reopened = openCheck(run);
    try {
      expect(reopened.r.words()).toContain('Sent · reply unverified');
      expect(reopened.r.notifications.getSnapshot().current?.text).not.toBe(notice);
    } finally {
      reopened.r.host.dispose();
    }
    const seen: string[] = [];
    const stop = r.host.subscribe(() => {
      if (r.host.getSnapshot().frame)
        seen.push(r.notifications.getSnapshot().current?.text ?? '', r.words());
    });
    enabled = false;
    await vi.advanceTimersByTimeAsync(1100);
    stop();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.join(' ')).not.toMatch(/Model check finished|reply unverified|Exact data/u);
    expect(r.words()).toContain('6/6 supported');
    expect(run.inspect().checkUsage?.cost).toBe(10);
  } finally {
    release();
    r.host.dispose();
    run.close();
  }
});

it('retires a group stop confirmation when the last readers finish', async () => {
  const { begin, requests } = setup({ delay: 100 });
  const run = begin();
  await vi.advanceTimersByTimeAsync(210);
  expect(run.inspect()).toMatchObject({ supported: 4, active: 2 });
  const { r, show } = openCheck(run);
  try {
    for (let i = 0; i < 10; i++) {
      const frame = r.host.getSnapshot().frame;
      if (frame && highlightedRow(frame)?.id === 'stop') break;
      r.press('', { downArrow: true });
    }
    show();
    r.press('', { return: true });
    show();
    r.press('', { return: true });
    show();
    expect(r.words()).toContain('Stop all remaining readers?');
    await vi.advanceTimersByTimeAsync(110);
    expect(r.words()).toContain('Verified · 6/6 supported');
    expect(r.notifications.getSnapshot().current?.text).toBe(
      'Readers finished. Inspect the results.',
    );
    r.press('y', { ctrl: true });
    expect(run.inspect()).toMatchObject({ stopped: false, complete: true, spent: 606 });
    expect(requests).toHaveLength(6);
  } finally {
    r.host.dispose();
    run.close();
  }
});

it.each(['chat', 'home'] as const)(
  'keeps the closing hold on the same check from %s',
  async (origin) => {
    let finish = () => {};
    const drain = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const execute = vi.fn<RootCheckPort['execute']>(async () => {
      await drain;
      return { kind: 'used', cost: 10, reply: 'wrong' };
    });
    const run = setup({ check: consumer(execute) }).begin();
    await vi.advanceTimersByTimeAsync(200);
    expect(run.check?.confirm(preview(run))).toBe(true);
    const { r, show } = openCheck(run, origin);
    function press(id: string) {
      for (let i = 0; i < 15; i++) {
        const frame = r.host.getSnapshot().frame;
        if (frame && highlightedRow(frame)?.id === id) {
          show();
          r.press('', { return: true });
          r.show();
          return;
        }
        r.press('', { downArrow: true });
      }
      throw Error('Missing ' + id);
    }
    try {
      press('hold-check');
      expect(run.inspect().check).toEqual({ state: 'waiting', held: true, until: 31200 });
      r.clock.advance(300);
      r.press('', { return: true });
      r.press('', { return: true, eventType: 'repeat' });
      await vi.advanceTimersByTimeAsync(100);
      expect(execute).not.toHaveBeenCalled();
      expect(run.inspect().check).toEqual({ state: 'waiting', held: true, until: 31200 });
      expect(r.words()).toContain('Resume model check spending');
      press('resume-check');
      expect(run.hold('spending', true)).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(execute).not.toHaveBeenCalled();
      show();
      press('resume-check');
      await vi.advanceTimersByTimeAsync(1);
      expect(execute).toHaveBeenCalledOnce();
      press('hold-check');
      finish();
      await run.check?.done;
      expect(run.inspect().check).toEqual({ state: 'unverified', cost: 10 });
      expect(r.words()).not.toContain('Resume model check spending');
      expect(run.hold('spending', false)).toBe(false);
    } finally {
      finish();
      r.host.dispose();
      run.close();
    }
  },
);

it.each(['review', 'retain', 'held'] as const)(
  'keeps the original check cutoff through %s',
  async (mode) => {
    const execute = vi.fn<RootCheckPort['execute']>();
    const rig = setup({
      check: {
        ...consumer(execute),
        retain: async (work) => {
          if (mode === 'retain') await new Promise((resolve) => setTimeout(resolve, 30000));
          await work();
        },
      },
    });
    const run = rig.begin();
    await vi.advanceTimersByTimeAsync(200);
    const view = preview(run);
    if (mode === 'review') vi.setSystemTime(view.deadline - view.timeout);
    expect(run.check?.confirm(view)).toBe(mode !== 'review');
    if (mode === 'held') expect(run.hold('spending', true)).toBe(true);
    await vi.advanceTimersByTimeAsync(30000);
    await run.check?.done;
    expect(run.hold('spending', false)).toBe(false);
    expect(execute).not.toHaveBeenCalled();
    expect(run.check?.confirm(view)).toBe(false);
    expect(run.check?.busy).toBe(false);
    run.close();
  },
);
