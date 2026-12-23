# Project Structure

- **Status**: Accepted
- **Related**: [tech-stack.md](tech-stack.md), [roadmap/README.md](roadmap/README.md), [architecture/shared-core-engine.md](architecture/shared-core-engine.md)

Relavium uses Turborepo and [pnpm workspaces](../pnpm-workspace.yaml).
The [CLI](../apps/cli/package.json) and [six shared packages](#packages)
have workspace manifests. The root `package.json` holds development tools.

The desktop app, VS Code extension and shared UI library have placeholder
directories without manifests. The CLI already uses both engine entry
points for chat and workflows. The future execution API and web control
plane have no assigned app paths here. See the
[Product Phase 2 ownership review](roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review).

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
    ui --> desktop
    ui --> vscode
    db --> desktop
    db --> cli
```

## Apps

| Path | Role |
|------|------|
| `apps/desktop` | [Placeholder](../apps/desktop/README.md) for the planned Tauri desktop app. The [design](architecture/desktop-architecture.md) places the engine in the WebView and authenticated provider egress in the native host. |
| `apps/vscode-extension` | [Placeholder](../apps/vscode-extension/README.md) for the planned extension with an in-process engine and webview panels. |
| `apps/cli` | Terminal CLI using Commander and Ink. The [command reference](reference/cli/commands.md) covers chat, workflows and Home. |

## Packages

All six shared packages have a `package.json`. The [UI placeholder](../packages/ui/README.md)
contains only a README.

| Path | Role |
|------|------|
| `packages/core` | **`@relavium/core`** — the shared execution engine and the single most important package. Exports **two co-equal entry points** — `WorkflowEngine` (the workflow runner) and `AgentSession` (the conversational agent entry point) — plus [public exports](../packages/core/src/index.ts) including `createAgentNodeExecutor`, `parseWorkflow`, `createToolRegistry` and `RunEventBus` (the `ToolNormalizer` lives in `packages/llm`, behind the seam — see the row below). Both entries share the `ToolRegistry`, the `@relavium/llm` seam, and the event bus. **Zero platform-specific imports** — runs identically in the Tauri WebView, VS Code extension host, Node.js CLI, and Bun API. See [architecture/shared-core-engine.md](architecture/shared-core-engine.md) and the [AgentSession contract](reference/contracts/agent-session-spec.md). |
| `packages/authoring` | **`@relavium/authoring`** — pure artifact construction and shared pre-flight, depending on shared/core. CLI hosts own filesystem and catalog reads. [ADR-0058](decisions/0058-relavium-authoring-package-and-conversational-authoring.md). |
| `packages/shared` | **`@relavium/shared`** — Zod schemas, TypeScript types, constants used everywhere (`WorkflowSchema`, `AgentSchema`, `RunSchema`, `NodeSchema`, `EdgeSchema`, `RunEvent`, `CostEvent`, `HumanGateEvent`). No runtime deps except zod. |
| `packages/llm` | **`@relavium/llm`** — provider adapters (`AnthropicAdapter`, `GeminiAdapter`, and a shared OpenAI-compatible adapter serving both OpenAI and DeepSeek via a custom `baseURL`) normalizing streaming, tool calls, and usage tokens to the canonical format. Houses `ToolNormalizer`, `CostTracker`, `FallbackChain`. Three adapters, per [tech-stack.md](tech-stack.md) and ADR-0011. |
| `packages/db` | **`@relavium/db`** — Drizzle schema + migrations. Same table names and column types for SQLite (local) and Postgres (cloud), different driver. See [reference/shared-core/database-schema.md](reference/shared-core/database-schema.md). |
| `packages/mcp` | **`@relavium/mcp`** — the inbound MCP client: the SDK fence and the network transports behind the SSRF pre-connect floor (the JSON-Schema→Zod compiler moved to `@relavium/shared`, [ADR-0092](decisions/0092-output-schema-is-validated-by-the-compiler-we-already-own.md) §1) ([ADR-0052](decisions/0052-inbound-mcp-client-package-lifecycle-registration.md), [ADR-0053](decisions/0053-mcp-network-transport-egress-security.md)). |
| `packages/ui` | **Planned for desktop.** The desktop and VS Code canvases will share ReactFlow nodes and edges. Any Portal reuse depends on the Product Phase 2 review. |

## Build Order

The engine is the critical path; surfaces are built only after it is proven.
The full sequencing rationale, milestones, and week targets live in
[roadmap/README.md](roadmap/README.md). In short:

1. `packages/shared` + `packages/llm` + `packages/core` — engine first.
2. `apps/cli` — proves the engine; fastest to ship; becomes the test harness.
3. `apps/desktop` (Tauri) + `packages/ui` — the main surface.
4. `apps/vscode-extension` — developer-workflow integration.
5. **Product Phase 2** — [Managed clients](roadmap/phases/phase-5-managed-inference.md)
   and later cloud execution integration. [ADR-0252](decisions/0252-allow-isolated-managed-development.md)
   permits isolated Managed work in parallel.

> Never build surface code before the core engine is tested. The CLI exists in
> part to validate the engine API ergonomics before UI complexity is introduced.
