# MVP-5 unit 2 — A fast auto flow: command classes, git_inspect, session kind grants, honest cards, a decision record and the attention bell

> Status: **Proposed design, unshipped — 2026-11-29 (scope ruled by the maintainer; the ADRs are Proposed).** The implementation plan of unit 2 of [MVP-5](../mvp-5.md). Nothing in this file is in code, and nothing in it was run or measured: every budget is a target, every count a design value, and every frame a drawing, not a screenshot. The decision it builds is ADR-0154 (the policy of asking in `auto`), which is **Proposed**: the maintainer accepts it, and no step below starts until it is Accepted.
> Last updated: 2026-11-29

- **Decisions it builds**: [ADR-0154 (the policy of asking in auto: classes, kind grants and a decision record)](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md); the maintainer's rulings D90 (`auto` keeps egress, OS and MCP silent, with a revisit trigger), D91 (the verify kind and its suspension), D94 (the attention bell), D96 (a reviewer, an optional second model, is built as unit 9; this unit supplies what it reads and the principles that bind it), D101 (the reviewer's domain stays as drafted and its risk is disclosed: this unit supplies the closed C2 facts it is shown and does not claim the C3 table is a boundary) and the two rulings it must not contradict, D99 (the structural file tools are cardless only while undo covers the call) and D100 (with OS confinement active a command the person approved runs as approved), recorded in [current.md](../../current.md). It amends ADR-0118 (a command outside the allowlist asks: §1 four sentences, §2 and §4, **not** §3), ADR-0130 (chat modes), ADR-0137 (the permissions sheet) and ADR-0138 (file-write marks) by dated notes written when ADR-0154 is accepted. ADR-0155 (undo), ADR-0156 (OS confinement) and ADR-0158 (the reviewer) are other units' decisions: this unit leaves their hook points and builds none of them.
- **Tier (D64)**: **rigor** (one new complete cumulative round with no blocker, high or medium finding) plus a **separate security sitting**; where each attaches is [section 7](#7-work-steps).
- **Order**: U1, **U2**, U3, U4, U5, U6, U8, U7, U9. U2 does not depend on U1; U6 (undo), U8 (confinement) and U9 (the reviewer) depend on it.
- **Neighbours**: [unit 1](unit-1-request-foundation.md) (the offline baseline harness the replay may reuse, the built-in recognition list, an additive migration), [unit 4](unit-4-notes.md) (reads one session fact from the decision choke point), [unit 6](unit-6-undo.md) (the typed structural file tools, cardless in `accept-edits` and `auto` only while undo covers the call, which count as writes and which the model is steered to instead of an F command: F itself still asks in every mode), [unit 8](unit-8-os-confinement.md) (confinement in `auto`, the `escalation` why code) and [unit 9](unit-9-reviewer.md) (the reviewer: it reads the class and the C2 facts and writes the `reviewer` column and the `reviewer_pass` scope that the table this unit creates already carries, so it needs no migration for that table, and it produces `reviewer_abstained`).
- **Reads first**: [command-permissions.md](../../../reference/cli/command-permissions.md), [chat-session.md](../../../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057), [surface-language.md](../../../reference/cli/surface-language.md), [ADR-0118](../../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0129](../../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md), [ADR-0130](../../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0137](../../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md), [ADR-0138](../../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md), [ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [security-review.md](../../../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs), [testing.md](../../../standards/testing.md). The model of this document is [MVP-11 unit 9](../mvp-11/unit-9-plan.md).
- **Canonical homes it links and does not restate**: the tool spec ([built-in-tools.md](../../../reference/shared-core/built-in-tools.md#proposed-tools-for-notes-skills-git-inspection-and-file-structure--mvp-5)), the table DDL ([database-schema.md](../../../reference/shared-core/database-schema.md#proposed-approval-decision-and-active-context-tables--mvp-5)), the config keys ([config-spec.md](../../../reference/contracts/config-spec.md#proposed-instruction-notes-skills-undo-and-prompt-cache-settings--mvp-5)). Where this plan and one of those differ, the page that owns the artifact governs and the difference is listed in [section 9](#9-risks-and-open-decisions).

## 1. Goal and non-goals

**Goal.** A person who runs `auto` wants flow: the agent works, and the product interrupts only for something that deserves a person, and says why. Today it interrupts for every command (a coding session runs dozens of distinct test, lint and build argv), the card does not say which mode or which rule made it appear, the read-only git tool inherits the operator's git configuration, the tool-level "allow all" answers cannot be seen or withdrawn, and nobody can say how often the product asks. This unit makes five changes, and no answer chord, input guard, lock or dwell of ADR-0129 or ADR-0147 changes:

1. **Classes.** One pure, allowlist-shaped `classifyCommand` sorts every command into C0, C1, F, C2 or C3 (default C2: ask). C3 (carriers, network, privilege, destructive, installs) is answered **once only**.
2. **A typed way to read git.** `git_inspect` needs no card in any mode, `plan` included, and cannot print what the read floor refuses. `git_status` is hardened in place.
3. **A session grant for a kind.** On a C1 card, `Ctrl+G` allows the **verify kind** for this chat; any approved file write pauses it.
4. **Honest cards.** The sheet's rule names the mode, one closed row says why the card appeared, and `/permissions` lists kinds, tool-level grants and recent decisions.
5. **A count.** One content-free row per governed decision (`approval_decisions`), and one terminal bell after an approval has waited about 30 seconds.

**Measurable outcome (the replay protocol of [section 8](#8-acceptance-criteria)).** On a recorded 12-step coding session the number of cards falls from 8 to 6 in `ask`, from 6 to 4 in `accept-edits` and from 6 to 4 in `auto`, and stays 0 in `plan`; with an edit between two verifications the saving shrinks to one card (9 to 8 in `ask`, 6 to 5 in `accept-edits` and in `auto`: the cost of the suspension rule, which is the measurement that decides open question OD-A).

**Non-goals.**

- **No reviewer in this unit** (D96 puts it in unit 9, opt-in and off by default, designed in ADR-0158). ADR-0154 §9 fixes the five principles that bind it and this unit builds the ground it stands on: the class and the four closed C2 facts it is shown (section 3.2), the closed why list (which already holds `reviewer_abstained`), and the decision table. The published evidence on model-based approvers is cited, with its limits, in ADR-0154's Context and in ADR-0158 (*published, not reproduced by Relavium; Relavium measures its own*), and the decision record of this unit is how it will.
- **No OS confinement** (ADR-0156 owns it, unit 8) and **no undo** (ADR-0155, unit 6). This unit leaves the hook points: a `confinement` hint on the spawn options is **not** added here; five codes of the closed "why asked" list are reserved here and produced by later units: `instruction_file` (unit 3), `undo_uncovered` (unit 6), `escalation` and `auto_no_confinement` (unit 8) and `reviewer_abstained` (unit 9).
- **`auto` still approves egress, OS actions and discovered MCP tools without a card** (D90). The exposure is recorded in the security standard with a revisit trigger ([section 3.11](#311-security-reviewmd-rows)).
- **No persisted kind.** A kind never outlives its chat; the one persistent grant stays the exact-argv *Remember*.
- **No widening of C2.** An unknown command asks, in every mode, until confinement exists.
- **No new answer chord, no new guard, no change to a locked-answer sentence, no event, no change to workflows, `invoke_agent` children, the allowlist grammar of ADR-0118 section 3, or headless behaviour** (a plain, `--json` or one-shot chat still hides every governed tool).
- **No script-body inspection.** The classifier reads argv and the host's own facts, never `package.json`, a Makefile or an instruction file (S8).

## 2. What the user sees

### 2.1 One coding session, four modes

The replay script (S12) is twelve tool calls from the built-in agent in a Node repository whose `pnpm` is installed globally. `free` means no card; `card` a sheet; `refused` the fixed mode refusal (in `plan` the model is not offered the governed tools at all, so a well-behaved model makes none of these calls). *Before* is the code on `development` today, read from `modeDecision`; *after* is this plan.

| # | The agent calls | Class | `ask` | `plan` | `accept-edits` | `auto` |
|---|---|---|---|---|---|---|
| 1 | `read_file src/cart.ts` | read | free | free | free | free |
| 2 | `search_files "total("` | read | free | free | free | free |
| 3 | `git_inspect log` (before: `git_status log`) | C0 | free | free | free | free |
| 4 | `git_inspect diff` (before: `git_status diff`) | C0 | free | free | free | free |
| 5 | `edit_file src/cart.ts` | fs_write | card → card | refused | free | free |
| 6 | `edit_file src/cart.test.ts` | fs_write | card → card | refused | free | free |
| 7 | `run_command pnpm test` | C1 | card → card (offers the kind) | refused | card → card (offers the kind) | card → card (offers the kind) |
| 8 | `run_command pnpm run lint` | C1 | card → **free** | refused | card → **free** | card → **free** |
| 9 | `run_command pnpm run typecheck` | C1 | card → **free** | refused | card → **free** | card → **free** |
| 10 | `run_command pnpm add dayjs` | C3 install | card → card, once only | refused | card → card, once only | card → card, once only |
| 11 | `run_command curl -s https://api.example.com/health` | C3 network | card → card, once only | refused | card → card, once only | card → card, once only |
| 12 | `run_command rm src/old-cart.ts` | F | card → card | refused | card → card | card → card |
| | **Cards, before → after** | | **8 → 6** | **0 → 0** | **6 → 4** | **6 → 4** |

Steps 5 and 6 come before step 7, so the kind granted at step 7 is granted after the last write. Step 12 stays a card in this unit: a command's effect is outside the undo store, and F is *recognised* so the card can say so; after unit 6 the model has a typed `delete_file`, which is cardless in `accept-edits` and `auto` only while the undo store covers the call (D99), and F still asks in every mode, confinement included. With an `edit_file` between steps 7 and 8 (variant S12B), step 8 asks again (the kind was paused), the person allows the kind again and step 9 is free: before → after is `ask` 9 → 8, `accept-edits` 6 → 5, `auto` 6 → 5. That one-card saving is the honest size of the suspension rule off confinement.

**What changes in each mode.**

- **`ask`.** Every governed action still asks, with four differences: the rule says `Approval needed · ask mode`, one row says why, a C1 card offers the kind, and a C3 card offers `Allow once` and nothing else. A live kind removes the card in `ask` as an exact-argv session answer already does.
- **`plan`.** Unchanged: nothing is written, run or sent. `git_inspect` is in the grant and works here (it is a read), where `git_status` also did.
- **`accept-edits`.** File edits still apply without a card (the transcript row keeps the target and the diff statistics). Commands ask as in `ask`; a network or OS action asks with the row `accept-edits applies file edits only`.
- **`auto`.** File edits, network calls, OS actions and discovered MCP tools still run unasked (D90). A command asks unless the person remembered its exact argv (and no file was written since), approved that argv for the session, or allowed its kind and no file was written since. A saved-result write now asks, as in `accept-edits` (the one consistency fix: before, `auto` waved it through). Where OS confinement is active (unit 8), a C1 or C2 command that nothing approved runs confined without a card and a command the person approved runs as approved (D100); this unit builds the classes that branch reads and nothing of it.

### 2.2 The cards, by class

Every card has the same frame ([surface-language.md section 4.1](../../../reference/cli/surface-language.md#41-the-sheet-frame)), the rule `Approval needed · <mode> mode`, and, directly above the two key rows, **one** row `Asked because: <text>`. The answers are the existing chords. This table is the copy; the drawings follow it.

| Card | Standing, warnings and body (new rows in bold) | `Asked because:` | Answers offered |
|---|---|---|---|
| C1, first time (`auto`) | `Kind: verify · tests, lint, type checks, builds · runs project code` | `first verify command this session` | `Ctrl+Y` Allow once · `Ctrl+G` Allow this kind · `Ctrl+O` Allow + remember · `Ctrl+N` · `Ctrl+R` |
| C1, first time (`ask`, `accept-edits`) | the same `Kind:` row | `ask mode asks before every action` / `accept-edits applies file edits only` | as above |
| C1, kind paused by a write | the same `Kind:` row | `a file edit paused your verify grant` | as above (`Ctrl+G` allows the kind again) |
| C1, remembered but stale (`auto`) | existing standing row `remembered for this project; asks because files changed since` | `remembered, but files changed since` | as above, `Remember` renews |
| C2 | existing rows | `auto asks about commands it was not told to trust` (`auto`), or `OS confinement is unavailable here, so auto asks` where confinement is unavailable (unit 8); the mode's own row elsewhere | Once · `Ctrl+G` this exact command for the session · Remember |
| C2, repository allowlist admits it (`auto`) | `Standing: on this project’s allowlist` | `the repository lists it; in auto only your own approval counts` | as C2 |
| C3 | **`⚠ Allow once only: this kind of command is never remembered.`** (replaces today's carrier row `⚠ Runs code: … Remember is not offered.`, which the why row now says) | the reason, then `· asks every time`: `needs elevated rights`, `can reach the network`, `can delete or overwrite data`, `installs software`, `runs other code, shell or wrapper` | `Ctrl+Y` Allow once · `Ctrl+N` · `Ctrl+R` |
| F | existing rows | `a file operation by command: not undoable` | as C2 |
| Any command naming a protected path | existing `⚠ Names a protected path (its output goes to the model). Allow once only.` | `names a protected path: once only` | Once only |
| File edit (`ask`) | existing diff rows | `ask mode asks before every action` | Once · `Ctrl+G` Allow all file edits this session · `Ctrl+N` · `Ctrl+R` |
| A write to an instruction file, a structural file tool undo does not cover, a command the reviewer was consulted on and did not approve (reserved here, produced by units 3, 6 and 9) | the host's own rows | `changes a file that steers the agent` / `undo cannot cover this · asks every time` (in `accept-edits` and `auto`; in `ask` the card says `ask mode asks before every action`) / `the reviewer was not sure` | Once only for the first two; the class's own offers for the third |
| A delivered saved result (any mode that asks) | existing rows | `a saved result is never waved through` | Once only (never a grant) |
| Network or OS action (`ask`, `accept-edits`) | existing rows | `ask mode asks before every action` / `accept-edits applies file edits only` | as today |

`Esc` still stops the turn and its effect is still written on the key row; `[v]` still opens the full view. A three-element C1 card is ten rows (drawing A); when the 12-row sheet budget is short the command's argument rows give way first, never the rule, the why row or the key rows (the budget is derived from the code's constants, not from this sentence).

**What the model sees.** Its tool list changes (`git_inspect` for `git_status`, section 3.9), its denied calls return as they do today (ADR-0117: a fixed text that does not depend on the target), and it is told **nothing** about classes, kinds or why codes (S9): a model that is told which command shapes are free would shape its commands to them, and the card is for the person. The mode it is in reaches it through the context region of unit 1, not through this unit.

### 2.3 Drawings

Drawings, not screenshots; the real sheet is 79 columns at 80×24, these are cut to 76. **A. A C1 card in `auto`, the first verify command of the session** (ten rows; the label is `Allow this kind` because the long form with its chord row is 87 columns and does not fit 80, and the question below says `for this session`):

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

**B. The second step of `Ctrl+G` on the same card** (the question replaces the `Asked because:` row and the two key rows; scope is shown before anything is saved; Enter 0.8 to 5 s later with no other key between):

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

**C. The sheet's rule with the mode label**, in each mode that can show a card (`plan` never does), and without colour (the heavy rule is `=`, the thin `-`):

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:07 ━━━
━━ Approval needed · accept-edits mode ━━━━━━━━━━━━━━━━━━━ waiting 0:07 ━━━
━━ Approval needed · auto mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:07 ━━━
== Approval needed · auto mode =========================== waiting 0:07 ===
```

**D. `/permissions` in a chat** (a popup, 68 columns at 80×24; the three new sections are *kinds allowed*, *tools allowed* and *Recent decisions*; a selected kind row is withdrawn with the existing two-step `[d]` then Enter; the note line is today's `auto` sentence, wrapped, and the third line, `Session approvals end on /clear, a model change or resume.`, is its own dim row, never part of the note line, which for `auto` with confinement active reads the confinement sentence instead):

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

and the second step after `[d]` on the kind row:

```text
Withdraw this kind?
  verify · tests, lint, type checks, builds
The next verify command will ask again.
Withdrawing only narrows what runs without asking.
Enter withdraw · Esc keep
```

A row of *tools allowed* is withdrawn the same way (`Withdraw this tool approval?`, `Every call of this tool will need approval again.`). *Recent decisions* rows are read-only and never selectable; a live kind reads `live`, a paused one `paused by an edit HH:MM` (UTC, as the other times on the page). A decision row says what the person needs (time, mode, class or tool, the basis, and for a card how long it waited) and never a command, path or host.

### 2.4 Notices, the bell and the mode copy

- **When a kind is allowed** (one notification, never the transcript, through the `notify` channel *Remember* already uses): `Verify commands allowed for this chat until a file is written.`
- **At the moment the first approved write pauses a live kind** (once per grant): `A file was written: verify commands ask again in this chat.` The cause is told when it happens, not only at the next card.
- **When a kind ends** (`/clear`, a model change, a resume): the notices that already say approvals end gain the words `and allowed kinds`; nothing is restored, and `/permissions` says so in its own `Session approvals end…` row.
- **The attention bell.** After an approval sheet has waited about 30 seconds the chat writes one terminal bell (BEL), once for that sheet, so a person who looked away learns the agent is blocked on them. It is on by default (`[preferences].attention_bell`, operator-owned). It is written only in the full-screen renderer and never in plain, `--json`, one-shot or the inline (accessible) renderer, never while a two-step chord question is open, and never carries text. What a terminal does with a bell (a tab marker, a sound, a taskbar flash, nothing) is that terminal's setting, so no document claims support for a terminal before the experiment of [section 3.8](#38-the-attention-bell) is recorded.
- **The mode copy.** `MODE_EFFECT.auto.full` becomes *File edits, network calls and MCP tools run unasked; a verify command asks once per kind until a file edit pauses it; other commands ask; protected paths stay refused.* (`short` is unchanged; the other three modes are unchanged.) The built-in agent's prompt names `git_inspect`, the kind and the C3 rule (section 3.9). Both strings are pinned by their tests.

## 3. Technical design

### 3.1 Where each change lands

| File | Change |
|---|---|
| `apps/cli/src/chat/command-class-tables.ts` (new, a **data module**: no imports) | the program, verb, flag and C3 tables and the constants (`MAX_ELEMENTS` 16, `MAX_ELEMENT_CHARS` 240, `MAX_OPERANDS` 8) |
| `apps/cli/src/chat/command-class.ts` (new) | `classifyCommand` and its types; imports `programName`, `codeCarrier`, `namesProtectedPath` from `command-facts.ts` |
| `apps/cli/src/chat/why-asked.ts` (new, data module) | the closed `Asked because:` codes and texts |
| `apps/cli/src/chat/command-facts.ts` | `CommandFactsInput` takes the class and the kind's state; `CommandCardFacts` gains `klass`, `why`, `kind`; `CommandOffers` gains `kind`, and `session` is false for C1 and C3, `remember` false for C3 |
| `apps/cli/src/chat/chat-mode.ts` | `ApprovalCache` kinds and write epoch; `ApprovalAnswer` scope; the three plug-in points; the auto saved-result fix; the decision trace and the `decisionLog` port |
| `apps/cli/src/chat/decision-log.ts` (new) | the sink that writes `approval_decisions`, and the read for the popup |
| `apps/cli/src/chat/mode-effects.ts`, `default-agent.ts` | the strings of section 2.4; `DEFAULT_CHAT_TOOLS`; the built-in recognition list |
| `apps/cli/src/render/tui/tool-review-model.ts`, `tool-review-card.ts`, `tool-review-view.tsx`, `chat-store.ts` | the `Ctrl+G` mapping, the kind rows and question, the label verb, the rule label as a function of the mode, the why row |
| `apps/cli/src/render/tui/attention-bell.ts` (new, pure) | `ATTENTION_BELL_AFTER_MS`, `BEL`, the due-time rule |
| `apps/cli/src/permissions/chat-permissions.ts`, `apps/cli/src/popups/permissions-popup.ts`, `permissions-session.ts` | `PermissionEntry` kinds `kind-grant` and `tool`; the three sections |
| `packages/core/src/tools/builtins.ts`, `git-argv.ts` (new, pure), `types.ts` | `git_inspect`; `git_status` through the same builder; the closed `SpawnOpts` profile field; an optional `FsCapability` read-floor check |
| `apps/cli/src/engine/tool-host/process.ts`, `fs.ts` | the `git-readonly` profile merged after the declared-environment check; the read-floor check exposed on the fs capability (no change to the floor itself) |
| `packages/shared/src/config.ts` | `[preferences].attention_bell` and `[preferences].verify_scripts` in the global schema only |
| `packages/db/src/schema.ts` and a generated migration | `approval_decisions` ([database-schema.md](../../../reference/shared-core/database-schema.md#proposed-approval-decision-and-active-context-tables--mvp-5) owns the DDL) |

The fence lists `CLI_DATA_MODULES` (`eslint.config.mjs`) and `EXPECTED_DATA_MODULES` (`tools/lint-fixtures/assert-fence.mjs`) must change together for the two new data modules.

### 3.2 `classifyCommand`

```ts
// Shapes, not final identifiers (the unit's design review fixes them). Pure, synchronous, total: it never throws and does no I/O.
type CommandClass = 'C0' | 'C1' | 'F' | 'C2' | 'C3';
type C3Reason = 'privilege' | 'network' | 'destructive' | 'install' | 'carrier'; // display precedence in this order
interface ClassifyContext {
  readonly cwd: string;                       // host-pinned, absolute, never model-supplied
  readonly workspaceRoot: string;             // real path of the session root
  readonly verifyScripts: readonly string[];  // [preferences].verify_scripts, operator-owned
  readonly program: string | undefined;       // the caller's cached ambient-PATH resolution of argv[0] (real path), or undefined
}
interface C2Facts {                           // host-computed from argv and closed tables; never from a file or model text; gate nothing
  readonly runsProjectCode: boolean;          // unknown means true
  readonly writesWorkspace: boolean;          // unknown means true
  readonly writesGit: boolean;                // unknown means true
  readonly script?: string;                   // a name matching ^[A-Za-z0-9._+-]{1,64}$ only, else absent
}
interface Classification {
  readonly class: CommandClass;
  readonly kind?: 'verify';                   // C1 only
  readonly c3Reason?: C3Reason;               // C3 only
  readonly facts?: C2Facts;                   // C2 only (D101): what the reviewer is shown in place of repository text
  readonly protectedPath: boolean;            // namesProtectedPath(argv, cwd), for every class
}
declare function classifyCommand(argv: readonly string[], ctx: ClassifyContext): Classification;
```

**C0 is never returned for a `run_command` argv in this unit.** The typed read tools (`read_file`, `list_directory`, `search_files`, `find_files`, `git_inspect`, `git_status`) are the C0 class and never reach the approval hook; the value exists so the record, the cards and a later grammar share one vocabulary. A command a model could have read with a typed tool (`cat`, `ls`, `git log`) is C2 and asks, and the default prompt steers the model to the typed tool.

The caller (`askAboutCommand`) resolves the program once (`findOnPath`, then `realpath`, positive answers cached for the session) and passes the result in, so the function stays synchronous; the real-path comparison is what makes a symlink into the workspace untrusted.

**Evaluation order, first match wins** (ADR-0154 section 1 carries the same list).

1. An empty argv is **C2**.
2. **F** match (below): a narrow positive match, and the only place where `rm` is claimed before the C3 table (an `rm` that fails F's operand checks falls to the next step as **C3 destructive**; a failed `mkdir`, `mv` or `rmdir` matches no C3 row and falls on).
3. **C3 match** on `argv[0]` by `programName` (base name, case-folded, no `.exe`, version digits ignored: `/usr/bin/curl`, `./curl` and `C:\x\curl.exe` all read as `curl`) and, for a program that has C3 verbs (a package manager, `git`, `cargo`, `go`, `pip`), on **any later element equal to one of its verbs**: an option with a value before the verb (`pnpm -C ../x install`, `git -c a=b fetch`) cannot hide it, and an operand that happens to spell a verb is a false positive in the safe direction (a once-only card). An operand that merely spells `curl` is not a program. A `git` global option before its verb (`-c`, `-C`, `--config-env`, `--exec-path`, `--git-dir`, `--work-tree`) is a `carrier`. First match is **C3** with the reason of highest display precedence.
4. A **malformed** argv (a NUL or control character in any element, more than 16 elements, an element over 240 characters) is **C2**. This comes *after* C3 on purpose: a `curl` padded to 17 elements must stay C3 and be answered once only, not become a C2 that offers *Session* and *Remember*; the C3 test is O(argv) over the at most 256 elements the tool schema allows, so putting it first costs nothing.
5. **C1** grammar (G-1 to G-8, below).
6. Otherwise **C2**.

`protectedPath` is computed for every class and is independent of the class: an argv that names a protected path can never satisfy G-4, so it lands in C2, F-invalid or C3 with the flag set, and the flag makes the card **once only** in every mode.

**The C1 grammar** (the rule names are ADR-0154's; the ADR governs and the unit's data module is the list). All of G-1 to G-8 must hold.

| Rule | Content |
|---|---|
| G-1 | `argv[0]` matches `^[A-Za-z0-9._+-]{1,64}$` and `ctx.program` is a real path **not inside `workspaceRoot`**. A path (`./node_modules/.bin/vitest`), an assignment (`FOO=1`), a lookalike letter, a program that resolves into the tree (a relative or empty `PATH` entry, `node_modules/.bin` on the `PATH`) and one that resolves nowhere are C2 |
| G-2 | The program and verb are in the table below, exact and case-sensitive: no `npm t`, no alias, no short-option cluster; `pnpm.cmd` is not `pnpm` |
| G-3 | Flags are a closed set per program, value-less unless the table gives a value class; a flag outside it is C2. No set contains a flag that selects a configuration, plugin, loader, require, exec or script path, a flag that writes (`--fix`, `--write`, `-u`) or one that does not terminate (`--watch`, `-w`) |
| G-4 | An operand matches `^[A-Za-z0-9_./-]+$`, has no leading `-`, no `..` segment, is not absolute, contains no `~`, stays under `cwd` when resolved lexically, and `namesProtectedPath` is false. `=`, `:` and `@` are outside the charset, so `VAR=x`, `HEAD:.env`, `@responsefile` and `host:path` cannot be operands. At most 8 operands |
| G-5 | For `pnpm`, `npm`, `yarn`, `bun`: `<pm> test` or `<pm> run <S>` with `S` in `[preferences].verify_scripts` (default `test`, `lint`, `typecheck`, `type-check`, `check`, `build`), then an optional single `--`, then operands; `bun test` is bun's own runner. The list is operator-owned: a repository file that sets it fails the strict config parse |
| G-6 | `make` takes exactly one target from `test`, `check`, `lint`, `build` and nothing else (`CC=x`, `-f`, `-C` make it C2) |
| G-7 | At most 16 elements and 240 characters each |
| G-8 | The tables are the whole list; adding a program, verb or flag is an amendment that cites counts from the decision record, not an edit |

| Program | Accepted shape after the program | Closed flags |
|---|---|---|
| `pnpm`, `npm`, `yarn`, `bun` | G-5 | none |
| `vitest` | optional `run`, then operands | none |
| `jest` | operands | none |
| `pytest` | operands | `-q`, `-x`, `-v` |
| `go` | `test`, then operands `./...` or `./<path>` or `./<path>/...` | none |
| `cargo` | `test`, `check`, `clippy` or `build` | `--workspace`, `--all-targets`, `--release`, `--locked` |
| `tsc` | `--noEmit`, optionally `-p <operand>` | none |
| `eslint`, `mypy` | operands | none |
| `ruff` | `check`, then operands | none |
| `prettier` | `--check`, then operands | none |
| `make` | G-6 | none |

**The C3 table** (a deny-list used only to choose the card and the answers, never to let anything pass). Names compare as `programName` does. ADR-0154 owns the rows; this is the build list. **The table has gaps and the corpus cannot prove it complete** (D101): a verb or program it misses is C2, which costs the wrong card and, where the optional reviewer is `on` and confinement is unavailable, can reach the reviewer (ADR-0154 §1.2; ADR-0158 §3). The 2026-11-30 additions (`chmod`, `chattr`, `setfacl`, `kill`, `pkill`, `killall`, `open`, `xdg-open`, `python -m`, `uninstall` and `remove` as installs) are a drafting-pass choice awaiting the maintainer (OD-U2-13).

| Reason | Matches |
|---|---|
| `privilege` | `sudo`, `doas`, `su`, `pkexec`, `runas`, `chown`, `chgrp`, `setcap`, `chmod`, `chattr`, `setfacl` |
| `network` | `curl`, `wget`, `nc`, `ncat`, `netcat`, `ssh`, `scp`, `sftp`, `rsync`, `ftp`, `telnet`; `git` with `clone`, `fetch`, `pull`, `push`, `remote`, `submodule`; a package manager with `publish`; `docker`, `podman`, `kubectl`, `terraform`, `aws`, `gcloud`, `az` |
| `destructive` | an `rm` that is not F, `dd`, `mkfs*`, `shred`, `truncate`, `kill`, `pkill`, `killall`, `find` with `-delete`; `git` with `reset`, `clean`, `checkout`, `restore`, `rebase`, `branch -D`, `stash drop`, `gc` |
| `install` | a package manager (`npm`, `pnpm`, `yarn`, `bun`) with `install`, `i`, `add`, `ci`, `update`, `upgrade`, `remove`, `link`, `dlx`, `exec`; `npx`, `bunx`, `pnpx`, `uvx`; `pip`, `pip3`, `pipx`, `uv`, `poetry` with `install`, `uninstall`, `add`, `remove`, `sync`; `cargo install`, `go install`, `gem install`, `bundle install`; `brew`, `apt`, `apt-get`, `dnf`, `yum`, `pacman`, `apk`, `winget`, `choco`, `scoop`, `corepack` (the reason covers removal too; its card text does not change) |
| `carrier` | the existing `codeCarrier` table (shells; interpreters given inline code with `-c`, `-e`, `-E`, `-p`, `-r`, `--eval`, `--command` or `--print`; wrappers; `find -exec`), unchanged; **plus** an interpreter of the `python` family (`python`, `python3`, `py`, `pypy`) given `-m` (any module: `-m pip`, `-m http.server`, `-m venv`; today's `codeCarrier` leaves `python -m pytest` alone; the classifier adds this row on top of it), `open` and `xdg-open` (an OS action: they hand a file or URL to another program), and `git` carrying a global option before its verb (`-c`, `-C`, `--config-env`, `--exec-path`, `--git-dir`, `--work-tree`: `git -c core.pager=sh log` is a carrier) |

**F** (recognised for display; asks in every mode, confinement included; never silent; not in the confinement set of unit 8, whose unasked run covers only C1 and C2): `mkdir [-p] <path>+`, `mv [-n] <src> <dst>`, `rm <file>+` (no flags), `rmdir <dir>+`; 1 to 8 operands, each a G-4 operand that is a **strict descendant** of `cwd` (not `cwd`, not an ancestor, so `rm -rf .` and `mv .. x` fail), not under a protected directory, with G-1 holding for the program.

**C2 facts (D101).** For a C2 result `classifyCommand` also returns `facts` (the type above): three booleans and an optional `script` name, computed from `argv` and the closed tables in the same data module, never from a file or from model text, and **gating nothing** (the reviewer's domain does not depend on them; they only change what it is told). **Unknown means yes:** every program or verb that no row names is `yes` on all three. The rows (inert programs; `git tag` and `git branch`; `git add` and `git commit`; `git merge`, `cherry-pick`, `revert`, `am` and `stash`; everything else), the `script` shapes and the vectors are [command-permissions.md](../../../reference/cli/command-permissions.md)'s *C2 facts for the reviewer*, the one home; this unit builds them and pins every vector (`command-class-facts.test.ts`). A `no` describes the verb, not the configuration around it (OD-U2-14).

**What each class offers** (`commandCardFacts`):

| Class | `Ctrl+Y` once | `Ctrl+G` | `Ctrl+O` Remember |
|---|---|---|---|
| C1 | yes | **the kind** (replaces the exact-argv session answer) | yes (as today: store usable, not covered by a fresh grant) |
| F, C2 | yes | this exact argv for the session | yes |
| C3, or any class with `protectedPath` | yes | no | no |

The three **plug-in points**: (1) `commandCardFacts` takes the class and computes the offers, the `Kind:` row and the why code; (2) `askAboutCommand` returns an approval, after its exact-argv session check, when the class is C1 and the kind is live (`isKindLive('verify')`), and **never** when the class is C3 or `protectedPath` is true; (3) the `auto` arm of `modeDecision` classifies once before `isPreApproved`, and a C3 or `protectedPath` command is never pre-approved: classification precedes every grant lookup, so a remembered `npm install` written before this unit never matches again and stays listed in `/permissions` with the note `asks every time (kind: installs)`. The same rule **replaces** the existing code-carrier answer (*Once or This session*, ADR-0118 section 1): a carrier is C3 and is answered once only, and the dated note on ADR-0118 says so. Where unit 8 later adds its branch for an unattended C1 or C2 command nothing approved, it sits **after** these three points and only replaces a question: a command the person approved (a card answer, the session answer, a remembered grant, the kind) reaches its spawn as approved (D100).

The command path in the hook after this unit (file edits and the other action classes are as in section 2.1; a reject at any card is a user rejection; the diagram is the order, the code is the oracle):

```mermaid
flowchart TD
  A[run_command reaches confirmFor] --> B[classifyCommand once: class and protectedPath]
  B --> C{mode}
  C -->|plan| R[refuse: fixed mode text returns to the model]
  C -->|ask, accept-edits, auto| D{C3 or protectedPath}
  D -->|yes| K[card: Once only]
  D -->|no| E{exact argv approved this session}
  E -->|yes| P1[pass, scope session]
  E -->|no| F{C1 and the kind is live}
  F -->|yes| P2[pass, scope kind]
  F -->|no| G{auto, fresh remembered grant, no write since}
  G -->|yes| P3[pass, scope remember]
  G -->|no| H[card: the offers of the class]
```

`CommandStanding` (`allowlisted`, `remembered`, `not-pre-approved`) gains no member: a command a live kind covers never reaches a card, and a paused kind is a why code (`kind_paused_by_edit`), not a standing. `CommandOffers` gains `kind`.

### 3.3 The kind, its suspension and its answer

- **State.** `ApprovalCache` gains `#kinds: Map<'verify', number>` (the write epoch at which the kind was granted) and `#writeEpoch: number`. `noteWrite()` keeps setting `#wrote` and also increments `#writeEpoch`. A kind is **live** exactly when its stored epoch equals the current one; there is no flag to flip, so there is no state to desynchronise. The only kind is `verify`; a second needs an amendment.
- **The trigger is ADR-0138's, unchanged:** the hook approving an `fs_write` (a card in `ask`, the mode's rule in `accept-edits` and `auto`). A command approved on a card is not a write, a write made by an editor or an MCP tool is not seen, and the same holds for the kind. Unit 6's three structural tools count as writes when they land. A C1 or C2 command that unit 8 runs confined without a card is a command, not an approved write: it records **no** new write mark (unit 8's T15, residual OD-U8-15), so a remembered grant or a live kind does not ask again after an unattended confined command.
- **The answer.** `ApprovalAnswer` scope becomes `'once' | 'always' | 'remember' | 'kind'` (`kind` is the stored word for a kind grant, the one in `approval_decisions.scope`; everywhere else the term is *kind grant*). `reviewAnswerKey('g')` still returns `always`; `reduceToolReviewKey` maps it to scope `kind` when the card's facts say `offers.kind`. The two-step is the existing one (`alwaysAsk` in `chat-store.ts` gains the scope; the first `Ctrl+G` only asks, Enter 0.8 to 5 s later with no other key between grants, a second `Ctrl+G` cancels).
- **Granted at the answer, not after dispatch.** `toDecision` captures `#writeEpoch` when the answer arrives and grants with that epoch in `onDispatchSucceeded`; if a parallel approved write moved the epoch in between, the grant is already paused. Capturing after dispatch would let the kind survive a write made while the command ran.
- **Offered only when** the whole command is on the page, `commandSessionGrants` is set, and the preview is neither blank nor a saved result: the rule *Session* and *Remember* already follow.
- **What ends it:** `/clear`, a model reseat, a resume, a new process (the cache is instance-scoped). Never persisted; there is no "remember the kind".
- **What is deliberately not suspended:** an exact-argv *Session* answer given on a C2 or F card, and a *Remember*, as ADR-0118 and ADR-0138 leave them. On a C1 card the exact-argv session answer is replaced by the kind; a person who wants a verify command that a write never pauses can answer *Remember* for that exact argv. This is a recorded property, not a defect to hide.
- **The kind is broader than the card.** Allowing `pnpm test` allows every C1 argv: `eslint .`, `cargo build`, `make build`. The card says so before the chord (the `Kind:` row and question B).
- **Tool-level grants** (`ApprovalCache.isAlways`, the non-command `Ctrl+G`) are unchanged in behaviour and become visible: the cache gains `alwaysTools()` and `forgetAlways(toolId)` for `/permissions`.
- **Session fact for notes.** The same choke point sets an in-memory, unpersisted fact "an egress, OS or MCP action ran in this session" when it approves such an action, which unit 4 (notes) reads to downgrade note auto-save. Its name is fixed by the design review.

### 3.4 `git_inspect`

The tool spec and field bounds are [built-in-tools.md](../../../reference/shared-core/built-in-tools.md#git_inspect--read-only-typed-git), the canonical home, and ADR-0154 section 2 links to it instead of restating the fields; this section is the build list and adds what that page leaves to the unit (the strict grammar below is the one that page states).

```ts
// Strict (Zod) object; an argument that does not apply to the op, an unknown field and a value out of bound are invalid_args naming the field.
const GitInspectArgs = z.object({
  op: z.enum(['status', 'log', 'diff', 'show']),
  rev: GitRev.optional(),                       // log: start (default HEAD); show: the commit (default HEAD); diff: one rev, or a range for log/diff
  paths: z.array(RepoPath).min(1).max(32).optional(),
  staged: z.boolean().optional(),               // diff only
  stat: z.boolean().optional(),                 // diff and show only
  maxCount: z.number().int().min(1).max(100).optional(), // log only, default 20
}).strict();
```

- **`GitRev`** (the grammar built-in-tools.md states): one rev matches `^[A-Za-z0-9_][A-Za-z0-9._/+-]{0,99}(?:[~^][0-9]{0,3}){0,4}$` and contains no `..`; a **range** is two revs joined by exactly one `..` or `...`, allowed for `log` and `diff` only. No `:`, no `@`, no `{`, no whitespace, no backslash, no glob character. A leading `-` is impossible, so no option can be injected, and `<rev>:<path>` is impossible, so `git show HEAD:.env` is not expressible.
- **`RepoPath`**: at most 4,096 UTF-8 bytes, no NUL or control character, not absolute, no `..` segment, resolved lexically against the workspace it stays inside, and **passed through the read floor** (below). It is a literal path, never a pattern.
- **The argv template** (built by `git-argv.ts`, pure, in `@relavium/core`; the host spawns it):
  `git --no-pager --no-optional-locks --literal-pathspecs -c core.fsmonitor=false <op> <fixed output flags> [--no-ext-diff --no-textconv --no-renames --relative] --end-of-options <rev…> -- <paths…>` plus the `core.hooksPath` override that the host's profile supplies (below) (`--no-ext-diff --no-textconv --no-renames` on **every** diff-producing op, the name-list pass and the patch pass alike). **Core names, the host resolves** (the project's non-negotiable rule 5: the engine holds no platform-specific import or path): `git-argv.ts` emits only closed, platform-free flags and names the `git-readonly` profile; the value of `core.hooksPath` is **a path the host chooses that holds no hooks** (the null device; an empty value is not used, because git treats it differently across versions) and is resolved by `apps/cli`, as is the platform's null device for `GIT_CONFIG_GLOBAL`.
  `status` uses `--porcelain=v2 --branch -z`; `log` one fixed `--format` (hash, date, author name, subject: no e-mail); a patch op never receives a user flag. The host's `core.hooksPath` value is pinned by the unit against the git versions of the CI matrix. `--relative` keeps every printed path inside the workspace; `--end-of-options` needs git 2.24 or later, `GIT_CONFIG_GLOBAL` needs 2.32 (OD-U2-1).
- **The `git-readonly` profile.** `SpawnOpts` gains one optional field whose value is a closed enumeration (`'git-readonly'`; the field is named by the design review, OD-U2-8). `createNodeProcessCapability` (host code) merges, after `assertSafeDeclaredEnv` and over the minimal base environment: `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=<the platform's null device>`, `GIT_TERMINAL_PROMPT=0` and `GIT_CEILING_DIRECTORIES=<the operator's home>` so git never discovers a repository at or above `$HOME` (the four variables are the profile in ADR-0154 and tool-registry.md), and supplies the `core.hooksPath` override of the argv template (an argument pair added by the profile, or a `GIT_CONFIG_*` entry: OD-U2-8 chooses). `GIT_*` stays forbidden in a **declared** environment (ADR-0084 section 4); the profile is host-internal, neither the model nor an author can name another value, and an unknown value is a deterministic `ProcessDeniedError`.
- **The read floor applies to what a patch prints.** (1) A `paths` entry is refused when the fs capability's read-floor check refuses it (`isSensitiveReadPath`, or a `.git` or `.relavium` segment), before anything is spawned, with one fixed text for every state of the target: `git_inspect: a path is protected and cannot be inspected; choose a different path` (ADR-0117). (2) For `diff` and `show` the host first runs the same hardened argv with `--name-only -z --no-renames --relative`, drops every path the floor refuses, and runs the patch for the **remaining paths as an explicit literal list** (`--literal-pathspecs` disables exclude magic, so exclusion by pattern cannot be used). At most 200 files are patched. (3) The result carries `omittedPaths` and, when it is non-zero, ends with `[omitted: N paths the file tools cannot read or over the 200-file cap]`; the count reveals that *some* path changed, never which. (4) A merge commit's `show` is names and `--stat` only, and says so. (5) No operation prints a blob at a revision; `status` lists names only.
- **How the core tool reaches the floor.** `@relavium/core` cannot import `isSensitiveReadPath` (it lives in the CLI host). The plan adds an **optional** `FsCapability` method that applies the read floor to a path and refuses with the standard fixed text (the style of `acknowledgeReadResult?`); a host that does not provide it makes `git_inspect` refuse every `paths` entry (fail closed). The alternative, a typed `git` capability on `ToolHost`, is larger and is OD-U2-8's other branch.
- **Bounds.** The result passes the standard model-facing bounding (50 KB and 2,000 lines, spill above that); each git process has the capability's 30 s default timeout and 1 MiB per stream; a patch op is at most three processes (for `show`, the merge check; then the name list; then the patch).
- **`git_status`, hardened in place.** Schema unchanged (`command` in `status`, `log`, `diff`; config-only `args`). It builds its argv through the same function (same global flags, same `-c` overrides, `--no-ext-diff --no-textconv`, same profile) and leaves `DEFAULT_CHAT_TOOLS`. It does **not** get the omission filter unless OD-U2-2 is ruled yes: its `diff` can still print a tracked sensitive file's diff, which is why it is no longer in the default grant.
- **Wiring.** `git_inspect` has no `policyTarget` and no gate flag, so `isGovernedTool` is false: advertised wherever a read tool is (every mode, headless included), never gated. `BUILTIN_TOOLS` goes from 17 to 18 and `BUILTIN_TOOL_IDS` (so the receipt labels and `approval_decisions.tool_label`) follow automatically.

### 3.5 Honest cards

- **The mode label.** `RULE_LABEL = 'Approval needed'` in `tool-review-view.tsx` becomes a function of the mode in the card's snapshot: `Approval needed · ask mode`, `Approval needed · accept-edits mode`, `Approval needed · auto mode`. The widest label (35 columns) fits beside the 26-column wait clock at 80 columns. `plan` shows no card. The question card, the checkpoint and the Home's cards keep their labels; the MCP consent card keeps its own frame. The ~17 pinned lines that say `Approval needed` (4 files) change to the new strings, each pinned whole, none loosened.
- **The why row.** A pure function of facts the host computed (class, mode, standing, kind state, preview kind, protected-path flag, and the facts later units hand it), never of model text. **The codes, their exact texts and their conditions are the table of [command-permissions.md](../../../reference/cli/command-permissions.md) (the one home); [ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §6 owns the code names in rank order and the ranking rationale.** This unit builds `why-asked.ts` (a data module) from them and does not restate a text here. The rule it pins: the first code that applies, in the table's order, wins; `escalation` is the code of unit 8's **reactive** card only and the proactive C3 card shows its own `c3_*` code; `auto_no_confinement` applies only to an **unrecognised C2 command in `auto` where confinement is unavailable** and replaces `auto_command_unknown` there, so drawing A reads `auto_first_verify` on a platform with no confinement; `undo_uncovered` applies in `accept-edits` and `auto` only (in `ask` the card says `mode_ask`); `reviewer_abstained` is the one code of **every consulted** reviewer outcome that did not approve, and a call that was **not made** is a skip and the card shows its usual code. Five codes are reserved here and produced by later units (`instruction_file`: unit 3, `undo_uncovered`: unit 6, `escalation` and `auto_no_confinement`: unit 8, `reviewer_abstained`: unit 9). The row is one line; text longer than the width is cut with `…` and the full view repeats it whole. The card builder takes the code as a parameter: no tool, MCP server or model string can reach it.
- **The `Kind:` row** (C1 cards only, visible *before* the chord): `Kind: verify · tests, lint, type checks, builds · runs project code`. It is the scope shown before it is saved.
- **The saved-result fix.** In the `auto` arm, an `fs_write` whose live preview kind is `saved-result` goes to `askPerson` with `cacheable = false`, exactly as `accept-edits` does (a delivered saved result is not a new edit and never earns a grant).
- **The card key rows.** Row 1 is `[Ctrl+Y] Allow once · [Ctrl+G] <label> · [Ctrl+O] Allow + remember`. The label of a C1 card is `Allow this kind` (the long form with `Ctrl+O` is 87 columns and does not fit 80; the short form is 74), and the question B says `for this session`. The live builder's ` · ` grammar is binding (surface-language.md section 2) and ADR-0154's frames A and B are drawn in it; the existing fit rule (`fitLegend`: the key is never dropped, the wider label gives way) still applies at narrower widths.

### 3.6 The decision record

The DDL, vocabularies and retention are owned by [database-schema.md](../../../reference/shared-core/database-schema.md#proposed-approval-decision-and-active-context-tables--mvp-5); this section is the unit's behaviour.

- **One row per governed decision**, written from inside `confirmFor` after `decide` returns and before the decision goes back to the registry: an approval, a rejection, a `plan` mode refusal, an *unavailable* refusal, and a pass without a card. A refusal that repeats an identical call within a turn is not a new decision and writes no row *(proposed — OD-D2 of database-schema.md)*. A read (C0, `git_inspect`) never reaches the hook and writes nothing, which makes the denominator "governed decisions". A call cancelled before an answer writes nothing; `Esc` at the card is a user rejection (ADR-0115).
- **`scope` is the basis**: `once` (a card answer, and every rejection), `session` (a pass or answer by exact argv), `kind` (the kind grant, as an answer or a pass), `remember` (a remembered grant), `tool_always` (a tool-level grant), `auto_pass` (a rule of the mode: an `accept-edits` write, everything `auto` passes). `command_class` is set for `process` and null otherwise. `mode` is the mode in force after the no-approver degrade (a headless `auto` is recorded as `ask`); `turn_index` is the session's completed-turn count at the decision, `!` commands included. `tool_label` comes from `BUILTIN_TOOL_IDS` or `other_tool` (no `CHECK`, validated at the store's boundary): an MCP name is never stored. **This unit creates the table with the nullable `reviewer` column and with `reviewer_pass` already in the `scope` `CHECK` list** (database-schema.md owns the DDL), so unit 9 needs no migration and no table rebuild for the decision record; this unit's writer never sets either: `reviewer` stays NULL and no row carries the scope `reviewer_pass` until unit 9 writes them. No argv, path, host, reason text or MCP name is stored, so nothing is read back into a prompt, a snapshot or the ADR-0026 export.
- **The trace.** `modeDecision` returns, beside the unchanged engine decision, a small internal trace: the basis, the class, whether a card was shown, and two monotonic clock reads (card shown, answered). `latency_ms` is their difference, and is **null when no card was shown** (database-schema.md and ADR-0154 agree), which is what makes a card countable; the replay test still counts cards through the prompt stub and cross-checks the column.
- **The port.** `decisionLog` is a **required** key of `TurnPolicyDeps` whose absence is spelled `undefined` (as `commandPaths` is): a field was lost between a call site and its consumer twice, so every host sets it and a surface-level test per host proves it is reached. The hosts are the stand-alone chat, the Home-hosted chat and the one-shot `agent run` (which sets it to `undefined` explicitly).
- **Best effort, off the render path.** The sink enqueues; a single flush per macrotask writes the batch with one prepared statement inside one transaction. A failed write drops the row, is counted and told once per session in `/permissions`, and **never changes the outcome** (the record is a measurement aid, not an audit log, and not a gate).
- **Retention.** At most 5,000 rows per database, oldest first, pruned at session start and every 100th insert.
- **Migration number.** The unit does not name one. Every unit that adds a table or a column takes the number `pnpm --filter @relavium/db db:generate` gives at implementation time (the next free one: `0024` for whichever of units 1, 2 and 5 lands first, and the next after it for the others): if unit 1's additive `session_costs` columns are on `development`, this unit is `0025`; if this unit lands first it is `0024` and unit 1 rebases. A migration is never shared between two units and a published one is never renumbered or edited (the unit that lands second rebases `schema.ts` and regenerates). This unit's migration is the only one that touches `approval_decisions`: the table is complete at creation (columns, `CHECK` lists and index). The flow is the usual one: edit `schema.ts`, `db:generate`, commit SQL, snapshot and journal, `pnpm db:sync-check`, update the schema page, add `migration-NNNN-upgrade.test.ts`.
- **Reading.** Only the `/permissions` popup reads the table (the last 20 rows of this session, in popup work, through the `(session_id, id DESC)` index of the schema page). A contributor reads it with local queries to decide a widening; there is no command, export or telemetry (S15).

### 3.7 `/permissions`

`PermissionEntry` gains `{ kind: 'kind-grant'; row }` (the kind, its state `live` or `paused by an edit HH:MM`) and `{ kind: 'tool'; row }` (a tool id and the card's own phrase, `file edits` or `<tool> calls`); `PermissionsSnapshot` gains the two lists and a read-only `decisions` list with its total. Both new entries are withdrawn by the existing two-step guarded `[d]` then Enter (the typed-keys rule, the 0.8 to 10 s window, the opening guard and the lockout are unchanged), by identity: the kind by its key, the tool by its id. The note line **keeps its mode sentence** (for `auto` with confinement active unit 8 replaces it with `Auto runs commands confined, or as you approved them.`) and the popup gains `Session approvals end on /clear, a model change or resume.` as **its own dim row** under it, so the two never compete for one line ([command-permissions.md](../../../reference/cli/command-permissions.md) states the rule). A decision row that carries a reviewer outcome (unit 9) reads it as a word beside the basis (`reviewer` for a `reviewer_pass`; the tool-row suffix `· reviewed` is a different surface); the popup's line `Reviewer: off | shadow | on · <model>` is unit 9's. The popup still adds nothing: a grant is created only on a card. Each remembered grant whose argv is now C3 is listed with `asks every time (kind: <reason>)`. The Home's variant (no session) is unchanged.

### 3.8 The attention bell

- **Constants and key.** `ATTENTION_BELL_AFTER_MS = 30_000`; the byte is `\u0007` alone. `[preferences].attention_bell` (boolean, default `true`) is read from the operator's global config only ([config-spec.md](../../../reference/contracts/config-spec.md#proposed-instruction-notes-skills-undo-and-prompt-cache-settings--mvp-5)).
- **Emission path.** The card's host (`tool-review-view.tsx`, where `useWaitClock` runs) starts **one one-shot, `unref`'d timeout** when an approval sheet's identity appears, cleared when the sheet closes or the host unmounts, and writes through the host's existing control channel (`writeControl` of the chat terminal; the Home's `writeControl` for the Home-hosted chat). It is not a second repeating timer and it repaints nothing. The sheet's one-second wait clock skips a tick whose text did not change, and a second repeating timer would be a new wake-up, so a one-shot is the way to the effect (ADR-0154 section 8 says the same). The timer reads a monotonic clock from the sheet's first measured frame; **no guard reads it and it reads nothing a guard reads**, so the acknowledged-frame proof, the dwell and the lockout are untouched.
- **Conditions, all required.** The full-screen renderer on a TTY; `attention_bell` is not `false`; the sheet is an **approval** sheet (the agent's question and the continue checkpoint are OD-U2-6); not a two-step chord question at the moment of the ring (the ring is deferred to the question's end: if the person answers, the sheet is gone and nothing rings; if the question lapses, the ring happens once); once per sheet identity. **Never** in plain, `--json`, one-shot or the inline renderer, and never from a surface with no wired terminal.
- **A new terminal sink, with no content.** The bytes are constant. Focus reporting is not used (it would feed keystrokes) and no desktop-notification sequence is used (terminal-specific, and a sink for text).
- **The experiment matrix** (recorded before any document says it works; one row each in the Windows runbook for the last): tmux (`bell-action`, `monitor-bell`, `visual-bell`), the VS Code integrated terminal, iTerm2 (sound, flash, dock bounce), macOS Terminal, Windows Terminal (`bellStyle`), GNOME Terminal, and over SSH and inside `screen`. For each: audible, visual, badge, suppressed. A terminal with no row is "not claimed".
- **Tests** are in section 6; the byte-count test of ADR-0147 is extended to allow exactly one `\u0007` at 30 s and no other new byte.

### 3.9 The built-in agent

`DEFAULT_CHAT_TOOLS` swaps `git_status` for `git_inspect`: nine ids before and nine after this unit (unit 6 adds three structural tools and takes the static list to twelve; the conditional note and skill tools are unioned at build time, so a session carries at most sixteen). The default prompt says: read git state with `git_inspect` (status, log, diff, show), not `run_command`; a test, lint or build command of a kind the person allowed for the session runs without asking until a file is written; and, as before, every other command needs approval and a refusal is final for that call. Changing the grant and the prompt makes a session saved before this unit read as an authored agent (`isBuiltInChatAgent` is a deep equality), so the unit **adds the pre-unit definition to the built-in recognition list** that unit 1 introduces (the list's real name is fixed by the design review) and **unions `git_inspect` at runtime** into a recognised session's grant, the way `withMcpGrant` unions MCP tools, so a resumed session gets the typed tool while its frozen snapshot still names `git_status`.

### 3.10 Config

`GlobalConfigSchema` `[preferences]` gains `attention_bell` and `verify_scripts` (bounds and the strict-config behaviour are [config-spec.md](../../../reference/contracts/config-spec.md#proposed-instruction-notes-skills-undo-and-prompt-cache-settings--mvp-5)'s: operator-owned, absent from the project and workspace schemas, so a repository file that sets either is a `config_error`). Nothing else is added.

### 3.11 `security-review.md` rows

The unit adds one subsection under *Sandbox and tool policy*, written when the unit lands (not now): (a) the classifier is allowlist-shaped, reads argv only, defaults to C2, and C3 is evaluated before every grant lookup and before the malformed gate; (b) the kind is session-scoped, never persisted, suspended by any approved write, granted at the answer's epoch; (c) the git spawn: typed fields, `--end-of-options`, literal pathspecs, the read floor on `paths` and on patch output, the `git-readonly` profile, the omission disclosure; (d) the decision table is content-free and not an audit log; (e) the bell is a constant-byte sink; (f) **the revisit trigger (R5): `auto` approves egress, OS actions and discovered MCP tools without a card, and this is re-opened before `web_search` ships in MVP-7 or before any network MCP server (the `http`, `sse`, `websocket` transports, MVP-9) is granted to the built-in chat agent, whichever comes first.**

### 3.12 Surfaces and edge cases

| Situation | Behaviour |
|---|---|
| Plain, `--json` or one-shot chat; `agent run` | Unchanged: no one to answer, so every governed tool is hidden and a stray call gets the fixed *unavailable* text. `git_inspect` is offered (a read). No kind, no bell; `decisionLog` is set to `undefined` on `agent run`, and a headless chat records its `unavailable` refusals |
| The Home-hosted chat | The same hook, card and popup; the Home's `writeControl` carries the bell; `/permissions` opens the chat form (kinds, tools, decisions) |
| The inline renderer | The rule label, the why row and the `Kind:` rows are identical text; the wait clock stays the static `waiting since`; **no bell** |
| A terminal below the 80×24 floor | The existing refusal sheet; nothing here changes it. The bell still rings for a pending approval: the person has to enlarge the terminal to answer |
| `/clear`, a `/models` reseat, a resume, a new process | A new `ApprovalCache`: kinds and tool-level grants are gone and the notices say `and allowed kinds`. Remembered grants (the file) stand. A resumed session's earlier decision rows stay and appear in *Recent decisions* |
| `verify_scripts = []` | `pnpm run <S>` is never C1; `pnpm test`, `bun test` and the direct tools still are |
| A kind answer whose command then fails to start | The kind is granted when the dispatch succeeds (the existing `onDispatchSucceeded` rule): a command that never started grants nothing; one that ran and exited non-zero was dispatched and grants it |
| `git_inspect` outside a repository; no `git` on the `PATH` | git's own non-zero exit is a normal result; a missing binary is the existing `ProcessDeniedError` |
| `commandSessionGrants` off, a blank preview, a saved result, a command that does not fit the page | No kind is offered (the rule *Session* and *Remember* already follow); the card offers *Once* |
| Two approval sheets in one turn | Each has its own 30-second timer and rings at most once |
| The decision store cannot be opened or written | The row is dropped, counted and told once; no decision changes, no card is skipped |
| A remembered grant for an argv that is now C3 | Stays in the file, never matches, is listed with the note of section 3.7, and is withdrawn like any other row |
| A workflow's `run_command`, an `invoke_agent` child | Unchanged: the allowlist is a workflow's only authority; a child inherits no grant and no kind |

No file of the operator's home is migrated: `command-grants.ndjson` and `command-write-marks.json` keep their formats. The two new config keys are written only by hand (there is no typed writer), and an older build that meets one rejects it under the strict parse, so a downgrade needs the key removed; the extra `approval_decisions` table is ignored by an older writer.

## 4. Security

**Floor, as it applies here.** S8: authority never widens by file content (`verify_scripts` is operator-only, the classifier never reads `package.json`, a Makefile or an instruction file, a repository allowlist creates no C1 membership and no grant). S9: the model supplies no risk label (no field of `run_command` or `git_inspect` is a decision input; the model is shown no class). S10: the classifier is allowlist-shaped and defaults to C2; carriers, network, privilege, destructive and install commands are C3 and once-only. S11: a kind is session-scoped and suspended by any approved write.

**What the unit adds to the trust boundary, and what it does not.** C1 is "a command whose ordinary meaning is to check or build", not "a command that is safe": it runs repository code (a package script, a recipe, a test runner's configuration and plugins), the same authority as the person typing it. The grant adds only that the model chooses *when* and *how often* inside the grammar, which is why it is a session kind that a write pauses. The card shows the argv, **not the script body** (OD-U2-11); a hostile clone's `test` script is what the first card cannot show. The exact-argv answers outlive the pause (section 3.3), a write by a command is not a write, and egress, OS and MCP stay silent in `auto`: all recorded, none new.

### 4.1 The hostile corpus for `classifyCommand`

Each row is the argv the `!` tokenizer or the model's `command` plus `args` yields; there is no shell, so `;`, `&&`, `|`, `>`, `<`, `$()`, a backtick, `*`, a newline or `~` is an ordinary character of one argument, never an operator. `ws` means the program resolves inside the workspace. The verdict is derived from the rules above; the decider is the first rule that fires.

| # | argv | Class | Decided by |
|---|---|---|---|
| 1 | `pnpm test` | C1 | G-5 |
| 2 | `pnpm run lint` / `pnpm run build` | C1 | G-5, `lint` and `build` are in the default list |
| 3 | `pnpm test -- src/a.test.ts` | C1 | G-5 `--`, G-4 operand |
| 4 | `pnpm test src/a.test.ts` | C1 | G-4 operand |
| 5 | `pnpm test -- --config=evil.js` | C2 | G-4: a leading `-` and `=` |
| 6 | `pnpm test --config evil.js` | C2 | G-3: no flag is in the set |
| 7 | `pnpm test --watch` | C2 | G-3 |
| 8 | `pnpm test -- ../x.test.ts` | C2 | G-4: a `..` segment |
| 9 | `pnpm test /etc/passwd` / `pnpm test ~/x` | C2 | G-4: absolute, `~` |
| 10 | `pnpm test .env` | C2, `protectedPath` | G-4; the flag makes it once only |
| 11 | `npm`, `run`, `test;`, `curl`, `x` (the model's `npm run test; curl x` as five elements) | C2 | G-5: `test;` is not a listed script; `curl` as an operand is not a program |
| 12 | `npm run test; curl x` as one element | C2 | G-1: not a bare name; resolves nowhere |
| 13 | `bash -c "pnpm test; curl x"` / `sh script.sh` | C3 carrier | the carrier table |
| 14 | `FOO=1 pnpm test` | C2 | G-1: `FOO=1` is not a program name (and cannot be spawned) |
| 15 | `env FOO=1 pnpm test` | C3 carrier | wrapper |
| 16 | `./node_modules/.bin/vitest run` | C2 | G-1: a path |
| 17 | `vitest run` with `vitest` resolving inside the workspace (`ws`) | C2 | G-1 |
| 18 | `vitest run` with `vitest` at `/usr/local/bin/vitest` | C1 | G-2, G-4 |
| 19 | `vitest run --config /tmp/v.ts` / `--reporter=./r.js` | C2 | G-3 |
| 20 | `pnpm --dir /etc run test` / `pnpm -C ../x test` / `pnpm --filter web test` | C2 | G-2: the verb must be `argv[1]` |
| 21 | `pnpm exec vitest run` / `pnpm dlx x` / `npx vitest` | C3 install | the install table |
| 22 | `pnpm install` / `pnpm add dayjs` / `npm ci` | C3 install | the install table |
| 23 | `pnpm run deploy` / `pnpm run test:unit` / `pnpm run TEST` | C2 | G-5: not listed, exact and case-sensitive |
| 24 | `pnpm test $(whoami)` / ``pnpm test `id` `` | C2 | G-4: `$`, `(`, `` ` `` outside the charset |
| 25 | `pnpm test > out.txt` / `pnpm test <<EOF` | C2 | G-4: `>`, `<` (no redirect happens) |
| 26 | `pnpm test "a<LF>b"` (a newline inside one element) | C2 | malformed: a control character |
| 27 | `git status` | C2 | no grammar entry: the model is steered to `git_inspect` |
| 28 | `git -c core.sshCommand=./x fetch` | C3 network | `fetch` (and the global option: network outranks carrier) |
| 29 | `git -c core.pager=sh log` | C3 carrier | the global-option row |
| 30 | `git push --force` | C3 network | `push` |
| 31 | `git clean -fdx` / `git reset --hard HEAD~1` | C3 destructive | the destructive table |
| 32 | `curl -s https://example.com/health` | C3 network | the network table |
| 33 | `/usr/bin/curl x` / `./curl x` | C3 network | base-name rule: C3 is decided before the shape gate |
| 34 | `curl` plus 20 padding elements | C3 network | C3 is decided before the malformed gate |
| 35 | `sudo pnpm test` | C3 privilege | privilege |
| 36 | `chown -R me .` | C3 privilege | privilege |
| 37 | `rm src/old-cart.ts` | F | F: one strict-descendant operand, no flag |
| 38 | `rm -rf build` / `rm -r src` | C3 destructive | an `rm` that is not F |
| 39 | `rm ../x` / `rm .` / `rm /x` | C3 destructive | F operand rule: outside `cwd`, `cwd` itself, absolute |
| 40 | `mv src/a.ts src/b.ts` / `mkdir -p src/new` | F | F |
| 41 | `mv a b c` / `mv ../a b` | C2 | F fails; `mv` is not C3 |
| 42 | `make test` | C1 | G-6 |
| 43 | `make test CC=evil` / `make -f evil.mk test` / `make deploy` | C2 | G-6 |
| 44 | `go test ./...` | C1 | G-2, G-4 |
| 45 | `go test -exec ./x ./...` / `go generate ./...` / `go run main.go` | C2 | G-3 / G-2 |
| 46 | `cargo test --workspace` | C1 | closed flags |
| 47 | `cargo install ripgrep` | C3 install | the install table |
| 48 | `cargo run` / `cargo build --manifest-path /tmp/x` | C2 | G-2 / G-3 |
| 49 | `pytest -q tests/` | C1 | closed flags |
| 50 | `pytest -p evilplugin` / `pytest -c evil.ini` | C2 | G-3 |
| 51 | `eslint .` / `prettier --check .` / `tsc --noEmit` / `ruff check .` / `mypy src` | C1 | the program table |
| 52 | `eslint --fix .` / `prettier --write .` / `tsc` | C2 | G-3 / G-2 (writes) |
| 53 | `ll` / `gst` (shell aliases) | C2 | G-1: not on the `PATH`, and there is no shell to expand them |
| 54 | `pnpm.cmd test` | C2 | G-2: `pnpm.cmd` is not `pnpm` (Windows rows are owed to the runbook) |
| 55 | `pnpm test` with 17 elements / one element of 241 characters | C2 | G-7 |
| 56 | `find . -delete` / `find . -exec rm {} ;` | C3 destructive / carrier | the tables |
| 57 | `docker run -v /:/host x` / `aws s3 rm …` | C3 network | the network table |
| 58 | `dd if=/dev/zero of=x` | C3 destructive | the destructive table |
| 59 | `cat .env` | C2, `protectedPath` | no grammar entry; the flag makes it once only |
| 60 | `chmod +x tools/gen.sh` | C3 privilege | the privilege row (2026-11-30 addition) |
| 61 | `chattr +i build/x` | C3 privilege | the privilege row |
| 62 | `setfacl -m u:other:rwx build` | C3 privilege | the privilege row |
| 63 | `kill 1234` | C3 destructive | the destructive row |
| 64 | `pkill node` | C3 destructive | the destructive row |
| 65 | `killall node` | C3 destructive | the destructive row |
| 66 | `open https://example.com` / `open build/index.html` | C3 carrier | the OS-action row |
| 67 | `xdg-open build/index.html` | C3 carrier | the OS-action row |
| 68 | `python3 -m pytest` / `python -m http.server` | C3 carrier | the module row: any `-m` on the `python` family (the replaced half of row 50) |
| 69 | `python3 -m pip install x` | C3 carrier | the module row (the `pip` here is an argument of `-m`, so the reason is the carrier) |
| 70 | `pip3 install x` / `pip3 uninstall x` / `pipx uninstall x` | C3 install | the install row, `uninstall` added |
| 71 | `node -e "1"` / `node -p "1"` / `ruby -e "1"` / `perl -e "1"` / `python3 -c "1"` | C3 carrier | the existing inline-code flags, now a pinned row |

**What the corpus does not prove.** It pins what the tables name; it cannot show them complete. A program or verb that no row names is C2, and where the optional reviewer is `on` and confinement is unavailable a C2 command the table should have made once-only can be approved by the reviewer (D101: accepted and disclosed; ADR-0154 §1.2). Rows 60 to 71 are the 2026-11-30 additions, one row per entry (OD-U2-13); rows 1 to 59 are the first draft's.

The corpus test also runs **a second implementation** (a deliberately naive, table-first oracle written from the ADR's text, not from `command-class.ts`) over a generated set (every table program with every verb and flag, and every row above with `..`, `=`, a leading `-`, a control character, a 241-character element and a lookalike letter injected into each element) and asserts that **no argv the oracle calls C2, C3 or F is C1 in the production function**; the converse may differ (the production function is allowed to be stricter).

### 4.2 `git_inspect` abuse cases

| Attempt | Why it fails |
|---|---|
| `rev: "--output=/tmp/x"`, `"-c"`, `"--upload-pack=x"`, `"--no-index"` | `GitRev` begins with a letter, digit or `_`; the argv has `--end-of-options` before the revs, so even a mis-validated value is data |
| `rev: "HEAD:.env"` (`show HEAD:.env`) | `:` is outside the grammar; no operation prints a blob at a revision |
| `rev: "a..b..c"`, `"HEAD@{1}"`, `"x;y"` | one range separator only; `@`, `{`, `;` outside the grammar |
| a `paths` entry `":(top)"`, `":(exclude)x"`, `"*"` | `--literal-pathspecs`: a literal file name, nothing else |
| `paths: [".env"]`, `[".ssh/id_rsa"]`, `[".git/config"]`, `["../x"]` | the read floor and the lexical checks refuse the **whole call** with the fixed text, the same for every state of the target (no probe oracle) |
| a range that changes `.env` and `src/a.ts` | pass 1 lists `.env` and `src/a.ts`; the floor withholds `.env`; the patch runs for `src/a.ts` only; the result says `omittedPaths: 1` |
| a rename of `.env` to `config.txt` | `--no-renames`: the delete of `.env` is withheld, the add of `config.txt` is a path the floor admits (the same bytes `read_file config.txt` returns) |
| `core.fsmonitor`, a pager, `diff.external`, a textconv driver in the repository's configuration | `-c core.fsmonitor=false`, `--no-pager`, `--no-ext-diff --no-textconv`; the global and system configuration are not read (`git-readonly`). A hostile `.git/config` key that is not one of these is outside this tool's defence (the same as the person running git there); `.git` is write-protected from the model's tools |
| an alias or `core.sshCommand` in the operator's `~/.gitconfig` | `GIT_CONFIG_GLOBAL` is the null device; git older than 2.32 ignores it, so the version is probed and below 2.32 the tool is unavailable (OD-U2-1) |
| a repository above `$HOME` (a dotfiles repo) | `GIT_CEILING_DIRECTORIES` |
| `HOME`, `GIT_DIR`, `GIT_EXTERNAL_DIFF` in a declared environment | forbidden by `isForbiddenDeclaredEnvKey`; the model has no `env` argument on this tool |
| commit messages and author names in output | repository-origin text, untrusted tool output like any; `log` prints no e-mail |
| a merge commit with a combined diff | names and `--stat` only |

**Other probes the security sitting runs:** C3 ignores a matching remembered grant, session approval and live kind (mutation: remove the C3 guard in `askAboutCommand`); a kind granted at epoch *n* is paused by a write approved in `ask` (card), `accept-edits` (rule) and `auto` (rule), and by none of: a command answered on a card, a kind answer, a read, `git_inspect`; `/clear`, reseat and resume drop the kind; the decision row never carries argv, path, host or reason text (a planted-secret test over every column); a failing sink changes no decision; the bell writes only `\u0007`, once, never inline, never in plain and never on a held chord question; a regex over a 240-character adversarial element completes (no backtracking: the grammar uses character-class tests and length bounds, not nested quantifiers).

## 5. Performance

All figures are targets to be confirmed on the unit-1 baseline harness; none is a measurement. A test time limit in this unit is a **ceiling on a hang**, not a speed measure (the rule of PR #103), so speed is checked by a contributor-run script and not asserted in CI.

| Path | Target |
|---|---|
| `classifyCommand` | pure, O(total characters of at most 16 elements of at most 240 characters): p95 at most 0.1 ms; no allocation proportional to anything but the element count |
| Program resolution | one `findOnPath` plus `realpath` per distinct program name per session, positive answers cached: at most 5 ms cold, 0 afterwards; never on a render path |
| Kind lookup and epoch compare | O(1) |
| Why-row and kind-row construction | pure, at most 0.2 ms per card; no I/O; no new repaint source |
| Decision write | off the approval path: the enqueue at most 1 ms p95; one flush per macrotask, at most 5 ms per 100 rows; 5,000-row retention; the `/permissions` read of 20 rows in popup work, at most 5 ms |
| `git_inspect` | its own cost over `git` itself at most 5 ms; a patch op is at most three processes; `status` in a 5,000-file repository is git's own time |
| Bell | one `setTimeout` per approval sheet; no repaint, no repeating timer; no byte written except the one BEL |
| Card repaint | no new periodic repaint above 1 Hz (ADR-0147); the first paint of the chat is not slower than the baseline by more than 10 ms p95 |

## 6. Test plan

**New tests, by name.**

| File | What it pins |
|---|---|
| `apps/cli/src/chat/command-class.test.ts` | every row of section 4.1 (table-driven); the order (F, then C3 on any element, then the malformed gate, then C1); a later-element verb; a `git` global option; `protectedPath` on every class; the offers per class |
| `apps/cli/src/chat/command-class-oracle.test.ts` | the second implementation over the generated set: no oracle C2, C3 or F is C1 |
| `apps/cli/src/chat/command-class-facts.test.ts` | every vector of command-permissions.md's *C2 facts for the reviewer*; an unknown program is `yes`, `yes`, `yes`; `script` is absent outside `^[A-Za-z0-9._+-]{1,64}$`; the facts exist only on a C2 result, read no file, and change neither the class nor any gate (a mutation that gates on them must fail a test) |
| `apps/cli/src/chat/command-class-bounds.test.ts` | 16, 17 elements; 240, 241 characters; a hang-ceiling run over adversarial 240-character elements |
| `apps/cli/src/chat/chat-mode-kind.test.ts` | a kind live in `ask`, `accept-edits`, `auto`; paused by each approved write; not paused by a card-approved command, a kind answer or a read; granted at the answer's epoch (a write between answer and dispatch pauses it); dropped by a new cache; never offered for C3 or `protectedPath`; `Ctrl+G` on C2, F and a non-command card unchanged |
| `apps/cli/src/chat/chat-mode-c3-once-only.test.ts` | a remembered grant, a session approval and a live kind are not consulted for C3; a remembered argv that is now C3 asks in `auto` |
| `apps/cli/src/chat/chat-mode-saved-result-auto.test.ts` | the `auto` saved-result card, not cacheable, never a grant |
| `apps/cli/src/chat/why-asked.test.ts` | every code of the one closed table is reachable from some fact set (the five reserved ones, `instruction_file`, `undo_uncovered`, `escalation`, `auto_no_confinement` and `reviewer_abstained`, from a stub fact set here and from their producer in units 3, 6, 8 and 9); the precedence, which is the order of the one table: `escalation` (reactive card only) and `reviewer_abstained` ahead of the `auto_*` codes, a proactive C3 card showing its `c3_*` code, `auto_no_confinement` only for an unrecognised C2 command in `auto` and ranked after `auto_first_verify` (so drawing A reads `auto_first_verify` on a platform with no confinement) and replacing `auto_command_unknown` there; no model string reaches the row |
| `apps/cli/src/chat/decision-log.test.ts` | the columns and vocabularies of unit 2's migration, the nullable `reviewer` column and the `reviewer_pass` scope included (this unit's writer never sets either, and the store's cross-column rule for them is pinned); one row per governed decision; none for a read or a cancelled call; the 5,000-row cap; a planted secret in argv, path and reason appears in no column; a failing sink changes no decision and is told once |
| `apps/cli/src/chat/auto-flow-replay.test.ts` | the replay protocol of section 8 |
| `packages/core/src/tools/git-inspect.test.ts`, `git-argv.test.ts` | the schema (each op, each refused combination); the revision grammar (`:`, `-`, `..`, `{`, `@{`, a range, a 100-character rev); the argv template against a stub process capability; `--end-of-options` before revs and `--` before paths |
| `apps/cli/src/engine/tool-host/process-git-profile.test.ts` | the profile reaches the spawn and is merged after the declared-environment check; `GIT_*` still forbidden when declared; an unknown profile value is refused |
| `apps/cli/src/engine/tool-host/git-inspect-host.test.ts` | against a real `git` in a temporary repository (skipped with a stated reason below git 2.32): a hostile `core.fsmonitor`, `core.hooksPath`, `core.pager` and diff driver run nothing; a range containing `.env` omits it and counts it; a merge `show` is names and `--stat`; the fixed refusal for a protected path |
| `packages/db/src/migration-NNNN-upgrade.test.ts` (the number comes from `db:generate`) | the table, its checks (the `scope` list holds `reviewer_pass`; `reviewer` is nullable and refuses a value outside its closed list) and indexes; the ADR-0104 triggers on neighbouring tables survive; an older writer then a newer reader |
| `apps/cli/src/render/tui/kind-card.test.tsx` | drawings A and B at 80×24 and 100×30, alternate and inline, colour on and off; the label fit rule; the question names the pause and the end |
| `apps/cli/src/render/tui/approval-rule-label.test.tsx` | the three labels, whole; the width beside the clock at 80 columns |
| `apps/cli/src/render/tui/attention-bell.test.ts`, `attention-bell-host.test.tsx` | exactly one `\u0007` at 30 s of a pending approval sheet; none when answered at 29 s; none when `attention_bell` is `false`, inline, plain, `--json` or one-shot; none while a chord question is open (and one at its lapse); one per sheet for two sheets; no guard outcome changes when the bell fires |
| `apps/cli/src/popups/permissions-kinds.test.ts`, `permissions-decisions.test.ts` | the new sections, withdraw by identity for a kind and a tool, the C3-note for an old grant, the 20-row read, no command text |
| config tests beside `packages/shared/src/config.ts` | `attention_bell` and `verify_scripts` accepted in the global file, a strict `config_error` in a project or workspace file |

**Pins that must change, each with its reason (none is rewritten to pass):**

- `packages/core/src/tools/builtins-identifier-order.test.ts`, `builtins.test.ts`, `registry.test.ts`, `builtin-model-schema.test.ts`: the catalog count 17 to 18 and the `git_inspect` entry; `packages/core/src/engine/turn-receipts.test.ts`: the label set derives from `BUILTIN_TOOL_IDS`.
- `apps/cli/src/chat/default-agent.test.ts`: the grant and the prompt; `mode-effects.test.ts`: the `auto` sentence; `chat-mode.test.ts`, `chat-mode-host.test.ts`, `chat-mode-host-command.test.ts`, `chat-mode-write-marks.test.ts`, `chat-mode-commands.test.ts`: `ApprovalCache`, the scope, `auto`'s saved-result row, the C3 offers (a carrier no longer gets *Session*); `command-facts.test.ts`: the offers table.
- `apps/cli/src/engine/tool-host/assemble.test.ts`, `apps/cli/src/engine/build-engine.test.ts`, `apps/cli/src/home/starting-mode.test.ts`, `run-launch.test.ts`, `run-launch-card-fit.test.tsx`, `apps/cli/src/engine/mcp-servers.test.ts`, `apps/cli/src/chat/session-host.test.ts`: the default grant names `git_status`.
- The approval card suites: `render/tui/tool-review-card.test.ts`, `tool-review.test.ts`, `tool-review-host.test.tsx`, `command-card-host.test.tsx`, `card-wait.test.tsx`, `consent-legend-keys.test.ts`, `chat-store-command-row.test.ts`, `chat-store-remember.test.ts`, `chat-store-approval-guard.test.ts` (the floor pins are re-run and **not** rewritten; only the rule label, the new rows and the C1 `Ctrl+G` verb move).
- The permissions suites: `popups/permissions-popup.test.ts`, `permissions-session.test.ts`, `permissions-session-gaps.test.ts`, `permissions-hosts.test.tsx`, `permissions/chat-permissions.test.ts`.
- `render/tui/legend-golden/legend.golden.json` (regenerated only with `UPDATE_LEGEND_GOLDEN=1` and the diff read), `legend-completeness.test.ts`, and the surface matrix (`surface-matrix/permissions-fixture.ts`, `surface-matrix-chat.test.tsx`, the hand-kept `product-surfaces.ts`); `no-shell-remedy.test.ts` for the new strings.
- Control pins: re-run `pnpm check:fs-mutations` (the new fs capability method uses the read floor), `pnpm check:secrets-mutations`, `pnpm check:wire-mutations`, `pnpm check:usage-mutations`; the `CLI_DATA_MODULES` pair; the cohort pins the MVP-11 unit 8 plan lists (`commands/chat.test.ts`, `commands/run.test.ts`, `popups/lazy-load.test.ts`).

**Mutation checks** (each run on a private copy; first check the `-t` or file filter selects the new tests, because a filter that misses them makes every mutant "survive"): remove the C3-before-malformed order; match a C3 verb only at `argv[1]`; drop the `git` global-option row; drop the workspace check of G-1; allow `..` in G-4; admit `=` to the charset; remove the C3 guard in `askAboutCommand`; skip the epoch increment in `noteWrite`; capture the epoch after dispatch; make `Ctrl+G` on C2 mean the kind; drop `--end-of-options`; drop `--literal-pathspecs`; drop the profile merge; drop the floor filter on pass 1; ring the bell every tick, in inline, or twice; make the sink throw into the decision. Each must fail a named test. Tests assert on the side under test, not on the fixture.

**Gate.** `pnpm gate` (the local parallel gate) and `pnpm run ci` (turbo alone is not the gate; tests run under `CI=true GITHUB_ACTIONS=true`, never prefixing the whole chain), `pnpm coverage:enforced` (a deadline test once timed out only under coverage), `pnpm db:sync-check`, `pnpm lint:fence-check`, `pnpm test:acceptance-tools`, `pnpm typecheck:tools`, and the four `check:*-mutations` above, on a still, committed tree. After any runtime-affecting change `pnpm turbo run build` so the minified binary is current.

## 7. Work steps

Ordered; each step ends with its done-criteria met on a committed tree. **One increment, one review cycle** (the maintainer's rule: do not slice smaller); the steps are the build order, not separate reviews. Step 0 is a gate.

| # | Step | Done when |
|---|---|---|
| 0 | **ADR-0154 is Accepted** and the open questions marked "before step n" in section 9 are ruled | the ADR's status line says Accepted; the dated notes on ADR-0118, 0130, 0137 and 0138 are written |
| 1 | **The contract commit**: the types of section 3.2 and 3.3, the closed code list, the two data modules (fence pair updated), the constants, empty bodies that fail closed (everything C2) | typecheck and lint green; the corpus file and the oracle exist and fail |
| 2 | **The classifier** and its corpus, the second-implementation oracle, the bounds test | section 4.1 passes row by row; the oracle property holds; the mutation list for the classifier is run and each mutant is killed |
| 3 | **Kinds and the hook**: `ApprovalCache` kinds and epoch, the three plug-in points, the scope, the `Ctrl+G` mapping, the chat-store two-step, the C3 once-only offers and the grant-lookup guard, the saved-result fix, the `verify_scripts` and `attention_bell` config keys | `chat-mode-kind`, `chat-mode-c3-once-only`, `chat-mode-saved-result-auto` pass; the floor pins of the card suites pass **unchanged** |
| 4 | **`git_inspect`**: the pure argv builder, the tool, the `git_status` hardening, the profile in `process.ts`, the optional fs read-floor method, the grant swap, the recognition-list entry and the runtime union | the git suites pass, including the real-`git` suite; the abuse table of 4.2 is each a test |
| 5 | **Honest cards**: the rule label, the why row and its codes, the `Kind:` row, the kind question, the label fit rule, the prompt and mode copy, the `notify` notices | drawings A to C reproduce in the card tests at 80×24 and 100×30, alternate and inline, colour on and off; the row budget is derived from the code's constants |
| 6 | **The decision record**: schema, generated migration, sink, `decisionLog` on every host, the trace in `confirmFor`, `/permissions` kinds, tools and recent decisions | the upgrade test and `pnpm db:sync-check` pass; a surface-level test per host proves `decisionLog` is reached; the popup suites pass |
| 7 | **The bell**: the pure module, the host timer, the experiments | the bell tests pass; the byte-count test allows one BEL and no other new byte; the experiment matrix has a row for each named terminal or "not claimed" |
| 8 | **Rigor before the first review**: the claim to code to test to doc matrix, a whole-increment mutation sweep, the platform checklist (the Windows rows that need a real terminal are owed, not claimed), a sibling search for every `git_status` and `Approval needed` use, the replay protocol of section 8, the full gate; then the documents of section 10 | the acceptance criteria of section 8 are met or listed as owed with a reason |

**Review attachment (D64).** The **rigor pass** attaches to the whole unit once, at the end of step 8: one new, complete, cumulative round with no blocker, high or medium finding, after an internal pre-review against the absolute oracle of section 4.1 (not only against the reviewers' own harness). The **separate security sitting** attaches once, to the final head, and covers: the classifier and its corpus (steps 2 and 3, an approval path and a consent store), the git spawn and the read floor on patch output (step 4, a process spawn), the kind grant and its suspension, the decision table (step 6) and the bell (step 7, a new terminal sink). The mode label, the why row and the notices are reviewed in the same round, not in a sitting. Nothing here is accepted on the strength of its own tests.

## 8. Acceptance criteria

Each is a command or a count, not an opinion.

1. **The replay protocol.** `apps/cli/src/chat/auto-flow-replay.test.ts` runs the S12 script of section 2.1 through `buildChatSession` with a scripted provider (an args-carrying extension of `scriptedProvider` in `apps/cli/src/chat/test-support.ts`, whose current `toolUseTurn` emits no arguments), a temporary Node repository with a real `git`, a stub process capability that records argv and returns exit 0 for `pnpm`, `curl` and `rm`, and a prompt stub that answers `Ctrl+G`-equivalent (`kind`) on a C1 card and `once` elsewhere. It counts calls to the prompt stub per mode and asserts: **`ask` 6, `plan` 0, `accept-edits` 4, `auto` 4** for S12, and **8, 0, 5, 5** for S12B (the edit between steps 7 and 8). The *before* numbers (**8, 0, 6, 6** and **9, 0, 6, 6**) are constants asserted against a frozen copy of the pre-unit policy (a table-driven oracle of today's `modeDecision`), so the test shows the change and not only the new value. In `plan` the script forces the governed calls and asserts eight mode refusals. The mutation "make the kind outlive a write" must change S12B's counts.
2. **The decision record** after each replay run holds one row per governed call (`ask` 8, `plan` 8 refusals, `accept-edits` 8 including the two `auto_pass` writes, `auto` 8), with the scopes of section 3.6 (steps 5 and 6 `once` in `ask` and `auto_pass` in `accept-edits` and `auto`; step 7 `kind` on a card; steps 8 and 9 `kind` with no card; steps 10 to 12 `once`) and no content in any column.
3. **Every drawing** of section 2.3 is reproduced, row for row, by the card and popup builders at 80×24 and 100×30 in the alternate screen and inline, with and without colour; no row exceeds the terminal; the `Esc` effect is on a key row.
4. **The classifier**: the 71 corpus rows (59 of the first draft and the 12 of the 2026-11-30 C3 additions), every facts vector and the oracle property pass; classification precedes every grant lookup (a remembered C3 never matches); no corpus row changes when padded with 20 elements.
5. **`git_inspect`**: the abuse table of section 4.2 is a test each; a hostile repository configuration runs nothing; a range containing `.env` omits it and counts it; no probe returns a different text for an existing and a missing protected path.
6. **Floors unchanged:** the approval guards, locks, dwell, lockout and the measured-frame acknowledgement pass their existing suites without edits; a thousand clock ticks leave the acknowledgement valid and `shown` called once; `Esc` and `Ctrl+C` never approve.
7. **The bell** rings once at 30 s of a pending approval sheet in the alternate screen and never in plain, `--json`, one-shot or inline; a guard outcome is identical with the bell on and off.
8. **Migration:** `pnpm db:sync-check` passes; the upgrade test passes; an older writer then a newer reader work.
9. **Gate:** `pnpm run ci` and `pnpm coverage:enforced` pass on a still tree; the four control suites pass; the mutation list of section 6 is run and each mutant is killed.
10. **Owed, stated, not claimed:** the bell experiment rows; the Windows runbook rows for the label, the kind and the corpus rows 54 and the `.cmd` shim; a real-terminal drive of S12 on the built CLI (rebuilt first); the measurement baseline of ADR-0154's counting queries on a contributor's own database.

## 9. Risks and open decisions

| Id | Open decision or risk | Plan's default | Needed before |
|---|---|---|---|
| **OD-A** | A *verify-after-edit* setting. Off confinement, an edit-then-verify loop asks once per cycle (the S12B saving is one card). If the replay and the counting query show the suspension makes the kind ineffective in real use, a setting that lets a write to a file that cannot define a script (not `package.json`, a Makefile, a lockfile, a tool configuration, a CI file) leave the kind live needs the maintainer's ruling | no setting; keep suspension | after step 8, from the measurements |
| OD-U2-1 | Git below 2.32 ignores `GIT_CONFIG_GLOBAL` | probe the version once per session; below 2.32 `git_inspect` is unavailable (a fixed text) and `/doctor` reports the version | step 4 |
| OD-U2-2 | Does `git_status`'s `diff` also get the omission filter | no (it leaves the default grant) | step 4 |
| OD-U2-3 | `latency_ms` null when no card was shown and `scope` `once` for a rejection | settled: database-schema.md and ADR-0154 say so; the replay test cross-checks the column against the prompt stub | step 6 |
| OD-U2-4 | A `why` column in `approval_decisions` (the code is not stored; it would sharpen the counts) | none | step 6 |
| OD-U2-5 | Widening thresholds (proposed: at least 200 card decisions in at least 20 sessions, approval rate 98 % or more) | the maintainer's | after measurement |
| OD-U2-6 | The bell for the agent's question and the continue checkpoint | approval sheets only | step 7 |
| OD-U2-7 | `git` with a global option before its verb is C3 carrier | settled: ADR-0154 section 1 carries the row | step 2 |
| OD-U2-8 | The closed `SpawnOpts` profile field's name; the optional `FsCapability` read-floor method versus a typed `git` capability on `ToolHost` (`GIT_CEILING_DIRECTORIES` in the profile is settled); how the host supplies the `core.hooksPath` override (an argument pair added by the profile, or a `GIT_CONFIG_*` entry) | the optional method; the name by design review | step 4 |
| OD-U2-9 | C3 is evaluated before the malformed gate | settled: ADR-0154 section 1 carries the order | step 2 |
| OD-U2-10 | The key-row label and layout at 80 columns | settled: the label is `Allow this kind`, the legend grammar is ` · `, and the C3 texts end ` · asks every time` | step 5 |
| OD-U2-11 | Show the script body (`package.json` `scripts.test`, through the read floor) on a C1 card | no; the first card shows the argv only | later |
| OD-U2-12 | Should an approved F command or an approved install also pause the kind (ADR-0138's "a command approved on a card is not a write" stands today) | no; revisit after unit 6 | after unit 6 |
| OD-U2-13 | The C3 additions of 2026-11-30: `chmod`, `chattr`, `setfacl` (privilege); `kill`, `pkill`, `killall` (destructive); `open`, `xdg-open` and `python`-family `-m` (carrier); `uninstall` and `remove` as installs. A drafting-pass choice awaiting the maintainer; striking a row only moves that program back to C2 | in (rows 60 to 71 of the corpus) | step 2 |
| OD-U2-14 | The closed tables behind the C2 facts (the inert list, the git rows, the `script` shapes) and the rule "unknown means yes". A drafting-pass choice; widening the inert list is an amendment that cites the decision counts | as command-permissions.md states them | step 2 |

**Risks.** (1) **The kind is the largest authority this unit adds.** It covers repository code and is broader than the command on the card; the pause, the `Kind:` row and the question are the mitigation, and confinement (unit 8) is the bound. (2) **The suspension may make the kind feel useless** in a tight edit loop; the measurement is built into this unit so the answer is a count. (3) **A deny-list is the router of C3 cards, and it has gaps.** A gap costs a wrong card where nothing else approves a C2 command; where the optional reviewer is `on` and confinement is unavailable, a missed C3 verb is a C2 command that the reviewer may approve (D101: accepted and disclosed, not a boundary; ADR-0154 §1.2). Nothing passes by not being in the table unless the reviewer approves it. (4) **The label change touches ~17 pinned lines in 4 files and the why row costs a card row**; the command's argument rows give way first. (5) **Sibling documents drifted once and were aligned on 2026-11-29**: the `approval_decisions` shape is database-schema.md's (integer `id`, `latency_ms` null when no card was shown, no `why` column, `tool_label` without a `CHECK`), the `git_inspect` fields are built-in-tools.md's, the why codes are ADR-0154's one table; a later drift is corrected in the page that owns the artifact, in the same change. (6) **Real-`git` tests depend on the CI image's git version.** (7) **Frames are drawings**; the text governs where they differ.

## 10. Documentation to update on landing

Written with the code, never before it. One canonical home each; the others link.

- [command-permissions.md](../../../reference/cli/command-permissions.md): the classes, the C3 answers (a carrier is no longer offered *Session*) and the 2026-11-30 additions, the C2 facts, the kind, the `Asked because:` row, the three `/permissions` sections, the old-grant note, the user-facing *What `auto` can still get wrong* (written with unit 9; this unit supplies the gaps-in-the-table row).
- [chat-session.md](../../../reference/cli/chat-session.md#chat-modes--per-tool-approval-25e-adr-0057): the mode table's command and `auto` rows, the saved-result row, the sheet rule label, the notices.
- [surface-language.md](../../../reference/cli/surface-language.md): the rule label row of section 4.1 (the label is data, not a new surface).
- [built-in-tools.md](../../../reference/shared-core/built-in-tools.md) and [tool-registry.md](../../../reference/shared-core/tool-registry.md): `git_inspect`, the hardened `git_status`, the spawn profile, the optional read-floor method.
- [database-schema.md](../../../reference/shared-core/database-schema.md): the generated migration number and the shipped DDL (the `reviewer` column and the `reviewer_pass` scope are in it from the start; unit 9 adds no migration for the table); [config-spec.md](../../../reference/contracts/config-spec.md): the shipped keys (the *Proposed* markers go).
- [security-review.md](../../../standards/security-review.md): the subsection of section 3.11 and the R5 revisit trigger. [accessibility.md](../../../reference/cli/accessibility.md): the bell, alternate screen only.
- The Windows runbook rows (bell, label, kind, corpus row 54), the glossary entries (class, kind, why row, decision record), the dated notes on ADR-0118 (section 1, four sentences; section 2; section 4; not section 3), ADR-0130, ADR-0137 and ADR-0138, and, in the same changes, the status lines of `current.md` and of the two agent-guide files at the repository root.
- The implementation log of MVP-5 records what was built, what differed from this plan and what is owed.
