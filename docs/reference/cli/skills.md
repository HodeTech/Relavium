# Skills and scoped rules

> Status: Implemented and locally accepted in [Unit 5 of MVP-5](../../roadmap/phases/mvp-5/implementation-log.md#u5-local-acceptance). [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) owns the decisions and [ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) owns the context region.
> Last updated: 2026-12-20

- **Surface**: the interactive CLI: `/skills`, two model tools, scoped rule files, nested instruction files, the context region and `/context`.
- **Decisions**: D92 (skills in full: a catalog, `/skills`, `use_skill` and `read_skill_file`, scripts only through ordinary command cards, project skills behind the consent gate). Security floor S1 to S6, S8, S9, S14 of the milestone.
- **Related**: [instruction-files.md](instruction-files.md) (the work root, the reader, the ledger, the risk gate and the sheet this page reuses), [notes.md](notes.md), [commands.md](commands.md), [chat-session.md](chat-session.md), [command-permissions.md](command-permissions.md), [surface-language.md](surface-language.md), [config-spec.md](../contracts/config-spec.md) (the `[skills]` schema), [built-in-tools.md](../shared-core/built-in-tools.md) (the registry rows), [database-schema.md](../shared-core/database-schema.md) (`session_active_context`), [agent-session-spec.md](../contracts/agent-session-spec.md) (the region), [ADR-0056](../../decisions/0056-cli-in-app-slash-command-system-and-manifest.md) (it defers a user-defined plugin or TOML command system to Phase 3 and never names skills; ADR-0152 brings only the data-only part, skills and rules, forward and keeps everything executable deferred).

This page is the canonical home of **skills** (folders the model or the person opens on demand), **scoped rules** (Markdown files that apply when work touches matching paths) and the **lazy activation** of both and of nested instruction files. It states grammar, limits, algorithms, reasons and exact strings; why is in ADR-0152. The `[skills]` schema, the registry rows, the event and the table live in their own canonical files (their *Proposed … MVP-5* sections) and are linked, not copied.

**Evidence boundary.** Local timing and runtime results live in the [Unit 5 implementation log](../../roadmap/phases/mvp-5/implementation-log.md#u5-measured-skills-and-terminal-evidence). Published, not reproduced by Relavium (read from the abstract and figure captions); Relavium measures its own: 2602.11988 (an evaluation of repository-level context files found they do not generally improve task success and raise inference cost by over 20% on average) and 2608.11095 (across 247,694 instruction lifetimes in 1,867 repositories agent instruction files grew nearly monotonically, more than tripling over their lifetime, +226%) are why the catalog is budgeted, why bodies load on demand, and why active text has a hard pool.

## 1. What each thing is

| Thing | Is | Reaches the model |
|---|---|---|
| **Skill** | a folder `<name>/` with a `SKILL.md` (the open convention) and optional helper files | its name and description in a catalog; its body only when opened with `use_skill` or `/skills` |
| **Scoped rule** | a Markdown file in a chain directory's `.relavium/rules/` with a `paths` header | when a tool touches a matching file; a manual rule only when the person starts it |
| **Always-on rule** | the same file with no `paths` key | at session start, with the instruction files ([instruction-files.md](instruction-files.md)) |
| **Nested instruction file** | an `AGENTS.md` below `cwd` | when a tool touches that subtree, consent first |

All of it is **data, advice to the model, in the user role under an origin label** ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md)), never `system`. None can set a mode, an allowlist, a grant, a scope, consent, confinement or a capture policy (S8); a skill that suggests a command gets the same card as any command. A skill is **not** a new tool source and registers no tool. **Workflow nodes get no skills, rules or instruction injection**; an `invoke_agent` child inherits nothing; a `memory: none` agent has no region, so no catalog and no skill tools.

## 2. Locations and the scan

