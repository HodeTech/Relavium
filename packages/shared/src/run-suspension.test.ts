import { expect, it } from 'vitest';
import { AllowanceQuoteResultSchema } from './budget-authorization.js';
import { RunEventSchema, type RunEvent } from './run-event.js';
import { RunSuspensionReducer, RunSuspensionCorruptionError } from './run-suspension.js';
const RUN = 'offline-run';
const TS = '2026-10-03T00:00:00.000Z';
const RETRY_DEADLINE = '2026-10-03T00:00:02.000Z';
let seq = 0;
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
const allowance = { kind: 'frozen', quote: quoted };
const deadline = { timeoutMs: 500, timeoutAction: 'reject', expiresAt: '2026-10-03T00:00:00.500Z' };
function row(input: Record<string, unknown>): RunEvent {
  return RunEventSchema.parse({ timestamp: TS, sequenceNumber: seq++, runId: RUN, ...input });
}
function paused(gateId = 'g1', nodeId = 'agent', patch: Record<string, unknown> = {}): RunEvent {
  return row({
    type: 'budget:authorization',
    gateId,
    nodeId,
    authorization: { state: 'paused', allowance, spentMicrocents: 2, limitMicrocents: 1, ...patch },
  });
}
function decided(gateId = 'g1', nodeId = 'agent', patch: Record<string, unknown> = {}): RunEvent {
  return row({
    type: 'budget:authorization',
    gateId,
    nodeId,
    authorization: {
      state: 'decided',
      allowance,
      decision: 'approved',
      decidedBy: 'offline',
      approvedAmountMicrocents: 10,
      ...patch,
    },
  });
}
function humanPause(
  gateId = 'g1',
  nodeId = 'agent',
  patch: Record<string, unknown> = {},
): RunEvent {
  return row({
    type: 'human_gate:paused',
    gateId,
    nodeId,
    gateType: 'approval',
    message: 'offline',
    ...patch,
  });
}
function budgetPause(
  gateId = 'g1',
  nodeId = 'agent',
  patch: Record<string, unknown> = {},
): RunEvent {
  return row({
    type: 'budget:paused',
    gateId,
    nodeId,
    spentMicrocents: 2,
    limitMicrocents: 1,
    ...patch,
  });
}
function resume(
  gateId: string | undefined = 'g1',
  nodeId = 'agent',
  patch: Record<string, unknown> = {},
): RunEvent {
  return row({
    type: 'human_gate:resumed',
    ...(gateId === undefined ? {} : { gateId }),
    nodeId,
    decision: 'approved',
    decidedBy: 'offline',
    ...patch,
  });
}
function legacyResume(nodeId = 'agent', patch: Record<string, unknown> = {}): RunEvent {
  return row({
    type: 'human_gate:resumed',
    nodeId,
    decision: 'approved',
    decidedBy: 'offline',
    ...patch,
  });
}
function completed(nodeId = 'agent'): RunEvent {
  return row({
    type: 'node:completed',
    nodeId,
    output: { real: 'artifact' },
    tokensUsed: { input: 1, output: 1 },
    costMicrocents: 1,
    durationMs: 1,
  });
}
function fold(events: readonly RunEvent[]): RunSuspensionReducer {
  const r = new RunSuspensionReducer();
  for (const e of events) r.apply(e);
  return r;
}
function corruption(events: readonly RunEvent[], code: string): void {
  try {
    fold(events);
    throw new Error('expected corrupt log refusal');
  } catch (error) {
    expect(error).toBeInstanceOf(RunSuspensionCorruptionError);
    if (!(error instanceof RunSuspensionCorruptionError)) throw error;
    expect(error.code).toBe(code);
    expect(error.message).not.toContain('PRIVATE');
  }
}
it('authority pause alone restores scalar quote and exact absolute deadline', () => {
  const r = fold([paused('g1', 'agent', deadline)]);
  expect(r.pendingGates(RUN)).toMatchObject([
    { nodeId: 'agent', gateId: 'g1', isBudgetGate: true, allowance, ...deadline },
  ]);
  expect(r.isResumable(RUN)).toBe(true);
  expect(Object.isFrozen(r.pendingGates(RUN))).toBe(true);
  expect(Object.isFrozen(r.pendingGates(RUN)[0])).toBe(true);
});
it('absent deadlines remain absent', () => {
  expect(fold([paused()]).pendingGates(RUN)[0]).not.toHaveProperty('expiresAt');
});
it('matching paused companions preserve authority values and do not downgrade budget identity', () => {
  const r = fold([
    paused('g1', 'agent', deadline),
    budgetPause('g1', 'agent', { allowanceQuote: quoted }),
    humanPause('g1', 'agent', { ...deadline, allowanceQuote: quoted }),
  ]);
  expect(r.pendingGates(RUN)).toMatchObject([{ isBudgetGate: true, allowance, ...deadline }]);
});
it('same approval-type ordinary gate remains ordinary', () => {
  expect(fold([humanPause('ordinary')]).pendingGates(RUN)).toMatchObject([{ isBudgetGate: false }]);
});
for (const decision of ['approved', 'rejected'] as const)
  it(`authority ${decision} alone resolves without a fabricated output`, () => {
    const r = new RunSuspensionReducer();
    const effect = r.apply(
      decided(
        'g1',
        'agent',
        decision === 'rejected' ? { decision, approvedAmountMicrocents: undefined } : {},
      ),
    );
    expect(effect).toMatchObject({ kind: 'budget_decided', decision });
    expect(effect).not.toHaveProperty('output');
    expect(r.pendingGates(RUN)).toEqual([]);
    expect(r.resolvedGateIds(RUN)).toEqual(['g1']);
    expect(r.budgetRejections(RUN)).toHaveLength(decision === 'rejected' ? 1 : 0);
  });
