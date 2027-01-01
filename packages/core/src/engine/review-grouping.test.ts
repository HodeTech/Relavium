import { expect, it } from 'vitest';
import { assessReview } from './review-admission.js';
import { ReviewGrouping } from './review-grouping.js';

const ids = Array.from({ length: 200 }, (_, i) => 'item-' + i);
const root = {};
const audience = {};
const window = { stamp: {}, now: 5, pendingMicrocents: 3000, closeMs: 20, authorized: true };
const capacity = { ...window, pendingMicrocents: 4000 };
const forecast = {
  estimates: Array.from({ length: 10 }, () => ({ microcents: 200, durationMs: 200 })),
  revisionMicrocents: 10,
  beforeMicrocents: 2600,
  afterMicrocents: 2000,
  durationMs: 2000,
};
function partition(width: number, list = ids) {
  return Array.from({ length: Math.ceil(list.length / width) }, (_, i) =>
    list.slice(i * width, (i + 1) * width),
  );
}
function fixture(width = 1, mode = 'flexible', bound = 4) {
  const estimate = {
    requests: 1,
    questions: 0,
    evidenceBytes: 200,
    durationMs: 20,
    microcents: 20,
  };
  const plan = {
    operation: 'inspect',
    generation: 1,
    objective: 'checks',
    recipient: 'root',
    purpose: 'inspect',
    source: 'snapshot',
    positions: ids.map((id, i) => ({
      id,
      subject: id,
      predicate: 'check',
      occurrence: 1,
      members: [id],
      role: 'reader',
      choice: { key: 'inherit' },
      method: mode === 'fresh' ? 'independent' : 'inspect',
      after: mode === 'dag' && i % 20 >= 2 ? [ids[i - 2]] : [],
    })),
  };
  const admitted = assessReview(plan, {
    now: 1,
    inventory: {
      id: 'snapshot',
      members: ids,
      bytes: 200,
      sizes: ids.map(() => 1),
      current: () => true,
    },
    reviewed: () => true,
    preparationMicrocents: 0,
    quote: () => ({ estimate, permission: {}, scope: 'task', validThrough: 5000 }),
    close: estimate,
    allowance: {
      attempts: 200,
      residents: 4,
      requests: 201,
      questions: 0,
      evidenceBytes: 40200,
      microcents: 4020,
      deadline: 5000,
    },
  });
  if (admitted.state !== 'eligible') throw new Error('Expected the reviewed inventory.');
  return new ReviewGrouping(
    admitted,
    root,
    bound,
    new Map(ids.map((id, i) => [id, mode === 'mixed' && i === 2 ? {} : audience])),
    partition(width),
  );
}
function complete(pool: ReviewGrouping, ticket = pool.claim(capacity), shared = 0) {
  if (!ticket) throw new Error('Expected a live sample.');
  const usage = {
    durationMs: 3 + ticket.batch.length,
    sharedInputs: shared,
    toolRounds: 1,
    peakBytes: 200,
    communicationMicrocents: 2,
    verificationMicrocents: ticket.batch.length,
    microcents: 4 + ticket.batch.length,
  };
  expect(pool.settle(ticket, new Set(ticket.batch), usage, window)).toBe(true);
  expect(pool.settle(ticket, new Set(ticket.batch), usage, window)).toBe(false);
}
function offer(pool: ReviewGrouping, next = partition(20, ids.slice(1))) {
  const size = Math.floor(2000 / next.length);
  const estimates = next.map((_, i) => {
    const share = i === 0 ? 2000 - size * (next.length - 1) : size;
    return { microcents: share, durationMs: share };
  });
  return pool.propose(root, pool.inspect().revision, next, window, { ...forecast, estimates });
}
it.each([200, 20, 5, 1])('keeps exactly 200 per-item receipts under groups of %i', (width) => {
  const pool = fixture(width);
  for (let i = 0; i < 200 / width; i++) complete(pool);
  const report = pool.inspect();
  expect(report).toMatchObject({
    attempts: 200 / width,
    discovery: 'allocated',
    sample: { items: 200, errors: 0, microcents: 200 + 800 / width, durationMs: 200 + 600 / width },
  });
  expect(report.settled.map((r) => r.id)).toEqual(ids);
  expect(new Set(report.settled.map((r) => r.assignment)).size).toBe(200 / width);
  if (width !== 1) expect(() => fixture(width, 'fresh')).toThrow('Incompatible');
  else expect(fixture(width, 'fresh').claim(capacity)?.batch).toHaveLength(1);
});

