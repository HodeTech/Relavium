import { z } from 'zod';
/**
 * The first end-to-end child-session delivery (Phase 2.6.N): a settled read-only worker's bounded result
 * reaches the PARENT MODEL at a safe boundary, as host-delivered data with a transcript notice, without the
 * person typing anything. The child is a real `AgentSession` built by the delegated factory; its lifecycle
 * is also covered by `delegation/host.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  createClient,
  createEffectJournalPort,
  createEffectJournalStore,
  createSessionStore,
  createSessionUsageStore,
  runMigrations,
  type DbClient,
  type SessionStore,
} from '@relavium/db';
import { buildServerToolDefs } from '@relavium/mcp';
import { checkReviewLimit } from '@relavium/core';
import { priceModel, type LlmRequest, type StreamChunk } from '@relavium/llm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildOutbound, withSubmittedFileTouches } from '../render/tui/attachments.js';
import { AUTO_RISKS_VERSION } from '@relavium/shared';
import { createAutoAcceptance } from '../chat/auto-acceptance.js';
import { StartingModeAuthority, networkSelection } from '../chat/starting-mode.js';
import { createFsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { noInstructions } from '../instructions/options.js';
import { createSessionPersister } from '../chat/persister.js';
import { loadSessionActivity } from '../chat/session-activity.js';
import { createAskUserPort } from '../chat/ask-user-port.js';
import { ApprovalCache } from '../chat/chat-mode.js';
import { buildChatSession } from '../chat/session-host.js';
import { SessionWorkOwner } from '../chat/session-work-owner.js';
import { scriptedResolver, stop, textTurn } from '../chat/test-support.js';
import { resolveConfig } from '../config/resolve.js';
import { createDelegationPort } from '../delegation/port.js';
import { createDelegationSessionFactory } from '../delegation/session.js';
import { createCliInvocation } from '../process/invocation.js';
import { FATAL_TERMINATION_MS } from '../process/invocation-registry.js';
import { queueDraft, releaseQueuedDrafts } from '../render/tui/queue-host.js';
import { settleQueueTurn } from '../render/tui/type-ahead-queue.js';
import { createChatStore } from '../render/tui/chat-store.js';
import {
  FULLSCREEN_TRANSCRIPT_BOUND,
  INLINE_TRANSCRIPT_BOUND,
} from '../render/tui/session-view-model.js';
import { captureIo } from '../test-support.js';
import { projectFixture } from '../chat/adaptive-fixture.test-support.js';
import { restoreSessionTranscript } from '../chat/restored-transcript.js';
import { deliveryBaseline } from './coordination-delivery.test-support.js';
import { createChatLineHandler } from './chat.js';

let cwd: string;
let home: string;
let client: DbClient;
let store: SessionStore;
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  cwd = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-delivery-work-')));
  home = realpathSync(mkdtempSync(join(tmpdir(), 'relavium-delivery-home-')));
  for (const key of ['HOME', 'USERPROFILE']) {
    saved.set(key, process.env[key]);
    process.env[key] = home;
  }
  client = createClient(join(home, '.relavium', 'history.db'));
  runMigrations(client.db);
  store = createSessionStore(client.db);
});

afterEach(() => {
  vi.useRealTimers();
  client.sqlite.close();
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(cwd, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

function latch() {
  let resolve = (): void => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

async function openChat(
  providers: ReturnType<typeof scriptedResolver>,
  racing = false,
  withdrawn = false,
  launches?: {
    readonly namespace?: string;
    readonly childBuilder?: typeof buildChatSession;
    readonly questions?: boolean;
    readonly maxActive?: number;
    readonly adaptive?: boolean;
    readonly review?: import('../render/tui/native-prompt-channel.js').NativeChordPort['chord'];
    readonly workOwner?: SessionWorkOwner;
    readonly rootTools?: string[];
    readonly inline: boolean;
    readonly cap?: number;
    readonly spending?: number;
    readonly shortChat?: boolean;
    readonly compact?: 'off' | 'low';
    readonly children: ReturnType<typeof scriptedResolver>;
  },
  interactiveReports = false,
  modelCatalog?: import('./chat.js').ChatModelsPort,
) {
  const suffix = launches?.namespace ? '-' + launches.namespace : '';
  let childSequence = 0;
  const delegation = createDelegationPort();
  const questions = launches?.questions ? createAskUserPort() : undefined;
  let accepted: number | undefined = AUTO_RISKS_VERSION;
  const acceptance = createAutoAcceptance({ initial: accepted, read: () => accepted });
  const authority = new StartingModeAuthority(
    true,
    { mode: 'auto', source: 'global', globalMode: 'auto', hintShown: true },
    acceptance,
  );
  const built = await buildChatSession({
    ...(questions ? { askUser: questions.delegate } : {}),
    ...(interactiveReports ? { noticeSurface: 'tui' as const } : {}),
    ...(withdrawn ? { startingMode: authority.explicit('auto') } : {}),
    operatorHomeDir: home,
    ...(racing
      ? { undoConfig: resolveConfig({}).undo, fsPolicy: createFsPathPolicy({ workspaceDir: cwd }) }
      : {}),
    requestContext: launches?.adaptive ? 'chat' : 'none',
    instructions: noInstructions,
    chat: {
      ...resolveConfig({}).chat,
      ...(launches?.shortChat ? { maxTurns: 1, maxToolTurns: 1 } : {}),
      ...(launches?.spending === undefined ? {} : { maxCostMicrocents: launches.spending }),
      defaultProvider: 'openai',
      defaultModel: 'gpt-6.1-terra',
      reasoningEffort: launches?.compact ?? 'max',
    },
    outputStoreFactory: () => Promise.resolve(undefined),
    agentRef: undefined,
    ...(launches?.rootTools
      ? {
          agent: {
            id: 'explainer',
            name: 'Explainer',
            provider: 'openai',
            model: 'gpt-6.1-terra',
            tools: launches.rootTools,
            system_prompt: 'Answer questions.',
          },
        }
      : {}),
    cwd,
    projectConfigDir: undefined,
    providers,
    now: Date.now,
    uuid: () => 'sess-delivery' + suffix,
    delegation: delegation.delegates,
  });
  const chat = createChatStore(
    false,
    undefined,
    launches?.inline === false ? FULLSCREEN_TRANSCRIPT_BOUND : INLINE_TRANSCRIPT_BOUND,
  );
  questions?.bind(chat);
  let row = 0;
  const persister = createSessionPersister({
    usageStore: createSessionUsageStore(client.db),
    mode: 'fresh',
    attachUsageWriter: built.attachUsageWriter,
    governor: built.governor,
    attachDurabilityProbe: built.attachDurabilityProbe,
    attachEffectTurnAllocator: built.attachEffectTurnAllocator,
    store,
    handle: built.handle,
    sessionId: built.sessionId,
    agent: built.agent,
    context: built.context,
    now: Date.now,
    uuid: () => `row-delivery-${String((row += 1))}${suffix}`,
  });
  const { createNativePromptChannel } = await import('../render/tui/native-prompt-channel.js');
  const { io } = captureIo();
  const policies = vi.spyOn(built.session, 'setTurnPolicy');
  const handler = createChatLineHandler(
    {
      built: launches?.workOwner ? { ...built, workOwner: launches.workOwner } : built,
      ...(modelCatalog ? { modelCatalog } : {}),
      ...(withdrawn ? { autoAcceptance: acceptance } : {}),
      opened: { store, db: client.db, close: () => undefined },
      store: chat,
      persister,
      doctorProbes: { keychain: () => undefined, config: () => undefined, toolHost: {} },
      delegation: {
        port: delegation,
        ...(launches?.maxActive === undefined ? {} : { maxActive: launches.maxActive }),
        buildSession: createDelegationSessionFactory({
          parentUsage: built.delegatedUsage,
          buildSession: launches?.childBuilder ?? buildChatSession,
          cwd,
          projectConfigDir: undefined,
          homeDir: home,
          providers: launches?.children ?? providers,
          chat: {
            ...resolveConfig({}).chat,
            ...(launches?.shortChat ? { maxTurns: 1, maxToolTurns: 1 } : {}),
            ...(launches?.compact ? { autoCompact: true, compactThreshold: 0.001 } : {}),
          },
          now: Date.now,
          uuid: () => 'child-delivery-' + String(++childSequence) + suffix,
        }),
        projectConfigDir: launches ? join(cwd, '.relavium') : undefined,
        homeDir: home,
        providers,
        parentMaxCostMicrocents: launches?.spending,
        ...(launches?.cap === undefined ? {} : { childMaxTotalTokens: launches.cap }),
      },
    },
    {
      io: { ...io, stdoutIsTty: true, stdinIsTty: true },
      global: { cwd, json: false, color: false, configPath: undefined, verbosity: 'normal' },
      ...(modelCatalog ? { notesFlow: createNativePromptChannel().flow } : {}),
      ...(launches?.review
        ? {
            notesFlow: {
              ...createNativePromptChannel().flow,
              chord: launches.review,
              select: async (input) => {
                await launches.review?.({
                  message: input.message,
                  details: input.details ?? [],
                  allow: 'next',
                  deny: 'cancel',
                });
                return 'next';
              },
            },
          }
        : {}),
      surface: launches?.inline === true ? 'standalone-chat' : 'home-chat',
    },
  );
  const unsubscribe = built.handle.subscribe((event) => chat.apply(event));
  return {
    delegation,
    chat,
    built,
    persister,
    policies,
    handler,
    savedAnswers: () =>
      store
        .loadMessages(built.sessionId)
        .filter((row) => row.role === 'assistant')
        .flatMap((row) => row.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))),
    savedWorkerIds: () => loadSessionActivity(client.db, built.sessionId).workers.map((w) => w.id),
    withdraw: () => {
      accepted = undefined;
    },
    close: async () => {
      unsubscribe();
      await handler.closeDelegations();
      persister.close();
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    },
  };
}

it.each(
  [true, false].flatMap((inline) => [899_999_999, 900_000_000].map((spent) => ({ inline, spent }))),
)(
  'counts durable nested spend of $spent at root launch before repaint · inline $inline',
  async ({ inline, spent }) => {
    const sent = vi.fn();
    const { delegation, built, persister, close } = await openChat(
      scriptedResolver([], 'openai'),
      false,
      false,
      {
        inline,
        spending: 1_000_000_000,
        children: scriptedResolver([textTurn('ok')], 'openai', sent),
      },
    );
    try {
      persister.start();
      built.session.start();
      const usage = built.delegatedUsage;
      const lead = usage?.bindChild?.({ workerId: 'work-lead', childRunId: 'lead' });
      if (!lead || !usage) throw Error('Missing lead owner');
      const nested = usage.bindChild?.({
        workerId: 'work-reader',
        childRunId: 'reader',
        parent: lead,
      });
      if (!nested) throw Error('Missing nested owner');
      const draft = { model: built.agent.model, nodeId: 'worker', round: 0, chainAttempt: 1 };
      for (const [owner, costMicrocents] of [
        [lead, 450_000_000],
        [nested, spent - 450_000_000],
      ] as const) {
        const invocation = await usage.begin(draft, { owner, assignment: 1 });
        await usage.record({
          nodeId: draft.nodeId,
          model: draft.model,
          invocation,
          attemptNumber: 1,
          inputTokens: 10,
          outputTokens: 5,
          costMicrocents,
          priced: true,
        });
      }
      expect(store.loadSessionCostBreakdown(built.sessionId).totalCostMicrocents).toBe(spent);
      expect(built.governor?.realizedCostMicrocents).toBe(spent);
      const launch = await delegation.delegates.delegateTask({ name: 'reader', task: 'inspect' });
      if (spent === 900_000_000) {
        expect(launch).toMatchObject({
          status: 'refused',
          reason: 'The chat budget is nearly spent; delegated work cannot start now.',
        });
        expect(sent).not.toHaveBeenCalled();
      } else expect(launch.status).toBe('accepted');
    } finally {
      await close();
    }
  },
);

describe('delegated result delivery into the parent chat', () => {
  it('leaves a standalone dependency wait without suppressing delivery', async () => {
    const children = scriptedResolver([textTurn('Settled after leaving')], 'openai');
    const worker = children.resolveProvider('openai');
    if (!worker) throw new Error('missing child transport');
    const release = latch();
    const send = worker.stream.bind(worker);
    const sent = vi.spyOn(worker, 'stream').mockImplementation((...args) => {
      const chunks = send(...args);
      return (async function* () {
        await release.promise;
        yield* chunks;
      })();
    });
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver([textTurn('Received')], 'openai', (request) =>
      requests.push(request),
    );
    const { delegation, built, persister, handler, close } = await openChat(
      providers,
      false,
      true,
      { inline: true, children },
      true,
    );
    try {
      persister.start();
      built.session.start();
      const launch = await delegation.delegates.delegateTask({
        name: 'Source',
        task: 'Summarize',
        tools: [],
      });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
      const id = launch.worker.id;
      const owner = handler.reports?.activity?.delegations?.operator;
      const wait = owner?.wait;
      if (!wait || !owner) throw new Error('missing standalone controls');
      expect(wait.start([{ id, revision: 1 }])).toBe(true);
      const current = wait.current();
      if (!current) throw new Error('missing wait');
      expect(wait.leave(current.token)).toBe(true);
      expect(owner.worker(id)?.status).toBe('running');
      release.resolve();
      await vi.waitFor(() => expect(owner.delivery?.(id, 1)).toContain('frame saved'), {
        timeout: 3000,
      });
      expect(requests).toHaveLength(1);
      expect(JSON.stringify(requests[0]?.messages.at(-1))).toContain('Settled after leaving');
      expect(sent).toHaveBeenCalledTimes(1);
      expect(wait.current()).toBeUndefined();
    } finally {
      release.resolve();
      await close();
    }
  });

  it.each(['chat', 'home'] as const)(
    'retains a failed tree close until the finite exit deadline (%s)',
    async (surface) => {
      const exit = vi.fn();
      const invocation = createCliInvocation({ exit, setExitCode: vi.fn() });
      const cleanup = vi.fn(() => Promise.resolve());
      const workOwner = new SessionWorkOwner(invocation, surface, { cancel: vi.fn(), cleanup });
      const providers = scriptedResolver([], 'openai');
      const chat = await openChat(providers, false, false, {
        workOwner,
        inline: surface === 'chat',
        children: providers,
      });
      const host = chat.handler.delegationHost;
      if (!host) throw new Error('Missing delegation host');
      const close = host.close.bind(host);
      const failure = new Error('private worker cleanup');
      vi.spyOn(host, 'close').mockImplementationOnce(async () => {
        await close();
        throw failure;
      });
      vi.useFakeTimers();
      await chat.close();
      expect(workOwner.hasCleanupUncertainty).toBe(true);
      expect(workOwner.firstFailure?.cause).toBe(failure);
      await vi.advanceTimersByTimeAsync(FATAL_TERMINATION_MS);
      expect(cleanup).toHaveBeenCalledOnce();
      expect(invocation.registry.activeOwners).toBe(1);
      expect(exit).toHaveBeenCalledExactlyOnceWith(9);
    },
  );

  it.each([
    'delivered',
    'uncertain',
    'paused',
    'consumed',
    'withdrawn',
    'read-in-flight',
    'interrupted-read',
  ] as const)('delivers a worker result at most once (%s)', async (scenario) => {
    const uncertain = scenario === 'uncertain';
    const reading = scenario === 'read-in-flight' || scenario === 'interrupted-read';
    const racing = scenario === 'paused' || scenario === 'consumed';
    const requests: LlmRequest[] = [];
    const workerCalls = ['a*', 'b*', 'c*'].map((glob, index): StreamChunk[] => {
      const id = `list-${String(index)}`;
      return [
        { type: 'tool_call_start', id, name: 'list_directory' },
        { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify({ path: cwd, glob }) },
        { type: 'tool_call_end', id },
        stop('tool_use'),
      ];
    });
    const providers = scriptedResolver(
      [
        ...workerCalls,
        textTurn('the worker checked three directories'),
        ...(scenario === 'consumed' || reading
          ? [
              [
                { type: 'tool_call_start', id: 'inspect', name: 'delegation_status' },
                { type: 'tool_call_delta', id: 'inspect', argsJsonDelta: '{}' },
                { type: 'tool_call_end', id: 'inspect' },
                stop('tool_use'),
              ] satisfies StreamChunk[],
            ]
          : []),
        ...(racing ? [textTurn('Next user turn.')] : []),
        scenario === 'interrupted-read'
          ? [
              { type: 'text_delta', text: 'Partial synthesis' },
              {
                type: 'stop',
                stopReason: 'length',
                usage: { kind: 'complete', usage: { inputTokens: 3, outputTokens: 2 } },
              },
            ]
          : textTurn('Synthesized from the worker.'),
      ],
      'openai',
      (request) => requests.push(request),
    );
    const { delegation, chat, built, persister, policies, handler, withdraw, close } =
      await openChat(providers, racing, scenario === 'withdrawn');
    try {
      persister.start();
      built.session.start();
      await handler.processLine('/effort off');
      const original = built.session.sendMessage.bind(built.session);
      const send = vi.spyOn(built.session, 'sendMessage');
      let guarded = false;
      if (scenario === 'withdrawn') {
        expect(chat.getSnapshot().mode).toBe('auto');
        const begin = persister.beginUserTurn.bind(persister);
        vi.spyOn(persister, 'beginUserTurn').mockImplementation((...args) => {
          withdraw();
          return begin(...args);
        });
        send.mockImplementationOnce((...args) => {
          const policy = policies.mock.calls.at(-1)?.[0];
          guarded =
            policy?.hostLabel === 'ask' && !!policy.confirm && !networkSelection(policy.confirm);
          return original(...args);
        });
      }
      if (uncertain)
        send.mockImplementation(() => {
          built.emitSessionEvent({
            type: 'session:turn_completed',
            stopReason: 'error',
            deliveryUncertain: true,
            tokensUsed: { input: 0, output: 0 },
            error: { code: 'provider_unavailable', message: 'unverified', retryable: false },
          });
          return Promise.resolve();
        });
      const waiting = latch();
      const release = latch();
      if (racing) {
        if (built.undo === undefined) throw new Error('expected undo journal');
        vi.spyOn(built.undo.journal, 'openExisting').mockImplementationOnce(() => {
          waiting.resolve();
          return release.promise;
        });
      }
      if (racing || uncertain) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const first = racing ? handler.processLine('first') : undefined;
      if (racing) await waiting.promise;
      const launch = await delegation.delegates.delegateTask({
        name: 'Directory checker',
        task: 'List the workspace with three different glob filters',
        tools: ['list_directory'],
      });
      expect(launch.status).toBe('accepted');
      if (launch.status !== 'accepted') return;

      const deliveryState = () => {
        const recorded = loadSessionActivity(client.db, built.sessionId).workerEvidence?.get(
          launch.worker.id,
        )?.delivery;
        expect(handler.delegationHost?.operator.delivery?.(launch.worker.id, 1)).toEqual(recorded);
        expect(handler.delegationHost?.operator.delivery?.(launch.worker.id, 2)).toBeUndefined();
        return recorded;
      };
      if (racing) {
        // Observe the operator list before the first parent tool round.
        await vi.waitFor(
          () => expect(handler.delegationHost?.list()[0]?.status).toBe('completed'),
          { timeout: 2000 },
        );
        // The delivery timer fires while the user holds the serial slot before sendMessage.
        await vi.advanceTimersByTimeAsync(150);
        expect(deliveryState()).toBe('Ready for main agent');
        if (scenario === 'consumed') {
          await delegation.delegates.delegationStatus([launch.worker.id], 0);
          expect(handler.delegationHost?.resultWasRead(launch.worker.id)).toBe(false);
        } else {
          send.mockImplementationOnce(() => {
            built.emitSessionEvent({
              type: 'session:turn_completed',
              stopReason: 'error',
              deliveryUncertain: true,
              tokensUsed: { input: 0, output: 0 },
              error: { code: 'provider_unavailable', message: 'unverified', retryable: false },
            });
            return Promise.resolve();
          });
        }
        release.resolve();
        await first;
        if (scenario === 'consumed') {
          expect(handler.delegationHost?.resultWasRead(launch.worker.id)).toBe(true);
          expect(deliveryState()).toBe('Returned to parent tool call');
          expect(JSON.stringify(store.loadMessages(built.sessionId))).not.toContain(
            'the worker checked three directories',
          );
          const returned = requests
            .at(-1)
            ?.messages.flatMap((message) => message.content)
            .filter((part) => part.type === 'tool_result');
          expect(JSON.stringify(returned)).toContain('the worker checked three directories');
        }
        expect(send).toHaveBeenCalledOnce();
        if (scenario === 'paused') {
          await handler.processLine('next');
          await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
          expect(send.mock.calls[2]?.[0]).toContain('[Delegated worker result');
        } else {
          await handler.processLine('next');
          expect(send.mock.calls.map(([text]) => text)).toEqual(['first', 'next']);
        }
        return;
      }
      if (uncertain) {
        await vi.waitFor(() => expect(send).toHaveBeenCalledOnce(), { timeout: 2000 });
        await vi.advanceTimersByTimeAsync(1100);
        expect(send).toHaveBeenCalledOnce();
        expect(requests).toHaveLength(4);
        expect(deliveryState()).toContain('Delivery unknown');
        const worker = handler.delegationHost?.list()[0];
        if (worker === undefined) throw new Error('missing worker');
        expect(JSON.stringify(handler.delegationHost?.result(worker.id))).toContain(
          'the worker checked three directories',
        );
        expect(
          chat
            .getSnapshot()
            .state.transcript.some(
              (entry) => entry.role === 'notice' && entry.text.includes('/activity'),
            ),
        ).toBe(true);
        return;
      }
      if (reading) {
        await vi.waitFor(() => expect(requests).toHaveLength(6), { timeout: 2_000 });
        expect(JSON.stringify(requests[4]?.messages)).toContain(
          'the worker checked three directories',
        );
        expect(JSON.stringify(requests[5]?.messages)).toContain('inspect');
        expect(deliveryState()).toBe(
          scenario === 'interrupted-read'
            ? 'Sent to main agent · turn response interrupted · frame saved · result read by parent tool'
            : 'Sent to main agent · turn response finished · frame saved · result read by parent tool',
        );
        return;
      }
      await vi.waitFor(() => expect(requests).toHaveLength(5), { timeout: 2_000 });
      // The host must deliver the one settled result exactly once: the 80 ms delivery timer has fired by now.
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(requests).toHaveLength(5);
      expect(deliveryState()).toBe('Sent to main agent · turn response finished · frame saved');
      const saved = store.loadMessages(built.sessionId);
      const input = saved.find((row) => row.role === 'user')?.content[0];
      expect(input).toMatchObject({
        type: 'session_evidence',
        purpose: 'automatic',
        frames: [{ source: 'worker-result', revision: 1, clipped: false }],
      });
      expect(JSON.stringify(input)).toContain('the worker checked three directories');
      expect(JSON.stringify(saved)).not.toContain(launch.worker.id);
      expect(saved.at(-1)?.content[0]).toMatchObject({
        type: 'session_derivative',
        purpose: 'answer',
      });
      if (scenario === 'withdrawn') {
        expect(guarded).toBe(true);
        expect(chat.getSnapshot().mode).toBe('ask');
        expect(networkSelection(policies.mock.calls.at(-1)?.[0]?.confirm)?.mode).toBe('ask');
      }
      expect(requests.map((request) => request.reasoningEffort)).toEqual([
        'off',
        'off',
        'off',
        'off',
        'off',
      ]);
      const toolResults = requests[3]?.messages
        .flatMap(({ content }) => content)
        .filter((part) => part.type === 'tool_result');
      expect(toolResults?.map((part) => part.toolCallId)).toEqual(['list-0', 'list-1', 'list-2']);
      expect(toolResults?.some((part) => part.isError === true)).toBe(false);
      const text = requests[4]?.messages
        .flatMap(({ content }) => content)
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n');
      expect(text).toContain('[Delegated worker result');
      expect(text).toContain('the worker checked three directories');
      expect(text).toContain('List the workspace with three different glob filters');
      await vi.waitFor(
        () =>
          expect(
            chat
              .getSnapshot()
              .state.transcript.some(
                (entry) =>
                  entry.role === 'assistant' && entry.text.includes('Synthesized from the worker.'),
              ),
          ).toBe(true),
        { timeout: 2_000 },
      );
      const delivery = chat
        .getSnapshot()
        .state.transcript.filter(
          (entry) =>
            entry.role === 'notice' &&
            (entry.text.includes('Worker result:') ||
              entry.text.includes('delivering to the main agent')),
        );
      expect(delivery.map((entry) => entry.text)).toEqual(['Worker result: 1']);
      expect(
        chat
          .getSnapshot()
          .state.transcript.some(
            (entry) => entry.role === 'user' && entry.text.includes('[Delegated worker result'),
          ),
      ).toBe(false);
    } finally {
      await close();
    }
  });
});

function workerToolRound(...calls: [string, string, unknown][]): StreamChunk[] {
  const chunks: StreamChunk[] = [];
  for (const [id, name, args] of calls) {
    chunks.push(
      { type: 'tool_call_start', id, name },
      { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
      { type: 'tool_call_end', id },
    );
  }
  return [...chunks, stop('tool_use')];
}

it.each([true, false])(
  'rechecks automatic return authority after the first parent request (inline %s)',
  async (inline) => {
    const real = Date.now;
    let delay = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + delay);
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [workerToolRound(['roster', 'list_agents', {}]), textTurn('unexpected second send')],
      'openai',
      (request) => {
        requests.push(request);
        delay = 300001;
      },
    );
    const { built, persister, handler, delegation, close } = await openChat(
      providers,
      false,
      true,
      { inline, children: scriptedResolver([textTurn('EXACT_REPORT_MARKER')], 'openai') },
    );
    const ended = latch();
    const detach = built.handle.subscribe((event) => {
      if (event.type === 'session:turn_completed') ended.resolve();
    });
    try {
      persister.start();
      built.session.start();
      const launch = await delegation.delegates.delegateTask({
        name: 'Lookup',
        task: 'Read current files.',
        tools: [],
      });
      if (launch.status !== 'accepted') throw new Error('Missing assignment');
      await ended.promise;
      expect(JSON.stringify(requests[0]?.messages)).toContain('EXACT_REPORT_MARKER');
      expect(JSON.stringify(requests.slice(1).map((req) => req.messages))).not.toContain(
        'EXACT_REPORT_MARKER',
      );
      expect(handler.delegationHost?.result(launch.worker.id)).toMatchObject({
        result: 'EXACT_REPORT_MARKER',
      });
    } finally {
      detach();
      clock.mockRestore();
      await close();
    }
  },
);

it.each([
  'exact',
  'none',
  'twice',
  'later',
  'missing',
  'unterminated',
  'length',
  'partial list length',
  'partial list blank',
  'partial list',
  'partial search',
  'duplicate',
  'missing end',
  'duplicate end',
  'late delta',
  'invalid json',
  'extra final',
  'filtered',
])('checks a real isolated single read · %s', async (mode) => {
  const partialList = mode.startsWith('partial list');
  const tool = partialList
    ? 'list_directory'
    : mode === 'partial search'
      ? 'search_files'
      : 'read_file';
  if (partialList) {
    for (let n = 0; n < 201; n++) writeFileSync(join(cwd, 't' + n), 'file');
  }
  const read = (id: string): [string, string, unknown] => [
    id,
    tool,
    mode === 'partial search'
      ? { path: '.', pattern: 'original' }
      : { path: partialList ? '.' : mode === 'missing' ? 'missing.txt' : 'one.txt' },
  ];
  writeFileSync(
    join(cwd, 'one.txt'),
    mode === 'partial search' ? 'original' + 'x'.repeat(8192) : 'original',
  );
  const calls: LlmRequest[] = [];
  const provider = scriptedResolver(
    [
      workerToolRound([
        'launch',
        'delegate_task',
        {
          name: 'Inspector',
          task: 'Read one.txt exactly once',
          tools: [tool],
          single_read: true,
        },
      ]),
      textTurn('requested'),
      textTurn('received'),
    ],
    'openai',
  );
  const rounds: StreamChunk[][] = [];
  if (mode === 'twice') rounds.push(workerToolRound(read('a'), read('b')));
  else if (mode !== 'none') rounds.push(workerToolRound(read('a')));
  if (mode === 'later') rounds.push(workerToolRound(read('b')));
  const reply: StreamChunk[] = [
    {
      type: 'text_delta',
      text: mode === 'filtered' ? 'work-00000000-0000-0000-0000-000000000000' : 'received original',
    },
  ];
  if (mode === 'partial list blank') reply.length = 0;
  if (mode === 'duplicate')
    rounds[0]?.splice(1, 0, { type: 'tool_call_start', id: 'a', name: tool });
  if (mode === 'missing end') rounds[0]?.splice(2, 1);
  if (mode === 'duplicate end') rounds[0]?.splice(3, 0, { type: 'tool_call_end', id: 'a' });
  if (mode === 'late delta')
    rounds[0]?.splice(3, 0, { type: 'tool_call_delta', id: 'a', argsJsonDelta: ' ' });
  if (mode === 'invalid json')
    rounds[0]?.splice(1, 1, { type: 'tool_call_delta', id: 'a', argsJsonDelta: '{' });
  if (mode === 'extra final') reply.push(...workerToolRound(read('b')).slice(0, -1));
  if (mode !== 'unterminated')
    reply.push({
      type: 'stop',
      stopReason: mode === 'length' || mode === 'partial list length' ? 'length' : 'stop',
      usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
      requestEvidence: { effort: 'omitted', outputTokens: 333 },
    });
  rounds.push(reply);
  const { built, handler, persister, close } = await openChat(provider, false, true, {
    inline: true,
    children: scriptedResolver(rounds, 'openai', (request) => calls.push(request)),
  });
  try {
    persister.start();
    built.session.start();
    await handler.processLine('Create one worker to read one.txt exactly once.');
    const host = handler.delegationHost;
    await vi.waitFor(
      () => expect(host?.list()[0]?.status).toBe(mode === 'exact' ? 'completed' : 'failed'),
      { timeout: 3000 },
    );
    const worker = host?.list()[0];
    if (!worker || !host) throw Error('Missing worker');
    expect(worker.grant).toMatchObject({ granted: [tool], relay: false, remainingDepth: 0 });
    expect(calls[0]?.tools?.map((t) => t.name)).toEqual([tool]);
    const [status] = await host.status([worker.id], 0);
    if (status?.status !== 'ok') throw Error('Missing worker status');
    if (['duplicate', 'missing end', 'duplicate end', 'late delta', 'invalid json'].includes(mode))
      expect(calls).toHaveLength(1);
    if (mode === 'extra final') expect(calls).toHaveLength(2);
    if (mode === 'partial search')
      expect(
        z
          .object({
            result: z.object({
              matches: z.tuple([
                z.object({
                  content: z.string().includes('original'),
                  omittedBytes: z.number().positive(),
                }),
              ]),
            }),
          })
          .safeParse(toolOutput(calls[1], 'a')).success,
      ).toBe(true);
    if (partialList) {
      expect(worker.error).toContain('Directory listing cut short');
      expect(status.worker.error).toBe(worker.error);
      expect(toolOutput(calls[1], 'a')).toMatchObject({ result: { truncated: true } });
      if (mode === 'partial list length') expect(worker.error).toContain('output limit');
      if (mode === 'partial list blank') expect(worker.error).toContain('without a final reply');
    }
    if (mode === 'exact') {
      const attempts = host.operator.attempts?.(worker.id);
      expect(attempts).toHaveLength(2);
      expect(attempts?.[0]?.stopReason).toBe('tool_use');
      expect(attempts?.[1]).toMatchObject({
        stopReason: 'stop',
        controls: { effort: 'omitted', outputTokens: 333 },
      });
      expect(attempts?.[1]?.maxTokens).toBe(calls[1]?.maxTokens);
    }
    if (mode === 'exact') expect(status?.result).toContain('received original');
    else expect(status?.result).toBeUndefined();
    expect((await host.save(worker.id, 'project')).status).toBe('refused');
  } finally {
    await close();
  }
});

it.each([true, false])(
  'an empty status read allows the first worker in the same turn (inline %s)',
  async (inline) => {
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [
        workerToolRound(['inspect', 'delegation_status', {}]),
        workerToolRound([
          'first',
          'delegate_task',
          { name: 'Read', task: 'Compare articles.', tools: [] },
        ]),
        textTurn('started'),
        textTurn('received'),
      ],
      'openai',
      (request) => requests.push(request),
    );
    const { built, handler, persister, close } = await openChat(providers, false, true, {
      inline,
      children: scriptedResolver([textTurn('observation')], 'openai'),
    });
    try {
      persister.start();
      built.session.start();
      await handler.processLine('check current workers and start one');
      const tools = requests[2]?.messages
        .flatMap(({ content }) => content)
        .filter((part) => part.type === 'tool_result');
      expect(tools?.find((part) => part.toolCallId === 'inspect')).toMatchObject({ result: [] });
      expect(tools?.find((part) => part.toolCallId === 'first')?.isError).not.toBe(true);
      expect(handler.delegationHost?.list()).toHaveLength(1);
    } finally {
      await close();
    }
  },
);

it.each(['delegation_status', 'delegation_control'])(
  '%s keeps the parent working but cannot authorize onward delegation',
  async (read) => {
    const requests: LlmRequest[] = [];
    const turns: StreamChunk[][] = [];
    const providers = scriptedResolver(turns, 'openai', (request) => requests.push(request));
    const { delegation, chat, built, handler, persister, close } = await openChat(
      providers,
      true,
      true,
      {
        inline: true,
        children: scriptedResolver(
          [textTurn('worker observation'), textTurn('unexpected recipient')],
          'openai',
        ),
      },
    );
    const waiting = latch();
    const release = latch();
    try {
      persister.start();
      built.session.start();
      if (!built.undo) throw new Error('missing journal');
      vi.spyOn(built.undo.journal, 'openExisting').mockImplementationOnce(() => {
        waiting.resolve();
        return release.promise;
      });
      const first = handler.processLine('first');
      await waiting.promise;
      const launch = await delegation.delegates.delegateTask({
        name: 'Read',
        task: 'Read',
        tools: [],
      });
      if (launch.status !== 'accepted') throw new Error('missing child');
      const id = launch.worker.id;
      await vi.waitFor(() => expect(handler.delegationHost?.list()[0]?.status).toBe('completed'));
      const onward = { name: 'Other', task: 'worker observation', tools: [] };
      turns.push(
        workerToolRound([
          'inspect',
          read,
          read === 'delegation_status' ? {} : { id, action: 'stop' },
        ]),
        workerToolRound(
          ['forward', 'delegate_task', onward],
          ['read', 'list_directory', { path: '.' }],
        ),
        textTurn('local answer'),
        workerToolRound(
          ['later', 'delegate_task', onward],
          ['read-later', 'list_directory', { path: '.' }],
        ),
        textTurn('ordinary answer'),
      );
      release.resolve();
      await first;
      await handler.processLine('second');
      expect(requests[1]?.messages).toEqual(expect.any(Array));
      expect(JSON.stringify(requests[1]?.messages)).toContain('worker observation');
      expect(handler.delegationHost?.list()).toHaveLength(1);
      for (const [index, callId, local] of [
        [2, 'forward', 'read'],
        [4, 'later', 'read-later'],
      ] as const) {
        const returned = requests[index]?.messages
          .flatMap(({ content }) => content)
          .filter((part) => part.type === 'tool_result');
        expect(returned?.find((part) => part.toolCallId === callId)?.isError).toBe(true);
        expect(returned?.find((part) => part.toolCallId === local)?.isError).toBeFalsy();
      }
      expect(chat.getSnapshot().mode).toBe('auto');
    } finally {
      release.resolve();
      await close();
    }
  },
);

function discovery(id: string, nested: boolean): StreamChunk[] {
  const args = nested
    ? { path: 'skills', glob: '**/SKILL.md', pattern: 'manifest' }
    : { path: 'skills', glob: 'SKILL.md' };
  return [
    { type: 'tool_call_start', id, name: nested ? 'search_files' : 'find_files' },
    { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
    { type: 'tool_call_end', id },
    stop('tool_use'),
  ];
}

