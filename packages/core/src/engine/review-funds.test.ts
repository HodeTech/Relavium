import { prepareOutputCapPlan } from '@relavium/llm';
import { expect, it } from 'vitest';
import { BudgetGovernor, BudgetExceededError } from './budget-governor.js';
import { ReviewFunds } from './review-funds.js';

const route = { provider: 'anthropic', model: 'claude-sonnet-4-6' } as const;
const quote = { ...route, attempts: 6, perAttempt: 100, close: 0 };

it('leaves no spendable starts or stale holds after a refused quote', () => {
  const funds = new ReviewFunds(quote);
  expect(funds.open(100, 0)).toBeUndefined();
  expect(funds.remaining).toBe(0);
  expect(funds.pair(800, 0, false)).toBeUndefined();
  expect(funds.remaining).toBe(0);
  expect(funds.pair(2000, 0, false)?.pairs).toHaveLength(6);
  expect(funds.remaining).toBe(1200);
  expect(funds.open(3000, 0)).toBeUndefined();
});
function request(output = 100) {
  const identity = {
    ...route,
    maxTokens: output,
    providerOptions: undefined,
    endpoint: 'official' as const,
  };
  return {
    ...identity,
    route: 'text' as const,
    inputTokensEstimate: 0,
    maxTokensEstimate: undefined,
    outputCapPlan: prepareOutputCapPlan(identity),
  };
}
function governor(cap: number, mode: 'fail' | 'pause_for_approval' | 'warn' = 'fail') {
  return new BudgetGovernor({
    budget: { max_cost_microcents: cap, on_exceed: mode },
    emit: () => Promise.resolve(),
  });
}
async function price() {
  const reader = governor(1_000_000_000);
  const sample = await reader.checkPreEgress(request());
  const value = sample?.reservedMicrocents;
  sample?.release();
  if (!value) throw new Error('missing priced request');
  return value;
}

it('protects the last direct launch even at an affordable total', () => {
  const funds = new ReviewFunds(quote);
  expect(funds.open(1000, 300)?.starts).toHaveLength(6);
  expect(funds.fits(1000, 399)).toBe(true);
  expect(funds.fits(1000, 400)).toBe(false);
  expect(new ReviewFunds({ ...quote, close: 101 }).open(1000, 300)).toBeUndefined();
  expect(new ReviewFunds({ ...quote, close: 100 }).open(1000, 300)).toBeDefined();
});

it.each(['fail', 'pause_for_approval'] as const)(
  'exchanges each planned call exactly once under %s',
  async (mode) => {
    const unit = await price();
    const root = governor(unit * 10, mode);
    const review = root.reserveReview({ ...quote, perAttempt: unit, close: unit });
    if (!review?.close) throw new Error('missing reservation');
    expect(root.reserveReview(quote)).toBeUndefined();
    expect(review.remaining()).toBe(unit * 7);
    expect(root.exposureMicrocents).toBe(0);
    const active = await Promise.all(review.starts.slice(0, 2).map((s) => s.preEgress(request())));
    expect(review.remaining()).toBe(unit * 5);
    expect(root.exposureMicrocents).toBe(unit * 2);
    await expect(review.starts[0]?.preEgress(request())).rejects.toThrow(BudgetExceededError);
    active[0]?.settle(unit);
    active[1]?.release();
    expect(root.exposureMicrocents).toBe(unit);
    for (const seat of review.starts.slice(2)) (await seat.preEgress(request()))?.settle(unit);
    expect(review.remaining()).toBe(unit);
    const closing = await review.close.preEgress(request());
    expect(review.remaining()).toBe(0);
    review.release();
    closing?.settleAtReservedEstimate();
    expect(root.exposureMicrocents).toBe(unit * 6);
    expect(root.conservativeCostMicrocents).toBe(unit);
  },
);

it('blocks a foreground call when its reservation would take the last launch', async () => {
  const unit = await price();
  const root = governor(unit * 10);
  const funds = { ...quote, perAttempt: unit };
  root.updateCost(3 * unit);
  const plan = root.reserveReview(funds);
  if (!plan) throw new Error('no review');
  expect(root.evaluatePreEgress(request()).kind).toBe('fail');
  await expect(root.checkPreEgress(request())).rejects.toMatchObject({
    reason: 'allowance_exhausted',
  });
  const first = await plan.starts[0]?.preEgress(request());
  await expect(root.checkPreEgress(request())).rejects.toThrow(BudgetExceededError);
  first?.release();
  const foreground = await root.checkPreEgress(request());
  expect(foreground?.reservedMicrocents).toBe(unit);
  plan.release();
  expect(root.reserveReview(funds)).toBeUndefined();
  foreground?.release();
  expect(root.reserveReview(funds)).toBeDefined();
});

