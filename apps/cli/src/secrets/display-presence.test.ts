import { describe, expect, it, vi } from 'vitest';
import { displayPresence } from './display-presence.js';
import type { KeychainDisplay } from './keychain.js';

function fixture() {
  let generation = {};
  const held: { signal: AbortSignal; release: () => void }[] = [];
  const read = vi.fn<KeychainDisplay['read']>(
    (_account, signal) =>
      new Promise((resolve) => {
        held.push({ signal, release: () => resolve('present') });
      }),
  );
  const probe = { generation: () => generation, read };
  const query = displayPresence(probe);
  return {
    held,
    read,
    probe,
    query,
    mutate: () => {
      generation = {};
    },
  };
}

describe('display-only account observations', () => {
  it('joins equivalent waiting reads only, never a started or completed observation', async () => {
    const { held, read, query } = fixture();
    const request = () => query('a', 'one', new AbortController().signal, () => true);
    const first = request();
    const second = request();
    expect(read).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    const late = request();
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    held[0]?.release();
    await expect(Promise.all([first, second])).resolves.toEqual(['present', 'present']);
    const newer = request();
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(3);
    held[1]?.release();
    held[2]?.release();
    await expect(Promise.all([late, newer])).resolves.toEqual(['present', 'present']);
  });

  it('isolates owner, account, binding revision, mutation and each waiter', async () => {
    const { held, read, probe, query, mutate } = fixture();
    const signal = new AbortController().signal;
    const obsolete = query('a', 'one', signal, () => true);
    mutate();
    let valid = true;
    const group = [
      query('a', 'one', signal, () => valid),
      query('a', 'one', signal, () => true),
      query('a', 'two', signal, () => true),
      query('b', 'one', signal, () => true),
      displayPresence(probe)('a', 'one', signal, () => true),
    ];
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(4);
    valid = false;
    for (const row of held) row.release();
    await expect(obsolete).resolves.toBeUndefined();
    await expect(Promise.all(group)).resolves.toEqual([
      undefined,
      'present',
      'present',
      'present',
      'present',
    ]);
  });

  it('detaches each waiter immediately and stops only when the last one leaves', async () => {
    const { held, read, query } = fixture();
    const a = new AbortController();
    const b = new AbortController();
    const c = new AbortController();
    const obsolete = query('a', 'one', c.signal, () => true);
    c.abort();
    const first = query('a', 'two', a.signal, () => true);
    const second = query('a', 'two', b.signal, () => true);
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    a.abort();
    await expect(first).resolves.toBeUndefined();
    expect(held[0]?.signal.aborted).toBe(false);
    b.abort();
    expect(held[0]?.signal.aborted).toBe(true);
    await expect(second).resolves.toBeUndefined();
    held[0]?.release();
    await expect(obsolete).resolves.toBeUndefined();
    await expect(query('a', 'one', a.signal, () => true)).resolves.toBeUndefined();
    expect(read).toHaveBeenCalledOnce();
  });

  it('bounds simultaneous waiters without starting extra work', async () => {
    const { held, read, query } = fixture();
    const results = Array.from({ length: 40 }, () =>
      query('a', 'one', new AbortController().signal, () => true),
    );
    await Promise.resolve();
    expect(read).toHaveBeenCalledOnce();
    held[0]?.release();
    const observed = await Promise.all(results);
    expect(observed.filter((status) => status === 'present')).toHaveLength(16);
    expect(observed.filter((status) => status === undefined)).toHaveLength(24);
  });

  it('limits cancelled work queued within one turn and releases capacity at the next', async () => {
    const { read, held, query } = fixture();
    const cancelled = Array.from({ length: 40 }, (unused, index) => {
      const controller = new AbortController();
      const result = query('a', String(index), controller.signal, () => true);
      controller.abort();
      return result;
    });
    const request = () => query('a', 'new', new AbortController().signal, () => true);
    await expect(request()).resolves.toBeUndefined();
    await Promise.all(cancelled);
    expect(read).not.toHaveBeenCalled();
    const fresh = request();
    await Promise.resolve();
    held[0]?.release();
    await expect(fresh).resolves.toBe('present');
  });

  it('bounds delayed native work even when cancellation is ignored', async () => {
    const { read, held, query } = fixture();
    for (let i = 0; i < 40; i++) {
      const stop = new AbortController();
      const result = query('a', 'one', stop.signal, () => true);
      await Promise.resolve();
      stop.abort();
      await expect(result).resolves.toBeUndefined();
    }
    expect(read).toHaveBeenCalledTimes(4);
    for (const row of held) row.release();
    await Promise.resolve();
    const fresh = query('a', 'one', new AbortController().signal, () => true);
    await Promise.resolve();
    held[4]?.release();
    await expect(fresh).resolves.toBe('present');
  });

  it('withholds a changed generation and native failures, including a thrown guard', async () => {
    const { query, held, mutate, read } = fixture();
    const signal = new AbortController().signal;
    const stale = query('a', 'one', signal, () => true);
    await Promise.resolve();
    mutate();
    held[0]?.release();
    await expect(stale).resolves.toBeUndefined();
    await expect(
      query('a', 'one', signal, () => {
        throw new Error('closed');
      }),
    ).resolves.toBeUndefined();
    read.mockRejectedValueOnce(new Error('private'));
    await expect(query('a', 'one', signal, () => true)).resolves.toBeUndefined();
  });
});
