import { noInstructions } from '../instructions/options.js';
import type { ResolvedChatConfig } from '../config/resolve.js';
import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { loadChatConfig } from '../config/load.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { type ProviderResolver } from '../engine/providers.js';
import {
  buildChatSession as buildFreshSession,
  buildResumedChatSession as buildRestoredSession,
} from './session-host.js';
import {
  collectSubscribedSessionEvents,
  scriptedResolver,
  stop,
  textTurn,
} from './test-support.js';
import { createInMemoryEffectJournal } from '@relavium/core';

type RecordedEvents = { recordedEvents: ReturnType<typeof collectSubscribedSessionEvents> };
type FreshFixture = Awaited<ReturnType<typeof buildFreshSession>> &
  RecordedEvents & { receipts: unknown[] };
type RestoredFixture = Awaited<ReturnType<typeof buildRestoredSession>> & RecordedEvents;

// Unit hosts use an explicit reference allocator. Persistence integration tests use the real SQLite port.
export async function buildChatSession(
  opts: Parameters<typeof buildFreshSession>[0],
): Promise<FreshFixture> {
  const built = await buildFreshSession(opts);
  const receipts: unknown[] = [];
  let key = 0;
  built.attachEffectTurnAllocator(() => ++key);
  let invocationOrdinal = 0;
  built.attachUsageWriter({
    initialCoverage: () => ({
      coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      models: [],
      started: true,
      highWater: 0,
    }),
    begin: (draft) =>
      Promise.resolve(
        Object.freeze({
          producerId: 'unit-host',
          ordinal: ++invocationOrdinal,
          dispatchId: draft.nodeId,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        }),
      ),
    disposition: () => undefined,
    record: (draft) => {
      receipts.push(draft);
    },
  });
  return {
    ...built,
    get wiredTools() {
      return built.wiredTools;
    },
    receipts,
    recordedEvents: collectSubscribedSessionEvents(built.handle),
  };
}
export async function buildResumedChatSession(
  opts: Parameters<typeof buildRestoredSession>[0],
): Promise<RestoredFixture> {
  const built = await buildRestoredSession(opts);
  built.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));
  let key = 0;
  built.attachEffectTurnAllocator(() => ++key);
  let invocationOrdinal = 0;
  built.attachUsageWriter({
    initialCoverage: () => ({
      coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      models: [],
      started: true,
      highWater: 0,
    }),
    begin: (draft) =>
      Promise.resolve(
        Object.freeze({
          producerId: 'unit-host',
          ordinal: ++invocationOrdinal,
          dispatchId: draft.nodeId,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        }),
      ),
    disposition: () => undefined,
    record: () => undefined,
  });
  return {
    ...built,
    get wiredTools() {
      return built.wiredTools;
    },
    recordedEvents: collectSubscribedSessionEvents(built.handle),
  };
}

/** A tool-call turn that carries JSON args (the `toolUseTurn` helper sends none) — for read_file/write_file. */
export const callWithArgs = (id: string, name: string, args: unknown): StreamChunk[] => [
  { type: 'tool_call_start', id, name },
  { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
  { type: 'tool_call_end', id },
  stop('tool_use'),
];

/** A resolver whose provider records each request's advertised `tools` — for the advertise-filter assertion. */
export function capturingResolver(
  scripts: StreamChunk[][],
  onRequest?: (count: number) => void,
): {
  providers: ProviderResolver;
  requests: LlmRequest[];
} {
  const requests: LlmRequest[] = [];
  let call = 0;
  const provider: LlmProvider = {
    id: 'anthropic',
    supports: CHAT_TEXT_CAPABILITY_FLAGS,
    generate: () => {
      throw new Error('capturingResolver.generate is not used');
    },
    stream: (req) => {
      requests.push(req);
      onRequest?.(requests.length);
      const chunks = scripts[call++] ?? [];
      return (async function* () {
        await Promise.resolve();
        for (const c of chunks) yield c;
      })();
    },
  };
  return {
    providers: {
      resolveProvider: (id) => (id === 'anthropic' ? provider : undefined),
      keyFor: () => 'test-key',
    },
    requests,
  };
}

export const EMPTY_CHAT: ResolvedChatConfig = {
  defaultMode: 'ask',
  defaultModeSource: 'fallback',
  defaultModel: undefined,
  defaultProvider: undefined,
  fsScope: undefined,
  maxTurns: undefined,
  maxMessages: undefined,
  autoCompact: undefined,
  compactThreshold: undefined,
  maxCostMicrocents: undefined,
  maxTokens: undefined,
  onExceed: undefined,
  strictCostCap: false,
  allowedCommands: undefined,
  allowedCommandGlobs: undefined,
  reasoningEffort: undefined,
};

export function deterministicIds() {
  let tick = Date.parse('2026-06-25T00:00:00.000Z');
  return { now: () => tick++, uuid: () => 'sess-test-1' };
}

export async function build(
  overrides: Partial<Parameters<typeof buildChatSession>[0]> = {},
): Promise<FreshFixture> {
  const { now, uuid } = deterministicIds();
  const built = await buildChatSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: EMPTY_CHAT,
    agentRef: undefined,
    cwd: '/workspace',
    projectConfigDir: undefined,
    now,
    uuid,
    providers: scriptedResolver([textTurn('hello there')]),
    // `connectAgentMcp` REFUSES a stdio declaration when no gate was wired (ADR-0084 §1) — the optionality
    // that left four of the five entry points ungated. These cases are about host wiring, not consent, so the
    // default says so explicitly; a case about the gate itself overrides it.
    consentGate: () => Promise.resolve(new Map()),
    ...overrides,
  });
  // In production the persister attaches this once `history.db` is open. Attaching a REAL in-memory journal
  // here rather than leaving it unwired: MCP tools are tier 3 (ADR-0080), so the MCP tests below genuinely
  // dispatch effects, and the unwired port correctly refuses those — which would test the refusal instead of
  // the routing each test is about.
  built.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));
  return built;
}

export function workflowRoot(cwd: string, interactive = true) {
  const { startingMode } = createStartingModeRuntime(
    loadChatConfig({ cwd, home: cwd }),
    interactive,
  ).forBuild(cwd);
  return { requestContext: 'chat' as const, startingMode };
}