it.each(['release', 'replace', 'hold', 'seat'] as const)(
  'rechecks a deferred admission on %s',
  async (action) => {
    const unit = await price();
    const root = governor(10 * unit);
    const plan = root.reserveReview({ ...quote, perAttempt: unit });
    if (!plan) throw new Error('no review');
    root.registerLegacyMediaJob('older');
    const blocked = plan.starts[0]?.preEgress(request());
    if (action === 'seat') plan.starts[0]?.release();
    else if (action === 'hold') plan.hold(true);
    else plan.release();
    root.clearLegacyMediaJob('older');
    if (action === 'replace')
      expect(root.reserveReview({ ...quote, perAttempt: unit })).toBeDefined();
    await expect(blocked).rejects.toThrow(BudgetExceededError);
    expect(root.exposureMicrocents).toBe(0);
  },
);

it('uses the remaining tenth for a separately approved close only', async () => {
  const unit = await price();
  const root = governor(unit * 10);
  root.updateCost(unit * 9);
  expect(root.reserveReview({ ...route, attempts: 1, perAttempt: unit, close: 0 })).toBeUndefined();
  expect(
    root.reserveReview({ ...route, attempts: 0, perAttempt: unit, close: unit + 1 }),
  ).toBeUndefined();
  const plan = root.reserveReview({ ...route, attempts: 0, perAttempt: unit, close: unit });
  if (!plan?.close) throw Error('Missing close reservation');
  expect(plan.starts).toHaveLength(0);
  const admission = await plan.close.preEgress(request());
  expect(admission?.reservedMicrocents).toEqual(unit);
  admission?.release();
  plan.release();
});

it('rejects a widened estimate, wrong route or early close', async () => {
  const unit = await price();
  const root = governor(10 * unit);
  const plan = root.reserveReview({ ...quote, perAttempt: unit, close: unit });
  if (!plan?.close) throw new Error('no review');
  await expect(plan.close.preEgress(request())).rejects.toThrow(BudgetExceededError);
  await expect(plan.starts[0]?.preEgress(request(200))).rejects.toThrow(BudgetExceededError);
  const other = root.reserveReview(quote);
  expect(other).toBeUndefined();
  plan.release();
  const changed = root.reserveReview({ ...quote, model: 'another', perAttempt: unit });
  await expect(changed?.starts[0]?.preEgress(request())).rejects.toThrow(BudgetExceededError);
  expect(root.exposureMicrocents).toBe(0);
});

it('includes conservative exposure and refuses nonbinding or invalid limits', () => {
  expect(governor(1000, 'warn').reserveReview(quote)).toBeUndefined();
  const root = governor(1000);
  for (const attempts of [0, 1.2, 202, Infinity])
    expect(root.reserveReview({ ...quote, attempts })).toBeUndefined();
  root.restoreConservativeCost(399);
  const existing = root.reserveAcceptedCost(route.model, 1);
  expect(root.reserveReview(quote)).toBeUndefined();
  existing?.release();
  expect(root.reserveReview(quote)).toBeDefined();
});
it.each([true, false])(
  'keeps the full reader upper bound through settlement (known %s)',
  async (known) => {
    const unit = await price();
    const root = governor(unit * 100);
    root.updateCost(30 * unit);
    const plan = root.reserveReview({ ...quote, perAttempt: unit * 10 });
    if (!plan) throw new Error('no review');
    const first = await plan.starts[0]?.preEgress(request());
    expect(first?.reservedMicrocents).toBe(unit * 10);
    await expect(root.checkPreEgress(request(1800))).rejects.toThrow(BudgetExceededError);
    if (known) first?.settle(10 * unit);
    else first?.settleAtReservedEstimate();
    expect(root.exposureMicrocents).toBe(unit * 40);
    for (const seat of plan.starts.slice(1)) (await seat.preEgress(request()))?.settle(10 * unit);
    expect(root.exposureMicrocents).toBe(unit * 90);
    plan.release();
  },
);

