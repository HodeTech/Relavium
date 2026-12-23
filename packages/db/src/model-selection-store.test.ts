import { migrations } from './migration-stamp.js';
import { SessionUsageError } from './session-usage-write.js';
import { createSessionUsageStore } from './session-usage-store.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalModelSelectionSchema, type AgentSessionRecord } from '@relavium/shared';
import { it, expect } from 'vitest';
import { createClient, runMigrations } from './client.js';
import { createModelSelectionStore, ModelSelectionError } from './model-selection-store.js';
import { createHistoryArchiveStore } from './history-archive-store.js';
import { createSessionStore } from './session-store.js';

const session = { scope: 'session', ownerId: 'history' } as const;
const agent = { id: 'test', model: 'gpt-5.4-mini', provider: 'openai', system_prompt: 'Hello' };
const entry = {
  index: 0,
  model: agent.model,
  provider: agent.provider,
  maxAttempts: 2,
  deployment: {
    kind: 'official',
    provider: 'openai',
    protocol: 'openai-responses',
    route: 'responses',
    routeKey: 'a'.repeat(64),
  },
} as const;
const planRevision = 'b'.repeat(64);
const ts = '2026-12-12T00:00:00.000Z';
const legacy: AgentSessionRecord = {
  id: 'history',
  agentSlug: agent.id,
  agentSnapshot: agent,
  context: { workingDir: '/workspace', fsScopeTier: 'sandboxed' },
  status: 'ended',
  createdAt: ts,
  updatedAt: ts,
  totalInputTokens: 11,
  totalOutputTokens: 3,
  totalCostMicrocents: 444,
  totalConservativeMicrocents: 17,
};
const selection = LocalModelSelectionSchema.parse({
  version: 1,
  scope: 'session',
  toolAccess: 'text-only',
  agent,
  planRevision,
  entries: [entry],
});

