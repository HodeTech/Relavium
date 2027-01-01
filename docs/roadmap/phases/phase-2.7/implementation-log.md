# Phase 2.7 implementation log

> Review checkpoint · 2027-01-01 · [Workspace](README.md) · [Implementation plan](implementation-plan.md) · [Review standard](../../../standards/code-review.md)

Append a dated entry for each meaningful implementation checkpoint.
Describe the actual change and preserve failed attempts. Link later
corrections to the earlier entry instead of rewriting the outcome.

## Checkpoint template

### [YYYY-MM-DD · Workstream and short title]

- **Identity** — [Implementing agent, plan entry, base and candidate revision or exact working-tree snapshot]
- **Change** — [Behavior delivered, paths changed and relevant contract links]
- **Differences from plan** — [What changed, why and which assumptions or approvals need revisiting]

| Check | Reproduction | Observed result | Evidence |
|---|---|---|---|
| [Acceptance criterion] | [Environment, command and inputs] | [Outcome, exit status, failures or omissions] | [Tracked reference or sanitized summary] |

- **Review** — [Reviewer, scope, findings, corrections, retest and remaining concerns]
- **Security** — [Applicable review, evidence and disposition, or reason it does not apply]
- **Qualification** — Link the [results](qualification-results.md) and distinguish local checks from required CI.
- **Disposition** — [What was accepted, by whom, unresolved work and any rollback]
- **Handoff** — [Next unresolved question, owner and evidence needed to continue]

## 2026-12-30 · A · Initial inspection

