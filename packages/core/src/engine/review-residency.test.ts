import { expect, it } from 'vitest';
import { assessReview, type ReviewCapacity } from './review-admission.js';
import { ReviewDelivery } from './review-delivery.js';
import { ReviewGrouping } from './review-grouping.js';
import { ReviewPool } from './review-pool.js';
import { ReviewWindow } from './review-window.js';

function control(leads = 1, leaves = 100, seats = 2, captures = seats, maxDepth = 3) {
  const prefix = Array.from({ length: leads }, (_, i) => 'lead' + i);
  const ids = prefix.concat(Array.from({ length: leaves }, (_, i) => 'p' + i));
  const plan = {
    generation: 1,
    operation: 'batch',
    source: 'inventory',
    objective: 'check',
    recipient: 'root',
    purpose: 'inspect',
    positions: ids.map((id, index) => ({
      id,
      subject: id,
      members: [id],
      predicate: 'check',
      occurrence: 1,
      role: index < leads ? 'lead' : 'reader',
      choice: { key: 'inherit' },
      method: index < leads ? 'inspect' : 'independent',
      after: new Array<string>(),
    })),
  };
  const lanes = ids.map((id, index) => ({
    id,
    route: 'a',
    mayAsk: false,
    branch: index < leads ? id : 'section' + Math.floor((index - leads) / 10),
  }));
  const estimate = { requests: 1, durationMs: 1, questions: 0, evidenceBytes: 10, microcents: 1 };
  const host: ReviewCapacity = {
    now: 0,
    preparationMicrocents: 0,
    ...(leads ? { residency: { leads: prefix, captures, maxDepth } } : {}),
    inventory: {
      id: 'inventory',
      members: ids,
      sizes: ids.map(() => 1),
      bytes: ids.length,
      current: () => true,
    },
    reviewed: (_, path) => path?.leads.join() === (leads ? prefix.join() : undefined),
    allowance: {
      residents: seats,
      deadline: 2000,
      attempts: ids.length,
      requests: ids.length + 1,
      microcents: ids.length + 1,
      evidenceBytes: 2000,
      questions: 10,
    },
    quote: () => ({ permission: {}, scope: 'task', validThrough: 2000, estimate }),
    close: estimate,
  };
  return {
    plan,
    prefix,
    host,
    lanes,
    start: () => {
      const admitted = assessReview(plan, host);
      if (admitted.state !== 'eligible') throw Error('Unexpected refusal');
      return { pool: new ReviewPool(admitted, lanes), admitted };
    },
  };
}
const open = { now: 1, routes: new Set(['a']), authorized: true };
function take(pool: ReviewPool) {
  const lease = pool.claim(open);
  if (!lease) throw Error('No resident');
  return lease;
}

it.each([
  [1, 1, 2, 3],
  [1, 2, 1, 3],
  [2, 3, 3, 2],
  [3, 4, 4, 3],
  [1, 2, 2, 1],
  [1, 2, 2, 4],
  [1, 3, 1.5, 2],
])(
  'refuses %i leads with %i residents, %i captures and depth %i',
  (leads, seats, captures, depth) => {
    const { plan, host } = control(leads, 100, seats, captures, depth);
    expect(assessReview(plan, host)).toEqual({ state: 'held', reason: 'capacity' });
  },
);

