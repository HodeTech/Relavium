# MCP Integration

- **Status**: Stable for inbound tools. Outbound serving is unimplemented.
- **Canonical home**: how Relavium agents consume tools on [MCP](https://modelcontextprotocol.io) servers. The host discovers namespaced tools and checks their arguments against the supported subset before dispatch.
- **Related**: [built-in-tools.md](built-in-tools.md), [../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md), [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md), [../contracts/config-spec.md](../contracts/config-spec.md), [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md)

```mermaid
flowchart LR
  A[Agent] -->|tools/call| MS[(MCP server)]
  MS -->|tool result| A
```

## Agents consuming MCP tools (inbound)

An agent declares the MCP servers it uses in its `mcp_servers` list (see [../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md)). Connection is **host-side assembly** ([ADR-0052](../../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §1): the **host** (the CLI/VS Code Node process, or the desktop Rust backend) owns the MCP client and the SDK + child processes — the engine (`packages/core`) stays platform-pure and never imports the SDK or `node:child_process`. At session/run startup the host:

1. **Spawns** (stdio transport) or **connects to** (Streamable HTTP / WebSocket) each declared MCP server, **fail-loud** — a failed spawn or `tools/list` fails the whole start, never a silent capability loss.
2. Calls `tools/list` on each server and shapes the discovered tools into namespaced Relavium `ToolDef`s — `mcp_{server_id}_{tool_name}` — assembling them plus an `McpCapability` it hands to the engine's tool registry.
3. The engine routes any tool call the agent makes through that `McpCapability` (`host.mcp.call`) to the correct server — it never touches the SDK.
4. Results stream back as `agent:tool_result` events (see [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md)).
5. The host keeps the MCP server connections alive for the session/run duration, then tears them down.

The `mcp_call` built-in tool is the lower-level path for invoking a registered server's tool by name (see [built-in-tools.md](built-in-tools.md)). In Phase-1/2 it is reached as a granted built-in **inside an agent node**; the dedicated `tool`-node form is an engine-internal node type, not yet an authorable workflow node (see [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md#nodes)).

### Isolated command hosts

[ADR-0268](../../decisions/0268-scope-dependency-transfers-and-workflow-isolation-to-the-operation.md)
applies to agent and workflow startup, including resume. Under Isolated the
CLI refuses required local stdio programs and omits optional local chat
attachments. Resolve registered names before this check. A workflow can also
[require isolated commands](../contracts/workflow-yaml-spec.md#require-isolated-commands).
Check each agent before sharing servers. If an agent is used in any required
step its local process cannot be started for another step. Use a separate
agent with its own services when the desired access differs. In other modes
local startup still requires the existing program consent. Service management
and explicit connection tests are separate operator actions.
This restriction covers startup. If a sibling already connected a service,
an independently granted tool or generic `mcp_call` can still reach that
service. Review those grants separately when assigning a private step.

Remote servers execute outside the command environment. Their connection,
credentials, tool grants, visibility to the model and permission to use a
specific tool remain independent. A command grant supplies none of them.

### `McpServerRef` shape

In an **agent** declaration (`agent.mcp_servers`), each entry is an `McpServerRef` — one of two mutually-exclusive forms ([ADR-0052](../../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md) §5):

```yaml
mcp_servers:
  # 1. INLINE — self-contained
  - id: github
    transport: stdio              # stdio | http | websocket   (sse = deprecated alias of http)
    command: npx                  # stdio: the server binary
    args: ['-y', '@modelcontextprotocol/server-github']
    env:                          # stdio only: env vars injected into the spawned server process
      GITHUB_TOKEN: '{{secrets.github_token}}'   # resolved from the isolated mcp-secret:* keychain (§6)
  - id: docs
    transport: http               # http (Streamable HTTP) / websocket use `url` instead of `command`
    url: 'https://docs.example/mcp'   # remote ⇒ must be https/wss
    # auth: { mode: bearer, secret: docs-access }  # MVP-9 reviewed HTTPS binding
  - id: local-dev
    transport: http
    url: 'http://localhost:4000/mcp'
    allow_local_endpoint: true    # opt into a private/loopback url (relaxes the SSRF block + plaintext for it)
  - id: slow-start
    transport: stdio
    command: npx
    args: ['-y', '@acme/big-server']
    connect_timeout_ms: 300000    # raise the connect deadline (any transport; max 600000, ADR-0088 §1.4)
  # 2. BY-NAME `ref` — identity + connection come from a [[mcp_servers]] registration
  - ref: shared-fs                # mutually exclusive with id/transport/command/args/env/url/
                                  # allow_local_endpoint/connect_timeout_ms/auth
    tools_allowlist: [read_file]  # the only field allowed alongside `ref`
```

The **transport vocabulary** is reconciled to the current MCP spec: `http` is the **Streamable HTTP** transport (the SDK's `StreamableHTTPClientTransport`); `sse` is a **deprecated alias** of `http` (the legacy HTTP+SSE transport, accepted for older servers, same `http(s)` url); `websocket` is **local-only** — see the Security section. A network `url` is SSRF-guarded (below). The vocabulary is the **same on both surfaces** — an inline `agent.mcp_servers` entry and a `[[mcp_servers]]` config registration both accept `stdio | http | websocket` plus the `sse` alias (prefer `http` for new servers). The stdio-only fields (`command`/`args`/`env`) are rejected on a network transport, and the network-only fields (`url`/`allow_local_endpoint`) on stdio — symmetric across both schemas.

Server **registrations** also live globally in `~/.relavium/config.toml` under repeatable `[[mcp_servers]]` entries, so a server can be registered once and referenced **by name** (`ref:`) from many agents. A referenced server connects **on demand** when an agent that uses it starts; the registration's `autostart` field is accepted by the schema but reserved for a future always-on pool (not acted on in 2.R). Global and project-scoped registrations **union**, but unlike every other setting a **duplicate name is refused** (exit `2`) rather than overridden — across layers, and twice within one file alike — a registration names a program to execute and a secret to inject, so a project config arriving with a cloned repository must not silently take over a global server's name ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §8). The rule and its remedy live in [../contracts/config-spec.md](../contracts/config-spec.md).

### Connect and call deadlines

Every MCP interaction is bounded, and the bound is Relavium's rather than the SDK's
([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §1). The connect bound covers the transport's
own start — the spawn or the dial — not only the `initialize` request that follows it, because that is where an
unbounded wait actually lives.

| Phase | Default | Raise it with |
| --- | --- | --- |
| `stdio` connect — spawn through `initialize` | **120 000 ms** | `connect_timeout_ms` |
| network connect — dial through `initialize` | **30 000 ms** | `connect_timeout_ms` |
| `tools/list` discovery — the WHOLE paged walk, not one page | **60 000 ms** | — |
| `tools/call` | **60 000 ms** | — |

`stdio` gets the longest window because the canonical authored example is `command: npx`, and a cold resolution
routinely outruns a tighter one before the child speaks MCP at all. The discovery bound covers the whole walk
so a server that answers each page slowly cannot outlive its deadline by paginating.

**A run or turn cancel reaches the server.** The engine's signal is threaded through `tools/call` and the
discovery walk to the SDK request, so a cancelled call is cancelled at the server rather than merely abandoned
by the caller. A deadline and a cancellation are distinct typed failures: a user who pressed Esc is not told
the server was slow, and precedence is decided when the failure is classified rather than by which timer the
runtime happened to fire first.

**A signalled one-shot command reaps its children.** `relavium run` and `relavium agent run` tear their MCP
connections down on `SIGINT`/`SIGTERM`/`SIGHUP`/`SIGQUIT`, and a synchronous last-resort reap covers the exit
paths that cannot await a teardown. `run` keeps its documented cancel contract — the run still drains to
`run:cancelled` and exits `1`; the teardown does not take the exit code from it.

### Invocation and transport lifetimes

[ADR-0103](../../decisions/0103-a-paused-run-hands-off-its-local-producers-before-its-host-closes.md)
separates bounded caller completion from acknowledgement that the host's actual work has ended.
`McpCapability.call` accepts optional trusted `ToolHostCallOptions` as its third argument;
`McpConnection.callTool` forwards them fourth, after the existing signal. Discovered tools and
`mcp_call` use the same [tool-host capability](tool-registry.md#the-toolhost-capability-seam).
Existing fewer-argument connections remain compatible. No callback or lifetime identity belongs
in tool arguments, `RequestInit`, server data, an event or history.

The SDK adapter transfers a call's aggregate before SDK entry. It owns the actual SDK request,
transport sends, independently transferred fetch/body work and protocol continuations. A trusted
retainer is selected once with its original receiver; refusal preserves its opaque identity
without inspecting its properties or prototype. Native Promise settlement observes the exact
raw operation. Cancellation or a public deadline retires ordinary entry immediately; it cannot
acknowledge an independently pending producer. Cancellation notifications keep separate cleanup
authority after ordinary retirement, without cancelling a sibling's scope.

One initialized SDK Client/session is retained. Streamable HTTP uses request-local transport
lanes with that same endpoint, negotiated protocol and session identity; it does not initialize
another Client, replay a tool or issue a per-call session DELETE. Legacy SSE binds POST work by
the SDK envelope's root ID, never a nested tool argument, while its long-lived GET belongs to
manager infrastructure. Retired lanes refuse late sends, pulls and reconnect entry. All HTTP/SSE
requests still use the required validated fetch, existing pinned-IP/TLS policy, redirect refusal
and message bounds.

A request releases a completed control/reply lane registration only after that exact lane
acknowledges all raw/body/native-close work. Pending descendants remain retained; completed
control lanes do not accumulate while their enclosing request remains live.

Incoming peer request IDs have a separate ownership map from outgoing SDK request IDs. A handler
is admitted before delivery to the SDK's queued callback; its actual handler and response send
remain owed independently. The response ID stays claimed until that exact work finishes, so a
duplicate peer ID cannot replace a pending reply. Owner-created duplicate admission refusal
uses the normal typed `onerror` channel and suppresses that message before SDK delivery,
instead of throwing the refusal from a native base/lane callback. Close vetoes a queued
handler before its factory enters without pretending an already-entered handler has settled.

An unused queued reservation is not an entered producer. SDK task/schema rejection can bypass
the registered handler, and cancellation can suppress its reply. Valid peer cancellation or
native close revokes that unused reservation; actual entered handlers, sends and descendants
remain independently owed. Cancellation is validated with the installed SDK schema and follows
its request-ID acceptance rules, without granting authority over outgoing requests. A callback
whose original signal is already aborted cannot claim a later request reusing the same peer ID.

A synchronous ownership refusal still observes the deadline guard, including a simultaneous
abort, while preserving the original refusal. A body cleanup refusal settles its waiting reader
with the fixed, content-free read error; it cannot leave that reader pending indefinitely.

Concurrent or reentrant transport close returns the same published join. SDK close fulfilment,
`onerror`, a kill request and an elapsed grace period are not native-close acknowledgements.
Created stdio/WebSocket resources require the actual native close callback; a proved-empty
constructor/start refusal needs no fictional callback. Raw operations and admitted cleanup
remain independently joined, including partial lane-construction failure. A hung producer can
therefore keep graceful close pending beyond bounded caller rejection. Connect failure starts
cleanup without extending the caller's connect deadline. It closes the idempotent owner
independently of the SDK client: a pre-entry refusal can leave the client without an attached
transport, but must still retire the unused native owner, child registration and PID sampler.
When SDK entry occurred, both cleanup paths join the same owner close; actual native-close
acknowledgement and admitted descendants remain owed.

`liveMcpChildPids()` includes pre-initialize stdio children; a connection's `childPid` remains
latched until positive native-close acknowledgement. `McpClient.childPids` is a current view of
retained initialized connections. Each acknowledged PID disappears independently while another
cleanup may still be pending. These compatibility observations grant no CLI kill authority;
the CLI uses the exact creation-owned native registration described below. External callers
must not retain historical PIDs as fresh liveness evidence. The manager retains failed connection handles and reports each stored fault once
per supplied reporter; its default remains best-effort reporting, not semantic receipt health.

### Creation-owned native stdio lifetime

**Wave 3 Step 8b independently accepted on `development`.**
`StdioServerSpec.nativeObserver` is an optional trusted, SDK-free host projection.
Its synchronous `attach` receives a creation-latched PID reader, known-close
reader, actual native `whenClosed` promise and the existing idempotent full-owner
`close` function. Attachment precedes connect/start. Synchronous `beforeStart`
admission runs immediately before native entry, followed by an owner-open and
caller-abort recheck. Neither hook receives a transport, client or native process
handle. Both return `undefined`; an unexpected return refuses with the fixed
`observer_unavailable` lifetime reason. Ordinary returned native Promise rejection
is observed without reading a foreign `then` getter; hostile Promise
constructor/species protocols are outside this trusted callback contract.

Actual native close remains separate from full MCP work completion. A rejected
start, callback refusal or cancellation cannot acknowledge an already-created
resource. If the host bridge refuses before attachment, it may retire only its
proved-empty reservation. Attached native work remains owed through the existing
owner. The CLI connects this projection to its original invocation registry;
its [native scope](../cli/commands.md#native-crash-teardown-scope)
owns platform-specific reap authority and its stated containment limits.

Manager startup transfers an aggregate before any server open. `startMcpClient` accepts optional
trusted work options as its third argument; `McpServerConfig.open` receives them second, and SDK
adapter constructors fourth. Per-server open/discovery, raw DNS, transport/fetch and failed-start
cleanup remain joined after bounded connect refusal. Synchronous construction failure seals its
proved-empty scope. A successful client's close joins startup descendants as well as connections.
CLI run/resume hosts retain this aggregate before connect and keep their signal guard until its
cleanup acknowledgement, including failure before a client or engine handle exists.

For owned CLI sessions, both the invocation signal and an optional caller startup
signal limit discovery. Subscription entry is synchronous. Abort delivery is
independent of input-listener cleanup: both removals are attempted even when one
fails. Cleanup of partial registration is attempted after the registering call returns.
Any failed or unknown unlink is retained as cleanup uncertainty by the original
invocation owner; consumer settlement or bounded refusal does not retire that owner.

The engine's [departure contract](../../architecture/shared-core-engine.md#internal-departure-foundations-adr-0103)
owns all run actors and final receipt health. MCP connection close supplies its own actual-work
acknowledgement; a bounded public failure does not substitute for it. Consolidated independent
acceptance is recorded in [current.md](../../roadmap/current.md).

### Failed-start cleanup lifecycle

**Wave 3 Step 8d independently accepted on `development`.** The [acceptance register](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17)
records cumulative reviews, security and platform evidence. `startMcpClient`
accepts an optional fourth `McpStartupLifecycle`
argument, separately from its existing third work-transfer argument. Its
`onCloseError(serverId, cause)` observes each failed-start connection close
refusal immediately, including while a different close is held. Its read-only
`budget.remainingMs()` uses the invocation's existing remaining budget. The
manager retains that same live budget for successfully initialized clients too,
across its deferred shared-close entry, and checks it immediately before each
actual transport-close factory; zero remaining time enters no new
asynchronous close and supplies no cleanup acknowledgement. Ordinary startup
without these ports retains its existing actual joins and typed refusal.
Successful-client failures use each supplied `close(onCloseError)` reporter once
per failed server, as soon as that fault occurs, even while another close remains
held. A late reporter immediately receives retained faults; reentering with the
same callback cannot redeliver one. Reporting never acknowledges cleanup: every
entered close remains joined, and a throwing reporter's original exception is
returned only after those joins settle. The failed-start lifecycle observer is not
delivered a second time for an ordinary successful-client close.

A successful-client budget-port failure likewise rejects `close` promptly with a fixed
generic infrastructure error and a retained private cause. Rejection does not acknowledge
cleanup: the unknown connection and original shared cleanup join remain retained, while
eligible sibling closes still enter and settle independently. Repeated `close` calls
observe the retained failure without restarting cleanup or renewing its budget.

Failed-start cleanup transfers its own work scope before server construction.
All exact entered closes remain joined even if the lifecycle reporter throws.
A reporter/budget-port failure surfaces promptly as a fixed generic
infrastructure error, with the original startup failure and reporter cause kept
private; it cannot become an ordinary configuration refusal or erase a held
sibling. A successful reporter preserves the original typed startup failure.
Neither a close refusal nor an exhausted budget retires a connection.

The CLI forwards this lifecycle through the actual default manager. Custom
starters that delegate to `startMcpClient` must forward the fourth argument to
retain the same failed-start observations. No vendor handle, PID authority,
receipt success or new engine error code is carried by this channel. Final
session/terminal integration and global activation are covered by [Step 8d
acceptance](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17).

Session-host shutdown initiates the once-retained MCP close after entered construction/turn
roots and actual core provider/tool/accounting work settle, before joining transferred native
connection lifetimes. Otherwise that join would wait on the close it prevents from starting.
The close request is not acknowledgement: native receipts and other transferred work still
join before persister/final host cleanup and database release. The original finite budget
is checked before entering close; expiry or a barrier/close refusal preserves uncertainty.

### Discovery and result ingress bounds

A server's own output is untrusted input, and it is bounded
([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §5). Before these bounds a server returning
100 pages of 500 tools with 1 MiB descriptions was admitted whole — 50 000 tools and 52 GB of description
text, re-sent to the provider on every subsequent turn of the session.

| What | Bound | Level |
| --- | --- | --- |
| Tools admitted per server (across all `tools/list` pages) | **256** | application |
| One tool's `description` | **8 KiB** | application |
| One server's whole discovery payload (names, descriptions, input and output schemas) | **1 MiB** | application |
| One string literal or `enum` member inside a schema | **4 KiB** | application |
| One schema property name | **256 B** | application |
| Content parts per `tools/call` result, including empty parts | **4,096** | application |
| One `tools/call` result's text, summed across parts | **1 MiB** | application |
| One message on an `http`/`sse` transport | **4 MiB** | transport |

A "message" is decided by the response's **content type**: on `text/event-stream` the counter resets at each
SSE event boundary (a blank line, with any of the three line terminators), and on **anything else the whole
body is one message** — delimiters included. A body with no framing has no boundary to reset on, and treating
its whitespace as one let a padded JSON response past the bound entirely.

The `tools/list` walk **stops paging** once the aggregate is spent, rather than fetching every page and
bounding afterwards: a server cannot make the host hold a catalogue it has already decided to refuse.

**Application bounds** operate on parsed values. They limit what reaches
the prompt, workflow state and registry. Transport checks can run earlier.
Neither level gives a ceiling on total process memory.

The installed TypeScript SDK 1.32.2 limits the unparsed `stdio`
receive buffer to 10 MiB. Treat an oversized reply as a transport
failure. No application behavior depends on a specific SDK diagnostic.
Even a small text result can lose its connection if it includes a large
encoded resource. The [real child test](../../../packages/mcp/src/sdk-stdio.test.ts)
checks that a small resource becomes a non-text marker and an oversized
reply fails before projection. Keep local spawn consent and the application
bounds. Local WebSocket frames arrive already parsed.

The host-injected `fetch` for `http` and `sse` counts raw bytes **per
message**. A Streamable HTTP session's server-to-client stream
stays open for the whole session, so a body cap would fire on a healthy one. The counter resets at each SSE
event boundary — a blank line, terminated by `\n`, `\r\n` or a lone `\r`.

Size limits count **UTF-8 bytes**, and a schema is measured as its canonical JSON serialization — the form
that actually travels. An over-bound tool definition normally goes through the same
`SkippedTool` channel as an unsupported `inputSchema`, so the server stays usable.
The SDK checks output contracts first. An `outputSchema` containing a string over
4 KiB stops the whole startup group (see [Tool discovery](#tool-discovery)).
An over-bound **result or message fails the call** because a partial result could mislead the model. Once a
server's aggregate budget is spent the remaining tools are refused too, in declaration order, so the same
catalogue always yields the same tool set.

### Tool discovery

Offline validation of a standalone agent checks each dynamic tool against
a declared server namespace and its tool allowlist when present. A host
that supplies known tools also requires membership there. Discovery still
establishes actual availability and catches name collisions.

| Mode | When | Behavior |
| --- | --- | --- |
| **Dynamic** | no `tools_allowlist` | the host calls `tools/list` at connect and admits every discovered tool. |
| **Allowlisted** | a `tools_allowlist` is declared on the server entry | the host still calls `tools/list`, then **narrows** the admitted set to the named tools (the rest are skipped + surfaced) — deterministic in *which* tools an agent may call. |
| **Conflict resolution** | two servers expose the same tool name | the host namespaces every tool as `mcp_{server}_{tool}` (`mcp_github_create_issue` vs `mcp_jira_create_issue`), which disambiguates the collision; a residual collision *after* namespacing **fails closed** (the colliding tool is skipped, never silently shadowing another). |
| **Schema validation** | each discovered namespaced call | Discovery compiles the [lenient MCP subset](json-schema-subset.md#per-keyword-matrix). Forbidden constructs such as `$ref` at visited schema nodes, unsupported shapes and compiler budget overruns drop that tool. Dispatch checks the admitted constraints. |

On typed schemas this includes nested `minimum` and `minItems`. Other assertions such as `exclusiveMinimum` and `multipleOf` are ignored even inside properties and arrays. The input compiler never executes a server's `inputSchema.pattern`. Servers remain responsible for their full contract. [ADR-0092](../../decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md) keeps strict validation for authored output schemas separate.

**SDK output contracts.** The SDK requests a validator for each optional
`outputSchema` before returning the discovery page, even for a tool outside the
host allowlist. Under [ADR-0238](../../decisions/0238-guard-mcp-output-patterns-before-sdk-compilation.md),
the owned client's validator hook inspects the schema before compilation. It
refuses the assertions `pattern` and `patternProperties`, asynchronous validators,
unsupported formats (including `regex`), schema identifiers, non-local references
and direct reference chains that cycle or exceed 32 links. A link to a
boolean schema also counts. Discovery rejects reference cycles through
combinators, conditionals or schema dependencies that revisit the same data.
Recursion through a child property or array item remains possible.
A second raw `#`, raw U+2028 or U+2029, or an isolated surrogate in a local
reference can change the SDK's target and is refused. Spell a literal hash
in a key as `%23` and percent-encode line separators.
Two output contracts for the same tool name also stop discovery because
the binding is ambiguous.

The hook distinguishes assertion keywords from property names and literal data.
For example, a field called `pattern` in a `properties` map or a key in an object
under `const` can carry data. A local JSON pointer that selects such a map or
literal as a schema subjects the target to the same checks. An unrelated pointer
does not change how the map is interpreted.

Each server's discovery walk has one budget across all pages. The hook allows
256 validators, 2,000 JSON entries and 1 MiB of serialized output schemas in
total. It counts literal data too. Each contract may contain up to 32 levels of
containers, 256 UTF-8 bytes per key and 4 KiB per string. A refresh starts with a
fresh budget. An unsafe, over-budget or uncompilable output contract stops the
whole MCP startup group, including sibling servers. The diagnostic names the
server and omits the schema and compiler details. Remove the unsupported contract
or disable the server to retry.

The connection retains the SDK validators and task requirements from every page
of a successful walk. A tool requiring task-based execution cannot run through
the ordinary call path. A successful result for a tool with an output contract
must include `structuredContent`. The client validates any supplied structured
content, including on a tool error, before projecting the result.

Direct SDK connections require a successful `listTools` or `discoverTools` before
the first call. The managed client performs discovery at startup. Repeating a
tool name within or across pages fails discovery even when neither entry
declares an output schema. Give each tool on the server a unique name.

The connection blocks calls during discovery. A failure in any overlapping walk
keeps calls blocked until a fresh walk succeeds. If discovery starts during a
call, the connection rejects the late result or error without invalidating the
new listing. The tool may already have acted, so check the outcome before retrying.

> **Not yet shipped (2.R):** tool-list **caching** (re-spawn avoidance via a `(command, args)` hash) is a tracked follow-up — 2.R re-runs `tools/list` on each connect. There is no curated catalog of "built-in" servers either; any server is declared explicitly (a `command: npx …` entry is fetched on first spawn by `npx` itself, not by Relavium). Common choices: `@modelcontextprotocol/server-filesystem`, `…-github`, `…-postgres`, `…-brave-search`, `…-puppeteer`.

On the desktop, stdio MCP servers are managed as child processes by the Rust backend, which owns their lifecycle (start on demand, keep alive for the session, restart on crash) — and therefore owes the [consent contract](#consent-before-a-local-stdio-spawn-cross-surface-contract) below, which the Node hosts implement today and the Rust one must implement against the same file and the same golden vectors. In the CLI and VS Code surfaces the same servers are spawned by the Node.js host. The host-side connection-lifecycle narrative (concurrent fail-loud connect, keep-alive, teardown, and the no-pool/no-cache 2.R reality) is in [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md#inbound-mcp-connection-lifecycle).

## Agents as MCP servers (outbound)

**Unimplemented.** The workflow trigger vocabulary reserves `mcp_call`. No server adapter is exported and no host publishes workflows or starts a listener for this trigger. Calling tools on a configured MCP server uses the inbound path above.

## Consent before a local stdio spawn (cross-surface contract)

The CLI limits each local stdio secret to 8 KiB of UTF-8 on entry and
retrieval. Replace an oversized credential before starting the server.

A `stdio` MCP server is a **local program the artifact chooses**. Before any surface spawns one, the user must
have consented to that exact program on that machine ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)).
Authored stdio references recheck the registration and credential revisions
at send time. The spawn decision covers the program. Tool grants and the
authored allowlist still govern the namespaced registry. A built-in chat
attachment also checks the specific approved tool name and its live proof
under the operator claim at dispatch. The manager passes through the host
admission check for that connection.

Network transports need no spawn consent. This is a **host** decision at one
chokepoint, never an engine one: `packages/core` neither knows nor asks.

This section is the contract, not one surface's implementation. The Node hosts (CLI, VS Code) implement it
today; the line above naming the **desktop Rust backend** as the owner of stdio child processes means that
backend must implement the same contract against the same file before it spawns — a second reading of this
page, verified against the golden vectors below, not a second design.

In the CLI consent prompt each field stays on one line. Unicode line and paragraph
separators appear as `\u2028` and `\u2029`, with literal backslashes escaped where
necessary to distinguish that text. The display limit keeps each escape and code
point intact. The fingerprint and launch still use the original arguments.

### What identifies "the same server I approved"

The **fingerprint** is `v1:` + lowercase-hex SHA-256 over the UTF-8 bytes of the canonical JSON of exactly
these five fields, and nothing else:

| Field | Value |
|-------|-------|
| `transport` | the literal `"stdio"` |
| `command` | the **resolved absolute path**, not the authored word (see below) |
| `args` | the authored array, in order; an absent one is `[]` |
| `env` | each authored name mapped to a **type-tagged** entry (below); an absent one is `{}` |
| `cwd` | the absolute directory the child will be spawned in |

Canonicalization is `canonicalJson` from [`@relavium/shared`](llm-provider-seam.md): object keys sorted by
**UTF-16 code-unit ordinal** comparison (never `localeCompare`, which is locale-dependent), no insignificant
whitespace, ECMAScript `JSON.stringify` string escaping. A value with no faithful JSON form — a non-finite
number, an `undefined` property, a `Date`, a class instance — is **refused**, as is a **lone surrogate** in any
string or key: it has no UTF-8 encoding at all, so a non-JavaScript implementation could not hold it, let alone
reproduce the bytes.

Each `env` value is tagged rather than digested raw:

- a value that is **solely** a `{{secrets.NAME}}` reference → `{"kind":"secret-ref","name":"NAME"}` — the
  credential never enters the digest, and swapping `{{secrets.a}}` for `{{secrets.b}}` still re-prompts;
- anything else → `{"kind":"literal","value":"<the authored text>"}`.

The tag is load-bearing: a flat `secret:NAME` marker collided with the literal string of the same text, so an
approved literal could later become a real credential reference with no re-prompt.

**The command is resolved before the decision and spawned after it.** An authored `npx` is walked on the
ambient `PATH` (a declared `PATH` is refused outright, below) to an absolute path that must be a regular file
with the execute bit; that path is what the digest names and what is later spawned. Otherwise a grant would
name a *word*, and a `PATH` change between the approval and the spawn would run a different program under an
approved fingerprint. A relative `command` resolves against `cwd` — which is why `cwd` is in the digest:
`node server.js` in two directories is two programs.

The `v1:` prefix is what makes a future change to any of the above fail **closed** — a `v2:` reader recognises
no `v1:` grant, so the machine re-prompts rather than matching under rules it no longer follows.

### Golden vectors

A second implementation is verified against these, not against a second reading of the paragraph above. Each
row is a resolved declaration and the digest it must produce; they are executed by
`apps/cli/src/engine/mcp-consent.test.ts`.

| `command` | `args` | `env` | `cwd` | digest |
|-----------|--------|-------|-------|--------|
| `/bin/x` | `[]` | `{}` | `/w` | `v1:50264fc33efd1056148d3d6642a98fcb74e03b214ed9c380feddb92f7e1714c2` |
| `/bin/é☃` | `["ünïcode"]` | `{}` | `/w/é` | `v1:fcf2ed9b8fd9d97d5c948cbddbc105319c78c2e3b486e5c7e9d89d5d8661e220` |
| `/bin/x` | two args, `a"b` and `c\d` | `{}` | `/w` | `v1:8b7c2b426792b5ca2364dc74e4c8b73c386aada84fb4745513b2a826ab92ed43` |
| `/bin/x` | `[]` | `{"A":"{{secrets.k}}","B":"secret:k"}` | `/w` | `v1:0a178265ba8310190e1cfe4e6e53e4797a4ffdea6768b8faa8ab70331f58431d` |

The fourth row is the collision case: `A` digests as a `secret-ref` and `B` as a `literal`, so the two entries
are distinguishable despite naming the same text.

### The grant store

`~/.relavium/mcp-consent.ndjson`, one JSON object per line, **append-only with tombstones** — never rewritten,
because a rewrite that is interrupted loses grants, and losing a *revocation* is the failure that matters.
The file is created `0600` inside a `0700` directory, and a **symlink at that path is refused** rather than
written through. An append is **one descriptor**: the file is opened once, without following a link and without
waiting on a FIFO, the descriptor is checked to be a regular file, and the write and the `0600` mode both go to that
same descriptor (`appendToOwnerOnlyFile`), so a link or a special file swapped in after a check is neither written
through nor waited on. The descriptor must also name **exactly one hard link**: a hard link planted at the path is no
symbolic link and passes the regular-file check, so the append and the `0600` mode change would land in the file the
other name belongs to, and it is refused (`the MCP consent store has more than one hard link; refusing to write to it`).
A file this CLI creates has one name. A **read** refuses a link, a FIFO or other file that is not regular, a
directory, and a file over 4 MiB: each reads as *no grants* (the fail-closed fold below) rather than being followed,
waited on or read whole into memory. A read through a hard link still works, on purpose: it writes nothing and echoes
nothing of the file.

| Line | Shape |
|------|-------|
| grant | `{"v":1,"digest":"v1:…","command":"…","args":[…],"envNames":[…],"cwd":"…","grantedAt":"<ISO-8601>"}` |
| revocation | `{"v":1,"revoked":"v1:…","revokedAt":"<ISO-8601>"}` |

`command`, `args`, `envNames` and `cwd` are **comparison metadata for the prompt only** — never inputs to the
digest — and are length-bounded on write: first each string to 512 characters and each list to 64 entries, then the
whole serialized line to **16 KiB**, by keeping fewer entries and shorter strings until it fits (the 512-character
bound alone allows a line of about 400 KB once control characters are escaped, which is not one bounded record). Only
that metadata is ever trimmed: the `digest` is the identity and is never touched, so a grant is never refused for being
wordy. `envNames` carries names, never values: no credential is written.

The log is also bounded as a whole. A record, a grant or a revocation, that would take the file past the **4 MiB** a read
accepts is **refused when it is written**, not appended and then never read: the approval is not recorded and the
run fails closed with `the MCP consent store is full; delete it or move it aside to start a new one`. An honest log is
thousands of lines under this bound, so reaching it means a planted or runaway file, and the recovery step is the one the
refusal names.

A reader folds the file in order, a revocation removing an earlier grant. **Any unparseable line fails the
whole fold closed** — the store reads as *no grants* and every server is asked about again — because a
truncated final line may be a revocation, and a reader that skipped it would resurrect revoked trust. The fold
failure is reported, never silent: a user re-approving everything is owed the reason. The warning names the file as
`~/.relavium/mcp-consent.ndjson`, never by its absolute path, and ends with the way out (`Delete the file or move it
aside to start a new grant log.`); a consent that could not be recorded names it the
same way with a fixed reason (permission denied, no space left, read-only file system, or the store's own refusal),
not the file system's message.

### The environment denylist

Both local-process hosts — `run_command` and the MCP stdio spawn — share **one** denylist of declared
environment names that redirect an interpreter, the dynamic loader, or a tool's configuration
(`LD_PRELOAD`, `DYLD_*`, `NODE_OPTIONS`, `PATH`, `ZDOTDIR`, `NPM_CONFIG_*`, `BASH_FUNC_*`, and the rest). It
lives in `@relavium/shared` so neither host can drift from the other, and it is an **authored-error rule**:
the declaration is refused at parse, not silently dropped at spawn. See
[../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md) and
[../contracts/config-spec.md](../contracts/config-spec.md).

### When there is no one to ask

A prompt requires **all four** of: a TTY stdout, a TTY stdin, no `--json`, and no CI environment. Without
them the invocation **refuses** (exit 2) and prints each unapproved server's digest, which is a hash of the
declaration and not a secret — so a CI author can pass `--allow-mcp-stdio <digest>` per server after reviewing
it. See [../cli/commands.md](../cli/commands.md).

## Security

- **MCP server URLs are SSRF-guarded ([ADR-0029](../../decisions/0029-tool-policy-hardening.md)).** A declared MCP `url` is validated against the **same** vetted range-block as a provider base URL and the `http_request` tool — private/loopback/link-local/metadata ranges (`127.0.0.0/8`, `::1`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16`) are rejected, and remote hosts must use `https`/`wss`, **unless the user explicitly opts into a local endpoint** (the per-server `allow_local_endpoint` flag). A `http://localhost`/loopback `url` is exactly such a local endpoint and requires that explicit opt-in. The one SSRF primitive is reused, never re-implemented — see [security-review.md](../../standards/security-review.md).
- **The validated dialer is REQUIRED, not optional** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §2.1/§6). A host that opens an `http`/`sse` MCP connection must supply the validated `fetch`; the type enforces it, because absence silently meant the runtime's global `fetch` and with it the loss of all three guarantees below at once.
- **`http` and `sse` connect by validated, pinned IP** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §2.1). Every request on those transports — the `initialize` POST, each `tools/call`, and the long-lived server-to-client stream — goes through the host's validated hop: resolve DNS → range-block **every** resolved address → connect **pinned** to the validated IP, with the hostname kept as SNI so TLS verification stays on. This closes the DNS-rebind window the pre-connect check alone could not see: a name that resolves public at validation time and private at connect time is refused at the dial.
- **A redirect is refused, not followed** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §3). A `3xx` on an MCP endpoint is a typed connect failure naming the redirect; the remedy is to declare the final `url`. An MCP server is identified by the exact url its author wrote, and no range-block expresses "and it is still the server the user chose" — so a redirect to a perfectly public host is refused too.
- **No opt-in may name a cloud metadata endpoint** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §4). Several providers put their instance-metadata service *inside* the private ranges — the IPv4 link-local `169.254.169.254`, AWS's IPv6 `fd00:ec2::254`, Alibaba's `100.100.100.200` — and "private" is precisely what `allow_local_endpoint` lifts. Those addresses are refused whether they are authored directly, reached through an IPv4-mapped or 6to4 tunnel form, or returned by the resolver for an innocuous-looking name.
- **The local-endpoint opt-in is scoped to the authored `host:port`, and it narrows only** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §4). The private-range block and the plaintext permission lift **together, and only** for a target that matches that `host:port` exactly *and* actually resolves to a private address. So an opt-in for `localhost:4000` cannot reach `localhost:6379`, `:5432`, `:22` or a container socket (`SEC-EGRESS-3`), and a server declared local that resolves to a **public** address is refused rather than silently downgraded to plaintext.
- **A remote `websocket` server is refused at admission** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §2.3). The SDK's WebSocket transport accepts a `URL` and nothing else — no `fetch`, no dialer — and parses each frame before any Relavium code sees a byte, so it can carry neither the pin above nor a byte bound. Declaring one is an authored error (exit `2`) naming `http` (Streamable HTTP) as the transport that carries the same server safely. A `websocket` server **with `allow_local_endpoint`** still connects: it requires explicit local admission. The SDK’s separate stdio receive limit does not cover WebSocket frames.
- MCP server credentials are injected from the secret store via a **stdio** server's `env` (e.g. `{{secrets.github_token}}`, resolved from the isolated `mcp-secret:*` namespace) and are **never** written into the workflow file or any event payload. See [../desktop/keychain-and-secrets.md](../desktop/keychain-and-secrets.md). `env` applies to the spawned stdio child only — a network (`http`, its deprecated `sse` alias, or `websocket`) transport has no process to inject into, so `env` is **rejected at parse** there (the separate Bearer contract is [specified below](#network-authentication) for MVP-9).
- **A server's tool DEFINITIONS are untrusted content** ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §7). The engine's `Untrusted<T>` brand covers tool *results*; a `description` and an `inputSchema` are equally attacker-controlled and reach the model in the tool spec itself, which is the channel real "MCP tool poisoning" uses. They are **not** routed through that brand — its guarantee is that a value cannot reach prompt assembly without an explicit unwrap, and a tool definition's whole purpose is to reach the model, so a brand there would imply a property that does not exist. What holds instead: **presentation text is sanitized at discovery** (terminal-control and Trojan-Source bidi bytes are stripped from a `description` before it can reach a render, an approval prompt, a log or the provider), and a **semantic field is never rewritten** — a property name, a `const`/`enum` value or a `required` entry is simultaneously the model-visible schema, the compiled validator's expectation and the wire contract, so one carrying such a byte **drops the tool**, fail-closed. The line is drawn by key: a `description` or `title` — including one nested inside the schema — is cleaned into the copy the provider receives, while any other string, and every property NAME, is semantic. A semantic field is refused on **any** C0/C1 control (a TAB or a NEWLINE included, which a display sanitizer deliberately preserves and which therefore used to slip through) or bidi character. **The model is also told where the text came from**: a discovered tool's description is presented with a line naming it as external-server text (§7.2). The mitigation is advisory where the model itself is what is being steered; that limit is stated rather than papered over.
- **A local stdio spawn requires the user's consent on that machine** ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)) — an artifact chooses the program, so the decision cannot belong to the artifact. The fingerprint, the grant store and the shared environment denylist are specified above as a cross-surface contract; a host that spawns without consulting it is the bypass. No credential enters the digest or the grant line.
- Discovered namespaced tools enforce the [MCP subset](json-schema-subset.md#per-keyword-matrix). The generic `mcp_call` checks the call envelope. On an unrestricted server it can forward arguments without a discovered tool validator. It cannot call authenticated or listing-only servers. Event inputs are sanitized — see [built-in-tools.md](built-in-tools.md) and [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md).

## MVP-9 credential, discovery and authority contract

[ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md)
is accepted. Implementation and activation follow the
[MVP-9 gates](../../roadmap/phases/mvp-9.md#decisions-and-release-gates).
[CLI commands](../cli/commands.md#mvp-9-mcp-commands) and
[management](../cli/mcp-management.md) own their respective surfaces.

### Network authentication

The configuration and inline agent shapes admit the same closed optional
`auth` object. Its only mode is `{ mode = "bearer", secret = "<name>" }`.
The name is a bounded MCP secret identifier of 1–64 lowercase ASCII letters,
digits and hyphens, beginning with a letter or digit. An omitted `auth` is
unauthenticated. The by-name agent `ref` form inherits authentication with
the other connection fields and rejects inline overrides. Include mode, name
and source identity in the normalized registration fingerprint. Include the
approved destination binding and current credential revision in the connection
key, so duplicate IDs with different authority never share a connection.
Reject duplicates and namespace collisions before any connection is opened.
The writer contract is in [config](../contracts/config-spec.md#mcp-registration-writes--mvp-9).

Bearer is supported over certificate-validated public HTTPS with Streamable
HTTP or its supported legacy SSE transport. Reject Bearer on stdio, WebSocket,
plaintext HTTP and any declaration with `allow_local_endpoint: true`.
An explicit `false` leaves the public HTTPS requirement in force. An
unauthenticated admitted local server retains its existing transport policy.
Reject redirects. Qualify continuation paths from the approved connection.
A continuation may send a credential only to the exact endpoint or another
explicitly approved same-origin path in that connection's binding. Validate each
dial and verify the destination and credential revision before constructing
the header. Any other Authorization source, including a differently cased or
duplicate field in an option or wrapper, fails admission.

Only the host can produce one `Authorization: Bearer <resolved value>` field.
There is no arbitrary header map or template syntax for network authentication.
The provisionable network accounts, typed content-free errors, rotation and
withdrawal are specified in [keychain custody](../desktop/keychain-and-secrets.md#mcp-network-bearer-custody--mvp-9).
A name in an imported proposal cannot look up an existing account. The
operator reviews the server source, normalized endpoint and credential name
and provisions or explicitly approves the exact active binding through a
trusted local surface. A headless check can reuse already recorded authority. An explicit authored
registration reference in the normal CLI agent or workflow path uses the same
current local binding. Alternate config files and inline URLs cannot supply
that binding. An authenticated workflow resume requires the original
registration source and exact binding revision recorded at launch, then
rechecks current custody. An unavailable or changed binding leaves the run
parked. An agent can invoke an authenticated tool through its own registration's
live, schema-checked namespaced definition, within its authored grant. Generic
`mcp_call` refuses authenticated servers.

Apply a whole-response byte limit to HTTP errors and other non-streaming
bodies. Successful SSE responses use a per-event limit and must agree with
the SDK's media-type handling. Inspect authenticated response headers and
each bounded body or event for the resolved credential before the SDK can
read it. The host decodes bounded frames, checks raw text and parsed JSON,
and emits SSE from the checked fields with canonical delimiters. A BOM can
affect decoding only at the beginning of the response. A refusal closes that
response with a fixed diagnostic and excludes its contents from metadata, tool
results and history. Authenticated native HTTP stays unavailable while Node's
HTTP or stream diagnostics are enabled.

### Built-in chat agent attachments

Keep a private, versioned SQLite authority store at
`~/.relavium/mcp-authority.db` with the operator directory's verified ownership
and private file permissions. Its history and current state are independent of
config, run history, stdio spawn consent and the cache. Use the shared native
ownership and storage boundaries. A restored or copied authority store needs
fresh confirmation before it can authorize dispatch. A retained project marker
with a missing decision row fences fallback to broader operator authority, and
inspection shows that the project attachment needs repair. An unreadable or
invalid store cannot authorize execution. The
[database reference](database-schema.md#mcp-authority-store--mvp-9) owns storage
constraints and the atomic revision check.

An attachment identity includes the verified registration source and name,
its revision, the canonical project root identity where applicable, the
normalized endpoint or stdio spawn proof, credential binding revision where
present, and selected exact tool IDs with canonical input-schema digests.
`operator` scope is available for operator-global registrations. `project`
scope is keyed to the admitted workspace or repository root by canonical path
and local identity. It can bind a reviewed project registration or narrow a
global one to that project. Opening a clone, symlink alias to a different
root or copied registry cannot transfer the grant. Project layers never store
an attachment or unattended decision. Persist a separately revocable unattended
decision referencing the exact attachment revision and selected network tools.

Before dispatch, verify the current registration, connection and binding,
live tool identity/schema, effective mode and exact scope. Use one host
admission check for dynamic names, aliases and `mcp_call`. Resolve aliases
only through the immutable, admitted discovery map. A removed, disabled or
changed registration fences new dispatch immediately. Detach and removal
append a withdrawal, including for dependent unattended permissions. Disable
suspends the registration and withdraws its unattended authority. Re-enable
requires fresh review of affected bindings and attachments. Secret rotation or
withdrawal invalidates dependent active records. Route, tool schema or stdio
fingerprint changes require new review of affected tools, while historical
evidence remains inspectable. Preserve stronger explicit revocations after
reopen or concurrent edits. Validate revision and authority at the same
dispatch admission boundary. Give operators an explicit refresh or
reattach path for stale selections.

[ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
enables [development validation](../../roadmap/phases/mvp-7/results.md)
in the standard interactive build. Eligible operators can review and
save exact [network attachments](../cli/mcp-management.md#network-attachments-in-chat).
Production qualification remains open. Supplying `--config` disables
these built-in network profiles. In Ask and Accept Edits, require
once-only review of each call. In interactive Auto, expose only tools
with a separate current unattended decision for the attachment and
recipients. Global Auto acceptance and the command reviewer supply
no server-specific authority. Plan and one-shot runs omit attachments.
Refuse a stale call before dispatch.

Compare live tool identity, schema and selected set at connection and
admission. A listing-only refresh may show new and changed tools,
including on a Bearer connection. Discovery gives no permission to call
them. Reject a noncanonical schema at tool admission and retain eligible
siblings. An earlier guided search exposes one namespaced tool. It sends
the phrase as query and objective with a requested count of five.
The [account-free default](built-in-tools.md#interactive-web-tools)
uses its own short-lived client and the same guarded send boundary.

For an authenticated or individually reviewed Streamable HTTP or SSE
tool call, require the host's `fetch.guarded` transport. It receives the
request without its POST body. Only a successful, single-use
`assertDispatch()` at native entry releases the serialized call.
Each continuation GET requires its own check with the same dispatch
identity and response allowance, and receives no body. Local WebSocket
uses a native send guard. Refuse a missing guard, stale approval,
expired lifetime or cancelled call before release. The dispatch guard
checks elapsed time on a monotonic clock around host admission. A delayed
timer cannot extend the 60-second tool call or the shorter 15-second
guided search. Once a call may
have left, keep [uncertain outcomes](tool-registry.md#interactive-web-projections)
distinct from a proven failure before send.

Record each local stdio attachment decision with an independent marker
bound to its subject, revision, state and exact approval payload. The host
publishes the private marker before the SQLite decision under the same
operator claim. Missing or mismatched markers require review and clear
live authority. Attachment and credential review tokens identify the exact
local decision and its independent marker. A managed change advances the
marker for its registration. Unrelated changes to operator TOML preserve
the current proof. At native stdio spawn and send, hold the claim through
native admission and check the scoped decision, registration and applicable
live tool listing under that claim. After a restrictive
change, leave already dispatched calls on their normal outcome path.

### Discovery cache and registry boundaries

Store complete normalized discovery evidence under the private operator
directory `~/.relavium/mcp-cache/v1/`, with one file named by SHA-256 of the
canonical connection key. Include transport, normalized destination or stdio
proof, registration and credential revisions, the negotiated protocol, and a
digest of the peer version. Use owner-only directories/files and bounded atomic publication.
Serialize competing publishers per key and retain the newer complete
observation. Admit at most the existing discovery count and schema limits,
a 2 MiB record and 64 retained records per operator. The same slot can instead hold a
private ordering record (`retired-v1`, opaque connection digest, excluded
start time and observation time). It contains no server data and supplies
no evidence. Count it against the same limits. Reclaim expired records
first, then the oldest observations. Protect an ordering record until
the last excluded check has aged out of the one-hour publication window.
If all slots are protected, skip optional publication. A complete result is fresh for at most
one hour. Use fixed timestamps, reason codes and safe labels to distinguish
complete, partial, stale and invalid observations. Keep only the complete
projection in this cache. A fully enumerated listing may still contain
unadmittable descriptors. A previously reviewed tool now missing or refused
in that listing is retired independently of tools with matching proof.

Apply the existing tool schema compiler, semantic refusals and text
sanitizer before deriving the cache projection. Persist digests of the
namespaced tool identities and the normalized input schemas. Validate that
projection and the negotiated protocol on load. Persist no server text,
secrets, arguments, tool results, live connections or grants. Reject linked, corrupt,
over-limit or incompatible entries as misses. Local management may show a
miss and a refresh action without opening a connection. Cache corruption
does not change recorded authority. Authority corruption refuses dispatch.

Keep initialization and spawn consent at the existing session/run boundary.
A live initialization and fresh tool listing must establish identity and
schema for new registry assembly and attachment approval. Cache can paint
local management immediately. Scope validation still precedes provider
request assembly. If a server notifies `tools/list_changed`, the connection
changes or a schema-related refusal arrives, invalidate affected observations
and fence affected calls until fresh validation. Rediscover at the next
safe turn or tool-round boundary. Keep only the already-reviewed tools whose
live identities and schemas still match. A mismatch retires the affected
reviewed tools in the observing project until explicit new approval. A provider dispatch whose prepared
tool advertisement has become stale refuses before native request entry. During a healthy connection without a notification,
an unannounced remote change may remain undetected until explicit refresh,
reconnect, expiry or a refusal. The host checks the latest admitted live
schema on every dispatch and retires an older grant as soon as it learns of a
difference. Lazy connect remains a separate decision.

#### Optional discovery display index

[ADR-0223](../../decisions/0223-separate-configuration-from-effective-access-in-the-cli.md)
allows the interactive browser to remember admitted names. The
digest-only v1 file still owns the observation. A single private sibling
file `~/.relavium/mcp-cache/display-v1` pairs each connection key with
the digest of its entire validated v1 observation, including registration,
protocol, peer, times and ordered tool digests. From the very same
admission map take the tool digest and at most the admitted ID and
original name in position order. Use an opaque position and fixed reason
for unsafe, altered or ambiguous names. Never store descriptions, schemas,
values, credentials or arbitrary server prose here.

Checksum the canonical version, connection, full observation digest
and ordered display rows together with a distinct domain. This detects
accidental corruption. It cannot prove an original name from a mapped
ID. Recheck positions, digests, unique IDs, name mapping and text safety
on read. Do not reconstruct a wire name from a normalized identifier.
Ambiguity, including two indistinguishable observations with different
original names, requires an opaque result or fresh check.

Only the winning complete check can publish display data. A previous
observation with an equal or later start supersedes a check. Under the
same operator claim, verify the registration and connection revision,
current discovery generation, cancellation and claim at publication.
Commit the digest record first. A display write failure can leave a
dated count. Revalidate the same winner and partition before showing
names. An explicit partial listing supersedes strictly older observations.
Record the exclusion through the partial check's start even on an empty
slot. A complete check contradicting older evidence excludes earlier
starts and can still publish its own result. A saved observation that
already won a tie stays in place. A delayed writer must respect these
exclusions and the original one-hour window. A failure before observation
can preserve unchallenged evidence for its remaining lifetime. Runtime
notifications still retire only the generation they observed.

Retain up to 64 connections and 256 positions per connection. Count
serialized UTF-8 bytes including headers and orphans. The display file
has a 2 MiB limit and each v1 observation with its display entry must
fit in 2 MiB. The combined operator limit remains 128 MiB. Reclaim
orphans and expired entries first, then oldest observation time with
a stable connection key tie break. Require bounded directory access and
owner checks. Stage one bounded replacement at a time, atomically
replace it and remove abandoned staging files under the claim. Never
publish on an incomplete inventory or extend the budget on cleanup failure.

An expired, invalidated or changed proof cannot supply a name. Before
claiming cross-process retirement, require durable invalidation or an
observably changed registration or credential revision. If cleanup is
uncertain, report it and retire local names. Detach and Stop Auto change
separate permissions. Check freshness again while browsing. Preserve
unsupported, empty, partial and unavailable observations separately.
A missing index or earlier client can leave just a dated count and
an explicit check action. Browsing never starts a program or connection,
reads a credential value or sends a model request. A highlighted name
is a navigation hint. Attachment and execution still require fresh
evidence from their existing owners.

### Cancellation and outcomes

Use the existing finite signal path through the manager and SDK transport.
A pre-dispatch cancellation sends no tool call. If a call was dispatched,
request protocol cancellation where supported and retain the distinction
between local cancellation and a remotely confirmed outcome. A late response
cannot reopen the operation. An ambiguous effect stays inspectable and is
ineligible for automatic retry. Exercise actual CLI entry points with the
existing SDK transport and a controlled remote fixture.
[MCP cancellation specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/utilities/cancellation)
