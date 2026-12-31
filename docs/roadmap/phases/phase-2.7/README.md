# Phase 2.7 implementation workspace

> Under review on `development` · 2026-12-31 · [Phase 2.7](../phase-2.7-agent-workflow-coordination.md) · [Current work](../../current.md) · [Glossary](../../../glossary.md)

Start with the [six implementation steps](implementation-plan.md#delivery-sequence). The [phase](../phase-2.7-agent-workflow-coordination.md#workstreams)
owns scope and acceptance. [Current work](../../current.md) owns scheduling.
Only measured profiles can be promoted. Keep the blank sections below each record for reuse.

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

The [follow-up plan](implementation-plan.md#remaining-work-on-development--2026-12-31)
tracks development after the six original steps. Focused checks now
cover mixed routes, changed review obligations, [section priority](../../../decisions/0294-reorder-ready-sections-within-a-release-rotation.md),
[interruption](qualification-results.md#il--priority-and-interruption),
[delayed consumers](qualification-results.md#delivery-correction-and-independent-readers)
and [private rechecks](qualification-results.md#b-d-and-h--observations-and-private-rechecks).
See the [review record](implementation-log.md#2026-12-31--source-observations-and-private-rechecks)
for revisions and corrections. Integrated verification remains open.

### What remains before acceptance

- Repeat the [dock feedback measurement](qualification-results.md#o--passive-activity-sampling)
  on actual terminals. After a 111 ms launch p95, the next two sets
  of 60 controlled jobs reached 34 ms and 33 ms. Check cold Activity
  access separately. Repeat the [stop feedback and cleanup trial](qualification-results.md#o--visible-stop-and-active-readers)
  with actual terminals and provider cancellation.
- Keep the group, directed delivery and code integration controls in
  their reviewed profiles. Promotion needs complete end-to-end trials
  across capture, guidance, grant changes, pressure, withdrawal,
  interruption, eligible recovery and cleanup. Local inspection cannot
  reinstate permission or resume an interrupted operation.
- Review workflow conversion and launch at each supported producer.
  Rehearsal cannot prove real approvals, composition, changed external
  grants or model-backed outcomes. Retain separate verification for
  these [workflow cases](../phase-2.7-agent-workflow-coordination.md#p27-m).

- Compare the complete mandatory matrix on qualified model profiles,
  including unseen examples, live time and cost, the two large sizes,
  both packaged hosts and independent scoring. The local result rules
  out promoting the tested wording. The maintainer authorized the
  configured DeepSeek and SubQ accounts. In [live trials](qualification-results.md#o--live-limit-readings-on-2026-12-31)
  only five of 20 DeepSeek pairs met every requirement. The packaged
  workflow found no available SubQ connection. An [unreported cancellation](qualification-results.md#m--checked-source-fields-and-recorded-gate-intervals)
  stopped the revised DeepSeek trial. Keep the unknown charge visible.
- Verify the [operator study](operator-study.md) on actual terminals
  with new and experienced users, including assistive technology.
  Key handling and rendering checks alone cannot establish comprehension.
- Verify applicable platform and required CI results for the reviewed
  revision. Preserve each [compatibility boundary](dependency-matrix.md).
  Keep the published CLI and release approval separate.
- Follow every unchecked [acceptance case](../phase-2.7-agent-workflow-coordination.md#workstreams)
  at its original scope. A partial control leaves its full case open.
  Use the [diagnostic procedure](qualification-results.md#o--diagnose-a-reported-gap)
  to inspect missing or withdrawn evidence before repeating any work.

## Where to record information

| Question | Record |
|---|---|
| What does the current checkout already support? | [Implementation readiness](implementation-readiness.md) |
| What depends on what, and which work can proceed independently? | [Dependency matrix](dependency-matrix.md) |
| Which decisions govern this change or remain open? | [Decision register](decision-register.md) |
| What does the agent propose to change and how will it be evaluated? | [Implementation plan](implementation-plan.md) |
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
