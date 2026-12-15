# MCP management in the CLI

- **Status**: Local management implemented on `development` under [MVP-9](../../roadmap/phases/mvp-9.md). MVP-7/D90 governs built-in network activation.
- **Related**: [ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md), [Phase 2.6.I](../../roadmap/phases/phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home), [surface language](surface-language.md).

## Entry and lifecycle

`/mcp` in Home and chat opens the same searchable local list. Each row shows
name, source and scope, transport, last checked status, credential state,
attachment state and unattended permission. Opening the list reads local
records and returns without connecting, spawning or resolving a credential.
Large lists show **Next page** and **Previous page** when more registrations
are available. Filtering applies to the page on screen.
Choose **Add MCP server**, select a transport, and enter the registration
name and destination in the labeled fields. Local programs accept arguments
and environment references. Network connections to local endpoints ask for
explicit approval. For public HTTPS, enter a Bearer credential name when
needed and use masked input to store its value separately. A saved Bearer
reference still requires public HTTPS without a query or fragment after an
edit. Moving to an approved local endpoint removes the reference and keeps
the stored value. Leave the timeout blank to use the transport default or
keep the saved timeout when editing. If a paste exceeds the field limit,
Relavium keeps the previous input and shows the limit notice. Replace
credential-shaped text with its named reference in the registration.
Page through the complete destination or executable, arguments and
environment references before confirming the save.

