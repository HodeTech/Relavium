import { createChatNameStore } from './chat-name-store.js';
import type { AgentSessionRecord } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSessionStore, type SessionStore } from './session-store.js';
import { SessionNameSearchLimitError } from './session-display-name.js';
import { SessionDiscoveryBoundaryError } from './session-discovery.js';

const timestamp = '2026-11-10T00:00:00.000Z';
let client: DbClient, store: SessionStore;
beforeEach(() => {
  client = createClient(':memory:');
  runMigrations(client.db);
  store = createSessionStore(client.db);
});
afterEach(() => client.sqlite.close());
function seed(
  id: string,
  workingDir = '/workspace',
  title = id,
  changes: Partial<AgentSessionRecord> = {},
): void {
  store.createSession({
    id,
    agentSlug: 'chat',
    title,
    context: { workingDir, fsScopeTier: 'project' },
    status: 'active',
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCostMicrocents: 0,
    totalConservativeMicrocents: 0,
    createdAt: timestamp,
    updatedAt: timestamp,
    ...changes,
  });
  if (!changes.deletedAt)
    createChatNameStore(client.db).rename({
      id,
      workingDir,
      expectedRevision: 0,
      verify: () => true,
      name: { value: title, comparison: title.normalize('NFKC') },
    });
}

