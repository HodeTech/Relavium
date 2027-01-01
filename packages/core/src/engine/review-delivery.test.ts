import { expect, it } from 'vitest';
import type { ReviewLease } from './review-pool.js';
import { group } from '../../test-support/review-group.js';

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
    const calls = duration === 18000 ? 6 : 2;
    const { admitted, pool, reader, owner, window, delivery, evidence } = group(
      200,
      5,
      1200000,
      { seats: 4, route: () => 'public' },
      {},
      'synthesize',
      { requests: calls, repair: false },
    );
    expect(admitted.summary.physicalRequests).toBe(200 * calls + 2);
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
    expect(final.gaps).toHaveLength(mode === 'expired' ? 200 : 0);
    expect(final.unused).toHaveLength(mode === 'expired' ? 0 : 200);
    expect(final.complete).toBe(false);
    expect(pool.inspect(at)).toMatchObject({ attempts: 200, residents: 0 });
  },
);

const dependencies = { p1: ['p0'], p2: ['p0'], p4: ['p1', 'p2'], p5: ['p4'] };

it.each(['withdrawal', 'expiry', 'exception'] as const)(
  'withholds exactly the transitive dependants after %s, including a prior selection',
  (mode) => {
    const { reader, delivery, evidence, take, owner, revoked } = group(
      6,
      1,
      5000,
      undefined,
      dependencies,
    );
    for (let i = 0; i < 6; i++) {
      const lease = take();
      const { expected, report } = evidence(lease);
      const origin = owner(lease);
      const current = () => {
        if (mode === 'exception' && !origin.current()) throw new Error('Reader unavailable');
        return origin.current();
      };
      const expires = mode === 'expiry' && lease.position === 'p1' ? 2 : 1000;
      expect(delivery.capture(lease, { ...origin, expires, current }, expected, report, 1)).toBe(
        report.verdict,
      );
    }
    const selected = delivery.select('p5', reader, 1);
    if (!selected) throw Error('Missing selection');
    if (mode !== 'expiry') revoked.add('p1');
    expect(delivery.consumed(selected.handle, reader, selected.report, 2)).toBe(false);
    revoked.clear();
    expect(delivery.select('p4', reader, 2)).toBeUndefined();
    expect(delivery.verify(reader, 2)).toMatchObject({
      gaps: ['p1', 'p4', 'p5'],
      supported: ['p0', 'p2', 'p3'],
      differences: [],
      observations: { verified: 3, required: 6 },
      complete: false,
    });
    const rows = delivery.reconcile(0, reader, 2)?.items;
    expect(rows?.find((r) => r.position === 'p4')?.state).toBe('blocked');
    expect(rows?.find((r) => r.position === 'p1')?.state).toBe(
      mode === 'expiry' ? 'expired' : 'withdrawn',
    );
    expect(delivery.select('p2', reader, 2)).toBeDefined();
  },
);

it('does not accept a new derivative after its prerequisite was withdrawn during work', () => {
  const { delivery, evidence, take, owner, revoked, pool, reader } = group(
    6,
    1,
    5000,
    undefined,
    dependencies,
  );
  const first = take();
  const captured = evidence(first);
  expect(delivery.capture(first, owner(first), captured.expected, captured.report, 1)).toBe(
    'equal',
  );
  const child = take();
  expect(child.position).toBe('p2');
  const { expected, report } = evidence(child);
  revoked.add(first.position);
  expect(delivery.capture(child, owner(child), expected, report, 1)).toBeUndefined();
  expect(pool.settle(child, 'cancelled', 1)).toBe(true);
  expect(delivery.page(0, 32)?.items).toHaveLength(1);
  expect(delivery.verify(reader, 1).supported).toEqual([]);
});

it('never counts an inspection as model use', () => {
  const { delivery, evidence, take, owner, reader } = group(6, 1, 5000, undefined, {}, 'inspect');
  const lease = take();
  const { expected, report } = evidence(lease);
  expect(delivery.capture(lease, owner(lease), expected, report, 1)).toBe('equal');
  const selected = delivery.select(lease.position, reader, 1);
  if (!selected) throw Error('Missing inspection');
  expect(delivery.consumed(selected.handle, reader, selected.report, 1)).toBe(false);
  expect(delivery.select(lease.position, reader, 1)?.report).toEqual(selected.report);
});

