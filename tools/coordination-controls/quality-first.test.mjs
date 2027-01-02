import { deepEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const base = new URL('../../docs/roadmap/phases/phase-2.7/uat-2/', import.meta.url);
const read = (name) => readFileSync(new URL(name, base), 'utf8');
const rows = (name) =>
  read('evidence/' + name + '.jsonl')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const allocations = JSON.parse(read('fixtures/quality-plan.json'));
const inspections = JSON.parse(read('fixtures/inspection-plan.json'));
const submissions = rows('quality-first');
const decisions = JSON.parse(read('evidence/owner-dispositions.json'));
const total = (a, field) => a.reduce((s, v) => s + v[field], 0);

// Independent key from the filenames. Resolve numeric revisions before exclusions.
function allocation({ data, labels }) {
  const latest = new Map();
  const records = data.split(' ');
  equal(new Set(records).size, records.length);
  for (const record of records) {
    const [id, ...fields] = record.split('-');
    ok(labels.includes(id[0]));
    const state = fields.pop();
    const revision = fields.length === 1 ? 1 : Number(fields.shift());
    ok(revision > 0 && Number.isSafeInteger(revision));
    const earlier = latest.get(id);
    if (earlier?.revision > revision) continue;
    const [demand, stock = 0, damaged = 0, inbound = 0] = fields.map(Number);
    const threshold = new Map([
      [1, 0],
      [2, 15],
      [4, 20],
    ]).get(fields.length);
    const score = demand - (stock - damaged + inbound);
    const selected = ['go', 'ready', 'open'].includes(state) && score >= threshold;
    latest.set(id, { revision, score: selected ? score : null });
  }
  const ids = [...latest.keys()].sort();
  const get = (id) => latest.get(id).score;
  const eligible = ids.filter((id) => get(id) !== null).sort((a, b) => get(b) - get(a));
  return (
    ids.map((id) => id + '=' + (get(id) ?? 'X')).join('|') +
    '#Öncelik ' +
    eligible.slice(0, 3).join(',')
  );
}

test('independent allocation keys and fault controls cover every frozen cell', () => {
  equal(new Set([...allocations.hashes, ...inspections.hashes]).size, 59);
  for (const [plan, controls] of [
    [allocations, rows('quality-controls')],
    [inspections, rows('inspection-controls')],
  ]) {
    for (const item of plan.cases) equal(allocation(item), item.expected);
    const checks = [];
    for (const [i, [, , width]] of plan.cells.entries()) {
      const readers = width + 1;
      const calls = readers * 2 + Number(width > 0);
      checks.push([i, null, true, readers, calls, null, true]);
      if (width) {
        checks.push([i, 'count', true, 1, 2, 'task-1', false]);
        checks.push([i, 'lane', true, readers, calls - 1, 'reports-checked', false]);
      }
      checks.push([i, 'final', true, readers, calls, 'task-' + (width ? width + 2 : 1), false]);
    }
    deepEqual(controls, checks);
  }
});

function checkLedger(r) {
  const started = new Map(),
    priced = new Set(),
    charges = [];
  let time = 0;
  for (const [ms, phase, node, ordinal, price] of r.events) {
    ok(time <= ms && ms <= r.ms);
    time = ms;
    if (phase === 'open') {
      equal(ordinal, started.size + 1);
      started.set(ordinal, node);
    } else if (phase === 'unknown') {
      deepEqual([node, ordinal, price], [null, null, null]);
    } else {
      equal(started.get(ordinal), node);
      ok(!priced.has(ordinal));
      if (phase === 'price') {
        ok(Number.isSafeInteger(price) && price >= 0);
        charges.push([node, price]);
        priced.add(ordinal);
      } else equal(phase, 'disposition');
    }
  }
  equal(started.size, r.openings);
  deepEqual(
    charges,
    r.calls.map(([id, , , price]) => [id, price]),
  );
  equal(total(r.calls, 3), r.total);
  equal(r.cap, 90000000);
  ok(r.total <= r.cap);
  for (const [field, stage] of [
    ['dispositions', 'disposition'],
    ['commitments', 'unknown'],
  ])
    equal(r[field], r.events.filter((e) => e[1] === stage).length);
  equal(r.settled, started.size === priced.size && r.commitments === 0);
}

function checkSubmission(plan, r) {
  const [model, index, width, mode] = plan.cells[r.i];
  deepEqual(
    [r.packet, r.model, r.name, r.width, r.mode],
    [plan.hashes[r.i], plan.models[model], plan.cases[index].name, width, mode],
  );
  checkLedger(r);
  const agents = width ? width + 2 : 1;
  const status = (id) => r.nodes.find((n) => n[0] === id);
  equal(r.proof, r.nodes.filter((n) => n[2] === 'list_directory').length);
  const tiers = Array.from({ length: agents }, (_, i) => {
    if (mode !== 'mixed') return mode;
    if (i === 0) return 'low';
    return i === agents - 1 ? 'max' : 'high';
  });
  equal(
    r.tiers,
    tiers.every((tier, i) => status('reader-' + (i + 1))?.[3] === tier),
  );
  equal(r.exact, status('result')?.[1] === 'completed');
  equal(r.pass, r.settled && r.tiers && r.exact && r.proof === width + 1);
  if (r.pass) ok(r.nodes.every((n) => n[1] === 'completed'));
  if (width && status('reports-checked')?.[1] !== 'completed') {
    ok(!r.events.some((e) => e[1] === 'open' && e[2] === 'reader-' + agents));
    equal(r.pass, false);
  }
}

test('each observed submission retains its exact packet, host evidence and local accounting', () => {
  equal(allocations.cells.length, 51);
  equal(new Set(submissions.map((r) => r.i)).size, submissions.length);
  for (const row of submissions) checkSubmission(allocations, row);
  const first = submissions.filter((r) => r.i < 27);
  equal(first.length, 27);
  deepEqual(
    [0, 2, 4].map((w) => first.filter((r) => r.width === w && r.pass).length),
    [9, 2, 1],
  );
  equal(
    first.filter((r) => r.nodes.some((n) => n[0] === 'task-1' && n[1] === 'failed')).length,
    15,
  );
});

test('closing a failed trial never turns an unknown price into a zero or a retry', () => {
  const byStudy = new Map([
    ['queue-review', rows('queue-review')],
    ['freight-delivery', rows('freight-delivery')],
    ['quality-first', submissions],
  ]);
  equal(new Set(decisions.map((d) => d.packet)).size, decisions.length);
  for (const d of decisions) {
    const matches = byStudy.get(d.study).filter((r) => r.packet === d.packet);
    equal(matches.length, 1);
    const [r] = matches;
    equal(r.settled, false);
    equal(d.disposition, 'closed-failed-no-replay');
    equal(d.providerAmountMicrocents, null);
    equal(d.knownMicrocents, r.total);
    equal(d.openings, r.openings ?? r.pending);
    equal(d.priced, Array.isArray(r.calls) ? r.calls.length : r.calls);
    equal(d.unresolvedCalls, d.openings - d.priced);
    equal(d.inclusiveCeilingMicrocents, r.cap);
    ok(r.cap >= r.total);
  }
});

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  return (
    (sorted.at(Math.floor(sorted.length / 2)) + sorted.at(Math.ceil(sorted.length / 2) - 1)) / 2
  );
}