it('keeps the legacy barrier, selection, grant and totals atomic across interrupted and stale conversions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'model-selection-'));
  const path = join(dir, 'history.db');
  const client = createClient(path);
  const second = createClient(path);
  try {
    runMigrations(client.db);
    const stale = createSessionStore(second.db);
    stale.createSession(legacy);
    const store = createModelSelectionStore(client.db);
    if (selection.scope !== 'session') throw new Error('Expected a session fixture');
    const token = store.legacyToken('history');
    second.sqlite.exec("UPDATE agent_sessions SET title='changed'");
    expect(() => store.adoptSession('history', token, selection)).toThrow(ModelSelectionError);
    const changed = store.legacyToken('history');
    expect(() =>
      store.adoptSession('history', changed, { ...selection, entries: [{ ...entry, index: 1 }] }),
    ).toThrow(ModelSelectionError);
    expect(stale.loadSession('history')?.agentSnapshot).toEqual(agent);
    expect(store.read(session)).toEqual({ revision: 0, selection: null });
    stale.appendMessage({
      sessionId: 'history',
      id: 'late',
      role: 'user',
      sequenceNumber: 0,
      timestamp: ts,
      content: [{ type: 'text', text: 'late turn' }],
    });
    expect(() => store.adoptSession('history', changed, selection)).toThrow(ModelSelectionError);
    const reviewed = store.legacyToken('history');
    client.sqlite.exec(
      'CREATE TEMP TRIGGER skip_choice BEFORE INSERT ON local_model_selections BEGIN SELECT RAISE(IGNORE); END;',
    );
    expect(() => store.adoptSession('history', reviewed, selection)).toThrow(ModelSelectionError);
    expect(stale.loadSession('history')?.agentSnapshot).toEqual(agent);
    expect(store.read(session)).toEqual({ revision: 0, selection: null });
    client.sqlite.exec('DROP TRIGGER skip_choice');
    store.adoptSession('history', reviewed, selection);
    expect(stale.loadFull('history')?.session).toMatchObject({
      totalCostMicrocents: 444,
      totalConservativeMicrocents: 17,
    });
    expect(stale.loadSession('history')?.agentSnapshot).toBeUndefined();
    expect(() => stale.updateSession(legacy)).toThrow();
    expect(() =>
      stale.appendMessage({
        sessionId: 'history',
        id: 'new',
        role: 'user',
        sequenceNumber: 1,
        timestamp: ts,
        content: [{ type: 'text', text: 'old turn' }],
      }),
    ).toThrow();
    expect(() => second.sqlite.exec("DELETE FROM agent_sessions WHERE id='history'")).toThrow();
    expect(() =>
      second.sqlite.exec('INSERT OR REPLACE INTO agent_sessions SELECT * FROM agent_sessions'),
    ).toThrow();
    expect(createModelSelectionStore(second.db).read(session)).toEqual({ revision: 1, selection });
    expect(() => store.compareAndSet(session, 1, null)).toThrow(ModelSelectionError);
    expect(stale.loadMessages('history')).toHaveLength(1);
    expect(stale.loadSession('history')?.agentSnapshot).toBeUndefined();
  } finally {
    client.sqlite.close();
    second.sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each(['active', 'idle', 'exported', 'pending', 'incomplete'] as const)(
  'keeps legacy ownership when a session becomes %s before conversion',
  (state) => {
    const client = createClient(':memory:');
    try {
      runMigrations(client.db);
      const sessions = createSessionStore(client.db);
      sessions.createSession(legacy);
      const store = createModelSelectionStore(client.db);
      if (selection.scope !== 'session') throw new Error('Expected a session fixture');
      const reviewed = store.legacyToken(legacy.id);
      if (state === 'pending' || state === 'incomplete') {
        const usage = createSessionUsageStore(client.db);
        const receipt = usage.beginInvocation({
          sessionId: legacy.id,
          producerId: 'chat',
          dispatchId: 'turn-1',
          model: agent.model,
          round: 0,
          chainAttempt: 1,
        });
        if (state === 'incomplete') {
          expect(
            usage.disposition(receipt, {
              kind: 'incomplete',
              evidence: { kind: 'missing', reason: 'not_reported' },
            }),
          ).toBe(true);
        }
      } else sessions.updateSession({ ...legacy, status: state });
      expect(() => store.legacyToken(legacy.id)).toThrow(ModelSelectionError);
      expect(() => store.adoptSession(legacy.id, reviewed, selection)).toThrow(ModelSelectionError);
      expect(store.read(session)).toEqual({ revision: 0, selection: null });
      expect(sessions.loadSession(legacy.id)?.agentSnapshot).toEqual(agent);
    } finally {
      client.sqlite.close();
    }
  },
);

it('distinguishes an old store from the loss of protected choices after migration', () => {
  const client = createClient(':memory:');
  try {
    const store = createModelSelectionStore(client.db);
    expect(store.read(session)).toEqual({ revision: 0, selection: null });
    runMigrations(client.db);
    client.sqlite.exec('DROP TABLE local_model_selections');
    expect(() => store.read(session)).toThrow(ModelSelectionError);
    expect(
      client.sqlite
        .prepare('DELETE FROM __drizzle_migrations WHERE created_at >= ?')
        .run(migrations['0052_model_selection_and_discovery']).changes,
    ).toBeGreaterThan(0);
    expect(() => store.read(session)).toThrow(ModelSelectionError);
    for (const damage of [
      'UPDATE __drizzle_migrations SET created_at=NULL',
      'DELETE FROM __drizzle_migrations',
      'DROP TABLE __drizzle_migrations',
    ]) {
      client.sqlite.exec(damage);
      expect(() => store.read(session)).toThrow(ModelSelectionError);
    }
  } finally {
    client.sqlite.close();
  }
});

it('preserves tombstone revisions, refuses unknown selection formats and blocks predecessor project overwrites', () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const store = createModelSelectionStore(client.db);
    const key = { scope: 'project', ownerId: 'c'.repeat(64) } as const;
    const choice = LocalModelSelectionSchema.parse({
      version: 1,
      scope: 'project',
      entries: [entry],
      planRevision,
    });
    expect(store.compareAndSet(key, 0, choice).revision).toBe(1);
    expect(() =>
      client.sqlite
        .prepare(
          'INSERT OR REPLACE INTO project_chat_model_defaults(project_key,provider,model) VALUES(?,?,?)',
        )
        .run(key.ownerId, 'openai', 'x'),
    ).toThrow(/Protected model/);
    expect(store.compareAndSet(key, 1, null)).toEqual({ revision: 2, selection: null });
    expect(() => store.compareAndSet(key, 0, choice)).toThrow(ModelSelectionError);
    expect(store.compareAndSet(key, 2, choice).revision).toBe(3);
    client.sqlite.exec(`UPDATE local_model_selections SET value='{"version":99}'`);
    expect(() => store.read(key)).toThrow(ModelSelectionError);
  } finally {
    client.sqlite.close();
  }
});

