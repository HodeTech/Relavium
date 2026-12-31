import { expect, it } from 'vitest';
import { ReviewCoverage, type CoverageRequirement } from './review-coverage.js';

const sequence = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
function control(mode: CoverageRequirement['reuse'] = 'incremental', size = 100) {
  const reader = {};
  const sources = { first: true, second: true, decisive: true };
  const reading = { member: 'file-100-1', version: 'v1', unit: 'ms', value: 12 };
  const contrary = { ...reading, value: 17 };
  const criterion = {
    first: { id: 'original', read: () => (sources.first ? reading : undefined) },
    second: { id: 'other', read: () => (sources.second ? contrary : undefined) },
    decisive: { id: 'verified', read: () => (sources.decisive ? reading : undefined) },
  };
  const contributor = {};
  const pin = (n: number) => n === 42 || n === 97;
  const facts = (n: number) =>
    sequence(5).map((i) => ({
      member: pin(n) && i === 5 ? 'shared' : 'file-' + String(n) + '-' + String(i),
      version: 'v1',
      unit: 'ms',
      value: i === 2 && n === 3 ? 21 : 12,
    }));
  const required = sequence(size).map((n) => ({
    position: String(n),
    occurrence: 1,
    reuse: mode,
    references: facts(n).map((item) => ({ ...item, baseline: 12 })),
    ...(pin(n) ? { decision: 'rule' } : {}),
    ...(n === 100 && size === 100 ? { criterion } : {}),
  }));
  const group = new ReviewCoverage(
    { operation: 'release', generation: 1, reader, expires: 300000 },
    required,
  );
  // Each paid launch has a distinct synthetic charge. A duplicate
  // delivery or local recovery must never allocate a second one.
  const starts: { position: number; cost: number }[] = [];
  let attempt = 0,
    now = 1;
  const bind = (n: number, who = contributor, current = () => true) => {
    const handle = group.bind(
      String(n),
      {
        reader,
        operation: 'release',
        generation: 1,
        position: String(n),
        occurrence: 1,
        contributor: who,
        assignment: 1,
        revision: 1,
        attempt: ++attempt,
        current,
        expires: 300000,
      },
      now,
    );
    if (!handle) throw new Error('No receipt handle');
    starts.push({ position: n, cost: attempt });
    return (data: unknown, proof?: object, retained: unknown = []) =>
      group.receive(handle, data, now, proof, retained);
  };
  const inspect = () => {
    const result = group.inspect(reader, now);
    if (!result) throw new Error('Missing root review');
    return result;
  };
  const offer = () => {
    const pending = group.offer(reader, now);
    if (!pending) throw new Error('Missing offer');
    return pending;
  };
  const initial = () => {
    for (const n of sequence(100)) {
      const input = facts(n);
      if (n >= 97 && n <= 99) input.pop();
      const held = mode === 'incremental' && n === 97 ? facts(n).slice(-1) : [];
      const submit = bind(n);
      if (!submit(input, undefined, held)) throw new Error('Missing reading');
      if (submit(input, undefined, held)) throw new Error('Duplicate counted');
    }
  };
  return {
    group,
    starts,
    reader,
    facts,
    bind,
    inspect,
    offer,
    initial,
    criterion,
    sources,
    contrary,
    contributor,
    time: (n: number) => {
      now = n;
    },
  };
}

