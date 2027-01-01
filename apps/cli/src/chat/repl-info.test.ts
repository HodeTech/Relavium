import { LEGACY_COST_SENTINEL, type SessionCostRow } from '@relavium/db';
import type { CompactionResult, TrimResult } from '@relavium/core';
import { describe, expect, it } from 'vitest';

import { REPL_COMMANDS_BY_NAME } from '../commands/repl-commands.js';
import type { CatalogEntry } from '../workflows/catalog.js';
import {
  catalogNotice,
  clearedNotice,
  compactionNotice,
  manualCompactionHeading,
  costNotice,
  receiptReviewLines,
  trimNotice,
  modelSwitchNotice,
} from './repl-info.js';

const entry = (slug: string, valid = true): CatalogEntry => ({
  slug,
  name: undefined,
  tags: [],
  path: `${slug}.relavium.yaml`,
  valid,
});

describe('costNotice', () => {
  it('keeps a live hold separate from a claim that no model was called', () => {
    const notice = costNotice(0, [], {
      coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      routeHeldMicrocents: 1,
    });
    expect(notice).toContain('Usage unavailable');
    expect(notice).toContain('Provider receipts hold $0.00000001');
    expect(notice).not.toContain('No model calls');
    expect(notice).not.toContain('Est. $');
    const coverage = { unverified: true, pendingInvocations: 0, unknownCalls: 1 };
    const empty = 'No open USD receipts for this conversation.';
    const reviewed = costNotice(0, [], { coverage, receipts: [] });
    expect(reviewed).not.toContain(empty);
    expect(reviewed).toContain('Usage unresolved');
    expect(reviewed).not.toContain('No-charge');
    expect(costNotice(0, [], { coverage, noChargeAttempt: 'unconfirmed' })).toContain(
      '$0 reserved · outcome unconfirmed',
    );
    const mixed = costNotice(500, [], {
      coverage,
      noChargeAttempt: 'settled',
      routeHeldMicrocents: 1,
    });
    expect(mixed).toContain('No-charge attempt on record · $0 reserved · settled at $0');
    expect(mixed).toContain('Provider receipts hold $0.00000001');
    expect(costNotice(500, [], { coverage, receipts: [] })).not.toContain(empty);
    expect(
      receiptReviewLines({
        coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
        receipts: [],
      }),
    ).toContain(empty);
    expect(costNotice(0, [], { coverage })).not.toContain(empty);
    expect(costNotice(0, [], { coverage, receipts: [], routeHeldMicrocents: 1 })).not.toContain(
      empty,
    );
    expect(costNotice(0, [], { coverage, receipts: [], durabilityBroken: true })).not.toContain(
      empty,
    );
  });

  it('formats the cumulative spend in USD (micro-cents → $X.XXXX)', () => {
    expect(costNotice(0, [])).toContain('Usage unavailable · usage unverified');
    expect(costNotice(5_000_000, [])).toContain('Est. $0.0500 recorded · breakdown incomplete');
  });
});