it('matching authority and companions cannot resolve a later gate', () => {
  const pause = paused(),
    decision = decided(),
    companion = resume('g1', 'agent', { allowanceQuote: quoted, approvedAmountMicrocents: 10 });
  const r = fold([pause, decision, companion, paused('g2')]);
  for (const e of [
    pause,
    decision,
    companion,
    budgetPause('g1', 'agent', { allowanceQuote: quoted }),
    humanPause('g1'),
  ])
    expect(r.apply(e)).toBeUndefined();
  expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'g2' }]);
  expect(r.pendingGates(RUN)).toHaveLength(1);
});
it('identified historical duplicates after a real node terminal produce no node transition', () => {
  const pause = paused(),
    decision = decided(),
    companion = resume();
  const r = fold([pause, decision, companion, completed()]);
  for (const e of [pause, decision, companion, humanPause(), budgetPause()])
    expect(r.apply(e)).toBeUndefined();
  expect(r.pendingGates(RUN)).toEqual([]);
});
it('an identified first authority copy matching an already-resolved legacy decision is historical', () => {
  const r = fold([budgetPause(), humanPause(), resume(), completed()]);
  const e = decided('g1', 'agent', {
    allowance: { kind: 'legacy_no_allowance' },
    approvedAmountMicrocents: undefined,
  });
  expect(r.apply(e)).toBeUndefined();
  expect(r.pendingGates(RUN)).toEqual([]);
});
it('three parallel gates retain independent budget and ordinary identities', () => {
  const r = fold([
    paused('g1', 'one'),
    paused('g2', 'two'),
    humanPause('g3', 'three'),
    decided('g1', 'one'),
    resume('g1', 'one'),
  ]);
  expect(r.pendingGates(RUN)).toMatchObject([
    { gateId: 'g2', isBudgetGate: true },
    { gateId: 'g3', isBudgetGate: false },
  ]);
  expect(r.isResumable(RUN)).toBe(true);
});
it('ordinary sibling remains discoverable after a budget decision and each companion', () => {
  const r = fold([paused(), humanPause('h', 'human')]);
  r.apply(decided());
  expect(r.isResumable(RUN)).toBe(true);
  r.apply(resume());
  expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'h', isBudgetGate: false }]);
  expect(r.isResumable(RUN)).toBe(true);
});
it('legacy missing key resolves exactly the currently outstanding gate at its sequence position', () => {
  const r = fold([budgetPause('g1'), legacyResume(), budgetPause('g2')]);
  expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'g2' }]);
  expect(r.resolvedGateIds(RUN)).toEqual(['g1']);
});
it('legacy missing key does not search already-resolved historical gates', () => {
  corruption([budgetPause(), resume(), legacyResume()], 'legacy_gate_join_missing');
});
it('legacy missing key with no outstanding match refuses', () => {
  corruption([legacyResume()], 'legacy_gate_join_missing');
});
it('legacy missing key with multiple outstanding matches refuses', () => {
  corruption([humanPause('g1'), humanPause('g2'), legacyResume()], 'legacy_gate_join_ambiguous');
});
it('legacy joining is isolated by node and run', () => {
  const r = fold([humanPause('g1', 'one'), humanPause('g2', 'two'), legacyResume('one')]);
  expect(r.pendingGates(RUN)).toMatchObject([{ nodeId: 'two' }]);
  r.apply(
    row({
      type: 'human_gate:paused',
      runId: 'other',
      nodeId: 'one',
      gateId: 'g1',
      gateType: 'approval',
      message: 'offline',
    }),
  );
  expect(r.pendingGates('other')).toHaveLength(1);
});
it('gate id reuse on another node refuses before matching a convenient history', () => {
  corruption(
    [paused('PRIVATE-gate', 'one'), paused('PRIVATE-gate', 'two')],
    'gate_identity_conflict',
  );
});
it('identified wrong-node decision refuses', () => {
  corruption([paused(), resume('g1', 'different')], 'gate_identity_conflict');
});
it('identified unknown gate refuses', () => {
  corruption([paused(), resume('missing')], 'legacy_gate_join_missing');
});
for (const patch of [{ spentMicrocents: 3 }, { limitMicrocents: 3 }] as const)
  it(`conflicting money companion ${Object.keys(patch)[0]} refuses`, () => {
    corruption([paused(), budgetPause('g1', 'agent', patch)], 'gate_state_conflict');
  });
it('conflicting quote companion refuses', () => {
  if (quoted.kind !== 'quoted') throw new Error('expected quote');
  const changed = {
    ...quoted,
    quote: { ...quoted.quote, amount: { kind: 'representable', microcents: 11 } },
  };
  corruption(
    [paused(), budgetPause('g1', 'agent', { allowanceQuote: changed })],
    'gate_state_conflict',
  );
});
for (const patch of [
  { timeoutMs: 501 },
  { timeoutAction: 'approve' },
  { expiresAt: '2026-10-03T00:00:00.501Z' },
])
  it(`conflicting deadline ${Object.keys(patch)[0]} refuses`, () => {
    corruption(
      [paused('g1', 'agent', deadline), humanPause('g1', 'agent', { ...deadline, ...patch })],
      'gate_state_conflict',
    );
  });
