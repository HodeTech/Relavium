import { it, expect, beforeEach, afterEach } from 'vitest';
import { previewRows } from './private-preview.js';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createClient, runMigrations, type DbClient } from '@relavium/db';
import { seedSnapshotRun } from '../test-support.js';
import { compareHistory } from './run-comparison.js';
import { WorkflowSnapshotSchema } from '@relavium/shared';

const first = '11111111-0000-4000-8000-000000000001';
const second = '11111111-0000-4000-8000-000000000002';
let cwd: string, home: string, client: DbClient;
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'procedure-history-')));
  cwd = join(home, 'workspace');
  mkdirSync(cwd);
  expect(compareHistory({ cwd: home, home }, first, second)).toBeUndefined();
  expect(existsSync(join(home, '.relavium'))).toBe(false);
  mkdirSync(join(home, '.relavium'));
  client = createClient(join(home, '.relavium', 'history.db'));
  runMigrations(client.db);
});
afterEach(() => {
  client.sqlite.close();
  rmSync(home, { recursive: true, force: true });
});
const original = {
  id: 'reader',
  provider: 'anthropic',
  model: 'claude-haiku-4-5',
  system_prompt: 'PRIVATE_RULE',
  tools: ['read_file'],
};
async function seed(
  id: string,
  agent = original,
  mode:
    | 'required'
    | 'ordinary'
    | 'retry'
    | 'budget'
    | 'skipped'
    | 'cancel'
    | 'retry-budget'
    | 'no-restart'
    | 'no-approval'
    | 'authority'
    | 'decision-only'
    | 'orphan-park'
    | 'rejected' = 'ordinary',
) {
  const definition = {
    schema_version: '1.0',
    workflow: {
      id: 'compare',
      name: 'Compare',
      agents: [agent],
      nodes: [
        {
          id: 'read',
          type: 'agent',
          agent_ref: 'reader',
          ...(mode === 'required' ? { require_answer: true, max_tokens: 900 } : {}),
        },
      ],
      edges: [],
    },
  };
  WorkflowSnapshotSchema.parse(definition);
  const start = { type: 'node:started', nodeId: 'read', nodeType: 'agent' } as const;
  const pause = [
    {
      type: 'budget:paused',
      nodeId: 'read',
      gateId: 'cost',
      spentMicrocents: 10,
      limitMicrocents: 10,
    },
    {
      type: 'human_gate:paused',
      nodeId: 'read',
      gateId: 'cost',
      gateType: 'approval',
      message: 'Resume?',
      timeoutMs: 1000,
      timeoutAction: 'reject',
    },
    {
      type: 'human_gate:resumed',
      nodeId: 'read',
      gateId: 'cost',
      decision: 'approved',
      decidedBy: 'user',
    },
  ] as const;
  const witness = { type: 'budget:authorization', nodeId: 'read', gateId: 'cost' } as const;
  const allowance = { kind: 'legacy_no_allowance' } as const;
  const authority = [
    {
      ...witness,
      authorization: { state: 'paused', allowance, spentMicrocents: 10, limitMicrocents: 10 },
    },
    pause[0],
    {
      type: 'human_gate:paused',
      nodeId: 'read',
      gateId: 'cost',
      gateType: 'approval',
      message: 'Confirm?',
    },
    {
      ...witness,
      authorization: { state: 'decided', allowance, decision: 'approved', decidedBy: 'user' },
    },
    pause[2],
    start,
  ] as const;
  const retry = {
    type: 'node:retrying',
    nodeId: 'read',
    attemptNumber: 1,
    error: { code: 'provider_unavailable', message: 'temporary', retryable: true },
    delayMs: 10,
  } as const;
  const beginRetry = [retry, { ...start, attemptNumber: 2 }] as const;
  const abort = [
    retry,
    {
      type: 'node:failed',
      nodeId: 'read',
      attemptNumber: 1,
      error: { code: 'provider_unavailable', message: 'cancelled', retryable: false },
    },
    { type: 'run:cancelled' },
  ] as const;
  await seedSnapshotRun(client.db, {
    slug: 'compare',
    runId: id,
    definitionJson: JSON.stringify(definition),
    events: [
      ...(mode === 'skipped'
        ? [{ type: 'node:skipped' as const, nodeId: 'read', reason: 'branch_not_taken' as const }]
        : []),
      start,
      ...(mode === 'cancel'
        ? abort
        : [
            ...(mode === 'retry' || mode === 'retry-budget' ? beginRetry : []),
            ...(mode === 'budget' || mode === 'retry-budget' ? [...pause, start] : []),
            ...(mode === 'authority' ? authority : []),
            ...(mode === 'decision-only' ? [authority[3], start] : []),
            ...(mode === 'orphan-park'
              ? [{ type: 'run:paused' as const, pendingGateCount: 1, gateIds: ['missing'] }]
              : []),
            ...(mode === 'no-restart' ? pause : []),
            ...(mode === 'no-approval' ? [pause[0], pause[1], start] : []),
            ...(mode === 'rejected'
              ? [pause[0], pause[1], { ...pause[2], decision: 'rejected' as const }, start]
              : []),
            {
              type: 'node:completed' as const,
              ...(mode === 'retry' ? { attemptNumber: 2 } : {}),
              nodeId: 'read',
              ...(mode === 'required'
                ? {
                    evidence: {
                      stage: 'generation',
                      send: 'received',
                      stopReason: 'stop',
                      delivery: 'visible',
                      requestEvidence: { effort: 'omitted', outputTokens: 880 },
                    } as const,
                  }
                : {}),
              output: 'PRIVATE_ANSWER',
              tokensUsed: { input: 12, output: 10 },
              durationMs: 17,
              toolActivity: [],
            },
            {
              type: 'run:completed' as const,
              outputs: { answer: 'PRIVATE_ANSWER' },
              totalTokensUsed: { input: 12, output: 10 },
              totalCostMicrocents: 0,
              durationMs: 22,
            },
          ]),
    ],
  });
  client.sqlite.prepare('UPDATE runs SET project_root=? WHERE id=?').run(cwd, id);
}
it('separates a required answer and recorded adapter settings from an unverified older terminal', async () => {
  await seed(first);
  await seed(second, original, 'required');
  const report = compareHistory({ home, cwd }, first, second);
  expect(report).toContain('First - No required-answer check');
  expect(report).toContain('Delivery and adapter settings unknown');
  expect(report).toContain('Second - Answer required');
  expect(report).toContain('output limit 900 (node)');
  expect(report).toContain('output visible / finish stop');
  expect(report).toContain('Adapter effort omitted / output limit 880');
  expect(report).not.toContain('PRIVATE_');
});
it.each([
  ['rule', { system_prompt: 'PRIVATE_RULE_2' }],
  ['declared route', { model: 'alternative' }],
  ['tool policy', { tools: [] }],
  [
    'rule, declared route, tool policy',
    { model: 'alternative', system_prompt: 'PRIVATE_RULE_2', tools: [] },
  ],
] as const)('separates a recorded change to %s from what was used', async (reason, change) => {
  await seed(first);
  await seed(second, { ...original, ...change, tools: 'tools' in change ? [] : original.tools });
  const before = client.sqlite.pragma('data_version', { simple: true });
  const report = compareHistory({ home, cwd }, first, second);
  expect(report).toContain(reason);
  expect(report).toContain('0 tool calls recorded');
  expect(report).toContain('1 shared');
  expect(report).not.toMatch(/PRIVATE_|claude|anthropic|read_file|alternative/u);
  expect(client.sqlite.pragma('data_version', { simple: true })).toBe(before);
});
it.each([
  "private_authority_binding_json='{}'",
  "workflow_definition_snapshot='{}'",
  'workflow_definition_snapshot=zeroblob(1048577)',
  'deleted_at=1',
  'catalog_admission_version=2',
  'catalog_admission_version=99',
  'catalog_admission_version=1',
  "execution_mode='cloud'",
  "status='failed'",
  "workflow_definition_snapshot=json_set(workflow_definition_snapshot,'$.schema_version','1.1')",
])('withholds ambiguous histories · %s', async (patch) => {
  await seed(first);
  expect(compareHistory({ cwd, home }, first, second)).toBeUndefined();
  await seed(second);
  expect(compareHistory({ cwd, home }, first, first)).toBeUndefined();
  expect(compareHistory({ cwd, home }, first, second)).toContain('Same recorded');
  expect(compareHistory({ cwd: home, home }, first, second)).toBeUndefined();
  client.sqlite.prepare('UPDATE runs SET ' + patch + ' WHERE id=?').run(second);
  expect(compareHistory({ cwd, home }, first, second)).toBeUndefined();
});
it.each([
  "UPDATE run_events SET payload_json=json_set(payload_json,'$.nodeType','transform') WHERE run_id=? AND seq=1",
  "UPDATE run_events SET payload_json=json_set(payload_json,'$.attemptNumber',2) WHERE run_id=? AND seq=1",
  "UPDATE run_events SET payload_json=json_set(payload_json,'$.attemptNumber',2,'$.toolActivityTruncated',3) WHERE run_id=? AND seq=2",
  "UPDATE step_executions SET status='failed' WHERE run_id=?",
  "UPDATE step_executions SET status='running' WHERE run_id=?",
  "UPDATE run_events SET event_type='node:skipped', payload_json=json_set(payload_json,'$.type','node:skipped','$.reason','branch_not_taken') WHERE run_id=? AND seq=2",
  'DELETE FROM step_executions WHERE run_id=?',
  'DELETE FROM run_events WHERE run_id=? AND seq=1',
  'DELETE FROM run_events WHERE run_id=? AND seq=3',
  "UPDATE run_events SET payload_json=json_set(payload_json,'$.executionMode','cloud') WHERE run_id=? AND seq=0",
  "UPDATE run_events SET event_type='run:admission_contract', payload_json=json_set(payload_json,'$.type','run:admission_contract','$.version',2) WHERE run_id=? AND seq=1",
  "INSERT INTO private_run_custody(run_id,artifact_id,owner_session_id,source_digest,invocation_digest) VALUES (?, 'private','owner','digest','digest')",
])('declines inconsistent provenance or incomplete history · %s', async (patch) => {
  await seed(first);
  await seed(second);
  expect(compareHistory({ home, cwd }, first, second)).toContain('Same recorded');
  client.sqlite.prepare(patch).run(second);
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});

