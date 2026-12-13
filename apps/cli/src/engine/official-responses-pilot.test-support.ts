import { hostDeadlineTimer } from '../process/sleep.js';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { onTestFinished, expect, vi } from 'vitest';
import {
  AgentSession,
  createAbortController,
  createToolRegistry,
  noRequestContext,
  reconstructSessionState,
  createSessionEventSink,
  createSessionHandle,
  RunEventBus,
  type ToolDef,
} from '@relavium/core';
import {
  createClient,
  runMigrations,
  createModelSelectionStore,
  createProviderStore,
  createSessionStore,
  createSessionUsageStore,
  createEffectJournalStore,
  createEffectJournalPort,
  type Db,
} from '@relavium/db';
import {
  AgentSchema,
  SessionContextSchema,
  type Agent,
  type RunOrSessionEvent,
} from '@relavium/shared';
import type { ResponsesPilot } from '@relavium/llm/adapters';
import { effortTiersFor } from '../chat/effort-notice.js';
import { globalConfigDir } from '../config/paths.js';
import { createProviderResolver } from './providers.js';
import { syntheticKeychain } from './fixtures/provider-header-fixture.js';
import { createSessionPersister } from '../chat/persister.js';
import {
  openResponsesPilot,
  responsesPilotChoice,
  responsesPilotBinding,
} from './official-responses-pilot.js';

export const sessionId = 'wire-pilot';
const context = SessionContextSchema.parse({ workingDir: '/offline', fsScopeTier: 'sandboxed' });
const stamp = '2026-12-12T00:00:00.000Z';
export const now = () => Date.parse(stamp);
const uuid = () => globalThis.crypto.randomUUID();
export const agentFor = (model: string) =>
  AgentSchema.parse({
    id: 'test',
    provider: 'openai',
    system_prompt: 'Test',
    tools: ['echo'],
    model,
    max_tokens: 64,
  });
