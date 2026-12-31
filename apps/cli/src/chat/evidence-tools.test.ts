import {
  BUILTIN_TOOLS,
  createToolRegistry,
  ToolDeniedByUserError,
  unwiredEffectJournal,
  type ToolDispatchContext,
} from '@relavium/core';
import { expect, it, vi } from 'vitest';
import { createDelegationPort } from '../delegation/port.js';
import { TEST_COMMAND_PROJECT } from './command-project.test-support.js';
import {
  ApprovalCache,
  buildTurnPolicy,
  governedToolIds,
  type ApprovalPrompt,
} from './chat-mode.js';
import { EvidenceTools } from './evidence-tools.js';
import { LiveEvidence } from './live-evidence.js';

const evidence = () =>
  new LiveEvidence(
    { model: 'main', provider: 'test' },
    () => true,
    () => undefined,
  );
const governed = governedToolIds(BUILTIN_TOOLS);
const command = ['git', 'status'];
const action = (name: string, args: unknown = {}) => ({
  type: 'tool_call' as const,
  id: 'tool-id',
  name,
  args,
});

function setup() {
  const liveEvidence = evidence();
  const port = createDelegationPort();
  const tools = new EvidenceTools(governed, port.delegates, 'home');
  const ctx: ToolDispatchContext = {
    nodeId: 'parent',
    grantedToolIds: new Set(BUILTIN_TOOLS.map((def) => def.id)),
    config: {},
    toolPolicy: {},
    fsScope: 'sandboxed',
    gateApproved: false,
    effects: unwiredEffectJournal(),
    effectSlot: 0,
    askUserTurn: { skipped: false },
    ...port.delegates,
  };
  return { liveEvidence, tools, ctx, port };
}

it('intersects reviewed chat plans without granting delegation or reviving a local receipt', () => {
  const live = evidence();
  let valid = true;
  const bound = () => live.boundRequest('turn', 'main', 'test', { model: 'fallback' });
  live.grants.restrictToChat(() => valid);
  live.grants.restrictToChat(() => true);
  expect(bound()).toBeUndefined();
  expect(live.grants.mayPlan(undefined, 'other')).toBe(false);
  expect(live.grants.allows(live.grants.base, 'delegate')).toBe(false);
  valid = false;
  expect(bound()).toBe(false);
  expect(live.boundRequest('summary', 'main', 'test')).toBe(false);
  valid = true;
  live.grants.restrictToChat();
  live.grants.restrictToChat(() => true);
  expect(bound()).toBe(false);
  expect(live.boundRequest('turn', 'main', 'test')).toBe(true);
});

it('retains the host explanation when a mandate changes at dispatch', () => {
  const { tools, liveEvidence, ctx } = setup();
  const finish = liveEvidence.work.begin('user');
  liveEvidence.work.explain();
  try {
    tools.context(action('write_file'), ctx, liveEvidence);
    throw new Error('Expected the host to refuse before dispatch');
  } catch (error) {
    expect(error).toMatchObject({
      denialClass: 'mode',
      explanation: 'Explain the example in text without using tools.',
    });
  } finally {
    finish();
  }
});

