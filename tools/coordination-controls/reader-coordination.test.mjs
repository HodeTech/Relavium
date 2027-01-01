import { deepEqual, equal, notEqual, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const data = new URL('../../docs/roadmap/phases/phase-2.7/uat-2/', import.meta.url);
const read = (name) => readFileSync(new URL(name, data), 'utf8');
const rows = (name) =>
  read('evidence/' + name + '.jsonl')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
const sum = (values) => values.reduce((total, value) => total + value, 0);
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('each trace reconciles the account reads, including the incomplete stress run', () => {
  const runs = rows('reader-access');
  equal(runs.length, 45);
  const traced = runs.filter((r) => r.sources);
  equal(traced.length, 8);
  for (const r of traced) {
    const { root } = r.sources;
    deepEqual(r.sources, {
      root,
      catalog: root,
      recipient: root,
      retained: 3 * r.attempted,
      dispatch: r.requests,
      setup: r.attempted,
    });
    equal(sum(Object.values(r.sources)), r.gets);
  }
  const wrapped = traced.find((r) => r.store === 'os' && r.reader === 'wrapped');
  equal(wrapped.gets, 34701);
  equal(wrapped.sources.root, 11367);
  for (const r of runs) {
    equal(r.selectors, 3 * r.attempted);
    ok(r.loadRange[0] >= 0 && r.loadRange[1] >= r.loadRange[0]);
    ok(r.samples > 0 && r.longest >= r.p95 && r.p95 > 0);
    ok(r.inside < r.ms && r.inside >= 0);
    equal(r.inside === 0, r.store === 'stub');
    if (!r.passCheck) {
      equal(r.ledgerCalls, null);
      continue;
    }
    equal(r.attempted, r.size);
    equal(r.verified, r.size);
    equal(r.requests, 2 * r.size);
    equal(r.ledgerCalls, r.requests + Number(r.host === 'home'));
  }
  deepEqual(
    runs.filter((r) => !r.passCheck).map((r) => [r.change, r.attempted, r.verified, r.requests]),
    [['interim', 90, 72, 160]],
  );
});

test('reverse-order controls compare matching readers without stack capture', () => {
  const runs = rows('reader-access');
  for (const series of ['b', 'c', 'e', 'f']) {
    const block = runs.filter((r) => r.series === series);
    deepEqual(block.map((r) => r.order).sort(), [1, 2, 3, 4, 5, 6]);
    const first = ['b', 'f'].includes(series) ? 'candidate' : 'baseline';
    for (const r of block) equal(r.order <= 3, r.change === first);
    for (const [host, size] of [
      ['cli', 20],
      ['home', 20],
      ['home', 100],
    ]) {
      const pair = runs.filter((r) => r.series === series && r.host === host && r.size === size);
      equal(pair.length, 2);
      ok(pair.every((r) => r.passCheck && r.reader === 'exact' && r.store === 'os' && !r.sources));
      const baseline = pair.find((r) => r.change === 'baseline');
      const candidate = pair.find((r) => r.change === 'candidate');
      ok(candidate.gets < baseline.gets && candidate.longest < baseline.longest);
      if (
        (series === 'b' && host === 'home' && size === 20) ||
        (['e', 'f'].includes(series) && host === 'cli')
      )
        ok(candidate.ms > baseline.ms * 1.25);
    }
  }
  const large = runs.filter((r) => r.size === 200);
  deepEqual(large.map((r) => [r.store, r.host]).sort(), [
    ['os', 'cli'],
    ['os', 'home'],
    ['stub', 'cli'],
    ['stub', 'home'],
  ]);
  const absent = rows('absent-account');
  for (const mode of ['sync', 'async', 'four']) {
    const sample = absent.filter((r) => r.mode === mode);
    equal(sample.length, 3);
    ok(sample.every((r) => r.count === 480 && r.ms > 0 && r.timerMs >= 0));
  }
});

test('measure both yield sites with a controlled standalone store in both orders', () => {
  const runs = rows('reader-delay');
  equal(runs.length, 16);
  for (const [i, r] of runs.entries()) {
    equal(r.order, i + 1);
    equal(r.block, Math.floor(i / 4) + 1);
    equal(r.change === 'baseline', (r.block + i) % 2 === 1);
    equal(r.delayMs, i % 4 < 2 === r.block <= 2 ? 0.7 : 0);
    equal(r.attempted, 20);
    equal(r.verified, r.attempted);
    equal(r.requests, 40);
    equal(r.ledgerCalls, r.requests);
    ok(r.gets > 0 && r.inside < r.ms && r.longest > 0);
    equal(r.inside === 0, r.delayMs === 0);
    for (const [site, expected] of [
      ['member', 80],
      ['send', 40],
    ]) {
      const [count, middle, longest] = r[site];
      equal(count, r.change === 'candidate' ? expected : 0);
      ok(longest >= middle && middle >= 0);
    }
  }
  for (let i = 0; i < runs.length; i += 2) {
    const pair = runs.slice(i, i + 2);
    const baseline = pair.find((r) => r.change === 'baseline');
    const candidate = pair.find((r) => r.change === 'candidate');
    ok(candidate.gets < baseline.gets);
  }
});

// Score only from immutable case inputs. Provider completion, number of calls
// and even agreement between workers are insufficient to establish correctness.
function rank(files) {
  const shipments = files.map((name) => {
    const match = /^([A-D][1-3])-(\d+)-(\d+)-(\d+)-(OK|HOLD)\.lot$/u.exec(name);
    ok(match);
    const [, id, revision, gross, damage, status] = match;
    return { id, revision: Number(revision), net: Number(gross) - Number(damage), status };
  });
  const latest = Object.values(Object.groupBy(shipments, (entry) => entry.id)).map((versions) => {
    equal(new Set(versions.map((r) => r.revision)).size, versions.length);
    return versions.sort((a, b) => b.revision - a.revision)[0];
  });
  return latest
    .filter((r) => r.status === 'OK' && r.net >= 50)
    .sort((a, b) => b.net - a.net || (a.id < b.id ? -1 : 1))
    .slice(0, 4)
    .map((r) => [r.id, r.net].join('='))
    .join('|');
}

test('apply exclusions before ranking, keep threshold equality, tie-break before trimming', () => {
  equal(
    rank([
      'A1-1-99-0-OK.lot',
      'A1-2-99-0-HOLD.lot',
      'C2-1-51-1-OK.lot',
      'B1-1-56-6-OK.lot',
      'A2-1-49-0-OK.lot',
    ]),
    'B1=50|C2=50',
  );
  const files = ['C2', 'B1', 'D2', 'A2', 'C3'].map((id) => id + '-1-60-0-OK.lot');
  equal(rank(files), 'A2=60|B1=60|C2=60|C3=60');
});

function checkReceipts(r) {
  const completed = r.status === 'completed';
  equal(r.outputs, completed);
  equal(r.model, 'deepseek-flash');
  const held = r.group === 'totals' && r.width === 4 && r.effort === 'off';
  equal(r.settled, !held);
  equal(r.pending, r.calls + Number(held)); // Opening notifications, counted before settlement.
  equal(r.commitments, Number(held));
  equal(r.dispositions, held ? 2 : 0);
  equal(r.usage.length, r.calls);
  equal(sum(r.usage.map((entry) => entry[3])), r.total);
  equal(r.cap, 90000000);
  ok(r.total > 0 && r.total <= r.cap && r.ms > 0);
  const n = r.width + 2;
  const states = new Map(r.states);
  // The interrupted graph has no events for synthesis or the result.
  equal(states.size, 2 * n + 2 - (held ? 3 : 0));
  equal(states.size, r.states.length);
  equal(states.get('start'), 'completed');
  equal(states.get('result'), held ? undefined : completed ? 'completed' : 'skipped');
  equal(r.summary.length, n);
  const costRows = Object.groupBy(r.usage, ([id]) => id);
  equal(Object.keys(costRows).length, n - Number(held));
  if (held) {
    equal(r.status, 'failed');
    equal(r.calls, 6);
    equal(r.total, 141020);
    equal(r.ranking, null);
    deepEqual(
      r.summary.find(([id]) => id === 'reader-6'),
      ['reader-6', 'not-started', null, null, null, false],
    );
    deepEqual(
      r.summary.find(([id]) => id === 'reader-3'),
      ['reader-3', 'cancelled', null, null, 'cancelled', true],
    );
    equal(costRows['reader-3'].length, 1);
  }
  for (let i = 1; i <= n; i++) {
    const reader = 'reader-' + i;
    const item = r.summary.find(([id]) => id === reader);
    const [, status, stop, tier, error, tool] = item;
    if (held && i === 6) continue;
    const cancelled = held && i === 3;
    equal(states.get(reader), cancelled ? 'failed' : status);
    equal(states.get('task-' + i), status === 'completed' ? 'completed' : 'skipped');
    equal(stop, cancelled ? null : 'stop');
    equal(tier, cancelled ? null : r.effort === 'mixed' ? (i === n ? 'high' : 'off') : r.effort);
    equal(error, cancelled ? 'cancelled' : status === 'completed' ? null : 'validation');
    if (r.group === 'first') equal(tool, undefined);
    else if (i === n) equal(tool, false);
    else equal(typeof tool, 'boolean');
    if (tool && !cancelled) ok(costRows[reader].length >= 2);
    for (const [, input, output, charge] of costRows[reader]) {
      ok([input, output, charge].every((x) => Number.isSafeInteger(x) && x >= 0));
      // The input count can exclude cache reads. Retain the reported total.
      ok(charge >= input * 15 + output * 60);
    }
  }
}

test('score each first submission and its receipt separately in every fixed team', () => {
  const fixture = JSON.parse(read('fixtures/freight.json'));
  const records = rows('freight-delivery');
  const seen = new Set();
  const packets = new Set();
  const expectations = new Map([
    ['first', 'B2=67|D3=67|C2=61|C3=61'],
    ['paired', 'A3=70|B1=70|B2=67|D2=67'],
    ['transfer', 'C3=73|B2=67|D3=67|D2=62'],
  ]);
  for (const [key, expected] of expectations) {
    equal(fixture.files[key].length, 16);
    equal(rank(fixture.files[key]), expected);
  }
  for (const r of records) {
    const key = [r.group, r.width, r.effort].join();
    ok(!seen.has(key) && !packets.has(r.packet));
    seen.add(key);
    packets.add(r.packet);
    const transfer = ['manifest', 'totals'].includes(r.group);
    const scope = transfer ? 'transfer' : r.group === 'first' ? 'first' : 'paired';
    const names = fixture.files[scope];
    const inputs = { ...fixture.inputs[r.width] };
    if (r.group === 'totals') inputs.assignment_1 = fixture.totals;
    equal(r.source, digest({ names, inputs }));
    ok([r.packet, r.graph].every((x) => /^[a-f0-9]{64}$/u.test(x)));
    if (transfer && r.effort === 'mixed' && r.width === 2) {
      equal(r.status, 'withheld');
      equal(r.calls, undefined);
      equal(r.total, undefined);
      continue;
    }
    checkReceipts(r);
    if (r.ranking !== null) {
      ok(r.outputs);
      ok(/^[A-D][1-3]=[0-9]{1,3}(?:\|[A-D][1-3]=[0-9]{1,3}){3}$/u.test(r.ranking));
    }
    equal(r.exact, r.ranking === rank(names));
  }
  for (const width of [1, 2, 4]) {
    const get = (group, effort) =>
      records.find((r) => r.group === group && r.width === width && r.effort === effort);
    for (const effort of ['off', 'high', 'max']) {
      const before = get('before', effort),
        after = get('after', effort);
      equal(get('first', effort).graph, before.graph);
      equal(before.source, after.source);
      notEqual(before.graph, after.graph);
    }
    equal(get('manifest', 'off').graph, get('after', 'off').graph);
    for (const effort of ['off', 'mixed']) {
      const manifest = get('manifest', effort),
        totals = get('totals', effort);
      equal(manifest.graph, totals.graph);
      notEqual(manifest.source, totals.source);
    }
  }
  equal(seen.size, 39);
  const byCohort = Object.groupBy(records, (r) => r.group);
  for (const [group, counts] of Object.entries({
    first: [9, 9, 7, null, null],
    before: [9, 9, 7, 27, 8],
    after: [9, 9, 8, 27, 7],
    manifest: [5, 4, 2, 10, 1],
    totals: [5, 3, 1, 11, 2],
  })) {
    const runs = byCohort[group].filter((r) => r.status !== 'withheld');
    const markers = runs.map((r) => r.summary.filter((row) => row[5]).length);
    deepEqual(
      [
        runs.length,
        runs.filter((r) => r.outputs).length,
        runs.filter((r) => r.exact).length,
        group === 'first' ? null : sum(markers),
        group === 'first' ? null : runs.filter((r, i) => markers[i] === r.width + 1).length,
      ],
      counts,
    );
  }
  const submitted = records.filter((r) => r.status !== 'withheld');
  equal(submitted.length, 37);
  equal(submitted.filter((r) => r.exact).length, 25);
  equal(submitted.filter((r) => r.outputs).length, 34);
  equal(sum(submitted.map((r) => r.calls)), 264);
  equal(sum(submitted.map((r) => r.total)), 11965710);
  equal(sum(submitted.filter((r) => r.settled).map((r) => r.total)), 11824690);
});
