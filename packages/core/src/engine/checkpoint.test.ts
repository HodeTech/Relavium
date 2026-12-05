import {
  AllowanceQuoteResultSchema,
  CorruptRunEventError,
  RunEventSchema,
  type RunEvent,
} from '@relavium/shared';
import { describe, expect, it } from 'vitest';

import { reconstructCheckpointState } from './checkpoint.js';
import { InMemoryRunStore, createInMemoryCheckpointer } from './execution-host.js';

const TS = '2026-01-01T00:00:00.000Z';
const base = (sequenceNumber: number) => ({ runId: 'r1', sequenceNumber, timestamp: TS });

const started: RunEvent = {
  type: 'run:started',
  ...base(0),
  workflowId: '00000000-0000-4000-8000-000000000001',
  inputs: {},
  executionMode: 'local',
};
const completed = (seq: number, nodeId: string, output: unknown): RunEvent => ({
  type: 'node:completed',
  ...base(seq),
  nodeId,
  output,
  tokensUsed: { input: 0, output: 0 },
  durationMs: 1,
});

describe('admission contract reconstruction (ADR-0195)', () => {
  const marker = (sequenceNumber: number, version = 1): RunEvent => ({
    ...base(sequenceNumber),
    type: 'run:admission_contract',
    version,
  });

  it('preserves historical absence and the actual recorded integer version', () => {
    expect(reconstructCheckpointState([started])?.catalogAdmissionVersion).toBeUndefined();
    expect(
      reconstructCheckpointState([started, marker(1), completed(2, 'a', 1)])
        ?.catalogAdmissionVersion,
    ).toBe(1);
    expect(reconstructCheckpointState([started, marker(1, 2)])?.catalogAdmissionVersion).toBe(2);
  });

  it.each([1, 2, 3])('keeps run identity consistent for admission version %i', (version) => {
    expect(
      reconstructCheckpointState([started, marker(1, version), completed(2, 'a', 1)])
        ?.catalogAdmissionVersion,
    ).toBe(version);
    expect(() =>
      reconstructCheckpointState([
        started,
        marker(1, version),
        { ...completed(2, 'a', 1), runId: 'other' },
      ]),
    ).toThrow(CorruptRunEventError);
  });

  it.each([
    [marker(1)],
    [started, marker(2)],
    [started, completed(1, 'a', 1), marker(2)],
    [started, marker(1), marker(2)],
    [started, { ...marker(1), runId: 'other' }],
    [started, marker(1), { ...started, sequenceNumber: 2 }],
  ])('refuses a misplaced, mismatched or repeated state-bearing record', (...events) => {
    expect(() => reconstructCheckpointState(events)).toThrow(CorruptRunEventError);
  });
});

