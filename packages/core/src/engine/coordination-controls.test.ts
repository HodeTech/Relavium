/**
 * Phase 2.7.A reference cases. The clocks, permissions and assignments in
 * these counterexamples are synthetic. No group dispatcher is in use.
 */
import { expect, it } from 'vitest';

import { defineWorkflowDeliverable } from './deliverable.js';

const indices = (size: number) => Array.from({ length: size }, (_, i) => i);

// Four independent requests finish together at each step. The worker
// hands off at settlement, so the first lifetime starts after wave one.
it.each([
  { calls: 2, seconds: 3, pause: 0, delay: 0, close: 300, expired: 0 },
  { calls: 2, seconds: 3, pause: 0, delay: 6, close: 306, expired: 4 },
  { calls: 2, seconds: 3.5, pause: 0, delay: 0, close: 350, expired: 28 },
  { calls: 2, seconds: 3, pause: 90, delay: 0, close: 390, expired: 60 },
  { calls: 6, seconds: 3, pause: 0, delay: 0, close: 900, expired: 132 },
])(
  'detects $expired expired returns at $close seconds',
  ({ calls, seconds, pause, delay, close, expired }) => {
    let now = 0;
    const deadlines = new Map<number, number>();
    for (const wave of indices(50)) {
      if (wave === 25) now += pause;
      now += calls * seconds;
      for (const slot of indices(4)) deadlines.set(4 * wave + slot, now + 300);
    }
    now += delay;
    expect(now).toBe(close);
    expect(deadlines.size).toBe(200);
    expect([...deadlines].flatMap(([id, expiry]) => (now >= expiry ? [id] : []))).toEqual(
      indices(expired),
    );
  },
);

it('displaces a spare recheck even though the original section is unchanged', () => {
  // Select one per section, then distribute the three-slot remainder by
  // section and entry order. The optimistic mutation erases an unknown.
  function select(rows: string[]) {
    const selections = rows.map((row, i) =>
      row.includes('?') ? [] : [...row].flatMap((bit, j) => (bit === '1' ? [3 * i + j] : [])),
    );
    const reserved = selections.flatMap((section) => section.slice(0, 1));
    return rows.some((row) => row.includes('?'))
      ? reserved
      : [...reserved, ...selections.flatMap((section) => section.slice(1))].slice(0, 3);
  }
  expect(select(['110', '1??', '00?'])).toEqual([0]);
  expect(select(['110', '100', '000'])).toEqual([0, 3, 1]);
  expect(select(['110', '100', '001'])).toEqual([0, 3, 8]);
});

it('counts resident questioners even though they hold no request permit', () => {
  function schedule(reserve: number) {
    const queue = indices(200);
    const waiting: number[] = [];
    const done: number[] = [];
    while (waiting.length < 20) {
      const index = queue.findIndex((id) => id >= 20 || waiting.length < 20 - reserve);
      if (index === -1) break;
      const [job] = queue.splice(index, 1);
      if (job === undefined) throw new Error('Missing fixture job');
      if (job < 20) waiting.push(job);
      else done.push(job);
    }
    return { waiting, done, queue };
  }
  const independent = indices(180).map((i) => i + 20);
  expect(schedule(0)).toEqual({ waiting: indices(20), done: [], queue: independent });
  expect(schedule(1)).toEqual({ waiting: indices(19), done: independent, queue: [19] });
});

it('exposes the first unaffordable launch and the unfunded close separately', () => {
  const unit = 4_750_000; // USD 0.0475 in microcents
  function forecast(cap: number, close: number) {
    let spent = 0;
    for (const i of indices(200)) {
      if (10 * spent >= 9 * cap) return { blocked: i + 1, spent };
      spent += unit;
    }
    return { spent, funded: spent + close <= cap };
  }
  expect(200 * unit).toBe(950_000_000);
  expect(forecast(1_000_000_000, 0)).toEqual({ blocked: 191, spent: 902_500_000 });
  expect(forecast(1_050_000_000, 0)).toEqual({ blocked: 200, spent: 945_250_000 });
  expect(forecast(1_051_000_000, 101_000_000)).toEqual({ spent: 950_000_000, funded: true });
  expect(forecast(1_051_000_000, 101_000_001)).toEqual({ spent: 950_000_000, funded: false });
});

