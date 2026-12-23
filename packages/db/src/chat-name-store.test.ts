import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captureChatTitle, chatName, type ChatName } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSessionStore } from './session-store.js';
import { createChatHistoryStore } from './chat-history-store.js';
import { createSessionUsageStore } from './session-usage-store.js';
import { ChatNameError, createChatNameStore } from './chat-name-store.js';

const createdAt = '2026-12-17T12:00:00.000Z';
const id = 'chat';
const workingDir = '/work';
const seed = {
  id,
  createdAt,
  context: { workingDir, fsScopeTier: 'project' as const },
  agentSlug: 'test',
};
const project = (input: string) => input;
function name(value: string): ChatName {
  const parsed = chatName(value, project);
  if (!parsed) throw new Error('Bad fixture');
  return parsed;
}
function setup(client: DbClient) {
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  const usage = createSessionUsageStore(client.db);
  const names = createChatNameStore(client.db);
  usage.createFreshSession(seed);
  const initial = store.loadSession(id);
  if (!initial) throw new Error('Missing fixture');
  const verify = vi.fn(() => true);
  const target = { id, workingDir, verify };
  const read = () => names.read(id, workingDir);
  const write = (text: string, expectedRevision: number) =>
    names.rename({ ...target, expectedRevision, name: name(text) });
  const turn = (text: string, sequence = 0) => {
    const localName = captureChatTitle([{ origin: 'authored', text }], project, project);
    store.writeTurn({
      session: initial,
      ...(localName ? { localName } : {}),
      messages: (['user', 'assistant'] as const).map((role, index) => ({
        message: {
          id: 'msg-' + (sequence + index),
          role,
          sessionId: id,
          sequenceNumber: sequence + index,
          timestamp: createdAt,
          content: [{ type: 'text', text: index === 0 ? text : 'reply' }],
        },
      })),
    });
  };
  return { initial, store, names, usage, target, turn, read, write };
}