it.each([false, true])(
  'preserves prior usage uncertainty (%s) when adopting a session',
  (tainted) => {
    const client = createClient();
    try {
      runMigrations(client.db);
      if (selection.scope !== 'session') throw new Error('Expected a session');
      const { id, agentSnapshot, agentSlug, context, createdAt } = legacy;
      const usage = createSessionUsageStore(client.db);
      usage.createFreshSession({ id, agentSnapshot, agentSlug, context, createdAt });
      const sessions = createSessionStore(client.db);
      const saved = sessions.loadSession(id);
      if (!saved) throw new Error('Missing session');
      sessions.updateSession({ ...saved, status: 'ended' });
      if (tainted) client.sqlite.exec("UPDATE agent_sessions SET title='changed'");
      const coverage = usage.loadCoverage(id);
      expect(coverage?.coverage.unverified).toBe(tainted);
      const choices = createModelSelectionStore(client.db);
      choices.adoptSession(id, choices.legacyToken(id), selection);
      expect(usage.loadCoverage(id)).toEqual(coverage);
    } finally {
      client.sqlite.close();
    }
  },
);

it.each(['INSERT', 'UPDATE OF usage_unverified', 'UPDATE OF usage_ack_revision'])(
  'rolls back an ignored owner %s',
  (operation) => {
    const client = createClient();
    try {
      runMigrations(client.db);
      if (selection.scope !== 'session') throw new Error('Expected a session');
      const { id, agentSnapshot, agentSlug, context, createdAt } = legacy;
      const seed = { id, agentSnapshot, agentSlug, context, createdAt };
      const usage = createSessionUsageStore(client.db);
      client.sqlite.exec(
        `CREATE TEMP TRIGGER ignored BEFORE ${operation} ON agent_sessions BEGIN SELECT RAISE(IGNORE); END`,
      );
      expect(() => usage.createFreshSession(seed, selection)).toThrow(SessionUsageError);
      expect(createSessionStore(client.db).loadSession(id)).toBeUndefined();
      expect(createModelSelectionStore(client.db).read(session).selection).toBeNull();
      client.sqlite.exec('DROP TRIGGER ignored');
      usage.createFreshSession(seed, selection);
      expect(createModelSelectionStore(client.db).read(session).revision).toBe(1);
    } finally {
      client.sqlite.close();
    }
  },
);

