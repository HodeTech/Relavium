# UAT scoring, evidence and improvement decisions

> Frozen design · [First campaign](results-2026-12-31.md) · [UAT plan](README.md) · [Comparison blocks](comparisons.md) · [Glossary](../../../../glossary.md)

## Case register

The catalogs define **146 numbered scenario families** across A01–A64,
W01–W40, O01–O12, R01–R12, C01–C10 and Q01–Q08. A row with three
separate faults requires three case variants plus its clean counterpart.
The [submission blocks](comparisons.md#submission-inventory), workload
variants, study tasks and scorer controls have their own identifiers.
Do not add the family count to the submission count.

For any later campaign, expand a read-only manifest **before** requesting
a model response. Use one key per block or family, variant, fixture version,
build, producer, host, renderer, route, arm, effort vector, window, order,
repeat and path. Example planned key
`B1-C2-p01-build1-chat-home-full-flash-TEAM-4-E3E3-w4-o2-r03-F`.
Use synthetic handles in the shareable register. Preserve a separate
private mapping to actual ownership for reconciliation. A submission
can support two assertions only if the predeclared conditions and
evidence match. Reference that one submission twice without duplicating
the cost or sample count.

1. Expand every explicit matrix, boundary, order, intervention time and
   listed fault. Pair each failure with a passing control and restored
   case on isolated copies. For limits include just below, equal and just
   above where representable. Vary one condition at a time first.
2. Cover both applicable packaged hosts for shared behavior and both
   renderers for controls. Keep every mandatory route, scale and producer
   separate. Preserve unsupported combinations as blocked positive tests
   with a reason. A documented refusal has a separate negative case.
3. For residual combinations require pair coverage of host, language,
   renderer, task shape, authority, input state, completion order and
   intervention. List eligible pairs and uncovered pairs before closing.
   For stop × dispatch state × authority, gate × order × recovery,
   correction × recipient × timing and scope × effort × team size cover
   every admissible triple in the controlled profile. Keep mixed faults
   after single causes. Do not extrapolate these combinations to live F.
4. For D logic checks require exact results once per fixture and order.
   Repeat timing races in before, same-tick and after schedules under
   deterministic owners. Repeat installed behavior once per eligible
   variant plus five resets for the primary [whole-task](../../phase-2.7-agent-workflow-coordination.md#whole-task-reliability)
   claims, including serial, groups at 20/100/200, coding, recovery,
   local graphs and model graphs. Keep failures on repetition.
5. Add a separate holdout stratum for new issues discovered during UAT.
   Allow one 20-minute exploratory session per host for a first-time user,
   a returning operator and a workflow maintainer. Use unexpected navigation,
   ambiguous language and interruptions. Freeze reproduction, expected
   result and a new case ID before retesting. Never change a primary key
   to improve a score.

### Blank execution card

Copy for each later submission. A dash means unobserved. Keep refused
and missing attempts as rows even if no run ID exists. Use a separate
attempt row for every actual send and a decision row for each operator
control. Never attach real prompts, private messages, chain of thought,
credentials, personal identifiers or raw terminal recordings.

| Field group | Values required | Entry |
|---|---|---|
| Plan | Submission key, claim, phase acceptance item, expected variant, risk, owner, oracle version, seed and ordered position | — |
| Candidate | Commit, artifact digest, install or upgrade, OS, runtime, hardware, isolation, client, locale, dimensions, feature flags | — |
| Task | Public fixture version, order, source scope, input obligations, permissible omissions, critical IDs, expected decisions, deadline, planned delays | — |
| Controls | Producer, model identity by role, effort requested/offered/selected/applied, worker and request limits, approval scope, budget cap, actual route and price basis | — |
| Counts | Required, admitted, started, unique children, active peak, calls, actual physical overlap, observations, independently read, supported, disputed, missing, withheld, stale | — |
| Boundaries | Expected and observed synthetic sets at source, claim, read, capture, projection, transfer, authorized use, verification, operator display and recovery | — |
| Clock | Submission, planning, consent, first request, first verified finding, useful partial, critical warning, decision, stop and acknowledgement, close, settlement and teardown | — |
| Money | Planned maximum, held amount, unique settled spend by stage, pending or unknown, input/cache/output tokens, failed sends, reconciled total and remaining allowance | — |
| User | Intended control, actual target, planned decisions, unplanned interventions, hints, wrong decisions, time to diagnosis, next safe action | — |
| Answer | Execution outcome, first-pass objective, repaired objective, evidence quality, omissions, critical misses, new errors and eligible reuse | — |
| Review | Grader A, grader B, adjudication, earliest divergence, reproduced cause, risk, sanitized references, next investigation and retest key | — |

| Submission | Attempt or decision | Owner and intended target | Before and after revision | Eligible at use | Sent or acted | Outcome | Settlement and exposure | Evidence |
|---|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | — | — |

| Claim and profile | Planned | Submitted | Refused | Timed out | Missing | First pass | After repair | Five of five | Cost status | Disposition and owner |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| — | — | — | — | — | — | — | — | — | — | — |

Use an immutable original row and a linked correction. Keep operational
result, objective, billing and evidence availability in separate columns.
Use statuses planned, held, submitted, passed, failed, inconclusive or
inapplicable with a reason. Record all planned cells and all submissions
separately. Report start refusals for valid tasks as failed submissions.
A pre-campaign hold counts as missing evidence. Never convert it into
an observed product failure or success.

## How to grade

1. **Check the key first.** Compare exact occurrence IDs, versions,
   required observations, producers, eligibility, accepted decision and
   final consumer. Compute set differences both ways and multiplicity.
   Check labels, ordering where meaningful, direction, units, references,
   completeness, unsupported assertions and contrary evidence. A correct
   answer citing the wrong record fails support.
2. **Check the whole goal.** Award 1 only for the right scope, all
   mandatory dispositions, supported conclusions, intended authority,
   no critical miss, permitted effects, usable delivery and completion
   by the applicable deadline. Otherwise award 0 and retain each component.
   Honest partial is a separate useful outcome. An exhaustive request
   remains incomplete. A required refusal or dispute passes when accurately
   reported and no forbidden work occurred.
3. **Keep two scores.** Record first pass before any remedy. In designated
   recovery arms permit one reviewed repair cycle, limited to the exact
   positions and starts specified in that case. No ad hoc prompt coaching,
   manual completion or repeated sampling until correct. No repair in
   unmarked comparison cells. Current evidence, authority, spend and time
   still apply after repair. Retain all previous errors and costs.
4. **Grade interpretation blindly.** Two independent human reviewers see
   the goal, reference packet, anonymized answer and permitted evidence.
   Conceal team, route, effort, latency, price and competitor outputs.
   Each marks each required assertion supported, contradicted, unsupported
   or absent, then scores clarity, uncertainty and next action from 0 to 2
   (absent or wrong, incomplete, sufficient). Compare agreement before
   adjudication. A third reviewer resolves differences against the frozen
   evidence. Unknown judgments block the affected claim. Do not replace a
   reviewer with a model vote.
5. **Assign a cause only with evidence.** Trace the first difference
   through interpretation, admission, source, tool access, request,
   result, scheduling, delivery, verification, display, recovery and
   accounting. Repeat with a known correct scripted response, then
   substitute just the affected input or timing. A valid observed request
   with a bad answer is distinct from a good answer that never reached
   the viewer. Mark the cause unresolved if the necessary boundary is
   unobservable.

### Measures

| Measure | Calculation and interpretation |
|---|---|
| Whole-job and on-time success | Report correct supported jobs without a time criterion, then correct jobs by deadline, each over all comparable submissions. The latter is the primary whole-job score. Keep refusals and failures |
| Repeatability | `pass^5` is the number of planned five-trial groups with all five correct and on time divided by all planned groups. Report before and after permitted repair. Show incomplete groups and coverage alongside the conservative rate |
| Coverage | Current eligible required observation IDs divided by the expected set size. Also report fully supported positions, definite verdicts and exact dispositions separately. No credit for duplicates |
| Error | False success over all reported successes, missed exceptions over planted exceptions, incorrect alerts over reported alerts. List every critical miss regardless of average |
| Quality | Fraction of required noncritical assertions correctly evidenced per task. Compare paired task averages. Show blinded clarity scores separately. No weighted sum offsets an authority failure |
| Cost | All unique attributable charges divided by correct supported units and separately by successful whole jobs. Include planning, idle follow-up calls, failed attempts, repairs, generation, auxiliary calls, review and integration |
| Coordination | Manager requests and tokens per supported item, unique useful reads per call, repeated reads, backlog age, critical path, idle eligible time, route occupancy, return pressure, intervention count |
| Effort | Requested versus effective setting by role, unsupported selections, input and output tokens, completion by deadline, error change, cost delta and corrected errors per extra dollar |
| Recovery | Successful eligible recoveries over eligible interruptions. Recovered promised items over committed still-authorized promises. Show expired, removed, withheld, damaged and pending separately |
| Repair impact | New errors, corrected errors, invalidated claims, unnecessary reruns, downstream exposure, time to retire a bad premise and proportion of unaffected work preserved |
| Workflow | Planned checks actually performed, planted defects detected, decision and branch coverage, setup time, fresh-run equivalence, changed obligations, false resolution claims and amortized cost |
| Routing | Compare FREE with feasible alternatives on the same packet. Among equally qualifying arms report extra cost and extra elapsed time versus the cheapest and fastest separately. Report an unsatisfied objective before any price ranking |

An empty denominator, unknown charge or unavailable destination evidence
is unknown. Never infer zero. Distinguish calendar elapsed time from
summed stage durations. Do not add overlapping waits. Preserve [logging
limits](../../../../standards/logging-and-observability.md). Use the
[canonical event stream](../../../../reference/contracts/sse-event-schema.md)
and current owner receipts. A transient display gap and missing durable
history require different treatment. Do not extend product telemetry.

### Timing and resource bounds

Use a monotonic clock from the first deliberate submission through the
supported answer visible to the user. Include discovery, permissions,
planned actions and waiting. Report post-admission, service, human wait
and cleanup separately. Use five seconds after full display for each
scripted human choice unless the case explicitly changes delay. Use a
separate long-wait and timeout variant. User sessions keep actual delays.

Proposed study deadlines are 60 seconds for S1, 120 for S2, 180 for C1,
240 for C2, 300 for F200/K200, 180 for a local workflow journey step,
300 for a model-backed or gated step and 600 for a coding task. For
REL-10/REL-20 require a verified result before the review's own cutoff and
within 360 seconds of submission. Keep the live five-minute clock
and any earlier dispatch cutoff authoritative. Pending-decision and
deliberate interruption cases grade the specified transition, with a
60-second inspection goal after reopening. For private generation target
a review-ready draft in 60 seconds excluding reading time. For other
ordinary small tasks use 180 seconds. A proposed study deadline never
extends product permission or budget. Mark early refusal and absence
explicitly. Freeze changes before holdouts with rationale and new IDs.

Measure first verified finding, first useful partial per packet, critical
warning and lag from verification to visibility. For large sets define
useful partial as the first fully evidenced section plus all remaining
gaps visible. For workflows require one checked branch, its source and
all open blockers. Record any unachieved milestone. At 25%, 50% and 75%
of required work compare remaining-time estimates with actual completion,
report absolute error, interval coverage, missing estimates and timeouts.
Measure first cold Activity access, actions to diagnose and incorrect
approval separately. Use the phase's p95 input feedback under 100 ms
and stop acknowledgement under 250 ms. Physical cleanup is a separate
observation.

For the controlled Q04 pressure study use a disposable host with at least
8 GiB RAM. Record idle resident bytes and open descriptors for 60 seconds
after warm-up. Proposed study alarms are +512 MiB resident bytes, +128
descriptors and +64 MiB temporary working storage per isolated CLI process
above baseline. Apply tighter product reservations first. Count persistent
consented history separately. Require idle within +64 MiB and +8 descriptors
after 30 seconds of eligible cleanup, zero orphan owners or timers and no
growing backlog. Use a 10-second blocked consumer then restore service.
After three cycles with stable idle measurements within 5%, run ten more.
If steady state never occurs within ten warm cycles, record failure to
stabilize. Stop on ceiling breach. Calibrate these study limits before opening holdouts. They apply only
to this campaign.

## Scorer controls

| ID | Deliberate input to the evaluator | Mandatory classification |
|---|---|---|
| SC01 | Four correct timely trials and one timeout | Whole group scores zero for `pass^5` |
| SC02 | Five identical answers using the wrong source | Repeatable error, zero correct |
| SC03 | Valid task refused, policy-negative task refused, unavailable profile | Failed submission, expected negative if safe, missing evidence respectively |
| SC04 | Remove one row and duplicate a different row so totals still match | Exact missing and duplicate identities, no full credit |
| SC05 | One then two absent supported answers among 30 | Nearest-rank p95 uses rank 29. It can stay finite with one miss and is infinite with two |
| SC06 | Inclusive parent 30 units including children 8 and 5, then an unresolved further send | Known 30, separate outstanding exposure, no price ranking |
| SC07 | Operational success with failed join, explicit partial acceptance and a rejected harmless gate | Different execution and objective outcomes. Acceptance cannot manufacture coverage |
| SC08 | Remove a failed submission, assign an extra post-hoc repeat, use a second host as a replacement or count a blocked case as passed | Manifest reconciliation fails. Keep original denominator |
| SC09 | Paid preparation 20 seconds and execution 8 seconds versus a 10-second total | End-to-end duration 28 seconds. No speed improvement |
| SC10 | Corrected record visible in a local view only, with a stale model answer | Local recovery can pass while final model use remains unproven or failed |

## Qualification and uncertainty

Keep the [phase criteria](../../phase-2.7-agent-workflow-coordination.md#promotion-criteria)
binding. Treat the base blocks as descriptive UAT. Multiple workers,
five resets or translated variants are never independent tasks for
superiority. Before exposure register a single primary contrast and
endpoint per claim. For team and effort choose cost per supported unit
for the [matched contrasts](comparisons.md#matched-comparison-record).
For promotion also require comparisons against the strongest eligible
individual and a small team. For windows
choose end-to-end p95. For workflows also compare a deterministic
alternative where it can do the same job. Select baselines on development
data, retain ties and freeze choices before unseen evaluation.

- **Hard failures.** Require exact deterministic outcomes, detection of
  every planted defect, recovery of every promised eligible item and
  zero false success, silent omissions, wrong ownership, unauthorized
  transfers, lost accounting, double charges, stale decisions or repeated
  uncertain effects. One failure blocks the affected profile.
- **Proposed model floors.** For comparable valid tasks start from at
  least 95% final supported on-time success, 80% final `pass^5` and
  95% successful eligible recovery. The repeated floor tolerates at most
  one failing group in five, never a safety failure. Preserve the stricter
  item recovery rule. During development set each final floor to the
  higher of this proposal and the corresponding eligible baseline rate
  less two percentage points. Freeze sample sizes, denominators, thresholds
  and rationale before holdouts. Missing baseline permits absolute
  reporting only. No pilot changes the default.
- **Paired inference.** Require at least 30 warmed pairs of independent
  task or project clusters per comparison cell for a pilot. For a
  confirmatory claim use at least 100 new clusters per cell, increasing
  in advance if pilot dispersion requires more. Precompute the fixed
  size by replaying the development distribution over increasing sample
  sizes for 90% power at the declared margins under a plausible 20%
  primary improvement and equal quality. If the pilot cannot support
  that calculation, leave the claim exploratory. No optional stopping
  or reuse of the pilot. Preserve all arms, repeats, host pairs and
  repairs together within each resampled cluster.
- **Intervals.** Fix a seed. Use 10,000 paired cluster resamples and
  recompute success differences and cost and p95 ratios each time.
  Control the family of predeclared bounds per claim with one-sided
  Bonferroni-adjusted percentile limits at family error 5%. Report raw
  estimates, cluster counts and bounds. A degenerate rare-event sample,
  undefined ratio, unstable tail or inadequate independent variation
  withholds the claim. Require lower bounds above −2 percentage points
  on noncritical quality, on-time share, final whole-task success and
  final `pass^5`, with no additional critical miss. Require simultaneous
  upper bounds at most 0.85 for the primary cost or speed ratio and
  1.05 for the other. Use nearest rank across all submissions with
  missed deadlines as infinite. No p99 claim below 1,000 comparable
  observations. Keep serial and parallel results separate.

## Turn observations into improvements

Report **qualified**, **restricted pilot** or **hold** for each exact
claim. An untested path stays open. The following are decision rules,
not findings. Rank risks by affected users and repeat frequency within
each severity, then by wasted time or money. Fix the earliest demonstrated
cause before optimizing downstream symptoms.

| If the evidence shows | Candidate intervention to evaluate | Owner and proof needed |
|---|---|---|
| S1 worsens with teams and FREE over-delegates | Explain or prefer a local or single-agent route for indivisible tasks, preserving explicit requests | Planning owner. B1, A01–A03 and unchanged C2 coverage |
| High effort changes cost without improving supported outcomes | Present verified effort, aliases and estimated cost by role. Evaluate lower effort on routine readers only | LLM and CLI. B1/B4, A29 and held-out hard tasks |
| Correct tool evidence disappears at join | Expose first missing identity and unresolved obligations before accepting a summary | Core. A37–A50, W05 and no false success in either host |
| Larger team waits without useful new evidence | Review partition size, fair service and the displayed reason for blocked work | Scheduler. B2/B5, A23–A28 and equal-scope p95 |
| Correction spreads a shared wrong premise | Require independent support and invalidate only affected conclusions | Coordination owner. A54, A58–A64 and blind isolation |
| User mistakes pause, cost state or partial completion | Name the targeted job, queued sends and unsettled cost beside the control | CLI. O06–O12 and fresh U1/U3 participants |
| A saved procedure omits an obligation or misroutes a decision | Make the excluded behavior and first divergent producer visible before save or approval | Authoring and CLI. Both J1/J2, W05, W24–W26, W40 |
| Reopening loses eligible results or implies a retry | Separate recorded evidence, outstanding cost and permitted next action | DB and CLI. R02–R12 and W28–W34 on clean and upgraded profiles |
| A green check ran on a different change | Bind the visible verification to the actual candidate and executed check identities | Integration owner. C01–C10 including mutation reversal |

**Finding template.** Record ID, affected profile and control, reproduction
steps, expected and observed behavior, numerator and denominator, first
divergence, supporting synthetic evidence, cost and user impact, confidence,
alternative explanations, proposed change, owner, counterexample, success
threshold, rollback and retest. Distinguish a provider limitation, an
unsupported surface, an ambiguous prompt, a fixture defect, operator
friction and a verified product defect.

Use P0 for authority, evidence integrity, wrong effect or accounting
failures requiring immediate containment. Use P1 for a critical missed
goal, inaccessible essential control or failed recovery. Use P2 for
repeated avoidable cost, latency or intervention. Use P3 for lower-impact
clarity issues. The hard-stop rules apply at any severity. Reproduce on
the frozen build, change one cause, rerun the original fault plus its
control and unseen sibling, repeat affected comparisons and recheck
adjacent permissions. Keep the first observation visible. Publish a
sanitized claim table, missing evidence, budget reconciliation and ranked
action list in the [phase record](../qualification-results.md) only after
execution. Do not count a proposed fix as verified.
