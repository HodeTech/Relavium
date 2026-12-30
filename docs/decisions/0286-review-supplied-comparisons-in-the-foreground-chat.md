# ADR-0286: Review supplied comparisons in the foreground chat

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0241](0241-coordinate-dynamic-workflows-in-the-root-chat.md), [ADR-0278](0278-admit-finite-read-only-review-plans.md), [ADR-0281](0281-reserve-read-only-work-through-verification.md), [ADR-0282](0282-review-child-work-and-retain-eligible-results.md), [Local operation](../product-constraints.md#local-first-in-phase-1)

## Context

An operator can supply a complete table of expected and observed
values. Local comparison gives a precise answer without a model.
Sometimes the operator also requires a fresh reading for every row.
Ordinary worker calls publish their results to the parent as they
arrive. That would spend an unbounded number of turns and make the
first local check depend on an available parent. A root with room for
one more call may lack room for the other readings.

## Decision

Offer an interactive comparison in the current foreground chat. Use
one host owner in Home and standalone chat. The operator deliberately
supplies the rows in a local control. Suppress automatic title,
history, completion, expansion and message processing for this input.
Show the deterministic comparison first. Keep ordinary chat and
unattended modes unchanged. A request for a second opinion may propose
one fresh reader per row. Require positive operator opt-in for that
operation. Name the sole proposed replacement position, its exact
trigger and extra price before admission. Record that separate choice
against the same owner, revision, source, deadline, route and consumer.
Declining it permits the initial work alone. Require a fresh Ctrl+Y
after the operator has seen each complete decision. Scope this group
decision separately from the single addressed requests in ADR-0282.
No repository setting, model output, pasted key sequence, automatic
delivery or restored activity can approve either request.

Use the [comparison contract](../reference/contracts/delegation-io.md#attended-comparison).
The root host constructs the entire fixed proposal from those rows.
Show the data, versions, current route, effort, projected cost,
bounds, roles, audience and stopping rule before consent. A fresh,
fully displayed decision covers exactly the listed independent calls.
It cannot extend an existing task grant. Use only a currently eligible
inherited route, no alternate destination or new permission. Require
Ask mode and an existing root delegation offer for the initial pilot.
Respect the actual effort ceiling. Decline task-scoped or ambiguous
assignments. Count every fresh reader on the current delegation tree.
Reusing the one-call restriction does not turn a comparison into an
independent private activity. Keep every row private to its reader and the local operator. No automatic parent
delivery, follow-up, tool, summary, workflow or peer transfer is part
of that approval. A separate model consumer requires its own approval,
capacity and proof of actual use.

Use the same child session factory, tree limit, route gate and durable
root ledger as ordinary work. Start the live model pilot with positively
priced text on a verified official route and a binding positive root
ceiling. Keep the worker limits, strict child quote and existing one-call
restriction. A missing governor, zero-price or provider-managed route
requires independent qualification. The deterministic preview remains
available.

Reserve the remaining upper bounds in the root governor including
the approved replacement and close. Include realized, conservative,
descendant and in-flight exposure. Preserve direct-launch headroom
even if unrelated foreground work races the last claim. Exchange each
hold once for its own physical admission in the same atomic operation.
Retire unused holds on refusal, stop, expiry or completion. Reconcile
known and uncertain effects against their original durable receipts.
Display quotes separately from actual charges.

Acquire each live slot on the originating delegation tree and keep it
until host release. Share a process-local request window across chats.
Where account quota identity is unavailable, bound the entire verified
official provider conservatively. Never infer separate quotas from
model labels. Retain any stricter transport gate and the original
deadline. Keep permits through transport teardown. Hold on ambiguous
pressure. There is no cross-process guarantee. Recheck the exact
route and current account, price, effort, dispatch authority, timing and headroom at use. Fence
new spending on uncertainty. Never issue a speculative retry.

The host joins the bounded observations locally while the root model is
idle. Validate every result against the original inputs independently.
Only a confirmed omission with a known outcome may trigger the exact
replacement under [ADR-0281](0281-reserve-read-only-work-through-verification.md).
Keep all other gaps and conflicting results visible. Do not treat a
process exit, an acknowledgement or an inspection as proof of correct
use. Keep a responsive status view, spending hold and explicit stop.
Closing the detail view leaves work running. Retire live evidence
on withdrawal, chat closure or expiry. Preserve mandatory
charges and their lineage. A recoverable operation requires separate
storage consent and qualification under ADR-0282.

Keep the pilot off by default. Apply the [rollout gates](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#rollout-and-rollback)
independently by route, scale and capability. Refuse unsupported work
before allocating any session. A gated trial may exercise the real chat
drivers and simulated transport without enabling public admission.

We considered a model tool accepting arbitrary instructions for an
entire group. It could hide changed recipients and multiply the scope
of an ordinary turn. Repeated manual launches would lose the common
reservation and repair decision. A deterministic root proposal keeps
the full input and ordering available for independent verification.

## Consequences

### Positive

An operator can compare supplied values without paying for new work
and can inspect individual disagreements while other readings continue.
A late or duplicate reply cannot substitute for a required observation.

### Negative

This profile cannot review a worktree or a live feed. Label the supplied
version and refuse a stronger conclusion. A complete reservation may
hold an otherwise affordable subset. Show the limiting resource and
allow a fresh review of a smaller request. The live profile loses its
results at exit. Warn before closing and preserve the cost record.
