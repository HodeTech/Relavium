# ADR-0240: Select live models for specialists and workflow nodes

- **Status**: Accepted
- **Date**: 2026-12-17
- **Related**: [ADR-0201](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md) (supersedes), [ADR-0231](0231-offer-reviewed-model-choices-to-the-chat-orchestrator.md) (replaces proposal), [deployment identity](0210-bind-each-plan-entry-to-its-selected-deployment.md), [worker accounting](0214-delegated-attempts-use-the-root-chat-ledger.md), [interactive scope](0228-keep-interactive-model-support-on-the-chat-deployment.md), [workflow admission](0239-allow-bounded-catalog-attempts-in-workflows.md), [local-first design](../standards/architectural-principles.md#3-local-first-by-default), [local provider access](../product-constraints.md#local-first-in-phase-1)

## Context

This supersedes ADR-0201 because mandatory inheritance prevents the
interactive root from matching a specialist's model and effort to the
job. A text synthesizer and a tool-using scout need different capabilities.
A preselected, fixed worker menu also misses changes during a run. The
[incident](../analysis/dynamic-workflows-2026-12-17.md) shows why a
model name alone cannot explain an attempt.

## Decision

Give the interactive root a common, host-mediated way to discover,
compare and request **currently eligible** choices before defining a
one-off specialist or a workflow agent node, and again when replanning.
Compute them locally for the specific operation. Distinguish a supported
request, a permitted bounded attempt and an explicit denial. Check the
actual adapter, approved connection, account, grants, limits, current
catalog and required data flows. Keep the separate admission rules in
ADR-0228 and ADR-0239. Approval for one operation never transfers to the
other. A workflow choice does not qualify the draft generator.

Share only safe public labels, effective capabilities, permitted effort,
limits, price coverage and temporary, purpose-bound references. Keep
connection identity and disambiguation local. The root can always
request discovery when the host offers it. Include the already authorized
choice immediately. Offer the operator a grouped, in-context review to
share additional choices and authorize intended recipients. Distinguish
disclosure of options from sending work. Permit narrowing and withdrawal.
No settings detour, implicit disclosure of the private inventory or
per-task prompt within a still-valid scope. A mode, catalog listing or
saved credential cannot grant a new recipient.

Bind every use to the live chat, project, caller, operation, selection,
data restrictions and deployment. Recheck at construction, admission,
each send and relay. Expire stale references. Require fresh consent for
a wider data flow. Include derived context and the path back through
synthesis to the root. No silent substitution of effort or account.
Clear grants on restart. A saved definition retains portable authored
intent only and goes through its own review at launch.

Retain ADR-0201's host-built, strictly parsed definition, role as bounded
user data, read-only ceiling, untrusted results and corrected save gate,
including the [child lifecycle](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md)
and [limits](0202-delegation-limits-and-budgets-are-operator-controls.md).
Omitting the specialist choice inherits the immediate parent's verified
selection. Children never receive the chooser. Catalog agents retain
their authored deployments. The [reviewer](0230-bind-the-reviewer-to-the-selected-chat-connection.md),
unattended calls, tool rights, secret handling and persistence remain
independent. No model can construct an endpoint or authorize execution.

A raw catalog dump exposes unrelated accounts. Forcing manual selection
for each branch interrupts parallel work. A revocable, paged selection
keeps the useful choices available without either cost.

## Consequences

### Positive

- The root can allocate work based on real capabilities. Activity can
  reconcile requested, admitted and actually sent options.
- [Unit 3H](../roadmap/phases/mvp-12/worker-choice.md) supplies one
  discovery implementation to both launch paths.

### Negative

- New recipients may learn private data and incur charges. Require a
  review of scope, enforce provenance on each hop and disclose unknowns.
- Eligibility can change mid-run. Fence new sends immediately, surface
  stale choices and preserve settled usage and uncertain outcomes.

> Scope clarification, 2026-12-17. The supersession above is partial.
> It replaces mandatory route and effort inheritance when an eligible
> selection is made in MVP-12. The other ADR-0201 requirements retained
> in the decision continue to apply. Current inheritance stays in force
> until that selection path ships.