it('contradictory persisted authoritative decisions refuse', () => {
  corruption(
    [
      paused(),
      decided(),
      decided('g1', 'agent', { decision: 'rejected', approvedAmountMicrocents: undefined }),
    ],
    'gate_state_conflict',
  );
});
for (const patch of [
  { decision: 'rejected' },
  { decidedBy: 'another' },
  { approvedAmountMicrocents: 9 },
  { payload: { private: 'PRIVATE' } },
])
  it(`conflicting budget decision companion ${Object.keys(patch)[0]} refuses`, () => {
    corruption([paused(), decided(), resume('g1', 'agent', patch)], 'gate_state_conflict');
  });
for (const identified of [false, true])
  it(`historical budget input is rejection, without output or payload (identified=${identified})`, () => {
    const r = fold([budgetPause(), humanPause('sibling', 'human')]);
    const input = identified
      ? resume('g1', 'agent', { decision: 'input_provided', payload: { private: 'PRIVATE' } })
      : legacyResume('agent', { decision: 'input_provided', payload: { private: 'PRIVATE' } });
    expect(r.apply(input)).toMatchObject({ kind: 'budget_decided', decision: 'rejected' });
    expect(r.budgetRejections(RUN)).toEqual([{ nodeId: 'agent', gateId: 'g1' }]);
    expect(r.resolvedGateIds(RUN)).toEqual(['g1']);
    expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'sibling' }]);
    if (identified) expect(r.apply(input)).toBeUndefined();
  });
for (const basis of ['native_frozen', 'native_legacy', 'companion_frozen'] as const)
  it(`budget input still refuses on a ${basis} gate`, () => {
    const pause =
      basis === 'native_frozen'
        ? paused()
        : basis === 'native_legacy'
          ? paused('g1', 'agent', { allowance: { kind: 'legacy_no_allowance' } })
          : budgetPause('g1', 'agent', { allowanceQuote: quoted });
    corruption(
      [pause, resume('g1', 'agent', { decision: 'input_provided', payload: 'PRIVATE' })],
      'gate_state_conflict',
    );
  });
for (const legacy of [false, true])
  for (const authorityFirst of [false, true])
    for (const matching of [false, true])
      it(`companion amount is checked in both orders (legacy=${legacy}, authorityFirst=${authorityFirst}, matching=${matching})`, () => {
        const p = legacy ? budgetPause() : paused();
        const a = legacy
          ? decided('g1', 'agent', {
              allowance: { kind: 'legacy_no_allowance' },
              approvedAmountMicrocents: undefined,
            })
          : decided();
        const c = resume('g1', 'agent', {
          approvedAmountMicrocents: matching ? (legacy ? undefined : 10) : 999,
        });
        const events = [p, ...(authorityFirst ? [a, c] : [c, a])];
        if (!matching) corruption(events, 'gate_state_conflict');
        else {
          const r = fold(events);
          expect(r.pendingGates(RUN)).toEqual([]);
          expect(r.budgetRejections(RUN)).toEqual([]);
        }
      });
it('legacy rejection is retained as a fatal budget cause while ordinary sibling remains resumable', () => {
  const r = fold([
    budgetPause(),
    humanPause('sibling', 'human'),
    legacyResume('agent', { decision: 'rejected' }),
  ]);
  expect(r.budgetRejections(RUN)).toEqual([{ nodeId: 'agent', gateId: 'g1' }]);
  expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'sibling' }]);
  expect(r.isResumable(RUN)).toBe(true);
});
it('lets a private rejection settle despite another pending question', () => {
  const { start, marker } = markedDispatchRows();
  const r = fold([
    start,
    marker,
    { ...humanPause('sibling', 'human'), sequenceNumber: 2 },
    { ...paused(), sequenceNumber: 3 },
    {
      ...decided('g1', 'agent', { decision: 'rejected', approvedAmountMicrocents: undefined }),
      sequenceNumber: 4,
    },
  ]);
  expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'sibling' }]);
  expect(r.isResumable(RUN)).toBe(false);
});
it('ordinary payload and rejection preserve their human transition without budget fatality', () => {
  const r = fold([humanPause()]);
  expect(
    r.apply(legacyResume('agent', { decision: 'rejected', payload: { answer: 'human' } })),
  ).toMatchObject({ kind: 'human_decided', event: { payload: { answer: 'human' } } });
  expect(r.budgetRejections(RUN)).toEqual([]);
});
it('matching legacy companions with actual key-order-different payloads are idempotent', () => {
  const r = fold([humanPause(), resume('g1', 'agent', { payload: { a: 1, b: 2 } }), completed()]);
  expect(r.apply(resume('g1', 'agent', { payload: { b: 2, a: 1 } }))).toBeUndefined();
});
for (const amountFirst of [false, true]) {
  it(`a decided authority witnesses optional-amount duplicates after completion (amountFirst=${amountFirst})`, () => {
    const companions = [amountFirst, !amountFirst].map((withAmount) =>
      resume('g1', 'agent', withAmount ? { approvedAmountMicrocents: 10 } : {}),
    );
    const r = fold([paused(), humanPause('sibling', 'human'), decided()]);
    const first = companions[0];
    const second = companions[1];
    if (first === undefined || second === undefined) throw new Error('missing companion fixture');
    expect(r.apply(first)).toBeUndefined();
    r.apply(completed());
    expect(r.apply(second)).toBeUndefined();
    expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'sibling', isBudgetGate: false }]);
    expect(r.budgetRejections(RUN)).toEqual([]);
  });
  it(`without a decided authority optional-amount duplicates remain corrupt (amountFirst=${amountFirst})`, () => {
    corruption(
      [
        paused(),
        ...[amountFirst, !amountFirst].map((withAmount) =>
          resume('g1', 'agent', withAmount ? { approvedAmountMicrocents: 10 } : {}),
        ),
      ],
      'gate_state_conflict',
    );
  });
  for (const patch of [
    { approvedAmountMicrocents: 999 },
    { decidedBy: 'another-user' },
    { decision: 'rejected' },
    { payload: { private: 'PRIVATE' } },
  ]) {
    it(`a decided authority still refuses conflicting duplicate ${Object.keys(patch)[0]} (amountFirst=${amountFirst})`, () => {
      const matching = resume('g1', 'agent', amountFirst ? { approvedAmountMicrocents: 10 } : {});
      const contradictory = resume('g1', 'agent', {
        ...(!amountFirst ? { approvedAmountMicrocents: 10 } : {}),
        ...patch,
      });
      corruption(
        [paused(), decided(), matching, completed(), contradictory],
        'gate_state_conflict',
      );
    });
  }
}
it('a node terminal retires its suspension without reopening on a delayed pause companion', () => {
  const r = fold([paused(), completed()]);
  expect(r.pendingGates(RUN)).toEqual([]);
  expect(r.apply(humanPause())).toBeUndefined();
});
it('terminal runs are never discovered as resumable', () => {
  const r = fold([paused(), row({ type: 'run:cancelled', durationMs: 1 })]);
  expect(r.isResumable(RUN)).toBe(false);
});
it('pending media is discovered and cleared only for its own node terminal', () => {
  const r = fold([
    row({
      type: 'media_job:submitted',
      nodeId: 'image',
      jobId: 'offline-job',
      provider: 'openai',
      model: 'offline',
      modality: 'image',
      startedAt: TS,
      deadlineAt: '2026-10-03T00:01:00.000Z',
      units: 2,
      acceptedCostMicrocents: 10,
    }),
    completed('other'),
  ]);
  expect(r.isResumable(RUN)).toBe(true);
  expect(r.pendingMediaJobs(RUN)).toHaveLength(1);
  r.apply(completed('image'));
  expect(r.isResumable(RUN)).toBe(false);
});

