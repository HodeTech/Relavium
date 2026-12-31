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
  UAT corpus and its two supplied index changes in the planning commit.
- 1 · Spending and completion · Implemented [ADR-0298](../../../decisions/0298-stop-chat-spending-on-unknown-usage.md) and [manual recovery](../../../reference/cli/chat-session.md#incomplete-answers-and-unconfirmed-usage).
- 1 · Review one · Corrected dispatch and presentation gaps found by two independent reviewers.
- 1 · Review two · Two fresh reviewers verified the follow-up. Guard worker starts, preserve receipts and distinguish price from usage.
- 2 · Transfer and launch evidence · Separated denied transfers from mode decisions. Added host effort on eligible status reads and bounded catalog diagnostics.
- 2 · Review one · Tested actual host admission and rendered Activity at 80 and 120 columns.
- 2 · Review two · Confirmed transfer boundaries and corrected selected report state and catalog deduplication.
- 3 · Verification and authoring · Added [declared table checks](../../../reference/cli/chat-session.md#check-totals-or-a-queue-locally) and preserved the required page sequence.
- 3 · Review one · Three reviewers checked computation, operator controls and local-only boundaries.
- 3 · Review two · Three fresh reviewers checked private input, live steps, bounded evidence and the campaign record.

## Outcome on development

| Work | Implementation | First review corrections | Second review corrections |
|---|---|---|---|
| 1 · Spending and completion | `c22f9e60d` | `a2fdb8e30` | `1af2fbbf8`, `cba9b96b6` |
| 2 · Transfer and launch evidence | `206a7a502` | `73930b144` | `08ab85b0f` |
| 3 · Verification and authoring | `5f95ca245` | `88e05da4f` | `db3e0b0ff` |

The [implementation log](implementation-log.md) records test selections
and findings. The selections overlap. Do not add their pass counts.

The first column uses [UAT priority numbers](uat/results-2026-12-31.md#product-changes-to-investigate)
and [series action numbers](experiments/action-plan.md).

| Evidence | Operator outcome | Limit |
|---|---|---|
| UAT 1–2 and series action 2 | Set [the global preference](../../../reference/cli/chat-session.md#incomplete-answers-and-unconfirmed-usage) to stop new starts on uncertain usage. Check charges and returned work before asking again. Resume preserves partial answers | Opt-in. A prompt cannot guarantee compliance. Do not repeat slot 29 or infer a bill from the reserve |
| UAT 5 and series actions 1, 3 and 4 | Inspect actual launch effort, overlapping summaries, worker cost and report status. Transfer guidance respects the recipient and current revision. Repeated unchanged denial stops. Missing catalog metadata stays unknown | No expanded rights. Matching task summaries cannot prove duplicate work. A host choice cannot establish provider execution or settle a missing review |
| UAT 3–4 and series action 5 | Use [local tables](../../../reference/cli/chat-session.md#check-totals-or-a-queue-locally) for supplied additive series and the declared repair policy. Independent work stays explicit. Recheck changed obligations before a new full rehearsal | The supplied IDs and applicable rule come from the operator. These checks cannot certify arbitrary free text, discover an omitted upstream source or convert a chat into a workflow |
| UAT 6 and J1 | Local paste advice names accepted line separators. Long previews show pages left. Required page sequence, separate saves and fresh launch approval remain in force | The local CLI replay below checks execution and history. Human navigation, screen readers and installed package qualification remain open |

### Local build and workflow replay

On `db3e0b0ff` built the core and CLI for the current host with
Node 22.23.1. Verified the reference signals digest. Generated the
public comparison starter with ID `shelf-uat` in an empty project and
operator home. The definition and examples were 2,117 and 1,700 bytes.
Ran the [J1 inputs](uat/controls-2026-12-31.md#j1--create-save-launch-and-inspect)
through the new CLI with JSON events. No provider was configured.

| al, ar, bl, br, cl, cr | Direction | Result |
|---|---|---|
| 3, 5, 4, 3, 0, 0 | −1, 1, 0 | Completed, 11 node starts |
| 3, 3, 4, 4, 0, 0 | 0, 0, 0 | Completed, 11 node starts |
| 3, 3, 4, 4, 0, absent | No result | Exit 2, named missing cr, no run ID or start |

Checked the six source labels and values, 25 consecutive events,
zero tokens, zero cost and confirmed coverage in both completed runs.
Reloading each with `--json logs` in a new process returned the
identical event objects. The [matched replay](experiments/series-replay.md#offline-consistency-check)
and [UAT replay](uat/evidence/README.md#check-the-totals-offline) are
separate accounting controls. No new paid request or historical
reclassification was made.

### Qualification

Keep [the existing gates](README.md#what-remains-before-acceptance).
The two unresolved UAT calls are distinct from the prior Home hold.
Keep the 10,010,896 recorded microcents for UAT separate from the
688,230 additional microcents reserved for the two calls.
Require the [UAT admission checks](uat/results-2026-12-31.md#coverage-and-next-admission)
before more paid work. Preserve the proposed blinded repeats,
read-minimization study and keyboard and screen-reader operator trials.
No routing or effort default changed. CI, full test coverage, Sonar
and pull request review are outside these development checks.

### Maintainer review prompt

```text
relavium-reviewer, review f0fe86a6c..HEAD on development, Phase 2.7.O.
Scope is shared config and delegation, DB session metadata, core
turns and table checks, CLI Activity, usage and workflow review.
Apply ADR-0117 as amended, ADR-0298 and ADR-0299. Trace an uncertain
worker through concurrent settlement and reopen. Check protected
transfer refusal, incomplete answers, local-only table verification,
rank and citation disagreements, and deliberate workflow saves.
Separate implementation findings from evidence needed for promotion.
```
