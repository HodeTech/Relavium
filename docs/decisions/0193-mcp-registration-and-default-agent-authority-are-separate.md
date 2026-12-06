# ADR-0193: MCP registration and default-agent authority are separate

- **Status**: Proposed
- **Date**: 2026-12-05
- **Related**: [ADR-0052](0052-inbound-mcp-client-package-lifecycle-registration.md), [ADR-0053](0053-mcp-network-transport-egress-security.md), [ADR-0063](0063-cli-config-write-contract.md), [ADR-0084](0084-consent-before-a-local-mcp-spawn.md), [ADR-0088](0088-the-mcp-boundary-is-hostile.md), [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [MVP-9](../roadmap/phases/mvp-9.md).

## Context

The CLI reads MCP registrations and resolves agent references, but the Home
has no complete management flow. Managing a server adds three independent
authority boundaries: configuration writes, credential use at a network
destination, and tool access by the built-in agent. The cross-invocation
discovery cache must preserve those boundaries. An already running remote
tool may have produced an effect before the operator cancels it.

## Decision

Use the same host operations in the Home, chat and the shell. Extend the
closed typed writer from ADR-0063 for operator-global registrations with
explicit target, revision checks and the existing publication semantics.
Existing authored project entries remain readable and use their original
ownership. Registration, connection testing, granting tools to the built-in
agent, and accepting unattended network tool use are separate operator
actions.

Retain local stdio consent under ADR-0084. Introduce named Bearer
references for validated HTTPS MCP routes. The CLI resolves a route-bound
reference from OS keychain custody immediately before sending it through the
host-owned transport. Keep the existing network transport boundaries and
authoritative policy for connection failure, cancellation, and ambiguous
effects. Cache normalized discovery evidence under the operator home and
revalidate connection, credential, and grants at use.

For the D90 review of this new built-in-agent capability, propose that
network MCP tools require a scoped grant for the exact approved server and
selected tools, with separate explicit permission for unattended use in
`auto`. A global acceptance of `auto` risks cannot supply this permission.
Apply the effective MVP-7 network policy if it adds a stronger requirement.
Reconcile the two decisions before network MCP tools enter the built-in
registry. Preserve the established policy for separately authored agents.

Considered treating a saved registration as a grant, asking on every call,
and scoped tool admission. A saved registration can come from a project
file and provides no proof of operator intent. A prompt on every admitted
call would duplicate a precise standing approval. Scoped admission gives
the operator an explicit choice with visible review and withdrawal.
The [MCP management reference](../reference/cli/mcp-management.md) owns the
interaction contract and links the transport, cache and authority rules.

## Consequences

### Positive

- Home and shell expose the same useful management operations.
- Cached discovery reduces repeated startup work while the live connection
  and operator grant retain execution authority.

### Negative

- Route, credential, or tool-schema changes can require fresh review. Keep
  the existing grant and current connection state visible with the repair.
- A cancelled network call may need outcome inspection. Preserve a typed
  result and the existing effect policy through cancellation and replay.
