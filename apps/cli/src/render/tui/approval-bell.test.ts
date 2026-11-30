import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { armApprovalBell, ATTENTION_BELL_AFTER_MS } from './approval-bell.js';

describe('approval attention bell', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes one BEL and adds no repeating timer', () => {
    const write = vi.fn();
    const dispose = armApprovalBell(
      () => true,
      () => undefined,
      write,
    );
    vi.advanceTimersByTime(ATTENTION_BELL_AFTER_MS - 1);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledExactlyOnceWith('\u0007');
    vi.advanceTimersByTime(120_000);
    expect(write).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    dispose();
  });

  it('defers through confirmation and skips a closed sheet', () => {
    const write = vi.fn();
    const closesAt = ATTENTION_BELL_AFTER_MS + 2_000;
    const waiting = vi.fn(() => true);
    const confirmation = () => (performance.now() < closesAt ? closesAt : undefined);
    const dispose = armApprovalBell(waiting, confirmation, write);
    vi.advanceTimersByTime(closesAt);
    expect(write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(write).toHaveBeenCalledExactlyOnceWith('\u0007');
    dispose();

    const cancel = armApprovalBell(waiting, () => undefined, write);
    waiting.mockReturnValue(false);
    vi.advanceTimersByTime(ATTENTION_BELL_AFTER_MS);
    expect(write).toHaveBeenCalledOnce();
    cancel();
  });
});