it('leaves inspection and a declined repair at 96 and binds partial acceptance to one exact offer', () => {
  const h = control();
  h.initial();
  const view = h.offer();
  for (let i = 0; i < 10; i++)
    expect(h.inspect()).toMatchObject({
      supported: 96,
      observations: 497,
      gaps: ['97', '98', '99'],
      disputes: ['100'],
      attempts: 100,
      complete: false,
    });
  expect(h.group.accept({}, view, true, 1)).toBe(false);
  expect(h.group.accept(h.reader, { ...view }, true, 1)).toBe(false);
  expect(h.group.accept(h.reader, view, false, 1)).toBe(false);
  expect(h.starts).toEqual(sequence(100).map((n) => ({ position: n, cost: n })));
  const fresh = h.offer();
  expect(fresh).toEqual(view);
  expect(h.group.accept(h.reader, view, true, 1)).toBe(false);
  expect(h.group.accept(h.reader, fresh, true, 1)).toBe(true);
  expect(h.group.accept(h.reader, fresh, true, 1)).toBe(false);
  expect(h.group.offer(h.reader, 1)).toBeUndefined();
  expect(h.inspect().supported).toBe(96);
});
it.each(['whole', 'incremental'] as const)(
  'only repairs the three gaps before separately deciding the conflict · %s',
  (mode) => {
    for (const decisive of [false, true]) {
      const h = control(mode);
      h.initial();
      const prior = h.offer();
      const reads: number[] = [];
      for (const n of [97, 98, 99]) {
        const restore = h.group.recovery(h.reader, String(n), 1);
        if (restore) {
          expect(restore(1)).toBe(true);
          expect(restore(1)).toBe(false);
          continue;
        }
        reads.push(n);
        const report = mode === 'whole' ? h.facts(n) : h.facts(n).slice(-1);
        const receive = h.bind(n);
        expect(receive(report)).toBe(true);
        expect(receive(report)).toBe(false);
      }
      expect(reads).toEqual(mode === 'whole' ? [97, 98, 99] : [98, 99]);
      expect(h.inspect()).toMatchObject({
        supported: 99,
        observations: 500,
        attempts: 100 + reads.length,
        gaps: [],
        disputes: ['100'],
      });
      expect(h.group.accept(h.reader, prior, true, 1)).toBe(false);
      const next = h.offer();
      expect(h.bind(100, {})(h.facts(100), decisive ? h.criterion : {})).toBe(true);
      const result = h.inspect();
      expect(result).toMatchObject({
        supported: decisive ? 100 : 99,
        disputes: decisive ? [] : ['100'],
        complete: decisive,
      });
      expect(result.rows.slice(0, 96)).toEqual(prior.rows.slice(0, 96));
      expect(h.group.accept(h.reader, next, true, 1)).toBe(false);
      expect(h.group.accept(h.reader, h.offer(), false, 1)).toBe(decisive);
      expect(h.starts.map((item) => item.position)).toEqual([...sequence(100), ...reads, 100]);
      expect(result.attempts).toBe(h.starts.length);
      const last = h.starts.length;
      expect(result.rows.slice(96).map((row) => row.attempts)).toEqual(
        mode === 'incremental'
          ? [[97], [98, 101], [99, 102], [100, last]]
          : [[101], [102], [103], decisive ? [100, last] : [last]],
      );
      for (const row of result.rows)
        for (const attempt of row.attempts)
          expect(h.starts[attempt - 1]?.position).toBe(Number(row.position));
      expect(h.starts.reduce((sum, item) => sum + item.cost, 0)).toBe(
        mode === 'whole' ? 5460 : 5356,
      );
    }
  },
);
it.each(['source', 'withdrawal', 'decision'] as const)(
  'revokes only 42 and 97 on a %s change before local recovery',
  (kind) => {
    const h = control();
    h.initial();
    const proposal = h.offer();
    const late = h.group.recovery(h.reader, '97', 1);
    if (!late) throw new Error('No local original');
    h.group.change(kind, kind === 'decision' ? 'rule' : 'shared');
    const result = h.inspect();
    const unaffected = sequence(96)
      .filter((id) => id !== 42)
      .map(String);
    expect(
      result.rows
        .filter((row) => row.state === 'different' || row.state === 'equal')
        .map((row) => row.position),
    ).toEqual(unaffected);
    expect(result).toMatchObject({
      supported: 95,
      attempts: 100,
      gaps: ['42', '97', '98', '99'],
      disputes: ['100'],
      observations: 488,
    });
    expect(h.group.accept(h.reader, proposal, true, 1)).toBe(false);
    expect(late(1)).toBe(false);
    expect(h.starts.map((item) => item.position)).toEqual(sequence(100));
    h.group.revalidate(h.reader, 'rule', 1);
    if (kind === 'decision') {
      expect(h.inspect().supported).toBe(96);
      expect(h.group.recovery(h.reader, '97', 1)?.(1)).toBe(true);
      expect(h.inspect().attempts).toBe(100);
      expect(h.inspect().supported).toBe(97);
    } else {
      expect(() => h.bind(97)).toThrow('No receipt handle');
      expect(h.inspect().supported).toBe(95);
    }
  },
);
it.each(['whole', 'incremental'] as const)(
  'uses only eligible observations from a split attempt · %s',
  (mode) => {
    let first = true;
    const h = control(mode, 1);
    const all = h.facts(1);
    h.bind(1, {}, () => first)(all.slice(0, 4));
    h.bind(1, {})(all.slice(4));
    const combined = h.inspect();
    expect(combined.observations).toBe(mode === 'whole' ? 1 : 5);
    expect(combined.complete).toBe(mode === 'incremental');
    const offer = h.offer();
    first = false;
    if (mode === 'incremental') expect(h.group.accept(h.reader, offer, false, 1)).toBe(false);
    first = true;
    expect(h.inspect().observations).toBe(1);
    h.bind(1)(all);
    expect(h.inspect().complete).toBe(true);
  },
);
it('checks 1000 observations across independent pages and rejects a foreign or repeated key', () => {
  const h = control('whole', 200);
  for (const page of [0, 100])
    for (const i of sequence(100)) {
      const n = i + page;
      const readings = h.facts(n);
      if (n === 155) readings.splice(2, 1);
      expect(h.bind(n, {})(readings)).toBe(true);
    }
  expect(h.inspect()).toMatchObject({
    attempts: 200,
    contributors: 200,
    observations: 999,
    supported: 199,
    gaps: ['155'],
  });
  expect(h.inspect().rows[154]?.missing).toEqual(['file-155-3']);
  const complete = h.facts(155);
  h.bind(155, {})(complete);
  expect(h.inspect()).toMatchObject({
    attempts: 201,
    observations: 1000,
    supported: 200,
    complete: true,
  });
  expect(() => h.bind(155)).toThrow('No receipt handle');
  const other = control('whole', 1);
  expect(other.bind(1)(other.facts(2))).toBe(false);
  expect(other.bind(1)([...other.facts(1), ...other.facts(1).slice(0, 1)])).toBe(false);
  expect(other.inspect().observations).toBe(0);
  other.time(300000);
  expect(() => other.inspect()).toThrow('Missing root review');
});
it.each(['whole', 'incremental'] as const)(
  'requires both original sources and an eligible independent observation · %s',
  (mode) => {
    for (const revoke of ['first', 'second', 'decisive', 'report'] as const) {
      const h = control(mode);
      let current = true;
      expect(h.bind(100)([])).toBe(false);
      expect(h.inspect().contributors).toBe(0);
      const input = [h.contrary, ...h.facts(100).slice(1)];
      expect(h.bind(100, {}, () => current)(input)).toBe(true);
      h.sources.decisive = false;
      expect(h.bind(100, {})(h.facts(100), h.criterion)).toBe(true);
      h.sources.decisive = true;
      expect(h.inspect().rows.at(-1)?.state).toBe('disputed');
      expect(h.bind(100, {})(h.facts(100), h.criterion)).toBe(true);
      expect(h.inspect().rows.at(-1)?.state).toBe('equal');
      const offer = h.offer();
      if (revoke === 'report') current = false;
      else h.sources[revoke] = false;
      expect(h.group.accept(h.reader, offer, true, 1)).toBe(false);
      expect(h.inspect().rows.at(-1)?.state).toBe('disputed');
    }
  },
);
it('refuses a self-review, a substitute decision token and a stale recheck', () => {
  const h = control();
  h.initial();
  h.bind(100)(h.facts(100), h.criterion);
  expect(h.inspect().disputes).toEqual(['100']);
  h.bind(100, {})(h.facts(100), { ...h.criterion });
  expect(h.inspect().disputes).toEqual(['100']);
  let live = true;
  h.bind(100, {}, () => live)(h.facts(100), h.criterion);
  expect(h.inspect().disputes).toEqual([]);
  live = false;
  expect(h.inspect().disputes).toEqual(['100']);
});

