# Roadmap — Phases

> Status: Living

One file per **build phase**. Each is a self-contained unit of work — an H1, a
`> Status:` line, a goal, scope (in / explicitly out), an ordered work breakdown
with per-workstream acceptance, in-phase milestones, dependencies, an exit gate,
and risks.

When recording a merge or a change of scope, update the phase status, this
index and the live roadmap together in the same commit. Include an explicit
as-of date and link to the decision or merge checkpoint. Keep the original
plan dated separately from what shipped.

This index only **maps** the phase files; it never restates them. The central
roadmap — the phase dependency graph, the global milestone spine, the critical
path, and the cross-phase invariants — and the canonical **product-phase vs
build-phase** disambiguation live one level up in
[../README.md](../README.md). What is active *right now* is in
[../current.md](../current.md).

Follow the dependencies and exit gates in each plan. [ADR-0252](../../decisions/0252-allow-isolated-managed-development.md)
permits isolated Phase 5 development during Product Phase 1. Real integration,
release and Phase 6 retain their gates. Milestones are phase-relative.

| Build phase | File | Product phase | Goal |
|-------------|------|---------------|------|
| 0 | [phase-0-foundations.md](phase-0-foundations.md) | Phase 1 | Turborepo + pnpm monorepo, tooling, CI, and the `@relavium/shared` Zod schemas — the foundation every package builds on. |
| 1 | [phase-1-engine-and-llm.md](phase-1-engine-and-llm.md) | Phase 1 | The pure-TS engine (`@relavium/core`) and `@relavium/llm` — YAML→DAG parse, run loop, checkpoint/resume, retry, the provider seam + adapters. The most important phase. |
| 2 | [phase-2-cli.md](phase-2-cli.md) | Phase 1 | The terminal CLI (`relavium`) — the engine's first real consumer and its regression harness, proving the engine end-to-end before any UI. |
| 2.5 | [phase-2.5-cli-consolidation.md](phase-2.5-cli-consolidation.md) | Phase 1 | CLI consolidation — a conversation-first **Home** at the bare invocation, a slash palette, reseat-less chat modes with per-tool approval, plus the bounded engine amendments and docs-debt Phase 2 deferred. Fixes the capability-gap root cause. |
| 2.5.5 | [phase-2.5.5-hardening-and-remediation.md](phase-2.5.5-hardening-and-remediation.md) | Phase 1 | Hardening and remediation interstitial — the verified findings of the 2026-07-19 full-project review that are not a natural fit for an open 2.6 workstream: engine/LLM/persistence hardening, the CLI operator-safety net, terminal safety, docs accuracy, and CI/test-infrastructure. Runs concurrently with Phase 2.6, remediating the pre-2.6 codebase; not a blocker of it. |
| 2.6 | [phase-2.6-conversational-authoring.md](phase-2.6-conversational-authoring.md) | Phase 1 | Conversational authoring and the first-class CLI — a full-screen Home-managed CLI with conversational workflow authoring, management browsers, competitor-breadth tools, child-session orchestration, nested workflows, settings/theming/i18n, and the run-ops resume follow-up. The phase that makes `relavium` a complete terminal product. |
| 2.6.5 | [phase-2.6.5-core-reliability-remediation.md](phase-2.6.5-core-reliability-remediation.md) | Phase 1 | Core reliability interlude. [PR #92](https://github.com/HodeTech/Relavium/pull/92) merged with approved deferrals. |
| 2.6 · MVP-11 | [mvp-11.md](mvp-11.md) | Phase 1 | An MVP inside Phase 2.6, kept in its own file: one surface language for the CLI — centred popups for every user-started report, setting and form (`/doctor` first), bottom sheets with the wait clock for system-started questions, an intentionally ordered slash palette, the calm Home, the matching chat and a reviewed first run, one key grammar and glyph table. Merged in [PR #103](https://github.com/HodeTech/Relavium/pull/103) after MVP-8 (D79–D82). |
| 2.6 · MVP-5 | [mvp-5.md](mvp-5.md) | Phase 1 | An MVP inside Phase 2.6, kept in its own file: context and parity, expanded to ten units under D102 — the request foundation (baseline harness, prompt caching, the labelled context region), a fast auto flow (command classes, `git_inspect`, family grants, a decision record), repository instruction files, Notes (project and global), skills and scoped rules, undo, OS confinement (spike-gated), the type-ahead queue with `--model` and one-shot `-p`, [operator settings](mvp-5/unit-10-settings.md) and an opt-in reviewer. [Merged in PR #104](mvp-5/implementation-log.md#pr-104-merge-checkpoint-2026-12-05). Automatic confinement still depends on platform qualification. |
| 2.6 · MVP-6 | [mvp-6.md](mvp-6.md) | Phase 1 | Shared authoring validation, reviewed conversational workflow creation, and named session inputs. See the [PR #105 checkpoint and follow-up](mvp-6/README.md). |
| 2.6 · MVP-7 | [mvp-7.md](mvp-7.md) | Phase 1 | Search, page reading, G30 and network MCP [merged in PR #107](mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15). [Production qualification](mvp-7/results.md#what-remains-to-qualify) is open. |
| 2.6 · MVP-9 | [mvp-9.md](mvp-9.md) | Phase 1 | Complete on `main` through [PR #106](mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13) and [PR #108](mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16). The public browser and manual signed setup are live. |
| 2.6 · MVP-12 | [mvp-12.md](mvp-12.md) · [Unit guide](mvp-12/README.md) | Phase 1 | In qualification under D106. See [integrated results](mvp-12/results.md). Readability, recovery, Activity, [dynamic workflows](mvp-12/dynamic-workflows.md), [live model choice](mvp-12/worker-choice.md), [agent continuity](mvp-12/agent-continuity.md), Web and MCP management, usable decisions and human output. |
| Repository | [open-source-review.md](open-source-review.md) | Cross-phase | Public repository review plan. Open source approval remains pending. |
| 2.6 · MVP-10 | [mvp-10.md](mvp-10.md) | Phase 1 | [Published and verified](mvp-10.md#verified-publication) on 2026-12-24. M3.5 and M2.6-1 complete. |
| 2.6 · CLI distribution | [cli-native-distribution.md](cli-native-distribution.md) | Phase 1 | Paused during private rehearsal. [Implementation and qualification](cli-native-distribution/implementation-log.md). |
| 2.6 · Runtime | [node-runtime-upgrade.md](node-runtime-upgrade.md) | Phase 1 | Historical analysis behind the Node floor change in ADR-0067. |
| 2.6 · Command isolation | [command-isolation.md](command-isolation.md) | Phase 1 | On `main` through PR #110. Platform qualification is tracked separately. |
| 2.7 | [phase-2.7-agent-workflow-coordination.md](phase-2.7-agent-workflow-coordination.md) | Phase 1 | Planned agent and workflow coordination. See the [delivery order](phase-2.7-agent-workflow-coordination.md#delivery-order) and [qualification matrix](phase-2.7-agent-workflow-coordination.md#qualification-matrix). |
| 3 | [phase-3-desktop.md](phase-3-desktop.md) | Phase 1 | The Tauri v2 desktop **agent-management center** — canvas, run monitoring, keychain, Rust-delegated LLM egress (not an IDE). |
| 4 | [phase-4-vscode.md](phase-4-vscode.md) | Phase 1 | The standalone VS Code extension — inline triggering and gate handling, bundling the engine in-process. |
| 5 | [phase-5-managed-inference.md](phase-5-managed-inference.md) | **Phase 2** | Relavium clients, official provider reader, device login, local Managed execution and acceptance evidence for the Portal roadmap. |
| 6 | [phase-6-cloud-execution-portal.md](phase-6-cloud-execution-portal.md) | **Phase 2** | Cloud execution workers running the engine server-side, the control-plane web portal, and team/RBAC/enterprise. |
| 7 | [phase-7-hub-marketplace.md](phase-7-hub-marketplace.md) | **Phase 2** | **Draft** — Relavium Hub: an agent/workflow marketplace where users discover, install, publish, and share agents and workflows. Public listings, private org registries, curated starter packs, and a `relavium hub` CLI surface. |

Part of [roadmap/](../README.md).
