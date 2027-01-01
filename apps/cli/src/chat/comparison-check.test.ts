import { it, expect, vi } from 'vitest';
import { BudgetGovernor, ReviewWindow } from '@relavium/core';
import { ComparisonCheck, type RootCheckPort } from './comparison-check.js';

function setup() {
  let enabled = true,
    changed = false,
    reject = false;
  const window = new ReviewWindow(2);
  const governor = new BudgetGovernor({
    budget: { max_cost_microcents: 1000000, on_exceed: 'fail' },
    emit: () => Promise.resolve(),
  });
  const execute = vi.fn<RootCheckPort['execute']>((input) => {
    if (reject || !input.current()) return Promise.resolve({ kind: 'refused' });
    return Promise.resolve({ kind: 'used', cost: 1, reply: 'yes' });
  });
  const check = new ComparisonCheck(
    {
      quote: { model: 'm', provider: 'p', close: 0, attempts: 1, perAttempt: 100 },
      now: () => 0,
      deadline: 50000,
      attemptMs: 1000,
      window,
      reserve: governor.reserveReview.bind(governor),
      current: () => true,
      residents: 1,
      tree: { admit: () => true, release: () => {} },
      dispatch: () => Promise.reject(new Error('unexpected reader')),
    },
    {
      execute,
      ceiling: 100,
      inputBound: 8192,
      output: 512,
      enabled: () => enabled,
      retain: (work) => work(),
    },
    (id) => ({
      answer: 'yes',
      exceptions: ['m1 · missing'],
      supported: 1,
      required: 2,
      user: id + (changed ? 'revised' : 'reviewed'),
    }),
    () => {},
  );
  const review = () => {
    const view = check.preview();
    if (typeof view === 'string') throw new Error(view);
    return view;
  };
  return {
    check,
    window,
    execute,
    review,
    revoke: () => {
      enabled = false;
    },
    restore: () => {
      enabled = true;
    },
    change: () => {
      changed = true;
    },
    refuse: () => {
      reject = true;
    },
  };
}
it.each(['approval', 'display', 'withdrawal'] as const)(
  'rechecks the exact bound projection at %s',
  async (boundary) => {
    const h = setup();
    const candidate = h.review();
    h.check.confirm(candidate);
    if (boundary === 'approval') h.change();
    await h.check.done;
    if (boundary === 'approval') {
      expect(h.execute).not.toHaveBeenCalled();
      expect(h.check.inspect()?.state).toBe('refused');
      return;
    }
    expect(h.check.inspect()?.state).toBe('agrees');
    if (boundary === 'display') h.change();
    else h.revoke();
    expect(h.check.inspect()).toBeUndefined();
    h.restore();
    expect(h.check.inspect()).toBeUndefined();
    expect(typeof h.check.preview()).toBe('string');
  },
);
it.each(['local', 'pressure'] as const)(
  'requires fresh inspection after %s refusal',
  async (reason) => {
    const h = setup();
    const candidate = h.review();
    if (reason === 'pressure') h.window.throttle(0);
    else h.refuse();
    h.check.confirm(candidate);
    await h.check.done;
    expect(h.execute).toHaveBeenCalledTimes(reason === 'local' ? 1 : 0);
    expect(h.check.confirm(candidate)).toBe(false);
    expect(h.check.inspect()?.state).toBe('refused');
    expect(h.review().id).not.toBe(candidate.id);
  },
);