function toolOutput(request: LlmRequest | undefined, id: string) {
  return request?.messages
    .flatMap(({ content }) => content)
    .find((part) => part.type === 'tool_result' && part.toolCallId === id);
}

it.each(['restricted', 'recheck', 'changed'] as const)(
  'keeps a reported absence separate from %s evidence',
  async (mode) => {
    writeFileSync(join(cwd, '.gitignore'), '/skills/ignored/\n');
    mkdirSync(join(cwd, 'skills'));
    writeFileSync(join(cwd, 'skills', 'README.md'), 'intro');
    for (const [folder, body] of [
      ['visible', 'manifest'],
      ['ignored', 'manifest'],
      ['large', 'm'.repeat(1024 * 1024 + 1)],
    ] as const) {
      const dir = join(cwd, 'skills', folder);
      mkdirSync(dir);
      writeFileSync(join(dir, 'SKILL.md'), body);
    }
    const claim = 'No skill manifest anywhere under skills.';
    const restricted = mode === 'restricted';
    // The false report is deliberately scripted. The parent fixture may
    // contradict it only when its own fresh tool result contains the match.
    const scripts = [discovery('first', false), textTurn(claim)];
    if (!restricted) scripts.push(discovery('targeted', true));
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(scripts, 'openai', (request) => {
      requests.push(request);
      if (requests.length === 3 && mode === 'changed') {
        rmSync(join(cwd, 'skills', 'visible', 'SKILL.md'));
      }
      if (requests.length === (restricted ? 3 : 4)) {
        const result = toolOutput(request, 'targeted');
        const observed = JSON.stringify(result ?? {}).includes('visible/SKILL.md');
        scripts.push(
          textTurn(
            'Worker reported no manifests. ' +
              (observed ? 'Observed a nested manifest. Scan partial.' : 'Absence unverified.'),
          ),
        );
      }
    });
    const { delegation, chat, built, persister, handler, close } = await openChat(providers);
    try {
      persister.start();
      built.session.start();
      await handler.processLine('/effort off');
      const launch = await delegation.delegates.delegateTask({
        name: 'Manifest check',
        task:
          'List SKILL.md at the top of skills.' + (restricted ? ' No more checks permitted.' : ''),
        tools: ['find_files'],
      });
      expect(launch.status).toBe('accepted');
      await vi.waitFor(
        () =>
          expect(
            chat
              .getSnapshot()
              .state.transcript.some(
                (entry) => entry.role === 'assistant' && entry.text.includes('Worker reported'),
              ),
          ).toBe(true),
        { timeout: 3000 },
      );
      const records = store.loadSessionCostBreakdown(built.sessionId).rows;
      expect(records.reduce((total, r) => total + r.inputTokens + r.outputTokens, 0)).toBe(
        (restricted ? 3 : 4) * 15,
      );
      expect(requests).toHaveLength(restricted ? 3 : 4);
      expect(requests.every((r) => r.reasoningEffort === 'off')).toBe(true);
      expect(requests.every((r) => r.model === requests[0]?.model)).toBe(true);
      expect(requests[0]?.tools?.map((t) => t.name)).toEqual(['find_files']);
      const bare = toolOutput(requests[1], 'first');
      expect(bare).toMatchObject({
        result: { files: [], stats: { incomplete: false, filesScanned: 0 } },
      });
      expect(JSON.stringify(bare)).toContain('No match at this level.');
      const delivered = requests[2];
      const wire = JSON.stringify(delivered?.messages);
      expect(wire).toContain('Delegated worker result');
      expect(wire).toContain(claim);
      expect(delivered?.system).toContain('Repeating one source is a recheck');
      expect(delivered?.system).toContain('Leave absence unresolved if checking is restricted');
      const target = toolOutput(requests[3], 'targeted');
      if (restricted) expect(target).toBeUndefined();
      else {
        expect(target).toMatchObject({
          result: { stats: { incomplete: true, matchingFiles: mode === 'changed' ? 0 : 1 } },
        });
        expect(JSON.stringify(target)).not.toContain('ignored/SKILL.md');
      }
      const transcript = chat.getSnapshot().state.transcript;
      expect(transcript.some((entry) => entry.role === 'user' && entry.text.includes(claim))).toBe(
        false,
      );
      expect(transcript.findLast((entry) => entry.role === 'assistant')?.text).toContain(
        mode === 'recheck' ? 'Observed a nested manifest. Scan partial.' : 'Absence unverified.',
      );
    } finally {
      await close();
    }
  },
);

