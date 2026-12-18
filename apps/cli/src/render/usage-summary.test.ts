import type { UsageCoverage } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  addReceipt,
  meterForms,
  seedMeter,
  budgetStatusLine,
  readChatBudget,
  checkChatBudget,
  observedUsage,
  usageHeadline,
  type UsageRow,
} from './usage-summary.js';

const complete: UsageCoverage = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };
const row: UsageRow = {
  isLegacy: false,
  inputTokens: 100,
  outputTokens: 40,
  cacheReadTokens: 20,
  cacheWriteTokens: 5,
  callCount: 1,
  unpricedCalls: 0,
  costMicrocents: 3083,
  conservativeMicrocents: 0,
};
const saved = { input: 100, output: 40 };
const evidence = () => ({ coverage: complete, rows: [row], saved });

describe('the recorded usage and the next chat check (ADR-0233)', () => {
  it('does not double-count reasoning, charge cache reads as saved input or add worker usage to the parent limit', () => {
    const worker = {
      ...row,
      inputTokens: 80,
      outputTokens: 4,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    expect(observedUsage([row], complete).total).toBe(165);
    const rows = [row, worker];
    expect(observedUsage(rows, complete).total).toBe(249);
    const read = () => ({ ...evidence(), rows });
    expect(checkChatBudget(141, read)).toMatchObject({ kind: 'available', used: 140 });
    expect(checkChatBudget(140, read)).toMatchObject({ kind: 'reached', used: 140 });
    expect(checkChatBudget(139, read)).toMatchObject({ kind: 'reached', used: 140 });
  });
  it('keeps the usage of a cancelled exchange separate from a saved turn', () => {
    expect(
      checkChatBudget(1, () => ({ ...evidence(), saved: { input: 0, output: 0 } })),
    ).toMatchObject({ kind: 'available', used: 0 });
  });
  it('distinguishes no calls from a valid zero price, a missing price and a partial tariff', () => {
    const free = { ...row, costMicrocents: 0 };
    const unknown = { ...free, unpricedCalls: 1 };
    expect(observedUsage([], complete)).toMatchObject({
      tokens: 'No recorded usage',
      price: undefined,
    });
    expect(observedUsage([]).tokens).toBe('Usage unavailable');
    expect(observedUsage([free], complete).price).toContain('$0');
    expect(observedUsage([unknown], complete).price).toBe('price unknown');
    expect(observedUsage([unknown, row], complete).price).toContain('1 of 2 calls fully priced');
    const partial = { ...unknown, costMicrocents: 42 };
    expect(usageHeadline([partial], 42, complete)).toBe(
      '165 tokens · Est. $0.00000042 recorded · price unknown for 1 call',
    );
    expect(usageHeadline([partial, row], 3125, complete)).toBe(
      '330 tokens · Est. $0.00003125 recorded · 1 of 2 calls fully priced · price unknown for 1',
    );
    expect(checkChatBudget(141, () => ({ ...evidence(), rows: [unknown] })).kind).toBe('available');
  });
  it.each([{ unverified: true }, { unknownCalls: 1 }, { pendingInvocations: 1 }])(
    'keeps usage qualified and holds a capped turn under %o',
    (incomplete) => {
      const coverage = { ...complete, ...incomplete };
      expect(observedUsage([row], coverage).tokens).toContain('incomplete');
      expect(checkChatBudget(141, () => ({ ...evidence(), coverage })).kind).toBe('hold');
    },
  );
  it('does not promote a legacy subtotal, malformed counters, a missing owner or an unreadable snapshot to a verified zero', () => {
    for (const changed of [
      { isLegacy: true },
      { inputTokens: 99 },
      { outputTokens: -1 },
      { inputTokens: Number.MAX_SAFE_INTEGER },
      { callCount: 0 },
    ]) {
      expect(
        checkChatBudget(141, () => ({ ...evidence(), rows: [{ ...row, ...changed }] })).kind,
      ).toBe('hold');
    }
    expect(checkChatBudget(141, () => ({ coverage: complete, rows: [] })).kind).toBe('hold');
    const read = vi.fn(() => {
      throw new Error('private fixture');
    });
    const blocked = checkChatBudget(141, read);
    expect(blocked.kind).toBe('hold');
    if (blocked.kind === 'hold') expect(blocked.message).not.toContain('private fixture');
    expect(checkChatBudget(0, read).kind).toBe('off');
    expect(checkChatBudget(undefined, read).kind).toBe('off');
    expect(read).toHaveBeenCalledOnce();
  });
});

it('qualifies the historical estimate and omits the dollar placeholder for a pending or unpriced call', () => {
  expect(usageHeadline([{ ...row, isLegacy: true }], row.costMicrocents, complete)).toContain(
    'breakdown incomplete',
  );
  expect(usageHeadline([{ ...row, unpricedCalls: 1, costMicrocents: 0 }], 0, complete)).toBe(
    '165 tokens · price unknown',
  );
  expect(usageHeadline([], 0, { ...complete, pendingInvocations: 1 })).not.toContain('$');
});

it('requires a new policy read after a failure and checks the exact limit without running a turn', () => {
  const read = vi.fn(evidence);
  const policy = vi
    .fn<() => number | undefined>()
    .mockImplementationOnce(() => {
      throw new Error('private text');
    })
    .mockReturnValueOnce(140)
    .mockReturnValueOnce(141);
  const held = budgetStatusLine(readChatBudget(policy, read));
  expect(held).toContain('Cannot verify the token budget');
  expect(held).not.toContain('private text');
  expect(read).not.toHaveBeenCalled();
  expect(budgetStatusLine(readChatBudget(policy, read))).toContain('Next message paused');
  expect(budgetStatusLine(readChatBudget(policy, read))).toContain('140 of 141 tokens used');
  expect(read).toHaveBeenCalledTimes(2);
});

it('retains known tokens from before a restart and a worker, without giving an unpriced total a monetary share', () => {
  const resumed = seedMeter([row]);
  const worker = addReceipt(resumed, { inputTokens: 80, outputTokens: 4 });
  expect(meterForms(resumed, complete, 3083, 0).full).toBe('165 tokens · Est. $0.00003083');
  expect(meterForms(worker, complete, 0, 2).full).toBe('249 tokens · price unknown for 2 calls');
  expect(meterForms(worker, complete, 3083, 1).short).toBe('249 tokens · price unknown');
  expect(meterForms(worker, { ...complete, pendingInvocations: 1 }, 3083, 1).short).toBe(
    '249 known tokens · incomplete · price unknown',
  );
});
