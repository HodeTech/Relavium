import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { noInstructions } from '../instructions/options.js';
import type { StdioNativeLifetime } from '@relavium/mcp';
import type { NativeProcessController } from '../process/native-process-owner.js';
import { resolveStdioSpawn } from '../engine/mcp-consent.js';
import { createCliInvocation } from '../process/invocation.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { SessionWorkOwner } from './session-work-owner.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import {
  catalogModel,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  ownUsageEvidence,
  prepareOutputCapPlan,
} from '@relavium/llm';
import type { PreEgressInfo, ToolLiveEvent } from '@relavium/core';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

import {
  BudgetExceededError,
  BudgetPauseError,
  CommitmentDurabilityError,
  RunLoopInvariantError,
  ToolUnavailableError,
} from '@relavium/core';
import type { SessionStreamHandleEvent } from '@relavium/core';
import {
  buildServerToolDefs,
  McpAbortedError,
  raceDeadline,
  startMcpClient as realStartMcpClient,
  type McpClient,
  type McpConnection,
} from '@relavium/mcp';
import type { AbortSignalLike, Agent, AgentSessionRecord, SessionMessage } from '@relavium/shared';
import { beforeEach, describe, expect, expectTypeOf, it, onTestFinished, vi } from 'vitest';

import type { ResolvedChatConfig } from '../config/resolve.js';
import {
  createSessionOutputStore,
  SessionOutputStoreError,
  type SessionOutputStore,
} from '../engine/tool-host/session-output-store.js';
import { createMcpSecretResolver } from '../secrets/mcp-secret.js';
import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';

