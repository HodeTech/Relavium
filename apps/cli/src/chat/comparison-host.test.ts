import { peerTrial, peerCases, peerVariants } from './review-peer-trial.test-support.js';
import { createAnthropicAdapter } from '@relavium/llm/adapters';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createClient,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
} from '@relavium/db';
import {
  makeLlmError,
  prepareOutputCapPlan,
  priceModel,
  type LlmProvider,
  type LlmRequest,
} from '@relavium/llm';
import { afterEach, expect, it, vi } from 'vitest';
import { procedureDraft, suppliedExamples } from '@relavium/authoring';
import { createAuthoringPort, runAuthoringFlow } from '../authoring/flow.js';
import { procedureOperator } from '../authoring/procedure-operator.test-support.js';
import { openProcedure } from '../authoring/procedure-store.js';
import { repeatQuestions } from '../authoring/repeat-question.js';
import { createSessionPersister } from './persister.js';
import { buildChatSession } from './session-host.js';
import { offlineResolution, scriptedProvider, stop, textTurn } from './test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createProviderResolver } from '../engine/providers.js';
import { noInstructions } from '../instructions/options.js';
import { DelegationTree } from '../delegation/host.js';
import { ReviewExchange, ReviewWindow } from '@relavium/core';
import { comparisonProcedure } from './comparison.js';
import { runReviewPeer } from './review-exchange.js';
import { ComparisonHost } from './comparison-host.js';
import { ComparisonRun } from './comparison-run.js';

// A provider hold spans all chats within a trial. Start the next independent
// trial beyond that review window even when the cases are shuffled.
let trialStart = 0;
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
  vi.restoreAllMocks();
  trialStart += 310000;
});
const table = Array.from(
  { length: 6 },
  (_, i) => 's' + String(Math.floor(i / 2)) + ' member' + String(i) + ' v2 ms 7 ' + String(i + 4),
).join('\n');
async function fixture(
  failure?: 'pressure' | 'missing',
  cleanup?: Promise<void>,
  native?: LlmProvider,
  onLookup?: () => void,
  authoredOutput?: number,
) {
  const homeDir = realpathSync(mkdtempSync(join(tmpdir(), 'comparison-chat-')));
  cleanups.push(() => rmSync(homeDir, { recursive: true, force: true }));
  const cwd = mkdtempSync(join(homeDir, 'project-'));
  const client = createClient(join(homeDir, 'history.db'));
  cleanups.push(() => {
    client.sqlite.close();
  });
  runMigrations(client.db);
  const store = createSessionStore(client.db);
  const requests: LlmRequest[] = [];
  const provider = 'anthropic';
  const model = 'claude-haiku-4-5';
  const policy = { enabled: true, connection: true, cap: 100_000_000, time: 0, workerTokens: 0 };
  let missing = true;
  const adapter: LlmProvider = {
    ...scriptedProvider([]),
    generate: (request) => {
      if (!authoredOutput) throw Error('Unexpected root request');
      requests.push(request);
      const part = request.messages[0]?.content[0];
      const id = /"id":"([0-9a-f-]+)"/u.exec(part?.type === 'text' ? part.text : '')?.[1];
      if (!id) throw Error('Missing checked selection');
      return Promise.resolve({
        content: [{ type: 'text', text: id + '\nmember0 v2 different' }],
        stopReason: 'stop',
        raw: undefined,
        usage: { kind: 'complete', usage: { inputTokens: 30, outputTokens: 20 } },
      });
    },
    stream: async function* (request) {
      await Promise.resolve();
      requests.push(structuredClone(request));
      const item = /member([0-9])/u.exec(JSON.stringify(request.messages))?.[1];
      if (item === undefined) throw new Error('missing comparison row');
      if (failure === 'pressure') {
        yield {
          type: 'error',
          error: makeLlmError({
            provider,
            kind: 'rate_limit',
            status: 429,
            message: 'wait',
            retryAfterMs: 1,
          }),
        };
        return;
      }
      if (failure === 'missing' && item === '0') {
        yield {
          type: 'stop',
          stopReason: 'stop',
          usage: { kind: 'missing', reason: 'not_reported' },
        };
        return;
      }
      const gap = item === '3' && missing;
      if (gap) missing = false;
      yield* textTurn(
        'member' +
          item +
          ' v2 ms ' +
          (gap ? 'missing' : String(Number(item) + 4) + (item === '3' ? ' equal' : ' different')),
      );
    },
  };
  const providers = {
    ...createProviderResolver({ RELAVIUM_ANTHROPIC_API_KEY: 'test-key' }),
    ...offlineResolution((id) => (id === provider ? (native ?? adapter) : undefined)),
    captureConnection: () => () => policy.connection,
    keyFor: () => {
      onLookup?.();
      return 'test-key';
    },
  };
  const pricing = new Map([[model, priceModel(model)]]);
  const common = {
    cwd,
    homeDir,
    now: () => Date.now() + trialStart + policy.time,
    uuid: randomUUID,
    projectConfigDir: undefined,
    chat: {
      ...resolveConfig({}).chat,
      defaultProvider: provider,
      defaultModel: model,
      maxCostMicrocents: policy.cap,
      onExceed: 'fail' as const,
    },
    providers,
  };
  const root = await buildChatSession({
    ...common,
    ...(authoredOutput
      ? {
          agent: {
            id: 'root',
            provider,
            model,
            system_prompt: 'Check the reviewed selection.',
            max_tokens: authoredOutput,
            tools: ['delegate_task'],
          },
        }
      : {}),
    agentRef: undefined,
    operatorHomeDir: homeDir,
    requestContext: 'none',
    instructions: noInstructions,
    resolvePrice: pricing,
  });
  if (!root.delegatedUsage) throw new Error('missing root owner');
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
  const tree = new DelegationTree(2);
  const host = new ComparisonHost({
    host: {
      ...common,
      parentUsage: root.delegatedUsage,
      buildSession: async (options) => {
        const session = await buildChatSession(options);
        return {
          ...session,
          whenHostSafeToClose: async () => {
            await session.whenHostSafeToClose();
            await cleanup;
          },
        };
      },
    },
    enabled: () => policy.enabled,
    maximum: 6,
    ...(authoredOutput
      ? {
          consumer: {
            enabled: () => policy.enabled,
            output: root.session.comparisonOutputLimit,
            execute: (input) => root.session.checkComparison(input),
          },
        }
      : {}),
    delegation: {
      comparisonPolicy: () => ({
        capture: () => () => true,
        provider,
        model,
        tree,
        rootCap: policy.cap,
        workers: 2,
        workerCost: 0,
        workerTokens: policy.workerTokens,
        effort: undefined,
        sessionId: root.sessionId,
      }),
    },
  });
  cleanups.push(async () => {
    await host.close();
    root.session.cancel();
    await root.whenHostSafeToClose();
    await root.closeOutputStore?.();
    await root.closeMcp?.();
    persister.close();
  });
  persister.start();
  root.session.start();
  return {
    cwd,
    homeDir,
    providers,
    persister,
    root,
    adapter,
    host,
    policy,
    requests,
    store,
    tree,
    client,
    peerHost: { ...common, parentUsage: root.delegatedUsage, buildSession: buildChatSession },
  };
}

