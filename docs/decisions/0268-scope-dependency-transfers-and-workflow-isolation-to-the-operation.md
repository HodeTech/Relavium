# ADR-0268: Scope dependency transfers and workflow isolation to the operation

- **Status**: Accepted
- **Date**: 2026-12-22
- **Amends**: [ADR-0029](0029-tool-policy-hardening.md), [ADR-0084](0084-consent-before-a-local-mcp-spawn.md), [ADR-0267](0267-run-project-tools-in-a-disposable-offline-linux-environment.md)
- **Related**: [Local MCP consent](0084-consent-before-a-local-mcp-spawn.md), [Workflow grants](0029-tool-policy-hardening.md), [command isolation](0266-separate-command-isolation-from-approval.md), [offline tools](0267-run-project-tools-in-a-disposable-offline-linux-environment.md)

> Amended 2026-12-23: The amendment list above records the workflow, local program
> and offline transfer decisions refined by this scope.

## Context

Projects can need packages before a private test. Giving a project script
network access exposes all its inputs and the operator's network. A chat
may also launch a local service or start a workflow with a different set of
agents. Their privileges and results must stay attributable to each action.

## Decision

Keep the Linux job offline. Add an explicit package preparation operation
in the active chat for an enrolled offline project. A local operator can
review the project, lockfile, exact package names and versions, HTTPS
destination, program, time and byte limits. Warn that names and versions
leave the machine. One deliberate confirmation authorizes only this bounded
batch of at most 32 canonical tarball GETs to the public npm registry on port 443. Use the shared
validated egress transport. Do not forward credentials, follow redirects,
retry failed transfers or accept arbitrary URLs. Compare each body with
its lockfile integrity before use. This confirms a match with the reviewed
project. It cannot establish package safety. Refuse ambiguous, unreachable or
unsupported lock entries, source types and installer settings before DNS.
Check approval again at the connection boundary after resolution. Allow
only HTTP 200 with identity encoding. Bound each transfer and the combined
payload. Show partial contact separately from success. Treat scripts and packages as untrusted.

A root-managed JSON policy at `/etc/relavium/offline-tools.json` can
disable package preparation or name the one supported registry. Check
the trusted directory, owner, file version and permissions. Absence leaves
the explicit review available. No repository or config can bypass a denial. Check the policy,
project grant, inputs, review lifetime and cancellation before each request
and before use. A change invalidates outstanding approval. An unreadable
or invalid policy blocks downloads. A request already sent cannot be
withdrawn. Keep verified bytes only in this chat host for one matching
private command approved by exact argument list. Bind to the workspace,
image, socket, actor, grant revision and all reviewed content. Consume
atomically before asynchronous launch work even on failure. Expire them and discard on closure. Do not transfer this
authority to workflows, other agents, remote services or later chats.
Install with a frozen lockfile, a fixed image pnpm, clean temporary store,
no lifecycle scripts and only these bytes
served on the job's private loopback. Retire the service before executing
the original command. Report preparation failure separately from command
exit. Never retry with wider privileges. No changes to the host dependency
tree or general access to host services, LAN, external network or credentials.

Allow a workflow to require isolated commands globally or on named agent
nodes. These constraints only narrow the operator policy and existing tool
grants. Validate references, preserve them in the frozen run, and refuse
before dispatch when a host lacks enforcement. Require a dedicated host
capability per isolated command, including parallel, retried and delegated
steps. Leave sibling commands under their own authority. An authored requirement
cannot enroll a project. Independent private jobs have distinct writable
storage. File tools and remote services retain their own existing checks.
Never treat command isolation as protection for those operations.

Keep startup of local MCP programs separate from tool use. Decline local
stdio startup for isolated chat or affected workflow agents before secret
resolution, consent or a connection. Resolve each agent's references first. Reject
required local servers for any agent with an isolated step even if shared
or deduplicated. Omit optional local attachments under Isolated and retain
eligible remote connections. Protect indirect and resumed launches.
Keep the dedicated program approval in other modes. Management checks are
separate operator actions. Remote MCP, model egress, built-in research and
read-only delegation retain their existing independent limits.

Keep a bounded local activity summary of environment, network source,
exit, uncertainty, cleanup and file outcomes. No transfer of raw arguments,
file data, credentials, package bodies or logs through this summary.
Publication and undo need their own review and current file checks. A
local undo cannot withdraw network requests or other completed actions.

## Consequences

### Positive

A test cannot reuse a package download grant. Authors can require
isolation without adding authority. Existing definitions keep their
behavior and a missing capability stops the affected operation.

### Negative

The pilot supports a subset of pnpm lockfiles and public packages.
Other registries, private sources and packages requiring install scripts
need a provisioned image. Local MCP servers cannot satisfy an isolated
launch. A host without a verified service boundary cannot grant an exception.

## Verification

Exercise cancellation, drift, malformed lockfiles, limits, changed policy,
failed integrity, unsupported hosts, isolated and ordinary steps, fresh and
resumed MCP startup, and a real private job using a public dependency. Keep
platform qualification and live service evidence separate.