it('reports the total including truncated activity and limits the claim to the last terminal', async () => {
  await seed(first);
  await seed(second);
  client.sqlite
    .prepare(
      "UPDATE run_events SET payload_json=json_set(payload_json,'$.toolActivityTruncated',3) WHERE run_id=? AND seq=2",
    )
    .run(second);
  const report = compareHistory({ home, cwd }, first, second);
  expect(report).toContain('3 tool calls recorded (3 omitted)');
  expect(previewRows(report ?? '').join(' ')).not.toContain('U+');
});
it('pairs each start after budget approval even when the attempt number repeats', async () => {
  await seed(first);
  await seed(second, original, 'budget');
  const report = compareHistory({ home, cwd }, first, second);
  expect(report).toContain('Same recorded');
  expect(report?.match(/read - budget pause - 0 ms - decision 1/gu)).toHaveLength(1);
  expect(report).not.toContain('authored pause');
  client.sqlite
    .prepare(
      'DELETE FROM step_executions WHERE rowid=(SELECT min(rowid) FROM step_executions WHERE run_id=?)',
    )
    .run(second);
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});
it('retains unstarted definitions but refuses a terminal borrowed from a different node', async () => {
  await seed(first);
  await seed(second);
  client.sqlite
    .prepare(
      "UPDATE runs SET workflow_definition_snapshot=json_insert(workflow_definition_snapshot,'$.workflow.nodes[#]',json_object('id','other','type','agent','agent_ref','reader')) WHERE id=?",
    )
    .run(second);
  expect(compareHistory({ home, cwd }, first, second)).toContain('other');
  client.sqlite
    .prepare(
      "UPDATE run_events SET payload_json=json_set(payload_json,'$.nodeId','other') WHERE run_id=? AND seq=2",
    )
    .run(second);
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});