it.each(['verify', 'project', 'use'] as const)(
  'does not publish an earlier premise retired inside another %s callback',
  (boundary) => {
    const { reader, delivery, evidence, take, owner, revoked } = group(
      6,
      1,
      5000,
      undefined,
      dependencies,
    );
    let checking = false;
    for (let i = 0; i < 6; i++) {
      const lease = take();
      const { report, expected } = evidence(lease);
      const original = owner(lease);
      expect(
        delivery.capture(
          lease,
          {
            ...original,
            current: (stage) => {
              if (checking && lease.position === 'p2' && stage === boundary) {
                revoked.add('p1');
                delivery.select('p1', reader, 2);
                revoked.clear();
              }
              return original.current();
            },
          },
          expected,
          report,
          1,
        ),
      ).toBe(report.verdict);
    }
    const selection = delivery.select('p4', reader, 1);
    if (!selection) throw Error('Missing selection');
    checking = true;
    if (boundary === 'project') expect(delivery.select('p4', reader, 2)).toBeUndefined();
    if (boundary === 'use')
      expect(delivery.consumed(selection.handle, reader, selection.report, 2)).toBe(false);
    expect(delivery.verify(reader, 2).supported).toEqual(['p0', 'p2', 'p3']);
  },
);

it('requires permission to inspect every locally promised result at close', () => {
  const { reader, delivery, evidence, take, owner } = group(
    6,
    1,
    5000,
    undefined,
    dependencies,
    'inspect',
  );
  for (let i = 0; i < 6; i++) {
    const lease = take();
    const { expected, report } = evidence(lease);
    expect(
      delivery.capture(
        lease,
        { ...owner(lease), current: (stage) => stage !== 'inspect' || lease.position !== 'p1' },
        expected,
        report,
        1,
      ),
    ).toBe(report.verdict);
  }
  expect(delivery.verify(reader, 2)).toMatchObject({
    complete: false,
    gaps: ['p1', 'p4', 'p5'],
    supported: ['p0', 'p2', 'p3'],
  });
});

it('observes an explicit change during final use without a second inspection', () => {
  const { reader, delivery, evidence, take, owner } = group(6, 1, 5000, undefined, dependencies);
  let premise: ReviewLease | undefined;
  for (let i = 0; i < 6; i++) {
    const lease = take();
    if (lease.position === 'p1') premise = lease;
    const { expected, report } = evidence(lease);
    expect(
      delivery.capture(
        lease,
        {
          ...owner(lease),
          current: (stage) => {
            if (stage === 'use' && lease.position === 'p2' && premise) delivery.withdraw(premise);
            return true;
          },
        },
        expected,
        report,
        1,
      ),
    ).toBe(report.verdict);
  }
  const selected = delivery.select('p4', reader, 1);
  if (!selected || !premise) throw Error('Missing selection');
  expect(delivery.withdraw({ ...premise })).toBe(false);
  expect(delivery.consumed(selected.handle, reader, selected.report, 2)).toBe(false);
  expect(delivery.withdraw(premise)).toBe(false);
  expect(delivery.verify(reader, 2).supported).toEqual(['p0', 'p2', 'p3']);
});

it.each(['capture', 'inspect', 'reconcile', 'project', 'use'] as const)(
  'rejects a receipt when time regresses after %s without changing a sibling',
  (boundary) => {
    const { delivery, reader, owner, evidence, take } = group();
    const first = take(),
      sibling = take();
    for (const lease of [first, sibling]) {
      const { report, expected } = evidence(lease);
      expect(delivery.capture(lease, owner(lease), expected, report, 20)).toBe(report.verdict);
    }
    // A caller with no matching receipt cannot move its clock.
    expect(delivery.select(first.position, {}, 9999)).toBeUndefined();
    if (boundary === 'inspect') expect(delivery.verify(reader, 30).supported).toHaveLength(2);
    if (boundary === 'reconcile') expect(delivery.reconcile(0, reader, 30)?.items).toHaveLength(2);
    if (boundary === 'project' || boundary === 'use') {
      const selected = delivery.select(first.position, reader, 30);
      if (!selected) throw Error('Missing selection');
      if (boundary === 'use')
        expect(delivery.consumed(selected.handle, reader, selected.report, 29)).toBe(false);
    }
    expect(
      delivery.select(first.position, reader, boundary === 'capture' ? 19 : 29),
    ).toBeUndefined();
    expect(delivery.select(first.position, reader, 31)).toBeUndefined();
    expect(delivery.verify(reader, 31).supported).toEqual([sibling.position]);
  },
);

