import { it, expect, vi } from 'vitest';
import {
  createModelSelectionStore,
  createSessionStore,
  createModelDiagnosticStore,
} from '@relavium/db';
import { defaultProviders } from '@relavium/llm';
import type { ResponsesPilot } from '@relavium/llm/adapters';
import { modelPlanEntries } from '@relavium/shared';
import {
  choose,
  refreshBeforeEnter,
  checkStarter,
} from './official-responses-pilot-selection.test-support.js';
import { deferred } from '../popups/models.test-support.js';
import { bundledProviderSetup } from './signed-catalog/setup-proposals.js';
import { openResponsesPilot, responsesPilotChoice } from './official-responses-pilot.js';
import {
  agentFor,
  attempts,
  events,
  history,
  now,
  opaque,
  owner,
  save,
  sessionId,
  setup,
  start,
  starter,
  terra,
} from './official-responses-pilot.test-support.js';

const bindingRevision = 'e'.repeat(64);

// Synthetic receipts for 16 new input and four output tokens, in microcents.
// Pin exact models independently from the adapter and packaged setup.
const fixtures = [
  [starter, 3_000, 'xhigh', true],
  ['gpt-5.5', 20_000, 'xhigh', true],
  ['gpt-5.6-luna', 800, 'max', true],
  ['gpt-5.6-sol', 14_400, 'max', true],
  ['gpt-5.6-terra', 8_000, 'max', true],
  ['gpt-6-astra', 36_000, 'max', false],
  ['gpt-6-luna', 360, 'max', true],
  ['gpt-6-sol', 7_200, 'max', true],
  ['gpt-6.1-sol', 7_200, 'max', false],
  [terra, 3_600, 'max', true],
  ['gpt-6.2-astra', 28_800, 'max', false],
  ['gpt-6.2-sol', 7_200, 'max', false],
] as const;

it('qualifies each exact packaged occurrence independently and keeps the live default on chat', () => {
  expect(defaultProviders().openai.officialProtocol).toBe('openai-chat');
  const rows = bundledProviderSetup('openai')?.models ?? [];
  expect(rows.map((row) => row.id)).toEqual(fixtures.map(([model]) => model));
  for (const [model, , , canDisable] of fixtures) {
    const choice = responsesPilotChoice(
      { ...agentFor(model), reasoning_effort: 'off' },
      'authored',
      now(),
      bindingRevision,
    );
    expect(!!choice, model).toBe(canDisable);
  }
  for (const id of ['gpt-6.3-astra', 'GPT-5.5', 'gpt-6.2-astra-healthcare', 'gpt-5.4-mini-extra']) {
    expect(responsesPilotChoice(agentFor(id), 'authored', now(), bindingRevision)).toBeUndefined();
  }
  expect(
    responsesPilotChoice(
      { ...agentFor(starter), max_tokens: 1 },
      'authored',
      now(),
      bindingRevision,
    ),
  ).toBeUndefined();
  expect(
    responsesPilotChoice(
      { ...agentFor(starter), provider: 'deepseek' },
      'authored',
      now(),
      bindingRevision,
    ),
  ).toBeUndefined();
});

