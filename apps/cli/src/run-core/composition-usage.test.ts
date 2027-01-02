import { RunEventSchema } from '@relavium/shared';
import { expect, it } from 'vitest';
import { displayWidth } from '../render/tui/viewport.js';
import { CompositionPrompts } from './composition-prompts.js';
import { childCharges, ChildProgressTracker } from './composition-usage.js';

const timestamp = '2026-12-30T10:00:00.000Z';
const invocation = { producerId: 'one', ordinal: 1, dispatchId: 'a', round: 0, chainAttempt: 1 };
const call = { nodeId: 'n', model: 'm', invocation };
const pending = { type: 'cost:usage_pending', ...call };
const paid = {
  type: 'cost:attempt_settled',
  ...call,
  attemptNumber: 1,
  inputTokens: 1,
  outputTokens: 1,
  priced: true,
  costMicrocents: 30,
  cumulativeCostMicrocents: 30,
};
const coverage = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };
const interrupted = {
  type: 'cost:usage_disposition',
  ...call,
  disposition: { kind: 'incomplete', evidence: { kind: 'missing', reason: 'interrupted' } },
};
function display() {
  const view = new CompositionPrompts({ prompt: () => Promise.resolve(null) });
  let shown: readonly string[] = [];
  view.attach((rows) => {
    shown = rows;
  });
  const tracker = new ChildProgressTracker('a');
  function send(sequenceNumber: number, row: Readonly<Record<string, unknown>>) {
    const progress = tracker.observe(
      RunEventSchema.parse({ runId: 'a', timestamp, sequenceNumber, ...row }),
    );
    if (progress) view.report(progress);
    return shown.join(' ');
  }
  return { view, send, tracker, summary: () => shown.join(' '), rows: () => shown };
}

it('waits for the owner acknowledgement before replacing an interrupted child receipt', () => {
  const { send } = display();
  send(0, { type: 'cost:coverage_started', basis: 'complete' });
  const waiting = send(1, pending);
  expect(waiting).toContain('1 usage pending');
  expect(waiting).not.toContain('$');
  expect(send(1, pending)).toBe(waiting);
  const unknown = send(2, { ...interrupted, receiptPending: true });
  expect(unknown).toContain('usage unknown for 1 call');
  expect(unknown).not.toContain('$');
  expect(send(3, { ...paid, type: 'cost:updated' })).toBe(unknown);
  expect(send(4, { ...paid, usageCoverage: coverage })).toBe(unknown);
  expect(send(5, { ...paid, nodeId: 'another' })).toBe(unknown);
  expect(send(99, { ...paid, runId: 'b' })).toBe(unknown);
  const settled = send(6, paid);
  expect(settled).toContain('$0.0000003');
  expect(settled).not.toContain('unknown');
  expect(send(7, { ...paid, cumulativeCostMicrocents: 100 })).toBe(settled);
});

it('keeps the high-water amount while counting a later unpriced call once', () => {
  const { send } = display();
  const next = { ...invocation, dispatchId: 'b', ordinal: 2 };
  send(0, { type: 'cost:coverage_started', basis: 'complete' });
  send(1, pending);
  send(2, { ...pending, invocation: next });
  const earlier = send(3, { ...paid, cumulativeUnpricedCalls: 1 });
  expect(earlier).toContain('1 usage pending');
  const reported = send(4, {
    ...paid,
    invocation: next,
    priced: false,
    costMicrocents: 0,
    cumulativeCostMicrocents: 0,
    cumulativeUnpricedCalls: 1,
  });
  expect(reported).toContain('$0.0000003');
  expect(reported).toContain('price unknown for 1 call');
  expect(reported).not.toContain('pending');
});

it('fits complete usage and price warnings into the 68-column Home rail', () => {
  const { view, rows, summary } = display();
  view.report({
    runId: 'abcdef12-3456',
    status: 'waiting',
    warning: true,
    paid: 1,
    coverage: { unverified: true, pendingInvocations: 12, unknownCalls: 340 },
    unpricedCalls: 5,
  });
  for (const row of rows()) expect(displayWidth(row)).toBeLessThanOrEqual(68);
  for (const fact of [
    'Est. $0.00000001 recorded',
    'usage unverified',
    '12 usage pending',
    'usage unknown for 340 calls',
    'price unknown for 5 calls',
    'budget warnings 1',
    'abcdef12 waiting',
  ])
    expect(rows().some((row) => row.includes(fact))).toBe(true);
  expect(summary()).toContain('1 waiting');
});

it('retains inherited gaps and replaces each child with its latest checkpoint', () => {
  const { tracker, view, send, summary } = display();
  const first = {
    lastSequenceNumber: 4,
    cumulativeCostMicrocents: 30,
    cumulativeUnpricedCalls: 1,
    usageCoverage: {
      coverage: { ...coverage, unknownCalls: 1 },
      started: true,
      highWater: 1,
      models: [],
    },
  };
  tracker.restore(first, true);
  const next = { ...invocation, producerId: 'new', ordinal: 2 };
  const waiting = send(5, { ...pending, invocation: next });
  expect(waiting).toContain('1 waiting');
  expect(waiting).toContain('1 usage pending');
  expect(waiting).toContain('usage unknown for 1 call');
  expect(waiting).toContain('price unknown for 1 call');
  send(6, { ...paid, invocation: next, cumulativeCostMicrocents: 60 });
  const final = {
    runId: 'a',
    status: 'completed' as const,
    ...childCharges({ ...first, cumulativeCostMicrocents: 60 }),
  };
  view.report(final);
  view.report(final);
  view.report({ runId: 'b', status: 'failed', paid: 30, coverage });
  expect(summary()).toContain('1 done');
  expect(summary()).toContain('1 stopped');
  expect(summary()).toContain('$0.0000009');
  expect(summary()).toContain('usage unknown for 1 call');
  expect(summary()).toContain('price unknown for 1 call');
  expect(summary()).not.toContain('pending');
  view.report({ runId: 'c', status: 'completed', paid: Number.MAX_SAFE_INTEGER, coverage });
  expect(summary()).toContain('see history');
});