describe('reconstructCheckpointState', () => {
  describe('conservative budget commitments (ADR-0074 §2)', () => {
    /** A durable conservative commitment. `cumulative` is the producer's snapshot; `estimate` is this one's delta. */
    const committed = (
      seq: number,
      nodeId: string,
      estimate: number,
      cumulative: number,
    ): RunEvent => ({
      type: 'budget:estimate_committed',
      ...base(seq),
      nodeId,
      model: 'claude-opus-4-8',
      estimateMicrocents: estimate,
      cumulativeConservativeMicrocents: cumulative,
    });

    it('SUMS the deltas, and keeps them out of the realized total', () => {
      const state = reconstructCheckpointState([
        started,
        committed(1, 'a', 400, 400),
        committed(2, 'b', 250, 650),
      ]);
      expect(state?.conservativeCostMicrocents).toBe(650);
      // An ESTIMATE never inflates realized spend — ADR-0074 §1's whole point.
      expect(state?.cumulativeCostMicrocents).toBe(0);
    });

    it('is ORDER-INDEPENDENT, which a LAST-WINS read of the snapshot is not', () => {
      // The engine assigns `sequenceNumber` after an `await` and states that concurrent events have no canonical
      // order, so under a `fan_out` the LOWER seq can carry the HIGHER cumulative. Here branch b's commitment
      // (cumulative 650) landed at the lower seq. A last-wins read would restore 400 — handing 250 micro-cents of
      // already-owed money back to the cap as headroom, the exact bypass ADR-0074 closes.
      //
      // This case deliberately does NOT distinguish the sum from `Math.max`, and no case can: each snapshot is
      // read right after its own increment, so the largest one always equals the sum of the deltas. `Math.max` is
      // genuinely correct today. The reason the contract prescribes the sum is the case below.
      const state = reconstructCheckpointState([
        started,
        committed(1, 'b', 250, 650),
        committed(2, 'a', 400, 400),
      ]);
      expect(state?.conservativeCostMicrocents).toBe(650);
    });

    it('sums DELTAS, which is what will survive §1`s release when Math.max would not', () => {
      // The one case that separates the two folds, written now because the fold is what a future
      // `budget:estimate_released` has to slot into. A release DECREASES the total, so its post-release snapshot is
      // LOWER than an earlier one — and `Math.max` would keep the stale higher value, permanently over-reserving a
      // cap against money the user explicitly said was not owed. Summing signed deltas simply works.
      //
      // The released event does not exist yet (it is RESERVED in sse-event-schema.md), so this asserts the
      // property the sum already has: the total is the sum of what was committed, with no dependence on any
      // snapshot. If `Math.max` were used, `sum` here would have to equal `max` — it does not.
      const events = [started, committed(1, 'a', 400, 400), committed(2, 'b', 250, 650)];
      const state = reconstructCheckpointState(events);
      const snapshots = events.flatMap((e) =>
        e.type === 'budget:estimate_committed' ? [e.cumulativeConservativeMicrocents] : [],
      );
      const deltas = events.flatMap((e) =>
        e.type === 'budget:estimate_committed' ? [e.estimateMicrocents] : [],
      );
      expect(state?.conservativeCostMicrocents).toBe(deltas.reduce((a, b) => a + b, 0));
      // Documenting the equivalence that holds ONLY while the total is monotonic — the assumption a release breaks.
      expect(Math.max(...snapshots)).toBe(deltas.reduce((a, b) => a + b, 0));
    });

    it('is zero for a log with no commitments', () => {
      expect(reconstructCheckpointState([started])?.conservativeCostMicrocents).toBe(0);
    });

    it('stays summable across a resume, so a SECOND resume cannot double-count', () => {
      // After a resume the governor is seeded with the restored sum, so the next commitment's snapshot is
      // `restored + itself`. Because the fold never reads that snapshot, replaying the whole log — which is what
      // reconstruction always does, there being no checkpoint table — still yields the true total.
      const state = reconstructCheckpointState([
        started,
        committed(1, 'a', 400, 400), // pre-resume
        committed(2, 'b', 250, 650), // post-resume: snapshot = restored 400 + 250
      ]);
      expect(state?.conservativeCostMicrocents).toBe(650);
    });
  });

  describe('frozen media-job basis (ADR-0074 §3)', () => {
    /** `extra` is deliberately loose so a test can OMIT the §3 fields — the legacy shape it must still read. */
    const submitted = (extra: {
      readonly units?: number;
      readonly acceptedCostMicrocents?: number;
    }): RunEvent => ({
      type: 'media_job:submitted',
      ...base(1),
      nodeId: 'gen',
      jobId: 'job-1',
      provider: 'openai',
      model: 'gpt-image-1',
      modality: 'image',
      startedAt: TS,
      deadlineAt: TS,
      ...extra,
    });

    it('carries the frozen units and accepted cost through to resume', () => {
      const state = reconstructCheckpointState([
        started,
        submitted({ units: 3, acceptedCostMicrocents: 12_000 }),
      ]);
      const job = state?.pendingMediaJobs[0];
      expect(job?.units).toBe(3);
      expect(job?.acceptedCostMicrocents).toBe(12_000);
    });

    it('leaves both ABSENT for a legacy row rather than defaulting them', () => {
      // The distinction is the whole mechanism: absent is what tells resume the basis is unknown, so it must
      // re-price AND fail closed. Substituting a value here would erase exactly that signal — and a `0` default
      // would be worse than wrong, since `0` legitimately means "priced, reserved nothing".
      const state = reconstructCheckpointState([started, submitted({})]);
      const job = state?.pendingMediaJobs[0];
      expect(job !== undefined && 'units' in job).toBe(false);
      expect(job !== undefined && 'acceptedCostMicrocents' in job).toBe(false);
    });

    it('keeps a frozen ZERO distinguishable from a legacy absence', () => {
      const state = reconstructCheckpointState([
        started,
        submitted({ units: 1, acceptedCostMicrocents: 0 }),
      ]);
      expect(state?.pendingMediaJobs[0]?.acceptedCostMicrocents).toBe(0);
    });
  });

  it('returns undefined for a run with no run:started', () => {
    expect(reconstructCheckpointState([completed(1, 'a', 1)])).toBeUndefined();
  });

  it('reconstructs a completed run (status + nodeStates + lastSequenceNumber)', () => {
    const state = reconstructCheckpointState([
      started,
      completed(1, 'a', { v: 1 }),
      {
        type: 'run:completed',
        ...base(2),
        outputs: {},
        totalTokensUsed: { input: 0, output: 0 },
        totalCostMicrocents: 0,
        durationMs: 1,
      },
    ]);
    expect(state?.runStatus).toBe('completed');
    expect(state?.workflowId).toBe('00000000-0000-4000-8000-000000000001'); // captured from run:started
    expect(state?.startedAtMs).toBe(Date.parse(TS)); // original start epoch, so resumed durationMs is total
    expect(state?.nodeStates.get('a')).toEqual({ status: 'completed', output: { v: 1 } });
    expect(state?.completedNodeIds).toEqual(['a']);
    expect(state?.lastSequenceNumber).toBe(2);
  });

  it('OMITS a node that started but never finished — so the rehydrating engine re-runs it (trap b)', () => {
    const state = reconstructCheckpointState([
      started,
      completed(1, 'a', 'A'),
      { type: 'node:started', ...base(2), nodeId: 'b', nodeType: 'agent' }, // crashed mid-flight
    ]);
    expect(state?.runStatus).toBe('running');
    expect(state?.nodeStates.has('a')).toBe(true);
    expect(state?.nodeStates.has('b')).toBe(false); // absent → engine seeds 'pending' → re-runs
  });

  it('restores a condition selectedTargets + the dimmed branch as skipped (resume routes correctly)', () => {
    const state = reconstructCheckpointState([
      started,
      {
        type: 'node:completed',
        ...base(1),
        nodeId: 'gate',
        output: { decision: true },
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
        selected: ['hi'],
      },
      { type: 'node:skipped', ...base(2), nodeId: 'lo', reason: 'branch_not_taken' },
    ]);
    expect(state?.nodeStates.get('gate')).toEqual({
      status: 'completed',
      output: { decision: true },
      selectedTargets: ['hi'],
    });
    expect(state?.nodeStates.get('lo')).toEqual({ status: 'skipped' });
  });

  it('reconstructs a gate-parked run (paused status + pendingGates + paused node)', () => {
    const state = reconstructCheckpointState([
      started,
      {
        type: 'human_gate:paused',
        ...base(1),
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'approval',
        message: 'ok?',
      },
      { type: 'run:paused', ...base(2), pendingGateCount: 1, gateIds: ['g1'] },
    ]);
    expect(state?.runStatus).toBe('paused');
    expect(state?.nodeStates.get('gate')).toEqual({ status: 'paused' });
    expect(state?.pendingGates).toEqual([{ gateId: 'g1', nodeId: 'gate', isBudgetGate: false }]);
  });

  const mediaJob = (seq: number, nodeId: string, jobId: string): RunEvent => ({
    type: 'media_job:submitted',
    ...base(seq),
    nodeId,
    jobId,
    provider: 'openai',
    model: 'sora',
    modality: 'video',
    startedAt: TS,
    deadlineAt: '2026-01-01T00:30:00.000Z',
  });

  it('parks an in-flight async media job (paused node + pendingMediaJobs entry) — ADR-0045 §2', () => {
    const state = reconstructCheckpointState([started, mediaJob(1, 'gen', 'job-1')]);
    expect(state?.nodeStates.get('gen')).toEqual({ status: 'paused' }); // suspended, NOT absent → re-attach not re-run
    expect(state?.pendingMediaJobs).toEqual([
      {
        nodeId: 'gen',
        jobId: 'job-1',
        provider: 'openai',
        model: 'sora',
        modality: 'video',
        startedAt: TS,
        deadlineAt: '2026-01-01T00:30:00.000Z',
      },
    ]);
  });

  it("clears the node's media-job entry on its terminal node:completed (nothing to re-attach) — ADR-0045 §2", () => {
    const state = reconstructCheckpointState([
      started,
      mediaJob(1, 'gen', 'job-1'),
      completed(2, 'gen', { handle: 'media://sha256-x' }),
    ]);
    expect(state?.pendingMediaJobs).toEqual([]);
    expect(state?.nodeStates.get('gen')?.status).toBe('completed');
  });

  it('latest media_job:submitted wins for a node (a node-retry re-dispatch replaces the entry) — ADR-0045 §2', () => {
    const state = reconstructCheckpointState([
      started,
      mediaJob(1, 'gen', 'job-old'),
      mediaJob(2, 'gen', 'job-new'),
    ]);
    expect(state?.pendingMediaJobs).toHaveLength(1);
    expect(state?.pendingMediaJobs[0]?.jobId).toBe('job-new');
  });

  it('clears a media-job entry on its terminal node:failed (the failed job leaves nothing to re-attach)', () => {
    const state = reconstructCheckpointState([
      started,
      mediaJob(1, 'gen', 'job-1'),
      {
        type: 'node:failed',
        ...base(2),
        nodeId: 'gen',
        error: { code: 'content_filter', message: 'blocked', retryable: false },
      },
    ]);
    expect(state?.pendingMediaJobs).toEqual([]);
    expect(state?.nodeStates.get('gen')?.status).toBe('failed');
  });

  it('clears a media-job entry on the defensive node:skipped path too (ADR-0045 §2 clear-set)', () => {
    const state = reconstructCheckpointState([
      started,
      mediaJob(1, 'gen', 'job-1'),
      { type: 'node:skipped', ...base(2), nodeId: 'gen', reason: 'upstream_unreachable' },
    ]);
    expect(state?.pendingMediaJobs).toEqual([]);
    expect(state?.nodeStates.get('gen')?.status).toBe('skipped');
  });

  it('a stale/out-of-order media_job:submitted never resurrects an already-settled node (defensive — MJ-2)', () => {
    const state = reconstructCheckpointState([
      started,
      mediaJob(1, 'gen', 'job-1'),
      completed(2, 'gen', { handle: 'media://sha256-x' }),
      mediaJob(3, 'gen', 'job-stale'), // an out-of-order/duplicate submit AFTER the terminal — must be ignored
    ]);
    expect(state?.pendingMediaJobs).toEqual([]); // not re-added
    expect(state?.nodeStates.get('gen')?.status).toBe('completed'); // not re-parked
  });

  it('folds in-flight media jobs across MULTIPLE distinct nodes independently', () => {
    const state = reconstructCheckpointState([
      started,
      mediaJob(1, 'genA', 'job-a'),
      mediaJob(2, 'genB', 'job-b'),
      completed(3, 'genA', { handle: 'media://sha256-a' }), // genA settles; genB stays parked
    ]);
    expect(state?.pendingMediaJobs.map((j) => j.nodeId)).toEqual(['genB']);
    expect(state?.nodeStates.get('genA')?.status).toBe('completed');
    expect(state?.nodeStates.get('genB')?.status).toBe('paused');
  });

  it('keeps isBudgetGate=true across the budget:paused → human_gate:paused pair + restores the cumulative cost — H1/H2', () => {
    // The engine emits budget:paused THEN human_gate:paused with the SAME gateId for a budget gate. The fold
    // must not let the later human_gate:paused downgrade it to a plain human gate — else a resumed REJECTED
    // budget gate would skip the run:failed{budget_exceeded} branch (gated on isBudgetGate) and continue.
    const state = reconstructCheckpointState([
      started,
      {
        type: 'budget:paused',
        ...base(1),
        nodeId: 'n',
        gateId: 'g1',
        spentMicrocents: 900,
        limitMicrocents: 1000,
      },
      {
        type: 'human_gate:paused',
        ...base(2),
        nodeId: 'n',
        gateId: 'g1',
        gateType: 'approval',
        message: 'over budget',
      },
      { type: 'run:paused', ...base(3), pendingGateCount: 1, gateIds: ['g1'] },
    ]);
    expect(state?.runStatus).toBe('paused');
    expect(state?.nodeStates.get('n')).toEqual({ status: 'paused' });
    expect(state?.pendingGates).toEqual([
      { gateId: 'g1', nodeId: 'n', isBudgetGate: true, allowance: { kind: 'legacy_no_allowance' } },
    ]);
    // H2: the durable budget:paused.spentMicrocents restores the running cost (cost:updated is streamed,
    // not persisted), so the re-seeded governor blocks correctly after resume.
    expect(state?.cumulativeCostMicrocents).toBe(900);
  });

  it('carries the gate deadline in BOTH pair orders — including the one the engine never emits (CR-22)', () => {
    // `#settlePaused` always emits `budget:paused` then `human_gate:paused`, so the carry-forward arm in the
    // fold is unreachable from this engine — deleting it leaves all 1343 core tests green, and it is the only
    // uncovered line in `checkpoint.ts`. It is kept because this is a pure fold over DURABLE ROWS, which
    // outlive the code that wrote them; a log from another writer, or a future emitter that reorders the
    // pair, would otherwise silently lose the deadline and the gate would rehydrate with no timer at all —
    // the exact defect `CR-22` closed. Pinned HERE rather than through the engine, because no engine path
    // can produce the second order.
    const gatePaused = {
      type: 'human_gate:paused' as const,
      nodeId: 'n',
      gateId: 'g1',
      gateType: 'approval' as const,
      message: 'over budget',
      timeoutMs: 1000,
      timeoutAction: 'reject' as const,
      expiresAt: '2026-01-01T00:00:01.000Z',
    };
    const budgetPaused = {
      type: 'budget:paused' as const,
      nodeId: 'n',
      gateId: 'g1',
      spentMicrocents: 900,
      limitMicrocents: 1000,
    };
    const expected = [
      {
        gateId: 'g1',
        nodeId: 'n',
        isBudgetGate: true,
        allowance: { kind: 'legacy_no_allowance' },
        expiresAt: '2026-01-01T00:00:01.000Z',
        timeoutAction: 'reject',
        timeoutMs: 1000,
      },
    ];

    // The order the engine emits.
    expect(
      reconstructCheckpointState([
        started,
        { ...budgetPaused, ...base(1) },
        { ...gatePaused, ...base(2) },
        { type: 'run:paused', ...base(3), pendingGateCount: 1, gateIds: ['g1'] },
      ])?.pendingGates,
    ).toEqual(expected);

    // …and the order it does not. The deadline must survive a `budget:paused` arriving SECOND.
    expect(
      reconstructCheckpointState([
        started,
        { ...gatePaused, ...base(1) },
        { ...budgetPaused, ...base(2) },
        { type: 'run:paused', ...base(3), pendingGateCount: 1, gateIds: ['g1'] },
      ])?.pendingGates,
    ).toEqual(expected);
  });

  it('a resumed gate clears the pending gate + records the decision as the node output', () => {
    const state = reconstructCheckpointState([
      started,
      {
        type: 'human_gate:paused',
        ...base(1),
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'approval',
        message: 'ok?',
      },
      {
        type: 'human_gate:resumed',
        ...base(2),
        nodeId: 'gate',
        decision: 'approved',
        decidedBy: 'u1',
      },
    ]);
    expect(state?.pendingGates).toEqual([]);
    expect(state?.resolvedGateIds).toContain('g1'); // moved to resolved → idempotent re-delivery is a no-op
    expect(state?.nodeStates.get('gate')).toEqual({
      status: 'completed',
      output: { decision: 'approved' },
    });
  });

  it('a resumed gate with a payload records the payload as the output', () => {
    const state = reconstructCheckpointState([
      started,
      {
        type: 'human_gate:paused',
        ...base(1),
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'input',
        message: 'value?',
      },
      {
        type: 'human_gate:resumed',
        ...base(2),
        nodeId: 'gate',
        decision: 'input_provided',
        decidedBy: 'u1',
        payload: { x: 7 },
      },
    ]);
    expect(state?.nodeStates.get('gate')).toEqual({ status: 'completed', output: { x: 7 } });
  });

  it('restores running token + cost tallies so a resumed run keeps cumulative totals', () => {
    // Exercises the fold's `cost:updated` arm directly (a defensive branch of the pure function — in a real
    // durable log cost:updated is streamed, NOT persisted; the production resume path rides node:completed,
    // covered by the tests below). Kept to pin the token tally + the cost:updated running-total fold.
    const state = reconstructCheckpointState([
      started,
      {
        type: 'node:completed',
        ...base(1),
        nodeId: 'a',
        output: 'A',
        tokensUsed: { input: 10, output: 5 },
        durationMs: 1,
      },
      {
        type: 'cost:updated',
        ...base(2),
        nodeId: 'a',
        model: 'm',
        inputTokens: 10,
        outputTokens: 5,
        costMicrocents: 700,
        cumulativeCostMicrocents: 700,
      },
      {
        type: 'node:completed',
        ...base(3),
        nodeId: 'b',
        output: 'B',
        tokensUsed: { input: 20, output: 8 },
        durationMs: 1,
      },
      {
        type: 'cost:updated',
        ...base(4),
        nodeId: 'b',
        model: 'm',
        inputTokens: 20,
        outputTokens: 8,
        costMicrocents: 900,
        cumulativeCostMicrocents: 1600,
      },
    ]);
    expect(state?.totalInputTokens).toBe(30);
    expect(state?.totalOutputTokens).toBe(13);
    expect(state?.cumulativeCostMicrocents).toBe(1600); // the last running total, not a re-sum
  });

  it('restores the cumulative cost from a durable node:completed at a PLAIN human-gate checkpoint (cost-event persistence)', () => {
    // The previously-lost path: a budgeted/costed run paused at a plain HUMAN gate (not a budget gate) had
    // no durable cost source (cost:updated is streamed, not persisted) and resumed near 0. The running total
    // now rides node:completed.cumulativeCostMicrocents — a REAL durable log (no cost:updated rows) restores it.
    const state = reconstructCheckpointState([
      started,
      {
        type: 'node:completed',
        ...base(1),
        nodeId: 'agent',
        output: 'answer',
        tokensUsed: { input: 30, output: 13 },
        durationMs: 1,
        cumulativeCostMicrocents: 1600, // the durable snapshot — NO cost:updated in this (real-shaped) log
      },
      {
        type: 'human_gate:paused',
        ...base(2),
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'approval',
        message: 'ok?',
      },
      { type: 'run:paused', ...base(3), pendingGateCount: 1, gateIds: ['g1'] },
    ]);
    expect(state?.runStatus).toBe('paused');
    expect(state?.cumulativeCostMicrocents).toBe(1600); // survives the plain-human-gate resume (was ~0 before)
  });

  it('restores the cumulative from a durable node:failed too (#W15-6)', () => {
    // A node that FAILED can still have spent: a paid media job billed provider-side before the failure, or
    // a provider call that returned usage and then failed downstream. `node:completed` was folded and
    // `node:failed` was not, so a run that failed a node, paused at a gate and resumed came back with a
    // cumulative that had forgotten real spend — handing the cap headroom it did not have.
    const state = reconstructCheckpointState([
      started,
      {
        type: 'node:failed',
        ...base(1),
        nodeId: 'media',
        error: { code: 'provider_unavailable', message: 'boom', retryable: false },
        cumulativeCostMicrocents: 2_400,
      },
      {
        type: 'human_gate:paused',
        ...base(2),
        nodeId: 'gate',
        gateId: 'g1',
        gateType: 'approval',
        message: 'ok?',
      },
      { type: 'run:paused', ...base(3), pendingGateCount: 1, gateIds: ['g1'] },
    ]);
    expect(state?.cumulativeCostMicrocents).toBe(2_400);
  });

  it('reconciles two durable cost sources — a later budget:paused.spentMicrocents above a node:completed snapshot', () => {
    // A node completes (running total 800), then the next node's pre-egress trips a budget gate at a higher
    // running total (900). Both are durable cost sources; the fold must end at the higher value.
    const state = reconstructCheckpointState([
      started,
      {
        type: 'node:completed',
        ...base(1),
        nodeId: 'a',
        output: 'A',
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
        cumulativeCostMicrocents: 800,
      },
      {
        type: 'budget:paused',
        ...base(2),
        nodeId: 'b',
        gateId: 'g1',
        spentMicrocents: 900,
        limitMicrocents: 1000,
      },
      {
        type: 'human_gate:paused',
        ...base(3),
        nodeId: 'b',
        gateId: 'g1',
        gateType: 'approval',
        message: 'over budget',
      },
      { type: 'run:paused', ...base(4), pendingGateCount: 1, gateIds: ['g1'] },
    ]);
    expect(state?.cumulativeCostMicrocents).toBe(900); // the later, higher budget-pause spend wins
  });

  it('never undercounts: a lower node:completed snapshot after a higher budget:paused keeps the higher (Math.max, order-independent)', () => {
    // The fold's monotonic guard: were a node:completed to carry a LOWER running total than a prior
    // budget:paused (the order-independence case), `Math.max` must keep the higher value — a bare assignment
    // would wrongly drop it. Pins that the cost restore can never go backwards.
    const state = reconstructCheckpointState([
      started,
      {
        type: 'budget:paused',
        ...base(1),
        nodeId: 'a',
        gateId: 'g1',
        spentMicrocents: 900,
        limitMicrocents: 1000,
      },
      {
        type: 'node:completed',
        ...base(2),
        nodeId: 'a',
        output: 'A',
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
        cumulativeCostMicrocents: 800, // lower than the prior budget:paused — must NOT lower the cumulative
      },
    ]);
    expect(state?.cumulativeCostMicrocents).toBe(900); // Math.max keeps the higher prior value
  });

  it('folds node:retrying as non-state-bearing — a retry-then-recover ends `completed` (1.S)', () => {
    const state = reconstructCheckpointState([
      started,
      { type: 'node:started', ...base(1), nodeId: 'a', nodeType: 'transform' },
      {
        type: 'node:retrying',
        ...base(2),
        nodeId: 'a',
        attemptNumber: 1,
        error: { code: 'tool_failed', message: 'transient', retryable: true },
        delayMs: 10,
      },
      { type: 'node:started', ...base(3), nodeId: 'a', nodeType: 'transform', attemptNumber: 2 },
      {
        type: 'node:completed',
        ...base(4),
        nodeId: 'a',
        output: 'A',
        tokensUsed: { input: 0, output: 0 },
        durationMs: 1,
        attemptNumber: 2,
      },
    ]);
    // node:retrying is ignored by the fold; the terminal node:completed wins → completed (not failed/limbo).
    expect(state?.nodeStates.get('a')).toEqual({ status: 'completed', output: 'A' });
  });

  it('records a failed node with its typed failure', () => {
    const state = reconstructCheckpointState([
      started,
      {
        type: 'node:failed',
        ...base(1),
        nodeId: 'a',
        error: { code: 'tool_failed', message: 'boom', retryable: false },
      },
    ]);
    expect(state?.nodeStates.get('a')).toEqual({
      status: 'failed',
      error: { code: 'tool_failed', message: 'boom', retryable: false },
    });
  });

  describe('the realized-cost ledger (ADR-0076)', () => {
    /** One settled attempt. `cost` is THIS attempt's delta; `cumulative` is the producer's snapshot after it. */
    const settled = (seq: number, nodeId: string, cost: number, cumulative: number): RunEvent => ({
      type: 'cost:attempt_settled',
      ...base(seq),
      nodeId,
      model: 'claude-opus-4-8',
      attemptNumber: 1,
      inputTokens: 10,
      outputTokens: 5,
      costMicrocents: cost,
      cumulativeCostMicrocents: cumulative,
      priced: true,
    });

    /** A node terminal carrying the durable run-wide snapshot — the OTHER family feeding the same field. */
    const completedAt = (seq: number, nodeId: string, cumulative: number): RunEvent => ({
      type: 'node:completed',
      ...base(seq),
      nodeId,
      output: null,
      tokensUsed: { input: 0, output: 0 },
      durationMs: 1,
      cumulativeCostMicrocents: cumulative,
    });

    it('folds a late accounting receipt after a marked completed run without reopening it', () => {
      const state = reconstructCheckpointState([
        started,
        { type: 'run:admission_contract', ...base(1), version: 2 },
        {
          type: 'run:completed',
          ...base(2),
          outputs: {},
          totalTokensUsed: { input: 0, output: 0 },
          totalCostMicrocents: 0,
          durationMs: 1,
        },
        settled(3, 'a', 400, 400),
      ]);
      expect(state?.runStatus).toBe('completed');
      expect(state?.lastSequenceNumber).toBe(3);
      expect(state?.cumulativeCostMicrocents).toBe(400);
    });

    it('restores from the attempt events, taking the highest absolute cumulative', () => {
      const state = reconstructCheckpointState([
        started,
        settled(1, 'a', 400, 400),
        settled(2, 'a', 600, 1_000),
      ]);
      expect(state?.cumulativeCostMicrocents).toBe(1_000);
    });

    it('does NOT double-count a node snapshot against the attempts it already covers', () => {
      // A completed node's snapshot ALREADY contains its attempts. This pins that the snapshot is MAXED in,
      // never added: `acc.cumulativeCostMicrocents += event.cumulativeCostMicrocents` on the `node:completed`
      // arm restores 2_000 for a run that spent 1_000, and this test reddens on it.
      //
      // **What it does NOT pin, stated rather than implied.** Replacing the attempt arm's `Math.max` with
      // `+= event.costMicrocents` leaves this — and every other test here — green, because on a WELL-FORMED
      // log the two folds are equivalent: a node's attempts always carry a lower `sequenceNumber` than its
      // own terminal, so the delta is summed exactly once before the snapshot maxes over it. `Math.max` is
      // chosen for robustness (it needs no assumption about ordering or about an event being folded once) and
      // for matching the sibling arms, not because a fixture can tell them apart. No honest test can, so none
      // is written; the mutation that WOULD close the gap is a log with a node terminal ordered before the
      // attempts it covers, which the engine does not produce.
      const state = reconstructCheckpointState([
        started,
        settled(1, 'a', 400, 400),
        settled(2, 'a', 600, 1_000),
        completedAt(3, 'a', 1_000),
      ]);
      expect(state?.cumulativeCostMicrocents).toBe(1_000);
    });

    it('is ORDER-INDEPENDENT, which a last-wins read of the event snapshot is not', () => {
      // Concurrent events under a `fan_out` have no canonical `seq` order, so the LOWER seq can carry the
      // HIGHER cumulative. Last-wins would restore 400 here and hand 600 back to the cap as headroom.
      const state = reconstructCheckpointState([
        started,
        settled(1, 'a', 600, 1_000),
        settled(2, 'b', 400, 400),
      ]);
      expect(state?.cumulativeCostMicrocents).toBe(1_000);
    });

    it('restores the HIGHER total when a crash landed mid-loop, past the last node terminal', () => {
      // The motivating scenario, and the one that killed the max-of-two-families design. Node `a` is a MEDIA
      // node: it writes a 1_000 snapshot and emits no attempt row at all. Node `b` then makes two paid calls
      // and the process dies before its terminal. Summing attempts into a separate accumulator gives 800,
      // `max(1_000, 800)` gives 1_000, and node b's 800 vanishes — a resume would spend it again, which is
      // the exact bug the ledger exists to close. Maxing over ABSOLUTE cumulatives gives 1_800.
      const state = reconstructCheckpointState([
        started,
        completedAt(1, 'a', 1_000),
        settled(2, 'b', 500, 1_500),
        settled(3, 'b', 300, 1_800),
      ]);
      expect(state?.cumulativeCostMicrocents).toBe(1_800);
    });

    it('a stale budget:paused cannot CLOBBER a higher ledger total', () => {
      // `budget:paused.spentMicrocents` is captured at the pre-egress check and the event is emitted much
      // later, after the outcome propagates. Under a `fan_out` a sibling attempt settles a HIGHER cumulative
      // in that window — and this arm used to ASSIGN, handing the resumed cap headroom for money already
      // spent. Latent before the ledger, because node boundaries are rare; the ledger writes per attempt.
      const state = reconstructCheckpointState([
        started,
        settled(1, 'a', 5_000, 5_000),
        {
          type: 'budget:paused',
          ...base(2),
          nodeId: 'b',
          spentMicrocents: 3_000,
          limitMicrocents: 10_000,
          gateId: 'g1',
        },
      ]);
      expect(state?.cumulativeCostMicrocents).toBe(5_000);
    });

    it('keeps realized and conservative money apart', () => {
      const state = reconstructCheckpointState([
        started,
        settled(1, 'a', 400, 400),
        {
          type: 'budget:estimate_committed',
          ...base(2),
          nodeId: 'a',
          model: 'claude-opus-4-8',
          estimateMicrocents: 900,
          cumulativeConservativeMicrocents: 900,
        },
      ]);
      expect(state?.cumulativeCostMicrocents).toBe(400);
      expect(state?.conservativeCostMicrocents).toBe(900);
    });
  });
});