describe('catalogNotice', () => {
  it('groups workflows + agents with counts; flags invalid entries (never drops them)', () => {
    const notice = catalogNotice([entry('deploy'), entry('broken', false)], [entry('coder')]);
    expect(notice).toContain('Workflows (2):');
    expect(notice).toContain('  deploy');
    expect(notice).toContain('  broken (invalid)');
    expect(notice).toContain('Agents (1):');
    expect(notice).toContain('  coder');
  });

  it('says WHY an invalid entry is invalid: the parse reason the catalog holds, scrubbed and bounded, as `relavium list` says it', () => {
    const broken: CatalogEntry = {
      ...entry('broken', false),
      error: 'nodes.0.agent: unknown agent "coder"',
    };
    expect(catalogNotice([broken], [])).toContain(
      `  broken (invalid: nodes.0.agent: unknown agent "coder")`,
    );
    const hostile: CatalogEntry = {
      ...entry('hostile', false),
      error: `bad\u001b[2J\u202e text ${'x'.repeat(400)}`,
    };
    const notice = catalogNotice([hostile], []);
    expect(notice).not.toContain('\u001b');
    expect(notice).not.toContain('\u202e');
    const row = notice.split('\n').find((line) => line.includes('hostile')) ?? '';
    expect(
      row.endsWith('…)'),
      'a long reason is cut with the one ellipsis, inside the parentheses',
    ).toBe(true);
    expect(row.length).toBeLessThan(160);
  });

  it('an invalid entry that holds no reason stays `(invalid)`, never `(invalid: )`', () => {
    expect(catalogNotice([entry('broken', false)], [])).toContain('  broken (invalid)\n');
    expect(catalogNotice([{ ...entry('broken', false), error: '' }], [])).toContain(
      '  broken (invalid)',
    );
  });

  it('a single empty kind reads "none" (the other kind still lists)', () => {
    expect(catalogNotice([entry('deploy')], [])).toBe('Workflows (1):\n  deploy\nAgents: none');
  });

  it('an EMPTY project (both kinds empty) reads one clear, path-free line — distinct from "no project"', () => {
    expect(catalogNotice([], [])).toBe('No workflows or agents found in this project.');
  });

  it('sanitizes a slug so a crafted entry cannot inject control sequences into the notice', () => {
    const notice = catalogNotice([entry(`evil${String.fromCharCode(27)}[31m`)], []);
    expect(notice).not.toContain(String.fromCharCode(27)); // ESC stripped at the display boundary
  });
});

describe('compactionNotice / trimNotice (ADR-0062)', () => {
  it.each([
    { name: 'absent', coverage: undefined, incomplete: true },
    {
      name: 'pending',
      coverage: { unverified: false, pendingInvocations: 1, unknownCalls: 0 },
      incomplete: true,
    },
    {
      name: 'unknown',
      coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 1 },
      incomplete: true,
    },
    {
      name: 'legacy',
      coverage: { unverified: true, pendingInvocations: 0, unknownCalls: 0 },
      incomplete: true,
    },
    {
      name: 'complete',
      coverage: { unverified: false, pendingInvocations: 0, unknownCalls: 0 },
      incomplete: false,
    },
  ])(
    'qualifies manual summary token observations with $name coverage',
    ({ coverage, incomplete }) => {
      const result: CompactionResult = {
        kind: 'compacted',
        reason: 'manual',
        summary: 'offline summary',
        keptMessageCount: 2,
        tokensBefore: 100,
        tokensAfter: 20,
        summaryTokens: { input: 7, output: 3 },
        ...(coverage === undefined ? {} : { summaryUsageCoverage: coverage }),
      };
      const notice = compactionNotice(result);
      expect(manualCompactionHeading(result)).toBe(
        incomplete ? 'Context compacted · Usage incomplete' : 'Context compacted · ~20 tokens',
      );
      expect(notice).toContain('summary usage: 7 in / 3 out');
      expect(notice.includes('; known observations, usage incomplete')).toBe(incomplete);
      expect(notice).not.toMatch(/\$|free/);
    },
  );

  it('reports the token deltas, the summariser spend, and the (sanitized) summary text', () => {
    const result: CompactionResult = {
      kind: 'compacted',
      reason: 'manual',
      summary: `we set up the db${String.fromCharCode(27)}[31m and the ipc bridge`,
      keptMessageCount: 2,
      tokensBefore: 14200,
      tokensAfter: 900,
      summaryTokens: { input: 14000, output: 340 },
    };
    const notice = compactionNotice(result);
    expect(notice).toContain('14,200'); // grouped token counts
    expect(notice).toContain('900');
    expect(notice).toContain('14,000 in / 340 out');
    expect(notice).toContain('we set up the db'); // the summary is inspectable (§7)
    expect(notice).not.toContain(String.fromCharCode(27)); // model output is control-sanitized
  });

  it('renders the non-compacted cases distinctly', () => {
    expect(compactionNotice({ kind: 'nothing_to_compact' })).toContain('already short');
    expect(compactionNotice({ kind: 'failed', message: 'no summary' })).toContain('Try /trim');
    expect(compactionNotice({ kind: 'cancelled' })).toContain('unchanged');
  });

  it('trimNotice reports the dropped/kept counts or a no-op', () => {
    const trimmed: TrimResult = { kind: 'trimmed', keptMessageCount: 20, droppedMessageCount: 8 };
    expect(trimNotice(trimmed)).toContain('Trimmed 8');
    expect(trimNotice(trimmed)).toContain('last 20');
    expect(trimNotice({ kind: 'nothing_to_trim', messageCount: 5 })).toContain('already within');
  });
});

