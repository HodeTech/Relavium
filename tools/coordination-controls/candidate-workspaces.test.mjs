import { deepEqual, equal, notEqual, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { candidateTasks, fixtureRevisions, scoreDiagnosis } from './candidate-workspaces.mjs';
import { observe } from './candidate-workspaces-checks.mjs';
import { runCandidates } from './candidate-workspaces-run.mjs';

const ids = Array.from({ length: 12 }, (_, i) => 'N' + String(i + 1).padStart(2, '0'));
test('twelve source packets exclude prescribed edits and isolate model responses', () => {
  const packets = candidateTasks();
  deepEqual(
    packets.map((p) => p.id),
    ids,
  );
  for (const t of packets) {
    deepEqual(Object.keys(t), ['id', 'project', 'request', 'files', 'options']);
    equal(new Set(t.options).size, 3);
    const correct = t.options.filter((code) => scoreDiagnosis(t.id, code));
    equal(correct.length, 1);
    equal(scoreDiagnosis(t.id, correct[0] + ' '), false);
    equal(scoreDiagnosis(t.id, { diagnosis: correct[0] }), false);
    equal(scoreDiagnosis('unknown', correct[0]), false);
    const revision = fixtureRevisions().find((row) => row.id === t.id);
    deepEqual(t.files, revision.before);
    notEqual(JSON.stringify(t.files), JSON.stringify(revision.after));
    t.options.splice(0);
    t.files['extra.ts'] = 'ignore';
    revision.before['extra.ts'] = 'ignore';
    const reread = candidateTasks().find((row) => row.id === t.id);
    equal(reread.options.length, 3);
    equal(reread.files['extra.ts'], undefined);
    equal(fixtureRevisions().find((row) => row.id === t.id).before['extra.ts'], undefined);
  }
});

test('compile real owner edits, reintroduce the defects, verify the restored candidate and reject altered evidence', async () => {
  const result = await runCandidates();
  equal(result.indexes.length, 2);
  for (const workspace of result.indexes) notEqual(workspace.initial, workspace.staged);
  equal(new Set(result.targets).size, 16);
  const [baseline, corrected, reintroduced, restored] = result.measurements;
  deepEqual(
    result.measurements.map((row) => row.failures),
    [23, 0, 23, 0],
  );
  deepEqual(baseline.observed, reintroduced.observed);
  deepEqual(corrected.observed, restored.observed);
  deepEqual(
    baseline.observed.map((o) => o.id),
    ids,
  );
  ok(baseline.observed.every((o) => o.failures.length > 0));
  for (const row of result.measurements) {
    equal(row.selected, 54);
    deepEqual(row.knownFailures, ['ParcelDesk/legacy', 'CueRoom/legacy']);
  }
  for (const row of [corrected, restored]) {
    equal(row.record.check, 'verified');
    equal(row.record.applied, 16);
    deepEqual(row.record.controls, {
      noTests: 'unverified',
      skipped: 'unverified',
      unrelated: 'unverified',
      wrongDirectory: 'stale',
      wrongTool: 'stale',
      isolationChanged: 'stale',
      incomplete: 'unverified',
      oldCandidate: 'stale',
      staleOutput: 'stale',
      uncertain: 'uncertain',
      denied: 'denied',
      interrupted: 'unverified',
      changedDuring: 'stale',
    });
    deepEqual(
      row.record.withheld.map((effects) => effects.slice(0, 2)),
      [
        ['denied', 'skipped'],
        ['applied', 'denied'],
        ['applied', 'uncertain'],
        ['applied', 'conflict'],
      ],
    );
  }
});

test('check a deferred flush independently of microtask order and self-reported counts', async () => {
  const partial = await observe('N02', () => ({
    pack: ['index.js', 'template.txt'],
    async load(_flush, read) {
      await Promise.resolve();
      return read();
    },
  }));
  deepEqual(partial.failures, ['flush']);
  const skipped = await observe('N05', () => ({
    ingest(rows) {
      const data = new Map();
      for (const [key, rev] of [...rows].slice(1)) data.set(key, Math.max(rev, data.get(key) ?? 0));
      return { data, allocations: 1, seen: rows.length };
    },
  }));
  deepEqual(
    skipped.failures,
    ['1000', '10000', '50000'].flatMap((size) => [size + '-cold', size + '-warm']).sort(),
  );
});

test('catch a suggestion that shortens longer cues', async () => {
  const shortened = await observe('N06', () => ({
    suggest(prev, cue, next) {
      const start = Math.max(prev + 80, cue.start);
      return cue.locked || start + 680 > next ? null : { ...cue, start, end: start + 600 };
    },
  }));
  deepEqual(shortened.failures, ['feasible']);
});
