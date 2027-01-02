import { describe, it, expect } from 'vitest';
import { ReleaseReviewSchema } from '@relavium/shared';
import { ReleaseBook, type ReleaseLease } from './release-review.js';
import { ReleaseAssignments } from './release-assignments.js';

function inventory(count: number, different = (s: number, c: number) => (s % 8) + 1 === c) {
  return {
    operation: 'release',
    inventory: 'v1',
    recipient: 'operator',
    sections: Array.from({ length: count }, (_, s) => {
      const id = 's' + s;
      function task(c: number) {
        const row = id + '-c' + c;
        return {
          id: row,
          originals: Array.from({ length: 5 }, (_, n) => ({
            member: row + '-m' + n,
            version: 'v1',
            unit: 'ms',
            value: n === 1 && different(s, c) ? 12 : 21,
          })),
        };
      }
      return { id, source: task(0), comparisons: Array.from({ length: 8 }, (_, i) => task(i + 1)) };
    }),
  };
}
const limits = { now: 0, expires: 300000, residents: 4, attempts: 200 };
function receipt(lease: ReleaseLease, fail = false) {
  const reads = lease.originals.slice(0, fail ? 4 : 5);
  return {
    reads,
    answer: {
      observations: reads,
      verdict: fail ? 'incomplete' : reads[0]?.value === reads[1]?.value ? 'equal' : 'different',
    },
    uncertain: false,
    requests: 2,
    microcents: 7,
  };
}
it.each(['reads', 'report', 'observations', 'coverage', 'verdict'])(
  'identifies the disputed boundary without retaining reader text (%s)',
  (reason) => {
    const book = new ReleaseBook(inventory(1), { ...limits, attempts: 10 });
    const lease = book.claim(1);
    if (!lease) throw Error('missing source');
    const r = receipt(lease);
    const observations = r.reads.map((o, i) =>
      reason === 'observations' && i === 1 ? { ...o, version: 'untrusted' } : o,
    );
    const answer =
      reason === 'report'
        ? { untrusted: true }
        : {
            observations: reason === 'coverage' ? observations.slice(1) : observations,
            verdict: reason === 'verdict' ? 'different' : 'equal',
          };
    book.settle(
      lease,
      { ...r, answer, reads: reason === 'reads' ? [...r.reads, ...r.reads] : r.reads },
      2,
    );
    const frame = book.progress(3);
    expect(frame.history[0]).toMatchObject({ state: 'disputed', settlement: { dispute: reason } });
    expect(JSON.stringify(frame)).not.toContain('untrusted');
    expect(book.repair(3)).toBeUndefined();
  },
);

it.each([0, 1, 2, 3, 4])(
  'identifies an exact gap at %i separately from a wrong verdict',
  (slot) => {
    for (const reason of ['coverage', 'verdict', 'missing']) {
      const book = new ReleaseBook(inventory(1), { ...limits, attempts: 10 });
      const lease = book.claim(1);
      if (!lease) throw Error('No source');
      const reads = lease.originals.filter((_, i) => i !== slot);
      const observations =
        reason === 'coverage'
          ? lease.originals.filter((_, i) => i !== (slot + 1) % 5)
          : [...reads].reverse();
      const verdict = reason === 'verdict' ? 'equal' : 'incomplete';
      book.settle(lease, { ...receipt(lease), reads, answer: { observations, verdict } }, 2);
      const row = book.progress(3).history[0];
      expect(row?.settlement?.dispute).toBe(reason === 'missing' ? undefined : reason);
      expect(row?.state).toBe(reason === 'missing' ? 'missing' : 'disputed');
      expect(!!book.repair(3)).toBe(reason === 'missing');
    }
  },
);

