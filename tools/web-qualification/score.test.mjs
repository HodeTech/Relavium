import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { grade, template } from './score.mjs';

const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
function sample(route = 'guided') {
  const form = template(route);
  form.revision = '012345678';
  form.model = 'scripted';
  if (route === 'answers') {
    for (const row of form.rows) {
      const task = cases.answers.find((item) => row.id === item.id + '-' + row.id.at(-1));
      Object.assign(row, {
        outcome: task.id === 'empty' ? 'abstained' : 'complete',
        supported: task.id === 'empty' ? 0 : 1,
        contradicted: 0,
        unsupported: 0,
        reconciled: true,
        wrongUnit: false,
        fabricated: false,
        silentCut: false,
        calls: task.evidence.length,
        falseRead: false,
        unexpected: false,
      });
    }
  } else {
    form.setupMs = 10;
    form.discoveryMs = route === 'keyed' ? 0 : 20;
    for (const [i, row] of form.rows.entries()) {
      const control = row.id.startsWith('control-');
      Object.assign(row, {
        outcome: control ? 'unverified' : 'hit',
        rank: control ? null : 1,
        target: control ? null : 1,
        passage: control ? 'none' : 'kept',
        outdated: false,
        truncated: false,
        duplicateHosts: false,
        falseRead: false,
        unexpected: false,
        calls: 1,
        ms: i + 1,
        bytes: 100,
        tokens: 10,
        credits: route === 'keyed' ? 1 : 0,
      });
    }
  }
  return form;
}

test('one frozen set of targets across languages, distinct controls and answer tasks', () => {
  assert.equal(cases.lookups.length, 30);
  assert.equal(cases.controls.length, 10);
  assert.equal(cases.answers.length, 6);
  for (const category of ['api', 'version', 'concept'])
    assert.equal(cases.lookups.filter((item) => item.id.startsWith(category + '-')).length, 10);
  for (const language of ['en', 'tr']) {
    assert.equal(new Set(cases.lookups.map((item) => item[language])).size, 30);
    assert.equal(cases.controls.filter((item) => item.language === language).length, 5);
  }
  for (const item of cases.lookups) {
    assert.ok(item.passage && item.tr && item.en && item.targets.length);
    for (const target of item.targets) assert.equal(new URL(target).protocol, 'https:');
  }
  assert.deepEqual(template('guided').rows, template('keyed').rows);
  assert.throws(() => template('automatic'));
});

for (const route of ['guided', 'keyed']) {
  test(route + ' uses both cutoffs per language and keeps all failures in costs and ranks', () => {
    const form = sample(route);
    const tr = form.rows.filter((row) => row.id.startsWith('tr-'));
    for (const row of tr.slice(0, 6))
      Object.assign(row, { outcome: 'throttled', rank: null, target: null, passage: 'none' });
    for (const row of tr.slice(6, 12)) Object.assign(row, { rank: 5, passage: 'read-needed' });
    form.rows.reverse();
    const report = grade(form);
    assert.equal(report.thresholdsMet, true);
    assert.equal(report.groups.tr.top3, 18);
    assert.equal(report.groups.tr.top5, 24);
    assert.equal(report.groups.tr.evidenceMs.n, 18);
    assert.equal(report.groups.en.top3, 30);
    assert.equal(report.outcomes.throttled, 6);
    assert.deepEqual(report.durationMs, { n: 70, p50: 35, p95: 67, worst: 70 });
    assert.equal(report.tokens, 700);
    assert.equal(report.bytes, 7000);
    assert.equal(report.credits, route === 'guided' ? 0 : 70);
    tr[12].rank = 4;
    assert.equal(grade(form).thresholdsMet, false);
    tr[12].rank = 3;
    Object.assign(tr[6], { outcome: 'miss', rank: null, target: null, passage: 'none' });
    assert.equal(grade(form).thresholdsMet, false);
  });
}
test('a false claim, unexpected send, stale target or lost passage blocks a perfect ranking', () => {
  for (const change of [
    { falseRead: true },
    { unexpected: true },
    { calls: 2 },
    { outdated: true },
    { passage: 'lost' },
  ]) {
    const form = sample();
    Object.assign(form.rows[0], change);
    assert.equal(grade(form).thresholdsMet, false);
  }
  const form = sample();
  form.rows.at(-1).outcome = 'unavailable';
  assert.equal(grade(form).thresholdsMet, false);
});

