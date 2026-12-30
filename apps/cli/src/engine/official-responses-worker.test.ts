import {
  createSessionStore,
  createSessionUsageStore,
  sessionUsageInvocations,
  createModelSelectionStore,
} from '@relavium/db';
import { protectScopedProvider } from '@relavium/llm/scoped-spending';
import { afterEach, expect, it, vi } from 'vitest';

import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import { collectSubscribedSessionEvents } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { noInstructions } from '../instructions/options.js';
import { isolateSdkEnvironment, offlineOpenAiStream } from './fixtures/provider-header-fixture.js';
import { choose } from './official-responses-pilot-selection.test-support.js';
import {
  attempts,
  events,
  now,
  owner,
  sessionId,
  setup,
  start,
  starter,
} from './official-responses-pilot.test-support.js';
import { openResponsesPilot } from './official-responses-pilot.js';
import type { ProviderResolver } from './providers.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const workerAgent = {
  id: 'worker',
  provider: 'openai',
  model: 'gpt-5.4-mini',
  system_prompt: 'Inspect',
  max_tokens: 32,
  tools: [],
};

// The fixture supplies only the provider-managed quote (ADR-0208). This exercises
// the child's actual parent-owned usage path without claiming the native default
// offers that tariff. Resolution, SDK lowering and both session writers stay real.
function workerResolver(resolver: ProviderResolver): ProviderResolver {
  const native = resolver.resolveProvider('openai', starter);
  if (!native) throw new Error('Missing native adapter');
  const quoted = protectScopedProvider(
    native,
    () => ({
      estimate: {
        providerManaged: true,
        unit: 'UNPRICED',
        reserved: 0,
        scale: 0,
        routeKey: 'a'.repeat(64),
        priceSha256: 'b'.repeat(64),
        inputLimit: 4096,
        outputLimit: 32,
      },
      open: () => ({
        beforeDispatch: () => undefined,
        finish: (outcome) => ({ kind: outcome.kind === 'measured' ? 'unpriced' : outcome.kind }),
      }),
    }),
    () => undefined,
  );
  return {
    ...resolver,
    resolveModelEntry: (intent) =>
      resolver.resolveModelEntry?.(intent) === native ? quoted : undefined,
  };
}

async function buildWorker({ homeDir, resolver, db }: ReturnType<typeof setup>) {
  const common = {
    cwd: homeDir,
    projectConfigDir: undefined,
    chat: resolveConfig({}).chat,
    now,
  };
  const parent = await buildChatSession({
    ...common,
    agent: { ...workerAgent, id: 'parent' },
    agentRef: undefined,
    requestContext: 'none',
    instructions: noInstructions,
    providers: resolver,
    operatorHomeDir: homeDir,
    uuid: () => 'legacy-parent',
    outputStoreFactory: () => Promise.resolve(undefined),
  });
  const persister = createSessionPersister({
    sessionId: parent.sessionId,
    agent: parent.agent,
    context: parent.context,
    handle: parent.handle,
    governor: parent.governor,
    attachUsageWriter: parent.attachUsageWriter,
    attachDurabilityProbe: parent.attachDurabilityProbe,
    attachEffectTurnAllocator: parent.attachEffectTurnAllocator,
    store: createSessionStore(db),
    mode: 'fresh',
    usageStore: createSessionUsageStore(db),
    now,
    uuid: () => globalThis.crypto.randomUUID(),
  });
  persister.start();
  parent.session.start();
  const factory = createDelegationSessionFactory({
    ...common,
    homeDir,
    uuid: () => 'legacy-worker',
    providers: workerResolver(resolver),
    parentUsage: parent.delegatedUsage,
    buildSession: buildChatSession,
  });
  const worker = await factory(workerAgent, {
    maxCostMicrocents: undefined,
    onListenerError: (note) => {
      throw new Error(note);
    },
  });
  const rows = collectSubscribedSessionEvents(worker.handle);
  worker.bindWorkerUsage('work-legacy', () => 1);
  worker.session.start();
  return {
    session: worker.session,
    rows,
    async close() {
      for (const host of [worker, parent]) {
        host.session.cancel();
        await host.whenHostSafeToClose();
        await host.closeOutputStore?.();
        await host.closeMcp?.();
      }
      persister.close();
      expect(persister.durabilityFailure).toBeUndefined();
    },
  };
}

