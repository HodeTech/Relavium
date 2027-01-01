import { expect, it } from 'vitest';
import { assessReview } from './review-admission.js';
import { ReviewPool, type ReviewLease } from './review-pool.js';
import { ReviewWindow } from './review-window.js';

type Schedule = (i: number) => {
  branch: number;
  after: string[];
  durationMs: number;
  microcents: number;
};

function create(
  count = 6,
  seats = 2,
  replacement: string | undefined = 'p3',
  chain: boolean | 'pair' | Schedule = false,
  asks = 0,
  spread = false,
) {
  const members = Array.from({ length: count }, (_, i) => 'p' + i);
  const estimate = { requests: 2, questions: 0, microcents: 10, evidenceBytes: 10, durationMs: 1 };
  const schedule = members.map((_, i) => (typeof chain === 'function' ? chain(i) : undefined));
  const admitted = assessReview(
    {
      generation: 1,
      operation: 'job',
      source: 'inventory',
      recipient: 'root',
      purpose: 'inspect',
      objective: 'compare',
      replacement,
      positions: members.map((id, i) => ({
        id,
        subject: id,
        occurrence: 1,
        predicate: 'check',
        role: 'reader',
        members: [id],
        method: 'independent',
        choice: { key: 'inherit' },
        after:
          schedule[i]?.after ??
          (chain === 'pair' ? (i > 1 ? ['p' + String(i - 2)] : []) : chain && i > 0 ? ['p0'] : []),
      })),
    },
    {
      inventory: {
        id: 'inventory',
        members,
        bytes: count,
        sizes: members.map(() => 1),
        current: () => true,
      },
      allowance: {
        attempts: count + 1,
        residents: seats,
        microcents: 5000,
        evidenceBytes: 5000,
        deadline: 5000,
        questions: asks,
        requests: 500,
      },
      preparationMicrocents: 0,
      now: 0,
      close: estimate,
      reviewed: () => true,
      quote: (job, repair) => {
        const i = members.indexOf(job.id);
        return {
          permission: {},
          scope: 'chat',
          validThrough: 5000,
          estimate: {
            ...estimate,
            durationMs: schedule[i]?.durationMs ?? estimate.durationMs,
            microcents: schedule[i]?.microcents ?? estimate.microcents,
            questions: !repair && i < asks ? 1 : 0,
          },
        };
      },
    },
  );
  if (admitted.state !== 'eligible') throw new Error('Expected eligible work');
  return new ReviewPool(
    admitted,
    members.map((id, i) => ({
      id,
      branch: 'section' + (schedule[i]?.branch ?? (!spread && asks ? i : Math.floor(i / 2))),
      mayAsk: i < asks,
      route: i % 2 ? 'b' : 'a',
    })),
  );
}
const open = { now: 1, routes: new Set(['a', 'b']), authorized: true };
function take(pool: ReviewPool, now = 1) {
  const lease = pool.claim({ ...open, now });
  if (!lease) throw new Error('No eligible work');
  return lease;
}
it.each([true, false])(
  'breaks simultaneous dependency ties by the plan with reversed completion %s',
  (reverse) => {
    const pool = create(4, 2, 'p3', 'pair');
    const initial = [take(pool), take(pool)];
    for (const lease of reverse ? initial.reverse() : initial)
      expect(pool.settle(lease, 'equal', 1)).toBe(true);
    expect([take(pool).position, take(pool).position]).toEqual(['p2', 'p3']);
  },
);

