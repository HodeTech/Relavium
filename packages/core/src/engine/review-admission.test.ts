import { ReviewPool } from './review-pool.js';
import { ReviewDelivery } from './review-delivery.js';
import { expect, it, vi } from 'vitest';
import type { ReviewPlan, ReviewPosition } from '@relavium/shared';
import { assessReview, type ReviewCapacity } from './review-admission.js';

const job = (id: string): ReviewPosition => ({
  id,
  subject: id,
  occurrence: 1,
  predicate: 'compare',
  members: [id],
  role: 'reader',
  choice: { key: 'inherit' },
  method: 'independent',
  after: [],
});
const first = job('first'),
  second = job('second');
const plan: ReviewPlan = {
  operation: 'review',
  generation: 1,
  source: 'input',
  objective: 'read',
  recipient: 'root',
  purpose: 'inspect',
  positions: [first, second],
};
const estimate = { requests: 2, questions: 1, evidenceBytes: 100, microcents: 10, durationMs: 5 };
const permission = {};
const host: ReviewCapacity = {
  inventory: {
    id: 'input',
    members: ['first', 'second'],
    bytes: 42,
    sizes: [21, 21],
    current: () => true,
  },
  now: 0,
  preparationMicrocents: 5,
  allowance: {
    attempts: 3,
    residents: 1,
    requests: 8,
    questions: 4,
    evidenceBytes: 400,
    microcents: 45,
    deadline: 30,
  },
  close: estimate,
  reviewed: () => true,
  quote: () => ({ permission, scope: 'chat', estimate, validThrough: 30 }),
};
it('reserves the worst reviewed branch, closing request and one extra attempt together', () => {
  const secondIf = {
    ...second,
    after: ['first'],
    when: { position: 'first', outcome: 'different' as const },
    members: ['first'],
  };
  const conditional = {
    ...plan,
    positions: [{ ...first, members: ['first', 'second'] }, secondIf],
    replacement: 'first',
  };
  const quote = vi.fn(host.quote);
  expect(assessReview(conditional, { ...host, quote })).toMatchObject({
    state: 'eligible',
    summary: {
      positions: 2,
      attempts: 3,
      physicalRequests: 8,
      observations: 3,
      receiptCapacity: 5,
      residents: 1,
      depth: 2,
      edges: 1,
      microcents: 45,
    },
  });
  expect(quote).toHaveBeenLastCalledWith(conditional.positions[0], true);
  for (const change of [
    { attempts: 2 },
    { residents: 0 },
    { requests: 7 },
    { questions: 3 },
    { evidenceBytes: 399 },
    { deadline: 20 },
    { microcents: 44 },
  ]) {
    expect(
      assessReview(conditional, { ...host, allowance: { ...host.allowance, ...change } }).state,
    ).toBe('held');
  }
});
it('rejects invalid scope before obtaining a quote', () => {
  const quote = vi.fn(host.quote);
  for (const change of [
    { extra: true },
    { replacement: 'missing' },
    { source: 'other' },
    { positions: [first, first] },
    { positions: [{ ...first, members: ['first', 'first'] }, second] },
    {
      positions: [
        { ...first, after: ['second'] },
        { ...second, after: ['first'] },
      ],
    },
    { positions: [first, { ...second, after: ['absent'] }] },
    { positions: [first, { ...second, subject: 'first' }] },
    { positions: [first, { ...second, subject: 'first', occurrence: 3 }] },
    { positions: [first, { ...second, when: { position: 'first', outcome: 'equal' } }] },
    { positions: [first] },
  ])
    expect(assessReview({ ...plan, ...change }, { ...host, quote }).state).toBe('held');
  expect(assessReview(plan, { ...host, quote, reviewed: () => false }).state).toBe('held');
  expect(quote).not.toHaveBeenCalled();
  expect(
    assessReview(
      { ...plan, positions: [first, { ...second, subject: 'first', occurrence: 2 }] },
      host,
    ).state,
  ).toBe('eligible');
});
it('requires a new review when regrouping the same inventory and retains the admitted scope', () => {
  const proposal = { ...plan, positions: [job('first'), job('second')] };
  const original = assessReview(proposal, host);
  if (original.state !== 'eligible') throw Error('Missing original admission');
  proposal.generation++;
  proposal.positions.splice(0, 2, { ...first, members: ['first', 'second'] });
  const quote = vi.fn(host.quote);
  const matches = (approved: ReviewPlan) => (value: ReviewPlan) =>
    value.generation === approved.generation &&
    value.positions.length === approved.positions.length &&
    value.positions.every((position, i) => {
      const old = approved.positions[i];
      return (
        old?.id === position.id &&
        old.members.length === position.members.length &&
        position.members.every((member, j) => old.members[j] === member)
      );
    });
  const reassigned = {
    ...plan,
    positions: [
      { ...first, members: ['second'] },
      { ...second, members: ['first'] },
    ],
  };
  for (const change of [proposal, reassigned]) {
    const reviewed = vi.fn(matches(original.plan));
    expect(assessReview(change, { ...host, reviewed, quote })).toEqual({
      state: 'held',
      reason: 'scope',
    });
    expect(reviewed).toHaveBeenCalledWith(change);
  }
  expect(quote).not.toHaveBeenCalled();
  expect(assessReview(proposal, { ...host, reviewed: matches(proposal), quote })).toMatchObject({
    state: 'eligible',
    plan: proposal,
    summary: { positions: 1, observations: 2 },
  });
  expect(quote).toHaveBeenCalledTimes(1);
  expect(original.plan).toEqual(plan);
  expect(original.summary).toMatchObject({ positions: 2, observations: 2 });
});

