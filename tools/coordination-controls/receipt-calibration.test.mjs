import { readFileSync } from 'node:fs';
import { equal } from 'node:assert/strict';
import { test } from 'node:test';
import { accepts, controls } from './receipt-calibration.mjs';

for (const { label, expected, record } of controls()) {
  test('anonymous receipt · ' + label, () => equal(accepts(record), expected));
}
test('malformed receipt and wrong primitive types cannot grant acceptance', () => {
  const [{ record }] = controls();
  for (const row of [
    null,
    {},
    ...[
      { permission: 'true' },
      { permission: 1 },
      { elapsed: -1 },
      { elapsed: 0.5 },
      { expires: '92' },
      { attempts: ['skip', 'ok'] },
      { response: 42 },
      { response: {} },
    ].map((patch) => ({ ...record, ...patch })),
  ])
    equal(accepts(row), false);
});

test('every vote maps back to the original anonymous control, including mistakes', () => {
  const file = new URL(
    '../../docs/roadmap/phases/phase-2.7/uat-2/evidence/receipt-raters.jsonl',
    import.meta.url,
  );
  const rows = readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  const cases = controls();
  equal(rows.length, 2 * cases.length);
  for (const [i, row] of rows.entries()) equal(row.order, i + 1);
  for (const [model, effort, cost, hits] of [
    ['deepseek-flash', 'off', 85905, 22],
    ['claude-haiku-4-5', 'native', 1111400, 20],
  ]) {
    const votes = rows.filter((row) => row.model === model);
    equal(votes.length, cases.length);
    for (const { label, record } of cases) {
      const [vote] = votes.filter((row) => row.label === label);
      equal(vote.effort, effort);
      equal(vote.calls, 1);
      equal(vote.correct, accepts(record));
      equal(typeof vote.vote, 'boolean');
      equal(vote.agrees, vote.vote === vote.correct);
      equal(Number.isSafeInteger(vote.cost) && vote.cost > 0, true);
    }
    equal(votes.filter((r) => r.agrees).length, hits);
    equal(
      votes.reduce((sum, r) => sum + r.cost, 0),
      cost,
    );
  }
});