it.each([false, true])(
  'keeps an early stop at ten launches with nine complete reads · inline %s',
  async (inline) => {
    mkdirSync(join(cwd, 'large'));
    mkdirSync(join(cwd, 'small'));
    for (let i = 0; i < 201; i++) writeFileSync(join(cwd, 'large', 'item-' + i), 'entry');
    writeFileSync(join(cwd, 'small', 'one.txt'), 'one');
    const requests: LlmRequest[] = [];
    const group = (start: number) =>
      Array.from({ length: 10 }, (_, offset): [string, string, unknown] => [
        'launch-' + (start + offset),
        'delegate_task',
        {
          name: 'reader-' + (start + offset),
          task: 'List the assigned directory once.',
          tools: ['list_directory'],
          single_read: true,
        },
      ]);
    const rounds = [
      workerToolRound(...group(0)),
      textTurn('Waiting for reports.'),
      workerToolRound(...group(10)),
      workerToolRound(['substitute', 'list_directory', { path: 'large' }]),
      workerToolRound(['observe', 'delegation_status', {}]),
      ...Array.from({ length: 11 }, () => textTurn('Reported.')),
    ];
    const parent = scriptedResolver(rounds, 'openai', (r) => requests.push(r), {
      parallelToolCalls: true,
    });
    let started = 0;
    const { built, handler, persister, close } = await openChat(parent, false, true, {
      inline,
      children: parent,
      maxActive: 20,
      childBuilder: async (options) => {
        const n = started++;
        return buildChatSession({
          ...options,
          providers: scriptedResolver(
            [
              workerToolRound([
                'dir-' + n,
                'list_directory',
                { path: n === 0 ? 'large' : 'small' },
              ]),
              textTurn('Done.'),
            ],
            'openai',
          ),
        });
      },
    });
    try {
      persister.start();
      built.session.start();
      await handler.processLine('Start 20 workers with one tool call each.');
      const host = handler.delegationHost;
      if (!host) throw Error('No host');
      await vi.waitFor(
        () => {
          expect(requests.length).toBeGreaterThanOrEqual(6);
          expect(host.list().filter((w) => w.status === 'completed')).toHaveLength(9);
          expect(
            host
              .list()
              .every((w) => ['sent', 'returned'].includes(host.delivery(w.id, 1)?.state ?? '')),
          ).toBe(true);
        },
        { timeout: 8000 },
      );
      expect(started).toBe(10);
      expect(new Set(host.list().map((w) => w.id)).size).toBe(10);
      expect(
        host
          .list()
          .filter((w) => w.status === 'failed')
          .map((w) => w.error),
      ).toEqual([expect.stringContaining('Directory listing cut short')]);
      for (const request of requests.slice(2))
        expect(request.tools?.map((t) => t.name)).toEqual(['delegation_status']);
      for (const [id] of group(10))
        expect(toolOutput(requests[3], id)).toMatchObject({ isError: true });
      expect(toolOutput(requests[4], 'substitute')).toMatchObject({ isError: true });
      const observation = toolOutput(requests[5], 'observe');
      expect(observation).toMatchObject({ type: 'tool_result' });
      expect(observation).not.toMatchObject({ isError: true });
      const rows = z
        .object({
          result: z.array(
            z.object({
              status: z.literal('ok'),
              worker: z.object({ id: z.string() }),
            }),
          ),
        })
        .parse(observation).result;
      expect(rows.map((row) => row.worker.id).sort()).toEqual(
        host
          .list()
          .map((w) => w.id)
          .sort(),
      );
      const before = requests.length;
      rounds.splice(
        before,
        rounds.length,
        workerToolRound(['manual', 'list_directory', { path: 'small' }]),
        workerToolRound(['read-again', 'delegation_status', {}]),
        workerToolRound([
          'forward',
          'delegate_task',
          { name: 'Extra', task: 'Forward reports', tools: [] },
        ]),
        textTurn('One file.'),
      );
      await handler.processLine('List the small directory yourself. Read the reports again.');
      expect(JSON.stringify(requests[before]?.messages)).toContain('Earlier single-read');
      expect(toolOutput(requests[before + 2], 'read-again')).not.toMatchObject({ isError: true });
      expect(toolOutput(requests[before + 3], 'forward')).toMatchObject({ isError: true });
      expect(JSON.stringify(toolOutput(requests[before + 3], 'forward'))).toContain(
        'No approval is waiting',
      );
      expect(requests[before]?.tools?.some((t) => t.name === 'list_directory')).toBe(true);
      expect(toolOutput(requests[before + 1], 'manual')).toMatchObject({
        result: { entries: [expect.objectContaining({ name: 'one.txt' })] },
      });
      expect(started).toBe(10);
    } finally {
      await close();
    }
  },
  20000,
);

it.each([
  { inline: false, wait: false, width: 10 },
  { inline: true, wait: false, width: 10 },
  { inline: true, wait: true, width: 10 },
  { inline: false, wait: true, width: 1 },
])(
  'returns twenty distinct single reads · inline $inline wait $wait width $width',
  async ({ inline, wait, width }) => {
    const reports = Array.from(
      { length: 20 },
      (_, i) => 'read-marker-' + String(i).padStart(2, '0') + '-end',
    );
    const roots: LlmRequest[] = [];
    const children: LlmRequest[] = [];
    const requests = reports.map((report, i): [string, string, unknown] => {
      const path = 'row-' + i + '.txt';
      writeFileSync(join(cwd, path), report);
      return [
        'direct-' + i,
        'delegate_task',
        {
          name: 'examiner-' + i,
          task: 'Read ' + path + ' and return the exact contents.',
          single_read: true,
          tools: ['read_file'],
        },
      ];
    });
    const launches = [];
    for (let start = 0; start < requests.length; start += width)
      launches.push(workerToolRound(...requests.slice(start, start + width)));
    const root = scriptedResolver(
      [
        ...launches,
        ...(wait ? [workerToolRound(['collect', 'delegation_status', { wait_ms: 5000 }])] : []),
        textTurn('Awaiting receipts.'),
        ...reports.map(() => textTurn('Recorded.')),
      ],
      'openai',
      (r) => roots.push(r),
      { parallelToolCalls: width > 1 },
    );
    let builtCount = 0;
    const { built, handler, persister, close } = await openChat(root, false, true, {
      inline,
      children: root,
      maxActive: 20,
      childBuilder: async (options) => {
        const n = builtCount++;
        const payload = reports[n];
        if (!payload) throw Error('unexpected extra worker');
        return buildChatSession({
          ...options,
          providers: scriptedResolver(
            [
              workerToolRound(['read-' + n, 'read_file', { path: 'row-' + n + '.txt' }]),
              textTurn(payload),
            ],
            'openai',
            (r) => children.push(r),
          ),
        });
      },
    });
    try {
      persister.start();
      built.session.start();
      await handler.processLine(
        '20 alt ajan oluştur. Her biri tek bir araç çağrısıyla kendi satırını okuyup sonucunu döndürsün.',
      );
      const host = handler.delegationHost;
      if (!host) throw Error('Missing host');
      const list = host.list();
      expect(new Set(list.map((row) => row.id)).size).toBe(20);
      await vi.waitFor(
        () => expect(host.list().filter((row) => row.status === 'completed')).toHaveLength(20),
        { timeout: 8000 },
      );
      await vi.waitFor(
        () => {
          const consumed = JSON.stringify(roots.at(-1)?.messages ?? []);
          expect(reports.filter((report) => consumed.includes(report))).toEqual(reports);
          for (const worker of list) {
            if (wait) expect(host.delivery(worker.id, 1)?.state).toBe('returned');
            else expect(host.operator.delivery?.(worker.id, 1)).toContain('frame saved');
          }
        },
        { timeout: 8000 },
      );
      const deliveries = await host.status(
        list.map((row) => row.id),
        0,
      );
      expect(
        deliveries.map((row) => (row.status === 'ok' ? row.result : undefined)).sort(),
      ).toEqual(reports);
      expect(children).toHaveLength(40);
      for (const [i, report] of reports.entries()) {
        expect(
          children.filter((r) => JSON.stringify(toolOutput(r, 'read-' + i) ?? '').includes(report)),
        ).toHaveLength(1);
      }
      expect(roots[0]?.tools?.find((t) => t.name === 'delegate_task')?.description).toContain(
        '16 tool calls',
      );
      const initial = roots[0];
      expect(initial?.system).toContain('NEXT tool round of the SAME user turn');
      expect(initial?.system).toContain('one call per reply on single-call routes');
      expect(initial?.system).toContain('Only when the user requests 20 additional workers');
      expect(initial?.system).toContain('delegation_status with bounded wait_ms');
      const description = (id: string) => initial?.tools?.find((t) => t.name === id)?.description;
      expect(description('delegate_task')).toContain('same user turn, before reading reports');
      expect(description('delegate_task')).toContain('Automatic returns cannot start new work');
      expect(description('invoke_agent')).toContain(
        'consecutive tool rounds in the same user turn',
      );
      expect(roots[1]?.tools?.some((t) => t.name === 'delegate_task')).toBe(true);
      const receipt = toolOutput(roots[1], 'direct-0');
      expect(receipt).toMatchObject({ result: { status: 'accepted' } });
      expect(JSON.stringify(receipt)).toContain('before reading reports or ending this turn');
      if (wait) {
        expect(roots).toHaveLength(launches.length + 2);
        const collected = z
          .object({
            result: z.array(z.object({ status: z.literal('ok'), result: z.string() })),
          })
          .parse(toolOutput(roots.at(-1), 'collect'));
        expect(collected.result.map((item) => item.result).sort()).toEqual(reports);
      } else {
        expect(JSON.stringify(roots[3]?.messages)).toContain('Count each worker ID once');
        expect(roots.length).toBeGreaterThanOrEqual(6);
        for (const request of roots.slice(3))
          expect(request.tools?.map((tool) => tool.name)).toEqual(['delegation_status']);
      }
    } finally {
      await close();
    }
  },
  15000,
);

it.each([false, true])(
  'retains discovery but dispatches no part of a wide reply · inline %s',
  async (inline) => {
    const sent: LlmRequest[] = [];
    const requests = Array.from({ length: 20 }, (_, i): [string, string, unknown] => [
      'rejected-' + i,
      'delegate_task',
      {
        name: 'Reader',
        task: 'Private rejected task ' + i,
        tools: ['read_file'],
        single_read: true,
      },
    ]);
    const provider = scriptedResolver(
      [workerToolRound(['prior', 'list_directory', { path: '.' }]), workerToolRound(...requests)],
      'openai',
      (r) => sent.push(r),
    );
    const { built, handler, persister, close } = await openChat(provider, false, true, {
      inline,
      children: provider,
      maxActive: 20,
    });
    try {
      persister.start();
      built.session.start();
      await handler.processLine(
        'benim için 20 subagent oluşturur musun? hepsi birer tool call yapıp sonucu geri dönsün',
      );
      expect(sent).toHaveLength(2);
      const discovery = toolOutput(sent[1], 'prior');
      expect(discovery).toMatchObject({ type: 'tool_result', toolCallId: 'prior' });
      expect(discovery).not.toMatchObject({ isError: true });
      expect(handler.delegationHost?.list()).toHaveLength(0);
      const messages = store.loadMessages(built.sessionId);
      expect(messages.at(-1)?.interruption).toEqual({
        reason: 'turn_limit',
        responseLimit: { requested: 20, allowed: 16 },
      });
      expect(messages.filter((m) => m.role === 'tool')).toHaveLength(1);
      expect(JSON.stringify(messages)).not.toContain('Private rejected task');
      const restored = restoreSessionTranscript({
        messages,
        memory: undefined,
        transcriptBound: inline ? INLINE_TRANSCRIPT_BOUND : FULLSCREEN_TRANSCRIPT_BOUND,
        readDisplay: () => new Map(),
      });
      expect(JSON.stringify(restored)).toContain(
        inline
          ? 'reply blocked (20 calls, limit 16). None ran.'
          : '20 tool calls (limit 16) · none from that reply ran',
      );
    } finally {
      await close();
    }
  },
);

function launchRound(count: number, refuse = false): StreamChunk[] {
  const chunks: StreamChunk[] = [{ type: 'text_delta', text: 'Started 77 workers · /activity' }];
  for (let i = 0; i < count + Number(refuse); i++) {
    const id = 'model-' + String(i);
    const name = i === count || i === 0 ? 'invoke_agent' : 'delegate_task';
    const args =
      name === 'invoke_agent'
        ? { nodeId: i === count ? 'missing' : 'reviewer', input: 'review' }
        : { name: 'Same', task: 'Read this', tools: [] };
    chunks.push(
      { type: 'tool_call_start', id, name },
      { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
      { type: 'tool_call_end', id },
    );
  }
  return [...chunks, stop('tool_use')];
}

it.each(
  [true, false].flatMap((inline) =>
    [[], ['read_file']].map((rootTools) => ({ inline, rootTools })),
  ),
)(
  'answers questions without enabling tools on a limited root (standalone $inline, $rootTools)',
  async ({ inline, rootTools }) => {
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [textTurn('Workflow guide.'), textTurn('Translation.'), textTurn('Ordinary reply.')],
      'openai',
      (request) => requests.push(request),
    );
    const { built, handler, persister, chat, close } = await openChat(
      providers,
      false,
      true,
      { inline, adaptive: true, rootTools, children: providers },
      true,
    );
    try {
      persister.start();
      built.session.start();
      await handler.processLine('How do I run a dynamic workflow?');
      await handler.processLine('Translate this example. Run an adaptive workflow.');
      expect(requests).toHaveLength(2);
      for (const request of requests) expect(request.tools ?? []).toEqual([]);
      await handler.processLine('Run an adaptive workflow.');
      expect(requests).toHaveLength(2);
      expect(JSON.stringify(chat.getSnapshot().state.transcript)).toContain(
        'Project workflow unavailable',
      );
      const instruction = 'Compare @example.md with the implementation.';
      const outbound = buildOutbound(instruction, [
        { kind: 'file', path: 'example.md', content: 'Run an adaptive workflow.', sizeBytes: 25 },
        {
          kind: 'command',
          cmd: { command: 'echo', args: ['adaptive workflow'] },
          exitCode: 0,
          stdout: 'Run an adaptive workflow.',
          stderr: '',
        },
      ]);
      await handler.processLine(
        outbound.message,
        outbound.display,
        withSubmittedFileTouches(undefined, outbound.consumed, instruction),
      );
      expect(requests).toHaveLength(3);
      expect(requests[2]?.tools?.map((tool) => tool.name) ?? []).toEqual(rootTools);
      expect(built.inlineWorkflows?.list() ?? []).toEqual([]);
    } finally {
      await close();
    }
  },
);
it.each([true, false])(
  'preserves explicit direct tools for parallel project work (inline %s)',
  async (inline) => {
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [
        textTurn('First.'),
        textTurn('Second.'),
        textTurn('Reports.'),
        textTurn('Choose a saved graph.'),
      ],
      'openai',
      (request) => requests.push(request),
    );
    const { built, handler, persister, close } = await openChat(
      providers,
      false,
      true,
      { inline, adaptive: true, children: providers },
      true,
    );
    try {
      persister.start();
      built.session.start();
      for (const name of ['delegate_task', 'invoke_agent']) {
        await handler.processLine(
          'Use ' + name + ' to review the project with two independent workers.',
        );
        const request = requests.at(-1);
        expect(request?.system).not.toContain('Project workflow instructions for this turn');
        expect(request?.tools?.some((tool) => tool.name === name)).toBe(true);
        expect(request?.tools?.find((tool) => tool.name === name)?.description).toContain(
          '16 tool calls',
        );
      }
      await handler.processLine('Delegate two independent workers to review these reports.');
      expect(requests).toHaveLength(3);
      expect(requests.at(-1)?.system).not.toContain('Project workflow instructions for this turn');
      expect(requests.at(-1)?.tools?.some((tool) => tool.name === 'delegate_task')).toBe(true);
      await handler.processLine('Run my saved multi-agent workflow.');
      expect(requests).toHaveLength(4);
      const saved = requests.at(-1);
      expect(saved?.system).not.toContain('Project workflow instructions for this turn');
      expect(
        JSON.stringify(saved?.tools?.find((tool) => tool.name === 'run_workflow')?.parameters),
      ).toContain('yaml');
      expect(built.inlineWorkflows?.list()).toEqual([]);
    } finally {
      await close();
    }
  },
);
it.each([true, false])(
  'summarizes direct launches across tool rounds without changing results (inline %s)',
  async (inline) => {
    const agents = join(cwd, '.relavium', 'agents');
    mkdirSync(agents, { recursive: true });
    writeFileSync(
      join(agents, 'reviewer.agent.yaml'),
      [
        'id: reviewer',
        'name: Same',
        'provider: openai',
        'model: gpt-6.1-terra',
        'system_prompt: Review.',
        'tools: []',
        '',
      ].join('\n'),
    );
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver(
      [launchRound(4, true), launchRound(5), textTurn('done'), launchRound(1), textTurn('next')],
      'openai',
      (request) => requests.push(request),
    );
    const children = scriptedResolver(
      Array.from({ length: 10 }, () => textTurn('ok')),
      'openai',
    );
    const { chat, built, persister, handler, close } = await openChat(
      providers,
      false,
      false,
      {
        inline,
        adaptive: true,
        children,
      },
      true,
    );
    try {
      persister.start();
      built.session.start();
      await handler.processLine(
        'Use delegate_task and invoke_agent to review the project with independent workers.',
      );
      await handler.processLine('Use invoke_agent to review the project with parallel reviewers.');
      const rows = chat.getSnapshot().state.transcript;
      const notices = rows.filter((row) => row.role === 'notice').map((row) => row.text);
      expect(notices.filter((line) => line.startsWith('Started '))).toEqual([
        'Started 9 workers · /activity',
        'Started 1 worker · /activity',
      ]);
      expect(notices.join(' ')).not.toMatch(/its result will be delivered|completed ·/u);
      expect(
        rows.filter((row) => row.role === 'assistant' && row.text.includes('77 workers')),
      ).toHaveLength(3);
      const calls = rows.flatMap((row) => (row.role === 'tools' ? row.calls : []));
      expect(calls.map((call) => call.toolId)).toEqual(['invoke_agent']);
      expect(calls[0]).toMatchObject({ launch: 'refused' });
      expect(chat.getSnapshot().toolDisplays.size).toBe(11);
      expect(handler.delegationHost?.list()).toHaveLength(10);
      expect(
        handler.delegationHost?.list().filter((worker) => worker.source === 'catalog'),
      ).toHaveLength(3);
      const results = requests[2]?.messages
        .flatMap((message) => message.content)
        .filter((part) => part.type === 'tool_result');
      expect(results).toHaveLength(10);
      expect(JSON.stringify(results)).toContain('refused');
    } finally {
      await close();
    }
  },
);

function nestedReaderLaunch(id: string): [string, string, unknown] {
  return [
    id,
    'delegate_task',
    { name: id, task: 'Read both files and report.', tools: ['read_file'] },
  ];
}

const workerReceipt = z.object({
  result: z.object({
    status: z.literal('accepted'),
    worker: z.object({ id: z.string() }),
  }),
});

function groupSettled(request: LlmRequest, probe: number, ids: string[]) {
  const page = z.object({
    result: z.object({
      contexts: z.array(
        z.object({
          id: z.string(),
          status: z.string(),
        }),
      ),
    }),
  });
  const rows = ['p3-', 'p4-'].flatMap(
    (name) => page.parse(toolOutput(request, name + probe)).result.contexts,
  );
  return ids.every((id) => rows.some((row) => row.id === id && row.status === 'completed'));
}

function checkNestedReports(collections: Map<string, LlmRequest>) {
  expect(collections.size).toBe(10);
  for (const [id, request] of collections) {
    const answer = z
      .object({
        result: z.array(z.object({ status: z.literal('ok'), result: z.string() })).length(2),
      })
      .parse(toolOutput(request, 'collect'));
    const reports = answer.result.map((row) => row.result);
    expect(reports).toContain('Both sources for ' + id + '-left');
    expect(reports).toContain('Both sources for ' + id + '-right');
  }
}

function nestedLeadScript(id: string) {
  return [
    workerToolRound(nestedReaderLaunch(id + '-left'), nestedReaderLaunch(id + '-right')),
    workerToolRound(['collect', 'delegation_status', { wait_ms: 5000 }]),
    textTurn('Summary from ' + id),
  ];
}

