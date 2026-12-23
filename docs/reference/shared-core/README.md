# Reference — Shared Core

Contracts for the pure TypeScript engine, the provider seam, local storage and
planned UI state. See the [workspace inventory](../../project-structure.md)
for package ownership and the [core entry point](../../../packages/core/src/index.ts)
for public exports.
Explanation lives in
[architecture/shared-core-engine.md](../../architecture/shared-core-engine.md)
and [architecture/multi-llm-providers.md](../../architecture/multi-llm-providers.md);
these files are the dry reference.

Part of [reference/](../README.md).

| File | Reference |
|------|-----------|
| [agent-runner.md](agent-runner.md) | Agent-node execution and the tool loop. |
| [database-schema.md](database-schema.md) | Local SQLite run history and catalog. |
| [effect-journal.md](effect-journal.md) | Durable tool effects, replay and recovery. |
| [json-schema-subset.md](json-schema-subset.md) | The supported JSON Schema vocabulary. |
| [llm-provider-seam.md](llm-provider-seam.md) | The provider-agnostic `LLMProvider` seam in `@relavium/llm` — the immovable contract no vendor SDK type may cross (request/result/stream types, normalization rules). |
| [provider-and-model-resolution.md](provider-and-model-resolution.md) | Provider identity, route approval, model resolution and budget basis. |
| [provider-protocol-profiles.md](provider-protocol-profiles.md) | Protocol mappings, compatibility presets, discovery and probe qualification. |
| [signed-model-catalog.md](signed-model-catalog.md) | Public catalog, verification, pricing policy, offline import and recovery. |
| [store-shapes.md](store-shapes.md) | The five Zustand store shapes (provider, agent, workflow, ui, run). |
| [node-types.md](node-types.md) | The nine canvas node types plus the engine node-type enum and their props. |
| [expression-sandbox-spec.md](expression-sandbox-spec.md) | The deterministic, resource-capped QuickJS-wasm sandbox contract for `condition` / `transform` / `merge_fn` — scope, allow-list, determinism, caps, and the `sandbox_error` taxonomy (1.AB / [ADR-0027](../../decisions/0027-expression-sandbox.md)). |
| [run-plan.md](run-plan.md) | The `RunPlan` the DAG builder (1.M) compiles from a validated workflow — engine vertices, topological order, dependency edges, per-type config. |
| [built-in-tools.md](built-in-tools.md) | Built-in tools available to local agents (read_file, run_command, web_search, git, …). |
| [tool-registry.md](tool-registry.md) | The engine-side `ToolRegistry` + dispatch and the host-injected `ToolHost` capability seam — policy/mechanism split, dispatch lifecycle, guardrail enforcement, result bounding, untrusted-data taint (1.T / [ADR-0037](../../decisions/0037-engine-tool-execution-boundary.md)). |
| [diagnostic-secret-backstop.md](diagnostic-secret-backstop.md) | The finite secret shapes the LLM diagnostic backstop (`scrubSecrets`) masks in provider errors and CLI diagnostics, and the limits of that list. |
| [mcp-integration.md](mcp-integration.md) | Consuming MCP tools today and the planned server direction. |
| [action-guard-seam.md](action-guard-seam.md) | The optional, host-injected `ActionGuard` seam an external action-governance control plane plugs into at the side-effecting tool boundary: decide/commit/compensate, verdict union, off-by-default ([ADR-0041](../../decisions/0041-external-action-governance-seam.md), Accepted — contract settled, implementation deferred to the Phase-2 enterprise track). |
