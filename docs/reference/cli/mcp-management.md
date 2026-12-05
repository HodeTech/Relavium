# MCP management in the CLI

- **Status**: Proposed for [MVP-9](../../roadmap/phases/mvp-9.md).
- **Related**: [ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md), [Phase 2.6.I](../../roadmap/phases/phase-2.6-conversational-authoring.md#26i--provider--mcp-management-from-the-home), [surface language](surface-language.md).

## Entry and lifecycle

`/mcp` on the Home and in a chat opens the same local, searchable list. Each
row gives the server name, scope, transport, last checked status, connection
action and default-agent attachment state. Opening the list only reads local
state. Use the ordinary popup flow for edits and existing sheets for consent.
The [MCP transport contract](../shared-core/mcp-integration.md#mvp-9-auth-discovery-and-cancellation-proposed)
owns credential resolution, discovery and dispatch admission.

| Operator action | Result |
|---|---|
| Add or edit | Preview the exact operator config change and explain the config rewrite. Show the resolved command or destination, transport and authentication source. Show eligibility and grant changes before confirmation. A newly saved server is available to explicit configuration and testing. |
| Test connection | Make one explicit, bounded connect and tool-list check using the current scope and consent rules. Report authentication, discovery and runtime support separately. A test result supplies evidence for review. |
| Attach to default agent | Show the server, affected chat scope and selected tool names. Confirm the effective approved route and tool set through a separate action. The next safe agent boundary uses the approved set. |
| Allow use in Auto | Offer this separately for an approved network attachment after the D90/MVP-7 policy check. Explain that tools can run unattended and can send data to the shown server. |
| Disable or remove | Show the affected attachments, grants and valid references before confirmation. Stop admitting future dispatch at the restrictive change. Leave running-call outcomes and history discoverable. Removing a registration leaves key deletion to an explicit credential action. |

A project-owned entry is inspectable and testable with its proper authority.
Show its source and offer an operator-owned copy only after resolving duplicate
names and route and credential consent. Keep focus by source and stable
registration identity. On conflicting edits refresh the preview and retain the
safe input fields. Preserve focus through discovery refresh, resize and
navigation. Unavailable or blocked rows show one local repair action.

Use the existing masked input owner for new named credentials. A destructive
operation uses explicit confirmation. Keep last durable operation state visible
when the user cancels during publication. Reports and machine output contain
bounded reason codes, sanitized display labels, and timestamps. They omit raw
server payloads, tool arguments and results, credential values, and unvalidated
URLs. A project without registrations can open the management surface
immediately.

## Command parity

The MVP-9 commands extend the normal descriptor and [machine-output contract](commands.md#the---json-machine-output-contract).
Home and shell invoke the same host operations. Existing consent, explicit
ownership and pre-egress checks also apply to non-TTY calls.

| Command | Behavior |
|---|---|
| `relavium mcp list [--json]` | Local status and eligible actions. No credential resolution and no connect or spawn. |
| `relavium mcp add <name> …`, `relavium mcp edit <name> …` | Accept the typed transport fields below. `--dry-run` returns the proposed change and current writer revision. A non-TTY mutation requires that revision through `--if-revision <revision>`. |
| `relavium mcp test <name> [--json]` | An explicit bounded health and discovery check. No arbitrary tool execution. |
| `relavium mcp attach <name>`, `relavium mcp detach <name>` | Bind or withdraw the selected registration and reviewed tool set for the default agent within the selected scope. A non-TTY attachment requires an already approved exact grant. |
| `relavium mcp enable <name>`, `relavium mcp disable <name>`, `relavium mcp remove <name> [--force]` | Change or remove an operator registration after showing its scope, identity and consequence. Non-TTY mutations require the applicable revision and ownership checks. Non-TTY removal also uses `--force`. |
| `relavium mcp set-secret <name>`, `relavium mcp remove-secret <name>` | Use the isolated host custody and masked input or the existing bounded stdin convention. Removing a secret withdraws its bindings at fresh dispatch. Never accept a credential in argv. |

Add takes `--transport <stdio|http|sse|websocket>`. Stdio takes
`--command <path>`, repeatable `--arg <value>`, and repeatable
`--env-secret <variable>=<name>`. Network transports take `--url <url>`
and the network options supported by the transport boundary. Use
`--bearer-secret <name>` for a named HTTPS binding and
`--allow-local-endpoint` for an approved local route. Edit updates only
fields present and shows when a route or grant requires review. Attach and
detach take `--scope <operator|project>`. Attach also takes repeatable
`--tool <id>` in the headless entry and matches an existing operator-approved
grant. Resolve project scope against the current admitted project. A TTY
offers the same selections through the form. Unattended permission is
granted by its own TTY confirmation.

Machine output uses `schemaVersion: 1`, `action`, `status`, and a bounded
stable `reason` on refusal or failure. Include `serverId`, `scope`,
`transport`, `revision` and the applicable test or attachment outcome
where known. Mutations distinguish `draft`, `committed`, `conflict`,
`cancelled`, and `failed`. The list reports one inert record per
registration. Return exit `0` for a completed action or local read, `2`
for invalid input or a missing precondition, and `1` for a transport,
storage or outcome failure. Existing process signal conventions apply.
The descriptor owns parser, help and machine compatibility fixtures.

## Acceptance through the normal entry points

- In the Home, add and test stdio and HTTPS fixtures, attach a selected tool,
  observe its availability, edit the registration, and withdraw access.
  Check the chat and CLI paths against the same authority and state.
- Verify keyboard-only flow, small terminal and monochrome, busy or expired
  state, Escape during a test, and resize during masked input. A slow probe
  leaves the local list ready, preserves selection and displays its outcome
  without reopening a previous popup.
- Verify config conflict and file repair, keychain failure, changed destination,
  changed tool schema, stale or missing cache, and refusal before dispatch when
  a grant is missing. Measure cold discovery and a warm cache with a fixed
  delayed list response.
- Test real in-flight cancellation through an existing CLI entry and SDK
  transport. A server that continues after cancellation gives no retry or
  success inference. Report the unresolved outcome when needed.