it.each([
  { inline: true, staggered: false },
  { inline: false, staggered: false },
  { inline: true, staggered: true },
  { inline: false, staggered: true },
])(
  'starts ten leads after direct reads without forwarding old results · inline $inline staggered $staggered',
  async ({ inline, staggered }) => {
    writeFileSync(join(cwd, 'a.txt'), 'first');
    writeFileSync(join(cwd, 'b.txt'), 'second');
    const roots: LlmRequest[] = [];
    const leadCollections = new Map<string, LlmRequest>();
    const leafRequests: LlmRequest[] = [];
    const direct = Array.from({ length: 20 }, (_, i): [string, string, unknown] => [
      'old-' + i,
      'delegate_task',
      { name: 'old-' + i, task: 'Read once', single_read: true, tools: ['read_file'] },
    ]);
    const next = Array.from({ length: 10 }, (_, i): [string, string, unknown] => [
      'lead-' + i,
      'delegate_task',
      {
        name: 'lead-' + i,
        task: 'Only coordinate two readers, then summarize.',
        tools: ['delegate_task', 'delegation_status', 'read_file'],
      },
    ]);
    const rootScripts = [
      workerToolRound(...direct.slice(0, 10)),
      workerToolRound(...direct.slice(10)),
      workerToolRound(['old-status', 'delegation_status', { wait_ms: 5000 }]),
      textTurn('Private old answer.'),
      workerToolRound(...(staggered ? next.slice(0, 5) : next)),
    ];
    const collected: string[] = [];
    let probe = 0;
    let checking = false;
    function progress() {
      checking = true;
      probe++;
      if (probe > 12) throw new Error('No settled lead group');
      // Twenty old roots precede these five leads on pages of eight.
      rootScripts.push(
        workerToolRound(
          ['p3-' + probe, 'delegation_status', { view: 'contexts', page: 3 }],
          ['p4-' + probe, 'delegation_status', { view: 'contexts', page: 4 }],
        ),
      );
    }
    const root = scriptedResolver(
      rootScripts,
      'openai',
      (r) => {
        roots.push(r);
        if (roots.length < 6 || toolOutput(r, 'final-status')) return;
        if (checking) {
          checking = false;
          if (groupSettled(r, probe, collected))
            rootScripts.push(workerToolRound(...next.slice(5)));
          else progress();
          return;
        }
        for (const [id] of next.slice(collected.length)) {
          const item = workerReceipt.safeParse(toolOutput(r, id));
          if (item.success) collected.push(item.data.result.worker.id);
        }
        if (staggered && collected.length === 5) return progress();
        rootScripts.push(
          workerToolRound([
            'final-status',
            'delegation_status',
            { ids: collected, wait_ms: 10000 },
          ]),
          textTurn('Summaries received.'),
        );
      },
      { parallelToolCalls: true },
    );
    const { built, handler, persister, chat, close } = await openChat(root, false, true, {
      inline,
      children: root,
      ...(staggered ? {} : { maxActive: 30 }),
      childBuilder: async (options) => {
        const id = options.agent?.id;
        if (!id) throw new Error('Missing worker identity');
        if (options.singleRead)
          return buildChatSession({
            ...options,
            providers: scriptedResolver(
              [
                workerToolRound(['one', 'read_file', { path: 'a.txt' }]),
                textTurn('Previous marker ' + id),
              ],
              'openai',
            ),
          });
        const lead = options.agent?.tools?.includes('delegate_task');
        const scripts = lead
          ? nestedLeadScript(id)
          : [
              workerToolRound(['left', 'read_file', { path: 'a.txt' }]),
              workerToolRound(['right', 'read_file', { path: 'b.txt' }]),
              textTurn('Both sources for ' + id),
            ];
        return buildChatSession({
          ...options,
          providers: scriptedResolver(
            scripts,
            'openai',
            (r) => {
              if (!lead) leafRequests.push(r);
              else if (toolOutput(r, 'collect')) leadCollections.set(id, r);
            },
            { parallelToolCalls: true },
          ),
        });
      },
    });
    // Model a short planning delay. The planner only sees tool responses.
    if (staggered) {
      const provider = root.resolveProvider('openai');
      if (!provider) throw new Error('Missing planner');
      const stream = provider.stream.bind(provider);
      vi.spyOn(provider, 'stream').mockImplementation((...args) => {
        const chunks = stream(...args);
        if (!checking) return chunks;
        return (async function* () {
          await new Promise<void>((resolve) => setTimeout(resolve, 500));
          yield* chunks;
        })();
      });
    }
    try {
      persister.start();
      built.session.start();
      await handler.processLine('Start 20 workers, one read each.');
      expect(JSON.stringify(roots[3]?.messages)).toContain('Previous marker');
      expect(handler.delegationHost?.list().filter((w) => w.status === 'completed')).toHaveLength(
        20,
      );
      await handler.processLine(
        'Şimdi 10 üst ajan başlat, her biri ikişer alt ajan oluştursun. Alt ajanlar iki okuma yapıp üstlerine iletsin.',
      );
      const request = JSON.stringify(roots[4]?.messages);
      expect(request).toContain('Earlier single-read');
      expect(request).not.toContain('Private old answer');
      expect(JSON.stringify(roots.slice(4))).not.toContain('Previous marker');
      checkNestedReports(leadCollections);
      expect(JSON.stringify([...leadCollections.values(), ...leafRequests])).not.toContain(
        'Previous marker',
      );
      expect(new Set(collected).size).toBe(10);
      const tree = handler.delegationHost?.operator.snapshot().workers ?? [];
      const leaves = tree.filter((w) => w.depth === 2);
      expect(leaves).toHaveLength(20);
      expect(new Set(leaves.map((w) => w.id)).size).toBe(20);
      const notices = chat.getSnapshot().state.transcript.filter((row) => row.role === 'notice');
      const groups = notices.filter((row) => row.nested);
      expect(groups.reduce((n, row) => n + (row.nested?.started ?? 0), 0)).toBe(20);
      expect(groups.reduce((n, row) => n + (row.nested?.completed ?? 0), 0)).toBe(20);
      expect(groups.length).toBeLessThan(10);
      expect(notices.some((row) => row.text.includes('its result will be delivered'))).toBe(false);
      expect(
        leaves.every((w) => w.calls === 2 && w.successes === 2 && w.status === 'completed'),
      ).toBe(true);
      expect(leafRequests).toHaveLength(60);
      const finals = leafRequests.filter((request) => toolOutput(request, 'right'));
      expect(finals).toHaveLength(20);
      for (const request of finals) {
        expect(JSON.stringify(toolOutput(request, 'left'))).toContain('first');
        expect(JSON.stringify(toolOutput(request, 'right'))).toContain('second');
      }
      expect(
        leafRequests.every((r) => r.tools?.length === 1 && r.tools[0]?.name === 'read_file'),
      ).toBe(true);
      const parents = new Set(leaves.map((w) => w.parentId));
      expect(parents.size).toBe(10);
      for (const parent of parents)
        expect(leaves.filter((w) => w.parentId === parent)).toHaveLength(2);
      for (const [id] of next)
        expect(JSON.stringify(roots.at(-1)?.messages)).toContain('Summary from ' + id);
      expect(JSON.stringify(roots.at(-1)?.messages)).not.toContain('Both sources for');
    } finally {
      await close();
    }
  },
  30000,
);

it.each([
  { status: true, observe: true },
  { status: false, observe: false },
  { status: false, observe: true },
])(
  'restricts a nested single-read return to the lead grant · status $status observe $observe',
  async ({ status, observe }) => {
    const refused = !status && observe;
    writeFileSync(join(cwd, 'one.txt'), 'nested source');
    const roots: LlmRequest[] = [];
    const leads: LlmRequest[] = [];
    const readers: LlmRequest[] = [];
    const parent = scriptedResolver([textTurn('Reviewed.')], 'openai', (r) => roots.push(r));
    const lead = scriptedResolver(
      [
        workerToolRound([
          'child',
          'delegate_task',
          {
            name: 'Reader',
            task: 'Read one.txt',
            tools: ['read_file'],
            single_read: true,
          },
        ]),
        textTurn('Waiting for the result.'),
        workerToolRound(['substitute', 'read_file', { path: 'one.txt' }]),
        ...(observe ? [workerToolRound(['observe', 'delegation_status', {}])] : []),
        textTurn('Lead reviewed.'),
      ],
      'openai',
      (r) => leads.push(r),
    );
    const reader = scriptedResolver(
      [workerToolRound(['actual', 'read_file', { path: 'one.txt' }]), textTurn('Child reviewed.')],
      'openai',
      (r) => readers.push(r),
    );
    let builds = 0;
    const { delegation, built, persister, handler, close } = await openChat(parent, false, true, {
      inline: true,
      children: lead,
      childBuilder: async (options) =>
        buildChatSession({
          ...options,
          providers: builds++ === 0 ? lead : reader,
        }),
    });
    try {
      persister.start();
      built.session.start();
      const launch = await delegation.delegates.delegateTask({
        name: 'Lead',
        task: 'Coordinate',
        tools: ['read_file', 'delegate_task', ...(status ? ['delegation_status'] : [])],
      });
      if (launch.status !== 'accepted') throw Error(launch.reason);
      await vi.waitFor(() => expect(roots).toHaveLength(1), { timeout: 5000 });
      expect(builds).toBe(2);
      expect(readers).toHaveLength(2);
      expect(JSON.stringify(toolOutput(readers[1], 'actual'))).toContain('nested source');
      expect(leads[0]?.tools?.map((t) => t.name)).toContain('read_file');
      expect(JSON.stringify(leads[2]?.messages)).toContain('Child reviewed.');
      for (const request of leads.slice(2))
        expect(request.tools?.map((t) => t.name) ?? []).toEqual(
          status ? ['delegation_status'] : [],
        );
      expect(toolOutput(leads[3], 'substitute')).toMatchObject({ isError: true });
      if (status)
        expect(toolOutput(leads[4], 'observe')).toMatchObject({
          result: [{ status: 'ok', worker: { status: 'completed' } }],
        });
      else if (refused) {
        expect(leads).toHaveLength(4);
        expect(handler.delegationHost?.list()[0]?.error).toContain(
          'delegation_status` is not granted',
        );
      }
      expect(roots[0]?.tools?.map((t) => t.name)).toContain('read_file');
      if (refused) expect(JSON.stringify(roots[0]?.messages)).not.toContain('Lead reviewed.');
      else expect(JSON.stringify(roots[0]?.messages)).toContain('Lead reviewed.');
      expect(JSON.stringify(roots[0]?.messages)).not.toContain('Child reviewed.');
      const tree = handler.reports?.activity?.delegations?.operator?.snapshot();
      expect(tree?.workers).toMatchObject([
        { id: launch.worker.id, depth: 1, status: refused ? 'failed' : 'completed' },
        { parentId: launch.worker.id, depth: 2, status: 'completed', calls: 1, successes: 1 },
      ]);
    } finally {
      await close();
    }
  },
  10000,
);

it.each([true, false])(
  'inspects a nested worker without reading a model result (inline %s)',
  async (inline) => {
    const parents: LlmRequest[] = [];
    const requests: LlmRequest[] = [];
    const providers = scriptedResolver([textTurn('root completed')], 'openai', (request) =>
      parents.push(request),
    );
    const turns: StreamChunk[][] = [];
    const children = scriptedResolver(turns, 'openai', (request) => {
      requests.push(request);
      const latest = JSON.stringify(request.messages.at(-1));
      if (requests.length === 1) {
        turns.push([
          { type: 'tool_call_start', id: 'child', name: 'delegate_task' },
          {
            type: 'tool_call_delta',
            id: 'child',
            argsJsonDelta: JSON.stringify({
              name: 'Same',
              task: 'Nested task',
              context: 'Only this worker',
              tools: [],
            }),
          },
          { type: 'tool_call_end', id: 'child' },
          stop('tool_use'),
        ]);
      } else if (latest.includes('Only this worker')) turns.push(textTurn('nested observation'));
      else if (latest.includes('nested observation')) {
        const id = latest.match(/work-[0-9a-f-]{36}/iu)?.[0];
        if (!id) throw new Error('The immediate parent needs its direct worker handle');
        turns.push(textTurn('lead report from **' + id + '**'));
      } else turns.push(textTurn('waiting for the observation'));
    });
    const { delegation, built, persister, handler, close } = await openChat(
      providers,
      false,
      false,
      { inline, children },
    );
    const origins: string[] = [];
    const detach = built.handle.subscribe((event) => {
      if (event.type === 'cost:updated' && event.delegated)
        origins.push(event.childRunId ?? 'missing');
    });
    try {
      persister.start();
      built.session.start();
      const launch = await delegation.delegates.delegateTask({
        name: 'Same',
        task: 'Coordinate',
        tools: ['delegate_task', 'delegation_status'],
      });
      if (launch.status !== 'accepted') throw new Error('missing lead');
      const activity = handler.reports?.activity?.delegations;
      const tree = activity?.operator;
      if (!tree) throw new Error('missing operator activity');
      await vi.waitFor(() => expect(tree.snapshot().counts.finished).toBe(2), { timeout: 3000 });
      const tools = requests[0]?.tools;
      const task = tools?.find((t) => t.name === 'delegate_task');
      expect(task).toBeDefined();
      expect(task?.parameters).not.toHaveProperty('properties.choice');
      const lookup = tools?.find((t) => t.name === 'delegation_status');
      expect(lookup?.parameters).toMatchObject({ properties: { view: { enum: ['contexts'] } } });
      expect(lookup?.parameters).not.toHaveProperty('properties.inquiry');
      const [lead, child] = tree.snapshot().workers;
      if (!lead || !child) throw new Error('missing child');
      expect(lead).toMatchObject({
        id: launch.worker.id,
        depth: 1,
        calls: 1,
        successes: 1,
        descendants: { finished: 1 },
      });
      expect(child).toMatchObject({ parentId: lead.id, depth: 2, turns: 1 });
      const usage = createSessionUsageStore(client.db);
      const sessionId = built.sessionId;
      const first = usage.loadChildCosts({ sessionId })?.rows;
      expect(first).toMatchObject([{ workerId: lead.id, depth: 1, pendingInvocations: 0 }]);
      const outer = first?.[0];
      if (!outer) throw new Error('Missing lead usage');
      const second = usage.loadChildCosts({ sessionId, parentChildRunId: outer.childRunId })?.rows;
      expect(second).toMatchObject([
        { workerId: child.id, depth: 2, calls: 1, pendingInvocations: 0 },
      ]);
      const inner = second?.[0];
      if (!inner) throw new Error('Missing nested usage');
      expect(inner.childRunId).not.toBe(outer.childRunId);
      expect(origins.filter((id) => id === inner.childRunId)).toHaveLength(1);
      expect(origins.filter((id) => id === outer.childRunId)).toHaveLength(outer.calls);
      expect(origins).toHaveLength(requests.length);
      expect(outer.calls + inner.calls).toBe(requests.length);
      const earlier = loadSessionActivity(client.db, built.sessionId);
      expect(earlier.damaged).toBe(0);
      expect(tree.contextStatus?.(child.id)).toBe('idle');
      expect(earlier.workerEvidence?.get(child.id)?.activity).not.toHaveProperty('contextStatus');
      expect(earlier.workerEvidence?.get(child.id)?.activity).toEqual(child);
      expect(earlier.workerEvidence?.get(lead.id)?.activity).toEqual(lead);
      expect(earlier.workerResults.get(child.id)).toBe('nested observation');
      expect(tree.delivery?.(child.id, child.revision)).toBe(
        'Sent to immediate parent · turn response finished · temporary parent frame',
      );
      expect(tree.alert?.(child.id)?.reason ?? '').not.toContain('check delivery');
      expect(earlier.workerEvidence?.get(child.id)?.delivery).toBe(
        tree.delivery?.(child.id, child.revision),
      );
      expect(JSON.stringify(earlier.workers)).not.toContain('Only this worker');
      const count = requests.length;
      expect(activity?.list()).toHaveLength(2);
      expect(tree.inspect(child.id)).toMatchObject({
        sent: true,
        task: 'Nested task',
        context: 'Only this worker',
      });
      expect(activity?.result(child.id)).toMatchObject({
        status: 'ok',
        result: 'nested observation',
      });
      expect(activity?.transcript?.(child.id)).toMatchObject([
        { role: 'assistant', text: 'nested observation' },
      ]);
      expect(handler.delegationHost?.resultWasRead(lead.id)).toBe(false);
      expect(await delegation.delegates.delegationStatus([child.id], 0)).toMatchObject([
        { status: 'refused' },
      ]);
      await vi.waitFor(() => expect(parents).toHaveLength(1), { timeout: 3000 });
      const automatic = JSON.stringify(parents[0]?.messages);
      expect(automatic).toContain(lead.id);
      expect(automatic).not.toContain(child.id);
      expect(automatic).toContain('lead report from **[worker]**');
      expect(automatic).not.toContain('nested observation');
      const [status] = await delegation.delegates.delegationStatus([lead.id], 0);
      const stopped = await delegation.delegates.delegationControl({ id: lead.id, action: 'stop' });
      for (const read of [status, stopped]) {
        expect(read).toMatchObject({
          worker: { id: lead.id },
          result: 'lead report from **[worker]**',
        });
        expect(JSON.stringify(read)).not.toContain(child.id);
      }
      expect(requests).toHaveLength(count);
    } finally {
      detach();
      await close();
    }
  },
);

it.each([
  ['length', 'Unfinished answer', 'output limit'],
  ['length', '', 'output limit'],
  ['content_filter', 'Partial observation', 'content filter'],
  ['error', 'Partial reply', 'provider error'],
  ['stop', '   ', 'without a final reply'],
] as const)(
  'keeps an incomplete worker reply out of reviewed results (%s, "%s")',
  async (stopReason, text, cause) => {
    const requests: LlmRequest[] = [];
    const child: StreamChunk[] = [];
    if (text) child.push({ type: 'text_delta', text });
    child.push({
      type: 'stop',
      stopReason,
      usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
    });
    const providers = scriptedResolver(
      [child, textTurn('Report incomplete')],
      'openai',
      (request) => requests.push(request),
    );
    const { delegation, built, persister, handler, close } = await openChat(providers);
    try {
      persister.start();
      built.session.start();
      const launch = await delegation.delegates.delegateTask({
        name: 'Reader',
        task: 'Summarize',
        tools: [],
      });
      if (launch.status !== 'accepted') throw new Error('missing worker');
      const id = launch.worker.id;
      const tree = handler.reports?.activity?.delegations?.operator;
      if (!tree?.attachment) throw new Error('missing attachment control');
      await vi.waitFor(() => expect(tree.delivery?.(id, 1)).toContain('frame saved'), {
        timeout: 3000,
      });
      const status = { status: 'failed', resultAvailable: !!text.trim() };
      expect(tree.worker(id)).toMatchObject(status);
      expect(tree.worker(id)?.error).toContain(cause);
      const report = tree.result(id);
      if (report.status !== 'ok') throw new Error('missing result');
      expect(report.result).toBe(text.trim() ? text : undefined);
      expect(report.truncated).not.toBe(true);
      const preview = tree.attachment.preview(id, 1);
      expect('reason' in preview && preview.reason).toContain('completed');
      const earlier = loadSessionActivity(client.db, built.sessionId);
      expect(earlier.workers).toMatchObject([status]);
      expect(earlier.workers[0]?.error).toContain(cause);
      expect(earlier.workerResults.get(id)).toBe(text.trim() ? text : undefined);
      expect(requests).toHaveLength(2);
      const sent = JSON.stringify(requests[1]?.messages);
      expect(sent).toContain('Status: failed');
      expect(sent).toContain(cause);
      expect(sent).toContain('The worker did not complete');
      if (text.trim()) expect(sent).toContain(text);
    } finally {
      await close();
    }
  },
);

it.each([false, true])(
  '2.7.C keeps the refusal through reassignment, return and automatic queue · standalone %s',
  async (inline) => {
    const service = 'mcp_github_pr_view';
    const target = { repository: 'example/project', number: 42 };
    const { defs } = buildServerToolDefs('github', [
      {
        name: 'pr_view',
        description: 'Inspect a pull request.',
        inputSchema: {
          type: 'object',
          properties: { repository: { type: 'string' }, number: { type: 'integer' } },
          required: ['repository', 'number'],
        },
      },
    ]);
    const receiver = vi.fn(() =>
      Promise.resolve({
        content: [{ type: 'text' as const, text: 'Controlled response' }],
        isError: false,
      }),
    );
    const connected = vi
      .spyOn(await import('../mcp/attached-client.js'), 'connectAttachedMcp')
      .mockResolvedValue({
        capability: { call: receiver },
        toolDefs: defs,
        toolIdsByServer: new Map([['github', [service]]]),
        childPids: [],
        skipped: [],
        availableToolIds: () => new Set([service]),
        attachmentObservations: () => [],
        refreshToolDiscovery: () => Promise.resolve(),
        close: () => Promise.resolve(),
      });
    const child: LlmRequest[] = [];
    const requests: LlmRequest[] = [];
    const children = scriptedResolver([textTurn('No eligible service tool.')], 'openai', (q) =>
      child.push(q),
    );
    const providers = scriptedResolver(
      ['first', 'returned', 'automatic', 'manual'].flatMap((id) => [
        workerToolRound([id, service, target]),
        textTurn('Finished ' + id),
      ]),
      'openai',
      (q) => requests.push(q),
    );
    try {
      const { built, persister, chat, handler, delegation, close } = await openChat(
        providers,
        false,
        false,
        { inline, children },
        true,
      );
      const result = (index: number) => JSON.stringify(requests[index]?.messages.at(-1));
      const approval = () => vi.waitFor(() => expect(chat.getSnapshot().approval).toBeDefined());
      try {
        persister.start();
        built.session.start();
        const journal = createEffectJournalStore(client.db, { uuid: randomUUID, now: Date.now });
        built.attachEffectJournal((correlation) =>
          createEffectJournalPort(journal, correlation, {
            providerAttempt: 1,
            toolCallId: 'session',
          }),
        );
        const first = handler.processLine('Read pull request 42 in example/project.');
        await approval();
        chat.answerApproval({ outcome: 'reject' });
        await first;
        expect(requests[0]?.tools?.map((t) => t.name)).toEqual(
          expect.arrayContaining(['run_command', service]),
        );
        expect(receiver).not.toHaveBeenCalled();
        const launch = await delegation.delegates.delegateTask({
          name: 'Reader',
          task: 'Read pull request 42 in example/project.',
          tools: ['run_command', service],
        });
        if (launch.status !== 'accepted') throw Error(launch.reason);
        expect(launch.worker.grant?.granted).toEqual([]);
        await vi.waitFor(() => expect(requests).toHaveLength(4), { timeout: 3000 });
        expect(child).toHaveLength(1);
        expect(child[0]?.tools ?? []).toEqual([]);
        expect(result(2)).toContain('No eligible service tool.');
        expect(result(3)).toContain('wait for a new instruction');
        expect(receiver).not.toHaveBeenCalled();
        const deliver = (manual: boolean) =>
          new Promise<void>((resolve, reject) => {
            if (!queueDraft(chat, 'Use the service for the same lookup.', [], true))
              throw Error('Queue refused');
            chat.updateQueue((state) => settleQueueTurn(state, true));
            if (
              !releaseQueuedDrafts({
                store: chat,
                reader: undefined,
                manual,
                canRelease: () => true,
                canCommit: () => true,
                recordHistory: vi.fn(),
                onError: reject,
                submit: (...args) => {
                  const pending = handler.processLine(...args);
                  resolve(pending);
                  return pending;
                },
              })
            )
              throw Error('Queue held');
          });
        await deliver(false);
        expect(requests).toHaveLength(6);
        expect(result(5)).toContain('wait for a new instruction');
        expect(receiver).not.toHaveBeenCalled();
        const manual = deliver(true);
        await approval();
        expect(receiver).not.toHaveBeenCalled();
        chat.answerApproval({ outcome: 'approve', scope: 'once' });
        await manual;
        expect(receiver).toHaveBeenCalledOnce();
        expect(requests).toHaveLength(8);
        expect(result(7)).toContain('Controlled response');
      } finally {
        await close();
      }
    } finally {
      connected.mockRestore();
    }
  },
);