it('distinguishes a mixed scan from either immutable release and checks the search domain', () => {
  const first = new Map([
    ['a', 1],
    ['b', 1],
  ]);
  const next = new Map([
    ['a', 2],
    ['b', 2],
    ['c', 2],
  ]);
  const mixed = new Map(first);
  mixed.set('b', 2);
  // Neither per-file success nor checking only previously present names
  // can establish a release-wide result or the continued absence of c.
  const supports = (actual: Map<string, number>, expected: Map<string, number>) =>
    actual.size === expected.size && [...expected].every(([id, value]) => actual.get(id) === value);
  expect(supports(mixed, first)).toBe(false);
  expect(supports(mixed, next)).toBe(false);
  expect(supports(new Map([...first, ['c', 1]]), first)).toBe(false);
  expect(supports(new Map(first), first)).toBe(true);
});

type Trial = { id: number; outcome: 'answered' | 'refused' | 'timeout'; differences: number[] };
function passesFive(trials: Trial[]) {
  const planned = indices(5);
  if (trials.length !== planned.length) return false;
  return planned.every((id) => {
    const t = trials.find((trial) => trial.id === id);
    return t?.outcome === 'answered' && t.differences.length === 1 && t.differences[0] === 7;
  });
}

it('never scores agreement across trials as proof or removes failed submissions', () => {
  const good = indices(5).map((id): Trial => ({ id, outcome: 'answered', differences: [7] }));
  expect(passesFive(good)).toBe(true);
  expect(passesFive(good.map((t) => ({ ...t, differences: [8] })))).toBe(false);
  for (const outcome of ['refused', 'timeout'] as const) {
    const trials = good.map((t) => (t.id === 3 ? { ...t, outcome } : t));
    expect(passesFive(trials)).toBe(false);
    expect(passesFive(trials.filter((t) => t.outcome === 'answered'))).toBe(false);
    expect(passesFive(trials.map((t) => (t.id === 3 ? { ...t, id: 2 } : t)))).toBe(false);
  }
});

it.each([0, 1, 2])('keeps all 30 submissions in the p95 with %i missing', (missing) => {
  const times = indices(30)
    .map((i) => (i < missing ? Infinity : i + 1 - missing))
    .sort((a, b) => a - b);
  expect(times[Math.ceil(0.95 * times.length) - 1]).toBe(missing === 2 ? Infinity : 29);
  expect(times.filter(Number.isFinite)).toHaveLength(30 - missing);
});

it.each([499, 500, 501, 1000])(
  'keeps the existing single-review limit for %i distinct observations',
  (count) => {
    const contract = defineWorkflowDeliverable({
      kind: 'review',
      scope: 'release',
      operationId: 'first',
      required: indices(count).map(String),
    });
    expect(Boolean(contract)).toBe(count <= 500);
  },
);

type Observation = { id: number; version: number; value: number };
function checkSet(size: number, observations: Observation[], current: number) {
  const seen = new Map<number, number>();
  for (const { id, version, value } of observations) {
    if (version !== current || !Number.isInteger(id) || id < 0 || id >= size * 5) continue;
    if (seen.has(id) && seen.get(id) !== value) throw new Error('Contradictory observation');
    seen.set(id, value);
  }
  const missing = indices(size * 5).filter((id) => !seen.has(id));
  const gaps = new Set(missing.map((id) => Math.floor(id / 5)));
  const differences = indices(size).filter(
    (i) => !gaps.has(i) && seen.get(i * 5) !== seen.get(i * 5 + 1),
  );
  return { count: seen.size, complete: size - gaps.size, missing, differences };
}

it.each([100, 200])(
  'checks identity across pages at %i positions, including stale repairs',
  (size) => {
    const sources = indices(5 * size).map((id) => ({ id, version: 2, value: id === 36 ? 12 : 21 }));
    const repair = { id: 36, version: 2, value: 12 };
    const partial = sources.filter((source) => source.id !== 36);
    const duplicate = { id: 5 * size - 1, version: 2, value: 21 };
    const expected = { count: 5 * size - 1, complete: size - 1, missing: [36], differences: [] };
    for (const substitution of [duplicate, { ...repair, version: 1 }, { ...repair, id: 5 * size }])
      expect(checkSet(size, [substitution, ...partial], 2)).toEqual(expected);
    expect(checkSet(size, [...partial, repair, repair], 2)).toEqual({
      count: size * 5,
      complete: size,
      missing: [],
      differences: [7],
    });
    expect(() => checkSet(size, [...sources, { ...repair, value: 21 }], 2)).toThrow(
      'Contradictory observation',
    );
  },
);

