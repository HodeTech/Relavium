import { HOSTED_LEG_SETTLE_BOUND_MS } from '../home/run-host.js';
import { PrivateWork } from './private-work.js';
import { PrivateExitReport } from './private-delivery.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { SessionWorkOwner } from '../chat/session-work-owner.js';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
} from '@relavium/db';
import { priceModel, type StreamChunk, type LlmRequest } from '@relavium/llm';
import { afterEach, expect, it, vi } from 'vitest';
import { createSessionPersister } from '../chat/persister.js';
import { buildChatSession } from '../chat/session-host.js';
import {
  offlineResolution,
  scriptedResolver,
  scriptedProvider,
  stop,
  textTurn,
} from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { noInstructions } from '../instructions/options.js';
import { PrivateDraftStore } from './private-drafts-store.js';
import { excludesInputValues, privateDisplay } from './private-results.js';
import { PrivateAgentHost } from './private-agent.js';
import { preparePrivateDraft } from './private-drafts.js';

const agent = `id: minutes
provider: anthropic
model: claude-haiku-4-5
system_prompt: Report only what is in the meeting minutes.
tools: []
`;
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  vi.restoreAllMocks();
});

async function fixture(chunks: StreamChunk[] = textTurn('PRIVATE ANSWER'), definition = agent) {
  const policy = { allowed: true, revokeOnKey: false, onSend: () => {}, model: 'claude-haiku-4-5' };
  const pricing = new Map([[policy.model, priceModel(policy.model)]]);
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'private-agent-chat-')));
  cleanups.push(() => rmSync(cwd, { recursive: true, force: true }));
  const client = createClient(join(cwd, 'history.db'));
  cleanups.push(() => {
    client.sqlite.close();
  });
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  const requests: LlmRequest[] = [];
  const scripted = scriptedResolver([chunks], 'anthropic', (request) => {
    requests.push(request);
    policy.onSend();
  });
  const providers = {
    ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
    ...scripted,
    keyFor: () => {
      if (policy.revokeOnKey) policy.allowed = false;
      return 'test-key';
    },
    ...offlineResolution(scripted.resolveProvider),
  };
  const common = {
    cwd,
    homeDir: cwd,
    now: Date.now,
    uuid: randomUUID,
    projectConfigDir: undefined,
    chat: resolveConfig({}).chat,
    providers,
  };
  const root = await buildChatSession({
    ...common,
    agentRef: undefined,
    operatorHomeDir: cwd,
    requestContext: 'none',
    instructions: noInstructions,
    resolvePrice: pricing,
  });
  if (!root.delegatedUsage) throw new Error('missing parent');
  const persister = createSessionPersister({
    usageStore: createSessionUsageStore(client.db),
    governor: root.governor,
    mode: 'fresh',
    attachUsageWriter: root.attachUsageWriter,
    store,
    handle: root.handle,
    attachEffectTurnAllocator: root.attachEffectTurnAllocator,
    attachDurabilityProbe: root.attachDurabilityProbe,
    sessionId: root.sessionId,
    agent: root.agent,
    context: root.context,
    now: Date.now,
    uuid: randomUUID,
  });
  cleanups.push(async () => {
    root.session.cancel();
    await root.whenHostSafeToClose();
    await root.closeOutputStore?.();
    await root.closeMcp?.();
    persister.close();
  });
  persister.start();
  root.session.start();
  const current = {
    ...preparePrivateDraft('agent', definition, {
      privateOrigin: 'pasted',
      home: cwd,
      providers,
      parentGrants: () => new Set(),
      assertAdmitting: () => undefined,
    }),
    id: randomUUID(),
  };

  const options = {
    host: {
      ...common,
      chat: { ...common.chat, extraRoots: ['../parent-only'] },
      parentUsage: root.delegatedUsage,
      buildSession: buildChatSession,
    },
    currentDraft: () => current,
    route: () => ({ provider: 'anthropic', model: policy.model }),
    assertAdmitting: () => undefined,
    canRun: () => policy.allowed,
  };
  const host = new PrivateAgentHost(options);
  return {
    options,
    host,
    requests,
    policy,
    client,
    root,
    store,
    cwd,
    providers,
    pricing,
    current,
    reopen: () => {
      const other = createClient(join(cwd, 'history.db'));
      try {
        return createSessionStore(other.db).loadSessionCostBreakdown(root.sessionId, {
          includeWorkers: true,
        });
      } finally {
        other.sqlite.close();
      }
    },
  };
}