test('queries remain fresh under external changes, including pending and absent names', () => {
  const readings = rows('registry-reads');
  equal(total(readings, 'get'), 115200);
  for (const [i, row] of readings.entries()) {
    equal(row.block, 1 + Math.floor(i / 2));
    equal(row.version, (i % 2) ^ ((row.block - 1) % 2));
    deepEqual(
      [row.get, row.present, row.absent, row.pending, row.mutations, row.cycles],
      [9600, 7680, 1920, 640, 7680, 20],
    );
  }
  deepEqual(
    [0, 1].map((v) => median(readings.filter((r) => r.version === v).map((r) => r.ms)).toFixed(2)),
    ['424.68', '35.33'],
  );
});

test('paired host timings represent all original positions and keep overlapping work distinct', () => {
  const timing = rows('registry-load');
  equal(timing.length, 72);
  equal(total(timing, 'calls'), 4196);
  equal(total(timing, 'reads'), 2745020);
  equal(total(timing, 'verified'), 2080);
  const reversals = [];
  for (let i = 0; i < 36; i++) {
    const pair = timing.filter((r) => r.idx === i);
    equal(pair.length, 2);
    const [a, b] = pair.toSorted((x, y) => x.version.localeCompare(y.version));
    equal(a.version, 'base');
    equal(b.version, 'candidate');
    if (b.ms >= a.ms) reversals.push(i);
    for (const key of ['size', 'host', 'res', 'delay', 'rep']) equal(a[key], b[key]);
    for (const r of pair) {
      equal(r.verified, r.size);
      equal(r.calls, 2 * r.size + Number(r.host === 'home'));
      equal(r.stages.length, r.size);
      equal(r.pauses.length, r.delay ? Math.floor(r.keys / 32) : 0);
      ok(r.readMs > 0 && r.readMs < r.ms);
      let sum = 0;
      for (const times of r.stages) {
        equal(times.length, 6);
        deepEqual(
          times,
          times.toSorted((x, y) => x - y),
        );
        ok(times[0] >= 0 && times.at(-1) <= r.ms);
        sum += times.at(-1) - times[0];
      }
      ok(sum <= r.res * r.ms);
      if (r.res === 4) ok(sum > 3 * r.ms);
    }
  }
  deepEqual(reversals, [1]);
  const groups = new Map();
  for (const r of timing) {
    const id = [r.size, r.host, r.res, r.delay, r.version].join('/');
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(r.ms);
  }
  equal(groups.size, 20);
  for (const [name, elapsed] of groups) equal(elapsed.length, name.startsWith('100/') ? 2 : 4);
  for (const [host, times] of [
    ['home', [16637, 8916.5]],
    ['cli', [17759, 8837]],
  ]) {
    deepEqual(
      ['base', 'candidate'].map((v) => median(groups.get('100/' + host + '/4/false/' + v))),
      times,
    );
  }
});

