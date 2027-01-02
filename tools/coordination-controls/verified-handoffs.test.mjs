import { createHash } from 'node:crypto';
import { deepEqual, equal, ok } from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const directory = new URL('../../docs/roadmap/phases/phase-2.7/uat-2/', import.meta.url);
const read = (file) => readFileSync(new URL(file, directory), 'utf8');
const rows = (name) =>
  read('evidence/' + name + '.jsonl')
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
const plan = JSON.parse(read('fixtures/queue-review.json'));
const sum = (numbers) => numbers.reduce((a, b) => a + b, 0);
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
};

// Recompute the key independently of the exporter and the model.
function rank({ data, minimum, labels }) {
  const source = data.split(' ').map((token) => {
    const [id, revision, total, done, state] = token.split('-');
    return { id, revision: Number(revision), balance: Number(total) - Number(done), state };
  });
  const latest = [];
  for (const label of labels)
    for (const suffix of [1, 2, 3]) {
      const versions = source
        .filter((row) => row.id === label + suffix)
        .sort((a, b) => b.revision - a.revision);
      ok(versions.length && versions[0].revision !== versions[1]?.revision);
      latest.push(versions[0]);
    }
  return latest
    .filter((row) => row.state === 'open' && row.balance >= minimum)
    .sort((a, b) => b.balance - a.balance || a.id.localeCompare(b.id, 'en'))
    .slice(0, 3)
    .map((row) => row.id + '=' + row.balance)
    .join('|');
}

test('two source keys and 30 distinct team and effort cells precede the controls', () => {
  const { cases, cells, hashes, profiles } = plan;
  equal(cases.length, 2);
  for (const example of cases) equal(rank(example), example.answer);
  const expected = cases.flatMap((_, index) =>
    [1, 2, 4].flatMap((width) => Object.keys(profiles).map((mode) => [index, width, mode].join())),
  );
  deepEqual(cells.map((cell) => cell.join()).sort(), expected.sort());
  equal(cells.length, 30);
  equal(new Set(hashes).size, cells.length);
  const offline = rows('queue-controls');
  equal(offline.length, 60);
  for (const [index, row] of offline.entries()) {
    equal(row.i, Math.floor(index / 2));
    equal(row.extra, index % 2 === 1);
    equal(row.reads, cells[row.i][1] + 1);
    equal(row.calls, 2 * row.reads + Number(!row.extra));
    equal(row.exact, !row.extra);
    equal(row.blockedAt, row.extra ? 'reports-checked' : null);
  }
});

test('a verified read does not imply an exact report or final result', () => {
  const submitted = rows('queue-review');
  equal(submitted.length, 9);
  for (const [index, row] of submitted.entries()) {
    const [example, width, mode] = plan.cells[index];
    equal(row.i, index);
    deepEqual(
      [row.queue, row.width, row.mode, row.packet],
      [plan.cases[example].queue, width, mode, plan.hashes[index]],
    );
    const nodes = new Map(row.nodes.map(([name, ...value]) => [name, value]));
    equal(nodes.size, row.nodes.length);
    const join = 'reader-' + (width + 2);
    const reportsChecked = nodes.get('reports-checked')[0] === 'completed';
    equal(
      row.calls.some(([id]) => id === join),
      reportsChecked,
    );
    equal(row.exact, nodes.get('result')[0] === 'completed');
    for (const [id, [status, proof, effort]] of nodes) {
      if (!id.startsWith('reader-')) continue;
      const count = row.calls.filter(([name]) => name === id).length;
      if (status === 'skipped') equal(count, 0);
      if (status !== 'completed') continue;
      equal(count, id === join ? 1 : 2);
      equal(proof, id === join ? null : 'list_directory');
      equal(effort, plan.profiles[mode][id === 'reader-1' ? 0 : id === join ? 2 : 1]);
    }
    if (reportsChecked)
      for (let i = 1; i <= width + 1; i++) equal(nodes.get('task-' + i)[0], 'completed');
  }
  equal(sum(submitted.map((r) => r.nodes.filter((n) => n[2] === 'list_directory').length)), 14);
  equal(
    submitted.filter((r) => r.nodes.some((n) => n[0] === 'task-1' && n[1] === 'failed')).length,
    6,
  );
  deepEqual(
    submitted.filter((r) => r.exact).map((r) => r.i),
    [2],
  );
});

test('the first unresolved sibling stops submissions and its hold includes known prices', () => {
  const submitted = rows('queue-review');
  for (const row of submitted) {
    equal(row.cap, 90000000);
    equal(sum(row.calls.map((c) => c[3])), row.total);
    equal(row.openings, row.calls.length + row.commitments);
    equal(row.settled, row.commitments === 0);
  }
  const held = submitted.at(-1);
  deepEqual(
    submitted.filter((x) => !x.settled),
    [held],
  );
  equal(held.commitments, 1);
  equal(held.dispositions, 2);
  equal(held.total, 20390);
  ok(held.nodes.some(([id, state]) => id === 'reader-2' && state === 'failed'));
  ok(held.nodes.some(([id, state]) => id === 'reader-3' && state === 'cancelled'));
  equal(sum(submitted.map((r) => r.openings)), 32);
  equal(sum(submitted.map((r) => r.total)), 1118102);
  equal(sum(submitted.map((r) => (r.settled ? r.total : r.cap))), 91097712);
  equal(plan.cells.length - submitted.length, 21);
});

