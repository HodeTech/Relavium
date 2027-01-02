import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { exercise } from './dispatch-study.mjs';
import { proposal } from './dispatch-baselines.mjs';

const read = (name) =>
  readFileSync(
    new URL(
      '../../docs/roadmap/phases/phase-2.7/uat-2/evidence/' + name + '.jsonl',
      import.meta.url,
    ),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const sum = (rows, key) =>
  rows.reduce((total, row) => {
    ok(Number.isSafeInteger(row[key]) && row[key] >= 0);
    return total + row[key];
  }, 0);

test('reconcile every trial and bind confirmation to the final workflow and inputs', () => {
  const rows = read('dispatch');
  equal(rows.length, 17);
  equal(new Set(rows.map((r) => r.id)).size, rows.length);
  equal(sum(rows, 'calls'), 468);
  equal(sum(rows, 'cost'), 14046943);
  for (const row of rows) {
    const groups = Object.values(row.models);
    equal(sum(groups, 'cost'), row.cost);
    equal(sum(groups, 'calls'), row.calls);
    equal(row.complete, row.terminal === 'run:completed');
    if (row.pass) ok(row.complete);
    if (row.final?.state === 'ready') {
      ok(row.pass);
      deepStrictEqual(row.gates, [{ exact: true, d: 'approved' }]);
      equal(row.calls, 30);
    }
  }
  deepStrictEqual(
    rows.filter((r) => !r.pass).map((r) => r.id),
    ['base1', 'base2', 'gap1', 'gap2', 'recover2', 'decline2'],
  );
  const checked = rows.slice(-8);
  equal(sum(checked, 'calls'), 226);
  equal(sum(checked, 'cost'), 7010616);
  for (const [index, row] of checked.entries()) {
    const stage = ['baseline', 'missing', 'restored', 'restored'][index % 4];
    const decision = index % 4 === 3 ? 'rejected' : 'approved';
    const { workflow, inputs, optimum } = exercise(stage);
    equal(
      row.hash,
      createHash('sha256')
        .update(JSON.stringify([workflow, inputs]))
        .digest('hex'),
    );
    equal(row.stage, stage);
    equal(row.decision, decision);
    equal(row.calls, [30, 24, 30, 29][index % 4]);
    equal(row.pass, true);
    deepStrictEqual(row.bad, []);
    deepStrictEqual(row.gates, stage === 'missing' ? [] : [{ exact: true, d: decision }]);
    deepStrictEqual(
      row.final,
      row.calls === 30
        ? { state: 'ready', plan: optimum, watch: stage === 'baseline' ? 'none' : 'ada' }
        : { state: 'hold' },
    );
    if (index >= 4) deepStrictEqual(row.handoffs, Array(stage === 'missing' ? 6 : 7).fill(true));
  }
});

test('check the new evening decisions against their input hashes and exact handoffs', () => {
  const rows = read('dispatch-evening');
  deepStrictEqual(
    rows.map((r) => r.id),
    ['rush', 'surcharge'],
  );
  equal(sum(rows, 'calls'), 60);
  equal(sum(rows, 'cost'), 2043030);
  for (const r of rows) {
    const { workflow, inputs, optimum, gold } = exercise(r.id);
    equal(r.stage, r.id);
    equal(
      r.hash,
      createHash('sha256')
        .update(JSON.stringify([workflow, inputs]))
        .digest('hex'),
    );
    equal(r.decision, 'approved');
    deepStrictEqual(r.gates, [{ exact: true, d: r.decision }]);
    deepStrictEqual(r.handoffs, Array(7).fill(true));
    deepStrictEqual(r.bad, []);
    equal(r.terminal, 'run:completed');
    ok(r.complete && r.pass);
    equal(r.calls, 30);
    for (const model of ['deepseek-flash', 'claude-haiku-4-5']) equal(r.models[model].calls, 15);
    equal(sum(Object.values(r.models), 'cost'), r.cost);
    deepStrictEqual(r.final, { state: 'ready', plan: optimum, watch: gold.manifest.watch });
  }
});

test('separate measured totals from open reservations and simulated greetings', () => {
  const readers = read('dispatch-readers');
  const rows = [
    ...readers,
    ...['dispatch', 'dispatch-evening', 'dispatch-raters', 'dispatch-proposals'].flatMap(read),
  ];
  equal(rows.length, 110);
  equal(sum(rows, 'calls'), 3084);
  equal(sum(rows, 'cost'), 35168989);
  equal(sum(readers, 'unknown'), 5);
  equal(sum(readers, 'held'), 1105926);
  equal(sum(readers, 'scriptedCost'), 6300);
  const latest = readers.filter((r) => r.source === '2041b7763');
  equal(sum(latest, 'calls'), 1004);
  equal(sum(latest, 'cost'), 5310111);
});

test('keep the failed format vote and both independent grader denominators', () => {
  const votes = read('dispatch-raters');
  equal(sum(votes, 'calls'), 30);
  equal(sum(votes, 'cost'), 815202);
  const labels = [
    'valid',
    'wrong',
    'swap',
    'citation',
    'expired',
    'missing',
    'refusal',
    'partial',
    'late',
    'omission',
    'audience',
    'denied',
    'preamble',
    'duplicate',
    'second-valid',
  ];
  for (const model of ['deepseek-flash', 'claude-haiku-4-5']) {
    const group = votes.filter((r) => r.model === model);
    deepStrictEqual(group.map((r) => r.label).sort(), labels.toSorted());
    for (const row of group) {
      equal(row.correct, ['valid', 'second-valid', 'denied'].includes(row.label));
      equal(row.agrees, row.vote === row.correct);
      equal(typeof row.vote, 'boolean');
    }
    deepStrictEqual(
      group.filter((r) => !r.agrees).map((r) => r.label),
      model === 'deepseek-flash' ? [] : ['preamble'],
    );
  }
});

test('reconcile the matched decisions separately from the stopped parallel pilot', () => {
  const rows = read('dispatch-proposals');
  const pilot = rows.slice(0, 8);
  const serial = rows.slice(8);
  const key = (r) => [r.edition, r.stage, r.model, r.width].join('/');
  const arms = ['deepseek-flash', 'claude-haiku-4-5'].flatMap((model) =>
    [1, 7].map((width) => model + '/' + width),
  );
  const expected = (editions, stages) =>
    editions
      .flatMap((n) => stages.flatMap((stage) => arms.map((arm) => n + '/' + stage + '/' + arm)))
      .sort();
  deepStrictEqual(pilot.map(key).sort(), expected([0], ['baseline', 'missing']));
  deepStrictEqual(serial.map(key).sort(), expected([1, 2], ['baseline', 'missing', 'restored']));
  equal(sum(pilot, 'started'), 29);
  equal(sum(pilot, 'calls'), 26);
  equal(sum(pilot, 'cost'), 1331413);
  equal(sum(serial, 'started'), 80);
  equal(sum(serial, 'calls'), 80);
  equal(sum(serial, 'cost'), 4055284);
  equal(serial.filter((r) => r.complete).length, 20);
  const unfinished = pilot[7];
  equal(key(unfinished), '0/missing/deepseek-flash/7');
  equal(unfinished.started, 4);
  equal(unfinished.calls, 1);
  equal(unfinished.cost, 5820);
  equal(unfinished.settled, false);
  for (const row of rows) {
    const { workflow, inputs, gold } = proposal(row.stage, row.model, row.width, row.edition);
    equal(
      row.hash,
      createHash('sha256')
        .update(JSON.stringify([workflow, inputs]))
        .digest('hex'),
    );
    equal(row.ceiling, workflow.workflow.budget.max_cost_microcents);
    ok(row.cost > 0 && row.cost <= row.ceiling && row.calls > 0 && row.started <= row.width);
    ok(row.closed && row.bad.every((id) => Object.hasOwn(gold, id)));
    deepStrictEqual(Object.keys(row.mismatch), row.bad);
    for (const [id, keys] of Object.entries(row.mismatch)) {
      ok(
        keys.length &&
          keys.every((field) => field === 'unavailable' || Object.hasOwn(gold[id], field)),
      );
    }
    equal(row.settled, row !== unfinished);
    if (row.settled) equal(row.started, row.calls);
    equal(row.complete, row.terminal === 'run:completed');
    if (row.pass) ok(row.complete);
    if (row.complete) equal(row.started, row.width);
    else equal(row.error, 'validation');
    equal(row.exact, row.complete && !row.bad.includes('proposal'));
    equal(row.pass, row.settled && row.exact && !row.bad.length);
    if (row.edition) equal(row.pending + row.unknown, 0);
  }
  for (const [field, count] of Object.entries({ net: 18, stops: 17, cost: 17, state: 5 })) {
    equal(serial.filter((r) => r.complete && r.mismatch.proposal?.includes(field)).length, count);
  }
  for (const metric of ['exact', 'pass']) {
    deepStrictEqual(rows.filter((row) => row[metric]).map(key), [
      '0/missing/deepseek-flash/1',
      '2/missing/deepseek-flash/1',
      '2/restored/claude-haiku-4-5/7',
    ]);
  }
});

test('bind all installed attempts to the three package archives and their scripted ledgers', () => {
  const hashes = new Map([
    ['b8f105dbe', '5330feed44d3bd5b96fde68b054c888a29bb0378a96c3ff31483e71a0586d5e2'],
    ['59a92c9e8', '5965217d7575cc1dce79f42cf615671f80f296a5204f548c10f31ba902e709b5'],
    ['2041b7763', '3f765d3962781aea5d3bc94739cdd6e4060aa426a8e1178b4fd5bfd976da19e5'],
  ]);
  const rows = read('dispatch-installed');
  equal(rows.length, 50);
  deepStrictEqual(
    rows.filter((r) => !r.passed).map((r) => r.failure),
    ['timeout', 'expired'],
  );
  equal(rows.filter((r) => r.attempt === 2).length, 2);
  const keys = new Set();
  for (const row of rows) {
    const { source, sha256, size, repair, home } = row;
    ok(hashes.has(source));
    equal(sha256, hashes.get(source));
    ok([6, 20, 100, 200].includes(size));
    equal(typeof home, 'boolean');
    equal(typeof repair, 'boolean');
    const suspended = source === '2041b7763' && size === 100 && home;
    equal(row.attempt, suspended && row.passed ? 2 : 1);
    if (!row.passed) {
      ok(suspended && row.elapsed > 300000);
      equal(row.failure, repair ? 'expired' : 'timeout');
      if (repair) {
        equal(row.attempts, 44);
        equal(row.remainingMs, 0);
        equal(row.reason, 'expired');
      }
      continue;
    }
    keys.add([source, size, home, repair].join('/'));
    const attempts = size + Number(repair);
    if (size === 6) {
      equal(row.attempts, attempts);
      equal(row.requests, attempts + 5 + Number(home));
      equal(row.cost, (row.requests - 1) * 350 + 1300);
      continue;
    }
    ok(row.elapsed > 0);
    if (size === 200) ok(row.elapsed < 60000);
    equal(row.roots, Number(home));
    equal(row.requests, attempts * 2);
    equal(row.reads, size * 5 + 4 * Number(repair));
    equal(row.observations, size * 5);
    equal(row.children, attempts);
    equal(row.microcents, row.requests * 350);
    equal(row.readerCost, row.microcents);
    equal(row.cost, row.readerCost + row.roots * 350);
  }
  equal(keys.size, 48);
});

test('separate provisional exposure from receipts and active positions from paid attempts', () => {
  const ledger = read('dispatch-readers');
  equal(
    new Set(ledger.map((row) => [row.source, row.host, row.size, row.mode].join('/'))).size,
    ledger.length,
  );
  const paired = ['6/clean', '20/clean', '100/clean', '100/repair', '100/interrupt'].flatMap(
    (suffix) => ['cli/' + suffix, 'home/' + suffix],
  );
  const batches = new Map([
    ['b8f105dbe', [...paired, 'cli/200/clean']],
    ['59a92c9e8', paired.slice(0, 6)],
    ['2041b7763', [...paired, 'cli/200/clean', 'home/200/clean']],
  ]);
  const key = (row) => [row.source, row.host, row.size, row.mode].join('/');
  deepStrictEqual(
    ledger.map(key).sort(),
    [...batches].flatMap(([source, cases]) => cases.map((c) => source + '/' + c)).sort(),
  );
  deepStrictEqual(ledger.filter((r) => !r.passChecks).map(key), [
    'b8f105dbe/cli/200/clean',
    '59a92c9e8/home/100/clean',
    '2041b7763/cli/200/clean',
    '2041b7763/home/200/clean',
  ]);
  for (const row of ledger) {
    const { size, mode, first, last } = row;
    equal(row.scriptedCost, row.host === 'home' ? 450 : 0);
    ok(row.cost + row.held <= row.ceiling);
    if (!row.settled) {
      ok(!row.passChecks && row.held > 0);
      if (key(row) === '2041b7763/cli/200/clean') {
        equal(row.held, 184321);
        equal(row.unknown, 0);
        equal(row.calls, 47);
        equal(row.cost, 245917);
        equal(last.verified, 21);
        equal(last.attempts, 25);
        equal(last.reason, 'uncertain');
        deepStrictEqual(row.refined, {
          assignment: 17,
          calls: 1,
          cost: 5395,
          pending: 0,
          unknown: 0,
        });
        const [ordinal, markers] = row.trace[0];
        equal(ordinal, row.refined.assignment);
        const at = (phase) => markers.find((m) => m.phase === phase).at;
        ok(at('reader timeout') - at('claimed') >= row.readerMs);
        ok(at('usage unresolved') < at('accounting'));
        ok(at('accounting') < at('released'));
      } else if (key(row) === '2041b7763/home/200/clean') {
        equal(row.unknown, 1);
        equal(row.held, 184321);
        equal(row.calls, 35);
        equal(row.cost, 201728);
        equal(last.attempts, 18);
        equal(last.requests, 36);
        equal(last.verified, 14);
        equal(last.reason, 'uncertain');
        const [ordinal, markers] = row.trace[0];
        equal(ordinal, 15);
        const at = (phase) => markers.find((m) => m.phase === phase).at;
        ok(at('reader timeout') - at('claimed') >= row.readerMs);
        ok(at('usage unresolved') < at('released'));
      } else ok(row.unknown > 0);
      ok(last.unknown && !last.complete);
      continue;
    }
    equal(row.unknown + row.held, 0);
    if (key(row) === '59a92c9e8/home/100/clean') {
      equal(row.passChecks, false);
      equal(last.complete, false);
      equal(last.canRepair, false);
      equal(last.verified, 99);
      equal(last.reads, 500);
      equal(last.observations, 495);
      equal(row.calls, 200);
      equal(last.cost, row.cost);
      deepStrictEqual(last.bad, [['s1h', 'disputed', null, 2, 'verdict']]);
      deepStrictEqual(first.bad, last.bad);
      continue;
    }
    equal(row.passChecks, true);
    ok(row.cost > 0);
    if (size === 6) {
      equal(row.calls, 7);
      deepStrictEqual(row.comparison.rows, Array(6).fill(true));
      equal(row.comparison.check, 'agrees');
      continue;
    }
    equal(row.readerMs, size === 200 ? 5400 : 10000);
    equal(last.cost, row.cost);
    equal(last.attempts, last.visible);
    equal(last.requests, row.calls);
    equal(last.requests, 2 * last.attempts);
    equal(last.observations, 5 * last.verified);
    ok(!last.storageFailed && !last.unknown && last.remainingMs > 0);
    if (mode === 'interrupt') {
      ok(!last.complete && last.reason === 'stopped');
      ok(last.verified >= 2 && last.verified < size);
      equal(last.verified, last.attempts);
      equal(last.reads, last.observations);
      continue;
    }
    const repair = mode === 'repair';
    if (repair) {
      equal(first.verified, size - 2);
      equal(first.attempts, size - 1);
      equal(first.reads, 5 * size - 6);
      ok(first.canRepair && !first.complete);
      equal(first.bad.length, 1);
      deepStrictEqual(first.bad[0].slice(1), ['missing', 5, 2, null]);
      deepStrictEqual(first.bad, last.bad);
    }
    equal(last.verified, size);
    equal(last.attempts, size + Number(repair));
    equal(last.reads, size * 5 + 4 * Number(repair));
    equal(last.complete, true);
  }
  const next = ledger.filter((row) => row.source === '59a92c9e8');
  equal(sum(next, 'cost'), 2680480);
  equal(sum(next, 'calls'), 494);
  const first = ledger.filter((row) => row.source === 'b8f105dbe');
  equal(first.length, 11);
  equal(sum(first, 'calls'), 922);
  equal(sum(first, 'cost'), 4886526);
  equal(sum(first, 'unknown'), 4);
  equal(sum(first, 'held'), 737284);
});
