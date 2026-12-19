import type { RunEvent } from '@relavium/shared';
import { describe, expect, it, vi } from 'vitest';

import { createInkRenderer, type InkMountInstance } from './ink-renderer.js';

const TS = '2026-06-23T12:00:00.000Z';
const RUN = 'run-1';

const COMPLETED: RunEvent = {
  type: 'run:completed',
  runId: RUN,
  timestamp: TS,
  sequenceNumber: 2,
  outputs: {},
  totalTokensUsed: { input: 1, output: 2 },
  totalCostMicrocents: 0,
  durationMs: 5,
};

/** A fake ink mount so the adapter's finalize logic is exercised without rendering React to a TTY. */
function fakeMount(): {
  mount: () => InkMountInstance;
  unmount: ReturnType<typeof vi.fn>;
  waitUntilExit: ReturnType<typeof vi.fn>;
} {
  const unmount = vi.fn();
  const waitUntilExit = vi.fn(() => Promise.resolve());
  return { mount: () => ({ unmount, waitUntilExit }), unmount, waitUntilExit };
}

/** Like {@link fakeMount} but counts mount() calls — so suspend/resume re-mount cycles (2.G) are observable. */
function countingMount(): {
  mount: () => InkMountInstance;
  unmount: ReturnType<typeof vi.fn>;
  mountCount: () => number;
} {
  let mounts = 0;
  const unmount = vi.fn();
  const waitUntilExit = vi.fn(() => Promise.resolve());
  return {
    mount: () => {
      mounts += 1;
      return { unmount, waitUntilExit };
    },
    unmount,
    mountCount: () => mounts,
  };
}

