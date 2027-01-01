import { expect, it } from 'vitest';
import { ReviewWindow } from './review-window.js';

const send = { now: 0, deadline: 120000, current: true, held: false, priced: true };
it.each([1, 2, 4] as const)(
  'retains each of %i permits through teardown and admits exactly one probe',
  (limit) => {
    const pool = new ReviewWindow(limit);
    const other = new ReviewWindow(limit);
    const active = Array.from({ length: limit }, () => pool.acquire(send));
    expect(pool.acquire(send).state).toBe('busy');
    for (const result of active)
      if (result.state === 'ready') expect(pool.current(result.permit)).toBe(true);
    pool.throttle(0, 90000);
    pool.throttle(1000, 60000);
    for (const result of active) {
      if (result.state !== 'ready') throw new Error('Expected a live request');
      expect(pool.current(result.permit)).toBe(false);
      expect(pool.release({ ...result.permit }, 'success')).toBe(false);
      expect(pool.release(result.permit, 'cancelled')).toBe(true);
      expect(pool.release(result.permit, 'success')).toBe(false);
    }
    expect(pool.active).toBe(0);
    expect(pool.acquire({ ...send, now: 60000 })).toEqual({ state: 'cooldown', at: 90000 });
    expect(other.acquire({ ...send, now: 60000 }).state).toBe('ready');
    const next = { ...send, now: 90000 };
    for (const change of [{ held: true }, { priced: false }, { current: false }])
      expect(pool.acquire({ ...next, ...change }).state).toBe('held');
    expect(pool.acquire({ ...next, deadline: 90000 }).state).toBe('expired');
    const probe = pool.acquire(next);
    if (probe.state !== 'ready') throw new Error('Expected one probe');
    expect(probe.probe).toBe(true);
    expect(pool.acquire(next).state).toBe('busy');
    pool.release(probe.permit, 'success');
    expect(pool.acquire(next)).toMatchObject({ state: 'ready', probe: false });
  },
);
it('keeps unknown pressure and newer resets despite an old probe or a later hint', () => {
  const pool = new ReviewWindow(4);
  pool.throttle(0, 1);
  const probe = pool.acquire({ ...send, now: 1 });
  if (probe.state !== 'ready') throw new Error('Expected probe');
  pool.throttle(1, 500);
  pool.release(probe.permit, 'success');
  expect(pool.acquire({ ...send, now: 499 })).toEqual({ state: 'cooldown', at: 500 });
  pool.throttle(499);
  pool.throttle(500, 501);
  expect(pool.acquire({ ...send, now: 1000 })).toEqual({ state: 'review' });
});

it('limits comparisons to two across a shared four-permit release and keeps pressure', () => {
  const window = new ReviewWindow(4);
  const request = { now: 10, deadline: 100, current: true, held: false, priced: true };
  const a = window.acquire(request);
  const b = window.acquire({ ...request, comparison: true });
  if (a.state !== 'ready' || b.state !== 'ready') throw Error();
  expect(window.acquire(request).state).toBe('busy');
  window.release(b.permit, 'success');
  expect(window.acquire(request).state).toBe('ready');
  expect(window.acquire({ ...request, comparison: true }).state).toBe('busy');
  expect(window.acquire(request).state).toBe('ready');
  window.throttle(11);
  for (const comparison of [true, undefined] as const)
    expect(
      window.inspect({ ...request, now: 12, ...(comparison ? { comparison } : {}) }).state,
    ).toBe('review');
});