it.each([true, false])(
  'accounts every independent reading on one root, repair %s',
  async (repair) => {
    const { root, host, requests, store, tree, client } = await fixture();
    const view = host.review(table, 'member3');
    if (typeof view === 'string') throw new Error(view);
    expect(host.confirm({ ...view })).toBeUndefined();
    const choice = host.confirm(view);
    if (!choice || choice instanceof ComparisonRun) throw new Error('missing replacement choice');
    expect(choice.preview).toBe(view);
    expect(choice.member).toBe('member3');
    expect(view.replacement).toBe(choice.member);
    expect(view.rows.filter((row) => row.member === choice.member)).toEqual([
      { section: 's1', member: 'member3', version: 'v2', unit: 'ms', baseline: 7, value: 7 },
    ]);
    expect(view.initial).toBe(6 * view.perAttempt);
    expect(view.perAttempt).toBeGreaterThan(0);
    expect(host.confirm(view)).toBeUndefined();
    expect(host.decide({ ...choice }, true)).toBeUndefined();
    expect(requests).toHaveLength(0);
    const run = host.decide(choice, repair);
    if (!run) throw new Error('no reader');
    expect(host.decide(choice, true)).toBeUndefined();
    await run.done;
    const status = run.inspect();
    const count = repair ? 7 : 6;
    expect(status).toMatchObject({
      attempts: count,
      supported: repair ? 6 : 5,
      complete: repair,
      remaining: 0,
      uncertain: false,
      differences: ['member0', 'member1', 'member2', 'member4', 'member5'],
    });
    expect(tree.active).toBe(0);
    expect(requests).toHaveLength(count);
    const payloads = requests.map((request) => {
      const part = request.messages[0]?.content[0];
      if (part?.type !== 'text') throw Error('Missing reader input');
      return part.text;
    });
    const expected = Array.from({ length: 6 }, (_, n) =>
      JSON.stringify({
        member: 'member' + n,
        version: 'v2',
        unit: 'ms',
        expected: 7,
        observed: n + 4,
      }),
    );
    expect(new Set(payloads.slice(0, 6))).toEqual(new Set(expected));
    expect(payloads.slice(6)).toEqual(repair ? [expected[3]] : []);
    expect(status.gaps).toEqual(repair ? [] : ['member3']);
    expect(run.inspect()).toEqual(status);
    expect(requests).toHaveLength(count);
    for (const request of requests) {
      expect(request.tools ?? []).toEqual([]);
      expect(JSON.stringify(request.messages).match(/member[0-9]/gu)).toHaveLength(1);
      expect(JSON.stringify(request.system)).not.toMatch(/member[0-9]/u);
    }
    expect(status.spent).toBeGreaterThan(0);
    expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(status.spent);
    expect(client.sqlite.prepare('SELECT count(*) AS n FROM agent_sessions').get()).toEqual({
      n: 1,
    });
    expect(client.sqlite.prepare('SELECT count(*) AS n FROM session_messages').get()).toEqual({
      n: 0,
    });
    expect(host.dismiss('other')).toBe(false);
    expect(host.dismiss(run.operation)).toBe(true);
  },
);

// ADR-0292. Only a current, complete comparison can offer the question.
// Neither the observations nor the readers' authority can travel with it.
it.each(['partial', 'dismissed', 'saved'] as const)(
  'narrows an attended comparison to a portable procedure · %s',
  async (outcome) => {
    const { host, requests, cwd, homeDir, root, providers, adapter } = await fixture();
    const review = host.review(table, 'member3');
    if (typeof review === 'string') throw new Error(review);
    const ticket = host.confirm(review);
    if (!ticket || ticket instanceof ComparisonRun) throw new Error('Missing repair choice');
    const repair = outcome !== 'partial';
    const run = host.decide(ticket, repair);
    if (!run) throw new Error('Missing comparison');
    const invitations = () => repeatQuestions(undefined, host);
    expect(invitations()).toEqual([]);
    await run.done;
    expect(run.inspect()).toMatchObject({ complete: repair, supported: repair ? 6 : 5 });
    const calls = requests.length;
    expect(calls).toBe(repair ? 7 : 6);
    const generated = vi.spyOn(adapter, 'generate');
    const id = 'fresh-counts';
    const { channel, wait, choose, start, confirm, press, ctrl, enter } = procedureOperator(id);
    const options = {
      cwd,
      home: homeDir,
      ownerSessionId: root.sessionId,
      route: () => ({ provider: root.agent.provider, model: root.agent.model }),
      providers,
      generate: vi.fn(root.session.runAuxiliaryRequest.bind(root.session)),
      readOperator: () => ({ preferences: { workflow_examples: true, workflow_rehearsal: true } }),
      repeatQuestions: invitations,
      onSaved: vi.fn(),
      launch: vi.fn(),
    };
    const folder = join(options.cwd, '.relavium', 'workflows');
    const port = createAuthoringPort(options, channel.flow);
    const task = runAuthoringFlow(port, 'chat', false, 'procedure');
    const label = 'Narrow the completed comparison';
    try {
      if (!repair) {
        expect(invitations()).toEqual([]);
        const menu = await wait('select');
        const choices = menu.options.map((option) => option.label);
        expect(choices).toContain('Compare three pairs of supplied counts');
        expect(choices).not.toContain(label);
      } else if (outcome === 'dismissed') {
        await choose(label);
        await wait('chord');
        expect(host.dismiss(run.operation)).toBe(true);
        press(ctrl, 'y');
        expect((await wait('select')).message).toContain('no longer available');
        press(enter);
        await expect(task).resolves.toEqual({ kind: 'closed' });
      } else {
        await start(label);
        await confirm('Rehearse all examples', true);
        expect((await wait('select')).details.join(' ')).toContain('Full rehearsal passed');
        await choose('Back');
        expect(existsSync(folder)).toBe(false);
        const cases = suppliedExamples('compare', id);
        const source = procedureDraft(cases, id);
        await confirm('Review saving workflow', true);
        await wait('select');
        expect(openProcedure(options, id, false).source).toBe(source);
        expect(existsSync(join(folder, id + '.relavium.cases.json'))).toBe(false);
        await confirm('Review saving examples', true);
        await wait('select');
        await choose('Close review');
        await task;
        const fresh = openProcedure(options, id, true);
        expect(fresh.source).toBe(source);
        expect(fresh.cases).toBe(cases);
        expect(fresh.current()).toBe(true);
      }
    } finally {
      channel.flow.cancel();
      await task;
    }
    if (outcome !== 'saved') expect(existsSync(folder)).toBe(false);
    expect(requests).toHaveLength(calls);
    expect(options.generate).not.toHaveBeenCalled();
    expect(generated).not.toHaveBeenCalled();
    expect(options.onSaved).toHaveBeenCalledTimes(outcome === 'saved' ? 1 : 0);
    expect(options.launch).not.toHaveBeenCalled();
  },
  15000,
);

