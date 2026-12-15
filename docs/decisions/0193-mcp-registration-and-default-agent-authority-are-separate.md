# ADR-0193: MCP registration and default-agent authority are separate

- **Status**: Accepted on 2026-12-07. Network activation for the built-in chat agent is gated below.
- **Date**: 2026-12-05
- **D64 tier**: Rigor with a separate security sitting for custody, egress, config publication, consent, cache ingress and revocation.
- **Amends**: [ADR-0052](0052-inbound-mcp-client-package-lifecycle-registration.md) §§3, 5 and 6, [ADR-0063](0063-cli-config-write-contract.md) §§1–4, [ADR-0084](0084-consent-before-a-local-mcp-spawn.md) §§5 and 8, [ADR-0088](0088-the-mcp-boundary-is-hostile.md) §10, [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §§4–5, and [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md) for CLI MCP management. [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §§1 and 3 retain their baseline until the network activation gate closes.
- **Related**: [Keychain custody](0006-os-keychain-for-api-keys.md), [MCP SDK](0034-mcp-client-sdk-dependency.md), [validated transport](0053-mcp-network-transport-egress-security.md), [denied tool calls](0117-a-denied-tool-call-returns-to-the-model.md), [typed operator state](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md), [header custody](0108-provider-headers-stay-gated-until-keychain-custody.md), [Home](0122-the-home-is-the-interactive-product.md), [permissions browser](0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md), [popup rules](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [product constraints](../product-constraints.md), [principles](../standards/architectural-principles.md), [MVP-9](../roadmap/phases/mvp-9.md), [Phase 2.6.I](../roadmap/phases/phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home).

## Context

The CLI reads MCP registrations for authored agents. The built-in chat agent
currently has no automatic attachment from those registrations. This decision
covers management, config publication, credential use, discovery evidence and
tool authority. Local stdio spawn, network connection, sending a credential,
granting tools and unattended use each require their own proof. A remote
operation can have an effect before cancellation reaches the server.

## Decision

### 1. Management and configuration

Use the same host operations from Home, chat and shell. Management writes the
verified operator-global configuration through a closed prepared writer.
An operator can confirm a local preview or supply its exact revision for an
eligible scripted change. Project registrations retain their authored source.
Copying one creates a distinct proposal with its own name and review. Follow
the [config publication contract](../reference/contracts/config-spec.md#mcp-registration-writes--mvp-9)
and [management interaction](../reference/cli/mcp-management.md).

### 2. Connection consent and credential custody

A saved registration records how to reach a server. Testing and tool attachment
are separate actions. Preserve local spawn consent under ADR-0084. A changed
command, arguments or environment follows the new fingerprint review.

Use a typed Bearer reference over the existing validated HTTPS transport.
An operator-approved binding names the exact registration, destination and
credential revision. The trusted host resolves a value from the isolated
MCP keychain namespace at the authorized request boundary. A project entry may
propose a binding. It needs its own local destination approval and credential
provisioning before any secret can be sent. Adopt the custody obligations of
ADR-0108. The [credential reference](../reference/desktop/keychain-and-secrets.md#mcp-network-bearer-custody--mvp-9)
and [transport contract](../reference/shared-core/mcp-integration.md#mvp-9-credential-discovery-and-authority-contract)
own the syntax, lifecycle and permitted wire behavior.

### 3. Explicit authority for the built-in chat agent

Store attachments, their separate unattended decisions and revocations in a
private, machine-local operator authority database. Project scope identifies
the admitted canonical project root inside that store. Use revisioned records
and retain withdrawn decisions for repair and audit. A config file, discovery
result or tool alias carries no authority. There is one live admission check
for dynamic tools, `mcp_call` and aliases. The
[authority lifecycle](../reference/shared-core/mcp-integration.md#built-in-chat-agent-attachments)
owns scope, changes, invalidation and in-flight boundaries.

Existing registrations appear in management as attachable proposals. Offer
an explicit attachment review to connect them to the built-in chat agent.
An explicitly selected authored agent continues to use its own authored tool
set and existing transport and tool policy. Its artifacts cannot attach tools
to the built-in chat agent or authorize a network credential. This distinction
preserves deliberate authored behavior while requiring a positive operator
decision when expanding the built-in grant.

### 4. Cache and cancellation

Keep bounded normalized discovery evidence in a separate private cache.
Reapply schema admission and sanitization on write and read. Live initialization
and an admitted discovery result still ground a new immutable registry.
A cache hit can populate a local preview without connecting. Initial
connection and consent retain their current lifecycle. Lazy connection stays
deferred. A changed schema invalidates its attachment and unattended decision.
Use the existing SDK cancellation and ambiguous-outcome rules. See the
[cache and cancellation contracts](../reference/shared-core/mcp-integration.md#discovery-cache-and-registry-boundaries).

### 5. D90 network activation gate

This decision answers the [D90 revisit trigger](../roadmap/current.md#wave-gating-decisions)
with a conditional rollout floor for new built-in network authority. Activate only
after the maintainer closes the MVP-7/D90 network-policy review and records
the governing decision. Apply any stronger rule in that decision. While the
gate is open, local management, controlled qualification and separately
authorized existing execution can proceed. The built-in chat agent has no
network MCP attachment available for execution in any mode.

After activation, interactive `auto` requires an exact current attachment
and a separate TTY-approved unattended decision for the selected network
tools. Without the latter, exclude the tools from the Auto request and
return a fixed unavailable outcome for a stale invocation. The global Auto
acceptance, the reviewer, registration, and the `-p` acceptance flag supply
no unattended tool decision. Preserve the existing one-shot restriction.
Applicable Ask and Accept Edits policy continues to evaluate individual calls.
Use the [mode and withdrawal contract](../reference/shared-core/mcp-integration.md#built-in-chat-agent-attachments).

A registration-as-grant would let an imported declaration expand the built-in
agent's tool set. Asking about each unattended call would defeat an explicitly
bounded standing approval. A scoped attachment keeps the operator's intent
visible and revocable. Local file-based consent remains the proven mechanism
for the independent stdio spawn decision. The machine-local authority store
supports atomic revision checks and revocation across management surfaces.

## Landing obligations

- Land the closed writer, typed schema, secret-free projection and CLI parity
  through the [command contract](../reference/cli/commands.md#mvp-9-mcp-commands)
  and [normal-entry acceptance](../reference/cli/mcp-management.md#acceptance-through-the-normal-entry-points).
- Keep the [MVP-A21 scope](../roadmap/phases/phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home),
  [D90 security position](../standards/security-review.md), and
  [MVP-9 gates](../roadmap/phases/mvp-9.md#decisions-and-release-gates) synchronized.
  Before network activation, pin the accepted policy in the command/permissions
  and chat contracts. Update the Auto risk and mode copy, bump
  `AUTO_RISKS_VERSION` for the new unattended capability, and qualify
  withdrawal against already prepared registries. If built-in tool declarations
  or the prompt change, update and test `RECOGNISED_BUILT_IN_DEFINITIONS`.
- Complete the two independent review rounds and the separate D64 sitting
  before acceptance of each implementation increment. Exercise the SDK and live
  host boundary with synthetic credentials and controlled servers.

## Consequences

### Positive

- The operator can inspect a connection, approve exact tools and withdraw
  unattended access through the same controls across surfaces.
- A cache can accelerate local management while live authority controls dispatch.
- Authored registrations retain their source and the existing stdio consent flow.

### Negative

- An attachment and unattended approval are additional actions. The forms
  group tool selection, retain reviewed inputs and avoid repeated setup prompts.
- Withdrawing authority can leave a tool visible in an existing request until
  the next safe agent boundary. The immediate dispatch check returns a fixed
  refusal if the model tries that tool.
- The cache adds a persistent untrusted-content surface. Revalidate each read,
  bound retention, discard corrupt entries and make refresh available.
- Remote calls can outlive local cancellation. Preserve typed uncertainty
  for outcome inspection and suppress automatic replay when effects are possible.

> Amended 2026-12-14 by [ADR-0223](0223-separate-configuration-from-effective-access-in-the-cli.md). MVP-12 adds a separate bounded display index for admitted tool identities alongside the digest-only discovery record. No display record authorizes use. The change is planned, pending implementation.
