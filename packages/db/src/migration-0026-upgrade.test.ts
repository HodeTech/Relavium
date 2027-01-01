import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SessionMessage } from '@relavium/shared';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import {
  createActiveContextStore,
  SessionActiveContextError,
  type SessionActiveContextItem,
} from './active-context.js';
import { createClient } from './client.js';
import { createSessionStore } from './session-store.js';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));
const rule: SessionActiveContextItem = {
  kind: 'rule',
  relPath: '.relavium/rules/api.md',
  rootKey: 'a'.repeat(64),
  sha256: 'b'.repeat(64),
  realDigest: 'c'.repeat(64),
  state: 'active',
  activatedSeq: 1,
  activatedOrdinal: 0,
};

function message(sequenceNumber: number, role: 'user' | 'assistant'): SessionMessage {
  return {
    id: `fixture-${sequenceNumber}`,
    sessionId: 's',
    sequenceNumber,
    role,
    content: [{ type: 'text', text: 'A harmless fixture.' }],
    timestamp: '2026-12-01T00:00:00.000Z',
  };
}

it('upgrades saved sessions and commits active context only with a complete, current turn', () => {
  const root = mkdtempSync(join(tmpdir(), 'relavium-migration-0026-'));
  const client = createClient(join(root, 'history.db'));
  try {
    const previous = join(root, 'before-migration');
    mkdirSync(join(previous, 'meta'), { recursive: true });
    const migrations = readMigrationFiles({ migrationsFolder });
    const names = readdirSync(migrationsFolder)
      .filter((name) => /^\d{4}_.*\.sql$/u.test(name))
      .sort()
      .slice(0, 26);
    expect(names.at(-1)).toMatch(/^0025_/u);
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
    // Seed the pre-0026 shape directly. A current writer also addresses
    // columns that only exist after upgrading the database.
    const old = message(0, 'user');
    client.sqlite
      .prepare(
        'INSERT INTO session_messages (id, session_id, sequence_number, role, content_parts, created_at) ' +
          'VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        old.id,
        old.sessionId,
        old.sequenceNumber,
        old.role,
        JSON.stringify(old.content),
        Date.parse(old.timestamp),
      );
    migrate(client.db, { migrationsFolder });

    const transcript = createSessionStore(client.db);
    const active = createActiveContextStore(client.db);
    expect(active.load('s')).toEqual([]);
    expect(transcript.loadMessages('s').map(({ id }) => id)).toEqual(['fixture-0']);
    const turn = { sessionId: 's', expected: [], next: [rule] };
    expect(() =>
      transcript.writeTurn({ messages: [{ message: message(1, 'user') }], activeContext: turn }),
    ).toThrow(SessionActiveContextError);
    expect(transcript.loadMessages('s')).toHaveLength(1);
    expect(active.load('s')).toEqual([]);

    transcript.writeTurn({
      messages: [{ message: message(1, 'user') }, { message: message(2, 'assistant') }],
      activeContext: turn,
    });
    expect(active.load('s')).toEqual([rule]);
    expect(transcript.loadMessages('s')).toHaveLength(3);

    expect(() =>
      transcript.writeTurn({
        messages: [{ message: message(3, 'user') }, { message: message(4, 'assistant') }],
        activeContext: { ...turn, next: [] },
      }),
    ).toThrow('The saved session context changed.');
    expect(active.load('s')).toEqual([rule]);
    expect(transcript.loadMessages('s')).toHaveLength(3);

    const stopped = { ...rule, state: 'suppressed' } as const;
    active.commitIdle({ sessionId: 's', expected: [rule], next: [stopped] });
    expect(active.load('s')).toEqual([stopped]);
    expect(transcript.loadMessages('s')).toHaveLength(3);
    expect(() => active.commitIdle({ sessionId: 's', expected: [rule], next: [] })).toThrow(
      'The saved session context changed.',
    );
    expect(active.load('s')).toEqual([stopped]);
    client.sqlite.prepare("DELETE FROM agent_sessions WHERE id = 's'").run();
    expect(active.load('s')).toEqual([]);
  } finally {
    client.sqlite.close();
    rmSync(root, { recursive: true, force: true });
  }
});
