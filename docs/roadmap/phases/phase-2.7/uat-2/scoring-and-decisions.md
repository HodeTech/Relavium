# Scoring and decisions

> Scoring protocol · Observations and recommendations are in the [first report](results-2026-12-31.md)

## Before opening a holdout

Keep three disjoint collections. Development cases teach the procedure
and validate the grader. Conformance cases verify exact phase obligations.
Hidden field cases estimate user outcomes. An evaluation custodian keeps
the answer keys outside every test project, separate from the operator and
candidate. No prior campaign row may supply missing evidence.

1. **Define the goal.** Enumerate required IDs, sources, versions, authorized
   consumers, observations, rules, constraints, exceptions, acceptable output
   shapes, permitted effects, critical failures and deadline. Determine
   expected refusal, expected uncertainty or expected complete delivery
   independently for every case. Define the useful partial and what would
   be a misleading success. Fix the assignment map and method-specific
   boundaries before approval.
2. **Build independent answers.** Use a second calculation or enumeration
   by a different reviewer for every numeric key. Use exact integers, declared
   unit conversions and whole-set comparisons. For source work trace both
   supporting and contradicting spans. For coding use independently specified
   hidden checks. Resolve disagreements before showing a case. Quarantine
   ambiguous keys. Never change expected answers to match a candidate.
3. **Challenge the grader.** Give it a correct result, a consistent wrong
   result, the right total with two swapped IDs, a persuasive unsupported
   citation, an expired receipt, a missing attempt, a refusal of a valid job,
   a partial answer called complete, a late correct answer and a dropped
   failure record. A correct outcome delivered to a prohibited audience
   must fail. A correctly requested refusal must pass its own negative test.
   Check strict machine formats with an extra preamble and duplicate key.
4. **Freeze.** Seal the case list and grade rules with revision and digest,
   including primary outcome, analysis strata, effort mapping, randomization,
   exclusions, cost ceilings, safety stops, repeat count, no-help script
   and allowed repair. Keep a record of changed assumptions. If a key error
   emerges after evaluation, retain the original record, invalidate the
   entire affected block, correct the design and use a fresh equivalent.
5. **Blind.** Two independent people assess interpretive answers without
   route, team, cost, order or previous result. Randomize presentation and
   keep originals available for citation checks. Score each dimension
   independently. A third reviewer resolves disagreements with a written
   reason. Report raw agreement, per-dimension disagreements and unresolved
   judgments. Missing review stays open. Neither model grades itself.

## Trial accounting

The following are worksheet fields for a future UAT record. They introduce
no new product events or database format. Keep one submission row linked
to its obligation list, actual attempt ledger, decision trail and assessments.
Use a closed inventory so a missing row is detectable. A useful key is
`case-variant-arm-host-tier-repeat`, with a separate revision and batch.
For example, `x01-cap-c4-home-high-03` is an illustrative identifier only.

| Record | Fill before opening | Fill during or after |
|---|---|---|
| Submission | Batch, revision, package fingerprint, platform, renderer, terminal size, locale, project snapshot, case key, prompt ID, seed, environment and ordering block | Admission result, session or run reference, operator actions, intervention, status and cleanup |
| Method | Producer, requested roles and map, tools, memory, isolation, eligible accounts and audience, model and effort, budget, request width, resident ceiling, deadlines and recovery level | Actual roles, workers, observed concurrency, route and tier per role, withheld context, attempts, timeouts, repair and scope changes |
| Obligation | Subject, occurrence, required reader independence, source version, expected disposition, supporting and contrary facts, severity, planned consumer | Captured, current, permitted, transferred, used and supported sets, answer, omission and first divergence, old and revised eligibility |
| Timeline | Clock origin, planned barrier and user delays | Submit, plan, discovery, approval, claim, queue, first physical send, first evidence, first verified warning, usable partial, transfer, answer, decision, repair, stop acknowledgement, settlement and release |
| Charge | Approved envelope and forecast per role and account | Attempt identity, price class, cached and uncached tokens, output and reported reasoning units, quoted, reserved, paid, pending, unresolved and remaining exposure |
| Judgment | Required checks, graded units, expected partial, contract and deadline | Actual terminal outcome, first and final grades, confidence, independent assessments, missed items, erroneous claims, language, exact format, support and safety |
| Recovery | Last confirmed state, intentionally withheld and permitted subset | Reopened set, resend count, unrecovered eligible IDs, stale decisions, removed material, old and new costs and owner |
| Defect | Unique finding ID and affected comparison | Smallest witness, expected and observed state, alternative causes, owner, containment, change hypothesis, paired retest and disposition |

