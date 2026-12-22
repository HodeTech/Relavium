/** The popup and the plain notice share amounts, coverage, sanitized labels and order. */
import { LEGACY_COST_SENTINEL, type SessionCostRow } from '@relavium/db';
import { describe, expect, it } from 'vitest';

import type { CatalogEntry } from '../workflows/catalog.js';
import {
  catalogNotice,
  catalogParts,
  costLineText,
  costNotice,
  costParts,
  NO_PROJECT_NOTICE,
} from './repl-info.js';

const row = (over: Partial<SessionCostRow> & { model: string }): SessionCostRow => ({
  modelCatalogId: undefined,
  inputTokens: over.callCount === 0 ? 0 : 100,
  outputTokens: over.callCount === 0 ? 0 : 200,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  conservativeMicrocents: 0,
  costMicrocents: 0,
  callCount: 1,
  unpricedCalls: 0,
  isLegacy: false,
  ...over,
});
const entry = (slug: string, valid = true): CatalogEntry => ({
  slug,
  name: undefined,
  tags: [],
  path: `${slug}.relavium.yaml`,
  valid,
});
const COMPLETE = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };

interface Fixture {
  readonly args: Parameters<typeof costNotice>;
  /** The recorded usage, pricing scope and separate holds, before context notes. */
  readonly expected: string;
}