describe('nodeDispatches — ADR-0086 §4 folded from the durable log', () => {
  const nodeStarted = (seq: number, nodeId: string, attemptNumber?: number): RunEvent => ({
    type: 'node:started',
    ...base(seq),
    nodeId,
    nodeType: 'transform',
    ...(attemptNumber === undefined ? {} : { attemptNumber }),
  });
  const retrying = (seq: number, nodeId: string): RunEvent => ({
    type: 'node:retrying',
    ...base(seq),
    nodeId,
    attemptNumber: 2,
    error: { code: 'provider_unavailable', message: 'flaky', retryable: true },
    delayMs: 1,
  });

  it('counts one per `node:started`, including every re-dispatch', () => {
    // **The mechanism ADR-0086 §4 is entirely about, and it had no coverage at all.** No in-memory counter
    // can carry this cap: ADR-0040 defines two `attemptNumber` families that "do not join", and ADR-0080
    // records that `retryCount` resets on a crash-resume and again on a budget approval. A durable event
    // does not reset — which is only true if the fold really counts every one of them.
    const state = reconstructCheckpointState([
      started,
      nodeStarted(1, 'a'),
      completed(2, 'a', null),
      nodeStarted(3, 'b'),
      nodeStarted(4, 'b', 2), // a re-dispatch: its own event, its own dispatch
      nodeStarted(5, 'b', 3),
    ]);
    expect(state?.nodeDispatches).toBe(4);
  });

  it('does NOT count `node:retrying` — a retry emits its own `node:started`', () => {
    // Counting both would double every retry, which for a cap of 500 halves it silently.
    const state = reconstructCheckpointState([
      started,
      nodeStarted(1, 'a'),
      retrying(2, 'a'),
      nodeStarted(3, 'a', 2),
    ]);
    expect(state?.nodeDispatches).toBe(2);
  });

  it('is zero for a run with no dispatches', () => {
    expect(reconstructCheckpointState([started])?.nodeDispatches).toBe(0);
  });
});

