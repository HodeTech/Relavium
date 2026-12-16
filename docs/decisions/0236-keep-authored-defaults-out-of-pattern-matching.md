# ADR-0236: Keep authored defaults out of pattern matching

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0023](0023-strict-authored-yaml-validation.md), [ADR-0083](0083-input-admission-and-a-resume-that-verifies-its-own-identity.md), [ADR-0195](0195-workflow-resume-retains-the-admitted-catalog-contract.md), [Workflow inputs](../reference/contracts/workflow-yaml-spec.md)

## Context

Reading a project catalog parses workflows before the operator chooses one. A repository can choose both a regular expression and its test string through an input default. Even a short nested repetition can stall the synchronous parser. The same author controls `max_length`. The YAML token budget and the pattern source limit cannot bound matching time.

## Decision

Amend ADR-0083 §§3–4 for **newly authored** workflows. Refuse an input declaring both `default` and `validation.pattern`, even with a length bound. Report the problem at the default without echoing either value. Keep syntax checks and all other admissible default checks. The author can supply the value at run time or replace the pattern with a suitable format or finite enumeration.

> Amended 2026-12-16: To keep the pattern, remove `default` before supplying the value at run time.
> A run-time value alone cannot resolve the conflict. To keep the default, replace the pattern with a suitable `format` or `enum`.

A frozen workflow may still carry both fields. Preserve the fields and validate pattern syntax and the other default constraints without matching the default. Resume continues to verify recorded input types and identity, and never fills a missing recorded value. Fresh engine admission also refuses the pair, even when a caller supplies an explicit value or passes a historical document directly. Explicit run inputs still use ADR-0083’s length-first, full-match semantics.

Deferring the same match until run creation would make a default unreliable. A heuristic regex filter gives no execution bound. A new regex dialect or a separate worker would change compatibility and deployment across all surfaces for a discovery-time issue.

## Consequences

### Positive

Every consumer of the authored schema gets the same refusal before a match. One bad file can be reported alongside usable entries. Historical runs keep their original content.

### Negative

Previously valid pairs need editing before a new run. The diagnostic gives both migration choices. Matching explicit run inputs can still take time. This decision covers discovery and default admission only. Output schemas and MCP discovery have separate contracts.
