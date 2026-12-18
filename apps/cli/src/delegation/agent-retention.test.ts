import { describe, it, expect, vi } from 'vitest';
import {
  AgentRetention,
  CONTEXT_OVERHEAD,
  HELD_CONTEXTS,
  HELD_BYTES,
  IDLE_CONTEXTS,
  IDLE_BYTES,
} from './agent-retention.js';

describe('chat-local conversation admission', () => {
  it('reuses the idle budget across three fill, reactivation and release cycles', () => {
    const ledger = new AgentRetention();
    for (let cycle = 0; cycle < 3; cycle++) {
      const first = {},
        second = {},
        extra = {};
      const old = vi.fn();
      const recent = vi.fn();
      const rest = Array.from({ length: IDLE_CONTEXTS - 2 }, () => ({}));
      ledger.park(first, 0, recent);
      ledger.park(second, 0, old);
      for (const key of rest) ledger.park(key, 0, () => {});
      expect(ledger.usage).toMatchObject({ idle: 16, idleBytes: 16 * CONTEXT_OVERHEAD });
      expect(ledger.take(first)).toBe(true);
      expect(ledger.usage.idle).toBe(15);
      ledger.park(first, 1, recent);
      expect(old).not.toHaveBeenCalled();
      ledger.park(extra, 0, () => {});
      expect(ledger.take(second)).toBe(false);
      expect(old).toHaveBeenCalledTimes(1);
      expect(recent).not.toHaveBeenCalled();
      expect(ledger.usage.idleBytes).toBe(16 * CONTEXT_OVERHEAD + 1);
      for (const key of [first, extra, ...rest]) expect(ledger.take(key)).toBe(true);
      expect(ledger.usage).toEqual({ idle: 0, idleBytes: 0, held: 0, heldBytes: 0 });
    }
  });
  it('charges overhead with bytes and protects other entries from a single oversized message', () => {
    const ledger = new AgentRetention();
    const release = vi.fn(),
      tooLarge = vi.fn(),
      item = {};
    const max = IDLE_BYTES - CONTEXT_OVERHEAD;
    ledger.park(item, max - 1, release);
    expect(ledger.usage.idleBytes).toBe(IDLE_BYTES - 1);
    ledger.park(item, max, release);
    expect(ledger.usage.idleBytes).toBe(IDLE_BYTES);
    ledger.park({}, max + 1, tooLarge);
    expect(tooLarge).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    ledger.park({}, 0, () => {});
    expect(release).toHaveBeenCalledTimes(1);
    expect(ledger.usage.idleBytes).toBe(CONTEXT_OVERHEAD);
  });
  it('holds across idle eviction, refuses over-count, preserves an existing pin and releases once', () => {
    const ledger = new AgentRetention();
    const release = vi.fn();
    const held = Array.from({ length: HELD_CONTEXTS }, () => ({}));
    for (const key of held) expect(ledger.hold(key, 0, release)).toBe(true);
    const active = {};
    ledger.park(active, 0, release);
    expect(ledger.hold(active, 0, release)).toBe(false);
    expect(ledger.take(active)).toBe(true);
    const [first] = held;
    if (!first) throw new Error('No holds');
    expect(ledger.hold(first, 2, release)).toBe(true);
    expect(ledger.hold(first, HELD_BYTES, release)).toBe(false);
    for (let n = 0; n < IDLE_CONTEXTS * 2; n++) ledger.park({}, 0, () => {});
    expect(ledger.usage).toMatchObject({ held: 32, heldBytes: 32 * CONTEXT_OVERHEAD + 2 });
    for (const owner of held) {
      expect(ledger.take(owner)).toBe(true);
      expect(ledger.take(owner)).toBe(false);
    }
    expect(release).not.toHaveBeenCalled();
    expect(ledger.usage.heldBytes).toBe(0);
  });
  it('does not exchange an invalid or oversized charge for fresh space', () => {
    const ledger = new AgentRetention();
    const release = vi.fn(),
      owner = {};
    for (const offset of [-1, 0, 1]) {
      expect(ledger.hold(owner, HELD_BYTES - CONTEXT_OVERHEAD + offset, release)).toBe(offset <= 0);
      expect(ledger.usage.heldBytes).toBe(HELD_BYTES + Math.min(offset, 0));
    }
    for (const invalid of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(ledger.hold(owner, invalid, release)).toBe(false);
      expect(ledger.usage.heldBytes).toBe(HELD_BYTES);
    }
    ledger.park(owner, 1, release);
    expect(ledger.usage).toMatchObject({
      held: 0,
      heldBytes: 0,
      idle: 1,
      idleBytes: CONTEXT_OVERHEAD + 1,
    });
  });
});