it.each(['plan', 'ask', 'accept-edits', 'auto'] as const)(
  '%s rechecks each possible disclosure after policy capture, preserving ordinary permissions',
  async (mode) => {
    const { liveEvidence, tools, ctx } = setup();
    const cache = new ApprovalCache();
    cache.rememberAlways('write_file');
    cache.rememberAlwaysCommand(command);
    const prompt = vi.fn<ApprovalPrompt>(() =>
      Promise.resolve({ outcome: 'approve', scope: 'always' }),
    );
    const policy = buildTurnPolicy(mode, {
      cache,
      governed,
      prompt,
      liveEvidence,
      commandSessionGrants: true,
      autoAccepted: () => true,
      commandProject: TEST_COMMAND_PROJECT,
      commandPaths: undefined,
      reviewer: undefined,
      instructionFloor: undefined,
      decisionLog: undefined,
    });
    const confirm = policy.confirm;
    if (!confirm) throw new Error('missing policy');
    const write = {
      toolId: 'write_file',
      action: 'fs_write',
      preview: { path: 'report.md' },
    } as const;
    liveEvidence.protectLaunch();
    expect((await confirm(write)).outcome).toBe(mode === 'plan' ? 'reject' : 'approve');
    expect(prompt).not.toHaveBeenCalled();
    liveEvidence.protect();
    const bound = { ...ctx, approval: { confirm } };
    expect(tools.context(action('write_file'), bound, liveEvidence)).toBe(bound);
    expect(() => tools.context(action('write_file'), ctx, liveEvidence)).toThrow(
      ToolDeniedByUserError,
    );
    const another = evidence();
    another.protect();
    expect(() => tools.context(action('write_file'), bound, another)).toThrow(
      ToolDeniedByUserError,
    );
    for (const request of [
      write,
      write,
      {
        toolId: 'run_command',
        action: 'process',
        argv: command,
        preview: { command: command.join(' ') },
      },
      { toolId: 'notify', action: 'os', preview: {} },
      { toolId: 'mcp_call', action: 'egress', preview: { host: 'service' } },
    ] as const) {
      const result = await confirm(request);
      expect(result.outcome).toBe(mode === 'plan' ? 'reject' : 'approve');
      if (result.outcome === 'approve') expect(result.onDispatchSucceeded).toBeUndefined();
    }
    expect(prompt).toHaveBeenCalledTimes(mode === 'plan' ? 0 : 5);
    expect(prompt.mock.calls.every(([, cacheable]) => !cacheable)).toBe(true);
    expect(cache.isAlways('mcp_call')).toBe(false);
    expect(cache.isAlways('write_file')).toBe(true);
    expect(cache.isAlwaysCommand(command)).toBe(true);
    liveEvidence.select(undefined);
    prompt.mockClear();
    expect((await confirm(write)).outcome).toBe(mode === 'plan' ? 'reject' : 'approve');
    expect(prompt).not.toHaveBeenCalled();
  },
);

it('keeps reads and stops available, and refuses unreviewed tools before any delegate', () => {
  const { liveEvidence, tools, ctx } = setup();
  const calls = [
    action('invoke_agent', { nodeId: 'other', input: 'data' }),
    action('delegate_task', { name: 'another', task: 'data' }),
    action('delegation_control', { id: 'one', action: 'send', message: 'data' }),
    action('propose_note', { scope: 'project', summary: 'data', quote: 'previous user quote' }),
    action('run_workflow', { workflow: 'saved' }),
    action('run_workflow', { yaml: 'data' }),
    action('text_perspectives'),
  ];
  liveEvidence.protectLaunch();
  expect(liveEvidence.inert('work-12345678-0000-0000-0000-000000000000')).toBe('[worker]');
  for (const call of calls) expect(tools.context(call, ctx, liveEvidence)).toBe(ctx);
  liveEvidence.protect();
  for (const call of calls)
    expect(() => tools.context(call, ctx, liveEvidence)).toThrow(ToolDeniedByUserError);
  for (const call of [
    action('read_file'),
    action('recall_note'),
    action('delegation_status'),
    action('list_workflows'),
    action('delegation_control', { id: 'one', action: 'stop' }),
  ])
    expect(tools.context(call, ctx, liveEvidence)).toBe(ctx);
});

it('requires a live worker answer before any question or report has reached the parent', () => {
  const { liveEvidence, tools, ctx } = setup();
  const answer = action('delegation_control', {
    id: 'one',
    action: 'answer',
    message: 'Left',
    questionRevision: 1,
  });
  liveEvidence.protectLaunch();
  expect(() => tools.context(answer, ctx, liveEvidence)).toThrow(ToolDeniedByUserError);
});

