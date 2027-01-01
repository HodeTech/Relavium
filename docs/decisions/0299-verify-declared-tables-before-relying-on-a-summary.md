# ADR-0299: Verify declared tables before relying on a summary

- **Status**: Accepted
- **Date**: 2026-12-31
- **Related**: [Supplied comparisons](0286-review-supplied-comparisons-in-the-foreground-chat.md), [portable procedures](0292-rehearse-portable-workflow-cases-without-launch-authority.md), [campaign findings](../roadmap/phases/phase-2.7/campaign-follow-up.md)

## Context

In [S2 and C2](../roadmap/phases/phase-2.7/uat/workloads.md)
correct rows coexisted with incorrect totals. A missing source row
shifted later line numbers. A check of the final number alone cannot
detect offsetting errors, omitted members or a reference to another
record. A free-form answer does not declare an authoritative input set.

## Decision

Extend the local Activity comparison with two explicit, bounded
formats. The operator declares a single additive series or a ranked
queue under a fixed policy. The pure engine computes signed changes
and totals exactly, or joins records by ID and verifies the complete
eligible order. Retain source positions before sorting. Compare any
supplied claims separately. Show disagreements even when the net is
zero. Distinguish a missing review entry, a missing inspection, an
exclusion and a conflict. Keep the cutoff open on incomplete coverage
or unsupported evidence. An unresolved entry can never take a place.

Keep these checks local. They confer no reader authority, publication
or workflow launch. Use the existing private table editor, size limit
and secret refusal. The displayed results describe supplied inputs
only. Preserve the ordinary comparison format and approvals. An
authoring review still requires all pages before a separate save
decision, and a changed objective still requires a full rehearsal.

We considered interpreting model prose and inferring additive units.
Neither can establish source completeness. A general rule language
would introduce an execution surface for an inspection task.

## Consequences

### Positive

Operators can verify a claim without another provider request.
A contradiction preserves the computed rows and source positions.

### Negative

The operator must supply the original tables and select the precise
policy. The checks cannot establish that an upstream extract was
complete, that a model independently read it or that other policies
produce the same ranking. No general task correctness claim follows.