it.each(
  [1, 2, 4].flatMap((seats) =>
    (['silent', 'success', 'cancelled'] as const).map((root) => ({ seats, root })),
  ),
)('rotates ten sections of ten with $seats slots and a $root root', ({ seats, root }) => {
  const resident = seats > 1;
  const { pool, admitted } = control(Number(resident), 100, seats, resident ? 2 : 1).start();
  const window = new ReviewWindow(1);
  const send = { now: 1, deadline: 2000, held: false, current: true, priced: true };
  const physical = () => {
    const permit = window.acquire(send);
    if (permit.state !== 'ready') throw Error('Missing permit');
    expect(window.release(permit.permit, 'success')).toBe(true);
  };
  const lead = resident ? take(pool) : undefined;
  if (lead) {
    expect(lead.parent).toBeUndefined();
    expect(pool.claim(open)).toBeUndefined();
    expect(pool.settle(lead, 'equal', 1)).toBe(false);
    physical();
    expect(pool.join(lead, 1)).toBe(true);
    expect(pool.join(lead, 1)).toBe(false);
    expect(pool.reservation(lead)).toBeUndefined();
  }
  if (root !== 'silent') {
    const stream = window.acquire(send);
    if (stream.state !== 'ready') throw Error('Missing root permit');
    const routes = () => new Set(window.inspect(send).state === 'ready' ? ['a'] : []);
    expect(pool.claim({ ...open, routes: routes() })).toBeUndefined();
    expect(pool.inspect(1, routes())).toMatchObject({
      ready: 100,
      residents: Number(resident),
      wait: { cause: 'routes', until: 2000 },
    });
    expect(window.release(stream.permit, root)).toBe(true);
    expect(pool.inspect(1, routes()).wait).toBeUndefined();
  }
  expect(admitted.summary).toMatchObject({
    positions: 100 + Number(resident),
    attempts: 100 + Number(resident),
    physicalRequests: 101 + Number(resident),
    residents: 1 + Number(resident),
  });
  for (let i = 0; i < 100; i++) {
    const leaf = take(pool);
    expect(leaf.parent).toBe(lead?.position);
    expect(leaf.position).toBe('p' + (10 * (i % 10) + Math.floor(i / 10)));
    expect(pool.join(leaf, 1)).toBe(false);
    expect(pool.claim(open)).toBeUndefined();
    physical();
    expect(pool.settle(leaf, 'equal', 1)).toBe(true);
  }
  if (lead) {
    expect(pool.reservation(lead)).toBeDefined();
    expect(pool.settle(lead, 'equal', 1)).toBe(true);
  }
  physical();
  expect(pool.inspect(1)).toMatchObject({
    residents: 0,
    ready: 0,
    supported: 100 + Number(resident),
  });
});

it('retains the immutable return chain during a cyclic revision and reverse completion', () => {
  const { host, plan, start, prefix, lanes } = control(2, 1, 3);
  const { pool, admitted } = start();
  const audiences = new Map(admitted.plan.positions.map((p) => [p.id, {}]));
  expect(() => new ReviewGrouping(admitted, {}, 0, audiences)).toThrow('cannot be regrouped');
  expect(() => new ReviewDelivery(pool)).toThrow('immediate-parent delivery');
  const { residency, ...capacity } = host;
  expect(residency).toBeDefined();
  const flat = assessReview(plan, { ...capacity, reviewed: () => true });
  if (flat.state !== 'eligible') throw Error('Missing flat control');
  expect(() => new ReviewGrouping(flat, {}, 0, audiences)).not.toThrow();
  expect(() => new ReviewDelivery(new ReviewPool(flat, lanes))).not.toThrow();
  const lead = take(pool);
  expect(pool.join(lead, 1)).toBe(true);
  const child = take(pool);
  expect(child.parent).toBe(lead.position);
  expect(pool.join(child, 1)).toBe(true);
  const leaf = take(pool);
  expect(leaf.parent).toBe(child.position);
  expect(pool.settle(child, 'missing', 1)).toBe(false);
  // The child already waits for its leaf. A new wait for the child
  // in the other direction must not modify the running operation.
  plan.positions[2]?.after.push(child.position);
  expect(assessReview({ ...plan, generation: 2 }, host).state).toBe('held');
  prefix.reverse();
  expect(admitted.residency?.leads).toEqual(['lead0', 'lead1']);
  expect(pool.settle(leaf, 'equal', 1)).toBe(true);
  expect(pool.settle(lead, 'equal', 1)).toBe(false);
  expect(pool.settle(child, 'equal', 1)).toBe(true);
  expect(pool.settle(lead, 'equal', 1)).toBe(true);
  expect(pool.inspect(1)).toMatchObject({ residents: 0, supported: 3 });
});