export const starter = 'gpt-5.4-mini';
export const terra = 'gpt-6.1-terra';
export const opaque = 'pilot-encrypted-content';
const item = {
  type: 'function_call',
  id: 'fc_1',
  call_id: 'call_1',
  name: 'echo',
  arguments: '{}',
};
const message = (text: string) => ({ type: 'message', content: [{ type: 'output_text', text }] });
export function events(model: string, call = false, answer = 'done'): Response {
  const response = {
    id: 'resp_1',
    model,
    status: 'completed',
    usage: {
      input_tokens: 16,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: 4,
      output_tokens_details: { reasoning_tokens: 1 },
      total_tokens: 20,
    },
    output: call
      ? [
          message('first'),
          { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: opaque },
          item,
        ]
      : [message(answer)],
  };
  const frames = [
    { type: 'response.created', response: { id: response.id } },
    ...(call
      ? [
          { type: 'response.output_item.added', output_index: 2, item: { ...item, arguments: '' } },
          {
            type: 'response.function_call_arguments.done',
            output_index: 2,
            item_id: item.id,
            arguments: item.arguments,
          },
          { type: 'response.output_item.done', output_index: 2, item },
        ]
      : []),
    { type: 'response.completed', response },
  ];
  return new Response(
    frames
      .map(
        (frame, sequence_number) =>
          'data: ' + JSON.stringify({ ...frame, sequence_number }) + '\r\n\r\n',
      )
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

export function setup() {
  const home = mkdtempSync(join(tmpdir(), 'responses-'));
  const dir = globalConfigDir(home);
  mkdirSync(dir);
  const path = join(dir, 'history.db');
  let client = createClient(path);
  onTestFinished(() => {
    if (client.sqlite.open) client.sqlite.close();
    rmSync(home, { recursive: true, force: true });
  });
  const { db } = client;
  runMigrations(db);
  const providers = createProviderStore(db, { uuid, now });
  providers.upsert({ name: 'openai', displayName: 'OpenAI', baseUrl: 'https://api.openai.com/v1' });
  providers.setKeychainRef('openai', 'openai:default');
  const binding = responsesPilotBinding(db);
  if (!binding) throw new Error('Expected a saved connection');
  return {
    db,
    homeDir: home,
    resolver: createProviderResolver({}, syntheticKeychain('openai'), { providerStore: providers }),
    providers,
    binding,
    reopen() {
      client.sqlite.close();
      client = createClient(path);
      return client.db;
    },
    contains: (text: string) => client.sqlite.serialize().includes(Buffer.from(text)),
  };
}

export const owner = { scope: 'session', ownerId: sessionId } as const;

export function save(db: Db, agent: Agent, mode: 'authored' | 'text-only', binding: string) {
  const selection = responsesPilotChoice(agent, mode, now(), binding);
  if (!selection) throw new Error('Expected a reviewed pilot row');
  createSessionUsageStore(db).createFreshSession(
    { id: sessionId, agentSlug: agent.id, agentSnapshot: agent, createdAt: stamp, context },
    selection,
  );
  return selection;
}

export function history(db: Db) {
  const stored = createSessionStore(db).loadFull(sessionId);
  if (!stored) throw new Error('Missing pilot session');
  return stored;
}

export function attempts(db: Db) {
  return createModelSelectionStore(db).recentAttempts(sessionId);
}

/** Rebuild from the persisted agent and local restriction even on the first turn. */
export function start(
  db: Db,
  exchange: ResponsesPilot['exchange'],
  options: {
    resume?: boolean;
    suspended?: () => boolean;
    keyFor?: () => Promise<string>;
    effect?: () => Promise<string>;
  } = {},
) {
  const { selection } = createModelSelectionStore(db).read(owner);
  if (selection?.scope !== 'session') throw new Error('Missing pilot selection');
  const { agent } = selection;
  const pilot = openResponsesPilot({
    db,
    sessionId,
    agent,
    now,
    exchange,
    ...(options.suspended ? { suspended: options.suspended } : {}),
  });
  if (!pilot) throw new Error('Expected a matched plan');
  const effect = vi.fn(options.effect ?? (() => Promise.resolve('result')));
  const tool: ToolDef = {
    id: 'echo',
    source: 'builtin',
    description: 'Test the tool loop',
    llmVisibleParams: { type: 'object' },
    parseArgs: (v) => v,
    policy: { fsScoped: false, spawnsProcess: false, requiresGateApproval: false },
    effect: () => 1,
    dispatch: effect,
  };
  const rows: RunOrSessionEvent[] = [];
  const bus = new RunEventBus({ now: () => stamp });
  bus.subscribe((event) => rows.push(event));
  const store = createEffectJournalStore(db, { uuid, now });
  let allocate: (id: string) => number = () => {
    throw new Error('Missing turn allocator');
  };
  const params = {
    sessionId,
    agentRef: agent.id,
    agent: pilot.agent,
    context,
    deps: {
      resolveProvider: () => {
        throw new Error('A named choice must not use legacy resolution');
      },
      resolveModelEntry: pilot.resolveModelEntry,
      preEgress: pilot.preEgress,
      resolveEffortTiers: (model: string) => new Set(effortTiersFor(model, 'openai')),
      keyFor: options.keyFor ?? (() => Promise.resolve('')),
      sleep: () => Promise.resolve(),
      newAbortController: createAbortController,
      setTimer: hostDeadlineTimer,
      tools: [tool],
      registry: createToolRegistry({ tools: [tool], host: {} }),
      requestContext: noRequestContext,
      money: pilot.money,
      reserveEffectTurnKey: (id: string) => allocate(id),
      effects: (correlation: Parameters<typeof createEffectJournalPort>[1]) =>
        createEffectJournalPort(store, correlation, { providerAttempt: 1, toolCallId: 'fallback' }),
      emit: createSessionEventSink(bus, sessionId),
      autoCompact: false,
    },
  };
  const stored = history(db);
  const session = options.resume
    ? AgentSession.resume(params, reconstructSessionState(stored.session, stored.messages))
    : new AgentSession(params);
  const handle = createSessionHandle(
    bus,
    sessionId,
    () => session.cancel(),
    undefined,
    'subscribe-only',
  );
  const persister = createSessionPersister({
    ...pilot.persistence,
    mode: 'adopt',
    governor: undefined,
    sessionId,
    handle,
    agent,
    context,
    now,
    uuid,
    initialSequenceNumber: (stored.messages.at(-1)?.sequenceNumber ?? -1) + 1,
    attachDurabilityProbe: () => undefined,
    attachEffectTurnAllocator: (allocator) => {
      allocate = allocator;
    },
  });
  persister.start();
  if (!options.resume) session.start();
  return {
    rows,
    effect,
    session,
    pilot,
    async send(text: string) {
      persister.beginUserTurn(text);
      await session.sendMessage(text);
      await pilot.money.join();
      expect(persister.durabilityFailure).toBeUndefined();
    },
    close() {
      session.cancel();
      persister.close();
      expect(persister.durabilityFailure).toBeUndefined();
    },
  };
}