describe('clearedNotice (ADR-0062 §7, MVP-11 OD-20)', () => {
  it("the Home's hosted chat names /resume, which the Home has, and no shell command", () => {
    const notice = clearedNotice();
    expect(notice).toContain('fresh conversation');
    expect(notice).toContain('/resume');
    expect(notice).not.toMatch(/relavium|chat-resume/u);
  });

  it('a stand-alone chat has no /resume: it names the Home in words and says relavium alone, never a shell command', () => {
    const notice = clearedNotice('standalone-chat');
    expect(notice).toContain('fresh conversation');
    // The Home is where the saved conversation is continued; the sentence says so, and the command it names is the Home's.
    expect(notice).toContain('on the Home');
    expect(notice).toContain('/resume');
    expect(notice).not.toMatch(/relavium (chat|resume)|chat-resume/u);
    expect(REPL_COMMANDS_BY_NAME.has('resume')).toBe(false); // the premise: no chat registry entry for it
  });

  it('takes no session id, so a crafted one can neither reach the terminal nor become a command', () => {
    // `history.db` is shared with other surfaces whose ids are only non-empty strings, so a row may carry control bytes. The notice does not
    // print the id (the shell line after the chat closes does, sanitized there), and it has no parameter to take one: the surface is its only
    // argument, and it is defaulted.
    expect(clearedNotice).toHaveLength(0);
    for (const surface of ['home', 'standalone-chat'] as const) {
      const notice = clearedNotice(surface);
      expect(notice).not.toContain(String.fromCharCode(27));
      expect(notice).not.toContain(String.fromCharCode(7));
      expect(notice).not.toContain('\n');
    }
  });
});

/**
 * The `/models` switch MARKER (2.6.C — reshaped from ADR-0059's intro line).
 *
 * It used to introduce a reseated session that opened on a BLANK screen, so it announced the new model and told the
 * user what to do next. Now the conversation carries across the swap (F1) and the marker lands beneath it — so it
 * says what actually changed.
 *
 * The disclosure clause is the part ADR-0059 BINDS: a host-side reseat carries the transcript **text-only**. Its
 * Decision and Consequences both rest on that, so dropping it is a superseding-ADR change, not a wording change.
 * Pinned here so a future tidy-up cannot quietly delete it.
 *
 * The WORDING was corrected on 2026-07-12 (ADR-0059 amendment). "…not prior tool calls or file contents" UNDERSTATED
 * what the new model can see: an `@`-attached file is framed into the user message TEXT, so it is part of the durable
 * transcript and DOES cross the reseat. Only a file a TOOL read is lost (it arrives as a `tool_result`, and the engine
 * never carries tool pairs across ANY turn boundary — see the report in the 2.6.C PR). Telling a user their attached
 * secret is invisible to the new model when it is not is the dangerous direction to be wrong in, so BOTH halves of the
 * corrected disclosure are pinned below.
 */