describe('createInMemoryCheckpointer', () => {
  it('loads reconstructed state from an InMemoryRunStore event log', async () => {
    const store = new InMemoryRunStore();
    await store.persistEvent(started);
    await store.persistEvent(completed(1, 'a', 'A'));
    const cp = createInMemoryCheckpointer(store);
    const state = await cp.load('r1');
    expect(state?.runStatus).toBe('running');
    expect(state?.nodeStates.get('a')).toEqual({ status: 'completed', output: 'A' });
  });

  it('returns undefined for an unknown run', async () => {
    const cp = createInMemoryCheckpointer(new InMemoryRunStore());
    expect(await cp.load('nope')).toBeUndefined();
  });

  it('returns undefined for an opaque (non-in-memory) store — a custom store supplies its own', async () => {
    const opaque = {
      resolveWorkflowId: () => Promise.resolve('x'),
      persistEvent: () => Promise.resolve(),
      listInterruptedRuns: () => Promise.resolve([]),
      readWorkflowSnapshot: () => Promise.resolve(undefined),
    };
    const cp = createInMemoryCheckpointer(opaque);
    expect(await cp.load('r1')).toBeUndefined();
  });
});

describe('the fold carries what the run was ADMITTED with (ADR-0083 §5)', () => {
  it('reconstructs `admittedInputs` and `executionMode` from run:started', () => {
    // `run:started` is the authoritative record — the ordered durable log — and the fold already read this
    // event, so carrying these needs no new port and no new persisted state. A resume verifies the caller's
    // copies against them rather than trusting what it was handed.
    const state = reconstructCheckpointState([
      {
        type: 'run:started',
        ...base(0),
        workflowId: '00000000-0000-4000-8000-000000000001',
        inputs: { topic: 'the report', count: 3 },
        executionMode: 'cloud',
      },
    ]);

    expect(state?.admittedInputs).toEqual({ topic: 'the report', count: 3 });
    expect(state?.executionMode).toBe('cloud');
  });

  it('a `secret` input comes back MASKED, because it was never in the log', () => {
    // The event masks at emit time, so there is no credential to fold. What survives is the slot's
    // reference — which is what §6 says a resume can verify, and all it can verify.
    const state = reconstructCheckpointState([
      {
        type: 'run:started',
        ...base(0),
        workflowId: '00000000-0000-4000-8000-000000000001',
        inputs: { api_key: { secret: true, ref: 'inputs.api_key' } },
        executionMode: 'local',
      },
    ]);

    expect(state?.admittedInputs).toEqual({ api_key: { secret: true, ref: 'inputs.api_key' } });
    // A review removed the assertion that used to sit here — `not.toContain('hunter2')`, where `'hunter2'`
    // appeared nowhere in the test, the fixture or the event. It could not fail, and the `toEqual` above
    // already pins the whole value. The honest version of the same worry lives one layer up, where the
    // engine masks at emit: `resume-identity.test.ts` seeds a real value through `resumeFromCheckpoint` and
    // asserts the persisted log does not contain it.
  });
});