it.each(['node:completed', 'node:failed', 'node:skipped'])(
  'keeps a recovered %s until the interrupted sibling has matching evidence',
  (type) => {
    const request = {
      nodeId: 'writer',
      model: 'offline',
      invocation: {
        producerId: 'first',
        ordinal: 1,
        dispatchId: 'work',
        round: 0,
        chainAttempt: 1,
      },
    };
    const r = fold([
      row({ type: 'cost:usage_pending', ...request }),
      row({
        type: 'media_job:submitted',
        nodeId: 'image',
        jobId: 'offline-job',
        provider: 'openai',
        model: 'offline',
        modality: 'image',
        startedAt: TS,
        deadlineAt: '2026-10-03T00:01:00.000Z',
      }),
      type === 'node:completed'
        ? completed('image')
        : type === 'node:failed'
          ? row({
              type,
              nodeId: 'image',
              error: { code: 'run_timeout', message: 'expired', retryable: false },
            })
          : row({ type, nodeId: 'image', reason: 'branch_not_taken' }),
    ]);
    expect(r.pendingMediaJobs(RUN)).toEqual([]);
    expect(r.isResumable(RUN)).toBe(true);
    const refusal = {
      type: 'cost:usage_disposition',
      ...request,
      disposition: { kind: 'not_invoked', reason: 'cancelled' },
    };
    r.apply(row({ ...refusal, model: 'other' }));
    expect(r.isResumable(RUN)).toBe(true);
    r.apply(row(refusal));
    expect(r.isResumable(RUN)).toBe(false);
  },
);

it('an authoritative absence of deadline cannot acquire a deadline from a companion', () => {
  corruption([paused(), humanPause('g1', 'agent', deadline)], 'gate_state_conflict');
});
it('an authoritative decision preserves the existing absolute deadline rather than removing it', () => {
  corruption([paused('g1', 'agent', deadline), decided()], 'gate_state_conflict');
});
it('an authoritative pause cannot remove a legacy companion deadline', () => {
  corruption([humanPause('g1', 'agent', deadline), paused()], 'gate_state_conflict');
});
it('persisted JSON round trips normalize absent scalar optional keys before matching companions', () => {
  if (quoted.kind !== 'quoted') throw new Error('expected quote');
  const first = quoted.quote.provenance.entries[0];
  if (first === undefined || first.estimate.kind === 'scoped_route')
    throw new Error('expected model estimate');
  const withAbsentOptions = {
    kind: 'quoted',
    quote: {
      ...quoted.quote,
      provenance: {
        ...quoted.quote.provenance,
        entries: [
          {
            ...first,
            estimate: {
              ...first.estimate,
              basis: { ...first.estimate.basis, contextTierAboveTokens: undefined },
            },
          },
        ],
      },
    },
  };
  const pause = paused('g1', 'agent', {
    allowance: { kind: 'frozen', quote: withAbsentOptions },
    timeoutMs: undefined,
    timeoutAction: undefined,
    expiresAt: undefined,
  });
  const raw: unknown = JSON.parse(JSON.stringify(pause));
  const persisted = RunEventSchema.parse(raw);
  const r = fold([pause]);
  expect(r.apply(persisted)).toBeUndefined();
  expect(r.apply(budgetPause('g1', 'agent', { allowanceQuote: quoted }))).toMatchObject({
    kind: 'paused',
  });
});

