# MCP management in the CLI

- **Status**: Source build. [Production qualification](../../roadmap/phases/mvp-7/qualification.md#exit-checklist) for built-in network MCP remains open.
- **Related**: [ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md), [ADR-0223](../../decisions/0223-separate-configuration-from-effective-access-in-the-cli.md), [surface language](surface-language.md).

## Entry and lifecycle

In Isolated mode the chat skips approved local stdio attachments before
starting a program and shows one notice. Network servers still require
their own approval. If the discovery cache contains an unexpected entry,
Relavium refuses maintenance of that inventory. It leaves unknown files in
place and requires fresh evidence for attachment.

Open `/mcp` on Home or between chat turns, or choose **MCP servers** in
[Settings](settings.md). Filter by name, source or transport across all
registrations. Use **Next page** and **Previous page** for large results.
Open a server and choose **Connection and discovery details** to inspect
its transport, last check, credential status and saved tools by scope.
Browsing and **Reload local records** read local evidence without starting
a program, connecting to a server or retrieving credential values.

From `/permissions`, press `m` to inspect or
[withdraw access](command-permissions.md#mcp-attachment-withdrawal--mvp-9).
Choose **Manage in /mcp** to test a connection, attach tools or edit a server.

Choose **Add MCP server**, select a transport and enter a distinct name
and destination. For **HTTPS server**, choose **No credential** to use
the default timeout, **Change timeout** to set it yourself or
**Named credential** to enter a Bearer reference and review the timeout. Store
the value separately with masked input. Local programs accept arguments
and environment references. Network connections to local endpoints need
explicit approval.

A saved Bearer reference still requires public HTTPS without a query or
fragment after an edit. Moving to an approved local endpoint removes the reference and keeps
the stored value. Leave the timeout blank to use the transport default or
keep the saved timeout when editing. If a paste exceeds the field limit,
Relavium keeps the previous input and shows the limit notice. Replace
credential-shaped text with its named reference in the registration.
Page through the complete destination or executable, arguments and
environment references before confirming the save. Choose
**Review connection test** when offered or **Done** to leave the server untested.

For a legacy registration with embedded credentials, edit it to use named
secret references before enabling, testing or attaching it. Its disable and
remove actions remain available.
[Commands](commands.md#mvp-9-mcp-commands) owns shell grammar and machine
output. [MCP integration](../shared-core/mcp-integration.md#mvp-9-credential-discovery-and-authority-contract)
owns credential, discovery and dispatch authority.

| Operator action | Result |
|---|---|
| Add or edit | Review the operator config rewrite, exact command or destination, transport, authentication source and affected attachments. Saving alone grants no permission to start a program or use tools. |
| Test connection | Review the full destination or resolved program and arguments. The check can send a bound credential or start a program. It lists tools without invoking them. Press `Esc` to cancel. A retry needs a new review. |
| Attach tools to built-in chat | Review the destination and scope, discover tools live and select every tool to keep. Check additions, changes and removals before confirming a fresh check and saving the selection. |
| Allow in Auto | Review eligible network tools separately. Check the recipients, potential charges and remote effects before confirming the subset. |
| Stop Auto use or Detach tools | Withdraw unattended use or end the scoped attachment. An already dispatched call may finish. |
| Disable or remove | Review affected registrations, bindings and attachments. Removal defaults to **Keep server**. Withdraw a credential separately before removal if needed. History and remembered program approvals remain. |

After an operator change, both the shell and the popup retire the old
registration's cached display data. A committed shell result can include
`cleanupPending: true` if removal could not be confirmed. Check the saved
registration before retrying. A cached tool name grants no permission.
An unresolved stdio program during `mcp attach` returns a structured
`refused` outcome with `stdio_unavailable` and exit code 2.

For a project-owned registration, **Copy to operator registration**
requires a new name and separate destination and credential review.
An add or copy focuses the new registration and clears the filter only
if it hides that registration. Cancelling keeps the search. If the
configuration changes during review, check the refreshed preview before
saving. A withdrawn project choice can leave an operator selection
visible without granting it here.

A saved Auto approval for guided Search shows as paused when the project
has turned Search off or selected another route. Stop Auto remains available.
If the model recipients or transport policy cannot be verified, check
the approval in built-in chat. Inspecting the list grants no access.

If a registration collision appears while the Home or chat is open, `/mcp`
shows the saved declarations by source and lets the operator disable or
remove an unambiguous operator registration. Edit names duplicated within one
file in that file. Disabling a registration keeps its name reserved, so a
conflict persists until a conflicting declaration is removed or renamed.
If the initial check of the default configuration prevents the Home from
opening, use the [shell repair commands](commands.md#mvp-9-mcp-commands).
For an explicitly selected alternate config, edit its conflicting declarations
in that file.

## Browse tools

Select **Tools** on a server or **View tools** after a test. The list
shows the last verifiable complete check. Check its date. If the connection
fails before listing tools, an earlier result can remain visible.
A partial listing retires older results.
If the warning says another window may still show an older check, wait
for competing changes to finish and test again. This window withholds
the affected results. An expired check needs a new test.
A missing [display index](../shared-core/mcp-integration.md#optional-discovery-display-index)
can leave only a count. Unsafe or ambiguous names are withheld.

If only the names could not be saved, **View tools** can use this check’s
names for one visit while its saved digest still matches. Leaving the
browser discards the temporary names. If the current check cannot be
verified, **Inspect last check** refers to an earlier saved observation.

Opening a connection from Search checks the selection again. If the
connection changed, press `Esc` to return and review it. A different
server is never picked for you.

Search by name or admitted ID. Choose **All**, **Attached**, **Auto**
or **Needs review** to filter the list. The counts can overlap. An Auto
selection can be paused or need review. Each network tool has its own
access state. Removing one can leave another approved.
**Saved** records your choice. **Allowed** also requires an Auto chat
that accepts the current risks, a model that supports tools and the
tool in that chat. Withheld IDs and unreadable choices show **Unknown**
and count toward **Needs review**. The **Attached** and **Auto**
filters count only confirmed choices for that action. Press `Enter` for the tool’s
identity, scope and saved state. A fresh test can also supply a short
server description and input names and types for this visit.

**Review attachment** starts a separate review when available. Browsing
can highlight a tool in the live list without selecting it. Saving an
attachment leaves an open chat’s tool list unchanged until it reloads.
Use [Refresh tools](command-permissions.md#refresh-tools) in an eligible
idle chat. New and resumed built-in chats check current access. A saved
attachment that needs review can still be withdrawn. A successful
withdrawal blocks new calls in an open chat.

## Local program approvals

Open **Local program approvals** under **This device** in `/permissions`
or under **Access** for a local program in `/mcp`. The list includes
[remembered starts](commands.md#local-mcp-servers-need-consent) even
when the registration is gone. Inspect the full declaration fingerprint.
The program label and date alone may be incomplete.

Press `Enter` for options. **Keep approval** is selected by default.
Choose **Forget approval on this device**, review the fingerprint again,
press `Enter` and confirm with `Ctrl+Y`. This affects future checks of
every matching declaration across projects. Running processes,
registrations, separate invocation flags and tool permissions remain
unchanged. If the [approval log](../shared-core/mcp-integration.md#the-grant-store)
changed or the result is uncertain, reload the approvals before acting.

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

The built-in chat can [pause commands and attached tools](command-permissions.md#when-commands-and-attached-tools-pause)
after a refusal or uncertain result. Check the outcome before sending
another instruction.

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