it('charges the actual sample once and requires new evidence before a reversal', () => {
  const pool = fixture(5);
  expect(offer(pool)).toBeUndefined();
  complete(pool, undefined, 4);
  const view = offer(pool, partition(20, ids.slice(5)));
  if (!view) throw new Error('review missing');
  expect(view).toMatchObject({
    generation: 2,
    savingMicrocents: 590,
    sample: { items: 5, sharedInputs: 4 },
  });
  expect(pool.decide({ ...view }, true, window)).toBe('stale');
  expect(pool.decide(view, true, window)).toBe('accepted');
  expect(pool.decide(view, true, window)).toBe('stale');
  expect(offer(pool, partition(5, ids.slice(5)))).toBeUndefined();
  complete(pool);
  const reverse = offer(pool, partition(5, ids.slice(25)));
  if (!reverse) throw new Error('new overlap missing');
  expect(pool.decide(reverse, true, window)).toBe('accepted');
  for (let i = 0; i < 35; i++) complete(pool);
  const report = pool.inspect();
  expect(report).toMatchObject({
    generation: 3,
    attempts: 37,
    revisionMicrocents: 20,
    sample: { items: 200, sharedInputs: 4, microcents: 348 },
  });
  expect(report.settled.map((s) => s.id)).toEqual(ids);
  expect(report.settled.map((s) => s.assignment.generation)).toEqual([
    ...Array<number>(5).fill(1),
    ...Array<number>(20).fill(2),
    ...Array<number>(175).fill(3),
  ]);
});
it.each(['fresh', 'mixed', 'dag'])('preserves the %s boundary', (mode) => {
  const pool = fixture(1, mode);
  complete(pool);
  expect(offer(pool)).toBeUndefined();
  expect(pool.inspect().pending).toEqual(partition(1, ids.slice(1)));
});
it('refuses lost, duplicated, cyclic or substituted work and stops at the discovery bound', () => {
  const pool = fixture(1, 'dag');
  complete(pool);
  const next = partition(1, ids.slice(1));
  expect(pool.propose({}, pool.inspect().revision, next, window, forecast)).toBeUndefined();
  for (const proposal of [
    next.slice(1),
    [...next, ['item-1']],
    next.slice().reverse(),
    [...next.slice(1), ['unknown']],
  ])
    expect(offer(pool, proposal)).toBeUndefined();
  expect(pool.inspect().discovery).toBe('bound');
});
it.each(['claim', 'answer', 'report', 'stop', 'expiry', 'charge', 'decline', 'withdrawal'])(
  'keeps the accepted generation after %s',
  (race) => {
    const pool = fixture();
    complete(pool);
    const lease = race === 'report' ? pool.claim(capacity) : undefined;
    const view = offer(pool, partition(20, ids.slice(lease ? 2 : 1)));
    if (!view) throw new Error('missing review');
    if (race === 'report') complete(pool, lease);
    if (race === 'claim') expect(pool.claim(capacity)?.batch).toEqual(['item-1']);
    if (race === 'stop') pool.stop();
    const latest = {
      ...window,
      stamp: race === 'answer' ? {} : window.stamp,
      now: race === 'expiry' ? 5000 : 10,
      pendingMicrocents: race === 'charge' ? 2500 : 3000,
      authorized: race !== 'withdrawal',
    };
    expect(pool.decide(view, race !== 'decline', latest)).toBe(
      race === 'decline' ? 'declined' : 'stale',
    );
    expect(pool.inspect()).toMatchObject({ generation: 1, revisionMicrocents: 0 });
    expect(pool.inspect().pending.flat()).toEqual(ids.slice(lease || race === 'claim' ? 2 : 1));
  },
);
it('reserves revision cost and the last inspection window before presenting a change', () => {
  for (const change of [
    { estimates: forecast.estimates.slice(1) },
    { afterMicrocents: 1999 },
    { durationMs: 1999 },
    { afterMicrocents: 2590 },
    { durationMs: 4975 },
    { revisionMicrocents: -1 },
    { beforeMicrocents: 4000, afterMicrocents: 3000 },
  ]) {
    const pool = fixture();
    complete(pool);
    expect(
      pool.propose(root, pool.inspect().revision, partition(20, ids.slice(1)), window, {
        ...forecast,
        ...change,
      }),
    ).toBeUndefined();
  }
});

it.each([false, true])(
  'rechecks the whole pending forecast before a claim · revised=%s',
  (revised) => {
    for (const exhausted of ['money', 'time']) {
      const pool = fixture();
      if (revised) {
        complete(pool);
        const proposal = offer(pool);
        if (!proposal) throw Error('No proposal');
        expect(pool.decide(proposal, true, window)).toBe('accepted');
      }
      const prior = pool.inspect();
      const cost = revised ? 2000 : 4000;
      const closeBy = 5000 - 20 - cost;
      const current = { ...window, stamp: {}, pendingMicrocents: cost, now: closeBy - 1 };
      expect(
        pool.claim(
          exhausted === 'money'
            ? { ...current, pendingMicrocents: cost - 1 }
            : { ...current, now: closeBy },
        ),
      ).toBeUndefined();
      expect(pool.inspect()).toEqual(prior);
      if (exhausted === 'money') {
        const accepted = pool.claim(current);
        expect(accepted?.batch).toHaveLength(revised ? 20 : 1);
        const left = cost - (revised ? 200 : 20);
        expect(pool.claim({ ...current, pendingMicrocents: left - 1 })).toBeUndefined();
        expect(pool.claim({ ...current, pendingMicrocents: left })).toBeDefined();
      }
    }
  },
);
