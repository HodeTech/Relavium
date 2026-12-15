# MVP-7 design guide

> **2026-12-15 · [ADR-0224](../../../decisions/0224-review-built-in-web-requests-at-use.md)**
> amends the original design below. In built-in chat on the
> [standard build](qualification.md#try-the-standard-build), public page
> reads and account-free search are available on demand. Earlier project
> restrictions and registered connections retain their scope. See the
> [current mode rules](../../../reference/cli/command-permissions.md#interactive-network-actions).

> [Implementation complete on `main`](implementation-log.md#pr-107-merge-checkpoint-2026-12-15) · [Production checks still open](results.md#what-remains-to-qualify) · 2026-12-15

See the [implementation log](implementation-log.md) for decisions and evidence.
Start with the [phase plan](../mvp-7.md) for scope, dependencies, the
current development mode matrix and acceptance by unit. The [current roadmap](../../current.md)
owns live status. This guide covers the CLI side of the
[agent session](../../../glossary.md#core-concepts).

| Page | Use it to |
|---|---|
| [Integrated results](results.md) | Check profile availability, measured outcomes, open qualification work and the handover to MVP-9. |
| [PR 107 corrections](pr-107-corrections.md) | Follow the three reports through their fixes, tests and remaining verification boundaries. |
| [Baseline](baseline.md) | Reproduce the local evidence, compare provider constraints and review alternatives. |
| [Search study](../../../analysis/web-search-2026-12-13.md) | Compare no-account access, free quotas and measured retrieval of official documents. |
| [Auto study](../../../analysis/auto-network-approvals-2026-12-13.md) | Trace [ADR-0216](../../../decisions/0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md) from policy evidence to the [interruption test](qualification.md#auto-interruption-test). |
| [Search implementation guide](search.md) | Apply [ADR-0215](../../../decisions/0215-offer-account-free-search-through-one-selected-route.md) to selection, review, recovery, evidence and offline fixtures. |
| [Optional search backups](search-routing.md) | Review a possible change to the single-provider rule, with a second pilot, consent flow and stop conditions. |
| [Experience](experience.md) | Walk the first run, approvals, source inspection, recovery and keyboard interaction. |
| [Web execution](web-execution.md) | Trace G30, the provider request, extraction, data lifetime and resource limits. |
| [Network MCP](network-mcp.md) | Complete the MVP-9 dependency from attachment to withdrawal and remote outcome. |
| [Qualification](qualification.md) | Plan implementation tests, terminal trials, performance measurements, rollback and handover. |

Terminal sketches illustrate the proposed copy and layout. The
[CLI surface language](../../../reference/cli/surface-language.md) governs
rendering. Contract changes belong in the linked reference pages when their
decisions land.