it('sends the reviewed user data once, charges only the root and stores no private transcript', async () => {
  const { host, requests, client, root, store } = await fixture();
  const review = host.review('Extract decisions.', [['minutes', 'PRIVATE INPUT']], 100_000_000);
  const controller = new AbortController();
  const running = host.run(review, controller.signal);
  await expect(host.run(review, controller.signal)).rejects.toThrow();
  const result = await running;
  expect(JSON.stringify(requests)).not.toContain('parent-only');
  expect(result).toMatchObject({
    status: 'completed',
    text: 'PRIVATE ANSWER',
    usageComplete: true,
    clipped: false,
  });
  expect(result.costMicrocents).toBeGreaterThan(0);
  expect(requests).toHaveLength(1);
  expect(requests[0]?.tools ?? []).toEqual([]);
  expect(JSON.stringify(requests[0]?.system)).not.toContain('PRIVATE INPUT');
  expect(JSON.stringify(requests[0]?.messages)).toContain('PRIVATE INPUT');
  expect(JSON.stringify(requests[0]?.messages)).toContain('Extract decisions.');
  expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(
    result.costMicrocents,
  );
  expect(client.sqlite.prepare('SELECT count(*) AS n FROM agent_sessions').get()).toEqual({ n: 1 });
  expect(client.sqlite.prepare('SELECT count(*) AS n FROM session_messages').get()).toEqual({
    n: 0,
  });
  expect(client.sqlite.prepare('SELECT count(*) AS n FROM session_costs').get()).toEqual({ n: 1 });
});

it('refuses a stale review, a mode change and duplicate inputs before any provider call', async () => {
  const { host, requests, policy } = await fixture();
  const old = host.review('Extract decisions.', [], 50000000);
  const current = host.review('Summarize.', [], 50000000);
  const signal = new AbortController().signal;
  await expect(host.run(old, signal)).rejects.toThrow();
  await expect(host.run(current, signal)).rejects.toThrow();
  expect(() =>
    host.review(
      'Summarize.',
      [
        ['text', 'a'],
        ['text', 'b'],
      ],
      50000000,
    ),
  ).toThrow();
  expect(() => host.review('Review.', [['api_key', 'unclassified']], 50000000)).toThrow();
  const denied = host.review('Summarize.', [], 50000000);
  policy.allowed = false;
  await expect(host.run(denied, signal)).rejects.toThrow();
  expect(requests).toHaveLength(0);
});

it('keeps incomplete spend after reopen without losing the answer', async () => {
  const { host, reopen, requests } = await fixture([
    { type: 'text_delta', text: 'Partial evidence' },
    { type: 'stop', stopReason: 'stop', usage: { kind: 'missing', reason: 'not_reported' } },
  ]);
  const review = host.review('Explain.', [], 50000000);
  const result = await host.run(review, new AbortController().signal);
  expect(result).toMatchObject({ text: 'Partial evidence', usageComplete: false });
  expect(requests).toHaveLength(1);
  expect(reopen().coverage).toMatchObject({ unknownCalls: 1, pendingInvocations: 0 });
});

