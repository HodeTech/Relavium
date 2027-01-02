# ADR-0310: Preserve quality in review selection

- **Status**: Accepted
- **Date**: 2027-01-02
- **Related**: [ADR-0241](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [ADR-0278](0278-admit-finite-read-only-review-plans.md), [ADR-0309](0309-require-an-observed-read-before-workflow-handoff.md), [Engine first](../standards/architectural-principles.md#1-engine-first)

## Context

[Observed inspections](../roadmap/phases/phase-2.7/uat-2/verified-handoffs.md#service-queue-results)
can accompany an incorrect report. Even counting a directory can
involve a distinction between records and revisions. Availability of
two effort settings says nothing about the accuracy of either.
A request ceiling measures capacity.

## Decision

We will preserve the requested outcome before optimizing team size,
latency or cost. Apply the same rule in ordinary chat and adaptive
planning. Keep explicit counts, effort, independence and authority.
For delegated choices consider the dependencies, exceptions, evidence,
coverage and final presentation. Demand a checkable join for optional
parallel work. Keep a safer reviewed choice when equivalence is
uncertain. Surface a shortfall if the required work cannot fit.

A comparable result must meet every requirement on the same scope.
Only compare resource use after establishing that a candidate
preserves quality. Keep this judgment with the reviewing host.
Neither a model's confidence nor one successful benchmark certifies
equivalence. A weighted score could buy back a critical miss with a
faster response. A universal maximum effort rule would ignore explicit
choices and assume an improvement without evidence.

## Consequences

### Positive

Performance incentives cannot justify skipping a required check.
Limits and review outcomes remain distinct and inspectable.

### Negative

Inconclusive evidence can leave a faster route unused. Measure paired
tasks with independently checked answers and keep the incumbent until
the evidence supports a change. Guidance alone cannot establish answer
quality. Enforce source and output contracts wherever they are known.