it('keeps a retry distinct from a contradictory failed-attempt status', async () => {
  await seed(first);
  await seed(second, original, 'retry');
  const report = compareHistory({ home, cwd }, first, second);
  expect(report).toContain('completed, 2 starts');
  expect(report).toContain('Recorded execution changed - read');
  expect(report?.match(/Stream gaps with verified durable predecessors - 0/gu)).toHaveLength(2);
  client.sqlite
    .prepare("UPDATE step_executions SET status='running' WHERE run_id=? AND attempt_number=1")
    .run(second);
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});

it('refuses a skipped node with a durable dispatch even if its terminal matches', async () => {
  await seed(first);
  await seed(second, original, 'skipped');
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});
it.each(['reverse', 'gap'])(
  'refuses out-of-order retry history with matching ordinals in storage - %s',
  async (mode) => {
    await seed(first);
    await seed(second, original, 'retry');
    expect(compareHistory({ home, cwd }, first, second)).toContain('completed, 2 starts');
    const n = mode === 'reverse' ? 1 : 3;
    const firstAttempt = mode === 'reverse' ? 2 : 1;
    client.sqlite
      .prepare(
        'UPDATE step_executions SET attempt_number=CASE WHEN attempt_number=2 THEN ? ELSE ? END WHERE run_id=?',
      )
      .run(n, firstAttempt, second);
    client.sqlite
      .prepare(
        "UPDATE run_events SET payload_json=json_set(payload_json,'$.attemptNumber',CASE WHEN json_extract(payload_json,'$.attemptNumber')=2 THEN ? ELSE ? END) WHERE run_id=? AND event_type LIKE 'node:%'",
      )
      .run(n, firstAttempt, second);
    expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
  },
);

