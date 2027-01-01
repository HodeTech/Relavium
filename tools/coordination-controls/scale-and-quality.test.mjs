import { deepEqual, equal, ok, throws } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { diagnosisPanel } from './diagnostic-panels.mjs';
import { lineWork } from './line-work.mjs';
import { challenge, compare, rationale } from './receipt-audit.mjs';

const data = new URL('../../docs/roadmap/phases/phase-2.7/uat-2/evidence/', import.meta.url);
const rows = (name) =>
  readFileSync(new URL(name + '.jsonl', data), 'utf8')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const total = (records, key) => records.reduce((n, r) => n + r[key], 0);
const tally = (records, key) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(records, key)).map(([k, group]) => [k, group.length]),
  );
const before = '426b43b88',
  optimized = 'fdb236a48',
  guided = '37bf7c978';
const flash = 'deepseek-flash',
  pro = 'deepseek-v4-pro',
  sonnet = 'claude-sonnet-5-5';
const ids = Array.from({ length: 12 }, (_, i) => 'N' + String(i + 1).padStart(2, '0'));
const pair = ['cli', 'home'];
const efforts = ['off', 'high'];

test('paired installed controls cover all cells and keep native account costs separate', () => {
  const timings = rows('scale-timings');
  const expected = new Set();
  for (const source of [optimized, guided])
    for (const size of [6, 20, 100, 200])
      for (const home of [false, true])
        for (const repair of [false, true]) expected.add([source, size, home, repair, 1].join());
  for (const [size, repair] of [
    [20, true],
    [200, false],
  ]) {
    expected.add([optimized, size, false, repair, 2].join());
    for (const run of [1, 2]) expected.add([before, size, false, repair, run].join());
  }
  for (const { source, size, home, repair, run, elapsed } of timings) {
    ok(expected.delete([source, size, home, repair, run].join()));
    if (size === 6) equal(elapsed, undefined);
    else ok(elapsed > 0 && elapsed < 60000);
  }
  equal(expected.size, 0);
  const native = rows('scale-native');
  const probes = new Set();
  for (const source of [before, optimized])
    for (const group of ['20,home', '20,cli', '100,home']) probes.add([source, group].join());
  for (const row of native) {
    ok(probes.delete([row.source, row.size, row.host].join()));
    equal(row.selectors, row.size * 3);
    ok(
      row.store > 0 &&
        row.spent > 0 &&
        row.spent < row.ms &&
        row.samples > 0 &&
        row.longest >= row.p95,
    );
  }
  equal(probes.size, 0);
});

test('live four-position recovery retains the first failures and all charges on each surface', () => {
  const jobs = rows('scale-repair');
  deepEqual(
    jobs.map((r) => r.host),
    pair,
  );
  for (const r of jobs) {
    equal(r.settled, true);
    equal(r.held, 0);
    equal(r.unknown, 0);
    equal(r.scripted, Number(r.host === 'home'));
    equal(r.calls - r.scripted, r.actual);
    equal(r.actual, 402);
    equal(r.covered, 201);
    deepEqual(r.limits, { 10000: 201 });
    for (const [v, repaired] of [
      [r.first, false],
      [r.last, true],
    ]) {
      equal(v.unknown, false);
      equal(v.storageFailed, false);
      equal(v.attempts, repaired ? 201 : 197);
      equal(v.visible, v.attempts);
      equal(v.requests, v.attempts * 2);
      equal(v.reads, v.attempts * 5 - 4);
      equal(v.verified, repaired ? 197 : 193);
      equal(v.observations, v.verified * 5);
      equal(v.complete, repaired);
      equal(v.canRepair, !repaired);
      deepEqual(
        v.bad,
        ['s0w', 's1b', 's2y', 's3d'].map((id) => [id, 'missing', 5, 2, null]),
      );
    }
    ok(r.first.cost < r.last.cost);
    equal(r.last.cost, r.cost - 450 * r.scripted);
  }
  equal(total(jobs, 'cost') - 450, 4348549);
});

