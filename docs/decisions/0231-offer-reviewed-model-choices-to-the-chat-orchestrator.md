# ADR-0231: Offer reviewed model choices to the chat orchestrator

- **Status**: Withdrawn 2026-12-17 in favor of [ADR-0240](0240-select-live-models-for-specialists-and-workflow-nodes.md), which includes both specialists and workflow nodes.
- **Date**: 2026-12-16
- **Related**: [ADR-0240](0240-select-live-models-for-specialists-and-workflow-nodes.md) (replacement, 2026-12-17), [ADR-0201](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md) (would supersede only mandatory route and effort inheritance for an opted-in root launch), [ADR-0210](0210-bind-each-plan-entry-to-its-selected-deployment.md), [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md), [ADR-0228](0228-keep-interactive-model-support-on-the-chat-deployment.md), [ADR-0230](0230-bind-the-reviewer-to-the-selected-chat-connection.md), [local-first design](../standards/architectural-principles.md#3-local-first-by-default)

## Context

A quick inventory and a careful review can call for different models or effort.
Today a one-off worker inherits both. A catalog agent has its own authored
selection. A model listed on the device may belong to another account or be
unsuitable for tools. An assignment can include private project data, and a
read-only worker can send file contents to its model.

## Decision

Let the operator choose which deployments and effort levels the interactive
root may request for one-off workers in this chat. Keep inheritance as the
default. Review the recipients, capabilities, possible data flows, costs
and lifetime before sharing any choices. Include the root as an explicit
choice for an effort change. Give the model only a bounded menu of safe
labels, capabilities, allowed effort choices and temporary references.
The host retains exact account and route identity.

Require independent qualification for every alternate deployment. Preserve
the interactive exception solely on the exact retained root connection.
Recheck the live authorization and budget at each attempt. Deny stale or
unsupported explicit choices before sending. Never substitute another
recipient silently. Existing recipient restrictions follow the data. If
the host cannot prove that a recipient may see it, withhold the choice.

Keep catalog agents, nested launches, tool grants, personal-library saves,
reviewer calls, unattended runs and workflow resolution under their existing
owners. No worker can expand the menu. Clear it on replacement or restart.
Use the [delegation contract](../reference/contracts/delegation-io.md) and
[provider resolution rules](../reference/shared-core/provider-and-model-resolution.md)
when implementing [unit 3H](../roadmap/phases/mvp-12/worker-choice.md).

Free-form model names can select the wrong account. A global catalog reveals
unrelated connections and conflates availability with consent. Per-launch
approval alone interrupts parallel work and cannot establish qualification.
A bounded, revocable selection lets the operator approve the scope in advance.

## Consequences

### Positive

- The root can choose an eligible worker for each task. Activity can explain
  the choice and the model actually used.

### Negative

- More recipients increase exposure. Show a review of data and return paths,
  keep grants in memory and fence new calls immediately on withdrawal.
- Qualification can leave a single option. Explain omissions to the operator
  and keep ordinary same-model delegation usable.
