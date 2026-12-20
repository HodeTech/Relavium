# Architecture overview

```mermaid
flowchart TB
    subgraph Surfaces["Surfaces (UI / entry points)"]
        Desktop["Planned desktop app<br/>Tauri v2 (Rust shell + React WebView)<br/>ReactFlow canvas · run monitor · cost"]
        VSCode["Planned VS Code extension<br/>standalone · bundles the engine"]
        CLI["CLI<br/>commander.js + ink"]
        Portal["Proposed web portal<br/>(Phase 2)"]
    end

    subgraph Packages["Shared packages (TypeScript, surface-agnostic)"]
        Core["packages/core<br/>WorkflowEngine (workflow runs) +<br/>AgentSession (chat) — two entry points ·<br/>DAG runner · checkpoint/resume · RunEventBus"]
        LLM["packages/llm<br/>LLMProvider seam · adapters over official SDKs<br/>fallback chains · cost · tool normalize"]
        Shared["packages/shared<br/>Zod schemas + types"]
        DB["packages/db<br/>Drizzle schema (SQLite + planned Postgres)"]
        Authoring["packages/authoring<br/>artifact construction and validation"]
        MCP["packages/mcp<br/>inbound MCP client · SDK fence<br/>SSRF-floored transports"]
        UI["packages/ui<br/>planned components"]
    end

    subgraph Local["Local machine (Phase 1)"]
        SQLite["SQLite<br/>workflows · agents · runs · costs"]
        Keychain["OS keychain<br/>API keys"]
        FS["Filesystem<br/>.relavium/*.relavium.yaml"]
    end

    Providers["LLM providers<br/>Anthropic · OpenAI · Gemini · DeepSeek"]

    subgraph Cloud["Cloud layer (Phase 2 — optional)"]
        API["Execution API<br/>delegated access"]
        Postgres["PostgreSQL 16"]
        Redis["Redis 7 (queues + streams)"]
    end

    Desktop --> Core
    VSCode --> Core
    CLI --> Core
    CLI --> Authoring
    Authoring --> Core
    Authoring --> Shared
    Portal -.-> API
    Core --> LLM
    Core --> Shared
    LLM --> Shared
    CLI --> DB
    DB --> Shared
    CLI --> MCP
    MCP --> Core
    MCP --> Shared
    DB --> SQLite
    CLI --> Keychain
    CLI --> FS
    LLM -->|HTTPS, direct from machine| Providers
    API -.-> Core
    API -.-> Postgres
    API -.-> Redis
    API -.->|HTTPS| Providers
```

