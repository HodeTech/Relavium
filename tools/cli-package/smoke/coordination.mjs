/** One installed workflow, two independent decisions, one in-place rollback.
 * Exercise the shipped command in a fresh process for every transition. */
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { assertExit, invoke, ndjson } from './process.mjs';

const gates = ['first', 'second'];
const edge = (from, to) => ({ from, to });
const graph = JSON.stringify({
  schema_version: '1.0',
  workflow: {
    id: 'installed-decisions',
    nodes: [
      { id: 'start', type: 'input' },
      { id: 'split', type: 'parallel', parallel_of: gates },
      ...gates.map((id) => ({
        id,
        type: 'human_gate',
        gate_type: 'approval',
        message_template: 'Approve ' + id + '?',
      })),
      { id: 'both', type: 'merge', merge_strategy: 'concat' },
      {
        id: 'check',
        type: 'condition',
        expression:
          "run.outputs.first.decision === 'approved' && run.outputs.second.decision === 'approved'",
        branches: [{ when: true, target_node: 'accepted' }],
        default: 'denied',
      },
      { id: 'accepted', type: 'transform', transform: "({value: 'YES'})" },
      { id: 'denied', type: 'transform', transform: "({value: 'NO'})" },
      { id: 'answer', type: 'output' },
    ],
    edges: [
      edge('start', 'split'),
      ...gates.map((id) => edge(id, 'both')),
      edge('both', 'check'),
      edge('accepted', 'answer'),
      edge('denied', 'answer'),
    ],
  },
});