describe('modelSwitchNotice — the mid-session /models marker', () => {
  it('also discloses transfers on a re-applied connection, using the effective session', () => {
    const marker = modelSwitchNotice('same', 'same', true, {
      mode: 'plan',
      reasoningEffort: 'high',
    });
    expect(marker).toContain('Model connection updated');
    expect(marker).toContain('plan mode');
    expect(marker).toContain('high effort');
    expect(marker).toContain('Session approvals cleared');
    expect(marker).toContain('@-attached file contents included');
    expect(marker).toContain('what you were asked and how you answered');
    expect(marker).toContain('Prior tool arguments and results');
    expect(marker).toContain('bounded content-free records');
  });

  it('names BOTH ends of the switch', () => {
    expect(modelSwitchNotice('claude-sonnet-4-6', 'claude-opus-4-8')).toContain(
      'claude-sonnet-4-6 \u2192 claude-opus-4-8',
    );
  });

  it("RETAINS ADR-0059's bound disclosure — TOOL arguments and results are what is lost (ADR-0128 wording)", () => {
    const marker = modelSwitchNotice('a', 'b');
    expect(marker).toContain(
      'Prior tool arguments and results (including files a tool read) are not carried',
    );
  });

  it('does NOT overstate the loss — content-free records of tool names and outcomes DO carry', () => {
    // ADR-0128: telling the user no tool activity crosses the swap would be false in the other direction, the same
    // class of error ADR-0059's note 4 corrected for `@`-attached files.
    const marker = modelSwitchNotice('a', 'b');
    expect(marker).toContain('content-free records of earlier tool calls (tool name and outcome)');
    expect(marker).not.toContain('transcript only');
    expect(marker).not.toContain('Prior tool calls and their results');
  });

  it("says the question tool's question and answer cross the switch too (ADR-0133)", () => {
    // The new model — possibly another provider — receives what the person was asked and answered; the notice must
    // not understate that as "names and outcomes".
    expect(modelSwitchNotice('a', 'b')).toContain(
      'for the question tool what you were asked and how you answered',
    );
  });

  it('does NOT understate what the new model sees — an @-attached file DOES carry', () => {
    // The old wording ("not prior tool calls or file contents") reads as "my @-attached file is invisible to the new
    // model". It is not: chat.ts frames the file into the user message text, and the reseat replays that text.
    const marker = modelSwitchNotice('a', 'b');
    expect(marker).toContain('@-attached file contents included');
    expect(marker).not.toMatch(/not prior tool calls or file contents/);
  });

  it('drops what the carried conversation makes redundant — the turn count and the intro tail', () => {
    const marker = modelSwitchNotice('a', 'b');
    expect(marker).not.toMatch(/prior turns? carried/);
    expect(marker).not.toContain('Type a message');
  });

  it('sanitizes BOTH ids — a live-catalog id is provider-sourced and history.db is shared across surfaces', () => {
    const marker = modelSwitchNotice(`old\u001b[31m`, `new\u001b]0;pwned`);
    expect(marker).not.toContain('\u001b');
  });
});

/**
 * THE `/cost` PER-MODEL BREAKDOWN (ADR-0070 §7).
 *
 * `/cost` is a money surface, and the one guarantee it makes is that the rows sum to the total. The table's invariant
 * (`SUM(session_costs) == agent_sessions.total_cost_microcents`) is what makes that guarantee real; these tests pin
 * the panel's half of it — and the two honesties it must carry: an unpriced model is not a free one, and a legacy
 * session predates attribution rather than having used a single model.
 */
