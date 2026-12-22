import { it, expect } from 'vitest';
import { costNotice } from './repl-info.js';

it.each([true, false])(
  'includes each title subset exactly once and qualifies both token checkpoints (budget %s)',
  (budget) => {
    const tally = { input: 24, output: 4, calls: 1, costMicrocents: 0, pending: 0, unknown: 0 };
    const notice = (unknown: number, input = 24, output = 4) =>
      costNotice(
        0,
        [
          {
            model: 'local',
            modelCatalogId: undefined,
            inputTokens: 72,
            outputTokens: 12,
            callCount: 3,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            conservativeMicrocents: 0,
            costMicrocents: 0,
            unpricedCalls: 0,
            isLegacy: false,
          },
        ],
        {
          ...(budget ? { budget: { kind: 'off' as const } } : {}),
          coverage: { unverified: false, pendingInvocations: 0, unknownCalls: unknown },
          titleUsage: {
            saved: { input, output },
            titles: { fromCreation: true, automatic: tally, suggestion: { ...tally, unknown } },
          },
        },
      );
    expect(notice(0)).toContain('Automatic titles · 1 settled · 24 in · 4 out');
    expect(notice(0)).toContain('Name suggestions · 1 settled · 24 in · 4 out');
    expect(notice(0)).toContain('Saved chat · 28 tokens · Title check · 84 tokens including names');
    expect(notice(0, 25, 3)).toContain('Title check · incomplete');
    expect(notice(0, 23, 5)).toContain('Title check · incomplete');
    expect(notice(1)).toContain('coverage incomplete · Title check · incomplete');
  },
);