it('withholds a stale projection when a nested check advances the receipt clock', () => {
  const { delivery, reader, owner, evidence, take } = group();
  const lease = take();
  const { report, expected } = evidence(lease);
  let advance = true;
  const origin = {
    ...owner(lease),
    current: (boundary: string) => {
      if (advance && boundary === 'project') {
        advance = false;
        delivery.verify(reader, 31);
      }
      return true;
    },
  };
  expect(delivery.capture(lease, origin, expected, report, 20)).toBe(report.verdict);
  expect(delivery.select(lease.position, reader, 30)).toBeUndefined();
  expect(delivery.select(lease.position, reader, 31)).toBeDefined();
});

it('keeps a reservation until the complete addressed packet fits, including its last byte', () => {
  const initial = group();
  const first = initial.take();
  const { expected, report } = initial.evidence(first);
  expect(initial.delivery.capture(first, initial.owner(first), expected, report, 1)).toBe('equal');
  const packet = initial.delivery.select(first.position, initial.reader, 1)?.report;
  if (!packet) throw Error('Missing packet');
  const bytes = JSON.stringify(packet).length; // All identifiers and fields in this fixture are ASCII.
  initial.delivery.close();
  for (const allowance of [bytes - 1, bytes]) {
    const { pool, take, delivery, owner, reader, evidence, window } = group(
      6,
      1,
      5000,
      undefined,
      {},
      'synthesize',
      { evidenceBytes: allowance },
    );
    const a = take(),
      b = take();
    const attempt = evidence(a);
    expect(pool.claim(window)).toBeUndefined();
    const state = delivery.capture(a, owner(a), attempt.expected, attempt.report, 1);
    if (allowance < bytes) {
      expect(state).toBeUndefined();
      expect(delivery.page(0, 1)?.items).toEqual([]);
      expect(pool.reservation(a)?.evidenceBytes).toBe(allowance);
      expect(pool.claim(window)).toBeUndefined();
      expect(pool.settle(a, 'cancelled', 1)).toBe(true);
      expect(delivery.verify(reader, 1).gaps).toContain(a.position);
    } else {
      expect(state).toBe('equal');
      expect(delivery.select(a.position, reader, 1)?.report).toEqual(packet);
      expect(delivery.verify(reader, 1).unused).toEqual([a.position]);
    }
    expect(pool.settle(a, 'cancelled', 1)).toBe(false);
    const c = take();
    expect(pool.stop()).toEqual([b, c]);
    expect(pool.inspect(1)).toMatchObject({ residents: 2, stopping: 2 });
    for (const pending of [b, c]) {
      expect(pool.settle(pending, 'cancelled', 1)).toBe(false);
      expect(pool.claim(window)).toBeUndefined();
    }
    expect(pool.inspect(1).residents).toBe(0);
    delivery.close();
  }
});

it.each(['task', 'review', 'earlier'] as const)(
  'checks the first receipt across 200 retired producers and a blocked reader · %s',
  (kind) => {
    const { delivery, reader, evidence, take, owner, pool } = group(200, 5, 1200000, undefined, {
      p99: ['p0'],
      p199: ['p99'],
    });
    let first: ReviewLease | undefined;
    for (let n = 0; n < 200; n++) {
      const lease = take();
      if (lease.position === 'p0') first = lease;
      const { expected, report } = evidence(lease);
      const expires = kind === 'review' ? 1000000 : kind === 'earlier' ? 60001 : 300001;
      expect(delivery.capture(lease, { ...owner(lease), expires }, expected, report, 1)).toBe(
        report.verdict,
      );
    }
    if (!first) throw Error('Missing first producer');
    expect(pool.inspect(1)).toMatchObject({ residents: 0, supported: 200, attempts: 200 });
    expect(delivery.verify(reader, 1).unused).toHaveLength(200);
    const edge = kind === 'earlier' ? 60001 : 300001;
    const selected = delivery.select(first.position, reader, edge - 1);
    if (!selected) throw Error('Missing unexpired first result');
    if (kind === 'review') {
      expect(delivery.select(first.position, reader, 900001)).toEqual(selected);
      expect(delivery.verify(reader, 900001).supported).toHaveLength(200);
      expect(delivery.withdraw(first)).toBe(true);
      expect(delivery.verify(reader, 900001)).toMatchObject({
        gaps: ['p0', 'p99', 'p199'],
        complete: false,
      });
      expect(delivery.select('p199', reader, 900001)).toBeUndefined();
      expect(delivery.select('p198', reader, 900001)).toBeDefined();
    } else {
      expect(delivery.select(first.position, reader, edge)).toBeUndefined();
      expect(delivery.verify(reader, edge).gaps).toHaveLength(200);
    }
    expect(delivery.consumed(selected.handle, reader, selected.report, 900001)).toBe(false);
    expect(delivery.select(first.position, reader, 900001)).toBeUndefined();
    delivery.close();
  },
);