describe('authority-witnessed optional-amount companions', () => {
  const quoted = AllowanceQuoteResultSchema.parse({
    kind: 'quoted',
    quote: {
      amount: { kind: 'representable', microcents: 10 },
      provenance: {
        version: 1,
        route: 'text',
        calls: 1,
        attempts: 2,
        entries: [
          {
            index: 0,
            model: 'offline',
            provider: 'openai',
            endpoint: 'custom',
            attempts: 2,
            estimate: {
              kind: 'priced',
              microcents: 5,
              basis: {
                inputTokensEstimate: 2,
                outputTokensReservation: 3,
                inputRateKind: 'non_cached',
                inputPerMtokMicrocents: 1000000,
                outputPerMtokMicrocents: 1000000,
                media: [],
              },
              unpricedModalities: [],
            },
          },
        ],
      },
      excludedEntries: [],
    },
  });
  function history(amountFirst: boolean): RunEvent[] {
    const rows: RunEvent[] = [];
    const append = (fields: Readonly<Record<string, unknown>>): void => {
      rows.push(RunEventSchema.parse({ ...base(rows.length), ...fields }));
    };
    append(started);
    const allowance = { kind: 'frozen', quote: quoted };
    append({
      type: 'budget:authorization',
      nodeId: 'agent',
      gateId: 'bg',
      authorization: {
        state: 'paused',
        allowance,
        spentMicrocents: 2,
        limitMicrocents: 1,
      },
    });
    append({
      type: 'human_gate:paused',
      nodeId: 'human',
      gateId: 'hg',
      gateType: 'approval',
      message: 'ordinary',
    });
    append({
      type: 'budget:authorization',
      nodeId: 'agent',
      gateId: 'bg',
      authorization: {
        state: 'decided',
        allowance,
        decision: 'approved',
        decidedBy: 'offline',
        approvedAmountMicrocents: 10,
      },
    });
    for (const withAmount of [amountFirst, !amountFirst]) {
      append({
        type: 'human_gate:resumed',
        nodeId: 'agent',
        gateId: 'bg',
        decision: 'approved',
        decidedBy: 'offline',
        ...(withAmount ? { approvedAmountMicrocents: 10 } : {}),
      });
      if (rows.length === 5) append(completed(rows.length, 'agent', { real: 'artifact' }));
    }
    return rows;
  }
  for (const amountFirst of [false, true]) {
    it(`checkpoint retains real output and ordinary sibling (amountFirst=${amountFirst})`, () => {
      const state = reconstructCheckpointState(history(amountFirst));
      expect(state?.nodeStates.get('agent')).toMatchObject({
        status: 'completed',
        output: { real: 'artifact' },
      });
      expect(state?.resolvedGateIds).toContain('bg');
      expect(state?.pendingGates).toMatchObject([{ gateId: 'hg', isBudgetGate: false }]);
    });
    it(`reference discovery preserves unrelated pending work (amountFirst=${amountFirst})`, async () => {
      const store = new InMemoryRunStore();
      const rows = history(amountFirst);
      for (const event of rows) await store.persistEvent(event);
      await store.persistEvent({ ...started, runId: 'unrelated' });
      await store.persistEvent(
        RunEventSchema.parse({
          ...base(1),
          runId: 'unrelated',
          type: 'human_gate:paused',
          nodeId: 'other-human',
          gateId: 'other-gate',
          gateType: 'input',
          message: 'other',
        }),
      );
      const discovered = new Map(
        (await store.listInterruptedRuns()).map((run) => [run.runId, run]),
      );
      expect(discovered.size).toBe(2);
      expect(discovered.get('r1')).toMatchObject({ resumable: true, lastSequenceNumber: 6 });
      expect(discovered.get('unrelated')).toMatchObject({ resumable: true, lastSequenceNumber: 1 });
    });
  }
});

