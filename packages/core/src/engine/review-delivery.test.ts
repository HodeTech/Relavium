import { expect, it } from 'vitest';
import { assessReview } from './review-admission.js';
import { ReviewPool, type ReviewLease } from './review-pool.js';
import { ReviewDelivery } from './review-delivery.js';

function group(size = 6, facts = 1, deadline = 5000) {
  const positions = Array.from({ length: size }, (_, i) => ({
    id: 'p' + i,
    subject: 's' + i,
    occurrence: 1,
    predicate: 'compare',
    role: 'reader',
    method: 'independent',
    choice: { key: 'inherit' },
    after: [],
    members: Array.from({ length: facts }, (_, n) => 'm' + i + '-' + n),
  }));
  const members = positions.flatMap((job) => job.members);
  const estimate = {
    requests: 2,
    questions: 0,
    microcents: 10,
    evidenceBytes: 2048,
    durationMs: 1,
  };
  const admitted = assessReview(
    {
      operation: 'check',
      objective: 'compare',
      source: 'v1',
      recipient: 'root',
      generation: 1,
      purpose: 'synthesize',
      replacement: 'p3',
      positions,
    },
    {
      inventory: {
        id: 'v1',
        members,
        bytes: members.length,
        sizes: members.map(() => 1),
        current: () => true,
      },
      allowance: {
        attempts: size + 1,
        residents: size === 6 ? 2 : 20,
        requests: 500,
        questions: 0,
        microcents: 5000,
        evidenceBytes: 500000,
        deadline,
      },
      now: 0,
      preparationMicrocents: 0,
      reviewed: () => true,
      close: estimate,
      quote: () => ({ scope: 'chat', estimate, permission: {}, validThrough: deadline }),
    },
  );
  if (admitted.state !== 'eligible') throw new Error('Expected eligible comparison');
  const pool = new ReviewPool(
    admitted,
    positions.map((job, i) => ({
      id: job.id,
      branch: 's' + Math.floor(i / 2),
      mayAsk: false,
      route: 'public',
    })),
  );
  const delivery = new ReviewDelivery(pool);
  const window = { now: 1, routes: new Set(['public']), authorized: true };
  const reader = {};
  const revoked = new Set<string>();
  const owner = (lease: ReviewLease) => ({
    reader,
    owner: lease,
    assignment: 1,
    revision: 1,
    expires: 1000,
    contentVersion: 'v1',
    current: () => !revoked.has(lease.position),
  });
  function evidence(lease: ReviewLease) {
    const job = positions.find((row) => row.id === lease.position);
    if (!job) throw new Error('Missing position');
    const observations = job.members.map((member) => ({
      member,
      version: 'v1',
      unit: 'ms',
      value: lease.position === 'p1' ? 12 : 21,
    }));
    return {
      expected: observations.map((item) => ({ ...item, baseline: 21 })),
      report: { observations, verdict: lease.position === 'p1' ? 'different' : 'equal' },
    };
  }
  function take() {
    const lease = pool.claim(window);
    if (!lease) throw new Error('Missing claim');
    return lease;
  }
  return { pool, delivery, reader, revoked, owner, evidence, take, window, positions };
}

it('retires projected receipts at the earliest admission deadline even with a longer owner grant', () => {
  const { reader, take, owner, evidence, delivery } = group(6, 1, 100);
  const lease = take();
  const { expected, report } = evidence(lease);
  expect(delivery.capture(lease, owner(lease), expected, report, 1)).toBe('equal');
  const selected = delivery.select(lease.position, reader, 99);
  if (!selected) throw Error('Missing selection');
  expect(delivery.consumed(selected.handle, reader, selected.report, 100)).toBe(false);
  expect(delivery.reconcile(0, reader, 100)?.items[0]?.state).toBe('expired');
  expect(delivery.select(lease.position, reader, 99)).toBeUndefined();
  expect(delivery.verify(reader, 100)?.observations.verified).toBe(0);
});

