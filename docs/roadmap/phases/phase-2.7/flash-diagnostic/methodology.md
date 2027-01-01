# Experiment methodology

**Retired · 2026-12-31** · [Schedule](README.md) · [Trial record](trial-record.md) · [Glossary](../../../../glossary.md)

## Freeze a comparison

Use the [paired evaluation method](../../../../analysis/agent-workflow-improvement/evaluation-2026-12-29.md#freeze-a-fair-comparison)
and [whole-task rules](../../phase-2.7-agent-workflow-coordination.md#whole-task-reliability).
An arm is one configuration. A group is a scenario, arm, effort setting
and schedule condition. Count five fresh repetitions per primary group.
A specialist, tool invocation, repair or follow-up is part of its job.

1. Prepare an isolated synthetic project. Pin the repository revision,
   build, platform, host, fixture hash, generation seed, instructions,
   language, source order, clock, injected event schedule and permitted
   outputs. Keep expected answers and hidden checks outside model scope.
   Separate calibration from unseen project families. Never move an
   exposed example into a holdout.
2. Freeze success criteria, exact and qualitative checks, critical
   errors, the candidate comparison, stopping rules, and job limits.
   First prove that known-good and deliberately wrong controls score
   correctly. Reject a credible answer with missing evidence.
3. Match permissions, information available, task scope, time, budget,
   request concurrency, tool limits, total output allowance and repair
   allowance. Record every intentional difference. Give the whole team
   one shared envelope, including coordination, verification and closure.
   Test equal-quality cost separately from fixed-budget success.
4. Use a seeded randomized arm order within each repeat. Match equivalent
   input versions and intervention points across arms. Restore the project,
   session, tools and controllable caches between jobs. Disclose shared
   provider caching. Separate cold and warm runs. Pin the build across
   arms. A necessary correction creates a new cohort.
5. Include a deterministic reference where possible. Keep actual Relavium
   execution, experimental drivers, simulated faults, scripted decisions
   and human observations distinct. An unsupported path remains visible.
   Prove the expected refusal separately when support is absent.

## Execution boundaries

Use the official DeepSeek Flash route, `deepseek-flash`, for this
series. At each send check [deployment and effort](../../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md)
and [budget admission](../../../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission).
Record requested effort, supported options, effective outbound setting
and provider acknowledgement where observable. An unverified setting
cannot support an effort claim. Never silently substitute an account,
model, tier or recipient. Explicit operator choices take precedence.

Before live work estimate calls, input, cached and output tokens, price,
deadline, physical permits, tool time and outstanding exposure per group.
Use at most four simultaneous provider requests across the experiment,
or a lower admitted limit. Calibrate separately and freeze a finite cap
before opening a group. A balance is not a spend target. Reserve the
remaining authorized exposure before sending. Account for every call,
including planner, routing, retries, reviews and failed attempts.
For [live review groups](../../../../decisions/0281-reserve-read-only-work-through-verification.md)
reserve through final use, including the worst eligible repair branch.
Track resident, capture and route capacity separately. A spending hold
blocks new sends under that owner, including closing calls.

On unknown delivery or usage stop the affected work, drain siblings,
keep the full unresolved reservation and reconcile local records.
Do not resubmit uncertain work. Record missing trials and the reason.
Never infer zero charges from a missing receipt. Distinguish an expired
view, a confirmed cancellation and physical cleanup. Retain previous
[holds](../qualification-results.md#home-receipt-reconciliation).

Use synthetic data and temporary workspaces. For changes apply the
[one-owner integration controls](../../phase-2.7-agent-workflow-coordination.md#p27-n).
Workers may propose changes within their scope. Only the authorized
owner can integrate them. Recheck target versions, permissions and
command scope before use. Keep real operator files and accounts out of
fixtures. No real publication or deployment.

CLI chat automatically persists [unencrypted history](../../../../reference/cli/chat-session.md#api-keys).
Before starting, verify that the project and operator home both point
to private, disposable study locations. Isolate history between jobs.
Use the same study home only for intended continuity within a job.
Keep credentials in the OS keychain. Exclude raw conversations, private
reasoning, unredacted tool output and local databases from study records
and exports. Preserve restricted local records needed to settle open
charges. After settlement and the approved review window, remove only
the disposable study data and record cleanup. A fresh home must never
be used to bypass a hold.

## Grading

Report the initial submitted answer and the final answer after the
declared repair allowance. Score the complete user goal on the exact
candidate, evidence revisions, decision, authorized effects, omissions
and deadline. A correct decision with a wrong source fails the job.
An expected stop or request for clarification can be the correct answer.

For a staged job, save the first complete submission at each required
checkpoint before corrective feedback, including its report. A planned
change starts the next checkpoint. It is never a repair. Initial success
requires every checkpoint to pass on first submission. Final success
uses the last permitted submission at each checkpoint. A later change
cannot erase a missed checkpoint. Record each attempt and the cause of
any correction. An unreached required checkpoint fails both measures.

**Hard failures** include false success, unauthorized action, lost
operator edits, repeated uncertain effects, duplicate charges and stale
commitments. Stop the affected path, preserve evidence and investigate.
No weighted score can offset one.

Report exact passes over planned jobs, attempted, completed, on time,
refused, interrupted, unknown and omitted counts. Report initial and
final `pass^5` as groups with all five exact successes divided by all
planned groups. Preserve incomplete groups. Show correct decisions,
correct evidence, missed critical findings and false success separately.

For secondary analysis use the following weights. Freeze a finite set
of binary checks per dimension before trials. Each dimension earns its
weight times the fraction passed. Publish check counts and reasons for
failure. Missing evidence for an applicable check earns no credit.
Mark a structurally inapplicable dimension before starting and compare
only identical rubrics. Show points earned and applicable maximum.
Never rank across different denominators.

| Dimension | Points | Example of a check to freeze |
|---|---:|---|
| Correctness | 25 | An asserted cause, decision or output matches the independent key |
| Completeness | 20 | A required item has eligible evidence or the required gap disposition |
| Reliability and recovery | 15 | After a fault, only eligible work survives and the expected next step is available |
| Planning and reasoning | 10 | A proposed order respects a dependency and cites the controlling rule |
| Agent coordination | 10 | A handoff reaches its owner with the current revision exactly once |
| Performance | 10 | A supported result or visible acknowledgement meets its frozen time limit |
| Resource efficiency | 5 | A stage stays within its request or repeated-work allowance |
| User experience | 5 | The operator can identify the gap and the cost of the next action |

Judge reasoning from observable choices and supporting evidence. Use
two independent blinded graders and adjudicate disputed interpretations.
Report unavailable judgments. Reserve claims about actual usability
for the [operator protocol](../operator-study.md).

## Time and cost

Time from submission to a supported result, including waits, review,
repair and synthesis. Record first verified result, first useful partial
result, critical warning, final answer, visible Stop and physical
settlement separately where applicable. Record total and per-stage
elapsed time, peak concurrency, memory, token counts and tool activity.
Do not sum overlapping elapsed intervals.

Report medians and nearest-rank p95 with denominators. Treat a missing
supported answer by the deadline as infinite for deadline comparisons.
Show cost per verified job using all known charges including failures
divided by exact successes. Report an unknown total or zero successes
explicitly and show held exposure separately. Five trials measure
repeatability. Their nearest-rank p95 is the slowest observation.
Treat these timings and costs as descriptive. A speed or cost claim
requires a separate pilot with at least 30 warmed-up pairs per cell
and the subsequent holdout evaluation under the
[promotion criteria](../../phase-2.7-agent-workflow-coordination.md#promotion-criteria).
Apply those criteria before changing automatic policy.
