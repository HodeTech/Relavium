# AI agents guide — Relavium

All AI agents working on this repository should read this file first.

The canonical agent guide is **[CLAUDE.md](CLAUDE.md)** — written with Claude-based
tooling in mind, but its rules apply to **every** AI agent regardless of model or
runner. This file is the open-standard (`AGENTS.md`) entry point and a condensed
mirror; CLAUDE.md is the source of truth.

**Relavium** is a multi-surface, local-first AI agent platform (a HodeTech product):
*start as an agent, ship the workflow, own every run.* You begin in a conversational
**agent session** — a first-class engine entry point on every surface (CLI `relavium chat`,
a desktop chat tab, a VS Code coding-assistant) — and graduate it into a multi-agent,
multi-model **workflow** authored as git-committable YAML. Both entry points (`AgentSession`
and `WorkflowEngine`) sit on one pure-TypeScript engine shared by a Tauri desktop app, a VS
Code extension, and a CLI ([ADR-0024](docs/decisions/0024-agent-first-entry-point-agentsession.md),
[ADR-0026](docs/decisions/0026-session-export-to-workflow.md)). The
[project structure](docs/project-structure.md#packages) lists the six shared packages
that `apps/cli` uses in this Turborepo and pnpm workspace. They include
`packages/authoring` and `packages/mcp`. `packages/ui`, `apps/desktop` and
`apps/vscode-extension` are placeholders without manifests. The
[Phase 2 service ownership proposal](docs/roadmap/phases/phase-6-cloud-execution-portal.md#ownership-review)
is open. No API or Portal app is assigned to this workspace. A run executes in one of three
**execution modes** behind the one `LLMProvider` seam — **local** (BYOK, Phase-1 default),
**cloud** (BYOK-central, Phase 2), and **managed** (Relavium's own keys via a metered egress
gateway; engine stays local, Phase 2) — split across build phase 5 (managed inference) and
phase 6 (cloud execution + portal); the engine is identical across all three (ADR-0012..0015).
**Status (2026-12-24): the CLI MVP is published.** Phases 1, 2 and 2.5 are complete (`relavium@0.2.0` is
published); Phase 2.6.5 is complete with approved deferrals (49/51, PR #92). Phase 2.5.5's Waves 0–2 and Wave 3
Steps 1–8 are merged (PR #94, PR #95), and Steps 9a.1–9b.2 and NI are accepted and on `main` since the
`development`→`main` checkpoint (PR #96, 2026-11-04). On 2026-10-26
the maintainer paused Wave 3 (Steps 9c–19 pending, not declined) and put the CLI MVP first: `relavium` v0.2.0
(milestone M3.5), originally ordered as MVP-1…MVP-10 under decisions D58–D72 (plus MVP-11, D79–D82, 2026-11-24) in
[current.md](docs/roadmap/current.md#next-work--the-cli-mvp). Phase 2.6 is in progress (2.6.C and 2.6.F done,
2.6.Q P1–P5 landed). MVP-1 is accepted and on `main` (PR #97, 2026-11-07).
MVP-2 is complete and on `main` through PR #98 (`0db4c940`, 2026-11-11), including all four steps,
review corrections, separate security sittings and passing combined CI
([merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#mvp-2-merge-checkpoint-2026-11-11)).
MVP-3, with MVP-3b, MVP-3c and MVP-3d, is complete and on `main` through PR #99 (`002dda58`, merged 2026-11-18):
editing and search tools, reviewable file writes that keep their security metadata, the docked approval card and honest chat
modes, an interrupted turn that stays as a marker, `ask_user`, Ctrl-chord approval answers and the full-view/details screen.
The [MVP-3 merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-merge-checkpoint-2026-11-18) owns the evidence and its two CI observations: the required
`coverage` job stopped at its 45-minute limit on the final head in both runs, so no green final-head coverage run exists (the merge
commit's identical tree passed it); and one acceptance-tool test timed out in the first attempt of the merge commit's push run, which a re-run cleared.
PR #100 (`1e71f652`, merged 2026-11-18) then put the native adapter's first increment on `main` (concurrent processes on one operator home wait for the allocation claim, ADR-0135),
with CI once per commit and a coverage run narrowed to `packages/`. The separate [Linux parent snapshot review](docs/roadmap/deferred-tasks-history.md#native-adapter-review) closed on 2026-12-16
([merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-100-merge-checkpoint-2026-11-18)).
MVP-4 is complete and on `main` through PR #101 (`0a599a36`, merged 2026-11-21; ADR-0115, ADR-0118 and ADR-0136 accepted 2026-11-19, ADR-0137 2026-11-20, ADR-0138 2026-11-21); MVP-8 (the Home as hub) is complete and on `main` through [PR #102](https://github.com/HodeTech/Relavium/pull/102) (`c17e9763`, merged 2026-11-24; its independent review is answered in the phase record, and its [merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-102-merge-checkpoint-2026-11-24) lists what is still owed). MVP-11 (one surface language for the CLI: popups for reports and settings, sheets, an ordered palette, a speaker marker, the Home and the first run) followed MVP-8 and came before MVP-5 (its four ADRs, 0145 to 0148, are Accepted); the plan is [docs/roadmap/phases/mvp-11.md](docs/roadmap/phases/mvp-11.md). CLAUDE.md carries the full summary.
MVP-11 (one surface language for the CLI) is complete and on `main` through [PR #103](https://github.com/HodeTech/Relavium/pull/103) (`79479a62`, merged 2026-11-28; its [merge checkpoint](docs/roadmap/phases/phase-2.6-conversational-authoring.md#pr-103-merge-checkpoint-2026-11-28) records the evidence and what is still owed): units 1 to 10 were built (unit 8: the sheets with a wait clock, the inspection popup, the Home's management popups and the Runs screen, the one-list `/mode`; unit 9: the transcript grid, a margin the host owns and a content column; unit 10: the close-out evidence and the pull request); see [docs/roadmap/current.md](docs/roadmap/current.md) and [docs/roadmap/phases/mvp-11/implementation-log.md](docs/roadmap/phases/mvp-11/implementation-log.md). The Home is the interactive product (ADR-0122).

MVP-5 is complete on `main` through [PR #104](https://github.com/HodeTech/Relavium/pull/104)
(`670c2386`); platform qualification governs automatic confinement activation. See the
[MVP-5 merge checkpoint](docs/roadmap/phases/mvp-5/implementation-log.md#pr-104-merge-checkpoint-2026-12-05).
MVP-6 (conversational authoring, ADR-0058 and ADR-0060) is complete and on `main` through
[PR #105](https://github.com/HodeTech/Relavium/pull/105) (merge commit `ee5514136`, merged
2026-12-06). The [MVP-6 implementation record](docs/roadmap/phases/mvp-6/implementation-log.md)
owns the evidence and the PR #105 merge checkpoint; the accepted authoring/private-run follow-up
and the remaining qualification items stay open. The same merge landed the bounded `/activity`
history after `chat resume` and [ADR-0206](docs/decisions/0206-node-22-compatibility-is-verified-in-two-tiers.md)'s
two-tier Node 22 verification (a targeted per-commit slice plus a nightly/on-demand full suite).

[PR #106](https://github.com/HodeTech/Relavium/pull/106) merged the MVP-9 provider,
model and catalog foundation and local MCP management into `main` on 2026-12-13
(`7d0c44f0e`). Read the [merge checkpoint](docs/roadmap/phases/mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13)
and [review corrections](docs/roadmap/phases/mvp-9/pr-106-corrections.md) before changing these paths.
[PR #107](https://github.com/HodeTech/Relavium/pull/107) merged the [MVP-7](docs/roadmap/phases/mvp-7.md)
implementation into `main` on 2026-12-15 (`859cc1df5`). Read the
[merge checkpoint](docs/roadmap/phases/mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
and [integration results](docs/roadmap/phases/mvp-7/results.md) before changing Web or built-in network MCP.
[ADR-0224](docs/decisions/0224-review-built-in-web-requests-at-use.md) governs interactive research.
Auto requires [version 6 acceptance](docs/decisions/0226-make-web-turn-limits-optional.md)
for unattended research.
[PR #108](https://github.com/HodeTech/Relavium/pull/108) merged the remaining
[MVP-9](docs/roadmap/phases/mvp-9.md) work into `main` on 2026-12-16
(`6d7f4c291`). The [merge checkpoint](docs/roadmap/phases/mvp-9/implementation-log.md#pr-108-merge-checkpoint-2026-12-16)
records the packaged catalog, signed setup, worker and Auto reviewer changes,
the site deployment and the [installer resolution](docs/roadmap/deferred-tasks.md#website-installer-lifecycle-scripts).

[PR #109](https://github.com/HodeTech/Relavium/pull/109) merged the pre-MVP-12
fixes into `main` on 2026-12-17 (`24d861616`). Read the
[merge checkpoint](docs/roadmap/deferred-tasks-history.md#pr-109-merge-checkpoint-2026-12-17)
before changing workflow execution, MCP discovery or URL masking.
[MVP-12](docs/roadmap/phases/mvp-12.md) is on `main` with qualification open
under D106. Read the [implementation record](docs/roadmap/phases/mvp-12/implementation-log.md)
and [integrated results](docs/roadmap/phases/mvp-12/results.md) before changing these paths.
See the [command isolation record](docs/roadmap/phases/command-isolation.md)
for implementation and outstanding platform checks.
[MVP-10](docs/roadmap/phases/mvp-10.md#verified-publication) shipped on 2026-12-24.
The release record distinguishes verified package checks from the maintainer's
production attestation for this archive.

[ADR-0121](docs/decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md)
governs pre-1.0 publication. Production qualification, dedicated security
review and protected release approval remain mandatory.
The acceptance bar is tiered (D64), with security-touching increments keeping a full review round and
a separate security sitting. CLAUDE.md carries the full summary.

See [docs/roadmap/current.md](docs/roadmap/current.md) for live status.

## The non-negotiable rules

1. **TypeScript-first, strict.** No `any`, no unsafe `as`.
   [ADR-0125](docs/decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)
   permits the Rust/Node-API filesystem metadata adapter.
   [ADR-0275](docs/decisions/0275-install-a-private-cli-runtime-per-platform.md)
   permits Rust only for the additional native launcher and installation/update helper.
   Application policy, shared/core and the LLM seam remain TypeScript.
2. **Build in-house; minimize deps.** No new runtime dependency without an ADR.
   Never the Vercel AI SDK or LangChain — Relavium owns `@relavium/llm`.
3. **Never reinvent security-critical primitives.** Use vetted crypto, TLS and OS keychains.
4. **No vendor SDK type crosses the `@relavium/llm` `LLMProvider` seam** (ADR-0011).
5. **The engine (`packages/core`) has zero platform-specific imports.**
6. **Local-first, secure by default.** API keys live in the OS keychain — never
   plaintext, never in logs, never sent to the frontend (ADR-0006). *(Phase-2 managed
   mode)* Relavium's own keys live in a KMS-backed master-key vault + key pools, attached
   only inside the gateway and never crossing the seam (ADR-0013).
7. **The desktop app is an agent-management center, not an IDE.** A conversational
   chat tab (an agent *capability*) is allowed and co-equal with the canvas; the
   forbidden boundary is the IDE shell — no code editor, file-tree, or terminal
   (ADR-0007, refined not reversed by ADR-0025).
8. **One canonical home per artifact** — specs live in [docs/reference/](docs/reference/); link, don't restate.
9. **Decisions are ADRs** in [docs/decisions/](docs/decisions/), condensed MADR,
   **append-only**. Preserve the original decision. Use a
   [dated amendment](docs/standards/documentation-style.md#7-adrs-english-madr)
   for a clarification or correction that leaves the decision intact.
   Supersede it with a new ADR for a reversal or replacement.
10. **English, kebab-case, relative links, Mermaid, Conventional Commits.**

## Before you start

1. Read [README.md](README.md), then **[CLAUDE.md](CLAUDE.md) in full**.
2. Read [docs/glossary.md](docs/glossary.md) and [docs/roadmap/current.md](docs/roadmap/current.md).
3. Read the ADRs in [docs/decisions/](docs/decisions/) in numerical order.
4. Read the [docs/standards/](docs/standards/) relevant to your task.
5. Follow the matching procedure in [.agents/skills/](.agents/skills/) step by step.
   Edit shared skills there and [sync the compatibility copies](.claude/skills/README.md#sync-the-compatibility-copies).

## Build, test, lint

```bash
pnpm install
pnpm turbo run lint typecheck test
pnpm turbo run build
```

Never `npm` or `yarn`. `workspace:*` for inter-package deps; no circular deps.

## Git workflow

- Work lands on the long-lived `development` branch and reaches `main`
  through a PR from `development`. Require passing CI before merge. Verify
  [branch enforcement](docs/roadmap/deferred-tasks.md#watch-list) separately. Do not create other branches unless the maintainer asks.
- Conventional Commits with one documented scope (`feat(core):`, `fix(llm):`,
  `docs(decisions):`). Reference the ADR or task the change advances. See
  [docs/standards/commit-style.md](docs/standards/commit-style.md).

## Escalation

If a requested change would violate any rule above, stop and ask before proceeding.

<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->