describe('marked text dispatch suspension replay (ADR-0196)', () => {
  const marker: RunEvent = { ...base(1), type: 'run:admission_contract', version: 2 };
  const block: RunEvent = {
    ...base(3),
    type: 'run:dispatch_blocked',
    reason: 'route_changed',
    nodes: [{ nodeId: 'summary', nextAttemptNumber: 1 }],
  };
  const release = (disposition: 'continue' | 'abandon'): RunEvent => ({
    ...base(4),
    type: 'run:dispatch_released',
    blockedSequenceNumber: 3,
    disposition,
  });
  const cancelled: RunEvent = { ...base(5), type: 'run:cancelled' };
  const partial = [started, marker, completed(2, 'input', { notes: 'book notes' }), block];

  it('reconstructs the exact hold, pausing without a fake node gate or media job', () => {
    const cp = reconstructCheckpointState(partial);
    expect(cp).toMatchObject({
      catalogAdmissionVersion: 2,
      runStatus: 'paused',
      pendingDispatchHold: block,
      completedNodeIds: ['input'],
      pendingGates: [],
      pendingMediaJobs: [],
    });
    expect(cp?.nodeStates.get('input')?.output).toEqual({ notes: 'book notes' });
    expect(cp?.nodeStates.has('summary')).toBe(false);
  });

  it('refuses a held retry without its prior entered attempt and retry announcement', () => {
    const fabricated = {
      ...block,
      nodes: [{ nodeId: 'summary', nextAttemptNumber: 2 }],
    };
    expect(() => reconstructCheckpointState([...partial.slice(0, -1), fabricated])).toThrow(
      CorruptRunEventError,
    );
    const entered: RunEvent = {
      ...base(3),
      type: 'node:started',
      nodeId: 'summary',
      nodeType: 'agent',
    };
    for (const candidate of [block, fabricated])
      expect(() =>
        reconstructCheckpointState([
          ...partial.slice(0, -1),
          entered,
          { ...candidate, sequenceNumber: 4 },
        ]),
      ).toThrow(CorruptRunEventError);
  });

  it('clears the exact hold on continue, retaining settled outputs', () => {
    const cp = reconstructCheckpointState([...partial, release('continue')]);
    expect(cp?.pendingDispatchHold).toBeUndefined();
    expect(cp?.runStatus).toBe('running');
    expect(cp?.completedNodeIds).toEqual(['input']);
    expect(cp?.releasedDispatchBasis).toEqual([
      {
        nodeId: 'summary',
        nextAttemptNumber: 1,
        blockedSequenceNumber: 3,
        releasedSequenceNumber: 4,
      },
    ]);
    const next: RunEvent = {
      ...base(5),
      type: 'node:started',
      nodeId: 'summary',
      nodeType: 'agent',
      attemptNumber: 1,
    };
    expect(
      reconstructCheckpointState([...partial, release('continue'), next])?.releasedDispatchBasis,
    ).toBeUndefined();
  });

  it('refuses orphaned abandon release and accepts its completed terminal cancellation', () => {
    expect(() => reconstructCheckpointState([...partial, release('abandon')])).toThrow(
      CorruptRunEventError,
    );
    expect(reconstructCheckpointState([...partial, release('abandon'), cancelled])).toMatchObject({
      runStatus: 'cancelled',
      completedNodeIds: ['input'],
    });
  });

  it('preserves the genuine sibling gate and its original deadline', () => {
    const gate: RunEvent = {
      ...base(2),
      type: 'human_gate:paused',
      nodeId: 'review',
      gateId: 'review-gate',
      gateType: 'review',
      message: 'Review',
      timeoutMs: 500,
      timeoutAction: 'reject',
      expiresAt: '2026-01-01T00:00:00.500Z',
    };
    const cp = reconstructCheckpointState([started, marker, gate, block, release('continue')]);
    expect(cp?.pendingDispatchHold).toBeUndefined();
    expect(cp?.runStatus).toBe('paused');
    expect(cp?.pendingGates).toMatchObject([
      { nodeId: 'review', gateId: 'review-gate', expiresAt: '2026-01-01T00:00:00.500Z' },
    ]);
  });
});