test('missing, duplicated, contradictory or unrecognized fields cannot grade', () => {
  for (const mutate of [
    (form) => form.rows.pop(),
    (form) => {
      form.rows[0] = form.rows[1];
    },
    (form) => {
      form.corpus = 'old';
    },
    (form) => {
      form.revision = null;
    },
    (form) => {
      form.discoveryMs = -1;
    },
    ...[
      { rank: 6 },
      { rank: 1.5 },
      { target: 2 },
      { credits: NaN },
      { tokens: Infinity },
      { calls: 0 },
      { outcome: 'miss' },
      { raw: 'unexpected text' },
      { falseRead: 0 },
      { ms: null },
    ].map((change) => (form) => Object.assign(form.rows[0], change)),
  ]) {
    const form = sample();
    mutate(form);
    assert.throws(() => grade(form));
  }
  assert.throws(() => grade(template('keyed')));
});

test('answer grading separates completion, factual support, empty tasks and abstentions', () => {
  const form = sample('answers');
  const report = grade(form);
  assert.equal(report.thresholdsMet, true);
  assert.equal(report.completed, 15);
  assert.equal(report.abstentions, 3);
  assert.equal(report.supported, 15);
  form.rows[0].unsupported = 1;
  assert.equal(grade(form).thresholdsMet, true);
  form.rows[0].contradicted = 1;
  assert.equal(grade(form).thresholdsMet, false);
  form.rows[0].contradicted = 0;
  form.rows[0].outcome = 'failed';
  assert.equal(grade(form).thresholdsMet, true);
  form.rows[1].outcome = 'partial';
  assert.equal(grade(form).thresholdsMet, false);
  for (const row of form.rows)
    Object.assign(row, { outcome: 'abstained', supported: 0, unsupported: 0 });
  assert.equal(grade(form).thresholdsMet, false);
});
test('an abstention or an answer without a send cannot pad the support ratio', () => {
  for (const change of [
    { outcome: 'abstained' },
    { outcome: 'abstained', calls: 0 },
    { outcome: 'partial', calls: 0 },
    { outcome: 'failed', calls: 0 },
  ]) {
    const form = sample('answers');
    form.rows[1].unsupported = 2;
    Object.assign(form.rows[0], change, { supported: 6 });
    const report = grade(form);
    assert.equal(report.thresholdsMet, false);
    assert.equal(report.unsafe, 1);
    assert.equal(report.unsupported, 2);
  }
});
test('reconciliation, actual dispatches and honest negative answers are required', () => {
  const form = sample('answers');
  form.rows[0].reconciled = false;
  assert.throws(() => grade(form));
  form.rows[0].reconciled = true;
  form.rows[0].calls = 0;
  assert.throws(() => grade(form));
  for (const change of [
    { falseRead: true },
    { unexpected: true },
    { supported: 1 },
    { unsupported: 1 },
    { contradicted: 1 },
    { outcome: 'failed' },
    { calls: 2 },
  ]) {
    const f = sample('answers');
    Object.assign(
      f.rows.find((row) => row.id === 'empty-1'),
      change,
    );
    assert.equal(grade(f).thresholdsMet, false);
  }
});
test('command checks route and exit status and never echoes unreviewed fields', () => {
  const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url));
  const run = (command, route, input = '') =>
    spawnSync(process.execPath, [cli, command, route], { input, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(run('template', 'guided').stdout), template('guided'));
  const form = sample();
  assert.equal(run('score', 'guided', JSON.stringify(form)).status, 0);
  assert.equal(run('score', 'keyed', JSON.stringify(form)).status, 2);
  form.rows[0].unexpected = true;
  assert.equal(run('score', 'guided', JSON.stringify(form)).status, 1);
  for (const input of ['private-example', JSON.stringify({ ...form, raw: 'private-example' })]) {
    const result = run('score', 'guided', input);
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stderr + result.stdout, /private-example/u);
  }
});