it('keeps cancellation during retry backoff and a restarted budget ordinal distinct', async () => {
  await seed(first, original, 'cancel');
  await seed(second, original, 'retry-budget');
  const comparison = compareHistory({ home, cwd }, first, second);
  expect(comparison).toContain('First selection - failed, 1 start');
  expect(comparison).toContain('Second selection - completed, 3 starts');
});

async function gateHistory(
  id: string,
  mode:
    | 'ordered'
    | 'legacy'
    | 'cancelled'
    | 'early'
    | 'duplicate'
    | 'foreign'
    | 'pending'
    | 'no decision'
    | 'wrong pause'
    | 'wrong decision'
    | 'timeout'
    | 'late',
) {
  const definition = {
    schema_version: '1.0',
    workflow: {
      id: 'compare',
      name: 'Compare',
      nodes: [{ id: 'ask', type: 'human_gate', gate_type: 'approval', timeout_action: 'reject' }],
      edges: [],
    },
  };
  WorkflowSnapshotSchema.parse(definition);
  const error = { code: 'run_timeout', message: 'No decision', retryable: false } as const;
  const decision = {
    type: 'human_gate:resumed',
    nodeId: 'ask',
    ...(mode === 'legacy' ? {} : { gateId: mode === 'foreign' ? 'other' : 'approve' }),
    decision: mode === 'wrong decision' ? 'input_provided' : 'approved',
    decidedBy: 'user',
  } as const;
  await seedSnapshotRun(client.db, {
    slug: 'compare',
    runId: id,
    definitionJson: JSON.stringify(definition),
    events: [
      ...(mode === 'early' ? [decision] : []),
      { type: 'node:started', nodeId: 'ask', nodeType: 'human_in_the_loop' },
      mode === 'no decision'
        ? {
            type: 'node:completed',
            nodeId: 'ask',
            output: {},
            tokensUsed: { input: 0, output: 0 },
            durationMs: 1,
          }
        : {
            type: 'human_gate:paused',
            nodeId: 'ask',
            gateId: 'approve',
            gateType: mode === 'wrong pause' ? 'review' : 'approval',
            message: 'Resume?',
            timeoutMs: 1000,
            timeoutAction: 'reject',
          },
      ...(mode === 'timeout' || mode === 'late'
        ? [{ type: 'node:failed' as const, nodeId: 'ask', error }]
        : []),
      ...(mode === 'early' ||
      mode === 'pending' ||
      mode === 'cancelled' ||
      mode === 'timeout' ||
      mode === 'no decision'
        ? []
        : mode === 'duplicate'
          ? [decision, decision]
          : [decision]),
      mode === 'timeout' || mode === 'late'
        ? { type: 'run:failed', error: { ...error, nodeId: 'ask' }, partialOutputs: {} }
        : mode === 'cancelled'
          ? { type: 'run:cancelled' }
          : {
              type: 'run:completed',
              outputs: {},
              totalTokensUsed: { input: 0, output: 0 },
              totalCostMicrocents: 0,
              durationMs: 2,
            },
    ],
  });
  client.sqlite.prepare('UPDATE runs SET project_root=? WHERE id=?').run(cwd, id);
}
it.each([
  'ordered',
  'legacy',
  'cancelled',
  'early',
  'duplicate',
  'foreign',
  'pending',
  'no decision',
  'wrong pause',
  'wrong decision',
  'timeout',
  'late',
] as const)('checks gate history in order - %s', async (mode) => {
  await gateHistory(first, 'ordered');
  await gateHistory(second, mode);
  const report = compareHistory({ cwd, home }, first, second);
  if (mode === 'ordered' || mode === 'legacy' || mode === 'cancelled') {
    expect(report).toContain('First selection - completed, 1 start');
    expect(report).toContain(
      mode === 'cancelled'
        ? 'Second selection - stopped, 1 start'
        : 'Second selection - completed, 1 start',
    );
  } else if (mode === 'timeout') expect(report).toContain('Second selection - failed, 1 start');
  else expect(report).toBeUndefined();
});