it('preserves logical first-start and durable dispatch accounting through a blocked retry', () => {
  const marker: RunEvent = { ...base(1), type: 'run:admission_contract', version: 2 };
  const first: RunEvent = {
    ...base(2),
    type: 'node:started',
    nodeId: 'summary',
    nodeType: 'agent',
    attemptNumber: 1,
  };
  const retry = RunEventSchema.parse({
    ...base(3),
    type: 'node:retrying',
    nodeId: 'summary',
    attemptNumber: 1,
    error: { code: 'provider_unavailable', message: 'Offline', retryable: true },
    delayMs: 100,
  });
  const deadlineAt = '2026-01-01T00:00:02.000Z';
  const held: RunEvent = {
    ...base(4),
    type: 'run:dispatch_blocked',
    reason: 'catalog_unavailable',
    nodes: [{ nodeId: 'summary', nextAttemptNumber: 2, deadlineAt }],
  };
  const release: RunEvent = {
    ...base(5),
    type: 'run:dispatch_released',
    blockedSequenceNumber: 4,
    disposition: 'continue',
  };
  const prefix = [started, marker, first, retry, held, release];
  const before = reconstructCheckpointState(prefix);
  expect(before?.nodeDispatches).toBe(1);
  expect(before?.releasedDispatchBasis).toMatchObject([
    { nodeId: 'summary', nextAttemptNumber: 2, deadlineAt },
  ]);
  expect(before?.nodeLifeClocks.get('summary')).toEqual({
    kind: 'valid',
    startedAtMs: Date.parse(TS),
  });
  const next: RunEvent = {
    ...base(6),
    timestamp: '2026-01-01T00:00:01.000Z',
    type: 'node:started',
    nodeId: 'summary',
    nodeType: 'agent',
    attemptNumber: 2,
  };
  const after = reconstructCheckpointState([...prefix, next]);
  expect(after?.nodeDispatches).toBe(2);
  expect(after?.releasedDispatchBasis).toBeUndefined();
  expect(after?.nodeLifeClocks.get('summary')).toEqual({
    kind: 'valid',
    startedAtMs: Date.parse(TS),
  });
});
