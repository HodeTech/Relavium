import { equal, deepStrictEqual, ok } from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { clarifiedTriage, triage } from './engineering-triage.mjs';

const study = new URL('../../docs/roadmap/phases/phase-2.7/uat-2/', import.meta.url);
const rows = (name) =>
  readFileSync(new URL('evidence/' + name + '.jsonl', study), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const sum = (items, key) => items.reduce((n, r) => n + r[key], 0);
const unique = (keys) => equal(new Set(keys).size, keys.length);

test('reported usage counts priced calls once and excludes unresolved and scripted costs', () => {
  const report = readFileSync(new URL('reader-time-and-triage.md', study), 'utf8');
  const trialSets = [
    'window-readers',
    'receipt-raters',
    'engineering-triage',
    'triage-four',
    'triage-labels',
    'triage-limits',
    'candidate-decisions',
    'candidate-controls',
  ];
  const totals = trialSets.map((name) => {
    const submissions = rows(name).flatMap((r) => (name === 'candidate-decisions' ? r.runs : [r]));
    return [submissions.length, sum(submissions, 'calls'), sum(submissions, 'cost')];
  });
  const grand = totals[0].map((_, column) => sum(totals, column));
  const recorded = report
    .split('## Usage in this study')[1]
    .split('## Local verification')[0]
    .split('\n')
    .filter((line) => line.startsWith('| ') && !line.startsWith('| Trial |'))
    .map((line) =>
      line
        .split('|')
        .slice(2, -1)
        .map((number) => Number(number.replaceAll(',', ''))),
    );
  deepStrictEqual(recorded, [...totals, grand]);
});

test('same installed bytes, independent first attempts at both hosts', () => {
  const cases = rows('window-installed');
  equal(cases.length, 16);
  unique(cases.map((r) => [r.size, r.home, r.repair].join('/')));
  for (const r of cases) {
    equal(r.source, 'bcfb0e91c');
    equal(r.sha256, 'ffc78b027988bf55e118d356f188cc7f982bf85f320b9800b1bee5a417532c82');
    equal(r.attempt, 1);
    equal(r.passed, true);
    ok([6, 20, 100, 200].includes(r.size));
    const n = r.size + Number(r.repair);
    if (r.size === 6) {
      equal(r.attempts, n);
      equal(r.requests, n + 5 + Number(r.home));
      equal(r.cost, 350 * (r.requests - 1) + 1300);
    } else {
      equal(r.roots, Number(r.home));
      equal(r.requests, n * 2);
      equal(r.children, n);
      equal(r.readerCost, n * 700);
      equal(r.cost, r.readerCost + 350 * r.roots);
      equal(r.observations, r.size * 5);
      equal(r.reads, r.observations + 4 * Number(r.repair));
      ok(r.elapsed > 0 && r.elapsed < 60000);
    }
  }
});

test('offline host probes separate synchronous store work from live usage', () => {
  const samples = rows('window-local');
  equal(samples.length, 5);
  unique(samples.map((r) => [r.host, r.size, r.sample].join('/')));
  for (const r of samples) {
    equal(r.source, 'bcfb0e91c');
    equal(r.selects, r.size * 3);
    equal(r.http, 0);
    equal(r.complete, true);
    ok(r.ms > r.storeMs && r.storeMs > 0);
  }
  for (const [host, reads, availability] of [
    ['cli', 6957, 20],
    ['home', 9236, 2299],
  ]) {
    for (const sample of ['timing', 'origin']) {
      const r = samples.find(
        (item) => item.sample === sample && item.host === host && item.size === 20,
      );
      equal(r.storeReads, reads);
      if (sample === 'origin') {
        equal(r.verifyConnection, 4618);
        equal(r.hasKey, availability);
        equal(r.storeReads - r.hasKey - r.verifyConnection, 2319);
      }
    }
  }
  const home = samples.find((r) => r.size === 100 && r.host === 'home' && r.sample === 'timing');
  deepStrictEqual([home.ms, home.storeReads, home.storeMs], [73259, 46068, 34101]);
});

function checkRelease(row) {
  const { size, first, last, mode, readerMs, ceilingMs, physicalMs, allowances } = row;
  equal(readerMs, size === 200 ? 5000 : 10000);
  equal(ceilingMs, 10000);
  equal(
    Object.values(allowances).reduce((a, b) => a + b, 0),
    last.attempts,
  );
  for (const ms of Object.keys(allowances).map(Number))
    ok(Number.isInteger(ms) && ms >= readerMs && ms <= ceilingMs);
  equal(row.children, last.attempts);
  equal(row.cost, last.cost);
  equal(row.calls + row.unknown, last.requests);
  for (const snapshot of [first, last]) {
    ok(snapshot.ms > 0 && snapshot.ms < 300000);
    ok(snapshot.remainingMs >= 0 && snapshot.remainingMs < 300000);
    equal(snapshot.storageFailed, false);
    equal(snapshot.visible, snapshot.attempts);
  }
  ok(first.ms <= last.ms && first.remainingMs >= last.remainingMs);
  equal(physicalMs[0], last.attempts);
  ok(physicalMs[1] <= physicalMs[2] && physicalMs[2] <= physicalMs[3]);
  if (!row.passChecks) {
    equal(last.complete, false);
    if (row.settled) {
      equal(last.unknown, false);
      equal(last.verified, 188);
      equal(last.attempts, 190);
      equal(last.reads, 949);
      equal(last.observations, 940);
      equal(row.calls, 380);
      equal(last.canRepair, false);
      deepStrictEqual(last.bad.map((r) => r[1]).sort(), ['disputed', 'missing']);
      equal(last.bad.find((r) => r[1] === 'disputed')[4], 'verdict');
      equal(row.held, 0);
      equal(row.unknown, 0);
      return;
    }
    equal(last.reason, 'uncertain');
    equal(last.unknown, true);
    equal(last.canRepair, false);
    equal(row.unknown, 1);
    equal(row.held, 184321);
    equal(row.settled, false);
    return;
  }
  equal(last.unknown, false);
  // A superseded missing read stays visible in the attempt history.
  deepStrictEqual(last.bad, first.bad);
  if (mode !== 'repair') deepStrictEqual(last.bad, []);
  if (size === 200 && mode === 'clean') {
    deepStrictEqual(allowances, { 10000: 200 });
    equal(row.registeredToJoin.past5400, row.host === 'home' ? 13 : 0);
    ok(row.registeredToJoin.past5400 <= row.overPrior);
  }
  equal(row.calls, 2 * row.children);
  equal(last.observations, 5 * last.verified);
  if (mode === 'interrupt') {
    equal(last.complete, false);
    equal(last.reason, 'stopped');
    equal(last.verified, 6);
    equal(last.requests, 12);
    equal(last.verified, row.children);
    equal(last.reads, last.observations);
    return;
  }
  const repair = Number(mode === 'repair');
  equal(last.complete, true);
  equal(last.reason, undefined);
  equal(first.reason, undefined);
  equal(first.complete, !repair);
  equal(last.canRepair, false);
  equal(row.overGranted, 0);
  equal(last.verified, size);
  equal(last.attempts, size + repair);
  equal(last.reads, size * 5 + 4 * repair);
  if (repair) {
    equal(first.verified, size - 2);
    equal(first.observations, (size - 2) * 5);
    equal(first.requests, (size - 1) * 2);
    equal(last.requests - first.requests, 4);
    equal(first.attempts, size - 1);
    equal(first.reads, (size - 2) * 5 + 4);
    equal(first.complete, false);
    equal(first.canRepair, true);
    equal(first.bad.length, 1);
    equal(first.bad[0][1], 'missing');
    equal(first.bad[0][2], 5);
    ok(row.cost > first.cost);
    equal(first.unknown, false);
    equal(first.storageFailed, false);
  } else equal(first.verified, size);
}

test('reader outcomes keep unresolved exposure separate and enforce cohort prerequisites', () => {
  const all = rows('window-readers');
  unique(all.map((r) => [r.cohort, r.size, r.host, r.mode].join('/')));
  const expected = [];
  for (const host of ['cli', 'home']) {
    for (const cohort of [1, 2, 3]) {
      for (const size of [6, 20]) expected.push([cohort, size, host, 'clean']);
    }
    for (const mode of ['clean', 'repair', 'interrupt']) expected.push([3, 100, host, mode]);
    expected.push([3, 200, host, 'clean'], [5, 200, host, 'interrupt'], [6, 200, host, 'repair']);
  }
  expected.push(
    [4, 200, 'home', 'clean'],
    [4, 200, 'cli', 'repair'],
    [5, 200, 'home', 'repair'],
    [7, 200, 'home', 'repair'],
  );
  deepStrictEqual(all.map((r) => [r.cohort, r.size, r.host, r.mode]).sort(), expected.sort());
  equal(sum(all, 'unknown'), 5);
  equal(sum(all, 'held'), 921605);
  equal(sum(all, 'calls'), 3775);
  equal(sum(all, 'cost'), 20719905);
  equal(sum(all, 'scriptedCost'), 6750);
  const measured = all.filter((r) => r.loop25ms);
  equal(measured.length, 1);
  const [profile] = measured;
  equal(profile.cohort, 7);
  const { count, ms95, ms99, msMax, load1m } = profile.loop25ms;
  deepStrictEqual([count, ms95, ms99, msMax], [593, 1021, 1456, 4081]);
  ok(load1m.length > 1 && load1m.every((n) => Number.isFinite(n) && n >= 0));
  equal(profile.registeredToJoin.past5400, 12);
  equal(profile.registeredToJoin.max, 8301);

  const failures = all.filter((r) => !r.passChecks);
  deepStrictEqual(
    failures.map((r) => [r.cohort, r.host, r.size, r.last.verified]),
    [
      [1, 'home', 20, 2],
      [2, 'home', 20, 5],
      [3, 'home', 200, 31],
      [4, 'cli', 200, 164],
      [5, 'home', 200, 188],
      [6, 'home', 200, 151],
    ],
  );
  deepStrictEqual(
    failures.map((r) => r.network),
    ['error', 'ECONNRESET', 'unclassified', 'ECONNRESET', 'unclassified', 'unclassified'],
  );
  for (const index of [0, 1, 3]) {
    ok(
      failures[index].trace.every(([, events]) =>
        events.every((e) => e.phase !== 'reader timeout'),
      ),
    );
  }
  for (const [index, reader, lastTokenBeforeExpiry] of [
    [2, 32, true],
    [5, 153, false],
  ]) {
    const trace = failures[index].trace.find(([assignment]) => assignment === reader)[1];
    const phase = (name) => trace.findLast((p) => p.phase === name);
    equal(phase('claimed').allowanceMs, 10000);
    equal(phase('last token').at - phase('claimed').at < 10000, lastTokenBeforeExpiry);
    ok(phase('reader timeout').at - phase('claimed').at >= 10000);
    ok(phase('usage unresolved').at >= phase('reader timeout').at);
  }
  const accepted = new Set();
  let previous = 0;
  for (const row of all) {
    const { cohort, source, size, host, mode, settled, passChecks } = row;
    ok(cohort >= previous);
    previous = cohort;
    equal(source, 'bcfb0e91c');
    ok([6, 20, 100, 200].includes(size));
    ok(['home', 'cli'].includes(host));
    ok(['clean', 'repair', 'interrupt'].includes(mode));
    equal(row.scriptedCost, host === 'home' ? 450 : 0);
    ok(row.cost > 0 && row.cost + row.held <= row.ceiling);
    if (size === 6) {
      equal(passChecks, true);
      equal(row.children, 6);
      equal(row.comparison.attempts, 6);
      equal(row.comparison.complete, true);
      equal(row.comparison.pass, true);
      deepStrictEqual(row.comparison.gaps, []);
      equal(row.comparison.uncertain, false);
      equal(row.comparison.check, 'agrees');
      equal(row.calls, 7);
      equal(row.comparison.supported, 6);
      deepStrictEqual(row.comparison.rows, Array(6).fill(true));
    } else checkRelease(row);
    if (size >= 20 && cohort <= 3) ok(accepted.has([cohort, 6, host, 'clean'].join('/')));
    if (size >= 100)
      for (const owner of ['cli', 'home']) ok(accepted.has([20, owner, 'clean'].join('/')));
    if (size === 200)
      for (const owner of ['cli', 'home'])
        for (const step of ['clean', 'repair', 'interrupt'])
          ok(accepted.has([100, owner, step].join('/')));
    if (size === 200 && mode !== 'clean') {
      ok(accepted.has('3/200/cli/clean'));
      ok(accepted.has('4/200/home/clean'));
    }
    if (cohort >= 6) {
      for (const owner of ['cli', 'home']) ok(accepted.has([5, 200, owner, 'interrupt'].join('/')));
    }
    if (cohort === 7) ok(accepted.has('6/200/cli/repair'));
    if (passChecks) {
      equal(settled, true);
      equal(row.unknown, 0);
      equal(row.held, 0);
      accepted.add([cohort, size, host, mode].join('/'));
      if (cohort === 3) accepted.add([size, host, mode].join('/'));
    }
  }
});

test('candidate decisions preserve denied, stale and reverted changes separately', () => {
  const projects = rows('candidate-decisions');
  equal(sum(projects, 'cost'), 1036575);
  deepStrictEqual(
    projects.map((x) => x.project),
    ['parceldesk', 'cueroom'],
  );
  for (const p of projects) {
    equal(p.plan, '2daa808cba237afcad023332c20a8ccd7c42104d450eb09e90e1137ca4791bc0');
    equal(p.runs.length, 4);
    equal(p.calls, 10);
    equal(p.calls, sum(p.runs, 'calls'));
    equal(p.cost, sum(p.runs, 'cost'));
    unique(p.runs.map((r) => [r.model, r.team].join('/')));
    equal(p.approved, p.project === 'parceldesk');
    for (const digest of [p.inputHash, p.baseline, p.tsc, p.environment, p.unchanged])
      ok(/^[a-f0-9]{64}$/.test(digest));
    const steps = ['prepare', 'negative', 'restore', 'control'];
    if (p.approved) steps.push('live');
    deepStrictEqual(
      p.states.map((s) => s.step),
      steps,
    );
    for (const r of p.runs) {
      equal(r.marks.length, 4);
      ok(['deepseek-flash', 'claude-haiku-4-5'].includes(r.model));
      ok(['solo', 'four'].includes(r.team));
      equal(r.completed, true);
      equal(r.effort, r.model === 'deepseek-flash' ? 'low' : 'native');
      const hitCount = !p.approved && r.model === 'claude-haiku-4-5' ? 2 : 4;
      equal(r.marks.filter(Boolean).length, hitCount);
      ok(r.marks.every((v) => typeof v === 'boolean'));
      equal(r.settled, true);
      equal(r.calls, r.team === 'solo' ? 1 : 4);
      ok(r.cost > 0);
    }
    equal(
      p.approved,
      p.runs.every((r) => r.completed && r.marks.every(Boolean)),
    );
    const [initial, denied, stale, control, live] = p.states;
    equal(initial.state, 'red');
    equal(initial.tests.length, 3);
    deepStrictEqual(
      initial.tests.map((t) => t.id),
      p.approved ? ['identity', 'missing', 'scope'] : ['batch', 'migration', 'locks'],
    );
    ok(initial.tests.every((t) => t.result === 'failed'));
    equal(denied.state, 'second-denied');
    equal(denied.applied, 1);
    equal(denied.tests, 0);
    equal(stale.state, 'stale');
    equal(stale.tests, 0);
    for (const candidate of p.approved ? [control, live] : [control]) {
      equal(candidate.state, 'verified');
      equal(candidate.applied, 3);
      equal(candidate.current, control.current);
      ok(/^[a-f0-9]{64}$/.test(candidate.current));
      ok(candidate.current !== p.baseline);
      deepStrictEqual(
        candidate.tests,
        initial.tests.map((t) => ({ id: t.id, result: 'passed' })),
      );
      equal(candidate.reverse, 'failed');
      equal(candidate.recheck, 'passed');
      equal(candidate.unrelated, 'failed');
    }
  }
});
test('all triage results bind to the same fixtures, decision policy and role allocations', () => {
  const trials = rows('engineering-triage');
  const profiles = new Set([
    'solo/off',
    'solo/low',
    'solo/medium',
    'solo/high',
    'solo/max',
    'panel/off',
    'mixed/off',
    'panel/high',
  ]);
  for (const trial of trials) {
    ok(profiles.has(trial.team + '/' + trial.effort));
    if (trial.team === 'solo' && trial.effort === 'medium') equal(trial.pass, true);
  }
  equal(trials.length, 24);
  equal(sum(trials, 'calls'), 168);
  equal(sum(trials, 'cost'), 8014811);
  equal(trials.filter((r) => r.pass).length, 9);
  equal(trials.filter((r) => r.complete).length, 20);
  equal(trials.filter((r) => r.observed === 'approved').length, 7);

  checkTriage(trials);
});

test('four-agent follow-up delivers only the assessed rows', () => {
  const trials = rows('triage-four');
  equal(trials.length, 12);
  equal(sum(trials, 'calls'), 48);
  equal(sum(trials, 'cost'), 5901711);
  for (const r of trials) {
    equal(r.team, 'four');
    ok(['off', 'low', 'medium', 'high'].includes(r.effort));
    if (r.effort === 'high') deepStrictEqual(r.misses, ['n07']);
  }
  checkTriage(trials);
});

test('clarifying stale approval labels leaves the other cases and review unchanged', () => {
  const trials = rows('triage-labels');
  equal(trials.length, 3);
  equal(sum(trials, 'calls'), 12);
  equal(sum(trials, 'cost'), 1684895);
  equal(sum(trials, 'ms'), 64658);
  for (const row of trials) {
    equal(row.team, 'four');
    equal(row.effort, 'high');
    equal(row.pass, true);
    const baseline = triage(row.stage, 'four', 'high');
    const clarified = clarifiedTriage(row.stage);
    ok(clarified.inputs.n07 !== baseline.inputs.n07);
    baseline.inputs.n07 = clarified.inputs.n07;
    deepStrictEqual(clarified, baseline);
  }
  checkTriage(trials, true);
});

function checkTriage(trials, clarified = false) {
  unique(trials.map((r) => [r.stage, r.team, r.effort].join('/')));
  for (const [i, row] of trials.entries()) {
    equal(i + 1, row.order);
    const { workflow, inputs, gold } = clarified
      ? clarifiedTriage(row.stage)
      : triage(row.stage, row.team, row.effort);
    const key = createHash('sha256')
      .update(JSON.stringify([workflow, inputs]))
      .digest('hex');
    if (row.effort === 'high' && row.team === 'four') {
      deepStrictEqual(row.n07, { action: clarified ? 'refresh' : 'clear', count: 2 });
      equal(row.misses.includes('n07'), !clarified);
    }
    if (row.stage === 'original' && row.effort === 'high' && row.team === 'panel') {
      deepStrictEqual(row.n07, { action: 'clear', count: 2 });
      deepStrictEqual(row.bad, ['n07', 'continuity', 'owner']);
      deepStrictEqual(row.misses, ['n07']);
      for (const id of ['continuity', 'owner']) {
        deepStrictEqual(row.summaries[id], { ...gold[id], blockers: gold[id].blockers - 1 });
      }
    }
    if (row.effort === 'low' && row.stage === 'redacted') {
      deepStrictEqual(row.n02, { action: 'both', count: 2 });
      deepStrictEqual(row.misses, ['n02']);
    }
    equal(key, row.hash);
    equal(row.settled, true);
    equal(row.closed, true);
    equal(row.started, Object.keys(gold).length);
    equal(row.calls, row.started);
    equal(row.cost, sum(Object.values(row.models), 'cost'));
    for (const [model, meters] of Object.entries(row.models)) {
      equal(meters.calls, workflow.workflow.agents.filter((a) => a.model === model).length);
      ok(meters.cost > 0);
    }
    equal(row.calls, sum(Object.values(row.models), 'calls'));
    if (!row.complete) {
      ok(['four', 'solo'].includes(row.team));
      deepStrictEqual(row.handoffs, []);
      equal(row.error, 'validation');
      equal(row.pass, false);
      equal(row.misses, null);
      equal(row.bad, null);
      equal(row.delivered, false);
      equal(row.observed, null);
      deepStrictEqual(row.gates, []);
      continue;
    }
    equal(row.error, null);
    deepStrictEqual(
      row.handoffs,
      Array({ solo: 0, panel: 4, mixed: 4, four: 2 }[row.team]).fill(true),
    );
    unique(row.misses);
    unique(row.bad);
    for (const id of row.misses) ok(Object.hasOwn(inputs, id));
    for (const id of row.bad) ok(Object.hasOwn(gold, id));
    if (row.team === 'solo') equal(Boolean(row.bad.length), Boolean(row.misses.length));
    else if (row.team === 'four') {
      const affected = Object.keys(gold).filter((group) =>
        row.misses.some((id) => Object.hasOwn(gold[group], id)),
      );
      deepStrictEqual([...row.bad].sort(), affected.sort());
    } else
      deepStrictEqual(
        row.bad.filter((id) => Object.hasOwn(inputs, id)).sort(),
        [...row.misses].sort(),
      );
    equal(row.decision, row.stage === 'redacted' ? 'rejected' : 'approved');
    equal(row.observed, row.bad.length ? 'rejected' : row.decision);
    equal(row.delivered, true);
    equal(row.pass, row.bad.length === 0);
    deepStrictEqual(row.gates, [{ preview: true, exact: row.pass, d: row.observed }]);
  }
}

test('separate exposure and decision evidence for the failed joint selection and later audit', () => {
  const all = rows('candidate-controls');
  for (const row of all) {
    equal(
      row.plan,
      row.phase === 'joint'
        ? 'bc81fe24dcdd4eef39578f08004a0d07533300c8fc943111545bd984e9fdbb60'
        : '1600a772ec1b480e57bf62f9bf30f0ccda189e6d92f4809d9a593fc16840dd0b',
    );
  }
  equal(all.length, 8);
  equal(sum(all, 'starts'), 20);
  equal(sum(all, 'calls'), 19);
  equal(sum(all, 'unknown'), 1);
  equal(sum(all, 'cost'), 970941);
  unique(all.map((row) => [row.phase, row.model, row.team].join('/')));
  for (const r of all) {
    equal(r.calls + r.unknown, r.starts);
    equal(r.pending, 0);
    ok(['solo', 'four'].includes(r.team));
    ok(['deepseek-flash', 'claude-haiku-4-5'].includes(r.model));
    equal(
      r.effort,
      r.model === 'deepseek-flash' ? (r.phase === 'joint' ? 'off' : 'low') : 'native',
    );
    equal(r.starts, r.team === 'solo' ? 1 : 4);
    equal(r.ceiling, r.starts * (r.model === 'deepseek-flash' ? 2300000 : 14000000));
    ok(r.cost > 0 && r.cost <= r.ceiling);
    equal(r.settled, r.unknown === 0);
    equal(r.completed, r.settled);
    equal(r.code, r.settled ? null : 'validation');
    if (!r.settled) {
      equal(r.phase, 'joint');
      equal(r.model, 'deepseek-flash');
      equal(r.unknown, 1);
      equal(r.code, 'validation');
      equal(r.ceiling, 9200000);
      equal(r.completed, false);
      equal(r.marks, undefined);
    } else if (r.phase === 'joint') deepStrictEqual(r.marks, [true, true, true, false]);
    else {
      equal(r.phase, 'audit');
      const singleHaiku = r.team === 'solo' && r.model === 'claude-haiku-4-5';
      deepStrictEqual(r.marks, [true, true, !singleHaiku, !singleHaiku]);
    }
  }
});

test('output limit controls change only the cap between matched versions', () => {
  const cases = rows('triage-limits');
  equal(sum(cases, 'cost'), 1757064);
  deepStrictEqual(
    cases.map((r) => r.pass),
    [false, true, true],
  );
  deepStrictEqual(
    cases.map((r) => r.tokens),
    [8192, 16384, 32768],
  );
  for (const r of cases) {
    const { workflow, inputs } = triage('corrected', 'solo', 'max');
    workflow.workflow.agents[0].max_tokens = r.tokens;
    inputs.n02 = inputs.n02.replaceAll('41', '72');
    inputs.n03 = inputs.n03.replace('"000","0","01","1","01"', '"022","22","0022","022","8"');
    inputs.n08 = inputs.n08.replace('300 unique', '500 unique');
    inputs.n11 = inputs.n11.replace('project 4', 'project 7').replace('UI says 4', 'UI says 7');
    equal(
      createHash('sha256')
        .update(JSON.stringify([workflow, inputs]))
        .digest('hex'),
      r.hash,
    );
    equal(r.effort, 'max');
    equal(r.calls, 1);
    ok(r.output <= r.tokens);
    ok(r.cost > 0 && r.settled && r.closed);
    if (r.complete) {
      equal(r.error, null);
      deepStrictEqual(r.gates, [{ preview: true, exact: r.pass, d: r.observed }]);
      equal(r.delivered, true);
      equal(r.pass, !r.misses.length);
      equal(r.observed, r.pass ? 'approved' : 'rejected');
    } else {
      equal(r.error, 'validation');
      equal(r.delivered, false);
      deepStrictEqual(r.gates, []);
      equal(r.misses, null);
      equal(r.observed, null);
      equal(r.pass, false);
    }
  }
});