for (const terminal of ['node:completed', 'node:failed', 'node:skipped'] as const)
  it(`a delayed media submission cannot resurrect ${terminal}`, () => {
    const end =
      terminal === 'node:completed'
        ? completed('image')
        : terminal === 'node:failed'
          ? row({
              type: terminal,
              nodeId: 'image',
              error: { code: 'internal', message: 'offline', retryable: false },
            })
          : row({ type: terminal, nodeId: 'image', reason: 'branch_not_taken' });
    const submit = row({
      type: 'media_job:submitted',
      nodeId: 'image',
      jobId: 'offline-job',
      provider: 'openai',
      model: 'offline',
      modality: 'image',
      startedAt: TS,
      deadlineAt: '2026-10-03T00:01:00.000Z',
    });
    const r = fold([submit, end]);
    r.apply(submit);
    expect(r.pendingMediaJobs(RUN)).toEqual([]);
    expect(r.isResumable(RUN)).toBe(false);
  });
it('a previously unknown gate cannot pause a terminal node', () => {
  corruption([completed(), paused('unrecorded')], 'gate_state_conflict');
});
it('a previously unknown authority decision cannot alter a terminal node', () => {
  corruption([completed(), decided('unrecorded')], 'gate_state_conflict');
});
for (const legacy of [false, true])
  it(`a rejected budget node cannot acquire a delayed media suspension (legacy=${legacy})`, () => {
    const end = legacy
      ? resume('g1', 'agent', { decision: 'rejected' })
      : decided('g1', 'agent', { decision: 'rejected', approvedAmountMicrocents: undefined });
    const r = fold([legacy ? budgetPause() : paused(), humanPause('sibling', 'human'), end]);
    r.apply(
      row({
        type: 'media_job:submitted',
        nodeId: 'agent',
        jobId: 'offline-job',
        provider: 'openai',
        model: 'offline',
        modality: 'image',
        startedAt: TS,
        deadlineAt: '2026-10-03T00:01:00.000Z',
      }),
    );
    expect(r.pendingMediaJobs(RUN)).toEqual([]);
    expect(r.pendingGates(RUN)).toMatchObject([{ gateId: 'sibling' }]);
  });

function markedDispatchRows(): {
  readonly start: RunEvent;
  readonly marker: RunEvent;
  readonly block: RunEvent;
  readonly release: (
    disposition: 'continue' | 'abandon',
    blockedSequenceNumber?: number,
  ) => RunEvent;
  readonly cancelled: RunEvent;
} {
  const start = row({
    sequenceNumber: 0,
    type: 'run:started',
    workflowId: '00000000-0000-4000-8000-000000000001',
    inputs: {},
    executionMode: 'local',
  });
  const marker = row({ sequenceNumber: 1, type: 'run:admission_contract', version: 2 });
  const block = row({
    sequenceNumber: 2,
    type: 'run:dispatch_blocked',
    reason: 'catalog_unavailable',
    nodes: [{ nodeId: 'agent', nextAttemptNumber: 1 }],
  });
  return {
    start,
    marker,
    block,
    release: (disposition, blockedSequenceNumber = 2) =>
      row({
        sequenceNumber: 3,
        type: 'run:dispatch_released',
        blockedSequenceNumber,
        disposition,
      }),
    cancelled: row({ sequenceNumber: 4, type: 'run:cancelled' }),
  };
}

it('recognizes a real v2 dispatch hold without synthetic gate or media jobs', () => {
  const { start, marker, block, release } = markedDispatchRows();
  const reducer = fold([start, marker, block]);
  expect(reducer.pendingDispatchHold(RUN)).toEqual(block);
  expect(reducer.pendingGates(RUN)).toEqual([]);
  expect(reducer.pendingMediaJobs(RUN)).toEqual([]);
  expect(reducer.isResumable(RUN)).toBe(true);
  reducer.apply(release('continue'));
  expect(reducer.pendingDispatchHold(RUN)).toBeUndefined();
  expect(reducer.releasedDispatchBasis(RUN)).toEqual([
    {
      nodeId: 'agent',
      nextAttemptNumber: 1,
      blockedSequenceNumber: 2,
      releasedSequenceNumber: 3,
    },
  ]);
  expect(reducer.isResumable(RUN)).toBe(true);
  reducer.apply(
    row({ sequenceNumber: 4, type: 'node:started', nodeId: 'agent', nodeType: 'agent' }),
  );
  expect(reducer.releasedDispatchBasis(RUN)).toEqual([]);
  expect(reducer.isResumable(RUN)).toBe(false);
});

