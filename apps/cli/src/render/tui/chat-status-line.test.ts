/**
 * The chat's status line as the chat builds it from the store's state ([ADR-0146](../../../../../docs/decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md)
 * §2, MVP-11 step 7a): the data read from the state exactly as the old footer read it, the provider that is new, the cost in the two forms the
 * pure model takes, and the one-row guarantee in the state that used to wrap (usage unknown). The wording, the order of loss and the hostile
 * text are `status-line.test.ts`'s; this is the wiring between the state and that model.
 */
import { describe, expect, it } from 'vitest';

import { chatGrid } from './chat-grid.js';
import { withGlyphForm } from './glyphs.js';
import { chatCostForms, contextFullnessPercent } from './chat-projection.js';
import { chatStatusLine } from './chat-status.js';
import {
  initialSessionViewState,
  INLINE_TRANSCRIPT_BOUND,
  type SessionViewState,
} from './session-view-model.js';
import { displayWidth } from './viewport.js';

const MODEL = 'claude-sonnet-4-6';

/** Microcents of an amount: the store holds USD × 100,000,000. */
const usd = (amount: number): number => Math.round(amount * 100_000_000);

const fresh = (over: Partial<SessionViewState> = {}): SessionViewState => ({
  ...initialSessionViewState({ model: MODEL, transcript: [] }, INLINE_TRANSCRIPT_BOUND),
  ...over,
});

const VERIFIED = { unverified: false, pendingInvocations: 0, unknownCalls: 0 };

const meter = { tokens: 12345, calls: 5, incomplete: false };
describe('the chat meter', () => {
  it('keeps the saved chat cap distinct from observed usage and window fullness', () => {
    const state = fresh({
      meter,
      chatTokenCap: 20000,
      usageCoverage: VERIFIED,
      unpricedCalls: 5,
      lastInputTokens: 50,
      contextWindowTokens: 100,
    });
    const facts = { mode: 'ask', provider: 'anthropic' } as const;
    const line = chatStatusLine(state, facts, 80).text;
    expect(line).toContain('12,345 tokens');
    expect(line).toContain('price unknown');
    expect(line).toContain('Chat cap 20,000');
    expect(line).not.toContain('Window used');
    expect(line).not.toContain('12,345 /');
    expect(displayWidth(line)).toBeLessThanOrEqual(80);
    expect(chatStatusLine({ ...state, chatTokenCap: 'unverified' }, facts, 160).text).toContain(
      'Chat cap unverified',
    );
    expect(chatStatusLine({ ...state, chatTokenCap: 0 }, facts, 160).text).not.toContain(
      'Chat cap',
    );
  });

  it('drops the optional price as a whole before cutting the meter', () => {
    expect(
      chatCostForms(
        fresh({ meter, cumulativeCostMicrocents: usd(0.1235), usageCoverage: VERIFIED }),
      ),
    ).toEqual({
      full: '12,345 tokens · Est. $0.1235',
      short: '12,345 tokens',
      qualified: false,
    });
  });
  it.each([
    ['2 usage pending', { usageCoverage: { ...VERIFIED, pendingInvocations: 2 } }],
    ['usage unknown for 1 call', { usageCoverage: { ...VERIFIED, unknownCalls: 1 } }],
    ['usage unverified', {}],
  ] as const)('qualifies known tokens when %s', (qualification, over) => {
    const forms = chatCostForms(fresh({ meter, cumulativeCostMicrocents: usd(0.05), ...over }));
    expect(forms.short).toBe('12,345 known tokens · incomplete');
    expect(forms.full).toBe(forms.short + ' · ' + qualification + ' · Est. $0.0500 recorded');
    expect(forms.qualified).toBe(true);
  });
  it('keeps unpriced calls visible even at the floor', () => {
    const forms = chatCostForms(
      fresh({
        meter,
        usageCoverage: VERIFIED,
        unpricedCalls: 3,
        cumulativeCostMicrocents: usd(0.05),
      }),
    );
    expect(forms.short).toBe('12,345 tokens · price unknown');
    expect(forms.full).toBe(forms.short + ' for 3 calls · Est. $0.0500 recorded');
    expect(forms.qualified).toBe(true);
  });
  it('shows a measured zero separately from no calls and missing usage', () => {
    expect(chatCostForms(fresh()).short).toBe('Usage unavailable');
    expect(chatCostForms(fresh({ usageCoverage: VERIFIED })).short).toBe('No recorded usage');
    expect(
      chatCostForms(fresh({ meter: { ...meter, tokens: 0 }, usageCoverage: VERIFIED })).short,
    ).toBe('0 tokens');
  });
});

describe('the context figure', () => {
  it('is the last turn’s input as a percentage of the window, clamped, and absent without a window or a turn', () => {
    expect(
      contextFullnessPercent(fresh({ lastInputTokens: 180_000, contextWindowTokens: 1_000_000 })),
    ).toBe(18);
    expect(
      contextFullnessPercent(fresh({ lastInputTokens: 1_500_000, contextWindowTokens: 1_000_000 })),
    ).toBe(100);
    expect(contextFullnessPercent(fresh({ contextWindowTokens: 1_000_000 }))).toBeUndefined();
    // A model the catalogue has no window for (a custom endpoint's, or none bound yet) has no figure to give.
    const unbound = initialSessionViewState(undefined, INLINE_TRANSCRIPT_BOUND);
    expect(contextFullnessPercent({ ...unbound, lastInputTokens: 100 })).toBeUndefined();
    expect(
      contextFullnessPercent({ ...unbound, lastInputTokens: 100, contextWindowTokens: 0 }),
    ).toBeUndefined();
  });
});