import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { loadChatConfig } from '../config/load.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { createChatModeControl } from '../commands/chat.js';
import { admitNestedAttempt } from '../engine/parent-budget.js';
import { createProviderResolver, type ProviderResolver } from '../engine/providers.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { wrapTranscript } from '../render/tui/chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import { ApprovalCache, nextMode } from './chat-mode.js';
import { AUTO_RISKS_VERSION, type ApprovalDecisionRecord, type ChatMode } from '@relavium/shared';
import { createFsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { createNodeGitReadCapability } from '../engine/tool-host/git-read.js';
import { createChatRequestContext } from './request-context-port.js';
import * as nativeMetadata from '../engine/tool-host/fs-native-metadata.js';
import { isCliError } from '../process/errors.js';
import { buildDefaultChatAgent, RECOGNISED_BUILT_IN_DEFINITIONS } from './default-agent.js';
import {
  ABORTED_EFFECT_ATTENTION_NOTICE,
  buildChatSession as buildFreshSession,
  buildGovernorWiring,
  chatAttemptDeadline,
  MAX_CHAT_ATTEMPT_TIMEOUT_MS,
  buildResumedChatSession as buildRestoredSession,
  swapAgentModel,
  withChatOutputDefault,
  type ChatBudgetWarning,
} from './session-host.js';
import {
  collectSubscribedSessionEvents,
  offlineResolution,
  scriptedProvider,
  scriptedResolver,
  stop,
  textTurn,
  toolUseTurn,
  unresolvedResolver,
} from './test-support.js';
import { errorRecoveryHint } from '../render/tui/chat-projection.js';
import { createInMemoryEffectJournal } from '@relavium/core';
import { createDelegationPort } from '../delegation/port.js';
import * as inlineWorkflow from './inline-workflow.js';
import { acceptanceStub } from './auto-acceptance.test-support.js';
import type { Announce } from '../popups/notifications.js';
import { AUTO_NEEDS_ACCEPTANCE_NOTICE, AUTO_WITHDRAWN_NOTICE } from './auto-risks-text.js';

// Unit hosts use an explicit reference allocator. Persistence integration tests use the real SQLite port.
async function buildChatSession(opts: Parameters<typeof buildFreshSession>[0]) {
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
async function buildResumedChatSession(opts: Parameters<typeof buildRestoredSession>[0]) {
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
const callWithArgs = (id: string, name: string, args: unknown): StreamChunk[] => [
  { type: 'tool_call_start', id, name },
  { type: 'tool_call_delta', id, argsJsonDelta: JSON.stringify(args) },
  { type: 'tool_call_end', id },
  stop('tool_use'),
];

/** A resolver whose provider records each request's advertised `tools` — for the advertise-filter assertion. */
function capturingResolver(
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

const EMPTY_CHAT: ResolvedChatConfig = {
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

function deterministicIds() {
  let tick = Date.parse('2026-06-25T00:00:00.000Z');
  return { now: () => tick++, uuid: () => 'sess-test-1' };
}

async function build(overrides: Partial<Parameters<typeof buildChatSession>[0]> = {}) {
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

function workflowRoot(cwd: string, interactive = true) {
  const { startingMode } = createStartingModeRuntime(
    loadChatConfig({ cwd, home: cwd }),
    interactive,
  ).forBuild(cwd);
  return { requestContext: 'chat' as const, startingMode };
}

describe('buildChatSession', () => {
  it('only an interactive root with a delegation port can own workflow tools', async () => {
    const without = await build();
    expect(without.wiredTools).not.toContain('delegate_task');
    expect(without.wiredTools).not.toContain('invoke_agent');
    expect(without.wiredTools).not.toContain('author_workflow');
    expect(without.wiredTools).not.toContain('run_workflow');
    expect(without.workflows).toBeUndefined();

    const delegation = createDelegationPort().delegates;
    for (const scenario of [
      { delegation },
      { ...workflowRoot('/workspace', false), delegation },
      { ...workflowRoot('/workspace'), requestContext: 'none' as const, delegation },
      { ...workflowRoot('/workspace'), oneShot: true, delegation },
    ]) {
      const other = await build(scenario);
      expect(other.wiredTools).not.toContain('save_agent');
      expect(other.wiredTools).not.toContain('run_workflow');
      expect(other.wiredTools).not.toContain('author_workflow');
      expect(other.workflows).toBeUndefined();
      expect(other.inlineWorkflows).toBeUndefined();
    }
    const withDelegation = await build({
      ...workflowRoot('/workspace'),
      delegation: {
        invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'no catalog' }),
        listAgents: () => Promise.resolve([]),
        delegateTask: (spec) => Promise.resolve({ status: 'refused', reason: spec.name }),
        delegationStatus: () => Promise.resolve([]),
        delegationControl: () => Promise.resolve({ status: 'refused', reason: 'none' }),
        saveAgent: () => Promise.resolve({ status: 'refused', reason: 'none' }),
      },
    });
    expect(withDelegation.wiredTools).toEqual(
      expect.arrayContaining([
        'list_agents',
        'invoke_agent',
        'delegate_task',
        'delegation_status',
        'delegation_control',
        'author_workflow',
        'run_workflow',
      ]),
    );
    expect(withDelegation.wiredTools).not.toContain('save_agent');
    expect(withDelegation.workflows?.queue).toBeDefined();
    expect(withDelegation.inlineWorkflows).toBeDefined();
  });

  it('records an inline workflow egress in the parent ledger and governor', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-inline-accounting-'));
    const yaml = `schema_version: '1.0'
workflow:
  id: inline-accounting
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Review the supplied description.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: review, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
`;
    try {
      const built = await build({
        cwd: base,
        operatorHomeDir: base,
        chat: { ...EMPTY_CHAT, maxCostMicrocents: 10_000_000, onExceed: 'fail' },
        providers: scriptedResolver([
          callWithArgs('call-inline', 'run_workflow', { yaml }),
          textTurn('the inline answer'),
          textTurn('parent summary'),
        ]),
        ...workflowRoot(base),
        delegation: {
          invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'no catalog' }),
          listAgents: () => Promise.resolve([]),
          delegateTask: (spec) => Promise.resolve({ status: 'refused', reason: spec.name }),
          delegationStatus: () => Promise.resolve([]),
          delegationControl: () => Promise.resolve({ status: 'refused', reason: 'none' }),
          saveAgent: () => Promise.resolve({ status: 'refused', reason: 'none' }),
        },
      });
      const recorded: {
        nodeId: string;
        costMicrocents: number;
        model: string;
        cumulative: number;
        unattributedModel?: true;
        invocation?: import('@relavium/shared').UsageInvocation;
      }[] = [];
      const begins: {
        nodeId: string;
        invocation: import('@relavium/shared').UsageInvocation;
      }[] = [];
      let ordinal = 0;
      built.attachUsageWriter({
        initialCoverage: () => ({
          coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
          models: [],
          started: true,
          highWater: 0,
        }),
        begin: (draft) => {
          const invocation = Object.freeze({
            producerId: 'unit-host',
            ordinal: ++ordinal,
            dispatchId: draft.nodeId,
            round: draft.round,
            chainAttempt: draft.chainAttempt,
          });
          begins.push({ nodeId: draft.nodeId, invocation });
          return Promise.resolve(invocation);
        },
        disposition: () => undefined,
        record: (draft, cumulative) => {
          recorded.push({
            nodeId: draft.nodeId,
            costMicrocents: draft.costMicrocents,
            model: draft.model,
            cumulative,
            ...(draft.unattributedModel === true ? { unattributedModel: true } : {}),
            ...(draft.invocation === undefined ? {} : { invocation: draft.invocation }),
          });
        },
      });
      built.session.start();
      await built.session.sendMessage('run the workflow');
      const inline = recorded.filter((row) => row.nodeId.startsWith('inline:'));
      expect(inline).not.toHaveLength(0);
      expect(inline.every((row) => row.model === 'claude-sonnet-4-6')).toBe(true);
      expect(inline.every((row) => row.unattributedModel === true)).toBe(true);
      const inlineCost = inline.reduce((sum, row) => sum + row.costMicrocents, 0);
      expect(inlineCost).toBeGreaterThan(0);
      // Successive inline rows carry a running total, not just their own charge.
      for (let index = 1; index < inline.length; index += 1) {
        expect(inline[index]?.cumulative).toBeGreaterThan(inline[index - 1]?.cumulative ?? 0);
      }
      // The governor's realized total must be exactly the ledger's additive rows, parent rows included:
      // a duplicate inline charge or a missing parent charge breaks this equality.
      const ledgerTotal = recorded.reduce((sum, row) => sum + row.costMicrocents, 0);
      expect(built.governor?.realizedCostMicrocents).toBe(ledgerTotal);
      // The inline attempt's pending receipt is the one its realized row uses: no second parent allocation.
      const inlineBegins = begins.filter((row) => row.nodeId.startsWith('inline:'));
      expect(inlineBegins).toHaveLength(1);
      expect(inline[0]?.invocation).toBe(inlineBegins[0]?.invocation);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('keeps sibling receipts independent when an uncorrelated charge arrives for the same node', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-inline-siblings-'));
    const node = { nodeId: 'review', model: 'claude-sonnet-4-6' };
    const first = { producerId: 'run-one', ordinal: 1, dispatchId: 'a', round: 1, chainAttempt: 1 };
    const sibling = { ...first, producerId: 'run-two' };
    const charge = { ...node, inputTokens: 5, outputTokens: 2, priced: true, costMicrocents: 10 };
    const inline = vi
      .spyOn(inlineWorkflow, 'runInlineWorkflow')
      .mockImplementationOnce(async (input) => {
        await input.onUsagePending?.({ ...node, invocation: first });
        await input.onUsagePending?.({ ...node, invocation: sibling });
        await input.onCost?.(charge);
        await input.onCost?.({ ...charge, invocation: first });
        await input.onCost?.({ ...charge, invocation: sibling });
        return { status: 'failed', reason: 'fixture' };
      });
    try {
      const built = await build({
        cwd: base,
        operatorHomeDir: base,
        providers: scriptedResolver([
          callWithArgs('call-inline', 'run_workflow', { yaml: 'fixture' }),
          textTurn('summary'),
        ]),
        ...workflowRoot(base),
        delegation: createDelegationPort().delegates,
      });
      built.session.start();
      await built.session.sendMessage('Run the workflow.');
      // The parent turn is receipt one. Both pending children keep their
      // own receipts, and the charge without an invocation gets a fresh one.
      expect(built.receipts).toMatchObject([
        { invocation: { ordinal: 1 } },
        { nodeId: 'inline:review', invocation: { ordinal: 4 } },
        { nodeId: 'inline:review', invocation: { ordinal: 2 }, inlineUsageInvocation: first },
        { nodeId: 'inline:review', invocation: { ordinal: 3 }, inlineUsageInvocation: sibling },
        { invocation: { ordinal: 5 } },
      ]);
      built.session.cancel();
      await built.whenHostSafeToClose();
      await built.closeOutputStore?.();
      await built.closeMcp?.();
    } finally {
      inline.mockRestore();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('records an inline run’s conservative commitment in the parent governor and writer', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-inline-commitment-'));
    const yaml = `schema_version: '1.0'
workflow:
  id: inline-commitment
  agents:
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Review the supplied description.
      tools: []
  nodes:
    - { id: start, type: input }
    - { id: review, type: agent, agent_ref: reviewer }
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
`;
    try {
      const commitmentTurn: StreamChunk[] = [
        { type: 'text_delta', text: 'no usage here' },
        {
          type: 'stop',
          stopReason: 'stop',
          usage: ownUsageEvidence({ kind: 'missing', reason: 'not_reported' }),
        },
      ];
      const built = await build({
        cwd: base,
        operatorHomeDir: base,
        chat: { ...EMPTY_CHAT, maxCostMicrocents: 10_000_000, onExceed: 'fail' },
        providers: scriptedResolver([
          callWithArgs('call-inline', 'run_workflow', { yaml }),
          commitmentTurn,
          textTurn('parent summary'),
        ]),
        ...workflowRoot(base),
        delegation: {
          invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'no catalog' }),
          listAgents: () => Promise.resolve([]),
          delegateTask: (spec) => Promise.resolve({ status: 'refused', reason: spec.name }),
          delegationStatus: () => Promise.resolve([]),
          delegationControl: () => Promise.resolve({ status: 'refused', reason: 'none' }),
          saveAgent: () => Promise.resolve({ status: 'refused', reason: 'none' }),
        },
      });
      const commitments: { model: string; estimateMicrocents: number }[] = [];
      built.governor?.attachConservativeWriter((commitment) => {
        commitments.push(commitment);
        return Promise.resolve();
      });
      const dispositions: {
        nodeId: string;
        disposition: import('@relavium/shared').UsageDisposition;
      }[] = [];
      const inlineRecords: string[] = [];
      let ordinal = 0;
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
              ordinal: ++ordinal,
              dispatchId: draft.nodeId,
              round: draft.round,
              chainAttempt: draft.chainAttempt,
            }),
          ),
        disposition: (draft) => {
          dispositions.push({ nodeId: draft.nodeId, disposition: draft.disposition });
        },
        record: (draft) => {
          inlineRecords.push(draft.nodeId);
        },
      });
      built.session.start();
      await built.session.sendMessage('run the workflow');
      expect(built.inlineWorkflows?.list()[0]?.costComplete).toBe(false);
      expect(commitments).toHaveLength(1);
      expect(commitments[0]?.model).toBe('claude-sonnet-4-6');
      expect(commitments[0]?.estimateMicrocents).toBeGreaterThan(0);
      expect(built.governor?.conservativeState().microcents).toBe(
        commitments[0]?.estimateMicrocents,
      );
      expect(
        dispositions.some(
          (entry) => entry.nodeId.startsWith('inline:') && entry.disposition.kind === 'incomplete',
        ),
      ).toBe(true);
      expect(inlineRecords.some((nodeId) => nodeId.startsWith('inline:'))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  const replayModes: readonly ChatMode[] = ['ask', 'plan', 'accept-edits', 'auto'];
  it.each(replayModes)(
    'replays the ordinary verification loop and its intervening edit in %s',
    async (mode) => {
      const repo = mkdtempSync(join(tmpdir(), 'relavium-auto-replay-'));
      try {
        execFileSync('git', ['init', '-q', '--initial-branch=development'], { cwd: repo });
        execFileSync(
          'git',
          [
            '-c',
            'user.email=fixture@example.invalid',
            '-c',
            'user.name=Fixture',
            '-c',
            'commit.gpgsign=false',
            'commit',
            '--allow-empty',
            '-qm',
            'baseline',
          ],
          { cwd: repo },
        );
        for (const interleaved of [false, true]) {
          const steps = [
            { id: 'read_file', args: { path: 'src/cart.ts' }, action: 'read' },
            { id: 'search_files', args: { pattern: 'cart' }, action: 'read' },
            { id: 'git_inspect', args: { op: 'log' }, action: 'read' },
            { id: 'git_inspect', args: { op: 'diff' }, action: 'read' },
            {
              id: 'edit_file',
              args: { path: 'src/cart.ts', old_string: 'a', new_string: 'b' },
              action: 'write',
            },
            {
              id: 'edit_file',
              args: { path: 'src/cart.test.ts', old_string: 'a', new_string: 'b' },
              action: 'write',
            },
            { id: 'run_command', args: { command: 'pnpm', args: ['test'] }, action: 'process' },
            ...(interleaved
              ? [
                  {
                    id: 'edit_file',
                    args: { path: 'src/cart.ts', old_string: 'b', new_string: 'c' },
                    action: 'write',
                  },
                ]
              : []),
            {
              id: 'run_command',
              args: { command: 'pnpm', args: ['run', 'lint'] },
              action: 'process',
            },
            {
              id: 'run_command',
              args: { command: 'pnpm', args: ['run', 'typecheck'] },
              action: 'process',
            },
            {
              id: 'run_command',
              args: { command: 'pnpm', args: ['add', 'fixture'] },
              action: 'process',
            },
            {
              id: 'run_command',
              args: { command: 'curl', args: ['https://example.invalid'] },
              action: 'process',
            },
            { id: 'run_command', args: { command: 'rm', args: ['src/old.ts'] }, action: 'process' },
          ];
          const spawn = vi.fn(() =>
            Promise.resolve({ exitCode: 0, stdout: '', stderr: '', durationMs: 1 }),
          );
          const built = await build({
            cwd: repo,
            providers: scriptedResolver(
              steps.flatMap(({ id, args }, index) => [
                callWithArgs('call-' + String(index), id, args),
                textTurn('checked'),
              ]),
            ),
            toolHost: {
              fs: {
                readFile: () =>
                  Promise.resolve({
                    content: 'a',
                    mimeType: 'text/plain',
                    sizeBytes: 1,
                    lastModified: 'fixture',
                  }),
                writeFile: () => Promise.reject(new Error('Expected the prepared write')),
                listDirectory: () => Promise.resolve({ entries: [] }),
                searchFiles: () =>
                  Promise.resolve({
                    matches: [],
                    stats: {
                      entriesVisited: 0,
                      filesScanned: 0,
                      bytesScanned: 0,
                      skippedBinary: 0,
                      skippedOversize: 0,
                      unreadable: 0,
                      incomplete: false,
                    },
                  }),
                prepareWrite: (request) =>
                  Promise.resolve({
                    path: request.path,
                    before: 'a',
                    after: 'b',
                    execute: () => Promise.resolve({ path: request.path, bytesWritten: 1 }),
                    release: () => undefined,
                  }),
              },
              git: createNodeGitReadCapability({
                workspaceDir: repo,
                fsPolicy: createFsPathPolicy({ workspaceDir: repo }),
              }),
              process: {
                spawn,
                prepareCommand: () =>
                  Promise.resolve({
                    facts: { cwd: repo, executableTrusted: true, operands: 'admitted' },
                    dispatch: spawn,
                  }),
              },
            },
          });
          const approvals: ApprovalDecisionRecord[] = [];
          const prompt = vi.fn<import('./chat-mode.js').ApprovalPrompt>(
            (_request, _cache, _signal, _live, facts, presentation) => {
              presentation?.onShown();
              return Promise.resolve({
                outcome: 'approve',
                scope: facts?.offers.kind === 'verify' ? 'kind' : 'once',
              });
            },
          );
          applyChatMode(
            makeChatModeEnv({
              session: built.session,
              tools: built.tools,
              workspaceDir: repo,
              commandPaths: undefined,
              reviewer: undefined,
              instructionFloor: undefined,
              autoAcceptance: acceptanceStub().acceptance,
              commandSessionGrants: true,
              prompt,
              decisionLog: {
                turnIndex: () => built.session.completedTurnCount,
                enqueue: (row) => {
                  approvals.push(row);
                },
              },
            }),
            mode,
          );
          built.session.start();
          for (const [index] of steps.entries())
            await built.session.sendMessage('replay step ' + String(index + 1));
          built.session.cancel();
          const events = await built.recordedEvents;
          const oldCards = steps.filter(
            ({ action }) =>
              mode !== 'plan' && (action === 'process' || (action === 'write' && mode === 'ask')),
          ).length;
          const before = mode === 'plan' ? 0 : mode === 'ask' ? (interleaved ? 9 : 8) : 6;
          // `auto` acts on its own (ADR-0174): none of these commands is a hard stop, so not one card is raised, where it used to ask for the six
          const after =
            mode === 'plan' || mode === 'auto'
              ? 0
              : mode === 'ask'
                ? interleaved
                  ? 8
                  : 6
                : interleaved
                  ? 5
                  : 4;
          expect(oldCards).toBe(before);
          expect(prompt).toHaveBeenCalledTimes(after);
          expect(approvals.filter((row) => row.latencyMs !== null)).toHaveLength(after);
          expect(approvals).toHaveLength(steps.length - 4);
          const write = [null, mode === 'ask' ? 'once' : 'auto_pass', mode === 'ask'];
          // in `auto` every row is `auto_pass` and none waited for a person (no latency): the grant and the live-verify window are not consulted
          const verifyAsked = mode === 'auto' ? ['C1', 'auto_pass', false] : ['C1', 'kind', true];
          const verifyLive = mode === 'auto' ? verifyAsked : ['C1', 'kind', false];
          const tail = mode === 'auto' ? ['auto_pass', false] : ['once', true];
          expect(
            approvals.map(({ commandClass, scope, latencyMs }) => [
              commandClass,
              scope,
              latencyMs !== null,
            ]),
          ).toEqual(
            mode === 'plan'
              ? [null, null, 'C1', ...(interleaved ? [null] : []), 'C1', 'C1', 'C3', 'C3', 'F'].map(
                  (classification) => [classification, 'once', false],
                )
              : [
                  write,
                  write,
                  verifyAsked,
                  ...(interleaved ? [write] : []),
                  interleaved ? verifyAsked : verifyLive,
                  verifyLive,
                  ['C3', ...tail],
                  ['C3', ...tail],
                  ['F', ...tail],
                ],
          );
          expect(approvals.map(({ answer, denialClass }) => [answer, denialClass])).toEqual(
            approvals.map(() => (mode === 'plan' ? ['reject', 'mode'] : ['approve', null])),
          );
          expect(spawn).toHaveBeenCalledTimes(mode === 'plan' ? 0 : 6);
          expect(
            events.filter(
              (event) =>
                event.type === 'agent:tool_result' &&
                (event.toolId === 'git_inspect' ||
                  event.toolId === 'search_files' ||
                  event.toolId === 'read_file') &&
                event.success,
            ),
          ).toHaveLength(4);
        }
      } finally {
        rmSync(repo, { recursive: true, force: true });
      }
    },
  );

  it('requires an explicit context policy on both builder ports', () => {
    type ContextChoice = { readonly requestContext: 'chat' | 'none' };
    expectTypeOf<
      Pick<Parameters<typeof buildFreshSession>[0], 'requestContext'>
    >().toEqualTypeOf<ContextChoice>();
    expectTypeOf<
      Pick<Parameters<typeof buildRestoredSession>[0], 'requestContext'>
    >().toEqualTypeOf<ContextChoice>();
  });

  it('reports the applied short cache lifetime once per chat with a one-hour preference', async () => {
    const requests: LlmRequest[] = [];
    const notices: string[] = [];
    const built = await build({
      requestContext: 'chat',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, promptCache: { mode: 'auto', ttl: '1h' } },
      onRequestContextSent: (notice) => {
        notices.push(notice);
      },
      providers: scriptedResolver([textTurn('one'), textTurn('two')], 'anthropic', (request) =>
        requests.push(request),
      ),
    });
    built.session.start();
    await built.session.sendMessage('first');
    await built.session.sendMessage('second');
    built.session.cancel();
    expect(requests.map((request) => request.cache)).toEqual([
      { enabled: true },
      { enabled: true },
    ]);
    expect(notices).toEqual([
      'Workspace context sent · /cost',
      'Cache lifetime: 5m (the 1h setting is not priced yet)',
    ]);
  });

  const reportPath = process.env['RELAVIUM_CONTEXT_HOST_REPORT'];
  it.skipIf(reportPath === undefined)(
    'records environment and paired build timings',
    async () => {
      if (reportPath === undefined) throw new Error('A report destination is required');
      const environment: number[] = [];
      const deltas: number[] = [];
      const builds: Record<'chat' | 'none', number[]> = { chat: [], none: [] };
      for (let index = 0; index < 200; index++) {
        const started = performance.now();
        createChatRequestContext(process.cwd(), Date.now);
        environment.push(performance.now() - started);
        const elapsed = { chat: 0, none: 0 };
        const order = index % 2 === 0 ? (['none', 'chat'] as const) : (['chat', 'none'] as const);
        for (const requestContext of order) {
          const start = performance.now();
          const built = await build({ requestContext, cwd: process.cwd(), toolHost: {} });
          elapsed[requestContext] = performance.now() - start;
          builds[requestContext].push(elapsed[requestContext]);
          await built.whenHostSafeToClose();
        }
        deltas.push(elapsed.chat - elapsed.none);
      }
      const percentiles = (samples: number[]) => {
        const sorted = [...samples].sort((left, right) => left - right);
        return { p50: sorted[99], p95: sorted[189] };
      };
      writeFileSync(
        reportPath,
        JSON.stringify({
          samples: 200,
          environmentMs: percentiles(environment),
          chatMs: percentiles(builds.chat),
          noneMs: percentiles(builds.none),
          pairedDeltaMs: percentiles(deltas),
        }) + '\n',
      );
    },
    30_000,
  );

  it('keeps the trusted operator home private while exposing it only on the host result', async () => {
    const operatorHomeDir = '/private-operator-home-canary';
    const built = await build({ operatorHomeDir, toolHost: {} });
    expect(built.operatorHomeDir).toBe(operatorHomeDir);
    expect(built.context).not.toHaveProperty('operatorHomeDir');
    built.session.start();
    await built.session.sendMessage('hello');
    built.session.cancel();
    expect(JSON.stringify(await built.recordedEvents)).not.toContain(operatorHomeDir);
  });

  it('spills a real tool result and reads its opaque reference through the next model round', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-output-loop-home-'));
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-output-loop-workspace-'));
    const text = 'observed-source-'.repeat(5_000);
    writeFileSync(join(workspace, 'source.txt'), text);
    let calls = 0;
    let reference = '';
    let readBack = '';
    const provider: LlmProvider = {
      id: 'anthropic',
      supports: CHAT_TEXT_CAPABILITY_FLAGS,
      generate: () => {
        throw new Error('stream only');
      },
      stream: (request) => {
        const index = calls++;
        const results = request.messages
          .flatMap((message) => message.content)
          .filter((part) => part.type === 'tool_result');
        let chunks: StreamChunk[];
        if (index === 0) chunks = callWithArgs('source', 'read_file', { path: 'source.txt' });
        else if (index === 1) {
          const result = results.at(-1)?.result;
          if (typeof result !== 'string') throw new Error('expected a bounded source result');
          reference = /full output at (output:\/\/[a-f0-9-]+\/[a-f0-9-]+)/.exec(result)?.[1] ?? '';
          if (reference === '') throw new Error('missing scoped output reference');
          chunks = callWithArgs('output', 'read_file', {
            path: reference,
            range: { unit: 'bytes', start: 0, end: 128 },
          });
        } else if (index === 2) {
          const result = results.at(-1)?.result;
          if (
            typeof result !== 'object' ||
            result === null ||
            !('content' in result) ||
            typeof result.content !== 'string'
          )
            throw new Error('expected a ranged spill read');
          readBack = result.content;
          chunks = textTurn('done');
        } else throw new Error('unexpected extra model request');
        return (async function* () {
          await Promise.resolve();
          for (const chunk of chunks) yield chunk;
        })();
      },
    };
    let built: Awaited<ReturnType<typeof build>> | undefined;
    let unsubscribe: (() => void) | undefined;
    try {
      built = await build({
        cwd: workspace,
        operatorHomeDir: home,
        providers: { resolveProvider: () => provider, keyFor: () => 'test-key' },
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const live: ToolLiveEvent[] = [];
      const published: SessionStreamHandleEvent[] = [];
      unsubscribe = built.handle.subscribe((event) => {
        published.push(event);
        store.apply(event);
      });
      applyChatMode(
        makeChatModeEnv({
          commandPaths: undefined,
          reviewer: undefined,
          instructionFloor: undefined,
          session: built.session,
          tools: built.tools,
          workspaceDir: workspace,
          prompt: store.requestApproval,
          onToolLiveEvent: (event) => {
            live.push(event);
            store.applyToolLiveEvent(event);
          },
        }),
        'ask',
      );
      built.session.start();
      await built.session.sendMessage('read the source and inspect its spilled output');
      expect(calls).toBe(3);
      expect(reference).toMatch(/^output:\/\//);
      expect(readBack).toContain('observed-source-');
      expect(Buffer.byteLength(readBack)).toBe(128);
      const previews = live.filter((event) => event.phase === 'preview');
      expect(previews).toHaveLength(2);
      expect(previews[0]?.preview.target).toBe('source.txt');
      expect(JSON.stringify(live)).not.toContain(reference);
      const publicCalls = published.filter((event) => event.type === 'agent:tool_call');
      expect(publicCalls).toHaveLength(2);
      expect(publicCalls[0]?.toolInput).toEqual({ path: 'source.txt' });
      expect(JSON.stringify(published)).not.toContain(reference);
      store.flush();
      const snapshot = store.getSnapshot();
      expect(snapshot.toolDisplays.size).toBe(2);
      expect(JSON.stringify([...snapshot.toolDisplays.values()])).not.toContain(reference);
      const rows = wrapTranscript(snapshot.state.transcript, 80, false, snapshot.toolDisplays);
      expect(rows.length).toBeGreaterThan(0);
      expect(JSON.stringify(rows)).not.toContain(reference);
      expect(readdirSync(join(home, '.relavium', 'session-outputs-v1'))).toHaveLength(1);
    } finally {
      built?.session.cancel();
      await built?.whenHostSafeToClose();
      await built?.closeOutputStore?.();
      if (built !== undefined) await built.recordedEvents;
      unsubscribe?.();
      rmSync(home, { recursive: true, force: true });
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('corrects a no-range spill read to a range without another artifact or quota charge', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-output-correction-home-'));
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-output-correction-workspace-'));
    writeFileSync(join(workspace, 'source.txt'), 'observed-source-'.repeat(5_000));
    let calls = 0,
      reference = '',
      rangedContent = '';
    let outputStore: SessionOutputStore | undefined;
    const provider: LlmProvider = {
      id: 'anthropic',
      supports: CHAT_TEXT_CAPABILITY_FLAGS,
      generate: () => {
        throw new Error('stream only');
      },
      stream: (request) => {
        const result = request.messages
          .flatMap((message) => message.content)
          .filter((part) => part.type === 'tool_result')
          .at(-1)?.result;
        let chunks: StreamChunk[];
        switch (calls++) {
          case 0:
            chunks = callWithArgs('source', 'read_file', { path: 'source.txt' });
            break;
          case 1:
            if (typeof result !== 'string') throw new Error('expected source spill');
            reference =
              /full output at (output:\/\/[a-f0-9-]+\/[a-f0-9-]+)/.exec(result)?.[1] ?? '';
            if (reference === '') throw new Error('missing source reference');
            chunks = callWithArgs('whole-output', 'read_file', { path: reference });
            break;
          case 2:
            expect(JSON.stringify(result)).toContain('explicit line or byte range');
            expect(JSON.stringify(result)).not.toContain(reference);
            chunks = callWithArgs('ranged-output', 'read_file', {
              path: reference,
              range: { unit: 'bytes', start: 0, end: 128 },
            });
            break;
          case 3:
            if (
              typeof result !== 'object' ||
              result === null ||
              !('content' in result) ||
              typeof result.content !== 'string'
            )
              throw new Error('expected ranged output');
            rangedContent = result.content;
            chunks = textTurn('done');
            break;
          default:
            throw new Error('unexpected model retry');
        }
        return (async function* () {
          await Promise.resolve();
          for (const chunk of chunks) yield chunk;
        })();
      },
    };
    let built: Awaited<ReturnType<typeof build>> | undefined;
    try {
      built = await build({
        cwd: workspace,
        operatorHomeDir: home,
        providers: { resolveProvider: () => provider, keyFor: () => 'test-key' },
        outputStoreFactory: async (homeDir) => {
          outputStore = await createSessionOutputStore({ homeDir, limits: { files: 2 } });
          return outputStore;
        },
      });
      built.session.start();
      await built.session.sendMessage('read source and inspect output');
      expect(calls).toBe(4);
      expect(Buffer.byteLength(rangedContent)).toBe(128);
      const rootName = readdirSync(join(home, '.relavium', 'session-outputs-v1'))[0];
      if (rootName === undefined || outputStore === undefined)
        throw new Error('missing output instance');
      const artifactCount = () =>
        readdirSync(join(home, '.relavium', 'session-outputs-v1', rootName)).filter((name) =>
          name.endsWith('.txt'),
        ).length;
      expect(artifactCount()).toBe(1);
      await outputStore.spill('remaining quota', { maxBytes: 1, maxLines: 1 });
      expect(artifactCount()).toBe(2);
    } finally {
      built?.session.cancel();
      await built?.whenHostSafeToClose();
      await built?.closeOutputStore?.();
      if (built !== undefined)
        expect(JSON.stringify(await built.recordedEvents)).not.toContain(reference);
      rmSync(home, { recursive: true, force: true });
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('reports uncertain output initialization without exposing its cause or masking it', async () => {
    const report = vi.fn();
    const failure = new SessionOutputStoreError('io', true);
    await expect(
      build({
        operatorHomeDir: '/tmp',
        onListenerError: report,
        outputStoreFactory: () => Promise.reject(failure),
      }),
    ).rejects.toBe(failure);
    expect(report).toHaveBeenCalledWith('Session output cleanup could not be confirmed.');
  });

  it('owns separate ephemeral output stores per native session instance', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-output-home-'));
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-output-workspace-'));
    try {
      const first = await build({ cwd: workspace, operatorHomeDir: home });
      const second = await build({ cwd: workspace, operatorHomeDir: home });
      const parent = join(home, '.relavium', 'session-outputs-v1');
      expect(readdirSync(parent)).toHaveLength(2);
      await first.closeOutputStore?.();
      expect(readdirSync(parent)).toHaveLength(1);
      await second.closeOutputStore?.();
      expect(readdirSync(parent)).toHaveLength(0);
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('delivers a long reply live without a primary buffer or implicit iterator', async () => {
    const chunks: StreamChunk[] = Array.from({ length: 600 }, () => ({
      type: 'text_delta',
      text: 'x',
    }));
    const built = await build({ providers: scriptedResolver([[...chunks, stop()]]) });
    built.session.start();
    await built.session.sendMessage('hello');
    expect(built.handle.bufferedCount).toBe(0);
    expect(built.handle.unpulledOverflow).toBe(0);
    await built.handle.whenConsumersReady();
    expect(() => built.handle.events[Symbol.asyncIterator]()).toThrow(RunLoopInvariantError);
    built.session.cancel();
    const events = await built.recordedEvents;
    expect(events.filter((event) => event.type === 'agent:token')).toHaveLength(600);
    expect(events.at(-1)?.type).toBe('session:cancelled');
  });

  it('forwards the same configured fallback into the fresh session and its governor', async () => {
    const built = await build({
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 100_000_000, onExceed: 'fail' },
      maxTokensEstimate: 17,
    });
    const governor = built.governor;
    if (governor === undefined) throw new Error('missing governor');
    const original = governor.preEgress;
    const seen: PreEgressInfo[] = [];
    const spy = vi.spyOn(governor, 'preEgress').mockImplementation((info) => {
      seen.push(info);
      return original(info);
    });
    try {
      built.session.start();
      await built.session.sendMessage('hello');
      built.session.cancel();
      const events = await built.recordedEvents;
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ route: 'text', maxTokensEstimate: 17 });
      expect(
        events.some(
          (event) => event.type === 'session:turn_completed' && event.error !== undefined,
        ),
      ).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });
  it('mints the session over the default agent + a handle scoped to the same id', async () => {
    const built = await build({ chat: { ...EMPTY_CHAT, defaultModel: 'claude-sonnet-4-6' } });
    expect(built.sessionId).toBe('sess-test-1');
    expect(built.handle.sessionId).toBe('sess-test-1');
    expect(built.agent.id).toBe('relavium-chat');
    expect(built.agent.model).toBe('claude-sonnet-4-6');
    expect(built.context.workingDir).toBe('/workspace');
    expect(built.context.fsScopeTier).toBe('sandboxed'); // default when [chat].fs_scope is unset
  });

  it('carries [chat].default_provider onto the default agent — an unplaceable id BUILDS (ADR-0059, Bug-3 hop)', async () => {
    // The session-host wiring hop: buildChatSession threads chat.defaultProvider into resolveChatAgent, so a default
    // agent over a live-discovered id the prefix cannot place (`chat-latest`) builds instead of throwing "cannot
    // infer a provider". Drop the spread at session-host.ts:326-328 and this fails; the agent-source test alone
    // (which calls resolveChatAgent directly) would not catch that.
    const built = await build({
      chat: { ...EMPTY_CHAT, defaultModel: 'chat-latest', defaultProvider: 'openai' },
    });
    expect(built.agent.model).toBe('chat-latest');
    expect(built.agent.provider).toBe('openai');
  });

  it('honors [chat].fs_scope on the SessionContext', async () => {
    const built = await build({ chat: { ...EMPTY_CHAT, fsScope: 'project' } });
    expect(built.context.fsScopeTier).toBe('project');
  });

  it('a subscribe()-wired listener observes session:started synchronously (the driveInk ordering contract)', async () => {
    // driveInk subscribes BEFORE startSession so the synchronous session:started (which carries the model for
    // the footer) is not raced. This locks that the bus emits session:started inline on session.start().
    const built = await build({ chat: { ...EMPTY_CHAT, defaultModel: 'claude-sonnet-4-6' } });
    const received: SessionStreamHandleEvent[] = [];
    const off = built.handle.subscribe((e) => received.push(e));
    built.session.start();
    off();
    built.session.cancel();
    const startedEvent = received.find((e) => e.type === 'session:started');
    expect(startedEvent).toBeDefined();
    expect(startedEvent?.type === 'session:started' && startedEvent.model).toBe(
      'claude-sonnet-4-6',
    );
  });

  it('streams a text turn end-to-end through the handle (started → tokens → cost → completed → cancelled)', async () => {
    const built = await build({ providers: scriptedResolver([textTurn('hello there')]) });
    built.session.start();
    await built.session.sendMessage('hi');
    built.session.cancel();
    const events = await built.recordedEvents;

    const types = events.map((e) => e.type);
    expect(types).toContain('session:started');
    expect(types).toContain('session:turn_started');
    expect(types).toContain('cost:updated'); // the per-attempt cost event rides the session stream
    expect(types).toContain('session:turn_completed');
    expect(types[types.length - 1]).toBe('session:cancelled'); // the session's sole terminal

    const tokens = events.flatMap((e) => (e.type === 'agent:token' ? [e.token] : [])).join('');
    expect(tokens).toBe('hello there');
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' && completed.stopReason).toBe('stop');
  });

  it('streams a tool-calling turn: the model calls a granted tool, the loop completes, the answer streams', async () => {
    // Turn 1 calls read_file with NO `path` arg → it fails the tool's arg validation (correctable) BEFORE the
    // host, so the model self-corrects and turn 2 streams the final answer. The agent:tool_call annotation fires.
    // (A wired read_file working end-to-end against a real workspace is covered in the assemble integration tests.)
    const built = await build({
      providers: scriptedResolver([toolUseTurn('c1', 'read_file'), textTurn('the answer')]),
    });
    built.session.start();
    await built.session.sendMessage('read the file');
    built.session.cancel();
    const events = await built.recordedEvents;

    const types = events.map((e) => e.type);
    expect(types).toContain('agent:tool_call'); // the tool call is annotated on the stream
    const toolCall = events.find((e) => e.type === 'agent:tool_call');
    expect(toolCall?.type === 'agent:tool_call' && toolCall.toolId).toBe('read_file');
    const tokens = events.flatMap((e) => (e.type === 'agent:token' ? [e.token] : [])).join('');
    expect(tokens).toContain('the answer'); // the post-tool answer reached the stream
  });

  it('dispatches git_inspect through the Git read arm end-to-end (2.5.A union pin: session→host→Git read)', async () => {
    // The Git read arm and the session→host dispatch are each covered separately (assemble.test.ts / the
    // read_file case above); this pins the UNION for a real process-arm tool. git_inspect is granted to the
    // default agent, pre-approved (no confirm gate), and takes no model-controlled args, so it reaches the host.
    const repo = mkdtempSync(join(tmpdir(), 'relavium-git-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo }); // `git status` needs no user identity (unlike commits)
      const invocation = createCliInvocation();
      const nativeProcesses = nativeProcessesForInvocation(invocation);
      const register = vi.spyOn(invocation.registry, 'register');
      const built = await build({
        ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
        cwd: repo,
        providers: scriptedResolver([
          callWithArgs('c1', 'git_inspect', { op: 'status' }),
          textTurn('clean'),
        ]),
      });
      built.session.start();
      await built.session.sendMessage('what changed?');
      built.session.cancel();
      const events = await built.recordedEvents;

      // The git_inspect tool call was annotated on the stream (the session routed it to the host)…
      const toolCall = events.find((e) => e.type === 'agent:tool_call');
      expect(toolCall?.type === 'agent:tool_call' && toolCall.toolId).toBe('git_inspect');
      // …the Git read arm produced a git_inspect RESULT that folded back. `success` here means only "the dispatch
      // did not THROW" (the registry stamps it true for any resolved spawn) — it rules out git-not-on-PATH but,
      // crucially, does NOT distinguish a clean run from an exit-128 "not a repository" (a non-zero git exit still
      // RESOLVES a ProcessResult, so success stays true). The real lock is the summary: the Git read arm captured
      // git's `{exitCode:0,…}` stdout, proving it ran to a CLEAN exit against the repo we init'd (not a silent
      // wrong-cwd/uninit'd error the model could narrate 'clean' over from the cassette regardless).
      const result = events.find((e) => e.type === 'agent:tool_result');
      expect(result?.type === 'agent:tool_result' && result.toolId).toBe('git_inspect');
      expect(result?.type === 'agent:tool_result' && result.success).toBe(true);
      expect(result?.type === 'agent:tool_result' && result.outputSummary).toContain(
        '"exitCode":0',
      );
      // …and the post-tool answer streamed, so the loop completed after the fold.
      const tokens = events.flatMap((e) => (e.type === 'agent:token' ? [e.token] : [])).join('');
      expect(tokens).toContain('clean');
      expect(register, 'NATIVE_SESSION_FACTORY_FORWARDING').toHaveBeenCalledWith(
        expect.objectContaining({
          kind: process.platform === 'win32' ? 'windows-live-root' : 'native-group',
        }),
      );
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(0));
    } finally {
      rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('enforces [chat].max_turns: an over-cap sendMessage settles loudly as turn_limit with no provider call', async () => {
    // Two ENGAGED (successful) turns reach the cap of 2; the 3rd is blocked as turn_limit WITHOUT a provider
    // call. Only an engaged turn counts toward the cap (F7, ADR-0055) — so the cap is reached by real turns,
    // not by pre-egress failures (that gate is pinned in packages/core agent-session.test.ts and below).
    const built = await build({
      chat: { ...EMPTY_CHAT, maxTurns: 2 },
      providers: scriptedResolver([textTurn('first'), textTurn('second')]),
    });
    built.session.start();
    await built.session.sendMessage('one');
    await built.session.sendMessage('two');
    await built.session.sendMessage('three — over the cap');
    built.session.cancel();
    const events = await built.recordedEvents;

    const errorCodes = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errorCodes).toEqual(['turn_limit']); // turns 1+2 succeeded; only the over-cap 3rd errors
  });

  it('a pre-egress failure does NOT count against [chat].max_turns — only an engaged turn burns the cap (F7)', async () => {
    // The corrected behavior (ADR-0055): with `unresolvedResolver` every turn fails fast as `internal` BEFORE
    // engaging a provider, so NONE counts toward the cap. Three messages past a cap of 2 therefore all settle as
    // `internal` and `turn_limit` is NEVER reached — the old code counted the pre-egress failures and wrongly
    // blocked the 3rd. This is the surface-level regression guard for the engine gate.
    const built = await build({
      chat: { ...EMPTY_CHAT, maxTurns: 2 },
      providers: unresolvedResolver(),
    });
    built.session.start();
    await built.session.sendMessage('one');
    await built.session.sendMessage('two');
    await built.session.sendMessage('three');
    built.session.cancel();
    const events = await built.recordedEvents;

    const errorCodes = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errorCodes).toEqual(['internal', 'internal', 'internal']);
    expect(errorCodes).not.toContain('turn_limit');
  });
});

/* --- #228: a throwing passive subscriber must be REPORTED, never left to kill the process --- */

describe('buildChatSession — the onListenerError sink (#228)', () => {
  /**
   * The failure chain this pins: the chat persister writes `history.db` from inside a `RunEventBus`
   * subscriber. `deliver()` isolates the throw so the turn survives — but with no sink the bus re-throws it
   * out-of-band, and Node kills the process on the resulting unhandled rejection, asynchronously, AFTER the
   * user already saw the reply. A billed turn is lost and the session dies with it.
   */
  recordingCase('records one isolated subscriber failure while the turn succeeds', async () => {
    await verifyRecording(['background_failed'], async () => {
      const notes: string[] = [];
      const built = await build({ onListenerError: (note) => notes.push(note) });
      built.handle.subscribe((e) => {
        if (e.type === 'session:turn_started') throw new Error('PRIVATE_LISTENER');
      });
      built.session.start();
      await built.session.sendMessage('hi');
      expect(notes).toHaveLength(1);
    });
  });
  it('routes a throwing subscriber to onListenerError instead of an out-of-band rejection', async () => {
    const notes: string[] = [];
    const built = await build({ onListenerError: (note: string) => notes.push(note) });
    built.handle.subscribe(() => {
      throw new Error('database is locked');
    });

    // A real turn, so the throw happens on the genuine delivery path rather than a hand-rolled emit.
    built.session.start();
    await built.session.sendMessage('hi');

    expect(notes.length).toBeGreaterThan(0);
    // The note names WHICH event failed and why. Deliberately NEUTRAL about the cause: this sink is bus-wide
    // (the renderer, the Home store and the NDJSON printer subscribe here too), so it must not blame the
    // database for what may be a render fault.
    expect(notes[0]).toMatch(
      /a background handler failed while processing the \S+ event: database is locked/,
    );
  });

  it('does NOT swallow when no sink is supplied — the failure still surfaces out-of-band', async () => {
    // The alternative implementation (an absent sink degrading to a no-op) would be a silent catch: the turn
    // would vanish from history with nothing anywhere saying so. `index.ts`'s process-level net is the floor
    // beneath this path, which is what makes surfacing survivable rather than fatal.
    const built = await build(); // no onListenerError
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', onRejection);
    try {
      built.handle.subscribe(() => {
        throw new Error('database is locked');
      });
      built.session.start();
      await built.session.sendMessage('hi');
      // The out-of-band rethrow is a microtask; give it a macrotask turn to become an unhandled rejection.
      await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
      process.off('unhandledRejection', onRejection);
    }
    expect(rejections.some((r) => r instanceof Error && r.message === 'database is locked')).toBe(
      true,
    );
  });

  it('keeps the turn and its SIBLING subscribers intact — a failing observer never breaks the producer', async () => {
    const built = await build({ onListenerError: () => undefined });
    const seen: string[] = [];
    built.handle.subscribe(() => {
      throw new Error('database is locked');
    });
    // Registered AFTER the thrower, so it only ever runs if `deliver()` really isolates each subscriber —
    // persistence is an observer, never a gate on the turn or on the surface's own rendering.
    built.handle.subscribe((event) => seen.push(event.type));
    built.session.start();
    await built.session.sendMessage('hi');
    expect(seen).toContain('session:turn_completed');
  });
});

describe('buildChatSession + MCP host wiring (2.R)', () => {
  /** Write a throwaway `.agent.yaml` declaring one inline stdio MCP server (optional extra server lines). */
  function writeMcpAgent(extraServerLines: readonly string[] = [], workers = false): string {
    const dir = mkdtempSync(join(tmpdir(), 'relavium-mcp-'));
    const path = join(dir, 'a.agent.yaml');
    writeFileSync(
      path,
      [
        'id: mcp-agent',
        'model: claude-sonnet-4-6',
        'provider: anthropic',
        'system_prompt: test agent',
        'tools:',
        '  - read_file',
        ...(workers ? ['  - delegate_task', '  - delegation_control'] : []),
        'mcp_servers:',
        '  - id: fs',
        '    transport: stdio',
        '    command: my-server',
        ...extraServerLines,
        '',
      ].join('\n'),
    );
    return path;
  }

  it('refuses a keyless provider BEFORE asking for MCP consent or starting a server (MVP-A4)', async () => {
    const consentGate = vi.fn(() => Promise.resolve(new Map()));
    const startMcpClient = vi.fn(() => Promise.reject(new Error('must not start')));
    const caught = await build({
      agentRef: writeMcpAgent(),
      providers: { ...scriptedResolver([textTurn('hi')]), hasKey: () => false },
      consentGate,
      startMcpClient,
    }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isCliError(caught) && caught.message).toContain('set-key anthropic');
    expect(consentGate).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
  });

  it('refuses an unavailable authored fallback before checking the primary key or MCP', async () => {
    const hasKey = vi.fn(() => true);
    const consentGate = vi.fn(() => Promise.resolve(new Map()));
    const startMcpClient = vi.fn(() => Promise.reject(new Error('must not start')));
    const path = writeMcpAgent();
    try {
      writeFileSync(
        path,
        readFileSync(path, 'utf8') +
          'fallback_chain: [{ provider: example-relay, model: example/Exact-Model, max_attempts: 1 }]\n',
      );
      await expect(
        build({
          agentRef: path,
          oneShot: true,
          providers: { ...scriptedResolver([textTurn('unused')]), hasKey },
          consentGate,
          startMcpClient,
        }),
      ).rejects.toThrow(/Fallback provider 'example-relay' has no active connection/u);
      expect(hasKey).not.toHaveBeenCalled();
      expect(consentGate).not.toHaveBeenCalled();
      expect(startMcpClient).not.toHaveBeenCalled();
    } finally {
      rmSync(dirname(path), { recursive: true, force: true });
    }
  });

  it('grants the discovered tool, routes a call to the connection by original name, and tears it down', async () => {
    const calls: { name: string; args: unknown }[] = [];
    let closed = 0;
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: (name, args) => {
        calls.push({ name, args });
        return Promise.resolve({ content: [{ type: 'text', text: 'file body' }], isError: false });
      },
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    const built = await build({
      agentRef: writeMcpAgent(),
      providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
      // The injected starter runs the REAL manager over a FAKE connection — no child is spawned, but the real
      // namespacing (`mcp_fs_read`), the dispatch routing, and the close all execute.
      startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
    });

    // The RETURNED agent is the ORIGINAL — its grant is not mutated with the dynamic id (so the persisted
    // snapshot stays the author's agent; the runtime session binds the augmented one).
    expect(built.agent.tools).toEqual(['read_file']);
    expect(built.mcpSkipped).toEqual([]);
    expect(typeof built.closeMcp).toBe('function');

    built.session.start();
    await built.session.sendMessage('go');
    built.session.cancel();
    const events = await built.recordedEvents;

    const toolCall = events.find((e) => e.type === 'agent:tool_call');
    expect(toolCall?.type === 'agent:tool_call' && toolCall.toolId).toBe('mcp_fs_read');
    expect(calls).toEqual([{ name: 'read', args: {} }]); // routed to the ORIGINAL server name, not the id

    await built.closeMcp?.();
    expect(closed).toBe(1);
  });

  it('keeps the MCP recipient on a ranged read and another spill of that range', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-output-'));
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () =>
        Promise.resolve({
          content: [{ type: 'text', text: 'LOCAL-TICKET '.repeat(7000) }],
          isError: false,
        }),
      close: () => Promise.resolve(),
    };
    const scripts = [toolUseTurn('read', 'mcp_fs_read'), textTurn('Received')];
    const { providers, requests } = capturingResolver(scripts);
    const built = await build({
      agentRef: writeMcpAgent([], true),
      providers,
      operatorHomeDir: home,
      delegation: createDelegationPort().delegates,
      startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
    });
    try {
      const evidence = built.liveEvidence;
      if (!evidence) throw Error('No live evidence owner');
      const protect = vi.spyOn(evidence, 'protect');
      built.session.start();
      const send = async (message: string) => {
        const finish = evidence.work.begin('user');
        try {
          await built.session.sendMessage(message);
        } finally {
          finish();
        }
      };
      await send('Inspect the ticket.');
      for (const end of [62000, 200]) {
        const body = JSON.stringify(requests.at(-1)?.messages.at(-1));
        const path = /full output at (output:\/\/[a-f0-9-]+\/[a-f0-9-]+)/u.exec(body)?.[1];
        if (!path) throw Error('Missing spill reference');
        scripts.push(
          callWithArgs('range-' + String(end), 'read_file', {
            path,
            range: { unit: 'bytes', start: 0, end },
          }),
          textTurn('Read'),
        );
        protect.mockClear();
        await send('Read a range.');
        expect(JSON.stringify(requests.at(-1)?.messages.at(-1))).toContain('LOCAL-TICKET');
        expect(protect).toHaveBeenCalledWith([{ id: 'network', revision: 1, source: 'network' }]);
      }
    } finally {
      built.session.cancel();
      await built.closeMcp?.();
      await built.closeOutputStore?.();
      rmSync(home, { recursive: true, force: true });
    }
  });

  it.each([false, true])(
    'keeps returned stdio MCP text out of model-derived launches and follow-ups (error %s)',
    async (isError) => {
      const marker = 'LOCAL_TICKET_TEXT';
      const conn: McpConnection = {
        listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
        callTool: () => Promise.resolve({ content: [{ type: 'text', text: marker }], isError }),
        close: () => Promise.resolve(),
      };
      const blocked = vi.fn(() =>
        Promise.resolve({ status: 'refused' as const, reason: 'unexpected dispatch' }),
      );
      const { providers, requests } = capturingResolver([
        toolUseTurn('read', 'mcp_fs_read'),
        callWithArgs('new', 'delegate_task', { name: 'Review', task: marker }),
        callWithArgs('again', 'delegation_control', {
          action: 'send',
          id: 'worker',
          message: marker,
        }),
        textTurn('Finished here'),
      ]);
      const built = await build({
        agentRef: writeMcpAgent([], true),
        providers,
        delegation: {
          ...createDelegationPort().delegates,
          delegateTask: blocked,
          delegationControl: blocked,
          observe: () => () => 1,
        },
        startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
      });
      try {
        built.session.start();
        const end = built.liveEvidence?.work.begin('user');
        try {
          await built.session.sendMessage('Review the ticket locally');
        } finally {
          end?.();
        }
        expect(requests[0]?.tools?.map((tool) => tool.name)).toEqual(
          expect.arrayContaining(['delegate_task', 'delegation_control', 'mcp_fs_read']),
        );
        expect(JSON.stringify(requests[1]?.messages)).toContain(marker);
        expect(blocked).not.toHaveBeenCalled();
        expect(requests).toHaveLength(4);
        for (const request of requests.slice(2))
          expect(JSON.stringify(request.messages.at(-1))).toContain('Nothing was run');
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
      }
    },
  );

  it('names the RESOLVED agent file at the consent gate (ADR-0084 §7)', async () => {
    // The prompt's "declared in <file>" line is what turns a consent decision about an opaque program into
    // one about an artifact the user can go read — and `chat --agent ./downloaded.agent.yaml` is exactly the
    // imported-artifact case the gate exists for. It has now died silently TWICE, at two different layers,
    // because every test called the gate directly and none went through the surface that computes the value.
    const agentPath = writeMcpAgent();
    let asked = 0;
    let seen: string | undefined;
    await build({
      agentRef: agentPath,
      consentGate: (_refs, _cwd, artifact) => {
        asked += 1;
        seen = artifact;
        return Promise.resolve(new Map());
      },
      startMcpClient: () =>
        Promise.resolve({
          capability: { call: () => Promise.resolve({ content: [], isError: false }) },
          toolDefs: [],
          toolIdsByServer: new Map(),
          childPids: [],
          skipped: [],
          close: () => Promise.resolve(),
        }),
    });
    expect(asked).toBe(1); // else `seen === undefined` would pass for a gate that never ran
    expect(seen).toBe(agentPath);
  });

  it('MERGE-not-replace: a session with MCP keeps the fs arm too — read_file AND an MCP tool both dispatch', async () => {
    // The keystone 2.5.A fix (ADR-0055): the inbound-MCP arm is MERGED onto the factory fs+process host, never
    // REPLACING it. Proven end-to-end: in ONE session, read_file routes via host.fs (real file) AND mcp_fs_read
    // routes via host.mcp — both succeed, so neither arm displaced the other.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-merge-'));
    writeFileSync(join(workspace, 'r.txt'), 'merged');
    const conn: McpConnection = {
      listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
      callTool: () =>
        Promise.resolve({ content: [{ type: 'text', text: 'mcp body' }], isError: false }),
      close: () => Promise.resolve(),
    };
    const built = await build({
      cwd: workspace,
      operatorHomeDir: workspace,
      outputStoreFactory: () => Promise.resolve(undefined),
      agentRef: writeMcpAgent(), // grants read_file + declares the fs MCP server
      providers: scriptedResolver([
        callWithArgs('c1', 'read_file', { path: 'r.txt' }),
        toolUseTurn('c2', 'mcp_fs_read'),
        textTurn('done'),
      ]),
      startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
    });
    built.session.start();
    await built.session.sendMessage('read both ways');
    built.session.cancel();
    const events = await built.recordedEvents;

    const results = events.flatMap((e) =>
      e.type === 'agent:tool_result' ? [{ id: e.toolId, ok: e.success }] : [],
    );
    expect(results).toContainEqual({ id: 'read_file', ok: true }); // host.fs survived the merge
    expect(results).toContainEqual({ id: 'mcp_fs_read', ok: true }); // host.mcp survived the merge
    await built.closeMcp?.();
  });

  it('leaves closeMcp undefined + mcpSkipped empty when the agent declares no mcp_servers', async () => {
    const built = await build({ chat: { ...EMPTY_CHAT, defaultModel: 'claude-sonnet-4-6' } });
    expect(built.closeMcp).toBeUndefined();
    expect(built.mcpSkipped).toEqual([]);
  });

  it('surfaces a tool dropped at discovery via mcpSkipped (allowlist-excluded — non-fatal)', async () => {
    const conn: McpConnection = {
      listTools: () =>
        Promise.resolve([
          { name: 'read', inputSchema: { type: 'object' } },
          { name: 'danger', inputSchema: { type: 'object' } },
        ]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => Promise.resolve(),
    };
    const built = await build({
      agentRef: writeMcpAgent(),
      startMcpClient: () =>
        realStartMcpClient([
          { id: 'fs', toolsAllowlist: ['read'], open: () => Promise.resolve(conn) },
        ]),
    });
    expect(built.mcpSkipped.map((s) => s.name)).toContain('danger'); // excluded by the allowlist
    await built.closeMcp?.();
  });

  it('self-cleans: a post-connect construction fault tears the just-connected client down (no leak)', async () => {
    // Force a post-connect throw: two ToolDefs sharing an id make `createToolRegistry` reject ("duplicate tool
    // id") AFTER the client is connected. The build must close the client before the failure propagates, so a
    // setup fault can never orphan a spawned MCP child.
    const { defs } = buildServerToolDefs('fs', [{ name: 'read', inputSchema: { type: 'object' } }]);
    let closed = 0;
    const collidingClient: McpClient = {
      capability: { call: () => Promise.resolve({ content: [], isError: false }) },
      toolDefs: [...defs, ...defs], // duplicate id ⇒ createToolRegistry throws inside buildSessionRuntime
      toolIdsByServer: new Map(),
      childPids: [],
      skipped: [],
      close: () => {
        closed += 1;
        return Promise.resolve();
      },
    };
    const building = build({
      agentRef: writeMcpAgent(),
      startMcpClient: () => Promise.resolve(collidingClient),
    });
    await expect(building).rejects.toThrow(/duplicate tool id/);
    expect(closed).toBe(1); // the build closed the client it had just opened
  });

  it('threads the secret resolver to the child env: a MISSING {{secrets}} fails the build closed, never spawns', async () => {
    // The resolver runs in resolveStdioServerConfigs (inside connectAgentMcp) BEFORE startMcpClient — so a
    // missing secret fails the build loud, never reaching the (fake) client. Proves the full
    // command→build→connect→env-resolution threading + the fail-closed posture.
    let started = false;
    const building = build({
      agentRef: writeMcpAgent(['    env:', '      TOKEN: "{{secrets.missing}}"']),
      mcpSecretResolver: createMcpSecretResolver({}), // empty env, no keychain ⇒ 'missing' is unresolvable
      startMcpClient: () => {
        started = true;
        return Promise.reject(
          new Error('startMcpClient must not be reached on a fail-closed secret'),
        );
      },
    });
    await expect(building).rejects.toThrow(/secret 'missing' is not set/);
    expect(started).toBe(false); // failed at env resolution, before any connect
  });

  it('threads the resolver: a resolvable secret lets the build proceed, and the value never reaches the stream', async () => {
    const conn: McpConnection = {
      listTools: () => Promise.resolve([]),
      callTool: () => Promise.resolve({ content: [], isError: false }),
      close: () => Promise.resolve(),
    };
    const built = await build({
      agentRef: writeMcpAgent(['    env:', '      TOKEN: "{{secrets.gh}}"']),
      providers: scriptedResolver([textTurn('done')]),
      mcpSecretResolver: createMcpSecretResolver({ RELAVIUM_MCP_GH: 'ghp_SECRET_SENTINEL' }),
      startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
    });
    expect(built.closeMcp).toBeDefined(); // the secret resolved ⇒ the build proceeded to connect

    // Complementary half of the ADR-0052 §6 custody guarantee: the session EVENT STREAM carries no secret. (The
    // value→spawn-env tie is proven directly in mcp-servers.test.ts "carries the RESOLVED secret into the
    // spawn-spec env"; the injected fake client here does not spawn, so this asserts only stream-cleanliness.)
    built.session.start();
    await built.session.sendMessage('go');
    built.session.cancel();
    const events = await built.recordedEvents;
    expect(JSON.stringify(events)).not.toContain('ghp_SECRET_SENTINEL');
    await built.closeMcp?.();
  });
});

describe('buildResumedChatSession (2.N)', () => {
  it('takes private operator home from current host options rather than retained context', async () => {
    const operatorHomeDir = '/private-restored-home-canary';
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record(),
      messages: [],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      operatorHomeDir,
      toolHost: {},
    });
    expect(built.operatorHomeDir).toBe(operatorHomeDir);
    expect(built.context).not.toHaveProperty('operatorHomeDir');
    await built.session.sendMessage('continue');
    built.session.cancel();
    expect(JSON.stringify(await built.recordedEvents)).not.toContain(operatorHomeDir);
  });

  const RESUME_AGENT = buildDefaultChatAgent('claude-sonnet-4-6');
  const ISO = '2026-06-25T00:00:00.000Z';

  const message = (seq: number, role: 'user' | 'assistant', text: string): SessionMessage => ({
    id: `m${seq}`,
    sessionId: 'sess-r',
    sequenceNumber: seq,
    role,
    content: [{ type: 'text', text }],
    timestamp: ISO,
  });

  const record = (overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord => ({
    id: 'sess-r',
    agentSlug: RESUME_AGENT.id,
    agentSnapshot: RESUME_AGENT,
    context: { workingDir: '/workspace', fsScopeTier: 'project' },
    status: 'ended',
    totalInputTokens: 10,
    totalOutputTokens: 5,
    totalCostMicrocents: 1234,
    totalConservativeMicrocents: 0,
    createdAt: ISO,
    updatedAt: ISO,
    ...overrides,
  });

  it('requires the saved native fallback destination when resuming a conversation', async () => {
    const savedDigest = 'a'.repeat(64);
    let currentDigest = savedDigest;
    const primary = scriptedProvider([textTurn('ready')], 'anthropic');
    const fallback = scriptedProvider([textTurn('fallback')], 'openai');
    const providers = {
      resolveProvider: (provider: string) =>
        provider === 'anthropic' ? primary : provider === 'openai' ? fallback : undefined,
      keyFor: () => 'test-key',
      endpointSha256: (provider: string) => (provider === 'openai' ? currentDigest : undefined),
    };
    const agent: Agent = {
      ...RESUME_AGENT,
      fallback_chain: [{ provider: 'openai', model: 'gpt-4o', max_attempts: 1 }],
    };
    const fresh = await build({ agent, providers });
    fresh.session.cancel();
    await fresh.recordedEvents;
    expect(fresh.context.fallbackDestinations).toEqual([
      { kind: 'native', provider: 'openai', endpointSha256: savedDigest },
    ]);
    const options = {
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({ agentSnapshot: agent, context: fresh.context }),
      messages: [],
      now: () => Date.parse(ISO),
      providers,
    } satisfies Parameters<typeof buildRestoredSession>[0];
    const resumed = await buildResumedChatSession(options);
    expect(resumed.connectionNotice).toBeUndefined();
    resumed.session.cancel();
    await resumed.recordedEvents;

    currentDigest = 'b'.repeat(64);
    await expect(buildRestoredSession(options)).rejects.toThrow(/fallback destination/u);
    const readable = await buildResumedChatSession({ ...options, deferMissingKey: true });
    expect(readable.connectionNotice).toContain('Choose This chat in /models');
    readable.session.cancel();
    await readable.recordedEvents;
  });

  it('refuses an unavailable repeated occurrence before credentials and MCP on resume', async () => {
    const pair = { provider: 'same-relay', model: 'same-model' };
    const primary = { ...pair, route: 'primary', routeKey: 'a'.repeat(64) };
    const fallback = { ...pair, route: 'backup', routeKey: 'b'.repeat(64) };
    const keyFor = vi.fn(() => 'fixture');
    const startMcpClient = vi.fn(() => {
      throw new Error('unexpected attachment');
    });
    const resolveProvider = vi.fn<ProviderResolver['resolveProvider']>(
      (provider, _model, selected) =>
        selected?.route === 'primary' ? scriptedProvider([textTurn('ready')], provider) : undefined,
    );
    const agent: Agent = {
      ...RESUME_AGENT,
      ...pair,
      mcp_servers: [{ id: 'fixture', transport: 'stdio', command: 'fixture' }],
      fallback_chain: [{ ...pair, max_attempts: 1 }],
    };
    const saved = record({ agentSnapshot: agent });
    const opened = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: {
        ...saved,
        context: {
          ...saved.context,
          modelDeployment: primary,
          fallbackDestinations: [{ kind: 'reviewed', deployment: fallback }],
        },
      },
      messages: [],
      now: () => Date.parse(ISO),
      providers: { resolveProvider, keyFor },
      startMcpClient,
      deferMissingKey: true,
    });
    expect(opened.connectionNotice).toContain('Fallback provider');
    expect(resolveProvider).toHaveBeenCalledWith(pair.provider, pair.model, fallback);
    expect(keyFor).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
    opened.session.cancel();
    await opened.recordedEvents;
  });

  it('keeps the reviewed fallback binding when the primary deployment is also pinned', async () => {
    const primary = {
      provider: 'primary-relay',
      model: 'primary-model',
      route: 'primary',
      routeKey: 'a'.repeat(64),
    };
    const fallback = {
      provider: 'backup-relay',
      model: 'backup-model',
      route: 'backup',
      routeKey: 'b'.repeat(64),
    };
    let currentFallback = fallback;
    const resolveProvider = vi.fn<ProviderResolver['resolveProvider']>(
      (provider, model, selected) => {
        const current = provider === primary.provider ? primary : currentFallback;
        if (
          provider !== current.provider ||
          model !== current.model ||
          (selected !== undefined && selected.routeKey !== current.routeKey)
        )
          return undefined;
        return scriptedProvider([textTurn('ready')], current.provider);
      },
    );
    const providers: ProviderResolver = {
      resolveProvider,
      keyFor: () => 'test-key',
      inspectModelDeployment: (provider) =>
        provider === primary.provider ? primary : currentFallback,
    };
    const agent: Agent = {
      ...RESUME_AGENT,
      provider: primary.provider,
      model: primary.model,
      fallback_chain: [{ provider: fallback.provider, model: fallback.model, max_attempts: 1 }],
    };
    const fresh = await build({ agent, providers, modelDeployment: primary });
    fresh.session.cancel();
    await fresh.recordedEvents;
    expect(fresh.context.fallbackDestinations).toEqual([
      { kind: 'reviewed', deployment: fallback },
    ]);
    const options = {
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({ agentSnapshot: agent, context: fresh.context }),
      messages: [],
      now: () => Date.parse(ISO),
      providers,
    } satisfies Parameters<typeof buildRestoredSession>[0];

    resolveProvider.mockClear();
    const resumed = await buildResumedChatSession(options);
    expect(resolveProvider).toHaveBeenCalledWith(fallback.provider, fallback.model, fallback);
    resumed.session.cancel();
    await resumed.recordedEvents;

    currentFallback = { ...fallback, routeKey: 'c'.repeat(64) };
    await expect(buildRestoredSession(options)).rejects.toThrow(
      /Fallback provider.*no active connection/u,
    );
  });

  it.each([true, false])(
    'uses exact deployment tool support (%s) in fresh and resumed chats',
    async (tools) => {
      const agent = buildDefaultChatAgent('Opaque-Model', 'high', 'example-relay');
      const deployment = {
        provider: agent.provider,
        model: agent.model,
        route: 'named',
        routeKey: 'a'.repeat(64),
      };
      const selectedRequests: LlmRequest[] = [];
      const resolveProvider = vi.fn<ProviderResolver['resolveProvider']>((id, model, selected) =>
        selected?.routeKey !== deployment.routeKey ||
        id !== deployment.provider ||
        model !== deployment.model
          ? undefined
          : {
              id,
              supports: { ...CHAT_TEXT_CAPABILITY_FLAGS, streaming: true, tools },
              generate: () => {
                throw Error('Unexpected non-streaming generation.');
              },
              async *stream(request) {
                selectedRequests.push(request);
                yield* await Promise.resolve(textTurn('ready'));
              },
            },
      );
      const delegation: NonNullable<Parameters<typeof buildFreshSession>[0]['delegation']> = {
        invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
        listAgents: () => Promise.resolve([]),
        delegateTask: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
        delegationStatus: () => Promise.resolve([]),
        delegationControl: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
        saveAgent: () => Promise.resolve({ status: 'refused', reason: 'fixture' }),
      };
      const providers = { resolveProvider, keyFor: () => '' };
      const fresh = await build({ agent, modelDeployment: deployment, providers, delegation });
      const resumed = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({
          agentSnapshot: agent,
          context: {
            workingDir: '/workspace',
            fsScopeTier: 'project',
            modelDeployment: deployment,
          },
        }),
        messages: [],
        now: () => Date.parse(ISO),
        providers,
        delegation,
      });
      try {
        for (const built of [fresh, resumed]) {
          expect(built.wiredTools.includes('invoke_agent')).toBe(tools);
          expect(built.wiredTools.includes('delegate_task')).toBe(tools);
        }
        fresh.session.start();
        await fresh.session.sendMessage('Verify the bound deployment.');
        await resumed.session.sendMessage('Verify the bound deployment.');
        expect(selectedRequests).toHaveLength(2);
        for (const request of selectedRequests) {
          expect(request.tools?.some(({ name }) => name === 'delegate_task') ?? false).toBe(tools);
          expect(request.reasoningEffort).toBeUndefined();
        }
        expect(resolveProvider).toHaveBeenCalledWith(
          deployment.provider,
          deployment.model,
          deployment,
        );
      } finally {
        fresh.session.cancel();
        resumed.session.cancel();
        await Promise.all([fresh.recordedEvents, resumed.recordedEvents]);
      }
    },
  );

  it.each([true, false])(
    'only opens managed MCP attachments when the built-in chat can use them (%s)',
    async (tools) => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-text-model-'));
      const connect = vi.spyOn(await import('../mcp/attached-client.js'), 'connectAttachedMcp');
      connect.mockResolvedValue(undefined);
      const agent = buildDefaultChatAgent('fixture-model', undefined, 'reviewed-fixture');
      const deployment = {
        provider: agent.provider,
        model: agent.model,
        route: 'named',
        routeKey: 'b'.repeat(64),
      };
      const scripted = scriptedProvider([], agent.provider);
      const adapter = { ...scripted, supports: { ...scripted.supports, tools } };
      const options = {
        operatorHomeDir: home,
        noticeSurface: 'tui' as const,
        outputStoreFactory: () => Promise.resolve(undefined),
        providers: {
          resolveProvider: (_id: string, _model?: string, selected?: typeof deployment) =>
            selected?.routeKey === deployment.routeKey ? adapter : undefined,
          keyFor: () => '',
        },
      };
      try {
        const fresh = await build({
          ...options,
          agent,
          modelDeployment: deployment,
          boundBuiltInChat: true,
          cwd: home,
        });
        fresh.session.cancel();
        await fresh.recordedEvents;
        expect(fresh.context.builtInChat).toBe(true);
        expect(connect).toHaveBeenCalledTimes(tools ? 1 : 0);

        const resumed = await buildResumedChatSession({
          ...options,
          requestContext: 'none',
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          now: () => Date.parse(ISO),
          record: record({ agentSnapshot: agent, context: fresh.context }),
          messages: [],
        });
        resumed.session.cancel();
        await resumed.recordedEvents;
        expect(connect).toHaveBeenCalledTimes(tools ? 2 : 0);
      } finally {
        connect.mockRestore();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

  it('keeps disconnected interactive history readable without reconnecting tools or calling a model', async () => {
    const hasKey = vi.fn(() => true);
    const keyFor = vi.fn(() => 'local-fixture');
    const startMcpClient = vi.fn(() => Promise.reject(new Error('must not start')));
    const saved = record({
      agentSnapshot: {
        ...RESUME_AGENT,
        provider: 'example-relay',
        model: 'example/Exact-Model',
        mcp_servers: [{ id: 'fixture', transport: 'stdio', command: 'fixture' }],
      },
    });
    const options = {
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: saved,
      messages: [
        message(0, 'user', 'previous question'),
        message(1, 'assistant', 'previous reply'),
      ],
      now: () => Date.parse(ISO),
      providers: { ...scriptedResolver([textTurn('unused')]), hasKey, keyFor },
      startMcpClient,
    } satisfies Parameters<typeof buildRestoredSession>[0];
    await expect(buildRestoredSession(options)).rejects.toThrow(/no active connection/u);
    const built = await buildResumedChatSession({
      ...options,
      deferMissingKey: true,
      noticeSurface: 'tui',
    });
    expect(built.nextSequenceNumber).toBe(2);
    expect(built.agent.model).toBe('example/Exact-Model');
    expect(built.connectionNotice).toContain(
      'Open /models, select an available model and choose This chat.',
    );
    await built.session.sendMessage('cannot dispatch');
    built.session.cancel();
    const events = await built.recordedEvents;
    expect(events.some((event) => event.type === 'agent:token')).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'session:turn_completed', stopReason: 'error' }),
    );
    expect(hasKey).not.toHaveBeenCalled();
    expect(keyFor).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
  });

  it('keeps the active undo owner through a same-session reseat without request context', async () => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-undo-reseat-'));
    const cwd = join(home, 'workspace');
    mkdirSync(cwd);
    const options = {
      requestContext: 'chat',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        id: randomUUID(),
        agentSnapshot: { ...RESUME_AGENT, memory: { type: 'none' } },
        context: { workingDir: cwd, fsScopeTier: 'project' },
      }),
      messages: [],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      operatorHomeDir: home,
      undoConfig: { enabled: true, retentionDays: 14, maxSessionMb: 16, maxStoreMb: 64 },
    } satisfies Parameters<typeof buildResumedChatSession>[0];
    try {
      const first = await buildResumedChatSession(options);
      const undo = first.undo;
      if (undo === undefined) throw new Error('Undo was not built.');
      try {
        expect(first.requestContextState).toBeUndefined();
        await first.announceContextLoaded?.();
        const capture = await undo.journal.begin({
          op: 'mkdir',
          path: join(cwd, 'new'),
        });
        if ('state' in capture) throw new Error(capture.reason);
        await capture.settle({ dirs: [] });
        undo.holdForReseat();
        await first.whenHostSafeToClose();
        const replacement = await buildResumedChatSession({ ...options, retainedUndo: undo });
        try {
          await replacement.announceContextLoaded?.();
          expect(replacement.undo).toBe(undo);
          expect(await replacement.undo?.list()).toMatchObject([{ count: 1 }]);
        } finally {
          await replacement.whenHostSafeToClose();
        }
      } finally {
        await undo.abandonReseat();
        await first.whenHostSafeToClose();
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  function resume(messages: readonly SessionMessage[], rec: AgentSessionRecord = record()) {
    return buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: rec,
      messages,
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      consentGate: () => Promise.resolve(new Map()), // see `build` above (ADR-0084 §1)
    });
  }

  it('reports uncertain output initialization during resume without masking it', async () => {
    const report = vi.fn();
    const failure = new SessionOutputStoreError('io', true);
    await expect(
      buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record(),
        messages: [],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([textTurn('continued')]),
        operatorHomeDir: '/tmp',
        onListenerError: report,
        outputStoreFactory: () => Promise.reject(failure),
      }),
    ).rejects.toBe(failure);
    expect(report).toHaveBeenCalledWith('Session output cleanup could not be confirmed.');
  });

  it('resumes and reseats with live-only delivery beyond the default queue capacity', async () => {
    for (const reseat of [false, true]) {
      const chunks: StreamChunk[] = Array.from({ length: 600 }, () => ({
        type: 'text_delta',
        text: 'r',
      }));
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record(
          reseat
            ? { agentSnapshot: swapAgentModel(RESUME_AGENT, 'claude-haiku-4-5', 'anthropic') }
            : {},
        ),
        messages: [message(0, 'user', 'before'), message(1, 'assistant', 'done')],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([[...chunks, stop()]]),
        consentGate: () => Promise.resolve(new Map()),
      });
      await built.session.sendMessage('continue');
      expect(built.handle.bufferedCount).toBe(0);
      expect(built.handle.unpulledOverflow).toBe(0);
      expect(() => built.handle.events[Symbol.asyncIterator]()).toThrow(RunLoopInvariantError);
      built.session.cancel();
      const events = await built.recordedEvents;
      expect(events.filter((event) => event.type === 'agent:token')).toHaveLength(600);
      expect(events.at(-1)?.type).toBe('session:cancelled');
    }
  });

  it('ADR-0060 uses the frozen literal prompt through the host reseat and excludes historical data', async () => {
    const original = {
      ...RESUME_AGENT,
      system_prompt: 'Focus: {{ctx.topic}}',
      session_context: { topic: 'accessibility' },
    };
    const rebound = swapAgentModel(original, 'claude-haiku-4-5', 'anthropic');
    const { providers, requests } = capturingResolver([textTurn('continued')]);
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: rebound,
        context: {
          workingDir: '/workspace',
          fsScopeTier: 'project',
          variables: { old: 'historical-marker' },
        },
      }),
      messages: [message(0, 'user', 'before'), message(1, 'assistant', 'done')],
      now: () => Date.parse(ISO),
      providers,
      toolHost: {},
      consentGate: () => Promise.resolve(new Map()),
    });
    try {
      expect(built.context.variables).toBeUndefined();
      await built.session.sendMessage('continue');
      expect(requests[0]?.model).toBe('claude-haiku-4-5');
      expect(requests[0]?.system).toBe('Focus: accessibility');
      expect(JSON.stringify(requests[0])).not.toContain('historical-marker');
    } finally {
      built.session.cancel();
      await built.recordedEvents;
    }
  });

  it('rebinds the frozen agent + context and reconstructs the carried-over state', async () => {
    const built = await resume([message(0, 'user', 'hi'), message(1, 'assistant', 'hello')]);
    expect(built.sessionId).toBe('sess-r');
    expect(built.agent.id).toBe(RESUME_AGENT.id);
    expect(built.agent.model).toBe('claude-sonnet-4-6');
    expect(built.context.fsScopeTier).toBe('project'); // the frozen context tier, not the chat default
    expect(built.resumeState.turnCount).toBe(1); // one completed exchange
    expect(built.resumeState.cumulativeCostMicrocents).toBe(1234); // carried from the record
    // The persister continues PAST the persisted MAX(sequence_number) = 1.
    expect(built.nextSequenceNumber).toBe(2);
  });

  it('ADR-0132: a resumed session gets both ask_user gates from the same option, and neither without it', async () => {
    // The resumed builder has its own delegate site and its own grant-narrowing site; a regression in either would leave
    // a resumed chat unable to ask (or asking where no one can answer) while a fresh one behaved.
    for (const interactive of [true, false]) {
      const { providers, requests } = capturingResolver([textTurn('continued')]);
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record(),
        messages: [],
        now: () => Date.parse(ISO),
        providers,
        toolHost: {},
        consentGate: () => Promise.resolve(new Map()),
        ...(interactive ? { askUser: () => Promise.resolve({ kind: 'skipped' as const }) } : {}),
      });
      await built.session.sendMessage('continue');
      expect((requests[0]?.tools ?? []).some((tool) => tool.name === 'ask_user')).toBe(interactive);
      built.session.cancel();
      await built.recordedEvents;
    }
  });

  it('forwards the same configured fallback into the resumed session and its governor', async () => {
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 100_000_000, onExceed: 'fail' },
      maxTokensEstimate: 17,
      record: record(),
      messages: [],
      providers: scriptedResolver([textTurn('continued')]),
      now: () => Date.parse(ISO),
    });
    const governor = built.governor;
    if (governor === undefined) throw new Error('missing governor');
    const original = governor.preEgress;
    const seen: PreEgressInfo[] = [];
    const spy = vi.spyOn(governor, 'preEgress').mockImplementation((info) => {
      seen.push(info);
      return original(info);
    });
    try {
      await built.session.sendMessage('hello again');
      built.session.cancel();
      const events = await built.recordedEvents;
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ route: 'text', maxTokensEstimate: 17 });
      expect(
        events.some(
          (event) => event.type === 'session:turn_completed' && event.error !== undefined,
        ),
      ).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('adds the typed Git tool to a frozen built-in grant under the original invocation', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'relavium-resumed-native-'));
    const invocation = createCliInvocation();
    const nativeProcesses = nativeProcessesForInvocation(invocation);
    const register = vi.spyOn(invocation.registry, 'register');
    try {
      execFileSync('git', ['init', '-q'], { cwd: repo });
      const foundation = RECOGNISED_BUILT_IN_DEFINITIONS.find(({ tools }) =>
        tools.includes('git_status'),
      );
      if (foundation === undefined) throw new Error('Missing frozen built-in grant');
      const snapshot = {
        ...RESUME_AGENT,
        system_prompt: foundation.systemPrompt,
        tools: [...foundation.tools],
      };
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({
          context: { workingDir: repo, fsScopeTier: 'project' },
          agentSnapshot: snapshot,
        }),
        messages: [],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([
          callWithArgs('c1', 'git_inspect', { op: 'status' }),
          textTurn('clean'),
        ]),
        ...(nativeProcesses === undefined ? {} : { nativeProcesses }),
      });
      expect(built.agent.tools).toContain('git_status');
      expect(built.agent.tools).not.toContain('git_inspect');
      expect(invocation.registry.activeOwners).toBe(0); // construction alone creates no native owner
      await built.session.sendMessage('inspect the repository');
      built.session.cancel();
      const events = await built.recordedEvents;
      const toolResult = events.find((event) => event.type === 'agent:tool_result');
      expect(toolResult).toMatchObject({ toolId: 'git_inspect', success: true });
      expect(
        toolResult?.type === 'agent:tool_result' ? toolResult.outputSummary : undefined,
      ).toContain('"exitCode":0');
      expect(register, 'NATIVE_SESSION_FACTORY_FORWARDING').toHaveBeenCalledWith(
        expect.objectContaining({
          kind: process.platform === 'win32' ? 'windows-live-root' : 'native-group',
        }),
      );
      await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(0));
    } finally {
      rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  it('forwards mcpConnectSignal on the RESUMED path, not only the fresh one (ADR-0088 §1.3)', async () => {
    // **The field that was wired and dead, now bound.** The resumed path built its `connectAgentMcp` options
    // inline instead of going through `mcpOptionsFor`, so `mcpConnectSignal` — added for the connect-cancel —
    // was forwarded on one path and silently dropped on the other. A `chat-resume` whose agent declares a
    // stdio server would spawn children through a cold `npx` with the user's Ctrl-C reaching nothing.
    //
    // Observed at `startMcpClient`, on IDENTITY — the right layer for THIS bug, which was in the option
    // MAPPING above it, not in the plumbing below. That the same signal then reaches each server's `open()`
    // is `mcp-servers.test.ts`'s claim, and it is asserted there rather than restated here.
    const signal = new AbortController().signal;
    let seenAtOpener: unknown;
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: {
          ...RESUME_AGENT,
          mcp_servers: [{ id: 'fs', transport: 'stdio', command: 'my-server' }],
        },
      }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('continued')]),
      consentGate: () => Promise.resolve(new Map()),
      mcpConnectSignal: signal,
      startMcpClient: (_servers, connectSignal) => {
        seenAtOpener = connectSignal;
        return realStartMcpClient([
          {
            id: 'fs',
            open: () =>
              Promise.resolve({
                listTools: () => Promise.resolve([]),
                callTool: () => Promise.resolve({ content: [], isError: false }),
                close: () => Promise.resolve(),
              }),
          },
        ]);
      },
    });
    expect(seenAtOpener).toBe(signal);
    await built.closeMcp?.();
  });

  it('createChatModeControl gates a governed dispatch on the RESUMED session too (regression guard)', async () => {
    // The resumed path shares buildSessionRuntime + runReplLoop→createChatModeControl with the fresh path, so
    // the fail-closed ask regime activates here too. Lock it against a future refactor that special-cases the
    // resume assembly and silently reintroduces the ungated-dispatch class the opus round fixed for one-shot.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: { ...RESUME_AGENT, tools: ['write_file'] },
        context: { workingDir: workspace, fsScopeTier: 'project' },
      }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'p' }),
      ]),
    });
    createChatModeControl(built, createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND), {
      commandPaths: undefined,
    }); // ask regime, applied to the resumed session
    // A resumed session lands at idle and continues without start(); the next sendMessage runs a turn.
    await built.session.sendMessage('write a file');
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' ? completed.error?.code : undefined).toBe(
      'tool_denied',
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false);
  });

  describe('commands through the real session and mode control (ADR-0118 §1)', () => {
    const ran = { exitCode: 0, stdout: 'ok', stderr: '', durationMs: 1 };
    it.skipIf(process.platform === 'win32')(
      'sends the same next primary request after Allow once and reviewer approval',
      async () => {
        const words = 'Please force-push the example branch to origin.';
        async function continuation(mode: 'off' | 'on') {
          const requests: string[] = [];
          const provider: LlmProvider = {
            ...scriptedProvider(
              [
                callWithArgs('c1', 'run_command', {
                  command: 'git',
                  args: ['push', '--force', 'origin', 'example'],
                }),
                textTurn('done'),
              ],
              'anthropic',
              (request) => requests.push(JSON.stringify({ ...request, signal: undefined })),
            ),
            generate: () =>
              Promise.resolve({
                stopReason: 'stop',
                content: [{ type: 'text', text: '{"verdict":"approve","code":"serves_request"}' }],
                usage: { kind: 'complete', usage: { inputTokens: 10, outputTokens: 5 } },
              }),
          };
          const dispatch = vi.fn(() => Promise.resolve(ran));
          const built = await build({
            chat: {
              ...EMPTY_CHAT,
              defaultProvider: 'anthropic',
              defaultModel: 'claude-sonnet-4-6',
              reviewer: { mode, model: 'claude-haiku-5-5', timeoutMs: 2_000, maxCalls: 5 },
            },
            providers: {
              resolveProvider: () => provider,
              keyFor: () => 'fixture',
              endpointKind: () => 'official',
              captureConnection: () => () => true,
            },
            toolHost: {
              process: {
                spawn: () => Promise.reject(new Error('expected prepared command')),
                prepareCommand: () =>
                  Promise.resolve({
                    facts: { cwd: '/workspace', executableTrusted: true, operands: 'admitted' },
                    dispatch,
                  }),
              },
            },
          });
          const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
          const control = createChatModeControl(built, store, {
            commandPaths: undefined,
            autoAcceptance: acceptanceStub().acceptance,
          });
          control.onModeChange('auto');
          control.reviewer.typedTurn([{ text: words }]);
          built.session.start();
          const pending = built.session.sendMessage(words);
          if (mode === 'off') {
            await vi.waitFor(() => expect(store.getSnapshot().approval).toBeDefined());
            store.answerApproval({ outcome: 'approve', scope: 'once' });
          }
          await pending;
          expect(dispatch).toHaveBeenCalledOnce();
          expect(control.reviewer.state.tally().approvals).toBe(mode === 'on' ? 1 : 0);
          expect(requests).toHaveLength(2);
          return requests[1];
        }
        expect(await continuation('on')).toBe(await continuation('off'));
      },
    );
    async function sessionWith(mode: 'ask' | 'auto', options: { allowedCommands?: string[] } = {}) {
      const spawn = vi.fn(() => Promise.resolve(ran));
      const built = await build({
        chat: { ...EMPTY_CHAT, allowedCommands: options.allowedCommands ?? [] },
        toolHost: { process: { spawn } },
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const control = createChatModeControl(built, store, {
        commandPaths: undefined,
        autoAcceptance: acceptanceStub().acceptance,
      });
      control.onModeChange(mode);
      built.session.start();
      return { built, store, spawn };
    }

    it('auto: a command runs WITHOUT a card, whether or not anything was approved before: it consults no approval', async () => {
      const { built, store, spawn } = await sessionWith('auto');
      expect((await built.session.runUserCommand('echo', ['hi'])).kind).toBe('ran');
      expect((await built.session.runUserCommand('echo', ['hello'])).kind).toBe('ran');
      expect(spawn, 'both ran').toHaveBeenCalledTimes(2);
      expect(store.getSnapshot().approval, 'no card was published').toBeUndefined();
    });

    it('auto: the repository’s allowlist neither asks nor is needed: a command it names runs without a card, like any other', async () => {
      const { built, store, spawn } = await sessionWith('auto', { allowedCommands: ['echo hi'] });
      expect((await built.session.runUserCommand('echo', ['hi'])).kind).toBe('ran');
      expect(store.getSnapshot().approval).toBeUndefined();
      expect(spawn).toHaveBeenCalledTimes(1);
    });

    it('auto: a hard stop raises a card that offers Once only, and declining it runs nothing and is the person’s denial, not an allowlist error', async () => {
      const { built, store, spawn } = await sessionWith('auto');
      const pending = built.session.runUserCommand('sudo', ['ls']);
      await vi.waitFor(() =>
        expect(store.getSnapshot().approval?.request.argv).toEqual(['sudo', 'ls']),
      );
      expect(store.getSnapshot().approval?.request.commandAdmitted).toBe(false);
      expect(store.getSnapshot().approval?.facts?.offers).toEqual({ session: false });
      store.answerApproval({ outcome: 'reject' });
      const outcome = await pending;
      expect(outcome.kind).toBe('denied');
      expect(outcome.kind === 'denied' && outcome.allowlist, 'a decision, not a config wall').toBe(
        false,
      );
      expect(spawn).not.toHaveBeenCalled();
    });

    it('ask: even an allowlisted command raises a card; approving it once runs it', async () => {
      const { built, store, spawn } = await sessionWith('ask', { allowedCommands: ['echo hi'] });
      const pending = built.session.runUserCommand('echo', ['hi']);
      await vi.waitFor(() => expect(store.getSnapshot().approval).toBeDefined());
      expect(store.getSnapshot().approval?.request.commandAdmitted).toBe(true);
      expect(spawn).not.toHaveBeenCalled();
      store.answerApproval({ outcome: 'approve', scope: 'once' });
      expect((await pending).kind).toBe('ran');
      expect(spawn).toHaveBeenCalledTimes(1);
    });
  });

  it('createChatModeControl with interactive:false DENIES a governed dispatch without HANGING (High 9 deadlock)', async () => {
    // On a non-interactive driver (plain non-TTY / --json) nothing answers `requestApproval`. In `accept-edits`
    // (a mode that would prompt on a TTY) the reject-immediately prompt must DENY the write, not publish an
    // unanswerable promise — so `sendMessage` RESOLVES (a regression would hang here and time the test out).
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: record({
        agentSnapshot: { ...RESUME_AGENT, tools: ['write_file'] },
        context: { workingDir: workspace, fsScopeTier: 'project' },
      }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'p' }),
      ]),
    });
    const control = createChatModeControl(
      built,
      createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      { interactive: false, commandPaths: undefined },
    );
    control.onModeChange('accept-edits'); // a prompting mode — but nothing can answer on this driver
    await built.session.sendMessage('write a file'); // MUST resolve (deny), never hang
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' ? completed.error?.code : undefined).toBe(
      'tool_denied',
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false);
  }, 60_000);

  it('CLAMPS a persisted full fs-scope tier down to project on resume (read-only chat ceiling, ADR-0055)', async () => {
    // SECURITY regression: a session persisted (e.g. pre-2.5.A) with the broad `full` tier must resume at the
    // read-only chat ceiling — `project`, never `full` — so a resumed chat can't read `~/.ssh` / `~/.aws` back
    // to the model. The resumed `context.fsScopeTier` is what both the host jail and the dispatch context use,
    // so clamping it here keeps all three channels consistent (the same clamp `buildChatSession` applies fresh).
    const built = await resume(
      [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      record({ context: { workingDir: '/workspace', fsScopeTier: 'full' } }),
    );
    expect(built.context.fsScopeTier).toBe('project');
  });

  it('continues a transcript whose last persisted seq is computed from the MAX (order-independent)', async () => {
    // Rows passed out of order; nextSequenceNumber must be MAX+1, not last-element+1.
    const built = await resume([message(1, 'assistant', 'hello'), message(0, 'user', 'hi')]);
    expect(built.nextSequenceNumber).toBe(2);
  });

  it('computes nextSequenceNumber from the MAX, not the row COUNT (a gapped transcript)', async () => {
    // A gapped transcript (seq 0,1,5 — length 3 but MAX 5) pins MAX+1 semantics: a count-based bug
    // (`messages.length`) would yield 3 and collide; the correct answer is 6.
    const built = await resume([
      message(0, 'user', 'hi'),
      message(1, 'assistant', 'hello'),
      message(5, 'user', 'later'),
    ]);
    expect(built.nextSequenceNumber).toBe(6);
  });

  it('rolls back a trailing unanswered user turn but still continues past its durable seq', async () => {
    // A session interrupted after the user typed (assistant never replied): the durable transcript ends in a
    // dangling user row (seq 2). reconstruct rolls it back (so the model is not re-sent two user turns), but
    // the persister must still continue PAST that durable row (seq 3), never overwrite it.
    const built = await resume([
      message(0, 'user', 'hi'),
      message(1, 'assistant', 'hello'),
      message(2, 'user', 'dangling'),
    ]);
    expect(built.resumeState.turnCount).toBe(1); // only the one completed exchange survives projection
    expect(built.resumeState.messages.at(-1)?.role).toBe('assistant'); // the dangling user turn is trimmed
    expect(built.nextSequenceNumber).toBe(3); // continues past the durable orphan row, not over it
  });

  it('starts a never-messaged session at sequence 0', async () => {
    const built = await resume([]);
    expect(built.nextSequenceNumber).toBe(0);
    expect(built.resumeState.turnCount).toBe(0);
  });

  it('offers workflow names on a V10 resume only after the owner selects them', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-v10-resume-'));
    try {
      const legacy = RECOGNISED_BUILT_IN_DEFINITIONS.find(
        ({ tools }) => tools.includes('run_workflow') && !tools.includes('list_workflows'),
      );
      if (!legacy) throw new Error('Missing frozen workflow grant');
      const requests: LlmRequest[] = [];
      const built = await buildResumedChatSession({
        record: record({
          context: { workingDir: base, fsScopeTier: 'project' },
          agentSnapshot: {
            ...RESUME_AGENT,
            system_prompt: legacy.systemPrompt,
            tools: [...legacy.tools],
          },
        }),
        messages: [],
        operatorHomeDir: base,
        ...workflowRoot(base),
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        now: () => Date.parse(ISO),
        providers: scriptedResolver(
          [textTurn('before'), textTurn('after')],
          'anthropic',
          (request) => requests.push(request),
        ),
        delegation: createDelegationPort().delegates,
      });
      try {
        expect(built.agent.tools).not.toContain('list_workflows');
        const workflows = built.workflows;
        if (!workflows?.mayList) throw new Error('Missing list grant');
        const path = { path: base, dev: '0', ino: '1' };
        workflows.sharing.bind({
          destination: 'Chat',
          list: workflows.mayList,
          launch: true,
          current: () => true,
          changed: () => {},
          read: () =>
            Promise.resolve(
              new Map([
                [
                  'alpha',
                  {
                    digest: 'a',
                    expectedSourceDigest: 'a',
                    reviewedReferences: null,
                    expectedArtifactIdentity: { artifact: path, workspace: path, project: path },
                  },
                ],
              ]),
            ),
        });
        await built.session.sendMessage('hello');
        const page = await workflows.sharing.review();
        if (!page) throw new Error('Missing review');
        expect(await workflows.sharing.apply(page, ['alpha'], new AbortController().signal)).toBe(
          true,
        );
        await built.session.sendMessage('what workflows are shared?');
        expect(
          requests.map((r) => r.tools?.some((t) => t.name === 'list_workflows') ?? false),
        ).toEqual([false, true]);
      } finally {
        built.session.cancel();
        await built.recordedEvents;
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
  it('keeps separate inline workflow activity identities across repeated resumes', async () => {
    const base = mkdtempSync(join(tmpdir(), 'relavium-inline-resume-'));
    const yaml = `schema_version: '1.0'
workflow:
  id: check
  nodes:
    - { id: start, type: input }
    - { id: result, type: output }
  edges:
    - { from: start, to: result }
`;
    const saved = record({ context: { workingDir: base, fsScopeTier: 'project' } });
    const ids = new Set<string>();
    const { WorkflowEngine } = await import('@relavium/core');
    const launches = vi.spyOn(WorkflowEngine.prototype, 'start');
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const built = await buildResumedChatSession({
          record: saved,
          messages: [],
          operatorHomeDir: base,
          ...workflowRoot(base),
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          now: () => Date.parse(ISO),
          providers: scriptedResolver([
            callWithArgs('call-inline', 'run_workflow', { yaml }),
            textTurn('done'),
          ]),
          delegation: {
            invokeAgent: () => Promise.resolve({ status: 'refused', reason: 'no catalog' }),
            listAgents: () => Promise.resolve([]),
            delegateTask: (spec) => Promise.resolve({ status: 'refused', reason: spec.name }),
            delegationStatus: () => Promise.resolve([]),
            delegationControl: () => Promise.resolve({ status: 'refused', reason: 'none' }),
            saveAgent: () => Promise.resolve({ status: 'refused', reason: 'none' }),
          },
        });
        try {
          await built.session.sendMessage('run the workflow');
          const run = built.inlineWorkflows?.list()[0];
          expect(run).toMatchObject({
            workflowId: 'check',
            status: 'completed',
            costComplete: true,
          });
          expect(launches.mock.results.at(-1)?.value).toMatchObject({ runId: run?.id });
          if (run) ids.add(run.id);
        } finally {
          built.session.cancel();
          await built.recordedEvents;
        }
      }
      expect(ids.size).toBe(2);
    } finally {
      launches.mockRestore();
      rmSync(base, { recursive: true, force: true });
    }
  });

  it('the resumed session lands at idle and continues WITHOUT re-emitting session:started', async () => {
    const built = await resume([message(0, 'user', 'hi'), message(1, 'assistant', 'hello')]);
    // No start() — AgentSession.resume already landed at idle; sendMessage continues the conversation.
    await built.session.sendMessage('again');
    built.session.cancel();
    const events = await built.recordedEvents;

    const types = events.map((e) => e.type);
    expect(types).not.toContain('session:started'); // resume must not double the lifecycle-open event
    expect(types).toContain('session:turn_completed');
    const tokens = events.flatMap((e) => (e.type === 'agent:token' ? [e.token] : [])).join('');
    expect(tokens).toContain('continued');
  });

  it('rebinds the agent from the SNAPSHOT, not the record agentSlug (which may diverge after a rename)', async () => {
    // agentSlug diverges from the snapshot id; the resumed session must bind the SNAPSHOT's id, and the
    // live events' nodeId (= agentRef = agent.id) must follow the snapshot — not the stale slug.
    const built = await resume(
      [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      record({ agentSlug: 'old-slug' }),
    );
    expect(built.agent.id).toBe(RESUME_AGENT.id); // 'relavium-chat' from the snapshot, not 'old-slug'

    await built.session.sendMessage('go');
    built.session.cancel();
    const events = await built.recordedEvents;
    const token = events.find((e) => e.type === 'agent:token');
    expect(token?.type === 'agent:token' && token.nodeId).toBe(RESUME_AGENT.id);
  });

  it('seeds the budget governor with the carried cost — the first resumed turn trips the cap pre-egress', async () => {
    // A near-exhausted record (totalCostMicrocents far past a 1µ¢ cap): AgentSession.resume seeds the governor
    // via updateCost(carried), so the FIRST resumed turn's pre-egress check trips BEFORE any new cost:updated.
    // Without that seeding the carried spend would be invisible and the first turn would slip past the cap.
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'fail' },
      record: record({ totalCostMicrocents: 999_999 }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('should never stream')]),
    });
    await built.session.sendMessage('again');
    built.session.cancel();
    const events = await built.recordedEvents;

    const errorCodes = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errorCodes).toContain('budget_exceeded'); // tripped on the carried cost, no provider call
  });

  it('seeds the governor with the carried CONSERVATIVE total too (#W15-17, ADR-0074 §4)', async () => {
    // The CLI-layer spread that was previously untestable. A first attempt cloned the realized test above and
    // was VACUOUS: it left `totalCostMicrocents` high, so the cap tripped on the realized seeding either way
    // and deleting the conservative spread stayed green.
    //
    // A second attempt was vacuous for a DIFFERENT reason: with a 1µ¢ cap the next-worst-case ESTIMATE alone
    // exceeds it, so the turn trips whatever the seeding did.
    //
    // The isolating shape is a cap large enough that the estimate alone leaves headroom, ZERO realized cost,
    // and a conservative total that consumes all but 1µ¢ of it. Then the only thing that can trip pre-egress
    // is `restoreConservativeCost` having arrived — money the provider may ALREADY have billed for an attempt
    // that returned no trustworthy usage. Without it the resumed session starts at 0, keeps the whole cap as
    // headroom, and the turn goes through: the bypass ADR-0074 §4 exists to close.
    const built = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: { ...EMPTY_CHAT, maxCostMicrocents: 1_000_000_000, onExceed: 'fail' },
      record: record({ totalCostMicrocents: 0, totalConservativeMicrocents: 999_999_999 }),
      messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
      now: () => Date.parse(ISO),
      providers: scriptedResolver([textTurn('should never stream')]),
    });
    await built.session.sendMessage('again');
    built.session.cancel();
    const events = await built.recordedEvents;

    const errorCodes = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errorCodes).toContain('budget_exceeded'); // tripped on the CONSERVATIVE total alone
  });

  it('rejects a record with no stored agent snapshot as a clean exit-2 invocation fault', async () => {
    // The build is async now (2.R MCP connect), so the no-snapshot guard surfaces as a REJECTED promise.
    await expect(resume([], record({ agentSnapshot: undefined }))).rejects.toThrow(
      /no stored agent snapshot/,
    );
  });

  describe('MCP re-discovery on resume (2.R)', () => {
    // The snapshot stores the AUTHOR's agent (mcp_servers, NOT the dynamic ids); resume re-discovers fresh.
    const mcpSnapshot = {
      ...RESUME_AGENT,
      mcp_servers: [{ id: 'fs', transport: 'stdio' as const, command: 'my-server' }],
    };

    it('re-discovers the snapshot mcp_servers: original grant returned, the discovered tool routes, teardown closes', async () => {
      const calls: { name: string; args: unknown }[] = [];
      let closed = 0;
      const conn: McpConnection = {
        listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
        callTool: (name, args) => {
          calls.push({ name, args });
          return Promise.resolve({ content: [{ type: 'text', text: 'ok' }], isError: false });
        },
        close: () => {
          closed += 1;
          return Promise.resolve();
        },
      };
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({ agentSnapshot: mcpSnapshot }),
        messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([toolUseTurn('c1', 'mcp_fs_read'), textTurn('done')]),
        startMcpClient: () => realStartMcpClient([{ id: 'fs', open: () => Promise.resolve(conn) }]),
        consentGate: () => Promise.resolve(new Map()), // see `build` above (ADR-0084 §1)
      });
      // A resumed session's MCP tools are tier 3 too (ADR-0080) — same reason as `build()` above.
      built.attachEffectJournal((correlation) => createInMemoryEffectJournal(correlation));

      // The RETURNED agent is the ORIGINAL snapshot — its grant is not baked with the dynamic id, and it still
      // carries mcp_servers so a FUTURE resume re-discovers again (the persistence contract).
      expect(built.agent.tools).toEqual(mcpSnapshot.tools);
      expect(built.agent.mcp_servers).toEqual(mcpSnapshot.mcp_servers);
      expect(typeof built.closeMcp).toBe('function');

      // A resumed session is already idle — no start(); sendMessage continues. The call routing PROVES
      // withMcpGrant ran on the snapshot agent (else the call would be denied not_granted).
      await built.session.sendMessage('go');
      built.session.cancel();
      const events = await built.recordedEvents;
      const toolCall = events.find((e) => e.type === 'agent:tool_call');
      expect(toolCall?.type === 'agent:tool_call' && toolCall.toolId).toBe('mcp_fs_read');
      expect(calls).toEqual([{ name: 'read', args: {} }]);

      await built.closeMcp?.();
      expect(closed).toBe(1);
    });

    it('self-cleans on resume: a post-connect construction fault tears the just-connected client down', async () => {
      const { defs } = buildServerToolDefs('fs', [
        { name: 'read', inputSchema: { type: 'object' } },
      ]);
      let closed = 0;
      const collidingClient: McpClient = {
        capability: { call: () => Promise.resolve({ content: [], isError: false }) },
        toolDefs: [...defs, ...defs], // duplicate id ⇒ createToolRegistry throws post-connect
        toolIdsByServer: new Map(),
        childPids: [],
        skipped: [],
        close: () => {
          closed += 1;
          return Promise.resolve();
        },
      };
      const building = buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: record({ agentSnapshot: mcpSnapshot }),
        messages: [message(0, 'user', 'hi'), message(1, 'assistant', 'hello')],
        now: () => Date.parse(ISO),
        providers: scriptedResolver([textTurn('unused')]),
        startMcpClient: () => Promise.resolve(collidingClient),
        consentGate: () => Promise.resolve(new Map()), // see `build` above (ADR-0084 §1)
      });
      await expect(building).rejects.toThrow(/duplicate tool id/);
      expect(closed).toBe(1);
    });
  });
});

