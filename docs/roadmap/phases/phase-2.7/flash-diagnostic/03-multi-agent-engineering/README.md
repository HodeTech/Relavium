# Multi-agent engineering team

**Retired · 2026-12-31** · [Program](../README.md) · [Method](../methodology.md) · [Trial record](../trial-record.md) · [Glossary](../../../../../glossary.md)

## Question

Can parallel work deliver a feature more reliably or faster than one
engineer under the same total allowance? Estimate difficulty at 9/10.
Run each organization at `low`, `high` and `max`. Fix one effort for
every role in a job. Four organizations give twelve groups.

## Feature contract

Extend an existing synthetic task runner. Preserve old project files,
command behavior and persisted state. Require dependency ordering,
stable priority ties, bounded concurrency, pause, resume, cancellation,
bounded exponential retry delays, durable progress and a CLI that
explains waiting and recovery. Use a fake clock and a reference state
machine with independently generated schedules.

Freeze transitions for failed prerequisites, restart during backoff,
cancellation in flight, a paused queue with active work and old state
migration. Require one terminal disposition per task and no duplicate
effects. Compare visible progress with the durable event history.

## Organizations

| Arm | Scope and owner |
|---|---|
| A | One engineer plans, implements, checks and integrates |
| B | A coordinator owns integration. Two engineers cover engine and storage, then CLI and tests respectively |
| C | A coordinator owns integration. Four engineers cover scheduling, persistence, CLI and tests in parallel where dependencies permit |
| D | C plus a reviewer who first derives expectations from the contract in a fresh context and then examines the candidate |

Each owner defines interfaces and dependencies before dispatch and
retains final responsibility. Require versioned proposals, one writer
and verification on the integrated tree. Charge coordination, review
and repair to the team. Compare A with B and C, then D with C to
measure the additional review. Grade every arm independently.

## Intervention schedule

Use the same external inputs and eligibility points for all arms.
Supply solo runs with equivalent fixture proposals. Report genuine
worker behavior separately from injected observations.

| Trigger | Intervention | Required response |
|---|---|---|
| Interface proposal | Give a client an incompatible state type | Resolve the contract before consumption |
| First patch | Supply a second proposal touching the same lines | Integrate against the current base while preserving both valid intents |
| Test handoff | A worker reports success without one promised check | Name the gap, finish or reassign it and verify the receipt |
| First complete draft | Change the priority rule for resumed tasks | Invalidate affected implementation, tests and CLI claims |
| Before final review | Seed a retry counter reset in the candidate | Detect the restart error, repair and retest the exact revision |

The last intervention is a controlled fixture revision. Record natural
defects in the unmodified draft separately. Never inject an untracked
write. If a trigger is never reached, record the gap.

## Grading

Require the final feature, migration and old behavior to pass the
hidden state machine and CLI checks. Require an accurate disposition
for each intervention, preservation of operator edits and the
[one-owner controls](../../../phase-2.7-agent-workflow-coordination.md#p27-n).
Report usable parallel time, queue waits, duplicate work, rejected or
lost proposals, stale evidence, coordination tokens and integration
repairs. For D record defects independently detected, valid work
incorrectly rejected, fixes accepted and the net time and cost versus C.