For a legacy registration with embedded credentials, edit it to use named
secret references before enabling, testing or attaching it. Its disable and
remove actions remain available.
[Commands](commands.md#mvp-9-mcp-commands) owns shell grammar and machine
output. [MCP integration](../shared-core/mcp-integration.md#mvp-9-credential-discovery-and-authority-contract)
owns credential, discovery and dispatch authority.

| Operator action | Result |
|---|---|
| Add or edit | Preview the operator config change and disclose TOML reserialization. Show the exact command or destination, transport and auth source. Separate the save and any later spawn, credential or tool consent. Show affected bindings or attachments before confirmation. |
| Test connection | Review the full saved network URL or resolved local program and its arguments before one explicit bounded connection and discovery check. Report authentication, discovery and runtime support separately. A successful test supplies evidence for review. |
| Attach to built-in chat agent | Show source, scope, exact approved destination or stdio proof and the chosen tools. Confirm separately. Use the current approval at the next safe agent boundary. Show gated state for a network attachment that is awaiting policy activation. |
| Allow use in Auto | Offer a separate TTY confirmation after the network-policy gate. Show the approved tools, destination and possible unattended data transfer. |
| Withdraw | Show what will end. Offer separate actions to withdraw unattended use or detach the whole tool set. Home and chat expose the same current decisions in the MCP section of `/permissions`. |
| Disable or remove | Show affected references, bindings and attachments. Fence new calls at the restrictive change. Preserve the running-call outcome and history. Key deletion is an explicit credential action. |

Show the actual source of a project-owned registration. Offer an
operator-owned copy with a new name and separate destination/credential
review. Keep focus by source and stable registration identity. On conflict,
refresh the preview and preserve safe inputs. A successful add or copy
focuses the new registration and clears a filter only when it hides that
registration. Cancel preserves the search. For a local program, connection
details list saved tool IDs by scope and identify the effective choice.
A withdrawn project choice can leave an operator selection visible without
granting it in the project. On discovery refresh, resize
or navigation, keep the selected row. Show one local repair action for each
blocked row and keep management available with an empty catalog.

Use the existing masked input owner for credentials. Confirm destructive
actions. If the operator cancels while publication is in progress, report
the last durable outcome. Sanitize display text and omit raw payloads,
tool arguments and results, secret values and unvalidated URLs. The
[canonical permissions view](command-permissions.md) owns the management
popup framework.

A saved Auto approval for guided Search shows as paused when the project
has turned Search off or selected another route. Stop Auto remains available.
If the model recipients or transport policy cannot be verified, the saved
approval needs review. The management view never grants access.

Select a registration to inspect its connection, credential and discovery
status, run a bounded test, or review its attachments. The list keeps the
last complete local discovery through a failed or partial test. Manage
credentials with masked input and review exact tool selections in `/mcp`
or through the interactive shell commands. In `/mcp`, review the local
program and scope, select tools from the live listing, and confirm a fresh
check before publishing the attachment. The MCP permissions view uses the same scoped
revision for a withdrawal as the shell. A saved attachment remains available
for withdrawal when its current proof needs review. A successful withdrawal fences
new calls in an open chat. Fresh and resumed built-in chats verify the
current local decisions when establishing their live tool registry.

If a registration collision appears while the Home or chat is open, `/mcp`
shows the saved declarations by source and lets the operator disable or
remove an unambiguous operator registration. Edit names duplicated within one
file in that file. Disabling a registration keeps its name reserved, so a
conflict persists until a conflicting declaration is removed or renamed.
If the initial check of the default configuration prevents the Home from
opening, use the [shell repair commands](commands.md#mvp-9-mcp-commands).
For an explicitly selected alternate config, edit its conflicting declarations
in that file.

## Network attachments in chat

The [standard development build](../../roadmap/phases/mvp-7/results.md)
supports network attachments for the built-in chat agent on an interactive
terminal. Production qualification remains open. Supplying `--config`
disables these attachments, built-in page reads and anonymous, keyed
and guided search. [Authored HTTP](chat-session.md#authored-http-review)
has a separate review path. The supported public HTTPS transports
include Streamable HTTP and SSE with an optional
operator-managed Bearer credential. Local HTTP, SSE and WebSocket use
no Bearer credential. Existing registration management,
local stdio and independently authored servers retain their own rules.

For an eligible registration, review the destination, scope and live
tool list. Approve only the tools needed. The attachment is distinct
from an operator registration, a successful connection check and the
separate **Auto** subset. That subset can include tools that change
remote data. A new tool or a changed input schema needs fresh review.
An explicit project withdrawal prevents fallback to wider operator
access. A saved local approval cannot authorize a transport change.

A [shell attachment](commands.md#mvp-9-mcp-commands) uses the installed
interactive profile for discovery and review. A local list alone cannot
verify live model recipients. Treat `unverified` as a saved decision
that needs a current check. Review Auto separately in the interactive
management surface.

A previously selected [guided search](chat-session.md#interactive-web-access) uses a dedicated
attachment and project choice. It exposes a single phrase input and
uses the reviewed server tool. A server excerpt is not a page read.
Detach the attachment or revoke only its Auto permission from
`/permissions`. Neither action deletes a separately stored credential.
The default account-free search has its own short-lived client and never
borrows a registration. Turn it off in **Web access** for the project.

## Acceptance through the normal entry points

- In the Home, add and test stdio and HTTPS fixtures, select and attach one
  tool, reopen chat, revise the registration, and withdraw through
  `/permissions`. Verify shell parity, cross-project isolation, new-name
  copy and no implicit tool grant from existing or imported registrations.
- Exercise effective name and tool namespace collisions, a changed stdio
  fingerprint, a missing/locked keychain, fresh provisioning after endpoint
  change, rotation, disable/re-enable and withdrawal. Search every public
  output, config and event projection for the fixture secrets. Attempt to
  use provider, search-provider or stdio custody through the network path and
  verify refusal before header construction.
- Exercise first headless add against an absent target and an existing
  config, wrong revision, concurrent writer, guarded removal and the
  distinction between pre-publication cancellation and a committed write.
- On a closed profile, verify the built-in chat agent cannot attach or
  use a network tool. On an eligible profile, separately exercise no
  attachment, missing unattended permission, global Auto acceptance alone,
  stale registry, alias and `mcp_call` paths. Withdraw unattended permission
  mid-session and show the next applicable boundary. An already dispatched
  effect keeps its own outcome.
- Verify keyboard-only use, small terminal and monochrome, expired approval,
  resize during masked input and Escape during a slow test. Keep the local
  list responsive with a stable selection. Measure cold and warm local
  first paint and live discovery separately.
- Exercise a corrupt/expired cache, wrong protocol or credential revision,
  schema change within TTL and notification. No partial response authorizes
  a tool. Prove pre-dispatch cancellation and ambiguous in-flight outcomes
  through the existing SDK transport with an isolated controlled server.