it('does not reuse a task permission across assignments or a repair', () => {
  const task = () => ({ scope: 'task' as const, permission, estimate, validThrough: 30 });
  expect(assessReview(plan, { ...host, quote: task })).toEqual({
    state: 'held',
    reason: 'permission',
  });
  expect(
    assessReview(
      { ...plan, replacement: 'first' },
      { ...host, quote: (job) => (job.id === 'first' ? task() : host.quote(job, false)) },
    ).state,
  ).toBe('held');
  expect(assessReview(plan, { ...host, quote: () => ({ ...task(), permission: {} }) }).state).toBe(
    'eligible',
  );
  expect(assessReview(plan, { ...host, quote: () => undefined }).state).toBe('held');
});
it('distinguishes a complete empty selection from denied access and lost authority', () => {
  const inventory = { ...host.inventory, members: [], sizes: [], bytes: 0 };
  expect(assessReview({ ...plan, positions: [] }, { ...host, inventory }).state).toBe('empty');
  expect(
    assessReview(
      { ...plan, positions: [] },
      { ...host, inventory: { ...inventory, current: () => false } },
    ).state,
  ).toBe('held');
  const current = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  expect(assessReview(plan, { ...host, inventory: { ...host.inventory, current } })).toEqual({
    state: 'held',
    reason: 'inventory',
  });
});

it('checks authorization, preparation and close even for an empty collection', () => {
  const empty = { ...plan, positions: [] };
  let allowed = true;
  const inventory = { ...host.inventory, members: [], sizes: [], bytes: 0, current: () => allowed };
  for (const change of [
    { now: 30 },
    { preparationMicrocents: 40 },
    { close: { ...estimate, requests: 9 } },
  ]) {
    expect(assessReview(empty, { ...host, inventory, ...change }).state).toBe('held');
  }
  expect(
    assessReview(empty, {
      ...host,
      inventory,
      reviewed: () => {
        allowed = false;
        return true;
      },
    }),
  ).toEqual({ state: 'held', reason: 'inventory' });
});

it('reserves actual input bytes for each occurrence and repair before the closing allowance', () => {
  for (const sizes of [
    [101, 1],
    [1, 101],
    [50, 49],
    [-1, 101],
  ]) {
    const inventory = { ...host.inventory, bytes: 102, sizes };
    expect(assessReview(plan, { ...host, inventory }).state).toBe('held');
  }
  const inventory = { ...host.inventory, bytes: 102, sizes: [2, 100] };
  expect(assessReview({ ...plan, replacement: 'second' }, { ...host, inventory })).toMatchObject({
    state: 'eligible',
    summary: { readBytes: 202 },
  });
});

it.each([199, 200, 201, 256, 257])(
  'keeps %i short independent positions distinct from a replacement allowance',
  (size) => {
    const members = Array.from({ length: size }, (_, n) => 'row-' + n);
    const cost = { ...estimate, questions: 0 };
    const quote = vi.fn(() => ({
      permission,
      scope: 'chat' as const,
      estimate: cost,
      validThrough: 2000,
    }));
    const reviewed = vi.fn(host.reviewed);
    const decision = assessReview(
      {
        ...plan,
        positions: members.map(job),
        replacement: members[0],
      },
      {
        ...host,
        inventory: { ...host.inventory, members, bytes: size, sizes: members.map(() => 1) },
        allowance: {
          attempts: 201,
          residents: 4,
          requests: 404,
          questions: 0,
          evidenceBytes: 20200,
          microcents: 2025,
          deadline: 2000,
        },
        close: cost,
        quote,
        reviewed,
      },
    );
    if (size > 200) {
      expect(decision).toEqual({ state: 'held', reason: 'proposal' });
      expect(reviewed).not.toHaveBeenCalled();
      expect(quote).not.toHaveBeenCalled();
      return;
    }
    expect(decision).toMatchObject({
      state: 'eligible',
      summary: { positions: size, attempts: size + 1, residents: 4, observations: size },
    });
    expect(quote).toHaveBeenCalledTimes(size + 1);
    expect(quote).toHaveBeenLastCalledWith(job('row-0'), true);
  },
);