function price(row) {
  const [input, output, cap] = {
    [flash]: [15, 60, 2500000],
    [pro]: [66, 198, 6000000],
    [sonnet]: [200, 1000, 16000000],
  }[row.model];
  equal(row.tokens.length, row.calls);
  let subtotal = 0;
  for (const [i, o] of row.tokens) {
    ok(Number.isSafeInteger(i) && i >= 0 && Number.isSafeInteger(o) && o >= 0 && o <= row.cap);
    subtotal += input * i + output * o;
  }
  ok(Number.isSafeInteger(row.cost) && row.cost >= subtotal && row.cost <= row.calls * cap);
  if (row.model === sonnet) equal(row.cost, subtotal);
}

test('score every diagnosis against the submitted packet and cited file', () => {
  const records = rows('diagnostic-panels');
  const expected = new Set();
  for (const id of ids) {
    for (const size of [1, 4]) {
      for (const effort of ['off', 'low', 'high', 'max'])
        expected.add([id, flash, effort, false, size].join());
      expected.add([id, flash, 'low', true, size].join());
      for (const explicit of [true, false])
        expected.add([id, sonnet, 'high', explicit, size].join());
    }
    if (['N01', 'N03', 'N06'].includes(id))
      for (const size of [2, 6, 20]) expected.add([id, flash, 'off', false, size].join());
  }
  for (const row of records) {
    const { id, model, effort, explicit, size, complete, correct, grounded, unanimous } = row;
    ok(expected.delete([id, model, effort, explicit, size].join()));
    const panel = diagnosisPanel(id, size, explicit);
    equal(digest(panel.packets), row.packet);
    equal(row.calls, size);
    equal(row.completed, true);
    deepEqual(panel.grade(row.votes), { complete, correct, grounded, unanimous });
    price(row);
  }
  equal(expected.size, 0);
  equal(total(records, 'calls'), 504);
  const solo = diagnosisPanel('N01', 1);
  const { votes } = records.find((r) => r.id === 'N01' && r.size === 1 && r.unanimous);
  for (const change of [
    { file: '__proto__' },
    { quote: 'short' },
    { quote: 'absent text' },
    { extra: true },
    { diagnosis: 'unknown' },
  ])
    equal(solo.grade({ ...votes, ...change }).unanimous, false);
  equal(diagnosisPanel('N01', 2).grade([votes]).complete, false);
  throws(() => diagnosisPanel('N13', 1));
});

test('retain missing grades, wrong binary votes and wrong causes separately', () => {
  const items = challenge();
  const grades = rows('scale-ballots');
  const blocks = Object.groupBy(grades, (r) => [r.model, r.effort, r.cap].join());
  const groups = [
    [sonnet, 'high', 3072, 32, 0, 0, 0, 12],
    [pro, 'high', 3072, 11, 21, 0, 0, 8],
    [pro, 'off', 3072, 26, 0, 4, 2, 3],
    [pro, 'low', 3072, 21, 11, 0, 0, 11],
    [pro, 'high', 8192, 6, 2, 0, 0, 2],
  ];
  equal(Object.keys(blocks).length, groups.length);
  for (const [model, effort, cap, match, missing, positive, negative, exact] of groups) {
    const group = blocks[[model, effort, cap].join()];
    const ids = cap === 8192 ? [0, 2, 9, 12, 14, 19, 21, 30] : items.map((_, i) => i);
    deepEqual(
      group.map((r) => r.id).sort((a, b) => a - b),
      ids,
    );
    equal(new Set(group.map((r) => r.order)).size, ids.length);
    for (const row of group) {
      ok(Number.isInteger(row.order) && row.order >= 0 && row.order < 32);
      price(row);
      equal(row.calls, 1);
      equal(row.completed, row.output !== null);
      equal(row.code, row.completed ? undefined : 'validation');
      equal(compare(items[row.id].record).verified, items[row.id].expected);
    }
    const outcomes = tally(group, (r) => compare(items[r.id].record, r.output).assessments[0]);
    deepEqual(
      ['matches', 'missing', 'false acceptance', 'false rejection'].map((k) => outcomes[k] ?? 0),
      [match, missing, positive, negative],
    );
    equal(tally(group, (r) => rationale(items[r.id].label, r.output)).exact, exact);
  }
  equal(total(grades, 'cost'), 59138973);
  const claude = [...grades, ...rows('diagnostic-panels')].filter((r) => r.model === sonnet);
  equal(total(claude, 'cost'), 55223200);
  equal(total(claude, 'calls'), 152);
});

