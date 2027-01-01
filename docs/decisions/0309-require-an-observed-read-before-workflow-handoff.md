# ADR-0309: Require an observed read before workflow handoff

- **Status**: Accepted
- **Date**: 2027-01-02
- **Related**: [ADR-0301](0301-require-a-usable-text-answer-before-workflow-consumption.md), [ADR-0302](0302-check-assigned-records-before-accepting-a-final-list.md), [Engine first](../standards/architectural-principles.md#1-engine-first)

## Context

In the [reader trials](../roadmap/phases/phase-2.7/uat-2/reader-coordination.md)
a model could repeat a correct answer without independently inspecting
the source. A tool name can also survive a failed or partial operation.
Portable graphs need a check that works after a pause.

## Decision

Let a required text agent declare one exact inspection in the
[workflow contract](../reference/contracts/workflow-yaml-spec.md#agent-node).
Count requests within the producing attempt. Accept only the built-in
host result for the declared whole file or directory, delivered without
truncation. Allow a supplied input to pin the observation. Persist a
bounded confirmation with the existing required-answer evidence.
Recheck the contract on resume. No source bytes, arguments or secrets
belong in that confirmation. Use independent schema or local transform
checks for the report before a join.

Generate this requirement for new fixed project readers whose sole tool
is a root listing. Keep general tool grants distinct from proof. A
prompt, the model's own receipt or an activity marker cannot establish
execution. Requiring all granted tools would force unrelated actions.
Old graphs retain their original behavior. A reader unable to interpret
the declaration must reject the graph.

## Consequences

### Positive

A skipped inspection cannot be hidden by a plausible report. No extra
judge, grant or network call is needed for verification.

### Negative

The strict contract excludes exploratory searches and multiple reads.
Use separate nodes or the live adaptive path for those. Without an
independent snapshot, the receipt speaks only for the view at read time.
A valid read cannot prove reasoning, independence from prior text or
the accuracy of a free-form conclusion. Keep those decisions separate.
