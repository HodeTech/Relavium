# MVP-5 unit 6 — Undo: file snapshots, /undo, and the file operations the agent can do without asking

> Status: **ADR-0155 accepted 2026-12-01. Implemented on `development`, local acceptance in progress.**
> The [implementation log](implementation-log.md#u6-implementation-and-review-evidence) owns the native proofs, review corrections and measured results.
> [ADR-0160](../../../decisions/0160-native-file-publication-suspends-remembered-commands.md) is accepted. Its [review and evidence](implementation-log.md#u6-permission-publication-review-and-evidence) covers interrupted publication and permission recovery.
>
> Last updated: 2026-12-01

- **Tier**: rigor (D64): one new complete cumulative review round with no blocker, high or medium finding, **and a separate security sitting** (a new store of file contents at rest, a new write path that restores them, three new destructive tools, a new terminal sink for repository text, a change to what two modes do without a card). [Section 4](#4-security) says where the sitting attaches.
- **Order and size**: L. Unit 6 of 9, **built sixth**: after unit 2 (the approval policy and the card's "asked because" row), before unit 8, unit 7 and unit 9 (build order U1, U2, U3, U4, U5, U6, U8, U7, U9). One increment, two review rounds ([mvp-5.md](../mvp-5.md)).
- **Decisions it builds**: D89 (undo and OS confinement are both in MVP-5), D91 (the verify kind and its suspension), D97 (the ADR set and the order), **D99** (the maintainer's ruling that the three structural tools are cardless in `accept-edits` and `auto` only when the store covers the operation). **ADR:** [ADR-0155](../../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md). It amends [ADR-0130](../../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) (the mode table for the three structural tools) and [ADR-0138](../../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) (what counts as a write) by dated notes written when ADR-0155 is accepted.
- **Siblings**: [unit 2](unit-2-auto-flow.md) (classes, the write epoch, the why row), [unit 3](unit-3-instruction-files.md) (the `/context` report this unit adds a section to), [unit 8](unit-8-os-confinement.md) (what confinement bounds for commands, which undo does not cover), [unit 7](unit-7-input-and-entry.md).
- **Existing decisions it relies on**: [ADR-0125](../../../decisions/0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0126](../../../decisions/0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md), [ADR-0127](../../../decisions/0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md) (every restore goes through the native write path), [ADR-0128](../../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md) (receipts), [ADR-0105](../../../decisions/0105-filesystem-roots-are-invocation-grants-not-project-authority.md) (roots are grants), [ADR-0117](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), [ADR-0135](../../../decisions/0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md), [ADR-0145](../../../decisions/0145-the-cli-has-one-surface-language.md), [ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0050](../../../decisions/0050-cli-history-db-at-rest-posture.md).
- **Canonical homes this plan links and does not restate**: the tool spec ([built-in-tools.md](../../../reference/shared-core/built-in-tools.md#filesystem-permission-tiers)), the event ([sse-event-schema.md](../../../reference/contracts/sse-event-schema.md)), the config keys ([config-spec.md](../../../reference/contracts/config-spec.md)), the native metadata contract ([native-filesystem-metadata.md](../../../reference/cli/native-filesystem-metadata.md)), the surface language ([surface-language.md](../../../reference/cli/surface-language.md)). Where this plan and ADR-0155 differ, the ADR governs; the names, limits and texts below are the ones the ADR carries, and [section 9](#9-risks-and-open-decisions) lists the open decisions and the details this plan fixes that the ADR leaves to the unit.

> **2026-12-01 design review.** The accepted native move, exact object conflict checks and coverage conditions are in [ADR-0155](../../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md). They apply to the tool, cancellation, recovery and revert paths. Keep this as one review unit. The implementation can land in internal commits for native proofs and capture, runtime wiring, then the undo flow. Two fresh review rounds and a separate security sitting cover the integrated behavior.

## 1. Goal and non-goals

**Goal.** A person who runs `accept-edits` or `auto` can take back what the agent's file tools did, one turn or several, in one flow, without losing anything they changed themselves since. To make the cardless modes safe for the three operations people most often want the agent to do without asking (create a folder, move a file, delete a file), the unit adds those as typed tools that are cardless only while undo covers them.

| # | Goal | Measured by |
|---|---|---|
| G1 | Every file the agent's file tools are about to change is copied, durably, **before** the change lands | The crash-window tests; the capture-before-publish control ([section 6](#6-test-plan)) |
| G2 | `/undo` reverts a turn and every later turn, file by file, and restores a file **only if it still equals the state the agent left** (floor S13) | The decision-table tests, every cell; the three-turn fixture with an external edit |
| G3 | `make_directory`, `move_file`, `delete_file` exist as governed `fs_write` tools with the same floors as `write_file` | The refusal tables; the registry and receipt pins |
| G4 | In `accept-edits` and `auto` those three run without a card **only while undo covers the call**; otherwise a card says why | The mode matrix, covered and uncovered |
| G5 | What undo covers is said wherever undo is offered, word for word, and is never softened | The scope sentence on screen in the popup, the first-change notice and the reference pages, and the short clauses in the `/mode` text; a test pins each string |
| G6 | The model learns, once and in a closed vocabulary, that files were reverted | The note text pin; the "told" bookkeeping on resume |
| G7 | It is bounded and quiet: caps, retention, a garbage collection with a time budget, nothing on a render path | The budgets of [section 5](#5-performance) |

**Non-goals.**

- **Files changed by commands.** `run_command`, the `!` escape, MCP tools, the built-in git tools and `notify` are not captured. [Unit 8](unit-8-os-confinement.md) narrows what a confined command can reach; neither restores a file a command changed.
- **Redo, per-file selection, and conversation rewind.** A revert is not itself undoable; `/undo` reverts a turn and everything after it; it never edits the transcript (the planned conversation-level rewind is another feature).
- **Cross-session undo.** `/clear` starts a new session id and so a new store; the old one is reached by resuming that session.
- **Directory moves, directory deletes, copy, and cross-device moves.** Files only; a recursive delete has no cheap exact pre-image.
- **Workflow runs and one-shot runs.** They have no `/undo`; capture is off there (`undo: undefined`, explicit).
- **Encryption of the store at rest, telemetry, git integration, file watching.** The store has the posture of `history.db` ([ADR-0050](../../../decisions/0050-cli-history-db-at-rest-posture.md)); nothing is sent anywhere (floor S15).

```mermaid
flowchart LR
  M["the model asks for a file change"] --> H{"approval hook<br/>mode and coverage"}
  H --> P["prepare: jail, floors, snapshot of the file"]
  P --> B["recorder.begin: pre-image and entry line, fsync"]
  B --> N["native stage and publish"]
  N --> E["turn ends: tool row, first-change notice"]
  N -. "refused before publish" .-> V["void line"]
  U["the user types /undo"] --> C["Check: replay the index"]
  C --> K["Confirm: plan against the files now"]
  K --> A["Apply: latest first, compare then swap"]
  A --> D["Done: counts, session:undo_applied, note for the model"]
```

## 2. What the user sees

All frames are **drawings, not screenshots**, at 80×24 (the popup is 68 columns wide, 21 rows at most; a sheet is drawn at 76 columns here, the real rule spans all 80). The surface language ([surface-language.md](../../../reference/cli/surface-language.md)) governs glyphs, the legend grammar and the way back. Dates and times use `notation.ts`; every file name is repository text and is drawn through the popup scrub ([section 4](#4-security)). The scope sentence is, word for word: `Undo covers file-tool changes with a saved snapshot. It never covers commands.`

### 2.1 After the agent changes a file

The first covered change of a session adds **one** dim transcript notice, once per session (`store.notice`, no margin mark; ADR-0155 §1; durable private journal marker; OD-U6-16). An uncovered write or edit is applied as before and its **tool row** says so, each time (ADR-0155 §3 item 5), and does not trigger the notice. There is no per-turn banner: undo is silent when it works.

```text
   ▸  edit_file   src/billing/invoice.py     ✓ 0.1s

      Updated the total.

      Undo is on for this chat · open /undo to see covered changes.
      Undo covers file-tool changes with a saved snapshot.
      It never covers commands.
```

```text
   ▸  write_file  data/out.csv    ✓ 0.1s · not undoable · undo store full
```

The row suffix is one of `not undoable · undo store full`, `not undoable · undo is off`, `not undoable · undo store unavailable`. (A structural call prepared as covered whose capture then fails is **not applied**; its refusal returns to the model, [section 3.3](#33-capture-the-order-that-survives-a-crash).)

### 2.2 The card for a file operation

A binary delete preview shows a byte count and the fact that it is binary; it has no text diff or line count. Every command card discloses that command changes are outside undo coverage, including a card for `cp`; the classifier and command approval policy stay as defined by ADR-0154.

The cards reuse the sheet frame and its guards unchanged ([ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0129](../../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md)). The rule carries the mode and the card has one `Undo:` row (from the typed coverage, never from model text) and unit 2's `Asked because:` row. `delete_file` is drawn as an all-removed diff with counts; over the diff limit only the counts show and the existing locks apply.

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:12 ━━
 Delete notes/old-draft.txt                           14 lines · 2,148 bytes
  1 - # Draft notes
  2 -
  3 - Things to tidy before the release.
  … 11 more lines · [v] full view
 Undo: covered
 Asked because: ask mode asks before every action

 [Ctrl+Y] Allow
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · [v] full view · Esc stops the turn
```

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:07 ━━
 Move src/helpers.py to src/util.py                                912 bytes
 From  src/helpers.py
 To    src/util.py
 Undo: covered
 Asked because: ask mode asks before every action

 [Ctrl+Y] Allow once
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · Esc stops the turn
```

In `accept-edits` and `auto` the same call is applied with no card **when covered**. When it is not covered the card appears, names the reason and is never cacheable:

```text
━━ Approval needed · auto mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:03 ━━
 Delete data/big-export.csv                  41,208 lines · 12,582,912 bytes
 Too large to show; the counts are all that is known.
 ⚠ Undo: not covered (file over 8 MiB)
 Asked because: undo cannot cover this · asks every time

 [Ctrl+Y] Allow
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · [v] full view · Esc stops the turn
```

| Tool | Title line | Body rows | `Undo:` row when not covered |
|---|---|---|---|
| `make_directory` | `Create folder src/billing/rates` (and counts of parents to create) | `Creates the folder and the missing parents below it.` | `Undo: not covered (undo is off)` and the other closed reasons |
| `move_file` | `Move <from> to <to>` and the byte count | `From` and `To` rows (no arrow glyph: the glyph table has none) | the same |
| `delete_file` | `Delete <path>` and lines · bytes | the all-removed diff, or counts only | the same, plus `file over 8 MiB` |

### 2.3 `/undo`: Check, Confirm, Done

A chat-only flow popup ([ADR-0148](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) class). It opens only at an idle prompt with no turn, card or sheet open; a refused open is one notification. Check is read-only and lists the turns that have a live entry, newest first, with the first words of the person's prompt, passed through `scrubPopupText`, **when the live transcript holds the mapping** (in memory only; after a resume the label is the time alone). Choosing turn `k` reverts `k` and every later turn, and the row under the list says so before any key is pressed.

```text
 ─ /undo ──────────────────────────────── from chat · step 1 of 3 ─
 ◉ Check ╌╌ ○ Confirm ╌╌ ○ Done

 Undo covers file-tool changes with a saved snapshot.
 It never covers commands.

   #4  14:32  3 files  3 edited           fix the tax rounding
   #3  14:21  1 file   1 moved            rename helpers to util
 › #2  14:12  2 files  1 new · 1 deleted  tidy the notes folder
   #1  14:05  1 file   no longer undoable (size)

 Reverts turns 2 to 4 · 6 files · copies kept until 2026-12-13

 ↑/↓ select · Enter review · Esc close
 ──────────────────────────────────────────────────────────────────
```

Confirm is read-only: it hashes the files as they are now (`Esc` cancels the hashing) and draws one row per entry, latest first, with the verb and its reason. A kept file is never touched. The answer is `Ctrl+Y` through the flow's chord guard (the measured frame, the dwell, the lockout: no new constants); `Esc` steps back to Check.

```text
 ─ /undo ──────────────────────────────── from chat · step 2 of 3 ─
 ✓ Check ╌╌ ◉ Confirm ╌╌ ○ Done

 Revert turns 2 to 4 · 5 files change · 1 stays as it is

   restore        src/billing/invoice.py               edited in #4
   restore        tests/test_invoice.py                edited in #4
   keep           src/billing/tax.py                  changed since
   move back      src/util.py                           moved in #3
   restore        old.txt                             deleted in #2
   delete         docs/notes.md                       created in #2
   remove folder  docs/                               created in #2

 Nothing changes until you confirm. A kept file is not touched.
 Undo covers file-tool changes with a saved snapshot.
 It never covers commands.

 [Ctrl+Y] Revert 5 files · Esc back
 ──────────────────────────────────────────────────────────────────
```

Done is the persistent result (the flows' one shape: a sentence, the rows, `› Close`, closed by `Enter` or `Esc`). The apply step is not cancellable once started (a half-reverted set is worse than a finished one); while it runs the popup shows its loading state with one count (`Reverting 3 of 5`), repainted at most once a second.

```text
 ─ /undo ──────────────────────────────── from chat · step 3 of 3 ─
 ✓ Check ╌╌ ✓ Confirm ╌╌ ◉ Done

 ✓ Reverted 5 files · 1 kept

   ✓ restored    src/billing/invoice.py
   ✓ restored    tests/test_invoice.py
   ⊘ kept        src/billing/tax.py   changed since
   ✓ moved back  src/util.py
   ✓ restored    old.txt   verified permissions
   ✓ deleted     docs/notes.md
   ✓ deleted     docs/

 The agent is told in your next message.

 › Close

 Enter close · Esc close
 ──────────────────────────────────────────────────────────────────
```

When nothing could be reverted the sentence is `✗ Nothing was reverted · 2 kept` and the last line says `Your files are as they were. Sort them out, then type /undo again.` (the tone is `failed`; no note is queued for the model).

| State | Body (product words) | Legend |
|---|---|---|
| Empty | the scope sentence, then `No file changes by the agent's tools in this session yet.` | `Esc close` |
| Off (`[undo].enabled = false`) | `Undo is turned off.` `The agent's file changes are not being recorded. The operator can turn it on with enabled = true under [undo] in the global config.` | `Esc close` |
| Index unreadable or store unavailable | `The undo record for this session cannot be read.` `Nothing was changed. New file changes are not recorded either.` | `Esc close` |
| A turn started or a card opened while the popup was open | the popup closes unanswered; `Ctrl+Y` on a stale Confirm changes nothing and says `A turn is running, so nothing was reverted.` | |
| Plain, `--json` or one-shot chat | one line, no popup: `Undo is not available in this chat.` | |
| Below 80×24 | the surface language's below-floor note; inline the same steps as a framed block at most `rows - 1` lines | |

Reasons a file is **kept** (closed words, ADR-0155 §7): `changed since`, `gone now`, `exists now`, `not empty`, `not applied`, `later change kept`, `copy missing`, `copy damaged`, `already gone`, `released`, `outside scope now`, `in use`, `unreadable now`, `failed`. The Done rows use the surface language's closed words and glyphs (`✓ restored`, `✓ deleted`, `✓ moved back`, `⊘ kept`, `✗ failed`); a removed empty folder reads `✓ deleted`. A turn whose pre-images were released by a cap is drawn dim as `no longer undoable (size)` and cannot be selected.

### 2.4 Where undo availability is disclosed

| Place | What it says | Owner |
|---|---|---|
| The `/undo` popup, every step it fits and its empty state | the scope sentence | this unit |
| The first-change notice and the `not undoable` tool rows | the scope sentence; the reason | this unit |
| The `/mode` effect text of `accept-edits` and `auto` | ADR-0155 §5 owns the wording. Keep the existing command grants and add `Moves, deletes and new folders ask unless undo covers them.` Unavailable copy says `Undo is unavailable: moves, deletes and new folders ask.` Confinement copy has priority at the row limit. | `chat/mode-effects.ts` and its pins |
| The `/context` report, an **Undo** section | state, covered turns and files, bytes kept against the cap, retention date | this unit supplies `undoSummary()`; unit 3's report builder draws it (placement fixed with that builder) |

```text
 Undo                                                              on
   This chat       4 turns · 7 files · 1.2 MiB kept of 256 MiB
   Covers          edits and file operations by the agent's file tools
   Does not cover  files changed by commands (run_command, !, MCP tools)
   Kept            until 2026-12-13 · /undo to review
```

The model is **not** told, in a tool description or in the prompt, that undo exists (ADR-0155 §1): it would invite the careless delete undo is meant to forgive. The three tool descriptions end `Prefer this to a shell command.` and say nothing about reversal. The only message to the model about undo is the note after a revert ([section 3.10](#310-telling-the-model-and-the-event)).

## 3. Technical design

### 3.1 Module map

File names are proposals; the exported names in 3.2 to 3.10 are the contract. New files carry no imports from `packages/core` that the CLI did not already use.

| Path | Change |
|---|---|
| `packages/core/src/tools/types.ts` | `FsCapability.prepareStructural?`; `FsStructuralRequest`, `FsPreparedStructural`; `ToolCoverage`; `ToolPreparedCall.coverage?`; `ToolApprovalRequest.coverage?` and `ToolApprovalRequest.targets?` (both in-process only, like `unredactedPreview`); `ToolDef.requiresFsMethod` gains `'prepareStructural'` |
| `packages/core/src/tools/builtins.ts` | three `defineBuiltin` entries (`make_directory`, `move_file`, `delete_file`) |
| `packages/core/src/tools/registry.ts` | `confirmDispatch` copies the prepared call's `coverage` and the unredacted list of every path the call names into the confirm request |
| `packages/core/src/engine/denial-text.ts` | the fixed steer sentence of the F-class denial (3.5) |
| `packages/shared/src/run-event.ts`, `constants.ts` | `SessionUndoAppliedEventSchema`, `session:undo_applied` in `SESSION_EVENT_TYPES` |
| `packages/shared/src/config.ts` | `[undo]` in the global schema only (strict) |
| `apps/cli/src/engine/tool-host/fs.ts` | the recorder call in `prepareWrite`'s `run`; `recorder?` in `NodeFsCapabilityConfig`; admission steps extracted into one shared `admitWriteTarget` so the structural tools cannot drift from it |
| `apps/cli/src/engine/tool-host/fs-structural.ts` | new: `prepareStructural` (mkdir, move, delete) |
| `apps/cli/src/undo/store.ts`, `index-codec.ts` | new: layout, ownership, append, validation, replay |
| `apps/cli/src/undo/recorder.ts` | new: `UndoRecorder` (the host port fs.ts calls) |
| `apps/cli/src/undo/plan.ts`, `apply.ts` | new: the pure decision table; the executor over the native stage |
| `apps/cli/src/undo/sweep.ts`, `note.ts`, `summary.ts` | new: garbage collection; the model note; the `/context` section |
| `apps/cli/src/chat/chat-mode.ts` | one branch for structural tools in `accept-edits` and `auto` |
| `apps/cli/src/chat/default-agent.ts` | `DEFAULT_CHAT_TOOLS` |
| `apps/cli/src/chat/session-host.ts` | required `undo` option; the grant union |
| the seven session-build call sites | pass the recorder or an explicit `undefined` (3.8) |
| `apps/cli/src/popups/undo-popup.ts`, `undo-session.ts`, `report-port.ts`, `report-session.ts` | the flow popup, its state machine, its row in `REPORTS` and in `OPENERS` |
| `apps/cli/src/commands/repl-commands.ts`, `chat/mode-effects.ts`, `chat/approval-why.ts` (unit 2) | the `/undo` definition; the effect text; the producer of the reserved why code `undo_uncovered` (3.5) |

### 3.2 The store and its records

```text
~/.relavium/undo-v1/               0700, created lazily, never a link
  <sessionId>/                     0700; the session's UUID; a name that is not a UUID is left alone
    .owner.json                    0600  {version:1, pid, instance, dev, ino, startedAt, workspaceIdentity}
    index.ndjson                   0600  append-only, LF, one object per line, at most 16 KiB a line, 8 MiB in all
    <n>.pre                        0600  the exact bytes of the file before entry n (n: decimal, from the index)
    <n>.pre.tmp                    0600  only while being written
```

The directory is under `.relavium`, which every file tool already refuses to read or write, so the model cannot read, edit or plant a pre-image. A command run as the same operating-system user can (the limit ADR-0118 and ADR-0138 already record). Every path component is checked with `lstat` and `realpath`: a real directory, owned by the current user, with no group or world bits (POSIX); Windows inherits the owner-controlled profile assumption the session-output store states. A violation makes undo unavailable for the session, visibly, and nothing is repaired or followed.

The strict codec distinguishes forward intent, forward settlement, reverse intent, and reverse settlement. The index stores these as separate durable records. The intent reserves every possible changed path, pre-state identity and digest, and intended digest. A settlement stores actual native identities for an applied file and each directory created by this operation. A `void` is an attested before-effect refusal. Every reverse intent and result includes the revert ID and entry number, and a successful reverse records the resulting state and identity. Each completed revert records content-free counts needed for the model note, keyed by its revert ID. A proved action can retire; a known conflict can be reviewed again. Unknown ownership, a missing inverse result, or a potentially published effect with no safe evidence requires inspection. No automatic retry follows such an outcome. The resulting on-disk identity from a verified reverse can satisfy the next older entry only via this recorded chain and exact digest and path, including after a resume.

An incomplete final line is never applied. Retain the original index and blobs when publication cannot be ruled out. Truncate an incomplete tail only with proof that it could not authorize an effect. A malformed complete line fails the index closed. Process-crash recovery uses synced intent and settlement; sudden power loss can lose otherwise synced evidence.

**Ownership.** First open, takeover, sweep and history deletion take the same kernel-backed owner claim used for Notes. Under the claim, verify the private session directory identity and marker, then create or replace the marker. A second live instance cannot take it. A dead owner must be proved by `ESRCH`; an invalid marker or unknown owner keeps the directory untouched. Bind the marker to the canonical workspace identity and to the directory identity. Validate the canonical workspace at resume, independently of the first entry and any extra authorized root. Reuse the live recorder for reseats. Use a private root claim for global capacity reservations and removal. Contention is bounded and reported as unavailable; it never opens a second writer.

Validate canonical absolute paths to 4,096 UTF-8 bytes, reject unknown keys and invalid sequence or references, and bound every line to 16 KiB. Positions are monotonic. A blob name is derived from the entry number and is never accepted as an independent path.

### 3.3 Capture: the order that survives a crash

**The hook point** is `prepareWrite`'s `run` in `apps/cli/src/engine/tool-host/fs.ts`: after the final `equalSnapshot(before, snapshotPrepared(finalTarget, …))` comparison and `throwIfAborted(executeSignal)`, immediately before `await runNativeStage({…})`. The directories `createParents()` created earlier in the same `run` are in hand (it iterates the missing chain and ignores `EEXIST`); they become the entry's `dirs`. For the structural tools the same call sits immediately before the `unlink`, the link, or the `mkdir`.

```ts
// packages/core/src/tools/types.ts: plain values, no I/O (names are the contract)
export type UncoveredReason = 'file_over_8_mib' | 'undo_off' | 'store_full' | 'store_unavailable';
export type ToolCoverage = { readonly state: 'covered' } | { readonly state: 'uncovered'; readonly reason: UncoveredReason };

// apps/cli/src/undo/recorder.ts
export type UndoOp = 'write' | 'create' | 'delete' | 'move' | 'mkdir';
export interface UndoRecorder {
  /** Estimate only: reads cached facts (enabled, store open, room), never the disk. Used at prepare time and by the hook. */
  coverageFor(query: { readonly op: UndoOp; readonly bytes?: number }): ToolCoverage;
  /** Durable before visible: resolves after the pre-image and the entry line are on disk. */
  begin(input: UndoBeginInput): Promise<UndoBegin>;
  /** The host's subscription calls this for every session:turn_started. */
  noteTurnStarted(): void;
}
export type UndoBegin =
  | { readonly covered: true; readonly noop: boolean; voidEntry(): Promise<void> }
  | { readonly covered: false; readonly reason: UncoveredReason };
```

The algorithm for one change, in order (any failure before step 6 leaves the target untouched):

1. **Gate.** `[undo].enabled` false, an unavailable store, or `bytes > 8 MiB` answers `covered: false` with the closed reason. A `write_file` or `edit_file` then goes on to publish without capture; a structural call prepared as `covered` that now answers `covered: false` is **not applied** and returns the recoverable refusal `the operation was not applied: its undo copy could not be kept` (the approval was given on the premise of coverage).
2. **Pre-image bytes.** For an existing file, `Buffer.from(before.text, 'utf8')`; its sha-256 must equal `before.digest` (a mismatch is a bug and refuses the write). For a delete or a move the bytes come from a **bytes-level snapshot** (3.4): no UTF-8 requirement. A no-op write returns `{ covered: true, noop: true }` here and records nothing.
3. **Reserve.** Check the session cap and the index bounds (3.7); if the oldest turns' pre-images must go, release them (a `release` line) before continuing.
4. **Pre-image.** Write `<n>.pre.tmp` with `O_CREAT | O_EXCL | O_NOFOLLOW`, mode 0600; write all bytes; `fsync`; rename to `<n>.pre`; `fsync` the directory (not on Windows).
5. **Entry.** Append the `entry` line with one `write` (`O_APPEND`), `fsync`. It carries the **intended** `post` (the digest of the bytes about to be published, the whole file after an append or an edit), then an acknowledged native result records the actual identity and outcome. An unsettled entry stays available for recovery. Digest equality alone does not establish ownership. Steps 4 and 5 may overlap; publication waits for both.
6. **Publish.** `runNativeStage` (or the structural operation).
7. **A refusal that proves nothing changed** (a preparation or native refusal before publication) calls `voidEntry()`, which appends `void` best effort. An uncertain outcome (`possibly_published`, a failure that needs attention) writes no `void`: retain the intent until the owned native outcome can be checked.

| Crash point | On disk | Next open or revert |
|---|---|---|
| Before step 4 | nothing | nothing to do |
| After the pre-image, before the entry line | a `<n>.pre` no line names | the open removes any `<n>.pre` whose `n` is above the index's maximum |
| After the entry line, before publication | an entry; the file still equals `pre` | classified `not applied` |
| During publication | the stage is atomic: the file is `pre` or `post` | one of the two rows around it |
| After publication | complete | normal |
| A `<n>.pre.tmp` | partial | never read; removed at the next open |

Cost: one small file with `fsync`, one line with `fsync`, no hashing beyond the digest the snapshot already holds (the target is 5 ms p95 for a write of 1 MiB or less; [section 5](#5-performance)). `fsync` is plain `fsync`, not `F_FULLFSYNC`; on macOS that is durable against a process crash and weaker against power loss, which is stated here and not hidden (OD-U6-8).

### 3.4 The three structural tools

All three are `defineBuiltin` entries with `policy: FS_WRITE_POLICY`, `effect: () => 3` (every shipping effect is tier 3, ADR-0080, like `write_file`), `requiresFsMethod: 'prepareStructural'`, hidden in `plan` and in a surface with no one to ask exactly as `write_file` is. Descriptions end `Prefer this to a shell command.` Results are fixed shapes: `{ path, created }`, `{ from, to, bytes }`, `{ path, bytes }`; an error names a reason, never a path.

```ts
// packages/core: strict Zod, bounded like write_file's path
const MakeDirectoryArgs = z.object({ path: utf8String(4096, 1) }).strict();
const MoveFileArgs = z.object({ from: utf8String(4096, 1), to: utf8String(4096, 1) }).strict();
const DeleteFileArgs = z.object({ path: utf8String(4096, 1) }).strict();

export type FsStructuralRequest =
  | { readonly kind: 'mkdir'; readonly path: string }
  | { readonly kind: 'move'; readonly from: string; readonly to: string }
  | { readonly kind: 'delete'; readonly path: string };
export interface FsPreparedStructural {
  readonly preview: ToolPreview;                 // kind 'operation': target, From/To rows, or the all-removed diff
  readonly coverage: ToolCoverage;               // host-set, never from the model
  execute(signal?: AbortSignalLike, options?: ToolHostCallOptions): Promise<unknown>;
  release(): void | Promise<void>;
}
```

`policyTarget` is `{ path: <the source or the only path> }`, so the event's preview and the hook's classification read the same field as for a write. **Admission** is `prepareWrite`'s, not a copy of it: the one extracted `admitWriteTarget` runs the native floor, the lexical protected-path arm (recoverable, returns to the model), the credential-store arm (fatal), the sensitive-read floor, scope, the invocation path policy, `deepestExistingReal`, and the stage-inventory identity capture. It is called for `path`, for `from` and for `to`.

| Operation | Does | Refuses (fixed text per class; never names the target) |
|---|---|---|
| `make_directory` | creates the folder and every missing parent through the one `createParents` routine (ancestor re-resolution and creation-mask recheck included), so the created folders have exactly the policy a `write_file` `createDirs` folder has; an existing folder is a successful no-op (`created: false`) | an existing non-directory; a link anywhere in the chain; any floor, scope or policy refusal; a Windows `:` or reserved device name in any component |
| `move_file` | moves one regular, single-link file on the **same filesystem** using one exclusive native rename under both checked parent directories. The move never replaces a destination; `to`'s parent must already exist; a file over 8 MiB is moved only with a card in every mode (uncovered) | `to` exists (a case-only change requires proved native same-object semantics); `from` missing, a directory, a symbolic link, hard-linked or special; another device (`EXDEV`); an unavailable native exclusive route (a recoverable, fixed refusal); either path protected, sensitive-read or out of scope |
| `delete_file` | unlinks one regular, single-link file; a file over 8 MiB is **allowed with a card in every mode** (uncovered) | a directory, a symbolic link, a hard-linked or special file; missing; protected, sensitive-read or out of scope |

Numbered steps for each prepare (all read-only; the host holds the prepared object until `execute` or `release`):

1. Validate the arguments (strict Zod); reject a path over 4,096 bytes or not round-tripping as UTF-8 (`unsupported_text`).
2. Run `admitWriteTarget` for every path; capture the stage inventory identity as `prepareWrite` does.
3. `lstat` the final component with `O_NOFOLLOW` semantics: a symbolic link, a non-regular file or `nlink !== 1` refuses (`refusing a symlink or unsafe target`, the existing text). Intermediate links are resolved by the admission's canonical checks, so a moved or deleted file is never the target of an ancestor link that leaves scope.
4. For `move`: `lstat(to)` must say `ENOENT`, **except** that if it resolves to the same `dev:ino` as `from` and the names differ only by what `foldPathComponent` folds (case, Unicode form, trailing dot or space), the host requires a separate native same-object witness for the case-only rename before it can proceed. On a case-insensitive file system a different-case spelling of another existing file resolves to that file and refuses; no directory scan is needed. The destination name also passes the fold-aware protected and sensitive-read predicates (`.GIT`, `.Env`).
5. For `delete` and `move`: read a **bytes-level snapshot** with the same bounded, identity-checked read `snapshotPrepared` does but with no UTF-8 or NUL requirement (the digest is over bytes; the identity is re-read after, and a change throws `stale_file`). This resolves ADR-0155's open item OD-U6-7: binary bytes are captured exactly. A covered delete also requires a provable equivalent security profile for its restore.
6. Compute `coverage` from the recorder's `coverageFor` and the sizes; build the preview (the cards of 2.2) and the `Undo:` row text from it.
7. At execute, verify the approved routes, identities and durable reservation again. Bind intent before creating a missing directory. Apply the native operation and publish a settlement of the observed effect. Preserve the original source when a safe exclusive move cannot proceed.

**Native change window.** Each operation revalidates the admitted object and route at its publication boundary. Without reliable ownership evidence after interruption, keep the affected objects and report the unresolved operation. The spike records the residual same-user race properties in the native metadata reference.

### 3.5 The approval policy

A structural call always takes a fresh Once-only answer in `ask`. An uncovered structural call is Once-only in every write-capable mode. Test with a seeded tool approval. A protected target is refused before the card. The saved-result and instruction-path floors retain precedence. The F-card steer uses the closed host tag `file_ops_use_typed_tools`.

**The ADR-0130 change, stated once.** Classing the tools as `fs_write` would have approved them cardlessly by accident, because the hook branches on the action class. ADR-0155 makes it a decision, and the maintainer ruled it (D99, 2026-11-29): in `accept-edits` and `auto` a structural operation counts as an edit **only while the host says undo covers it**, and the hook decides on the typed `coverage` field the engine copied into the confirm request, which the model cannot influence (S9). `F` (a file operation made by a command) is not touched by this: it asks in every mode, and the steer below is its remedy.

| Mode | `write_file`, `edit_file` | `make_directory`, `move_file` | `delete_file` |
|---|---|---|---|
| `ask` | card (unchanged) | card, Once only; the why code is `mode_ask` | card; **Once only** (OD-U6-10); the why code is `mode_ask` |
| `plan` | refused with the fixed mode text (unchanged) | refused the same way | refused the same way |
| `accept-edits`, `auto` | no card (unchanged; capture best effort, the row says when it was not) | no card if covered, else a Once-only card | no card if covered, else a Once-only card |
| no one to ask | not offered (unchanged) | not offered | not offered |

The filesystem floor refuses protected file targets before any card. A delivered saved result keeps its own approval. With `[undo].enabled = false`, for a file over 8 MiB, or with the store full, deleting and moving ask even in `auto`: **autonomy follows reversibility**. In `ask` every structural card asks anyway, so its `Asked because:` code is `mode_ask`, covered or not; `undo_uncovered` is produced only in `accept-edits` and `auto` (the card's `Undo:` row still names the reason in every mode). The edit and write tools are not changed: their cardlessness never depended on undo, and ADR-0155 §5 keeps `ask` as the default with a card for every write.

In `modeDecision` (`apps/cli/src/chat/chat-mode.ts`) the branch sits after the protected-target check in both cardless arms:

```ts
if (request.action === 'fs_write' && isStructuralTool(request.toolId) && request.coverage?.state !== 'covered') {
  return askAboutUncovered(request, deps, signal, live);   // never cacheable: toDecision(…, cacheable = false)
}
```

A missing `coverage` (a hand-built request) reads as uncovered: the fail-closed side. **Order in `modeDecision`:** the protected-target check, then unit 3's instruction-path write floor (which sits before the `switch` and before `askPerson`'s `isAlways`), then this branch, then the cardless approval; so a move or delete that names an instruction file asks in each write-capable mode, covered or not, once only, because the floor comes first. `askAboutUncovered` reuses `askAboutProtectedTarget`'s shape: the answer is never cached, so a session-wide grant cannot be created from it, and the card's why row (in `accept-edits` and `auto` only; in `ask` the code is `mode_ask`) is the code `undo_uncovered` (`undo cannot cover this · asks every time`), which is a row of unit 2's closed `approval-why.ts` table (the one table of [ADR-0154](../../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §6 and [command-permissions.md](../../../reference/cli/command-permissions.md#the-mode-label-and-the-reason-row), reserved there and produced here), ranked **directly after `saved_result` and before `file_op`**, so `protected_path`, `instruction_file` and `saved_result` win over it and every `escalation`, `reviewer_*`, `auto_*`, `kind_*` and `mode_*` code ranks below it (the first applicable row wins; this unit adds a test that the code is reachable and that a move naming an instruction file shows `instruction_file`, not this code). `isStructuralTool` is a closed set of three ids read from one constant.

**Every path a call names reaches the floors.** `ToolActionPreview` carries one `path`, so a move's destination would be invisible to unit 3's `names(request)` and to `isProtectedTarget`. The confirm request therefore gains `targets: readonly string[]` (unredacted, in-process, classification only, never logged or forwarded; for a move `[from, to]`, otherwise the one path), and both checks judge **every** entry (unit 3 places exactly this requirement on this unit). The event's display preview keeps showing the source only.

**Write marks and the verify kind.** The model note is rebuilt from the completed revert and its keyed results. Use `changed since` only if every kept result had that reason; otherwise use the count and `kept`. Delivery is at least once: a process that ends after delivery and before recording `told` can deliver the same note again. Emit one content-free `session:undo_applied` after a completed revert that changed the filesystem. Keep the Done screen for an all-kept or already-restored attempt. Advance write marks once when a revert changed anything. Mark a structural action only when the native settlement reports a mutation; a successful no-op mkdir does not pause or stale any grant.

**The grants and the cache.** Structural cards in `ask` and any uncovered structural card skip grant lookup and create no grant (OD-U6-10). The durable pending record and the whole-operation settlement rule are in [ADR-0160](../../../decisions/0160-native-file-publication-suspends-remembered-commands.md).

**Built-in tool grants.** Append the three IDs after `edit_file`. Extend the current `RECOGNISED_BUILT_IN_DEFINITIONS` generation table and `withBuiltInChatGrants` union. A frozen built-in snapshot may gain the new file tools where offered. A custom agent maintains its exact grant. The registry grows from 22 unique built-ins to 25 in U6.

**The steer owed to ADR-0154's F class.** ADR-0154 recognises a file operation made by a command (`mkdir`, `mv`, `rm`, `rmdir`) so its card says `a file operation by command: not undoable`, and leaves the model-facing steer to ADR-0155: the refusal text that returns to the model when the person denies an F-class command ends `For file operations use make_directory, move_file or delete_file.` The mechanism (ADR-0155 §4; the unit's design review fixes the field's exact name): a closed optional `steer` field on the host's reject decision, rendered by `denial-text.ts` as that one fixed sentence; the field never carries text. `built-in-tools.md`'s refusals table gains the row.

### 3.6 The revert

**Planning (Check and Confirm) is pure reads; applying is the only write.** `planRevert(ledger, fromU, observe)` is a pure function: the ledger is the replayed index, `observe(path)` returns the current state of a path from a bounded read.

1. **Replay** the index once per session instance and cache it (invalidated by this process's own appends). Drop proved before-effect refusals, completed reverse settlements and entries whose pre-images were released.
2. **Select** the entries with `u >= fromU`, sorted by `n` **descending** (latest first).
3. **Observe** each distinct path: `absent`; `file` (bytes read with `O_NOFOLLOW | O_NONBLOCK`, identity re-read after, at most 8 MiB + 1 byte, sha-256); or `other` (a directory, link, special file, hard-linked file, over 8 MiB, unreadable). Hashing is streamed and cancellable; no path is read twice.
4. **Re-admit** every path through the **current** session's scope tier, roots, protected-path, sensitive-read and invocation-policy checks, exactly as `prepareWrite` admits a model's path. A path outside now is kept as `outside scope now`. A forged or damaged index cannot aim a restore at a file the session could not write.
5. **Decide** each entry with the rules below; after a **kept** entry every older entry of the same path in this revert is kept as well (`later change kept`): applying an older pre-image around a change that was refused would resurrect a state that never coexisted with it. Different paths are independent.
6. **Count.** The plan states `files` (entries considered), what acts, what is kept.

A verified target state is a separate completion outcome (`already restored`), never a conflict. It does not block earlier entries. For a write it requires the checked pre-state or a verified reverse result and matching content; for a moved or deleted file it requires the corresponding owned native outcome and current exact identity and digest. Matching bytes on a replacement do not qualify. For a create or mkdir whose target is absent, still try to remove the operation's provably owned empty directories, deepest first. Only successful creation identities count. `EEXIST`, a planned directory, or the presence of an empty directory never establishes ownership. Recheck scope, identity and emptiness before each nonrecursive removal. Record ownership, results and uncertainty for every substep; a resumed attempt can finish only operations it can still prove. A real `kept` conflict blocks older dependent entries. Missing or damaged copies do too. Released entries are unavailable in Check and are excluded from the apply set.

**Same-object metadata changes do not invalidate a content restore.** The file must still have the recorded post-publication identity and bytes; the native stage preserves the **current** file's owner, group, mode, ACL, extended attributes and quarantine marks (ADR-0125), including changes made since the edit. An equal-content replacement is kept. A write whose bytes did not change records nothing and is never listed. The product has no `chmod` tool, so there is no chmod entry to revert; a later tool that adds one adds a row here.

**Applying.** On `Ctrl+Y`:

1. Re-check the turn-in-flight gate and the popup's confirmed frame; append the `revert` line (`id` = the next free).
2. **Recompute the plan against the files as they are now.** Apply only the confirmed effects. A new conflict keeps its specific reason. An action that would exceed the confirmed plan requires fresh confirmation. Use `failed` for an actual execution failure.
3. For each entry in descending `n`, re-observe immediately before acting and act:
   - **restore:** `native.prepareExistingMetadata`, verify the identity against the observation, `stageExistingMetadata(prepared, home, before = current bytes, after = pre-image bytes, …)`, `publishMetadata`. The native stage re-proves the exact `before` bytes at publication and refuses if the file changed since the hash, so an overwrite is a **compare-and-swap**; a refusal is `changed since`. Pre-image bytes are read from `<n>.pre` and verified against `pre.sha256` first (`copy damaged`).
   - **recreate:** `prepareNewMetadata` + `stageNewMetadata` for the exact bytes; verify the digest of what landed. The adapter verifies an equivalent security profile before publication. When that proof is unavailable, Done keeps the pre-image and reports the conflict.
   - **delete / move back / rmdir:** verify the recorded object identity and checked parent route. Make the exclusive change and settle the native outcome. A different object with equal bytes is kept.
   - A native failure that needs attention (`possibly_published`, `unknown`) is `failed` with the fixed text `could not confirm · check the file` and is never retried.
4. Append and sync reverse intent before each destructive step and the checked per-step settlement afterward. Retire and reclaim a copy only after verified completion. Retain evidence and require inspection after an uncertain native result.
5. Record the completed revert and show Done. Emit the event, queue the note and advance the marks only if there was a filesystem effect.

Run apply as one session-owned work item. Shutdown waits for the current native operation to settle. Use the undo journal for this user-started action and leave model dispatch in the existing effect journal (OD-U6-6).

### 3.7 Caps, the sweep, and the time budget

Calculate whether the complete reservation fits before releasing older turns. Reserve entry, settlement, reverse outcomes, and release overhead at admission. Apply a release record only as part of an admitted reservation, and retain anything belonging to an unresolved intent. Count encoded bytes including all paths and directories. More than 32 new directory components or a record over 16 KiB means uncovered before mutation; never truncate ownership. When the append-only index reaches its 8 MiB limit despite releasing blobs, report that capacity on the tool row and in /undo, and keep prior entries usable. Do not compact or silently reset the live journal.

Use checked private sweep state to persist a rotating cursor and a bounded name enumeration, so retained live or malformed directories cannot starve later dead sessions. Charge cursor and traversal work to the 100 ms and 512-name limits. If progress cannot be persisted, report an incomplete sweep.

| Bound | Value | When it would be exceeded |
|---|---|---|
| One pre-image | 8 MiB (the write tools' own limit) | a `delete_file` or `move_file` of a larger file is uncovered (`file over 8 MiB`) and asks |
| One session | `max_session_mb`, default 256 MiB | release the oldest turns' pre-images (`release` line); those turns show `no longer undoable (size)`; if the current change still does not fit, uncovered (`undo store full`). The current turn is never released |
| The store | `max_store_mb`, default 1 GiB | the startup sweep removes the oldest dead-owner sessions first; a capture that would still exceed it is uncovered |
| Age | `retention_days`, default 14, counted from the last write to `index.ndjson` | the sweep removes the whole session directory |
| One index | 8 MiB, a line at most 16 KiB | uncovered (`undo store full`) |

**The sweep** runs once per process **after the first paint**, never on a render path, yields between entries, and has a **100 ms** budget (ADR-0155):

1. Read the entries of `undo-v1/` (at most 512 names; the rest wait for the next start). Ignore any name that is not a UUID.
2. For each directory: `lstat`/`realpath` identity checks (a link or a loose mode is retained); parse `.owner.json`; skip a **live or unprovable** owner (`process.kill(pid, 0)`; this process's own directory is never visited).
3. Compute `lastWrite` from `index.ndjson`'s modification time and the directory's size (sum of `*.pre` sizes, capped at the entries visited).
4. Remove a dead-owner directory older than `retention_days`: only files named `index.ndjson`, `.owner.json`, `<n>.pre` and `<n>.pre.tmp`, then the directory with `rmdir`. A directory that holds anything else is retained and counted `incomplete`. Acquire the private owner claim before rechecking and removing an eligible directory.
5. If the store total still exceeds `max_store_mb`, remove dead-owner directories oldest first until it is at most 90% of the cap.
6. Remove a `<n>.pre.tmp` and a `<n>.pre` no index line names, only inside a directory this process owns.
7. Stop the moment 100 ms of monotonic time is spent, report `incomplete`, and continue at the next start. Everything it cannot prove (a live or unknown owner, an unmarked directory, a link, a malformed name) is retained, as the output store retains it.

When the product deletes a session from its history, the same call removes that session's undo directory (best effort; the sweep is the backstop).

### 3.8 Lifecycle and wiring

| Event | The undo store |
|---|---|
| New session | no directory until the first covered capture (lazy); `[undo].enabled = false` creates none |
| `/models` reseat | the same session id: the same directory, the same recorder; the next entry continues `n` and `u` |
| `/clear` | a new session id: a new, empty store; the `/clear` notice names the old session and the resume command already, and gains one clause when the old store holds live entries: `File changes in that chat stay undoable there: resume it and type /undo.` |
| Resume (`chat-resume`, `--continue`) | the store of that session id is reopened (ownership as in 3.2), the index replayed, the next `n` and `u` continue; a completed changed revert with no `told` queues its keyed note again; a different canonical workspace identity than the marker refuses with `store unavailable` |
| Exit, crash | nothing to finalise: every line was durable when written |
| `--allow-fs-root` roots | entries outside the workspace keep their absolute path; at revert time each path is re-admitted against the **current** roots, so a resume without the root keeps them as `outside scope now` |
| Plain, `--json`, one-shot, workflow | `undo: undefined`; the governed tools are not offered there, so nothing is written to capture |

The production build call expressions are `commands/chat.ts` (initial `runChat`, initial `runChatResume`, fresh builder shared by `/clear` and start-fresh, and the resumed builder shared by reseats), `home/drive-home.tsx` (fresh and resumed builders), and `commands/agent-run.ts` (one-shot). The fresh and resumed options carry the recorder explicitly, and every lifecycle caller supplies the interactive recorder or `undefined`. Test each interactive route even when two share one builder. Unit 7's `chat -p` passes `undefined`; `--model` must retain the renderer's choice of interactive or one-shot setup.

### 3.9 The popup and the registry

`/undo` is a new row of `REPORTS` in `popups/report-port.ts` (`{ kind: 'undo', command: '/undo', takesRelease: false }`; the table holds eight routes at the U6 baseline), `ReportsPort` gains `undo?: UndoPort`, and `OPENERS` in `popups/report-session.ts` gains `openUndo` (the table is typed over `ReportKind`, so a missing opener does not compile). A typed argument (`/undo now`) is an undeclared argument and gets the existing notice; `/undo` never takes one because a destructive flow must pass Confirm.

```ts
export interface UndoPort {
  /** Called in popup work, never while a frame is drawn. */
  readonly check: (signal: AbortSignal) => UndoCheckView;       // turns, counts, labels, dates, availability
  readonly plan: (fromU: number, signal: AbortSignal) => Promise<UndoPlanView>;   // hashes the files
  readonly apply: (plan: UndoPlanView) => Promise<UndoDoneView>;                  // re-plans, acts, appends
  readonly failure: (cause: unknown) => string;                                   // product words, never the fault's message
}
```

```mermaid
stateDiagram-v2
  [*] --> Check: /undo at an idle prompt
  Check --> Plan: Enter on a turn
  Plan --> Confirm: plan ready
  Plan --> Check: Esc (hashing cancelled)
  Confirm --> Check: Esc
  Confirm --> Working: Ctrl+Y, guards pass
  Working --> Done: every entry settled
  Done --> [*]: Enter or Esc
  Check --> [*]: Esc
  Confirm --> [*]: a turn starts or a sheet opens, unanswered
```

All popup text passes `scrubPopupText` and the host-glyph blanking; builders are pure (`undo-popup.ts`: `undoCheckContent`, `undoConfirmContent`, `undoDoneContent`), the state machine is `undo-session.ts` (read, answer the chord, apply), neither is loaded until the first `/undo` (`report-port.ts` lazy rule). The row labels `#4`, `#3` use the store's `u`; the prompt label is scrubbed and cut to the row; times and dates come from `notation.ts`.

**The registry change** (pins named in 6): `/undo` is a new `CommandDefinition` with placements `standalone-chat` and `home-chat` only (a live session is required; not on the bare Home), class `popup`, effect `destructive` (it can delete a created file and cannot be redone), group `inspect` (surface-language.md's placement table), never dim: with nothing to show the popup draws its own empty state (the palette reads no state for it, and the "nothing else dims" test is unchanged); the rank inside the group is one ordering across the units' commands, proposed by the drafting pass (OD-U6-11). Each chat surface's order, the class table, `POPUP_NOT_BUILT_YET` or `POPUP_MODULES`, `BUILT_BY` and the surface-language §1.3 counts change by one entry on purpose (MVP-5's five new definitions, `/context`, `/undo`, `/remember`, `/notes` and `/skills`, take the registry from 27 to 32 in all; this unit adds `/undo` only, so its pins state the entry and not a competing total).

### 3.10 Telling the model, and the event

After an applied revert the model's history still says it wrote files it no longer has. The next user message carries **one host-authored, closed-vocabulary note** as an engine projection (the carrier, the once-per-turn capture and the rule that it is never persisted as transcript text are ADR-0149 (labelled context region)'s; this unit owns the trigger and the text). It is queued in memory when a revert changed at least one file, and delivered once; the `told` line is appended only **after** delivery, so a process that ends first re-queues it on resume. Template (variable parts in angle brackets; the sentence order is fixed):

`Host notice · undo. The user reverted the file changes your file tools made in the latest <k> turns that changed files: <a> files restored or deleted, <b> kept because they had changed since. Files on disk may differ from what you last read or wrote; read a file again before editing it. Paths: <p1>, <p2>. Kept: <q1>.`

- `<k>` is the number of undo turns reverted; `<a>` counts entries restored, moved back, recreated or removed; `<b>` counts kept entries, written `1 kept because it had changed since` for one such entry, `<b> kept because they had changed since` for several, and plain `<b> kept` when the reasons differ (a small fixed table of the three phrasings). A zero count drops its clause.
- Paths are workspace-relative and included only when they match `[A-Za-z0-9._/+@~-]{1,80}` (no spaces, so a file name cannot form a sentence); **at most 8 are listed in all** (the restored list and the `Kept:` list share the bound), each at most 80 characters, and any other path is counted as `<n> paths withheld`. The two path lists are separate; `Kept:` is dropped when empty.
- **The whole note is at most 1,200 characters**, the limit ADR-0149 sets for a host notice (ADR-0155 §7): the fixed text, the counts and eight paths of 80 characters fit, and `note.test.ts` pins the length of the worst case (the longest counts, eight 80-character paths, a withheld count) at 1,200 or less.
- Nothing else is quoted: no content, no reason words beyond `changed since`, no prompt text.

`session:undo_applied` is `{ turn, files, restored, deleted, skipped }`: `turn` the oldest reverted `u`; `files` the entries considered; `restored` the entries restored, moved back or recreated; `deleted` the files and folders removed (a removed folder adds to `deleted` and not to `files`, so the three counts need not sum to `files`); `skipped` the entries kept (the screen's word is `kept`, the event's field is `skipped`; neither carries a file name). It is emitted through `built.emitSessionEvent` (so its `sequenceNumber` stays monotonic, as `session:exported` does), is a lenient session event, content-free, a no-op in the persister's exhaustive switch, and gets a row in `sse-event-schema.md`. Touch points: `SessionEventSchema` and `SESSION_EVENT_TYPES`, the persister's no-op list, `session-view-model.ts` (ignore), the plain printer (ignore), `--json` (the event is on the stream, byte-stable for every other event).

### 3.11 Configuration

`[undo]` lives in the **global** config only (operator-owned; a repository layer that sets any key fails strict config with a `config_error`, floor S8), with the defaults and ranges of [config-spec.md](../../../reference/contracts/config-spec.md), which is their canonical home (OD-U6-12 is settled there): `enabled` boolean, default `true`; `retention_days` integer 1 to 90, default 14; `max_session_mb` integer 16 to 2,048, default 256; `max_store_mb` integer 64 to 16,384, default 1,024; and `max_session_mb` at most `max_store_mb`. The per-file cap is not configurable: it is the write tools' limit.

### 3.12 Windows and platform notes

- **Native move support.** Verify exclusive same-volume publication on each supported platform and filesystem. An unavailable route returns a recoverable refusal. Preserve the existing single-link check on regular files.
- **Locked files.** An `unlink` of a file open elsewhere fails; the entry is kept as `in use` on revert and `delete_file` refuses recoverably.
- **Path forms.** Index paths are compared with the project's folding (`foldPathComponent`: case, trailing dot or space, NTFS stream). `make_directory`, `move_file` and `delete_file` additionally refuse a `:` after the drive prefix and Windows reserved device names in any component (a rename to `a.txt:x` would create an alternate stream, not a file); the unit checks whether `prepareWrite` already refuses them and the structural tools refuse regardless.
- **Durability.** `fsync` on a directory does not exist on Windows: the order of 3.3 holds for the file and the line, and the directory step is skipped. `O_NOFOLLOW` does not exist there either: the directory checks and `O_EXCL` carry the rule.
- **Owner probe.** The same `process.kill(pid, 0)` the output store uses; the `.owner.json` identity is `dev:ino` as exact bigints.
- **Case-insensitive file systems (macOS APFS by default, NTFS).** The case-only rename rule of 3.4 step 4; entry `path` is the canonical (`realpath`) spelling.
- **macOS.** Use the checked creation profile from ADR-0127 only when the resulting file security profile can be proved equivalent. Test real ACLs and extended attributes before enabling covered delete for a class of file.
- Windows runbook rows are owed with the unit (6).

## 4. Security

**Floor, as it applies here.** S4 and S8: the model cannot read or write `.relavium/**` (the store is under it) and a repository file cannot turn undo off, widen what is kept, or change a cap. **S9: the model supplies no risk label**: `coverage` is set by the host capability from the file and the store, never read from an argument. **S13: a revert restores only when the file still equals the recorded post-state.** **S14: repository text in a new terminal sink** (file names in the popup and the notice) is drawn through `scrubPopupText` and `<U+XXXX>` escapes so a name cannot forge `[Ctrl+Y]`, a rule or a host glyph. S15: nothing leaves the machine.

| # | Threat | Handling | Residual |
|---|---|---|---|
| T1 | A prompt-injected or mistaken delete or move | `ask` shows a card; the cardless modes require coverage; files only, no overwrite, floors as for a write | `/undo` is after the fact; a deleted secret file was out of reach of the tools anyway |
| T2 | The model or the repository reads, edits or plants a pre-image | `.relavium` is refused by every file tool; the store is outside the repository | a command of the same user can; closed for a confined command by unit 8 |
| T3 | A forged index aims a restore at an arbitrary path | every path is re-admitted through the current floors; the pre-image digest is verified; strict whole-index validation | the same user can already write what the session can write |
| T4 | A link swapped between capture and publication | capture reads the prepared canonical target; publication and restore are no-follow and re-prove identity | the hostile same-user race of ADR-0105 |
| T5 | Disk exhaustion by a loop of large writes | per-file, per-session, per-store and per-index caps; the oldest turns are released first | a full disk outside the store is the operating system's |
| T6 | Secrets at rest in pre-images | owner-only modes, 14-day retention, `[undo].enabled`, never in `history.db`, `agent_snapshot` or an export; credential-store paths are refused by the write floor so they are never captured | unencrypted on disk, like `history.db` (OD-U6-4) |
| T7 | Two processes on one session | live-owner refusal, dead-owner takeover | an owner that cannot be probed makes undo unavailable, visibly |
| T8 | Injection through a path in the model note | the narrow character set, a count, no spaces, a fixed template | a hyphenated file name is still a readable word |
| T9 | A revert overwriting the person's later edit | the conflict rule, the native stage's byte proof, the recompute before applying | a delete or a move back has only the identity-and-digest check |
| T10 | The scope read as wider than it is | one sentence, word for word, in the popup, the first-change notice and the docs, and its short clauses in the `/mode` text; never softened | people may still assume it |
| T11 | A file name that forges host chrome or a key token in the popup, the first-change notice or the tool row | `scrubPopupText`, host-glyph blanking, `<U+XXXX>` for invisible and bidirectional characters, a length cut at the row | none beyond the surface language's own accepted limits |
| T12 | A hard-linked or special file used to make a delete or move touch another name | `nlink` and type checks at prepare and at execute | a hard link made in the window (same-user race) |
| T13 | A torn write or a partly applied revert | durable intent and an owned native outcome, recorded per path | Retain uncertainty with a fixed inspection notice |
| T14 | A revert racing a new turn | popups open only between turns; the apply re-checks the turn gate; one owned work item | none |
| T15 | The store used to infer the user's files without access to the repository | owner-only modes; same-user limit as `history.db` | same as T6 |

**Hostile corpus** (a test fixture used by the structural tools, the plan, the popup, the notice and the tool row): file names containing an escape sequence, a bidirectional override, a zero-width and a combining character before a dot, `\r` and `\n`, a name that reads `[Ctrl+Y] Revert 5 files` or `━━ Approval needed ━━`, a name of 255 and of 4,096 bytes, a name of wide characters at the wrap boundary, `a.txt:stream` and `CON` on Windows, `.GIT`, `.Env`, `..` and absolute paths, a symlink as the final component and as an ancestor (inside and outside scope), a hard link, a FIFO, a directory named like a file, a case-alias of an existing file, a file changed one byte between plan and apply, a forged index line for each record type (unknown field, wrong `n`, path outside scope, pre-image file that does not match its digest), and a `.owner.json` that does not parse.

**Where the security sitting attaches.** One sitting, after review round 2 and on the last fix wave (the maintainer's rule: do not slice a unit). Scope: the structural tools and their admission; the capture hook and the crash order; the store's ownership and permission checks; the plan, the conflict rule and the native restore (including the recompute and the compare-then-swap); the popup's scrub and chord path; the cardless-when-covered branch of the hook and the write-mark and epoch calls; the grant union; the sweep's deletion rules. Inputs: the hostile corpus run, the mutation sweep results, and the threat table above.

## 5. Performance

All numbers are targets for the unit's harness (the offline baseline harness unit 1 builds); a miss is a unit blocker, a pass is reported by that harness and never asserted in CI as a wall-clock time (a limit in a test is a ceiling on a hang, not a measure of speed).

| Path | Budget | Method |
|---|---|---|
| Capture per write of at most 1 MiB | at most 5 ms p95 over the native stage's own cost | 1,000 writes of 1 KiB, 64 KiB and 1 MiB on a quiet machine; the harness's monotonic phase around `begin` |
| Opening `/undo` (Check) | at most 50 ms p95 for 500 entries; the index parsed once per session instance and cached | a synthetic 500-entry index; cold and warm |
| Confirm (hashing) | streamed, cancellable, no path read twice; at most 150 ms p95 for 200 entries and 20 MiB on a warm disk | a corpus with 200 files of 100 KiB |
| Apply | dominated by the native stage; progress repaints at most once a second | 50 files; report per-file p95 |
| Sweep | at most 100 ms per start, never before first paint, at most 512 names | a store of 2,000 directories; check the budget stops it |
| First paint, palette, chat idle | no work for undo on a render path; no repaint source above 1 Hz; first paint of the chat not slower than the baseline by more than 10 ms p95 | the harness's paint phases with undo on and off |
| Memory | never more than one pre-image (8 MiB) and one observed file in memory at a time | a heap probe in the apply test |

`availability` for the palette reads cached facts (live-entry count, enabled), refreshed by the recorder after each capture and by the turn-end hook; it never stats the disk.

## 6. Test plan

New tests by name (each regression test is mutation-checked; a mutation filter must **select** the new tests, or every mutant "survives"). Tests assert on the side under test, not on the fixture; filesystem tests use real temporary directories.

| Test file | What it pins |
|---|---|
| `packages/core/src/tools/builtins-file-ops.test.ts` | the three schemas (strict, bounds, unknown field rejected), `llmVisibleParams`, policy class, `effect` tier 3, `requiresFsMethod`, descriptions end `Prefer this to a shell command.` and name no undo |
| `packages/core/src/tools/registry-structural-approval.test.ts` | the confirm request carries `coverage`; plan refuses; a lexical protected path returns to the model; the F-class steer sentence |
| `apps/cli/src/engine/tool-host/fs-structural.test.ts` | success and every refusal row of 3.4 (symlink final, symlink ancestor in and out of scope, `..`, absolute outside, protected, sensitive-read, the stage directory, destination exists, case-only rename, hard link, directory for delete, over 8 MiB, binary delete, `EXDEV` through the exclusive native move, an unsupported volume) |
| `fs-structural-windows.test.ts` (win32 only) | `:` in a component, reserved device names, `in use` on a locked file |
| `fs-structural-race.test.ts` | a change between prepare and execute throws `stale_file`; the crash between `link` and `unlink` classifies as applied |
| `apps/cli/src/undo/index-codec.test.ts` | every record accepted and rejected; a torn final line retains uncertain evidence; any invalid complete line fails the whole index; the rules of 3.2 |
| `store.test.ts`, `store-permissions.test.ts` | layout, ownership (live, dead, unparseable), loose mode, wrong owner, link, a non-UUID name left alone |
| `recorder.test.ts`, `recorder-crash.test.ts` | capture order; the four crash windows by fault injection; `before.digest` equals the pre-image digest; a pre-image write failure leaves the target untouched; a no-op write records nothing; `void` on a refusal; no `void` on an uncertain outcome |
| `plan.test.ts` | every revert decision and the released-entry filter, with an already-completed inverse, crash between inverse substeps, same-content replacement, exact lineage, missing or damaged copy, and a metadata-only change |
| `apply.test.ts` | restore, recreate (with a binary file), delete, move back, rmdir; latest first; a byte changed between plan and apply is kept; the native restore preserves an extended attribute on macOS and a mode and owner on Linux; the apply keeps going after a `kept` |
| `sweep.test.ts` | retention, caps, a live owner and an unknown owner retained, an unmarked and a linked directory retained, the budget stops it, files outside the known four names retained |
| `note.test.ts` | the exact template; the character set; the 8-path cap and the 80-character path limit; `withheld`; the clause rules; the worst-case total is at most 1,200 characters |
| `config-undo.test.ts` | defaults, ranges, a repository layer that sets a key is a `config_error` |
| `chat-mode-structural.test.ts` | the whole matrix of 3.5 for every mode, covered and uncovered, including a card in `auto` for an uncovered `delete_file`; the card in `ask` shows `mode_ask`, covered or not, and `undo_uncovered` appears only in `accept-edits` and `auto`; `delete_file` is never cached; a missing `coverage` asks; a move or delete that names an instruction file (source or destination, folded alias, a link's target) asks in every mode, covered or not, and is never cached; a move onto a protected path is refused before the card; the write epoch and the mark advance |
| `default-agent.test.ts`, `session-host-grant-union.test.ts` | the list; a snapshot of an older generation gains the three tools on resume and reseat; an authored agent never does |
| `undo-popup.test.ts` | the frames of 2.3 at 80×24 and 100×30, alternate and inline, colour on and off, exact strings, the scope sentence; the hostile corpus through `scrubPopupText` |
| `undo-session.test.ts` | the chord guard; `Esc` steps; a turn starting closes it; a stale Confirm changes nothing; the apply never exceeds the confirmed plan |
| `undo-hosts.test.tsx`, `undo-wiring.test.ts` | mounted in both chat hosts; the surface test at each of the six interactive build sites: a real `write_file` produces an index line, after a reseat and after a resume |
| `session-undo-event.test.ts` | schema, persister no-op, the `--json` stream, the view model ignores it |
| `undo-storage-leak.test.ts` | a planted pre-image marker never appears in `history.db`, `agent_snapshot` or an ADR-0026 export |

**Existing pins that change on purpose** (verified by name; each change is listed in its commit and none is rewritten to pass): `packages/core/src/tools/builtins.test.ts` ("registers 22 unique built-ins") and `registry.test.ts` (`reg.list()` length) grow by three (22 before U6, 25 after U6), `builtins-identifier-order.test.ts`, `builtin-model-schema.test.ts`; `apps/cli/src/chat/default-agent.test.ts`; `repl-registry.test.ts` (`CHAT_ORDER`, `HOME_CHAT_ORDER`, `CLASSES`, `POPUP_NOT_BUILT_YET` or `POPUP_MODULES`, `BUILT_BY`), `repl-commands.test.ts`, `palette-entries.test.ts`, `chat-palette-direction.test.tsx`, `home-registry-dispatch.test.ts`, `commands/chat.test.ts`, `no-shell-remedy.test.ts` (no string names a shell command or a `/command` the surface lacks); the legend golden (new producers in `legend-golden/producers.ts`, regenerated only with the diff read), the surface matrix (`PRODUCT_SURFACES`, `surfaces-chat.ts`); `chat/mode-effects.test.ts` (it pins the short clauses in the `accept-edits` and `auto` effects and that the full scope sentence is absent there); `fs-write-floor-contract.test.ts` and the `tools/fs-policy-controls/mutations.mjs` anchors that pin `fs.ts` text (the hook insertion moves them); the receipt label tests (the label set derives from `BUILTIN_TOOL_IDS`, so they follow). **Run explicitly** (the aggregate stops before them): `node tools/fs-policy-controls/check.mjs --mechanism workspace-admission` and `--mechanism resume-grants`; the secrets controls only if a card string moves; `pnpm run ci` on a still, committed tree and `pnpm coverage:enforced`.

**Mutation checks** (each run on a private copy; each must fail a named test): delete the `begin` call; move `begin` after `runNativeStage`; drop the `fsync` of the pre-image; drop the entry-line `fsync`; compare against `pre` instead of `post` in the `write` row; process entries ascending; remove the `later change kept` rule; skip the recompute before applying; pass the stale `before` to the native stage; remove the `nlink` check; allow an existing `to` in `move_file`; allow an unproved case-only rename; drop the fold-aware destination check; remove the `foldPathComponent` check on `from`; make an uncovered structural call cardless; treat a missing `coverage` as covered; cache `delete_file`; drop `noteWrite()` for a structural tool; drop the `told` bookkeeping; let the sweep visit a live owner; remove the scrub on a path in the popup; remove the whole-index fail-closed on one bad line. A **new causal control** in `tools/fs-policy-controls` pins the capture-before-publish ordering in `fs.ts` (the name is the unit's; it follows the existing `control(...)` pattern).

## 7. Work steps

| # | Step | Done when |
|---|---|---|
| 1 | **Gate and spike.** ADR-0155 is Accepted. A spike (no product code) proves: the native new-file stage restores a binary file byte for byte; the native existing-file stage is a compare-then-swap with the current bytes as `before`; capture cost at 1 KiB, 64 KiB and 1 MiB; native exclusive same-volume rename; equal-content replacement; directory ownership and metadata equivalence on each supported platform. The spike's table decides OD-U6-7, OD-U6-8 and OD-U6-9 | The spike notes are in the implementation log; the open items it decides are closed or re-recorded |
| 2 | **Core.** Types, three tools, registry copy of `coverage`, steer field, event schema, config schema; the pins of core and shared | Core tests green; `pnpm --filter @relavium/core build`; the engine-purity fence passes |
| 3 | **Tool host.** Extract `admitWriteTarget`; `fs-structural.ts`; the bytes-level snapshot; the recorder port in `NodeFsCapabilityConfig` | The refusal tables and the race tests pass; the existing `fs` suites pass unchanged |
| 4 | **Store and capture.** Codec, store, recorder, the hook in `fs.ts`, the crash-window tests, the new control | The four crash windows pass by fault injection; the mutation sweep for capture fails each mutant |
| 5 | **Policy.** The `chat-mode.ts` branch, the why code, `DEFAULT_CHAT_TOOLS`, the grant union, the generation table, the mode-effects text, the F steer | The matrix test passes; a pre-unit snapshot gains the tools on resume and reseat |
| 6 | **Revert.** `plan.ts`, `apply.ts`, the note, the event, the sweep | Every table cell passes; the apply tests pass on the platform of the dev machine; the sweep respects its budget |
| 7 | **Surface.** `undo-popup.ts`, `undo-session.ts`, the registry row, the seven build sites with their surface tests, the first-change notice, the tool-row suffix, the `/context` section's builder, the `/clear` clause | Frames pinned at 80×24 and 100×30 in alternate and inline, colour on and off; the surface tests pass at every interactive site; the registry pins updated with reasons |
| 8 | **Docs.** The reference sections of section 10 (Proposed to implemented), the Windows runbook rows, the implementation-log entry | `docs` links resolve; no spec is restated twice |
| 9 | **Gate and review.** `pnpm gate` on a still tree, the controls listed in 6, the harness numbers of section 5; review round 1 (correctness, security, observation by driving the built CLI with a keychain stub and a fake provider, test-quality mutation, docs-truth) with five new agents; the fix waves; round 2 with new agents; the **security sitting** on the last fix wave; a test-gap wave | No blocker, high or medium finding open; the sitting's findings fixed; the acceptance criteria of section 8 met |

## 8. Acceptance criteria

1. A scripted corpus (edit, create with `createDirs`, overwrite, append, delete, move, mkdir, conflict) restores **byte-identical** or keeps the file with its reason, never partially overwrites; the corpus runs on a real filesystem with a binary file and a file with an extended attribute (macOS) or a mode and owner (Linux).
2. Capture precedes publication: a crash injected before or after each durable intent, publication and settlement leaves a proved or explicitly unsettled state; the capture-before-publish control fails when the call is removed or moved.
3. A file the person edited after the agent's write is never overwritten; a byte changed between plan and apply is kept (`changed since`).
4. Every revert decision and the released-entry filter have a passing test, including same-path chains, metadata-only changes, kept conflicts, missing or damaged copies and partial inverse recovery.
5. `make_directory`, `move_file` and `delete_file` refuse every row of 3.4, never overwrite, never act on a symbolic link, a hard link or a directory, and name no target in a refusal.
6. The mode matrix of 3.5 holds for every mode, covered and uncovered; an uncovered structural call asks even in `auto`, and a structural card in `ask` shows `mode_ask`, never `undo_uncovered`; `delete_file` is never cached; a structural call prepared as covered whose capture fails is not applied; either move endpoint and the delete target are checked. An instruction path asks in a write-capable mode. A protected path is refused before a card.
7. Every structural call and revert that changes something advances the write epoch and records the project mark. [ADR-0160](../../../decisions/0160-native-file-publication-suspends-remembered-commands.md) governs native publication, process-stop and cross-process permission checks, including the proved no-effect path. The separate security sitting covers the record, its durability, recovery, mixed versions and the card.
8. A pre-unit session resumed or reseated is offered the three tools; an authored agent is not.
9. The scope sentence appears word for word in the popup (Check and Confirm and the empty state), the first-change notice and the reference page; the `/mode` effect text carries only the short clauses of 2.4 (`(/undo reverts them)` for `accept-edits`, `/undo reverts file-tool changes, not commands` for `auto`; ADR-0155 §1), never the full sentence; a test pins each string.
10. The frames of 2.3 are pinned at 80×24 and 100×30, alternate and inline, colour on and off; the hostile corpus cannot forge a key token, a rule or a host glyph in the popup, the notice or the tool row.
11. `session:undo_applied` is emitted once per applied revert, content-free, with a no-op persister arm; nothing from the store appears in `history.db`, `agent_snapshot` or an export (the planted-marker test).
12. The model note matches the template, uses only the allowed characters and at most 8 paths of at most 80 characters, is at most 1,200 characters in the worst case, is delivered once, and is re-queued on resume when the `told` line is missing.
13. The caps hold: a 9 MiB delete asks; a session at 256 MiB releases its oldest turns and shows them dim; the sweep removes only what it can prove and stops at 100 ms; a live owner's directory is never removed.
14. Undo off, store full and store unavailable each produce the right row text and the right asking behaviour.
15. The budgets of section 5 are met on the unit's harness (capture at most 5 ms p95 for at most 1 MiB; Check at most 50 ms for 500 entries; sweep at most 100 ms; no repaint source above 1 Hz; first paint within 10 ms of the baseline).
16. Every interactive build site has a passing surface test that a real write produces an index line, after a reseat and after a resume.
17. The security sitting's findings are fixed; the mutation sweep of section 6 fails every mutant; `pnpm run ci`, the explicit controls and `pnpm coverage:enforced` pass on a still, committed tree; the Windows runbook rows are written (their execution on a real terminal is owed and recorded as such).

## 9. Risks and open decisions

**Risks.**

| # | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | Users assume undo covers commands | High / Medium | the scope sentence in the popup, the first-change notice and the docs, and the short clauses in `/mode`; commands that change files keep asking (unit 2's F class says `not undoable`) |
| R2 | Pre-images are file contents at rest for 14 days | Low / Medium | owner-only modes, retention, caps, `[undo].enabled`, never in the database or an export; credential-store paths are never written so never captured |
| R3 | The capture hook moves with `fs.ts` edits and the mutation matrix anchors break | Medium / Low | the new control; the anchors are updated in the same commit; run the controls explicitly |
| R4 | A verify loop asks more after the suspension rule | Medium / Medium | OD-A and unit 8's confinement are the levers; this unit does not exempt covered writes |
| R5 | A half-built native restore on one platform | Low / High | the step 1 spike on every CI platform; the apply is gated on the adapter being present (`store unavailable` otherwise) |
| R6 | A host stops after native publication before settlement | Medium / High | recover the native evidence or retain the unsettled entry |
| R7 | The unit's pins are numerous and shared with other units | High / Low | new tests in new files; the shared tables change by one row; the golden is regenerated with the diff read |

**Where this plan and ADR-0155 stood apart, now settled in the ADR.** The typed `coverage` field and its names, the first-change notice, the `undo_uncovered` code, the bytes-level snapshot (OD-U6-7), the meaning of `files` in the event, the F-class steer mechanism, the `From` and `To` rows of the move card, the `targets` list of every path a call names, and the `[undo]` ranges are carried by ADR-0155 and config-spec.md; nothing is left to reconcile. Two details stay the unit's: the Check list shows no `not undoable` count (the ADR's index has no record type for an uncovered change, so a per-turn count cannot be derived; the tool row and the notice carry it), and the effect-journal recommendation (OD-U6-6, below).

**Open decisions.**

| Id | Question | Recommendation | Settled by |
|---|---|---|---|
| OD-A | A "verify after edit" setting if the write suspension makes the verify kind ineffective off confinement | default no (restated from ADR-0155 and unit 2) | unit 2's acceptance numbers |
| OD-U6-1 to 5 | ADR-0155's own: capture for workflow and one-shot runs; cross-session undo; re-applying a recorded mode; a "forget undo data" action; compression of pre-images | as the ADR states (not in MVP-5) | the ADR |
| OD-U6-6 | Durable revert outcome | per-entry intent and settlement in the undo journal (3.6) | the unit’s design review |
| OD-U6-7 | Non-UTF-8 deletes | resolved here (3.4) | the spike confirms |
| OD-U6-8 | `fsync` strength (`F_FULLFSYNC` on macOS) | plain `fsync`; say so | the spike's measurement |
| OD-U6-9 | Native exclusive move and reverse | one pinned, same-volume operation with no replacement, or a fixed refusal | the native spike and security sitting |
| OD-U6-10 | Structural card scope | Once-only in ask and when uncovered in any write-capable mode | design accepted |
| OD-U6-11 | The `/undo` rank inside the `inspect` group (the group and class are surface-language.md's) and effect `destructive` (commands.md's OD-CM1: an annotation, never enforced) | as stated | the one ordering the drafting pass proposes across all new commands; the maintainer confirms it |
| OD-U6-12 | The `[undo]` ranges | as 3.11; the same ranges stand in config-spec.md, so only a change to them reopens it | the config reference review |
| OD-U6-13 | Should a content write or edit also ask when undo cannot cover it | no: their cardlessness never depended on undo, and the row says so | the maintainer, after use is seen |
| OD-U6-14 | Per-file deselect in Confirm | not in MVP-5 | after use is seen |
| OD-U6-15 | Directory moves and `rmdir` as typed tools | not in MVP-5 | a later unit |
| OD-U6-16 (resolved) | First-change notice | Keep the single notice with a per-session journal marker | design accepted |
| OD-U6-17 (resolved) | /mode row budget | Confinement wording takes priority on overflow; /undo and /context retain the scope line | design accepted |

## 10. Documentation to update on landing

The status mirrors (current.md, the phase plan row, glossary, READMEs) are updated on acceptance by the roadmap owner; this unit's own landing commit updates:

- `docs/reference/shared-core/built-in-tools.md`: the three tools (the `Proposed — MVP-5` section becomes the table rows), the refusals table row for the F-class steer, the structural refusal texts.
- `docs/reference/shared-core/tool-registry.md`: `prepareStructural`, `ToolCoverage`, the confirm request's `coverage`.
- `docs/reference/contracts/agent-session-spec.md`: the undo note (the trigger and the text), `FsCapability` addition.
- `docs/reference/contracts/sse-event-schema.md`: the `session:undo_applied` row.
- `docs/reference/contracts/config-spec.md`: the `[undo]` table, its ranges, the strict-config behaviour.
- `docs/reference/cli/chat-session.md`: the `/undo` row of the command table, the mode table's structural column, the popup section, the first-change notice (one more row of the closed notice set of its section 3), the `/clear` clause.
- `docs/reference/cli/command-permissions.md`: structural tools count as writes for the mark; a revert is a write.
- `docs/reference/cli/commands.md`: the `/undo` placement in the in-REPL command list.
- `docs/reference/cli/surface-language.md`: §1.3 counts and the `/undo` row.
- `docs/reference/cli/accessibility.md`: the popup inline.
- `docs/standards/security-review.md`: a subsection under *Sandbox and tool policy*: the store, the capture order, the conflict rule, the structural tools, the at-rest posture, the sink scrub.
- Dated `> Amended` notes on ADR-0130 and ADR-0138, written when ADR-0155 is accepted (the ADR bodies are not edited).
- The Windows evidence runbook: a write, a delete and a revert on a real terminal; the `in use` case; the scope sentence on screen.
- `docs/roadmap/phases/mvp-5/implementation-log.md`: the unit's entry (written as the unit lands, not now).
