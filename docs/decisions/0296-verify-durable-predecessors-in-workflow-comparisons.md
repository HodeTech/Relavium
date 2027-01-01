# ADR-0296: Verify durable predecessors in workflow comparisons

- **Status**: Accepted
- **Date**: 2026-12-31
- **Amends**: [ADR-0292](0292-rehearse-portable-workflow-cases-without-launch-authority.md)
- **Related**: [Local history](0050-cli-history-db-at-rest-posture.md), [event ordering](0036-run-loop-substrate-event-bus-and-execution-host.md), [unreadable records](0075-fail-closed-resume-on-an-unreadable-event-log.md), [ordered append](0078-ordered-durable-append-and-the-terminal-outbox.md), [local operation](../standards/architectural-principles.md#3-local-first-by-default)

## Context

A real Home run parked at a human gate, resumed and finished with a
scripted model answer. In the [event stream](../reference/contracts/sse-event-schema.md#event-envelope)
the agent used sequence numbers between two durable observations.
The local history correctly omitted the transient events. Requiring
consecutive stream numbers made a valid pair of runs unavailable for
comparison. A missing durable row can look exactly the same.

## Decision

We will keep the contiguous durable log requirement for
[historical comparison](../reference/contracts/workflow-cases.md#historical-comparison).
When a guarded nonterminal append crosses a sequence gap, record
the exact predecessor checked under the write lock alongside the
new [event row](../reference/shared-core/database-schema.md#run_events).
Use the existing append check. Never derive the predecessor from an
unverified request, payload, display or a later scan of surviving rows.
An absent check, a failed check or a terminal append cannot establish
such a link. Do not backfill old gaps.

Validate the entire ordered projection in the same local read transaction
as both histories. Start at zero. Require adjacent stream numbers or a
matching checked predecessor on the later row. Reject unsupported gaps,
invalid links and disagreement with the recorded events. Retain all other
eligibility and consistency checks. Show the distinction in the report.
An observed change of path is evidence of recorded execution only.
Keep payloads private and require fresh admission for new work.

We rejected trusting every increasing number because that could conceal
a lost charge or decision. Saving token events would increase storage
and disclose additional content. Renumbering would break the common
identity used by live consumers, checkpoints and leases.

## Consequences

### Positive

An ordinary model call can participate in a comparison without keeping
a transcript. The append already reads the durable head. The public
event, replay, accounting, lease and terminal recovery contracts stay
unchanged.

### Negative

One nullable local column and a bounded comparison read add storage
and work. Use the existing run and sequence index and the same history
bounds. Older writers leave the field empty. Retain the conservative
refusal on unexplained gaps, including after an interrupted write.
Like the local history itself, this evidence assumes a trusted database.
It cannot authenticate a modified archive or prove a model verdict.