it.each(['method', 'prototype'])(
  'retains the original live receiver for a %s eligibility check',
  (kind) => {
    const h = control('incremental', 1);
    class Binding {
      eligible = true;
      current() {
        return this.eligible;
      }
      reader = h.reader;
      contributor = {};
      operation = 'release';
      position = '1';
      generation = 1;
      assignment = 1;
      attempt = 1;
      revision = 1;
      occurrence = 1;
      expires = 100;
    }
    const origin =
      kind === 'prototype'
        ? new Binding()
        : {
            ...new Binding(),
            current() {
              return this.eligible;
            },
          };
    const handle = h.group.bind('1', origin, 1);
    if (!handle) throw new Error('Missing handle');
    expect(h.group.receive(handle, h.facts(1), 1)).toBe(true);
    expect(h.inspect().supported).toBe(1);
    const offer = h.offer();
    origin.eligible = false;
    expect(h.group.accept(h.reader, offer, false, 1)).toBe(false);
    expect(h.inspect().supported).toBe(0);
  },
);

it.each(['source', 'withdrawal'] as const)(
  'rejects a complete offer invalidated by the final authorization check · %s',
  (kind) => {
    const h = control('incremental', 99);
    let invalidate = false;
    for (const n of sequence(99)) {
      const receive = h.bind(n, {}, () => {
        if (n === 99 && invalidate) {
          invalidate = false;
          h.group.change(kind, 'shared');
        }
        return true;
      });
      expect(receive(h.facts(n))).toBe(true);
    }
    const offer = h.offer();
    expect(offer.complete).toBe(true);
    invalidate = true;
    expect(h.group.accept(h.reader, offer, false, 1)).toBe(false);
    expect(invalidate).toBe(false);
    expect(h.group.accept(h.reader, offer, true, 1)).toBe(false);
    const remaining = h.inspect();
    expect(remaining).toMatchObject({
      supported: 97,
      gaps: ['42', '97'],
      attempts: 99,
      complete: false,
    });
    const unaffected = (row: { position: string }) => !['42', '97'].includes(row.position);
    expect(remaining.rows.filter(unaffected)).toEqual(offer.rows.filter(unaffected));
    const partial = h.offer();
    expect(h.group.accept(h.reader, partial, false, 1)).toBe(false);
    expect(h.group.accept(h.reader, partial, true, 1)).toBe(true);
    expect(h.group.accept(h.reader, partial, true, 1)).toBe(false);
    expect(h.group.offer(h.reader, 1)).toBeUndefined();
    expect(h.inspect().attempts).toBe(99);
    expect(h.starts.reduce((sum, item) => sum + item.cost, 0)).toBe(4950);
  },
);
