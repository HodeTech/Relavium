import { expect, it } from 'vitest';
import { ReviewSelection } from './review-selection.js';

const indices = Array.from({ length: 9 }, (_, i) => i);
const groups = [0, 1, 2].map((i) => ({
  section: String(i),
  members: indices.slice(i * 3, i * 3 + 3).map(String),
}));
const status = (mask: number, i: number) => (mask & (1 << i) ? 'different' : 'equal');
function make(mask: number, unknown = 0, order = indices) {
  const result = new ReviewSelection(groups);
  for (const i of order) if (!(unknown & (1 << i))) result.record(String(i), 1, status(mask, i));
  return result;
}
const selected = (result: ReviewSelection) =>
  result.inspect().targets.reduce((n, item) => n | (1 << Number(item.member)), 0);

// Independent full calculation. Isolate the low bit of each completed
// triad, then take remaining low bits globally up to the allowance.
function reserved(bits: number) {
  let picked = 0;
  for (const domain of [7, 56, 448]) {
    const section = bits & domain;
    picked |= section & -section;
  }
  return picked;
}
function oracle(bits: number) {
  let picked = reserved(bits);
  let remaining = bits ^ picked;
  while (remaining && indices.filter((i) => picked & (1 << i)).length < 3) {
    picked |= remaining & -remaining;
    remaining &= remaining - 1;
  }
  return picked;
}
const outcomes = Array.from({ length: 512 }, (_, i) => oracle(i));
it('matches all directed changes including displacements outside the changed section', () => {
  let changes = 0,
    cross = 0,
    removed = 0;
  for (let mask = 0; mask < 512; mask++) {
    const selection = make(mask);
    const before = oracle(mask);
    const revisions = indices.map(() => 1);
    for (const i of indices) {
      const bit = 1 << i;
      const other = 511 ^ (7 << (3 * Math.floor(i / 3)));
      const prior = selection.inspect().targets;
      const version = (revisions[i] ?? 0) + 1;
      const next = mask ^ bit;
      selection.record(String(i), version, status(next, i));
      const after = selected(selection);
      if (after !== outcomes[next]) throw new Error('Incorrect selection at ' + String(next));
      if ((before ^ after) & other) cross++;
      if (before & ~after & other) removed++;
      changes++;
      selection.record(String(i), version + 1, status(mask, i));
      revisions[i] = version + 1;
      if (selected(selection) !== before) throw new Error('Incorrect reverse allocation');
      for (const target of prior) {
        if ((after & (1 << Number(target.member))) === 0 && selection.current(target))
          throw new Error('The old selection revived.');
      }
    }
  }
  expect({ changes, cross, removed }).toEqual({ changes: 4608, cross: 900, removed: 450 });
});

it('leaves spare rechecks unassigned across all incomplete patterns and arrival orders', () => {
  let completions = 0,
    patterns = 0,
    unsafe = 0,
    certain = 0;
  const reverse = [...indices].reverse();
  for (let unknown = 1; unknown < 512; unknown++) {
    const known = 511 ^ unknown;
    const complete = [7, 56, 448].reduce(
      (total, triad) => (unknown & triad ? total : total | triad),
      0,
    );
    for (let positive = known; ; positive = (positive - 1) & known) {
      let common = complete;
      for (let extra = unknown; ; extra = (extra - 1) & unknown) {
        common &= outcomes[positive | extra] ?? 0;
        completions++;
        if (!extra) break;
      }
      patterns++;
      const expected = reserved(positive & complete);
      const optimistic = oracle(positive) & complete;
      if (optimistic & ~common) unsafe++;
      if (common & ~expected) certain++;
      const a = make(positive, unknown),
        b = make(positive, unknown, reverse);
      if (selected(a) !== expected || selected(b) !== expected || a.inspect().settled)
        throw new Error('Premature selection for ' + String(positive) + ' / ' + String(unknown));
      if (!positive) break;
    }
  }
  expect({ patterns, completions, unsafe, certain }).toEqual({
    patterns: 19171,
    completions: 261632,
    unsafe: 3378,
    certain: 264,
  });
}, 15000);

it('holds the exact gap, rejects stale corrections and preserves unrelated first choices', () => {
  const selection = make(0b001001011);
  const initial = selection.inspect();
  expect(selection.record('3', 2, 'disputed')).toBe(true);
  const partial = selection.inspect();
  expect(partial.waiting).toEqual(['1']);
  expect(partial.unresolved.map((item) => item.member)).toEqual(['3']);
  expect(partial.targets.map((item) => item.member)).toEqual(['0', '6']);
  expect(
    initial.targets.filter((item) => selection.current(item)).map((item) => item.member),
  ).toEqual(['0', '6']);
  expect(selection.record('3', 1, 'different')).toBe(false);
  expect(selection.record('3', 2, 'equal')).toBe(false);
  expect(selection.record('3', 4, 'equal')).toBe(false);
  expect(selection.record('3', 3, 'equal')).toBe(true);
  expect(selection.inspect().targets.map((item) => item.member)).toEqual(['0', '6', '1']);
  for (const target of selection.inspect().targets)
    expect(selection.current({ ...target })).toBe(false);
  expect(() => new ReviewSelection([...groups, { section: '4', members: ['0'] }])).toThrow();
});

it.each([10, 20])(
  'keeps the exact excess differences for %i sections, independent of settlement order',
  (n) => {
    const sections = Array.from({ length: n }, (_, s) => ({
      section: 'group' + String(s),
      members: Array.from({ length: 8 }, (_, i) => String(s * 8 + i)),
    }));
    const members = sections.flatMap((row) => row.members);
    for (const count of [0, n, n + 1])
      for (const clustered of [true, false]) {
        const mismatches = Array.from({ length: count }, (_, index) =>
          String(clustered ? index : 8 * (index % n) + Math.floor(index / n)),
        );
        const answers = [members, [...members].reverse()].map((order) => {
          const selection = new ReviewSelection(sections);
          for (const member of order)
            selection.record(member, 1, mismatches.includes(member) ? 'different' : 'equal');
          return selection.inspect();
        });
        expect(answers[1]).toEqual(answers[0]);
        const result = answers[0];
        if (!result) throw new Error('No allocation');
        expect(result.settled).toBe(true);
        expect(result.targets).toHaveLength(Math.min(count, n));
        expect(result.uncovered).toHaveLength(Math.max(0, count - n));
        expect([...result.uncovered, ...result.targets.map((item) => item.member)].sort()).toEqual(
          [...mismatches].sort(),
        );
        if (count > n) expect(result.uncovered).toEqual([String(clustered ? n : 1)]);
      }
  },
);