describe('bounded indexed session discovery', () => {
  it('uses revision zero for a predecessor chat and refuses an unsafe stored revision', () => {
    // A predecessor inserts an owner without a corresponding name.
    client.sqlite.exec(`INSERT INTO agent_sessions
      (id, agent_slug, working_dir, context_json, created_at, updated_at)
      VALUES ('old','chat','/workspace','{"workingDir":"/workspace","fsScopeTier":"sandboxed"}',1,2)`);
    seed('bad', '/other');
    expect(store.listSessionPage({ workingDir: '/workspace' }).sessions[0]).toMatchObject({
      id: 'old',
      nameRevision: 0,
    });
    // Simulate a damaged pre-0065 database without the shape trigger.
    client.sqlite.exec('DROP TRIGGER session_names_shape_update');
    client.sqlite.exec("UPDATE session_names SET revision = 1.5 WHERE session_id = 'bad'");
    expect(() => store.listSessionPage()).toThrow(SessionDiscoveryBoundaryError);
  });

  it('scopes in SQL, pages ties without duplicates and excludes tombstones', () => {
    for (const id of ['a', 'b', 'c', 'é', '中']) seed(id);
    seed('other', '/workspace-child');
    seed('deleted', '/workspace', 'deleted', { deletedAt: timestamp });
    const first = store.listSessionPage({ workingDir: '/workspace', limit: 2 });
    if (first.next === undefined) throw new Error('expected a second page');
    const second = store.listSessionPage({
      workingDir: '/workspace',
      limit: 2,
      cursor: first.next,
    });
    if (second.next === undefined) throw new Error('expected a third page');
    const third = store.listSessionPage({
      workingDir: '/workspace',
      limit: 2,
      cursor: second.next,
    });
    expect([...first.sessions, ...second.sessions, ...third.sessions].map((s) => s.id)).toEqual([
      '中',
      'é',
      'c',
      'b',
      'a',
    ]);
    expect(third.next).toBeUndefined();
    if (second.previous === undefined) throw new Error('expected a previous page');
    const back = store.listSessionPage({
      workingDir: '/workspace',
      limit: 2,
      cursor: second.previous,
      direction: 'backward',
    });
    expect(back.sessions).toEqual(first.sessions);
    expect(back.previous).toBeUndefined();
    expect(store.listSessionPage({ limit: 100 }).sessions).toHaveLength(6);
  });

  it.each([
    ['%', 'percent'],
    ['_', 'underscore'],
    ['\\', 'slash'],
  ])('treats title filter %j literally', (filter, id) => {
    seed('percent', '/workspace', '100% ready');
    seed('underscore', '/workspace', 'under_score');
    seed('slash', '/workspace', 'slash\\name');
    seed('normal');
    expect(store.listSessionPage({ title: filter }).sessions.map((s) => s.id)).toEqual([id]);
    expect(store.listSessionPage({ title: "%' OR 1=1 --" }).sessions).toEqual([]);
    expect(store.listSessionPage({ workingDir: "' OR 1=1 --" }).sessions).toEqual([]);
  });

  it('uses the same validated value in all readers and refuses a damaged filtered page', () => {
    seed('valid', '/workspace', 'Ödeme…  99%_\\👩‍💻');
    const title = 'Ödeme…  99%_\\👩‍💻';
    expect(store.listSessionPage({ title: title.normalize('NFD') }).sessions[0]?.title).toBe(title);
    seed('z', '/workspace', 'New text');
    client.sqlite
      .prepare("UPDATE session_names SET comparison='Hidden old spelling' WHERE session_id='z'")
      .run();
    expect(store.listSessionPage().sessions[0]?.title).toBeUndefined();
    expect(store.listSessions()[0]?.title).toBeUndefined();
    const labels: (string | undefined)[] = [];
    store.visitSessionSummaries((row) => labels.push(row.title));
    expect(labels).toEqual([undefined, title]);
    expect(() => store.listSessionPage({ title: 'old spell' })).toThrow(
      SessionDiscoveryBoundaryError,
    );
  });

  it('pages visible matches across private rows in both directions', () => {
    seed('z', '/workspace', 'Fix CI');
    seed('b', '/workspace', 'Fix CI again');
    seed('a', '/workspace', 'Fix CI private tail');
    for (let i = 0; i < 105; i++)
      seed('p' + String(i), '/workspace', 'Fix CI private ' + String(i));
    const opts = {
      title: 'Fix CI',
      limit: 1,
      acceptTitle: (v: string) => !v.includes('private'),
      withholdRejectedTitle: true as const,
    };
    const first = store.listSessionPage(opts);
    expect(first.sessions.map((r) => r.id)).toEqual(['z']);
    if (!first.next) throw new Error('Missing cursor');
    const second = store.listSessionPage({ ...opts, cursor: first.next });
    expect(second.sessions.map((r) => r.id)).toEqual(['b']);
    expect(second.next).toBeUndefined();
    if (!second.previous) throw new Error('Missing previous');
    const back = store.listSessionPage({ ...opts, direction: 'backward', cursor: second.previous });
    expect(back.sessions).toEqual(first.sessions);
    expect(back.previous).toBeUndefined();
    expect(store.listSessionPage({ ...opts, title: 'private' })).toEqual({ sessions: [] });
    expect(store.listSessionPage({ ...opts, limit: 20 }).sessions.map((r) => r.id)).toEqual([
      'z',
      'b',
    ]);
    client.sqlite.exec("UPDATE session_names SET value='Invalid' WHERE session_id='p1'");
    expect(() => store.listSessionPage(opts)).toThrow(SessionDiscoveryBoundaryError);
  });

  it('bounds hidden title candidates without publishing a partial page or cursor', () => {
    client.sqlite.exec(`
      WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM series WHERE n<5000)
      INSERT INTO agent_sessions (id,agent_slug,working_dir,created_at,updated_at)
      SELECT 'private-'||n,'chat','/workspace',1,2 FROM series;
      INSERT INTO session_names (session_id,seed,source,revision,value,comparison)
      SELECT id,'fixed','user',1,'Match hidden','Match hidden' FROM agent_sessions;
    `);
    let checks = 0;
    const options = {
      title: 'Match',
      limit: 1,
      withholdRejectedTitle: true as const,
      acceptTitle: (value: string) => {
        checks++;
        return value === 'Match public';
      },
    };
    expect(store.listSessionPage(options)).toEqual({ sessions: [] });
    expect(checks).toBe(5000);
    seed('public', '/workspace', 'Match public');
    checks = 0;
    expect(() => store.listSessionPage(options)).toThrow(SessionNameSearchLimitError);
    expect(checks).toBe(5000);
    expect(client.sqlite.inTransaction).toBe(false);
    expect(store.listSessionPage({ ...options, title: 'public' }).sessions[0]?.id).toBe('public');
  });

  it('checks the host projection before a matching row can authorize paging', () => {
    seed('z', '/workspace', 'Match one');
    seed('y', '/workspace', 'Match hidden');
    const acceptTitle = (value: string) => value !== 'Match hidden';
    expect(() => store.listSessionPage({ title: 'Match', limit: 1, acceptTitle })).toThrow(
      SessionDiscoveryBoundaryError,
    );
    expect(
      store
        .listSessionPage({ title: 'Match one', limit: 1, acceptTitle })
        .sessions.map((row) => row.id),
    ).toEqual(['z']);
    expect(store.listSessionPage({ acceptTitle }).sessions[1]?.title).toBeUndefined();
  });

  it.each([0, -1, 1.5, 101, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses invalid limit %s instead of an unbounded read',
    (limit) => {
      expect(() => store.listSessionPage({ limit })).toThrow(SessionDiscoveryBoundaryError);
    },
  );

  it('refuses invalid cursor/filter shape without echoing the supplied values', () => {
    expect(() =>
      store.listSessionPage({ cursor: { id: 'PRIVATE', updatedAt: 'not-an-iso-date' } }),
    ).toThrow('session discovery refused at the persistence boundary');
    expect(() => store.listSessionPage({ title: 'x'.repeat(257) })).toThrow(
      SessionDiscoveryBoundaryError,
    );
    expect(store.listSessionPage({ title: 'x'.repeat(256) }).sessions).toEqual([]);
  });

  it('loads a bounded discovery page without parsing snapshots or transcript bodies', () => {
    const insert = client.sqlite.prepare(
      'INSERT INTO agent_sessions (id, agent_slug, title, working_dir, context_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    client.sqlite.transaction(() => {
      for (let i = 0; i < 5000; i++)
        insert.run(
          `s-${String(i).padStart(5, '0')}`,
          'chat',
          'Saved session',
          '/workspace',
          JSON.stringify({ workingDir: '/workspace', fsScopeTier: 'project' }),
          Date.parse(timestamp),
          Date.parse(timestamp),
        );
    })();
    client.sqlite
      .prepare('UPDATE agent_sessions SET agent_snapshot = ?')
      .run('PRIVATE malformed snapshot');
    const page = store.listSessionPage({ workingDir: '/workspace', limit: 8 });
    expect(page.sessions).toHaveLength(8);
    expect(page.next).toBeDefined();
    expect(page.sessions[0]?.id).toBe('s-04999');
    const plan = client.sqlite
      .prepare(
        'EXPLAIN QUERY PLAN SELECT id, title FROM agent_sessions WHERE deleted_at IS NULL AND working_dir = ? ORDER BY updated_at DESC, id DESC LIMIT 9',
      )
      .all('/workspace');
    expect(JSON.stringify(plan)).toContain('idx_agent_sessions_working_dir_updated');
    expect(JSON.stringify(plan)).not.toContain('TEMP B-TREE');
  });
});