it.each(['expired gate', 'failed attempt', 'retry pending'] as const)(
  'refuses a completed run after %s',
  async (mode) => {
    if (mode === 'expired gate') {
      await gateHistory(first, 'ordered');
      await gateHistory(second, 'timeout');
    } else {
      await seed(first);
      await seed(second, original, 'cancel');
      if (mode === 'retry pending') {
        client.sqlite
          .prepare("DELETE FROM run_events WHERE run_id=? AND event_type='node:failed'")
          .run(second);
        client.sqlite
          .prepare("UPDATE run_events SET seq=seq-1 WHERE run_id=? AND event_type='run:cancelled'")
          .run(second);
      }
    }
    client.sqlite.prepare("UPDATE runs SET status='completed' WHERE id=?").run(second);
    client.sqlite
      .prepare(
        `UPDATE run_events SET event_type='run:completed',payload_json=json_set(payload_json,
    '$.type','run:completed','$.sequenceNumber',seq,'$.outputs',json('{}'),'$.durationMs',2,'$.totalCostMicrocents',0,
    '$.totalTokensUsed',json('{"input":0,"output":0}')) WHERE run_id=? AND event_type IN ('run:cancelled','run:failed')`,
      )
      .run(second);
    expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
  },
);

async function twoApprovals(runId: string, reversed: boolean) {
  const ids = ['left', 'right'];
  const definition = {
    schema_version: '1.0',
    workflow: {
      id: 'compare',
      name: 'Compare',
      nodes: ids.map((id) => ({
        id,
        type: 'human_gate',
        gate_type: 'approval',
        timeout_ms: 1000,
        timeout_action: 'approve',
      })),
      edges: [],
    },
  };
  const gate = (nodeId: string) => ({ nodeId, gateId: 'PRIVATE_GATE_' + nodeId });
  await seedSnapshotRun(client.db, {
    slug: 'compare',
    runId,
    definitionJson: JSON.stringify(definition),
    events: [
      ...ids.flatMap((nodeId) => [
        { type: 'node:started' as const, nodeId, nodeType: 'human_in_the_loop' as const },
        {
          type: 'human_gate:paused' as const,
          ...gate(nodeId),
          gateType: 'approval' as const,
          message: 'PRIVATE_MESSAGE',
          timeoutMs: 1000,
          timeoutAction: 'approve' as const,
        },
      ]),
      {
        type: 'run:paused',
        pendingGateCount: 2,
        gateIds: ids.map((id) => gate(id).gateId).reverse(),
      },
      ...(reversed ? ids.slice().reverse() : ids).map((nodeId) => ({
        type: 'human_gate:resumed' as const,
        ...gate(nodeId),
        decision: reversed && nodeId === 'right' ? ('rejected' as const) : ('approved' as const),
        decidedBy: reversed && nodeId === 'left' ? 'timeout' : 'PRIVATE_USER',
        ...(nodeId === 'right' ? { payload: 'PRIVATE_PAYLOAD' } : {}),
      })),
      {
        type: 'run:completed',
        outputs: {},
        totalTokensUsed: { input: 0, output: 0 },
        totalCostMicrocents: 0,
        durationMs: 1200,
      },
    ],
  });
  client.sqlite.prepare('UPDATE runs SET project_root=? WHERE id=?').run(cwd, runId);
  const set = client.sqlite.prepare(
    "UPDATE run_events SET payload_json=json_set(payload_json,'$.timestamp',?) WHERE run_id=? AND seq=?",
  );
  for (const [seq, ms] of [0, 0, 10, 20, 30, 40, 400, 1010, 1200].entries())
    set.run(new Date(1700000000000 + ms).toISOString(), runId, seq);
}