it.each(['connection', 'cap', 'time', 'enabled'] as const)(
  'rejects stale %s with no child',
  async (change) => {
    const { host, policy, requests, tree } = await fixture();
    const view = host.review(table, 'member3');
    if (typeof view === 'string') throw new Error(view);
    const ticket = host.confirm(view);
    if (!ticket || ticket instanceof ComparisonRun) throw new Error('missing review');
    if (change === 'time') policy.time = 300000;
    else if (change === 'cap') policy.cap--;
    else policy[change] = false;
    expect(host.decide(ticket, true)).toBeUndefined();
    expect(requests).toHaveLength(0);
    expect(tree.active).toBe(0);
  },
);

function start(host: ComparisonHost, rows = table) {
  const view = host.review(rows);
  if (typeof view === 'string') throw new Error(view);
  const run = host.confirm(view);
  if (!(run instanceof ComparisonRun)) throw new Error('no comparison');
  return run;
}
it('allows the first reading with a recorded-token limit below the projected envelope', async () => {
  const { host, requests, policy } = await fixture();
  policy.workerTokens = 4096;
  const run = start(host, 's0 member0 v2 ms 7 4');
  await run.done;
  expect(requests).toHaveLength(1);
  expect(run.inspect()).toMatchObject({ complete: true, attempts: 1, remaining: 0 });
  expect(run.inspect().spent).toBeGreaterThan(0);
});
it('fences further work on unknown usage while host release remains outstanding', async () => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { host, requests, tree } = await fixture('missing', pending);
  const run = start(host);
  try {
    await vi.waitFor(() =>
      expect(run.inspect()).toMatchObject({ uncertain: true, finished: false }),
    );
    expect(tree.active).toBeGreaterThan(0);
  } finally {
    release();
  }
  await run.done;
  expect(requests.length).toBeLessThanOrEqual(2);
  expect(tree.active).toBe(0);
});
it('bounds chat shutdown while retaining the reader until actual release', async () => {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { host, requests, tree } = await fixture(undefined, pending);
  const run = start(host, 's member0 v2 ms 7 4');
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    vi.useFakeTimers();
    const closing = host.close();
    await vi.advanceTimersByTimeAsync(3000);
    await closing;
    expect(run.inspect().finished).toBe(false);
    expect(tree.active).toBe(1);
    expect(host.current).toBe(run);
  } finally {
    vi.useRealTimers();
    release();
  }
  await run.done;
  expect(tree.active).toBe(0);
});

it('preserves native adapter tracking through a complete physical stream', async () => {
  const chunks = [
    {
      type: 'message_start',
      message: {
        id: 'msg-review',
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-4-5',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 12,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'member0 v2 ms 4 different' },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: { output_tokens: 8 },
    },
    { type: 'message_stop' },
  ];
  const wire = chunks
    .map((chunk) => 'event: ' + chunk.type + '\ndata: ' + JSON.stringify(chunk) + '\n\n')
    .join('');
  const send = vi.fn(() =>
    Promise.resolve(new Response(wire, { headers: { 'content-type': 'text/event-stream' } })),
  );
  const { host } = await fixture(undefined, undefined, createAnthropicAdapter({ fetch: send }));
  const run = start(host, 's member0 v2 ms 7 4');
  await run.done;
  expect(send).toHaveBeenCalledTimes(1);
  expect(run.inspect()).toMatchObject({
    attempts: 1,
    complete: true,
    supported: 1,
    uncertain: false,
  });
});

it.each(['stop', 'length', 'missing', 'late'])(
  'charges one root check on the original session and leaves history empty after native generate · %s',
  async (mode) => {
    const control = new AbortController();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const inputs: string[] = [];
    const native = createAnthropicAdapter({
      fetch: async (_url, init) => {
        inputs.push(typeof init?.body === 'string' ? init.body : '');
        if (mode === 'late') await gate;
        return Promise.resolve(
          Response.json({
            id: 'msg-one',
            type: 'message',
            role: 'assistant',
            model: 'claude-haiku-4-5',
            content: [{ type: 'text', text: 'only the expected result' }],
            stop_reason: mode === 'length' ? 'max_tokens' : 'end_turn',
            stop_sequence: null,
            usage:
              mode === 'missing'
                ? { input_tokens: 10, output_tokens: 8 }
                : {
                    input_tokens: 10,
                    output_tokens: 8,
                    cache_read_input_tokens: 0,
                    cache_creation_input_tokens: 0,
                  },
          }),
        );
      },
    });
    const { root, store, client } = await fixture(undefined, undefined, native);
    const budget = root.delegatedUsage?.governor;
    const ceiling = 10000000;
    const model = 'claude-haiku-4-5';
    const funds = budget?.reserveReview?.({
      model,
      provider: 'anthropic',
      attempts: 1,
      perAttempt: ceiling,
      close: 0,
    });
    const reservation = funds?.starts[0]?.reservation;
    if (!funds || !reservation) throw new Error('No root hold');
    const user = 'one reviewed packet';
    const input = {
      user,
      model,
      maxOutputTokens: 512,
      reservation,
      signal: control.signal,
      ceiling,
      inputBound: 4096,
      current: () => true,
      pressure: () => {},
    };
    try {
      let settled = false;
      const pending = root.session.checkComparison(input).finally(() => {
        settled = true;
      });
      if (mode === 'late') {
        await vi.waitFor(() => expect(inputs).toHaveLength(1));
        control.abort();
        await new Promise((resolve) => setImmediate(resolve));
        expect(settled).toBe(false);
        release();
      }
      const reply = await pending;
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toContain(user);
      if (mode === 'stop')
        expect(reply).toMatchObject({ kind: 'used', reply: 'only the expected result' });
      else {
        expect(reply.kind).toBe(mode === 'length' ? 'used' : 'unconfirmed');
        expect(reply).not.toHaveProperty('reply');
      }
      expect(await root.session.checkComparison(input)).toEqual({ kind: 'refused' });
      expect(inputs).toHaveLength(1);
      const costs = store.loadSessionCostBreakdown(root.sessionId);
      expect(costs.coverage.pendingInvocations).toBe(0);
      expect(costs.coverage.unknownCalls).toBe(mode === 'missing' ? 1 : 0);
      if (mode !== 'missing') expect(costs.totalCostMicrocents).toBeGreaterThan(0);
      expect(costs.totalCostMicrocents).toBe(reply.kind === 'refused' ? 0 : (reply.cost ?? 0));
      expect(client.sqlite.prepare('SELECT count(*) AS n FROM session_messages').get()).toEqual({
        n: 0,
      });
    } finally {
      release();
      funds.release();
    }
  },
);

it('holds other chats on normalized provider pressure despite a short retry hint', async () => {
  const a = await fixture('pressure');
  const b = await fixture();
  const first = start(a.host, 's member0 v2 ms 7 4');
  await first.done;
  expect(a.requests).toHaveLength(1);
  const second = start(b.host);
  await vi.waitFor(() => expect(second.inspect().reason).toBe('provider review'));
  expect(b.requests).toHaveLength(0);
  second.stop();
});
it.each([429, 529])('holds the other chat after a native HTTP %i response', async (status) => {
  const send = vi.fn(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          type: 'error',
          error: {
            type: status === 429 ? 'rate_limit_error' : 'overloaded_error',
            message: 'wait',
          },
        }),
        { status, headers: { 'Content-Type': 'application/json', 'retry-after': '0' } },
      ),
    ),
  );
  const a = await fixture(undefined, undefined, createAnthropicAdapter({ fetch: send }));
  const b = await fixture();
  const first = start(a.host, 's member0 v2 ms 7 4');
  await first.done;
  expect(send).toHaveBeenCalledTimes(1);
  const second = start(b.host);
  await vi.waitFor(() => expect(second.inspect().reason).toBe('provider review'));
  expect(b.requests).toHaveLength(0);
  second.stop();
});

