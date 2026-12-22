# MVP-12 development results

[Phase](../mvp-12.md) · [Scenarios](verification.md#repeatable-integration-journeys) · [Implementation record](implementation-log.md) · [Manuals](manuals.md) · [Review handoff](review-handoff.md)

## How to read these results

This development checkpoint began on 2026-12-19 and includes follow-up evidence through 2026-12-22. The
[baseline](implementation-log.md#development-baseline-on-2026-12-17)
starts at `a2dbd73e6` on `development`. Each result belongs to the
revision and fixture in its linked record. Codex implemented the changes
and ran the local checks. The implementation increments had two independent review rounds. The log tracks
findings, corrections, the cumulative
reviews and separate defensive reviews. The maintainer owns acceptance.

The local host was macOS 27.0.1 arm64, Node 22.23.1, pnpm 9.12.3.
A terminal run means that the built CLI ran in a pseudo-terminal.
A component check exercises a narrower path. A synthetic provider can
verify what was requested, charged or denied within its fixture. It
cannot establish response quality or billing on a live service.
A row lists the evidence we have, including negative results. Any
untested part of a scenario remains open for qualification.

## Entry, decisions and shell

| Scenario | Observed on development | Evidence and limits |
|---|---|---|
| Q01 | The local sample ran without a provider at 80×24 in both renderers. Ada gave 6, Mira gave 6, then 14 after the number changed. | [Step 5](implementation-log.md#step-5--entry-access-and-tool-choice), [sample](../../../../apps/cli/src/home/sample-workflow.test.ts) and [empty project](../../../../apps/cli/src/home/keyless-journey.test.ts). First-time discovery by participants is open. |
| Q02 | The interrupted turn, editable draft, queue order and retained file checks survive the tested transitions. A queued path is checked again before use. | [Step 2a](implementation-log.md#step-2a--unsent-work) and [interrupt wiring](../../../../apps/cli/src/render/tui/interrupt-wiring.test.tsx). The full paste and attachment sequence on physical terminals remains open. |
| Q03 | In both renderers a parked gate kept the exact text `0042`. The masked field cleared on resize and changed authority stopped the old answer. | [Step 2b](implementation-log.md#step-2b--answering-a-gate-and-reviewing-consent) and [gate tests](../../../../apps/cli/src/render/tui/home-gate-card-wait.test.tsx). Other card families have separate interaction tests. No time-to-decision claim. |
| Q04 | Four and five launches shared a summary. A refusal stayed visible. The next turn started a separate count. Delivery retained the ninth result across the eight-frame limit. | [Step 4](implementation-log.md#step-4--delegated-work-recovery-and-workflow-outcomes), [host](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts), [delivery](../../../../apps/cli/src/delegation/delivery-batch.test.ts) and [tree](../../../../apps/cli/src/popups/activity-tree.test.ts). These cover distinct boundaries. |
| Q05 | The missing parent affected both ignored and visible paths. With explicit creation the controlled recovery took three requests, one approval and one effect. Four attempts at the default produced no effect. | [Report tests](../../../../apps/cli/src/engine/tool-host/fs-report-parent.test.ts) and Step 4. The comparison corrected the ignored-folder diagnosis. Keep Windows and physical storage checks open. |
| Q06 | Attaching the report left the request count at two. Explicit submission added the third. Recipient changes and historical evidence have separate checks. | [Delivery cases](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts) and Step 4. A stored trace alone gives no dispatch authority. |
| Q07 | A second process withdrew Web permission. The effective view and the next use picked up the change. | [Access](access.md), [Web journey](../../../../apps/cli/src/chat/web-journey.test.tsx) and Step 5. A single eligible route was exercised. Ordered production fallback is on hold under ADR-0215. See the [December 21 follow-up](implementation-log.md#search-outcomes-and-account-recovery-on-2026-12-21) for failed search batches and separate account recovery. |
| Q08 | Local discovery and approval controls exercised stale and tied observations and six processes. The recorded local 12-tool comparison went from 45 to 10 ms and 256 tools from 724 to 26 ms with one registry read. | [Display](../../../../apps/cli/src/mcp/discovery-display.test.ts), [program approvals](../../../../apps/cli/src/mcp/program-approvals.test.ts) and Step 5. These timings are fixture-specific. See the additional two-registration check below. |
| Q09 | Model selection, settings return, budget remedies and export cancellation have separate controls. | [Models](../../../../apps/cli/src/popups/models-session.test.ts), [budget settings](../../../../apps/cli/src/popups/operator-settings-budgets.test.ts) and [export](../../../../apps/cli/src/popups/export-session.test.ts). A single uninterrupted folder-switch journey is still unverified. |
| Q10 | 322 built comparisons included 112 nonterminal history and 24 nonterminal gate comparisons with unchanged machine behaviour. Four cancellation cases and 24 reader cases have separate evidence. | [Step 8a](implementation-log.md#step-8a--scripting-and-command-results) and [contracts](scripting.md). The paused Wave 3 work on 10a and 10b keeps its own scope. |

### Local MCP control

Using `0a773191e` in a temporary home, register `alpha` and `beta`
on the same local stdio program. Review and remember its exact
declaration for `alpha`. The test discovered twelve tools, then a
separate project review attached one. At 100×30 reopen Home,
skip setup, open `/mcp`, choose the registration, open Tools and
filter for `item_11`. The list went from twelve to one. Opening
and filtering made no calls. After a description change and a fresh
test, the saved attachment remained visible with a separate local
policy and a live-check requirement. Forget the program from the
server's Local program approvals screen. The next test refused
without starting it. Detach the project selection, disable and
remove `alpha` with their exact revisions. The matching program
for `beta` also required consent. An explicit single-test approval
listed all twelve. The fixture saw four initialize/list pairs and
no tool invocation. This sequence does not cover a conflicting
namespace, two simultaneous tool attachments or network Auto.

## Integrated chat and history

For Q14 → Q11 → Q13 → Q12 → Q16 → Q17 → Q15 the Home ran at
80×24 with an isolated project, another project and a local stdio MCP
fixture. The first series used the built CLI and a scripted loopback
provider. The second used a temporary CLI build from `916013027`
with workspace packages from `dfc0d019b`. Only the credential store
and transport were simulated for the packaged `subq-savant-1.4`
route. No external account was charged. The second series exercised
unknown price. An archived run was a seeded database row.

1. **Q14.** Save `Fix VAT #421` among twelve local distractors and one
   other-project chat. Restart, reach row 13 and return to row 6, filter
   by `VAT` and reopen the original chat. Separate [history checks](implementation-log.md#step-6--saved-chats-and-titles)
   cover 1,001 equal timestamps and keyset pagination.
2. **Q11.** Both `run_command` and `mcp_fixture_word_count` were offered.
   After Ctrl+Y, `wc -w sample.txt` ran once. The server received
   initialization and listing only. The earlier controlled local
   selection comparison went from zero to ten command-first proposals on ten
   distinct questions with the eligible conditions in [Step 5](implementation-log.md#step-5--entry-access-and-tool-choice).
   The evidence does not predict every model's choice.
3. **Q13 and Q12.** A separate request carried the inherited VAT
   assignment. Down opened Activity with one finished worker. Up
   returned to the chat. Multiple efforts and the nine-plus-five
   count have separate provider and renderer tests. The
   [Step 4](implementation-log.md#step-4--delegated-work-recovery-and-workflow-outcomes)
   720-frame comparison measured p95 of 6.373 and 6.388 ms.
4. **Q16 and Q17.** Seven calls, each with 24 input and four output
   tokens, gave 196 total. Of these 28 belonged to the worker.
   The saved chat count was 168. A 160-token cap blocked
   `Review VAT again` and kept the draft. After restart the seven
   calls and budget stop remained, including the unknown-price
   indication in the second series. No eighth request reached the
   provider. See [usage and budgets](usage-and-budgets.md) for the
   distinct receipts and counters.
5. **Q15.** Export the selected chat. In Settings, filter on the
   issue, review the move to Deleted chats, then check normal list
   and export exclusion. Restore and reopen the same ID. The name,
   coverage, exported bytes, archived run row and other project
   survived. An initial test reader kept SQLite open across the
   mutation. Closing that harness connection allowed the rerun.
   Cross-page and all-chat choices have separate tests.

Separate runs cancelled at each checkpoint. Leaving Resume had one
request. Refusing the command and the proposed MCP alternative ended
with four including feedback and no effect. Interrupting before
delegation also ended with four and no worker. Leaving Activity,
cost or budget had seven and preserved the draft. Declining removal
left the chat in place. These are controlled runs with scripted
requests. The displayed counter, saved chat and captured calls were
checked independently.

### Walkthrough corrections

The maintainer's [walkthrough](implementation-log.md#maintainer-walkthrough-on-2026-12-19)
extended these checks on 2026-12-19. In [Step 9](implementation-log.md#step-9--compact-comparison-transcript-and-chat-names)
the model list shows the provider and context window with costs in
the selected details. Across 138 pinned setup records, 37 lacked
a context value. Eight had a separately checked reference for the
official Anthropic connection. Leave the other 29 unconfirmed.
The reference conveys no permission or execution capacity. Compare
the [compact chat view decision](../../../decisions/0255-keep-compact-chat-views-separate-from-execution.md)
and the tests in the implementation log.

The full-screen transcript collapses long restoration notes and
adjacent workflow requests. A click and keyboard details expose the
original evidence. Inline keeps complete notices. Local names shorten
the task without rewriting existing names or sending a model request.
The [history update](implementation-log.md#step-10--settings-and-individual-history-maintenance)
adds selection, removal and recovery for workflow runs and earlier
Activity. An agent chat stays in Chat history. A one-shot accounting
record has no disposable entry. [Recovery](../../../decisions/0256-recover-individual-workflow-and-agent-history-items.md)
retains local data and accounting. Removed summaries share the
32-entry limit with the rest of their chat.

See the [final development checks](implementation-log.md#integrated-local-checks-on-7b851a611)
for the six terminal runs, integrated tests and package limitations.
The reported failure to remove an individual chat did not recur with
the updated Settings and isolated stores. The cause in the original
operator session remains unknown.

### Terminal evidence

These excerpts preserve the wording and line breaks of the 80×24
Home trial above. Empty outer rows are omitted. Times and local names
vary. Use a disposable root called `project` containing `sample.txt`
with three words. Reopen the VAT conversation in Ask mode, send
`Count the words in sample.txt with wc` and have the fixture request
`wc -w sample.txt`. Verify the decision before pressing Ctrl+Y.

```text
== Approval needed | ask mode | no undo ======================= waiting 0:01 ==
Run wc -w sample.txt
  wc
  -w
  sample.txt
Standing: not pre-approved | Runs in: . (project root: project)
Asked because: ask mode asks before every action
[Ctrl+Y] Allow once | [Ctrl+G] Review access for this chat
[Ctrl+N] Deny | [Ctrl+R] Deny + why | [v] view | [Ctrl+C] / Esc stops the turn
```

After the seven-call fixture crosses the 160-token chat limit, send
`Review VAT again`. Check that no eighth call appears. Press Esc and
inspect the composer.

```text
note   - Chat token budget ---------------------------------- from chat -
       168 of 160 tokens used · Next message paused · Operator limit
       Your message has not been sent.
       Check the chat limit and any lower project or workspace limit.
note   [c] Check again | [b] Review budget | Esc back to draft
       ------------------------------------------------------------------
```

A smaller context produced a useful negative control. In a fresh
80×24 Home, configure a loopback fixture with 32,768 input context
tokens and a 4,096-token output ceiling. Send `Fix VAT #421`. Ask
an independent specialist to check the word count of `VAT changes
today`. The fixture answers once, requests `delegate_task`, then
answers the worker with `Three words.` The parent cannot use the
result on this route. Validation stopped delivery before any further
provider call. The transcript showed a model check in `/models`
and the risk of repeating work. After the bounded attempts it
directed the reader to `/activity`. Three requests used 84 fixture
tokens. A finished worker alone does not establish parent delivery.

## Diagnostics and chat titles

### Local support evidence

- **Q18 and Q19.** The [source register](diagnose-sources.md) pairs
  classified owners with controls. See [Step 8b](implementation-log.md#step-8b--local-incident-recording)
  for intake, revocation, storage, limits, closed report checks and the
  earlier documentation checkpoint. A report can contain several facts
  about one activity. It cannot reconstruct text, cost or an exact send
  from missing evidence.
- In the built CLI on `175a5270e`, open standalone chat at 100×30
  with an unsent draft. Start recording, observe a runtime warning,
  save, then move the destination away before the next save. The
  second event remained pending. Trying again and stopping left the
  original bytes intact. Restoring access allowed inspection with
  recording Off. The preview showed the warning with unknown delivery
  and incomplete coverage. Returning to the prompt yielded `unsent-XYz`.
  A simultaneous missing workflow in another project under the same
  home kept its original JSON, stderr and exit 2. It did not enter the
  selected report. No fixture canary appeared in it.
- On `eed055cb8` repeat the same save, move, Stop and report sequence.
  In another disposable 100×30 chat, make the config unreadable after
  starting Diagnostics. A submit stopped before dispatch. Check again,
  return to the unchanged draft, repair the file and Stop. One log
  contained exactly one `budget_unverified` row with no fixture text.
- At `063ceab8a` use two built CLI processes and a single temporary
  home. In the first chat at 80×24, keep an unsent draft and one
  pending warning. In the second at 100×30, confirm a change from
  30 to 60 minutes. The first chat stopped participating and showed
  one lost event both before and after Stop. The draft survived.
  The receipt wrapped the number and the word “lost” onto separate
  lines. On the Unit 11 build the shorter label kept the count and its meaning on one row in both views.
- A separate agent received only the two synthetic support files (313
  and 273 bytes). It distinguished a Node warning with uncertain
  completion from an early invocation refusal. That is an independent
  interpretation of those files. A participant study and installed
  checks remain open.

On `8803e9917` repeat the Q18–19 sequence above in a disposable
operator home. Keep the unsent draft on screen, emit one synthetic
Node warning, choose **Save now**, then move the private diagnostics
directory aside and emit a second warning. The 100×30 standalone
screen showed the following excerpt with one open event. The
previous save receipt disappeared. The leading popup margin is
omitted.

```text
- /settings diagnostics -------------------------------------- from chat -
Private storage could not be opened. Check access. 1 pending.
  Stop and save  Paused
> Retry write  1 pending
  Log folder  …/diagnostics
  Write every  10 seconds
  Stop after  30 minutes
  Keep logs  7 days
  Review logs  Logs and reports

Write pending diagnostics from this CLI only. Never repeat the failed
operation.
! Before sharing logs with technical support, check them for personal
  information and secrets.
Up/Down select | Enter retry (wait) | [r] refresh | Esc close
--------------------------------------------------------------------------
```

Retry, stop and restore the directory. The saved log retained its
original bytes. The support copy contained only the selected
`runtime_warning`, with unconfirmed end and unknown delivery. It
excluded the second project's missing-file event and both test
strings. The edited draft still read `unsent-XYz`. The synthetic
provider received no requests.

### Identity, naming and spend

- **Q30 and Q31.** The [title controls](verification.md#title-review-controls)
  have local results in [Step 6](implementation-log.md#step-6--saved-chats-and-titles).
  In a separate terminal run, export the original chat, add twelve
  distractors and restart. Return from row 13 to row 6, filter by
  `VAT`, use Ctrl+X, Rename, append `İstanbul`, Tab and Save.
  Restart and reopen the same chat. A second export refused to replace
  the file (exit 2). With explicit replacement, the path stayed the
  same and only `updatedAt` differed. The stable seed controls identity.
  A pending name request also prevented premature removal. After
  settlement, disabling naming, removal and restore worked.
- **Q32 and Q33.** On `175a5270e` repeat in Home at 80×24 and
  standalone at 100×30, each in alternate and inline display. With
  recording active and automatic titles approved, hold the model
  response, rename `Fix VAT #421` to `KDV`, keep the operator name
  and release the old request. All four preserved `draft-Xz` and the
  user-owned second revision. Two requests left, one for the chat
  and one for the title. The 28 known foreground tokens stayed
  distinct from the unresolved title usage. Each closed log had one
  `usage_unknown` without the source, draft or replacement name.
- In separate cost controls a cap of 28 blocked automatic and
  confirmed suggestions after one foreground turn. At 57 the total
  reached 56 then 84. The next suggestion made no request. The
  0062 and 0063 readers agreed on `chat-list --json` on copies.
  This qualifies that read path only. A local bilingual sample of
  sixteen outputs retained the requested reference in fifteen.
  One omitted `refreshToken`. The [title policy](chat-titles.md)
  still governs eligibility, approval and model quality.

## Live choices, adaptive work and continuity

[Step 7a](implementation-log.md#step-7a--acceptance-on-2026-12-19)
covers the shared host and retention controls. [Step 7b](implementation-log.md#step-7b--adaptive-orchestration-in-the-interactive-chat)
records the integrations, corrections and activation. The
[post-activation check](implementation-log.md#step-7b--check-after-activation)
also corrected how previews request a required final model.

| Scenario | Local outcome | Examples |
|---|---|---|
| Q20 | An inherited assignment, an explicit recipient, effort and an alternate catalog route were exercised. The wrong scout or synthesis choice stopped dispatch. An offer alone cannot prove what was sent. | [Discovery](../../../../apps/cli/src/delegation/worker-choices.test.ts), [catalog](../../../../apps/cli/src/delegation/catalog-worker.test.ts) and [wire](../../../../apps/cli/src/chat/adaptive-wire.test.ts). |
| Q21 | With controlled evidence each chat host exercised zero, two, four and seven branches. Packaged Savant and Grok choices went through controlled transports. The final request had no tools. | [Integration](../../../../apps/cli/src/chat/adaptive-project.test.ts) and [intent](../../../../apps/cli/src/chat/adaptive-intent.test.ts). Model reliability is a separate result below. |
| Q22 | Tests cover live pause, questions, changing consent, cancellation and withdrawal with work in flight. Compare runtime settlement before continuing. | [Control](dynamic-workflows.md#3i3--keep-the-root-present-while-work-runs), [host](../../../../apps/cli/src/delegation/host.test.ts) and Step 7b. |
| Q23 | In the four-branch fixture one unusable result received a selective repair. Completed siblings were retained. Wrong inputs and stale evidence have their own controls. | [Evidence](../../../../apps/cli/src/chat/adaptive-evidence.test.ts), [repair](dynamic-workflows.md#failure-policy-and-selective-repair). |
| Q24 | The controlled join distinguishes missing receipts, authorization, unpriced usage and final delivery. See the separate seven-call accounting exercise above. | [Wire checks](../../../../apps/cli/src/chat/adaptive-wire.test.ts) and [usage](usage-and-budgets.md). No remote billing comparison. |
| Q25 | A live retained result can be reviewed for reuse. The host checks its origin, recipient and evidence before dispatch. The activation record describes withdrawing the entry point after settling work. | [Handoff](recovery.md#workflow-handoff) and [activation](implementation-log.md#step-7b--activation-in-interactive-chat). Replaying an effect is outside rollback. |
| Q26 | An eligible idle child can take another assignment. The host distinguishes a delivered answer, an addressable worker and a historical record. | [Continuity](agent-continuity.md#reference-journey) and [host](../../../../apps/cli/src/delegation/host.test.ts). |
| Q27 | One completed reviewer received an additional assignment. Reuse after a join checks permission, freshness and recipient again. | [Inside and after a workflow](agent-continuity.md#inside-and-after-a-workflow), [chat](../../../../apps/cli/src/chat/adaptive-project.test.ts). |
| Q28 | Duplicate actions, withdrawn permissions, independent review and changed assignments are covered at the host and selection boundaries. | [Safe boundary](agent-continuity.md#continue-at-a-safe-boundary), [selection](worker-choice.md). |
| Q29 | The retention tests charge byte overhead, release pins, exercise three fill/reactivate/release cycles and reject oversized entries. Changed source evidence is rechecked separately. | [Retention](../../../../apps/cli/src/delegation/agent-retention.test.ts) and [evidence](../../../../apps/cli/src/chat/adaptive-evidence.test.ts). |

**Negative results.** The [local planning trials](implementation-log.md#local-planning-trials)
record the driver corrections and discarded runs. With the corrected
driver at `73262c4d3` Devstral had no valid start across six actionable
or mixed requests. In a further four Qwen paraphrases all four first
plans were valid and three joined. The model called capacities of 21
and 12 consistent. A valid plan does not imply an accurate answer.
Do not infer consistent autonomous performance, live service quality
or full cross-provider coverage from the controlled tests.

## Source dispositions

The [finding inventory](findings.md#input-inventory) retains each
original key. The following groups inherit those keys and their
owner. “Verified” applies to the stated local observation. Physical
and participant evidence remains subject to the holds below.

| Inventory and owner | Disposition | Evidence |
|---|---|---|
| C01, C03–04, C09–10, S P1-9/13, P2-10, P3-4/5 · CLI decisions | Verified key visibility, editor and review behaviour for the tested sizes and cards. | Q03 and [Steps 1](implementation-log.md#step-1--review-and-correction) and [2b](implementation-log.md#step-2b--answering-a-gate-and-reviewing-consent). |
| C02 · CLI input | Verified retention and interruption cases. | Q02, [Step 2a](implementation-log.md#step-2a--unsent-work). |
| C05–08, C17–19, F1–18, S P0-1–4, P1-3–6, P2-1/2/8/9, P3-1–3/6/7 · CLI renderer | Verified 84/96/132-cell limits, the 82–87 transition and contrast of at least 4.5 to 1 against the sample backgrounds. Two inline mounts emitted zero bytes and frames during the observed ten idle seconds. OSC 52 verifies a local write only. | [Step 3](implementation-log.md#step-3--terminal-transcript-and-budgets), [colours](../../../../apps/cli/src/render/tui/display-colours.test.ts), [grid](../../../../apps/cli/src/render/tui/chat-grid-chrome.test.tsx), [emphasis](../../../../apps/cli/src/render/tui/emphasis-guard.test.ts) and [groups](../../../../apps/cli/src/render/tui/tool-groups.test.tsx). |
| C11–15, S P0-5/6, P1-1/2/7/8/10–12, P2-3–7 · CLI entry and management | Verified sample, availability and return controls in their fixtures. The Settings inventory includes Web and Diagnostics. CLI translation remains with 2.6.L. | Q01, Q07–09 and Q14, [management](management.md). |
| C16 · scripting | Verified human and machine comparisons for the listed commands. | Q10. |
| C20 · verification | The registry has 40 commands and 89 placements. At the original checkpoint the inventory matched all 218 mounted states. Each of the 65 popup placements also has a declared module path and a mounted fixture on the corresponding host. | [Matrix](../../../../apps/cli/src/render/tui/surface-matrix/surface-matrix-completeness.test.ts) and [limits](#qualification-and-rollback). |
| E 0–3.3, 3.5–7 · delegation | Verified restricted, rechecked and changed synthetic claims in three trials each. The reported 30/15 and 40/20 token pairs measure those fixtures. | [Delivery](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts). No general accuracy conclusion. |
| E 3.4/8, W 0–4, 6, 8.1–2, 8.4–7 · grants | Corrected the root glob versus recursive scope and compared six manifest packages and the UI placeholder. | [Step 4](implementation-log.md#step-4--delegated-work-recovery-and-workflow-outcomes), [delegation](delegation.md). |
| W 5, 9–11 · worker results | Verified scoped startup and delivery outcomes. | Q04 and Q06. |
| W 7, 8.3 · workflow discovery | Verified the interactive root gate, explicit selection, withdrawal and a resumed built-in agent. The broader historical counts are unverified. | [Session](../../../../apps/cli/src/chat/session-host.test.ts) and [workflow launch](../../../../apps/cli/src/commands/chat-workflow-launch.test.ts). |

The [operator observations](findings.md#operator-decisions-and-residual-work)
map to Q04 and Q12 for repeated starts and nesting, Q05–06 for
reports, Q07–08 for Web and MCP, and Step 3 for colour. The
[phase rows](../phase-2.6-conversational-authoring.md) MVP-A31–A43
link to their corresponding groups.

### Outgoing tool offers

Run these offline checks from a built workspace.

```sh
pnpm --dir apps/cli exec vitest run src/chat/session-host.test.ts src/chat/session-host-restore.test.ts src/commands/chat-workflow-launch.test.ts src/chat/workflow-sharing.test.ts
```

- [Session host](../../../../apps/cli/src/chat/session-host.test.ts)
  verifies the interactive root and delegation conditions. The [V10
  resume case](../../../../apps/cli/src/chat/session-host-restore.test.ts) keeps the saved grant unchanged and checks the two
  outgoing requests before and after selecting a workflow.
- [Workflow launch](../../../../apps/cli/src/commands/chat-workflow-launch.test.ts)
  checks that a request includes `list_workflows` only while names
  are shared. In that case the first request offers the tool without
  the selected name. After the tool returns, the next request includes
  the shared name and excludes the private title and file path.
- [Sharing](../../../../apps/cli/src/chat/workflow-sharing.test.ts)
  checks selection, revalidation and unknown names.

A reviewer explored a broader set of contexts at `0a773191e`. The
variations and exact counts were not retained as executable fixtures.
Those totals cannot be independently reproduced and carry no acceptance
weight. The cases above support only the stated conclusions.

## Node setup for isolated tests

The [guided Node setup record](implementation-log.md#guided-node-setup)
covers the two independent reviews, local terminal checks, opt-in Mac
runs and the refusal to copy unsupported metadata. The
[follow-up verification](implementation-log.md#node-setup-across-compatible-macs)
distinguishes actual arm64 execution from Intel archive checks and
cross-compilation. The [release record](node-test-setup.md#release-record)
describes eligibility, offline use and withdrawal without calendar renewal.

## Qualification and rollback

- **CI and static analysis.** The [run for `a367c3070`](https://github.com/HodeTech/Relavium/actions/runs/50530074265)
  had 37 passing checks, four failures and three skipped checks.
  [Workspace tests](https://github.com/HodeTech/Relavium/actions/runs/50530074265/job/155915827230),
  [W8](https://github.com/HodeTech/Relavium/actions/runs/50530074265/job/155915827322),
  the [required aggregate](https://github.com/HodeTech/Relavium/actions/runs/50530074265/job/155928006108)
  and [SonarCloud](https://sonarcloud.io/dashboard?id=HodeTech_Relavium&pullRequest=110)
  failed. The [PR correction record](pr-110-corrections.md) separates
  local retests from remote checks. The [native follow-up](implementation-log.md#native-profile-follow-up)
  records the failed Unix inventory check on `9870766da` and its
  fix at `5dafce7d3`. The [run on `9a3d7796b`](https://github.com/HodeTech/Relavium/actions/runs/50548325641)
  passed native production, packaging, map controls and installed consumers.
  The [macOS diagnostic probe](https://github.com/HodeTech/Relavium/actions/runs/50548325641/job/155972347727)
  failed. SonarCloud reported three bugs. See the [follow-up](implementation-log.md#compiled-recording-and-title-follow-up)
  and [current revision checks](https://github.com/HodeTech/Relavium/pull/110/checks).
  On [`eb649b099`](https://github.com/HodeTech/Relavium/actions/runs/50549800498)
  the [expanded macOS probe](https://github.com/HodeTech/Relavium/actions/runs/50549800498/job/155977279128)
  and W8 passed. The workspace job reached its 55-minute limit during
  formatting after the tests passed. The required aggregate failed.
  See the [deadline correction and local checks](implementation-log.md#workspace-deadline-after-the-full-test-suite).
  On that revision SonarCloud cleared the TypeScript findings and
  flagged the unconditional SQL update. After the [pre-release backfill correction](implementation-log.md#activity-backfill-and-sonarcloud)
  at `0fb9aac46`, SonarCloud passed on `09241d059`. The
  [published checks](pr-110-follow-up.md#published-checks) on that head
  still failed in the Home Auto test and the required aggregate.
  Local regression tests do not establish a green merge revision.

- **Terminal and usability.** The initial 218 states included
  98 Home, 60 hosted chat, 59 standalone chat and one live RunApp.
  At `11bdf42d7` the [inventory](../../../../apps/cli/src/render/tui/surface-matrix/product-surfaces.ts)
  contains 222 states across the same four hosts (98, 62, 61 and 1).
  It includes automatic first-run setup. The
  [registry test](../../../../apps/cli/src/commands/repl-registry.test.ts)
  checks declared module paths for 20, 23 and 22 placements.
  A synthetic native prompt remains a static header regression only.
  At 80×24, crowded command cards keep both the protected-path warning
  and the denial editor in their tested 12-row allocation. Structured
  questions accept the bounded [conjuncts](../../../decisions/0253-admit-bounded-conjuncts-in-structured-questions.md)
  without losing the selected answer. See the [nine dispositions](../../deferred-tasks-history.md#mvp-12-interactive-checks).
  The [participant protocol](verification.md#participant-protocol),
  physical terminals, screen readers, real clipboard behaviour and
  platform-specific checks still require separate observations.
- **Models and services.** See the negative planning trials above,
  the [Web checks](../mvp-7/qualification.md) and the
  [provider record](../mvp-9/implementation-log.md). A model's
  announced action is insufficient evidence of dispatch or success.
  Do not activate an unqualified ordered search route.
- **Rollback.** Keep existing text and decision paths available.
  Stop new adaptive work and settle active effects before withdrawing
  the entry point. Do not restore authority from retained history.
  Turn off title generation and local recording explicitly. Keep
  receipts, withdrawals, previous exports, private reports and operator
  data. Use the earlier reader only for the verified compatibility
  scope. Fix forward if an earlier version would lose a decision or
  repeat an effect. Cross-platform rollback remains unqualified.
- **Distribution.** The local development build contains the current
  macOS arm64 native component. Package and map controls require the
  verified eight-target release inventory. See the
  [native asset procedure](../../../../tools/native-fs/README.md).
  The installed-candidate check, release guard, website deployment
  and publication remain separate. No promotion follows from these
  results.