it.each([2, 3])(
  'reuses a v%i start only with its exact final non-invocation evidence',
  (version) => {
    const { start } = markedDispatchRows();
    const marker = row({ type: 'run:admission_contract', version, sequenceNumber: 1 });
    const entry = row({
      type: 'node:started',
      nodeId: 'agent',
      nodeType: 'agent',
      sequenceNumber: 2,
    });
    const request = {
      nodeId: 'agent',
      model: 'offline',
      invocation: {
        producerId: 'first',
        ordinal: 1,
        dispatchId: 'work',
        round: 0,
        chainAttempt: 1,
      },
    };
    const pending = row({ ...request, type: 'cost:usage_pending', sequenceNumber: 3 });
    const disposition = (kind: string, reason: string, model = 'offline') =>
      row({
        ...request,
        type: 'cost:usage_disposition',
        model,
        sequenceNumber: 4,
        disposition: { kind, reason },
      });
    const hold = (startedSequenceNumber = 2) =>
      row({
        type: 'run:dispatch_blocked',
        sequenceNumber: 5,
        reason: 'authority_changed',
        nodes: [{ nodeId: 'agent', nextAttemptNumber: 1, startedSequenceNumber }],
      });
    const release = row({
      type: 'run:dispatch_released',
      sequenceNumber: 6,
      blockedSequenceNumber: 5,
      disposition: 'continue',
    });
    const prefix = [start, marker, entry, pending];
    const unsent = disposition('not_invoked', 'credentials');
    corruption([...prefix, hold()], 'dispatch_hold_conflict');
    corruption(
      [...prefix, disposition('official_refusal', 'pre_content_refusal'), hold()],
      'dispatch_hold_conflict',
    );
    corruption([...prefix, unsent, hold(1)], 'dispatch_hold_conflict');
    corruption(
      [...prefix, disposition('not_invoked', 'credentials', 'other'), hold()],
      'dispatch_hold_conflict',
    );
    expect(fold([start, marker, entry, hold(), release]).unsafeReleasedDispatch(RUN)).toBe(false);
    const split = [
      start,
      marker,
      row({
        type: 'run:dispatch_blocked',
        sequenceNumber: 2,
        reason: 'authority_changed',
        nodes: [
          { nodeId: 'agent', nextAttemptNumber: 1 },
          { nodeId: 'sibling', nextAttemptNumber: 1 },
        ],
      }),
      { ...release, sequenceNumber: 3, blockedSequenceNumber: 2 },
      { ...entry, sequenceNumber: 4 },
    ];
    const open = fold(split);
    expect(open.unsafeReleasedDispatch(RUN)).toBe(true);
    open.apply({ ...pending, sequenceNumber: 5 });
    open.apply({ ...disposition('official_refusal', 'pre_content_refusal'), sequenceNumber: 6 });
    expect(open.unsafeReleasedDispatch(RUN)).toBe(true);
    expect(open.releasedDispatchBasis(RUN)).toMatchObject([{ nodeId: 'sibling' }]);
    const resumed = [...prefix, unsent, hold(), release];
    const reducer = fold(resumed);
    expect(reducer.releasedDispatchBasis(RUN)).toMatchObject([
      { startedSequenceNumber: 2, nextAttemptNumber: 1 },
    ]);
    expect(reducer.unsafeReleasedDispatch(RUN)).toBe(false);
    corruption([...resumed, { ...entry, sequenceNumber: 7 }], 'dispatch_hold_conflict');
    reducer.apply({ ...pending, sequenceNumber: 7 });
    expect(reducer.unsafeReleasedDispatch(RUN)).toBe(true);
  },
);

it('refuses an unmarked, v1, or future version dispatch suspension', () => {
  const { start, block } = markedDispatchRows();
  corruption([start, block], 'dispatch_hold_conflict');
  for (const version of [1, 4])
    corruption(
      [start, row({ sequenceNumber: 1, type: 'run:admission_contract', version }), block],
      'dispatch_hold_conflict',
    );
});

it('requires the exact same dispatch transitions when a reviewed child parks', () => {
  const { start, block, release, cancelled } = markedDispatchRows();
  const prefix = [
    start,
    row({ sequenceNumber: 1, type: 'run:admission_contract', version: 3 }),
    block,
  ];
  expect(fold(prefix).pendingDispatchHold(RUN)).toMatchObject({ sequenceNumber: 2 });
  expect(fold([...prefix, release('continue')]).pendingDispatchHold(RUN)).toBeUndefined();
  corruption([...prefix, cancelled], 'dispatch_hold_conflict');
  corruption([...prefix, release('continue', 1)], 'dispatch_hold_conflict');
});
it('refuses repeated holds, wrong release identity, release without hold, and progression while held', () => {
  const { start, marker, block, release, cancelled } = markedDispatchRows();
  const prefix = [start, marker, block];
  for (const event of [
    { ...block, sequenceNumber: 3 },
    release('continue', 1),
    cancelled,
    { ...completed(), sequenceNumber: 3 },
    { ...humanPause(), sequenceNumber: 3 },
  ])
    corruption([...prefix, event], 'dispatch_hold_conflict');
  corruption([start, marker, release('continue')], 'dispatch_hold_conflict');
  corruption(
    [...prefix, release('continue'), { ...release('continue'), sequenceNumber: 4 }],
    'dispatch_hold_conflict',
  );
});

it('requires abandonment to settle cancellation as its next durable event', () => {
  const { start, marker, block, release, cancelled } = markedDispatchRows();
  const reducer = fold([start, marker, block, release('abandon')]);
  expect(() => reducer.assertReplayComplete(RUN)).toThrow(RunSuspensionCorruptionError);
  expect(() => reducer.isResumable(RUN)).toThrow(RunSuspensionCorruptionError);
  corruption(
    [start, marker, block, release('abandon'), { ...completed(), sequenceNumber: 4 }],
    'dispatch_hold_conflict',
  );
  reducer.apply(cancelled);
  expect(reducer.isResumable(RUN)).toBe(false);
  expect(reducer.pendingDispatchHold(RUN)).toBeUndefined();
});

it('keeps existing pending gates while holding separately runnable work', () => {
  const { start, marker, block } = markedDispatchRows();
  const gate = { ...humanPause('g1', 'review'), sequenceNumber: 2 };
  const held = { ...block, sequenceNumber: 3 };
  const reducer = fold([start, marker, gate, held]);
  expect(reducer.pendingGates(RUN)).toMatchObject([{ nodeId: 'review', gateId: 'g1' }]);
  expect(reducer.pendingDispatchHold(RUN)).toEqual(held);
  expect(reducer.isResumable(RUN)).toBe(true);
});

it('refuses duplicate hold nodes, completed nodes, or still-parked nodes', () => {
  const { start, marker, block } = markedDispatchRows();
  const duplicate = row({
    sequenceNumber: 2,
    type: 'run:dispatch_blocked',
    reason: 'authority_changed',
    nodes: [
      { nodeId: 'agent', nextAttemptNumber: 1 },
      { nodeId: 'agent', nextAttemptNumber: 1 },
    ],
  });
  corruption([start, marker, duplicate], 'dispatch_hold_conflict');
  for (const exclusive of [completed(), humanPause()])
    corruption(
      [start, marker, { ...exclusive, sequenceNumber: 2 }, { ...block, sequenceNumber: 3 }],
      'dispatch_hold_conflict',
    );
});

