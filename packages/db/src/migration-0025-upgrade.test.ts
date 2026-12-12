import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ApprovalDecisionRecord } from '@relavium/shared';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import {
  createApprovalDecisionStore,
  MAX_APPROVAL_DECISION_BATCH,
} from './approval-decision-store.js';
import { createClient } from './client.js';
import { createSessionStore } from './session-store.js';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));
const approved: ApprovalDecisionRecord = {
  turnIndex: 3,
  createdAt: 100,
  actionClass: 'process',
  toolLabel: 'run_command',
  mode: 'auto',
  commandClass: 'C1',
  scope: 'kind',
  answer: 'approve',
  denialClass: null,
  latencyMs: 980,
};

it('preserves the previous session and enables bounded, closed approval measurements', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-migration-0025-'));
  const client = createClient(join(root, 'history.db'));
  try {
    const previous = join(root, 'before-migration');
    mkdirSync(join(previous, 'meta'), { recursive: true });
    const migrations = readMigrationFiles({ migrationsFolder });
    const names = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 25);
    expect(names.at(-1)).toMatch(/^0024_/u);
    for (const name of names) copyFileSync(join(migrationsFolder, name), join(previous, name));
    writeFileSync(
      join(previous, 'meta/_journal.json'),
      JSON.stringify({
        version: '7',
        dialect: 'sqlite',
        entries: names.map((name, idx) => ({
          idx,
          version: '6',
          when: migrations[idx]?.folderMillis,
          tag: name.slice(0, -4),
          breakpoints: true,
        })),
      }),
    );
    migrate(client.db, { migrationsFolder: previous });
    client.sqlite
      .prepare(
        'INSERT INTO agent_sessions (id, agent_slug, working_dir, fs_scope_tier, context_json, created_at, updated_at) ' +
          "VALUES ('s', 'chat', '/workspace', 'project', '{}', 0, 0)",
      )
      .run();
    const sessionTriggers = client.sqlite.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'session_messages' AND name NOT IN ('session_messages_admission_insert','session_messages_admission_update','session_messages_admission_delete') ORDER BY name",
    );
    const oldTriggers = sessionTriggers.all();
    expect(oldTriggers).toHaveLength(3);
    migrate(client.db, { migrationsFolder });
    expect(sessionTriggers.all()).toEqual(oldTriggers);
    client.sqlite
      .prepare(
        'INSERT INTO session_messages (id, session_id, sequence_number, role, content_parts, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('old-writer', 's', 0, 'user', JSON.stringify([{ type: 'text', text: 'fixture' }]), 1);
    expect(createSessionStore(client.db).loadMessages('s')).toMatchObject([
      { id: 'old-writer', content: [{ type: 'text', text: 'fixture' }] },
    ]);
    const decisions = createApprovalDecisionStore(client.db, ['run_command']);
    expect(decisions.recent('s')).toEqual({ rows: [], total: 0 });
    const rejected = { ...approved, scope: 'once', answer: 'reject', denialClass: 'user' } as const;
    decisions.append('s', [approved, rejected]);
    expect(decisions.recent('s')).toEqual({ rows: [rejected, approved], total: 2 });
    expect(client.sqlite.prepare('SELECT reviewer FROM approval_decisions').all()).toEqual([
      { reviewer: null },
      { reviewer: null },
    ]);
    expect(() =>
      decisions.append('s', [approved, { ...approved, toolLabel: 'mcp__author__name' }]),
    ).toThrow('Invalid approval decision record');
    expect(() =>
      client.sqlite
        .prepare("UPDATE approval_decisions SET denial_class = 'user' WHERE answer = 'approve'")
        .run(),
    ).toThrow('CHECK constraint failed');
    expect(decisions.recent('s').total).toBe(2);
    expect(() =>
      decisions.append('s', [
        { ...approved, commandClass: 'C2', scope: 'reviewer_pass', latencyMs: null },
      ]),
    ).toThrow('Invalid approval decision record');
    // U9 can use these values without rebuilding U2's table. U2's writer above cannot produce them.
    const futureReviewer = client.sqlite.prepare(
      "UPDATE approval_decisions SET command_class = 'C2', scope = 'reviewer_pass', reviewer = 'approve', latency_ms = NULL WHERE answer = 'approve'",
    );
    expect(futureReviewer.run().changes).toBe(1);
    expect(
      client.sqlite
        .prepare(
          "UPDATE approval_decisions SET command_class = 'C1', scope = 'kind', reviewer = NULL, latency_ms = 980 WHERE reviewer = 'approve'",
        )
        .run().changes,
    ).toBe(1);

    for (let i = 0; i < 26; i += 1) {
      decisions.append(
        's',
        Array.from({ length: MAX_APPROVAL_DECISION_BATCH }, () => approved),
      );
    }
    const recent = decisions.recent('s');
    expect(recent.rows).toHaveLength(20);
    expect(recent.total).toBeLessThan(5_100);
    decisions.prune();
    expect(decisions.recent('s').total).toBe(5_000);
    client.sqlite.prepare("DELETE FROM agent_sessions WHERE id = 's'").run();
    expect(decisions.recent('s').total).toBe(0);
  } finally {
    client.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
});