// Use the installed journal through the last pre-coordination migration.
// Replay only an ordinary completed 1.0 history from the clean control.
// No live profile or reverse migration is involved.
function predecessor({ packageRoot, Database }, folder, clean) {
  const require = createRequire(join(packageRoot, 'package.json'));
  const { drizzle } = require('drizzle-orm/better-sqlite3');
  const { migrate } = require('drizzle-orm/better-sqlite3/migrator');
  const directory = join(packageRoot, 'drizzle');
  const prefix = join(folder, 'prefix');
  const journal = JSON.parse(readFileSync(join(directory, 'meta/_journal.json'), 'utf8'));
  const entries = journal.entries.slice(0, 67);
  assert.equal(entries.at(-1)?.tag, '0066_title_owner_and_receipt_guards');
  mkdirSync(join(prefix, 'meta'), { recursive: true });
  for (const { tag } of entries) {
    assert.match(tag, /^\d{4}_[a-z0-9_]+$/u);
    copyFileSync(join(directory, tag + '.sql'), join(prefix, tag + '.sql'));
  }
  writeFileSync(join(prefix, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
  const target = new Database(join(folder, 'history.db'));
  try {
    migrate(drizzle(target), { migrationsFolder: prefix });
    const source = new Database(clean, { readonly: true, fileMustExist: true });
    try {
      for (const name of ['workflows', 'runs', 'step_executions', 'run_costs', 'run_events']) {
        const columns = target.pragma('table_info(' + name + ')').map(({ name }) => {
          assert.match(name, /^[a-z][a-z0-9_]*$/u);
          return '"' + name + '"';
        });
        const insert = target.prepare(
          'INSERT INTO ' +
            name +
            ' (' +
            columns.join(',') +
            ') VALUES (' +
            columns.map(() => '?').join(',') +
            ')',
        );
        for (const row of source
          .prepare('SELECT ' + columns.join(',') + ' FROM ' + name)
          .raw()
          .all())
          insert.run(...row);
      }
    } finally {
      source.close();
    }
    assert.equal(target.prepare('SELECT count(*) FROM runs').pluck().get(), 1);
    assert.equal(
      target.prepare('SELECT count(*) FROM __drizzle_migrations').pluck().get(),
      entries.length,
    );
    return journal.entries.length;
  } finally {
    target.close();
  }
}

export async function installedDecisions(context, clean, runId, expectedHistory, checkpoint) {
  const { root, cli, environment, calls, Database } = context;
  const trials = [];
  for (const upgrade of [false, true]) {
    checkpoint(upgrade ? 'upgraded-decisions' : 'clean-decisions');
    const home = join(root, upgrade ? 'upgraded-decisions' : 'clean-decisions');
    const folder = join(home, '.relavium');
    mkdirSync(folder, { recursive: true });
    const before = calls().length;
    const run = async (args, code) => {
      const result = await invoke(cli(args), { cwd: home, env: environment(home) });
      assertExit(result, code);
      return ndjson(result.stdout);
    };
    const count = upgrade ? predecessor(context, folder, clean) : undefined;
    const history = () => run(['logs', runId, '--json'], 0);
    if (upgrade) assert.deepEqual(await history(), expectedHistory);
    const definition = join(home, 'procedure.relavium.yaml');
    writeFileSync(definition, graph);
    const settings = join(folder, 'config.toml');
    writeFileSync(
      settings,
      '[preferences]\nworkflow_examples=true\nworkflow_rehearsal=true\nworkflow_comparison=true\n',
      { flag: 'wx' },
    );
    const events = await run(['run', definition, '--json'], 3);
    const pauses = events.filter((e) => e.type === 'human_gate:paused');
    assert.equal(pauses.length, 2);
    assert.equal(new Set(pauses.map((p) => p.gateId)).size, 2);
    const current = pauses[0].runId;
    const decide = (node, code, action = '--approve') => {
      const pending = pauses.find((p) => p.nodeId === node);
      assert.ok(pending?.gateId && pending.runId === current);
      return run(['gate', current, '--gate', pending.gateId, action, '--json'], code);
    };
    const [first, second] = upgrade ? [...gates].reverse() : gates;
    const partial = await decide(first, 3);
    assert.equal(
      partial.some(
        (e) => e.type === 'run:completed' || e.nodeId === 'accepted' || e.nodeId === 'denied',
      ),
      false,
    );
    // Remove even explicit false settings for compatibility with a strict older reader.
    unlinkSync(settings);
    const list = await run(['gate', 'list', current, '--json'], 0);
    const remaining = pauses.find((p) => p.nodeId === second);
    assert.equal(list.length, 1);
    assert.equal(list[0].runId, current);
    assert.equal(list[0].nodeId, second);
    assert.equal(list[0].gateType, 'approval');
    assert.equal(list[0].gateId, remaining.gateId);
    await decide(second, 0, upgrade ? '--reject' : '--approve');
    const replay = await run(['logs', current, '--json'], 0);
    const answers = replay.filter((e) => e.type === 'human_gate:resumed');
    assert.deepEqual(
      answers.map((e) => [e.nodeId, e.decision]),
      [
        [first, 'approved'],
        [second, upgrade ? 'rejected' : 'approved'],
      ],
    );
    const selected = upgrade ? 'denied' : 'accepted';
    const started = replay.filter(
      (e) => e.type === 'node:started' && (e.nodeId === 'accepted' || e.nodeId === 'denied'),
    );
    assert.equal(started.length, 1);
    assert.equal(started[0].nodeId, selected);
    assert.ok(replay.indexOf(started[0]) > replay.indexOf(answers[1]));
    const terminal = replay.filter((e) => e.type === 'run:completed' && e.runId === current);
    assert.equal(terminal.length, 1);
    assert.equal(terminal[0].outputs.answer.value, upgrade ? 'NO' : 'YES');
    if (upgrade) assert.deepEqual(await history(), expectedHistory);
    const db = new Database(join(folder, 'history.db'), { readonly: true, fileMustExist: true });
    try {
      if (upgrade)
        assert.equal(db.prepare('SELECT count(*) FROM __drizzle_migrations').pluck().get(), count);
      assert.equal(db.prepare('SELECT count(*) FROM runs').pluck().get(), upgrade ? 2 : 1);
    } finally {
      db.close();
    }
    assert.equal(
      calls()
        .slice(before)
        .some((call) => call.denied || call.operation === 'sdk-fetch'),
      false,
    );
    trials.push({ upgrade, first, second, selected });
  }
  return trials;
}