it.each([0, 3, 4, 5])('requires a truthful single omission for repair with %i reads', (count) => {
  for (const verdict of ['incomplete', 'equal', 'malformed']) {
    const book = new ReleaseBook(inventory(1), { ...limits, attempts: 10 });
    const lease = book.claim(1);
    if (!lease) throw Error('Expected source');
    const reads = lease.originals.slice(0, count);
    book.settle(lease, { ...receipt(lease), reads, answer: { observations: reads, verdict } }, 2);
    const gap = count === 4 && verdict === 'incomplete';
    expect(book.disposition(lease)).toBe(
      gap ? 'missing' : count === 5 && verdict === 'equal' ? 'equal' : 'disputed',
    );
    expect(!!book.repair(2)).toBe(gap);
  }
});
it('retains an already dispatched answer after a sibling loses usage', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const left = book.claim(1),
    right = book.claim(1);
  if (!left || !right) throw Error('Expected concurrent sources');
  book.settle(left, { ...receipt(left), uncertain: true }, 2);
  expect(book.current(right, 2)).toBe(false);
  expect(book.claim(2)).toBeUndefined();
  book.settle(right, receipt(right), 3);
  expect(book.evidence(right.assignment, 3)?.verdict).toBe('equal');
  expect(book.inspect(3)).toMatchObject({ reason: 'uncertain', verified: 1 });
});
it('removes only the lost comparison and checks that relied on its section', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const leases = drain(book);
  const primary = leases.find((x) => x.subject === 's0-c1' && x.role === 'comparison');
  const check = leases.find((x) => x.subject === 's0-c1' && x.role === 'recheck');
  if (!primary || !check) throw Error('Missing pair');
  book.withdraw(primary);
  expect(book.evidence(check.assignment, 2)).toBeUndefined();
  expect(book.inspect(2)).toMatchObject({
    verified: 18,
    complete: false,
    checked: ['s1-c2'],
    waiting: ['s0'],
  });
});
it('retains an independent check displaced by loss of an unrelated equal comparison', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const leases = drain(book);
  const equal = leases.find((l) => l.subject === 's0-c2' && l.role === 'comparison');
  const check = leases.find((l) => l.subject === 's0-c1' && l.role === 'recheck');
  if (!equal || !check) throw Error('Missing leases');
  book.withdraw(equal);
  expect(book.evidence(check.assignment, 2)?.verdict).toBe('different');
  expect(book.inspect(2)).toMatchObject({ verified: 19, complete: false, waiting: ['s0'] });
});
it('keeps a closed partial result terminal when a different reader loses its grant', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const leases = drain(book, 's0-c1/comparison');
  const view = book.partial(1);
  const revoke = leases.find((l) => l.subject === 's1-c1');
  if (!view || !revoke) throw Error('Missing partial');
  expect(book.acceptPartial(view, 1)).toBe(true);
  book.withdraw(revoke);
  expect(book.progress(2)).toMatchObject({
    reason: 'stopped',
    canRepair: false,
    partialAccepted: false,
  });
});
function drain(book: ReleaseBook, fail?: string | readonly string[], reverse = false, now = 1) {
  const all: ReleaseLease[] = [];
  for (;;) {
    const batch: ReleaseLease[] = [];
    for (let i = 0; i < 4; i++) {
      const next = book.claim(now);
      if (!next) break;
      batch.push(next);
      all.push(next);
    }
    if (!batch.length) break;
    expect(book.claim(now)).toBeUndefined();
    for (const lease of reverse ? batch.reverse() : batch) {
      const id = lease.subject + '/' + lease.role;
      const result = receipt(lease, typeof fail === 'string' ? fail === id : fail?.includes(id));
      expect(book.settle({ ...lease }, result, now)).toBe(false);
      expect(book.settle(lease, result, now)).toBe(true);
      expect(book.settle(lease, result, now)).toBe(false);
    }
  }
  return all;
}
it.each([
  ['s0-c1/comparison', 's1-c2/comparison'],
  ['s0-c0/source', 's1-c2/comparison'],
  ['s0-c1/recheck', 's1-c2/recheck'],
  ['s0-c1/recheck', 's1-c2/comparison', 's2-c3/recheck', 's3-c4/comparison'],
])(
  'binds every approved replacement and dependent to the same revision starting at %s',
  (...failures) => {
    const book = new ReleaseBook(inventory(4), { ...limits, attempts: 40 });
    const old = drain(book, failures, true);
    const v = book.repair(2);
    if (!v) throw Error('No batch offer');
    expect(v.replacements).toHaveLength(failures.length);
    expect(v.pending).toBe(40 + failures.length - old.length);
    expect(Object.isFrozen(v.replacements)).toBe(true);
    for (const row of v.replacements) {
      expect(Object.isFrozen(row)).toBe(true);
      expect(old[row.failed - 1]).toMatchObject({
        subject: row.subject,
        occurrence: row.occurrence,
      });
    }
    expect(book.approve({ ...v }, v.required, 2)).toBe(false);
    expect(book.approve(v, 41, 2)).toBe(false);
    expect(book.claim(2)).toBeUndefined();
    expect(book.approve(v, v.required, 2)).toBe(true);
    const fresh = drain(book, undefined, true, 3);
    expect(fresh.filter((l) => failures.includes(l.subject + '/' + l.role))).toHaveLength(
      failures.length,
    );
    expect(book.inspect(3)).toMatchObject({
      generation: 2,
      verified: 40,
      complete: true,
      attempts: 40 + failures.length,
      reads: 200 + 4 * failures.length,
    });
  },
);
it('does not reopen a replacement after a second omission', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const gaps = ['s0-c1/comparison', 's1-c2/comparison'];
  drain(book, gaps);
  const v = book.repair(2);
  if (!v) throw Error('No offer');
  expect(book.approve(v, 22, 2)).toBe(true);
  drain(book, gaps[0], true, 3);
  expect(book.progress(3)).toMatchObject({ complete: false, canRepair: false });
  expect(book.repair(3)).toBeUndefined();
});
it.each([2, 3, 4])(
  'uses only released conditional capacity to fit %i missing checks into 201 starts',
  (n) => {
    const checks = 21 - n;
    const book = new ReleaseBook(
      inventory(20, (s, c) => s < checks && c === 1),
      limits,
    );
    const missing = Array.from({ length: n }, (_, i) => 's' + i + '-c1/recheck');
    const prior = drain(book, missing, true);
    expect(prior).toHaveLength(201 - n);
    const change = book.repair(2);
    if (!change) throw Error('Missing proposal');
    expect(change).toMatchObject({ required: 201, pending: n });
    expect(book.approve(change, 200, 2)).toBe(false);
    expect(book.approve(change, 201, 2)).toBe(true);
    const added = drain(book, undefined, false, 3);
    expect(added.map((r) => r.subject).sort()).toEqual(missing.map((id) => id.split('/')[0]));
    expect(book.inspect(3)).toMatchObject({
      attempts: 201,
      verified: 201 - n,
      requests: 402,
      complete: true,
      reads: 1005 - n,
    });
  },
);
it.each([5, 20])('refuses over-limit repairs for %i sections before a claim', (n) => {
  const book = new ReleaseBook(inventory(n), { ...limits, attempts: n * 10 });
  drain(
    book,
    Array.from({ length: n === 20 ? 2 : 5 }, (_, i) => 's' + i + '-c' + (i + 1) + '/comparison'),
  );
  expect(book.progress(2).canRepair).toBe(false);
  expect(book.repair(2)).toBeUndefined();
  expect(book.claim(2)).toBeUndefined();
});

it.each(['paused', 'stopped'] as const)(
  'keeps sibling grants separate when one repair is %s',
  (state) => {
    const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
    drain(book, ['s0-c1/comparison', 's1-c2/comparison']);
    const view = book.repair(2);
    if (!view) throw Error('No repair');
    expect(book.approve(view, 22, 2)).toBe(true);
    expect(book.branch('s0', state, 2)).toBe(true);
    const next = book.claim(2);
    if (!next) throw Error('No sibling');
    expect(next.subject).toBe('s1-c2');
    book.settle(next, receipt(next), 2);
    expect(book.branch('s0', 'active', 2)).toBe(state === 'paused');
    const leases = drain(book, undefined, true, 3);
    expect(leases.filter((l) => l.subject === 's0-c1' && l.role === 'comparison')).toHaveLength(
      Number(state === 'paused'),
    );
    expect(book.progress(3).complete).toBe(state === 'paused');
  },
);