const COST: Readonly<Record<string, Fixture>> = {
  empty: {
    args: [0, []],
    expected:
      'Usage unavailable · usage unverified\nCheck your provider for remaining usage and billing.',
  },
  totalOnly: {
    args: [5_000_000, []],
    expected:
      'Usage unavailable · usage unverified · Est. $0.0500 recorded · breakdown incomplete\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.',
  },
  held: {
    args: [
      0,
      [row({ model: 'claude-haiku-4-5', callCount: 0, conservativeMicrocents: 900 })],
      { coverage: COMPLETE },
    ],
    expected:
      'Usage unavailable\nCheck your provider for remaining usage and billing.\n  claude-haiku-4-5  (no completed call)  — ~$0.000009 estimated, possibly billed',
  },
  both: {
    args: [
      10_000,
      [
        row({
          model: 'claude-opus-4-8',
          costMicrocents: 10_000,
          callCount: 2,
          conservativeMicrocents: 450,
        }),
      ],
      { coverage: COMPLETE },
    ],
    expected:
      '300 tokens · Est. $0.0001\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  claude-opus-4-8  (2 calls, 300 tokens)  Est. $0.0001  — ~$0.0000045 estimated, possibly billed',
  },
  two: {
    args: [
      10_000,
      [
        row({ model: 'claude-opus-4-8', costMicrocents: 7500, callCount: 3 }),
        row({ model: 'claude-sonnet-4-6', costMicrocents: 2500, callCount: 1 }),
      ],
      { coverage: COMPLETE },
    ],
    expected:
      '600 tokens · Est. $0.0001\n200 net input · 400 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  claude-opus-4-8  (3 calls, 300 tokens)  Est. $0.000075\n  claude-sonnet-4-6  (1 call, 300 tokens)  Est. $0.000025',
  },
  unpriced: {
    args: [
      0,
      [row({ model: 'gpt-5.4-pro', callCount: 2, unpricedCalls: 2 })],
      { coverage: COMPLETE },
    ],
    expected:
      '300 tokens · price unknown\n100 net input · 200 output · 0 cache read · 0 cache write\nCheck your provider for remaining usage and billing.\n  gpt-5.4-pro  (2 calls, 300 tokens)  price unknown',
  },
  partlyUnpriced: {
    args: [
      500,
      [row({ model: 'gpt-5.4-pro', costMicrocents: 500, callCount: 5, unpricedCalls: 2 })],
    ],
    expected:
      '300 known tokens · incomplete · usage unverified · Est. $0.000005 recorded · 3 of 5 calls fully priced · price unknown for 2\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  gpt-5.4-pro  (5 calls, 300 known tokens · incomplete · usage unverified)  Est. $0.000005 recorded · 3 of 5 calls fully priced · price unknown for 2',
  },
  legacy: {
    args: [
      4200,
      [
        row({
          model: LEGACY_COST_SENTINEL,
          isLegacy: true,
          costMicrocents: 4200,
          callCount: 0,
          inputTokens: 0,
          outputTokens: 0,
        }),
      ],
      { coverage: COMPLETE },
    ],
    expected:
      'Usage unavailable · Est. $0.000042 recorded · breakdown incomplete\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  Est. $0.000042  before per-model attribution — breakdown unavailable (this spend predates it)',
  },
  legacyBeside: {
    args: [
      10_000,
      [
        row({ model: 'claude-opus-4-8', costMicrocents: 6000, callCount: 3 }),
        row({
          model: LEGACY_COST_SENTINEL,
          isLegacy: true,
          costMicrocents: 4000,
          callCount: 0,
          inputTokens: 0,
          outputTokens: 0,
        }),
      ],
      { coverage: COMPLETE },
    ],
    expected:
      '300 known tokens · incomplete · Est. $0.0001 recorded · breakdown incomplete\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  claude-opus-4-8  (3 calls, 300 tokens)  Est. $0.00006\n  Est. $0.00004  before per-model attribution — breakdown unavailable (this spend predates it)',
  },
  sentinelNamed: {
    args: [
      3000,
      [row({ model: LEGACY_COST_SENTINEL, isLegacy: false, costMicrocents: 3000, callCount: 4 })],
      { coverage: COMPLETE },
    ],
    expected:
      '300 tokens · Est. $0.00003\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  (pre-2.6.C)  (4 calls, 300 tokens)  Est. $0.00003',
  },
  escape: {
    args: [100, [row({ model: `evil\u001b[31m`, costMicrocents: 100 })]],
    expected:
      '300 known tokens · incomplete · usage unverified · Est. $0.000001 recorded\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  evil  (1 call, 300 known tokens · incomplete · usage unverified)  Est. $0.000001 recorded',
  },
  released: {
    args: [500, [], { released: 1_200 }],
    expected:
      'Usage unavailable · usage unverified · Est. $0.000005 recorded · breakdown incomplete\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\nReleased ~$0.000012 of estimated-but-unconfirmed spend back to the cap.',
  },
  releasedZero: {
    args: [500, [], { released: 0 }],
    expected:
      'Usage unavailable · usage unverified · Est. $0.000005 recorded · breakdown incomplete\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.',
  },
  broken: {
    args: [500, [], { durabilityBroken: true }],
    expected:
      'Usage unavailable · usage unverified · Est. $0.000005 recorded · breakdown incomplete\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\nwarning: a conservative commitment could not be written durably — the cap still holds in this session, but a resume would not see it. Use /cost --release to clear it deliberately.',
  },
  usageOnly: {
    args: [
      500,
      [row({ model: 'a-model', costMicrocents: 500 })],
      {
        coverage: COMPLETE,
        models: [
          { model: 'a-model', coverage: COMPLETE },
          {
            model: 'usage-only-model',
            coverage: { unverified: false, pendingInvocations: 1, unknownCalls: 2 },
          },
        ],
      },
    ],
    expected:
      '300 tokens · Est. $0.000005\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\n  usage-only-model — Usage unavailable · 1 usage pending · usage unknown for 2 calls\n  a-model  (1 call, 300 tokens)  Est. $0.000005',
  },
  everything: {
    args: [
      10_000,
      [
        row({
          model: 'claude-opus-4-8',
          costMicrocents: 6000,
          callCount: 3,
          unpricedCalls: 1,
          conservativeMicrocents: 450,
        }),
        row({ model: 'zz', callCount: 0, conservativeMicrocents: 70 }),
        row({
          model: LEGACY_COST_SENTINEL,
          isLegacy: true,
          costMicrocents: 4000,
          callCount: 0,
          inputTokens: 0,
          outputTokens: 0,
        }),
      ],
      {
        coverage: { unverified: true, pendingInvocations: 1, unknownCalls: 2 },
        durabilityBroken: true,
        released: 3_000,
        models: [
          { model: 'claude-opus-4-8', coverage: COMPLETE },
          { model: 'only-usage', coverage: COMPLETE },
        ],
      },
    ],
    expected:
      '300 known tokens · incomplete · usage unverified · 1 usage pending · usage unknown for 2 calls · Est. $0.0001 recorded · breakdown incomplete · price unknown for 1 call\n100 net input · 200 output · 0 cache read · 0 cache write\nYour provider may apply different rates.\nCheck your provider for remaining usage and billing.\nReleased ~$0.00003 of estimated-but-unconfirmed spend back to the cap.\nwarning: a conservative commitment could not be written durably — the cap still holds in this session, but a resume would not see it. Use /cost --release to clear it deliberately.\n  only-usage — No recorded usage\n  claude-opus-4-8  (3 calls, 300 tokens)  Est. $0.00006 recorded · 2 of 3 calls fully priced · price unknown for 1  — ~$0.0000045 estimated, possibly billed\n  zz  (no completed call)  — ~$0.0000007 estimated, possibly billed\n  Est. $0.00004  before per-model attribution — breakdown unavailable (this spend predates it)',
  },
};

describe('costNotice preserves the money and coverage lines when it adds cache usage', () => {
  it.each(Object.entries(COST))('%s', (_name, fixture) => {
    const totalIncludesUsage = fixture.args[1].some((row) => !row.isLegacy && row.callCount > 0);
    const suffix = totalIncludesUsage ? '\nCache: no cache tokens recorded' : '';
    expect(costNotice(...fixture.args)).toBe(fixture.expected + suffix);
  });
});