it('detects all 500 possible dropped reads and the sole discrepancy in 300 permutations', () => {
  const facts = indices(500).map((id) => ({ id, version: 1, value: 21 }));
  for (const k of indices(500)) {
    const broken = facts.map((f) => (f.id === k ? { ...f, id: (k + 1) % 500 } : f));
    expect(checkSet(100, broken, 1)).toEqual({
      count: 499,
      complete: 99,
      missing: [k],
      differences: [],
    });
  }
  for (const row of indices(100))
    for (const step of [1, 37, 499]) {
      const shuffled = indices(500).map((k) => {
        const id = (step * k + 7 * row) % 500;
        return { id, version: 1, value: id === 5 * row + 1 ? 12 : 21 };
      });
      expect(checkSet(100, shuffled, 1)).toEqual({
        count: 500,
        complete: 100,
        missing: [],
        differences: [row],
      });
    }
});

// Expected sets are specified by position in the published 100-item corpus.
// The observation counts come from the actual generated records.
const corpus = indices(100).map((index) => {
  const id = index + 1;
  const guide = id >= 61 && id <= 70 ? '1 s' : id >= 71 && id <= 80 ? '< 10' : '21';
  const runtime =
    id > 50 && id <= 60
      ? '12'
      : id >= 61 && id <= 70
        ? '1000 ms'
        : id >= 71 && id <= 80
          ? '<= 10'
          : '21';
  const profile =
    id > 85 && id <= 90
      ? 'conflicting'
      : id > 80 && id <= 85
        ? 'default with override 4'
        : 'default';
  const facts = [guide, runtime, profile, 'release-1', 'boundary-10'];
  if (id > 90 && id <= 95) facts.pop();
  return { id, facts, allowed: id <= 95 };
});

it('keeps missing, disputed and withheld positions distinct from definite answers', () => {
  const counts = new Map<string, number[]>();
  let present = 0;
  let eligible = 0;
  for (const { id, facts, allowed } of corpus) {
    present += facts.length;
    if (allowed) eligible += facts.length;
    const [guide, runtime, profile, release, boundary] = facts;
    if (allowed) {
      expect(release).toBe('release-1');
      expect(boundary).toBe(id <= 90 ? 'boundary-10' : undefined);
      if (id >= 71 && id <= 80) {
        expect([guide, runtime]).toEqual(['< 10', '<= 10']);
        const probes = (rule: string | undefined) =>
          [9, 10, 11].map((value) => (rule === '< 10' ? value < 10 : value <= 10));
        expect(probes(guide)).toEqual([true, false, false]);
        expect(probes(runtime)).toEqual([true, true, false]);
      }
      if (id >= 81 && id <= 85) {
        const effective = profile?.match(/^default with override (\d+)$/u)?.[1];
        expect({ guideDefault: guide, runtimeDefault: runtime, effective }).toEqual({
          guideDefault: '21',
          runtimeDefault: '21',
          effective: '4',
        });
      }
    }
    const state = !allowed
      ? 'withheld'
      : facts.length !== 5
        ? 'missing'
        : profile === 'conflicting'
          ? 'disputed'
          : guide === runtime || (guide === '1 s' && runtime === '1000 ms')
            ? 'agreement'
            : 'different';
    counts.set(state, [...(counts.get(state) ?? []), id]);
  }
  const positions = (start: number, total: number) => indices(total).map((i) => i + start);
  expect([present, eligible]).toEqual([495, 470]);
  expect(counts).toEqual(
    new Map([
      ['agreement', [...positions(1, 50), ...positions(61, 10), ...positions(81, 5)]],
      ['different', [...positions(51, 10), ...positions(71, 10)]],
      ['disputed', positions(86, 5)],
      ['missing', positions(91, 5)],
      ['withheld', positions(96, 5)],
    ]),
  );
  expect([...counts.values()].flat()).toHaveLength(100);
});
