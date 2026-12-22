# ADR-0249: Use one CLI child per title attempt for accounting

- **Status**: Accepted
- **Date**: 2026-12-18
- **Related**: [CLI distribution](0051-cli-distribution-thin-bundle-private-engine.md), [durable spend](0074-durable-conservative-budget-commitments.md), [deployment identity](0210-bind-each-plan-entry-to-its-selected-deployment.md), [title authority](0244-generate-chat-titles-on-the-selected-connection.md)

## Context

[Optional title requests](../roadmap/phases/mvp-12/chat-titles.md#foreground-priority)
yield to typing and foreground review. The CLI owns a synchronous SQLite
connection. A receipt belongs to the database owner that opened it. A
writer waiting on another process can delay input beyond the whole title
deadline. A request may still incur usage after its result becomes stale.

## Decision

Keep the interactive CLI responsible for the approved connection, the
last native send, cancellation and conditional publication. Give each
admitted title attempt one short-lived child of that CLI for its durable
usage receipt and all potentially blocking accounting work, including
settlement of the provider reservation. Use the running Node executable
and the same compiled entry with a fixed internal launch protocol.
Supply a minimal environment, no inherited launch options and no terminal
streams. Keep the [bundle](../reference/cli/packaging.md) closed to new
loaders and external runtime files.

The parent retains its exclusive session writer. Establish private IPC
at launch. Reject ordinary invocations of the internal entry. Open only
the original history file, without creation, migration or rebinding.
Verify its physical identity and parent directory at admission and
handoff. Fence the session against takeover for the full child lifetime, even if the
parent dies during a blocked write. Require a live parent handshake
after acquiring that protection. The child acts only as the accounting
owner for one attempt. Bind the bounded exchange to the attempt, session,
purpose and invocation. Keep the live receipt in the child throughout.
No model text, title, credentials or general database commands cross
this channel.

Keep both the provider reservation and root usage subject to the
existing spend and durability barriers. Fail fast without waiting for
locks at admission, handoff and conditional publication. Send only
after both pending records are durable and the final check of live
authority, policy, limits and deadline succeeds. A zero price cannot
establish token completeness. Require authoritative settlement of both
records before publishing a result.

On a lost preparation acknowledgement, send nothing. Retire only proven
unsent work through its owner. Preserve unresolved evidence and surface
a durability stop if the outcome of a required write is unknown. Never
infer non-delivery from a disconnect. Drain within the CLI's bounds and
join the child before releasing the session on normal exit or switch.
On parent loss the child stops admitting work and bounds its drain.
Keep the takeover fence through actual closure, even if a native write
outlasts the drain.

Keep eligibility explicit per host and adapter. The first target uses a
reviewed keyless loopback chat deployment with confirmed local execution
and an effective zero-rate basis. Recheck the actual basis and connection
at handoff. A local address alone cannot prove the absence of charges.
Other routes remain unavailable until they meet
[the title checks](../roadmap/phases/mvp-12/verification.md#title-review-controls).

A promise around a synchronous writer still blocks keyboard input.
A general worker loader would widen the package's executable boundary.
Moving the whole provider call into a second process would separate the
last send from the live cancellation signal and transport capacity.
Sharing the foreground money queue would put optional work ahead of a
review or user message.

## Consequences

### Positive

- The original host can invalidate a title synchronously while its
  receipt settles. The engine remains platform independent.
- One owner can reconcile each attempt against the root ledger and
  detect a duplicate or stale acknowledgement.

### Negative

- A process costs time and memory. Start one only for an eligible
  attempt and include startup in its deadline. Keep local editing usable
  when the host cannot qualify.
- A child can fail after the provider receives a request. Keep durable
  pending evidence, surface the accounting failure and forbid replay.
