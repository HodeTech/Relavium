import { createClient, runMigrations, type DbClient } from '@relavium/db';
import type { DelegationSnapshot } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { InlineWorkflowSnapshot } from './inline-activity.js';
import {
  loadSessionActivity,
  recordInlineActivity,
  recordWorkerActivity,
} from './session-activity.js';

let client: DbClient;

beforeEach(() => {
  client = createClient();
  runMigrations(client.db);
  client.db.run(
    "INSERT INTO agent_sessions (id, agent_slug, context_json, created_at, updated_at) VALUES ('s1', 'chatter', '{}', 0, 0)",
  );
});

afterEach(() => client.sqlite.close());

const worker: DelegationSnapshot = {
  id: 'work-1',
  name: 'Reviewer',
  agentId: 'reviewer',
  source: 'ephemeral',
  status: 'completed',
  task: 'Review the diff',
  startedAt: 10,
  endedAt: 20,
  elapsedMs: 10,
  costMicrocents: 12,
  tokens: { input: 10, output: 4 },
  pendingMessages: 0,
  resultAvailable: true,
};

const run: InlineWorkflowSnapshot = {
  id: 'run-1',
  workflowId: 'inline-review',
  status: 'completed',
  startedAt: 30,
  endedAt: 40,
  elapsedMs: 10,
  costMicrocents: 42,
  tokens: { input: 10, output: 4 },
  summary: [{ nodeId: 'review', status: 'completed' }],
  outputs: { review: 'looks good' },
};

describe('the session activity journal', () => {
  it('preserves incomplete worker costs across resume', () => {
    const unpriced = { ...worker, costMicrocents: 0, costComplete: false };
    recordWorkerActivity(client.db, 's1', { worker: unpriced, result: 'done' });
    expect(loadSessionActivity(client.db, 's1').workers).toEqual([unpriced]);
  });

  it.each([false, true])('retains inline cost completeness (%s) across resume', (costComplete) => {
    recordInlineActivity(client.db, 's1', { ...run, costComplete, usageComplete: false });
    expect(loadSessionActivity(client.db, 's1').inline).toEqual([
      { ...run, costComplete, usageComplete: false },
    ]);
  });

  it('round-trips a settled worker and inline run for a resumed chat', () => {
    recordWorkerActivity(client.db, 's1', { worker, result: 'found three issues' });
    recordInlineActivity(client.db, 's1', run);
    const restored = loadSessionActivity(client.db, 's1');
    expect(restored.damaged).toBe(0);
    expect(restored.workers).toEqual([worker]);
    expect(restored.workerResults.get('work-1')).toBe('found three issues');
    expect(restored.inline).toEqual([run]);
    expect(restored.workerIds.has('work-1')).toBe(true);
    expect(restored.inlineIds.has('run-1')).toBe(true);
  });

  it('skips a damaged row instead of trusting it', () => {
    recordWorkerActivity(client.db, 's1', { worker, result: 'kept' });
    client.db.run(
      "INSERT INTO session_activity (id, session_id, kind, ref_id, status, payload_json, created_at, updated_at) VALUES ('bad', 's1', 'worker', 'work-bad', 'completed', 'not json', 0, 0)",
    );
    const restored = loadSessionActivity(client.db, 's1');
    expect(restored.damaged).toBe(1);
    expect(restored.workers.map((entry) => entry.id)).toEqual(['work-1']);
  });

  it('scrubs credentials from the result and inline output before storing them', () => {
    const secret = `sk-ant-api03-${'a'.repeat(40)}`;
    recordWorkerActivity(client.db, 's1', { worker, result: `found ${secret}` });
    recordInlineActivity(client.db, 's1', {
      ...run,
      outputs: { review: `use ${secret}` },
    });
    const restored = loadSessionActivity(client.db, 's1');
    expect(JSON.stringify(restored)).not.toContain(secret);
    expect(restored.workerResults.get('work-1')).toContain('[REDACTED]');
    expect(JSON.stringify(restored.inline[0]?.outputs)).toContain('[REDACTED]');
  });

  it('drops an oversized inline output with an explicit history note', () => {
    const huge: InlineWorkflowSnapshot = {
      ...run,
      outputs: { review: 'x'.repeat(80_000) },
    };
    recordInlineActivity(client.db, 's1', huge);
    const restored = loadSessionActivity(client.db, 's1');
    expect(restored.inline[0]?.outputs).toBeUndefined();
    expect(restored.inline[0]?.historyNote).toContain('too large');
  });
});
