import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createChatNameStore,
  createClient,
  createProviderStore,
  createRunHistoryReader,
  createSessionStore,
  loadRunSnapshot,
  type Db,
} from '@relavium/db';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { expect, it } from 'vitest';

import { migrateThrough } from '../../../../packages/db/test-support/migrate-through.js';
import { runProviderCommand } from '../commands/provider.js';
import { loadResolvedConfig } from '../config/load.js';
import { createProviderResolver } from '../engine/providers.js';
import type { KeychainStore } from '../secrets/keychain.js';
import { captureIo, parseNdjson } from '../test-support.js';
import { openLocalDb } from './open.js';

const migrations = readMigrationFiles({
  migrationsFolder: fileURLToPath(new URL('../../../../packages/db/drizzle', import.meta.url)),
});
const globalText = '[preferences]\ndefault_model = "claude-haiku-4-5"\ntheme = "dark"\n';
const projectText = '[chat]\nmax_turns = 17\n';
const account = 'anthropic:default';
const agent = {
  id: 'relavium-chat',
  provider: 'anthropic',
  model: 'claude-haiku-4-5',
  system_prompt: 'Answer briefly.',
};
const timestamp = '2026-06-24T12:00:00.000Z';
const now = Date.parse(timestamp);
const workflowId = '00000000-0000-4000-8000-000000000001';
const inputs = { who: 'Ada', times: 3 };
const outputs = { greeting: 'Hello, Ada!', count: 6 };
const nodes = [
  { id: 'start', type: 'input' },
  {
    id: 'greet',
    type: 'transform',
    transform: "({ greeting: 'Hello, ' + inputs.who + '!', count: inputs.times * 2 })",
  },
  { id: 'out', type: 'output' },
];
const definition = JSON.stringify({
  schema_version: '1.0',
  workflow: {
    id: 'hello',
    name: 'Hello',
    inputs: [
      { name: 'who', type: 'string' },
      { name: 'times', type: 'number' },
    ],
    nodes,
    edges: [
      { from: 'start', to: 'greet' },
      { from: 'greet', to: 'out' },
    ],
  },
});
const events = [
  { type: 'run:started', workflowId, inputs, executionMode: 'local' },
  ...nodes.flatMap(({ id: nodeId, type: nodeType }) => [
    { type: 'node:started', nodeId, nodeType },
    {
      type: 'node:completed',
      nodeId,
      output: nodeType === 'input' ? inputs : outputs,
      tokensUsed: { input: 0, output: 0 },
      durationMs: 0,
    },
  ]),
  {
    type: 'run:completed',
    outputs: { out: outputs },
    totalTokensUsed: { input: 0, output: 0 },
    totalCostMicrocents: 0,
    durationMs: 0,
  },
].map((event, sequenceNumber) => ({ ...event, runId: 'run', timestamp, sequenceNumber }));
const messages = [
  { role: 'user', text: 'Say hello' },
  { role: 'assistant', text: 'Hello!' },
].map(({ role, text }, sequenceNumber) => ({
  id: 'msg-' + sequenceNumber,
  sessionId: 'chat',
  role,
  timestamp,
  sequenceNumber,
  content: [{ type: 'text', text }],
}));

function checkJournal(db: Db, count: number) {
  expect(
    db.$client.prepare('SELECT hash, created_at FROM __drizzle_migrations ORDER BY rowid').all(),
  ).toEqual(
    migrations
      .slice(0, count)
      .map(({ hash, folderMillis }) => ({ hash, created_at: folderMillis })),
  );
}

