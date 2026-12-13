# ADR-0210: Bind each plan entry to its selected deployment

- **Status**: Accepted
- **Date**: 2026-12-12
- **Related**: [ADR-0011](0011-internal-llm-abstraction.md), [ADR-0059](0059-cli-mid-session-model-reseat.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0195](0195-workflow-resume-retains-the-admitted-catalog-contract.md), [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md), [ADR-0209](0209-chat-drafting-can-use-a-qualified-catalog-connection.md), [ADR-0211](0211-send-once-and-recover-by-operation-outcome.md), [ADR-0212](0212-preserve-operator-intent-across-provider-refreshes.md), [architectural principles](../standards/architectural-principles.md)

## Context

A chat, workflow or worker can request the same upstream model through
two routes. A node override can make a primary equal to a fallback after
parsing. Current adapters, constraints and prices can differ between those
two calls. A lookup by name can therefore send to a route the user did
not choose. A tolerant predecessor can also discard a new selection field
and continue using a valid legacy pair.

The [baseline](../roadmap/phases/mvp-9/provider-model-evidence.md)
shows the difference between a published protocol and the actual native
call. The [portable agent](../reference/contracts/agent-yaml-spec.md)
must remain usable in another operator home.

## Decision

**Resolve each occurrence of a model in the effective plan independently.**
Keep the authored pair portable. Bind a local selection to the immutable
plan revision, owning node or agent, primary or ordered fallback position
and expected pair. A plan entry identifies the intent. Its chosen deployment
identifies the recipient. A reordering invalidates the old association.
A retry retains its entry and acquires a new admission.

Give official named routes a code-owned mapping to protocol, destination
and credential audience. Require an exact deployment on the
[provider seam](../reference/shared-core/llm-provider-seam.md) for a
model call. A legacy built-in remains on its known path until the person
selects the new one. No catalog edit can switch the protocol. Preserve
the stricter unique resolution rule for generated references.

Use one pure evaluator with installed support for the actual operation
and caller as an input. The host owns the final check, the active execution
path and the existing ledger. Shadow evaluation compares data only.
A view can describe a published alternative before activation.

Require a representation that old clients demonstrably reject for new
executable choices and a store-enforced guard against stale writers.
Use the [per-artifact transition](../roadmap/phases/mvp-9/provider-model-execution.md#reader-and-writer-transition)
before enabling writes. Preserve the current workflow marker and profile
rules, including qualification of each new producer.

We considered putting route names into portable YAML. A name has no
portable recipient or grant and a newly imported project could appear
to choose a local account. A global current model also cannot represent
parallel nodes. Adding an optional sibling field leaves old readers free
to execute the remaining pair. The local binding and reader barrier let
the author keep a portable request and the operator make a precise choice.

## Consequences

### Positive

- The same model can have different primary and rescue protocols, controls,
  quotes and receipts without changing the authored fallback grammar.
- A display-only catalog change cannot redirect an existing selection.

### Negative

- Editing or importing a plan may require local selection again. Show the
  affected entries and preserve independent choices with proven identities.
- Compatibility evidence is required per store and consumer. Keep unsupported
  writes disabled and retain the original readers and history.