it.each(['resume', 'stop', 'expire'])(
  'retains a reserved reader paused inside credential resolution through %s',
  async (mode) => {
    const lookup = vi.fn(() => {
      if (!run.hold('spending', true)) throw new Error('No active comparison');
    });
    const { host, requests, policy, tree } = await fixture(undefined, undefined, undefined, lookup);
    const run = start(host, 's member0 v2 ms 7 4');
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledOnce());
    expect(run.inspect()).toMatchObject({
      held: true,
      active: 1,
      attempts: 1,
      finished: false,
      uncertain: false,
    });
    expect(requests).toHaveLength(0);
    if (mode === 'resume') expect(run.hold('spending', false)).toBe(true);
    if (mode === 'stop') expect(run.stop()).toBe(true);
    if (mode === 'expire') {
      policy.time = 300000;
      expect(run.inspect().reason).toBe('expired');
    }
    await run.done;
    expect(lookup).toHaveBeenCalledOnce();
    expect(requests).toHaveLength(mode === 'resume' ? 1 : 0);
    expect(tree.active).toBe(0);
    expect(run.inspect()).toMatchObject({
      attempts: 1,
      finished: true,
      supported: mode === 'resume' ? 1 : 0,
    });
  },
);

it.each([32, 512])('quotes only the effective root output ceiling of %i tokens', async (cap) => {
  const { host, requests } = await fixture(undefined, undefined, undefined, undefined, cap);
  const run = start(host, 's member0 v2 ms 7 4');
  await run.done;
  expect(requests).toHaveLength(1);
  expect(requests[0]?.maxTokens).toBe(1024);
  const view = run.check?.preview();
  if (cap === 32) {
    expect(view).toMatch(/exceeds/u);
    return;
  }
  if (!view || typeof view === 'string' || !run.check) throw Error('No root selection');
  expect(view.output).toBe(cap);
  expect(run.check.confirm(view)).toBe(true);
  await run.check.done;
  expect(requests).toHaveLength(2);
  expect(requests[1]?.maxTokens).toBe(cap);
  expect(run.check.inspect()).toMatchObject({ state: 'agrees' });
});

function holdStream() {
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { pending, release };
}

function peerPlan(chat: string, actors: readonly object[], questions = false) {
  const model = 'claude-haiku-4-5';
  const plan = {
    project: 'local',
    chat,
    operation: 'pilot',
    generation: 1,
    expires: 50000,
    peers: actors.map((_, i) => ({
      position: 'p' + i,
      role: 'reader',
      execution: 'run' + i,
      occurrence: 1,
      attempt: 1,
      assignment: 1,
      destination: model,
      method: 'independent',
      blind: i === 3,
      after: [],
    })),
    channels: [1, 2].map((i) => ({
      publisher: 'p0',
      reader: 'p' + i,
      purpose: 'inspect',
      source: 'member0',
      version: 'v2',
      evidence: 'local-evidence',
      fields: 'member-version-unit-value',
      ask: questions,
      reply: false,
      expires: 50000,
    })),
  };
  return { model, plan };
}

it.each(['current', 'revoked', 'foreign', 'denied', 'unavailable', 'busy'] as const)(
  'delivers only the reviewed peer original on the physical route · %s',
  async (mode) => {
    let allowed = true;
    const delivered = mode !== 'revoked' && mode !== 'foreign';
    const missing = new Set<number>();
    const parent = holdStream(),
      opinion = holdStream();
    const peers: LlmRequest[] = [];
    let parents = 0;
    const busy: LlmProvider = {
      ...scriptedProvider([]),
      stream: async function* (request) {
        if (parents === 0) {
          parents++;
          expect(JSON.stringify(request.messages)).toContain('Busy parent control');
          yield { type: 'text_delta', text: 'Private parent response' };
          await parent.pending;
        } else {
          peers.push(structuredClone(request));
          yield { type: 'text_delta', text: 'member0 v2 ms 4 different' };
          if (peers.length === 1) await opinion.pending;
        }
        yield stop('stop');
      },
    };
    const {
      root,
      requests: regular,
      peerHost,
      store,
      tree,
    } = await fixture(undefined, undefined, mode === 'busy' ? busy : undefined, () => {
      if (mode === 'revoked') allowed = false;
    });
    const actors = [{}, {}, {}, {}, {}];
    const producer = actors[0];
    if (!producer) throw Error('Missing source.');
    const operator = {};
    const { model, plan } = peerPlan(root.sessionId, actors);
    const base = { member: 'member0', version: 'v2', unit: 'ms', value: 4 };
    const first = { ...base, origin: 'file', conclusive: true };
    let retired = '';
    const exchange = new ReviewExchange(plan, {
      operator,
      profile: 'pilot',
      now: () => 10,
      receipts: 2,
      bytes: 8192,
      questions: 0,
      qualify: (plan) => plan.chat === root.sessionId,
      identity: (p) => actors[Number(p.position.slice(1))],
      check: (p, id) => id === p.position && id !== retired,
      allow: () => allowed,
      originals: () => [first, { ...first, member: 'second', origin: 'test' }],
    });
    const perAttempt = 10000000;
    const funds = root.delegatedUsage?.governor?.reserveReview?.({
      provider: 'anthropic',
      model,
      attempts: 4,
      perAttempt,
      close: 0,
    });
    if (!funds) throw Error('Missing group holds.');
    const requests = mode === 'busy' ? peers : regular;
    const turn =
      mode === 'busy'
        ? Promise.allSettled([root.session.sendMessage('Busy parent control')])
        : undefined;
    try {
      if (turn) await vi.waitFor(() => expect(parents).toBe(1));
      expect(exchange.publish(producer, { ...base, report: 1, content: 1 })?.admitted).toBe(2);
      const read = async (i: number) => {
        const actor = actors[i],
          ticket = funds.starts[i - 1];
        if (!actor || !ticket || !tree.admit()) throw Error('Missing seat.');
        try {
          const [notice] = exchange.pending(actor);
          expect(!!notice).toBe(i === 1 || i === 2);
          const role = notice
            ? { kind: 'addressed' as const, notice }
            : i === 3
              ? { kind: 'blind' as const }
              : { kind: 'targeted' as const };
          const outcome = await runReviewPeer({
            exchange,
            actor,
            project: mode === 'foreign' ? 'elsewhere' : 'local',
            host: peerHost,
            price: priceModel(model),
            model,
            current: () => {
              if (!missing.has(i)) return true;
              if (mode === 'unavailable') throw Error();
              return false;
            },
            signal: new AbortController().signal,
            ticket,
            perAttempt,
            role,
            row: { ...base, section: 'a', baseline: 7 },
            check: 'p' + i,
            uncertain: () => {
              throw Error('Unexpected delivery uncertainty.');
            },
          });
          if (delivered) expect(outcome?.verified).toBe(true);
          return outcome;
        } finally {
          ticket.release();
          tree.release();
        }
      };
      const results = [];
      if (turn) {
        let committed = false;
        const blind = Promise.allSettled([
          read(3).finally(() => {
            committed = true;
          }),
        ]);
        let addressed = false;
        try {
          await vi.waitFor(() => expect(peers).toHaveLength(1));
          for (const i of [1, 2]) results.push(await read(i));
          expect(committed).toBe(false);
          expect(tree.active).toBe(1);
          expect(exchange.inspect(operator)?.exposures).toBe(2);
          expect(store.loadSessionCostBreakdown(root.sessionId).coverage.pendingInvocations).toBe(
            2,
          );
          addressed = true;
        } finally {
          opinion.release();
          if (!addressed) {
            parent.release();
            await blind;
          }
        }
        const [settled] = await blind;
        if (settled.status === 'rejected') throw settled.reason;
        results.unshift(settled.value);
        results.push(await read(4));
        expect(parents).toBe(1);
        expect(store.loadSessionCostBreakdown(root.sessionId).coverage.pendingInvocations).toBe(1);
      } else {
        for (const i of delivered ? [3, 1, 2, 4] : [1]) results.push(await read(i));
      }
      expect(exchange.inspect(operator)?.exposures).toBe(delivered ? 2 : 0);
      expect(results.filter((r) => r?.sent)).toHaveLength(delivered ? 4 : 0);
      expect(requests).toHaveLength(delivered ? 4 : 0);
      expect(store.loadSessionCostBreakdown(root.sessionId).totalCostMicrocents).toBe(
        results.reduce((sum, r) => sum + (r?.cost ?? 0), 0),
      );
      const task = JSON.stringify({
        member: 'member0',
        version: 'v2',
        unit: 'ms',
        expected: 7,
        observed: 4,
      });
      for (const request of requests) {
        expect(request.system).toBe(comparisonProcedure);
        expect(request.tools ?? []).toEqual([]);
        expect(request.messages).toEqual([
          { role: 'user', content: [{ type: 'text', text: task }] },
        ]);
      }
      if (mode === 'denied' || mode === 'unavailable') {
        expect(results.map((r) => r?.current())).toEqual([true, true, true, true]);
        missing.add(1);
        expect(results.map((r) => r?.current())).toEqual([true, false, true, true]);
        missing.clear();
        expect(results.map((r) => r?.current())).toEqual([true, false, true, true]);
        for (const i of [2, 3, 4]) missing.add(i);
        expect(results.map((r) => r?.current())).toEqual([false, false, false, false]);
        missing.clear();
        expect(results.map((r) => r?.current())).toEqual([false, false, false, false]);
        expect(exchange.inspect(operator)?.exposures).toBe(2);
      }
      if (mode === 'current') {
        retired = 'p1';
        expect(results.map((r) => r?.current())).toEqual([true, false, true, true]);
        retired = '';
        expect(exchange.inspect(operator)).toMatchObject({ stale: ['p1'], exposures: 2 });
        expect(results[1]?.current()).toBe(false);
      }
      if (mode === 'busy') {
        expect(results.map((r) => r?.current())).toEqual([true, true, true, true]);
        expect(exchange.inspect(operator)?.stale).toEqual([]);
      }
      if (mode === 'current' || mode === 'busy') {
        exchange.withdraw(producer, 'member0', 1);
        expect(results.map((r) => r?.current())).toEqual([true, false, false, true]);
        expect(exchange.inspect(operator)?.stale).toEqual(['p1', 'p2']);
      }
    } finally {
      funds.release();
      exchange.close();
      parent.release();
      await turn;
    }
    if (turn) {
      const [settled] = await turn;
      if (settled.status === 'rejected') throw settled.reason;
      expect(tree.active).toBe(0);
      expect(store.loadSessionCostBreakdown(root.sessionId).coverage.pendingInvocations).toBe(0);
    }
  },
);

