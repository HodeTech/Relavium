# ADR-0174: `auto` acts on its own once the person has accepted its risks

- **Status**: Accepted — 2026-12-03. The maintainer accepted it on 2026-12-03 on the condition that an independent review of it, [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) and the unit plan came back clean; four reviews (the UX, the design and security, the code claims and the reviewer's prompt and parser) ran the same day, and their verified findings are folded in (the unit plan's section 9 lists the drafting choices that remain the maintainer's to confirm on the pull request, OD-U9-40). Records the maintainer's direction of 2026-12-03 (D103): `auto` must do what its name says, and its risks are disclosed and accepted when the person chooses it, not answered card by card. The maintainer ruled the open choices on 2026-12-03 (OD-U9-30 to OD-U9-39, recorded in the unit plan): Remember retires everywhere (OD-U9-38, which reverses part of D78), the reviewer is built in this unit, a plain `git push` runs, the command limit defaults to 120 s, the acceptance is one global record, the cloud CLIs stop only on write verbs, `git branch -D` is not a stop, a one-shot run has a flag-based acceptance for automation, a cardless command's row is an ordinary tool row, and in `auto` only verify commands run confined where confinement is active (OD-U9-39). Built, once accepted, by [MVP-5 unit 9](../roadmap/phases/mvp-5/unit-9-reviewer.md), which this decision widens from the reviewer alone to the whole `auto` contract. D64 tier: **rigor** with a separate security sitting (an approval path, a consent record, a new unattended surface).
- **Date**: 2026-12-03
- **Amends** (a dated note is appended to each when this ADR is accepted; their bodies are not edited):
  - [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md): the `auto` column of §4, the `auto` clauses of §3 and §5, nine reason codes of §6 (six `auto_*` codes, then `escalation`, `auto_no_confinement` and `auto_unverified_toolchain`), the domain bullet of §9, §10's rule that nothing widens without counts (D103 is the authority for `auto`; `ask` and `accept-edits` keep the rule), S10 of §11 (C3's once-only rule holds outside `auto`), and "What we are not doing" (in `auto` the hard stops are the one deny-list that lets the rest pass). I-1, I-3, I-4 and I-5 stand word for word; I-2 stands for the floors that remain in `auto` (§1). S16's wording is restated by [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) §14, its one owner.
  - [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) §6 and [unit 8](../roadmap/phases/mvp-5/unit-8-os-confinement.md) §3.8, the `auto` policy: confinement applies in `auto` to verify commands only, and its escalation card, toolchain offer and reactive offer end in `auto` (§1); [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md) is read with it.
  - [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md): the `auto` row, and §4 and amendment 6 for a one-shot run in `auto`.
  - [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md): §1 ("`auto` has a hard edge") and §2's remembered grant, which retires (OD-U9-38).
  - [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) and [ADR-0160](0160-native-file-publication-suspends-remembered-commands.md): the project write marks and the publication suspension retire with the remembered grant they serve (OD-U9-38).
  - [ADR-0131](0131-a-round-that-made-progress-resets-the-correction-budget.md): a model's command that timed out is not a correction while it is the first or second in a row, and counts from the third (§7).
  - [ADR-0137](0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md): the sheet's Remembered section retires with the grants (§1).
  - [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md): §2's closed refusals gain a lexical protected-file write refusal, and the *unavailable* text carries a bounded explanation; the rule that a failure after effect admission stays fatal gains one exception, a chat command that timed out or could not start (§7).
  - [ADR-0155](0155-file-changes-are-snapshotted-and-can-be-undone.md) (an uncovered structural call in `auto`), [ADR-0116](0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md) (a configured `auto` start needs the acceptance), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) (the acceptance is a step of the `/mode` popup, and a typed `/mode auto` may open it), [ADR-0149](0149-the-model-request-has-a-labelled-context-region.md) (the mode sentence the model reads in `auto`), [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) (a nested source that needs consent does not stall an `auto` turn), and the chat's recovery rule that a governed tool failure ends the turn ([chat-session.md](../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057)).
  - [security-review.md](../standards/security-review.md) (the line that says a command outside the allowlist always asks, and S12's rule that an unavailable confinement is visible and never spawns unconfined): the standard is the other session's file, so the matching amendment is made with that owner when this ADR is accepted; the product text, `Confinement · unavailable (<reason>)` in `/permissions` and `/doctor`, stays.
  - [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) was rewritten in place to match while it was Proposed and is accepted with this ADR.
- **Related**: [ADR-0124](0124-inspect-retained-run-effects-before-file-preparation.md), [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md), [ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md), [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md), [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0168](0168-mvp-5-closes-confinement-with-platforms-unavailable.md), [ADR-0171](0171-agent-turn-limits-are-opt-in.md), [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [command-permissions.md](../reference/cli/command-permissions.md#auto-acts-on-its-own--mvp-5-unit-9), [chat-session.md](../reference/cli/chat-session.md), [config-spec.md](../reference/contracts/config-spec.md), [product-constraints.md](../product-constraints.md)

> Amended 2026-12-04 by [ADR-0185](0185-confine-eligible-commands-from-the-current-project.md). The current-project route stops an eligible call if its grant or confinement check fails.

## Context

`auto` is the mode a person picks to hand the agent a task and let it finish. Today it asks about
almost every command. An unrecognised command (C2) asks unless the person approved that exact
command or remembered it. A verify command asks once and again after each file edit. Installs,
network commands, interpreters with inline code and the Git commands that publish, reset or discard
(C3) ask every time; other Git commands that change state (`add`, `commit`, `tag`, `branch`) are C2.
File operations by command (F) ask every time. [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md)
was meant to remove most of these cards by running commands inside OS confinement.
[ADR-0168](0168-mvp-5-closes-confinement-with-platforms-unavailable.md) closed MVP-5 with
confinement unavailable on every platform, so the cards stay; [ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md)
lets a macOS profile qualify on its own evidence, so confinement may become active there while this
work is built. Meanwhile file edits, network calls
and MCP tools already run without a card in `auto` (D90). The asking falls on the commands a coding
task needs most: tests, builds, installs, Git.

The reviewer of [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
was planned to remove some of those cards with a second model. It does not change the picture: it
is opt-in, it would answer only one class, and it costs a model call per command.

On 2026-12-03 the maintainer ruled (D103): `auto` must work like its name. Given a task, the agent
decides, uses the tools it needs and finishes. The product must not be so cautious that it
contradicts the mode. The risks are shown when the person chooses `auto`, and the product records
that they accepted them. All of the work belongs to unit 9.

## Decision

**In `auto` the agent acts without a card on everything inside the project and the person's
ordinary development work. It still stops at a short, fixed list of hard stops. Before a person
first uses `auto`, and again whenever what `auto` does without asking widens, the product shows the
risks and records that the person accepted them. `ask`, `accept-edits` and `plan` keep their rules.**

### 1. What runs without a card in `auto`

- Every command, whatever its class (C1, C2, F or C3), and a delivered saved-result command, unless
  a hard stop of §2 applies. No grant, verify kind or write mark is consulted in `auto`. A command
  without a card runs unconfined, except a verify command where confinement is active (below).
- The file tools inside an authorised root: `write_file`, `edit_file`, and `make_directory`,
  `move_file` and `delete_file` whether or not undo covers the call (the transcript row says when
  it does not), and a delivered saved result.
- Network, OS and MCP tools, as D90 already decided.

**Confinement in `auto` (OD-U9-39).** Today no platform is qualified, so every command runs
unconfined. Where a profile is qualified and active (its self-test passed and the command's runtime
is verified, [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md),
[ADR-0175](0175-automatic-confinement-is-qualified-by-macos-profile.md)), a **verify command (class
C1)** with no hard stop runs inside it without a card: no network, and writes limited to the workspace
and a scratch folder. Every other command runs unconfined without a card, because confining a commit,
an install or a push would break the task `auto` was given. A verify command also runs unconfined
and without a card when confinement is unavailable, when its runtime is not verified, and when the
confined launch is refused before any process exists (nothing ran, so nothing is replayed; one
notice per chat says so). A confined run that fails returns its result to the model, with one fixed
line when ADR-0156's detection reads the failure as one the confinement may have caused. Nothing
asks and nothing is retried or re-run unconfined: the card of the escalation, the toolchain offer
and the reactive offer of ADR-0156 do not exist in `auto`, and their codes leave the closed set.
Outside `auto` confinement applies to nothing, as today. A test that needs the network fails
confined and the model reports it. This is the price of the narrower confinement the maintainer
chose; it is not counted as protection in the acceptance, because it covers only the commands
that happen to be verify commands.

**The file floors do not move.** A file tool still refuses a protected path and a target outside
every authorised root, the read floor still applies, and a write to an instruction path still asks.
A refusal returns to the model where ADR-0117 says it does; nothing asks. **Two rules that ADR-0154
counts as floors stop applying in `auto`:** C3's once-only rule and the saved-result rule. They
stay in `ask` and `accept-edits`, and in `auto` the hard stops take their place. ADR-0154's I-2
binds the reviewer to the floors that remain.

**Remember retires (OD-U9-38).** The project's remembered command grants pre-approve a command only
in `auto` today; `ask` and `accept-edits` only show them on the card. Once `auto` consults no grant,
nothing reads them. The Remember answer (`Ctrl+O`) is no longer offered in any mode, the grants file
is neither read nor written (it stays on disk), `/permissions` drops its Remembered section, and the
project write marks of ADR-0138 and the publication suspension of ADR-0160 go with them, together
with the failure they can raise when the grants store cannot begin a publication. The exact-argv
session answer and the verify kind stay in `ask` and `accept-edits`. `relavium permissions list`
and `revoke` stay for one release as read and delete housekeeping over the file that stays on disk,
and say that its entries no longer have an effect. The maintainer chose this over keeping Remember
for `ask` and `accept-edits` (OD-U9-38), which would have made the prompting modes skip cards.

### 2. The hard stops

A hard stop is a card in `auto`, answered **Allow once** only. No grant of any kind is consulted.
The list is closed and host-computed from the command line and the host's own facts, never from
model text. [command-permissions.md](../reference/cli/command-permissions.md#the-hard-stops) owns
the exact program and verb tables, and the definition of the project (every authorised root).

| Stop | What it catches | May the reviewer answer it? |
|---|---|---|
| `protected_path` (existing) | a command that names a secret or protected path | no |
| `instruction_file` (existing) | a file tool writing a file that instructs the agent | no |
| `stop_privilege` | administrator rights (`sudo` and its kin, Windows registry and task tools), ownership and capability changes (`chown`, `chgrp`, `setcap`) whatever their operands, and permission changes outside the project | no |
| `stop_remote` | a change outside this machine that others rely on: package publication and release tools, a Git push that forces, deletes or mirrors, an image push or a remote container engine, a command run on another machine (`ssh`, `mosh`), cluster changes, a cloud or hosting CLI's write verb (`aws`, `gcloud`, `az`, `heroku`, `vercel` and the others of the table: only the closed write-verb list stops; a write verb outside the list passes), a write through `gh`, a copy to another machine | yes, when on, unless the command is multi-stop or on the carve-out list of ADR-0158 |
| `stop_outside` | a delete, move, copy or write whose target is outside the project, a global package change (`npm -g`, `brew`, `cargo install`, `pipx`, `uv tool`), the removal of the project root or one of its ancestors, and machine-wide effects (`killall`, `pkill`, `kill -1` and `kill 0`, `git config --global` and `--system`, `npm config set`, `crontab`, `launchctl`, `systemctl`) | yes for the first three kinds, when on; **never** for the machine-wide effects, whose damage no typed sentence bounds |
| `stop_discard` | Git commands that throw away uncommitted work (`reset --hard`, `clean -f`, a `checkout` or `restore` of the working tree, `stash drop` and `stash clear`, `reflog expire`, `gc --prune`); a branch delete is not one (OD-U9-35: the commits stay in the reflog) | yes, when on |

The same commands already get a card in `ask` and `accept-edits`. There, the card's reason row
names the stop, because it is the most specific fact about the command.

**How a command is read.** Before the tables apply, the host unwraps by a closed grammar the forms
that only run another command: `NAME=value` prefixes, `env`, `nohup`, `nice`, `time`, `timeout`,
`stdbuf`, `command`, `exec`, `watch`, `busybox`, the package launchers (`npx`, `bunx`, `pnpx`,
`uvx`, `pnpm exec` and `dlx`, `yarn exec` and `dlx`, `npm exec`, `pipx run`, `uv run`, `bundle
exec`), `gradlew` and `mvnw`, and the inner program of `xargs` and of `find -exec`. The stop is the
innermost command's; `sudo` and `doas` stay `stop_privilege` whatever they wrap. Without this, one
`env` in front of `npm publish` would defeat every row, because a carrier no longer asks in `auto`.
Options are read as the programs read them (clusters, attached values, `=` values, the old `tar`
form, Git's unique long-option prefixes), and a program that stops on every verb but a few treats an
option it does not know before the verb as a stop. [command-permissions.md](../reference/cli/command-permissions.md#the-hard-stops)
owns the grammar and the vectors.

The checks read the command line and know a fixed list of programs and forms. A command that hides
one of these actions inside a shell string, a script or a package script, a wrapper the grammar
cannot finish, a program or form not in the tables, and a link inside the project that points
outside it are not caught. On Windows most file commands run through a shell, so the tables rarely
apply there. The disclosure says so, and the model is told to run commands directly (§4). A model
that runs `relavium -p --mode auto` as a command starts a child that refuses every stop; that
child is an ordinary command to the host (the unit plan's threat A6 names it).

### 3. The acceptance

- **What is shown.** A closed, versioned text: what `auto` does without asking, the hard stops,
  and what the person accepts. [command-permissions.md](../reference/cli/command-permissions.md#the-acceptance)
  owns the words. The person reads it to the end before the accept key is armed.
- **When.** Whenever the mode would become `auto`, or `auto` would be saved as the startup default,
  and the operator has not accepted the current version. The version and the hashes of the text and
  of the stop tables are pinned together. A change that widens what `auto` does without asking
  raises the version and asks everyone again; a change that only narrows does not.
- **Where.** In a chat, `Enter` on `auto` in `/mode` and a typed `/mode auto` open `Risks`, a child
  step of the `/mode` popup, in three frames: the text as a scrolling report that must be read to
  its end, a short confirmation line, and a result line. Saving `auto` as the startup default
  (`[s]` in a chat, `Enter` on the Home) runs `Risks` and then one confirmation in place of the
  existing one, and the one write there carries both keys. `Shift+Tab` skips `auto` until it is
  accepted and says where to accept it each time, because a key does not open a popup (ADR-0148
  §2). A configured `auto` start without the acceptance starts in `ask` with one notice, and
  another when an older version is stored. A one-shot `-p` run ignores a configured `auto`. Every
  other code path that can set `auto` passes the same check or is removed.
- **The answer.** `Ctrl+Y` on the short confirmation line, under the popup chord guard; it also
  names the rewrite of the config file that the save causes. `Esc` and every other key keep the
  current mode and write nothing.
- **Accepted.** The stored version is at least the current one, so two installed builds never
  overwrite each other's record. Absent, malformed or lower is not accepted.
- **The record.** One operator preference, `[preferences].auto_risks_accepted`, holding the
  accepted version, written by a closed setter through the global config writer. A repository file,
  an environment variable, a tool argument or a model can neither write nor imply it. One residual
  is named: a `--config` file the operator points at is read as the operator's own global
  configuration and can carry the key, as it can already carry the starting mode.
- **Withdrawal.** A `/settings` row that reads the text and whose only change is to remove the
  record. It takes effect on the next decision, not the next turn: the `auto` arm reads a live
  in-process value on every confirm call, which the withdrawing chat updates at once, and every
  other chat in `auto`, in this process or another, re-reads the record at the start of each turn
  and moves to `ask` with a notice when it is gone or unreadable. A command that was already running
  finishes, and the disclosure says so.
- **A backstop.** The turn policy takes the acceptance as a required input. `auto` without it
  degrades to `ask` whatever route asked for it.

### 4. What the model is told

In `auto` the mode sentence the model reads ([ADR-0149](0149-the-model-request-has-a-labelled-context-region.md))
says: the person chose to let you work without asking; decide ordinary details yourself and say
what you assumed; use `ask_user` only when you cannot continue without something only the person
knows; run commands directly rather than through a shell; and a few actions still ask the person
(administrator rights, secret files, the agent's instruction files, publishing or rewriting
remote history, changes outside the project, throwing away uncommitted work). In a one-shot run
the last part says those actions are refused, and the host tells the engine that no person can
answer. The model is shown no class, code or table (S9).

The built-in agent's prompt says today that every command needs the user's approval and that only
`auto` may remember commands. Those sentences change: they say what each mode asks for, and that
`auto` asks only before a few actions the user must approve. The changed prompt enters ADR-0149's
recognition list, so an older session still reads as built-in. A resumed older session keeps its
saved prompt; the per-turn `auto` paragraph reaches it all the same.

### 5. `auto` without a person

A one-shot `relavium chat -p` run may pass `--mode auto` when the operator has accepted the
current version, or, for automation with no operator at a terminal, when the invocation itself names
that version with `--accept-auto-risks <version>` (OD-U9-36). The flag is valid only with `-p`
and `--mode auto`, must equal the build's `AUTO_RISKS_VERSION` (a different number is a usage
error that prints the current text), is never written to any file, and acknowledges the text for
that one run only. It is the same kind of operator-supplied argument as `--config`: a script that
contains it is the operator's own trust decision, and a model-run command that contains it shows the
flag on its card in `ask` and `accept-edits`. The run prints one notice at its start. It runs the
governed tools as the interactive `auto` does. It differs in that a
hard stop, a protected-path command and an instruction-path write are refused with ADR-0117's
*unavailable* text naming the stop, which returns to the model, and in that `ask_user` and the
Notes tools stay hidden; no MCP server starts, as in every print run. Without the acceptance or the flag the
run exits with a usage error before any model request. A print run writes no acceptance. `agent
run`, workflows and `invoke_agent` children are unchanged.

### 6. The reviewer

The optional reviewer of ADR-0158 keeps its five principles, with I-2 as §1 states. Its domain
moves from C2 commands to the three reviewable hard stops of §2, in an interactive `auto` chat. It
may approve one when the person's own typed words asked for it; otherwise the card appears. It
stays off by default, and turning it on has its own disclosure (ADR-0158), not a line of this
acceptance. It is skipped while typed-ahead messages are queued, for a command that matches more
than one stop, and for the machine-wide effects.

### 7. What no longer ends or stalls a turn

Four outcomes end or stall a task today although the model could carry on. Read from the code on
2026-12-03:

- **A model's command that runs out of time ends the turn.** The default limit is 30 seconds and
  the ceiling 120. The timeout is a failure after the effect was admitted, which the registry makes
  fatal, so a slow test or install ends the task. From now on, on the chat surfaces and in every
  mode, the model receives the captured output and a fixed line with the limit, which also says that a command that never exits (a server, a watch mode)
  cannot run here. The effect journal still records the dispatch as ambiguous, because the command
  may have done part of its work; it is never retried or replayed. The first and second timeout in
  a row do not count against the turn's correction budget; the third does
  ([ADR-0131](0131-a-round-that-made-progress-resets-the-correction-budget.md)), so a loop that
  re-runs a server ends. The model's command carries no limit of its own: the operator's limit is
  the ceiling, and a repository agent's `timeout_ms` can only lower it. A workflow node still fails. The chat's limit becomes an operator preference with a larger default.
  [command-permissions.md](../reference/cli/command-permissions.md#what-no-longer-ends-a-turn) owns
  the bounds.
- **A model's command that cannot be started after its preparation ends the turn** the same way.
  It returns the same way, with its own fixed line.
- **A file tool's write to a credential or protected file named by its path ends the turn** (`.env`,
  `.npmrc` and the rest of the credential arm). A new first check of the path text, made before
  any resolution and only on the lexical views, returns a fixed refusal to the model for every file
  tool that writes, as the read side does since ADR-0117's amendment of 2026-12-01. The existing
  checks then run unchanged and stay fatal, including a refusal decided after resolution (a link
  into a credential store).
- **A nested instruction file that needs consent makes the turn wait** for the consent sheet. In
  `auto` the turn does not wait. The file is not loaded, one notice names it, and the sheet opens
  after the turn. The sheet at chat open is unchanged.

### 8. What does not change

`ask`, `accept-edits` and `plan`, except that Remember leaves them (§1) and a hard-stop card's reason
row names the stop; the file floors; undo; the approval card's chords, guards and dwell; the
consent sheets at session start (instruction files, MCP spawns, skills); the decision record's
table (an `auto` pass is a row with `scope = auto_pass`, as today); workflows and `invoke_agent`;
the allowlist grammar of ADR-0118 §3.

### Alternatives considered

- **Keep asking per command and wait for confinement.** Rejected: confinement is unavailable on
  every platform, and the mode would keep contradicting its name.
- **No hard stops at all.** Rejected: administrator rights, secrets, remote publication and
  deletion outside the project are the actions that no undo, no version control and no later
  look can repair. Six fixed stops cost few cards.
- **Make the reviewer the main mechanism.** Rejected: a model call per command adds cost and
  latency, and the published evidence for such reviewers is weak. Fixed rules come first; the
  reviewer stays optional for the reviewable stops.
- **Ask for the acceptance every time `auto` is chosen.** Rejected: a text shown every time stops
  being read.
- **One acceptance per project.** Rejected for now: the risks are the same in every project, and
  the disclosure says to use `auto` where the person trusts the code. It is the first change to
  consider if the counts show `auto` used in freshly cloned projects.
- **Store the acceptance in its own log file.** Rejected: the starting mode it gates is already a
  global preference, read in the same strict load, with a closed writer and a rewrite disclosure.
- **Keep Remember for `ask` and `accept-edits`.** Rejected by the maintainer (OD-U9-38, which
  reverses part of D78): it would make the prompting modes skip cards, which is what they exist
  not to do.
- **Leave wrappers and launchers as carriers.** Rejected: a carrier no longer asks in `auto`, so
  `env CI=1 npm publish` and `npx some-tool` would pass every table.
- **Confine every command in `auto` where confinement is active.** Rejected: a commit fails on the
  read-only `.git`, an install and a push need the network, and each failure would need a card or
  stop the task, which is the behaviour this decision removes.
- **Stop every cloud CLI on any verb.** Rejected by the maintainer (OD-U9-34): it would stop read
  commands such as `aws s3 ls`. The write-verb list is closed and a write verb outside it passes.
- **Give a one-shot run no way to accept.** Rejected by the maintainer (OD-U9-36): automation could
  never use `auto`. The flag is per run and names the version.
- **Make a timed-out command a successful result.** Rejected: the journal would record a command
  that may have done part of its work as complete, and a workflow node would stop failing.

## Consequences

### Positive

- `auto` finishes ordinary coding tasks without stopping: tests, builds, installs, Git commits
  and pushes, file operations.
- The person reads the risks once, in one place, before they are exposed to them.
- The other modes keep every card they have, so a person who wants to approve each step still
  can.
- A one-shot run can do work, not only read.
- A slow command, an unstartable command, a refused credential-file write and a nested instruction
  file no longer end or stall the task; the model learns what happened and carries on.
- Several reason codes, the `auto` grant rules and the remembered-grant machinery leave the product.

### Negative

- **A steered agent can do whatever a command can do with the person's account**, except the hard
  stops: read and send data, delete or overwrite project files, run project code, install
  packages, push commits. The disclosure says so. The person keeps `Esc`, the transcript row of
  every call (the program, and a verb where the classifier's tables know it, with its argument
  count; `/details` shows the whole call), undo for the agent's own file edits while undo is on, and
  version control.
- **A model-written note is saved at once in `auto`**, and an instruction file that drifts by a few
  lines loads again with a notice. Both are disclosed in the acceptance and in the long form.
- **The hard stops read the command line and know a fixed list.** A shell string, a script, a
  package script, a wrapper the grammar cannot finish, an unknown program or a link hides them. They catch a cooperative agent's
  mistakes, not an adversary; the disclosure says so.
- **A push runs without a card.** It is visible and can be reverted; force pushes and deletions
  stop. If the counts or the maintainer disagree, moving the plain push into `stop_remote` is one
  table row.
- **One acceptance covers every project**, including one cloned a minute ago. The disclosure
  says to use `auto` where the person trusts the code.
- **Command effects are not undone.** Undo covers the file tools, and only while it is on and the
  call was covered. The disclosure says to commit before a long run.
- **No limit on time or spend by default.** A command is stopped at the operator's limit and the
  third timeout in a row counts as a correction, but nothing else bounds a long task unless the
  person sets a turn limit or a cost cap.
- **A one-shot `auto` run is unattended.** It needs the operator's earlier acceptance or the
  per-run `--accept-auto-risks` flag, an explicit `--mode auto`, starts no MCP server and refuses
  every hard stop. The flag lets automation accept without the operator reading the text; the
  mismatch error prints it.
- **The cloud write-verb list misses a write it does not name**, and the plain `git branch -D`
  runs without a card. The disclosure says the checks know a fixed list.
- **Confinement, when active, can make a verify command fail for the network, the loopback or a
  tool cache, and the task goes on without an offer to run it unconfined.** The result tells the
  model, which reports it.
- **A longer command limit lets a hung command hold a turn longer.** `Esc` still stops it, and
  the operator chooses the limit.
- **A skipped nested instruction file leaves the model without that directory's guidance** for
  the rest of the turn; an approved nested source already applies only from the next turn. The
  notice tells the person.
- **Remember leaves the prompting modes** (OD-U9-38). A person who remembered a command in `ask`
  sees the card again; the card shows the session answer and, for a verify command, the kind.

## Verification

One unit (unit 9), rigor tier. Prove the `auto` matrix row by row, including each hard stop, its
reason code and its Once-only card, and that no grant is consulted for a stop. Prove that the
acceptance gates every route (the `/mode` list, a typed `/mode auto`, `[s]` and the Home's startup
default, a configured start, `Shift+Tab`, the settings flow's session choice, a one-shot run) and
the turn-policy backstop, that a widening change raises the version and asks again, and that
withdrawal moves the chat it was made from to `ask` at once and another chat in `auto` at its next
turn. Prove that a timed-out and an unstartable command return to the model on the chat surfaces,
stay ambiguous in the journal and are never retried, that a lexical protected-file write returns
to the model in every mode for every file tool that writes, and that a nested source needing
consent does not stall an `auto` turn. Prove that in `auto` only a verify command is given the `require` disposition, that every other command carries an explicit unconfined disposition (the host refuses one without), that no escalation or toolchain card exists, and that a refused confined launch runs unconfined with one notice. Prove that a stop is found through every wrapper and launcher of the grammar (a vector per form and
a mutation that drops the unwrapping), that `ssh`, a remote container engine and the machine-wide
effects stop, and that the third consecutive timeout counts as a correction. Prove that the flag admits a one-shot run only for the build's version, only with `-p` and `--mode auto`, and writes nothing. Prove that a print run writes no acceptance, that no
repository layer can set the preference, and that no card offers Remember and nothing reads the
grants file. Pin the disclosure text and the stop tables to their version, the model's `auto`
sentence through the built-in prompt recognition list, and the reason table. A separate security
sitting covers the hard-stop tables, the acceptance record, the one-shot surface, the registry
exception and the reviewer's new domain.

## Amendments — 2026-12-03 (unit 9, step 1 review)

- **§3 Withdrawal: the record is asked before every decision.** Every other chat in `auto`, in this process or another, asks the record again before each
  decision of a turn that is running, not only at the start of the next turn: the host answers it from a read that one `stat` confirms unchanged. A
  withdrawal made elsewhere therefore reaches a running turn at its next governed action, and an approval `auto` gave without showing a card is
  confirmed once more after a decision that took a while (a call being decided when the record went is decided again as `ask`). The chat then moves
  out of `auto` at once (footer, policy, Notes), not only at its next turn. A command already running finishes.
- **§3 A configured `auto` start without the acceptance** does not revoke the startup preference: the start becomes `auto` again once the acceptance is
  given, and the Home offers `review risks` for an unaccepted startup default of `auto`.
- **Residual named.** The config writer has no cross-process lock ([ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md)); another process's
  preference write that read the file just before a withdrawal can put the key back in the instant between its last check and its rename.

## MCP management amendment — 2026-12-07

[ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate) defines the conditional floor for newly attached network MCP tools on the built-in chat agent. The existing risk acceptance still governs current grants and cannot provide the future server-specific unattended decision. Before enabling the new capability, apply the accepted MVP-7/D90 policy and update the versioned risk disclosure. The one-shot MCP restriction remains in force.

## MVP-7 amendment — 2026-12-13

[ADR-0217](0217-bind-chat-network-access-to-the-reviewed-request.md) excludes newly usable authored HTTP from Auto and new Web and built-in network MCP grants from one-shot operation. Profile qualification remains separate.

> MVP-12 scope note · 2026-12-15. [ADR-0222](0222-inspect-delegated-work-and-recover-without-replay.md)
> narrows the planned [reuse of a live worker result](../roadmap/phases/mvp-12/recovery.md#4d--reuse-a-result-deliberately)
> to at most Ask for the turn initiated by that message. Plan remains Plan.
> Standing grants cannot replace the fresh decision. This does not change the current build.

> Amended 2026-12-22 by [ADR-0266](0266-separate-command-isolation-from-approval.md) for operator-selected stricter command isolation.