it.each(['before', 'reviewed', 'approved'] as const)(
  'does not block a sibling when a recheck loses its selection %s',
  (when) => {
    const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
    const leases = drain(book, ['s0-c1/recheck', 's1-c2/recheck']);
    const lost = leases.find((l) => l.subject === 's0-c2');
    if (!lost) throw Error('No comparison');
    if (when === 'before') book.withdraw(lost);
    const original = book.repair(2);
    if (!original) throw Error('No proposal');
    if (when === 'approved') expect(book.approve(original, 22, 2)).toBe(true);
    if (when !== 'before') book.withdraw(lost);
    expect(book.approve(original, 22, 2)).toBe(false);
    if (when !== 'approved') {
      const fresh = book.repair(2);
      if (!fresh) throw Error('Missing surviving assignment');
      expect(fresh.replacements.map((r) => r.subject)).toEqual(['s1-c2']);
      expect(book.approve(fresh, 21, 2)).toBe(true);
    }
    const survivors = drain(book, undefined, false, 2);
    expect(survivors.map((l) => l.subject)).toEqual(['s1-c2']);
    expect(book.progress(2)).toMatchObject({
      ready: false,
      complete: false,
      attempts: 21,
      verified: 18,
      canRepair: false,
    });
    expect(book.partial(2)).toBeDefined();
  },
);
it('retires a queued spare when a different section loses a grant', () => {
  const book = new ReleaseBook(
    inventory(2, (s, n) => s === 0 && n > 0 && n <= 2),
    { ...limits, attempts: 20 },
  );
  const leases = drain(book, 's0-c2/recheck');
  const lost = leases.find((l) => l.subject === 's1-c3');
  const view = book.repair(2);
  if (!lost || !view) throw Error('No repair');
  expect(book.approve(view, 21, 2)).toBe(true);
  book.withdraw(lost);
  expect(book.progress(2)).toMatchObject({ ready: false, complete: false, attempts: 20 });
  expect(book.partial(2)).toBeDefined();
});

