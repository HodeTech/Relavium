import { describe, expect, it } from 'vitest';

import type { WorkflowAttemptEvidence } from '@relavium/shared';
import { defineWorkflowDeliverable, type WorkflowDelivery } from './deliverable.js';

const operationId = 'revision-2-task-3-attempt-1';
const expected = {
  kind: 'review',
  operationId,
  scope: 'parser',
  required: ['read-a', 'read-b'],
} as const;
const report = {
  scope: 'parser',
  examined: ['read-b', 'read-a'],
  conclusion: { kind: 'no-findings', basis: 'Both parsers reject empty input.' },
  uncertainty: ['No Windows test.'],
  omissions: [],
};
const evidence: WorkflowAttemptEvidence = {
  stage: 'generation',
  send: 'received',
  stopReason: 'stop',
  delivery: 'structured',
};
const receipts = expected.required.map((evidenceId) => ({
  operationId,
  evidenceId,
  current: true,
}));
const completed: WorkflowDelivery = { operationId, status: 'completed', evidence, output: report };
const review = defineWorkflowDeliverable(expected);
function assess(change: Partial<WorkflowDelivery> = {}) {
  return review?.assess({ ...completed, ...change }, receipts);
}

describe('pre-dispatch deliverables (MVP-12 3I.1)', () => {
  it('snapshots the scope and requires independent current inspection for every item', () => {
    const required = [...expected.required];
    const contract = defineWorkflowDeliverable({ ...expected, required });
    required.pop();
    expect(contract?.assess(completed)).toEqual({ usable: false, outcome: 'unsupported' });
    expect(contract?.assess(completed, receipts.slice(0, 1))).toEqual({
      usable: false,
      outcome: 'unsupported',
    });
    expect(contract?.assess(completed, receipts)).toEqual({ usable: true, outcome: 'no-findings' });
  });

  it('refuses ambiguous or oversized assignments before dispatch', () => {
    for (const required of [
      [],
      ['a', 'a'],
      [' '],
      ['a'.repeat(129)],
      Array.from({ length: 501 }, (_, i) => String(i)),
    ]) {
      expect(defineWorkflowDeliverable({ ...expected, required })).toBeUndefined();
    }
    expect(
      defineWorkflowDeliverable({
        ...expected,
        required: Array.from({ length: 500 }, (_, i) => String(i)),
      }),
    ).toBeDefined();
    expect(defineWorkflowDeliverable({ ...expected, scope: 'a'.repeat(128) })).toBeDefined();
    expect(defineWorkflowDeliverable({ ...expected, operationId: '' })).toBeUndefined();
  });

  it('keeps a confirmed finding usable when usage is unknown and returns no report content', () => {
    const conclusion = {
      kind: 'findings',
      items: [{ evidenceId: 'read-a', detail: 'private observation' }],
    };
    const usageCoverage = { unverified: true, pendingInvocations: 0, unknownCalls: 1 };
    expect(
      assess({ output: { ...report, conclusion }, evidence: { ...evidence, usageCoverage } }),
    ).toEqual({ usable: true, outcome: 'findings' });
  });

  it('does not use stale, unrelated, repeated or model-supplied receipts as proof', () => {
    for (const wrong of [
      receipts.map((r) => ({ ...r, current: false })),
      [...receipts, { operationId, evidenceId: 'read-b', current: false }],
      [...receipts, ...receipts],
      receipts.map((r) => ({ ...r, operationId: 'earlier' })),
      receipts.map((r) => ({ ...r, evidenceId: 'read-a' })),
    ])
      expect(review?.assess(completed, wrong)).toEqual({ usable: false, outcome: 'unsupported' });
    expect(review?.assess({ ...completed, output: { ...report, receipts } })).toEqual({
      usable: false,
      outcome: 'malformed',
    });
    expect(assess({ operationId: 'earlier' })).toEqual({ usable: false, outcome: 'unconfirmed' });
  });

  it.each([
    { scope: 'other' },
    { examined: ['read-a'] },
    { examined: ['read-a', 'read-c'] },
    { omissions: ['read-b'], examined: ['read-a'] },
    { conclusion: { kind: 'findings', items: [{ evidenceId: 'read-c', detail: 'unsupported' }] } },
  ])('holds gaps even when the report shape is valid (%#)', (change) => {
    expect(assess({ output: { ...report, ...change } })).toEqual({
      usable: false,
      outcome: 'unsupported',
    });
  });

  it.each([
    {},
    { ...report, examined: ['read-a', 'read-a'] },
    { ...report, uncertainty: undefined },
    { ...report, omissions: undefined },
    { ...report, conclusion: { kind: 'no-findings', basis: ' ' } },
    { ...report, conclusion: { kind: 'findings', items: [] } },
    { ...report, conclusion: { ...report.conclusion, items: [] } },
    { ...report, uncertainty: ['x'.repeat(256 * 1024)] },
  ])('rejects incomplete, contradictory or oversized report fields (%#)', (output) => {
    expect(assess({ output })).toEqual({ usable: false, outcome: 'malformed' });
  });

  it.each([
    'missing',
    'whitespace',
    'reasoning-only',
    'truncated',
    'malformed',
    'refused',
    'empty-collection',
    'tool-calls',
  ] as const)('retains the %s distinction despite apparent coverage', (delivery) => {
    expect(assess({ evidence: { ...evidence, delivery } })).toEqual({
      usable: false,
      outcome: delivery,
    });
  });

  it('checks the terminal reason first, including nonempty fragments and reasoning-only length', () => {
    expect(assess({ evidence: { ...evidence, stopReason: 'length' } })).toEqual({
      usable: false,
      outcome: 'truncated',
    });
    expect(
      assess({ evidence: { ...evidence, delivery: 'reasoning-only', stopReason: 'length' } }),
    ).toEqual({ usable: false, outcome: 'reasoning-only' });
    expect(assess({ evidence: { ...evidence, stopReason: 'content_filter' } })).toEqual({
      usable: false,
      outcome: 'refused',
    });
    expect(assess({ status: 'failed' })).toEqual({ usable: false, outcome: 'unconfirmed' });
    expect(assess({ evidence: { ...evidence, send: 'invoked' } })).toEqual({
      usable: false,
      outcome: 'unconfirmed',
    });
  });

  it('refuses incomplete and contradictory terminal evidence', () => {
    for (const change of [
      { stage: 'admission' },
      { stopReason: undefined },
      { delivery: undefined },
      { cause: 'deadline' },
    ] as const) {
      expect(assess({ evidence: { ...evidence, ...change } })).toEqual({
        usable: false,
        outcome: 'unconfirmed',
      });
    }
  });

  it('checks the exact serialized UTF-8 output boundary', () => {
    const text = defineWorkflowDeliverable({ kind: 'text', operationId });
    const output = 'é'.repeat(128 * 1024 - 1);
    const answer = {
      ...completed,
      evidence: { ...evidence, delivery: 'visible' as const },
      output,
    };
    expect(text?.assess(answer)?.usable).toBe(true);
    expect(text?.assess({ ...answer, output: output + 'a' })?.usable).toBe(false);
  });

  it('allows an intentional empty stop only under a predeclared no-output contract', () => {
    const none = defineWorkflowDeliverable({ kind: 'no-output', operationId });
    const empty = {
      ...completed,
      evidence: { ...evidence, delivery: 'missing' as const },
      output: '',
    };
    expect(none?.assess(empty)).toEqual({ usable: true, outcome: 'no-output' });
    expect(
      none?.assess({ ...empty, evidence: { ...empty.evidence, stopReason: 'length' } }),
    ).toEqual({ usable: false, outcome: 'truncated' });
    expect(none?.assess({ ...empty, evidence: { ...empty.evidence, send: 'unknown' } })).toEqual({
      usable: false,
      outcome: 'unconfirmed',
    });
    expect(
      none?.assess({
        ...empty,
        evidence: { ...empty.evidence, delivery: 'whitespace' },
        output: ' ',
      }),
    ).toEqual({ usable: false, outcome: 'whitespace' });
    expect(assess(empty)).toEqual({ usable: false, outcome: 'missing' });
  });

  it('accepts a declared collection independently of a review', () => {
    const list = defineWorkflowDeliverable({ kind: 'collection', operationId, allowEmpty: true });
    const required = defineWorkflowDeliverable({
      kind: 'collection',
      operationId,
      allowEmpty: false,
    });
    const empty = {
      ...completed,
      evidence: { ...evidence, delivery: 'empty-collection' as const },
      output: [],
    };
    expect(list?.assess(empty)).toEqual({ usable: true, outcome: 'empty-collection' });
    expect(required?.assess(empty)).toEqual({ usable: false, outcome: 'empty-collection' });
    expect(required?.assess({ ...completed, output: ['a'] })).toEqual({
      usable: true,
      outcome: 'structured',
    });
    expect(list?.assess({ ...completed, output: [] })?.usable).toBe(false);
  });

  it('keeps visible text distinct from a verified review', () => {
    const text = defineWorkflowDeliverable({ kind: 'text', operationId });
    const answer = {
      ...completed,
      evidence: { ...evidence, delivery: 'visible' as const },
      output: 'Done',
    };
    expect(text?.assess(answer)).toEqual({ usable: true, outcome: 'visible' });
    expect(assess(answer)?.usable).toBe(false);
    expect(text?.assess({ ...answer, output: ' ' })?.usable).toBe(false);
  });
});
