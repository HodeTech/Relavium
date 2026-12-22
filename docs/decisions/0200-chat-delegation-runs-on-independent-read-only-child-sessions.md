# ADR-0200: Chat delegation runs on independent read-only child sessions

- **Status**: Accepted, amended by [ADR-0202](0202-delegation-limits-and-budgets-are-operator-controls.md) and [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), amended for worker costs by [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md)
- **Date**: 2026-12-05
- **Amended**: 2026-12-06 — the read-only base, the no-question/no-recursion boundary, the five-worker
  constant and the one-tenth child cap are refined by ADR-0202 and ADR-0203. The independent-child and
  result-as-data decisions stand.
- **Related**: [ADR-0024](0024-agent-first-entry-point-agentsession.md), [ADR-0036](0036-run-loop-substrate-event-bus-and-execution-host.md), [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0201](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md)

## Context

Phase 2.6.N makes a chat session able to start a **catalog-resolved** agent beside itself: independent start,
explicit waiting, steering, recovery and result delivery. The [child execution analysis](../analysis/chat-child-execution-2026-12-04.md)
records the product behavior. The engine already has everything a child needs — `AgentSession`, the shared
turn core, the tool registry, the event bus and the approval floor — but no host ever wires `invoke_agent`,
and [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) deliberately
bounded an originating chat to one user-owned activity.

The first increment must make the common case real: a main model reviewing a change delegates separable,
read-only research to several workers, keeps working, receives their results without the person typing, and
the person can see the workers in `/activity`. It must not widen a grant, ask for an approval from a background
context, or create a second durable session model before the lineage schema is settled.

## Decision

A chat-owned **delegation host** starts each worker as a second `AgentSession` in the same process, with its own
session id, event sink, turn policy, cost and cancellation identity. This **amends only the "one user-owned
activity at a time; no background child session" clause of ADR-0194**; the rest of that ADR remains in force,
and a workflow launch from chat remains an operator-confirmed `/run` action.

- **Independent start.** `invoke_agent` (catalog) and `delegate_task` (ephemeral) validate, clamp and submit a
  child, then return a receipt immediately. The parent's ordered tool loop is not held. A launch acceptance
  can precede the child's build.
- **Read-only first.** Every child grant is the intersection of the parent's **offered** tools and
  `DELEGABLE_READ_TOOLS`. A child is built with no ask-user delegate, approval hook, checkpoint, notes, skills,
  undo, MCP connection, output store or delegation delegates. It therefore cannot ask, approve, widen or
  recurse. Depth is one by construction; the engine's fixed three-level ceiling is for the full workstream.
- **Five live workers.** `DELEGATION_MAX_ACTIVE` is 5, enforced at launch. 2.6.N's original "one active child"
  was a foundation bound; the read-only clamp makes sibling fan-out safe to admit now. The workflow host keeps
  its separate one-leg policy.
- **Results are host-delivered data.** A settled result is framed and sent to the parent model as a user-role
  message at the next safe boundary (or immediately when idle), batched up to eight. It is never a user row in
  the transcript; the transcript gets a notice and the durable message carries the frame. A failure or stop is
  delivered with its disposition. A result the model already read through `delegation_status` is not delivered
  again.
- **The Home's `/activity` owns observation.** The existing popup gains worker rows, a detail/result step and a
  stop action. Steering is through the parent model or `delegation_control`; the popup does not start work.
- **No durable child ledger yet.** A worker has no `agent_sessions` row, transcript, checkpoint or private
  artifact store. The parent's session is the durable record. Cost is visible per worker and a per-child cap
  (parent cap / 10) applies, but child cost is not folded into the parent's `cost:updated`/`/cost` total.
- **No child questions or approvals.** A worker that needs a decision says so in its result; the parent model
  asks with `ask_user` on the next turn. Routing a background request into the owning chat is deferred.
- **The catalog is the only trusted source.** A model cannot name an arbitrary agent path. `invoke_agent`
  resolves a project catalog id; an unknown id is a typed refusal that lists what exists. Ephemeral specialists
  are the structured path of [ADR-0201](0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md).

Considered alternatives: a blocking in-turn tool call (rejected: no independence or observation), reusing
`RunHost` (rejected: it hosts workflow legs, not `AgentSession`s), persisting child sessions immediately
(rejected for this increment: a lineage/DB design is its own decision and no acceptance scenario requires it
yet), and write/exec delegation (rejected until the approval routing and a dedicated security review exist).

## Consequences

### Positive

- The main model can turn a large review into parallel read-only work without a custom workflow or prompt
  engineering, and the person sees the work in one place.
- The child is an ordinary `AgentSession`, so streaming, retries, tools, budget and cancellation reuse the
  audited turn core rather than a second executor.
- The read-only clamp and the absent delegates make the blast radius small: no new consent path, no egress, no
  writes and no recursion.

### Negative

- A worker's state is process-local: a restart loses live children and any undelivered result. The parent's
  durable transcript keeps what was delivered. Recovery, lineage events and a private artifact store are still
  owed by 2.6.N.
- Child questions, approvals and write tools are not available; a task that needs them must be asked for in the
  parent turn.
- Child spend is not part of the parent's cost total, and the per-child cap is an approximate share rather than
  one shared governor.
- The Home picker cannot be opened during a parent turn (the existing popup gate); the result delivery is the
  primary signal while work runs.

> Amended 2026-12-14 by [ADR-0222](0222-inspect-delegated-work-and-recover-without-replay.md). MVP-12 adds bounded operator inspection and lineage summaries. The model still sees direct children only, and execution remains read-only. The change is planned, pending implementation.

> Refined 2026-12-18 by [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md). The host binds each retained worker return to its origin and audience before batching. Its user role in a provider request grants no authority to reuse it.
