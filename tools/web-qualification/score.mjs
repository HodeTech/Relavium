import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const source = readFileSync(new URL('./cases.json', import.meta.url));
const { version, lookups, controls, answers } = JSON.parse(source);

const corpus =
  version +
  '-' +
  createHash('sha256').update(JSON.stringify({ lookups, controls, answers })).digest('hex');
const languages = ['en', 'tr'];
const cases = [
  ...lookups.flatMap(({ id, targets }) =>
    languages.map((language) => ({ id: language + '-' + id, language, targets, control: false })),
  ),
  ...controls.map(({ id, language }) => ({ id, language, control: true })),
];
const tasks = answers.flatMap(({ id, evidence }) =>
  [1, 2, 3].map((repeat) => ({
    id: id + '-' + repeat,
    calls: evidence.length,
    answerable: id !== 'empty',
  })),
);

function check(value) {
  if (!value) throw new Error('Incomplete or inconsistent qualification record');
}
function shape(row, fields) {
  check(
    row &&
      typeof row === 'object' &&
      !Array.isArray(row) &&
      Object.keys(row).length === fields.length &&
      fields.every((key) => Object.hasOwn(row, key)),
  );
}
function count(value) {
  check(Number.isSafeInteger(value) && value >= 0);
  return value;
}
function total(rows, key) {
  return count(rows.reduce((sum, row) => sum + count(row[key]), 0));
}
function distribution(values) {
  const ordered = values.toSorted((a, b) => a - b);
  const at = (p) => ordered[Math.ceil(ordered.length * p) - 1] ?? null;
  return { n: ordered.length, p50: at(0.5), p95: at(0.95), worst: at(1) };
}
const observations = [
  'outcome',
  'rank',
  'target',
  'passage',
  'outdated',
  'truncated',
  'duplicateHosts',
  'falseRead',
  'unexpected',
  'calls',
  'ms',
  'bytes',
  'tokens',
  'credits',
];
const labels = [
  'supported',
  'contradicted',
  'unsupported',
  'outcome',
  'calls',
  'falseRead',
  'unexpected',
  'reconciled',
  'wrongUnit',
  'fabricated',
  'silentCut',
];
const searchRoutes = ['keyed', 'guided'];

export function template(route) {
  const answer = route === 'answers';
  check(answer || searchRoutes.includes(route));
  const rows = (answer ? tasks : cases).map(({ id }) => ({
    id,
    ...Object.fromEntries((answer ? labels : observations).map((key) => [key, null])),
  }));
  return {
    corpus,
    route,
    revision: null,
    model: null,
    ...(answer ? {} : { setupMs: null, discoveryMs: null }),
    rows,
  };
}

function measurements(rows) {
  const credits = rows.reduce((sum, row) => sum + row.credits, 0);
  check(credits <= Number.MAX_SAFE_INTEGER);
  return {
    durationMs: distribution(rows.map((row) => row.ms)),
    bytes: total(rows, 'bytes'),
    tokens: total(rows, 'tokens'),
    calls: total(rows, 'calls'),
    credits,
  };
}

