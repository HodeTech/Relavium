import type { ToolDispatchContext } from '@relavium/core';
import { afterEach, expect, it, vi } from 'vitest';
import * as servers from '../engine/mcp-servers.js';
import { sendPublicSearch } from './public-search.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function search(
  report = vi.fn(),
  ctx: Pick<ToolDispatchContext, 'hostCallOptions' | 'signal'> = {},
) {
  return sendPublicSearch(
    { home: 'unused', cwd: 'unused' },
    '0'.repeat(64),
    'public topic',
    ctx,
    vi.fn(),
    vi.fn(),
    report,
  );
}
it.each([
  [503, 'Reply unavailable'],
  [429, 'Reply rate limited'],
] as const)(
  'keeps continuation status %s distinct from timeout and initial refusal',
  async (status, failure) => {
    vi.spyOn(servers, 'connectAgentMcp').mockImplementation((_refs, options) => {
      options.networkAdmission?.captureGuidedReply?.()?.onStatus(status, true);
      expect(options.connectSignal?.aborted).toBe(true);
      return Promise.reject(new Error('aborted'));
    });
    await expect(search()).resolves.toEqual({ failure });
  },
);

it('keeps a known service status when teardown crosses the request deadline', async () => {
  vi.useFakeTimers();
  vi.spyOn(servers, 'connectAgentMcp').mockImplementation((_refs, options) =>
    Promise.resolve({
      capability: { call: () => Promise.reject(new Error('unexpected invocation')) },
      toolDefs: [],
      skipped: [],
      toolIdsByServer: new Map(),
      childPids: [],
      readDiscovery: () => {
        vi.advanceTimersByTime(14900);
        options.networkAdmission?.captureGuidedReply?.()?.onStatus(429, false);
        throw new Error('rate limited');
      },
      close: () => {
        vi.advanceTimersByTime(200);
        return Promise.resolve();
      },
    }),
  );
  await expect(search()).resolves.toEqual({ failure: 'Rate limited' });
});
it('bounds discovery by the same deadline as the call', async () => {
  vi.useFakeTimers();
  vi.spyOn(servers, 'connectAgentMcp').mockImplementation(
    (_refs, options) =>
      new Promise((_resolve, reject) => {
        options.connectSignal?.addEventListener('abort', () => reject(new Error('stopped')));
      }),
  );
  const result = search();
  await vi.advanceTimersByTimeAsync(15000);
  await expect(result).resolves.toEqual({ failure: 'Timed out' });
});

it('reports uncertain cleanup once without replacing a discovery failure', async () => {
  const report = vi.fn();
  const cause = new Error('transport cleanup');
  vi.spyOn(servers, 'connectAgentMcp').mockImplementation((_refs, options) => {
    expect(options.onCloseError).toBeDefined();
    return Promise.resolve({
      capability: { call: () => Promise.reject(new Error('unexpected invocation')) },
      toolDefs: [],
      skipped: [],
      toolIdsByServer: new Map(),
      childPids: [],
      close: (onError?: (id: string, cause: unknown) => void) => {
        onError?.('search', cause);
        return Promise.reject(cause);
      },
    });
  });
  await expect(search(report)).resolves.toEqual({ failure: 'Search tool changed' });
  expect(report).toHaveBeenCalledExactlyOnceWith(cause);
});

it.each(['timeout', 'cancel'])(
  'retains an unfinished close without blocking a search after %s',
  async (reason) => {
    vi.useFakeTimers();
    const cancel = new AbortController();
    const report = vi.fn();
    const admitted: Promise<unknown>[] = [];
    let fail: (error: Error) => void = () => {};
    const closing = new Promise<void>((_resolve, reject) => {
      fail = reject;
    });
    const close = vi.fn(() => closing);
    vi.spyOn(servers, 'connectAgentMcp').mockResolvedValue({
      capability: { call: () => Promise.reject(new Error('unexpected invocation')) },
      toolDefs: [],
      skipped: [],
      toolIdsByServer: new Map(),
      childPids: [],
      close,
    });
    const result = search(report, {
      signal: cancel.signal,
      hostCallOptions: {
        retainWork(factory) {
          const raw = factory();
          admitted.push(raw);
          return raw;
        },
      },
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(close).toHaveBeenCalledTimes(1);
    if (reason === 'timeout') await vi.advanceTimersByTimeAsync(14900);
    else cancel.abort();
    await expect(result).resolves.toEqual({ failure: 'Search tool changed' });
    let joined = false;
    const done = Promise.all(admitted).then(() => {
      joined = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(joined).toBe(false);
    const error = new Error('late close failure');
    fail(error);
    await done;
    expect(report).toHaveBeenCalledExactlyOnceWith(error);
  },
);
