# Phase 2.7 experiments with DeepSeek Flash

**In progress · 2026-12-31** · [Phase workspace](../README.md) · [Qualification](../../phase-2.7-agent-workflow-coordination.md#qualification-matrix) · [Glossary](../../../../glossary.md)

Which work can a model complete at low effort, when does deeper
reasoning help, and when should the host compute or verify the answer?
Run these studies in order. Keep the project, tools and model fixed
within each paired comparison except for the factors named in the plan.

## Schedule

| Order and protocol | Main comparison | Effort | Groups | Jobs | State |
|---|---|---|---:|---:|---|
| [1 · Low effort challenge](01-low-effort-challenge/README.md) | Incident response with five organizations | Low only | 5 | 25 | Running |
| [2 · Software engineering](02-software-engineering/README.md) | One engineer diagnosing and repairing a service | Low, high, max | 3 | 15 | Planned |
| [3 · Multi-agent engineering](03-multi-agent-engineering/README.md) | Four team structures building the same feature | Low, high, max | 12 | 60 | Planned |
| [4 · Context and reasoning](04-context-and-reasoning/README.md) | Five context strategies and three evidence locations | Low, high, max | 45 | 225 | Planned |
| [5 · Autonomous workflow](05-autonomous-workflow/README.md) | Chat through saved workflow and changed inputs | High, max | 2 | 10 | Planned |
| [6 · Adaptive engineering](06-adaptive-engineering/README.md) | Seven effort policies across one migration | Fixed and dynamic | 7 | 35 | Planned |

The minimum design has **74 groups and 370 whole jobs**, assuming
one scenario per protocol and five fresh trials per group. A job can
require many calls. This is a planning count. Additional scenarios,
calibration, controls and matched effort probes need separate estimates.
See the [opening observations](01-low-effort-challenge/launch.md) for
the first matched slice. The schedule is separate from measured work.

## How to use this collection

1. Start with [methodology](methodology.md). Before a study, freeze
   its fixtures, rubric, limits and planned rows using the
   [trial record](trial-record.md). Confirm feasibility before live work.
2. Keep the protocol in each numbered folder. Add a dated results file
   beside it when observations exist. Link that file from its protocol
   and the [comparison register](comparative-results.md). Keep original
   failures and mark unavailable profiles explicitly.
3. Move a study from Planned to Ready, Running and Reviewed as its
   prerequisites, trials and independent checks finish. If blocked, name
   the blocker and missing rows. After review, retain the disposition
   and move to the next study without tuning the product between arms.
4. After all six reviews use the [improvement plan](improvement-plan.md)
   to evaluate Relavium changes and rerun affected comparisons.

## Starting evidence

The earlier [changing release study](../flash-release-trials.md) observed
correct decisions with incomplete evidence and unnecessary tool calls
on updates. Its results motivated these tests. They earn no credit in
this series. Keep the [installed Home hold](../qualification-results.md#home-receipt-reconciliation)
and [human study](../operator-study.md) separate. This program changes
no default, access grant, release status or Phase 2.7 acceptance gate.
