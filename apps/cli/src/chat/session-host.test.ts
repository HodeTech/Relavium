import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import { noInstructions } from '../instructions/options.js';
import { createCliInvocation } from '../process/invocation.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import {
  catalogModel,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  ownUsageEvidence,
  prepareOutputCapPlan,
} from '@relavium/llm';
import type { PreEgressInfo, ToolLiveEvent } from '@relavium/core';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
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
  startMcpClient as realStartMcpClient,
  type McpClient,
  type McpConnection,
} from '@relavium/mcp';
import type { Agent } from '@relavium/shared';
import { beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  createSessionOutputStore,
  SessionOutputStoreError,
  type SessionOutputStore,
} from '../engine/tool-host/session-output-store.js';
import { createMcpSecretResolver } from '../secrets/mcp-secret.js';
import type { LlmProvider, LlmRequest, StreamChunk } from '@relavium/llm';
import { CHAT_TEXT_CAPABILITY_FLAGS } from '../test-support.js';
import { createChatModeControl } from '../commands/chat.js';
import { admitNestedAttempt } from '../engine/parent-budget.js';
import { createProviderResolver, type ProviderResolver } from '../engine/providers.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { wrapTranscript } from '../render/tui/chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import { nextMode } from './chat-mode.js';
import { AUTO_RISKS_VERSION, type ApprovalDecisionRecord, type ChatMode } from '@relavium/shared';
import { createFsPathPolicy } from '../engine/tool-host/fs-policy.js';
import { createNodeGitReadCapability } from '../engine/tool-host/git-read.js';
import { createChatRequestContext } from './request-context-port.js';
import { isCliError } from '../process/errors.js';
import { buildDefaultChatAgent } from './default-agent.js';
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
  offlineResolution,
  scriptedResolver,
  stop,
  textTurn,
  toolUseTurn,
  unresolvedResolver,
} from './test-support.js';
import { createInMemoryEffectJournal } from '@relavium/core';
import { createDelegationPort } from '../delegation/port.js';
import * as inlineWorkflow from './inline-workflow.js';
import { acceptanceStub } from './auto-acceptance.test-support.js';
import type { Announce } from '../popups/notifications.js';
import { AUTO_NEEDS_ACCEPTANCE_NOTICE, AUTO_WITHDRAWN_NOTICE } from './auto-risks-text.js';
import {
  buildResumedChatSession,
  callWithArgs,
  capturingResolver,
  EMPTY_CHAT,
  deterministicIds,
  build,
  workflowRoot,
} from './session-host.test-support.js';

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
      { requestContext: 'chat' as const, delegation },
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

  it('refuses a local MCP server in a fresh Isolated chat before consent or startup', async () => {
    const agentRef = writeMcpAgent();
    const consentGate = vi.fn(() => Promise.resolve(new Map()));
    const startMcpClient = vi.fn(() => Promise.reject(new Error('must not start')));
    try {
      await expect(
        build({
          agentRef,
          providers: scriptedResolver([textTurn('hi')]),
          chat: { ...EMPTY_CHAT, commandIsolation: 'isolated' },
          consentGate,
          startMcpClient,
        }),
      ).rejects.toThrow('local MCP server');
      expect(consentGate).not.toHaveBeenCalled();
      expect(startMcpClient).not.toHaveBeenCalled();
    } finally {
      rmSync(dirname(agentRef), { recursive: true, force: true });
    }
  });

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

  it.each([true, false])(
    'keeps the MCP recipient on a ranged read and another spill of that range (error %s)',
    async (isError) => {
      const home = mkdtempSync(join(tmpdir(), 'relavium-mcp-output-'));
      const conn: McpConnection = {
        listTools: () => Promise.resolve([{ name: 'read', inputSchema: { type: 'object' } }]),
        callTool: () =>
          Promise.resolve({
            content: [{ type: 'text', text: 'LOCAL-TICKET '.repeat(7000) }],
            isError,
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
        const protect = vi.spyOn(evidence.grants, 'restrictToChat');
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
        const receipt = requests.at(-1)?.messages.at(-1)?.content[0];
        if (receipt?.type !== 'tool_result') throw Error('Missing MCP response');
        expect(receipt.isError === true).toBe(isError);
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
          expect(protect).toHaveBeenCalledOnce();
        }
      } finally {
        built.session.cancel();
        await built.closeMcp?.();
        await built.closeOutputStore?.();
        rmSync(home, { recursive: true, force: true });
      }
    },
  );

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
          expect(JSON.stringify(request.messages.at(-1))).toContain(
            'Nothing was sent or changed by this action. Do not retry or suggest switching modes.',
          );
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

  it('refuses a RESUMED isolated chat with local MCP BEFORE asking for MCP consent or starting a server (MVP-A4)', async () => {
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
      chat: { ...EMPTY_CHAT, commandIsolation: 'isolated' },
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
      providers: keyedOnly(['anthropic']),
      consentGate,
      startMcpClient,
    });
    expect(await refusalOf(resumed)).toContain('local MCP server');
    expect(consentGate).not.toHaveBeenCalled();
    expect(startMcpClient).not.toHaveBeenCalled();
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