test('valid-looking omissions and decision errors fail at their first contract', () => {
  const controls = rows('inspection-faults');
  const expected = [];
  for (const [i, [, index, width]] of inspections.cells.entries()) {
    const readers = width + 1;
    const full = readers * 2 + 1;
    expected.push([i, null, true, readers, full, null, true]);
    const files = inspections.cases[index].data.split(' ');
    if (new Set(files.map((name) => name.split('-')[0])).size !== files.length)
      expected.push([i, 'collapsed', true, 1, 2, 'task-1', false]);
    expected.push([i, 'prefixed', true, 1, 2, 'task-1', false]);
    for (const wrong of ['dual', 'plausible', 'omission', 'duplicate'])
      expected.push([i, wrong, true, readers, full - 1, 'reports-checked', false]);
    for (const wrong of ['missing', 'tie', 'heading', 'extra'])
      expected.push([i, wrong, true, readers, full, 'task-' + (width + 2), false]);
  }
  deepEqual(controls, expected);
});

test('the first 32 submissions reconcile individually, including both Pro interruptions', () => {
  const block = submissions.filter((r) => r.i < 32);
  deepEqual(
    block.map((r) => r.i),
    Array.from({ length: 32 }, (_, i) => i),
  );
  equal(block.filter((r) => r.pass).length, 13);
  equal(total(block, 'openings'), 83);
  equal(total(block, 'total'), 5941837);
  equal(
    total(
      block.filter((r) => r.settled),
      'total',
    ),
    5797785,
  );
  equal(total(block, 'proof'), 38);
  equal(
    block.filter((r) => r.nodes.some((n) => n[0] === 'task-1' && n[1] === 'failed')).length,
    17,
  );
  deepEqual(
    block.filter((r) => !r.settled).map((r) => r.i),
    [30, 31],
  );
  for (const r of block.slice(30)) {
    equal(r.calls.length, 1);
    equal(r.openings, 2);
    equal(r.commitments, 1);
    equal(r.dispositions, 2);
    const start = r.events.find((e) => e[1] === 'open' && e[3] === 2);
    const end = r.events.find((e) => e[1] === 'disposition');
    equal(end[3], 2);
    ok(end[0] - start[0] >= 120000);
    ok(r.nodes.some((n) => n[0] === 'reader-1' && n[4] === 'provider_unavailable'));
  }
});

function verifyNative(name) {
  const runs = rows(name);
  equal(runs.length, 12);
  const expected = [
    ['home', 20],
    ['cli', 20],
    ['home', 100],
  ];
  for (const [offset, r] of runs.entries()) {
    equal(r.idx, Math.floor(offset / 2));
    deepEqual([r.host, r.size], expected[r.idx % 3]);
    equal(r.rep, Math.floor(r.idx / 3));
    equal(r.version, r.idx % 2 === offset % 2 ? 'base' : 'candidate');
    equal(r.res, 4);
    equal(r.verified, r.size);
    equal(r.hits, r.keys);
    equal(r.calls, 2 * r.size + Number(r.host === 'home'));
    equal(r.stages.length, r.verified);
    equal(r.waitsMs, 0);
    ok(r.keyMs > 0 && r.readMs > 0 && r.keyMs + r.readMs < r.ms);
  }
  return runs;
}

test('native query preparation comparisons retain both orders and the slower pair', () => {
  const runs = verifyNative('native-registry');
  const first = runs.filter((r) => r.version === 'base');
  const second = runs.filter((r) => r.version === 'candidate');
  deepEqual(
    first.filter((r, i) => r.ms < second[i].ms).map((r) => r.idx),
    [3],
  );
  ok(first.every((r, i) => r.readMs > second[i].readMs));
  const hundred = second.filter((r) => r.size === 100);
  equal(((total(hundred, 'keyMs') * 100) / total(hundred, 'ms')).toFixed(2), '68.09');
});

