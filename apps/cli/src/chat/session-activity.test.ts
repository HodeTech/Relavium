import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recordingCase, verifyRecording } from '../diagnostics/recording.test-support.js';
import {
  createClient,
  createSessionStore,
  createActivityHistoryStore,
  listSessionActivity,
  runMigrations,
  SESSION_ACTIVITY_LIMIT,
  type DbClient,
} from '@relavium/db';
import { DelegationSnapshotSchema, type DelegationSnapshot } from '@relavium/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ActivityWorker } from '../delegation/worker-activity.js';
import { activityWithHistory } from '../home/activity-history.js';

import type { InlineWorkflowSnapshot } from './inline-activity.js';
import {
  activityHistoryLabel,
  consistentHistoryWorkers,
  createActivityJournal,
  loadSessionActivity,
  loadSessionActivitySafe,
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
  it('retries a contended outer settlement before reading or claiming an Activity row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'relavium-journal-'));
    const path = join(dir, 'history.db');
    const writer = createClient(path);
    const other = createClient(path);
    try {
      runMigrations(writer.db);
      writer.db.run(
        "INSERT INTO agent_sessions (id, agent_slug, context_json, created_at, updated_at) VALUES ('s1', 'chatter', '{}', 0, 0)",
      );
      writer.sqlite.pragma('busy_timeout = 0');
      other.sqlite.exec('BEGIN IMMEDIATE');
      const begin = writer.db.transaction.bind(writer.db);
      let contended = false;
      vi.spyOn(writer.db, 'transaction').mockImplementation((body, opts) => {
        try {
          return begin(body, opts);
        } catch (cause) {
          if (other.sqlite.inTransaction) {
            contended = true;
            other.sqlite.exec('COMMIT');
          }
          throw cause;
        }
      });
      const warn = vi.fn();
      createActivityJournal(writer.db, 's1', warn).inline(run);
      expect(contended).toBe(true);
      expect(warn).not.toHaveBeenCalled();
      expect(loadSessionActivity(other.db, 's1').inline).toEqual([run]);
    } finally {
      writer.sqlite.close();
      other.sqlite.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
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
    const members = listSessionActivity(client.db, 's1');
    expect(members.map(activityHistoryLabel).sort()).toEqual(['inline-review', 'reviewer']);
    for (const member of members) {
      expect(activityHistoryLabel({ ...member, refId: 'wrong' })).toBeUndefined();
      expect(activityHistoryLabel({ ...member, status: 'running' })).toBeUndefined();
      expect(activityHistoryLabel({ ...member, payloadJson: '{' })).toBeUndefined();
    }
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

  it('keeps distinct outputs even when two keys have the same redacted label', () => {
    const secret = 'sk-ant-api03-' + 'a'.repeat(40);
    recordInlineActivity(client.db, 's1', {
      ...run,
      outputs: { review: { '[REDACTED]': 1, '[REDACTED] (2)': 2, [secret]: 3 } },
    });
    expect(loadSessionActivity(client.db, 's1').inline[0]?.outputs).toEqual({
      review: { '[REDACTED]': 1, '[REDACTED] (2)': 2, '[REDACTED] (3)': 3 },
    });
    expect(listSessionActivity(client.db, 's1')[0]?.payloadJson).not.toContain(secret);
  });

  it.each(['definition', 'details', 'statuses'] as const)(
    'retains usage and the initiating failure when reducing an oversized record at the %s stage',
    (stage) => {
      const failure = {
        nodeId: 'failed',
        status: 'failed',
        failure: 'initiating',
        attemptNumber: 3,
      } as const;
      const node = {
        nodeId: 'waiting',
        status: 'not-started',
        waitingFor: ['x'.repeat(65_000)],
      } as const;
      const summary =
        stage === 'definition'
          ? [failure]
          : [failure, stage === 'details' ? node : { ...node, nodeId: 'y'.repeat(65_000) }];
      const definition = {
        agents: [],
        nodes: [{ id: 'n'.repeat(65_000), type: 'input' }],
        edgeCount: 0,
      };
      recordInlineActivity(client.db, 's1', { ...run, status: 'failed', definition, summary });
      const restored = loadSessionActivity(client.db, 's1').inline[0];
      expect(restored).toMatchObject({
        status: 'failed',
        costMicrocents: run.costMicrocents,
        tokens: run.tokens,
        outputs: run.outputs,
      });
      expect(restored?.definition).toBeUndefined();
      expect(restored?.summary).toEqual(
        stage === 'details' ? [failure, { nodeId: 'waiting', status: 'not-started' }] : [failure],
      );
      const note = {
        definition: 'Workflow definition omitted',
        details: 'some node details omitted',
        statuses: 'Showing 1 of 2 nodes',
      };
      expect(restored?.historyNote).toContain(note[stage]);
      expect(listSessionActivity(client.db, 's1')[0]?.payloadJson.length).toBeLessThanOrEqual(
        64_000,
      );
    },
  );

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

it('does not treat a read fault as an empty session', () => {
  expect(loadSessionActivitySafe(client.db, 's1').health).toBe('empty');
  client.db.run('DROP TABLE session_activity');
  expect(loadSessionActivitySafe(client.db, 's1')).toMatchObject({
    health: 'unavailable',
    note: 'Activity history unavailable.',
  });
});

it.each(['running', 'idle', 'starting', 'failed'])(
  'rejects an inconsistent status %s',
  (status) => {
    recordWorkerActivity(client.db, 's1', { worker, result: 'kept' });
    client.sqlite.prepare('UPDATE session_activity SET status = ?').run(status);
    expect(loadSessionActivity(client.db, 's1')).toMatchObject({
      workers: [],
      damaged: 1,
      health: 'damaged',
    });
  },
);

function settlement(revision = 1, parentId?: string) {
  const activity: ActivityWorker = {
    ...worker,
    revision,
    rootId: parentId ?? worker.id,
    ...(parentId ? { parentId } : {}),
    depth: parentId ? 2 : 1,
    provider: 'anthropic',
    model: 'launch',
    effort: 'off',
    usageComplete: false,
    turns: 2,
    turnModels: [undefined, 'observed'],
    calls: 1,
    successes: 1,
    errors: 0,
    descendants: { current: 0, running: 0, waiting: 0, finished: 0, failed: 0, idle: 0 },
  };
  return { worker, activity, result: 'report ' + String(revision), truncated: true };
}

const load = () => loadSessionActivity(client.db, 's1');
const evidence = () => load().workerEvidence?.get(worker.id);
const update = {
  id: worker.id,
  revision: 1,
  state: 'sent',
  clipped: true,
  response: 'finished',
  frame: 'missing',
} as const;

it('recovers a full descendant projection with missing parent and separate delivery facts', () => {
  const notify = vi.fn();
  const journal = createActivityJournal(client.db, 's1', notify);
  const value = settlement(1, 'parent');
  journal.worker(value);
  journal.delivery(update);
  expect(evidence()?.delivery).toBeUndefined();
  journal.delivery({ ...update, parentId: 'parent' });
  expect(notify).not.toHaveBeenCalled();
  expect(evidence()).toEqual({
    activity: value.activity,
    truncated: true,
    delivery:
      'Sent to immediate parent · delivery excerpt clipped · turn response finished · temporary parent frame',
  });
  const merged = activityWithHistory(undefined, undefined, load());
  expect(merged?.delegations.result(worker.id)).toMatchObject({
    status: 'ok',
    truncated: true,
    result: 'report 1',
  });
  expect(merged?.delegations.stop(worker.id)).toBe(false);
  expect(merged?.delegations.operator).toBeUndefined();
});

it('retains a dropped delivery and a later complete tool read independently', () => {
  const journal = createActivityJournal(client.db, 's1', vi.fn());
  journal.worker(settlement());
  const loss = { id: worker.id, revision: 1, state: 'dropped' } as const;
  journal.delivery(loss);
  journal.delivery({ ...loss, toolRead: true });
  journal.delivery(update);
  expect(evidence()?.delivery).toBe('Delivery dropped · result read by parent tool');
});

it('applies only current owner, current revision evidence and does not resurrect a former delivery', () => {
  const notify = vi.fn();
  const journal = createActivityJournal(client.db, 's1', notify);
  const other = createActivityJournal(client.db, 's1', notify);
  journal.worker(settlement());
  other.delivery(update);
  expect(evidence()?.delivery).toBeUndefined();
  journal.delivery(update);
  expect(evidence()?.delivery).toContain('Sent to main agent');
  journal.worker(settlement(2));
  journal.worker(settlement());
  journal.delivery(update);
  expect(evidence()?.delivery).toBeUndefined();
  expect(load().workerResults.get(worker.id)).toBe('report 2');
  journal.delivery({ ...update, revision: 2, state: 'unknown', frame: 'saved' });
  expect(evidence()?.delivery).toContain(
    'Delivery unknown · delivery excerpt clipped · turn response finished · frame saved',
  );
  expect(notify).not.toHaveBeenCalled();
  client.db.run(
    "UPDATE session_activity SET payload_json = json_set(payload_json, '$.result', 'different')",
  );
  journal.delivery({ ...update, revision: 2 });
  expect(load().workerResults.get(worker.id)).toBe('different');
  expect(evidence()?.delivery).toContain('Delivery unknown');
});

it('retains a stop even with a previous result and a late success', () => {
  const journal = createActivityJournal(client.db, 's1', vi.fn());
  const item = settlement();
  const stopped = { ...worker, status: 'stopped' as const };
  journal.worker({ ...item, worker: stopped, activity: { ...item.activity, ...stopped } });
  journal.delivery(update);
  journal.worker(settlement(2));
  expect(evidence()?.delivery).toBe('Stopped');
  expect(load().workerResults.get(worker.id)).toBe('report 1');
});

it('restores legacy rows without guessing delivery and keeps old strict readers closed on new evidence', () => {
  const legacy = z
    .object({ worker: DelegationSnapshotSchema, result: z.string().optional() })
    .strict();
  recordWorkerActivity(client.db, 's1', { worker, result: 'legacy' });
  expect(load().workerResults.get(worker.id)).toBe('legacy');
  expect(evidence()).toBeUndefined();
  const first = (): unknown =>
    JSON.parse(listSessionActivity(client.db, 's1')[0]?.payloadJson ?? 'null');
  expect(legacy.safeParse(first()).success).toBe(true);
  recordWorkerActivity(client.db, 's1', settlement());
  expect(legacy.safeParse(first()).success).toBe(false);
  expect(evidence()?.activity?.turnModels).toEqual([undefined, 'observed']);
});

it('drops pruned rows from both earlier lists, result lookups and the delivery update set', () => {
  recordWorkerActivity(client.db, 's1', settlement());
  recordInlineActivity(client.db, 's1', run);
  const merged = activityWithHistory(undefined, undefined, load());
  const notify = vi.fn();
  const journal = createActivityJournal(client.db, 's1', notify, merged?.retain);
  const fresh = { ...worker, id: 'fresh', startedAt: 31, endedAt: 39 };
  journal.worker({
    ...settlement(),
    worker: fresh,
    activity: { ...settlement().activity, ...fresh, rootId: fresh.id },
  });
  for (let index = 0; index < SESSION_ACTIVITY_LIMIT; index++)
    journal.inline({ ...run, id: 'inline-' + String(index), startedAt: 100 + index, endedAt: 200 });
  journal.delivery({ ...update, id: fresh.id });
  expect(notify).not.toHaveBeenCalled();
  expect(merged?.history.note).toContain('32');
  expect(merged?.history.workerEvidence?.size).toBe(0);
  expect(merged?.history.earlier).toEqual([]);
  expect(merged?.delegations.result(worker.id).status).toBe('refused');
  expect(merged?.inline?.detail(run.id)).toBeUndefined();
  expect(merged?.inline?.list()).toEqual([]);
  expect(load().health).toBe('limited');
  expect(load().inline).toHaveLength(32);
  expect(load().workers).toEqual([]);
});

it('notifies once on failures, never leaks the cause and keeps saving on recovery', () => {
  const notify = vi.fn();
  const journal = createActivityJournal(client.db, 's1', notify);
  client.sqlite.exec(
    "CREATE TRIGGER blocked BEFORE INSERT ON session_activity BEGIN SELECT RAISE(ABORT,'private'); END",
  );
  journal.worker(settlement());
  journal.inline(run);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/history could not be saved/u));
  expect(JSON.stringify(notify.mock.calls)).not.toContain('private');
  client.db.run('DROP TRIGGER blocked');
  journal.inline(run);
  expect(load().inline).toEqual([run]);
});

it('scrubs both storage and restored metadata and never copies a full operator object', () => {
  const secret = 'sk-proj-' + 'X9'.repeat(28);
  const { activity } = settlement();
  const augmented = {
    ...activity,
    model: secret,
    turnModels: [secret],
    role: 'private assignment',
  };
  recordWorkerActivity(client.db, 's1', {
    ...settlement(),
    activity: augmented,
    worker: { ...worker, agentId: secret },
  });
  const payload = listSessionActivity(client.db, 's1')[0]?.payloadJson;
  expect(payload).not.toContain('private assignment');
  expect(payload).not.toContain(secret);
  client.sqlite
    .prepare(
      "UPDATE session_activity SET payload_json = json_set(payload_json, '$.summary.provider', ?, '$.result', ?)",
    )
    .run(secret, secret);
  expect(evidence()?.activity?.provider).toBe('[REDACTED]');
  expect(load().workerResults.get(worker.id)).toBe('[REDACTED]');
});

it.each([
  ['$.summary.version', 99],
  ['$.summary.rootId', 'wrong'],
  ['$.summary.sessionId', 's2'],
  ['$.summary.revision', 0],
  ['$.summary.turnModels', 'wrong'],
  ['$.summary.calls', 0],
  ['$.summary.descendants.waiting', 1],
  ['$.summary.delivery.revision', 2],
  ['$.summary.delivery.id', 'other'],
  ['$.summary.delivery.parentId', 'other'],
  ['$.summary.delivery.state', 'stopped'],
  ['$.summary.delivery.secret', 'bad'],
  ['$.worker.id', 'other'],
  ['$.worker.question', 'hello'],
  ['$.worker.resultAvailable', 0],
] as const)('rejects impossible evidence at %s', (field, value) => {
  const journal = createActivityJournal(client.db, 's1', vi.fn());
  journal.worker(settlement());
  journal.delivery(update);
  client.sqlite
    .prepare('UPDATE session_activity SET payload_json = json_set(payload_json, ?, ?)')
    .run(field, value);
  expect(load()).toMatchObject({ damaged: 1, workers: [], health: 'damaged' });
  expect(load().note).toContain('damaged');
});

it('keeps retained ownership stable when another handler settles the same id or the parent changes', () => {
  const notify = vi.fn();
  const current = createActivityJournal(client.db, 's1', notify);
  const other = createActivityJournal(client.db, 's1', notify);
  current.worker(settlement());
  other.worker(settlement(2));
  other.delivery(update);
  current.worker(settlement(2, 'different'));
  expect(evidence()?.activity?.revision).toBe(1);
  expect(evidence()?.delivery).toBeUndefined();
  current.delivery({ id: worker.id, revision: 1, state: 'returned' });
  expect(evidence()?.delivery).toBe('Returned to parent tool call');
});

it('rejects a retained parent of the wrong depth while accepting a missing one', () => {
  recordWorkerActivity(client.db, 's1', settlement(1, 'lead'));
  expect(load().workers).toHaveLength(1);
  const second = { ...worker, id: 'lead' };
  recordWorkerActivity(client.db, 's1', {
    worker: second,
    activity: { ...settlement(1, 'root').activity, ...second },
    result: 'answer',
  });
  expect(load().workers).toEqual([second]);
  expect(load().damaged).toBe(1);
});

it.each(['move', 'restore'] as const)(
  'keeps retained conflicts isolated while accepting valid missing ancestors in history · %s',
  async (action) => {
    const owner = 'lineage';
    createSessionStore(client.db).createSession({
      id: owner,
      agentSlug: 'fixture',
      status: 'ended',
      context: { workingDir: '/project', fsScopeTier: 'sandboxed' },
      createdAt: new Date(1).toISOString(),
      updatedAt: new Date(2).toISOString(),
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCostMicrocents: 0,
      totalConservativeMicrocents: 0,
    });
    recordWorkerActivity(client.db, owner, settlement(1, 'lead'));
    const store = createActivityHistoryStore(client.db, '/project', {
      now: () => 123,
      uuid: () => 'operation',
      heldSessions: () => new Set(),
      writerHeld: () => false,
      inspect: activityHistoryLabel,
      consistentWorkers: consistentHistoryWorkers,
    });
    expect((await store.prepare('move', 'all')).publish().count).toBe(1);
    expect((await store.prepare('restore', 'all')).publish().count).toBe(1);
    if (action === 'restore') expect((await store.prepare('move', 'all')).publish().count).toBe(1);
    const recheck = await store.prepare(action, 'all');
    const lead = { ...worker, id: 'lead' };
    recordWorkerActivity(client.db, owner, {
      worker: lead,
      activity: { ...settlement(1, 'root').activity, ...lead },
      result: 'answer',
    });
    expect(() => recheck.publish()).toThrow();
    const retained = [...store.list('move').rows, ...store.list('restore').rows];
    expect(retained.map((row) => row.unverified)).toEqual(['lineage', 'lineage']);
    expect(retained.map((row) => row.blocked)).toEqual(['unsettled', 'unsettled']);
    await expect(store.prepare(action, 'all')).rejects.toMatchObject({ code: 'unsettled' });
    expect(loadSessionActivity(client.db, owner).workers).toEqual([lead]);
  },
);

it('does not acknowledge a write in a borrowed transaction', () => {
  const notify = vi.fn();
  const retained = vi.fn();
  const journal = createActivityJournal(client.db, 's1', notify, retained);
  client.sqlite.transaction(() => journal.worker(settlement()))();
  expect(retained).not.toHaveBeenCalled();
  expect(notify).toHaveBeenCalledTimes(1);
  expect(load().health).toBe('empty');
});

const failedTask = {
  nodeId: 'review',
  status: 'failed',
  attemptNumber: 2,
  failure: 'initiating',
  code: 'turn_limit',
  lastTool: 'read_file',
  retryable: false,
  evidence: {
    stage: 'tools',
    send: 'received',
    stopReason: 'tool_use',
    delivery: 'tool-calls',
    requestEvidence: { effort: 'high', outputTokens: 4096 },
    cause: 'tool_limit',
    usageCoverage: { unverified: false, pendingInvocations: 1, unknownCalls: 0 },
  },
} as const;

it('retains terminal evidence and pending dependencies and skips a malformed receipt on resume', () => {
  const summary = [
    failedTask,
    {
      nodeId: 'join',
      status: 'not-started',
      stoppedBy: 'run-failure',
      waitingFor: ['review'],
      moreDependencies: 2,
    },
  ] as const;
  recordInlineActivity(client.db, 's1', { ...run, status: 'failed', summary });
  expect(loadSessionActivity(client.db, 's1').inline[0]?.summary).toEqual(summary);
  client.sqlite
    .prepare(
      "UPDATE session_activity SET payload_json = json_set(payload_json, '$.run.summary[0].evidence.raw', ?)",
    )
    .run('untrusted');
  expect(loadSessionActivity(client.db, 's1')).toMatchObject({ damaged: 1, inline: [] });
});

it('scrubs all receipt identifiers before storing them and on read', () => {
  const key = 'sk-ant-api03-' + 'a'.repeat(40);
  const summary = [
    { ...failedTask, lastTool: key, nodeId: key },
    { nodeId: 'blocked', status: 'not-started', waitingFor: [key] },
  ] as const;
  recordInlineActivity(client.db, 's1', { ...run, status: 'failed', summary });
  expect(listSessionActivity(client.db, 's1')[0]?.payloadJson).not.toContain(key);
  client.sqlite
    .prepare(
      "UPDATE session_activity SET payload_json = json_set(payload_json, '$.run.summary[0].lastTool', ?, '$.run.summary[1].waitingFor[0]', ?)",
    )
    .run(key, key);
  const restored = loadSessionActivity(client.db, 's1');
  expect(restored.inline[0]?.summary).toMatchObject([
    { nodeId: '[REDACTED]', lastTool: 'unknown_tool' },
    { nodeId: 'blocked', waitingFor: ['[REDACTED]'] },
  ]);
});

it('keeps the initiating failure and discloses omitted details when the summary alone exceeds the journal limit', () => {
  const completed = Array.from({ length: 320 }, (_, index) => ({
    nodeId: 'n-' + String(index),
    status: 'completed' as const,
    evidence: failedTask.evidence,
  }));
  recordInlineActivity(client.db, 's1', {
    ...run,
    status: 'failed',
    summary: [...completed, failedTask],
  });
  const restored = loadSessionActivity(client.db, 's1').inline[0];
  expect(restored?.summary).toHaveLength(321);
  expect(restored?.outputs).toEqual(run.outputs);
  expect(restored?.summary.at(-1)).toEqual(failedTask);
  expect(restored?.historyNote).toContain('omitted');
  expect(listSessionActivity(client.db, 's1')[0]?.payloadJson.length).toBeLessThanOrEqual(64_000);
});

it('keeps the first failure when even the node names cannot fit', () => {
  const summary = [{ nodeId: 'x'.repeat(70_000), status: 'completed' }, failedTask] as const;
  recordInlineActivity(client.db, 's1', { ...run, status: 'failed', summary });
  const restored = loadSessionActivity(client.db, 's1').inline[0];
  expect(restored?.summary).toEqual([failedTask]);
  expect(restored?.historyNote).toContain('1 of 2 nodes');
  expect(restored?.outputs).toEqual(run.outputs);
});

recordingCase(
  'distinguishes skipped activity, unavailable history and each failed live settlement',
  async () => {
    const notify = vi.fn();
    const journal = createActivityJournal(client.db, 's1', notify);
    await verifyRecording(
      ['history_partial', 'storage_failed', 'persistence_failed', 'persistence_failed'],
      () => {
        expect(loadSessionActivitySafe(client.db, 's1').health).toBe('empty');
        journal.inline(run);
        journal.inline({ ...run, id: 'run-2' });
        expect(loadSessionActivitySafe(client.db, 's1').inline).toHaveLength(2);
        client.db.run("UPDATE session_activity SET payload_json='PRIVATE_MALFORMED'");
        expect(loadSessionActivitySafe(client.db, 's1').damaged).toBe(2);
        client.db.run('DROP TABLE session_activity');
        expect(loadSessionActivitySafe(client.db, 's1').health).toBe('unavailable');
        journal.inline({ ...run, id: 'run-3' });
        journal.worker(settlement());
        expect(notify).toHaveBeenCalledOnce();
      },
    );
  },
);