it.each([true, false])(
  'counts every required check once before a single replacement (consent %s)',
  (consent) => {
    const pool = create();
    const actual: ReviewLease[] = [];
    for (let i = 0; i < 3; i++) {
      const a = take(pool),
        b = take(pool);
      actual.push(a, b);
      expect(pool.claim(open)).toBeUndefined();
      for (const lease of [b, a]) {
        expect(pool.settle(lease, lease.position === 'p3' ? 'missing' : 'equal', 1)).toBe(true);
        expect(pool.settle(lease, 'different', 1)).toBe(false);
      }
    }
    expect(new Set(actual.map((x) => x.position)).size).toBe(6);
    const first = pool.inspect(1);
    expect(first).toMatchObject({ supported: 5, attempts: 6, residents: 0, gaps: ['p3'] });
    expect(pool.inspect(1)).toEqual(first);
    const repair = pool.repair({ ...open, authorized: consent });
    expect(pool.repair({ ...open, authorized: consent })).toBeUndefined();
    if (consent) {
      if (!repair) throw new Error('Missing repair');
      const old = actual.find((x) => x.position === 'p3');
      if (!old) throw new Error('Missing first attempt');
      expect(pool.settle(old, 'different', 1)).toBe(false);
      expect(pool.settle(repair, 'equal', 1)).toBe(true);
      expect(pool.inspect(1)).toMatchObject({ supported: 6, attempts: 7, residents: 0, gaps: [] });
    } else expect(pool.inspect(1)).toEqual(first);
  },
);
it('repairs an unmet prerequisite before its dependants can start', () => {
  const pool = create(3, 1, 'p0', true);
  const first = take(pool);
  pool.settle(first, 'missing', 1);
  expect(pool.claim(open)).toBeUndefined();
  const repair = pool.repair(open);
  if (!repair) throw new Error('Missing replacement');
  pool.settle(repair, 'equal', 1);
  for (let n = 0; n < 2; n++) pool.settle(take(pool), 'equal', 1);
  expect(pool.inspect(1)).toMatchObject({ supported: 3, attempts: 4 });
});
it('rotates ready sections across wakes and skips a saturated route', () => {
  const pool = create(10, 1);
  for (let n = 0; n < 5; n++) {
    const lease = take(pool, n + 1);
    expect(lease.position).toBe('p' + n * 2);
    pool.settle(lease, 'different', n + 1);
  }
  const blocked = pool.claim({ ...open, now: 8, routes: new Set(['a']) });
  expect(blocked).toBeUndefined();
  expect(pool.inspect(8)).toMatchObject({ oldestReadyMs: 8, residents: 0 });
  expect(take(pool, 9).position).toBe('p1');
});
it('retains physical owners through stop and never reissues a cancelled attempt', () => {
  const pool = create();
  const lease = take(pool);
  pool.stop();
  expect(pool.inspect(2)).toMatchObject({ residents: 1, attempts: 1, supported: 0 });
  expect(pool.claim(open)).toBeUndefined();
  expect(pool.settle(lease, 'equal', 2)).toBe(false);
  expect(pool.inspect(2)).toMatchObject({ residents: 0, attempts: 1, supported: 0 });
});
it('rotates past a questioner before it can take the last resident slot', () => {
  const pool = create(200, 20, undefined, false, 20);
  const leases = Array.from({ length: 20 }, () => take(pool));
  const independent = leases.find((x) => !x.mayAsk);
  if (!independent) throw new Error('Starved independent work');
  for (const claim of leases) if (claim.mayAsk) expect(pool.question(claim, 1, 10)).toBe(true);
  expect(pool.inspect(1)).toMatchObject({ waiting: 19, residents: 20 });
  pool.settle(independent, 'equal', 2);
  expect(take(pool, 2).mayAsk).toBe(false);
  expect(pool.expire(10)).toHaveLength(19);
  for (const claim of leases) expect(pool.answer(claim, 10)).toBe(false);
  expect(pool.inspect(10)).toMatchObject({ waiting: 0, residents: 20 });
});