test('source-checked workflow rejects reordered, missing, invented and duplicate rows', () => {
  const fixture = JSON.parse(readFileSync(new URL('../fixtures/line-work.json', data), 'utf8'));
  equal(digest(fixture), '1a76dfd054ca768045575a4a2ff69945daf3b3d0453de40538f646043b3e9e20');
  const jobs = rows('scale-workflow');
  equal(jobs.length, 12);
  const keys = new Set();
  for (const job of jobs) {
    const { id, size, effort, rows: output } = job;
    ok(efforts.includes(effort));
    equal(job.model, flash);
    equal(job.calls, size);
    keys.add([id, size, effort].join());
    price(job);
    const spec = lineWork(id, size);
    equal(
      spec.expected,
      id === 'S2'
        ? 'd03:+2,d08:+3,d11:-1,d20:-1|net:+3'
        : 't16,t12|next:t08|out:t01,t02,t06|hold:t03,t05,t07',
    );
    equal(digest(spec.packets), job.packet);
    equal(digest(output), job.output);
    equal(job.matches, true);
    equal(spec.reduce(output), spec.expected);
    equal(spec.reduce(null), null);
    const altered = globalThis.structuredClone(output);
    const first = (size === 1 ? altered : altered[0]).rows;
    first[0].id = 'invented';
    equal(spec.reduce(altered), null);
    if (size > 1) {
      equal(spec.reduce(output.slice(1)), null);
      equal(spec.reduce([...output].reverse()), null);
      equal(spec.reduce([output[1], ...output.slice(1)]), null);
    }
  }
  equal(keys.size, 12);
  equal(total(jobs, 'cost'), 708579);
});

function grid() {
  const keys = new Set();
  function add(block, source, tasks, teams) {
    for (const task of tasks)
      for (const host of pair)
        for (const effort of efforts)
          for (const team of teams)
            keys.add([block, source, [task, host, effort, team].join('-')].join());
  }
  add('linked', optimized, ['S1', 'S2', 'C1', 'C2'], [0, 2, 4]);
  add(
    'transfer',
    optimized,
    Array.from({ length: 8 }, (_, i) => 'X0' + (i + 1)),
    [0, 2, 20, 'free'],
  );
  for (const source of [optimized, guided]) add('room', source, ['X01'], [0, 2, 20]);
  add('line', guided, ['S2', 'C2'], [0, 2, 20]);
  return keys;
}

