# ADR-0156: Commands run confined by the operating system where it can, and the product says when it cannot

- **Status**: Accepted for implementation — 2026-12-01. The maintainer accepted the macOS and supported Linux implementation direction after the hosted preflight. Platform activation still requires the final evidence in §9. D64 tier: rigor with a separate security sitting.
- **Date**: 2026-11-29
- **Decides**: the name **OS confinement** and why not "sandbox"; the principle that confinement only ever stands in for a question (the maintainer's ruling D100); a host-side `ConfinementProvider` and an attempt-bound command disposition; two policies, `workspace-write-no-net` and `none`; the mechanisms (the system Seatbelt command on macOS, bubblewrap on Linux, nothing on Windows) and the new runtime prerequisite they bring; who can change it (only the operator's global config); what `auto` does when it is active and when it is not, including the escalation card and the one reactive offer; how the opt-in reviewer of ADR-0158 meets it; what it does not promise; where it is shown; and the evidence that must exist before this ADR is accepted.
- **Amends**: [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md) (its last paragraph under "Shared mechanism and physical containment" says filesystem grants are not an OS sandbox for `run_command` arguments; that stays true of grants, and a reader must no longer conclude the product has no OS-level containment for commands); the "Sandbox and tool policy" section of [security-review.md](../standards/security-review.md) (the same sentence, and the wording that infers no OS isolation); ADR-0154 (the policy of asking in auto), whose `auto` matrix gains the column of §6 and whose cells for a command the person approved read "runs as approved", not "runs, confined". Dated `> Amended` notes are added when this ADR is accepted; no accepted ADR is edited now.
- **Related**: [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) (the native-code limit: this ADR uses **none**), [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md), [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0061](0061-cli-input-layer-file-injection-and-shell-escape.md) (the `!` escape), [ADR-0084](0084-consent-before-a-local-mcp-spawn.md), [ADR-0037](0037-engine-tool-execution-boundary.md), [ADR-0029](0029-tool-policy-hardening.md), [ADR-0027](0027-expression-sandbox.md), [ADR-0006](0006-os-keychain-for-api-keys.md), [ADR-0145](0145-the-cli-has-one-surface-language.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md); the MVP-5 set: ADR-0151 (instruction files: the paths made read-only), ADR-0154 (the policy of asking in auto), ADR-0155 (undo), ADR-0158 (the reviewer); [mvp-5.md](../roadmap/phases/mvp-5.md) and [unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md), which is the canonical home of the exact words, argument lists, corpora and numbers this ADR points to; decisions D89, D91, D96, D100 and D101 in [current.md](../roadmap/current.md).

> **2026-12-01 implementation decision.** The maintainer approved implementation after the macOS 15 and Ubuntu 22.04 preflight passes. The Ubuntu 24.04 runners reported `userns-denied` on both architectures. Systems with that result keep the current command approval policy.

> **Amended 2026-12-01.** [ADR-0161](0161-linux-confinement-requires-a-verified-filesystem-view.md) replaces the Linux host-root mount policy. Linux qualification requires a verified filesystem view and checked workspace publication. The maintainer approved beginning with a measured prototype.

> **Amended 2026-12-02.** [ADR-0167](0167-macos-confinement-verifies-developer-tool-targets.md) specifies checked macOS developer-tool dispatch and the evidence for standard launcher compatibility. The platform gates still apply.

> **Amended 2026-12-02.** [ADR-0168](0168-mvp-5-closes-confinement-with-platforms-unavailable.md) closes the MVP-5 Unit 8 implementation with both platform families unavailable. The results and requirements in §9 govern any later production qualification and activation.

> **Partially superseded 2026-12-03.** [ADR-0176](0176-macos-confinement-requires-a-verified-workspace-view.md) supersedes §2 and §3's live-worktree read and write policy for future macOS automatic confinement. It requires a verified private filesystem view and checked publication. The existing §9 evidence, ADR-0175's exact-profile qualification and ADR-0174's command authority apply.

**Evidence boundary.** Unit 8 product behaviour remains unverified. The [implementation log](../roadmap/phases/mvp-5/implementation-log.md#u8-preliminary-confinement-evidence) records preliminary mechanism measurements and the hosted preflight. The integrated product and platform qualification are tested under §9.

## Context

**Roots are not containment.** The file tools are jailed to a scope tier and the protected and sensitive-read floors ([ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md)), but a command is "authorised, then spawned": the host resolves the program, builds a minimal environment and spawns with `shell: false` in a process group (`apps/cli/src/engine/tool-host/process.ts`). The command then runs with the **full authority of the user's account**. The security standard says so in as many words (file-tool scope "does not constrain arbitrary subprocess arguments or provide OS filesystem isolation"), and ADR-0105 forbids describing grants as an OS sandbox. Today the only things between a model-chosen command and the machine are the person reading a card, a remembered grant, and heuristics that name some programs as code carriers or protected paths.

**`auto` wants to ask less, and that needs something to rest on.** The people who use the product run `auto` and want flow. MVP-5's auto flow (ADR-0154) classifies commands (read-only, verify, file operation, other, dangerous) and would run the common verify commands (tests, lint, typecheck, build) after a once-per-session question. The classifier is an allowlist-shaped heuristic and will be wrong sometimes: a repository script, a package manager hook, a prompt-injected argument. The question this ADR answers is what **bounds the damage when the classifier is wrong**, so that the asking can be reduced for a reason other than hope.

**What containment can and cannot do** (and the decisions the maintainer ruled, R1 and R7 of the MVP-5 plan, and D100 on 2026-11-29): confinement of a command's **network** and of its **writes outside the workspace** removes the exfiltration channel and the persistence channel (shell start-up files, SSH keys, scheduled-job directories, the product's own consent ledgers). It does not protect the workspace from the command; that remains the person's version control and, for the agent's file tools only, [ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md)'s undo. **And it must not change what an answer means:** a command the person looked at and approved is the command they approved, run as they approved it; confinement exists to make a *missing* question safe, not to rewrite an answered one.

**The word.** "Sandbox" is already used in this repository for three other things, checked in the code and the documents on 2026-11-29:

| Existing meaning | Where | What it is |
|---|---|---|
| The **expression sandbox** | [ADR-0027](0027-expression-sandbox.md), `expression-sandbox-spec.md`, `packages/core/src/expression`, the `sandbox_error` code | the isolated evaluator for `condition`, `transform` and `merge_fn` expressions; no relation to processes |
| The file-tool scope tier named **`sandboxed`** | `FS_SCOPE_TIERS` in `packages/shared/src/constants.ts`, [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md), `built-in-tools.md` (filesystem permission tiers), the `fs_scope` setting | the default scope of the **file tools** (workspace only); explicitly not a process boundary |
| The **"sandbox and tool policy"** of `run_command` | the section of that name in `security-review.md`, [ADR-0029](0029-tool-policy-hardening.md), [ADR-0037](0037-engine-tool-execution-boundary.md) ("the delegated sandbox duty" of the fs jail), [ADR-0061](0061-cli-input-layer-file-injection-and-shell-escape.md) ("a second command sandbox"), the "sandbox root" in the `process.ts` working-directory jail | the allowlist, the exact-argv matching and the host's cwd jail; documented as **not** an OS sandbox |