it('cannot turn an in-flight recheck displaced before settlement into another grant', () => {
  const book = new ReleaseBook(inventory(1), { ...limits, attempts: 10 });
  let withdrawn: ReleaseLease | undefined;
  for (let i = 0; i < 10; i++) {
    const next = book.claim(1);
    if (!next) throw Error('No work');
    if (next.subject === 's0-c2') withdrawn = next;
    if (next.role === 'recheck') {
      if (!withdrawn) throw Error('No premise');
      book.withdraw(withdrawn);
      expect(book.settle(next, receipt(next, true), 2)).toBe(true);
      expect(book.withdrawn(next)).toBe(false);
      expect(book.disposition(next)).toBe('missing');
      expect(book.progress(2).history.at(-1)).toMatchObject({
        attempt: next.assignment,
        current: false,
        displaced: true,
        state: 'missing',
        settlement: { requests: 2 },
      });
      break;
    }
    book.settle(next, receipt(next), 1);
  }
  expect(book.progress(2)).toMatchObject({
    attempts: 10,
    requests: 20,
    ready: false,
    canRepair: false,
  });
  expect(book.repair(2)).toBeUndefined();
});
it('does not offer a replacement for known gaps beside a dispute', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const one = book.claim(1),
    two = book.claim(1);
  if (!one || !two) throw Error('Missing sources');
  book.settle(one, receipt(one, true), 1);
  book.settle(two, { ...receipt(two), answer: undefined }, 1);
  expect(book.progress(2)).toMatchObject({ repairBlock: 'disputed', canRepair: false });
  expect(book.repair(2)).toBeUndefined();
});
it.each([10, 20])('checks exactly the independent obligations across %i sections', (size) => {
  const plan = inventory(size);
  const book = new ReleaseBook(plan, { ...limits, attempts: size * 10 });
  const leases = drain(book);
  expect(leases).toHaveLength(size * 10);
  expect(new Set(leases.flatMap((lease) => lease.originals.map((o) => o.member))).size).toBe(
    size * 45,
  );
  expect(book.inspect(1)).toMatchObject({
    attempts: size * 10,
    verified: size * 10,
    observations: size * 50,
    reads: size * 50,
    requests: size * 20,
    running: 0,
    complete: true,
    uncovered: [],
    waiting: [],
  });
});
it.each(['s0-c0/source', 's0-c1/comparison', 's0-c1/recheck'])(
  'binds a single repair to the original failed occurrence · %s',
  (failed) => {
    const book = new ReleaseBook(inventory(20), limits);
    const earlier = drain(book, failed);
    const before = book.inspect(2);
    expect(before).toMatchObject({
      verified: earlier.length - 1,
      reads: earlier.length * 5 - 1,
      complete: false,
    });
    if (failed === 's0-c1/comparison')
      expect(before).toMatchObject({
        attempts: 199,
        verified: 198,
        waiting: ['s0'],
        observations: 990,
        reads: 994,
        requests: 398,
        unassigned: 1,
      });
    const view = book.repair(2);
    if (!view) throw Error('Missing repair');
    expect(view.pending).toBe(201 - earlier.length);
    expect(book.approve(view, 200, 2)).toBe(false);
    expect(book.claim(2)).toBeUndefined();
    expect(book.approve({ ...view }, 201, 2)).toBe(false);
    book.hold(true);
    book.hold(false);
    expect(book.approve(view, 201, 2)).toBe(false);
    const current = book.repair(2);
    if (!current) throw Error('Missing refreshed view');
    expect(book.approve(current, 201, 2)).toBe(true);
    expect(book.approve(current, 201, 2)).toBe(false);
    const extra = drain(book, undefined, true, 3);
    expect(extra[0]?.originals).toEqual(earlier[view.failed - 1]?.originals);
    expect(book.inspect(3)).toMatchObject({
      attempts: 201,
      generation: 2,
      verified: 200,
      observations: 1000,
      reads: 1004,
      requests: 402,
      microcents: 1407,
      complete: true,
    });
  },
);
describe.each([10, 20])('selection with %i sections', (size) => {
  it.each([...new Set([0, size, size + 1, 20, 21])])(
    'keeps every difference for %i exceptions',
    (count) => {
      for (const clustered of [true, false]) {
        const index = (s: number, c: number) => (clustered ? s * 8 + c - 1 : (c - 1) * size + s);
        const plan = inventory(size, (s, c) => c > 0 && index(s, c) < count);
        const groups = plan.sections.map((s) =>
          s.comparisons
            .filter((row) => row.originals[0]?.value !== row.originals[1]?.value)
            .map((row) => row.id),
        );
        const expected = [
          ...groups.flatMap((section) => section.slice(0, 1)),
          ...groups.flatMap((section) => section.slice(1)),
        ].slice(0, size);
        for (const reverse of [true, false]) {
          const book = new ReleaseBook(plan, { ...limits, attempts: size * 10 });
          drain(book, undefined, reverse);
          expect(book.inspect(2)).toMatchObject({
            differences: groups.flat(),
            selected: expected,
            uncovered: groups.flat().filter((id) => !expected.includes(id)),
            complete: count <= size,
            attempts: size * 9 + Math.min(count, size),
          });
        }
      }
    },
  );
});
it('rejects missing originals, duplicate occurrences and invalid resident limits', () => {
  const plan = inventory(20);
  const first = plan.sections[0]?.source.originals;
  const original = first?.[0];
  if (!first || !original) throw Error('Missing fixture');
  expect(() => new ReleaseBook(plan, { ...limits, residents: 5 })).toThrow();
  first.pop();
  expect(ReleaseReviewSchema.safeParse(plan).success).toBe(false);
  first.push(original);
  expect(() => new ReleaseBook(plan, limits)).toThrow();
});
it.each(['withdrawn', 'expired', 'uncertain'] as const)(
  'joins usage and refuses late evidence after %s',
  (reason) => {
    const book = new ReleaseBook(inventory(20), limits);
    const lease = book.claim(1);
    if (!lease) throw Error('Missing claim');
    if (reason === 'withdrawn') book.stop(reason);
    const time = reason === 'expired' ? limits.expires : 1;
    book.settle(lease, { ...receipt(lease), uncertain: reason === 'uncertain' }, time);
    expect(book.inspect(time)).toMatchObject({
      reason,
      ready: false,
      verified: 0,
      microcents: 7,
      requests: 2,
    });
    expect(book.claim(time)).toBeUndefined();
    expect(book.repair(time)).toBeUndefined();
  },
);
it.each(['before', 'during', 'after'])(
  'keeps an independent reading on its true target when displaced %s dispatch',
  (when) => {
    const plan = inventory(20);
    const allocations = new ReleaseAssignments(
      plan.sections.map((s) => ({ section: s.id, members: s.comparisons.map((row) => row.id) })),
    );
    for (const [i, s] of plan.sections.entries())
      for (const [n, row] of s.comparisons.entries()) {
        expect(
          allocations.record(row.id, 1, i !== 1 && (!n || (!i && n === 1)) ? 'different' : 'equal'),
        ).toBe(true);
      }
    const targets = allocations.inspect().targets;
    const spare = targets.at(-1);
    if (!spare || spare.member !== 's0-c2') throw Error('Missing spare');
    for (const item of targets.slice(0, -1)) {
      const claim = allocations.claim(item);
      if (!claim) throw Error('Missing claim');
      allocations.settle(claim, true);
    }
    const sent = when === 'before' ? undefined : allocations.claim(spare);
    if (when !== 'before') expect(sent).toBeDefined();
    if (sent && when === 'after') expect(allocations.settle(sent, true)).toBe(true);
    expect(allocations.record('s1-c1', 2, 'different')).toBe(true);
    expect(allocations.record('s1-c1', 2, 'equal')).toBe(false);
    expect(allocations.claim(spare, 21)).toBeUndefined();
    const view = allocations.inspect();
    const firsts = plan.sections.map((section) => section.id + '-c1');
    const differences = ['s0-c1', 's0-c2', ...firsts.slice(1)];
    expect(view.differences).toEqual(differences);
    expect(view.targets.map((target) => target.member)).toEqual(firsts);
    expect(view.displaced).toEqual(sent ? [spare] : []);
    expect(view.running).toEqual(when === 'during' ? ['s0-c2'] : []);
    expect(view.uncovered).toEqual(when === 'after' ? ['s1-c1'] : ['s0-c2', 's1-c1']);
    expect(view.remaining).toBe(sent ? 0 : 1);
    const fresh = view.due[0];
    if (fresh?.member !== 's1-c1') throw Error('Missing displaced target');
    if (sent) {
      expect(allocations.claim(fresh)).toBeUndefined();
      if (when === 'during') expect(allocations.settle(sent, true)).toBe(true);
      expect(allocations.inspect().checked).toContain('s0-c2');
      expect(allocations.inspect().uncovered).toEqual(['s1-c1']);
    }
    const grant = allocations.claim(fresh, sent ? 21 : 20);
    if (!grant) throw Error('New target unavailable under the approved limit');
    expect(allocations.claim(fresh, 21)).toBeUndefined();
    expect(allocations.settle(grant, true)).toBe(true);
    expect(allocations.inspect()).toMatchObject({
      remaining: 0,
      running: [],
      due: [],
      checked: sent ? differences : firsts,
      displaced: sent ? [spare] : [],
      uncovered: sent ? [] : ['s0-c2'],
    });
  },
);

