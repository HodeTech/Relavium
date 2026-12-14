import { afterEach, expect, it, vi } from 'vitest';
import * as servers from '../engine/mcp-servers.js';
import { sendPublicSearch } from './public-search.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function search(report = vi.fn()) {
  return sendPublicSearch(
    { home: 'unused', cwd: 'unused' },
    '0'.repeat(64),
    'public topic',
    {},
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
