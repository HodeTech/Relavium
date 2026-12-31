# Phase 2.7 · Agent and workflow corrections

[Phase](../phase-2.7-agent-workflow-coordination.md) · [Log](implementation-log.md) · [Matched results](experiments/series-results.md) · [Actions](experiments/action-plan.md) · [UAT](uat/results-2026-12-31.md) · [Controlled observations](uat/controls-2026-12-31.md)

## Decision record · 2026-12-31

The two sets of 29 chats are distinct. Rechecking the UAT ledger
gave 193 priced calls and two unresolved calls in slot 29. Keep its
688,230 microcent reserve and original history untouched. The earlier
series settled 359 calls including workflows. Do not combine them.
A larger budget cannot confirm a missing receipt. Keep the historical
hold and do not repeat that submission. Use deterministic transports
for faults, timing windows, changed authority and terminal conditions.
No new team size, release profile or effort default follows from these
instrumented trials. The [planned population](uat/comparisons.md)
and independent operator and package qualification have their own
admission rules.

| Step | Findings and decision | Acceptance before moving on |
|---|---|---|
| 1 · Spending and turn completion | UAT 12–14 and 27–29, A36, Q07, m1high, m2max, m3auto and m3high. Add an operator stop on unknown usage at provider admission. Distinguish confirmed, pending and uncertain charges. Keep length and empty replies visible across resume. Require a fresh operator decision for recovery | A worker loses confirmation while other work finishes. No new paid work under the stop. Preserve the ledger and local inspection. Check empty and short answers with and without tools and restored history |
| 2 · Delegation and evidence | Incident refresh 0/4 after a team. Three migration pairs denied after discovery. Separate protected evidence from a real mode restriction. Avoid repeated denied work and keep the independent obligation explicit. Distinguish assignment, host effort, return and provider evidence. Investigate the ten reader catalog warnings | Existing rights stay intact. Exercise approved, withdrawn, missing and changed choices, status and stale evidence, charges, discovery and text versus media checks |
| 3 · Verification and authoring | S1, S2, C1, C2, s3, J1, A04, W04–W10. Correct rows hid wrong totals, missing items and bad source lines. Provide local checks of declared tables, coverage and supporting records and improve authoring review navigation and paste feedback. Keep one editor, deliberate approvals and deterministic procedures | Check 63/63 and net zero, duplicates, offsets, missing IDs, conflicting references, ties, changes and boundary cases. Preserve all review gates and ordered rows. Verify local behavior without a provider |

For each step commit the implementation and tests, run two fresh
independent review rounds, verify findings and record corrections
before proceeding. Use targeted tests with one worker, scoped static
checks and offline replays. Keep CI, Sonar and broad suites out of
development. Track actual outcomes below and in the log.

## Progress

- Planning recorded against `f0fe86a6c` on development. Preserve the supplied
  UAT corpus and its two pending index changes separately.
- 1 · Spending and completion · Implemented [ADR-0298](../../../decisions/0298-stop-chat-spending-on-unknown-usage.md) and [manual recovery](../../../reference/cli/chat-session.md#incomplete-answers-and-unconfirmed-usage).
- 1 · Review one · Corrected dispatch and presentation gaps found by two independent reviewers.
- 1 · Review two · Two fresh reviewers verified the follow-up. Guard worker starts, preserve receipts and distinguish price from usage.
- 2 · Transfer and launch evidence · Separated denied transfers from mode decisions. Added host effort on eligible status reads and bounded catalog diagnostics.
- 2 · Review one · Tested actual host admission and rendered Activity at 80 and 120 columns.
- 2 · Review two · Confirmed transfer boundaries and corrected selected report state and catalog deduplication.
- 3 · Verification and authoring · Added [declared table checks](../../../reference/cli/chat-session.md#check-totals-or-a-queue-locally) and preserved the required page sequence.
- 3 · Review one · Three reviewers checked computation, operator controls and local-only boundaries.
- 3 · Review two · Three fresh reviewers checked private input, live steps, bounded evidence and the campaign record.