test('native measurements keep serialization, queued overlap and presence separate', () => {
  const data = rows('display-presence');
  equal(data.length, 50);
  equal(new Set(data.map((r) => [r.sample, r.mode, r.present, r.block].join())).size, 50);
  for (const r of data) {
    equal(r.n, 160);
    equal(r.reads, r.mode === 'burst' ? 20 : 160);
    ok(r.firstTimerMs >= 0 && r.ms > 0);
  }
  const second = data.filter((r) => r.sample === 2 && r.present);
  for (const [mode, ms, tick] of [
    ['sync', 181.78, 181.81],
    ['serial', 198.37, 1.13],
    ['burst', 23.58, 1.27],
  ]) {
    const selected = second.filter((r) => r.mode === mode);
    equal(selected.length, 5);
    equal(median(selected.map((r) => r.ms)), ms);
    equal(median(selected.map((r) => r.firstTimerMs)), tick);
  }
});

test('CLI timing comparisons preserve completed work and include the slowest candidate', () => {
  const data = rows('cli-listings');
  equal(data.length, 12);
  const series = (version) => data.filter((r) => r.version === version);
  const base = series('base'),
    candidate = series('candidate');
  for (const [index, r] of data.entries()) {
    equal(r.block, Math.floor(index / 2) + 1);
    equal(r.version, (index + r.block) % 2 ? 'base' : 'candidate');
    deepEqual([r.verified, r.calls, r.receipts], [20, 40, 40]);
    ok(r.ms95 <= r.ms99 && r.ms99 <= r.msMax);
  }
  equal(median(base.map((r) => r.ms)), 1944.5);
  equal(median(candidate.map((r) => r.ms)), 1506.5);
  equal(candidate.filter((r, i) => r.ms < base[i].ms).length, 6);
  ok(candidate.some((r, i) => r.msMax > base[i].msMax));
});

test('the exported four-lane example has an independent local answer key and a single gate into synthesis', () => {
  const inputs = JSON.parse(read('fixtures/queue-inputs.json'));
  const yaml = JSON.parse(read('fixtures/queue-review.relavium.yaml'));
  const packet = { inputs, yaml: JSON.stringify(yaml) };
  const digest = createHash('sha256').update(JSON.stringify(packet)).digest('hex');
  equal(digest, rows('queue-challenges')[2].packet);
  const example = plan.cases[1];
  const inventory = example.data.split(' ').sort();
  deepEqual(
    JSON.parse(inputs.manifest),
    inventory.map((name) => [name, 'file']),
  );
  const { nodes, edges } = yaml.workflow;
  const byId = (id) => nodes.find((n) => n.id === id);
  for (let i = 1; i <= 5; i++) {
    const node = byId('reader-' + i);
    equal(node.require_answer, true);
    deepEqual(node.require_read, { tool: 'list_directory', path: '.', snapshot_input: 'manifest' });
    ok(!node.prompt_template.includes('inputs.manifest'));
  }
  deepEqual(byId('task-1').output_schema.properties.report.enum, [String(inventory.length)]);
  const latest = new Map();
  for (const name of inventory) {
    const [id, revision, total, done, state] = name.split('-');
    if ((latest.get(id)?.revision ?? -1) < Number(revision))
      latest.set(id, {
        revision: Number(revision),
        amount: state === 'closed' || total - done < example.minimum ? 'X' : total - done,
      });
  }
  const lanes = [...example.labels].map((label) =>
    [...latest]
      .filter(([id]) => id.startsWith(label))
      .map(([id, row]) => id + '=' + row.amount)
      .join('|'),
  );
  deepEqual(byId('reports-checked').output_schema.enum, [lanes.join(';')]);
  deepEqual(
    edges
      .filter((e) => e.to === 'reports-checked')
      .map((e) => e.from)
      .sort(),
    ['task-2', 'task-3', 'task-4', 'task-5'],
  );
  deepEqual(
    edges.filter((e) => e.to === 'reader-6').map((e) => e.from),
    ['reports-checked'],
  );
  deepEqual(byId('task-6').output_schema.properties.report.enum, [rank(example)]);
  ok(!JSON.stringify(inputs).includes(example.answer));
  ok(!JSON.stringify(yaml.workflow.agents).includes(example.answer));
});

