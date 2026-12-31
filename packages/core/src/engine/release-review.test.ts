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