it('distinguishes dispersed questions from a fully occupied relay', () => {
  for (const all of [false, true]) {
    const pool = create(200, 20, undefined, false, all ? 200 : 20, true);
    const live = Array.from({ length: 20 }, () => take(pool));
    for (const lease of live) if (lease.mayAsk) expect(pool.question(lease, 1, 10)).toBe(true);
    expect(pool.inspect(1)).toMatchObject({ waiting: all ? 20 : 10, residents: 20, attempts: 20 });
    expect(pool.inspect(1).positions.filter((p) => p.state === 'ready')).toHaveLength(180);
    expect(pool.claim(open)).toBeUndefined();
    const first = live[0];
    if (!first) throw new Error('Missing worker');
    expect(pool.answer(first, 2)).toBe(true);
    expect(pool.answer(first, 3)).toBe(false);
    expect(pool.question(first, 4, 10)).toBe(false);
    expect(pool.settle(first, 'equal', 5)).toBe(true);
    expect(take(pool, 5).attempt).toBe(21);
  }
});
it('pauses starts without losing returns or reviving an expired claim', () => {
  const pool = create();
  const lease = take(pool);
  pool.hold(true);
  expect(pool.claim(open)).toBeUndefined();
  expect(pool.settle({ ...lease }, 'equal', 1)).toBe(false);
  expect(pool.settle(lease, 'equal', 1)).toBe(true);
  pool.hold(false);
  expect(pool.claim({ ...open, authorized: false })).toBeUndefined();
  const next = take(pool, 2);
  expect(pool.expire(5000)).toEqual([next]);
  expect(pool.settle(next, 'equal', 5000)).toBe(false);
  expect(pool.claim({ ...open, now: 5001 })).toBeUndefined();
  expect(pool.inspect(5001)).toMatchObject({ residents: 0, supported: 1, attempts: 2 });
});
it('lets the available route progress without claiming the entire queue', () => {
  const pool = create(200, 4);
  const b = { ...open, routes: new Set(['b']) };
  for (let round = 0; round < 25; round++) {
    const live = Array.from({ length: 4 }, () => pool.claim(b));
    expect(pool.claim(b)).toBeUndefined();
    for (const lease of live.reverse()) {
      if (!lease) throw new Error('Lost a ready position');
      expect(lease.route).toBe('b');
      expect(pool.settle(lease, 'equal', 1)).toBe(true);
    }
  }
  expect(pool.claim(b)).toBeUndefined();
  expect(pool.inspect(1)).toMatchObject({ residents: 0, attempts: 100, supported: 100 });
  expect(take(pool).route).toBe('a');
});

it.each([false, true])(
  'reserves the sole resident only for reachable independent work (same section %s)',
  (together) => {
    const pool = create(2, 1, 'p1', false, 1, together);
    const a = { ...open, routes: new Set(['a']) };
    expect(pool.claim({ ...open, routes: new Set() })).toBeUndefined();
    const ask = pool.claim(a);
    expect(ask).toMatchObject({ position: 'p0', route: 'a', mayAsk: true, attempt: 1 });
    if (!ask) throw Error('No questioner');
    expect(pool.question(ask, 1, 10)).toBe(true);
    expect(pool.claim(open)).toBeUndefined();
    expect(pool.inspect(2)).toMatchObject({
      residents: 1,
      waiting: 1,
      attempts: 1,
      oldestReadyMs: 2,
    });
    expect(pool.answer(ask, 2)).toBe(true);
    expect(pool.settle(ask, 'equal', 2)).toBe(true);
    expect(pool.claim({ ...a, now: 3 })).toBeUndefined();
    expect(take(pool, 4)).toMatchObject({ position: 'p1', route: 'b', mayAsk: false, attempt: 2 });

    const both = create(2, 1, 'p1', false, 1, together);
    expect(take(both)).toMatchObject({ position: 'p1', route: 'b', mayAsk: false });
  },
);
it('rechecks route feasibility on the last of two seats while a question retains its resident', () => {
  const pool = create(4, 2, 'p3', false, 3);
  const a = { ...open, routes: new Set(['a']) };
  const first = take(pool);
  expect(pool.question(first, 1, 10)).toBe(true);
  const next = pool.claim(a);
  expect(next).toMatchObject({ position: 'p2', route: 'a', mayAsk: true });
  if (!next) throw Error('Lost reachable work');
  expect(pool.claim(open)).toBeUndefined();
  expect(pool.settle(next, 'equal', 2)).toBe(true);
  const priority = take(pool, 2);
  expect(priority).toMatchObject({ position: 'p3', route: 'b', mayAsk: false, attempt: 3 });
  expect(pool.settle(priority, 'equal', 3)).toBe(true);
  expect(take(pool, 3)).toMatchObject({ position: 'p1', route: 'b', mayAsk: true, attempt: 4 });
  expect(pool.stop()).toHaveLength(2);
  expect(pool.claim({ ...open, now: 4 })).toBeUndefined();
});
it('protects an open independent route even if another independent route is closed', () => {
  const pool = create(6, 1, 'p3', false, 3);
  const a = { ...open, routes: new Set(['a']) };
  const job = pool.claim(a);
  expect(job).toMatchObject({ position: 'p4', route: 'a', mayAsk: false });
  if (!job) throw Error();
  expect(pool.settle(job, 'equal', 1)).toBe(true);
  expect(pool.claim(a)).toMatchObject({ position: 'p0', route: 'a', mayAsk: true });
});

