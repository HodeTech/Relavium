import { describe, it, expect } from 'vitest';
import { UsageStop } from './usage-stop.js';
describe('operator usage stop', () => {
  it.each(['unverified', 'pendingInvocations', 'unknownCalls'] as const)(
    'keeps an unresolved %s on reopen',
    (key) => {
      const coverage = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };
      const stop = new UsageStop(() => ({ ...coverage, [key]: key === 'unverified' ? true : 1 }));
      expect(stop.stopped()).toBe(true);
    },
  );
  it('does not block siblings on live pending writes and never clears a held owner', () => {
    const coverage = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };
    const stop = new UsageStop(() => coverage);
    expect(stop.stopped()).toBe(false);
    coverage.pendingInvocations++;
    expect(stop.stopped()).toBe(false);
    stop.hold();
    coverage.pendingInvocations--;
    expect(stop.stopped()).toBe(true);
    expect(new UsageStop(() => coverage).stopped()).toBe(false);
  });
});