it.each(
  fixtures.flatMap(([model, cost, top]) =>
    (['picker', 'shell'] as const).map((surface) => ({ model, surface, cost, top })),
  ),
)(
  'streams $model via $surface through a tool loop, cancels in flight and resumes from disk',
  async ({ model, surface, cost, top }) => {
    const home = setup();
    const { db } = home;
    const selection = choose(home, model, surface, 'authored');
    const bodies: string[] = [];
    const requests: string[] = [];
    const entered = deferred<AbortSignal>();
    const exchange = vi.fn((url: string, body: string, signal: AbortSignal) => {
      requests.push(url);
      bodies.push(body);
      if (bodies.length === 4) {
        entered.resolve(signal);
        return new Promise<Response>((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Pilot cancelled')), {
            once: true,
          });
        });
      }
      return Promise.resolve(
        events(model, bodies.length === 2, bodies.length === 1 ? 'hello' : 'done'),
      );
    });
    const chat = start(db, exchange);
    await chat.send('ping');
    await chat.send('use echo');
    expect(bodies, JSON.stringify(chat.rows.slice(-4))).toHaveLength(3);
    expect(chat.effect).toHaveBeenCalledTimes(1);
    expect(exchange.mock.calls[1]?.[2]).not.toBe(exchange.mock.calls[2]?.[2]);
    const task = chat.send('cancel this');
    const signal = await entered.promise;
    expect(attempts(db)[0]).toMatchObject({ state: 'pending', model, ordinal: 4 });
    expect(signal.aborted).toBe(false);
    chat.session.cancel();
    await task;
    expect(signal.aborted).toBe(true);
    chat.close();
    expect(JSON.stringify(chat.rows)).not.toContain(opaque);
    expect(home.contains(opaque)).toBe(false);
    const reopened = home.reopen();
    const stored = history(reopened);
    expect(stored.session).toMatchObject({
      status: 'ended',
      totalCostMicrocents: cost * 3,
    });
    expect(stored.messages.map((m) => [m.role, m.content])).toEqual([
      ['user', [{ type: 'text', text: 'ping' }]],
      ['assistant', [{ type: 'text', text: 'hello' }]],
      ['user', [{ type: 'text', text: 'use echo' }]],
      ['assistant', [{ type: 'tool_call', id: 'session-tool:2:0', name: 'echo', argsBytes: 2 }]],
      [
        'tool',
        [{ type: 'tool_result', toolCallId: 'session-tool:2:0', outcome: 'ok', resultBytes: 8 }],
      ],
      ['assistant', [{ type: 'text', text: 'done' }]],
    ]);
    const receipts = attempts(reopened);
    expect(receipts.map((r) => r.state)).toEqual([
      'incomplete',
      'complete',
      'complete',
      'complete',
    ]);
    for (const receipt of receipts) {
      expect(receipt).toMatchObject({ model, slot: 0, selectionRevision: 1 });
      expect(JSON.parse(receipt.deployment)).toEqual(selection.entries[0].deployment);
      if (receipt.state === 'complete')
        expect(receipt).toMatchObject({
          inputTokens: 16,
          outputTokens: 4,
          priced: true,
          costMicrocents: cost,
        });
    }
    expect(createModelSelectionStore(reopened).read(owner)).toEqual({ revision: 1, selection });
    const resumed = start(reopened, exchange, { resume: true });
    expect(exchange).toHaveBeenCalledTimes(4);
    await resumed.send('again');
    resumed.close();
    expect(exchange).toHaveBeenCalledTimes(5);
    expect(resumed.effect).not.toHaveBeenCalled();
    expect(requests).toEqual(Array(5).fill('https://api.openai.com/v1/responses'));
    const request = {
      model,
      stream: true,
      store: false,
      max_output_tokens: 64,
      instructions: 'Test',
      reasoning: { effort: top },
      include: ['reasoning.encrypted_content'],
      parallel_tool_calls: false,
      tools: [
        {
          type: 'function',
          name: 'echo',
          description: 'Test the tool loop',
          parameters: { type: 'object' },
        },
      ],
    };
    const user = (content: unknown) => ({ role: 'user', content });
    const assistant = (content: string) => ({ role: 'assistant', content });
    const turn = [user('ping'), assistant('hello'), user('use echo')];
    const prior = [
      user(expect.stringContaining('Earlier turns of this conversation')),
      ...turn,
      user(expect.stringContaining('1. other_tool — ok')),
      assistant('done'),
    ];
    expect(bodies.map((body): unknown => JSON.parse(body))).toEqual([
      { ...request, input: [user('ping')] },
      { ...request, input: turn },
      {
        ...request,
        input: [
          ...turn,
          assistant('first'),
          { type: 'reasoning', id: 'rs_1', encrypted_content: opaque, summary: [] },
          { type: 'function_call', call_id: 'call_1', name: 'echo', arguments: '{}' },
          { type: 'function_call_output', call_id: 'call_1', output: 'result' },
        ],
      },
      { ...request, input: [...prior, user('cancel this')] },
      { ...request, input: [...prior, user('again')] },
    ]);
    expect(bodies[4]).not.toContain(opaque);
    expect(bodies[4]).not.toContain('call_1');
    expect(createSessionStore(reopened).loadSessionCostBreakdown(sessionId)).toMatchObject({
      totalCostMicrocents: cost * 4,
    });
  },
);

it('rechecks a saved binding after a durable attempt and before transport', async () => {
  const { db, providers, binding } = setup();
  const agent = agentFor(starter);
  save(db, agent, 'authored', binding);
  const exchange = vi.fn(() => Promise.resolve(events(starter)));
  const pending = deferred<void>();
  const release = deferred<string>();
  const chat = start(db, exchange, {
    keyFor: () => {
      pending.resolve();
      return release.promise;
    },
  });
  const task = chat.send('ping');
  await pending.promise;
  expect(attempts(db)).toMatchObject([{ state: 'pending' }]);
  providers.beginNativeKeyChange('openai');
  providers.setKeychainRef('openai', 'openai:default');
  release.resolve('');
  await task;
  chat.close();
  expect(exchange).not.toHaveBeenCalled();
  expect(attempts(db)).toMatchObject([{ state: 'not_invoked' }]);
  expect(openResponsesPilot({ db, agent, now, sessionId, exchange })).toBeUndefined();
});