Codex started on clean `development` at `b58297aca`. Three independent
read-only reviews covered prior lifecycle and composition, chat experiments
and workflow controls. They identified the absent operator ceiling, the
distinction between a terminal receipt and later eligibility, and the
outstanding joint lineage decision. See the [assessment](implementation-readiness.md)
and [plan](implementation-plan.md#delivery-sequence). These were preparation
reviews. The two code review rounds follow the implementation commits.

## 2026-12-30 · A · Controls on the existing engine and CLI

Codex implemented [step 1](implementation-plan.md#delivery-sequence) on
`development` with test-only changes. See the [protocol and results](qualification-results.md#a--controlled-protocol--2026-12-30)
for inputs, failure controls, observed sets and reproduction. The
[implementation assessment](implementation-readiness.md) still applies.
No live account, new runtime path, permission, dependency or persistence
format. The synthetic scripts used only their temporary projects and homes.

| Check | Outcome |
|---|---|
| Initial workspace run | The unrestricted worker count produced failures in `active-agent-signal-native` and `chat-picker`. Stopped that run. The two files passed 20/20 with one worker. |
| Full workspace | `pnpm turbo run test --concurrency=1 -- --maxWorkers=6 --minWorkers=1` passed 14/14 tasks. CLI had 39,145 passes and 92 skips. Fixtures evolved during the run. See the final changed-file checks separately. |
| Corrections during measurement | An adaptive fixture used a clock that moved backwards. The guard refused its join. Monotonic timestamps fixed the control. Both hosts refuted an assumption that the last 80 settled workers must be the ones retained during a burst. Compare retained identities and usable bodies directly, allowing pinned results. |
| Standards | Strict types, vendor seam, pure engine, dependency and documentation scans passed on the changes. The single token match records synthetic answer chunks in a local array. Test isolation, changed TypeScript formatting and all seven Markdown link checks passed. |
| Remaining evidence | No human release diagnosis, paid inference, packaged installation, group admission or recovery was exercised. Those have distinct owners in the [plan](implementation-plan.md). The baseline authorizes no expansion. |

The fixture revisions are `64081469979b15dbfdbf5d18cfd5ba459d2443e4`
(CLI) and `256d09155342eafee14c21503a7522442059ae29` (cumulative core
and CLI). On the final code, `pnpm turbo run lint typecheck --concurrency=2`
passed 20/20 tasks and `pnpm turbo run build` passed 7/7. The full core
rerun with three workers passed 7,060 tests with one skip. The CLI
rerun with two workers passed all 394 tests in the four affected suites.
These are local results. Independent review follows this checkpoint.

## 2026-12-30 · A · First independent review

Three fresh reviewers inspected `b58297aca..559bf86d5`. The CLI, engine
and cumulative review agreed that the evidence needed corrections.
Codex reproduced the gaps and added rejecting controls. A count could
hide a substituted burst report or the wrong failed read. An early
mismatch could hide a second incorrect operand or label. Testing also
needed price and cleanup evidence and matched file-backed comparisons.
See the [retest](qualification-results.md#a--first-review-retest).

The first instrument required a live worker ID even for historical
excerpts. It correctly failed on the existing retirement boundary.
The corrected checker verifies each new ID and permits a retired label
only on history. The first adaptive exercise stopped because its chosen
model was absent from the scripted catalog. The uninstrumented individual
host stopped before sending. After supplying the existing test catalog,
accounting and effect ports, all nine matched cases ran. The core
corrections in `a1111502c` passed 7,061 tests with one skip. The final
file-backed worker suite passed 13/13 including the delayed close.

The three changed CLI suites passed 275/275 before the last individual
cases and cleanup checks. The final child suite rerun above covers
those additions. Type checking identified a receipt whose result can
be absent and lint rejected an untyped numeric matcher. The checker now
validates the optional payload and requires the measured 3,500 microcents
per timed turn. Both cost tests passed after that correction.

The CLI corrections in `a3c24017e` passed lint, type checking and the build.
The cumulative second review follows this checkpoint.

## 2026-12-30 · A · Second independent review

Three new reviewers inspected `b58297aca..3c270bef0`. Negative controls
confirmed that successful-looking streams, stale observations and swapped
reports could pass. The missing cleanup hold and an opposing clause in
a system field also escaped detection. A tied start time could instead
reject correct saved activity. The corrections landed in `8f6a1240e`
and `45ae6fe09`. See the [second retest](qualification-results.md#a--second-review-retest).

The affected Turbo run passed 24 core and 280 CLI tests. Workspace lint
and type checks passed 20/20 tasks and build passed 7/7. Test isolation,
the changed-file standards checks and seven link checks passed.
This closes the two requested A reviews. All changes through this point
are fixtures and documentation. They enable no new application behavior.

## 2026-12-30 · B–D · Decisions and compatibility

A fresh independent draft review and Codex's verification preceded
`6e52eb6f5` and `9f4730f3b`. Corrections covered explicit identity before
routing, the lifetime of one assignment, the separately reviewed
replacement, eligible readers, suppressed memory, immutable collection
custody and the order of the [implementation](implementation-plan.md#bd--one-investigator-and-review-admission).
Seven link checks passed. See the [decision register](decision-register.md).

The [worker limit](../phase-2.7-agent-workflow-coordination.md#worker-limit-cases)
correction is `a3f690b1a`. With the prior resolver, five of 26 expected
values failed. Three were old rows and two covered workspace alone. All
26 passed after applying the default operator ceiling. The shared tree
accepted exactly the positive limit, accepted another after release and
remained uncapped for explicit zero without a positive repository limit.
Depth and cost checks stayed unchanged. The popups keep the running
source separate from the reload and reset values. Changing the project
limit from 100 to 50 during reset invalidated the pending save even though
both would resolve to 20.

The config and write suites passed 121 tests. The Settings suite passed
95. All eight 80×24 rendering tests passed in both renderers across Home
and standalone chat. CLI type checking, workspace lint and build passed.
The wider run passed 915 of 916 tests, then 919 of 920 after the additional
rendering cases. Both concurrent with lint exceeded the 15-second limit
on reopening a transcript after 257 tool rounds. With lint finished the
whole chat file passed 231/231. The case took 14,976 ms, compared with
8,337 ms during A. No timeout was changed. Recheck on the combined head.

## 2026-12-30 · B · Local proposals

The shared schema in `d8df5cece`, pure admission and routing in
`c2f17c15c` and CLI host in `c34106c22` implement an internal preflight.
It has no dispatch port. The source profile qualifies only a complete
supplied text collection. Receiving a proposal cannot prove that the
original workspace had those contents at one instant.

The first integrated tests found a Turkish negative suffix matching the
English word “same” and a fixture comparing the wrong member set at
repair. Corrected both. Type checking caught two ambiguous unions.
The corrected run passed 78/78 focused tests. The wider Turbo selection
passed 91 tests including the existing mandate and tool-choice cases.
Type checks and lint each passed 13 tasks and build passed seven. The
one-slot comparison reached the existing worker-choice owner for both
task and chat grants. An unchanged plan with revoked permission failed.
These tests exercise preflight. They cannot establish a physical send,
a reservation, model quality or group delivery.

## 2026-12-30 · C–D · Individual review candidate

Core `bc8aac829` checks all six operands and the effective literal rule
and keeps the working record private to one reader. CLI `424bcc08f`
checks live and supplied reads, selects eligible guidance and exercises
the existing role grants. See the [five-fact measurements](qualification-results.md#c--five-independent-facts-per-position)
and [scope of the evidence](qualification-results.md#bd--which-question-the-evidence-answers).

Before the final three sizing cases, a broader selection passed one
shared, 439 core and 1,279 CLI tests. After correcting a matcher and
making the optional system field explicit for the token estimator,
the targeted Turbo run passed 383 core and 36 CLI tests. The complete
27-case delegation trial passed with the larger fixture. Workspace
lint and type checking passed 20 tasks, build passed seven, the seven
link checks and the test isolation guard passed. No timeout was widened.

Review the cumulative change from `20892485d` before assessing M2.7-1.
Keep the static proposal, scripted answers, actual tool dispatch and
human evidence separate. Ordinary children still load no instructions.

## 2026-12-30 · B–D · First review

Three reviewers covered admission and settings, source and tool evidence,
and guidance and private records across `20892485d..6462d7e52`. Nine
regressions failed before correction. Rechecked empty scopes, exact counts,
operator choices, quoted and Turkish input, changed recipients, complete
overrides, included guidance and reopened checks. A replacement needs new
receipts even when the required facts stay the same. The [retest](qualification-results.md#bd--first-review-retest)
also checks refusal before a physical send.

The focused Turbo selection passed one shared, 110 core and 192 CLI tests.
Test isolation passed. The first lint pass caught a loss of type information
when copying exclusions. The validation now keeps the typed input intact.
The corrected lint and typecheck run passed 20 tasks. Build passed seven.

## 2026-12-30 · B–D · Second review

New reviewers examined admission and settings, evidence, guidance and
the measurements at `20892485d..ee7ec148e`. The evidence review ended
early after two reproduced issues. An additional reviewer examined the
measurement claims. The admission pass ran 259 existing tests. Fourteen
new controls failed before correction.

Pin task choice, original scope and reader. A forecast supplies costs
and duration only. Recheck current eligibility at publication. Count the
actual bytes including repeated inputs and repair. Protect answers
derived from private facts and compare the physical offer before use.
The live allowance can decrease within a capture. The [retest](qualification-results.md#bd--second-review-retest)
covers these controls, repeated reads and serialized offers. The focused
selection passed 1 shared, 112 core and 209 CLI tests. All six sizing
and withdrawal tests passed with the larger fixture. Test isolation passed.
The corrected lint and type checks passed 20 tasks. Build passed seven.

## 2026-12-30 · B–D · Cumulative recheck

The second corrections landed in `5642aae44` and `ee757ad76` with
[measurement evidence](qualification-results.md#bd--local-language-and-context-experiment)
at `8229ad950`. An additional cumulative review caught changed costs
during estimation, revival after observed source withdrawal and a
suggestion after an unsuccessful intervening read. Three new controls
failed first. The corrected `2a2f66cb4` passed the seven direct controls,
324 focused tests, 20 lint and type tasks, seven build tasks, independent
recheck and a separate defensive review. A wider workspace run started
before the last corrections. Record it separately.

Proceed with the isolated group exercises. The first milestone retains
the open checks on [B](../phase-2.7-agent-workflow-coordination.md#p27-b),
[C](../phase-2.7-agent-workflow-coordination.md#p27-c) and
[D](../phase-2.7-agent-workflow-coordination.md#p27-d). No automatic method,
production group, fixed Git snapshot, protected cross-session return or
operator study is qualified by these controls.

## 2026-12-30 · E–H · Isolated group controls

The pre-implementation review covered the joint lineage and group
decisions in `516acab51` and the [order of integration](implementation-plan.md#eh--first-complete-group)
in `e60e86283`. A repair can unblock an unmet prerequisite after independent
work finishes. Only the intended recipient's verified use can close the
associated handoff. Keep nested workflow high-water accounting separate.

The [local exercises](qualification-results.md#eh--local-group-exercises)
cover rotating admission, retained claims, pressure, forecast, comparison
and consumption. The direct launch check uses the same integer threshold as
the forecast. No new group dispatch or recovery route is active.

The previous workspace test overlapped the B–D correction. The new
failed-range control saw the old behavior. The CLI recorded one failure,
39,276 passes and 92 skips. The focused selection on the corrected source
passed. The next full run kept source and tests fixed. The group selection
passed 38 core and 1,339 CLI tests before the final page-replay assertion.
Lint and type checks passed 20 tasks and build passed seven.
The fixed workspace passed all 14 Turbo tasks in 13 minutes 32 seconds,
six from cache. Core passed 7,096 tests with one skipped. CLI passed
39,279 with 92 skipped, including a pass on the earlier failed range.
Step 3 remains open through host integration and both review rounds.

## 2026-12-30 · E–H · First lineage integration

[Child accounting](qualification-results.md#eh--child-accounting) landed
in `d0e5fe6b5`, `5659b7125` and `bf1369f2a`. The delegate comment and
[contracts](../../../reference/contracts/sse-event-schema.md#child-and-nested-run-attribution)
follow in `12638ef82` and `17eedba89`. The schema check matched the
committed migration. Lint and type checks passed 20 tasks. The workspace
retest passed 14 tasks in 11 minutes 51 seconds with 12 from cache.
CLI passed 39,280 with 92 skipped. Build passed seven tasks. Test
isolation and seven link checks passed. These checks cover the event
contract for nested workflows. Their execution remains under Wave 7.

The [child lifecycle review](decision-register.md#step-3--decisions-after-review)
required distinct consent for storage and steering, positive visibility
for activity identifiers and a separate time limit for queued messages.
Exercise the keyboard, budget withdrawal, pending capture, two reopens
and cancellation before any recovery claim. Keep the formal Step 3
review rounds open through integration.

## 2026-12-30 · E–H · Operator control and retained observations

The [operator and private-result checks](qualification-results.md#eh--operator-requests-and-private-results)
cover the live commands, historical tree and separately admitted
read-only records. Preserve explicit storage consent and distinct
approval for any second assignment. The [two-read contract](../../../reference/contracts/delegation-io.md#two-read-continuation)
states the scope of the isolated recovery exercise. Group execution,
operator access to durable recovery and the formal Step 3 rounds
remain open.

Commits `17fbbc73c`, `d90255c17`, `394cde869`, `385f2f4e0`,
`796a4aba6` and `a2393226e` include the contracts and migrations.
The workspace retest passed 14 tasks in 13 minutes 28 seconds with
four cached. CLI passed 39,400 with 92 skipped. After replacing an
untyped throw in the screen fixture, all 36 affected cases passed
again. Lint and type checks passed 20 tasks. Build passed seven.
Test isolation, seven link checks and committed schema sync passed.

## E–H · Authored workflow calls

2026-12-30. The [P decision](../../../decisions/0283-compose-authored-workflows-under-the-root-run.md)
landed in `58d7a77c5` after a requirements review, two decision checks
and a final read of the corrected text. The [plan](implementation-plan.md#authored-workflow-composition-within-eh)
keeps this prerequisite in step 3.

- `231f41b07` pairs the reader and executor. The six new schema controls
  initially failed. A second failure reproduced a lost acknowledgement
  after a child finished. The corrected parent joins the original child.
  Shared and authoring checks passed 211 and 18 cases respectively.
  Core regression passed 498 and database admission and migration checks
  passed 19. The migration matches the Drizzle schema. Full validation
  passed 20 lint and type tasks, 7 builds and 14 build and test tasks
  in 13m33s. CLI passed 39,400 with 92 skipped.
- `ba844796e` connects the isolated project reader, request reservations
  and durable child host. Real SQLite tests include independent sibling
  answers, cancellation, a reopened copy with one or two gates, changed
  source, one and two limiting budgets and a parent refusal before send.
  Both approval scenarios use a scripted text provider. Core passed
  573 focused tests. Full validation passed 20 lint and type tasks,
  7 builds and 14 build and test tasks in 13m46s. CLI passed 39,419
  with 92 skipped. No production launch is enabled by either commit.
- The [previous-writer check](../../../../tools/db-sync/verify-composition-predecessor.mjs)
  passed against independent builds of `58d7a77c5` and `b58297aca`.
  Build each revision's shared package and database package together.
  Run the tool with Node and the absolute path of the previous
  `packages/db/dist/index.js`. Each trial holds a pre-upgrade connection
  open, migrates a temporary database with the new writer, opens another
  old connection, verifies both refusals before and after the admission
  marker and creates an ordinary run with each old writer. This measures
  the JS storage layer on macOS. Packaged and cross-platform trials
  remain distinct.

- `e93b78ced` connects attended shell and Home launches, two independent
  questions, recovery, aggregate usage, and confirmed closure from
  history even after source loss. Review of the tree ownership and
  recovery changes returned seven findings, then four, then three.
  Confirmed changes cover the live ancestor fence, late settlement,
  budget observations, outstanding requests, tree outbox, reattachment,
  closure, timeout and held-result cleanup. The final independent
  inspection cleared that scope. It does not qualify generated work or
  the wider group.
- The first integration attempt exposed an incomplete return in history
  reconstruction and six failures in native TypeScript processes. Use
  an explicit field in the prompt owner. Native and manifest controls
  passed 131 cases. A full rerun then identified the missing grammar
  example for the operator-only `--close-tree` option. Gate and command
  checks passed 198 cases after the correction. The final change from
  `b2a68e12e` had Git binary diff SHA-256
  `5fd102c4cd8d49e199404cf1019c508c99fe94b06cedd681632b2f546a9ff28f`.
  Isolation, link checks, migration parity, standards, 20 lint and type
  tasks, 7 builds and 14 build and test tasks passed. CLI passed 39,446
  with 92 skipped in the full run (11m55s, 12 cached tasks).

### Previous readers and upgrade checks

The [executable probe](../../../../tools/db-sync/verify-held-predecessor.mjs)
runs with Node 22.23.1 on macOS arm64. Supply the absolute earlier build
directory, the target contract number and optionally the installed
package's absolute `dist/index.js`. Build core, shared, LLM and DB from
each indicated archive and also the CLI when testing the source entry.
Keep each lockfile and independent installation. Verify the archive
digests and pin the earlier output before running the probe. This trial
used pnpm 9.12.3, better-sqlite3 12.10.0 and a matching local native
binding. No production home, model service or real project was used.

| Earlier build | Target | Result |
|---|---|---|
| `04b5baf1` and `d2e166c8` | Held v2 | Open and fresh connections, outbox, ordinary control and gate refusal passed. |
| `b58297aca` | Held v3 | Both connections refused a generic terminal. Outbox reconciliation refused the unfamiliar hold. The earlier v2 CLI refused the gate. |
| `a852ef853` with published 0.1.1 | Held v2 | Both engines and both public CLI calls passed. This tag predates the outbox and run leases. Repeated the package calls with `d2e166c8` as the outbox reader. |
| `b58297aca` with published 0.2.0 | Held v3 | Both engines and both public CLI calls passed. Core and DB source match tag `5cd609f92`. |

Every case used a pre-migration connection and another opened after
migration, with the current lease expired. No predecessor executor was
called. The held status and exact event log survived each reconciliation,
terminal attempt, successful ordinary CLI workflow and refused gate.
The installed CLI processes opened fresh connections. The application
packages' verified SHA-256 digests were
`0396b82da5261bc6bff7e9974cb035a8d06ed9dd450c411b9d89025f8974b77f`
(0.1.1) and
`d3f55ff93b00a28cf5ef9b66d4f7db1046271c7cc65f08c7d7567ba5c0585d2f`
(0.2.0). Both matched registry SHA-512. See
[rollback](../../../reference/cli/commands.md#compatibility-and-rollback)
for earlier diagnostics and outstanding holds. These checks do not
qualify a release package of the new producer, any additional platform
or the full group.

## E–H · Generated text work and sibling waits

On 2026-12-30 the decision and prerequisite reviews covered existing
foreground authoring, private custody, tool and recipient grants,
provenance, sibling scheduling and recovery. The [decision](../../../decisions/0284-review-generated-work-and-join-independent-children.md)
separates independent private agents, workflows, ephemeral workers and
inline proposals. It binds one-shot charges to the originating owner,
preserves the original deadline and pending questions during waits,
and requires reader, rollback and performance evidence. Review
corrections distinguish same-run continuation from a new start and
make both the latency denominator and the generation sitting explicit.
The [plan](implementation-plan.md#generated-work-and-sibling-requirements-within-eh)
precedes implementation. Activation remains gated by the dedicated
review and the full producer qualification.

### Private delivery and recovery

- `d375ad29f` adds isolated launch, one-shot usage, custody migrations
  0071–0072, result projection and ordered status waits. Three
  cumulative readers checked custody, launch and continuation. Tie
  an owner to its exact invocation, preserve retirement evidence and
  protect Plan reads. Pin prices and approvals at use. Require review
  of the actual model, limits, inputs and effective definition.
- `237699e5d` records [the interrupted-attempt decision](../../../decisions/0285-resume-a-started-private-attempt-before-provider-entry.md).
  Two decision reviews distinguished the start from provider entry,
  replay from a proven unsent attempt and authority from a terminal
  event. `eb8048aa0` adds the release evidence and migration 0073.
- Three fresh readers checked the engine, evidence and both CLI
  paths. `ec79a75b9` preserves approval and clock evidence across
  interruption. Reserve dispatch capacity before yielding. Keep a
  possibly sent sibling out of replay. Recheck the terminal outbox
  under the lease before continuing or cancelling. Preserve a durable
  failure with a missing admission append. Show interrupted, partial
  and uncertain results with actual charge and effort evidence.

All three implementation revisions passed lint and type checks
(20 tasks), build (7) and tests (14) on the [same local host](qualification-results.md).
The CLI passed 39,487, 39,490 and 39,498 tests respectively, with 92
skipped each time. Core passed 7,128, 7,131 and 7,134, with one skipped.
After a test type correction on the second revision, the core suite
and build passed again. The last two revisions each passed the
[expanded predecessor matrix](qualification-results.md#eh--private-delivery-compatibility)
and migration checks. These revisions do not enable the caller.

- `e9d34c451` protects the final eligible dispatch and confirms the
  active recipient before committing a gate. Preserve a private answer
  for one explicit exchange. The first workspace run had one timeout
  at 15.069 seconds in the 257-round transcript case. Its isolated
  repeat took 8.753 seconds. The final run took 8.068 seconds for that
  case with the original limit. The 34-file change including references
  had Git binary diff SHA-256
  `03a25ae4df988015ae99b9e07026eeb4ac07e510d462048d8d46463fb557aba3`.
  Isolation, links, standards, migration parity and all 20 lint and
  type tasks passed. Builds passed 7 tasks and tests passed 14 tasks.
  CLI passed 39,504 with 92 skipped. Core passed 7,137 with one skipped.
- Three cumulative readers and two further independent reviewers
  examined lifetime, spending, reentry and delivery. Rechecks covered
  terminal-only recovery with a missing workspace, exact effort, fallback
  loss, late usage, disclosure and chip invalidation. Two direct terminal
  cases reproduced the missed retirement before passing with the
  correction. The dedicated generation sitting and its delta recheck
  cleared the [attended candidate](qualification-results.md#eh--attended-text-pilot).
  Reviewers checked source. The author ran the tests and executable
  checks. See the [minimum build](../mvp-6/implementation-log.md#attended-private-text-pilot).
  This evidence does not enable groups. Coordinated waits and the
  independent reviews of E–H as a whole remain required.

### Attended integration and sibling observation

- `0beda3676` integrates the private text readers, recovery closure
  and immediate-child observations in both hosts. The
  [retained build](qualification-results.md#eh--integrated-attended-reader-and-sibling-waits)
  passed the earlier reader checks again. An operator-only option
  reached the legacy description during the first run (39,532 CLI
  passes, one failure and 92 skipped). Preserve the legacy manifest.
  The 152 targeted compatibility and dispatch tests then passed.
- Independent source review found a pending send classified as
  uncertain, incomplete evidence on a confirmed send and an out-of-date
  timeout notice. Seven new cases reproduced those defects. The
  corrections passed all 25 focused tests. The reviewer checked
  the corresponding source and tests again and found no further
  material gap in that scope.
- Git binary diff SHA-256 before commit
  `86f8add6cc8f8634c0e724bb8e9d972eac8d5a6dac008be86fc0cb326aa81bf2`.
  Isolation, standards, seven documentation checks and 20 lint and
  type tasks passed. Build passed seven tasks and tests passed 14
  tasks in 15 minutes 44 seconds. CLI passed 39,558 tests with 92 skipped.
  Core passed 7,137 with one skipped. Migration parity passed.
  These checks cover the attended profile. The first group still
  requires its own implementation and two complete review rounds.

### Foreground comparison and verification

- `ad990af23` records the bounded foreground pilot. Two independent
  design reviews preceded the change. A further implementation review
  found premature release of headroom, a stale time estimate, a missing
  model permission check, a late fence on unknown usage and incomplete
  propagation of provider pressure. Corrected each issue. Preserve the
  native adapter identity when observing pressure and hold the shared
  route on an uncertain provider result. The offline adapter checked
  successful physical use, throttling and overload.
- `e2a263138` integrates [foreground review](../../../reference/cli/chat-session.md#compare-supplied-values)
  in both hosts. `a279caeea` specifies the optional single root check.
  Two independent decision reviewers required the complete original
  selection, separate authorization, positive proof of handoff and
  continuous charge ownership. `703f865d7` implements that additional use.
  Both model capabilities remain off by default. The
  [integrated trials](qualification-results.md#eh--attended-group-and-one-root-use)
  cover the six- and twenty-row controlled cases. Neither trial
  qualifies a live account or a larger pilot.
- `730c4d43c` checks [reallocation](qualification-results.md#h--selection-control-for-i)
  against an independent finite oracle. `69be18abd` covers
  [repair and independent checks](qualification-results.md#h--selective-repair-and-review-quality)
  and [receipt reconciliation](qualification-results.md#g--separate-receipt-availability-and-use).
  A newly displayed legend repeated a shortcut instruction. The first
  full CLI run passed 39,632 cases, failed the legend case and skipped
  92. Remove duplicate instructions and keep the host legend. The
  focused repeat passed 61 cases.
- Before adding the recovery controls, the next run passed 39,667
  CLI cases and failed one with 92 skipped. One standalone keyboard
  test sent a key before the measured detail list was active. The
  unchanged test passed alone. `41cb56344` waits for the actual list
  acknowledgement and sends the key once. Both hosts passed three
  consecutive focused runs.
- The corrected 57-file change from `ad990af23` had Git binary diff
  SHA-256 `f9f1937ba8d589461d99fddf6f89af208152ef529f210f3fcbc61778b64c6d86`.
  Isolation, seven link checks, standards, 20 lint and type tasks,
  seven build tasks and 14 test tasks passed. Core passed 7,184 with
  one skipped. CLI passed 39,687 with 92 skipped. Migration parity
  passed. The full test step took 14m29.878s with up to six workers.
- `d8cb5a91e` narrows the previous-writer tool to the documented
  database entry. Repository tool lint detected its computed import.
  The check now identifies the one trusted test module in the same
  way as the earlier held-reader probe. Both earlier DB builds and
  the repository import checks passed again.
- `a5f8dcfb9` adds the [service, accounting and memory controls](qualification-results.md#ef--service-and-spending-controls).
  The replay used the built packages. Isolated tool type checking,
  formatting, repository tool lint and type checks passed. Review
  the whole step from `584fe3d72`. Keep controlled results,
  actual model qualification, operator studies and platform evidence
  separate.

## 2026-12-30 · E–H · First integrated review

Three independent reviewers examined `584fe3d72..4297aff9b`. They
requested corrections before proceeding. The [retests](qualification-results.md#eh--first-independent-review-checks)
include the catalog performance control. Detailed findings and the
reviewers' probe notes remain local under the review convention.

- Recover a gate without its display event and keep the original
  question when authority changes. Retain unsent text dispatches
  on the original deadline. Refuse continuation after an unsafe
  interruption. Check each ancestor at actual use, retain the
  conservative debit once, isolate per-file route plans, show
  effective limits and preserve the failure classification.
- Expire operator messages in the queue, preserve the sender,
  display the catalog identity, local connections and effective
  limits and wake readers on reassignment.
- Preserve admission expiry, deterministic claim order, delayed
  settlement notifications and unsent work during a hold. Account
  for the optional root use as a close. Enforce the recorded-token
  boundary at continuation. Bind source disagreement and resolution
  to live observations.
- The first shared run exposed a test limited to private v2
  non-invocation evidence. Repeat its full refusal matrix for both
  v2 and composition v3. The next combined test was interrupted
  at 13 of 14 tasks to include the measured catalog correction.
  The Git binary diff against `4297aff9b` had SHA-256
  `06b917f3d3178b67b3162975f636f616ad907157ab7f29f07fa64963be52ad08`.
- `ccca699e5` covers the worker host, `565463dc4` covers the
  composition changes and `a3694d0e3` covers the reviewed group.
  Test isolation, seven link checks, standards, format, packaging,
  engine dependencies, 20 lint and type tasks, seven builds and
  14 test tasks passed. The CLI passed 39,703 tests with 92 skipped.
  The packages passed 14,861 with 13 skipped. The combined test
  command took 12m56.945s with at most six workers per package.
  The second review covers the full step from `584fe3d72`.

## 2026-12-30 · E–H · Second integrated review and cumulative checks

Three fresh reviewers examined `584fe3d72..693484722` across the
entire step. All twelve verified findings have corrections. Two
additional reviewers examined the combined changes and found three
further issues. The [repeat controls](qualification-results.md#eh--second-independent-review-checks)
record the observed failures and outcomes.

- `f219f5fdf` binds the worker display, approval, pause and
  comparison actions to current terms. It also pages input questions
  and checks the optional root output allowance.
- `4b3b913a5` preserves the tree and original timeout during
  composition and private agent waits. `b984fb4d4` exercises two
  routes and bounded collection across 200 separate readers.
- The first full repeat stopped after 13 of 14 tasks when one Home
  HTTP approval timed out at 60 seconds. The binary diff against
  `693484722` had SHA-256
  `b13aceded33e72cfdc8a4610872c20fb25da4654c76929a6f383268ac5921ada`.
  The amended control waits for the displayed review. All four
  variants passed on repeat.
- An independent cumulative review from `584fe3d72` and a separate
  defensive review found no remaining issue on diff
  `b99050d3b94dac2dc513cac8e96919088adb602337389ec7dc34bbe8db1df15c`.
  The second run stopped after 13 tasks when the 257-round replay
  exceeded 15 seconds. It took 15.073 seconds, close to an earlier
  15.069 seconds. Isolated repeats took 8.753 and 13.339 seconds.
- `f3bd3a9a3` carries both test corrections. The only change since
  the two clean checks was a 30-second timeout in
  [the replay test](../../../../apps/cli/src/commands/chat.test.ts).
  A separate comparison verified the file set. All 257 turns, real
  storage, receipts and exclusions remain. The final run took
  12.901 seconds for that case. There is no 15-second guarantee.
- The final diff against `693484722` had SHA-256
  `a6c33afe1779c6db197607fa6f04e66b7255c5d87ffcaf9773631f9a50b6a808`.
  Standards, test isolation, seven link checks, 21 lint, type and
  format tasks, engine dependencies, bundle closure, seven builds
  and 14 test tasks passed. The six packages passed 14,865 tests
  with 13 skipped. The CLI passed 39,728 with 92 skipped.
  The test command took 15m25.929s with at most six workers per package.
  Twelve of fourteen tasks used matching cached results.
  Coverage on `f3bd3a9a3` ran all 562 package test files in 106.63s.
  It measured 94.37% lines and 91.33% branches.

## 2026-12-30 · I–K · Reviewed plan and implementation

The [prerequisite check](dependency-matrix.md#ik--existing-generation-and-concurrency-controls)
and two independent draft reviews preceded the implementation.
`11dc4dfae` records ADR-0288 through ADR-0290, the
[contract](../../../reference/contracts/delegation-io.md#release-selection)
and the [step plan](implementation-plan.md#ik--changes-directed-observations-and-recovery).
Keep the fixed, controlled release, directed observation and
local retention choices independently disabled by default.

### Selection and repair

- `2a87b9a2f`, `86fe40998` and `fd3a5a497` implement
  [I](qualification-results.md#i--release-selection-and-pending-work).
  The first offer spent the execution window on paging. A full
  200-position release left only 40 seconds of slack at the
  conservative quote. Give the operator up to 30 minutes to read,
  then revalidate the displayed terms and start a new five-minute
  operation clock on approval. Keep the original authorization
  checks in force throughout.
- The input partition control first proposed a chain longer than
  the 32-level plan limit. Keep the refusal and exercise a valid
  graph with independent groups and a cyclic contraction.
- Against `11dc4dfae`, SHA-256 of the Git binary diff was
  `ab424367df8259d70f39ef98c71a36b51760ed6f60f59601c84dce2bfa46cc8b`.
  The standards, test isolation, seven link checks, 21 lint,
  type and format tasks, bundle, engine dependencies, seven builds
  and 14 test tasks passed. The six packages passed 14,910 tests
  with 13 skipped. The CLI passed 39,772 with 92 skipped. The
  full test command used at most six workers per package and
  took 14m13.735s with no cached tasks.

### Named readers and inspection

- `44c07f276` and `e7a5ff76d` implement the closed peer exchange and
  coverage reconstruction. `84b11a0bb` introduces [reader 2](../../../reference/shared-core/database-schema.md#private-child-evidence).
  `6e9892c24` connects the governed trials and [local inspection](../../../reference/cli/chat-session.md#release-review-in-an-enabled-pilot).
  The [J](qualification-results.md#j--named-readers-and-independent-evidence)
  and [K](qualification-results.md#k--committed-results-and-independent-accounting)
  records describe the controls, corrections and remaining limits.
- The first run stopped after 13 of 14 tasks to address two lint
  findings. Handle a missing disposition inside the settlement
  guard and clean up the history timer on popup close. Against
  `fd3a5a497`, the Git binary diff for `apps` and `packages`
  initially had SHA-256
  `f9c14afe2214a6079caad9fe291bcd43fdd57c40d4d9c29ca50a8a108ba68c4e`.
- The next run started on
  `0f9243991a7264a642d21c1d6d2f148085ba46f4e5960ababedb93c11adc523b`.
  A second format pass reflowed only the upgrade test after the
  database package had completed. A whitespace comparison verified
  that change. The final application and package diff had SHA-256
  `2c90c6b7ea6a21d21aee9d3965a832d343095ae36f9339202399f24ec2520744`.
  The six packages passed 14,934 tests with 13 skipped. The CLI
  passed 39,795 with 92 skipped. The test command took 13m47.66s.
  Twelve of the 14 tasks used the cache. The CLI ran in full.
  The 119 database files passed again on the final tree in 88.92s.
  Test isolation, standards, links, 21 lint, type and format tasks,
  dependency checks, the bundle, seven builds, 14 test tasks and
  the migration match passed.
- Both independent review rounds cover the whole step starting at
  `0c19a9650`. The controlled checks alone cannot enable a wider
  audience, human acceptance or general availability.

## 2026-12-30 · I–K · First integrated review

- Three independent reviewers covered `0c19a9650..d2f7caff7`.
  Changes requested. The [reproductions](qualification-results.md#ik--first-independent-review-checks)
  and the separate [pool regression](qualification-results.md#mixed-route-capacity-under-question-pressure)
  describe the corrected cases. Keep the latter in both the next
  independent review and the fresh cumulative round.
- The reviewed code exposed a reservation, progress and time
  forecast gap. The operator could not retain just the live
  result when storage was available. Late cleanup, expiry,
  independent withdrawal, exposure receipts and recovery needed
  separate checks. The six new release reproductions failed
  against the reviewed revision. The interrupted SQLite writer
  control passed at six distinct exits.
- The application and package diff against `d2f7caff7` had SHA-256
  `4d856a305878bbddaf468f2fa446c32e9531216a36a118e3f84ce588b5fc0d24`.
  Test isolation, standards, links, formatting, lint, types,
  package dependencies, bundle closure and builds passed. The six
  packages passed 14,946 tests with 13 skipped. In the first full
  CLI pass, 39,810 tests passed, 92 were skipped and the unchanged
  [cold wrap control](../../../../apps/cli/src/render/tui/chat-projection.test.ts)
  measured 13.219 against a threshold below 13 with six workers.
  The complete file passed three consecutive times in isolation
  with one worker, 150 tests each. No change to code, thresholds
  or test selection in the full repeat.
  The repeat took 12m25.471s. All 14 tasks passed with 12 cache
  hits. All 39,811 CLI tests passed with 92 skipped. The final
  seven builds and seven link checks passed.
- `02c37c7e6` corrects the mixed-route reservation. `d3273694f`,
  `2a7f32bbd` and `b6fe526fb` correct the shared definition,
  engine and database. Two independent design reviews and a
  recheck preceded [ADR-0291](../../../decisions/0291-bind-job-controls-to-the-displayed-operation.md)
  in `0c9517cd6`. Record it here because `b93b06bf0` already
  applies the shared progress and control rules in both hosts.
  L retains the wider interaction and qualification checks.

### 2026-12-30 · I–K second review corrections

- Three new reviewers examined scheduling, retention and interaction
  on `400d807a0`. Their [controls and results](qualification-results.md#ik--second-independent-review-checks)
  include the mixed-route decision check and the release rotation
  regression. The current comparison pilot never asks questions.
- `f8a37f48f` keeps rotation across batches, records uncertain
  exposure and retires withdrawn applications individually.
  `0e7168d9e` bounds expiry work on contention and detects stale
  historical views. `6bba6bb67` binds requests to rounds, fences
  late reads and preserves the operator's displayed decisions.
- The application and package diff against `400d807a0` had SHA-256
  `0dd2f2e139b37819ca74f4b9775e337a563387b680978df4d1fa443bbb39d845`.
  Isolation, links, standards, formatting, lint, types, engine
  dependencies and bundle closure passed. Four database tests
  timed out during a shared delay of about 163 seconds. Repeat
  on the identical tree with sleep inhibited, the same six-worker
  ceiling, thresholds and selection. The repeat passed all 14 tasks
  in 14m11.552s with five cache hits. The six packages passed 14,949
  tests with 13 skipped. The CLI passed 39,832 with 92 skipped.
  Seven final builds and the migration check passed.

### 2026-12-30 · I–K cumulative review

- Two fresh reviewers independently examined `0c19a9650..ac7526b94`.
  Their [mixed-route probes](qualification-results.md#ik--additional-cumulative-checks)
  agreed. Four further findings required corrections. Preserve the
  original risk level of two high and two medium findings.
- The six Enter controls failed on the original code. Five reader
  revalidation cases and five hold and balance cases failed
  independently before correction. The repeat passed all 20 exchange
  tests, 16 displayed-action tests and five balance and settlement
  controls. The release suite also exercises denied consent and
  expiry on both origins. No limits were loosened.
- Package coverage at the second-round correction passed 14,949
  tests across 568 files with 13 skipped. It measured 94.30% lines
  and 91.31% branches. The next application and package diff against
  `ac7526b94` had SHA-256
  `5c45e3e5b6fc611878aef70718b18d1b1c590341a937dd5258dfcd17dc35fadf`.
  The 21 lint, type and format tasks, links, test isolation,
  architecture, dependency and CLI closure checks passed.
- `282604205` retires observed identity losses, `750cbfb59`
  binds launch and repair to current balances, protects holds
  against key repeats and closes fully verified work. All 14
  test and build tasks passed with six cache hits in 14m42.682s.
  The six packages passed 14,954 tests with 13 skipped.
  The CLI passed 39,848 with 92 skipped, including all 102
  release host tests. Seven final builds and the migration
  check passed.

### 2026-12-30 · I–K cumulative recheck

- Two fresh reviewers examined `0c19a9650..eb6dca0de`. The
  [controls](qualification-results.md#ik--grant-forecast-and-live-history-controls)
  include the independent planner comparison. Six further findings
  required correction, two high and four medium. Package coverage
  at the preceding correction passed 14,954 tests with 13 skipped,
  94.31% lines and 91.31% branches.
- The new checks reproduced five exchange failures, two grouping
  failures and seven historical reader failures. Eight CLI cases
  failed against the old implementation including the active hold.
  The focused repeat passed 69 engine tests and 109 CLI tests.
  The full diff against `eb6dca0de` had SHA-256
  `a22782c4dce819772995ec262ff5239ea6472c28aad9615d57b737644b51eb04`.
  The repeat on that exact diff passed all 21 lint, type and format
  tasks, links, test isolation, standards, engine dependencies and
  CLI bundle closure.
- `7dacbc0b3` corrects shared grants, pending capacity and
  reconstruction. `adc94e95c` corrects chat ownership, live billing
  and held readers.
  All 14 test and build tasks passed in 13m22.985s with six cache hits.
  The six packages passed 14,969 tests with 13 skipped. The CLI
  passed 39,850 with 92 skipped, including all 104 release host
  tests. All seven final builds and migration synchronization passed.

### 2026-12-30 · I–K review of authorization and displayed evidence

- The next two independent agents examined `0c19a9650..2d2c3df5c`.
  The previous correction passed package coverage with 14,969 tests,
  13 skipped, 94.45% lines and 91.29% branches. The pool matched
  the independent reference on all three routes. One high and
  three medium findings affected the controlled profiles.
- [Eleven reproductions](qualification-results.md#ik--reader-checks-and-section-controls)
  failed with the previous runtime. After correction the focused
  checks passed all 49 engine tests and the six affected CLI cases.
  Isolation, links, standards, 21 lint, type and format tasks, engine
  dependencies and CLI bundle closure passed. SHA-256 for the diff
  against `2d2c3df5c` was
  `c928c561c1151d3124fb1dd4922eb32a2d52b58b636f669313026293b1ba8942`.
- The focused scheduler repeat passed 101 tests in the same nine
  files, including 16 pool controls and 22 limit tests.
- `e4b51853c` and `a3c33d852` contain the corrections. The
  complete run passed 14 of 14 tasks in 13m39.259s, with six
  cached. Packages passed 14,973 tests with 13 skipped. The CLI
  passed 39,855 with 92 skipped, including 109 release host
  tests. The final seven builds and migration sync passed.

### 2026-12-30 · I–K review of approval lifetime and stop

- Two fresh agents reviewed `0c19a9650..2eee7e698`. The mixed-route
  references matched every claim. One high, two medium and one low
  finding reproduced in [fourteen failing cases](qualification-results.md#ik--approval-lifetime-and-delayed-decisions).
  A separate fast-reader control from L also failed before correction.
- The focused checks passed 26 engine cases, five exchange cases,
  53 release cases and three delayed discard and fast-reader checks.
  Isolation, links, standards, 21 lint, type and formatting tasks,
  engine dependency limits and CLI bundle closure passed. SHA-256
  for the diff against `2eee7e698` was
  `0a19ccb07b1e03db5b45049a344ec396be4cfc6e727b69ef2695c9adfefd0a6f`.
- `51d357abd` and `434dbbe81` contain the corrections.
  All 14 test and build tasks passed in 14m52.84s. Packages passed
  14,973 tests with 13 skipped. The CLI passed 39,871 with 92
  skipped, including 123 successful release host checks.
  The final seven builds and migration sync passed.

### 2026-12-30 · I–K review of remaining work and notices

- Two fresh agents examined `0c19a9650..9de2ba143`. The package
  coverage run on that revision passed 14,973 tests with 13 skipped,
  94.45% lines and 91.29% branches. Two medium findings affected
  section controls and visibility of a failed storage promise.
- [Six regression checks](qualification-results.md#ik--section-completion-and-failed-storage)
  failed before correction. The focused run passed 29 engine tests
  and eight host tests. Isolation, links, standards, 21 lint, type
  and formatting tasks, engine dependencies and bundle closure passed.
  SHA-256 for the diff against `9de2ba143` was
  `271a873f60cab2d4526b16d7aae00c07f26bccfdf91897ddb2e839aacb3bc128`.
- `dbfe9c745` and `5ac422e17` contain the corrections.
  All 14 test and build tasks passed in 14m29.387s. Packages passed
  14,976 tests with 13 skipped. The CLI passed 39,873 with 92
  skipped, including 125 successful release host checks.
  The final seven builds and migration sync passed.

### 2026-12-30 · I–K review of conditional order and reservations

- A fresh reviewer examined `0c19a9650..8a7ed04cd`. The route
  reference agreed on every claim. Two medium findings affected
  pending controls and the remaining allowance for a failed recheck.
- [Six checks](qualification-results.md#ik--conditional-order-and-released-reservations)
  failed against the previous code. The focused run passed 35 engine
  and 16 host tests. The repeated 972 schedules and 57 repair trials
  agreed with the expected work and spend. Isolation, links, standards,
  21 lint, type and format tasks, engine dependencies and CLI closure
  passed. SHA-256 for the diff against `8a7ed04cd` was
  `f66fab24e49a72c8ab94eff5a42fe823fd8220dc1500952d555be941ce4f9de3`.
- `c38e59c37` and `a1c6de42a` contain the corrections.
  All 14 test and build tasks passed in 14m35.24s. Packages passed
  14,982 tests with 13 skipped. The CLI passed 39,874 with 92
  skipped, including 126 successful release host checks.
  The final seven builds and migration sync passed.

### 2026-12-30 · I–K implementation review complete

- After both independent rounds and the recorded corrections, a fresh
  cumulative review of `0c19a9650..e278a5924` found no remaining
  finding. The reviewer covered scheduling, assignment, spending,
  history, authority, both popup flows and the changed contracts.
  [Package coverage and additional controls](qualification-results.md#ik--cumulative-verification)
  passed on the same implementation.
- A separate independent defensive review of the same 80 files
  confirmed recipient isolation, one reviewed action at a time,
  withdrawal, history and removal, independent usage links, paired
  request reservations, last-seat routing and dependency boundaries.
  No conformance issue remained. Local history stays unencrypted.
  Expiry can precede physical cleanup. No rollout decision changed.
  Continue with [step 5](implementation-plan.md#delivery-sequence).

## 2026-12-30 · L–N · Controls, repeatable procedures and editing

- [Step 5](implementation-plan.md#ln--operate-rehearse-and-integrate-a-change)
  starts at `e83d8c7ee` on development. The control decision
  [ADR-0291](../../../decisions/0291-bind-job-controls-to-the-displayed-operation.md)
  first applied during I–K. The reviewed [case format](../../../reference/contracts/workflow-cases.md)
  and integration decisions, operator settings, user study and plan
  are in `ba0d62038`. The draft review required separate admission,
  recorded producer and consumer identities, visible limits on
  historical conclusions and an independent test observer.
- [L](qualification-results.md#l--inspection-during-an-active-job)
  makes Activity reachable during work. The ten initial keyboard
  failures and the early, middle and late progress controls led to
  changes in routing and the order of visible information. Review
  of the changed help pages preceded the legend update. The four
  mounted combinations preserved drafts and stopped the intended
  operation before any send.
- [M](qualification-results.md#m--from-supplied-inputs-to-a-new-run)
  adds three independent, initially off operator preferences.
  The inspected definition and examples have distinct saves.
  Three preference checks, eleven history checks and three real
  history comparisons failed during development. Use the engine's
  effective step type, recognize manual runs in the current project,
  and keep private, incompatible or ambiguous records unavailable.
  The read-only comparison reports what the history can establish.
- [N](qualification-results.md#n--matched-editing-controls) ties
  an edit and independent test evidence to one current candidate.
  The fixture uses the native write, command and undo owners. The
  portable diagnosis runs with supplied logs and a new platform.
  It grants no editor access. Publication remains separate.
- Static checks on the 71-file diff passed test isolation, seven
  link checks, import boundaries, engine dependencies, CLI bundle
  closure and 21 lint, type and format tasks. The text search matched
  two pre-existing comments. No runtime dependency changed.
  SHA-256 for the diff against `ba0d62038` was
  `b3e35eb0973fa647d1174637ca56c7c5df93b0517643ba424241fa8785c6a3f6`.
- The first full run had six failing expectations. In both renderers
  searches for history could land on the new comparison setting.
  Six ranking checks failed before the correction. Put history first
  for ambiguous queries and keep explicit searches for authoring
  controls. The two settings and history suites passed all 176 checks.
  Include Ctrl+↓ in the host help order and require the new engine
  constructor to prove local execution, reviewed cases and both
  deadlines in the existing inventory check. All 20 focused checks
  passed. The repeated static checks and full suite used 74 files
  with a diff SHA-256 of
  `427c956ea922df311a5654783ce1f7fe320007ab31a12dd6fb4476f4cda2f699`.
- Shared `aec6ebe85`, core `71daa1a73`, authoring `ec5506361`,
  database `503d05f95` and CLI `83f872e6e` carry the implementation.
  The 14 test and build tasks passed in 13m13.785s. Packages passed
  15,063 tests with 13 skipped. The CLI passed 39,994 with 92
  skipped. The final seven builds and migration sync passed.

## 2026-12-30 · L–N · First integrated review

- Three reviewers independently checked `e83d8c7ee..a1143f5b9`.
  [Reproduction and results](qualification-results.md#ln--first-review-corrections)
  cover custody, history, cancellation, approval and evidence. The
  separate reporting reproduction matched the workflow finding.
- [M · Review scope](qualification-results.md#m--changed-obligations-and-historical-evidence)
  changed at `0f6365118`. Both directions of an independence change
  on identical inputs and graph failed before correction. Keep both
  producers and every downstream check in the advisory list. No
  rehearsal selection or execution permission changes. CLI
  `a3fceb4da` reports the bindings and obligations. Effective
  input checks use `b49ec69c1` and `990b16325`.
- [L](qualification-results.md#l--card-and-control-ownership) changed
  at `2492481bb`. The first workspace run exposed two failures
  recovering from terminal suspension. Stop that run, restrict the
  measurement exception to hidden layout and repeat both checks
  with the 16 Activity cases.
- [N](qualification-results.md#n--one-root-independent-checks) uses
  `b49ec69c1` and `106604ee0`. Check the whole expected candidate
  and retain uncertain outcomes independently of freshness. Bind a
  controlled root editor to both hosts and existing journal and
  permission owners. [Five measured repetitions](qualification-results.md#n--matched-runs-after-review)
  on each of 40 combinations produced 200 observations. The initial
  read counter reused the same absent ID ten times, masking nine
  misses. Use distinct missing IDs in each job.
- Against `a1143f5b9`, the final code diff covered 48 files, SHA-256
  `d3b2381b05843f2b7cdf4cf37ae39f039da98354a4ed4526104880105be0a244`.
  The four type search matches were comments. Test isolation, link
  checks, all 21 static tasks, dependencies and CLI closure passed.
  The repeated 14 test and prerequisite tasks passed in 12m51.808s.
  Packages passed 15,071 tests with 13 skipped. CLI passed 40,040
  with 93 skipped. The opt-in coding measurement also passed
  separately. The seven builds and migration check passed.
  Reran the [mixed-route control](qualification-results.md#mixed-route-capacity-under-question-pressure)
  with its eight companion suites. All 101 passed.

## 2026-12-30 · L–N · Second integrated review

Three new reviewers independently examined `f92de6cea` on
`development`. [The second review controls](qualification-results.md#ln--second-review-corrections)
record the reproduced issues, the independent verification of both
requested corrections and the limits of each result.

- L · Protect a pinned question from the Escape that closed Activity.
  Keep cost and settlement after a root check loses access. Test six
  mounted withdrawals with the last reader held. The scheduler also
  matched all 25,139 reference claims.
- M · Require complete evidence on both sides. Preserve earlier
  samples for the same review only. Identify a faulty producer first.
  Match repeated durable starts and retain publication status on a
  late cancel. The independent reviewer confirmed the five affected
  steps and eleven executed nodes for either change of obligation.
- N · Check the actual operation after ordinary admission. Distinguish
  a valid duplicate and a pending expected write from invalid input
  and conflict. Reject a command claim after even a temporary input
  change. The new probes first failed in two core and ten CLI cases.
  All 237 core controls passed after correction. Six CLI files passed
  138 with one opt-in measurement skipped.
- The 27-file correction against `f92de6cea` had SHA-256
  `5bed60b5f38bac5691076fd0448cc04c3208bb3ec1d0e98a050f10594028a555`.
  The 14 test and prerequisite tasks passed in 13m31.58s. Packages
  passed 15,073 with 13 skipped. CLI passed 40,064 with 93 skipped.
  Two test files still had lint errors in matcher and mock typing.
  Correct those assertions, type the notice mock and exercise the
  asynchronous outcome explicitly. The corrected code diff
  `5e7be7d9f27843409103b8058ce8450bff981b6fb3d1bef06197af52612e02ac`
  passed 21 static tasks, test isolation, link checks, the engine and
  bundle checks, 101 core, 16 authoring and 71 CLI tests, all seven
  builds and migration sync. The type search found one comment.
- Commits by scope were `e6bddb25e` and `c86e7a8a3` for N,
  `365c3db38` and `9a4110530` for M and `af276fc16` for L.
  Apply D64 to the cumulative result.

## 2026-12-30 · L–N · Cumulative review

Three fresh reviewers compared `e83d8c7ee..d681eeed3` after both
implementation rounds. [Review across all changes](qualification-results.md#ln--review-across-all-changes)
records the five reproductions and repeat checks.

- N · `3c565895f` and `219cda95c` protect a pending publication and
  identify missing support before confirmation.
- M · `3c4a7fdfd` matches every recorded terminal to a preceding start.
- L · `2f078de3e` retires a withdrawn optional check and keeps unrelated
  alerts visible.
- The 13-file correction had SHA-256
  `fcc1ce17fd3f3d905f99e2c9bf873071622505072e84240b1ca1546bc61ca753`.
  All 21 static tasks, isolation, link, import, bundle and standards
  checks passed. The fourteen test and prerequisite tasks passed in
  13m9.954s. Packages passed 15,073 with 13 skipped. CLI passed
  40,071 with 93 skipped. Seven builds and migration sync passed.

## 2026-12-30 · L–N · Second cumulative review

Three fresh reviewers compared `e83d8c7ee..8177c7418`. See the
[second cumulative controls](qualification-results.md#ln--second-cumulative-controls)
for the six reproduced findings. The packages run on `8177c7418`
passed 15,073 tests with 13 skips. Line and branch coverage were
95.365% and 91.897% in core, 96.832% and 92.646% in LLM and
97.378% and 93.080% in MCP.

- M · `43bc14ab4`, `c4bee7bcd` and `edb280313` preserve readable
  explanations and reject inconsistent history. Both directions of
  the changed independence obligation passed in the CLI and the
  independent reviewer confirmed all eleven executed steps.
- N · `095b0fed6` counts intervening changes while the owner settles
  the write. Preserve exact session permission where applicable.
- L · `f6e4d17ec` protects synchronous subscribers and pinned
  checkpoints and avoids attaching to a closed release view.
- The first diff had SHA-256
  `c4338429b764bae8bcf94871cf1b64175ed980342a13e0ff4cf3eceaac7fc0c7`.
  Isolation, links, 21 static tasks, engine and CLI checks passed.
  Packages passed 15,073 with 13 skipped. CLI passed 40,077 with
  93 skipped. Two Home expectations still used the old separator.
  Change those assertions to verify the actual display rows.
  The final diff had SHA-256
  `920514fa8256b55852f7e8226aa5dc4bf00bda5d09d39c8b04e8a6e940ca2589`.
  The type matches were two comments. All 21 static checks, 382 CLI
  tests in the eight affected suites, seven builds and migration
  sync passed on repeat.

## 2026-12-30 · L–N · Third cumulative review

Three fresh reviewers compared `e83d8c7ee..75ff2df74`. The
[third cumulative controls](qualification-results.md#ln--third-cumulative-controls)
cover six reproduced findings and the additional release check.

- N · `55abbab2c`, `04b3f3fdf`, `427e07ff9` and `3cb0de4c3` carry
  the prepared row through the registry and current operation.
- L · `56e1c167e` protects held keys and selected attempts.
  M · `80d70cb1c` reconciles starts and outcomes in order.
  See the contract updates in `7569b2084`.
- The first diff had SHA-256
  `7cb4a5119f1339e5c193c532614516f6dc0c3a893255748b016e498a3bdb8e5d`.
  Packages passed 15,073 with 13 skipped. The CLI passed
  40,088 with 93 skipped. The second diff added the managed release
  correction, two controls and the contract updates. SHA-256 was
  `e78ccbf9467a72bf0f7be3b9a5b1abf844a56d24ef7c9d93c11f17159874a7da`.
  The nine affected CLI suites passed 462 with 23 skipped.
  Both runs passed isolation, links, all 21 static tasks, engine
  dependencies and CLI bundle closure. The type search matched three
  comments. All seven builds and migration sync passed.

## 2026-12-30 · L–N · Fourth cumulative review

Three fresh reviewers compared `e83d8c7ee..e6659ae6e`. The
[fourth cumulative controls](qualification-results.md#ln--fourth-cumulative-controls)
cover three high and three medium findings. All reproduced locally.

- N · `62477227f` and `10899e2dc` require a confirmed exit or
  denial and an independent observation of the same command.
- L · `207899788` protects other held decision keys and preserves
  the reading offset on withdrawal of a separate permission.
- M · `cc99c4105` and `0d6851b98` match the writer's project and
  check authored gate decisions in order. See `20ef373b7` for
  the contracts.
- Diff SHA-256
  `fb3d06ed48353a354a4a0e099872e9a594d434173fcc7abebb81d79afd5bcb62`.
  Isolation, links, all 21 static tasks, engine dependencies and CLI
  bundle closure passed. The type search matched three comments.
  All 14 test and build tasks passed, six cached. Packages passed
  15,073 with 13 skipped. CLI passed 40,104 with 93 skipped.
  The repeat build and migration sync passed.

## 2026-12-30 · L–N · Fifth cumulative review

A fresh reviewer compared `e83d8c7ee..40c6e7615`. See the
[fifth cumulative controls](qualification-results.md#ln--fifth-cumulative-controls).
The reviewer's retest of the two corrections passed. The isolated
package coverage run at `40c6e7615` passed 15,073 with 13 skipped.
Lines and branches were 95.326% and 91.849% in core, 96.832% and
92.645% in LLM, and 97.378% and 93.075% in MCP.

- `558a509c8` guards the remaining held decision chords.
  `6378e186a` and `e0a94cb07` keep valid gate deadlines.
- CLI and reference diff SHA-256
  `15376e73b0505d0ef89051e5086d3fb17dfaa0067f3230df6fd3ac5e2d8c8f5f`.
  Isolation, links, all 21 static tasks, engine dependencies,
  bundle closure, the eight affected CLI suites (430 tests),
  seven builds and migration sync passed.

## 2026-12-30 · L–N · Gate and outcome review

The sixth cumulative review of `e83d8c7ee..d4f1cb1f0` found one
medium issue in historical evidence. Reproduce it in the
[history controls](../../../../apps/cli/src/authoring/run-comparison.test.ts).
Submit a generic completion for an approval, change the pause
type or supply input in place of approval. All three results were
incorrectly admitted. A second run also detected a completed run
after an expired gate, a failed ordinary attempt and a pending
retry. Require the [engine's own decision rules](../../../../packages/core/src/engine/gate-decision-fit.ts)
and a compatible last state for every recorded step. The reviewer
independently passed 128 rehearsal pairs, five chord controls and
eight integration checks.

The first change passed 380 tests across five CLI suites. The
complete change in `8aae04173` and `7fdf325e4` passed all 383,
including 49 history controls. Both runs passed isolation, links,
21 static tasks, engine dependency and CLI closure checks, seven
builds and migration sync. The complete diff SHA-256 was
`5bc565afecc862150efafd8238b994bd2a91ae5c36f46b6bdb3e28845f39f494`.

## 2026-12-30 · L–N · Implementation review complete

A fresh reviewer examined the full 116-file cumulative change
`e83d8c7ee..7fdf325e4`. No open blocker, high, medium or low
finding in the controlled scope. Of the 715 passing tests,
551 covered the CLI, 146 core, authoring and database and 18
selected Home, shell and decision paths. One optional measurement
was skipped. Independent replay produced identical outputs for all
eleven steps in both directions of the independence change. Both
reports flagged `al`, `ar`, `combine`, `check` and `answer` and
withheld resolution on the historical pair. The reviewer checked
the two hosts and renderers, approval handoff, gate type, deadline,
terminal consistency and the actual journal row. No new dependency,
engine platform or provider boundary change.

The independent defensive sitting covered the same range after
functional signoff. All 720 selected tests across 23 files passed.
No open finding in the supported paths. The reviewer verified
decision ownership, withdrawal, settlement, preferences, isolated
rehearsal, separate publication, history exclusions, root editing,
exact candidate and test selection, command outcome and covered
undo. The integration pilot requires an owner able to observe every
relevant change and independently confirm actual test execution.
No live service, human usability or platform qualification follows.
Keep promotion, required CI and publication separate.

## 2026-12-30 · O · Controlled qualification

The [protocol](implementation-plan.md#o--qualification-and-rollback)
in `b515ce5d9` covers the final controls. In `a1e47923e` and
`4ae3b712b` extend the [mixed route and independence checks](qualification-results.md#o--changing-routes-and-obligations)
for ADR-0281 and ADR-0292. The targeted run passed 109 core,
16 authoring and 15 CLI tests. The comparison pilot always uses
`mayAsk=false`. The mixed case comes from the scheduler controls.
An objective-only revision keeps the graph and example unchanged.
The report highlights the affected producers and their consumers.
Rehearsal still executes all eleven steps.

The first 60 mounted runs missed early progress in 14 cases.
In `eabc61a9b` shorten coalescing during the initial updates.
The clock regression and the repeated [mounted control](qualification-results.md#early-progress-and-repeat-measurements)
passed. In `9be5c616c` check the installed clean and upgraded
stores. In `640979e56` update the English and Turkish operator
manuals and generated site. [Qualification results](qualification-results.md#o--qualification-on-macos-arm64)
include the 16 installed driver controls, negative model results,
coverage by claim and rollback procedure. No wider exposure.

The 25-file diff from `9d9823b07` had SHA-256
`82b93f8d96ff0b17c90c2c58dd7b224c946cd079992e198b48eeb523e8efb055`.
Isolation, links, the standards scan, 21 static tasks, engine dependency
and bundle checks passed. All 14 build and test tasks passed, six from
cache. Packages passed 15,086 tests with 13 skipped. CLI passed 40,120
with 109 skipped including the opt-in driver trials. Seven repeat
builds and migration sync passed. Tool typing, lint and 23 smoke harness
tests passed. The manual checks, 19 installer checks, site types and
browser checks passed including search and mobile navigation.

## 2026-12-30 · O · First independent review

Three reviewers examined `9d9823b07..9dfa28da6`. Their checks
included the plan, both manuals, the built site, migrations, the
installed and mounted tests, delivery, launch feedback, accounting,
the pool and comparison reports. The first review found these issues.

- **High.** The installed test could resolve a different operator home
  in a worker thread. Only run on a fork. Check the native home before
  importing the installed owners. Place the isolated project and marker
  beneath that home. A separate thread probe stopped before loading a
  deliberately absent distribution. The normal installed checks require
  a matching inventory and forked workers.
- **Medium.** Rehearsing just the baseline produced an incomplete
  revision. The control had ignored that status. Run the full suite
  for each mask, propagate completion and compare actual outputs.
  Independent replay passed 112 examples across eight suites and
  all 64 ordered baseline comparisons. The prior function returned
  an empty list in both directions of the A change. The current
  result names both producers and all three consumers.
- **Medium.** A correct cost total alone did not prove root coverage.
  Matching observation counts did not prove exact membership.
  Check the [root, model, reads and targets](qualification-results.md#o--host-frame-limit).
- **Medium.** Use the shipped renderer's frame limit and check the
  terminal contents. Keep earlier accelerated timings separate.
- **Medium.** Disabling tools leaves saved false keys. Distinguish
  resetting keys before using a strict reader from hiding the tools
  in the compatible build.
- **Low.** Reset an old dismissal timer when another review starts.
  The new clock control observed nine notifications where ten were
  due. On confirmation make the first update due after 1 ms, coalesce
  seven updates at 24 ms, then return to 80 ms. Check rapid reuse,
  duplicate suppression and no extra requests.
- **Low.** Identify the failed member independently of request order,
  date the guide to the development build and explain the two saved
  IDs, separate example files and full rehearsals.

The scheduler reviewer independently replayed the 576 schedules.
Substituting the prior pool alone disagreed with the oracle on 57,
42 and 21 of 192 schedules at widths one, two and four respectively.
The current pool passed all 576. In 12,288 additional fresh pools
with changing windows, all question masks and flat or chained jobs,
231,962 claim decisions included 28,628 last seats for feasible
independent jobs and 24,658 for questioners with no such job available.
No resident remained. These isolated controls cover a condition
absent from the ordinary comparison pilot.

### Full coverage and first review retest

On `9dfa28da6` run `pnpm coverage --maxWorkers=6 --minWorkers=1`
with a fresh report directory. Vitest ran 2,100 files with 13
skipped and 55,206 tests passed with 123 skipped. Using the package
paths in the LCOV report gives these line and branch totals.

| Package | Lines | Branches |
|---|---:|---:|
| Core | 34,103/35,775 (95.33%) | 15,244/16,594 (91.86%) |
| LLM | 17,817/18,400 (96.83%) | 6,767/7,304 (92.65%) |
| MCP | 2,748/2,822 (97.38%) | 1,224/1,315 (93.08%) |

The subsequent corrections in `3b2a0a137`, `37d4c5182`,
`edd9f8521` and `72bfce78a` left these package sources unchanged.
This statement covers only those four corrections and the three
LCOV packages. The CLI changed during that interval. Later development
through `24bd72070` changed core as well. The count and percentages
above are historical and cannot qualify a later revision.
Their 18-file diff SHA-256 was
`3502fae4a6811874701b51badc7c9acca1f07aa6920e4f60c1cf6e202d7d6d5f`.
All 21 static tasks, isolation, standards, links, engine and CLI
checks, 152 focused CLI tests, seven builds and migration sync
passed. The 16 opt-in installed cases run separately. The two
manuals, installer checks, TypeScript browser checks and website
smoke passed including mobile navigation, search and all templates.

## 2026-12-30 · O · Second independent review

Three new reviewers examined `9d9823b07..72bfce78a`. No blocker,
high or medium finding. The renderer reviewer passed five targeted
controls, including all 576 schedules and 64 comparisons. All 16
additional mounted trials showed a partial result with remaining
work. Eight used no forced navigation flush. Every trial used four
seats at peak and none at settlement. The package reviewer confirmed
isolation, pricing and recovered identities. The evidence reviewer
checked the trial totals, both manuals and the generated site.

Four low findings were verified.

1. A completed display can still say zero running. Require the
   displayed numerator to reach ten and stay below its denominator.
   Also reject a difference warning ahead of a checked result.
2. Checking for a gate ID anywhere in the list allowed duplicates
   or a wrong associated node. Require one row with exact run, node,
   gate and approval type after removing the three preferences.
3. Register the test connection cleanup before migration so a failed
   migration cannot leave the handle open for the rest of the process.
4. Limit the older-reader reset instruction in both languages to
   the three saved workflow switches. Other preferences remain intact.

## 2026-12-30 · O · Implementation review complete

The corrections in `3fc1226c0`, `59661e66e`, `d8f176a37` and
`00de51505` passed tool typing and lint, isolation, links, the
standards scan, 21 static tasks, 30 focused tests, engine and bundle
checks, seven builds, migration sync, both manuals, 19 installer
checks and browser checks. Their eight-file diff from `72bfce78a`
had SHA-256
`1a6bee3a8a7cde0d34572f3c4aa2749c6994ee9b5c8809a156e124f1f37fd2b2`.
The [60 rendered trials](qualification-results.md#o--visible-partial-progress)
passed the stronger partial and warning checks. The 16 opt-in cases
ran against the [new installation](qualification-results.md#o--installed-package-after-both-reviews)
and passed with the complete roster, cost and evidence checks.

A fresh cumulative reviewer checked all 30 files in
`9d9823b07..00de51505` after the two rounds and corrections.
No blocker, high, medium or low finding remained in the controlled
scope. A separate queue implementation confirmed all 576 schedules,
4,608 grants and 2,112 held questions with no resident left.
Eight different saved IDs gave 112 passing examples and 64 ordered
baseline comparisons. All 56 changes marked exactly the expected
historical obligations. Four consecutive reviews delivered 40
coalesced notifications without a pending timer after close. Source
hashes, both editions of the guide, the generated site and the
packaged control boundaries agreed.

The separate D64 defensive sitting on the same range closed with
no finding. It inspected temporary profile isolation, scripted
providers, parent and child usage, closed sessions, retention,
synthetic upgrade, explicit gate selection, storage and launch
consent, removal and operator guidance. Step 6 changes notification
timing in the live path and adds no new launch, command, network,
credential or IPC authority. The package runner requires the
separate inventory and revision check before opt-in. The reviewer
inspected the controls statically. The author repeated the installed
cases separately.

Keep the [launch timing miss](qualification-results.md#o--visible-partial-progress)
and the [remaining gates](README.md#what-remains-before-acceptance)
open. This checkpoint submits the integrated implementation for
review. Required CI, platform evidence, phase acceptance and release
approval are separate.

## 2026-12-31 · O · Integrated checks on PR #118

[CI on `8ce16423c`](https://github.com/HodeTech/Relavium/actions/runs/52838244277)
found drift in the source-only test inventories. Local collection
reproduced all three differences. The command suites grew from 87
to 98 cases for run and from 79 to 91 for gate. The permanent usage
set grew from 671 to 672 with the cascading-reference refusal.
Keep the independent counts, exact file sets, 141 controls, 556
witnesses and 71 native children. The collector and provenance
tests passed all 22 checks with the new counts.

The two chat controls refused a 30-second case budget for the
257-round replay. Repeating the run controls after correcting
their inventories exposed the same issue with a 20-second budget
for comparing real histories. Both tests now inherit the runner's
budget. The isolated checks still require 15 seconds. No round,
assertion, database operation or history check was removed.

The first local workspace run had one CLI failure after 1,067 ms.
The refused durability join case used a one-second wait for MCP
cleanup. It now waits for one call with the same configured poll
as the other cleanup cases in that file. The open database,
outstanding owners, unresolved invocation, simulated deadline and
exit code checks are unchanged.

The [dock timing retest](qualification-results.md#o--dock-feedback-after-review)
covers a separate rendering correction. The dock asks Ink to flush
a new review label after commit. A failed flush provides no approval
or evidence of visibility. The panel test failed with the old
implementation and passed with the change. It checks rejection,
unrelated updates, removal and a new label.

All five affected controls passed individually. Both baselines and
restored runs had zero failures. Changes to each control triggered
its expected witnesses. The combined tool, app and package diff
from `8ce16423c` had SHA-256
`ee10676097715694deb3bb7eeb294cd5e1159ae6a74dfceccf99e7beea48532b`.
The two reported regressions passed 109 core, 16 authoring and
15 CLI tests. The focused CLI run passed 630 tests with 16 opt-in
installed cases skipped. The ordinary workspace run passed all 28
tasks with 55,207 tests passed and 122 skipped across seven suites,
followed by seven builds and migration sync. Turbo reused 26 of 28
and six of seven tasks. The CLI tests ran afresh.

The initial Windows ARM64 installation job also timed out at
35 seconds while starting the first PowerShell case. Its test
and installer sources are unchanged. Check the next run of
[PR #118](https://github.com/HodeTech/Relavium/pull/118) separately.

## 2026-12-31 · O · First review of the integration corrections

Two new reviewers inspected `8ce16423c..3ba105f89` independently.
They verified the two reported regressions against the
[route and obligation controls](qualification-results.md#o--changing-routes-and-obligations),
the runner budgets, inventory pins, source digests and both hosts'
rendering and approval boundaries. No blocker, high or medium finding.
The author confirmed three low findings.

- The current tool guides still listed the former case counts. Update
  the [command inventories](../../../../tools/secrets-controls/README.md)
  and [permanent suite](../../../../tools/usage-coverage-controls/README.md).
  Keep previous measurements dated.
- Replacing one visible label with another needs its own regression
  check. Switch directly from `Release review` to `2 reviews` and
  require exactly one more flush. Keep removal and reappearance.
- The Activity key timing included two harness flushes. Preserve the
  original observations as assisted measurements and repeat all 60
  trials with [passive sampling](qualification-results.md#o--passive-activity-sampling).
  The launch observation already used passive sampling.

A copy that subscribed only to the presence of a label failed
the new replacement check. With the text dependency preserved,
all 151 focused tests passed. Both source hashes across the
static checks, tests, seven builds and migration check matched.
The two edits to CLI tests leave the shipped renderer unchanged.

## 2026-12-31 · O · Second review of the integration corrections

Two fresh reviewers inspected all 14 files in `8ce16423c..3830ede51`.
No blocker, high, medium or low finding remained. They reproduced
all three diff digests and checked the isolated counts, the shared
dock and both reports against the original
[route and obligation controls](qualification-results.md#o--changing-routes-and-obligations).
The separate defensive review found no change to isolation,
credential or launch authority, confirmation, billing or storage
access. These were read-only reviews. The author ran the checks.

The [33 ms p95](qualification-results.md#o--passive-activity-sampling)
runs from requesting a scripted review through owner confirmation
to the visible dock. The 7 ms p95 measures Down to visible Activity
content. Actual terminal Ctrl+Y feedback remains unmeasured.

For `3830ede51` the local Node 22.23.1 macOS arm64 package test
produced tarball SHA-256
`9cbce00ea3bfc526eb8711e073ff41a0492c52d52983f151aa9a27ca6dd1d8d7`.
All ten installed command cases passed. The installed file
inventory matched all 421 entries before each set. The four
[six-reader comparisons](qualification-results.md#o--installed-six-reader-decisions)
reconciled 20,600 synthetic microcents. All twelve
[release runs](qualification-results.md#o--installed-release-drivers)
passed across both hosts, three sizes and both repair choices.
The largest repair checked 201 children, 1,000 observations and
140,700 synthetic microcents. The drivers used scripted providers.
Keep [phase acceptance](README.md#what-remains-before-acceptance)
and publication separate from the PR checks.

## 2026-12-31 · O · Independent workload check

[CI on `250644e40`](https://github.com/HodeTech/Relavium/actions/runs/52844997677)
passed Windows ARM64 installation, all three CLI shards and all
usage and secrets controls. The W8 job stopped in the acceptance
tools before wire execution. The earlier checks missed another
independent count in the [outcome test](../../../../tools/causal-controls/outcome.test.mjs).
It expected 87 cases and observed 98. Reproduced locally with
75 passes and one failure. Keep a literal 98 here so this sample
can still detect a wrong declaration. Preserve both required
reader witnesses, short workload and false witness checks.

The corrected outcome suite passed all 76 tests. The complete
`pnpm test:acceptance-tools` run passed 1,320 without skips and
`pnpm check:wire-mutations` passed the 32-case matrix with isolated
source and restoration checks. The tool diff from `250644e40`
had SHA-256
`8213ee038be685e595365a3e857692ecf9be692ff616c197a729e59d07c2adc0`.
Two Home suites had local Vitest worker timeouts while loading
modules. All 44 cases passed on a focused repeat. The product
and the deadlines are unchanged.

The full repeat then passed 28 tasks, including a fresh CLI run.
Across the seven suites 55,207 tests passed and 122 were skipped.
Seven builds and migration sync passed. Turbo reused 26 of 28
tasks and six builds. Check required CI against the updated head.

## 2026-12-31 · O · Order of identifiers and stop feedback

Two independent rounds with fresh reviewers confirmed the outcome
fixture correction on `35c1636eb`. One reviewer counted 54 single
and 44 parameterized run cases. Another repeated the failing 87-case
sample and all 76 corrected tests. The [CI run](https://github.com/HodeTech/Relavium/actions/runs/52854367880)
passed all three required checks and the full local
`pnpm gate --profile fast --with-ci-owned --keep-going` passed
on that revision. The local run included the uncached CI environment,
coverage, package checks and every isolated control group.

The separate [SonarCloud report](https://sonarcloud.io/dashboard?id=HodeTech_Relavium&pullRequest=118)
on that head flagged six implicit sorts under `typescript:S2871`.
Preserve the existing ordinal order of origin IDs, graph dependencies
and read receipts with [the shared comparison](../../../../packages/shared/src/canonical.ts).
IDs can include digits, hyphens and underscores. A locale-sensitive
sort could change their order. Test the exact order in supporting
and dissenting evidence. Reversing input and edge declarations must
preserve the comparison. Reversing the parallel positions must
still fail review. Check every expected read occurrence in the
ordinary release suite, including repair.

The [stop feedback trial](qualification-results.md#o--visible-stop-and-active-readers)
now separates screen acknowledgement from release of busy readers.
The permanent regression covers six host and size combinations.

The focused checks passed five premise cases, 39 authoring cases,
six release inventories and six stop controls. A later workspace
repeat was interrupted to limit local load. Turbo serialized the
packages but Vitest started up to 17 workers alongside CLI lint.
Two cases failed during the repeat. The native resume JSON close
and Home withdrawal at finding 1 both passed in a focused run with
one worker and the original deadlines. The interrupted test and
static checks supply no full pass for the new revision. Use one
worker and one focused command at a time during development.
Keep integrated checks for the final revision.

### Two reviews of the ordering and stop controls

The first two readers reviewed `35c1636eb..b55ac55d9`. Removing an
unused import corrected a lint issue. Reversing edges alone left
dependencies in authored node order. Reverse the node list as well.
With both sorts removed in a temporary copy, the test failed at
`combine`. All 39 authoring cases passed with the implementation.
All six stop cases passed with the last 24 rows in place of the
emulator's entire scrollback. Both reruns used one worker.
Seven Markdown checks passed.

Two fresh readers reviewed `35c1636eb..02da8b912`. One identified
a missing screen assertion while the internal counts were correct.
`570c11045` requires the stopped marker and running count together
in each frame, including zero after cleanup. The last assertion
awaits integrated CI. The [remaining controls](implementation-plan.md#remaining-controlled-cases-on-development)
follow the same review procedure without more local test runs.

## 2026-12-31 · O · Final controlled cases before integrated verification

The [plan](implementation-plan.md#remaining-controlled-cases-on-development)
at `9fefbcc25` groups four changes. `260f747c8` covers rotation,
permit pressure and a delayed spare check. `9999b38fb` accounts
for each distinct contribution interval. `98b6304ef` shows review
scope on the first page in both authoring flows. `74c0462ab`
updates the CLI guide. See the [specific expected outcomes](qualification-results.md#o--review-scope-and-delayed-grants).

1. Two reviewers examined `9fefbcc25..74c0462ab`. A missing required
   input ends the example before engine start. `5919d430a` and
   `1dcbe749f` clarify this in the preview and documentation.
2. Two new reviewers examined `9fefbcc25..1dcbe749f`. A full resident
   pool could mask permit pressure. `2834ffcaa` keeps a second seat
   free and exercises both worker permits through release.
3. A fresh cumulative review of `35c1636eb..2834ffcaa` found no
   blocking issue. These reviews were static. The implementation
   changes the display and makes string ordering explicit. The
   original permissions, ledger, runtime deadlines, production
   limits and launch paths are unchanged.

The earlier successful local and required CI checks cover
`35c1636eb` only. Verify the final integrated revision with GitHub
Actions. Check the six `S2871` sorts from `35c1636eb` separately. The earlier [Ordering category](pr-118-review.md#original-sonar-report) includes several rules. An earlier
pass or a static review cannot close a runtime acceptance case.
[Phase acceptance](README.md#what-remains-before-acceptance) remains
open. No funded calls, participant trials, broader exposure, merge
or publication were authorized by these checks.

### 2026-12-31 · Remaining group 1 · From permission to final use

[Plan](implementation-plan.md#remaining-work-on-development--2026-12-31)
at `816094d5f`. [Checks](qualification-results.md#bh--permission-service-and-dependency-checks)
cover `0abbb5e86` and `6b611a587`. Reviewed through `fc97d5cda`.

- First independent core and CLI reviews plus the separate D64 sitting
  found an earlier question deadline hidden by teardown, nested withdrawal
  during a synchronous read, incomplete local use, duplicate origin lookup
  and unavailable opening guidance. Eight targeted failures reproduced.
  `6d376adda` and `7ad8e86f1` passed 89 tests across delivery, pool,
  guidance, source and reads.
- Fresh core and CLI reviewers found a lost wake below capacity and
  a shadowed context allowance. Both failed in isolation. They also
  requested a way to publish changes within a callback and one method
  lookup per eligibility check. `fe491b0ae` and `67ac32a57` passed 94
  tests in the same files. A first missing optional method is omitted.
  An accepted method lost during final capture holds the projection.
  A provider changing a prerequisite synchronously must identify the
  retired lease. No observer can infer an unreported external change.
  Integrated tests remain separate.

### 2026-12-31 · Remaining group 2 · Release priority and recovery

Reviewed [ADR-0294](../../../decisions/0294-reorder-ready-sections-within-a-release-rotation.md)
before implementation. Clarified the unserved suffix, the wrap past
an unavailable tail and the review lifetime. Decision at `1547b3492`.
[Controls](qualification-results.md#il--priority-and-interruption)
at `202290a2e`, `4d97fb310` and `f55d31f52`.

- First independent engine and Activity reviews at `061cd4c45` plus a
  separate D64 sitting. Reproduced incomplete guidance under overlapping
  holds. Separated the deadline to resume from live expiry. Clarified
  later rotations, destination and keyboard confirmation. Checked every
  retained assignment against a distinct charge. Eighteen selected tests
  passed at `18f29f7d5` and `aa45c31e9`.
- Two new reviewers reproduced aging hold details and a cutoff during
  the balance read. `68ea076b5` uses one final time for the move, updates
  open details and keeps section numbers visible ahead of long names.
  Sixteen related cases passed, including the two renderers at 80×24.
- The cumulative review found a stale frame before the next publication.
  It could display a proposal after the dispatch cutoff. A final check
  already refused the action. An immediate snapshot failed before adding
  the same validity check at display and input.
  Fixed at `ca0ae3e9d`. Sixteen related tests passed. The independent
  cumulative review through that correction found no further blockers,
  high or medium issues.

### 2026-12-31 · Remaining group 3 · Historical decisions and limits

- `621dabf7e`, `ee9fe59ed` and `50a77362a` implement and record
  [checked readings and pause evidence](qualification-results.md#m--checked-source-fields-and-recorded-gate-intervals).
  Paid work stopped on unreported usage.
- Independent workflow and history reviewers plus separate D64 review
  identified contradictory grants and timeouts, incomplete field and
  missing-guide controls and the session retry qualification. Five failing
  cases reproduced. After `0f2a54d21`, `2ca99ec8e` and `e288a829d`,
  61 history and 51 core cases passed.
- Two fresh reviewers identified inconsistent aggregate pause sets.
  Reproduced duplicate, absent and unopened entries. After `bc7d1cc99`
  all 65 history cases passed. Inline answers remain eligible.
  D64 rechecked the cumulative change and cleared the earlier finding.
- The reported mixed-route and changed-obligation regressions remain
  covered. Reran the pool (26), procedure comparison (9), procedure
  flow (4) and evidence grants (3) with one worker. All 42 passed.
  Neither the all-nonquestioning pilot nor an empty historical change
  list is evidence that the respective regression could not occur.

### 2026-12-31 · Controlled acceptance follow-up

- [Evidence](qualification-results.md#controlled-acceptance-follow-up)
  and [plan](implementation-plan.md#controlled-acceptance-follow-up--2026-12-31).
  `efdcb4d58` and `b2b5c44ed` passed 57 core, 37 configuration and
  launch and 28 receipt controls. The serial control processes each
  delivery before advancing. No production capacity change.
- First independent review found that the fallback tree did not exercise
  the normal root ledger. Two newly failing tests confirmed late
  launch refusal on both chat surfaces. At `aab5dbfbf` a new worker
  sees paid spend before the next repaint. Continuations retain their
  distinct full-cap threshold. `801299799` and `f955d4b65` separate
  reassignment from regrouping and add an independent distribution
  oracle and concurrent control. The focused reruns passed 15 cases
  and 29 host orders. ESLint and focused TypeScript diagnostics passed.
- Two new reviewers and a separate D64 reviewer checked the combined
  changes through `f955d4b65`. No further findings. Reconciled seven
  controls in B, F, G, I and K. Level 3 remains optional. The matrix
  still has 56 open workstream checks and nine exit checks.

### 2026-12-31 · Delivery, correction and independent readers

- [Results](qualification-results.md#delivery-correction-and-independent-readers)
  at `aacf48eed` and `428278851`. The initial runs passed 103 core
  and 19 CLI cases. No live provider or new authority.
- First reviewers identified incomplete prompt inspection and a
  potential deadlock on a failed test. Replaced the synthetic permit
  owner with the root check, kept the question clock monotonic and
  matched attempt identities. At `4c8d0da2a` and `697f2fbe2` all
  20 focused cases passed. The scripted success response had to carry
  the actual selection ID. ESLint and focused TypeScript passed.
- Two fresh reviewers at `ee4c29088` separated the core and CLI
  request ceilings and identified the earlier reader denial before
  withdrawal. `9612f397a` checked both current readers immediately
  before withdrawal. All six peer controls passed. The root check uses
  a controlled execution callback. Keep the ordinary streaming case
  and the approved 100-position operator repair trial open.

### 2026-12-31 · Source observations and private rechecks

- [Plan](implementation-plan.md#source-observations-and-optional-guidance--2026-12-31)
  and [controlled results](qualification-results.md#b-d-and-h--observations-and-private-rechecks).
  Six failed owner checks preceded `258924a61`. With `00e783257` and
  `d6cd09d0d`, 60 CLI cases passed. The revised guidance and record
  controls passed 27 cases and the selected compaction case.
- Two first reviewers and a separate D64 reviewer found a read could
  start after withdrawal during the prior read. Eight red controls
  included attempts to reopen the old view. They also required the
  actual revised answer, remaining primary allowance and exclusion
  of the default procedure. At `2a1160b05`, `58674bb8d` and
  `bb14b2d2c`, 62 CLI cases and the compaction case passed.
- Two new reviewers required retirement even while cancellation was
  unwinding, including linked baseline reads. They distinguished
  rejecting a duplicate fact from preventing a send. Three lifetime
  and two guidance controls reproduced the gaps. `9ab6b614f`,
  `517cf1d85` and `d4a2e44e0` passed 39 source, 29 guidance and record
  cases and the focused compaction check. ESLint and focused TypeScript
  diagnostics passed. The separate D64 reviewer cleared the production
  corrections. Four cases reconciled, leaving 48 workstream and nine
  exit checks open.

### 2026-12-31 · Delivery capacity and time

- [Plan](implementation-plan.md#delivery-capacity-and-time--2026-12-31)
  and [results](qualification-results.md#g--delivery-windows-and-retained-reports).
  Six core and seven CLI failures preceded `c60afd90d` and
  `be9eab086`. Focused coverage passed 81 core, 36 CLI retention and
  grant cases, and 55 host cases.
- Two independent reviewers and the separate D64 reviewer found
  overlapping receipt lookups, clock transfer, inaccurate six-call
  reservations and an in-flight revision incorrectly treated as dropped.
  Corrections `4df468ea0` and `55ba6958c` passed 57 core and 103 CLI
  cases. Retain separate results for simulation and ordinary delivery.
- Two fresh reviewers found withdrawal during publication, a mismatched
  repair version, insufficient fixture capacity and missing assignment
  time at return. Five core and six host cases reproduced the issues.
  At `179b86f2c` and `221a5875d`, 91 core and 116 CLI cases passed.
  ESLint and focused TypeScript checks passed. The D64 reviewer
  confirmed all three prior findings remain resolved. Added the explicit
  missing-recipient control at `e11ae94da`, 18 admission cases passed.
- Reconciled two G checks. Keep full producer pacing, physical memory
  measurement and real longer-lived permission open. There are 46
  remaining workstream checks and nine exit checks.

### 2026-12-31 · Worker questions and stale decisions

- [Plan](implementation-plan.md#worker-questions-and-stale-decisions--2026-12-31)
  and [results](qualification-results.md#l--retiring-an-open-question).
  At `678a2efb8` five failures out of eight became eight passes.
- Two reviewers and a separate D64 reviewer identified delayed
  expiry during ordinary reads. A failed reservation must preserve
  the first match. Six red controls. Added real store cancellation
  and mixed deliveries at `329b8f57b`. All 18 focused cases passed.
- Two fresh reviewers and D64 checked the actual dispatch, frame
  ownership, local transcript and nested suspension. Seven further
  controls failed, plus two nested lead cases. An independent review
  of [ADR-0295](../../../decisions/0295-retire-a-worker-question-without-replaying-its-delivery.md)
  clarified queue admission, existing children and prior choices
  at `7ff3e84b7` and `8bbb64762`. At `75393856c` all 116 focused
  cases passed. The recheck caught two more failures. An overflow
  notice could replace an interrupted synthesis. An unavailable
  second account could still retire the first card. At `d8cefea83`
  127 cases across six files and 14 keyboard and renderer cases
  passed. D64 confirmed both fixes. Focused TypeScript and ESLint
  passed. No full run or live request for this group.
- Reconciled one L criterion. 45 workstream and nine exit checks remain.

### 2026-12-31 · Saved counts and named launch

- [Plan](implementation-plan.md#portable-procedure-and-named-launch--2026-12-31)
  and [evidence](qualification-results.md#m--saved-counts-and-named-launch).
  Five controls failed under a new grant for the same name. At
  `9b76ae0ce` the catalog slice passed 31 cases and the focused host
  and authoring slice passed 11.
- Two reviewers and D64 asked for stronger UI and history evidence.
  At `e1dc2ca3b` 19 cases passed and one confirmation test expected
  the file slug. Confirmed the actual workflow title, then passed that
  case with the six displayed inputs. Two fresh reviewers and D64
  confirmed the grant lifetime. At `e2e0b6877` both keyboard entries
  passed with displayed join order and comparison dependencies.
  Focused TypeScript and ESLint passed.
- Reconciled two M checks. 43 workstream and nine exit checks remain.
  Separately clarified the [SubQ refusal](qualification-results.md#o--live-limit-readings-on-2026-12-31).
  No model event or new charge observed on that admission check.

### 2026-12-31 · Partial observations and refused actions

- [Plan](implementation-plan.md#partial-observations-and-refused-actions--2026-12-31)
  and [evidence](qualification-results.md#c--incomplete-discovery-and-a-paused-lookup).
  At `7ace33d5c` 53 focused CLI, 36 additional CLI and 15 core cases
  passed. One question fixture was retested after lint.
- First review and D64 separated grant checks from actual dispatch.
  Two host tests initially omitted the effect journal and correctly
  failed to dispatch. Connect temporary SQLite. Follow the original
  refusal until a deliberately released instruction and fresh approval.
  Propagate queued send errors and record raw scan metadata. At
  `74a089671` 13 focused cases passed. Two fresh reviewers and the
  separate D64 recheck cleared both paths. Targeted TypeScript and
  ESLint passed. Reconciled both C checks. 41 workstream and nine exit
  checks remain.

### 2026-12-31 · Operator decisions during delivery

- [Plan](implementation-plan.md#operator-decisions-during-delivery--2026-12-31)
  and [observations](qualification-results.md#g-and-l--protected-turns-and-visible-findings).
  At `3ac937c0d` routine display changes share a 240 ms timer. Fresh
  state drives the display. Withdrawal and decision changes remain
  immediate. Focused checks included 108 comparison and 26 delivery
  cases. The all-independent pilot has no questions.
- First review and D64 led to a timer firing control, a setup barrier,
  inspection before the last eligible reader finishes and an ordinary
  Ask grant control at `694ed1985`. Eight policy cases passed. Two
  fresh reviewers and D64 recheck led to verifying the independent
  verdict too at `56104df1b`. Six timed and 17 overlapping default
  cases passed with targeted TypeScript and ESLint. Two checks closed.
  39 workstream and nine exit checks remain.

### 2026-12-31 · Resident leads and root streams

- [Plan](implementation-plan.md#resident-leads-and-root-streams--2026-12-31)
  and [results](qualification-results.md#e--resident-paths-and-root-streams).
  At `556225e72` and `521c7d00f` 114 focused checks passed.
- First review and D64 found missed withdrawal on joining, two
  late releases and weak controls for regrouping and retry. Refuse
  single-recipient delivery for resident plans. At `309517d86` and
  `98998dcb6` both expiry orders and the blocked drain passed in
  161 cases.
- Second independent review exposed stale limits and a flat proposal
  that could omit required leads. Check the terminal event of the
  actual parent and its own comparison. End the turn with abort
  so the parent session stays active. At `4703a7c1c` and `40ddf9e7c`
  209 targeted cases passed and then all 30 in the extended resident
  file. Focused TypeScript, ESLint and D64 recheck passed. E has no
  unchecked cases. 37 workstream and nine exit checks remain.

### 2026-12-31 · Physical attempts and pressure

- [Plan](implementation-plan.md#physical-attempts-and-pressure--2026-12-31)
  and [observations](qualification-results.md#f--paid-attempts-and-verified-recovery).
  At `15cc36f5f`, `55106ceae` and `c3bb83d59` 27 focused core and
  21 CLI tests passed. Replayed the driver against source in a
  temporary bundle. The old local acknowledgement assertion failed
  against the current journal. Confirm refusal of model use.
- First review and D64 led to `ee92ac1ee` and `5125fee0a`. Match each
  dispatch to a pending receipt and each paid event to that identity.
  Exchange the reservation at repair. Require the correct recovery
  ticks and exercise an occupied return window. Both accounting cases
  and all eight pressure traces passed. D64 rechecked the changes.
- Second independent review led to `ff04c7b0b` and `ac597207c`.
  Require no exposure before lifting the hold and complete pricing
  at settlement. All four affected tests passed. Focused diagnostics
  and ESLint passed. F has no unchecked cases. 35 workstream and nine
  exit checks remain.

### 2026-12-31 · Parent input and retained reports

- [Plan](implementation-plan.md#parent-input-and-retained-reports--2026-12-31)
  and [sets](qualification-results.md#g--exact-retained-and-eligible-messages).
  At `f04a8bf68` and `38fe2b461` all 89 receipt and inbox tests
  passed. The first direct run passed 34 cases. Adjusted the
  split reverse tens expectation after inspecting the release order.
  Both repeats and 12 withdrawal controls passed.
- First review and D64 led to `4adfd300f` and `5f87051cc`. Compare
  actual observations and every reply, including summaries. Exercise
  real branch stop independently of manual ledger release. All 27
  other targeted checks passed. The stop case first sampled the
  ledger before child closure finished. After joining cleanup all
  three focused host stop controls passed.
- Second independent review and D64 recheck led to `acf0b7617`.
  Block one closure and observe its charge before release. The
  targeted stop test, changed-file diagnostics and ESLint passed.
  Four controlled checks closed. The separate long-lived approval
  is still synthetic. 31 workstream and nine exit checks remain.

### 2026-12-31 · Recipient restrictions and repair

- [Plan](implementation-plan.md#recipient-restrictions-and-repair--2026-12-31)
  and [observations](qualification-results.md#g-and-h--local-tool-outcomes-and-repair-inputs).
  A returned MCP failure was recorded as successful. Fixed before
  spill at `664e8c58e` and `90a88792c`. Verified repair membership
  and repeated callbacks at `26c0e4154` and `d08d4ecb3`. Passed 18
  focused tests and an overlapping 62 in three files.
- First review and D64. Reproduced two diagnostics for one call.
  At `73ec8e2d7` and `e507f1d2f` retain one observed diagnostic,
  verify preview identity and inspect the compaction request.
  Passed 21 focused cases including repeats, core build, purity,
  changed-file diagnostics and ESLint.
- Two new reviewers and a separate D64 recheck found no further
  runtime changes. Clarified the network distinction, incomplete
  offer and link to the small repair comparison. Closed one G and
  one H check. 29 workstream and nine exit checks remain.

### 2026-12-31 · Recovery boundaries and root isolation

- [Plan](implementation-plan.md#recovery-boundaries-and-root-isolation--2026-12-31)
  and [results](qualification-results.md#k--interrupted-storage-and-simultaneous-chats).
  Two regressions reproduced before `8f86eea05`. At `1f8d1adb1`
  passed 15 termination points, 21 storage and migration checks,
  one export and two root cases. Another 18 selected tests covered
  usage acknowledgement and the release reader.
- First review and D64. Five additional failures reproduced. Pin the
  local policy revision, guard removal under the lock and reconcile
  both ledgers at `7f9b87c92`, `62d352721` and `5190faa16`. All
  15 interruption cases passed again. Kept the stale view predicate
  false on a purged record. After the grace period count pending
  and unknown separately from settlement. Passed the three root
  tests and 24 overlapping cases, DB build, targeted diagnostics and
  ESLint.
- Second cumulative review by new readers and D64 recheck. No
  blocker, high or medium outstanding. At `611ac1b2f` and
  `420e8b7e2` checked one retry, simultaneous list updates and
  stale keyboard confirmation. Eight focused tests, diagnostics
  and ESLint passed. All K controls closed at level 2. No level 3
  claim. 26 workstream and nine exit checks remain.

### 2026-12-31 · Effective references and historical results

- [Plan](implementation-plan.md#effective-references-and-historical-results--2026-12-31)
  and [results](qualification-results.md#m--external-grants-and-durable-stream-gaps).
  Two independent reviews of [ADR-0296](../../../decisions/0296-verify-durable-predecessors-in-workflow-comparisons.md)
  after `f50123738` confirmed the guard. Included older read-only
  histories, hidden negative rows and terminal gaps. Corrected the
  retention reference. At `3646fc7c8` and `9f996db00` passed 181
  scoped tests, 13 Home and launch checks, DB build, regeneration
  without drift, changed-file diagnostics and ESLint.
- Round one and D64. At `edad655bf` verify rollback through Drizzle,
  including the journal. At `238b4333c` exercise the actual picker
  during input and confirmation, report zero gaps and flag a changed
  start count. The first fixture used a disallowed catalog path.
  With the agent in the project agent directory, four CLI and three
  migration controls passed. Scoped diagnostics and ESLint passed.
- Second cumulative review and D64 recheck. At `88bb6b1e3` require
  both displayed counts to match independently observed positive
  jumps. The affected Home test, diagnostics and ESLint passed.
  Distinguished host admissions from picker confirmations. Three
  M controls closed. 23 workstream and nine exit checks remain.

### 2026-12-31 · Portable entry and clean rehearsal

- [Plan](implementation-plan.md#portable-entry-and-clean-rehearsal--2026-12-31)
  and [observations](qualification-results.md#m--from-a-finished-chat-to-two-new-files).
  A direct serializer call accepted a one-use choice. At
  `867b2d77c` and `8c1d90909` the host and serializer both refuse it.
  Passed 37 authoring checks, 24 CLI controls, 14 focused export,
  rehearsal and launch cases, scoped diagnostics, build and ESLint.
- First review and D64. Reproduced a file-only grant on a directory.
  Share the live input check at `08c48ad0d`. Require a complete
  synthesis at `c2890d3d4`. At `eb92efa14` open the actual menu,
  retain private parent context outside the procedure, test the
  written pair from each path and explain the unavailable save in
  Activity. Passed 68 scoped core and authoring cases, twelve CLI
  cases, both affected package builds, diagnostics and ESLint.
- Second review by fresh readers and D64 recheck. Two failures
  confirmed when an idle copy expired with a report pinned. At
  `018bef620` keep an expiry reason without retaining the file.
  Also cover the chat create popup. Passed eight memory and popup
  checks, four authoring flow cases, diagnostics and ESLint.
  Closed the two conversion and entry controls. Keep the clean
  installation separate. 21 workstream and nine exit checks remain.

### 2026-12-31 · Authored limits and attempt accounting

- [Plan](implementation-plan.md#authored-limits-and-attempt-accounting--2026-12-31)
  and [results](qualification-results.md#m--dispatch-charge-and-decision).
  At `a9c42ef1f` passed 32 selected tests. Corrected the test's
  failed-run cost field and separated a serial run's node admission
  from eligibility. No scheduler change.
- Round one and D64. At `f197358bf` verify nonretryable validation
  on both sides, distinct usage on the retry and pending identities
  at stream entry. Observe actual overlap, completions and gate
  resolution. Passed 34 tests, diagnostics and ESLint.
- Second independent review and D64. At `947101409` assert
  distinct dispatch identities, start order after both validations,
  an unpaired denied read and matching live and durable failures.
  Nine affected cases, diagnostics and ESLint passed. Closed
  scripted M4. 20 workstream and nine exit checks remain.

### 2026-12-31 · Parked decisions and interruption

- [Plan](implementation-plan.md#parked-decisions-and-interruption--2026-12-31)
  and [results](qualification-results.md#m--parked-decisions-on-two-connections).
  At `4eba2ec08` passed 43 decision cases after correcting the
  expected contention error. Also passed 122 focused ownership,
  budget, effect, inline and named controls. No live dispatch.
- Round one and D64. At `e0f29630b` compare the entire ordered
  leg. Hold the writer to force overlap. Exercise a real transfer
  after simulated expiry and deliver each deadline competitor before
  settlement. Check the three distinct crash tails. Passed 44 tests,
  15 related deadline and stale ownership cases, diagnostics and lint.
- Fresh second round and D64. At `f0a457340` isolate project
  settings and distinguish an unsuccessful child interruption.
  Check empty output, exact refusal codes and both timeout identities.
  Passed 23 affected cases, then six deadline and three interruption
  checks again, scoped diagnostics and lint. Local macOS results.
  Closed the M5 matrix. 19 workstream and nine exit checks remain.

### 2026-12-31 · Authored child bindings

- [Plan](implementation-plan.md#authored-child-bindings--2026-12-31)
  and [results](qualification-results.md#m--two-calls-to-one-project-workflow).
  At `0beda57fb` passed 79 composition cases, targeted TypeScript
  diagnostics and ESLint.
- First review and D64. At `e1ec75c9b` check costs individually
  in storage. Move launch denials to Home and the shell. Retain
  the adjacent expanded sizes at the shared file owner. Passed
  18 selected cases, scoped diagnostics and ESLint.
- Independent second review and D64 recheck found no further issues.
  Closed the composition control. 18 workstream and nine exit checks
  remain.

### 2026-12-31 · Scope changes and nested review

- [Plan](implementation-plan.md#scope-changes-and-nested-review--2026-12-31)
  and [results](qualification-results.md#d--nested-sources-and-optional-methods).
  Both moved companion cases failed before the correction at
  `37ecfefa3`. Passed 135 tests and scoped diagnostics and lint.
- First round and D64. At `8702f52f3` run an unrelated session,
  bind changes to the actual private record and read a fresh
  capture. Require the mandatory marker, distinct versions,
  serialized request sizes and fixed receipts. Passed the eight
  size controls, five nested cases, then 90 related cases, scoped
  diagnostics and lint.
- Fresh second round and D64. At `cef5f59d8` refuse a first write
  if the source retires during validation. At `15052697c` check
  narrowed authority on fact-only captures. Passed four record and
  101 CLI cases, core build, scoped diagnostics and lint. A recheck
  identified two hosts sharing a method with different permissions.
  At `fd1ed6304` require the receiving host's own decision. Both
  nested cases, diagnostics, ESLint and the D64 recheck passed.
  Closed the two permission controls at their tested scope.
  16 workstream and nine exit checks remain.

### 2026-12-31 · Release gap from the first view

- [Plan](implementation-plan.md#release-gap-from-the-first-view--2026-12-31)
  and [results](qualification-results.md#l--same-comparison-fails-at-three-points).
  At `e43236cf8` passed ten targeted cases on both Activity
  origins, diagnostics and lint.
- First review and D64. At `622602bda` distinguish deadline and
  expiry, keep the gap visible under a long section name and drive
  the clocks independently of input. Two of 30 checks exposed the
  fixture's incorrect paging assumption. After using actual offsets
  five overlapping cases, diagnostics and lint passed.
- Fresh second review and D64. Reproduced late approval on the last
  ledger read. At `44aef5482` reject the stale decision, test a changed
  balance and expiry before the next timer, identify the read by
  ordinal and use the report geometry. Passed 35 selected CLI and
  40 engine tests, core build, scoped diagnostics, ESLint and D64
  recheck. 15 workstream and nine exit checks remain.

### 2026-12-31 · Closing decisions and concurrent input

- [Plan](implementation-plan.md#closing-decisions-and-concurrent-input--2026-12-31)
  and [results](qualification-results.md#l--closing-decisions-and-concurrent-input).
  At `0103424a5` passed 25 comparison, 16 card and 13 consumer
  and presenter checks. Repeat four mounted cases after accounting
  for the new approval taking priority. Scoped diagnostics and lint.
- First review and D64. Reproduced a stale stop prompt. At
  `3a0d76e3e` restore the result, replace verdict notices with one
  neutral completion transition, clear under the guard and assert
  the covered card receives none of the three keys. Passed 24
  selected tests then four overlapping controls, diagnostics and lint.
- Second independent round and D64. At `2ac48f95c` retire the
  readers' stop prompt on settlement too. Passed 21 targeted tests,
  diagnostics and lint. 13 workstream and nine exit checks remain.

### 2026-12-31 · Spending during final verification

- [Plan](implementation-plan.md#spending-during-final-verification--2026-12-31)
  and [results](qualification-results.md#l--spending-during-final-verification).
  At `04a299c71` 77 selected checks passed, with the core build,
  targeted diagnostics and lint.
- Round one and D64. Reproduced an overrun while paused, two
  non-invocations shown as uncertain and two imprecise cutoffs.
  At `69e08b27a` recheck funds and show the hold and the precise
  cutoff in Activity. Distinguish a known refusal from unknown use.
  60 selected cases, core build, diagnostics and lint passed.
- Fresh second round and D64. Reproduced two sends at the final
  binding and clipping with ten readers. At `6835e21f6` check the
  current request and hold after binding. 49 LLM and 66 related
  checks passed. Repeated three adapter checks, built LLM and core
  and checked scoped diagnostics and lint. Cumulative recheck found
  no blocker, high or medium. At `8ec31ca98` remove the promise
  of another review after refusal. Both mounted expiry cases passed.
  The parent interruption is a shared session control. Keep the
  combined host requirement open through rollback verification.

### 2026-12-31 · Physical peer corrections

- [Plan](implementation-plan.md#physical-peer-corrections--2026-12-31)
  and [observations](qualification-results.md#j--physical-peer-corrections).
  At `251785cf4` passed 34 engine and nine selected CLI checks.
  The real dispatch path used synthetic data and responses.
- Round one and D64. At `8f7d477c0` measure the exact correction
  separately and verify every returned ticket before group release.
  Add actual summary and follow-up requests against an ordinary chat.
  Nine selected CLI checks, scoped diagnostics and ESLint passed.
- Independent second round and D64. Clear, no further code change.
  The evidence covers audience and scripted correction accounting.
  Matched live effectiveness remains unqualified. 12 workstream
  and nine exit checks remain.

### 2026-12-31 · Fresh installation and saved examples

- [Plan](implementation-plan.md#fresh-installation-and-saved-examples--2026-12-31)
  and [results](qualification-results.md#m--saved-examples-on-a-clean-installation).
  At `ad08ac253` passed 79 focused checks and the installed control.
  Rechecked the shared bundle selector on the two six-reader clean
  cases. Eleven and twelve scripted requests. Scoped diagnostics and
  lint passed.
- Round one and D64. Reproduced extra retry settings reported as a
  join failure. At `0c2f64ba5` separate unsupported settings, use a
  title valid in review-only mode, interrupt the approved companion
  write and replace the file during review. 81 targeted checks, the
  authoring build, diagnostics, lint and repacked control passed.
- Fresh second round and D64 clear. 11 workstream and nine exit
  checks remain. No live provider call.

### 2026-12-31 · Parent interruption and rollback

- [Plan](implementation-plan.md#parent-interruption-and-rollback--2026-12-31)
  and [observations](qualification-results.md#l-and-o--parent-interruption-and-rollback).
  At `64a3d3381` passed 15 targeted checks and four installed cases.
- Round one and D64. At `4aa14e57b` pin the signal and commitments
  across settlement, check individual positions, accept watcher
  cleanup and inspect both actual menus. Two targeted keyboard
  cases and four newly packaged cases passed.
- Second round and separate D64. At `ee990696e` bound polls within
  the test, address the newest joined user input and verify the
  saved response. Four workspace and four installed cases passed,
  along with scoped diagnostics and lint. Independent cumulative
  recheck clear. Nine workstream and nine exit checks remain.

### 2026-12-31 · Additional test measurements

- Two independent readings of the decision clarified blind roles,
  confirmation during delivery and closure before [ADR-0297](../../../decisions/0297-review-additional-tests-with-a-blind-reader.md)
  at `5459d80d9`. [Plan](implementation-plan.md#adding-test-measurements--2026-12-31)
  at `45f3ad811` and [results](qualification-results.md#l--test-measurements-and-a-blind-review).
- At `5af4f9e20` and `8cb24c18b` the scheduler passed 50 cases
  and CLI passed 27 focused cases.
- First round and separate D64. Reproduced seven failures for
  exhausted work under a hold, pressure and expiry. At `4e18c13a5`
  and `647a5b889` also retired a stale balance, aligned the operation
  name and held actual readers during preview. 49 selected checks
  and an overlapping 98 across four files passed.
- Fresh second round and D64. At `46381e65b` keep a completed
  section closed while tests are paused. At `da625e66f` explain
  the live-only profile at the history choice. 56 scheduler and
  20 CLI checks passed. Scoped TypeScript and lint passed.
- Independent cumulative recheck through `da625e66f` found no
  blocker, high or medium issue. Matched the reference and both
  manuals to the current menu at `92ea67850`. The generated manual
  check passed. Eight workstream and nine exit checks remain.

### 2026-12-31 · Investigator and delayed local inspection

- [Plan](implementation-plan.md#evidence-across-context-and-retention-changes--2026-12-31)
  at `1da725e9d`. [Results](qualification-results.md#d-and-g--investigator-context-and-delayed-local-inspection)
  cover 180 scripted investigator sessions and a blocked parent
  with 100 retired readers. No change to ADR-0279, ADR-0282 or ADR-0290.
- At `591437e2d` 40 focused checks passed across five files. The first
  independent round and D64 check found a shared origin helper and
  an ordinary follow-up outside the retention interval. At `e3e4a5374`
  separate the reference inventory, assert the direction and inspect
  both ordinary requests during retention. Use the corrected byte
  counts only. The same 40 checks, scoped TypeScript and lint passed.
- A fresh second round and D64 review found no outstanding issue.
  Six workstream checks and nine exit checks remain. Held-out skill
  selection and live return authority are separate from these controls.

### 2026-12-31 · Independent installed replay

- [Plan](implementation-plan.md#independent-installed-replay--2026-12-31)
  at `1a5e1c4cd`. The first change at `92abbabcf` matched the live
  multiset and selected dependencies. Nine workspace checks passed.
- First round and separate D64. Swapping the stored attempt numbers
  of a replacement and its recheck escaped detection. Reproduced
  the failure before `a4a7a5dc3`. Match the observed history before
  repair, require both new attempts in causal order, verify the
  displayed ordinal and log elapsed time before grading. All nine
  controls passed again. A filter that omitted the quotes around
  the host name selected no cases. With the correct filter both
  mounted cases passed.
- Fresh second round and separate D64. Swapping two equal primary
  attempts also escaped detection. Reproduced before `1209a3121`.
  Check each installed position against its actual live attempt on
  both inspections. Preserve the original lookup count in the
  mounted measurement. All three recovery cases, scoped TypeScript
  diagnostics and ESLint passed. The cumulative review found no
  blocker, high or medium issue.
- [Independent results](qualification-results.md#o--independent-installed-replay)
  document the matched local package and elapsed times. The initial
  isolated Git preflight did not see the checkout's usual ignore
  rules and stopped before any test. Use the normal Git view for
  clean-tree verification and a separate home for each test.
  All 16 cases passed. Close the controlled reproduction criterion.

### 2026-12-31 · Review checkpoint on development

The [pool regression](qualification-results.md#mixed-route-capacity-under-question-pressure)
and [obligation regression](qualification-results.md#m--changed-obligations-and-historical-evidence)
passed in a targeted repeat on `92abbabcf`. One worker ran the
pool (29), procedure comparison (9), procedure flow (5) and evidence
grants (3). All 46 passed. This replaces the earlier count for that
selection. Do not add overlapping runs.

Five workstream criteria and nine exit criteria remain.
See the [evidence and remaining work](README.md#what-remains-before-acceptance).
The [earlier integrated checks](#2026-12-31--o--integrated-checks-on-pr-118)
apply to their original revisions only. No new push, pull request,
CI run, full suite or Sonar analysis at this checkpoint.

### Review instructions for the integrated change

```text
Review development from b58297aca through the Phase 2.7 checkpoint.
For the work after the earlier CI result also inspect 35c1636eb..1209a3121.
Use the decision register, ADR-0278 through ADR-0297 and the recorded
predecessors. Trace CLI, core, authoring, shared, DB and LLM changes.
Check the CLI handling of MCP results, live route availability, the
exact audience and question lifetime, charges at final dispatch,
recovery after withdrawal, the blind pair and both workflow entry
paths. Check that obligation changes
invalidate earlier evidence without narrowing actual rehearsal.
Separate controlled, installed, real-model and human evidence.
Report the first divergent transition, its impact and a focused test.
Keep review local. Do not change accounts, run live calls or publish.
```

### 2026-12-31 · O · Bounded live comparison

The [fixed-budget plan](implementation-plan.md#deepseek-follow-up-under-a-fixed-budget--2026-12-31)
at `bd077a261` starts a separate study. The first review identified
two ways to overstate the evidence. The one-shot checker verified
each source separately. The workflow checker retained both probe
flags without requiring both at the repeat gate. Require each flag
and a joint one-shot disposition. For the first 16 session pairs
reconstruct that disposition offline only when the stored exact
source, fields and independent probe checks passed. Retain checked
decision inputs on later pairs.

The first workflow emitted prices separately from invocation
identities. Stop and match its two durable settlements before
continuing. Check all 16 initial workflows against the stored trial
charges as multisets with exact multiplicity, both expected nodes,
priced attempts and terminal coverage. All matched. No replay.
The initial one-shot checks used the acknowledged updates. On
repeats require matching node, model and invocation, explicit pricing
and attempt number, zero unreported or pending usage, confirmed
coverage and equal terminal costs for both entry points. Reject a
nonzero exit or a workflow accounting write without acknowledgment.
The first arm used a 75 s subprocess timeout and a 60 s score
threshold. For repeats enforce the 60 s subprocess allowance,
subtracting the first session launch from the second's allowance.

#### Independent reviews of the measured definitions

- First round on `fe6db6a4e`. Two readers found that comparing
  generated prompts to themselves would miss drift. Matched both
  language pairs to the original launch definitions and froze their
  canonical SHA-256 values. Exercise the actual one-shot path with
  a fresh session and the workflow with separate scripted responses.
  Both see exactly their own clause. Only the workflow requests
  structured output. Clarified the role controls and the treatment
  of contrary copies at `8c689d641`. Fixture fix at `4c9364810`.
- Fresh second round. The test hosts omitted the tier resolver.
  A filter without the quoted case names selected no tests. The
  corrected filter reproduced four requests with no effort setting
  despite the declared `off`. Use the catalog resolver on both
  paths and assert the setting at the provider seam. All 71 cases
  in the comparison file, two-file TypeScript diagnostics and ESLint
  passed. The earlier 36-case selection overlaps this run.
- Separate D64. An accounting exception for the first workflow
  depended on a marker. Rechecked the actual durable records before
  repeats and after the last call. Bound the marker to two rows,
  zero exit and 8,790 microcents for the final verification. Verified
  normal interpreter checks were enabled. Refuse optimized mode
  before any trial and close the local launcher after completion.
  No additional provider calls for review. The reservation is a
  local control. It cannot force a provider billing limit.

### 2026-12-31 · J · Revalidate a contrary copy

The [model trial](qualification-results.md#j--deepseek-corrections-and-contrary-copies)
showed four adverse reversals under each of two prompt labels.
No model verdict was used to authorize a delivery.
[Reproduce the same values](implementation-plan.md#j--follow-the-contrary-copy-through-the-host)
on the real in-memory exchange.

- `569120271` tested refusal after preview, a dependent use,
  insufficient corroboration and a fresh verified publication.
  The two first reviewers identified a possible false pass.
  Introducing another source could itself block delivery and
  clearing a stale check alone would not prove reattachment.
- `6e76c55bd` keeps a matching third entry from the start. Change
  only its value. Check retention before the conflict and check
  both identities after replacement. The 33 exchange and five
  premise tests passed with one worker before and after the change.
  Scoped TypeScript diagnostics and ESLint passed. The [measurement](qualification-results.md#rechecking-delivery-after-preview)
  covers the final test setup. Inspection revalidates both readers.
- Fresh second round. No outstanding finding on the exchange tests.
  A separate reviewer recomputed the [tables](qualification-results.md#o--deepseek-usage-reconciliation)
  from 344 local aggregate records. Counts, cost, timing and all
  scored vectors agreed. Clarified the exact synthetic clause,
  probe values and independent inclusion of the optional note.
  Added mean cost per successful pair and elapsed totals.
  No change to the admission policy or the model results.

### 2026-12-31 · Remaining qualification after the paid study

The [known limit cases](qualification-results.md#o--deepseek-worked-limits-on-2026-12-31),
[role questions](qualification-results.md#d--deepseek-questions-after-local-selection)
and [copy control](qualification-results.md#rechecking-delivery-after-preview)
advance specific checks. Keep all five remaining workstream criteria
and nine exit criteria open. The first two need actual eligible
roles and matched teams. The operator study requires consenting
people. The two large sizes need a qualified route on both installed
hosts, with recovery and independent grading. The
[minimum example](../phase-2.7-agent-workflow-coordination.md#qualification-by-claim)
alone needs 6,000 worker requests before other arms. Do not extrapolate
from these short one-shot prompts or count them as distinct workers.
A workflow built from accepted work needs its own paired qualification.
Keep full CI and Sonar for the integrated revision.

At `6e76c55bd` repeated the [46 pool and procedure checks](#2026-12-31--review-checkpoint-on-development)
and eight optional selection cases. All passed. Across the paid
study and copy follow-up the distinct focused selection comprises
71 comparison, 38 exchange and premise, 46 pool and procedure
and eight selection cases. Use one worker. No local full suite
or publication in this follow-up.

Extend the [review instructions](#review-instructions-for-the-integrated-change)
through `6e76c55bd`. Check the provider requests against the measured
definitions, distinguish model extraction from local decisions and
verify that a reused origin cannot restore a stale result.

### 2026-12-31 · 7 · Method and peer trials

[Plan](implementation-plan.md#7--actual-guidance-and-cooperation)
at `da3e0aa7d`, code at `e341d6b71`. Ran 111 focused tests in
comparison-host, review-guidance and review-method-trial with one
worker. Scoped TypeScript diagnostics, ESLint and Prettier passed.
See [D](qualification-results.md#d--delivered-methods-on-flash) and
[J](qualification-results.md#j--matched-peer-readings-on-flash)
for the paid results and calibration limits. All connection handling
remains outside tracked tests. No public admission change.

### 2026-12-31 · 7 · First review corrections

Two independent reviews of `b149d5136..9cefaba62` identified
the reader admission, ordered input, version, peer timeout, origin
and negative control gaps. The separate security review found no
shipping change or unapproved authority. See `2d2d6ffe8` and the
[new worker measurements](qualification-results.md#d--admitted-worker-on-new-measurements)
and [repeated peer checks](qualification-results.md#j--separate-origin-table-and-call-deadlines).
Nine targeted checks passed, with changed-file diagnostics, ESLint
and Prettier. Both original calibration failures remain recorded.

### 2026-12-31 · 7 · Second review and security

Two new reviewers examined `b149d5136..e3d189753`. Both accepted
the corrected eligibility controls. The owner column still measured
direct publication and the phase index was stale. At `3cbadd147`
added parent mediation and a refusal test. The [new comparison](qualification-results.md#j--relay-through-the-root-owner)
uses a scripted owner decision and actual model readers. A separate
cumulative security review found no material issue. The three focused
files passed 115 cases before the last change. All seven affected
peer cases passed after it, plus scoped TypeScript and lint checks.
D and J are measured with no promotion. L, both O comparisons and
nine overlapping exit checks remain.

### 2026-12-31 · 8 · Installed work and changed examples

- Codex used `255332523` on development. Follow the [step plan](implementation-plan.md#8--whole-jobs-installed-hosts-and-operator-access).
  [Balanced trials](qualification-results.md#o--balanced-flash-readers-on-200-checks)
  do not justify more workers. The [installed pilot](qualification-results.md#o--two-installed-drivers-on-flash)
  stopped at twenty. Preserve the Home failure and [financial limits](qualification-results.md#o--incremental-cost-reconciliation).
- Updated [Activity](../../../reference/cli/chat-session.md#release-review-in-an-enabled-pilot)
  to flag uncertain charges after Stop and while closing, without
  releasing capacity early. [Mounted controls](qualification-results.md#l--charges-during-delayed-cleanup)
  cover resize and expiry. No new authorization or ADR. Human
  participation and root cause of the live join remain open.
- Added [fresh counts](qualification-results.md#o--source-identity-on-changed-counts)
  for both saved paths and a separate model graph. A label or value
  error can leave direction unchanged. Keep the first failures.
- Passed 185 focused cases across release execution, visible Stop,
  measured progress, procedure flow and paired readings with one
  worker. Eight changed TypeScript files passed targeted compiler
  diagnostics, ESLint and formatting. Integrated checks remain separate.

### 2026-12-31 · 8 · First independent review

Three reviewers examined `255332523..402e70ebe`. The highest
finding was a lost charge warning beside a storage failure. Preserve
both in Activity and on closure. A short label replaces clipped
instructions. An offscreen cost row no longer hides the warning.
Count only recorded calls during shutdown. A delayed-join control,
an actual failed cleanup callback, a refused capture and foreground
assertions cover these cases. The [corrections](qualification-results.md#l-and-o--first-review-corrections)
include 70 fresh executions and both fault controls across the two
saved paths. Added a [sanitized replay](qualification-results.md#o--replay-the-sanitized-scores).
The three targeted files passed 23 affected cases. All four
200-position display cases passed again after the focus assertion.
The reviewers could not attribute the unconfirmed native join.

### 2026-12-31 · 8 · Second independent review

Two new reviewers examined `255332523..2e76663f9`. Both found that
an uncertain charge hid the deadline counts. Show [expiry and
cost together](qualification-results.md#l--deadline-counts-during-settlement)
in Activity. Keep the warning short enough to read at 80 columns.
Distinguish the two reasons for closure in the earlier record and
assert the recorded-call qualifier on screen. Four old expectations
for the shorter count failed. Check the compact count and full
report separately. All 38 selected cases passed in two files with
one worker. Targeted compiler diagnostics, lint and formatting
passed on eleven files. No change to grants, dispatch or settlement.

### 2026-12-31 · 8 · Cumulative review and terminal checks

A new reviewer examined `255332523..39216a153`. No blocker, high
or medium finding. The remaining clipped summary at 80 columns
was shortened at `96fdedc7f`. All 16 mounted cases passed again,
including the full charge reminder. Scoped compiler diagnostics,
ESLint and Prettier passed. A separate security sitting on the same
range confirmed ownership through shutdown, anonymous expiry counts
and the 120 synthetic observations. No new grant, endpoint, storage
of secrets, dependency or policy decision. The final two labels and
one test assertion change no authority.

The [installed keyboard check](qualification-results.md#l--installed-keyboard-and-resize-check)
and [grade replay](qualification-results.md#o--replay-the-sanitized-scores)
ran offline. Repeated the [46 focused tests](#2026-12-31--review-checkpoint-on-development)
and the separate [64-combination rehearsal](qualification-results.md#o--changing-routes-and-obligations)
on the corrected release tree. All 47 passed. Do not sum these
with overlapping earlier selections.

The [read-only reconciliation](qualification-results.md#home-receipt-reconciliation)
links the pending position to assignment 3. Seven selected database
checks on child accounting, retirement and reopen passed, as did
one CLI persistence check on late usage through cancellation.
These isolate the accounting semantics. They cannot establish
external billing or the reason for the blocked join.

### 2026-12-31 · Review handoff

Of 111 workstream checks, 108 are checked. One in L and two in O
need further evidence. Three of twelve exit checks are complete.
Keep the [outstanding work](README.md#what-remains-before-acceptance)
visible. The [live incident](qualification-results.md#o--two-installed-drivers-on-flash)
prevents expansion. No automatic retry or release. The remaining
human and integrated evidence cannot be inferred from local results.
No push, new PR, full suite, CI or Sonar run in Steps 7 and 8.

Extend the [integrated review](#review-instructions-for-the-integrated-change)
with this request.

```text
Review development b149d5136..96fdedc7f in apps/cli and the Phase
2.7 records, including the documentation checkpoint that follows.
Use the decision register, particularly ADR-0281 and ADR-0291.
Trace worker admission, owner relay, independence and publication.
Check that Stop, expiry, failed storage and missing receipts can
coexist without opening another slot or hiding possible charges.
Recompute the sanitized grades. Distinguish synthetic controls,
installed runs, Flash calls, saved workflows and human evidence.
Report unsupported claims and the first observable failure with a
focused control. Keep the live Home job closed and do not resubmit.
```

### 2026-12-31 · O · Flash experiment design

The [six protocols](flash-diagnostic/README.md) are planned. Two reviewers
examined `922a3080a..f896694ae`. The corrections at `7248e09d8` align
first submissions and context checkpoints, isolate each seeded defect,
bind the fixed policy to the original obligation and separate eligible
chat conversion from release priority and authored gate controls.
Use a stale file confirmation on the portable graph.

Two fresh reviewers examined `922a3080a..7248e09d8`. The corrected
[method](flash-diagnostic/methodology.md) isolates CLI history and
distinguishes descriptive timing from performance qualification.
The [adaptive study](flash-diagnostic/06-adaptive-engineering/README.md)
groups equivalent effort labels and checks every dispatch against
the assigned policy separately from grading the quality of the choice.
All seven Markdown checks passed. The six designs total 74 primary
groups and 370 planned jobs before controls. No new provider requests,
qualification results, policy changes or closure of existing holds.

### 2026-12-31 · O · First experiment launched

Two reviewers checked `ea02821c0`. Stop the first cohort after 17
settled requests. The [corrected plan](flash-diagnostic/01-low-effort-challenge/run-plan.md)
at `80d126e0a` routes the late report to the right order range,
equalizes output allowances and tightens specialist and tool checks.
Two new reviewers confirmed the assignment, reference arrays, schedule
and ceiling. Clarify shared notices and the job interrupted before
dispatch at `29665e0a3`. The [opening replay](flash-diagnostic/01-low-effort-challenge/launch.md)
checks 40 new receipts in the first matched slice. Keep the three
earlier Flash holds and installed Home investigation separate.

### 2026-12-31 · O · Product experiments

The operator stopped the [external diagnostic](flash-diagnostic/01-low-effort-challenge/launch.md).
Retire the six model protocols. The [replacement](experiments/README.md)
uses the interactive CLI, the local workflow command and named host
controls. The [first pass](experiments/results.md) recorded two real
edits in disposable projects, a denied independent update, a truncated
migration report, operator-assisted recovery and 234 initial checks.
Preserve the original failures and the [Home hold](qualification-results.md#home-receipt-reconciliation).
No new policy or ADR.

### 2026-12-31 · O · Product review one

Two independent reviewers checked `e5625e7bd`. Require clean Notes
before any replay and decode the preview lines. Distinguish status
calls from receipt and use before editing. Record both migration
regressions and the final decision. The original function passed
217 of 343 checks and both edits passed all 343. Add 24 checks for
misattribution, missing inputs and disclosure decisions. All 258
focused cases passed. Replayed the local workflow and receipt checks.

### 2026-12-31 · O · Product review two

Two fresh reviewers checked `8ca03037f..841215008`. Identify the
release review in chat and public example in Home separately. Distinguish
one pre-launch and two post-launch status calls. Verify Ctrl+Down on
the base decision card after tracing the renderer's exception to the
ordinary popup gate. One popup test and 12 renderer cases passed,
bringing the focused selection to 271. The completed-comparison
starter needs a separate test.

### 2026-12-31 · M and O · Comparison to procedure test plan

Extend the [host fixture](../../../../apps/cli/src/chat/comparison-host.test.ts)
with the existing keyboard operator and procedure owner. Exercise a
partial comparison, dismissal while choosing and an authorized seventh
reading followed by a local rehearsal and two reviewed writes. Reopen
the files and verify the public question, absence of reader material
and no additional sends. Use only the controlled provider and a
temporary project. No changes to the shipping surface or ADR-0292.

### 2026-12-31 · M and O · Comparison to procedure results

The first saved case failed because the comparison fixture used
one directory for project and home. Give the host a project within
its temporary home and keep history outside that project. The partial,
dismissed and saved paths passed. All 53 comparison host cases passed.
The [first pass](experiments/results.md) now includes 274 distinct
targeted cases. Per-file TypeScript diagnostics, lint and formatting
passed. No production change or additional live requests.

### 2026-12-31 · M and O · Comparison procedure review one

Two independent reviewers checked `01c1552c2`. Bind the offline
provider, session route and generation capability. Check the request
count before and after authoring. Assert a real menu for the partial
case, a closed flow after dismissal and the saved workflow before
approving examples. The three paths passed again with zero calls
to generation or launch during authoring.

### 2026-12-31 · M and O · Comparison procedure review two

Two new reviewers checked `4d1da77fa..c06312561` without further
findings. All 53 comparison host cases passed on the corrected test.
Deduplicating by file and full test name confirmed 274 distinct
passing cases across seven reports. All seven Markdown checks passed.
The offline replay reproduced the edit matrix, both complete workflow
runs, the missing-input refusal and the live ledger totals. Keep the
[observed limits](experiments/results.md#product-decisions) in force.
No broad local suite, CI, Sonar, PR or production activation.

### 2026-12-31 · O · Matched coordination series

[Freeze](experiments/series.md) at `7544bb40e` preceded 29 fresh
interactive chats and 32 CLI workflow invocations. The built product
owned delegation, cost accounting and graph scheduling. The
[receipts and results](experiments/series-results.md) cover 38 child
sessions and 359 priced calls including the checked readers. All 253
distinct [focused checks](experiments/series-replay.md#focused-controls)
passed. The [action plan](experiments/action-plan.md) prioritizes
blocked review, partial answers and visible launch evidence. Keep the
earlier driver and opening pass separate. No defaults changed.

### 2026-12-31 · O · Matched series review one

Two reviewers checked `f9c3edc3f..4bcb4f3a4`. Preserve the actual
workflow completions, rejected keys, priced nodes and settlement
counts. Distinguish updated citations, provisional totals, missing
sources and worker results. Document the active home, both recovery
listings and the limits of the file trace. Reject mismatched grades
and receipts. The [offline check](experiments/series-replay.md)
passed on the series and rejected 19 altered records in memory.
A separate check of the s3 explanation returned 20 before and 50
after for the cited input. The answer predicted 40. The 343-case
matrix stands. No new paid request.

### 2026-12-31 · O · Matched series review two

Two fresh reviewers checked `f9c3edc3f..f574c9b1a`. Attribute the
repair effort to the editor. Check exact workflow usage coverage,
zero child usage without workers and worker completion before edit
approval with one second of rounding tolerance. Print group counts
and medians in the offline replay. All 27 altered receipts were
rejected in separate in-memory checks. The unmodified series passed.
Regeneration matched both graph digests, the companion, the
manifest and all 158 final project files after accounting for
planned inputs and approved edits. All 32 workflow invocations
fell between c6 and m1auto. No chat sessions overlapped.
The [actions](experiments/action-plan.md) remain proposals. No
additional paid request, full suite, CI, Sonar or PR.

### 2026-12-31 · O · Campaign corrections · 1 · Spending and completion

One root owns an opt-in stop at admission and dispatch. Preserve
in-flight settlements, prior uncertainty and separate receipt states.
Interactive and plain chat identify partial answers and distinguish
a tool result from a final reply. Store the finish reason separately
from model context. Preserve old transcripts without guessing a cause.
Recovery is a deliberate new request under the existing policy.

The initial regressions reproduced missing stops, warnings and
misleading receipt output. Seven targeted files passed 355 tests,
the plain and receipt selection passed 19 and the session store
passed 73. Built shared, DB and core. CLI type checking passed.
No live billing test or change to the two unconfirmed UAT calls.

### 2026-12-31 · O · Campaign corrections · 1 · Review one

The first review of `c22f9e60d` found a transferred money port
bypassing the inline guard. Reproduced both budget paths. A shared
stop now follows the agent independently of receipt ownership and
latches at the accepted disposition, including title generation.
Refresh both Home preference transitions. A blocked summary leaves
history intact. A saved delivery with an interrupted answer stays
sent. An empty worker reply cannot authorize further synthesis.
Report provider error finishes, recheck spending at the popup, and
count partial notices within both restore limits. The 299/749 row
reproductions now fit 200/500. Ten targeted files passed 499 tests,
17 delivery and compaction cases passed and CLI type checking passed.
The 6/8/12-row cases use scripted evidence-only continuations.
They establish separate first and recovery records and charges.
Prompt obedience remains model dependent.

### 2026-12-31 · O · Campaign corrections · 1 · Review two

Review of `6c463a647..a2fdb8e30` found that a blocked worker
could still advance a revision, an unpriced call appeared unresolved
and a repeated disposition could incorrectly latch. Protect new and
queued work and retained reports. Guard volatile receipts, adaptive
waits, automatic summary calls and deferred media dispatch. Inline
policy already excludes generated images. The engine case is a
defensive regression. Queued replacements stop after an empty result
and the earlier report remains readable. The relevant worker, cost,
media and admission tests passed 334 cases. Session, history and
persister tests passed 244. No model requests.

### 2026-12-31 · O · Campaign corrections · 2 · Transfer and launch evidence

The protected worker and discovery cases differ. A model choice
alone cannot authorize delegation of an earlier worker report.
Keep grants unchanged. Return a fixed transfer reason, withhold
arguments and stop repeated identical rejections after rechecking
authority. See [ADR-0117](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md).
The bounded page shows cost per worker, report presence and overlapping
task summaries. An effort setting carries no provider attestation.

The catalog store uses an empty object for absent capability metadata.
Reproduced the warning path without an account. Treat this chat case as
unknown. Retain a fixed diagnostic for malformed facts once per model and
provider. No media capability was added. The historical invalid rows
were not retained, so their precise shape remains unknown.
The first popup width run caught an overlong label. After correction
155 tests passed in seven files, including 29 pool cases. The eight
controlled transport cases passed. No paid service was contacted.

### 2026-12-31 · O · Campaign corrections · 2 · Review one

Two reviewers of `206a7a502` identified clipped costs and summaries,
extra catalog reads, a misleading stale relay, warning content and
test gaps. The selected row now keeps effort, local report status,
transfer details when available, cost and overlap separate. Both
renderers passed at 80 and 120 columns. The 16-worker lookup uses a
shared inspection. Removed model identifiers from diagnostics. Check
the pending revision and use a relay-specific instruction. Withheld
arguments stayed out of the next request and a fresh approval worked.
For rise, stable, stale and missing inputs, host and registry tests
used controlled reports. Protected stock never started a second
reader. An eligible request started exactly one and retained stock.
Confirmed costs were 34 and 68 synthetic microcents respectively.
These test dispatch and returned evidence. They cannot establish that
a model read a file independently. Passed 35 focused checks.

### 2026-12-31 · O · Campaign corrections · 2 · Review two

Two fresh reviewers checked through `73930b144`. Identify the
local report in the selected row even when an alert precedes it.
Distinguish partial and absent reports. Label the task separately.
Use the resolved provider for malformed object diagnostics. Confirm
effort on a current model read and its omission after stop. Test
repeated relay refusals. The scoped lint and CLI type checks passed
on the first corrections. Another 59 Activity and five targeted
cases passed. The [series replay](experiments/series-replay.md)
confirmed 359 calls and 19,094,491 microcents including all workflow
pairs. The separate UAT ledger reconciled with its open receipts.

### 2026-12-31 · O · Campaign corrections · 3 · Verification and authoring

[ADR-0299](../../../decisions/0299-verify-declared-tables-before-relying-on-a-summary.md)
bounds a local extension to the existing private comparison.
For S1 the operator selects the dated source. A declared additive
series shows the signed difference. S2 reproduced 63 expected and
63 observed with offsets on d03, d11 and d20. Verify claims column
by column. C2 keeps t07 lines 7 and 8, 14 eligible, t12 and t08
first, t04 next. Hold the cutoff for stale references or missing
review entries. The C1 test resolves the supplied east case at
899, 900, 959 and 960 seconds after the host selects the rule.
It does not infer policies or dates from prose.

J1 long reviews show remaining pages. Only optional reports allow
a validated jump. Preserve distinct save approvals. Give LF and
CRLF advice on unsupported separators. The 50 core and authoring
checks include the mixed-route and changed obligation regressions.
149 CLI tests passed, including private entry and deliberate saves.
The scoped lint passed after three test-only corrections. CLI type
checking passed. Both receipt replays passed. The inspected s3
code returned 20 before and 50 after. The checker now asserts 50
separately from the 343 cases. See the [recovery protocol](experiments/series-replay.md#recovery-prompt-v2).

### 2026-12-31 · O · Campaign corrections · 3 · Review one

Review of `5f95ca245` exposed ambiguous absence when the next ticket
was named `none`. Use a distinct sentence when no successor exists.
Show the actual supplied claim counts, distinguish calculation from
checking and list discrepancies before the detailed rows. Use the
current path for the popup steps. The local result ends there. The
170 selected tests passed, including the 1,005-line queue and S2 on
both renderers at 80 and 120 columns. No reader was started from
these reports. Seven documentation link checks passed.

### 2026-12-31 · O · Campaign corrections · 3 · Review two

Review through `88e05da4f` found that an invalid field was hard to
locate in a hidden table. Name the source, line and field with fixed
labels. Refuse oversized reference lists before reading their entries.
Drop preview contents when returning to entry. Start live readings on
their own path whether or not the operator approved a replacement.
The corrected s3 checker prints both observations before assertions.
Confirmed 183 and 20 before, 343 and 50 after. The six focused
files passed 271 tests, including the reopened and replacement paths,
private snapshot cleanup and malformed table diagnostics.

### 2026-12-31 · O · Campaign corrections · Integrated evidence

The [campaign record](campaign-follow-up.md#outcome-on-development)
lists the six review rounds and their corrections. The local build
at `db3e0b0ff` passed the [workflow replay](campaign-follow-up.md#local-build-and-workflow-replay)
in an isolated CLI home. Both sets of retained evidence reconciled
offline. The earlier Home hold and slot 29 remain distinct.
Scoped ESLint and Prettier passed for the 63 changed TypeScript files.
The CLI type check, core and current-host CLI builds and seven
documentation link tests passed. No full suite, CI, Sonar, paid
submission or publication. Keep [qualification](campaign-follow-up.md#qualification)
separate from this correction record.

## 2027-01-01 · Remaining work on development

### Preflight and step 1

The [integrated plan](implementation-plan.md) starts at `bb520508a`.
The [action inventory](remaining-action-plan.md) and the second UAT
are now recorded at `f7a72a2b5`. Replaying the [sanitized records](uat-2/execution-record.md)
matched all 90 submitted jobs against 102 registrations, including route,
profile, input identity and all 269 calls. The locked 440 groups still
have five held entries each. Keep the two previous investigations
[separate](remaining-action-plan.md#r1--reconcile-usage-and-diagnose-incomplete-cleanup).

Three design reviews covered the chat, reviewed readers and workflow
paths. They distinguished a tool grant from a dispatch count, usage
settlement from physical close and a finished run from a usable answer.
The follow-up reading of [ADR-0300](../../../decisions/0300-bound-a-direct-reader-and-explain-a-rejected-reply.md)
and [ADR-0301](../../../decisions/0301-require-a-usable-text-answer-before-workflow-consumption.md)
at `7474c48c0` preserved strict legacy readers and the JSON projection.
No change to provider routing, dependencies or automatic expansion.

The width control failed at 17 and 20 before the correction. It now
stores both counts on the retained interruption, keeps earlier work
and dispatches none of that reply. The paired 15 and 16 controls stay
admissible. The [single-read assignment](../../../reference/contracts/delegation-io.md#one-read-per-assignment)
control runs real child sessions with scripted provider responses. In
each host configuration, two replies launch ten plus ten distinct children. Each
of twenty local files reaches its own child. The parent receives all twenty
markers and each child reports a saved frame. This checks the host stores
without mounting either renderer or reading back frame contents.
A separate control covers absent, extra and failed reads. A missing
terminal and a length stop after seemingly complete text both withhold
the answer. The worker inspector distinguishes invocation, observed
stop and the adapter's report. An unrelated regression test was still
checking the former generic refusal. The stronger test checks the
specific transfer denial, no retry, no private service diagnostic in
the refusal and no additional recipient. These
observations measure plumbing. They do not establish that a model
will plan twenty launches or correctly synthesize the returned facts.

A delayed physical join made the unpriced request visible as unresolved
while the recorded request counter was still zero. The test releases
that join only after inspecting the blocked reader and confirming
that replacement work is unavailable. Inspection keeps local elapsed
times and closed phase names. It does not identify the cause of the
earlier Home delay or supply a missing settlement.

The cold baseline exposed a stale composition migration test. Keep
prepared predecessor statements from 0069, upgrade through the current
migration, then exercise the current writer. The 0026 upgrade control
likewise seeds the actual earlier row shape before using today's writer.
The same controls still check old data, rejected writes and recovery.

### Step 1 verification

The [controlled reader record](qualification-results.md#2027-01-01--direct-and-reviewed-readers)
covers the separate release procedure. The original Turkish request
also runs with one prior directory lookup followed by a single
over-wide launch reply. The store keeps one earlier tool row. Both restored projections show
twenty requested, sixteen allowed and no calls from that reply. The live
ledger independently shows zero workers.
The rejected task bodies are absent. Those numbers belong to this
reproduction. The original rejected reply's count remains unknown.

The workspace pass found stale expectations, a clipped cost warning,
and a progress object that could no longer be cloned. Keep timing
inspection off that snapshot. The short stop warning keeps both the
no-retry action and potential additional charges visible at 80 by 24.
Settings now exposes the previously file-only global preference. A
new chat reads a reset as explicitly off over earlier settings. The
method trial's session now uses the host deadline timer and the
portable local rehearsal has an explicit no-provider wiring check.

The first complete CLI sweep overlapped corrections. It reported
40,581 passing, 114 skipped and 18 failures across eleven files.
All eleven affected files passed on fresh runs after correction.
The complete workspace result belongs to the later integrated revision.
The seven builds, workspace lint and types, isolated tool checks, CLI
smoke, overflow capture, budget replay and a separate bootstrap rerun
passed. The first bootstrap run returned exit 1 on invalid import during
a concurrent build. Direct repetition returned the expected 2. No
causal claim is made. Both package smoke and source map controls
stopped at `INCOMPLETE`. All five local native inventories inspected
were Darwin arm64 development inputs. The installed matrix stays open.

### Step 1 review and corrections

Three independent readings of `7474c48c0..3895ba0a2` covered child
dispatch and delivery, interruption and storage, and review lifetime.
The first new run reproduced four false completions. A partial
directory, duplicate ID, tool request attached to a normal stop and
answer entirely replaced by filtering each reached completed status.
After correction all twelve child cases pass, including a clipped
search excerpt. Check native result flags as well as envelope clipping.
Retain the terminal receipt before refusing inconsistent proposals.
A malformed argument cannot become a default Git operation.

A marker with prior calls and maximum counts took 445 bytes. The new
wording meets the 420-byte limit for all three receipt states. The
mixed 16 then 1, 4 then 17 and immediate 17 controls keep precisely
17, 4 and 0 calls. A duplicate seventeenth ID dispatches none.
Offer the limit on both direct launch tools. The 64 interruption tests
include these controls. The core suite before the four additional
controls passed 7,542 tests with one skipped.

An unrelated usage stop during a paid request previously cancelled
other readers. Fence each new admission, retain the already sent
receipts and allow an authorized answer to settle. The first timing
assertion showed a second issue. A shared validity predicate also
withdrew permission to capture the return. With that check separated,
both receipts and the completed answer survive. The comparison
control retains two known charges. The release checks include a
simultaneous expiry, dismissal and host close with one source release.
Show the operator the usage stop at preview. Record first and last
output per invocation and mark return capture. The queue and publish
marks measure the group at the host. Observing the local cancellation
signal cannot prove remote termination. Publication cannot measure
a terminal paint or spoken announcement.

Three new reviewers read `7474c48c0..5f5913e02`. The second round
traced the opening and closing tool events, the host-owned Activity
assignment and the settlement of a closing check. The single-read
cases now include absent or duplicate ends, a late argument delta and
malformed JSON. A partial tool argument at a length or filtering stop
keeps the actual reason without dispatch. Both reviewed launch actions
refuse the unsupported option before taking ownership. The older strict
interruption shape remains readable on [session NDJSON](../../../reference/contracts/sse-event-schema.md).
The fresh summary distinguishes earlier calls, live direct workers
and unresolved usage. It makes no claim about an absent worker ledger.

The closing check keeps permission to inspect a valid receipt separate
from permission to spend. A missing reader charge stops new requests
without aborting sent siblings. The release control confirms two
physical attempts and a known charge alongside unresolved exposure.
The first assertion wrongly counted only the priced request. The
attempt count includes the unpriced dispatch. The tool-only opening
now contributes first and last output marks without synthetic text.

The second pass ran 162 core tests on interruption and auxiliary requests,
49 focused CLI tests and 27 presentation and settlement checks. Selections
overlap. The broader first-round regression ran 507 CLI tests in four
files before the second-round changes. These are controlled runs.

### Step 1 independent recheck

After `3895ba0a2`, the first three reviewers informed `5f5913e02`
and the next three informed `2094894d9`. A fresh cumulative reviewer and
a separate security reviewer examined `7474c48c0..2094894d9`. Neither
reported a remaining blocker, high or medium finding. The
[repeat controls](qualification-results.md#recheck-after-the-second-reader-review)
preserve the second measurements separately from the first.

### Step 2 · Required answers and checked decisions

**Scope.** R2, R4 and local verification of R5–R9. Implement
[ADR-0301](../../../decisions/0301-require-a-usable-text-answer-before-workflow-consumption.md)
and [ADR-0302](../../../decisions/0302-check-assigned-records-before-accepting-a-final-list.md).
The design review kept literal system text out of runtime interpolation
checks. It identified three separate tasks for assigned records. Check
the actual producers before synthesis, check list and count afterwards,
and support a local comparison with no reader evidence. The latter
cannot confirm dispatch. The clarification also preserves case,
leading zeroes, excluded records and explicit empty lists.

**Implementation.** Resolve node prompts before paid work and apply the
same static checks to authoring and nested admission. The engine checks
the terminal attempt and the measured output before marking an agent
complete. A failed contract preserves the charge and supplies a bounded
validation error. An ordinary empty job keeps its old behavior. Display
the declaration in procedure and tree review. History and comparison
keep submitted settings, adapter evidence and unknowns apart. Pending
gate snapshots remain advisory. A lost ownership race cannot approve a
different decision. See the [workflow contract](../../../reference/contracts/workflow-yaml-spec.md#agent-node)
and [local comparison](../../../reference/cli/chat-session.md#check-totals-or-a-queue-locally).

**Development evidence.** With the declaration parsed but no enforcement,
the first targeted run reported ten failures. Eight exposed missing
checks. Two were test mistakes involving a YAML null type and the
assumption that a stream with no terminal must report one cost event.
After correction, text and structured controls, the machine projection,
inherited schemas and binding controls run alongside the dispatch-label
and business checks. The [case record](qualification-results.md#workflow-and-decision-controls)
describes their limits. The first gate race check expected the prior
generic message. Both competing paths now check the actual outstanding
gate, the refresh destination and the single accepted decision.

**Recovery.** Keep a compatible reader for a graph with a required
answer. Disable new launches on an affected profile while retaining
history, the current decision and settlement. Preserve explicit checks
across reopening. A local table checks supplied data only. A procedure
requiring semantic validation must carry its own verified steps, or
wait for human review. Do not resume a live hold from a controlled pass.

### Step 2 verification

The first combined run overlapped corrections. Retain the first
failures as well as their reruns. The cycle check in Home expected the
old anonymous refusal. Verify the precise reason in Home and the shell,
zero child starts and no review prompt. The history comparison test
straddled a wording change. The reminder check now registers the
shell-only logs builder and tests the separate Home refresh action.

The optional review test failed to reach **Add tests** from a stale
selection. In two of four paired repeats the Home cursor started at
**Stop** for the first section after requesting the top row. The earlier
**Resume starts** line could still be visible before the two running
readers painted. Wait for that state, then require the first selected row.
All three subsequent paired repeats and the combined seven-file recheck
passed (268 tests). The focused run command suite also passed 101 tests
alone after a process-exit exception in a concurrent run. A repeat pass
cannot explain that exception.

Local enforcement coverage ran 578 files with 15,393 passes and 13
skips on the worktree before the last table boundary control. Line and
branch coverage from the package LCOV file was 95.43% and 91.99% for
core, 96.78% and 92.63% for LLM and 97.38% and 93.09% for MCP.
The CLI package and map checks each stopped at `INCOMPLETE`. Keep the
release asset requirement and the earlier profile holds.

The combined CLI run had 40,639 passes, 114 skips and four failures
across 1,554 files. All four files passed together in the recheck above.
Subsequent checks passed the core and authoring suites, strict types,
changed-file lint, the workspace build and Web coverage (1,008 passes,
one skip, 92.44% lines and 85.73% branches). At the 200-row limit a
duplicate now invalidates its earlier match in either order. The local
API distinguishes unchecked, agreeing and disputed sections explicitly.
The two table suites each passed six tests. This is development evidence.

### Step 2 first review

Three independent reviews of `2094894d9..212ddd5f3` covered execution,
binding and operator paths. Verified corrections follow.

- Require a confirmed finish. An adapter mapping a native pause or an
  unfamiliar reason to a compatible stop now carries the distinction
  through stream and nonstream ownership. Preserve usage and observed
  settings. Test native and normalized results separately. Reject a
  substituted human answer at dispatch and recovery. Keep a real
  allowance pause and its approved call. Pin a required external
  agent's schema in the node or inline its definition.
- Check scalar paths, filter chains and null results at launch. Preserve
  explicit defaults. Separate the identity of a stored tree from the
  permission to start it anew. Keep cause and typed diagnostics in the
  engine and expose only the safe remedy. Restore valid child files.
- Show the refresh action early in the two-line Home notice. Restore a
  draft only for an unsent answer, an uninterrupted view and a fresh,
  identical, unexpired question. No replay. Distinguish a missing
  answer from truncation and a visible answer on completed nodes in the
  final report and human logs. Keep the machine format. Parse the exact
  private parallel example and check all three required nodes.
- Rotate L18 through every producer, including the change that restores
  its eligibility. Record the [58 graph trials](qualification-results.md#workflow-and-decision-controls)
  separately from the supplied-data check.

The acceptance tools found stale complete-file test counts and a source
manifest larger than 4,096 entries. Update the expected counts against
the full suites. Raise the source-entry bound to 5,120. Preserve the
byte limits, journal limits and proof requirements.

After the corrections, core passed 7,692 tests with one skipped, LLM
passed 3,334 with 11 skipped and authoring passed 117. The combined
eleven-file CLI repeat passed 634 tests after correcting the Enter
fixture in the new card test.

### Step 2 second review

Three fresh reviewers examined `2094894d9..e29a518e0`. An independent
engine probe showed that a completed reader could be replaced by a
resolved input, blank text or a truncated reply before a later approval.
Another probe spent one call on an impossible property, a bare object
and a filter chain. The valid key completed both calls.

- Keep the admitted required definition independent of later caller
  edits. Preserve the durable completion evidence in the checkpoint
  fold. Recheck the output, effective schema and receipt before applying
  another decision. Shell JSON is a display projection and cannot be a
  replacement checkpoint. Gate resolutions cannot supply a receipt.
  Detect inherited markers without running a getter. Withhold transfer
  of unconfirmed private answers even for a legacy workflow.
- Validate ordered context, typed transform and agent outputs, closed
  object fields, array navigation, filter results, child aliases and
  known producer types before dispatch. Media outputs retain their
  record shape even with a text schema. Only an engine-issued lane for
  an exact retained parent can carry its admission into a new child.
  Check fresh refusal and historical identity separately. Exercise
  reopening a SQLite root before any child has started.
- Preserve the question page with the verified draft. Use status for
  pending IDs and show completed reader delivery in Home. Leave plain
  stdout and JSON stable. Distinguish unconfirmed finish from a format
  fault. See the [separate-process check](qualification-results.md#u2-10--separate-shell-processes-with-identical-questions).
- The first repeat of the acceptance tools passed 1,319 of 1,320
  checks. One independent reader control still pinned 98 tests. The
  command suite now contains 101. Update that assertion and the
  workload documentation, keeping both required failure witnesses.

### Step 2 cumulative corrections

The fresh D64 review and independent security sitting on
`2094894d9..b14d90f28` both reproduced a new restart failure. JSON
delivery suppressed the same evidence that recovery required. Both
live JSON and the ordinary interactive control now pause, release
ownership and resume on a fresh engine with one reader invocation.
Only the required completion needs the durable exception. The
[event contract](../../../reference/contracts/sse-event-schema.md#workflow-attempt-evidence)
distinguishes the live projection from history. Keep missing legacy
evidence unknown. Preserve failed and successful attempts separately.

Additional corrections and verification cover the following cases.

- Reject undeclared fields on an input node, impossible array indices,
  nested paths under a declared scalar and impossible fallback types.
  Preserve the masked secret record shape. Keep type-compatible string
  producers for a child `code_diff` input. The restored controls start
  the intended reader and writer once each.
- Check native stop markers on both stream and generate for Anthropic,
  Gemini and the OpenAI-compatible route. Reject nonboolean declarations.
  Parse the corrected [text node](../../../reference/contracts/workflow-yaml-spec.md#agent-node)
  with a matching context and tool grant, build its plan and run
  `validateLaunchBindings` with zero provider requests.
- The complete acceptance-tools rerun passed 1,320 checks. The first
  integrated CI attempt found the initial picker frame missing inside
  the default wait, and both 80-column failure frames lost tool advice
  when usage was unknown. Wait for the actual picker title within the
  same five-second bound as its unlock. Keep billing first and include
  the tool remedy in the same bounded line. The three-file rerun passed
  64 tests, including the two colour settings.

### Step 2 · Further independent checks

The two review rounds on `212ddd5f3` and `e29a518e0` led to
`e29a518e0` and `b14d90f28`. Further cumulative checks continued
after the restart correction in `f5d41bc63`.

| Reviewed through | Observation and correction | Recheck |
|---|---|---|
| `f5d41bc63` | Two readers were charged by the scripted transport before predictable merge paths failed. A required reply filtered by the provider could be reported as invalid JSON. `a8311dc0a` checks merge kinds and limits, preserves explicit policy refusal before parsing and keeps it fatal for a custom executor | 248 core tests passed. Filtered empty, partial and valid JSON retain the reason when live receipts are hidden. No retry or consumer. Ordinary workflows retain their previous behavior |
| `a8311dc0a` | The two nullable declarations disagreed on a valid fallback. Some literal types, guaranteed fields and merge elements lost their type. Ten new tests failed before the correction. `6351528d6` uses declared types, required keys, minimum lengths and fixed branch order in one pass shared with child admission | 267 tests passed across the engine and composition suites. The [additional comparison](qualification-results.md#u2-09--matching-preflight-to-interpolation) checks 672 templates against the resolver. No false refusal in that set |

Two broader CLI runs also surfaced an unexpected exit 9. A focused
trace tied the scheduled exit to the test that intentionally fails an
engine build after opening an MCP connection. At `f59044e83` the test
uses the existing invocation fixture, advances its clock to the exit
deadline and asserts the exit code and a single close. Production timers
are unchanged. The run, picker and failure-screen files passed together
(158 tests). The subsequent CI attempt overlapped the new merge test
table. TypeScript caught a tuple callback requiring a fourth argument
on three-field rows. Destructure the supplied tuple and keep the
optional profile explicit.

### Integrated disposition

The two implementation steps are recorded on `development`. This is a
development qualification. Keep [the exit gate](../phase-2.7-agent-workflow-coordination.md#exit-gate)
open. The [action register](remaining-action-plan.md#development-disposition--2027-01-01)
separates changes to the product from the evidence needed to promote it.

The independent package coverage repeat used a single worker during
corrections. It passed 15,479 tests in 578 files with 13 skips. Package
line and branch coverage from that run were 95.46% and 92.02% for core,
96.77% and 92.61% for LLM and 97.38% and 93.08% for MCP. It overlapped
source edits. Do not report it as a measurement of the final commit.
The CLI bootstrap, CLI, media packaging, overflow capture, budget
replay and reviewer evaluation checks also passed in separate runs.

**Review decision.** A fresh complete D64 review of
`2094894d9..6351528d6` and a separate defensive review each reported
zero remaining blockers, high or medium findings. The independent
reviewer restarted a required structured false across an approval with
a single provider call in both display modes. Three filtered reply
shapes retained their fatal code. Other probes covered nullable merged
values, an impossible path and a correct final list with missing or
duplicate observations. The separate sitting also ran 227 selected
offline tests. These are probes and targeted reruns. Do not add them
to the workspace total.

**Authoring boundary.** Bind later readers to the actual producer.
An [output node](../../../reference/shared-core/node-types.md#outputnode)
is a terminal destination. The lower-level graph reader still permits
an outgoing edge from it. In an independent control with a reader,
an intermediate output and a writer, a bad property on that output
failed after one simulated call. The direct bad reader reference failed
at admission. Keep this unsupported graph out of the preflight claim.
Changing graph compatibility for historical files would require a
separate decision.

**Verification at `6351528d6`.** The workspace lint and type checks
passed. All six shared packages passed their tests. A separate
`pnpm coverage --dir packages --maxWorkers=1` run on the reviewed code
passed the local thresholds. Both runs reported 15,526 passes and 13
skips in 578 files. The two runs cover the same tests.

| Package | Passed | Skipped | Lines | Branches |
|---|---:|---:|---:|---:|
| Shared | 2,228 | 1 | 94.00% | 88.55% |
| LLM | 3,338 | 11 | 96.77% | 92.62% |
| DB | 1,690 | 0 | 89.59% | 90.50% |
| Core | 7,774 | 1 | 95.48% | 92.02% |
| Authoring | 118 | 0 | 95.45% | 90.73% |
| MCP | 378 | 0 | 97.38% | 93.08% |

Separate inspection rechecked the SDK boundary, engine imports, unchanged
package manifests, strict types, changed source formatting, Markdown links
and the [public example](../../../reference/contracts/workflow-yaml-spec.md#agent-node).
Replaying both controlled reader samples reproduced their counts and timing
order. The 24 gate databases matched the recorded decisions and terminal
branches. The campaign checks still find 90 settled development jobs,
269 calls, 61 chat children and 11 workflow readers in the second UAT.
No paid job was submitted in these two implementation steps.

**CLI exception.** The integrated `pnpm run ci` pass through
`6351528d6` stopped in the CLI tests with 40,668 passes, 114 skips and
one failure. The [200 direct returns](../../../../apps/cli/src/commands/coordination-delivery.test-support.ts)
in reverse order, width eight, inline mode, observed 63 terminal
receipts when waiting for 64. The 20-second wait elapsed. The earlier
run of this file passed. Six subsequent isolated repetitions of the
same row passed. The entire file then passed (234 tests). There is no
proof of the original cause or an uninterrupted green workspace run.

At `137c5d40b` add a bounded sample on failure only. Keep the same
assertions, waits and cleanup. In two isolated, test-only fault controls,
hold the scripted response at position 136 until the next gate, then
in a separate run omit only the 64th terminal observation. Both failed
at 63 of 64 as intended. The first lacked capture and enqueue. The
second reached both and had a last observed state of ready. Neither
identifies the original incident. Two independent reviews found one
label issue. At `1b4363857`, name the observation `enqueueCalled`.
Calling the inbox does not prove insertion.

**Package boundary.** Local package smoke and map checks require
all eight validated native targets. Both available source and dist
manifests declared `development-current` for Darwin arm64. The
[push run for the reviewed product](https://github.com/HodeTech/Relavium/actions/runs/53056053690)
published seven native inventories in attempt one. The [Intel macOS
job](https://github.com/HodeTech/Relavium/actions/runs/53056053690/job/164290026163)
failed creating the artifact after five requests timed out. The native
profile ran. The required delivery is missing. Preserve the hold until
a complete matching inventory passes the ordinary assembly, archive
and installation checks. No alternate binary, combined cross-run set,
remote retry or publication was used.

### Follow-up · User turns and automatic returns

The [second supplied conversation](delegation-turn-limit.md#ten-starts-and-ten-refusals)
had ten accepted IDs and a normal stop. The automatic delivery then
carried ten refused starts. Do not combine it with the earlier width
incident or either usage hold. Inspecting the typed records started
no new worker and changed no user session.

Two preflight reviews checked the decision, including the timing of
transfer checks and the difference between a status observation and a
new assignment. At `11801335b` record [ADR-0303](../../../decisions/0303-finish-direct-launches-before-automatic-delivery.md).
At `871f141c0` clarify consecutive tool rounds, narrow the automatic
tool offer and check the same permission again before dispatch.
Only the immediate parent receives the live classification. The host
distinguishes a cut-short listing from an unverified answer. Do not
use report text or a stored transcript to choose an origin.

**First review.** Three readers examined admission and transfer,
model-visible behavior and the tests. At `458555189` reconcile the
one-off notice with the prohibition on saving a single-read assignment.
Keep an incomplete listing visible even when a blank reply or output
limit ends the worker. Report free live slots in root launch receipts
without granting or reserving them. Direct a single-call route to
use serial rounds. Confirm the guidance on the initial request and
verify the registered IDs in a status response.

The [scripted CLI controls](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
start real child sessions on temporary files. Keep these checks
separate from a paid planner trial.

| Control | Observed result |
|---|---|
| Stop after ten on each CLI host | Ten distinct workers, nine complete, one cut-short listing. All ten later launches and the substitute read refused. Status contains all ten IDs. A fresh human turn can read again |
| Two rounds of ten on each host | Twenty distinct reports through automatic delivery, one read per assignment and forty child requests per run |
| Two rounds and a bounded wait in Home | One status response carried all twenty reports. Four root requests including the final response. No extra automatic turn |
| Lead with and without the status grant | A single-read grandchild returns only to the lead. A substitute read fails in both cases. The ordinary lead's report reaches the root |
| Mixed question and single-read inbox | Relay remains available. New launches remain unavailable |
| Twelve live slots with one already occupied, then an uncapped tree | Admission closes at the first tree's limit. The second tree reports the missing live ceiling. Neither receipt reserves capacity |

The pre-correction scoped CLI run passed 1,108 checks in 30 files with
one skip. The first review corrections passed 30 selected checks.
Counts overlap. Two diagnostic controls repeated on the changed
delivery file still distinguished a held response at position 136
from a missing terminal observation at position 143. Both deliberately
failed the same 63-of-64 assertion with different capture and enqueue
evidence. The historical timeout remains unexplained.

**Second review.** Two fresh code reviewers and an independent
defensive reviewer examined `934c7330e..458555189`. The defensive
review had no findings. The others identified two medium and three
low findings. At `b348d080f` make the twenty-worker example conditional
on that exact request. A refusal must not direct the planner to cancel
an existing worker. Preserve a known incomplete read on timeout or
operator stop. A stop still spends no parent turn. Exercise an
ungranted status call as well as the no-call case. Only the former
fails the lead. The child result remains local to the lead.

A serial fixture with one launch per reply collected all twenty
reports with a bounded wait. The parallel fixtures explicitly declare
multi-call support. Both are scripted. These controls cannot verify
a live model's decision to request the right number of workers.

**Mounted controls.** A repeat of the workspace tests during correction
passed 15,526 package checks with 13 skips. It passed the delivery
file, including the previously stalled row. The CLI reported 40,678
passes, 114 skips and one failure. The standalone session picker's
display stayed empty after a paste. In the [earlier remote CLI
shard](https://github.com/HodeTech/Relavium/actions/runs/53056053690/job/164290749411)
a worker question appeared but the mounted Home did not show
Activity after the chord. Both tests passed on isolated repeat.
Output capture alone does not establish that the mounted card is
ready. At `b348d080f` wait for the real picker flush and the matching
question frame before sending input. Keep the production visibility
checks, input sequence, timeouts and assertions. Twelve mounted
cases passed on repeat. The initial failure causes remain unproven.

**Independent close-out review.** A fresh D64 reviewer and a separate
defensive reviewer each checked `934c7330e..b348d080f` and reported
no blocker, high, medium or low finding. The new [installed check](qualification-results.md#installed-controls-for-the-second-chat)
qualifies the earlier product commit `458555189` only.

**Local workspace recheck.** The product tree at `b348d080f` passed
`pnpm turbo run lint typecheck --concurrency=1` (20 tasks),
`pnpm turbo run test --concurrency=1` (14 tasks, 12 cached),
`pnpm turbo run build` (seven tasks), `pnpm lint:test-isolation` and
`pnpm db:sync-check`. Shared package totals were 15,526 passed and
13 skipped. The CLI passed 40,684 with 114 skipped. All 243
delivery tests, 258 delegation host tests and eight mounted picker
tests passed. This yields 56,210 passes and 127 skips. Keep the opt-in installed
runs and the two deliberate diagnostic failures separate. This is a
workspace recheck. CI, release approval, live planner performance and
human acceptance each need their own evidence.

**CI follow-up.** On the earlier `458555189` revision,
[CLI shard 2](https://github.com/HodeTech/Relavium/actions/runs/53059148455/job/164300733772)
observed `starts` instead of `row/m1` after Up in Home.
The tested string could also match a notification. The popup accepts
navigation only on an acknowledged frame. The original job did not
record the acknowledgement state. At `c6ef02aa3` require the actual
comparison row and the current snapshot's acknowledgement before the
single input. No timeout or runtime change. Include the wait in time
from warning inspection to opening the detail. Do not interpret that
as keystroke latency. The full comparison file passed all 100 tests.
Six timed cases also passed with no timed-out reader, at findings 1,
100 and 199 on each renderer. Prettier, ESLint and CLI type checking
passed. Two reviewers followed by two fresh reviewers reported no
findings. This test-only correction followed the full workspace run.
Remote CI has not established a pass for this change.

### PR 118 · Independent assignments after direct reads

See the [incident analysis and original Sonar ledger](pr-118-review.md).
[ADR-0304](../../../decisions/0304-separate-completed-direct-reads-from-new-assignments.md)
covers the projection and the nested tool checks. The decision was
reviewed before implementation. The first code review found a gap in
the lead collection assertions and an unrealistic timing assumption.
At `10a6b5042` check the two reports per lead and both source reads,
use context pages for progress and narrow the tool guidance.

The second review distinguished automatic inheritance from an explicit
choice or effort pin. At `c579fb8d9` qualify the guidance and cover
the relevant prompt. A separate defensive review through `10a6b5042`
found no contract violation. The subsequent change touched prompt
guidance, its test and documentation. Two fresh reviewers reported
no findings over `77b5fb414..c579fb8d9`. This review does not close
the open qualification items.

The integrated recheck exposed a prompt cost regression under shared
budget pressure. See the [budget control](pr-118-review.md#shared-budget-regression).
A fresh review through `97bbc9ef2` confirmed the compact instructions
preserved the constraints. The unmodified adaptive transport tests also
passed on isolated and full repeat. Their earlier three failures do
not have an established cause. No timeout was increased.

At `841ee6d93` address the two new keys from the
[intermediate Sonar scan](pr-118-review.md#reanalysis-and-remaining-work).
At `0cfb43055` preserve all four required direct-launch phrases.
During the full recheck, the 20-section Home alternate-screen Stop
test timed out moving from reader 3 to 4. The selected state had
advanced, but the test did not check that the new frame was shown
before the next key. Two isolated repeats passed. At `f63dd2cf2`
wait for the matching painted selection before navigation and
activation. Preserve all 16 cases, the blocked join, the small-screen
key and the original deadlines. The isolated file passed again.
This closes a test ordering gap. It does not establish the cause
of the original lost input.

**Final code verification at `f63dd2cf2`.** The six shared packages
passed 15,527 tests with 13 skipped. After the CLI corrections, rerun
the full CLI suite with `pnpm --dir apps/cli exec vitest run --maxWorkers=12 --minWorkers=1`.
All 1,542 enabled files passed with 14 skipped. The CLI passed 40,702
tests with 114 skipped, including all 247 delegation delivery cases
among the passes. The combined totals are 56,229 passed and 127
skipped. The focused repetitions are outside those totals. The
earlier mixed workspace runs with failures remain diagnostic runs.

Workspace lint, final changed-file lint, tool lint and type checks,
workspace type checks, build, test isolation, engine dependencies,
database sync, formatting, Markdown links, service and pressure
controls passed. A fresh cumulative review found no issues after
the last two corrections. The [code quality result](pr-118-review.md#reanalysis-and-remaining-work)
is distinct from GitHub CI, live model and operator qualification.

### Maintainer review prompt

```text
Review development from bb520508a through HEAD with relavium-reviewer.
Follow AGENTS.md and CLAUDE.md. Read the Phase 2.7 remaining action plan,
its incident analysis and implementation log, ADR-0300 through ADR-0303
and the linked amendments. Check shared, core, DB, LLM, authoring and CLI
boundaries, migrations, public contracts and tests. Reconcile the two chat
incidents against the separate group, worker, tool and usage receipts.
Check same-turn launches, automatic permissions, mixed and nested returns,
partial reads, late settlement, workflow answer requirements, checkpoint
resume, decision freshness and independent coverage before consumption.
Check product and qualification evidence separately. Preserve the two
usage holds, native package requirements and independent study populations.
Use offline fixtures. Report confirmed issues by severity with file, line,
impact and a regression control. Give a separate acceptance disposition.
```

### Phase 2.7 · Agent updates and Activity · 2027-01-01

[Chat controls](../../../reference/cli/chat-session.md#delegated-work-in-chat)
and the [chat grid](../../../reference/cli/surface-language.md#5-the-chat-grid)
describe the two renderers. This CLI change covers the live transcript,
operator commands, session display on resume, the Activity dock and popup,
the worker inspector and the agent definition and current agent views.
It leaves scheduling, grants, approvals, result delivery, journal retention
and model input unchanged.

**Evidence.** The workload that prompted this change had ten top-level
workers, nineteen accepted children and one refusal. We exercised the
29-worker layout in a rendered popup at 80×24 and 120×24. The 80-column
full-screen view kept all ten roots visible. Inline kept the tenth
reachable by keyboard. In full screen, 38 consecutive start and completion
notices shared one group. In inline Details, the keyboard reached the last
of 38 events and closed the group. A refusal split the group and stayed
visible. In a longer sequence the 65th event started a second group.
The scripted chat tests checked twenty direct workers followed by
ten leads with twenty children and two tool calls per child. These checks used local simulated terminals and scripted
providers. They do not extend the live UAT or the operator study.

**Corrections and review.** Moving the shared text cleaner out of the run
card removed a module cycle that affected native prompt timing during
initialization. The native prompt checks passed without changes to
deadlines. The first independent round covered the activity list and
inspector, transcript controls and worker delivery. We reproduced missing
notice styles in operator and resume paths, ambiguous follow-up counts
and third-level names, clipped wide names, inaccessible group controls
on members and loss of branch context or keyboard hints on a short screen.
The regression cases include duplicate names, a 16-child branch, a
no-mouse resize, both chat hosts and a comparison of the terminal
attributes of a normal reply, a workspace note and an agent receipt.

**Second review.** Three fresh readers checked the cumulative change.
When a person was reading earlier messages, an event added to the same
group did not trigger the new-message indicator. In Details a newly inserted group or a
growing group could move the highlight away from the selected call. At
80 columns, padding on a folded branch could conceal a failure alongside
a question and an alert. All five regression cases failed before the
corrections and passed after them. The host now tracks new events in the
last group, keeps the selection on the same call and gives alerts priority
over column alignment. The selected branch also lists these conditions.

**Local verification.** In the full CLI run 40,714 checks passed and 114
were skipped. Six checks failed in three files. Four still expected the
full return-to-chat instruction, which the compact footer had shortened.
The tab shortcut moved to the tabs row where it fits. Two Home tests
failed to observe the return to Home under load. One HTTP check also
timed out during a parallel rerun before its approval step. All 99 tests
in those three files passed in a single-worker rerun with their original
deadlines. The full run did not pass in one invocation. The six shared
packages recorded 15,527 passes and 13 skips.

After the second round, one standalone Activity shortcut check missed
its expected frame. Its 142-test file passed in isolation. All 1,477 tests
across the final 19 affected suites then passed together with two workers
on `e958222af`. Lint, type checks and the build passed on the same CLI
sources. The full CLI suite was not rerun after the second review.

### Reviewer handoff for the Activity changes

```text
Review development from e546be5ef through e958222af with
relavium-reviewer. Read ADR-0145 and ADR-0220. Trace typed host events
from delegation to the chat store, resume and both terminal renderers.
Check the keyboard and mouse paths, stable selection, alerts, costs,
branch lineage, follow-ups and command notices at the terminal floor.
Use the scripted delivery tests and the mounted terminal fixtures.
```

### Phase 2.7 · Reading an active delegation tree · 2027-01-01

The six-worker case had two direct leads, each with two children.
On a short terminal, progress ended mid-word and wait and comparison
commands looked like additional workers. The screenshot also showed
the selected task below the delivery receipt. We exercised that
layout with the same branch and child names.

Commits `968235f1c`, `074d00e2a` and `80e5c3c2c` update the existing CLI popups under
[ADR-0145](../../../decisions/0145-the-cli-has-one-surface-language.md) and
[ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md).
The [chat reference](../../../reference/cli/chat-session.md#hosted-workflow-activity-in-chat)
covers navigation and cost coverage. These changes leave scheduling,
budgets, approval rules, storage and agent communication unchanged.

**Behavior checked.** The six-worker fixture exercises both chat renderers
at 80×24 and 120×24 with colour on and off. It selects a completed child,
opens the inspector, moves away from Assignment and returns to the same
worker. The 29-worker drill checks all ten roots at 80×24 on the alternate
screen and nine plus the overflow marker inline. Other cases cover
101 children with a name collision across pages, a waiting leaf and a
folded branch, acknowledged failures, long labels, mixed-width text,
three tabs, and a workflow with one of two node records retained.

**First review.** Independent reviews covered geometry, worker navigation
and status evidence. The issue key disappeared on the first branch.
A seen failure stayed in the jump cycle and a child could hide the
reference of an off-page parent with the same name. Compact rows could
split a count. Estimate wrapping could change a literal private-use
character in a path. The workflow preview could imply a final cost
before settlement and complete coverage after truncation. Reproduced
cases now have regression tests.

**Second review.** A new set of three reviewers checked the cumulative
diff. Going back from a recorded workflow's detail could restore the
wrong denominator. The control menu and report now use one summary.
A paused project remained live, which obscured the pause in the list.
Its display now follows the observation while the run keeps its stop
control and pending cost. A hard wrap through an estimate could expose
an internal character. A regression test checks the exact text across
that boundary. Temporary probes reproduced all three findings before
the fixes. A separate 113-worker scenario kept its selection across
page changes, a completion, a folded branch, a tab switch and inspection.

**Rendering evidence.** A local Ink probe compared every non-empty
row of the six-worker frame against the simulated terminal and checked
cell attributes in all eight renderer, width and colour combinations.
Selected text was bold and inverse. Unselected lead names and status
words were bold. Task text kept its normal weight. A separate review
checked 336 layout combinations between 80 and 400 columns.
These checks used synthetic data. They do not count as live model
trials or an operator study.

**Local verification.** The first full CLI run identified one changed
scope label after 40,728 passes. Keeping the fixed scope in the command
name cleared the failure. At `074d00e2a`, the second full CLI run passed
40,735 tests and skipped 114. Six unchanged shared packages reused
15,527 passes and 13 skips from the local cache. After the second review,
all 6,681 tests in the 161 affected and related CLI suites passed at
`80e5c3c2c`. This selection included all popup tests, the terminal surface
matrix, the adaptive project, inline workflow activity, session history,
release checks and the worker projection. All 21 lint, typecheck and
build tasks passed. All seven Markdown and reference checks passed.

### Reviewer handoff for the worker and workflow views

```text
Review development from ddbc33dbc through 80e5c3c2c with
relavium-reviewer. Inspect the CLI popups and live project status
projection against ADR-0145 and ADR-0148. Check the six- and 29-worker
cases at 80×24 with both renderers and colour off. Test issue navigation
through folded branches and verify retained node counts after Esc.
Check that pausing a project preserves its controls and pending cost.
```

### PR 118 · Two independent reports on 24bd72070 · 2027-01-01

The [follow-up](pr-118-follow-up.md) maps both reports to changes,
regression checks and remaining qualification. The initial corrections
ran from `49ec3480d` through `1c2fb7d56`. A first review led to
`b05e910fe` through `d6b301106` for tree deadlines, custody, Home
handoffs, spending holds and the service controls. A second review led
to `f06d66250`, `f07fc654e` and `5f198abef` for retained outcomes,
independent comparisons, recovery above the receipt limit and
authority at commit. No change to the public rollout decision.

For review, open Activity while a worker question owns an edited
draft. Delay the opening and send the next key before the frame
mounts. Then withdraw one source during a reordered saved review,
reduce the remaining budget and inspect the unaffected evidence.
Change the policy during the next write and verify rollback.

## PR 118 merge checkpoint

[PR #118](https://github.com/HodeTech/Relavium/pull/118) merged on
2027-01-01 at 11:18:19 UTC. Commit `fe71ba151` joins `425c2e2af`
and `266b1f411`. The latter and the merge have the same Git tree,
`39282b9dc306c699933a041a6976d95a0d32533b`. The eight steps, the
[two follow-ups](remaining-action-plan.md#development-disposition--2027-01-01),
[review corrections](pr-118-follow-up.md) and
[dependency changes](pr-118-dependencies.md) are on `main`.

- The [PR head](https://github.com/HodeTech/Relavium/actions/runs/53123568837)
  had 50 passing and four skipped checks. Sonar passed its five conditions.
  Local checks on Apple Silicon with Node 22.23.1 and pnpm 9.12.3
  passed lint, typecheck, build and 56,320 workspace tests. 127 tests
  skipped. The tools suite passed 1,320 tests.
- [Package coverage](https://github.com/HodeTech/Relavium/actions/runs/53123568837/job/164505418753)
  was 92.40% lines and 87.59% branches in aggregate. The three separate
  phase thresholds still require individual results.
- See the [installed record](qualification-results.md#pr-118-final-package)
  and the separate [merge run](https://github.com/HodeTech/Relavium/actions/runs/53130999491).
  Identical source trees do not establish identical archive bytes.
  The [phase exit gate](../phase-2.7-agent-workflow-coordination.md#exit-gate)
  and public release remain separate decisions.

## Post-merge qualification · 2027-01-01

Follow the [qualification record](uat-2/after-merge.md) for candidate
identities, installation, provider evidence, controls, withdrawals
and [offline checks](uat-2/after-merge-checks.md). These changes are on
`development` after the PR 118 merge.

- `65b3621e7` through `ac96fe1fd` remove unnecessary draft pricing.
  `6a7ce32fa` through `64f286e2a` cover transport cancellation, joins,
  accounting and admitted time. The qualified hosts retain invocation
  tracking. Check the separate untracked-chain limitation.
- `e36fd2ef4` and `2c333f9de` add ordered answers and reject ambiguous
  numbers and repeated keys. `689365e0b` limits the advertised read
  arguments. The tool still checks every actual read.
- `fff337afa` and `fa5e88260` address the observed Windows repair and
  candidate handoff checks. Remote platform and gate confirmation
  remain outstanding.
- `ba2774eb6` checks current authority around all grants for the
  frozen originals. The first review identified a test gap.
  `51769aa55` asserts loss during the last callback directly. The
  five focused tests passed. Two fresh reviewers and the independent
  security sitting found no remaining issue in that change. The
  installed host receives the input through the operator fixture.
  Keep fixture revision and archive digest together.

## Distribution and release qualification · 2027-01-01

The [run record](uat-2/recovery-and-dispatch.md) covers the installed
archives, live outcomes, recovery, time and local exposure. These
revisions follow PR 118 on development. No public package changed.

- [ADR-0305](../../../decisions/0305-read-a-pinned-set-through-one-local-view.md)
  binds a single virtual view to five independently authorized reads.
  From `35bdaf501` through `ef067ec36`, reject a second request on
  unusable evidence and distinguish verdict errors in Activity.
- From `316f640f0` through `b8f105dbe`, preserve provisional exposure
  on interrupted untracked reads and a settled buffered price. The
  operator's prior disposition keeps earlier unverified calls separate.
- [ADR-0306](../../../decisions/0306-keep-template-reads-from-activating-skipped-routes.md)
  separates activation from ordering. From `085e8cda9` through
  `1a81b5935`, carry routes in the graph, align preflight and reject
  inconsistent checkpoints before resuming. A rehearsal caught the
  original erroneous ready path on missing evidence.
- From `4df46874f` through `59a92c9e8`, account for the active reader
  clocks without borrowing a start or extending the deadline. The
  second review verified the regression at sibling settlement.
- `5dca706e2` narrowed a native witness to one account. The first
  reviews identified the refreshed-only model case. `2041b7763`
  requires shipped and live ownership. Two fresh reviews found no
  further blocking issue. `ed47f2107` also checks model hiding.
- The synthetic [workflow](../../../../tools/coordination-controls/dispatch-study.mjs)
  includes the failed proposals and their corrections in the study.
  Two further reviews covered team-size controls and the evening
  cases. `cb97a9c66` tests the exact changed fee and revision.

Keep the [remaining plan](remaining-action-plan.md) and phase exit
gate open. Local status does not attest remote CI or platform coverage.

## 2027-01-01 · Reader timing and engineering decisions

[ADR-0307](../../../decisions/0307-budget-extra-reader-time-at-claim.md)
and the [new study](uat-2/reader-time-and-triage.md) follow the
[earlier release failures](uat-2/recovery-and-dispatch.md#decision-on-large-groups).
Work stayed on development.

- `6b534dbee` records the decision. `bf785e043` binds the reviewed
  range to the host offer, admission, holds and dispatch. The
  first reviews found delayed final callbacks. `1a00903e3` rejects
  late answers while preserving the receipts. A fresh review
  requested the granted time in history. Repetition also reproduced
  expiry rounding at fractional starts. `bcfb0e91c` fixes both.
  The installed study uses that archive.
- `21dce3d67` separates the deterministic receipt check from
  the model votes. Two independent reviews identified rounded
  fractions. `389c1a8f8` checks the original numeric spelling
  and plan digest. A second round exposed a sparse in-memory
  attempt list. `24e6cfa82` rejects that omission as well.
- `c50eab1f5` compares engineering investigations. First reviews
  found ambiguous inputs and a missing gate preview. `a911c38f9`
  verifies the actual role messages, models, efforts, preview
  and report disposition. The second round clarified two more
  prompts in `72426b29c`. `63470e1d9` groups the same work under
  four investigators. `712bd8b3e` isolates experiment mutations
  and binds every case ID to its text. Independent second reviews
  found no further blocker.

The final installed cohorts covered both hosts at 200 with
a clean review, one repair and a controlled stop. The extra limits
did not prevent every failure. The study retains the incomplete
sessions, stale verdict controls, and reservations independently.
The [usage ledger](uat-2/reader-time-and-triage.md#usage-in-this-study)
keeps scripted, priced and unresolved activity separate.

Two independent rounds reviewed the evidence from `d710435e7`.
`d39f692ac` corrects the timing total and opening charges, records
the exact N07 decision error, checks the reviewed states and isolates
local store time. The second review tightened the chronological
prerequisites, treatment of disputed attempts and invalid responses.
The original provider outcomes remain unchanged.

The [remaining plan](remaining-action-plan.md) still owns qualification.
