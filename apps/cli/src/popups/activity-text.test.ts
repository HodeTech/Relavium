import type { DelegationSnapshot, DelegationTranscriptEntry } from '@relavium/shared';
import { describe, expect, it } from 'vitest';
import { formatWorkerCost } from '../render/notation.js';

import {
  ACTIVITY_TEXT_WIDTH,
  inlineWorkflowReportLines,
  workerChatLines,
  workerReportLines,
} from './activity-text.js';

const worker: DelegationSnapshot = {
  id: 'work-1',
  name: 'PR reviewer',
  agentId: 'reviewer',
  source: 'catalog',
  status: 'completed',
  task: 'Review the diff',
  startedAt: 1,
  endedAt: 2,
  elapsedMs: 1_000,
  costMicrocents: 12,
  costComplete: true,
  tokens: { input: 10, output: 4 },
  pendingMessages: 0,
  resultAvailable: true,
};

describe('activity text', () => {
  it('gives every chat entry its own block and flattens JSON into labelled rows', () => {
    const entries: DelegationTranscriptEntry[] = [
      { role: 'assistant', text: 'I will read the diff.\nThen I will report.' },
      {
        role: 'tool',
        toolId: 'read_file',
        text: '{"path":"a.ts","range":{"unit":"lines","start":1,"end":40}}',
      },
      {
        role: 'tool_result',
        toolId: 'read_file',
        ok: true,
        text: '{"content":"# Title\\n\\nbody"}',
      },
      { role: 'tool_result', toolId: 'read_file', ok: false, text: 'permission denied' },
      { role: 'question', text: 'Which branch?' },
      { role: 'answer', text: 'main' },
      { role: 'notice', text: 'The turn was stopped.' },
      { role: 'error', text: 'boom' },
    ];
    const lines = workerChatLines(entries);

    expect(lines.slice(0, 10)).toEqual([
      'Assistant',
      '  I will read the diff.',
      '  Then I will report.',
      '',
      '→ read_file',
      '  path: a.ts',
      '  range:',
      '    unit: lines',
      '    start: 1',
      '    end: 40',
    ]);
    expect(lines).toContain('← read_file ok');
    expect(lines).toContain('  # Title');
    expect(lines).toContain('  body');
    expect(lines).toContain('← read_file failed');
    expect(lines).toContain('  permission denied');
    expect(lines).toContain('Question');
    expect(lines).toContain('  Which branch?');
    expect(lines).toContain('Answer');
    expect(lines).toContain('  main');
    expect(lines).toContain('Notice');
    expect(lines).toContain('Error');
    expect(lines).toContain('  boom');
    // The raw escaped JSON is gone: a file body reads as text, an argument as fields.
    expect(lines.join('\n')).not.toContain('{"');
    expect(lines.join('\n')).not.toContain('\\n');
    expect(lines.every((line) => line.length <= ACTIVITY_TEXT_WIDTH)).toBe(true);
  });

  it('does not repeat a bare success or failure under the tool heading', () => {
    expect(
      workerChatLines([{ role: 'tool_result', toolId: 'read_file', ok: true, text: 'ok' }]),
    ).toEqual(['← read_file ok']);
    expect(
      workerChatLines([{ role: 'tool_result', toolId: 'read_file', ok: false, text: 'failed' }]),
    ).toEqual(['← read_file failed']);
  });

  it('distinguishes confirmed zero from missing prices, partial amounts and legacy snapshots', () => {
    const { costComplete, ...legacy } = worker;
    expect(formatWorkerCost({ ...legacy, costMicrocents: 0, costComplete }).full).toBe(
      'Est. $0.0000',
    );
    expect(formatWorkerCost({ ...legacy, costMicrocents: 0 }).full).toBe('Cost unverified');
    expect(
      formatWorkerCost({ ...legacy, costMicrocents: 100_000_000, costComplete: false }).full,
    ).toBe('Est. $1.0000 known · total unverified');
    const lines = workerReportLines(
      { ...worker, costMicrocents: 0, costComplete: false },
      'done',
      'completed',
    );
    expect(lines.join(' ')).toContain('Cost unverified');
    expect(lines.join(' ')).not.toContain('$0.0000');
    expect(lines.join(' ')).toContain('token totals unverified');
    const unpriced = { ...worker, costComplete: false, usageComplete: true, costMicrocents: 0 };
    const report = workerReportLines(unpriced, 'done', 'completed').join(' ');
    expect(report).toContain('10 in / 4 out · Cost unverified');
    expect(report).not.toContain('token totals unverified');
    expect(
      workerReportLines({ ...unpriced, status: 'running' }, '', 'running').join(' '),
    ).toContain('Usage pending');
  });

  it('does not infer token coverage from a completed and fully priced old journal entry', () => {
    const priced = { ...worker, tokens: { input: 30, output: 15 } };
    expect(workerReportLines(priced, '', 'completed').join(' ')).toContain(
      '30 in / 15 out known · token totals unverified',
    );
    const verified = { ...priced, usageComplete: true };
    expect(workerReportLines(verified, '', 'completed').join(' ')).not.toContain(
      'token totals unverified',
    );
  });

  it('does not infer a stopped worker’s token coverage from a historical price', () => {
    const stopped = { ...worker, status: 'stopped' as const, tokens: { input: 0, output: 0 } };
    expect(workerReportLines(stopped, '', 'stopped').join(' ')).toContain('Token usage unverified');
  });

  it('separates the worker result into identity fields and full text sections', () => {
    const live = { ...worker, usageComplete: true };
    const lines = workerReportLines(live, 'found three issues', 'completed');

    expect(lines[0]).toBe('PR reviewer');
    expect(lines[1]).toBe('completed · 1s · 10 in / 4 out · Est. $0.00000012');
    expect(lines).toContain('Agent  reviewer (catalog)');
    expect(lines).toContain('Worker work-1');
    expect(lines).toContain('Task');
    expect(lines).toContain('  Review the diff');
    expect(lines).toContain('Result');
    expect(lines).toContain('  found three issues');
    expect(lines.join('\n')).not.toContain('Worker:');
    expect(lines.join('\n')).not.toContain('Status:');
  });

  it('flattens an inline workflow definition and output into labelled sections', () => {
    const lines = inlineWorkflowReportLines({
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'completed',
      startedAt: 1,
      endedAt: 2,
      elapsedMs: 1_000,
      costMicrocents: 0,
      tokens: { input: 10, output: 4 },
      summary: [{ nodeId: 'start', status: 'completed' }],
      definition: {
        agents: [{ id: 'reviewer', provider: 'anthropic', model: 'claude-sonnet-4-6', tools: [] }],
        nodes: [{ id: 'start', type: 'input' }],
        edgeCount: 0,
      },
      outputs: { result: 'fresh output' },
      reason: 'a reason',
    });

    expect(lines[0]).toBe('inline-review');
    expect(lines[1]).toContain('completed · 1/1 nodes');
    expect(lines.join(' ')).toContain('Cost unverified');
    expect(lines.join(' ')).toContain('token totals unverified');
    expect(lines).toContain('Reason');
    expect(lines).toContain('  a reason');
    expect(lines).toContain('Definition');
    expect(lines).toContain('  Agents');
    expect(lines).toContain('    reviewer · anthropic/claude-sonnet-4-6 · no tools');
    expect(lines).toContain('  Edges  0');
    expect(lines).toContain('Nodes');
    expect(lines).toContain('  completed start');
    expect(lines).toContain('Outputs');
    expect(lines).toContain('  result: fresh output');
    expect(lines.join('\n')).not.toContain('{"');
    expect(lines.every((line) => line.length <= ACTIVITY_TEXT_WIDTH)).toBe(true);

    const huge = inlineWorkflowReportLines({
      id: 'run-1',
      workflowId: 'inline-review',
      status: 'completed',
      startedAt: 1,
      endedAt: 2,
      elapsedMs: 1_000,
      costMicrocents: 0,
      tokens: { input: 10, output: 4 },
      summary: [{ nodeId: 'start', status: 'completed' }],
      outputs: { result: 'x'.repeat(40_000) },
    });
    expect(huge.join('\n').length).toBeLessThan(25_000);
    expect(huge.at(-1)).toContain('…');
  });

  it('wraps a long task and result instead of cutting them at the frame edge', () => {
    const long = `${'word '.repeat(40)}end`;
    const lines = workerReportLines({ ...worker, task: long }, long, 'completed');
    expect(lines.join(' ')).toContain('end');
    expect(lines.every((line) => line.length <= ACTIVITY_TEXT_WIDTH)).toBe(true);
  });
});
