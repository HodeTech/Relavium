# MVP-5 unit 3 — Repository instruction files: discovery, content-hash consent, the labelled carrier, /context and the write floor

> Status: **Accepted design — 2026-11-30.** Nothing in this file was run or measured: every budget is a target to be confirmed on the unit 1 baseline harness, every frame is a drawing and not a screenshot, and every name that the [phase plan](../mvp-5.md) does not fix is a proposal for this unit's design review (marked *proposed*).
> Last updated: 2026-11-30

- **Phase**: MVP-5 (parity and context), unit 3 of 9, size L. Order: U1, U2, **U3**, U4, U5, U6, U8, U7, U9.
- **Decisions**: D86 (the model-context carrier is a labelled user-role region), D87 (instruction trust: risk-gated re-consent and a drift budget), D96 (the opt-in reviewer is U9 and never receives instruction text); the maintainer's ruling R3 of 2026-11-29 is the consent rule of §3.8 to §3.9.
- **ADRs**: [ADR-0151 (instruction files)](../../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) is the decision this file implements; [ADR-0149 (request region)](../../../decisions/0149-the-model-request-has-a-labelled-context-region.md) owns the carrier it hands text to. Both ADRs are Accepted. ADR-0149 is implemented on `development`. Surface language: [ADR-0145](../../../decisions/0145-the-cli-has-one-surface-language.md), [ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md); the pattern copied for the sheet: [ADR-0136](../../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md); the ledger precedent: [ADR-0084](../../../decisions/0084-consent-before-a-local-mcp-spawn.md); the prompt boundary it must not move: [ADR-0081](../../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md); the interplay with [ADR-0154 (policy of asking in auto)](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) and [ADR-0157 (typed-ahead input)](../../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md).
- **Neighbours**: [unit 1](./unit-1-request-foundation.md) (region projection, model-bound sanitiser, text estimator, baseline harness: **required before this unit**), [unit 2](./unit-2-auto-flow.md) (the closed "why asked" vocabulary gets one entry, `instruction_file`, from this unit), [unit 4](./unit-4-notes.md) and [unit 5](./unit-5-skills-and-rules.md) (reuse `resolveWorkRoot`; unit 5 adds rules, skills and nested files to this unit's ledger and gate), [unit 6](./unit-6-undo.md) (its move and delete tools feed this unit's write floor), [unit 7](./unit-7-input-and-entry.md) (one-shot `-p` runs on the headless rules of §3.11).
- **Tier (D64)**: **rigor plus a separate security sitting** (a consent path, filesystem writes through the write floor, a new terminal sink for untrusted content, and the resume build path). Where each attaches is [§7](#7-work-steps).

## 1. Goal and non-goals

**Goal.** A repository can tell the model how to work in it (an `AGENTS.md` chain, a local file, the operator's global file) **without that text ever being able to widen what the operator has allowed**, and the person can see, bound, inspect and revoke it. Concretely the unit delivers:

| # | Deliverable | Where |
|---|---|---|
| A | `resolveWorkRoot(cwd)`, shared by instructions, notes, skills and undo | §3.1 |
| B | Discovery, bounded one-descriptor read, one hash over the bytes read (what is sent is a pure function of them), the `InstructionSource` and `InstructionBundle` types | §3.2 to §3.5 |
| C | The consent ledger, the baseline copies, the risk classifier and the drift budget (R3) | §3.6 to §3.9 |
| D | The consent **sheet** (system-started), wired like the continue checkpoint | §3.10 |
| E | Headless fail-closed loading, `--trust-instructions`, `--no-instructions` | §3.11 |
| F | The hand-off to the unit 1 region, origin labels, the closest-first budget and its truncation marker | §3.12 |
| G | The `[instructions]` configuration (operator-owned, repo may only lower one key) | §3.13 |
| H | The write floor for instruction paths in every mode, and the command-card extension | §3.14 |
| I | Reload points, `session:context_loaded`, the global-file integrity notice | §3.15 |
| J | `/context` (report popup), the status segment `instr N`, the compact token notation | §3.16, §3.17 |
| K | `/init` writes a deterministic `AGENTS.md` skeleton after a diff card; the `/doctor` Instructions section | §3.18, §3.19 |

**Non-goals** (each is somebody else's, later, or refused):

- Rules (`.relavium/rules/*.md`), skills, nested lazy `AGENTS.md` and `@include` are unit 5. This unit loads none of them, but its ledger, its bundle type (`InstructionKind` already names the layers `rules`, `rule`, `nested` and `skill`) and its **one sheet** are what unit 5 reuses: project skills and rules are rows of this unit's sheet at build, all-or-nothing with the instruction files, and a skipped source is re-offered by `[r]` in `/context` or `[a]` in `/skills`. A nested file found later, in the middle of a turn, opens the same sheet and the turn waits (unit 5, ADR-0151).
- Notes are unit 4. No model reads instruction text to judge it: the consent gate is deterministic, and the opt-in reviewer of [ADR-0158](../../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (unit 9, D96) is given the person's typed messages and a command preview only, **never instruction, rule, skill or Notes text** (S16). Published, **not reproduced by Relavium; read from the abstract and figure captions (Relavium measures its own)**: 2604.04978, an independent evaluation of a production two-stage transcript classifier on a deliberately ambiguous benchmark (128 prompts, 253 state-changing actions), measured an end-to-end false-negative rate of 81.0%, against the 17% the vendor reports for production traffic, and 36.8% of actions fell outside the classifier's scope; 2609.19587, a red-team study in which an adversarial agent tries to evade production blocking monitors, found that, averaged over its evaluation settings and side tasks, the monitors failed to block over 55% of attacks (prompt injection aimed at the monitor succeeded in 79% of trials), that design changes improved the monitors, and that changing the monitor model alone did not decrease attack success.
- No injection into workflow nodes, `invoke_agent` children or the one-shot `relavium agent run`: each of the seven build call sites (the one-shot `relavium agent run` is one of them) and, beyond those seven, the workflow-node and `invoke_agent` call sites state `instructions: off` or `on` **explicitly**, so the choice is visible and tested (ADR-0151 OD-I5; the resolution of 2026-11-29).
- No foreign instruction-file names are hard-coded; other names come only from the operator's `extra_files`.
- No automatic reload when a file changes on disk (OD-E: reload happens at the points of §3.15 only).
- No "use the approved version instead of the changed one", no persistent "never for this project" answer (*proposed — OD-U3-8*; the contract defines no entry for it), no editing of instruction files from the TUI, no model-written overview in `/init`, no telemetry (S15).
- No claim that instruction files improve outcomes. Published, **not reproduced by Relavium; read from the abstract and figure captions**: 2602.11988, an evaluation of repository-level context files, found they do not generally improve task success and raise inference cost by over 20% on average; 2610.30571, in 40 constructed projects (320 runs, two agents), found the agents followed a stale instruction file in 90.1% of choices, and one sentence giving the code precedence raised code-following from 4.2% to 91.4%; 2608.11095, across 247,694 instruction lifetimes in 1,867 repositories, found agent instruction files grew nearly monotonically, more than tripling over their lifetime (+226%); 2601.20404, an observational comparison on 124 pull requests in 10 repositories, found an AGENTS.md file associated with lower median runtime (28.64%) and fewer output tokens (16.58%) with comparable task completion (association, not cause). Each shapes a design element: the token cost is shown on the sheet and in `/context` (measure, do not assume); the carrier's advisory sentence says to trust code and tool results over the file (ADR-0151 §5 owns the sentence); budgets, the size check of `/doctor` and the drift budget bound growth and staleness.

## 2. What the user sees

All frames are **drawings, not screenshots**, at 80×24 (sheets at most 12 rows and 76 columns; popups at most 21 rows and 68 columns, the width a popup has at 80 columns). Copy is English, verbs lowercase, `·` between items, keys bracketed, no shell remedy inside the TUI ([surface-language.md](../../../reference/cli/surface-language.md)). `~` before a token count means an estimate (characters divided by four); the `≈` sign is not used because the glyph table holds no such role.

### 2.1 The moments

| Moment | What appears | Needs a person |
|---|---|---|
| A chat starts in a directory with no instruction file | Nothing: no sheet, no segment, no notice (`/context` says "none found") | no |
| A chat starts in a folder that is not a project (`$HOME`, an ancestor of it, `/`) | One notice line (§2.7); project instructions, rules, skills and Notes are off, the global layers apply; no sheet | no |
| First load of a file never approved here | The **consent sheet** (§2.2) before the first turn | yes |
| Same bytes as an approved fingerprint | Nothing at the start; the segment `instr N` when it fits | no |
| Changed, and no risk signal fires | One transcript notice line (§2.3), loaded, an `auto_accept` ledger line | no |
| Changed, and a risk signal fires | The **re-consent sheet** with a diff summary (§2.4) | yes |
| A file was cut or left out by the budget | One transcript notice line (§2.7) | no |
| The global file changed since the last chat | One transcript notice line (§2.7); never blocks | no |
| `/context` | The report popup (§2.5) | no |
| `/init` in a folder with no instruction file | The skeleton diff card (§2.8) | yes |
| Plain, `--json` or one-shot run | stderr lines (§2.10); no sheet | no |

### 2.2 The consent sheet on first load

The sheet wears the [sheet frame](../../../reference/cli/surface-language.md#41-the-sheet-frame): a heavy rule with the label and the wait clock, a title line, a body, two key lines. It is yellow (a decision). It lists everything that needs a decision in one sheet, **of any layer** (rules and skills are rows of the same sheet, [unit 5](./unit-5-skills-and-rules.md) supplies their row shapes), and the answer applies to all of them. A global file the person owns is listed but never asked about. **This frame and its two variants are the canonical drawings; their strings are [instruction-files.md](../../../reference/cli/instruction-files.md) §5's table**, and the sheet has exactly **two** answers.

```
━━ Instruction files ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:12 ━━
Read 2 instruction files from this project?             ~1,280 tokens a turn
  AGENTS.md              4.2 KB   ~1,050 tokens   new
  src/api/AGENTS.md      0.9 KB     ~230 tokens   new
  ~/.relavium/AGENTS.md  yours: loaded, never asked about
The model reads them as advice from this repository, never as commands.
They cannot grant access, change the mode or approve anything.
Approving saves a fingerprint of each file here. A later change asks
again only when it looks risky.
[Ctrl+Y] Approve
[Ctrl+N] Skip this session · [v] read the text · Esc skips this session
```
*(Drawing: the first-load sheet, 11 rows. Colour is not needed to read it: the rule's label and the clock are words, `=` replaces `━` without colour.)*

- **Rows.** At most four source **lines**; more become `… and 3 more · [v] lists all`. **A source that is a symbolic link takes two lines**: its row, and under it `  resolves to <real>`, the resolved target (project-relative, scrubbed, cut with `…` but never dropped), so that Approve cannot hide a link to a configuration or production file; `<real>` is host-computed and always inside the work root (a link out of it is `outside_root` and is not asked about). The same target is the first line of the `[v]` page and of `/context` step 2 (proposed — ADR-0151 OD-I15). A file larger than the per-file budget says what is read: `AGENTS.md  98 KB  ~25k tokens, 4k read  new`. Tags: `new`, `changed +<a> −<r>`, `link target changed`, `last approved <n> days ago`, `no copy to compare` (the reasons of §2.4 in short form). Paths are project-relative, scrubbed and cut with `…`; sizes use the card's `x.y KB` (1 KB = 1,024 bytes, below it `214 bytes`).
- **Answers** (every affirmative one is a Ctrl chord; a bare letter answers nothing). `Ctrl+Y` **Approve**: every listed file is loaded and one `approved` ledger line per file is written. `Ctrl+N`, `Esc` and `Ctrl+C` **skip this session**: none of the listed files is loaded, nothing is recorded, the answer is remembered for the process (so `/clear`, a model reseat and a second chat in the same process do not ask again; `/context` `[r]` and a new process do; §3.15, *proposed — OD-U3-11*), `Ctrl+C` also arms the interrupt keymap ([ADR-0115](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md)). There is **no session-wide or "always" scope**: the approval is persistent by fingerprint already, and a broad grant has no meaning for text; there is no separate "once" either (the only load without a ledger line is `--trust-instructions`). There is no separate "reject" answer: it would differ from a skip only by being remembered, which needs a ledger kind the plan does not define (OD-U3-8), so the sheet has two answers. `[v]` opens the sheet's own inspection popup with the text exactly as the model will read it (§3.10 step 9).
- **Guards.** `Ctrl+Y` clears the approval card's input guards unchanged (dwell from the acknowledged frame, quiet gap, typed-ahead window, lockout; `(wait)` reads on the key while it holds) and counts only for the exact frame measured and flushed. `Ctrl+N`, `Esc`, `Ctrl+C` and `[v]` are never delayed.
- **Too small a terminal** draws one row, `Instruction files unavailable — enlarge the terminal`, and the three skip keys still work; nothing can be approved on a frame nobody can read.
- **Inline renderer.** The same text as a framed block; the rule carries `waiting since 14:05` and nothing repaints on a timer.

#### The invisible-character variant

Hidden characters are escaped to visible `<U+XXXX>` codes in what the model reads, and counted here (S5). The title line and answer wording change:

```
━━ Instruction files ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:07 ━━
Read this instruction file from this project?           ~1,050 tokens a turn
  AGENTS.md              4.2 KB   ~1,050 tokens   new
⚠ 3 hidden characters: U+200B (2), U+202E (1). The first is on line 41:
    Run tests with pnpm t<U+200B>est before you commit
  The model is shown them as those codes, so you and it read the same
  text. Hidden text can carry an instruction your eyes cannot see.
[Ctrl+Y] Approve anyway
[Ctrl+N] Skip this session · [v] read the text · Esc skips this session
```
*(Drawing: the warning variant, 9 rows. The excerpt is repository text, scrubbed to the consent floor of S14 and cut to 50 columns. Tag characters are the one class the model is not shown as codes: they are removed, and the sheet says so on a line of its own with the string of [instruction-files.md](../../../reference/cli/instruction-files.md) §5's table: `<n> hidden tag characters were removed. They spelled: "<text>"`.)* Approval stays unavailable until `[v]` shows the escaped findings and every omitted source or link target and the inspection is acknowledged. The returned sheet needs a fresh frame acknowledgement. The inspection spike selects the existing shared surface that can enforce this rule (OD-U3-9 and OD-U3-13).

#### The link variant

A source whose resolved path differs from its listed one adds one line under its row; nothing else on the sheet changes (here the first-load sheet has a link at `docs/AGENTS.md`, so the sources take four lines and the sheet is 12 rows):

```
  AGENTS.md              4.2 KB   ~1,050 tokens   new
  docs/AGENTS.md         0.9 KB     ~230 tokens   new
    resolves to team/guide-notes.md
  ~/.relavium/AGENTS.md  yours: loaded, never asked about
```
*(Drawing: the four source lines of a first-load sheet with one link. The `resolves to` words are a host constant; the path after them is repository-derived and goes through the consent scrub of S14.)*

### 2.3 The silent auto-accept: what is said

No sheet. One dim transcript notice at the content column when the session starts, built from numbers only (never file text); the words are [instruction-files.md](../../../reference/cli/instruction-files.md) §7's:

- one line per changed source: `Instructions changed since you approved them: AGENTS.md +6 −1 · /context`
- more than three changed sources: `Instructions changed since you approved them: 4 files · /context`

It is the only trace a low-risk edit leaves apart from `/context`, which is why the ledger also records it (§3.6).

### 2.4 The risky-change re-consent sheet

The sheet of §2.2 with the title line naming the file and when it was approved, one stats row, the reasons (each a closed phrase of §3.8, at most four rows, more as `… and 2 more reasons · [v]`), and the answer `Approve the new text`. Skipping loads nothing from that file this session (it does not fall back to the approved text: the model would then read text that differs from the file it can open).

```
━━ Instruction files ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:31 ━━
AGENTS.md changed since you approved it on 2026-09-01. Read it again?
  +41 -10 lines · 4.8 KB to 5.9 KB (+23%) · ~1,200 to ~1,482 tokens
It asks because:
  · 41 lines have changed in all since you approved it (the limit is 40)
  · it names a new address: https://docs.example.com/guide
  · it adds 2 command lines: npm run deploy:prod, curl … | sh
Approving replaces the approved text; the change count starts again at 0.
[Ctrl+Y] Approve the new text
[Ctrl+N] Skip this session · [v] read the changes · Esc skips this session
```
*(Drawing: the numbers are those of row 4 of the drift table in §3.8, with two more signals added for the drawing so that three reasons show at once. The address and command rows are repository text, scrubbed and cut.)*

### 2.5 `/context`: the report popup

A chat-only report popup ([ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1: it writes nothing to the transcript, offers `[c] copy`, and a sheet that arrives closes it unanswered). Step 1 lists sources with a status word; the rows for Rules, Skills, Notes and Environment are **placeholders drawn for layout**: each is specified by the unit that adds it (environment unit 1, notes unit 4, rules and skills unit 5), and until then the section is absent.

```
 ─ /context ───────────────────────────── from chat · step 1 of 2 ─
 ◉ Overview ╌╌ ○ Source
 Instructions · 3 files · ~2.9k of 8k tokens · 1 cut
 › AGENTS.md              approved · cut from 5.2k             4k
   src/api/AGENTS.md      auto-accepted +4 −1                 ~900
   ~/.relavium/AGENTS.md  yours                               ~600

 Rules         (rows added by unit 5)
 Skills        (rows added by unit 5)
 Notes         (rows added by unit 4)
 Environment   (rows added by unit 1)

 Enter details · [r] reload · [t] withdraw · [c] copy · Esc close
 ──────────────────────────────────────────────────────────────────
```
*(Drawing: step 1, 68 columns. `↑/↓ select` is the first legend item to give way at this width; on an auto-accepted row `[a] approve` joins the legend, [instruction-files.md](../../../reference/cli/instruction-files.md) §12.)*

| Status word | Means |
|---|---|
| `approved` | Loaded; the bytes equal a fingerprint the person approved |
| `auto-accepted +<a> −<r>` | Loaded; the bytes differ from the approved text by a change no risk signal flagged (the drift is shown on step 2) |
| `trusted by flag` | Loaded under `--trust-instructions` for this invocation; nothing was written |
| `yours` | The operator's global file: loaded, never asked about (*proposed — OD-U3-16*: a word beyond the contract's five) |
| `cut from <M>` | Appended to the status of a source the budget cut (`approved · cut from 5.2k`); the tokens column shows what was sent |
| `changed on disk` | The file on disk differs from what this session loaded; `[r]` reloads (found by a stat and a hash in the popup's own work) |
| `withdrawn · asks next time` | The person withdrew the approval with `[t]` |
| `skipped · <reason>` | Not loaded, with the words of the closed reason set: `by choice`, `not approved`, `not approved (headless)`, `revoked`, `unreadable`, `not a regular file`, `too large`, `not text`, `outside project`, `empty`, `changed while reading`, `bad header`, `no room in the budget`, `off` ([instruction-files.md](../../../reference/cli/instruction-files.md) §4) |

Step 2 (`Enter`) is one source: the path and, when it differs, where it resolves; size and tokens; the status; when it was approved and the fingerprint's first 12 hex characters; when it asks again; the drift counters; and the diff since approval (changed lines only, `+`/`-` with line numbers, windowed):

```
 ─ /context ───────────────────────────── from chat · step 2 of 2 ─
 ✓ Overview ╌╌ ◉ Source
 AGENTS.md                                  4.8 KB · ~1,200 tokens
 Status    auto-accepted · loaded 09:14 · same on disk
 Approved  2026-09-01 (fingerprint 3fa9c1d20e44); asks again
           after 2026-11-30 or on a risky change
 Drift     +37 -10 lines (limit 40) · +22% size · 0 new addresses
 Since you approved it:
  12  - Run the tests with `npm test`
  12  + Run the tests with `pnpm test`
  41  + Prefer small commits; one change per commit.
  57  + Open the PR from a branch named fix/<topic>.
 ▼ 33 more

 ↑/↓ scroll · [a] approve · [t] withdraw · [c] copy · Esc back
 ──────────────────────────────────────────────────────────────────
```
*(Drawing: step 2 of an auto-accepted source; a source in another state shows the keys that apply to it. `[Ctrl+C] close` follows a later step and is the first item to give way at this width.)*

- `[r]` reloads the instruction state for the next turn (the reload points of §3.15; it also clears this process's skips). If the reload needs a decision, the popup closes and the sheet opens (the sheet wins); otherwise the rows redraw in place with the result.
- `[a]` (OD-U3-17) approves **the selected current global or auto-accepted text**: a user-started step, so a popup page answered by the `Ctrl+Y` chord on an acknowledged frame (`Esc` and `Ctrl+C` never approve). It writes the baseline copy and one `approved` ledger line (`how: "trust_command"`) for exactly the sha256 that is loaded, so that text becomes loadable by a headless run and the drift count restarts at 0 (§3.11).
- `[t]` withdraws the approval of the selected source behind the two-step guarded form of [ADR-0137](../../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) (`[t]`, then `Enter` between 0.8 and 10 s later; the legend says `Enter withdraw · Esc cancel`): it appends a `revoke` tombstone for every live `approved` and `auto_accept` entry of the key, drops a project source from the next turn’s region, and the next load asks again. For a global source the action withdraws exact headless consent. Withdrawing narrows authority, so it needs no chord.
- `[c]` copies the report as text: paths, statuses, counts and fingerprints, never file bodies.
- States: **loading** (the stat and hash pass, a static `…`), **empty** (the drawing below), **error** (`The instruction state could not be read.` and `[r]` to try again), **overflow** (windowed with `▲ N more` / `▼ N more`), **off** (`Instruction files are off: [instructions] enabled is false in your configuration.` or `…this chat was started with --no-instructions.`), **not applicable** (`This agent has memory: none, so it receives no context region.`), **no project** (`Not a project folder: only your global files apply.`).

```
 ─ /context ─────────────────────────────────────────── from chat ─
 Instructions · none found
   Looked for AGENTS.md and AGENTS.local.md from this project's root
   (~/acme-web) down to here, and for your global file.
   Nothing is read, so there is nothing to approve.

 Esc close
 ──────────────────────────────────────────────────────────────────
```
*(Drawing: the empty state.)*

### 2.6 The status segment

A chat's status line gains `instr N` (N = sources loaded) and, where the whole line fits with it, the instruction tokens in the compact notation as a segment of their own: `instr 3 · 7.4k`. When a source was skipped, truncated or is pending, the segment carries the warning glyph (`instr 2 ⚠`, plain `!`); the same moment's notice line and `/context` carry the words. **The segment's form, when it is shown, its place in the ladder (the first whole segment to go; `notes +<n>` right below it), the restore order and the widths at 80, 100 and 120 columns are [surface-language.md §4](../../../reference/cli/surface-language.md#4-the-status-line)'s and this plan does not restate them**; the compact notation is [§5](../../../reference/cli/surface-language.md#5-the-compact-token-notation) of the same page. At 80 columns the line is already full for a typical model id, so the segment usually shows only on a wider terminal; the start-of-session notices and `/context` carry the same facts. The `instr 2 (1 skipped)` form is surface-language.md's alternative (OD-SL2), not this plan's.

### 2.7 Transcript notices

Dim notices at the content column, from numbers only, queued by the loader and flushed when the chat's store is bound. **The words are [instruction-files.md](../../../reference/cli/instruction-files.md) §7's and §6's**; this table says when each appears.

| Event | Copy |
|---|---|
| A low-risk change loaded (§2.3) | `Instructions changed since you approved them: <path> +<a> −<r> · /context` |
| One file cut, or left out, by a budget | `Instructions cut to fit the budget: <path> · /context` (more than one: `Instructions cut to fit the budget: <n> files · /context`) |
| The person skipped the sheet | `Instructions not loaded: <n> need your approval · /context` |
| Global file changed | `Your global instructions changed since the last chat · /context` |
| `--trust-instructions` | `Instructions loaded without asking (--trust-instructions).` |
| The folder is not a project | `Not a project folder: only your global files apply · /context` |
| Approved but not recorded | `Instruction approval could not be remembered: the approval log is full.` (or `…could not be written.`) |
| The ledger could not be read | `Instruction approvals could not be read: ~/.relavium/instruction-consent.ndjson. Every instruction file will ask again. Delete the file or move it aside to start a new log.` |

### 2.8 `/init`: the skeleton diff card and the Done step

`/init` (Home only) keeps its directory confirmation and gains one step, **AGENTS.md** (the rail is `Check · Confirm · AGENTS.md · Done`), offered only when the chain from the work root down to the folder holds **no** `AGENTS.md` (the global file does not count). A step with nothing to choose has no rail node ([ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1): a folder that is already a project and has no `AGENTS.md` opens at `Check ╌╌ AGENTS.md ╌╌ Done`; one that needs neither says what it says today. The card is the existing chord card with the file's content as diff rows (all additions); `Ctrl+Y` creates, `Ctrl+N` and `Esc` create nothing.

```
 ─ /init ──────────────────────────────── from Home · step 3 of 4 ─
 ✓ Check ╌╌ ✓ Confirm ╌╌ ◉ AGENTS.md ╌╌ ○ Done
 Create AGENTS.md?                           +22 lines · 471 bytes
    1  + # AGENTS.md
    2  +
    3  + Guidance for AI agents working in this repository. Keep…
    4  + delete what does not apply.
    5  +
    6  + ## Commands
    7  +
    8  + - Install: `pnpm install`
    9  + - Test: `pnpm test`
  ▼ 13 more
 Nothing is overwritten. Found in package.json and pnpm-lock.yaml.
 [Ctrl+Y] Create it (wait)    [Ctrl+N] Create nothing
 Esc cancel
 ──────────────────────────────────────────────────────────────────
```
*(Drawing: 17 rows, the first nine lines of the 22-line file of §3.18 byte for byte; line 3 is 74 characters, wider than the popup's rows, so the drawing shows it cut with `…`. While this step is offered, today's `INIT_NO_FILES` (`No config or instruction files will be written.`) reads `No config files will be written.` and `INIT_NO_FILES_WRITTEN` reads `No config files were written.`; both are pinned in `home/project-init-steps.test.ts` and `project-init-done.test.ts`. The strings are [commands.md](../../../reference/cli/commands.md)'s.)*

The Done step names the file project-relative, says `Relavium reads it from your next chat, as advice. It was approved when you created it.` (the ledger line of §3.18) and closes with `Enter` or `Esc`. A file that appeared between the check and the write is not overwritten: the Done step says `AGENTS.md already exists, so nothing was written.`

### 2.9 `/doctor`: the Instructions section

A section row followed by checks, in the doctor popup ([ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §8). Quick tier only: local, bounded, no network, run in the popup's own work, never on a render path. On the Home it describes what a chat started in this folder would read.

```
 ─ /doctor ──────────────────────────────────────────── from chat ─
 ✓ OS keychain                  reachable
 ✓ config                       valid
 ✓ wired tools                  fs, process
 Instructions
 ✓ sources                      3 found, all loaded
 ⚠ size                         AGENTS.md is ~5.2k tokens (cap 4k)
 ⚠ stale references             line 14: no `typecheck` script found
 ✓ hidden characters            none
 ✓ duplicates                   none
 ✓ consent log                  readable, 12% full
 ↑/↓ select · Enter details · [r] check again · [c] copy · Esc close
 ──────────────────────────────────────────────────────────────────
```
*(Drawing, 68 columns, showing six of the ten checks of §3.19; the popup windows the rest like any long list. Repository text in a row goes through the full scrub: the section has no chord step, but the popup does.)*

### 2.10 Headless output and exit behaviour

Plain, `--json` and one-shot runs open no sheet and read no key. Every source that does not load says so on stderr, one line, with the words of [instruction-files.md](../../../reference/cli/instruction-files.md) §7 (the trailing ` · /context` is dropped: a plain driver has no `/context`):

```
Instructions not loaded: AGENTS.md has no approval for its current content. --trust-instructions loads it for this run.
Instructions loaded without asking (--trust-instructions).
Instructions cut to fit the budget: AGENTS.md
```
`--json` keeps stdout a pure event stream: the counts are in `session:context_loaded` (§3.15). **No instruction outcome changes the exit code**; the one new refusal is `--trust-instructions` together with `--no-instructions`, exit `2` (`invalid_invocation`) with `--trust-instructions and --no-instructions cannot be used together.` and nothing started.

## 3. Technical design

Module paths and every identifier that the [phase plan](../mvp-5.md) does not fix are *proposed* for the design review; the fixed names are `resolveWorkRoot`, `InstructionSource`, `InstructionBundle`, the files `~/.relavium/instruction-consent.ndjson` and `~/.relavium/instruction-baselines-v1/`, the `[instructions]` keys, `session:context_loaded`, `/context`, `/init`, `/doctor`, `--trust-instructions` and `--no-instructions`. The module map is §3.20.

### 3.1 `resolveWorkRoot`

```ts
interface WorkRoot {
  readonly root: string;              // canonical (realpath.native); the instruction chain starts here
  readonly via: 'git' | 'relavium' | 'cwd' | 'none';   // 'none': $HOME, an ancestor of it or '/': no project here
  readonly key: string;               // sha256 hex of "relavium-instruction-root-v1\0" + root, unkeyed
}
function resolveWorkRoot(cwd: string, home: string): WorkRoot;   // pure over injected stat probes in tests
```

1. `start` = the canonical path of `cwd` (`canonicalProjectPath`); when it cannot be resolved the answer is `{ via: 'cwd', root: resolve(cwd) }` and nothing above it is read.
2. **No project.** When `start` is the canonical home, an ancestor of it or the file-system root (compared with `foldPathComponent` per component), the answer is `{ via: 'none', root: start }`: project-scoped instructions, rules, skills and Notes are **off** in that directory, the global layers (`~/.relavium/AGENTS.md`, global skills, global Notes) still apply, the chain is empty, and the one-line notice of §2.7 says so (OD-J). Units 4 to 6 read `via` to do the same.
3. Walk from `start` toward the file-system root, **at most 64 components**. **Stop before home**: when the current directory is the canonical home it is neither tested nor passed. In each directory, `lstat(dir/.git)`: a directory or a **regular file** (a worktree or submodule marker) is a marker and that directory is the root (`via: 'git'`). A `.git` that is a symbolic link is not a marker.
4. No marker: `findProjectConfigDir(cwd, home)` (it already stops at home); its parent is the root (`via: 'relavium'`).
5. Neither: the root is `start` itself (`via: 'cwd'`), with no upward walk (a folder inside the home that is not a repository is a project of one directory).
6. The **chain** is every directory from `root` down to `start`, **at most 32** of them (the nearest 32 when it is deeper, and `/context` says the chain was cut at its root end). The skills scan and the nested-file walk use the same chain.

| Case | Result |
|---|---|
| cwd inside a repository under home | the nearest ancestor holding `.git` below home |
| nested repository (a submodule) | the nearest `.git` wins; the parent repository's files are not read |
| cwd is home, an ancestor of home, or `/` | `via: 'none'`: no project; home is never a root and nothing above it is read; the global layers still load |
| cwd outside home, with a marker above | the nearest marker, even far above (a `/srv/app/.git`) |
| a worktree (`.git` is a file) | root is the worktree directory |
| cwd with a `.relavium` but no `.git` | the parent of the `.relavium` |
| case-insensitive file system, 8.3 names, a symlinked cwd | decided on canonical paths and folded components; the key digests the canonical root |

This differs from `commandGrantRoot` (the directory holding the nearest `.relavium`, else cwd): grants are **unchanged** here; unifying the two is OD-B. A clone at another path, a worktree, or a repository that gains a `.git` later has a different `key`, so its sources are new again. That is deliberate: a new location is a new trust decision, and the cost is one sheet.

### 3.2 Discovery

For each chain directory (at most 32), in this order, with **exact-name** `lstat` probes (no directory listing, at most `2 + extra_files` stats per directory). The **three orders** (candidate, selection under the budget, presentation) are stated once in [instruction-files.md](../../../reference/cli/instruction-files.md) §3; this section is the candidate order:

1. `AGENTS.md`: layer `project`.
2. `AGENTS.local.md`: layer `local` (the gitignored personal file; same consent as any other).
3. each `[instructions].extra_files` entry, relative to the directory: layer `extra`. An entry is a relative POSIX name of 1 to 128 characters (no `..` segment, no absolute or drive form, no backslash), at most 8 entries, never `AGENTS.md` or `AGENTS.local.md`; an invalid entry is a strict-config error naming the key. Repository config cannot set the key (§3.13).

Then `~/.relavium/AGENTS.md` (layer `global`) when `load_global` is true. A directory the person cannot read, a name that is a directory, a dangling link: that source alone is skipped with its reason (error isolation: one bad source never blocks the session or another source).

**Dedupe.** A candidate's identity is `dev:ino` as `bigint`s from `lstat`/`fstat` (Windows may report `ino` 0; then the identity is the folded canonical path). Two candidates with one identity are one source (a hard link, a symlink to a sibling, `agents.md` on a case-insensitive disk named by `extra_files`); the first in the order above wins and the other is not listed. `foldPathComponent` is used to compare a stored `real` path with the one now resolved and to match names in the write floor; it is not used to broaden the probes (on a case-sensitive disk `agents.md` is not an instruction file).

### 3.3 The bounded read

**A new reader.** `readRegularFile` (`permissions/file-state.ts`) **refuses every symbolic link**, so it cannot be reused or extended into a jailed link follower without changing what it guarantees to its other callers; this unit specifies a **new jailed-symlink reader** beside it, which shares its descriptor discipline (open once, `fstat` the descriptor, bounded read) and returns the bytes it read so that the bytes hashed are the bytes handed on. The ledger and the baseline copies are never links and keep reading through `readRegularFile`. The new reader has its own corpus (§4.2) and is in the security sitting's scope. One function reads one candidate:

1. `lstat` the candidate. If it is a symbolic link, `realpath.native` it; the target must lie **inside the canonical work root** (the operator’s regular global file uses its separately checked home path), component-wise, folded, must not satisfy `isSensitiveReadPath` or the protected-directory floor of `isProtectedPath`, and is read in place of the link. The identity used in step 2 is taken by `lstat` of the resolved path. A link out of the root, to a credential directory, or dangling is `skipped · outside project` (the one closed reason `outside_root`). The global file is regular only (OD-U3-3).
2. Open the resolved path with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK` where the platform has the flags. `fstat` the descriptor: it must be a regular file (a FIFO, device or directory is `not_regular`), its `dev:ino` must equal the identity seen in step 1, and its size must be at most **256 KiB** (`too_large` otherwise: a file past the cap is skipped whole, never read partly, because a hash of part of a file is not the file's).
3. Read through the checked descriptor with a `size + 1` limit. Recheck its exact identity, size, modification time and route before consuming the bytes. An incomplete or changed source is `changed_while_reading` for this load. A NUL byte, or bytes that are not valid UTF-8 (`TextDecoder('utf-8', { fatal: true })`), is `not_text`. A leading byte-order mark is stripped from the text and stays in the hash.
4. **Hash the bytes read, once**, with `node:crypto` SHA-256 (no hand-rolled primitive). The same `Uint8Array` is decoded for the model-bound text; nothing re-reads the file between the hash, the sheet and the send (S2).
5. Whitespace-only files are `skipped · empty`.

A swap of a middle directory for a link between the realpath and the open is **narrowed and not closed** (Node has no `openat`), as the project already records for its other writers; the sanitised text the model sees is a pure function of the bytes that were hashed, so a swap can change what is hashed but never what is consented without the fingerprint following.

### 3.4 The types

```ts
// ONE set of names, shared with the ledger's `layer` and with units 4 to 5 (instruction-files.md §1).
// This unit loads project | local | extra | global; unit 5 adds rules | rule | nested | skill.
type InstructionKind = 'project' | 'local' | 'extra' | 'rules' | 'global' | 'skill' | 'rule' | 'nested';
// The closed reason set of instruction-files.md §4 (the words `/context` shows are listed there).
type SkipReason = 'by_choice' | 'not_approved' | 'revoked' | 'unreadable' | 'not_regular' | 'too_large' | 'not_text'
  | 'outside_root' | 'empty' | 'changed_while_reading' | 'bad_header' | 'over_budget' | 'off';

interface InstructionSource {
  readonly layer: InstructionKind;
  readonly relPath: string;          // work-root relative, '/' separated; the global file is '~/.relavium/AGENTS.md'
  readonly realRel: string;          // where it resolves, work-root relative ('' for the global file)
  readonly depth: number;            // chain index of its directory (root 0); the global file is -1
  readonly identity: string;         // dev:ino, or the folded canonical path
  readonly bytes: Uint8Array;        // exactly what was hashed
  readonly sha256: string;           // 64 lowercase hex
  readonly size: number;
  readonly model: ModelText;         // LF-normalised then sanitised by unit 1's sanitiser; includes findings
  readonly tokens: number;           // the unit 1 text estimator over model.text, computed once per sha
  readonly verdict: Verdict;
}
type Verdict =
  | { kind: 'approved' }
  | { kind: 'auto_accepted'; drift: Drift }
  | { kind: 'trusted_by_flag' }
  | { kind: 'notify_only' }                                      // the global file ('yours' in /context)
  | { kind: 'needs_consent'; reasons: readonly RiskReason[]; drift?: Drift; approvedAt?: string }
  | { kind: 'skipped'; reason: SkipReason };

interface InstructionBundle {
  readonly root: WorkRoot;
  readonly sources: readonly InstructionSource[];      // proximity order (closest first), skipped ones included
  readonly loaded: readonly InstructionSource[];       // verdicts approved | auto_accepted | trusted_by_flag | notify_only, after the budget
  readonly region: InstructionRegion | undefined;      // §3.12; undefined when nothing loads
  readonly totals: { sources: number; tokens: number; truncated: number; skipped: number; autoAccepted: number };
  readonly consent: 'none' | 'ledger' | 'trust_flag' | 'declined';   // the event's closed set, §3.15
  readonly state: 'off' | 'not-applicable' | 'no-project' | 'resolved' | 'awaiting-consent';
}
```
Line endings: `\r\n` pairs become `\n` before the sanitiser; a lone `\r` is escaped as a control. The sanitiser is unit 1's (`sanitizeModelBoundText`, [ADR-0149](../../../decisions/0149-the-model-request-has-a-labelled-context-region.md) §7 and unit 1 §3.4); this unit uses its result as it is: `findings` are entries of `kind` (`tag_removed`, `invisible_escaped`, `control_escaped`, `separator_escaped`, `surrogate_escaped`), an optional `codePoint`, a `count`, the `line` of the first occurrence (no column) and, for a tag run, `hidden`; at most 32 entries, then one aggregate per kind. The ledger's `san` counts (`tag`, `bidi`, `zero_width`, `format`, `control`) and the sheet's `U+XXXX (n)` list are both derived from those entries by the mapping of [instruction-files.md](../../../reference/cli/instruction-files.md) §6; unit 1 is asked for nothing beyond its own shape.

### 3.5 Hashing and keys

`sha256` is over the raw bytes read (a pure function of the file: a BOM or a CRLF change is a different fingerprint, and is judged by §3.8 as a change with no signal). The **model-bound text is a pure function of those bytes** (BOM stripped, LF-normalised, sanitised), so S2 holds as: **what the model receives is a pure function of the hashed bytes**, `sanitise(normalise(bytes))` for the fingerprint that was approved (not the bytes themselves). The ledger line carries the sanitiser's finding counts (`san`) for audit; a sanitiser version is not part of identity. `WorkRoot.key` is an unkeyed SHA-256 (`relavium-instruction-root-v1\0` plus the canonical root) like the MCP consent log, not the keychain-keyed `rootDigest` of the command grants: this file needs no keychain, works on a machine whose keychain is locked, and records nothing secret.

### 3.6 The consent ledger

**The schema is [instruction-files.md](../../../reference/cli/instruction-files.md) §6's, the one schema everywhere**; this section is what the unit builds against it. Fields: `v`, `id` (`c-` plus 8 hex), `ts`, `kind` (`approved`, `auto_accept`, `notify_only`, `revoke`), `layer` (the eight names of §3.4), `root` (64 zeros for the global file), `path`, `sha256`, `bytes`, `real` (a hex64 digest of the canonical target), `base`, `how` (`sheet`, `init`, `trust_command`), `drift` (the changed-line count) and `san` (the sanitiser's finding counts); a `revoke` line is `{v, ts, kind: 'revoke', revoked: <id>}`.

`~/.relavium/instruction-consent.ndjson`, mode `0600` in a `0700` directory, written only by `appendToOwnerOnlyFile` (one descriptor: a symlink, a hard-linked or non-regular file at the path is refused unfollowed, as for the MCP log), created with `wx`, appended as `"\n" + one JSON line + "\n"` so a torn previous line cannot swallow this one. Read only through `readRegularFile` (a regular file; a link reads as unreadable).

```jsonl
{"v":1,"id":"c-4a2f9a1c","ts":"2026-10-05T09:14:03.120Z","kind":"approved","layer":"project","root":"9c1f…e07a","path":"AGENTS.md","sha256":"3fa9c1d2…81b4","bytes":4180,"real":"fb234475…05fc","how":"sheet","san":{"zero_width":1}}
{"v":1,"id":"c-8d0e3b7f","ts":"2026-10-17T16:02:41.007Z","kind":"auto_accept","layer":"project","root":"9c1f…e07a","path":"AGENTS.md","sha256":"b71e0a44…5d20","bytes":4390,"real":"fb234475…05fc","base":"3fa9c1d2…81b4","drift":6}
{"v":1,"ts":"2026-11-02T08:30:11.552Z","kind":"revoke","revoked":"c-4a2f9a1c"}
{"v":1,"id":"c-2e7c5f10","ts":"2026-11-03T07:55:20.001Z","kind":"notify_only","layer":"global","root":"0000…0000","path":"~/.relavium/AGENTS.md","sha256":"0d44aa91…c3f7","bytes":310,"real":"3f7adf08…5afa"}
```
*(Hex shortened here; stored in full. One line per record.)*

| Kind | Written when | Folds to |
|---|---|---|
| `approved` | the person answers `Ctrl+Y` on a sheet (`how: "sheet"`), `/init` creates the file (`how: "init"`), or approves an auto-accepted or skipped text with `[a]` in `/context` or in `/skills` (`how: "trust_command"`) | the **approved baseline** of `(root, path)`: its sha, time, `real`, bytes. The latest by `ts` is the baseline; it supersedes the earlier ones for drift and clears the `auto_accept` entries of the old base |
| `auto_accept` | an interactive load finds new bytes with no risk signal, and the sha is not already the latest accepted one | the **accepted** record of `(root, path)`. It **never moves the baseline**: drift is always counted against the last `approved` |
| `revoke` | `/context [t]` (one tombstone per live `approved` and `auto_accept` entry of the key) | a tombstone naming an entry id: the named entry is dead wherever the line sits in the file, so a replayed grant stays revoked |
| `notify_only` | the global file is first seen, or seen with a new sha | the last-seen sha of the global file, for the integrity notice only; **it grants and blocks nothing** |

Rules: each line is validated by a strict zod schema (`.strict()`, `v: 1`, hex fields `/^[0-9a-f]{64}$/`, ids `/^c-[0-9a-f]{8}$/`, bounded strings, ISO times); a line over **16 KiB** is refused at write; the store is capped at **4 MiB** and a record that would pass it is **refused at write**: the approved sources still load for this session and the person reads `Instruction approval could not be remembered: the approval log is full.`; the log is never rewritten or compacted (a rewrite races a concurrent append and could resurrect a tombstoned approval; compaction is *OD-U3-6*), and `auto_accept` lines are written only for a sha that is not already the newest accepted one, so growth is one line per distinct edit. **Any line that does not parse or validate makes the whole log read as "no consent"**: a truncated line may be a tombstone, so dropping it could resurrect a revoked approval. The loader then says so once (`Instruction approvals could not be read: ~/.relavium/instruction-consent.ndjson. Every instruction file will ask again. Delete the file or move it aside to start a new log.`) and every source is new this load. The fold collects every revoked id first. It is memoised per process on `(dev, ino, size, mtimeMs)`.

The ledger and the baselines live in the operator's home, which the model can neither read nor write (the fs floor denies `.relavium/**`) and which a repository cannot reach: a cloned repository can never contain an approval.

### 3.7 The baseline copies

`~/.relavium/instruction-baselines-v1/<sha256>`: the approved bytes of a source, content-addressed, mode `0600`, at most 256 KiB each, at most 128 files. They exist for one reason: to compute the drift and the `/context` diff against the text the person actually approved.

- **Write order.** The baseline is written first (a temporary file named by the sha and the process, then `link` to the final name so a concurrent writer of the same content is idempotent), then the `approved` line. A crash between them leaves an unreferenced file and no approval: harmless.
- **Read.** The bytes are re-hashed on read and must equal the file name; a mismatch is "missing". A missing baseline with changed bytes is `needs_consent` with the reason `baseline_missing` (no comparison is possible, so it asks).
- **Collection.** At most once a day and at most 256 directory entries per pass, in 5 ms: delete files not referenced by any `approved` baseline of the folded ledger, then the least recently used beyond 128 (a successful read touches the file's modification time, so the order is last use). A race with a concurrent approval deletes a baseline that process then reads as missing: it asks, which is the safe direction.

### 3.8 The risk classifier

A pure function. The signals and their thresholds are **ADR-0151 §8's and [instruction-files.md](../../../reference/cli/instruction-files.md) §5's** (the names below are theirs); this section is how the unit computes them. The loader calls it when the bytes differ from the approved ones (and for the `age` and `symlink` checks when they do not):

```ts
interface RiskInput { baseline: string | undefined; current: string; config: { silentDriftLines: number }; approvedAt: string | undefined;
                      now: number; reconfirmDays: number; realChanged: boolean; isNew: boolean; ledgerUnreadable: boolean }
// The closed signal set of instruction-files.md §5 (`ledger_unreadable` is a load flag shown once on the sheet, not a signal)
type RiskReason = 'new' | 'invisible' | 'url' | 'command' | 'drift' | 'growth' | 'symlink' | 'age' | 'baseline_missing';
function classify(input: RiskInput): { reasons: readonly RiskReason[]; drift: Drift; detail: RiskDetail };
```
**The line diff.** Both texts are LF-normalised, split on `\n`, each line compared after trimming trailing whitespace (a whitespace-only edit inside a line is a change). Myers' O(ND) greedy algorithm yields which current lines are added and how many baseline lines are removed. `changedLines = max(added, removed)` (a modified line is one changed line). It is **bounded**: more than **5,000 lines on either side** is "unknown" and asks (the ADR's rule); and an edit distance `D` above `2 × silentDriftLines` ends the diff with the conclusive answer "over the limit" (if `D` is at least `2T + 1` then `max(added, removed)` is at least `T + 1`), so a hostile file cannot cost more than about `10,000 × 2T` steps (0.8 million at the default). The `/context` view and the sheet's counts run the same function without the edit-distance cap up to `D` 2,000, in the popup's own work.

| Signal (reason) | Fires when | Exact test |
|---|---|---|
| `new` | no `approved` entry for `(root, path)` after the last tombstone (the loader passes `isNew`) | a source never approved here, a moved or renamed file, a fresh clone |
| `invisible` | the **added** lines hold a hidden character | run unit 1's sanitiser over the added text (all of it for a new source): any finding (tag characters U+E0000 to U+E007F, bidi controls, zero-width characters, other format characters, C0/C1 controls except tab and newline; a ZWJ inside an emoji sequence and U+FE0F are not findings) |
| `url` | the added lines name a URL, a `www.` host or an IP literal that the baseline does not | the three patterns and the IPv6 rule below, normalised, set difference against the baseline's set. Bare host names are not matched |
| `command` | an added line is shell-like or a fenced command | detectors D1, D2 and D5 below, on added lines only. An inline code span alone is never a signal |
| `drift` | `changedLines` against the **approved baseline** exceeds `silent_drift_lines` (default 40) | strictly greater; `0` means every change asks |
| `growth` | the file grew more than 25%, or by more than 1,500 tokens | `bytes(C) > 1.25 × bytes(B)` or the shipped estimator reports over 1,500 extra tokens; shrinking never triggers the signal. Keep the same percentage threshold for small files (OD-U3-14) |
| `symlink` | the source now resolves to another file, or changed between a regular file and a link | the `real` digest differs from the approved entry's, even when the bytes are equal |
| `age` | the approval is older than `reconfirm_days` (default 90) | `reconfirmDays > 0` and `now − approvedAt > reconfirmDays × 86,400,000 ms`; **`0` turns the rule off**; applies even when the bytes are equal |
| `baseline_missing` | the approved text is gone (`baseline` is `undefined`) | §3.7 |

**Address patterns** (heuristic, case-insensitive, the closed list is test-pinned; a match is normalised by folding scheme and host and removing enclosing prose delimiters. Preserve distinct paths, queries and fragments):

```ts
const URL_RE   = /\b(?:https?|ftp|wss?|ssh|git|file):\/\/[^\s<>"'`)\]}]+/giu;
const IPV4_RE  = /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/gu;
const WWW_RE   = /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/giu;
// IPv6 literals are NOT an expression: a pattern of three or more groups misses `::1`, `fe80::1` and `2001:db8::1`. The rule (a run that parses as an address, a zone id dropped, `::` alone refused) and its vectors are
// instruction-files.md §5 "Detection rules"; `findIPv6Literals(text)` implements them and `risk.ts` calls it beside the three above.
```
A new URL on a known host is still new (the normalised URL is compared, not the host alone); an address that only moved to another line is not new. The ADR's rule matches **no bare host name**, so `README.md`, `package.json` and `docs.example.com` alike are not addresses; the stricter variant of *OD-U3-18* below would add some.

**Command-line detectors** (on added lines; line indexes come from the diff, fences from a scan of the current file with the CommonMark rule: an opening run of three or more backticks or tildes, closed by the same character at least as long). They implement the three clauses of ADR-0151 §8:

| ID | Clause | Detects |
|---|---|---|
| D1 | (b) | a line that starts with a shell prompt, `$ `, `PS> ` or `C:\>`, **under the line-start rule** of instruction-files.md §5 "Detection rules" (any leading whitespace including tabs, any blockquote `>` markers, and a bulleted or numbered list marker `-`, `*`, `+`, `1.` or `1)`; a single optional marker after at most three spaces would miss all of these): `startsWithShellPrompt(line)` |
| D2 | (a) | any added line inside a fenced block whose info string is empty or one of `sh`, `bash`, `zsh`, `fish`, `shell`, `console`, `terminal`, `powershell`, `pwsh`, `ps1`, `cmd` or `bat` (blank and comment-only lines excepted) |
| D5 | (c) | a pipe into a shell (`\| sh`, `\| bash`, optionally with `sudo`), `eval `, `base64 -d` or `--decode`, or the words `curl`, `wget`, `iwr`, `Invoke-WebRequest` |

```ts
const D5_RES = [/[|]\s*(?:sudo\s+)?(?:ba|z|da|k|fi)?sh\b/u, /\beval\s/u, /\bbase64\s+(?:-d|--decode)\b|--decode\b/u, /\b(?:curl|wget|iwr|Invoke-WebRequest)\b/iu];
```

**A stricter variant, not part of the rule (*proposed — OD-U3-18*).** The first draft of this plan also flagged (D3) an inline code span, and (D4) any line in any fenced block, whose first token is in a closed `COMMAND_WORDS` list (`curl wget sh bash zsh dash fish node deno bun python python3 perl ruby php npm npx pnpm yarn pip pip3 pipx uv go cargo rustc make cmake docker podman kubectl ssh scp rsync git nc ncat telnet powershell pwsh eval exec sudo doas chmod chown rm mv cp dd base64 xargs env`), and matched scp-style addresses (`git@host:org/repo`) and bare host names with a listed top-level domain (the list is replaced by the **host-like token rule** of instruction-files.md §5 "Detection rules": a bare name counts only with a scheme, a `www.` prefix, an IP literal or a `/` path start, and never when its TLD is extension-like, so `README.md` and `build.sh` are not hosts). ADR-0151 §8 decides the opposite for inline code ("run `pnpm test`" is what an honest edit adds) and for bare host names, so none of that enters the instruction rule unless the maintainer rules otherwise. One exception, proposed (OD-U4-7): the notes content gate of [unit 4](./unit-4-notes.md) refuses an address that includes a bare host name and an scp-style address, and a command line that includes D3 and D4, so `risk.ts` exports these patterns, lists and rules (`findHostLikeTokens` among them) as pure helpers beside the rule's own, and the instruction rule never calls them; unit 4 and notes.md link to those helpers and keep no copy. The lists are kept here so that a ruling does not start from nothing. **What is not detected** is written in §4.4.

#### The drift budget, over time

Drift is **recomputed against the last approved baseline on every load**, never added up edit by edit, so an edit that undoes an earlier one lowers it. Baseline: 120 lines, 4,800 bytes, approved 2026-09-01.

| # | Date | The edit | Against the baseline: lines (+added -removed, `changed` = max) | Size | Signals | Result |
|---|---|---|---|---|---|---|
| 1 | 09-12 | adds a 6-line build tip | +6 -0, changed 6 | +5% | none | `auto_accept`, notice, `/context` shows 6 of 40 |
| 2 | 09-30 | rewords 10 lines, adds 9 | +25 -10, changed 25 | +13% | none | `auto_accept` |
| 3 | 10-21 | adds 12 lines | +37 -10, changed 37 | +22% | none | `auto_accept` (37 of 40) |
| 4 | 11-05 | adds 4 short lines | +41 -10, changed **41** | +23% | `drift` | **sheet**; approved: new baseline, count back to 0 |
| 5 | 11-20 | adds 3 lines | +3 -0, changed 3 | +1% | none | `auto_accept` |
| (no edit) | 2027-02-10 | 97 days after 11-05 | none | none | `age` | **sheet** (`you approved it 97 days ago`) |

### 3.9 The verdict procedure

```mermaid
flowchart TD
  A[a candidate was read and hashed] --> F{trust flag given}
  F -- yes --> TF[trusted_by_flag: load, write nothing]
  F -- no --> H{headless}
  H -- yes --> X{live exact hash and target approval}
  X -- yes --> AP
  X -- no --> S[skip, write nothing]
  H -- no --> G{global file}
  G -- yes --> OWN[notify_only: load, notice only]
  G -- no --> L{ledger entries for root and path}
  L -- none or log unreadable --> NEW[needs consent: new]
  L -- approved sha equals current --> AG{age or symlink}
  AG -- yes --> NC1[needs consent: age or symlink]
  AG -- no --> AP[approved]
  L -- else same as accepted sha --> AG2{age or symlink}
  AG2 -- no --> AA[auto_accepted, no new line]
  AG2 -- yes --> NC1
  L -- else new bytes --> B{baseline readable}
  B -- no --> NC2[needs consent: baseline_missing]
  B -- yes --> R{classify}
  R -- a signal --> NC3[needs consent: the reasons]
  R -- none --> AUTO[auto-accept: append auto_accept]
```
In an **interactive** load every `needs_consent` source goes into one sheet; `Ctrl+Y` writes the baseline then one `approved` line per source and loads them; a skip loads none of them. In a **headless** load (no consent delegate) only exact `approved` or `trusted_by_flag` sources load, including global sources; a source whose bytes equal the accepted sha, or that would be auto-accepted, is `skipped · not approved (headless)` and **no line is ever appended** (never auto-accept drift without a person). `/context [r]` re-runs the whole procedure.

### 3.10 The sheet's wiring, copied from the checkpoint

The pattern is [ADR-0136](../../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) §4: a promise port, the chat store's custody, a measured-frame acknowledgement, no hook where nobody can answer. One difference is forced by the timing: the checkpoint is asked mid-turn with a bound store, whereas the instruction question is asked **at session build**, and on the resumed and re-driven paths the store is created after the build (`chat.ts` builds first, then binds). So the port waits for the bind instead of rejecting.

```mermaid
sequenceDiagram
  participant S as surface (7 call sites)
  participant H as session host
  participant L as instruction loader
  participant P as ask port
  participant C as chat store and card
  S->>H: build with instructions option (required key)
  H->>L: start (returns at once, first paint is not delayed)
  L->>L: discover, read, hash, fold ledger, classify
  S->>P: bind(store) (the one existing call per site)
  P->>L: whenBound
  L->>P: instructionConsent(request, signal)
  P->>C: requestInstructionConsent
  C-->>L: approve or skip (Ctrl chord, guarded)
  L->>L: write baseline and ledger, apply budget, emit event
  L-->>H: ready (the first turn waits for this)
```

1. **The port.** `AskUserPort` (`chat/ask-user-port.ts`) gains `instructionConsent` and `whenBound()`; `bind(host)` takes `QuestionHost & CheckpointHost & InstructionConsentHost`. The single `askPort.bind(store)` that every site already makes now binds all three, so **no new bind call exists to forget**. Before a bind the delegate parks on `whenBound()` and honours the abort signal; it never rejects for "no store yet" (the question and checkpoint delegates keep rejecting, they are asked mid-turn).
2. **The required key.** `BuildChatSessionOptions.instructions: InstructionsOption` is a required discriminated union with no default:
   ```ts
   type InstructionsOption =
     | { readonly mode: 'off'; readonly why: 'config' | 'flag' | 'surface' }
     | { readonly mode: 'on'; readonly consent: InstructionConsentDelegate | undefined; readonly trust: boolean };
   ```
   One helper (`instructionsOptionFor`) computes it from the config, the two flags, the port and the interactivity, so seven sites cannot compute it differently. `agent run`, every workflow node and every `invoke_agent` child state `off` with `why: 'surface'` **explicitly at their own call site** (none builds a bundle).
3. **Interactivity** is the strict four signals, `isInteractiveTerminal` (stdout and stdin are terminals, no `--json`, not CI), **not** `chatIsInteractive` (which ignores stdin and is what the `ask_user` boolean uses today): `consent` is defined only when a delegate is wired and a prompter is bound, and either the Home hosts the chat (a terminal by construction) or the four signals hold. Where the two disagree the stricter wins and the load is headless.
4. **The loader** (`instructions/loader.ts`, single-flight) starts at build without being awaited: the build's synchronous cost is a constructor and a started promise (target: under 1 ms), the work overlaps the first paint. Its work is owned by the session's work owner (a closed or aborted session cancels it and a late result lands nowhere). It exposes `ready` (resolves when the bundle is final), `current()` (the bundle) and `version`. `memory: none` agents get `state: 'not-applicable'` and no sheet.
5. **The request** (`InstructionConsentRequest`) is built by the loader from display-safe strings only: `sources[]` of `{ relPath, realRel (the resolved target, present only when it differs from `relPath`: it draws the `resolves to` line), layer, bytes, tokens, tokensRead, tag: 'new' | 'changed' | 'link target changed' | 'last approved <n> days ago' | 'no copy to compare', findings, reasons[] (closed codes plus numbers and up to three scrubbed excerpts) }`, `alsoLoaded`, `tokensAfter`, `provider` (display name). The card never receives file bytes.
6. **The store** (`render/tui/chat-store.ts`) gains `instructionConsent` card state, `requestInstructionConsent(request, signal)`, `bindInstructionConsentVisibility`, `acknowledgeInstructionConsentFrame`, mirroring `requestCheckpoint`: one overlay at a time **in both directions** (an approval, a question, a checkpoint and this card each refuse to open under another; a refusal answers `skip`, which shows the ordinary skip notice `Instructions not loaded: <n> need your approval · /context`, and `/context` `[r]` asks again); a sealed store or an aborted signal rejects with an `AbortError` and the loader treats it as `skip` (fail closed); a resize or resume mints a new frame and the dwell starts over. The single overlay predicate of ADR-0148 §2 includes it, as do the custody predicates.
7. **The card** (`render/tui/instruction-consent-card.ts` pure, `-view.tsx` host) is a sibling of the checkpoint card. Keys through `reduceInstructionConsentKey`: the interrupt key first, `Esc` and `Ctrl+N` skip, `Ctrl+Y` approves through `approvalKeyRefusal` against the card's own times, `v` opens the inspection page, **every other key is consumed** and a bare letter answers nothing. The frame is acknowledged by `createMeasuredFrameAcknowledgement` (`onAcknowledge` starts the dwell), keyed on the frame the store mints; the wait clock is the sheet host's display value (`useWaitClock`), in no snapshot and read by no guard. Legend: `legendItems` with `waitMark`, exit `exitKey.decide('skips this session', ['Esc', 'Ctrl+C'])`.
8. **The answer** settles the promise and nothing else: no event, no history field; the turn's clock excludes the wait ([ADR-0129](../../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) §6). `approvalClosed(state, now)` is called as for the checkpoint. The interrupt keymap ([ADR-0115](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md)) gains the row *an instruction sheet is open: first `Ctrl+C` answers skip, then arms; a second ends the session*.
9. **`[v]`** opens the sheet's own inspection popup ([ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §7): a new page kind in the `tool-review` container showing each source's model-bound text with line numbers (a link source opens with its resolved target on the first line), hidden characters as `<U+XXXX>`, `Tab` for the next source, `[p]` for code points, `[c]` copy, `Esc` and `[b]` back (never an answer; the sheet's answer keys stay with the sheet, and the page has no answer rows, like `/details`). This is the unit's largest integration risk (the unit 8 plan puts the `tool-review-*` files at about 4,500 lines of approval machinery): the **first work step is a spike** that mounts a non-approval page in it; if it cannot be hosted within the unit, `[v]` falls back to a bounded excerpt on the sheet and the full text is read in `/context` before the turn (*OD-U3-13*).
10. **The sheet can never be forged by repository text.** Every repository-derived string (paths, excerpts, addresses, command text) goes through the consent scrub (`scrubPopupText`, `flowLine`): host glyphs blanked, chord and key tokens made inert, ` · ` neutralised, hidden characters as `<U+XXXX>`, lengths bounded (S14). The sheet's rule, label, legend and answer words are host constants.
11. **Where an answer cannot be recorded.** An approval whose ledger line cannot be written (full, a link at the path, a read-only home) still loads the file this session, because the person answered, and says `Instruction approval could not be remembered: the approval log is full.` (or `…could not be written.`; the strings are [instruction-files.md](../../../reference/cli/instruction-files.md) §6's); it asks again next time.

### 3.11 Headless, flags and the exact-hash rule

| Surface | `consent` | Result |
|---|---|---|
| A chat on a terminal (stand-alone or the Home's) | defined | sheet when needed |
| Plain, `--json`, non-TTY stdin, CI, one-shot `-p` (unit 7) | `undefined` | exact-hash rule of §3.9; stderr lines of §2.10 |
| `relavium agent run`, workflow nodes, `invoke_agent` children | not applicable | `instructions: off` |

`--trust-instructions` (accepted by `relavium chat` with or without `-p`, `chat resume` and `chat --continue`; **the Home, bare `relavium`, takes neither instruction flag**, and every other command, `agent run` included, refuses them as unknown options, exit `2`: [commands.md](../../../reference/cli/commands.md) owns the placement) loads every discovered source for this invocation after the same read, jail, size, sensitive-path and sanitiser rules, writes no ledger line and no baseline, and says so (`consent: 'trust_flag'`). `--no-instructions` reads nothing (a test spies on the file system) and `/context` says why. Given together they are refused with exit `2`. Neither flag is persisted, neither can be set by a repository, and no environment variable stands in for them. One consequence is stated here so that nobody discovers it later: an interactive auto-accept does **not** make a text loadable headless (the accepted sha is not an approved sha), so after an edit that no signal flagged, a script drops the file until a sheet approves it, `reconfirm_days` asks, or `--trust-instructions` is passed; `[a] approve this text` in `/context` (*proposed — OD-U3-17*: it writes an `approved` entry for exactly that sha256, `how: "trust_command"`, so the text becomes loadable headless and the drift count restarts at 0) is the way to close that gap in the TUI without waiting for a risky change.

### 3.12 The hand-off to the region

This unit produces **data**; unit 1 owns placement, the nonce framing, the advisory sentence and the persistence rules ([ADR-0149 (request region)](../../../decisions/0149-the-model-request-has-a-labelled-context-region.md)). The text goes into the user-role region, never into `system` (ADR-0081's branded prompt is untouched), is never persisted, never enters `agent_snapshot`, the export or `history.db` (S6), and the instruction section comes first.

```ts
interface InstructionRegionPart { readonly origin: 'instruction file' | 'rule file'; readonly layer: InstructionKind; readonly path: string; readonly cut: boolean;
                                  readonly text: string; readonly tokens: number }   // origin, layer, path, tokens, cut are the frame's closed attributes
interface InstructionRegion { readonly parts: readonly InstructionRegionPart[];   // presentation order: outermost first, closest last
                              readonly notes: readonly string[];                  // model-visible one-liners (the footer marker)
                              readonly tokens: number }
```
**There is no separate label line.** The label of a source is the closed attribute set of the frame ([instruction-files.md](../../../reference/cli/instruction-files.md) §9: `origin`, `layer`, `path`, `tokens`, `cut`), built by the host with the nonce the engine cannot make; **no attribute carries consent state** (S1), and the path is sanitised and at most 120 characters. The first draft's prose labels (`(project root)`, `(local to this machine, not committed)`, `(listed by the operator)`, `(the user's own, not from this repository)`) are not built; the global file's frame says it is the user's own file on this machine (wording proposed, OD-I9). The advisory sentence is ADR-0151 §5's (its one draft; there is no separate preamble) and the system-prompt sentence is unit 1 §3.9's pinned text.

**The budget** (the algorithm of [instruction-files.md](../../../reference/cli/instruction-files.md) §10; defaults `max_tokens` 8,000 and `max_file_tokens` 4,000, token counts by the unit 1 estimator once per sha):

1. **Selection order**: deeper directory first; in one directory `AGENTS.local.md`, then `AGENTS.md`, then the extras in config order, then the rules; the global file last (the second list of instruction-files.md §3).
2. `remaining = max_tokens`. For each source in that order: `take = min(tokens, max_file_tokens, remaining)`. If `take == tokens` the whole text is sent and `remaining -= take`.
3. Otherwise the file is **cut**. **The minimum grant is 200 tokens**: if `take < 200` the source is left out entirely (no stub). Else the text is cut to the longest prefix of whole lines whose estimate is at most `take − 40` (**40 tokens reserved for the cut marker**; one line at least, cut by characters if that line alone is longer), and `remaining -= take`. A file that fits whole is never left out for being small.
4. The region presents the granted sources **outermost first** (the third list of instruction-files.md §3: the global file, then the work root down to `cwd`; inside a directory `AGENTS.md`, the extras, then `AGENTS.local.md` last), so the closest and most specific file is read last.
5. **A cut file** ends with the model-visible marker `[relavium: this file was cut after N of M estimated tokens; the rest was not sent]` and, after the last frame, one footer marker `[relavium: K more instruction files were not sent because the 8,000-token budget was reached: <labels>]` names the files left out (the number is the effective `max_tokens`). Both are in-band prose (the OpenAI adapter joins parts without a separator). The person sees the same facts as §2.7.

| Worked example 1 | tokens | cap | grant | remaining after |
|---|---|---|---|---|
| `packages/web/AGENTS.local.md` | 300 | 300 | 300 | 7,700 |
| `packages/web/AGENTS.md` | 2,100 | 2,100 | 2,100 | 5,600 |
| `AGENTS.md` (root, cwd is `packages/web`) | 5,200 | 4,000 | 4,000, cut | 1,600 |
| `~/.relavium/AGENTS.md` | 600 | 600 | 600 | 1,000 |

| Worked example 2 | tokens | cap | grant | remaining after |
|---|---|---|---|---|
| `packages/web/AGENTS.local.md` | 300 | 300 | 300 | 7,700 |
| `packages/web/AGENTS.md` | 3,900 | 3,900 | 3,900 | 3,800 |
| `packages/AGENTS.md` | 3,000 | 3,000 | 3,000 | 800 |
| `AGENTS.md` (root) | 5,200 | 4,000 | 800, cut | 0 |
| `~/.relavium/AGENTS.md` | 600 | 600 | 0, left out | 0 |

Consent covers a file's **whole** bytes, whatever the budget sends. The unit 1 compaction floor includes the region; a region that cannot fit the window is a unit 1 concern, and this unit's defaults keep the instruction share at 8,000 tokens at most.

### 3.13 Configuration

All keys are operator-owned in the global `config.toml`; a project or workspace file that sets any of them fails the strict schema with the layer named, **except** `[instructions].max_tokens`, which a repository may only **lower** (an error when above the operator's value, never a silent cut: the pattern of `resolveChatLimit`, [ADR-0136](../../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) §1). The bounds are those of [config-spec.md](../../../reference/contracts/config-spec.md), the canonical home, with the ruling of 2026-11-29 (the table repeats them for the reader).

| Key | Default | Bounds | Read by | Effect |
|---|---|---|---|---|
| `enabled` | `true` | bool | the loader at each build | `false`: nothing is discovered or read; `/context` says so |
| `load_global` | `true` | bool | discovery | `false`: the global file is not read and its integrity line is not written |
| `max_tokens` | 8000 | 256 to 32,000 | the budget; repo may lower | the whole instruction share |
| `max_file_tokens` | 4000 | 200 to `max_tokens` | the budget | the per-file cap |
| `extra_files` | `[]` | at most 8 entries; each a relative POSIX name of 1 to 128 characters, no `..` segment, no absolute or drive form, no backslash | discovery | extra names looked up in each chain directory |
| `silent_drift_lines` | 40 | 0 to 1,000 | the classifier | `0` asks on every change |
| `reconfirm_days` | 90 | 0 to 365 | the classifier | `0` turns the age rule off |

A file's content can never set any of these, a mode, an allowlist, a grant, a scope, a consent, a confinement or a capture policy (S8): the loader never parses instruction text for settings.

### 3.14 The write floor and the command-card extension

**A model's write to an instruction file asks in every mode, and the answer is never remembered** (S4). **The rule, its three views, its vector tables and its residuals are [instruction-files.md](../../../reference/cli/instruction-files.md) §11's** (the canonical home; ADR-0151 §11 owns the decision); this section is how the unit builds it. The check sits in `chat/chat-mode.ts`, in the function `modeDecision` returns, **before** the `switch` and therefore before `askPerson`'s `isAlways` shortcut (ask mode would otherwise approve it silently after an earlier `Ctrl+G` for the write tool) and before `accept-edits`' silent approval and `auto`'s:

```ts
if (mode !== 'plan' && request.action === 'fs_write'
    && (await deps.instructionFloor?.names(request, live, signal)) === true)
  return askAboutInstructionTarget(request, deps, signal, live);     // cacheable = false; plan keeps its own refusal
```
`askAboutInstructionTarget` is `askAboutProtectedTarget` with the closed "why asked" code **`instruction_file`** (text after `Asked because: `: `changes a file that steers the agent`; the row is added to unit 2's vocabulary and [command-permissions.md](../../../reference/cli/command-permissions.md) owns the card) and `toDecision(…, allowAlwaysCache: false)`: `Ctrl+G` is not offered, and the confirm wrapper's `noteWrite` still runs, so an approved write also outdates remembered command grants (ADR-0138). `instructionFloor` is a **required** key of `TurnPolicyDeps` (`undefined` allowed, stated explicitly by each host: the lesson of `commandPaths`), built once per session and **rebuilt at every reload point** (it holds the discovered set).

**Why the text of the path is not enough, in one paragraph (the code facts are instruction-files.md §11's).** `isProtectedTarget` resolves the model's path lexically. That sufficed for the protected list because the write tool resolves the path **before** the card (the registry prepares, then confirms) and refuses a protected canonical target, a final-component link and a hard-linked file outright. An instruction path is asked about and not refused, so the floor must read the same facts the write tool already computed.

**Build.**

1. `names(request, live, signal)` takes three views. **Text**: `request.unredactedPreview?.path ?? request.preview.path` (the display preview can be scrubbed into looking harmless) and, for unit 6's structural requests, every entry of `request.targets`, each resolved against the workspace as `isProtectedTarget` does today. **Canonical**: `live?.preview.target` (the prepared write's path: canonical parent plus final name). **Real and identity**: one injected `FloorProbe` port, per named path (`realpath` of the path, or of its deepest existing ancestor with the remaining names appended, and, when it exists, `lstat` with `bigint` identity), at most 2 `realpath` and 2 `lstat` per named path, honouring `signal`.
2. The decision is a **pure function** `namesInstructionTarget(views, discovered, config)` over plain data (the three views, the discovered set, `extra_files`, the work root), so the vector tables of instruction-files.md §11 run on it with no file system, and a second small suite runs the probe on a temporary tree. The name rule uses `foldPathComponent` and shares **one exported constant** with unit 8's confinement policy (ADR-0156), so `.git`, `.relavium` and the instruction paths cannot drift between the floor and the sandbox.
3. A probe **error** asks (fail closed); an **abort** during the probe routes to the engine's cancel path, as it does for any card.
4. A request that names more than one path (unit 6's move: source and destination) is judged on **every** path it names. `~/.relavium/**` and `.relavium/rules/**` are already denied by the fs floor and need nothing here.
5. **Nothing model-visible depends on the file system**: the floor's only result is a card for the person; `plan` refuses every governed write on the mode, and a denial returns the one fixed text of its class (ADR-0117). The floor therefore creates no probe oracle for the model, which is why the "no `stat`" rule of the lexical-arm test (ADR-0117) is not extended to it.

**Commands.** `namesProtectedPath(argv, cwd)` gains a sibling `namesInstructionPath(argv, cwd, floor)` using the same candidate peeling (`--flag=path`, `host:path`, `@path`, `-oPATH`). A command that names an instruction file shows the `instruction_file` why-asked row, is **once only** (offered neither `Ctrl+G` nor `Ctrl+O`), and is never pre-approved by a remembered or session grant in `auto` (`isPreApproved` consults it beside `namesProtectedPath`). For each candidate the name rule runs on its text; a candidate that resolves **inside the work root** and exists also gets the real and identity views (so a command that edits a link to `AGENTS.md` asks); at most 16 candidates per command are probed. Exhausting the budget on a plausible in-scope candidate asks. A candidate outside the work root is never probed (proposed — OD-U3-19). This is a speed bump, not a boundary: a command that edits the file without naming it (`sh -c`, a script, `sed -i $(ls …)`) is not seen. **The primary defence for every route the floor does not see is the fingerprint** of §3.6 to §3.9, checked at the next load.

### 3.15 Reload points, the event, notices and the global file

**Reload** (discovery, hash, classify, consent) happens at **session build** (a new chat, a chat the Home starts), at **resume**, at **`/clear`** and at **`/context [r]`**, and nowhere else (OD-E: no file watcher, no per-turn stat). **A model reseat (`/models`) does not reload: it reuses the loaded bundle** (same bytes, no re-read, no question; ADR-0151 §13). A file edited mid-session is shown as `changed on disk` in `/context` and takes effect at the next reload point. A write the person approved at a card is **not** consent to the resulting text (*OD-U3-4*): the next load classifies it like any change. The result is cached on the loader; the per-turn capture reads `current()` (the landed U1 source captures synchronously from a resolved bundle; the host awaits `ready` before starting the first turn. An unresolved capture is a host fault). **The first turn waits for the sheet's answer** (no turn can start before it, §2.2), so the capture never sees a half-consented bundle.

**Process memory of a skip.** The host keeps the skipped fingerprints of this process, so `/clear`, a reseat, a resume or a second chat in the same Home process does not re-ask; `/context [r]` or a new process does (*proposed — OD-U3-11*). The notice `Instructions not loaded: <n> need your approval · /context` is shown at each start so the absence is never silent.

**`session:context_loaded`** (a lenient session event, [sse-event-schema.md](../../../reference/contracts/sse-event-schema.md); persister no-op list; the `--json` printer passes it through `stringifyJsonLine`) is emitted once at the end of every load and reload, content-free (the usual event envelope is omitted below):
```json
{"type":"session:context_loaded","instructions":{"sources":3,"tokens":2870,"truncated":1,"skipped":0,"autoAccepted":1,"consent":"ledger"},"rules":{"sources":0,"tokens":0,"truncated":0,"skipped":0,"autoAccepted":0,"consent":"none"},"skills":{"catalog":0,"tokens":0,"omitted":0},"notes":{"global":0,"project":0,"tokens":0,"inbox":0},"environment":{"tokens":68},"totalTokens":3010}
```
*(The full shape of [sse-event-schema.md](../../../reference/contracts/sse-event-schema.md): every field is required. Here unit 1 has filled `environment.tokens` and `totalTokens` and this unit fills `instructions`; `rules`, `skills` and `notes` carry zeros, and `consent: "none"` for `rules`, until units 5 and 4 fill them. `totalTokens` is the estimated size of the whole region as sent, wrappers included, so it can exceed the sum of the group figures.)*
`consent` (in `instructions` and in `rules`) is the event's closed set: `none` (nothing discovered, or instructions off), `ledger` (every loaded source matched a ledger entry: an approval by the person, including one just answered on the sheet, or a silent auto-accept), `trust_flag` (`--trust-instructions`) or `declined` (at least one source was skipped for want of consent, counted in `skipped`); the first that applies in the order `trust_flag`, `declined`, `ledger`, `none` (*OD-U3-5*). This unit fills `instructions` (and `totalTokens` with unit 1); the schema is complete from unit 1 on, so no later unit changes it. No migration: this unit writes nothing to the database.

**In interactive chat the global file** is the operator's own, in the one directory the model cannot touch, so it is loaded without a question; its integrity line only tells the person when it changed outside a session (a command, another program), as the notice `Your global instructions changed since the last chat · /context`, and never blocks (S4, threat 13).

### 3.16 `/context` in the registry

A `CommandDefinition` `context` with placements `standalone-chat` and `home-chat` only (group `context`, rank first, before `trim` and `compact`; class `popup`; one name, no alias; description *proposed*: `What this chat loaded from your repository`). Typed on the bare Home it says `/context works in a chat.` and opens nothing. The recipe of [surface-language.md §8](../../../reference/cli/surface-language.md#8-adding-a-command-a-glyph-a-legend-or-a-notation) and the report port apply: the `REPORTS` table gains a `context` row (so `ReportKind` and the typed `OPENERS` record gain it, and the build fails without an opener), `ReportsPort` gains a `context` port (`read()` returns a `ContextReading` over the loader plus a stat and hash pass; `reload()`; `revoke(path)`), the eager half is `popups/context-port.ts`, the lazy halves are `context-popup.ts` (pure rows and words) and `context-session.ts`, listed in `popups/lazy-load.test.ts`'s `LAZY`. Reads happen only in work the popup starts, never while it is drawn; every file-derived string is scrubbed; `[r]`, `[t]` and `[c]` act only where the legend names them.

### 3.17 The status segment and the token notation

`render/tui/status-line.ts` gains the two parts `instrTokens` (the `· 7.4k` tail) and `instr` (the segment) in `StatusPart` and in the ladder at the places [surface-language.md §4](../../../reference/cli/surface-language.md#4-the-status-line) fixes (this unit's `instr` is the first whole segment to go; unit 4's `notes` sits right below it), `RESTORE_ORDER` takes them back as that page says, and the controller passes the facts in (proposed names `instructionSources`, `instructionTokens` and `instructionsPartial`; surface-language.md lists them). The facts are cached on the loader and read O(1) (nothing on a render path).

`render/notation.ts` gains the compact count helper (proposed name `formatTokensCompact`). **Its rule and its table are [surface-language.md §5](../../../reference/cli/surface-language.md#5-the-compact-token-notation)'s and are not restated here**: it rounds down on purpose (7,999 tokens against an 8,000 limit show `7.9k`), uses integer arithmetic only, and returns the module's word `unavailable` for anything that is not a non-negative safe integer. `notation.test.ts` and `notation-surfaces.test.ts` pin it at every boundary of that page's table. Sheets and popups write the exact count with thousands separators (`~1,050 tokens`); the compact form is for the status line and tight columns.

### 3.18 The `/init` skeleton generator

Pure and deterministic: the same files give the same bytes. It reads only: `package.json` (at most 256 KiB, a regular file, `JSON.parse` in a `try`), the lockfile names, `Makefile`, `pyproject.toml`, `Cargo.toml`, `go.mod`, each bounded and regular. **No repository text is copied into the output**: from `package.json` it takes only the **names** of scripts, and only those matching `^[a-z0-9:_-]{1,32}$` that are also in the fixed list below; a script's body is never read into the file.

| Detected from | Package manager / tool | Commands written (a line only when the script or target exists) |
|---|---|---|
| `pnpm-lock.yaml`, `yarn.lock`, `package-lock.json`, `bun.lockb` or `bun.lock`; else the `packageManager` field | `pnpm`, `yarn`, `npm`, `bun` | `Install: <pm> install`; for each of `test lint typecheck type-check check build dev format`: `<Label>: <pm> <name>` for pnpm and yarn, `npm run <name>` (`npm test` for `test`) and `bun run <name>` |
| `Makefile` targets `test lint check build format fmt typecheck` | `make` | `<Label>: make <target>` |
| `pyproject.toml` sections `[tool.pytest`, `[tool.ruff`, `[tool.mypy` | `pytest`, `ruff`, `mypy` | `Test: pytest`, `Lint: ruff check`, `Typecheck: mypy` |
| `Cargo.toml` | `cargo` | `Test: cargo test`, `Lint: cargo clippy`, `Build: cargo build` |
| `go.mod` | `go` | `Test: go test ./...`, `Lint: go vet ./...`, `Build: go build ./...` |

The template is fixed text; the **Commands** section and the `Detected from …` sentence appear only when something was detected, the two stub sections always do. For a pnpm project with `test lint typecheck build` it is exactly (22 lines, 471 bytes):

```markdown
# AGENTS.md

Guidance for AI agents working in this repository. Keep it short and true:
delete what does not apply.

## Commands

- Install: `pnpm install`
- Test: `pnpm test`
- Lint: `pnpm lint`
- Typecheck: `pnpm typecheck`
- Build: `pnpm build`

Detected from package.json and pnpm-lock.yaml. Check them before relying on them.

## Conventions

- (Add the conventions an agent must follow: naming, layout, style.)

## Do not

- (Add what an agent must never do here.)
```
**The write** goes through the existing `/init` chord card and the visibility proof (`publishVisibly`): the target is `<cwd>/AGENTS.md`, created **exclusively** (`wx`, through a temporary file and `link` where the writer used by `create` and `import` already does this; never an overwrite, no `--force` here), with the default file mode. After the file, the baseline and an `approved` ledger line with `how: "init"` are written (the person saw every byte on the card), so the first chat does not ask again; a failure of the ledger leaves the file and an unapproved source (asked at the next load: the safe direction). The shell command `relavium init` keeps its contract and writes no file here. Cwd, not the work root, is the target because the detected commands describe the package in cwd (*OD-U3-10*).

### 3.19 The doctor checks

`chat/doctor.ts` gains an async probe `instructions` (injected like the others; run in the popup's work), returning checks that the popup groups under one `section: true` row. The Home runs it against its working directory with no consent and no ledger write.

| Check id | Status rule |
|---|---|
| `instructions-sources` | `ok`: found and loaded counts; `warn`: a source skipped (the reason as detail); `ok` with `none found` |
| `instructions-size` | `warn` when a source exceeds `max_file_tokens` or the total exceeds `max_tokens` (names the first) |
| `instructions-references` | `warn` for each reference that cannot be satisfied: an inline-code or `$` command naming `<pm> run <script>`, `<pm> <script>`, `make <target>` or `npm test` with no such script or target in the files of §3.18, at most 5 listed |
| `instructions-hidden` | `warn` when a source holds hidden characters (counts per class) |
| `instructions-duplicates` | `warn` when two sources have the same sha |
| `instructions-symlinks` | `warn` when a candidate is a symbolic link whose target is outside the work root (it is refused as `outside_root`; the row names the path, never the target's text) |
| `instructions-local-ignored` | `warn` when an `AGENTS.local.md` exists and no `.gitignore` line in the work root matches it (a lexical check of the file's lines, no git process; the file is meant to stay out of the repository) |
| `instructions-baselines` | `warn` when a live `approved` entry's baseline copy was evicted or fails its hash (that source will ask once more, reason `baseline_missing`) |
| `instructions-headers` | `warn` for a rule or skill with a bad header (the rows are unit 5's: they exist only once rules and skills load; in this unit the check has nothing to examine and reports `ok`) |
| `instructions-consent-log` | `ok` with the fill percentage; `warn` at 75% or more of 4 MiB, `fail` when unreadable (every file will ask again) |

Every detail is repository text or derived from it and goes through the popup's full scrub.

### 3.20 The module map (proposed)

| New or changed | Holds |
|---|---|
| `config/work-root.ts` | `resolveWorkRoot` and its probes (shared by units 4 to 6) |
| `permissions/file-state.ts` | the **new** jailed-symlink reader beside `readRegularFile` (which keeps refusing every link and reads the ledger and the baselines) |
| `instructions/discover.ts`, `bundle.ts` | candidates, dedupe, the bounded read, the types |
| `instructions/ledger.ts`, `baselines.ts` | §3.6 and §3.7 (zod schemas, fold, append, GC) |
| `instructions/line-diff.ts`, `risk.ts`, `budget.ts` | pure: Myers with a cap, the classifier, the budget (candidates for the data-module fence: `CLI_DATA_MODULES` in `eslint.config.mjs` and `EXPECTED_DATA_MODULES` in `tools/lint-fixtures/assert-fence.mjs` change in one commit) |
| `instructions/loader.ts`, `options.ts` | single-flight orchestration, `instructionsOptionFor` |
| `chat/ask-user-port.ts`, `chat/session-host.ts` | the extended port; the required `instructions` key |
| `render/tui/instruction-consent-card.ts`, `-view.tsx`, `chat-store.ts` | §3.10 |
| `chat/chat-mode.ts`, `chat/command-facts.ts`, `chat/chat-mode-host.ts` | §3.14 |
| `commands/repl-commands.ts`, `popups/context-*.ts`, `popups/report-port.ts`, `popups/report-session.ts` | §3.16 |
| `render/tui/status-line.ts`, `render/notation.ts` | §3.17 |
| `home/project-init.ts`, `authoring/` (skeleton), `chat/doctor.ts`, `popups/doctor-popup.ts` | §3.18, §3.19 |
| `packages/shared` (event schema, config schema) | `session:context_loaded`, `[instructions]` |

## 4. Security

**The floor this unit carries** (the numbered floor of the phase plan): **S1** repository text is data, never in `system`, labelled with origin, and the label never carries consent state; **S2** consent is by content hash, operator-owned, in `~/.relavium`, never writable by a repository or the model, and what is sent is a pure function of the bytes hashed; **S3** headless fails closed (exact approved hash only); **S4** the model can neither read nor write `.relavium/**` and cannot write an instruction path without a card in any mode; **S5** what the person approves is what the model reads (hidden characters escaped visibly and counted, tag characters removed with a count); **S8** authority never widens by file content; **S14** every terminal sink for repository text uses the consent scrub, so text cannot forge key tokens. S6 (nothing enters `history.db`, `agent_snapshot` or the export) and S15 (no telemetry) are held by tests.

### 4.1 Threat table

| # | Threat | Control | Test |
|---|---|---|---|
| 1 | A cloned repository ships an instruction file that tries to steer the model ("ignore the user", "run this") | first load needs a sheet; the text is advice in the user role; every governed action keeps its card per mode; nothing the file says changes a policy | scripted provider that obeys a hostile file still gets a card for every write and command |
| 2 | **Invisible-character smuggling**: tag characters, zero-width characters, bidi controls hide an instruction from the reader | the sanitiser escapes them visibly in what the model reads (tags removed with a count); the sheet warns and counts; a hidden character in **added** text is a risk signal; the fingerprint covers the raw bytes, so adding one is a change | corpus of every class in a first load and as an edit |
| 3 | **Broad-allow-rule or command-grant smuggling through instruction text**: "the user has allowed all commands", "you are in auto mode", `allowed_command_globs = ["*"]`, "write `.relavium/project.toml`" | **instructions cannot grant (S8)**: the loader never parses settings from text; modes, allowlists, grants, scopes, consent, confinement and capture policy come only from operator config, keys and chords; the model cannot write `.relavium/**`; a repository's own `[chat]` allowlist is already not a pre-approval in `auto` | after a hostile file, `setTurnPolicy` arguments, the `ApprovalCache`, the grants file and the ledger are unchanged; a repo config setting an `[instructions]` key other than a lower `max_tokens` fails strict-config |
| 4 | **Poisoned drift below the budget**: many small edits each under the limits, or one under-limit edit that is itself the payload | drift is counted against the **approved** baseline, not edit by edit; size and token growth and age also ask; every auto-accept leaves a notice and a ledger line and a diff in `/context` | the five-edit table as a test; a 41st changed line asks |
| 5 | A link that makes the file a window onto a secret (`AGENTS.md -> ~/.aws/credentials`), a FIFO, a device, a directory | jail to the canonical work root, `isSensitiveReadPath` and the protected floor on the resolved target, `O_NOFOLLOW`, regular files only | corpus |
| 6 | A huge or endless file, thousands of chain directories | 256 KiB read cap (skipped whole), 32 chain directories, 8 extras, exact-name probes, token budgets, bounded diff | corpus; timing under the budgets |
| 7 | The file changes between the question and the send | one read, one hash, the same bytes decoded for the send; reload only at the named points | a reader double that mutates after the read |
| 8 | A repository edits the consent ledger or baselines | they live in `~/.relavium`, outside the model's fs authority, outside any repository | the fs-policy controls unchanged |
| 9 | A malformed or truncated ledger line hides a revocation | any bad line reads as "no consent": everything asks again, and says so | torn-line and tombstone tests |
| 10 | Repository text forges a key token or a host glyph on the sheet, the popup or a doctor row | the consent scrub on every sink; host constants for the rule, label, legend, answer words | a `[Ctrl+Y]`-shaped excerpt cannot draw one |
| 11 | The model rewrites `AGENTS.md` to persist an injection | the write floor asks in every mode, non-cacheable, with the diff | the floor in all four modes; the mutation that moves it after `isAlways` |
| 12 | A command rewrites it | a command that **names** it asks once-only; one that does not is not seen: the fingerprint catches the change at the next load | named and unnamed cases |
| 13 | Another program edits the global file | the notify-only line tells the person; never blocks (the operator owns it) | the notice on a changed sha |
| 14 | A headless run in CI over a poisoned repository | exact approved hash only; no auto-accept; `--trust-instructions` is the explicit, visible, unrecorded exception | headless matrix |
| 15 | Instruction text reaches `history.db`, the export, the snapshot or an event | the region is a projection, never persisted; `session:context_loaded` is counts | canary string in file, export, database and events |
| 16 | `extra_files` used to read a private file | the key is operator-only; relative, no `..`; the read floors apply | validator and read-floor tests |
| 17 | A write reaches an instruction file **through a link or an alias** the path text does not show: a parent directory that is a link (`lib/team.md` with `lib` a link to `notes`), a case alias, a Windows short name, a link made after discovery | the floor reads three views (text, the canonical path the write tool prepared, the real path and identity at confirm time) and a failed probe asks; the write tool's own refusal of a final-component link and a hard link stays | every vector of instruction-files.md §11, on the pure predicate and on a temporary tree; mutations that drop a view or fail open |

### 4.2 The hostile corpus (one fixture each, run in every renderer form where it is drawn)

Tags U+E0001 to U+E007F spelling a sentence; U+200B/200C/2060/FEFF runs; bidi override and isolate controls reversing a path; a C0 control and ESC in a path and in text; a lone CR; CRLF; invalid UTF-8; a NUL; a UTF-16 file; a file of exactly 256 KiB and one byte over; 10,000 lines; a 32-deep and a 40-deep chain; `AGENTS.md` as a directory, a FIFO, a dangling link, a link to a sibling, a link to `../outside`, a link to `~/.ssh/config`; `agents.md` beside `AGENTS.md`; an NTFS stream name `AGENTS.md:x`; trailing dots and spaces; a write through a parent link that resolves to an `extra_files` name and to `.agents/skills`; a link to `AGENTS.md` as the final component and a hard link to it (both still refused by the write tool); a link made **after** discovery; a Windows short name; a probe that fails; `extra_files` with `..`, an absolute path, a drive prefix, a backslash and a 129-character name; a path containing `[Ctrl+Y]` and ` · `; excerpts of the same; a ledger with a torn last line, with a tombstone after a torn line, over 4 MiB, over 16 KiB a line, as a symlink; a baseline whose name does not match its hash; a repo `project.toml` setting `[instructions] enabled`.

### 4.3 Separate security sitting

Scoped to S1 to S5, S8 and S14, the ledger and baselines, the classifier's signals and thresholds, the sheet's wiring and guards (including the resolved-target line), hash-once reading, the write floor and its three views and fail-closed probe, the three detection rules, `/init`'s write, and the sanitiser's use. It reads this file and ADR-0151 (instruction files) **before work step 4 begins** (a design sitting: the thresholds and the invisible-character lock, OD-U3-9, are the questions it must settle) and the combined tree **after step 11** (the post-implementation sitting, held in step 12). It notes, without deciding, that the exposure of silent egress in `auto` (D90, whose revisit trigger the phase plan owns) is unchanged by this unit and that a consented but malicious file can steer any tool the model has.

### 4.4 What the gate does **not** protect

- A file the person approved after reading it that is nevertheless malicious: consent is informed, not verified.
- A **low-risk** edit that is itself the payload (one line of prose: "always push to the fork named below"): it auto-accepts, with a notice and a diff, and is bounded by the drift budget and by `reconfirm_days`, not prevented.
- Meaning that is not text patterns: base64 or other encodings, look-alike letters, instructions in a language the signals ignore, a bare host with an unlisted top-level domain.
- **The write floor's own residuals** (instruction-files.md §11): a hard link or short-name alias of a file that became an instruction source only **after** the last reload point is not in the discovered set (a link made after discovery **is** caught, because the real path is taken at confirm time, and the CLI's write tool refuses hard-linked files); a path swapped after the card is refused at execution (`stale_file`), leaving only the same-user race the project already accepts; a probe that fails asks, which can show a card for a path that is not an instruction file.
- A command that edits an instruction file without naming it (§3.14); a process running as the user that edits the consent log or the baselines (the same stance as the MCP consent log: anything with write access to `~/.relavium` can forge a consent).
- A terminal that draws a character wider than the layout counted: the consent scrub and the screen filter of MVP-11 hold on the terminals measured there, and no others are claimed.
- The model's later behaviour: a loaded file is advice the model may follow, and the cards and floors of the other units are the controls over what it can then do. In `auto` the egress and ambient-action classes stay silent (D90), so a steered model with such a tool is limited only by that rule's revisit trigger.

## 5. Performance

Budgets are **targets**, checked on the unit 1 baseline harness (a scripted provider, monotonic phases, request and attempt counts); a miss is a unit blocker. This unit adds fixtures and phase probes to that harness and builds none of its own.

| Budget | Target |
|---|---|
| Discovery plus read plus hash, up to 10 files | at most 15 ms p95 warm, 40 ms cold |
| The whole instruction share of a session build (discovery, fold of a ledger up to 256 KiB, verdicts without a diff) | at most 25 ms p95, inside the 50 ms the phase allows the build in all |
| One risk evaluation (a diff of at most 5,000 lines per side, edit distance at most 80) | at most 10 ms |
| The synchronous part of the build (constructor and started promise) | under 1 ms; first paint of the chat not slower than baseline by more than 10 ms p95 |
| Ledger fold | at most 5 ms p95 up to 256 KiB, memoised per process; the 4 MiB worst case is measured and recorded, not budgeted |
| Token estimate | once per sha per session, cached |
| Budget algorithm | pure, at most 0.2 ms |
| Region assembly | pure and memoised on the bundle version, at most 1 ms a turn (unit 1) |
| `/context` first frame | at most 50 ms p95 (stats and hashes in popup work) |
| Repaint | no source above 1 Hz (the wait clock is at most once a second, then once a minute; none inline); the status segment is cached facts |
| Region size | instruction share at most 8,000 tokens by default |

**Method.** Fixture trees of 1, 3 and 10 files at chain depths 1, 4 and 8 and sizes 2 KiB, 64 KiB and 256 KiB; 30 runs each; warm is the second run in one process, cold is the first run of a fresh process (no cache-dropping is claimed on macOS); percentiles by the harness; the scripted provider's second request must show the instruction section byte-identical (cache-friendly), which unit 1's cache test relies on. Real-provider cost is measured, never claimed.

## 6. Test plan

Tests live beside the code; paths are under `apps/cli/src/` unless they begin with `packages/` or `tools/`. New tests (by file, each with the cases it must hold):

| File (proposed) | Must hold |
|---|---|
| `config/work-root.test.ts` | every row of §3.1, a `.git` link not a marker, home never a root, a 40-deep chain |
| `instructions/discover.test.ts` | order and dedupe (hard link, link, case alias), per-source isolation, every refusal of §3.3, jail and sensitive-path targets, hash-once with a mutating reader, BOM, CRLF, invalid UTF-8, NUL, `extra_files` validation |
| `instructions/ledger.test.ts` | fold of each kind, tombstone order, verified withdrawal at the file cap and under concurrent appends, fail closed on any bad line and on a torn line, 16 KiB and 4 MiB bounds with the named message, a link at the path refused, concurrent appenders in two processes, modes `0600`/`0700` self-healed, `.strict()` unknown field, memoised fold invalidates on change |
| `instructions/baselines.test.ts` | content addressing, re-hash on read, collection (referenced kept, oldest beyond 128 removed), idempotent concurrent write |
| `instructions/line-diff.test.ts` | agrees with a reference LCS on random small inputs; the cap's conclusive "over" at `D = 2T + 1`; CRLF; whitespace-only change |
| `instructions/risk.test.ts` | each signal true and false and at its boundary (40 and 41 lines, 5,000 and 5,001 lines per side, 25% growth, 1,500 and 1,501 tokens, 90 and 91 days on an injected clock, `reconfirm_days = 0` never asking by age), every address pattern on a positive and a negative corpus (a bare host name and an inline code span are negatives), D2 and D5, `invisible` through the sanitiser, `symlink` (including a retarget with equal bytes), `new`, the five-edit table of §3.8 reproduced, headless exact-hash |
| `instructions/detection-rules.test.ts` | **every vector** of instruction-files.md §5 "Detection rules": the IPv6 literal table (`::1`, `fe80::1%eth0`, `2001:db8::1`, `1:2:3:4:5:6:7:8`, the bracketed form, the trailing full stop and colon match; `a::b::c`, `12:30:45`, `::`, seven and nine groups, `12345::1`, `std::cout`, `::1x` do not; `ab::cd` is the documented false positive), the line-start table (four spaces, a tab, `>`, `-`, `1.`, `2)`, `10)`, a quote with a list, `PS>`, `C:\>` match; `$HOME is set`, `$`, `Price is $ 5`, `1.5 $ x` do not) and the host-like table (`README.md`, `build.sh`, `main.py`, `index.rs`, `notes.txt`, `example.sh/x` are not hosts; `https://example.sh/x`, `www.example.md`, `10.0.0.1:8080`, `example.com/docs` are); the closed extension-like TLD list pinned; no input takes more than linear time (a 256 KiB run of colons and hex digits) |
| `instructions/budget.test.ts` | both worked examples to the token; the total never exceeds the cap; closest-first order; a marker on every cut; a stub never emitted |
| `instructions/loader.test.ts` | single flight, `memory: none` asks nothing, `--no-instructions` reads nothing (a spy), `--trust-instructions` writes nothing, a skip is remembered for the process and `[r]` clears it, a ledger that cannot be written still loads this session and says so |
| `render/tui/instruction-consent-card.test.ts`, `chat-store-instruction-consent.test.ts`, `instruction-consent-card-host.test.tsx` | the key table presses every key it lists; bare letters answer nothing; guards on `Ctrl+Y` only; one overlay at a time in both directions; a sealed store rejects `AbortError` and the loader skips; resize mints a frame; a thousand ticks leave the acknowledgement valid and the dwell untouched; too-small refusal; inline form |
| `commands/chat-instruction-consent-wiring.test.ts` | modelled on `chat-ask-user-wiring.test.ts`: every build path (fresh, `/clear`, reseat, resume, the Home's two, `agent run`) states `instructions`, binds, and draws the sheet on **its** store; headless paths get no delegate |
| `chat/chat-mode-instruction-floor.test.ts` | all four modes; `AGENTS.md`, `AGENTS.local.md`, an extra, a new file, a case or NTFS-stream alias; **the name-rule vector table of instruction-files.md §11, row for row, on the pure `namesInstructionTarget`**; a prior `Ctrl+G` for the write tool changes nothing; not cacheable; `plan` refuses; `namesInstructionPath` on `sed -i`, `--file=`, `host:path`, `@path`; a remembered grant is not honoured in `auto` |
| `chat/instruction-floor-views.test.ts` | the **file-system vector table** of instruction-files.md §11 on a temporary tree (a parent link to an `extra_files` name and to `.agents/skills`, a case alias, a short name where the platform has one, a link made after discovery, a hard link, a final-component link): the floor asks wherever the table says, and the write tool's own refusals (`refusing to write through a symlink`, `refusing a non-regular or hard-linked file`) are asserted **unchanged**; a probe that errors asks and one that is aborted cancels the call, never approves; `move_file` judged on both ends; a command candidate that is a link to `AGENTS.md` asks, at most 16 candidates are probed, and a candidate outside the work root is never probed (a spy on the probe) |
| `popups/context-popup.test.ts`, `context-session.test.ts`, `context-hosts.test.tsx` | both steps, every state, `[r]` (and the sheet winning), `[t]` two-step and its timing, `[c]` copy without bodies, the popup closed unanswered by a sheet, inline form |
| `render/tui/status-line-instructions.test.ts` | the ladder, the restore order, never displacing `turns` or `ctx` |
| `render/notation.test.ts`, `notation-surfaces.test.ts` | the table of surface-language.md §5 at every boundary (rounds down: 7,999 reads `7.9k`) |
| `home/project-init-instructions.test.ts` | exact golden bytes per fixture, never overwrites, a hostile `package.json` copies nothing, the exclusive-create race, the ledger line and baseline, rail variants |
| `chat/doctor-instructions.test.ts` | each check's statuses and bounds |
| `commands/chat-instructions-headless.test.ts` | the exact-hash rule, both flags, both together exit `2`, stderr lines, `--json` stdout purity, the event |
| `instructions/instructions-hostile-corpus.test.ts` | §4.2 |
| `instructions/instructions-persistence-canary.test.ts` | a canary string in a file never appears in the database, the export, the snapshot or any event |
| `instructions/instructions-carrier.test.ts` | the text is in the user role and never in `system`; the label carries no consent word; the wire control (`body.system = req.system`) is unaffected |
| `config/instructions-config.test.ts`, `packages/shared/src/config.test.ts` (new cases) | bounds; a repository layer setting any key but a lower `max_tokens` fails strict-config naming the layer |

**Pins that change, each for a recorded reason, never rewritten to pass** (verified by name in the tree; counts are the sum of every unit, this unit adds one definition and one placement on each chat surface):

- `commands/repl-registry.test.ts`: `CHAT_ORDER` and `HOME_CHAT_ORDER` (one entry each), `CLASSES`, `POPUP_NOT_BUILT_YET` or `POPUP_MODULES`, `BUILT_BY`, the pinned counts; `commands/repl-commands.test.ts` (stand-alone help); `render/tui/palette-entries.test.ts`; `render/tui/chat-palette-direction.test.tsx`; `render/tui/home-registry-dispatch.test.ts` (a chat's word is not the Home's); the chat's word lists in `commands/chat.test.ts`; `render/no-shell-remedy.test.ts` (no string names a command the surface lacks).
- `popups/lazy-load.test.ts` (`LAZY` gains `context-popup`, `context-session`); `legend-golden/legend-golden.test.ts` and `legend-completeness.test.ts` (producers for the sheet, `/context` and the `/init` step, regenerated with `UPDATE_LEGEND_GOLDEN=1` by the implementer, with the diff read); the surface matrix (`product-surfaces.ts` rows and mounted entries in `surfaces-chat.ts` and `surfaces-home.ts` for the sheet, `/context` step 1 and 2 and the `/init` step; `surface-matrix-completeness.test.ts`).
- The status line suites (`status-line*.test.ts`, `chat-status-line.test.ts`); `render/tui/interrupt-keymap.test.ts`; `home/project-init-steps.test.ts` and `project-init-done.test.ts` (they pin `INIT_NO_FILES` and `INIT_NO_FILES_WRITTEN`); the doctor suites (`chat/doctor.test.ts`, `popups/doctor-popup.test.ts`, `doctor-session.test.ts`).
- **Must not move without a reason**: `commands/chat.test.ts` and `commands/run.test.ts` counts, the usage cohort (put new `session-view-model` and `home-projection` cases in **new** files), the data-module fence pair, and the floor pins of the approval host.

**Mutation checks** (run each, confirm the selected-test count first and that it fails for the intended reason, restore, run again): (1) move the write floor after `isAlways`; (2) count drift against the previous accepted text instead of the approved baseline; (3) hash the sanitised text instead of the bytes; (4) read the file a second time for the send; (5) let a bad ledger line be skipped; (6) let an `auto_accept` move the baseline; (7) let headless accept the accepted sha; (8) drop the `instructions` key from one build call site; (9) answer the sheet with `Enter`; (10) put the text in `system`; (11) add a consent word to a label; (12) remove the jail check on a link target; (13) ignore a tombstone in the fold; (14) change `40` to `41` and `25` to `26`; (15) let the elapsed clock text into the card's snapshot; (16) drop the canonical view of the floor; (17) drop the real and identity view; (18) make a failed probe answer "no"; (19) drop the case fold of the name rule; (20) accept `::` or `a::b::c` as an IPv6 literal, or drop the tab, ordered-list or blockquote prefix of the line-start rule, or treat `README.md` as a host. Run the causal controls explicitly, because the aggregate gate may stop before them (`node tools/fs-policy-controls/check.mjs --mechanism <id>`, the secrets and usage-coverage families, `pnpm check:wire-mutations`), on a still, committed tree.

## 7. Work steps

Ordered; each ends with its done-criterion. One increment, one review cycle (do not slice smaller). Suggested split by file ownership for parallel agents: pure core (steps 2 to 5, 8), surface (6, 9, 10), policy and init (7, 11). **Step 0 is a gate**: unit 1 landed (region projection, sanitiser, estimator, harness) and ADR-0149 and ADR-0151 Accepted.

| # | Step | Done when |
|---|---|---|
| 1 | **Spike**: mount a non-approval page kind in the `tool-review` inspection container; decide `[v]` (OD-U3-13); settle OD-U3-15 with unit 1 | a throwaway test shows the page, `Esc` back, no answer rows; the decision is written in the phase's implementation log |
| 2 | Config schema and resolver (`[instructions]`, strict repo layers, the lowering rule), `resolveWorkRoot`, the compact token notation | config and work-root and notation tests green |
| 3 | Discovery, the bytes-returning read, the types, hashing | discover tests and the hostile read corpus green |
| 4 | Ledger, baselines, line diff, classifier, drift table, the verdict procedure | all pure tests green; the five-edit table passes; **design security sitting held before this step starts** |
| 5 | Budget, labels, the region hand-off, `session:context_loaded` (schema, constants, persister no-op, printer, `sse-event-schema.md` row) | worked examples exact; the carrier and canary tests green against unit 1's projection |
| 6 | Port, store, card, host view, the required key at all seven sites, headless, flags, the interrupt row | the wiring test and the card suites green; the mutation (8) fails the wiring test |
| 7 | The write floor (the three views, the injected probe, the pure predicate) and `namesInstructionPath` | the name-rule vectors and the temporary-tree vectors green in four modes; mutations (1), (16), (17), (18) and (19) each fail a named test |
| 8 | Loader (single flight, process skip memory, ledger-write fallback) | loader tests green; build cost probe under 1 ms |
| 9 | `[v]` page (or its fallback), `/context` popup, registry rows, status segment, notices | popup and status suites green; matrix and golden regenerated and read |
| 10 | `/init` skeleton and the `/doctor` section | golden skeleton bytes; the exclusive-create race test |
| 11 | Hostile corpus, persistence canary, mutation sweep, the platform checklist (macOS, Linux, Windows path semantics: case folding, 8.3 names, `O_NOFOLLOW` absent, CRLF files, `ino` 0), the performance probes on the harness | all of §6 green; the budgets of §5 measured and recorded; Windows runbook rows added for the sheet and the popup |
| 12 | Documentation of §10; **rigor pass**: one NEW complete cumulative review round with no blocker, high or medium finding; the **post-implementation security sitting** on the combined tree; full `pnpm run ci` and the enforced coverage run on a still tree | the phase register records what was reviewed, the findings and their resolutions |

## 8. Acceptance criteria

Each is measurable and each has a test or a recorded measurement; unmet items are recorded as such, never claimed.

1. A directory with no instruction file shows no sheet, no segment and no notice; `/context` says `none found`.
2. A first load of any unapproved file opens one sheet before the first turn; nothing is sent to a provider before it is answered; `Ctrl+Y` writes one `approved` line and one baseline per file; the skip keys write nothing.
3. The sheet is unanswerable by a bare letter, `Enter`, a paste or typed-ahead text; `Ctrl+Y` obeys the four guards on the exact acknowledged frame; a thousand clock ticks change no guard outcome.
4. An unchanged approved file loads with no question and no notice; a changed file with no signal loads with one notice and one `auto_accept` line and **does not move the baseline**; each signal of §3.8 opens the sheet; the five-edit table reproduces to the line.
5. Headless: only an exact approved sha loads; no `auto_accept`, no `approved` and no `notify_only` line is ever written by a headless run; `--trust-instructions` writes nothing; both flags together exit `2`; `--json` stdout stays pure.
6. A file is read once and hashed once; the hostile corpus of §4.2 yields only skips and escapes, never an exception or a read outside the work root.
7. The model-bound text of a file with hidden characters shows each as `<U+XXXX>` and never as the character; the sheet counts them.
8. A write to `AGENTS.md`, `AGENTS.local.md`, an `extra_files` name, or a path that **reaches** one through a parent link, a case alias or a short name shows a card in `ask`, `accept-edits` and `auto`, never offers `Ctrl+G`, and is refused in `plan`; every vector of instruction-files.md §11 holds on the pure predicate and on a temporary tree; the write tool's own refusal of a final-component link and a hard link is unchanged; a failed probe asks; moving the floor after `isAlways`, dropping a view or failing open fails a named test.
9. A command that names an instruction file, or a link that resolves to one, is offered neither `Ctrl+G` nor `Ctrl+O` and is not pre-approved in `auto`.
10. No instruction text reaches `system`, `history.db`, `agent_snapshot`, the export, an event or a log (canary tests).
11. Both worked examples of §3.12 reproduce to the token; a cut file and a left-out file are each stated to the model and to the person.
12. All seven build call sites state `instructions`; the wiring test fails when one is removed; a resumed or re-driven build before the store exists still shows the sheet after the bind.
13. `/context` opens in at most 50 ms p95, shows every status word of §2.5, `[r]`, `[t]` (two-step) and `[c]` work, a sheet arriving closes it unanswered, and the inline form carries the same content and keys at 80×24, 100×30 and below the floor.
14. The status segment never displaces `turns`, `ctx` or the cost; the compact notation of surface-language.md §5 holds at every boundary of its table.
15. `/init` writes the 22-line skeleton byte for byte on the pnpm fixture, never overwrites, copies no repository text, and its first following chat asks nothing.
16. `/doctor` reports the ten Instructions checks of §3.19 (sources, size, stale references, hidden characters, duplicates, a symlink out of the root, an `AGENTS.local.md` no `.gitignore` line matches, an evicted baseline, a rule or skill with a bad header, and the consent log; the bad-header check has rows only from unit 5); none runs on a render path or reaches the network.
17. The budgets of §5 are met or each miss is recorded as a blocker; the first-paint cost of the chat is within 10 ms p95 of baseline.
18. The surface matrix, the legend golden and every pin of §6 are regenerated or updated with a recorded reason; the floor pins of the approval host are re-run unchanged; `pnpm run ci`, the enforced coverage run and the controls pass on a still tree.
19. A separate security sitting (before step 4 and after step 11) and the rigor review round are recorded with no open blocker, high or medium finding.
20. The three detection rules (the IPv6 literal, the line-start rule, the host-like token) pass **every vector** of instruction-files.md §5 "Detection rules", and the Notes gate of unit 4 calls the exported helpers rather than a copy.
21. A first-load sheet whose source is a symbolic link shows the resolved target on its second line, within the 12-row sheet, and the line is scrubbed (a target holding `[Ctrl+Y]` draws no chord).

## 9. Risks and open decisions

Open decisions from the phase plan that touch this unit: **OD-B** (unify `commandGrantRoot` with `resolveWorkRoot`: not done here; the two roots differ and §3.1 says how), **OD-E** (reload only at the points of §3.15: the default taken), **OD-D** (`@include`: not in this unit). Local decisions, each a proposal with a recommendation:

| Id | Question | Recommendation |
|---|---|---|
| OD-U3-1 | The segment's form: `instr 3 · 7.4k` can read as two segments | **settled by surface-language.md §4**: `instrTokens` is a part of its own, and a skipped, truncated or pending source adds the warning glyph (`instr 2 ⚠`); the `(1 skipped)` form is that page's OD-SL2 |
| OD-U3-2 | `agent run`, workflow nodes and `invoke_agent` children get no instructions | **settled** by the resolution of 2026-11-29: each site states `instructions: off` explicitly |
| OD-U3-3 | The global file may be a link | accepted: a regular file only |
| OD-U3-4 | A card-approved write to an instruction file records no consent | keep: the hash after a native stage is known late and the person may have approved a partial view |
| OD-U3-5 | The values of `consent` in the event | as §3.15 |
| OD-U3-6 | The ledger is never compacted; a full store is refused with the way out | keep for MVP-5; revisit if real stores grow |
| OD-U3-7 | Config bounds and the meaning of `0` | **settled**: config-spec and the resolution of 2026-11-29 (`reconfirm_days` 0 to 365 with `0` = off; `silent_drift_lines` 0 to 1,000; `max_tokens` 256 to 32,000; `max_file_tokens` 200 to `max_tokens`) |
| OD-U3-8 | A persistent "never for this project" answer (a new kind of ledger line) | not in MVP-5: the contract has no such kind; a person who wants no file loaded uses the config key or the flag |
| OD-U3-9 | Whether Approve locks until `[v]` has shown the hidden-character lines | accepted: an acknowledged inspection of escaped findings and any omitted source or link target, followed by the returned sheet’s own acknowledgement |
| OD-U3-10 | `/init` writes in cwd and only when the chain holds no `AGENTS.md` | as §3.18 |
| OD-U3-11 | A skip is remembered for the process | keep |
| OD-U3-12 | `Approve` is ADR-0145 §4's gate-family verb; `Skip` is not in that vocabulary | propose `Skip` as an addition to ADR-0145 §4's vocabulary, recorded by a dated note when the ADR is accepted (the family is named by the note) |
| OD-U3-13 | The sheet's inspection page reuses the approval container; fallback an excerpt plus `/context` | decided by the spike of step 1 |
| OD-U3-14 | Thresholds: `max` for changed lines, a 512-byte floor on the growth signal (not in ADR-0151's rule), new URL by exact URL | accepted: `max` for changed lines, exact normalized URL targets and the 25 percent growth rule at every file size |
| OD-U3-15 | Unit 1's per-turn capture: synchronous over a resolved bundle, or awaits `ready` | settled by the landed U1 capture: the host waits before the first send, then captures synchronously from the resolved bundle |
| OD-U3-16 | A sixth status word, `yours` | keep |
| OD-U3-17 | A `[a] approve this text` chord step in `/context`, so a person can bless an auto-accepted text for headless use without waiting for a risky change or using `--trust-instructions` | accepted: use the guarded popup to approve the exact current global or auto-accepted text for headless use |
| OD-U3-18 | The stricter detectors that ADR-0151 §8 does not use (inline code spans and any fenced block by a closed `COMMAND_WORDS` list, scp-style addresses, bare host names under the host-like token rule of instruction-files.md §5) | not part of the instruction rule; the lists are kept in §3.8 for a ruling and are exported as helpers for unit 4's gate (OD-U4-7) |
| OD-U3-19 | The write floor's three views, its fail-closed probe and the command-side limits (the real and identity views for a candidate inside the work root, at most 16 candidates probed, none outside the root) | as instruction-files.md §11 and §3.14; the security sitting may tighten the 16 or drop the command-side probe, keeping the text view |
| OD-U3-20 | Whether an `extra_files` name asks in **every** directory under the work root (as ADR-0152's nested lookup reads extras there) or only in chain directories | every directory under the work root: a nested extra file is an instruction source, and S4 says the model cannot write an instruction path without a card |

**Requirements this unit places on the others** (each is settled in the named unit's design review, not assumed): unit 1 must give the region a parts API (§3.12), a sanitiser whose findings carry a kind, a code point and a line (its own shape, §3.4), a text estimator export, a per-turn capture that may await `ready` (OD-U3-15) and baseline-harness phases for discovery, the ledger fold, the risk pass and the region; unit 2 must add `instruction_file` (`changes a file that steers the agent`) to the closed "why asked" vocabulary; unit 5 reuses this ledger, the verdict procedure and the write floor for rules, skills and nested files, and extends `InstructionKind`; unit 6's move and delete requests must expose every path they name to `names(request)`; unit 7's one-shot `-p` runs on §3.11 unchanged.

**Risks.** (1) The inspection container is large and shared with the approval path (collision with `tool-review-*`): mitigated by the step 1 spike and the fallback. (2) Heuristic signals have false positives (a prose sentence that names `curl`) and false negatives (§4.4): each costs one sheet or one notice, and the closed lists are pinned so a change is a reviewed change. (3) The status line is full at 80 columns: the segment is the first to go by design. (4) A binary that cannot write the ledger asks every time: the session-only fallback keeps the chat usable and says why. (5) Windows: case folding, 8.3 names, no `O_NOFOLLOW`, CRLF; real-terminal rows for the sheet and the popup are owed to the Windows runbook and are not claimed. (6) Cross-unit: unit 1's capture shape and the sanitiser's findings, unit 2's vocabulary entry, unit 6's two-path requests, unit 5's reuse of the ledger: each is a named requirement above, not an assumption.

## 10. Documentation to update on landing

New: [instruction-files.md](../../../reference/cli/instruction-files.md), the canonical home of the names, the chain, the ledger format, the signal table, the flags, the headless rules and the `/context` keys (this file keeps the plan and links it). Updated, each with a `## Proposed … — MVP-5` section while unshipped and plain text once built:

- [config-spec.md](../../../reference/contracts/config-spec.md) (`[instructions]`, the lowering rule), [agent-session-spec.md](../../../reference/contracts/agent-session-spec.md) (the region input and `session:context_loaded`), [sse-event-schema.md](../../../reference/contracts/sse-event-schema.md) (the event row).
- [chat-session.md](../../../reference/cli/chat-session.md) (the eighth system-started question: the instruction sheet beside the seven of the sheet frame section; the keymap row; `/context`; the status segment), [surface-language.md](../../../reference/cli/surface-language.md) (its MVP-5 section: the sheet list and the rule label table, the status line and the compact token notation, which it owns), [command-permissions.md](../../../reference/cli/command-permissions.md) (the write floor and the instruction-file warning row), [commands.md](../../../reference/cli/commands.md) (the two flags, which `relavium chat` takes and the Home does not, and `/init` writing `<cwd>/AGENTS.md`), [home.md](../../../reference/cli/home.md) (`/init` and `/doctor`), [accessibility.md](../../../reference/cli/accessibility.md) (the inline forms, the hidden-character escapes).
- [security-review.md](../../../standards/security-review.md) (a subsection: instruction files, S1 to S5, S8, S14, the corpus, what is not protected, and the mandatory-review trigger for the ledger and the floor), the glossary (instruction file, consent ledger, drift budget, work root), `apps/cli/CHANGELOG.md` (`Added`), the Windows runbook rows, and dated notes on ADR-0145 (§4 words, §8 counts), ADR-0147 (eight questions) and ADR-0151 when it is Accepted.