it('considers newly ready dependants in the current window only', () => {
  for (const reachable of [true, false]) {
    // The two chains are p0→p2 on A and p1→p3 on B.
    const pool = create(4, 1, 'p3', 'pair', 3);
    for (const position of ['p0', 'p1']) {
      const lease = take(pool);
      expect(lease.position).toBe(position);
      expect(pool.settle(lease, 'equal', 1)).toBe(true);
    }
    expect(pool.claim({ ...open, now: 2, routes: new Set() })).toBeUndefined();
    expect(pool.inspect(2)).toMatchObject({ residents: 0, attempts: 2, oldestReadyMs: 1 });
    const next = pool.claim({ ...open, now: 3, routes: new Set(reachable ? ['a', 'b'] : ['a']) });
    expect(next?.position).toBe(reachable ? 'p3' : 'p2');
    if (!next) throw Error('No ready dependant');
    expect(pool.settle(next, 'equal', 4)).toBe(true);
    expect(take(pool, 5).position).toBe(reachable ? 'p2' : 'p3');
  }
});

it.each([1, 2, 4])(
  'agrees with least recently served eligible sections over changing routes at width %i',
  (seats) => {
    // Two alternating routes in each of four sections. Repeat every three-window
    // sequence twice and then open both routes to drain the remaining positions.
    const windows = [new Set<string>(), new Set(['a']), new Set(['b']), open.routes];
    for (const asks of [1, 3, 7]) {
      for (const first of windows)
        for (const second of windows)
          for (const third of windows) {
            const pool = create(8, seats, 'p3', false, asks, true);
            const pending = new Set(Array.from({ length: 8 }, (_, i) => i));
            const active: ReviewLease[] = [];
            const served = new Map<number, number>();
            let grants = 0;
            for (const [index, routes] of [
              first,
              second,
              third,
              first,
              second,
              third,
              ...Array<Set<string>>(8).fill(open.routes),
            ].entries()) {
              const now = index + 1;
              const returned = active.shift();
              if (returned) {
                if (returned.mayAsk) expect(pool.answer(returned, now)).toBe(true);
                expect(pool.settle(returned, 'equal', now)).toBe(true);
              }
              for (;;) {
                const eligible = [...pending].filter((i) => routes.has(i % 2 ? 'b' : 'a'));
                const independent = eligible.filter((i) => i >= asks);
                const candidates =
                  active.length === seats - 1 && independent.length ? independent : eligible;
                const age = (i: number) => served.get(Math.floor(i / 2)) ?? 0;
                const expected =
                  active.length === seats
                    ? undefined
                    : candidates.sort((a, b) => age(a) - age(b) || a - b)[0];
                const lease = pool.claim({ now, routes, authorized: true });
                if (expected === undefined) {
                  expect(lease).toBeUndefined();
                  break;
                }
                if (!lease || lease.position !== 'p' + expected)
                  throw Error('Unexpected grant for width ' + seats + ' at ' + now);
                if (lease.mayAsk) expect(pool.question(lease, now, 100)).toBe(true);
                served.set(Math.floor(expected / 2), ++grants);
                pending.delete(expected);
                active.push(lease);
              }
            }
            expect(grants).toBe(8);
            for (const lease of active) {
              if (lease.mayAsk) expect(pool.answer(lease, 15)).toBe(true);
              expect(pool.settle(lease, 'equal', 15)).toBe(true);
            }
            expect(pool.inspect(15)).toMatchObject({ attempts: 8, supported: 8, residents: 0 });
          }
    }
  },
);

