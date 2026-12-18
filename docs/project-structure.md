# Project Structure

- **Status**: Accepted
- **Related**: [tech-stack.md](tech-stack.md), [roadmap/README.md](roadmap/README.md), [architecture/shared-core-engine.md](architecture/shared-core-engine.md)

Relavium uses Turborepo and [pnpm workspaces](../pnpm-workspace.yaml).
The [CLI](../apps/cli/package.json) and [six shared packages](#packages)
have workspace manifests. The root `package.json` holds development tools.

The desktop app, VS Code extension and shared UI library have placeholder
directories. The portal and API are planned for **Phase 2**. The layout
below includes these plans. Each product surface will use the same engine
for chat and workflows. The CLI already uses both entry points.

## Layout

```mermaid
flowchart TD
    subgraph packages
        shared["packages/shared<br/>Zod schemas + types"]
        llm["packages/llm<br/>provider adapters"]
        core["packages/core<br/>workflow engine"]
        authoring["packages/authoring<br/>authored document validation"]
        db["packages/db<br/>Drizzle schema"]
        mcp["packages/mcp<br/>inbound MCP client"]
        ui["packages/ui<br/>planned React components"]
    end
    subgraph apps
        desktop["apps/desktop<br/>planned Tauri v2"]
        vscode["apps/vscode-extension<br/>planned"]
        cli["apps/cli"]
        portal["apps/portal (Phase 2)"]
        api["apps/api (Phase 2)"]
    end

    shared --> llm --> core
    shared --> core
    core --> authoring
    shared --> authoring
    shared --> mcp
    core --> mcp
    shared --> db
    shared --> cli
    llm --> cli
    mcp --> cli
    authoring --> cli
    core --> desktop
    core --> vscode
    core --> cli
    core --> api
    ui --> desktop
    ui --> vscode
    ui --> portal
    db --> desktop
    db --> cli
    db --> api
    api --> portal
```

## Apps

| Path | Role |
|------|------|
| `apps/desktop` | Tauri v2 desktop app. `src-tauri/` holds Rust commands + plugin config; `src/` holds the React + Vite frontend (canvas, ReactFlow nodes, Zustand stores, run UI). Calls `@relavium/core` via Tauri IPC, OS APIs (keychain, fs, tray) via Tauri plugins. |
| `apps/vscode-extension` | VS Code extension. `src/extension.ts` is the activation entry; `src/engine/` bundles the in-process engine (imports `@relavium/core`); `src/panels/` holds WebviewPanel React UIs. Published as `relavium.relavium`. |
| `apps/cli` | Terminal CLI. `commander.js` entry with `run / list / create / import / export / status / logs / gate` (and `chat / chat-resume / chat-list / chat-export` *(build phase 2 — still Product Phase 1)*) subcommands; `ink` for streaming TUI. Installed via `npm i -g relavium`. |
| `apps/portal` | **Phase 2.** Cloud web portal — Vite + React SPA, TanStack Router routes. A **control plane** (dashboards, usage, quota, governance, run history, gate inbox); it uses `packages/ui` components but **not** the workflow-designer canvas — workflow authoring stays on the desktop/VS Code surfaces. Calls `apps/api` over HTTPS. |
| `apps/api` | **Phase 2.** Cloud backend — Hono on Bun, wraps `@relavium/core` with BullMQ dispatch + Redis-stream SSE, Postgres via Drizzle. Holds BullMQ worker pools. |

## Packages

All six shared packages have a `package.json`. The [UI placeholder](../packages/ui/README.md)
contains only a README.

| Path | Role |
|------|------|
| `packages/core` | **`@relavium/core`** — the shared execution engine and the single most important package. Exports **two co-equal entry points** — `WorkflowEngine` (the workflow runner) and `AgentSession` (the conversational agent entry point) — plus `AgentRunner`, `WorkflowYAMLParser`, `ToolRegistry`, `RunEventBus` (the `ToolNormalizer` lives in `packages/llm`, behind the seam — see the row below). Both entries share the `ToolRegistry`, the `@relavium/llm` seam, and the event bus. **Zero platform-specific imports** — runs identically in the Tauri WebView, VS Code extension host, Node.js CLI, and Bun API. See [architecture/shared-core-engine.md](architecture/shared-core-engine.md) and the [AgentSession contract](reference/contracts/agent-session-spec.md). |
| `packages/authoring` | **`@relavium/authoring`** — pure artifact construction and shared pre-flight, depending on shared/core. CLI hosts own filesystem and catalog reads. [ADR-0058](decisions/0058-relavium-authoring-package-and-conversational-authoring.md). |
| `packages/shared` | **`@relavium/shared`** — Zod schemas, TypeScript types, constants used everywhere (`WorkflowSchema`, `AgentSchema`, `RunSchema`, `NodeSchema`, `EdgeSchema`, `RunEvent`, `CostEvent`, `HumanGateEvent`). No runtime deps except zod. |
| `packages/llm` | **`@relavium/llm`** — provider adapters (`AnthropicAdapter`, `GeminiAdapter`, and a shared OpenAI-compatible adapter serving both OpenAI and DeepSeek via a custom `baseURL`) normalizing streaming, tool calls, and usage tokens to the canonical format. Houses `ToolNormalizer`, `CostTracker`, `FallbackChain`. Three adapters, per [tech-stack.md](tech-stack.md) and ADR-0011. |
| `packages/db` | **`@relavium/db`** — Drizzle schema + migrations. Same table names and column types for SQLite (local) and Postgres (cloud), different driver. See [reference/shared-core/database-schema.md](reference/shared-core/database-schema.md). |
| `packages/mcp` | **`@relavium/mcp`** — the inbound MCP client: the SDK fence and the network transports behind the SSRF pre-connect floor (the JSON-Schema→Zod compiler moved to `@relavium/shared`, [ADR-0092](decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md) §1) ([ADR-0052](decisions/0052-inbound-mcp-client-package-lifecycle-registration.md), [ADR-0053](decisions/0053-mcp-network-transport-egress-security.md)). |
| `packages/ui` | **Planned for desktop.** The desktop and VS Code canvases will share ReactFlow nodes and edges. The **Phase 2** portal will use only the shadcn/ui components and Tailwind configuration. |

## Build Order

The engine is the critical path; surfaces are built only after it is proven.
The full sequencing rationale, milestones, and week targets live in
[roadmap/README.md](roadmap/README.md). In short:

1. `packages/shared` + `packages/llm` + `packages/core` — engine first.
2. `apps/cli` — proves the engine; fastest to ship; becomes the test harness.
3. `apps/desktop` (Tauri) + `packages/ui` — the main surface.
4. `apps/vscode-extension` — developer-workflow integration.
5. `apps/api` + `apps/portal` — **Phase 2** cloud layer.

> Never build surface code before the core engine is tested. The CLI exists in
> part to validate the engine API ergonomics before UI complexity is introduced.