it('matches simultaneous gate intervals by identity, keeping decision order distinct from opening order', async () => {
  await twoApprovals(first, false);
  await twoApprovals(second, true);
  const report = compareHistory({ cwd, home }, first, second);
  expect(report).toContain('left - authored pause - 390 ms - decision 1 - approved');
  expect(report).toContain('right - authored pause - 980 ms - decision 2 - approved');
  expect(report).toContain('left - authored pause - 1000 ms - decision 2 - timeout - approved');
  expect(report).toContain('right - authored pause - 370 ms - decision 1 - rejected');
  expect(report).not.toMatch(/PRIVATE_|1370 ms/u);
  client.sqlite
    .prepare(
      "UPDATE run_events SET payload_json=json_set(payload_json,'$.gateId','PRIVATE_GATE_left') WHERE run_id=? AND seq IN (4,6)",
    )
    .run(second);
  expect(compareHistory({ cwd, home }, first, second)).toBeUndefined();
});

it('keeps a clock reversal unknown, including on the legacy path with no decision ID', async () => {
  await gateHistory(first, 'ordered');
  await gateHistory(second, 'legacy');
  client.sqlite
    .prepare(
      "UPDATE run_events SET payload_json=json_set(payload_json,'$.timestamp','2000-01-01T00:00:00Z') WHERE run_id=? AND seq=3",
    )
    .run(second);
  const report = compareHistory({ cwd, home }, first, second);
  expect(report).toContain('ask - authored pause - 0 ms - decision 1 - approved');
  expect(report).toContain('ask - authored pause - duration unknown - decision 1 - approved');
});

it('reports an unfinished pause without inferring a decision from termination', async () => {
  await gateHistory(first, 'timeout');
  await gateHistory(second, 'cancelled');
  const report = compareHistory({ cwd, home }, first, second);
  expect(report?.match(/authored pause - duration unknown - no recorded decision/gu)).toHaveLength(
    2,
  );
});

it('counts a budget authority and both compatibility copies only once', async () => {
  await seed(first);
  await seed(second, original, 'authority');
  const report = compareHistory({ home, cwd }, first, second);
  expect(report?.match(/read - budget pause - 0 ms - decision 1 - approved/gu)).toHaveLength(1);
  expect(report).toContain('completed, 2 starts');
  client.sqlite
    .prepare(
      "UPDATE run_events SET payload_json=json_set(payload_json,'$.timeoutMs',1000,'$.timeoutAction','reject') WHERE run_id=? AND event_type='human_gate:paused'",
    )
    .run(second);
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});