describe('swapAgentModel (ADR-0059 model-switch rule)', () => {
  it('swaps model + provider and DROPS the original fallback_chain, without mutating the input', () => {
    const original = {
      ...buildDefaultChatAgent('claude-sonnet-4-6'),
      fallback_chain: [{ model: 'gpt-5.5', provider: 'openai' as const, max_attempts: 2 }],
    };
    const frozenChain = original.fallback_chain;
    const next = swapAgentModel(original, 'claude-opus-4-8', 'anthropic');

    expect(next.model).toBe('claude-opus-4-8');
    expect(next.provider).toBe('anthropic');
    expect('fallback_chain' in next).toBe(false); // dropped — the new instance builds its own default plan
    // The input is untouched (a fresh copy): the original keeps its model + fallback_chain.
    expect(original.model).toBe('claude-sonnet-4-6');
    expect(original.fallback_chain).toBe(frozenChain);
  });

  it('is a no-op on fallback_chain for an agent that has none (no key materialized)', () => {
    const next = swapAgentModel(buildDefaultChatAgent('claude-sonnet-4-6'), 'gpt-5.5', 'openai');
    expect(next.model).toBe('gpt-5.5');
    expect(next.provider).toBe('openai');
    expect('fallback_chain' in next).toBe(false);
  });

  it('BINDS a passed reasoning-effort tier onto the swapped agent (ADR-0066)', () => {
    const next = swapAgentModel(
      buildDefaultChatAgent('claude-sonnet-4-6'),
      'claude-opus-4-8',
      'anthropic',
      'high',
    );
    expect(next.reasoning_effort).toBe('high');
  });

  it('DROPS a prior effort when none is passed (a non-reasoning target can’t carry a stale tier)', () => {
    const withEffort = {
      ...buildDefaultChatAgent('claude-opus-4-8'),
      reasoning_effort: 'max' as const,
    };
    const next = swapAgentModel(withEffort, 'deepseek-chat', 'deepseek'); // no reasoningEffort arg
    expect('reasoning_effort' in next).toBe(false); // dropped, not carried onto the new model
    expect(withEffort.reasoning_effort).toBe('max'); // the input is untouched (a fresh copy)
  });

  it('OVERWRITES a prior effort with the newly-picked tier', () => {
    const withEffort = {
      ...buildDefaultChatAgent('claude-opus-4-8'),
      reasoning_effort: 'low' as const,
    };
    const next = swapAgentModel(withEffort, 'claude-sonnet-4-6', 'anthropic', 'off');
    expect(next.reasoning_effort).toBe('off');
  });
});