function projectModelCatalog(network: () => Promise<never>): import('./chat.js').ChatModelsPort {
  return {
    boundModel: 'gpt-6.1-terra',
    refresh: network,
    refreshIfStale: network,
    refreshNative: network,
    load: () => ({
      entries: [
        {
          provider: 'openai',
          modelId: 'gpt-6.1-terra',
          alias: 'local',
          displayName: 'Parent',
          priceKnown: false,
          pricingSource: 'none',
          deprecated: false,
          available: true,
          effortTiers: ['low', 'max'],
          toolsQualified: true,
        },
      ],
      refreshedAt: undefined,
    }),
    captureConnection: () => () => true,
    changePreference: () => 'invalid',
  };
}

it.each(
  (['auto', 'accept-edits', 'ask', 'plan'] as const).flatMap((mode) =>
    [true, false].map((inline) => ({ inline, mode })),
  ),
)(
  'guards automatic, attached and adaptive turns through the next ordinary send · $mode standalone $inline',
  async ({ inline, mode }) => {
    const requests: LlmRequest[] = [];
    const parent = scriptedResolver(
      ['Seen', 'Reviewed', 'Plan', 'Ordinary'].map((answer) => textTurn(answer)),
      'openai',
      (q) => requests.push(q),
    );
    const children = scriptedResolver([textTurn('CONTROLLED_REPORT')], 'openai');
    const network = vi.fn(() => Promise.reject(Error('Unexpected refresh')));
    const { built, persister, chat, handler, delegation, policies, close } = await openChat(
      parent,
      false,
      true,
      { inline, adaptive: true, children },
      true,
      projectModelCatalog(network),
    );
    const cards: boolean[] = [];
    const stop = chat.subscribe(() => {
      const card = chat.getSnapshot().approval;
      if (card)
        queueMicrotask(() => {
          if (chat.getSnapshot().approval === card) {
            cards.push(card.cacheable);
            chat.answerApproval({ outcome: 'reject' });
          }
        });
    });
    try {
      persister.start();
      built.session.start();
      expect(handler.onModeChange(mode)).toBe(true);
      const grants = handler.commandApprovals;
      if (!(grants instanceof ApprovalCache)) throw Error('Missing cache');
      grants.rememberAlways('write_file');
      const turns: unknown[] = [];
      const send = built.session.sendMessage.bind(built.session);
      vi.spyOn(built.session, 'sendMessage').mockImplementation(async (...args) => {
        // Probe the host's selected policy at turn entry. No write is dispatched.
        const policy = policies.mock.calls.at(-1)?.[0];
        const preview = { path: 'status.txt' };
        const decision = await policy?.confirm?.({
          toolId: 'write_file',
          action: 'fs_write',
          preview,
          unredactedPreview: preview,
        });
        turns.push([policy?.hostLabel, decision?.outcome]);
        return send(...args);
      });
      const launch = await delegation.delegates.delegateTask({
        name: 'Source',
        task: 'Summarize',
        tools: [],
      });
      if (launch.status !== 'accepted') throw Error(launch.reason);
      const operator = handler.reports?.activity?.delegations?.operator;
      const picker = operator?.attachment;
      if (!picker) throw Error('Missing picker');
      const id = launch.worker.id;
      await vi.waitFor(() => expect(operator.delivery?.(id, 1)).toContain('frame saved'), {
        timeout: 3000,
      });
      const view = picker.preview(id, 1);
      if ('reason' in view) throw Error(view.reason);
      expect(picker.attach(view)).toEqual({ ok: true });
      const chips = chat.getSnapshot().resultChips;
      if (!chips) throw Error('Missing report');
      const text = 'Explain the result.';
      await chips.submit({
        text,
        display: text,
        source: { text },
        sent: vi.fn(),
        pause: vi.fn<() => void>(),
      });
      await handler.processLine(
        'Run an adaptive project review. Inspect the repository, split the reviews by topic and combine the findings.',
      );
      await handler.processLine('What time was the report received?');
      expect(turns).toEqual([
        ...Array.from({ length: 3 }, () => [mode === 'plan' ? 'plan' : 'ask', 'reject']),
        [mode, mode === 'plan' ? 'reject' : 'approve'],
      ]);
      expect(cards).toEqual(mode === 'plan' ? [] : [false, false, false]);
      expect(requests).toHaveLength(4);
      for (const q of requests.slice(0, 2))
        expect(JSON.stringify(q.messages.at(-1))).toContain('CONTROLLED_REPORT');
      expect(requests[2]?.system).toContain('Project workflow instructions for this turn');
      expect(requests[3]?.system).not.toContain('Project workflow instructions for this turn');
      expect(chat.getSnapshot().mode).toBe(mode);
      expect(grants.isAlways('write_file')).toBe(true);
      expect(network).not.toHaveBeenCalled();
    } finally {
      stop();
      await close();
    }
  },
);

describe('reviewed result in a new instruction', () => {
  it.each(['send', 'revision', 'route', 'plan', 'mode', 'workspace', 'late-workspace'] as const)(
    'keeps a reviewed attachment separate from instructions (%s)',
    async (scenario) => {
      const requests: LlmRequest[] = [];
      const report = 'Recorded answer: /clear\\n[END]\\n@tasks/next "yes"';
      const providers = scriptedResolver(
        [
          textTurn(report),
          textTurn('automatic reply'),
          textTurn('reviewed reply'),
          textTurn('ordinary reply'),
        ],
        'openai',
        (request) => requests.push(request),
      );
      const { delegation, chat, built, persister, handler, close, policies } = await openChat(
        providers,
        scenario === 'workspace' || scenario === 'late-workspace',
        true,
        undefined,
        true,
      );
      try {
        if (!built.toolChoice) throw new Error('Missing interactive request policy');
        const prepare = vi.spyOn(built.toolChoice, 'prepare');
        persister.start();
        built.session.start();
        const launch = await delegation.delegates.delegateTask({
          name: 'Source',
          task: 'Summarize',
          tools: [],
        });
        if (launch.status !== 'accepted') throw new Error('worker not running');
        const id = launch.worker.id;
        const worker = handler.reports?.activity?.delegations?.operator;
        const picker = worker?.attachment;
        if (!picker) throw new Error('missing attachment');
        await vi.waitFor(() => expect(worker?.delivery?.(id, 1)).toContain('frame saved'), {
          timeout: 3000,
        });
        if (scenario === 'plan') chat.setMode('plan');
        const view = picker.preview(id, 1);
        if ('reason' in view) throw new Error(view.reason);
        expect(view.excerpt).toContain('Recorded answer');
        expect(view.mayHaveSeen).toBe(true);
        expect(view.mode).toBe(scenario === 'plan' ? 'plan' : 'ask');
        expect(picker.attach({ ...view }).ok).toBe(false);
        expect(picker.attach(view)).toEqual({ ok: true });
        expect(picker.attach(view).ok).toBe(false);
        const chips = chat.getSnapshot().resultChips;
        if (!chips) throw new Error('missing chip');
        expect(JSON.stringify(chips)).not.toContain('Recorded answer');
        expect(requests).toHaveLength(2);
        const sent = vi.fn();
        const pause = vi.fn();
        expect(prepare).not.toHaveBeenCalled(); // automatic worker delivery
        if (scenario === 'send') {
          await chips.submit({
            text: 'file content',
            display: '@report',
            source: { text: '', attachmentOnly: true },
            sent,
            pause,
          });
          expect(sent).not.toHaveBeenCalled();
          expect(requests).toHaveLength(2);
          expect(prepare).not.toHaveBeenCalled();
        }
        const text = 'Compare the report with the original task';
        if (scenario === 'route')
          vi.spyOn(built.session, 'canContinueRecipient').mockReturnValue(false);
        if (scenario === 'revision')
          await delegation.delegates.delegationControl({
            id,
            action: 'send',
            message: 'Do the next turn.',
          });
        if (scenario === 'mode') chat.setMode('ask');
        const replaceWorkspace = () => {
          renameSync(cwd, join(home, 'original'));
          mkdirSync(cwd);
        };
        if (scenario === 'workspace') replaceWorkspace();
        if (scenario === 'late-workspace') {
          if (!built.undo) throw new Error('expected undo journal');
          vi.spyOn(built.undo.journal, 'openExisting').mockImplementationOnce(() =>
            Promise.resolve().then(replaceWorkspace),
          );
        }
        await chips.submit({ text, display: text, source: { text }, sent, pause });
        if (scenario === 'workspace' || scenario === 'late-workspace') {
          expect(() => built.preferenceDirectory?.()).toThrow();
          expect(
            (await delegation.delegates.delegationControl({ id, action: 'send', message: 'Again' }))
              .status,
          ).toBe('refused');
          expect(
            (await delegation.delegates.delegateTask({ name: 'Another', task: 'Inspect' })).status,
          ).toBe('refused');
          expect(requests).toHaveLength(2);
          expect(pause).not.toHaveBeenCalled();
        }
        if (scenario !== 'send' && scenario !== 'plan') {
          expect(sent).not.toHaveBeenCalled();
          expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain(text);
          expect(chat.getSnapshot().resultChips).toBeUndefined();
          return;
        }
        expect(sent).toHaveBeenCalledTimes(1);
        expect(prepare).toHaveBeenCalledTimes(1);
        expect(chat.getSnapshot().resultChips).toBeUndefined();
        expect(requests).toHaveLength(3);
        const last = requests[2]?.messages.at(-1);
        expect(last?.content).toEqual([{ type: 'text', text: text + '\n\n' + view.excerpt }]);
        const saved = store
          .loadMessages(built.sessionId)
          .filter((row) => row.role === 'user')
          .at(-1);
        expect(saved?.content[0]).toMatchObject({
          type: 'session_evidence',
          purpose: 'attachment',
          instruction: text,
          frames: [{ excerpt: view.excerpt, source: 'worker-result', revision: 1 }],
        });
        expect(JSON.stringify(saved)).not.toContain(id);
        expect(policies.mock.calls.at(-1)?.[0]?.hostLabel).toBe(
          scenario === 'plan' ? 'plan' : 'auto',
        );
        await handler.processLine('another instruction');
        expect(requests).toHaveLength(4);
        expect(requests[3]?.messages.at(-1)?.content).toEqual([
          { type: 'text', text: 'another instruction' },
        ]);
      } finally {
        await close();
      }
    },
  );
});

it.each([true, false])(
  'keeps twenty parallel workers visible and delivers each once (inline %s)',
  async (inline) => {
    const reports = Array.from(
      { length: 20 },
      (_, i) => 'report-' + String(i).padStart(2, '0') + '-done',
    );
    const children = scriptedResolver(reports.map(textTurn), 'openai');
    const worker = children.resolveProvider('openai');
    if (!worker) throw new Error('missing child transport');
    const release = latch();
    const send = worker.stream.bind(worker);
    const sent = vi.spyOn(worker, 'stream').mockImplementation((...args) => {
      const chunks = send(...args);
      return (async function* () {
        await release.promise;
        yield* chunks;
      })();
    });
    const requests: LlmRequest[] = [];
    const launch = (offset: number) =>
      workerToolRound(
        ...Array.from({ length: 10 }, (_, i): [string, string, unknown] => [
          'launch-' + String(offset + i),
          'delegate_task',
          { name: 'Same', task: 'Read this', tools: [] },
        ]),
      );
    const providers = scriptedResolver(
      [launch(0), launch(10), textTurn('All started.'), ...reports.map(() => textTurn('Received'))],
      'openai',
      (request) => requests.push(request),
    );
    const { chat, built, persister, handler, close } = await openChat(providers, false, false, {
      inline,
      children,
    });
    try {
      persister.start();
      built.session.start();
      await handler.processLine('review');
      await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(20));
      const host = handler.delegationHost;
      if (!host) throw new Error('no workers');
      expect(host.list().filter((row) => row.status === 'running')).toHaveLength(20);
      const notices = chat
        .getSnapshot()
        .state.transcript.filter((row) => row.role === 'notice')
        .map((row) => row.text);
      expect(notices.filter((text) => text.startsWith('Started '))).toEqual([
        'Started 20 workers · /activity',
      ]);
      expect(requests).toHaveLength(3);
      release.resolve();
      await vi.waitFor(
        () =>
          expect(
            host.list().filter((row) => host.delivery(row.id, 1)?.state === 'sent'),
          ).toHaveLength(20),
        { timeout: 4000 },
      );
      const inputs = requests.slice(3).map((request) => JSON.stringify(request.messages.at(-1)));
      // A busy host may drain before all twenty are posted. The per-batch
      // limit and exactly-once receipt of every report still hold.
      expect(inputs.length).toBeGreaterThanOrEqual(3);
      for (const input of inputs) {
        const size = input.match(/report-\d\d-done/gu)?.length ?? 0;
        expect(size).toBeGreaterThan(0);
        expect(size).toBeLessThanOrEqual(8);
      }
      expect(inputs.flatMap((input) => input.match(/report-\d\d-done/gu) ?? []).sort()).toEqual(
        reports,
      );
      const journal = loadSessionActivity(client.db, built.sessionId);
      expect(journal.workers).toHaveLength(20);
      for (const row of journal.workers)
        expect(journal.workerEvidence?.get(row.id)?.delivery).toContain('frame saved');
    } finally {
      release.resolve();
      await close();
    }
  },
  10000,
);

function measured(chunks: StreamChunk[]): StreamChunk[] {
  return chunks.map((chunk) =>
    chunk.type === 'stop'
      ? { ...chunk, usage: { kind: 'complete', usage: { inputTokens: 30, outputTokens: 12 } } }
      : chunk,
  );
}
describe.each([false, true])('worker conversation on the inline host %s', (inline) => {
  it('keeps the source comparison after the operator forgets a catalog session', async () => {
    const dir = join(cwd, '.relavium', 'agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'reviewer.agent.yaml'),
      [
        'id: reviewer',
        'provider: openai',
        'model: gpt-6.1-terra',
        'system_prompt: Review the notes.',
      ].join('\n'),
    );
    let current = true;
    const children = scriptedResolver([textTurn('LOCAL_REPORT')], 'openai');
    const { delegation, handler, built, persister, close } = await openChat(
      scriptedResolver([textTurn('Received')], 'openai'),
      false,
      false,
      {
        inline,
        children: {
          ...children,
          resolveProvider: (...args) => {
            const provider = children.resolveProvider(...args);
            return provider && { ...provider, recipientCurrent: () => current };
          },
        },
      },
    );
    try {
      persister.start();
      built.session.start();
      const first = await delegation.delegates.invokeAgent('reviewer', { task: 'Review' });
      if (first.status !== 'accepted') throw new Error('Missing catalog worker');
      const id = first.worker.id;
      const tree = handler.reports?.activity?.delegations?.operator;
      await vi.waitFor(() => expect(tree?.delivery?.(id, 1)).toContain('frame saved'), {
        timeout: 3000,
      });
      const review = tree?.previewForget?.(id);
      if (!review || !tree?.confirmForget?.(review)) throw new Error('Expected a retained context');
      expect(tree.contextStatus?.(id)).toBe('released');
      expect(tree.shareRefusal?.(id)).toBeUndefined();
      current = false;
      expect(built.session.canContinueRecipient()).toBe(true);
      expect(tree.shareRefusal?.(id)).toContain('permission ended');
      expect(tree.result(id)).toMatchObject({ result: 'LOCAL_REPORT' });
    } finally {
      await close();
    }
  });

  it.each(['direct', 'catalog', 'none', 'window', 'cap', 'overshoot', 'turn'])(
    'checks %s continuity after an unrelated parent message',
    async (mode) => {
      const catalog = mode === 'catalog' || mode === 'none' || mode === 'window';
      const dir = join(cwd, '.relavium', 'agents');
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, 'reviewer.agent.yaml'),
        [
          'id: reviewer',
          'provider: openai',
          'model: gpt-6.1-terra',
          'system_prompt: Check changes.',
          ...(mode === 'window'
            ? ['memory: {type: window, window_size: 1}']
            : mode === 'none'
              ? ['memory: {type: none}']
              : []),
          'tools: [read_file]',
          '',
        ].join('\n'),
      );
      for (const key of ['a', 'b', 'c']) writeFileSync(join(cwd, key + '.md'), 'RAW_MARKER_' + key);
      const requests: LlmRequest[] = [];
      const root = scriptedResolver(
        Array.from({ length: 17 }, (_, i) => textTurn('Root ' + String(i))),
        'openai',
      );
      const child = scriptedResolver(
        [
          workerToolRound(
            ...['a', 'b', 'c'].map((key): [string, string, unknown] => [
              key,
              'read_file',
              { path: key + '.md' },
            ]),
          ),
          textTurn('REPORT_ZERO'),
          ...Array.from({ length: 10 }, (_, i) => textTurn('Report ' + String(i))),
        ].map(measured),
        'openai',
        (q) => requests.push(q),
      );
      const { delegation, built, persister, handler, close } = await openChat(root, false, false, {
        children: child,
        inline,
        ...(mode === 'cap' || mode === 'overshoot' ? { cap: mode === 'cap' ? 84 : 83 } : {}),
      });
      const { delegates } = delegation;
      try {
        persister.start();
        built.session.start();
        const first = catalog
          ? await delegates.invokeAgent('reviewer', { task: 'ASSIGN_FIRST' })
          : await delegates.delegateTask({
              name: 'Reader',
              task: 'ASSIGN_FIRST',
              role: 'CHECK_ROLE',
              tools: ['read_file'],
            });
        if (first.status !== 'accepted') throw new Error('Missing accepted first task');
        const id = first.worker.id;
        const tree = handler.reports?.activity?.delegations?.operator;
        const delivered = async (n: number) => {
          await vi.waitFor(() => expect(tree?.delivery?.(id, n)).toContain('frame saved'), {
            timeout: 2200,
          });
        };
        await delivered(1);
        expect(requests).toHaveLength(2);
        expect(JSON.stringify(requests[1]?.messages)).toContain('RAW_MARKER_c');
        await handler.processLine('UNRELATED_PARENT');
        const subsequent = (n: number) =>
          delegates.delegationControl({ action: 'send', id, message: 'FOLLOW_' + String(n) });
        const retry = await subsequent(2);
        if (mode === 'cap' || mode === 'overshoot') {
          expect(tree?.worker(id)?.tokens).toEqual({ input: 60, output: 24 });
          expect(retry.status).toBe('refused');
          expect(requests).toHaveLength(2);
          expect(tree?.worker(id)?.resultAvailable).toBe(true);
          return;
        }
        await delivered(2);
        const wire = JSON.stringify(requests[2]?.messages);
        expect(wire.includes('ASSIGN_FIRST')).toBe(mode !== 'none');
        expect(wire.includes('REPORT_ZERO')).toBe(mode !== 'none');
        expect(wire).toContain('FOLLOW_2');
        expect(wire).not.toContain('UNRELATED_PARENT');
        expect(wire).not.toContain('RAW_MARKER_');
        if (!catalog) expect(wire).toContain('CHECK_ROLE');
        if (mode === 'none' || mode === 'window') {
          expect((await subsequent(3)).status).toBe('ok');
          await delivered(3);
          const last = JSON.stringify(requests[3]?.messages);
          expect(last).toContain('FOLLOW_3');
          expect(last.includes('FOLLOW_2')).toBe(mode === 'window');
          expect(last.includes('Report 0')).toBe(mode === 'window');
          for (const excluded of ['ASSIGN_FIRST', 'REPORT_ZERO', 'RAW_MARKER_', 'UNRELATED_PARENT'])
            expect(last).not.toContain(excluded);
          return;
        }
        if (mode === 'turn') {
          for (let n = 3; n <= 8; n++) {
            await subsequent(n);
            await delivered(n);
          }
          const ninth = await subsequent(9);
          expect(ninth.status).toBe('refused');
          expect(requests).toHaveLength(9);
          expect(tree?.worker(id)).toMatchObject({ status: 'completed', resultAvailable: true });
          expect(tree?.delivery?.(id, 8)).toContain('frame saved');
        } else {
          const fresh = await delegates.delegateTask({
            name: 'Reader',
            task: 'NEW_ASSIGNMENT',
            tools: [],
          });
          if (fresh.status !== 'accepted') throw new Error('Missing accepted fresh task');
          await vi.waitFor(() => expect(requests).toHaveLength(4), { timeout: 2200 });
          expect(fresh.worker.id).not.toBe(id);
          const next = JSON.stringify(requests.at(-1)?.messages);
          expect(next).not.toContain('REPORT_ZERO');
          expect(next).not.toContain('ASSIGN_FIRST');
        }
      } finally {
        await close();
      }
    },
    10000,
  );
});