it.each(['finish', 'cancel', 'expire', 'silent'] as const)(
  'retains the sole permit through root stream teardown · %s',
  async (mode) => {
    const window = new ReviewWindow(1);
    const body = holdStream(),
      cleanup = holdStream();
    let streaming: LlmRequest | undefined,
      draining = false,
      released = 0;
    const provider: LlmProvider = {
      ...scriptedProvider([]),
      stream: async function* (request) {
        const now = Date.now() + trialStart;
        const held = window.acquire({
          now,
          deadline: now + 300000,
          current: true,
          priced: true,
          held: false,
        });
        if (held.state !== 'ready') throw Error('Root did not acquire its permit');
        try {
          streaming = request;
          yield { type: 'text_delta', text: 'Partial response' };
          await body.pending;
          if (!request.signal?.aborted) yield stop('stop');
        } finally {
          draining = true;
          await cleanup.pending;
          if (window.release(held.permit, request.signal?.aborted ? 'cancelled' : 'success'))
            released++;
        }
      },
    };
    const shared = await fixture();
    const { root, adapter } = shared;
    if (mode !== 'silent')
      vi.spyOn(adapter, 'stream').mockImplementationOnce(provider.stream.bind(provider));
    const terminals: string[] = [];
    const unsubscribe = root.handle.subscribe((event) => {
      if (event.type === 'session:turn_completed') terminals.push(event.stopReason);
    });
    cleanups.push(unsubscribe);
    const separate = await fixture();
    const turn =
      mode === 'silent'
        ? undefined
        : Promise.allSettled([root.session.sendMessage('Stream a response')]);
    try {
      if (turn) await vi.waitFor(() => expect(streaming).toBeDefined());
      // Supply the fixture's verified one-permit owner only to this
      // comparison. Ordinary foreground traffic has no such binding.
      const begin = ComparisonRun.start.bind(ComparisonRun);
      vi.spyOn(ComparisonRun, 'start').mockImplementationOnce((port, text, repair) =>
        begin({ ...port, window }, text, repair),
      );
      const child = start(shared.host, 's member0 v2 ms 7 4');
      const other = start(separate.host, 's member0 v2 ms 7 4');
      await other.done;
      expect(other.inspect().complete).toBe(true);
      if (turn) {
        await vi.waitFor(() => expect(child.inspect().reason).toBe('request limit'));
        expect(child.inspect()).toMatchObject({
          active: 0,
          attempts: 0,
        });
        expect(child.inspect().deadline).toBeGreaterThan(Date.now() + trialStart);
        expect(child.inspect().deadline).toBeLessThanOrEqual(Date.now() + trialStart + 300000);
        if (mode === 'cancel') root.session.abort();
        expect(streaming?.signal?.aborted).toBe(mode === 'cancel');
        body.release();
        await vi.waitFor(() => expect(draining).toBe(true));
        // Observe a fresh drain. The previous reason is already visible
        // before the zero-delay wake fires.
        const probe = vi.spyOn(window, 'inspect');
        child.wake();
        await vi.waitFor(() => expect(probe).toHaveReturnedWith({ state: 'busy' }));
        expect(child.inspect().reason).toBe('request limit');
        expect(shared.requests).toHaveLength(0);
        expect(shared.tree.active).toBe(0);
        expect(window.active).toBe(1);
        if (mode === 'expire') {
          shared.policy.time = 300000;
          expect(child.inspect().reason).toBe('expired');
        }
        cleanup.release();
        const [settled] = await turn;
        if (settled.status === 'rejected') throw settled.reason;
        await vi.waitFor(() => expect(released).toBe(1));
      }
      // No completion notification from the parent.
      await child.done;
      expect(shared.requests).toHaveLength(mode === 'expire' ? 0 : 1);
      expect(child.inspect().complete).toBe(mode !== 'expire');
      expect(window.active).toBe(0);
      expect(shared.tree.active).toBe(0);
      expect(released).toBe(Number(mode !== 'silent'));
      expect(terminals).toEqual(mode === 'silent' ? [] : [mode === 'cancel' ? 'aborted' : 'stop']);
    } finally {
      body.release();
      cleanup.release();
      await turn;
    }
  },
);