describe('the chat’s status line from the state', () => {
  const FACTS = { mode: 'ask', provider: 'anthropic' } as const;

  it.each([false, true])(
    'preserves the instruction warning when counts are optional (plain %s)',
    (plain) => {
      const state = fresh({
        turnCount: 1,
        meter: { tokens: 1900, calls: 1, incomplete: false },
        cumulativeCostMicrocents: usd(0.01),
        usageCoverage: VERIFIED,
        lastInputTokens: 1000,
        contextWindowTokens: 100000,
        instructionUsage: { sources: 2, tokens: 500, partial: true },
      });
      for (const columns of [80, 81, 87, 100, 120, 160]) {
        const width = chatGrid(columns).content;
        const render = (snapshot: SessionViewState) =>
          withGlyphForm(plain, () => chatStatusLine(snapshot, FACTS, width).text);
        const line = render(state);
        expect(line).toContain('instr partial');
        expect(line).toContain('ask mode');
        expect(line).toContain('1,900 tokens');
        expect(displayWidth(line)).toBeLessThanOrEqual(width);
        const complete = {
          ...state,
          instructionUsage: { sources: 2, tokens: 500, partial: false },
        };
        expect(render(complete)).not.toMatch(/instr (partial|pending)/u);
        expect(render({ ...complete, instructionsPending: true })).toContain('instr pending');
        expect(render({ ...state, instructionsPending: true })).toContain('instr partial');
      }
    },
  );

  it('reads provider, model, mode, turns, cost and context, in that order', () => {
    const state = fresh({
      turnCount: 42,
      meter,
      cumulativeCostMicrocents: usd(0.1235),
      usageCoverage: VERIFIED,
      lastInputTokens: 180_000,
      contextWindowTokens: 1_000_000,
    });
    expect(chatStatusLine(state, FACTS, 120).text).toBe(
      'anthropic · claude-sonnet-4-6 · ask mode · 42 turns · 12,345 tokens - Est. $0.1235 · Window used 18%',
    );
  });

  it('puts the effort after the mode, reading as the picker reads the tier', () => {
    const state = fresh({ turnCount: 1, usageCoverage: VERIFIED });
    expect(chatStatusLine(state, { ...FACTS, reasoningEffort: 'high' }, 120).text).toBe(
      'anthropic · claude-sonnet-4-6 · ask mode · effort high · 1 turn · No recorded usage',
    );
  });

  it.each([
    ['ask', 'ask mode'],
    ['plan', 'plan mode'],
    ['accept-edits', 'accept-edits mode'],
    ['auto', 'auto mode'],
  ] as const)(
    'writes the mode %s as `%s`: never a bare word, with colour or without it',
    (mode, written) => {
      expect(chatStatusLine(fresh(), { ...FACTS, mode }, 120).text).toContain(` · ${written} · `);
    },
  );

  it('starts at the model where the host does not know the provider, and leaves out a model the session has not bound yet', () => {
    expect(
      chatStatusLine(fresh(), { mode: 'ask' }, 120).text.startsWith('claude-sonnet-4-6 · '),
    ).toBe(true);
    const unbound = initialSessionViewState(undefined, INLINE_TRANSCRIPT_BOUND);
    expect(chatStatusLine(unbound, { mode: 'ask' }, 120).text.startsWith('ask mode · ')).toBe(true);
  });

  it.each([80, 100, 120])(
    'is ONE row of at most %s columns in the usage-unknown state, however many things the line carries',
    (columns) => {
      // The state that used to wrap the footer onto a second row: no coverage yet, an effort, a long model id, a turn count and a context figure.
      const state = fresh({
        model: 'claude-sonnet-4-6-20251101-extended',
        turnCount: 1234,
        meter,
        cumulativeCostMicrocents: usd(1234.5678),
        lastInputTokens: 900_000,
        contextWindowTokens: 1_000_000,
      });
      const { text } = chatStatusLine(state, { ...FACTS, reasoningEffort: 'high' }, columns);
      expect(text, 'no line break').not.toContain('\n');
      expect(displayWidth(text)).toBeLessThanOrEqual(columns);
      expect(text).toContain('ask mode');
      expect(text).toContain('effort high');
      expect(text).toContain('12,345 known tokens - incomplete');
      expect(text).not.toMatch(/\$[0-9,.]+(?![0-9,.]| recorded)/u);
    },
  );

  it('uses the whole width: the chat draws at column 0, so its budget is the columns and not the Home’s 74 of 80', () => {
    const state = fresh({
      turnCount: 42,
      meter,
      cumulativeCostMicrocents: usd(0.1235),
      usageCoverage: VERIFIED,
    });
    const full = chatStatusLine(state, { ...FACTS, reasoningEffort: 'high' }, 400);
    const width = displayWidth(full.text);
    expect(chatStatusLine(state, { ...FACTS, reasoningEffort: 'high' }, width).cut).toEqual([]);
    expect(chatStatusLine(state, { ...FACTS, reasoningEffort: 'high' }, width - 1).cut).toEqual([
      'turns',
    ]);
  });
});

it('labels a reviewed on/off tier consistently in the footer', () => {
  const state = fresh({ model: 'example-review' });
  expect(
    chatStatusLine(
      state,
      { mode: 'ask', reasoningEffort: 'medium', effortTiers: ['off', 'medium'] },
      120,
    ).text,
  ).toContain('effort on');
  expect(
    chatStatusLine(
      state,
      { mode: 'ask', reasoningEffort: 'medium', effortTiers: ['medium', 'high'] },
      120,
    ).text,
  ).toContain('effort medium');
});
