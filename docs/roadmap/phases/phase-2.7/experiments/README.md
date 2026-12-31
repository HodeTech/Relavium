# Phase 2.7 product experiments

**2026-12-31** · [Workspace](../README.md) · [Scope of each claim](../../phase-2.7-agent-workflow-coordination.md#qualification-by-claim) · [Glossary](../../../../glossary.md)

## Matched series

Read the [results](series-results.md) and [action plan](action-plan.md).
The [design](series.md) and [inputs](series-inputs.json) were frozen
before the first message. The [replay](series-replay.md) explains how
to check the [chat receipts](series-chats.jsonl) and
[workflow receipts](series-workflows.jsonl) offline.

## Opening pass

Can an operator see who worked, which evidence reached the decision,
what remains unverified and what another attempt will cost? Start with
the [protocols](protocols.md), [replay instructions](replay.md) and
[observations and decisions](results.md). The [inputs and actual prompts](fixtures.json)
and [sanitized receipts](observations.json) cover one exploratory pass.

| Experiment | Product boundary | Finding from the first pass |
|---|---|---|
| [1 · Incident](protocols.md#1--changing-incident) | Root choice, delegation, changed evidence | Two workers overlapped. The changed payment lacked a new independent reading |
| [2 · Repair](protocols.md#2--one-editor) | Review, single edit, independent check | 343 cases passed after one approval |
| [3 · Team](protocols.md#3--independent-advice-and-one-editor) | Two reports before the owner writes | Same patch. More calls. Blindness remains unproven in live chat |
| [4 · Context](protocols.md#4--scoped-context) | Local reads, relevance, evidence placement | All three values matched. The trace cannot certify file isolation |
| [5 · Workflow](protocols.md#5--repeatable-workflow) | Review, save, reload, change and omit | Both complete inputs ran all 11 nodes. Invalid input started none |
| [6 · Migration](protocols.md#6--effort-per-assignment) | Choice, activity, incomplete delivery, recovery | Two launch efforts observed. The operator needed two follow-ups |

The [earlier driver](../flash-diagnostic/README.md) stopped. Its
orchestration took place outside Relavium. Its costs and scores stay
separate. The previous 370-job schedule is retired. No provider
comparison, default change, acceptance claim or release follows here.
The [Home receipt hold](../qualification-results.md#home-receipt-reconciliation)
and [operator study](../operator-study.md) retain their own gates.