it('keeps only the original gap when authority ends in the middle of a repair', () => {
  const { delivery, pool, window, owner, evidence, reader, take } = group();
  let missing: ReviewLease | undefined;
  for (let n = 0; n < 6; n++) {
    const lease = take();
    const { expected, report } = evidence(lease);
    if (lease.position === 'p3') {
      missing = lease;
      expect(
        delivery.capture(
          lease,
          owner(lease),
          expected,
          { observations: [], verdict: 'incomplete' },
          1,
        ),
      ).toBe('missing');
    } else expect(delivery.capture(lease, owner(lease), expected, report, 1)).toBe(report.verdict);
  }
  const repair = pool.repair(window);
  if (!repair || !missing) throw Error('Missing repair');
  const { expected, report } = evidence(repair);
  const current = () => {
    delivery.withdraw(missing);
    return true;
  };
  expect(
    delivery.capture(repair, { ...owner(repair), current }, expected, report, 1),
  ).toBeUndefined();
  expect(pool.inspect(1).residents).toBe(1);
  expect(pool.settle(repair, 'cancelled', 1)).toBe(true);
  expect(pool.repair(window)).toBeUndefined();
  expect(delivery.verify(reader, 1)).toMatchObject({
    gaps: ['p3'],
    supported: ['p0', 'p1', 'p2', 'p4', 'p5'],
    complete: false,
  });
});

it.each(['verify', 'reconcile', 'ancestor'] as const)(
  'rejects an overtaken %s without retiring later siblings',
  (mode) => {
    const { delivery, take, evidence, owner, reader } = group(6, 1, 5000, undefined, {
      p5: ['p0', 'p1'],
    });
    let advance = false;
    for (let n = 0; n < 6; n++) {
      const lease = take();
      const { report, expected } = evidence(lease);
      const current = () => {
        if (advance && lease.position === 'p0') {
          advance = false;
          delivery.verify(reader, 31);
        }
        return true;
      };
      expect(delivery.capture(lease, { ...owner(lease), current }, expected, report, 1)).toBe(
        report.verdict,
      );
    }
    advance = true;
    if (mode === 'verify') expect(delivery.verify(reader, 30).supported).toEqual([]);
    if (mode === 'reconcile')
      expect(delivery.reconcile(0, reader, 30)?.items.map(({ state }) => state)).toEqual(
        Array.from({ length: 6 }, () => 'blocked'),
      );
    if (mode === 'ancestor') expect(delivery.select('p5', reader, 30)).toBeUndefined();
    expect(advance).toBe(false);
    expect(delivery.verify(reader, 31).supported).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5']);
  },
);

it.each(['reader', 'references', 'version'])(
  'does not retire a gap on an unrelated repair %s',
  (mismatch) => {
    const { pool, delivery, evidence, owner, take, window } = group();
    for (let n = 0; n < 6; n++) {
      const lease = take();
      const { expected, report } = evidence(lease);
      const missing = lease.position === 'p3';
      expect(
        delivery.capture(
          lease,
          owner(lease),
          expected,
          missing ? { observations: [], verdict: 'incomplete' } : report,
          1,
        ),
      ).toBe(missing ? 'missing' : report.verdict);
    }
    const repair = pool.repair({ ...window, now: 20 });
    if (!repair) throw Error('Missing repair lease');
    const { expected, report } = evidence(repair);
    const other =
      mismatch === 'reader'
        ? { ...owner(repair), reader: {} }
        : mismatch === 'version'
          ? { ...owner(repair), contentVersion: 'v2' }
          : owner(repair);
    const refs =
      mismatch === 'references' ? expected.map((row) => ({ ...row, baseline: 30 })) : expected;
    expect(
      delivery.capture(repair, other, refs, report, mismatch === 'version' ? 20 : 1000),
    ).toBeUndefined();
    expect(delivery.capture(repair, owner(repair), expected, report, 21)).toBe('equal');
  },
);