it('keeps immutable attempt attribution when a protected session changes before settlement', () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const sessions = createSessionStore(client.db);
    sessions.createSession(legacy);
    const choices = createModelSelectionStore(client.db);
    if (selection.scope !== 'session') throw new Error('Expected a session');
    choices.adoptSession('history', choices.legacyToken('history'), selection);
    const usage = createSessionUsageStore(client.db);
    const pending = {
      sessionId: 'history',
      producerId: 'chat',
      dispatchId: 'turn-1',
      model: agent.model,
      round: 0,
      chainAttempt: 1,
      selection: { revision: 1, slot: 0 },
    };
    expect(() => usage.beginInvocation({ ...pending, model: '' })).toThrow(SessionUsageError);
    expect(() => usage.beginInvocation({ ...pending, round: -1 })).toThrow(SessionUsageError);
    expect(() => usage.beginInvocation({ ...pending, model: 'wrong' })).toThrow(
      ModelSelectionError,
    );
    expect(() =>
      usage.beginInvocation({ ...pending, selection: { revision: 1, slot: 1 } }),
    ).toThrow(ModelSelectionError);
    expect(choices.recentAttempts('history')).toEqual([]);
    client.sqlite.exec(
      'CREATE TEMP TRIGGER skip_attempt BEFORE INSERT ON session_model_attempts BEGIN SELECT RAISE(IGNORE); END;',
    );
    expect(() => usage.beginInvocation(pending)).toThrow(ModelSelectionError);
    client.sqlite.exec('DROP TRIGGER skip_attempt');
    for (const operation of [
      'UPDATE OF usage_invocation_high_water ON agent_sessions',
      'INSERT ON session_usage_invocations',
    ]) {
      client.sqlite.exec(
        `CREATE TEMP TRIGGER skip_invocation BEFORE ${operation} BEGIN SELECT RAISE(IGNORE); END`,
      );
      expect(() => usage.beginInvocation(pending)).toThrow(SessionUsageError);
      expect(choices.recentAttempts('history')).toEqual([]);
      client.sqlite.exec('DROP TRIGGER skip_invocation');
    }
    const receipt = usage.beginInvocation(pending);
    expect(receipt.invocation.ordinal).toBe(1);
    expect(choices.recentAttempts('history')).toMatchObject([{ state: 'pending' }]);
    const next = LocalModelSelectionSchema.parse({ ...selection, toolAccess: 'authored' });
    choices.compareAndSet(session, 1, next);
    expect(() => usage.beginInvocation(pending)).toThrow(ModelSelectionError);
    expect(() => sessions.reserveEffectTurnKey('history', 1)).toThrow(ModelSelectionError);
    expect(sessions.reserveEffectTurnKey('history', 2)).toBe(1);
    const turn = {
      session: legacy,
      messages: [
        {
          message: {
            sessionId: 'history',
            sequenceNumber: 0,
            id: 'msg-1',
            role: 'user' as const,
            content: [{ type: 'text' as const, text: 'hello' }],
            timestamp: ts,
          },
        },
      ],
    };
    expect(() => sessions.writeTurn({ ...turn, selectionRevision: 1 })).toThrow(
      ModelSelectionError,
    );
    sessions.writeTurn({ ...turn, selectionRevision: 2 });
    expect(sessions.loadSession('history')?.agentSnapshot).toBeUndefined();
    expect(() => sessions.updateSession(legacy)).toThrow();
    const cost = {
      usageReceipt: receipt,
      sessionId: 'history',
      id: 'cost',
      model: agent.model,
      ts: 5,
      inputTokens: 5,
      outputTokens: 2,
      priced: true,
      costMicrocents: 147,
    };
    expect(sessions.recordSessionCost(cost)).toBe(true);
    expect(sessions.recordSessionCost(cost)).toBe(false);
    for (const changed of [
      { costMicrocents: 148 },
      { cacheReadTokens: 1 },
      { priced: false },
      { inputTokens: 6 },
    ])
      expect(() => sessions.recordSessionCost({ ...cost, ...changed })).toThrow(
        'session usage coverage',
      );
    expect(() =>
      usage.disposition(receipt, { kind: 'not_invoked', reason: 'credentials' }),
    ).toThrow('session usage coverage');
    expect(sessions.loadSession('history')?.totalCostMicrocents).toBe(591);
    expect(choices.recentAttempts('history')).toMatchObject([
      { state: 'complete', costMicrocents: 147, selectionRevision: 1, slot: 0 },
    ]);
    const rejected = usage.beginInvocation({ ...pending, selection: { slot: 0, revision: 2 } });
    expect(usage.disposition(rejected, { kind: 'not_invoked', reason: 'credentials' })).toBe(true);
    expect(usage.disposition(rejected, { kind: 'not_invoked', reason: 'credentials' })).toBe(false);
    expect(() => usage.disposition(rejected, { kind: 'not_invoked', reason: 'cancelled' })).toThrow(
      'session usage coverage',
    );
    expect(choices.recentAttempts('history')[0]).toMatchObject({
      state: 'not_invoked',
      costMicrocents: null,
      selectionRevision: 2,
    });
    const late = usage.beginInvocation({ ...pending, selection: { slot: 0, revision: 2 } });
    const first = {
      kind: 'incomplete',
      evidence: { kind: 'missing', reason: 'not_reported' },
    } as const;
    const final = {
      kind: 'incomplete',
      evidence: { kind: 'partial', known: { inputTokens: 3 }, reason: 'missing_fields' },
    } as const;
    client.sqlite.exec(
      'CREATE TEMP TRIGGER skipped BEFORE UPDATE OF coverage_state ON session_usage_invocations BEGIN SELECT RAISE(IGNORE); END',
    );
    expect(() => usage.disposition(late, first)).toThrow(SessionUsageError);
    client.sqlite.exec('DROP TRIGGER skipped');
    expect(usage.disposition(late, first)).toBe(true);
    expect(usage.disposition(late, final)).toBe(false);
    client.sqlite.exec(
      'CREATE TEMP TRIGGER skipped BEFORE DELETE ON session_usage_invocations BEGIN SELECT RAISE(IGNORE); END',
    );
    expect(() => usage.retire(late)).toThrow(SessionUsageError);
    client.sqlite.exec('DROP TRIGGER skipped');
    usage.retire(late);
    expect(usage.disposition(late, final)).toBe(false);
    expect(() => usage.disposition(late, first)).toThrow('session usage coverage');
    expect(choices.recentAttempts('history')[0]?.state).toBe('incomplete');
    expect(sessions.loadSessionCostBreakdown('history').coverage.unknownCalls).toBe(1);
    expect(choices.read(session)).toMatchObject({ revision: 2, selection: next });
  } finally {
    client.sqlite.close();
  }
});