test('the live stop is not a zero price, owner decision or later submission', () => {
  const held = JSON.parse(read('evidence/quality-hold.json'));
  equal(held.disposition, 'held-awaiting-receipt-or-owner');
  equal(held.replayAllowed, false);
  equal(held.providerAmountMicrocents, null);
  const interrupted = submissions.at(-1);
  equal(interrupted.i, 31);
  equal(held.packet, interrupted.packet);
  equal(held.inclusiveCeilingMicrocents, interrupted.cap);
  equal(held.knownMicrocents, interrupted.total);
  equal(held.openings - held.priced, held.unresolvedCalls);
  equal(held.unresolvedCalls, 1);
  equal(allocations.cells.length - submissions.length, 19);
  ok(!decisions.some((d) => d.packet === held.packet));
  ok(decisions.some((d) => d.packet === submissions[30].packet));
});

test('the account boundary reduces database reads independent of time reversals', () => {
  const runs = verifyNative('native-authorization');
  const before = runs.filter((r) => r.version === 'base');
  const after = runs.filter((r) => r.version === 'candidate');
  for (const r of after) {
    const reference = before.find((x) => x.idx === r.idx);
    ok(r.reads < reference.reads && r.readMs < reference.readMs);
  }
  deepEqual(
    before.filter((r, i) => r.ms < after[i].ms).map((r) => r.idx),
    [2, 4],
  );
  const hundred = after.filter((r) => r.size === 100);
  equal(((total(hundred, 'keyMs') * 100) / total(hundred, 'ms')).toFixed(2), '64.59');
  for (const r of hundred) deepEqual([r.keys, r.reads], [26238, 70768]);
  const traced = JSON.parse(read('evidence/native-callers.json'));
  deepEqual(
    traced.map((r) => [r.host, r.lookups]),
    [
      ['home', 5259],
      ['cli', 5262],
    ],
  );
  for (const { positions, lookups, host, ...counts } of traced) {
    ok(host);
    equal(counts.stream, 2 * positions);
    equal(
      Object.values(counts).reduce((a, b) => a + b, 0),
      lookups,
    );
  }
});

function residency(r) {
  const transitions = [];
  let occupied = 0;
  for (const times of r.stages) {
    equal(times.length, 6);
    deepEqual(
      times,
      times.toSorted((x, y) => x - y),
    );
    ok(times.every((t) => Number.isSafeInteger(t) && t >= 0 && t <= r.ms));
    const start = times[0];
    const end = times.at(-1);
    ok(start < end);
    transitions.push([start, 1], [end, -1]);
    occupied += end - start;
  }
  // Half-open intervals, so a release can make room for a simultaneous claim.
  transitions.sort(([t, a], [u, b]) => t - u || a - b);
  let active = 0;
  let peak = 0;
  for (const [, change] of transitions) {
    active += change;
    ok(active >= 0 && active <= r.res);
    peak = Math.max(peak, active);
  }
  equal(active, 0);
  equal(peak, r.res);
  return occupied / r.ms;
}

test('native scale keeps each 200-position run, including the slow host observations', () => {
  const data = rows('native-scale');
  equal(data.length, 8);
  equal(total(data, 'verified'), 1600);
  equal(total(data, 'calls'), 3204);
  for (const [idx, r] of data.entries()) {
    equal(r.idx, idx);
    equal(r.rep, Math.floor(idx / 2));
    equal(r.host, ['home', 'cli', 'cli', 'home'][idx % 4]);
    equal(r.suiteActive, idx < 4);
    deepEqual(r.ledger, { unverified: false, pendingInvocations: 0, unknownCalls: 0 });
    equal(r.markerCleared, true);
    deepEqual(r.httpStatusCounts, []);
    deepEqual([r.res, r.size, r.verified, r.stages.length], [4, 200, 200, 200]);
    deepEqual([r.version, r.waitsMs, r.delay, r.pauses], ['candidate', 0, false, []]);
    equal(r.hits, r.keys);
    equal(r.calls, 400 + Number(r.host === 'home'));
    ok(r.reads > r.keys && r.keys > r.calls);
    ok(r.keyMs > 0 && r.readMs > 0 && r.keyMs + r.readMs < r.ms);
    ok(r.lag.ms95 > 0 && r.lag.ms95 <= r.lag.ms99 && r.lag.ms99 <= r.lag.msMax);
    ok(residency(r) > 3);
  }
  const concurrent = data.slice(0, 4);
  ok(concurrent.every((r) => r.ms > 60000));
  const after = data.slice(4);
  ok(after.every((r) => r.ms < 60000));
  for (const [host, share] of [
    ['home', '66.22'],
    ['cli', '67.25'],
  ]) {
    const group = after.filter((r) => r.host === host);
    equal(((total(group, 'keyMs') * 100) / total(group, 'ms')).toFixed(2), share);
  }
  const [first, a, b, last] = concurrent;
  equal(a.keys, b.keys);
  equal(b.ms - a.ms, 119);
  equal(last.ms - first.ms, 29567);
  equal((((last.keyMs - first.keyMs) * 100) / (last.ms - first.ms)).toFixed(2), '76.71');
});
