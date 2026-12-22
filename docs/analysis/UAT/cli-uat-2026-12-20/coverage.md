# Acceptance coverage and outstanding variants

[Plan](plan.md) · [Frozen scenarios](cases.md) · [Inventory](inventory.md) · [Findings](findings.md)

The 83 primary dispositions belong to [workflows](workflows.md), [terminal](terminal.md), [chat](conversation.md), [integrations](integrations.md) and [release](release.md). The [command sweep](commands.md) adds executable observations for all registered paths and slash placements. The same interaction can support several roadmap requirements. The tables below index that evidence without awarding another pass. Read any unlisted permutation in the linked specifications as unverified for this revision. Only the exact full sequences have the power to close the corresponding qualification.

## MVP traceability

The first column indexes the [43 additions](../../../roadmap/phases/phase-2.6-conversational-authoring.md#cli-mvp-additions--2026-11-04). The case links report results at the tested layer. Any failed, partial or blocked link needs review even where another link succeeded. A dash means that every linked primary scenario passed at its tested layer. Qualification still depends on the untested variants. For example, A36 requires the full Q11 command and MCP comparison.

<!-- BEGIN CROSSWALK -->

| Addition | Subject | Primary evidence | Results requiring follow-up |
|---|---|---|---|
| MVP-A1 | Human workflow output | [W02](workflows.md), [W03](workflows.md), [W12](workflows.md), [T06](terminal.md) | — |
| MVP-A2 | Visible run identity | [W02](workflows.md), [W12](workflows.md), [T06](terminal.md) | — |
| MVP-A3 | Project export | [C03](conversation.md), [C16](conversation.md) | FAIL C16 |
| MVP-A4 | Key-based model selection | [C01](conversation.md), [I01](integrations.md), [I04](integrations.md), [I14](integrations.md), [I05](integrations.md) | PARTIAL I14 · FAIL I05 |
| MVP-A5 | Onboarding | [T01](terminal.md), [T02](terminal.md), [C01](conversation.md) | — |
| MVP-A6 | Provider environment variables | [I01](integrations.md) | — |
| MVP-A7 | Interactive output budget | [C04](conversation.md), [C15](conversation.md), [I04](integrations.md), [I14](integrations.md), [C23](conversation.md) | FAIL C15, C23 · PARTIAL I14 |
| MVP-A8 | Tool result rows | [C05](conversation.md), [C06](conversation.md) | — |
| MVP-A9 | Line-range reads | [C05](conversation.md) | — |
| MVP-A10 | Denial feedback | [C06](conversation.md), [C07](conversation.md) | — |
| MVP-A11 | Tool limits | [C04](conversation.md) | — |
| MVP-A12 | Keyboard actions | [T07](terminal.md), [T16](terminal.md), [R08](release.md) | PARTIAL R08 |
| MVP-A13 | Startup mode | [T09](terminal.md), [C07](conversation.md) | — |
| MVP-A14 | Filesystem authority | [C05](conversation.md), [C06](conversation.md), [C13](conversation.md) | — |
| MVP-A15 | Command review | [C08](conversation.md), [I13](integrations.md) | — |
| MVP-A16 | Instructions and notes | [C10](conversation.md), [C11](conversation.md), [C12](conversation.md) | — |
| MVP-A17 | Session entry | [W18](workflows.md), [C01](conversation.md), [C02](conversation.md) | — |
| MVP-A18 | Project initialization | [W01](workflows.md), [T05](terminal.md) | — |
| MVP-A19 | Starter content | [W01](workflows.md), [T01](terminal.md), [C16](conversation.md), [R05](release.md), [R06](release.md), [R07](release.md) | FAIL C16 · BLOCKED R05 |
| MVP-A20 | Provider management | [I01](integrations.md), [I02](integrations.md) | — |
| MVP-A21 | MCP | [I07](integrations.md), [I08](integrations.md), [I09](integrations.md), [R11](release.md) | PARTIAL I09 · BLOCKED R11 |
| MVP-A22 | Upgrade from 0.1.1 | [R04](release.md) | — |
| MVP-A23 | Release requirements | [R01](release.md), [R02](release.md), [R03](release.md), [R05](release.md), [R06](release.md), [R07](release.md), [R12](release.md), [R09](release.md), [R11](release.md) | FAIL R02 · BLOCKED R03, R05, R12, R09, R11 |
| MVP-A24 | Continue rows | [T03](terminal.md), [T06](terminal.md) | — |
| MVP-A25 | Session picker | [T03](terminal.md), [C21](conversation.md) | — |
| MVP-A26 | Provider key setup | [I01](integrations.md), [I02](integrations.md), [I03](integrations.md) | — |
| MVP-A27 | Key availability | [I01](integrations.md) | — |
| MVP-A28 | Native prompts | [T02](terminal.md), [T05](terminal.md), [T08](terminal.md) | FAIL T08 |
| MVP-A29 | Discovery and remedies | [T04](terminal.md) | — |
| MVP-A30 | Exit and return | [T16](terminal.md), [C02](conversation.md), [C15](conversation.md), [C16](conversation.md) | FAIL C15, C16 |
| MVP-A31 | Transcript and display | [T07](terminal.md), [T08](terminal.md), [T12](terminal.md), [C14](conversation.md), [C15](conversation.md), [C23](conversation.md), [R08](release.md), [R09](release.md), [R10](release.md) | FAIL T08, C15, C23 · PARTIAL R08, R10 · BLOCKED R09 |
| MVP-A32 | Activity and recovery | [C17](conversation.md), [C15](conversation.md), [C20](conversation.md) | PARTIAL C17, C20 · FAIL C15 |
| MVP-A33 | Decisions and help | [T01](terminal.md), [T09](terminal.md), [T13](terminal.md), [C09](conversation.md), [R09](release.md) | BLOCKED R09 |
| MVP-A34 | Access choices | [T10](terminal.md), [T11](terminal.md), [I03](integrations.md), [I05](integrations.md), [I06](integrations.md), [I08](integrations.md), [I09](integrations.md), [I10](integrations.md), [I11](integrations.md), [I13](integrations.md), [R10](release.md), [R11](release.md), [C15](conversation.md) | FAIL I05, C15 · PARTIAL I09, I10, I11, R10 · BLOCKED R11 |
| MVP-A35 | Shell output | [W03](workflows.md), [W04](workflows.md), [W09](workflows.md), [W10](workflows.md), [W18](workflows.md), [C23](conversation.md), [W15](workflows.md), [W16](workflows.md) | FAIL C23, W15, W16 |
| MVP-A36 | Tool choice | [C08](conversation.md) | — |
| MVP-A37 | Worker counts | [C17](conversation.md) | PARTIAL C17 |
| MVP-A38 | Chat history | [T14](terminal.md), [C21](conversation.md) | — |
| MVP-A39 | Usage and budgets | [W16](workflows.md), [C18](conversation.md), [I14](integrations.md) | FAIL W16 · PARTIAL C18, I14 |
| MVP-A40 | Local diagnostics | [T15](terminal.md), [I12](integrations.md) | — |
| MVP-A41 | Live model selection | [C19](conversation.md), [C15](conversation.md) | PARTIAL C19 · FAIL C15 |
| MVP-A42 | Worker continuity | [C20](conversation.md) | PARTIAL C20 |
| MVP-A43 | Chat titles | [C21](conversation.md), [C22](conversation.md) | PARTIAL C22 |

<!-- END CROSSWALK -->

## Integration journeys

The [full Q protocol](../../../roadmap/phases/mvp-12/verification.md#repeatable-integration-journeys) defines the extra combinations for each journey. This register names observations and the next missing proof, including paths beyond the primary scenario thresholds. A successful component assertion does not establish a linked journey.

| Journey | Current candidate evidence | Remaining integrated verification |
|---|---|---|
| Q01 | T01–02 varied inputs independently, skipped, returned and reviewed setup. I01–04 connected fixtures. | Run every unavailable-history and unapproved-key variant through setup and back to one sample ID. |
| Q02 | T07 and C14 include mixed scripts, paste, attachment removal, two queued messages and an interrupted stream. | Repeat with the same paused queue under each picker and host. |
| Q03 | W09–11, T06, T13, C06 and C09 cover parallel gates, text, masking, questions, early answers and explicit confirmation. | Run every family with prior-message paging, resize and stale evidence together. F02 and F05 remain open. |
| Q04 | C17 observed nine direct workers, two descendants, repeated labels, a pending question and a controlled failure. | Repeat with an answered nested question, concurrency changes and an active intervention at every level. |
| Q05 | C06 and C13 verified exact diff, absent parent, undo, external change and correction stop. | Join ignored and visible siblings with the entire approval and denial sequence in both hosts. |
| Q06 | C17 opened a result and attached it to one later request. | Check removal, clipping, recipient changes, consent, clear and restart on one artifact. |
| Q07 | T10–11 and [Web controls](web.md) covered Settings and origin, search and allowance paths. | Keep one draft throughout reviewed access, correction, withdrawal and a rejected later use. |
| Q08 | I07–09 discovered twelve tools and scoped two. Changed descriptors and revocations prevented stale use. | Exercise two conflicting sources and the entire offline return, reassignment and withdrawal sequence. |
| Q09 | T03, C02–03, C15 and C18 covered recent work, export, switching and a token limit. | Complete a single crossing of model, effort, budget remedy, declined export and cross-folder return. |
| Q10 | W02–05, W09–12 and W15–16 verified human output, JSON, quiet, failures and replay. | Repeat every result class across terminal, both pipe directions and formats after F02. |
| Q11 | C08, I07, I13 and controlled tool-choice tests verified approval and withdrawal. | Compare equivalent command and MCP capabilities in the same repository with all tool-choice controls. |
| Q12 | C16–17 showed inline workflow, nine direct workers and descendants. T14 restored Activity. | Reconcile the exact nine-plus-five fixture and all folds, ages and return paths. |
| Q13 | C15, C17 and C19 exercised catalog workers, model choice and controlled recipient checks. | Re-run a simultaneous opted-in provider pair after resolving the termination issue. |
| Q14 | T03 and C21 selected existing chats, including old and duplicate names. | Repeat active-filter, folder and stale-selection variants across all entry points. |
| Q15 | T14 tested review, cancellation, contested restoration, restart and identity for three record types. | Add all-page actions, linked titles, active exclusions and a missing or damaged archive. |
| Q16 | C18 recorded 900 tokens across ten calls. C22 reconciled the separate title receipt. | Integrate cache tiers, unknown pricing, tiny charges and mixed worker prices in one restored history. |
| Q17 | C18 crossed an 85-token ceiling at 90. Two later attempts remained drafts and made no calls. | Queue across a model change, resume and reconcile monetary limits with partial usage and F02. |
| Q18 | T15 and [recording evidence](diagnostics.md) cover 28 scripts, multiple projects, local review and exact output. | Repeat in installed consumers and with a participant selecting the correct incident. |
| Q19 | I12 covered independent writers, stop, permission loss, rotation, quota, interrupted evidence and removal. | Full disk simulation, expiry during writing, byte boundary, competing folder changes and recovery. |
| Q20 | C17–19 cover explicit recipients, discovery and a live catalog worker. | Capture one full discover, draft, choose, authorize and send sequence under each applicable policy. |
| Q21 | C19 controlled engine chose 0, 2, 4 or 7 reviews according to the fixture. | Test held-out planning, file order and discovery changes with a real local team. |
| Q22 | C19 exercised both hosts with controlled requests. C17 showed work in progress. | Hold two live branches, change authorization and compare pause, release and cancel while retaining the same root. |
| Q23 | C19 rejected an empty B, authorized only B again and discarded a late result. | Repeat every failure category and selective repair in one real terminal. |
| Q24 | C19 checked missing members and reverse completion. W16 tested independent budget approval. | Compare complete and partial joins with current, held and disputed receipts over restart. |
| Q25 | C17 attached one result. C03 and C21 independently checked saved output. | Hold one revision across inheritance, export, edited provenance and the older reader. |
| Q26 | C20 observed four messages when continuing and two when starting independently, with revision history. | Add absent, one-turn, summarized and unavailable prior context on the same worker. |
| Q27 | C20 includes workflow reviewer tests. | Continue and independently review the same completed workflow member in both interactive hosts. |
| Q28 | C20 observed a no-action response and a mismatched tool without an extra worker. | Race selection, stop, recipient changes and restart against completion. |
| Q29 | C15, C20 and C23 covered compaction, retention tests and size refusal. | Exercise active, expired and stale history, constrained context and evidence withdrawal together. |
| Q30 | C21 renamed offline, filtered duplicate names, [checked Unicode limits](conversation.md#local-name-limits-and-search) and [raced two editors](conversation.md#concurrent-rename-and-picker-actions). | Repeat the remaining M2–M5 combinations across hosts, including the human discrimination task. |
| Q31 | Two C21 exports differed only by updatedAt. Restart preserved identity. | Add pre-first-turn races, old reader write restrictions and mixed title sources on the same chat. |
| Q32 | C22 verified default Off, explicit opt-in, new-chat eligibility and a manual name winning during delay. | Compare greeting, language, worker, script and file variants, cancellation and manual suggestion. |
| Q33 | C22 captured one tool-free title request. The late result had unknown usage and the on-time control accounted for 180 total tokens. | Complete receipt and deadline combinations, cross-process withdrawal and per-adapter controls. |

## Combined checks and title variants

- **Return** Q14 → Q11 → Q13 → Q12 → Q16 → Q17 → Q15 has individual evidence. The entire same-project chain and cancellation at each handoff remain open.
- **Naming** The same C21 chat supported selection, local rename, export and restart. C22 used a separate new chat for timing and usage. Renderer parity under storage contention, with recording and archive restoration, remains open.
- **Support** The second-project failure, two writers, report and stop were measured together. The full expiry, lost-storage, retained-draft and assistive combinations remain open.
- **Project review** Controlled origin, planner, scope and receipt tests support Q20–Q25. A full real-recipient review, export and rollback sequence needs a separate qualification. A deterministic scheduler run cannot score natural-language planning.
- **Later turns** C20 compared continued and independent workers in a single session and restored read-only history. Full Q26–29 across both hosts, reviewer context boundaries and rollback remain open.

The [title controls](../../../roadmap/phases/mvp-12/verification.md#title-review-controls) remain distinct. This is the outstanding work for each, even where a lower-level test ran.

| Control | Scope still to qualify |
|---|---|
| H1 | Clipped private marker, old and new readers, migration and every display sink |
| H2 | Empty versus first-task export, racing snapshots and preview cancellation |
| H3 | Held or stale actions and off/reset/re-enable across processes |
| H4 | Real SQLite contention at claim, receipt and settlement, feedback and late usage |
| H5 | Out-of-order title charges, reservation, duplicates and foreground replay |
| H6 | Each adapter's response and error redaction under joined text and normalization |
| M1 | Exact budget boundary, repeated suggestions and unreadable or partial policy |
| M2 | Mixed-width cursor, attachment, queue, input framing and command chords |
| M3 | Repeat the standalone Unicode, wildcard and name limit trials in both other pickers |
| M4 | Held Enter, stale paging and selection loss across all three pickers |
| M5 | Real participant identification with equal labels, reversed order and withheld reference |
| M6 | Default and explicit operator files, interrupted change, reset and failed retirement |

## External dependencies

[Web](web.md) lists all 24 outcomes. [Provider evidence](integrations.md#adapter-replay-and-provider-journeys) covers 16 journey groups. [Release](release.md) owns the 68 blocked Windows rows plus Settings, missing platforms and archive, the 18 blocked participant tasks, performance qualifications, policy and live accounts. There is no nonzero user-study denominator for these trials.
