# ADR-0154: The policy of asking in `auto` — command classes, a session grant for a kind, typed git inspection and a decision record

> **Draft.** The maintainer accepts; nothing downstream starts until Accepted.

- **Status**: Proposed — 2026-11-29. Records the maintainer's rulings of 2026-11-29 as D90 (`auto` keeps egress, OS and MCP actions silent, with a revisit trigger), D91 (the verify-kind grant, its suspension rule and confinement in `auto`), D94 (the attention bell), D96 (a **reviewer**, an optional second model that may approve what `auto` would ask about, is built as MVP-5 unit 9, opt-in and off by default; its design is ADR-0158 and the five principles of §9 bind it), D99 (the structural file tools are cardless only while undo covers the call), D100 (with OS confinement active, a command the person approved runs as approved; confinement only replaces a question) and D101 (2026-11-30: the reviewer's domain is not narrowed; the work goes into making the reviewer more accurate, faster and safer and into telling the person about the risk, so this ADR no longer claims that a gap in the classifier "only lands on a wrong card"). Nothing in it has been built or run; every budget and number is a target. D64 tier: **rigor** with a separate security sitting (an approval path, a consent store, a new terminal sink and a process spawn). Built, if accepted, in [MVP-5 unit 2](../roadmap/phases/mvp-5/unit-2-auto-flow.md) (plan: [mvp-5.md](../roadmap/phases/mvp-5.md)); the reviewer is built in MVP-5 by [unit 9](../roadmap/phases/mvp-5/unit-9-reviewer.md) (its producers: the `reviewer_abstained` code, the `reviewer` values and the `reviewer_pass` scope that the rows of §4, §6 and §7 name), while the table itself, with the `reviewer` column and the `reviewer_pass` scope value already in it, is created by unit 2, so unit 9 needs no migration of it.
- **Date**: 2026-11-29
- **Decides**: the five command classes (C0, C1, F, C2, C3) and the one pure, allowlist-shaped `classifyCommand`; the four host-computed C2 facts that the reviewer is shown (§1.6); the typed, hardened `git_inspect` tool and the in-place hardening of `git_status`; a session grant for a *kind* of command (the verify kind) that any approved file write suspends; the complete mode-by-action matrix after this ADR; what `auto` still leaves silent and why (D90), and what changes when OS confinement is active; the mode label and the one closed "why asked" table for every approval card; `/permissions` showing kinds, tool-level grants and recent decisions; the `approval_decisions` table; the attention bell; the five principles (I-1 to I-5) that bind the reviewer; how the table is used to measure before anything is widened; the security floor S8 to S11 as it applies here.
- **Amends** (dated notes owed in each when this is accepted; the old bodies are not edited): [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1 (four sentences) and §2 (one) and §4 (the prompt sentence), **not §3**; [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) (the `auto` row, §3's saved-result clause for `auto`, note 10); [ADR-0137](0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2 (what the screen shows); [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) Decision 1 and 6. The exact sentences are in "What this amends" below.
- **Related**: [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md) (a refusal returns to the model, with text that does not depend on the target), [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) (the card, its chords and guards, unchanged), [ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) (the sheet frame and the wait clock the bell reads), ADR-0155 (file changes are snapshotted and can be undone), ADR-0156 (commands run confined by the operating system where it can), [ADR-0158 (a second model may approve what auto would ask and can never refuse or grant)](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (the reviewer, built in unit 9; this ADR is written with the reviewer's rows in it, and ADR-0158's Amends line is the exact list of them: two rows of §4, one code in §6, one column and one scope value in §7, with §9's principles unchanged), ADR-0149 (the labelled context region: the model is told its mode there), ADR-0153 (notes: reads one session fact from §7), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) (the `/permissions` popup), [ADR-0145](0145-the-cli-has-one-surface-language.md) (the language the new strings follow), [ADR-0120](0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md) and [ADR-0124](0124-inspect-retained-run-effects-before-file-preparation.md) (the saved-result decision), [ADR-0084](0084-consent-before-a-local-mcp-spawn.md) (MCP spawn consent), [ADR-0050](0050-cli-history-db-at-rest-posture.md) and [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) (what may be stored), [command-permissions.md](../reference/cli/command-permissions.md), [chat-session.md](../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057), [security-review.md](../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs).

## Context

The person who runs `auto` wants flow: the agent works, and the product interrupts only for something that deserves a person. Today it interrupts in two shapes. **Every command asks** unless the person remembered its exact argv (and no file was written since) or approved that exact argv for the session ([ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1, [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)); a coding session runs dozens of distinct test, lint and build argv, so `auto` asks a great deal. And **nothing says why**: the card does not name the mode it is in, does not say which rule made it appear, and `/permissions` lists only exact-argv approvals and remembered commands, so a tool-level "allow this tool" answer (`Ctrl+G` on a file-write or network card) cannot be seen or withdrawn.

Five facts from the code shape the answer (read 2026-11-29):

- **`modeDecision`'s `auto` arm** (`apps/cli/src/chat/chat-mode.ts`) asks about a protected target and about a command that is not pre-approved, and approves *everything else* without a card: a file write, a network call, an ambient OS action, a discovered MCP tool. It does not apply `accept-edits`' rule that a delivered saved-result write is never waved through, so the two modes disagree.
- **The command-risk code is a deny-list.** `codeCarrier` (shells, inline-code interpreters, wrappers) and `namesProtectedPath` are speed bumps that put a warning on the card; [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1 says in terms they are "not a security boundary". `make`, `npm run`, a git alias, `awk` and `vim -c` carry code and are not in the table. `programName` normalises to a base name, and the host's `resolveExecutable` passes an explicit path through unchanged, so a name in a table says nothing about which file runs.
- **`git_status` has no card and an unhardened spawn.** It is ungated (no `policyTarget`), the model picks `status`, `log` or `diff`, and the child inherits `HOME`, so the operator's global git configuration (aliases, `core.fsmonitor`, a pager, diff drivers) and any repository configuration apply. The same tool's `diff` prints the contents of a tracked file the read floor would refuse to `read_file`.
- **Approval answers are not recorded.** `agent:approval_requested` is a request event the persister drops; there is no decision event, and the session-record `kind` column is a closed CHECK list, so how often the product asks, per class, is unknown. Without it every widening is an opinion.
- **Today's egress, OS and MCP tools are silent in `auto`.** `withMcpGrant` unions every discovered tool of an MCP server whose spawn the person consented to ([ADR-0084](0084-consent-before-a-local-mcp-spawn.md)) into the built-in chat agent's grant, and the `auto` arm approves them without a card. The built-in default grant itself holds no network or OS tool; an authored agent can.

Two published studies are the evidence this ADR leans on for how little weight a model's approval can carry (§9); both are *published, not reproduced by Relavium; read from the abstract and figure captions; Relavium measures its own* (§10). arXiv 2604.04978: an independent evaluation of a production two-stage transcript classifier on a deliberately ambiguous benchmark (128 prompts, 253 state-changing actions) measured an end-to-end false-negative rate of 81.0%, against the 17% the vendor reports for production traffic; 36.8% of actions fell outside the classifier's scope. arXiv 2609.19587: a red-team study in which an adversarial agent tries to evade production blocking monitors found that, averaged over its evaluation settings and side tasks, the monitors failed to block over 55% of attacks (prompt injection aimed at the monitor succeeded in 79% of trials); design changes improved the monitors, and changing the monitor model alone did not decrease attack success; the study's name for the run-then-write vector is "execute-then-write" (43% and 72% attack success against two monitors, 31% when every edit is monitored). That is why the policy in this ADR is deterministic and the **reviewer** of ADR-0158, which the maintainer chose to build (D96) against the recommendation to measure it in a recording-only mode first, is opt-in, off by default, never a security boundary, and bound by the five principles of §9.

## Decision

**We will classify every command by an allowlist-shaped, pure function whose default is "ask"; give the model a typed, hardened way to read git state that needs no card in any mode; let a person allow the verify *kind* once per session, suspended by any approved file write; keep egress, OS and MCP silent in `auto` as an explicitly recorded exposure with a revisit trigger; label every card with its mode and the one rule that made it ask; write one content-free row per governed decision so that every later widening starts from a count; and bind any model that may approve a command (the reviewer of ADR-0158) by five principles that no later design may relax.** No answer chord, no guard, no lock, no dwell and no input rule of [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) or [ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) changes.

### 1. Command classes and `classifyCommand`

| Class | Name | Meaning | What it does to asking |
|---|---|---|---|
| C0 | read | A read through the read floor. In MVP-5 **no `run_command` argv is C0**: the typed read tools carry the class (`read_file`, `list_directory`, `search_files`, `find_files`, `git_inspect`, `git_status`). The value exists in the classifier and the record so a later grammar can add one by amendment | Never reaches the approval hook; runs in every mode, `plan` included |
| C1 | verify | A recognised test, lint, type-check or build command (grammar below) | Asks the first time; the card offers the **kind** (§3); after a grant it runs until an approved write pauses it |
| F | file operation | `mkdir`, `mv`, `rm` of one file or `rmdir`, with validated operands (below) | Recognised for display; asks everywhere C2 asks; never silent (§1.4) |
| C2 | unknown | Everything the grammar does not name. **The default** | Asks (Once, Session for the exact argv, Remember); with OS confinement active in `auto`, a C2 command that nothing approved runs confined and unasked (§5) |
| C3 | carrier, network, privilege, destructive, install | A match in the table below | Asks every time, **Once only**: no Session, no Remember, no kind, and no grant of any kind is consulted |

```ts
// Shape, not final names (the unit's design review fixes the identifiers).
// Pure and synchronous: no I/O. Total: it never throws.
type CommandClass = 'C0' | 'C1' | 'F' | 'C2' | 'C3';
type C3Reason = 'privilege' | 'network' | 'destructive' | 'install' | 'carrier'; // display precedence
interface ClassifyContext {
  readonly cwd: string;                  // the host-pinned working directory, never model-supplied
  readonly workspaceRoot: string;        // real path of the session root
  readonly verifyScripts: readonly string[]; // [preferences].verify_scripts (operator, global config only)
  readonly program: string | undefined;  // the caller's cached ambient-PATH resolution of argv[0] (real path), or undefined
}
interface Classification {
  readonly class: CommandClass;
  readonly kind?: 'verify';              // C1 only
  readonly c3Reason?: C3Reason;          // C3 only
  readonly protectedPath: boolean;       // namesProtectedPath(...), computed for every class
}
declare function classifyCommand(argv: readonly string[], ctx: ClassifyContext): Classification;
```

**Evaluation order, first match wins.** (1) An empty argv is **C2**. (2) An F match is **F** (§1.4): a narrow positive match whose only C3-listed program is `rm`, and `rm` is claimed here first. (3) Any C3 match is **C3**, with a program's verbs looked for on **any later element** (so an option with a value before the verb, `pnpm -C ../x install`, cannot hide it) and a `git` global option before its verb (`-c`, `-C`, `--config-env`, `--exec-path`, `--git-dir`, `--work-tree`) a `carrier`; an `rm` that F rejected falls to the `destructive` row here, and `mkdir`, `mv` and `rmdir` that F rejected match no C3 row and fall on. (4) A malformed argv (a NUL or control character in any element, more than 16 elements, an element over 240 characters) is **C2**. (5) The C1 grammar is **C1**. (6) Otherwise **C2**. **C3 comes before the malformed gate on purpose:** a `curl` padded to 17 elements must stay C3 and be answered Once only, not become a C2 that offers Session and Remember. `protectedPath` is computed for every class and is independent of the class: an argv that names a protected path can never satisfy C1's operand rule (G-4), so it lands in C2 or C3 with the flag set, and the flag makes the card **Once only** and keeps the command out of every silent route in every mode, confinement included.

**The model supplies none of this.** The classification reads `argv` and the host's own facts. It never reads a file's contents (`package.json`'s script body, a Makefile, a lockfile): which script *name* is allowed is operator configuration, what the script *does* is repository content, and S8 forbids a file from widening authority. No label, flag or hint in a tool call is read (S9); `run_command`'s `cwd`, `env` and `timeoutMs` are already config-only.

#### 1.1 The C1 grammar (a positive match; anything else is not C1)

All of G-1 to G-8 must hold.

- **G-1 A bare program that resolves outside the workspace.** `argv[0]` matches `^[A-Za-z0-9._+-]{1,64}$` (the rule [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2 already uses for a grant's label), and the host's resolution of `argv[0]` through the ambient `PATH` (`ctx.program`, a real path) is **not inside the workspace root**. `./node_modules/.bin/vitest`, `/tmp/pnpm`, `C:\x\pnpm.exe` and a program that resolves into the workspace (a `PATH` entry that is relative, empty or inside the tree) are **C2** with the reason on the card (`resolves inside the workspace` / `a path, not a program name`). The caller resolves the program once and caches positive answers for the session, so the function stays synchronous.
- **G-2 A table program and verb, exact and case-sensitive.** No abbreviations (`npm t`), no aliases, no short-option clusters.
- **G-3 Flags are a closed set per program, value-less unless the table gives a value class.** A flag outside the set makes the argv C2. The sets never contain a flag that selects a configuration, plugin, loader, require, exec or script path, a flag that writes (`--fix`, `--write`, `-u`), or one that does not terminate (`--watch`, `-w`).
- **G-4 Operands are plain relative paths.** Characters `[A-Za-z0-9_./-]`, no leading `-`, no `..` segment, not absolute, no `~`, resolved lexically against `cwd` stays under it, and `namesProtectedPath` is false. The charset excludes `=`, `:` and `@`, so `VAR=value`, `HEAD:.env`, `@responsefile` and `host:path` cannot be operands. **At most 8 operands** (`MAX_OPERANDS`), inside G-7's 16 elements; a ninth operand is C2.
- **G-5 A package script is named from the operator's list.** For `pnpm`, `npm`, `yarn` and `bun` the shapes are `<pm> test` and `<pm> run <S>` with `S` in `[preferences].verify_scripts` (default `test`, `lint`, `typecheck`, `type-check`, `check`, `build`), optionally followed by operands (G-4), with or without a leading `--`. The key lives in the operator's global config only; a repository file that sets it fails strict config, as every operator-owned key does ([ADR-0033](0033-strict-config-files-amends-0023.md), [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md)).
- **G-6 `make` takes one target** from `test`, `check`, `lint`, `build`, and no other operand: an operand containing `=` (a variable override), `-f` and `-C` are all C2.
- **G-7 Bounded.** At most 16 elements, 240 characters each (the malformed-argv bound above).
- **G-8 The table is the whole list.**

| Program | Allowed shape after the program | Notes |
|---|---|---|
| `pnpm`, `npm`, `yarn`, `bun` | `test` or `run <S>` (G-5); `bun test` is bun's own runner | passes operands to the script; the script's body is repository code |
| `vitest` | optional `run`, then operands | no `--config`, no `--watch` |
| `jest`, `pytest` | operands; a few value-less flags (`-q`, `-x`, `-v` for pytest) | no `-c`, no `--rootdir` |
| `go` | `test` and operands `./...` or `./<path>[/...]` | |
| `cargo` | `test`, `check`, `clippy` or `build`, then `--workspace`, `--all-targets`, `--release`, `--locked` | no `--manifest-path`, no `--config` |
| `tsc` | `--noEmit`, optionally `-p <path>` | without `--noEmit` it writes: C2 |
| `eslint`, `ruff` (`check`), `mypy` | operands | no `--fix`, no `--config` |
| `prettier` | `--check`, then operands | `--write` is C2 |
| `make` | G-6 | |

The final flag lists are data in one module; this ADR fixes the rules above and the program/verb list. Adding a program, verb or flag is an amendment that cites §10's counts, not an edit.

**What C1 is not.** C1 is "a command whose ordinary meaning is to check or build", not "a command that is safe". It runs repository-defined code: a package script, a Makefile recipe, a test runner's configuration and plugins. It is the same authority as the person typing the command, and what the grant adds is that the model chooses *when* and *how often* inside the grammar. That is why the grant is a session kind that a write suspends (§3) and why confinement (§5) is what bounds it when available.

#### 1.2 The C3 table (carriers, network, privilege, destructive, installs)

A match on any row is C3, whatever else the argv looks like. Names are compared as `programName` does (base name, case-folded, no `.exe`, no drive prefix, no stream suffix, version digits ignored).

| Reason | Matches |
|---|---|
| `privilege` | `sudo`, `doas`, `su`, `pkexec`, `runas`, `chown`, `chgrp`, `setcap`, `chmod`, `chattr`, `setfacl` |
| `network` | `curl`, `wget`, `nc`, `ncat`, `netcat`, `ssh`, `scp`, `sftp`, `rsync`, `ftp`, `telnet`; `git` with `clone`, `fetch`, `pull`, `push`, `remote`, `submodule`; `npm`/`pnpm`/`yarn publish`; `docker`, `podman`, `kubectl`, `terraform`, `aws`, `gcloud`, `az` |
| `destructive` | `rm` that is not F, `dd`, `mkfs*`, `shred`, `truncate`, `kill`, `pkill`, `killall`, `find` with `-delete`; `git` with `reset`, `clean`, `checkout`, `restore`, `rebase`, `branch -D`, `stash drop`, `gc` |
| `install` | `npm`/`pnpm`/`yarn`/`bun` with `install`, `i`, `add`, `ci`, `update`, `upgrade`, `remove`, `link`, `dlx`, `exec`; `npx`, `bunx`, `pnpx`, `uvx`; `pip`/`pip3`/`pipx`/`uv`/`poetry` with `install`, `uninstall`, `add`, `remove`, `sync`; `cargo install`, `go install`, `gem install`, `bundle install`; `brew`, `apt`, `apt-get`, `dnf`, `yum`, `pacman`, `apk`, `winget`, `choco`, `scoop`, `corepack` (the reason covers removal too; its card text does not change) |
| `carrier` | the existing `codeCarrier` table of [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1 (shells; interpreters given inline code with `-c`, `-e`, `-E`, `-p`, `-r`, `--eval`, `--command` or `--print`; wrappers, `find -exec`), unchanged; **and** an interpreter of the `python` family (`python`, `python3`, `py`, `pypy`) given `-m` (any module: `-m pip`, `-m http.server` and `-m venv` run code or reach the network, so `python3 -m pytest` is a carrier too); `open` and `xdg-open` (they hand a file or URL to another program: an OS action); **and** `git` carrying a global option before its verb (`-c core.pager=sh log` would otherwise be C2) |

When a command matches more than one reason, the card shows the first in this order: `privilege`, `network`, `destructive`, `install`, `carrier`.

**What this table is, and is not.** It is a deny-list, and it is **not the pass mechanism**. Without confinement and without the optional reviewer nothing passes unasked because a command is *not* in it: an unknown command is C2 and asks. With confinement (§5) the operating system bounds what an unapproved command can do: a missed `curl` runs without network and fails. The table decides which *card* a command gets (Once only, an escalation card) and which answers it may not be given. **It has gaps, and a gap is not harmless everywhere.** A verb or program it misses is a C2 command: that costs the wrong card (Session and Remember offered where only Once was meant), and, where the optional reviewer (ADR-0158) is `on` and confinement is unavailable, it can also reach the reviewer as a C2 command that a complete table would have made once-only, and be approved (D101: an accepted, disclosed risk, not a boundary).

A C3 command is answered **Once only**: `Ctrl+G` and `Ctrl+O` are not offered, and a grant that already matches the argv (a remembered `npm install`, an older session answer) is **not consulted**: classification precedes every grant lookup. The first fact appears on the card's why row (§6). Remembered grants for argv that are now C3 stay in the store, are listed in `/permissions` with the note `asks every time (kind: installs)`, and are never matched.

#### 1.3 Why a deny-list was rejected as the mechanism

The deny-list is what exists, and it has the failure the code already documents: every name added is a bypass someone found, and the model can rephrase around it (`make`, `npm run`, `awk`, `vim -c`, `git -c alias.x=!...`). An allowlist-shaped grammar fails in the safe direction: a mistake in it means a command *asks*, and a mistake in the deny-list means a command *runs*. The deny-list survives only as the C3 card router above, where its failures are cosmetic.

#### 1.4 F, file operations, recognised and not silent

F matches `mkdir [-p] <path>`, `mv [-n] <src> <dst>`, `rm <file>` (no flags) and `rmdir <dir>`, with **1 to 8 operands** (G-4's cap), each a plain relative path (G-4's rule), lexically inside the workspace, **not the working directory, not an ancestor of it** (`rm -rf .` and `mv .. x` are what `namesProtectedPath` does not see), not under a protected directory, and with no glob character. An operand that fails: `rm` becomes C3 destructive; `mkdir`, `mv` and `rmdir` become C2. **F always asks, in every mode**: it asks wherever C2 asks, it is **not in confinement's unasked set** (R7 covers only C1 and C2, §5), and it stays a card after [ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md) ships, because a command's effect is outside the undo store, so only the typed file tools can ever be cardless; the steer toward them is the remedy. F exists so the card can say `file operation by command: not undoable` and steer the model to the typed tools (the fixed-text steer is owed to ADR-0155).

#### 1.5 Examples (the unit's corpus starts here, at least 71 argv with every rejection reason: the 59 rows of the first draft plus one row for each C3 addition of 2026-11-30)

The `auto` + confinement column is the state in which **nothing approved the command**; a command the person approved (a card answer, a session answer, a remembered grant, the kind) runs as approved, unconfined (§5).

| `run_command` argv | Class | Decided by | `ask`, `accept-edits` | `auto` | `auto` + confinement |
|---|---|---|---|---|---|
| `pnpm test` | C1 | G-5 | card (offers the kind) | card first time, then by §3 | runs, confined |
| `pnpm test -- src/a.test.ts` | C1 | G-4 operand | as above | as above | runs, confined |
| `pnpm run lint` | C1 | `lint` in the list | as above | as above | runs, confined |
| `pnpm run deploy` | C2 | `deploy` not in the list | card | card | runs, confined |
| `pnpm test --watch` | C2 | flag outside the set | card | card | runs, confined (times out) |
| `pnpm test -- ../x.test.ts` | C2 | `..` in an operand | card | card | runs, confined |
| `pnpm install` / `npx vitest` | C3 install | table | card, Once only | card, Once only | escalation card, Once only |
| `vitest run --config /tmp/v.ts` | C2 | `--config`, absolute operand | card | card | runs, confined |
| `./node_modules/.bin/vitest` | C2 | G-1 not a bare name | card | card | runs, confined |
| `make test` / `make test CC=x` | C1 / C2 | G-6 | card (kind) / card | see §3 / card | confined / confined |
| `git status` (as a command) | C2 | not in the grammar: use `git_inspect` | card | card | runs, confined |
| `git push` / `curl https://example.com` | C3 network | table | card, Once only | card, Once only | escalation card, Once only |
| `bash -c 'echo hi'` | C3 carrier | table | card, Once only | card, Once only | card, Once only |
| `sudo ls` | C3 privilege | table | card, Once only | card, Once only | escalation card, Once only |
| `git -c core.pager=sh log` | C3 carrier | git global option before its verb | card, Once only | card, Once only | card, Once only |
| `curl` plus 20 padding elements | C3 network | C3 before the malformed gate | card, Once only | card, Once only | escalation card, Once only |
| `rm -rf build` / `rm ../x` / `kill 1234` | C3 destructive | table, F operand check | card, Once only | card, Once only | card, Once only |
| `chmod +x tools/gen.sh` | C3 privilege | table | card, Once only | card, Once only | escalation card, Once only |
| `python3 -m pytest` / `open https://example.com` | C3 carrier | the module and OS-action rows | card, Once only | card, Once only | card, Once only |
| `rm notes.tmp` / `mkdir -p src/new` | F | F rules | card | card | card (F is not in the unasked set) |
| `cat .env` | C2, protected path | `namesProtectedPath` | card, Once only | card, Once only | card, Once only |

#### 1.6 C2 facts for the reviewer (D101)

For a **C2** result the classifier also returns four **host-computed facts**: `runsProjectCode`, `writesWorkspace` and `writesGit` (booleans) and `script` (a name, or absent). They are derived from `argv` and closed tables, never from a file or from model text; they **gate nothing** (they can neither widen nor narrow the reviewer's domain); and they exist so that the reviewer ([ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) §4) is told in fixed words what the command line is known to do, in place of reading anything the repository wrote. **Unknown means yes:** a program or verb no row names is `yes` on all three. The tables and the test vectors are [command-permissions.md](../reference/cli/command-permissions.md)'s (*C2 facts for the reviewer*, the one home); the build list is [unit 2 §3.2](../roadmap/phases/mvp-5/unit-2-auto-flow.md). What they do not do: they do not say what the code a command runs does, and a `no` describes the verb, not the configuration around it. They replace the single fixed facts string of ADR-0158's first draft (OD-U9-10).

### 2. `git_inspect`: git state through a typed tool

**We will add a built-in tool `git_inspect`, offered to the built-in chat agent in place of `git_status` in `DEFAULT_CHAT_TOOLS`, ungated in every mode including `plan`, whose input is an enumeration and validated fields and never an argument vector; and harden `git_status` in place.** It is a C0 tool: no `policyTarget`, no gate flag, `isGovernedTool` is false, so it is advertised wherever a read tool is, headless surfaces included.

**The schema is [built-in-tools.md](../reference/shared-core/built-in-tools.md#git_inspect--read-only-typed-git)'s and is not restated here** (one canonical home). What this ADR fixes about it: a strict object whose `op` is `status`, `log`, `diff` or `show`; every field is validated and none is a risk label (S9); an argument that does not belong to the `op`, an unknown field and a value out of bound are `invalid_args`; a revision begins with a letter, digit or `_` and its grammar excludes `:`, `@`, `{`, whitespace, a backslash and glob characters, so no option can be injected and `<rev>:<path>` cannot be written; at most one range (`..` or `...`) for `log` and `diff` only; every path is a literal, relative, workspace-confined path that passes the read floor, and at most 32 are accepted.

**How it is spawned.** Every call spawns `git` through the existing process capability with the global flags `--no-optional-locks --no-pager --literal-pathspecs`, the configuration overrides `-c core.fsmonitor=false` and a `core.hooksPath` override whose value is **a path the host chooses that holds no hooks** (the null device; an empty value is not used, because git treats it differently across versions; the unit pins the chosen value against the git versions in the CI matrix), and `--no-ext-diff --no-textconv --no-renames` on **every** diff-producing op (the name-list pass and the patch pass alike, so a rename can never hide a path from the read floor), `--relative` on the name-list and patch passes so every printed path stays inside the workspace, then `--end-of-options`, the validated revisions, `--`, and the validated paths. A fixed output format is used for `log` and `status` (`--porcelain=v2 --branch -z` for status), so the result's shape does not depend on the operator's configuration.

**Core names, the host resolves.** `@relavium/core` builds the argument template from closed, platform-free flags and **names** the `git-readonly` profile; every platform-specific value (the null device for `GIT_CONFIG_GLOBAL` and for the `core.hooksPath` override) is **resolved and supplied by the host** in `apps/cli` (the project's non-negotiable rule 5: the engine holds no platform-specific import or path); how the override reaches the spawn (an argument pair added by the profile, or a `GIT_CONFIG_*` entry) is OD-U2-8's design choice.

**The `git-readonly` environment profile.** The spawn also receives a closed host profile, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=<the platform's null device>`, `GIT_TERMINAL_PROMPT=0` and `GIT_CEILING_DIRECTORIES=<the operator's home>` (so git never discovers a repository at or above the home directory), merged by the host in `apps/cli/src/engine/tool-host/process.ts` after the declared-environment check. `GIT_*` stays forbidden in a *declared* environment ([ADR-0084](0084-consent-before-a-local-mcp-spawn.md) §4); the profile is host-internal, selected by a closed enumeration on the spawn options (the field's name is fixed by the unit's design review), and neither the model nor an author can name another value, which is a deterministic refusal. This stops the operator's global configuration (aliases, drivers, `core.fsmonitor`, a credential helper, a pager) from applying to a tool that needs no card.

**The read floor applies to what a patch would print.** `status` prints names, `diff` and `show` print contents. For each:

1. A path the *model passes* (`paths`) is checked with `isSensitiveReadPath` and the protected-path check before anything is spawned; a sensitive path is refused with one fixed text that is the same for every state of the target ([ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md)).
2. For a *range* the model did not narrow, the host first lists the changed paths with the same hardened flags (`--name-only -z --no-renames`), drops every path the read floor refuses, and runs the patch command with the **remaining paths as an explicit, literal list** (not as exclude magic: `--literal-pathspecs` disables it). At most 200 files are patched; the rest are counted. `status` entries whose path the read floor refuses are dropped from its output and counted the same way.
3. The result ends with `[omitted: N paths the file tools cannot read or over the 200-file cap]` whenever `N > 0`. The count reveals that *some* sensitive path changed, never which one; that is a recorded, accepted disclosure.
4. A merge commit's `show` is the names and `--stat` only, and says so, because a combined diff cannot be filtered per path.
5. `<rev>:<path>` is closed three ways: the revision grammar excludes `:`; `show` takes `paths` through the read floor and after `--`; and the tool has no operation that prints a blob at a revision. Showing a file as it was at an old revision is **not** offered in MVP-5.

**Output bounds.** The process capability's 1 MiB per-stream cap and a 30 s default timeout apply to each of the at most three git processes (the merge check of `show`, the name list and the patch); the sum is capped at the capability's maximum. The text is untrusted tool output like any other, and commit messages are repository-origin text.

**`git_status`, hardened in place.** It keeps its schema (`command` in `status`, `log`, `diff`, config-only `args`), gains the same global flags, `-c` overrides, `--no-ext-diff --no-textconv` and the same environment profile, and leaves `DEFAULT_CHAT_TOOLS`. It keeps its other surface: its `diff` can still print a tracked sensitive file's diff, which is why it is no longer in the default grant. Whether it also gets §2's omission is open (OD-U2-2). A session resumed from before this ADR keeps `git_status` in its frozen snapshot and so gets the hardened one.

**Why not a model-supplied argv.** A raw `git` argv cannot carry the hardening, because the card must show the exact argv and a host that prepends flags would run something other than what was approved. And a model-supplied argv reopens options that are *writes or reads in disguise*: `--output=<file>` (a write through a read-only tool), `-O<file>` (reads a file as an order file), `-c` and `--config-env` (set the keys the hardening exists to pin), `--ext-diff`, `--no-index` against any path, `--exec-path`, `--upload-pack`. The comment on `git_status` in `packages/core/src/tools/builtins.ts` already records the lesson for its `args`. Raw `git` stays available as `run_command`, where it is C2 and asks.

### 3. A session grant for a kind: the verify kind

**On a C1 card, `Ctrl+G` (then Enter, behind the same dwell, quiet gap, typeahead window and lockout as today) allows the verify *kind* for this session, with its scope shown before it is saved.** On every other command card `Ctrl+G` keeps its meaning (the exact argv, [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2); on a non-command card it keeps the tool-level meaning. No chord is added.

- **Where it lives.** `ApprovalCache` gains a kind set (`#kinds`) and a monotonic **write epoch**. The existing boolean `#wrote` stays (remembered commands still read it), and `noteWrite()` also advances the epoch. A kind entry stores the epoch at which it was granted and is **live** iff that epoch equals the current one. The only family is `verify`; a new one needs an amendment.
- **Which modes honour it.** `ask`, `accept-edits` and `auto`. It is a Session answer, so like an exact-argv Session answer ([ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1) it removes the card in `ask` and `accept-edits` as well; `plan` refuses commands whatever is granted.
- **What it covers.** Every argv `classifyCommand` returns as C1 for this session, for the whole kind and not for the argv on the card, **never** a command with `protectedPath` and never C3. The card therefore shows the scope *before* the chord: a `Kind:` row (`verify · tests, lint, type checks, builds · runs project code`), the `Ctrl+G` label `Allow this kind` (the long form with its chord row is 87 columns and does not fit 80; the confirmation below says `for this session`), and a confirmation that names the kind, the session and the pause rule again (frame B).
- **What suspends it.** Any `fs_write` the hook approves, by a card or by a mode's rule, in any mode: a `write_file` or `edit_file`, the three structural tools [ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md) adds (cardless or not), and a `/undo` revert, which is a write too (a changed file can change what an approved command does, and a revert reverses content, not the command that ran in between). The next C1 asks again, the card's why row says so, and answering `Ctrl+G` again re-grants at the current epoch. This is [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)'s rule applied to a kind; the same blind spots stand (a write made by a command, an editor or an MCP tool is not seen, and a command approved on a card is not a write).
- **What ends it.** `/clear`, a model reseat, a resume and a new process: the cache is instance-scoped. The confirmation names this, `/permissions` states it, and the popup's kind row says `paused by an edit 14:02` when it is paused. A kind is **never persisted** and there is no "remember the kind": a standing consent to run repository code would be the clone-inherits-trust problem [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) rejected for allowlists.
- **Offered only when** the whole command is on the page (the rule for Session and Remember), the host offers session answers (`commandSessionGrants`), and the preview is not blank or a saved result.
- **What is deliberately not suspended.** An exact-argv *Session* answer and a *Remember* made in this chat are the person's word for a command the card showed in full, and [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md)/[ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) already leave them standing after a write (Decision 6 there). On a C1 card the exact-argv Session answer is replaced by the kind; `Ctrl+O` (Remember, exact argv, this project) is still offered. A person who wants a verify command that a write never pauses can therefore have it by answering Remember for that exact command. This is a **recorded property**, not a defect to hide: the kind is strictly narrower than that answer in what it survives and broader in what it covers.

**Honest effect, off confinement (OD-A).** An edit-then-verify loop asks once per cycle: the first `pnpm test` asks, the person allows the kind, the model edits a file (silent in `auto`), and the next verify asks again. What the kind removes is the *repeat* inside a cycle (test, then lint, then type check, then build, with no write between) and the asking per distinct argv. If measurement (§10) shows the suspension makes the kind ineffective in real use without confinement, a setting that lets writes to files that cannot define a script (not `package.json`, a Makefile, a lockfile, a tool configuration or a CI file) leave the kind live needs the maintainer's ruling; it is **not** decided here.

### 4. The matrix after this ADR

`runs` = no card, the command or action runs **as approved** (a command the person approved is not confined, §5), `runs, confined` = no card and inside OS confinement because nothing approved it, `card` = the card every time (it offers what the class allows), `refuse` = a fixed mode refusal that returns to the model, `floor` = refused by the fs layer while the write is prepared, before any card, with a fixed text that returns to the model ([ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md)). "`auto` + confinement" is §5.

| Action | `plan` | `ask` | `accept-edits` | `auto` | `auto` + confinement |
|---|---|---|---|---|---|
| Read tools; `git_inspect`, `git_status` (C0) | runs | runs | runs | runs | runs |
| C1, first time (no kind, no exact answer, no grant) | refuse | card, offers the kind | card, offers the kind | card, offers the kind | runs, confined |
| C1, kind allowed, no approved write since | refuse | runs | runs | runs | runs as approved |
| C1, kind allowed, an approved write since | refuse | card (`paused`) | card (`paused`) | card (`paused`) | runs, confined |
| C1 or C2 with an exact-argv Session answer or a Remember made in this chat | refuse | runs | runs | runs | runs as approved |
| C1 or C2 remembered earlier (fresh / stale) | refuse | card | card | runs / card | runs as approved / runs, confined |
| C2, no grant | refuse | card | card | card | runs, confined |
| C2, no grant, reviewer `on` (ADR-0158; the reviewer is `off` by default) | refuse | card | card | runs (reviewer approved, as `auto` runs a command today); the reviewer abstains or fails: card (`reviewer_abstained`) | runs, confined (nothing is asked, so the reviewer is idle; `shadow` still records) |
| Stale remembered C2, reviewer `on` (a stale grant counts as nothing approved, so this is the same question as the row above) | refuse | card | card | runs (reviewer approved, as `auto` runs a command today); the reviewer abstains or fails: card (`reviewer_abstained`) | runs, confined (nothing is asked, so the reviewer is idle; `shadow` still records) |
| C3 `network`, `install`, `privilege` | refuse | card, Once only | card, Once only | card, Once only | escalation card, Once only |
| C3 `carrier`, `destructive` | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| F | refuse | card | card | card | card |
| `write_file`, `edit_file` in scope, not protected | refuse | card | runs (row keeps target and stats) | runs (same) | runs |
| `make_directory`, `move_file`, `delete_file` in scope, not protected, **covered by undo** | refuse | card | runs | runs | runs |
| the same three, **not covered** by undo (file over 8 MiB, store full, undo off) | refuse | card (`mode_ask`) | card (`undo_uncovered`) | card (`undo_uncovered`) | card (`undo_uncovered`) |
| `fs_write` outside every authorised root | floor | floor | floor | floor | floor |
| `fs_write` to a protected path (a file tool) | floor | floor | floor | floor | floor |
| A write to an instruction path (a file tool) | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| A command naming a protected path (any class) | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| A delivered saved-result `fs_write` | refuse | card | card | **card (changed)** | card |
| Egress: `http_request`, `web_search`, `mcp_call` | refuse | card | card | runs (D90) | runs (D90) |
| OS: `read_clipboard`, `notify` | refuse | card | card | runs (D90) | runs (D90) |
| A discovered MCP tool (egress class) | refuse | card | card | runs (D90) | runs (D90) |

Notes. (1) A surface with no one to answer (plain, `--json`, one-shot) behaves as `ask` with every governed tool hidden and the fixed *unavailable* text for a stray call ([ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) §4), unchanged. (2) A grant made in one mode applies in another (the cache is shared across modes, ADR-0130 note 5). (3) Workflows and `invoke_agent` children are unchanged: the allowlist is a workflow's only authority and a child inherits nothing. (4) The model is told its mode by the tail observation of ADR-0149 (the labelled context region); it is told nothing about classes (S9). (5) **F asks in every mode and under confinement**; the three structural tools are cardless in `accept-edits` and `auto` **only while undo covers the call** (D99: a typed, host-set `coverage` fact the model cannot influence), and are refused in `plan`. (6) The instruction-path write floor is ADR-0151's and runs before every grant and mode rule; its card carries the code `instruction_file`. (7) A reviewer approval (the `reviewer` rows) is one call: it creates no grant of any kind, applies only to a C2 command in `auto`, and is never consulted for C3, F, a protected path, an instruction path, egress, OS or MCP (§9). The reviewer's domain is exactly **the question that would otherwise be shown**: a C2 command in `auto` that nothing approved and for which OS confinement does not replace the question (unavailable, off, or a workspace too broad to confine). Where confinement is active that question does not exist (D100), so the reviewer is idle there (in `shadow` it is still consulted and its verdict recorded); it never approves an escalation.

### 5. `auto`: what stays silent, and confinement

**Egress, OS and MCP stay silent in `auto` (D90).** The maintainer ruled on 2026-11-29 that `auto` keeps approving network, ambient OS and discovered-MCP actions without a card. The exposure, stated plainly:

- In `auto`, a prompt-injected model that holds any such tool can send data out, or change something outside the machine, with no card. Today that means (a) every tool of an MCP server whose spawn the person consented to ([ADR-0084](0084-consent-before-a-local-mcp-spawn.md)), because `withMcpGrant` grants them to the built-in agent, and (b) any network or clipboard tool an authored agent grants. The built-in default grant holds neither a network nor an OS tool, so a person who has registered no MCP server and uses the built-in agent is not exposed.
- `auto` applies **no** per-host or per-server memory and no preview of an MCP tool's arguments (`mcp_call`'s server and tool exist only in its arguments, so a useful preview is a contract change to the strict preview schema and event). That is why asking once per host was not done now.
- **Revisit trigger.** This decision is re-opened **before** `web_search` ships in MVP-7, **or** before any network MCP server (the `http`/`sse`/`websocket` transports, MVP-9) is granted to the built-in chat agent, whichever comes first. The security standard carries the same sentence as a row ([security-review.md](../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs)). Until then the mode's own copy says it (§6).

**The saved-result fix.** In `auto`, a delivered saved-result `fs_write` asks as it does in `accept-edits` (`askPerson`, not cacheable, never a grant). It is a rare path (replay with retained evidence, [ADR-0124](0124-inspect-retained-run-effects-before-file-preparation.md)); the point is that two modes must not disagree about a rule the person was told.

**Confinement in `auto` (D91, D100).** **Confinement only replaces a question; an answered question keeps its meaning.** Where OS confinement is active ([ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), whose unit-8 plan §3.8 is the canonical statement), `auto` runs a **C1 or C2** command that `auto` would have asked about and that **nothing approved** without a card, *inside* the confinement: no network, writes only in the workspace and the temporary directory. A command the **person approved** (a fresh card answer, a session answer, a remembered grant or the kind) runs **exactly as it runs today**, unconfined, as approved; a stale remembered grant counts as nothing approved. A command that needs more than the confinement allows is never run quietly: C3 `network`, `install` and `privilege` get an **escalation card** (Once only, never remembered, `Ctrl+Y` or a refusal; its why row is the command's own `c3_*` code and a warning row names the limit it leaves, while the `escalation` code is the reactive offer's), and a confined run that fails with a closed denial signature (the network, a write outside the workspace, a write to `.git`) may offer once, through the same card, to run again unconfined (unit 8 owns both). F and a command that names a protected path get their ordinary cards. Binding rules for the pair of ADRs:

1. **An approval granted because of confinement is valid only for a confined spawn.** The host's approval hook leaves a one-shot *require* note for that exact argv, and the process arm honours it; if the provider cannot wrap at spawn time the call fails with a fixed *unavailable* refusal that returns to the model and a notice, and **never** runs unconfined.
2. **The model, a repository file and a tool argument cannot select a policy** (S12). Confinement can only narrow.
3. **Unavailable means today's matrix, visibly:** the `auto` column without "+ confinement", with the indicator ADR-0156 specifies on `/permissions`, the `/mode` popup and `/doctor`.
4. **A command the person approved is not confined** (D100): its spawn is what it is today, whatever the mode, and no grant is ever the reason a command runs confined. The consequence is stated: a command the person approved keeps working as approved (a remembered command that needs the network still runs), and is as unbounded as it is today.
5. **Inside the confinement `.git`, `.relavium` and the instruction files are read-only for the command** (a `git commit` is therefore an escalation, not a quiet write), so a confined command cannot plant the files that steer the next session or rewrite history.
6. **Inside the box, writes by commands are real and not undone** ([ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md) covers the file tools only): a confined C2 command can delete workspace files. The bound is the workspace, and version control is the recovery.

### 6. Transparency: the mode label, the reason, and `/permissions`

**The rule carries the mode.** The approval sheet's rule reads `Approval needed · <mode> mode` (`ask`, `accept-edits`, `auto`; `plan` never shows a card), in the alternate screen and inline, with the heavy rule `=` without colour. At the widest label (`accept-edits`, 35 columns) it fits beside the 26-column wait clock at 80 columns. [ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) §1 fixes the frame, not the label text, which is a row of the surface-language table; the row changes and the pinned lines that say `Approval needed` (17 lines in 4 files when ADR-0147 was written; recount at landing) are updated to the new full strings, each new string pinned, not loosened.

**One closed set of "why asked" codes, and one row on every card kind** (file edit, command, network, OS, MCP, saved result, protected fallback). One row, `Asked because: <text>`, directly above the key rows, chosen by the host from facts it computed and never from model text. When several apply, the first of this order wins, and **the order is the rank**: the codes that name a specific fact come first (`protected_path` to `file_op`), then `escalation` and `reviewer_abstained`, each the most specific reason of its own card and each only when it applies, then the specific `auto_*` codes (`kind_paused_by_edit`, `auto_remembered_stale`, `auto_repo_allowlist`, `auto_first_verify`), then `auto_no_confinement`, which applies only to an **unrecognised C2 command in `auto` where OS confinement is unavailable** and replaces `auto_command_unknown` there, and `auto_command_unknown` last. `escalation` is the code of the **reactive** card only (a confined run that failed and offers to run again without confinement); the proactive card for a C3 command that needs to leave the confinement shows its own `c3_*` code, with the limit in a warning row. Codes that start `auto_` apply in `auto` only: `ask` and `accept-edits` already ask about everything, so a card there says `mode_ask` or `mode_accept_edits` unless a code above them applies (`undo_uncovered` applies only in `accept-edits` and `auto`: in `ask` the card says `mode_ask`). A call that was **not made** (the reviewer's call cap, its breaker or a per-turn pause, a gate that said no, the reviewer off or unavailable) is a skip, not a consultation: the card shows its usual code.

**This ADR owns the names, the rank and the rationale; [command-permissions.md](../reference/cli/command-permissions.md) owns the texts and the conditions** (its table is the one home, and every other document links to it). Codes owned by later units are in the set from unit 2 and have their own producer test there (`instruction_file`: unit 3, `undo_uncovered`: unit 6, `escalation` and `auto_no_confinement`: unit 8, `reviewer_abstained`: unit 9).

| Rank | Code | The fact it names |
|---|---|---|
| 1 | `protected_path` | the command or write names a protected path |
| 2 | `instruction_file` | a write to an instruction path (ADR-0151's floor), any mode |
| 3 to 7 | `c3_privilege`, `c3_network`, `c3_destructive`, `c3_install`, `c3_carrier` | the C3 reason, in the display precedence of §1.2 |
| 8 | `saved_result` | a saved-result preview |
| 9 | `undo_uncovered` | a structural file tool the undo store does not cover (`accept-edits` and `auto` only) |
| 10 | `file_op` | F, a file operation by command |
| 11 | `escalation` | the reactive card of unit 8 only |
| 12 | `reviewer_abstained` | the reviewer was consulted and did not approve |
| 13 | `kind_paused_by_edit` | a C1 command whose kind grant an approved write paused |
| 14 | `auto_remembered_stale` | a remembered grant outdated by a write, in `auto` |
| 15 | `auto_repo_allowlist` | the repository's allowlist admits it, no grant |
| 16 | `auto_first_verify` | C1, the kind never granted, in `auto` |
| 17 | `auto_no_confinement` | an unrecognised C2 command in `auto` where confinement is unavailable |
| 18 | `auto_command_unknown` | C2 in `auto`, last |
| 19, 20 | `mode_accept_edits`, `mode_ask` | the mode's own reason |

The set is closed: a new code needs a row in both lists, a test and a documentation row, not an ADR. It sits in the card's own row budget (the sheet is at most 12 rows at 80×24 and the command card's argument rows give way first); with the `Kind:` row a C1 card is ten rows for a three-element command. Frame A is right on a platform with no confinement too: `auto_no_confinement` is only for an unrecognised C2 command, so a C1 card there still says `auto_first_verify`.

```text
━━ Approval needed · auto mode ━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:12 ━━━
Run pnpm test src/cart.test.ts
  pnpm
  test
  src/cart.test.ts
Standing: not pre-approved · Runs in: ~/acme-shop
Kind: verify · tests, lint, type checks, builds · runs project code
Asked because: first verify command this session
[Ctrl+Y] Allow once · [Ctrl+G] Allow this kind · [Ctrl+O] Allow + remember
[Ctrl+N] Deny · [Ctrl+R] Deny + reason · [v] full view · Esc stops the turn
```

*Frame A: a C1 card in `auto`, first time (drawing, not a screenshot; the keys follow the legend grammar of the surface language). `[v]` appears when something is cut.*

```text
━━ Approval needed · auto mode ━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:19 ━━━
Run pnpm test src/cart.test.ts
  pnpm
  test
  src/cart.test.ts
Standing: not pre-approved · Runs in: ~/acme-shop
Kind: verify · tests, lint, type checks, builds · runs project code
Press Enter to allow this kind for this session: verify commands. A file
edit pauses it until you allow it again; /clear, a model change or a
resume ends it.
Enter confirm · any other key cancels, allowing nothing · Esc stops the turn
```

*Frame B: the second step of `Ctrl+G` on the same card (drawing, not a screenshot).*

**`/permissions` shows what is standing and what was decided.** The popup ([ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3 and §10, built from [ADR-0137](0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2's rows) keeps *This project · remembered* and the exact-argv session rows, and gains three sections, in a chat only: **kinds allowed this session** (live or `paused by an edit HH:MM`, withdrawable with the same two-step guarded `[d]` then Enter), **tools allowed this session** (the tool-level `Ctrl+G` answers that were invisible, one row per tool id, labelled with the card's friendly phrase or `<tool> calls`, withdrawable by tool id), and **Recent decisions** (read-only, newest first, the last 20 rows of §7, never a command or path; a reviewer outcome reads as a word, for example `reviewer` for a `reviewer_pass`; [command-permissions.md](../reference/cli/command-permissions.md) owns the words). The popup still adds nothing: a grant is created on a card. **The note line keeps its mode sentence**, and for `auto` with OS confinement active ADR-0156 **replaces** that sentence with `Auto runs commands confined, or as you approved them.`; the honest sentence `Session approvals end on /clear, a model change or resume.` is **its own dim row** under the note line, never a part of it, so the two compose and neither hides the other. The popup also gains one line `Reviewer: off | shadow | on · <model>` (ADR-0158).

```text
─ /permissions ───────────────────────────────────────────── from chat ─
 auto mode · Auto runs approved commands; remembered ones ask again
 after a file write.
 Session approvals end on /clear, a model change or resume.

 This project · remembered (1)
   npm, 1 argument                                  2026-11-19 12:00Z
 This session · commands approved (1)
   git status --short                               (also remembered)
 This session · kinds allowed (1)
 › verify · tests, lint, type checks, builds     paused by an edit 14:02
 This session · tools allowed (1)
   write_file · every file edit asked about
 Recent decisions · 20 of 143 · newest first · no command text kept
   14:07  auto  C1 process     approved · kind
   14:05  auto  write_file     approved · mode rule
   14:02  auto  C2 process     approved · once · 6 s
 ▼ 17 more
 Press [d] to withdraw it: the next verify command asks again.
 ↑/↓ select · [d] / Del withdraw (then Enter) · Esc close
─────────────────────────────────────────────────────────────────────────
```

*Frame C: the popup in a chat (drawing, not a screenshot; widths are the popup frame's; the note line is today's `auto` sentence, wrapped, and the third line is the dim Session row). Colour-off and inline forms carry the same text.*

**The mode copy.** `MODE_EFFECT.auto.full` changes from "File edits, network calls and other granted actions run unasked; a command asks unless you approved it in this chat or remembered it since the last file write; protected paths stay refused." to the proposed *"File edits, network calls and MCP tools run unasked; a verify command asks once per kind until a file edit pauses it; other commands ask; protected paths stay refused."* (the string is pinned by the unit). **This is the one base `auto` sentence**, and the other `/mode` texts derive from it: when OS confinement is active ADR-0156 **replaces** its command clauses with the confined-command clause (the clause about file edits, network calls and MCP tools running unasked, and the protected-path clause, are kept); when confinement is unavailable ADR-0156 **appends** a clause to it; and the reviewer (ADR-0158) appends one more clause, and adds one risk line to the full view, **only while it is `on` and able to act** (never while idle, never in `shadow`, because they would then be false; ADR-0158 §16 owns the words). No wording older than this sentence survives in any `/mode` text. `short` is unchanged. The default agent's prompt sentences about commands and its tool list change with it (`git_inspect`, the kind), which needs ADR-0149's built-in-prompt recognition list so older sessions still read as built-in.

### 7. The decision record

**We will write one content-free row to a new table `approval_decisions` for every governed decision, from inside `confirmFor`, and read it only in `/permissions` (the last 20 rows of the session) and by a contributor measuring on their own machine.** The canonical home of the columns, constraints and retention is [database-schema.md](../reference/shared-core/database-schema.md#proposed-approval-decision-and-active-context-tables--mvp-5); the table below is the decision. A new table, not a widened `session_records` `kind` (that column is a closed CHECK, and migration 0023 already avoided a rebuild), and not a run event.

| Column | Type | Closed vocabulary and notes |
|---|---|---|
| `id` | integer, primary key | monotonic; the retention key |
| `session_id` | text, FK to the session | `ON DELETE CASCADE`, like the neighbouring session tables |
| `turn_index` | integer | the session's completed-turn count at the decision (`!` commands included) |
| `created_at` | integer, ms | |
| `action_class` | text | `fs_write`, `process`, `egress`, `os` |
| `tool_label` | text | a member of `BUILTIN_TOOL_IDS`, else `other_tool` (an MCP tool name is repository- or operator-authored text and is never stored); no `CHECK`, the store validates the label |
| `mode` | text | the mode in force after the no-approver degrade: `ask`, `plan`, `accept-edits`, `auto` |
| `command_class` | text, null | `C0`, `C1`, `F`, `C2`, `C3`; null for a non-command |
| `scope` | text | the basis: `once`, `session`, `kind` (a kind grant), `remember`, `tool_always`, `auto_pass` (a rule of the mode or of confinement), and `reviewer_pass` (the reviewer approved a C2 command, no card; written only by unit 9, in the `scope` check from unit 2's table creation). A rejection is `once` (it grants nothing) |
| `answer` | text | `approve`, `reject` |
| `denial_class` | text, null | `user`, `mode`, `unavailable`; null when approved |
| `latency_ms` | integer, null | card shown to answer; **null when no card was shown**, which is what makes a *card* countable |
| `reviewer` | text, null | **present from unit 2's table creation, written only by unit 9**: null unless the reviewer was consulted, then one of `approve`, `abstain`, `timeout`, `error`, `shadow_approve`, `shadow_abstain` (closed; no prompt, reasoning or command text is ever stored, I-5) |

There is **no `why` column** (the row's why code is not stored; OD-U2-4). Unit 2 creates the table with the `reviewer` column and with `reviewer_pass` already in the `scope` check (the drafting pass's resolution of 2026-11-29, which closes OD-D6 of database-schema.md; proposed, and listed for the maintainer in mvp-5.md's *Awaiting the maintainer* table): nothing writes either until unit 9, and unit 9 therefore needs no `ADD COLUMN` and no rebuild of this table.

**Written from inside `confirmFor`**, the one choke point every governed dispatch passes (after `decide` returns, before the decision goes back to the registry), by a required decision-log port on `TurnPolicyDeps` (the name is fixed by the unit's design review; a required key whose absence is `undefined`, as `commandPaths` is: a field lost between the call site and the consumer twice before, so every host sets it and a surface-level test per host proves it is reached). The decision hook returns, beside the engine's unchanged `ToolApprovalDecision`, a small internal trace (basis, command class, whether a card was shown, the clock reads). Rules: the write is **best effort and never changes the outcome**; a failure is counted and told once per session in `/permissions`; a call cancelled before an answer is not recorded; an `Esc` at the card is recorded as a user rejection ([ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md)); a refusal that repeats an identical call within a turn is not a new decision *(proposed — OD-D2 of database-schema.md)*; reads that never reach the hook (C0) are not rows, which makes the denominator "governed decisions". The execution boundary records when an egress, OS or MCP dispatch begins, and ADR-0153 consumes that fact. U9 also consumes content-free decision state where specified by ADR-0158.

**Retention.** At most 5,000 rows per database, oldest first: pruned at session start and every 100th insert (so the table can reach 5,100). **No content, ever** ([ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md)): no argv, path, host, reason text, MCP name or file content, and it is not read by any model-facing path and not carried in the session export. An approval-time insert is one synchronous local write off the render path (target: under 1 ms at p95).

**Why not a run event.** (1) The event schemas are a public contract shared with surfaces that do not exist yet; a decision event added for measurement would be frozen before the measurement says what it needs. (2) Events fan out to listeners and, later, to sinks that are not this machine; a table stays where `history.db` is. (3) `agent:approval_requested` is already a *request* event that the persister drops, so a decision event needs a persistence rule, a migration and an SSE row of its own anyway. (4) A row inserted at the choke point is ordered with the decision; an event is delivered best-effort after it. **It is not an audit log**: a process running as the same operating-system user can edit it ([ADR-0050](0050-cli-history-db-at-rest-posture.md)), and the 5,000-row cap forgets. It is a measurement aid.

### 8. The attention bell

**After a docked approval sheet has waited about 30 seconds, the chat writes one BEL (`U+0007`) to the terminal, once per sheet.** Default **on**; the operator preference is `[preferences].attention_bell` (global config only, as every operator preference). It is emitted only by the full-screen renderer, **never** in plain, `--json`, one-shot or the inline renderer (the accessible mode), and never while a person is mid-answer on a two-step chord. It is **one one-shot, `unref`'d timeout started by the sheet host** when an approval sheet's identity appears and cleared when it closes, **not** a tick of the sheet's one-second wait clock ([ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) §2: that timer skips a tick whose text did not change, and a second repeating timer would be a new wake-up). It is display-side state in no snapshot and **no guard reads it**, so the acknowledged-frame proof and every dwell are untouched. It writes through the existing control-write path and never feeds a key (focus reporting would, so it is not used; OSC desktop notifications are terminal-specific and add a sink for text, so they are not used).

**What is not claimed.** What a BEL does is a terminal setting: a tab marker, a sound, a taskbar flash, or nothing. Before any documentation says it works in a terminal, the unit records an experiment in tmux, the VS Code terminal, iTerm2 and Windows Terminal (one row each in the Windows runbook for the last). The bell is advisory and a missing one changes no decision. Extending it to the agent's question and the continue checkpoint is open (OD-U2-6).

### 9. The reviewer is built in MVP-5 (unit 9, ADR-0158); the five principles below bind it

**The maintainer ruled on 2026-11-29 (D96) that an optional second model, the *reviewer*, is built in MVP-5 as unit 9, opt-in and off by default, with the design in [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md); on 2026-11-30 (D101) the maintainer ruled that its domain is not narrowed and that the work goes into making it more accurate, faster and safer and into telling the person about the risk.** The drafting pass recommended measuring it in a recording-only (`shadow`) mode first; the maintainer chose to build it fully, and ADR-0158 records which of its parts (the `shadow` value, the call cap, the write-epoch rule, the per-turn pauses and the failure breaker, the closed facts and the evaluation rule) the drafting pass added and the maintainer has not yet ruled on. This ADR does not design the reviewer; it **fixes what may never be relaxed** and what the rest of the policy does for it:

- **What it may touch.** In `auto`, a command that is **C2** and that nothing approved, for which OS confinement does **not** replace the question (confinement unavailable, off or `workspace-too-broad`): exactly the card that would otherwise be shown. Never C3, F, a protected path or an instruction path, never an escalation (including the reactive offer), never an egress, OS, MCP or `fs_write` action. Where confinement is active those commands already run confined without a card (D100), so the reviewer is idle (in `shadow` it is still consulted and recorded). A reviewer-approved command runs as an unconfined `auto` command runs today (confinement is unavailable by construction), is not remembered, creates no grant and writes no write mark beyond what the ordinary approval would (S16). For nothing else is it consulted. **The domain includes C2 commands that run project code** (`git commit`, `git add`, `make`, package scripts, interpreter scripts); it is not narrowed to exclude them (D101).
- **What the policy gives it.** The class and the four closed C2 facts of §1.6 as input (no reason codes: the why code is for the person); the matrix row of §4 (a reviewer approval of a C2 command runs it as `auto` runs a command today; with confinement active it is idle); the code `reviewer_abstained` of §6 for the card that appears when it was consulted and did not approve (an abstention or any failure of the call); the nullable `reviewer` column and the `reviewer_pass` scope of §7; and the `Reviewer: off | shadow | on · <model>` line of `/permissions` (§6).
- **What is stated plainly.** The published evidence cited in the Context (arXiv 2604.04978 and 2609.19587: published, not reproduced by Relavium; read from the abstract and figure captions) says model-based approvers miss a large share of ambiguous or adversarial cases, and a reviewer also sends the proposed action to a provider (an egress decision for a local-first product) and correlates its failures with the agent it reviews. Relavium has not measured any of this on its own corpus (the contributor harness and local corpus named in ADR-0158 are how it will), and the reviewer is **not a security boundary**. Where confinement is unavailable (Windows today, Linux without a working bubblewrap, an operator `off`) a reviewer approval is **the only layer between an unfamiliar command and its execution**. The class gate (C2 only), the floors, undo (which covers the file tools only) and the decision record limit **which commands a mistaken approval can concern** and leave a trace; they **do not limit what an approved command does**. In particular, a reviewer approval of a C2 command that runs project code (git hooks and clean filters through `git commit` or `git add`, `Makefile` recipes, package scripts, interpreter scripts) runs that code unconfined and unseen by the reviewer: an **accepted, disclosed risk (D101)**, not a boundary. The maintainer opted in knowingly; the person is told in the product ([ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) §16) and in [command-permissions.md](../reference/cli/command-permissions.md) (*What `auto` can still get wrong*).

These five principles are **binding on ADR-0158 and on every later change to the reviewer**, and no design may relax them:

- **I-1 Approve or abstain, only.** Its output space has no deny: abstaining means *ask the person*. It can only remove a card the person would otherwise have seen.
- **I-2 It cannot override a floor or create a grant.** Every floor (the read and write floors, scope, protected paths, C3's once-only rule, the instruction-path write floor, the saved-result rule, confinement) is evaluated without it, before and after; its approval is one call, never a session, kind or remembered grant, never persisted, and never changes a class.
- **I-3 Its input is blind to tool results and to repository text.** It sees the action as the card shows it, the mode and the person's own typed messages of this session (not a pasted block or an `@` file frame), and **nothing** that a tool returned or a repository, note, skill or MCP server wrote: those are the channels an injection arrives by.
- **I-4 Fail to the person, never open.** A timeout, an error, a malformed answer, an unavailable provider, an exhausted budget and a policy it cannot parse all mean *ask*.
- **I-5 Content-free log.** Its use is recorded in the same table by a closed field (`reviewer`, with the scope `reviewer_pass` for a pass), with no prompt, no reasoning text and no action text.

### 10. Measure before anything is widened

**No class, grammar entry or rule in this ADR is widened except by an amendment that cites counts from §7.** The table is read by a contributor, on their own machine, with the local database and plain queries, in the unit's plan; there is **no shipped command, no export and no telemetry** (S15), and published numbers are never substituted for Relavium's own.

```sql
-- ask rate by mode and class: a card is a row with a latency
SELECT mode, command_class, COUNT(*) AS decisions, SUM(latency_ms IS NOT NULL) AS cards
FROM approval_decisions WHERE action_class = 'process' GROUP BY mode, command_class;
-- how often a card is approved, and how long it waits
SELECT command_class, AVG(answer = 'approve') AS approved, AVG(latency_ms) AS mean_ms
FROM approval_decisions WHERE latency_ms IS NOT NULL GROUP BY command_class;
```

The suspension cost (OD-A) is derivable without a new column: a C1 card row that follows a `kind` row (a kind grant) in the same session with an `fs_write` row between them. A class is a *candidate to widen* only when a contributor's own data show a high approval rate with no reasoned rejection over a meaningful sample; the thresholds are the maintainer's to set (OD-U2-5, proposed: at least 200 card decisions in at least 20 sessions, an approval rate of 98 % or more). A candidate becomes a change only through an ADR amendment. How often the reviewer approves, abstains, times out or errs is countable from the `reviewer` column with plain queries; **how often it is wrong** is not in this table and is measured only on the local labelled corpus of ADR-0158, whose results are stated as "measured on this corpus only".

### 11. The security floor as it applies here

- **S8** Authority never widens by file content: `verify_scripts` is operator-only, the classifier reads argv and never `package.json`, a Makefile or an instruction file, and a repository's `[chat]` allowlist creates no C1 membership and no grant.
- **S9** The model supplies no risk label: no field of `run_command`, `git_inspect` or any tool is read as a decision input, and the model is shown no class.
- **S10** The classifier is allowlist-shaped and defaults to C2; carriers, network, privilege, destructive and install commands are C3 and once-only (§1).
- **S11** A kind grant is session-scoped and suspended by any approved write (§3).
- **S16** The reviewer (built in unit 9, ADR-0158) can only reduce a question, and only for a C2 command in `auto` where nothing approved it and confinement does not replace the question; its input excludes everything untrusted by construction (tool results, assistant prose, repository text, notes, skills, file contents); its output is a closed enum; any failure means the person is asked (§9).

### What we are not doing

- No persisted kind or project-level kind; no `verify_scripts` in a repository file; no new answer chord; no change to any guard, lock, dwell or the wording of the locked-answer sentences.
- No deny-list widening as a pass mechanism, no regex over shell strings (there is no shell), no model-labelled "safe".
- No model in the default path: the reviewer (§9, ADR-0158) is opt-in, off by default, approve-or-abstain only, and never consulted outside §9's class gate; no per-host or per-server memory for egress or MCP in `auto` (D90); no narrowing of `auto` for egress, OS or MCP in this ADR.
- No file contents at a revision, no `blame`, `grep`, `branch` or `tag` listing in `git_inspect`; no `git_inspect` write operation of any kind.
- No silent F, no undo here ([ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md) owns it), no OS confinement here (ADR-0156 owns it).
- No decision event, no export of the table, no dashboard, no telemetry, no automatic widening from the counts.
- No change to workflows, `invoke_agent`, the allowlist grammar of [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3, or headless behaviour.

### Alternatives considered

- **Keep the deny-list and add names.** Rejected: §1.3.
- **Make C1 free (never a card).** Rejected: C1 runs repository code; the first card names the kind and the person decides once.
- **Persist the kind per project, as a remembered grant.** Rejected: a standing consent to run what the files say, outlasting every edit, is the clone-inherits-trust problem; the exact-argv *Remember* stays the one persistent grant.
- **Do not suspend the kind on a write.** Rejected by the maintainer (R6); the cost is named in §3 and OD-A.
- **Ask once per host or per MCP server in `auto`.** The earlier recommendation; ruled out by D90 for now. It needs a preview contract change for `mcp_call` and an event-schema change, and is the first thing the revisit trigger re-opens.
- **A model-supplied git argv with a flag allowlist.** Rejected: §2, the card would not show what runs.
- **The decision record as a run event or a log file.** Rejected: §7; a file adds an append protocol, a format and unbounded growth where the database already has retention and a migration flow.
- **A model judge as the default, as a boundary, or able to refuse or grant.** Rejected: §9. An opt-in reviewer that can only approve or abstain is built (D96, ADR-0158).
- **A desktop notification or focus reporting for the wait.** Rejected: §8.

## Consequences

### Positive

- `auto` asks less for the work people do most (a verify command asks once per kind, and not at all inside confinement), and every remaining card says its mode and the one rule behind it.
- The read-only git tool needs no card in any mode, including `plan`, and no longer inherits the operator's git configuration; the typed form closes the `show <rev>:<path>` read-floor bypass.
- The product can finally say how often it asks, per class and mode, from local counts, so the next widening is an argument and not a feeling.
- `/permissions` shows every standing grant, including the tool-level ones that were invisible, and can withdraw them.
- The exposure `auto` keeps (egress, OS, MCP) is written down with the condition that re-opens it.

### Negative, and the exposures this ADR accepts

- **Off confinement, an edit-then-verify loop still asks once per cycle** (§3). The relief is real for sequences of checks and small for a tight edit loop; the real answer to the loop is confinement, which is unavailable on Windows and where the operating system does not allow it (OD-A, OD-F).
- **C1 runs repository code.** A hostile clone's `package.json` can define `test` as anything. The first card shows the argv, not the script, and the person who runs the tests runs it; confinement bounds it where present.
- **The kind is broader than the answer to a card.** The person allows `pnpm test` and the kind also covers `eslint` and `cargo build`; the card says so before the chord, and the pause after a write is the mitigation.
- **Exact-argv answers outlive the pause** (§3), so a person can choose a verify command that a write never pauses, by answering Remember for it. That is the person's own word on a command shown in full, and is unchanged.
- **C3 is stricter than today for carriers:** a code carrier could be answered *Session*; now it cannot, and an already remembered install or fetch command stops running unasked in `auto`. The product has no deployed users to migrate (maintainer, 2026-11-19).
- **The C3 table, the C1 grammar and the git configuration-key list need maintenance**; a new git release that adds an execution-capable configuration key for `status`, `log`, `diff` or `show` needs an addition to the pinned list. Git older than 2.32 ignores `GIT_CONFIG_GLOBAL` and older than 2.24 has no `--end-of-options` (the revision grammar already excludes a leading `-`); the doctor reports the version and the `-c` overrides still hold (OD-U2-1).
- **The omission count discloses that a sensitive path changed**, not which. `git_status`'s `diff` can still print a tracked sensitive file until OD-U2-2 is ruled.
- **The silent egress, OS and MCP exposure stands** until the trigger fires, and the record cannot prove after the fact what ran: it is not an audit log, and the numbers in §10 are proposals.
- **The label change touches every pinned `Approval needed` line** and the new why row costs a card row; the sheet's 12-row budget gives the command's argument rows way first.
- **A new table, a migration and a required port** touch the database, the session host and every `buildTurnPolicy` caller.
- **When the reviewer is on, a proposed command leaves the machine** to the provider the session already uses, and a prompt-injected agent can try to write a command that persuades it. The mitigations (the C2-only class gate, a closed output, fail-to-human, the floors, undo for the file tools, the decision record) narrow which commands a mistaken approval can concern and leave a trace; **they do not limit what an approved command does**, and a gap in the C3 table or a C2 command that runs project code can end in an approval by the reviewer where confinement is unavailable (D101: accepted and disclosed); ADR-0158 states the residual.

### Landing obligations and acceptance

- **Order and tier.** Unit 2 of MVP-5, independent of unit 1; rigor, one new complete cumulative round with no blocker, high or medium finding, and a separate security sitting on the classifier, the git spawn, the kind grant and the table. The unit's plan is [unit-2-auto-flow.md](../roadmap/phases/mvp-5/unit-2-auto-flow.md).
- **Pins that must exist** (each under its own mutation): the example corpus (71 rows) with an independent second-implementation oracle (any C1 result re-checked against G-1 to G-8); the C2 facts of §1.6 against every vector of command-permissions.md (unknown is `yes`; `script` absent outside its charset; the facts change no class and no reviewer domain); C3 is decided before the malformed gate and on any later element, and a `git` global option before its verb is a carrier; classification precedes every grant lookup (C3 ignores a matching grant, a remembered C3 never matches); F asks in every mode, confinement included; the kind is suspended by each approved write (`write_file`, `edit_file`, an ADR-0155 tool, an `accept-edits` pass) and by none of: a command approved on a card, a kind answer, a read; `/clear`, reseat and resume drop it; `Ctrl+G` on C2 and on a non-command card is unchanged; the saved-result card in `auto`; the mode label and one why code per card kind (every code reachable, none from model text); `git_inspect`: each enum op, a `rev` with `:`, `@`, `-`, a second `..` or `{` refused, a sensitive entry of `paths` refused with the fixed text, a range containing `.env` omits it and counts it, `show` of a merge is stat-only, the global flags and the profile reach the spawn (checked against an executable stub that dumps its argv and environment), a hostile repository configuration (`core.fsmonitor`, `core.hooksPath`, a diff driver, `core.pager`) runs nothing; the table's columns and vocabularies (the `reviewer` column and the `reviewer_pass` scope are created and pinned here, in unit 2; unit 9 pins what writes them), the 5,000-row cap, no content in any row, the write failing without changing a decision; the bell fires once at about 30 s, never in plain, `--json`, one-shot or inline, and changes no guard outcome; `/permissions` lists kinds, tools and the last 20 decisions with no command text.
- **Evidence still owed.** The terminal bell rows; a real run of the host's git across the CI matrix for the pinned flags; the measurement baseline of §10.
- **References to update** (not by this file): [command-permissions.md](../reference/cli/command-permissions.md) (the kind, the C3 answers, `/permissions`), [chat-session.md](../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057) (the mode table), [security-review.md](../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs) (the classifier, the git spawn, the table, the R5 row and its trigger), the built-in tools, config, database and surface-language references, and the glossary.

### What this amends, sentence by sentence

- **[ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1.** "**`auto` has a hard edge.** Only a pre-approved command runs there without a card" and the table's `auto` reading: a command also runs without a card when a **live kind grant** covers it (§3) and, where OS confinement is active, when it is C1 or C2 and nothing approved it, in which case it runs confined (§5); an approved command runs as approved. "A command is **pre-approved** when…" gains the kind as a fourth bullet for C1. "A code carrier is answered **Once or Session only**: **Remember is not offered**" becomes: a C3 command, carriers included, is answered **Once only**. "**Session** (`Ctrl+G`, then Enter). This exact argv…": on a C1 card the chord grants the kind. **§2.** "A session grant is an in-memory set of the exact argv" is untouched (the kind is a second set); "What a grant does not bind" gains: the suspension-by-write rule also covers the kind. **§4.** The default agent's prompt sentence about which commands need approval is rewritten with this change. **§3 is not amended**: the allowlist grammar and its tokenizer are unchanged, and the C1 grammar neither reads nor extends `[chat].allowed_commands`.
- **[ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md).** The decision table's `auto` row ("approved for granted actions; unchanged") is replaced by §4's column; §3's "a delivered **saved result** … never earns a grant" now also holds in `auto`; note 10 ("`auto` runs only a command the person remembered … or approved for the session") gains the kind, confinement for a C1 or C2 command nothing approved, and the reviewer of ADR-0158.
- **[ADR-0137](0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2.** "What it shows" (a title, *This project · remembered*, *This session · approved*) gains the sections of §6 and the note sentence; "Never edits, never adds" stands.
- **[ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1, the carrier table (2026-11-30 addition).** The sentence that `python -m pytest` is not a code carrier no longer holds: the classifier's C3 table treats any `-m` on the `python` family as a carrier (it runs a module of the project or of site-packages), so `python3 -m pytest` is a Once-only C3 card and never an unasked C1/C2 run. The dated note says so when this ADR is accepted; run the pin that `python -m pytest -rA` is not flagged by `codeCarrier` against the new table before changing the code.
- **[ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md).** Decision 1's "The in-memory flag stays: it is the same rule inside one chat and the fallback when the file cannot be written" gains a sibling, the write epoch the kind compares; Decision 6 ("What does not count") also lists a kind answer. (That the ADR-0155 structural tools and a `/undo` revert count as writes is ADR-0155 §9's own amendment of the same decision, with its own dated note; the two notes do not overlap.) The per-project marks file is unchanged: a kind never outlives its chat.

### Open decisions and gaps

OD-A: a verify-after-edit setting (§3). OD-U2-1: git below 2.32 (a doctor row, or a refusal of `git_inspect`). OD-U2-2: whether `git_status`'s `diff` gets §2's omission. OD-U2-3: settled by database-schema.md (`latency_ms` null when no card was shown; `scope` `once` for a rejection). OD-U2-4: a `why` column in the table (the row's code is not stored, and would make §10 sharper). OD-U2-5: the widening thresholds. OD-U2-6: the bell for the agent's question and the continue checkpoint. OD-U2-13: the C3 additions of 2026-11-30 (`chmod`, `chattr`, `setfacl`, `kill`, `pkill`, `killall`, `open`, `xdg-open`, `python -m`, and `uninstall`/`remove` as installs), a drafting-pass choice awaiting the maintainer. OD-U2-14: the closed tables behind the C2 facts of §1.6 (the inert list, the git rows, the `script` shapes). Nothing here was run or measured.