- **Project skills:** `<dir>/.agents/skills/<name>/SKILL.md` for every directory of the chain from the work root down to `cwd`, at most 32 directories ([instruction-files.md](instruction-files.md) decides the root and the chain). In a folder that is **not a project** (`$HOME`, an ancestor of it, `/`) project skills are off and only the global skills are scanned. **Global skills:** `~/.agents/skills/<name>/SKILL.md`. Only the **immediate children** of a `skills` directory are skill folders; a child without `SKILL.md` is ignored silently; nothing is walked deeper.
- `.agents/skills` is not under `.relavium`, so the file tools can read and write a project skill; a write is a card in every mode (the write floor of [instruction-files.md](instruction-files.md), whose predicate includes the path run `.agents/skills`).
- **Precedence on a name clash:** the closest project directory wins, then outer directories, then global. A shadowed skill is listed in `/skills` as `shadowed by <layer>` and is never in the catalog.
- **One bounded scan** per session build and per reload, in the host, before the consent evaluation: at most **200** skills (the observed remainder is reported as `scan_limit`), at most **16 MiB** of bytes read across the scan, each `SKILL.md` read **once, in full**, by the reader of [instruction-files.md](instruction-files.md) (one descriptor, the jailed-symlink policy, regular files only, SHA-256 of the raw bytes), so the consented hash and the catalog line come from the same bytes. A project skill's canonical target must be inside the work root, a global one's inside the checked operator-owned `~/.agents/skills` tree; both exclude `.relavium`, `.git` and sensitive paths. The frontmatter is parsed from the **first 8 KiB**; the body is not kept (only its hash, size and token estimate) and is read again when the skill is opened. Target: at most 30 ms for 50 skills (a target; the unit's harness confirms). No cache across sessions.

Admit the exact native canonical route and a single-link regular file. Rules have a host-only route for the exact `.relavium/rules` directory. Global skills use the checked operator-owned skill tree.

### Built-in skills (ADR-0205)

A third source is **product-owned**: Relavium ships a package-embedded skill library
(`apps/cli/src/skills/builtin.ts`) that is independent of the project and the operator's home. It is not
scanned, has no consent entry, no ledger source and no home write, and is available whenever skills are enabled
(`[skills].enabled`, `--no-instructions` and `memory: none` still turn it off). Built-in names are reserved: a
project/global skill with the same name is shown as `shadowed by builtin` and never enters the catalog. The
inventory carries only the header; `use_skill` opens the embedded body lazily, and `read_skill_file` reads only
the embedded helper map after the same path-shape check as a file-backed skill. Built-ins ship no scripts and no
`@include`s; they are advisory text in the user role and can grant nothing. `workflow-authoring` is the first
entry. `/skills` shows built-ins on their own **Built-in** tab; the `/` palette does not add them.

## 3. The `SKILL.md` grammar

A UTF-8 Markdown file of at most **128 KiB** that begins (after an optional BOM) with a line `---`, a YAML mapping and a closing line `---`, **closed within the first 8 KiB** (the parser is given only that prefix). The body is everything after. The mapping is parsed with the `yaml` package the repository already uses (no new dependency): strict, unique keys, **no aliases**, a mapping at the top level.

| Key | Rule |
|---|---|
| `name` | required; `^[a-z0-9-]{1,64}$` and **equal to the folder's name**; a mismatch is `bad_header` |
| `description` | required string, 1 to 1,024 characters after folding; longer is `bad_header`, never clipped (a clipped description would change what the person approved) |
| `allowed-tools` | **ignored, with a visible warning** in `/skills` and the doctor: a file cannot grant a tool (S8) |
| any other key | ignored and listed by the doctor; never interpreted |

A header that fails any rule skips the skill with a closed reason and a visible warning; **a bad header never degrades to "load it anyway"**. A skill's helper files are **not** part of the consented hash (only `SKILL.md` is): they arrive as tool results, untrusted data like any file the model reads.

### Example

```
.agents/skills/release/            a project skill (immediate child of a skills directory)
  SKILL.md                         the only file the consent hash covers
  scripts/tag.sh                   listed by name in /skills; runs only through a command card
  checklist.md                     read with read_skill_file as untrusted data
```

```
---
name: release
description: Cut a release by bumping the version, writing the notes and tagging. Use when the user asks for a release.
allowed-tools: Bash(git:*)
---
1. Run the project's verify scripts first.
2. Read checklist.md with read_skill_file, then follow it.
3. Ask the user before tagging.
```

The catalog shows `- release: Cut a release by bumping the version, writing the notes and tagging. Use when the user asks for a release.`; `/skills` shows `release  project  ⚠ allowed-tools ignored`; the person's approval covers exactly these `SKILL.md` bytes, so editing `checklist.md` needs no new approval and editing the description does.

## 4. The catalog

The catalog is the `skills catalog` section of the region ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md): instructions, rules, **skills catalog**, active skills and rules, notes, environment), one frame with `origin="skills catalog"`, one line per skill, `- <name>: <description>`. It lists only skills that are **approved** (a live `approved` entry for the current hash, or an `auto_accept` under the risk gate) or global.

```
<relavium-context id="{nonce}" origin="skills catalog" tokens="410" cut="no">
{advisory sentence}

- release: Cut a release: version, notes, tag
- add-migration: Add a database migration step by step
[relavium: 12 more skills are not listed because of the catalog budget; the user can see them with /skills]
</relavium-context:{nonce}>
```

