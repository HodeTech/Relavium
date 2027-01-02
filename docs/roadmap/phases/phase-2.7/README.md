# Phase 2.7 implementation workspace

> Implementation on `main` · Qualification open · 2027-01-02 · [Phase 2.7](../phase-2.7-agent-workflow-coordination.md) · [Current work](../../current.md) · [Glossary](../../../glossary.md)

Start at the [merge checkpoint](implementation-log.md#pr-118-merge-checkpoint)
and [post-merge order](remaining-action-plan.md#post-merge-order).
The [qualification record](uat-2/after-merge.md) includes
[offline checks](uat-2/after-merge-checks.md) and separates first
attempts, diagnosis, recovery and independent model grades.

For the current source candidate read [quality before speed](uat-2/quality-first.md).
It separates host timings, scripted controls, exact live judgments
and remaining charges from release acceptance.

Read the [PR #118 follow-up](pr-118-follow-up.md) for corrections after
`24bd72070` and the limits of the earlier measurements. The
[dependency review](pr-118-dependencies.md) maps each Dependabot alert
to the affected versions, the update and the verification evidence.

Start with the [six implementation steps](implementation-plan.md#delivery-sequence)
and [two qualification steps](implementation-plan.md#remaining-qualification-on-development--2026-12-31).
The [phase](../phase-2.7-agent-workflow-coordination.md#workstreams)
owns scope and acceptance. [Current work](../../current.md) owns scheduling.
Only measured profiles can be promoted. Keep the blank sections below each record for reuse.

Use the [remaining action plan](remaining-action-plan.md) to trace the
UAT findings to corrections, retests and the [open exit checks](remaining-action-plan.md#closure-crosswalk).
The [twenty-worker chat investigation](delegation-turn-limit.md) separates
a response-width refusal from the earlier Home cleanup failure and
[a later stop at ten](delegation-turn-limit.md#ten-starts-and-ten-refusals).
The [PR 118 investigation](pr-118-review.md) covers two later chats,
nested read access, transfer refusals and the original Sonar findings.
The [installed recheck](qualification-results.md#installed-controls-for-the-second-chat)
uses a clean local package and scripted replies.
See the [two follow-up steps](implementation-plan.md#remaining-action-plan--2027-01-01),
[implementation and corrections](implementation-log.md#2027-01-01--remaining-work-on-development)
and [current dispositions](remaining-action-plan.md#development-disposition--2027-01-01).
The [bounded reader and engineering trials](uat-2/reader-time-and-triage.md)
cover installed results, incomplete runs, priced calls and the limits
of model-only grading.
The [reader trials](qualification-results.md#2027-01-01--direct-and-reviewed-readers)
and [competing gate processes](qualification-results.md#u2-10--separate-shell-processes-with-identical-questions)
are development evidence.

## Review checkpoint

Use the [implementation log](implementation-log.md) for revisions and
the [results](qualification-results.md#o--scope-of-the-six-claims) for
what each comparison supports. The [exit gate](../phase-2.7-agent-workflow-coordination.md#exit-gate)
remains open. No production model, larger default window, automatic
routing, automatic recovery or release is approved here.

| Step | Review focus | Evidence and limit |
|---|---|---|
| 1 · A | [Baseline and failure controls](implementation-log.md#2026-12-30--a--second-independent-review) | [Both entry points](qualification-results.md#a--comparisons-and-failure-controls) with controlled inputs and known errors |
| 2 · B–D | [Scoped assignment and guidance](implementation-log.md#2026-12-30--bd--cumulative-recheck) | [Local model readings](qualification-results.md#o--local-limit-reading) missed decisions even with exact source spans. Keep explicit review |
| 3 · E–H | [Scheduling, dispatch and verified delivery](implementation-log.md#2026-12-30--eh--second-integrated-review-and-cumulative-checks) | [Changing routes](qualification-results.md#o--changing-routes-and-obligations) and [six-reader outcomes](qualification-results.md#o--installed-six-reader-decisions). The comparison pilot has no questioners |
| 4 · I–K | [Changes, readers and durability](implementation-log.md#2026-12-30--ik-implementation-review-complete) | [Authorized inspection](qualification-results.md#k--committed-results-and-independent-accounting) preserves charges without restarting work |
| 5 · L–N | [Operator decisions, procedures and editing](implementation-log.md#2026-12-30--ln--implementation-review-complete) | [Changed obligations](qualification-results.md#m--changed-obligations-and-historical-evidence) require fresh evidence. [Coding controls](qualification-results.md#n--matched-runs-after-review) require a trusted host |
| 6 · O | [Qualification and rollback](implementation-log.md#2026-12-30--o--controlled-qualification) | [Installed drivers](qualification-results.md#o--installed-release-drivers) used scripted providers. [Claim decisions](qualification-results.md#o--which-results-apply) name the next evidence owners |
| 7 · D and J | [Method and peer reviews](implementation-log.md#2026-12-31--7--second-review-and-security) | [Admitted workers](qualification-results.md#d--admitted-worker-on-new-measurements) matched the root. [Fresh readers](qualification-results.md#j--relay-through-the-root-owner) corrected all four errors without adopting the four shared errors. |
| 8 · L and O | [Installed hosts and changed examples](implementation-log.md#2026-12-31--8--installed-work-and-changed-examples) | [Both paths](qualification-results.md#l-and-o--first-review-corrections) passed 70 local jobs. [Activity](qualification-results.md#l--deadline-counts-during-settlement) preserves deadline and charge warnings. [Home](qualification-results.md#o--two-installed-drivers-on-flash) stalled at twenty on Flash. |

The [follow-up plan](implementation-plan.md#remaining-work-on-development--2026-12-31)
began with 65 unchecked workstream criteria. The [log](implementation-log.md#2026-12-31--remaining-group-1--from-permission-to-final-use)
records the implementation, corrections and separate reviews. Use
the following evidence when deciding whether a result can be reused.

| Operator question | What was verified |
|---|---|
| Why did an eligible job start on the last seat? | [Mixed routes](qualification-results.md#mixed-route-capacity-under-question-pressure) reserve it for independent work when that work can start. Only an actual grant advances the rotation. |
| What changed if the graph and inputs are identical? | An [independence change](qualification-results.md#m--changed-obligations-and-historical-evidence) in either direction names both producers and downstream checks. The earlier result needs review. A fresh rehearsal still runs the full graph. |
| Which results survive interruption? | [Stored observations](qualification-results.md#d-and-g--investigator-context-and-delayed-local-inspection) have their own access checks. See [interrupted storage](qualification-results.md#k--interrupted-storage-and-simultaneous-chats) and [rollback in each installed host](qualification-results.md#l-and-o--parent-interruption-and-rollback). Inspection cannot send, resume or renew permission. |
| Can the operator change an active review? | [Priority](qualification-results.md#il--priority-and-interruption), [additional test readings](qualification-results.md#l--test-measurements-and-a-blind-review) and [final spending controls](qualification-results.md#l--spending-during-final-verification) require current authority. Storage and additional test readings are separate profiles. |
| Can a saved procedure run again? | [Creation from chat](qualification-results.md#m--from-a-finished-chat-to-two-new-files), [installed examples](qualification-results.md#m--saved-examples-on-a-clean-installation), [gate recovery](qualification-results.md#m--parked-decisions-on-two-connections) and [child bindings](qualification-results.md#m--two-calls-to-one-project-workflow) use distinct checks. An example does not authorize a launch. |

The [admitted method comparison](qualification-results.md#d--admitted-worker-on-new-measurements)
found no gain from optional text. The [peer trials](qualification-results.md#j--relay-through-the-root-owner)
show why to retain blind review after a common error. These decisions
cover only the measured workloads.

See [Flash on a changing release decision](flash-release-trials.md)
for the separate [workloads](flash-cases.jsonl), [graded observations](flash-results.jsonl)
and [routing trials](flash-scope.jsonl). An accurate final decision
can still conceal a missed service issue.

The [six product experiments](experiments/README.md) exercise Relavium
through chat, host controls and the workflow engine. The
[matched series](experiments/series-results.md) informs the
[coordination action plan](experiments/action-plan.md). The
[follow-up record](campaign-follow-up.md) maps that plan and the
[first UAT](uat/results-2026-12-31.md) to three implementation steps
and two independent review rounds per step. The operator
stopped the [earlier adapter diagnostic](flash-diagnostic/README.md).
It contributes no product observations.

### What remains before acceptance

See the [independent installed replay](qualification-results.md#o--independent-installed-replay)
for the exact controlled profile. Three workstream checks and nine
[exit checks](../phase-2.7-agent-workflow-coordination.md#exit-gate)
remain. Keep the following evidence separate.
The [new recovery and dispatch study](uat-2/recovery-and-dispatch.md)
records the clean, repair and interruption outcomes by candidate and
the conditions that kept a 30-agent exercise from releasing a wrong plan.

| Owner | Evidence still required |
|---|---|
| L · Operator experience | Run the [operator study](operator-study.md) with at least eight people and real terminals, including inline screen readers. Repeat [cold Activity access](qualification-results.md#o--passive-activity-sampling), [stop and cleanup](qualification-results.md#o--visible-stop-and-active-readers) on those hosts. Preserve failures by renderer. |
| L and O · Live release | Preserve the [closed and uncertain attempts](uat-2/after-merge.md#live-release-and-accounting) separately. Repeat a clean twenty on each changed candidate before any hundred. Complete the interruption, repair and evidence checks for each size and host before expanding. |
| O · Progress and quality | [Balanced trials](qualification-results.md#o--balanced-flash-readers-on-200-checks) reached every local checkpoint but missed differences. Measure visible progress and diagnostic effort in each host. Require unseen variants and independent grading before changing routing. The [worked limits](qualification-results.md#o--deepseek-worked-limits-on-2026-12-31) cover known pairs with local decisions. |
| O · Workflows and reliability | [Changed examples](qualification-results.md#o--source-identity-on-changed-counts) and [three saved procedures](uat-2/after-merge.md#saved-procedures-in-clean-projects) passed locally. Qualify both authored and converted journeys on new tasks, including failures, timing and human decisions. The separate model graph is outside portable conversion. [Replay](qualification-results.md#o--replay-the-sanitized-scores) checks saved grades offline. |
| Integrated verification | [PR checks](implementation-log.md#pr-118-merge-checkpoint) passed. Verify the [merge corrections](uat-2/after-merge.md#integrated-verification) on Windows ARM64 and in Sonar. The three individual package coverage floors passed locally. Integrated CI remains open. |

Use the [claim decisions](qualification-results.md#o--which-results-apply),
[diagnostic procedure](qualification-results.md#o--diagnose-a-reported-gap)
and [compatibility boundaries](dependency-matrix.md) before repeating
work. Retain the last supported configuration where evidence is absent.

## Where to record information

| Question | Record |
|---|---|
| What does the current checkout already support? | [Implementation readiness](implementation-readiness.md) |
| What depends on what, and which work can proceed independently? | [Dependency matrix](dependency-matrix.md) |
| Which decisions govern this change or remain open? | [Decision register](decision-register.md) |
| What does the agent propose to change and how will it be evaluated? | [Implementation plan](implementation-plan.md) · [Campaign follow-up](campaign-follow-up.md) |
| What follows both UAT campaigns and the reported chat failure? | [Remaining action plan](remaining-action-plan.md) · [Response limit investigation](delegation-turn-limit.md) |
| How will we independently test agent and workflow outcomes across team sizes and reasoning effort? | [User acceptance plan](uat/README.md) · [First campaign](uat/results-2026-12-31.md) |
| How will we compare fresh real-world tasks across agents and workflows? | [UAT 2](uat-2/README.md) · [First development results](uat-2/results-2026-12-31.md) · Acceptance held |
| What actually changed and what remains open? | [Implementation log](implementation-log.md) |
| What do the measurements establish for each configuration? | [Qualification results](qualification-results.md) |
| How do we test unaided use with people? | [Operator study](operator-study.md) |

## Instructions for the implementing agent

- Keep the blank template in each file. Copy its section or row for a real
  entry, give it a descriptive heading and replace the bracketed prompts.
  Use the same linked phase workstream and short title across records.
- State what remains unknown and how to resolve it. For an inapplicable
  field, give the reason. A blank template has no status.
- Link to the relevant [contracts](../../../reference/README.md) and
  [decisions](../../../decisions/README.md). Keep proposed changes,
  observations and accepted decisions distinguishable.
- Use ISO dates and exact revisions. Preserve prior observations when
  recording a correction or rerun. Keep tracked evidence reproducible
  without local review files. Follow the [documentation standard](../../../standards/documentation-style.md#12-local-review-records).
  Exclude secrets, private task notes and raw user content.