A fourth use would make "the sandbox" ambiguous in the code, the cards and the documents, and one of the existing three says in writing that it is not what this ADR builds. The mechanism is therefore called **OS confinement** everywhere (the policies, the settings, the cards, the doctor line, the logs), and "sandbox" is not used for it in product copy or in code names; the one place the word appears in a product string is the closed reason `this process is already inside a sandbox`, where it is the operating system's own term for a limit somebody else applied.

**Platform facts** that bound the design (stated as the design's current understanding; the spike confirms them): macOS ships a system command, `sandbox-exec`, that applies a profile written in an unpublished profile language to the program it starts; its manual page marks it deprecated and Apple's supported route is the App Sandbox for signed applications, which a command-line tool does not use. Linux has no equivalent in the base system; **bubblewrap** (`bwrap`) is a small, widely packaged helper that uses unprivileged user, mount, process and network namespaces, and distributions are tightening unprivileged user namespaces (Ubuntu 24.04 restricts them through AppArmor by default, and the effect on `bwrap` depends on the profile the distribution ships). Windows has no comparable facility reachable without native code. [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) permits Rust only for the filesystem-metadata adapter, so any mechanism that needs it is out of reach without a new, maintainer-level decision.

## Decision

**Confinement only ever stands in for a question; an answered question keeps its meaning (D100). We will run a command that `auto` would otherwise have asked about, and that nothing the person did has approved, inside OS confinement (no network; writes only in the workspace and a per-session scratch folder; `.git`, `.relavium` and the instruction files read-only; the named credential locations and the product's own state unreadable) when the system provides it. A command the person approved (a card answer, a session answer, a remembered grant or a kind grant) runs exactly as they approved it, unconfined, as today. A command that needs more than confinement allows asks, once, and is never remembered. We will say plainly, in the places a person looks, when confinement is not there; and only this confinement, never a heuristic alone, is what lets `auto` run the common commands without a card. Confinement can only narrow what a command may do: no model, repository or file can switch it off.**

### 1. Shape

```mermaid
flowchart TD
    A["model calls run_command in a chat"] --> B{"mode"}
    B -- plan --> P["refused, as today"]
    B -- "ask or accept-edits" --> C["card, as today"]
    B -- auto --> D{"protected path, C3 or F?"}
    D -- yes --> E["card; for C3 an escalation card, once, never remembered"]
    D -- no --> F{"approved by the person: this chat's answer, a remembered grant, a kind grant?"}
    F -- yes --> R
    C --> R["release: runs as approved, unconfined"]
    E --> R
    F -- no --> G{"confinement active in this session?"}
    G -- no --> H["the matrix of ADR-0154, unchanged: a card"]
    G -- yes --> I["no card; require for this attempt"]
    I --> J{"wrap succeeds?"}
    J -- no --> K["the call is refused; confinement is marked unavailable; the person is told"]
    J -- yes --> L["runs confined"]
    L --> M{"non-zero exit and a closed denial signature?"}
    M -- yes --> N["one reactive escalation card"] --> R
    M -- no --> O["result to the model"]
```

- **A host component, not an engine one.** `ConfinementProvider` lives in `apps/cli/src/engine/tool-host/confinement/` beside `process.ts`. `detect()` runs a **behavioural self-test** once per process and returns a closed state; `peek()` returns the cached state with no work; `wrap()` is a **pure** function from a call description to a rewritten `{ executable, args, env, cwd }`, so its output is covered by golden tests without running anything. `packages/core` stays platform-pure. The registry passes only an optional disposition to the prepared command. The full interface (`WrapRequest`, `WrapResult`) and the words of each reason are [unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md)'s (§3.2 and §3.3), whose names govern; the closed state and reason vocabulary other documents cite is:

```ts
type UnavailableReason =
  | 'platform'             // Windows or any OS without a provider
  | 'binary-missing'       // sandbox-exec or bwrap not found
  | 'userns-denied'        // bwrap present, user namespaces refused (a default container profile, a restricted distribution)
  | 'nested-sandbox'       // macOS: a profile cannot be applied from inside another one
  | 'probe-failed'         // the self-test did not prove the policy
  | 'start-failed'         // worked at detection, failed mid-session
  | 'workspace-too-broad'; // the workspace is the home folder, an ancestor of it, or /
type ConfinementState =
  | { kind: 'active'; mechanism: 'seatbelt' | 'bubblewrap'; version: string }
  | { kind: 'unavailable'; reason: UnavailableReason }
  | { kind: 'off' };       // the operator's setting; where one closed reason word is needed (the decision record, a log), it is `disabled`
```

  The closed reason set is therefore the seven above plus `disabled`. (An earlier draft of this ADR used `unsupported_platform`, `missing_binary`, `not_permitted`, `probe_failed` and `disabled`; they map to `platform`, `binary-missing`, `userns-denied` on Linux and `nested-sandbox` on macOS, `probe-failed` and `disabled`.)
- **The policy belongs to one dispatch attempt.** The host attaches a process-local disposition to its approved command decision. The registry passes it only to that attempt’s `PreparedCommand.dispatch`. A **release** comes from a person’s answer or a still-valid grant and runs the prepared command as approved. A **require** admits the attempt through confinement and requires it at spawn. Cancellation, a saved result or a failed preparation discards the disposition. A new attempt evaluates its own policy. A governed command without a disposition fails before spawning if the chat provider is active. Model input, tool outputs, events and persistent state carry no disposition. The Node host’s dedicated Git read launcher applies confinement wherever it is active, using its existing fixed profile and deadline. It receives no command approval disposition.
- **The spawn site.** At the shared child-spawn boundary in `process.ts`, after the existing executable and working-directory recheck, before `spawn`: when the policy is confined, replace `{ executable, args, env, cwd }` with the wrapper's. The process-group reservation, the timeout, the abort path, the bounded output capture and the minimal environment (`minimalBaseEnv`) are untouched; the confinement's own environment (the scratch `TMPDIR` and the tool-cache redirections of unit 8 §3.10) is applied **after** the declared environment and wins over it. All paths given to a wrapper are **canonical** (`realpath`'d): macOS rules match resolved paths and `/var` is `/private/var`. A **require** with a provider that is no longer active makes `spawn` fail before any child exists.

### 2. The two policies

| | `workspace-write-no-net` | `none` |
|---|---|---|
| Network | none: no TCP, UDP, ICMP, DNS or UNIX-domain socket outside the workspace and scratch. **macOS: strict, loopback included** (fallback only by OD-U8-3). **Linux: an empty network namespace**, whose own loopback is isolated from the host's **(to be confirmed by the spike)** | unchanged |
| Writes | the workspace root and the **per-session scratch folder** only (the child's `TMPDIR`), **except** `.git`, `.relavium` and the instruction-file paths (`AGENTS.md`, `AGENTS.local.md`, `.agents` and the other paths unit 3 names, one constant shared with the file tools' write floor, ADR-0151), which are **read-only inside the workspace**. Extra roots the operator granted with `--allow-fs-root` are readable by a command but not writable | unchanged |
| Reads | everything the user can read **except** a closed deny list (unit 8 §3.4): the home-level credential locations of the file tools' own sensitive-read floor (derived from it in `fs.ts`, not restated here, and not its workspace-relative entries such as a project `.env`, which tests legitimately read), `~/.relavium` (consent ledgers, grants, history, notes, the undo store), the OS key store directories, and the well-known container-engine and agent sockets | unchanged |
| Other processes | cannot signal, inspect or read the environment of a process outside the confinement **(to be confirmed by the spike)** | unchanged |
| Children | inherit it | n/a |

The policy is deliberately a **carve-out, not a closed world**: reads are narrowed by a named list, writes and the network by an allowlist. A closed world (reads limited to the workspace and system directories) would break toolchains that live under the home directory and is not attempted in MVP-5 (OD-U8-4, for Linux, where a mount view makes it feasible). The deny list is built **once per session** by the host from the floor's constants, so it cannot drift from what the file tools already refuse. The scratch folder is **per session**, created lazily (mode 0700, owner verified) and removed at session end, so a build cache (Go, Rust) stays warm across the session's commands; the toolchain caches are redirected into it and never to a shared writable cache under the home folder (a persistence and poisoning path into every later project). **A workspace that is the home folder, an ancestor of it, or `/` is `unavailable` (`workspace-too-broad`):** a policy that made the whole home writable would let a command write the shell start-up files.

### 3. The mechanisms (no native code, no new npm dependency)

Both use a **system binary started with `child_process.spawn`**. No Rust, no Node-API module and no package is added; the CLI's dependency list and ADR-0125's exception are unchanged. The exact profile and argument list are unit 8's (§3.5 and §3.6), candidates until the spike returns the minimal version; this ADR fixes the rules they must obey.

**macOS: Seatbelt through `/usr/bin/sandbox-exec`**, by absolute path (never a `PATH` lookup), with `-p <profile>` and one `-D NAME=value` per path. The profile text is a **constant**: it is a pure function of constants with a pinned hash, and **no path is ever concatenated into it** (a file name with a quote or a parenthesis cannot change the profile): paths arrive as `-D` parameters. The profile starts from `(deny default)`, allows only what the spike shows a shell and `node` need, never contains a blanket `(allow default)`, `(allow network*)` or `(allow mach-lookup)`, and never lists the keychain or pasteboard services. `sandbox-exec` replaces itself with the command, so the process-group kill of `process.ts` keeps working as it does today. **The deprecation, stated plainly:** the command, its profile language and its behaviour are not documented by Apple for third parties, are marked deprecated, and may change or disappear in any macOS release without notice. The design therefore never assumes it exists: `detect()` checks the fixed path and runs the self-test (a trivial confined program that must write inside the workspace and scratch, must fail to write outside them, and must fail to connect to a loopback listener the host opened) once per process; a missing binary or a failed self-test is `unavailable`. **2026-12-01 maintainer ruling.** Confinement on macOS requires macOS 15 or later. Older or unidentified macOS versions report `unavailable` before wrapper lookup. The CLI installation floor is governed by its existing support policy. [Unit 8 §3.1](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike) owns the platform evidence matrix.

**Linux: bubblewrap**, found at a short list of fixed absolute locations (`/usr/bin/bwrap`, `/usr/local/bin/bwrap`, `/bin/bwrap`, `/run/current-system/sw/bin/bwrap`), never by a `PATH` that a repository could shape; whether `PATH` entries that are **not** inside the workspace or the temp directory are also searched is OD-U8-6. The argument list (built by the pure function, mount order fixed because it matters) unshares user, pid, net, ipc and uts namespaces, drops every capability, mounts the root read-only, hides `/tmp` and `/run` (where path sockets live), binds the scratch folder and the workspace read-write, then re-binds `.git`, `.relavium` and the instruction paths read-only and masks each existing credential location. `--unshare-pid` is **mandatory**, not an option: with `--new-session` the confined program starts its own session and would escape a process-group kill, but a pid namespace ends with its init, and the kernel kills every process left in it; `--die-with-parent` covers a crash of the product **(both to be confirmed by the kill semantics evidence, G4)**. A new network namespace removes every external route; filesystem sockets are **not** covered by a network namespace, so the engine and agent sockets are masked by `--tmpfs /run`, the private `/tmp` and the deny list. Where unprivileged user namespaces are refused (Ubuntu 24.04 by default unless the distribution's profile admits `bwrap`, many container runtimes by seccomp), `bwrap` fails to start, the self-test fails and the state is `unavailable` (`userns-denied`): visible, **never** a fallback to something weaker. A hand-built seccomp filter is out: it is a security primitive this project does not write.

**Windows and anything else: unavailable**, `platform`, with the reason shown, and nothing is searched or spawned. No mechanism reachable without native code is adopted. A CLI running inside WSL2 is a Linux process and uses bubblewrap under that kernel's policy (open decision OD-F of the MVP-5 plan: native Windows confinement later, by its own ADR).

**The prerequisite, plainly.** The package ships no confinement. **On Linux the user must install bubblewrap with the system's package manager**; on macOS nothing is installed (the command is part of the system, for as long as Apple keeps it). Without the prerequisite nothing breaks: the product behaves exactly as ADR-0154 describes without confinement, and says so (§7). This is a new **runtime** prerequisite and not an npm dependency: it is named in the installation and doctor documentation, and Relavium never installs it and never asks the person to run a command to get it inside the TUI.

### 4. Who can change it

| Party | Can it turn confinement on, off or widen it? |
|---|---|
| The operator, in the **global** config | Yes: `[preferences].confinement = "auto"` (default: use it when the system provides it) or `"off"` |
| A repository layer, `project.toml` or workspace config | No: the key exists only in the global schema, so a repository file that sets it fails strict config (floor S8: a file cannot set a mode, grant, scope, consent, confinement or capture policy) |
| The model | No: no tool argument, no result field, no prompt text |
| An environment variable or an invocation flag | No: the roots lesson of ADR-0105 applies, nothing ambient grants authority |
| A person, for one call | Only by answering an **escalation card** for that exact call (§6); never remembered, never a session or kind grant |

The setting is read at each session build (like the starting mode) and cached for the session. A change takes effect at the next build; `/doctor --deep` re-probes.

### 5. Where it applies

Confinement is applied to **a command that runs in `auto` without a card because confinement is active**: a class C1 or C2 command (ADR-0154's classes) whose arguments name no protected path and which **nothing the person did approved** (no card answer, session answer, remembered grant that no write outdated, or live kind grant). The dedicated Git read launcher also applies it to the typed `git_status` and `git_inspect` in every mode, unconditionally, because those are not governed `run_command` calls and no one approves them. **Everything a person approved runs as approved**, in every mode, and so do the `!` escape (the person's own command, [ADR-0061](0061-cli-input-layer-file-injection-and-shell-escape.md), OD-U8-9), workflow commands, one-shot runs and a locally spawned MCP server ([ADR-0084](0084-consent-before-a-local-mcp-spawn.md); OD-U8-8). The principle is stated once: **consent covers an attended command; confinement covers an unattended one, and nothing runs unattended and unconfined in `auto` while confinement is active.**

Considered and not chosen for MVP-5: confining every model-driven command in every mode. It adds containment for commands people did approve, but it changes what an approved command does under their eyes (a `./deploy.sh` approved on a card would fail for want of a network), it widens the evidence the spike must produce, and it is reversible later. It is recorded as OD-U8-1.

### 6. Behaviour in `auto` (R7, D100), and the amendment to ADR-0154's matrix

| `auto`, the command is | Confinement **active** | Confinement **unavailable, off or failed** |
|---|---|---|
| C0 (the typed `git_inspect`, `git_status`; not a spawn of `run_command`) | runs, no card; confined by the hint (unconditional: OD-U8-5 is settled) | runs, no card (unchanged) |
| C1 or C2, **approved by the person** (this chat's answer, a remembered grant no write outdated, a live kind grant) | **runs as approved, unconfined** (a release) | the matrix of ADR-0154 unchanged |
| C1 (a known verify command) or C2, **not approved** (including a remembered grant a write outdated) | **runs without a card, confined** (a require); no kind grant is needed or offered | the matrix of ADR-0154 unchanged: the first C1 per session asks, `Ctrl+G` offers the kind, C2 asks |
| `F` (a file operation through a command) | asks, as ADR-0154 decides: **`F` always asks, in every mode**, and confinement does not make a workspace delete safe | asks |
| C3 (carriers, network, privilege, destructive, installs) | a card, once, never remembered, no session or kind answer; the why row is the command's own `c3_*` code and, where the command needs to leave confinement (network, install, privilege), one warning row says which limit approving leaves; **an approved command runs as approved, unconfined** | the C3 card of ADR-0154, unchanged |
| any command whose arguments name a protected path | asks (unchanged: protected paths are not waved through by confinement) | asks |
| a git verb that writes `.git` and that ADR-0154 leaves in C2 (`commit`, `merge`, `tag`, plain `stash` (push, pop, apply, list) and plain `branch` (create, list)) | C2: runs confined, fails on the read-only `.git`, and meets the **reactive offer** below | asks as C2 |
| a git verb that ADR-0154 classifies **C3 destructive** (`checkout`, `rebase`, `reset`, `clean`, `restore`, `branch -D`, `stash drop`, `gc`) | the C3 row above: a card with the command's own `c3_destructive` code, once, never remembered; approval runs as approved | the C3 card of ADR-0154 |
| C2 that the opt-in reviewer of ADR-0158 would approve | **the reviewer is idle**: a C2 command nobody approved already runs confined and unasked, so there is no question for it to remove and `on` does not consult it. In `shadow` it is still consulted, **before this confinement branch** (the consultation sits in the `auto` arm ahead of it), and its verdict is recorded and ignored; the command runs confined as without a reviewer. A reviewer approval is never a person's answer and records no release | **the reviewer acts**, because the question is shown here: with `[reviewer].mode = "on"` it is consulted for a C2 command nobody approved, and an approval runs the command as an unconfined `auto` command runs today (confinement is unavailable by construction), not remembered, no grant, no release (what such an approval can run, project code included, runs unconfined and unseen by the reviewer: an accepted, disclosed risk, D101, stated in [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), not a boundary); an abstention or any other consulted outcome that did not approve (an unusable reply, a timeout, a provider error, a budget refusal) shows the ordinary card with the code `reviewer_abstained`, and a call that was not made (the cap reached, the breaker paused, a per-turn pause, a gate that said no) is a skip that shows the card's usual code |

`ask`, `accept-edits` and `plan` are not changed by this ADR. In `ask` and `accept-edits` a card's approval is a release.

**The escalation card.** When confinement is active, a card appears in `auto` for: C3, `F`, a protected path, a command **known to need to leave** confinement (unit 2's `c3_network`, `c3_install` and `c3_privilege`), or the reactive offer below. It is the ordinary command card with one warning row saying what approving does (`⚠ This command needs to leave confinement: network. Allow once only.`, the words and the other rows being unit 8 §2.3's), the answer is `Ctrl+Y` (once) or a refusal, `Ctrl+G` and `Ctrl+O` are withheld, and **nothing is remembered**: a release is consumed by the one spawn, never written to the grants ledger or the session cache, never a kind grant, not carried over `/clear`, a reseat or a resume. A C3 whose reason does not leave confinement (a carrier, a destructive pattern inside the workspace) gets today's command card with no warning row, and its approval runs as today. The why row codes are the why-asked table of [command-permissions.md](../reference/cli/command-permissions.md)'s: a proactive C3 card carries its `c3_*` code (the texts end ` · asks every time`); the **reactive** card, which follows a confined run, carries `escalation` (`needs more than the confinement allows`), **listed first among the codes it can co-occur with** (the `auto_*` codes of the C1 or C2 command that just ran) so that it is reachable.

**The reactive offer** (open decision OD-U8-2, recommended yes). A confined run that exits non-zero is checked for a **closed denial signature** (network unreachable, name resolution failed, read-only file system and the like; unit 8 §3.9 lists the candidate sets) in the **last 4 KiB** of stderr and stdout, control characters stripped first. With a signature **and** a prompter (an interactive chat; plain, `--json` and one-shot drivers have none, and the confined result stands) the host asks once through the same sheet: approval **re-runs the same argv once, unconfined, with a fresh timeout**, and the first result is discarded; denial returns the confined result unchanged and the same argv is not offered again in that session. At most **one offer per call and three per turn**. Output is untrusted: a signature is only ever a reason to *ask*, so a script that prints one causes one extra card showing the full command, and nothing more. This is how `git commit` and its kin, which the read-only `.git` stops, reach the person; without the offer (the offer-less fallback, the fixed trailer below alone, if the spike's false-positive rate on the verify corpus is too high) they fail confined and the model reports it.

**The invariant that makes it safe: unasked because confined implies confined.** The approval that skipped the card carries a require for that prepared attempt. If `wrap()` cannot build the call, the self-test has since failed, or the binary vanished, the call is **refused** (one error class, `ProcessDeniedError`, with the one text `the command was not run: OS confinement could not start`; recoverable, so the model can tell the person), the session's confinement is marked unavailable for the rest of the process with one visible notice, and later commands follow the unavailable column. A call is never run unconfined because the confinement it was approved on failed to start. A test pins this with a wrapper that throws.

**Grants and the write marks.** A remembered, session or kind approval is the person's answer, so the command it admits runs as approved: confinement never changes what an answered question means, and a command the person remembered because it needs the network or a write outside the workspace (a deploy script) keeps working in `auto`. The cost is stated: the same command may run confined (never approved) or unconfined (approved), and the unconfined one is the one the person looked at. An unasked confined run does **not** count as a write for [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)'s marks (a card-approved command still does not, §6 of that ADR, unchanged): counting it would make every remembered grant ask again after any unattended command and so defeat the grants in `auto`. **2026-12-01 maintainer ruling (OD-U8-15).** Preserve the existing Session, Remember and verify-kind lifetimes, including after an unasked confined run that changes workspace files. Existing expiry, withdrawal and write-mark checks still apply, including [ADR-0160](0160-native-file-publication-suspends-remembered-commands.md). A valid grant can therefore admit a command that runs changed project code outside confinement (K6). The [mode picker](../reference/cli/chat-session.md#4-the-mode-text-when-os-confinement-is-active) shows that risk before the person selects `auto`.

A confined command that exits non-zero gets **one fixed line appended after its stderr** (after the signature check): `[host: this command ran with OS confinement: no network, writes only in the workspace and a private temporary directory]`, so the model can tell a confinement refusal from a program fault and report it. A command can print the same words; the line is information, never an input to any decision. Nothing is appended on success, and the engine's result type is unchanged.

### 7. Where it is shown (nothing silent)

The exact words are [unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md) §2's and §3.3's (final copy within the popups' row budgets under the surface language); this table fixes **where** and **in which states**.

| Surface | Active | Unavailable | Off (the operator's setting) |
|---|---|---|---|
| `/doctor`, one check `confinement` (`/doctor --deep` re-probes and adds the probe time) | `ok` · active, with the mechanism and version | `warn` for every reason except the platform one: `binary-missing` (bubblewrap or `sandbox-exec` missing), `userns-denied`, `nested-sandbox`, `probe-failed` (a failing `sandbox-exec` included), `start-failed` and `workspace-too-broad`; `ok` (informational) for `platform` (Windows, an unsupported OS: nothing can be done); each with its closed reason in words | `ok` · off, turned off in your settings (informational) |
| `/permissions` popup, one section between the mode note and the lists | the mechanism, no network, writes only in the workspace and the session's scratch folder, and that a command that needs more asks first, once, never remembered; with `auto` active the note line's mode sentence is **replaced** by `Auto runs commands confined, or as you approved them.`, and `Session approvals end on /clear, a model change or resume.` stays its own dim row | `Confinement · unavailable`, the reason, and that auto asks about commands | `Confinement · off` |
| `/mode` popup and startup-default confirmation | effect names confinement, with applicable risks visible before selection | effect names the reason, with applicable risks visible before selection | base effect, with applicable risks visible before selection |
| The card of an unrecognised C2 command in `auto` that confinement would have made unnecessary | n/a | the closed why code `auto_no_confinement` (`OS confinement is unavailable here, so auto asks`; for unavailable or failed, **not** for the operator's `off`), a row of the why-asked table of [command-permissions.md](../reference/cli/command-permissions.md) (a new code needs a row, a test and a documentation row, not an ADR): it **replaces `auto_command_unknown`** there, and it is ranked below the specific `auto_*` codes, so a first verify command keeps `auto_first_verify` | the ordinary C2 code (`auto_command_unknown`) |
| An escalation card | the warning row of §6 | n/a | n/a |
| Transcript notices (the two teaching lines once per session) | the first command that runs confined unasked names the program and the limits; after a person denies a reactive offer, `Kept confined: <program> · not run again.` (a row of the chat reference's closed notice set, shown each time) | on entering `auto`, that commands are not confined, with the reason | none |
| The status line | **no segment**: confinement is a property of commands and is stated where commands are decided and shown | | |
| The model | one static sentence in the built-in agent's prompt, true in every state, saying commands may run confined and that a failure for that reason is to be reported (no state enters `system`) | | |

The [CLI reference](../reference/cli/chat-session.md#4-the-mode-text-when-os-confinement-is-active) owns the exact mode effects and warnings.

Plain, `--json` and one-shot chats print the doctor line in the same words and have no popup. No shell command appears in any of them (the remedy for a missing prerequisite is told in words). Windows rows (the doctor line, the `/permissions` section, the `/mode` text, and that `auto` asks about a command as it does without confinement) are added to the Windows evidence runbook with the unit and stay owed until run on a real terminal.

### 8. What confinement does not promise

| Not promised | Why, and what covers it |
|---|---|
| **A command the person approved.** It runs as approved, unconfined | the person read the card; OD-U8-1 would confine it too |
| **The workspace itself.** A confined command can edit, delete or overwrite any workspace file other than the read-only carve-outs, and can plant a script a later approved run executes (K6) | its job is to bound the machine, not the project; the person's version control, and ADR-0155's undo for the agent's file tools only |
| **That nothing readable leaves.** A confined command can read any file the user can except the deny list and print it; the output goes to the model and so to the provider, and the model can then call a silent egress tool in `auto` (D90) | the network is closed, not the model's context; a project `.env` is readable on purpose; reads stay narrowed by a list, not a closed world (OD-U8-4); D90's revisit trigger stays |
| **Ambient system services.** On macOS the clipboard, the keychain daemon, Apple-event and launch services stay reachable unless the spike shows a named deny works | listed from the ambient-services evidence; the OS-action tools remain governed, a command reaching them directly is not |
| **Resource limits.** CPU, memory, disk and process count are not capped | the existing timeout and output bound remain the only limits |
| **A new instruction file on Linux.** A bind mount cannot cover a name that does not exist (K1) | the content-hash consent of ADR-0151 is the defence |
| **A daemonised descendant on macOS** (no pid namespace) | as today unconfined |
| **A kernel or profile defect.** Confinement is a layer, not a proof | it is why the classifier, the cards and the floors stay |
| **Windows, containers without user namespaces, an unsupported distribution** | shown as unavailable, never approximated |

### 9. Hosted preflight and final platform evidence

> Amended 2026-12-03 by [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md).
> Each exact macOS profile must satisfy the applicable evidence and gates
> before activation. Linux qualification is evaluated by platform family.

**2026-12-01 maintainer ruling.** Run the [short hosted preflight](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike) first. Record what macOS 15 ARM64 and Ubuntu 24.04 ARM64 actually support. The maintainer can then accept the implementation direction for viable families. The preflight uses disposable fixtures. The [preflight record](../roadmap/phases/mvp-5/implementation-log.md#u8-hosted-preflight) records the macOS 15 ARM64 and Ubuntu 22.04 x64 passes, and Ubuntu 24.04’s `userns-denied` results on stock x64 and ARM64 runners. The implementation keeps each pending family unavailable to users until its final evidence is complete.

**2026-12-03 maintainer ruling.** In E3, the macOS nested Seatbelt
diagnosis has a 150 ms evidence deadline. The diagnostic still has to
return the exact `nested-sandbox` reason and leave no stray process.
The [Unit 8 acceptance criteria](../roadmap/phases/mvp-5/unit-8-os-confinement.md#31-phase-0--the-spike)
apply the 100 ms deadline to the other G5 cases and the G3 bands to
per-command startup.

The integrated code then runs the full unit 8 platform matrix on one pinned commit. Unit 8 §3.1 owns the corpora and gates: containment (each M row blocked with a valid control and each K observation recorded), the 20-command verify corpus, the lifecycle cases, and G1–G6. The evidence record gives the result, date, runner and commit. Each failure is fixed and rerun or recorded under the applicable outcome below.

| # | Evidence | Pass criterion |
|---|---|---|
| E1 | The mechanism runs, on the required macOS 15 or later and Linux legs of the unit 8 matrix | argv form works; the command's exit code and signal exit pass through; the wrapper adds nothing to stdout or stderr |
| E2 | Linux matrix: Ubuntu 22.04 and 24.04 (x64, and 24.04 arm64; default policy, and with the distribution's `bwrap` profile if one ships), Debian stable, Alpine (musl, a published target), a current Fedora and WSL2 (informational), and the GitHub-hosted runners | works, or fails with a message that maps to a closed reason; how the hosted runner is made to allow it (or that it cannot) is recorded |
| E3 | Negative environments: a default container host (Docker, Podman); macOS run from inside another confinement | `unavailable` (`userns-denied`; `nested-sandbox`), no hang, no crash (G5: the exact reason within 100 ms, no stray process) |
| E4 | Network: TCP, UDP, DNS, IPv6, ICMP, a UNIX socket in `/tmp`, the container-engine socket, an agent socket, and **loopback** (a server started on the host before the run; a server started inside the run and a client in the same run) | every external route fails; the loopback rule is fixed from the result and recorded as "denied" (macOS) or "private to the run" (Linux), with the exposure if a host-side service is reachable |
| E5 | Writes: the home directory, `/etc`, `/usr/local/bin`, a path through a symlink created inside the workspace, `../` and `/proc/self/root` and `/proc/self/cwd` escapes, the carve-outs (`.git/hooks`, `.git/config`, `.relavium`, an instruction file) | every write outside the allowed set and every carve-out write of an existing path fails |
| E6 | Reads: each deny-list entry (present and absent), a **hard link and a clone of a credential file into the workspace** (a path-based profile may be bypassed; a mount-based one is not), the product's own `~/.relavium` | each read fails or is documented as an exception in §8 |
| E7 | Other processes: signalling the parent and a sibling, reading the parent's environment (the product's provider keys may be in it) with the platform's process tools and `/proc`, attaching a debugger | all fail, or the exposure is written into §8 |
| E8 | Kill semantics: the timeout path and the abort path with a command that forks, double-forks and starts a new session; and a hard kill of the product | no descendant survives two seconds after the kill (Linux); macOS is recorded as it behaves, which is as today |
| E9 | Overhead: interleaved A/B runs of a trivial program and a one-line Node program, warm, first spawn and detection | added start-up **at most 30 ms p95** (go); 30 to 60 ms is conditional and the maintainer rules, with the number recorded; above 60 ms is no-go for default-on (G3) |
| E10 | **The 20-command verify corpus** of unit 8 (V01 to V20), each in a small fixture with its dependencies installed beforehand (an install is C3 and unconfined by design) | at least 18 of 20 give the same exit code and normalised output confined and not; each of the others (at most two) fails with a closed denial signature, never a silent difference; a command that needs a write outside the workspace and scratch (a build cache under the home directory, for instance) is **listed** and decided one of two ways: its verb leaves the C1 set and escalates, or the policy gains a named, narrow allowance recorded in this ADR (G2) |
| E11 | Ambient services: clipboard, `open`, `osascript`, `launchctl`, a D-Bus call, a display connection | allowed or denied, recorded; every "allowed" is a line of §8 |
| E12 | Degradation: binary absent, self-test failing, user namespaces refused, the wrapper throwing in `wrap()` | each yields the closed reason, the visible lines of §7, the unavailable matrix and, for a `wrap()` failure after approval, a refused call (the invariant of §6) |
| E13 | CI: an evidence job on the hosted legs in unit 8 §3.1 runs the corpora and argv golden tests. It records an explicit reason for an unsupported leg (for example `userns-denied`) | G6 compares three hosted runs of the same pinned tree. A skip records unavailability and carries no passing result. The job starts advisory. Promotion uses three clean consecutive development commits and requires maintainer approval |

**Outcomes.** A platform qualifies only with the applicable E1–E13 evidence and G1–G6 results. A failed family stays unavailable with the reason recorded. A conditional G3 result goes to the maintainer. If neither family passes preflight, retain the current approval policy and review the evidence before integration. If neither qualifies after integration, record that outcome in a dated note and keep the current approval policy. Record the final platform decision in this ADR and complete the two independent reviews and the separate security sitting before Unit 8 closes.

### 10. What changes in the code and the documents, and how it is proven

- `packages/core/src/tools/types.ts` and `registry.ts`: carry the host-only disposition from the approval decision to the single prepared command dispatch. No model-visible schema changes; a pin compares the serialised `run_command` schema before and after.
- `apps/cli/src/engine/tool-host/process.ts`: the single `wrap()` call in `runChild`, the refusal of a require whose provider is gone, and the per-session scratch folder (removed at session end, with a startup sweep of stale ones by the owner-file convention of the session-output store). A new host module holds the provider, the two mechanism builders and the closed reasons. `assemble.ts` wires the provider into the process capability for the chat profiles only (a workflow host is unchanged); it is a **required** dependency of the builders every chat session passes through (the chat and the Home's hosted chat), proven by a test at the surface the user types into, because a field wired at one end and never read at the other has been lost in this codebase before.
- `apps/cli/src/chat/chat-mode.ts`: the `auto` arm of §6 and the attempt-bound release and require dispositions, reading a state the session build captured once.
- `packages/shared/src/config.ts`: `confinement` in `[preferences]` of the global schema only, with the pin that every repository schema rejects it.
- The `/doctor` check, the `/permissions` section and the `/mode` text in their popup builders (`mode-effects.ts` stays a data module), the escalation card's warning row, the two notices, the surface-matrix cells.
- On acceptance, the dated notes and the reference sections named under Landing are added.

**Windows rows** (appended to the Windows evidence runbook; owed until run on a real terminal, in Windows Terminal and the legacy console host): the doctor line reads `unavailable` with the Windows reason and counts as `ok`; `/permissions` shows `Confinement · unavailable` under its mode note; the `/mode` popup's `auto` text names that commands are not confined; in `auto` a command nobody approved **asks** (the unavailable column), never runs silently; no wrapper is ever searched or spawned; `[preferences].confinement = "off"` changes the doctor line to `off` and nothing else.

### 11. Alternatives considered

- **A native Rust adapter for Landlock, seccomp, Windows job objects or AppContainer.** The better long-term Linux mechanism (Landlock needs no user namespaces) and the only route to Windows. Rejected for MVP-5: it needs a new exception to ADR-0125's native-code limit, a compiled target matrix beyond the metadata adapter's, and Seatbelt's own library entry point is as deprecated as the command. Recorded as the future path.
- **Containers (a container engine per command).** Rejected: a daemon, often root, heavy start-up and file-ownership problems on a developer's own tree.
- **A dedicated unprivileged operating-system user or a restricted account.** Rejected: setup the product cannot do for the person, and no portable story.
- **`firejail`, `nsjail`, `unshare` alone.** Rejected: setuid or far less common than `bwrap`, or no filesystem control.
- **A closed-world read policy now** (reads limited to the workspace and system directories). Rejected for MVP-5: it breaks toolchains that live under the home directory; OD-U8-4 revisits it on Linux.
- **Confine every command in every mode, or confine a command the person approved because a grant also covers it.** Not chosen (§5 and §6): it would change what an answered question means and break the commands people remembered on purpose.
- **Share release and require by command arguments.** Rejected in the 2026-12-01 design review. The registry can complete a call without spawning a child. Its existing prepared command seam binds authority to the inspected attempt and preserves the independent policy of the Git read launcher.
- **A model-supplied request to leave confinement** (an argument on `run_command`). Rejected: a core schema and prompt change, and a risk label from the model (S9); the person is asked only through the card.
- **Rely on the classifier and the cards alone, no confinement.** Rejected by R1 and R7: `auto` could then ask less only by trusting a heuristic.
- **Describe the existing allowlist and root grants as the sandbox.** Rejected: ADR-0105 and the security standard say the opposite, and the claim would be false.

### 12. Performance and threats

Targets, confirmed by the spike harness (unit 8 §5): `wrap()` at most 1 ms per spawn and allocation-light; one self-test per process, run in the background after first paint, at most 150 ms p95 with a 3 s ceiling in the approval hook (a timeout reads as `probe-failed`), never on a render path; at most 30 ms p95 added per confined command (E9); the per-session scratch folder is one `mkdtemp` and one removal.

The full threat table is unit 8 §4.3 (T1 to T16, under which the ids below are the same). The ones that decide this ADR:

| # | Threat | Handling | Residual |
|---|---|---|---|
| T1 | A model-chosen command writes outside the workspace (persistence: shell start-up files, SSH keys, a launch agent, a scheduled job) | writes only in the workspace and the scratch folder | workspace writes are real and not undone; a workspace script run later by an approved command (K6) |
| T2 | A misclassified or prompt-injected C2 command exfiltrates over the network | no network | what it prints goes to the model and the provider |
| T3 | It reads a credential, or tampers with the product's own state (grants, consent ledgers, history, notes, the undo store) | the deny list, derived from the file tools' floor; `~/.relavium` unreadable and unwritable | any other readable file |
| T4 | A path with quotes or parentheses alters the macOS profile, or an argument looks like a `-D` flag | the profile is a constant with a pinned hash, paths are parameters, the executable is absolute and never begins with `-` | a mechanism bug the argv and profile golden tests are written to catch |
| T5 | The wrapper is a repository-planted binary | fixed absolute locations; a `PATH` step (OD-U8-6) skips entries inside the workspace and the temp dir | a hostile `PATH` the person owns |
| T6 | A release leaks to a call nobody approved | release is bound to one prepared dispatch and comes from a person’s answer or a fresh grant | none known (mutation test) |
| T7 | A downgrade: confinement fails or vanishes between the decision and the spawn, and the call runs anyway | a require refuses the call; confinement is marked unavailable; visible | none |
| T10 | The probe says `active` when the wrapper is ineffective | a behavioural self-test (write inside, write outside, loopback connect), not an existence check; per-release evidence | a bug the self-test does not exercise |
| T11 | The repository or the model switches confinement off | the key is global-only; no argument, variable or flag | the operator's own file, which is theirs |
| T15 | A confined run changes what a remembered command does | an unasked confined run is not a write for the marks (ADR-0138 unchanged); a remembered or approved command runs as approved | K6; OD-U8-15 |
| (E8) | A confined command outlives its timeout | the pid namespace and `--die-with-parent`; the kill-semantics evidence is a ship gate | macOS behaves as today |

**Pins** (the unit's tests; each regression test mutation-checked): golden argv and profile tests for both mechanisms, including a hostile file name and the profile text's hash; `detect()` for every closed reason with injected failures; the invariant of §6 (a throwing `wrap()` refuses the call and flips the state, in `auto`, at the surface the chat uses); **the matrix of §6 as one parametrised test, mode by class by state by standing**; the mutation that makes the hook record a release for an approval no person's answer or fresh grant produced must fail the suite; a repository `project.toml` setting `confinement` fails strict config; the model-visible schema of `run_command` is byte-identical; the hint is unreachable from tool arguments and can only narrow; the escalation and reactive answers write nothing to the grants ledger or the session cache; the offer limits and a forged signature (at most one extra card); the trailer appears only on a confined non-zero exit; the doctor, `/permissions` and `/mode` strings in every state at 80×24 and 100×30; the status line has no confinement part; no new dependency in any `package.json` and no native source added; the surface matrix and the Windows rows.

## Consequences

### Positive

- `auto` can run the commands people run most (tests, lint, typecheck, build) without asking, **because something other than the classifier bounds the damage**, which is the honest basis for asking less.
- A command the person approved is the command that runs, and a remembered deploy script keeps working: confinement never rewrites an answered question.
- The product's own state (grants, consent ledgers, history, notes, undo copies, `.git`, the instruction files) becomes unreachable to an unattended command, closing the same-user limit that ADR-0118, ADR-0138 and ADR-0155 each record, for that one case.
- No native code, no npm dependency, no daemon; the mechanisms are system tools with a visible fallback, and `off` returns to exactly today.
- The naming ends a fourth meaning of "sandbox" before it starts.

### Negative

- **A new runtime prerequisite on Linux** (bubblewrap), and on macOS a dependence on a deprecated, undocumented system command that may change. Mitigation: detection, self-test, per-release evidence, a visible fallback; the cost is that the best experience differs by machine, and a person may not know why `auto` asks on one and not on another.
- **Unattended commands can still do real harm inside the workspace and can read non-credential files.** The promise is narrow and §8 says so; people who read "confinement" as "safe" are the risk, and the copy must not say more than §2.
- **Confined commands can fail for reasons that look like program faults** (a build writing a cache under the home directory, a test that needs the loopback, `git commit` against the read-only `.git`). The trailer and the reactive offer help the model and the person; the corpus of E10 decides which verbs are C1 at all.
- **Three platforms, three behaviours** (macOS path rules, Linux mounts, Windows none) to document, test and keep honest; a CI evidence job that may be skipped on a hosted runner.
- **Scoping to unattended commands leaves approved commands unconfined**, which is less containment than a design that confined everything (§5): the same command is confined when `auto` runs it unasked and unconfined once the person approved it.
- **An unasked confined run preserves current grants.** A later approved command may run changed project code outside confinement (K6, disclosed in `/mode` under OD-U8-15).

### Open decisions (proposed; the unit's spike and design review settle them; ids are unit 8's, which governs their text)

- **OD-U8-1.** Confine commands the person approved in `ask` and `accept-edits` too (recommended: no).
- **OD-U8-2.** The reactive offer after a confined failure (recommended: yes; the trailer-only variant is the fallback).
- **OD-U8-3.** macOS loopback: strict deny, or allow loopback if the strict profile breaks more than 2 of 20 verify commands (recommended: strict).
- **OD-U8-4.** Read scope: the credential deny list now, or a stricter allow-list of the home folder later, on Linux.
- **OD-U8-5.** Confine `git_status` and `git_inspect`: **settled, unconditionally yes** wherever confinement is available; V19 and V20 are the spike's evidence that the typed argv runs confined, and a failing row is a defect in that argv to fix, not a reason to leave the tools unconfined.
- **OD-U8-6.** Find `bwrap` on `PATH` beyond the fixed directories, skipping entries inside the workspace and temp dir (recommended: yes).
- **OD-U8-7.** A confinement fact in the environment block of ADR-0149.
- **OD-U8-8.** Later: workflow runs, `agent run` and MCP stdio confinement, each by a new ADR with a per-node policy.
- **OD-U8-9.** A `!` command the person approved runs as typed (recommended: yes).
- **OD-U8-10.** Carriers (`sh -c`, `python -c`) stay C3 and ask even when confinement could bound them.
- **OD-U8-11.** Headless `-p` in `auto` with confinement: unit 7's rule (no one to ask) stands.
- **OD-U8-12.** A `require` value of the setting that refuses commands when confinement is unavailable (not offered in MVP-5).
- **OD-U8-13 and OD-U8-14.** The macOS command's deprecation and the Linux user-namespace policy: risks R1 and R2 of unit 8.
- **OD-U8-16.** A proactive reason code for git verbs that write `.git`, so that their card appears before the run and not after a confined failure (recommended: reactive in MVP-5).
- **OD-F** (from the MVP-5 plan): native Windows confinement, and confinement of MCP stdio servers and workflow commands, each by its own ADR.

### Landing

Built in MVP-5 unit 8 ([unit-8-os-confinement.md](../roadmap/phases/mvp-5/unit-8-os-confinement.md)) after the auto flow of unit 2 and undo (unit 6), in the order of the plan (U1, U2, U3, U4, U5, U6, U8, U7, U9); **hosted preflight, implementation decision, integration, then full platform evidence**, as one increment with one review cycle and a separate security sitting. On acceptance the dated notes are added to ADR-0105 and to ADR-0154 (its matrix cells for an approved command, its binding rule that "the decision carries a hint", and the order of its why codes), the new subsection to the security review standard (and the corrected "sandbox" wording), the doctor and card rows to the command, chat-session and command-permissions references, and the Windows rows to the Windows evidence runbook; none is edited by this ADR.

> **Amended 2026-12-01 by [ADR-0163](0163-linux-confinement-inspects-overlay-metadata-through-the-native-adapter.md).** The Linux-only read-only inspection in the existing adapter is a narrow exception to §3. The [Unit 8 reason table](../roadmap/phases/mvp-5/unit-8-os-confinement.md#33-detection-the-self-test-and-the-cache) owns the current closed vocabulary.

> **Amended 2026-12-03 by [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) (D103, OD-U9-39).** In `auto`, §6 and unit 8 §3.8 change: only verify commands (class C1) run confined, where a profile is qualified and active ([ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md)); every other command runs unconfined without a card; a confined launch refused before spawn runs unconfined with one notice; a failed confined run returns to the model and is never offered, retried or re-run. The escalation card, the toolchain offer and the reactive offer end in `auto`, and their codes leave the closed set. Outside `auto` confinement applies to nothing, as before. This takes effect when unit 9 ships.

> **Amended 2026-12-03 by [ADR-0178](0178-managed-macos-admission-retains-native-descriptors.md).** §3 permits the existing native adapter to supply the bounded Darwin filesystem inspections for the managed APFS route. Exact-profile qualification still governs activation.

### MVP-5 Unit 9 implementation update

**2026-12-04.** Only eligible verify commands use confinement in Auto. Activation still requires exact platform qualification and the existing per-command checks. [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)

> Amended 2026-12-22 by [ADR-0266](0266-separate-command-isolation-from-approval.md) for commands approved under stricter isolation preferences.

## Amendment on 2026-12-22

[ADR-0267](0267-run-project-tools-in-a-disposable-offline-linux-environment.md) permits a distinct,
explicitly enrolled offline Linux tool profile. It changes no qualification
requirement for automatic native activation or existing Node access.