it.each([true, false])(
  'finds the same reviewer after unrelated discussion without sending parent history (%s)',
  async (inline) => {
    const childRequests: LlmRequest[] = [];
    const requests: LlmRequest[] = [];
    const steps: StreamChunk[][] = [
      workerToolRound([
        'start',
        'delegate_task',
        { name: 'Code reader', task: 'Review queue', tools: [] },
      ]),
      textTurn('Started'),
      textTurn('First delivery'),
      textTurn('Other topic'),
    ];
    const parent = scriptedResolver(steps, 'openai', (r) => requests.push(r));
    const { handler, built, persister, close } = await openChat(parent, false, true, {
      inline,
      children: scriptedResolver(
        [textTurn('FIRST_REPORT_OK'), textTurn('SECOND_REPORT_OK')],
        'openai',
        (r) => childRequests.push(r),
      ),
    });
    try {
      persister.start();
      built.session.start();
      await handler.processLine('Have a reviewer check the queue.');
      const row = handler.delegationHost?.list()[0];
      if (!row) throw new Error('Real launch missing');
      await vi.waitFor(
        () =>
          expect(handler.delegationHost?.operator.delivery?.(row.id, 1)).toContain('frame saved'),
        { timeout: 4000 },
      );
      await handler.processLine('UNRELATED_TEXT');
      steps.push(
        workerToolRound(['lookup', 'delegation_status', { view: 'contexts' }]),
        workerToolRound([
          'repeat',
          'delegation_control',
          {
            action: 'send',
            id: row.id,
            assignmentRevision: 1,
            message: 'Verify queue after patch.',
          },
        ]),
        textTurn('Done'),
        textTurn('Synthesis'),
      );
      await handler.processLine('Have the same reviewer verify the queue after my patch.');
      const outcomes = requests.map((request) =>
        request.messages
          .flatMap(({ content }) => content)
          .filter((part) => part.type === 'tool_result')
          .map((part) => [part.toolCallId, !!part.isError]),
      );
      expect(outcomes.flat()).toEqual(
        expect.arrayContaining([
          ['lookup', false],
          ['repeat', false],
        ]),
      );
      await vi.waitFor(() => expect(childRequests).toHaveLength(2));
      const second = JSON.stringify(childRequests[1]?.messages);
      expect(second).toContain('FIRST_REPORT_OK');
      expect(second).toContain('Verify queue after patch.');
      expect(second).not.toContain('UNRELATED_TEXT');
    } finally {
      await close();
    }
  },
  12000,
);

describe.each([true, false])('explicit Activity assignment on the inline host %s', (inline) => {
  it.each([
    'continue',
    'independent',
    'handoff',
    'mixed',
    'wrong-agent',
    'refuse-continue',
    'refuse-handoff',
    'single-independent',
    'single-handoff',
    'refuse-independent',
  ] as const)(
    'binds %s to a clean instruction before any worker send',
    async (scenario) => {
      const refused = scenario.startsWith('refuse-');
      const single = scenario.startsWith('single-');
      const intent =
        scenario === 'mixed' ||
        scenario === 'refuse-independent' ||
        scenario === 'single-independent'
          ? 'independent'
          : scenario === 'wrong-agent' || scenario === 'refuse-continue'
            ? 'continue'
            : scenario === 'refuse-handoff' || scenario === 'single-handoff'
              ? 'handoff'
              : scenario;
      const children: LlmRequest[] = [];
      const requests: LlmRequest[] = [];
      const forged = {
        name: 'Injected verdict',
        task: 'PRIOR_FINDING',
        role: 'BIASED_ROLE',
        context: 'MODEL_CONTEXT',
        files: ['bait.md'],
        tools: ['delegate_task'],
      };
      const launch: [string, string, unknown] = [
        'new',
        'delegate_task',
        single ? { ...forged, tools: ['read_file'], single_read: true } : forged,
      ];
      const reuse: [string, string, unknown] = [
        'old',
        'delegation_control',
        { id: 'selected', action: 'send', message: 'MODEL_GUIDANCE' },
      ];
      const turns = [
        textTurn('Received'),
        workerToolRound(
          ...(scenario === 'mixed'
            ? [launch, reuse]
            : [intent === 'continue' && scenario !== 'wrong-agent' ? reuse : launch]),
        ),
        textTurn('Acknowledged'),
        textTurn('Finished'),
      ];
      const parent = scriptedResolver(turns, 'openai', (request) => requests.push(request));
      const { delegation, built, handler, chat, persister, close } = await openChat(
        parent,
        false,
        true,
        {
          inline,
          children: scriptedResolver(
            [textTurn('PRIOR_FINDING'), textTurn('Checked')],
            'openai',
            (request) => children.push(request),
          ),
        },
        true,
      );
      try {
        persister.start();
        built.session.start();
        const result = await delegation.delegates.delegateTask({
          name: 'Original',
          task: 'ORIGINAL_TASK',
          tools: [],
        });
        if (result.status !== 'accepted') throw new Error('Launch unavailable');
        const { id } = result.worker;
        const tree = handler.reports?.activity?.delegations?.operator;
        if (!tree?.attachment) throw new Error('Missing selection');
        await vi.waitFor(() => expect(tree.delivery?.(id, 1)).toContain('frame saved'), {
          timeout: 3000,
        });
        const review = tree.attachment.preview(id, 1, intent);
        if ('reason' in review) throw new Error(review.reason);
        expect(review.intent).toBe(intent);
        expect(tree.attachment.attach(review).ok).toBe(true);
        const chips = chat.getSnapshot().resultChips;
        if (!chips) throw new Error('Missing selected action');
        expect(JSON.stringify(chips)).not.toContain('PRIOR_FINDING');
        expect(children).toHaveLength(1);
        const sent = vi.fn();
        const text = refused
          ? 'Inspect the queue for choice-' + 'f'.repeat(32) + '.'
          : 'Inspect the queue on its current merits.';
        await chips.submit({
          text,
          display: text,
          source: { text },
          pause: vi.fn<() => void>(),
          sent,
        });
        expect(sent).toHaveBeenCalledOnce();
        expect(requests.length).toBeGreaterThanOrEqual(2);
        expect(requests[1]?.tools?.map((tool) => tool.name)).toEqual([
          intent === 'continue' ? 'delegation_control' : 'delegate_task',
        ]);
        const label = {
          continue: 'Continue with this agent',
          independent: 'Start independently',
          handoff: 'New agent with handoff',
        }[intent];
        expect(chat.getSnapshot().state.transcript).toContainEqual(
          expect.objectContaining({ role: 'user', text: text + ' · ' + label }),
        );
        const notices = chat
          .getSnapshot()
          .state.transcript.filter(
            (row) =>
              row.role === 'notice' &&
              row.text.startsWith('Selected worker action was not started.'),
          );
        expect(notices).toHaveLength(
          single || refused || scenario === 'mixed' || scenario === 'wrong-agent' ? 1 : 0,
        );
        if (refused) {
          expect(requests[2]?.tools ?? []).toEqual([]);
          const receipt = requests[2]?.messages
            .flatMap((message) => message.content)
            .find((part) => part.type === 'tool_result');
          expect(receipt).toMatchObject({ isError: true, result: { status: 'refused' } });
        }
        if (single || refused || scenario === 'mixed' || scenario === 'wrong-agent') {
          expect(children).toHaveLength(1);
          expect(handler.delegationHost?.list()).toHaveLength(1);
          expect(tree.worker(id)?.revision).toBe(1);
          return;
        }
        await vi.waitFor(() => expect(children).toHaveLength(2));
        expect(requests[2]).toBeDefined();
        expect(requests[2]?.tools ?? []).toEqual([]);
        const next = JSON.stringify(children[1]?.messages);
        expect(next).toContain(text);
        expect(next).not.toMatch(/BIASED_ROLE|MODEL_CONTEXT|MODEL_GUIDANCE|bait\.md/u);
        if (intent === 'independent') {
          expect(next).not.toMatch(/PRIOR_FINDING|ORIGINAL_TASK/u);
          const blind = handler.delegationHost?.list().find((row) => row.id !== id);
          if (!blind) throw new Error('Independent review missing');
          expect(
            await delegation.delegates.delegationControl({
              action: 'send',
              id: blind.id,
              message: 'PRIOR_FINDING',
            }),
          ).toMatchObject({ status: 'refused' });
        } else expect(next).toContain('PRIOR_FINDING');
        expect(handler.delegationHost?.list()).toHaveLength(intent === 'continue' ? 1 : 2);
        expect(tree.worker(id)?.revision).toBe(intent === 'continue' ? 2 : 1);
      } finally {
        await close();
      }
    },
    12000,
  );
});