it.each([false, true])(
  'preserves a one-seat rotation when two new sections wake (unequal costs %s)',
  (unequal) => {
    // The first three sections each have three ready jobs. Sections 3 and 4
    // join only when p0 and p1 settle. Neither can cut into an active round.
    const pool = create(11, 1, 'p3', (i) => ({
      branch: i < 9 ? i % 3 : i - 6,
      after: i < 9 ? [] : ['p' + (i - 9)],
      microcents: unequal && i % 3 === 0 ? 50 : 10,
      durationMs: i % 3 === 0 ? 30 : 1,
    }));
    let now = 1;
    const grants: string[] = [];
    for (let i = 0; i < 11; i++) {
      const lease = take(pool, now);
      const estimate = pool.reservation(lease);
      if (!estimate) throw Error('Missing quote');
      grants.push(lease.position);
      now += estimate.durationMs;
      // A wake immediately before teardown cannot spend the next turn.
      expect(pool.claim({ ...open, now })).toBeUndefined();
      expect(pool.settle(lease, 'equal', now)).toBe(true);
      expect(pool.settle(lease, 'equal', now)).toBe(false);
    }
    expect(grants).toEqual(['p0', 'p1', 'p2', 'p3', 'p9', 'p4', 'p10', 'p5', 'p6', 'p7', 'p8']);
    expect(pool.inspect(now)).toMatchObject({ attempts: 11, residents: 0, supported: 11 });
  },
);

it.each(['success', 'cancelled'] as const)(
  'keeps a saturated route in line until the root releases its only permit after %s',
  (outcome) => {
    const route = new ReviewWindow(1);
    const request = { now: 1, deadline: 50, current: true, held: false, priced: true };
    const root = route.acquire(request);
    if (root.state !== 'ready') throw Error('No root permit');
    // Leave a second resident free to isolate the route limit from the pool limit.
    const pool = create(4, 2);
    const wake = (now: number, deadline = request.deadline) => {
      const ready = route.inspect({ ...request, now, deadline }).state === 'ready';
      return pool.claim({ ...open, now, routes: ready ? open.routes : new Set(['b']) });
    };
    for (const id of ['p1', 'p3']) {
      const lease = wake(1);
      if (!lease) throw Error('Idle while route B is free');
      expect(lease.position).toBe(id);
      expect(pool.settle(lease, 'different', 1)).toBe(true);
    }
    expect(wake(49)).toBeUndefined();
    expect(route.active).toBe(1);
    expect(pool.inspect(49)).toMatchObject({ residents: 0, attempts: 2, oldestReadyMs: 49 });
    expect(route.release(root.permit, outcome)).toBe(true);
    const first = wake(49);
    expect(first?.position).toBe('p0');
    if (!first) throw Error('Lost the first branch');
    const worker = route.acquire({ ...request, now: 49 });
    if (worker.state !== 'ready') throw Error('No worker permit');
    expect(pool.inspect(49).residents).toBe(1);
    expect(wake(49)).toBeUndefined();
    expect(route.release(worker.permit, 'success')).toBe(true);
    expect(pool.settle(first, 'equal', 49)).toBe(true);
    expect(wake(50)).toBeUndefined();
    expect(route.inspect({ ...request, now: 50 }).state).toBe('expired');
    const next = wake(51, 100);
    if (!next) throw Error('No work under the new request window');
    expect(next.position).toBe('p2');
    const last = route.acquire({ ...request, now: 51, deadline: 100 });
    if (last.state !== 'ready') throw Error('No permit for the final branch');
    expect(route.release(last.permit, 'success')).toBe(true);
    expect(route.active).toBe(0);
    expect(pool.settle(next, 'equal', 51)).toBe(true);
    expect(pool.inspect(51)).toMatchObject({ residents: 0, attempts: 4, supported: 4 });
  },
);

it('explains a saturated relay until actual teardown without using the inspection as a wake', () => {
  const pool = create(200, 20, undefined, false, 200, true);
  const leases = Array.from({ length: 20 }, () => take(pool));
  for (const [i, lease] of leases.entries()) expect(pool.question(lease, 1, 10 + i)).toBe(true);
  for (const at of [2, 10])
    expect(pool.inspect(at, open.routes)).toMatchObject({
      ready: 180,
      residents: 20,
      waiting: 20,
      wait: { cause: 'questions', until: 10 },
    });
  const [first] = leases;
  if (!first) throw Error('Missing lease');
  expect(pool.answer(first, 10)).toBe(false);
  expect(pool.expire(10)).toEqual([first]);
  expect(pool.inspect(10, open.routes)).toMatchObject({
    stopping: 1,
    residents: 20,
    waiting: 19,
    wait: { cause: 'teardown', until: 11 },
  });
  expect(pool.claim({ ...open, now: 10 })).toBeUndefined();
  expect(pool.settle(first, 'cancelled', 11)).toBe(false);
  expect(pool.inspect(11, open.routes).wait).toBeUndefined();
  expect(take(pool, 11).attempt).toBe(21);
});

