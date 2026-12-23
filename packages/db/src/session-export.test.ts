import { withRestoration } from './connection-settings.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalModelSelectionSchema, type AgentSessionRecord } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, runMigrations, type DbClient } from './client.js';
import { createModelSelectionStore } from './model-selection-store.js';
import { ChatNameError } from './chat-name-store.js';
import { createSessionStore } from './session-store.js';
import { createSessionUsageStore } from './session-usage-store.js';

const createdAt = '2026-12-17T00:00:00.000Z';
const agent = { id: 'test', model: 'gpt-5.4-mini', provider: 'openai', system_prompt: 'Hello' };
const session: AgentSessionRecord = {
  id: 'history',
  agentSlug: agent.id,
  agentSnapshot: agent,
  context: { workingDir: '/work', fsScopeTier: 'sandboxed' },
  status: 'ended',
  createdAt,
  updatedAt: createdAt,
  totalInputTokens: 23,
  totalOutputTokens: 7,
  totalCostMicrocents: 128,
  totalConservativeMicrocents: 350,
};
const meta = { path: '/work/out.yaml', at: '2026-12-17T00:01:00.000Z', verify: () => true };
let dir: string;
let client: DbClient;
let second: DbClient;
function data() {
  const store = createSessionStore(client.db);
  const other = createSessionStore(second.db);
  const source = store.readExport(session.id);
  if (!source) throw new Error('Missing fixture');
  return { store, other, source };
}
describe('ADR-0243 · guarded session export', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'session-export-'));
    const file = join(dir, 'history.db');
    client = createClient(file);
    runMigrations(client.db);
    createSessionStore(client.db).createSession(session);
    second = createClient(file);
  });
  afterEach(() => {
    withRestoration(
      () => client?.sqlite.close(),
      () => second?.sqlite.close(),
      () => {
        if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      },
    );
  });
  it('survives reopen with no usage, activity or transcript change and rejects a second lock', () => {
    const { store, other, source } = data();
    const usage = createSessionUsageStore(client.db);
    const before = usage.loadCoverage(session.id);
    expect(() => store.authorizeExport({ source, verify: undefined })).toThrow(ChatNameError);
    expect(() => other.authorizeExport({ source, verify: meta.verify })).toThrow(ChatNameError);
    expect(store.authorizeExport({ source, verify: meta.verify })).toMatchObject({
      seed: 'fixed',
      revision: source.revision,
    });
    expect(() => store.authorizeExport({ source, verify: meta.verify })).toThrow(ChatNameError);
    expect(other.readExport(session.id)).toMatchObject({ seed: 'fixed' });
    expect(other.loadFull(session.id)).toEqual({ session, messages: [] });
    expect(usage.loadCoverage(session.id)).toEqual(before);
  });
  it('rolls back a failed lock and rejects a changed workspace or transcript on another connection', () => {
    const { store, source, other } = data();
    client.sqlite.exec(
      "CREATE TEMP TRIGGER stop_lock BEFORE UPDATE ON session_names BEGIN SELECT RAISE(ABORT,'fixture'); END",
    );
    expect(() => store.authorizeExport({ source, verify: meta.verify })).toThrow();
    client.sqlite.exec('DROP TRIGGER stop_lock');
    expect(store.readExport(session.id)).toEqual(source);
    expect(() =>
      store.authorizeExport({ source: { ...source, workingDir: '/other' }, verify: meta.verify }),
    ).toThrow(ChatNameError);
    other.appendMessage({
      id: 'late',
      sessionId: session.id,
      role: 'user',
      sequenceNumber: 0,
      timestamp: createdAt,
      content: [{ type: 'text', text: 'later' }],
    });
    expect(() => store.authorizeExport({ source, verify: meta.verify })).toThrow(ChatNameError);
    expect(store.readExport(session.id)?.seed).toBe('pending');
  });
  it('never replays a full row over another writer or revives a deleted chat', () => {
    const { store, source, other } = data();
    const locked = store.authorizeExport({ source, verify: meta.verify });
    other.updateSession({ ...session, totalOutputTokens: 90 });
    expect(() => store.markExported({ ...meta, source: locked })).toThrow(ChatNameError);
    expect(store.loadSession(session.id)).toEqual({ ...session, totalOutputTokens: 90 });
    other.updateSession({ ...session, deletedAt: createdAt });
    expect(() => store.markExported({ ...meta, source: locked })).toThrow(ChatNameError);
    expect(store.readExport(session.id)).toBeUndefined();
  });
  it('limits provenance to lifecycle fields through the protected model selection writer', () => {
    const model = createModelSelectionStore(client.db);
    const selection = LocalModelSelectionSchema.parse({
      version: 1,
      scope: 'session',
      toolAccess: 'text-only',
      agent,
      planRevision: 'b'.repeat(64),
      entries: [
        {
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
        },
      ],
    });
    if (selection.scope !== 'session') throw new Error('Unexpected fixture');
    model.adoptSession(session.id, model.legacyToken(session.id), selection);
    const { store, source } = data();
    const before = store.loadSession(session.id);
    const locked = store.authorizeExport({ source, verify: meta.verify });
    expect(() => store.markExported({ ...meta, source: locked, verify: () => false })).toThrow(
      ChatNameError,
    );
    store.markExported({ ...meta, source: locked });
    expect(store.loadSession(session.id)).toEqual({
      ...before,
      status: 'exported',
      exportedWorkflowPath: meta.path,
      updatedAt: meta.at,
    });
    expect(model.read({ scope: 'session', ownerId: session.id })).toEqual({
      revision: 1,
      selection,
    });
    expect(() => store.markExported({ ...meta, source: locked })).toThrow(ChatNameError);
  });
});