it('stops only the selected branch and keeps its late cost without accepting blocked descendants', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  const a = book.claim(0);
  if (!a) throw Error('missing lease');
  expect(book.branch('s0', 'paused', 0)).toBe(true);
  expect(book.branch('s0', 'stopped', 0)).toBe(true);
  expect(book.branch('s0', 'active', 0)).toBe(false);
  expect(book.current(a, 1)).toBe(false);
  book.settle(a, receipt(a), 1);
  const siblings = drain(book);
  expect(siblings).toHaveLength(10);
  expect(book.inspect(1)).toMatchObject({
    attempts: 11,
    verified: 10,
    microcents: 77,
    waiting: ['s0'],
    complete: false,
  });
  expect(book.inspect(1).blocked).toHaveLength(8);
  expect(book.partial(1)?.missing).toHaveLength(9);
  expect(book.repair(1)).toBeUndefined();
});
it.each(['paused', 'stopped'] as const)(
  'rejects a late change to %s on a drained section without losing the sibling repair',
  (action) => {
    const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
    expect(book.branch('s0', 'paused', 0)).toBe(true);
    expect(drain(book)).toHaveLength(10);
    const revision = book.inspect(1).revision;
    expect(book.branch('s1', action, 1)).toBe(false);
    expect(book.inspect(1).revision).toBe(revision);
    expect(book.branch('s0', 'active', 1)).toBe(true);
    expect(drain(book, 's0-c1/comparison')).toHaveLength(9);
    const offer = book.repair(1);
    expect(offer).toMatchObject({ pending: 2, required: 21 });
    if (!offer) throw Error();
    expect(book.branch('s1', action, 1)).toBe(false);
    expect(book.approve(offer, 21, 1)).toBe(true);
    expect(book.branch('s0', 'paused', 1)).toBe(true);
    expect(book.claim(1)).toBeUndefined();
    expect(book.branch('s0', 'active', 1)).toBe(true);
    expect(drain(book)).toHaveLength(2);
    expect(book.inspect(1)).toMatchObject({ complete: true, verified: 20, requests: 42 });
  },
);
it('restricts conditional actions to spare targets that could still be selected', () => {
  for (let paused = 0; paused < 3; paused++) {
    for (let a = 0; a <= 8; a++)
      for (let b = 0; b <= 8; b++) {
        const counts = [a, b];
        counts.splice(paused, 0, 0);
        const book = new ReleaseBook(
          inventory(3, (s, c) => c > 0 && c <= (counts[s] ?? 0)),
          { ...limits, attempts: 30 },
        );
        expect(book.branch('s' + paused, 'paused', 0)).toBe(true);
        drain(book);
        const snapshot = book.inspect(1);
        const eligible = snapshot.sections.filter((s) => s.pending).map((s) => s.section);
        expect(book.branch('s' + paused, 'active', 1)).toBe(true);
        // An equal section leaves every possible spare to the other two.
        const later = new Set(drain(book).map((lease) => lease.section));
        expect(new Set(eligible)).toEqual(later);
      }
  }
});
it('preserves the sibling repair when an excess difference cannot receive the last check', () => {
  const book = new ReleaseBook(
    inventory(3, (s, c) => s !== 2 && c > 0 && c <= 2),
    { ...limits, attempts: 30 },
  );
  expect(book.branch('s2', 'paused', 0)).toBe(true);
  drain(book);
  expect(book.branch('s1', 'stopped', 1)).toBe(false);
  expect(book.branch('s2', 'active', 1)).toBe(true);
  drain(book, 's2-c1/comparison');
  expect(book.repair(1)).toMatchObject({ required: 31, pending: 2 });
});
it.each([1, 2, 10, 20])('renews just the failed independent check with %i sections', (size) => {
  const book = new ReleaseBook(
    inventory(size, (s, c) => s === 0 && c === 1),
    { ...limits, attempts: size * 10 },
  );
  const attempted = size * 9 + 1;
  expect(drain(book, 's0-c1/recheck')).toHaveLength(attempted);
  expect(book.inspect(1)).toMatchObject({
    unassigned: 0,
    selected: ['s0-c1'],
    uncovered: ['s0-c1'],
    ceiling: attempted,
    attempts: attempted,
  });
  const repair = book.repair(1);
  if (!repair) throw Error();
  expect(repair).toMatchObject({ required: attempted + 1, pending: 1, occurrence: 2 });
  expect(book.approve(repair, attempted + 1, 1)).toBe(true);
  expect(drain(book)).toHaveLength(1);
  expect(book.inspect(1)).toMatchObject({
    attempts: attempted + 1,
    verified: attempted,
    complete: true,
  });
});
it('preserves a hold on a conditional check that depends on another section', () => {
  const book = new ReleaseBook(
    inventory(2, (s, c) => s === 1 && c > 0 && c <= 2),
    { ...limits, attempts: 20 },
  );
  expect(book.branch('s0', 'paused', 0)).toBe(true);
  expect(drain(book)).toHaveLength(10);
  expect(book.branch('s1', 'paused', 1)).toBe(true);
  expect(book.branch('s0', 'active', 1)).toBe(true);
  expect(drain(book)).toHaveLength(9);
  expect(book.branch('s1', 'active', 1)).toBe(true);
  expect(drain(book)).toHaveLength(1);
  expect(book.inspect(1).complete).toBe(true);
});

it('holds a pending section while siblings finish, then resumes the original work', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  expect(book.branch('s0', 'paused', 0)).toBe(true);
  const first = drain(book);
  expect(first).toHaveLength(10);
  expect(first[0]?.section).toBe('s1');
  expect(book.partial(1)).toBeUndefined();
  expect(book.branch('s0', 'active', 1)).toBe(true);
  expect(drain(book)).toHaveLength(10);
  const result = book.inspect(1);
  expect(result).toMatchObject({ verified: 20, complete: true });
  expect(result.checked).toEqual(result.differences);
  expect(result.checked).toEqual(result.selected);
});

