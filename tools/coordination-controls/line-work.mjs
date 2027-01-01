// Fixed study data. Never run a model response or allow it to supply a path.
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const data = JSON.parse(
  readFileSync(
    new URL('../../docs/roadmap/phases/phase-2.7/uat-2/fixtures/line-work.json', import.meta.url),
    'utf8',
  ),
);
const rows = (tsv) =>
  tsv
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split('\t'));
const sign = (x) => (x > 0 ? '+' + x : String(x));
const ids = (group) => group.map((r) => r.id).join(',');
const integer = { type: 'integer' };
const string = { type: 'string' };

function source(task) {
  if (task === 'S2')
    return rows(data.S2['drawers.tsv']).map(([id, a, b]) => ({
      id,
      expected: Number(a),
      counted: Number(b),
    }));
  if (task !== 'C2') throw Error('Unknown exercise');
  const files = data.C2;
  const stock = new Map(rows(files['stock.tsv']));
  const checks = rows(files['checks.tsv']);
  return rows(files['tickets.tsv']).map(([id, score, age]) => ({
    id,
    score: Number(score),
    age: Number(age),
    parts: Number(stock.get(id)),
    checks: checks.filter(([t]) => t === id).map(([, value]) => value),
  }));
}

function summarize(task, values) {
  if (task === 'S2') {
    const changes = values
      .map((r) => ({ id: r.id, delta: r.counted - r.expected }))
      .filter((r) => r.delta !== 0);
    return (
      changes.map((r) => r.id + ':' + sign(r.delta)).join(',') +
      '|net:' +
      sign(changes.reduce((acc, v) => acc + v.delta, 0))
    );
  }
  const out = [],
    hold = [],
    eligible = [];
  for (const r of values) {
    const unique = new Set(r.checks);
    if (!r.parts || (unique.size === 1 && unique.has('failed'))) out.push(r);
    else if (unique.size !== 1 || !unique.has('clear')) hold.push(r);
    else eligible.push(r);
  }
  eligible.sort((a, b) => b.score - a.score || b.age - a.age || a.id.localeCompare(b.id, 'en'));
  return (
    ids(eligible.slice(0, 2)) +
    '|next:' +
    eligible[2].id +
    '|out:' +
    ids(out) +
    '|hold:' +
    ids(hold)
  );
}

export function lineWork(task, width) {
  if (![1, 2, 20].includes(width)) throw Error('Unknown partition');
  const values = source(task);
  const prefix = task === 'S2' ? 'd' : 't';
  if (
    values.length !== 20 ||
    values.some((v, i) => v.id !== prefix + String(i + 1).padStart(2, '0'))
  )
    throw Error('Invalid source membership');
  const properties =
    task === 'S2'
      ? { id: string, expected: integer, counted: integer }
      : {
          id: string,
          score: integer,
          age: integer,
          parts: integer,
          checks: { type: 'array', items: string },
        };
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['rows'],
    properties: {
      rows: {
        type: 'array',
        items: {
          type: 'object',
          required: Object.keys(properties),
          additionalProperties: false,
          properties,
        },
      },
    },
  };
  const batches = Array.from({ length: width }, (_, i) =>
    values.slice((i * values.length) / width, ((i + 1) * values.length) / width),
  );
  const packets = batches.map((batch) =>
    [
      'Transcribe the supplied rows only. Keep every field, order, repeated check and empty list. Return one JSON object with key "rows". Do not infer missing values.',
      JSON.stringify(batch),
    ].join('\n'),
  );
  function reduce(result) {
    const answers = width === 1 ? [result] : result;
    if (!Array.isArray(answers) || answers.length !== width) return null;
    for (const [i, batch] of batches.entries())
      if (!isDeepStrictEqual(answers[i], { rows: batch })) return null;
    return summarize(
      task,
      answers.flatMap((v) => v.rows),
    );
  }
  return { packets, schema, reduce, expected: summarize(task, values) };
}