it('suspends only the Responses pilot while a delegated worker keeps Chat Completions for the same model', async () => {
  isolateSdkEnvironment();
  const home = setup();
  const selection = choose(home, starter, 'picker', 'text-only');
  const { agent } = selection;
  // Count starts even if parsing or the pending-row check fails inside an adapter.
  let starts = 0;
  const observe = (id: string, url: string, body: unknown) => {
    starts++;
    if (typeof body !== 'string') throw new Error('Missing request body');
    const pending = home.db
      .select()
      .from(sessionUsageInvocations)
      .all()
      .filter((row) => row.sessionId === id);
    const current = pending[0];
    if (pending.length !== 1 || !current)
      throw new Error('Expected exactly one pending invocation');
    const parsed: unknown = JSON.parse(body);
    return { url, body: parsed, current };
  };
  const legacy: ReturnType<typeof observe>[] = [];
  const pilot: ReturnType<typeof observe>[] = [];
  vi.stubGlobal('fetch', (input: string | URL | Request, init?: RequestInit) => {
    legacy.push(
      observe('legacy-parent', input instanceof Request ? input.url : String(input), init?.body),
    );
    return Promise.resolve(offlineOpenAiStream(starter));
  });
  const exchange = (url: string, body: string) => {
    pilot.push(observe(sessionId, url, body));
    return Promise.resolve(events(starter));
  };
  let paused = false;
  const suspended = () => paused;
  const chat = start(home.db, exchange, { suspended });
  const worker = await buildWorker(home);
  try {
    await Promise.all([chat.send('pilot'), worker.session.sendMessage('first')]);
    expect([starts, pilot.length, legacy.length]).toEqual([2, 1, 1]);
    paused = true;
    await chat.send('refuse');
    expect(chat.rows.at(-1)).toMatchObject({ type: 'session:turn_completed', stopReason: 'error' });
    expect(
      openResponsesPilot({ db: home.db, agent, sessionId, now, exchange, suspended }),
    ).toBeUndefined();
    expect([starts, pilot.length, legacy.length]).toEqual([2, 1, 1]);
    await worker.session.sendMessage('second');
    expect([starts, pilot.length, legacy.length]).toEqual([3, 1, 2]);
  } finally {
    try {
      chat.close();
    } finally {
      await worker.close();
    }
  }
  const reopened = home.reopen();
  expect(reopened.select().from(sessionUsageInvocations).all()).toEqual([]);
  expect(createModelSelectionStore(reopened).read(owner)).toEqual({ revision: 1, selection });
  if (!pilot[0] || !legacy[0]) throw new Error('Missing producer');
  const chatProducer = pilot[0].current.producerId;
  const workerProducer = legacy[0].current.producerId;
  expect(chatProducer).not.toBe(workerProducer);
  const invocation = (producerId: string, ordinal: number) => ({
    producerId,
    ordinal,
    dispatchId: String(ordinal),
    chainAttempt: 1,
    round: 0,
  });
  const model = 'gpt-5.4-mini';
  expect(pilot).toEqual([
    {
      url: 'https://api.openai.com/v1/responses',
      body: {
        model,
        instructions: 'Test',
        input: [{ role: 'user', content: 'pilot' }],
        store: false,
        stream: true,
        max_output_tokens: 64,
        reasoning: { effort: 'xhigh' },
        include: ['reasoning.encrypted_content'],
      },
      current: { ...invocation(chatProducer, 1), sessionId, model, coverageState: 'pending' },
    },
  ]);
  const receipts = attempts(reopened);
  expect(receipts).toMatchObject([
    {
      sessionId,
      producerId: chatProducer,
      ordinal: 1,
      slot: 0,
      selectionRevision: 1,
      model,
      state: 'complete',
      priced: true,
      inputTokens: 16,
      outputTokens: 4,
      costMicrocents: 3000,
    },
  ]);
  expect(JSON.parse(receipts[0]?.deployment ?? 'null')).toEqual({
    kind: 'official',
    provider: 'openai',
    protocol: 'openai-responses',
    route: 'responses',
    routeKey: selection.entries[0].deployment.routeKey,
  });
  const first = [
    { role: 'system', content: 'Inspect' },
    { role: 'user', content: 'first' },
  ];
  const second = [
    ...first,
    { role: 'assistant', content: 'offline' },
    { role: 'user', content: 'second' },
  ];
  expect(legacy).toEqual(
    [first, second].map((messages, i) => ({
      url: 'https://api.openai.com/v1/chat/completions',
      body: {
        model,
        messages,
        max_completion_tokens: 32,
        stream: true,
        stream_options: { include_usage: true },
      },
      current: {
        ...invocation(workerProducer, i + 1),
        sessionId: 'legacy-parent',
        model,
        coverageState: 'pending',
      },
    })),
  );
  const rows = await worker.rows;
  expect(rows.filter((row) => row.type === 'cost:updated')).toMatchObject(
    [1, 2].map((ordinal) => ({
      sessionId: 'legacy-worker',
      nodeId: 'worker',
      model,
      invocation: invocation(workerProducer, ordinal),
      priced: false,
      inputTokens: 1,
      outputTokens: 1,
      costMicrocents: 0,
    })),
  );
  expect(
    rows.filter((row) => row.type === 'session:turn_completed').map((row) => row.stopReason),
  ).toEqual(['stop', 'stop']);
  // The settled contribution is part of the root aggregate. No Activity summary exists.
  expect(
    createSessionStore(reopened).loadSessionCostBreakdown('legacy-parent', {
      includeWorkers: true,
    }),
  ).toMatchObject({
    workers: {
      more: false,
      rows: [
        {
          childRunId: 'legacy-worker',
          workerId: null,
          assignments: 1,
          calls: 2,
          unpricedCalls: 2,
          pendingInvocations: 0,
        },
      ],
    },
    coverage: { pendingInvocations: 0, unknownCalls: 0, unverified: false },
    rows: [
      { model, callCount: 2, unpricedCalls: 2, inputTokens: 2, outputTokens: 2, costMicrocents: 0 },
    ],
  });
});