it('maintains protected and ordinary sessions atomically without opening a transcript writer', async () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const sessions = createSessionStore(client.db);
    sessions.createSession(legacy);
    sessions.createSession({ ...legacy, id: 'ordinary', totalConservativeMicrocents: 0 });
    const choices = createModelSelectionStore(client.db);
    if (selection.scope !== 'session') throw new Error('Expected a session');
    choices.adoptSession('history', choices.legacyToken('history'), selection);
    sessions.recordSessionCost({
      id: 'cost',
      sessionId: 'history',
      model: agent.model,
      ts: 5,
      inputTokens: 2,
      outputTokens: 3,
      priced: true,
      costMicrocents: 7,
    });
    sessions.recordSessionConservativeCommitment({
      id: 'hold',
      sessionId: 'history',
      model: agent.model,
      estimateMicrocents: 15,
      ts: 6,
    });
    expect(
      sessions.releaseSessionConservativeCommitments('history', 7, {
        id: 'release',
        sequenceNumber: 1,
        timestamp: ts,
      }),
    ).toBe(32);
    const archives = createHistoryArchiveStore(client.db, '/workspace', {
      uuid: () => 'review-archive',
      now: () => Date.parse(ts) + 1000,
      heldRuns: () => new Set(),
    });
    const { archive } = (await archives.prepare()).publish();
    expect(archive.sessionCount).toBe(2);
    expect(() =>
      choices.compareAndSet(session, 1, { ...selection, planRevision: 'c'.repeat(64) }),
    ).toThrow(ModelSelectionError);
    archives.restore(archive);
    expect(choices.read(session)).toEqual({ revision: 1, selection });
    expect(sessions.loadSession('history')).toMatchObject({
      totalCostMicrocents: 451,
      totalConservativeMicrocents: 0,
    });
    expect(choices.read(session)).toEqual({ revision: 1, selection });
    expect(() => sessions.updateSession(legacy)).toThrow();
    expect(() =>
      client.sqlite.exec("UPDATE agent_sessions SET title='old writer' WHERE id='history'"),
    ).toThrow();
  } finally {
    client.sqlite.close();
  }
});