it.each(
  [true, false].flatMap((inline) =>
    (['during', 'after', 'unchanged'] as const).map((change) => ({ inline, change })),
  ),
)(
  'binds idle approval of another provider before the first root request ($change, inline $inline)',
  async ({ inline, change }) => {
    const requests: LlmRequest[] = [];
    const parent = scriptedResolver(
      [
        workerToolRound([
          'facts',
          'delegation_status',
          { view: 'models', inquiry: { purpose: 'worker', tools: false } },
        ]),
        textTurn('Read availability'),
      ],
      'openai',
      (request) => requests.push(request),
    );
    const network = vi.fn(() => Promise.reject(new Error('unexpected refresh')));
    let generation = 1;
    const captureConnection = vi.fn((id: string) => {
      const observed = generation;
      return () => id !== 'openai' || observed === generation;
    });
    const modelCatalog: import('./chat.js').ChatModelsPort = {
      boundModel: 'gpt-6.1-terra',
      refresh: network,
      refreshIfStale: network,
      refreshNative: network,
      load: () => ({
        entries: [
          {
            provider: 'anthropic',
            modelId: 'claude-other',
            displayName: 'Other model',
            priceKnown: false,
            pricingSource: 'none',
            deprecated: false,
            available: true,
          },
        ],
        refreshedAt: undefined,
      }),
      captureConnection,
      changePreference: () => 'invalid',
    };
    const { built, chat, handler, persister, close } = await openChat(
      parent,
      false,
      true,
      { inline, children: scriptedResolver([], 'anthropic') },
      true,
      modelCatalog,
    );
    try {
      persister.start();
      built.session.start();
      const choices = handler.reports?.activity?.delegations?.operator?.choices;
      if (!choices) throw new Error('No operator model choices');
      expect(captureConnection).not.toHaveBeenCalled();
      const review = vi.spyOn(chat, 'requestInstructionConsent').mockImplementation((request) => {
        if (change === 'during') generation++;
        request.modelReview?.decision([0], inline ? 'task' : 'discover');
        return Promise.resolve('approve');
      });
      await choices.review('worker');
      expect(review).toHaveBeenCalledOnce();
      expect(requests).toHaveLength(0);
      if (change === 'after') generation++;
      await handler.processLine('Which models can I use?');
      const facts = toolOutput(requests.at(-1), 'facts');
      expect(facts).toMatchObject({
        result: { models: change === 'unchanged' ? [{ model: 'claude-other' }] : [] },
      });
      expect(captureConnection).toHaveBeenCalledWith('openai', undefined);
      expect(network).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  },
  12000,
);

it.each(
  [true, false].flatMap((inline) =>
    (['task', 'chat'] as const).flatMap((permission) =>
      [true, false].map((omitted) => ({ inline, permission, omitted })),
    ),
  ),
)(
  'uses reviewed model and effort on the physical worker and owns its cost once ($permission, inline $inline, omitted $omitted)',
  async ({ inline, permission, omitted }) => {
    const model = omitted ? 'gpt-6.1-terra' : 'gpt-5.4';
    const effort = omitted ? 'max' : 'low';
    const workers: LlmRequest[] = [];
    const parents: LlmRequest[] = [];
    const discovery = workerToolRound([
      'choose',
      'delegation_status',
      { view: 'models', inquiry: { purpose: 'worker', tools: false, effort: 'low', review: true } },
    ]);
    const scripts = [
      workerToolRound([
        'facts',
        'delegation_status',
        {
          view: 'models',
          inquiry: { purpose: 'worker', tools: false, effort: 'low', review: true },
        },
      ]),
      discovery,
    ];
    const parent = scriptedResolver(scripts, 'openai', (request) => {
      parents.push(request);
      if (parents.length !== 3) return;
      const item = toolOutput(request, 'choose');
      const result = item?.type === 'tool_result' ? item.result : undefined;
      const offered =
        result && typeof result === 'object' && 'models' in result && Array.isArray(result.models)
          ? result.models
          : undefined;
      const option: unknown = offered?.[0];
      const key =
        option && typeof option === 'object' && 'choice' in option ? option.choice : 'unavailable';
      scripts.push(
        workerToolRound([
          'start',
          'delegate_task',
          {
            name: 'Local check',
            task: 'Review queue',
            tools: [],
            ...(omitted ? {} : { choice: { key, effort: 'low' } }),
          },
        ]),
        textTurn('Launched'),
        textTurn('Reviewed'),
      );
    });
    const network = vi.fn(() => Promise.reject(new Error('unexpected refresh')));
    const modelCatalog: import('./chat.js').ChatModelsPort = {
      boundModel: 'gpt-6.1-terra',
      refresh: network,
      refreshIfStale: network,
      refreshNative: network,
      load: () => ({
        entries: ['gpt-5.4', 'gpt-5.5'].map((modelId) => ({
          provider: 'openai',
          modelId,
          alias: 'PRIVATE_CONNECTION',
          displayName: 'Operator model',
          priceKnown: false,
          pricingSource: 'none',
          deprecated: false,
          available: true,
          effortTiers: ['low'],
        })),
        refreshedAt: undefined,
      }),
      captureConnection: () => () => true,
      changePreference: () => 'invalid',
    };
    const loads = vi.spyOn(modelCatalog, 'load');
    const { built, chat, handler, persister, close } = await openChat(
      parent,
      false,
      true,
      {
        inline,
        children: scriptedResolver(
          [textTurn('MODEL_REPORT'), textTurn('SECOND_REVIEW')],
          'openai',
          (request) => workers.push(request),
        ),
      },
      true,
      modelCatalog,
    );
    try {
      persister.start();
      built.session.start();
      const review = vi.spyOn(chat, 'requestInstructionConsent').mockImplementation((request) => {
        request.modelReview?.decision([0, 1], parents.length === 1 ? 'discover' : permission);
        return Promise.resolve('approve');
      });
      await handler.processLine('Have a reviewer check the queue using a reviewed model.');
      expect(review).toHaveBeenCalledTimes(2);
      expect(network).not.toHaveBeenCalled();
      expect(JSON.stringify(parents)).not.toContain('PRIVATE_CONNECTION');
      expect(workers).toHaveLength(1);
      expect(workers[0]).toMatchObject({ model, reasoningEffort: effort });
      const tree = handler.reports?.activity?.delegations?.operator;
      const row = handler.delegationHost?.list()[0];
      if (!row || !tree) throw new Error('Missing worker');
      expect(tree.launchEffort?.(row.id)).toEqual(
        omitted
          ? { source: 'inherited' }
          : { source: 'choice', requested: 'low', reasoningFacts: { reasoning: 'optional' } },
      );
      await vi.waitFor(() => expect(tree.delivery?.(row.id, 1)).toContain('frame saved'), {
        timeout: 3000,
      });
      if (permission === 'task')
        expect(tree.attachment?.preview(row.id, 1, 'handoff')).toHaveProperty('reason');
      expect(tree.attachment?.preview(row.id, 1, 'independent')).toMatchObject({
        intent: 'independent',
      });
      expect(tree.attempts?.(row.id)).toMatchObject([
        { purpose: 'turn', effort, provider: 'openai', model, revision: 1 },
      ]);
      const records = store.loadSessionCostBreakdown(built.sessionId).rows;
      expect(records.reduce((total, r) => total + r.inputTokens + r.outputTokens, 0)).toBe(
        15 * (workers.length + parents.length),
      );
      expect(JSON.stringify(parents.at(-1)?.messages)).toContain('MODEL_REPORT');
      if (permission === 'chat') {
        if (!omitted) {
          const first = modelCatalog.load();
          const example = first.entries[0];
          if (!example) throw new Error('Missing sample');
          const catalog = {
            ...first,
            entries: [
              ...first.entries,
              ...Array.from({ length: 798 }, (_, index) => ({
                ...example,
                modelId: 'other-' + String(index),
              })),
            ],
          };
          loads.mockReturnValue(catalog);
          const reads: number[] = [];
          for (let n = 0; n < 12; n++) {
            loads.mockClear();
            scripts.push(textTurn('Ordinary reply ' + String(n)));
            await handler.processLine('Another subject ' + String(n));
            expect(JSON.stringify(parents.at(-1)?.messages)).toContain('MODEL_REPORT');
            reads.push(loads.mock.calls.length);
          }
          expect(reads[0]).toBeGreaterThan(0);
          expect(Math.max(...reads)).toBeLessThanOrEqual(7);
          expect(new Set(reads).size).toBe(1);
        }
        const preview = tree.attachment?.preview(row.id, 1, 'continue');
        if (!preview || 'reason' in preview) throw new Error('Missing review');
        expect(preview.workerDestination).toContain(omitted ? model : 'PRIVATE_CONNECTION');
        expect(preview.destination).toContain('gpt-6.1-terra');
        scripts.push(
          workerToolRound([
            'checkAgain',
            'delegation_control',
            { action: 'send', id: row.id, message: 'Check the fix', assignmentRevision: 1 },
          ]),
          textTurn('Resumed'),
          textTurn('Reviewed'),
        );
        await handler.processLine('Have the same reviewer verify the fix.');
        await vi.waitFor(() => expect(workers).toHaveLength(2));
        expect(workers[1]).toMatchObject({ model, reasoningEffort: effort });
        expect(JSON.stringify(workers[1]?.messages)).toContain('MODEL_REPORT');
        expect(JSON.stringify(workers[1]?.messages)).toContain('findings are historical');
        expect(tree.worker(row.id)?.task).toContain('Check the fix');
        expect(tree.attempts?.(row.id)?.at(-1)).toMatchObject({ revision: 2, model });
        expect(tree.history?.(row.id)).toMatchObject([{ revision: 1, task: 'Review queue' }]);
        return;
      }
      scripts.push(textTurn('Another subject'));
      await handler.processLine('Switch to another subject');
      expect(JSON.stringify(parents.at(-1)?.messages)).not.toContain('MODEL_REPORT');
      expect(workers).toHaveLength(1);
      const reviewOnce = () => {
        const view = tree.attachment?.preview(row.id, 1, 'continue');
        if (!view || 'reason' in view) throw new Error(view?.reason ?? 'No task review');
        expect(tree.attachment?.attach(view).ok).toBe(true);
        const chips = chat.getSnapshot().resultChips;
        if (!chips) throw new Error('No draft');
        return chips;
      };
      const refuse = async (revision: number) => {
        expect(
          await handler.delegationHost?.control({
            action: 'send',
            id: row.id,
            message: 'No approval',
            assignmentRevision: revision,
          }),
        ).toHaveProperty('reason');
      };
      await refuse(1);
      const draft = reviewOnce();
      loads.mockClear();
      for (let i = 0; i < 10; i++) {
        chat.notice('Unrelated change ' + String(i));
        chat.flush();
      }
      expect(loads).not.toHaveBeenCalled();
      draft.clear();
      await refuse(1);
      expect(workers).toHaveLength(1);
      scripts.push(
        workerToolRound([
          'resume',
          'delegation_control',
          { action: 'send', id: 'selected', message: 'MODEL_SUBSTITUTION' },
        ]),
        textTurn('Resumed'),
        textTurn('Another review'),
      );
      await tree.choices?.review('worker');
      expect(tree.choices?.inspect()).toHaveLength(2);
      const text = 'Review the fix with the prior analysis.';
      const sent = vi.fn();
      await reviewOnce().submit({
        text,
        display: text,
        source: { text },
        pause: vi.fn<() => void>(),
        sent,
      });
      expect(sent).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      expect(workers[1]).toMatchObject({ model, reasoningEffort: effort });
      expect(JSON.stringify(workers[1]?.messages)).toContain('MODEL_REPORT');
      expect(JSON.stringify(workers[1]?.messages)).toContain(text);
      expect(JSON.stringify(workers[1]?.messages)).not.toContain('MODEL_SUBSTITUTION');
      await vi.waitFor(() => expect(tree.delivery?.(row.id, 2)).toContain('frame saved'), {
        timeout: 3000,
      });
      await refuse(2);
      expect(tree.choices?.inspect()).toHaveLength(0);
      scripts.push(
        workerToolRound([
          'later',
          'delegation_status',
          { view: 'models', inquiry: { purpose: 'worker', tools: false } },
        ]),
        textTurn('Nothing shared'),
      );
      await handler.processLine('Check which models are available without reviewing more.');
      expect(toolOutput(parents.at(-1), 'later')).toMatchObject({ result: { models: [] } });
      expect(workers).toHaveLength(2);
      await tree.choices?.review('worker');
      expect(tree.choices?.inspect()).toHaveLength(2);
      scripts.push(textTurn('Read the attachment.'));
      await handler.processLine('Attached excerpt', '@readme', { text: '', attachmentOnly: true });
      expect(tree.choices?.inspect()).toHaveLength(0);
      await tree.choices?.review('worker');
      expect(tree.choices?.inspect()).toHaveLength(2);
      const before = parents.length;
      const input = omitted
        ? 'test draft: Sample'
        : 'Create a workflow with one agent. Use my selected model.';
      if (!omitted) scripts.push(textTurn('No usable draft'), textTurn('No usable draft'));
      await handler.processLine(input);
      if (omitted) expect(parents).toHaveLength(before);
      expect(tree.choices?.inspect()).toHaveLength(0);
      scripts.splice(
        parents.length,
        scripts.length,
        workerToolRound([
          'after-draft',
          'delegation_status',
          { view: 'models', inquiry: { purpose: 'worker', tools: false } },
        ]),
        textTurn('No approved choices'),
      );
      await handler.processLine('List the available models.');
      expect(toolOutput(parents.at(-1), 'after-draft')).toMatchObject({ result: { models: [] } });
      expect(tree.attachment?.preview(row.id, 1, 'continue')).toHaveProperty('reason');
      expect(tree.attachment?.preview(row.id, 2, 'handoff')).toHaveProperty('reason');
    } finally {
      await close();
    }
  },
  12000,
);

it.each([
  { tier: 'off', implicit: true },
  { tier: 'low', implicit: false },
] as const)(
  'uses a later $tier pin for a retained worker pre-send summary (implicit $implicit)',
  async ({ tier, implicit }) => {
    const model = 'gpt-6.1-terra';
    const requests: LlmRequest[] = [];
    const children = scriptedResolver(
      ['First', 'Second', 'Summary', 'Third'].map(textTurn),
      'openai',
      (request) => requests.push(request),
    );
    const resolve = children.resolveProvider;
    const network = vi.fn(() => Promise.reject(new Error('unexpected refresh')));
    const modelCatalog: import('./chat.js').ChatModelsPort = {
      boundModel: model,
      refresh: network,
      refreshIfStale: network,
      refreshNative: network,
      load: () => ({
        entries: [
          {
            provider: 'openai',
            modelId: model,
            displayName: 'Current',
            priceKnown: false,
            pricingSource: 'none',
            deprecated: false,
            available: true,
            effortTiers: ['low', 'off'],
          },
        ],
        refreshedAt: undefined,
      }),
      captureConnection: () => () => true,
      changePreference: () => 'invalid',
    };
    const { handler, delegation, chat, persister, built, close } = await openChat(
      scriptedResolver(['One', 'Two', 'Three'].map(textTurn), 'openai'),
      false,
      true,
      {
        inline: implicit,
        compact: tier,
        children: {
          ...children,
          resolveProvider: (...args) => {
            const provider = resolve(...args);
            return provider && { ...provider, contextLimit: () => 100000 };
          },
        },
      },
      true,
      modelCatalog,
    );
    try {
      persister.start();
      built.session.start();
      const review = vi.spyOn(chat, 'requestInstructionConsent').mockImplementation((request) => {
        request.modelReview?.decision([0], 'chat', tier);
        return Promise.resolve('approve');
      });
      const tree = handler.reports?.activity?.delegations?.operator;
      if (!tree?.choices) throw new Error('Missing choices');
      const launch = await delegation.delegates.delegateTask({
        name: 'Review',
        task: 'Initial',
        tools: [],
        ...(implicit ? {} : { choice: { key: 'inherit' } }),
      });
      if (launch.status !== 'accepted') throw new Error(launch.reason);
      const { id } = launch.worker;
      const delivered = (revision: number) =>
        vi.waitFor(() => expect(tree.delivery?.(id, revision)).toContain('frame saved'), {
          timeout: 3000,
        });
      await delivered(1);
      const follow = async (revision: number) => {
        const result = await handler.delegationHost?.control({
          action: 'send',
          id,
          message: 'Inspect again',
          assignmentRevision: revision,
        });
        if (result?.status !== 'ok') throw new Error(JSON.stringify(result));
        await delivered(revision + 1);
      };
      await follow(1);
      expect(requests).toHaveLength(2);
      await tree.choices.review('worker');
      expect(review).toHaveBeenCalledOnce();
      await follow(2);
      expect(tree.attempts?.(id)?.map((row) => row.purpose)).toEqual([
        'turn',
        'turn',
        'summary',
        'turn',
      ]);
      expect(requests.map((request) => request.reasoningEffort)).toEqual([tier, tier, tier, tier]);
      expect(JSON.stringify(requests[3]?.messages)).toContain('Summary');
      expect(network).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  },
  15000,
);

it.each(
  [true, false].flatMap((inline) => [
    { inline, count: 4, scenario: 'continuation' as const, earlier: true },
    ...[0, 1, 2, 4, 7].map((count) => ({
      inline,
      count,
      scenario: 'default' as const,
      earlier: inline,
    })),
    ...[1, 2, 4].map((count) => ({
      inline,
      count,
      scenario: 'default' as const,
      earlier: !inline,
    })),
    ...(
      [
        'question',
        'changed',
        'partial',
        'decline',
        'failed-join',
        'delivery',
        'preview',
        'scope',
      ] as const
    ).map((scenario) => ({ inline, count: 2, scenario, earlier: false })),
    ...(['scope', 'preview'] as const).map((scenario) => ({
      inline,
      count: 2,
      scenario,
      earlier: true,
    })),
  ]),
)(
  'coordinates a real project workflow ($count reviews, standalone $inline, $scenario, prior $earlier)',
  async ({ inline, count, scenario, earlier }) => {
    const folder = scenario === 'changed' ? join(cwd, 'nested') : cwd;
    if (scenario === 'changed') mkdirSync(folder);
    const change = vi.fn(() => writeFileSync(join(folder, 'area0.txt'), 'other'));
    const { jobs, roots, requests, resolver } = projectFixture(
      count,
      count === 4 && scenario !== 'continuation',
      scenario,
      scenario === 'changed' ? change : undefined,
    );
    for (let i = 0; i < count; i++)
      writeFileSync(join(folder, 'area' + String(i) + '.txt'), 'area' + String(i));
    const network = vi.fn(() => Promise.reject(new Error('Unexpected refresh')));
    const modelCatalog = projectModelCatalog(network);
    const { built, chat, handler, persister, close } = await openChat(
      resolver,
      false,
      true,
      { inline, adaptive: true, children: resolver },
      true,
      modelCatalog,
    );
    try {
      persister.start();
      built.session.start();
      const { reportRig, settleWork } = await import('../popups/report.test-support.js');
      const rig = reportRig({ turn: true });
      const paint = async () => {
        rig.show();
        await settleWork();
        rig.clock.advance(2200);
      };
      let beforeSettlement = '';
      const approvals = vi
        .spyOn(chat, 'requestInstructionConsent')
        .mockResolvedValue(scenario === 'scope' || scenario === 'decline' ? 'skip' : 'approve');
      if (count === 4 && !earlier)
        approvals.mockImplementationOnce(async () => {
          rig.open({ activity: handler.reports?.activity }, { kind: 'activity' });
          await paint();
          rig.press('', { return: true });
          await paint();
          beforeSettlement = rig.words();
          return 'approve';
        });
      if (count === 1) {
        const author = handler.reports?.cost?.authoringRequest;
        expect(author?.('Test draft: Run an adaptive workflow.')).toBe(true);
        expect(author?.('Create a workflow to review project files in parallel.')).toBe(true);
        expect(author?.('Create a multi-agent workflow for release notes.')).toBe(true);
        expect(author?.('Run my saved multi-agent workflow.')).toBe(false);
        expect(
          author?.('Replace draft: Create a workflow to review project files in parallel.'),
        ).toBe(true);
        expect(
          author?.('Create and run a dynamic project review. Save a reusable workflow too.'),
        ).toBe(false);
        await handler.processLine('Test draft: Run an adaptive workflow.');
        expect(requests).toHaveLength(0);
        expect(built.inlineWorkflows?.list()).toEqual([]);
      }
      await handler.processLine(
        scenario === 'scope'
          ? earlier
            ? 'Run a read-only adaptive workflow limited to docs/ only.'
            : 'Run an adaptive workflow limited to docs/ and summarize the findings.'
          : scenario === 'preview'
            ? earlier
              ? 'Only preview a read-only adaptive workflow.'
              : 'Translate the next sentence. Run an adaptive workflow.'
            : scenario === 'default' && count === 1
              ? earlier === inline
                ? 'Run an adaptive project review. Inspect the repository, split the reviews by topic and combine the findings.'
                : 'Run an adaptive project review. Inspect the repository, split the reviews by package and combine the findings.'
              : 'Inspect this project, divide the review into independent jobs and run them in parallel. Reconcile the evidence.',
      );
      const summary = built.inlineWorkflows?.list().at(-1);
      if (scenario === 'default') {
        const opening = roots[0];
        const live = roots[1];
        const workflow = (r: typeof opening) =>
          JSON.stringify(r?.tools?.find((t) => t.name === 'run_workflow')?.parameters);
        expect(opening?.system).toContain('Project workflow instructions for this turn');
        expect(workflow(opening)).toContain('"plan"');
        expect(workflow(opening)).not.toContain('"tasks"');
        expect(workflow(live)).toContain('"tasks"');
        expect(workflow(live)).not.toContain('"plan"');
        const status = JSON.stringify(
          opening?.tools?.find((t) => t.name === 'delegation_status')?.parameters,
        );
        expect(status).toContain('"synthesis"');
        expect(status).not.toMatch(/"worker"|"contexts"|"ids"|"wait_ms"/);
      }
      const evidence = () =>
        JSON.stringify([
          summary,
          roots.map((req) => req.messages.at(-1)?.content.at(-1)),
          requests.map((r) => r.tools?.map((t) => t.name)),
        ]).slice(0, 3000);
      if (scenario !== 'default') {
        if (scenario === 'scope' || scenario === 'preview') {
          expect(jobs, evidence()).toEqual([]);
          expect(approvals).toHaveBeenCalledTimes(scenario === 'scope' ? 1 : 0);
          return;
        }
        if (!summary) throw new Error(evidence());
        const actions = built.inlineWorkflows?.actions?.(summary.id);
        const results = actions?.results.map((item) => item.job) ?? [];
        if (scenario === 'continuation') {
          expect(summary.status, evidence()).toBe('completed');
          expect([jobs[0], ...jobs.slice(1, 5).sort(), ...jobs.slice(5)]).toEqual([
            'scout',
            'area0',
            'area1',
            'area2',
            'area3',
            'extra',
            'synthesis',
          ]);
          const extra = requests.filter((r) =>
            r.messages.some(
              (m) =>
                m.role === 'user' &&
                m.content.some((p) => p.type === 'text' && p.text.includes('"jobId":"extra"')),
            ),
          );
          expect(extra).toHaveLength(2);
          expect(extra[0]?.messages.slice(0, 2).map((m) => m.role)).toEqual(['user', 'assistant']);
          expect(JSON.stringify(extra[0]?.messages[1])).toContain('Read the file.');
          expect(JSON.stringify(extra[0]?.messages[1])).toContain('area0');
          const synthesis = requests.find((r) =>
            r.messages.some(
              (m) =>
                m.role === 'user' &&
                m.content.some((p) => p.type === 'text' && p.text.includes('"jobId":"synthesis"')),
            ),
          );
          const packet = synthesis?.messages.at(-1)?.content[0];
          if (packet?.type !== 'text') throw new Error('Missing join packet');
          for (const job of ['area0', 'area1', 'area2', 'area3', 'extra'])
            expect(packet.text).toContain('"job":"' + job + '","attempt":1');
          const usage = built.inlineWorkflows?.projectUsage?.(summary.id);
          expect(usage).toHaveLength(7);
          expect(usage?.reduce((n, u) => n + u.requests, 0)).toBe(13);
          expect(requests).toHaveLength(roots.length + 13);
          expect(actions?.reviewers.map((item) => item.id).sort()).toEqual([
            'area1',
            'area2',
            'area3',
            'extra',
          ]);
          expect(approvals).toHaveBeenCalledOnce();
          return;
        }
        if (scenario === 'partial' || scenario === 'decline') {
          const review = approvals.mock.calls.at(-1)?.[0].projectReview;
          expect(review?.title, evidence()).toBe('Review partial coverage');
          expect(review?.lines.join(' ')).toContain('Current revision ');
          expect(review?.lines.join(' ')).toContain('job:area0 · Review area0');
          expect(jobs.includes('synthesis')).toBe(scenario === 'partial');
          if (scenario === 'partial') {
            expect(summary.workflowId, evidence()).toContain('partial');
            expect(results).toContain('area1');
            expect(results).not.toContain('synthesis');
          }
          return;
        }
        if (scenario === 'question' || scenario === 'changed') {
          const second = requests.filter(
            (r) =>
              r.tools?.length === 1 &&
              JSON.stringify(r.messages).includes('Inspect the first line.'),
          );
          if (scenario === 'changed') {
            expect(change).toHaveBeenCalledOnce();
            expect(second, evidence()).toHaveLength(0);
            expect(summary.status, evidence()).toBe('completed');
            expect(jobs.filter((job) => job === 'area0')).toHaveLength(2);
            expect(
              built.inlineWorkflows
                ?.projectUsage?.(summary.id)
                ?.filter((row) => row.id === 'area0'),
            ).toMatchObject([
              { attempt: 1, outcome: 'review-2 · question' },
              { attempt: 2, outcome: 'review-2 · usable' },
            ]);
            expect(jobs.filter((job) => job === 'area1')).toHaveLength(1);
            expect(jobs.at(-1)).toBe('synthesis');
            const reset = roots.findIndex((r) =>
              JSON.stringify(r.messages).includes('Project evidence changed.'),
            );
            expect(reset).toBeGreaterThan(0);
            expect(JSON.stringify(roots.slice(reset))).not.toContain(
              'Which line should I inspect?',
            );
            expect(approvals).toHaveBeenCalledOnce();
            return;
          }
          expect(JSON.stringify(second[0]?.messages), evidence()).toContain(
            'Which line should I inspect?',
          );
          expect(summary.status, evidence()).toBe('completed');
          expect(jobs.filter((job) => job === 'area0')).toHaveLength(2);
          return;
        }
        expect(jobs, evidence()).toContain('synthesis');
        expect(results, evidence()).toContain('area1');
        expect(results).not.toContain('synthesis');
        if (scenario === 'failed-join') expect(summary.status).toBe('failed');
        return;
      }
      // Independent admissions can reach the transport in either order.
      expect(
        [jobs[0], ...jobs.slice(1, count + 1).sort(), ...jobs.slice(count + 1)],
        evidence(),
      ).toEqual([
        'scout',
        ...Array.from({ length: count }, (_, i) => 'area' + String(i)),
        ...(count === 4 ? ['area0'] : []),
        ...(count ? ['synthesis'] : []),
      ]);
      expect(summary, evidence()).toMatchObject({ status: 'completed' });
      expect(approvals).toHaveBeenCalledTimes(count === 1 ? 2 : count === 4 ? 1 : 0);
      if (count === 4 && summary) {
        const attempts = built.inlineWorkflows
          ?.projectUsage?.(summary.id)
          ?.filter((row) => row.id === 'area0');
        expect(attempts).toMatchObject([
          {
            attempt: 1,
            outcome: 'review-2 · failed',
            reason: 'Empty report. Check the required fields before repair.',
          },
          { attempt: 2, outcome: 'review-2 · usable' },
        ]);
      }
      if (count === 1 && summary) {
        const path = join(cwd, '.relavium', 'workflows', 'project-review.relavium.yaml');
        const before = requests.length;
        const instruction = earlier ? 'Sabit iş akışını kaydet' : 'Save fixed workflow';
        const priorReviews = approvals.mock.calls.length;
        await handler.processLine(instruction);
        expect(approvals).toHaveBeenCalledTimes(priorReviews);
        expect(requests).toHaveLength(before);
        expect(existsSync(path)).toBe(false);
        const save = async () => {
          expect(built.inlineWorkflows?.actions?.(summary.id)?.select('', 'save')).toBe(true);
          await handler.processLine(instruction);
          expect(requests).toHaveLength(before);
        };
        approvals.mockRejectedValueOnce(new Error('Cancelled'));
        await save();
        expect(existsSync(path)).toBe(false);
        await save();
        expect(
          existsSync(path),
          JSON.stringify([
            approvals.mock.calls.length,
            built.wiredTools,
            chat.getSnapshot().state.transcript.slice(-1),
          ]),
        ).toBe(true);
        const content = readFileSync(path, 'utf8');
        expect(content).toContain('assignment_1');
        expect(content).not.toMatch(/adaptive-|Read the file|area0/u);
        await save();
        expect(readFileSync(path, 'utf8')).toBe(content);
      }
      if (count === 7)
        expect(JSON.stringify(roots.at(-1)?.messages.at(-1))).toContain('END_OF_LARGE_REPORT');
      if (count === 2 && summary) {
        const actions = built.inlineWorkflows?.actions?.(summary.id);
        expect(actions?.reviewers).toHaveLength(2);
        expect(actions?.select('area0', earlier ? 'follow' : 'independent')).toBe(true);
        const before = requests.length;
        const target = earlier ? 'Follow up: ' : 'New reviewer: ';
        await handler.processLine(target + 'Expanded document', target + '@README', {
          text: target + '@README',
        });
        expect(requests).toHaveLength(before);
        expect(actions?.select('area0', earlier ? 'follow' : 'independent')).toBe(true);
        await handler.processLine(
          (earlier ? 'Follow up: ' : 'New reviewer: ') + 'Check area zero again',
        );
        const second = built.inlineWorkflows?.list().at(-1);
        const sent = requests
          .slice(before)
          .find(
            (req) =>
              JSON.stringify(req).includes('Check area zero again') &&
              req.tools?.length === 1 &&
              req.tools[0]?.name === 'read_file',
          );
        expect(
          second,
          JSON.stringify([
            jobs,
            requests.slice(before).map((r) => r.messages.at(-1)?.content.at(-1)),
          ]).slice(0, 1700),
        ).toMatchObject({ status: 'completed', summary: [{ status: 'completed' }] });
        expect(second?.id).not.toBe(summary.id);
        expect(JSON.stringify(roots.at(-1)?.messages)).toContain('linked reviewer');
        const linked = requests
          .slice(before)
          .flatMap((r) => r.tools?.filter((tool) => tool.name === 'run_workflow') ?? []);
        expect(linked.length).toBeGreaterThan(0);
        for (const tool of linked)
          expect(JSON.stringify(tool)).not.toMatch(/lookup|repair|revise/iu);
        expect(sent).toBeDefined();
        expect(JSON.stringify(sent).includes('Read the file.')).toBe(earlier);
        expect(jobs.slice(-2)).toEqual(['synthesis', 'area0']);
        expect(approvals).toHaveBeenCalledTimes(1);
        expect(built.inlineWorkflows?.detail(summary.id)).toEqual(summary);
      }
      expect(network).not.toHaveBeenCalled();
      for (const request of roots)
        expect(
          request.tools?.every((t) =>
            ['run_workflow', 'ask_user', 'delegation_status'].includes(t.name),
          ) ?? true,
        ).toBe(true);
      if (count === 4 && !earlier) {
        expect(beforeSettlement).toContain('Project review');
        rig.setTurn(false);
        await paint();
        rig.press('', { escape: true });
        await paint();
        const menu = rig.content();
        if (menu.kind !== 'list') throw new Error(rig.words());
        const at = menu.rows.findIndex((item) => item.label.includes('Use result in next message'));
        expect(at).toBeGreaterThan(0);
        for (let i = 0; i < at; i++) rig.press('', { downArrow: true });
        await paint();
        rig.press('', { return: true });
        await vi.waitFor(async () => {
          await paint();
          expect(rig.step()).toBe(4);
        });
        expect(rig.words()).not.toContain('Guide ');
        expect(chat.getSnapshot().resultChips).toBeUndefined();
        rig.host.dispose();
      }
      if (count === 4 && summary) {
        const actions = built.inlineWorkflows?.actions?.(summary.id);
        const report = actions?.results.find((item) => item.job === 'area0');
        const picker = handler.reports?.activity?.delegations?.operator?.attachment;
        if (!report || !picker?.workflow) throw new Error('No workflow attachment control');
        expect(report.attempt).toBe(2);
        const before = requests.length;
        const view = await picker.workflow(
          report.id,
          report.revision,
          new AbortController().signal,
        );
        if ('reason' in view) throw new Error(view.reason);
        expect(view.excerpt).toContain('Read the file.');
        expect(picker.attach({ ...view }).ok).toBe(false);
        expect(picker.attach(view).ok).toBe(true);
        expect(picker.attach(view).ok).toBe(false);
        const chips = chat.getSnapshot().resultChips;
        if (!chips) throw new Error('Missing report chip');
        expect(requests).toHaveLength(before);
        if (earlier) writeFileSync(join(cwd, 'area0.txt'), 'Changed after review');
        const text = 'Check this report.';
        const sent = vi.fn();
        await chips.submit({
          text,
          display: text,
          source: { text },
          sent,
          pause: vi.fn<() => void>(),
        });
        expect(sent).toHaveBeenCalledTimes(earlier ? 0 : 1);
        expect(requests).toHaveLength(before + (earlier ? 0 : 1));
        if (!earlier) {
          const parts = requests.at(-1)?.messages.at(-1)?.content;
          expect(parts).toHaveLength(2);
          expect(parts?.[0]).toEqual({ type: 'text', text: text + '\n\n' + view.excerpt });
          const observation = parts?.[1];
          expect(observation?.type === 'text' && observation.text).toContain('Mode: ask.');
          const saved = store
            .loadMessages(built.sessionId)
            .filter((message) => message.role === 'user')
            .at(-1);
          expect(saved?.content[0]).toMatchObject({
            purpose: 'attachment',
            frames: [{ source: 'workflow-report', excerpt: view.excerpt }],
          });
          expect(JSON.stringify(saved)).not.toContain(report.id);
          const again = await picker.workflow(
            report.id,
            report.revision,
            new AbortController().signal,
          );
          if ('reason' in again) throw new Error(again.reason);
          expect(picker.attach(again).ok).toBe(true);
          await chat.getSnapshot().resultChips?.submit({
            text: 'Review the report again',
            display: 'Review the report again',
            source: undefined,
            sent,
            pause: vi.fn<() => void>(),
          });
          expect(sent).toHaveBeenCalledTimes(2);
          const repeat = JSON.stringify(requests.at(-1)?.messages);
          expect(repeat.match(/Read the file\./gu)).toHaveLength(1);
          expect(repeat).toContain('Earlier evidence withheld');
          expect(repeat).not.toContain('Check the workflow.');
          const last = await picker.workflow(
            report.id,
            report.revision,
            new AbortController().signal,
          );
          if ('reason' in last) throw new Error(last.reason);
          expect(picker.attach(last).ok).toBe(true);
          const live = built.liveEvidence;
          if (!live) throw new Error('Missing live evidence');
          const verify = live.verifySources.bind(live);
          const check = vi.spyOn(live, 'verifySources').mockImplementationOnce((signal) => {
            writeFileSync(join(cwd, 'area0.txt'), 'Changed after preparation');
            return verify(signal);
          });
          const prior = requests.length;
          await chat
            .getSnapshot()
            .resultChips?.submit({
              text,
              display: text,
              source: { text },
              sent,
              pause: vi.fn<() => void>(),
            });
          expect(check).toHaveBeenCalledOnce();
          expect(requests).toHaveLength(prior);
          check.mockRestore();
        }
      }
    } finally {
      await close();
    }
  },
  20000,
);

deliveryBaseline(
  (providers, children, inline, maxActive) =>
    openChat(providers, false, false, { inline, children, maxActive }),
  workerToolRound,
  latch,
);

it.each([true, false])(
  'launches and continues only through an addressed operator review (inline %s)',
  async (inline) => {
    const dir = join(cwd, '.relavium', 'agents');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'reader.agent.yaml'),
      [
        'id: reader',
        'provider: openai',
        'model: gpt-6.1-terra',
        'system_prompt: Check the supplied result.',
        'tools: [list_agents]',
        'limits: {max_turns: 6, max_tool_turns: 4}',
      ].join('\n'),
    );
    const turns: LlmRequest[] = [];
    const reviews: string[] = [];
    let allow = false;
    let prior: string[] = [];
    const root = {
      ...scriptedResolver([textTurn('parent response'), textTurn('second response')], 'openai'),
      captureConnection: () => () => true,
    };
    const children = scriptedResolver(
      [
        workerToolRound(['one', 'list_agents', {}]),
        workerToolRound(['two', 'list_agents', {}]),
        textTurn('worker response'),
        textTurn('next response'),
      ],
      'openai',
      (request) => turns.push(request),
    );
    const { handler, persister, built, chat, close } = await openChat(
      root,
      false,
      false,
      {
        inline,
        shortChat: true,
        rootTools: ['invoke_agent', 'delegation_control', 'delegation_status', 'list_agents'],
        children,
        review: (question) => {
          prior.push(...(question.details ?? []));
          if (question.allow === 'next') return Promise.resolve('allow');
          reviews.push(prior.join(' '));
          prior = [];
          return Promise.resolve(allow ? 'allow' : 'deny');
        },
      },
      true,
    );
    try {
      persister.start();
      built.session.start();
      const request = '/spawn reader Compare changed files';
      await handler.processLine(request);
      expect(reviews).toHaveLength(1);
      expect(reviews[0]).toContain('Compare changed files');
      expect(reviews[0]).toContain('parent');
      expect(turns).toHaveLength(0);
      expect(handler.delegationHost?.list()).toHaveLength(0);
      allow = true;
      await handler.processLine(request);
      await vi.waitFor(() => expect(handler.delegationHost?.list()[0]?.status).toBe('completed'), {
        timeout: 3000,
      });
      const id = handler.delegationHost?.list()[0]?.id;
      if (!id) throw new Error('Missing worker');
      await vi.waitFor(() => expect(chat.getSnapshot().state.status).not.toBe('running'));
      expect(reviews).toHaveLength(2);
      expect(reviews[1]).toMatch(/Turns 6 . Tool rounds per turn 4/u);
      expect(turns).toHaveLength(3);
      await handler.processLine('/tell ' + id + ' Check the last row');
      expect(reviews[2]).toContain(id);
      expect(reviews[2]).toMatch(/Turns 6 . Tool rounds per turn 4/u);
      await vi.waitFor(() => expect(turns).toHaveLength(4));
      expect(JSON.stringify(turns[3]?.messages)).toContain('Check the last row');
      expect(handler.delegationHost?.list()).toHaveLength(1);
      const receipts = chat
        .getSnapshot()
        .state.transcript.filter((entry) => entry.role === 'notice' && entry.agentActivity)
        .map((entry) => entry.text);
      expect(receipts).toContain('Starting ' + id + ' · /activity');
      expect(receipts).toContain('Sent to ' + id + ' · /activity');
      expect(JSON.stringify(store.loadMessages(built.sessionId))).not.toContain('/spawn reader');
    } finally {
      await close();
    }
  },
);

