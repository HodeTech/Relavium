# Reference — Contracts

The wire- and file-level contracts that every surface (desktop, CLI, VS Code,
portal) must agree on. Each file here is the single canonical home for its
artifact; explanation and tutorials cite these specs rather than restating them.

Part of [reference/](../README.md).

| File | Contract |
|------|----------|
| [workflow-yaml-spec.md](workflow-yaml-spec.md) | The canonical `.relavium.yaml` workflow file format (v1.0 / v1.1) — nodes, edges, triggers, inputs. |
| [workflow-cases.md](workflow-cases.md) | Optional local comparison and decision cases, rehearsal and evidence. |
| [agent-yaml-spec.md](agent-yaml-spec.md) | The `.agent.yaml` agent definition — model, provider, system prompt, retry, fallback chain. |
| [delegation-io.md](delegation-io.md) | Task and result schemas and the delegated worker lifecycle. |
| [agent-session-spec.md](agent-session-spec.md) | The `AgentSession` runtime contract — the agent-first entry point: lifecycle, message shape, context, and the export-to-workflow contract. |
| [sse-event-schema.md](sse-event-schema.md) | The run event stream schema — one canonical union for every surface. Produced and consumed in-process by a WebView-side `RunEventBus` on the desktop (never over a Tauri channel — [ADR-0018](../../decisions/0018-desktop-execution-and-rust-egress.md)); delivered over HTTP SSE in Phase-2 cloud mode. |
| [ipc-contract.md](ipc-contract.md) | Tauri IPC commands + event channel between the Rust backend and the React WebView. |
| [config-spec.md](config-spec.md) | Global `~/.relavium/` and per-project `.relavium/` configuration resolution. |