// Match the shipped v0.1.1 prefix (a852ef853) without requiring Git tags in CI.
// Digest each [journal timestamp, SQL text] in order, normalizing Windows checkout line endings.
function seed(path: string, cwd: string) {
  const prefix = createHash('sha256');
  for (const { folderMillis, sql } of migrations.slice(0, 5)) {
    prefix.update(
      JSON.stringify([folderMillis, sql.join('--> statement-breakpoint').replaceAll('\r\n', '\n')]),
    );
  }
  expect(prefix.digest('hex')).toBe(
    '4679d7471d9a42ecf25e4c847b8fd1bdbca129c36549c2099bf4a028da6398a5',
  );
  const { db, sqlite } = createClient(path);
  try {
    migrateThrough(db, '0004_numerous_ultimatum');
    checkJournal(db, 5);
    // Use only the old writers' columns, before the attribution, naming and binding migrations.
    sqlite
      .prepare(
        `INSERT INTO llm_providers (id, name, display_name, base_url, api_key_keychain_ref, created_at, updated_at)
      VALUES ('provider', 'anthropic', 'Anthropic', 'https://api.anthropic.com', ?, ?, ?)`,
      )
      .run(account, now, now);
    sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, agent_slug, agent_snapshot, working_dir, context_json, status,
        total_input_tokens, total_output_tokens, total_cost_microcents, created_at, updated_at)
      VALUES ('chat', 'relavium-chat', ?, ?, ?, 'ended', 12, 3, 42, ?, ?)`,
      )
      .run(
        JSON.stringify(agent),
        cwd,
        JSON.stringify({ workingDir: cwd, fsScopeTier: 'sandboxed' }),
        now,
        now,
      );
    const append = sqlite.prepare(`INSERT INTO session_messages
      (id, session_id, sequence_number, role, content_parts, created_at) VALUES (?, 'chat', ?, ?, ?, ?)`);
    for (const message of messages)
      append.run(
        message.id,
        message.sequenceNumber,
        message.role,
        JSON.stringify(message.content),
        now,
      );

    sqlite
      .prepare(
        `INSERT INTO workflows (id, name, slug, definition, created_at, updated_at)
      VALUES (?, 'Hello', 'hello', ?, ?, ?)`,
      )
      .run(workflowId, definition, now, now);
    sqlite
      .prepare(
        `INSERT INTO runs (id, workflow_id, project_root, workflow_definition_snapshot, status,
        input_json, output_json, started_at, completed_at, created_at, updated_at)
      VALUES ('run', ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        workflowId,
        cwd,
        definition,
        JSON.stringify(inputs),
        JSON.stringify({ out: outputs }),
        now,
        now,
        now,
        now,
      );
    const step = sqlite.prepare(`INSERT INTO step_executions
      (id, run_id, node_id, node_type, status, output_json, started_at, completed_at, duration_ms, created_at, updated_at)
      VALUES (?, 'run', ?, ?, 'completed', ?, ?, ?, 0, ?, ?)`);
    const cost = sqlite.prepare(`INSERT INTO run_costs (id, run_id, node_id, created_at)
      VALUES (?, 'run', ?, ?)`);
    for (const { id, type } of nodes) {
      step.run(
        'step-' + id,
        id,
        type,
        JSON.stringify(type === 'input' ? inputs : outputs),
        now,
        now,
        now,
        now,
      );
      cost.run('cost-' + id, id, now);
    }
    const record =
      sqlite.prepare(`INSERT INTO run_events (id, run_id, seq, event_type, node_id, payload_json, ts)
      VALUES (?, 'run', ?, ?, ?, ?, ?)`);
    for (const event of events)
      record.run(
        'event-' + event.sequenceNumber,
        event.sequenceNumber,
        event.type,
        'nodeId' in event ? event.nodeId : null,
        JSON.stringify(event),
        now,
      );
  } finally {
    sqlite.close();
  }
}

function checkHistory(db: Db, cwd: string) {
  checkJournal(db, migrations.length);
  expect(db.$client.pragma('integrity_check', { simple: true })).toBe('ok');
  expect(db.$client.pragma('foreign_key_check')).toEqual([]);
  const sessions = createSessionStore(db);
  const chat = sessions.loadFull('chat');
  expect(chat?.session).toMatchObject({
    id: 'chat',
    agentSlug: 'relavium-chat',
    status: 'ended',
    agentSnapshot: agent,
    context: { workingDir: cwd, fsScopeTier: 'sandboxed' },
    totalInputTokens: 12,
    totalOutputTokens: 3,
    totalCostMicrocents: 42,
  });
  expect(chat?.session.title).toBeUndefined();
  expect(chat?.messages).toEqual(messages);
  expect(sessions.loadSessionCosts('chat')).toMatchObject([{ isLegacy: true, costMicrocents: 42 }]);
  expect(createChatNameStore(db).read('chat', cwd)).toMatchObject({
    seed: 'legacy',
    source: 'none',
    hidden: false,
  });
  expect(sessions.listSessions().map(({ id, title }) => ({ id, title }))).toEqual([
    { id: 'chat', title: undefined },
  ]);
  const history = createRunHistoryReader(db);
  expect(history.listRuns()).toMatchObject([{ id: 'run', workflowId, status: 'completed' }]);
  expect(loadRunSnapshot(db, 'run')).toMatchObject({
    projectRoot: cwd,
    workflowDefinitionSnapshot: definition,
    inputJson: JSON.stringify(inputs),
  });
  expect(history.loadRunDetail('run')?.outputJson).toBe(JSON.stringify({ out: outputs }));
  expect(history.loadStepExecutions('run')).toMatchObject(
    nodes.map(({ id, type }) => ({ nodeId: id, nodeType: type, status: 'completed' })),
  );
  expect(
    db.$client
      .prepare("SELECT node_id, cost_microcents FROM run_costs WHERE run_id = 'run' ORDER BY rowid")
      .all(),
  ).toEqual(nodes.map(({ id }) => ({ node_id: id, cost_microcents: 0 })));
  expect(history.loadRunEventLogForReplay('run')).toEqual(events);
}

