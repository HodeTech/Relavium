# Phase 2.7 implementation plan

> In progress · 2026-12-30 · [Workspace](README.md) · [Workstreams](../phase-2.7-agent-workflow-coordination.md#workstreams) · [Milestones](../phase-2.7-agent-workflow-coordination.md#milestones)

The maintainer scheduled the full phase on 2026-12-30. Copy the section below for each package.
Keep observed outcomes in the [implementation log](implementation-log.md).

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

- [ ] For each step, run the [standards checks](../../../standards/code-review.md)
  and [tests](../../../standards/testing.md), commit on `development`, then run two
  independent rounds with fresh reviewers in the second. Verify each finding,
  add a regression control and commit corrections before the next round.
- [ ] Apply D64 to sensitive changes. Require a clean cumulative round and
  a separate [security review](../../../standards/security-review.md).
  Record exact revisions and remaining gates in the [log](implementation-log.md).
- [ ] Compare against the [declared protocol](qualification-results.md).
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