function retryWitness(nodeId: string): readonly RunEvent[] {
  return [
    row({ sequenceNumber: 2, type: 'node:started', nodeId, nodeType: 'agent' }),
    row({
      sequenceNumber: 3,
      type: 'node:retrying',
      nodeId,
      attemptNumber: 1,
      error: { code: 'provider_unavailable', message: 'offline', retryable: true },
      delayMs: 100,
    }),
  ];
}

it('requires an exact prior agent-start and retry witness before holding a later attempt', () => {
  const { start, marker, block } = markedDispatchRows();
  const held = (nextAttemptNumber: number, deadlineAt?: string): RunEvent =>
    row({
      sequenceNumber: 5,
      type: 'run:dispatch_blocked',
      reason: 'catalog_unavailable',
      nodes: [
        { nodeId: 'agent', nextAttemptNumber, ...(deadlineAt === undefined ? {} : { deadlineAt }) },
      ],
    });
  const witness = retryWitness('agent');
  corruption([start, marker, held(2, RETRY_DEADLINE)], 'dispatch_hold_conflict');
  corruption([start, marker, ...witness.slice(0, 1), held(2)], 'dispatch_hold_conflict');
  corruption([start, marker, ...witness.slice(0, 1), held(1)], 'dispatch_hold_conflict');
  corruption([start, marker, held(1, RETRY_DEADLINE)], 'dispatch_hold_conflict');
  corruption([start, marker, ...witness, held(3, RETRY_DEADLINE)], 'dispatch_hold_conflict');
  corruption([start, marker, ...witness, held(2, TS)], 'dispatch_hold_conflict');
  corruption(
    [
      start,
      marker,
      ...witness,
      row({
        sequenceNumber: 4,
        type: 'node:started',
        nodeId: 'agent',
        nodeType: 'agent',
        attemptNumber: 2,
      }),
      held(2),
    ],
    'dispatch_hold_conflict',
  );
  expect(
    fold([start, marker, ...witness, held(2, RETRY_DEADLINE)]).pendingDispatchHold(RUN),
  ).toBeDefined();
  expect(fold([start, marker, block]).pendingDispatchHold(RUN)).toBeDefined();
});

it('does not reset a previously released attempt or original deadline on reblock or dispatch', () => {
  const { start, marker, release } = markedDispatchRows();
  const held = row({
    sequenceNumber: 4,
    type: 'run:dispatch_blocked',
    reason: 'catalog_unavailable',
    nodes: [{ nodeId: 'agent', nextAttemptNumber: 2, deadlineAt: RETRY_DEADLINE }],
  });
  const prefix = [
    start,
    marker,
    ...retryWitness('agent'),
    held,
    { ...release('continue', 4), sequenceNumber: 5 },
  ];
  for (const node of [
    { nodeId: 'agent', nextAttemptNumber: 1 },
    { nodeId: 'agent', nextAttemptNumber: 2 },
    { nodeId: 'agent', nextAttemptNumber: 2, deadlineAt: '2026-10-03T00:00:01.000Z' },
  ])
    corruption(
      [
        ...prefix,
        row({
          sequenceNumber: 6,
          type: 'run:dispatch_blocked',
          reason: 'route_changed',
          nodes: [node],
        }),
      ],
      'dispatch_hold_conflict',
    );
  corruption(
    [
      ...prefix,
      row({
        sequenceNumber: 6,
        type: 'node:started',
        nodeId: 'agent',
        nodeType: 'agent',
        attemptNumber: 1,
      }),
    ],
    'dispatch_hold_conflict',
  );
  const r = fold([...prefix, { ...held, sequenceNumber: 6 }]);
  expect(r.pendingDispatchHold(RUN)).toBeDefined();
  r.apply({ ...release('continue', 6), sequenceNumber: 7 });
  expect(r.releasedDispatchBasis(RUN)).toEqual([
    {
      nodeId: 'agent',
      nextAttemptNumber: 2,
      deadlineAt: RETRY_DEADLINE,
      blockedSequenceNumber: 6,
      releasedSequenceNumber: 7,
    },
  ]);
  r.apply(
    row({
      sequenceNumber: 8,
      type: 'node:started',
      nodeId: 'agent',
      nodeType: 'agent',
      attemptNumber: 2,
    }),
  );
  expect(r.releasedDispatchBasis(RUN)).toEqual([]);
  r.apply(
    row({
      sequenceNumber: 9,
      type: 'node:retrying',
      nodeId: 'agent',
      attemptNumber: 2,
      error: { code: 'provider_unavailable', message: 'offline', retryable: true },
      delayMs: 100,
    }),
  );
  expect(() =>
    r.apply(
      row({
        sequenceNumber: 10,
        type: 'run:dispatch_blocked',
        reason: 'catalog_unavailable',
        nodes: [{ nodeId: 'agent', nextAttemptNumber: 3, deadlineAt: '2026-10-03T00:00:03.000Z' }],
      }),
    ),
  ).toThrow(RunSuspensionCorruptionError);
});

