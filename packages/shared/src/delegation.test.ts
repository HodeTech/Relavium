import { describe, expect, it } from 'vitest';

import {
  DELEGATION_RESULT_MAX_CHARS,
  DELEGATION_TASK_MAX_CHARS,
  DELEGABLE_READ_TOOLS,
  DelegatedTaskInputSchema,
  DelegatedTaskOutputSchema,
  DelegationControlSchema,
  DelegationLaunchSchema,
  DelegationResultSchema,
  DelegationSaveResultSchema,
  DelegationSnapshotSchema,
  EphemeralAgentSpecSchema,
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

describe('delegation control and receipts', () => {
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
