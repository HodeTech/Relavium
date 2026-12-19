import { describe, expect, it } from 'vitest';
import {
  diagnosticFact,
  diagnosticLine,
  readDiagnosticLine,
  DIAGNOSTIC_SITES,
} from './diagnostic-incident.js';

const stamp = {
  version: 1,
  utc: '2026-12-19T01:02:03Z',
  platform: 'darwin',
  node: 22,
  product: '0.1.1',
  order: 2,
};
const tool = {
  site: 'tool_failed',
  stream: 1,
  event: 'agent:tool_result',
  sequence: 6,
  delivery: 'unknown',
};
const record = { ...stamp, ...tool };

describe('private incident vocabulary (ADR-0234)', () => {
  it('rebuilds each classified site from closed values and a second-precision envelope', () => {
    for (const site of Object.keys(DIAGNOSTIC_SITES)) {
      const fields = {
        ...stamp,
        site,
        ...(site === 'provider_recovered'
          ? { operation: 1, attempt: 1, occurrence: 2, recovery: 'continued' }
          : {}),
      };
      const line = diagnosticLine(fields);
      expect(line).toBeDefined();
      if (line === undefined) throw new Error('missing row');
      expect(line.length).toBeLessThan(1024);
      expect(readDiagnosticLine(line)).toEqual(fields);
    }
    const text = diagnosticLine(record);
    expect(text).toBeDefined();
    if (text === undefined) throw new Error('missing record');
    expect(readDiagnosticLine(text)).toEqual(record);
    expect(diagnosticFact(tool)).toEqual(tool);
    expect(diagnosticFact(record)).toBeUndefined();
    expect(diagnosticLine(tool)).toBeUndefined();
  });
  it('rejects accessors and unreviewed keys before validation, without consulting an exception', () => {
    let invoked = 0;
    const poison = () => {
      invoked++;
      throw new Error('private fixture');
    };
    const extra = Object.defineProperty({ ...tool }, 'cause', { get: poison });
    const field = Object.defineProperty({ ...tool }, 'site', { get: poison, enumerable: true });
    const named = Object.defineProperty({ ...tool }, 'path', { value: 'sensitive' });
    const nested = {
      ...tool,
      site: {
        toString: poison,
        toJSON: poison,
        get then() {
          return poison();
        },
      },
    };
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const getter = Object.defineProperty({ ...record }, 'utc', { get: poison });
    for (const raw of [
      null,
      0,
      [],
      extra,
      field,
      nested,
      named,
      revoked.proxy,
      { ...tool, [Symbol('x')]: 1 },
      { ...tool, message: 'extra' },
    ])
      expect(diagnosticFact(raw)).toBeUndefined();
    expect(diagnosticLine(getter)).toBeUndefined();
    expect(invoked).toBe(0);
  });
  it('admits no personal fields, arbitrary text, unknown variants or inconsistent order', () => {
    const canary = 'PRIVATE/name?a=b\n\u001b[2J';
    for (const value of [
      { site: '__proto__' },
      { site: 'constructor' },
      { site: canary },
      { stage: canary },
      { event: canary },
      { version: 2 },
      { delivery: canary },
      { order: Infinity },
      { attempt: -1 },
      { operation: 1 },
      { occurrence: 1 },
      { operation: 1, occurrence: 2 },
      { site: 'provider_recovered' },
      { attempt: 1.5 },
      { node: 9999 },
      { platform: 'local-name' },
      { product: '0.1.1-' + canary },
      { utc: '2026-02-31T08:30:00Z' },
      { stream: 0 },
      { sequence: Number.MAX_SAFE_INTEGER + 1 },
      { sequence: undefined },
      { attempt: null },
      { cause: canary },
      { id: canary },
      { stack: canary },
      { level: 'fatal' },
      { sessionId: '123' },
    ]) {
      expect(diagnosticLine({ ...record, ...value }) === undefined).toBe(true);
    }
    expect(diagnosticFact({ site: 'tool_failed', event: 'agent:tool_result' })).toBeUndefined();
    expect(diagnosticFact({ site: 'tool_failed', sequence: 1, stream: 1 })).toBeUndefined();
  });
  it('rejects duplicate keys, oversized, nested, noncanonical, truncated and foreign lines', () => {
    const row = diagnosticLine(record);
    if (!row) throw new Error('missing fixture');
    for (const line of [
      row + ' ',
      row + '\n',
      row.slice(0, -1),
      row.replace('{', '{"order":3,'),
      '['.repeat(1200),
      JSON.stringify({ ...record, site: 'foreign' }),
      'not-json',
      'null',
    ])
      expect(readDiagnosticLine(line)).toBeUndefined();
  });
});