test('keep every chat outcome, billing gap and observed child count in the original denominator', () => {
  const jobs = rows('scale-chat');
  const keys = grid();
  for (const r of jobs) {
    ok(keys.delete([r.block, r.source, r.tag].join()));
    ok([0, 1].includes(r.unknown));
    equal(r.calls + r.unknown, r.requests);
    for (const amount of [r.children, r.childCalls, r.calls, r.cost, r.peak, r.length])
      ok(Number.isSafeInteger(amount) && amount >= 0);
    ok(r.children <= r.childCalls && r.children <= (r.tools.delegate_task ?? 0));
    if (r.children === 0) equal(r.childCalls, 0);
    ok(r.childCalls < r.calls);
    ok(r.peak >= 1 && r.peak <= 4);
    ok(r.cost > 0 && r.cost <= (r.block === 'linked' ? 5000000 : 180000000));
    equal(r.held, r.unknown ? 180000000 : 0);
    ok(r.childCalls <= r.calls);
    ok([r.input, r.output].every((hash) => /^[0-9a-f]{64}$/u.test(hash)));
    const [id] = r.tag.split('-');
    if (r.block === 'line') equal(r.exact, digest(lineWork(id, 1).expected) === r.output);
    if (r.block === 'room' || r.block === 'line') {
      equal(r.batches.length, r.requests);
      equal(
        r.batches.reduce((n, x) => n + x, 0),
        Object.values(r.tools).reduce((n, x) => n + x, 0),
      );
      equal(
        r.launches.reduce((n, x) => n + x, 0),
        r.tools.delegate_task ?? 0,
      );
      if (r.batches.some((n) => n > 16)) {
        equal(r.children, 0);
        equal(r.length, 0);
      }
    }
  }
  equal(keys.size, 0);
  deepEqual(
    jobs
      .filter((r) => r.unknown)
      .map((r) => r.tag)
      .sort(),
    ['X02-cli-off-0', 'X03-cli-off-free'],
  );
  equal(total(jobs, 'unknown'), 2);
  equal(total(jobs, 'held'), 360000000);
  const deviations = jobs
    .filter((r) => r.children !== Number(r.tag.split('-').at(-1).replace('free', '0')))
    .map((r) => [r.block, r.source, r.tag, r.children]);
  deepEqual(deviations, [
    ['linked', optimized, 'C1-cli-off-4', 5],
    ['linked', optimized, 'C1-home-off-4', 5],
    ['transfer', optimized, 'X03-cli-off-2', 0],
    ['transfer', optimized, 'X01-home-off-20', 0],
    ['transfer', optimized, 'X02-cli-off-20', 0],
    ['transfer', optimized, 'X03-cli-off-20', 0],
    ['transfer', optimized, 'X03-home-off-20', 0],
    ['transfer', optimized, 'X04-cli-off-20', 21],
    ['transfer', optimized, 'X04-home-off-20', 0],
    ['transfer', optimized, 'X05-cli-off-20', 17],
    ['transfer', optimized, 'X05-home-off-20', 0],
    ['transfer', optimized, 'X06-cli-off-20', 19],
    ['transfer', optimized, 'X07-cli-off-20', 0],
    ['transfer', optimized, 'X07-home-off-20', 0],
    ['transfer', optimized, 'X08-cli-off-20', 21],
    ['room', optimized, 'X01-cli-off-20', 0],
    ['room', guided, 'X01-cli-off-20', 0],
    ['line', guided, 'S2-cli-off-20', 10],
  ]);
  const transfer = jobs.filter((r) => r.block === 'transfer');
  equal(transfer.length, 128);
  deepEqual(
    tally(
      transfer.filter((r) => r.tag.endsWith('-20')),
      (r) => r.children,
    ),
    { 0: 8, 17: 1, 19: 1, 20: 20, 21: 2 },
  );
  const rooms = jobs.filter((r) => r.block === 'room');
  for (const r of rooms.filter((r) => r.source === guided))
    equal(r.input, rooms.find((v) => v.source === optimized && v.tag === r.tag).input);
});

test('reconcile independent study totals separately from holds', () => {
  const jobs = rows('scale-chat');
  const lines = jobs.filter((r) => r.block === 'line');
  for (const [block, cost, calls, answers] of [
    ['linked', 26810994, 410, 47],
    ['transfer', 109029269, 1743, 120],
    ['room', 8278595, 194, 22],
    ['line', 18515956, 448, 24],
  ]) {
    const group = jobs.filter((r) => r.block === block);
    equal(total(group, 'cost'), cost);
    equal(total(group, 'calls'), calls);
    equal(group.filter((r) => r.length > 0).length, answers);
  }
  for (const effort of efforts) {
    const chosen = (r) => r.tag.includes('-' + effort + '-');
    equal(lines.filter((r) => chosen(r) && r.exact).length, effort === 'high' ? 12 : 6);
    equal(
      jobs.filter(
        (r) => r.block === 'transfer' && chosen(r) && r.tag.endsWith('-20') && r.children === 20,
      ).length,
      effort === 'high' ? 16 : 4,
    );
  }
  const charged = [
    ...jobs,
    ...rows('scale-workflow'),
    ...rows('scale-ballots'),
    ...rows('diagnostic-panels'),
    ...rows('scale-repair'),
  ];
  equal(charged.length, 551);
  equal(total(charged, 'calls') - 1, 4331);
  equal(total(charged, 'cost') - 450, 274097525);
  equal(total(jobs, 'children'), 940);
});