it('accounts at the confirmed price if the live overlay changes during a send', async () => {
  const { host, policy, pricing, reopen } = await fixture();
  const run = () => host.run(host.review('Say hello.', [], 50000000), new AbortController().signal);
  const original = priceModel(policy.model);
  policy.onSend = () => {
    pricing.set(policy.model, {
      ...original,
      outputPerMtokMicrocents: 0,
      inputPerMtokMicrocents: 0,
    });
  };
  const result = await run();
  expect(result.costMicrocents).toBeGreaterThan(0);
  expect(reopen().totalCostMicrocents).toBe(result.costMicrocents);
});

it('requires a real reservation even for a zero-price entry', async () => {
  const { host, policy, pricing, requests } = await fixture();
  pricing.set(policy.model, {
    ...priceModel(policy.model),
    outputPerMtokMicrocents: 0,
    inputPerMtokMicrocents: 0,
    cachedInputPerMtokMicrocents: 0,
  });
  const result = await host.run(
    host.review('Say hello.', [], 50000000),
    new AbortController().signal,
  );
  expect(requests).toHaveLength(0);
  expect(result).toMatchObject({ notSent: true, usageComplete: true, costMicrocents: 0 });
});

it('refuses a changed price, draft or route even after confirmation', async () => {
  const { host, pricing, policy, current, requests } = await fixture();
  const choose = () => host.review('Say hello.', [], 50000000);
  const signal = new AbortController().signal;
  const first = choose();
  const original = priceModel(policy.model);
  pricing.set(policy.model, {
    ...original,
    outputPerMtokMicrocents: original.outputPerMtokMicrocents + 1,
  });
  await expect(host.run(first, signal)).rejects.toThrow();
  pricing.set(policy.model, original);
  const second = choose();
  current.id = randomUUID();
  await expect(host.run(second, signal)).rejects.toThrow();
  const third = choose();
  policy.model = 'claude-sonnet-4-6';
  await expect(host.run(third, signal)).rejects.toThrow();
  expect(requests).toHaveLength(0);
});

it('checks authority again during provider setup', async () => {
  const { host, policy, requests, reopen } = await fixture();
  const review = host.review('Translate.', [], 50000000);
  policy.revokeOnKey = true;
  const result = await host.run(review, new AbortController().signal);
  expect(policy.allowed).toBe(false);
  expect(result.status).toBe('failed');
  expect(requests).toHaveLength(0);
  expect(reopen().coverage).toMatchObject({ pendingInvocations: 0, unknownCalls: 0 });
});

it('holds a pre-send cancellation and a one microcent limit without spending', async () => {
  const { host, requests, reopen } = await fixture();
  const review = host.review('Translate.', [], 50000000);
  await expect(host.run(review, AbortSignal.abort())).rejects.toThrow();
  const result = await host.run(host.review('Explain.', [], 1), new AbortController().signal);
  expect(result.status).toBe('failed');
  expect(requests).toHaveLength(0);
  expect(result).toMatchObject({ notSent: true, usageComplete: true });
  expect(reopen().totalCostMicrocents).toBe(0);
});

it('settles cancellation after dispatch at most once, retaining any uncertainty', async () => {
  const { host, policy, requests, reopen } = await fixture();
  const review = host.review('Translate.', [], 50000000);
  const controller = new AbortController();
  policy.onSend = () => controller.abort();
  const result = await host.run(review, controller.signal);
  expect(result.status).toBe('cancelled');
  expect(result.notSent).toBe(false);
  expect(requests).toHaveLength(1);
  const saved = reopen();

  expect(saved.rows.length).toBeLessThanOrEqual(1);
  expect(saved.totalCostMicrocents).toBe(result.costMicrocents);
  expect(
    (saved.rows[0]?.callCount ?? 0) +
      saved.coverage.unknownCalls +
      saved.coverage.pendingInvocations,
  ).toBe(1);
  expect(result.usageComplete).toBe(saved.rows[0]?.callCount === 1);
});

