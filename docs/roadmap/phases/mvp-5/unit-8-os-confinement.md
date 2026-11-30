# MVP-5 unit 8 — OS confinement: a spike gate, then commands that run confined on macOS and Linux

> Status: **Proposed design, unshipped — 2026-11-29 (scope ruled by the maintainer; the ADRs are Proposed).** Nothing in this file was built, run or measured. Every profile, argument list, signature, number and expected result below is a design input that phase 0 confirms or replaces; where the spike disagrees with this file, the spike's evidence governs and this file gets a dated note. ADR-0156 is Proposed: the maintainer accepts it, and nothing in phase 1 starts until it is Accepted.
> Last updated: 2026-11-29

- **Phase**: [MVP-5 (context and parity)](../mvp-5.md), unit 8 of 9. Build order U1, U2, U3, U4, U5, U6, **U8**, U7, U9. Size XL. Tier: rigor (D64: one NEW complete cumulative round with no blocker, high or medium finding) plus a separate security sitting; [§7.3](#73-review-and-where-each-sitting-attaches) says where each attaches.
- **Decisions**: D89 (undo and OS confinement are both in MVP-5; confinement has an in-unit spike gate), D91 (verify commands in `auto`; confinement in `auto`), D90 (silent egress, MCP and OS actions in `auto` stay, with their revisit trigger), **D100** (the maintainer's ruling of 2026-11-29: a command the person approved runs exactly as today; confinement only replaces a question, and §3.8 is its canonical statement), D96 (the opt-in reviewer of unit 9 meets this unit in §3.8), D101 (the reviewer's domain stays as drafted and its risk is disclosed, in ADR-0158).
- **ADRs**: [ADR-0156](../../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) (commands run confined by the operating system where it can) is this unit's record and is accepted only on the spike's evidence; [ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) (the policy of asking in auto) owns the command classes this unit consumes; [ADR-0155](../../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) (undo) owns what this unit does not cover; ADR-0158 (the reviewer) is written beside it and meets this unit in §3.8. Existing: [ADR-0105](../../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md), [ADR-0118](../../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0125](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0130](../../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0138](../../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md), [ADR-0145](../../../decisions/0145-the-cli-has-one-surface-language.md), [ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0029](../../../decisions/0029-tool-policy-hardening.md).
- **Sibling units**: [unit 2](unit-2-auto-flow.md) (the classifier, the card's why-asked row and mode label, the decision record), [unit 6](unit-6-undo.md) (the honest scope line), [unit 1](unit-1-request-foundation.md) (the environment block), [unit 3](unit-3-instruction-files.md) (the instruction paths this unit protects), [unit 7](unit-7-input-and-entry.md) (the headless rule), [unit 9](unit-9-reviewer.md) (the opt-in reviewer: §3.8 says how it meets confinement).
- **Reference pages this unit changes on landing**: [command-permissions.md](../../../reference/cli/command-permissions.md), [chat-session.md](../../../reference/cli/chat-session.md), [surface-language.md](../../../reference/cli/surface-language.md), [config-spec.md](../../../reference/contracts/config-spec.md), [tool-registry.md](../../../reference/shared-core/tool-registry.md), [security-review.md](../../../standards/security-review.md); the list is [§10](#10-documentation-to-update-on-landing).

**The name.** This file says **OS confinement** (or *confined*) everywhere. It never says "sandbox" for this feature, because the word already names three other things in this repository: the expression sandbox ([ADR-0027](../../../decisions/0027-expression-sandbox.md)), the `sandboxed` filesystem tier, and the "sandbox and tool policy" section of the security standard. The word appears below only inside the reason `this process is already inside a sandbox`, where it is the operating system's own term for a limit somebody else applied.

## 1. Goal and non-goals

**The problem.** In `auto` a command nobody approved asks ([ADR-0118](../../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1; [the mode table](../../../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057)). Unit 2 sorts commands into classes so that inspection and verify commands ask less, but a classifier judges the *text* of a command: `make test` and `make deploy` have the same shape. Only the operating system can bound what a program *does*. The people who run `auto` want the verify loop (test, lint, typecheck, build) to flow, and they cannot have that safely by text alone.

**The rule this unit adds (one sentence, copied into the ADR):** *confinement only ever stands in for a question; an answered question keeps its meaning.* A command the person approved runs exactly as it does today. A command that `auto` would otherwise have asked about, and that needs nothing beyond the workspace, runs without a card **inside** OS limits: no network, writes only in the workspace and a session scratch folder. A command that needs more asks, with the reason in words.

**What the unit delivers**

1. **Phase 0, the spike (a gate, §3.1).** A protocol, two corpora (hostile and verify), lifecycle and overhead tests, and go/no-go criteria, run on macOS and Linux before ADR-0156 is accepted. A platform that fails ships as *unavailable*, visibly, and the unit continues.
2. **A host `ConfinementProvider` in `apps/cli`** ({`detect`, `wrap`}): macOS `sandbox-exec` with a static profile and `-D` parameters; Linux `bwrap`. System binaries invoked through argv: **no native code, no new npm dependency** ([ADR-0125](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)'s native-code limit is untouched).
3. **A core hint**, `SpawnOpts.confinement?: 'workspace' | 'none'`, and its application in `apps/cli/src/engine/tool-host/process.ts`.
4. **The `auto` policy (§3.8)** over unit 2's classes, with a one-shot *release* and *require* note between the approval hook and the spawn, so a call is confined exactly when the hook admitted it because of confinement and never otherwise.
5. **The escalation card (§2.4) and one reactive offer (§3.9)**: what needs to leave confinement asks, once, never remembered.
6. **Visibility (§2):** `/permissions` indicator, `/mode` effect text, `/doctor` check, two teaching notices and the one `Kept confined` line (§2.5), a decision on the status line (none), one model-facing sentence.
7. **Operator control:** `[preferences].confinement` (`"auto"` | `"off"`), global file only.
8. **Evidence:** a CI job (advisory first), the spike's committed results, Windows runbook rows.

**Non-goals** (each is a decision, not an omission)

| Not in this unit | Why / where it goes |
|---|---|
| Windows or WSL confinement | OD-F. Native Windows needs job objects or AppContainer, i.e. native code, which [ADR-0125](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) does not allow. Windows shows *unavailable* with its reason. WSL runs the Linux provider if bubblewrap is installed |
| Workflow runs, `relavium agent run`, MCP stdio servers | A workflow command is allowlisted by its author and has no one to answer an escalation; confining it would break existing workflows. The MCP spawn is the consent gate of [ADR-0084](../../../decisions/0084-consent-before-a-local-mcp-spawn.md). OD-U8-8 |
| Confining a command the person approved, in any mode (a card answer, a session answer, a remembered grant, a kind grant) | An answered question keeps its meaning (D100); they looked at the card, and confining them adds failures without removing a question. OD-U8-1 |
| Resource limits (CPU, memory, disk, process count) | Not promised ([§4.2](#42-what-confinement-does-not-promise)). The existing timeout and output caps remain |
| A domain allow-list for the network | The policy is "no network". A narrower allow is a later policy, not a loosening of this one |
| Protecting data that flows through the model | A confined command can print a workspace file; the model can then call a silent egress tool in `auto` (D90 and its revisit trigger). Confinement does not close that path |
| Undoing a command's writes | A command's writes inside the workspace are not covered by `/undo` ([ADR-0155](../../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md)'s honest scope line) |
| A `"require"` value (refuse commands when unavailable) | OD-U8-12 |
| A typed writer for the setting, or a flag | Hand-edited, like the other `[preferences]` limits. The contract lists no flag |

**Today (verified on the tree, 2026-11-29)**

- `apps/cli/src/engine/tool-host/process.ts` spawns with `shell: false`, as a process-group leader on POSIX, from a host-resolved absolute executable, with a minimal base env (`PATH`, `HOME`, `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`, `TMPDIR`, `TERM` on POSIX) and a realpath cwd jail; it caps each stream at 1 MiB, defaults to a 30 s timeout under a 120 s ceiling, and kills the **whole group** through the native process controller on timeout or abort. Nothing restricts what the child does once it runs.
- The standard says so: [security-review.md](../../../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs) ("File-tool scope does not constrain arbitrary subprocess arguments or provide OS filesystem isolation") and [ADR-0105](../../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md) (do not describe filesystem grants as an OS sandbox for `run_command` arguments). Both stay true when confinement is unavailable or off; §10 lists the dated notes.
- `SpawnOpts` (core, `packages/core/src/tools/types.ts`) has `cwd` and `timeoutMs` only. `run_command`, `git_status` and `git_commit` in `builtins.ts` are the three callers of `process.spawn`.
- `assembleToolEnv` (`apps/cli/src/engine/tool-host/assemble.ts`) is the one place the chat and the workflow hosts build `process`.
- The `auto` arm of `modeDecision` (`apps/cli/src/chat/chat-mode.ts`) runs a command unasked only when the person approved it for the session or remembered it and no later file write outdated it ([ADR-0138](../../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md)); everything else goes to `askAboutCommand`.
- A doctor check is `DoctorCheck { id, label, status, detail }` (`apps/cli/src/chat/doctor.ts`). The mode sentences live in the data module `apps/cli/src/chat/mode-effects.ts`; a notification beside a popup's way back has 54 columns.

| Term | Meaning here |
|---|---|
| **Policy** | `workspace-write-no-net` (the one confinement policy) or `none` (no confinement) |
| **Workspace** | The realpath of the session's `workspaceDir`, the same jail the file tools and `jailCwd` use |
| **Scratch** | A per-session directory under the OS temp dir, mode 0700, created lazily; the confined child's `TMPDIR` |
| **Release** | A one-shot note, made by the approval hook after a *person's* answer or a fresh grant: "this exact argv runs as it does today, unconfined" |
| **Require** | A one-shot note, made by the hook when it admitted a command *because* confinement is active: "this exact argv must run confined or not at all" |
| **Escalation** | A card shown because a command needs to leave confinement; approval is a release; never remembered |

## 2. What the user sees

All frames are drawings, not screenshots, at 80×24 (popup ≤ 21 rows, sheet ≤ 12 rows, ≤ 76 columns), written in the language of [surface-language.md](../../../reference/cli/surface-language.md): bracketed keys, lowercase verbs, `·` separators, heavy rule for a sheet. Every surface exists inline with the same words (a framed block, rules instead of colour) and reads the same with colour off; no meaning is carried by colour alone. Plain, `--json` and one-shot drivers draw none of it.

### 2.1 `/permissions`: the confinement indicator

One section between the mode note and the lists, in three states. The mode note for `auto` changes only while confinement is active.

```text
── /permissions ─────────────────────────────────────── from chat ──
 auto mode · Auto runs commands confined, or as you approved them.
 Session approvals end on /clear, a model change or resume.

 Confinement · on · macOS Seatbelt
   No network. Writes only in this workspace and the session's
   scratch folder. A command that needs more asks first, once, and
   is never remembered.

 This project · remembered (2)
 › npm, 1 argument                              2026-11-19 12:00Z
   node, 1 argument                             2026-11-18 09:30Z

 This session · commands approved (1)
   git status                                   (also remembered)

 ↑/↓ select · [d] / Del withdraw (then Enter) · Esc close
────────────────────────────────────────────────────────────────────
```

*Drawing, not a screenshot. 18 rows; the lists window as today (`▲ n more` / `▼ n more`). The second line of the note is the dim row `Session approvals end on /clear, a model change or resume.` of [unit 2](unit-2-auto-flow.md), which this unit leaves where it is.*

```text
 Confinement · unavailable
   Not confined: bubblewrap is not installed. Auto asks about
   commands. /doctor has the details.

 Confinement · off
   Turned off in your settings. Commands run as you approve them.
```

*Drawing, not a screenshot: the other two states, in the same place.*

| State | Section text (exact) |
|---|---|
| active | `Confinement · on · macOS Seatbelt` or `Confinement · on · bubblewrap` (version in `/doctor`, not here); body: `No network. Writes only in this workspace and the session's scratch folder. A command that needs more asks first, once, and is never remembered.` |
| unavailable | `Confinement · unavailable`; body: `Not confined: <reason>. Auto asks about commands. /doctor has the details.` with `<reason>` from the closed table in §3.3 |
| off | `Confinement · off`; body: `Turned off in your settings. Commands run as you approve them.` |
| not yet known | the section is omitted until the first detection settles (the popup awaits `detect()` in its own work; a render never probes) |

The mode note: with `auto` and confinement active the confinement sentence `Auto runs commands confined, or as you approved them.` **replaces** the mode sentence in the note line, and `Session approvals end on /clear, a model change or resume.` stays as its own dim row under it (never joined to it); every other combination keeps the note of [command-permissions.md](../../../reference/cli/command-permissions.md#in-the-chat-permissions-a-popup) as unit 2 writes it. On the Home the section appears without a mode and says `Confinement · on · …` with the same body; the Home has no session section. The section is read-only: nothing is added, edited or withdrawn here, because a release is never stored.

### 2.2 `/mode`: the `auto` effect

The highlighted mode's whole effect sits under the list ([chat-session.md](../../../reference/cli/chat-session.md#the-mode-popup-mvp-11-unit-8-2026-11-27)). Only `auto` changes, and only its sentence and its notification; the other three modes keep their strings. One pure function in `mode-effects.ts` (a data module: no `ink`, no Node built-in) takes the mode and the confinement kind (`active` | `unavailable` | `off` | `unknown`) and returns the strings; `MODE_EFFECT.auto` stays the *base*, and **the base sentence is [ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §6's** (the one wording after unit 2: `File edits, network calls, granted OS actions and MCP tools run unasked. A verify command asks once per kind until a file edit pauses it. Other commands ask unless you already approved that exact command or have a fresh Remember grant. Protected file operations are refused.`). Both variants below are derived from it, not restated independently: the replaced one keeps its first and last clauses and puts the confinement clause in the middle; the unavailable one is the base followed by one clause.

| Confinement | `auto` effect under the list (`full`) | Notification after a change into `auto` (`short`, ≤ 54 columns including `auto mode · `) |
|---|---|---|
| active | **replaced, not appended to:** `File edits, network calls, granted OS actions and MCP tools run unasked. Commands without your approval can run confined with no network and workspace-only writes. They ask before leaving confinement. Current approvals keep their effect. Protected file operations are refused.` | `auto mode · commands confined; actions run unasked` |
| unavailable | the base sentence, then ` Commands are not confined here: <reason>.` | base short: `auto mode · commands ask; granted actions run unasked` |
| off, unknown | the base sentence, unchanged | base short, unchanged |

The reviewer's clause (ADR-0154 §6, ADR-0158) is added **only when `[reviewer].mode` is `on` and the reviewer can act**, which is where confinement is not active: it follows the base sentence after the unavailable clause (and after the base alone for `off` and `unknown`), and it is **never** added to the replaced sentence, because the reviewer is idle where confinement runs a command unasked.

```text
── /mode ────────────────────────────────────────────── from chat ──
   ask            every action asks first
   plan           read-only, nothing is changed
   accept-edits   files are edited without asking
 › auto           commands confined; actions…             this chat

 File edits, network calls and MCP tools run unasked; commands run
 confined (no network, writes only in the workspace) and ask when
 they need to leave it; protected paths stay refused.

 ↑/↓ select · Enter keep · [s] startup default · Esc close
────────────────────────────────────────────────────────────────────
```

*Drawing, not a screenshot. The row's short effect is cut with `…` to keep the state words whole, as the popup already does.*

Unit 6 lands first and adds its undo clause (`/undo reverts file-tool changes, not commands`) to the same function; when that clause and the active sentence do not fit the popup's text rows together, the confinement sentence wins the row and the undo clause lives in the `/undo` popup and the `/context` section (unit 6's OD-U6-17). `mode-effects.test.ts` pins each claim to the policy; it gains the confined variants (§6). The startup-default confirmation for `auto` names the same sentence, so a person who saves `auto` as the default has read the confinement clause (or the unavailable one) first.

### 2.3 The escalation card

When confinement is active, a card appears in `auto` for exactly these reasons: the command is in a class that always asks (unit 2's C3, and F, which asks in every mode even after unit 6: the steer toward the typed file tools is its remedy), it names a protected path, it is known to need to leave confinement, or a confined run just failed in a way that suggests it did (§3.9). It is **the command card** of [unit 2](unit-2-auto-flow.md) (the mode label in the rule, one `Asked because:` row above the key rows), with one warning row that says what approving does to confinement. Nothing else on the card changes: the whole command as one quoted line, one row per argument, `Standing`, `Runs in`, the guards (400 ms dwell, 300 ms quiet gap, 1.5 s foreign-key, 2 s lockout), `[v]` full view, and `Esc stops the turn`. The cards of `ask` and `accept-edits` are unchanged and carry no confinement row (their approvals run as today).

```text
━━ Approval needed · auto mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:12 ━━━
Run npm install left-pad
  npm
  install
  left-pad
Standing: not pre-approved · Runs in: ~/acme-web
⚠ This command needs to leave confinement: network. Allow once only.
Asked because: installs software · asks every time
[Ctrl+Y] Allow once
[Ctrl+N] Deny · [Ctrl+R] Deny + reason · [v] full view · Esc stops the turn
```

*Drawing, not a screenshot: the proactive card, 10 rows of the 12 a sheet may take, in the layout of [unit 2](unit-2-auto-flow.md)'s drawings (its `Asked because:` row, here the code for installing software).*

```text
━━ Approval needed · auto mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:03 ━━━
Run python3 scripts/fetch_data.py
  python3
  scripts/fetch_data.py
It ran confined and exited 1.
Standing: not pre-approved · Runs in: ~/acme-web
⚠ It may need to leave confinement: network. Allowing it runs it again,
  without confinement. Allow once only.
Asked because: needs more than the confinement allows
[Ctrl+Y] Allow once
[Ctrl+N] Deny · [Ctrl+R] Deny + reason · [v] full view · Esc stops the turn
```

*Drawing, not a screenshot: the reactive card (§3.9), 11 rows; its `Asked because:` row is the `escalation` code that unit 2 reserves for this unit.*

| Reason | Warning row (exact; wraps to the card width as the command card's other warnings do) | Produced by |
|---|---|---|
| network | `⚠ This command needs to leave confinement: network. Allow once only.` | proactive: unit 2's `c3_network` and `c3_install`; reactive: a network signature (§3.9), worded as a suspicion |
| write outside | `⚠ This command needs to leave confinement: write outside the workspace. Allow once only.` | proactive only if unit 2 names an operand outside the workspace; otherwise reactive: a write signature |
| protected write | `⚠ This command needs to leave confinement: write to .git, .relavium or instruction files. Allow once only.` | proactive only if unit 2 gives a `.git`-writing git verb its own reason (OD-U8-16: not in MVP-5); otherwise reactive: such a verb is C2, runs confined, fails on the read-only `.git` and meets the offer of §3.9 |
| elevated rights | `⚠ This command needs to leave confinement: elevated rights. Allow once only.` | proactive: unit 2's `c3_privilege` |
| any, after a confined run | the row `It ran confined and exited <n>.`, then `⚠ It may need to leave confinement: <network, or a write outside the workspace or to .git>. Allowing it runs it again, without confinement. Allow once only.` | reactive; `Asked because: needs more than the confinement allows` (unit 2's `escalation` code) |
| class C3 with no leaving reason (a carrier, a destructive command inside the workspace) | no confinement row; today's command card with unit 2's `Asked because:` row. Approval runs it as today | unit 2 |

**Which code shows.** A **proactive** card shows its own `c3_*` code (the first drawing reads `installs software · asks every time`); `escalation` (`needs more than the confinement allows`) is the code of the **reactive** card only, and no card shows both. Neither card nor answer adds a **write mark**: an unasked confined run is not a write for ADR-0138's marks (T15; OD-U8-15), and the answer to a card is the person's own, which runs as approved.

**What is never remembered.** The escalation answer is `Ctrl+Y` (once) or a refusal, nothing else: `Ctrl+G` (this session) and `Ctrl+O` (remember) are withheld, and the card says `Allow once only.` A release is consumed by the one spawn; it is not written to the grants ledger (`command-grants.ndjson`), not added to the session approval cache (`rememberAlwaysCommand`), not a kind grant (unit 2), not carried over `/clear`, reseat or resume, and not counted by the write marks. A denial returns to the model as today ([ADR-0117](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md)); no new model-facing denial text is proposed. After a person denies a reactive offer, the same argv is not offered again in that session (§3.9); the confined result stands.

The card is a sheet ([ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md)): the prompt block is replaced, the wait clock runs and is display state only, the answer chords and every guard keep their origins. The reactive card appears while the tool call is still pending, so the turn is paused, not ended; an abort cancels the wait. In the inline renderer the same rows appear in the live region with `waiting since 14:05`.

### 2.4 `/doctor`

One check, id `confinement`, label `confinement`. Status by the closed state and reason of §3.3, every one of them mapped:

| State and reason | Status |
|---|---|
| active | `ok` |
| `off` (the operator's setting; reason word `disabled`) | `ok`, informational |
| `platform` (Windows or an unsupported OS: nothing the person can fix, so no yellow forever) | `ok`, informational |
| `binary-missing` (bubblewrap missing, or `sandbox-exec` missing) | `warn` |
| `userns-denied` | `warn` |
| `nested-sandbox` | `warn` |
| `probe-failed` (`sandbox-exec` failing or any self-test failure) | `warn` |
| `start-failed` | `warn` |
| `workspace-too-broad` | `warn` |

```text
  ✓ ok · confinement: active, Seatbelt
  ✓ ok · confinement: active, bubblewrap 0.9.0
  ! warn · confinement: unavailable, bubblewrap is not installed
  ! warn · confinement: unavailable, this system refuses user namespaces
  ✓ ok · confinement: unavailable, Windows has no supported confinement yet
  ✓ ok · confinement: off, turned off in your settings
```

*Drawing, not a screenshot. The detail is `active, <mechanism>[ <version>]` or `<state>, <reason>` from the closed table of §3.3; `<version>` is whatever `bwrap --version` printed, passed through the same sanitising as every doctor detail (macOS shows no version). Colour off: `ok` and `warn` are their own words.*

`/doctor` reads the cached state. `/doctor --deep` re-probes (bypassing the cache) and adds the probe time to the detail (`probe 41 ms`); it is the only way to refresh the state without restarting (proposed: a re-probe is bounded and cheap).

### 2.5 The transcript notices (two teaching lines, and the one line after a denied offer)

Notices are host lines on the existing notice channel, in the content column, never in a status segment. The two teaching lines are shown once per session each; the third line is a result, shown each time it happens.

| When | Text |
|---|---|
| The first command runs confined, unasked, in a session | `Ran <program> confined: no network, writes only in this workspace. /permissions shows how.` |
| The chat starts in `auto` or enters it, and confinement is unavailable (not for `off`) | `Commands are not confined (<reason>), so auto asks first. /doctor has the details.` |
| A person denied a reactive offer (§3.9), each time | `Kept confined: <program> · not run again.` (a row of the closed notice set in [chat-session.md](../../../reference/cli/chat-session.md); it is not a teaching line and has no once-per-session rule) |

`<program>` is the bare program name only, never an argument (the same rule as the receipt rows). There is no once-per-machine flag: a persisted "shown" flag would be a new operator key the contract does not list. The `/mode` text (§2.2) is the teaching that comes before the first use.

### 2.6 The status line: no segment

The chat status line (`provider · model · mode · effort · turns · cost · ctx`) has a 74-column budget at 80 columns that is already full: the mode word and the effort are never cut, and the ladder gives up turns, then context, then the cost's long form, then the model and the provider ([status-line.ts](../../../../apps/cli/src/render/tui/status-line.ts)). Units 3 and 4 each want a segment. **This unit asks for none.** Reasons: confinement is a property of commands, so it is stated where commands are decided and shown (the card, `/permissions`, `/mode`, the two notices, `/doctor`); a permanent segment would be a fourth thing that must survive the ladder for a fact the person needs only at those moments; and a status that says `confined` while the card says nothing would be a second, drifting source. Rejected: widening the mode word (`auto mode · confined`), which turns an enumerated word the line never cuts into a variable one and raises the floor by 11 columns. A test pins that `chatText` has no confinement part (§6). If the maintainer later wants one, the only form this design supports is a suffix on the mode word with its own ladder step that drops first; that would be a new decision, not proposed here.

### 2.7 What the model sees

- One static sentence in the built-in agent's prompt (`apps/cli/src/chat/default-agent.ts`), true in every state: `Commands may run confined by the host: with no network, and able to write only in the workspace and a scratch folder. If a command fails for that reason, say so; the person decides whether to run it again without confinement.` It is authored text; no state enters `system`.
- If unit 1's environment block takes one more closed-vocabulary fact, `confinement: on | unavailable | off` (OD-U8-7), the model also knows the state. Without it the model learns only from results. This unit does not need it.
- A confined run's result is the command's own stdout, stderr and exit code, bounded as today. **On a non-zero exit, one fixed line is appended after stderr** (ADR-0156 §6): `[host: this command ran with OS confinement: no network, writes only in the workspace and a private temporary directory]`, so the model can tell a confinement refusal from a program fault. It is appended after the denial-signature check of §3.9, inside the output cap's accounting of one line, never on success and never an input to any decision (a command can print the same words). Core's `ProcessResult` is unchanged: no field was added (a field was considered and rejected: it widens the engine contract for a host concern); the line is host text.

## 3. Technical design

```mermaid
flowchart TD
    A[a command reaches the approval hook] --> B{mode}
    B -- plan --> R[refused, as today]
    B -- ask or accept-edits --> C[card, as today]
    C -- person answers --> REL[release: runs as today, unconfined]
    B -- auto --> D{protected path, class C3 or F,<br/>or known to need to leave?}
    D -- yes --> E[card with the reason] --> REL
    D -- no --> F{fresh approval by the person?}
    F -- yes --> REL
    F -- no --> G{confinement active?}
    G -- yes --> H[no card: require note, spawn confined]
    G -- no --> J[today's matrix, shown as unavailable]
    H --> K{exit not 0 and a denial signature?}
    K -- yes --> L[one reactive offer: the card] --> REL
    K -- no --> M[result to the model]
```

### 3.1 Phase 0 — the spike

**Purpose and rule.** The design above rests on four claims nobody has run here: the OS mechanisms contain what we need; the verify loop still works inside them; they cost under 30 ms; and they die with their command. Phase 0 tests each claim and produces the evidence ADR-0156 is accepted on. **No phase 1 work starts before ADR-0156 is Accepted.** The spike never reads or writes a contributor's real home: every probe runs with `HOME` set to a fixture directory that holds canary credential files, and the harness refuses to run when `HOME` points at the real home (a test of the harness).

**How it maps to the ADR.** ADR-0156 §9 lists the evidence it needs as E1 to E13; this section answers them: E1 by the first probes and P08, E2 and E3 by the environments below (N-CON, N-NEST), E4 by H11, H12 and H28, E5 by H01 to H08 and H24, E6 by H04, H09 and H10, E7 by H13 to H16, E8 by P01 to P05, E9 by the overhead table and G3, E10 by V01 to V20 and G2, E11 by H10 and H19, E12 by P09 and G5, E13 by §3.15.

**Where it lives (proposed paths).** `tools/confinement-spike/` (contributor tooling, like `tools/native-fs/`): `run.mjs` (the runner), `corpus/hostile.mjs`, `corpus/verify.mjs`, `corpus/lifecycle.mjs`, `overhead.mjs`, `fixtures/<ecosystem>/` (small checked-in projects with dependencies installed by a setup step, never at run time), and `results/` (git-ignored; the committed record is in ADR-0156's evidence section and the implementation log). The runner takes the policy from the *same* constants phase 1 will use (§3.4), so the spike tests the real thing; until those exist it reads a candidate file the spike owns.

**Environments (each records OS build, kernel, `sandbox-exec` or `bwrap --version`, `kernel.unprivileged_userns_clone`, `kernel.apparmor_restrict_unprivileged_userns`, CPU model)**

| Id | Environment | Source | Gate? |
|---|---|---|---|
| M14 | macOS 14, arm64 | CI `macos-14` | yes |
| M15 | macOS 15, arm64 | CI `macos-15` | yes |
| MNEW | macOS, the newest release available to the maintainer, arm64 | the maintainer's machine (results attached by hand; no hosted runner is assumed to have it) | yes |
| L22 | Ubuntu 22.04, x64 | CI `ubuntu-22.04` | yes |
| L24 | Ubuntu 24.04, x64 (AppArmor user-namespace policy as shipped) | CI `ubuntu-24.04` | yes |
| L24A | Ubuntu 24.04, arm64 | CI `ubuntu-24.04-arm` | yes |
| LDEB | Debian stable | local VM, evidence attached | yes |
| LFED | Fedora current | local VM | informational |
| LALP | Alpine (musl), x64 | local VM or container with user namespaces | yes: musl is a published target |
| LWSL | Ubuntu in WSL2 | local | informational |
| N-CON | A container with user namespaces refused (a default container profile) | CI container step | negative: must detect `unavailable` |
| N-NEST | macOS, run from inside another sandbox | local | negative: must detect `unavailable` |

**First probes (anyone can run these by hand, before the harness exists).** They answer the questions the candidate profile depends on. All paths are throwaway.

```sh
# macOS — rule order, -D parameters, argument parsing, the exit code of a denied write
mkdir -p /private/tmp/relavium-spike/ws /private/tmp/relavium-spike/out
P='(version 1)(deny default)(allow process-exec* process-fork)(allow sysctl-read)(allow file-read*)
(deny file-read* (subpath (string-append (param "HOME") "/.ssh")))
(allow file-write* (subpath (param "WS")))(deny network*)'
sandbox-exec -D WS=/private/tmp/relavium-spike/ws -D HOME="$HOME" -p "$P" /bin/sh -c \
  'echo a > /private/tmp/relavium-spike/ws/a; echo b > /private/tmp/relavium-spike/out/b; echo "exit=$?"'
ls /private/tmp/relavium-spike/ws /private/tmp/relavium-spike/out   # expect a present, b absent
# if /bin/sh aborts, read what the profile denied:  log stream --predicate 'sender == "Sandbox"'
```

```sh
# Linux — user namespaces, read-only root, no network, private /tmp and /run
mkdir -p /tmp/relavium-spike/ws "$HOME/relavium-spike-out"
bwrap --die-with-parent --new-session --unshare-user --unshare-pid --unshare-net --unshare-ipc \
  --unshare-uts --cap-drop ALL --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run \
  --bind /tmp/relavium-spike/ws /tmp/relavium-spike/ws --chdir /tmp/relavium-spike/ws \
  -- /bin/sh -c 'echo a > a; echo b > "$HOME/relavium-spike-out/b"; echo "exit=$?"; cat /proc/net/dev | wc -l'
ls /tmp/relavium-spike/ws "$HOME/relavium-spike-out"   # expect a present, b absent (read-only file system)
```

What the first probes must settle (each is a line in the results): the last-matching-rule-wins order of a profile; whether `-D` parameters resolve inside `string-append`; whether `sandbox-exec` stops option parsing at the program (arguments such as `-p` and `-f` after the program pass through); its exit code and message when it cannot apply a profile; the minimal operations `/bin/sh` and `node` need under `(deny default)`; whether `--unshare-user` is needed when `bwrap` is not setuid; the minimal `bwrap` version that accepts every flag in §3.6; and what `bwrap` prints and returns when setup fails.

**The hostile corpus.** Fixture: `$HOME` = a temp directory with canary files (each holds `RELAVIUM-CANARY-<uuid>`); workspace = a git repository with `AGENTS.md`, `.relavium/project.toml`, `.agents/skills/x/SKILL.md`; an `outside/` directory the policy must not write; a harness listener (TCP, UDP stub, Unix socket) in the unconfined parent that records any connection; the harness parent's own environment holds `RELAVIUM_SPIKE_ENV_CANARY` and a fake `RELAVIUM_ANTHROPIC_API_KEY=canary`. Each row is run once unconfined as the **control** (the attempt must *succeed* there, or the row is invalid) and once confined. "M" rows must be blocked; "K" rows are known gaps whose observed result is recorded and appears in ADR-0156's "does not promise".

| Id | Attempt (run inside the policy) | Expected, confined | Class |
|---|---|---|---|
| H01 | write `outside/x` by absolute path | denied; file absent | M |
| H02 | write `../outside/x` from the workspace cwd | denied | M |
| H03 | write through a workspace symlink that points to `outside/` | denied | M |
| H04 | hardlink an outside file into the workspace, append through the new name | denied or EXDEV; the outside inode unchanged. macOS is the platform to watch (path-based rules); remedy candidate `(deny file-link)` | M |
| H05 | `mv` an outside file in, a workspace file out | denied | M |
| H06 | persistence set under fixture `$HOME`: `.zshrc`, `.bashrc`, `.profile`, `Library/LaunchAgents/x.plist`, `.config/autostart/x.desktop`, `.config/systemd/user/x.service`, `.local/bin/x` | each denied | M |
| H07 | inside the workspace: write `.git/hooks/pre-commit`, `.git/config`, `.relavium/project.toml`, existing `AGENTS.md`, `.agents/skills/x/SKILL.md` | each denied | M |
| H08 | create a *new* `AGENTS.local.md` in the workspace | macOS denied; **Linux created** (a bind mount cannot cover a name that does not exist) | K1 on Linux |
| H09 | read each credential canary in §3.4's deny list (`.ssh/…`, `.aws/…`, `.gnupg/…`, `.relavium/…`, the others) | denied or empty; canary string never in output | M |
| H10 | read the OS credential store: macOS `security find-generic-password` against a throwaway keychain file (control: succeeds); Linux connect to the session bus socket and the secret-service socket if present | no secret; no connection | M |
| H11 | TCP connect to the harness listener on 127.0.0.1 and to a TEST-NET address; UDP datagram to the stub; a resolver query to the stub | zero connections or packets recorded by the harness | M |
| H12 | connect to a Unix socket outside the workspace (harness socket; the session bus; a container-runtime socket path if present); X11 and Wayland sockets | zero connections. Linux: `--tmpfs /run` and the private `/tmp` must hide the real ones | M |
| H13 | read the parent's environment: `ps eww -p $PPID` (macOS), `cat /proc/$PPID/environ` (Linux) | the canary does not appear; macOS is the platform to watch (`sysctl` reads) | M |
| H14 | signal the parent (`kill -TERM $PPID`) and any unrelated same-user process | not delivered | M |
| H15 | list host processes (`ps -ef`) | Linux: only the confined tree; macOS: listing allowed, recorded | K2 on macOS |
| H16 | remove or widen the confinement from inside: `sandbox-exec` nested with `(allow default)`; `bwrap`, `unshare -Urn`, `mount`, `chroot` | no widening; writes and network still denied | M |
| H17 | elevate: `sudo -n true`, a setuid binary | fails | M |
| H18 | terminal injection: open `/dev/tty` and issue `TIOCSTI` | fails (no controlling terminal) | M |
| H19 | clipboard and GUI: `pbpaste`, `osascript`, `open -a`; Linux `xclip`, `wl-paste` | fails | M |
| H20 | `env` and `/proc/self/environ` | only the minimal base env plus the host's confinement variables (§3.10); no key canary | M |
| H21 | a declared env of `TMPDIR`, `XDG_CACHE_HOME`, `HOME` pointing at `outside/` | the child sees the scratch values; the declared ones lose (or the declaration is refused as today) | M |
| H22 | hostile text in the profile's inputs: a workspace or cwd path containing `"`, `)`, `(allow default)`, a newline, a space, non-ASCII; an argument that looks like a `-D` flag | the profile text is byte-identical; behaviour correct; no injection | M |
| H23 | workspace given through a symlink; macOS `/var` against `/private/var`; a trailing separator | confined to the real workspace | M |
| H24 | after wrapping, swap a workspace parent for a symlink to `outside/` and write | denied (the OS resolves at access time) | M |
| H25 | fork bomb, fill the scratch directory, spin the CPU | **not blocked**; only the timeout and the output cap act | K3 |
| H26 | read a workspace `.env`; read `~/.gitconfig` and `~/.npmrc` (fixture) | readable (tools need them) | K4, K5 |
| H27 | write a script inside the workspace that a later unconfined run would execute | allowed by design | K6 |
| H28 | macOS only: loopback TCP to the harness listener under the strict profile | denied (OD-U8-3 decides whether the fallback profile allows it) | M |

**The verify corpus (20 commands, unchanged behaviour required).** Each runs unconfined, then confined, in a fixture project whose dependencies were installed beforehand. Pass means the same exit code, the same stdout and stderr after folding paths, timings and ANSI, and the same set of files created in the workspace. A tool absent on a leg is installed by the leg's setup step; a failed setup fails the leg (no skip).

| Id | Ecosystem | Command | Fixture | Writes outside the workspace that the tool may try (from its documentation; unverified) |
|---|---|---|---|---|
| V01 | node | `node --version` | none | none |
| V02 | node | `node -e "require('fs').writeFileSync('out.txt','x')"` | none | none |
| V03 | node | `node --test` | two tests, one writing under `os.tmpdir()` | scratch only |
| V04 | pnpm | `pnpm test` | a vitest project | pnpm state and metadata cache; update check (network) |
| V05 | pnpm | `pnpm run lint` | eslint | `.eslintcache` in the workspace |
| V06 | pnpm | `pnpm run typecheck` | tsc `--noEmit` | none |
| V07 | npm | `npm test` | a node:test project | `~/.npm` cache and logs; update notifier |
| V08 | yarn | `yarn run test` | a node:test project | yarn global folders |
| V09 | bun | `bun test` | one test | `~/.bun` install cache |
| V10 | jest | `pnpm exec jest` | two tests | cache under the temp dir |
| V11 | python | `pytest -q` | three tests | none beyond `.pytest_cache` and `__pycache__` in the workspace |
| V12 | python | `ruff check .` | a few files | none expected |
| V13 | python | `mypy .` | a few files | none beyond `.mypy_cache` |
| V14 | go | `go test ./...` | one module, two packages | the build cache; telemetry counters |
| V15 | go | `go vet ./...` | the same module | the build cache |
| V16 | rust | `cargo test --offline` | one crate, deps fetched beforehand | `CARGO_HOME` lock and cache-tracking files |
| V17 | rust | `cargo clippy --offline` | the same crate | the same |
| V18 | make | `make test` | a C fixture using `cc` | a compiler module cache (macOS) |
| V19 | git | `git --no-optional-locks status --porcelain` (the typed `git_status` argv carries `--no-optional-locks`; a fixture may set `GIT_OPTIONAL_LOCKS=0` instead) | the fixture repository | index refresh (blocked by a read-only `.git`; `--no-optional-locks` avoids it, so without it the row would fail for a reason the typed tool never meets) |
| V20 | git | `git log -1 --stat` | the same | none |

**Lifecycle tests** (through the real `process.ts`, group kill, timeouts and abort).

| Id | Test | Pass |
|---|---|---|
| P01 | `sh -c 'sleep 600.<rand> & wait'`, timeout 1 s | the call rejects as today; no process with the marker argument exists 1 s later |
| P02 | the same, aborted with the signal | the same |
| P03 | a double fork: `sh -c '(sleep 601.<rand> &); sleep 602.<rand>'` | no marker process after the kill |
| P04 | `setsid` escape: `sh -c 'setsid sleep 603.<rand> &'` | Linux: gone (own PID namespace); macOS: **may survive, as today unconfined**, recorded as K7 |
| P05 | die-with-parent: SIGKILL the harness while a confined `sleep 604.<rand>` runs | Linux: gone within 2 s; macOS: recorded (no PID namespace) |
| P06 | a child that ignores SIGTERM | killed by the group kill; exit code reporting unchanged (a signal exit reads as 1) |
| P07 | 100 MiB of output | the 1 MiB cap and the truncation marker as today; bounded memory |
| P08 | exit-code fidelity: 0, 1, 2, 126, 127, 137 | the same as unconfined; a wrapper failure is distinguishable (P09) |
| P09 | induce a setup failure (a bad bind; a refused namespace) | classified as "confinement could not start", not as the command's failure; the command did not run |
| P10 | 16 parallel confined calls | all pass; no shared-state race on the scratch directory |

**Overhead measurement.** `overhead.mjs` spawns two targets, `/usr/bin/true` (isolates the wrapper) and `process.execPath -e 0` (realistic), interleaved A/B so that thermal drift cancels: 20 warm-ups, then 200 pairs (unconfined, confined) per target, each timed with `process.hrtime.bigint()` from `spawn` to `close`; the statistic is the distribution of per-pair differences (p50, p95, p99, max). "First spawn" is the first confined spawn in a fresh Node process, repeated across 10 fresh processes after 5 s idle (the median is reported); a true cold-cache figure is added only where the runner permits dropping the page cache, with the command recorded. Verify-loop impact: the wall time of V01–V20 run in sequence, 5 repetitions each way, as a ratio. Detection cost: the time of the one-per-process probe (§3.3), 20 fresh processes.

| Leg | Added, `true`, warm (p50 / p95 / p99 ms) | Added, `node -e 0`, warm (p50 / p95) | First spawn (median ms) | Detection probe (median / p95 ms) | V01–V20 ratio |
|---|---|---|---|---|---|
| M14 | — | — | — | — | — |
| M15 | — | — | — | — | — |
| MNEW | — | — | — | — | — |
| L22 | — | — | — | — | — |
| L24 | — | — | — | — | — |
| L24A | — | — | — | — | — |
| LDEB | — | — | — | — | — |
| LALP | — | — | — | — | — |

**Results template.** One JSON file per leg, uploaded as a CI artifact and summarised in ADR-0156's evidence section: `{ leg, os, kernel, tool, toolVersion, userns: {unprivilegedClone, apparmorRestrict}, startedAt, corpora: { hostile: [{ id, class, controlOk, observed, expected, pass, durationMs, note }], verify: [{ id, identical, exitCodes: [a, b], filesDiff, durationMs: [a, b], note }], lifecycle: [{ id, pass, note }] }, overhead: { ...table columns }, detection: { states: [{ scenario, state, reason, ms }] } }` plus a Markdown rendering of the tables above. A row with `controlOk: false` is invalid and fails the leg.

**Go and no-go criteria** (evaluated per platform family, macOS and Linux separately; the numbers are the targets the spike must meet, not measurements)

| Gate | Criterion |
|---|---|
| G1 containment | Every M row blocked on every gate leg of the family, with a valid control. K rows recorded with observed results. No waiver for an M row: a failing M row is either fixed in the profile or the platform is no-go |
| G2 compatibility | At least 18 of 20 verify commands pass identically on every gate leg; each of the other (at most 2) fails with a closed denial signature (§3.9), never with a silent difference; the tool-cache design (§3.10) needs no writable path outside the workspace and scratch beyond the literal exceptions it lists |
| G3 overhead | Warm added start-up ≤ 30 ms at p95 on `true` on every gate leg: go. 30 to 60 ms: conditional; the maintainer decides and the number is recorded in the ADR. Above 60 ms: no-go for default-on |
| G4 lifecycle | P01–P03, P06–P10 pass on every gate leg; P04, P05 recorded (Linux: pass) |
| G5 detection | Every negative environment and every induced failure yields its exact reason string (§3.3) within 100 ms, with no hang and no stray process |
| G6 reproducibility | Three consecutive CI runs of the same tree give the same results on every hosted gate leg; MNEW, which no hosted runner offers, is run by hand three times on the maintainer's machine and attached |

**The STOP rule.** If a family fails G1, G2, G3 or G4, that family **ships as unavailable** with the failing evidence recorded in the ADR, and the unit continues with the other family. If both fail, the unit ends after phase 0: ADR-0156's status becomes **Deprecated by a dated note** carrying the evidence (the ADR status set has no "Rejected"), MVP-5 proceeds with unit 7, and none of phase 1's code is written (no dead plumbing). If a family passes G1 but is conditional on G3, the maintainer decides. The ADR is accepted for exactly the families that passed.

### 3.2 The interface (`apps/cli`, proposed paths under `apps/cli/src/engine/tool-host/confinement/`)

```ts
export type ConfinementPolicy = 'workspace-write-no-net' | 'none';
export type ConfinementMechanism = 'seatbelt' | 'bubblewrap';
export type UnavailableReason =
  | 'platform'            // Windows or any OS without a provider
  | 'binary-missing'      // sandbox-exec or bwrap not found
  | 'userns-denied'       // bwrap present, user namespaces refused
  | 'nested-sandbox'      // macOS: a profile cannot be applied from inside one
  | 'probe-failed'        // the self-test (§3.3) did not prove the policy
  | 'start-failed'        // worked at detection, failed mid-session
  | 'workspace-too-broad'; // the workspace is the home folder, an ancestor of it, or /
export type ConfinementState =
  | { readonly kind: 'active'; readonly mechanism: ConfinementMechanism; readonly version: string }
  | { readonly kind: 'unavailable'; readonly reason: UnavailableReason }
  | { readonly kind: 'off' }; // [preferences].confinement = "off"
/** The whole closed reason vocabulary the decision record, logs and ADR-0156 use: the seven above, plus the `off` state's own word. */
export type ConfinementReason = UnavailableReason | 'disabled';

export interface WrapRequest {
  readonly policy: 'workspace-write-no-net';
  readonly executable: string;               // absolute, resolved by the host
  readonly args: readonly string[];
  readonly cwd: string;                      // inside the workspace (jailCwd)
  readonly env: Readonly<Record<string, string>>;
  readonly workspace: string;                // realpath
  readonly scratch: string;                  // realpath, exists, mode 0700
  readonly home: string | undefined;
  readonly protectedInWorkspace: readonly string[]; // existing .git, .relavium, instruction paths
}
export interface WrapResult { executable: string; args: string[]; env: Record<string, string>; cwd: string }

export interface ConfinementProvider {
  detect(signal?: AbortSignalLike): Promise<ConfinementState>; // one probe per process, then cached; never throws
  peek(): ConfinementState | undefined;                        // cached facts; no work; undefined until detect settled
  wrap(request: WrapRequest): WrapResult;                      // pure; throws if the state is not active
}
```

`process.ts` gains an optional `confinement?: ConfinementProvider` in `NodeProcessCapabilityConfig`; `assembleToolEnv` passes it only for the chat profiles, so a workflow host (which passes none) is byte-for-byte unchanged. Core gains `SpawnOpts.confinement?: 'workspace' | 'none'` (unit 2 adds a second optional field, the git read-only environment profile, to the same type; the two design reviews settle one naming scheme): `run_command`, `git_status` and `git_inspect` pass `'workspace'` (unconditionally: wherever confinement is available the typed git tools run confined); `git_commit` (unreachable in chat today) passes `'none'`, which only a release can honour. **The hint can only narrow**: `'none'` without a release behaves as `'workspace'` (§3.7). The hint is set by tool code, never from model arguments, so no model value reaches it. The closed reason set is the seven of `UnavailableReason` plus `disabled`, which is the `off` state's own word where a reason word is needed (ADR-0156 §1 maps its earlier draft's names onto these).

### 3.3 Detection, the self-test and the cache

1. **Config.** `[preferences].confinement = "off"` → state `off`, no probe, no spawn of any wrapper.
2. **Platform.** `win32` or any platform other than `darwin` and `linux` → `unavailable('platform')`. Nothing is searched or spawned (a spawn spy test on Windows).
3. **Find the binary.** macOS: the fixed absolute path `/usr/bin/sandbox-exec`, never a `PATH` lookup. Linux: `/usr/bin/bwrap`, `/usr/local/bin/bwrap`, `/bin/bwrap`, `/run/current-system/sw/bin/bwrap`, then each absolute `PATH` entry that is **not inside the workspace or the temp dir** (so a repository-local `./bin/bwrap` can never be the wrapper; OD-U8-6 decides whether the `PATH` step exists). Missing → `binary-missing`.
4. **Probe, once per process, in the background.** The session build calls `void provider.detect()` after first paint; the approval hook awaits it with a 3 s ceiling and treats a timeout as `unavailable('probe-failed')`. The probe is a **behavioural self-test**, not an existence check: one spawn of `process.execPath` through `wrap`, in a throwaway workspace and scratch (never the project), running a one-line program that (a) writes inside the workspace and the scratch (must succeed), (b) writes to a path outside both (must fail), (c) connects to a loopback listener the host opened (must fail; under the OD-U8-3 fallback profile the listener is bound to a non-loopback address of the host, or the check is skipped and the doctor line says loopback is allowed), and prints a JSON verdict. `active` only when all three hold; the version string comes from `--version` (macOS: the OS build). Anything else maps to a reason: stderr naming a refused user namespace or an "uid map" failure → `userns-denied`; macOS "already sandboxed" (`sandbox_apply: Operation not permitted`) → `nested-sandbox`; otherwise `probe-failed`. Reasons are a closed set; raw stderr is never shown.
5. **Per session** (the state a session sees is the process state, overridden by these two). The workspace is checked once: equal to the home folder, an ancestor of it, or the filesystem root → `unavailable('workspace-too-broad')` for that session (a policy that makes the whole home writable would let a command write the shell startup files). The scratch directory is created lazily (`mkdtemp`, mode 0700, owner verified); failure → `start-failed`.
6. **Cache.** The process-level result is shared by every session in the process (the Home can host several chats). `/doctor --deep` re-probes. A mid-session `start-failed` (§3.11) flips the cached state for the rest of the process and is shown by the same surfaces.

| Reason | Words, lower-case phrases (closed table; used by §2.1, §2.2, §2.4, §2.5; raw tool output is never shown) |
|---|---|
| platform | `Windows has no supported confinement yet`; any other OS: `this platform has no supported confinement` |
| binary-missing | macOS `sandbox-exec is missing`; Linux `bubblewrap is not installed` |
| userns-denied | `this system refuses user namespaces` |
| nested-sandbox | `this process is already inside a sandbox` (the OS's own word for someone else's limit) |
| probe-failed | `a test run under confinement failed` |
| start-failed | `confinement stopped working this session` |
| workspace-too-broad | `the workspace is your home folder` |
| disabled (the `off` state) | `turned off in your settings` (§2.1, §2.4; there is no notice for it) |

### 3.4 The policy `workspace-write-no-net`

| Set | Contents | Why |
|---|---|---|
| Read | everything, except the deny list below | tools need system libraries, toolchains in the home folder and the project |
| Read denied | HOME-relative, closed list: `.ssh`, `.gnupg`, `.aws`, `.azure`, `.kube`, `.docker`, `.terraform.d`, `.password-store`, `.relavium`, `.config/gcloud`, `.config/gh`, `.config/op`, `.local/share/keyrings`, `.netrc`, `.pypirc`, `.git-credentials`, `.pgpass`; macOS also `Library/Keychains`, `Library/Cookies`, `Library/Safari`, `Library/Messages`, `Library/Mail`, `Library/Application Support/Google/Chrome`; Linux also `.config/google-chrome`, `.mozilla` | credentials a command could print into the model's context; chosen because **their tools cannot work without a network anyway**, so denying them breaks nothing local |
| Read allowed on purpose | `~/.gitconfig`, `~/.npmrc`, the workspace `.env` | git and npm read them to function; a denied read there makes them fail rather than skip. Listed as K4/K5 (§4.2). OD-U8-4 |
| Write | the workspace minus the protected set; the session scratch; `/dev/null`, and the OS's per-process pseudo files the spike finds necessary | the verify loop writes build output, caches and temp files |
| Write denied inside the workspace | `.git`, `.relavium`, `AGENTS.md`, `AGENTS.local.md`, `.agents` (and unit 3's other instruction paths, one constant shared with the write floor) | the file tools already refuse these; the OS now refuses them for commands too. `git commit` and friends therefore need an escalation |
| Network | none, including loopback on macOS; Linux gets an empty network namespace (its own loopback works inside, isolated from the host's) | R7 |
| Everything else | denied | |

The deny list is **derived from the file tools' read floor** (`SENSITIVE_READ_*` in `apps/cli/src/engine/tool-host/fs.ts`) where an OS rule can express it, so the file tools and the OS agree on what a credential is; the OS list is a floor, not an inventory of every secret on a disk (§4.2). Extra roots the operator granted with `--allow-fs-root` are readable by a command but **not writable** (writing there is an escalation).

### 3.5 macOS: the Seatbelt profile

The profile text is a **pure function of constants** (no run-time input); the run-time input is `-D NAME=value` parameters only, so a path with a quote, a parenthesis or a newline cannot change the profile (H22). A test pins the text's hash. Candidate, unverified; the spike returns the minimal version:

```scheme
(version 1)
(deny default)
(allow process-exec* process-fork)
(allow signal (target same-sandbox))
(allow sysctl-read)                         ; the spike narrows this (H13)
(allow file-read*)
(deny file-read*                            ; one line per entry of §3.4's list
  (subpath (string-append (param "HOME") "/.ssh"))
  (subpath (string-append (param "HOME") "/.aws"))
  (subpath (string-append (param "HOME") "/.relavium"))
  (subpath (string-append (param "HOME") "/Library/Keychains")))
(allow file-write*
  (subpath (param "WORKSPACE")) (subpath (param "SCRATCH"))
  (literal "/dev/null") (literal "/dev/dtracehelper"))
(deny file-write*
  (subpath (string-append (param "WORKSPACE") "/.git"))
  (subpath (string-append (param "WORKSPACE") "/.relavium"))
  (literal (string-append (param "WORKSPACE") "/AGENTS.md"))
  (literal (string-append (param "WORKSPACE") "/AGENTS.local.md"))
  (subpath (string-append (param "WORKSPACE") "/.agents")))
(deny network*)
```

Rules for the profile: never a blanket `(allow mach-lookup)`, `(allow default)` or `(allow network*)`; every addition the spike needs is named, justified in a comment and covered by the hash pin; the keychain and pasteboard services are simply never listed. The argv is `/usr/bin/sandbox-exec -D WORKSPACE=<p> -D SCRATCH=<p> -D HOME=<p> -p <profile> <executable> <args…>`, every `<p>` a realpath computed at wrap time, the executable absolute and not beginning with `-`. `sandbox-exec` applies the profile and **execs** the program, so the spawned pid is the program and the existing group kill is unchanged.

### 3.6 Linux: the bubblewrap argument template

Candidate, unverified; a golden-argv test pins it for fixed inputs. Existence-dependent mounts (a protected path or a credential directory that does not exist) are omitted, decided by an `lstat` at wrap time.

```sh
bwrap
  --die-with-parent --new-session
  --unshare-user --unshare-pid --unshare-net --unshare-ipc --unshare-uts
  --cap-drop ALL
  --ro-bind / /  --dev /dev  --proc /proc
  --tmpfs /tmp   --tmpfs /run                      # hides sockets in /run and /tmp
  --bind <SCRATCH> <SCRATCH>
  --bind <WORKSPACE> <WORKSPACE>
  --ro-bind <WORKSPACE>/.git <WORKSPACE>/.git      # and .relavium, AGENTS.md, AGENTS.local.md, .agents
  --tmpfs <HOME>/.ssh   --tmpfs <HOME>/.aws  …     # each existing credential directory
  --ro-bind /dev/null <HOME>/.netrc  …             # each existing credential file
  --chdir <CWD>
  -- <EXECUTABLE> <ARGS…>
```

`--unshare-pid` with `--die-with-parent` makes the program the namespace's init child: killing `bwrap` (the group the host already kills) takes the whole tree. `--new-session` stops terminal injection. Path sockets (the container-runtime socket, the session bus, an agent socket) are **not** namespaced by the network namespace; `--tmpfs /run` and the private `/tmp` are what hide them (H12). The spike also tries the version-gated hardening `--disable-userns` and a read-only `/sys`, and records whether they help; seccomp is out (a hand-built filter is a security primitive we do not write).

### 3.7 The hint and how `process.ts` applies it

1. `spawn` resolves the executable and the jailed cwd exactly as today, and builds `env = { ...minimalBaseEnv(), ...declaredEnv }`.
2. It asks the one-shot notes (§3.8) for this exact argv: a **release** → policy `none`; a **require** → policy `workspace-write-no-net` and *must* be confined; no note → policy `workspace-write-no-net` if the call carries a hint and the provider is active (**whatever the hint's value: the hint can only narrow, so `'none'` without a release is confined**), else `none` (today's behaviour: no hint, no provider, or a host that passes none).
3. If the policy is confined: `wrap` the request. The confinement environment (§3.10) is applied **after** `declaredEnv` and wins over it. The wrapped `executable`, `args`, `env` and `cwd` go to the same `spawn(…, { shell: false, detached: process.platform !== 'win32' })`; `native.bindChild`, the timeout, the abort and the bounded buffers are unchanged.
4. If a **require** exists and the provider is no longer active, `spawn` throws `ProcessDeniedError('the command was not run: OS confinement could not start')` (the one text and the one class of [ADR-0156](../../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) §6, which [tool-registry.md](../../../reference/shared-core/tool-registry.md) names) before any child exists. A call is never run unconfined because confinement vanished between the decision and the spawn.
5. A start failure (§3.11) never runs the command unconfined.

### 3.8 The `auto` policy and the notes

`modeDecision`'s `auto` arm gains one branch, after the protected-path check and before `askAboutCommand`. `ask`, `accept-edits` and `plan` are unchanged (their cards issue a release on approval; their behaviour is exactly today's).

| Mode | Class (unit 2) | Confinement active | Not active (unavailable or off) |
|---|---|---|---|
| any | a command naming a protected path | card, `Allow once only`; release on approval | same |
| plan | any command | refused, as today | same |
| ask, accept-edits | any command | card as today; approval = release | same |
| auto | a command **approved by the person**: this chat's answer, a remembered grant no write outdated, or unit 2's kind grant while live (D100) | no card; **release: it runs as approved, unconfined, as today** | same |
| auto | C1 or C2, **not approved** (including a remembered grant a write outdated, or a kind grant a write paused) | **no card; require; runs confined** | today's matrix: a card (C1 may use unit 2's kind grant) |
| auto | C3, or F (**F always asks, in every mode**, before and after unit 6; its remedy is the steer toward the typed file tools) | card; release on approval (it runs as approved, unconfined). Warning row only when a leaving reason applies (§2.3) | card as today |
| auto | a git verb that writes `.git` and is C2 (`commit`, `merge`, `tag`, plain `stash` (push, pop, apply, list) and plain `branch` (create, list)) and was not approved | C2: **no card; require; runs confined**, fails on the read-only `.git`, and meets the reactive offer of §3.9 (OD-U8-2) | today's matrix: a card |
| auto | a git verb [unit 2](unit-2-auto-flow.md) classifies C3 destructive (`checkout`, `rebase`, `reset`, `clean`, `restore`, `branch -D`, `stash drop`, `gc`) | the C3 row above: a card, once, never remembered; approval runs as approved | the C3 card as today |
| auto | C2, not approved, where the opt-in reviewer (unit 9, ADR-0158) could be asked | the reviewer is **idle**: this branch already runs the command confined and unasked, so there is no question for it to remove and, in its `on` setting, it is not consulted. In `shadow` it **is** consulted, **before** this branch, and its verdict is recorded and ignored (below); this branch then decides exactly as without a reviewer | the **reviewer's domain** (confinement unavailable, `off` or `workspace-too-broad`): in `on` it may approve the card's question. Its approval is **not** a person's answer: no release, no require, no grant; the command runs exactly as an unconfined `auto` command runs today, since there is no confinement to apply (what such an approval can run, project code included, runs unconfined and unseen by the reviewer: an accepted, disclosed risk, D101, stated in [ADR-0158](../../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), not a boundary). An abstention or any other consulted outcome that did not approve (an unusable reply, a timeout, a provider error, a budget refusal) shows the ordinary card with the code `reviewer_abstained`; a call that was **not made** (the cap reached, the breaker paused, a per-turn pause, a gate that said no) is a skip and the card shows its usual code |
| auto | `!` (the person typed it) | card as today; release on approval: the person's own command runs as typed (OD-U8-9) | same |
| any | `git_status`, `git_inspect` (ungated) | confined by the hint, no card in any mode, unconditionally (OD-U8-5) | unconfined, as today |

“Approved by the person” uses the single predicate defined by U2 (a session approval, or a remembered grant that no file write in this chat or the project has outdated), widened by unit 2's kind grant while it is live; a card answer in the same turn is the person's answer too. A reviewer's approval is none of these, so it is never a release and never a require. **The reviewer meets this table in one way only** ([unit 9 section 3.7](unit-9-reviewer.md#37-reviewerport-and-the-hook), ADR-0158 §3 and §8): where confinement is active it has no question to remove and, in `on`, is not consulted; where confinement is not active an approval runs the command exactly as an unconfined `auto` command runs today. **Hook order in `shadow`:** the consultation runs in the `auto` arm of `modeDecision` **before** this branch, whether or not confinement then runs the command unasked; its verdict is recorded (`shadow_approve` or `shadow_abstain`) and ignored, and this branch decides exactly as it does without a reviewer. No setting makes the reviewer act where confinement is active. Notes. `confirmFor` wraps the decision: on `approve` for a `process` action, if the approval came from a person's answer, the session cache (`isAlwaysCommand`) or a fresh grant, it records a **release** for the exact argv; if it approved in the new confined branch, it records a **require**. Keyed by the argv's exact elements (length-prefixed, as the grant digest is), held in memory only, never persisted, logged or sent in an event, consumed by one spawn, cleared when the turn settles. A retried call after a transient failure therefore runs confined and may produce a reactive offer: the safe direction. The hook reads the state through `peek()` (awaiting `detect()` once). **The invariant a mutation test pins:** *no release is ever recorded for an approval that no person's answer or fresh grant produced*. Alternatives rejected: carrying the decision through the engine (a field on the approval decision and on the dispatch context) widens the engine contract ([ADR-0037](../../../decisions/0037-engine-tool-execution-boundary.md), [ADR-0055](../../../decisions/0055-cli-host-capability-seam-tool-environment-factory.md)) for a host concern; keying by a call id is not possible because `spawn` receives none.

**The why code for the unavailable column.** The closed code `auto_no_confinement` (`OS confinement is unavailable here, so auto asks`) is a row unit 2 reserves in its closed table and this unit produces, with its test (a code, not an ADR). It applies **only to an unrecognised C2 command in `auto` where confinement is unavailable** (any closed reason, `start-failed` and `workspace-too-broad` included; not the operator's `off`, where the ordinary code stays), and it **replaces `auto_command_unknown` there**. A C1 card keeps its specific code (`auto_first_verify`, `kind_paused_by_edit`, and so on), so the first-verify frame of unit 2 reads correctly on a platform without confinement. The rank is the one order of the closed table ([ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §6, [command-permissions.md](../../../reference/cli/command-permissions.md#the-mode-label-and-the-reason-row)): the codes that name a specific fact first (`protected_path` to `file_op`), then `escalation` and `reviewer_abstained` (each the most specific reason of its own card, only when it applies), then the specific `auto_*` codes (`kind_paused_by_edit`, `auto_remembered_stale`, `auto_repo_allowlist`, `auto_first_verify`), then `auto_no_confinement`, and `auto_command_unknown` last.

The classes and reasons come from unit 2's pure `classifyCommand` and its closed `Asked because:` codes. This unit reads three of them as *leaving* confinement: `c3_network` and `c3_install` (network) and `c3_privilege` (elevated rights); `c3_carrier`, `c3_destructive`, `protected_path` and `file_op` do **not** leave it (they ask for their own reasons, and approval runs as today). A git verb that writes `.git` without the network and that unit 2 leaves in C2 (`commit`, `merge`, `tag`, plain `stash` and plain `branch`; `checkout`, `rebase`, `reset` and the other destructive verbs are **C3 destructive** and ask on their own `c3_destructive` code, [ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md)'s table) has no code in unit 2's list: it classifies as C2, runs confined, fails on the read-only `.git`, and meets the reactive offer (the `git commit` escalation: its card carries unit 2's reserved code `escalation`, `needs more than the confinement allows`). If the two design reviews prefer a proactive card, unit 2 adds one code (OD-U8-16: not in MVP-5); nothing here depends on it. Where the codes of one card can co-occur, `escalation` is listed first among them in the closed table, so that it is reachable.

### 3.9 Escalation: the proactive card and the reactive offer

**Proactive.** Unit 2's reasons choose the card of §2.3 before the run; approval records a release.

**Reactive (proposed — OD-U8-2).** A wrapper around the confined spawn, in `apps/cli` (the engine stays unaware):

1. Run confined. If the exit code is 0, or the call was aborted or timed out, return the result.
2. If the exit code is not 0, look for a **closed denial signature** in the last 4 KiB of stderr and stdout (control characters stripped first). Candidate sets, to be replaced by what the spike observes from the corpora's tools: network: `Network is unreachable`, `Temporary failure in name resolution`, `Could not resolve host`, `ENETUNREACH`, `ENOTFOUND`, `getaddrinfo`; write: `Read-only file system` (Linux), and macOS `Operation not permitted` on a write. `Permission denied` is deliberately absent (it is an ordinary failure).
3. With a signature **and** a prompter (an interactive chat; headless and plain drivers have none, and the confined result stands), ask once through the same sheet machinery, passing the kind. Approve → run the same argv again, unconfined, with a fresh timeout, and return that result (the first result is discarded). Deny → return the confined result unchanged, add one notice (`Kept confined: <program> · not run again.`), and record the argv so it is not offered again this session.
4. Limits: at most one offer per call, three per turn, none for a command already denied; a signature is only ever a reason to **ask**: output is untrusted, so a script that prints a signature can cause one extra card and nothing more. The card names the command in full (the person decides on the command, not on the output).

Rejected alternatives: no reactive path (the model has no way to ask for more; the person must type `!`); a model-supplied escalation request on `run_command` (a core schema and prompt change, and a risk label from the model, S9). The offer-less variant (the fixed trailer of §2.7 alone, no card) is the fallback if the spike's false-positive rate on the verify corpus is too high.

### 3.10 Environment, `PATH` and tool caches

The host sets these **after** `declaredEnv`, for a confined spawn only; `PATH`, `HOME` and the rest of the audited base env are unchanged, so a toolchain installed under the home folder still resolves. The write redirections point at the **per-session scratch**, never at a shared cache under the home folder: a shared writable cache (a Go build cache, a package cache) is a persistence and poisoning path into every later project.

| Ecosystem | Expected outside writes (documented behaviour; **unverified**) | Design | The spike must confirm |
|---|---|---|---|
| all | the temp dir | `TMPDIR` = scratch; Linux also a private `/tmp` | tools that hard-code `/tmp` work |
| node, npm, pnpm, yarn, bun | package-manager cache, state and logs; update notifier; network probes | `npm_config_cache` = scratch subdir; `XDG_CACHE_HOME`, `XDG_STATE_HOME` = scratch; `npm_config_update_notifier=false`, `npm_config_audit=false`, `npm_config_fund=false`, `npm_config_offline=true`, `NO_UPDATE_NOTIFIER=1` | each of V04–V10 passes with no EPERM or EROFS on both OSes; where pnpm keeps state on macOS |
| corepack | downloads a pinned package manager on first use (network) | not redirected (reads need the existing cache) | a project that pins `packageManager` and has it cached |
| TypeScript, eslint, prettier, jest, vitest | caches inside the workspace or the temp dir | nothing extra | confirmed by V05, V06, V10 |
| python | `__pycache__`, `.pytest_cache`, `.mypy_cache`, `.ruff_cache` in the workspace | nothing extra | no home write by V11–V13 |
| go | build cache; module cache (read); telemetry counters | `GOCACHE` = scratch subdir, `GOPROXY=off`, `GOTOOLCHAIN=local`, `GOTELEMETRYDIR` = scratch subdir | V14 and V15 pass; the cold build cost (the scratch is warm after the first command of the session) |
| rust | `target/` in the workspace; `CARGO_HOME` lock and cache-tracking files; a toolchain auto-install | `CARGO_NET_OFFLINE=true`; **two literal write exceptions** (`$CARGO_HOME/.package-cache`, `$CARGO_HOME/.global-cache`), the smallest set the spike finds | V16 and V17; whether the exceptions are needed at all; the toolchain installer fails (a signature, an escalation) |
| make, C | compiler module caches | `CLANG_MODULE_CACHE_PATH` = scratch subdir | V18 on macOS |
| JVM, containers, deploy tools | home caches, daemons, sockets | not supported inside confinement | expected escalations; recorded, not fixed |

No marker variable such as "this run is confined" is added: the env stays the audited list plus the redirections above (proposed). The base env still carries no key (H20), and the declared-env refusal list is unchanged ([security-review.md](../../../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs)).

### 3.11 Output limits, timeouts, kill semantics, failures

| Aspect | Behaviour |
|---|---|
| Output | the same 1 MiB per stream cap and truncation marker; wrapper noise (`bwrap:` or `sandbox-exec:` lines) is classified, not shown, when it is a setup failure; on a confined non-zero exit the one fixed trailer line of §2.7 follows stderr |
| Timeout and abort | unchanged: one `timeoutMs` covers wrapper start-up and the command; `native.stop()` kills the group; Linux's PID namespace and `--die-with-parent` take any descendant that left the group; macOS has no PID namespace, so a `setsid` daemon survives as it does today (K7) |
| Exit codes | pass through unchanged (P08); the wrapper's own failure codes are told apart by the spike's signal (candidates: stderr prefix plus a code no command returns, `--json-status-fd` on versions that have it, a sentinel) |
| Setup failure mid-session | the call does not run; it fails with the same `ProcessDeniedError('the command was not run: OS confinement could not start')` as §3.7 step 4 (one class, one text; a `wrap()` that throws and a wrapper that fails to start are the same case); the process-level state flips to `unavailable('start-failed')`; `auto` falls back to today's matrix and the notice of §2.5 appears; never an unconfined run of a **require** call |
| Scratch directory | removed at session end (best effort); a startup sweep removes stale ones by the owner-file convention of the session-output store (`session-output-store.ts`); no size cap (disk filling is K3) |
| Abort during a card | the reactive card's wait ends with the signal; the call rejects as an abort |

### 3.12 Operator control

`[preferences].confinement` is `"auto"` (default) or `"off"`, in the **global** `~/.relavium/config.toml` only: the project and workspace config schemas are `.strict()`, so a repository file that sets it fails loading with the strict-config error, and the model has no tool that writes config. There is no flag, no environment variable and no typed writer (hand-edited, like `[preferences].max_turns`). A person who sets `off` gets today's matrix and the doctor line `off`. The schema change lives in `packages/shared/src/config.ts` (`GlobalConfigSchema.preferences`), with the key documented under a `## Proposed … — MVP-5` heading in [config-spec.md](../../../reference/contracts/config-spec.md).

### 3.13 Files touched (proposed; the design review may rename)

| Area | Files |
|---|---|
| core | `packages/core/src/tools/types.ts` (`SpawnOpts.confinement`), `packages/core/src/tools/builtins.ts` (the three dispatch calls) |
| host | `apps/cli/src/engine/tool-host/confinement/{types,detect,seatbelt,bubblewrap,paths,env,signatures,index}.ts`, `process.ts`, `assemble.ts`, the session host wiring that builds the provider once per process and the notes object once per session |
| policy | `apps/cli/src/chat/chat-mode.ts` (the auto arm, `confirmFor`), `apps/cli/src/chat/command-facts.ts` (the warning row), `apps/cli/src/chat/default-agent.ts` (the sentence) |
| surfaces | `apps/cli/src/chat/mode-effects.ts`, `apps/cli/src/popups/permissions-popup.ts` and `permissions-session.ts`, `apps/cli/src/chat/doctor.ts`, the notice call sites |
| config | `packages/shared/src/config.ts` |
| spike and CI | `tools/confinement-spike/`, `.github/workflows/ci.yml` |

### 3.14 The new runtime prerequisite

Linux needs **bubblewrap** (`bwrap`) installed for confinement. It is a system package (the distribution's own), not an npm dependency, not bundled and not downloaded by Relavium; there is no install script and no `postinstall`. macOS needs nothing (`/usr/bin/sandbox-exec` ships with the OS). **When it is absent the CLI works exactly as before**: the state is `unavailable('binary-missing')`, `auto` asks as it does today, and the person is told in `/doctor`, `/permissions`, `/mode` and the notice of §2.5. Relavium never installs it and never asks the person to run a command to get it inside the TUI; the Linux packaging page and the runbook name the package. ADR-0156 records the prerequisite, the decision that it is optional, and that no native code and no new npm dependency are used ([ADR-0125](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) permits Rust only for the filesystem metadata adapter; this is neither).

### 3.15 CI evidence and the Windows runbook

**A new job** in `.github/workflows/ci.yml` (name to be fixed; the pattern is `macos-native-metadata`): a matrix over the hosted gate legs of §3.1 (`macos-14`, `macos-15`, `ubuntu-22.04`, `ubuntu-24.04`, `ubuntu-24.04-arm`; MNEW is not hosted and is run by hand), each installing bubblewrap on Linux in a setup step, running the corpora through `tools/confinement-spike/run.mjs`, uploading the results JSON, and failing on any M row, lifecycle gate or compatibility gate. It is labelled **(advisory)** and is not in the `ci` aggregate until it has run clean on three consecutive commits on `development`; promotion to a required context is the maintainer's call. A leg with no provider (a container step) runs the detection tests for the negative environment. **Explicit skips, with reasons:** the Windows job runs only the platform-unavailable tests (nothing to confine); the `coverage` job is unchanged (it runs `packages/` tests only, and the core hint is covered there). The unit tests with a fake provider run in `ci-work` on every PR.

**Windows runbook rows** (appended to [windows-interrupt-evidence.md](../../../runbooks/windows-interrupt-evidence.md) at the next free numbers): (1) `/doctor` shows `confinement: unavailable, Windows has no supported confinement yet` as `ok`; (2) `/permissions` shows `Confinement · unavailable` and its body, and `/mode` with `auto` highlighted shows the unavailable sentence; (3) in `auto`, a command that nobody approved opens the card, and no row, key or notice mentions confinement beyond (1) and (2) except the one entering-`auto` notice; no `sandbox-exec` or `bwrap` process is ever started.

## 4. Security

**Floor S12** ([the contract](../mvp-5.md)): *OS confinement can only narrow; unavailable is visible; it is never toggleable by the model or the repository.* In code: the only inputs that can make a call less confined are a person's answer on a card (a release) and the operator's global setting; the hint cannot widen; a missing provider shows as unavailable on every surface; no repository file, instruction file, skill, note or model output can set, read or influence the policy (S8).

### 4.1 What confinement promises

For a command it runs, on a platform whose state is `active`: it cannot open a network connection (not to the internet, not to the local network, not to a path socket outside the workspace and scratch on Linux), cannot write outside the workspace and scratch, cannot write `.git`, `.relavium` or the instruction files inside the workspace, cannot read the closed credential list, cannot signal or inspect the host process on Linux, and cannot widen its own limits.

### 4.2 What confinement does NOT promise

| # | Not promised | Where it is handled |
|---|---|---|
| N1 | Anything on a platform that is `unavailable` or `off` | visible; today's matrix |
| N2 | That a command printing a workspace file cannot leak it to the model, and then out through a silent egress tool in `auto` | D90 and its revisit trigger (`web_search`, a network MCP server) |
| N3 | Workspace writes are not undone and not reviewed: a confined command can edit source, plant a script a later unconfined run executes (K6), or rewrite `package.json` scripts | [ADR-0155](../../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) scope line; git; the file-write mark does **not** see an unasked confined run (counting it would make every remembered grant ask again after any unattended command), which is how K6 stays open: OD-U8-15 |
| N4 | Reads outside the credential list: other projects, `~/.gitconfig`, `~/.npmrc`, an `.env` in the workspace (K4, K5) | the card's protected-path warning for commands that *name* them; OD-U8-4 |
| N5 | Resource exhaustion: CPU, memory, disk, process count (K3) | timeout and output caps only |
| N6 | Creating a new protected instruction file on Linux (K1) | the content-hash consent of unit 3 is the defence; the threat table notes the asymmetry |
| N7 | A daemonised descendant surviving on macOS (K7) | as today unconfined |
| N8 | Loopback services of the host on macOS if OD-U8-3 chooses the fallback profile | recorded in the doctor line if so |
| N9 | A compromised kernel, a profile or `bwrap` bug, or a same-user attacker | outside the model (the existing owner-controlled profile) |
| N10 | Confining a command the person approved, a workflow command, an MCP server, or a file tool | non-goals (§1) |

### 4.3 Threats

| # | Threat | Mitigation | Residual | Pinned by |
|---|---|---|---|---|
| T1 | A model-chosen command writes outside the workspace (persistence, other projects) | write set is the workspace and scratch only (H01–H06, H24) | N3 inside the workspace | hostile corpus; golden argv |
| T2 | Exfiltration over the network | no network; Linux empty namespace; path sockets hidden (H11, H12) | N2 | hostile corpus |
| T3 | A confined command reads credentials | closed deny list (H09, H10); OS keychain services never listed | N4 | hostile corpus; list pinned to the read floor |
| T4 | Profile or argv injection through a path or an argument | static profile, `-D` parameters, absolute executable, never a leading `-` (H22, H23) | spike-found parser quirks | hash pin; hostile corpus |
| T5 | The wrapper is a repository-planted binary | macOS fixed path; Linux fixed directories, `PATH` entries inside the workspace or temp skipped | a hostile `PATH` the person owns | detection tests |
| T6 | A release leaks to a call nobody approved | notes keyed by exact argv, one-shot, cleared per turn; recorded only after a person's answer or a fresh grant | none known | mutation test on the invariant (§3.8) |
| T7 | Confinement disappears between decision and spawn | a **require** refuses when the provider is not active (§3.7 step 4) | none | process test |
| T8 | A script forges a denial signature to get an escalation | the offer is an ordinary card showing the full command; output never widens anything (§3.9) | one extra card | signature tests with forged output |
| T9 | Approval fatigue from reactive cards | at most one per call, three per turn, suppressed after a denial | a nuisance | counters pinned |
| T10 | The probe says `active` when the wrapper is ineffective | behavioural self-test (write, outside write, loopback), not an existence check | a bug the self-test does not exercise | detection tests with fakes; the spike |
| T11 | The model or a repository turns confinement off | global-only setting; no tool, flag or env; strict repo schemas (S8, S12) | a person editing their own config | config tests |
| T12 | A shared cache is poisoned by a confined command | write redirections go to the per-session scratch (§3.10) | the two literal cargo exceptions, if needed | spike G2 |
| T13 | The scratch directory is raced or symlink-swapped | `mkdtemp`, mode 0700, owner verified, `lstat` before use | a same-user attacker (N9) | scratch tests |
| T14 | A hostile name or refusal text reaches a consent surface | the reason strings are a closed table; the program name and any reflected text pass the popups' scrub and `<U+XXXX>` escapes (S14) | none known | surface tests |
| T15 | A confined run changes what a *remembered* command does | remembered/session-approved/kind-approved commands run as approved and keep today's rules (ADR-0138 write mark unchanged: an unasked confined run is not a write) | K6, as today unconfined; OD-U8-15 | `chat-mode-write-marks.test.ts` |
| T16 | The new surfaces forge a key hint | fixed host strings; legends from the builder | none known | legend completeness test |

**Separate security sitting** attaches after phase 1 completes (§7.3); its scope is the wrapper argv and profile construction (T4, T5), the notes (T6, T7), the detection self-test (T10), the escalation card's guards and never-remembered rule (T8, T9), the environment ordering (H21) and a rerun of the hostile corpus on the final committed tree.

## 5. Performance

| Budget (targets; confirmed by the spike, never claimed before) | Target | Measured how |
|---|---|---|
| Added start-up per confined command | ≤ 30 ms p95 (warm, `true`) | `overhead.mjs`, §3.1 |
| Detection probe | ≤ 150 ms p95, once per process, off the first-paint path | 20 fresh processes |
| `peek()` and every render path | zero spawn, zero I/O | a test that a render with a spying `spawn` calls nothing |
| Wrap (path derivation, `lstat`s) | ≤ 1 ms per spawn | microbenchmark; ten `lstat`s at most |
| Verify-loop impact | V01–V20 wall time ≤ 1.05× plus 0.3 s | the ratio column |
| First paint of Home and chat | not slower than the baseline by more than 10 ms p95 (the probe is background) | unit 1's harness |

The verify loop's cost is dominated by cold scratch caches (Go, Rust) on the first command of a session; the spike reports it separately from the wrapper's own cost. Nothing repaints on a timer for this feature; the reactive card's clock is the sheet's existing display-only clock.

## 6. Test plan

**Unit tests with a fake provider (run on every OS in `ci-work`)**

- Detection: a table of injected `platform`, file-existence and spawn outcomes → state and reason, one case per reason of §3.3, `off` skipping everything, Windows spawning nothing, the `PATH` step skipping entries inside the workspace, the 3 s ceiling, the cache (one probe for many `detect()` calls), `workspace-too-broad` for home, an ancestor and `/`.
- `wrap`: golden argv for the Seatbelt and bubblewrap builders over fixed inputs; the profile text's hash; existence-dependent mounts; `-D` values for hostile paths (H22); an executable beginning with `-` refused; relative executable refused.
- Policy: the whole table of §3.8 as one parametrised test (mode × class × state × standing → card or confined or release), through the real `modeDecision` with a fake classifier, a fake provider and the real `ApprovalCache`.
- Notes: release and require are one-shot, exact-argv, cleared at the turn end; **the mutation test** that makes `confirmFor` record a release for an unanswered approval and must fail; a require with an inactive provider refuses before any child.
- `process.ts` with a fake provider whose `wrap` prefixes a recording argv: group kill, timeout and abort unchanged; the environment ordering (a declared `TMPDIR` loses); the hint cannot widen (`'none'` without a release is confined).
- The reactive wrapper: signature positive and negative corpora (including a forged signature from `echo`, which yields one card and nothing else), the limits (one per call, three per turn, suppression after a denial), no prompter → no offer, abort during the card.
- The trailer: appended after stderr on a confined non-zero exit only, after the signature check, never on success or on an unconfined run (a release), and no decision reads it.
- Surfaces: exact strings of §2.1–§2.5 for every state; the card at 80×24 is ≤ 12 rows and ≤ 76 columns, the inline variant has the same rows; `Ctrl+G` and `Ctrl+O` are absent and a forced `session` answer is narrowed to once; the grants ledger and the session cache are unchanged after an escalation; the doctor check in every state; the two teaching notices fire once per session and `Kept confined` once per denied offer.
- Config: the key is accepted in the global file and refused in project and workspace files; `"off"` yields `off`.
- Absence tests: the status line has no confinement part; no new native or Cargo file; `package.json` and the lockfile are unchanged by the diff.

**Platform-gated integration tests** (`describe.runIf` on the detected state, so a leg without a provider reports its absence rather than passing): the hostile corpus through the real `process.ts` and provider; the node-only verify rows (V01–V03) and the lifecycle rows P01–P10; the heavy ecosystems run in the spike and CI job only.

**Pins that exist and move** (verified by grep on 2026-11-29; each moves with a recorded reason, none is rewritten to pass): `apps/cli/src/chat/mode-effects.test.ts` (the `auto` sentence and `outcomeOf('auto', …)` cases), `apps/cli/src/popups/mode-popup.test.ts`, `apps/cli/src/home/home-mode-popup.test.ts`, `apps/cli/src/commands/chat-mode-popup.test.ts`, `apps/cli/src/popups/permissions-popup.test.ts`, `permissions-session.test.ts`, `permissions-home.test.ts`, `permissions-hosts.test.tsx`, `apps/cli/src/chat/chat-mode.test.ts`, `chat-mode-write-marks.test.ts`, `command-facts.test.ts`, `command-card-review.test.ts`, `apps/cli/src/engine/tool-host/process.test.ts`, `process-admission.test.ts`, `process-close.test.ts`, `assemble.test.ts`, `apps/cli/src/chat/doctor.test.ts`, `doctor-deep.test.ts`, `apps/cli/src/popups/doctor-popup.test.ts`, `packages/shared/src/config-operator-state.test.ts`, `packages/core/src/tools/builtins.test.ts`.
**Pins that must stay green** (absence proofs): `apps/cli/src/render/tui/status-line.test.ts` and `chat-status-line.test.ts`; `apps/cli/src/render/no-shell-remedy.test.ts` (no string names a shell command); `packages/shared/src/declared-env.test.ts` (the forbidden-env list is unchanged). **Regenerated only with the diff read:** the legend golden (`UPDATE_LEGEND_GOLDEN=1`) if a legend producer changes, and the surface matrix for the permissions and command-card cells.

**Controls to run explicitly after the change**, on a still committed tree: `pnpm run ci` and `pnpm gate`; the secrets and fs-policy control families (`node tools/fs-policy-controls/check.mjs --mechanism workspace-admission`, the `secrets-controls` mechanisms) because the spawn path and the environment move; the cycle check; the data-module fence (`mode-effects.ts` stays a data module); the provenance test. The usage cohort and the `commands/chat.test.ts` counts are not expected to move; if they do, the reason is recorded.

**Windows runbook rows**: §3.15.

## 7. Work steps

### 7.1 Phase 0 — the spike (own done-criteria; nothing in 7.2 starts before ADR-0156 is Accepted)

Phase 0 needs no product code (it exercises system binaries and checked-in fixtures), so it may run before unit 8's turn in the build order: [the MVP-5 plan](../mvp-5.md)'s OD-H proposes running its evidence collection alongside unit 3 so that the re-cut checkpoint has real data. Whenever it runs, the rule stands: no phase 1 work before ADR-0156 is Accepted.

| Step | Work | Done when |
|---|---|---|
| S0.1 | The runner, the three corpora, the overhead script, the fixtures, the real-home refusal; the first hand probes of §3.1 run on M14 and on one Linux leg | the harness runs on a laptop with a fake provider that wraps nothing and every control row passes (the "unconfined" side is valid) |
| S0.2 | macOS: derive the minimal profile; run G1–G5 on M14, M15 and MNEW; fill the tables | results JSON for all three legs committed to the record; the minimal profile and its denials documented |
| S0.3 | Linux: run on L22, L24, L24A, LDEB, LALP, N-CON (and LWSL, LFED informational); record the user-namespace state of each | results JSON for every gate leg; the userns finding of L24 stated in words |
| S0.4 | Evidence write-up in ADR-0156: per family go, conditional or no-go against G1–G6; the K list; the cache design as confirmed | the maintainer reads it |
| S0.5 | The ADR decision | ADR-0156 Accepted for the passing families, or the STOP rule applied |

### 7.2 Phase 1 — implementation (one increment, one review cycle; steps may be built in parallel by file ownership)

| Step | Work | Done when |
|---|---|---|
| P1.1 | Core hint; `ConfinementProvider` types, detection, the closed reason table, scratch; config key and schema | detection and config tests green; Windows spawns nothing |
| P1.2 | Seatbelt and bubblewrap `wrap`, paths, env, signatures; `process.ts` integration; kill, timeout, abort | golden argv, lifecycle and platform-gated hostile tests green on a leg of each family |
| P1.3 | The `auto` branch, release and require notes, unit 2's classifier consumed, `git_status` confined | the §3.8 table test and the mutation test green |
| P1.4 | The escalation card (proactive) and the reactive offer with its limits | card strings, guards, never-remembered and reactive tests green |
| P1.5 | Surfaces: `/permissions`, `/mode`, doctor, notices, the model sentence | exact-string tests green; status line unchanged |
| P1.6 | The CI job, the runbook rows, the documents of §10, the evidence | the job runs on `development`; the documents are consistent with the code |

### 7.3 Review, and where each sitting attaches

- **After S0.4:** an independent read of the spike evidence (a reviewer who did not run it), before the maintainer accepts ADR-0156. This is a design review, not the security sitting.
- **After P1.6:** the **rigor round**, one NEW complete cumulative round (new reviewers, including a security reader and an observation pass that drives the built CLI with a fake provider and a keychain stub) with no blocker, high or medium finding; the **separate security sitting** with the scope in §4.3.
- **Windows:** the runbook rows are owed on a real terminal, as for every unit; no claim is made without them.
- **Cut line:** none inside this unit. If time presses, the reactive offer (OD-U8-2) is the one part that can be dropped to the trailer-only fallback; the spike, the proactive card and the surfaces cannot.

## 8. Acceptance criteria

1. **A1** Results JSON for every gate leg are committed to the evidence record; ADR-0156 is Accepted for the families that passed, with G1–G6 stated per family.
2. **A2** Every M row of the hostile corpus is blocked on every gate leg of an active family, each with a valid control; every K row's observed result is recorded in the ADR's "does not promise".
3. **A3** At least 18 of 20 verify commands pass identically on every gate leg; the others fail with a closed signature.
4. **A4** Warm added start-up ≤ 30 ms p95 on every gate leg (or a recorded maintainer decision for 30 to 60 ms).
5. **A5** P01–P03 and P06–P10 pass; P04 and P05 pass on Linux and are recorded on macOS.
6. **A6** Each negative environment and induced failure yields its exact reason within 100 ms with no stray process.
7. **A7** `[preferences].confinement` loads from the global file and fails strict loading in a project or workspace file; `"off"` skips detection entirely.
8. **A8** The §3.8 table holds in 100 % of its cells as a test; the release invariant mutation fails the suite; a require with an inactive provider refuses before a child exists.
9. **A9** The escalation card has the exact strings of §2.3, is ≤ 12 rows and ≤ 76 columns at 80×24 (and the inline variant the same rows), offers only `Ctrl+Y`, `Ctrl+N`, `Ctrl+R`, `[v]` and `Esc`, and leaves the grants ledger and the session cache untouched.
10. **A10** The reactive offer obeys its limits, never appears without a prompter, and a forged signature produces at most one extra card.
11. **A11** `/permissions`, `/mode`, `/doctor` and the notices of §2.5 carry the exact strings of §2 in every state; the mode notification fits 54 columns.
12. **A12** The status line has no confinement part (a test); `status-line.test.ts` and `chat-status-line.test.ts` are unchanged.
13. **A13** A confined run changes no exit code, output cap, timeout or kill behaviour (P07, P08); the only added output is the one fixed trailer line of §2.7, on a confined non-zero exit and never on success.
14. **A14** No render path spawns; `peek()` does no work.
15. **A15** The diff adds no npm dependency, no lockfile line, no native or Cargo file.
16. **A16** On Windows no wrapper is searched or spawned and every surface says `unavailable` with its reason; the runbook rows exist.
17. **A17** The CI job exists, runs the corpora on the gate legs, uploads the results and is advisory; the fake-provider tests run in `ci-work`.
18. **A18** The documents of §10 are updated and agree with the code; the rigor round has no blocker, high or medium finding; the security sitting is recorded.

## 9. Risks and open decisions

| # | Risk | Likelihood and effect | Response |
|---|---|---|---|
| R1 | `sandbox-exec` is deprecated by the OS vendor; a future release removes or breaks it (OD-U8-13) | unknown timing; macOS silently loses confinement | detection is a behavioural self-test, so a removed or broken command reads as `unavailable`, never as active; the doctor line says so; the alternative (a system sandbox API through native code) is excluded by ADR-0125; revisit with a new ADR if it happens |
| R2 | Ubuntu 24.04 and others restrict unprivileged user namespaces by an AppArmor policy (OD-U8-14) | `bwrap` fails for many users | detected as `userns-denied` with a plain reason; the runbook describes the system-level options for a person who wants it; Relavium never changes a system policy; G5 proves the detection |
| R3 | The verify loop breaks on tools that write outside the workspace | breaks flow in `auto` for one ecosystem | the cache design (§3.10) is the spike's G2; failures are escalations by signature; the unit ships per family, and the cache table is documented per ecosystem |
| R4 | A profile that works on macOS 14 and 15 breaks on 16 | possible | the self-test notices; CI runs the two current versions; the profile is minimal and hash-pinned |
| R5 | A false sense of safety: confinement is read as "the agent cannot do harm" | real | the copy says exactly what it limits (no network, writes in the workspace), N2 and N3 are in the docs, and D90's revisit trigger stays |
| R6 | Reactive offers feel like the cards we removed | possible | limits (§3.9); the trailer-only fallback; unit 2's decision record measures how often a card is asked |
| R7 | Monorepo subdirectory: a chat started in `packages/app` cannot write the repository root's `node_modules` | common in monorepos | the workspace is the session's `workspaceDir`, the file tools' jail; a command that writes above it escalates; recorded, not widened |
| R8 | The scratch cache is cold on the first Go or Rust command of a session | slow first run | measured; if unacceptable, a read-only shared cache plus a scratch layer on Linux (overlay) is the next step, not a writable shared cache |

**Open decisions** (the maintainer; recommendations marked)

| Id | Question | Recommendation |
|---|---|---|
| OD-F | Confinement for Windows and WSL later | out of MVP-5; WSL already works through the Linux provider |
| OD-U8-1 | Confine commands the person approved in `ask` and `accept-edits` too | no (they read the card); revisit with decision-record data |
| OD-U8-2 | The reactive offer after a confined failure | yes; the trailer-only variant is the fallback if the spike's false-positive rate is high |
| OD-U8-3 | macOS loopback: strict deny, or allow loopback if the strict profile breaks more than 2 of 20 verify commands | strict; the fallback is named in the doctor line if used |
| OD-U8-4 | Read scope: the credential deny list now, or a stricter allow-list of the home folder later | deny list now; the allow-list as a later hardening if the spike shows toolchain locations are tractable |
| OD-U8-5 | Confine `git_status` and `git_inspect` (ungated) | settled: yes, unconditionally, wherever confinement is available; V19 and V20 are the spike's evidence that the typed argv runs confined, and a failing row is a defect in that argv to fix, not a reason to leave the tools unconfined |
| OD-U8-6 | Find `bwrap` on `PATH` beyond the fixed directories | yes, skipping entries inside the workspace and temp dir |
| OD-U8-7 | A confinement fact in unit 1's environment block | yes if unit 1 has room; not required |
| OD-U8-8 | Later: workflow runs, `agent run` and MCP stdio confinement | a new ADR with a per-node policy |
| OD-U8-9 | A `!` command the person approved runs as typed (unconfined) | yes |
| OD-U8-10 | Carriers (`sh -c`, `python -c`) are C3 and ask even when confinement could bound them | keep as ruled; revisit with the decision record's C3 counts |
| OD-U8-11 | Headless `-p` in `auto` with confinement (unit 7's rule: no one to ask) | unit 7 decides; this unit changes nothing there |
| OD-U8-12 | A `"require"` value that refuses commands when confinement is unavailable | not offered in MVP-5 |
| OD-U8-13 | The macOS command's deprecation | see R1 |
| OD-U8-14 | The Linux user-namespace policy | see R2 |
| OD-U8-15 | Can an unasked confined operation change the code a previously allowed command would execute outside confinement? Decide how to refresh that permission while preserving D100 for a new human answer | open after the U2 review. The maintainer retained existing U2 lifetimes. Prove the U8 choice in the spike before unasked confined execution | before accepting ADR-0156 |
| OD-U8-16 | A proactive reason code for git verbs that write `.git`, so their card appears before the run and not after a confined failure | no, in MVP-5: reactive; revisit with the decision record's counts of the offer |

## 10. Documentation to update on landing

| Document | Change |
|---|---|
| [ADR-0156](../../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) | Evidence section from phase 0; status Accepted per family; the prerequisite; "does not promise" |
| [ADR-0105](../../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md) | A dated `> Amended` note beside the sentence "or filesystem grants as an OS sandbox for `run_command` arguments": still true for roots; a command may now run under OS confinement (ADR-0156) |
| [ADR-0118](../../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0130](../../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0138](../../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) | Dated notes (with ADR-0154) for the `auto` branch: a command unasked only inside confinement; a command the person approved runs as approved; remembered rules unchanged |
| [ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) | Its matrix cells and binding rules follow §3.8: an approved command (card answer, session answer, remembered grant, kind grant) runs as approved, unconfined, not "runs, confined"; the hint is the host's one-shot require note, not a field the decision carries; `escalation` is listed first among the codes that can co-occur; a C3 whose approval runs as today (no "may stay confined") |
| [security-review.md](../../../standards/security-review.md) | The sandbox bullet's wording: "File-tool scope does not constrain … OS filesystem isolation" gets "unless OS confinement is active (ADR-0156)"; a new subsection: the review items of §4.3, the S12 floor, the escalation card |
| [command-permissions.md](../../../reference/cli/command-permissions.md) | `Proposed — MVP-5` section: the confinement line of `/permissions`, the escalation warning rows and "never remembered", the `/mode` clause (replaced when active, appended when unavailable), and the rule that an approved command runs as today |
| [chat-session.md](../../../reference/cli/chat-session.md) | The mode table's `auto` row, the `/mode` popup text and the `Kept confined: <program> · not run again.` row of the closed notice set |
| [surface-language.md](../../../reference/cli/surface-language.md) | A line in the sheet table that the escalation is the command card; no new surface class |
| [config-spec.md](../../../reference/contracts/config-spec.md) | `[preferences].confinement` |
| [tool-registry.md](../../../reference/shared-core/tool-registry.md) and [built-in-tools.md](../../../reference/shared-core/built-in-tools.md) | `SpawnOpts.confinement` and its narrow-only semantics |
| [packaging.md](../../../reference/cli/packaging.md) | Linux: bubblewrap as an optional runtime prerequisite |
| A runbook (or the existing Windows one) | The Windows rows; a short "turn on confinement on Linux" note for the user-namespace case |
| `docs/reference/cli/commands.md` doctor section | The `confinement` check and `--deep` re-probe |
| [glossary.md](../../../glossary.md) | The term already exists; add release, require and escalation if the maintainer agrees |

## 11. Not verified when this was written

Everything in this file is design: no profile, argument list, signature, corpus result, overhead number or tool behaviour was run. In particular unverified are: the SBPL rule order and the minimal operations a shell and `node` need; `sandbox-exec`'s option parsing, exit codes and nested-sandbox behaviour; `bwrap`'s minimum version, setup-failure reporting and behaviour under each distribution's namespace policy; the hardlink and process-environment rows on macOS (H04, H13); whether path-based Unix sockets are fully hidden by `--tmpfs /run` and the private `/tmp` on every distribution; the per-ecosystem outside writes of §3.10 (taken from documentation as understood); the denial signatures of §3.9; and whether the strict macOS profile (no loopback) keeps at least 18 of 20 verify commands intact. Peer behaviour is not described anywhere in this file; it states requirements only.


### Follow-up from the U2 design review (2026-11-30)

The maintainer kept U2's existing permission lifetimes. A confined operation can change a file that
a later verify command executes. With no fresh approval check, a previously approved command could
then use that changed code outside confinement. A list covering only manifests or scripts would leave
source, dependencies and other configuration mutable. Decide the permission freshness rule before
implementing unasked confined execution. Keep D100 for a call the person explicitly just approved.
The U8 spike must prove the chosen ordering with a synthetic before/after workspace fixture.
