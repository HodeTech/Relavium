import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { it, expect, vi } from 'vitest';
import {
  AgentSession,
  createAbortController,
  createToolRegistry,
  noRequestContext,
  reconstructSessionState,
  createSessionEventSink,
  RunEventBus,
  type ToolDef,
} from '@relavium/core';
import {
  createClient,
  runMigrations,
  createModelSelectionStore,
  createSessionStore,
  createSessionUsageStore,
  createEffectJournalStore,
  createEffectJournalPort,
  type Db,
} from '@relavium/db';
import {
  AgentSchema,
  SessionContextSchema,
  modelPlanEntries,
  type RunOrSessionEvent,
} from '@relavium/shared';
import { defaultProviders } from '@relavium/llm';
import { bundledProviderSetup } from './signed-catalog/setup-proposals.js';
import { openResponsesPilot, responsesPilotChoice } from './official-responses-pilot.js';

const sessionId = 'wire-pilot';
const context = SessionContextSchema.parse({ workingDir: '/offline', fsScopeTier: 'sandboxed' });
const stamp = '2026-12-12T00:00:00.000Z';
const now = () => Date.parse(stamp);
const bindingRevision = 'e'.repeat(64);
const agentFor = (model: string) =>
  AgentSchema.parse({
    id: 'test',
    provider: 'openai',
    system_prompt: 'Test',
    tools: ['echo'],
    model,
    max_tokens: 64,
  });
