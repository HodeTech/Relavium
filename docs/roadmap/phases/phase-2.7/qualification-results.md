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