it.each(['resume', 'stop', 'withdraw', 'timeout', 'overrun'] as const)(
  'fences a closing request during route lookup through %s',
  async (mode) => {
    let closing = false;
    let hold = () => false;
    const pause = vi.fn(() => hold());
    const { host, root, policy, requests, store } = await fixture(
      undefined,
      undefined,
      undefined,
      () => {
        if (closing) pause();
      },
      512,
    );
    const run = start(host, 's member0 v2 ms 7 4');
    await run.done;
    expect(requests).toHaveLength(1);
    const view = run.check?.preview();
    if (!run.check || !view || typeof view === 'string') throw Error('No review');
    const identity = {
      provider: 'anthropic',
      model: view.model,
      maxTokens: 32,
      providerOptions: undefined,
      endpoint: 'official',
    } as const;
    const earlier =
      mode === 'overrun'
        ? await root.governor?.preEgress({
            ...identity,
            route: 'text',
            inputTokensEstimate: 0,
            maxTokensEstimate: undefined,
            outputCapPlan: prepareOutputCapPlan(identity),
          })
        : undefined;
    hold = () => run.hold('spending', true);
    closing = true;
    expect(run.check.confirm(view)).toBe(true);
    await vi.waitFor(() => expect(pause).toHaveReturnedWith(true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(run.inspect().check).toMatchObject({ state: 'waiting', held: true });
    expect(requests).toHaveLength(1);
    expect(run.hold('starts', false)).toBe(false);
    expect(run.hold('spending', true)).toBe(false);
    if (mode === 'overrun') {
      if (!earlier) throw Error('Missing outstanding reservation');
      earlier.settle(policy.cap - run.inspect().spent);
      expect(run.hold('spending', false)).toBe(false);
    } else if (mode === 'stop') run.check.stop();
    else if (mode === 'withdraw') {
      policy.connection = false;
      expect(run.hold('spending', false)).toBe(false);
    } else {
      if (mode === 'timeout') policy.time += 30000;
      expect(run.hold('spending', false)).toBe(mode === 'resume');
    }
    await run.check.done;
    expect(requests).toHaveLength(mode === 'resume' ? 2 : 1);
    expect(run.check.confirm(view)).toBe(false);
    expect(run.hold('spending', false)).toBe(false);
    if (mode === 'resume') expect(run.inspect().check).toMatchObject({ state: 'agrees' });
    else if (mode === 'stop' || mode === 'timeout' || mode === 'overrun') {
      expect(run.inspect().check).toEqual({ state: 'refused' });
      const next = run.check.preview();
      if (typeof next === 'string') throw Error('Missing fresh review');
      expect(next.id).not.toBe(view.id);
      expect(run.check.confirm(view)).toBe(false);
    }
    const usage = store.loadSessionCostBreakdown(root.sessionId);
    expect(usage.coverage.pendingInvocations).toBe(0);
    expect(usage.totalCostMicrocents).toBe(run.inspect().spent + (mode === 'resume' ? 13000 : 0));
  },
);

it.each(['hold', 'cutoff', 'current'] as const)(
  'checks the final native binding before closing dispatch · %s',
  async (mode) => {
    const fetcher = vi.fn(() =>
      Promise.resolve(
        Response.json({
          id: 'closing',
          type: 'message',
          role: 'assistant',
          model: 'claude-haiku-4-5',
          content: [{ type: 'text', text: 'wrong' }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: {
            input_tokens: 10,
            output_tokens: 8,
            cache_read_input_tokens: 0,
            cache_creation_input_tokens: 0,
          },
        }),
      ),
    );
    const native = createAnthropicAdapter({ fetch: fetcher });
    const reader = scriptedProvider([textTurn('member0 v2 ms 4 different')]);
    let closing = false;
    const binding = vi.fn(() => {
      if (mode === 'cutoff') policy.time += 30000;
      if (mode === 'hold') return run.hold('spending', true);
      return true;
    });
    const { host, policy, root, store } = await fixture(
      undefined,
      undefined,
      {
        ...native,
        stream: reader.stream.bind(reader),
        credentialCurrent: () => !closing || binding(),
      },
      undefined,
      512,
    );
    const run = start(host, 's member0 v2 ms 7 4');
    await run.done;
    const view = run.check?.preview();
    if (!view || typeof view === 'string' || !run.check) throw Error('Missing review');
    closing = true;
    expect(run.check.confirm(view)).toBe(true);
    await run.check.done;
    expect(binding).toHaveReturnedWith(true);
    expect(fetcher).toHaveBeenCalledTimes(mode === 'current' ? 1 : 0);
    expect(run.inspect().check?.state).toBe(mode === 'current' ? 'unverified' : 'refused');
    expect(run.check.confirm(view)).toBe(false);
    expect(store.loadSessionCostBreakdown(root.sessionId).coverage.pendingInvocations).toBe(0);
  },
);

it.each(['before', 'at', 'disable'] as const)(
  'retires an addressed result during correction · %s',
  async (boundary) => {
    const sends = boundary === 'before' ? 4 : 3;
    const requests: LlmRequest[] = [];
    const publicTurns = () => [
      textTurn('Ordinary response'),
      textTurn('Public second response'),
      textTurn('PUBLIC_COMPACTED_TEXT'),
      textTurn('Public third response'),
    ];
    const transport = scriptedProvider(
      [
        ...['4 different', '7 equal', '4 different', '4 different']
          .slice(0, sends)
          .map((answer) => textTurn('member0 v2 ms ' + answer)),
        ...publicTurns(),
      ],
      'anthropic',
      (r) => requests.push(structuredClone(r)),
    );
    let onLookup: (() => void) | undefined;
    const here = await fixture(undefined, undefined, transport, () => onLookup?.());
    const control: LlmRequest[] = [];
    const other = await fixture(
      undefined,
      undefined,
      scriptedProvider(publicTurns(), 'anthropic', (r) => control.push(structuredClone(r))),
    );
    const actors = [{}, {}, {}, {}];
    const actor = (i: number) => {
      const ref = actors[i];
      if (!ref) throw Error('Missing peer');
      return ref;
    };
    const operator = {};
    const { model, plan } = peerPlan(here.root.sessionId, actors, true);
    const fact = (report: number) => ({
      member: 'member0',
      version: 'v2',
      unit: 'ms',
      value: report === 1 ? 7 : 4,
      report,
      content: report,
    });
    // The two initial instruments agree on a mistaken reading. The
    // independent blind measurement stays private and uses its own copy.
    let observed = 7;
    let time = 10;
    let enabled = true;
    const owner: import('@relavium/core').ExchangeOwner = {
      operator,
      profile: 'pilot',
      now: () => time,
      receipts: 20,
      bytes: 16384,
      questions: 10,
      qualify: (p) => enabled && p.chat === here.root.sessionId,
      identity: (p) => actor(Number(p.position.slice(1))),
      check: (p, id) => p.position === id,
      allow: () => true,
      originals: () =>
        ['sensor', 'record'].map((origin, i) => ({
          origin,
          member: i ? 'second' : 'member0',
          version: 'v2',
          unit: 'ms',
          value: observed,
          conclusive: true,
        })),
    };
    const cyclic = {
      ...plan,
      peers: plan.peers.map((p, i) => (i === 0 ? { ...p, after: ['p1'] } : p)),
    };
    expect(() => new ReviewExchange(cyclic, owner)).toThrow(/cyclic/u);
    const exchange = new ReviewExchange(plan, owner);
    const perAttempt = 10_000_000;
    const quote = { provider: 'anthropic', model, attempts: 8, perAttempt, close: 0 };
    const funds = here.root.governor?.reserveReview?.(quote);
    const foreign = other.root.governor?.reserveReview?.({ ...quote, attempts: 1 });
    if (!funds || !foreign) throw Error('Missing reviewed funds');
    const take = (i: number) => {
      const [notice] = exchange.pending(actor(i));
      if (!notice) throw Error('Missing notice');
      return notice;
    };
    const read = async (
      index: number,
      i: number,
      value: number,
      notice?: ReturnType<typeof take>,
      cross = false,
    ) => {
      const { tree, peerHost } = cross ? other : here;
      const ownerFunds = cross ? foreign : funds;
      const remaining = ownerFunds.remaining();
      expect(remaining).toBe((cross ? 1 : 8 - index) * perAttempt);
      const ticket = ownerFunds.starts[index];
      if (!ticket || !tree.admit()) throw Error('Missing seat');
      try {
        return await runReviewPeer({
          actor: actor(i),
          exchange,
          project: 'local',
          host: peerHost,
          model,
          price: priceModel(model),
          ticket,
          perAttempt,
          signal: new AbortController().signal,
          role: notice ? { kind: 'addressed', notice } : { kind: 'blind' },
          row: { member: 'member0', version: 'v2', unit: 'ms', section: 'a', baseline: 7, value },
          check: 'p' + i,
          current: () => true,
          uncertain: () => {
            throw Error('Unexpected uncertainty');
          },
        });
      } finally {
        ticket.release();
        tree.release();
        expect(ownerFunds.remaining()).toBe(remaining - perAttempt);
      }
    };
    const ledger = () => here.store.loadSessionCostBreakdown(here.root.sessionId);
    try {
      expect(exchange.publish(actor(0), fact(1))).toEqual({ admitted: 2, blocked: 0 });
      const blind = await read(0, 3, 4);
      expect(blind?.current()).toBe(true);
      const first = take(1);
      const late = take(2);
      expect(await read(0, 1, 7, first, true)).toBeUndefined();
      expect(control).toHaveLength(0);
      expect(other.store.loadSessionCostBreakdown(other.root.sessionId)).toMatchObject({
        totalCostMicrocents: 0,
        coverage: { pendingInvocations: 0, unknownCalls: 0 },
      });
      const before = await read(1, 1, 7, first);
      expect(before?.current()).toBe(true);
      expect(await read(2, 1, 7, first)).toBeUndefined();
      const ask = { source: 'member0', version: 'v2', kind: 'challenge', report: 1 };
      for (let n = 1; n <= 8; n++) expect(exchange.ask(actor(1), ask)).toBe(n);
      expect(exchange.ask(actor(1), ask)).toBeUndefined();
      expect(exchange.pending(actor(0))).toHaveLength(8);
      expect(exchange.pending(actor(3))).toHaveLength(0);
      const challenge = take(0);
      const old = ledger();
      let stale: readonly string[] | undefined;
      let correctionAt = 0;
      let invalidationMs = 0;
      let admitted = 0;
      onLookup = () => {
        onLookup = undefined;
        correctionAt = performance.now();
        observed = 4;
        admitted = exchange.publish(actor(0), fact(2))?.admitted ?? 0;
        stale = exchange.inspect(operator)?.stale;
        invalidationMs = performance.now() - correctionAt;
      };
      const racing = await read(3, 2, 7, late);
      expect(racing?.sent).not.toBe(true);
      expect(admitted).toBe(2);
      expect(stale).toEqual(['p1']);
      expect(before?.current()).toBe(false);
      expect(blind?.current()).toBe(true);
      expect(exchange.send(actor(0), challenge)).toBeUndefined();
      expect(exchange.pending(actor(0))).toHaveLength(0);
      expect(exchange.publish(actor(0), fact(1))).toBeUndefined();
      expect(exchange.publish(actor(0), fact(2))).toBeUndefined();
      expect(await read(4, 2, 7, late)).toBeUndefined();
      expect(exchange.inspect(operator)).toMatchObject({
        pending: 2,
        receipts: 12,
        exposures: 1,
        unanswered: [1, 2, 3, 4, 5, 6, 7, 8],
      });
      expect(requests).toHaveLength(2);
      const repairBase = ledger();
      expect(repairBase.rows).toEqual(old.rows);
      const start = performance.now();
      const corrected = await read(5, 1, 4, take(1));
      const repairMs = performance.now() - start;
      const repair = ledger();
      expect(repair.rows).toMatchObject([{ callCount: 3, inputTokens: 30, outputTokens: 15 }]);
      expect(repair.totalCostMicrocents - repairBase.totalCostMicrocents).toBe(3500);
      expect(corrected?.current()).toBe(true);
      expect(before?.current()).toBe(false);
      expect(exchange.inspect(operator)?.stale).toEqual([]);
      const second = take(2);
      time = plan.expires - 1;
      onLookup = () => {
        onLookup = undefined;
        if (boundary === 'at') time = plan.expires;
        if (boundary === 'disable') enabled = false;
      };
      const last = await read(6, 2, 4, second);
      expect(onLookup).toBeUndefined();
      expect(last?.sent).toBe(boundary === 'before');
      if (boundary === 'before') expect(last?.current()).toBe(true);
      expect(exchange.inspect(operator)).toMatchObject({ exposures: sends - 1, pending: 0 });
      expect(exchange.pending(actor(3))).toEqual([]);
      if (boundary === 'before') time = plan.expires;
      enabled = true;
      expect([blind, corrected, last].map((result) => result?.current())).toEqual([
        false,
        false,
        false,
      ]);
      expect(await read(7, 2, 4, second)).toBeUndefined();
      expect(exchange.inspect(operator)).toMatchObject({
        closed: true,
        stale: boundary === 'before' ? ['p1', 'p2'] : ['p1'],
      });
      expect(requests).toHaveLength(sends);
      for (const [i, request] of requests.entries()) {
        expect(request.system).toBe(comparisonProcedure);
        expect(request.tools ?? []).toEqual([]);
        expect(request.messages).toEqual([
          {
            role: 'user',
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  member: 'member0',
                  version: 'v2',
                  unit: 'ms',
                  expected: 7,
                  observed: i === 1 ? 7 : 4,
                }),
              },
            ],
          },
        ]);
      }
      expect(old.rows).toMatchObject([{ callCount: 2, inputTokens: 20, outputTokens: 10 }]);
      const final = ledger();
      expect(final).toMatchObject({
        totalCostMicrocents: 3500 * sends,
        rows: [{ callCount: sends, inputTokens: 10 * sends, outputTokens: 5 * sends }],
        coverage: { pendingInvocations: 0, unknownCalls: 0 },
      });
      expect(final.totalCostMicrocents - old.totalCostMicrocents).toBe(3500 * (sends - 2));
      expect(here.tree.active).toBe(0);
      expect(other.tree.active).toBe(0);
      expect(here.root.governor?.exposureMicrocents).toBe(final.totalCostMicrocents);
      expect(other.root.governor?.exposureMicrocents).toBe(0);
      expect(
        here.client.sqlite.prepare('SELECT count(*) AS n FROM session_messages').get(),
      ).toEqual({ n: 0 });
      funds.release();
      foreign.release();
      for (const chat of [here, other]) {
        const ordinary = async (text: string) => {
          chat.persister.beginUserTurn(text);
          await chat.root.session.sendMessage(text);
        };
        await ordinary('Ordinary follow-up');
        await ordinary('Public retained turn');
        expect((await chat.root.session.compact()).kind).toBe('compacted');
        await ordinary('Public after compaction');
      }
      expect(requests).toHaveLength(sends + 4);
      const visible = requests.slice(sends);
      const prompt = ({ system, messages }: LlmRequest) => ({ system, messages });
      expect(visible.map(prompt)).toEqual(control.map(prompt));
      expect(other.store.loadSessionCostBreakdown(other.root.sessionId)).toMatchObject({
        totalCostMicrocents: 14000,
        coverage: { pendingInvocations: 0, unknownCalls: 0 },
      });
      expect(JSON.stringify(visible[2]?.messages)).toContain('Ordinary follow-up');
      expect(JSON.stringify(visible[2]?.messages)).toContain('Ordinary response');
      expect(JSON.stringify(visible[3])).toContain('PUBLIC_COMPACTED_TEXT');
      expect(JSON.stringify(visible[3]?.messages)).toContain('Public retained turn');
      expect(JSON.stringify(visible[3]?.messages)).toContain('Public after compaction');
      expect(JSON.stringify(visible)).not.toMatch(/member0|local-evidence|4 different|7 equal/u);
      expect(ledger()).toMatchObject({
        totalCostMicrocents: final.totalCostMicrocents + 14000,
        coverage: { pendingInvocations: 0 },
      });
      if (process.env['RELAVIUM_COORDINATION_TIMINGS'] === '1')
        process.stdout.write(JSON.stringify({ boundary, invalidationMs, repairMs }) + '\n');
    } finally {
      funds.release();
      foreign.release();
      exchange.close();
    }
  },
);