describe('costNotice — the per-model breakdown', () => {
  const row = (over: Partial<SessionCostRow> & { model: string }): SessionCostRow => ({
    modelCatalogId: undefined,
    inputTokens: 100,
    outputTokens: 200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    conservativeMicrocents: 0,
    costMicrocents: 0,
    callCount: 1,
    unpricedCalls: 0,
    isLegacy: false,
    ...over,
  });

  it('an empty breakdown cannot prove usage without coverage', () => {
    expect(costNotice(0, [])).toContain('Usage unavailable · usage unverified');
  });

  it('shows a conservative estimate as ESTIMATED, never folded into the money (ADR-0074 §1/§4)', () => {
    // The panel is the first surface that renders §1's amount at all, and it is what a user reads to understand
    // why a `$0.0000` session is refusing their next turn. The estimate must be visible AND must never be added
    // into the spend figure or the share — an upper bound presented as an invoice is the whole thing the ADR
    // keeps apart.
    const out = costNotice(0, [
      row({
        model: 'claude-haiku-4-5',
        costMicrocents: 0,
        callCount: 0,
        conservativeMicrocents: 900,
      }),
    ]);
    expect(out).toContain('estimated, possibly billed');
    expect(out).toContain('~$0.000009 estimated, possibly billed');
    // NOT "(0 calls, 0 tok)" — that asserts a model was used zero times for zero money while an estimate
    // against it is holding the cap.
    expect(out).toContain('(no completed call)');
    expect(out).not.toContain('0 calls');
    // The money line stays the realized total.
    expect(out).not.toContain('Est. $');
  });

  it('shows BOTH figures when a model has realized spend AND a live commitment', () => {
    // The realistic case the single-branch version could hide: turn 1 bills, turn 2 goes usage-less. The row
    // must keep its normal call/token clause and still surface the estimate.
    const out = costNotice(10_000, [
      row({
        model: 'claude-opus-4-8',
        costMicrocents: 10_000,
        callCount: 2,
        conservativeMicrocents: 450,
      }),
    ]);
    expect(out).toContain('(2 calls,');
    expect(out).toContain('estimated, possibly billed');
    expect(out).toContain('Est. $0.0001 recorded');
  });

  it('renders one line per model, and the ROWS SUM TO THE TOTAL the panel shows', () => {
    const rows = [
      row({ model: 'claude-opus-4-8', costMicrocents: 7500, callCount: 3 }),
      row({ model: 'claude-sonnet-4-6', costMicrocents: 2500, callCount: 1 }),
    ];
    const out = costNotice(10_000, rows);
    expect(out).toContain('claude-opus-4-8');
    expect(out).toContain('claude-sonnet-4-6');
    expect(out).toContain('Est. $0.000075');
    expect(out).toContain('Est. $0.000025');
    // The invariant, restated at the surface: what the rows add up to is what the total says.
    const summed = rows.reduce((n, r) => n + r.costMicrocents, 0);
    expect(summed).toBe(10_000);
  });

  it('an UNPRICED row says so — a $0.0000 row with real tokens must never read as a free model', () => {
    const out = costNotice(0, [
      row({ model: 'gpt-5.4-pro', costMicrocents: 0, callCount: 2, unpricedCalls: 2 }),
    ]);
    expect(out).toContain('price unknown');
    expect(out).toContain('2 calls');
    expect(out).not.toMatch(/[$%]/u);
    expect(out).toContain('300 known tokens'); // the tokens were real, even though the money is unknown
  });

  it('distinguishes an unpriced call with measured usage from a missing receipt', () => {
    const out = costNotice(
      0,
      [row({ model: 'unpriced', costMicrocents: 0, callCount: 1, unpricedCalls: 1 })],
      {
        receipts: [],
        coverage: { unknownCalls: 0, unverified: false, pendingInvocations: 0 },
      },
    );
    expect(out).toContain('price unknown');
    expect(out).not.toContain('Usage unresolved');
  });

  it('a PARTIALLY unpriced row still flags the unpriced calls (2.6.Q can price a model mid-session)', () => {
    const out = costNotice(500, [
      row({ model: 'gpt-5.4-pro', costMicrocents: 500, callCount: 5, unpricedCalls: 2 }),
    ]);
    expect(out).toContain(
      'Est. $0.000005 recorded · 3 of 5 calls fully priced · price unknown for 2',
    );
  });

  it('a LEGACY session renders its aggregate honestly — not as a single-model session', () => {
    const out = costNotice(4200, [
      row({
        model: LEGACY_COST_SENTINEL,
        isLegacy: true,
        costMicrocents: 4200,
        callCount: 0,
        inputTokens: 0,
        outputTokens: 0,
      }),
    ]);
    expect(out).toContain('breakdown unavailable');
    expect(out).not.toContain('calls'); // its counts are structurally 0 — it must never claim them
  });

  it('a CUSTOM model named exactly like the sentinel is a REAL row — the flag identifies legacy, not the string', () => {
    // `model` is the raw provider id, and a custom/self-hosted model may be named anything — so no string can be
    // reserved. If the panel branched on the string, this user's real spend would render as "breakdown unavailable"
    // and their calls and tokens would vanish from a money surface. The row carries `isLegacy: false`; that decides.
    const out = costNotice(3000, [
      row({ model: LEGACY_COST_SENTINEL, isLegacy: false, costMicrocents: 3000, callCount: 4 }),
    ]);
    expect(out).not.toContain('breakdown unavailable');
    expect(out).toContain('(4 calls, 300 known tokens'); // its real work, attributed to it
  });

  it('a RESUMED legacy session that spends AGAIN keeps the sentinel honest beside its real model rows', () => {
    // The likeliest way a user meets this table — and the case a panel-level (rows.length === 1) special case misses.
    // Rendered through the normal path the sentinel would print `$0.0420  40%  …  (0 calls, 0 tok)`: real money, zero
    // calls, zero tokens, with the "unavailable" disclosure gone from the panel entirely.
    const out = costNotice(10_000, [
      row({ model: 'claude-opus-4-8', costMicrocents: 6000, callCount: 3 }),
      row({
        model: LEGACY_COST_SENTINEL,
        isLegacy: true,
        costMicrocents: 4000,
        callCount: 0,
        inputTokens: 0,
        outputTokens: 0,
      }),
    ]);
    expect(out).toContain('claude-opus-4-8');
    expect(out).toContain('(3 calls'); // the REAL row keeps its counts
    expect(out).toContain('breakdown unavailable'); // …and the sentinel still discloses, even beside real rows
    expect(out).not.toContain('0 calls, 0 tok'); // it never claims counts it structurally cannot have
  });

  it('sanitizes the model id — it is provider-sourced and history.db is shared across surfaces', () => {
    const out = costNotice(100, [row({ model: `evil[31m`, costMicrocents: 100 })]);
    expect(out).not.toContain('');
  });
});

