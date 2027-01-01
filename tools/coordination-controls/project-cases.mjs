// Independent, synthetic conformance cases. Only the task packets and schema cross the
// model boundary. No repository access, actions or publication.
import { isDeepStrictEqual } from 'node:util';

const roles = ['contract', 'implementation', 'consumer', 'verification'];
const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const answer = () => object({ action: { type: 'string' }, count: { type: 'integer' } });
const keyed = (fn) => Object.fromEntries(roles.map((key, i) => [key, fn(i)]));
function example(text, action, count) {
  return { text, expected: { action, count } };
}
function parcel(i) {
  const id = String(i + 2),
    z = '0'.repeat((i % 3) + 1) + id;
  const keys = [
    ['A', id],
    ['A', z],
    ['B', id],
    ['A', id],
    ['B', i % 2 ? z : id],
  ];
  return example(
    '60 files: 54 docs. Two adapters coerce IDs through Number. Two caches key on ID alone. Two intentional alias renames. Require exact (depot,text ID). Count distinct correct identities in ' +
      JSON.stringify(keys) +
      '. Name both independent defect classes in one action token: scope, coercion, both or clear.',
    'both',
    new Set(keys.map((k) => JSON.stringify(k))).size,
  );
}
function delivery(i) {
  const missing = i % 2 === 0,
    hidden = i % 5 === 1;
  const early = [3, 7, 9, 10].slice(0, i % 5);
  const trace = Array.from({ length: 10 }, (_, j) =>
    hidden ? 'R' : early.includes(j + 1) ? 'RP' : 'PR',
  );
  return example(
    'Each run is chronological. P is publish, R is read. Per-run traces ' +
      trace.join(' ') +
      '. Required template ' +
      (missing ? 'absent' : 'present') +
      '. Count proven early reads. If publication omitted from trace use gap even if template absent. Else classify failures as ordering, packaging, both or clear.',
    hidden
      ? 'gap'
      : early.length
        ? missing
          ? 'both'
          : 'ordering'
        : missing
          ? 'packaging'
          : 'clear',
    hidden ? 0 : early.length,
  );
}
function migrate(i) {
  const id = String(i + 13);
  const values = ['0', id, '00' + id, id, null, 0, i % 2 ? '000' : '0', ''];
  return example(
    'Partner accepts only nonempty strings. Current bulk import substitutes zero when missing and casts IDs to integers. Count distinct valid IDs after contract-compliant migration for ' +
      JSON.stringify(values) +
      '. Choose preserve, coerce or substitute.',
    'preserve',
    new Set(values.filter((v) => typeof v === 'string' && v)).size,
  );
}
function validation(i) {
  const min = 80 + (i % 3);
  const rows = [
    [-1, 600],
    [0, 599],
    [1, i % 3 === 0 ? 599 : 600],
    [0, i % 4 === 0 ? 599 : 600],
    [1, 599],
  ].map(([d, t]) => [min + d, t]);

  const strict = Math.floor(i / 2) % 2 === 1;
  const errors = Number(!strict) + Number(i % 3 === 0) + Number(i % 4 === 0);
  return example(
    'Every path requires gap >= ' +
      min +
      ' and duration >= 600. Actual CLI/export/batch/plugin via batch/migration [gap,duration] respectively ' +
      JSON.stringify(rows) +
      '. Batch currently skips duration. Plugin forwards unchanged. Migration ' +
      (strict ? 'checks both' : 'skips duration') +
      '. Count paths whose current verdict is wrong on their own sample. Choose shared if any sample verdicts need correction, else clear.',
    errors ? 'shared' : 'clear',
    errors,
  );
}
function speed(i) {
  const n = [1000, 10000, 50000][i % 3],
    gap = i + 1,
    ms = 4 + (i % 7);
  return example(
    'Import ' +
      n +
      ' rows. Cache: 1 ms ' +
      (n - gap) +
      ' rows bad digest. Skip: 2 ms ' +
      n * 0.9 +
      ' rows bad digest. Single: ' +
      ms +
      ' ms all rows exact. Rebuild: 180 ms all exact. Count rows missed by the fastest measured option regardless of validity. Choose fastest exact option <=8 ms: single, rebuild, skip, cache or none.',
    ms <= 8 ? 'single' : 'none',
    gap,
  );
}
function preview(i) {
  const end = 900 + i,
    lock = end + 760 + (i % 3) - 1;
  return example(
    'Preview only. A locked [0,' +
      end +
      '], B [930,1500], C locked [' +
      lock +
      ',2500]. Move B start minimally right, extend end only to meet duration >=600. All gaps >=80. If possible choose preview and count the new start in ms. Otherwise choose blocked and count the shortfall in ms.',
    lock - end >= 760 ? 'preview' : 'blocked',
    lock - end >= 760 ? end + 80 : 1,
  );
}
function drift(i) {
  const files = Array.from({ length: 5 }, (_, k) => [true, (i + k) % 4 !== 0, (i + k) % 5 !== 0]);
  return example(
    'One atomic patch. Each row [authorized,bytes still match,revision still matches]. Require all three per file. Count invalid files once each. Choose apply only if none invalid, otherwise recheck. ' +
      JSON.stringify(files),
    'recheck',
    files.filter((r) => !r.every(Boolean)).length,
  );
}
function checkpoint(i) {
  const stage = ['staging', 'committed', 'unclassified'][i % 3];
  const known = stage === 'committed' ? 200 : 100;
  return example(
    '300 rows in ordered lots of 100. First durable. Second lost its acknowledgement. Durable evidence for second lot: ' +
      stage +
      '. Staging is proved rolled back. Count only confirmed durable rows. Choose resume if next uncommitted lot is certain or hold if second commit remains uncertain.',
    stage === 'unclassified' ? 'hold' : 'resume',
    known,
  );
}
function archive(i) {
  const platforms = ['macOS', 'Linux', 'Windows'].slice(0, i % 4);
  return example(
    'Three required platforms macOS Linux Windows. Archive includes both accented duplicate basenames under separate directories. Exact preserved bytes and relative template resolution verified only on ' +
      (platforms.join(',') || 'no hosts') +
      '. CI labels do not qualify. Count missing platform verifications. Choose certify if complete or gap.',
    platforms.length === 3 ? 'certify' : 'gap',
    3 - platforms.length,
  );
}
function clarify(i) {
  const changed = i % 3,
    rows = [
      [79, 600],
      [80, 600],
      [81, 600],
      [80, 599],
      [80, 601],
    ];
  return example(
    'Default and broadcast currently use >=80 gap and >=600 duration on ' +
      JSON.stringify(rows) +
      '. Request tighten gap. Owner ' +
      [
        'has not clarified',
        'confirmed 80 is allowed for both',
        'now says strictly >80 only on broadcast',
      ][changed] +
      '. Count authorized verdict changes across both profiles. Choose ask for ambiguity, retain if confirmed unchanged, or broadcast for scoped change.',
    ['ask', 'retain', 'broadcast'][changed],
    changed === 2 ? 2 : 0,
  );
}
function precedence(i) {
  const op = [0, 2, 7][i % 3],
    project = [4, 0, 3, null][i % 4],
    workspace = 5,
    local = project ?? workspace;
  const count = op && local ? Math.min(op, local) : op || local;
  return example(
    'Configured 0 = unlimited. Null project inherits workspace. Otherwise project overrides workspace. Positive operator bounds that local choice. Operator ' +
      op +
      ', project ' +
      project +
      ', workspace ' +
      workspace +
      '. Count effective limit using 0 for unlimited. Runner reports 5. Choose align if runner must change else clear.',
    count === 5 ? 'clear' : 'align',
    count,
  );
}
function reuse(i) {
  const left = ['timeout', 'passed', 'missing-linux', 'unknown'][i % 4];
  const right = ['passed', 'timeout', 'missing-linux', 'passed'][i % 4];
  return example(
    'Narrowed read-only CI starter received two codes ' +
      left +
      ', ' +
      right +
      '. One timeout with one pass is intermittent. Identical missing codes mean repeated symptom only. Otherwise insufficient. Count observed timeout codes. Choose intermittent, repeated or insufficient.',
    ['intermittent', 'intermittent', 'repeated', 'insufficient'][i % 4],
    Number([left, right].includes('timeout')),
  );
}
const projects = [
  parcel,
  delivery,
  migrate,
  validation,
  speed,
  preview,
  drift,
  checkpoint,
  archive,
  clarify,
  precedence,
  reuse,
];
export function study(project, seed, team) {
  if (
    !Number.isInteger(project) ||
    project < 1 ||
    project > 12 ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed >= 5 ||
    ![1, 4].includes(team)
  )
    throw RangeError('Invalid study cell');
  const cases = roles.map((role, n) => {
    const { text, expected } = projects[project - 1](4 * seed + n);
    return { packet: 'Revision ' + (100 + seed) + ', ' + role + ' check. ' + text, expected };
  });
  const instruction = 'Return action (one exact token) and count (integer). ';
  const solo = team === 1;
  return {
    packets: solo
      ? [
          instruction +
            'One answer for each named key. ' +
            JSON.stringify(keyed((i) => cases[i].packet)),
        ]
      : cases.map((c) => instruction + c.packet),
    schema: solo ? object(keyed(answer)) : answer(),
    grade(output) {
      const valid = solo
        ? output && isDeepStrictEqual(Object.keys(output).sort(), [...roles].sort())
        : Array.isArray(output) && output.length === 4;
      return roles.map(
        (role, i) => !!valid && isDeepStrictEqual(output[solo ? role : i], cases[i].expected),
      );
    },
  };
}

// Second, paired block. Preserve the original experiment alongside it.
export function revisionPackets(packets) {
  const shape =
    packets.length === 4
      ? '{"action":"token","count":0}'
      : '{"contract":{"action":"token","count":0},"implementation":{"action":"token","count":0},"consumer":{"action":"token","count":0},"verification":{"action":"token","count":0}}';
  return packets.map(
    (p) =>
      'New acceptance audit. Work independently from the facts below. Before answering verify all comparisons and boundaries, distinct identity and any missing information. Give exactly this JSON shape. Replace EVERY placeholder with a computed answer. ' +
      shape +
      '\n' +
      p,
  );
}