it('exposes the first missing read independently of further scheduling and late arrivals', () => {
  const book = new ReleaseBook(inventory(20), limits);
  const claim = () => {
    const lease = book.claim(1);
    if (!lease) throw Error('Expected assignment');
    return lease;
  };
  const sources = Array.from({ length: 4 }, claim);
  expect(sources.every((l) => l.role === 'source')).toBe(true);
  for (const source of sources) book.settle(source, receipt(source), 1);
  // The early trace explicitly holds the remaining sources in the harness.
  for (let i = 4; i < 20; i++) book.branch('s' + i, 'paused', 1);
  const [gap, ...running] = Array.from({ length: 4 }, claim);
  for (let i = 4; i < 20; i++) book.branch('s' + i, 'active', 1);
  if (!gap) throw Error('missing comparison');
  book.settle(gap, receipt(gap, true), 1);
  const early = book.progress(1);
  expect(early).toMatchObject({
    attempts: 8,
    verified: 4,
    running: 3,
    missing: [5],
    reads: 24,
    microcents: 35,
  });
  expect(early.history[4]).toMatchObject({
    state: 'missing',
    section: 's0',
    settlement: { missing: ['s0-c1-m4'] },
  });
  for (const other of running) book.settle(other, receipt(other), 1);
  drain(book);
  expect(book.progress(1)).toMatchObject({
    attempts: 199,
    verified: 198,
    running: 0,
    missing: [5],
    unassigned: 1,
    canRepair: true,
  });
  expect(book.repair(1)).toMatchObject({ required: 201, pending: 2 });
  expect(early.history[5]?.state).toBe('running');
  book.stop('withdrawn');
  expect(book.progress(2).history).toHaveLength(0);
});

it('makes early progress on every section and retires a tentative spare promoted to primary', () => {
  const book = new ReleaseBook(inventory(20), limits);
  const attempts = drain(book);
  expect(new Set(attempts.slice(0, 20).map((x) => x.section)).size).toBe(20);
  const changes = new ReleaseAssignments([
    { section: 'a', members: ['a1', 'a2'] },
    { section: 'b', members: ['b1'] },
  ]);
  for (const key of ['a1', 'a2', 'b1'])
    changes.record(key, 1, key === 'b1' ? 'equal' : 'different');
  const spare = changes.inspect().targets[1];
  if (!spare) throw Error();
  expect(changes.record('a1', 2, 'equal')).toBe(true);
  expect(changes.claim(spare)).toBeUndefined();
  const promoted = changes.inspect().targets[0];
  if (!promoted) throw Error();
  expect(changes.claim(promoted)).toBeDefined();
});
it('keeps known reads under uncertainty and refuses a differing source pair', () => {
  expect(
    () =>
      new ReleaseBook(
        inventory(20, () => true),
        limits,
      ),
  ).toThrow();
  const book = new ReleaseBook(inventory(20), limits);
  const source = book.claim(1);
  if (!source) throw Error();
  book.settle(source, { ...receipt(source), uncertain: true, answer: 'x'.repeat(32769) }, 2);
  expect(book.inspect(2)).toMatchObject({
    reason: 'uncertain',
    reads: 5,
    requests: 2,
    microcents: 7,
  });
  expect(book.claim(2)).toBeUndefined();
  expect(book.progress(300000)).toMatchObject({
    remainingMs: 0,
    expiredSummary: { unresolvedSections: 20 },
    history: [],
  });
});

it('tracks unknown usage arriving after a stop, even after the evidence expires', () => {
  const book = new ReleaseBook(inventory(20), limits);
  const lease = book.claim(1);
  if (!lease) throw Error();
  book.stop();
  book.settle(lease, { ...receipt(lease), uncertain: true }, 2);
  expect(book.progress(3)).toMatchObject({
    reason: 'stopped',
    unknownExposure: true,
    requests: 2,
    microcents: 7,
  });
  expect(book.progress(300000)).toMatchObject({
    reason: 'expired',
    unknownExposure: true,
    history: [],
  });
});

it.each(['current', 'expired', 'withdrawn'] as const)(
  'waits for the last decision before assigning a spare check · %s',
  (outcome) => {
    const plan = inventory(2, (s, c) => s === 0 && (c === 1 || c === 2));
    const book = new ReleaseBook(plan, { ...limits, expires: 100, attempts: 20 });
    let pending: ReleaseLease | undefined;
    for (;;) {
      const lease = book.claim(10);
      if (!lease) break;
      if (lease.subject === 's1-c8') pending = lease;
      else expect(book.settle(lease, receipt(lease), 10)).toBe(true);
    }
    if (!pending) throw Error('Missing final comparison');
    const before = book.progress(10);
    expect(before).toMatchObject({
      running: 1,
      attempts: 19,
      waiting: ['s1'],
      selected: ['s0-c1'],
      checked: ['s0-c1'],
      uncovered: ['s0-c2'],
      unassigned: 1,
      remainingMs: 90,
    });
    expect(book.claim(99)).toBeUndefined();
    const waiting = book.progress(99);
    expect(waiting.elapsedMs - before.elapsedMs).toBe(89);
    expect(waiting.remainingMs).toBe(1);
    expect(waiting.selected).toEqual(before.selected);
    if (outcome === 'withdrawn') book.stop('withdrawn');
    const now = outcome === 'expired' ? 100 : 99;
    expect(book.settle(pending, receipt(pending), now)).toBe(true);
    expect(book.settle(pending, receipt(pending), now)).toBe(false);
    const status = book.inspect(now);
    expect(status).toMatchObject({ attempts: 19, running: 0, requests: 38, microcents: 133 });
    const extra = book.claim(now);
    if (outcome === 'current') {
      if (!extra) throw Error('Spare check never released');
      expect(extra).toMatchObject({ subject: 's0-c2', role: 'recheck' });
      expect(book.settle(extra, receipt(extra), now)).toBe(true);
      expect(book.inspect(now)).toMatchObject({ complete: true, attempts: 20, microcents: 140 });
    } else {
      expect(extra).toBeUndefined();
      expect(status).toMatchObject({ reason: outcome, complete: false, selected: [], verified: 0 });
      expect(book.progress(now).history).toEqual([]);
      if (outcome === 'expired')
        expect(status.expiredSummary).toMatchObject({
          unresolvedSections: 1,
          undecided: 1,
          unchecked: 1,
        });
      else expect(status.expiredSummary).toBeUndefined();
    }
  },
);

