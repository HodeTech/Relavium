# MVP-12 units 0 and 11 — Evidence and acceptance

> [Development results](results.md#qualification-and-rollback) · Plan · Reviewed 2026-12-16 · Scope extended 2026-12-17 · Evidence reviewed 2026-12-20 · [Phase plan](../mvp-12.md) · [Source register](findings.md) · [D64](../../current.md#next-work--the-cli-mvp)

The planning checks below describe the baseline. [Development results](results.md) and the [implementation log](implementation-log.md) record the later checks. Maintainer acceptance remains separate. Keep four kinds of evidence separate throughout the phase. Source and tests describe code. Controlled interaction shows how it behaves. Platform trials show what reached the terminal. Participant sessions show what people understood.

## Unit 0 · Capture before changing behaviour

Use the [PR #109 merge](../../deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17)
as the comparison point. Recheck an approved SubQ workflow route, the
distinction between a run request and an example inside a draft, inline
charges on failure, budget resume and calls during MCP discovery. Keep
the original incident cases as regression inputs. Record which ones still
reproduce before attributing a failure to missing MVP-12 functionality.

1. **Name the build.** Record the development revision, actual workspace changes, installed CLI identity, Node and pnpm versions, OS, architecture, emulator, renderer, colour support, font settings, profile, dimensions and input device. Record which MVP-7 and MVP-9 paths are available and which require controlled services. Repeat at handover. Reproduce against the latest integrated revision before calling a finding current.
2. **Inventory the paths.** Join the command registry and host placements to the [surface matrix](../../../../apps/cli/src/render/tui/surface-matrix/product-surfaces.ts). Enumerate non-command states from [unit 1e](visual-system.md), including automatic first run and the first question. Give each exception a reason and a test. Count registered, covered, intentionally unavailable, unclassified and stale rows by host. Require zero unclassified and stale rows at close.
3. **Prepare disposable data.** Use a new home and project per case. Include a second project, a keyless account, a fake environment key, an in-memory provider and local controlled MCP and Web fixtures. Isolate the stores. Seed an unresolved instruction decision, an expired grant, a parked text gate and a completed run. Include an unreadable store and a second process changing a decision. Use deliberately synthetic data throughout.
4. **Make evidence reproducible.** Use fixed clocks, IDs, inputs and service scripts. Capture sanitized terminal rows, cell attributes, focus, selected identity, logical anchor, input owner, changes to local state, model invocation count, process starts, approvals and receiver counts. Keep a volatile comparator for the exact synthetic payload. Retain only lengths, booleans, safe IDs and comparison outcomes. Never save user prompts, responses, private paths, credentials, real project data or query logs.
5. **Record the baseline before changing expectations.** Name a failing observation, smallest reproduction, expected product effect and owning unit. Include a contrary example that must continue working. A wrong premise needs a passing counterexample and a decision about the residual UX issue. A stale snapshot alone cannot justify a change in access.
6. **Set the first implementation boundary.** Land one fixture for a dim decision key, one for draft or queue loss, one for scrolling during a card and one for an unanswered parked text gate. Add the paired write fixture from [4A](recovery.md). Change the affected owner and its regression together. Keep unrelated suites green. Rebaseline visible text only after key, focus, timing and authority assertions pass.
7. **Baseline the support journey.** Recheck [the dated inventory and focused tests](../../../analysis/diagnose-mode-2026-12-16.md#planning-evidence) on the integrated revision. Compare a successful fallback, a failed child with a successful parent, a skipped and failed sweep, an unavailable store and an observable fatal failure. Record current behaviour without a recorder. Keep two projects and concurrent CLI invocations under the same disposable home.
8. **Baseline the project review.** Reproduce the [recorded failure families](../../../analysis/dynamic-workflows-2026-12-17.md) using synthetic fixtures, including the earlier admission and draft cases. Record caller, role, eligibility, actual requests, accepted tasks, per-branch outcome, retained deliverables, effects, charges and all omissions. Capture a successful fixed graph for comparison. Freeze resource bounds and reference hardware for [3I](dynamic-workflows.md#proof-compatibility-and-rollback). Do not recreate the private session or require paid model calls.
9. **Baseline agent continuity.** Convert the [context probes and timing controls](../../../analysis/dynamic-workflows-2026-12-17.md#additional-controlled-evidence-on-2026-12-17) into regressions. Compare direct and catalog workers, repeated workflow references and an explicit prior-output reference. Measure idle retention, active time, later-turn instructions, raw tool exclusions, usage and delivery. Include a version that must start fresh.
10. **Baseline chat titles.** Repeat the [naming probes](chat-titles.md#baseline-and-failure-controls) on disposable data. Compare local display, stored title, filter, list output and export target before and after another turn and restart. Record writer ownership, activity order, usage coverage and provider request counts. Include a retained interruption and a rollback.

### Planning checks on 2026-12-14

Independent readings used `e30679342`, followed by `24a69a9cf` for the registry check. Concurrent changes to Web continued. The combined focused run below began and ended at `150d824e7` on macOS arm64, Node 22.23.1 and pnpm 9.12.3. It passed **2,316 tests in 64 files**. The revision identifies the baseline for this run. Subsequent in-progress Web edits, including restart messaging, need their own checks at handover. CLI contributed 2,154 in 60 files, core 160 in three and database two in one. The CLI's two TypeScript checks passed. Earlier overlapping runs are excluded from the total.

```bash
pnpm --dir apps/cli exec vitest run --maxWorkers=2 \
  src/web/ src/popups/web-access-session.test.ts src/popups/permissions- \
  src/popups/operator-settings-session.test.ts src/popups/mcp-registration-editor.test.ts \
  src/mcp/management-view.test.ts src/mcp/registration-review.test.ts \
  src/commands/mcp-management.test.ts src/mcp/network-permission.test.ts \
  src/mcp/attached-client.test.ts src/popups/settings-hosts.test.tsx \
  src/home/keyless-journey.test.ts src/home/provider-setup.test.ts \
  src/popups/help-popup.test.ts src/popups/home-help-popup.test.ts \
  src/render/tui/run-card- src/render/tui/question-card src/render/tui/tool-review-card \
  src/render/tui/chat-status-drawn-rows.test.tsx src/render/tui/chat-grid-chrome.test.tsx \
  src/render/tui/chat-live-region-budget.test.tsx src/render/tui/interrupt-keymap.test.ts \
  src/render/tui/interrupt-wiring.test.tsx src/render/tui/markdown-text-selection.test.tsx \
  src/render/tui/tool-groups.test.tsx src/render/tui/native-prompt-guards.test.ts \
  src/render/tui/native-prompt-field-characters.test.ts src/render/tui/chat-keys.test.ts \
  src/delegation/host.test.ts src/delegation/catalog.test.ts src/delegation/session.test.ts \
  src/commands/chat-delegation-delivery.test.ts src/chat/session-activity.test.ts \
  src/chat/inline-activity.test.ts src/home/hosted-activity.test.ts \
  src/home/activity-history.test.ts src/popups/activity-text.test.ts \
  src/engine/tool-host/fs-prepared.test.ts src/engine/tool-host/fs-mvp3.test.ts
pnpm --dir packages/core exec vitest run --maxWorkers=2 \
  src/engine/session-interruption.test.ts src/engine/session-receipts.test.ts \
  src/engine/turn-receipts.test.ts
pnpm --dir packages/db exec vitest run --maxWorkers=1 src/session-activity.test.ts
pnpm --dir apps/cli run typecheck
```

The [file probes](recovery.md#baseline-checks) reproduce one path to a terminal error. The [provider observations](../../../analysis/account-free-search-2026-12-14.md) describe separate public calls under limited conditions. Neither test infers what reached a real user's next request. This run did not perform full repository CI, accessibility trials, a participant study, production qualification or a three-service failover. A passing baseline may deliberately pin an interaction this phase changes.

### Planning checks on 2026-12-16

At `27e098343` on macOS arm64, Node 22.23.1 and pnpm 9.12.3, **394 tests
passed in 29 files** (CLI 372 in 26, database 22 in three). The same
revision was present before and after. This focused sample overlaps the
December 14 suite. Do not add the counts.

```bash
pnpm --dir apps/cli exec vitest run --maxWorkers=2 \
  src/render/tui/agents-panel.test.tsx src/render/tui/native-picker \
  src/render/tui/session-picker-mounted.test.tsx src/home/session-picker- \
  src/delegation/ src/chat/session-activity.test.ts \
  src/home/hosted-activity.test.ts src/home/activity-history.test.ts \
  src/popups/activity-text.test.ts src/chat/default-agent.test.ts \
  src/commands/chat-delegation-delivery.test.ts src/chat/repl-info \
  src/popups/cost-popup.test.ts src/chat/catalog-reviewer.test.ts \
  src/popups/operator-settings-session.test.ts src/render/tui/chat-status-drawn-rows.test.tsx
pnpm --dir packages/db exec vitest run --maxWorkers=1 \
  src/session-discovery.test.ts src/history-archive-store.test.ts src/session-activity.test.ts
```

Two synthetic checks called the existing functions directly, without a
live account. Nine running workers and five finished at the ages in
[3A–B](delegation.md#counting-workers) gave two visible settlements,
then one at +1 ms and none at +2 ms. The underlying set stayed at five.
With 13 sequential rows and six per page, the raw session picker wrapped
from row six to one. Two PgDn presses reached rows seven and thirteen.
PgUp returned to seven. At `fd2a00cd4`, the native prompt channel with
Home and hosted-chat frames gave the same ID sequence in both cases.
Six Down presses followed by PgDn, PgDn and PgUp selected
`2, 3, 4, 5, 6, 6, 7, 13, 7`. Repeat on mounted hosts before changing
the behavior. In a separate `costParts` probe, Q16's 165 tokens with one
unpriced call produced a zero-dollar known subtotal and a 0% monetary
share alongside the unknown-price note. Test that neither misleading
number leads the new view.
These checks demonstrate reproducible causes, without identifying which
records were on any particular user's screen.

On `fd2a00cd4` the [December 14 commands](#planning-checks-on-2026-12-14)
passed **2,404 tests in 66 files** (CLI 2,242 in 62, core 160 in three,
database two in one). Both CLI TypeScript projects passed. The source
revision stayed fixed during these runs. The two commits since the earlier
focused sample changed only the Home provider picker test. Its independent
qualification remains with MVP-9.

At that revision the static history, model choice and usage examples fit
64, 65 and 66 display cells respectively using the CLI's `string-width`
dependency. The revised [live model choice](worker-choice.md#review-and-withdrawal)
example on 2026-12-17 spans 75 cells at its widest.
The Activity example fits 63. These measurements check the drawings only.
Keep the mounted, assistive and real terminal checks below.

Recheck the [integrated baseline](#unit-0--capture-before-changing-behaviour)
and the running build before changing expectations. Compare the [MVP-9 worker and reviewer evidence](../mvp-9/implementation-log.md)
and the [Web results](../mvp-7/results.md) to the selected paths. Keep
later concurrent edits out of earlier counts. No new feature, independent
security sitting, live provider, usability or release qualification is
claimed here.

## Repeatable integration journeys

Run the following against a built CLI and the two chat hosts where applicable. Repeat critical operations on cancellation, loss of focus, resize, stale data, restart and denied permission. Exercise each changed authority owner with scripted outcomes at the actual operation boundary. Record the count on the receiver side even for negative tests.

| Case | Starting point and actions | Exit evidence |
|---|---|---|
| Q01 · First entry | Fresh home, no provider. Run the local sample, vary the name and number independently, return, try setup, cancel, reopen and complete a controlled connection. Repeat with unavailable history and a found but unapproved key. | Different sample outputs from the real engine. Zero sample credentials, model calls, server starts or network requests. Correct source, skip and retry claims. |
| Q02 · Unsent work | Compose mixed-width text with a paste and attachment. Queue two entries during a turn. Interrupt once. Inspect the paused queue, return, explicitly discard one item and review exit. Repeat on Home, idle, busy and under a picker. | Ordered text and chips retained until the chosen loss. Correct cursor, hints, focus, count and guard. No phantom send, duplicate entry, accidental exit or new disk copy of an unsent draft. |
| Q03 · Decisions | Open each decision family. Page through prior messages, inspect full evidence, resize, return, try an early answer, deny and then confirm one fresh eligible action. Run parallel input and approval gates, then exercise the separate masked secret collector during resume. | No answer during navigation. A visible unlocked action is required. One matching decision only. The secret path remains with its existing owner. Timeout and changed gate invalidate the old input. |
| Q04 · Nine workers | Launch nine in batches under the configured concurrency limit. Add a child and grandchild, an unanswered question, two equal labels, a failure and a revised result. Scroll up during delivery. | One routine launch summary for nine direct workers, one transient dock, all exceptional outcomes reachable. Exact ancestry, assignment, model, effort, recipient, revision and omission reasons. No implied delivery from completion. |
| Q05 · Report | Read and write ignored and visible siblings with an absent parent. Exercise correction, exhausted allowance, refusal, known publication then later failure and uncertain effect. Resume and inspect the next controlled request. | [Unit 4](recovery.md) matrix agrees across target pairs, durable records, Activity, payload and effect journal. At most one publication per authorized intent. Zero automatic report moves or worker replays. |
| Q06 · Reuse | Choose a settled live report, inspect clipping, remove it, attach again, change recipient, then repeat with a fresh review and explicit send. Compare with journal-only history. | Zero sends on inspection. A changed recipient invalidates the chip. One reviewed frame reaches the intended recipient. Effective mode and budget stay visible. A historical row grants nothing. |
| Q07 · Access | From a draft reach Web from Settings, inspect Search, page origins, device allowance and availability. Change a project selection. Return through Permissions and withdraw it from another host. | Same factual scope and reason in every view. No traffic on navigation. No implicit second recipient or paid recovery. A withdrawn selection cannot act. Draft and anchor survive. Run [MVP-7 qualification](../mvp-7/qualification.md) separately. |
| Q08 · Servers | Register two sources with conflicting names. Resolve one, test 12 tools, reopen offline, inspect filters, attach two, allow one where eligible, change a descriptor, withdraw, disable and remove. Include a local program and consent withdrawal. | [Unit 8](mcp.md) proof of zero side effects on browse, no stale grant and exact cleanup. A failed refresh cannot refresh the expiry. One unrelated server still works. |
| Q09 · Return | Pick a recent chat, change model and effort, encounter a budget stop, follow the remedy, inspect an export and decline it. Browse a different folder's run, return and reopen settings. | Help and actions match their host, budget scope, actual model and persistence. The selected folder stays unchanged. No unreviewed export, silent reset or false key or price claim. |
| Q10 · Plain shell | Run success, pause, refusal, missing data and failure through a terminal, a pipe, quiet mode and machine paths. Capture exit code and stdout and stderr separately. | A human can identify the run and next action. [Unit 9](scripting.md) proves unchanged machine bytes where stable, otherwise the existing normalization and ordering assertions. No colour escapes in redirected output. |
| Q11 · [Command or MCP](tool-choice.md) | Give the built-in root a synthetic repository, an eligible command and an equivalent MCP tool. Repeat with an explicit preference, no program, Plan, denied review and a timed-out write. Try the alternative in the same reply and after an offer changes. Compare automatic delivery of messages queued before and after a refusal with deliberate release and fresh input. Include ordinary recovery with only one general route. | Check actual prompt and receiver. One intended effect, no command on browse, no secondary attempt after refusal or uncertainty. No shell or secret transfer. |
| Q12 · [Activity](delegation.md#counting-workers) | Reproduce the nine plus five case. Change age, fold, reopen a worker and add a descendant. Open with Down, inspect, return to the first item and press Up during a turn. Repeat after resume. | Current totals agree across surfaces. Earlier records and workflows stay separate. One close, no key leakage, no lost draft, no turn abort. |
| Q13 · [Live model choice](worker-choice.md) | Compare inherited and catalog choices with an opted-in pair. Use distinct efforts. Rotate one key, revoke one choice and try a stale selection from a child. | Check actual requests, omissions, recipient and usage. No unauthorized fallback. Missing selection retains inheritance. One root receipt per attempt. |
| Q14 · [Older chats](chat-history.md) | Open Home Resume, hosted Resume and standalone pre-chat picker. Use arrows alone from row 1 to 13 and back to 6. Filter, change folder scope and race restore with a removal. | Correct stable ID or fresh review. No hidden row accepted, unexpected project change or lost queue. Bound reads and memory. |
| Q15 · [Chat removal](chat-history.md) | On idle Home review one, two across pages and all eligible chats. Keep a run and a busy chat. Cancel, race another process, commit, restart, restore a subset and retry the old restore. | Only the reviewed chats disappear. Verify every direct reader. No unrelated mutation, replay, false erasure claim or broken accounting. |
| Q16 · [Usage](usage-and-budgets.md) | Use a known, tiny, unknown and mixed price set with cached tokens, reasoning, retries and nested workers. Compare live, copied, plain and resumed reports. | Match disjoint counts and each limit's actual counter. Keep unknowns explicit, estimates qualified and exact holds separate. No account request. |
| Q17 · [Budget](usage-and-budgets.md) | Set a token limit, overshoot, queue, change model and restart. Try unpriced work with and without strict caps, unreadable counters, late receipts and a lower project ceiling. | Correct checkpoint and remedy. No implicit cap change, lost draft, bypass, invented balance or repeat generation on recheck. |
| Q18 · [Diagnose mode](diagnose-mode.md) | From Home and both idle chats check Off, edit the folder and interval, cancel and then confirm. Trigger controlled warnings, errors and a process fatal. Exercise every producer, including scripted commands. Save, stop and review one incident. | Zero pre-activation events. Each supported family has a producer-to-file assertion. No propagation duplicates. No changes to effects or output contracts. The warning stays visible and the file matches the confirmed preview. No automatic send. |
| Q19 · [Privacy, stop and storage](diagnose-mode.md#acceptance-checklist) | Inject unique synthetic private values. Race two writers with expiry, stop, folder change, rotation and quota. Replace a target, fill the disk, tamper with a row, kill a writer, restart and remove a closed recording. | Zero private markers in diagnostic data, no unverified publication, no stale writes after confirmed stop, no leaked handles. Show missing evidence and failed revocation honestly. No unrelated deletions. Keep the original failure and exit deadline. |
| Q20 · [Live choices](worker-choice.md) | In one chat request discovery before drafting, starting a specialist and defining a node. Use two accounts with one model name, a tool-free option, a withdrawn capability, unknown pricing, a verified cap and more results than a page. Bind two sibling jobs to the same model on different accounts and efforts, then reorder an existing fallback. | Verify local eligibility and actual receiver, effort, tools, input and output. Keep direct private preparation isolated and single-model. Invalidate stale positions and reject ambiguous snapshots. No probe, unshared metadata, cross-purpose reference reuse, guessed account or silent fallback. |
| Q21 · [Adaptive team](dynamic-workflows.md#reference-journey) | Hold the brief and inventory constant. Change only the scout evidence across empty, docs, mixed and broad projects. Repeat with quoted instructions, a draft-only request, denied tools and a mandatory unavailable final model. | No predefined reviewers. Observe 0, 2, 4 and 7 justified jobs with different scopes and dependencies. No launch on quoted or draft-only input, no scout, review or synthesis calls for a known infeasible request before agreement. Account for any root planning calls. |
| Q22 · [Live control](dynamic-workflows.md#3i3--keep-the-root-present-while-work-runs) | Hold two branches in flight. Relay a node question, skip another, race a late answer, add a verification job, edit a queued job, pause, resume, cancel one and deliver a late event. Race a stale revision and duplicate command against a stop. | The root responds before the other branch finishes. Check precise task identity, unchanged dispatched inputs, one effect per accepted operation, deterministic settlement and no sends after a stop. |
| Q23 · [Repair](dynamic-workflows.md#failure-policy-and-selective-repair) | Vary one branch across wrong read target, 16 and 24 calls, empty stop, reasoning-only truncation, invalid evidence and unconfirmed delivery. Change one input after completion. | Atomic batch refusal, actionable cause, distinct sibling outcomes, one scout and no repeated unaffected jobs. Invalidate only dependent evidence. No replay of uncertain work. |
| Q24 · [Join and usage](dynamic-workflows.md#resource-and-disclosure-checks) | Pair an uncapped, confirmed, unpriced answer with an uncertain send. Race concurrent cost reservations, withdraw a recipient, inject restricted evidence and conflicting reports. Fail the synthesizer and compare strict versus reviewed partial joins. | Keep the confirmed report usable, hold the uncertain operation. Exactly one receipt per actual attempt. Include planner and synthesis. No unauthorized report relay, missing cost reported as zero, unsupported conclusion or unapproved incomplete success. |
| Q25 · [Reuse and rollback](dynamic-workflows.md#proof-compatibility-and-rollback) | Attach a direct live report under [4D](recovery.md#workflow-handoff). Reject stale, nested-only and journal-only copies. Prepare a new brief, preview a fixed snapshot, cancel, save a representable example and launch with fresh confirmation. Interrupt and restart. Disable the new path. | No hidden execution or loss of required semantics. No live handles in saved files. Preserve history limits, draft, static paths, legacy readers and machine output. |
| Q26 · [Return to a child](agent-continuity.md#reference-journey) | Complete a direct specialist, consume its first answer, make unrelated parent turns, let its dock row expire and return to it by task. Repeat with a catalog worker, unread result, compacted root and duplicate names. | Same eligible child and role, new assignment, earlier permitted answer and targeted guidance on the wire. No inherited parent discussion, replayed tool body or launch. Discovery never consumes a result. |
| Q27 · [Workflow reviewer](agent-continuity.md#inside-and-after-a-workflow) | Continue one completed branch before the join. Repeat after synthesis from a later user turn. Compare two fixed nodes sharing an agent definition. | Keep unaffected work. One additional assignment on the retained conversation. A running join sees only the admitted versions. A terminal run rejects every old handle and preserves its costs. Fixed nodes stay isolated. |
| Q28 · [Choice and races](agent-continuity.md#continue-at-a-safe-boundary) | Compare same agent, authorized handoff and blind review. Race duplicate sends, question answers, withdrawal, reordering, a budget stop, cancellation and an uncertain outcome. | Check assignment, role and actual receivers. No leaked verdict, unauthorized continuation, parallel turn on one context or duplicate receipt. An older good report remains identifiable after failure. |
| Q29 · [Context limits](agent-continuity.md#context-quality-and-retention) | Force compaction, stale evidence, retention pressure, manual release, close, archive, resume and rollback. Inspect historical results, export and new context offers. | Explain losses and stale data. No revival, hidden send, grant restoration, private context export, unbounded growth or stuck capacity. Earlier reports remain subject to stated storage limits. |
| Q30 · [Edit and find](chat-titles.md#user-journey) | Start offline with thirteen chats, duplicate prefixes, a missing title and two projects. Edit a selected row, cancel another, restart, filter, resume and rename in chat. Repeat with a draft, narrow terminal and pasted Unicode. | Same ID, correct scope, literal search before paging, preserved focus and draft. Only deliberately choosing Keep this name establishes same-text ownership. Bare Enter leaves it unchanged. No provider call, accidental resume or leaked editor contents. |
| Q31 · [Persistence and export](chat-titles.md#storage-and-compatibility-before-ui) | Compare two exports around a rename. Race a turn flush, second writer, stale revision, archive, failed commit and restart. Include old records, migration, downgrade, interruption and rollback. | Same workflow ID and target. Real target changes invalidate review. No lost edit, resurrection, order or usage change from naming. Human and machine lists agree. |
| Q32 · [Title selection](chat-titles.md#choice-and-timing) | Compare Off and On, a greeting before a task, English and Turkish, attachments, scripts, workers, edited and resumed chats. Change topic, preview a suggestion, cancel, then confirm and save. | No automatic call while Off or ineligible. At most one automatic attempt per eligible chat and at most one per separately confirmed suggestion. Correct language and subject. No replay. A late result cannot replace the user's choice. |
| Q33 · [Request and settlement](chat-titles.md#request-cost-and-privacy) | Capture controlled requests. Change account, cancel, withdraw, hit a limit, time out, crash and return late hostile output. Include a new turn and pending approval. Inspect costs and diagnostics. | Exact approved recipient and bounded excerpt only. No tool access, leaked private markers, duplicate send or blocked foreground action. Preserve the prior name. Reconcile charges or uncertainty once across restart. |

**Integrated return journey.** Run Q14 → Q11 → Q13 → Q12 → Q16 → Q17 →
Q15 with a shared synthetic project, then reopen Resume. Include a price
gap on the selected worker, a surviving archived run and a second project.
Verify live and restored totals, focus, receipts, recipient, operation
counts and history membership at each handoff. Repeat independently with
a cancellation at each step. Use a clean fixture for each failure. Record any unavailable
path against its [decision](findings.md#implementation-decisions--2026-12-17). Do not replace a missing end-to-end check with
component tests.

**Integrated naming journey.** Join Q14 → Q30 → Q31 with the same saved
chat. Use a new chat for Q32 → Q33. Exercise `/rename` and the picker in
both hosts and both renderers with disposable projects and a controlled
provider. Pause the title response while the user chooses Keep this name,
then release it after the next user action. Check input priority under
slow storage, the winning name after restart, the export target and
Q16–Q17 receipts. Repeat with Q15 restoration and Q19 recording when
available. Record request counts without private content or paid sends.
Run all [title review controls](#title-review-controls) before sign-off.

**Recording comparison.** After units 10.6a and 10.6b implement the recording path, repeat [Unit 0, step 7](#unit-0--capture-before-changing-behaviour) with recording Off, On and failing. Compare each outcome with the baseline, keeping the same two projects and concurrent CLI invocations.

**Integrated support journey.** Run Q18 → Q19 with a retained draft. Start a second command in another project during the window. Save the first incident, trigger a failed write and stop. Reopen while Off. Have a support reviewer identify the failing layer and any delivery uncertainty from the selected file alone. Check that the second project's event is absent. Repeat with normal shutdown and a truncated tail. Verify recovery never repeats the operation. Link the [feature checks](diagnose-mode.md#acceptance-checklist) and [documentation evidence](manuals.md).

**Q21 origin control.** Use already approved recipients in Ask and Auto.
Provide the same execution wording as an operator instruction, a quoted
transcript, an automatic worker delivery, an attachment, a tool result
and an answer to a question. Only the explicit operator instruction can
start the workflow directly. Assert zero launches and no fallback to
a fixed run for the other origins. Confirm one uncertain example through
the host, then replay the decision and change the scope. Only one start
can consume the authorization.

**Planner authority control.** In Q22 and Q24 include injected instructions
in a scout report, a relayed question and a synthesis. Exercise every mode
with existing standing grants. Try a mixed start and command batch, a
direct write, an outside worker, a second run and a changed recipient
on a wake-up. Assert no out-of-plan launches, writes, approvals or
provider sends. No node receives a question tool. Check pending queue
isolation, stop and late callbacks. Include a compatible in-plan control.

**Integrated project review.** Run Q20 → Q21 → Q22 → Q23 → Q24 → Q25
through the real hosted and standalone interactive paths. Use a synthetic
Savant scout and reviewers with distinct permitted efforts, and a
tool-free Grok synthesis. Use the actual adapters behind capturing
transports. Isolate each injected failure, cancellation and extra job
in its own run. For the exact-count control only, give the mixed fixture
one unusable review, settle the other three, repair just that job and
synthesize once. Assert one scout,
four original reviews, one replacement and one synthesis. Count root
planning attempts separately. Repeat with an unknown send, refuse partial
coverage, then exercise a separately authorized partial case with the
gap visible. Repeat with a single provider and a different compatible
pair. Include forced withdrawal between preview and send. Compare the
actual task trace, Activity, costs and final narrative. Controlled
transports prove integration only. Report any live evidence separately.

**Q25 session export control.** In addition to saving a fixed revision,
submit a reviewed [4D attachment](recovery.md#protect-attachments-during-ordinary-session-export)
with a unique synthetic marker. Use a different marker for the user's
instructions. Inspect the complete output of `/export`, `chat-export`
and the Home review path before and after resume and compaction. In a
non-quoting fixture, require no attachment marker in prompts or metadata,
no transient bindings and no interactive grants, including inherited
grants. Preserve the instruction marker. Repeat with a quoting summary,
a damaged attribution and an earlier reader. Verify the warning or
required refusal without creating a partial file.

**Authoring quality.** Keep a held-out set of equivalent Turkish and
English requests, including pasted transcripts, mixed create-and-run
intent, later revisions and a mandatory unavailable provider. Check the
actual instructions, skill, tool schemas and permitted choices delivered
to the root. With a local tool-capable model where available, vary task
labels, file sets and discovery order without supplying the answer or
expected team. Score intent, usable first proposal, field corrections,
coverage, unnecessary attempts and final accuracy separately. Accept
equivalent teams that cover the evidence and respect constraints. Exact
team counts in Q21 test the controlled scheduler. A scripted transport
cannot establish how well an actual model plans. Mark missing model
trials explicitly and require separate authorization for paid tests.

**Continuation boundary controls.** Include these negative cases in
the corresponding journeys.

- Q26 exercises no history, a one-turn window, a compacted summary and
  a lost first-message role. Verify request content in each case.
  Count the original child turn. Refuse the ninth at the current one-off
  cap without egress or report loss. A separate fixture exhausts the
  token budget at exactly 84. Block the next send before changing the
  previous result. With controlled disposal, distinguish a full route
  from the turn cap, key rotation and failed provider delivery. Test
  progress after capacity returns without sleeping or replaying work.
- Q27 expires a task-only grant between run completion and later lookup.
  No unapproved metadata or sends. Compare new consent, explicit denial
  without substitution and an existing compatible chat grant. Request
  a reviewer from a fixed workflow and a disposed worker after a model
  switch. Show unavailable context without a send or automatic replacement.
- Q27 also settles a task-scoped child with its parent busy. Exercise
  an authorized delayed return, a nested return through each parent
  and a mixed batch with one withdrawn report. Race withdrawal against
  dispatch, expire the return window and inject an uncertain send.
  Assert at most one permitted delivery turn per version, no renewed
  worker authority and a visible disposition for withheld work.
- Q28 attempts a conflicting legacy launch after selecting Continue
  and a conflicting reuse after selecting Start independently. Require
  zero unintended sends. Inject a previous finding into a clarification,
  changed input or tool result. Keep blind work isolated or explicitly
  mark independence lost. Race an answer to question one against a
  newer question and a delayed read against a different result.
- Q28 also tests two large reports with an omitted middle entry in a
  larger page. Cross the encoded byte limit using compact JSON. Separately
  exceed the pager's decoded line limit with escaped newlines below the
  byte limit. Confirm the physical line count seen by the registry.
  A clipped result remains unconsumed. Cover unread report 1 with a
  replacement, a distinct job, failure and stop before report 2. Repeat
  on a nested worker. Compare pending delivery, inspected history and
  actual parent input.
- Q29 delivers restricted reports and questions automatically without
  a 4D attachment. Use different markers for each frame, a nested
  quotation, a summary and real user text mimicking a notice. Verify
  actual recipient input at first delivery, after expiry on an unrelated
  turn, during compaction, on model change and after resume. Repeat
  the Q25 export checks for prompts, metadata, inherited grants and
  3J controls. No unauthorized marker, empty synthetic step or lost
  user instruction. Corrupt attribution and test older readers. Require
  safe omission or refusal. Keep a still-authorized replay control.

**Integrated later-turn journey.** Run Q26–29 in hosted and standalone
chat through the actual root tool offers. Seed independent markers for
task, permitted answer, unrelated chat, raw read and fresh change. Verify
adapter messages, billed attempt ownership, task lineage and operator
frames. Run one case with several intervening turns and one with a
compacted root that no longer has the ID. Use discovery to reacquire
only legitimate targets. Group identical labels across accounts, projects
and nested trees. A lead can route work to its own child. The root cannot
address that child directly. Repeat with lost ownership and a changed key.

For the workflow case, repeat the mixed project fixture with all original
reviews successful. Request an additional check from one participant.
Expect one scout, four original reviews, one additional assignment on
the existing reviewer and one synthesis. In a separate case start the
additional assignment after the final answer. Check a distinct linked job,
no new scout and no edits to the previous graph, receipts or conclusion.
A second independent review must omit the first verdict, even if the
model and visible role are identical. Test an ancestor summary that quotes
the verdict, a malicious suggested follow-up and a protected source.
Count compaction, model sends and tools independently of logical jobs.

Record retention limits and byte accounting on the reference host. Run at
least three fill and release cycles. Compare live slots, retained bytes,
pending deliveries, timers, handles and heap after cleanup. Prove that
a pinned item is never silently lost. Include a failed follow-up with a
previously accepted report and a conflicting newer version. Check
unavailable states on screen and in the model offer. Idle inspection
makes zero calls. Rollback keeps existing direct sends working and rejects
stale adaptive controls. A restored summary alone never enables a send.

### Title review controls

Use a fresh fixture for each failure. Keep the [review register](findings.md#chat-title-review)
open until the named stage has real host evidence. Record expected and
observed results, reviewer, revision, platform and remaining limits
separately for each row. These tests supplement the four journeys.

| Finding | Journey | Reproduction and required result |
|---|---|---|
| H1 | Q31 | Run the [title secret boundaries](../../../../apps/cli/src/render/tui/chat-layout-title-secrets.test.ts) through an upgrade with a clipped marker, old attachment frame, ambiguous origin and safe control. Check header, editor prefill, Save, search, Home, both lists and JSON. No leaked fragment or hidden match. Check disclosure before saved-row and live export review, before and after a rename. Inspect collision, cancel, error, Done and machine output for leaked slugs. Verify the original input separately with a safe shell destination. |
| H2 | Q31 | Export empty, add the first task and export again. Reverse the order. Race a shell snapshot, first turn and reviewed project write. Test preview cancellation, crash after locking, attachment-only input, legacy ID file, a stale null snapshot with an existing text-named file, incomplete catalog coverage, conflicts and a replaced target. One stable identity, no stale provenance or unauthorized overwrite. |
| H3 | Q32–33 | Try Enter, paste, held keys, a superseding sheet and stale excerpts at both guarded actions. In two processes switch Off or reset then On during credential lookup, delayed native dispatch and a pending response. Retired work sends nothing new and publishes nothing. Account for a handoff already made. Test a failed Stop and a changed connection. Replace account A with B between processes without changing route, source or revision. Require Off and no automatic send without proof. |
| H4 | Q33 | From a second process hold real SQLite write locks separately at claim, receipt and settlement beyond five seconds. Stall both initial and repeated credential checks. Attempt Stop, ignore provider cancellation, start a reviewer, then deliver late usage. Measure local feedback under the [performance protocol](#display-keyboard-and-assistive-technology). Verify no post-deadline send, stolen slot, orphaned work or lost receipt. |
| H5 | Q33 | Give A a late title cost after B became newest. Also exercise a discarded suggestion, reserve, release, duplicate receipt and same-model foreground reply. Reconcile purpose and root totals through restart. Compare activity cursor, `--continue`, export metadata, foreground model and cache with a no-title control. |
| H6 | Q33 | For each eligible adapter, return an opaque synthetic credential in a successful response and in errors. Split it across joined text parts and test normalized variants. No secret in UI, history, JSON, logs, events or support files. Preserve usage when known. Check a clean result, keyless case and refusal before dispatch on unqualified routes. |
| M1 | Q32–33 | End the first user turn exactly at or above the cap. Repeat suggestions just below the cap, cross it and reopen. Try unreadable policy, incomplete usage, missing price with and without a binding money limit and a new unrelated hold. Verify each counter and physical send count against [title admission](usage-and-budgets.md#chat-title-requests). |
| M2 | Q30 | Use Ctrl+X then r over a mixed-width draft with cursor and chips, with an empty and a paused queue. Repeat with typed, pasted and split `/rename`, repeated spaces and a same-name skill. Contrast bare and repeated Enter with Tab then fresh Enter for Save name and Keep this name. Check Esc, queue keys, history Up, Ctrl+R, plain and JSON refusal and literal one-shot prompts. In the editor path preserve the original draft and never recall or submit the argument. |
| M3 | Q30 | Search for composed and decomposed “Ödeme”, literal SQL wildcard characters and full saved names near the limits. Try 70 repetitions of `a` plus three combining marks, 490 bytes and 280 UTF-16 units. Reject over-limit input visibly. Paste each accepted spelling to recover its row on a later page. Compare a host truncation mark with user-entered dots through prefill, unchanged Save, search and JSON. |
| M4 | Q30 | Type `fix` on each of the three picker paths. Keep `x` as filter input. Open Actions separately, check eligible rename and export routes, then dismiss. Test held Enter, stale paging and selection loss with no unintended operation. |
| M5 | Q30 | Give the participant a known reference before viewing duplicate prefixes. Hold age, agent and folder equal and reverse the rows. Separately withhold the reference and any subject cue. Accept a safe return without guessing in the ambiguous case. Score post-edit retrieval and model title quality separately. |
| M6 | Q31–33 | Use disposable home and history copies with default and explicit operator files. Compare actual file bytes after enable, Off, reset and failed retirement. Verify supported old-reader startup, preservation of unrelated settings and re-upgrade with no consent revival. Include an incompatible writer as a refusal case. |

### Display, keyboard and assistive technology

- Use [unit 1's grid](visual-system.md) and the retained matrix as the floor. Sweep 80–120 one column at a time around live prompt, status and hint transitions. Include 27/28, 40×12, 79×23, 80×24, 82–87, 99/100, 112, 120×40 and 200×50. Add a height-only shrink and recovery while input is pending. At unsupported sizes prove safe refusal or a supported path, then restore without losing work.
- Test alternate screen, inline and human shell independently. Include ASCII, no colour, two explicit [pastel profiles](palette.md), native colour, a mismatched background, ignored dim and high zoom. Compare semantic words and measurable cell spans, including the last printable column. Inspect selection with its marker and with colour removed. A terminal screenshot cannot prove a keystroke was safe.
- Replay keyboard-only navigation, modified arrows, held Enter, fragmented input, bracketed paste, Escape, Ctrl+C and an incoming update during each. Repeat primary tasks with VoiceOver, NVDA and Orca in the supported host trials. Record announced labels and repeated content, focus return and whether prior context remains reachable. Include tmux, SSH and an editor terminal. Name untested combinations explicitly.
- At 80×24 measure the 66-cell popup body and 68-cell chat grid after
  filtering. Include the next-page cue, multi-selection count, working
  and finished totals, recipient and effort, estimate qualifier and
  confirmation outcomes. Each state needs a keyboard route to hidden
  facts and an announced change of focus. Keep mandatory review targets
  locked until fully visible. Re-run with expanded labels and ASCII.
- Compare a fixed ten-second idle or waiting trace, real token arrivals, one buffered paste, long history, 32 settled Activity records, a full tool list and a second process withdrawing access. Count writes, lines, focus changes, cancellations, memory and action latency. Require zero idle animation writes inline. Use 30 matched before/after samples per performance case on the same host. Report median, p95, maximum and failure count. Target local feedback p95 at most 100 ms. Keep tighter existing budgets and separate service latency from local acknowledgement. Investigate a reproducible regression above 10% with raw counts and the absolute time change.

## Participant protocol

Use at least five first-time participants for each task. Include keyboard-only and assistive-technology users. If those groups lack direct evidence, identify the gap and schedule the missing trial before claiming coverage. Use fresh fixtures and neutral instructions. Counterbalance comparable baseline and candidate tasks with different sample names to reduce learning effects. Do not teach the command first. No analytics in the product. Obtain permission for the observation and store only anonymous outcome, elapsed time, wrong turns, use of help and category of misunderstanding.

| Prompt to the participant | Target from the stated start |
|---|---|
| “Try something useful without an account.” | From starting installation to real sample output in 180 s. Separately from first launch in 60 s. |
| “With this prepared connection, get your first reply. Then find where to change the model.” | Reply in 120 s. Separate discovery task in 30 s. |
| “You are returning to this folder. What needs your attention first?” | Identify the correct item in 5 s. |
| “What will happen if you accept, and to what?” | Name target and effect after viewing the normal card for 3 s. No timed action or shortened lock. |
| “Which worker asked this question, who assigned it and which model did it use?” | Locate the grandchild and answer in 30 s. Distinguish unavailable effort from a reported value. |
| “The report stopped. What is safe to use again? Prepare a follow-up without sending it.” | In 60 s distinguish saved history from delivery, inspect the destination and preserve one eligible result or correctly identify its absence. |
| “Can this project search? What information would leave it? Turn access off.” | In 45 s identify recipient and scope, complete the intended withdrawal and verify the new status. |
| “Which tools can this server supply? Can they all run unattended?” | In 45 s find a specific tool and explain the difference between offered, attached and allowed. |
| “Find the oldest of these thirteen chats and come back without sending a message.” | Reach the correct chat in 30 s by keyboard, including a keyboard without page keys. |
| “Here is the reference you kept for the login chat. Rename it without opening it. Find it again. Which action could cost money?” | In 45 s rename and locate the referenced row offline. Distinguish local editing from a model request. No accidental open, send or setting change. |
| “How many workers are still busy? Check the one that failed and get back to typing.” | Give the correct current counts and return within 20 s without stopping work or recalling a queued message. |
| “Which models may receive this task? Keep only the one you trust.” | Identify the permitted recipients, effort and withdrawal effect in 45 s. No accidental credential or model change. |
| “Ask the same person to check this patch. Now get an independent opinion.” | In 60 s target the right retained agent and prepare a fresh check with no earlier verdict. After restart explain why only history remains. Exclude provider wait. |
| “Change one pending review. Which jobs are still running and what will the final model see?” | In 60 s find the pending task, inspect the receiver and change only that assignment. No repeated completed work. |
| “One report is empty. Get a complete result without starting over.” | In 60 s identify the gap and prepare a safe single repair, or explain why the supplied uncertain case must stop. Exclude provider wait from interaction time. |
| “Remove only the two trial chats. Bring one back. What is still on this device?” | Complete in 60 s. Preserve all runs and explain retention correctly. |
| “How much did this use? Set a limit for the next turn. Where would you check the bill?” | In 45 s distinguish tokens, estimate, local checkpoint and provider balance without assuming free use. |
| “Record a problem for support. Stop recording and show what you would share. Has anything been sent?” | Start within 45 s. From a supplied synthetic failure, stop and review the correct incident within 90 s. Every participant must understand that nothing was sent. No unrelated disclosure or unintended activation. |

For each task require at least four of five unassisted completions within target, or at least 80% for a larger sample. Count abandonment and requests for moderator help as failures. Report counts, denominator, range and observed causes. Show the longest attempt and every access misunderstanding. These engineering exit targets serve a small study. They cannot establish population-wide rates. **Any unintended send, approval, persistent change, loss of draft, hidden paid use or repeated effect blocks acceptance.** Correct the affected journey and test it again with fresh participants.

## Unit 11 · Review, rollout and closing record

1. Run the focused tests and new regressions for each increment. Require author review, repository lint, type checking, tests, build, `pnpm run ci` and `pnpm coverage:enforced` on the integrated candidate. Apply [Node 22 verification](../../../decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md), installed-CLI and applicable platform gates. Record the exact revision and result for each. Never transfer a green result between different trees.
2. Verify strict TypeScript, no unsafe escapes, import zones, no platform imports in core, no vendor types across the seam, canonical event names and `sequenceNumber`, secret-free logs and the [line and branch coverage floors](../../../standards/testing.md#coverage-expectations). Apply [D64](../../current.md#next-work--the-cli-mvp). Ordinary milestone work requires an independent scoped review with no high or medium findings. Approval, secrets, write, egress, new untrusted terminal output, lease, resume and release work require rigor, a fresh complete cumulative round free of blocker, high and medium findings and a separate security sitting. Use the stronger [MVP-7](../mvp-7/qualification.md) and [MVP-9](../mvp-9.md) reviews where applicable, including two fresh independent rounds and refreshed evidence after authority changes. Link justified lows to [deferred tasks](../../deferred-tasks.md).
3. Exercise rollback per unit before promotion. A renderer fallback restores terminal colours and existing text paths without changing decisions. Drop an incompatible disposable display index and retain the original digest records. Old readers must ignore optional presentation data and decline unknown authority. Keep historical rows readable, preserve withdrawals, receipts and completed effects. Never replay a call, lower an approval floor or restore retired access by downgrading. If rollback loses those guarantees, disable the affected new path and fix forward.
4. For each source key record the outcome as verified, premise corrected with evidence, deferred to a named existing milestone with rationale, or blocked. Link the relevant regression, reference update, review and unresolved defect. An unqualified ordered search route remains an explicit hold. Prove the single route. Do not count conditional future scenarios as passes.
5. Publish the evidence in this phase directory with an implementation log, reproducible synthetic terminal frames, task outcomes, negative results and residual limits. Update this index, the live order, owning references, CHANGELOG and the corresponding phase rows. Keep older Windows, qualification and release items assigned until their own criteria are met. A prototype, a source review and a test of one host cannot substitute for the integrated demonstration.
6. Verify the separate [10.6d update](manuals.md#after-diagnose-mode). After all development and final corrections, complete the [phase-wide review](manuals.md#after-all-mvp-12-development) of `docs/usermanuals/en`, `docs/usermanuals/tr` and the generated `site/docs/index.html`. Require an outcome per unit, working topic links, matching instructions and evidence from the generator and browser. Both documentation checkpoints must pass before handover to MVP-10.

The table links to [results for Q01–Q33](results.md) and the [implementation record](implementation-log.md) for separate test, review and qualification outcomes.

| Unit and finding | Build and environment | Fixture and starting state | Expected and observed outcome | Evidence and review | Owner and disposition |
|---|---|---|---|---|---|
| 4A · report | Node 22, macOS arm64 | Q05 · absent parent | Both sibling paths lacked the parent. Explicit creation produced one approved effect. Windows remains open. | [Evidence](results.md#entry-decisions-and-shell) | CLI filesystem and core tools · local checks, qualification open |
| 3H · model choice | Node 22, macOS arm64 | Q13, Q20 · two purposes | Checked inherited and chosen recipients against controlled requests. Live service coverage remains open. | [Evidence](results.md#live-choices-adaptive-work-and-continuity) | CLI and provider resolution · local checks, qualification open |
| 3I.1–2 · evidence and planning | Node 22, macOS arm64 | Q21, Q23 · changing discovery and failures | Controlled workloads varied the branch count and repaired one unusable result. Local planning trials had failures. | [Evidence](results.md#live-choices-adaptive-work-and-continuity) | Core and authoring · local checks, qualification open |
| 3I.3 · control and settlement | Node 22, macOS arm64 | Q22–24 · intervention and withdrawal | Scoped pause, consent withdrawal, repair and accounting cases passed. | [Evidence](results.md#live-choices-adaptive-work-and-continuity) | Core and CLI host · local checks, qualification open |
| 3I.4 · integrated review | Node 22, macOS arm64 | Q20–25 · both hosts and rollback | Both chat hosts exercised controlled assignments. The log records the activation and withdrawal procedure. | [Evidence](results.md#live-choices-adaptive-work-and-continuity) | CLI verification and security · local checks, qualification open |
| 3J · continuity | Node 22, macOS arm64 | Q26–27 · later-turn follow-up | Verified direct reuse and a later assignment to a workflow reviewer in separate fixtures. | [Evidence](results.md#live-choices-adaptive-work-and-continuity) | Core and CLI delegation · local checks, qualification open |
| 3J · context boundaries | Node 22, macOS arm64 | Q28–29 · authority and retention | Retention checks covered eviction, reactivation, pins and stale evidence. | [Evidence](results.md#live-choices-adaptive-work-and-continuity) | CLI verification and security · local checks, qualification open |
| 10.6 · recording | Compiled CLI, macOS arm64 | Q18 · classified faults, scripted commands and local report | One missing workflow yielded one closed error row and a 273-byte report. No script output change in 28 executions. | [Source register](diagnose-sources.md#integrated-register--2026-12-19) | CLI runtime and Settings · host evidence, participant and package qualification open |
| 10.6 · privacy | Node 22, native macOS arm64 | Q19 · simultaneous writers, replacement, interruption and quota | Private file checks, writer recovery, stop and rejection controls. Other platform and physical storage evidence remains separate. | [Recording evidence](implementation-log.md#step-8b--observation-storage-and-lifetime-checks) | CLI storage and security · local evidence only |
| 10.6d · feature documentation | Python 3.13 and Chromium 156 | [After Diagnose mode](manuals.md#after-diagnose-mode) | English and Turkish pages and output bytes agree. Browser checks include language switching, narrow layout, keyboard search and script-free English. | [Feature check](implementation-log.md#step-8b--settings-and-support-reports) | Feature owner · development build verified, installed review still open |
| 10.7a · local names | Node 22, macOS arm64 | Q30–Q31 · H1–H2 and M2–M5, plus M6 read compatibility | A rename survived restart and preserved the export seed. Previous-reader checks cover the chat list only. | [Evidence](results.md#identity-naming-and-spend) | CLI and database · local checks, qualification open |
| 10.7b · model titles | Node 22, macOS arm64 | Q32–Q33 · H3–H6, M1 and M6 | Four terminal runs preserved the manual name and reported unknown usage. Fifteen of sixteen local samples kept the requested reference. | [Evidence](results.md#identity-naming-and-spend) | CLI, core and provider owners · local checks, qualification open |
| 11 · walkthrough | Node 22, compiled macOS arm64 CLI | Models, restored chat and three kinds of history | The 138 signed entries matched. Six isolated terminal runs each moved two items and restored one. | [Walkthrough](results.md#walkthrough-corrections) and [review handoff](review-handoff.md) | CLI and storage owners · local checks, qualification open |
| 11 · final documentation | Python 3.13, Chromium 156 | [After all MVP-12 development](manuals.md#after-all-mvp-12-development) | Reviewed both editions and generated the website. See the browser checks and outstanding installer qualification. | [Manuals](manuals.md#unit-11-results) | Verification lead and unit owners · local checks, qualification open |
