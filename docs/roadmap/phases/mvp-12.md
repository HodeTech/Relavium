# MVP-12 — A readable CLI that keeps work in view

> Merged through PR #110 and PR #111 with [qualification open](mvp-10.md#release-evidence) on 2026-12-23 · [Review handoff](mvp-12/review-handoff.md) · [Integrated results](mvp-12/results.md) · [Implementation record](mvp-12/implementation-log.md) · [General review corrections](mvp-12/general-review-corrections.md) · Reviewed 2026-12-16 · Scope extended 2026-12-17 · Phase 2.6 · M3.5 · [Live order](../current.md#next-work--the-cli-mvp) · [Unit guide](mvp-12/README.md) · [Evidence and acceptance](mvp-12/verification.md)

A developer asks nine workers to review a change. The chat shows **one launch line**. One worker has a question. The developer opens Activity, follows the branch to that worker, reads the assignment and checks which model actually ran. After the answers arrive, a report cannot be written. The developer can tell what was saved, what the next message can use and how to finish without repeating earlier work.

That is the first demonstration. The second starts from a clean Home. Run a sample without an account, connect a model, enable an eligible search, inspect a server's tools, allow one, withdraw it, then return to the same draft.

The third demonstration starts with thirteen saved chats. Reach the oldest using only arrows, resume it and ask about a pull request. Prefer an eligible command. Inspect two workers with different eligible efforts, return with Up, read usage without a price and set a token limit. Back on Home, remove two test chats and restore just one. Repeat with a changed account, a busy store and a denied command. [Q11–Q17](mvp-12/verification.md#repeatable-integration-journeys) cover the individual steps and the integrated sequence.

Extend the third demonstration with two identical opening lines and a
known row reference. Rename that chat offline, find it after restart
and check its export target. Enable
[automatic titles](mvp-12/chat-titles.md) and start a new chat. Rename it
while the request is pending. Check the saved name and the cost after
the late reply. [Q30–Q33](mvp-12/verification.md#repeatable-integration-journeys)
cover both stages.

The fourth demonstration starts with a tool failure. Turn on [Diagnose mode](mvp-12/diagnose-mode.md) from Settings, return to the draft and reproduce a safe example. Stop recording, review one incident and save the exact support report locally. Confirm nothing was sent. Repeat with a second command, an unwritable folder and an interrupted save. [Q18–Q19](mvp-12/verification.md#repeatable-integration-journeys) cover this journey.

The fifth demonstration starts with a [project review](mvp-12/dynamic-workflows.md). Let the root compare currently eligible models and efforts, run a scout and form a team from the findings. Change one pending assignment while another runs. Repair a missing report without repeating successful work. Check the final evidence, costs and recipients and review a fixed snapshot. [Q20–Q25](mvp-12/verification.md#repeatable-integration-journeys) also cover the one-off specialist path.

Extend the fifth demonstration across later turns. Return to the same
reviewer after a patch, request a blind second opinion and compare the
two results. Repeat with a direct chat specialist. After a restart,
distinguish earlier reports from available agents. [Q26–Q29](mvp-12/verification.md#repeatable-integration-journeys)
cover [agent continuity](mvp-12/agent-continuity.md).

Complete all five journeys by keyboard in colour and monochrome. See the [design samples](mvp-12/palette.md) and [finding register](mvp-12/findings.md).

## Scope and position

MVP-12 follows [MVP-7](mvp-7.md) and the [MVP-9 handover](mvp-9/handover-2026-12-15.md).
Start [unit 0](mvp-12/verification.md#unit-0--capture-before-changing-behaviour)
from the [PR #109 merge](../deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17).
It includes the [PR #108 worker, reviewer and signed setup changes](mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
and the subsequent workflow and MCP fixes. Record later changes on `development`
and reconfirm affected routes before editing them. Web production checks continue
in parallel. MVP-10 owns the release. Existing grants, evidence requirements
and profile qualification remain unchanged.

- **In scope** are the two chat hosts, Home, interactive run and consent flows, human shell output, accessibility, the model and access journeys, plus bounded changes in the engine and storage needed to explain or recover a turn, find and rename saved chats, generate optional titles, select live models for specialists and workflow nodes, coordinate adaptive foreground work, continue with retained agents and report usage. Include opt-in local recording across the CLI stack, configurable folders and write intervals, private log management and reviewed support reports. Maintain existing scripting and network boundaries.
- **Outside this increment** are a desktop or extension implementation, a shared UI package, full translation, general custom themes, durable worker execution, autonomous replay, broader child tool grants, arbitrary model routes, irreversible history erasure, new search recipients without qualification and the paused Wave 3 compatibility launch. The [register](mvp-12/findings.md) names the destination for each remaining item.
- Keep the [current CLI references](../../reference/cli/README.md) about the running build. Text frames here illustrate intended interactions. Record the actual contract and measured evidence in the implementation change. Where a drawing abbreviates a control, the written behaviour governs.

## Decisions

| Decision | Consequence a person can see |
|---|---|
| [ADR-0220](../../decisions/0220-use-shared-terminal-roles-and-a-readable-content-grid.md) | Readable decisions and body text, a single grid, optional soft cyan, mint, amber, rose and lavender accents on light or dark terminals. |
| [ADR-0221](../../decisions/0221-protect-unsent-work-and-keep-decisions-in-context.md) | One idle interrupt cannot silently erase unsent work. The reader can scroll behind a pending decision, answer an input gate and run a real local sample. |
| [ADR-0222](../../decisions/0222-inspect-delegated-work-and-recover-without-replay.md) | One summary, inspectable worker ancestry, explicit delivery evidence and a bounded correction path. The user controls reuse. |
| [ADR-0223](../../decisions/0223-separate-configuration-from-effective-access-in-the-cli.md) | Settings configures Web. Permissions explains and withdraws effective access. MCP shows tool identities without an implicit connection. |
| [ADR-0240](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md) | Compare currently usable model capabilities and choose by role with review of new recipients. |
| [ADR-0241](../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md) | Direct the root during a live workflow. Preserve useful work and explain incomplete coverage. |
| [ADR-0242](../../decisions/0242-continue-eligible-agents-across-chat-turns.md) | Return to a specialist after completion, transfer reviewed evidence or start independently. See exactly what was retained. |
| [Retain ADR-0215](../../decisions/0215-offer-account-free-search-through-one-selected-route.md) | [No two qualified anonymous backups](../../analysis/account-free-search-2026-12-14.md). Keep the reviewed recipient and expose the reason for a stop. A conditional plan protects future work. |

### Walkthrough on 2026-12-19

[ADR-0255](../../decisions/0255-keep-compact-chat-views-separate-from-execution.md)
covers comparing model windows, folding long notes and workflow receipts,
and shortening a new chat's name locally. [ADR-0256](../../decisions/0256-recover-individual-workflow-and-agent-history-items.md)
extends the third demonstration to separate workflow and agent history
lists on Home. Repeat the two-item selection and one-item restoration in
each list. Check live writers and recovery after a clock correction.
See the [walkthrough results](mvp-12/results.md#walkthrough-corrections)
and [later decisions](mvp-12/findings.md#decisions-during-implementation).

### Scope update on 2026-12-17

The maintainer added **MVP-A41** following the [parallel review investigation](../../analysis/dynamic-workflows-2026-12-17.md). Include [3H](mvp-12/worker-choice.md) and [3I](mvp-12/dynamic-workflows.md) in phase acceptance. ADR-0240 replaces the proposed worker-only menu. ADR-0241 keeps the root involved during execution. Both decisions are accepted for implementation. The runtime changes, security review and integrated evidence remain open.

**MVP-A42** adds [3J](mvp-12/agent-continuity.md) under ADR-0242. An
assignment can finish while its specialist remains available. Include
the choice of continuing, transferring permitted evidence or starting
independently in 3H and 3I. Preserve the existing direct follow-up path.
Delivery and verification are open.

**MVP-A43** adds [chat titles](mvp-12/chat-titles.md) to the third
journey. Ship local names and user editing in 10.7a, then optional
model generation in 10.7b. This brings the CLI title request anticipated
for Phase 3 in [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md)
into MVP-12. Its accounting rules still apply. Both stages count toward
phase acceptance. The [review controls](mvp-12/verification.md#title-review-controls)
cover historical data, first export, draft and search behaviour,
withdrawal and billing. Both amended decisions are accepted for implementation.

### Readiness on 2026-12-16

**Ready for unit 0.** The [review findings](mvp-12/findings.md#readiness-review--2026-12-16) and [focused checks](mvp-12/verification.md#planning-checks-on-2026-12-16) identify the current starting point. First capture the integrated build, command inventory, two hosts and failing controls. Follow the existing urgent protection work. The maintainer added [MVP-A40](mvp-12/diagnose-mode.md) on 2026-12-16. The [December 17 review](mvp-12/findings.md#implementation-decisions--2026-12-17) accepted the following decisions. No grant, deletion or new admission rule follows from planning.

| Accepted decision | Independent work | Dependent implementation |
|---|---|---|
| [ADR-0232](../../decisions/0232-delete-selected-chats-with-a-recoverable-record.md) | Cross-page Resume and current archive/restore regression checks. | Selective chat removal and restoration under a separate operation. |
| [ADR-0233](../../decisions/0233-check-token-budgets-against-recorded-usage.md) | Token-first reporting, existing budget editors and priced estimates with coverage. | Changing what happens at a token checkpoint with missing evidence. |
| [ADR-0234](../../decisions/0234-record-classified-cli-failures-without-user-content.md) | Inventory observable failures and reproduce gaps with synthetic inputs. | New classified observations across packages and the logging standard change. |
| [ADR-0235](../../decisions/0235-keep-diagnostic-recordings-under-local-operator-control.md) | Review the Settings journey and platform capabilities. | Recording across commands, private storage, rotation, removal and support copies. |
| [ADR-0243](../../decisions/0243-keep-chat-names-separate-from-workflow-identity.md) · added December 17 | Reproduce title, search, export and writer conflicts. Complete 5.4. | Independent title storage, safe historical display, first export and editing in 10.7a. |
| [ADR-0244](../../decisions/0244-generate-chat-titles-on-the-selected-connection.md) · added December 17 | Complete local naming and the usage baseline independently. | Guarded activation, admission, isolated settlement and suggestions in 10.7b. |

The [finding register](mvp-12/findings.md) records owners. Each scenario stays open until implemented and tested or explicitly removed from scope by the maintainer. Never count an inherited-only, archive-only or display-only run as proof of the held feature.

## Delivery order

**Start with 0.** Capture the stop, draft, card, input gate and file failure fixtures. Begin 1a–b, 2a and 6.2. Start 10.4a in parallel for the 2c footer. Bring the measured field from 1d into 6.3 before accepting a text answer. Reproduce 4A in parallel. Complete a runnable slice in both hosts before migrating the next screen. The diagram shows dependencies between deliverables. The numbers remain stable identifiers.

```mermaid
flowchart TD
    A["0 · integrated baseline"] --> B["1 · terminal primitives"]
    A --> C["3C–D, 3F · grants and evidence"]
    A --> D["4A · pre-effect correction"]
    A --> L["10.1–2 · terms and inventory"]
    A --> DA["10.6a · failure inventory"]
    DA --> DB["10.6b · classified recording"]
    A --> U["10.4a · usage evidence"]
    U --> P["10.4b · usage presentation"]
    P --> Y["10.4c · budget checkpoints"]
    B --> P
    L --> P
    B --> E["2a · draft protection"]
    E --> X["2b–e · transcript and status"]
    U --> X
    B --> F["6 · reviews and gates"]
    F --> Y
    X --> G["3A–B · Activity"]
    U --> G
    C --> G
    C --> V["3E · workflow discovery and review"]
    F --> V
    C --> T["3G · command preference"]
    F --> T
    D --> H["4B–D · continuity"]
    G --> H
    F --> H
    E --> I["5 · Home and Resume"]
    L --> I
    F --> J["7 · access"]
    L --> J
    J --> K["8 · MCP tools"]
    K --> T
    I --> M["9 · human CLI output"]
    X --> M
    F --> M
    P --> M
    K --> N["10.3 · management parity"]
    I --> N
    P --> N
    H --> W["3H · live model choice"]
    G --> W
    H --> V
    N --> W
    F --> W
    U --> W
    C --> WA["3I.1 · outcomes"]
    U --> WA
    WA --> WB["3I.2 · adaptive plans"]
    W --> WB
    V --> WB
    WB --> WJ["3J · agent continuity"]
    H --> WJ
    WJ --> WC["3I.3 · live control"]
    H --> WC
    F --> WC
    WC --> WD["3I.4 · review and reuse"]
    WD --> O
    I --> R["10.5 · chat history"]
    F --> R
    I --> TA["10.7a · editable chat names"]
    TA --> TB["10.7b · optional model titles"]
    P --> TB
    F --> TB
    TB --> O
    DB --> DC["10.6c · Settings and support"]
    L --> DC
    F --> DC
    M --> DC
    DC --> DD["10.6d · feature manuals and website"]
    DD --> O["11 · qualification"]
    H --> O
    V --> O
    M --> O
    T --> O
    W --> O
    R --> O
    Y --> O
    O --> Z["11 · final manuals and website review before MVP-10"]
```

**Handoffs.** Start the evidence and policy parts of 10.4 early. Integrate their presentation with 2c, 3B, 9 and 10.3. For 3C–F, land grant facts first and wait for 6 before publishing a new review surface. Complete the origin and export checks of 4D before activating 3E or new recipients in 3H. Check 3G with the effective offers from 7–8. Build 3H.1 with Activity and complete 3H.2–3 after the recipient and budget checks. Begin 3I.1 with the incident and continuity reproductions. The 3J arrow represents the handoff from identity and selection to live control. Build its remaining checks with 3I.3–4. Join 3H and 3E for planning, then combine 4, 6 and enforceable financial checks for live control. Include 3I.4 in unit 11. For 10.5 prove storage and compatibility before enabling the action. The decision table above governs every gated path. Unit 11 checks the interaction of 9 with 10.5 and of 3H with 10.4c. A pending change to token admission does not delay existing budget checks.

Integrate [10.7a](mvp-12/chat-titles.md) after the field editor, draft
protection and 5.4. Unit 5 owns navigation and the Actions menu.
Keep new saved-row export paths unavailable until the first-use and safe
disclosure guards land in 10.7a. Qualify their publication there.
Begin 10.7b after 10.7a, 6, the Settings inventory
in 10.2 and usage evidence and presentation in 10.4a–b. Join both paths
in unit 11. Recheck with 10.5 and 10.4c when available. Those dependencies do not block local editing or the existing spending safeguards.

Begin [10.6a](mvp-12/diagnose-mode.md#106a--establish-coverage) with unit 0. Prove classification and private writes before connecting Settings. Use 6 and 10.2 for guarded edits, then compare command behaviour with 9. After 10.6c, update both user manuals and website Docs. Recheck all changed units after the last integrated fix under the [two documentation checkpoints](mvp-12/manuals.md).

**Ownership** names the responsible implementation area. Each evidence row records the implementing and reviewing people or agents when assigned. The linked unit describes the work. For [D64](../current.md#next-work--the-cli-mvp), **Full** requires the rigor pass, a fresh cumulative review with no blocker, high or medium finding and a separate security sitting. **Milestone** covers the remaining changes. **Evidence** identifies baseline collection and **Integrated** checks the assembled result. Neither replaces review of a sensitive change.

| Unit | Responsible area | Deliverable and exit proof | Review |
|---|---|---|---|
| 0 · [Baseline](mvp-12/verification.md) | CLI verification | Freeze build and command inventory. Capture the five journeys, failing examples, widths and delivery observations with controlled fixtures. | Evidence |
| 1 · [Terminal system](mvp-12/visual-system.md) and [palette](mvp-12/palette.md) | CLI renderer | Protect scrollback and terminal exit, paint all decision keys, bound geometry, share a real field editor and prove effective colours. | Full for fields, evidence and terminal sinks |
| 2 · [Chat](mvp-12/transcript.md) | CLI chat | Save the draft on an accidental interrupt. Read a streamed answer, a tool failure and a copy result in either renderer. | Full for input and untrusted output |
| 3 · [Delegation](mvp-12/delegation.md) | CLI delegation | Verify actual grants, glob scope and controlled workflow discovery. Replace nine starts with one row. Find a grandchild, its assignment, effort and status. Reconcile counts and Up. Verify [command preference](mvp-12/tool-choice.md) and [live model choice](mvp-12/worker-choice.md). | Full |
| 3I · [Dynamic workflows](mvp-12/dynamic-workflows.md) | Core, LLM, authoring and CLI | With [3H](mvp-12/worker-choice.md) discover the team after scouting, steer active work, verify each deliverable and recover without replay. Q20–Q25. | Full plus 2.6.O |
| 3J · [Agent continuity](mvp-12/agent-continuity.md) | Delegation, core and CLI | Extend the same assignment history across later turns in both paths. Integrate with 3I.1–4. Q26–Q29. | Full plus 2.6.N/O |
| 4 · [Recovery](mvp-12/recovery.md) | CLI session host and core | Compare ignored and visible siblings. Correct only a proven preparation failure. Show saved, available, sent and unknown separately. Attach a reviewed result once. | Full |
| 5 · [Home and discovery](mvp-12/entry-and-discovery.md) | CLI Home | Run a local sample, find Help and Runs, prepare the guarded export entry, [resume beyond page one](mvp-12/chat-history.md), survive setup and history errors. | Full for startup, resume, export and approvals |
| 6 · [Reviews and questions](mvp-12/reviews-and-questions.md) | CLI approvals | Read context without answering. Complete a parked input gate. Correct early-key messages and inspect or withdraw consent. | Full |
| 7 · [Settings, permissions and Web](mvp-12/access.md) and [search continuity](mvp-12/search-continuity.md) | CLI Web and permissions | Configure and inspect separately. Demonstrate exact effective status, off, expiry, cancellation and return. Keep unqualified switching closed. | Full plus MVP-7 |
| 8 · [MCP](mvp-12/mcp.md) | CLI MCP management and MCP client | Test, browse, reopen, compare granted subsets, repair, detach, disable and remove. No network on browse. | Full plus MVP-9 and applicable MVP-7 gates |
| 9 · [Scripting](mvp-12/scripting.md) | CLI shell | Show what happened and what to do next. Compare plain, redirected, quiet and machine surfaces. Keep future parser work assigned. | Milestone unless D64 applies |
| 10 · [Management and terminology](mvp-12/management.md) | CLI settings | One vocabulary across provider, model, mode, undo and settings. Prove [token and cost coverage](mvp-12/usage-and-budgets.md) and [chat removal and recovery](mvp-12/chat-history.md). | Full for budgets, history and sensitive paths |
| 10.6 · [Diagnose mode](mvp-12/diagnose-mode.md) | CLI Settings and runtime, producer owners | Prove local recording and stop, configurable writes, privacy, incident review and [feature documentation](mvp-12/manuals.md#after-diagnose-mode). | Full |
| 10.7a · [Editable chat names](mvp-12/chat-titles.md#107a--local-and-editable-names) | CLI chat and Home, database and core export | Rename offline, find the same chat and preserve workflow identity and usage. Q30–Q31. | Full |
| 10.7b · [Model titles](mvp-12/chat-titles.md#107b--optional-model-titles) | CLI Settings and session host, core, LLM and database | Verify opt-in, one bounded automatic request, deliberate suggestions, manual priority and spend. Q32–Q33. | Full |
| 11 · [Qualification](mvp-12/verification.md) | CLI verification | Publish the evidence register, real frames and dissenting or unresolved outcomes. Compare the assembled user journeys against the baseline. Complete the [final manuals and website review](mvp-12/manuals.md#after-all-mvp-12-development). | Integrated |

## Implementation boundaries

- `apps/cli` owns presentation, operator permissions, orchestration, files and networking. Reuse renderer and popup owners. Keep the [Home](../../reference/cli/home.md) as the interactive entry point. A popup can inspect a state that only its existing authority owner may change.
- For new typed semantics start with `packages/shared` validation and [contract ownership](../../reference/contracts/README.md). Keep `packages/llm` provider types behind [the seam](../../reference/shared-core/llm-provider-seam.md). Use `packages/core` for pure policy and classified results with zero platform imports. Extend `packages/db` only for necessary bounded history with old-record tests. `packages/mcp` keeps the SDK and schema admission. `packages/authoring` keeps generated-definition validation. Implement the host only after its dependent behaviour is testable. Split cross-package commits by owner.
- Preserve [machine output](../../decisions/0049-cli-machine-output-contract.md), canonical event names and ordering. No new runtime dependency. An expanded permission, charge, data sink, unsupported platform or incompatible historical format cannot be waved through as visual polish.

## Phase acceptance

- [ ] All four urgent decision and data-loss clusters and all six special-review P0 items have passing reproductions or a documented, tested correction of the premise. Every remaining [source group](mvp-12/findings.md) has a disposition and an owner.
- [ ] The five demonstrations pass with real host wiring, controlled external services and explicit refusal paths. Read the results after interruption and restart. There are no unintended approvals, sends, data losses, duplicate effects or widened grants.
- [ ] [Q11–Q17](mvp-12/verification.md#repeatable-integration-journeys) cover command selection, Activity, model choice, history and budgets. An ambiguous result never triggers another effect. No price or usage gap becomes a false zero. No policy change silently weakens a limit.
- [ ] [Q18–Q19](mvp-12/verification.md#repeatable-integration-journeys) demonstrate coverage of all observable failure families, no capture while Off, no user content in records or reports, bounded writes and revocation across commands. Support can identify the failing layer from a reviewed file. Qualify limits and run the [full unit checklist](mvp-12/diagnose-mode.md#acceptance-checklist).
- [ ] [Q20–Q25](mvp-12/verification.md#repeatable-integration-journeys) prove discovery and actual model selection for specialists and workflow nodes, different teams after scouting, live root intervention, selective repair, explicit partial results, accountable synthesis and reviewed reuse. Pass [3I exit checks](mvp-12/dynamic-workflows.md#proof-compatibility-and-rollback) and the separate generated-execution security review.
- [ ] [Q26–Q29](mvp-12/verification.md#repeatable-integration-journeys) prove later-turn reuse for direct workers and dynamic workflow agents, independent assignments, preservation of earlier reports, context loss disclosure, bounded retention and no repeated execution after restart.
- [ ] [Q30–Q33](mvp-12/verification.md#repeatable-integration-journeys) and the [10.7 checklist](mvp-12/chat-titles.md#exit-checklist) prove local editing and search, stable identity and export, and optional automatic titles. User edits survive restart and late replies. Verify exact recipients, cancellation, privacy and cost for automatic and separately requested suggestions. Record evidence for [all twelve controls](mvp-12/verification.md#title-review-controls), including real contention and supported rollback.
- [x] **After Diagnose mode**, complete the [feature update](mvp-12/manuals.md#after-diagnose-mode) in both editions of `docs/usermanuals` and in website Docs. Verify the sharing warning in English and Turkish.
- [ ] Both pastel profiles and the terminal fallback are tested on light and dark samples. The same operations work in monochrome, inline, keyboard-only and assistive-technology trials. Report terminal-specific limitations.
- [ ] Real users can locate a worker, explain a permission and recover from a failure within the [task thresholds](mvp-12/verification.md). Missing evidence remains open.
- [ ] Each implementation unit has its tests, reference updates, review disposition, rollback proof and owner. MVP-7 activation, MVP-9 production qualification, release authorization and older platform obligations keep their own evidence. MVP-10 remains last.
- [x] **After all MVP-12 development and corrections**, [review every unit](mvp-12/manuals.md#after-all-mvp-12-development), update all affected English and Turkish manual pages and regenerate and verify website Docs. Record both documentation results before closing MVP-12.
