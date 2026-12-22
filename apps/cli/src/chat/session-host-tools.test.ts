import { fileURLToPath } from 'node:url';
import { createDelegationPort } from '../delegation/port.js';
import { noInstructions } from '../instructions/options.js';
import type { StdioNativeLifetime } from '@relavium/mcp';
import type { NativeProcessController } from '../process/native-process-owner.js';
import { resolveStdioSpawn } from '../engine/mcp-consent.js';
import { createCliInvocation } from '../process/invocation.js';
import { invocationFixture } from '../process/invocation.test-support.js';
import { SessionWorkOwner } from './session-work-owner.js';
import { nativeProcessesForInvocation } from '../process/native-process-owner.js';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { McpAbortedError, raceDeadline, startMcpClient as realStartMcpClient } from '@relavium/mcp';
import type { AbortSignalLike, AgentSessionRecord } from '@relavium/shared';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { loadChatConfig } from '../config/load.js';
import { createStartingModeRuntime } from './starting-mode.js';
import { createChatModeControl } from '../commands/chat.js';
import { createChatStore } from '../render/tui/chat-store.js';
import { wrapTranscript } from '../render/tui/chat-projection.js';
import { INLINE_TRANSCRIPT_BOUND } from '../render/tui/session-view-model.js';
import { applyChatMode, makeChatModeEnv } from './chat-mode-host.js';
import { ApprovalCache } from './chat-mode.js';
import * as nativeMetadata from '../engine/tool-host/fs-native-metadata.js';
import { buildDefaultChatAgent } from './default-agent.js';
import {
  buildChatSession as buildFreshSession,
  buildResumedChatSession as buildRestoredSession,
} from './session-host.js';
import { scriptedResolver, textTurn } from './test-support.js';
import { errorRecoveryHint } from '../render/tui/chat-projection.js';
import { createInMemoryEffectJournal } from '@relavium/core';
import { acceptanceStub } from './auto-acceptance.test-support.js';
import {
  buildChatSession,
  callWithArgs,
  capturingResolver,
  EMPTY_CHAT,
  deterministicIds,
  build,
} from './session-host.test-support.js';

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
    'fallback-approved',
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
      const approved = action === 'fallback-approved';
      const offline = [
        {
          type: 'error',
          error: {
            kind: 'transport',
            retryable: true,
            provider: 'anthropic',
            message: 'synthetic',
          },
        },
      ] as const;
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
          ...(approved ? [[...offline], [...offline]] : []),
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
        agentRef: writeAgent(['http_request'], drift || approved || action === 'sent'),
        ...(approved || drift || action === 'sent'
          ? { delegation: createDelegationPort().delegates }
          : {}),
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
        if (approved || drift) expect(local).toContain('claude-haiku-4-5');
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
            approved ||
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
        if (action === 'approve' || action === 'profile' || modelFailure || approved) {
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
        if (approved) {
          expect(requests.map((r) => r.model)).toEqual([
            'claude-sonnet-4-6',
            'claude-sonnet-4-6',
            'claude-sonnet-4-6',
            'claude-haiku-4-5',
          ]);
          expect(ended?.error).toBeUndefined();
          expect(built.liveEvidence?.networkResult()).toBe(true);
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
