import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { deepEqual, equal, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { study, revisionPackets } from './project-cases.mjs';
import { challenge, compare, ballot, rationale, voteSchema } from './receipt-audit.mjs';
import { rehearsal, reviewMessage } from './diagnostic-rehearsal.mjs';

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
    const [inputRate, outputRate] = r.effort === 'native' ? [100, 500] : [15, 60];
    for (const pair of r.tokens)
      ok(pair.length === 2 && pair.every((t) => Number.isSafeInteger(t) && t >= 0));
    equal(
      r.cost,
      r.tokens.reduce((n, [i, o]) => n + i * inputRate + o * outputRate, 0),
    );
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
test('a caller cannot change the grading dimensions or another reader schema', () => {
  const task = study(1, 0, 1);
  const { contract, verification } = task.schema.properties;
  contract.required.length = 0;
  contract.properties.count.type = 'string';
  deepEqual(verification, study(2, 0, 4).schema);
  deepEqual(verification.required, ['action', 'count']);
  equal(verification.properties.count.type, 'integer');
  throws(() => {
    voteSchema.required.length = 0;
  });
  throws(() => {
    voteSchema.properties.time.type = 'string';
  });
  deepEqual(compare(challenge()[0].record, {}, {}).votes, [null, null]);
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
test('separate agreement on the verdict from the actual reason', () => {
  const rows = evidence('receipt-audit');
  for (const [model, hits] of [
    ['deepseek-flash', 3],
    ['claude-haiku-4-5', 1],
  ]) {
    const subset = rows.filter(
      (r) => r.model === model && rationale(r.label, r.vote) !== 'outside subset',
    );
    equal(subset.length, 13);
    equal(subset.filter((r) => r.assessment === 'matches').length, 11);
    equal(subset.filter((r) => rationale(r.label, r.vote) === 'exact').length, hits);
    ok(
      subset.some(
        (r) => r.assessment === 'matches' && rationale(r.label, r.vote) === 'missed cause',
      ),
    );
  }
});
test('count task variation separately from label changes', () => {
  const counts = Array.from(
    { length: 12 },
    (_, i) =>
      new Set(
        Array.from({ length: 5 }, (_, s) =>
          hash(study(i + 1, s, 4).packets.map((p) => p.replace(/Revision [0-9]+/u, 'Revision'))),
        ),
      ).size,
  );
  deepEqual(counts, [5, 5, 5, 3, 5, 5, 5, 3, 1, 3, 3, 1]);
});
for (const edition of ['original', 'bound']) {
  test(
    'all four sources, their order, the displayed review and final decision are bound together · ' +
      edition,
    () => {
      const bound = edition === 'bound';
      const rows = evidence(bound ? 'diagnostic-bound' : 'diagnostic-rehearsal');
      equal(rows.length, 10);
      equal(new Set(rows.map((r) => r.hash)).size, 10);
      equal(sum(rows, 'cost'), bound ? 851885 : 851285);
      for (const r of rows) {
        const { workflow, inputs, assess, report, authorized } = rehearsal(
          r.seed,
          r.model,
          edition,
        );
        equal(hash([workflow, inputs]), r.hash);
        const ids = workflow.workflow.agents.map((a) => a.id);
        equal(ids.length, 4);
        deepEqual(r.receipts.map((e) => e.node).sort(), [...ids].sort());
        ok(
          r.receipts.every((e) => e.model === r.model && e.priced && e.cost > 0 && e.attempt === 1),
        );
        equal(sum(r.receipts, 'cost'), r.cost);
        ok(r.closed && r.settled && r.pass && r.end === 'run:completed');
        const output = r.observations;
        const text = reviewMessage(output);
        const decision = authorized ? 'approved' : 'rejected';
        const fresh = assess(output, text);
        deepEqual(fresh, { exact: true, preview: true, decision });
        // The original screen only checked the inclusion of every line.
        // Only the second series binds the complete displayed message.
        deepEqual(r.gates, [bound ? { ...fresh, displayed: hash(text) } : fresh]);
        equal(assess(output, text + '\nsummary invalid').decision, 'rejected');
        equal(assess(output, text.replace('Accept', 'Reject')).decision, 'rejected');
        ok(Object.isFrozen(report));
        throws(() => {
          report.missing = -1;
        });
        deepEqual(r.final, { decision, report: authorized ? report : null });
        equal(assess(output, '').decision, 'rejected');
        equal(assess({ ...output, join: output.join.toReversed() }, text).decision, 'rejected');
        equal(
          assess({ ...output, summary: { ...report, missing: -1 } }, text).decision,
          'rejected',
        );
        const stale = globalThis.structuredClone(output);
        stale.migration.revision--;
        equal(assess(stale, text).decision, 'rejected');
      }
    },
  );
}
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

test('the installed controls cover both entry points and the native probe counts reconcile', () => {
  const matrix = evidence('installed-operations');
  equal(matrix.length, 32);
  for (const source of ['9783f7910', '426b43b88']) {
    for (const home of [false, true])
      for (const repair of [false, true])
        for (const size of [6, 20, 100, 200]) {
          const selected = matrix.filter(
            (r) => r.source === source && r.home === home && r.repair === repair && r.size === size,
          );
          equal(selected.length, 1);
          if (size === 6) equal(selected[0].attempts, repair ? 7 : 6);
          else ok(selected[0].elapsed > 0 && selected[0].elapsed <= 60_000);
        }
  }
  const profiles = evidence('home-admission');
  equal(profiles.length, 3);
  const old = evidence('window-local').filter((row) => row.sample === 'timing');
  for (const p of profiles) {
    const prior = old.find((row) => p.host === row.host && p.size === row.size);
    ok(p.complete && p.http === 0 && p.ms >= p.storeMs && p.storeMs > 0);
    equal(prior.storeReads - p.storeReads, p.host === 'cli' ? 0 : p.size === 20 ? 2279 : 11373);
  }
});

test('retain the two standalone timing investigations and their original results', () => {
  const samples = evidence('installed-timing-rechecks');
  const matrix = evidence('installed-operations');
  equal(samples.length, 6);
  for (const size of [20, 200]) {
    const original = matrix.find(
      (r) => r.source === '426b43b88' && !r.home && r.size === size && r.repair === (size === 20),
    );
    const baseline = size === 20 ? 2747 : 26078;
    ok(original.elapsed > baseline * 1.25);
    const rows = samples.filter((r) => r.size === size);
    deepEqual(
      rows.map((r) => r.source),
      ['426b43b88', '426b43b88', 'd43d54038'],
    );
    for (const r of rows) {
      equal(r.home, false);
      equal(r.repair, size === 20);
      equal(r.children, size + Number(r.repair));
      equal(r.requests, r.children * 2);
      equal(r.reads, size * 5 + (r.repair ? 4 : 0));
      equal(r.observations, size * 5);
      equal(r.microcents, r.requests * 350);
      equal(r.cost, r.microcents);
      equal(r.readerCost, r.cost);
      ok(r.elapsed > 0 && r.elapsed <= 60_000);
    }
  }
});

test('keep the withheld Home trial and every priced request in the installed series', () => {
  const rows = evidence('live-operations');
  equal(rows.length, 14);
  const expected = new Set();
  for (const host of ['home', 'cli']) {
    for (const cohort of [1, 2]) {
      expected.add([cohort, 6, 'clean', host].join('/'));
      expected.add([cohort, 20, 'clean', host].join('/'));
      expected.add([cohort, 20, 'repair', host].join('/'));
    }
    expected.add([3, 100, 'repair', host].join('/'));
  }
  for (const row of rows) {
    const { size, mode, host, cohort, first, last, verified, attempts, calls, cost } = row;
    const key = [cohort, size, mode, host].join('/');
    ok(expected.delete(key), key);
    equal(row.passAll, key !== '1/20/repair/home');
    equal(row.pending + row.unknown + row.held, 0);
    ok(cost > 0 && Number.isSafeInteger(cost) && row.ms > 0);
    if (size === 6) {
      ok(row.agrees && row.passAll && attempts === 6 && verified === 6 && calls === 7);
      continue;
    }
    equal(cost, last.cost);
    equal(verified, last.verified);
    equal(attempts, last.attempts);
    equal(calls, last.requests);
    equal(calls, attempts * 2);
    equal(last.observations, 5 * verified);
    equal(row.passAll, last.complete);
    ok(!first.storageFailed && !last.storageFailed && !first.unknown && !last.unknown);
    const missing = mode === 'clean' ? 0 : size === 20 ? 2 : 4;
    equal(first.attempts, size - missing);
    equal(first.reads, 5 * first.attempts - missing);
    equal(first.bad.filter((r) => r[1] === 'missing' && r[2] === 5).length, missing);
    if (!row.passAll) {
      equal(first.canRepair, false);
      equal(first.cost, last.cost);
      equal(first.attempts, attempts);
      equal(first.verified, verified);
      ok(first.bad.some((r) => r[1] === 'disputed'));
      continue;
    }
    equal(first.canRepair, missing > 0);
    equal(first.verified, size - 2 * missing);
    equal(attempts, size + missing);
    equal(verified, size);
    equal(last.reads, 5 * size + 4 * missing);
    deepEqual(last.bad, first.bad);
  }
  equal(expected.size, 0);
  const failed = rows.find((r) => r.cohort === 1 && r.host === 'home' && r.mode === 'repair');
  equal(failed.passAll, false);
  equal(failed.verified, 15);
  equal(failed.calls, 36);
  equal(sum(rows, 'cost'), 4061253);
  equal(sum(rows, 'calls'), 772);
});