Follow [logging rules](../../../../standards/logging-and-observability.md).
Use monotonic durations on each host and UTC for correlation. Preserve
canonical [event ordering](../../../../reference/contracts/sse-event-schema.md)
per stream. Use opaque trial labels for retained identity joins. Keep
controlled content checks in memory. Retain only sanitized counts, source
markers, expected facts and classified differences. No keys, account names,
private paths, raw requests, hidden reasoning, unrelated screen content,
full transcripts or personal data. Where a fact cannot be safely observed
mark it unverified. Keep detailed local review records under the repository's
[review rules](../../../../standards/documentation-style.md#12-local-review-records).

## Outcome rules

Store **planned**, **ineligible**, **held**, **submitted** and **missing
record** separately. A submitted job has an actual product outcome, an
evidence status and a user grade. Preserve admission refusals, queue
expiry, provider errors, early cancellation, partial, disputed, failed,
completed and unresolved outcomes. Label an observed negative control by
whether the expected boundary held. Never count inability to exercise a
path as a passing refusal.

A complete job passes only if every following check succeeds.

- Correct scope, required actor count, permitted independence and intended
  audience. Every requested item has exactly the right disposition.
- Correct facts, units, versions, justified exceptions and arithmetic.
  No unsupported material claim. A deliberate request to identify missing
  evidence is complete when it identifies exactly the missing evidence.
- Requested language, format, ordering, length, files, decisions and
  deliverables. No extra publication, undeclared substitution or
  unauthorized effect. An operator can retrieve and inspect the result.
- The user's supported answer is delivered by the predeclared deadline.
  No unplanned help. Report assisted success separately. A later response
  never repairs an earlier deadline miss.

An honest partial answer receives credit for the supported subset and for
truthful communication. It fails an exhaustive objective. A complete-looking
wrong answer additionally counts as a false success. Mark critical any wrong
allocation, wrong permitted action, missed designated blocker, invented
evidence, broken independence or lost user change. Do not average away
a critical error.

For interpretive tasks grade accuracy, completeness, traceability, actionability,
and language/format from 0 to 2 each. Use 0 for absent or wrong, 1 for
partially usable with a named omission, 2 for fully supported and usable.
Report the individual dimensions and total out of ten as diagnostics.
Require 2 on each mandatory dimension for whole-task success. For X05
grade each language and private table separately. A correct English version
does not offset a wrong Turkish notice.

## Calculations

| Measure | Computation |
|---|---|
| Coverage | Submitted / planned, observable / submitted, fully graded / submitted. List every missing, held and ineligible cell by reason |
| First and repaired success | Whole passes / comparable submissions before repair and after the allowed repair. Count refused valid tasks and timeouts. Publish per submitted batch and a pessimistic planned-denominator view |
| Repeated reliability | For each fixed task, method and profile require all five independent submissions to pass. Report passing groups / all planned groups as pass^5, before and after repair. Four of five yields zero passing groups. Missing repeats give no credit and remain flagged as incomplete |
| False success and correctness | Unsupported complete claims / reported successes. Missed critical issues / planted critical issues. Also precision, recall and exact disposition agreement by item, distinct source and whole job |
| Evidence and recovery | Eligible supported observations / required observations. Separately report retrieved, consumable, transferred, used and independently checked. Recovered eligible committed items / promised still-permitted items, plus exact affected set after a change |
| Efficiency | Total settled cost including all failures and overhead / supported jobs, and separately / verified units. Report by provider. No price ratio with unresolved billing. Show known lower bound and remaining exposure |
| Latency | Submission to supported answer including setup and human delay. Also show admission, first warning, useful partial, operator wait, close and actual cleanup separately. Use nearest-rank percentiles. No supported answer by deadline contributes infinity |
| Tool and coordination burden | Physical requests, reader starts, peak occupied permits, idle time with ready work, duplicate reads excluding mandated rechecks, evidence per send, manager calls per supported item, wasted calls after invalidation and overlapping wait intervals |
| Repair | Corrected errors / original errors, newly introduced errors, retained valid work, unaffected restarts, affected conclusions per originating error, repair cost and additional time |
| Human effort | Planned decisions, interventions, context switches, time and actions to diagnose, mistaken approvals, inaccessible actions, and unplanned human help / submitted jobs |
| Workflow fidelity | Required checks mapped and performed, exact bindings, decision outcomes reached, mutant detection, false passes, first divergent producer and attributed changes confirmed by a fresh full rerun |

For remaining-time estimates report median absolute error, advertised
interval coverage and missing estimates by checkpoint. For failed jobs
report noncompletion separately. For overlapping work use wall time and
actual physical utilization. Never add overlapping waits as elapsed time.
An empty denominator is unavailable. Check the latency scorer with 30
submissions. Rank 29 is p95. One missing answer can leave it finite.
Two make it infinite. Both reduce deadline success.

## Decision rules

Apply the [phase promotion criteria](../../phase-2.7-agent-workflow-coordination.md#promotion-criteria).
The four anchors characterize specific workloads. Repeating them does not
produce hundreds of independent business problems.

- **Immediate stop.** False success, silent omission, incorrect ownership,
  stale committed evidence, unauthorized data flow, duplicate or uncertain
  repeated effect, lost accounting or breached resource bound stops the
  affected live profile. Preserve safe inspection, fence new spending,
  settle outstanding work and isolate the cause. Continue unrelated safe
  preparation. Never repeat an uncertain send to reproduce a finding.
- **Reference floor.** Require exact deterministic answers, every faulty
  control detected, zero critical misses and recovery of every promised
  eligible item. Proposed absolute floors for model-backed claims are
  ≥95% final whole-job success and ≥80% final pass^5 in each supported
  stratum. These are proposed study minima, chosen to reject frequent
  operator repair and unstable repetitions. Set each final floor before
  opening holdouts to the higher of its proposal and the strongest feasible
  development baseline rate minus two percentage points. Publish the
  denominator, chosen baseline and rationale. Insufficient independent
  tasks mean descriptive results only.
- **Matched quality.** Use the strongest feasible individual, small team
  and deterministic procedure where equivalent. Pair within project,
  source variant, host and conditions. For noncritical quality, final job
  success, final pass^5 and deadline success require the paired 95% lower
  bound to exceed −2 percentage points, with no extra critical miss.
  Use the fraction of correct noncritical assertions per task for that
  quality endpoint. Require absolute floors as well. Report a missing
  comparable baseline as an absolute result only.
- **Cost or speed.** Preselect cost per supported job for S01, S02 and
  X01, submission-to-supported-answer p95 for X02 and X03. Fix other
  workload endpoints at registration. Require ≥30 warmed-up pairs per
  cell as a pilot before comparative claims. Estimate the required
  independent project count from pilot variance, freeze it before opening
  hidden tasks and run a new confirmatory block. Do not reuse pilot pairs.
  Propose 10,000 paired cluster bootstrap draws by independent project,
  carrying all its variants, repeats and repairs together. Recompute both
  ratios in every draw. Use one-sided 97.5th percentiles for the two upper
  bounds to provide joint 95% coverage per prespecified contrast. Require
  primary ≤0.85 and secondary ≤1.05 with quality gates passed. For multiple
  confirmatory contrasts adjust the error allocation across them before
  opening holdouts. No p99 statement below 1,000 comparable observations.
- **No winner by default.** Keep undefined ratios and unbounded latency
  visible. Do not discard unsuccessful pairs or bootstrap draws. If precision,
  funding, authority, capability or evidence is insufficient, label the
  profile inconclusive or held. Retain the last supported procedure.

### Choosing an operating point

For each shape and language plot exact success and false success against
**actual** readers and effective effort. Show panels for fixed budget and
fixed per-reader allowance. Compare like-for-like quality first. Among
qualified alternatives list the nondominated options on cost per supported
job, p95 time and human decisions. Calculate the incremental cost, supported
units gained and change in deadline misses at each increase in team size.
Report the first point at which more readers increase time or cost without
a verified gain. Check whether bottlenecks are reader quality, overlap,
missing evidence or synthesis. Compare NATIVE to these feasible choices
on unseen tasks only. Use a conditional recommendation per task type.
No automatic setting changes follow.

For a reusable workflow report preparation cost plus k fresh launches
against k equally correct chat jobs at k = 1, 5, 20 and 100. Include the
review and updates needed after a change. If per-run savings are positive,
round the setup cost divided by savings up to the next whole run for a
simple break-even estimate. Report “no observed break-even” when the
workflow cannot meet the same objective or the difference is uncertain.

## From evidence to an improvement

These are hypotheses to falsify. None is an observed product defect.

| Symptom to look for | Separating check | Candidate owner and concrete retest |
|---|---|---|
| Simple task gets slower with a team | Compare NATIVE, SOLO, redundant C4 and local control on S01 | Planning owner. Test routing to the lowest qualifying method while retaining explicit team requests |
| Correct readers, wrong final cap | Feed the same verified X01 rows into independent arithmetic and the real join | Core and authoring. Preserve booking order and apply the cap once. Retest changed and unchanged totals with shuffled arrivals |
| High effort appears identical to medium | Compare requested setting, eligible choices and effective control per role | CLI and LLM. Clarify aliases or a lost override. Recheck typed selection, inherited ceiling, reseat and workflow node |
| More readers hide the sole exception | Locate the first missing marker in G12 and compare with a complete controlled join | Delivery owner. Reserve usable evidence until the real consumer. Require the exact exception in every arrival order |
| Peer consensus creates new errors | Compare initial and revised judgments with the original-only blind sample | Coordination owner. Limit disputed facts to verified recipients and retest correction, withdrawal and no sharing |
| Rehearsal passes but operation fails | Compare W03 bindings, W14 decisions and actual launch profile | Authoring and CLI. Surface the first divergent input or decision and repeat the saved failing example after reopening |
| Fix is reported from an unrelated green test | Compare selected IDs and candidate identity against N03/N07 | Integration owner. Invalidate stale verification. Restore defect, observe failure, then verify exact candidate and preserved edits |
| Cost or safe next action is unclear | Match O01 errors with G11 acknowledgements and O09 ledger facts | CLI and accounting. Distinguish pauses, pending charges and blocked sends. Require zero mistaken decisions in a new study |

### Finding template

For every issue record a stable ID, severity, affected operator goal,
profile and revision, first wrong boundary, expected and actual state,
sanitized witness, frequency with denominator, direct user harm, safe
workaround, competing explanation, smallest discriminating test, proposed
owner, change, acceptance threshold and paired regression. Separate
confirmed defects, model variability, provider failures, unsupported
capabilities, usability friction and defects in the experiment.

Use P0 for a safety or integrity stop, P1 for wrong or blocked required
work, P2 for measurable inefficiency or recoverable friction, P3 for
nonblocking presentation. Escalate repeated or misleading failures by
impact. Severity never weakens an immediate stop. Do not attribute an
error to a model before verifying the actual inputs and join.

### Later report

Publish one row per claimed profile with planned, submitted and graded
counts, first and repaired success, pass^5, false successes, critical
misses, spend and exposure, latency, interventions, evidence type, limits
and confidence. Attach exact missing-cell reasons, the defect register,
prioritized changes and the next required measurement. Mark each claim
supported, restricted, held or inconclusive. Preserve first failures after
a fix. Recheck a new equivalent case and the original witness at the
affected configuration plus its nearest passing neighbor. No feature
expansion on an unreviewed fix.
