# ADR-0203: A delegated worker can ask and delegate within the same boundary

- **Status**: Accepted
- **Date**: 2026-12-06
- **Deciders:** maintainer, implementation review
- **Amends:** [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) §"no questions, no recursion"
- **Related:** [ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md), [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md)

## Context

The first increment made a child structurally unable to ask a question or start another worker. That kept depth at
one and removed every consent question, but it also produced workers that hit a missing decision and could only
write it in their final text. A later parent turn might never ask, and the work was stranded. The same boundary
blocked a genuinely hierarchical job (a lead worker that splits a review into independent checks).

Direct write, command, egress and MCP tools are a different problem. A child has no durable `agent_sessions` row
and no effect identity of its own; attaching the parent's journal or an in-memory one would either collide with the
parent's turn keys or claim a durability the child does not have. That remains closed.

## Decision

**Questions are relayed, not answered by the child.** A child may use `ask_user` when its host wires a relay. The
call holds the child's turn; the host publishes a framed question to the **parent model**, which asks the person
through its own `ask_user`. The model sends the answer back with `delegation_control {action:'answer'}`. The child
receives the person's free text as its tool result. A question is data, never approval; it cannot widen a grant.
A timeout, a closing chat or a host without a relay resolves it as skipped.

**A child may delegate while depth remains.** `delegation_max_depth` defaults to 3: root → worker → its worker.
A worker below the floor receives the five child delegation tools (`list_agents`, `invoke_agent`, `delegate_task`,
`delegation_status`, `delegation_control`) but never `save_agent`, which is a reviewed filesystem write. Each child
gets a real nested `DelegationHost`; its own workers' results and questions are delivered to it at its turn
boundaries, and the root result waits until the subtree settles. The live-worker ceiling is shared across the whole
tree by `DelegationTree`, so nesting cannot multiply past `delegation_max_active`.

**The base grant stays read-only.** The child tool grant is the parent offer intersected with the read-only floor,
plus `ask_user` when the relay is wired, plus the child delegation tools when depth remains. No governed tool is
added. A child has no approval hook, notes, skills, undo, MCP connection or output store; a named governed tool it
was not granted fails closed.

**Delivery stays data.** A question frame and a result frame are marked as untrusted data. The root delivery turn
is decided as `ask` in `auto`/`accept-edits`; a child's own follow-up turns are ordinary turns in its own session.
A question or result already read through `delegation_status` is not delivered twice.

## Consequences

- A worker can get the decision it needs without the person watching every turn; the parent model owns the card and
  the answer.
- A lead worker can split work and synthesize it. Depth is a configured ceiling, not a structural one.
- The root cannot finish while its descendants are still live; a stalled descendant is bounded by the 15-minute
  worker wall clock and the tree's live-worker ceiling.
- Questions add relay turns and can wait up to ten minutes. The person can always stop the worker from the agents
  dock or `/activity`; a stop does not spend a parent turn.
- Write/exec child tools remain deferred until a child has a durable effect identity. This decision does not claim
  that read-only tools make a child harmless: its output is still untrusted text, and the parent's delivery turn is
  guarded accordingly.
- The activity surface must show a waiting question and a nested descendant, not just a flat list; that is part of
  the same increment.

> **Amended 2026-12-06 — depth counts worker levels.** The sentence "root → worker → its worker" above is the
> historical wording; the implemented contract (and [delegation-io.md](../reference/contracts/delegation-io.md))
> counts **worker levels below the root**: default 3 means root → w1 → w2 → w3, and `1` means direct workers only
> (a worker cannot delegate). A host at depth `maxDepth` receives no child delegation tools. This is a clarification
> of the same ceiling, not a change to it.

> Amended 2026-12-20: aligned the status and date labels with the ADR template. The record date and decision are unchanged.