it.each(['no-restart', 'no-approval', 'rejected'] as const)(
  'refuses a completed agent with conflicting budget history · %s',
  async (mode) => {
    await seed(first);
    await seed(second, original, mode);
    expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
  },
);

it.each([
  'legacy amount',
  'reject on timeout',
  'non-approval timeout',
  'contradicts definition',
  'ordinary grant',
] as const)('withholds unsupported decision evidence · %s', async (mode) => {
  await seed(first);
  if (mode === 'legacy amount') await seed(second, original, 'budget');
  else if (mode === 'non-approval timeout' || mode === 'contradicts definition')
    await twoApprovals(second, true);
  else await gateHistory(second, 'ordered');
  if (mode === 'contradicts definition') {
    client.sqlite
      .prepare(
        "UPDATE runs SET workflow_definition_snapshot=json_set(workflow_definition_snapshot,'$.workflow.nodes[0].timeout_action','reject') WHERE id=?",
      )
      .run(second);
  } else {
    const patch =
      mode === 'ordinary grant' || mode === 'legacy amount'
        ? "'$.approvedAmountMicrocents',0"
        : "'$.decidedBy','timeout'";
    client.sqlite
      .prepare(
        'UPDATE run_events SET payload_json=json_set(payload_json,' +
          patch +
          ") WHERE run_id=? AND event_type='human_gate:resumed'",
      )
      .run(second);
  }
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});

it('reports a decision-only authority without inventing a pause duration', async () => {
  await seed(first);
  await seed(second, original, 'decision-only');
  const report = compareHistory({ home, cwd }, first, second);
  expect(report).toContain(
    'read - budget opening unrecorded - duration unknown - decision 1 - approved',
  );
  expect(report?.match(/decision 1/gu)).toHaveLength(1);
});

it('rejects a run pause without the identified gate', async () => {
  await seed(first);
  await seed(second, original, 'orphan-park');
  expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
});

it.each(['missing', 'PRIVATE_GATE_right'])(
  'checks the identities in the aggregate park · %s',
  async (substitute) => {
    await twoApprovals(first, false);
    await twoApprovals(second, true);
    client.sqlite
      .prepare(
        "UPDATE run_events SET payload_json=json_set(payload_json,'$.gateIds[1]',?) WHERE run_id=? AND event_type='run:paused'",
      )
      .run(substitute, second);
    expect(compareHistory({ home, cwd }, first, second)).toBeUndefined();
  },
);

it('reads a pre-0075 contiguous history without migrating or inferring a link', async () => {
  await seed(first);
  await seed(second);
  client.sqlite.exec('ALTER TABLE run_events DROP COLUMN checked_previous_seq');
  const version = client.sqlite.pragma('schema_version', { simple: true });
  expect(compareHistory({ cwd, home }, first, second)).toContain('Same recorded');
  expect(client.sqlite.pragma('schema_version', { simple: true })).toBe(version);
  client.sqlite
    .prepare(
      "UPDATE run_events SET seq=5,payload_json=json_set(payload_json,'$.sequenceNumber',5) WHERE run_id=? AND seq=3",
    )
    .run(second);
  expect(compareHistory({ cwd, home }, first, second)).toBeUndefined();
});

it.each([
  'UPDATE run_events SET checked_previous_seq=0 WHERE run_id=? AND seq=0',
  'UPDATE run_events SET checked_previous_seq=1 WHERE run_id=? AND seq=2',
  "UPDATE run_events SET seq=7, payload_json=json_set(payload_json,'$.sequenceNumber',7), checked_previous_seq=2 WHERE run_id=? AND seq=3",
  "INSERT INTO run_events(id,run_id,seq,event_type,payload_json,ts) VALUES ('outside',?,-1,'unknown','{}',0)",
])(
  'refuses inconsistent durable predecessors or rows outside the display cursor · %s',
  async (patch) => {
    await seed(first);
    await seed(second);
    client.sqlite.prepare(patch).run(second);
    expect(compareHistory({ cwd, home }, first, second)).toBeUndefined();
  },
);
