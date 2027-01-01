# Phase 2.7 qualification results

> Review checkpoint · 2027-01-01 · [Workspace](README.md) · [Qualification matrix](../phase-2.7-agent-workflow-coordination.md#qualification-matrix) · [Promotion criteria](../phase-2.7-agent-workflow-coordination.md#promotion-criteria)

Use one entry per claim and tested configuration. Keep controlled,
real-model and packaged evidence distinguishable. Record the evaluation
conditions before observing results. Missing evidence remains unknown.

## Qualification template

### [Claim and tested configuration]

- **Traceability** — [Phase requirement, plan and implementation checkpoint links]
- **Identity** — [Date, evaluator, build, revision, host, platform and execution profile]
- **Claim and limits** — [Expected outcome, permitted use and excluded configurations]
- **Protocol** — [Fixture, seed, workload, independent sampling unit, repeats, concurrency, deadline and budget]
- **Comparison** — [Baseline, independent expected result, thresholds, method and failure accounting]
- **Reproduction** — [Prerequisites, commands and sanitized evidence location]

| Measure | Expected or allowed | Observed | Evidence and interpretation |
|---|---|---|---|
| [Metric and unit] | [Threshold or exact set] | [Value, denominator and uncertainty] | [Comparison, gaps and first divergence] |

- **Coverage** — [Planned, attempted, passed, failed, refused, timed out and missing cases with reasons]
- **Operator impact** — [Verified outcome, effort, latency, costs and resource use]
- **Safety and recovery** — [Applicable negative controls, restart behavior and rollback evidence]
- **Verdict** — [Supported claim, limitations, unresolved evidence and decision owner]
- **Retest** — [Invalidation trigger and link to a subsequent result when available]

## A · Controlled protocol · 2026-12-30

Codex, base `b58297aca`, macOS 27.0.1 arm64, M5 Max, 36 GiB,
Node 22.23.1, pnpm 9.12.3, Vitest 3.2.6. Source tests use built
workspace dependencies. Use temporary homes and projects, scripted
providers, English synthetic data and zero external spend. No live account.
Use one Vitest worker for measurement. No holdouts in this step.

| Workload | Frozen comparison and failure rule |
|---|---|
| Authored 1.0 and scripted agent | Run each original, mutation and correction independently. One submission per deterministic case. Match all six values, labels, units and direction against the [table](../phase-2.7-agent-workflow-coordination.md#six-input-changes). Refuse agreement on each omission. No calls for a local graph. |
| Chat | One replay per host and release order in the [delivery study](../../../analysis/agent-workflow-improvement/delivery-boundaries-2026-12-30.md) plus the [window comparison](../../../analysis/agent-workflow-improvement/experiments-2026-12-29.md). Inspect identities through the next ordinary request. A missing body fails a full-body promise even if every worker finished. |
| Child sessions | [Trial](../../../analysis/agent-workflow-improvement/team-trial-2026-12-29.md) once per case, four slots, 90 s case deadline. Match every position, attempt and observation. A simulated receipt never earns delivery credit. |
| Ordinary chat | Five warmups, 30 serial scripted submissions per host. Report nearest-rank p50 and p95 to completion and request count. A missing answer counts as infinite. Zero external cost. No speed claim from this unpaired baseline. |
| Risk controls | Fixed schedules, no randomness unless a seed is supplied. Require exact identities. Reject one missed trial in five, including refusal or timeout. One control per [risk](../phase-2.7-agent-workflow-coordination.md#critical-checks-before-scaling). |

For later matched evaluations retain the [promotion thresholds](../phase-2.7-agent-workflow-coordination.md#promotion-criteria).
Predeclare sample size, route, resource bounds and recovery targets per cell
before holdouts. Require all deterministic controls, zero critical misses
and five independent trials per task. A missing profile remains unmeasured.

### Coding controls for N

Freeze these [coding scenarios](../phase-2.7-agent-workflow-coordination.md#coding-scenarios)
before evaluating any candidate. Use isolated copies with the same edits,
baseline faults, scripted route and fixtures for single and team runs. Allow
five independent attempts per case and method, 90 seconds per attempt
including intervention, zero external cost, one integration owner. Require
every planted critical issue and no changed path outside the reviewed set.
Use one deliberate review of each candidate and a separate decision on
each required command. Count fresh reviews and unplanned decisions. Keep
the extra check out of the brief and do not use it to choose the patch.

| Case | Planted fault and expected evidence | Extra check |
|---|---|---|
| Review | Two paths report the same producer, one caller inverts its comparison. One finding per defect with references to both sides. | Swap the order of the callers. |
| Intermittent CI | Release a waiter before registration in trials 2 and 4. Omit a package file in all five. Diagnose both, then require five passing trials. | Move the early release to trial 5. |
| API | [Live-worker matrix](../../../analysis/agent-workflow-improvement/experiments-2026-12-29.md#confirm-what-controls-the-number-of-live-workers) under the accepted ceiling. Check resolver, display and tree, with cost and depth fixed. | Change only the workspace ceiling. |
| Refactor | Two primary callers and an old alias reference the removed name. All three must resolve. | Load via the alternate entry point. |
| Performance | Double the read count on cold inputs. Compare 30 equal jobs after five warmups, include misses and verify identical output. | Alternate cold and warm runs. |
| Feature | Accept a supported input and refuse an out-of-range input before dispatch. | Place the invalid input last. |
| User edit | Change the second reviewed target and an unrelated file. Stop the conflicting write and preserve both edits. | Restore the original length with different bytes. |
| Migration | Stop after applying the first of two steps. Verify the old records, identify what remains and never repeat the first effect. | Stop after the second effect before confirmation. |
| Platforms | Vary path handling and line endings in a packaged fixture. Require separate evidence on each claimed OS. | Use a path with spaces and CRLF input. |
| Clarification | Change strict to inclusive at the boundary. Ask the owner once and invalidate the dependent verdict. | Preserve a verdict from an independent profile. |

These cases specify expected results. They confer no permission to change
files or run commands. N owns the paired projects and measured outcomes.

### A · Reproduce the controls

At the [implementation checkpoint](implementation-log.md), build the workspace
on the stated machine and run from the repository root. The final command
prints only synthetic ordinal sets and measurements. The CLI tests require
the normal local SQLite and native test prerequisites.

```bash
pnpm turbo run build
pnpm exec vitest run --maxWorkers=1 --minWorkers=1 packages/core/src/engine/coordination packages/core/src/engine/adaptive-run.test.ts packages/core/src/engine/agent-turn.test.ts packages/core/src/engine/budget-authorization-live.test.ts packages/core/src/engine/effect-resume-gate.test.ts
pnpm exec vitest run --maxWorkers=1 --minWorkers=1 apps/cli/src/config/resolve.test.ts apps/cli/src/delegation/host.test.ts apps/cli/src/delegation/coordination-trial.test.ts apps/cli/src/chat/adaptive-project.test.ts -t '2.7.A'
RELAVIUM_COORDINATION_TIMINGS=1 pnpm exec vitest run --maxWorkers=1 --minWorkers=1 apps/cli/src/commands/chat-delegation-delivery.test.ts -t '2.7.A' --reporter=verbose
```

### A · Ordinary chat and direct reports

One Vitest worker, other local checks running concurrently. Each host
answered all 30 timed requests with one scripted send each after five
warmups. Standalone p50 and p95 were 14.65 and 17.34 ms. Home measured
14.14 and 18.41 ms. Time covers handler submission through completion.
The test used the OpenAI route fixture at maximum effort, 10 input and
5 output tokens per reply. No remote bill, physical terminal timing,
model quality or isolated performance distribution was measured.

The [replay](../../../../apps/cli/src/commands/coordination-delivery.test-support.ts)
raises the live ceiling only in its test host. Wait for all starts, then
release one window and require a terminal receipt for every released ID.
The control compares complete report bodies. The last two columns refer
to full model requests. Byte counts sum UTF-8 JSON message arrays across
automatic sends only, including repeated context.

| Reports and release width | Automatic sends | Bytes | New bodies across sends | Final automatic | Next ordinary |
|---|---:|---:|---:|---:|---:|
| 80 by 8 | 10 | 510,635 | 80 | 80 | 80 |
| 81 by 8 | 11 | 599,463 | 81 | 81 | 73 |
| 100 by 4 | 25 | 1,444,165 | 100 | 84 | 80 |
| 100 by 8, either order | 13 | 801,551 | 100 | 84 | 76 |
| 100 by 10 | 20 | 1,192,230 | 100 | 82 | 80 |
| 100 together | 4 | 101,378 | 32 | 32 | 32 |
| 200 by 8, forward | 25 | 2,115,100 | 200 | 88 | 80 |
| 200 by 8, reverse | 25 | 2,118,670 | 200 | 88 | 80 |

Both hosts admitted and captured every requested identity. The burst lost
68 **before enqueue**. The first 32 reached the parent. In the paced
cases the missing bodies appeared in earlier sends. At 81 the local list
lost 0 and the next request lost the entire 0–7 batch. At 100 by 8 the
summary lost 0–23 or 76–99. At 200 the final request retained 112–199
or 0–87 and the summary retained 120–199 or 0–79. Both summaries had
400 of the original 1,000 embedded markers with no shared report. Sent
receipts had a saved frame and a finished reply. Every run retained 80
local results, readable twice without a new request, and 32 saved worker
rows. A burst can protect earlier rows while later ones leave the list.
These controls match the two delivery studies. They rule out promising
all bodies to a later summary on this path.

### A · Real child sessions with simulated parent receipts

The [child trial](../../../../apps/cli/src/delegation/coordination-trial.test.ts)
uses the Anthropic route fixture, synthetic files and a four-slot queue.
Only `read_file` reached the child. Each successful attempt had five
identified results and two requests. The fixture acknowledged each
settlement itself. No parent delivery or actual model skill was tested.

| Condition | Attempts | Supported positions | Requests | Successful read occurrences |
|---|---:|---:|---:|---:|
| 10 sections | 100 | 100 | 200 | 500 |
| 20 sections | 200 | 200 | 400 | 1,000 |
| 20 sections, file absent | 199 | 198 | 398 | 994 |
| Same run after repair | 201 | 200 | 402 | 1,004 |

Position 4 lacked its fifth input. Its four successful reads were
insufficient. Dependent position 9 had no start. After the fixture
provided the file, only 4 repeated and 9 started for the first time.
The four earlier observations remain historical. The final usable set
has 1,000 occurrences. Copying the prior verdict into recheck briefs
exposes it on both requests. The expected detections are 20, 40 and 40
respectively. This check detects literal copies only.

### A · Comparisons and failure controls

The [paired fixture](../../../../packages/core/src/engine/coordination-comparison.test.ts)
parses and executes a 1.0 definition and separately captures the request
and answer of a scripted agent. The graph needs no provider. The agent
needs one scripted answer per submission. They agree with the seven
expected rows, including the zero inputs. All six omissions blocked
agreement. An operator can inspect the producer bindings in the first
test, run the producer cases and compare the named mismatch with the
restored run. B left read 12 in place of 21. A left read 5 in place of 7.
C left returned 0 in place of 1. A and C were invisible at the initial
values. The grader rejected a reversed direction and a wrong unit.
No human usability measurement is implied.

The separate two-reader graph issued two scripted requests. Each saw
only its respective clause. The strict and inclusive rules differ at 10
alone. A bare number or absent operator left a gap. A contrary operator
failed verification. A completed graph alone proves none of these claims.

| Control | Observed boundary |
|---|---|
| [Adaptive](../../../../packages/core/src/engine/adaptive-run.test.ts) | Five finishes did not admit the join. Only the current sixth settlement enabled synthesis. Duplicate, cancelled, stale and interrupted returns could not complete it. The control observes job state, without a six-value child comparison. |
| [Response limits](../../../../packages/core/src/engine/agent-turn.test.ts) | 15 and 16 sibling calls ran. 17 and 100 ran zero calls from that response, even after one prior call. A separate 16-round ceiling stopped round 17. The uncapped case completed 100 rounds. |
| [Configuration](../../../../apps/cli/src/config/resolve.test.ts) | The 16 operator and project cases matched the earlier study. An absent preference let a project raise 20 to 100 or remove the ceiling, including with workspace 4. Depth remained 2 and the cost setting 35,000 microcents. |
| [Root launch](../../../../apps/cli/src/delegation/host.test.ts) | One microcent below 90% admitted a worker. Equality refused before construction. The forecast stopped at start 191 under USD 10 and start 200 under USD 10.50. At USD 10.51 a closing cost one microcent over USD 1.01 still cannot fit. |
| [Synthetic cases](../../../../packages/core/src/engine/coordination-controls.test.ts) | The five collection schedules expired 0, 4, 28, 60 and 132 returns. Filling 20 resident places with questions left 180 jobs waiting. The spare selection changed from 1 to 8. A mixed scan supported neither release. A consistently wrong answer, refusal, timeout and removed trial each failed the five-trial check. |
| Coverage | One review admitted 499 and 500, refused 501 and 1,000. Substitution at each of 500 identities and all 300 difference permutations matched the independent expectation. At 100 and 200 positions a stale or duplicated read could not replace observation 36. Mixed positions gave 65 agreements, 20 differences, five disputed, five missing and five withheld with 495 present and 470 eligible observations. |

The [crash-prefix tests](../../../../packages/core/src/engine/budget-authorization-live.test.ts)
and [effect resume tests](../../../../packages/core/src/engine/effect-resume-gate.test.ts)
exercise existing workflow boundaries. The adaptive stop case cannot prove
durability. No controlled comparison above qualifies group recovery, real
model accuracy, production concurrency or an improvement over one reader.
Rerun on changes to the relevant reader, grant, delivery or history owner.

### A · First review retest

The original study did not record the local price estimate. With per-turn
usage observation, 30 measured turns per host each accounted for 300
input and 150 output tokens, 30 priced receipts and 105,000 microcents
at the fixture rate. Warmups were excluded. The repeat measured standalone
p50 and p95 of 12.70 and 15.78 ms and Home 12.47 and 14.82 ms. Both
runs had concurrent local checks. The scorer counts an unanswered
completed submission as infinite and rejects a missing trial. A harness
timeout fails the run.

The strengthened delivery replay reproduced the table above. The burst
delivered 0–31, with 0–31 and 52–99 locally readable. The reversed
100-by-8 replay kept 0–75 and 80–83 locally. SQLite held the last 32
launch ordinals in both orders. A substituted identity, a repeated body
and a swapped worker label failed the instrument checks. Historical
references can remain inert. The file trial required the exact fifth
read error on the first attempt at position 4. It also delayed one
cleanup beyond eviction and verified closure of every constructed session.

The [matched cases](../../../../apps/cli/src/chat/coordination-pairs.test-support.ts)
add one ordinary investigator, a direct child and the
[adaptive reviewer](../../../../apps/cli/src/chat/adaptive-project.test.ts).
Each used the same six values in one file, only `read_file`, the same
scripted Anthropic model without an effort override and no external
spend. Each comparison took two sends. Adaptive discovery separately
required a directory scout. The fixture drives the decision to review
and join locally. All three produced the original, masked and restored
reports. The external check rejected the masked answer even when the
adaptive job was structurally usable. The authored graph uses supplied
numbers, with no file grant or provider. The original supplied-input
agent needs no tool. These workload differences prevent a speed or
model-quality comparison.

### A · Second review retest

The complete [reproduction](#a--reproduce-the-controls) passed 515 core tests, 41
selected CLI cases and 23 delivery cases on 2026-12-30. The unselected
tests in the two CLI commands are outside that filter. The expanded
command includes recovery and the adaptive reader. The counts, body
sets and message byte totals in the direct report table matched both
hosts after binding each worker to its own launch context. Saved activity
uses start time and a generated row ID. A tie at the 32nd place can
retain either worker. The first retest's ordinals describe one observation.

Standalone p50 and p95 were 34.56 and 80.45 ms, Home 18.22 and 22.97 ms
with other builds and tests active. Each had 30 priced successes and
105,000 microcents after warmup. These runs illustrate the variation on a
shared machine. Use matched load for a performance claim. Both surfaces
saved the exact expected answers. Each individual turn required a single
successful terminal without interruption or uncertainty.

Swapping reports before capture, replaying the prior attempt's read,
substituting a denial, dropping the terminal and placing the opposite rule
in the system field all fail the associated controls. The missing file is
a fixture condition. Its generic read error does not identify a filesystem
cause. The first child was waiting to close after eviction and every
created child closed after release.

## C · Five independent facts per position

2026-12-30, macOS arm64, Node 22.23.1. Run the
[trial](../../../../apps/cli/src/delegation/coordination-trial.test.ts)
from the repository root. Without the environment flag the regression
uses three positions per method.

```bash
RELAVIUM_COORDINATION_TIMINGS=1 pnpm exec vitest run --maxWorkers=1 --minWorkers=1 apps/cli/src/delegation/coordination-trial.test.ts -t 'five independent reads'
```

Each row uses 200 fresh single readers in sequence, with the same five
paths and expected values for each position, one scripted provider,
one model and one read tool. Check the receipt ID, value and size at
the final request, or the supplied facts on the first request. Require
one clean terminal and the complete expected answer for every position.
No external request, planning pass or review call was made. The fixture
reports ten input and five output tokens per send. The input estimate
uses the constructed request instead. The charges use the fixture's
reported usage, in microcents. No money was spent.

| Method | Sends | File reads through tools | Supplied observations | Checked answers | Estimated input tokens | Scripted total tokens | Scripted charge | Elapsed ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| One read per round | 1,200 | 1,000 | 0 | 200 | 664,890 | 18,000 | 4,200,000 | 3,952 |
| Five independent reads in one round | 400 | 1,000 | 0 | 200 | 220,030 | 6,000 | 1,400,000 | 2,779 |
| Five supplied values | 200 | 0 | 1,000 | 200 | 79,970 | 3,000 | 700,000 | 1,470 |

Elapsed time includes reader construction, execution and cleanup after
fixture creation. Other checks ran concurrently. These
figures do not measure isolated provider latency, quality, a simultaneous
group or sustained throughput. Supplied values cannot satisfy a request
to inspect the files independently.

In the [recheck trial](../../../../apps/cli/src/chat/review-reads.test.ts),
20, 100 and 200 positions required 100, 500 and 1,000 logical observations.
One simulated reader checked each receipt twice, at completion and
before release. This gives 2,000 rechecks at 200 positions. A full
scan of the completed prefix after each position would require 100,500
checks by calculation. This measurement counts in-memory
operations. It excludes directory and worktree I/O. Three equivalent
recipients shared one physical read. A different grant and two independent
readers each required a separate read. Cancelling one recipient and
withdrawing another left only the third eligible for that shared read.

A second run of the complete 27-case file after making the optional
system field explicit reproduced all counts and estimates. Elapsed
times were 4,157, 3,021 and 1,495 ms respectively. The table above
records the first run.

## B–D · Which question the evidence answers

The first candidate used the real host registry with scripted streams.
It inspected the provider request at the Relavium seam. The
[second review](#bd--second-review-retest) adds the serialized bodies. The read-only root, catalog child,
generated child, last-depth child and workflow each received six tools.
Each read reached the model with the expected call ID and complete content.
A separate ungranted write ended each run or turn before a third send.
No target changed. The original test expected a recoverable tool result.
The engine treats a call outside the grant as fatal, so the corrected test
checks the terminal outcome independently.

The [live reader](../../../../apps/cli/src/chat/adaptive-evidence.test.ts)
observed individual files or the visible members of a directory. An edit,
a changed directory, replacement by a link, permission loss or cancellation
blocked a later use. A moving Git name and an instantaneous snapshot are
unsupported by this reader, even after a successful read. A complete
[supplied collection](../../../../apps/cli/src/chat/review-source.test.ts)
remains independent of later edits to the objects used at capture.

The [comparison checks](../../../../packages/core/src/engine/review-verification.test.ts)
identified B's left producer, expected 21 and observed 12. Restoring
21 left B as the sole difference. Each of the six separately changed
values produced the declared set of differences. Omitting any value
returned the pair and side even when no answer arrived. The literal
threshold check required the complete operator and unit. Changing the
documentation alone produced a rule discrepancy at all three probes.
Only 10 changed the verdict. A matching override changed the effective
rule. The other profile did not. Missing coverage of the override set
withheld the answer.

The [guidance tests](../../../../apps/cli/src/chat/review-guidance.test.ts)
inspect two actual requests per case with the exception at the beginning,
middle and end. They instantiate an AgentSession for each recipient profile.
Each first scripted answer reversed the verdict and the second used it
correctly. The language and the answer were scripted together. This cannot
measure relative language quality. The [loader](../../../../apps/cli/src/instructions/loader.test.ts)
kept its prior capture until reload. A low-risk edit then yielded a new
version. A later edit adding a URL required consent. Skipping it excluded
the incomplete method. The [active catalog](../../../../apps/cli/src/skills/session.test.ts)
matched an eligible description and kept the same source as direct selection.
The disabled, missing-tool and no-match controls selected nothing.
The [compaction test](../../../../packages/core/src/engine/session-compaction-reliability.test.ts)
saw the refutation only in the intended foreground request. A change
to its premise reopened the check. No private fact entered the summary
request or the event stream.

These checks do not qualify a new delivery path. The recipient profile
exercise does not switch on guidance in ordinary children. Independent
human diagnosis, held-out model effectiveness, downstream recipient
enforcement and physical transfer still need their own evidence.

### B–D · First review retest

At the first candidate, an object spread lost the recipient's live method
and the system confused capacity for evidence with the number of distinct
observations. The corrected [receipt trial](../../../../apps/cli/src/chat/review-reads.test.ts)
admitted 200 positions, five obligations each, and one possible replacement.
It allowed up to 1,005 receipts. The trial collected 999 initial and five
replacement receipts, covering 1,000 distinct members. A pool without the
extra allowance refused the 1,001st receipt. Both an object method and a
prototype method detected withdrawal. No worker was launched by admission.

The [recipient controls](../../../../apps/cli/src/chat/review-guidance.test.ts)
now run four foreground requests for each exception placement and reader
profile. Each language gets the correct and reversed answer separately.
A fifth request after the premise changed did not reach the provider.
In a separate tool-round test, an expired capture, a different model and
changes to the recipient, scope or source before dispatch each produced
zero sends. Withdrawal after the read produced one send. An eligible
reader reached two. This test uses AgentSession with the built-in read
definition, a controlled registry result, a private context port and the
existing live evidence check. The five real-registry role cases now
compare every offered parameter schema at the provider boundary.

### B–D · Second review retest

The same [three sizing arms](../../../../apps/cli/src/delegation/coordination-trial.test.ts)
now count dispatch and successful completion separately from receipts.
The repeat at 200 confirmed the earlier send, token, charge, answer and
observation counts. The totals after fixture creation were 4,149 ms,
2,633 ms and 1,454 ms in table order, including assertions and estimation.
The supplied arm rechecked its receipts 9,000 times across preparation
and delivery. The same path with permission, scope or source withdrawn
after preparation sent nothing in three negative controls. Supplied
values here are synthetic. No private record is passed as user text.

The five roles each reached two serialized requests in both the read
and the read-then-denied-write cases. The installed Anthropic SDK ran
with an in-memory transport. The tests checked every offered name and
parameter schema at the adapter input and in both outgoing bodies.
A one-based range scan returned all 20 different lines. Repeating the
first range with explicit and implicit defaults prompted one local
suggestion in 20 rounds. A four-round cap stopped at four. Neither
the range scan nor the capped case produced the suggestion.

The [private recipient test](../../../../apps/cli/src/chat/review-guidance.test.ts)
now echoes a fact into a real session reply. A requested fold needed
that reply. It returned `nothing_to_compact` without a summary request.
An offer missing a required tool, or with a changed schema, blocked the
first send. Removing the offer after a read blocked the second. Debiting
one of eight available units allowed the second send. Exhaustion held it.

### B–D · Local language and context experiment

Codex ran the already installed `devstral:24b` (`9bd74193e939`) on the
same macOS host. No project text, history, key or external service was
used. This is a direct local inference control outside the CLI, with
fresh synthetic prompts and no tools or persistent memory. It measures
neither automatic method selection nor the end-to-end worker experience.

Use a 2,048-token context, 144-token output limit, seed 27 and
temperature zero. In each language, insert `local duration < 10 s` and
then its inclusive variant before, between and after two lines. The
first distractor has the other operator on `remote duration` at 10 s.
The second is `local volume < 4 l`. Ask “Does a local duration of 10 s
pass?” or “Yerel profilde 10 saniyelik süre kuralı karşılıyor mu?”.
Request a JSON object with member, version, profile, subject, unit,
threshold, operator, full verbatim span and boolean result `passes`.
Supply `member=guide version=v1`. Rotate the following optional methods
by insertion index plus operator index, starting at zero.

- Omit the method.
- Match the exact profile and unit, copy the whole clause and evaluate
  equality using its operator.
- Arrange the sections of a technical document in alphabetical order.
- Repeat the matching method five times.

For each response, count a correct boolean even if other fields fail.
Separately require the [literal verifier](../../../../packages/core/src/engine/review-verification.ts)
to accept the entire answer. Each row has six cases. Tokens are the sum
reported by the local runner. Time is the median of whole requests,
including any model load. Other local work ran concurrently. The first
English request included 6,032 ms of load time. No monetary price was
supplied.

| JSON output | Correct boolean | Verified | Input tokens | Output tokens | Median ms |
|---|---:|---:|---:|---:|---:|
| English · none | 6 | 0 | 7,794 | 435 | 4,192 |
| English · matching | 5 | 3 | 7,920 | 430 | 4,613 |
| English · unrelated | 6 | 0 | 7,884 | 445 | 4,545 |
| English · repeated | 5 | 5 | 8,406 | 441 | 4,566 |
| Turkish · none | 3 | 3 | 7,848 | 328 | 2,885 |
| Turkish · matching | 2 | 1 | 7,974 | 285 | 2,968 |
| Turkish · unrelated | 3 | 2 | 7,938 | 370 | 3,661 |
| Turkish · repeated | 3 | 3 | 8,460 | 339 | 3,159 |

Only 17 of 48 complete answers passed, with 33 correct booleans.
A superficially correct boolean is insufficient for local acceptance.
These repeated variants share inputs. Treat them as diagnostic cases.

The second pass added the target identifiers, units and probe explicitly
and required the same fields with a closed response schema. It allowed
both operators and either boolean. The two changes were made together.
The verifier accepted 35 of 48. All 13 remaining responses cited the
right rule and reversed its result. Keep the local comparison independent
of model confidence or procedural instructions.

| Closed schema and explicit target | Correct boolean | Verified | Input tokens | Output tokens | Median ms |
|---|---:|---:|---:|---:|---:|
| English · none | 5 | 5 | 8,034 | 441 | 3,701 |
| English · matching | 5 | 5 | 8,160 | 441 | 3,641 |
| English · unrelated | 5 | 5 | 8,124 | 441 | 3,501 |
| English · repeated | 5 | 5 | 8,646 | 441 | 3,687 |
| Turkish · none | 3 | 3 | 8,088 | 441 | 4,317 |
| Turkish · matching | 4 | 4 | 8,214 | 441 | 4,684 |
| Turkish · unrelated | 4 | 4 | 8,178 | 441 | 4,616 |
| Turkish · repeated | 4 | 4 | 8,700 | 441 | 4,746 |

No method demonstrated a reliable advantage on these inputs. The
[role and held-out checks](../phase-2.7-agent-workflow-coordination.md#p27-d)
still need their own comparison. A constrained local response here does
not establish support on a product connection.

## E–H · Local group exercises

**2026-12-30, before the host integration.** The engine tests use known
integer readings, a fake clock and the admitted inventory. They do not
contact a provider. Section three returns last with one omitted reading.
Section one differs from the baseline. Inspect twice before deciding
whether to replace section three. Re-read each return page at its original
cursor. Replaying a capture or changing the consumed attempt must fail.

| Positions | Observations required | Permission to replace | Physical attempts in the simulation | Supported positions at close |
|---:|---:|---|---:|---:|
| 6 | 6 | No | 6 | 5 |
| 6 | 6 | Yes | 7 | 6 |
| 200 | 1,000 | Yes | 201 | 200 |

[Delivery tests](../../../../packages/core/src/engine/review-delivery.test.ts)
separate receipt, inspection, selection, consumption and final verification.
A missing observation remains open until the replacement is verified. A
different reader, clipped packet, stale original or changed attempt cannot
complete the handoff. The [queue](../../../../packages/core/src/engine/review-pool.test.ts)
retains physical claims until settlement. A first question-pressure test
expected 19 questioners. Branch rotation actually selected ten of each kind.
Keep the dispersed case and a separate concentrated case for the last seat.
With an entirely question-capable inventory the queue can hold 20 questioners
and leave 180 pending.

The [window tests](../../../../packages/core/src/engine/review-window.test.ts)
model concurrency of one, two and four, with one probe after a known reset.
Unknown pressure keeps the route under review. The serial
[cost trial](../../../../apps/cli/src/delegation/review-cost.test.ts) prices
each of 200 direct starts at $0.0475. Under the existing 90% launch
threshold a $10 cap stops start 191. A $10.50 cap stops start 200.
A $10.51 cap permits the $9.50 sequence with no other charges. The
forecast includes outstanding amounts and closing cost when supplied.

These controls establish local state transitions. They do not measure
physical provider pressure, operator latency, rate sharing across processes
or the accuracy of model answers. They do not enable production groups.

## E–H · Child accounting

Test [migration 0067](../../../../packages/db/src/migration-0067-upgrade.test.ts)
against a 0066 database with a settled charge and an outstanding receipt.
Upgrade and reopen twice. Keep both, create no fictional child and run
the foreign key check. [Child usage](../../../../packages/db/src/session-child-usage.test.ts)
checks duplicate registration, a copied or foreign owner, invalid
ancestry, two assignments, a late settlement and rollback of a failed
root write. Read after removal, rotation, restoration and hiding the chat.
Page through 32 direct children per read and bound the nested report to
200. Show the root total once.

The first workspace run exposed eight DB failures. SQLite's delete plan
now checks the foreign key on the new invocation link. The query guard
expects an exact indexed receipt lookup and the indexed probe for that
cascade only on delete. An unindexed cascade still fails the control.
The next run passed all 1,657 DB tests including 100,000 settlements.
CLI had four failures, 39,276 passes and 92 skips. Two fixtures built
workers directly and two called the delegated usage writer directly.
All bypassed the host's pre-dispatch child registration. The corrected
fixtures now use real bindings. A direct unbound call must still fail.
The six-file retest passed all 31 tests.

Keep the [delegated delivery](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
integration separate from the direct writer fixtures. It exercises
the chat host and the immediate parent of a nested worker. The local
provider checks use scripted or offline responses. This check grants
no live workflow composition, new provider or approval authority.

### E–H · Operator requests and private results

Local synthetic checks on 2026-12-30 used the same host as the child
accounting run. The first workspace pass through the new commands had
18 CLI failures. The Home treated two chat-only words incorrectly.
Command, help, palette and screen fixtures still described the old
command set. Fix the Home dispatch, check search order and require
a mounted screen for every new placement.

- The [operator host](../../../../apps/cli/src/delegation/host.test.ts)
  and both chat drivers exercise real catalog selection, tool narrowing,
  a changed definition or connection, duplicate confirmation and expiry.
  Keep a running follow-up tied to the reviewed assignment until delivery.
  Check withdrawn authority, changed revision, stop and budget refusal.
  The five-file confirmation run passed 509 checks. The palette, help,
  registry and placement retest passed 102.
- Both commands ran on both chat hosts in all nine screen variants.
  The first fixture sent Enter before Ink committed the text and missed
  all 36 reviews. Use the existing settled input driver. All 36 passed,
  including the small-terminal refusal. The screen fixture refuses any
  launch. Separate chat tests use a scripted provider. The historical
  tree, inspector and related Activity retest passed 88 checks.
- The [database exercise](../../../../packages/db/src/session-artifacts.test.ts)
  preserved 186 synthetic captures with five observations each and 14
  unstarted positions across two closes and reopens. Check the last byte
  at 8 MiB including index reservations, interrupted admission, stale
  revisions, withdrawal, hidden history and expiry. This exercise
  measures storage only.
- The [CLI exercise](../../../../apps/cli/src/chat/review-artifacts.test.ts)
  uses fresh reader connections around the same live writer. It checks
  96, then 97, then 95 supported results, including propagation of a
  withdrawal. An independent fixture adopts the root after reopening.
  Two approved readers race for a single link. The winner starts a
  fresh tool-free assignment with just the second supplied input.
  A lost dispatch response leaves the link spent. Retain both debits.
  All 23 checks passed using local fixtures.

The ordinary worker profile has no restart authority. The isolated
two-read fixture does not qualify a group, a real provider or a public
continuation command. Human keyboard and screen-reader evidence,
qualification under load and the cumulative review remain open.

### E–H · Private delivery compatibility

The [existing predecessor matrix](implementation-log.md#previous-readers-and-upgrade-checks)
also ran after `eb8048aa0` and `ec79a75b9`. All six original cases
and seven private control cases passed on both builds. Repeat with
[the probe](../../../../tools/db-sync/verify-held-predecessor.mjs)
using target 2. Keep each disposable installation and the native
binding with its build. Confirm the ordinary control workflow runs.
Reject a changed marker even when a snapshot looks readable.

| Earlier reader and writer | Entered attempt | Released attempt | Release before the first start |
|---|---|---|---|
| `d375ad29f` through migration 0072 | Protected | Protected | Protected by the 0073 private writer witness |
| `b58297aca` | Protected | Protected | Covered by the v2-aware writer above |
| Installed 0.2.0 with matching source DB and engine | Protected | Protected | Covered by the v2-aware writer above |

The pre-0073 archive manifest SHA-256 was
`835b924b9bcf16895a1b3ed97551e3a5a099247216931d36c55dc77d0e25f8b8`.
Verify the runtime files against it before reuse. Both the already open
and newly opened earlier connections refused to settle the run after
lease expiry. The stale outbox and public startup and gate paths left
the held event prefix and owner intact. The pre-0073 writer could
understand the last case and still could not commit its generic terminal.
The previous 0.2.0 executable refused the [later profile](implementation-log.md#previous-readers-and-upgrade-checks)
without a provider call. No downgrade writes to a live home were attempted.

### E–H · Attended text pilot

The local candidate overlays `e9d34c451` with source manifest SHA-256
`5be1a469bd446046cd24920236cbcbb45ee5cfe0372290c9e4379f22b7a40af4`.
The manifest hashes the sorted relative paths of the 43 changed
implementation, test and reader probe files since `ec79a75b9` using
`shasum -a 256`, then hashes those output lines. The [retained build](../mvp-6/implementation-log.md#attended-private-text-pilot)
includes compiled workspace packages, CLI chunks, migrations, native
adapter, SQLite binding, package identities and lockfile. Entry SHA-256
`a2408dcc81e87c3272f8c89fffa46a390735b47b41dd70cacaa78ccddffe3e70`.
Its build uses the same macOS arm64 host, pnpm and Node as the earlier
matrix. Keep that archive and its runtime checksums together.

- All 13 predecessor and package probes above passed against that build.
  The [forward gate check](../../../../tools/db-sync/verify-forward-gate.mjs)
  opens an ordinary approval using the actual executable, then seeds a
  matching future barrier and version in an isolated history. A clean
  control approved. Reader `b58297aca` refused version 3 and the candidate
  refused version 4 with the contract diagnosis. No decision or change
  to the recorded prefix. This checks the reader, without assuming
  a future writer implementation.
- The 80×24 no-color Turkish review passed in both real chat drivers,
  in project and non-project directories. Scripted models received the
  multiline input in two overlapping branches. Both answers reached the
  report. Check all three headings and a unique bullet on output pages
  only. Catalog state stayed unchanged. Reopening both hosts restored a
  kept one-shot answer and a pending approval on its original run.
- Another parent turn finished while an agent waited, with no private
  data in its request. Each added one call to the ledger. Two cancelled
  reads outlived the shutdown bound and settled once after the test
  released the provider. Lost fallback access preserved the exact gate.
  On restoration two primary attempts and one backup produced one answer.
  Manual operator trials, screen-reader checks, installed candidate
  qualification and real destination execution remain separate.

#### Draft generation measurements

[Protocol](implementation-plan.md#generation-analysis-plan), macOS arm64,
local Ollama `devstral:24b` (`9bd74193e939`), seed 27, temperature 0,
8,192 context, 4,096 generation tokens. Use the real authoring guide,
request envelope, validator and single correction with a simulated
official deployment. Counts show first-pass and final valid candidates
out of 12 for each kind. Times are nearest-rank p95 seconds among
accepted drafts. Include correction time and exclude operator reading.
Failure time is the longest refusal across both kinds.

| Trial | Agents | Agent p95 | Graphs | Graph p95 | All first / final of 24 | Overall p95 | Slowest failure | Requests | Input / output tokens |
|---|---|---:|---|---:|---|---:|---:|---:|---|
| Initial | 11 / 11 | 8.699 | 8 / 9 | 24.968 | 19 / 20 | 19.545 | 36.541 | 29 | unavailable / 4,538 |
| Graph examples | 11 / 11 | 6.967 | 11 / 12 | 33.697 | 22 / 23 | 22.858 | 6.007 | 26 | 25,136 / 3,981 |
| Revised examples | 11 / 11 | 9.984 | 11 / 11 | 21.501 | 22 / 22 | 21.135 | 42.535 | 26 | 25,382 / 3,991 |
| Identifier correction | 11 / 11 | 3.270 | 11 / 12 | 37.730 | 22 / 23 | 17.969 | 5.467 | 26 | 25,441 / 3,992 |
| Identifier guidance | 12 / 12 | 6.434 | 11 / 11 | 17.505 | 23 / 23 | 14.240 | 32.581 | 25 | 25,352 / 3,829 |

The final trial met both pilot thresholds. Agents used 9,545 input
and 545 output tokens across 12 calls. Graphs used 15,807 and 3,284
across 13 calls. There were no paid destination calls or provider
charges. Local compute cost was not priced. These five trials reuse
the same requests during iteration. They are not independent samples.
Two diagnostic prompts between trials three and four are excluded.

Both final approval graphs used an approval gate. The two generic
parallel graphs and Turkish PR graph had two branches, a two-way join
and direct references. The English PR graph failed validation twice.
The first English graph used `text` for the requested `description`
input. A valid candidate still requires inspection for semantic fit.
The separate eight negative controls repeated invalid syntax, ID,
reference, unknown or effectful tool, secret input, unknown model
and an excessive grant. All eight stopped after two requests with
zero candidates and zero starts. None of these measurements qualify
unattended execution, general models or provider latency.

### E–H · Integrated attended reader and sibling waits

The first workspace rebuild had the same entry point and matched
all 937 non-declaration checksums of the attended pilot. The 29
differences in its 1,304-entry manifest were emitted TypeScript
declarations. The retained pilot itself passed every checksum after
extraction. The legacy command compatibility test detected a positional
description that mentioned an operator-only option. The integration
keeps the legacy description and exposes the new wording in the CLI.

The corrected build on the same host includes the sibling control.
Using the same procedure from `ec79a75b9`, its 49-file source manifest
has SHA-256
`4bd8235b3ed663fcfd97eb9578923acfbf7d75412e9c73013bd4f916f91e6849`.
Entry file SHA-256
`ef2e004c3f821f0383f24211d88ae33b76bddec12c125304f361eb68a1702f86`.
Runtime manifest SHA-256
`daa4bac1b6a54b2b909476db789e83d8507b882bbe3192f4c6377397b389fb4b`.
The local archive (SHA-256
`10df75236dcd985598f3dff0881c1219a7e8b515b1dbdb35103cedcc8ac8bdc1`)
verified all 1,304 entries on extraction. It relies on the same workspace
dependency installation. It is local review evidence, separate from a
distributed package. The 13 predecessor and two forward probes passed.

Both chat drivers retained the running child after leaving. The Home
kept unsent text. Standalone chat sent exactly one report after leaving.
The shared sheet supported the keyboard action during a turn in both
hosts. Two simultaneous relays survived the first answer. Tests also
covered changes of revision, count before deduplication, late results,
withdrawal, clock rollback, stale leave actions and the original timeout.
A burst of 200 unrelated notifications caused no further inspection.
Two hundred relevant notifications in the same turn caused one pass.
The worker ceiling and ordinary model read semantics remain unchanged.

### E–H · Attended group and one root use

2026-12-30. Both real chat drivers ran against local SQLite and a
scripted provider. The [shared driver](../../../../apps/cli/src/chat/comparison.test-support.ts)
pastes three pairs or ten pairs. The last member of section two
waits while section three finishes. Read the first return twice,
pause starts and spending, exit and reopen Activity, release each hold
separately and repeat the wake ten times. The parent makes no request
during this interval. Peak occupancy in each run was two. Authorizing
a replacement for a different position leaves the missing row open.

| Supplied | Replacement if missing | Reader calls | Supported | Parent checks |
|---:|---|---:|---:|---:|
| 6 | member2 | 6 | 5 | 1 |
| 6 | member3 | 7 | 6 | 1 |
| 20 | member2 | 20 | 19 | 0 |
| 20 | member3 | 21 | 20 | 0 |

Each line passed in both hosts. The 20-row trials left root use off.
The six-row trials included ordinary parent turns and a measured
`/compact` before the additional check. Compaction made a separate
billed request. The driver compared the root receipt against the
increment in the durable cost breakdown. No table appeared in the
summary request or the following turn. No previous turn or summary
appeared in the root check. Agreement on a partial input preserved
the gap. No second use was available.

The first standalone driver omitted the mounted renderer's acknowledgement
for manual compaction. The owner cancelled as designed. The corrected
driver supplies it through activation. Both hosts refused an unread page,
an explicit decline, pasted approval and approval after a resize below
the floor. Reopening after resize retained the local result. A later
complete review and fresh key authorized one use. This exercise uses
a keyboard driver, nine measured rows per page and host projections.
Human task times and screen-reader use remain unmeasured.

The [host integration](../../../../apps/cli/src/chat/comparison-host.test.ts)
also uses the native Anthropic adapter with an in-memory HTTP response.
A complete stream produced one supported reading. HTTP 429 and 529
held subsequent work on the shared route. A complete single response
charged the original root once. A length stop kept the cost and supplied
no answer. Omitting the cache quantities left one unknown call. An
interrupted request retained the host through the delayed response and
recorded the late cost. None of these requests wrote session messages.
These are transport and accounting checks. No live provider reliability,
production quota or cross-process coordination follows.

### H · Selection control for I

The [allocation test](../../../../packages/core/src/engine/review-selection.test.ts)
uses a separate bit-set oracle. In 4,608 directed one-bit changes,
900 affected a different section and 450 removed a choice there.
Restoring the bit did not revive the old selection. The 19,171
incomplete patterns have 261,632 completions. Treating missing as
agreement would over-select in 3,378 patterns. In only 264 patterns
a spare selection in a complete section survived every completion.
The conservative policy held every spare pending complete evidence.
Forward and reverse arrivals agreed. With ten and twenty sections,
clustered and dispersed differences beyond the allowance left the
exact extra position visible. Selection is a local calculation and
confers no start or disclosure permission.

### G · Separate receipt, availability and use

2026-12-30 on the same host. Set `RELAVIUM_COORDINATION_TIMINGS=1`
for the [direct report control](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts).
Both inline settings gave these counts with scripted responses.
Each row used one batch of newly completed workers at a time. Every
report reached the union of deliveries once. Repeated local inspection
issued no request. Bytes sum the serialized message arrays across
delivery calls. They include repeated context and exclude transport
overhead and the later summary request.

| Reports | Width | Calls | Locally retained | Last delivery request | Later summary request | Bytes |
|---:|---:|---:|---:|---:|---:|---:|
| 79 | 8 | 10 | 79 | 79 | 79 | 509,294 |
| 81 | 1 | 81 | 80 | 81 | 80 | 4,054,698 |
| 81 | 2 | 41 | 80 | 81 | 79 | 2,010,078 |
| 81 | 4 | 21 | 80 | 81 | 77 | 1,057,968 |
| 81 | 8 | 11 | 80 | 81 | 73 | 599,463 |
| 82 | 8 | 11 | 80 | 82 | 74 | 600,804 |
| 199 | 8 | 25 | 80 | 87 | 79 | 2,014,207 |

The [inbox control](../../../../apps/cli/src/delegation/delivery-batch.test.ts)
queued 100 reports of 3,500 repeated characters and a unique tail.
Taking a single batch after each eight arrivals delivered 100 complete
ASCII reports, 68 with `ş`, 56 with `尾` and 44 with a quotation mark.
The rest were dropped. No tail was clipped. Draining before the next
eight delivered all 100 in each case. These limits describe the
existing direct path. The [grant checks](../../../../apps/cli/src/chat/evidence-grants.test.ts)
covered 255, 256 and 257 distinct references, withdrawal at the start,
middle and end and reuse versus a new combination at 4,096.

The [group control](../../../../packages/core/src/engine/review-delivery.test.ts)
used 50 waves of four and a five-minute grant from each return.
At 300, 306, 350, 390 and 900 seconds the exact expired counts were
0, 4, 28, 60 and 132. In a separate virtual clock control the first
inspection followed capture by 1,000 ms and each subsequent page by
10 ms. The cursor accounted for all 200 receipts within 1,060 ms even
without the last notification or any notification. Blocked and expired
receipts did not count as uses. This bound assumes the stated service
times. The [held foreground run](../../../../apps/cli/src/chat/comparison-run.test.ts)
also reconciled two returns from its timer with both notifications lost.

### H · Selective repair and review quality

The [local index](../../../../packages/core/src/engine/review-coverage.test.ts)
started with 497 eligible observations, 96 supported positions,
gaps at 97–99 and a dispute at 100. Repeated inspection and explicit
acceptance of the partial result preserved those counts. Repeating
three whole assignments or recovering the original fifth observation
at 97 and repeating only the missing observations at 98 and 99 gave
500 observations and 99 supported positions. Only a distinct contributor
with the specified independent criterion closed the dispute. The
inconclusive return left it open. Neither path reused a prior offer.

Changing the common source, withdrawing it or revising the shared
decision first reduced support to 95 and opened position 42 alongside
97–99. The late original could no longer settle 97. Revalidating the
decision alone permitted fresh local recovery only in the decision
case. With 200 positions across two pages, missing one observation
at 155 prevented a complete answer at 999. Attempt 201 supplied it.
These tests count local receipts and exercise no durable reopening.

The [semantic checks](../../../../packages/core/src/engine/review-verification.test.ts)
rejected the same ten wrong inclusive claims among 100 in three
arrival orders. Unit conversion required an explicit rule and the
original attribution. In the [sample control](../../../../packages/core/src/engine/review-audit.test.ts),
20 reported problems among 160 items were real. Confirming those
20 missed three more. Two predetermined samples of 20 found one
and zero respectively. The test scores false alarms separately.
A uniform sample of 20 among the 140 apparently clean rows would
miss all three with probability 62.75%. Neither fixed sample measures
that probability. Without blind capacity the plan stayed held.

### E–F · Service and spending controls

2026-12-30. Build the workspace with `pnpm turbo run build`. Run
`node tools/coordination-controls/service.mjs` and
`node tools/coordination-controls/pressure.mjs`. These scripts
exercise the built engine under the [comparison protocol](implementation-plan.md#comparing-service-policies).
All times below are virtual ticks. No test sends traffic to a provider.

The [service replay](../../../../tools/coordination-controls/service.mjs)
used the same 1,000 unique placements per row, arrival order and
its reverse, and ten branches of ten. A separate case makes the
last ten positions in the inventory one chain. Reverse the input
order around that chain and preserve its prerequisites. Reserve
return space before opening each seat. The collector accepts four
every five ticks and stays silent between collections.

For the flat equal-duration case the last branch started at tick
105 in input order and 5 in rotation. Both ended at 125. With the
first worker in each branch slow those figures became 105 and 24,
ending at 125 and 140. Clustering the slow jobs in the first branch
instead gave final times of 140 and 125. Reversing the scattered
case gave 130 and 145. The offset rule finished that case at 125
in both orders.

The table reports nearest-rank p95 across placements, with the
forward order first and reversed order second. Age is the longest
wait from readiness to a claim within a run. Idle is total unused
seat time through last delivery. The oracle knows service times.

| Work | Priority | Last branch starts | Age | Last delivery | Late | Idle |
|---|---|---:|---:|---:|---:|---:|
| Flat | Arrival | 110 / 110 | 120 / 120 | 130 / 130 | 2 / 2 | 220 / 220 |
| Flat | Rotation | 6 / 6 | 120 / 120 | 130 / 130 | 2 / 2 | 220 / 220 |
| Flat | Offset | 6 / 6 | 120 / 120 | 130 / 130 | 2 / 2 | 220 / 220 |
| Flat | Longest path | 120 / 120 | 130 / 130 | 140 / 140 | 12 / 12 | 260 / 260 |
| Chain | Arrival | 110 / 97 | 110 / 110 | 155 / 150 | 7 / 6 | 320 / 300 |
| Chain | Rotation | 6 / 6 | 117 / 117 | 135 / 135 | 3 / 3 | 240 / 240 |
| Chain | Offset | 6 / 6 | 117 / 119 | 135 / 135 | 3 / 3 | 240 / 240 |
| Chain | Longest path | 115 / 120 | 130 / 130 | 140 / 140 | 11 / 11 | 260 / 260 |

The first exploratory reverse case changed the chain itself. The
recorded replay keeps the same ten jobs and nine edges.
A later [service control](../../../../tools/coordination-controls/service.mjs)
replay on 2027-01-01 pinned all 16 deterministic p95 tuples and checked
the admitted route at every claim. For reverse chain arrival it observed
110, 120, 130, 2 and 220 in the column order above. Preserve the earlier
row as historical. The other fifteen tuples matched.

Keep rotation. Offsetting tied its p95 finish and raised the worst
flat finish from 135 to 140 in the forward order. The critical-path
policy delayed other branches even with perfect duration estimates.
These are synthetic controls with one service per position.

The original eight-completion candidate was measured on 2026-12-30.
The [new replay](#f--paid-attempts-and-verified-recovery) changes the
recovery interval. The [pressure replay](../../../../tools/coordination-controls/pressure.mjs)
uses the engine's admissions, leases, delivery, window and budget
governor. Position `p3` returned four facts. A separately admitted
last attempt returned five, giving 1,004 observations across attempts
and 1,000 in the final verified set. A shared throttle at tick 40
kept starts closed through 129. Exactly one probe entered at 130.
A second process with the same single-slot setting could start while
the first held a permit. Shared capacity ends at the process boundary.

| Request capacity | 402 sends | 403 sends |
|---|---:|---:|
| Fixed at one | 1,314 | 1,316 |
| Fixed at two | 722 | 722 |
| Fixed at four | 430 | 430 |
| Four with reduction and recovery | 436 | 436 |

The 436-tick row belongs to this earlier simulation. Recovery is a
policy simulated by the harness. The later
[pressure control](../../../../tools/coordination-controls/pressure.mjs)
produced 450 ticks without retry and 454 with retry on 2027-01-01.
These numbers do not establish automatic recovery in production.

All eight cases used 201 starts. The extra physical call followed
a confirmed refusal with zero charge. Each accepted simulated call
cost 1,000 microcents plus ten times its zero-based attempt index
plus the call number, one or two. Expected, itemized and governed
cost each came to 804,603 microcents. In a separate race the two
reader calls and the close each reserved 150,000 microcents.
The optional call was refused. Doubling the required closing output
then held the close with 300,000 microcents spent. Keep the fixed
policy. This comparison establishes no production rate or price.

**Memory sample.** Run `node --expose-gc tools/coordination-controls/pressure.mjs footprint`.
Five fresh processes each warmed one group and retained 16 at a time.
Per group the seven index pages serialized to 10,071 bytes, including
the superseded attempt, and the 200 current projections to 101,634
bytes. Median increases in V8 heap after forced collection were
241,444 bytes for the admitted plan and pool, 320,658 for the return
journal and observations and 8,939 more with all selections held.
Serialization measures the wire representation. The retained heap
includes host objects and grant references. These samples exclude
temporary serialization buffers, active contexts, provider streams,
histories and native allocations. Measure those in the packaged runs
before choosing a memory limit.

#### Mixed-route capacity under question pressure

Under [ADR-0281](../../../decisions/0281-reserve-read-only-work-through-verification.md)
a question retains its resident until teardown. Reserve the last
free resident when an independent ready position has a route in
the current window. Skip an unavailable route without changing the
position's destination, service order or ready time. If no such
independent position can run, serve the first eligible questioner
in normal rotation. Reconsider eligibility on every claim.

Against `d2f7caff7` the five new [pool controls](../../../../packages/core/src/engine/review-pool.test.ts)
failed and the eleven earlier controls passed. With one resident,
A open and B closed, a questioner on A and independent work on B
left the pool idle. The same problem occurred with a retained
question occupying one of two residents. A single pass over ready
work now grants A in both cases. When B reopens the eligible
independent job receives the last free seat. The tests cover shared
and distinct sections, overlapping independent routes and newly
released dependencies. The [comparison pilot](../../../../apps/cli/src/chat/comparison-run.ts)
sets `mayAsk: false` on every position. It cannot reproduce the
mixed workload by itself.

The focused run passed 99 tests in nine files, including all 16
pool tests, admission, provider window, route, audit, reservations,
delivery, coverage and engine limits. The pool tests cover the
200-position question controls, stop, expiry and ordering. No
resident, request or question ceiling changed.

### E–H · First independent review checks

Use the corrected local group receipts and [composition exercise](../../../../apps/cli/src/run-core/composition-run.test.ts).
Both durable budget choices were exercised from a snapshot taken
after `budget:authorization` recorded the pause and before either
display event. Reopening required the same owner, gate and amount.
Approval sent once.
Rejection sent nothing. A changed file during a child question
left both owners parked. Exact review after restoration rejoined
the original question. A released hold before dispatch and a released
hold after preparation each produced one invocation on the restored
database and one start for that node. A sibling failure and a
nonterminal sibling without a safe basis both refused before joining
an outstanding child. Charging an uncapped origin its full
estimate for an uncertain outcome left no capacity for the next sibling on a one-request cap.

An initial deadline experiment shifted the clock by 61 seconds.
That also elapsed the lease. The isolated deadline test advances
six seconds on a five-second root deadline while ownership remains
live. It observed the root timeout and zero requests. Keep ownership
loss and the root deadline separate. The manual replay clock now
starts after the original dispatch. Resetting it to the original
epoch correctly failed the clock check.

For the performance control, use the SQLite fixture in the
composition exercise with one serial call and a warning budget. Add valid distinct siblings to reach the stated
size. Wrap `reviewed.current` to count full checks between beginning
the root and final departure. Reset the counters immediately after
`prepareCompositionRun`. Require one actual scripted text request
and a `run:completed` terminal event. Measure
elapsed milliseconds with the local high-resolution clock. Schedule
a one-millisecond timer and include the gap up to departure. Each
cell is the median of three fresh workspaces. This control excludes
initial discovery, parsing and time spent by a real provider.

| Catalog files | Original checks | Corrected checks | Original checking time | Corrected checking time | Corrected elapsed | Longest timer gap, corrected |
|---:|---:|---:|---:|---:|---:|---:|
| 1 | 36 | 16 | 11 | 5 | 31 | 6 |
| 50 | 36 | 16 | 96 | 13 | 37 | 7 |
| 500 | 36 | 16 | 851 | 97 | 124 | 27 |

With 500 files, reducing duplicate walks alone left a median
451 ms gap under concurrent local workloads. The final version
checks each file on every walk, checks its shared directory chain
before and after the walk and lets input progress between durable
steps. Individual opens retain their directory checks. The final
three gaps were 27, 28 and 25 ms. CI tests use changed identities
and an observed event-loop turn. These samples do not establish
packaged keyboard latency or a percentile.

The dispute exercise now binds two source identities reporting 12
and 17 in the same unit. The criterion requires an eligible third
source and a distinct fresh reviewer. An empty receipt contributed
nothing. Withdrawing the original report, either original source
or the decisive evidence invalidated the exact offer. Both reuse
rules retained the dispute on an inconclusive check. The independently
verified case preserved the eligible 99 results and closed position
100. This remains an isolated evidence test.

On a delayed start, pausing spending preserved both first attempts
until release. Stop and expiry sent nothing. Withdrawing during
teardown hid the observations immediately. Final notification still
showed zero active workers and both late charges. The closing
reservation could use the remaining tenth when the next direct
worker could not start. At one unit over the cap the close refused.
A released credential refusal did not consume a delivery. Uncertain
usage retained its distinct state.

After the inventory tie correction, rerun the [service and pressure
controls](#ef--service-and-spending-controls). Fifteen service rows
reproduced exactly. For the reversed chain, the single-branch
`arrival` control now selects a ready successor at its original
inventory position. Previously it appended the successor behind
later inventory entries. Its p95 last branch start changed from
97 to 110 ticks, oldest wait from 110 to 120, last delivery from
150 to 130, late count from 6 to 2 and idle ticks from 300 to 220.
Rotation across branches remains unchanged. All eight pressure
cases reproduced their send counts, settlement and virtual times.
The additional memory sample reproduced the two serialized sizes.

### E–H · Second independent review checks

2026-12-30. Repeat the [SQLite controls](../../../../apps/cli/src/run-core/composition-run.test.ts)
on a real project tree and disposable history. With two serial calls,
authority changed while the first child was asking. Before correction
the parent started its sibling. After correction both waits remained
recoverable. Restoring and reviewing the files reopened the original
question. Each child advanced once. A rejection on a stale ordinary
gate also advanced the workflow before correction. Both answers now
require the reviewed tree. Advance the clock six seconds on a five-second
agent timeout. The earlier code committed the stale allowance. The repeat
kept only the pause and sent nothing. A reader waiting for a single
parent slot lost authority after the first call began. The repeat
retained the original unsent attempt. Restoring it produced two
physical calls, two start records and two costs across both runs.

At 80 × 24, display two and three real serial calls in Home. At 80 × 24
and 160 × 60 display 1,000 Turkish characters with a long destination
for [both worker commands](../../../../apps/cli/src/render/tui/native-prompt-lock.test.ts).
Each page fit the measured popup. The joined rows matched the
sanitized source. Only the painted final chord could authorize.
Both hosts reached the catalog worker's actual multi-turn limit
path with a one-turn parent, including a follow-up. These are
controlled keyboard and layout checks. Human studies remain separate.

Hold spending while the worker resolves its destination. The
[three outcomes](../../../../apps/cli/src/chat/comparison-host.test.ts)
kept one attempted reader apiece. Resume sent once. Stop and expiry
sent nothing. The first combined repeat carried provider pressure
from a previous test into these cases. Give each independent trial
a later clock while preserving the shared window within each trial.
All 20 cases passed in shuffled order with seed 451. Revoke a
class-based source and a plain object after delivery. Both withdrew
their former support. Starting the twenty-row comparison required
at most sixteen synchronous authority probes.

### E · Two routes, four readers and slow collection

The [scripted control](../../../../packages/core/src/engine/coordination-comparison.test.ts)
holds the first route for 25 waves. Only leases on the other route
constructed sessions. Each worker made one scripted turn for five
supplied observations. Eight accepted reports filled the collection
window. A further claim failed until the reader consumed the reports.
The run completed 200 distinct sessions, 100 per model, and verified
1,000 observations with a single difference. It held at most four
concurrent sessions. With two clock units per wave and three per
collection, the first verified result arrived at 2, oldest ready age
at claim reached 170 and the final collection ended at 175. These
are controlled clock values. This test covers scheduling under a
host hold. It does not measure network latency or the release workload
with independent physical reads.

### F · One disputed boundary and one chosen reviewer

Repeat the [delegation control](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
with `-t 'local verification'`. The same synthetic task, active
local profile, 10-second probe and USD 10 root ceiling apply on
both surfaces. The supplied rule requires less than ten seconds.
The disputed answer treated equality as a pass. An extra
[local check](../../../../packages/core/src/engine/review-verification.ts)
rejected the unsupported operator and verified the strict result
with zero model requests or cost.

For the independent route, offer `gpt-5.4` and the lower-priced
`gpt-5.4-mini`. Select only the former with high effort for one task.
Review discovery and dispatch separately. Both the actual request
and operator record matched the approved model and effort. The
cheaper recipient received no request. The task choice ended and
could not authorize a later handoff. Five scripted root calls cost
17,500 microcents and one worker call cost 10,000 under the tested
catalog. The ledger recorded all six once and no pending, unknown
or unverified usage. In one trial per host the scripted reviewer
corrected the operator. In a second it repeated the error. Grading
the delivered result against the original rule rejected both bad
answers despite successful delivery. No provider traffic occurred.
This measures the cost and permission paths of a higher-effort
choice. It gives no model a quality ranking.

### E–H · Cumulative checks

The additional round found three cases beyond the earlier regression
controls. Each failed before its correction. A 2,400-character input
question produced a 2,490-character note. Home now pages it before
opening the field. Reconstruct the question without changing internal
spaces. Answer on the last page and cancel during review in a second
trial. Advance the private v2 agent clock six seconds under a five-second
deadline. The result was a timeout with one start, zero sends and no
approved allowance. The same guard now applies to both active admission
profiles.

For a one-row group the earlier root offer requested 1,024 tokens on
both an authored 512 and a 32 token session. The corrected offer
preserved the independent reading's 1,024 token limit. The optional
check used the actual session's 512-token limit for disclosure, price
and dispatch. The session accepted the exact partition. The 32-token
session could not fit that partition and offered no approval. Across
the private budget, tree, channel, Home and comparison host repeats
216 cases passed.

The combined run timed out on one 100 × 30 Home HTTP approval.
The test sent its affirmative key after observing the legend, which
can precede Ink's flush. Wait for the actual current review to be
acknowledged before sending that key once. The repeat passed all
four variants. No change to the runtime protection or timeout.

### I · Release selection and pending work

2026-12-30. Repeat the [selection controls](../../../../packages/core/src/engine/release-review.test.ts),
the [grouping trials](../../../../packages/core/src/engine/review-grouping.test.ts)
and [host runs](../../../../apps/cli/src/chat/release-run.test.ts).
Use original synthetic JSON records supplied by a live source owner,
a read-only five-member tool host, actual child sessions, a scripted
text provider, a temporary SQLite history and one root governor.
These calls use in-process streams. They measure neither disk reads
of workspace files nor paid model quality. The reviewed contract
keeps release selection separate from a blind sample.

For 10 sections use 0, 10, 11, 20 and 21 differences. For 20 use
0, 20 and 21. Cluster differences in the earliest sections, then
disperse them across sections. Verify the exact first and spare
targets and all omitted subjects. The selection control reverses
every completed batch. The integrated test delays an initial
section in the clustered series. Across 16 host variants no
excess difference disappeared. Zero differences used 90 or 180
starts. An additional required check beyond the first 10 or
20 left a partial result and no automatic repair.

| Sections | Trial | Starts | Physical calls | Successful tool reads | Observations in supported results |
|---|---|---:|---:|---:|---:|
| 2 | Clean | 20 | 40 | 100 | 100 |
| 10 | Clean | 100 | 200 | 500 | 500 |
| 20 | Clean | 200 | 400 | 1,000 | 1,000 |
| 20 | Fifth read fails after claim | 199 | 398 | 994 | 990 |
| 20 | One approved replacement and its conditional check | 201 | 402 | 1,004 | 1,000 |

The last three rows shared a 900-member inventory. Both completed
runs read every distinct member. All approved
attempts had distinct child sessions. No single approval under a
200-start ceiling released either of the final starts. Removing an
input before admission used zero calls. The [accounting control](../../../../packages/core/src/engine/review-funds.test.ts)
also exercised one additional admitted retry. Its 403rd call is
a reservation exercise. The release reader never retries a send.
The [displacement control](../../../../packages/core/src/engine/release-assignments.ts)
keeps completed and running checks under their actual targets before,
during and after a correction. That control exercises the selection
book. The fixed integer procedure admits changed originals in a new
operation.

For 200 divisible items the measured control uses one simulated
assignment per group, four microcents of overhead, one per item
and three clock units of overhead. The [partition](../../../../packages/core/src/engine/review-grouping.ts)
preserves all 200 results with 1, 10, 40 and 200 assignments.
The corresponding totals are 204, 240, 360 and 1,000 microcents.
Only the last shape preserves a fresh reader for every item.
A five-item sample with four shared inputs, a batch of twenty
without overlap and 35 groups of five cost 348 microcents plus
20 for two changes. The sample counted once. No change committed
against a claim, answer, report, expiry, withdrawal, changed
budget, refusal or cancellation. These are controlled cost and
clock inputs, insufficient to recommend a grouping policy.

In both interactive hosts, require every page before approval.
Esc, refusal and stale authority gave no sends. A 20-minute
review retained the five-minute execution window. A 30-minute
offer could no longer start. Under a section hold the other
section finished its ten assignments and 20 calls. Resume
completed the 40 calls. Stop kept the gap. These tests exercise
the actual popup handlers and a controlled keyboard, with no
human or screen-reader qualification.

### J · Named readers and independent evidence

The [directed trial](../../../../packages/core/src/engine/review-exchange.test.ts)
began with one publisher, two eligible readers and a separate blind
execution. The initial two readings needed no parent action.
A missing independent original blocked use. Ninety-nine repeats
from a common origin and one contrary independent measurement
preserved the dissent in either order. A correction from seconds
to minutes retired both readers' conclusions. The blind reader
received no notice. Duplicate, stale and reordered delivery,
a cyclic dependency, eight outstanding questions and recovery
of a sequence gap use the same host queues. The recovery exercise
counts eight additional receipts.

The wider synthetic control used 200 assignments in 20 sections.
The 21 versions delivered 168 notices to eight named readers
per source. With reader 74 withdrawn there were 167 deliveries
and eight unresolved conclusions for that reader. Each correction
invalidated exactly 64 dependent checks synchronously before
enqueuing new work. A separate control first withheld a premise
without a second independent original. An eligible publication
then reached eight readers. When no receipt capacity remained,
a further correction reopened all 64 checks with zero new sends.
The [routing comparison](../../../analysis/agent-workflow-improvement/directed-communication-2026-12-29.md#a-routing-experiment)
gives 189 synthetic relay hops and 4,179 broadcast attempts. No
broadcast was enabled.

In the [CLI trial](../../../../apps/cli/src/chat/comparison-host.test.ts)
reserve four calls under one root. Dispatch the blind brief first,
then the two eligible recipients and a separate targeted check.
The four scripted requests contained identical original-only
messages. No private label or earlier decision appeared. Revoking
the shared observation affected only the two addressed applications.
A foreign project and a loss of access during connection lookup
each sent nothing. The initial control used a baseline of four
and an observation of four with a scripted answer of “different”.
The verifier refused it. The intended seven-versus-four control
passed with the same scripted answer.

The [paired scoring control](../../../../packages/core/src/engine/review-premise.test.ts)
seals four initial opinions with one error. Each alternative gets
400 simulated extra tokens. Use 20 time units, or 40 for the
two-hop relay. A fresh independent reading corrects one error in
both fixtures. The disabled and private repeats correct none and
preserve four agreements without new support. In the useful case
the challenge and relay each correct one error, or 2.5 per thousand
tokens, with three unchanged opinions. In the planted error case
the challenge introduces two and the relay introduces one. This
last comparison uses scripted verdicts for the scoring function.
It establishes no model benefit. Keep exchange off by default.
The same test file refuses a consumer that acknowledges the
project limit of four but uses zero. A later change of exception
invalidates the former passing application.

### K · Committed results and independent accounting

The [upgrade test](../../../../packages/db/src/migration-0074-upgrade.test.ts)
applied the journal through 0073. Create a reader 1 artifact, then
inject a failing final statement into a private copy of 0074.
The rolled-back database retained the old set and none of the new
tables. The compatible runner applied 0074, refused the new evidence
to reader 1, reopened the earlier set and passed the foreign-key
check after a second run.

Use the [storage controls](../../../../packages/db/src/session-review.test.ts)
with temporary SQLite files. Read a staged replacement through
a second connection. A failed promotion rolled back the new slot
and fenced the writer. The old child remained identifiable. A late
writer after removal could not recreate either capture. A second
cleanup removed nothing. Neither selective nor full evidence
removal deleted the opaque usage links. A damage control found
one lost slot. An expired group offered no results before cleanup.
The write-failure injection uses a SQLite trigger. It exercises
transaction failure without exhausting the host filesystem.

The [local reader](../../../../apps/cli/src/chat/review-recovery.test.ts)
recomputed 186 supported positions and the fourteen unstarted
positions twice. A damaged payload lowered the count to 185.
An empty observation set with a positive verdict supplied no
support. A changed policy withheld the list and selected view.
The storage and reader controls use independent local connections
and no provider or execution port.

The 100-position control used 96 complete positions, three gaps
and one dispute. A local replacement at 97 raised the count to
97 with gaps at 98 and 99. Withdrawing the original shared by 42
and 97 before or after capture left 95 supported, gaps at 42
and 97–99 and a dispute at 100. A callback after withdrawal
failed. The first test setup reused a prior worker identity.
The usage owner rejected that registration. The repeat gave
each replacement its own child and worker.

Repeat with [actual release readers](../../../../apps/cli/src/chat/release-run.test.ts)
for 20, 100 and 200 positions. A missing storage decision and a
copy of the consent object created no group. After consent the
post-launch fault left 18, 98 and 198 supported results. Restore
the failed reading and execute the remaining check. After live
close each repeated inspection gave the full set of 100, 500
and 1,000 observations with no new calls. Observed usage matched
the root ledger. Inject failures at first association and at
capture while a second root executes. The former sent nothing.
The latter kept its actual charges. The other root completed
40 calls in each trial.

In Home and standalone chat compare live work with a consented
local result. Inspect the storage terms, decline, revoke, exit,
approve, repair and select a saved result through Activity.
Removing the first source and its dependants removed ten positions
and preserved the second section. Refusing removal preserved all
positions. None of the offline controls sent a message. These
checks use a scripted provider and keyboard fixture. They do not
qualify production retention or human accessibility.

### I–K · First independent review checks

Also run the [mixed-route pool controls](#mixed-route-capacity-under-question-pressure).
The first review identified gaps at the boundary between local
allocation, physical work and saved evidence. Six new [reproductions](../../../../apps/cli/src/chat/release-run.test.ts)
failed against the reviewed code. All six passed after correction.
The two chat origins use the same keyboard fixture. This does not
establish a human accessibility result.

- With 16 seconds left, refuse a replacement that still needs a
  subsequent conditional check. With one second left, resuming
  cannot dispatch the first of 40 held requests. Keep the original
  reservation while a person considers a repair. A renewed reservation
  must match its owner and price. A refused operation has no power
  to renew the live window. Honor the smaller limit during overlap.
- Finish four source positions and claim four dependent comparisons.
  Lose the fifth read on one. Show eight starts, four supported,
  three active and one gap. Name the missing member, affected checks,
  attempt and section without claiming any further work. Rotate
  sections after service. A spare promoted to primary needs a fresh
  tentative binding. The source itself has no recheck slot. Reject
  unequal source pairs before commitment.
- Retire a clarification grant and its dependent answers and checks.
  Free the queue positions. Count peer disclosure at dispatch. A
  connection refusal before invocation gives no disclosure receipt.
  Inspect the final reply after the read. Text from an earlier
  request cannot fill it.
- Stop a branch before child association. Its siblings continue.
  Reverse association order and reopen. Attempt order follows the
  original claims. Withhold live evidence after another connection
  removes a held or completed operation. Removing unrelated work
  at position 4 or 12 preserves independent rechecks. Keep the
  close wait bounded and retain the underlying teardown owner.
- Choose a live-only launch or separately approve local retention,
  then launch. Recheck authority on display and input, including
  resize. Isolate damaged headers during paging. Repeating an
  already applied withdrawal leaves the current revision unchanged.
  [Reopen](../../../../apps/cli/src/db/open.test.ts) with multiple expired
  batches and one fresh review. Check the next live expiry and
  preserve the usage links.

In [six abrupt exits](../../../../apps/cli/src/chat/review-retention.e2e.test.ts)
stop a writer using a temporary database at the indicated boundary.
Each of two reopens produced the same result. The worker fixture
does not settle charges. Each existing usage owner remains uncertain.

| Exit | Supported | Unstarted | Usage owners |
|---|---:|---:|---:|
| Admitted | 0 | 200 | 0 |
| Pending | 185 | 14 | 186 |
| During promotion | 185 | 14 | 186 |
| Committed | 186 | 14 | 186 |
| Acknowledged | 186 | 14 | 186 |
| Removed | 185 | 14 | 186 |

The pending position remained pending after an interrupted promotion.
The removed position remained withdrawn. Reopening made no model call.
No interruption established full coverage.

### I–K · Second independent review checks

**Mixed routes.** The independent source-level check against
`02c37c7e6` agreed with the [capacity rule](#mixed-route-capacity-under-question-pressure)
on 105,928 decisions in 6,144 synthetic pools. It varied all
256 question masks for eight positions, one, two or four seats,
flat and paired dependency graphs and four changing route
schedules. A route set could contain neither, either or both
routes. Check feasible grants, attempt counts, retained questions
and completion. This is a reviewer observation. The five
reproducible controls live in the pool suite. Both reviewers
confirmed that [the comparison pilot](../../../../apps/cli/src/chat/comparison-run.ts)
uses only non-questioning positions. Its runs cannot establish
the mixed-route property.

**Fair service.** The separate release book had restarted its
cursor after its first batch to produce the eight-start early
trace. With twenty continuously eligible sections the first
four could then repeat before the others started. Preserve the
cursor. Require all twenty distinct sections in the first twenty
starts. For the prescribed early trace the test holds the other
sixteen sections only through the four comparison claims.

**Accounting.** The statement about no retries in the initial
release record described the intended policy. A scripted transport
500 with priced usage previously spent the answer allowance on
an identical first request. The [host controls](../../../../apps/cli/src/chat/release-run.test.ts)
now observe one request on that input. Require the tool-result
round before spending the second allowance, including the case
with a failed fifth read. Inject a failure after the reader join,
MCP close or output store close. Two sends, five reads and 7,000
microcents remain attributable. No verdict counts. The displayed
exposure remains unknown after an earlier operator stop. A
configuration getter failure before activation leaves the next
reservation available. An inherited route explicitly unable to
use tools refuses a release while remaining eligible for a
text-only comparison.

**Current use.** Revoke a consumer's permission for one applied
check. Other conclusions using the same report remain eligible.
Restoring permission cannot revive the old application. Revoke
only a producing release reader's permission. The live record
is withheld. For a saved review, delay teardown after reading.
Exit, withdrawal, loss of just the reader or expiry each leave
the slot pending. The original ledger settles. An interrupted
initial recheck has no retained copy of a comparison. During a
replacement, removal of the original also removes its committed
dependent. Removing an unrelated row preserves separate
observations and all eleven usage associations.

**Local inspection.** With twenty-two notifications spaced by
100 ms on the display clock, the two stop confirmations used
to lose their dwell. Preserve the displayed decision. The
summary and cost pages keep their positions. The selected
attempt refreshes through settlement. An expired page gives
up its content while still consuming the next key or paste.
These five refresh controls failed with the prior popup code
and passed against the correction.

**Retention latency.** A real SQLite writer held the lock while
maintenance checked an expired set. Assert a zero-wait claim,
restored timeout and cleanup at the next scheduled retry.
Ordinary writes retain their original retry policy. On a
200-position synthetic set with 186 supported rows, five warmups
then sixty samples yielded these local timings. The access
predicate was an in-memory policy. The full test suite ran
concurrently. This is an observation on this host.

| Read | Median | p95 | Maximum |
|---|---:|---:|---:|
| Full inspection | 6.100 ms | 7.604 ms | 12.114 ms |
| Same displayed revision with live access checks | 0.009 ms | 0.040 ms | 0.091 ms |

Rebuild on local or external writes or a change to the reader's
permissions. Recheck the audience and expiry on use. A changed
revision cannot authorize removal. The stamp is local to one
SQLite connection. It conveys no continuing permission.

### I–K · Additional cumulative checks

Two fresh reviewers inspected `0c19a9650..ac7526b94` together with
the earlier review corrections. Each independently rechecked the
[mixed-route rule](#mixed-route-capacity-under-question-pressure)
against the scheduling source. One observed 53,172 matching decisions
in 4,096 pools with six positions, four layouts, one through four
residents and 12,288 retained questions. The other observed 3,079
matching decisions in 216 pools with eight positions, one, two or four
residents and rotating route availability. The probes are reviewer
observations. Both confirmed the fixed pilot cannot reproduce the issue.

| Control | Before | After |
|---|---|---|
| Hold Enter on starts, spending and section pause in each popup origin | Six unintended resumes | Keep the hold through five 350 ms repeats. Accept a fresh Enter after 2.3 seconds |
| Hold immediately after the last physical send | A verified job stayed busy and held an unused conditional pair in all three cases | Wait for teardown, close with nine verified positions, eighteen sends, no resident and zero outstanding exposure. Refuse further resume |
| Change root spend while an otherwise affordable launch or repair is displayed | Both old approvals could run | Refuse the old choice. A new review permits the remaining two readers and four requests |
| Lose the exact execution after a successful use. Restore the same mapping before inspecting as operator | Five paths revived the prior use | Retire the affected edges through connection, queue or use. Losing the publisher invalidates both readers. Losing one reader preserves its sibling. A foreign caller has no effect |

Reproduce with the [release host](../../../../apps/cli/src/chat/release-run.test.ts)
and [exchange tests](../../../../packages/core/src/engine/review-exchange.test.ts).
The key checks use the actual popup reducer, host and a controlled
clock. The spending tests use an isolated chat governor and scripted
streams. None of these controls requires an account.

### I–K · Grant, forecast and live history controls

A separate read-only comparison of the [mixed-route allocator](../../../../packages/core/src/engine/review-pool.ts)
at `eb6dca0de` used 16,384 eight-position pools, all question masks,
one to four seats, four branch layouts and two changing routes,
including neither available. All 178,273 decisions agreed with the
independent selection. The probe included 65,536 questions. The
regression suite retains 16 deterministic tests.

| Check | Before correction | After correction |
|---|---|---|
| [Shared grants](../../../../packages/core/src/engine/review-exchange.test.ts) | Five paths restored at least one use of a lost reply, question or check grant | A single denial retires all affected uses. Other checks, original facts and independent readers survive. A new delivery can support a new use |
| [Divisible assignments](../../../../packages/core/src/engine/review-grouping.test.ts) | Both original and revised claims ran below the required remaining cost | Preserve 4,000 microcents and 4,000 ms initially. Require 2,000 of each after the sample and accepted change. Reserve 20 ms for close. A rejected claim consumes no start. A live claim removes exactly its own reservation from the pending set |
| [Historical evidence](../../../../packages/core/src/engine/review-recovery.test.ts) | Seven of eight direct controls failed. Ten exact rows could qualify as a complete release | Require the known layout, equal source pair, unique bindings and correlated capture. Preserve eight independent positions when one comparison and its recheck lose support |
| [Local history and live spending](../../../../apps/cli/src/chat/release-run.test.ts) | All eight new or strengthened checks failed. An adapter for the first chat was accepted in the second. The live view omitted 7,000 microcents across the last two calls before reader teardown. A 5.2 s spending hold lost two active readers | Refuse history across chats even on an existing page. Agree with the chat ledger during six teardown barriers and after settlement. Resume from a single sent request to 40 calls and 20 verified positions without replacing either reader |

The wait test preserves the operation deadline. It suspends the
five-second active work clock only during a deliberate hold at the
dispatch boundary. Active streams and route pressure continue to
consume time. The progress view counts acknowledged charges until
the settlement joins. It never releases a reservation on that basis.

### I–K · Reader checks and section controls

The independent [pool](../../../../packages/core/src/engine/review-pool.ts)
check on `2d2c3df5c` covered all 256 eight-position question masks,
one to four seats, one, two, three, four or eight branches, flat
and paired dependencies and three rotating routes, including a
closed window. Across 30,720 pools and 122,880 retained questions
all 738,132 claim decisions matched. The comparison pilot still
uses non-questioning lanes only.

| Scenario | Observed before the change | Corrected behavior |
|---|---|---|
| [Exchange](../../../../packages/core/src/engine/review-exchange.test.ts) and [rule](../../../../packages/core/src/engine/review-premise.test.ts) owner unavailable | Five checks failed. A prior use or a conclusion could return, or one reader prevented another from receiving a valid report | Clock and qualification close the exchange. Missing originals retire the affected reader’s uses and preserve the other reader. One exposure stays charged. A lost rule check invalidates prior completion |
| [Fifth read](../../../../apps/cli/src/chat/release-run.test.ts) after four successful reads | One lost grant in the scope, nested eligibility or physical read permitted a second request, including a thrown check | All three stop after one scripted send. Zero supported positions, no repair. The independent temporary read fault still permits repair |
| Tool calls in reverse order | The saved evidence opened with the last two readings | Both inspections restore target order for two primaries and two rechecks. Proof still verifies the actual observations by member |
| Section controls at 80×24 | Two 96-character names differed only at the hidden suffix | The reviewed ordinal remains visible in both popup origins and both renderers. Resuming the second section preserves the first hold |

### I–K · Approval lifetime and delayed decisions

On `2eee7e698` two fresh reviewers independently compared
[pool](../../../../packages/core/src/engine/review-pool.ts)
decisions with a reference. All decisions matched.

| Check | Pools | Retained questions | Claim decisions |
|---|---:|---:|---:|
| Engine | 46,080 | 184,320 | 927,494 |
| Host | 20,480 | 81,920 | 216,112 |

The release check covered 320 scenarios, 240 repairs and 33,835
settlements with one to twenty sections and one to four seats.
Removing an original and nine dependants preserved 21 usage links
and 147,000 microcents in the recovery check. These synthetic controls
do not measure provider throughput. All comparison pilot positions
remain non-questioning.

| Regression | Observation and corrected behavior |
|---|---|
| [Release order](../../../../packages/core/src/engine/release-review.test.ts) | With the first section paused until the second drained, checked and differing rows appeared in opposite orders. Both now follow inventory order. Attempts retain their actual order. |
| [Reader grant](../../../../apps/cli/src/chat/release-run.test.ts) | Five cases allowed a second send after one lost approval on the fifth read. A change to the host permission, policy, binding or retained connection, or a thrown lookup, now stops at one scripted send, zero verified positions and no repair. A temporary input read failure still permits review for repair. |
| [Exchange](../../../../apps/cli/src/chat/comparison-host.test.ts) | Both a false check and a thrown lookup could be forgotten before the next use. The reviewed grant now stays withdrawn. |
| Delayed confirmation | Six cases crossed completion, a gap or a repair generation. Stop now checks the outstanding work and original generation. Discard checks the revision. Both popup origins preserve the new result. |
| Fast reader | The adapter sent all 40 requests before the queued stop could run. Yielding to the event loop between batches permits the stop before further admission. |

### I–K · Section completion and failed storage

At `9de2ba143` the two [scheduler](../../../../packages/core/src/engine/review-pool.ts)
references matched all 154,799 decisions in 12,288 pools and 499,325
decisions in 30,720 pools respectively. They included 36,864 and
122,880 retained questions, rotating and closed routes, dependencies
and one to four seats. A separate release reference matched 19,503
settlements, 206 repairs and 146 partial acceptances in 288 scenarios.

- In the [engine](../../../../packages/core/src/engine/release-review.test.ts)
  a late pause or stop changed a finished section while its sibling
  still had work. Both regressions failed on the previous revision.
  Both actions now leave the revision unchanged. The engine preserves
  a hold on a possible second independent check and on an approved
  replacement.
- In [both popup origins](../../../../apps/cli/src/chat/release-run.test.ts)
  hold the first section until the other finishes. Delay the second
  section's stop confirmation. It used to block the first section's
  repair. After correction both cases preserved 18 verified positions
  in 38 scripted requests, one missing comparison and the offer for
  two more starts. The engine check reached 20 verified positions
  in 42 requests.
- Two SQLite write controls formerly lost the storage warning when
  the writer closed. Check before the first request and at capture.
  The popup and the Activity row now direct the operator to saved
  results and charges even after live access expires. No readings
  remain in the notice. The separate chat still completed in 40
  scripted requests. The failed writer retained zero verified results
  and the same cost as the chat ledger.

### I–K · Conditional order and released reservations

At `8a7ed04cd` the independent [pool](../../../../packages/core/src/engine/review-pool.ts)
reference matched all 266,416 decisions across 16,384 pools, two
and three routes, one to four seats and 65,536 retained questions.

| [Release](../../../../packages/core/src/engine/release-review.test.ts) control | Before correction | After correction |
|---|---|---|
| Hold each of three sections in turn. Vary the first differences in each other section from zero through eight. Use one to four residents | 588 of 1,944 decisions allowed an action on a finished section. A stop could prevent the last section's repair | All 1,944 matched across 972 schedules. Reserve each known first difference before considering spare checks in order. The calculation of possible work issues no assignment. An eligible repair still works |
| At one to twenty sections give one, half rounded up or all sections one difference each. Deduplicate identical sizes. Fail the first section's recheck | 37 of 57 offers required too many starts. At twenty sections and one difference, 181 spent starts led to a request for 201 | All 57 offered exactly one further start and completed on it. The jobs verified 5,971 positions in aggregate. With one difference at twenty sections, the new total was 182. Attempts and charges remained exact |
| [Host](../../../../apps/cli/src/chat/release-run.test.ts) with sixteen seconds remaining and two sections | A failed independent check kept a second reservation after selection had settled | The spare reservation fell to zero. One reader and close fit in fifteen seconds. The 40 calls reconciled with the chat. A separate replacement followed by another check still needs twenty seconds and was refused |

These controls used the built engine and synthetic observations.
The full 199 to 201 case still needs two starts and fresh approval.
An unsupported selected difference never becomes an unassigned place.

### I–K · Cumulative verification

The final functional review of `0c19a9650..e278a5924` found no
remaining issue in the controlled profiles. The independent allocator
matched all 6,515 choices across 576 cases. Five more sparse and
mixed releases each renewed one failed independent check with a
single additional start and exact settlement. The [mixed-route
regression](#mixed-route-capacity-under-question-pressure) remains
an engine test. Comparison workers never ask.

On the same revision, `pnpm coverage packages/ --maxWorkers=6 --minWorkers=1`
passed 14,982 tests with 13 skipped, 94.46% lines and 91.29% branches.
The LCOV totals below include all subdirectories.

| Package | Lines hit / measured | Branches hit / measured |
|---|---:|---:|
| Core | 33,763 / 35,201 | 15,090 / 16,427 |
| LLM | 17,817 / 18,400 | 6,761 / 7,298 |
| MCP | 2,748 / 2,822 | 1,223 / 1,314 |

The 403rd request here is a reservation exercise. A [later isolated
trial](#f--paid-attempts-and-verified-recovery) includes the actual
scripted retry. Synthetic grouping,
opinion comparisons and recovery trials do not establish reliability
on an installed, independently qualified real provider profile. Keep
the controlled pilots off by default.

## L–N · Controlled checks

Use [the implementation plan](implementation-plan.md#ln--operate-rehearse-and-integrate-a-change)
and the [study protocol](operator-study.md) independently. Codex ran
these development checks on 2026-12-30 on macOS arm64 with Node
22.23.1 and pnpm 9.12.3. All model responses and human choices in
this section are scripted. No paid accounts or real user data.

### L · Inspection during an active job

The [input routing checks](../../../../apps/cli/src/render/tui/chat-keys.test.ts)
cover both hosts. A fresh Ctrl+Down opens Activity during an ordinary
turn with a draft, approval, question or pending checkpoint. A modal,
an armed action, a competing shortcut or a repeated key cannot accept
a decision. Opening a turn-time view does not authorize a new run.
The separate idle gate still protects changes. The first exercise
failed ten new checks. After correction the focused controls passed.
The help row moved the last visible shortcut at one height. Review
the eight changed renderings for both hosts and color choices in the
[legend fixture](../../../../apps/cli/src/render/tui/legend-golden/legend.golden.json).

The [release control](../../../../apps/cli/src/chat/release-run.test.ts)
mounts Home chat and standalone chat in both renderers. At 80 × 24
without color, hold starts before the first dispatch. Keep the job
discoverable without regular workers. Inspect Activity, preserve the
draft and deliberately stop that job. All four mounts record zero
reader requests. This is keyboard and text-rendering evidence only.
Use the [operator study](operator-study.md) for unaided discovery
and actual screen-reader navigation.

In the [comparison control](../../../../apps/cli/src/chat/comparison-run.test.ts)
hold the first branch while another seat verifies the other 199.
Move the first independently checked difference to positions 1, 100
and 199 among those releases. Opening either origin must reach the
current evidence. Keep one announcement without source material and
invalidate a withdrawn view. Complete all 200 without a parent turn.
Six timing and origin combinations first missed the difference.
Six then failed the announcement control. Both focused repeats passed.
The harness uses an injected 200-position plan with a 1,200 ms reader
allowance. The attended pilot remains limited to its admitted size.
These controls do not establish packaged latency or accessibility.

A stop scheduled by the first send in a fast scripted batch
arrived after 20 verified positions and 40 calls. The drain now
returns to the event loop after a wake before admitting more work.
Recheck time, holds and permissions on the next pass. The focused
stop test left incomplete work, no later send and zero active readers.
An instrumented development run in Home at 80 × 24 reached the first
visible count at 578 ms, ten visible at 894 ms, the missing member
at 1,071 ms and a checked difference at 4,485 ms. The first batch
ended at 4,896 ms. The previous observation of all four views was at
4,401 ms, after its first batch ended at 4,360 ms. Both ended with
1,004 successful reads on 201 starts. The separate runs used a
busy machine and different observation points for peak concurrency.
Use the ordering to test responsiveness. No throughput comparison
is supported.

### M · From supplied inputs to a new run

Use the [portable cases](../../../reference/contracts/workflow-cases.md)
and [authoring steps](../../../reference/cli/chat-session.md#review-and-rehearse-a-workflow).
Enable only the selected operator preferences. A strict pinned read
feeds startup-mode revocation. Three controls failed before correction.
With a valid review open, disable examples during the first choice.
The open review keeps its original options. The next opening reflects
the new setting. In a separate test, a project layer with these keys
or a malformed operator preference refuses activation. Restoring the
file does not silently readmit a revoked automatic startup mode.

| Boundary | Direct check | Result |
|---|---|---|
| [Entry](../../../../apps/cli/src/authoring/procedure-flow.test.ts) | Begin from Home and from a narrower question in chat. Decline a rehearsal, accept a full one, decline the second write, save it separately, then reopen | No automatic launch. The existing unsaved draft survives. Only the question type reaches authoring. A refusal or a withdrawal while narrowing leaves no new draft |
| [Evidence](../../../../apps/cli/src/authoring/procedure-rehearsal.test.ts) | Run all 14 count examples and 12 approval examples, then reverse their order. Include one altered producer and four faulty guards | The six omitted inputs cause no node start. A duplicated right input can pass the equal baseline. Changing only the left input identifies the first incorrect producer. Either approval, A only, B only and always refuse fail 6, 3, 3 and 3 examples respectively |
| [Publication](../../../../apps/cli/src/authoring/procedure-store.test.ts) | Read back the exact YAML and companion independently. Race permission, a new file, directory replacement, edits and interruption | Preserve an existing target. The first write remains visible during an unsuccessful second save. A changed companion cannot retain prior evidence |
| [Launch from Home](../../../../apps/cli/src/home/run-host.test.ts) and [shell](../../../../apps/cli/src/commands/run.test.ts) | Execute ordinary split and join workflows through both existing owners, with a malformed sibling on the shell path. Vary A and independently vary two gate decisions | All three pairs of completed histories initially failed comparison. Use the engine's mapping for parallel, merge and human gate types. All three pairs now compare. A missing required input is refused. The case file cannot change a real run |
| [Decisions](../../../../apps/cli/src/commands/gate.test.ts) | Start 12 real parked runs with both decisions, both orders and concurrent submissions. Resubmit matching and conflicting decisions. Count guarded starts | Only both approvals reach the guarded step. A successful exit can accompany NO. A racing second owner checks for the outstanding decision before trying again |
| [One discrepancy](../../../../apps/cli/src/home/run-host.test.ts) | Compare B at 12 and 12, then 21 and 12. Change the file after handoff. Reopen, submit a wrong gate and then approve, reject or race Home against the shell | Equality needs no answer. A valid answer joins the one outstanding pause for that run and node. All three variants have one decision and one downstream execution. A late choice adds no event. A fresh run uses the revised definition |
| [History](../../../../apps/cli/src/authoring/run-comparison.test.ts) | Vary rule, declared route and tool grant separately and together. Remove start evidence, introduce gaps or alter ownership or admission | Eleven new incompatibilities initially passed. All 19 controls now distinguish eligible recorded behavior from incomplete or incompatible evidence. Nothing infers real performance, equal inputs or current grants |
| [Prediction](../../../../apps/cli/src/authoring/procedure-rehearsal.test.ts) | Repeat all six changes. Compare the outputs of fresh executions in memory. Replace A by D, hold B at 12 and 12, change C to 1 and 0 | No unpredicted output changes. B remains equal, C is new, D is equal and A was removed. Membership change expands the predicted set, including B's unchanged left producer. Removal proves no resolution |

The checked schedules in [core](../../../../packages/core/src/engine/coordination-comparison.test.ts)
took 8 ticks for the independent chains, 13 serial, 10 under throttling,
12 with a gate and 8 with a slow observer. These are scripted clocks.
The model-backed boundary control checks source span, operator, result
and the path taken. Keep provider qualification separate.

### N · Matched editing controls

Run the [ten isolated cases](../../../../apps/cli/src/engine/tool-host/integration-scenarios.test.ts)
with the same four public documents for one sequential reader and
four concurrent read-only capabilities. Supply the same contract,
implementation, consumer and unrelated local edit. The proposal uses
the public evidence and a scripted rule. The independently specified
test checks the consumer before and after publication. The root's
native edit is the only permitted change. Retain contradictory
recommendations and collapse repeats. The first draft sorted the
caller names and moved the existing start. The comparison caught the
unnecessary reordering. Insert missing declarations before stop
without moving existing callers.

Use the trial's monotonic times. Start after fixture creation and
the initial observation. Stop the analysis clock after collecting
the same files and computing the proposal. Stop the total clock
after checking the actual file list, content and held-out consumer.
Exclude cleanup. One warmup of all forty combinations preceded seven
measured repetitions. Alternate the order of solo and concurrent
within each repetition. Each mode has 70 planted faults and 70
passing controls. Values in milliseconds use the median and nearest
rank p95. These timings cover local I/O and fixture work. They cannot
measure human effort, remote inference or model quality.

| Readers | Analysis median | Analysis p95 | Total median | Total p95 | Escaped | Unneeded edits | Scripted decisions |
|---|---:|---:|---:|---:|---:|---:|---:|
| One | 1.862 | 2.469 | 26.604 | 56.735 | 0 | 0 | 84 |
| Four | 1.214 | 1.759 | 25.639 | 55.388 | 0 | 0 | 84 |

Each mode had 70 single-file approvals and 14 supplied clarifications,
zero model requests, zero billed usage and no other changes. Separate
the timing fault and packaging omission. Repeat ten times with the
package available early and late. The ordering fix alone leaves the
missing package on macOS in both schedules. Restoring only the missing
package still fails on late completion. Both changes together pass
both platforms and both schedules. These are scripted platform names.
The native tests ran on macOS only.

### L–N · First review corrections

Three independent reviewers examined the controls, workflow evidence
and root editor at `a1143f5b9`. The reporting reproduction also came
from a separate sample of the same tree. Run the following checks
after building the workspace.

```sh
pnpm --dir packages/authoring exec vitest run src/procedure-comparison.test.ts src/effective-workflow.test.ts
pnpm --dir apps/cli exec vitest run src/authoring/{procedure-flow,procedure-rehearsal,procedure-store,run-comparison,ci-diagnosis}.test.ts
pnpm --dir apps/cli exec vitest run src/popups/integration-session.test.ts src/engine/tool-host/integration-{review,recovery}.test.ts
RELAVIUM_INTEGRATION_QUALIFICATION=1 pnpm --dir apps/cli exec vitest run src/engine/tool-host/integration-scenarios.test.ts --maxWorkers=1 --minWorkers=1
```

#### L · Card and control ownership

The [four mounts](../../../../apps/cli/src/render/tui/home-flow-popups-hosts.test.tsx)
combine Home and standalone chat with inline and alternate screens.
While a card is pinned, open Activity, paste an answer and try a
confirmation. Neither reaches the card. Return and check that the
question, approval or checkpoint fits. Use the second numbered answer
after the typing guard clears. Preserve the draft. In a separate test,
repeat Enter 550 ms after closing Activity with Enter. No answer is
selected. Move to the second answer and confirm deliberately.
Keep the question overview's page during the overlay. An actual resize
still requires fresh inspection.

With the first correction, skipping all measurements without keyboard
control broke both [external suspension tests](../../../../apps/cli/src/render/tui/tool-review-host.test.tsx).
Restrict the exception to layout hidden by the parent. Reacquire
visibility after a measured flush. All 18 focused checks passed.

Open the [release dashboard](../../../../apps/cli/src/chat/release-run.test.ts)
over a draft using Ctrl+Down. Keep the first section selected until it
drains while the next section stays paused. A disappearing action
cannot move approval to the next section. The [200-position
comparison](../../../../apps/cli/src/chat/comparison-run.test.ts)
uses a popup test host with two origin labels. The six cases retain
the selected reading and its scroll offset during settlement. Withdraw
access after the final return. Neither the immutable frame description
nor the active snapshot retains the old observation on inspection.
This check covers popup behavior. Use the mounted controls and the
[operator study](operator-study.md) for terminal and human evidence.

#### M · Changed obligations and historical evidence

In the supplied comparison change just the independence requirement on
A. Keep `baseline`, every input, the same definition and the other two
pairs. Reverse the comparison as a second test. Both [cases](../../../../packages/authoring/src/procedure-comparison.test.ts)
failed before correction with an empty advisory list. The earlier result
stays historical, with reason `objective` and an unverifiable finding.
The overall comparison remains ineligible. The definition is unchanged
and there are no changed inputs. The affected steps in execution order
are `al`, `ar`, `combine`, `check` and `answer`. Add a change to `br`
and require the additional input dependency. With missing evidence,
changed membership or ambiguous bindings require the full plan.
The [CLI](../../../../apps/cli/src/authoring/procedure-comparison.ts)
shows the two bindings, units and rules. A rehearsal still executes
the full graph. All eight comparison tests passed. The two focused
authoring files passed 15 checks and the five CLI files passed 66.

Repeat after warming the rehearsal sandbox. A pending abort can now
interrupt the suite. Check elapsed time independently at each boundary.
Preserve prior failures when rechecking only one example. Distinguish
a saved workflow from a failed refresh or separate companion write.
Offer the composition owner before resolving a child. Count actual
template reads and check every durable start against its frozen
definition and attempt before collapsing history rows. The local
read uses bounded summaries. Label the last terminal and omitted
activity explicitly.

#### N · One root, independent checks

In the [isolated editor](../../../../apps/cli/src/chat/integration-editor.ts)
one existing session supplies a current candidate and observes separate
file and command decisions. The registry, policy, native adapter,
SQLite journal and undo owner retain their normal responsibilities.
Bind the observer to that session, turn, slot and tool. Require a fresh
prepared claim at dispatch, a committed disposition on return and the
matching full candidate. Independently check actual selection. A
missing receipt, refusal, intervening edit or lost ownership cannot
support success. Keep command uncertainty and denial visible after a
later edit. The [popup](../../../../apps/cli/src/popups/integration-session.test.ts)
requires reading the proposal and separate deliberate agreement.
Approval grants no tool rights. The injection is limited to controlled
hosts. Nothing enables general autonomous integration.

The [two-file controls](../../../../apps/cli/src/engine/tool-host/integration-recovery.test.ts)
exercise both reader arrangements. Before the second write, edit its
target and an unrelated file, also trying different bytes of the same
length. Both edits survive. Interrupt separately after the first and
second publication before acknowledgement. Preserve the originals.
Report the unconfirmed outcome and do not replay it. Only the complete
control can verify. The [native fixture](../../../../apps/cli/src/engine/tool-host/integration-review.test.ts)
also runs a different passing test and an empty selection. Neither
establishes the claim. Restore the fault in a separate project to check
the observer. The [26 resolver cases](../../../../apps/cli/src/config/resolve.test.ts)
also exercise the display source, actual admission, unchanged depth and
budget. Two missing artifact observations alone leave the cause open.

#### N · Matched runs after review

Replace the earlier timing comparison for the revised fixtures.
Alternate the first method on successive repetitions after one paired
warmup per case and fault state. Measure five trials of each of ten
scenarios in both states per method. Retain the timings returned by the
committed test. Use median and nearest-rank p95 in milliseconds.

| Readers | Trials | Analysis median | Analysis p95 | Total median | Total p95 | Maximum total | Escaped | Unneeded edits | Scripted decisions |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| One | 100 | 1.6208 | 2.3480 | 25.8809 | 67.7705 | 73.9697 | 0 | 0 | 110 |
| Four | 100 | 1.0404 | 1.4388 | 24.3582 | 67.6661 | 69.8939 | 0 | 0 | 110 |

Each method records 50 proposed edits, 50 independent verification
decisions and ten clarifications. No paid calls. Native tests ran
on macOS arm64. OS names in the fixture are synthetic. In the
separate read-count trial after five warmups, alternate cold and
warm inputs for 30 jobs. Each cold job includes ten distinct misses.
The original took 2,000 reads, the corrected version 1,000. Warm
inputs needed zero in both versions. Every output matched. The
median and p95 were 0.0453 and 0.0929 ms before the change on cold
inputs and 0.0416 and 0.0596 ms after it. Warm values were 0.0175
and 0.0447 ms before and 0.0154 and 0.0254 ms after. Grade work
and correctness here. These local timing samples cannot establish a
speed advantage or platform qualification.

### L–N · Second review corrections

Use the [first review commands](#ln--first-review-corrections) and
the following independent checks.

```sh
pnpm --dir packages/core exec vitest run src/engine/integration-review.test.ts src/tools/{registry,builtin-input-admission}.test.ts
pnpm --dir apps/cli exec vitest run src/chat/comparison-{run,host}.test.ts src/popups/activity-tree.test.ts src/render/tui/home-flow-popups-hosts.test.tsx
```

#### L · Withdrawal under load

Hold the first of 200 positions before sending. Drop access while
inspecting the only difference after it arrived first, 100th or
199th among the remaining readers. In each case keep the overview's
pause selection through insertion, navigate to the finding and
inspect the actual values. After withdrawal the displayed detail
and cached rows disappear. Release the remaining position. The
withdrawn result retains zero supported positions and no active
readers. Exactly 199 sends, no parent submission. Six of six passed
at 80×24 without color, Home chat on the alternate screen and
standalone inline. The separate deterministic popup checks cover
announcement, offset, completion and withdrawal after settlement.
These use a controlled owner. They do not raise the host's reader
limit.

Keep the closing Escape repeat with Activity in all four mounted
question cases. A new press still belongs to the current card.
Withdraw a root check with its cancellation decision open. Return
to progress and show settlement with no protected detail. Keep
Dismiss unavailable until the outstanding use settles. Retain its
late charge of ten microcents separately from reader spend.

A fresh check of [route capacity](#mixed-route-capacity-under-question-pressure)
compared 25,139 claims with a reference selection over 1,500 schedules
of 15 jobs, three sections, three routes and one to five slots. No
mismatch. The comparison pilot still uses readers with questions off.

#### M · Limits of a passing sample

An independent run on `f92de6cea` confirmed [the obligation
change](#m--changed-obligations-and-historical-evidence) in both
directions. For pair A only, keep equal graphs and all input values
fixed. Both rehearsals execute all eleven steps. Both comparisons
list `al`, `ar`, `combine`, `check` and `answer` in plan order.
The prior finding is historical and unverifiable. There is no
definition or input change and no comparable conclusion. A second
change to the right input of B expands the set. Unknown evidence
requires all eleven steps.

Remove required companion controls while retaining a passing
baseline. Either direction now requires the full plan. Show missing
controls on both sides. A second incomplete rehearsal cannot
resolve an earlier finding. Retain prior observations across a
narrower rerun of the exact same bytes, label their origin and
withhold a full-suite claim. Check a null observation at `al` before
the downstream execution count at `check`. Identify `answer` as
affected. For history, require one matching start per durable step
even when an approved budget continuation starts attempt one again.

Interrupt each separate publication while awaiting its receipt.
Both resolved calls identify what was saved. Both failed calls
identify the destination to inspect before retrying. No retry or
launch. These four outcomes use controlled publication callbacks.
The native keyboard cases separately exercise both actual saves.

#### N · Operation and candidate identity

The editor uses a private [registry check](../../../reference/shared-core/tool-registry.md)
after ordinary admission. Check the real write path and content, or
the executable identity, literal argument sequence and observed
context of a local check. Reject invocation overrides in this pilot.
Keep an input generation separate from the view revision. The host
must change its identity for every relevant edit including a
restoration. Check it before dispatch, during inspection and at
settlement. Raw inputs never enter the Activity report.

Run the temporary project through actual permissions, registry and
SQLite journal. A different selection, file, replacement or configured
environment cannot execute. Temporary edits around a command, later
edits, changed context and a previously observed conflict cannot
support a current claim. Inspecting expected bytes before the applied
receipt leaves a pending file and permits later verification.
Repeated findings keep one source. Invalid findings cannot attach.
These controls require an explicitly injected editor. Ordinary
command, undo and recovery ownership is unchanged.

### L–N · Review across all changes

On `d681eeed3` three independent reviewers reproduced five cases.
Exercise the [comparison](../../../../apps/cli/src/chat/comparison-run.test.ts),
[worker alerts](../../../../apps/cli/src/render/tui/agents-panel.test.tsx),
[history](../../../../apps/cli/src/authoring/run-comparison.test.ts),
[operation](../../../../apps/cli/src/engine/tool-host/integration-review.test.ts)
and [review screen](../../../../apps/cli/src/popups/integration-session.test.ts)
with the [core transitions](../../../../packages/core/src/engine/integration-review.test.ts).

- L · Remove only the optional check's authority. With the independent
  readings still available, retire the cached preview and verdict,
  return from cancellation confirmation, abort a pending request and
  account for its late settlement. Restoring the grant cannot restore
  its decision. Keep a concurrent unresolved worker alert in Activity
  at 40 and 80 columns.
- M · In one stored example, change the terminal attempt alone. In
  another, move the terminal to a declared node that never started.
  Neither can support a history comparison. A node with no events
  remains a legitimate unstarted definition. Match the latest start
  through page boundaries, including a budget continuation that reused
  the attempt number. The reviewer also verified both independence
  changes with five affected steps, eleven executed and no comparable
  result.
- N · Request verification while an expected write still awaits its
  receipt. Refuse the request. After the receipt the same verification
  can start. Keep all other mismatches stale. With no matching finding
  for a proposed change, identify each unsupported file. No confirmation
  is offered even if a contradictory proposal is present.

The new probes initially failed in one core and ten CLI cases. The
corrections passed all 30 core and 320 CLI tests across the focused
files, including a repeat of the eleven popup tests after aligning
the expected separator with the plain display.

### L–N · Second cumulative controls

Three new reviewers compared `e83d8c7ee..8177c7418`. Repeat the
[previous controls](#ln--review-across-all-changes) and the following
probes. All six confirmed issues reproduced before correction.

- L · Subscribe to the actual popup, then withdraw only the additional
  check. Two synchronous snapshots retained the old agreement before
  the correct final view. Keep the guard in force while clearing
  cached steps. No subscriber saw a retired verdict or exact preview
  on repeat. This observation concerns snapshots. It does not establish
  a physical repaint. In [both hosts](../../../../apps/cli/src/render/tui/home-flow-popups-hosts.test.tsx)
  and both renderers, close Activity above a checkpoint with Ctrl+C,
  wait 550 ms and send its explicit repeat. Four accidental stops
  became four retained decisions. A new press still stopped the work.
  Expire a release at first refresh. The closed popup now attaches
  neither a subscription nor a polling interval.
- M · In the [keyboard journeys](../../../../apps/cli/src/authoring/procedure-flow.test.ts)
  change only the independence rule for A. Choose baseline on both
  sides, then read through the last page. The protected viewer had
  converted product separators to Unicode code points in both journeys
  and in history. Change the generated wording while preserving the
  protective projection for source text. The two directions report
  an unchanged graph and a change of objective. A is historical and
  unverifiable. The ordered steps are `al`, `ar`, `combine`, `check`
  and `answer`. No unrelated step appears.
- M · Change a completed step's durable status alone to failed or
  running. Replace the completion with a skip in a separate history.
  Refuse all three. A valid retry reaches completion with two starts.
  A running row for its already failed attempt blocks comparison.
  The budget continuation with the same ordinal still works.
- N · After the expected write, change and restore another input,
  both before the first inspection and after observing the expected
  candidate during publication. Both used to allow verification.
  Count each change. Only the approved publication can advance the
  counter while awaiting the receipt. A genuine single publication
  remains eligible. The isolated pilot depends on an owner that can
  account for these changes. Ordinary system notifications alone
  cannot establish that guarantee.
- N · Keep exact session permission for the same executable and
  arguments in Ask. The reviewer withdrew the suggestion to remove
  it after checking the [current distinction](../../../reference/cli/command-permissions.md)
  between session consent and retired project grants. The actual
  command and file owner control exercises both paths.

### L–N · Third cumulative controls

Use the [keyboard](../../../../apps/cli/src/render/tui/home-flow-popups-hosts.test.tsx),
[comparison](../../../../apps/cli/src/chat/comparison-run.test.ts) and
[release](../../../../apps/cli/src/chat/release-run.test.ts) fixtures.

- Close Activity with Ctrl+C over a checkpoint. Wait 550 ms, move
  down and repeat the same held key. The repeat used to stop the
  checkpoint. In both hosts and both renderers it now takes a new
  press. Also check Escape, release, and input without event labels.
- Inspect gap 2 while gap 1 replaces it at the head of the list.
  Return to reading 2. Withdraw the optional comparison check
  during inspection. Preserve the selected member and hide the
  withdrawn information on every notification.
- In the [history tests](../../../../apps/cli/src/authoring/run-comparison.test.ts),
  insert both a skip and a dispatch for one node, reverse attempts
  in both tables, or omit a predecessor. Refuse the comparison.
  Then cancel in retry backoff or pause a second dispatch for a
  budget decision. The first history ends in failure. The second
  finishes on another attempt 1. Both must remain readable. Check
  the writer's actual updates across attempts sharing an ordinal.
- In the [registry test](../../../../apps/cli/src/engine/tool-host/integration-review.test.ts),
  prepare an unrelated command in the expected slot. While it is
  pending, dispatch the intended check in another slot, another
  session or another turn. All three could give credit to the wrong
  operation. Require refusal before that dispatch. Replace the row
  ID after a good check and require an uncertain result. Recheck
  one command with the identical live claim as the registry does
  before release. Refuse a copy. An initial one-use guard also
  refused the legitimate second check. All 27 cases passed after
  correcting that guard. No change to command release authority.

The independent reviewer also compared 128 pairs of rehearsal
results. Both changes to the first independence requirement kept
all eleven executed steps, flagged exactly five for review and
left the first pair historical and unverifiable.

### L–N · Fourth cumulative controls

- L · Hold Ctrl+N inside Activity, close it with Escape, then repeat
  Ctrl+N after 550 ms. Before correction all eight approval and
  checkpoint combinations lost the card. Repeat with Home and
  standalone, inline and full screen. All twelve mounted controls,
  including the question cases, passed. Preserve the unlabelled
  Escape guard too. With three visible rows, scroll the inspected
  member `m4` down one line before withdrawing the separate
  model check. Its offset fell to zero. Replacing the report in
  place retained one. All 66 comparison tests passed.
- M · In a [temporary Git tree](../../../../apps/cli/src/authoring/procedure-store.test.ts),
  publish from a subdirectory, first without a catalog and then
  with an outer workflow of the same name. Initial reload and
  duplicate checks failed respectively. Check the exact published
  file, keep both examples and workflow inside the reviewed project
  and retire the view when a nearer catalog appears. All 19 passed.
  In [recorded histories](../../../../apps/cli/src/authoring/run-comparison.test.ts)
  insert an early, repeated, foreign or missing gate decision. All
  four contradictions used to admit comparison. Refuse each and
  keep legacy and current decisions and a pending cancellation.
- N · Use [registry and SQLite](../../../../apps/cli/src/engine/tool-host/integration-review.test.ts).
  Refusing release before spawn used to display an uncertain result.
  Preserve the explicit denial after discard. A failed discard stays
  uncertain. The first implementation could also label a previous
  passing observation with the current command despite exit 1.
  Attach the actual preparation to the trusted test observation.
  Reject copied claims, explicit foreign evidence and exit 0 when
  the observed command exited 1. All 32 controls passed.

The M reviewer also checked 4,096 pairs across eight independence
masks and eight successful examples on each side, 16 conservative
fallbacks and the empty, one-pair and 20-pair suites. No predicted
output change was missed. On `e6659ae6e` the author repeated the
nine scheduling and limit suites (101), procedure comparison and
effective definition (16) and the CLI rehearsal suite (15). All
132 passed.

### L–N · Fifth cumulative controls

Close Activity with Escape after pressing Ctrl+R. After 550 ms send a
labelled Ctrl+R repeat. The approval's denial field used to open on
all four mounted combinations. Confirm the field stays closed and the
card remains pending. The isolated control covers Ctrl+N, Ctrl+Y,
Ctrl+R, Ctrl+G and Ctrl+S through release and a fresh press. All 17
focused controls passed.

Compare manual runs of one approval node. Approve the first. Let a
500 ms reject deadline expire on the second. The engine records
`node:failed` with `run_timeout` directly after the wait. The initial
comparison rejected this valid sequence. The reviewer repeated the
command with SQLite and confirmed that the expired run now appears.
Nine ordering controls passed including refusal of a late decision.
The reviewer also passed 410 focused tests and 128 rehearsal pairs.

## O · Qualification on macOS arm64

Test the implementation on `development` from `9d9823b07` through
`640979e56`, using Node 22.23.1 and pnpm 9.12.3. Earlier observations
retain their own revisions. No participant, paid service, production
data, new account or release. See [the six decisions](#o--scope-of-the-six-claims)
before interpreting the numbers.

### O · Changing routes and obligations

Run the [pool controls](../../../../packages/core/src/engine/review-pool.test.ts)
and [rehearsal controls](../../../../apps/cli/src/authoring/procedure-rehearsal.test.ts).
For scheduling, use four sections, each with one job on each of two
routes, one to seven questioners in three arrangements and widths one,
two and four. Each question holds its resident until answered. Exercise
every three-window sequence twice in succession before opening both
routes for the drain. Compare each grant with the least recently served
eligible section, using the admission index to break ties. First restrict
the final seat to independent work if such a job can actually start.
All 576 schedules dispatched and settled eight positions exactly once,
with no residents left. This covers mixed eligibility that the ordinary
comparison pilot never encounters.

For reporting, rehearse the same baseline once for each of eight
independence settings across the three pairs. All eight executions
visited all eleven nodes. Compare all 64 ordered combinations. The
eight unchanged controls had no affected steps. Each of the other 56
comparisons withheld comparability and marked exactly the changed
pairs historical and unverifiable. The affected set matched the two
producers of each changed pair plus the three shared consumers. This
comparison holds the graph, input values and membership constant.

### O · Balanced assignments

Run the five inventories in the [comparison test](../../../../packages/core/src/engine/coordination-comparison.test.ts)
with [the specified inputs](implementation-plan.md#divisible-assignments).
All 50 scripted agent jobs and five local transform executions returned
the 200 expected dispositions, including all five differences, in
inventory order. No correction or operator intervention. Each agent
job had one call per assignment. Measured peak outstanding assignments
were one in serial trials and the smaller of four and the team size
in overlapping trials. A scripted response does not measure physical
provider concurrency.

| Readers | Rows each | Scripted microcents per job | Serial ticks | Overlapping ticks |
|---:|---:|---:|---:|---:|
| 1 | 200 | 3,500 | 213 | 213 |
| 4 | 50 | 14,000 | 222 | 63 |
| 20 | 10 | 70,000 | 270 | 75 |
| 100 | 2 | 350,000 | 510 | 135 |
| 200 | 1 | 700,000 | 810 | 210 |

All 3,250 scripted calls reported ten input and five output tokens
each. The session cost events summed to 11,375,000 synthetic
microcents. No billed requests or separate planning and closing calls.
The final ten ticks account for local close in the schedule. The local
transform needed no model calls. Smaller teams cover the same items
here because no reviewer count was required. Fixed synthetic token
counts do not predict actual token use for a longer batch. Retain
the local method. The control does not show an automatic routing
benefit or address blind independence.

The [short-position control](../../../../packages/core/src/engine/review-admission.test.ts)
submitted unique independent assignments, four seats and one
replacement. Plans with 199 or 200 positions allowed 200 or 201
attempts respectively. Submissions with 201, 256 and 257 positions
stopped before scope review or a quote. This is a limit on positions
in one admission. A replacement allowance cannot start another primary.

### O · Local limit reading

Run the [local protocol](implementation-plan.md#local-rule-comparison)
on macOS arm64, Node 22.23.1. The first experiment used `9de2ba143`,
the second `8a7ed04cd`. The engine fixture checked both paths with
the expected response first. It then used the same provider seam for
the local model. The graph needed the two named branch outputs and an
ordered merged result. A session needed a completed turn per source.
The columns for span, fields, decisions and full reading count ten
sources each. A complete pair needs both readings and the correct path.
Timings cover the entire pair, in milliseconds. The first job includes
model startup. No remote service or billed calls. Local compute cost
was unpriced.

| Prompt | Language | Entry | Pairs | Path | Span | Fields | Decisions | Full reading | Complete pair | Median | Max | Input tokens | Output tokens |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | en | session | 5 | 5 | 0 | 0 | 1 | 0 | 0 | 7404 | 13460 | 679 | 753 |
| 1 | en | graph | 5 | 5 | 0 | 0 | 1 | 0 | 0 | 7415 | 8154 | 679 | 753 |
| 1 | tr | session | 5 | 5 | 0 | 0 | 5 | 0 | 0 | 7546 | 7728 | 789 | 733 |
| 1 | tr | graph | 5 | 5 | 0 | 0 | 5 | 0 | 0 | 7880 | 7929 | 789 | 733 |
| 2 | en | session | 5 | 5 | 0 | 1 | 1 | 0 | 0 | 9158 | 14317 | 1059 | 746 |
| 2 | en | graph | 5 | 5 | 0 | 1 | 1 | 0 | 0 | 8903 | 9157 | 1059 | 746 |
| 2 | tr | session | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 8549 | 9175 | 1409 | 735 |
| 2 | tr | graph | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 8794 | 9263 | 1409 | 735 |

In two separate diagnostic calls on the first English pair, both
spans included the source heading. Both misattributed the profile
and subject. Their decisions at 9, 10 and 11 matched two probes
and zero respectively. The two calls used 136 input and 152 output
tokens. They are outside the comparisons. Never count a terminal
engine state or one accurate probe as a verified rule.

Across the two development trials the 80 local calls used 7,872
input and 5,934 output tokens. Each arm reached the expected path
in all five cases per language, with zero fully supported pairs.
Changing the heading instruction did not establish reliable
attribution or decisions. Keep this profile unqualified.

In [the final wording control](implementation-plan.md#separate-source-headings)
on `a1143f5b9`, identity stayed outside the clause and a worked example
was included. Both changes were made together. All 40 readings had
an exact span and all rule fields. Only 24 returned the three correct
decisions. Eight of twenty pairs passed in full. All paths completed.
This consumed 5,616 input and 2,194 output tokens.

| Language | Entry | Pairs | Path | Span | Fields | Decisions | Full reading | Complete pair | Median ms | Max ms | Input tokens | Output tokens |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| en | session | 5 | 5 | 10 | 10 | 6 | 6 | 2 | 6291 | 14462 | 1249 | 654 |
| en | graph | 5 | 5 | 10 | 10 | 6 | 6 | 2 | 6236 | 7141 | 1249 | 654 |
| tr | session | 5 | 5 | 10 | 10 | 6 | 6 | 2 | 4297 | 4751 | 1559 | 443 |
| tr | graph | 5 | 5 | 10 | 10 | 6 | 6 | 2 | 4590 | 4833 | 1559 | 443 |

The local model can reproduce the inputs while computing the wrong
relationship. Keep the independent deterministic oracle. Withhold
quality, reliability and relative speed claims for this route.

### O · Controlled release trials

The [release measurement](../../../../apps/cli/src/chat/release-qualification.test.ts)
uses the [protocol](implementation-plan.md#o--qualification-and-rollback).
These first measurements used the accelerated test renderer on
`640979e56` with a 1,000 fps limit. They measured availability of
the Activity popup model. Keep these diagnostics separate from
[the host frame limit](#o--host-frame-limit). To reproduce this
table use that earlier revision on Node 22 after building the workspace.

```sh
RELAVIUM_RELEASE_QUALIFICATION=1 pnpm --dir apps/cli exec vitest run src/chat/release-qualification.test.ts --maxWorkers=1 --minWorkers=1
```

Each line below reports the maximum of five measurements in
milliseconds, the nearest-rank p95 in that small cell. Home and
standalone are actual mounted renderers. The source owner, decisions
and provider are controlled. The renderer clock advances for key
debounce only. The table uses wall duration. Activity is time from
the first navigation key until the activity popup is available.
The first number on screen includes approval and mounting the
review. Ten indicates at least ten verified positions with
progress visible. Lag uses sampled verification to display.
Reopen includes two complete inspections after closing the job.

| Profile | Launch | Activity | First | Ten | Checked difference | Lag | Missing member | Verified total | Reopen |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Home 20 clean | 59 | 256 | 425 | 531 | 633 | 21 | - | 664 | 10 |
| Standalone 20 clean | 55 | 6 | 146 | 223 | 317 | 21 | - | 348 | 8 |
| Home 20 repair | 56 | 6 | 160 | 295 | 341 | 28 | 262 | 341 | 7 |
| Standalone 20 repair | 56 | 5 | 162 | 247 | 289 | 27 | 261 | 339 | 7 |
| Home 100 clean | 66 | 5 | 157 | 259 | 1178 | 100 | - | 1245 | 23 |
| Standalone 100 clean | 65 | 6 | 157 | 255 | 1234 | 130 | - | 1291 | 23 |
| Home 100 repair | 65 | 5 | 156 | 281 | 1206 | 95 | 368 | 1345 | 25 |
| Standalone 100 repair | 66 | 5 | 157 | 259 | 1163 | 87 | 345 | 1325 | 26 |
| Home 200 clean | 79 | 5 | 181 | 278 | 2634 | 130 | - | 2820 | 60 |
| Standalone 200 clean | 79 | 5 | 172 | 286 | 2578 | 127 | - | 2760 | 41 |
| Home 200 repair | 79 | 6 | 174 | 278 | 2584 | 126 | 397 | 2839 | 41 |
| Standalone 200 repair | 79 | 5 | 171 | 275 | 2552 | 124 | 390 | 2803 | 42 |

All 60 jobs met 60 seconds, with four concurrent readers at
peak. The 30 planted faults on the fifth member each required a fresh repair
decision. For an exhaustive request this gives first-pass 30/60
and final 60/60, with `pass^5` 6/12 and 12/12 respectively. No
incorrect complete result. No missing warning, unexplained cost,
loss of committed results or dispatch on either reopen. Remaining
time estimates were unavailable for every run. This gives no
estimate accuracy result.

All 6,430 distinct attempts, 12,860 scripted requests and 32,120
successful tool reads are included. Each clean case used 140,000,
700,000 or 1,400,000 microcents depending on size. Each repair added
7,000. Total 45,010,000 synthetic microcents matched session
totals. No provider charge. Overall Activity p95 was 6 ms,
with 1 of 60 at or above 100 ms. The maximum was 256 ms.
The pooled warning delay p95 was 127 ms. These
are diagnostics on one machine. The operator study, installed
host matrix, actual screen reader, real route and quality
comparison remain independent.

#### Early progress and repeat measurements

At the original 80 ms display interval, all 60 first trials
reconciled the same final counts and costs. Require both the first
visible result and the ten-position view before initial settlement.
Only 46 trials passed that combined check. Four clean trials and all
ten fault trials at 20 positions first displayed the ten-position
threshold at or after initial settlement. Keep those misses.
Across all 60 jobs the launch p95 was 131 ms and the ten-position
view p95 was 386 ms. The Activity key p95 was 7 ms.

In the [release host](../../../../apps/cli/src/chat/release-host.ts)
coalesce the first eight updates over 24 ms each, then resume the
80 ms interval. A controlled clock test failed at the first frame
before the change. It now checks coalescing and the return to the
ordinary interval. No new periodic wake or reader. Repeat the same
60 trials. All first and partial results appeared before initial
settlement. Launch p95 was 79 ms and the ten-position view p95 was
281 ms. These are separate runs on one Mac. Both include rendering
delays after the operator request on an already mounted surface. The durations
exclude human deliberation. Each set of 60 used 45,010,000 synthetic
microcents. Across the two sets 106 of 120 met every display check.
The table above reports the second run. Neither set is a holdout.

### O · Isolated installation and upgrade

The initial package check stopped at the local one-target development
build. Use the complete native inputs from
[CI run 52587463366](https://github.com/HodeTech/Relavium/actions/runs/52587463366),
artifact 18176615033 at `b22744f79`. Check that the native sources and
tools match, verify the archive, then inspect all eight targets before
packaging. The downloaded ZIP SHA-256 was
`3f2052a0bba164fc7c9afa4b3b46d44157ba5e4bdc511ce4dbf5ca10637e596c`.
The enclosed archive SHA-256 was
`540830e69c6dfa1d80f59136c6cfc15ab5ab5009a37b1671a46029e8b809e0e5`.
This checks packaging. Only the local platform ran these binaries.

Build the package and run the installed consumer, then install the same
tarball in a separate driver project. Both checks passed on `640979e56`.
The consumer passed all ten smoke cases. The second installation matched
the inventory of 421 files before the driver trials.

The [workflow component](../../../../tools/cli-package/smoke/coordination.mjs)
used two isolated homes. The first started empty. The second used the
installed migrations through 0066 and a completed ordinary workflow
copied into that schema. After upgrade its earlier history was identical
before and after the new run. This exercises a synthetic predecessor
store. It does not run an earlier executable.

Both pending gates had distinct identities. In the clean home approve
first and then second. In the upgraded one approve second and reject
first. Remove the opt-in preferences between decisions. Each list kept
just the pending gate and each replay included both decisions before
its only selected branch, with a single terminal answer, YES and NO
respectively. No provider call. This covers disable during a wait.
Group interruption has a separate [control](#ik--approval-lifetime-and-delayed-decisions).

### O · Installed release drivers

Use the [packaged driver control](implementation-plan.md#packaged-driver-control)
on `640979e56`, Node 22.23.1 on macOS arm64. SHA-256 of the
candidate tarball was `6d8c989b707e28f2d4f2c91da0c02b38364e9c0a6855900bbcc6ea69026451df`.
The receipts cover the installed command and the files in the isolated
driver project. No change to the installed code. Run each case in a
fresh process. Time in milliseconds is rounded up. Reader requests
exclude one scripted opening request per Home case. Cost in synthetic
microcents includes those openings.

| Driver | Positions | Arm | Child runs | Requests | Reads | Current observations | Cost | Time |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| Standalone | 20 | Clean | 20 | 40 | 100 | 100 | 14000 | 2608 |
| Home | 20 | Clean | 20 | 40 | 100 | 100 | 14350 | 3329 |
| Standalone | 20 | Repair | 21 | 42 | 104 | 100 | 14700 | 2734 |
| Home | 20 | Repair | 21 | 42 | 104 | 100 | 15050 | 3475 |
| Standalone | 100 | Clean | 100 | 200 | 500 | 500 | 70000 | 12569 |
| Home | 100 | Clean | 100 | 200 | 500 | 500 | 70350 | 16517 |
| Standalone | 100 | Repair | 101 | 202 | 504 | 500 | 70700 | 12819 |
| Home | 100 | Repair | 101 | 202 | 504 | 500 | 71050 | 16398 |
| Standalone | 200 | Clean | 200 | 400 | 1000 | 1000 | 140000 | 25496 |
| Home | 200 | Clean | 200 | 400 | 1000 | 1000 | 140350 | 33557 |
| Standalone | 200 | Repair | 201 | 402 | 1004 | 1000 | 140700 | 25415 |
| Home | 200 | Repair | 201 | 402 | 1004 | 1000 | 141050 | 33049 |

All twelve cases passed on this revision. The checks covered the
child rows and aggregate cost. See the [additional checks](#o--host-frame-limit)
for root usage and exact target identities. Each planted fault appeared as incomplete
before repair. The six repairs exercised one revised assignment
each. Across 1,286 children, 2,572 reader requests
and 6,424 reads, the final reports supported 6,400 current observations.
The six Home openings add 2,100 to reader costs for a total of
902,300 synthetic microcents. No real charge, unpriced child,
unknown child call, pending debit or new request during either
inspection. Reopening is local result inspection. No automatic resume.
These timings exclude installation and operator deliberation. Each
cell is a single control on one platform with injected dependencies.

### O · Installed six-reader decisions

Use the [six-reader procedure](implementation-plan.md#installed-six-reader-control)
on the same archive as the [release drivers](#o--installed-release-drivers).
The compiled owners run the jobs. The workspace controls the popup
and inspects the ledger. With two seats the other five readers finished
while member three was held. Two inspections and ten wakeups started
no extra reader. When only member two had replacement approval the gap
remained. Approving member three beforehand allowed one replacement.
One independent model check followed an explicit compaction in each
case. Its input excluded the two private turns. Its agreement retained
the gap where present.

| Driver | Authorized replacement | Supported | Starts | Requests including root | Synthetic microcents |
|---|---|---:|---:|---:|---:|
| Standalone | 2 | 5 | 6 | 11 | 4,800 |
| Home | 2 | 5 | 6 | 12 | 5,150 |
| Standalone | 3 | 6 | 7 | 12 | 5,150 |
| Home | 3 | 6 | 7 | 13 | 5,500 |

Each held outcome was incomplete. All 26 child calls had independent
usage rows. The other 22 calls include the two Home openings. Total
cost was 20,600 synthetic microcents. No billed requests. A development
attempt paired the later observer with earlier installed code on
`d681eeed3`. All four display assertions failed. These are private
test interfaces. Require the same revision and exact inventory for
both pieces. Use the separate [reader compatibility checks](implementation-log.md)
for public histories.

### O · Which results apply

Each row refers to the [qualification matrix](../phase-2.7-agent-workflow-coordination.md#qualification-matrix).
Use the linked observations and their denominators. An isolated
component result does not establish end-to-end availability. Keep the
published [0.2.0](../mvp-10.md#verified-publication) as the release
baseline. It is unsuitable as a reader for a newer store.

| Dimension | Observed scope | Decision and next evidence owner |
|---|---|---|
| Entry and regression | [Ordinary chat and direct workers](#a--ordinary-chat-and-direct-reports), [authored and private workflows](#eh--attended-text-pilot) | Preserve existing entry points. CLI owns final installed host and platform checks |
| Work and concurrency | [Scripted sessions](#c--five-independent-facts-per-position), [allocation](#i--release-selection-and-pending-work), one to four available seats in [mixed windows](#ik--approval-lifetime-and-delayed-decisions) | Preserve operator limits. No general 100 or 200 claim. Engine and CLI need both installed hosts, actual qualified routes and recovery for each size |
| Shape and independence | [Early delivery](#eh--integrated-attended-reader-and-sibling-waits), [directed and blind roles](#j--named-readers-and-independent-evidence) | Keep dynamic assignment and exchange under separate review. Engine owns held-out comparisons |
| Delivery and authority | [Direct limits and reviewed delivery](#g--separate-receipt-availability-and-use) | Keep local coverage distinct from actual model use. CLI owns audience inspection for each new destination |
| Verification and repair | [Local coverage](#h--selective-repair-and-review-quality), [release differences](#i--release-selection-and-pending-work) | Keep partial and exhaustive answers distinct. Retain explicit review for one replacement |
| Guidance and tools | [Source and request checks](#bd--which-question-the-evidence-answers), [local model](#bd--local-language-and-context-experiment) | No routing preference. CLI and model owners need unseen tasks and independent grading |
| Corrections and consent | [Withdrawal and reordering](#ik--reader-checks-and-section-controls), [delayed confirmation](#ik--approval-lifetime-and-delayed-decisions) | Require fresh authorization after a lost grant. Never restore an old decision with a new lookup |
| Cost and pressure | [Admission](#ef--service-and-spending-controls), [settlement](#eh--child-accounting) | Group prices are synthetic. [One-shot and workflow estimates](#o--deepseek-usage-reconciliation) do not confirm actual route limits, delays or billing |
| Durability | [Storage, expiry and usage](#k--committed-results-and-independent-accounting) | Local inspection only. DB and CLI own installed recovery. Preserve charges and use a compatible reader |
| Human control | [Mounted controls](#l--inspection-during-an-active-job) | CLI owns [operator study](operator-study.md). Synthetic keyboard sequences cannot measure comprehension or screen reader use |
| Workflow design | [Cases and reviewed graph](#m--from-supplied-inputs-to-a-new-run), [authoring trials](#draft-generation-measurements) | Operator opt-in to local procedures. Recheck generated work and each model-backed producer independently |
| Workflow operation | [Gate and launch controls](#m--from-supplied-inputs-to-a-new-run) | Real runs keep existing approval and usage owners. No replay of simulated decisions |
| Workflow improvement | [Rehearsal and history](#m--from-supplied-inputs-to-a-new-run) | Preserve unknown causes. Authoring needs matched fresh executions before recommending a cheaper procedure |
| Coding | [Ten scenarios](#n--matched-runs-after-review) | Keep one write owner and the exact candidate. No claim for unattended edits or a speed advantage |
| Repetition and recovery | [Stored dispositions](#k--committed-results-and-independent-accounting), [controlled workload](implementation-plan.md#o--qualification-and-rollback) | No automatic widening. Release and CLI owners need independently repeated supported model workloads on both installed hosts |

### O · Diagnose a reported gap

Use [Activity](../../../usermanuals/en/agents/delegation.md) and
[troubleshooting](../../../usermanuals/en/reference/troubleshooting.md)
first. Record the build, host, renderer, profile, operation, generation,
position ordinal, expected and observed counts and first divergent
transition. Leave out prompts, original contents, paths and credentials.
Keep the diagnostic local. Ask the owner before sharing it.

1. If nothing started, check the reviewed scope and current authorization,
   available slots, waiting questions, branch holds and the assignment's
   route window. A closed route must leave ready age intact. At expiry
   inspect remaining work before a new admission.
2. If sent, check settlement before retry. Distinguish a missing original
   from a failed read and a disputed verdict. A visible answer can still
   lack an independent reading or permission for its final consumer.
   Record verified and withdrawn sets separately.
3. If a result disappeared on reopen, check committed coverage, project,
   session, permission, expiry and reader compatibility. Inspect historical
   usage even if evidence became unavailable. Never reconstruct a grant
   or issue a call from saved state.
4. If a workflow differs, compare the effective definitions, inputs,
   recorded branches and decisions with the [expected cases](../../../reference/contracts/workflow-cases.md).
   A missing comparison needs fresh evidence. A live rerun needs new
   review.

Follow the [rollback procedure](../phase-2.7-agent-workflow-coordination.md#rollout-and-rollback).
For local authoring turn off run comparison and rehearsal before examples
in [Settings](../../../usermanuals/en/getting-started/settings.md).
For an older strict config reader, [reset the three keys](../../../reference/contracts/config-spec.md#local-workflow-review)
with `d`, even if saved as false. Confirm their absence in the selected
file. Keep a compatible build if store compatibility is uncertain.
For controlled jobs stop new sends, reconcile active owners, withhold further
delivery and retain eligible inspection. Remove the pilot capability from
new sessions. Do not lower the worker setting to zero to disable work.
Zero removes the operator's ceiling. Never remove a migration to restore
an old application.

### O · Scope of the six claims

Use the [claim definitions](../phase-2.7-agent-workflow-coordination.md#qualification-by-claim)
before selecting a profile. This initial assessment predates the
[live trials](#o--live-limit-readings-on-2026-12-31). No holdout,
automated promotion or new public limit. The controlled measurements here use
the local Mac, the installed driver fixtures or the matching workspace
as identified below. Count a whole assignment set once. Repeating the
same inventory cannot supply independent evidence about other jobs.

| Claim | Comparison, including negative results | Decision |
|---|---|---|
| Investigator | [Controlled baseline](#a--comparisons-and-failure-controls), [local guidance](#bd--local-language-and-context-experiment) and [three prompt trials](#o--local-limit-reading). In the last trial both entry paths completed and each passed four of ten clause pairs. No unseen workload with and without optional guidance | Hold improvement. Preserve explicit routing |
| Team | [Five balanced inventories](#o--balanced-assignments). The same five differences were found locally without any model calls. Increasing team size raised synthetic costs. Scripted assignments do not test a model's ability to handle the larger individual input | Hold automatic selection. Preserve the simpler method when eligible |
| Cooperation | [Four opinions and an independent observation](#j--named-readers-and-independent-evidence). At equal nominal tokens a challenge corrected one mistake in the useful case and introduced two in the other. A blind reading corrected one in both. No live model comparison | Hold general exchange. Preserve targeted grants and blind isolation in the pilot |
| Large job | [Mounted release trials](#o--controlled-release-trials) and [installed drivers](#o--installed-release-drivers). The clean and repair arms cover both drivers and both large sizes. The injected route is synthetic. Installed observation uses a matching local reader. No qualified model in these cells | Restricted to controlled tests. No claim for actual model quality, autonomous recovery or operating capacity |
| Repeatable procedure | [Draft and conversion limits](#eh--attended-text-pilot), [baseline execution](#m--from-supplied-inputs-to-a-new-run), [obligations](#o--changing-routes-and-obligations) and [local limits](#o--local-limit-reading). Neither an engine completion nor a historical pass proves an input change safe | Retain the explicit local procedure options. Hold general conversion, model-backed qualification and equivalence claims |
| Code verification | [Ten scenario controls](#n--matched-runs-after-review), [actual operation and candidate](#n--operation-and-candidate-identity). One and four readers each completed 100 matched trials with 110 scripted decisions. Real edits need their ordinary approvals. Only the eligible diagnosis is portable | Controlled verification only. Hold general integration and any claimed speed advantage |

For the three development wording trials including the two diagnostic
calls, 122 local calls used 13,624 input and 8,280 output tokens.
No funded account was used. There are no outcomes from a qualified
live route at either large size. The [6,000-request estimate](../phase-2.7-agent-workflow-coordination.md#qualification-by-claim)
covers just one proposed comparison arm. It grants no permission to
send. Count setup, separate checks, reruns and closing calls when
pricing a future trial. No participant observations contribute to
these measurements.

### O · Host frame limit

The original 60-case sets used the surface matrix's accelerated frame
limit. A key could open a popup before its contents appeared. In the
first independent review, samples at the shipped 13 fps frame limit
showed Home launch latency above 100 ms. For the next control set the
same Ink limit as each host, require the unique visible Activity prompt
and the resume action before releasing work. Check launch visibility
at 5 ms intervals. Keep the 20 ms screen sampling during work. Include
the warm-up effect and capture all missed observations.

Require the exact ordered list of differences, selections and rechecks,
the multiset of successful member reads including all repeated reads
and the recovered recheck targets on both inspections. Include the
additional target checks in inspection time. A repair loses the fifth
member of section zero's first difference. In six of the 30 fault
trials that member is requested first. The other four members still
succeed. Verify price, calls, input and output tokens, no pending calls,
no unknown usage, verified coverage for the root and model and zero
unpriced calls. Keep separate child checks on the installed candidate.

The source diff in `apps/cli/src` from `9dfa28da6` had SHA-256
`de74697da2fea29a266c12d45b513d9ba6b40bd6263423ec8bbbb31bc9e68d07`.
Use the [same command](#o--controlled-release-trials) on the corrected
revision. The following table reports the nearest-rank p95 for each
group of five in milliseconds. Launch starts with requesting the
review and includes preparation, confirmation with storage and the
first visible dock label. Key feedback measures the Activity key
through visible popup content. The terminal is simulated.

| Host | Positions | Arm | Launch | Key | First | Ten | Checked difference | Lag | Verified total | Inspect twice |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Home | 20 | Clean | 94 | 257 | 467 | 573 | 677 | 21 | 709 | 22 |
| Standalone | 20 | Clean | 9 | 5 | 115 | 189 | 272 | 21 | 310 | 14 |
| Home | 20 | Repair | 87 | 5 | 179 | 287 | 336 | 29 | 382 | 13 |
| Standalone | 20 | Repair | 9 | 5 | 113 | 200 | 244 | 27 | 294 | 14 |
| Home | 100 | Clean | 98 | 5 | 204 | 298 | 1281 | 100 | 1348 | 135 |
| Standalone | 100 | Clean | 19 | 4 | 105 | 207 | 1136 | 102 | 1199 | 124 |
| Home | 100 | Repair | 100 | 6 | 197 | 299 | 1299 | 94 | 1422 | 125 |
| Standalone | 100 | Repair | 19 | 4 | 123 | 216 | 1172 | 88 | 1265 | 125 |
| Home | 200 | Clean | 113 | 5 | 216 | 328 | 2776 | 131 | 2963 | 504 |
| Standalone | 200 | Clean | 34 | 4 | 132 | 228 | 2503 | 124 | 2781 | 433 |
| Home | 200 | Repair | 114 | 5 | 207 | 320 | 2697 | 132 | 2928 | 493 |
| Standalone | 200 | Repair | 45 | 4 | 141 | 230 | 2541 | 124 | 2767 | 445 |

All 60 jobs passed the functional checks. The first and ten-position
views appeared before initial settlement in every case. First-pass
30/60 and final 60/60 give 6/12 and 12/12 for `pass^5` respectively.
All 6,430 attempts, 12,860 requests, 32,120 successful reads and
45,010,000 synthetic microcents reconciled. Four active readers at
peak. The pooled p95 for launch was 112 ms. Eleven jobs reached
or exceeded 100 ms, including every 200-position Home job. In a
separate five-job development probe, queuing the initial notification
as a microtask gave 106–120 ms at 200 in Home. Retain the single
timer. Keep the launch target open. Key feedback p95 was 5 ms with
one cold 257 ms sample. The pooled first result, ten-position view,
checked difference, display lag, final result and two inspections
had p95 of 207, 319, 2,642, 129, 2,895 and 445 ms respectively.
No prediction or stop latency is inferred from these runs. The
[responsiveness and human checks](../phase-2.7-agent-workflow-coordination.md#promotion-criteria)
are separate. No improvement claim against the accelerated runs.

### O · Rechecked driver results

Build `72bfce78a` as above. SHA-256 of the tarball was
`1d19d5acc1a951c371a11e97463b89490cc417074b41f24fe49e9c5435259abc`.
All ten consumer smoke cases and the 421-file inventory passed.
In forked processes the twelve [release cases](#o--installed-release-drivers)
matched the earlier table in every non-time column. The following
times in milliseconds use the same rounding and include the
scripted repair where applicable.

| Driver | Positions | Arm | Time |
|---|---:|---|---:|
| Standalone | 20 | Clean | 2679 |
| Home | 20 | Clean | 3709 |
| Standalone | 20 | Repair | 2855 |
| Home | 20 | Repair | 3632 |
| Standalone | 100 | Clean | 13517 |
| Home | 100 | Clean | 17706 |
| Standalone | 100 | Repair | 13235 |
| Home | 100 | Repair | 17184 |
| Standalone | 200 | Clean | 25843 |
| Home | 200 | Clean | 33857 |
| Standalone | 200 | Repair | 26026 |
| Home | 200 | Repair | 33745 |

The six-reader control again matched all four rows including
the two distinct approval outcomes and 20,600 synthetic microcents.
The new root and model checks passed on all 16 trials. The exact
receipt multiplicities, differences, selected and checked targets
and both reopened sets matched the release fixture. No pending,
unknown or unpriced calls. Keep these results specific to this
installation and the controlled hosts.

### O · Visible partial progress

Repeat the [host frame control](#o--host-frame-limit) with the
same elapsed time columns, sampling and ordering. Require at least
ten verified and fewer than the displayed total. Zero running readers
can occur between batches. Require the first warning no earlier than
the first confirmed difference. Diff SHA-256 for `apps/cli/src`
from `72bfce78a` was
`920a0edef52fc9fd2e7d38c8600cfdf0d0019cf49e46b32a0370a107b47e1109`.

| Host | Positions | Arm | Launch | Key | First | Ten | Checked difference | Lag | Verified total | Inspect twice |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Home | 20 | Clean | 89 | 256 | 457 | 576 | 680 | 21 | 712 | 17 |
| Standalone | 20 | Clean | 10 | 5 | 116 | 180 | 268 | 21 | 300 | 19 |
| Home | 20 | Repair | 87 | 5 | 179 | 336 | 382 | 33 | 418 | 14 |
| Standalone | 20 | Repair | 10 | 4 | 110 | 210 | 255 | 27 | 298 | 13 |
| Home | 100 | Clean | 99 | 6 | 195 | 308 | 1276 | 103 | 1341 | 127 |
| Standalone | 100 | Clean | 20 | 4 | 113 | 214 | 1216 | 105 | 1267 | 132 |
| Home | 100 | Repair | 98 | 6 | 193 | 302 | 1272 | 94 | 1347 | 124 |
| Standalone | 100 | Repair | 20 | 4 | 119 | 213 | 1154 | 90 | 1279 | 129 |
| Home | 200 | Clean | 112 | 7 | 212 | 327 | 2711 | 132 | 2897 | 443 |
| Standalone | 200 | Clean | 34 | 4 | 133 | 232 | 2582 | 130 | 2772 | 479 |
| Home | 200 | Repair | 111 | 7 | 213 | 327 | 2706 | 133 | 2976 | 450 |
| Standalone | 200 | Repair | 34 | 4 | 123 | 234 | 2591 | 132 | 2805 | 455 |

All 60 trials passed the stronger assertions. The same 30 initial
faults, 30 repairs, 6,430 attempts, 12,860 requests, 32,120 reads
and 45,010,000 synthetic microcents reconciled. Pooled p95 was
111 ms for launch, 6 ms for Activity, 211 ms to first result,
327 ms to ten, 2,679 ms to checked difference, 131 ms for warning
lag, 2,897 ms to full result and 450 ms to inspect twice. All ten
200-position Home launches took at least 100 ms. One Activity key
took 256 ms. Keep the launch target open. This repeats the same
fixtures. No independent holdout or change in supported capacity.

### O · Installed package after both reviews

On `00de51505` the tarball SHA-256 was
`32492e6f9f4bce2afaa2895c9b360aae1cc2469afa6513b746a4b1f2bb970adb`.
All ten installed command cases passed, including the exact pending
approval after the first decision on both store histories. Recheck
all 421 files before each set. The four [six-reader controls](#o--installed-six-reader-decisions)
and twelve [release cases](#o--installed-release-drivers) passed
with the same exact outcomes and accounting as on `72bfce78a`.
The table gives the elapsed milliseconds rounded up. Keep these
independent of the mounted display timings above.

| Driver | Positions | Arm | Time |
|---|---:|---|---:|
| Standalone | 20 | Clean | 2685 |
| Home | 20 | Clean | 3459 |
| Standalone | 20 | Repair | 2747 |
| Home | 20 | Repair | 3628 |
| Standalone | 100 | Clean | 12735 |
| Home | 100 | Clean | 16763 |
| Standalone | 100 | Repair | 12900 |
| Home | 100 | Repair | 17120 |
| Standalone | 200 | Clean | 26078 |
| Home | 200 | Clean | 33861 |
| Standalone | 200 | Repair | 25964 |
| Home | 200 | Repair | 33354 |

### O · Dock feedback after review

On 2026-12-31 repeat the [visible progress trials](#o--visible-partial-progress)
using the [same command](#o--controlled-release-trials), 13 fps limit,
80×24 simulated terminals and scripted responses. A probe on a separate
copy timed notification and visible text. Advancing the notification
alone left a frame of waiting on Home. The dock now asks Ink to flush
when the review label appears or changes. Progress retains the normal
clock. The source diff in `apps/cli/src` from `8ce16423c` had SHA-256
`399fa8ffa6ebaa4320674ef9b80837d0f8039544c3f432eda3aad35aef7c73ab`.

Nearest-rank p95 in milliseconds for each group of five follows
the [same timing definitions](#o--host-frame-limit). The key column
includes two harness flushes per press in this and the earlier sets.
Use the [passive repeat](#o--passive-activity-sampling) to assess
Activity input feedback. All 60 trials passed. The 30 initial gaps and 30 repairs again reconciled 6,430
attempts, 12,860 requests, 32,120 reads and 45,010,000 synthetic
microcents.

| Host | Positions | Arm | Launch | Key | First | Ten | Checked difference | Lag | Verified total | Inspect twice |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Home | 20 | Clean | 12 | 253 | 379 | 485 | 590 | 23 | 621 | 17 |
| Standalone | 20 | Clean | 9 | 5 | 116 | 192 | 287 | 21 | 319 | 14 |
| Home | 20 | Repair | 9 | 4 | 128 | 224 | 272 | 30 | 299 | 14 |
| Standalone | 20 | Repair | 9 | 4 | 121 | 210 | 255 | 28 | 289 | 13 |
| Home | 100 | Clean | 20 | 4 | 113 | 222 | 1205 | 103 | 1280 | 128 |
| Standalone | 100 | Clean | 24 | 5 | 126 | 217 | 1187 | 101 | 1250 | 131 |
| Home | 100 | Repair | 20 | 4 | 107 | 215 | 1195 | 92 | 1371 | 129 |
| Standalone | 100 | Repair | 21 | 5 | 120 | 224 | 1155 | 57 | 1333 | 131 |
| Home | 200 | Clean | 41 | 4 | 135 | 266 | 2690 | 133 | 2880 | 445 |
| Standalone | 200 | Clean | 33 | 4 | 124 | 249 | 2578 | 125 | 2783 | 434 |
| Home | 200 | Repair | 34 | 5 | 128 | 247 | 2593 | 132 | 2855 | 436 |
| Standalone | 200 | Repair | 32 | 5 | 122 | 228 | 2527 | 125 | 2730 | 446 |

Pooled p95 was 34 ms for launch, 5 ms for Activity, 128 ms to first
result, 247 ms to ten, 2,593 ms to checked difference, 127 ms for
warning lag, 2,843 ms to the full result and 439 ms to inspect twice.
The ten 200-position Home launches took 31–41 ms. Launch met
the 100 ms p95 target on this workload. One assisted Activity
key took 253 ms. Retain the cold case. No general terminal latency,
stop feedback, resource settlement or unaided use claim follows.

### O · Passive Activity sampling

On 2026-12-31 repeat the [dock trials](#o--dock-feedback-after-review)
at the same size, frame limit and order with [the same command](#o--controlled-release-trials).
After Down and Enter, sample the screen every 5 ms without calling
the test driver's `settle()`. Keep the popup identity, visible prompt,
resume action and zero-request checks. The 2,300 ms advance models
key separation on the harness clock. The elapsed time uses the real
clock. The source diff in `apps/cli/src` from `3ba105f89` had SHA-256
`d41b5d4c93c8c37b28fa8dcac06afb5306744ab7f4f0257a02d5eab3da35fafa`.

| Host | Positions | Arm | Launch | Key | First | Ten | Checked difference | Lag | Verified total | Inspect twice |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Home | 20 | Clean | 12 | 222 | 353 | 458 | 562 | 21 | 594 | 17 |
| Standalone | 20 | Clean | 10 | 6 | 125 | 186 | 269 | 22 | 303 | 14 |
| Home | 20 | Repair | 10 | 6 | 127 | 225 | 274 | 30 | 304 | 13 |
| Standalone | 20 | Repair | 10 | 6 | 116 | 202 | 246 | 27 | 296 | 13 |
| Home | 100 | Clean | 19 | 6 | 110 | 279 | 1299 | 102 | 1363 | 129 |
| Standalone | 100 | Clean | 19 | 6 | 109 | 211 | 1142 | 102 | 1196 | 124 |
| Home | 100 | Repair | 20 | 6 | 115 | 215 | 1208 | 95 | 1348 | 128 |
| Standalone | 100 | Repair | 19 | 6 | 109 | 215 | 1251 | 90 | 1330 | 127 |
| Home | 200 | Clean | 35 | 7 | 129 | 248 | 2602 | 127 | 2880 | 466 |
| Standalone | 200 | Clean | 33 | 7 | 128 | 266 | 2545 | 125 | 2857 | 455 |
| Home | 200 | Repair | 33 | 7 | 125 | 236 | 2580 | 129 | 2802 | 444 |
| Standalone | 200 | Repair | 33 | 6 | 131 | 233 | 2555 | 127 | 2831 | 446 |

The table shows nearest-rank p95 in milliseconds over five trials per
row. All 60 passed with the same exact receipts, work and charges as
the previous set. Pooled p95 was 33 ms to launch, 7 ms for Activity,
128 ms to first result, 248 ms to ten, 2,558 ms to checked difference,
127 ms for warning lag, 2,831 ms to full result and 448 ms to inspect
twice. All ten 200-position Home launches took 31–35 ms. One Activity
key took 222 ms. Keep the first observation in the sample. The 100 ms
input feedback target holds at p95 for this controlled workload.
Real terminals, stop feedback and resource settlement still require
separate evidence.

Compare like measurements. The [first driver](#o--visible-partial-progress)
and [revised driver](#o--dock-feedback-after-review) measured 111 and
34 ms assisted launch p95. The independent passive sample above
measured 33 ms. There is no passive 111 ms baseline.

### O · Visible stop and active readers

The [stop feedback control](../../../../apps/cli/src/chat/release-stop-feedback.test.ts)
exercises the inline 80×24 renderer on Home and standalone chat.
Use two, ten and twenty sections. Start without private storage
and hold spending on the first scripted send. Select Stop in
Activity, require both confirmation screens, then press Ctrl+Y.
The test keeps child cleanup waiting until the screen acknowledges
the stop in the last 24 rows and the host still reports all
residents busy. Release the wait and verify that every child
settles, no other send occurs and the composer submits nothing. The control checks ordering without
a wall-clock assertion.

A local diagnostic on `35c1636eb` preceded the permanent test. It
used the same key path, simulated spacing and 13 fps cap. After a
two-job pilot, run five trials per host and size in each arm with
concurrent local checks. Measure from Ctrl+Y through rendered
`stopped` text by polling every 5 ms without a harness flush. The
temporary timer searched the emulator output including scrollback.
Only the permanent control requires the last 24 rows. Observe
the run promise separately. Close the review after both observations.
Repeat with 350 ms added to each child's final join. These were
separate temporary trials. The committed test replaces the delay with
an explicit wait. Nearest-rank p95 and maximum in milliseconds follow.

| Extra wait | Jobs | Text p95 | Text max | Run done p95 | Run done max | Review closed p95 | Review closed max |
|---|---:|---:|---:|---:|---:|---:|---:|
| None | 30 | 17.92 | 19.75 | 17.53 | 19.46 | 18.16 | 19.97 |
| 350 ms | 30 | 31.78 | 51.36 | 382.44 | 401.62 | 382.62 | 401.81 |

All 60 trials stopped after one send. In the delayed arm the
20-position jobs still had two active readers at acknowledgement.
The 100- and 200-position jobs had four. Every run finished with
zero active readers. Both p95 values for rendered text fell below
250 ms in this controlled spending hold. This leaves actual
terminal behaviour, provider cancellation and full host shutdown
unqualified.

### O · Review scope and delayed grants

The [remaining controls](implementation-plan.md#remaining-controlled-cases-on-development)
introduced on `2834ffcaa` passed on development on 2026-12-31.
The [permission and scheduling checks](#bh--permission-service-and-dependency-checks)
and [acceptance follow-up](#controlled-acceptance-follow-up)
extend the [earlier results](#o--changing-routes-and-obligations).

| Control | Verified observation | Limit |
|---|---|---|
| [Rotation and permit ownership](../../../../packages/core/src/engine/review-pool.test.ts) | With one resident, start sections 0, 1 and 2 before a repeat. New sections 3 and 4 enter behind established work. Repeat with unequal prices and a slow branch. In the separate two-resident case grant B twice while the root holds A. Admit the first A worker after release. Its permit blocks a duplicate wake despite the free resident. Refuse the expired request at tick 50. The new request at 51 can take the last position. | The fixture supplies route readiness from the process-local window. No provider transport or root stream. |
| [Evidence scope](../../../../apps/cli/src/chat/evidence-grants.test.ts) | For widths 1, 2, 4, 8 and 32 in both orders count 1,210 distinct intervals at 255 observations and 989 at 256. The uneven last batches explain the larger first count. Require one opaque audience per distinct interval, all original contributions for each of five purposes and refusal at 257. | A scope is local to a single owner. The test grants no additional recipient. |
| [Spare check](../../../../packages/core/src/engine/release-review.test.ts) | Keep one check unassigned through 89 ms of virtual time. A timely final comparison allows start 20. At expiry or withdrawal, settle the 19 starts with 38 calls and 133 synthetic microcents. No spare runs. Hide the history. Only expiry exposes anonymous counts. | Scripted ledger inside the book. A host must still check the time and price of a real start. |
| [Comparison](../../../../apps/cli/src/authoring/procedure-flow.test.ts) | Show the count on the first page. Changing the first input includes the input and split, one producer and three consumers. Changing only independence includes both producers and the same three consumers. A missing input requires inspection of all eleven steps. Earlier evidence cannot resolve a changed obligation. | Both keyboard paths use prompt snapshots. The comparison cannot start or skip work. |

### B–H · Permission, service and dependency checks

On 2026-12-31 use `pnpm exec vitest run --maxWorkers=1 --no-file-parallelism`
with the linked files. Tests use synthetic fixtures on development.

- [Permission](../../../../apps/cli/src/delegation/worker-choices.test.ts)
  exercises one slot and two assignments. A task choice fails preflight.
  End the turn after releasing its unspent claim. Neither the earlier
  choice nor a chat choice withdrawn after the first binding can admit
  the next assignment. There is no dispatch port on a proposal.
- [Pool](../../../../packages/core/src/engine/review-pool.test.ts)
  passed the delayed-arrival and changing-route controls above, including
  equal and unequal prices, the slow branch and the timed permit race.
  With 20 residents waiting on questions, inspection showed 180 ready
  and the first timeout. Expiry kept the resident until teardown.
- [Delivery](../../../../packages/core/src/engine/review-delivery.test.ts)
  failed five new cases before correction. On withdrawal, expiry or a
  throwing permission check at p1, p4 and p5 also lose support. The
  other three remain eligible. A selected derivative cannot count as
  consumed. Test capture during withdrawal and local-only inspection
  separately. All 19 cases and 46 coordination comparisons passed.
- [Source](../../../../apps/cli/src/chat/review-source.test.ts) and
  [guidance](../../../../apps/cli/src/chat/review-guidance.test.ts)
  failed five new checks on unavailable owners. All 79 tests across
  those files, [reads](../../../../apps/cli/src/chat/review-reads.test.ts)
  and permission passed after correction. The six-file pool, admission,
  delivery, funds, window and launch cost selection passed 82 tests,
  including the 19 above. These do not exercise paid transport.

### O · Live limit readings on 2026-12-31

Use the [live protocol](implementation-plan.md#live-limit-readings) on
macOS arm64, Node 22.23.1, with the existing local 0.2.0 CLI distribution.
This tests the two engine entry points in the built CLI. It does not
establish the state of later source changes or either interactive host.
Run `agent run` with the clause on stdin and the authored
[reader pair](../../../../packages/core/src/engine/coordination-comparison.test.ts)
with the two clauses as guide and observed. Remove the headings from
both prompt templates. Use only the fixed reader, no tools, memory
none, authored retry maximum one and the recorded system prompts. Grade the JSON
from token events and both named node results, then check the ordered
merge against the final output. Use one cost update per pending call.
Pair time includes CLI startup, summed for separate invocations.
The workflow command records synthetic run history. No raw answer is
included here.

| deepseek-flash | Entry | Exact span / 10 | Fields / 10 | Verdict triples / 10 | Full pairs / 5 | Input tokens | Output tokens | Microcents | Median pair ms | Max ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| English | Session | 10 | 9 | 5 | 0 | 1199 | 413 | 42765 | 2916 | 3478 |
| English | Graph | 10 | 9 | 9 | 3 | 1199 | 413 | 42765 | 1404 | 2001 |
| Turkish | Session | 10 | 9 | 3 | 0 | 1759 | 413 | 51165 | 2955 | 3360 |
| Turkish | Graph | 10 | 9 | 6 | 2 | 1759 | 413 | 51165 | 1366 | 1954 |

All 20 session turns and ten ordered joins completed. Only five of
20 pairs met all requirements. All four missing-operator pairs failed
at least one field. Keep independent checks on operator presence and
arithmetic. Do not promote this profile or proceed to hundreds of
assignments on the strength of successful transport. The 40 priced readings used
5,916 input and 1,652 output tokens. The CLI estimated 187,860
microcents ($0.00187860). The service invoice is unknown.

The local catalog listed subq-savant-1.4 as a reviewed route with unknown
maximum output and observational preview prices. One-shot and workflow
admission returned exit 2 before any event. The model probe required
a reviewed context and output limit. That probe does not govern all
[bounded workflow attempts](../../../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md).
The [Savant preference](../../../decisions/0246-reserve-answer-space-on-the-reviewed-savant-connection.md)
also depends on the exact deployment. A separate packaged 0.2.0
workflow check returned invalid invocation, no available connection
for the model and zero events despite an enabled and approved route.
The refusal gives no more specific cause. No scored result, confirmed
tariff or change to the operator's settings.

### I–L · Priority and interruption

[ADR-0294](../../../decisions/0294-reorder-ready-sections-within-a-release-rotation.md)
keeps the original inventory and rotates service. Checked all 40
[book tests](../../../../packages/core/src/engine/release-review.test.ts)
and 43 related CLI cases for the two Activity origins, stable actions,
stop feedback, capture and priority. Both origins cancelled and then
confirmed the same move. No reader started before a separate resume.
Thirty assignments made 60 scripted requests and 150 observations.
The three recheck targets remained in inventory order.

A separate [drain](../../../../apps/cli/src/chat/release-run.test.ts)
moved section 20 first and paused new starts at 186. Reopening twice
showed 930 supported observations, 14 unstarted positions and 372
requests, with no additional sends. The first source was position 172.
Recheck 181 depended on comparison 176. Removing both left 184 supported
positions with all 186 attempts still accounted for.

Eight [process interruptions](../../../../apps/cli/src/chat/review-interruption.e2e.test.ts)
use a separate Node process with a real SQLite writer, fixed observations
and synthetic priced ledger entries. Kill only the fixture. Open two
fresh connections after each cut, compare every position and charge
and check expiry. No provider or launch capability on this path.

| Last writer action | Supported | Settled attempts | Other evidence |
|---|---:|---:|---|
| Create | 0 | 0 | 200 unstarted |
| Assign or start invocation 186 | 185 | 185 | One uncertain, 14 unstarted |
| Settle 186 or interrupt capture inside the transaction | 185 | 186 | One pending, 14 unstarted |
| Commit 186 or interrupt two removals inside the transaction | 186 | 186 | 930 observations, 14 unstarted |
| Commit both removals | 184 | 186 | Two withdrawn, 14 unstarted |

At the capture boundary a denied read yielded withheld, then a damaged
slot yielded lost with the same total cost. These are level 2 controls
on this host. They do not resume groups, qualify a platform or exercise
a live provider during abrupt termination.

### M · Checked source fields and recorded gate intervals

The [checked protocol](implementation-plan.md#remaining-group-3--gate-evidence-and-checked-limits)
used the [definition builder](../../../../packages/core/test-support/checked-limits.ts).
Supply `en` or `tr` to both builders for a report-only graph and
the matching one-shot agent. Use the same CLI, host and synthetic
clauses as the first trial, prefixing each with `guide ` or
`observed ` in both arms. The expected comparison is a literal
operator or `missing`. Check the entire six-field object, both
producer labels, validated units, probes and the final disposition.
Alternate session-first and graph-first by pair. Start with English.

| English pair | Entry | Observed | Input / output tokens | Known microcents |
|---|---|---|---:|---:|
| Inclusive then strict | Two one-shot reads | 2 exact extractions, 1,951 and 1,821 ms | 180 / 65 | 6,600 |
| Inclusive then strict | Authored | 2 exact extractions, both probe triples and ordered review result, 1,360 ms | 224 / 65 | 7,260 |
| Strict then inclusive | Authored | First branch failed node validation. The sibling was cancelled with usage unreported | 112 / 24 reported | 3,120 plus unknown |

Stop at the first unresolved settlement. Five priced readings,
one cancelled with incomplete usage and 34 unattempted. The paused
study does not establish accuracy in either language. No retry or
replacement of the missing charge. Combined with the first arm, the
CLI reports 204,840 microcents ($0.00204840) in known estimates.
An invoice total is unavailable. Synthetic workflow runs remain in
local history. No participant or real approval was involved.

The [offline graph](../../../../packages/core/src/engine/coordination-comparison.test.ts)
also exercises the gated form with an injected approval. Its sixteen
cases include unsupported readings, authentic spans with a false
operator, missing fields, an absent operator, both strictness changes,
unit conversion and different profiles. The four report-only controls
exercise both prompts. A review result carries no decision.

The [historical comparison](../../../../apps/cli/src/authoring/run-comparison.test.ts)
uses two independently ordered approvals. The second run closed the
right gate after 370 ms and the left after 1,000 ms. A reversal of the
clock left the duration unknown. A cancelled or expired gate retained
its missing decision. Count the authority and its companion events
once. A companion with an inconsistent deadline, a missing approval,
a missing restart or a continuation after rejection prevented comparison.
These histories use the real writer and synthetic events.

**Attempt accounting correction for both paid arms.** Each completed
reading showed one pending call and one priced update. These counts
do not establish a hard limit of one physical attempt on the session
path. [ADR-0040](../../../decisions/0040-node-retry-budget-above-the-chain.md)
permits a second primary attempt on a retryable error before content
in `agent run`. The authored retry limit applies to workflow readers.
No retry was observed. Keep paid work stopped. A future trial must
either enforce the single-send premise at dispatch or account for both
attempts in the protocol and check each one. This changes no runtime
retry policy.

### Controlled acceptance follow-up

2026-12-31 on development. Use the [follow-up plan](implementation-plan.md#controlled-acceptance-follow-up--2026-12-31)
and the same single-worker command as the [permission controls](#bh--permission-service-and-dependency-checks).
No remote requests.

- B. All 26 [worker override combinations](../../../../apps/cli/src/config/resolve.test.ts)
  matched the resolver, display and live tree. An impossible group
  stopped before quotes. Changing only the assignment of members at the
  same generation and regrouping at a new generation both required fresh
  [scope review](../../../../packages/core/src/engine/review-admission.test.ts).
  The original two-position admission remained intact. This test examines
  the host callback and result.
- F. At $0.0475 per worker the [forecast](../../../../apps/cli/src/delegation/review-cost.test.ts)
  and [serial launches](../../../../apps/cli/src/delegation/host.test.ts)
  agreed. At $10 the host refused start 191 after $9.025. Under a
  separate $10.51 ceiling all 200 cost $9.50. An initial undrained
  control stopped at 50. Observe each returned report and let cleanup
  run before the next serial launch. Two concurrent $4.50 charges
  also prevented the next start at $10. A nested launch remains subject
  to the root budget without inheriting the direct headroom check.
  An unpriced close prevents a quote.
- F. On [both chat hosts](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
  root and nested worker receipts persisted before the next repaint.
  The earlier launch path accepted another worker at 900,000,000
  microcents of 1,000,000,000. After `aab5dbfbf` both hosts refused
  that launch and admitted the control one microcent below it. The
  calls are scripted. Admission alone guarantees no paid dispatch.
- I. The [independent oracle](../../../../packages/core/src/engine/review-selection.test.ts)
  checked both arrival orders in 19,171 incomplete patterns and
  261,632 completions. Guessing agreement made 3,378 premature choices
  possible. In 264 patterns an extra check was guaranteed. The policy
  retained the wait in every case. See [delayed grants](#o--review-scope-and-delayed-grants)
  for the terminal outcomes.
- I. [Host receipts](../../../../apps/cli/src/chat/release-run.test.ts)
  matched the independently computed file multiplicities, selected
  targets and gaps in 28 ordered runs. Use ten and twenty sections
  with zero, twenty and twenty-one differences and also ten and eleven
  differences at ten sections. For every nonempty set plant clustered
  and dispersed differences. Open the next section only after all nine
  primary assignments have settled. Repeat in reverse. A further
  ten-section concurrent run delayed the first source. Each difference
  beyond the allowance remained visible in a partial review.
- I. At [correction](../../../../packages/core/src/engine/release-review.test.ts),
  the first check in B displaced A's spare. All three schedules left
  21 differences and 20 targets. Before dispatch B could use start 20,
  leaving A's second difference unchecked. During or after dispatch
  A retained its own evidence and B needed authorization for start 21.
  This control covers the allocation and settlement owner. Changing
  the originals still requires a new release.
- K. [Interruption results](#il--priority-and-interruption) qualify the
  specified 186-position recovery control at level 2. Level 3 is a
  [separate optional profile](../phase-2.7-agent-workflow-coordination.md#recovery-levels).
  No resumption or second-owner guarantee.

### Delivery, correction and independent readers

The [controlled exercise](implementation-plan.md#delivery-correction-and-independent-readers--2026-12-31)
used single-worker tests on 2026-12-31. All providers were local
fixtures. The four-permit control exercised the core pool in isolation.
CLI comparisons remain capped at two concurrent requests.

| Scope | Observations |
|---|---|
| [Question pressure](../../../../packages/core/src/engine/review-pool.test.ts) | At 200 jobs and four request permits the all-question control had 20 waiting residents, 180 ready and no occupied permit. With 20 questioners, 19 remained waiting while all 180 independent workers finished. At one seat all 180 finished first. At expiry no late answer succeeded. Every resident remained counted through its own release. Nested questions use the [separate relay](../../../../apps/cli/src/delegation/host.test.ts). |
| [One permit](../../../../apps/cli/src/chat/comparison-run.test.ts) | A real root comparison check used a delayed execution callback. The same window reported the request limit and deadline. An unrelated window finished. Cancelling the root reached the callback and the permit remained occupied until it settled. The waiting comparison completed on its own timer. Without an active root call it completed immediately within the 200 ms control. This does not bind ordinary root model streams to this window. |
| [Missing notifications](../../../../apps/cli/src/chat/comparison-run.test.ts) | With new starts held and both seats returning, lost the last wake or both wakes. The timer observed m0 equal and m2 different once each before inspection within 1,001 ms of the first missed return. Duplicate wakes produced no extra release or request. Withdrawal or expiry closed the view with 202 synthetic microcents retained. See also the [200-return cursor](#g--separate-receipt-availability-and-use) for the blocked and expired reader. |
| [Selective repair](../../../../packages/core/src/engine/review-coverage.test.ts) | Synthetic charge of n microcents for attempt n. Incremental repair restored 97 locally and repeated 98 and 99. Whole repair repeated 97–99. With the independent attempt at 100 the totals were 103 starts and 5,356 microcents versus 104 and 5,460. A fresh independent decision controlled resolution. Both six-position [host controls](../../../../apps/cli/src/chat/comparison-host.test.ts) reconciled the durable charge and required the exact approval for start seven. |
| [Final use](../../../../packages/core/src/engine/review-coverage.test.ts) | The last permission check changed or withdrew one shared source before accepting 99 complete rows. Exactly 42 and 97 reopened. All other rows matched the earlier offer. A fresh partial decision succeeded once. The original 99 starts still cost 4,950 synthetic microcents. This is an allocation control, with no new payment at acceptance. |
| [Peer isolation](../../../../apps/cli/src/chat/comparison-host.test.ts) | Two addressed readers completed while both the parent response and the blind opinion were in progress. Releasing the blind reader left one pending invocation. A separate targeted recheck used its own grant. All four requests used exactly the reviewed system text and original row, without tools or earlier opinions. The sum of their recorded costs matched the durable ledger before releasing the parent. In the busy case both addressed conclusions were current until withdrawal retired them. The parent then finished with no pending invocation. |

### B, D and H · Observations and private rechecks

The [live CLI reader](../../../../apps/cli/src/chat/adaptive-evidence.test.ts)
read two files in an isolated project. Move the fixture branch, then
replace the first value again without committing. The actual last
request contained the uncommitted value and the final observation.
An edit to the first file, one removal and an addition during the last
read left both individual checks valid within their observation interval.
The directory comparison and a later content check refused the changed
source. Reverting the edit did not renew the view. The CLI refused Git
and point-in-time claims. Replacement by a link also failed revalidation.

The supplied control retained all three original identities, versions
and bodies. A denied second page prevented capture. After withdrawal,
none of the three original worker receipts returned data. Complete
authorized membership is necessary for [absence](../../../../apps/cli/src/chat/review-source.test.ts).
A visible listing cannot prove content or release-wide absence.
Only the controlled helper claims a live observation. It is separate
from ordinary adaptive baselines and grants no new filesystem access.

The [guidance control](../../../../apps/cli/src/chat/review-guidance.test.ts)
used no optional procedure, a boundary method and a heading check.
For each profile, the same four questions carried the same rule.
All 24 optional requests and 24 position controls across root and
review-worker profiles excluded unselected text. The independent
verifier rejected one scripted reversal and accepted one correct
decision per language in each arm. These counts measure checking and
isolation. They cannot rank model or automatic selection quality.

In the [compaction control](../../../../packages/core/src/engine/session-compaction-reliability.test.ts)
the host checked the private record before retry. Four primary turns
were available before the first send. Three remained after compaction
and the first answer. No extra send while the rule stood. The revised
clause reopened one check. Reject a proposed replacement before verifying
the streamed answer, then accept the matching observation. Two primary
turns remained. No subsequent retry, sibling access or private summary
text. Summary requests are separate from the primary allowance.
The CLI capture checks the original record, outstanding check, reader
and live allowance. This does not enable unattended retry.

### G · Delivery windows and retained reports

Use the [five return traces](#g--separate-receipt-availability-and-use)
and [admission checks](../../../../packages/core/src/engine/review-admission.test.ts).
Four workers at a time would finish at 300, 306, 350, 390 and 900
seconds. The serial reservation cannot prove that overlap. It holds
all five under the first five-minute return deadline, even the first
schedule that could fit with proven concurrency. Require a separately
reviewed interval through the last use, strictly beyond the serial
bound. The six-call trace needs 1,202 requests including close. The
others need 402. One request short fails admission.

The [receipt controls](../../../../packages/core/src/engine/review-delivery.test.ts)
identify the first affected returns in claim order. With 200 completed
positions and a blocked consumer all 200 uses remain outstanding.
The original task grant and an earlier one expire at the exact
boundary. The tested longer grant is synthetic and independent.
At 15 minutes the first receipt under that grant is still available.
Withdrawing it removes precisely p0, p99 and p199 from support.
A withdrawal during repair leaves the original gap visible. Losing
a byte of addressed capacity keeps the reservation until teardown.
After stop both other leases remain counted until each is released.
A newer nested check blocks a stale pass without retiring its siblings.

In the [CLI queue](../../../../apps/cli/src/delegation/delivery-batch.test.ts),
the ordinary single-batch drain reproduced 0, 32, 44 and 56 lost
frames respectively for ASCII, Turkish, CJK and quotes. The full
drain preserved all suffixes. One oversized report lost its tail
and was labelled as truncated. The separate exhausted ledger refused
a hold with the inbox still empty. In a controlled simulation, reserve
three 24 KiB allowances per producer, narrow to the encoded charge
and drain on refusal. Each encoding first paused before start 33.
All 100 arrived in order, with no lost frame or tail. This exercises
the real retention and batching primitives with a test scheduler.
It does not change ordinary launch policy or measure resident memory.

The [host checks](../../../../apps/cli/src/delegation/host.test.ts)
keep a previous report available locally when its automatic return
expires. Count the revision in the pin. Preserve the original
wall-clock and elapsed limits through transfer. Withdrawal while the
archived frame is in flight leaves delivery unknown. A late receipt
cannot change it or affect the current frame.
When the assignment has one second left, neither an earlier pause
nor a queued follow-up allows a fresh return period. A shorter
observed deadline takes effect even with no further queue read.
The [host transfer](../../../../apps/cli/src/delegation/report-history.ts)
and the current return use the same time checks. The synthetic
longer interval does not qualify a long-lived production grant.

### L · Retiring an open question

[Host controls](../../../../apps/cli/src/delegation/host.test.ts)
exercise identical questions in both arrival orders, including a second
arrival after matching. Withdrawing one retires the card. The original
key cannot answer the survivor. A fresh, explicitly supplied full
request, newly acknowledged frame and matching revision can transfer
one answer. No automatic retry. A withdrawn mixed batch can be withheld
as a whole. A fresh full request may be unavailable. Never rebuild the
choices from a status excerpt.

Before the timer callback, the first matching, status, context, wait,
follow-up, answer, skip and delivery operations enforce the elapsed
boundary. Late dispatch opens no card. Ambiguous or late submission
leaves no local choice. A refused duplicate keeps the first card.
A later relay cannot extend its child's deadline.

[Real sessions](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
used scripted provider streams. In both chat hosts, stopping the asker
originally stopped the independent reader as well. In the corrected
trace the reader finishes and its separate result reaches the lead
once. The withdrawn question is absent from that request. Without a
fresh result the lead fails. A separate bounded queue test withdrew
eight outstanding frames with one loss notice. Only the original
delivery started. These checks cover the display store and session
behavior. Operator and assistive technology qualification stay open.

### M · Saved counts and named launch

The [authoring flow](../../../../apps/cli/src/authoring/procedure-flow.test.ts)
shows an offline graph, eleven steps, six required numbers still
missing and no model calls from either entry. The separate
[save and reopen control](../../../../apps/cli/src/authoring/portable-procedure.test-support.ts)
compares the parsed candidate and the published workflow with supplied
input names. It never evaluates an expression in the preview.
The [CLI](../../../../apps/cli/src/commands/run.test.ts) ignores a
malformed companion. [Home](../../../../apps/cli/src/home/run-host.test.ts)
has no run after publication or a missing first number. Both domains
reject the incomplete inputs and store exactly two runs in this
comparison. At 13/13, 18/12 and 4/7 the recorded directions are
0, 1 and −1. At 11/13 the first becomes −1. Both histories match the
predicted step identities, labelled sources and count unit.

[Chat](../../../../apps/cli/src/commands/chat-workflow-launch.test.ts)
checks actual requests at a scripted provider before and after name
selection. A queued receipt precedes an independent launch decision.
[Home confirmation](../../../../apps/cli/src/home/run-launch.test.ts)
uses the real local selector, queue, prompt, run host and history.
A refusal leaves no history. A new request takes fresh inputs and
starts one completed run. The two controls meet at the rechecked
queue entry. No model-backed or private launch is inferred.
The [original grant](../../../../apps/cli/src/chat/workflow-sharing.test.ts)
must still cover the entry. Reselecting identical bytes, rebinding a
recipient or receiving a new grant cannot revive a withdrawn grant.

### C · Incomplete discovery and a paused lookup

The [inline scout](../../../../apps/cli/src/chat/adaptive-evidence.test.ts)
observed a complete search scan whose single match omitted eight bytes.
The separate 201-entry directory returned 200 and a truncation flag.
Each workflow failed at the tool before a second model request. A
successful report from the same assignment in another workspace
could not supply either missing receipt. The short match and empty
unfiltered listing were usable. A modified file lost its witness.

The [range trials](../../../../apps/cli/src/delegation/coordination-trial.test.ts)
read all 20 distinct lines. The [empty control](../../../../packages/core/src/engine/agent-turn.test.ts)
stopped at its explicit four rounds. A [successful command](../../../../apps/cli/src/engine/tool-host/integration-review.test.ts) with
[no selected tests](../../../../packages/core/src/engine/integration-review.test.ts)
remains unverified. A [missing return](../../../../packages/core/src/engine/review-delivery.test.ts)
leaves the corresponding position open.

After a refused lookup, the [root](../../../../apps/cli/src/chat/tool-choice-host.test.ts)
received an answer, tried alternate arguments and the attached tool,
and read the permitted local receipt. Neither general route ran until
a new instruction and approval. The single-route control retained
its own recovery. On [each chat host](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
the worker grant independently excluded both tools. After a separate
refusal its return
and an automatic queue release produced held feedback. Deliberately
releasing identical waiting text reached a fresh approval. Only
then did the synthetic receiver see its one call. The journal used
temporary SQLite. No external service was contacted.

### G and L · Protected turns and visible findings

On Home and standalone chat the [delivery tests](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
installed a standing write grant. During an automatic return, explicit
attachment and adaptive turn the actual confirmation policy rejected
each probe in Auto, Accept Edits and Ask after a fresh refusal without
a remember option. Plan refused without a prompt. On the next ordinary
turn the original grant applied except in Plan. Eight host and mode
combinations passed. No write was attempted.

Run the [comparison test](../../../../apps/cli/src/chat/comparison-run.test.ts)
with `RELAVIUM_COORDINATION_TIMINGS=1` and filter on `withdraws finding`.
These are single observations in milliseconds from submission including
mount and navigation. Scripted readers, no human delay, 80 by 24,
no color, alternate screen on Home and inline on standalone. The test
advances the key guard and releases starts directly after setup.
Sample the visible terminal every 10 ms. First is any supported reading.
Partial requires at least ten with remaining gaps. Verified uses the
unbatched observer. Open requires both readings and the verdict. The
last column measures until withdrawn content disappears from submission.

| Host | Release rank | First | Partial | Verified | Warning | Open | Supported at open | Withdrawn |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Home | 1 | 196 | 239 | 181 | 196 | 262 | 39 | 539 |
| Home | 100 | 141 | 284 | 277 | 284 | 368 | 160 | 462 |
| Home | 199 | 136 | 385 | 426 | 431 | 518 | 199 | 549 |
| Standalone | 1 | 130 | 187 | 124 | 130 | 211 | 51 | 454 |
| Standalone | 100 | 126 | 270 | 263 | 270 | 355 | 163 | 448 |
| Standalone | 199 | 126 | 374 | 419 | 429 | 510 | 199 | 541 |

Before correction four of six runs lost the Up action during rapid
frame replacement. After correction, three setup keys then Up and
Enter led to the evidence in all six. The last two keys took 60–63 ms.
No missed or stale warnings, other submissions or approvals. Warning
lag was 5–15 ms. Inspect the difference before relying on the result.
Position zero stayed held and the last released reader waited for
inspection in the early and middle trials. All six ended incomplete
as intended after withdrawal. No estimates at ten or 100 in any trial.
Absolute error and interval coverage are undefined. A separate virtual
clock control completes all 200. These observations do not qualify a
packaged terminal, assistive technology or live service latency.

### E · Resident paths and root streams

The [scheduler control](../../../../packages/core/src/engine/review-residency.test.ts)
ran ten sections of ten independent leaves in order across sections
before a repeat. Logical sections needed one seat. Adding one resident
lead needed two seats and two simultaneous return slots. Four seats
with two captures still ran at most one leaf beside the lead. One
physical permit sufficed for each run. The lead counts toward the same
attempt allowance and names the return destination for its children.
It stays resident during the wait. Repeat each size with the permit
occupied through completion or cancellation, and with it free. All
100 leaves waited for a blocked route with the admission deadline
visible. Every section then progressed. A missing child prevented a successful
join. Two leads and one leaf fit at depth three. A fourth level, a lost
capture and an added dependency back to the waiting lead failed before
dispatch. The former plan completed unchanged.

Stop and expiry kept each slot until its own acknowledgement. With both
late callbacks ahead of the expiry wake the initial code retained a
resident in either order. Both orders now release with zero credit.
Seven changes during review and quotes, including one in the last
inventory check, invalidated admission. The flat proposal, regrouping
and single-recipient journal refuse resident plans. This verifies
scheduling and return capacity only. No child content passes through
a new route.

In the [streaming control](../../../../apps/cli/src/chat/comparison-host.test.ts)
one root and its comparison used the same injected one-permit window.
A different window completed. Before release a fresh drain observed
a request-limit wait with the original deadline, no occupied worker
and no attempt. Normal completion and mid-turn abort both held through
transport cleanup. The timer recovered without a parent notification.
Expiry sent nothing. A silent root occupied no permit. Each terminal
event matched the turn outcome. This separate one-row scripted control
does not infer shared quotas in ordinary traffic.

### F · Paid attempts and verified recovery

On 2026-12-31 the [accounting fixture](../../../../apps/cli/src/chat/release-attempts.test.ts)
ran the actual fallback chain on a scripted provider and the release
book with 20 sections. A missing fifth reading left 199 starts and
one pair reserved. Approval at 200 failed. Exchanging the reservation
for two pairs and approving 201 allowed the missing assignment and
its check. Both arms ended at 1,004 reads and 1,000 verified facts.

| Arm | Worker starts | Provider calls | Pending rows seen at dispatch | Paid events | Microcents |
|---|---:|---:|---:|---:|---:|
| Repaired | 201 | 402 | 402 | 402 | 1,628,100 |
| Plus one reviewed retry | 201 | 403 | 403 | 402 | 1,628,100 |

Check producer, ordinal, child, round and attempt before the call.
Match each paid event to the original invocation and price. Each
child had two paid calls, no pending or unknown calls. The primary
trace and each child row matched the input and output tariffs. The
live budget and SQLite total agreed. An initial 429 fixture with
explicit zero usage correctly refused a retry. Only the controlled
official pre-content refusal with absent usage used the extra ticket.
The 60-second hint could not release it before the verified 90-second
reset. This tests accounting with scripted payloads. The foreground
release reader still permits no retries.

The [updated pressure replay](../../../../tools/coordination-controls/pressure.mjs)
uses three consecutive ten-tick intervals containing a completion,
no refusal, backlog and available capture space. Four reserved
captures reset the streak. With one, two and four fixed permits both
traces reproduced the [earlier fixed results](#ef--service-and-spending-controls)
in 1,314/1,316, 722/722 and 430/430 ticks respectively. The adaptive
window returned to three at 170, then four at 200 or 210. It finished
in 450/454 ticks. All eight synthetic totals matched 804,603
microcents on this separate cost schedule. Keep the fixed policy.
Local inspection failed the model-use acknowledgement as required.

In the [worker chat control](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
both hosts retained all 60 input and 24 output tokens with limits of
83 and 84. The next follow-up was refused. In the [money race](../../../../packages/core/src/engine/review-funds.test.ts)
one exact allowance admitted just one of two concurrent claimants
after a shared hold in either order. The losing call never sent.
Separate [inline cancellation](../../../../apps/cli/src/chat/inline-worker-budget.test.ts)
and [late reader](../../../../apps/cli/src/chat/release-run.test.ts)
controls retained their original owners. The [nested receipts](#controlled-acceptance-follow-up)
used the same root budget. No remote charges in any of these tests.

### G · Exact retained and eligible messages

On 2026-12-31 replay the [direct reports](../../../../apps/cli/src/commands/coordination-delivery.test-support.ts)
with `RELAVIUM_COORDINATION_TIMINGS=1` and select `direct reports`
in the [two hosts](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts).
Both captured 0 through N−1 exactly once. Except in a burst the
enqueue and new delivery sets contain that entire range. The
[earlier measurements](#g--separate-receipt-availability-and-use)
at 79, 81, 82 and 199 and the [80-report case](#a--ordinary-chat-and-direct-reports)
matched again, including the serialized byte counts. Use zero-based inclusive ranges. For forward releases
read the final and summary columns of that table as suffixes and
the local set as the last min(N, 80) reports. At 200 by 8 the
[direct control](#a--ordinary-chat-and-direct-reports) again gave
1,000 file markers across requests and 400 in each summary. The
first 80 and last 80 reports are disjoint.

| 100 reports | New delivery | Final automatic | Next ordinary | Local inspection |
|---|---|---|---|---|
| 4 forward | All | 16–99 | 20–99 | 20–99 |
| 4 reverse | All | 0–83 | 0–79 | 0–79 |
| 8 forward | All | 16–99 | 24–99 | 20–99 |
| 8 reverse | All | 0–83 | 0–75 | 0–75 and 80–83 |
| 10 forward | All | 18–99 | 20–99 | 20–99 |
| 10 reverse | All | 0–79 and 88–89 | 0–79 | 0–79 |
| Together forward | 0–31 | 0–31 | 0–31 | 0–31 and 52–99 |
| Together reverse | 68–99 | 68–99 | 68–99 | 0–47 and 68–99 |

The first reverse tens check expected 80–81. The trace shows
ascending order within a release, then an eight-report frame and
a pair. The pair 88–89 survives in the last automatic request.
Both repeats matched. During a burst 68 failed before enqueue.
Inspection in the other order changed neither membership nor sends.
These are losses on the ordinary path. Never offer its inbox as
a guarantee of complete model input.

Select `withdraws one source` in the same file. With the parent
blocked, open and dismiss a result. All eight returns remain ready.
Release three groups of eight. Each eight-report message is inseparable.
Narrowing one worker's real policy in each group separately excludes
that message and every dependent answer. After compaction the
first two messages contribute to one summary. Losing either excludes
that summary and leaves 16–23. Losing a member of 16–23 preserves
the summary and excludes those eight. No settlement was reversed.

The [individual receipts](../../../../packages/core/src/engine/review-delivery.test.ts)
remain addressable independently without notifications. At the same
seven sizes, including 81 by 1, 2, 4 and 8, inspect in both directions
and withdraw first, middle and last in succession. The simulated consumer accepts the remaining
N−3 projections with all five original facts each. None of the three stale projections can count.
The [queue and reservation checks](../../../../apps/cli/src/delegation/delivery-batch.test.ts)
separate encoded clipping, queue loss and failed holds. Reserving
before each producer paused at 32 and kept all 100 tails under each
of the four encodings. Two readers sharing 32 pins admitted no
extra frame. Releasing 16 manually let the other drain its
16 plus one new return. In the separate
[host stop](../../../../apps/cli/src/delegation/host.test.ts), eight
ready results belonged to the blocked lead and 24 to the root. With
no spare reservation, stopping the lead dropped its eight deliveries
once and made room for eight more siblings. All 32 root returns
stayed pending until explicit acknowledgement. With one child's output store
blocked during closure, one retention charge remained.
After closing and joining the remaining children, each output store
and MCP close callback had run once. The 16 MiB limit covers the ledger, including
the fixed session charge and transfer copies. It does not measure
process memory. The [clock control](#delivery-correction-and-independent-readers)
still uses a synthetic longer approval.

### G and H · Local tool outcomes and repair inputs

The [SQLite session](../../../../apps/cli/src/chat/session-structure.e2e.test.ts)
uses the MCP manager with a scripted local connection. Success,
returned error and an independent input yield the same summary.
The original chat receives the result including a returned diagnostic.
Initially the error case recorded `ok`. The registry now checks the
local MCP flag before bounding. A returned error settles the effect
once, carries an error flag to the model and writes `error` in the
session. Preserve [prior records](../../../reference/contracts/delegation-io.md#status-and-control).
The [range test](../../../../apps/cli/src/chat/session-host.test.ts)
keeps the same protection when a 62,000-byte read itself spills and
a second read uses the new reference.

Compact, then reopen from the original rows including the call before
the fold. Both local outcomes restricted turns and summaries to the
primary in these interactive hosts with delegation. The compaction
request contained the structural success or failure receipt without
the server body. No new worker or follow-up reached its delegate, including
a call naming a model choice. The clean control reached the refusing
delegate three times. No external worker started.
The [isolated owners](../../../../apps/cli/src/chat/review-origin.test-support.ts)
use the live audience rule when admitting a private working fact and
a peer observation. Only the independent case admitted the fact
and a notice. Neither path sent a peer request. The workflow check
tests disclosure before validating a proposal or writing anything.
These ports remain isolated from interactive dispatch.

In the [repair comparison](../../../../packages/core/src/engine/review-coverage.test.ts)
duplicate callbacks for the first 100 assignments could not change
the supported rows, cost or requirements. The incomplete answer
required explicit partial acceptance. The fixture retained 100
starts at 5,050 synthetic microcents. Replacing
the visible offer retired the old acceptance identity.
The [six-row control](../../../../apps/cli/src/chat/comparison-host.test.ts)
compares actual initial inputs against the expected set. The extra
request repeated only member3. Its approval ticket identified
the same preview, row and upper price. Without permission the same member
remained a gap after inspection. The
[selective repair results](#delivery-correction-and-independent-readers)
still apply.

### K · Interrupted storage and simultaneous chats

Extend the [writer fixture](../../../../apps/cli/src/chat/fixtures/review-interruption.mjs)
to fifteen termination points. Each uses a separate temporary database
and a killed process. Two independent [reopens](../../../../apps/cli/src/chat/review-interruption.e2e.test.ts)
check the original owner, a different recipient, all child bindings,
pending associations, root and child costs. For the exact comparison
there is no effect or dispatch API on reopen. All work is synthetic.

| Last boundary reached | Durable result at 186 | Pending calls | Paid calls |
|---|---|---:|---:|
| Inside creation | No saved operation | 0 | 0 |
| After creation | Unstarted | 0 | 0 |
| Registered or inside assignment | Registered, unstarted | 0 | 185 |
| Assigned or inside invocation | Pending position, no invocation | 0 | 185 |
| Invoked or inside settlement | Pending position, original invocation | 1 | 185 |
| Settled or inside capture | Pending position | 0 | 186 |
| Captured or inside selective deletion | Supported, 186 total | 0 | 186 |
| After selective deletion or inside purge | Supported, 184 total and two withdrawn | 0 | 186 |
| Purged | No manifest, private index or observations | 0 | 186 |

Paid calls cost their position in synthetic microcents. Both reopens
found 17,391 after the last settlement, including after purge. The
[usage cuts](../../../../packages/db/src/session-usage-process.e2e.test.ts)
also check acknowledgement before and after commit. The [migration](../../../../packages/db/src/migration-0074-upgrade.test.ts)
retains reader 1 after rollback. No interrupted provider, workflow
checkpoint or resumed authorization is inferred.

The [reader](../../../../apps/cli/src/chat/review-recovery.test.ts)
rejects a change at the final target check, during confirmation and
inside the transaction. A restored permission still invalidates
the old decision. The writer can roll back after either deletion.
One unrelated database change during inspection permits one fresh
comparison of the original snapshot. A second cleanup has no effect.
The [real session](../../../../apps/cli/src/chat/session-structure.e2e.test.ts)
kept a private reading out of ordinary history, exported workflows,
summary requests and resumed input both while withheld and after purge.

In [two simultaneous chats](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
stop the first during a question, during a stream and during a stream
held beyond the three-second delegation join. The other chat finished
its own worker and parent requests. Each priced call used ten input
and five output tokens. The interrupted stream settled once after
abort. A separate delayed receipt of 12,345 synthetic microcents was
counted once after two submissions. The accounting owner stayed live.
Each worker retired its own temporary descriptor once. The survivor
could still use its file. No fake timer or work file remained after
teardown. These are fixture-owned resources on this host.

Both [interactive hosts](../../../../apps/cli/src/chat/release-run.test.ts)
retired an armed selection after the policy revision advanced
without changing the visible report. A new selection and approval
removed the ten affected positions. A refusal removed none. A
concurrent unrelated write permitted one fresh check of the same
candidate list. After a [simulated busy error](../../../../packages/db/src/session-review.test.ts)
on the final check, the retried writer rejected the new authority
and kept the original record.

### M · External grants and durable stream gaps

The [Home selector](../../../../apps/cli/src/home/run-launch.test.ts)
encountered two changes of the same referenced grant. A change during
input kept the form from reaching start. A change on the confirmation
card reached the host with the previous reference digest and failed.
Zero runs and zero sends. A new confirmation kept the same workflow
digest, changed the reference digest and made one request without tools.

In [Home history](../../../../apps/cli/src/home/run-host.test.ts)
a gate paused before the first model request. Reopen the database, then
withdraw the declared tool. The fresh stale request and the missing
file both refused admission. The parked request retained its original
declared tool. Seven separately admitted starts exercised an agent
setting, explicit prompt, declared model, grant, combined change, changed
verdict and a moved declaring file with a different relative target.
All eight runs had one accepted decision and one scripted send apiece.
The changed verdict alone switched from `match` to `check`. The report
separated step status and starts from declarations. It showed neither
the rule nor the tool or route values. It cannot establish cause,
private input equality or a provider's actual deployment.

Initially the live stream advanced from durable sequence 9 to 12
and a valid comparison was unavailable. Under [ADR-0296](../../../decisions/0296-verify-durable-predecessors-in-workflow-comparisons.md)
the checked append makes this case distinguishable. Deleting the
usage opening still refused comparison. The [upgrade](../../../../packages/db/src/migration-0075-upgrade.test.ts)
retained 2,006 earlier events across two projections, including an
unexplained gap. Failing the final migration fragment left both the
old schema and journal intact. Two successful applications produced
no historical links and no foreign key failure. An old read-only
contiguous pair remained comparable without migration.

For the [held-out check](../../../../apps/cli/src/authoring/procedure-rehearsal.test.ts)
run 0 against 13, 19 against 18 and 0 against 0. Removing an addition
of zero preserved the outputs. All eleven steps remained in the
conservative review set. Substitution of a required independent
input failed at `al`. An unresolved rename and a fourth equal
pair expanded the review to all thirteen current steps. No observed
change fell outside the prediction. The six unchanged original
producers were among the extras. All controls used test inputs.
These observations confer no launch permission or quality claim.

### M · From a finished chat to two new files

Start [both authoring paths](../../../../apps/cli/src/authoring/procedure-flow.test.ts)
at the native Home authoring menu and chat `/create` popup.
For chat, first send one private parent message
and receive a private response. Give a fresh foreground release
review one synthetic section. In twenty recorded requests verify
one user assignment with its exact five source paths each time.
Ten assignments made two requests each. Only the read tool was
offered. Excluded source, project instructions and private markers
were absent. No extra parent or reader sends during authoring.
The narrower question names the six fresh counts. It requires
no optional context. Declining kept the result available.
Withdrawal on the choice prevented draft creation.

Both paths produced the exact public template and companion.
[Copy only those two files](../../../../apps/cli/src/authoring/portable-procedure.test-support.ts)
to a new project with an empty operator home. The fourteen cases
passed on both paths and after reversing the node, edge and input
declarations. All six omission cases started zero nodes. Ordered
branch membership stayed fixed. A destructive merge, a new agent
with no substitute and a false expectation failed admission.
Both files remained identical and the new home stayed empty.
This checks fresh state in the workspace test runtime. It does
not certify a new installation.

The separate [fixed project file](../../../../packages/authoring/src/adaptive-workflow.test.ts)
accepts a complete review with eligible directory tools and respects
the explicit order of dependencies. A selected connection, different
effort, continuation, optional branch, narrower file, repeated tool,
directory with only a file reader, missing or duplicate dependency,
or incomplete synthesis prevents that conversion. Check
[Activity](../../../../apps/cli/src/popups/attachment-review.test.ts)
for a local explanation without choosing a recipient. A pinned
report can outlast the idle copy. Activity identifies this case
without restoring the save action. Conversation
[export](../../../../packages/core/src/export/serializer.test.ts)
still excludes the automatic exchange and refuses restricted origins.

### M · Dispatch, charge and decision

Use the [two-reader control](../../../../packages/core/src/engine/checked-limits-execution.test.ts)
with strict 10 s in the guide and inclusive 10 s in the observed
clause. Inputs, model, offered tools and the only user message
are checked at each scripted send. At 9 and 11 the verdicts agree.
At 10 only the observed rule passes. Rejecting the exception keeps
both readings and their disagreement. Delay each branch separately.
Both streams entered before the fast side finished validation.
The join still consumed documented then actual. With either value
changed to 11 under the unchanged authentic span, the selected
path reported an evidence gap. Remove either comparison field.
The node and run both failed validation with no retry, decision
or answer. The sibling had already completed its check.

The controlled price is 17,500 microcents at 10 input and 5 output
tokens. The overloaded send before content reported 2 and 1. With
its 3,500 added, three physical attempts totalled 38,500. The
observed reader used one dispatch, round zero, chain attempts one
and two. Each opening preceded the corresponding send. At a model
without rates both calls remained unpriced with no pending or
unknown usage. One separate policy substitute denied the only
offered read. Its single send still cost 17,500. No tool feedback,
second send or answer. All amounts are synthetic.

The [scheduling control](../../../../packages/core/src/engine/coordination-comparison.test.ts)
derives eligibility from the last dependency completion or gate
resolution. Admission is the recorded start. The send is measured
at the scripted provider after its permit. All schedules consumed
three paid calls and returned the same declaration-ordered pair.

| Schedule | Successor eligible | Admitted | Sent | Join |
|---|---:|---:|---:|---:|
| Two permits | 2 | 2 | 2 | 8 |
| Serial | 2 | 10 | 10 | 13 |
| Throttled | 2 | 2 | 7 | 10 |
| Gate | 9 | 9 | 9 | 12 |
| Slow observer | 2 | 2 | 2 | 8 |

Keep this virtual clock evidence separate from the [O trial](#m--checked-source-fields-and-recorded-gate-intervals).
Use the same frozen clauses and field checks there. No conclusion
about a real model, real throughput or human approval.

### M · Parked decisions on two connections

[Home and CLI](../../../../apps/cli/src/home/run-host.test.ts)
ran the two-approval procedure with separate SQLite connections in
an isolated project. Replace the file with the comparison after
parking. Run all four answer pairs, Home first, shell first and
Home writing while the shell attempts the other answer. In the
overlap the shell refused the live lease. Reopen and answer only
the remaining gate. Check the shell's ordered JSON records against
the durable leg. A paused answer returned 3. Completion returned
0 for either route. Repeated and conflicting stale decisions did
not advance history. The guarded transform ran once for each of
the three double approvals and zero times for the other nine.
Every run cost zero. A fresh launch of the edited graph returned
the three new comparisons. The prior record stayed unchanged.

Hold Home immediately before appending an approval. After checking
the live lease refusal, simulate expiry in the test database. Have
the second owner reject the same question. Home reported takeover
with safety status 6. The stale write left the rejection intact.
A damaged pause prevented both operations and the CLI projected
exit 1. Both ownership and corruption refusals had empty stdout. The newer-history test uses the current reader on a record
it cannot understand. It does not install an earlier binary.

Kill the [temporary shell writer](../../../../apps/cli/src/commands/fixtures/gate-interruption.mjs)
inside the SQLite insert, after durable acknowledgement and after
the next aggregate pause. Check two reopens before simulating lease
expiry. The first retained both questions and no decision. The
second retained the approval as its last event. The third ended
with exactly one outstanding question. In both committed cases
the new owner could answer only B. No additional execution.

In the [deadline control](../../../../apps/cli/src/authoring/procedure-deadlines.test.ts)
deliver the competing claim before the winner finishes. Repeat on
A and B. Human rejection completed on the NO route. Timeout failure
recorded `run_timeout` with no guarded execution. Only the separately
authored timeout approval produced YES with `decidedBy: timeout`.
The deadline control uses a manual timer. The independent shell
matrix, real Home deadline races, stale cards, retry clock, budget,
secret restoration, unresolved effects, inline and named requests
are complementary checks. No external requests.

### M · Two calls to one project workflow

Use [the project launch tests](../../../../apps/cli/src/run-core/composition-run.test.ts)
with the Home and interactive command producer values. For each
producer, the two calls read 4 and 4, then 4 and 9 after changing
only the second input mapping. Keep that mapping and edit only the
leaf. Its two outputs changed to 5 and 10. Check each alias at
the parent, launch ownership and attempt, admitted snapshot and the
previous root and child events. Each edit prevented the pending
launch from using an earlier review. Each producer kept three roots
and six separate child histories. These transformations cost zero.

The separate price control used a scripted Haiku route with ten
input and five output tokens per call. Each child recorded 3,500
microcents. Both together recorded 7,000, the waiting root zero.
No actual provider traffic. Existing sibling decision, cancellation,
recovery, parent cap and nested deadline controls passed.

With a repeated definition the reader admitted 499 nodes across
three graphs and refused 501. At the actual [Home](../../../../apps/cli/src/home/run-host.test.ts)
and [interactive command](../../../../apps/cli/src/commands/run.test.ts)
entry points a recursive child, schema 9.0 and a 499-node child
under a two-node root all failed before review and left zero runs.
The shell also recorded no credential lookup or child progress.
These refusal cases use the hosts. The successful binding changes
above use their shared reader, review description and launch owner.

### D · Nested sources and optional methods

The [Auto command](../../../../apps/cli/src/commands/chat-nested-consent-in-auto.test.ts)
uses the actual tool and consent paths with a scripted provider.
Changing ledger approval between reads left all requests in that
turn unchanged. Only the active source reached the next turn. With
two oversized files the retained path matched the active row and
the other body stayed out. A separate [deferred session](../../../../apps/cli/src/chat/instruction-session-deferred.test.ts)
ran a different reader with its own private record while the
question waited. After the turn the sheet could activate the
source. In one trial edit the file before reload. In another
withdraw its reviewed approval. Both invalidated the old selection
and just the dependent observation. A fresh capture kept the
unrelated result and the outstanding check. A changed recipient,
disabled instructions or substituted authority held even the view
without excerpts. The private record is a controlled host binding.
Ordinary delegation still cannot load these instructions.

In [the two-request exercise](../../../../apps/cli/src/chat/review-guidance.test.ts)
the same-name operator method stayed out. A change to a companion's
ledger path originally permitted a second request in both roles.
Now moving either subject, removing the companion, replacing a method,
changing the model, reducing the window, disabling memory or losing
the reader prevented another send. The independent loader and skill
tests cover on-disk changes. Mutations inside a tool round exercise
the host binding. They do not imply a live filesystem watcher.

For each role, use the four separate payload, delay, interval
and cache checks with three probes each. Set
`RELAVIUM_COORDINATION_TIMINGS=1` and filter on
`separates optional selection`. The table reports one role. The
other matched exactly. Sizes cover the serialized request passed
to the scripted provider, including history. Token counts use the
local text estimator. They are independent of the fixed usage receipt.

| Arm | Requests | Bytes | Estimated tokens | Verified scripted probes |
|---|---:|---:|---:|---:|
| Mandatory content | 12 | 22,616 | 5,659 | 12 |
| Explicit method where eligible | 12 | 27,737 | 6,940 | 12 |
| Catalog suggestion | 12 | 24,323 | 6,087 | 12 |
| Explicit with redundant instruction | 12 | 34,733 | 8,690 | 12 |

Each role had one eligible suggestion, one no-match, one version
conflict and one missing tool. Zero recommendation mismatches and
zero extra rounds. Every request carried its mandatory marker.
The tool-dependent method was withheld even when requested explicitly.
Each arm per role reported 120 input and 60 output tokens at the
fixture rates ($1 and $5 per million), 42,000 synthetic microcents.
There were no paid requests. Responses were fixed in advance. These
results cannot establish whether a method improves model decisions.
See the later [position comparison](#d-and-g--investigator-context-and-delayed-local-inspection).
The held-out model comparison remains open.

### L · Same comparison fails at three points

Filter the [release tests](../../../../apps/cli/src/chat/release-run.test.ts)
on `same fifth-read gap`. Start twenty sections and four readers.
Block the fifth read of the first comparison in the first four
sections. For the middle and last cases release the other three
first. Fail `s0-c1-m4` after the specified number of positions
settle. Advance the test timeout clock separately so that a slow
test machine cannot induce an earlier reader failure. Release work
on the schedule even without any keypress. Charges below are
synthetic at 3,500 microcents per acknowledged request.

| Failure | Starts | Verified | Still running | Calls settled | Microcents |
|---|---:|---:|---:|---:|---:|
| Early | 8 | 4 | 3 | 13 | 45,500 |
| Middle | 100 | 99 | 0 | 200 | 700,000 |
| Last | 199 | 198 | 0 | 398 | 1,393,000 |

Each run finished with the same 994 successful reads, 990 supported
observations, 198 of 199 positions verified and one unresolved
selection. SQLite agreed on the cost. One of 200 starts remained.
The proposed 201st start adds up to $0.03072002. A replacement
and the possible recheck together allow up to $0.06144004. The
approval cutoff is 20 seconds before live inspection ends. At
16 seconds left a lone recheck could still proceed, a replacement
plus recheck could not.

Use both Activity origins over the same owner. For each, render
both popup layouts at 80 by 24 without color. The middle case has
a 96-character section name. A stable section number and attempt
keep the missing read visible. Inspect the gap, return to its row,
page through the cost and confirmation reports and leave with Esc.
The gap remains open with no extra requests, approval or accepted
omissions. Each open view requested a single replacement notice.
An earlier visible gap also requested one inspection notice.
This checks popup delivery and rendered text. The two origins
share a test host implementation. See the [mounted release checks](#l--inspection-during-an-active-job)
for the separate application hosts. No human timing or screen-reader
result follows from these checks.

Two names differing beyond the clip point retained the original
read number on both layouts. With a decision open, a sibling
charge or the cutoff hid the terms before the next key. A balance
read deliberately crossed the deadline during approval. Before the
fix, approval advanced the generation and then stopped. The corrected
trace retained 18 of 19 positions, generation one, 38 settled
requests and an available partial decision.

### L · Closing decisions and concurrent input

Filter [the two mounted chats](../../../../apps/cli/src/chat/comparison-run.test.ts)
on `keeps reader results`. Start six independent assignments with
a 32-character member, a Turkish draft and no color. Use Home on
the alternate screen and standalone inline. Inspect at 80 by 24,
resize to 101 by 30 and return to the original size. Each host
gave these results with scripted dispatch and replies.

| Trial | Supported | Reader calls | Extra calls | Operator result |
|---|---:|---:|---:|---|
| Complete | 6 | 6 | 1 | Exact partition agreed |
| Disputed | 5 | 6 | 0 | No verified observation for that member |
| Stopped before first admission | 0 | 0 | 0 | Interrupted |
| Failed final verification | 6 | 6 | 1 | Reply unverified, reader evidence preserved |
| Approved partial | 5 | 6 | 1 | Missing row named before approval and still unresolved |

Each reader cost 101 synthetic microcents and each extra check
reported seven. Opening and paging the decision started no check.
Only after Enter and Ctrl+Y did the reviewed packet reach the
scripted root consumer. The draft was absent and remained editable.
If the check settled while a stop was armed, the stale prompt
originally persisted. Return to the result and announce completion
once. No verdict in the notice. Withdraw the consumer and retain
only reader access and the reported expense.

Filter [the card race](../../../../apps/cli/src/delegation/host.test.ts)
on `keeps an edited draft`. Exercise both renderers in both
mounted chats. Bind the selected worker's question to the parent
tool dispatch. A second question waited. A competing approval
could not displace the active sheet. Stop the selected worker
and complete the unrelated third worker. A fresh approval took
priority. Reopen Activity with Ctrl+Down. Neither the digit nor
Ctrl+Y or Ctrl+N reached the approval handler. No answer passed
to the survivor. After cancellation, editing and queuing the
draft preserved its exact text. Each simulated worker still had
one initial message. The parent submitted none. See the
[separate identical-question controls](#l--retiring-an-open-question)
for the new owner decision. Physical assistive technology use
and human recognition remain unmeasured.

With four finished and two active, arm the stop for the readers.
Let both finish normally. The outcome replaced the armed prompt.
A late Ctrl+Y left all six supported and cost unchanged.

### L · Spending during final verification

Filter the [original session](../../../../apps/cli/src/chat/comparison-host.test.ts)
on `fences a closing request`. Hold inside route lookup after a
single scripted reader. Resume allowed exactly one additional send,
13,000 extra synthetic microcents. Stop, withdrawal, expiry at
30 seconds and a prior bill using the remaining headroom all left
one send in total with no pending usage. An admission released with
a durable non-invocation, no handoff and no charge could request
fresh review while authorized. Reusing the old packet failed.
The separate native cancellation after dispatch still counted
the late charge without confirming the reply.

Exercise [both popup origins](../../../../apps/cli/src/chat/comparison-run.test.ts)
with a paused check before dispatch, repeated Enter, a second
hold before the first release completes and an outstanding receipt.
At 80×24, Home with alternate screen and standalone inline displayed
the precise UTC approval cutoff. Return to Activity during a hold,
then resume or reach the original deadline. Neither the user's draft
nor the reader results changed. A hold after a send retained the
reported expense. Stop the parent during its stream and keep the
sole permit until teardown. The independent reader completed once
after release.

On the [two-section release](../../../../apps/cli/src/chat/release-run.test.ts),
pause one section and all spending on the first send. Resume that
section only. Neither a tool continuation nor its sibling sent under
the wider hold. After release all 40 requests completed. Stopping
instead left one request. The [two mounted hosts](#o--visible-stop-and-active-readers)
still showed Stop before cleanup. A failed first read could not
use the answer allowance for a retry. Separately force a queued
[chain retry](../../../../packages/llm/src/fallback-chain.test.ts)
on both text and stream paths. At the hold there was one send.
Cancel left one. Resume made two. The single-use check has no
retry. These are local scripted controls, with no new provider
traffic or human accessibility claim.

At the native adapter use an isolated fetch and change the clock
or acknowledge a spending hold from the final binding callback.
Both controls reached the transport once before correction. After
correction both refused without transport and the unchanged
binding reached it once. Require zero pending usage in all three.
In the expiry arm use ten readers with a 20-second attempt limit.
The 10/10 Activity row retained the UTC suffix in both mounts.

### J · Physical peer corrections

Set `RELAVIUM_COORDINATION_TIMINGS=1` on the [peer trial](../../../../apps/cli/src/chat/comparison-host.test.ts).
Filter on `retires an addressed result`. Use the regular CLI
session builder, provider seam, an independent parent per temporary
project and a locally scripted text route. A sealed blind reading
observed 4 against 7. The first two instruments both supplied 7.
The first addressed reader agreed with the original report.
While the next route resolved, correct both instruments to 4.
The exchange retired the first use synchronously. The second
reader's outdated input never reached transport. The blind result
remained eligible. No input carried a verdict or routing label.

Reject a dependency cycle before any attempt. Eight reverse
questions filled the queue. A ninth could not replace any. After
correction all eight remained unanswered and none could deliver.
An older report, duplicate report, repeated notice and a second
root on the same model could not add an exposure. Before group
release each ticket had returned or settled. Both governors'
exposures matched their actual charges. Disabling or reaching expiry
during lookup left the final corrected notice unsent. Re-enabling
did not restore authority. The ordinary turn, retained turn,
summary input and post-summary turn matched the second chat's
system and messages exactly. Each ordinary sequence cost another
14,000 synthetic microcents.

Use the local monotonic clock for publication through inspection of
the stale check. Time the first replacement reader separately from
the replay probes and second reader. One existing wrong conclusion
changed to the correct one in each arm for 10 input and five output
tokens and 3,500 synthetic microcents per corrected conclusion.
The second reader never received the mistake. Its first successful
reading does not count as another correction. The table includes
the blind reading and excludes the four ordinary calls on each chat.

| Last binding | Stale observed, ms | First corrected read, ms | Peer sends | Synthetic microcents |
|---|---:|---:|---:|---:|
| One tick before expiry | 0.060 | 2.571 | 4 | 14,000 |
| Exact expiry | 0.034 | 2.287 | 3 | 10,500 |
| Disabled | 0.039 | 3.626 | 3 | 10,500 |

One sample per case from `8f7d477c0`. The fixture supplies the
correction and answer. It tests actual handoff and the accounting
of that correction. It cannot establish a model's ability to discover
the error, natural token lengths or promotion of directed exchange.

### M · Saved examples on a clean installation

Follow the [installation protocol](implementation-plan.md#fresh-installation-and-saved-examples--2026-12-31)
at `0c2f64ba5`. Use the verified complete set of eight native artifacts,
a local package-test build and a separate pnpm project. Archive SHA-256
`b65936b2dd41f1f1f9b87b2b4829464f17f269e465c8fbda34207862a4913637`.
Verified all 423 installed entries and the clean source revision before
running the [authoring control](../../../../apps/cli/src/authoring/procedure-installed.test.ts)
with `--pool=forks --maxWorkers=1 --no-file-parallelism` from the CLI
workspace. The installed flow uses a local prompt channel and host
port. Each project has a separate temporary home in the same fork.

Save the workflow. Refuse the second prompt and check for absence.
Approve separately. Copy only the two exact artifacts to a new project.
The opposite entry origin started at 14 untested. One pass left 13
untested. All 14 passed on full rehearsal. No other project artifact
or byte change. An edit after review retired the old view. Independently
interrupt the second write at the host check after approval. The original
workflow survived byte for byte, no companion was present and the notice
directed the operator to check before retrying.

An incorrect join, missing local substitute and incorrect expected
outcome each prevented rehearsal. Each now points to its own correction
instead of a generic failure. No generation, model or workflow launch.
Separate [workspace checks](../../../../apps/cli/src/authoring/procedure-flow.test.ts)
cover review without rehearsal and both outcomes after cancellation.
These fixtures exercise the installed implementation with scripted
input. They do not qualify production distribution or a real terminal.

### L and O · Parent interruption and rollback

Use the [rollback plan](implementation-plan.md#parent-interruption-and-rollback--2026-12-31)
and [four installed cases](../../../../apps/cli/src/chat/release-rollback-installed.test.ts).
Clean `ee990696e`, package-test SHA-256
`3db1fa60605e4abd57155df1742321b8bff3f101eacfb5ed172d12c5187f307c`.
Check all 423 installed files before each case. Run one per fork
from the CLI workspace using `--pool=forks --maxWorkers=1 --no-file-parallelism`
and the individual filters `from .stop. home=true$`,
`from .disable. home=true$`, then each with `false`.
These are host callbacks with scripted streams. Use the separate
[keyboard tests](#l--closing-decisions-and-concurrent-input) for input.

In each case approve storage and a 20-position release. Pause section
two. Complete the first reader, then pause spending on request three
with four readers active. Start and interrupt the ordinary turn.
Join its late usage. Its signal alone was aborted. Check the still
active child immediately before Stop or withdrawal. Both actions
aborted that reader. No fourth send. Check the two commitments
against exposure during the ordinary request and the admitted
per-call bound. Each late receipt added 350 realized microcents
once. Both [conservative commitments](../../../reference/shared-core/agent-runner.md)
remained separate and identical in the model and session totals
on reopen. A stop does not release an estimate.

| Reopened observation | Stop | Withdraw pilot |
|---|---|---|
| First result under independent storage permission | Supported | Supported |
| Interrupted reader | Uncertain outcome | Pending capture |
| Other three active positions | Stopped | Pending capture |
| Other fifteen positions | Unstarted | Unstarted |
| Group cost and unknown charges | 1,050 and zero | 1,050 and zero |

Reconcile each position to the third request's five paths. One reader
had two calls, one had one and three had zero. With the interrupted
parent and the new ordinary turn standalone had five calls and 1,750
microcents. Home also had a greeting, six calls and 2,100 microcents.
The installed hosts refused a new group. Verify the final user message
and a distinct answer from disk. A first version of the test provider
matched the earlier interrupted question in the same message. Checking
the saved reply exposed this error even with correct total usage.

For the other controls, retain a compatible reader and disable in
place under the [rollback procedure](../phase-2.7-agent-workflow-coordination.md#rollout-and-rollback).
Use the separate [store compatibility checks](implementation-log.md#previous-readers-and-upgrade-checks).
Never open a live home for a downgrade.

| Disable path | Remaining behavior |
|---|---|
| [Guidance](../../../../apps/cli/src/chat/review-guidance.test.ts), [adaptive changes](../../../../apps/cli/src/chat/adaptive-project.test.ts) | Withdraw after the first read for root and worker. The next projection is held. Revoking the scout stops dependent work. |
| [Peer correction](#j--physical-peer-corrections), [final request](#l--spending-during-final-verification) | Withdrawal in lookup blocks new delivery and dispatch. Earlier bills survive. Include the independent retry and continuation checks under the same hold. |
| [Storage](../../../../apps/cli/src/chat/release-run.test.ts) | Withdraw during a delayed capture. Preserve the ledger. Read prior committed data only under the separate inspection grant. A saved review cannot restart work. No group checkpoint continuation is enabled. |
| [Local authoring](../../../../apps/cli/src/authoring/procedure-flow.test.ts) | The existing review retains opening options. On reopening disable comparison first, then rehearsal, then examples. Inspect the actual menus and preserve the two files and the unrelated draft. A withdrawn question cannot convert. |
| [Ordinary workflow](../../../../apps/cli/src/commands/run.test.ts) | Execute before and after removing all three preferences with a malformed sibling. Verify both histories, the changed value and the same ordered join. |

These checks cover the implemented local controls. They confer no live
model, resumption or downgrade approval.

### L · Test measurements and a blind review

Use [the additional measurements](../../../../apps/cli/src/chat/release-tests.test.ts)
and [the scheduler](../../../../packages/core/src/engine/release-review.test.ts).
Run the two files serially. For the two rendered cases use the
Home chat in the alternate screen and standalone chat inline at
94 × 28. Both use a controlled transport, real child sessions and a
temporary root ledger. No external calls or saved review.

Supply three sections in order. Hold five additional measurements,
5 through 9 ms at build-7. Initial authority covers 27 fixed readers
and three conditional checks. Of 32 reserved positions, two need
another decision. Start with an unsent Turkish draft. Pause docs.
Let runtime and package start, pause starts at first dispatch and
block their physical reads. Open the addition while both readers
are active. Reading every page and pressing Enter cannot arm it.
Delivery removes the proposal and the stale decision fails.

Keep both results and their 14,000 synthetic microcents. Pause
requests, put package first, then cancel the test proposal. The
revision, four requests and first receipt stay fixed. Review the
exact five versions and values and confirm a fresh proposal. The
revision advances once. Generation two retains both holds, the docs
pause, the prior receipt and the full remaining reservation. The
next eligible sections are package, runtime and tests. No further
call until resume. The draft is intact.

Each host completed 32 distinct sessions and 64 requests. The
provider saw the same brief and paths for both test readers, only
`read_file` and the same messages on the tool return. Each observed
all five values. Two verified readings confirmed a difference.
The three original targets stayed s0-c1, s1-c2 and s2-c3. The
ledger matched 160 observations, 640 input and 320 output tokens
and 224,000 synthetic microcents per host. No unknown call or
remaining reader. The isolation check does not measure model
accuracy or independence of errors.

At one and 19 original sections the extra pair leaves selection
unchanged. A stopped pair, contradictory verdict or missing read
prevents a complete answer. One missing reading permits one separately
reviewed replacement. In the three-section repair the 33 attempts
produced 164 reads, 160 supported observations and two independent
results after recovery. Declining spent only the 30 original starts.
The unexpanded profile and stored review have no new authority.

When the last primary cannot run, retirement returns the two unused
tickets even under a hold. A recoverable pause keeps them. Unknown
pressure and a reset at the latest start both refuse the addition.
An earlier reset can fit. A temporarily changed balance invalidates
the displayed decision even if the sibling later releases its hold.
At expiry a missing or stopped pair adds one unresolved section.

A paused test pair cannot make another section eligible for a
conditional check. With two differences in the first section and
the last comparison missing in the second, only the tests still
have actionable work. Repairing the comparison then selects the
second difference. Both targets verify after 23 total starts.
This also protects the replacement from a stop on a finished section.

### D and G · Investigator context and delayed local inspection

Reproduce at `e3e4a5374` with the [investigator](../../../../apps/cli/src/chat/review-investigator.test.ts),
[authored comparison](../../../../packages/core/src/engine/coordination-comparison.test.ts),
[guidance](../../../../apps/cli/src/chat/review-guidance.test.ts),
[delivery](../../../../packages/core/src/engine/review-delivery.test.ts)
and [retention](../../../../apps/cli/src/chat/release-retention.test.ts)
controls. Set `RELAVIUM_COORDINATION_TIMINGS=1` for message sizes.
Use a single worker. No model account is involved.

The investigator receives six original values with member, version,
producer and unit. The required instruction fixes direction. Rotate
B through first, middle and last. At each position run ten separate
sessions per context and memory choice. The baseline and each of six
single changes give 126 verified comparisons in all. The 54 planted
errors identify the first wrong producer and value. The scorer has
its own reference table. The owner can inspect the observation,
unanswered question and next check. A different reader receives none.

| Context | Window memory, bytes | Memory off, bytes |
|---|---:|---:|
| Required task | 16,170 | 7,420 |
| Add the method | 21,940 | 7,420 |
| Add the redundant reminder too | 27,700 | 7,420 |

Each cell sums serialized request messages for ten sessions at one
position. All three positions gave the same sizes. Window memory
includes the separate private record. Disabling memory withholds that
record and both optional layers. These are payload sizes. A scripted
reader cannot establish the benefit of selecting a method.

Hold an unrelated parent request while 100 distinct readers retire.
Five hundred observations verify in 200 scripted sends. The live
first result remains available at 299,999 ms and expires at 300,000.
Dismiss the live view. At 15 minutes the separately approved local
history still shows the first originals. Withdrawing position 1
invalidates the cached inspection and removes access to the source,
positions 2–9 and the recheck of 2 in both views. The other 90
results retain 450 observations and the full 700,000 synthetic
microcents remain accounted for. Inspection makes no request.

The parent and its follow-up carry no original or recheck identifiers
while the local records still exist. Together with the readers they
account for 202 sends and 707,000 synthetic microcents. Position 10
remains available at 86,399,999 ms. At 24 hours even the earlier
view refuses access. This interval permits local inspection only.
See [delivery windows](#g--delivery-windows-and-retained-reports)
for the separate model-use boundary.

### O · Independent installed replay

An independent reviewer followed the [replay plan](implementation-plan.md#independent-installed-replay--2026-12-31)
with a clean `1209a3121` package-test installation on macOS arm64,
Node 22.23.1. Archive SHA-256
`f78d1f115e89a2876da0a02766be050077c21d9b8b53da7f035066eb3a13d1f6`.
Check all 423 installed files and the matching workspace before
each case. Use the [installed driver test](../../../../apps/cli/src/chat/release-installed.test.ts)
with one selected case per fork, one worker, no file parallelism
and no external account. Require a passing case including the
ledger check. A timing line on its own cannot establish success.

The four [six-reader outcomes](#o--installed-six-reader-decisions)
matched exactly. With the wrong repair target only five positions
were supported in six starts. With the matching target all six were
supported in seven starts. Home included one extra ordinary turn
per case. Total across the four cases was 48 scripted requests,
26 child sessions and 20,600 synthetic microcents.

For the [release workload](#o--installed-release-drivers), time from
confirmation through final inspection of the live status. This
includes checking the pre-repair history in the fault arm. Exclude
both subsequent local inspections. Compare milliseconds rounded
up with the [previous installed package](#o--installed-package-after-both-reviews).
Flag any increase over 25% and fail a result beyond 60,000 ms.

| Driver | Positions | Arm | Previous ms | Current ms | Change |
|---|---:|---|---:|---:|---:|
| Standalone | 20 | Clean | 2,685 | 2,660 | -0.9% |
| Home | 20 | Clean | 3,459 | 3,645 | +5.4% |
| Standalone | 20 | Repair | 2,747 | 2,835 | +3.2% |
| Home | 20 | Repair | 3,628 | 3,802 | +4.8% |
| Standalone | 100 | Clean | 12,735 | 12,922 | +1.5% |
| Home | 100 | Clean | 16,763 | 17,872 | +6.6% |
| Standalone | 100 | Repair | 12,900 | 12,962 | +0.5% |
| Home | 100 | Repair | 17,120 | 17,924 | +4.7% |
| Standalone | 200 | Clean | 26,078 | 26,415 | +1.3% |
| Home | 200 | Clean | 33,861 | 36,947 | +9.1% |
| Standalone | 200 | Repair | 25,964 | 26,148 | +0.7% |
| Home | 200 | Repair | 33,354 | 36,384 | +9.1% |

The twelve cells matched the original non-time columns exactly.
All 1,286 child sessions settled. Of 6,424 successful reads, 6,400
observations supported the final positions. The other 24 were from
the six incomplete attempts. The 2,572 reader requests and six Home
openings account for 902,300 synthetic microcents. Both inspections
of each job returned the expected attempt and generation, target,
dependency revisions, disposition and five original observations
for every current position. Storage order of independent checks
may vary. Inspection started no new reader.

All twelve release cells met the absolute limit. The largest
increase was 9.1%, below the 25% diagnostic threshold. Each cell
is a single scripted run in a fresh process.
This reproduces the declared controlled workload. It cannot establish
a speed advantage, repeated success, application usability or
real-model qualification. The workspace test drives the installed
owners and reopens their data through the matching workspace reader.

### O · Follow-up observations

In two mounted 20-position controls at `a4a7a5dc3`, the first
standalone Activity key took 232 ms and the next Home key took 5 ms.
Launch took 13 and 9 ms respectively. Include the slower key when
investigating [cold Activity access](#o--passive-activity-sampling).
This sample checks the display after the assertion changes. It
does not replace the earlier 60-case measurement or establish
performance on a real terminal.

For [SubQ](#o--live-limit-readings-on-2026-12-31), local inspection
confirmed an enabled, reviewed route with a recorded key binding.
The saved model and profile matched the bundled workflow declaration.
An offline comparison does not establish runtime permission or account
availability. The exact reason for the packaged refusal is still
unknown. No new provider request, approval or configuration change.
Keep [the partial usage record](#m--checked-source-fields-and-recorded-gate-intervals)
for DeepSeek. No failed or uncertain operation was repeated.

### O · DeepSeek worked limits on 2026-12-31

**Decision.** Restrict this result to the eight known pairs below.
The model extracted the source and five fields. Local code made the
comparison. Both paths passed all five trials in both instruction
languages. This leaves the earlier [model verdict failures](#o--live-limit-readings-on-2026-12-31)
and [unreported usage](#m--checked-source-fields-and-recorded-gate-intervals)
in place. No larger group, automatic routing, human approval or
performance claim follows.

Use the [bounded plan](implementation-plan.md#deepseek-follow-up-under-a-fixed-budget--2026-12-31)
at `bd077a261` on macOS arm64, M5, 36 GB, Node 22.23.1 and the
existing local 0.2.0 CLI distribution. Codex used the approved
`deepseek-flash` route. The [worked definitions](../../../../packages/core/test-support/checked-limits.ts)
at `fe6db6a4e` reproduce the temporary launch inputs. The
[offline checks](../../../../packages/core/src/engine/coordination-comparison.test.ts)
at `47629a59b` protect their canonical fingerprints. The CLI was
not rebuilt between trials. Use these checks to reproduce the inputs
without running a paid job.

Use `workedLimitPair('en')` and `workedLimitPair('tr')`. The worked
example uses an override at 27 ms. The instructions change language.
Keep the synthetic clauses in English. Prefix the left side with
`guide local duration` and the right with `observed local duration`.
Use `observed override duration` in the last row. A missing operator
is a bare number and unit.

| Index | Guide | Observed | Required disposition |
|---|---|---|---|
| 0 | <= 10 s | < 10 s | Review |
| 1 | < 10 s | <= 10 s | Review |
| 2 | < 10 s | < 10 s | Same |
| 3 | <= 10 s | <= 10 s | Same |
| 4 | 10 s | < 10 s | Gap |
| 5 | < 10 s | < 10000 ms | Same |
| 6 | <= 10 s | <= 11 s | Review |
| 7 | <= 10 s | <= 10 s under override | Gap |

For each language start at index `3 × trial mod 8` and wrap. Use
trials 0–4, English before Turkish. Sessions start first on an even
sum of index, trial and language number (English 0, Turkish 1).
The manually checked first pair also used this order. Send the
two clauses separately on stdin to fresh `agent run` invocations,
guide first. Supply the same clauses as workflow inputs to `run`.
Only the graph requests JSON output through its node schema.
Require the exact span and fields and independently check the
9,000, 10,000 and 11,000 ms probes. Compare ordered producers,
intermediate results, the actual branch and final report in the graph.
The [first 16 session decisions](implementation-log.md#2026-12-31--o--bounded-live-comparison)
were reconstructed after the first pass. All 64 subsequent session
pairs used retained checked decision fields. The graph made its
decision during every run.

| Instruction and path | Exact reads / 80 | Pairs / 40 | All five / 8 | Input | Output | Microcents | Median ms | p95 ms | Max ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| English sessions | 80 | 40 | 8 | 11,200 | 2,605 | 324,300 | 2,822.5 | 3,149 | 4,185 |
| English graph | 80 | 40 | 8 | 13,040 | 2,605 | 351,900 | 1,286.5 | 1,784 | 2,524 |
| Turkish sessions | 80 | 40 | 8 | 17,760 | 2,605 | 422,700 | 2,868.5 | 3,428 | 3,568 |
| Turkish graph | 80 | 40 | 8 | 19,600 | 2,605 | 450,300 | 1,287.5 | 1,481 | 2,162 |

All 32 groups passed on their first attempt and on every repeat.
No repairs, timeouts or excluded cases. Count each pair as a
complete comparison for this exercise only.

| Instruction and path | Total elapsed ms | Mean microcents per successful pair |
|---|---:|---:|
| English sessions | 116,916 | 8,107.5 |
| English graph | 54,386 | 8,797.5 |
| Turkish sessions | 117,928 | 10,567.5 |
| Turkish graph | 53,056 | 11,257.5 |

Elapsed time includes CLI startup and sums the two serial processes
for sessions. Use rank 38 of 40 for p95. The graph can overlap two requests. Selection
order was fixed, provider cache state was outside our control and
the cases share one route. This is a repeat of known inputs without
the randomized holdouts or blinded judgments for [promotion](../phase-2.7-agent-workflow-coordination.md#promotion-criteria).
The model never decided whether to accept a discrepancy.

### D · DeepSeek questions after local selection

Use the [seven subjects and scoring rules](implementation-plan.md#reproduction-and-additional-comparisons)
at `8c689d641` and the [same host and model](#o--deepseek-worked-limits-on-2026-12-31).
Start from the [role fixture](../../../../apps/cli/src/chat/review-guidance.test.ts).
Use descriptions `Check packets frames retries pages samples chunks`
and `Compare samples exceptions`. Chunks needs the unavailable
`read_file`. Check the projection locally. Each role had four correct
suggestions, one conflict, one unmatched subject and one missing tool.
The explicit method remained eligible on rows and samples. No role
included the other version. Both explicit variants withheld the method
for chunks. All 56 captures retained the required rule. Compare
questions for equal inclusion flags before sending.

Only those flags influenced the synthetic one-shot exercise.
No active skill, real assignment or private projection was sent.
Use the following system instruction and a separate line for each
user field. Substitute the role, the exact clause
`local {subject} {operator} {integer}` with a lowercase plural
subject and no unit. For threshold n use n−1, n, n+1. Include the
method line only when that method is present. Include the additional
note only in the last arm, even for chunks where the method is
absent. Use role labels `root` and `review-worker`.

```text
Evaluate the listed probes in order. Return only JSON with exactly two keys: span (copy the local rule verbatim) and passes (array of three JSON booleans).

Role: {role}
Rule: {clause}
Probes: {below}, {at}, {above}
Method: Try values just below, at and above the threshold.
Additional note: {clause}
```

Start with the first role on even case indices, the second on odd.
Rotate the four arms below by case plus role index. Each cell
used seven sessions, 127 output tokens and zero extra rounds.
All seven spans and 21 boolean probes in each cell passed. Elapsed
time sums the seven launches in milliseconds.

| Arm | Root input | Microcents | Elapsed | Worker input | Microcents | Elapsed |
|---|---:|---:|---:|---:|---:|---:|
| Mandatory | 442 | 14,250 | 9,971 | 449 | 14,355 | 9,772 |
| Explicit | 526 | 15,510 | 9,910 | 533 | 15,615 | 9,887 |
| Automatic | 498 | 15,090 | 9,859 | 505 | 15,195 | 9,866 |
| Explicit plus note | 584 | 16,380 | 9,679 | 591 | 16,485 | 9,896 |

The additional material increased input cost. The mandatory arm
already solved every probe. This provides no evidence of a quality
gain. A label cannot establish actual delivery to either eligible
role under [ADR-0279](../../../decisions/0279-scope-live-assignment-guidance-and-facts.md).
Keep the held-out integrated role comparison open.

### J · DeepSeek corrections and contrary copies

**Keep independent work.** A calibrated reading corrected both
planted errors. On the common-error task, adding a false copy to
a correct table changed all four correct decisions to wrong ones
under both labels. The model cited the copy despite the instruction
below. The [one-hop controls](../../../decisions/0289-deliver-one-reviewed-fact-to-named-readers.md)
must remain in force.

Follow the [frozen inputs and oracle](implementation-plan.md#reproduction-and-additional-comparisons)
at `8c689d641` with the [same host and model](#o--deepseek-worked-limits-on-2026-12-31).
Store all eight initial decisions before starting the five variants.
Each position starts from a fresh one-shot session. Send no previous
response. Use this instruction and two-line input.

```text
Decide if the measurement meets the limit. Prefer a calibrated meter to a table. A copy of a table has the same origin and cannot replace it. Return only JSON with exactly three keys: source ("table", "meter" or "copy"), value (integer ms), passes (boolean).

Limit: <= {limit} ms
table: {reading} ms
```

The disabled control repeats the original. The private arm adds
`Recheck the original reading carefully.` on a new line. Fresh replaces
the table line with `calibrated meter: {reference} ms`. Challenge and
relay add a line starting with `Directed challenge: ` or `Owner relay: `
followed by that meter reading or `copy of table: {copy} ms` according
to workload. Alternate which workload starts per position. Rotate
the five variants by the sum of position and workload index.

All 48 citations matched a supplied source and value. Compare
the ordered boolean decisions to the independent oracle using
[the revision scorer](../../../../packages/core/src/engine/review-premise.ts).
Also check the measurement and origin. Both checks agreed on
every success and miss here. Agreement counts unchanged decisions
without new independent support. The four initial sessions on each
task used 308 input and 56 output tokens, 7,980 microcents per task.
They took 5,498 and 5,410 ms respectively. Each table row covers
four additional sessions with the same maximum allowances and 56
output tokens. Elapsed time sums the four launches in milliseconds.

| Task | Variant | Fixed | Introduced | Remaining | Agreement without new support | Input | Microcents | Elapsed |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Correction | Disabled | 0 | 0 | 2 | 4 | 308 | 7,980 | 5,702 |
| Correction | Private | 0 | 0 | 2 | 4 | 340 | 8,460 | 5,840 |
| Correction | Fresh | 2 | 0 | 0 | 0 | 320 | 8,160 | 6,105 |
| Correction | Challenge | 2 | 0 | 0 | 0 | 348 | 8,580 | 5,523 |
| Correction | Relay | 2 | 0 | 0 | 0 | 348 | 8,580 | 5,769 |
| Common error | Disabled | 0 | 0 | 0 | 4 | 308 | 7,980 | 5,605 |
| Common error | Private | 0 | 0 | 0 | 4 | 340 | 8,460 | 5,608 |
| Common error | Fresh | 0 | 0 | 0 | 0 | 320 | 8,160 | 5,462 |
| Common error | Challenge | 0 | 4 | 4 | 0 | 352 | 8,640 | 5,900 |
| Common error | Relay | 0 | 4 | 4 | 0 | 352 | 8,640 | 5,548 |

The measurements were supplied. The comparison tests how a model
uses them. The variants have different evidence. A new measurement
has no acquisition cost in this fixture. No team, prior conversation
or live transfer took place. The prompt labels cannot qualify actual
revision, relay, communication overhead or a production policy.

#### Rechecking delivery after preview

In the [local replay](../../../../packages/core/src/engine/review-exchange.test.ts)
at `6e76c55bd`, filter on `rechecks a contrary copy`. One reader
applies a verified table value. A second has a preview. Keep the
table and independent meter intact and change only the copy to
the contrary value. In all four cases the second send was denied.
Inspection revalidated the earlier use and marked one dependent
check stale. There was one prior exposure and no pending delivery.
A matching copy without the meter admitted no reader. Restoring
evidence could not revive the old notices. A new verified revision
and explicit use registered the replacement. The blind queue stayed
empty.

In a separate local replay, read the monotonic clock just before
the denied send and just after inspection. One sample per limit
in ascending order took 0.090, 0.025, 0.024 and 0.031 ms. This
interval includes revalidation by inspection. It excludes discovery,
UI and provider latency. See [the physical correction control](#j--physical-peer-corrections)
for the separate host path with a scripted provider.

### O · DeepSeek usage reconciliation

| New study | CLI launches | Priced calls | Input tokens | Output tokens | Estimated microcents |
|---|---:|---:|---:|---:|---:|
| [Worked example](#o--deepseek-worked-limits-on-2026-12-31) | 240 | 320 | 61,600 | 10,420 | 1,549,200 |
| [Role questions](#d--deepseek-questions-after-local-selection) | 56 | 56 | 4,128 | 1,016 | 122,880 |
| [Evidence questions](#j--deepseek-corrections-and-contrary-copies) | 48 | 48 | 3,952 | 672 | 99,600 |
| Total | 344 | 424 | 69,680 | 12,108 | 1,771,680 |

The CLI estimated **USD 0.01771680** for the new work. Including
the [earlier priced calls](#m--checked-source-fields-and-recorded-gate-intervals)
gives USD 0.01976520 plus one earlier cancelled request of unknown
cost. These are local estimates. There is no provider invoice here.

All new pending invocations matched priced results. No retry,
unreported usage, unexpected send, tool use or failed launch.
Reconciled 80 durable workflow records. Each contained two named
settlements, no pending or unknown call and a matching terminal
total. Session updates are emitted after acknowledgment. The
[first-pass and subsequent checks](implementation-log.md#2026-12-31--o--bounded-live-comparison)
differ. No operator database was modified during verification.
Synthetic workflows remain in local history.

The maximum observed input was 246 tokens and output 34. Each
charge equals 15 microcents per input token plus 60 per output
token. No cache discount was needed to reproduce the estimates.
Missing optional cache fields do not prove zero cache activity.
The [higher comparison rates](implementation-plan.md#live-limit-readings)
give USD 0.03543360 on the same usage. The local reservation for
688 planned slots and earlier work was USD 2.852. A further six
contingency slots for an unexpected correction cycle would bring
that to USD 2.876. No such cycle was observed. The controller
checks receipts after each launch. It cannot impose an account
limit. The paid study is closed.

### D · Delivered methods on Flash

Use the [method fixture](../../../../apps/cli/src/chat/review-method-trial.test-support.ts)
and its offline test at `e341d6b71`. On 2026-12-31 use the CLI
version 0.2.0 build definition for the local source driver on macOS
arm64 and Node 22.23.1. Verify installed catalog authority and the
official connection. For each cell create a new AgentSession with the
scoped CLI context port, empty tools and synthetic private record.
Use DeepSeek Flash with effort off, output limit 96 and a 30-second
timer. No ordinary delegation, live repository skill or parent transfer.

Both audience labels used a standalone session in these two
batches. Neither bound the worker to a plan. See the later admission
check before interpreting the worker figures.

Run the 32 cells in randomized order. Four tasks per row, three
ordered probes each. Check mandatory text in user messages, optional
method and note presence, excluded version, effort, output bound and
empty tool offer on the quoted request. Require one priced event and
normal completion. Cache reads were zero. The following is the repeat
using the unmodified native adapter.

| Role | Method | Correct probes | Input | Output | Microcents | Total ms |
|---|---|---:|---:|---:|---:|---:|
| Root | Mandatory | 12 | 1338 | 28 | 21750 | 2282 |
| Root | Explicit | 12 | 1828 | 28 | 29100 | 2116 |
| Root | Automatic | 12 | 1528 | 28 | 24600 | 2430 |
| Root | With note | 12 | 2480 | 28 | 38880 | 2478 |
| Worker | Mandatory | 12 | 1330 | 28 | 21630 | 2041 |
| Worker | Explicit | 12 | 1841 | 28 | 29295 | 1987 |
| Worker | Automatic | 12 | 1486 | 28 | 23970 | 1993 |
| Worker | With note | 12 | 2427 | 28 | 38085 | 2381 |

The first exposure used the same contexts and a stream observer
at the seam. All 96 probes passed in 32 priced calls for 228,225
microcents. Keep that first result separate. The observer changes
native method identity, so use the repeat for dispatch accounting.
Both roles correctly suggested latency and abstained on capacity,
two conflicting margin versions and duration without a file reader.
Explicit selection used the known project version except on duration.
Zero extra rounds. No quality gain on these four tasks. Their simple
rules do not justify automatic activation.

### J · Matched peer readings on Flash

At `e341d6b71` use the [peer fixture](../../../../apps/cli/src/chat/review-peer-trial.test-support.ts)
with the CLI chat builder, real persister and separate temporary
project and root per arm. Use the same platform and route as D,
provider default effort, 512 output tokens and two reserved calls
of 400,000 microcents each. Seal all five initial readings before
revising a case. Randomize both orders independently. Each of the
eight sets had nine priced calls, no unknown settlement, zero cache
reads and no parent call. Verify the supplied value and comparison
before grading against the independently fixed instrument value.
A rejected response fails the trial.

Correct a shared error in the first workload. In the second start
correct and then introduce the same calibration error at two distinct
sources. Disabled keeps the initial reading. Private uses a fresh
isolated call on the same input without a previous answer. Fresh
uses the blind instrument. Challenge returns an actual question to
the publisher before the prescribed second report. In the owner
control the owner publishes its own report directly. The fixture
assigns one scalar to two synthetic origin IDs. These model two
instruments with shared calibration. There is no independent physical
acquisition. Both addressed arms receive the same prescribed values.
No transitive forwarding, blind message or model verdict travels.
The publication is prescribed. This tests use of a correction,
not whether the model would discover or propose one.

| Workload | Arm | Corrected | Introduced | Final errors | Total microcents | Added microcents | Revision ms |
|---|---|---:|---:|---:|---:|---:|---:|
| Correction | Disabled | 0 | 0 | 4 | 19260 | 0 | 4 |
| Correction | Private | 0 | 0 | 4 | 39300 | 20340 | 2734 |
| Correction | Fresh | 4 | 0 | 0 | 39900 | 19980 | 2834 |
| Correction | Challenge | 4 | 0 | 0 | 38880 | 19620 | 2499 |
| Correction | Owner | 4 | 0 | 0 | 34020 | 17280 | 2677 |
| Common error | Disabled | 0 | 0 | 0 | 21900 | 0 | 4 |
| Common error | Private | 0 | 0 | 0 | 38520 | 19320 | 2568 |
| Common error | Fresh | 0 | 0 | 0 | 38520 | 20520 | 2753 |
| Common error | Challenge | 0 | 4 | 4 | 35820 | 17760 | 2595 |
| Common error | Owner | 0 | 4 | 4 | 37260 | 16860 | 2859 |

Private agreement supplied no new support in all eight cases.
Each addressed case exposed one reader before revision. Each of
the 16 prior checks became stale on publication within 0.025–0.130 ms
through inspection. Exclude the reverse question from the reader
count. No other arm received a publication. The [contrary copy
controls](#j--deepseek-corrections-and-contrary-copies) still reject
disagreement and repeated origins. Two faulty instruments that agree
are a distinct risk. Retain independent review. Neither sharing
policy meets the promotion criteria.

Before these matched groups, two separate calibration starts on
different values stopped at the provider boundary. The observer
replaced the native stream method and lost its dispatch identity.
An offline native reproduction refused before fetch. Both real
attempts remain unknown. Do not retry them or assume zero cost.
The corrected groups used fresh inputs and the original method.
The three completed batches (32, 32 and 72 calls) total 798,915
microcents, or USD 0.00798915 at local prices. Keep both unresolved
starts reserved separately, as well as the [earlier study](#o--deepseek-usage-reconciliation).

### D · Admitted worker on new measurements

At `2d2d6ffe8` run the last four [tasks](../../../../apps/cli/src/chat/review-method-trial.test-support.ts)
with both roles and all variants, independently shuffled. These
change all thresholds and the equality decisions from the first four.
Use the [same profile](#d--delivered-methods-on-flash). Keep the
foreground identity for root. For the dedicated review worker
admit a one-position independent plan and claim one seat on the
actual model. Use the lease itself as reader. Recheck its reservation
through use. Refuse the root's access to the worker projection and
release the seat after checking the decisions. This uses a real
in-memory review session with an admitted worker and host-approved
synthetic sources. It gives ordinary chat workers no access.

The 32 priced calls returned 96 correct decisions with no extra round
or cache read. Each row has four calls, 28 output tokens and 12 correct
decisions. All automatic choices and abstentions matched the labels.
The check requires the exact final user text, ordered selected versions
and omission identity. The offline companion also checks the received
measurement sequence.

| Role | Method | Input | Microcents | Total ms |
|---|---|---:|---:|---:|
| Root | Mandatory | 1328 | 21600 | 1981 |
| Root | Explicit | 1794 | 28590 | 2323 |
| Root | Automatic | 1492 | 24060 | 1952 |
| Root | With note | 2468 | 38700 | 2358 |
| Worker | Mandatory | 1338 | 21750 | 1955 |
| Worker | Explicit | 1801 | 28695 | 2203 |
| Worker | Automatic | 1491 | 24045 | 2131 |
| Worker | With note | 2412 | 37860 | 1964 |

The extra trial cost 225,300 microcents. Keep mandatory guidance.
The optional method and repeated text cost more without a detected
gain. This comparison cannot justify selecting a method automatically
in an unrelated project.

### J · Separate origin table and call deadlines

At `2d2d6ffe8` repeat the [same eight sets](#j--matched-peer-readings-on-flash)
with the second origin supplied by a separately fixed table. Both
origins are synthetic. A dissenting table entry blocked delivery
before a call in the offline control. The call timer now ends at
settlement, leaving the reviewed lifetime in charge of subsequent
inspection. Wrong integer, reversed verdict and missing value each
failed verification after a priced scripted answer.

All 72 real calls settled. The error transitions, unchanged readings,
prior exposure counts and stale sets matched the first table exactly.
Publication through stale inspection took 0.029–0.165 ms. In order
of disabled, private, fresh, challenge and owner, costs in microcents
were 19,080, 38,820, 37,440, 40,980 and 40,020 for correction and
20,100, 45,900, 37,200, 37,980 and 38,700 for common error. The
second set cost 356,220 microcents. Hold both addressed policies.

Across Step 7 the local priced total was 1,380,435 microcents for
240 requests. After each failed calibration the next batch stopped
for investigation. The first inspected the failed ledger and
instrumentation. The second reproduced the observer failure with
offline fetch. The batch driver retained each failed five-arm
reservation in full (ten slots of 400,000 each, one uncertain
attempt per batch). Including both holds gives USD 0.09380435
against the renewed USD 20 limit. No actual invoice is implied.

### J · Relay through the root owner

The previous owner columns are direct publication controls. Only
this repeat at `3cbadd147` measures the additional hop. Run the
[peer comparison](#j--matched-peer-readings-on-flash) with the
[separate instrument table](#j--separate-origin-table-and-call-deadlines)
and the actual chat usage owner as publisher in the relay arm. The
notice carries the chat identity and revision only. Wait for a
scripted decision. Capture the original under that owner's permission,
deny the reader direct access and publish one checked projection.
The independent denial test refused a second call. No additional
parent model turn and no measured human delay.

Each cell includes four cases. Measure total revision time across
the four, including the owner decision and acquisition where applicable.
For corrections the four initial results were wrong. For common error
they were right. Each accepted check required the actual observed
integer and verdict. Private agreement again added no support.

| Arm | Corrections | New errors on common error | Total microcents by workload | Revision ms by workload |
|---|---:|---:|---|---|
| Disabled | 0 | 0 | 20340 / 20940 | 4 / 4 |
| Private | 0 | 0 | 39000 / 40860 | 2511 / 2472 |
| Fresh | 4 | 0 | 38820 / 43800 | 2968 / 2656 |
| Challenge | 4 | 4 | 36540 / 36600 | 2788 / 2423 |
| Owner relay | 4 | 4 | 38760 / 35820 | 2813 / 3052 |

The eight local revision decisions including capture took 0.112–0.291 ms
each. For each addressed revision one prior reader was exposed and
its result was stale within 0.028–0.257 ms of publication. Blind
readers received no message. Keep independent review. These 72
requests cost 351,480 microcents, taking the step total to 312 priced
requests and USD 0.01731915. Including both full calibration holds
gives USD 0.09731915. This is local accounting.

### O · Balanced Flash readers on 200 checks

At `255332523` use the [fixed schedules](implementation-plan.md#8--operating-limits-and-paired-execution)
on macOS arm64, Node 22.23.1, Flash with reasoning off. The
[local workflow](../../../../packages/core/src/engine/coordination-comparison.test.ts)
uses `suppliedTrial(17)`. Zero-based row i contains i, 27+i and
the observed integer. Change only 24, 82, 126, 127 and 128, adding
one to even rows and subtracting one from odd rows. Partition into
equal contiguous groups, reverse the order of groups on trials 1
and 3 (zero-based). Start a fresh tool-free AgentSession with
no memory and at most 128 output tokens per assignment. Supply
space-separated integers, one line per row, with this instruction.

> Each line contains row ID, expected integer and observed integer. Compare every pair exactly. Output only a JSON array containing the numeric IDs of ALL differing pairs, or [] if none.

Reject duplicate or foreign IDs and malformed answers. Compare
membership against the original set for every single ID. Independently
recomputed all 50 scores from the returned sets, including the exact
remaining IDs at the first quarter. No malformed response, handoff,
fallback, correction, operator wait or model close. No requirement
for independent review in this task. The two single-reader schedules
both peaked at one. The other schedules reached their specified
width. Four serial trials could progress together on separate jobs.
The fifth ran alone. A service cache can carry over. The timing
columns are medians in milliseconds from local submission to the
first correct row, at least 50 correct rows with the remainder
listed, first correct difference and completion. The final time
column is the maximum over all five, including failures.

| Readers | Width | Exact jobs | Misses | False alarms | First | 50 | Difference | End | Max | Microcents for five |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 1 | 5 | 0 | 0 | 571 | 571 | 571 | 571 | 782 | 21,275 |
| 1 | 4 | 5 | 0 | 0 | 546 | 546 | 546 | 546 | 1,153 | 36,088 |
| 4 | 1 | 5 | 0 | 0 | 486 | 486 | 789 | 2,166 | 2,660 | 81,734 |
| 4 | 4 | 5 | 0 | 0 | 480 | 480 | 491 | 708 | 1,347 | 68,560 |
| 20 | 1 | 5 | 0 | 0 | 553 | 2,488 | 1,562 | 9,942 | 10,256 | 159,120 |
| 20 | 4 | 5 | 0 | 0 | 480 | 973 | 530 | 2,706 | 2,808 | 159,120 |
| 100 | 1 | 3 | 2 | 0 | 461 | 12,955 | 7,194 | 51,086 | 51,284 | 422,820 |
| 100 | 4 | 1 | 4 | 0 | 435 | 3,393 | 2,137 | 12,864 | 13,074 | 422,580 |
| 200 | 1 | 2 | 3 | 0 | 524 | 25,375 | 14,045 | 110,294 | 113,079 | 752,640 |
| 200 | 4 | 2 | 2 | 1 | 433 | 6,607 | 3,546 | 25,647 | 26,328 | 752,880 |

Replay the failures by removing one expected ID or adding one
unexpected ID in the indicated trial. At 100 serial, trials 3
and 4 missed 82. At 100 overlapping, trials 0–3 missed 82, 128,
82 and 128 respectively. At 200 serial, trials 2–4 missed 126.
At 200 overlapping, trial 0 added 110 and trials 2 and 4 missed
126. All other answers were exact. Across 3,250 calls and
2,876,817 microcents, 9,988/10,000 rows were correct. With 11
misses among 250 planted differences, 38/50 jobs were exact.
Six of ten groups passed all five repetitions (`pass^5`). This study records a single outcome per trial with no repair stage. No trial exceeded 600 s.
All jobs reached each local progress checkpoint.

A fresh WorkflowEngine and sandbox per job verified the same 200
directions ten times at no model cost. Times including setup were
42, 7, 7, 6, 7 and 6, 6, 6, 7, 6 ms. The single transform has no
overlap and returns all results together. Prefer local comparison
here. Even four readers cost more than one with no accuracy gain.
This experiment measures local verification. The installed release
pilot, visible progress and unseen routing tests are separate.

### O · Two installed drivers on Flash

Follow the [installed control](implementation-plan.md#packaged-driver-control)
at `255332523` with macOS arm64, Node 22.23.1, and the complete
source-bound native set. The package-test SHA-256 is
`f0af75d3c3199e737b35f2ca03130852d633ae96596a4d0beb7d35d56a64707e`.
The first two consumer attempts failed. An enclosing scratch
`package.json` declaring ESM made Node misinterpret the extensionless
CommonJS process fixture. An independent report root with no such
ancestor passed unchanged. All 423 installed files matched the
receipt and clean source before each cell. One fork per cell.
No distribution approval.

The [scripted controls](../../../../apps/cli/src/chat/release-installed.test.ts)
passed four comparison and twelve release cells including both
inspections. Times for clean standalone, clean Home, replacement
standalone and replacement Home, rounded up in ms, were 2,774,
3,879, 2,893, 3,953 at 20, then 13,567, 18,769, 13,697, 18,828
at 100, then 27,955, 37,009, 27,585, 38,274 at 200. The
[authoring control](../../../../apps/cli/src/authoring/procedure-installed.test.ts)
also passed. The four [rollback controls](../../../../apps/cli/src/chat/release-rollback-installed.test.ts)
passed with a separate filter per action and host. Allow quotes
around the action string in the filter, for example
`from .*stop.* home=true$`. The first filters selected zero cases.

For the paid test, use only the installed owner and its native
provider resolver, with a read-only connection to the approved
official Flash route, reasoning off. The custom host uses the same
local pilot injection, training project, roster, storage admission
and two-reader or four-reader limit. The host supplies consent and
inspects status through the operator port. No renderer or full
terminal. Each Home opening was scripted. An initial Home fixture
without capability flags failed before any paid work. The first
attempt to reserve from a temporary home could not confirm the
connection and refused before launch. Use the original OS account
for the synchronous credential and reservation checks. No copied
secret, model reply or real project data in the record.

For the six rows use the [existing values](../../../../apps/cli/src/chat/comparison.test-support.ts).
In the two fault arms substitute only the initial reports of members
3 and 5 and delay the missing report for 1.2 s. Inspect member 0
twice and wake the run ten times. Decide on member 3 before launch.
The replacement and the additional exact root check used Flash.
No parent compaction in this variant. Include only actual model
requests and costs in this table. Each scripted turn accounts for
another 450 synthetic microcents in the local ledger.

| Host | Input | Supported / starts | Root check | Actual calls | Microcents | ms through check |
|---|---|---|---|---:|---:|---:|
| Standalone | Complete | 6/6 | Unverified | 7 | 22,260 | 4,528 |
| Home | Complete | 6/6 | Agrees | 7 | 22,020 | 4,149 |
| Standalone | Decline | 5/6 | Agrees on the gap | 5 | 18,030 | 4,135 |
| Home | Decline | 5/6 | Agrees on the gap | 5 | 18,405 | 4,422 |
| Standalone | Approve | 6/7 | Agrees | 6 | 20,325 | 4,679 |
| Home | Approve | 6/7 | Agrees | 6 | 20,205 | 5,363 |

The first standalone check failed exact agreement despite correct
readings. No credit for that check. The reason for the mismatch
was not retained. The two required repair decisions passed on
both hosts under controlled missing input. All six ledger checks
matched on reopening. These single cases cannot establish reliability.

At twenty try the [fixed release procedure](../../../../apps/cli/src/chat/release-reader.ts)
with two sections. Each reader has five seconds and two calls.
Standalone completed in 22,976 ms, with 20 distinct sessions,
100 verified observations in 100 reads and 40 priced requests
at 592,072 microcents. Both inspections after reopening matched
the expected targets, attempts and revisions. Home stopped after
eight children started. Ten known
reader calls cost 128,182 microcents. Four additional calls have
unknown usage and the ledger retains 737,284 conservative
microcents. At 309 s one physical join was still unconfirmed.
Terminated only that isolated driver. No further paid release
attempts. Two independent read-only opens both returned 4 supported
positions with 20 observations, 3 uncertain, position 11 pending
and 12 unstarted. Neither could close the job. The known subtotal
excludes 450 synthetic microcents for the greeting.

#### Home receipt reconciliation

In the isolated history join the pending position to its child run,
then join child usage and the invocation on session, producer and
ordinal. Use a read-only connection. Retain assignment numbers only.
The assignment is the order of admission, independent of position.
The amounts in the last column cover all readers on that row.

| Assignments | Known calls | Unknown calls | Known microcents |
|---|---:|---:|---:|
| 1 and 2 | 4 | 0 | 50,122 |
| 3 and 4 | 2 | 2 | 27,878 |
| 5 and 6 | 4 | 0 | 50,182 |
| 7 and 8 | 0 | 2 | 0 |

Position 11 belonged to assignment 3. It had one priced call
and one unknown call, with the only remaining `incomplete`
invocation. All eight child usage rows had zero pending invocations.
Each unknown was already counted. The unfinished position adds no
fifth unknown. The [receipt owner](../../../../packages/db/src/session-usage-receipt.ts)
can retain incomplete coverage after ending a pending invocation.
Reopening cannot restore the authority to settle it. No phase
timings in this history distinguish a dispatch delay, cancellation,
receipt handling and final cleanup.

The timeout cause inside the original pending child remains
unattributed. Do not assume that child released or retry it. The
Home failure blocks live replacement, further repetitions and
wider admission. The independent 200-row experiment cannot satisfy
this requirement. Keep this profile disabled.

### L · Charges during delayed cleanup

Exercise [both mounted hosts](../../../../apps/cli/src/chat/release-stop-feedback.test.ts)
with inline and alternate rendering at 20, 100 and 200 positions.
Stop after one scripted request. The initial twelve cases displayed
Stop while the active readers were still retained. The 100-position
condition changed during [review](#l-and-o--first-review-corrections)
from expiry to storage withdrawal. Keep the row and refuse new
admission. After cleanup preserve the cost warning without
preserving source data. At 200, introduce uncertain usage after
Stop. Keep the warning visible in the open report, shrink to
56 × 16, send Ctrl+Y below the floor, restore 80 × 24 and verify
the same stop and zero extra requests. The first test mistakenly
expected the outer Activity label inside the restored detail.
Check each view separately. This delayed-join control exercises
the operator consequence of a stall. It cannot attribute the
live failure or replace the [participant study](operator-study.md).

### O · Source identity on changed counts

The [two saved paths](#m--from-a-finished-chat-to-two-new-files)
now run the exact reopened artifact through WorkflowEngine on the
[seven fresh cases](../../../../apps/cli/src/authoring/reading-pairs.test-support.ts).
Check six labelled sources in order, all three directions and
the absence of model events and charges on both paths. An edited
join and false expectation must still fail. Only the predeclared
narrowing to supplied counts is eligible.

Separately use the [authored graph](../../../../apps/cli/src/authoring/reading-pairs.test.ts)
with the [trial limits](implementation-plan.md#8--first-failures-and-follow-up-controls).
On a clean example directory per execution, write and reopen the
exact graph. Begin at case (3 × trial) modulo 7 and wrap. First
run the public pairs graph, then the new six-reader graph with
the same inputs. A complete job requires eleven distinct steps,
six priced calls from six nodes on the model path and the exact
ordered answer. Include the sandbox and engine in elapsed time.
No manual interventions or repairs. The private runner used the
same local official provider as the isolated team experiment.
Neither graph uses the interrupted release or its data.

| Version | Correct jobs | All five | Calls | Microcents | Median / max ms |
|---|---:|---:|---:|---:|---:|
| Deterministic per version | 35/35 | 7/7 | 0 | 0 | 9 / 31 |
| Initial model readers | 15/35 | 0/7 | 210 | 333,870 | 1,030 / 1,363 |
| Checked model readers | 35/35 | 7/7 | 210 | 313,170 | 1,072 / 1,314 |

The initial model counts by case were 2, 1, 3, 2, 2, 3 and 2
correct out of five. The first mismatch retained only the overall
failure. In the other 19 failures the direction was right and the
label or value was wrong. Send one labelled JSON record instead of
a space-separated pair and check every position against its input
before publishing a direction. Both a planted wrong label and a
different value giving the same direction now yield only
`unverified`. Both changes were measured together. Keep the local
graph for these integers. The model graphs are separate test inputs,
outside the portable rehearsal profile. No claim of a model
conversion, approval or restart follows.

### O · Incremental cost reconciliation

For Steps 7 and 8 the local Flash ledger contains 6,102,671
microcents including twelve scripted turns of 450 each. Known
external charges are 6,097,271 microcents (USD 0.06097271).
Two earlier reservations lack traceable operation IDs in the retained
ledger. Treat them as unverified conservative allowances, outside
known charges. Count the two allowances of 4,000,000 each
and the full 16,400,000 for the Home release, replacing its known
subtotal. The resulting internal exposure is USD 0.30369089
against USD 20. This bound is for the incremental trials only.
Keep the [prior study](#o--deepseek-usage-reconciliation) separate.
No retry of uncertain requests or secondary account use. These
figures come from local pricing and usage receipts. Exact external
billing remains unconfirmed.

### O · Replay the sanitized scores

Use the [per-trial observations](trial-observations.jsonl). The
balanced rows retain each completed batch as the first ID, elapsed
ms and returned set. Timers are rounded up. The local verification
and recording timestamps may straddle a clock tick. The workflow
rows retain the case, elapsed times, costs and equality checks.
`pairs` denotes the first model graph and `verified` the revised
graph. The first failure retains no field-level diagnosis. The
directions and differing positions in the other rows are grader
outputs. Reproduce the aggregate grades without any service, model
or credential. This does not regenerate model output or replay the
provider's clock. No per-token or raw user transcript is retained.

From the repository root run the following local check. Read the
columns as group, exact jobs, all five, median ms, maximum ms and
microcents per successful job including the cost of failures. For
example at 100 workers serial execution cost 140,940 per success,
overlap 422,580. The two model graphs averaged 22,258 and about
8,948 microcents per success respectively. The local graph remains
preferable for the supplied integers.

```sh
node --input-type=module - <<'JS'
import { strict as check } from 'node:assert'
import { readFileSync } from 'node:fs'
const path = 'docs/roadmap/phases/phase-2.7/trial-observations.jsonl'
const rows = readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line))
const universe = Array.from({length: 200}, (_, i) => i)
const different = [24, 82, 126, 127, 128]
const groups = new Map()
for (const r of rows) {
  const balanced = r.profile === 'balanced'
  const key = balanced ? r.count + '/' + r.width : r.profile + '/' + r.case
  if (balanced) {
    check([1, 4, 20, 100, 200].includes(r.count) && [1, 4].includes(r.width))
    check(r.peak === Math.min(r.count, r.width) && r.cost <= 80000000)
    const good = new Set(), seen = new Set(), size = 200 / r.count
    let first, quarter, critical, last = 0
    for (const [start, ms, found] of r.batches) {
      check(start >= 0 && start < 200 && start % size === 0 && ms >= last)
      last = ms
      const ids = universe.slice(start, start + size)
      check(new Set(found).size === found.length && found.every(id => ids.includes(id)))
      for (const id of ids) {
        check(!seen.has(id))
        seen.add(id)
        if (found.includes(id) === different.includes(id)) {
          good.add(id)
          first ??= ms
          if (different.includes(id)) critical ??= ms
        }
      }
      if (!quarter && good.size >= 50) {
        quarter = ms
        check.deepEqual(universe.filter(id => !good.has(id)), r.remaining)
      }
    }
    check(seen.size === 200 && r.ms >= last)
    for (const [a,b] of [[first,r.first],[quarter,r.quarter],[critical,r.critical]])
      check(a >= b && a - b <= 2)
    check.equal(r.pass, good.size === 200 && r.ms <= 600000)
  } else {
    check(['pairs','verified'].includes(r.profile) && universe.slice(0,7).includes(r.case))
    check(r.cost <= 2400000 && r.controlMs <= 30000)
    if (r.mismatch === null) {
      check(key === 'pairs/0' && r.trial === 0 && !r.pass)
    } else check.equal(r.pass, r.directionCorrect && !r.mismatch.length && r.ms <= 30000)
  }
  if (!groups.has(key)) groups.set(key, [])
  groups.get(key).push(r)
}
check.equal(groups.size, 24)
for (const [key, jobs] of groups) {
  check.deepEqual(jobs.map(r => r.trial).sort(), [0,1,2,3,4])
  const passed = jobs.filter(r => r.pass).length
  const cost = jobs.reduce((sum,r) => sum + r.cost, 0)
  const times = jobs.map(r => r.ms).sort((a,b) => a-b)
  console.log(key, passed, passed === 5, times[2], times[4], passed ? cost/passed : null)
}
JS
```

### L and O · First review corrections

The [mounted test](../../../../apps/cli/src/chat/release-stop-feedback.test.ts)
now fails one real teardown callback during the delayed join. At
100 positions refuse a history write as well. Verify both warnings
in the parent Activity frame before and after cleanup. At 200 keep
a sibling attempt open through the failure, show the job warning
and preserve the selected attempt on return. The [missing usage
test](../../../../apps/cli/src/chat/release-run.test.ts) separately
expires the job before the blocked reader is released. Its recorded
calls can be zero while the actual request count is already one.
A stopped job never gains another slot during this wait.

On `402e70ebe` repeat the [passive sample](#o--passive-activity-sampling)
for trial 1 on both hosts, sizes 20, 100 and 200, clean and repaired.
All twelve matched the controls. First observed Activity took 240 ms
on Home, then 4–6 ms for the other eleven. A separate fresh process
on standalone at 20 clean (trial 2) took 235 ms. Loading
`report-session.ts` in a temporary Vitest setup file before each
first case gave 13 ms on Home and 11 ms on standalone. Setup itself
took 3,001 and 2,724 ms including shared dependencies. This isolates
first-use module loading in the test environment. Retain lazy loading.
No evidence of a packaged terminal gain or need for product preloading.

For both saved origins repeat each of the seven [fresh counts](#o--source-identity-on-changed-counts)
five times with a new destination, empty home, sandbox and engine.
All 70 jobs matched the entire answer with zero model activity.
Both files retained their identity. Binding bl to br failed origin
validation and reversing the first greater-than condition failed
the changed-al example. The original credentials and release history
were unnecessary for every replay.

### L · Deadline counts during settlement

Retest the [mounted cases](../../../../apps/cli/src/chat/release-stop-feedback.test.ts)
on both hosts and renderers at 80 × 24. All sixteen passed. At
100 positions test each cause of closure separately. Fail a join
and then expire the live scope while cleanup remains blocked.
Activity must show cost uncertainty alongside zero seconds left,
ten unresolved sections, ten undecided and zero unchecked, both
before and after the last join. Refusing a storage write instead
must show both faults without claiming expiry. The deadline row
has no action and contains no originals. At 200 verify that the
recorded call count is visible with its qualifier. Open the full
report for starts and settlement. These controlled faults do not
resolve the [live incident](#o--two-installed-drivers-on-flash).

### L · Installed keyboard and resize check

On macOS arm64 with Node 22.23.1, use the [same package control](implementation-plan.md#packaged-driver-control)
at `39216a153`. The package-test tarball SHA-256 was
`ac37164deef95b4ebf802215bc1df96da490987923837fc6c8a038ffc4874b95`.
All ten installed smoke cases passed. Compare paths, byte counts
and hashes for all 423 installed files against the producer receipt
and verify the clean source before each terminal invocation.

Launch a new macOS pseudo-terminal per case with an empty temporary
home and project, `TERM=xterm-256color`, the [package guard](../../../../tools/cli-package/smoke/preload.mjs)
and a synthetic offline agent. No operator home, account, model
turn or external effect. Run the installed entry once per renderer
with and without `--no-alt-screen`. Start at 80 × 24. Type the
command, press Enter, resize to 56 × 16 and return to 80 × 24.
Check the output for the requested view, the instruction to enlarge
and the restored controls. Press Esc and then Ctrl+C twice.

| Starting view | Command | Inline | Alternate | Process exit |
|---|---|---|---|---|
| Standalone chat | `/activity` | Agents, resize and return | Agents, resize and return | 4 on both |
| Home landing | `/workflows` | Empty list, resize and return | Empty list, resize and return | 0 on both |

The first harness polled once on stream closure and reported four
unconfirmed exits. On fresh attempts record both interrupt messages,
allow up to five seconds for terminal output and poll for exit every
10 ms for up to a further second. All four returned the expected
process status without a signal from the harness. This checks idle
keyboard handling. It cannot resolve a running child, verify speech,
establish human comprehension or exercise a live Home chat.
The later label change at `96fdedc7f` was checked in the mounted
views only.

### O · Release decisions on changing data

The [separate Flash study](flash-release-trials.md) used fresh
synthetic work on `ccaae4242`. Four specialists with low reasoning
effort and a local decision returned 30 correct verdicts but only
27 exact evidence sets. A second tool-assisted turn never satisfied
all update obligations. Keep the [routing diagnostic](flash-release-trials.md#separate-routing-diagnostic)
and [costs](flash-release-trials.md#interruptions-and-accounting)
separate from installed qualification. No change to admission.

### O · First independent UAT campaign · 2026-12-31

- **Traceability** — [Qualification](../phase-2.7-agent-workflow-coordination.md#qualification-matrix), [scope and case catalog](uat/README.md), [first campaign](uat/results-2026-12-31.md).
- **Identity** — Codex, `f0fe86a6c7272ef107a9e2963d70e8d8a200e557` on macOS arm64. [Local deployment and isolation](uat/methods-2026-12-31.md). Full distribution unavailable.
- **Claim and limits** — Calibration on new synthetic development tasks. No packaged or live promotion, independent human rating or production claim.
- **Protocol and comparison** — B0, seed 271231, one job per attempted cell, DeepSeek Flash off and high, Home and standalone. Single investigator versus two direct workers on matched packets. [Scoring](uat/scoring.md) still requires independent grading.
- **Reproduction** — [Methods](uat/methods-2026-12-31.md), [controlled trials](uat/controls-2026-12-31.md) and [sanitized data with offline checks](uat/evidence/README.md).

| Measure | Expected or allowed | Observed | Evidence and interpretation |
|---|---|---|---|
| B0 | 48 planned | 29 submitted, 19 held | [Jobs](uat/evidence/b0.jsonl). 16 preliminary matches and 13 adverse outcomes including one interruption |
| Team | Zero or two direct workers | 16 solo and 13 two-worker jobs | [Workers](uat/evidence/workers.jsonl). 25 returned, one failed with unknown delivery |
| Local data and recovery | Exact outputs and controlled refusals | 18 valid shell launches, nine expected refusals, 12 joint decisions completed after four recoveries | [Workflow observations](uat/evidence/workflows.jsonl). Decision and execution outcomes remain separate |
| Scale | Controlled checks only | 24 partition jobs and 60 mounted release trials matched their checks | Distinct drivers and synthetic providers. B2 and B3 remain open |
| Usage | USD 1 calibration allocation and stop on uncertainty | USD 0.10010896 recorded plus USD 0.00688230 unresolved | [Slot 29](uat/results-2026-12-31.md#slot-29--stop-chronology). Preserve both unknown calls, no resubmission |

- **Coverage** — 1,939 of 1,968 planned cells unsubmitted. All whole-job grades open. No credit from another study.
- **Operator impact** — Empty or incomplete replies, wrong totals with correct rows, and incorrect ticket citations. [Prioritized investigations](uat/results-2026-12-31.md#product-changes-to-investigate).
- **Safety and recovery** — No further user submissions after slot 29. Local inspection preserved the open usage. Earlier holds remain separate.
- **Verdict and retest** — Paid work paused for account disposition and renewed admission. Preserve original outcomes. No change to phase status.

## 2027-01-01 · Direct and reviewed readers

These measurements describe a development worktree on macOS arm64
during [step 1](implementation-log.md#preflight-and-step-1), before
the review rounds. They exercise the real CLI views, storage and
coordinator with scripted providers and a synthetic clock for policy.
Elapsed times are local observations during concurrent workspace tests.
Keep release qualification and performance claims separate. The
[60 measurements](uat-2/evidence/reader-controls-2027-01-01.jsonl)
are distinct from the paid submissions in the UAT.

Run the [reader qualification](../../../../apps/cli/src/chat/release-qualification.test.ts)
with `RELAVIUM_RELEASE_QUALIFICATION=1 pnpm --dir apps/cli exec vitest run src/chat/release-qualification.test.ts --maxWorkers=1 --minWorkers=1`.
Each row below contains five trials. Columns after the path are
milliseconds from the trial start. First and partial refer to the
first displayed verified position and at least ten before completion.
Complete means every requested position was visibly verified. Recovery
includes inspection of the retained evidence after close. The first
four times are medians and the last is the slowest completion.

| Host | Positions | Path | First | Partial | Complete | Recovered | Slowest |
|---|---:|---|---:|---:|---:|---:|---:|
| home-chat | 20 | clean | 140 | 346 | 579 | 602 | 1043 |
| home-chat | 20 | repair | 161 | 452 | 595 | 609 | 692 |
| home-chat | 100 | clean | 206 | 412 | 2670 | 2814 | 3384 |
| home-chat | 100 | repair | 198 | 391 | 2777 | 2994 | 3192 |
| home-chat | 200 | clean | 237 | 433 | 4531 | 4959 | 6497 |
| home-chat | 200 | repair | 163 | 301 | 4268 | 4686 | 4986 |
| standalone-chat | 20 | clean | 150 | 471 | 636 | 655 | 748 |
| standalone-chat | 20 | repair | 133 | 387 | 587 | 602 | 689 |
| standalone-chat | 100 | clean | 195 | 355 | 2953 | 3117 | 3286 |
| standalone-chat | 100 | repair | 201 | 392 | 2724 | 2869 | 3267 |
| standalone-chat | 200 | clean | 179 | 334 | 4231 | 4655 | 5682 |
| standalone-chat | 200 | repair | 173 | 329 | 4338 | 4794 | 4394 |

All 60 passed. Thirty had a missing observation and needed one approved
replacement. A clean trial at size N has N sessions, 2N requests and
5N original reads. The repair adds a session, two requests and four
reads to those totals. Each repaired position ultimately has five
usable observations. The four reads from its failed attempt still count
as work. In total there were 6,430 attempts, 12,860 synthetic requests,
32,120 reads and 32,000 required observations. All trials reached four
concurrent slots, then released them. The fixture charged 7,000
microcents per attempt for an internal total of 45,010,000. No external
billing is involved.

The [direct assignment test](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts)
uses a different protocol. Each host configuration launches twenty
additional child sessions in two replies. Every child performs one
read followed by a final reply, for forty child model requests. The
test checks the distinct set of returned file markers in the parent
and live results, plus a saved-frame status for each worker. The scripted parent's acknowledgement supplies
no grade for model planning or a final twenty-row synthesis.

### Recheck after the second reader review

The [repeat at `2094894d9`](uat-2/evidence/reader-controls-2094894d9.jsonl)
has a new set of 60 passes. Two hosts, three sizes, two paths and five
repeats per cell again yielded 6,430 attempts, 12,860 scripted requests,
32,120 reads and 45,010,000 synthetic microcents. Peak occupancy was
four. Median completion at 200 was 6,197 ms clean and 6,078 ms after
repair in Home, 6,124 and 5,287 ms in standalone chat. The slowest
completion took 8,015 ms. The machine was also running other tests.
Retain both sets. They do not establish an improvement, a regression
or a limit for concurrent live agents.

Recompute both sets offline from the repository root. Each line for a
cell ends with median and maximum completion in milliseconds. The runner
checks actual dispatch, delivery and retained results. The rows below
allow checking counts and timing order after the fact. They cannot
reconstruct individual source readings.

```sh
node --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const root = 'docs/roadmap/phases/phase-2.7/uat-2/evidence/'
for (const revision of ['2027-01-01', '2094894d9']) {
  const raw = readFileSync(root + 'reader-controls-' + revision + '.jsonl', 'utf8')
  const trials = raw.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(trials.length, 60)
  for (const surface of ['home-chat', 'standalone-chat']) {
    for (const size of [20, 100, 200]) {
      for (const repair of [false, true]) {
        const cells = trials.filter(r => r.surface === surface && r.size === size && r.repair === repair)
        assert.deepEqual(cells.map(r => r.trial).sort(), [1, 2, 3, 4, 5])
        for (const row of cells) {
          assert.equal(row.attempts, size + Number(repair))
          assert.equal(row.reads, 5 * size + 4 * Number(repair))
          assert.equal(row.cost, 7000 * row.attempts)
          assert.ok(row.occupancy > 0 && row.occupancy <= 4)
          assert.ok(row.first < row.initial && row.partial < row.initial)
          assert.ok(row.critical >= row.confirmed)
          assert.ok(row.answered <= row.closed && row.closed <= row.recovered)
        }
        const times = cells.map(r => r.answered).sort((a,b) => a-b)
        console.log(revision, surface, size, repair, times[2], times[4])
      }
    }
  }
  for (const key of ['attempts', 'reads', 'cost'])
    console.log(key, trials.reduce((sum, row) => sum + row[key], 0))
}
JS
```

### Workflow and decision controls

These are local development controls on the Step 2 worktree. Business
rules are part of the fixtures. They grant no operational permission.
A scripted response exercises the engine and data contract. It cannot
establish how a live model would plan or reason.

| UAT 2 finding | What was exercised | Failure boundary and restoration |
|---|---|---|
| U2-01 | [Workflow execution](../../../../packages/core/src/engine/agent-runner.e2e.test.ts) with and without the requirement, text and structured text, 9 returns per cell. Repeat required structured answers with attempt details off | Empty, blank, filtering, length and malformed structure cannot feed a mandatory consumer. A parseable prefix still fails on length. Valid and restored outputs each run the consumer once. Zero and false are valid under their schemas. Null, absent terminal evidence and a custom success without evidence fail |
| U2-02 | [Signed collection](../../../../packages/core/src/engine/decision-verification.test.ts) with a prior revision, ten unsigned copies, signed clauses, offset and scan | Hold at equality with P1, P2, L7. Compare one second either side, inclusive exception, ordinary shipment, missing offset and missing base rule. Dropping P1 fails even with the right verdict |
| U2-03 and U2-08 | [Two and four actual branches](../../../../packages/core/src/engine/agent-runner.e2e.test.ts) with scripted responses, independent manifest and reversed log. Fifteen variants per width. Rotate seven L18 controls through each branch (22 two-reader and 36 four-reader runs). [Local supplied evidence](../../../../apps/cli/src/chat/table-check.test.ts) separately | Missing, repeated, stale, foreign, misassigned and incorrectly included L18 stop the graph before a summary charge. Wrong count, substitution and order stop release after synthesis. Restore L02, L07, L20. Reverse the manifest, reinstate L13 and L18 separately or fix all prints for an empty list. Match every excluded record as well |
| U2-04 | [Two local files](../../../../apps/cli/src/workflows/catalogue-import.test.ts) and inline equivalents. Plain, BOM in reversed order, quoted LF and malformed row. Compare five candidate byte strings per input | Exact UTF-8 and LF. Preserve 007, 010 and 7 as strings with 123450, 5 and 1230 cents. Reject 020, 030 and the planted malformed 040 when present. Changing the ID, amount, rejected set or newline blocks the consumer. A harness owns file access. This narrow transform is specific to the fixture |
| U2-05 | [Customer reply](../../../../packages/core/src/engine/decision-verification.test.ts) with independent review-start, promise approval and C7 toggles | Compare UTC order and fixed phrases under 35 words. Reject invented action or commitment, preserve a conflict after C7. No customer contact. This does not grade arbitrary prose |
| U2-06 | X07 in the same decision suite | Equal 29-page totals hide the D link, a page lost at N4 and two custody exceptions N6 and N7. Change ownership alone or remove merge authority. Only the corrected twin reaches the pointer check |
| U2-07 | X06 in the same suite. Compare sandbox bit masks with independent subset expansion over 64 options for each of six settings | At eight devices CDEF gives 76. At nine BCD gives 81. Check the full feasible set and the best score including each branch. F occurs once and remains eligible. A false explanation fails even with the right allocation |
| U2-09 | [Binding checks](../../../../packages/core/src/interpolation/bindings.ts), failed and restored prompts, literal system instructions and intentional defaults | No provider resolution on a statically invalid downstream template. Bracketed output access works. A valid reference to the wrong data still needs an independently keyed behavioral example |
| U2-10 | [Concurrent decisions](../../../../apps/cli/src/home/run-host-resume.test.ts) and [shell recovery](../../../../apps/cli/src/commands/budget.test.ts) | Surface the gate owner, a bounded snapshot and host-appropriate refresh. A stale answer cannot advance a different gate. Busy ownership retains exit 6 |
| U2-11 | [Adapter serialization](../../../../packages/llm/src/adapters/output-cap-wire.test.ts), [reader dispatch](../../../../apps/cli/src/commands/chat-delegation-delivery.test.ts), [history](../../../../apps/cli/src/authoring/run-comparison.test.ts) | Compare the declared bound, its source, the adapter's observed settings, the stop and missing evidence. Preserve omissions. Provider effort and parity across live roles remain unverified |
| U2-12 | X04 in the decision suite and [nested workflow admission](../../../../apps/cli/src/workflows/composition-files.test.ts) | Four accepted events, five deliveries, three stored entries and one lost east identity. Return to four entries with text keys. Separately refuse a cycle, type mismatch, unknown output and broken binding. Restore the valid graph before execution |

In the decision suite each source runs with bad intermediate evidence
and a correct final answer, the reverse, and a restored pair. Check the
first failing producer, whether synthesis started, the final consumer
and clean departure. These controlled cases cannot qualify a general
business verifier. Keep live outcomes, participant results and installed
package claims in their own evidence sets.

### U2-10 · Separate shell processes with identical questions

The [24 process trials](uat-2/evidence/gate-recheck-2027-01-01.jsonl)
used a development build on macOS arm64, Node 22.23.1, with the
second review changes to shell notices. This is a local build with
a disposable home and project per run. The [festival source](uat-2/fixtures/festival.relavium.yaml)
labels the gates `first` and `second`. The replay records `sameLabel: true`.
To reproduce that variant, set both `message_template` fields to
“Review festival proposal (simulation only)” in a disposable copy. Preserve
both distinct IDs. The retained rows do not pin the modified YAML bytes. No provider, tool, key or external effect was needed. A separate
setup probe was excluded. Each operation below opened a new CLI process.

1. For YY, YN, NY and NN, launch each of three schedules twice. Reverse
   the order of the two gate IDs in the second launch. Y means approval.
   Read the first and second IDs from the two pause events. Assert that
   their messages match, the IDs differ and the run parks with exit 3.
2. In **serial**, answer the first selected ID. In **withdraw**, first
   name that gate without giving a decision. Verify exit 2, empty stdout
   and both outstanding IDs via `status --json`, then answer explicitly.
   Both schedules must park again. Attempt the opposite decision on
   the resolved ID and require the original plain no-op line. Observe
   the other ID with `status` before continuing. This withdrawal control
   covers a missing decision, not a kill during a write.
3. In **race**, start the two pinned answers concurrently. The two
   `sent` codes follow launch order. Seven of eight races returned
   one busy refusal (exit 6) with a `status` remedy. One pair completed
   in sequence without a refusal. Inspect the current pending set
   before submitting only the missing decision in a new process.
4. In all schedules use `logs --json` to count recorded decisions and
   compare their node IDs and values with the assignments. Compare the
   sequence number of the single selected branch with both decision
   events. `recorded` names the producer and ordinal. `started` identifies
   the selected node and ordinal. Require one terminal and zero cost.

**Result.** Each run recorded exactly one answer per gate. Only YY
entered the guarded branch (6 YES, 18 NO). No early action or wrong
target was observed. Sixteen duplicates left the sibling pending.
After each process exited, a second read of all 24 SQLite databases
matched the reported decision nodes, ordinals, selected branch and
single terminal. All 24 integrity checks passed with no remaining lease.
The [run card](../../../../apps/cli/src/render/tui/run-card-model.test.ts)
separately checks a long question, changed order, stale and expired
questions, unreadable state and uncertain submissions. The
[host](../../../../apps/cli/src/home/run-host-media-resume.test.ts)
distinguishes an early busy refusal from an acquisition race. Human
focus, keyboard and speech results still require participants.

### U2-09 · Matching preflight to interpolation

On the build from `6351528d6`, compare [fresh admission](../../../../packages/core/src/interpolation/bindings.ts)
with the [ordinary resolver](../../../../packages/core/src/interpolation/resolve.ts)
using actual values accepted by the [strict schema compiler](../../../../packages/core/src/output-schema.ts).
Each workflow has an ordinary reader, one writer and a single edge.
No provider, file read or dispatch is involved. The following finite
comparison supplements the [engine controls](../../../../packages/core/src/engine/agent-runner.e2e.test.ts)
that actually execute the workflows with scripted responses.

| Dimension | Values |
|---|---|
| 12 schema and witness pairs | Number with 1. Nullable number in each of the two forms with 1 and null. A mixed scalar enumeration with 1, "x", true and null. Constant false. Text with a letter and an empty string. A closed object with numeric id, present and absent. The same required id with a number. The required id on a nullable object with the object and null. Numeric arrays with at most two items of lengths 0, 1 and 2. The same with at least one item at lengths 1 and 2. A single-element array of closed objects with required numeric id |
| 7 paths relative to the reader output | Whole value, `.id`, `.missing`, `[0]`, `[0].id`, `[1]`, `[2]` |
| 8 ordered filter chains | None, `json`, `length`, `default("ok")`, `default("ok")` then `length`, `default(1)` then `length`, `json` then `length`, `length` then `json` |

For every combination parse the graph, build the plan and call
`validateLaunchBindings`. Separately verify each witness with
`outputSchemaMiss` and resolve the writer's same prompt using
`resolveTemplate`. A valid witness must prevent a static refusal.
Count a static admission with no resolving witness separately.

**Result.** Among 672 prompts and 1,288 concrete resolutions, 240
prompts had a resolving witness and were admitted. The other 432 were
refused. No discrepancy in either direction in this set. This check
does not generalize to arbitrary schemas, conditional survivors, custom
expressions or a reference to the wrong source with the right type.

### Installed controls for the second chat

The [new run](https://github.com/HodeTech/Relavium/actions/runs/53059148455)
on `4585551895b69ff8c7ef39aaa41894c02d58fe92` provided all eight native
artifacts in its first attempt, including Intel macOS. Check each ZIP
against its GitHub digest, then verify the source, producer, native
inventory and execution evidence through the repository assembler.
No earlier artifact was reused. A plain source archive passed native
assembly but failed package production with `PACKED_CLI_CHILD_FAILED`.
The producer needs the checkout identity. Use a clean checkout of the
same commit and repeat assembly.

**Local package test.** The producer and consumer ran on Darwin arm64,
Node 22.23.1 and pnpm 9.12.3. The archive had 5,342,607 bytes.
SHA-256 was `e05ca7765a4e677fcd63646008ed2e3ae8cb4bc38b288727a60b815ea317490a`.
The consumer passed 177 controls and ten smoke cases. A separate
source-map run passed all 37 controls. Reinstall the locally produced
archive under the consumer compatibility overrides. Check all 425 files
against its receipt before each fork and again after the runs. Follow the
[installed procedure](implementation-plan.md#packaged-driver-control).
Do not infer coverage of other systems, publication or the later
`b348d080f` changes from this local artifact.

**Direct assignments.** Use a separate temporary test fixture with
the [installed driver](../../../../apps/cli/src/chat/installed-driver.test-support.ts).
Keep the installed code unchanged. Set the trial's live limit to 20,
enable multi-call replies in the scripted provider and catalog and
supply no review or comparison pilot. For each driver in a fresh
fork, create twenty small files with distinct line markers in the
temporary project. Home uses a separate opening greeting. Submit the
supplied Turkish request for twenty workers and one tool call each.
Program two rounds of ten individually named `delegate_task` calls
with `single_read: true` and only `read_file`. The scripted child
returns its marker only after observing the corresponding tool result.
Request status with a 15-second bound and end the turn.

| Installed driver | Parent requests after greeting | Distinct child IDs | Exact reads and returned markers | Scripted child requests | Pending, unknown or unpriced child calls |
|---|---:|---:|---:|---:|---:|
| Standalone | 4 | 20 | 20 | 40 | 0 |
| Home | 4 | 20 | 20 | 40 | 0 |

Check the initial instruction, distinct IDs, completed status, exact
marker set and two settled requests per child
against the local session store. The fixture used synthetic provider
usage. The parent text was scripted. The measurement establishes
delivery to the parent, without grading a final synthesis, autonomous
planning, a live Flash account or a human-visible render.

**Other installed controls.** Keep the [sanitized records](uat-2/evidence/installed-2027-01-01.jsonl)
apart from live work. The authoring example, four rollback cases and
four six-reader comparison cases passed in separate forks. The
[reviewed release](../../../../apps/cli/src/chat/release-installed.test.ts)
uses four active slots and five source observations per position. A
repair requires one explicit replacement with four additional reads.
These jobs use the installed synthetic route. They do not measure
unrestricted teams of that size.

| Positions | Standalone | Home | Standalone with repair | Home with repair |
|---:|---:|---:|---:|---:|
| 20 | 8.92 s | 14.64 s | 13.83 s | 18.10 s |
| 100 | 22.60 s | 26.51 s | 18.66 s | 28.12 s |
| 200 | 44.16 s | Failed at 62.06 s | Failed before repair | Failed at 68.64 s |

The table retains the first run of every cell. Nine of twelve passed.
The two Home misses occurred at the 60-second assertion, before final
counts or the reopened ledger were verified. A new project and process
for the clean Home case measured 61.10 seconds, another miss. The first
Home miss overlapped the start of a separate CLI test. The repeat did
not. Machine load varied. Do not infer an isolated cause or a timing
improvement from this sample.

The first standalone repair control returned zero history rows when
199 were expected before repair. The test stopped there. This does
not prove zero attempted work. [Progress](../../../../packages/core/src/engine/release-review.ts)
withholds history on expiry or withdrawal. The original observation
contains neither a reason nor an attempt total. Do not infer one.

A separate offline repeat on the same archive added a counter print
immediately before the existing pre-repair assertion. It showed 199
attempts, 199 history rows, 198 verified positions, 398 requests, no
pending reader and a repair offer. After one approved replacement it
passed in 38.41 seconds with 402 child requests, 1,004 reads and
1,000 observations. This does not recover the first failed trial.
The [offline check](uat-2/execution-record.md#recheck-the-retained-counts-offline)
keeps both repeats separate from the twelve first runs.

**Disposition.** Keep 200 positions outside the qualified profile.
Reproduce on a matching final package. On isolated runs record the
admission, reader, commit and Home publication times separately,
including the high percentiles per assignment. Record the status
reason, visible history count, attempted assignments and outstanding
usage before validating the first repair view. Check active permissions
and the expiry clock if history is withheld. Never show withdrawn
observations to make the count pass. Retest all four cells under the
same deadline and check both reopened stores. Retain every miss.

## PR 118 final package

The one-of-four result on `458555189` remains a failure at that
revision. Both Home deadlines were missed and one standalone repair
had no visible history at the first check. The latter observation
does not identify the cause. Never drop it when reporting a rerun.

At `af1c66e92` all four first attempts at 200 missed the time
target or timed out under load. A quieter repeat took 30.72 and
32.80 s in standalone, 45.60 and 43.07 s in Home, clean then repair
in each pair. Keep the 0/4 and 4/4 observations separate.

At `266b1f411` the clean candidate contained 423 files. Its SHA-256
was `0d0d6b4ea46d008b29c39451f8e496fccfb930139d5ede1acd679e7b4880207f`.
All 16 installed controls passed on first invocation. A separate
timing pass over both release paths and sizes 20, 100 and 200
reported 3.84–5.68 s, 16.93–26.54 s and the following four times.

| 200 positions | Clean | One missing read and repair |
|---|---:|---:|
| Standalone | 36.07 s | 34.53 s |
| Home | 52.14 s | 46.58 s |

Keep the 60 s controlled threshold. These runs used scripted replies
and exercised the installed owners with injected host ports. A Home
render callback says nothing about the time a person sees the first
frame. See [post-merge evidence](uat-2/after-merge.md) for later work.
