import { afterEach, expect, it, vi } from 'vitest';
import { SiblingWaits, type WaitMember } from './sibling-wait.js';

afterEach(() => {
  vi.useRealTimers();
});

it('expires with the original question outstanding and excludes a late answer', async () => {
  vi.useFakeTimers();
  let ready = false;
  const progress = vi.fn();
  const waits = new SiblingWaits(
    Date.now,
    ({ id }) =>
      () =>
        ready
          ? { id, state: 'ready', result: 'late' }
          : { id, state: 'question', questionRevision: 44, revision: 5 },
    progress,
  );
  const watch = waits.begin([{ id: 'a' }], 30000);
  expect(await watch?.untilYield()).toBe('question');
  await vi.advanceTimersByTimeAsync(29999);
  expect(await watch?.untilYield()).toBe('question');
  await vi.advanceTimersByTimeAsync(1);
  ready = true;
  waits.changed('a');
  expect(await watch?.untilYield()).toBe('timeout');
  expect(watch?.read()).toEqual({
    complete: false,
    members: [{ id: 'a', state: 'timeout', revision: 5 }],
  });
  expect(waits.controls.current()).toBeUndefined();
  expect(progress).toHaveBeenCalledExactlyOnceWith(
    'Wait timed out. 0 of 1 results ready. Check /activity.',
  );
  expect(vi.getTimerCount()).toBe(0);
});

it('coalesces relevant changes and isolates stale actions and listener failures', async () => {
  vi.useFakeTimers();
  const inspect = vi.fn((): WaitMember => ({ id: 'a', state: 'running' }));
  const waits = new SiblingWaits(Date.now, () => inspect, vi.fn());
  const failed = vi.fn(() => {
    throw new Error('closed');
  });
  waits.controls.subscribe(failed);
  const observed = vi.fn();
  const unsubscribe = waits.controls.subscribe(observed);
  const first = waits.begin([{ id: 'a' }], 1000);
  if (!first) throw new Error('missing first wait');
  for (let i = 0; i < 200; i++) waits.changed('b');
  await Promise.resolve();
  expect(inspect).toHaveBeenCalledTimes(1);
  for (let i = 0; i < 200; i++) waits.changed('a');
  await Promise.resolve();
  expect(inspect).toHaveBeenCalledTimes(2);
  expect(first.leave()).toBe(true);
  expect(observed).toHaveBeenCalledTimes(2);
  unsubscribe();
  const next = waits.begin([{ id: 'a' }], 1000);
  const end = next?.untilYield();
  expect(waits.controls.leave(first.token)).toBe(false);
  expect(waits.controls.current()?.token).toBe(next?.token);
  waits.close();
  expect(await end).toBe('left');
  expect(observed).toHaveBeenCalledTimes(2);
  expect(failed).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('cannot recover withdrawn data through another read of a settled handle', async () => {
  let allowed = true;
  const waits = new SiblingWaits(
    Date.now,
    ({ id }) =>
      () => {
        if (!allowed) throw new Error('no current route');
        return { id, state: 'ready', result: 'original' };
      },
    () => {
      throw new Error('closed');
    },
  );
  const control = new AbortController();
  const watch = waits.begin([{ id: 'a' }], 0, control.signal);
  expect(await watch?.untilYield()).toBe('settled');
  expect(watch?.read().complete).toBe(true);
  allowed = false;
  expect(watch?.read().members).toEqual([{ id: 'a', state: 'withdrawn' }]);
  allowed = true;
  expect(watch?.read()).toEqual({ complete: false, members: [{ id: 'a', state: 'withdrawn' }] });
  control.abort();
  expect(watch?.read().members).toEqual([]);
  expect(await watch?.untilYield()).toBe('left');
});

it('returns an incomplete observation on clock rollback or deadline with no new events', async () => {
  vi.useFakeTimers();
  let now = 1000;
  const waits = new SiblingWaits(
    () => now,
    ({ id }) =>
      () => ({ id, state: 'running' }),
    vi.fn(),
  );
  const watch = waits.begin([{ id: 'a' }], 200);
  now = 999;
  expect(await watch?.untilYield()).toBe('timeout');
  const next = waits.begin([{ id: 'b' }], 1000);
  const end = next?.untilYield();
  await vi.advanceTimersByTimeAsync(1000);
  expect(await end).toBe('timeout');
  expect(next?.read().complete).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('rechecks previously ready positions at timeout without accepting new answers', async () => {
  vi.useFakeTimers();
  const progress = vi.fn();
  let expired = false;
  const waits = new SiblingWaits(
    Date.now,
    ({ id }) =>
      () => {
        if (id === 'later' && !expired) return { id, state: 'running' };
        if (id === 'first' && expired) return { id, state: 'expired' };
        return { id, state: 'ready', result: id };
      },
    progress,
  );
  const watch = waits.begin([{ id: 'first' }, { id: 'later' }], 100);
  const end = watch?.untilYield();
  expired = true;
  await vi.advanceTimersByTimeAsync(100);
  expect(await end).toBe('timeout');
  expect(progress).toHaveBeenCalledExactlyOnceWith(
    'Wait timed out. 0 of 2 results ready. Check /activity.',
  );
  expect(watch?.read().members.map((row) => row.state)).toEqual(['expired', 'timeout']);
});
