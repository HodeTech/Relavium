import type { LlmRequest } from '@relavium/llm';
import { describe, expect, it } from 'vitest';

import { RequestPrefixCacheSimulator } from '../../test-support/request-prefix-cache.js';

function makeRequest(
  system: string,
  ...parts: { text: string; cacheBreakpoint?: true }[]
): LlmRequest {
  return {
    model: 'synthetic-model',
    system,
    cache: { enabled: true },
    messages: [{ role: 'user', content: parts.map((part) => ({ type: 'text', ...part })) }],
  };
}

describe('offline request prefix simulator', () => {
  it('reads only earlier writes and misses at the expiry boundary', () => {
    let now = 1;
    const simulator = new RequestPrefixCacheSimulator(512, () => now);
    const system = 'X'.repeat(4_000);
    const first = makeRequest(
      system,
      { text: 'stable', cacheBreakpoint: true },
      { text: 'tail A' },
    );
    const second = makeRequest(
      system,
      { text: 'stable', cacheBreakpoint: true },
      { text: 'tail B' },
    );
    const written = simulator.observe(first, 'full');
    expect(written.read).toBe(0);
    expect(written.written).toBeGreaterThan(512);
    now += 299_999;
    expect(simulator.observe(second, 'full').read).toBeGreaterThan(512);
    now += 300_000;
    expect(simulator.observe(second, 'full').read).toBe(0);
    const automaticOnly = new RequestPrefixCacheSimulator(512, () => now);
    automaticOnly.observe(makeRequest(system, { text: 'stable' }, { text: 'tail A' }), 'full');
    expect(automaticOnly.observe(second, 'full').read).toBe(0);
  });

  it.each([512, 2_048, 4_096])('honours the independent %i-token provider floor', (minimum) => {
    const simulator = new RequestPrefixCacheSimulator(minimum, () => 1);
    const short = makeRequest('X'.repeat((minimum - 20) * 4), {
      text: 'floor',
      cacheBreakpoint: true,
    });
    expect(simulator.observe(short, 'full').written).toBe(0);
    const long = makeRequest('Y'.repeat(minimum * 4), { text: 'floor', cacheBreakpoint: true });
    expect(simulator.observe(long, 'full').written).toBeGreaterThanOrEqual(minimum);
    expect(simulator.observe(long, 'full').read).toBeGreaterThanOrEqual(minimum);
  });

  it('requires an explicit nearby marker after growth beyond the twenty positions', () => {
    const simulator = new RequestPrefixCacheSimulator(512, () => 1);
    const system = 'X'.repeat(4_000);
    const more = Array.from({ length: 20 }, (_, index) => ({ text: 'suffix ' + index }));
    simulator.observe(makeRequest(system, { text: 'first' }), 'full');
    expect(simulator.observe(makeRequest(system, { text: 'first' }, ...more), 'full').read).toBe(0);
    const independent = new RequestPrefixCacheSimulator(512, () => 1);
    independent.observe(makeRequest(system, { text: 'first' }), 'full');
    expect(
      independent.observe(
        makeRequest(system, { text: 'first', cacheBreakpoint: true }, ...more),
        'full',
      ).read,
    ).toBeGreaterThan(512);
  });
});