it('shows a route wait only when no ready assignment can run in the supplied window', () => {
  const pool = create(2, 1, 'p0', false, 1);
  const aOnly = new Set(['a']);
  expect(pool.inspect(1, new Set()).wait).toEqual({ cause: 'routes', until: 5000 });
  expect(pool.inspect(1, aOnly).wait).toBeUndefined();
  const lease = pool.claim({ ...open, routes: aOnly });
  if (!lease) throw Error('Missing lease');
  expect(lease.position).toBe('p0');
  expect(pool.inspect(1, aOnly).wait?.cause).toBe('residents');
  expect(pool.settle(lease, 'equal', 2)).toBe(true);
  expect(pool.inspect(2, aOnly).wait?.cause).toBe('routes');
  pool.hold(true);
  expect(pool.inspect(2, open.routes).wait?.cause).toBe('hold');
  pool.hold(false);
  expect(pool.inspect(5000, open.routes).wait?.cause).toBe('clock');
  expect(pool.expire(5000)).toEqual([]);
  expect(pool.inspect(5000, open.routes).wait).toBeUndefined();
});

it('keeps the next relay deadline during teardown with spare seats but no ready work', () => {
  const pool = create(3, 3, 'p0', false, 2);
  const a = take(pool),
    b = take(pool),
    c = take(pool);
  expect(pool.question(a, 1, 10)).toBe(true);
  expect(pool.question(b, 1, 11)).toBe(true);
  expect(pool.settle(c, 'equal', 2)).toBe(true);
  expect(pool.inspect(2, open.routes).wait).toEqual({ cause: 'questions', until: 10 });
  expect(pool.expire(10)).toEqual([a]);
  expect(pool.inspect(10, open.routes).wait).toEqual({ cause: 'teardown', until: 11 });
  expect(pool.expire(11)).toEqual([b]);
});

it.each([
  { seats: 20, ask: 200 },
  { seats: 20, ask: 20 },
  { seats: 1, ask: 20 },
])(
  'retains $seats seats independently of four request permits with $ask questioners',
  ({ seats, ask }) => {
    const pool = create(200, seats, undefined, false, ask);
    const window = new ReviewWindow(4);
    const send = { now: 1, deadline: 100, current: true, held: false, priced: true };
    const questions: ReviewLease[] = [];
    const finished: string[] = [];
    while (questions.length < seats) {
      const batch: { lease: ReviewLease; permit: object }[] = [];
      for (let n = 0; n < Math.min(4, seats - questions.length); n++) {
        const lease = take(pool);
        const request = window.acquire(send);
        if (request.state !== 'ready') throw Error('Missing request permit');
        batch.push({ lease, permit: request.permit });
      }
      if (batch.length === 4) expect(window.inspect(send).state).toBe('busy');
      for (const { lease, permit } of batch) {
        expect(window.release(permit, 'success')).toBe(true);
        if (lease.mayAsk) {
          expect(pool.question(lease, 1, 10)).toBe(true);
          questions.push(lease);
        } else {
          expect(questions).toHaveLength(seats - 1);
          expect(pool.settle(lease, 'equal', 1)).toBe(true);
          finished.push(lease.position);
        }
      }
      expect(window.active).toBe(0);
      if (ask === 20 && finished.length === 180 && questions.length < seats)
        expect(pool.inspect(1)).toMatchObject({ residents: seats - 1, supported: 180 });
    }
    expect(finished).toEqual(Array.from({ length: 200 - ask }, (_, n) => 'p' + (ask + n)));
    expect(pool.inspect(1, open.routes)).toMatchObject({
      waiting: seats,
      residents: seats,
      ready: ask - seats,
      supported: 200 - ask,
      wait: { cause: 'questions', until: 10 },
    });
    expect(pool.claim(open)).toBeUndefined();
    expect(pool.expire(10)).toEqual(questions);
    expect(pool.inspect(10)).toMatchObject({ residents: seats, stopping: seats });
    for (const question of questions) expect(pool.answer(question, 10)).toBe(false);
    for (const [index, question] of questions.entries()) {
      expect(pool.settle(question, 'cancelled', 11)).toBe(false);
      expect(pool.inspect(11).residents).toBe(seats - index - 1);
    }
    expect(pool.inspect(11).residents).toBe(0);
  },
);