describe('createInkRenderer', () => {
  it.each(['unconfirmed', 'taken-over'] as const)(
    'offers inspection for %s recording without continuing stale work',
    async (notice) => {
      const { mount } = fakeMount();
      const summaries: string[] = [];
      const renderer = createInkRenderer({
        color: false,
        mount,
        writeSummary: (text) => summaries.push(text),
      });
      if (notice === 'taken-over') {
        renderer.onEvent({
          type: 'human_gate:paused',
          runId: RUN,
          timestamp: TS,
          sequenceNumber: 1,
          nodeId: 'g',
          gateId: 'gate-old',
          gateType: 'approval',
          message: '',
        });
        renderer.onEvent({
          type: 'run:paused',
          runId: RUN,
          timestamp: TS,
          sequenceNumber: 2,
          pendingGateCount: 1,
          gateIds: ['gate-old'],
        });
      } else
        renderer.onEvent({ ...COMPLETED, outputs: { demo: 'x'.repeat(4001) }, sequenceNumber: 1 });
      await renderer.finalize?.(notice);
      expect(summaries).toHaveLength(1);
      expect(summaries[0]).toContain('relavium status run-1');
      expect(summaries[0]).toContain(
        notice === 'taken-over' ? 'another process' : 'recording unconfirmed',
      );
      if (notice === 'unconfirmed') expect(summaries[0]).toContain('outputs shortened');
      expect(summaries[0]).not.toMatch(/gate-old|--approve|--reject|relavium logs/u);
    },
  );
  it('finalize unmounts, awaits exit, then writes the persistent summary — and is idempotent', async () => {
    const { mount, unmount, waitUntilExit } = fakeMount();
    const summaries: string[] = [];
    const renderer = createInkRenderer({
      color: false,
      mount,
      writeSummary: (text) => summaries.push(text),
    });

    renderer.onEvent({
      type: 'node:started',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 1,
      nodeId: 'a',
      nodeType: 'agent',
    });
    renderer.onEvent({
      type: 'node:completed',
      runId: RUN,
      timestamp: TS,
      sequenceNumber: 2,
      nodeId: 'a',
      output: null,
      tokensUsed: { input: 1, output: 1 },
      durationMs: 5,
    });
    renderer.onEvent({ ...COMPLETED, sequenceNumber: 3 });

    await renderer.finalize?.();
    await renderer.finalize?.(); // second call is a no-op

    expect(unmount).toHaveBeenCalledTimes(1);
    expect(waitUntilExit).toHaveBeenCalledTimes(1);
    expect(summaries).toHaveLength(1); // written exactly once
    expect(summaries[0]).toContain('run completed');
    expect(summaries[0]).toContain('ok completed a');
  });

  it('keeps ten idle seconds silent while coalescing a final token burst', async () => {
    vi.useFakeTimers();
    const painted = vi.fn<(text: string) => void>();
    const renderer = createInkRenderer({
      color: true,
      mount: (store) => {
        const unsubscribe = store.subscribe(() => painted(store.getSnapshot().state.activeTokens));
        return { unmount: unsubscribe, waitUntilExit: () => Promise.resolve() };
      },
      writeSummary: () => {},
    });
    try {
      const base = { runId: RUN, timestamp: TS, nodeId: 'a' };
      renderer.onEvent({ ...base, type: 'node:started', sequenceNumber: 1, nodeType: 'agent' });
      painted.mockClear();
      vi.advanceTimersByTime(10_000);
      expect(painted).not.toHaveBeenCalled();
      renderer.onEvent({ ...base, type: 'agent:token', sequenceNumber: 2, model: 'm', token: 'a' });
      renderer.onEvent({ ...base, type: 'agent:token', sequenceNumber: 3, model: 'm', token: 'b' });
      vi.advanceTimersByTime(10_000);
      expect(painted).toHaveBeenCalledExactlyOnceWith('ab');
    } finally {
      await renderer.finalize?.();
      vi.useRealTimers();
    }
  });

  it('writes the summary via the injected writeSummary, not stdout', async () => {
    const { mount } = fakeMount();
    const writeSummary = vi.fn();
    const renderer = createInkRenderer({ color: true, mount, writeSummary });
    renderer.onEvent({ type: 'run:cancelled', runId: RUN, timestamp: TS, sequenceNumber: 1 });
    await renderer.finalize?.();
    expect(writeSummary).toHaveBeenCalledTimes(1);
    expect(writeSummary.mock.calls[0]?.[0]).toContain('run cancelled');
  });

  it('suspend unmounts the live view WITHOUT a summary; resume re-mounts from the same store (2.G gate prompt)', async () => {
    const { mount, unmount, mountCount } = countingMount();
    const summaries: string[] = [];
    const renderer = createInkRenderer({
      color: false,
      mount,
      writeSummary: (text) => summaries.push(text),
    });
    expect(mountCount()).toBe(1); // initial mount at construction

    // Suspend to hand the terminal to the gate prompt: unmount, but the run is NOT over → no summary.
    await renderer.suspend?.();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(summaries).toHaveLength(0);

    // Resume re-mounts a fresh ink instance over the retained store.
    await renderer.resume?.();
    expect(mountCount()).toBe(2);

    // Finalize then tears down the second instance and writes the persistent summary exactly once.
    await renderer.finalize?.();
    expect(unmount).toHaveBeenCalledTimes(2);
    expect(summaries).toHaveLength(1);
  });

  it('resume after finalize is a no-op — a late resume never re-opens a torn-down TUI', async () => {
    const { mount, mountCount } = countingMount();
    const renderer = createInkRenderer({ color: false, mount, writeSummary: () => {} });
    await renderer.finalize?.();
    await renderer.resume?.();
    expect(mountCount()).toBe(1); // still just the initial mount — finalize is terminal
  });

  it('resume while already mounted is idempotent (no double-mount without a preceding suspend)', async () => {
    const { mount, mountCount } = countingMount();
    const renderer = createInkRenderer({ color: false, mount, writeSummary: () => {} });
    await renderer.resume?.();
    expect(mountCount()).toBe(1);
  });

  it('clears the frame loop and re-throws if mount() throws during construction', () => {
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    expect(() =>
      createInkRenderer({
        color: false,
        mount: () => {
          throw new Error('mount failed');
        },
      }),
    ).toThrow('mount failed');
    expect(clearSpy).toHaveBeenCalled(); // the setInterval frame loop was cleared, not leaked (finalize never runs)
    clearSpy.mockRestore();
  });

  it('retains input ownership and withholds the summary until actual waitUntilExit acknowledgement', async () => {
    const unmount = vi.fn();
    const waitUntilExit = vi
      .fn()
      .mockRejectedValueOnce(new Error('exit boom'))
      .mockResolvedValue(undefined);
    const summaries: string[] = [];
    const renderer = createInkRenderer({
      color: false,
      mount: () => ({ unmount, waitUntilExit }),
      writeSummary: (text) => summaries.push(text),
    });
    renderer.onEvent({ type: 'run:cancelled', runId: RUN, timestamp: TS, sequenceNumber: 1 });
    await expect(renderer.finalize?.()).rejects.toThrow('exit boom');
    expect(summaries).toEqual([]);
    expect(unmount).toHaveBeenCalledTimes(1);
    await renderer.finalize?.();
    expect(unmount).toHaveBeenCalledTimes(2);
    expect(waitUntilExit).toHaveBeenCalledTimes(2);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toContain('run cancelled');
  });

  it('a mount() failure during resume() re-throws (the re-mount path), and the frame loop is not leaked', async () => {
    let mounts = 0;
    const unmount = vi.fn();
    const waitUntilExit = vi.fn(() => Promise.resolve());
    const mount = (): InkMountInstance => {
      mounts += 1;
      if (mounts === 2) {
        throw new Error('re-mount failed'); // construction mount ok; the resume re-mount throws
      }
      return { unmount, waitUntilExit };
    };
    const clearSpy = vi.spyOn(globalThis, 'clearInterval');
    const renderer = createInkRenderer({ color: false, mount, writeSummary: () => {} });
    await renderer.suspend?.();
    expect(() => renderer.resume?.()).toThrow('re-mount failed');
    expect(clearSpy).toHaveBeenCalled(); // start() cleared the new frame loop on the mount throw — not leaked
    clearSpy.mockRestore();
  });
});
