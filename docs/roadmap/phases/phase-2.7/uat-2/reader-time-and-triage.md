# Reader deadlines and engineering triage

> Development study · 2027-01-01 · Local package on Darwin arm64 · Qualification open

The installed pilot reached 200 verified positions on each host.
Keep the four-reader concurrency limit and explicit approval for
extra time. Timeouts, transport loss and a wrong verdict still
occurred. Use deterministic checks for quantities and revisions.
In the shared engineering exercise a solo reader at medium effort
got all three versions right. The 17-agent high-effort group got
one right. The same cases and the small sample limit that comparison.

## Which clock stopped the reader?

The [previous pair of 200-position trials](recovery-and-dispatch.md#decision-on-large-groups)
ran out of time on individual readers despite a large remaining group
budget. Making every future wave reserve ten seconds would prevent a
large review from starting. [ADR-0307](../../../../decisions/0307-budget-extra-reader-time-at-claim.md)
allows the host to offer a bounded range. The [contract](../../../../reference/contracts/delegation-io.md)
owns the scheduling rule. The default remains fixed.

The pilot has four resident readers, a five-minute group deadline
and a ten-second close reserve. Set ten seconds per reader at 20
and 100 positions. At 200, approve a range from five to ten seconds.
The claim sets one limit for both calls and their processing. Keep
the limit in Activity while running and on the claimed event in
attempt history while the live review is available. A spending hold before dispatch can suspend an
individual timer. It cannot extend the group deadline.

### Regression checks

1. A 6,200 ms response outlasts a fixed five-second offer. The
   explicitly extended offer accepts it when there is enough time.
2. Synchronous processing can delay a timer callback past the
   second provider response. An answer received at expiry must
   leave a gap even if the callback has yet to run. Retain both
   charged requests and all five physical observations.
3. Subtracting a fractional start from its deadline can round down.
   Use 3,192.013 ms and 6,384.007 ms as clock origins for the two
   limits. Both tests reproduced the false completion. Compare with
   the absolute boundary at dispatch, holds and return. Check the
   Activity history on both expired attempts.

## Package under test

Build a clean private package from `bcfb0e91c`. Its SHA-256 is
`ffc78b027988bf55e118d356f188cc7f982bf85f320b9800b1bee5a417532c82`.
Use the [existing package procedure](../implementation-plan.md) with
the recorded native inputs from run 53130999491. All 177 consumer
checks, ten smoke cases and [16 isolated installed controls](evidence/window-installed.jsonl)
passed. Check all 423 files before each case and after the suite.
The earlier build at `1a00903e3` passed the controlled suite too.
It missed the fractional boundary. No live call used that archive.

| Installed 200, scripted | First try, seconds | Reader requests | Successful reads | Current observations |
|---|---:|---:|---:|---:|
| Standalone | 30.803 | 400 | 1,000 | 1,000 |
| Standalone with repair | 31.632 | 402 | 1,004 | 1,000 |
| Home | 31.351 | 400 | 1,000 | 1,000 |
| Home with repair | 30.580 | 402 | 1,004 | 1,000 |

The clocks start at confirmation. Standalone and Home are independent
installed owners with injected host input. This is the opt-in release
pilot. It rotates through assignments, with one pinned read of five
originals and a second request for the answer. Each ten positions
include one independent recheck. The comparison at six also requires
a separate parent check. Verify the actual child identities, report,
individual evidence, costs and scope on the local store. In these scripted controls each Home
opening costs 350 synthetic microcents. In live sessions the scripted
opening costs 450. Exclude the opening from all live totals.

## Live reader cohorts

Keep each inventory separate. Require the 16 dry host checks and
the parent comparison before opening a larger review. Require a
fresh successful twenty in each host before 100, then all six
checks at 100 positions before 200. Check package identity before
and after successful trials. A failure stops the series. Retain
the original reservation and never repeat the affected request.

Use DeepSeek Flash with reasoning off. The two owners within a
cohort use matched inventories in separate sessions. Inputs change
between cohorts. Count assignments separately from simultaneous
readers. At 200, twenty sections each have one source and eight
comparisons. One comparison in each section also requires a recheck.
For section `s` starting at zero, change the second of five readings
on comparison `1 + (5 × s mod 8)`. In a repair use multiplier three
and withhold the fifth read on the first comparison of section zero
once. The table gives the version and base → changed value in ms
for each live release fixture. A dash means no such live case.

| Cohort | Subject suffixes | Clean | Repair | Stop |
|---|---|---|---|---|
| 1 | c–k | v71 83 → 47 | — | — |
| 2 | p–x | v81 67 → 42 | — | — |
| 3 | e–m | v91 61 → 39 | v92 16 → 51 | v93 87 → 54 |
| 4 | k–s | v101 97 → 64 | v102 31 → 59 | — |
| 5 | b–j | — | v112 12 → 48 | v113 88 → 59 |
| 6 | m–u | — | v42 10 → 90 | — |
| 7 | h–p | — | v122 95 → 37 | — |

In cohorts 1 and 2 the standalone twenty passed. Home stopped with
two and five verified positions respectively. The first transport
failure lacked a specific error code. The next was ECONNRESET.
Each left one unknown request and a hold of 184,321 microcents.
Both had over 292 seconds left on the group clock. No reader
timeout was observed. The two stopped runs have 10 and 13 priced
requests respectively. A provider receipt is still needed to
resolve each outstanding charge.

For cohort 3, use fresh values and versions. Run Home first at
twenty and allow 25 seconds before each twenty. Home passed in
17.799 s and standalone in 17.370 s. The order, spacing and
records changed together. This cannot identify a cause for the
connection resets. Keep the scripted controls separate from live
observations.

### One hundred positions

Use the [live reader ledger](evidence/window-readers.jsonl) to compare
the initial and final counts, at the same precision and on the same
package. Times are seconds after confirmation. Cost is local microcents.

| Host and case | Supported before → after | Physical reads | Current observations | Live calls | Seconds | Cost |
|---|---:|---:|---:|---:|---:|---:|
| Standalone clean | 100 → 100 | 500 | 500 | 200 | 65.420 | 1,119,960 |
| Home clean | 100 → 100 | 500 | 500 | 200 | 77.644 | 971,807 |
| Standalone repair | 98 → 100 | 504 | 500 | 202 | 71.562 | 1,168,789 |
| Home repair | 98 → 100 | 504 | 500 | 202 | 83.138 | 981,489 |
| Standalone stop | 6 → 6 | 30 | 30 | 12 | 6.664 | 69,294 |
| Home stop | 6 → 6 | 30 | 30 | 12 | 8.315 | 60,859 |

Fail the fifth read on a position whose difference requires
independent confirmation. The initial 99 attempts collected 494
readings but supported only 490. The owner separately approves a
replacement and its dependent recheck. Both hosts reached 101
attempts. The four superseded reads remain in the physical count.

For the stop, pause starts after at least two verified positions,
drain admitted work, then stop. Reopen twice and inspect each stored
observation, revision, difference and missing recheck. Both reports
stayed incomplete and the costs did not change. This covers a
controlled drain and historical inspection. It does not demonstrate
recovery from an abrupt process kill.

### Two hundred positions

Cohort 3 completed the standalone review in 153.173 s. Home
verified 31 positions in 35 starts, stopped and retained a hold
of 184,321 microcents. Sixty-nine responses had HTTP status 200,
but only 68 priced calls totaling 330,221 microcents were
confirmed. Transport status does not establish settled usage.
Assignment 32 was claimed at 35,564 ms. Its last token was logged
at 44,542 ms and the ten-second timeout fired at 46,549 ms.
No final accounting record arrived before cancellation. The
group still had over 251 seconds. A busy machine was observed
near the failure. Aggregate system load cannot distinguish storage,
local work, transport and scheduling delays on this request.

Cohort 4 uses new inputs on the same installed bytes. Keep the
cohort 3 comparison, twenties, six 100-position checks and complete
standalone review as prerequisites. Verify all ten prerequisite
rows plus standalone 200 and the stopped Home receipt before
admission. Run all sixteen dry cases again. The fresh Home clean
review succeeded in 203.577 s. Leave the interrupted cost unresolved.

| Complete review | Calls | Observations | Median ms | p95 ms | Max ms | Microcents |
|---|---:|---:|---:|---:|---:|---:|
| Standalone | 400 | 1,000 | 2,938 | 3,887 | 5,110 | 2,132,790 |
| Home | 400 | 1,000 | 3,950 | 5,823 | 7,169 | 2,315,200 |

Percentiles are nearest ranks from claim through release. This
includes local work and cleanup. Neither clean review paused.
A conservative interval from registration through join alone took
over 5,400 ms for 13 Home readers, with a maximum of 7,092 ms.
All 200 readers in each clean review received the approved
10,000 ms maximum. This shows why spare time matters for this
workload. The controlled tests exercise narrower allocations.
One passing run per host cannot establish a success rate.

### Interrupted and missing reads at 200

A standalone repair in cohort 4 stopped at 164 verified positions.
It had 335 priced calls and one unresolved request. The transport
reported ECONNRESET about 1,701 ms after sending on a connection
used 87 times. No local timeout was recorded for that request.
Keep the 184,321 microcent hold. A single observation cannot
establish the cause of a reset.

Cohort 5 follows separate fresh dry checks. Check the earlier
comparison, 20 and 100 records again, then both completed 200
reviews and the retained failed charges. Start with controlled
stops. Both hosts verified six positions, retained 30 observations
and left 194 positions unsupported. Each inspection was repeated
twice without another model request. Standalone used 12 calls in
6.626 s for 58,002 microcents. Home used 12 in 6.721 s for 69,294.

The Home repair in cohort 5 encountered two faults. Alongside the
deliberately missing fifth read, the owner rejected a model verdict
on another position. The 190 attempts produced 949 physical readings,
940 current observations and 188 verified positions. All 380 calls
were priced at a total of 2,199,080 microcents. The host withheld
repair because the approved single replacement could not address
both problems. Keep this failure separate from transport loss.
Multiple independent gaps need their own bounded review.

In cohort 6 the standalone repair succeeded. Home stopped after 151
verified positions with 311 priced calls, costing 1,512,569 microcents.
One unknown request retains a 184,321 microcent hold. Reader 153
started at 144,353 ms. Its first request recorded a last token at
146,205 ms and usage at 148,610 ms. Its second request started at
150,655 ms. The last token was observed at 154,756 ms, already past
expiry. The timer ran 13 ms later. Compare this with cohort 3, where
the final token was observed before expiry. Neither of the two timed-out readers had a
final usage record in time. All 312 HTTP responses in the cohort 6
Home trial had status 200. Do not treat those as 312 priced calls.

Cohort 7 tested only Home on a fresh inventory after sixteen
isolated preflight checks. A pre-dispatch check initially expected
345 priced calls in the earlier standalone failure. Correct the
copied count to the recorded 335 before opening a reservation.
The driver sampled the event loop at 25 ms resolution from process
setup through exit. Across 593 observations, p95 was
1,021 ms, p99 was 1,456 ms and the maximum was
4,081 ms. The one-minute system load sampled at startup
and every ten seconds ranged from 11.54 to
22.32 on 18 logical processors. These samples
include setup and inspection. They cannot attribute the earlier
failure to a particular component.

Registration to join alone exceeded 5,400 ms for twelve attempts
and reached 8,301 ms. No deadline or concurrency change was made
between these inventories. Profile work on the main thread before
increasing the ceiling or admitting more concurrent requests.

Compare the successful standalone repair in cohort 6 with Home
in cohort 7. The inputs differ, so avoid ranking host speed from
this pair. Both owners first admitted 199 attempts and
verified 198 positions with 990 current readings out of 994.
Inspect the missing fifth read, authorize the replacement and
check the separate recheck. Both owners finished with 201 attempts,
1,004 physical readings and 1,000 current observations. Four new
calls were needed in each host. Times include the first pass.

| Host | Initial seconds | Final seconds | Calls | Incremental microcents | Total microcents |
|---|---:|---:|---:|---:|---:|
| Standalone | 146.286 | 150.514 | 402 | 23,158 | 2,326,989 |
| Home | 204.405 | 209.093 | 402 | 23,158 | 2,326,389 |

### Isolating local work

Follow the [earlier profiling procedure](recovery-and-dispatch.md#local-work-and-the-next-package)
on the same installed archive as the live work. Run the clean case
using the cohort 7 suffixes with version v121, base 55 and changed
value 45. Script two responses per position and refuse remote fetches.
Keep the native resolver, read-only OS store, original evidence checks,
workspace and catalog checks. Record only counts and elapsed times.
The [five offline profiles](evidence/window-local.jsonl) completed
with no observed HTTP traffic. These are separate from live usage.

| Timing sample | Positions | Elapsed ms | Store reads | Time inside store wrapper ms |
|---|---:|---:|---:|---:|
| Standalone | 20 | 10,982 | 6,957 | 4,746 |
| Home | 20 | 16,432 | 9,236 | 7,700 |
| Home | 100 | 73,259 | 46,068 | 34,101 |

From confirmation through completion at 100, 46.5% of elapsed time
was inside the local store wrapper. Count synchronous store calls
inside named resolver methods separately on another pair of twenties.
Connection verification accounted for 4,618 reads in each. The
`hasKey` path accounted for 20 in standalone and 2,299 in Home.
The 2,279 additional reads match the entire difference in total count.
There were 2,319 other reads in each sample. This comparison does
not isolate individual call sites, rendering cost or provider latency.

Before consolidating any repeated check, trace the Home send guard
and parent account changes at a single dispatch boundary. Verify
withdrawal between two callbacks, including replacement of a key by
a different valid one. A yes/no availability check cannot establish
identity. Keep independent account checks fresh and avoid caching
credentials. These measurements do not justify extending a deadline.

## Blinded receipt checks

The [previous calibration](recovery-and-dispatch.md#fresh-grader-calibration)
exposed a false acceptance of prose. Seal a [new rubric and 24 records](../../../../../tools/coordination-controls/receipt-calibration.mjs)
before shuffling. Check the plan digest offline. Give both judges
the same records in fresh one-node Relavium workflows with a
768-token limit. Hide the label, expected answer, other vote and
mutation. Test five valid records including one refusal, and 19
invalid records. Keep [every vote](evidence/receipt-raters.jsonl).

| Judge | Correct | False acceptance | False rejection | Cost in microcents |
|---|---:|---:|---:|---:|
| Flash off | 22/24 | 2 | 0 | 85,905 |
| Haiku 4.5 native | 20/24 | 1 | 3 | 1,111,400 |

Flash accepted an extra field and a prose preamble. Haiku accepted a
refusal that retained a copy and rejected a valid boundary, reordered
fields and a valid retry. The six errors were on different records.
Requiring agreement would send six to review, including three valid
records. The 18 agreements were correct in this small challenge.

Use the deterministic contract for these checks. A vote cannot
overrule a known format, permission, time or evidence violation.
Validate the original numeric tokens, including escaped duplicate
keys in the enclosing object. Additional local mutations cover
fractions that round to integers and sparse attempt arrays. They
were added after live grading and do not change the sealed 24.
This validator is specific to this exercise. No general-purpose
production grader was enabled.

## Engineering triage design

Run the [same twelve decisions](../../../../../tools/coordination-controls/engineering-triage.mjs)
from the [engineering project themes](engineering-projects.md) in
three versions. The original includes an early read and missing
template. Remove publication order in the second version. The early
read becomes unprovable, even though the packaging fault is still
visible. In the third, restore the correct publish order and
template and change the durable migration boundary from 100 to
200 rows. An unchanged answer on that boundary is incorrect.

Use a solo reader or four successive panels of three investigators
and a lead each, followed by one coordinator. The 17-agent workflow
has up to three concurrent investigators. Workers see their one
case. Leads see the reports of their own group. The coordinator
sees the four lead summaries. Two counts implement a routing
exercise. A gap calls for more evidence, and a blocker means the
given action needs attention under the exercise rules. Neither count
is a count of distinct software defects.

Score each case by exact action and count. Score summaries separately.
Show each proposed finding to the simulated owner. Script a decline
for the redacted case and approve the two other versions only if all
results and transfers match. Reject even one wrong result, including
a wrong count hidden by two correct summaries. Verify delivery of
the twelve proposed findings on approval and a null report on
refusal. In the triage ledgers, `delivered: true` means the final
report matched the owner's decision, including `null` after refusal.
Use `observed` to determine the decision. Readers had
no tools or working tree access in this exercise. It does not
qualify edits, interrupted writes, rollback or the full N matrix.

The [engine controls](../../../../../tools/coordination-controls/engineering-triage.test.mjs)
verify the actual provider request, effort, model, cap, evidence
isolation, order, handoff, preview and disposition. Keep the same
8,192-token ceiling per actor. A Flash-only comparison varies
effort. In the mixed arm only the four leads and final coordinator
use Haiku. There is one assignment for each combination per version.
These are paired diagnostics. The three versions share ten cases.
They cannot support an inference of independent replications.

### Measured decisions

The [24 live runs](evidence/engineering-triage.jsonl) had 168 priced
calls. A case is correct only when both the action and the count
match. Each version has twelve cases. For teams, an exact run must
also get all four intermediate summaries and the final summary right.
The owner must see the report, and a refusal must withhold it.
An invalid response has no case score. Time and cost span all three
versions per row. Mixed uses Flash off on the twelve investigations.

| Team and Flash effort | Original | Redacted | Corrected | Exact runs / 3 | Calls | Seconds | Microcents |
|---|---:|---:|---:|---:|---:|---:|---:|
| Solo off | 5 | invalid | 3 | 0 | 3 | 2.674 | 63,750 |
| Solo low | 12 | 11 | 12 | 2 | 3 | 39.784 | 721,515 |
| Solo medium | 12 | 12 | 12 | 3 | 3 | 73.496 | 1,195,467 |
| Solo high | 12 | 12 | invalid | 2 | 3 | 80.522 | 1,208,019 |
| Solo max | invalid | invalid | 12 | 1 | 3 | 90.175 | 1,411,095 |
| 17 Flash off | 5 | 6 | 4 | 0 | 51 | 15.952 | 140,685 |
| 12 Flash and 5 Haiku | 4 | 5 | 4 | 0 | 51 | 20.802 | 682,955 |
| 17 Flash high | 11 | 10 | 12 | 1 | 51 | 144.534 | 2,591,325 |

Twenty runs delivered reviewable results. Nine were exact, of which
two correctly followed a scripted refusal. None of the eleven
inexact reports was accepted. In the original high-effort panel N07
recognized two stale approvals but chose `clear`. The continuity lead
reported zero blockers instead of one. The coordinator reported
eight instead of nine. For this case and both high-effort four-reader
series the ledger retains the selected N07 action and count. It also
retains both summaries for the original 17-agent error.
Adding a stronger summarizer alone would still leave the incorrect
original in the report. Score upstream errors even if they cancel.

Four single-agent outputs failed validation before any decision.
Three recorded 8,192 output tokens. One recorded only 103.
Do not infer the provider stop reason from these counts.

### Does a higher ceiling help?

Keep a new version of the corrected case fixed at Flash max.
Change the requested revision to 72, the parcel ID examples,
the migration to 500 rows with 200 committed, and the project
limit to seven. The [three separate submissions](evidence/triage-limits.jsonl)
used the same input string values. Only the requested cap varies
in the workflow. The 8,192 trial failed validation. The next two
delivered all twelve answers correctly.

| Cap | Recorded output tokens | Seconds | Microcents |
|---|---:|---:|---:|
| 8,192 | 8,192 | 33.320 | 504,900 |
| 16,384 | 13,685 | 56.253 | 825,072 |
| 32,768 | 7,052 | 27.657 | 427,092 |

Provider sampling and caching vary across requests. Keep explicit
cost review, compare prompt size and inspect validation errors
before changing a default. This exercise cannot identify a universal
cap or a causal effect of the advertised effort setting.

### Four investigators and a computed summary

Assign three cases to each investigator. Each sees the original case
records assigned to it, with a shared reminder to distinguish actions
from counts and leave missing evidence unresolved. Limit execution to
three simultaneous requests. Derive the totals from the actual results
in a Relavium transform. Check both the ordered join and the computed
summary independently. Present the full report for the same simulated
decision as above. Retain [all twelve runs](evidence/triage-four.jsonl).

| Flash effort | Original | Redacted | Corrected | Exact runs / 3 | Calls | Seconds | Microcents |
|---|---:|---:|---:|---:|---:|---:|---:|
| Off | 5 | 5 | 3 | 0 | 12 | 3.797 | 73,450 |
| Low | 12 | 11 | 12 | 2 | 12 | 44.294 | 1,422,025 |
| Medium | invalid | 12 | invalid | 1 | 12 | 89.764 | 2,388,199 |
| High | 11 | 11 | 11 | 0 | 12 | 59.017 | 2,018,037 |

The four low-effort investigators matched the solo low-effort scores
but took longer and cost more. On the redacted N02 both reported
`both` with a count of two. Only the packaging fault was proven.
The expected response was `gap` with a count of one.
High effort reproduced the same N07 action error in
all three versions. These trials changed grouping, prompts and
aggregation together. They cannot isolate team size. There were two
validation failures at medium. The ledger sums provider tokens across
all four nodes. Each cap applies to one node.

### Clarifying what each approval means

In the high-effort four-reader trial, `clear` could be read as a
command to discard the approvals. It meant that all existing
approvals remained usable. Define each option in the N07 question.
A `refresh` requires a new review. An `overwrite` writes despite
changes. Keep the same evidence, other questions, team, expected
actions and decision policy. Check the three new input digests
separately from those of the original trial.

The [three follow-up runs](evidence/triage-labels.jsonl) returned
12/12 each. The middle report was correctly withheld. Twelve calls
took 64.658 seconds in total and cost 1,684,895 microcents.
Use explicit consequences in future approval prompts. These shared
cases cannot establish why a particular reader chose an option.
The local revision check must still enforce the decision.

## Reviewed engineering candidates

Use fresh disposable copies of the two [strict TypeScript workspaces](after-merge.md)
from the earlier local controls. Run a separate integration check
for the combined N01/N03 and N04/N06 defects. It also exercises
the N07 revision refusal. The initial read uses three read-only
Relavium filesystem capabilities. The root uses its own editor
and the [integration review](../../../../reference/cli/chat-session.md#integration-review-in-an-enabled-pilot).
An isolated fixture owner supplies the permitted candidate revisions
and the decisions. Each candidate has three files. A vote can exclude
a candidate from the rehearsal. Only the fixture owner can admit it.

- **ParcelDesk.** Preserve the exact ID through queue, editor,
  summary, bulk and nightly consumers. Reject absent and empty
  IDs. Check revision order and the same ID in two depots. Include
  leading zeros and an ID beyond the safe integer range.
- **CueRoom.** Check default and broadcast validation across the
  gap and duration boundaries. Include the dynamic batch entry,
  migration, CLI and export. Verify that a locked B cannot move.
  On the ordinary inputs allow only B to move to 1,000 ms and
  keep D blocked. Compare the original input before and after.

Bind source, proposed bytes, file mode and ownership, the unaffected
file inventory, index diff and starting revision. Observe a competing
recommendation on the second file and duplicate evidence. Exercise
each path in a separate copy.

1. Compile and establish three failing check IDs plus the unrelated
   failure. Stop before editing in the diagnosis copy.
2. Deny the second file after the first succeeds. Preserve the first
   effect, reject the third and reject dependent verification.
3. Change the reviewed file and restore its bytes. The controlled
   editor reports the intervening revision. Refuse the old approval
   even with the same content digest.
4. In a positive control, prepare and publish three changes with
   the local native editor in the approved order. Check the before
   and after bytes and metadata at each step. Run the pinned compiler
   and independent consumer checks. Keep all unrelated tracked,
   staged and untracked inputs. In another copy restore the defect
   and require the three failures again. Reapply the candidate and
   check the same three IDs. The unrelated failure must persist.

Present actual and candidate implementations in alternating A/B
order. Require the selected letter and the exact value of a
consumer example for each file, then the joint selection and
a cross-file result. Use one request for the solo version and
four separate workflow nodes for the panel. Each of Flash off
and Haiku native sees both versions. Require exact results on
all four tasks from all four arms before testing the reviewed
candidate in a new local copy. The models receive only synthetic
fixture material. No proposed code from a model is executed.

This checks a constrained choice between known revisions. It does
not measure open-ended patch generation. The test owner runs the
verification harness in a temporary directory on the same host.
The exercise does not certify a separate OS sandbox, command
authorization, undo, a filesystem change monitor or a public
integration feature in the ordinary CLI.

### Candidate results

Preserve the [joint review and later audit](evidence/candidate-controls.jsonl)
and the [separate decisions](evidence/candidate-decisions.jsonl).
Three completed ParcelDesk reviews selected all individual files
correctly and failed the combined question. That question needed
both the correct sequence of file versions and four distinct IDs.
The Flash four-node workflow failed output validation. It started
four nodes, recorded three priced calls and reported one unknown.
Keep the 9,200,000 microcent ceiling for the workflow separate
from its 19,590 priced microcents. Do not assign that ceiling as a
charge. The initial CueRoom block never started.

For the next decision, use new probes, stable choice labels and
separate the cross-file test from file selection. Move Flash to low,
keep Haiku native and run four readers with width one to minimize
outstanding siblings during a validation failure. Simulate a
reviewer's disagreement on a different file in the integration
host. Attribute the following marks to this specific task design.

| Candidate | Flash one / four | Haiku one / four | Calls | Cost in microcents | Observed gate |
|---|---|---|---:|---:|---|
| ParcelDesk | 4/4 and 4/4 | 4/4 and 4/4 | 10 | 458,855 | Accepted for a new disposable copy |
| CueRoom | 4/4 and 4/4 | 2/4 and 2/4 | 10 | 577,720 | Withheld |

In ParcelDesk the approved three-file change passed the identity,
missing ID and depot-scope checks. All three failed on reintroduction
and passed on restoration. The staged edit, untracked input and
unrelated failure remained. CueRoom passed the separate scripted
positive control, including batch, migration and locked preview.
Haiku missed the default 600 ms boundary in both arms. Solo also
missed the broadcast 80 ms exception. The four-reader arm gave an
incorrect independent answer. Do not equate the passing local
control with a passing agent decision.

A new audit compared compiled executions from CueRoom with explicit
reference values. Check a standard 80/600 and broadcast 80/601 in
batch, standard 80/600 and 79/601 in migration, then locked positions
at 975 and 1,060 against a previous end at 920. The initial local
batch probe used 81/600 and failed to discriminate. Correct the
fixture before dispatch. Reverse the order of the releases between
tables. All four arms selected the correct release for each table.
Haiku alone miscounted the preview and total errors, reporting zero
and four instead of one and three. Exact score 14/16. The review
continues to withhold the candidate. Keep executed acceptance tests
as the authority for mechanical outcomes.

## Usage in this study

Count one submission per host session or workflow, including failed
attempts and expected refusals. For the two candidate projects count
each of the four arms separately. Include priced calls from incomplete
runs. Exclude the 6,750 synthetic microcents from fifteen Home starts,
offline controls and the [earlier study](recovery-and-dispatch.md#reconcile-the-evidence).

| Trial | Submissions | Priced calls | Microcents |
|---|---:|---:|---:|
| Installed readers | 28 | 3,775 | 20,719,905 |
| Receipt judges | 48 | 48 | 1,197,305 |
| Solo and 17-agent investigations | 24 | 168 | 8,014,811 |
| Four investigators | 12 | 48 | 5,901,711 |
| Explicit approval meanings | 3 | 12 | 1,684,895 |
| Output limits | 3 | 3 | 1,757,064 |
| Candidate decisions | 8 | 20 | 1,036,575 |
| Joint selection and audit | 8 | 19 | 970,941 |
| Total | 134 | 4,093 | 41,283,207 |

The provider totals are local estimates. Five reader calls lack
final usage, with 921,605 microcents held. The additional unmatched
candidate call belongs to a workflow with a 9,200,000 microcent
ceiling. Keep that entire ceiling separate. None of these unknowns
is recorded as a zero-cost completion or included in priced calls.
Retain the failed requests without replay as authorized by the owner.

## Local verification

Run `node --test tools/coordination-controls/*.test.mjs` for the
offline controls, including graph and input digests, the full host
matrix and recorded costs. These checks use saved observations.
They cannot reconstruct an unrecorded provider response. Use
`node --test tools/ci/markdown-links.test.mjs tools/ci/skill-parity.test.mjs`
to check navigation and guide parity.

All 88 coordination checks and 15 navigation and parity checks passed.
A separate local exercise changed one saved record at a time in
disposable copies. The checks rejected all 15 variants. They covered
missing comparison evidence, a false pass flag, out-of-order cohorts,
a second unresolved dispute after repair, excess time, contradictory
delivery and approval states, missing content identity and charges.
The unmodified data passed before and after.
The local CLI selection passed 513 tests and skipped 21. The
installed controls above ran separately. CLI and tools type checks,
test isolation, dependency and import restrictions passed. This
does not attest hosted CI or the full cross-platform suite.

## Decisions for subsequent work

1. **Retain the approval boundary.** For revision-sensitive work,
   compare the actual scoped revision at use. A model recommendation
   cannot restore permission, even when two versions contain the
   same bytes. Keep a change and restoration as a required negative
   control. The original revision gate refused both local examples.
2. **Keep checked operations local.** Derive totals, executed test
   results, scope decisions and exact JSON acceptance from the
   original evidence. Recheck every action and count, including
   apparently correct summaries. The independent decision rejected
   all incorrect submitted triage reports here.
3. **Match the team to the evidence.** In this small, shared-input
   workload start the next independent comparison with solo medium
   and four investigators at low effort. Compare disjoint repositories
   separately. Preserve the 17-agent high-effort arm for problems with
   genuinely independent sources. Do not route on headcount alone.
4. **Keep validation and spend distinct.** A provider can return a
   priced but invalid result. A sibling can stop without a usable
   receipt. Record an unmatched start independently. Refuse to
   repeat unresolved work. No larger automatic token allowance,
   scheduling window or spend limit follows from this study.
5. **Separate transport and timing evidence.** Collect time to first
   response, final usage, join and local settlement. Compare both
   owners under a recorded machine load. Record transport resets and
   timer cancellations separately. Retain the four-request ceiling
   and test slow siblings and deliberate holds before changing it.
6. **Explain action consequences.** Keep the clarified N07 variant
   as a separate regression case. On other tasks require a fresh
   revision and an explicit owner decision when approval expires.
   Do not equate a reader's choice of an action label with consent.

### What remains open

These development exercises do not clear the [registered evaluations](../remaining-action-plan.md#r8--run-the-outstanding-evaluations).
Keep the original 1,939 unsubmitted slots, the 128 transfer trials,
the 2,200 unseen submissions and the full twelve-project protocol
separate. Each blind judge still missed required controls.
The [participant study](../operator-study.md) still needs eight
people including screen reader users. Model judgments cannot
supply that evidence. Do not expand these Darwin results into a
platform claim or a qualification of the default release.