describe('ADR-0243 · independent names and first publication', () => {
  let client: DbClient;
  beforeEach(() => {
    client = createClient(':memory:');
  });
  afterEach(() => client.sqlite.close());
  it('rolls back a predecessor title repair if ownership lapses before the rename commits', () => {
    const { target, write, read } = setup(client);
    client.sqlite.exec("UPDATE agent_sessions SET title='Earlier choice'");
    target.verify.mockReturnValueOnce(true).mockReturnValueOnce(false);
    expect(() => write('New label', 0)).toThrow(ChatNameError);
    expect(client.sqlite.prepare('SELECT seed FROM session_names').get()).toEqual({
      seed: 'pending',
    });
    expect(read()).toMatchObject({ seed: 'legacy', hidden: true, revision: 0 });
    expect(write('Retry', 0)).toBe(true);
  });
  it.each(['turn', 'rename', 'export', 'manual'])(
    'recovers a predecessor title during %s without using it as a display name',
    (first) => {
      const { read, write, turn, store, usage } = setup(client);
      const manual = first === 'manual';
      if (manual) write('My label', 0);
      client.sqlite.exec("UPDATE agent_sessions SET title='Old writer title'");
      const before = client.sqlite.prepare('SELECT seed, title_generation FROM session_names');
      expect(read()).toMatchObject({ seed: 'legacy', hidden: true });
      expect(read()?.title).toBe(manual ? 'My label' : undefined);
      expect(store.listSessionPage({ title: 'Old writer' }).sessions).toHaveLength(0);
      const history = createChatHistoryStore(client.db, workingDir, {
        uuid: () => 'id',
        now: () => 1,
        heldSessions: () => new Set(),
        writerHeld: () => false,
      });
      const page = history.list('move', { limit: 1 });
      expect(page.rows).toHaveLength(1);
      expect(page.rows[0]?.title).toBe(manual ? 'My label' : undefined);
      expect(before.get()).toEqual({ seed: 'pending', title_generation: '' });
      expect(() => client.sqlite.exec('UPDATE agent_sessions SET title=NULL')).toThrow(
        'already fixed',
      );
      if (first === 'export') {
        const source = store.readExport(id);
        if (!source) throw new Error('Missing export owner');
        expect(store.authorizeExport({ source, verify: undefined })).toEqual(source);
      } else if (first === 'rename') write('My label', 0);
      else turn('New subject');
      expect(before.get()).toEqual({ seed: 'legacy', title_generation: '' });
      if (first === 'rename' || first === 'export') turn('New subject');
      expect(store.loadSession(id)?.title).toBe('Old writer title');
      expect(store.loadFull(id)?.messages).toHaveLength(2);
      expect(read()?.title).toBe(manual || first === 'rename' ? 'My label' : undefined);
      expect(write('Final label', manual || first === 'rename' ? 1 : 0)).toBe(true);
      expect(read()).toMatchObject({ title: 'Final label', source: 'user', hidden: true });
      expect(usage.loadCoverage(id)?.coverage.unverified).toBe(true);
    },
  );
  it.each(['fresh', 'generic'] as const)(
    'rolls back %s creation if name initialization is skipped',
    (kind) => {
      const { store, usage, initial } = setup(client);
      client.sqlite.exec(
        'CREATE TEMP TRIGGER skip_name BEFORE INSERT ON session_names BEGIN SELECT RAISE(IGNORE); END',
      );
      const create = () =>
        kind === 'fresh'
          ? usage.createFreshSession({ ...seed, id: 'second' })
          : store.createSession({ ...initial, id: 'second' });
      expect(create).toThrow(ChatNameError);
      expect(store.loadSession('second')).toBeUndefined();
      expect(usage.loadCoverage('second')).toBeUndefined();
      client.sqlite.exec('DROP TRIGGER skip_name');
      create();
      expect(store.loadSession('second')?.id).toBe('second');
    },
  );
  it('preserves failed admission when restoring the writer timeout also fails', () => {
    const { write, target } = setup(client);
    const failure = new Error('admission refused');
    const cleanup = new Error('timeout unavailable');
    const pragma = client.sqlite.pragma.bind(client.sqlite);
    pragma('busy_timeout = 321');
    vi.spyOn(client.db, 'transaction').mockImplementation(() => {
      throw failure;
    });
    vi.spyOn(client.sqlite, 'pragma').mockImplementation((setting, options) => {
      if (setting === 'busy_timeout = 321') throw cleanup;
      return pragma(setting, options);
    });
    try {
      write('Saved', 0);
      expect.unreachable('Expected both database failures.');
    } catch (cause) {
      if (!(cause instanceof AggregateError)) throw cause;
      expect(cause.cause).toBe(failure);
      expect(cause.errors).toEqual([failure, cleanup]);
    }
    expect(target.verify).not.toHaveBeenCalled();
  });

  it('refuses a contended rename without waiting and retains the original writer timeout', () => {
    const root = mkdtempSync(join(tmpdir(), 'relavium-rename-'));
    const path = join(root, 'history.db');
    const writer = createClient(path);
    try {
      const { read, write, target, usage } = setup(writer);
      const before = usage.loadCoverage(id);
      const other = createClient(path);
      try {
        writer.sqlite.pragma('busy_timeout = 321');
        const timeout = () => writer.sqlite.pragma('busy_timeout', { simple: true });
        const transaction = writer.db.transaction.bind(writer.db);
        const admission: unknown[] = [];
        vi.spyOn(writer.db, 'transaction').mockImplementation((body, options) => {
          admission.push(timeout());
          return transaction(body, options);
        });
        other.sqlite.exec('BEGIN IMMEDIATE');
        // Check the real admission order, without depending on scheduler timing.
        try {
          write('Saved', 0);
          expect.unreachable('Another writer owns the transaction.');
        } catch (error) {
          expect(error).toMatchObject({ code: 'SQLITE_BUSY' });
        }
        expect(admission).toEqual([0]);
        expect(target.verify).not.toHaveBeenCalled();
        expect(timeout()).toBe(321);
        expect(writer.sqlite.inTransaction).toBe(false);
        expect(read()?.revision).toBe(0);
        other.sqlite.exec('ROLLBACK');
        target.verify.mockImplementation(() => timeout() === 321);
        expect(write('Saved', 0)).toBe(true);
        expect(read()?.title).toBe('Saved');
        expect(() => write('Stale', 0)).toThrow(ChatNameError);
        expect(timeout()).toBe(321);
        expect(usage.loadCoverage(id)).toEqual(before);
        expect(admission.at(-1)).toBe(321);
      } finally {
        other.sqlite.close();
      }
    } finally {
      writer.sqlite.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('locks the first local topic for export and keeps it through a later rename', () => {
    const { turn, store, read, write } = setup(client);
    const request = 'Hello, could you please review the model picker? Thanks!';
    turn(request);
    expect(read()).toMatchObject({ source: 'local', title: 'Review the model picker' });
    expect(store.loadSession(id)?.title).toBe('Review the model picker');
    turn('Do something else', 2);
    expect(read()?.title).toBe('Review the model picker');
    write('Model selection', 1);
    expect(read()?.title).toBe('Model selection');
    expect(store.loadSession(id)?.title).toBe('Review the model picker');
  });
  it('fixes the seed only with a retained turn and leaves later naming independent', () => {
    const { turn, store, read, write, initial, usage } = setup(client);
    expect(read()).toMatchObject({ seed: 'pending', revision: 0, source: 'none' });
    turn('Hello!');
    expect(read()).toMatchObject({ seed: 'fixed', revision: 0, source: 'none' });
    turn('Fix CI', 2);
    expect(store.loadSession(id)?.title).toBeUndefined();
    expect(read()).toMatchObject({ source: 'local', revision: 1, title: 'Fix CI' });
    const original = store.loadFull(id);
    const before = usage.loadCoverage(id);
    write('Fix CI', 1);
    expect(read()).toMatchObject({ source: 'user', revision: 2, title: 'Fix CI' });
    write('Fix CI', 2);
    expect(read()?.revision).toBe(2);
    write('Rebuild API', 2);
    expect(store.loadFull(id)).toEqual(original);
    expect(usage.loadCoverage(id)).toEqual(before);
    store.updateSession({ ...initial, title: 'stale title' });
    turn('New subject', 4);
    expect(read()).toMatchObject({ source: 'user', revision: 3, title: 'Rebuild API' });
    expect(store.loadSession(id)?.title).toBeUndefined();
  });
  it('keeps a manual edit made before the first retained turn out of the workflow', () => {
    const { turn, store, read, write, initial } = setup(client);
    write('User choice', 0);
    turn('Implementation task');
    store.updateSession(initial);
    expect(read()).toMatchObject({ title: 'User choice', source: 'user', seed: 'fixed' });
    expect(store.loadSession(id)?.title).toBe('Implementation task');
    expect(() => client.sqlite.exec('UPDATE agent_sessions SET title = NULL')).toThrow(
      'already fixed',
    );
  });
  it('locks an empty export before the first task, but a cancelled read leaves no choice', () => {
    const { turn, store, read, names, target } = setup(client);
    expect(read()?.seed).toBe('pending');
    names.fixFallback(target);
    runMigrations(client.db);
    turn('Prepare launch');
    expect(store.loadSession(id)?.title).toBeUndefined();
    expect(read()?.title).toBe('Prepare launch');
  });
  it('rolls back both names with the first exchange', () => {
    const { store, turn, read } = setup(client);
    client.sqlite.exec(
      "CREATE TRIGGER stop_name BEFORE UPDATE ON session_names BEGIN SELECT raise(ABORT,'fixture'); END",
    );
    expect(() => turn('First task')).toThrow();
    expect(store.loadFull(id)?.messages).toEqual([]);
    expect(store.loadSession(id)?.title).toBeUndefined();
    expect(read()?.seed).toBe('pending');
    client.sqlite.exec('DROP TRIGGER stop_name');
    turn('Retry task');
    expect(store.loadSession(id)?.title).toBe('Retry task');
  });
  it('guards the revision, writer, canonical directory and eligibility inside publication', () => {
    const { read, write, names, target } = setup(client);
    write('Name', 0);
    expect(() => write('Old', 0)).toThrow();
    const edit = { ...target, expectedRevision: 1, name: name('New') };
    expect(() => names.rename({ ...edit, workingDir: '/other' })).toThrow();
    expect(() => names.rename({ ...edit, verify: () => false })).toThrow();
    expect(read()?.title).toBe('Name');
    client.sqlite.exec("UPDATE agent_sessions SET working_dir='/other'");
    expect(() => names.rename({ ...edit, workingDir: '/other' })).toThrow();
    client.sqlite.exec("UPDATE agent_sessions SET working_dir='/work',deleted_at=5");
    expect(() => names.rename(edit)).toThrow();
    expect(read()).toBeUndefined();
  });
  it.each(['none', 'different local'] as const)(
    'refuses contradictory fixed text evidence (%s)',
    (origin) => {
      const { turn, read, write, store } = setup(client);
      turn('Saved task');
      if (origin === 'none')
        client.sqlite.exec(
          "UPDATE session_names SET source='none',revision=0,value=null,comparison=null",
        );
      else client.sqlite.exec("UPDATE session_names SET value='Changed',comparison='Changed'");
      expect(read).toThrow();
      expect(() => store.readExport(id)).toThrow();
      expect(() => write('New', origin === 'none' ? 0 : 1)).toThrow();
    },
  );
  it('rejects duplicate project fields in the stored ownership record', () => {
    const { store, read, write } = setup(client);
    client.sqlite
      .prepare('UPDATE agent_sessions SET context_json=?')
      .run('{"workingDir":"/other","workingDir":"/work","fsScopeTier":"project"}');
    expect(read).toThrow();
    expect(() => write('New', 0)).toThrow();
    expect(() => store.readExport(id)).toThrow();
    expect(client.sqlite.prepare('SELECT seed,revision FROM session_names').get()).toEqual({
      seed: 'pending',
      revision: 0,
    });
  });
  it('uses the effective value for literal filtering and never searches the seed', () => {
    const { store, write, turn } = setup(client);
    turn('Original');
    const title = 'Ödeme 100%_\\done...';
    write(title, 1);
    expect(store.listSessionPage({ title: 'Original' }).sessions).toHaveLength(0);
    expect(store.listSessionPage({ title: title.normalize('NFD') }).sessions).toMatchObject([
      { id, title },
    ]);
    expect(store.listSessionPage({ title: '100__' }).sessions).toHaveLength(0);
    expect(store.listSessions()[0]?.title).toBe(title);
  });
});

it('treats post-upgrade predecessor inserts as legacy without reading or changing their labels', () => {
  const client = createClient();
  try {
    const { store, names, usage, initial } = setup(client);
    const insert = client.sqlite.prepare(
      "INSERT INTO agent_sessions (id,agent_slug,working_dir,fs_scope_tier,context_json,created_at,updated_at,title) VALUES (?, 'chat', ?, 'project', ?, 0, 0, ?)",
    );
    for (const [owner, title] of [
      ['old', 'Legacy fragment'],
      ['blank', null],
    ] as const) {
      insert.run(owner, workingDir, JSON.stringify(seed.context), title);
      const previous = names.read(owner, workingDir);
      expect(previous).toMatchObject({ seed: 'legacy', source: 'none', hidden: !!title });
      expect(previous?.title).toBeUndefined();
      const source = store.readExport(owner);
      if (!source) throw new Error('Missing export owner');
      expect(store.authorizeExport({ source, verify: undefined }).seed).toBe('legacy');
      expect(() =>
        client.sqlite.prepare("UPDATE agent_sessions SET title='Changed' WHERE id=?").run(owner),
      ).toThrow('already fixed');
      store.writeTurn({
        session: { ...initial, id: owner },
        localName: { ...name('New task'), clipped: false },
        messages: (['user', 'assistant'] as const).map((role, index) => ({
          message: {
            id: owner + index,
            role,
            sessionId: owner,
            sequenceNumber: index,
            timestamp: createdAt,
            content: [{ type: 'text', text: index ? 'reply' : 'New task' }],
          },
        })),
      });
      expect(store.loadSession(owner)?.title).toBe(title ?? undefined);
      expect(usage.loadCoverage(owner)?.coverage.unverified).toBe(true);
      expect(names.read(owner, workingDir)?.title).toBe(title ? undefined : 'New task');
      expect(
        names.rename({
          id: owner,
          workingDir,
          verify: () => true,
          name: name('Reviewed'),
          expectedRevision: title ? 0 : 1,
        }),
      ).toBe(true);
      expect(names.read(owner, workingDir)).toMatchObject({
        seed: 'legacy',
        source: 'user',
        title: 'Reviewed',
      });
      expect(store.readExport(owner)).toMatchObject({ seed: 'legacy', hidden: !!title });
      expect(
        store.loadSessionCostBreakdown(owner, { includeTitles: true }).titles?.fromCreation,
      ).toBe(false);
    }
  } finally {
    client.sqlite.close();
  }
});

it('only awards creation coverage to explicit fresh owners, never to generic imports', () => {
  const client = createClient();
  try {
    const { store, initial, usage } = setup(client);
    store.createSession({ ...initial, id: 'copy', title: 'Unverified old prefix' });
    const covered = (owner: string) =>
      store.loadSessionCostBreakdown(owner, { includeTitles: true }).titles?.fromCreation;
    expect(covered(id)).toBe(true);
    expect(covered('copy')).toBe(false);
    expect(usage.loadCoverage('copy')?.coverage.unverified).toBe(true);
    expect(store.listSessionPage().sessions.find((s) => s.id === 'copy')?.title).toBeUndefined();
  } finally {
    client.sqlite.close();
  }
});