it('checks complete output before clipping at a display boundary', async () => {
  const { host } = await fixture(textTurn('x'.repeat(47990) + ' sk-ant-' + 'a'.repeat(52)));
  const result = await host.run(
    host.review('Translate.', [], 50000000),
    new AbortController().signal,
  );
  expect(result.clipped).toBe(true);
  expect(result.text.length).toBeLessThanOrEqual(48000);
  expect(result.text).not.toContain('sk-ant-');
  expect(result.costMicrocents).toBeGreaterThan(0);
});

async function pendingRead() {
  const data = await fixture();
  const { providers } = data;
  let resolveRead!: (value: IteratorResult<StreamChunk>) => void;
  const read = new Promise<IteratorResult<StreamChunk>>((resolve) => {
    resolveRead = resolve;
  });
  let start!: () => void;
  const entered = new Promise<void>((resolve) => {
    start = resolve;
  });
  const provider = {
    ...scriptedProvider([]),
    stream: () => ({
      [Symbol.asyncIterator]() {
        return this;
      },
      next: () => {
        start();
        return read;
      },
      return: () => Promise.resolve({ done: true as const, value: undefined }),
    }),
  };
  Object.assign(
    providers,
    offlineResolution(() => provider),
  );
  return { ...data, entered, resolveRead };
}

it.each(['owner', 'close'] as const)(
  'retains late private charges beyond the shutdown bound on %s',
  async (cause) => {
    const { options, cwd, root, client, entered, resolveRead, reopen } = await pendingRead();
    const { invocation } = invocationFixture();
    const owner = new SessionWorkOwner(invocation, 'chat', {
      cancel: () => {},
      cleanup: () => Promise.resolve(),
    });
    const uncertain = vi.spyOn(owner, 'cleanupUncertain');
    const exits = new PrivateExitReport();
    const work = new PrivateWork({
      ...options,
      host: { ...options.host, workOwner: owner },
      exits,
      kept: new PrivateDraftStore({
        home: cwd,
        ownerSessionId: root.sessionId,
        canKeep: () => true,
        assertAdmitting: () => {},
      }),
      run: {
        io: { env: {} },
        global: { cwd, json: false, color: false, verbosity: 'normal', configPath: undefined },
        db: client.db,
        invocation,
      },
      announce: () => {},
    });
    work.launch(work.reviewAgent('Translate.', [], 50000000));
    await entered;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      if (cause === 'owner') owner.stop();
      const closing = cause === 'close' ? work.close() : undefined;
      await vi.advanceTimersByTimeAsync(HOSTED_LEG_SETTLE_BOUND_MS - 1);
      expect(exits.abandoned).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await closing;
      expect(exits.abandoned).toBe(true);
      expect(uncertain).toHaveBeenCalledOnce();
      expect(work.active?.stopping).toBe(true);
      expect(() => work.reviewAgent('Restart.', [], 50000000)).toThrow();
      expect(work.result).toBeUndefined();
      expect(reopen().coverage.unknownCalls).toBe(1);
    } finally {
      vi.useRealTimers();
      resolveRead({ done: false, value: stop() });
      await work.close();
      await vi.waitFor(() => expect(reopen().rows).toMatchObject([{ callCount: 1 }]));
    }
    expect(work.result).toBeUndefined();
    expect(reopen().coverage).toMatchObject({ unknownCalls: 0, pendingInvocations: 0 });
  },
);

it('waits for a late paid receipt before releasing the private result', async () => {
  const { host, entered, resolveRead, reopen } = await pendingRead();
  const review = host.review('Translate.', [], 50000000);
  const controller = new AbortController();
  let finished = false;
  const operation = host.run(review, controller.signal).finally(() => {
    finished = true;
  });
  await entered;
  controller.abort();
  try {
    await vi.waitFor(() => expect(reopen().coverage.unknownCalls).toBe(1));
    expect(finished).toBe(false);
  } finally {
    resolveRead({ done: false, value: stop() });
  }
  const result = await operation;
  const saved = reopen();
  expect(saved.coverage).toMatchObject({ unknownCalls: 0, pendingInvocations: 0 });
  expect(saved.rows).toMatchObject([{ callCount: 1 }]);
  expect(saved.totalCostMicrocents).toBeGreaterThan(0);
  expect(result).toMatchObject({
    status: 'cancelled',
    costMicrocents: saved.totalCostMicrocents,
    usageComplete: true,
  });
});

