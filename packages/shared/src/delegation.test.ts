import { describe, expect, it } from 'vitest';

import {
  DELEGATION_RESULT_MAX_CHARS,
  DELEGATION_TASK_MAX_CHARS,
  DELEGABLE_READ_TOOLS,
  DelegatedTaskInputSchema,
  DelegatedTaskOutputSchema,
  DelegationControlSchema,
  DelegationGrantSchema,
  DELEGATION_MAX_DEPTH,
  DelegationLaunchSchema,
  DelegationResultSchema,
  DelegationSaveResultSchema,
  DelegationSnapshotSchema,
  EphemeralAgentSpecSchema,
  ModelInquirySchema,
  WorkerChoiceSchema,
  isDelegableReadTool,
} from './delegation.js';

const SNAPSHOT = {
  id: 'work-1',
  name: 'PR reviewer',
  agentId: 'reviewer',
  source: 'catalog',
  status: 'running',
  task: 'Review the diff',
  startedAt: 1_000,
  elapsedMs: 250,
  costMicrocents: 12,
  tokens: { input: 10, output: 4 },
  pendingMessages: 0,
  resultAvailable: false,
} as const;

describe('the standardized delegation I/O contract', () => {
  it('can reopen aggregate usage beyond a single call limit', () => {
    const snapshot = {
      ...SNAPSHOT,
      tokens: { input: 2 ** 53, output: 0 },
      costMicrocents: 2 ** 53,
    };
    expect(DelegationSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(DelegationSnapshotSchema.safeParse({ ...snapshot, costMicrocents: 0.25 }).success).toBe(
      false,
    );
  });

  it('accepts a bounded task with provenance-labelled context and literal files', () => {
    expect(
      DelegatedTaskInputSchema.parse({
        task: 'Review the diff',
        context: 'The change adds a parser',
        files: ['src/parser.ts'],
      }),
    ).toEqual({
      task: 'Review the diff',
      context: 'The change adds a parser',
      files: ['src/parser.ts'],
    });
  });

  it.each([
    '/tmp/a',
    '\\\\server\\share',
    'C:\\file',
    'C:relative',
    '../a',
    'src/../a',
    'src\\..\\a',
    '~/a',
  ])('refuses a non-workspace file reference on every platform: %s', (file) => {
    expect(DelegatedTaskInputSchema.safeParse({ task: 'x', files: [file] }).success).toBe(false);
    expect(
      EphemeralAgentSpecSchema.safeParse({ name: 'worker', task: 'x', files: [file] }).success,
    ).toBe(false);
    expect(
      DelegatedTaskOutputSchema.safeParse({ status: 'completed', artifacts: [file] }).success,
    ).toBe(false);
  });
  it('refuses an empty task, an unknown field and an oversized task', () => {
    expect(DelegatedTaskInputSchema.safeParse({ task: '' }).success).toBe(false);
    expect(DelegatedTaskInputSchema.safeParse({ task: 'x', surprise: 'not allowed' }).success).toBe(
      false,
    );
    expect(
      DelegatedTaskInputSchema.safeParse({ task: 'x'.repeat(DELEGATION_TASK_MAX_CHARS + 1) })
        .success,
    ).toBe(false);
  });

  it('accepts the three dispositions and refuses an uncatalogued status', () => {
    expect(DelegatedTaskOutputSchema.parse({ status: 'completed', result: 'ok' }).status).toBe(
      'completed',
    );
    expect(DelegatedTaskOutputSchema.safeParse({ status: 'running', result: 'no' }).success).toBe(
      false,
    );
    expect(
      DelegatedTaskOutputSchema.safeParse({
        status: 'completed',
        result: 'x'.repeat(DELEGATION_RESULT_MAX_CHARS + 1),
      }).success,
    ).toBe(false);
  });
});

describe('model discovery and selection', () => {
  it('refuses conflicting grant receipts and excessive combined depth', () => {
    const grant = {
      selection: 'inherited',
      depth: 1,
      remainingDepth: DELEGATION_MAX_DEPTH - 1,
      relay: false,
      granted: ['read_file'],
      omitted: [{ tool: 'edit_file', reason: 'excluded' }],
      unknown: 0,
    };
    expect(DelegationGrantSchema.parse(grant)).toEqual(grant);
    for (const patch of [
      { depth: 2 },
      { granted: ['edit_file'] },
      { granted: ['read_file', 'read_file'] },
      { omitted: [...grant.omitted, ...grant.omitted] },
    ])
      expect(DelegationGrantSchema.safeParse({ ...grant, ...patch }).success).toBe(false);
  });
  it('accepts bounded requirements and refuses missing or untrusted routing fields', () => {
    const inquiry = {
      purpose: 'worker',
      tools: true,
      inputTokens: 500,
      review: true,
      query: 'local',
      effort: 'high',
    };
    for (const purpose of ['worker', 'workflow', 'authoring', 'synthesis']) {
      const input = { ...inquiry, purpose };
      expect(ModelInquirySchema.parse(input)).toEqual(input);
    }
    for (const patch of [
      { tools: undefined },
      { purpose: 'root' },
      { inputTokens: 0 },
      { inputTokens: 1.5 },
      { query: ' ' },
      { query: 'x'.repeat(161) },
      { account: 'other' },
      { effort: 'unknown' },
    ])
      expect(ModelInquirySchema.safeParse({ ...inquiry, ...patch }).success).toBe(false);
  });
  it('only admits inheritance or an opaque choice and a recognized effort', () => {
    const key = 'choice-' + '09af'.repeat(8);
    for (const choice of [{ key: 'inherit' }, { key, effort: 'high' }])
      expect(WorkerChoiceSchema.parse(choice)).toEqual(choice);
    for (const choice of [
      { key: 'model' },
      { key: key.slice(0, -1) },
      { key: key + 'f' },
      { key: key.toUpperCase() },
      { key, account: 'other' },
      { key, effort: 'unknown' },
    ])
      expect(WorkerChoiceSchema.safeParse(choice).success).toBe(false);
  });
});

describe('delegation control and receipts', () => {
  it('requires a revision only for report and allows deliverable only on send', () => {
    const report = { action: 'report', id: 'w1', reportRevision: 1 };
    const send = { action: 'send', id: 'w1', message: 'check', assignmentRevision: 2 };
    expect(DelegationControlSchema.parse(report)).toEqual(report);
    for (const deliverable of ['additional', 'replacement'])
      expect(DelegationControlSchema.parse({ ...send, deliverable })).toEqual({
        ...send,
        deliverable,
      });
    for (const input of [
      { ...report, message: 'check' },
      { ...report, deliverable: 'additional' },
      { ...send, reportRevision: 2 },
      { ...send, deliverable: 'edit' },
      { action: 'stop', id: 'w1', deliverable: 'replacement' },
    ])
      expect(DelegationControlSchema.safeParse(input).success).toBe(false);
    for (const reportRevision of [undefined, 0, 1.5, Number.MAX_SAFE_INTEGER + 1])
      expect(DelegationControlSchema.safeParse({ ...report, reportRevision }).success).toBe(false);
  });
  it('binds an answer to a live question and keeps its character limit separate from send', () => {
    const answer = { action: 'answer', id: 'w1', message: '🟢'.repeat(500) };
    expect(DelegationControlSchema.safeParse(answer).success).toBe(false);
    const valid = { ...answer, questionRevision: 1 };
    expect(DelegationControlSchema.parse(valid)).toEqual(valid);
    for (const message of ['🟢'.repeat(501), ' ', 'a\nb', '\u001b', '\ud800']) {
      expect(DelegationControlSchema.safeParse({ ...valid, message }).success).toBe(false);
    }
    expect(DelegationControlSchema.safeParse({ ...valid, action: 'send' }).success).toBe(false);
    expect(
      DelegationControlSchema.safeParse({ action: 'send', id: 'w1', message: 'a'.repeat(8000) })
        .success,
    ).toBe(true);
  });
  it('requires a message for send and refuses one for stop', () => {
    expect(
      DelegationControlSchema.safeParse({ action: 'send', id: 'w1', message: 'also check x' })
        .success,
    ).toBe(true);
    expect(DelegationControlSchema.safeParse({ action: 'send', id: 'w1' }).success).toBe(false);
    expect(
      DelegationControlSchema.safeParse({ action: 'stop', id: 'w1', message: 'x' }).success,
    ).toBe(false);
  });

  it('models a launch as accepted or refused, never as a thrown tool failure', () => {
    expect(
      DelegationLaunchSchema.parse({
        status: 'accepted',
        worker: {
          id: 'work-1',
          name: 'PR reviewer',
          agentId: 'reviewer',
          source: 'catalog',
          status: 'starting',
          task: 'Review the diff',
          startedAt: 1,
        },
        note: 'read-only',
      }).status,
    ).toBe('accepted');
    expect(DelegationLaunchSchema.parse({ status: 'refused', reason: 'no catalog agent' })).toEqual(
      { status: 'refused', reason: 'no catalog agent' },
    );
  });

  it('reads a snapshot and a result, and refuses a malformed status', () => {
    expect(DelegationSnapshotSchema.parse(SNAPSHOT).status).toBe('running');
    expect(DelegationSnapshotSchema.safeParse({ ...SNAPSHOT, status: 'unknown' }).success).toBe(
      false,
    );
    expect(
      DelegationResultSchema.parse({ status: 'ok', worker: SNAPSHOT, result: 'done' }).status,
    ).toBe('ok');
  });

  it('models a save as a path or a refusal', () => {
    expect(
      DelegationSaveResultSchema.parse({
        status: 'saved',
        destination: 'project',
        path: '.relavium/agents/pr-reviewer.agent.yaml',
      }).status,
    ).toBe('saved');
    expect(DelegationSaveResultSchema.parse({ status: 'refused', reason: 'exists' }).status).toBe(
      'refused',
    );
  });
});

describe('the read-only delegation floor', () => {
  it('admits only the catalog reads and never a write, command or egress tool', () => {
    expect(DELEGABLE_READ_TOOLS).toContain('read_file');
    expect(DELEGABLE_READ_TOOLS).toContain('git_inspect');
    expect(isDelegableReadTool('search_files')).toBe(true);
    for (const forbidden of [
      'write_file',
      'edit_file',
      'run_command',
      'web_search',
      'http_request',
      'mcp_call',
      'invoke_agent',
      'delegate_task',
      'ask_user',
    ])
      expect(isDelegableReadTool(forbidden)).toBe(false);
  });
});

describe('an ephemeral specialist spec', () => {
  it('requires a single explicit read tool only for a single-read assignment', () => {
    const spec = { name: 'Reader', task: 'Report the title.', single_read: true };
    for (const tools of [
      undefined,
      [],
      ['shell'],
      ['read_file', 'read_file'],
      ['read_file', 'list_directory'],
    ]) {
      expect(EphemeralAgentSpecSchema.safeParse({ ...spec, tools }).success).toBe(false);
    }
    for (const tool of DELEGABLE_READ_TOOLS) {
      expect(EphemeralAgentSpecSchema.safeParse({ ...spec, tools: [tool] }).success).toBe(true);
    }
    expect(EphemeralAgentSpecSchema.safeParse({ ...spec, single_read: false }).success).toBe(true);
  });
  it('accepts a named task with an optional role and requested tools', () => {
    const parsed = EphemeralAgentSpecSchema.parse({
      name: 'Risk reviewer',
      role: 'Focus on data-loss risks',
      task: 'Review the migration',
      tools: ['read_file'],
    });
    expect(parsed.name).toBe('Risk reviewer');
    expect(parsed.tools).toEqual(['read_file']);
  });

  it('refuses an empty name or task and an over-long role', () => {
    expect(EphemeralAgentSpecSchema.safeParse({ name: '', task: 'x' }).success).toBe(false);
    expect(EphemeralAgentSpecSchema.safeParse({ name: 'w', task: '' }).success).toBe(false);
    expect(
      EphemeralAgentSpecSchema.safeParse({
        name: 'w',
        task: 'x',
        role: 'r'.repeat(4_001),
      }).success,
    ).toBe(false);
  });
});