The CLI uses the shared engine and LLM layer for chat and workflows.
Desktop and VS Code are [planned surfaces](../project-structure.md#apps).
The proposed Phase 2 web portal manages cloud runs through the execution
API. Local execution has no account or cloud dependency.

> This is a **logical package-dependency** map, not a per-host data flow. On the
> planned desktop the keychain read and the authenticated provider egress do **not** happen
> in the WebView: `@relavium/llm` hands a request shape + key *reference* to the Rust
> `llm_stream` command, which reads the key and makes the HTTPS call (the raw key
> never enters the WebView). See [local-first-and-security.md](local-first-and-security.md)
> for the desktop trust-boundary diagram and [ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md).

> **Two engine entry points.** `packages/core` exposes `WorkflowEngine` (the DAG
> runner for a committed workflow) **and** `AgentSession` (a multi-turn chat that
> wraps the agent runner) as co-equal entry points on the *same* substrate — the
> `RunEventBus`, the `ToolRegistry`, and the `@relavium/llm` seam. A workflow run
> enters through one, a chat session through the other; both reuse the same node,
> tool, and streaming machinery. The session contract is in
> [../reference/contracts/agent-session-spec.md](../reference/contracts/agent-session-spec.md)
> and the surface story is in [agent-sessions.md](agent-sessions.md).

## Context

The shape of Relavium is fixed by a small set of decisions, recorded as ADRs and
summarized in [../tech-stack.md](../tech-stack.md):

- The planned desktop app uses **Tauri v2**. See
  [ADR-0001](../decisions/0001-tauri-v2-over-electron.md). It is an agent
  *management* center, not an IDE (see
  [../product-constraints.md](../product-constraints.md)).
- Planned web frontends use **Vite + React 19 + TanStack Router**, not Next.js, because
  SSE streaming and the ReactFlow canvas are incompatible with RSC/edge runtime.
- The workflow engine is a **pure-TypeScript** package (`packages/core`), not a
  Python/LangGraph service and not a Hono/Next.js executor.
- Multi-LLM access goes through Relavium's own **`@relavium/llm`** abstraction in
  `packages/llm` — thin hand-rolled adapters over each provider's official TS SDK
  behind one owned, provider-agnostic seam, with no 3rd-party framework.
- Local data is **SQLite + Drizzle**; API keys live in the **OS keychain**.

These constraints leave a clear structure: one shared engine, several thin
surfaces, local-first storage, and a Phase-2 cloud layer that wraps — never
replaces — the engine.

## The four surfaces

The CLI runs today. The desktop and VS Code directories are
[placeholders](../project-structure.md#apps). Their designs reuse the shared
engine. The proposed web control plane delegates execution to workers.

| Surface | Shell | How it runs the engine | Role |
|---------|-------|------------------------|------|
| **Desktop app** (planned) | Tauri v2 (Rust + React WebView) | Engine runs **in the WebView's JS runtime**; run events are produced and consumed WebView-side (no IPC). Only the authenticated LLM egress is delegated to a Rust command, which streams `StreamChunk` frames back — the raw key never enters the WebView ([ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md)) | Visual canvas, agent config, run monitoring, cost tracking. See [desktop-architecture.md](desktop-architecture.md). |
| **VS Code extension** (planned) | VS Code Extension Host (Node) | Engine bundled in-process; no desktop app required | Inline triggering (right-click a file → run), status-bar monitor, sidebar panels. |
| **CLI** | Node + Commander + Ink | Calls the engine directly and renders the terminal UI with Ink | [Home, chat, workflows and scripting](../reference/cli/commands.md). Also serves as the engine integration-test harness. |
| **Web portal** (proposed) | Vite + React SPA (browser) | **Phase 2 only** — talks to the execution API over HTTPS; engine runs in cloud workers | Usage, quota, team sharing, cloud-triggered runs. Not where local workflows run. |

## The shared packages

The monorepo (Turborepo + pnpm) centers on a few surface-agnostic packages —
canonical definitions and per-package purpose are in
[../project-structure.md](../project-structure.md):

- **`packages/core`** — the single most important package. It parses workflow
  YAML, builds the DAG run plan, executes nodes (including the
  orchestrator-as-node), checkpoints state, and emits run events on a
  `RunEventBus`. It has **zero platform-specific imports** so future hosts
  can reuse the CLI's engine. See [shared-core-engine.md](shared-core-engine.md).
- **`packages/authoring`** — constructs and validates authored artifacts.
  The CLI supplies filesystem and catalog access ([ADR-0058](../decisions/0058-relavium-authoring-package-and-conversational-authoring.md)).
- **`packages/llm`** — Relavium's own provider abstraction: a provider-agnostic
  `LLMProvider` seam implemented by thin adapters over each provider's official TS
  SDK (Anthropic and Gemini dedicated; OpenAI and DeepSeek share one
  OpenAI-compatible adapter), giving unified streaming for Anthropic / OpenAI /
  Gemini / DeepSeek plus fallback chains, tool-schema normalization, and cost
  accounting — no 3rd-party framework, and no vendor type crosses the seam. See
  [multi-llm-providers.md](multi-llm-providers.md).
- **`packages/mcp`** — the inbound MCP client: the SDK-fenced package and the
  `http`/`sse`/`websocket` transports behind the SSRF pre-connect floor
  ([ADR-0052](../decisions/0052-inbound-mcp-client-package-lifecycle-registration.md), [ADR-0053](../decisions/0053-mcp-network-transport-egress-security.md)).
  The dependency-free JSON-Schema→Zod compiler it used to own moved to `@relavium/shared`, because an
  authored `output_schema` needs it too and `packages/mcp` depends on `packages/core`, not the other way
  round ([ADR-0092](../decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md) §1).
- **`packages/shared`** — the Zod schemas and TypeScript types every package
  imports (workflow, agent, run, node, edge, run-event, cost-event). The schema
  shapes are documented under [../reference/contracts/](../reference/contracts/).
- **`packages/db`** — Drizzle schema and migrations for local SQLite.
  Postgres is a planned cloud target. See
  [../reference/shared-core/database-schema.md](../reference/shared-core/database-schema.md).
- **`packages/ui`** — [placeholder](../../packages/ui/README.md) for planned
  desktop and VS Code components. It has no package manifest.

## Local data (Phase 1)

In Phase 1 the user's machine is the entire backend:

- The CLI uses **SQLite** through `better-sqlite3` for workflows, agents,
  run history, run events, and cost records. DDL lives in
  [../reference/shared-core/database-schema.md](../reference/shared-core/database-schema.md).
- **OS keychain** (macOS Keychain / Windows Credential Manager / libsecret)
  stores provider API keys. They are never written to disk in plaintext and never
  sent to the frontend. See
  [local-first-and-security.md](local-first-and-security.md) and
  [../reference/desktop/keychain-and-secrets.md](../reference/desktop/keychain-and-secrets.md).
- **The filesystem** holds the git-committable `.relavium/*.relavium.yaml`
  workflow files and `*.agent.yaml` agent files — the
  [workflow-yaml-spec.md](../reference/contracts/workflow-yaml-spec.md) and
  [agent-yaml-spec.md](../reference/contracts/agent-yaml-spec.md) define them.

## End-to-end data flow

This diagram shows the CLI path and the planned desktop and VS Code variants
of a *workflow run*. A *chat session* enters through `AgentSession`
instead of `WorkflowEngine` but shares this same provider-streaming and event path;
its lifecycle is detailed in [agent-sessions.md](agent-sessions.md):

```mermaid
sequenceDiagram
    participant U as User (canvas / CLI / VS Code)
    participant E as packages/core (WorkflowEngine)
    participant L as packages/llm (LLMProvider seam)
    participant T as injected transport<br/>(direct fetch / Rust llm_stream)
    participant P as LLM provider
    participant DB as SQLite

    U->>E: start(workflowId, input)
    E->>E: WorkflowYAMLParser validates YAML
    E->>E: build DAG RunPlan
    loop per ready node
        E->>L: run agent node (model + messages + tools)
        Note over L,T: Node surfaces: direct fetch (key resolved in-process)<br/>Desktop: Rust llm_stream (request + key ref; Rust reads key, attaches Authorization)
        L->>T: stream request (AbortController-guarded)
        T->>P: streaming HTTPS
        P-->>T: token stream
        T-->>L: StreamChunk frames
        L-->>E: tokens on the host RunEventBus
        E-->>U: surface renderer paints tokens<br/>(WebView-side bus / postMessage / ink)
        E->>DB: checkpoint on node completion
    end
    E->>DB: write final output + cost record
    E-->>U: run complete
```

Key points:

- Surfaces subscribe to the engine's `RunEventBus` and render events the same way;
  the event contract is the [SSE event schema](../reference/contracts/sse-event-schema.md).
  In the desktop design the engine runs in the WebView, so its bus is WebView-side and run
  events do **not** cross IPC ([ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md));
  in the cloud they are delivered over HTTP SSE.
- LLM calls go from the user's machine to the provider in Phase 1 with no Relavium
  server in the path. On the Node-style surfaces the adapter calls the provider
  directly. The **desktop design** delegates authenticated egress to a Rust
  command that holds the key reference, reads the key from the keychain, and streams
  `StreamChunk` frames back — so the raw key never enters the WebView
  ([ADR-0018](../decisions/0018-desktop-execution-and-rust-egress.md)).
- State is checkpointed to SQLite at each node boundary, which is what makes
  resume-after-crash and retry-from-node possible. See
  [execution-model.md](execution-model.md).

## The Phase-2 cloud layer (preview)

> Phase 2 is **not shipped in Phase 1**. It is included here only to show that the
> architecture is designed for it.

The proposed Phase 2 architecture integrates execution services with
a web control plane. [Ownership](../roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review)
remains open. The same `packages/core` engine is invoked through BullMQ jobs on
Redis instead of direct function calls, state moves to PostgreSQL, and run events
stream over HTTP SSE via Redis Streams. A user can link a cloud account and choose
*per workflow* whether to run locally or in the cloud — the engine exposes an
identical interface in both modes. Details and the transparent switch are in
[cloud-phase-2.md](cloud-phase-2.md).

## Where to go next

- [shared-core-engine.md](shared-core-engine.md) — the engine internals.
- [execution-model.md](execution-model.md) — how one run executes locally.
- [local-first-and-security.md](local-first-and-security.md) — the trust model.
- [../project-structure.md](../project-structure.md) — the full monorepo layout.