it('keeps worker questions out of Notes and binds the exact answer to its owner, revision and turn', async () => {
  const { liveEvidence, tools, ctx, port } = setup();
  liveEvidence.protect();
  let current = true;
  const owner = vi.fn(() => ({ id: 'one', revision: 2, current: () => current }));
  const guard = new EvidenceTools(governed, { ...port.delegates, questionOwner: owner }, 'home');
  const noteAnswer = vi.fn();
  const ask = action('ask_user', {
    questions: [
      {
        header: 'Pick',
        question: 'Which?',
        options: [
          { label: 'Left', description: 'To the left' },
          { label: 'Right', description: 'To the right' },
        ],
      },
    ],
  });
  const registry = createToolRegistry({ tools: BUILTIN_TOOLS, host: {} });
  const response = await registry.dispatch(
    ask,
    guard.context(
      ask,
      {
        ...ctx,
        noteAnswer,
        askUser: () =>
          Promise.resolve({ kind: 'answered', answers: [{ selected: [], other: 'person' }] }),
      },
      liveEvidence,
    ),
  );
  expect(response.events.result.success).toBe(true);
  expect(owner).toHaveBeenCalledOnce();
  expect(noteAnswer).not.toHaveBeenCalled();
  const answer = { id: 'one', action: 'answer', message: 'person', questionRevision: 2 };
  const valid = action('delegation_control', answer);
  expect(guard.context(valid, ctx, liveEvidence)).not.toBe(ctx);
  for (const mutation of [
    { id: 'two' },
    { message: 'other' },
    { questionRevision: 1 },
    { action: 'send', questionRevision: undefined },
  ])
    expect(() =>
      guard.context(action('delegation_control', { ...answer, ...mutation }), ctx, liveEvidence),
    ).toThrow(ToolDeniedByUserError);
  expect(() =>
    guard.context(valid, { ...ctx, askUserTurn: { skipped: false } }, liveEvidence),
  ).toThrow(ToolDeniedByUserError);
  expect(() => tools.context(valid, ctx, liveEvidence)).toThrow(ToolDeniedByUserError);
  current = false;
  expect(() => guard.context(valid, ctx, liveEvidence)).toThrow(ToolDeniedByUserError);
});

it.each(['live', 'aborted', 'replaced', 'rebound'] as const)(
  'relays a skip only to the exact current worker (%s)',
  async (state) => {
    const { liveEvidence, tools, ctx, port } = setup();
    liveEvidence.protect();
    const abort = new AbortController();
    let current = true;
    const skip = vi.fn();
    const owner = { id: 'one', revision: 1, current: () => current, skip };
    port.bind({
      delegates: { ...port.delegates, questionOwner: () => owner },
      list: () => [],
      result: () => ({ status: 'refused', reason: 'not available' }),
      transcript: () => [],
      resultWasRead: () => false,
      stop: () => false,
      close: () => Promise.resolve(),
    });
    const ask = tools.context(
      action('ask_user'),
      {
        ...ctx,
        askUser: () => {
          if (state === 'aborted') abort.abort();
          if (state === 'replaced') current = false;
          if (state === 'rebound') port.bind(undefined);
          return Promise.resolve({ kind: 'skipped' });
        },
      },
      liveEvidence,
    ).askUser;
    expect(ask).toBeDefined();
    await ask?.(
      {
        questions: [
          {
            header: 'Direction',
            question: 'Which way?',
            multiSelect: false,
            options: [
              { label: 'Left', description: 'Try left.' },
              { label: 'Right', description: 'Try right.' },
            ],
          },
        ],
      },
      abort.signal,
    );
    expect(skip).toHaveBeenCalledTimes(state === 'live' ? 1 : 0);
  },
);

it('retires quoted worker handles in answers and summaries even across terminal controls', () => {
  const live = evidence();
  const id = 'work-12345678-0000-4000-8000-000000000000';
  const quote = '_' + id + '_ ' + id + '-report \u001b[0m' + id + ' work-queue';
  expect(live.inert(quote)).toBe('_[worker]_ [worker]-report [worker] work-queue');
  expect(live.inert(id.replace('1234', '12\u001b[0m34'))).toBe('[worker]');
});

