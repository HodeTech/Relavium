# MVP-12 · Finding register

> [Implementation outcomes](results.md#source-dispositions) · Planning inventory · Updated 2026-12-20 · [Phase](../mvp-12.md) · [Unit index](README.md) · [Evidence protocol](verification.md)

This register connects a reported observation to a work item and an observable outcome. **Assigned** means covered by a plan. Only a reviewed implementation with an evidence row can mark a finding resolved. Preserve the original source key when attaching a regression, correction of premise or explicit deferral. A single regression can cover multiple sources.

**Planning dispositions.** The following rows are assigned to the responsible areas in the [unit table](../mvp-12.md#delivery-order). The first named unit leads shared rows. The implementation evidence must record individual ownership and the final disposition.

| Source group | Planning disposition | Lead |
|---|---|---|
| U01 and U11, S01 and S11 | See [development outcomes and qualification limits](results.md) | CLI verification, units 0 and 11 |
| U02–10 and S02–10, S12 | Assigned by cluster and priority below. Reproduce each premise before changing behaviour. | Responsible area of each linked unit |
| F | Assigned for measured typography and layout tests | CLI renderer and chat, units 1–2 |
| E and W | Assigned for reproduction, grant checks and delivery evidence | CLI delegation and session host, units 3–4 |
| December 16 review | [Seven acceptance cases](verification.md#repeatable-integration-journeys) assigned below. Record held decisions separately. | Units 3, 5 and 10 |
| December 16 maintainer request · MVP-A40 | [Diagnose mode](diagnose-mode.md) assigned. See [Q18–Q19 results](results.md#local-support-evidence) and [both documentation checkpoints](manuals.md#unit-11-results) for the tested scope and remaining platform checks. | Units 10.6 and 11 |
| December 17 maintainer request · MVP-A41 | [Investigation](../../../analysis/dynamic-workflows-2026-12-17.md) assigned to [3H](worker-choice.md) and [3I](dynamic-workflows.md). ADR-0240 and ADR-0241 accepted. [Q20–Q25](results.md#live-choices-adaptive-work-and-continuity) record local results and limits. | Units 3 and 11 |
| December 17 follow-up · MVP-A42 | [Direct children already reopen](../../../analysis/dynamic-workflows-2026-12-17.md#what-survives-a-completed-task). Repeated workflow nodes do not. [3J](agent-continuity.md) covers selection, continuity, delivery and retention under ADR-0242. See [Q26–Q29](results.md#live-choices-adaptive-work-and-continuity) for retention and continuity results. | Units 3, 4, 10.4 and 11 |
| December 17 maintainer request · MVP-A43 | [Naming probes](chat-titles.md#baseline-and-failure-controls) cover repeated prefixes, attachment framing, lost edits, coverage and workflow identity. Both stages are in scope. ADR-0243 and ADR-0244 accepted. See [Q30–Q33](results.md#identity-naming-and-spend) for verified and outstanding checks. | CLI, database, core and provider owners in 5.4, 10.4, 10.7 and 11 |
| Operator notes | Assigned by journey below. Automatic switching is blocked pending a decision and qualification. | Units 1, 3, 4, 7 and 8 |

## Decisions during implementation

The [implementation record](implementation-log.md) links the reviews
and tests. These decisions supplement the planning register below.

| Area | Decisions and ownership |
|---|---|
| Delegation, dispatch and fallback | Core and CLI · [message origin](../../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [Savant answer space](../../../decisions/0246-reserve-answer-space-on-the-reviewed-savant-connection.md) and [tool changes after a refusal or uncertainty](../../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md). |
| Chat and local data | CLI and storage · [leaving a chat](../../../decisions/0248-confirm-a-fresh-chat-once-at-the-point-of-departure.md), [title accounting](../../../decisions/0249-use-one-cli-child-per-title-attempt-for-accounting.md) and [diagnostic files](../../../decisions/0250-coordinate-private-diagnostic-files-in-the-cli-adapter.md). |
| Interactive decisions | CLI and core · [structured questions](../../../decisions/0253-admit-bounded-conjuncts-in-structured-questions.md) and [inspection at 80×24](../../../decisions/0254-keep-twelve-inspection-rows-at-the-terminal-floor.md). |
| [Maintainer walkthrough](results.md#walkthrough-corrections) | CLI, catalog and storage · [compact views and names](../../../decisions/0255-keep-compact-chat-views-separate-from-execution.md) and [workflow and Activity recovery](../../../decisions/0256-recover-individual-workflow-and-agent-history-items.md). |

## Implementation decisions · 2026-12-17

Codex accepted the six reviewed designs under delegated maintainer
authority. All six require implementation, D64 review and evidence.
The dated planning reviews below describe the earlier proposals.

| Decision | Owner and condition to verify |
|---|---|
| ADR-0232 | Database and Home · Q15 must keep archive ownership independent and reject changed selections without partial removal. |
| ADR-0233 | Core and CLI · Q16–17 must distinguish an absent price from missing usage. Preserve each existing financial policy. |
| ADR-0234 | Producer owners and CLI · Q18 must account for otherwise hidden failures without raw logs or engine I/O. The [standard](../../../standards/logging-and-observability.md#cli-failure-observations) changes now. The three Wave 3 items remain separate. |
| ADR-0235 | CLI storage · Q19 must prove exclusion between Stop and publication on each supported platform. No authority from restored settings. |
| ADR-0243 with amendments | CLI and database · Q30–31 must preserve safe projections, first publication identity, ordering and accounting under contention. |
| ADR-0244 with amendments | CLI, providers and database · Q32–33 must prove final admission and isolated settlement. An unsupported provider retains local editing only. |

Additional checks from the source review at `a2dbd73e6` apply before
activating the dependent features.

- Q04 and 4C must bound the combined delivery batch. Queue eight
  questions and a result together, retain the ninth frame for later
  delivery and label mixed batches accurately.
- In 3C and 3H reject ambiguous catalog lookups, including a slug
  matching a different agent's ID. In 3E require the interactive root
  and the actual launch capability. Test a nested delegate and a
  one-shot host separately.
- Before 3E and new recipient selection, prove 4D preserves synthetic
  message origin and excludes restricted turns, tools and instructions
  from ordinary export. Test older readers and fail closed on missing proof.

- In 2a test Home adoption failure before retiring queue objects. Preserve cursor, attachment identity and source during rollback. Count whitespace and attachment-only drafts. Exercise held keys and the measured frame, including a pending Escape. Q07 needs a route from a nonempty draft.
- In 6.3 bind editor state to the full selected gate, then revalidate at the resume boundary. Keep the separate masked secret collector out of the gate editor.
- In 3C–D and 4C resolve the 8,000 versus 500 code point answer bounds before retiring questions. Mask before clipping in live and saved Activity. Bound root arrays and the full encoded batch within the tighter 24 KiB envelope. Require delivery evidence before consuming an answer.
- In 3I keep an empty or length-limited result separate from success. In 3G test that denial of an equivalent command also stops an MCP retry.
- In 10.6 test private directory ownership outside the project. In 10.7 keep admission and settlement separate from session activity, including unresolved usage, credit reservations and a concurrent source change.

## Chat title review

The 2026-12-17 design review at `c3b936743` covered [10.7](chat-titles.md)
and both proposed ADRs. Three independent reviews and controlled checks
identified six high and six medium items. The 522 existing tests in 17
focused suites passed. Examples included a changed latest chat after
billing, two project files for one session, delayed input under a write
lock and a missing Unicode search match. These are baseline observations.
No new behaviour has passed acceptance.

| Lead | Plan disposition | Required evidence |
|---|---|---|
| 10.7a · CLI and database | H1–H2 and M2–M5 assigned to [ADR-0243](../../../decisions/0243-keep-chat-names-separate-from-workflow-identity.md), safe projections, first export, keyboard ownership, search and a known reference. | Q30–31 and the history part of M6. Open. |
| 10.7b · CLI, core, providers and database | H3–H6, M1 and M6 assigned to [ADR-0244](../../../decisions/0244-generate-chat-titles-on-the-selected-connection.md), revocation, foreground priority, qualified responses, accounting, optional admission and rollback. | Q32–33. H6 applies to each admitted route. Open. |

**Second design review · 2026-12-17.** Three fresh reviewers checked
the revised working tree against the same base. Follow-up corrections
covered hidden fragments in export paths, legacy exports in either
naming direction, deliberate same-text ownership and account changes
between processes. Rechecks found no remaining blocker, high or medium
design issue in scope. All 522 baseline tests passed again. Both ADRs
were still Proposed at this point. Require implementation evidence, independent code
review and a separate security sitting before closing either stage.

Use [the twelve controls](verification.md#title-review-controls) for individual
evidence and [the exit checklist](chat-titles.md#exit-checklist) for phase
review. Planning disposition grants no new authority.

## Dynamic workflows · 2026-12-17

| Observation | Owner and proof |
|---|---|
| Model selection can miss operation-specific eligibility and effective effort. | CLI and provider resolution · 3H · Q13 and Q20 |
| The team was fixed before discovery. The root could not intervene in flight. | Authoring and core · 3I.2–3 · Q21–22 |
| Six unsuccessful runs, one aggregate cause per run and four empty reports marked complete. | Engine and adapters · 3I.1 · Q22–23 |
| Whole-run repetition risks charges and ambiguous outcomes. | CLI session and spending · 3I.3 · Q23–24 |
| The final narrative disagreed with the run history. | CLI and authoring · 3I.4 · Q24–25 |
| A completed worker can reopen but the current result slot is cleared. A status read can consume delivery. | Delegation and CLI · 3J · Q26 and Q28 |
| A shared definition cannot resume a node conversation. A new assignment must keep a terminal workflow immutable. | Core and authoring · 3I and 3J · Q27 |
| Idle context is different from display history. Reusing it can disclose old data or bias an independent review. | CLI host and security · 3H and 3J · Q28–29 |

### Planning review · 2026-12-17

Two independent reviews of `f333c1f58` identified gaps in the planner's
authority, unknown charges versus uncertain execution, per-occurrence
model binding, node questions, result reuse and fixture isolation.
[3H](worker-choice.md#bind-a-choice-to-a-plan-entry),
[3I](dynamic-workflows.md#keep-planning-inside-the-authorized-run),
[4D](recovery.md#workflow-handoff) and [Q20–25](verification.md#repeatable-integration-journeys)
address these in the plan. See the [runtime evidence](results.md).

A fresh cumulative review through `c42f55e0e` found two further gaps.
[Q21 and Q25](verification.md#repeatable-integration-journeys) now
require proof of operator origin before a first adaptive launch and
[export controls](recovery.md#protect-attachments-during-ordinary-session-export)
for reviewed reports and session-only tools. Both are implementation
requirements. The review did not authorize runtime activation.

Two reviewers of the continuity plan at `49d2d4598` identified missing
checks for context loss, task ownership, independent guidance, turn
limits, stale controls and unread reports. A second pair reviewed the
cumulative changes through `f4fae866d`. The plan now separates [delayed
return](worker-choice.md#return-a-settled-result) from later disclosure,
tracks [automatic messages](recovery.md#preserve-the-origin-of-automatic-worker-messages)
through history and export, and tests decoded report lines separately
from encoded bytes. [Q26–29](verification.md#repeatable-integration-journeys)
were assigned during planning. See the [implementation record](implementation-log.md) and [results](results.md).

## Readiness review · 2026-12-16

Compared the December 14 plan with `development` at `27e098343`, the
[Web handover](../mvp-7/results.md) and [MVP-9 follow-ups](../mvp-9/implementation-log.md).
First check the premise against the producer, then trace the full interaction
and its failure paths, then check dependencies and acceptance across units.
[Planning evidence](verification.md#planning-checks-on-2026-12-16) covers
existing behavior only. Severity here describes the risk of proceeding
without the indicated change. The assignments reflect the review date. The [results](results.md) track subsequent work.

| Priority and observation | Required action and exit case |
|---|---|
| High · [Worker choice](../../../../apps/cli/src/delegation/catalog.ts) currently inherits provider, model and effort. Catalog visibility alone cannot authorize a new recipient. | [3H](worker-choice.md) proves actual requests under [ADR-0240](../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md), which replaced the proposal on December 17. Q13 checks account changes, nested scope and unsupported choices. |
| High · [Archive](../../../../packages/db/src/history-archive-store.ts) already uses the deletion marker and spans chats and runs. A generic delete could hide unrelated work or be reversed by the wrong restore. | [10.5](chat-history.md) isolates chat selection and recovery under [ADR-0232](../../../decisions/0232-delete-selected-chats-with-a-recoverable-record.md). Q15 covers concurrent use, restoration and direct access. |
| High · [Token admission](../../../../apps/cli/src/commands/chat.ts) and [usage presentation](../../../../apps/cli/src/chat/repl-info.ts) use different evidence. Missing counters can be mistaken for no use. | [10.4](usage-and-budgets.md) reconciles the counters, prioritizes tokens and preserves explicit financial limits. Q16–17 include the missing-evidence rule in [ADR-0233](../../../decisions/0233-check-token-budgets-against-recorded-usage.md). |
| High · [Command guidance](../../../../apps/cli/src/chat/default-agent.ts) could conflict with Web review, command approval or a previously declined action. | [3G](tool-choice.md) prefers an eligible direct command at initial selection. Q11 proves no bypass or duplicate effect. |
| Medium · [Dock](../../../../apps/cli/src/render/tui/agents-panel.tsx) hides older settlements without naming the window. Its host list and restored Activity also have different scopes. | [3A–B](delegation.md#counting-workers) aligns current counts and provides Up to return. Q12 verifies boundary timing, ancestry, focus and repeat handling. |
| Medium · [Resume](../../../../apps/cli/src/render/tui/native-picker.ts) already pages. Arrow behavior and missing continuation cues can make the sixth row look like the end. | [5.4](chat-history.md) makes longer lists navigable. Q14 covers all three entry points, failure and stale selection. |
| Medium · The original baseline predates [signed manual setup](../../../decisions/0229-publish-signed-setup-metadata-on-request.md) and [connection-bound review](../../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md). | Refresh unit 0 after MVP-9. [10.2–3](management.md) separates local prices, setup updates and live account checks. Q09 covers model changes. The Settings reference now lists the catalog section. |

## Diagnose mode · 2026-12-16

The maintainer added the [CLI support analysis](../../../analysis/diagnose-mode-2026-12-16.md) and its recommendations to MVP-12 after the readiness review. The seven earlier cases retain their identifiers.

| Finding | Owner, decision and evidence |
|---|---|
| A recovered attempt, failed cleanup or child can disappear from the final command outcome. Raw output can contain user data. | CLI runtime and producer owners · 10.6a–b · [ADR-0234](../../../decisions/0234-record-classified-cli-failures-without-user-content.md) accepted. Q18 requires a source register, an allowed-field test and producer-to-file evidence. |
| A second command can outlive a recording. A folder can change between review and writing. Saved reports can expose unrelated activity. | CLI storage and Settings · 10.6b–c · [ADR-0235](../../../decisions/0235-keep-diagnostic-recordings-under-local-operator-control.md) accepted. Q19 requires revocation, private custody, gap handling and reviewed bytes. |
| Readers need safe instructions for support and an accurate account of every changed CLI journey at handover. | 10.6d updates both language editions and website Docs after the feature. Unit 11 repeats the [documentation review](manuals.md) for the entire milestone after the last correction. |

## Input inventory

The 29 input files remain in their existing local locations. The plan contains the actionable conclusions without requiring access to private material. Numbers following U or S identify source documents, while hyphenated codes identify findings.

| Set | Documents and purpose | Use |
|---|---|---|
| U · `ui-ux-review-2026-12-14` | README, 01 scope, 02 information architecture, 03 visual design, 04 interaction, 05 language, 06 accessibility, 07 design system, 08 scripting, 09 journeys, 10 priorities, 11 evidence | 12 files. The eight inventories contain 133 distinct codes. U10 is a synthesis. U01 and U11 set reproduction limits for unit 0. |
| S · `special-UI-UX` | README, 01 method, 02 first use, 03 chat, 04 decisions, 05 discovery, 06 management, 07 language and accessibility, 08 visual critique, 09 continuity, 10 priorities, 11 evidence, 12 remembered consent | 13 files. Tie the 36 numbered recommendations to S02–09 and S12. Treat the writing incident as a separate observation. |
| F · `chat-typography-review-2026-12-13` | Markdown findings and HTML comparisons | Two views of 18 items. Use the examples as design hypotheses. Verify actual terminal cells. |
| E · `2026-12-14-delegation-experiment` and W · `2026-12-14-modeldelegation-wiring` | Experiment and source walkthrough | Two reports. Separate a measured outcome, a model's interpretation and the current code path. |
| Operator notes | Worker launches, failed report, Activity, server tools, access, search continuity and soft colours | Six journeys and a visual preference. The search request includes an explicit stop when two suitable independent backup services cannot be verified. |

## U02–09 by outcome

Each U10 cluster retains its source number. Additional codes omitted from its summary are assigned below. Repeated references are intentional. Inventory totals are IA 14, V 17, U 13, T 30, A 15, DS 10, SH 21 and J 13.

| U10 | Inventory keys | Work and observable result |
|---|---|---|
| C01 · urgent | V-01, DS-01, T-01, T-25 | [1b](visual-system.md) and [6.1](reviews-and-questions.md). Test the six reviewed layouts plus every additional system question. Keys stay readable, distinguishable and truthful before and after unlock. |
| C02 · urgent | U-03, U-08, J-05, J-06, IA-12, T-06, T-29 | [2a](transcript.md) and [5.2](entry-and-discovery.md). A first idle interrupt retains all work. Guard loss even with a paused queue. Check hints against the next real action. |
| C03 · urgent | J-01, IA-05, U-07 | [6.3](reviews-and-questions.md), [1d](visual-system.md) and [5](entry-and-discovery.md). Answer an eligible parked input in Home. Revisiting launch fields preserves safe edits, never secrets. |
| C04 · urgent | U-04, U-09 | [6.2](reviews-and-questions.md). Scroll previous messages under the pending decision. Show both stop keys. No input leak from wheel or key repeat. |
| C05 | V-02, A-11, J-11 | [2d](transcript.md) and [4B](recovery.md). Success may fold. Failure, refusal and uncertainty stay visible with their own explanation. |
| C06 | V-05, V-06, A-13 | [2b](transcript.md). Read a long draft and a pasted user turn without a solid accent or bold block. |
| C07 | V-03, A-06, V-11 | [1b](visual-system.md), [palette](palette.md) and [2b](transcript.md). Quotes, targets, code, reasoning and navigation remain legible even when the emulator ignores dim. |
| C08 | V-04, V-07, DS-08 | [1c](visual-system.md) and [2c](transcript.md). Keep prompt and status edges aligned through 82–87 columns. Bound wide decisions and wide inspections independently. |
| C09 | U-01, U-02, U-11, A-03, A-12 | [1d](visual-system.md). Correct a middle grapheme, unsupported space and pasted line break safely. Verify caret, masking, error repair and Option input. |
| C10 | U-05, U-06, U-12 | [6.1](reviews-and-questions.md). Explain the wait, review the actual scope and guard the second step of a chat grant. |
| C11 | IA-01, IA-02, IA-03, IA-06, IA-08, IA-09, IA-10, IA-14, J-04, U-13, T-09, T-13 | [5.2–3](entry-and-discovery.md). Find a run from Help, fill an example, distinguish list actions from static facts and discover authoring and reviewed export from empty and populated states. |
| C12 | IA-04, IA-07, IA-08, IA-09, T-08 | [5.3](entry-and-discovery.md), [7.1](access.md) and [10.2](management.md). Exercise `!`, `@`, settings and lists on both hosts. State where an action is available. |
| C13 | IA-11, J-02, J-08, J-12, T-03, T-04, T-05, T-14, T-20 | [5.1](entry-and-discovery.md), [2e](transcript.md) and [10.3](management.md). Distinguish a found key, usable connection, lasting skip, model change and an urgent item. |
| C14 | J-03, J-07, T-02, T-19, T-20, T-28, SH-09, SH-17 | [5](entry-and-discovery.md), [9.2](scripting.md) and [10.3](management.md). Follow each remedy from its actual host. Include parked work in another directory and a budget error. |
| C15 | T-01, T-07, T-15, T-16, T-17, T-18, T-21, T-22, T-23, T-24, T-25, T-26 | [10.1](management.md), [5.3](entry-and-discovery.md) and [6.1](reviews-and-questions.md). Match runtime, help and reference for cancel, clear, context, undo, connections and consent. Preserve valid command spellings. |
| C16 | SH-01, SH-02, SH-03, SH-04, SH-05, SH-06, SH-07, SH-08, SH-09, SH-10, SH-11, SH-12, SH-13, SH-14, SH-15, SH-16, SH-17, SH-18, SH-19, SH-20, SH-21, T-10, T-11, T-12, T-28 | [9.1–3](scripting.md). Compare run endings, pauses, logs, status, tables, price and absence, help, quiet, stderr, network disclosure, revocation and prompts. Preserve the named Wave 3 dependencies for parser and stream changes. |
| C17 | V-07, V-08, V-09, V-10, V-12, V-13, V-14, V-15, V-16, V-17, A-07, U-10 | [1b–e](visual-system.md), [2c](transcript.md) and [5.2](entry-and-discovery.md). Check strong roles, boundaries, attention, notices, atomic hints, distinct selection and restrained identity at the minimum and on large screens. |
| C18 | A-01, A-02, A-04, A-05, A-08, A-09, A-10, A-14, A-15, J-09, J-10 | [1](visual-system.md), [2](transcript.md) and [5](entry-and-discovery.md). Run inline without timer redraw, identify arriving questions, preserve headings, use ASCII, recover on resize, find the reader route and verify copy claims. |
| C19 | DS-02, DS-03, DS-04, DS-05, DS-06, DS-07, DS-09, DS-10 | [1](visual-system.md), [10](management.md) and [11](verification.md). Share formatting, geometry, motion and colour decisions in the CLI. Ratchet down direct styling and snapshot drift. |
| C20 | IA-13, DS-10, J-13, V-15, SH-21, T-27, T-30 | [0 and 11](verification.md). Reconcile registered routes, deliberate exceptions, setup states, measured frames, copy density and vocabulary with their actual owners. |

## S10 recommendation ledger

Numbers within a row retain the original priority and ordinal. These priorities coexist with U10's four urgent risks. Deliver urgent user protection before visual polish.

| Source | Assignment and resolution test |
|---|---|
| P0-1 | [2e](transcript.md) describes what was submitted to the terminal and which portion. A terminal write cannot prove clipboard success. |
| P0-2, P0-3, P0-4 | [1a–c](visual-system.md) bounds inline rendering, agrees on mouse and screen eligibility with unknown terminals and tests the actual painted bytes under conflicting flags. [2c](transcript.md) also owns P0-2 during live turns. |
| P0-5, P0-6 | [5.1](entry-and-discovery.md) runs a real local sample and handles an unreadable first store or thrown setup without a dead screen. |
| P1-1, P1-2 | [5.2](entry-and-discovery.md) and [1c](visual-system.md) align the landing hint and expose Tab and the valid exit action. |
| P1-3, P1-4, P1-5 | [2b–d](transcript.md) uses notice text in monochrome, inspectable success groups and growing live text. Ordinary typing never opens the group. |
| P1-6 | [1c](visual-system.md) allows 132 cells only for evidence inspection. Check 120×40 and 200×50. |
| P1-7, P1-8 | [5.3](entry-and-discovery.md) groups Help, names arguments and guards destructive selection including clear. |
| P1-9, P1-13 | [6.4–5](reviews-and-questions.md) names the true Enter action and lets the user locate consent, scope and withdrawal. |
| P1-10, P1-11 | [8](mcp.md) and [10](management.md) align vocabulary, identify the actual failure and provide an applicable recovery path. Refresh remains deliberate. |
| P1-12 | [5.1](entry-and-discovery.md) surfaces the inline reader route during setup and in Help. |
| P2-1, P2-2 | [2c](transcript.md) prioritizes the status facts. [1c](visual-system.md) chooses 84 cells for prose to align with the 100-column grid and 96 for structured content. |
| P2-3, P2-4, P2-5 | [5](entry-and-discovery.md) uses real counts, one deliberate move into chat, and shared owners for resume and export with distinct entry points. |
| P2-6, P2-7 | [10](management.md) maps ten existing section IDs, including catalog. Keep copy extractable and cell-aware. Translation remains in 2.6.L. |
| P2-8, P2-9 | [1](visual-system.md) and [2](transcript.md) cover motion, readable notice lifetime, terminal recovery, X10 and paste. |
| P2-10 | [6.5](reviews-and-questions.md) explains count, storage, layer and unreadable evidence, including global guidance. |
| P3-1, P3-2, P3-3 | [1b](visual-system.md) and [2b–d](transcript.md) reserve dim for decoration, time real calls and expose link destinations in context. No extra links command. |
| P3-4, P3-5 | [6](reviews-and-questions.md) and [7](access.md) use one Back and one permissions legend. Preserve duration when width is tight. |
| P3-6, P3-7 | [1b](visual-system.md) and [5.2](entry-and-discovery.md) keep a quiet CLI accent and plain wordmark. Brand work on other products stays with those surfaces. |

## Typography and the two delegation reports

| Input | Implementation decision |
|---|---|
| F1, F2, F3, F4, F5, F6 | [2b](transcript.md) and [1b](visual-system.md). Normal draft, first-row emphasis, readable text, heading levels, named outcomes and no conflicting intensity resets. |
| F7, F8, F9 | [1c](visual-system.md) and [2c](transcript.md). One lower edge, fit each key with its action, separate prose and data widths. |
| F10, F11, F12, F13, F14 | [2b](transcript.md). Quote, unhighlighted code and reasoning bodies stay readable. Preserve the existing raw Markdown policy when colour is off. |
| F15, F16, F17, F18 | [2](transcript.md), [1e](visual-system.md) and [palette](palette.md). Distinguish running from waiting, order status facts, document terminal controls and preview the soft profiles. |
| E 0–3.3, 3.5–7 | [3A–D](delegation.md). Reproduce depth and verify claims at source. Record delivery fidelity, correctness, abstention, latency and cost separately. No blanket extra verification call. |
| E 3.4, 8 | [3D and 3F](delegation.md). Make root versus recursive scope explicit and correct the package inventory against the build. |
| W 0–4, 6, 8.1–2, 8.4–7 | [3C and 3F](delegation.md). Reconcile system guidance, prose examples, catalog and actual grants. Explain missing tools, role text, project context and remaining depth. Keep persistent definition creation out. |
| W 5, 9–11 | [3A–C](delegation.md) and [4C–D](recovery.md). Distinguish startup, status, steering, questions, delivery and actual request inclusion. Test with captured synthetic requests. |
| W 7, 8.3 | [3E](delegation.md). Offer only explicitly shared workflow identities, preserve the distinct reviewed author, named run and inline execution contracts. |

## Operator decisions and residual work

| Observation | Demonstration and boundary |
|---|---|
| Repeated worker starts | [3A](delegation.md). Nine launches leave one summary in interactive history. Navigation reveals the underlying events. Ordinary failures remain visible. |
| Report in an ignored folder | [4A–D](recovery.md). Reproduce sibling paths with or without a parent, explain the stop, inspect delivery and continue once with reviewed material. The original cause and payload remain unproven. |
| Nested Activity | [3B](delegation.md). Navigate a grandchild by keyboard, check the actual assignment, model and effort, then reopen after restart. State when details were never saved. |
| MCP tools after registration | [8](mcp.md). Show admitted identities, their freshness and distinct permissions. Reopening does not launch or contact a server. |
| Permissions, Web and Settings | [7](access.md). Configure from Settings, inspect effective grants and withdraw from Permissions. Keep direct routes, shared reviews and the return position. |
| Automatic search continuity | [Study](../../../analysis/account-free-search-2026-12-14.md) and [7B](search-continuity.md). Keep one recipient. Leave the three-recipient test suite and any activation blocked until qualification and a superseding decision. |
| Pastel colours | [Profiles](palette.md). Choose soft accents for light or dark samples. Test contrast and monochrome separately. The terminal retains control of font and background. |

Keep the existing `/cancel` and `/context` names, explain their effects and route provider management to the capable host. Preserve Runs under Workflows and the existing shell forms. A CLI-only role map suffices until a second renderer demonstrates a shared API need. Reopen these choices only with measured evidence and the applicable decision process. See [management](management.md) and [discovery](entry-and-discovery.md).
