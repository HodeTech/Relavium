// Exercise the actual reader against an otherwise readable pending gate.
// Use only trusted immutable CLI builds. No operator files or provider routes.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createClient, createRunHistoryStore } from '../../packages/db/dist/index.js';

const [entry, target] = process.argv.slice(2);
assert.ok(
  entry && ['3', '4'].includes(target),
  'Supply the CLI entry point and the first unsupported profile.',
);
const exe = realpathSync(resolve(entry));
const home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-forward-gate-')));
const project = join(home, 'project');
const state = join(home, '.relavium');
const workflow = join(project, 'gate.relavium.yaml');
function invoke(args) {
  const result = spawnSync(process.execPath, [exe, ...args, '--json'], {
    cwd: project,
    timeout: 30000,
    encoding: 'utf8',
    env: {
      HOME: home,
      USERPROFILE: home,
      TMPDIR: home,
      PATH: process.env.PATH,
      CI: 'true',
      NO_COLOR: '1',
    },
  });
  assert.equal(result.signal, null);
  return result;
}

try {
  mkdirSync(project, { mode: 0o700 });
  mkdirSync(state, { mode: 0o700 });
  mkdirSync(join(project, '.relavium'), { mode: 0o700 });
  writeFileSync(
    workflow,
    JSON.stringify({
      schema_version: '1.0',
      workflow: {
        id: 'forward-check',
        nodes: [
          { id: 'start', type: 'input' },
          { id: 'review', type: 'human_gate', gate_type: 'approval' },
          { id: 'finish', type: 'output' },
        ],
        edges: [
          { from: 'start', to: 'review' },
          { from: 'review', to: 'finish' },
        ],
      },
    }),
    { mode: 0o600 },
  );
  for (const version of [null, Number(target)]) {
    const parked = invoke(['run', workflow]);
    assert.equal(parked.status, 3, parked.stderr.slice(-500));
    const client = createClient(join(state, 'history.db'));
    try {
      const db = client.sqlite;
      const paused = db.prepare("SELECT id FROM runs WHERE status='paused'").all();
      assert.equal(paused.length, 1);
      const [{ id }] = paused;
      // Construct the two matching version witnesses in an isolated fixture.
      // This is a reader check, not a claim about a future writer.
      const rows = db
        .prepare('SELECT seq,payload_json FROM run_events WHERE run_id=? ORDER BY seq DESC')
        .all(id);
      const start = JSON.parse(rows.at(-1).payload_json);
      assert.equal(start.type, 'run:started');
      const update = db.prepare(
        'UPDATE run_events SET seq=?,payload_json=? WHERE run_id=? AND seq=?',
      );
      if (version !== null)
        db.transaction(() => {
          for (const row of rows) {
            if (row.seq === 0) continue;
            update.run(
              row.seq + 1,
              JSON.stringify({ ...JSON.parse(row.payload_json), sequenceNumber: row.seq + 1 }),
              id,
              row.seq,
            );
          }
          const marker = {
            type: 'run:admission_contract',
            version,
            runId: id,
            timestamp: start.timestamp,
            sequenceNumber: 1,
          };
          db.prepare(
            'INSERT INTO run_events (id,run_id,seq,event_type,payload_json,ts) VALUES (?,?,1,?,?,?)',
          ).run(randomUUID(), id, marker.type, JSON.stringify(marker), Date.parse(start.timestamp));
          db.prepare('UPDATE runs SET catalog_admission_version=? WHERE id=?').run(version, id);
        })();
      const store = createRunHistoryStore(client.db, { now: Date.now, uuid: randomUUID });
      const before = store.loadRunEventLogForReplay(id);
      if (version !== null) assert.equal(before[1].version, version);
      const gate = before.find((e) => e.type === 'human_gate:paused');
      assert.ok(gate);
      assert.equal(before.at(-1).type, 'run:paused');
      const result = invoke(['gate', id, '--gate', gate.gateId, '--approve']);
      if (version === null) {
        assert.equal(result.status, 0, result.stderr.slice(-500));
        assert.match(result.stdout, /run:completed/u);
      } else {
        assert.equal(result.status, 2, result.stderr.slice(-500));
        const rejection = JSON.parse(result.stderr.trim());
        assert.equal(rejection.code, 'invalid_invocation');
        assert.match(rejection.message, /requires a newer admission contract/u);
        assert.deepEqual(store.loadRunEventLogForReplay(id), before);
        assert.equal(db.prepare('SELECT status FROM runs WHERE id=?').get(id).status, 'paused');
        assert.doesNotMatch(result.stdout, /human_gate:resumed|node:started|run:completed/u);
      }
    } finally {
      client.sqlite.close();
    }
  }
  console.log('Control approved and later profile ' + target + ' refused without a decision.');
} finally {
  rmSync(home, { recursive: true, force: true });
}