it('moves only an unserved eligible section and preserves allocation and physical costs', () => {
  const book = new ReleaseBook(inventory(4), { ...limits, attempts: 40 });
  const first = book.claim(1);
  if (!first) throw Error('No initial lease');
  expect(book.prioritize('s3', book.inspect(1).revision, 1)).toBe(false);
  book.hold(true);
  expect(book.inspect(1).service).toEqual([]);
  expect(book.settle(first, receipt(first), 1)).toBe(true);
  const prior = book.inspect(1);
  expect(prior.service.map((row) => row.section)).toEqual(['s1', 's2', 's3']);
  expect(book.prioritize('s0', prior.revision, 1)).toBe(false);
  expect(book.prioritize('s1', prior.revision, 1)).toBe(false);
  expect(book.branch('s2', 'paused', 1)).toBe(true);
  expect(book.prioritize('s3', prior.revision, 1)).toBe(false);
  expect(book.prioritize('s2', book.inspect(1).revision, 1)).toBe(false);
  expect(book.branch('s2', 'active', 1)).toBe(true);
  expect(book.prioritize('s3', book.inspect(1).revision, 1)).toBe(true);
  expect(book.prioritize('s2', book.inspect(1).revision, 1)).toBe(false);
  expect(book.inspect(1)).toMatchObject({
    held: true,
    attempts: 1,
    verified: 1,
    microcents: 7,
    generation: 1,
    moved: true,
  });
  expect(book.claim(1)).toBeUndefined();
  book.hold(false);
  const all = [first, ...drain(book, undefined, true)];
  for (let i = 0; i < 40; i += 4)
    expect(all.slice(i, i + 4).map((lease) => lease.section)).toEqual(['s0', 's3', 's1', 's2']);
  expect(book.inspect(1)).toMatchObject({
    complete: true,
    attempts: 40,
    requests: 80,
    reads: 200,
    microcents: 280,
    selected: ['s0-c1', 's1-c2', 's2-c3', 's3-c4'],
  });
});

it('renews a move only after a successful wrap past a held tail', () => {
  const book = new ReleaseBook(inventory(4), { ...limits, attempts: 40 });
  book.hold(true);
  book.branch('s3', 'paused', 1);
  expect(book.prioritize('s2', book.inspect(1).revision, 1)).toBe(true);
  for (const section of ['s2', 's0', 's1', 's2']) {
    book.hold(false);
    const lease = book.claim(1);
    if (!lease) throw Error('Missing lease');
    expect(lease.section).toBe(section);
    book.hold(true);
    expect(book.settle(lease, receipt(lease), 1)).toBe(true);
    if (lease.assignment < 4) expect(book.inspect(1).moved).toBe(true);
  }
  expect(book.inspect(1).moved).toBe(false);
  expect(book.prioritize('s1', book.inspect(1).revision, 1)).toBe(true);
  const revision = book.inspect(1).revision;
  expect(book.prioritize('s0', revision, limits.expires)).toBe(false);
  expect(book.inspect(limits.expires).service).toEqual([]);
});

