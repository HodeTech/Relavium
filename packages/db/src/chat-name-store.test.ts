import { captureChatTitle, chatName, type ChatName } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createSessionStore } from './session-store.js';
import { createSessionUsageStore } from './session-usage-store.js';
import { createChatNameStore } from './chat-name-store.js';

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