describe('the parts of the notice', () => {
  it.each(Object.entries(COST))(
    '%s: the notice is the total, then the notes, then the rows, one per line, a model id sanitised',
    (_name, fixture) => {
      const parts = costParts(...fixture.args);
      const lines = [
        parts.total,
        ...[...parts.notes, ...parts.rows].map((line) =>
          costLineText(line, (model) =>
            // the notice's own sanitiser: control characters out
            // eslint-disable-next-line no-control-regex -- the point of the fixture
            model.replaceAll(/\u001b\[[0-9;]*m/gu, ''),
          ),
        ),
      ];
      expect(lines.join('\n')).toBe(fixture.expected);
    },
  );

  it('keeps a model id raw in its own field: a surface decides how to draw it, and no other field carries one', () => {
    const parts = costParts(100, [row({ model: 'ZQX\u001b[31mQXZ', costMicrocents: 100 })]);
    expect(parts.rows[0]?.model).toBe('ZQX\u001b[31mQXZ');
    expect(parts.rows[0]?.head).not.toContain('ZQX');
    expect(parts.rows[0]?.tail).not.toContain('ZQX');
    expect(parts.total).not.toContain('\u001b');
    // A usage-only model is a note with the same field.
    const only = costParts(0, [], { models: [{ model: 'only\u001b[31m', coverage: COMPLETE }] });
    expect(only.notes.find((note) => note.model !== undefined)?.model).toBe('only\u001b[31m');
  });

  it('a legacy row, a released note and the durability warning carry no model', () => {
    const legacy = costParts(
      4200,
      [row({ model: LEGACY_COST_SENTINEL, isLegacy: true, costMicrocents: 4200 })],
      { released: 100, durabilityBroken: true },
    );
    expect(legacy.rows[0]?.model).toBeUndefined();
    expect(legacy.notes.every((note) => note.model === undefined)).toBe(true);
  });
});

describe('catalogNotice is exactly what it was before the split', () => {
  it.each([
    [
      'both kinds, an invalid entry kept',
      [entry('deploy'), entry('broken', false)],
      [entry('coder')],
      'Workflows (2):\n  deploy\n  broken (invalid)\nAgents (1):\n  coder',
    ],
    ['one kind empty', [entry('deploy')], [], 'Workflows (1):\n  deploy\nAgents: none'],
    ['an empty project', [], [], 'No workflows or agents found in this project.'],
    ['an escape in a slug', [entry('evil\u001b[31m')], [], 'Workflows (1):\n  evil\nAgents: none'],
  ])('%s', (_name, workflows, agents, was) => {
    expect(catalogNotice(workflows, agents)).toBe(was);
  });

  it('says the catalog as parts: an empty project, or two sections with their headings and their entries, a slug raw', () => {
    expect(catalogParts([], [])).toEqual({ kind: 'empty' });
    const parts = catalogParts([entry('a\u001b[31mb'), entry('c', false)], []);
    expect(parts).toEqual({
      kind: 'sections',
      sections: [
        {
          heading: 'Workflows (2):',
          entries: [
            { slug: 'a\u001b[31mb', valid: true },
            { slug: 'c', valid: false },
          ],
        },
        { heading: 'Agents: none', entries: [] },
      ],
    });
  });

  it('the no-project line is one constant, path-free', () => {
    expect(NO_PROJECT_NOTICE).toBe('No .relavium/ project found from the current directory.');
  });
});

it('separates the live chat cap from per-worker limits and exact money policies', () => {
  const report = costNotice(0, [row({ model: 'unpriced', unpricedCalls: 1 })], {
    coverage: COMPLETE,
    budget: { kind: 'available', used: 200, cap: 1500 },
    activeBudgets: {
      chatCost: 1,
      warnOnly: true,
      strict: false,
      worker: { tokens: 4000, cost: 0 },
    },
  });
  expect(report).toContain('300 tokens · price unknown');
  expect(report).toContain('Chat token budget · 200 of 1,500 tokens used');
  expect(report).toContain('Worker token budget · 4,000 per worker · before each follow-up');
  expect(report).toContain('Chat cost budget · $0.00000001 · warn only');
  expect(report).toContain('Worker cost budget · Off');
  const strict = costNotice(0, [], {
    coverage: COMPLETE,
    budget: { kind: 'off' },
    activeBudgets: { chatCost: 0, warnOnly: true, strict: true },
  });
  expect(strict).toContain('Chat cost budget · Off · strict pricing');
  expect(strict).not.toContain('warn only');
  expect(strict).not.toContain('Worker');
});