async function checkProvider(db: Db, cwd: string, keys: Map<string, string>, canary: string) {
  const store = createProviderStore(db, { uuid: () => 'unused', now: () => now });
  expect(store.get('anthropic')).toMatchObject({
    id: 'provider',
    apiKeyKeychainRef: account,
    nativeBindingRevision: 1,
  });
  const keychain: KeychainStore = {
    get: (name) => keys.get(name) ?? null,
    set: () => {
      throw new Error('Unexpected key replacement');
    },
    delete: () => {
      throw new Error('Unexpected key deletion');
    },
  };
  // A registered reference alone does not establish that the account is still usable.
  const resolver = createProviderResolver({}, keychain, { providerStore: store });
  expect(resolver.availability?.('anthropic')).toMatchObject({
    status: 'usable',
    source: { kind: 'keychain' },
  });
  expect(resolver.keyFor('anthropic') === canary).toBe(true);
  keys.delete(account);
  expect(resolver.availability?.('anthropic')?.status).toBe('missing');
  keys.set(account, canary);
  expect(resolver.keyFor('anthropic') === canary).toBe(true);
  const output = captureIo();
  const code = await runProviderCommand(
    { action: 'list' },
    {
      io: output.io,
      store,
      resolver,
      keychain,
      readSecret: () => Promise.reject(new Error('Unexpected prompt')),
      global: { cwd, json: true, configPath: undefined, color: false, verbosity: 'normal' },
    },
  );
  expect(code).toBe(0);
  expect((output.out() + output.err()).includes(canary)).toBe(false);
  expect(parseNdjson(output.out())).toMatchObject([
    { name: 'anthropic', keySet: true, verified: null },
  ]);
}

it('upgrades a populated 0.1.1 home and reopens it without reapplying migrations (MVP-A22)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'relavium-upgrade-'));
  try {
    const cwd = join(home, 'project');
    const dir = join(home, '.relavium');
    const path = join(dir, 'history.db');
    const globalFile = join(dir, 'config.toml');
    const projectFile = join(cwd, '.relavium', 'project.toml');
    mkdirSync(dir, { mode: 0o700 });
    mkdirSync(join(cwd, '.relavium'), { recursive: true });
    writeFileSync(globalFile, globalText, { mode: 0o600 });
    writeFileSync(projectFile, projectText);
    const canary = ['fixture', 'upgrade', 'key', 'only'].join('-');
    const keys = new Map([[account, canary]]);
    seed(path, cwd);
    for (let attempt = 0; attempt < 2; attempt++) {
      const { config, homeDir } = loadResolvedConfig({ home, cwd });
      expect(homeDir).toBe(home);
      expect(config.defaultModel).toBe('claude-haiku-4-5');
      expect(config.chat.maxTurns).toBe(17);
      const opened = openLocalDb(home);
      try {
        checkHistory(opened.db, cwd);
        await checkProvider(opened.db, cwd, keys, canary);
        if (process.platform !== 'win32') {
          expect(statSync(dir).mode & 0o777).toBe(0o700);
          expect(statSync(path).mode & 0o777).toBe(0o600);
          for (const file of [path + '-wal', path + '-shm']) {
            if (existsSync(file)) expect(statSync(file).mode & 0o777).toBe(0o600);
          }
        }
      } finally {
        opened.close();
      }
      // Inspect the checkpointed database after SQLite has released its file locks.
      expect(readFileSync(path).includes(canary)).toBe(false);
      expect(readFileSync(globalFile, 'utf8')).toBe(globalText);
      expect(readFileSync(projectFile, 'utf8')).toBe(projectText);
    }
  } finally {
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
});
