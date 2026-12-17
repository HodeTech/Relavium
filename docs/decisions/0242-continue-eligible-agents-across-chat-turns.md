# ADR-0242: Continue eligible agents across chat turns

- **Status**: Accepted
- **Date**: 2026-12-17
- **Related**: [child sessions](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [worker limits](0202-delegation-limits-and-budgets-are-operator-controls.md), [child authority](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [send once](0211-send-once-and-recover-by-operation-outcome.md), [accounting](0214-delegated-attempts-use-the-root-chat-ledger.md), [result reuse](0222-inspect-delegated-work-and-recover-without-replay.md), [model selection](0240-select-live-models-for-specialists-and-workflow-nodes.md), [dynamic workflow](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [local-first design](../standards/architectural-principles.md#3-local-first-by-default), [privacy in local execution](../product-constraints.md#privacy-is-a-permanently-supported-mode-not-the-universal-headline)

## Context

A user may ask the same reviewer to check a fix several messages later.
A second independent opinion calls for a fresh reviewer. The
[controlled comparison](../analysis/dynamic-workflows-2026-12-17.md#what-survives-a-completed-task)
shows that direct workers can already reopen with prior conversation
while invoking the same agent definition in two workflow nodes starts
two separate conversations. A live context, a settled job and a usable
report need separate lifetimes.

## Decision

Let the immediate parent choose an eligible existing agent, a new agent
with a permitted handoff or an independent fresh agent. Apply this to
chat workers and root-managed dynamic workflow agents in the same open
chat. Give explicit user intent precedence. Require positive identity
and a compatible task before reusing history. Do not infer identity from
a name, model or role. Do not give a nested worker's parentage to the
root. Discovery is bounded, read-only and non-consuming.

Keep successful, idle conversation state under a bounded, revocable
chat-local owner. Release active capacity at settlement. Continue on the
same verified deployment and effective role within the original grant
ceiling and current permissions. Recheck the whole retained context and
new input for allowed receivers. Bind every request to the current
assignment and decision. Never retain a launch grant, private reasoning
or a provider replay token as memory. Fresh independent work excludes
the first agent's claims and summaries.

Serialize turns per agent. Preserve completed reports by revision within
the retention bounds. A continuation is a new assignment with its own
attempts, checks and costs. While a dynamic run is active, admit it by
plan revision inside the original deadline and budget. After closure,
a later operator request can authorize a **new linked assignment** for
the same retained agent. The old run and its handle stay terminal.
Recheck the original workflow execution profile. No conversion to a
more privileged chat worker, retry of uncertain work or restoration of
old authority. An eligible result attachment remains a separate action
under ADR-0222.

Clear live state on disposal or restart. Label absence and offer fresh
work where appropriate. Keep existing static workflow semantics, durable
history, checkpoint ownership and export rules. Broader durable child
recovery remains with Phase 2.6.N.

Always restarting wastes useful context. Always continuing undermines
independence and can leak earlier evidence. Persisting every session by
default would enlarge the private history and require separate recovery
and retention decisions. Selective live reuse meets the immediate need.

## Consequences

### Positive

- A user can return to the specialist who knows a problem, ask for an
  independent check or deliberately hand a summary to another agent.
- A later failure leaves earlier accepted findings attributable to
  their original work. An existing result can be read without a model call.

### Negative

- History can be stale, compressed or unavailable. [Unit 3J](../roadmap/phases/mvp-12/agent-continuity.md)
  requires visible context state, freshness checks and honest alternatives.
- Idle sessions consume memory. Bound the retained set, declare eviction
  and test cleanup separately from the active worker ceiling.
- Continuation can incur charges. Reconcile attempts on the original
  accounting lineage and prevent a new assignment from resetting a limit.