it('keeps an automatic turn from directing the same child but permits the next admitted assignment', () => {
  const { tools, liveEvidence: live, ctx } = setup();
  live.protect([{ id: 'child', revision: 1, source: 'worker-result' }]);
  const send = (id: string) =>
    tools.context(
      action('delegation_control', { action: 'send', id, message: 'Check the fix' }),
      ctx,
      live,
    );
  const done = live.work.begin('automatic');
  expect(() => send('child')).toThrow();
  done();
  const finish = live.work.begin('assignment');
  expect(send('child')).toBe(ctx);
  expect(() => send('other')).toThrow();
  finish();
});
it.each(['unchanged', 'rise', 'stale', 'missing'])(
  'rechecks a payment assignment after the %s change without lending the stock report',
  (change) => {
    const { tools, liveEvidence: live, ctx } = setup();
    const finish = live.work.begin('user');
    const launch = vi.fn();
    const proposal = action('delegate_task', { name: 'payment', task: 'Review ' + change });
    const key = 'inherit';
    let approved = false;
    live.grants.bind(
      (entry, purpose, target) =>
        purpose === 'turn' ||
        (approved &&
          entry.source === 'model-discovery' &&
          purpose === 'delegate' &&
          target === key),
    );
    live.protect([{ id: 'reader', revision: 1, source: 'model-discovery' }]);
    const attempt = () => {
      tools.context(proposal, ctx, live);
      launch();
    };
    try {
      expect(attempt).toThrow(ToolDeniedByUserError);
      expect(launch).not.toHaveBeenCalled();
      approved = true;
      attempt();
      approved = false;
      expect(attempt).toThrow(ToolDeniedByUserError);
      approved = true;
      live.protect([{ id: 'stock', revision: 1, source: 'worker-result' }]);
      expect(attempt).toThrow(ToolDeniedByUserError);
      expect(launch).toHaveBeenCalledOnce();
      expect(tools.context(action('delegation_status'), ctx, live)).toBe(ctx);
    } finally {
      finish();
    }
  },
);

it('does not widen a network result into a worker grant or a mixed report into a choice', () => {
  const { tools, liveEvidence: live, ctx } = setup();
  const finish = live.work.begin('user');
  const key = 'choice-' + 'a'.repeat(32);
  const send = () =>
    tools.context(
      action('delegate_task', { name: 'review', task: 'check', choice: { key } }),
      ctx,
      live,
    );
  let current = true;
  live.grants.bind(
    (entry, purpose, target) =>
      entry.source === 'model-discovery' && current && (purpose !== 'delegate' || target === key),
  );
  live.protect([{ id: key, revision: 1, source: 'model-discovery' }]);
  const metadata = live.current();
  if (!metadata) throw new Error('Missing scope');
  expect(send()).toBe(ctx);
  const denial = () => {
    try {
      send();
      return undefined;
    } catch (error) {
      return error instanceof ToolDeniedByUserError ? error.denialClass : undefined;
    }
  };
  current = false;
  expect(denial()).toBe('stale_transfer');
  expect(live.allows(metadata, 'turn', 'main', 'test')).toBe(false);
  current = true;
  const follow = () =>
    tools.context(
      action('delegation_control', { id: 'child', action: 'send', message: 'Review' }),
      ctx,
      live,
    );
  expect(follow()).toBe(ctx);
  live.grants.restrictToChat();
  expect(live.current()).toEqual(metadata);
  expect(denial()).toBe('transfer');
  expect(live.restricted()).toBe(true);
  expect(() => follow()).toThrow(ToolDeniedByUserError);
  expect(() => send()).toThrow();
  expect(live.inert('echo choice-' + 'a'.repeat(10) + '\u001b[0m' + 'a'.repeat(22))).toBe(
    'echo [model choice]',
  );
  finish();
});

it('retires adaptive references in protected answers and summaries while preserving typed instructions', async () => {
  const { durableReply, stageInstruction } = await import('./persisted-origin.js');
  const { liveEvidence: live } = setup();
  const id = 'adaptive-' + 'a'.repeat(32);
  live.protect([{ source: 'workflow-report', id, revision: 1 }]);
  const scope = live.current();
  expect(scope).toBeDefined();
  for (const purpose of ['answer', 'summary'] as const)
    expect(durableReply('Report ' + id, purpose, live, scope)).toMatchObject({
      type: 'session_derivative',
      purpose,
      body: 'Report [project review]',
    });
  expect(stageInstruction(id, live, undefined)).toEqual({ type: 'text', text: id });
});