/**
 * ADR-0074 §1 requires the surface that RENDERS the committed amount to also expose clearing it, and to say
 * when the record behind it is no longer durable (#W15-3). Both were reachable in code and invisible here.
 */
describe('costNotice — the §1 release and durability state', () => {
  it('reports what a release actually cleared', () => {
    const text = costNotice(500, [], { released: 1_200 });
    expect(text).toContain('Released ~$0.000012');
  });

  it('says nothing about a release that cleared nothing', () => {
    expect(costNotice(500, [], { released: 0 })).not.toContain('Released');
    expect(costNotice(500, [])).not.toContain('Released');
  });

  it('warns when the commitment record is not durable — and says only what is true', () => {
    const text = costNotice(500, [], { durabilityBroken: true });
    // The cap IS still enforced in this process; what is broken is its survival. A user reading "the cap is
    // off" would behave very differently from one reading this.
    expect(text).toContain('the cap still holds in this session');
    expect(text).toContain('a resume would not see it');
    expect(text).toContain('/cost --release'); // the escape hatch, named where the amount is rendered
  });

  it('stays silent on the healthy path', () => {
    expect(costNotice(500, [], { durabilityBroken: false })).toBe(costNotice(500, []));
  });
});

it('keeps policy refusals on one sanitized terminal line', () => {
  const message = 'blocked\u001b[31m\nFORGED\u202e';
  for (const notice of [
    compactionNotice({ kind: 'policy_refused', memory: 'none', message }),
    trimNotice({ kind: 'policy_refused', memory: 'none', message }),
  ]) {
    expect(notice).toContain('refused: blocked');
    for (const control of ['\u001b', '\n', '\r', '\u202e']) expect(notice).not.toContain(control);
  }
});