it('retains independent released attempts until each corresponding node is started or settled', () => {
  const { start, marker, release } = markedDispatchRows();
  const held = row({
    sequenceNumber: 4,
    type: 'run:dispatch_blocked',
    reason: 'authority_changed',
    nodes: [
      { nodeId: 'agent', nextAttemptNumber: 1 },
      { nodeId: 'other', nextAttemptNumber: 2, deadlineAt: RETRY_DEADLINE },
    ],
  });
  const r = fold([
    start,
    marker,
    ...retryWitness('other'),
    held,
    { ...release('continue', 4), sequenceNumber: 5 },
  ]);
  r.apply({ ...completed('agent'), sequenceNumber: 6 });
  expect(r.releasedDispatchBasis(RUN)).toMatchObject([
    { nodeId: 'other', nextAttemptNumber: 2, deadlineAt: RETRY_DEADLINE },
  ]);
  expect(r.isResumable(RUN)).toBe(true);
  r.apply(row({ sequenceNumber: 7, type: 'run:cancelled' }));
  expect(r.releasedDispatchBasis(RUN)).toEqual([]);
  expect(r.isResumable(RUN)).toBe(false);
});

it('does not alter sibling paid-job evidence while holding or releasing separate runnable work', () => {
  const { start, marker, block, release } = markedDispatchRows();
  const job = row({
    sequenceNumber: 2,
    type: 'media_job:submitted',
    nodeId: 'media',
    jobId: 'offline-job',
    provider: 'openai',
    model: 'offline',
    modality: 'image',
    startedAt: TS,
    deadlineAt: '2026-10-03T00:01:00.000Z',
    units: 2,
    acceptedCostMicrocents: 10,
  });
  const reducer = fold([start, marker, job, { ...block, sequenceNumber: 3 }]);
  expect(reducer.pendingMediaJobs(RUN)).toEqual([job]);
  reducer.apply({ ...release('continue', 3), sequenceNumber: 4 });
  expect(reducer.pendingMediaJobs(RUN)).toEqual([job]);
});

it('owns the blocked node evidence rather than aliasing caller-owned event objects', () => {
  const { start, marker, block, release } = markedDispatchRows();
  if (block.type !== 'run:dispatch_blocked') throw new Error('invalid test fixture');
  const reducer = fold([start, marker, block]);
  block.nodes.splice(0);
  const observed = reducer.pendingDispatchHold(RUN);
  observed?.nodes.splice(0);
  reducer.apply(release('continue'));
  expect(reducer.releasedDispatchBasis(RUN)).toMatchObject([
    { nodeId: 'agent', nextAttemptNumber: 1 },
  ]);
});

it('replays an ordinary retry of a transform in a marked history', () => {
  const { start, marker } = markedDispatchRows();
  const reducer = fold([
    start,
    marker,
    row({ sequenceNumber: 2, type: 'node:started', nodeId: 'transform', nodeType: 'transform' }),
    row({
      sequenceNumber: 3,
      type: 'node:retrying',
      nodeId: 'transform',
      attemptNumber: 1,
      error: { code: 'internal', message: 'temporary failure', retryable: true },
      delayMs: 1,
    }),
    row({
      sequenceNumber: 4,
      type: 'node:started',
      nodeId: 'transform',
      nodeType: 'transform',
      attemptNumber: 2,
    }),
  ]);
  expect(reducer.pendingDispatchHold(RUN)).toBeUndefined();
});

it.each([2, 3])('re-enters exactly once after a matching v%s budget decision pair', (version) => {
  const { start } = markedDispatchRows();
  const marker = row({ type: 'run:admission_contract', version, sequenceNumber: 1 });
  const begin = row({
    type: 'node:started',
    nodeType: 'agent',
    nodeId: 'agent',
    sequenceNumber: 2,
  });
  const before = [
    start,
    marker,
    begin,
    { ...paused(), sequenceNumber: 3 },
    { ...decided(), sequenceNumber: 4 },
  ];
  const companion = { ...resume(), sequenceNumber: 5 };
  const again = { ...begin, sequenceNumber: 6 };
  expect(fold([...before, again]).pendingGates(RUN)).toEqual([]);
  expect(fold([...before, companion, again]).pendingGates(RUN)).toEqual([]);
  corruption(
    [
      ...before,
      companion,
      again,
      { ...companion, sequenceNumber: 7 },
      { ...again, sequenceNumber: 8 },
    ],
    'dispatch_hold_conflict',
  );
});

it.each([2, 3])(
  'accepts one final late disposition for the original v%s request and keeps the run terminal',
  (version) => {
    const { start, cancelled } = markedDispatchRows();
    const request = {
      nodeId: 'writer',
      model: 'offline',
      invocation: {
        producerId: 'first',
        ordinal: 1,
        dispatchId: 'work',
        round: 0,
        chainAttempt: 1,
      },
    };
    const disposition = {
      kind: 'incomplete',
      evidence: { kind: 'missing', reason: 'interrupted' },
    };
    const prefix = [
      start,
      row({ type: 'run:admission_contract', version, sequenceNumber: 1 }),
      row({ ...request, type: 'cost:usage_pending', sequenceNumber: 2 }),
      row({
        ...request,
        type: 'cost:usage_disposition',
        disposition,
        receiptPending: true,
        sequenceNumber: 3,
      }),
      cancelled,
    ];
    const last = row({
      ...request,
      type: 'cost:usage_disposition',
      disposition,
      sequenceNumber: 5,
    });
    expect(fold([...prefix, last]).isResumable(RUN)).toBe(false);
    corruption(
      [
        ...prefix,
        row({
          ...request,
          type: 'cost:usage_disposition',
          model: 'another',
          disposition,
          sequenceNumber: 5,
        }),
      ],
      'dispatch_hold_conflict',
    );
    corruption([...prefix, last, { ...last, sequenceNumber: 6 }], 'dispatch_hold_conflict');
    corruption([...prefix, last, { ...completed(), sequenceNumber: 6 }], 'dispatch_hold_conflict');
  },
);
