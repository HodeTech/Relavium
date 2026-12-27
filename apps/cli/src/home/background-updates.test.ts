import { beforeEach, expect, it, vi } from 'vitest';
import { runBackgroundUpdate } from '../updates/service.js';
import { onHomeReadyForUpdates } from './background-updates.js';

vi.mock('../updates/service.js', () => ({ runBackgroundUpdate: vi.fn() }));
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function home() {
  const controller = new AbortController();
  const work = {
    enter: <T>(operation: () => Promise<T>) => operation(),
    failure: vi.fn(),
    signal: controller.signal,
  };
  const entered = vi.spyOn(work, 'enter');
  const notify = vi.fn();
  const open = vi.fn(() => true);
  const ready = onHomeReadyForUpdates(work, open, notify);
  return { controller, entered, notify, open, ready };
}

beforeEach(() => vi.resetAllMocks());

it('defers one owned update check until the native Home has drawn', async () => {
  vi.mocked(runBackgroundUpdate).mockResolvedValue('Available · /update');
  const t = home();
  t.ready();
  t.ready();
  expect(t.entered).not.toHaveBeenCalled();
  await flush();
  expect(t.entered).toHaveBeenCalledTimes(1);
  expect(runBackgroundUpdate).toHaveBeenCalledWith(t.controller.signal);
  expect(t.notify).toHaveBeenCalledWith('Available · /update');
});

it('does not start a check without an open, admitting owner', async () => {
  const closed = home();
  closed.ready();
  closed.open.mockReturnValue(false);
  const sealed = home();
  sealed.entered.mockImplementationOnce(() => {
    throw new Error('closing');
  });
  sealed.ready();
  onHomeReadyForUpdates(undefined, () => true, vi.fn())();
  await flush();
  expect(runBackgroundUpdate).not.toHaveBeenCalled();
});

it('drops optional notices received after cancellation', async () => {
  const t = home();
  vi.mocked(runBackgroundUpdate).mockImplementation(() => {
    t.controller.abort();
    return Promise.resolve('Late update notice');
  });
  t.ready();
  await flush();
  expect(t.notify).not.toHaveBeenCalled();
});

it('revisits the daily reservation only while idle and removes the timer at shutdown', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const idle = vi.fn(() => false);
    const ready = onHomeReadyForUpdates(
      { enter: (operation) => operation(), failure: vi.fn(), signal: controller.signal },
      () => true,
      vi.fn(),
      idle,
    );
    ready();
    ready();
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(runBackgroundUpdate).toHaveBeenCalledTimes(1);
    idle.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(runBackgroundUpdate).toHaveBeenCalledTimes(2);
    controller.abort();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