it.each(['stop', 'expire', 'missing'] as const)(
  'retains each nested capture through %s',
  (mode) => {
    const { pool } = control(2, 1, 3).start();
    const lead = take(pool);
    expect(pool.join(lead, 1)).toBe(true);
    const child = take(pool);
    expect(pool.join(child, 1)).toBe(true);
    const leaf = take(pool);
    const now = mode === 'expire' ? 2000 : 1;
    if (mode === 'missing') {
      expect(pool.settle(leaf, 'missing', now)).toBe(true);
      for (const owner of [child, lead]) {
        expect(pool.reservation(owner)).toBeUndefined();
        expect(pool.settle(owner, 'equal', now)).toBe(false);
        expect(pool.settle(owner, 'missing', now)).toBe(true);
      }
    } else {
      expect(mode === 'stop' ? pool.stop() : pool.expire(now)).toEqual([leaf, child, lead]);
      expect(pool.stop()).toEqual([]);
      for (const [i, owner] of [leaf, child, lead].entries()) {
        expect(pool.inspect(now)).toMatchObject({ residents: 3 - i, stopping: 3 - i });
        expect(pool.settle(owner, 'equal', now)).toBe(false);
        expect(pool.settle(owner, 'equal', now)).toBe(false);
      }
    }
    expect(pool.inspect(now)).toMatchObject({ residents: 0, supported: 0 });
  },
);

it('does not accept a different parent, repair, asking reader or blind lead', () => {
  const { host, plan } = control();
  const before = plan.positions[0];
  if (!before) throw Error('Missing lead');
  expect(assessReview({ ...plan, replacement: 'p0' }, host).state).toBe('held');
  expect(assessReview(plan, { ...host, reviewed: () => false }).state).toBe('held');
  expect(
    assessReview(plan, { ...host, residency: { leads: ['p0'], captures: 2, maxDepth: 3 } }).state,
  ).toBe('held');
  expect(
    assessReview(plan, {
      ...host,
      quote: (job, repair) => {
        const offer = host.quote(job, repair);
        return (
          offer && { ...offer, estimate: { ...offer.estimate, questions: Number(job.id === 'p0') } }
        );
      },
    }).state,
  ).toBe('held');
  before.method = 'independent';
  expect(assessReview(plan, host).state).toBe('held');
});

it.each([true, false])(
  'counts late teardown before the expiry wake once, lead first %s',
  (first) => {
    const { pool } = control(1, 1, 2).start();
    const lead = take(pool);
    expect(pool.join(lead, 1)).toBe(true);
    const leaf = take(pool);
    for (const [i, lease] of (first ? [lead, leaf] : [leaf, lead]).entries()) {
      expect(pool.settle(lease, 'equal', 2000)).toBe(false);
      expect(pool.inspect(2000)).toMatchObject({ residents: 1 - i, supported: 0 });
    }
    expect(pool.expire(2000)).toEqual([]);
  },
);

it.each(['seat', 'funds', 'depth', 'capture', 'path', 'close', 'final check'] as const)(
  'rejects a changed %s during preflight',
  (change) => {
    const { plan, host } = control(1, 1, 2);
    const allowance = { ...host.allowance };
    const residency = { leads: ['lead0'], captures: 2, maxDepth: 3 };
    const close = { ...host.close };
    let checks = 0;
    expect(
      assessReview(plan, {
        ...host,
        allowance,
        residency,
        close,
        reviewed: () => {
          if (change === 'seat') allowance.residents = 1;
          return true;
        },
        quote: (job, repair) => {
          if (change === 'funds') allowance.microcents = 0;
          if (change === 'depth') residency.maxDepth = 1;
          if (change === 'path') residency.leads[0] = 'p0';
          if (change === 'capture') residency.captures = 1;
          if (change === 'close') close.durationMs = 2001;
          return host.quote(job, repair);
        },
        inventory: {
          ...host.inventory,
          current: () => {
            if (++checks === 2 && change === 'final check') allowance.deadline = 1;
            return true;
          },
        },
      }).state,
    ).toBe('held');
  },
);