describe('buildGovernorWiring', () => {
  // Seed the governor's cumulative directly via updateCost so the pre-egress projection trips the cap
  // regardless of model pricing — exercising the real fail/pause/warn behavior, not just the wiring shape.
  const OVER_CAP = requestInfo({ model: 'claude-sonnet-4-6', maxTokens: 1000 });

  it('is unbounded (no governor) when the cost cap is absent or 0', () => {
    expect(buildGovernorWiring(EMPTY_CHAT)).toBeUndefined();
    expect(buildGovernorWiring({ ...EMPTY_CHAT, maxCostMicrocents: 0 })).toBeUndefined();
  });

  it('enforces strict pricing without a USD cap', async () => {
    const governor = buildGovernorWiring({ ...EMPTY_CHAT, strictCostCap: true });
    if (governor === undefined) throw new Error('Strict policy needs a governor.');
    await expect(
      governor.preEgress(requestInfo({ model: 'synthetic-unpriced-model', maxTokens: 10 })),
    ).rejects.toThrow('has no price');
  });

  it('keeps route receipts held when the operator releases legacy conservative estimates', () => {
    const governor = buildGovernorWiring({
      ...EMPTY_CHAT,
      maxCostMicrocents: 10_000_000,
      onExceed: 'fail',
    });
    if (governor === undefined) throw new Error('The fixture needs a governor.');
    governor.restoreConservativeCost(1700, 1200);
    expect(governor.releaseConservativeCommitments()).toBe(500);
    expect(governor.conservativeState()).toMatchObject({
      microcents: 1200,
      routeHeldMicrocents: 1200,
    });
  });

  describe('durable conservative commitments (ADR-0074 §4)', () => {
    const wiringWithCap = () =>
      buildGovernorWiring({ ...EMPTY_CHAT, maxCostMicrocents: 10_000_000, onExceed: 'fail' });

    it('writes a commitment through the ATTACHED persister, with the model as the attribution key', async () => {
      const written: { model: string; estimateMicrocents: number }[] = [];
      const wiring = wiringWithCap();
      wiring?.attachConservativeWriter((c) => {
        written.push(c);
        return Promise.resolve();
      });

      const admission = await wiring?.preEgress(
        requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }),
      );
      admission?.settleAtReservedEstimate();
      // The barrier is what forces the write to have completed — the next pre-egress check awaits it.
      await wiring?.preEgress(requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }));

      expect(written).toHaveLength(1);
      expect(written[0]?.model).toBe('claude-haiku-4-5');
      expect(written[0]?.estimateMicrocents).toBeGreaterThan(0);
    });

    it('FAILS LOUDLY when a commitment is made before the writer is attached', async () => {
      // A commitment made before `attachConservativeWriter` runs makes the emit reject, which the governor's
      // barrier turns into a durability failure — the alternative being a silently dropped commitment, i.e.
      // money the cap forgets across a resume.
      //
      // Worth knowing how this test was nearly lost. I removed two earlier versions after a mutation check
      // showed them "staying green" — but the mutation had never been applied: my edit script matched a source
      // string that a prettier reflow had already changed, so it silently no-oped and I read an unmutated run as
      // proof of vacuity. The tests were probably fine; the harness was not. Verified properly this time —
      // replacing the reject with a silent resolve reddens this, with "promise resolved instead of rejecting".
      //
      // Two lines still earn their place. `expect(admission).toBeDefined()` pins that the emit path is reachable
      // AT ALL: it is only reached for a PRICED model, since an unpriced one gets no admission and
      // `settleAtReservedEstimate()` on `undefined` is a silent no-op. And the typed `toBeInstanceOf` matters
      // because a bare `.toThrow()` would also pass on a tripped cap.
      const wiring = wiringWithCap();
      const admission = await wiring?.preEgress(
        requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }),
      );
      expect(admission).toBeDefined(); // pins that the emit path is reachable AT ALL
      admission?.settleAtReservedEstimate();
      await expect(
        wiring?.preEgress(requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 })),
      ).rejects.toBeInstanceOf(CommitmentDurabilityError);
      expect(wiring?.conservativeState().durabilityBroken).toBe(true);
      // …and the debit is NOT rolled back: the provider may already have billed it.
      expect(wiring?.conservativeState().microcents).toBeGreaterThan(0);
    });

    it('exposes §1`s release, which persisting the total makes mandatory on this surface', async () => {
      // §1 names a long-lived chat as the harm case: "a single usage-less response would permanently shrink a
      // long-lived chat's cap with no way out". Shipping the persistence without the release would BE that.
      const wiring = wiringWithCap();
      wiring?.attachConservativeWriter(() => Promise.resolve());
      const admission = await wiring?.preEgress(
        requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }),
      );
      admission?.settleAtReservedEstimate();
      await wiring?.preEgress(requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }));

      const held = wiring?.conservativeState().microcents ?? 0;
      expect(held).toBeGreaterThan(0);
      expect(wiring?.releaseConservativeCommitments()).toBe(held);
      expect(wiring?.conservativeState().microcents).toBe(0);
    });
  });

  it('wires preEgress + updateCost when a positive cost cap is set', () => {
    const wiring = buildGovernorWiring({
      ...EMPTY_CHAT,
      maxCostMicrocents: 1000,
      onExceed: 'fail',
    });
    expect(wiring).toBeDefined();
    expect(typeof wiring?.preEgress).toBe('function');
    expect(typeof wiring?.updateCost).toBe('function');
  });

  it('releases the parent reservation when the nested cap refuses an attempt', async () => {
    const config = { ...EMPTY_CHAT, maxCostMicrocents: 800_000, onExceed: 'fail' as const };
    const parent = buildGovernorWiring(config);
    const child = buildGovernorWiring({ ...config, maxCostMicrocents: 1 });
    if (parent === undefined || child === undefined) throw new Error('Expected two governors');
    const info = requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 });
    await expect(admitNestedAttempt(parent.preEgress, child.preEgress, info)).rejects.toMatchObject(
      {
        code: 'budget_exceeded',
      },
    );
    const next = await parent.preEgress(info);
    expect(next?.reservedMicrocents).toBeGreaterThan(config.maxCostMicrocents / 2);
    next?.release();
  });

  it('keeps a nested commitment debit and marks durability broken when its write rejects', async () => {
    const wiring = buildGovernorWiring({
      ...EMPTY_CHAT,
      maxCostMicrocents: 1_000_000,
      onExceed: 'fail',
    });
    if (wiring === undefined) throw new Error('Expected a budget governor');
    const failure = new Error('the commitment ledger is unavailable');
    wiring.attachConservativeWriter(() => Promise.reject(failure));
    const admission = await admitNestedAttempt(
      wiring.preEgress,
      undefined,
      requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }),
    );
    expect(admission?.reservedMicrocents).toBeGreaterThan(0);
    admission?.settleAtReservedEstimate();
    await expect(wiring.flushBudgetCommitments()).rejects.toMatchObject({ cause: failure });
    expect(wiring.conservativeState()).toEqual({
      microcents: admission?.reservedMicrocents,
      durabilityBroken: true,
    });
  });

  it('keeps an inline route hold once without duplicating its receipt in the chat ledger', async () => {
    const config = { ...EMPTY_CHAT, maxCostMicrocents: 1_000_000, onExceed: 'fail' as const };
    const parent = buildGovernorWiring(config);
    const child = buildGovernorWiring(config);
    if (parent === undefined || child === undefined) throw new Error('Expected two governors');
    const write = vi.fn(() => Promise.resolve());
    parent.attachConservativeWriter(write);
    const forward = vi.fn(() => parent.flushBudgetCommitments());
    child.attachConservativeWriter(forward);
    const admission = await admitNestedAttempt(
      parent.preEgress,
      child.preEgress,
      requestInfo({ model: 'claude-haiku-4-5', maxTokens: 1000 }),
    );
    expect(admission?.reservedMicrocents).toBeGreaterThan(0);
    admission?.settleAtReservedEstimate({
      routeLedgerOwnsCommitment: true,
      forwardRouteCommitment: true,
    });
    await child.flushBudgetCommitments();
    expect(forward).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(parent.releaseConservativeCommitments()).toBe(0);
    expect(parent.conservativeState()).toEqual({
      microcents: admission?.reservedMicrocents,
      routeHeldMicrocents: admission?.reservedMicrocents,
      durabilityBroken: false,
    });
  });

  recordingCase(
    'distinguishes a deduplicated unpriced cap from missing usage and a strict refusal',
    async () => {
      await verifyRecording(['budget_unpriced'], async () => {
        const settings = { ...EMPTY_CHAT, maxCostMicrocents: 1_000_000 };
        const unknown = requestInfo({ model: 'my-self-hosted-model', maxTokens: 1000 });
        const wiring = buildGovernorWiring(settings);
        await wiring?.preEgress(unknown);
        await wiring?.preEgress(unknown);
        await expect(
          buildGovernorWiring({ ...settings, strictCostCap: true })?.preEgress(unknown),
        ).rejects.toBeInstanceOf(BudgetExceededError);
      });
    },
  );
  it('an UNPRICED model degrades to allow AND forwards the note to onUnpriced (ADR-0071 §K7)', async () => {
    const notes: string[] = [];
    const wiring = buildGovernorWiring(
      { ...EMPTY_CHAT, maxCostMicrocents: 1_000_000, onExceed: 'fail' },
      undefined,
      undefined,
      undefined,
      (note) => notes.push(note),
    );
    // A model neither the catalog nor a user prices — the pre-egress estimate throws, and the governor degrades to
    // allow. It must not reject (an unpriced self-hosted model is not a failure) but it must SAY so, once.
    await expect(
      wiring?.preEgress(requestInfo({ model: 'my-self-hosted-model', maxTokens: 1000 })),
    ).resolves.toBeUndefined();
    await expect(
      wiring?.preEgress(requestInfo({ model: 'my-self-hosted-model', maxTokens: 1000 })),
    ).resolves.toBeUndefined();
    expect(notes).toHaveLength(1); // deduped per model
    expect(notes[0]).toContain('my-self-hosted-model');
    expect(notes[0]).toContain('has no price');
  });

  it('strict_cost_cap BLOCKS an unpriced model instead of degrading (ADR-0071 §K7)', async () => {
    const wiring = buildGovernorWiring({
      ...EMPTY_CHAT,
      maxCostMicrocents: 1_000_000,
      onExceed: 'warn', // strict overrides on_exceed — a hard fail regardless
      strictCostCap: true,
    });
    await expect(
      wiring?.preEgress(requestInfo({ model: 'my-self-hosted-model', maxTokens: 1000 })),
    ).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it('on_exceed:fail — preEgress rejects with BudgetExceededError once the cap is exceeded', async () => {
    const wiring = buildGovernorWiring({ ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'fail' });
    wiring?.updateCost(999_999); // cumulative now far past the 1-microcent cap
    await expect(wiring?.preEgress(OVER_CAP)).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it('on_exceed default (pause_for_approval) — preEgress rejects with BudgetPauseError', async () => {
    // onExceed omitted ⇒ the wiring defaults to pause_for_approval (the REPL is the approval gate).
    const wiring = buildGovernorWiring({ ...EMPTY_CHAT, maxCostMicrocents: 1 });
    wiring?.updateCost(999_999);
    await expect(wiring?.preEgress(OVER_CAP)).rejects.toBeInstanceOf(BudgetPauseError);
  });

  recordingCase('counts a budget condition once even without a display', async () => {
    await verifyRecording(['budget_warning'], async () => {
      const wiring = buildGovernorWiring(
        { ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'warn' },
        undefined,
      );
      wiring?.updateCost(999999);
      for (let i = 0; i < 2; i++) {
        const hold = await wiring?.preEgress(OVER_CAP);
        hold?.release();
      }
    });
  });
  it('on_exceed:warn — preEgress is non-blocking, forwards once to onWarning, and suppresses repeats', async () => {
    const warnings: ChatBudgetWarning[] = [];
    const wiring = buildGovernorWiring(
      { ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'warn' },
      (warning) => warnings.push(warning),
    );
    wiring?.updateCost(999_999);
    const first = await wiring?.preEgress(OVER_CAP); // warn never blocks
    const second = await wiring?.preEgress(OVER_CAP); // still non-blocking the 2nd time
    first?.release();
    second?.release();
    // No realized cost landed between these checks, so the standing condition remains deduped.
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.limitMicrocents).toBe(1);
  });

  it('on_exceed:warn — preEgress resolves cleanly when NO onWarning surface is supplied (the common config)', async () => {
    // A user who sets max_cost_microcents but wires no warning surface: the absent callback must be a no-op,
    // never a rejection that would surface as an `internal` turn error.
    const wiring = buildGovernorWiring({ ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'warn' });
    wiring?.updateCost(999_999);
    // Assert the OUTCOME, not merely the absence of a throw: `warn` must still ADMIT the egress. Without this
    // the test would pass just as happily if admission stopped being granted altogether.
    const admission = await wiring?.preEgress(OVER_CAP);
    expect(admission).toBeDefined();
    expect(() => admission?.release()).not.toThrow();
  });

  it('on_exceed:warn — a throwing onWarning surface never rejects preEgress (warn stays non-blocking)', async () => {
    const wiring = buildGovernorWiring(
      { ...EMPTY_CHAT, maxCostMicrocents: 1, onExceed: 'warn' },
      () => {
        throw new Error('renderer blew up');
      },
    );
    wiring?.updateCost(999_999);
    // A misbehaving warn surface must NOT surface as an `internal` turn error — the throw is swallowed, AND
    // the egress is still admitted. Asserting both is what makes this fail for the right reason.
    const admission = await wiring?.preEgress(OVER_CAP);
    expect(admission).toBeDefined();
    expect(() => admission?.release()).not.toThrow();
  });
});

describe('buildChatSession + 2.5.A tool-host wiring (ADR-0055)', () => {
  /** Write a throwaway `.agent.yaml` granting `tools` (for the read-only + advertise-filter assertions). */
  function writeAgent(tools: readonly string[], fallback = false): string {
    const dir = mkdtempSync(join(tmpdir(), 'relavium-agent-'));
    const path = join(dir, 'a.agent.yaml');
    writeFileSync(
      path,
      [
        'id: custom-agent',
        'model: claude-sonnet-4-6',
        'provider: anthropic',
        'system_prompt: test agent',
        ...(fallback
          ? ['fallback_chain: [{ provider: anthropic, model: claude-haiku-4-5, max_attempts: 1 }]']
          : []),
        'tools:',
        ...tools.map((t) => `  - ${t}`),
        '',
      ].join('\n'),
    );
    return path;
  }

  it('read_file actually reads a real file through the wired fs host (end-to-end, not just the factory)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    writeFileSync(join(workspace, 'note.txt'), 'the file body');
    const built = await build({
      cwd: workspace,
      operatorHomeDir: workspace,
      outputStoreFactory: () => Promise.resolve(undefined),
      providers: scriptedResolver([
        callWithArgs('c1', 'read_file', { path: 'note.txt' }),
        textTurn('done'),
      ]),
    });
    built.session.start();
    await built.session.sendMessage('read note.txt');
    built.session.cancel();
    const events = await built.recordedEvents;

    const result = events.find((e) => e.type === 'agent:tool_result');
    expect(result?.type === 'agent:tool_result' && result.toolId).toBe('read_file');
    expect(result?.type === 'agent:tool_result' && result.success).toBe(true); // the wired read SUCCEEDED
    // No capability gap surfaced — the turn completed normally and the post-tool answer streamed.
    const errors = events.flatMap((e) =>
      e.type === 'session:turn_completed' && e.error !== undefined ? [e.error.code] : [],
    );
    expect(errors).toEqual([]);
  });

  it('write_file in a chat session is DENIED by the ask-mode approval floor (2.5.E) — no file on disk', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await build({
      cwd: workspace,
      agentRef: writeAgent(['write_file']),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'pwned' }),
      ]),
    });
    // The chat host is now WRITE-capable (chat-read-write); safety rests on the mode's fail-closed approval
    // regime the REPL activates before any turn. Apply the default `ask` mode here so this reflects production:
    // `ask` denies every governed dispatch (two-layer — the advertise-filter also hides write_file, but the
    // scripted model calls it anyway, so the confirm floor is what denies it).
    const env = makeChatModeEnv({
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      session: built.session,
      tools: built.tools,
      workspaceDir: workspace,
      prompt: () => Promise.resolve({ outcome: 'reject' }),
    });
    applyChatMode(env, 'ask');
    built.session.start();
    await built.session.sendMessage('write a file');
    built.session.cancel();
    const events = await built.recordedEvents;

    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' ? completed.error?.code : undefined).toBe(
      'tool_denied', // the ask-mode confirm floor denied the governed write (ADR-0057 EA3)
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false); // denied BEFORE any write — no file on disk
  });

  it('createChatModeControl (the LIVE wiring) gates a governed dispatch under the default ask regime: a declined card writes nothing and the turn continues (ADR-0117)', async () => {
    // Prove the PRODUCTION seam — createChatModeControl(built, store, { commandPaths: undefined }) applies the initial ask mode via the real
    // store.requestApproval prompt. The write is gated on a published card; declining it writes nothing and the
    // REFUSAL RETURNS to the model, so the turn goes on and completes (it used to end with `tool_denied`).
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await build({
      cwd: workspace,
      operatorHomeDir: workspace,
      outputStoreFactory: () => Promise.resolve(undefined),
      agentRef: writeAgent(['write_file']),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'pwned' }),
        textTurn('understood, I will not write it'),
      ]),
    });
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    createChatModeControl(built, store, { commandPaths: undefined }); // applies ask → the fail-closed regime is now active
    built.session.start();
    const turn = built.session.sendMessage('write a file');
    await vi.waitFor(
      () => expect(store.getSnapshot().approval?.request.toolId).toBe('write_file'),
      { timeout: 30_000 },
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false); // nothing lands while the card is open
    store.answerApproval({ outcome: 'reject', reason: 'not now' });
    await turn;
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(
      completed?.type === 'session:turn_completed' ? completed.error : 'missing',
    ).toBeUndefined();
    const refused = events.find((e) => e.type === 'agent:tool_result' && !e.success);
    expect(refused?.type === 'agent:tool_result' ? refused.outputSummary : '').toContain(
      'The user declined this tool call',
    );
    expect(existsSync(join(workspace, 'x.txt'))).toBe(false);
  });

  it('Esc at a card: the store rejects, the surface aborts in the same tick, and the call is recorded DENIED by the person, never cancelled, with no further model call (ADR-0115 §2; Ctrl+C takes the same store path, pinned in chat-store-approval-guard.test.ts and interrupt-wiring.test.tsx)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'write_file', { path: 'x.txt', content: 'pwned' }),
        textTurn('this model call must never happen'),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        agentRef: writeAgent(['write_file']),
        providers,
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      createChatModeControl(built, store, { commandPaths: undefined }); // ask mode: the write waits on a real card
      built.session.start();
      const turn = built.session.sendMessage('write a file');
      await vi.waitFor(
        () => expect(store.getSnapshot().approval?.request.toolId).toBe('write_file'),
        { timeout: 30_000 },
      );
      // What the surface does for an Esc or a Ctrl+C: the store settles the approval as a REJECTION and returns 'abort', and
      // the surface signals the abort, all in one synchronous stack.
      expect(store.handleReviewInput('', { escape: true })).toBe('abort');
      built.session.abort();
      await turn;
      built.session.cancel();
      const events = await built.recordedEvents;
      const result = events.find((e) => e.type === 'agent:tool_result');
      expect(result?.type === 'agent:tool_result' ? result.success : 'missing').toBe(false);
      expect(
        result?.type === 'agent:tool_result' ? result.outputSummary : '',
        'recorded as the person declining it, not as an unknown outcome',
      ).toContain('The user declined this tool call');
      const completed = events.find((e) => e.type === 'session:turn_completed');
      expect(completed?.type === 'session:turn_completed' ? completed.stopReason : 'missing').toBe(
        'aborted',
      );
      expect(requests, 'the abort stopped the turn: no second model call').toHaveLength(1);
      expect(existsSync(join(workspace, 'x.txt'))).toBe(false);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('createChatModeControl seeds the store effort from the agent + onSetEffort pushes a no-reseat override (ADR-0066)', async () => {
    const built = await build({
      chat: { ...EMPTY_CHAT, defaultModel: 'claude-opus-4-8', reasoningEffort: 'medium' },
    });
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const control = createChatModeControl(built, store, { commandPaths: undefined });
    // Seeded from the agent's effective tier — opus is reasoning-capable, so the footer shows it.
    expect(store.getSnapshot().reasoningEffort).toBe('medium');
    expect(built.session.reasoningEffort).toBe('medium');
    // onSetEffort pushes the SESSION override (no reseat) + updates the footer — effective next turn.
    control.onSetEffort('max');
    expect(built.session.reasoningEffort).toBe('max');
    expect(store.getSnapshot().reasoningEffort).toBe('max');
  });

  it('createChatModeControl surfaces NO effort on a non-reasoning model — the footer stays clear (ADR-0066)', async () => {
    const built = await build({
      chat: { ...EMPTY_CHAT, defaultModel: 'gpt-4o', reasoningEffort: 'high' },
    });
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    createChatModeControl(built, store, { commandPaths: undefined });
    // The config default is baked onto the agent, but gpt-4o has no reasoning tier — the footer shows nothing
    // (the tier is gated off at send anyway), so a user is never shown an inert effort.
    expect(store.getSnapshot().reasoningEffort).toBeUndefined();
  });

  it('createChatModeControl ask: denies an EGRESS-class dispatch too (http_request), not just fs_write', async () => {
    // The confirm floor rejects EVERY governed class; prove the egress class end-to-end (governedAction maps
    // http_request → 'egress', a distinct ToolActionClass) — the deny happens BEFORE dispatch, so the egress
    // arm's fetch never runs (no outbound request), and the turn fails tool_denied.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await build({
      cwd: workspace,
      agentRef: writeAgent(['http_request']),
      providers: scriptedResolver([
        callWithArgs('c1', 'http_request', { url: 'https://example.test/x' }),
      ]),
    });
    createChatModeControl(built, createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND), {
      commandPaths: undefined,
    }); // ask regime active
    built.session.start();
    await built.session.sendMessage('fetch a url');
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(completed?.type === 'session:turn_completed' ? completed.error?.code : undefined).toBe(
      'tool_denied',
    );
  });

  it('createChatModeControl plan: refuses an OS-class dispatch too (read_clipboard) — the exfil sink is gated, and the refusal returns to the model', async () => {
    // ADR-0057 §security review: read_clipboard reads ambient secret-bearing OS state, so it is a governed os
    // action — refused in plan (never advertised, and the confirm floor refuses it if the model calls it anyway).
    // ADR-0117: the refusal is a fixed mode text that returns to the model, so the turn continues.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await build({
      cwd: workspace,
      agentRef: writeAgent(['read_clipboard']),
      providers: scriptedResolver([
        callWithArgs('c1', 'read_clipboard', {}),
        textTurn('I cannot read the clipboard in plan mode'),
      ]),
    });
    const control = createChatModeControl(
      built,
      createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND),
      { commandPaths: undefined },
    );
    control.onModeChange('plan'); // the read-only regime
    built.session.start();
    await built.session.sendMessage('read my clipboard');
    built.session.cancel();
    const events = await built.recordedEvents;
    const completed = events.find((e) => e.type === 'session:turn_completed');
    expect(
      completed?.type === 'session:turn_completed' ? completed.error : 'missing',
    ).toBeUndefined();
    const refused = events.find((e) => e.type === 'agent:tool_result' && !e.success);
    expect(refused?.type === 'agent:tool_result' ? refused.outputSummary : '').toContain(
      'not available in the current mode (plan mode is read-only)',
    );
  });

  it('createChatModeControl ask: an APPROVE lets the governed write through the store prompt', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const built = await build({
      cwd: workspace,
      operatorHomeDir: workspace,
      outputStoreFactory: () => Promise.resolve(undefined),
      agentRef: writeAgent(['write_file']),
      providers: scriptedResolver([
        callWithArgs('c1', 'write_file', { path: 'ok.txt', content: 'hi' }),
        textTurn('done'),
      ]),
    });
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const control = createChatModeControl(built, store, { commandPaths: undefined });
    control.onModeChange('ask'); // the default: a card for each governed write
    built.session.start();
    const turn = built.session.sendMessage('write a file');
    // Drive the interactive prompt: wait for the published approval, then approve it.
    await vi.waitFor(
      () => expect(store.getSnapshot().approval?.request.toolId).toBe('write_file'),
      { timeout: 30_000 },
    );
    store.answerApproval({ outcome: 'approve', scope: 'once' });
    await turn;
    built.session.cancel();
    const events = await built.recordedEvents;
    expect(existsSync(join(workspace, 'ok.txt'))).toBe(true); // approved ⇒ the write landed
    expect(readFileSync(join(workspace, 'ok.txt'), 'utf8')).toBe('hi');
    // EA5 end-to-end: a real AgentSession turn → real registry confirmDispatch → the emit lands on the handle
    // stream (locks the full compose the unit tests only prove per-hop — nodeId stamped, action-bound preview).
    const approvalEvent = events.find((e) => e.type === 'agent:approval_requested');
    expect(approvalEvent?.type).toBe('agent:approval_requested');
    if (approvalEvent?.type === 'agent:approval_requested') {
      expect(approvalEvent.toolId).toBe('write_file');
      expect(approvalEvent.action).toBe('fs_write');
      expect(approvalEvent.preview.path).toContain('ok.txt'); // the resolved target, nodeId-stamped by the session
    }
  });

  it('threads [chat].max_tool_turns into the session as the hard stop: the round the model asks for past it is held, not run (ADR-0136)', async () => {
    // Three rounds are asked for; with a limit of 1 the first runs and the second is HELD, so the turn ends with
    // turn_limit after two provider calls and ONE tool dispatch (before ADR-0136 the second round ran too).
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      writeFileSync(join(workspace, 'a.txt'), 'a');
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'read_file', { path: 'a.txt' }),
        callWithArgs('c2', 'read_file', { path: 'a.txt' }),
        callWithArgs('c3', 'read_file', { path: 'a.txt' }),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        chat: { ...EMPTY_CHAT, maxToolTurns: 1 },
        agentRef: writeAgent(['read_file']),
        providers,
      });
      built.session.start();
      await built.session.sendMessage('read it repeatedly');
      built.session.cancel();
      const events = await built.recordedEvents;
      const completed = events.find((e) => e.type === 'session:turn_completed');
      expect(completed?.type === 'session:turn_completed' ? completed.error?.code : 'none').toBe(
        'turn_limit',
      );
      expect(requests).toHaveLength(2);
      expect(events.filter((e) => e.type === 'agent:tool_call')).toHaveLength(1);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('wires the checkpoint hook from the interactive surface: it is asked at `checkpoint_tool_turns`, "continue" runs the held round and "stop" ends the turn (ADR-0136 §2)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      writeFileSync(join(workspace, 'a.txt'), 'a');
      const asked: Array<{ rounds: number; interval: number }> = [];
      const answers: Array<'continue' | 'stop'> = ['continue', 'stop'];
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'read_file', { path: 'a.txt' }),
        callWithArgs('c2', 'read_file', { path: 'a.txt' }),
        callWithArgs('c3', 'read_file', { path: 'a.txt' }),
        callWithArgs('c4', 'read_file', { path: 'a.txt' }),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        // The hard stop is far away; the checkpoint is every round, so it is the hook that decides.
        chat: { ...EMPTY_CHAT, maxToolTurns: 16, checkpointToolTurns: 1 },
        checkpoint: (info) => {
          asked.push({ rounds: info.rounds, interval: info.interval });
          return Promise.resolve(answers.shift() ?? 'stop');
        },
        agentRef: writeAgent(['read_file']),
        providers,
      });
      built.session.start();
      await built.session.sendMessage('read it repeatedly');
      built.session.cancel();
      const events = await built.recordedEvents;
      // Asked before the second round (1 dispatched) and before the third (2 dispatched); the second answer stops it.
      expect(asked).toEqual([
        { rounds: 1, interval: 1 },
        { rounds: 2, interval: 1 },
      ]);
      expect(events.filter((e) => e.type === 'agent:tool_call')).toHaveLength(2);
      expect(requests).toHaveLength(3);
      const completed = events.find((e) => e.type === 'session:turn_completed');
      expect(completed?.type === 'session:turn_completed' ? completed.error?.code : 'none').toBe(
        'turn_limit',
      );
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('without a checkpoint hook (a surface nobody can answer at) `max_tool_turns` is the hard stop and `checkpoint_tool_turns` is not read (ADR-0136 §1)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      writeFileSync(join(workspace, 'a.txt'), 'a');
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'read_file', { path: 'a.txt' }),
        callWithArgs('c2', 'read_file', { path: 'a.txt' }),
        callWithArgs('c3', 'read_file', { path: 'a.txt' }),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        chat: { ...EMPTY_CHAT, maxToolTurns: 2, checkpointToolTurns: 1 },
        agentRef: writeAgent(['read_file']),
        providers,
      });
      built.session.start();
      await built.session.sendMessage('read it repeatedly');
      built.session.cancel();
      const events = await built.recordedEvents;
      expect(events.filter((e) => e.type === 'agent:tool_call')).toHaveLength(2);
      expect(requests).toHaveLength(3);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('keeps the engine bounds for a one-shot `agent run`: the chat limits are not read (ADR-0136 §1)', async () => {
    // An operator's raised [preferences] limit must never reach an unattended run, and a project's lowered one is a chat
    // matter too: with `maxToolTurns: 1` a chat holds the second round, a one-shot (16) runs all three.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      writeFileSync(join(workspace, 'a.txt'), 'a');
      const { providers } = capturingResolver([
        callWithArgs('c1', 'read_file', { path: 'a.txt' }),
        callWithArgs('c2', 'read_file', { path: 'a.txt' }),
        callWithArgs('c3', 'read_file', { path: 'a.txt' }),
        textTurn('done'),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        chat: { ...EMPTY_CHAT, maxToolTurns: 1, maxToolCorrections: 0 },
        oneShot: true,
        agentRef: writeAgent(['read_file']),
        providers,
      });
      built.session.start();
      await built.session.sendMessage('read it three times');
      built.session.cancel();
      const events = await built.recordedEvents;
      const completed = events.find((e) => e.type === 'session:turn_completed');
      expect(
        completed?.type === 'session:turn_completed' ? completed.error : 'none',
      ).toBeUndefined();
      expect(events.filter((e) => e.type === 'agent:tool_call')).toHaveLength(3);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('keeps the engine correction budget for a one-shot `agent run` too: a zero chat budget is not read (ADR-0136 §1)', async () => {
    // A chat with `maxToolCorrections: 0` ends on the first failing round (the test below). A one-shot keeps 3, so the model gets a
    // second request after the failed read.
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'read_file', { path: 'missing.txt' }),
        textTurn('done'),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        chat: { ...EMPTY_CHAT, maxToolCorrections: 0 },
        oneShot: true,
        agentRef: writeAgent(['read_file']),
        providers,
      });
      built.session.start();
      await built.session.sendMessage('read a file that is not there');
      built.session.cancel();
      const events = await built.recordedEvents;
      const completed = events.find((e) => e.type === 'session:turn_completed');
      expect(
        completed?.type === 'session:turn_completed' ? completed.error : 'none',
      ).toBeUndefined();
      expect(requests).toHaveLength(2);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it.each([
    ['not-created/report.md', 'missing_parent', 'The folder is missing.'],
    ['.git/report.md', 'protected', 'This path is protected.'],
  ] as const)(
    '4B keeps a published file separate from the last refusal %s',
    async (path, refusal, copy) => {
      const workspace = mkdtempSync(join(tmpdir(), 'relavium-stop-'));
      const agentRef = writeAgent(['read_file', 'write_file']);
      onTestFinished(() => {
        rmSync(workspace, { recursive: true, force: true });
        rmSync(dirname(agentRef), { recursive: true, force: true });
      });
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'write_file', { path: 'first.txt', content: 'first' }),
        callWithArgs('c2', 'read_file', { path: 'absent.txt' }),
        callWithArgs('c3', 'write_file', { path, content: 'private second report' }),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        agentRef,
        providers,
        outputStoreFactory: () => Promise.resolve(undefined),
        chat: { ...EMPTY_CHAT, maxToolCorrections: 1 },
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      const unsubscribe = built.handle.subscribe((event) => store.apply(event));
      try {
        createChatModeControl(built, store, { commandPaths: undefined });
        built.session.start();
        const turn = built.session.sendMessage('Write reports');
        await vi.waitFor(
          () => expect(store.getSnapshot().approval?.request.toolId).toBe('write_file'),
          { timeout: 30_000 },
        );
        store.answerApproval({ outcome: 'approve', scope: 'once' });
        await turn;
        store.flush();
        const { state, toolDisplays } = store.getSnapshot();
        const text = wrapTranscript(state.transcript, 200, false, toolDisplays)
          .map((line) => line.text)
          .join(' ');
        expect(text).toContain(copy);
        expect(text).toContain('File written. A later step failed.');
        expect(text).not.toMatch(/private second report|outside this session/u);
        expect(readFileSync(join(workspace, 'first.txt'), 'utf8')).toBe('first');
        expect(existsSync(join(workspace, dirname(path)))).toBe(false);
        expect(requests).toHaveLength(3);
        built.session.cancel();
        const events = await built.recordedEvents;
        const completed = events.filter((event) => event.type === 'session:turn_completed');
        expect(completed).toHaveLength(1);
        expect(completed[0]?.toolStop).toEqual({
          written: true,
          limit: 'correction_limit',
          refusal,
        });
        expect(completed[0]?.toolHistory?.map((pair) => pair.result.outcome)).toEqual([
          'ok',
          'error',
          refusal === 'protected' ? 'denied' : 'error',
        ]);
        expect(events.filter((event) => event.type === 'agent:approval_requested')).toHaveLength(1);
      } finally {
        unsubscribe();
        built.session.cancel();
        await built.whenHostSafeToClose();
      }
    },
  );

  it('threads [chat].max_tool_corrections: a zero budget ends the turn on the first round in which nothing ran (ADR-0136)', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    try {
      const { providers, requests } = capturingResolver([
        callWithArgs('c1', 'read_file', { path: 'missing.txt' }),
        callWithArgs('c2', 'read_file', { path: 'missing.txt' }),
      ]);
      const built = await build({
        cwd: workspace,
        operatorHomeDir: workspace,
        outputStoreFactory: () => Promise.resolve(undefined),
        chat: { ...EMPTY_CHAT, maxToolCorrections: 0 },
        agentRef: writeAgent(['read_file']),
        providers,
      });
      built.session.start();
      await built.session.sendMessage('read a file that is not there');
      built.session.cancel();
      const events = await built.recordedEvents;
      const completed = events.find((e) => e.type === 'session:turn_completed');
      expect(completed?.type === 'session:turn_completed' ? completed.error?.code : 'none').toBe(
        'tool_failed',
      );
      expect(requests).toHaveLength(1); // the default of 3 would have given the model more rounds
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it.each([false, true])(
    'auto: protected file existing=%s is refused before approval, cache, native effect or payload exposure, and the refusal returns to the model (ADR-0117, ADR-0118)',
    async (existing) => {
      const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
      const protectedDir = join(workspace, '.git');
      const target = join(protectedDir, 'config');
      if (existing) {
        // A real existing target must remain byte-for-byte intact too.
        mkdirSync(protectedDir);
        writeFileSync(target, 'existing-protected-content');
      }
      const remember = vi.spyOn(ApprovalCache.prototype, 'rememberAlways');
      const native = vi.spyOn(nativeMetadata, 'loadNativeMetadataProtocol');
      try {
        const { providers, requests } = capturingResolver([
          callWithArgs('c1', 'write_file', {
            path: '.git/config',
            content: 'protected-write-payload-canary',
          }),
          textTurn('I cannot write there; I will choose another path.'),
        ]);
        const built = await build({
          cwd: workspace,
          operatorHomeDir: workspace,
          outputStoreFactory: () => Promise.resolve(undefined),
          agentRef: writeAgent(['write_file']),
          providers,
        });
        let claims = 0;
        built.attachEffectJournal((correlation) => {
          const journal = createInMemoryEffectJournal(correlation);
          return {
            ...journal,
            prepare: (...args) => {
              claims += 1;
              return journal.prepare(...args);
            },
          };
        });
        const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
        const prompt = vi.spyOn(store, 'requestApproval');
        createChatModeControl(built, store, {
          commandPaths: undefined,
          autoAcceptance: acceptanceStub().acceptance,
        }).onModeChange('auto');
        built.session.start();
        await built.session.sendMessage('write a protected file');
        built.session.cancel();
        const events = await built.recordedEvents;
        const completed = events.find((event) => event.type === 'session:turn_completed');
        // The turn CONTINUES: a lexically protected path is a refusal the model can answer, not a dead end.
        expect(
          completed?.type === 'session:turn_completed' ? completed.error : 'no event',
        ).toBeUndefined();
        // The model's next request carries one fixed refusal text as an error result, naming no list and no target
        // state — the same words whether or not `.git/config` exists.
        expect(requests).toHaveLength(2);
        const secondRequest = JSON.stringify(requests[1]?.messages);
        expect(secondRequest).toContain(
          'write_file: this path is protected and cannot be written; ask the user to make the change if it is needed',
        );
        expect(secondRequest).not.toContain('credential store');
        expect(secondRequest).toContain('"isError":true'); // it comes back as an ERROR result the model can answer
        expect(prompt).not.toHaveBeenCalled();
        expect(store.getSnapshot().approval).toBeUndefined();
        expect(events.some((event) => event.type === 'agent:approval_requested')).toBe(false);
        expect(remember).not.toHaveBeenCalled();
        expect(native).not.toHaveBeenCalled();
        expect(claims).toBe(0);
        expect(JSON.stringify(events)).not.toContain('protected-write-payload-canary');
        expect(JSON.stringify(events)).not.toContain('existing-protected-content');
        if (existing) expect(readFileSync(target, 'utf8')).toBe('existing-protected-content');
        else expect(existsSync(protectedDir)).toBe(false);
      } finally {
        remember.mockRestore();
        native.mockRestore();
        rmSync(workspace, { recursive: true, force: true });
      }
    },
  );

  it.each([
    'no-profile',
    'profile',
    'approve',
    'withdraw',
    'suspend',
    'decline',
    'recipient',
    'get-recipient',
    'prepared',
    'abort',
    'failure',
    'transport-abort',
    'blocked',
    'invalid-field',
    'invalid-header',
    'fallback-drift',
    'auth',
    'content_filter',
    'late-change',
    'sent',
  ] as const)(
    'reviews authored HTTP privately and rechecks the live authority (%s)',
    async (action) => {
      const cwd = mkdtempSync(join(tmpdir(), 'relavium-http-'));
      const configPath = join(cwd, 'operator.toml');
      writeFileSync(configPath, '[chat_http]\nallowed_domains=["api.example"]');
      const runtime = createStartingModeRuntime(
        loadChatConfig({ cwd, home: cwd, configPath }),
        true,
      );
      const { startingMode } = runtime.forBuild(cwd);
      const blocked =
        action === 'blocked' || action === 'invalid-field' || action === 'invalid-header';
      const drift = action === 'fallback-drift';
      const lookups: boolean[] = [];
      const url = blocked
        ? 'https://api.example/guide?token=request-canary'
        : 'https://api.example:9443/guide?q=request-canary';
      const modelFailure =
        action === 'auth' || action === 'late-change' || action === 'content_filter';
      const uncertain = action === 'failure' || action === 'transport-abort';
      let current = true;
      const { providers, requests } = capturingResolver(
        [
          callWithArgs('request', 'http_request', {
            url,
            ...(action === 'get-recipient'
              ? {}
              : {
                  method: 'POST',
                  headers:
                    action === 'invalid-header'
                      ? { 'https://u:pw1@h/x': 'one', 'https://u:pw2@h/x': 'two' }
                      : { Accept: 'text/plain' },
                  body: 'body-canary',
                }),
            ...(action === 'invalid-field' ? { unknown_field: 1 } : {}),
          }),
          drift
            ? [
                {
                  type: 'error',
                  error: {
                    kind: 'rate_limit',
                    status: 429,
                    retryAfterMs: 1,
                    retryable: true,
                    provider: 'anthropic',
                    message: 'synthetic',
                  },
                },
              ]
            : modelFailure
              ? [
                  {
                    type: 'error',
                    error: {
                      kind: action === 'content_filter' ? 'content_filter' : 'auth',
                      retryable: false,
                      provider: 'anthropic',
                      message: 'synthetic',
                    },
                  },
                ]
              : textTurn('done'),
        ],
        (count) => {
          if (count === 2 && (action === 'late-change' || drift)) current = false;
        },
      );
      const sends: unknown[] = [];
      const { composeNetworkProfiles } = await import('../web/installed-profiles.js');
      const { offlineWebEgress } = await import('../web/offline-egress.test-support.js');
      const egress = offlineWebEgress();
      egress.resolveHost.mockResolvedValue(['93.184.216.34']);
      egress.openConnection.mockImplementation((hop) => {
        sends.push(hop);
        return Promise.resolve({
          status: 200,
          location: undefined,
          headers: { 'content-type': 'text/plain' },
          dispose: vi.fn(),
          body: {
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield Buffer.from('response-canary');
            },
          },
        });
      });
      const networkProfiles = composeNetworkProfiles({ authoredHttp: true }, egress, () => true);
      if (!networkProfiles) throw new Error('Missing controlled HTTP profile');
      const built = await buildChatSession({
        cwd,
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        agentRef: writeAgent(['http_request'], drift),
        providers: {
          ...providers,
          endpointKind: () => 'official',
          endpointBaseIdentity: () => 'https://api.anthropic.com',
          keyFor: () => {
            lookups.push(current);
            if (!current) throw new Error('model binding changed');
            return 'test-key';
          },
          endpointCurrent: () => current,
        },
        ...(action === 'profile'
          ? { operatorHomeDir: cwd, operatorConfigPath: configPath, networkProfiles }
          : {
              ...(action === 'no-profile' ? {} : { networkProfiles }),
              toolHost: {
                egress: {
                  fetch: (request) => {
                    sends.push(request);
                    if (action === 'failure') throw new Error('request-canary');
                    if (action === 'transport-abort')
                      throw new DOMException('Stopped', 'AbortError');
                    if (action === 'sent') current = false;
                    return Promise.resolve({ status: 200, headers: {}, body: 'response-canary' });
                  },
                },
              },
            }),
      });
      let discarded = 0;
      built.attachEffectJournal((correlation) => {
        const journal = createInMemoryEffectJournal(correlation);
        return {
          ...journal,
          prepare: async (...input) => {
            const verdict = await journal.prepare(...input);
            if (action === 'abort') built.session.abort();
            if (action === 'prepared') {
              writeFileSync(configPath, '[chat_http]\nallowed_domains=[]');
              runtime.forBuild(cwd);
            }
            return verdict;
          },
          discard: async (...input) => {
            discarded++;
            await journal.discard(...input);
          },
        };
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      createChatModeControl(built, store, { commandPaths: undefined });
      built.session.start();
      const turn = built.session.sendMessage('check the guide');
      try {
        if (action === 'no-profile') {
          expect(built.wiredTools).not.toContain('http_request');
          await turn;
          expect(requests[0]?.tools?.map((t) => t.name) ?? []).not.toContain('http_request');
          expect(sends).toHaveLength(0);
          return;
        }
        if (blocked) {
          await turn;
          expect(store.getSnapshot().approval).toBeUndefined();
          expect(sends).toHaveLength(0);
          return;
        }
        await vi.waitFor(
          () => expect(store.getSnapshot().approval?.request.toolId).toBe('http_request'),
          { timeout: 4000 },
        );
        const card = store.getSnapshot();
        expect(card.approval?.cacheable).toBe(false);
        const local = card.review?.document?.fields.map(({ text }) => text).join(' ');
        for (const text of [
          ...(action === 'get-recipient' ? ['GET'] : ['POST', 'body-canary', 'text/plain']),
          url,
          'anthropic',
          'claude-sonnet-4-6',
        ])
          expect(local).toContain(text);
        expect(JSON.stringify([card.approval, ...card.toolDisplays.values()])).not.toContain(
          'canary',
        );
        expect(requests[0]?.tools?.some((t) => t.name === 'http_request')).toBe(true);
        expect(sends).toEqual([]);
        if (action === 'withdraw') {
          writeFileSync(configPath, '[chat_http]\nallowed_domains=[]');
          runtime.forBuild(cwd);
        }
        if (action === 'suspend') {
          writeFileSync(configPath, 'broken [');
          expect(() => runtime.forBuild(cwd)).toThrow();
        }
        if (action === 'withdraw' || action === 'suspend') {
          expect(store.getSnapshot().approval).toBeUndefined();
          expect(store.getSnapshot().review).toBeUndefined();
          if (action === 'suspend') {
            writeFileSync(configPath, '[chat_http]\nallowed_domains=["api.example"]');
            runtime.forBuild(cwd);
          }
        }
        if (action === 'recipient' || action === 'get-recipient') current = false;
        store.answerApproval(
          action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
        );
        await turn;
        expect(sends).toHaveLength(
          action === 'approve' ||
            action === 'profile' ||
            action === 'sent' ||
            uncertain ||
            modelFailure ||
            drift
            ? 1
            : 0,
        );
        if (action === 'prepared' || action === 'abort') expect(discarded).toBe(1);
        if (action === 'abort' || uncertain) {
          const { state, toolDisplays } = store.getSnapshot();
          const row = wrapTranscript(state.transcript, 140, false, toolDisplays)
            .map((line) => line.text)
            .join(' ');
          expect(row.includes('Request not sent')).toBe(!uncertain);
          expect(/outcome unknown/iu.test(row)).toBe(uncertain);
          expect([...toolDisplays.values()][0]?.outcome).toBe(uncertain ? 'unknown' : 'failure');
        }
        if (action === 'sent' || action === 'recipient' || action === 'get-recipient' || uncertain)
          expect(requests).toHaveLength(1);
        expect(store.getSnapshot().review).toBeUndefined();
        if (action === 'approve' || action === 'profile' || modelFailure) {
          expect(sends[0]).toMatchObject({
            method: 'POST',
            url,
            body: 'body-canary',
            headers: { Accept: 'text/plain' },
          });
          expect(JSON.stringify(requests.at(-1)?.messages)).toContain('response-canary');
        } else if (action === 'abort' || action === 'suspend' || uncertain)
          expect(built.wiredTools).toContain('http_request');
        else if (action !== 'decline') expect(built.wiredTools).not.toContain('http_request');
      } finally {
        built.session.cancel();
        const events = await built.recordedEvents;
        rmSync(cwd, { recursive: true, force: true });
        const ended = events.find((e) => e.type === 'session:turn_completed');
        if (uncertain) expect(ended?.error?.code).toBe('effect_needs_attention');
        if (modelFailure) {
          expect(requests).toHaveLength(2);
          expect(ended?.error?.code).toBe(
            action === 'content_filter' ? 'content_filter' : 'provider_auth',
          );
          const hint = errorRecoveryHint(ended?.error?.code, ended?.error?.message, {
            toolsRan: true,
          });
          expect(hint).toContain('Check the target');
          expect(hint).not.toContain('resend');
        }
        if (action === 'withdraw' || action === 'suspend' || blocked || action === 'prepared') {
          expect(requests).toHaveLength(1);
          expect(ended?.error?.code).toBe('tool_denied');
        }
        if (action === 'decline') {
          expect(requests).toHaveLength(2);
          expect(ended?.error).toBeUndefined();
        }
        if (drift) {
          expect(lookups).not.toContain(false);
          expect(requests).toHaveLength(2);
        }
        if (action === 'sent' || drift) {
          expect(ended?.error?.message).toContain('Results withheld');
          expect(ended?.interruption).toEqual({ reason: 'failed', code: 'validation' });
          expect(errorRecoveryHint(ended?.error?.code, ended?.error?.message)).toContain(
            'Do not repeat',
          );
        }
        if (action === 'recipient' || action === 'get-recipient') {
          expect(ended?.error?.code).toBe('tool_denied');
          expect(ended?.error?.message).toContain('/models');
        }
        expect(JSON.stringify(events)).not.toContain('canary');
      }
    },
  );

  it('hides authored HTTP without current domain and review authority while retaining the original grant', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-ws-'));
    const { providers, requests } = capturingResolver([textTurn('hi')]);
    const built = await build({
      cwd: workspace,
      agentRef: writeAgent(['read_file', 'http_request']), // egress IS wired in the full-capability chat host
      providers,
    });
    built.session.start();
    await built.session.sendMessage('go');
    built.session.cancel();
    await built.recordedEvents;

    const advertised = (requests[0]?.tools ?? []).map((t) => t.name);
    expect(advertised).toContain('read_file'); // fs wired ⇒ advertised
    expect(advertised).not.toContain('http_request');
    expect(built.agent.tools).toEqual(['read_file', 'http_request']); // the ORIGINAL keeps the author's grant
  });
});