it.each([
  { size: 6, facts: 1, consent: true },
  { size: 6, facts: 1, consent: false },
  { size: 200, facts: 5, consent: true },
])(
  'holds every handoff through its consumer for $size positions with repair $consent',
  ({ size, facts, consent }) => {
    const { pool, delivery, reader, owner, evidence, take, window, positions } = group(size, facts);
    const held: ReviewLease[] = [];
    let missing: ReviewLease | undefined;
    const order: string[] = [];
    function complete(lease: ReviewLease) {
      const { expected, report } = evidence(lease);
      const actual =
        lease === missing
          ? { observations: report.observations.slice(0, -1), verdict: 'incomplete' }
          : report;
      expect(delivery.capture(lease, owner(lease), expected, actual, 1)).toBe(
        lease === missing ? 'missing' : report.verdict,
      );
      order.push(lease.position);
      expect(delivery.capture(lease, owner(lease), expected, report, 1)).toBeUndefined();
    }
    for (let n = 0; n < size; n++) {
      const lease = take();
      if (lease.position === 'p3') {
        missing = lease;
        continue;
      }
      if (!held.length && n === 0) {
        held.push(lease);
        continue;
      }
      complete(lease);
      for (const first of held.splice(0)) complete(first);
    }
    if (!missing) throw new Error('No gap');
    complete(missing);
    expect(order.at(-1)).toBe('p3');
    for (let n = 0; n < 2; n++) {
      const status = delivery.verify(reader, 1);
      expect(status.observations).toEqual({
        required: size * facts,
        verified: size * facts - 1,
        contributors: size - Number(facts === 1),
      });
      expect(status.supported).toHaveLength(size - 1);
      expect(status.gaps).toEqual(['p3']);
      expect(status.unused).toHaveLength(size - 1);
      expect(status.complete).toBe(false);
    }
    const repair = pool.repair({ ...window, authorized: consent });
    expect(pool.repair({ ...window, authorized: consent })).toBeUndefined();
    if (repair) complete(repair);
    expect(pool.inspect(1).attempts).toBe(size + Number(consent));
    let cursor = 0;
    for (;;) {
      const page = delivery.page(cursor, 13);
      if (!page) throw new Error('Missing return page');
      expect(delivery.page(cursor, 13)).toEqual(page);
      expect(page.next).toBeGreaterThan(cursor);
      cursor = page.next;
      if (!page.more) break;
    }
    expect(cursor).toBe(size + Number(consent));
    for (const job of positions) {
      expect(delivery.select(job.id, {}, 1)).toBeUndefined();
      const selection = delivery.select(job.id, reader, 1);
      if (job.id === 'p3' && !consent) {
        expect(selection).toBeUndefined();
        continue;
      }
      if (!selection) throw new Error('Expected an authorized projection');
      const { handle, report } = selection;
      expect(delivery.consumed(handle, reader, { ...report, observations: [] }, 1)).toBe(false);
      expect(delivery.consumed(handle, reader, { ...report, attempt: report.attempt + 1 }, 1)).toBe(
        false,
      );
      expect(delivery.consumed(handle, reader, report, 1)).toBe(true);
      expect(delivery.consumed(handle, reader, report, 1)).toBe(false);
    }
    expect(delivery.verify(reader, 1)).toMatchObject({
      complete: consent,
      differences: ['p1'],
      unused: [],
      disputes: [],
    });
    delivery.close();
    expect(delivery.page(0, 1)).toBeUndefined();
  },
);

it('separates withdrawal, contradictions and clipping from absence and acceptance', () => {
  const { delivery, owner, evidence, reader, take, revoked } = group();
  for (const change of ['wrong', 'clipped', 'withdraw', 'expired']) {
    const lease = take();
    const { report, expected } = evidence(lease);
    if (change === 'wrong') report.verdict = report.verdict === 'equal' ? 'different' : 'equal';
    if (change === 'clipped') report.verdict = 'x'.repeat(2049);
    const state = delivery.capture(lease, owner(lease), expected, report, 1);
    if (change === 'wrong' || change === 'clipped') {
      expect(state).toBe('disputed');
      continue;
    }
    const selection = delivery.select(lease.position, reader, 1);
    if (!selection) throw new Error('Missing projection');
    if (change === 'withdraw') revoked.add(lease.position);
    expect(
      delivery.consumed(
        selection.handle,
        reader,
        selection.report,
        change === 'expired' ? 1000 : 1,
      ),
    ).toBe(false);
    revoked.clear();
    expect(delivery.select(lease.position, reader, 1)).toBeUndefined();
  }
  expect(delivery.verify(reader, 1).disputes).toHaveLength(2);
});

