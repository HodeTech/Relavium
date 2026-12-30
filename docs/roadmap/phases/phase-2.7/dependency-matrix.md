# Phase 2.7 dependency matrix

> Blank template · [Workspace](README.md) · [Phase dependencies](../phase-2.7-agent-workflow-coordination.md#dependencies-and-phase-ownership) · [Delivery order](../phase-2.7-agent-workflow-coordination.md#delivery-order)

Add one row per dependency discovered by the implementing agent. Name
the consumer and the exact operation affected. Distinguish a prerequisite
for integration or rollout from a constraint on isolated work.

## Dependency template

| Dependent work | Prerequisite and owner | Required before | Evidence and status | Work still possible |
|---|---|---|---|---|
| [Package link] | [Capability, decision or prior work link] | [Specific operation and reason] | [Proof needed, inspected revision and current finding] | [Independent scope and limits] |

## Coordination template

### [Work that shares a dependency or file]

- **Participants** — [Package links and owners]
- **Shared surface** — [Contract, data, files or resources that could conflict]
- **Parallel work** — [What is independent and how conflicting edits are avoided]
- **Integration** — [Who combines the changes, required order and joint regression check]
- **Unresolved dependency** — [Blocker or cycle, resolution owner and evidence that clears it]
- **Last checked** — [Date, revision and link to updated assessment]
