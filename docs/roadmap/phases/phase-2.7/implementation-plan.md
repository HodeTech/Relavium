# Phase 2.7 implementation plan

> Review checkpoint · 2027-01-01 · [Workspace](README.md) · [Workstreams](../phase-2.7-agent-workflow-coordination.md#workstreams) · [Milestones](../phase-2.7-agent-workflow-coordination.md#milestones)

The maintainer scheduled the full phase on 2026-12-30. Copy the section below for each package.
Keep observed outcomes in the [implementation log](implementation-log.md).
The [campaign follow-up](campaign-follow-up.md) owns the three
correction steps after the matched experiments and UAT.

For [ADR-0304](decision-register.md), the later Activity and agent changes
and the two reviews of `24bd72070`, see the [implementation log](implementation-log.md)
and [follow-up](pr-118-follow-up.md). Earlier assessments retain their original scope.

## Package template

### [Workstream and package title]

- **Prepared by and date** — [Agent, ISO date and checkout revision]
- **Purpose** — [Operator need, current limitation and observable improvement]
- **Scope** — [Included behavior, explicit exclusions and compatibility constraints]
- **Phase coverage** — [Links to the owning workstream, milestone and applicable acceptance checks]
- **Entry conditions** — Link the relevant [readiness assessment](implementation-readiness.md) and [dependency rows](dependency-matrix.md).
- **Sequence** — [Proposed position, rationale, independent work and integration point]
- **Decisions** — Link the applicable [decisions](decision-register.md) and describe any unresolved boundary.

#### Proposed changes

| Package and file | Existing responsibility | Proposed change | Contract or invariant to preserve |
|---|---|---|---|
| [Relative path, mark new files] | [Owner and current behavior] | [Change and rationale] | [Link or constraint] |

#### Verification and review

| Area | What to specify |
|---|---|
| Functional tests | [Test file, fixture, command, expected outcome and a failing control] |
| Integration and regression | [Affected hosts, interactions, failure paths and existing behavior to preserve] |
| Performance | [Baseline, workload, resource limits, metric, threshold and comparison method] |
| Security | [Data, authorization and effect boundaries, required review and refusal cases] |
| Delivery | [Compatibility, activation, rollback and operator documentation] |

#### Completion criteria

- [ ] [Observable outcome and exact evidence that would establish it]
- [ ] [Failure or regression the tests must detect]
- [ ] [Applicable review, performance and quality gates with evidence owner]

Add package-specific criteria. Link to the relevant
[phase exit conditions](../phase-2.7-agent-workflow-coordination.md#exit-gate)
and identify anything that must be verified at a later integration boundary.

## Delivery sequence

Prepared by Codex on 2026-12-30 against `b58297aca`. The
[assessment](implementation-readiness.md), [dependencies](dependency-matrix.md)
and [decisions](decision-register.md) apply to every step. Keep A separate
so the measurements and failure controls precede all runtime changes. Group
the remaining work by [demonstration](../phase-2.7-agent-workflow-coordination.md#milestones).
A step may span commits in several packages. Review their cumulative diff.

| Step | Change and ownership | Evidence required to finish |
|---|---|---|
| 1 · [A](../phase-2.7-agent-workflow-coordination.md#p27-a) · Baseline | Add isolated tests beside core's engine, CLI delegation and chat commands. Keep existing limits in production. | Trace all six supplied inputs through the graph and scripted answer. Detect each bad binding, missing value and reversed rule. Replay both chat hosts and the 100/200 worker trial. Exercise all six critical failures, record ordinary latency, costs and first divergence. |
| 2 · [B](../phase-2.7-agent-workflow-coordination.md#p27-b)–[D](../phase-2.7-agent-workflow-coordination.md#p27-d) · Individual investigator | Bound the proposal in shared and core. Use CLI mandate, configuration, instruction and skill owners. Separate the ADR-0202 compatibility correction from new group behavior. | Test EN/TR prohibitions, scope, absent and explicit limits, read authority, stale sources, actual tools, private facts and compaction. Repeat the six-value and rule checks. No group launches in M2.7-1. |
| 3 · [E](../phase-2.7-agent-workflow-coordination.md#p27-e)–[H](../phase-2.7-agent-workflow-coordination.md#p27-h) · First group | Core queue and verification, CLI host, LLM transport and DB usage owners. Bring prerequisites through their existing owners before wiring production. Include inspection, hold and stop now. | Six on two with a silent root, five supported in six starts or six in seven. Exercise question pressure, expiry, duplicate callbacks, independent selection, launch and close cost. Qualify 20 before widening. |
| 4 · [I](../phase-2.7-agent-workflow-coordination.md#p27-i)–[K](../phase-2.7-agent-workflow-coordination.md#p27-k) · Changes and recovery | Extend core dependency checks, CLI recipient policy and DB recovery. Preserve historical usage and independent review. | Exhaust incomplete selections. Change a premise for two readers, keep a blind reviewer isolated, reopen twice without dispatch, expire and delete. Review 100 before 200. |
| 5 · [L](../phase-2.7-agent-workflow-coordination.md#p27-l)–[N](../phase-2.7-agent-workflow-coordination.md#p27-n) · Finish and repeat | Integrate Home and standalone views, authoring, run comparison and one authorized coding owner. Keep existing launch and write review paths. | Test keyboard and inline controls at 80×24, resize, stale actions, every M1–M6 stage, approvals in both orders and ten coding scenarios. Require an exact candidate after a user edit. |
| 6 · [O](../phase-2.7-agent-workflow-coordination.md#p27-o) · Qualification | Compare clean and upgraded packaged CLI, record limits, update contracts and both manuals. Rehearse disable and rollback. | Reconcile every [matrix](../phase-2.7-agent-workflow-coordination.md#qualification-matrix) cell. Verify 201 attempts, 1,000 current observations, level 2 recovery, real models, human trials, local and required CI separately. |

### Review and verification

- [x] For each step, run the [standards checks](../../../standards/code-review.md)
  and [tests](../../../standards/testing.md), commit on `development`, then run two
  independent rounds with fresh reviewers in the second. Verify each finding,
  add a regression control and commit corrections before the next round.
- [x] Apply D64 to sensitive changes. Require a clean cumulative round and
  a separate [security review](../../../standards/security-review.md).
  Record exact revisions and remaining gates in the [log](implementation-log.md).
- [x] Compare against the [declared protocol](qualification-results.md).
  Revert exposure on failed eligibility, preserve authorized inspection and
  reconcile usage. Check the [exit gate](../phase-2.7-agent-workflow-coordination.md#exit-gate)
  before requesting phase acceptance or opening the integrated PR.

## B–D · One investigator and review admission

Codex, 2026-12-30. Start with the [A controls](qualification-results.md#a--second-review-retest).
First apply the independently accepted ADR-0202 clarification as
a compatibility fix. Compare both profiles against A before changing
the resolver. This preserves the operator default and corrects the
previous repository override. M2.7-1 then keeps that production
delegation path unchanged. The [dependencies](dependency-matrix.md)
permit isolated local review. Group dispatch, persistent task facts and new child tools
stay outside this milestone. The bounded proposal must fail before claiming
that a group is available.

| Owner | Change | Check before integration |
|---|---|---|
| [CLI resolution](../../../../apps/cli/src/config/resolve.ts), delegation driver and [settings](../../../../apps/cli/src/popups/operator-settings-session.ts) | One value and source description for the live-worker ceiling. Keep the running driver's current values separate from reloaded preferences. | Show the three changes among the 19 predeclared rows. Include workspace zero and 100 and a higher explicit operator limit. Test the correction through both displays and the actual shared coordinator. Protect depth and both budget types. |
| [Shared](../../../../packages/shared/src/delegation.ts) and [core](../../../../packages/core/src/engine/adaptive-run.ts) | Strict proposal and source types. Check membership, dependency order, start claims, recipients, local routing and feasibility. | Reject unknown fields, aliases, incomplete pages, cycles, changed revisions and infeasible reservations before allocation. Check negative and quoted EN/TR requests in the CLI. |
| CLI read owners and core evidence | Bind comparison and freshness to reviewed supplied inputs. Validate effective rules, scoped occurrences and actual tool receipts. | A supplied set cannot establish the state of the worktree. Recheck permission before use. Keep missing, disputed, unsupported and equal results distinct. |
| CLI guidance and core task record | Resolve eligible scoped guidance and one complete procedure. Isolate short-lived facts by owner. | Check origin after compaction, an undersized context, same-named procedures, an edited premise, withdrawal and sibling exclusion. Compare requests and verified answers separately. |

The [tool cases](../phase-2.7-agent-workflow-coordination.md#p27-c)
belong to core registry and turn tests, CLI delegation and LLM request
tests. Compare final serialized offers for the root, catalog, generated,
nested and workflow paths. Include read-only refusals, revised inputs,
repeated calls, exhausted pages and the 20, 100 and 200 reader trials.
Count logical and physical reads separately. Test incompatible audiences
and independence before reusing a read.

The [guidance cases](../phase-2.7-agent-workflow-coordination.md#p27-d)
belong to the CLI instruction and skill owners, host and core task record.
Exercise Auto staging and explicit reload, opt-outs, held-out skill
cases, competing methods and private facts after compaction. Keep
projection separately disabled outside the pilot. Include a diagnosis
of the masked comparison from inspectable evidence. Record the human
trial separately from the scripted explanation.

Run the original scripted cases, the amended cases and a matched check
on both CLI entry points. Track setup, tool and answer calls separately.
Do not claim a speedup from uncontrolled local load. Require two new review
rounds, a dedicated security review and documented gate results on the
final implementation. Revert exposure of a new operation if it cannot
preserve the current grant. Keep protected operator defaults in force.

## E–H · First complete group

Codex, 2026-12-30. [Dependencies](dependency-matrix.md) and
[readiness](implementation-readiness.md) separate the isolated exercises
from activation in Home and standalone chat. Keep one package for the
[first integrated test](../phase-2.7-agent-workflow-coordination.md#first-integrated-test).
Prepare its independent expected results before a worker starts.

| Boundary and owner | Implementation order | Failing control and required evidence |
|---|---|---|
| [Shared events](../../../../packages/shared/src/run-event.ts), [session writer](../../../../apps/cli/src/chat/session-host.ts), [usage](../../../../packages/db/src/session-usage-receipt.ts) | Settle D52 once. Preserve one primary owner, independent sequence numbers and original invocation. Retain parentage before protected work. | Old reader, mismatched owner, nested charge, late receipt, reopen, reversible removal and restoration. One root charge despite forwarded receipts. No permission restored by history. |
| [Core admission](../../../../packages/core/src/engine/review-admission.ts), new pool and receipt tests | Model claims and branch rotation first. Index outgoing edges and waiting positions. Count physical permits separately from residents, captures and pending returns. | Simulate duplicate wakes, blocked routes, expiry, questions, uncertain settlement and stop during teardown. Check service within one rotation. Exercise 6 on 2 and the isolated 20, 100 and 200 cases. |
| [Delegation host](../../../../apps/cli/src/delegation/host.ts), [route transport](../../../../apps/cli/src/providers/route-transport.ts), root ledger | Forecast direct launch against the same owner. Reserve the last required send and close before optional work. Hold rate pressure across work sharing a verified route in this process. | One microcent before and at the launch threshold. Serial 200, replacement, safe retry and independent spent totals. Compare fixed windows to measured pressure. Show cross-process limitations. |
| [Live evidence](../../../../apps/cli/src/chat/live-evidence.ts) and [verification](../../../../packages/core/src/engine/review-verification.ts) | Bind delivery to the reviewed reader and version. Keep transport receipts and local inspection separate from actual use. Verify members independently at close. | Lose one observation on section two. Repeat inspection and notification. Require five supported in six attempts or exactly six in seven. The root stays silent until the local decision. Hold expired or withdrawn uses. |
| [Wave 7](../../current.md#wave-7--orchestration-and-the-gate) integration | Follow N remainder, row 14 and authored P, then row 13 with its dedicated generation review and O. Check the shipped ordinary child limits against each older requirement. | No group integration before the owners are present. Protect 1.0 readers, reject unsupported composition and keep dynamic invocation out. Reconcile sibling failure and waits with existing observers. |
| [Home and standalone](../../../reference/cli/chat-session.md) | Use the same operation projection. Local progress, blockers, inspection, stop and explicit repair must remain reachable during a model wait. | Repeat both outcomes, report stale or unsupported evidence, check real authorization after compaction, confirm release and measure latency, costs and peak storage before widening. |

Retain ordinary delegation during rollout. Stop new group admissions on a
failed invariant. Drain and settle existing usage before removing a reader.
Do not use a scripted trial to qualify a deployment. Apply the same review
cycle to the cumulative package and the dedicated security checks to
ownership, generation, return and storage changes.

### Authored workflow composition within E–H

Codex, 2026-12-30. The accepted [decision](../../../decisions/0283-compose-authored-workflows-under-the-root-run.md)
specifies the P prerequisite under [Wave 7](../../current.md#wave-7--orchestration-and-the-gate).
Keep it in the group review scope. Its parentage and ownership rules
also apply when later work needs to inspect a nested run.

| Owner | Change | Required evidence |
|---|---|---|
| Shared schema, core parser, planner and executor, authoring | Introduce 1.1 and the actual handler together. Check typed bindings and visible ancestors. | Preserve 1.0 and historical reads. Reject generated calls, unresolved references, cycles and oversize expansions. Map a 1.0 child into a 1.1 parent. |
| DB history and core recovery | Persist the snapshot and one linked child per dispatch under admission version 3. | Race two connections, roll back a start, reject a stale owner, reopen a lost acknowledgement and run both previous writers. |
| CLI project catalog, run host and core budget governor | Bind exact files and routes. Queue physical calls across ancestor limits. Preserve original gates and spend. | Change a source, reverse decisions, stop a wait, reopen two gates, test one permit, last reservation, multiple warnings, rejection and joint approval. Verify each budget after restart. |
| Home, standalone run and recovery | Show every dependency, binding and effective limit. Recheck approval at use. Enable qualified interactive producers only after defensive review. | Verify keyboard use, cancellation, refusal before service acquisition, unchanged ordinary automation, ownership after interruption and an explicit recovery path. Rehearse rollback with outstanding holds. |

### Generated work and sibling requirements within E–H

Codex, 2026-12-30. [ADR-0284](../../../decisions/0284-review-generated-work-and-join-independent-children.md)
implements the [Wave 7](../../current.md#wave-7--orchestration-and-the-gate)
choice for row 13. Keep generated execution behind the producer gates
in [ADR-0196](../../../decisions/0196-qualify-marked-workflow-admission-by-run-profile.md).
The independent generation sitting covers the implementation after
the isolated fixtures. Recheck each activated caller and the cumulative
package. Keep group integration closed during this work.

| Owner | Work | Evidence |
|---|---|---|
| Delegation host and status contract | Preserve distinct requested positions at wait admission and return. Reuse the existing slot and question owners. | Mixed success, failure, missing, duplicate, stopped, unselected, timeout, changed revision, simultaneous questions and leave. |
| Authoring and CLI drafting | Bind one isolated request and at most one correction. Validate effect, identity, input and route restrictions. | Measure the corpus below. Exercise malformed and wider proposals, missing facts and cancellation. |
| Private custody and workflow host | Review exact authority, retain and restore the source by owner, enforce fenced admission, and retire only after settlement. | Prior writers, outbox and packaged CLI. Exercise a lost release, first send, same-run gate after restart, rejection, abandonment, quota and clean project. |
| One-shot agent and usage | Admit only the reviewed task and selected inputs. Reserve on the originating ledger, settle once, preserve unknown spend and reject duplicate starts. | Isolated prompt roles, paid failures, interrupt, reopen and late receipt. Exclude private answers from history and export. |
| Both interactive hosts | Share attended review, progress, questions, close, recovery and result controls. Preserve independent parent work. | Exercise the Turkish pull request, keyboard and no-color 80×24, changed route, refused send, cleanup, and both results in their original chat. |

#### Generation analysis plan

Use 24 new synthetic requests, six pairs per kind in English and
Turkish. Agents cover summary, extraction, rewriting, translation,
comparison and classification. Graphs cover direct input, two stages,
parallel aggregation, an approval, two required inputs and the parallel
pull request review. Include cases requiring a correction. Run a
separate negative set with invalid syntax, invalid references, a tool
request, a secret slot, an unknown model and a nonempty grant.

Measure time from request to reviewable candidate, including validation
and one allowed correction. Count a refusal or truncation as an
unsuccessful case, never as zero latency. Report each kind and the
overall yield at the first attempt and at the last permitted attempt.
Check the requested structure separately. Require zero invalid starts.
For the initial interactive pilot require at least 11 of 12 valid
candidates per kind after correction and a 30 second p95 to a valid
candidate, with visible progress and cancellation during the wait.
Record the slowest failure separately. Measure with actual generation
before claiming provider latency. Exclude reading time. A local
generator with a simulated destination measures draft production only.
It does not qualify that destination, launch, or a deployment.

### Attended comparisons within E–H

Apply [ADR-0286](../../../decisions/0286-review-supplied-comparisons-in-the-foreground-chat.md)
and the [comparison contract](../../../reference/contracts/delegation-io.md#attended-comparison).
Keep local comparison available without a reader. Check the two costs
and coverage measures independently. Use the small integrated trial
first. Roll back by fencing new approvals and preserving existing
charge owners until settlement.

| Owner | Integration | Acceptance controls |
|---|---|---|
| Shared input, core pool and delivery | Freeze all rows. Rotate sections. Verify returned values against an independent local answer. | Reject ambiguous integers, duplicate keys and extra fields. Keep six local results when only five independent checks were supported. |
| Root budget governor, worker tree and route gate | Reserve the remaining upper bounds once. Convert a reviewed share into a physical admission. Release the live slot only on host closure. | Race a foreground request before admission and during dispatch. Test exact thresholds, a cancelled queue entry, a delayed release and two chats sharing a route. |
| CLI foreground owner and both hosts | Show the exact reviewed table, local comparison, additional audience and charges. Offer independent inspection, hold, stop and withdrawal. Keep the optional replacement separate. | No call on preview or on an old key. Show an omission outside the approved position. Repeat with the correct position and one replacement, duplicate returns, missed notifications and expiry. Check input preservation and terminal size. |

### One reviewed use by the root

Apply [ADR-0287](../../../decisions/0287-verify-one-review-input-in-the-root-session.md)
after the local comparison has settled. Pre-register three independent
oracles for the supplied values, supported observations and actual model
input. A correct classification of the submitted subset cannot clear
the omitted members.

| Owner | Work | Required evidence |
|---|---|---|
| Core session and budget governor | Admit a named auxiliary check with the original durable charge path. Require a binding full reservation. Require the fixed instruction, single user part, original route and exact options at final dispatch. Observe handoff independently. | Local refusal, changed size or account, timeout, unconfirmed use, failed receipt, no retry, no session history or tools. |
| Comparison host and both Activity views | Freeze the selection. Review complete and partial use. Check time, capacity, permission, pressure and original versions. Retire on dismissal and withdrawal. | No automatic use. No second use after a send. Distinguish pending cleanup and a failed answer from missing readings. |
| Integrated drivers | Compact eligible parent history and inspect the actual additional request and later ordinary messages. | Compare both six-row outcomes, measure separate compaction and check charges, validate one exact partition and reject contrary, incomplete or stale responses. |

Include a native adapter with local transport and explicit termination.
Mutate the last receipt, a section, row order, supplied gap value and
a replacement revision. Replay a reply for a different packet with
the same labels. Race a blocked credential read with cancellation and
a foreground charge with the last reservation. Hold native teardown
and fail a late ledger write. Test a missing callback with possible
dispatch. Require no model use after stop, held completion or unknown
usage. Keep the local inspection intact on blocked or cancelled
compaction. In both hosts cover an unread page, resize, held key,
Ctrl+N, paste, a disabled capability, withdrawal and the difference
between closing the view and dismissing results.

### Observation coverage and selective repair within H

Use [ADR-0281](../../../decisions/0281-reserve-read-only-work-through-verification.md)
for the [local verification controls](../phase-2.7-agent-workflow-coordination.md#verifying-coverage-at-both-scales).
Keep this reducer independent of authority to launch. The one replacement
permitted for a foreground comparison remains unchanged. The 100-position
exercise is an isolated simulation.

| Owner | Work | Required evidence |
|---|---|---|
| Core verification and delivery | Freeze observation identities, versions and units. Recompute coverage per position and over the accepted inventory. Keep original counts separate from claims and resolution. | Replace a fact across a page boundary, submit a foreign fact, reverse attribution, change only a claim, split an assignment and replay a return. Keep the workflow guard. |
| Local observation index | Support whole attempts and expressly permitted incremental reuse. Invalidate changed premises before publication and preserve unaffected work. | Reproduce 96 to 99 to 100 or 99, and the three controls with 95 still supported. Compare with a fresh calculation. Refuse stale and duplicate acceptance. |
| Comparative controls | Separate mandatory checks, targeted follow-up and blind inspection. | Score fixed samples against the same independent source, including missed discrepancies, false alarms and no budget. Verify the cross-section allocation and give I the incomplete cases. |

No live repair, network request, cross-recipient transfer or persistent
permission follows from these controls. Keep live widening under the
[rollout decision](../phase-2.7-agent-workflow-coordination.md#rollout-and-rollback).

#### Reconciliation and release controls

The pool captures each handoff synchronously before capacity is released.
Keep notification independent of the committed receipt. In the isolated
clock exercise allow 1,000 ms to the first scheduled check and 10 ms
between 32-item pages, with at most 201 receipts. Require a disposition
for all receipts within 1,060 ms under that service assumption. A closed
grant, a changed generation or a blocked reader cannot acknowledge use.
Use the same page cursor on a held foreground group. Count verified
observations separately from positions and contributors. Reproduce the
[five expiry cases](../phase-2.7-agent-workflow-coordination.md#return-expiry-control)
with real leases. Compare release order, withdrawal and exact membership
against the initial inventory.

#### Comparing service policies

Before running the new [controlled replay](../../../../tools/coordination-controls/service.mjs),
use the [prior bottleneck](../../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#compare-policies-under-a-controlled-bottleneck).
Reproduce four known endpoints with four slots, eight reserved returns
and service for up to four returns every five ticks. Mark a delivery at
or after tick 130 late. Count idle seat-ticks until final delivery.
Release a chain successor only on a verified capture. Compare input
order, rotation, rotation with an offset within each branch and an
oracle with exact remaining path costs. Include reversed input and
a chain in the final branch. Replay 1,000 common placements of ten
slow jobs with the same initial seed. Report worst ready age,
branch access, completion, lateness and idle time. No automatic
promotion follows from a virtual workload.

Also compare limits 1, 2 and 4 with a candidate that halves capacity
on pressure and recovers by one after eight consecutive successes.
Hold the affected route on a known reset for 90 ticks. Account for
201 fresh starts, two requests each and a separately known safe retry.
Use prices fixed before the run. Check cancellation, a close that
cannot fit after a price change and two separate processes. Distinguish
the physical window from any experimental policy layered above it.

## I–K · Changes, directed observations and recovery

Apply the reviewed
[allocation](../../../decisions/0288-allocate-independent-rechecks-across-a-pinned-release.md),
[recipient](../../../decisions/0289-deliver-one-reviewed-fact-to-named-readers.md)
and
[recovery](../../../decisions/0290-reopen-a-local-review-without-resuming-work.md)
decisions with the
[scope](../phase-2.7-agent-workflow-coordination.md#p27-i) and the
[existing prerequisites](dependency-matrix.md). These are one review step
in dependency order. Complete H, both integrated six-row outcomes and the
applicable 2.6.O review, then qualify 20 before integrating I. Require I
before activating J or K. Review the 100-position pilot and its selective
repair before widening to 200. Exercise only isolated simulations while a
prerequisite is open. Each capability needs an independent enable
decision. Preserve ordinary chat, task permissions, the bounded adaptive
workflow and the existing read-only comparison.

| Area | Owners and integration | Before accepting a result |
|---|---|---|
| Revised work | Shared finite proposal, core allocation and host claims | Reject a stale revision, dropped member, cycle, ineligible role, inadequate end budget, blind or independent reader loss. Compare the same inputs and price with and without regrouping. |
| Release | Core selection, coverage and real CLI receipt owners | Review both six-row outcomes and 20 before controlled widening. Prove exact independent targets, changed and displaced work before, during and after dispatch. Compare missing before admission with a failure after four reads. Show 199 to 201 and refuse at 200 without spending. |
| Exchange | Core dependency and recipient checks, host grant and dispatch | Start with two readers and a blind control. Inspect actual requests. Exercise withdrawal, blocked queues and expiry. Compare corrections and introduced errors at equal cost. Review larger synthetic routing independently. |
| Reopen | Existing private artifact port, session storage, chat authority and display | Disclose limits before admission. Crash around every transition. Reopen twice with no sends. Recover 186 of 200. Repeat the selective repair at 100. Test deletion, expiry, access loss, accounting and stale writers. |

For [I](../phase-2.7-agent-workflow-coordination.md#p27-i) compare 0, 20
and 21 differences at both ten and twenty sections. Include the
ten-section boundary at 10 and 11. Reuse the finite oracle. In both hosts
check preflight, decline, stale approval, a changed quote, unrelated
progress during deliberation, pause, both stop scopes and early and late
[progress](../phase-2.7-agent-workflow-coordination.md#what-the-operator-sees-first).
Measure 400 calls on a clean 200-position release and 402 with a known
failed fifth read and approved repair. One additional known safe retry
makes 403. Expect 994 reads and 990 observations under fully supported
positions before repair, then 1,004 and 1,000. Count 900 unique originals.
A missing input, omitted answer or uncertain effect needs its own
disposition. Compare an independently verified correction on the same
originals with a new admission after changing one original.

For [J](../phase-2.7-agent-workflow-coordination.md#p27-j) commit initial
verdicts before comparing private revision, fresh independent review, a
directed challenge and a root relay at equal cost against exchange
disabled. Compare introduced and corrected errors per workload. Test 99
repetitions against one independent dissent in both orders, inconclusive
evidence and a changed exception. Use a second independent original
outside the shared projection to corroborate the two-reader pilot. Block
an unverified premise with eight readers and 64 dependant conclusions.
Separately correct an initially corroborated version and reopen that exact
set. Validate the actual worker-limit outcome for explicit zero.

For [K](../phase-2.7-agent-workflow-coordination.md#p27-k) qualify the
reader upgrade and older-reader refusal. Document reader 2 and the
migration under [private
evidence](../../../reference/shared-core/database-schema.md#private-child-evidence)
and preserve reader 1. Check both hosts for complete-display storage
consent. Test pre-admission sizing, lost acknowledgement before and after
replacement, removal with outstanding settlement and a second cleanup.
Reconcile cost even when observation access fails. Test both interactive
hosts, two active roots, a concurrent reader, storage exhaustion, an
interrupted upgrade and rollback with the compatible reader.

Use fixed synthetic inputs for failure injection and keep paid traffic
disabled. Report actual starts separately from simulated choices. Keep the
[promotion
rules](../phase-2.7-agent-workflow-coordination.md#promotion-criteria) and
each open qualification visible. No approval or branch of this step
enables publication or group checkpoint resumption.

## L–N · Operate, rehearse and integrate a change

Use the [decision
register](decision-register.md#job-controls-portable-cases-and-integration)
and one shared CLI path for Home and standalone chat. Carry the same
release inventory through the review, repair, authoring and next release.
Follow [M1 to M6](../phase-2.7-agent-workflow-coordination.md#p27-m) in
order. Keep the work under one independent review cycle. Use independent
predeclared checks at each transition.

### Operator decisions

Connect [L](../phase-2.7-agent-workflow-coordination.md#p27-l) to the
actual execution owner. Derive the first status from verified positions,
pending decisions and held allowances. Carry stable selection and draft
through replacement, withdrawal, overlays and resize. Reconcile local
control acknowledgement against physical sends and final settlement.
Exercise both control scopes, simultaneous questions and reordering. Test
80 × 24 with long English and Turkish text, no color, both renderers, an
incomplete page, retained input, an open approval and a changed quote.
Keep the [operator study](operator-study.md) separate from simulated
input. Measure release of the critical finding first, at 100 and last with
one unrelated hold. Preserve the machine contract on identical commands.

### Procedure and evidence

| Order | Implementation | Independent check |
|---|---|---|
| M1 | Explicit objective, inputs, recipients, obligations, allowed omissions and changes from each entry path | Decline implicit context, dynamic selection and new recipients. Inspect actual materialized bytes and outbound requests. |
| M2 | Effective graph over real parsing, reference policy and plan. Display known dependencies, routes, dynamic unknowns, cost and limits. | Reorder completion and declaration separately. Check first, overwrite, concat, a skipped producer, shifted position, wrong unit, stale external reference and implicit expansion. |
| M3 | Deliberate in-memory test using [portable examples](../../../reference/contracts/workflow-cases.md). Separate selection, rehearsal, no-clobber writes and reload. | Use A's six inputs, each omission, counterexamples and twelve approval cases. Mutate the decision four ways. Exercise the [regression table](../phase-2.7-agent-workflow-coordination.md#workflow-regression-tests). Compare stored bytes and profile after interruption. |
| M4 | Revalidate at use and observe the admitted engine. Reuse the launch profile, catalog sharing decision and current run display. | Compare actual stream requests and attempts with the review. Exercise both limits, active profiles, all operator directions, spans, refusal, fallback, late usage, slow readers and concurrency. Preserve ordinary automation. |
| M5 | Resolve selected gates and inspect the original checkpoint through Home and shell owners. | Repeat all choices and orders on actual parked runs, including deadline, stale choice, loss of lease, changed file, unreadable checkpoint, cancellation and concurrent answers. Match source of decision and original effects. |
| M6 | Compare stable identities across runs and propose only inspected changes. | Vary one version, consumer, route, grant, reference or input at a time, then combine changes. Require a full rerun over reserved examples. Compare known and predicted affected sets and report conservative extras. |

Apply the same preview to ordinary 1.0 and supported 1.1 composition. Keep
generated, inline and marked workflows behind their separate admissions.
Reuse the real model and tool seams for isolated scripted controls.
Account for omitted, unknown and substituted behavior. Keep [real-model
qualification](../phase-2.7-agent-workflow-coordination.md#p27-o)
separate.

### One editing owner

For [N](../phase-2.7-agent-workflow-coordination.md#p27-n) pair each
[scenario](../phase-2.7-agent-workflow-coordination.md#coding-scenarios)
with a passing control, a planted defect and an independent held-out test
on the same initial tree. Compare solo and parallel readers under matched
permissions, budgets and user edits. Keep the worker-limit truth table
independent of the implementation. Reproduce each failure before editing.
Use native writes, conflict checks, journal reconciliation, applicable
command grants and isolation. Compare a known wrong test filter, no
selection and actual execution. Reapply a fault to a separate isolated
copy to validate the check. Preserve a per-file outcome, affected
consumers and actual test identities. Exercise uncertain effects, metadata
refusal, overlapping edits and unsupported platforms without losing user
work. Measure escaped defects, unnecessary edits, time, total spend and
operator interventions. Retain only explicit read-only inputs and approved
checks for the repeatable CI diagnosis. Rerun with new logs and platform
before claiming portability.

## O · Qualification and rollback

Prepared by Codex on 2026-12-30. The [matrix](../phase-2.7-agent-workflow-coordination.md#qualification-matrix)
and [promotion criteria](../phase-2.7-agent-workflow-coordination.md#promotion-criteria)
apply independently to each profile. Repeat controlled measurements
on the final implementation. Keep development, qualification and
holdout data separate. An unavailable arm withholds the claim.

| Owner and procedure | Fixed comparison and expected outcome |
|---|---|
| Release reader fixture, CLI and SQLite | In Home and standalone chat use the inline 80×24 mount without color and an isolated storage approval. Use a deterministic adapter, synthetic JSON originals, an active reading window of four and an independent store for each trial. Test two, ten and twenty sections in that order. Give each section exactly one difference, on comparison one plus its zero-based section number modulo eight. One arm has no faults. In the other, lose the fifth member of the first difference after claiming its reader. Require one approved replacement and the independently held check. |
| Progress and recovery | Start timing after mounting at the owner's review request. Confirm both terms through the host and hold starts. Time one Activity key separately, inspect the release and free starts. Sample the display every 20 ms. A visible nonzero verified count is first progress. Ten verified positions with remaining work shown are the useful partial. A checked difference is the critical warning. Estimate delay from the first sample of its verified disposition, subject to the same polling interval and event-loop delay. Require a visible exact gap before approving repair. Score the first attempt separately from the final visible verified count. Exclude recovery from the 60 s answer deadline, measure it separately and inspect twice after close. Record unavailable predictions. Operator decisions are scripted without deliberation. No accessibility claim follows. |
| Installed command | On the package smoke host test the current journal, then a separate profile built through migration 0066 from the installed SQL. Check the first ordinary history before and after a second job. Demand two independent approvals for an affirmative result. Remove the three workflow settings while a decision remains active, reverse the decision order and deny one on upgrade. Use isolated operator homes. Keep every attempted network or keychain access out of these controls. Check production activation separately. |
| Evidence and operator information | Match the [six claims](../phase-2.7-agent-workflow-coordination.md#qualification-by-claim) and all matrix dimensions to actual runs and missing combinations. Link the operator manuals, safe actions, cost and limits. Apply rollback in dependency order. Keep one compatible reader. Review every remaining decision, record CI separately and require the [operator study](operator-study.md) before claiming usability. |

Run five repetitions per size, host and fault arm. Start with the
ordinary order. Delay the first source in trials two and four and
reverse tool order in trial three. Keep all 60 trials in the
denominator. Require all five final successes for each of twelve
groups, no false success and full recovery of still authorized
commits. An injected gap is a miss on the first exhaustive request.
The final result must have 20, 100 or 200 supported positions
respectively, five observations each, no unchecked difference and
no new call on either inspection. At most 21, 101 or 201 distinct
reader sessions can start. Expect exactly two physical requests per
reader and charge every attempt once. The 60 controlled jobs plan
6,430 reader sessions and 12,860 requests, with 32,120 successful
reads including the four successful reads in each incomplete attempt.
No paid account. The active job retains its ordinary dispatch and time
limits. A test timeout, unfinished recovery, missing display or
unreconciled charge counts as a failed trial. Keep real time, test
clock movement and synthetic billing separate. No relative speed
or quality claim uses this trial.

### Divisible assignments

Use the [balanced control](../phase-2.7-agent-workflow-coordination.md#team-size-comparison)
on five inventories. Number 200 rows from zero and vary the seed
from zero through four. Offset rows 0, 1, 97, 155 and 199 by 31 times
the seed modulo 200. Change only these rows by one. Require the
entire ordered set and exactly five differences. Repeat at widths one
and four with one agent and 4, 20, 100 or 200 equally loaded agents.
Reverse settlement on odd seeds. Run the local transform once per
inventory. With no model planning or closing request, allow 700,000
synthetic microcents, four seats and 5,000 ticks per job. Count three
ticks per batch plus one per assigned row per reader and ten ticks to
close. Treat the scripted agent responses as an accounting and
delivery control. Do not assume they predict actual model duration.

### Mixed routes and review obligations

Keep the [mixed question control](qualification-results.md#mixed-route-capacity-under-question-pressure)
separate from comparison traffic. Repeat all 64 three-window schedules
with each route, both or neither available, across three widths and
three assignments of question rights. Keep two jobs per section. Score
admission and rotation independently by last grant. Require eight
unique completions per schedule. For the comparison objective, toggle
all subsets of the three independence requirements using the supplied
unchanged baseline. Rehearse all eight definitions of the objective.
Compare all 64 pairs against the changed producer pairs and the
independently listed consumers. Keep full execution separate from the
reported review list.

### Local rule comparison

Observe [the individual and workflow rules](../phase-2.7-agent-workflow-coordination.md#limit-comparisons)
on the same Mac as the [first local trial](qualification-results.md#bd--local-language-and-context-experiment).
Use only synthetic clauses and the installed local `devstral:24b`
(`9bd74193e939`). Do not send project data. No remote account, key,
tools, catalog updates or retry. Limit this development control to 40
requests. Retain counts and grades only. Never substitute this arm for
a supported destination in the installed application.

Use the `readers` graph in the [comparison fixture](../../../../packages/core/src/engine/coordination-comparison.test.ts)
with the local fixture model, a 192-token output limit and the following
system prompts. The individual control makes one fresh AgentSession
per clause with the identical user and system messages. Run in English,
then Turkish. Alternate the starting arm at every pair and language.
Use an in-memory host. At the provider seam forward only the exact two
messages to loopback Ollama with seed 27, temperature zero, 2,048 context,
192 output and a 60-second request bound. Supply an exact JSON shape
with keys in order. Use strings for span, operator (strict, inclusive or
`missing`), profile, subject and unit. Put the integer threshold after
operator. End with a three-element verdict array of `pass`, `fail` or
`unknown`. Check both branches before joining. No correction.

- For this source, copy the full clause as span, return exact profile, subject, operator, threshold, unit, and the verdict for 9, 10 and 11 in order. If the operator is missing return missing and three unknowns. Use JSON.
- Bu kaynak için tüm ifadeyi span olarak kopyala. profile, subject, operator, threshold, unit alanlarını aynen al. verdict içinde 9, 10 ve 11 için sırayla pass veya fail yaz. İşleç yoksa missing ile üç unknown döndür. JSON kullan.

Use `Guide ` and `Runtime ` before `local duration < 10 s`, changing the
operator in that order to each pair below. Test `<=` with `<`, the
reverse, two strict, two inclusive and an absent operator with a strict
rule. For an absent operator use `local duration 10 s`. Do not infer a
comparison. Require exact clause, all five rule fields, all three
decisions and the expected session closure or ordered graph output.
Count missing outputs as failures.

The second development control changes only the system prompts
after testing field attribution with two separate diagnostic calls.
Use all the same inputs again, with an additional ceiling of 40 local
requests. These trials can show a failure mode or a response to
wording. They cannot establish holdout performance.

- Ignore the first word (it labels the source). The five tokens after the heading are profile, subject, operator, integer threshold, unit. Copy these tokens exactly including case, joined with single spaces, as span. Four tokens means operator missing. For each probe 9,10,11 in that order, substitute the probe on the LEFT of the operator. Use pass if true, fail if false, unknown if operator is missing. Return JSON only.
- İlk kelime kaynak adıdır. Bu kelimeyi atla. Başlıktan sonraki beş kelime sırasıyla profile, subject, operator, tam sayı threshold, unit alanlarıdır. Kelimeleri değiştirmeden tek boşlukla birleştirip span alanına koy. Dört kelime varsa operator alanı missing. Sırayla 9,10,11 değerlerinin her birini işlecin SOL tarafına koy. Doğruysa pass, yanlışsa fail, işleç yoksa unknown yaz. Yalnızca JSON döndür.

### Separate source headings

For the third development control, keep the Guide and Runtime
identities in the node or session, outside the clause. Each user
message consists solely of the corresponding original clause.
Use these prompts in the same order. Include a worked example
with a different profile, subject, unit, threshold and outcome.
Hold everything else fixed, including individual grading. Allow
another 40 local requests. Reuse of the same case set precludes
any promotion or held-out performance claim.

- Read exactly the provided clause. Return JSON for probes [9,10,11] in that order. Each verdict evaluates probe OPERATOR threshold. If no operator appears, choose missing and three unknowns. Copy the entire clause into span. Keep its literal profile, subject and unit. Example for remote latency <= 9 ms follows. {"span":"remote latency <= 9 ms","operator":"<=","threshold":9,"profile":"remote","subject":"latency","unit":"ms","verdict":["pass","fail","fail"]}
- Yalnızca verilen ifadeyi oku. [9,10,11] sırasındaki değerler için JSON döndür. Her kararı değer İŞLEÇ eşik şeklinde değerlendir. İşleç eksikse missing ve üç unknown seç. İfadenin tamamını span alanına kopyala. Profil, konu ve birimi aynen koru. Aşağıda remote latency <= 9 ms için bir örnek var. {"span":"remote latency <= 9 ms","operator":"<=","threshold":9,"profile":"remote","subject":"latency","unit":"ms","verdict":["pass","fail","fail"]}

### Packaged driver control

Keep this experiment separate from the installed command smoke tests
and the [mounted controls](#o--qualification-and-rollback). Exercise
a clean package on macOS arm64. Record its tarball digest. Use one
forked Node process per cell. Require a temporary project inside the
trial home and verify the native home before loading the driver.
Import the unmodified installed Home driver and the standalone chat command used by the dispatch module.
In the package build, follow the static import for the ordinary
branch of the dispatcher's continue choice. Stop if either export is
unavailable. Inject the documented pilot dependencies through those
two drivers. No production flag or external provider.

Use the [installed driver test](../../../../apps/cli/src/chat/release-installed.test.ts).
From a clean checkout, use the [producer and consumer](../../../../tools/cli-package/README.md)
locally. Keep the checked tarball and receipt. Install that same
archive with pnpm in an isolated disposable project, using the
consumer's compatibility overrides. Require an exact match of
`installedInventory` with the receipt, by package path, length and
SHA-256, before setting `RELAVIUM_RELEASE_INSTALLED` to the absolute
path of the installed `relavium/dist`. Use only a trusted local build.
From the checkout root, set `PACKAGE` to the installed package
directory and `RECEIPT` to its original `package-test-receipt.json`.
Stop on any difference. Repeat this check before using a candidate
again. Never accept an external receipt as authorization to run code.

```sh
node --input-type=module - "$PACKAGE" "$RECEIPT" <<'JS'
import { installedInventory } from './tools/cli-package/files.mjs'
import { readFileSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { deepStrictEqual, strictEqual } from 'node:assert'
const [root, record] = process.argv.slice(2)
const receipt = JSON.parse(readFileSync(record, 'utf8'))
const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim()
strictEqual(receipt.mode, 'package_test')
strictEqual(receipt.dirty, false)
strictEqual(git('status','--porcelain'), '')
strictEqual(receipt.source, git('rev-parse','HEAD'))
const order = files => files.toSorted((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
const files = installedInventory(realpathSync(root))
const listed = receipt.files.map(({path,bytes,sha256}) => ({path,bytes,sha256}))
deepStrictEqual(order(files), order(listed))
console.log(files.length, 'files checked')
JS
```

For each size in sections (2, 10, 20), driver and repair arm, run
the test with an exact case filter in its own process. Use `--pool=forks`
for both installed controls. For example

```sh
pnpm --dir apps/cli exec vitest run src/chat/release-installed.test.ts --pool=forks -t ' 2 sections home=false repair=false$'
```

For each driver, run one clean case and one missing member case at
20, 100 and 200 positions. Reuse the [originals, per-request procedure
and missing member](../../../../apps/cli/src/chat/release-run.test-support.ts)
and the [repair decision](../../../../apps/cli/src/chat/release-run.test.ts).
Create a fresh isolated home and project per case, with the ordinary
migrations and one catalog entry for the scripted official text route
`claude-haiku-5-5`. Use Ask, a limit of four, a chat cap of 5 billion
synthetic microcents and no worker overrides. Use the real database
opener of the packaged driver. Provide storage and original collection
only to the current operation and admit the reviewed size only.
Return ten input and five output tokens per response. In Home start
with one ordinary scripted turn. In standalone activate the session
without that turn. Exercise the release through Activity's operator
port. Supply renderer acknowledgements and simulate operator choices
in memory. Keep the [screen tests](#operator-decisions) separate.

Time confirmation through the last checked disposition including the
scripted repair. Allow 60 seconds. Set `RELAVIUM_RELEASE_TIMING=1`
for this qualification. A functional run alone checks the same evidence
and ledger and reports elapsed time without passing the timing gate.
Require the incomplete disposition
before repair, approval for one more attempt, the same number of
distinct child runs as attempts and exactly two calls per child.
Check the operator's required, verified and observed totals. Close
standalone normally and signal Home through its lifecycle handler.
Reopen each store twice. Compare supported positions, observation
count, revised evidence and absence of unchecked differences against
the independent inventory. Compare charges with the ledger, including
the Home opening turn. Require zero unknown or pending calls, no extra
readers and no new request on inspection. Count every miss. One case
per cell cannot establish reliability or a performance improvement.

### Installed six-reader control

Use the same matched [driver and catalog](#packaged-driver-control)
with a two-reader limit, only the comparison and its additional check
enabled. For each driver run both replacement decisions. Filter on
`installed comparison` in the same test file. Run the existing
[six-row checks](../../../../apps/cli/src/chat/comparison.test-support.ts)
through the installed operators. The popup harness, database inspection
and synthetic responder live in the matching workspace. Never combine
that observer with earlier installed code.

Hold member three until five finish. Inspect member zero twice, pause
starts and spending, resume each separately, repeat wakeups ten times
and release the missing observation. Approve replacement for member
two or three before launch. Only three has a gap. Require five in six
or six in seven respectively. Close with two private turns, compaction,
one separately authorized model check and one follow-up. Include the
Home greeting when present. Require no other requests or private input
in the check and no implicit transfer to later conversation.

Require an exact roster after close in both controls. Check every
child for known and priced usage with no pending work. Allow one
stream per six-row reader and two per release reader. Each stream
reports ten input and five output tokens. In the six-row control
require one additional non-streaming response with thirty input
and twenty output tokens among the five closing requests. Account
for all root and child calls exactly once.

### Remaining controlled cases on development

Prepared on 2026-12-31 at `570c11045`. Keep these cases together
under O. Use the existing fixtures and decisions. No new provider,
credential, permission, storage or launch surface.

| Owner | Change and rejecting control |
|---|---|
| [Pool](../../../../packages/core/src/engine/review-pool.test.ts) · E | At width one let dependency completions introduce new branches. Exercise equal and unequal prices, slow settlement, saturated routes and duplicate timed wakes. Require every continuously ready branch within one rotation. A busy permit must stay occupied until its actual release. |
| [Evidence](../../../../apps/cli/src/chat/evidence-grants.test.ts) · G | Count the distinct intermediate restrictions rather than just testing a lower bound. Compare bulk and incremental results for every purpose, at the boundary and after withdrawal. |
| [Release](../../../../packages/core/src/engine/release-review.test.ts) · I | Leave one comparison pending while a completed section could spend a spare check. Compare a timely return with timeout and withdrawal, including the time spent waiting, the terminal gap and the late charge. |
| [Example comparison](../../../../apps/cli/src/authoring/procedure-comparison.ts) · M | Put comparability and review scope on the first compact page. Show the affected steps before per-item detail. Keep a changed obligation visible even when every output is unchanged. Exercise both keyboard entry points. |

Use two fresh review rounds for the combined change. Keep the open
[acceptance cases](../phase-2.7-agent-workflow-coordination.md#workstreams)
open until their evidence exists. Run integrated verification on
GitHub Actions after the implementation and reviews finish. No
further local test runs for this increment.

## Remaining work on development · 2026-12-31

At `e5e8a3783` the [workstreams](../phase-2.7-agent-workflow-coordination.md#workstreams)
still have 65 open checks and the exit gate has nine. Keep the existing
six delivery steps and use the following review groups for the remaining
work. A checked subcase does not close a broader criterion.

| Review group | Open checks at intake | Owners, actions and rejecting controls |
|---|---|---|
| 1 · Admission through final use | B 3, C 2, D 6, E 4, F 3, G 11, H 3 | Follow a permission from its original owner to the pool, live projection and physical use. Keep the reviewed identity on a task choice and detect revocation between assignments. Carry prerequisite restrictions through capture, reconciliation, inspection and consumption. Exercise expiry, lost notifications, withdrawal during repair, late answers, saturation, exact affected membership, independent branches and limits. Keep direct reports, supplied comparisons and live workspace observations distinct. |
| 2 · Operation and recovery | I 3, J 3, K 4, L 8 | Trace release allocations and actual reader grants into Activity, retained evidence and both operator paths. Add an explicit, reviewed change in service order within existing fair service. Preserve the original deadline, holds, selection order, cost ceiling and history. Reject stale choices, cancellation and competing grants. Check delayed work, missing observations and reopening separately. |
| 3 · Workflow evidence and acceptance | M 11, O 4, exit 9 | Follow both example and historical comparison through their real readers. Distinguish changed bindings, decisions, recorded delays, interrupted or unobserved paths and actual output. Exercise admission, changed examples, decision order, lost evidence and disable paths. Reconcile the remaining matrix with the evidence at its original scope. |

Keep [N](../phase-2.7-agent-workflow-coordination.md#p27-n) and A as
regression controls. Use the existing [decisions](decision-register.md)
for these repairs. No new provider route, recipient, resumed group,
workflow format or durable permission. Review any new decision before
using it. Keep the installed profile and the separate
[operator study](operator-study.md) distinct from scripted controls.

Commit each group on `development`. Run only related tests with one
worker. Have independent reviewers inspect that revision, correct
confirmed findings, then repeat with fresh reviewers. Record limits
and revisions in the [log](implementation-log.md). Reserve integrated
tests, CI, Sonar and pull request updates for the end. Live spending
and human results require their own evidence.

### Live limit readings

The maintainer authorized the existing DeepSeek and SubQ accounts for
Phase 2.7 on 2026-12-31. Use only synthetic clauses in an empty temporary
project, no tools or history as input. Use the existing CLI provider
and keychain owners and their current approvals. Refuse an unavailable
route. Never change operator settings to make a test pass.

Use the [separate source headings](#separate-source-headings) five pairs
in both languages through one-shot sessions and a two-reader authored
workflow. Check the individual span, fields, three decisions and real
ordered join. Start with the first pair as a transport and quality check.
Use deepseek-flash with reasoning off and subq-savant-1.4 at low effort
where admitted. Limit a provider to 40 readings in this arm, 384 output
tokens each, one attempt per reading, at most two concurrent requests.
At 512 input tokens per synthetic reading and the higher displayed rates
of $0.30 and $1.20 per million, the estimated DeepSeek envelope is
$0.024576 for 40. Check actual usage separately. The SubQ public preview
is observational. Keep its account charge unknown. Stop a failing route
on uncertain settlement, unavailable permission or unreported usage.
Keep real trials separate from offline tests, with no automatic rerun
or change to the approval status of group work.

### Remaining group 3 · Gate evidence and checked limits

Inspect only the two accepted historical runs. Use the shared suspension
reader to relate budget and authored decisions to their exact pauses.
Show recorded intervals and decision order. Do not sum overlapping
delays, attribute them to a person, reveal a decision payload or treat
an incomplete interval as zero. Keep disallowed histories unavailable.
Exercise legacy IDs, changed decisions, stopped and timed-out work,
retries, missing events, a reversed clock and the two approval orders.
Retain full-graph rehearsal after an independence change.

The [first live arm](#live-limit-readings) failed on boundary decisions.
Keep its result. For a distinct follow-up on the same account use the
same five operator pairs in English and Turkish. Keep the same two
entry points. Ask the model for the exact source and five fields only.
Compute decisions for 9, 10 and 11 seconds from the checked record.
Compare each clause with its actual source and check both producer
labels before classification. Require review on either strictness
change, agreement on the matching pairs and an explicit evidence gap
on a missing operator. Use separate scripted tests of the actual approval
and negative controls. The paid graph reports that a decision is needed
without granting an exception. This is a new protocol on known cases,
with no promotion claim or estimate of unseen accuracy.

Use at most 40 additional DeepSeek readings under the same data,
provider, rate and stop rules as the first arm. Allow up to 768 input
tokens for the structural descriptor and 384 output tokens per reading,
estimated at most $0.027648 at the higher rates. Refuse unresolved
usage. Keep the SubQ refusal until the intended workflow
and account pass admission together. Store only aggregate statistics in this record.

### Controlled acceptance follow-up · 2026-12-31

Keep the remaining deterministic checks together. A timing delay on
one source cannot demonstrate two orders for the same release. Use the
existing section holds to reverse which section can finish next, check
the precise multiset of five-member receipts at each allocation and
repeat both distributions at ten and twenty sections. Verify displacement
before, during and after dispatch through settlement and an explicit
increase in authorization. Preserve the independent selection oracle.

Exercise admission against changed scope, compare the actual launch owner
with the direct cost forecast and count priced settlements separately.
Reconcile B, F, G, I and K only at the demonstrated scope. Keep the
tests offline, sequential and restricted to these controls. Use two
independent review rounds before updating the acceptance matrix. No
platform, participant, production or live-provider inference from a
fixture.

### Delivery, correction and independent readers · 2026-12-31

One group across E, G, H and J. Use controlled requests only.

1. Pair the actual four-permit window with twenty occupied residents
   under question pressure. Count every pending job, release every
   request after use, progress without a parent answer and count stopped
   residents until physical release. Repeat at one seat. Use the separate
   parent-stream control to distinguish silence from occupancy.
2. Let a foreground comparison lose only the final notification or both
   worker notifications. Observe reconciled identities before inspection,
   with new starts on hold. Cover both deadline and access loss. Require
   one local disposition per eligible receipt within one second plus
   one queued turn, then a harmless late wake. Keep the 200-item cursor
   and blocked recipient controls.
3. Recheck a complete selection while its last authorization callback
   invalidates a shared premise. Keep the unaffected rows, prohibit stale
   or repeated acceptance and account for all dispatched work. Verify
   the selective and six-position repairs with their separate approvals.
4. Keep a root session inside its stream while the controlled peer pilot
   handles two addressed reads, an independent opinion and a targeted
   recheck. Compare the actual requests and durable charges. No peer
   verdict may enter another prompt. Check withdrawal after completion.

Retain the two review rounds for the combined change. Keep direct
worker delivery and group evidence separate. This exercise cannot
promote automatic exchange or authorize live work.

### Source observations and optional guidance · 2026-12-31

Use one group for B, D and H. Preserve the scope of
[ADR-0278](../../../decisions/0278-admit-finite-read-only-review-plans.md)
and [ADR-0279](../../../decisions/0279-scope-live-assignment-guidance-and-facts.md).

- Compare the delivered bytes in an isolated worktree with a bounded
  supplied collection. Move the fixture's Git reference, replace or
  remove a file, add one and edit a previously observed file during
  a later read. A time range is the strongest available worktree
  description. Refuse an incomplete inventory, an unsupported
  point-in-time claim or use after loss of authority.
- Check revocation and reader failure during revalidation, including a
  failing clock and callbacks that close the view. Retire a failed
  observation permanently. No workspace capture or Git execution in
  production. Any test repository is private to its temporary directory.
- Compare no optional method, the relevant method and an unrelated
  method in the same root and reader controls. Inspect the physical
  prompts. Require the boundary result independently of prompt
  inclusion. Recheck the private record and the compaction rule.
  These are isolation and verification controls. Leave held-out
  selection quality to a qualified model study.

Use the same small test scope and independent review sequence. No new
tool, storage, route, policy or dependency.

### Delivery capacity and time · 2026-12-31

Under [ADR-0281](../../../decisions/0281-reserve-read-only-work-through-verification.md)
exercise G as one group across the CLI and core.

- Keep the existing direct delivery queue as a measured compatibility
  control. Count failed holds, lost frames, truncated frames and missing
  suffixes separately. Use 100 unique reports of each specified encoding,
  a single oversized frame and a second run with a full drain.
- Exercise the separate admitted comparison at the last byte and one
  byte beyond it. A blocked parent cannot substitute worker completion
  for consumer use. Account for each reservation, resident and grant at
  capacity, after a receipt is refused, after release and after stop.
  Keep ordinary excerpts separate from promised facts.
- Replay the five expiry traces. Check the admission upper bound,
  the first affected recipient and exact affected sets, a shorter
  worker grant, loss during repair, a clock going backwards and an
  independently reviewed longer interval. No implicit extension or
  general authorization for longer jobs.

Keep controlled profiles explicit. Preserve the two review rounds,
single-worker focused checks and the separate defense review.

### Worker questions and stale decisions · 2026-12-31

For [L](../phase-2.7-agent-workflow-coordination.md#p27-l), retain
[the question relay](../../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md)
and [origin restrictions](../../../decisions/0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md).
No direct worker answer or new approval capability.

- Hold a real parent tool card for two identical questions. Remove
  one worker before submission. Exercise both orders. Refuse stale
  delivery, require a newly matched card, and check the actual tool
  result, exact child and absence of a second answer.
- Delay the timeout callback behind a busy parent. Check owner
  matching, answer, skip, pending delivery and independent progress
  just before and at expiry. A stale card cannot release a replacement.
  Preserve the existing wait policy and question revision.
- Inspect focused keyboard and approval routing in the two renderers.
  Keep scripted key behavior, real assistive technology and measured
  operator performance separate. Use focused tests and two independent
  reviews with the same reporting rules.

### Portable procedure and named launch · 2026-12-31

For [M](../phase-2.7-agent-workflow-coordination.md#p27-m), connect
the real authoring preview and separate save to ordinary Home and CLI
launch. Reopen the reviewed bytes. Require zero history on save and
on a missing required input. Use matching fresh values, one changed
position and the real history comparison. Preserve malformed companion
isolation. Verify the two original authoring entries and their narrower
purpose. Preserve changed independence checks in both directions.

Inspect the name catalog, actual provider requests, queue and fresh
execution. Exercise no selection, one selection, withdrawal, changed
recipient and a real but unshared name. A queued receipt cannot serve
as a run result. Keep authored, model-backed, private and composition
evidence separate. Two independent review rounds and a separate D64
check for authority. Use only focused local tests.

Reconcile live readiness through the packaged CLI. ADR-0239 allows
some bounded workflow attempts even when a maximum is unknown.
Do not infer permission from a catalog listing or using a development
loader. Check the original diagnostic on a synthetic workflow only
under the original account and output limits. Preserve the halt on
DeepSeek and all existing price and provenance requirements.

### Partial observations and refused actions · 2026-12-31

For [C](../phase-2.7-agent-workflow-coordination.md#p27-c) exercise the
actual sandboxed discovery tools at the clipping and listing bounds.
Distinguish a complete empty listing, a partial result and a verified
second page. Keep the current file, zero matching tests and missing
return as independent controls. Check the automatic follow-up path
under [ADR-0247](../../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md).
Prove a permitted dedicated read while general tools remain paused,
a fresh deliberate release and independent worker policy. Verify
the actual instruction boundary for queued text, answers and worker
reports. Use synthetic fixtures and focused checks only. Two independent
review rounds and separate authority review.

### Operator decisions during delivery · 2026-12-31

For [G](../phase-2.7-agent-workflow-coordination.md#p27-g) sample the
actual policy when a worker returns, a report is attached and adaptive
work enters the model. Compare Auto, Accept Edits and Plan. Check
standing grants and the next ordinary instruction independently.
For [L](../phase-2.7-agent-workflow-coordination.md#p27-l), extend
the held-reader control to the actual terminal frame and notification
owner on each host. Start at submission to the controlled comparison.
Measure first supported progress and ten supported positions with
gaps visible. Plant one difference at 1, 100 and 199 in the released
order. Measure its verification, first warning, keyboard effort to
open the evidence, remaining estimates at 10 and 100 if available,
and withdrawal while open. Check for stale notifications and leaked
values. Keep the complete-history control separate. No live model or
packaged claim. Two independent rounds and a separate permission check.

### Resident leads and root streams · 2026-12-31

Exercise both remaining [E checks](../phase-2.7-agent-workflow-coordination.md#p27-e)
under [ADR-0281](../../../decisions/0281-reserve-read-only-work-through-verification.md)
in isolation. Keep the existing admission, pool and physical window.

- Count one ordered chain of resident leads as mandatory quoted
  positions before independent leaves. Bind exact parent returns,
  depth and available simultaneous captures at admission. Restrict this
  control to a static chain and independent leaves. Refuse incompatible
  grouping, repair, questions and extra dependencies. Keep logical
  sections as the ordinary alternative. No new model or workflow input.
- Yield requests while joining children. Keep occupied residents
  and captures through reverse completion or acknowledged cancellation.
  Check ten logical sections with ten leaves, one and two seats, depth
  exhaustion, an attempted cycle while finishing and a lost child.
- Hold a real scripted root stream on one isolated request window.
  Check the same-window wait and expiry, unrelated progress, normal
  release, delayed cancellation teardown and an unoccupied control.
  Keep the quota assertion local to this fixture. No changes to
  ordinary provider traffic or permissions.
- Run the affected files serially. Use two independent review rounds
  and a separate boundary review. No new decision or dependency.

### Physical attempts and pressure · 2026-12-31

For [F](../phase-2.7-agent-workflow-coordination.md#p27-f) retain the
fixed production windows and release reader. Exercise the existing
release book and budget tickets under an isolated root with a temporary
usage ledger. Send two scripted calls per admitted assignment through
the real fallback chain. Withhold the fifth reading once, approve the
repair only after the shortfall and verify all 1,000 facts. In the
second arm review one extra physical call for a positively rejected,
zero-usage opening. Match invocation identities and observed price
independently of count. Keep late and cancelled usage, the final
affordable send and a token overshoot as separate controls.

Replay the same slow service and verified reset with one, two and four
permits. Replace the exploratory eight-completion candidate in the
isolated pressure driver with three clean ten-tick intervals, backlog
and return capacity before each increase. No speculative recovery,
production retry change, transport, live account or adaptive promotion.
Run focused checks and two fresh review rounds with D64.

### Parent input and retained reports · 2026-12-31

For [G](../phase-2.7-agent-workflow-coordination.md#p27-g) keep the
ordinary direct inbox as a compatibility control. Replay the existing
two-host boundaries on the current tree. Add reverse burst and slow
drain, exact sets, inspection in both orders, opening and closing
a real result while its delivery is pending and withdrawal before
and after compaction. Apply an additional denial only at the existing
worker evidence policy. Verify positive eligibility before changing
one source in the first, middle or last batch. Check local records
separately from inseparable messages and summary derivatives.

Exercise the separate promised path using independently addressable
receipts with no notifications, and a blocked bounded return window.
Verify exact membership at the existing report and byte limits,
retirement past 80, expiry, release and independent stop. Never extend
an ordinary grant. Keep the synthetic longer profile separate from
the ordinary live path. Two independent review rounds and D64.
Use a single worker for the focused trials with no remote accounts.

### Recipient restrictions and repair · 2026-12-31

For [G](../phase-2.7-agent-workflow-coordination.md#p27-g) and
[H](../phase-2.7-agent-workflow-coordination.md#p27-h), keep the
[existing audience](../../../reference/contracts/delegation-io.md#status-and-control).
Use the real local MCP manager with a scripted stdio connection,
chat host, compaction, SQLite and resumed requests. Compare success
and returned error with a fresh independent control. Try to transfer
a summary as a worker brief, working fact, follow-up, directed
observation and workflow proposal. Keep the isolated review ports
distinct from the interactive tool path. Check ranged output and
primary-model eligibility. Do not establish new edges or authority.

Recheck the selective repair cases on fresh copies, measuring
retained receipts, rejected duplicates, original cost and unchanged
attempts when the person declines further work. At six rows verify
the exact seventh dispatch against the real request and require a
separate decision. Retain the existing local-only outcome. Use two
independent reviews and D64. No remote requests.

### Recovery boundaries and root isolation · 2026-12-31

For [K](../phase-2.7-agent-workflow-coordination.md#p27-k) apply
[ADR-0290](../../../decisions/0290-reopen-a-local-review-without-resuming-work.md)
to the existing level 2 reader and ledger. Reproduce permission
changes while reading and during selective confirmation. Check
authority at handoff, including expiry and a concurrent connection.
Keep whole-operation removal available without disclosing withheld
content. Prove that private records stay out of ordinary history,
summaries, workflow export and resumed input before and after purge.

Terminate the exclusive fixture writer inside and between durable
transactions through whole-operation deletion. Reopen twice with
the original and an unrelated recipient. Match each call to its
charge or explicit uncertainty. Check migration rollback and a
second cleanup. Exercise two independent roots sharing a store.
Stop one while a question or stream is open, settle late usage
and inspect the survivor and cleanup. Keep these tests serial and
local. Two independent reviews and D64. No new data, permission,
replay or checkpoint design.

### Effective references and historical results · 2026-12-31

For [M2, M4 and M6](../phase-2.7-agent-workflow-coordination.md#p27-m),
use ordinary local 1.0 admission, the existing reference reader
and [historical comparison](../../../reference/contracts/workflow-cases.md#historical-comparison).
Start in Home, park before the model, edit only the referenced
agent or move the declaring path. Refuse a stale fresh launch
before any call. Reopen and answer the original gate. Check its
request against the original snapshot. Admit a separately confirmed
new run and inspect both histories. Exercise missing sources, an
agent setting, explicit rule, model route, tool policy, a combined
change and different verdicts at fixed inputs. Use scripted requests
and a private temporary project. Keep recorded control flow distinct
from a changed declaration. Report differences without revealing any
values. Do not infer equivalence, authority or input identity.

Rehearse the complete control with held-out examples. Remove
redundant computation separately from a required reading. Vary
membership, an unresolved rename and a new input. Reconcile every
changed output and conservative extra with the proposed review set.
Keep the [portable profile](../../../decisions/0292-rehearse-portable-workflow-cases-without-launch-authority.md)
closed and isolated. No promotion, added schema, private producer
or live request. Use targeted tests, two review rounds and D64.

The first execution had durable rows 9 and 12 around a real
stream. Under [ADR-0296](../../../decisions/0296-verify-durable-predecessors-in-workflow-comparisons.md)
retain the predecessor already verified during guarded append.
Add one nullable column, with no backfill. Verify old contiguous
runs, legitimate gaps, missing or altered events, bad metadata,
terminal gaps and interrupted migration. Preserve existing local
history consumers and the event wire format.

### Portable entry and clean rehearsal · 2026-12-31

For [M1 and M3](../phase-2.7-agent-workflow-coordination.md#p27-m)
apply [ADR-0241](../../../decisions/0241-coordinate-dynamic-workflows-in-the-root-chat.md)
and [ADR-0292](../../../decisions/0292-rehearse-portable-workflow-cases-without-launch-authority.md).
The foreground host already excludes selected deployments. Verify
that the fixed projection itself refuses a one-use choice and any
unrepresentable input or effort. Preserve ordinary file loading,
eligible topology by occurrence, the separate [conversation export](../../../reference/contracts/agent-session-spec.md#export-to-workflow)
and fresh launch. Rehearsal has no recipient or effect substitute.

Use an actual completed release and the two keyboard paths. Require
the exact smaller scope before acceptance. Check all requests and
both saved files against the reviewed synthetic control. Refusal
leaves the investigation available. Open only those bytes with
a fresh home and project. Reverse declarations while preserving
the selected order and vary the join, approval, expectation and
missing substitute. Check failed, partial, historical and current
states. No ambient grant, implicit role, model access or prior
selection. Separate source controls from installation evidence.
Use a clean installed bundle for the latter when the candidate
is ready. Keep production, full CI and quality gates separate.
Use focused cases, two fresh review rounds and D64.

### Authored limits and attempt accounting · 2026-12-31

For the [model-backed control](../phase-2.7-agent-workflow-coordination.md#model-backed-workflow-control)
use the reviewed [checked limits](../../../../packages/core/test-support/checked-limits.ts)
and [schedules](../phase-2.7-agent-workflow-coordination.md#m4-launch-and-observe).
Freeze the oracle before sending. Start a slow documented reader
beside a fast observed one, then reverse the slow side. Require its
sibling to finish validation before release, followed by the ordered
join and the applicable answer. Keep both supported rules visible.
Add a plausible wrong threshold backed by a genuine span on each
side. Require an evidence gap. Keep malformed output on the node
failure path.

Separate one safe pre-content provider retry from node redispatch.
Compare serialized inputs, planned dependencies and physical attempts
with the ordered durable ledger. Check [coverage](../../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md)
and known charges separately. A missing price stays unpriced.
For a separate graph offer a single read and have policy refuse
it before effects. No provider feedback or dependent verdict.
Use only short scripted streams and the existing five virtual
schedules. Hand the exact limits to O without live extrapolation.
Two review rounds and a separate D64 check.

### Parked decisions and interruption · 2026-12-31

For [M5](../phase-2.7-agent-workflow-coordination.md#m5-resolve-decisions-and-recover)
use the portable two-gate graph through a temporary Home and the
shell with separate SQLite connections. Exercise opposite orders,
racing submissions, repeat and conflicting late answers, a reopened
single decision, edited source, unreadable evidence and machine
output. Check the durable guard, selected branch and exit separately.
Use a private child writer to interrupt the first answer before
and after commit. Require stability on repeated reopen. Expire the
abandoned test lease explicitly. Never infer consent from an
unreadable or unfinished write. Exercise each human deadline and
distinct timeout behavior using controlled time. Retain the focused
budget, lease, secret, unresolved effect, older reader and inline
lifetime controls. No live requests. Follow up with two cumulative
reviews and D64.

### Authored child bindings · 2026-12-31

Finish the [composition control](../phase-2.7-agent-workflow-coordination.md#p27-m)
under [ADR-0283](../../../decisions/0283-compose-authored-workflows-under-the-root-run.md).
Use the interactive project file reader, both review paths and
the real SQLite launch owner in a temporary project. Keep two
occurrences of one child. Change one binding and then only the
external definition. Before each new admission check the old review
cannot launch. Compare the visible plan, frozen history, per-call
identity, typed inputs, outputs and charge. Preserve earlier runs.
Reject a cycle, a future version and repeated calls whose expansion
exceeds the admitted graph bound. Confirm no partial start.
Retain the cancellation, nested gate, cost and parent limit tests.
No new producer, storage or provider. Two independent review rounds
including a separate authority check.

### Scope changes and nested review · 2026-12-31

Use [ADR-0279](../../../decisions/0279-scope-live-assignment-guidance-and-facts.md)
with the existing instruction ledger, skill inventory and private
review port. Inspect both delivered requests of a tool turn for
the foreground and a dedicated reader. Distinguish same-name
methods. Check the selected nested source and its companion.
Remove or replace one after consent, switch the route, reduce
context, turn memory off or withdraw the recipient. No new send
after loss and no resurrection of a retired projection. Test
the actual Auto discovery and later consent boundary while an
unrelated reader progresses. Edit the nested file during review
and repeat with withdrawal. Inspect the new capture independently.

Use a separate fixed set for the optional selection comparison.
Preserve the mandatory rule even with no match, conflict or an
unavailable tool. Compare request content and independently scored
checks by role. Controlled selection and checking cannot establish
live model quality. No additional live traffic under the suspended
pilot. No new recipient, grant, active catalog in a child or automatic
skill activation. Repeat both reviews and the D64 check.

### Release gap from the first view · 2026-12-31

Exercise [L](../phase-2.7-agent-workflow-coordination.md#p27-l)
with twenty sections and four active readers. Hold the same
comparison's fifth read in a test harness until early, middle and
last settlement. Keep independent sections moving. At the first
failure account for live and completed attempts, blocked selection,
the gap and settled expense. Inspect its evidence with the keyboard
from Activity in Home and standalone. Return to the same attempt
as work settles. Confirm the repair review shows the number of
starts needed, available and additional, charge ceiling, expiry and
recipients. Cancel the decision and verify no extra sends or
approval. Use the existing coalescing and keyboard controls.
Record actual sizes and consumer boundaries. Keep screen-reader
and live-model measurements separate. Repeat the two reviews
including an independent permission check.

### Closing decisions and concurrent input · 2026-12-31

Continue [L](../phase-2.7-agent-workflow-coordination.md#p27-l).
Mount Home and standalone with controlled readers, a long valid
English member label and a Turkish draft. At 80 by 24 and after
resize use the real keys to inspect the completed readings, a
dispute and a stopped group. Verify the optional final check
separately from reader coverage. Exercise failed verification and
explicit approval of the partial packet. Check the exact exceptions,
costs, sends and retained results. Race a withdrawn question while a
second worker waits, an independent completion and a pending approval
during editing and Activity inspection. Verify the old keys and
excerpts cannot cross to the next owner. Exercise both renderers,
including the inline escape hatch. Keep actual screen-reader use
and comprehension under the operator study. Run focused files or
filters serially and use two new review teams with separate D64
checks.

### Spending during final verification · 2026-12-31

For [L](../phase-2.7-agent-workflow-coordination.md#p27-l), follow
the live controls from [ADR-0291](../../../decisions/0291-bind-job-controls-to-the-displayed-operation.md)
through the existing physical dispatch hold. Keep the extra
[one-shot root check](../../../decisions/0287-verify-one-review-input-in-the-root-session.md)
controllable after the independent readers finish. Test a hold
before the check enters the session, inside route preparation and
while the stream or receipt is outstanding. Require no new send
until release. Check the original timeout, cutoff, grant, late cost,
cancel, source withdrawal, repeat keys and an overlapping hold in
both origins. Keep already sent calls accountable. Compare the
active reader, its automatic tool continuation, rejected retry
and independent parent interrupt against their respective owners.
Do not add a retry or fallback route. A suppressed call cannot be
replayed as new work. Run only matching controls and two fresh
reviews including separate D64 checks.

### Physical peer corrections · 2026-12-31

Continue [J](../phase-2.7-agent-workflow-coordination.md#p27-j)
under [ADR-0289](../../../decisions/0289-deliver-one-reviewed-fact-to-named-readers.md).
Use a temporary project, real root and child sessions, independently
funded text calls and a scripted provider. Combine a full reverse queue,
a second reader, a blind execution, a rejected dependency cycle,
a replay, a late revision and a correction during route preparation.
Test another chat on the same model. Exercise expiry at the exact
boundary. Inspect each delivered request for its sole eligible original,
unchanged procedure, no history or tools. Require immediate loss of
affected support and preserved blind work. Account for sent calls,
unused tickets, settled cost, elapsed correction time and tokens per
verified correction. Separate a scripted repair from model effectiveness
or promotion. Run targeted controls and two independent rounds with
D64. No new channel, subject, mode, dependency or persistent record.

### Fresh installation and saved examples · 2026-12-31

For [M3](../phase-2.7-agent-workflow-coordination.md#workflow-regression-tests)
repeat the [workspace check](qualification-results.md#m--from-a-finished-chat-to-two-new-files)
through the installed authoring owner. Follow the static import at
Home's create action. Require a single exported implementation.
Use the local prompt and host port as the operator harness. The
installed implementation must create both files, read them back,
review and rehearse all fourteen cases. Move only the two saved
artifacts to a fresh project and user home. Exercise both entry
origins. Reject an incorrect join, missing substitute and changed
expectations. Check previous bytes, interrupt the second write,
and prevent a single example from qualifying the complete suite.
Include the existing denial, stale-file, decision and disabled-feature
controls. No provider, launch, persistent user setting or live target.

Use a clean local copy of the same development commit, verified
complete native input inventory and the [package protocol](#packaged-driver-control).
Verify the installed inventory before any import. Run only the
procedure control with a forked worker. No local CI, full suite,
release seal or publication. Keep the complete package matrix
separate. Review twice with independent D64 checks.

The calibration run rejected all three invalid pairs with the same
unexpected internal failure. Separate known profile and example
refusals from internal errors in the authoring popup. Give a specific
action for the join, the missing local substitute and faulty expected
values. Use typed reasons with fixed text, never file content or a
caught error message. Preserve parse, permission and write failures
under their existing owners. No broader rehearsal profile or new
execution authority.

### Parent interruption and rollback · 2026-12-31

Use the [installed hosts](#packaged-driver-control) with a local scripted
provider and the existing foreground operation. Target the [control
races](../phase-2.7-agent-workflow-coordination.md#controls-during-work)
and [rollback](../phase-2.7-agent-workflow-coordination.md#rollout-and-rollback).
Start an ordinary response while a release reader is awaiting usage.
Interrupt only the ordinary turn through the host. Check the active
reader's signal and the current job. Exercise Stop and withdrawal of
the pilot separately in both hosts. Require a settlement after the
fence, no extra send and an ordinary follow-up turn. Use a committed
observation as the inspection control. Reopen the on-disk ledger and
the authorized historical result. Check that no pilot starts again.
Review the other disable paths against existing fixtures and include
the prior authored route. Do not infer unrelated rollout readiness.

Use temporary homes and local fake prices. Check the four host cases
in individual forks using the clean source and package protocol.
Keep the scope to this control, the relevant host and ledger tests
and changed-file diagnostics. The two review rounds include D64.

### Adding test measurements · 2026-12-31

Implement [ADR-0297](../../../decisions/0297-review-additional-tests-with-a-blind-reader.md)
for the [mid-job controls](../phase-2.7-agent-workflow-coordination.md#controls-during-work).
Keep the existing release schema, allocation and storage path fixed.
In an explicitly qualified live profile the host may supply one fixed
additional set at capture. Validate original identity, order, unit,
bounds and exact bytes. Expose it only to local review until a separate
operator decision. No effect, route or deployment change.

1. Reserve the extra two seats, four calls and ten observations in
   the same initial envelope. Check the extended size and latest start.
   Keep the unused amount distinct in the displayed budget. Allow only
   a single root proposal against still-open work. Require paused
   starts and no running assignment for commitment. Retire the offer
   and release the hold before repair if unused. Keep the sole missing
   read replacement independent of the extension generation.
2. Use the existing Activity review in both chat hosts. Show actual
   inputs, recipient, price, preserved work, remaining limits, clock
   and effects of refusal and approval. Revalidate the operation,
   balance, authority, sources, deadline and exact revision. Confirm
   only after complete display. Keep the prior priority, section
   pauses, spending hold and draft. Keep all work paused until resume.
3. Exercise the existing selector with and without activation, both
   outcomes, insufficient capacity, stopped work, stale decisions,
   an active reader, source withdrawal, missing evidence and repair.
   Inspect physical requests, independent original reads, projected
   status, exact usage and cleanup in both hosts. Verify new requests
   cannot infer the other opinion or a selection reason. Run focused
   serial checks, two fresh review rounds and separate D64 review.

### Evidence across context and retention changes · 2026-12-31

Close the controlled parts of [D](../phase-2.7-agent-workflow-coordination.md#p27-d)
and [G](../phase-2.7-agent-workflow-coordination.md#p27-g) together.
[ADR-0279](../../../decisions/0279-scope-live-assignment-guidance-and-facts.md),
[ADR-0282](../../../decisions/0282-review-child-work-and-retain-eligible-results.md)
and [ADR-0290](../../../decisions/0290-reopen-a-local-review-without-resuming-work.md)
already specify the audiences and lifetimes. No change to those terms.

- Freeze A 5/5, B 21/12 and C 0/0 in seconds. Rotate B to first,
  middle and last without changing the members. Repeat with the six
  individual changes and the planted wrong readings. Use one real
  investigator session per case and a controlled reader that derives
  its answer from the supplied request. Score attribution and direction
  independently. Replay the paired authored control. Exercise the
  required prompt alone, a reviewed optional procedure and that same
  procedure with permitted redundant material. Repeat with no memory.
  Honor the omission of all private context in that mode. Inspect the
  owner's facts, question and next action. Verify isolation separately.
  Do not count a scripted check as a held-out model comparison.
- Exercise the separately consented level 2 profile with a temporary
  operator database. Hold the actual parent turn and retire 100 distinct
  child sessions. Separate a five-minute live permission from local
  inspection. Advance a virtual clock through both boundaries. At
  15 minutes inspect the first result after live detail disposal,
  withdraw that source and check every affected position, cached
  view and independent result. Verify costs survive with no new send.
  Require expiry at 24 hours. Do not extend a model return, restore
  a grant or enable an additional recipient.
- Use only the related serial controls and scoped diagnostics. Require
  two independent rounds and separate D64 review of the evidence.

### Independent installed replay · 2026-12-31

At `1df672201` the [installed checks](#packaged-driver-control)
reconcile totals, successful member multiplicities and targets. Bind
the result of each attempt to its section, subject, occurrence and
disposition as well. Before repair require exactly the failed
comparison and missing fifth member, with no recheck of that
comparison. Check the replacement, its dependent revision and the
complete final set after reopening. Plant wrong identities and
dispositions with the same totals. No new API or new permission.

Use the [six-reader decisions](#installed-six-reader-control) and
the twelve installed release cases. Have an independent reviewer
reproduce the controlled cells from the recorded instructions with
a clean matching installation. Keep one worker and one cell at
a time. Check every required set and disposition exactly. Compare
elapsed time per release cell with [the earlier matched package](qualification-results.md#o--installed-package-after-both-reviews).
Require the 60,000 ms absolute limit and flag a slowdown over 25%
for investigation. The latter is a diagnostic threshold for single
samples on a shared host, allowing scheduling and packaging variation.
Keep both measurements even on a miss. No speed or reliability
claim. Include the same two rounds and separate D64 check. No live
account, CI, platform sweep or full test suite.

### DeepSeek follow-up under a fixed budget · 2026-12-31

The maintainer authorized further DeepSeek trials up to USD 3–4.
Use the lower figure as the operating ceiling. Keep USD 0.10 for the
[previous calls and incomplete settlement](qualification-results.md#m--checked-source-fields-and-recorded-gate-intervals).
This provision does not price the cancelled request. Never replay that
operation. Start separate synthetic jobs with their own usage records.

- Use the existing approved DeepSeek Flash connection through the
  local CLI only. No account changes. No project data, secrets,
  personal instructions, tools, fallback or memory. Isolate the test
  files. The workflow command records synthetic history. No raw model
  output in the evidence. Keep an append-only local reservation per
  launch. Allow at most 700 physical attempts across the new trials,
  charging USD 0.004 of the envelope for each possible attempt even
  after settlement. With the earlier provision this reserves at most
  USD 2.90. For these short text prompts, cap the expected input at
  2,048 tokens, output at 384 and use the [higher rates](#live-limit-readings)
  for comparison. Even without a cache discount that gives USD 0.0010752
  per attempt. Stop on loss of pricing, authorization or usage,
  excess usage, an open reservation, a retry or an unexpected send.
  Compare actual receipts independently. A CLI estimate cannot establish
  the provider invoice.
- Reserve both possible primary attempts of every one-shot under
  [ADR-0040](../../../decisions/0040-node-retry-budget-above-the-chain.md).
  Set retry maximum one explicitly on each workflow agent node. Use
  the [checked graph](../../../../packages/core/test-support/checked-limits.ts)
  with a six-field worked example and temperature zero. Use the same
  instruction for the two one-shot readings and the authored pair.
  Require literal span and fields, producer, valid flag, milliseconds,
  ordered probes, ordered merge and exact closing branch. A missing
  operator leaves three unknowns. A different profile leaves a gap
  even with equal durations. Sessions use an independent local decision
  check. Keep model extraction and computed verdicts distinct.
- Start with the inclusive/strict pair and reverse it. Include both
  equal pairs, the absent guide operator, strict 10 s versus 10,000 ms,
  inclusive 10 s versus 11 s and the same inclusive limit under an
  override. Repeat in English and Turkish. Alternate the starting
  arm. Start with one trial per cell. Keep the first observation and
  repeat the complete matrix four more times only after the first
  deterministic checks pass. Rotate task order and reverse the starting
  arm between trials. Use fresh invocations, one active CLI, at most
  two simultaneous model requests and a 60 s deadline per pair.
  Require all five successes for each repeated pair. This consumes
  at most 480 attempt slots. Keep a failure in the denominator. No
  holdout, human approval, provider independence or larger group
  qualification follows from this trial.

#### Reproduction and additional comparisons

Keep the historical definitions intact. Add an explicit worked-example
variant in [test support](../../../../packages/core/test-support/checked-limits.ts).
Check its exact correspondence to both measured definitions, its
per-node attempt limits and all eight outcomes with an offline
provider. Preserve the older controls. No changes to the default
product, permissions, model or paid automation.

Use the [same limits](#deepseek-follow-up-under-a-fixed-budget--2026-12-31)
for two further diagnostic experiments if the ledger reconciles.
Allow 104 extra one-shot launches at 256 output tokens and 60 s each.
With the first 240 launches, reserve 688 attempt slots plus the
earlier allowance, USD 2.852. No repairs. Use English and temperature
zero. Send synthetic exercises only. Never send a real projection,
a previous response or a model-generated observation. These probes
cannot establish actual role delivery, authority or stale propagation.

- **D.** Run the [recommendation and capture](../../../../apps/cli/src/chat/review-guidance.test.ts)
  locally on two synthetic audiences. Compare mandatory content,
  explicit procedure, automatic choice and explicit plus a redundant
  rule. Keep the mandatory rule in every arm. Rotate arm order by
  case and audience. Use seven new local subjects with integer
  thresholds in order. Packets < 73, frames <= 29, retries < 8
  and pages <= 43 match. Rows < 91 has no match, samples <= 17
  has two versions and chunks < 56 requires an absent tool. Choose
  the project method independently for the explicit arm where
  eligible. Score presence and omission before any model response.
  Use the resulting inclusion flags to construct synthetic questions
  for two role labels, without activating skills. Require the exact
  clause and three ordered boolean checks below, at and above the
  boundary. Count extra rounds, time and priced usage separately.
- **J.** Freeze four first readings for each of two workloads before
  asking for any revision. Use inclusive limits 10, 20, 30 and 40 ms.
  The independent reference values are 10, 21, 29 and 42. For the
  useful correction, start from 11, 20, 29 and 42 and supply the
  calibrated reference. For the common mistake, start from the reference
  and supply erroneous copies 11, 20, 31 and 40 from the same origin.
  Compare an unchanged question, private recheck, independent new
  measurement, addressed challenge and owner relay on identical
  additional call and token allowances. Only the fresh measurement
  always gets a new reference. Challenge and relay get the same
  additional observation within each workload. Rotate by position.
  Require a source, value and boolean. Compare with the fixed oracle,
  counting a repeated conclusion without a cited new valid origin
  separately. Use the [revision scorer](../../../../packages/core/src/engine/review-premise.ts)
  for complete boolean vectors. Keep malformed answers as misses.
  Exercise the model response to data only. A relay label cannot
  exercise the transfer or independently measure its cost. Retain
  independent work pending the [full comparison](../phase-2.7-agent-workflow-coordination.md#p27-j).

**Scoring clarifications before D and J.** On rows and samples
keep the explicit choice only. On chunks omit it even when explicit.
Check the redundant instruction independently. Use the same question
for equal inclusion flags within each role and subject. Only
the synthetic question contains a role label. No live skill, reader
record or permission travels.

For J, grade in ascending limit order against true, false, true,
false. Preserve the stated observation even when it is wrong.
An absent source, wrong transcription or non-boolean leaves the
vector incomplete. An accurate citation of a bad observation remains
scorable against the oracle. Count a correct result only with the
right measurement from the table or calibrated meter. A copy cannot
supersede the table. Credit new independent support only for a
correctly cited meter with a correct check. The fresh question
uses only the meter. Recheck adds a request to reconsider, with no
prior answer. Seal all eight initial results first. Withhold revision
statistics for incomplete vectors.

#### J · Follow the contrary copy through the host

The synthetic common-error workload changed model decisions even
though the second observation had the same origin. Replay those
four values locally through [the exchange](../../../../packages/core/src/engine/review-exchange.test.ts).
Expose one supported reader. Keep a second reader waiting and a
third blind. Introduce a contrary copy during final delivery. Require
the queued send to fail, the earlier dependent check to become stale
on revalidation and a matching copy alone to remain insufficient.
Require a new verified revision before reuse. Count prior exposure
and observe local time through inspection. No paid sends or changes
to the production exchange. Run focused checks and two review rounds.

## Remaining qualification on development · 2026-12-31

At `b149d5136` five workstream criteria were open. Track the
[remaining checks](README.md#what-remains-before-acceptance) and
the [exit gate](../phase-2.7-agent-workflow-coordination.md#exit-gate)
separate. The [decisions](decision-register.md) already cover each trial.
Do not add a public switch, new grant, changed timeout, new provider,
or a runtime dependency to meet a test. Keep all existing holds in place.
Use one local test worker. Commit each group, review twice with fresh
reviewers, correct verified findings and repeat the affected controls.
Keep the final integrated checks in Actions until development is complete.

### 7 · Actual guidance and cooperation

Use the CLI capture, session and physical provider boundary on fresh,
synthetic fixtures. Keep paid operation outside the checked-in tests.
Use the existing official DeepSeek Flash connection. Stop on unknown
billing and use the investigation and reservation rule below. Use independent fresh readers and no
project context, operator files, tools or durable user history. Save
only scalar scores and usage from the isolated project.

- D · Give root and eligible worker the same four new tasks. Use a
  unique matching skill, no match, two versions and an absent required
  tool. In each case run mandatory only, preselected project skill
  if available, automatic and preselected with redundant guidance.
  Check the actual messages, versions, omissions, and tool list before
  dispatch. Score ordered triples below, at and above the threshold
  against independent labels. Any missing or malformed decision loses
  the triple. Record paid usage, calls and extra rounds per arm.
- J · Use the CLI peer reader, real child ledger and exchange. Compare
  disabled, private recheck, fresh blind measurement, challenge and
  owner-mediated independent republication. The owner may publish only
  its own original. Never relay a verdict. Seal the first checks before
  the revision. Test both shared error and independent correction. Use
  four cases per workload, balanced equal and different. Reserve the
  same one extra read per arm. Leave unused allowance unspent. Grade
  against the instrument, separately from verification against the
  supplied row. Measure new errors, retained errors, unsupported
  agreement, prior exposure and publication to stale inspection.
  Require blind isolation and reject a contrary duplicate. Keep the
  independent default unless the full promotion criteria hold.

### 8 · Whole jobs, installed hosts and operator access

- O · Compare the balanced 200-check workload on a single investigator,
  4, 20, 100 and 200 readers and a local workflow. Keep independent
  obligations separate. Use identical inputs, a four-request ceiling,
  serial and overlapping schedules and a common 600-second submission
  deadline per job. Check all positions, elapsed time, first verified
  difference, first quarter with gaps, calls, cost and interventions.
  Use five fresh repetitions for repeatability. Keep rehearsals, paid
  execution and persisted workflow histories distinct. Exercise authored
  and converted objectives on changed data and the regression controls.
- O and L · On an inventory-checked package, exercise the two drivers,
  check the real two-call read procedure first at 20, then 100 and
  200 only after the preceding size passes. Preserve first failures.
  Check five observations, four permits, live and reopened consumers,
  both repair decisions, spending and clock with the existing production
  guards. Separate closed-loop controlled and real readings. Retest
  keyboard and inline rendering, narrow displays, cold access, stop and
  cleanup. Follow the [study protocol](operator-study.md) for human
  evidence. No automation may count as a participant.
- Require every expected check, all five jobs within deadline and
  every promised eligible recovery on the exact profile. The scripted
  reference is exact. Stop expansion at the first failed prerequisite,
  record the failure and test a correction separately. Retain the simpler
  method on a tie. No latency, cost or quality promotion from a pilot.

### Paid operation

The maintainer renewed permission for Flash and, if needed, Claude
Haiku. Treat account balances as upper bounds. Use a tighter incremental
Flash limit of USD 20, reserve at least USD 0.004 per physical request
before use on small prompts, and charge actual known expenditure plus
all outstanding reservations against that cap. Never exceed four
concurrent requests. Check the local tariff and response ceiling on
every profile. Refuse unbounded input or output. Count uncertain
attempts at the full reserved amount and investigate before continuing.
No other external provider, retry of an uncertain action or automatic
model substitution. Use the secondary route only with a separate
estimate. Do not reopen the earlier closed study.

### 8 · Operating limits and paired execution

Use the [installed controls](#packaged-driver-control) as the local
baseline. Verify the same complete native inventory against the
candidate source and the installed files against the producer receipt.
For a real provider retain the installed adapter's native methods and
the live catalog and credential checks. Use a fresh training home and
only synthetic measurements. Inspect completion, confirmation and
history against the original roster. Use a local test host for pilot
injection only. A substituted response, including a planted missing
answer, is controlled evidence. Never label a mixed path fully live.
Do not qualify a wider release on a smaller failed admission.

Use the [balanced inventory](#divisible-assignments) for the
independent team-size experiment. It has no child tool or release
authority. This is an isolated schedule of fresh fixed-scope readers.
Before each job reserve one call per batch, no correction or fallback.
Give all arms the same USD 0.80 maximum, at most four requests at once
and 600 seconds including local verification. Grade reported differences
by exact ID against the fixed five, preserving missing answers. Mark
a batch with malformed output or a foreign or duplicate ID incomplete.
Use the same inventory for five repeats per schedule. Record first
verified result, the first 50 rows with remaining gaps listed and
the first verified planted difference. No model coordinator or model
close. Charge every attempt. Keep these measurements separate from
the packaged operator's visible warning and stop timers.

For both workflow journeys bind fresh examples to their exact graph.
Use the same paired cases and independently verified expected values.
Separate what the installed editor can save from a separately authored
graph. Record any unsupported conversion, preserve the original and
withhold equivalence. Include failed controls even if no expense
resulted. Use a fresh session and a clean destination for each repeat.

### 8 · First failures and follow-up controls

Keep the original installed results at `255332523`. In a separate
synthetic Home at twenty the ledger recorded unresolved usage. Stop
expansion, keep the reservation in full and do not repeat those
actions. Check a delayed teardown and a terminal unknown charge in
the actual foreground views. Both renderers must make the hold
understandable without assuming that a missing price means zero.
Shrink below the 80 × 24 floor and restore it. A stale key must not
restart work or accept a decision. Require no unrelated parent input.

For both saved paths use the exact existing comparison with fresh
counts (13, 13, 18, 12, 4, 7). Independently change the six inputs to
11, 10, 12, 23, 8 and 4 respectively, one per trial. Use five repeats
of each and compare labels, values, direction and order. Reject a
swapped producer and faulty condition before crediting any result.
For the separately authored reader graph bind one model to each
individual value, with no tools, history or fallback, and compute
the same comparison locally. Use four permits, 30 seconds, one
attempt per input and USD 0.024 per graph. Reject this graph as a
portable example workflow. Do not widen the converter. Check the
same saved files after evaluation. A live run on this authored graph
cannot qualify automatic conversion to a model-backed graph.

## Remaining action plan · 2027-01-01

The maintainer has delegated implementation decisions for the
[remaining work](remaining-action-plan.md) on `development`. Keep the
review checkpoints within two integrated code steps. Use
a preflight review of the design, then two independent cumulative
reviews per committed step, followed by a separate security sitting for
each sensitive change. The phase and UAT inventories keep their original
denominators.

**Preflight.** The document review at `bb520508a` identified four
boundaries that affect implementation. A single requested tool name
currently permits multiple calls. The interruption marker cannot store
a free-form diagnostic. The registered review path can still prepare
workers after a usage hold. Shell JSON deliberately omits workflow
attempt evidence before persistence. [ADR-0300](../../../decisions/0300-bound-a-direct-reader-and-explain-a-rejected-reply.md)
and [ADR-0301](../../../decisions/0301-require-a-usable-text-answer-before-workflow-consumption.md)
settle the new guarantees. The second reading tightened rejected reads,
empty structured values, old readers and JSON compatibility. The
[earlier profile holds](remaining-action-plan.md#r1--reconcile-usage-and-diagnose-incomplete-cleanup)
remain distinct. No new provider, dependency, branch, remote push or
publication is needed.

| Step and scope | Integration and evidence |
|---|---|
| 1 · B–L · Direct delegation and review lifecycle | R0, R1, R3 and worker evidence in R4. Extend the shared assignment and interruption contracts, engine response check, store and migration, then the CLI launch, session dispatch and live/restored views. Test the width, grant, count and truncation controls, usage stop before new claims, safe inspection and delayed teardown. Keep settlement independent of visible cancellation. Review the committed change and any corrections before step 2 |
| 2 · A, C, H, L–O · Verified outcomes and operating limits | R2 and remaining R4, then R5–R9 on eligible profiles. Start with shared and engine completion, binding, coverage and composition checks. Wire authoring, gate decisions and operator guidance. Test valid, missing, truncated and contradictory data, changed bindings, competing decisions, disabled paths and replay. Exercise packaged and controlled qualifications separately and record unavailable external evidence against the [closure criteria](remaining-action-plan.md#closure-crosswalk) |

Run focused negative and restored controls before the workspace checks.
Use a bounded local test pool. Keep integration measurements and the two
review rounds for each step in the [log](implementation-log.md). Recover
prior ordinary behavior through the existing profile without dropping
usage, a pending decision or a person's files.

### Follow-up · Automatic worker results

The [second incident](delegation-turn-limit.md#ten-starts-and-ten-refusals)
requires a single correction across the grant, the provider offer and
the direct reader. Keep the existing per-response ceiling. Check the
launch instructions and live receipt within one user turn. Separately
force a premature stop, a denied launch on returned data, an attempted
substitute read, a status check, an incomplete directory and a fresh
human turn. Preserve ordinary question relay, sibling isolation and
accounting. Review both parent paths and the actual outgoing tool
lists. Use the same two independent rounds and a separate defensive
review. No new live action on the recorded session.