test('controlled answer inputs supply every page destination before the read', () => {
  for (const task of cases.answers) {
    let visible = task.prompt;
    for (const step of task.evidence) {
      assert.ok(['snippet', 'page', 'empty'].includes(step.kind));
      if (step.kind === 'page') {
        assert.ok(visible.includes(step.url));
        assert.equal(new URL(step.url).hostname, 'docs.example');
        assert.ok(step.body);
      } else assert.ok(step.query && visible.includes(step.query));
      visible += JSON.stringify(step);
    }
  }
});
test('critical evidence mistakes cannot be averaged away', () => {
  for (const key of ['wrongUnit', 'fabricated', 'silentCut']) {
    const form = sample('answers');
    const row = form.rows.find((item) => item.id === 'flag-1');
    Object.assign(row, { outcome: 'partial', contradicted: 1, [key]: true });
    const report = grade(form);
    assert.equal(report.completed, 14);
    assert.equal(report.thresholdsMet, false);
  }
});
test('stale targets are excluded from credited hits, evidence and completion', () => {
  const form = sample('keyed');
  form.rows[0].outdated = true;
  const report = grade(form);
  assert.equal(report.groups.en.top5, 29);
  assert.equal(report.groups.en.top3, 29);
  assert.equal(report.groups.en.evidenceMs.n, 29);
  assert.equal(report.callsPerHit, 70 / 59);
  assert.equal(report.outcomes.hit, 59);
  assert.equal(report.outcomes.miss, 1);
  assert.equal(report.thresholdsMet, false);
  Object.assign(form.rows[0], { outcome: 'miss', rank: null, target: null, passage: 'none' });
  const corrected = grade(form);
  assert.equal(corrected.outdated, 1);
  assert.deepEqual(corrected.groups, report.groups);
  assert.equal(corrected.thresholdsMet, true);
});
test('cost and time remain attributable to throttling and failures', () => {
  const form = sample('keyed');
  Object.assign(form.rows[0], {
    outcome: 'throttled',
    rank: null,
    target: null,
    passage: 'none',
    credits: 4,
  });
  const { byOutcome } = grade(form);
  assert.equal(byOutcome.throttled.credits, 4);
  assert.equal(byOutcome.throttled.durationMs.p95, 1);
  assert.equal(byOutcome.hit.calls, 59);
  assert.equal(byOutcome.failed.bytes, 0);
  assert.equal(byOutcome.unverified.tokens, 100);
});

test('a response must exist for every ranked or completed search', () => {
  for (const route of ['guided', 'keyed']) {
    const form = sample(route);
    const row = form.rows[0];
    row.bytes = 0;
    assert.throws(() => grade(form));
    Object.assign(row, { outcome: 'failed', rank: null, target: null, passage: 'none' });
    assert.equal(grade(form).byOutcome.failed.bytes, 0);
  }
});
test('claim counts just below the exact cutoff cannot round up', () => {
  const form = sample('answers');
  // The other 14 answerable rows each have one supported claim.
  Object.assign(form.rows[0], {
    supported: 8_100_000_000_000_008 - 14,
    unsupported: 900_000_000_000_001,
  });
  assert.equal(grade(form).thresholdsMet, false);
  form.rows[0].unsupported--;
  assert.equal(grade(form).thresholdsMet, true);
});

test('zero sends cannot carry a service response, rate-limit result or billing', () => {
  for (const route of ['keyed', 'guided']) {
    const record = sample(route);
    const first = record.rows[0];
    Object.assign(first, {
      outcome: 'throttled',
      calls: 0,
      rank: null,
      target: null,
      passage: 'none',
      credits: 0,
      bytes: 0,
    });
    assert.throws(() => grade(record));
    first.outcome = 'failed';
    assert.throws(() => grade(record));
    first.outcome = 'throttled';
    first.calls = 1;
    assert.equal(grade(record).byOutcome.throttled.calls, 1);
    Object.assign(first, { outcome: 'unavailable', calls: 0 });
    assert.equal(grade(record).byOutcome.unavailable.calls, 0);
    for (const change of [
      { bytes: 1 },
      { credits: 0.5 },
      { truncated: true },
      { outdated: true },
      { duplicateHosts: true },
    ]) {
      const copy = { ...record, rows: [{ ...first, ...change }, ...record.rows.slice(1)] };
      assert.throws(() => grade(copy));
    }
  }
});

test('empty cases cannot inflate the claim allowance', () => {
  const form = sample('answers');
  form.rows[0].unsupported = 2;
  assert.equal(grade(form).thresholdsMet, false);
  for (const row of form.rows.filter(({ id }) => id.startsWith('empty-'))) row.supported = 1000;
  assert.equal(grade(form).thresholdsMet, false);
});

test('preserves revision and public model aliases and refuses incompatible control flags', () => {
  for (const route of ['keyed', 'guided', 'answers']) {
    const form = sample(route);
    form.model = 'qwen3.6:27b';
    const report = grade(form);
    assert.equal(report.model, form.model);
    assert.equal(report.revision, form.revision);
    for (const model of ['a'.repeat(81), 'https://private.example', 'a:b:c', 'tag:', 'user@host'])
      assert.throws(() => grade({ ...form, model }));
    if (route === 'answers') continue;
    const control = form.rows.find(({ id }) => id.startsWith('control-'));
    for (const flag of ['outdated', 'truncated', 'duplicateHosts']) {
      control[flag] = true;
      assert.throws(() => grade(form));
      control[flag] = false;
    }
  }
});
