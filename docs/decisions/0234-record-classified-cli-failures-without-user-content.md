# ADR-0234: Record classified CLI failures without user content

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Engine boundary](../standards/architectural-principles.md#1-engine-first), [secret handling](../standards/architectural-principles.md#6-secrets-never-touch-disk-or-the-frontend), [ADR-0049](0049-cli-machine-output-contract.md), [ADR-0211](0211-send-once-and-recover-by-operation-outcome.md), [ADR-0235](0235-keep-diagnostic-recordings-under-local-operator-control.md)

> Amended 2026-12-23: The proposal wording below records the accepted decision on
> classified CLI failures. See the [diagnostic recording contract](../reference/cli/diagnose-mode.md).

## Context

[MVP-12 unit 10.6](../roadmap/phases/mvp-12/diagnose-mode.md) needs to explain a failed attempt even when a retry succeeds, a child fails under a successful parent or a cleanup warning is suppressed. The [source inventory](../analysis/diagnose-mode-2026-12-16.md#source-inventory-and-implementation-owners) shows where the CLI can observe these outcomes. Exceptions, event bodies and terminal output can contain credentials, user text and identifiers. Passing them to a recorder would expose that material before a later filter ran.

The [logging standard](../standards/logging-and-observability.md) describes an injected logger. [D34](../roadmap/current.md#wave-gating-decisions) recommends amending the standard. The engine has no general logging port. The open question is how to reach otherwise invisible faults without changing a run's public behaviour.

## Decision

We propose to classify each failure at the owner that can explain it. Prefer existing typed outcomes and the current consumer of [run events](../reference/contracts/sse-event-schema.md). Where a reproduced fault has no such path, allow a narrow, optional, non-throwing observation of closed facts. Review any new engine boundary explicitly before adding it. Keep the engine platform-independent, vendor types inside the provider seam and persistence in the CLI.

Construct fresh bounded records from product-owned codes, severity, coarse technical facts and invocation-local order. Admit no free text, user-derived identifier or hash. Fail closed on unknown fields. A known failure with an unfamiliar reason gets a fixed fallback code. Confirm loss separately. Keep each actual attempt and count a propagated failure once where the relationship is known. Recorder failures cannot affect business retries, grants, charges, event ordering or command output.

Capturing stderr loses suppressed failures. Copying exceptions, transcripts or complete events and scrubbing later puts private data in memory and temporary output. A general logger widens the public surface for unrelated callers. A second event consumer can alter delivery and still misses internal recovery. The proposed approach limits instrumentation to demonstrated gaps.

## Consequences

### Positive

- Support can identify the failing layer and the extent of confirmed delivery without a user's work or a stable user ID.
- The same classification can serve interactive and scripted commands without changing machine output.

### Negative

- Missing context can make a failure harder to reproduce. Maintain a release-specific code map and a tested source register, including unknown and uncovered cases.
- New observations require review as producers evolve. On acceptance reconcile D34 and the standard with the owners of [2.5.5.H](../roadmap/phases/phase-2.5.5-hardening-and-remediation.md). Track #266, #267 and #270 independently. This proposal closes none of them.

> Accepted 2026-12-17 under delegated authority for MVP-12.
> The [implementation review](../roadmap/phases/mvp-12/findings.md#implementation-decisions--2026-12-17)
> records the owner and outstanding verification.