it.each(['common', 'correction'] as const)(
  'compares all five peer choices after commitment · %s',
  async (workload) => {
    const row = peerCases[0];
    const trials = [];
    for (const variant of peerVariants) {
      const first = workload === 'common' ? row.actual : row.error;
      const revised =
        variant === 'fresh'
          ? row.actual
          : variant === 'private'
            ? first
            : workload === 'common'
              ? row.error
              : row.actual;
      const script = [first, revised].map((value) =>
        textTurn('member0 v2 ms ' + value + ' ' + (value === row.baseline ? 'equal' : 'different')),
      );
      const arm = await fixture(undefined, undefined, scriptedProvider(script));
      const trial = peerTrial(
        arm.peerHost,
        arm.tree,
        'claude-haiku-4-5',
        variant,
        row,
        workload,
        10_000_000,
      );
      trials.push({ trial, arm, variant });
    }
    try {
      for (const { trial } of trials)
        expect(await trial.seal()).toEqual({ correct: workload === 'common', cost: 3500 });
      for (const { trial, arm, variant } of trials) {
        const result = await trial.revise();
        const addressed = variant === 'owner' || variant === 'challenge';
        expect(result.correct).toBe(
          variant === 'fresh' || (addressed ? workload === 'correction' : workload === 'common'),
        );
        expect(result.unchanged).toBe(
          variant === 'disabled' ||
            variant === 'private' ||
            (variant === 'fresh' && workload === 'common'),
        );
        expect(result.staleMs === undefined).toBe(!addressed);
        expect(result.exposures).toBe(Number(addressed));
        const ledger = arm.store.loadSessionCostBreakdown(arm.root.sessionId);
        expect(ledger.totalCostMicrocents).toBe(variant === 'disabled' ? 3500 : 7000);
        expect(ledger.coverage).toEqual({
          pendingInvocations: 0,
          unknownCalls: 0,
          unverified: false,
        });
      }
    } finally {
      for (const { trial } of trials) trial.close();
    }
  },
);