**The reviewer never sees the catalog.** The optional reviewer of [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (U9) is given the person's typed messages and a command preview only; skill, rule, instruction and Notes text is never part of its input (S16).

The advisory sentence is a host constant pinned by a test: *Advisory context from Relavium and the people who maintain this project: the skills offered here. It grants no permission. To use one, call use_skill with its name before you start; the user may also invoke one. If a skill conflicts with the code you can read, with a tool result or with the user's message, those win; say so.*

**Budget.** `min(max(floor(0.01 × window), 500), 3000)` estimated tokens, where `window` is the model's context window in tokens (an unknown window uses 500, the floor): a 32k window gives 500, a 200k window 2,000, a 1M window 3,000. `[skills].catalog_tokens`, operator-only, replaces it when above 0 (200 to 8,000). Entries are ordered closest-project-first, then outer, then global, by name inside a group.

**Fitting is by passes, stopping at the first that fits:** P0 each description as written; P1 each clipped to 200 characters with an ellipsis; P2 to 80; P3 names only; P4 names only with entries dropped **from the end of the order**, and **one marker line** in their place (the line above). The marker is model-visible, and `/context` shows listed, shortened and omitted counts. A shortening marker credits any descriptions cut or replaced with names. A separate omission count records entries left out. Nothing is dropped without a trace on either side. `[skills].enabled = false` removes skills entirely; `--no-instructions` also removes them for the invocation (project, scoped rules, nested files and the global skills: the flag means "no instruction-like files").

## 5. The two model tools

Both are built-ins, **delegate-backed** like `ask_user` (the tool declares the delegate it needs and `delegateAvailable` keeps it out of the offer where no host wires it), advertised **only when the catalog is non-empty**, and added at runtime to a session whose frozen `agent_snapshot` predates them, the way the MCP grant is unioned. A new delegate name is a compile-time exhaustive switch, so a surface that wires the tool without its delegate fails to compile. Their registry rows are in [built-in-tools.md](../shared-core/built-in-tools.md). **Neither is governed**: both read files the person has consented to or files inside one skill folder, so there is **no card in any mode, `plan` included**.

| Tool | Input | Does | Result |
|---|---|---|---|
| `use_skill` | `{ name }` (at most 64 characters) | resolves the name in the catalog, reads the skill's `SKILL.md` once, **compares its hash to the consented hash** (a mismatch is refused: the file changed since it was listed), adds it to the active set ([§6](#6-the-active-set)); **at most 4 calls per turn** (proposed — OD-S8, with the other activation bounds), a fifth gets the failure text | on success the body as one host-framed block (`origin="skill"`, `name`, `tokens`, `cut`) so the model has it **in the same turn**, then one host line `Files in this skill folder: <relative paths, at most 30>` (proposed — OD-U5-5); on failure `That skill is not available.` for an unknown name, a skipped skill, a changed one and a budget refusal alike (the model learns nothing about consent state, S9) |
| `read_skill_file` | `{ name, path }` | `path` is relative to the skill's folder, POSIX, at most 256 characters, no `..`, no root, no NUL; the **canonical** target must stay inside the skill's own canonical folder, be a regular text file (no NUL byte) and not a sensitive path; at most **128 KiB** | the file's text as an ordinary tool result with the bounding and untrusted treatment of `read_file` output; a refusal is one fixed text per class, never the reason |

The refusal texts of `read_skill_file` (proposed — OD-S10): `That skill is not available.` for a skill that is unknown, skipped, changed or not approved (the text `use_skill` gives), `That file is not available.` for a path that is outside the folder, absent, sensitive, binary (a NUL byte or invalid UTF-8) or not a regular file, and `That file is larger than 128 KiB and was not read.` for the size class. None names the path or the reason.

Global skill files reach the model through `read_skill_file`. The ordinary model filesystem floor excludes the operator's global skill tree at every tier, including aliases resolved within that tree. Project skill files keep their normal read policy. It reads only inside one skill's folder and takes no glob, no directory listing and no write. The model-facing result of both tools is untrusted data and is not kept in the saved transcript ([ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) §1, [ADR-0098](../../decisions/0098-a-session-effect-row-holds-no-result-and-never-replays.md)); only content-free receipts are.

**Surfaces and modes.**

| Surface | Catalog | `use_skill`, `read_skill_file` | `/skills` | Rules and nested files |
|---|---|---|---|---|
| interactive chat (stand-alone or Home-hosted), any mode | yes | offered when the catalog is non-empty; no card in any mode, `plan` included | popup; `[u]`, `[d]` and `[a]` | approved at session open; lazy activation |
| the bare Home (no session) | picker suggestions | none | browse and import. A skill invocation opens a chat for approval and use | listed under *Rules* |
| plain and `--json` drivers | only exactly approved hashes | offered (read-only) when the catalog is non-empty | `/skills` bare lists names; `<name>` works as in a chat | exact approved hashes only; never a question |
| one-shot `-p` | only exactly approved hashes | offered (read-only) when the catalog is non-empty | none: no slash command runs in `-p` (the prompt is literal; [commands.md](commands.md)) | exact approved hashes only; never a question |
| workflow node, `invoke_agent` child, `memory: none` agent | none | none | not applicable | none |

**Scripts.** A command explicitly naming a known skill script or a canonical alias requires fresh ordinary confirmation. The command classifier handles indirect commands. A skill folder may hold scripts and its text may tell the model to run one. **Nothing about a skill makes a command pre-approved, remembered or classified favourably.** The model must call `run_command`; the command is classified by [ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) like any other (a path-qualified executable is not a bare program resolved on the `PATH`, so it asks; a code carrier or a network fetch is a card that is never remembered); `allowed-tools` cannot change that. `/skills` lists a skill's script files by name (a file in `scripts/` or with an executable bit) so the person sees what a skill can point at before approving it.

## 6. The active set

Opening a skill (`use_skill`, or the person's `/skills <name>`), a scoped rule that matched ([§8](#8-scoped-rules)) and a nested `AGENTS.md` ([§9](#9-nested-agentsmd)) each add one entry to the session's **active set**. The set is held in memory with the bytes that were hashed (**no file is read on the capture path**: capture uses immutable host-owned snapshots checked at admission, resume and reload), and each entry writes one **content-free row** to `session_active_context` ([database-schema.md](../shared-core/database-schema.md)), **on acknowledgement of the completed-turn transaction. Aborted turns discard their additions. Idle user actions use a separate owned transaction**: `session_id`, `kind` (`skill`, `rule` or `nested_instruction`), `rel_path` (the path of the file whose hash `sha256` is, as in the ledger key: work-root-relative for a project item, for example `.agents/skills/release/SKILL.md`; the home-relative `~/` form for a global skill, `~/.agents/skills/<name>/SKILL.md`), `sha256`, `activated_seq` (the committed message sequence), and `activated_ordinal` (the order of activations sharing that sequence). [database-schema.md](../shared-core/database-schema.md) owns the columns and their checks. No text, description, argument or model output is stored (S6).

- **Each request** the region's `active skills/rules` section is re-projected from the set in activation order, from the bytes held; the set changes only when an entry is added or removed, so the cache prefix moves only from this section onward. Frames use `origin="skill"`, `origin="rule file"` or `origin="instruction file"`.
- **Resume and reload verify against the disk.** Resume restores the rows; **each entry is re-read, re-hashed and compared** with its recorded `sha256` and evaluated against the ledger ([instruction-files.md](instruction-files.md), the risk gate); `/context` `[r]` does the same for the live set. A file that changed is dropped from the set with one line, `<name> changed since it was activated · use it again to reload`, its row is **deleted at once**, and a changed project file then needs consent as a new hash. A model **reseat** carries the live set without re-reading it (the loaded bundle is reused); `/clear` empties it with the session.
- **Delivery.** Admitted `@path` attachments and explicit skill starts join the submitting turn. A successful file tool touch can stage rules and nested instructions for the following turn. Its result keeps its existing meaning and the activation does not supervise the file action that exposed it. See the timing choice in the Unit 5 plan.
- **Budget.** Each active body is clipped at `[instructions].max_file_tokens` (4,000) with the loud truncation marker of [instruction-files.md](instruction-files.md); the whole set at `[instructions].max_tokens` (8,000): the same keys, **a separate pool** (proposed — OD-S2). At most **16 scoped rules** are active (OD-S8) and at most **32 items** in all (the table's cap, OD-S1). An activation that would pass a bound is **refused, never silently evicting an older entry**: the model gets `That skill is not available.`, the person a one-line notice `Too many active items: <name> not loaded · /skills`. Activating an item that is already active with the same hash changes nothing (the set, its order and the cache stay put); a re-approved file with a new hash is an upsert of the row's `sha256`, `activated_seq` and `activated_ordinal` ([database-schema.md](../shared-core/database-schema.md)).
- The person deactivates an entry from `/skills` (`[d]`). The popup can restore a suppressed scoped rule with `[u]`. Suppression persists through resume and model reseat in that conversation. **The model cannot activate a rule**: `use_skill` names skills only, and a rule with `paths: []` is started by the person alone.

**Across session events.**

| Event | The catalog | The active set |
|---|---|---|
| new chat, a chat the Home starts | scanned and evaluated | empty |
| `/clear` | scanned and evaluated again | emptied |
| resume | scanned and evaluated again | rows loaded, each re-read, re-hashed and evaluated |
| model reseat (`/models`) | reused | carried live |
| compaction or `/trim` | untouched | untouched (re-projected, never summarised) |
| a mode change | untouched | untouched |
| a session export (ADR-0026) | not included | not included; the exporter drops `use_skill` and `read_skill_file` from a node's `tools:` as it drops `ask_user` |

## 7. Consent: the same ledger, sheet and risk gate

Every **project** `SKILL.md` is a source in the ledger of [instruction-files.md](instruction-files.md) with `layer: 'skill'` and a key made from the root digest and complete work-root-relative manifest path. A first-seen project source asks. A current exact approval loads, and only eligible drift from a current baseline can load automatically. Approval uses the **one sheet** the session opens with ([instruction-files.md](instruction-files.md): all-or-nothing with the instruction files); the sheet shows at most four rows, **skills collapsed to one row per layer** with a count, the names behind `[v]`. A source the person skipped is re-offered by `[a]` in `/skills` (a user-started approval step) or by `[r]` in `/context`. **The consent covers the whole `SKILL.md`, because the description is in the model's context whether or not the skill is ever opened.**

| Source | Ledger layer | What is hashed | Asked |
|---|---|---|---|
| `AGENTS.md`, `AGENTS.local.md`, extra files | `project`, `local`, `extra` | the raw bytes | the session-open sheet |
| always-on rules | `rules` | the raw bytes | the session-open sheet |
| scoped and manual-only rules | `rule` | the raw bytes (consented at build although the body loads later) | the session-open sheet |
| a project `SKILL.md` | `skill` | the raw bytes of `SKILL.md` only | the session-open sheet |
| an included file | the includer's layer (one of the names of [instruction-files.md](instruction-files.md) §1) | its own raw bytes, its own key | with its includer |
| a nested instruction file | `nested` | the raw bytes | mid-turn, when met |
| a global skill | `global` (`notify_only` observation and separate explicit `approved` entry) | the raw bytes of `SKILL.md`, held for the session | approval on request for headless use; changes show a notice in interactive chat |
| a helper file of a skill | none | not hashed | never; it is a tool result |

- A skill that is not approved is **not in the catalog, cannot be opened by either party**, and is listed in `/skills` as `skipped · not approved`.
- **Global skills** are `notify_only` in interactive chat. `/skills` lets the operator approve the exact manifest for headless use. Headless requires that approval or the explicit trust flag and never appends an entry.
- An interactive global skill is notice-only like `~/.relavium/AGENTS.md`: they sit in the operator's home, outside any repository; a change shows one line (`2 global skills changed since your last chat`) and never blocks (ADR-0152 OD-S7). **Their ledger line** uses the form [instruction-files.md](instruction-files.md) §6 gives the global file: `kind: notify_only`, `layer: global`, `root` 64 zeros, `path` the home-relative `~/.agents/skills/<name>/SKILL.md` (so the fold key `(root, path)` never meets the global instruction file's), and the `sha256`, `bytes` and `real` of the `SKILL.md` read (proposed — OD-S7).
- **Scoped rules** are consented at session open with their hash **even though the body loads later**, so a rule never needs a question in the middle of an edit. A **nested** `AGENTS.md` found mid-turn can: the sheet opens in the middle of the turn like an approval card and the turn waits.
- **Headless:** only an exactly approved hash loads or activates; an unapproved nested file is not loaded and is counted as skipped.

## 8. Scoped rules

A file `<dir>/.relavium/rules/<name>.md`, in **every directory of the chain** (the walk of [instruction-files.md](instruction-files.md), at most 32 directories), has an optional YAML header with one key, `paths`. The folder is flat (`*.md` files only), **at most 50 rule files per directory and 16 MiB of rule text per scan** (later ones are counted and shown `not scanned · 50-rule limit`, proposed — OD-S11) and each file is read once by the same reader as every instruction source, with its 256 KiB cap (over: `too_large`). Rules are **host-delivered** (the model can neither read nor write `.relavium/**`) and are Relavium's own format, so they are strict. Frames use `origin="rule file"`.

| Header | Meaning |
|---|---|
| none, or no `paths` key | **always-on**: loaded at session start under the instruction budget ([instruction-files.md](instruction-files.md)) |
| `paths: ["src/**/*.ts", "docs/*.md"]` | **scoped**: not loaded until a file-touching tool touches a matching path |
| `paths: []` | **manual only**: never auto-activates; the person opens it from `/skills` (listed under *Rules*; ADR-0152 OD-S3) |
| anything else invalid (a YAML error, `paths` not a list of strings, more than 16 patterns, a pattern over 256 characters, an unsupported glob, an unknown shape) | **skipped with a visible warning** in `/context`, `/skills` and `/doctor`; **an invalid header never turns into always-on** |

**What touches.** The host uses admitted, checked native paths from successful read, write and edit operations and explicit user attachments. Directory creation, move and deletion use the same seam once Unit 6 exposes those tools. Search or glob rows, lists, undo, denied calls and external tools supply no touch. The canonical path must be within the work root. The active set tracks which items have already been admitted.

```mermaid
flowchart TD
  T["a file-touching call names path P"] --> W{"P inside the work root?"}
  W -- no --> N["nothing activates"]
  W -- yes --> R["scoped rules whose paths match P"]
  W -- yes --> D["AGENTS files in directories below cwd down to P's"]
  R --> C{"approved hash<br/>(or auto-accepted)?"}
  D --> C
  C -- yes --> A["active set: row written,<br/>carried by the region from the next turn<br/>(the tool's own result is unchanged)"]
  C -- no, interactive --> Q["sheet opens mid-turn (nested file);<br/>a rule was asked at session open"]
  C -- no, headless --> K["skipped, counted"]
```

### The glob grammar

A pure function in `@relavium/shared` with **no `node:` import and no new dependency**, built on the segment-aware, no-backtracking algorithm the file tool already uses. Both the pattern and the path are folded with `foldPathComponent` on **every** platform, so behaviour is identical everywhere (over-activation on a case-sensitive filesystem is harmless; under-activation would not be).

| Syntax | Meaning |
|---|---|
| segments split on `/` | the unit of matching |
| `*` | any run of characters inside one segment |
| `?` | one character inside one segment |
| `**` as a whole segment | zero or more segments |
| `{a,b,c}` | alternation inside one segment; no nesting; at most 8 alternatives and 16 expansions per pattern |
| a pattern with no `/` | read as `**/<pattern>`: `*.ts` matches at any depth (ADR-0152 OD-S4) |
| **not supported** | `[...]` classes, a leading `!`, an escape character; any of them makes the pattern, and so the rule, invalid |

The function takes an optional work meter. The host shares a 1,000,000-unit allowance across all matching for one admitted file touch. The remaining matches are skipped with a bounded-work status if the allowance ends.

## 9. Nested `AGENTS.md`

When a file-touching action names a path in a directory **below `cwd`** (or anywhere in the work root outside the chain), the host looks for `AGENTS.md`, `AGENTS.local.md` and the operator's extra names below the deepest shared startup-chain ancestor, with at most 16 new directories per touch. A negative result is cached until reload. A file found is a source like any other: approved by hash (silent), auto-accepted (silent), or **needs consent**, in which case the sheet opens mid-turn and the turn waits. An approved nested file joins the active set under the same pool. A nested file never replaces an outer one: the more specific text comes later.

## 10. Bounded `@include`

If it does not ship, a line `@include x` is literal text and nothing else changes. A line consisting only of `@include <relative-path>`, outside a fenced block, in `AGENTS.md`, `AGENTS.local.md`, an extra file, a rule or a `SKILL.md`, names another file for the model.

Across one scan or activation, share a cap of 64 include targets and 4 MiB of include reads. An operator can inspect each source and its parent edge. A removed or changed child is revalidated on reload and resume. Cap, duplicate, cycle and missing-approval outcomes remain visible without carrying the omitted bytes.

- **Limits:** depth at most 3 (the first file is depth 0); at most 8 includes per root file in total; at most 64 KiB each; a regular text file with the extension `.md`, `.markdown` or `.txt`; resolved relative to the including file and **inside the same tree** (the work root; a skill's own folder for a skill; the including file's tree for a global file); never under `.relavium` or `.git`, never sensitive; each file once (`dev:ino`); a cycle ignored.
- **Consent covers every hash:** an included file is **its own source with its own ledger key** (layer inherited from the includer, shown `via AGENTS.md` on the sheet), so a change in the target runs the risk gate on the target.
- **The included text is not spliced** into the includer: it is a **separate frame placed right after it**, labelled `included from <path>`, so frames and hashes stay one to one. An include that cannot be honoured is replaced in the model-bound text by `[relavium: include not loaded: <reason>]`.

## 11. `/skills`: the person's side

`/skills` opens **Skills**, **Rules**, **Built-in** and **Import**. `←/→` switches
tabs. Skills shows the project or global source, description and status. Rules shows
the matching paths and whether a rule is active. Built-in lists Relavium's
package-owned library ([ADR-0205](../../decisions/0205-relavium-ships-a-product-owned-built-in-skill-library.md)):
those rows are always ready, cannot be approved or edited, and can be used and
deactivated like any active skill. [ADR-0190](../../decisions/0190-skills-use-the-slash-picker-and-reviewed-imports.md)
also adds skill suggestions to the `/` picker (built-ins are not added there).

| Key | Does |
|---|---|
| `↑/↓` | select |
| `Enter` | In chat, use a ready skill or review one that needs approval. On the Home, inspect the source. In Import, review the selected copy. |
| `[v]` | Show details when the skill's primary action is use or review. |
| `[u]` | In chat, use a skill from its details or start an available rule. |
| `[a]` | **chat only, approve**: the same letter and intent as `[a]` approve in `/context`; approve a project skill or rule, or explicitly approve the current global manifest for headless use (re-offers a source skipped at the sheet); a user-started popup step answered by the `Ctrl+Y` chord on an acknowledged frame, which writes an `approved` entry with `how: "trust_command"` ([instruction-files.md](instruction-files.md) §6); `Esc` and `Ctrl+C` never approve. |
| `[d]` | In chat, stop using the active skill or rule. Its saved approval remains. |
| `[t]` | In an eligible chat detail, review withdrawal of the selected approval. Enter confirms on the settled review. Esc keeps it. |
| `[c]` | copy the text |
| `Esc` | close |

The Home detail is read-only. In a chat, open `/context` or the live `/skills` detail to withdraw approval. The review names the source and explains when active use ends. The host checks the current source and the reviewed approval IDs before recording withdrawal. If another approval arrived while you were reading, reopen the detail to review the new state. If typing cancelled the review, use an arrow key before pressing `t` again. After an early or expired Enter, press `t` again and wait for the confirmation to unlock. Withdrawing a global approval changes headless use only. If the approval was withdrawn but the active list could not refresh, reload in `/context`.

Select a skill in the `/` picker to put `/skill-name ` in the editor. Add a
request and submit it, or submit the name to activate the skill for the next
prompt. On the Home, submission opens a chat and follows its approval flow.
Built-in commands reserve their names on every surface. If a skill shares a
name with one, invoke it with `/skills <name> [request]`.

A request uses one turn. The transcript stores the invocation and the request.
The model receives the request as user text and the skill through active context.
Use the existing consent flow to approve the current content.

### Import a skill

The **Import** tab looks for skill folders in `.claude/skills` and `.opencode/skills`
along the current project chain. It hides a candidate when its exact destination
already contains `SKILL.md` and refreshes the list after copying. A folder with
only helper files can still be reviewed. The same name at another project scope
or in the global catalog follows the usual precedence rules.
Press `Enter` on a highlighted skill to review it.
For several skills, press `x` to mark or unmark a row, or `a` to mark all names
with a single source. Where a name has multiple sources, mark the version you
want with `x`. Selecting another version replaces the previous selection for that
name.

Press `Enter` to review the selected skills together. The review opens with a
count and the skipped entries, with a reason for each. The copy plan groups
ready skills by project and source and shows their destination roots once.
Each skill shows its files, with scripts called out. Read the copy plan, press
`Enter`, then confirm the ready skills together with `Ctrl+Y`. The originals stay
in place. Copies go to `.agents/skills` at the corresponding project scopes.
The result shows the completed copies and any items that need attention. Each
installed skill goes through its normal approval flow when loaded.

The review can complete a compatible destination folder without `SKILL.md`.
It shows the files to add and the existing files and folders to keep. A
matching file is reused when its bytes and executable status match the source.
A manifest added after the list was opened, a conflicting entry, or an
unverifiable path skips that skill. Other ready skills can proceed in the same batch.

Relavium verifies a new destination in private staging before publishing it
as one folder. For an existing folder, it adds the missing files and checks
the completed tree before installing `SKILL.md`. An interrupted copy can
leave companions in place. A fresh review can reuse the matching files.
A batch publishes one checked folder at a time. A later conflict or changed
source leaves completed copies in place and is shown in the results.
An abrupt exit before publication can leave a private `.relavium-skill-import-*`
directory beside the destination. A new review can retry the copy without using
that directory. In an existing folder, the next review first asks the native
adapter to recover any abandoned file staging it can verify. It skips that
skill if reserved staging remains. Let any active copy finish before reviewing
again. Each skill is limited to 80 entries, eight path segments and
4 MiB of file data. `.relavium/skills`
is outside discovery because `.relavium` is reserved for Relavium's private state.

**The reasons a skill, rule or include is not in use** are a closed set, shown in these words and never said to the model beyond the fixed unavailable text:

| Reason | Shown as |
|---|---|
| `bad_header` | `skipped · bad header` (plus which rule) |
| `not_approved` | `skipped · not approved` |
| `shadowed` | `shadowed by project` or `shadowed by global` |
| `scan_limit` | `not scanned · 200-skill limit` (a rule past the 50-per-directory bound: `not scanned · 50-rule limit`, [§8](#8-scoped-rules)) |
| `over_budget` | `not opened · active budget full` |
| `outside_root`, `not_regular`, `too_large`, `not_text`, `unreadable`, `changed_while_reading` | `skipped · <reason in words>` |
| `changed_since_activation` | `dropped · changed since it was activated` |

Status words in the list: `ready`, `shadowed`, `skipped · not approved`, `skipped · bad header`, `⚠ allowed-tools ignored`. Every name, description and path comes from the repository, so each goes through `scrubPopupText` and the `<U+XXXX>` escapes before it is drawn or copied (S14): a description cannot draw a key token. `/context` shows the skills and rules counts and the active set.

## 12. Strings the CLI prints

| When | Text | Where |
|---|---|---|
| a skill or a rule is not in use | the reasons table of [§11](#11-skills-the-persons-side) | `/skills`, `/context` |
| an active entry changed since activation (resume) | `<name> changed since it was activated · use it again to reload` | transcript line |
| the active pool or the item cap is full | `Too many active items: <name> not loaded · /skills` | transcript line |
| global skills changed | `<n> global skills changed since your last chat` | transcript line, never blocks |
| a rule or nested file became active | `rule active: <file> · from the next turn · /context` or `instructions active: <path> · from the next turn · /context` (proposed — OD-S11; the clause drops if OD-S5 is ruled) | transcript line |
| skills were skipped at build | `<n> skills skipped · /skills` (proposed — OD-S11) | transcript line, once per build |
| a rule was skipped at build | `Rule <file> skipped: <reason in words> · /skills` (proposed — OD-S11) | transcript line, once per build |
| the catalog was shortened or cut at build | `Skills list shortened to fit its budget (<n> left out) · /context` (proposed — OD-S11) | transcript line, once per build |
| the person starts a skill | with arguments `skill <name> started · /skills`; without, the notification `Skill "<name>" is active.` (proposed — OD-S11) | transcript line, notification |
| the model opens a skill | `skill <name> loaded · /skills` (proposed — OD-S11) | transcript line |
| `/skills <name>` for an unknown name | `No skill named "<name>". Open /skills to see the list.` (proposed — OD-S11) | notification |
| known skill invocation at the Home's landing | opens a chat, then reviews or activates the skill | chat |
| `/skills` on the Home | `Start a chat to use a skill.` and the Import tab for project copies | the popup |
| `/skills` with nothing to list | `No skills found. Add a folder with SKILL.md under .agents/skills.` or `No rules found. Add a Markdown file under .relavium/rules.` | the selected tab's empty state |
| the model asks for an unavailable skill or file | `That skill is not available.` · `That file is not available.` · `That file is larger than 128 KiB and was not read.` | tool result |
| the catalog omitted skills | `[relavium: N more skills are not listed because of the catalog budget; the user can see them with /skills]` | the region, and `/context` as `skills 41 listed · 12 omitted` |
| an include cannot be honoured | `[relavium: include not loaded: <reason>]` | the region |

## 13. Configuration

The **schema lives in the *Proposed … MVP-5* section of [config-spec.md](../contracts/config-spec.md)**; keys and layers:

| Key | Type | Default | Bounds (config-spec) | Layer |
|---|---|---|---|---|
| `[skills].enabled` | bool | `true` | | global only |
| `[skills].catalog_tokens` | int | `0` (automatic) | `0`, or 200 to 8,000 | global only |

A repository layer naming either key fails the strict-config check. The scan bounds, the active-set bounds and the matcher's meter are constants, not settings. The active pool reuses `[instructions].max_file_tokens` and `max_tokens`.

## 14. Events and persistence

`session:context_loaded` ([sse-event-schema.md](../contracts/sse-event-schema.md)) carries `skills: { catalog, tokens, omitted }` (skills listed to the model, catalog tokens, skills left out by the budget) and `rules` in the shape of `instructions`; no names, paths or text. Activation writes no event; its record is the content-free row and, in a chat, a transcript line. Nothing here enters `history.db`, `agent_snapshot` or the ADR-0026 export as text (S6).

## 15. Errors and edge cases

| Case | Behaviour |
|---|---|
| no skills anywhere | no catalog section, no skill tools offered; `/skills` lists nothing and says so |
| the same name in two directories | the nearest wins; the other is `shadowed` |
| `SKILL.md` over 128 KiB, or the scan reaches 16 MiB | skipped (`too_large`) or stopped with a visible reason |
| a skill changes after approval | `skipped · not approved` in `/skills`, dropped from the catalog, refused by both tools until it passes the risk gate or is approved again |
| a helper file changes | not part of the consent; `read_skill_file` returns the current text as untrusted data |
| `read_skill_file` on a symlink out of the folder | the fixed unavailable text |
| invalid rule header | the rule is skipped with a warning; never always-on |
| a rule matches but its hash is not approved | not activated; the session-open sheet asked, or headless it is skipped |
| the active pool is full | the activation is refused with the fixed text; nothing older is dropped |
| resume of a session whose active file changed | the entry is dropped with its line; consent is evaluated again |
| a global skill is missing, unreadable or over a bound | skipped with a reason; never blocks |
| a description with hidden characters | shown as `<U+XXXX>` to the model and the person; the sheet's finding rows list them |

## 16. Bounds at a glance

| Bound | Value |
|---|---|
| skills per scan, bytes read per scan | 200, 16 MiB |
| `SKILL.md` size, frontmatter window, description | 128 KiB, first 8 KiB, 1,024 characters |
| catalog budget | automatic 500 to 3,000 tokens, or `catalog_tokens` (200 to 8,000) |
| description caps while shortening | as written, 200, 80 characters, then names only |
| `read_skill_file` path, file | 256 characters, 128 KiB |
| names visited per scan | 8,192 total, 1,000 per root |
| active set | 32 items, 16 scoped rules; each body at most 4,000 tokens, the pool 8,000 tokens |
| `use_skill` calls | at most 4 a turn (proposed — OD-S8) |
| rule files | 50 per chain directory, 256 KiB per file, 16 MiB total |
| rule header | 16 patterns of at most 256 characters |
| glob alternatives, expansions, meter | 8, 16, 1,000,000 units |
| `@include` | depth 3, 8 per root file, 64 KiB each, 64 files and 4 MiB total |
| scan time | at most 30 ms for 50 skills (a target) |

## 17. Pins (tests the build must carry)

1. Grammar: a 64- and a 65-character name; a 1,024- and a 1,025-character description; a header closed at byte 8,192 and at 8,193; a folder and `name` that differ; an alias in the YAML; `allowed-tools` present. Each bad header skips the skill, shows a warning and does not load it.
2. Scan: 200 skills load and the 201st is `scan_limit`; 16 MiB is the ceiling; a symlinked skill folder inside the root loads and one pointing out is `outside_root`; a skill is read once.
3. Catalog: the budget at windows of 32k, 200k, 1M and unknown; each pass P0 to P4 reached by a fixture; `memory: none` has no catalog and no tool in the offer.
4. Tools: `use_skill` of an unknown, a skipped, a changed and a budget-refused skill return the **same** text; `read_skill_file` refuses `..`, an absolute path, a NUL, a symlink out, a sensitive file, a binary file and 128 KiB + 1; neither tool is offered where the delegate is unwired; both appear in `plan` without a card.
5. Active set: rows are content-free (a fixture string never appears in the table); no file is read on the capture path (a spy on the file system sees none) from the immutable checked snapshots; after resume and after `/context` `[r]` a changed file is dropped with its line; a reseat keeps the set; the pool refuses rather than evicts; the section is byte-stable between changes.
6. Consent: a project skill, a scoped rule, a nested file and an include each follow the evaluation of [instruction-files.md](instruction-files.md); a global skill is notify-only; headless loads only exact approved hashes; one sheet covers a session's new sources.
7. Scripts: a skill whose text names `./scripts/x.sh` leaves the command classified as any other (a card in `auto`), never remembered by skill; `allowed-tools` changes nothing.
8. Rules and matcher: a table-driven suite (each grammar form, each rejected form, `*.ts` at depth, brace limits, a hostile pattern within the meter); `paths: []` never activates; an invalid header is never always-on; a path outside the work root and the results of `find_files` activate nothing.
9. Surfaces: `[a]` in `/skills` is a chat-only popup step answered by `Ctrl+Y` and writes `how: "trust_command"`. Outside a project, only global skills are scanned. Effective skills appear in the interactive picker. Home imports require review and a guarded confirmation. The message of `/skills x` stores display text and no body.

## 18. Design review pins

- Project containment uses native canonical components and a checked descriptor. The global reader binds the declared operator-owned skills root and the selected skill folder. Helper publication revalidates the manifest and reads a regular private-route file with one link. Scope and route details remain local on failure.
- Shared discovery stops after 8,192 visited names. Each root remains limited to 1,000 names. Rules use an aggregate 16 MiB budget in addition to their per-file limit. Skill name precedence is determined before checking approval, so an invalid or declined nearest manifest retains its shadowing position.
- An explicit invocation with arguments retains the selected body before optional omission frames. The host checks the composed first request and output reservation for each candidate with an authoritative window. An unknown or custom window follows ADR-0149's ordinary overflow handling. If the required frame still cannot fit, the host stops before sending the arguments and the terminal's Up Arrow recalls the command.
- The startup sheet discloses each new checked include alongside its includer and saves a separate approval for each source. A manual approval in Skills uses the same file identities and exposes each new include on its own review pages. `/context` can withdraw an include before its parent is activated.
- The context report marks an active item omitted when its frame does not fit. The active-set entry persists for later requests.
- The model may read the privately projected body or helper text during its current turn. The event, receipt and persistence boundaries keep the tool identifier and its fixed structural outcome. Runtime output cannot spill these private results into an ordinary durable output file.
- A stopped rule stays suppressed until the person restores it, within the current conversation. The active-set persistence policy keeps that choice across disk resume and reseat. The user starts a fresh matching set with `/clear`.

## 19. Open decisions this page cites

OD-S1 to OD-S8 and OD-D are defined in the open-decisions list of [ADR-0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md), and OD-U5-1 to OD-U5-9 in the [unit 5 plan](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md). The two ids that belong to this page are:

| Id | Question | Choice made here |
|---|---|---|
| OD-S10 | The three refusal texts of `read_skill_file` ([§5](#5-the-two-model-tools)) | `That skill is not available.`, `That file is not available.` and `That file is larger than 128 KiB and was not read.`, one per class, never the reason |
| OD-S11 | The notice copy of [§12](#12-strings-the-cli-prints) and the 50-rule-file bound per chain directory ([§8](#8-scoped-rules)) | the strings as written; the design review of the unit may reword them |