it('keeps a root review reservation opaque, non-transferable and single-use through the ordinary hook', async () => {
  const unit = await price();
  const a = governor(unit * 12),
    b = governor(unit * 12);
  const plan = a.reserveReview({ ...quote, attempts: 1, perAttempt: unit * 10 });
  const ticket = plan?.starts[0];
  if (!ticket) throw new Error('no ticket');
  const claim = { ...request(), reviewReservation: ticket.reservation };
  await expect(b.checkPreEgress(claim)).rejects.toThrow(BudgetExceededError);
  await expect(a.checkPreEgress({ ...claim, reviewReservation: {} })).rejects.toThrow(
    BudgetExceededError,
  );
  await expect(a.checkPreEgress(claim, undefined, true)).rejects.toThrow(BudgetExceededError);
  const active = await a.checkPreEgress(claim);
  expect(active?.reservedMicrocents).toBe(unit * 10);
  await expect(a.checkPreEgress(claim)).rejects.toThrow(BudgetExceededError);
  await expect(ticket.preEgress(request())).rejects.toThrow(BudgetExceededError);
  active?.settleAtReservedEstimate();
  plan?.release();
  expect(a.conservativeCostMicrocents).toBe(unit * 10);
  expect(b.exposureMicrocents).toBe(0);
});

it.each([false, true])(
  'reserves two physical calls for every release reader, extra known retry %s',
  async (retry) => {
    const unit = await price();
    const root = governor(unit * 500);
    const terms = { ...route, assignments: 201, perRequest: unit, retry };
    const plan = root.reserveRelease(terms);
    if (!plan) throw Error('Missing release');
    expect(plan.remaining()).toBe(unit * (402 + Number(retry)));
    expect(root.reserveReview(quote)).toBeUndefined();
    expect(root.reserveRelease(terms)).toBeUndefined();
    for (const assignment of plan.assignments) {
      for (const call of [assignment.read, assignment.answer]) {
        const admission = await call.preEgress(request());
        expect(admission?.reservedMicrocents).toBe(unit);
        admission?.settle(unit);
        await expect(call.preEgress(request())).rejects.toThrow(BudgetExceededError);
      }
    }
    if (retry) (await plan.retry?.preEgress(request()))?.settle(unit);
    expect(plan.remaining()).toBe(0);
    expect(root.exposureMicrocents).toBe((402 + Number(retry)) * unit);
    plan.release();
  },
);
it.each(['read', 'answer'] as const)('retiring a pending %s revokes both seats', async (key) => {
  const unit = await price();
  const root = governor(unit * 4);
  const terms = { ...route, assignments: 1, perRequest: unit, retry: false };
  const plan = root.reserveRelease(terms);
  const pair = plan?.assignments[0];
  if (!plan || !pair) throw Error('Missing release');
  pair[key].release();
  expect(plan.remaining()).toBe(0);
  await expect(pair.read.preEgress(request())).rejects.toThrow(BudgetExceededError);
  await expect(pair.answer.preEgress(request())).rejects.toThrow(BudgetExceededError);
  expect(root.exposureMicrocents).toBe(0);
});
it('applies the direct launch threshold once per release assignment and charges both calls', async () => {
  const unit = await price();
  const terms = { ...route, assignments: 10, perRequest: unit, retry: false };
  expect(governor(20 * unit).reserveRelease(terms)).toBeUndefined();
  expect(
    governor(20 * unit + 1)
      .reserveRelease(terms)
      ?.remaining(),
  ).toBe(20 * unit);
  expect(governor(20 * unit + 1).reserveRelease({ ...terms, retry: true })).toBeUndefined();
  const root = governor(500 * unit);
  for (const assignments of [0, -1, 1.5, 202])
    expect(root.reserveRelease({ ...terms, assignments })).toBeUndefined();
  const plan = root.reserveRelease(terms);
  const seat = plan?.assignments[0];
  if (!plan || !seat) throw Error('Missing release');
  await expect(seat.answer.preEgress(request())).rejects.toThrow(BudgetExceededError);
  await expect(seat.read.preEgress(request())).rejects.toThrow(BudgetExceededError);
  expect(plan.remaining()).toBe(18 * unit);
  plan.release();
  await expect(plan.assignments[1]?.read.preEgress(request())).rejects.toThrow(BudgetExceededError);
});

