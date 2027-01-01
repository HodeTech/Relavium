# ADR-0289: Deliver one reviewed fact to named readers

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0245](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [ADR-0279](0279-scope-live-assignment-guidance-and-facts.md), [ADR-0281](0281-reserve-read-only-work-through-verification.md), [Local operation](../product-constraints.md#local-first-in-phase-1)

## Context

Two specialists may need the same measurement. Waiting for the root to
repeat it delays both. Sharing every conversation exposes unrelated
material. Repeating a single mistaken observation can also hide a contrary
measurement. The [directed
exchange](../analysis/agent-workflow-improvement/directed-communication-2026-12-29.md#a-concrete-exchange)
needs independent checks of who may see a fact and what that fact can
establish.

## Decision

Keep independent reads as the default. Add a separately gated, read-only,
one-hop channel within a single live group. Enable only reviewed fields
from independently shareable original observations. Make a separate
decision for each exact publisher, recipient, purpose and set of fields.
Each must already be eligible for the source, operation and intended use.
A shared role, an earlier grant to a parent, a successful read or an
agent's request supplies no authority to transfer. A blind assignment has
no peer edge. Isolate it before selection and withhold the verdict until
commitment.

Use the [addressed exchange
contract](../reference/contracts/delegation-io.md#addressed-observations).
The host owns the eligible edges, sequence, bounded queues and receipts.
Resolve a request by capability without listing private sessions. Keep the
issuer's complete restrictions on the approved projection and every
derivative. Prefer a local reference. Permit a checked structured
observation only on an exact, admitted handoff. Verify the owner's
authority and the receiving audience again at issue, projection, physical
send and use. Do not forward received data, free text, a private answer,
assignment guidance, a working record, a chat-only receipt or an effect
request. Ordinary delegation and operator questions keep their existing
return and relay paths. Challenges and clarification requests can ask for
an original check. They confer no new edge or authority to respond. An
independently permitted correlated reply must leave the dependency and
wait graph acyclic.

Keep the observed value, verification method, independent origins, dissent
and decision outcome distinct. An accepted scoped rule requires a named
owner, original evidence, a counterexample and tests. Bind each
application and verification to its version and actual consumer. Require
independent checks for a high-impact premise. Agreement, repetition and
delivery alone cannot close an obligation. Invalidate affected conclusions
before releasing a correction. A blocked reader remains stale. Record
prior exposure without claiming to recall an earlier input. On withdrawal
prevent any further use and discard the affected projections. Close all
edges with the host. Do not persist a peer conversation or grant.

We considered a shared transcript and a mandatory manager relay. The first
makes blind work and revocation difficult to enforce. The second makes
unrelated work wait for a model. Pre-authorized directed observations
permit a bounded comparison with both private revision and fresh
independent work.

## Consequences

### Positive

An unavailable parent cannot block an approved delivery. One correction
can reopen the exact affected conclusions. A dissenting independent
observation remains visible regardless of vote count.

### Negative

The index and independent checks consume resources. Reserve them before
admission. Keep a small audience, require separate review before widening
it and withhold any exchange policy that lacks matched evidence on the
same workload. A downstream conclusion may remain open when the corrected
observation cannot be delivered.