it.each([
  [6000, 0, 300000, 2],
  [6000, 6000, 306000, 2],
  [7000, 0, 350000, 2],
  [6000, 90000, 390000, 2],
  [18000, 0, 900000, 6],
] as const)(
  'requires evidence through close before promising four-wide waves of %i ms and %i ms of delay',
  (durationMs, delay, parallelEnd, calls) => {
    const members = Array.from({ length: 200 }, (_, n) => 'row-' + n);
    const positions = members.map(job);
    // The host has no proof of overlapping waves. Its serial upper bound
    // also covers the one mathematically feasible four-wide schedule.
    const serialEnd = durationMs * positions.length + delay;
    const cost = { ...estimate, questions: 0, durationMs, requests: calls, evidenceBytes: 2048 };
    const physicalRequests = 200 * calls + 2;
    const admit = (validThrough: number, requests = physicalRequests) =>
      assessReview(
        { ...plan, positions, purpose: 'synthesize' },
        {
          ...host,
          inventory: { ...host.inventory, members, bytes: 200, sizes: members.map(() => 1) },
          allowance: {
            attempts: 200,
            residents: 4,
            requests,
            questions: 0,
            evidenceBytes: 201 * cost.evidenceBytes,
            microcents: 2015,
            deadline: serialEnd + 2,
          },
          close: { ...cost, requests: 2, durationMs: delay },
          quote: () => ({ permission, scope: 'chat', estimate: cost, validThrough }),
        },
      );
    expect(50 * durationMs + delay).toBe(parallelEnd);
    const firstExpiry = durationMs + 300000;
    expect(parallelEnd >= firstExpiry).toBe(parallelEnd !== 300000);
    for (const expiry of [durationMs + 60000, firstExpiry, serialEnd]) {
      expect(admit(expiry)).toEqual({ state: 'held', reason: 'deadline' });
    }
    expect(admit(serialEnd + 1, physicalRequests - 1)).toEqual({
      state: 'held',
      reason: 'capacity',
    });
    const admitted = admit(serialEnd + 1);
    expect(admitted).toMatchObject({
      state: 'eligible',
      expires: serialEnd + 1,
      summary: { durationMs: serialEnd, residents: 4, attempts: 200, physicalRequests },
    });
    if (admitted.state !== 'eligible') throw Error('Missing longer grant');
    const pool = new ReviewPool(
      admitted,
      positions.map(({ id }) => ({ id, branch: 'read', route: 'route', mayAsk: false })),
    );
    const delivery = new ReviewDelivery(pool);
    const reader = {};
    const routes = new Set(['route']);
    let now = 0;
    for (let i = 0; i < 200; i++) {
      const lease = pool.claim({ now, authorized: true, routes });
      if (!lease) throw Error('Missing claim');
      const observation = { member: lease.position, version: 'v1', unit: 'ms', value: 10 };
      const origin = {
        owner: lease,
        reader,
        contentVersion: 'v1',
        assignment: 1,
        revision: 1,
        expires: serialEnd + 1,
        current: () => true,
      };
      now += durationMs;
      expect(
        delivery.capture(
          lease,
          origin,
          [{ ...observation, baseline: 10 }],
          { observations: [observation], verdict: 'equal' },
          now,
        ),
      ).toBe('equal');
    }
    now += delay;
    expect(now).toBe(serialEnd);
    for (const { id } of positions) {
      const packet = delivery.select(id, reader, now);
      if (!packet) throw Error('Missing authorized packet');
      expect(delivery.consumed(packet.handle, reader, packet.report, now)).toBe(true);
    }
    expect(delivery.verify(reader, now).complete).toBe(true);
    delivery.close();
  },
);

it('rejects a missing delivery destination before reserving a producer', () => {
  const quote = vi.fn(host.quote);
  for (const recipient of [undefined, '', '   ']) {
    expect(assessReview({ ...plan, recipient }, { ...host, quote })).toEqual({
      state: 'held',
      reason: 'proposal',
    });
  }
  expect(quote).not.toHaveBeenCalled();
});
