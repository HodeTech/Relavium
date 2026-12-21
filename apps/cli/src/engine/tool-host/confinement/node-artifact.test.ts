import { describe, expect, it, vi } from 'vitest';
import type { EgressDeps, HopResponse } from '@relavium/db';
import {
  downloadNodeArchive,
  nodeRelease,
  releaseOffer,
  withdrawnNodeDigests,
} from './node-artifact.js';

function network(status: number, body: AsyncIterable<Uint8Array>, size?: number) {
  const dispose = vi.fn();
  const response: HopResponse = {
    status,
    location: status === 302 ? 'https://example.org/' : undefined,
    body,
    dispose,
    ...(size === undefined ? {} : { headers: { 'content-length': String(size) } }),
  };
  const deps: EgressDeps = {
    resolveHost: vi.fn(() => Promise.resolve(['93.184.216.34'])),
    openConnection: vi.fn(() => Promise.resolve(response)),
  };
  return { deps, dispose };
}

async function* truncated() {
  yield Promise.resolve(Buffer.of(1, 2, 3));
}

describe('private runtime distribution', () => {
  it('binds the current offer to the qualified version, dated review and withdrawal status', () => {
    const versions = [nodeRelease.version];
    const now = Date.UTC(2026, 11, 22);
    expect(releaseOffer('/home', [], now)).toBeUndefined();
    expect(releaseOffer('/home', versions, Date.UTC(2026, 11, 20))).toBeUndefined();
    expect(releaseOffer('/home', versions, Date.UTC(2027, 0, 20))).toBeUndefined();
    expect(releaseOffer('/home', versions, now)).toMatchObject({
      version: '22.24.0',
      architecture: 'arm64',
      bytes: 50034294,
    });
    const withdrawn = vi.spyOn(withdrawnNodeDigests, 'has').mockReturnValue(true);
    try {
      expect(releaseOffer('/home', versions, now)).toBeUndefined();
    } finally {
      withdrawn.mockRestore();
    }
  });
  it('retains transfer work and rechecks admission after DNS before connecting', async () => {
    const { deps } = network(200, truncated());
    const stop = vi
      .fn()
      .mockImplementationOnce(() => undefined)
      .mockImplementation(() => {
        throw new Error('stopped');
      });
    let retained = 0;
    const work = {
      retainWork<T>(factory: () => Promise<T>) {
        retained++;
        return factory();
      },
    };
    await expect(
      downloadNodeArchive(new AbortController().signal, vi.fn(), deps, {
        work,
        assertAdmitting: stop,
      }),
    ).rejects.toThrow();
    expect(deps.resolveHost).toHaveBeenCalledOnce();
    expect(deps.openConnection).not.toHaveBeenCalled();
    expect(retained).toBeGreaterThan(0);
    const response = network(302, truncated());
    await expect(
      downloadNodeArchive(new AbortController().signal, vi.fn(), response.deps, { work }),
    ).rejects.toThrow();
    expect(vi.mocked(response.deps.openConnection).mock.calls[0]?.[2]?.retainWork).toBeTypeOf(
      'function',
    );
  });
  it.each([302, 403, 500])('never retries or follows a %i response', async (status) => {
    const { deps, dispose } = network(status, truncated());
    await expect(
      downloadNodeArchive(new AbortController().signal, vi.fn(), deps),
    ).rejects.toMatchObject({ reason: 'network' });
    expect(deps.resolveHost).toHaveBeenCalledWith('nodejs.org');
    expect(deps.openConnection).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
  it('rejects private DNS answers before connecting and pre-cancelled transfers before DNS', async () => {
    const { deps } = network(200, truncated());
    await expect(downloadNodeArchive(AbortSignal.abort(), vi.fn(), deps)).rejects.toThrow();
    expect(deps.resolveHost).not.toHaveBeenCalled();
    vi.spyOn(deps, 'resolveHost').mockResolvedValue(['127.0.0.1']);
    await expect(
      downloadNodeArchive(new AbortController().signal, vi.fn(), deps),
    ).rejects.toMatchObject({ reason: 'network' });
    expect(deps.openConnection).not.toHaveBeenCalled();
  });
  it('disposes of short, over-limit and untrusted bytes without declaring a verified download', async () => {
    const signal = new AbortController().signal;
    const wrongLength = network(200, truncated(), nodeRelease.bytes + 1);
    await expect(downloadNodeArchive(signal, vi.fn(), wrongLength.deps)).rejects.toMatchObject({
      reason: 'network',
    });
    const short = network(200, truncated());
    await expect(downloadNodeArchive(signal, vi.fn(), short.deps)).rejects.toMatchObject({
      reason: 'integrity',
    });
    expect(short.dispose).toHaveBeenCalledOnce();
    async function* invalid() {
      const chunk = Buffer.alloc(1024 * 1024);
      for (let remaining = nodeRelease.bytes; remaining > 0; remaining -= chunk.length)
        yield Promise.resolve(chunk.subarray(0, Math.min(chunk.length, remaining)));
    }
    const invalidArchive = network(200, invalid());
    await expect(downloadNodeArchive(signal, vi.fn(), invalidArchive.deps)).rejects.toMatchObject({
      reason: 'integrity',
    });
    expect(invalidArchive.dispose).toHaveBeenCalledOnce();
  });
});