it('requires an explicit bounded batch, exact remaining work and a single renewal', async () => {
  const unit = await price();
  const root = governor(unit * 20);
  const terms = { ...route, assignments: 4, perRequest: unit, retry: false };
  expect(root.reserveRelease({ ...terms, replacements: 2 })).toBeUndefined();
  const plan = root.reserveRelease(terms);
  if (!plan) throw Error('No plan');
  for (const pair of plan.assignments.slice(0, 2))
    for (const call of [pair.read, pair.answer]) (await call.preEgress(request()))?.settle(unit);
  for (const replacements of [0, -1, 1.5, 5, Number.NaN])
    expect(
      root.reserveRelease({ ...terms, assignments: 2 + replacements, replacements }, plan.renewal),
    ).toBeUndefined();
  expect(
    root.reserveRelease({ ...terms, assignments: 3, replacements: 2 }, plan.renewal),
  ).toBeUndefined();
  expect(plan.remaining()).toBe(4 * unit);
  const replacement = root.reserveRelease({ ...terms, replacements: 2 }, plan.renewal);
  if (!replacement) throw Error('No renewal');
  expect(replacement.remaining()).toBe(8 * unit);
  expect(root.reserveRelease({ ...terms, assignments: 5 }, replacement.renewal)).toBeUndefined();
  replacement.release();
});
it('counts launched pairs and frees unused conditional capacity on renewal', async () => {
  const unit = await price();
  const root = governor(unit * 500);
  const terms = { ...route, assignments: 200, perRequest: unit, retry: false };
  const plan = root.reserveRelease(terms);
  if (!plan) throw Error('No plan');
  const first = plan.assignments[0],
    last = plan.assignments.at(-1);
  if (!first || !last) throw Error('Missing pair');
  for (const call of [first.read, first.answer]) (await call.preEgress(request()))?.settle(unit);
  expect(
    root.reserveRelease({ ...terms, assignments: 201, replacements: 2 }, plan.renewal),
  ).toBeUndefined();
  last.read.release();
  const repair = root.reserveRelease({ ...terms, replacements: 2 }, plan.renewal);
  expect(repair?.remaining()).toBe(400 * unit);
  repair?.release();
});
it('renews the outstanding pair atomically and only for the original owner and price', async () => {
  const unit = await price();
  const root = governor(6 * unit);
  const terms = { ...route, assignments: 2, perRequest: unit, retry: false };
  const plan = root.reserveRelease(terms);
  if (!plan) throw Error();
  const [first, other] = plan.assignments;
  if (!first || !other) throw Error();
  for (const ticket of [first.read, first.answer])
    (await ticket.preEgress(request()))?.settle(unit);
  expect(plan.remaining()).toBe(2 * unit);
  expect(root.reserveRelease(terms, {})).toBeUndefined();
  expect(root.reserveRelease({ ...terms, model: 'changed' }, plan.renewal)).toBeUndefined();
  expect(root.reserveRelease({ ...terms, assignments: 3 }, plan.renewal)).toBeUndefined();
  expect(plan.remaining()).toBe(2 * unit);
  const repair = root.reserveRelease(terms, plan.renewal);
  expect(repair?.remaining()).toBe(4 * unit);
  plan.release();
  expect(repair?.current()).toBe(true);
  await expect(other.read.preEgress(request())).rejects.toThrow(BudgetExceededError);
  await expect(root.checkPreEgress(request())).rejects.toThrow(BudgetExceededError);
  repair?.release();
  expect(root.exposureMicrocents).toBe(2 * unit);
});

it.each([false, true])(
  'admits one final affordable send behind a shared barrier, reverse %s',
  async (reverse) => {
    const unit = await price();
    const root = governor(unit);
    root.registerLegacyMediaJob('older');
    const sends: string[] = [];
    const send = async (id: string) => {
      const charge = await root.checkPreEgress(request());
      if (!charge) throw Error('No monetary reservation');
      sends.push(id);
      return charge;
    };
    const owners = ['parent', 'worker'];
    if (reverse) owners.reverse();
    const claims = Promise.allSettled(owners.map(send));
    await Promise.resolve();
    expect(sends).toEqual([]);
    expect(root.exposureMicrocents).toBe(0);
    root.clearLegacyMediaJob('older');
    const outcomes = await claims;
    expect(sends).toHaveLength(1);
    expect(outcomes.map((entry) => entry.status)).toContain('rejected');
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') expect(outcome.reason).toBeInstanceOf(BudgetExceededError);
      else {
        expect(outcome.value.reservedMicrocents).toBe(unit);
        outcome.value.settle(unit);
        outcome.value.settle(unit);
      }
    }
    await expect(send('late')).rejects.toThrow(BudgetExceededError);
    expect(sends).toHaveLength(1);
    expect(root.exposureMicrocents).toBe(unit);
  },
);