test('post-review faults stop at the first applicable check across every cell', () => {
  const data = rows('queue-challenges');
  equal(data.length, 30);
  const faults = [
    'clean',
    'copied',
    'source',
    'count',
    'missing',
    'duplicate',
    'exclusion',
    'version',
    'extra',
    'order',
  ];
  for (const [index, row] of data.entries()) {
    equal(row.i, index);
    ok(row.packet !== plan.hashes[index]);
    const width = plan.cells[index][1];
    deepEqual(
      row.trials.map((t) => t[0]),
      faults,
    );
    for (const [fault, reads, calls, joins, failed, exact, settled] of row.trials) {
      const early = fault === 'source' || fault === 'copied';
      const gate = early
        ? 'reader-1'
        : fault === 'count'
          ? 'task-1'
          : fault === 'clean'
            ? null
            : fault === 'order'
              ? 'task-' + (width + 2)
              : 'reports-checked';
      equal(failed, gate);
      equal(joins, Number(fault === 'order' || fault === 'clean'));
      equal(exact, fault === 'clean');
      equal(settled, true);
      equal(reads, early ? 0 : fault === 'count' ? 1 : width + 1);
      equal(calls, early ? 1 : reads * 2 + joins);
    }
  }
});

test('loaded measurements retain all 20, 100 and 200 positions and separate the Home greeting', () => {
  const runs = rows('loaded-listings');
  equal(runs.length, 14);
  for (const [index, r] of runs.entries()) {
    equal(r.block, Math.floor(index / 2) + 1);
    equal(r.version, (index + r.block) % 2 ? 'candidate' : 'base');
    equal(r.surface, [4, 7].includes(r.block) ? 'home' : 'cli');
    equal(r.verified, [20, 20, 20, 100, 100, 200, 200][r.block - 1]);
    equal(r.calls, r.verified * 2);
    equal(r.receipts, r.calls + Number(r.surface === 'home'));
    ok(r.ms > 0 && r.msMax >= r.ms99 && r.ms99 >= r.ms95);
  }
  const byVersion = (version) => runs.filter((r) => r.version === version);
  const candidate = byVersion('candidate'),
    base = byVersion('base');
  equal(candidate.filter((r, i) => r.ms < base[i].ms).length, 7);
  equal(median(candidate.slice(0, 3).map((r) => r.ms)), 1711);
  equal(median(base.slice(0, 3).map((r) => r.ms)), 2558);
});

test('stage comparisons retain all readers, overlapping waits and the observed reversal', () => {
  const runs = rows('reader-milestones');
  equal(runs.length, 8);
  for (const row of runs) {
    equal(row.milestones.length, 20);
    for (const times of row.milestones) {
      equal(times.length, 6);
      ok(times.every((t) => Number.isInteger(t) && t >= 0 && t <= row.ms));
      deepEqual(
        times,
        [...times].sort((a, b) => a - b),
      );
    }
  }
  const summary = (version) => {
    const records = runs.filter((r) => r.version === version);
    const marks = records.flatMap((r) => r.milestones);
    return [
      median(records.map((r) => r.ms)),
      median(marks.map((m) => m[3] - m[2])),
      median(marks.map((m) => m[5] - m[0])),
      Math.max(...marks.map((m) => m[5] - m[0])),
    ];
  };
  deepEqual(summary('base'), [2831.5, 267, 471, 606]);
  deepEqual(summary('candidate'), [2576, 219, 414, 664]);
  ok(runs[1].ms > runs[0].ms);
});

test('long intervals overlap within a block and occur at different stages', () => {
  const runs = rows('reader-milestones');
  const intervals = (version, stage) =>
    runs
      .filter((r) => r.version === version)
      .flatMap((r) =>
        r.milestones.map((m) => ({
          block: r.block,
          start: m[stage],
          end: m[stage + 1],
          length: m[stage + 1] - m[stage],
        })),
      );
  const compare = (stage) => {
    const base = intervals('base', stage).map((i) => i.length);
    const candidate = intervals('candidate', stage);
    const maximum = Math.max(...base);
    const longer = candidate.filter((i) => i.length > maximum);
    const lengths = candidate.map((i) => i.length);
    return {
      stats: [median(base), maximum, median(lengths), Math.max(...lengths), longer.length],
      longer,
    };
  };
  const stages = [0, 1, 2, 3, 4].map(compare);
  deepEqual(
    stages.map((s) => s.stats),
    [
      [59, 144, 65, 235, 3],
      [121.5, 181, 112, 215, 2],
      [267, 332, 219, 423, 4],
      [3, 11, 3, 19, 4],
      [5, 15, 5, 34, 1],
    ],
  );
  const overlap = ({ longer }) => {
    equal(new Set(longer.map((i) => i.block)).size, 1);
    return [
      longer[0].block,
      longer.map((i) => i.length),
      Math.max(...longer.map((i) => i.start)),
      Math.min(...longer.map((i) => i.end)),
    ];
  };
  deepEqual(overlap(stages[0]), [4, [145, 195, 235], 493, 627]);
  deepEqual(overlap(stages[1]), [4, [215, 182], 627, 774]);
  deepEqual(overlap(stages[2]), [1, [403, 401, 423, 398], 1776, 2094]);
});
