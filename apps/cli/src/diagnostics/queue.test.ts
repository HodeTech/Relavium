import { describe, it, expect } from 'vitest';
import { readDiagnosticLine } from '@relavium/shared';
import { IncidentQueue, diagnosticProduct } from './queue.js';

describe('bounded private incident queue', () => {
  it('keeps build metadata out of a valid diagnostic product', () => {
    expect(diagnosticProduct('0.1.1')).toBe('0.1.1');
    for (const version of ['0.2.0-rc.1', '0.2.0+private', '0.2.0-dev'])
      expect(diagnosticProduct(version)).toBe('0.2.0-dev');
  });
  it('protects failures and a reserved fatal slot and retains lost counts', () => {
    const q = new IncidentQueue();
    for (let i = 0; i < 300; i++) q.add({ site: 'runtime_warning' }, 10000, i);
    expect(q).toHaveLength(255);
    expect(q.lost.warn).toBe(45);
    q.add({ site: 'tool_failed' }, 10000, 300);
    q.add({ site: 'process_fatal' }, 10000, 301);
    const batch = q.begin();
    expect(batch?.rows.length).toBe(256);
    expect(batch?.lost).toEqual({ warn: 46, error: 0, fatal: 0, rejected: 0 });
    expect(batch?.rows.slice(-2).map((line) => readDiagnosticLine(line)?.site)).toEqual([
      'tool_failed',
      'process_fatal',
    ]);
    expect(Buffer.byteLength(batch?.rows.join('\n') ?? '')).toBeLessThan(256 * 1024);
  });
  it('never rewrites the uncertain prefix, discards unknown keys and never evaluates an accessor', () => {
    let reads = 0;
    const q = new IncidentQueue();
    const fact = {
      site: 'node_failed',
      get private() {
        reads++;
        return 'PRIVATE';
      },
    } as const;
    q.add(fact, 10000, 0);
    expect(reads).toBe(0);
    expect(q.lost.rejected).toBe(1);
    expect(q.begin()).toBeUndefined();
    for (let i = 1; i <= 255; i++) q.add({ site: 'runtime_warning' }, 10000, i);
    const batch = q.begin();
    if (!batch) throw new Error('no batch');
    q.add({ site: 'node_failed' }, 10000, 300);
    expect(q.lost.error).toBe(1);
    q.add({ site: 'process_fatal' }, 10000, 301);
    expect(q.begin()).toBe(batch);
    expect(JSON.stringify(batch).includes('PRIVATE')).toBe(false);
    q.accept(batch);
    expect(q.oldest).toBe(301);
    expect(q).toHaveLength(1);
  });
});
