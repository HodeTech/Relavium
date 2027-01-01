# ADR-0302: Check assigned records before accepting a final list

- **Status**: Accepted
- **Date**: 2027-01-01
- **Related**: [ADR-0299](0299-verify-declared-tables-before-relying-on-a-summary.md), [ADR-0301](0301-require-a-usable-text-answer-before-workflow-consumption.md), [Engine first](../standards/architectural-principles.md#1-engine-first)

## Context

A correct final list in [UAT 2](../roadmap/phases/phase-2.7/uat-2/results-2026-12-31.md#findings-and-retests)
could hide a missing worker observation. An excluded record still
needs evidence. A count alone hides substitutions and repeated rows.

## Decision

Extend the [local table check](../reference/cli/chat-session.md#check-totals-or-a-queue-locally)
with one bounded comparison. An operator supplies an independent,
ordered source key, including the assigned reader, version and expected
disposition. Compare one observation for each record to that key.
Compare the delivered list separately with the included subsequence.
Keep identifiers as exact text. Accept out-of-order observations, require
source order in the final list and report agreement only if both checks
pass. Preserve the existing private input boundary and local-only scope.
Provide the same deterministic check to TypeScript hosts. Keep business
rules in task-specific inputs and portable controls.

A final count cannot establish coverage. Deriving a key from the answer
would make the test circular. A general policy interpreter would add
execution authority to an inspection surface.

## Consequences

### Positive

The operator can distinguish missing evidence from an incorrect final
list even when every reported total matches. An empty selection can be
supported by a complete set of reviewed exclusions.

### Negative

A person or independent verifier must establish and maintain the key.
Agreement among supplied records cannot prove the sources, that a
worker actually read them, or that action is authorized. A changed
source version requires a fresh comparison.

### Clarification · 2027-01-01

Review found two independent uses. Check reader returns before synthesis
or check a final list and its separately reported count without claiming
reader coverage. Label any absent check explicitly. Require a nonempty
source key and an explicit list even for zero matches. Preserve case and
leading zeroes in this format alone. Compare observations in any order.
An authored graph can bind observations to producing nodes and use
existing validating transforms before and after synthesis. The local
command grants no authority and installs no implicit workflow policy.