it.each([
  [6000, 0, 0, 0],
  [6000, 0, 6000, 4],
  [7000, 0, 0, 28],
  [6000, 90000, 0, 60],
  [18000, 0, 0, 132],
] as const)(
  'rechecks 50 waves against actual return grants at %i ms per wave, pause %i, tail %i',
  (duration, pause, tail, expired) => {
    const { pool, reader, owner, window, delivery, evidence } = group(200, 5, 1200000);
    const ids: string[] = [];
    let now = 0;
    for (let wave = 0; wave < 50; wave++) {
      if (wave === 25) now += pause;
      const leases = Array.from({ length: 4 }, () => pool.claim({ ...window, now }));
      now += duration;
      for (const lease of leases) {
        if (!lease) throw new Error('No lease');
        const { report, expected } = evidence(lease);
        ids.push(lease.position);
        expect(
          delivery.capture(
            lease,
            { ...owner(lease), expires: now + 300000 },
            expected,
            report,
            now,
          ),
        ).toBe(report.verdict);
      }
    }
    const at = now + tail;
    const outcome = delivery.verify(reader, at);
    expect(new Set(outcome.gaps)).toEqual(new Set(ids.slice(0, expired)));
    expect(new Set(outcome.supported)).toEqual(new Set(ids.slice(expired)));
    expect(outcome.observations.verified).toBe(5 * (200 - expired));
    for (const [index, id] of ids.entries()) {
      const selected = delivery.select(id, reader, at);
      if (index < expired) expect(selected).toBeUndefined();
      else if (!selected || !delivery.consumed(selected.handle, reader, selected.report, at))
        throw new Error('Incorrect grant');
    }
    expect(delivery.verify(reader, at).complete).toBe(!expired);
  },
);

it.each(['silent', 'last', 'blocked', 'expired'] as const)(
  'drains committed receipts on the bounded clock without relying on a final event · %s',
  (mode) => {
    const { pool, reader, owner, take, evidence, delivery } = group(200, 5, 100000);
    const seen = new Map<number, string>();
    let cursor = 0;
    function tick(at: number) {
      const page = delivery.reconcile(cursor, mode === 'blocked' ? {} : reader, at);
      if (!page) throw new Error('No page');
      expect(page.items.length).toBeLessThanOrEqual(32);
      for (const { attempt, state } of page.items) {
        if (seen.has(attempt)) throw new Error('Duplicate disposition');
        seen.set(attempt, state);
      }
      cursor = page.next;
      return page.more;
    }
    const committed: ReviewLease[] = [];
    for (let i = 0; i < 200; i++) {
      const lease = take();
      const { expected, report } = evidence(lease);
      if (i === 199) expect(delivery.page(199, 1)?.more).toBe(false);
      const expiry = mode === 'expired' ? 1001 : 10000;
      expect(
        delivery.capture(lease, { ...owner(lease), expires: expiry }, expected, report, 1),
      ).toBe(report.verdict);
      committed.push(lease);
      if (i === 198 && mode === 'last')
        while (tick(1)) {
          /* ready pages */
        }
    }
    pool.hold(true);
    let at = 1001;
    while (tick(at)) at += 10;
    expect(at).toBeLessThanOrEqual(1061);
    expect([...seen.keys()]).toEqual(committed.map((item) => item.attempt));
    expect([...seen.values()]).toEqual(
      committed.map((item) =>
        mode === 'blocked' || mode === 'expired'
          ? mode
          : item.position === 'p1'
            ? 'different'
            : 'equal',
      ),
    );
    const last = committed.at(-1);
    if (!last) throw new Error('Missing last return');
    const { expected, report } = evidence(last);
    expect(delivery.capture(last, owner(last), expected, report, at)).toBeUndefined();
    expect(tick(at)).toBe(false);
    expect(seen.size).toBe(200);
    const final = delivery.verify(reader, at);
    expect(final.gaps.length).toBe(mode === 'expired' ? 200 : 0);
    expect(final.unused.length).toBe(mode === 'expired' ? 0 : 200);
    expect(final.complete).toBe(false);
    expect(pool.inspect(at)).toMatchObject({ attempts: 200, residents: 0 });
  },
);
