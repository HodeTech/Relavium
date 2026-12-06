import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';
import { createClient } from './client.js';
import { createRunHistoryReader, loadRunSnapshot } from './run-history-store.js';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

it('adds nullable admission metadata in place without changing historical graph, input or event bytes', () => {
  const directory = mkdtempSync(join(tmpdir(), 'relavium-migration-0028-'));
  const client = createClient(join(directory, 'history.db'));
  try {
    const prior = join(directory, 'prior');
    mkdirSync(join(prior, 'meta'), { recursive: true });
    const metadata = readMigrationFiles({ migrationsFolder });
    const names = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 28);
    expect(names.at(-1)).toMatch(/^0027_/u);
    for (const name of names) copyFileSync(join(migrationsFolder, name), join(prior, name));
    writeFileSync(
      join(prior, 'meta/_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: names.map((name, idx) => ({
          idx,
          version: '6',
          when: metadata[idx]?.folderMillis,
          tag: name.slice(0, -4),
          breakpoints: true,
        })),
      }),
    );
    migrate(client.db, { migrationsFolder: prior });
    const workflowId = '00000000-0000-4000-8000-000000000001';
    const snapshot = '{ "workflow": { "id": "demo" } }';
    const inputJson = '{ "text": "hello" }';
    const event = {
      type: 'run:started',
      runId: 'legacy',
      sequenceNumber: 0,
      timestamp: '2026-12-05T00:00:00.000Z',
      workflowId,
      executionMode: 'local',
      inputs: { text: 'hello' },
    };
    // Keep deliberately noncanonical whitespace in the frozen bytes.
    const payloadJson = JSON.stringify(event, null, 2);
    client.sqlite
      .prepare(
        'INSERT INTO workflows (id, name, slug, definition, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0)',
      )
      .run(workflowId, 'Demo', 'demo', snapshot);
    client.sqlite
      .prepare(
        'INSERT INTO runs (id, workflow_id, workflow_definition_snapshot, input_json, project_root, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0)',
      )
      .run('legacy', workflowId, snapshot, inputJson, '/workspace', 'running');
    client.sqlite
      .prepare(
        'INSERT INTO run_events (id, run_id, seq, event_type, payload_json, ts) VALUES (?, ?, ?, ?, ?, 0)',
      )
      .run('event-1', 'legacy', 0, event.type, payloadJson);

    migrate(client.db, { migrationsFolder });
    expect(loadRunSnapshot(client.db, 'legacy')).toEqual({
      workflowDefinitionSnapshot: snapshot,
      inputJson,
      projectRoot: '/workspace',
      catalogAdmissionVersion: null,
      privateAuthorityBindingJson: null,
    });
    expect(
      client.sqlite.prepare('SELECT payload_json FROM run_events WHERE run_id = ?').get('legacy'),
    ).toEqual({ payload_json: payloadJson });
    expect(createRunHistoryReader(client.db).loadRunEventLogForReplay('legacy')).toEqual([event]);

    // Historical writer SQL still inserts an unmarked run; no backfill or timestamp heuristic.
    client.sqlite
      .prepare(
        'INSERT INTO runs (id, workflow_id, workflow_definition_snapshot, created_at, updated_at) VALUES (?, ?, ?, 0, 0)',
      )
      .run('legacy-writer', workflowId, snapshot);
    expect(loadRunSnapshot(client.db, 'legacy-writer')).toMatchObject({
      catalogAdmissionVersion: null,
      privateAuthorityBindingJson: null,
    });
  } finally {
    client.sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