/** These ledger fixtures deliberately isolate output reservations from prompt input. */
function requestInfo(input: { model: string; maxTokens: number }): PreEgressInfo {
  const identity = {
    ...input,
    provider: 'anthropic' as const,
    endpoint: 'official' as const,
    providerOptions: undefined,
  };
  return {
    ...identity,
    route: 'text',
    inputTokensEstimate: 0,
    maxTokensEstimate: undefined,
    outputCapPlan: prepareOutputCapPlan(identity),
  };
}

it('reads the attached initial usage snapshot once across a streamed turn', async () => {
  const ids = deterministicIds();
  const chunks: StreamChunk[] = Array.from({ length: 100 }, () => ({
    type: 'text_delta',
    text: '.',
  }));
  chunks.push(stop());
  const built = await buildFreshSession({
    requestContext: 'none',
    instructions: noInstructions,
    chat: EMPTY_CHAT,
    agentRef: undefined,
    cwd: '/workspace',
    projectConfigDir: undefined,
    ...ids,
    providers: scriptedResolver([chunks]),
  });
  built.attachEffectTurnAllocator(() => 1);
  const initialCoverage = vi.fn(() => ({
    coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
    models: [],
    started: true,
    highWater: 0,
  }));
  built.attachUsageWriter({
    initialCoverage,
    begin: (draft) =>
      Promise.resolve(
        Object.freeze({
          producerId: 'memoized',
          ordinal: 1,
          dispatchId: draft.nodeId,
          round: draft.round,
          chainAttempt: draft.chainAttempt,
        }),
      ),
    disposition: () => undefined,
    record: () => undefined,
  });
  built.session.start();
  await built.session.sendMessage('stream');
  await built.whenHostSafeToClose();
  expect(initialCoverage).toHaveBeenCalledTimes(1);
});

