# ADR-0205: Relavium ships a product-owned built-in skill library

- **Status**: Accepted; amends [ADR-0152](0152-skills-are-a-catalog-the-model-and-the-user-can-open.md)
- **Date**: 2026-12-06
- **Deciders:** maintainer, implementation review
- **Related:** [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md), [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0204](0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md)

## Context

ADR-0152 defines skills as project or global **files** (`<dir>/.agents/skills/<name>/SKILL.md`, `~/.agents/skills/<name>/SKILL.md`) discovered by a bounded scan and, for project skills, consented by content hash. That is the right extension point for a project's own guidance and for things a person installs.

It leaves a product gap. A model can author a workflow only when it knows Relavium's **generated workflow subset** — `agent_ref` (not `agent`), direct `{{inputs.x}}` / `{{run.outputs["id"]}}` references with no filters, node grants that only narrow an agent grant, declared inputs, no secrets/MCP/context/`save_to`/human gate for an inline run. The canonical workflow reference is broader than that subset, the tool descriptions are a sketch, and a model that follows the full spec fails several validations before it produces a runnable document. The same gap will recur for every product surface that needs detailed guidance (models, providers, the CLI's own commands).

The product needs a library of **Relavium-owned** guidance that:
- is present as soon as the CLI is installed, even in a read-only home, a container or a headless chat;
- is independent of the current project and of the operator's home;
- cannot be silently replaced by a repository;
- is versioned and updated with the app, not with a drifting personal file;
- still obeys every skill safety rule: advisory data in the user role, no tool grant, no permission, no script, no `@include`, no filesystem access from the model.

Seeding files into `~/.agents/skills` would satisfy availability only when the home is writable, would collide with other tools that use the same directory, and would make app updates fight user edits. A new config switch would add another way to turn guidance off; the existing `[skills].enabled` and `--no-instructions` already express that intent.

## Decision

**Relavium ships a product-owned, immutable built-in skill library inside the CLI package.** It is a distinct source from the project/global scan.

- **Source.** `apps/cli/src/skills/builtin.ts` holds each skill as a canonical `SKILL.md` manifest plus embedded helper text, and a SHA-256 of the manifest. It is parsed and validated at module load; a bad built-in fails the build/tests, never degrades to "load it anyway".
- **Always available.** `settleSkillsScan` adds the built-ins to the inventory's separate `builtins` list on every build. They need no scan, no consent entry, no ledger source and no home write. They honor `[skills].enabled = false`, `[instructions].enabled = false`, `--no-instructions` and an agent with `memory: none`, exactly like file-backed skills.
- **No permission.** A built-in is advisory text in the user-role context region, like every skill. It cannot grant a tool, approve a command, change a mode, or widen a grant. The `allowed-tools` key is ignored and a built-in may not contain one; built-ins ship no scripts and no `@include`s. Helper files are read as untrusted tool data through `read_skill_file`, inside the skill's embedded folder only.
- **Lazy body.** The inventory and catalog carry only the header; `use_skill` returns the body, clipped by the existing skill budgets. `hasModelTools()` becomes true when the library is the only source, so the two skill tools are offered in an ordinary chat even with no disk skill.
- **Reserved names.** A project/global skill whose name matches a built-in is shown in `/skills` as `shadowed by builtin` and is never in the catalog; the product guidance cannot be replaced by cloning a repository. Built-ins lead the catalog order, so the catalog's P4 fitting drops user skills from the end before product guidance.
- **One visible home.** `/skills` gains a **Built-in** tab between Rules and Import. A built-in row shows its scope, description and helper files, can be used/stopped like any active skill, and has no approve/deactivate-source action. `/` does not add built-ins to the typed palette; they are a library to open, not competing command names.
- **Identity and resume.** A built-in has a pseudo route `relavium://skills/<name>/SKILL.md` and a product root (a real 64-hex digest, not the operator's zero root). An active built-in writes the same content-free `session_active_context` row as any skill. On resume, the body is re-read from the package; if the app version changed the digest, the row is dropped with the ordinary "changed since it was activated" notice rather than pretending the new text was what the person used.
- **First skill.** `workflow-authoring` is the first entry. Its description says when to use it; its body carries the generated subset, a valid minimal document, the common rejection causes, the graph/edge rules and the observation path (`/workflows`, `/activity` → Workflows); `reference.md` and `examples.md` carry the node grammar and complete sequential, parallel and conditional documents. Every fenced `~~~yaml` document in the library is parsed and validated by a test against the real generated policy.
- **Tool routing.** The `author_workflow` and `run_workflow` descriptions tell the model to open `workflow-authoring` with `use_skill` when it is offered. This is a pointer, not a new tool and not another always-on system-prompt paragraph.
- **Privacy.** A built-in-only catalog does not set `privateContext`; product guidance must not turn every provider error into the generic sentence reserved for private project context. The `skillCatalog` capability flag stays true, so the engine keeps the skill tools.

## Consequences

### Positive

- Every installed CLI can give the model the exact generated-workflow contract before it writes a document, without a project file, a home write or a new consent flow.
- The model fixes fewer guesses: the skill, the tool pointer and the field-named multi-issue refusal meet in the same turn.
- The library is versioned with the app and cannot be shadowed by a repository; the user's own `~/.agents/skills` remains the supported place for personal additions.
- The skill safety posture is unchanged: text, not authority; no scripts; no new tool source; the same active-set caps, sanitisation and user-role framing.

### Negative

- A built-in is not user-editable. A person who wants different workflow guidance can add their own skill under a different name, but cannot replace `workflow-authoring`.
- The package grows by the library's text and the app update replaces it; a deployment that pins an old CLI keeps the old guidance.
- The catalog's first entries are now product-owned, so a very small catalog budget can crowd out a project skill before the P4 marker. The marker still names the omitted count, and `[skills].catalog_tokens` is the operator's override.
- Built-ins are CLI-only for now. The desktop and VS Code surfaces do not wire skills; when they do, the content module can move to a platform-pure package without changing this decision.

### Security

The built-in source is package integrity, not a file the model can reach. It never enters the filesystem scan, the consent ledger, the budget parts or the jail. Its text is still sanitised and clipped like any skill body; it cannot grant a tool, run a script, include a file or widen a mode. A helper is returned only by `read_skill_file` from the embedded map, after the same path-shape check as a file-backed helper.

> Amended 2026-12-20: aligned the status and date labels with the ADR template. The record date and decision are unchanged.