describe('additional test measurements (ADR-0297)', () => {
  const tests = Array.from({ length: 5 }, (_, index) => ({
    member: 'tests-' + (index + 1),
    version: 'build-7',
    unit: 'ms',
    value: index + 5,
  }));
  const grant = { ...limits, attempts: 12, tests };
  function add(book: ReleaseBook) {
    book.hold(true);
    const status = book.inspect(1);
    expect(book.addTests(status.revision, 1)).toBe(true);
    expect(book.addTests(book.inspect(1).revision, 1)).toBe(false);
    expect(book.claim(1)).toBeUndefined();
    book.hold(false);
  }
  it.each([1, 19])('keeps selection and totals independent across %i sections', (n) => {
    const plan = inventory(n);
    const unused = new ReleaseBook(plan, { ...grant, attempts: n * 10 + 2 });
    expect(drain(unused)).toHaveLength(n * 10);
    const previous = unused.inspect(1);
    expect(previous).toMatchObject({ testOffer: undefined, testsAdded: false, complete: true });
    const book = new ReleaseBook(plan, { ...grant, attempts: n * 10 + 2 });
    add(book);
    const all = drain(book, undefined, true);
    expect(all.filter((item) => item.section === 'tests').map((item) => item.role)).toEqual([
      'test',
      'blind',
    ]);
    const size = n * 10 + 2;
    expect(book.inspect(1)).toMatchObject({
      required: size,
      ceiling: size,
      attempts: size,
      verified: size,
      requests: size * 2,
      observations: size * 5,
      generation: 2,
      selected: previous.selected,
      checked: previous.checked,
      testDifference: true,
      complete: true,
    });
  });
  it('admits no overlap, unreserved seats, excess size, reordered or incompatible readings', () => {
    const plan = inventory(1);
    const section = plan.sections[0];
    const first = section?.source.originals[0];
    if (!first || !section) throw Error('No source');
    expect(() => new ReleaseBook(inventory(20), { ...grant, attempts: 202 })).toThrow();
    expect(() => new ReleaseBook(plan, { ...grant, attempts: 10 })).toThrow();
    for (const changed of [
      tests.slice(1),
      tests.toReversed(),
      tests.map((o, i) => (i === 2 ? { ...o, unit: 'seconds' } : o)),
      tests.map((o) => ({ ...o, version: '' })),
    ]) {
      expect(() => new ReleaseBook(plan, { ...grant, tests: changed })).toThrow();
    }
    first.member = 'tests-1';
    expect(() => new ReleaseBook(plan, grant)).toThrow();
    first.member = 'distinct';
    section.source.id = 'blind-tests';
    expect(() => new ReleaseBook(plan, grant)).toThrow();
  });
  it('refuses approval during settlement, on a stale revision and after retirement or expiry', () => {
    const book = new ReleaseBook(inventory(1), grant);
    expect(book.addTests(book.inspect(0).revision, 0)).toBe(false);
    const lease = book.claim(0);
    if (!lease) throw Error('Missing source');
    book.hold(true);
    const busy = book.inspect(0);
    expect(book.addTests(busy.revision, 0)).toBe(false);
    book.settle(lease, receipt(lease), 1);
    expect(book.addTests(busy.revision, 1)).toBe(false);
    expect(book.retireTests()).toBe(true);
    expect(book.addTests(book.inspect(1).revision, 1)).toBe(false);
    expect(book.evidence(1, 1)?.lease).toBe(lease);
    const late = new ReleaseBook(inventory(1), grant);
    late.hold(true);
    expect(late.addTests(late.inspect(0).revision, limits.expires)).toBe(false);
  });
  it.each(['tests/test', 'blind-tests/blind', 's0-c1/comparison', 's0-c1/recheck'])(
    'retains one repair for %s',
    (failed) => {
      const book = new ReleaseBook(inventory(1), grant);
      add(book);
      const leases = drain(book, failed);
      expect(book.progress(1)).toMatchObject({ complete: false, canRepair: true });
      if (failed.includes('test')) expect(book.partial(1)?.missing).toEqual([failed.split('/')[0]]);
      const offer = book.repair(1);
      if (!offer) throw Error('No repair');
      expect(offer.required).toBe(13);
      expect(book.approve(offer, 13, 1)).toBe(true);
      const replacement = drain(book)[0];
      const original = leases[offer.failed - 1];
      expect(replacement).toMatchObject({
        subject: original?.subject,
        role: original?.role,
        originals: original?.originals,
        generation: 3,
      });
      expect(book.progress(1)).toMatchObject({
        complete: true,
        attempts: 13,
        required: 12,
        ceiling: 13,
        testDifference: true,
        canRepair: false,
      });
    },
  );
  it('blocks a full close on a contradictory blind verdict or a stopped pair', () => {
    for (const stop of [true, false]) {
      const book = new ReleaseBook(inventory(1), grant);
      add(book);
      if (stop) book.branch('tests', 'stopped', 1);
      for (let lease = book.claim(1); lease; lease = book.claim(1)) {
        const result = receipt(lease);
        if (lease.role === 'blind') result.answer.verdict = 'equal';
        book.settle(lease, result, 1);
      }
      expect(book.progress(1)).toMatchObject({
        complete: false,
        testDifference: false,
        canRepair: false,
      });
      expect(book.partial(1)?.missing).toEqual(stop ? ['tests', 'blind-tests'] : ['blind-tests']);
    }
  });
  it.each(['verified', 'missing', 'stopped'])(
    'counts the extra section at expiry when %s',
    (outcome) => {
      const book = new ReleaseBook(inventory(1), grant);
      add(book);
      if (outcome === 'stopped') book.branch('tests', 'stopped', 1);
      drain(book, outcome === 'missing' ? 'blind-tests/blind' : undefined);
      expect(book.progress(limits.expires)).toMatchObject({
        history: [],
        testDifference: false,
        expiredSummary: { unresolvedSections: Number(outcome !== 'verified') },
      });
    },
  );
  it.each(['stopped', 'failed'] as const)(
    'closes an unused offer even under a hold when the last source is %s',
    (kind) => {
      const book = new ReleaseBook(inventory(1), grant);
      if (kind === 'stopped') {
        book.hold(true);
        book.branch('s0', 'paused', 1);
        expect(book.inspect(1).testOffer).toEqual(tests);
        book.branch('s0', 'stopped', 1);
      } else {
        const lease = book.claim(0);
        if (!lease) throw Error('No source');
        book.hold(true);
        book.settle(lease, receipt(lease, true), 1);
      }
      expect(book.inspect(1).testOffer).toBeUndefined();
      expect(book.addTests(book.inspect(1).revision, 1)).toBe(false);
    },
  );
  it('never makes a spare actionable just because the test pair is pending', () => {
    const plan = inventory(2, (s, c) => s === 0 && (c === 1 || c === 2));
    const book = new ReleaseBook(plan, { ...grant, attempts: 22 });
    add(book);
    expect(book.branch('tests', 'paused', 1)).toBe(true);
    drain(book, 's1-c8/comparison');
    const { sections } = book.inspect(1);
    expect(sections.filter((row) => row.pending).map((row) => row.section)).toEqual(['tests']);
    expect(book.branch('s0', 'stopped', 1)).toBe(false);
    expect(book.branch('tests', 'active', 1)).toBe(true);
    drain(book);
    const view = book.repair(1);
    if (!view) throw Error('Missing repair');
    expect(book.approve(view, 23, 1)).toBe(true);
    expect(drain(book).map((lease) => lease.subject)).toEqual(['s1-c8', 's0-c2']);
    expect(book.inspect(1)).toMatchObject({
      complete: true,
      attempts: 23,
      checked: ['s0-c1', 's0-c2'],
    });
  });
  it('requires both independent readings even for equal values with no selected recheck', () => {
    const book = new ReleaseBook(
      inventory(1, () => false),
      { ...grant, tests: tests.map((o) => ({ ...o, value: 5 })) },
    );
    add(book);
    drain(book);
    expect(book.inspect(1)).toMatchObject({
      complete: true,
      testDifference: false,
      attempts: 11,
      required: 11,
      ceiling: 11,
    });
  });
});