const starter = 'gpt-5.4-mini';
const terra = 'gpt-6.1-terra';
const opaque = 'pilot-encrypted-content';
const item = {
  type: 'function_call',
  id: 'fc_1',
  call_id: 'call_1',
  name: 'echo',
  arguments: '{}',
};
const message = (text: string) => ({ type: 'message', content: [{ type: 'output_text', text }] });
function events(model: string, call = false) {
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
      : [message('done')],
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
function persist(db: Db, model: string, mode: 'authored' | 'text-only') {
  const agent = agentFor(model);
  const selection = responsesPilotChoice(agent, mode, now());
  if (!selection) throw new Error('Expected a reviewed pilot row');
  createSessionUsageStore(db).createFreshSession(
    {
      id: sessionId,
      agentSlug: agent.id,
      agentSnapshot: agent,
      createdAt: stamp,
      context,
    },
    selection,
  );
  return { agent, selection };
}

it('qualifies each exact packaged occurrence independently and keeps the live default on chat', () => {
  expect(defaultProviders().openai.officialProtocol).toBe('openai-chat');
  const rows = bundledProviderSetup('openai')?.models ?? [];
  expect(
    rows.map((row) => [row.id, !!responsesPilotChoice(agentFor(row.id), 'authored', now())]),
  ).toEqual([
    [starter, true],
    ['gpt-5.5', false],
    ['gpt-5.6-luna', false],
    ['gpt-5.6-sol', false],
    ['gpt-5.6-terra', false],
    ['gpt-6-astra', false],
    ['gpt-6-luna', false],
    ['gpt-6-sol', false],
    ['gpt-6.1-sol', false],
    [terra, true],
    ['gpt-6.2-astra', false],
    ['gpt-6.2-sol', false],
  ]);
  expect(
    responsesPilotChoice({ ...agentFor(starter), max_tokens: 1 }, 'authored', now()),
  ).toBeUndefined();
  expect(
    responsesPilotChoice({ ...agentFor(starter), provider: 'deepseek' }, 'authored', now()),
  ).toBeUndefined();
});

it.each([starter, terra])(
  'binds %s once, streams a real tool loop and reopens exact receipts',
  async (model) => {
    const dir = mkdtempSync(join(tmpdir(), 'responses-'));
    const path = join(dir, 'history.db');
    let client = createClient(path);
    try {
      runMigrations(client.db);
      const { agent, selection } = persist(client.db, model, 'authored');
      const bodies: string[] = [];
      const signals: AbortSignal[] = [];
      const effect = vi.fn(() => Promise.resolve('result'));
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
      const make = () => {
        const db = client.db;
        const pilot = openResponsesPilot({
          db,
          sessionId,
          agent,
          now,
          current: () => true,
          bindingRevision,
          exchange: (url, body, signal) => {
            expect(url).toBe('https://api.openai.com/v1/responses');
            bodies.push(body);
            signals.push(signal);
            return Promise.resolve(events(model, bodies.length === 1));
          },
        });
        if (!pilot) throw new Error('Expected a matched plan');
        const store = createEffectJournalStore(db, {
          uuid: () => globalThis.crypto.randomUUID(),
          now,
        });
        return {
          sessionId,
          agentRef: agent.id,
          agent: pilot.agent,
          context,
          deps: {
            resolveProvider: () => {
              throw new Error('A named choice must not use legacy resolution');
            },
            resolveModelEntry: pilot.resolveModelEntry,
            keyFor: () => Promise.resolve(''),
            sleep: () => Promise.resolve(),
            newAbortController: createAbortController,
            tools: [tool],
            registry: createToolRegistry({ tools: [tool], host: {} }),
            requestContext: noRequestContext,
            money: pilot.money,
            reserveEffectTurnKey: pilot.reserveEffectTurnKey,
            effects: (correlation: Parameters<typeof createEffectJournalPort>[1]) =>
              createEffectJournalPort(store, correlation, {
                providerAttempt: 1,
                toolCallId: 'fallback',
              }),
            emit: createSessionEventSink(bus, sessionId),
            autoCompact: false,
          },
        };
      };
      const session = new AgentSession(make());
      session.start();
      await session.sendMessage('ping');
      session.cancel();
      expect(bodies, JSON.stringify(rows.slice(-4))).toHaveLength(2);
      expect(signals[0]).not.toBe(signals[1]);
      expect(effect).toHaveBeenCalledTimes(1);
      expect(JSON.parse(bodies[0] ?? '')).toMatchObject({
        model,
        stream: true,
        store: false,
        max_output_tokens: 64,
        include: ['reasoning.encrypted_content'],
      });
      expect(JSON.parse(bodies[1] ?? '')).toMatchObject({
        input: [
          { role: 'user', content: 'ping' },
          { role: 'assistant', content: 'first' },
          { type: 'reasoning', id: 'rs_1', encrypted_content: opaque },
          { type: 'function_call', call_id: 'call_1' },
          { type: 'function_call_output', call_id: 'call_1' },
        ],
      });
      expect(JSON.stringify(rows)).not.toContain(opaque);
      expect(client.sqlite.serialize().includes(Buffer.from(opaque))).toBe(false);
      const sessions = createSessionStore(client.db);
      sessions.writeTurn({
        selectionRevision: 1,
        messages: (['user', 'assistant'] as const).map((role, sequenceNumber) => ({
          message: {
            id: String(sequenceNumber),
            role,
            sessionId,
            sequenceNumber,
            timestamp: stamp,
            content: [{ type: 'text', text: role === 'user' ? 'ping' : 'done' }],
          },
        })),
      });
      client.sqlite.close();
      client = createClient(path);
      const history = createSessionStore(client.db).loadFull(sessionId);
      if (!history) throw new Error('Missing saved history');
      const attempts = createModelSelectionStore(client.db).recentAttempts(sessionId);
      expect(attempts).toHaveLength(2);
      for (const attempt of attempts) {
        expect(attempt).toMatchObject({
          state: 'complete',
          model,
          slot: 0,
          selectionRevision: 1,
          priced: true,
          inputTokens: 16,
          outputTokens: 4,
        });
        expect(JSON.parse(attempt.deployment)).toEqual(selection.entries[0].deployment);
      }
      expect(history.session.totalCostMicrocents).toBe(model === starter ? 6000 : 7200);
      const resumed = AgentSession.resume(
        make(),
        reconstructSessionState(history.session, history.messages),
      );
      await resumed.sendMessage('again');
      resumed.cancel();
      expect(bodies).toHaveLength(3);
      expect(bodies[2]).not.toContain(opaque);
      expect(bodies[2]).not.toContain('call_1');
      expect(effect).toHaveBeenCalledTimes(1);
    } finally {
      if (client.sqlite.open) client.sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

it('retains the text-only restriction and rechecks identity immediately before transport', async () => {
  const client = createClient(':memory:');
  try {
    runMigrations(client.db);
    const { agent } = persist(client.db, starter, 'text-only');
    const exchange = vi.fn(() => Promise.resolve(events(starter)));
    let current = true;
    const options = {
      db: client.db,
      sessionId,
      agent,
      now,
      current: () => current,
      bindingRevision,
      exchange,
    };
    const pilot = openResponsesPilot(options);
    expect(pilot?.agent.tools).toEqual([]);
    expect(openResponsesPilot({ ...options, agent: agentFor(terra) })).toBeUndefined();
    const entries = modelPlanEntries(agent, 2);
    const intent = { owner: sessionId, entry: entries[0], entries };
    expect(pilot?.resolveModelEntry({ ...intent, owner: 'other' })).toBeUndefined();
    expect(pilot?.resolveModelEntry({ ...intent, operation: 'auxiliary' })).toBeUndefined();
    const provider = pilot?.resolveModelEntry(intent);
    if (!provider) throw new Error('Missing bound adapter');
    const request = {
      model: starter,
      maxTokens: 32,
      messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'ping' }] }],
    };
    await expect(
      provider.generate(
        {
          ...request,
          tools: [{ name: 'echo', description: 'Echo', parameters: { type: 'object' } }],
        },
        '',
      ),
    ).rejects.toThrow();
    current = false;
    await expect(provider.generate(request, '')).rejects.toThrow();
    expect(exchange).not.toHaveBeenCalled();
  } finally {
    client.sqlite.close();
  }
});
