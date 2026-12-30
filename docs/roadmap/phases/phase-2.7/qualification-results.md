# Phase 2.7 qualification results

> In progress · 2026-12-30 · [Workspace](README.md) · [Qualification matrix](../phase-2.7-agent-workflow-coordination.md#qualification-matrix) · [Promotion criteria](../phase-2.7-agent-workflow-coordination.md#promotion-criteria)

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
Keep rotation. Offsetting tied its p95 finish and raised the worst
flat finish from 135 to 140 in the forward order. The critical-path
policy delayed other branches even with perfect duration estimates.
These are synthetic controls with one service per position.

The [pressure replay](../../../../tools/coordination-controls/pressure.mjs)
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

The 403rd request is a reservation exercise. Synthetic grouping,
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