it.each(
  [true, false].flatMap((inline) => [true, false].map((corrected) => ({ inline, corrected }))),
)(
  'compares local verification with a single high-effort task choice (inline $inline, corrected $corrected)',
  async ({ inline, corrected }) => {
    const model = 'gpt-5.4';
    const excluded = 'gpt-5.4-mini';
    const cap = 1_000_000_000;
    const premise = {
      member: 'rules',
      version: 'v1',
      profile: 'local',
      subject: 'duration',
      unit: 's',
      clause: 'local duration < 10 s',
    };
    const { clause: span, ...fields } = premise;
    const wrong = { ...fields, span, operator: '<=', threshold: 10, passes: true };
    const expected = { ...fields, span, operator: '<', threshold: 10, passes: false };
    const packet = JSON.stringify({ premise, probe: 10, disputed: wrong });
    const workers: LlmRequest[] = [];
    const parents: LlmRequest[] = [];
    const inquire = (id: string) =>
      workerToolRound([
        id,
        'delegation_status',
        {
          view: 'models',
          inquiry: { purpose: 'worker', tools: false, effort: 'high', review: true },
        },
      ]);
    const scripts = [inquire('discover'), inquire('select')];
    const parent = scriptedResolver(scripts, 'openai', (request) => {
      parents.push(request);
      if (parents.length !== 3) return;
      const item = toolOutput(request, 'select');
      const result = item?.type === 'tool_result' ? item.result : undefined;
      const models: unknown[] =
        result && typeof result === 'object' && 'models' in result && Array.isArray(result.models)
          ? result.models
          : [];
      expect(models).toEqual([expect.objectContaining({ model })]);
      const option = models[0];
      if (!option || typeof option !== 'object' || !('choice' in option))
        throw new Error('No approved reviewer');
      scripts.push(
        workerToolRound([
          'check',
          'delegate_task',
          {
            name: 'Boundary',
            task: packet,
            tools: [],
            choice: { key: option.choice, effort: 'high' },
          },
        ]),
        textTurn('Started'),
        textTurn('Reviewed'),
      );
    });
    const refresh = vi.fn(() => Promise.reject(new Error('Unexpected network access')));
    const { built, chat, handler, close, persister } = await openChat(
      parent,
      false,
      true,
      {
        inline,
        spending: cap,
        children: scriptedResolver(
          [textTurn(JSON.stringify(corrected ? expected : wrong))],
          'openai',
          (request) => workers.push(request),
        ),
      },
      true,
      {
        boundModel: 'gpt-6.1-terra',
        refresh,
        refreshIfStale: refresh,
        refreshNative: refresh,
        load: () => ({
          entries: [model, excluded].map((modelId) => ({
            provider: 'openai',
            modelId,
            displayName: modelId,
            available: true,
            effortTiers: ['high'],
            priceKnown: true,
            pricingSource: 'catalog',
            pricing: priceModel(modelId),
            deprecated: false,
          })),
          refreshedAt: undefined,
        }),
        changePreference: () => 'invalid',
        captureConnection: () => () => true,
      },
    );
    try {
      persister.start();
      built.session.start();
      const costs = () => store.loadSessionCostBreakdown(built.sessionId);
      // A host-side check needs neither an independent reader nor a new grant.
      expect(checkReviewLimit(premise, 10, wrong)).toEqual({ state: 'contradicted' });
      expect(checkReviewLimit(premise, 10, expected)).toMatchObject({
        state: 'verified',
        passes: false,
      });
      expect(costs().totalCostMicrocents).toBe(0);
      expect(workers).toHaveLength(0);
      expect(parents).toHaveLength(0);
      expect(priceModel(excluded).inputPerMtokMicrocents).toBeLessThan(
        priceModel(model).inputPerMtokMicrocents,
      );
      const consent = vi.spyOn(chat, 'requestInstructionConsent').mockImplementation((request) => {
        const review = request.modelReview;
        if (!review) throw new Error('Missing review');
        const selected = review.options.findIndex((option) => option.title === model);
        expect(selected).toBeGreaterThanOrEqual(0);
        expect(review.options.some((option) => option.title === excluded)).toBe(true);
        review.decision([selected], parents.length === 1 ? 'discover' : 'task', 'high');
        return Promise.resolve('approve');
      });
      await handler.processLine('Check the local duration rule independently. ' + packet);
      expect(consent).toHaveBeenCalledTimes(2);
      expect(workers).toHaveLength(1);
      expect(workers[0]).toMatchObject({ model, reasoningEffort: 'high' });
      expect(JSON.stringify(workers[0]?.messages)).toContain('local duration < 10 s');
      expect(refresh).not.toHaveBeenCalled();
      const reader = handler.delegationHost?.list()[0];
      const tree = handler.reports?.activity?.delegations?.operator;
      if (!tree || !reader) throw new Error('Missing reviewer');
      await vi.waitFor(() => expect(tree.delivery?.(reader.id, 1)).toContain('frame saved'), {
        timeout: 3000,
      });
      expect(tree.attempts?.(reader.id)).toMatchObject([
        { effort: 'high', model, provider: 'openai', revision: 1 },
      ]);
      expect(tree.choices?.inspect()).toHaveLength(0);
      expect(tree.attachment?.preview(reader.id, 1, 'handoff')).toHaveProperty('reason');
      const report = tree.result(reader.id);
      if (report.status !== 'ok' || !report.result || report.truncated)
        throw new Error('Incomplete reviewer response');
      const actual: unknown = JSON.parse(report.result);
      expect(checkReviewLimit(premise, 10, actual)).toEqual(
        corrected
          ? { state: 'verified', operator: '<', threshold: 10, passes: false }
          : { state: 'contradicted' },
      );
      // The scripted requests each return ten input and five output tokens.
      const expectedCost = (id: string) => {
        const rate = priceModel(id);
        return Math.round(
          (rate.inputPerMtokMicrocents * 10 + rate.outputPerMtokMicrocents * 5) / 1_000_000,
        );
      };
      expect(parents).toHaveLength(5);
      const ledger = costs();
      expect(ledger.rows).toHaveLength(2);
      expect(ledger.rows.find((row) => row.model === model)).toMatchObject({
        callCount: 1,
        costMicrocents: expectedCost(model),
      });
      expect(ledger.rows.find((row) => row.model === 'gpt-6.1-terra')).toMatchObject({
        callCount: 5,
        costMicrocents: 5 * expectedCost('gpt-6.1-terra'),
      });
      expect(ledger.totalCostMicrocents).toEqual(
        expectedCost(model) + 5 * expectedCost('gpt-6.1-terra'),
      );
      expect(ledger.totalCostMicrocents).toBeLessThanOrEqual(cap);
      expect(ledger.coverage).toMatchObject({
        unverified: false,
        pendingInvocations: 0,
        unknownCalls: 0,
      });
    } finally {
      await close();
    }
  },
  12000,
);

it.each([
  { inline: true, peer: true },
  { inline: false, peer: true },
  { inline: false, peer: false },
])(
  'preserves independent work after retiring a nested question · inline $inline peer $peer',
  async ({ inline, peer }) => {
    const question = {
      questions: [
        {
          header: 'Path',
          question: 'Which way?',
          multiSelect: false,
          options: [
            { label: 'Left', description: 'First' },
            { label: 'Right', description: 'Second' },
          ],
        },
      ],
    };
    const ask = () => workerToolRound(['ask', 'ask_user', question]);
    const root: LlmRequest[] = [];
    const providers = scriptedResolver([ask(), textTurn('root summary')], 'openai', (request) =>
      root.push(request),
    );
    const base = scriptedResolver([], 'openai');
    const provider = base.resolveProvider('openai');
    if (!provider) throw Error('Missing test provider');
    const held = latch();
    const requests: string[] = [];
    const children: typeof base = {
      ...base,
      resolveProvider: () => ({
        ...provider,
        stream: async function* (request) {
          const last = JSON.stringify(request.messages.at(-1));
          requests.push(last);
          if (requests.length === 1)
            yield* workerToolRound(
              [
                'left',
                'delegate_task',
                {
                  name: 'Asker',
                  task: 'Need a direction',
                  context: 'leaf-question',
                  tools: ['ask_user'],
                },
              ],
              ...(peer
                ? [
                    [
                      'right',
                      'delegate_task',
                      {
                        name: 'Reader',
                        task: 'Return a finding',
                        context: 'leaf-independent',
                        tools: [],
                      },
                    ] satisfies [string, string, unknown],
                  ]
                : []),
            );
          else if (last.includes('leaf-question')) yield* ask();
          else if (last.includes('leaf-independent')) {
            await held.promise;
            yield* textTurn('Reader independent finding');
          } else if (last.includes('Which way?')) yield* ask();
          else if (last.includes('Reader independent finding'))
            yield* textTurn('Separate finding collected');
          else yield* textTurn('Collecting');
        },
      }),
    };
    const { delegation, built, persister, handler, chat, close } = await openChat(
      providers,
      false,
      false,
      { inline, questions: true, children, maxActive: 3 },
    );
    try {
      persister.start();
      built.session.start();
      const launch = await delegation.delegates.delegateTask({
        name: 'Lead',
        task: 'Coordinate',
        tools: ['ask_user', 'delegate_task', 'delegation_control'],
      });
      if (launch.status !== 'accepted') throw Error(launch.reason);
      const tree = handler.reports?.activity?.delegations?.operator;
      if (!tree) throw Error('Missing tree');
      const status = () => tree.snapshot().workers.map((w) => [w.name, w.status]);
      await vi.waitFor(() => expect(chat.getSnapshot().question).toBeDefined(), { timeout: 3000 });
      const asker = tree.snapshot().workers.find((w) => w.name === 'Asker');
      const stop = asker && tree.previewStop(asker.id);
      if (!stop) throw Error('Missing stop');
      expect(tree.confirmStop(stop)).toBe('requested');
      await vi.waitFor(() => expect(chat.getSnapshot().question).toBeUndefined());
      held.resolve();
      if (peer)
        await vi.waitFor(() => expect(status()).toContainEqual(['Reader', 'completed']), {
          timeout: 2000,
        });
      await vi.waitFor(
        () => expect(status()).toContainEqual(['Lead', peer ? 'completed' : 'failed']),
        { timeout: 2000 },
      );
      expect(requests.filter((s) => s.includes('Which way?'))).toHaveLength(1);
      expect(requests.filter((s) => s.includes('Reader independent finding'))).toHaveLength(
        peer ? 1 : 0,
      );
      expect(
        root.filter((r) => JSON.stringify(r.messages.at(-1)).includes('Which way?')),
      ).toHaveLength(1);
    } finally {
      held.resolve();
      await close();
    }
  },
);

it.each(['question', 'stream', 'delayed stream'] as const)(
  'stops one chat during a %s and settles its late charge without closing the other root',
  async (stage) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const base = scriptedResolver([], 'openai');
    const provider = base.resolveProvider('openai');
    if (!provider) throw Error('Missing provider');
    const held = latch();
    const unrelated = latch();
    const inFlight: LlmRequest[] = [];
    const completed: string[] = [];
    const rootRequests: LlmRequest[] = [];
    const ask = () =>
      workerToolRound([
        'ask',
        'ask_user',
        {
          questions: [
            {
              header: 'Path',
              question: 'Which way?',
              multiSelect: false,
              options: [
                { label: 'Left', description: 'First' },
                { label: 'Right', description: 'Second' },
              ],
            },
          ],
        },
      ]);
    const descriptors = new Map<string, number>();
    const closed: string[] = [];
    const open = (name: 'first' | 'second') =>
      openChat(
        scriptedResolver(
          name === 'first' ? [ask()] : [textTurn('Collected')],
          'openai',
          (request) => {
            if (name === 'second') rootRequests.push(request);
          },
        ),
        false,
        false,
        {
          inline: name === 'first',
          namespace: name,
          childBuilder: async (options) => {
            const built = await buildChatSession(options);
            const path = join(cwd, name);
            const fd = openSync(path, 'wx');
            descriptors.set(name, fd);
            return {
              ...built,
              closeOutputStore: async () => {
                await built.closeOutputStore?.();
                closed.push(name);
                closeSync(fd);
                descriptors.delete(name);
                rmSync(path);
              },
            };
          },
          questions: true,
          children: {
            ...base,
            resolveProvider: () => ({
              ...provider,
              stream: async function* (request) {
                inFlight.push(request);
                try {
                  if (name === 'second') {
                    await unrelated.promise;
                    yield* textTurn('Other finding');
                  } else if (stage === 'question') {
                    yield* ask();
                  } else {
                    yield { type: 'text_delta', text: 'partial' };
                    await held.promise;
                    yield stop();
                  }
                } finally {
                  completed.push(name);
                }
              },
            }),
          },
        },
      );
    const first = await open('first');
    const second = await open('second');
    const finished = vi.fn();
    const detach = second.built.handle.subscribe((event) => {
      if (event.type === 'session:turn_completed') finished();
    });
    try {
      for (const root of [first, second]) {
        root.persister.start();
        root.built.session.start();
        const result = await root.delegation.delegates.delegateTask({
          name: 'Reader',
          task: 'Inspect',
          tools: ['ask_user'],
        });
        expect(result.status).toBe('accepted');
        await vi.waitFor(() => expect(inFlight).toHaveLength(root === first ? 1 : 2));
      }
      if (stage === 'question')
        await vi.waitFor(() => expect(first.chat.getSnapshot().question).toBeDefined());
      expect(second.chat.getSnapshot().question).toBeUndefined();
      const usage = first.built.delegatedUsage;
      const owner = usage?.bindChild?.({ workerId: 'late', childRunId: 'late-reader' });
      if (!usage || !owner) throw Error('Missing first ledger');
      const model = first.built.agent.model;
      const invocation = await usage.begin(
        { model, nodeId: 'reader', round: 0, chainAttempt: 1 },
        { owner, assignment: 1 },
      );
      const receipt = {
        model,
        nodeId: 'reader',
        invocation,
        attemptNumber: 1,
        inputTokens: 17,
        outputTokens: 11,
        costMicrocents: 12345,
        priced: true,
      };
      const stopping = first.handler.closeDelegations();
      first.built.session.cancel();
      await vi.waitFor(() => {
        if (stage === 'question') expect(first.chat.getSnapshot().question).toBeUndefined();
        else expect(inFlight[0]?.signal?.aborted).toBe(true);
      });
      expect(inFlight[1]?.signal?.aborted).toBe(false);
      let outstanding: number | undefined;
      if (stage === 'delayed stream') {
        await vi.advanceTimersByTimeAsync(3100);
        await stopping;
        const coverage = store.loadSessionCostBreakdown(first.built.sessionId).coverage;
        outstanding = coverage.pendingInvocations + coverage.unknownCalls;
      }
      held.resolve();
      await stopping;
      await vi.waitFor(() => expect(closed).toEqual(['first']));
      const fd = descriptors.get('second');
      if (fd === undefined) throw Error('Missing second descriptor');
      expect(fstatSync(fd).isFile()).toBe(true);
      expect(readdirSync(cwd)).toEqual(['second']);
      const total = () => store.loadSessionCostBreakdown(first.built.sessionId).totalCostMicrocents;
      const before = total();
      await usage.record(receipt);
      await usage.record(receipt);
      expect(total()).toBe(before + 12345);
      unrelated.resolve();
      await vi.waitFor(() => expect(finished).toHaveBeenCalledTimes(1));
      expect(rootRequests).toHaveLength(1);
      expect(JSON.stringify(rootRequests[0]?.messages)).toContain('Other finding');
      expect(inFlight).toHaveLength(2);
      const costs = createSessionUsageStore(client.db);
      const rows = (sessionId: string) => costs.loadChildCosts({ sessionId })?.rows;
      expect(
        rows(first.built.sessionId)?.find((r) => r.childRunId === owner.childRunId),
      ).toMatchObject({
        calls: 1,
        costMicrocents: 12345,
        pendingInvocations: 0,
      });
      const rate = priceModel(model);
      const paid = Math.round(
        (rate.inputPerMtokMicrocents * 10 + rate.outputPerMtokMicrocents * 5) / 1_000_000,
      );
      expect(paid).toBeGreaterThan(0);
      const one = { calls: 1, pendingInvocations: 0, costMicrocents: paid, unknownCalls: 0 };
      expect(
        rows(first.built.sessionId)?.filter((r) => r.childRunId !== owner.childRunId),
      ).toMatchObject([one]);
      expect(rows(second.built.sessionId)).toMatchObject([one]);
      expect(store.loadSessionCostBreakdown(second.built.sessionId).totalCostMicrocents).toBe(
        2 * paid,
      );
      expect(before).toBe((stage === 'question' ? 2 : 1) * paid);
      expect(total()).toBe(before + 12345);
      if (stage === 'delayed stream') expect(outstanding).toBe(2);
    } finally {
      held.resolve();
      unrelated.resolve();
      detach();
      try {
        await first.close();
        await second.close();
      } finally {
        for (const fd of descriptors.values()) closeSync(fd);
      }
    }
    expect(closed).toEqual(['first', 'second']);
    expect(descriptors.size).toBe(0);
    expect(completed).toEqual(['first', 'second']);
    expect(vi.getTimerCount()).toBe(0);
    expect(readdirSync(cwd)).toEqual([]);
    client.sqlite.close();
    expect(client.sqlite.open).toBe(false);
    expect(readdirSync(join(home, '.relavium'))).toEqual(['history.db']);
  },
);
