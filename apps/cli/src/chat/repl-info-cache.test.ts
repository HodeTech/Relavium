import type { SessionCostRow } from '@relavium/db';
import { describe, expect, it } from 'vitest';

import { costNotice, costParts } from './repl-info.js';
import { costReportLines } from '../popups/cost-popup.js';

function usage(overrides: Partial<SessionCostRow>): SessionCostRow {
  return {
    model: 'fixture',
    modelCatalogId: undefined,
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costMicrocents: 0,
    conservativeMicrocents: 0,
    callCount: 1,
    unpricedCalls: 0,
    isLegacy: false,
    ...overrides,
  };
}

describe('recorded prompt cache usage in /cost', () => {
  it('agrees across the plain report and popup with mixed legacy money and fallback models', () => {
    const rows = [
      usage({
        model: 'prior',
        isLegacy: true,
        callCount: 0,
        inputTokens: 0,
        outputTokens: 0,
        costMicrocents: 7,
      }),
      usage({ model: 'primary', inputTokens: 100, cacheReadTokens: 4, cacheWriteTokens: 20 }),
      usage({ model: 'fallback', inputTokens: 34, cacheReadTokens: 6 }),
    ];
    const presentation = {
      composition: {
        totalTokens: 500,
        systemTokens: 40,
        regionTokens: 78,
        memoryNone: false,
        cacheEnabled: true,
      },
      longCacheTtlRequested: true,
    };
    const suffix = [
      'Cache: 10 tok read, 20 written · 6% of recorded input from cache',
      'Cache lifetime: 5m (the 1h setting is not priced yet)',
      'Workspace context: ~78 of ~500 tok in the last request (16%)',
    ];
    expect(costNotice(7, rows, presentation).split('\n').slice(-3)).toEqual(suffix);
    expect(
      costReportLines(
        {
          totalCostMicrocents: 7,
          rows,
          coverage: undefined,
          models: undefined,
          governor: undefined,
          presentation,
        },
        100,
      ).slice(-4, -1),
    ).toEqual(suffix);
  });

  it('reports a small positive read share without inventing an unreported write class', () => {
    const rows = [usage({ inputTokens: 10_000, cacheReadTokens: 1 })];
    expect(costParts(0, rows, { memoryNone: true }).context).toEqual([
      'Cache: 1 tok read · <1% of recorded input from cache',
      'Workspace context: not sent (this agent keeps no memory)',
    ]);
  });

  it('qualifies an out-of-range row or cross-model sum on both surfaces', () => {
    const max = Number.MAX_SAFE_INTEGER;
    const oversizedRow = usage({ cacheReadTokens: max + 1 });
    const exactModelRows = [
      usage({ model: 'primary', inputTokens: 0, outputTokens: 0, cacheReadTokens: max }),
      usage({ model: 'fallback', inputTokens: 0, outputTokens: 0, cacheWriteTokens: 2 }),
    ];
    for (const rows of [[oversizedRow], exactModelRows]) {
      const message = 'Cache: recorded token totals exceed the reporting range';
      expect(costNotice(0, rows).split('\n').at(-1)).toBe(message);
      expect(
        costReportLines(
          {
            totalCostMicrocents: 0,
            rows,
            coverage: undefined,
            models: undefined,
            governor: undefined,
          },
          100,
        ).at(-2),
      ).toBe(message);
    }
    expect(costParts(0, [oversizedRow]).rows[0]?.tail).toContain('Token total out of range');
    expect(costParts(0, exactModelRows).rows[0]?.tail).toContain(
      '9,007,199,254,740,991 known tokens',
    );
  });
});
