# ADR-0306: Keep template reads from activating skipped routes

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0036](0036-run-loop-substrate-event-bus-and-execution-host.md), [ADR-0093](0093-an-expression-sees-only-what-it-is-ordered-after.md), [ADR-0301](0301-require-a-usable-text-answer-before-workflow-consumption.md)

## Context

A delivery exercise with a missing confirmation produced both a hold
and a ready manifest. The planner referenced a completed report from
before a conditional split. Its template added a dependency that could
activate the planner after the split had been skipped. A gate message
or an agent prompt could have the same effect.

## Decision

Separate readiness from routing in the [run loop](../reference/shared-core/run-plan.md#the-dependency-graph).
Wait for all declared and inferred dependencies and preserve expression
visibility. Where a node has incoming control flow, test reachability
only through that flow. Keep the existing choice among multiple explicit
paths. Preserve activation through data dependencies for nodes with no
declared incoming route.

Apply the rule to pending work in new and reconstructed runs. Reuse
settled decisions and completed work. Do not reinterpret a prior
delivery as permission to repeat it. An explicit extra incoming path
remains an alternative route. Authors who need one mandatory decision
must route all paths through it.

Removing template dependencies would race readers against their
producers. Requiring every explicit predecessor to run would disable
joins over mutually exclusive branches. Enforcing this only in a
template validator would leave the same problem in resumed runs.

## Consequences

### Positive

Adding a report to a prompt or approval card cannot reopen a branch
that a condition closed. Data-only workflows retain their ordering.

### Negative

A workflow that depended on an incidental activation can now skip a
node. Declare a real alternate route if that execution was intended.
Keep the full dependency graph for cycle checks, recovery and timing.
