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
function drain(book: ReleaseBook, fail?: string, reverse = false, now = 1) {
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
      const result = receipt(lease, lease.subject + '/' + lease.role === fail);
      expect(book.settle({ ...lease }, result, now)).toBe(false);
      expect(book.settle(lease, result, now)).toBe(true);
      expect(book.settle(lease, result, now)).toBe(false);
    }
  }
  return all;
}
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
    if (sent && when === 'after') allocations.settle(sent, true);
    expect(allocations.record('s1-c1', 2, 'different')).toBe(true);
    expect(allocations.record('s1-c1', 2, 'equal')).toBe(false);
    expect(allocations.claim(spare, 21)).toBeUndefined();
    const view = allocations.inspect();
    expect(view.differences).toHaveLength(21);
    expect(view.targets).toHaveLength(20);
    expect(view.displaced).toHaveLength(sent ? 1 : 0);
    const fresh = view.due[0];
    if (fresh?.member !== 's1-c1') throw Error('Missing displaced target');
    if (sent) {
      expect(allocations.claim(fresh)).toBeUndefined();
      if (when === 'during') expect(allocations.settle(sent, true)).toBe(true);
      expect(allocations.inspect().checked).toContain('s0-c2');
      expect(allocations.inspect().uncovered).toEqual(['s1-c1']);
    }
    expect(allocations.claim(fresh, sent ? 21 : 20)).toBeDefined();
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
it('holds a pending section while siblings finish, then resumes the original work', () => {
  const book = new ReleaseBook(inventory(2), { ...limits, attempts: 20 });
  expect(book.branch('s1', 'paused', 0)).toBe(true);
  expect(drain(book)).toHaveLength(10);
  expect(book.partial(1)).toBeUndefined();
  expect(book.branch('s1', 'active', 1)).toBe(true);
  expect(drain(book)).toHaveLength(10);
  expect(book.inspect(1)).toMatchObject({ verified: 20, complete: true });
});