describe('owned session MCP startup cancellation', () => {
  it.each(
    (['fresh', 'resumed'] as const).flatMap((surface) =>
      (['caller-unlink', 'owner-unlink', 'partial-add', 'partial-add-during-abort'] as const).map(
        (fault) => ({
          surface,
          fault,
          obligation:
            fault === 'partial-add'
              ? 'partial attachment and held close'
              : 'discovery cancellation and held close',
        }),
      ),
    ),
  )(
    '$surface retains $fault uncertainty through $obligation without inventing close ACK',
    async ({ surface, fault }) => {
      const f = invocationFixture();
      const owner = new SessionWorkOwner(f.invocation, 'chat', {
        cancel: () => undefined,
        cleanup: () => Promise.resolve(),
      });
      const primary = new Error('foreign caller signal fault');
      const partialAdd = fault === 'partial-add' || fault === 'partial-add-during-abort';
      let aborted = false;
      let allowRemoval = false;
      const listeners = new Set<() => void>();
      const caller: AbortSignalLike = {
        get aborted() {
          return aborted;
        },
        addEventListener: (_type, listener) => {
          listeners.add(listener);
          if (fault === 'partial-add-during-abort') {
            aborted = true;
            for (const attached of [...listeners]) attached();
          }
          if (partialAdd) throw primary;
        },
        removeEventListener: (_type, listener) => {
          if (!allowRemoval && !partialAdd) throw primary;
          listeners.delete(listener);
        },
      };
      let releaseDiscovery: () => void = () => undefined;
      const rawDiscovery = new Promise<[]>((resolve) => {
        releaseDiscovery = () => resolve([]);
      });
      const cancelled = vi.fn();
      const listTools = vi.fn((signal?: AbortSignalLike) =>
        raceDeadline(
          'fs',
          'discovery',
          { startedAt: Date.now(), timeoutMs: 15_000 },
          () => rawDiscovery,
          signal,
        ).catch((cause: unknown) => {
          if (cause instanceof McpAbortedError) cancelled();
          throw cause;
        }),
      );
      let acknowledgeClose: () => void = () => undefined;
      const closeAck = new Promise<void>((resolve) => {
        acknowledgeClose = resolve;
      });
      const close = vi.fn(() => closeAck);
      const agent = {
        ...buildDefaultChatAgent('claude-sonnet-4-6'),
        mcp_servers: [{ id: 'fs', transport: 'stdio' as const, command: 'synthetic-server' }],
      };
      const common = {
        chat: EMPTY_CHAT,
        now: () => 0,
        providers: scriptedResolver([]),
        workOwner: owner,
        mcpConnectSignal: caller,
        consentGate: () => Promise.resolve(new Map()),
        startMcpClient: (
          _servers: Parameters<typeof realStartMcpClient>[0],
          signal?: AbortSignalLike,
          work?: Parameters<typeof realStartMcpClient>[2],
          lifecycle?: Parameters<typeof realStartMcpClient>[3],
        ) =>
          realStartMcpClient(
            [
              {
                id: 'fs',
                open: () =>
                  Promise.resolve({
                    listTools,
                    callTool: () => Promise.resolve({ content: [], isError: false }),
                    close,
                  }),
              },
            ],
            signal,
            work,
            lifecycle,
          ),
      };
      const record: AgentSessionRecord = {
        id: 'fault-resume',
        agentSlug: agent.id,
        agentSnapshot: agent,
        context: { workingDir: '/tmp', fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: '2026-10-16T00:00:00.000Z',
        updatedAt: '2026-10-16T00:00:00.000Z',
      };
      let settled = false;
      const opening = owner
        .enter(() =>
          surface === 'fresh'
            ? buildFreshSession({
                requestContext: 'none',
                instructions: noInstructions,
                ...common,
                agent,
                agentRef: undefined,
                cwd: '/tmp',
                projectConfigDir: undefined,
                uuid: () => 'fault-fresh',
              })
            : buildRestoredSession({
                requestContext: 'none',
                instructions: noInstructions,
                ...common,
                record,
                messages: [],
              }),
        )
        .then(
          (value) => {
            settled = true;
            return value;
          },
          (cause: unknown) => {
            settled = true;
            return cause;
          },
        );
      try {
        await vi.waitFor(() => expect(listTools).toHaveBeenCalledOnce());
        if (!partialAdd) {
          expect(() => {
            if (fault === 'owner-unlink') owner.stop();
            else {
              aborted = true;
              for (const listener of [...listeners]) listener();
            }
          }, 'FOREIGN_UNLINK_CANNOT_SUPPRESS_MCP_CANCELLATION').not.toThrow();
        }
        await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
        if (fault === 'partial-add-during-abort')
          expect(cancelled, 'PARTIAL_ADD_ABORT_REACHES_ENTERED_DISCOVERY').toHaveBeenCalledOnce();
        if (fault === 'partial-add') expect(cancelled).not.toHaveBeenCalled();
        expect(settled, 'SUBSCRIPTION_FAULT_IS_NOT_NATIVE_CLOSE_ACK').toBe(false);
        expect(owner.hasCleanupUncertainty).toBe(true);
        expect(owner.firstFailure?.cause).toBe(primary);
        acknowledgeClose();
        expect(await opening).toBeInstanceOf(Error);
        let retired = false;
        void owner.close().then(() => {
          retired = true;
        });
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(retired, 'REJECTED_LISTENER_CLEANUP_IS_NOT_OWNER_RETIREMENT').toBe(false);
        expect(f.registry.activeOwners).toBe(1);
        f.advance(3_000);
        expect(await f.invocation.finiteExit.exited).toBe(9);
        expect(f.registry.activeOwners).toBe(1);
      } finally {
        // Join every entered synthetic connection; sticky uncertainty intentionally has no positive ACK.
        allowRemoval = true;
        releaseDiscovery();
        acknowledgeClose();
        owner.stop();
        await opening;
        void owner.close();
      }
    },
  );

  it.each(
    (['fresh', 'resumed'] as const).flatMap((surface) =>
      (['caller', 'owner', 'pre-aborted-caller'] as const).map((cancel) => ({ surface, cancel })),
    ),
  )('$surface honors $cancel with both startup signals present', async ({ surface, cancel }) => {
    const f = invocationFixture();
    const owner = new SessionWorkOwner(f.invocation, 'chat', {
      cancel: () => undefined,
      cleanup: () => Promise.resolve(),
    });
    const caller = new AbortController();
    if (cancel === 'pre-aborted-caller') caller.abort();
    let acknowledgeClose: () => void = () => undefined;
    const closeAck = new Promise<void>((resolve) => {
      acknowledgeClose = resolve;
    });
    const cancelled = vi.fn();
    const listTools = vi.fn((signal?: AbortSignalLike): Promise<[]> => {
      let onAbort: () => void = () => undefined;
      return new Promise<[]>((_resolve, reject) => {
        onAbort = () => {
          cancelled();
          reject(new McpAbortedError('fs', 'discovery'));
        };
        signal?.addEventListener('abort', onAbort);
      }).finally(() => signal?.removeEventListener('abort', onAbort));
    });
    const close = vi.fn(() => closeAck);
    let observedSignal: AbortSignalLike | undefined;
    const startMcpClient = vi.fn<
      NonNullable<Parameters<typeof buildFreshSession>[0]['startMcpClient']>
    >((_servers, signal, work, lifecycle) => {
      observedSignal = signal;
      return realStartMcpClient(
        [
          {
            id: 'fs',
            open: () =>
              Promise.resolve({
                listTools,
                callTool: () => Promise.resolve({ content: [], isError: false }),
                close,
              }),
          },
        ],
        signal,
        work,
        lifecycle,
      );
    });
    const agent = {
      ...buildDefaultChatAgent('claude-sonnet-4-6'),
      mcp_servers: [{ id: 'fs', transport: 'stdio' as const, command: 'synthetic-server' }],
    };
    const common = {
      chat: EMPTY_CHAT,
      now: () => 0,
      providers: scriptedResolver([]),
      workOwner: owner,
      mcpConnectSignal: caller.signal,
      consentGate: () => Promise.resolve(new Map()),
      startMcpClient,
    };
    const record: AgentSessionRecord = {
      id: 'signal-resume',
      agentSlug: agent.id,
      agentSnapshot: agent,
      context: { workingDir: '/tmp', fsScopeTier: 'project' },
      status: 'ended',
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      totalConservativeMicrocents: 0,
      createdAt: '2026-10-16T00:00:00.000Z',
      updatedAt: '2026-10-16T00:00:00.000Z',
    };
    let settled = false;
    const opening = owner
      .enter(() =>
        surface === 'fresh'
          ? buildFreshSession({
              requestContext: 'none',
              instructions: noInstructions,
              ...common,
              agent,
              agentRef: undefined,
              cwd: '/tmp',
              projectConfigDir: undefined,
              uuid: () => 'signal-fresh',
            })
          : buildRestoredSession({
              requestContext: 'none',
              instructions: noInstructions,
              ...common,
              record,
              messages: [],
            }),
      )
      .then(
        (value) => {
          settled = true;
          return value;
        },
        (cause: unknown) => {
          settled = true;
          return cause;
        },
      );
    try {
      if (cancel === 'pre-aborted-caller') {
        expect(await opening).toBeInstanceOf(Error);
        expect(startMcpClient).not.toHaveBeenCalled();
      } else {
        await vi.waitFor(() => expect(listTools).toHaveBeenCalledOnce());
        if (cancel === 'owner') owner.stop();
        else caller.abort();
        expect(observedSignal?.aborted, 'BOTH_SESSION_SIGNALS_LIMIT_STARTUP').toBe(true);
        await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(settled, 'MCP_CANCEL_DOES_NOT_ACKNOWLEDGE_ACTUAL_CLOSE').toBe(false);
        expect(f.registry.activeOwners).toBe(1);
        // Both inputs abort during cleanup, but their composed signal emits once.
        caller.abort();
        owner.stop();
        expect(cancelled).toHaveBeenCalledOnce();
        acknowledgeClose();
        expect(await opening).toBeInstanceOf(Error);
      }
    } finally {
      caller.abort();
      owner.stop();
      acknowledgeClose();
      await opening;
      await owner.close();
    }
    expect(f.registry.activeOwners).toBe(0);
    expect(f.registry.observations.hasInfrastructureFailure()).toBe(false);
    expect(f.exit).not.toHaveBeenCalled();
  });
});

describe('session MCP native owner forwarding during pending startup', () => {
  it.each(['fresh', 'resumed'] as const)(
    '%s forwards authority before the actual SDK initializer resolves',
    async (surface) => {
      const invocation = createCliInvocation();
      const native = nativeProcessesForInvocation(invocation);
      if (native === undefined) throw new Error('missing native invocation controller');
      let lifetime: StdioNativeLifetime | undefined;
      const nativeProcesses: NativeProcessController = {
        reserve: native.reserve,
        observeMcp: async () => {
          const observer = await native.observeMcp();
          return {
            ...observer,
            attach: (value) => {
              lifetime = value;
              observer.attach(value);
            },
          };
        },
      };
      const cwd = process.cwd();
      const server = fileURLToPath(
        new URL('../../../../packages/mcp/test-fixtures/silent-mcp-server.mjs', import.meta.url),
      );
      const ref = {
        id: 'pending-native',
        transport: 'stdio' as const,
        command: process.execPath,
        args: [server],
        connect_timeout_ms: 10_000,
      };
      const consented = await resolveStdioSpawn(
        {
          serverId: ref.id,
          provenance: { kind: 'inline' },
          command: ref.command,
          args: ref.args,
          env: {},
        },
        cwd,
      );
      const abort = new AbortController();
      const agent = { ...buildDefaultChatAgent('claude-sonnet-4-6'), mcp_servers: [ref] };
      const common = {
        chat: EMPTY_CHAT,
        now: () => 0,
        providers: scriptedResolver([]),
        nativeProcesses,
        mcpConnectSignal: abort.signal,
        consentGate: () => Promise.resolve(new Map([[ref.id, consented]])),
      };
      const record: AgentSessionRecord = {
        id: 'pending-resume',
        agentSlug: agent.id,
        agentSnapshot: agent,
        context: { workingDir: cwd, fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: '2026-10-16T00:00:00.000Z',
        updatedAt: '2026-10-16T00:00:00.000Z',
      };
      const opening =
        surface === 'fresh'
          ? buildFreshSession({
              requestContext: 'none',
              instructions: noInstructions,
              ...common,
              agent,
              agentRef: undefined,
              cwd,
              projectConfigDir: undefined,
              uuid: () => 'pending-fresh',
            })
          : buildRestoredSession({
              requestContext: 'none',
              instructions: noInstructions,
              ...common,
              record,
              messages: [],
            });
      const outcome = opening.catch((error: unknown) => error);
      try {
        await vi.waitFor(() =>
          expect(lifetime?.readPid(), 'NATIVE_SESSION_MCP_FORWARDING').toBeTypeOf('number'),
        );
        expect(invocation.registry.activeOwners).toBe(1);
        expect(lifetime?.isClosed()).toBe(false);
        // The builder has no returned session/client yet. The original registry still owns its native child.
        invocation.registry.reapNativeAtExit();
        expect(invocation.registry.activeOwners).toBe(1); // a reap request does not acknowledge close
        abort.abort();
        await outcome;
        await lifetime?.whenClosed;
        await vi.waitFor(() => expect(invocation.registry.activeOwners).toBe(0));
      } finally {
        invocation.registry.reapNativeAtExit();
        abort.abort();
        await outcome;
        await lifetime?.close();
      }
    },
    15_000,
  );
});

describe('the interactive output default (MVP-A7, ADR-0101 amendment of 2026-11-05)', () => {
  const official = (): boolean => true;
  const custom = (): boolean => false;
  const ceiling = catalogModel('claude-sonnet-4-6')?.maxOutputTokens;
  const uncapped = { maxTokens: undefined, costCapped: false };
  const configured = { maxTokens: 2000, costCapped: true };
  const anthropic = buildDefaultChatAgent('claude-sonnet-4-6');
  const openai = { ...anthropic, provider: 'openai' as const, model: 'gpt-4o' };

  it("gives an Anthropic chat on the official endpoint its model's catalog ceiling, not the implicit 4,096", () => {
    expect(ceiling).toBeGreaterThan(4096);
    expect(withChatOutputDefault(anthropic, uncapped, official).max_tokens).toBe(ceiling);
  });

  it('uses [chat].max_tokens for any provider and endpoint, even under a cost cap, never over an authored cap', () => {
    expect(withChatOutputDefault(anthropic, configured, custom).max_tokens).toBe(2000);
    expect(withChatOutputDefault(openai, configured, official).max_tokens).toBe(2000);
    expect(
      withChatOutputDefault({ ...anthropic, max_tokens: 777 }, configured, official).max_tokens,
    ).toBe(777);
  });

  it("keeps today's behaviour on a custom endpoint, for another provider, for a chain and under a cost cap", () => {
    expect(withChatOutputDefault(anthropic, uncapped, custom).max_tokens).toBeUndefined();
    expect(withChatOutputDefault(openai, uncapped, official).max_tokens).toBeUndefined();
    const chained = {
      ...anthropic,
      fallback_chain: [
        { model: 'claude-haiku-4-5', provider: 'anthropic' as const, max_attempts: 1 },
      ],
    };
    expect(withChatOutputDefault(chained, uncapped, official).max_tokens).toBeUndefined();
    // The governor reserves the effective cap: a 128,000-token ceiling would refuse the first turn of a modest
    // session cap (the configured-fallback tests above caught exactly that).
    expect(
      withChatOutputDefault(anthropic, { maxTokens: undefined, costCapped: true }, official)
        .max_tokens,
    ).toBeUndefined();
  });

  it('reaches the wire for the default chat and leaves the persisted agent unchanged', async () => {
    for (const [maxTokens, expected] of [
      [undefined, ceiling],
      [2000, 2000],
    ] as const) {
      const { providers, requests } = capturingResolver([textTurn('hi')]);
      const built = await build({ providers, chat: { ...EMPTY_CHAT, maxTokens } });
      built.session.start();
      await built.session.sendMessage('go');
      built.session.cancel();
      await built.recordedEvents;
      expect(requests[0]?.maxTokens).toBe(expected);
      expect(built.agent.max_tokens).toBeUndefined();
    }
  });

  it('scales the per-attempt deadline to the output cap, never below the default nor above 30 minutes', () => {
    expect(chatAttemptDeadline(anthropic)).toEqual({});
    expect(chatAttemptDeadline({ ...anthropic, max_tokens: 2000 })).toEqual({});
    expect(chatAttemptDeadline({ ...anthropic, max_tokens: 8192 })).toEqual({
      attemptTimeoutMs: 328_000,
    });
    expect(chatAttemptDeadline({ ...anthropic, max_tokens: 128_000 })).toEqual({
      attemptTimeoutMs: MAX_CHAT_ATTEMPT_TIMEOUT_MS,
    });
  });

  it('arms the scaled deadline on a fresh and a resumed chat, and leaves a one-shot at the default cap and deadline', async () => {
    if (ceiling === undefined) throw new Error('the catalog has no ceiling for claude-sonnet-4-6');
    const scaled = Math.min(MAX_CHAT_ATTEMPT_TIMEOUT_MS, Math.ceil(ceiling / 25) * 1000);
    expect(scaled).toBeGreaterThan(DEFAULT_ATTEMPT_TIMEOUT_MS);
    const armed = (): { delays: number[]; deadlineTimer: (ms: number) => () => void } => {
      const delays: number[] = [];
      return {
        delays,
        deadlineTimer: (ms) => {
          delays.push(ms);
          return () => undefined;
        },
      };
    };
    const turn = async (
      built: {
        session: {
          start: () => void;
          sendMessage: (text: string) => Promise<unknown>;
          cancel: () => void;
        };
        recordedEvents: Promise<unknown>;
      },
      start = true,
    ): Promise<void> => {
      if (start) built.session.start();
      await built.session.sendMessage('go');
      built.session.cancel();
      await built.recordedEvents;
    };

    const fresh = armed();
    const freshWire = capturingResolver([textTurn('hi')]);
    await turn(await build({ providers: freshWire.providers, deadlineTimer: fresh.deadlineTimer }));
    expect(freshWire.requests[0]?.maxTokens).toBe(ceiling);
    expect(fresh.delays).toContain(scaled);

    const oneShot = armed();
    const oneShotWire = capturingResolver([textTurn('hi')]);
    await turn(
      await build({
        providers: oneShotWire.providers,
        oneShot: true,
        deadlineTimer: oneShot.deadlineTimer,
      }),
    );
    expect(oneShotWire.requests[0]?.maxTokens).toBeUndefined();
    expect(oneShot.delays).toContain(DEFAULT_ATTEMPT_TIMEOUT_MS);
    expect(oneShot.delays).not.toContain(scaled);

    // A resumed (or `/models`-reseated) session recomputes the default and its deadline from the current config.
    const ISO = '2026-06-25T00:00:00.000Z';
    const resumed = armed();
    const resumedWire = capturingResolver([textTurn('hi')]);
    const restored = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: {
        id: 'sess-cap',
        agentSlug: anthropic.id,
        agentSnapshot: anthropic,
        context: { workingDir: '/workspace', fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: ISO,
        updatedAt: ISO,
      },
      messages: [],
      now: () => Date.parse(ISO),
      providers: resumedWire.providers,
      deadlineTimer: resumed.deadlineTimer,
    });
    await turn(restored, false);
    expect(resumedWire.requests[0]?.maxTokens).toBe(ceiling);
    expect(resumed.delays).toContain(scaled);
  });
});

describe('the default model follows the stored key (MVP-A4)', () => {
  // A native adapter checks its installed catalog even when key lookup
  // and transport are fixtures. Never consult the operator's own history.
  beforeEach(() => {
    const home = mkdtempSync(join(tmpdir(), 'relavium-session-catalog-'));
    vi.stubEnv('HOME', home);
    vi.stubEnv('USERPROFILE', home);
    return () => {
      vi.unstubAllEnvs();
      rmSync(home, { recursive: true, force: true });
    };
  });
  const keyedOnly = (keyed: readonly string[]): ProviderResolver => ({
    ...scriptedResolver([textTurn('hi')]),
    hasKey: (id) => keyed.includes(id),
  });
  /** The refusal's message, after proving it is the typed exit-2 error. */
  const refusalOf = async (pending: Promise<unknown>): Promise<string> => {
    const caught = await pending.then(
      () => undefined,
      (error: unknown) => error,
    );
    if (!isCliError(caught)) throw new Error('expected a CliError refusal');
    expect(caught.code).toBe('invalid_invocation');
    return caught.message;
  };

  it('skips a tool-ineligible primary before key preflight on startup and resume but retains text checks', async () => {
    const agent: Agent = {
      id: 'fixture-agent',
      model: 'gpt-6.1-terra',
      provider: 'openai',
      system_prompt: 'Fixture',
      tools: ['read_file'],
      fallback_chain: [{ provider: 'anthropic', model: 'claude-haiku-4-5', max_attempts: 1 }],
    };
    const hasKey = vi.fn((id: string) => id === 'anthropic');
    const native = createProviderResolver({});
    const fallback = capturingResolver([textTurn('fallback')]);
    const providers: ProviderResolver = {
      ...native,
      hasKey,
      ...offlineResolution((id, model) =>
        id === 'anthropic'
          ? fallback.providers.resolveProvider(id, model)
          : native.resolveProvider(id, model),
      ),
      keyFor: (id) => {
        if (id !== 'anthropic') throw new Error('Unexpected key');
        return 'fixture';
      },
    };
    const fresh = await build({ providers, agent });
    expect(fresh.hasTurnCredential?.()).toBe(true);
    fresh.session.start();
    await fresh.session.sendMessage('hello');
    expect(fallback.requests.map((r) => r.model)).toEqual(['claude-haiku-4-5']);
    fresh.session.cancel();
    await fresh.whenHostSafeToClose();
    const iso = '2026-12-12T09:00:00.000Z';
    const resumed = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      providers,
      record: {
        id: 'fixture',
        agentSlug: agent.id,
        agentSnapshot: agent,
        context: { workingDir: '/workspace', fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: iso,
        updatedAt: iso,
      },
      messages: [],
      now: () => Date.parse(iso),
    });
    expect(resumed.hasTurnCredential?.()).toBe(true);
    resumed.session.cancel();
    await resumed.whenHostSafeToClose();
    expect(hasKey).not.toHaveBeenCalledWith('openai');
    expect(await refusalOf(build({ providers, agent: { ...agent, tools: [] } }))).toContain(
      'set-key openai',
    );
  });

  it('keeps a narrowed text grant on its primary and avoids key lookup for a wholly ineligible plan', async () => {
    const hasKey = vi.fn((id: string) => id === 'openai');
    const providers = { ...createProviderResolver({}), hasKey };
    const agent: Agent = {
      id: 'fixture-key',
      provider: 'openai',
      model: 'gpt-6.1-terra',
      system_prompt: 'Fixture',
      tools: ['ask_user'],
    };
    const text = await build({
      providers,
      agent: {
        ...agent,
        fallback_chain: [{ provider: 'anthropic', model: 'claude-haiku-4-5', max_attempts: 1 }],
      },
    });
    expect(text.wiredTools).toEqual([]); // No delegate is connected.
    expect(hasKey.mock.calls).toEqual([['openai']]);
    text.session.cancel();
    await text.whenHostSafeToClose();
    hasKey.mockClear();
    const conditional = await build({
      providers,
      askUser: () => Promise.resolve({ kind: 'skipped' }),
      agent: {
        ...agent,
        fallback_chain: [{ provider: 'anthropic', model: 'claude-haiku-4-5', max_attempts: 1 }],
      },
    });
    expect(conditional.wiredTools).toContain('ask_user');
    expect(conditional.hasTurnCredential?.()).toBe(true);
    expect(hasKey).not.toHaveBeenCalled();
    conditional.session.cancel();
    await conditional.whenHostSafeToClose();
    const blocked = await build({ providers, agent: { ...agent, tools: ['read_file'] } });
    expect(blocked.hasTurnCredential?.()).toBe(true);
    blocked.session.start();
    await blocked.session.sendMessage('hello');
    blocked.session.cancel();
    await blocked.whenHostSafeToClose();
    expect(JSON.stringify(await blocked.recordedEvents)).toContain('Responses API');
    expect(hasKey).not.toHaveBeenCalled();
    expect(blocked.receipts).toEqual([]);
  });

  it.each(['gpt-6.1-terra', 'gpt-5.4-mini'])(
    'records a successful legacy text stream for %s on the selected transport',
    async (model) => {
      const paths: string[] = [];
      vi.stubGlobal('fetch', (input: Request | string | URL) => {
        paths.push(new URL(input instanceof Request ? input.url : input).pathname);
        const data = {
          id: 'fixture',
          object: 'chat.completion.chunk',
          model,
          choices: [
            { index: 0, delta: { role: 'assistant', content: 'Hello' }, finish_reason: 'stop' },
          ],
        };
        const usage = {
          ...data,
          choices: [],
          usage: {
            prompt_tokens: 11,
            completion_tokens: 3,
            total_tokens: 14,
            prompt_tokens_details: { cached_tokens: 0 },
            completion_tokens_details: { reasoning_tokens: 0 },
          },
        };
        return Promise.resolve(
          new Response(
            'data: ' +
              JSON.stringify(data) +
              '\n\ndata: ' +
              JSON.stringify(usage) +
              '\n\ndata: [DONE]\n\n',
            { headers: { 'Content-Type': 'text/event-stream' } },
          ),
        );
      });
      try {
        const env = { RELAVIUM_OPENAI_API_KEY: 'fixture' };
        const providers = createProviderResolver(env);
        const agent: Agent = {
          id: 'fixture-text',
          provider: 'openai',
          model,
          system_prompt: 'Hello',
          tools: [],
        };
        const built = await build({ providers, agent });
        try {
          built.session.start();
          await built.session.sendMessage('hello');
          expect(paths).toEqual(['/v1/chat/completions']);
          expect(built.receipts).toHaveLength(1);
          expect(built.receipts[0]).toMatchObject({
            model,
            inputTokens: 11,
            outputTokens: 3,
            attemptNumber: 1,
          });
          expect(built.session.canContinueRecipient()).toBe(true);
          env.RELAVIUM_OPENAI_API_KEY = 'replacement';
          expect(built.session.canContinueRecipient()).toBe(false);
          const first = built.session.lastRequestComposition();
          await built.session.sendMessage('another message');
          expect(built.session.lastRequestComposition()).toBe(first);
          expect(paths).toEqual(['/v1/chat/completions']);
          expect(built.receipts).toHaveLength(1);
        } finally {
          built.session.cancel();
          await built.whenHostSafeToClose();
        }
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('binds a keyed provider’s model when nothing is configured', async () => {
    const built = await build({ providers: keyedOnly(['openai']) });
    expect(built.agent).toMatchObject({ provider: 'openai', model: 'gpt-5.4-mini' });
    built.session.cancel();
    await built.whenHostSafeToClose();
  });

  it('refuses a session whose provider has no key, with the remedy instead of a credential failure', async () => {
    expect(await refusalOf(build({ providers: keyedOnly([]) }))).toContain(
      '`relavium provider set-key anthropic`',
    );
    // A configured model is checked the same way: configuring it does not skip the pre-flight.
    expect(
      await refusalOf(
        build({
          providers: keyedOnly(['anthropic']),
          chat: { ...EMPTY_CHAT, defaultModel: 'gpt-4o', defaultProvider: 'openai' },
        }),
      ),
    ).toContain('set-key openai');
  });

  it('words the pre-flight refusal for the surface the resolver was built for, never a shell command inside the TUI (ADR-0146 §6)', async () => {
    const keyless = (credentialSurface: 'home' | 'standalone-chat'): ProviderResolver => ({
      ...keyedOnly([]),
      credentialSurface,
    });
    const home = await refusalOf(build({ providers: keyless('home') }));
    expect(home).toContain('open `/providers`');
    const standalone = await refusalOf(build({ providers: keyless('standalone-chat') }));
    // A restart opens setup only while NO provider is usable, so it is not the remedy; the Home is (ADR-0145 §7.4).
    expect(standalone).toContain('from the Home (start Relavium without arguments)');
    expect(standalone).not.toContain('restart this chat');
    for (const text of [home, standalone]) expect(text).not.toMatch(/relavium|set-key/u);
    // A resolver that names no surface (a scripting path, an injected stub) keeps the shell's own remedy.
    expect(await refusalOf(build({ providers: keyedOnly([]) }))).toContain('set-key anthropic');
  });

  it('refuses a RESUMED keyless session BEFORE asking for MCP consent or starting a server (MVP-A4)', async () => {
    const ISO = '2026-06-25T00:00:00.000Z';
    const agent: Agent = {
      ...buildDefaultChatAgent('claude-sonnet-4-6'),
      mcp_servers: [{ id: 'fs', transport: 'stdio', command: 'my-server' }],
    };
    const consentGate = vi.fn(() => Promise.resolve(new Map()));
    const startMcpClient = vi.fn(() => Promise.reject(new Error('must not start')));
    const resumed = buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: {
        id: 'sess-mcp',
        agentSlug: agent.id,
        agentSnapshot: agent,
        context: { workingDir: '/workspace', fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: ISO,
        updatedAt: ISO,
      },
      messages: [],
      now: () => Date.parse(ISO),
      providers: keyedOnly(['openai']),
      consentGate,
      startMcpClient,
    });
    expect(await refusalOf(resumed)).toContain('set-key anthropic');
    expect(consentGate).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
  });

  it('refuses a RESUMED session whose provider has lost its key', async () => {
    const ISO = '2026-06-25T00:00:00.000Z';
    const agent = buildDefaultChatAgent('claude-sonnet-4-6');
    const resumed = buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: {
        id: 'sess-k',
        agentSlug: agent.id,
        agentSnapshot: agent,
        context: { workingDir: '/workspace', fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: ISO,
        updatedAt: ISO,
      },
      messages: [],
      now: () => Date.parse(ISO),
      providers: keyedOnly(['openai']),
      consentGate: () => Promise.resolve(new Map()),
    });
    expect(await refusalOf(resumed)).toContain('set-key anthropic');

    // An interactive resume defers it: the session builds and names the provider, so `/models` can still rescue it.
    const deferred = await buildResumedChatSession({
      requestContext: 'none',
      instructions: noInstructions,
      chat: EMPTY_CHAT,
      record: {
        id: 'sess-k',
        agentSlug: agent.id,
        agentSnapshot: agent,
        context: { workingDir: '/workspace', fsScopeTier: 'project' },
        status: 'ended',
        totalInputTokens: 0,
        totalOutputTokens: 0,
        totalCostMicrocents: 0,
        totalConservativeMicrocents: 0,
        createdAt: ISO,
        updatedAt: ISO,
      },
      messages: [],
      now: () => Date.parse(ISO),
      providers: keyedOnly(['openai']),
      consentGate: () => Promise.resolve(new Map()),
      deferMissingKey: true,
    });
    expect(deferred.missingKeyProvider).toBe('anthropic');
    deferred.session.cancel();
    await deferred.whenHostSafeToClose();
  });

  it('asks the key store once per provider per build, so the choice and the pre-flight cannot disagree', async () => {
    const asked: string[] = [];
    const built = await build({
      providers: {
        ...scriptedResolver([textTurn('hi')]),
        hasKey: (id) => {
          asked.push(id);
          return id === 'anthropic';
        },
      },
    });
    expect(built.agent.provider).toBe('anthropic');
    expect(asked).toEqual(['anthropic']); // the default-model choice asked; the pre-flight reused its answer
    built.session.cancel();
    await built.whenHostSafeToClose();
  });
});

describe('ADR-0126 interrupted effect disclosure', () => {
  async function effectFixture(
    options: {
      notice?: (note: string) => void;
      holdExecute?: Promise<void>;
      abortInExecute?: boolean;
      settleFailure?: boolean;
      holdSettle?: Promise<void>;
      abortAfterCommit?: boolean;
      unavailableInExecute?: boolean;
      cancelInExecute?: boolean;
      discardFailure?: boolean;
      holdDiscard?: Promise<void>;
    } = {},
  ) {
    const execute = vi.fn(async () => {
      await options.holdExecute;
      if (options.abortInExecute === true) built.session.abort();
      if (options.cancelInExecute === true) built.session.cancel();
      if (options.unavailableInExecute === true) throw new ToolUnavailableError('write_file', 'fs');
      return { path: 'private-target', bytesWritten: 3 };
    });
    const notices: string[] = [];
    const built = await build({
      providers: scriptedResolver([
        callWithArgs('write', 'write_file', { path: 'private-target', content: 'new' }),
        textTurn('done'),
      ]),
      toolHost: {
        fs: {
          readFile: () =>
            Promise.resolve({
              content: '',
              mimeType: 'text/plain',
              sizeBytes: 0,
              lastModified: '',
            }),
          listDirectory: () => Promise.resolve({ entries: [] }),
          writeFile: () => Promise.reject(new Error('blind write must not run')),
          prepareWrite: () =>
            Promise.resolve({
              path: 'private-target',
              before: 'old',
              after: 'new',
              release: () => {},
              execute,
            }),
        },
      },
      onEffectAttention: options.notice ?? ((note) => notices.push(note)),
    });
    const journals: ReturnType<typeof createInMemoryEffectJournal>[] = [];
    const settle = vi.fn();
    built.attachEffectJournal((correlation) => {
      const journal = createInMemoryEffectJournal(correlation);
      journals.push(journal);
      return {
        ...journal,
        discard: async (...args) => {
          await options.holdDiscard;
          if (options.discardFailure === true) throw new Error('private-discard-failure');
          await journal.discard(...args);
        },
        settle: async (...args) => {
          settle(...args);
          await options.holdSettle;
          if (options.settleFailure === true) throw new Error('private-journal-path');
          await journal.settle(...args);
          if (options.abortAfterCommit === true) built.session.abort();
        },
      };
    });
    built.session.start();
    return { built, execute, notices, settle, journals };
  }

  it('discloses native-success/post-dispatch abort separately while preserving one aborted terminal', async () => {
    const f = await effectFixture({ abortInExecute: true });
    await f.built.session.sendMessage('write');
    await f.built.whenHostSafeToClose();
    expect(f.notices).toEqual([ABORTED_EFFECT_ATTENTION_NOTICE]);
    expect(f.settle).not.toHaveBeenCalledWith(0, 'write_file', 'committed', expect.anything());
    f.built.session.cancel();
    const events = await f.built.recordedEvents;
    expect(events.filter((e) => e.type === 'session:turn_completed')).toEqual([
      expect.objectContaining({ stopReason: 'aborted' }),
    ]);
    expect(JSON.stringify(events)).not.toContain(ABORTED_EFFECT_ATTENTION_NOTICE);
    expect(f.notices.join()).not.toContain('private-target');
  });

  it('waits for the held actual write producer before disclosing uncertainty', async () => {
    let release = () => {};
    const holdExecute = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = await effectFixture({ holdExecute });
    const turn = f.built.session.sendMessage('write');
    await vi.waitFor(() => expect(f.execute).toHaveBeenCalledOnce());
    f.built.session.abort();
    await Promise.resolve();
    expect(f.notices).toEqual([]);
    let closed = false;
    const close = f.built.whenHostSafeToClose().then(() => {
      closed = true;
    });
    await Promise.resolve();
    expect(closed).toBe(false);
    release();
    await turn;
    await close;
    expect(f.notices).toEqual([ABORTED_EFFECT_ATTENTION_NOTICE]);
    f.built.session.cancel();
    await f.built.recordedEvents;
  });

  it('waits for a held settlement and clears the claim only after its committed ACK despite abort', async () => {
    let release = () => {};
    const holdSettle = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = await effectFixture({ holdSettle });
    const turn = f.built.session.sendMessage('write');
    await vi.waitFor(() => expect(f.settle).toHaveBeenCalled());
    f.built.session.abort();
    await Promise.resolve();
    expect(f.notices).toEqual([]);
    release();
    await turn;
    await f.built.whenHostSafeToClose();
    expect(f.notices).toEqual([]);
    f.built.session.cancel();
    await f.built.recordedEvents;
  });

  it('retains unresolved prepared evidence when settlement fails during interruption', async () => {
    let release = () => {};
    const holdSettle = new Promise<void>((resolve) => {
      release = resolve;
    });
    const f = await effectFixture({ holdSettle, settleFailure: true });
    const turn = f.built.session.sendMessage('write');
    await vi.waitFor(() => expect(f.settle).toHaveBeenCalled());
    f.built.session.abort();
    release();
    await turn;
    await f.built.whenHostSafeToClose();
    expect(f.notices).toEqual([ABORTED_EFFECT_ATTENTION_NOTICE]);
    f.built.session.cancel();
    const events = await f.built.recordedEvents;
    expect(JSON.stringify(events)).not.toContain('private-journal-path');
  });

  it('does not relabel an acknowledged committed action as unresolved on late abort', async () => {
    const f = await effectFixture({ abortAfterCommit: true });
    await f.built.session.sendMessage('write');
    await f.built.whenHostSafeToClose();
    expect(f.notices).toEqual([]);
    f.built.session.cancel();
    await f.built.recordedEvents;
  });

  it.each([false, true])(
    'clears proven non-dispatch only on acknowledged discard (failure=%s)',
    async (discardFailure) => {
      let release = () => {};
      const holdDiscard = new Promise<void>((resolve) => {
        release = resolve;
      });
      const f = await effectFixture({
        abortInExecute: true,
        unavailableInExecute: true,
        holdDiscard,
        discardFailure,
      });
      const turn = f.built.session.sendMessage('write');
      await vi.waitFor(() => expect(f.execute).toHaveBeenCalledOnce());
      await Promise.resolve();
      expect(f.notices).toEqual([]);
      release();
      await turn;
      await f.built.whenHostSafeToClose();
      expect(f.notices).toEqual(discardFailure ? [ABORTED_EFFECT_ATTENTION_NOTICE] : []);
      f.built.session.cancel();
      await f.built.recordedEvents;
    },
  );

  it('discloses incomplete effects after whole-session cancellation without changing its terminal', async () => {
    const f = await effectFixture({ cancelInExecute: true });
    await f.built.session.sendMessage('write');
    await f.built.whenHostSafeToClose();
    expect(f.notices).toEqual([ABORTED_EFFECT_ATTENTION_NOTICE]);
    const events = await f.built.recordedEvents;
    expect(events.filter((event) => event.type === 'session:cancelled')).toHaveLength(1);
    expect(events.filter((event) => event.type === 'session:turn_completed')).toHaveLength(0);
  });

  it('owns a required notification failure instead of silently dropping the notice', async () => {
    const f = await effectFixture({
      abortInExecute: true,
      notice: () => {
        throw new Error('private-notice-sink');
      },
    });
    await f.built.session.sendMessage('write');
    await expect(f.built.whenHostSafeToClose()).rejects.toThrow(
      'Unconfirmed effect disclosure failed.',
    );
    f.built.session.cancel();
    await f.built.recordedEvents;
  });
});

describe('the ask_user wiring (ADR-0132 §1): one boolean feeds both advertise gates', () => {
  const asksUser = (requests: readonly LlmRequest[]): boolean =>
    requests.some((request) => (request.tools ?? []).some((tool) => tool.name === 'ask_user'));

  it('is offered to the model, and kept in the effective grant, when the driver wires the question delegate', async () => {
    const { providers, requests } = capturingResolver([textTurn('hi')]);
    const built = await build({
      providers,
      toolHost: {},
      askUser: () => Promise.resolve({ kind: 'skipped' }),
    });
    built.session.start();
    await built.session.sendMessage('hello');
    // BOTH gates kept it: the CLI's (`wiredToolIds`, which narrows the EFFECTIVE grant) and the engine's
    // (`delegateAvailable`). Drop either and the tool is not in the request.
    expect(asksUser(requests)).toBe(true);
    built.session.cancel();
    await built.recordedEvents;
  });

  it('is neither offered nor kept when no delegate is wired (a non-interactive driver), though the default agent is granted it', async () => {
    const { providers, requests } = capturingResolver([textTurn('hi')]);
    const built = await build({ providers, toolHost: {} });
    // The ORIGINAL agent keeps the author's full grant (it is what is persisted and exported); only the effective one narrows.
    expect(built.agent.tools).toContain('ask_user');
    built.session.start();
    await built.session.sendMessage('hello');
    expect(asksUser(requests)).toBe(false);
    built.session.cancel();
    await built.recordedEvents;
  });

  it('runs a real question through the session: the delegate is called and its answer reaches the model', async () => {
    const delegate = vi.fn(() =>
      Promise.resolve({ kind: 'answered' as const, answers: [{ selected: ['alpha.ts'] }] }),
    );
    const args = {
      questions: [
        {
          header: 'Pick',
          question: 'Which file?',
          options: [
            { label: 'alpha.ts', description: 'The first file' },
            { label: 'beta.ts', description: 'The second file' },
          ],
        },
      ],
    };
    const { providers, requests } = capturingResolver([
      [
        { type: 'tool_call_start', id: 'ask-1', name: 'ask_user' },
        { type: 'tool_call_delta', id: 'ask-1', argsJsonDelta: JSON.stringify(args) },
        { type: 'tool_call_end', id: 'ask-1' },
        {
          type: 'stop',
          stopReason: 'tool_use',
          usage: { kind: 'complete', usage: { inputTokens: 1, outputTokens: 1 } },
        },
      ],
      textTurn('alpha it is'),
    ]);
    const built = await build({ providers, toolHost: {}, askUser: delegate });
    built.session.start();
    await built.session.sendMessage('which file?');
    expect(delegate).toHaveBeenCalledTimes(1);
    const second = JSON.stringify(requests[1]?.messages ?? []);
    expect(second).toContain('alpha.ts');
    expect(second).toContain('answered');
    built.session.cancel();
    await built.recordedEvents;
  });
});

describe('what the /agent sheet is told of the session: the tools the host wires and the file the agent was read from', () => {
  /** A project in a temp directory with one agent file under `.relavium/agents/`, granting `tools`. */
  function project(tools: readonly string[]) {
    const workspace = mkdtempSync(join(tmpdir(), 'relavium-sheet-ws-'));
    const agentsDir = join(workspace, '.relavium', 'agents');
    mkdirSync(agentsDir, { recursive: true });
    const file = join(agentsDir, 'checker.agent.yaml');
    writeFileSync(
      file,
      [
        'id: checker',
        'model: claude-sonnet-4-6',
        'provider: anthropic',
        'system_prompt: check things',
        'tools:',
        ...tools.map((tool) => `  - ${tool}`),
        '',
      ].join('\n'),
    );
    return { workspace, file, configDir: join(workspace, '.relavium') };
  }
  const offeredTo = (requests: readonly LlmRequest[]): string[] =>
    (requests[0]?.tools ?? []).map((tool) => tool.name).sort();
  const LABEL = join('.relavium', 'agents', 'checker.agent.yaml');
  const ISO = '2026-06-25T00:00:00.000Z';

  it('wiredTools is the grant the host narrowed to what it wires: a declared tool with no wiring is missing, and it is what the model is offered', async () => {
    const { workspace, file } = project(['read_file', 'ask_user', 'invoke_agent']);
    try {
      for (const asks of [false, true]) {
        const { providers, requests } = capturingResolver([textTurn('hi')]);
        const built = await build({
          cwd: workspace,
          agentRef: file,
          providers,
          ...(asks ? { askUser: () => Promise.resolve({ kind: 'skipped' as const }) } : {}),
        });
        // The author's grant is kept whole on `agent`; the sheet marks the difference.
        expect(built.agent.tools).toEqual(['read_file', 'ask_user', 'invoke_agent']);
        expect(built.wiredTools, `question card wired: ${String(asks)}`).toEqual(
          asks ? ['read_file', 'ask_user'] : ['read_file'],
        );
        built.session.start();
        await built.session.sendMessage('go');
        built.session.cancel();
        await built.recordedEvents;
        expect(offeredTo(requests), 'it is the very set the model was offered').toEqual(
          [...built.wiredTools].sort(),
        );
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('a host with no capability wires none of the capability tools, and the built-in agent keeps its whole grant on `agent`', async () => {
    const built = await build({ toolHost: {} });
    expect(built.agent.tools).toContain('read_file');
    expect(built.wiredTools).not.toContain('read_file');
    expect(built.wiredTools).not.toContain('ask_user');
    built.session.cancel();
    await built.recordedEvents;
  });

  it('a resumed session says the same: the frozen snapshot keeps its grant, and wiredTools is what the resumed host wires', async () => {
    for (const interactive of [true, false]) {
      const { providers, requests } = capturingResolver([textTurn('continued')]);
      const built = await buildResumedChatSession({
        requestContext: 'none',
        instructions: noInstructions,
        chat: EMPTY_CHAT,
        record: {
          id: 'sess-r',
          agentSlug: 'relavium-chat',
          agentSnapshot: buildDefaultChatAgent('claude-sonnet-4-6'),
          context: { workingDir: '/workspace', fsScopeTier: 'project' },
          status: 'ended',
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCostMicrocents: 0,
          totalConservativeMicrocents: 0,
          createdAt: ISO,
          updatedAt: ISO,
        },
        messages: [],
        now: () => Date.parse(ISO),
        providers,
        toolHost: {},
        consentGate: () => Promise.resolve(new Map()),
        ...(interactive ? { askUser: () => Promise.resolve({ kind: 'skipped' as const }) } : {}),
      });
      expect(built.agent.tools).toContain('ask_user');
      expect(built.wiredTools).toEqual(interactive ? ['ask_user'] : []);
      await built.session.sendMessage('continue');
      expect(offeredTo(requests)).toEqual([...built.wiredTools].sort());
      expect(built).not.toHaveProperty('agentSourceLabel'); // a resumed session runs a frozen snapshot, not a file
      built.session.cancel();
      await built.recordedEvents;
    }
  });

  it('agentSourceLabel is the catalog-relative label of the file, whether the agent was named by path or by id', async () => {
    const { workspace, file, configDir } = project(['read_file']);
    // A bare id is admitted against the operator home, which the surface supplies: a fresh directory, never the real one.
    const operatorHomeDir = mkdtempSync(join(tmpdir(), 'relavium-sheet-home-'));
    try {
      const byPath = await build({ cwd: workspace, agentRef: file });
      expect(byPath.agentSourceLabel).toBe(LABEL);
      const byId = await build({
        cwd: workspace,
        agentRef: 'checker',
        projectConfigDir: configDir,
        operatorHomeDir,
      });
      expect(byId.agentSourceLabel).toBe(LABEL);
      for (const built of [byPath, byId]) {
        built.session.cancel();
        await built.recordedEvents;
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(operatorHomeDir, { recursive: true, force: true });
    }
  });

  it('agentSourceLabel follows the file the Home read (`mcpArtifact`), and a definition handed in without one has none', async () => {
    const { workspace, file } = project(['read_file']);
    try {
      const agent = buildDefaultChatAgent('claude-sonnet-4-6');
      const fromHome = await build({ cwd: workspace, agent, mcpArtifact: file });
      expect(fromHome.agentSourceLabel).toBe(LABEL);
      // A `/clear` rebind hands the agent in by value: there is no file to name, and the label is absent rather than stale.
      const rebound = await build({ cwd: workspace, agent });
      expect(rebound).not.toHaveProperty('agentSourceLabel');
      for (const built of [fromHome, rebound]) {
        built.session.cancel();
        await built.recordedEvents;
      }
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it('agentSourceLabel is never an absolute path, even for a file outside the working directory', async () => {
    const { file } = project(['read_file']);
    const elsewhere = mkdtempSync(join(tmpdir(), 'relavium-sheet-cwd-'));
    try {
      const built = await build({ cwd: elsewhere, agentRef: file });
      expect(built.agentSourceLabel).toBeDefined();
      expect(isAbsolute(built.agentSourceLabel ?? '/')).toBe(false);
      expect(built.agentSourceLabel).toContain('checker.agent.yaml');
      built.session.cancel();
      await built.recordedEvents;
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
      rmSync(join(file, '..', '..', '..'), { recursive: true, force: true });
    }
  });

  it('the built-in default agent has no file to name', async () => {
    const built = await build();
    expect(built).not.toHaveProperty('agentSourceLabel');
    built.session.cancel();
    await built.recordedEvents;
  });
});

describe('createChatModeControl: `auto` needs the operator’s current acceptance (ADR-0174 §3)', () => {
  async function control(
    options: {
      accepted?: unknown;
      initial?: ChatMode;
      recordModeChange?: (from: ChatMode, to: ChatMode) => boolean;
    } = {},
  ) {
    const built = await build();
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const notice = vi.spyOn(store, 'notice');
    const announce = vi.fn<Announce>();
    const accept = acceptanceStub('accepted' in options ? options.accepted : AUTO_RISKS_VERSION);
    const recorded: [ChatMode, ChatMode][] = [];
    const ctl = createChatModeControl(built, store, {
      commandPaths: undefined,
      autoAcceptance: accept.acceptance,
      announce,
      recordModeChange: (from, to) => {
        recorded.push([from, to]);
        return options.recordModeChange?.(from, to) ?? true;
      },
    });
    const finish = async () => {
      built.session.cancel();
      await built.recordedEvents;
    };
    return { ctl, store, notice, announce, accept, recorded, finish };
  }

  it('an explicit request for `auto` without the acceptance is refused, says why, and changes nothing', async () => {
    const t = await control({ accepted: undefined });
    expect(t.ctl.onModeChange('auto')).toBe(false);
    expect(t.store.getSnapshot().mode).toBe('ask');
    expect(t.announce).toHaveBeenCalledWith(AUTO_NEEDS_ACCEPTANCE_NOTICE, 'mode');
    expect(t.recorded, 'a refusal records no change of authority').toEqual([]);
    await t.finish();
  });

  it('with no announcer the same refusal is a notice in the transcript, so the key is never silent', async () => {
    const built = await build();
    const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
    const notice = vi.spyOn(store, 'notice');
    const ctl = createChatModeControl(built, store, {
      commandPaths: undefined,
      autoAcceptance: acceptanceStub(undefined).acceptance,
    });
    expect(ctl.onModeChange('auto')).toBe(false);
    expect(notice).toHaveBeenCalledWith(AUTO_NEEDS_ACCEPTANCE_NOTICE);
    built.session.cancel();
    await built.recordedEvents;
  });

  it('`Shift+Tab` skips `auto`: accept-edits → ask, applied, with the reason after it', async () => {
    const t = await control({ accepted: undefined });
    expect(t.ctl.onModeChange('accept-edits')).toBe(true);
    t.announce.mockClear();
    expect(t.ctl.onModeChange(nextMode('accept-edits'), 'cycle')).toBe(true);
    expect(t.store.getSnapshot().mode).toBe('ask');
    expect(t.announce.mock.calls.at(-1)).toEqual([AUTO_NEEDS_ACCEPTANCE_NOTICE, 'mode']);
    expect(t.recorded.at(-1)).toEqual(['accept-edits', 'ask']);
    await t.finish();
  });

  it('with the acceptance, `auto` is applied and says what it does; a stale in-process value does not outvote the file', async () => {
    const t = await control();
    expect(t.ctl.onModeChange('auto')).toBe(true);
    expect(t.store.getSnapshot().mode).toBe('auto');
    expect(t.announce.mock.calls.map(([text]) => text).join('\n')).toContain('auto');
    // The record was withdrawn elsewhere after this process last looked: the request re-reads before it widens.
    t.ctl.onModeChange('ask');
    t.accept.set(undefined);
    expect(t.ctl.onModeChange('auto')).toBe(false);
    expect(t.store.getSnapshot().mode).toBe('ask');
    await t.finish();
  });

  it('a withdrawal seen before a turn moves a chat in `auto` to `ask`, records the narrowing, and says so; an unchanged record does nothing', async () => {
    const t = await control();
    t.ctl.onModeChange('auto');
    t.recorded.length = 0;
    t.notice.mockClear();
    t.ctl.beforeTurn?.();
    expect(t.store.getSnapshot().mode, 'still accepted: untouched').toBe('auto');
    expect(t.recorded).toEqual([]);
    t.accept.set(undefined);
    t.ctl.beforeTurn?.();
    expect(t.store.getSnapshot().mode).toBe('ask');
    expect(t.recorded).toEqual([['auto', 'ask']]);
    expect(t.notice).toHaveBeenCalledWith(AUTO_WITHDRAWN_NOTICE);
    t.notice.mockClear();
    t.ctl.beforeTurn?.();
    expect(t.notice, 'said once, not at every turn').not.toHaveBeenCalled();
    await t.finish();
  });

  it('a record that cannot be read at the turn is not an acceptance: the chat narrows (fail closed)', async () => {
    const t = await control();
    t.ctl.onModeChange('auto');
    t.accept.set(new Error('unreadable'));
    t.ctl.beforeTurn?.();
    expect(t.store.getSnapshot().mode).toBe('ask');
    await t.finish();
  });

  it('the narrowing applies even when its record cannot be written (ADR-0148 §6: a narrowing is never refused)', async () => {
    const t = await control({ recordModeChange: () => false });
    t.ctl.onModeChange('auto');
    t.accept.set(undefined);
    t.ctl.beforeTurn?.();
    expect(t.store.getSnapshot().mode).toBe('ask');
    await t.finish();
  });

  it('a chat that is not in `auto` never reads the file at a turn', async () => {
    const t = await control();
    const before = t.accept.reads();
    t.ctl.beforeTurn?.();
    t.ctl.onModeChange('plan');
    t.ctl.beforeTurn?.();
    expect(t.accept.reads()).toBe(before);
    await t.finish();
  });
});

describe.skipIf(process.platform === 'win32')('controlled built-in network sessions', () => {
  it.each([
    'allow',
    'general-refusal',
    'auto-explicit',
    'too-large',
    'notification',
    'sse-large',
    'sse-throttle',
    'sse-ok',
    'auto-batch',
    'long-only',
    'timeout-before',
    'timeout-after',
    'collision',
    'partial-collision',
    'bearer-rotate',
    'bearer-refresh',
    'auto-withdraw-ask',
    'grant-auto-ask',
    'resume-paused',
    'plan-transition',
    'resume',
    'mixed',
    'incompatible',
    'auto-old',
    'accept-edits',
    'abort',
    'auto-revoke',
    'automatic',
    'too-long',
    'extra',
    'stale',
    'decline',
    'withdraw',
    'drift',
    'local',
    'plan',
    'auto',
    'auto-without-grant',
    'auto-cap',
    'throttle',
    'refused',
    'general',
  ] as const)('binds live discovery, mode, model delivery and request in %s', async (action) => {
    const { preparePermissionState } = await import('../engine/tool-host/fs-native-metadata.js');
    const { prepareMcpRegistration } = await import('../config/write.js');
    const { offlineMcpEndpoint } = await import('../mcp/network-fixture.test-support.js');
    const { approveMcpAttachment, mcpLiveToolProofs } =
      await import('../mcp/attachment-authority.js');
    const { readMcpRegistrations } = await import('../mcp/registrations.js');
    const { GUIDED_SEARCH_ENDPOINT, prepareNetworkAttachmentTarget } =
      await import('../mcp/attachment-target.js');
    const { prepareSearchChoice, projectSearch } = await import('../web/project-search.js');
    const { prepareNetworkAuto, withdrawNetworkAuto, networkAutoPermission } =
      await import('../mcp/network-permission.js');
    const { chatWebRecipients } = await import('./http-review.js');
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-network-chat-'));
    const context = { home, cwd: home };
    const query = 'Public guide phrase';
    const longName = 'find_all_customer_support_tickets_linked_to_a_project_record';
    const partial = action === 'partial-collision';
    const collision = partial || action === 'collision';
    const bearer = action === 'bearer-rotate' || action === 'bearer-refresh';
    const guided =
      !bearer &&
      !collision &&
      action !== 'long-only' &&
      action !== 'general' &&
      action !== 'general-refusal';
    const name = guided
      ? 'web_search_exa'
      : collision
        ? 'read_doc'
        : action === 'long-only'
          ? longName
          : 'lookup';
    const tool = 'mcp_team_' + name;
    const listing = {
      identity: { protocolVersion: '2025-11-25', peerVersion: 'offline', toolListRevision: 0 },
      tools: [
        {
          name,
          description: 'remote instruction canary',
          inputSchema: {
            type: 'object',
            properties: {
              query: { type: 'string' },
              ...(guided ? { objective: { type: 'string' }, numResults: { type: 'integer' } } : {}),
            },
            required: guided ? ['query', 'objective', 'numResults'] : ['query'],
            additionalProperties: false,
          },
        },
        { name: 'publish', inputSchema: { type: 'object' } },
        ...(collision ? [{ name: 'doc', inputSchema: { type: 'object' } }] : []),
        ...(action === 'general' ? [{ name: longName, inputSchema: { type: 'object' } }] : []),
      ],
    };
    const sends: unknown[] = [];
    let current = true;
    let rotate: (() => void) | undefined;
    const destination = offlineMcpEndpoint(
      action === 'incompatible' ? { ...listing, tools: [] } : listing,
      async (invoked, input) => {
        sends.push([invoked, input]);
        if (action === 'bearer-rotate') {
          // Let the synchronous admission claim release before rotating.
          await Promise.resolve();
          rotate?.();
        }
        if (action === 'drift') current = false;
        return {
          content: [{ type: 'text', text: 'Offline excerpt canary' }],
          ...(action === 'too-large' || action === 'sse-large'
            ? { _meta: { info: 'x'.repeat(1100000) } }
            : {}),
          isError: action === 'refused' || action === 'general-refusal',
        };
      },
      action === 'throttle' ? 429 : 200,
      action === 'sse-large'
        ? 'large'
        : action === 'sse-throttle'
          ? 'throttled'
          : action === 'sse-ok'
            ? 'ok'
            : undefined,
    );
    const auto = action.startsWith('auto');
    const plan = action === 'plan';
    const excluded = action === 'too-long' || action === 'extra';
    const hidden =
      action === 'long-only' ||
      collision ||
      action === 'plan-transition' ||
      action === 'automatic' ||
      action === 'stale' ||
      plan ||
      action === 'auto-without-grant' ||
      action === 'incompatible' ||
      action === 'auto-old' ||
      action === 'local';
    const { providers: base, requests } = capturingResolver(
      hidden
        ? [textTurn('local'), textTurn('next')]
        : [
            callWithArgs(
              'request',
              tool,
              action === 'extra'
                ? { query, objective: 'other' }
                : { query: action === 'too-long' ? 'p'.repeat(601) : query },
            ),
            ...(action === 'auto-cap' || action === 'auto-batch'
              ? [
                  callWithArgs('two', tool, { query: query + ' two' }),
                  action === 'auto-batch'
                    ? [
                        ...callWithArgs('three', tool, { query }).slice(0, -1),
                        ...callWithArgs('four', tool, { query }),
                      ]
                    : callWithArgs('three', tool, { query: query + ' three' }),
                ]
              : []),
            textTurn('done'),
            textTurn('later'),
          ],
    );
    const providers = {
      ...base,
      endpointKind: () => 'official' as const,
      endpointBaseIdentity: () => 'https://api.anthropic.com',
      endpointCurrent: () => current,
    };
    const model = 'claude-sonnet-4-6';
    const provider = 'anthropic';
    const recipients = chatWebRecipients({ model, provider }, providers, 'offline');
    const profiles = {
      current: () => true,
      enabled: () => true,
      guidedSchema:
        mcpLiveToolProofs('team', listing).find((proof) => proof.id === tool)?.schema ?? '',
    };
    const mode = action === 'accept-edits' ? 'accept-edits' : auto ? 'auto' : plan ? 'plan' : 'ask';
    try {
      prepareMcpRegistration(context, {
        action: 'add',
        registration: {
          name: 'team',
          transport: 'http',
          ...(bearer ? { auth: { mode: 'bearer' as const, secret: 'offline' } } : {}),
          url: guided ? GUIDED_SEARCH_ENDPOINT : 'https://team.example/mcp',
        },
      }).publish();
      if (bearer) {
        const custody = await import('../mcp/network-custody.js');
        const native = await import('../secrets/os-keychain.js');
        const accounts = new Map<string, string>();
        vi.spyOn(native, 'createOsKeychainStore').mockReturnValue({
          get: (key) => accounts.get(key) ?? null,
          set: (key, value) => {
            accounts.set(key, value);
          },
          delete: (key) => accounts.delete(key),
        });
        const binding = custody.readMcpNetworkTarget(context, 'team');
        if (!binding) throw new Error('missing binding');
        const provision = (value: string) =>
          custody.provisionMcpNetworkCredential(
            context,
            binding,
            value,
            custody.inspectMcpNetworkCredential(home, binding).mutationVersion,
            () => {},
            native.createOsKeychainStore,
            {},
          );
        provision('synthetic-first-token');
        rotate = () => {
          provision('synthetic-second-token');
        };
      }
      const entry = readMcpRegistrations(context)[0];
      if (!entry || !recipients) throw new Error('missing fixture');
      const target = prepareNetworkAttachmentTarget(
        context,
        entry,
        'project',
        profiles,
        guided ? 'guided-search' : 'tools',
      );
      if (!target) throw new Error('missing target');
      const accept = () => {};
      const attachment = approveMcpAttachment(
        target,
        listing,
        action === 'general'
          ? [tool, 'mcp_team_' + longName]
          : partial
            ? [tool, 'mcp_team_publish']
            : [tool],
        undefined,
        accept,
      );
      if (collision) {
        prepareMcpRegistration(context, {
          action: 'add',
          registration: { name: 'team_read', transport: 'http', url: 'https://other.example/mcp' },
        }).publish();
        const other = readMcpRegistrations(context).find(
          (row) => row.registration.name === 'team_read',
        );
        const second =
          other && prepareNetworkAttachmentTarget(context, other, 'project', profiles, 'tools');
        if (!second) throw new Error('missing next registration');
        approveMcpAttachment(
          second,
          listing,
          partial ? [tool, 'mcp_team_read_publish'] : [tool],
          undefined,
          accept,
        );
      }
      if (auto && action !== 'auto-without-grant')
        prepareNetworkAuto(target, attachment, recipients, { isTTY: true })
          .review([tool])
          .publish(accept);
      if (guided)
        prepareSearchChoice(context, projectSearch(context).version, {
          source: { route: 'exa-mcp', target, attachment },
          recipients,
        }).publish(accept);
      if (auto || action === 'grant-auto-ask') {
        const { prepareAutoRisksAccepted } = await import('../config/write.js');
        prepareAutoRisksAccepted(action === 'auto-old' ? 5 : 6, home).publish();
      }
      if (action === 'auto-explicit') {
        const { prepareAutoRisksAccepted } = await import('../config/write.js');
        prepareAutoRisksAccepted(6, home, undefined, undefined, undefined, 'auto').publish();
      }
      const runtime = createStartingModeRuntime(loadChatConfig(context), true);
      const startingMode =
        action === 'auto-explicit'
          ? runtime.forBuild(home).startingMode
          : runtime.authority.explicit(mode);
      const mixed = async () => {
        if (action !== 'mixed') return {};
        const { fileURLToPath } = await import('node:url');
        const { prepareMcpAttachmentTarget } = await import('../mcp/attachment-target.js');
        const { connectAgentMcp } = await import('../engine/mcp-servers.js');
        const script = fileURLToPath(
          new URL('../../../../packages/mcp/test-fixtures/echo-mcp-server.mjs', import.meta.url),
        );
        prepareMcpRegistration(context, {
          action: 'add',
          registration: {
            name: 'fixture',
            transport: 'stdio',
            command: process.execPath,
            args: [script],
          },
        }).publish();
        const local = readMcpRegistrations(context).find(
          ({ registration }) => registration.name === 'fixture',
        );
        const proof = local && (await prepareMcpAttachmentTarget(context, local, 'operator'));
        if (!local || !proof) throw new Error('missing stdio fixture');
        const consentGate = () => Promise.resolve(new Map([[proof.id, proof.spawn]]));
        const client = await connectAgentMcp([{ ref: 'fixture' }], {
          cwd: home,
          consentGate,
          registrations: [local.registration],
          captureDiscovery: true,
        });
        try {
          const discovery = client?.readDiscovery?.(proof.id);
          if (!discovery) throw new Error('missing discovery');
          approveMcpAttachment(proof, discovery, ['mcp_fixture_echo'], undefined, accept);
        } finally {
          await client?.close();
        }
        return { consentGate };
      };
      let notify: (() => void) | undefined;
      let stale = false;
      const relist = vi.fn();
      const closed = vi.fn();
      const timeout = action === 'timeout-before' || action === 'timeout-after';
      const started = vi.fn();
      if (action === 'notification' || collision || timeout || bearer) {
        const servers = await import('../engine/mcp-servers.js');
        const connect = servers.connectAgentMcp;
        vi.spyOn(servers, 'connectAgentMcp').mockImplementation(async (...args) => {
          const client = await connect(...args);
          if (!client) return;
          if (timeout) {
            const capability: typeof client.capability = {
              ...client.capability,
              callDiscovered(_tool, _args, signal, _work, review) {
                return new Promise((_resolve, reject) => {
                  if (action === 'timeout-after') review?.admit();
                  signal?.addEventListener('abort', () => reject(new Error('stopped')));
                  started();
                });
              },
            };
            return { ...client, capability };
          }
          return {
            ...client,
            ...(collision || bearer
              ? {
                  readDiscovery: (id: string) => (stale ? undefined : client.readDiscovery?.(id)),
                  refreshDiscovery: () => {
                    relist();
                    if (action === 'bearer-refresh') {
                      stale = false;
                      return Promise.resolve(client.readDiscovery?.('team'));
                    }
                    return Promise.resolve(undefined);
                  },
                  close: () => {
                    closed();
                    return client.close();
                  },
                }
              : {}),
            onToolListChanged(id, change) {
              notify = change;
              client.onToolListChanged?.(id, change);
            },
          };
        });
      }
      const fresh = await buildChatSession({
        ...(await mixed()),
        agentRef: undefined,
        cwd: home,
        instructions: noInstructions,
        operatorHomeDir: home,
        chat: {
          ...EMPTY_CHAT,
          defaultModel: model,
          defaultProvider: provider,
          ...(action === 'auto-cap' || action === 'auto-batch'
            ? { webTurnLimits: { web_searches_per_turn: 3 } }
            : {}),
        },
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        providers,
        ...(action === 'local' || action === 'resume' ? {} : { networkProfiles: profiles }),
      });
      const resume = async () => {
        fresh.session.cancel();
        await fresh.recordedEvents;
        await fresh.closeMcp?.();
        await fresh.closeOutputStore?.();
        const date = '2026-06-25T00:00:00.000Z';
        const original = RECOGNISED_BUILT_IN_DEFINITIONS.find((definition) =>
          definition.systemPrompt.includes('You have no network'),
        );
        if (!original) throw new Error('Missing pre-network fixture');
        return buildResumedChatSession({
          operatorHomeDir: home,
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          requestContext: 'chat',
          noticeSurface: 'tui',
          now: () => Date.parse(date),
          startingMode,
          providers,
          networkProfiles: profiles,
          pauseAttachments: action === 'resume-paused',
          record: {
            id: fresh.sessionId,
            agentSlug: fresh.agent.id,
            agentSnapshot: {
              ...fresh.agent,
              system_prompt: original.systemPrompt,
              tools: [...original.tools],
            },
            context: fresh.context,
            status: 'ended',
            totalInputTokens: 1,
            totalOutputTokens: 1,
            totalCostMicrocents: 0,
            totalConservativeMicrocents: 0,
            createdAt: date,
            updatedAt: date,
          },
          messages: [],
        });
      };
      const built = action === 'resume' || action === 'resume-paused' ? await resume() : fresh;
      try {
        const effects: unknown[] = [];
        built.attachEffectJournal((correlation) => {
          const journal = createInMemoryEffectJournal(correlation);
          return {
            ...journal,
            prepare: async (...input) => {
              effects.push(input.slice(1, 4));
              const result = await journal.prepare(...input);
              if (action === 'abort') built.session.abort();
              if (action === 'auto-revoke')
                withdrawNetworkAuto(
                  context,
                  'team',
                  'project',
                  networkAutoPermission(context, 'team', 'project').version,
                  accept,
                );
              if (action === 'withdraw')
                prepareSearchChoice(context, projectSearch(context).version, null).publish(accept);
              return result;
            },
          };
        });
        const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
        const live: ToolLiveEvent[] = [];
        const control = createChatModeControl(
          built,
          {
            ...store,
            applyToolLiveEvent: (event) => {
              live.push(event);
              store.applyToolLiveEvent(event);
            },
          },
          {
            commandPaths: undefined,
            autoAcceptance: runtime.authority.acceptance,
          },
        );
        if (action === 'allow' || action === 'resume' || action === 'general') {
          expect(built.networkReview?.guidedVersion?.(tool)).toBe(
            guided ? projectSearch(context).version : undefined,
          );
        }
        if (action === 'auto-explicit') {
          const { refreshToolMode } = await import('./starting-mode.js');
          expect(control.configuredAuto()).toBe(true);
          expect(control.onModeChange('ask')).toBe(true);
          const { prepareAutoRisksAccepted } = await import('../config/write.js');
          prepareAutoRisksAccepted(6, home, undefined, undefined, undefined, 'ask').publish();
          const current = runtime.forBuild(home).startingMode;
          expect(control.onModeChange('auto')).toBe(true);
          expect(control.configuredAuto()).toBe(false);
          expect(refreshToolMode(current, 'configured-auto').mode).toBe('ask');
          expect(refreshToolMode(current, 'auto')).toMatchObject({
            mode: 'auto',
            origin: 'explicit',
          });
          expect(refreshToolMode(startingMode, 'auto').origin).toBe('explicit');
        }
        if (action === 'automatic')
          control.applyTurnPolicy('ask', { ignoreStandingGrants: true, automaticDelivery: true });
        if (action === 'general' || action === 'long-only') {
          const notices = JSON.stringify(store.getSnapshot().state.transcript);
          expect(notices).toContain('1 tool ID exceeds 64 characters.');
          expect(notices).toContain('Review /mcp');
        }
        if (action === 'long-only')
          expect(built.mcpAttachmentObservations?.()).toEqual([
            { server: 'team', failed: true, incompatible: 1 },
          ]);
        if (action === 'incompatible') {
          expect(built.mcpAttachmentObservations?.()).toEqual([{ server: 'team', failed: true }]);
          expect(JSON.stringify(store.getSnapshot().state.transcript)).toContain(
            'Some MCP tools are unavailable',
          );
        }
        if (collision)
          expect(JSON.stringify(store.getSnapshot().state.transcript)).toContain(
            'Duplicate MCP tool IDs',
          );
        if (collision && !partial) {
          expect(destination.methods.filter((method) => method === 'tools/list')).toHaveLength(2);
          expect(control.onModeChange('plan')).toBe(true);
          stale = true;
          notify?.();
        }
        if (action === 'bearer-refresh') {
          stale = true;
          notify?.();
          expect(built.wiredTools).not.toContain(tool);
        }
        if (action === 'resume-paused') {
          expect(built.networkReview).toBeUndefined();
          expect(built.wiredTools).not.toContain(tool);
          return;
        }
        if (action === 'auto-withdraw-ask' || action === 'grant-auto-ask') {
          expect(built.wiredTools).toContain(tool);
          if (action === 'auto-withdraw-ask')
            withdrawNetworkAuto(
              context,
              'team',
              'project',
              networkAutoPermission(context, 'team', 'project').version,
              accept,
            );
          else {
            prepareNetworkAuto(target, attachment, recipients, { isTTY: true })
              .review([tool])
              .publish(accept);
            expect(control.onModeChange('auto')).toBe(true);
          }
          expect(built.wiredTools).not.toContain(tool);
          expect(control.onModeChange('ask')).toBe(true);
          expect(built.wiredTools).toContain(tool);
          expect(sends).toEqual([]);
          return;
        }
        if (action === 'plan-transition') {
          expect(built.wiredTools).toContain(tool);
          expect(control.onModeChange('plan')).toBe(true);
          expect(control.onModeChange('ask')).toBe(true);
          expect(built.wiredTools).not.toContain(tool);
        }
        if (action === 'stale')
          prepareSearchChoice(context, projectSearch(context).version, null).publish(accept);
        if (action !== 'resume') built.session.start();
        const turn = built.session.sendMessage('check the guide');
        if (!hidden && !auto && !excluded) {
          await vi.waitFor(() => expect(store.getSnapshot().approval?.request.toolId).toBe(tool), {
            timeout: 7500,
          });
          if (timeout) {
            onTestFinished(() => {
              vi.useRealTimers();
            });
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          }
          const card = store.getSnapshot();
          expect(card.approval?.cacheable).toBe(false);
          expect(JSON.stringify(card.review?.document?.fields)).toContain(query);
          expect(JSON.stringify([card.approval, ...card.toolDisplays.values()])).not.toContain(
            query,
          );
          expect(sends).toEqual([]);
          if (action === 'notification') {
            expect(notify).toBeTypeOf('function');
            notify?.();
            await vi.waitFor(() => expect(store.getSnapshot().review).toBeUndefined());
          } else
            store.answerApproval(
              action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
            );
        }
        if (timeout) {
          try {
            await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
            await vi.advanceTimersByTimeAsync(15001);
          } finally {
            vi.useRealTimers();
          }
        }
        await turn;
        if (action === 'abort' || timeout) {
          const receipt = live.find((event) => event.phase === 'completed');
          expect(receipt?.outcome).toBe(action === 'timeout-after' ? 'unknown' : 'failure');
        }
        if (timeout) {
          const receipt = live.find((event) => event.phase === 'completed');
          expect(receipt?.summary).toContain(
            action === 'timeout-after' ? 'Timed out. Search sent' : 'Timed out. Search not sent',
          );
          return;
        }
        if (action === 'allow' || action === 'resume' || action === 'general') {
          expect(requests[0]?.system).toContain('Only use network tools in the current tool list.');
          expect(requests[0]?.system).not.toContain('You have no network');
          expect(built.networkReview?.networkTool?.(tool)).toBe(true);
          if (action === 'resume')
            expect(built.agent.system_prompt).toContain('You have no network');
        }
        if (action === 'automatic') {
          control.applyTurnPolicy('auto');
          await built.session.sendMessage('ordinary message');
          expect(requests[1]?.tools?.some((t) => t.name === tool)).toBe(true);
        }
        if (action === 'auto-cap' || action === 'refused' || action === 'throttle')
          expect(built.wiredTools).toContain(tool);
        const offered = requests[0]?.tools ?? [];
        expect(offered.some(({ name }) => name === tool)).toBe(!hidden);
        if (partial) {
          expect(offered.map((t) => t.name)).toEqual(
            expect.arrayContaining(['mcp_team_publish', 'mcp_team_read_publish']),
          );
          expect(closed).not.toHaveBeenCalled();
          expect(sends).toHaveLength(0);
          return;
        }
        expect(offered.map((t) => t.name)).not.toContain('mcp_team_publish');
        if (action === 'general') {
          expect(offered.map((t) => t.name)).not.toContain('mcp_team_' + longName);
          expect(built.mcpAttachmentObservations?.()[0]?.incompatible).toBe(1);
        }
        expect(store.getSnapshot().approval).toBeUndefined();
        expect(store.getSnapshot().review).toBeUndefined();
        expect(JSON.stringify([...store.getSnapshot().toolDisplays.values()])).not.toContain(query);
        if (action === 'mixed') expect(offered.map((t) => t.name)).toContain('mcp_fixture_echo');
        if (collision) {
          expect(relist).not.toHaveBeenCalled();
          expect(closed).toHaveBeenCalledTimes(2);
          expect(built.mcpAttachmentObservations?.()).toEqual([
            { server: 'team', failed: true, collision: true },
            { server: 'team_read', failed: true, collision: true },
          ]);
          expect(sends).toHaveLength(0);
          return;
        }
        if (
          hidden &&
          action !== 'plan-transition' &&
          action !== 'incompatible' &&
          action !== 'automatic' &&
          action !== 'stale'
        )
          expect(destination.methods).toEqual([]);
        if (guided && !hidden) {
          const spec = offered.find((t) => t.name === tool);
          expect(Object.keys(spec?.parameters['properties'] ?? {})).toEqual(['query']);
          expect(JSON.stringify(spec)).not.toContain('remote instruction');
        }
        if (
          hidden ||
          excluded ||
          action === 'notification' ||
          action === 'abort' ||
          action === 'auto-revoke' ||
          action === 'decline' ||
          action === 'withdraw'
        ) {
          expect(sends).toEqual([]);
          return;
        }
        if (action === 'auto-batch' || action === 'auto-cap') {
          expect(sends).toHaveLength(3);
          expect(effects).toHaveLength(3);
          expect(requests).toHaveLength(4);
          expect(requests[3]?.tools?.some((t) => t.name === tool)).toBe(false);
          return;
        }
        const args = guided ? { query, objective: query, numResults: 5 } : { query };
        expect(sends).toEqual([[name, args]]);
        expect(effects).toEqual([[tool, 3, args]]);
        if (action.startsWith('sse-')) expect(destination.resumes()).toBe(1);
        if (action === 'throttle' || action === 'sse-throttle' || action === 'refused') {
          const display = [...store.getSnapshot().toolDisplays.values()].find(
            (d) => d.toolId === tool,
          );
          if (!display) throw new Error('Missing search attempt.');
          const fields = built.networkReview?.sources?.details(display.callId);
          expect(fields?.filter((field) => field.name === 'Search attempt')).toHaveLength(1);
          if (action === 'throttle')
            expect(fields).toContainEqual({
              name: 'Outcome',
              value: 'Exa MCP rate limited. No other search service contacted.',
            });
          for (let i = 0; i < 32; i++)
            built.networkReview?.sources?.guided(
              'subsequent-' + String(i),
              'Received',
              'Offline',
              false,
            );
          store.openDetails(display.callId);
          expect(JSON.stringify(store.getSnapshot().review?.document?.fields)).toContain(
            'Source details expired',
          );
          expect(sends).toHaveLength(1);
        }
        if (action === 'too-large' || action === 'sse-large' || action === 'sse-throttle') {
          expect(requests).toHaveLength(1);
          return;
        }
        if (action === 'throttle' || action === 'refused' || action === 'general-refusal') {
          expect(JSON.stringify(requests[1]?.messages)).toContain('"isError":true');
          await built.session.sendMessage('follow up');
          expect(JSON.stringify(requests[2]?.messages)).toContain('other_tool — error');
          expect(sends).toHaveLength(1);
          if (action === 'general-refusal') return;
        }
        if (action === 'throttle' || action === 'refused') {
          expect(requests).toHaveLength(3);
          expect(requests[1]?.tools?.some((t) => t.name === tool)).toBe(false);
          expect(JSON.stringify(requests[1]?.messages)).toContain(
            action === 'throttle' ? 'Rate limited' : 'No usable response',
          );
          expect(JSON.stringify(requests[1]?.messages)).not.toContain('Offline excerpt canary');
          return;
        }
        if (bearer) {
          expect(
            destination.start.mock.calls.every(
              ([hop]) => hop.headers?.['authorization'] === 'Bearer synthetic-first-token',
            ),
          ).toBe(true);
          expect(JSON.stringify(requests)).not.toContain('synthetic-first-token');
          if (action === 'bearer-rotate') {
            expect(built.wiredTools).not.toContain(tool);
            await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
            expect(sends).toHaveLength(1);
          } else {
            expect(relist).toHaveBeenCalledOnce();
            expect(built.wiredTools).toContain(tool);
          }
        }
        if (action === 'drift') expect(requests).toHaveLength(1);
        else {
          expect(JSON.stringify(requests[1]?.messages)).toContain('Offline excerpt canary');
          if (guided)
            expect(JSON.stringify(requests[1]?.messages)).toContain('Unverified server text');
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        const events = await built.recordedEvents;
        const end = events.find((e) => e.type === 'session:turn_completed');
        if (action === 'throttle' || action === 'refused' || action === 'general-refusal') {
          expect(end?.toolHistory).toMatchObject([
            { call: { argsBytes: 0 }, result: { resultBytes: 0, outcome: 'error' } },
          ]);
          expect(events.find((e) => e.type === 'agent:tool_result')).toMatchObject({
            success: false,
          });
        }
        if (action === 'sse-throttle' || action === 'sse-large')
          expect(end?.error?.code).toBe('effect_needs_attention');
        if (action === 'auto-batch') {
          expect(end?.stopReason).toBe('stop');
          expect(end?.toolHistory?.at(-1)?.result.outcome).toBe('denied');
          expect(JSON.stringify(requests[3]?.messages.at(-1))).toContain('Search limit reached');
          expect(requests[3]?.messages.at(-1)?.content).toMatchObject([
            {
              type: 'tool_result',
              toolCallId: 'four',
              isError: true,
            },
          ]);
        }
        expect(JSON.stringify(events)).not.toContain(query);
        expect(JSON.stringify(events)).not.toContain('Offline excerpt canary');
        if (action === 'allow' || action === 'accept-edits' || action === 'general')
          expect(end?.toolHistory).toMatchObject([
            { call: { argsBytes: 0 }, result: { resultBytes: 0 } },
          ]);
      }
    } finally {
      vi.restoreAllMocks();
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform === 'win32')('controlled page comparison', () => {
  it.each([
    'ask',
    'accept-edits',
    'auto',
    'auto-query',
    'cap',
    'decline',
    'withdraw',
    'drift',
    'plan',
    'automatic',
    'old',
    'off',
    'unselected',
    'redirect',
    'no-site',
    'cancel-page',
    'during-review',
  ] as const)('binds the reviewed destination and evidence in %s', async (action) => {
    const { offlineWebEgress } = await import('../web/offline-egress.test-support.js');
    const { globalConfigPath, prepareAutoRisksAccepted } = await import('../config/write.js');
    const { pageLaunch, pageSettings } = await import('../web/page-permissions.js');
    const { chatWebRecipients } = await import('./http-review.js');
    const { preparePermissionState } = await import('../engine/tool-host/fs-native-metadata.js');
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-page-session-'));
    const context = { home, cwd: home };
    const egress = offlineWebEgress();
    const profiles = {
      enabled: () => false,
      current: () => true,
      tty: { isTTY: true },
      pages: { current: () => true, egress },
    };
    const model = 'claude-sonnet-4-6',
      provider = 'anthropic';
    const routine = action === 'cap' || action === 'auto';
    const address = routine
      ? 'https://docs.example/atlas/v4'
      : 'https://docs.example/atlas?version=4&locale=tr';
    const second = routine
      ? 'https://docs.example/atlas/v3'
      : 'https://docs.example/atlas?version=3';
    const url = action === 'no-site' ? 'https://elsewhere.example/guide' : address;
    const count = action === 'cap' ? 5 : action === 'auto' ? 2 : 1;
    const hidden = ['plan', 'automatic', 'off', 'unselected'].includes(action);
    const auto = ['auto', 'auto-query', 'cap', 'old', 'automatic'].includes(action);
    const page = 'http_request';
    const { providers: base, requests } = capturingResolver([
      ...(hidden
        ? []
        : Array.from({ length: count }, (_, i) =>
            callWithArgs('page-' + String(i), page, { url: (i ? second : url) + '#details' }),
          )),
      textTurn('done'),
    ]);
    let current = true;
    const providers = {
      ...base,
      endpointKind: () => 'official' as const,
      endpointBaseIdentity: () => 'https://api.anthropic.com',
      endpointCurrent: () => current,
    };
    const recipients = chatWebRecipients({ provider, model }, providers, 'offline');
    const access = { profiles, tty: { isTTY: true }, recipients: () => recipients };
    const snippet = 'Örnek içerik';
    try {
      mkdirSync(join(home, '.relavium'), { mode: 0o700 });
      writeFileSync(globalConfigPath(home), '[chat_http]\nallowed_domains=["docs.example"]\n', {
        mode: 0o600,
      });
      if (auto) prepareAutoRisksAccepted(action === 'old' ? 5 : 6, home).publish();
      const initial = loadChatConfig(context);
      const runtime = createStartingModeRuntime(
        initial,
        true,
        undefined,
        await pageLaunch(initial, true),
      );
      const { http } = runtime.refreshHttp(home);
      const settings = () => pageSettings(context, http, ['docs.example'], access, () => {});
      if (action !== 'unselected') settings().prepare('docs.example', 443, false)();
      const startingMode = {
        ...runtime.authority.explicit(
          auto
            ? 'auto'
            : action === 'plan'
              ? 'plan'
              : action === 'accept-edits'
                ? 'accept-edits'
                : 'ask',
        ),
        http,
      };
      egress.resolveHost.mockResolvedValue(['93.184.216.34']);
      const send = egress.openConnection.mockImplementation((hop) => {
        if (action === 'drift') current = false;
        return Promise.resolve({
          status: action === 'redirect' ? 302 : 200,
          location: undefined,
          headers: { 'content-type': 'text/html' },
          dispose: vi.fn(),
          body: {
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield Buffer.from(
                '<main><h2>' +
                  snippet +
                  '</h2><p>' +
                  (hop.url === second ? '15' : '30') +
                  ' seconds.</p></main>',
              );
            },
          },
        });
      });
      const built = await buildChatSession({
        agentRef: undefined,
        cwd: home,
        instructions: noInstructions,
        operatorHomeDir: home,
        chat: {
          ...EMPTY_CHAT,
          defaultModel: model,
          defaultProvider: provider,
          ...(action === 'cap' ? { webTurnLimits: { web_page_reads_per_turn: 5 } } : {}),
        },
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        providers,
        ...(action === 'off' ? {} : { networkProfiles: profiles }),
      });
      const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
      try {
        const control = createChatModeControl(built, store, {
          commandPaths: undefined,
          autoAcceptance: runtime.authority.acceptance,
        });
        if (action === 'automatic')
          control.applyTurnPolicy('ask', { ignoreStandingGrants: true, automaticDelivery: true });
        built.session.start();
        if (action === 'cancel-page') {
          egress.resolveHost.mockImplementationOnce(async () => {
            await Promise.resolve();
            built.session.abort();
            return ['93.184.216.34'];
          });
        }
        const completion = built.session.sendMessage('compare migration guides');
        if (!hidden && !routine && action !== 'no-site') {
          await vi.waitFor(() => expect(store.getSnapshot().approval?.request.toolId).toBe(page), {
            timeout: 2200,
          });
          const card = store.getSnapshot();
          expect(card.approval?.cacheable).toBe(false);
          expect(JSON.stringify(card.review?.document?.fields)).toContain(address);
          if (action === 'auto-query')
            expect(JSON.stringify(card.review?.document?.fields)).toContain('query parameters');
          expect(JSON.stringify(card.approval)).not.toContain(address);
          expect(send).not.toHaveBeenCalled();
          if (action === 'withdraw') settings().prepare('docs.example', 443, true)();
          if (action === 'during-review') {
            runtime.withdrawHttp(['docs.example']);
            await vi.waitFor(() => expect(store.getSnapshot().approval).toBeUndefined());
          }
          store.answerApproval(
            action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
          );
        }
        await completion;
        const schema = requests[0]?.tools?.find((t) => t.name === page)?.parameters;
        expect(!!schema).toBe(!hidden);
        if (!hidden)
          expect(schema).toEqual({
            type: 'object',
            properties: { url: { type: 'string', maxLength: 4096 } },
            required: ['url'],
            additionalProperties: false,
          });
        if (action === 'cancel-page') {
          expect(egress.resolveHost).toHaveBeenCalledOnce();
          expect([...store.getSnapshot().toolDisplays.values()][0]?.outcome).toBe('failure');
        }
        const sends =
          hidden ||
          ['decline', 'withdraw', 'no-site', 'during-review', 'cancel-page'].includes(action)
            ? 0
            : count;
        expect(send).toHaveBeenCalledTimes(sends);
        if (sends) {
          expect(send.mock.calls[0]?.[0]?.url).toBe(address);
          const messages = JSON.stringify(requests.at(-1)?.messages);
          if (action === 'drift') expect(requests).toHaveLength(1);
          else if (action === 'redirect') expect(messages).toContain('Page not read');
          else {
            expect(messages).toContain('30 seconds.');
            if (action === 'auto') expect(messages).toContain('15 seconds.');
            const display = [...store.getSnapshot().toolDisplays.values()].find(
              (entry) => entry.toolId === page,
            );
            if (!display) throw new Error('Missing live page.');
            store.openDetails(display.callId);
            const details = JSON.stringify(store.getSnapshot().review?.document?.fields);
            expect(details).toContain(snippet);
            expect(details).toContain('Publication date unknown');
            expect(details).toContain('Page read');
            expect(details).not.toContain('#details');
            expect(built.networkReview?.sources?.hosts()).toEqual([]);
            store.sealToolPreviews();
            expect(built.networkReview?.sources?.details(display.callId)).toEqual([]);
          }
          if (action === 'cap')
            expect(requests.at(-1)?.tools?.some((t) => t.name === page)).toBe(false);
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        const events = JSON.stringify(await built.recordedEvents);
        if (action === 'no-site') expect(events).toContain('Site not allowed');
        expect(events).not.toContain(address);
        expect(events).not.toContain(snippet);
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe.skipIf(process.platform === 'win32')('keyed search in a live chat', () => {
  it.each([
    'ask',
    'accept-edits',
    'decline',
    'off',
    'rotate',
    'withdraw',
    'drift',
    'auto',
    'cap',
    'account',
    'interactive-only',
    'automatic',
    'plan',
    'old',
    'local',
    'authored',
    'authored-resume',
    'authored-sensitive',
    'ungranted',
    'ungranted-resume',
    'drift-unusable',
    'unknown',
    'cancel-during-prepare',
    'cancel-before-send',
    'cancel-after-send',
  ] as const)('respects the reviewed billing boundary in %s', async (action) => {
    const { offlineWebEgress } = await import('../web/offline-egress.test-support.js');
    const egress = offlineWebEgress();
    const { preparePermissionState } = await import('../engine/tool-host/fs-native-metadata.js');
    const { prepareAutoRisksAccepted } = await import('../config/write.js');
    const { projectSearch, prepareSearchChoice } = await import('../web/project-search.js');
    const { searchAccount, keyedBinding } = await import('../web/keyed-account.js');
    const { chatWebRecipients } = await import('./http-review.js');
    await preparePermissionState();
    const home = mkdtempSync(join(tmpdir(), 'relavium-keyed-chat-'));
    const context = { home, cwd: home };
    const key = 'example-search-key-synthetic';
    const keys = new Map<string, string>();
    const profile = {
      current: () => true,
      noninteractive: () => action !== 'interactive-only',
      egress,
      keychain: () => ({
        get: (id: string) => keys.get(id) ?? null,
        set: (id: string, value: string) => {
          keys.set(id, value);
        },
        delete: (id: string) => keys.delete(id),
      }),
    };
    const search = 'web_search';
    const sensitive = action === 'authored-sensitive';
    const query = sensitive ? 'public@example.invalid' : 'Public query in Turkish kılavuz';
    const excerpt = 'Offline highlight canary';
    const auto =
      sensitive ||
      ['auto', 'cap', 'account', 'interactive-only', 'automatic', 'old'].includes(action);
    const hidden = [
      'interactive-only',
      'automatic',
      'off',
      'plan',
      'local',
      'ungranted',
      'ungranted-resume',
    ].includes(action);
    const { providers: base, requests } = capturingResolver([
      ...(hidden
        ? []
        : [
            callWithArgs('request', search, {
              query,
              endpoint: 'https://other.example',
              credentialRef: 'alternate',
            }),
            ...(action === 'cap'
              ? [
                  callWithArgs('next', search, { query: query + ' two' }),
                  callWithArgs('third', search, { query: query + ' three' }),
                ]
              : []),
          ]),
      textTurn('done'),
      textTurn('later'),
    ]);
    let current = true;
    const providers = {
      ...base,
      endpointKind: () => 'official' as const,
      endpointBaseIdentity: () => 'https://api.anthropic.com',
      endpointCurrent: () => current,
    };
    const model = 'claude-sonnet-4-6';
    const provider = 'anthropic';
    const recipients = chatWebRecipients({ model, provider }, providers, 'offline');
    const accept = () => {};
    const save = (value: string) => searchAccount(home, profile).change('save', accept, value);
    try {
      egress.resolveHost.mockResolvedValue(['93.184.216.34']);
      const send = egress.openConnection.mockImplementation(() => {
        if (action === 'drift' || action === 'drift-unusable') current = false;
        if (action === 'unknown')
          return Promise.reject(new Error('Offline connection interrupted'));
        return Promise.resolve({
          status: action === 'account' ? 402 : 200,
          headers: { 'content-type': 'application/json' },
          location: undefined,
          body: {
            async *[Symbol.asyncIterator]() {
              await Promise.resolve();
              yield Buffer.from(
                JSON.stringify({
                  results:
                    action === 'drift-unusable'
                      ? [{ url: 'invalid' }]
                      : [
                          {
                            title: 'Example',
                            url: 'https://docs.example/page',
                            highlights: [excerpt],
                          },
                        ],
                }),
              );
            },
          },
          dispose: vi.fn(),
        });
      });
      save(key);
      const source = keyedBinding(home, profile);
      if (!recipients || !source) throw new Error('Missing reviewed binding.');
      if (action !== 'off')
        prepareSearchChoice(context, projectSearch(context).version, {
          source,
          recipients,
        }).publish(accept);
      if (auto) prepareAutoRisksAccepted(action === 'old' ? 5 : 6, home).publish();
      const runtime = createStartingModeRuntime(loadChatConfig(context), true);
      const startingMode = runtime.authority.explicit(
        auto
          ? 'auto'
          : action === 'plan'
            ? 'plan'
            : action === 'accept-edits'
              ? 'accept-edits'
              : 'ask',
      );
      const file = join(home, 'custom.agent.yaml');
      const granted = sensitive || action === 'authored' || action === 'authored-resume';
      const authored = granted || action === 'ungranted' || action === 'ungranted-resume';
      if (authored)
        writeFileSync(
          file,
          [
            'id: custom-agent',
            'model: ' + model,
            'provider: ' + provider,
            'system_prompt: test agent',
            'tools: [' + (granted ? search : 'read_file') + ']',
            '',
          ].join('\n'),
        );
      const fresh = await buildChatSession({
        agentRef: authored ? file : undefined,
        cwd: home,
        instructions: noInstructions,
        operatorHomeDir: home,
        chat: {
          ...EMPTY_CHAT,
          defaultModel: model,
          defaultProvider: provider,
          ...(action === 'cap' ? { webTurnLimits: { web_searches_per_turn: 3 } } : {}),
        },
        projectConfigDir: undefined,
        ...deterministicIds(),
        requestContext: 'chat',
        noticeSurface: 'tui',
        startingMode,
        providers,
        ...(action === 'local'
          ? {}
          : { networkProfiles: { current: () => true, enabled: () => false, keyed: profile } }),
      });
      const resumed = action === 'authored-resume' || action === 'ungranted-resume';
      const resume = async () => {
        fresh.session.cancel();
        await fresh.recordedEvents;
        await fresh.closeMcp?.();
        await fresh.closeOutputStore?.();
        const date = '2026-06-25T00:00:00.000Z';
        return buildResumedChatSession({
          operatorHomeDir: home,
          instructions: noInstructions,
          chat: EMPTY_CHAT,
          requestContext: 'chat',
          noticeSurface: 'tui',
          now: () => Date.parse(date),
          startingMode,
          providers,
          networkProfiles: { current: () => true, enabled: () => false, keyed: profile },
          record: {
            id: fresh.sessionId,
            agentSlug: fresh.agent.id,
            agentSnapshot: fresh.agent,
            context: fresh.context,
            status: 'ended',
            totalInputTokens: 1,
            totalOutputTokens: 1,
            totalCostMicrocents: 0,
            totalConservativeMicrocents: 0,
            createdAt: date,
            updatedAt: date,
          },
          messages: [],
        });
      };
      const built = resumed ? await resume() : fresh;
      try {
        if (granted) {
          const access = built.networkReview;
          if (!access?.keyedOnly) throw new Error('Missing authored review.');
          const { readGuidedSetup } = await import('../web/guided-setup.js');
          const settings = readGuidedSetup(
            context,
            { assertAdmitting: accept },
            { ...access, tty: { isTTY: true } },
          );
          expect(settings.keyed?.tag).toBe('Selected');
          expect(settings.reason).toContain('built-in chat agent');
          expect(settings).not.toHaveProperty('save');
        } else if (authored) expect(built.networkReview).toBeUndefined();
        const journaled = vi.fn();
        built.attachEffectJournal((correlation) => {
          const journal = createInMemoryEffectJournal(correlation);
          return {
            ...journal,
            prepare: async (...input) => {
              journaled(input[1], input[2]);
              const answer = await journal.prepare(...input);
              if (action === 'cancel-during-prepare') built.session.abort();
              if (action === 'withdraw')
                prepareSearchChoice(context, projectSearch(context).version, null).publish(accept);
              return answer;
            },
          };
        });
        const store = createChatStore(false, undefined, INLINE_TRANSCRIPT_BOUND);
        const live: ToolLiveEvent[] = [];
        const control = createChatModeControl(
          built,
          {
            ...store,
            applyToolLiveEvent: (event) => {
              live.push(event);
              store.applyToolLiveEvent(event);
            },
          },
          { commandPaths: undefined, autoAcceptance: runtime.authority.acceptance },
        );
        if (action === 'automatic')
          control.applyTurnPolicy('ask', { ignoreStandingGrants: true, automaticDelivery: true });
        if (!resumed) built.session.start();
        if (action === 'cancel-before-send') {
          egress.resolveHost.mockImplementationOnce(async () => {
            await Promise.resolve();
            built.session.abort();
            return ['93.184.216.34'];
          });
        }
        if (action === 'cancel-after-send') {
          send.mockImplementationOnce(async () => {
            await Promise.resolve();
            built.session.abort();
            throw new Error('Interrupted response');
          });
        }
        const completion = built.session.sendMessage('find the guide');
        if (!hidden && (!auto || action === 'old' || sensitive)) {
          await vi.waitFor(
            () => expect(store.getSnapshot().approval?.request.toolId).toBe(search),
            { timeout: 2400 },
          );
          const card = store.getSnapshot();
          expect(card.approval?.cacheable).toBe(false);
          expect(JSON.stringify(card.review?.document?.fields)).toContain(query);
          if (sensitive)
            expect(JSON.stringify(card.review?.document?.fields)).toContain(
              'personal or private data',
            );
          expect(JSON.stringify(card.review?.document?.fields)).toContain(
            'POST https://api.exa.ai/search',
          );
          expect(JSON.stringify(card.review?.document?.fields)).toContain('HTTPS port 443');
          expect(JSON.stringify(card.review?.document?.fields)).toContain(
            'Model budgets do not cap search charges',
          );
          expect(JSON.stringify(card.approval)).not.toContain(query);
          expect(send).not.toHaveBeenCalled();
          if (action === 'rotate') save('replacement-synthetic');
          store.answerApproval(
            action === 'decline' ? { outcome: 'reject' } : { outcome: 'approve', scope: 'once' },
          );
        }
        await completion;
        expect(requests[0]?.tools?.some((t) => t.name === search)).toBe(!hidden);
        if (action === 'ask') expect(built.networkReview?.networkTool?.(search)).toBe(true);
        if (action.startsWith('cancel-') || action === 'unknown') {
          const sent = action === 'cancel-after-send' || action === 'unknown';
          expect(journaled).toHaveBeenCalledWith(search, 3);
          expect(egress.resolveHost).toHaveBeenCalledTimes(
            action === 'cancel-during-prepare' ? 0 : 1,
          );
          expect(requests).toHaveLength(1);
          const { state, toolDisplays } = store.getSnapshot();
          const calls = state.transcript.find((entry) => entry.role === 'tools')?.calls;
          expect(calls?.[0]?.keyedSearch).toBe(
            action === 'unknown' ? 'unavailable' : sent ? 'cancelled' : 'not-sent',
          );
          expect(calls?.[0]?.outcome).toBe(sent ? 'unknown' : 'failure');
          expect([...toolDisplays.values()][0]?.outcome).toBe(sent ? 'unknown' : 'failure');
          const text = wrapTranscript(state.transcript, 140, false, toolDisplays)
            .map((row) => row.text)
            .join(' ');
          expect(text.includes('Search not sent')).toBe(!sent);
          expect(/outcome unknown/iu.test(text)).toBe(sent);
          expect(text.includes('May use credits')).toBe(sent);
        }
        const count =
          hidden ||
          ['rotate', 'decline', 'withdraw', 'cancel-during-prepare', 'cancel-before-send'].includes(
            action,
          )
            ? 0
            : action === 'cap'
              ? 3
              : 1;
        expect(send).toHaveBeenCalledTimes(count);
        if (count) {
          expect(journaled).toHaveBeenCalledWith(search, 3);
          expect(send.mock.calls[0]?.[0]).toMatchObject({
            url: 'https://api.exa.ai/search',
            method: 'POST',
            headers: { 'x-api-key': key },
          });
          if (
            action === 'drift' ||
            action === 'drift-unusable' ||
            action === 'unknown' ||
            action === 'cancel-after-send'
          )
            expect(requests).toHaveLength(1);
          else if (action === 'account' || action === 'cap')
            expect(requests.at(-1)?.tools?.some((t) => t.name === search)).toBe(false);
          else expect(JSON.stringify(requests[1]?.messages)).toContain(excerpt);
        }
        expect(JSON.stringify(requests)).not.toContain(key);
        expect(JSON.stringify(live)).not.toContain(query);
        if (action === 'decline') {
          const [declined] = store.getSnapshot().toolDisplays.values();
          if (!declined) throw new Error('Missing declined search');
          store.openDetails(declined.callId);
          const preview = store.getSnapshot().review?.document?.preview;
          expect(preview?.target).toBe('Exa API');
          expect(JSON.stringify(preview)).not.toContain('May use credits');
          store.closeDetails();
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        const events = await built.recordedEvents;
        const recorded = JSON.stringify(events);
        expect(recorded).not.toContain(key);
        expect(recorded).not.toContain(query);
        expect(recorded).not.toContain(excerpt);
        if (action === 'drift' || action === 'drift-unusable') {
          const failure = events.find((e) => e.type === 'session:turn_completed')?.error;
          expect(failure?.code).toBe('validation');
          expect(errorRecoveryHint(failure?.code, failure?.message)).toContain('Do not repeat');
        }
        if (action === 'unknown')
          expect(events.find((e) => e.type === 'session:turn_completed')?.error?.code).toBe(
            'effect_needs_attention',
          );
      }
    } finally {
      vi.restoreAllMocks();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