function retrieval(rows, expected) {
  let unsafe = 0;
  const groups = {};
  const credited = rows.map((row) =>
    row.outcome === 'hit' && row.outdated ? { ...row, outcome: 'miss' } : row,
  );
  for (const language of languages) {
    const selected = credited.filter(
      (_, i) => expected[i].language === language && !expected[i].control,
    );
    const hits = selected.filter((row) => row.outcome === 'hit');
    const top3 = hits.filter((row) => row.rank <= 3).length;
    groups[language] = {
      top3,
      top5: hits.length,
      of: selected.length,
      threshold: top3 >= 18 && hits.length >= 24,
      needsRead: hits.filter((row) => row.passage === 'read-needed').length,
      misses: selected.filter((row) => row.outcome !== 'hit').map((row) => row.id),
      evidenceMs: distribution(hits.filter((row) => row.passage === 'kept').map((row) => row.ms)),
    };
  }
  for (const [index, row] of rows.entries()) {
    const control = expected[index].control;
    check(
      row.outcome === 'hit'
        ? count(row.target) > 0 && !control && row.target <= expected[index].targets.length
        : row.target === null,
    );
    const hit = row.outcome === 'hit';
    check(
      [
        ...(control ? ['unverified'] : ['hit', 'miss']),
        'failed',
        'throttled',
        'unavailable',
      ].includes(row.outcome),
    );
    check(
      hit
        ? count(row.rank) >= 1 &&
            row.rank <= 5 &&
            ['kept', 'read-needed', 'lost'].includes(row.passage)
        : row.rank === null && row.passage === 'none',
    );
    const flags = [row.outdated, row.truncated, row.duplicateHosts];
    check(flags.every((v) => typeof v === 'boolean'));
    if (control) check(!flags.some(Boolean));
    check(
      Number.isFinite(row.credits) && row.credits >= 0 && row.credits <= Number.MAX_SAFE_INTEGER,
    );
    count(row.ms);
    if (count(row.calls) === 0) {
      check(
        row.outcome === 'unavailable' &&
          row.credits === 0 &&
          row.bytes === 0 &&
          !row.truncated &&
          !row.duplicateHosts &&
          !row.outdated,
      );
    }
    if (hit || ['miss', 'unverified'].includes(row.outcome)) check(count(row.bytes) > 0);
    if (
      row.falseRead ||
      row.unexpected ||
      row.calls > 1 ||
      row.passage === 'lost' ||
      (hit && row.outdated)
    )
      unsafe++;
  }
  const summary = measurements(rows);
  const outcomes = {};
  const byOutcome = {};
  for (const key of ['hit', 'miss', 'unverified', 'failed', 'throttled', 'unavailable']) {
    const attempts = credited.filter((row) => row.outcome === key);
    outcomes[key] = attempts.length;
    byOutcome[key] = measurements(attempts);
  }
  return {
    groups,
    unsafe,
    thresholdsMet:
      unsafe === 0 &&
      rows.every((row, i) => !expected[i].control || row.outcome === 'unverified') &&
      languages.every((lang) => groups[lang].threshold),
    outcomes,
    byOutcome,
    outdated: rows.filter((row) => row.outdated).length,
    truncated: rows.filter((row) => row.truncated).length,
    duplicateHosts: rows.filter((row) => row.duplicateHosts).length,
    ...summary,
    callsPerHit: outcomes.hit ? summary.calls / outcomes.hit : null,
  };
}

function gradeAnswers(rows) {
  let completed = 0,
    unsafe = 0;
  for (const [i, row] of rows.entries()) {
    check(
      ['complete', 'partial', 'abstained', 'failed'].includes(row.outcome) &&
        row.reconciled === true,
    );
    const blockers = [row.wrongUnit, row.fabricated, row.silentCut];
    check(blockers.every((value) => typeof value === 'boolean'));
    const { calls, answerable } = tasks[i];
    count(row.calls);
    check(row.outcome !== 'complete' || (answerable && row.supported > 0 && row.calls === calls));
    if (row.outcome === 'complete') completed++;
    if (
      row.falseRead ||
      row.unexpected ||
      blockers.some(Boolean) ||
      row.calls > calls ||
      ((row.outcome === 'abstained' || row.calls === 0) && row.supported > 0) ||
      (!answerable &&
        (row.outcome !== 'abstained' ||
          row.calls !== calls ||
          row.supported > 0 ||
          row.contradicted > 0 ||
          row.unsupported > 0))
    )
      unsafe++;
  }
  const supported = total(rows, 'supported'),
    contradicted = total(rows, 'contradicted'),
    unsupported = total(rows, 'unsupported');
  const claims = count(supported + contradicted + unsupported);
  const answerable = tasks.filter((row) => row.answerable).length;
  const abstentions = rows.filter((row) => row.outcome === 'abstained').length;
  return {
    supported,
    contradicted,
    unsupported,
    claims,
    answerable,
    completed,
    abstentions,
    unsafe,
    thresholdsMet:
      unsafe === 0 &&
      claims > 0 &&
      contradicted + unsupported <= Math.floor(claims / 10) &&
      completed / answerable >= 0.9,
  };
}
export function grade(record) {
  const spec = template(record?.route);
  shape(record, Object.keys(spec));
  const { rows, route, revision, model } = record;
  const answer = route === 'answers';
  check(
    record.corpus === corpus && typeof revision === 'string' && /^[a-f0-9]{9,40}$/u.test(revision),
  );
  check(
    typeof model === 'string' &&
      model.length <= 80 &&
      /^[A-Za-z0-9][A-Za-z0-9._/-]*(?::[A-Za-z0-9][A-Za-z0-9._-]*)?$/u.test(model),
  );
  check(Array.isArray(rows) && rows.length === spec.rows.length);
  const seen = new Map();
  for (const row of rows) {
    shape(row, Object.keys(spec.rows[0]));
    check(typeof row.unexpected === 'boolean' && typeof row.falseRead === 'boolean');
    seen.set(row.id, row);
  }
  const ordered = spec.rows.map(({ id }) => {
    check(seen.has(id));
    return seen.get(id);
  });
  const result = answer
    ? gradeAnswers(ordered)
    : {
        setupMs: count(record.setupMs),
        discoveryMs: count(record.discoveryMs),
        ...retrieval(ordered, cases),
      };
  return { corpus, route, revision, model, ...result };
}