it.each(['first', 'repair', 'negative', 'stale'] as const)(
  'checks the in-progress lease before publishing a dependent capture · %s',
  (mode) => {
    const { pool, delivery, evidence, owner, reader, window } = group(6, 1, 5000, undefined, {
      p3: ['p0'],
    });
    let pending: ReviewLease | undefined;
    let withdrawn = false;
    const claim = () => pool.claim({ ...window, now: 5 });
    const capture = (lease: ReviewLease, missing = false, now = 5) => {
      const { expected, report } = evidence(lease);
      const current = () => {
        if (pending && lease.position === 'p0' && (mode === 'first' || mode === 'repair')) {
          withdrawn = delivery.withdraw(pending);
        }
        return true;
      };
      return delivery.capture(
        lease,
        { ...owner(lease), current },
        expected,
        missing ? { observations: [], verdict: 'incomplete' } : report,
        now,
      );
    };
    for (let n = 0; n < 6; n++) {
      const lease = claim();
      if (!lease) throw Error('Missing lease');
      if (lease.position === 'p3' && mode !== 'repair') pending = lease;
      else expect(capture(lease, lease.position === 'p3')).toBeDefined();
    }
    if (mode === 'repair') pending = pool.repair({ ...window, now: 5 });
    if (!pending) throw Error('Missing dependent attempt');
    expect(
      capture(pending, false, mode === 'negative' ? -1 : mode === 'stale' ? 4 : 5),
    ).toBeUndefined();
    if (mode === 'first' || mode === 'repair') {
      expect(withdrawn).toBe(true);
      expect(capture(pending)).toBeUndefined();
    }
    expect(delivery.verify(reader, 5).gaps).toEqual(['p3']);
    expect(pool.settle(pending, 'cancelled', 5)).toBe(true);
  },
);

it.each(
  [79, 80, 81, 82, 100, 199, 200].flatMap((size) =>
    (size === 81 ? [1, 2, 4, 8] : [8]).map((width) => ({ size, width })),
  ),
)('keeps $size individual receipts without notifications at width $width', ({ size, width }) => {
  const { delivery, pool, reader, owner, evidence, take, positions } = group(size, 5, 5000, {
    seats: width,
    route: () => 'public',
  });
  const committed: ReviewLease[] = [];
  while (committed.length < size) {
    const leases = Array.from({ length: Math.min(width, size - committed.length) }, take);
    for (const lease of leases.reverse()) {
      const { report, expected } = evidence(lease);
      expect(delivery.capture(lease, owner(lease), expected, report, 1)).toBe(report.verdict);
      committed.push(lease);
    }
  }
  expect(pool.inspect(1)).toMatchObject({ residents: 0, attempts: size });
  const scan = () => {
    const result = [];
    for (let cursor = 0; cursor < size; ) {
      const page = delivery.reconcile(cursor, reader, 2);
      if (!page || page.next <= cursor) throw Error('Stalled consumer');
      result.push(...page.items);
      cursor = page.next;
    }
    return result;
  };
  const journal = committed.map(({ position, attempt }) => ({
    position,
    attempt,
    state: position === 'p1' ? 'different' : 'equal',
  }));
  expect(scan()).toEqual(journal);
  const issued = new Map(committed.map((lease) => [lease.position, lease]));
  const selected = (ids: string[]) =>
    ids.map((id) => {
      const selection = delivery.select(id, reader, 2);
      if (!selection) return;
      const lease = issued.get(id);
      if (!lease) throw Error('Unexpected projection');
      expect(selection.report).toMatchObject({
        ...evidence(lease).report,
        position: id,
        attempt: lease.attempt,
      });
      return selection.report.position;
    });
  const ids = positions.map(({ id }) => id);
  expect(selected(ids)).toEqual(ids);
  expect(selected([...ids].reverse()).reverse()).toEqual(ids);
  expect(delivery.verify(reader, 2)).toMatchObject({ unused: ids, complete: false });
  const missing = new Set<string>();
  for (const offset of [0, Math.floor(size / 2), size - 1]) {
    const lease = committed[offset];
    if (!lease) throw Error('Missing receipt');
    const held = delivery.select(lease.position, reader, 2);
    if (!held) throw Error('Missing selection');
    expect(delivery.withdraw(lease)).toBe(true);
    expect(delivery.withdraw(lease)).toBe(false);
    expect(delivery.consumed(held.handle, reader, held.report, 2)).toBe(false);
    missing.add(lease.position);
    expect(scan()).toEqual(
      journal.map((item) => (missing.has(item.position) ? { ...item, state: 'withdrawn' } : item)),
    );
    const current = ids.map((id) => (missing.has(id) ? undefined : id));
    expect(selected(ids)).toEqual(current);
    expect(selected([...ids].reverse()).reverse()).toEqual(current);
  }
  for (const id of ids) {
    if (missing.has(id)) continue;
    const part = delivery.select(id, reader, 2);
    if (!part) throw Error('Missing live selection');
    expect(delivery.consumed(part.handle, reader, part.report, 2)).toBe(true);
  }
  expect(delivery.verify(reader, 2)).toMatchObject({
    gaps: ids.filter((id) => missing.has(id)),
    unused: [],
    complete: false,
    observations: { verified: (size - missing.size) * 5 },
  });
  delivery.close();
});
