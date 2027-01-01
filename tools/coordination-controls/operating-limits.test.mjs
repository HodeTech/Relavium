import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deepEqual, equal, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { study, revisionPackets } from './project-cases.mjs';
import { challenge, compare, ballot } from './receipt-audit.mjs';
import { rehearsal } from './diagnostic-rehearsal.mjs';

const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
function evidence(file) {
  return readFileSync(
    new URL(
      '../../docs/roadmap/phases/phase-2.7/uat-2/evidence/' + file + '.jsonl',
      import.meta.url,
    ),
    'utf8',
  )
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s));
}
const sum = (rows, field) => rows.reduce((n, r) => n + r[field], 0);
const complete = (row) => row.marks.every(Boolean);

test('match both layouts against their own sealed packets, calls and observations', () => {
  const rows = evidence('project-checks');
  equal(rows.length, 356);
  const seen = new Set();
  for (const r of rows) {
    const { project, seed, team, effort } = r;
    const key = [project, seed, team, effort].join('/');
    ok(!seen.has(key));
    seen.add(key);
    ok(['native', 'low', 'off'].includes(effort));
    equal(r.model, effort === 'native' ? 'claude-haiku-4-5' : 'deepseek-flash');
    if (effort !== 'off') ok(project !== 3 || seed !== 2);
    const { packets, grade } = study(project, seed, team);
    equal(r.input, hash(effort === 'off' ? packets : revisionPackets(packets)));
    deepEqual(r.marks, grade(r.output));
    equal(r.calls, r.tokens.length);
    equal(r.calls + r.unknown, r.started.length);
    equal(new Set(r.started).size, r.started.length);
    ok(r.started.every((i) => Number.isInteger(i) && i >= 1 && i <= team));
    ok(r.cost > 0 && Number.isSafeInteger(r.cost));
    equal(r.terminal, r.output ? 'complete' : 'validation');
    if (r.output) equal(r.calls, team);
    const held = key === '3/2/4/off';
    equal(r.unknown, Number(held));
    equal(r.held, held ? 9200000 : 0);
    if (held) equal(r.output, null);
  }
  equal(sum(rows, 'calls'), 885);
  equal(sum(rows, 'cost'), 31924255);
  for (const [effort, one, four] of [
    ['off', 10, 10],
    ['low', 51, 38],
    ['native', 14, 2],
  ]) {
    const data = rows.filter((r) => r.effort === effort);
    equal(data.filter((r) => r.team === 1 && complete(r)).length, one);
    equal(data.filter((r) => r.team === 4 && complete(r)).length, four);
  }
  const failed = rows.filter((r) => r.effort === 'low' && !r.output);
  equal(failed.length, 5);
  ok(failed.every((r) => r.project === 4 && r.team === 4 && r.tokens.at(-1)[1] === 4096));
});
test('distinct roles cannot substitute a duplicate, missing or extra answer', () => {
  const solo = study(12, 0, 1),
    team = study(12, 0, 4);
  const rows = ['intermittent', 'intermittent', 'repeated', 'insufficient'].map((action, i) => ({
    action,
    count: Number(i < 2),
  }));
  const correct = Object.fromEntries(
    ['contract', 'implementation', 'consumer', 'verification'].map((k, i) => [k, rows[i]]),
  );
  ok(solo.grade(correct).every(Boolean));
  ok(team.grade(rows).every(Boolean));
  ok(!team.grade(rows.slice(1)).some(Boolean));
  ok(!solo.grade({ ...correct, extra: {} }).some(Boolean));
  deepEqual(team.grade([...rows.slice(0, 3), rows[1]]), [true, true, true, false]);
  throws(() => study(13, 0, 1));
  throws(() => study(1, 5, 1));
  throws(() => study(1, 0, 20));
});
test('votes cannot replace deterministic evidence or silently accept missing ballots', () => {
  const cases = challenge();
  const rows = evidence('receipt-audit');
  equal(rows.length, 64);
  equal(sum(rows, 'cost'), 2427691);
  equal(new Set(cases.map((c) => hash(ballot(c.record)))).size, 32);
  const models = ['deepseek-flash', 'claude-haiku-4-5'];
  const orders = models.map((model) =>
    rows
      .filter((r) => r.model === model)
      .map((r) => r.order)
      .sort((a, b) => a - b),
  );
  deepEqual(
    orders[0],
    Array.from({ length: 32 }, (_, i) => i),
  );
  deepEqual(orders[0], orders[1]);
  let reviews = 0;
  for (const { record, expected, label } of cases) {
    const pair = rows.filter((r) => r.label === label);
    deepEqual(
      pair.map((r) => r.model),
      models,
    );
    ok(pair.every((r) => r.input === hash(ballot(record)) && r.cost > 0));
    const result = compare(record, pair[0].vote, pair[1].vote);
    equal(result.verified, expected, label);
    deepEqual(
      result.assessments,
      pair.map((v) => v.assessment),
    );
    reviews += Number(result.review);
    deepEqual(compare(record, {}, null).votes, [null, null]);
  }
  equal(reviews, 11);
});
test('all four sources, their order, the displayed review and final decision are bound together', () => {
  const rows = evidence('diagnostic-rehearsal');
  equal(rows.length, 10);
  equal(new Set(rows.map((r) => r.hash)).size, 10);
  equal(sum(rows, 'cost'), 851285);
  for (const r of rows) {
    const { workflow, inputs, assess, report, authorized } = rehearsal(r.seed, r.model);
    equal(hash([workflow, inputs]), r.hash);
    const ids = workflow.workflow.agents.map((a) => a.id);
    equal(ids.length, 4);
    deepEqual(r.receipts.map((e) => e.node).sort(), [...ids].sort());
    ok(r.receipts.every((e) => e.model === r.model && e.priced && e.cost > 0 && e.attempt === 1));
    equal(sum(r.receipts, 'cost'), r.cost);
    ok(r.closed && r.settled && r.pass && r.end === 'run:completed');
    const output = r.observations;
    const text = [...ids, 'summary']
      .map((id) => id + ' ' + JSON.stringify(output[id], null, 2))
      .join('\n');
    const decision = authorized ? 'approved' : 'rejected';
    deepEqual(r.gates, [assess(output, text)]);
    deepEqual(r.gates, [{ exact: true, preview: true, decision }]);
    deepEqual(r.final, { decision, report: authorized ? report : null });
    equal(assess(output, '').decision, 'rejected');
    equal(assess({ ...output, join: output.join.toReversed() }, text).decision, 'rejected');
    equal(assess({ ...output, summary: { ...report, missing: -1 } }, text).decision, 'rejected');
    const stale = globalThis.structuredClone(output);
    stale.migration.revision--;
    equal(assess(stale, text).decision, 'rejected');
  }
});
test('project controls distinguish incomplete shortcuts from an equal-work speedup', () => {
  const results = evidence('project-rechecks');
  const samples = results.filter((r) => r.id === 'N05');
  equal(samples.length, 24);
  for (const warm of [true, false])
    for (const n of [1000, 10000, 50000]) {
      const measured = samples.filter((r) => r.warm === warm && r.n === n);
      deepEqual(
        measured.filter((r) => r.exact && r.work === n).map((r) => r.mode),
        ['rebuild', 'single'],
      );
      deepEqual(
        measured.filter((r) => !r.exact && r.work < n).map((r) => r.mode),
        ['skip', 'stale'],
      );
    }
  const interrupted = results.filter((r) => r.id === 'N08');
  deepEqual(
    interrupted.map((r) => r.count),
    [100, 100, 200],
  );
  ok(interrupted.every((r) => r.appliedOnce === 300));
});