it.each(['72 different', '71 different', 'missing'])(
  'refuses a settled peer answer with %s',
  async (answer) => {
    const arm = await fixture(
      undefined,
      undefined,
      scriptedProvider([textTurn('member0 v2 ms ' + answer)]),
    );
    const trial = peerTrial(
      arm.peerHost,
      arm.tree,
      'claude-haiku-4-5',
      'owner',
      peerCases[0],
      'common',
      10_000_000,
    );
    try {
      await expect(trial.seal()).rejects.toThrow('Unverified reading');
      expect(arm.store.loadSessionCostBreakdown(arm.root.sessionId)).toMatchObject({
        totalCostMicrocents: 3500,
        coverage: { pendingInvocations: 0, unknownCalls: 0, unverified: false },
      });
    } finally {
      trial.close();
    }
  },
);

it('blocks the first peer send on a dissenting second instrument', async () => {
  const arm = await fixture(undefined, undefined, scriptedProvider([]));
  const trial = peerTrial(
    arm.peerHost,
    arm.tree,
    'claude-haiku-4-5',
    'owner',
    peerCases[0],
    'common',
    10_000_000,
    true,
  );
  try {
    await expect(trial.seal()).rejects.toThrow('Unverified publication');
    expect(arm.store.loadSessionCostBreakdown(arm.root.sessionId).rows).toEqual([]);
    expect(arm.tree.active).toBe(0);
  } finally {
    trial.close();
  }
});

it('requires a new owner decision before acquiring the correction', async () => {
  const asks: number[] = [];
  const arm = await fixture(
    undefined,
    undefined,
    scriptedProvider([textTurn('member0 v2 ms 72 different')]),
  );
  const trial = peerTrial(
    arm.peerHost,
    arm.tree,
    'claude-haiku-4-5',
    'owner',
    peerCases[0],
    'correction',
    10_000_000,
    false,
    (notice) => {
      expect(notice).toEqual({ chat: arm.root.sessionId, report: asks.length + 1 });
      asks.push(notice.report);
      return Promise.resolve(notice.report === 1);
    },
  );
  try {
    await trial.seal();
    await expect(trial.revise()).rejects.toThrow('Owner withheld');
    expect(asks).toEqual([1, 2]);
    expect(arm.store.loadSessionCostBreakdown(arm.root.sessionId).totalCostMicrocents).toBe(3500);
  } finally {
    trial.close();
  }
});