it('retains a separate display only by choice, without inputs, prompts or authority', async () => {
  const { host, cwd } = await fixture();
  const review = host.review('Private task.', [['text', 'PRIVATE INPUT']], 50000000);
  const result = await host.run(review, new AbortController().signal);
  const row = privateDisplay(review, result);
  expect(row.display.transferable).toBe(true);
  const echo = privateDisplay(review, { ...result, text: 'Output PRIVATE INPUT' });
  expect(echo.display.transferable).toBeUndefined();
  expect(
    excludesInputValues(JSON.stringify({ quoted: 'two\nlines' }), [{ nested: 'two\nlines' }]),
  ).toBe(false);
  const owner = (ownerSessionId = review.ownerSessionId, canKeep = true) =>
    new PrivateDraftStore({
      home: cwd,
      ownerSessionId,
      canKeep: () => canKeep,
      assertAdmitting: () => undefined,
    });
  const path = join(cwd, '.relavium', 'artifacts-v1', 'kept-results.json');
  expect(owner().results()).toEqual([]);
  expect(() => owner(undefined, false).keepResult(row)).toThrow(/Plan/);
  expect(() => owner('other').keepResult(row)).toThrow();
  expect(existsSync(path)).toBe(false);
  owner().keepResult(row);
  owner().keepResult(row);
  expect(owner().list()).toEqual([]);
  expect(owner('other').results()).toEqual([]);
  expect(owner(undefined, false).results()).toEqual([row]);
  const bytes = readFileSync(path, 'utf8');
  expect(bytes).toContain('PRIVATE ANSWER');
  expect(bytes).not.toMatch(
    /PRIVATE INPUT|Private task|meeting minutes|system_prompt|workspace|tools/u,
  );
  expect(() => owner('other').discardResult(result.operationId, row.digest)).toThrow();
  expect(() => owner().discardResult(result.operationId, 'stale')).toThrow();
  expect(() => owner(undefined, false).discardResult(result.operationId, row.digest)).toThrow(
    /Plan/,
  );
  expect(() =>
    owner().keepResult({ ...row, display: { ...row.display, text: 'changed' } }),
  ).toThrow();
  expect(owner().results()).toEqual([row]);
  owner().discardResult(result.operationId, row.digest);
  expect(owner().results()).toEqual([]);
});

it('refuses capped reasoning and sends an eligible tier exactly as reviewed', async () => {
  const definition = agent + 'reasoning_effort: high\n';
  const narrow = await fixture(undefined, definition + 'max_tokens: 128\n');
  expect(() => narrow.host.review('Explain.', [], 50000000)).toThrow(/effort/);
  expect(narrow.requests).toHaveLength(0);
  const normal = await fixture(undefined, definition + 'max_tokens: 4096\n');
  const review = normal.host.review('Explain.', [], 50000000);
  expect(review.effort).toBe('high');
  await normal.host.run(review, new AbortController().signal);
  expect(normal.requests[0]?.reasoningEffort).toBe('high');
});

it('returns plain text from a one-shot agent with schema metadata', async () => {
  const { host, requests } = await fixture(
    textTurn('Unstructured.'),
    agent + 'input_schema: { type: object }\noutput_schema: { type: object }\n',
  );
  const result = await host.run(
    host.review('Review.', [['source', 'Simple data']], 50000000),
    new AbortController().signal,
  );
  expect(result).toMatchObject({ status: 'completed', text: 'Unstructured.' });
  expect(requests[0]?.responseFormat).toBeUndefined();
});