it('retains a text-only choice through resume', async () => {
  const home = setup();
  await checkStarter(home);
  await refreshBeforeEnter(home, terra);
  const { agent } = choose(home, terra, 'picker', 'text-only');
  const exchange = vi.fn<ResponsesPilot['exchange']>(() => Promise.resolve(events(terra)));
  const chat = start(home.db, exchange);
  expect(chat.pilot.agent.tools).toEqual([]);
  expect(
    openResponsesPilot({ db: home.db, agent: agentFor(starter), sessionId, now, exchange }),
  ).toBeUndefined();
  const entries = modelPlanEntries(agent, 2);
  const intent = { owner: sessionId, entry: entries[0], entries };
  expect(chat.pilot.resolveModelEntry({ ...intent, owner: 'other' })).toBeUndefined();
  expect(chat.pilot.resolveModelEntry({ ...intent, operation: 'auxiliary' })).toBeUndefined();
  await chat.send('hello');
  chat.close();
  const reopened = home.reopen();
  expect(createModelDiagnosticStore(reopened).recent()).toMatchObject([
    { status: 'refused', model: starter },
  ]);
  expect(createModelSelectionStore(reopened).read(owner)).toMatchObject({
    revision: 1,
    selection: { toolAccess: 'text-only', agent: { model: terra, tools: ['echo'] } },
  });
  const resumed = start(reopened, exchange, { resume: true });
  await resumed.send('still restricted');
  resumed.close();
  expect(exchange).toHaveBeenCalledTimes(2);
  for (const [, body] of exchange.mock.calls) expect(JSON.parse(body)).not.toHaveProperty('tools');
  expect(chat.effect).not.toHaveBeenCalled();
  expect(resumed.effect).not.toHaveBeenCalled();
});

it.each([
  [starter, 400_000],
  [terra, 1_050_000],
] as const)(
  'checks the output reservation against the %s window before I/O',
  async (model, window) => {
    const { db, binding } = setup();
    const agent = { ...agentFor(model), max_tokens: 128_000 };
    expect(
      responsesPilotChoice({ ...agent, max_tokens: 128_001 }, 'authored', now(), binding),
    ).toBeUndefined();
    expect(
      responsesPilotChoice({ ...agent, temperature: 0 }, 'authored', now(), binding),
    ).toBeUndefined();
    save(db, agent, 'authored', binding);
    const exchange = vi.fn(() => Promise.resolve(events(model)));
    const keyFor = vi.fn(() => Promise.resolve(''));
    const chat = start(db, exchange, { keyFor });
    const entries = modelPlanEntries(agent, 2);
    const provider = chat.pilot.resolveModelEntry({ owner: sessionId, entry: entries[0], entries });
    expect(provider?.contextLimit?.(model)).toBe(window);
    expect(provider?.contextLimit?.('other')).toBeUndefined();
    await chat.send('x'.repeat(4 * (window - 128_000)));
    expect(chat.rows.at(-1)).toMatchObject({
      type: 'session:turn_completed',
      error: { code: 'context_overflow' },
    });
    expect(attempts(db)).toHaveLength(0);
    expect(exchange).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    chat.close();
  },
);

it('refuses a saved Chat Completions deployment with the very same OpenAI model', () => {
  const { db, binding } = setup();
  const agent = agentFor(starter);
  const selection = save(db, agent, 'authored', binding);
  const entry = selection.entries[0];
  createModelSelectionStore(db).compareAndSet(owner, 1, {
    ...selection,
    entries: [
      {
        ...entry,
        deployment: {
          kind: 'native',
          provider: 'openai',
          protocol: 'openai-chat',
          route: 'default',
          routeKey: entry.deployment.routeKey,
        },
      },
    ],
  });
  const exchange = vi.fn(() => Promise.resolve(events(starter)));
  expect(openResponsesPilot({ db, agent, sessionId, exchange, now })).toBeUndefined();
  expect(exchange).not.toHaveBeenCalled();
  expect(attempts(db)).toEqual([]);
});

it.each(['revoked', 'oversized'] as const)(
  'rejects a %s tool continuation before a second send',
  async (reason) => {
    const { db, binding, providers } = setup();
    const agent = { ...agentFor(starter), max_tokens: 128_000 };
    save(db, agent, 'authored', binding);
    const exchange = vi.fn(() => Promise.resolve(events(starter, true)));
    const keyFor = vi.fn(() => Promise.resolve(''));
    const chat = start(db, exchange, {
      keyFor,
      effect: () => {
        if (reason === 'revoked') providers.beginNativeKeyChange('openai');
        return Promise.resolve('r'.repeat(4096));
      },
    });
    const nearLimit = 'x'.repeat(4 * (400_000 - 128_000 - 512));
    await chat.send(reason === 'revoked' ? 'echo' : nearLimit);
    expect(chat.effect).toHaveBeenCalledTimes(1);
    expect(exchange).toHaveBeenCalledTimes(1);
    expect(keyFor).toHaveBeenCalledTimes(1);
    expect(attempts(db)).toMatchObject([{ state: 'complete', costMicrocents: 3000 }]);
    expect(chat.rows.at(-1)).toMatchObject({ type: 'session:turn_completed', stopReason: 'error' });
    chat.close();
  },
);
