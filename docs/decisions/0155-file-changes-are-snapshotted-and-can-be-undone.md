# ADR-0155: File changes made by the agent's file tools are snapshotted and can be undone

- **Status**: Proposed — 2026-11-29. Drafted in the MVP-5 design pass; not yet accepted by the maintainer. D64 tier when built: **rigor** with a separate security sitting (a new store of file contents under the operator home, a new write path that restores them, and a change to what two modes do without a card).
- **Date**: 2026-11-29
- **Decides**: the undo store (`~/.relavium/undo-v1/<sessionId>/`), what is captured and the one scope sentence every surface shows, the capture order that survives a crash, the caps and the garbage collection, three structural file tools (`make_directory`, `move_file`, `delete_file`) and what changes in `FsCapability` and the tool host, the approval rule for those tools in `accept-edits` and `auto` (cardless **only while the store covers the operation**, a typed host-set `coverage` field, the maintainer's ruling D99), the closed why-asked code `undo_uncovered`, the one teaching notice at the first covered change, the chat-only `/undo` flow, the conflict rule of a revert, how the model is told, and the event `session:undo_applied`.
- **Amends**: [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) (the mode table for the three structural tools only, and the rationale of its last alternative, which this ADR supersedes **as a rationale, not as a decision**: see §5); [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) (what counts as a write for the mark: structural tools and a revert count, §9). [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) amends other sentences of the same two ADRs (the `auto` row of 0130; the write-epoch and kind sentences of 0138) and each ADR adds its own dated note; this ADR owns the structural-tool rows of the mode table and the rule that a structural tool and a revert count as writes. Dated `> Amended` notes are added to both when this ADR is accepted.
- **Related**: [ADR-0120](0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md) (the toolbelt and how a call is shown), [ADR-0116](0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md), [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md), [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0126](0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md), [ADR-0127](0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md), [ADR-0128](0128-content-free-tool-receipts-ground-later-chat-turns.md), [ADR-0135](0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md), [ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0026](0026-session-export-to-workflow.md), [ADR-0145](0145-the-cli-has-one-surface-language.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md); the MVP-5 set: ADR-0149 (labelled context region), ADR-0154 (the policy of asking in auto), ADR-0156 (OS confinement); [mvp-5.md](../roadmap/phases/mvp-5.md) and [unit 6](../roadmap/phases/mvp-5/unit-6-undo.md); decisions D89, D97 and D99 in [current.md](../roadmap/current.md).

> **Draft.** The maintainer accepts; nothing downstream starts until Accepted.

**Evidence boundary.** Nothing in this ADR was built or run. Every number below is a design target or a bound to be confirmed by the unit's harness; none is a measurement. Where the design leaves a detail to the unit's own design review, it says so, and the open items are listed at the end.

## Context

In `accept-edits` and in `auto` the chat applies a file edit with no card ([ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) §3), and most people who work in the product run `auto` because they want flow. A turn that edits six files, and a later turn that edits four more, leave one remedy when the person does not like the result: the repository's own version control, if there is one and if the person committed first. Without it there is none. [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md) rejected "auto-approve edits everywhere, with undo" for MVP-3b with one reason, that the project keeps a previewed consent for writes **until an undo mechanism exists**. This ADR builds the mechanism and says exactly what it covers, so that the sentence stops being a blocker without becoming a promise it cannot keep.

What the code already gives, verified in this checkout:

- **The bytes are in hand at the one moment that matters.** `prepareWrite` in `apps/cli/src/engine/tool-host/fs.ts` snapshots the target (`before`: the exact UTF-8 text, its sha-256 `digest`, identity and metadata), re-compares it immediately before publication, and hands the exact `before` and `after` bytes to `runNativeStage`. A new file is `before === null`. Both are bounded by 8 MiB (`DEFAULT_MAX_READ_BYTES`, `WRITE_CONTENT_MAX_BYTES`). Only regular, single-link, valid-UTF-8 files without NUL bytes pass; a symbolic link, a hard-linked file and a binary file are refused before this point.
- **Publication preserves security metadata through the native adapter** ([ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md), [ADR-0126](0126-native-write-admission-and-recovery-keep-explicit-lifetime-proof.md), [ADR-0127](0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md), [ADR-0135](0135-concurrent-processes-on-one-operator-home-wait-for-the-allocation-claim.md)). A restore must use that same path; a second way of writing files would be a second place that can lose an ACL.
- **There is no delete, move or make-directory capability.** `FsCapability` in `packages/core/src/tools/types.ts` has `prepareWrite`, `readFile`, `writeFile`, `listDirectory`, `findFiles` and `searchFiles`. Those three operations exist today only as commands (`rm`, `mv`, `mkdir` through `run_command`), where the person is asked about the whole command and nothing can be reversed.
- **A private owner-only store convention exists**: `session-output-store.ts` keeps `output-v1.<pid>.<uuid>` directories under `~/.relavium/session-outputs-v1` with a `.owner.json` marker, 0700 and 0600 modes, `lstat`/`realpath` identity checks and a startup sweep that removes only entries whose owner is provably dead. The undo store reuses the convention, not the code path.
- **The history database is content-free by rule** ([ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md), [ADR-0128](0128-content-free-tool-receipts-ground-later-chat-turns.md)): no file content, no raw tool arguments. File contents never go there, and the session export ([ADR-0026](0026-session-export-to-workflow.md)) carries none.

Two failure modes shape the design. **Restoring over the person's own later edits destroys work** (security floor S13 of the MVP-5 plan: a revert acts only when the file still equals the state the agent left). **An undo that is described as broader than it is makes `auto` feel safer than it is**: a command (`sed -i`, a build step, `git checkout .`) changes files this mechanism never saw, so the scope has to be one sentence, shown wherever undo is offered, and never softened.

## Decision

**We will keep, for every chat session, a private copy of each file the agent's file tools are about to change, record what the change was meant to leave behind, and offer one chat-only flow, `/undo`, that reverts a turn and every later turn file by file, skipping any file that is no longer in the state the agent left. We will add three structural file tools so the model has a covered way to create a directory, move a file and delete a file, and they run without a card in `accept-edits` and `auto` only while this store covers them. Every surface that offers undo says that it covers edits and file operations by the agent's file tools, not files changed by commands.**

### 1. What is covered, and the sentence

| Covered | Not covered |
|---|---|
| `write_file` (create, overwrite, append), `edit_file`, `make_directory`, `move_file`, `delete_file`, in an interactive chat session (a Home-hosted chat included), inside the scope the tools were admitted for | `run_command` and the `!` escape (the command's effect on files, whatever it is), the built-in git tools, MCP tools, `notify` and the other OS actions |
| | A change by the person, an editor, another process or another Relavium process |
| | A workflow run and a one-shot `agent run` (no `/undo` exists there; capture is off) |
| | A file over 8 MiB (the write tools refuse it; a delete or a move of one asks), and anything the write floor refuses |

**The scope line, word for word:** `Undo covers edits and file operations by the agent's file tools, not files changed by commands.` It is shown (a) in the `/undo` popup in every step it can fit (at the top of Check, under the plan in Confirm) and in its empty state, (b) in the effect text of `accept-edits` and `auto` in the `/mode` popup **only as short clauses** (`(/undo reverts them)` in the `accept-edits` effect, `/undo reverts file-tool changes, not commands` in the `auto` effect; final copy fixed by the unit within the popup's row budget; the full sentence is never repeated there), and (c) in the first-change notice below, the **Undo** section of the `/context` report and the reference pages. A file written by an approved command is not hidden by this: a command that changed files is an `F`-class or `C`-class action that keeps asking as [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) decides, and this ADR does not make any command cheaper to approve. **`F` (a file operation made by a command: `mkdir`, `mv`, `rm`, `rmdir`) asks in every mode, even after this ADR**; the remedy is the steer toward the typed tools of §4, never a cheaper card.

The model is **not** told that undo exists, in the tool descriptions or the prompt. Telling it would invite the careless delete that undo is meant to forgive. The three new tool descriptions end with `Prefer this to a shell command.` and nothing about reversal.

**The teaching notice.** The first covered change by the agent's file tools in a session adds **one** dim transcript notice, once per session: `Undo is on for this chat · /undo reverts the agent's file changes.` followed by the scope line. A call that is not covered gets its tool-row suffix instead (`not undoable · undo store full`, `not undoable · undo is off`, `not undoable · undo store unavailable`), each time. This is the only transcript line undo writes: the result of `/undo` has none, and the closed notice set of the chat reference gains this one row (open decision OD-U6-16, kept).

### 2. The store

```text
~/.relavium/undo-v1/                 0700, created lazily, never a link
  <sessionId>/                       0700; the session's persisted UUID (ADR-0095); a name that is not a UUID is left alone
    .owner.json                      0600  {version:1, pid, instance, dev, ino, startedAt}
    index.ndjson                     0600  append-only, one JSON object per line, LF, at most 16 KiB a line
    <n>.pre                          0600  the exact bytes of the file before entry n (n: decimal, from the index)
    <n>.pre.tmp                      0600  only while being written; removed by the next open or the sweep
```

The directory is outside the repository, outside the workspace and under `.relavium`, which the file tools already refuse to read or write (the protected and sensitive-read floors in `fs.ts`), so the model cannot read, edit or plant a pre-image through its tools. A command run as the same operating-system user can (the limit [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) and [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) already record); [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md) (OS confinement) closes that for a confined command and does not for any other. Every path component is validated as a real directory with `lstat` and `realpath`, owned by the current user and without group or world bits (POSIX); Windows inherits the owner-controlled profile assumption the session-output store states. A violation makes undo unavailable for the session, visibly (§3, item 5), and never repairs or follows anything.

**Index lines** (TypeScript-flavoured; the unit writes the Zod schema and every unknown field or line fails the whole index closed, so a restore never acts on a record it does not understand):

```ts
type UndoLine =
  | { t: 'entry'; v: 1; n: number; u: number; at: number;            // n: entry number; u: undo-turn ordinal; at: epoch ms
      op: 'write' | 'create' | 'delete' | 'move' | 'mkdir';
      path: string;                                                   // canonical absolute path changed; the destination of a move
      from?: string;                                                  // move only: the source
      pre?: { file: string; bytes: number; sha256: string; mode?: string };   // write, delete: the copy in <n>.pre (mode: POSIX octal, shown, not re-applied)
      post?: { bytes: number; sha256: string };                       // write, create, move: what the operation leaves on disk
      dirs?: string[] }                                               // directories this operation created, deepest last (at most 32)
  | { t: 'void';    v: 1; n: number }                                 // the publication failed before any change
  | { t: 'undone';  v: 1; n: number; r: 'restored' | 'deleted' | 'moved_back' | 'removed_dir' | 'kept'; why?: KeptWhy; at: number }
  | { t: 'release'; v: 1; through: number }                           // pre-images of every turn u <= through were evicted by a cap
  | { t: 'revert';  v: 1; id: number; from: number; at: number }      // a revert was confirmed (from: the oldest undo turn in it)
  | { t: 'told';    v: 1; id: number };                               // the model has been told about revert id (§7)
```

`u`, the **undo turn**, is a counter owned by the store: it increases by one at the first entry after each `session:turn_started`, so a turn with no covered change has no number and the list never shows an empty turn. It is independent of the transcript's turn count, of compaction and of `/trim`. After a resume the next entry takes `max(u) + 1`. A no-op write (`before.digest` equal to the digest of the bytes to publish) records nothing. The codec enforces on read and on write that `n` starts at 1 and rises by exactly one per `entry`, that `u` never decreases, that `pre` exists for `write` and `delete` only and `post` for `write`, `create` and `move` only, and that every path is absolute and normalised; **a torn final line** (the file does not end in a line feed) is truncated when the store is opened, the only repair it ever makes, because an entry line that was not whole was never followed by a publication (§3); any other invalid line fails the whole index closed.

**Ownership.** The first open of a session takes the directory: absent, it is created with its marker; present with a **dead** owner (`process.kill(pid, 0)` says `ESRCH`, as the output store's probe does), the new process rewrites the marker (write a temporary file, rename) and continues the index; a **live** owner that is another process, or an owner it cannot prove dead, or a marker that does not parse, means undo is unavailable for this process and session (reason `store unavailable`) and nothing is touched. A model reseat (`/models`) reopens the same directory in the same process; a resume in a new process takes it over once the old owner is provably dead; `/clear` starts a new session id and so a new directory, and the old one stays reachable only by resuming that session.

**Caps** (bounds, not measurements; the three sizes are the `[undo]` keys of §8, the rest are fixed):

| Bound | Value | When it would be exceeded |
|---|---|---|
| One pre-image | 8 MiB (the write tools' own limit: `write_file` and `edit_file` refuse a larger file before capture is reached) | a `delete_file` or `move_file` of a larger file is **not covered** (`file over 8 MiB`) and asks (§5) |
| One session | `max_session_mb`, default 256 MiB of pre-images | the oldest turns' pre-images are deleted and a `release` line says through which `u`; those turns show `no longer undoable (size)`; if the current change still does not fit, it is uncovered (`undo store full`) |
| The store | `max_store_mb`, default 1 GiB | the startup sweep removes the oldest dead-owner sessions first, until the store is at most 90% of the cap; a capture that would still exceed it is uncovered |
| Age | `retention_days`, default 14, counted from the last write to `index.ndjson` | the sweep removes the whole session directory |
| One index | 8 MiB, and a line over 16 KiB is refused at write time | uncovered (`undo store full`) |

**The sweep** runs once per process after the first paint, never on a render path, and has a **time budget of 100 ms**: it yields between entries, stops when the budget is spent and reports `incomplete`, and the next start continues. It visits at most 512 names. It removes a session directory only when the name is a UUID, the marker parses and names a dead owner, and the age or size rule says so; it removes a `*.pre.tmp` and a `<n>.pre` that no index line names only inside a directory it owns. Everything it cannot prove (a live or unknown owner, an unmarked directory, a link, a malformed name) is retained, as the output store retains it. When the product deletes a session from its history, the same call removes that session's undo directory (best effort; the sweep is the backstop). **Pre-images can hold anything the agent edited, secrets embedded in source included**: they sit at rest with the posture of `history.db` ([ADR-0050](0050-cli-history-db-at-rest-posture.md)) (owner-only permissions, no encryption, outside the repository), for 14 days by default, and `[undo].enabled = false` stops capture altogether.

### 3. Capture: the order that survives a crash

```mermaid
sequenceDiagram
    participant T as file tool (prepared call)
    participant U as undo recorder (host)
    participant N as native stage / filesystem
    T->>T: last strict comparison passed, bytes to publish in hand
    T->>U: capture(op, path, before, after)
    U->>U: caps and ownership checked
    U->>U: write n.pre.tmp, fsync, rename to n.pre, fsync directory
    U->>U: append entry line, fsync (may overlap the line above)
    U-->>T: covered (or uncovered with a closed reason)
    T->>N: publish
    alt publication refused, nothing changed
        T->>U: void n (best effort)
    end
```

1. **The point.** In `prepareWrite`'s `run`, after the final `equalSnapshot` comparison and `throwIfAborted`, immediately before `runNativeStage` (and, for the structural tools, immediately before the `unlink`, the link-and-unlink, or the `mkdir`). The pre-image of an existing file is `Buffer.from(before.text, 'utf8')`, whose sha-256 must equal `before.digest` (a mismatch is a bug and refuses the write). `post.sha256` is the digest of the bytes about to be published, which is the whole file after an append or an edit.
2. **Durable before visible.** The pre-image file and the `entry` line are written and `fsync`ed (and the directory entry too where the platform supports it) **before** the publication starts; the two may run concurrently, publication waits for both. The `entry` line carries the *intended* `post`, so no line has to be written after publication: if the process dies, a later revert classifies the entry by comparing the file to `pre` and `post` (§7, the three outcomes), and nothing needs a second record to be correct.
3. **A refusal that proves nothing changed** (preparation or native refusal before publication) appends `void` best effort. An uncertain outcome (`possibly_published`, a native failure that needs attention) writes no `void`: the hash comparison decides at revert time.
4. **Crash windows.** After the pre-image and before the line: an unreferenced `<n>.pre`, removed at the next open (any `<n>.pre` with `n` above the index's maximum). After the line and before publication: an entry whose file still equals `pre`, classified `not applied`. After publication: complete. A partial `<n>.pre.tmp` is never read.
5. **Uncovered is decided before publication, and visible.** When a cap, the size rule, `[undo].enabled = false` or an unavailable store prevents capture, a `write_file` or `edit_file` is still applied (their cardlessness never depended on undo) and the tool row says one of `not undoable · undo store full`, `not undoable · undo is off`, `not undoable · undo store unavailable` (a structural call's card also has `file over 8 MiB`). A structural tool prepared as covered whose capture then fails is **not applied** and returns a recoverable failure (`the operation was not applied: its undo copy could not be kept`), because the approval was given on the premise of coverage. A structural tool prepared as **uncovered** was approved on a card that said so (§5) and is applied without a copy.
6. **Where the host learns the turn.** The recorder is a host-only port in the fs capability's configuration, wired by the session host at every site that builds a chat session (a required key, `undo: UndoRecorder | undefined`: the seven build sites are the six interactive ones plus `agent run`, which passes an explicit `undefined`; with a test at each interactive surface that a real write through the chat path produces an index line, not only a test of the function). It reads `session:turn_started` to advance `u`. Workflow runs and one-shot runs pass no recorder.

Budget: capture adds at most **5 ms p95** to a write of 1 MiB or less on a reference machine (a target for the unit's harness, which fails the unit if missed). The cost is one small file with `fsync`, one line with `fsync`, no hashing beyond the digest the snapshot already holds, and nothing on a render path.

### 4. The three structural tools

All three are **governed `fs_write`** tools (`FS_WRITE_POLICY`, `effect: () => 3` like `write_file`), hidden in `plan` and in a headless chat exactly as `write_file` is, and they pass **every** check `prepareWrite` runs: the lexical and canonical scope, the protected-path floor, the sensitive-read floor, the invocation path policy and the stage-inventory identity capture. They use plain filesystem calls on already-admitted canonical paths; the native adapter exists to publish **new bytes** with preserved metadata, and none of these publishes any (a rename keeps the inode and everything attached to it).

| Tool | Arguments | Does | Refuses |
|---|---|---|---|
| `make_directory` | `path` | creates the directory and any missing parents inside the scope (the same ancestor re-resolution and creation-mask recheck `createParents` already performs); an existing directory is a successful no-op | an existing non-directory; any floor or scope refusal; a link in the chain |
| `move_file` | `from`, `to` | moves one regular, single-link file on the same filesystem, by creating the new name with a hard link (which fails if `to` exists) and then removing the old name; **no overwrite**; `to`'s parent must already exist | `to` exists; `from` missing, a directory, a link, hard-linked or special; another device; either path protected, sensitive-read or out of scope |
| `delete_file` | `path` | unlinks one regular, single-link file | a directory, a link, a hard-linked or special file; missing; protected, sensitive-read or out of scope |

Why these limits: **files only** and **no recursive delete** because a directory tree has no cheap exact pre-image; **no overwrite** because an overwriting move is a delete plus a write that can half-complete. A file **over 8 MiB** (the pre-image rule is the write tools' rule) is **not refused**: a delete or a move of it is *uncovered* (`file over 8 MiB`) and so always asks (§5). A file that is not valid UTF-8 or holds NUL bytes **is covered**: a delete or a move takes a bytes-level snapshot (the write tools' text-only snapshot is not used), and its restore goes through the new-file native stage, which takes bytes (open decision OD-U6-7, settled in the unit's design and confirmed by its spike). Deleting a directory is not offered in MVP-5; `rmdir` through a command keeps asking. Model-facing results are fixed shapes (`{ path, created }`, `{ from, to, bytes }`, `{ path, bytes }`), and errors name a reason only.

**The steer owed to ADR-0154's `F` class.** ADR-0154 recognises a file operation made by a command (`mkdir`, `mv`, `rm`, `rmdir` with plain operands) so its card can say `not undoable`, and leaves the model-facing steer to this ADR. **`F` still asks in every mode after this ADR** (§1): the typed tools are the remedy, not a cheaper card. The steer is two fixed texts and nothing more: each of the three tool descriptions ends with `Prefer this to a shell command.`, and the refusal text that returns to the model when the person denies an `F`-class command ends with `For file operations use make_directory, move_file or delete_file.` (the fixed-text mechanism of [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md): a closed optional `steer` field on the host's reject decision, rendered by the engine's denial-text module as that one sentence; the field never carries text). Neither says that undo exists (§1).

**What changes in the capability and the host (named, not designed to the last field):**

- `packages/core/src/tools/types.ts`: `FsCapability` gains one optional method, `prepareStructural` (a request union of the three kinds, returning a prepared object with `preview`, `execute` and `release` like `FsPreparedWrite`, plus a host-set `coverage`); `ToolPreparedCall` and the in-process confirm request (`ToolApprovalRequest`) gain the same optional host-set `coverage` field, and the confirm request also gains `targets`, the unredacted list of **every** path the call names (for a move, source and destination), so that the protected-path check and the instruction-file floor of ADR-0151 judge the destination as well as the source. The typed value is `coverage: { state: 'covered' } | { state: 'uncovered'; reason: 'file_over_8_mib' | 'undo_off' | 'store_full' | 'store_unavailable' }`; a request with no `coverage` reads as uncovered (the fail-closed side). Engine purity is unchanged: the fields are plain values and nothing in core touches the filesystem.
- `packages/core/src/tools/builtins.ts`: three `defineBuiltin` entries (`requiresFsMethod: 'prepareStructural'`); `BUILTIN_TOOL_IDS` grows, and the tests that pin the identifier order, the registry list, the model-facing schemas and the default-agent grants change with it (these three are the last of the eight tools the MVP-5 set adds: 17 to 25 across units 2, 4, 5 and 6, with no total that depends on landing order); the receipt label set derives from the identifiers automatically ([ADR-0128](0128-content-free-tool-receipts-ground-later-chat-turns.md)).
- `DEFAULT_CHAT_TOOLS` gains the three **always** (the plan's rule: the file-operation tools are always offered). Because an old session's frozen `agent_snapshot` would then read as authored, the tools are unioned at runtime into a resumed or reseated session by the same pattern the MCP grant uses (`withMcpGrant` in `session-host.ts`), not by rewriting snapshots.
- `apps/cli/src/engine/tool-host/fs.ts`: the recorder call of §3 inside `run`, the structural prepare and execute, and the optional recorder port in `NodeFsCapabilityConfig`. A new host module beside `session-output-store.ts` owns the store; it never imports from `packages/core` anything it did not already.
- `apps/cli/src/chat/chat-mode.ts`: the one branch of §5, and `noteWrite` already runs for every approved `fs_write` (§9).
- The card: a structural call reuses the existing card and inspection machinery. `delete_file` shows the file as an all-removed diff with its size and line count (over the diff limit, counts only; the existing locks still apply), `move_file` shows two rows, `From` and `To` (the surface language's glyph table has no arrow), and the size, `make_directory` the path; each carries one row, `Undo: covered` or `Undo: not covered (<reason>)` (reasons in words: `file over 8 MiB`, `undo is off`, `undo store full`, `undo store unavailable`), and the closed why-asked row (§5). The `Undo:` row is the host's, from the typed `coverage`, never from anything the model wrote.

### 5. The approval rule, and the change it makes to ADR-0130

| Mode | `write_file`, `edit_file` | `make_directory`, `move_file`, `delete_file` |
|---|---|---|
| `ask` | a card (unchanged) | a card (`delete_file`: Once only, no session answer, OD-U6-10) |
| `plan` | not offered; refused with the fixed mode text (unchanged) | not offered; refused the same way |
| `accept-edits` | no card (unchanged) | **no card while the call is `covered`; a card, naming the reason, when it is not** |
| `auto` | no card (unchanged) | the same as `accept-edits` |
| no one to ask | not offered (unchanged) | not offered |

A protected target and a delivered saved result keep asking in every mode, as before; so does a call that names an instruction file (the write floor of ADR-0151 runs before this rule, for the source and the destination alike, covered or not).

**The why-asked code in `ask`.** In `ask` every structural call asks, whether or not undo covers it, so its card's `Asked because:` row is `mode_ask` (`ask mode asks before every action`); `undo_uncovered` is produced only in `accept-edits` and `auto`, where an uncovered call would otherwise have run without a card. The card's `Undo:` row still says `Undo: covered` or `Undo: not covered (<reason>)` in every mode.

This is a **change to ADR-0130**, stated so nobody finds it later. §3 of that ADR says `accept-edits` "accepts file *edits*, and nothing else"; classing the three tools as `fs_write` would have approved them cardlessly by accident, because the hook branches on the action class. This ADR makes it a decision: for those two modes only, a structural operation counts as an edit **while undo covers it**, and the hook decides on the typed `coverage` of the prepared call (§4), which the host fs capability sets and the model cannot influence (floor S9: the model never supplies a risk label used as a decision input). **Cardless-when-covered is the maintainer's ruling (D99, 2026-11-29, in the second batch of rulings): `make_directory`, `move_file` and `delete_file` are cardless in `accept-edits` and `auto` only when the undo store covers the operation; an uncovered call (a file over 8 MiB, the store full, undo off or unavailable) shows the card with the closed why-asked code `undo_uncovered` (`undo cannot cover this · asks every time`, a row of the why-asked table of [command-permissions.md](../reference/cli/command-permissions.md)), never cacheable; in `ask` they ask (with the code `mode_ask`, see below), in `plan` they are refused.** The MVP-5 plan, the `fs_write` row of ADR-0154's matrix and the permissions reference are to carry the same condition (an obligation on landing). Two consequences follow. **Autonomy follows reversibility**: with `[undo].enabled = false`, or for a file over 8 MiB, or with the store full, deleting and moving ask even in `auto`. And the `/mode` effect text changes (final copy fixed by the unit within the popup's row budget; when ADR-0156's **replaced** `auto` sentence is active and the two do not fit together, the confinement sentence takes the row and the undo clause lives in the `/undo` popup and the `/context` report, where the scope line is always shown; open decision OD-U6-17): `accept-edits` reads `Workspace edits, moves and deletes apply without asking (/undo reverts them); commands, network and OS actions still ask, and protected paths stay refused.`; `auto` keeps the base sentence that [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §6 sets, naming moves and deletes among the actions that run unasked and carrying the clause `/undo reverts file-tool changes, not commands`; both gain `Undo is off or full: moves and deletes still ask.` while that is true.

**What is superseded in ADR-0130, and what is not.** The last alternative of ADR-0130 ("Auto-approve edits everywhere, with undo. Rejected for this milestone … the project keeps a previewed consent for writes until an undo mechanism exists") gave a condition for revisiting the question. This ADR meets the condition for the file tools and so **supersedes that rationale**: the absence of an undo mechanism is no longer a reason to refuse. It does **not** supersede the decision. `ask` stays the default and keeps a card for every write and every structural operation; no mode's meaning changes for `write_file` and `edit_file`; and any future move of a card off the default path is a separate decision with its own ADR, which would have to rest on a measured basis, not on this one.

### 6. `/undo`

**A chat-only flow popup** ([ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) class: it changes files, so it has the three steps **Check · Confirm · Done** and a persistent Done step), in the chat and the chat the Home hosts, not on the bare Home (it needs a live session). It opens only at an idle prompt with no turn running and no card or sheet open (a refused open is one notification). On a plain, `--json` or one-shot chat it says `Undo is not available in this chat.` The drawings below are drawings, not screenshots, at 68 columns (the popup's width at 80×24); the surface language ([surface-language.md](../reference/cli/surface-language.md)) governs the glyphs, the legend grammar and the way back.

```text
── /undo ──────────────────────────────── from chat · step 1 of 3 ──
 ◉ Check ╌╌ ○ Confirm ╌╌ ○ Done

 Undo covers edits and file operations by the agent's file tools,
 not files changed by commands.

    #3  14:21  2 files   1 edited · 1 new      add retry to client
  › #2  14:12  1 file    1 edited              fix the flaky test
    #1  14:05  3 files   2 new · 1 deleted     scaffold the module

 Reverts turns 2 to 3 · 3 files · copies kept until 2026-12-13

 ↑/↓ select · Enter review · Esc close
────────────────────────────────────────────────────────────────────
```

```text
── /undo ──────────────────────────────── from chat · step 2 of 3 ──
 ✓ Check ╌╌ ◉ Confirm ╌╌ ○ Done

 Revert turns 2 to 3 · 3 files change · 1 stays as it is
   restore  src/client.ts                edited in #3
   delete   src/retry.ts                 created in #2
   restore  src/old.ts                   deleted in #2
   keep     README.md                    changed since

 Nothing changes until you confirm. A kept file is not touched.
 Undo covers edits and file operations by the agent's file tools,
 not files changed by commands.

 [Ctrl+Y] Revert 3 files · Esc back
────────────────────────────────────────────────────────────────────
```

```text
── /undo ──────────────────────────────── from chat · step 3 of 3 ──
 ✓ Check ╌╌ ✓ Confirm ╌╌ ◉ Done

 Reverted 3 files · 1 kept
   ✓ restored   src/client.ts
   ✓ deleted    src/retry.ts
   ✓ restored   src/old.ts     default permissions (was 0755)
   ⊘ kept       README.md      changed since

 The agent is told in your next message.

 › Close

 Enter close · Esc close
────────────────────────────────────────────────────────────────────
```

- **Check** (read-only) lists the turns that have at least one live entry, newest first: `#u`, the time, a file count, the operations, and the first words of the user's prompt **when the live transcript holds the mapping** (kept in memory only, never stored; scrubbed; after a resume the label is the time alone). A turn whose pre-images were released shows dim as `no longer undoable (size)` and cannot be selected. The row under the list states the effect of the highlighted row before anything is done: choosing turn `k` reverts `k` **and every later turn**, because an earlier turn's pre-image is the state *before* the later ones and cannot be applied around them. The empty state is the scope sentence and `No file changes by the agent's tools in this session yet.` An index that cannot be read says `The undo record for this session cannot be read.` and offers nothing.
- **Confirm** (read-only, `Esc` cancels the hashing) shows one row per file with its predicted action (`restore`, `delete`, `move back`, `remove folder`, `keep`) and the reason for a `keep`. The confirmation uses the flow class's existing chord and guard (`Ctrl+Y`, the measured frame, the lock and the dwell of the flows), not new constants.
- **Done** is the persistent result, one row per file with the glyph and word of the surface language (`✓ restored`, `✓ deleted`, `✓ moved back`, `⊘ kept`, `✗ failed`), a restored deleted file saying `default permissions` and, when the recorded mode differed, `(was 0755)`. Every path is drawn through the popups' one scrub (invisible characters as `<U+XXXX>`, key tokens made inert, floor S14), because a file name is repository text. The apply step is not cancellable once started (a half-reverted set is worse than a finished one) and is bounded by the caps; progress, if shown, repaints at most once a second.
- No new popup keys, glyphs or colours; no row repaints on a timer; the surface matrix gains the three steps in alternate and inline screens at 80×24 and 100×30, and the below-floor notice applies.

### 7. The revert: conflict rule, algorithm, and telling the model

**The conflict rule (S13).** A file is restored only if it **still equals the state the agent left**. Entries of the selected turns are applied in **descending `n`**, and for each file the three outcomes are decided by comparing the file's current sha-256 with the entry:

| Operation | Acts when | Action | Otherwise |
|---|---|---|---|
| `write` (overwrite, append, edit) | current == `post.sha256` | restore `pre` through the native write path | current == `pre.sha256`: `not applied` (nothing to do); anything else: **kept**, `changed since`; missing: kept, `gone now` |
| `create` | current == `post.sha256` | delete the file, then each directory in `dirs` that is empty (`rmdir`, never recursive) | missing: nothing to do, recorded as kept with `already gone`; anything else: kept, `changed since` |
| `delete` | the path is vacant | recreate the exact bytes through the new-file native stage, verify the digest | occupied: kept, `exists now` |
| `move` | `to` holds `post.sha256` and `from` is vacant | move back (link, then unlink) | otherwise kept |
| `mkdir` | the directory exists and is empty | `rmdir` | not empty: kept, `not empty`; missing: nothing to do, recorded as kept with `already gone` |

After a **kept** entry, every older entry of the same path in this revert is kept as well (`later change kept`): applying an older pre-image around a change we refused to undo would resurrect a state that never coexisted with it. Entries of different paths are independent. Closed `KeptWhy` words: `changed since`, `gone now`, `exists now`, `not empty`, `not applied`, `later change kept`, `copy missing`, `copy damaged` (a `<n>.pre` whose digest no longer matches its line), `already gone`, `released`, `outside scope now`, `in use`, `unreadable now`, `failed`.

Algorithm: (1) parse and validate the whole index; any invalid line fails closed; (2) group by `u`, drop `void` and already-`undone` entries; (3) Check lists turns; (4) Confirm computes the plan above by hashing current files (streamed, at most the pre-image caps in total); (5) on `Ctrl+Y`, append `revert`, **recompute the plan against the files as they are now**, then apply each entry in descending `n`, re-checking the entry's condition immediately before acting and appending `undone` after it; (6) emit `session:undo_applied`, record the write mark (§9), queue the note below, show Done. Re-running after a crash is safe: entries with an `undone` line are skipped and the rest are re-classified by hash. A revert is **not itself undoable** and there is no redo (its own writes bypass the recorder); the model can make the change again.

**Every restore passes the same gates as a write.** Each path from the index is re-admitted through the current session's scope tier, roots, protected-path, sensitive-read and invocation-policy checks, as `prepareWrite` admits a model's path; one that is outside now is kept as `outside scope now`. A forged or damaged index therefore cannot aim a restore at a file the session could not write (threat T3 below). An overwrite is published by the native stage with the current bytes as `before`, so that stage re-proves the exact bytes at publication and **refuses** if the file changed since the hash; an `unlink` or a move back has no such proof and compares the identity (`dev`, `ino`) and the digest of the open file immediately before acting. The remaining window is the one [ADR-0105](0105-filesystem-roots-are-invocation-grants-not-project-authority.md) already accepts for cooperating processes: a hostile process of the same user swapping a file in that window is not defended.

**Metadata on restore.** An overwrite keeps the current file's owner, group, mode, ACL, extended attributes and quarantine marks because the native adapter does ([ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md)); they are the original's, since the agent's own write preserved them. A **recreated deleted file** takes the OS-derived creation profile, not the original's: its mode is not re-applied (the adapter's rule is to publish a profile, never to normalise), and Done says `default permissions`, with the recorded mode when it differed. A moved file keeps everything, because a move keeps the inode.

**Telling the model.** After a revert the model's history still says it wrote files it no longer has. The next user message carries one **host-authored, closed-vocabulary note** as a projection (the carrier, the once-per-turn capture and the rule that it is never persisted as transcript text are ADR-0149 (labelled context region)'s; this ADR owns the text and the trigger):

`Host notice · undo. The user reverted the file changes your file tools made in the latest 2 turns that changed files: 3 files restored or deleted, 1 kept because it had changed since. Files on disk may differ from what you last read or wrote; read a file again before editing it. Paths: src/client.ts, src/retry.ts, src/old.ts. Kept: README.md.`

Paths are included only when they match `[A-Za-z0-9._/+@~-]{1,80}` (no spaces, so a file name cannot form a sentence), at most 8 are listed in all (the restored and the kept lists share the bound), and each is at most 80 characters; any other path is counted as `1 path withheld`. The count of files and the word `kept` are the whole of the rest. **The whole note is at most 1,200 characters**, the limit ADR-0149 sets for a host notice: the fixed text, the counts and eight paths of 80 characters fit, and the unit pins the length of the worst case in a test. The note is queued in memory and, because a process can end before the next message, the `told` line is written only after delivery: on a resume, a `revert` with no `told` queues it again. `session:undo_applied` carries `{ turn, files, restored, deleted, skipped }` (the oldest reverted `u`, the entries considered, the entries restored or moved back or recreated, the files and folders removed, the entries kept; a removed folder adds to `deleted` and not to `files`, so the three counts need not sum to `files`); it is emitted by the host through the session's event path so its sequence number stays monotonic, is a lenient session event, content-free, a no-op for the persister, with a row in the event reference. **The UI word is `kept` and the event field is `skipped`**: the screen says what happens to a file, the event counts what was not acted on, and neither carries a file name.

### 8. Where else this reaches

- **No database change.** No table, no migration, no `session_messages` row; pre-images, paths and the index live only under `~/.relavium/undo-v1`. `history.db`, `agent_snapshot` and the session export carry nothing from it (floor S6), and a test greps the three for a planted pre-image marker.
- **Config.** `[undo]` in the **global** config only: `enabled` (true), `retention_days` (14; 1 to 90), `max_session_mb` (256; 16 to 2,048 and at most `max_store_mb`), `max_store_mb` (1,024; 64 to 16,384), the ranges of [config-spec.md](../reference/contracts/config-spec.md); a repository layer that sets any of them fails strict config (floor S8: a file in the repository cannot widen what is kept or turn it off for the operator).
- **Native adapter and Windows.** Restores use the native stage on every platform the adapter supports. On Windows: paths are compared with the project's folding rules; the hard-link move needs a volume or file system with hard links (NTFS has them; some Windows volumes and some network shares do not), and on one without them `move_file` refuses with a reason, recoverably, while `delete_file` and the rest work; a file open elsewhere makes an `unlink` fail and the entry is kept as `in use`; directory `fsync` does not exist, so the order of §3 holds for the file and the line and the directory step is skipped; the owner probe is the same `process.kill(pid, 0)` the output store uses. Windows runbook rows (a write, a delete and a revert on a real terminal, the `in use` case, and the scope sentence on screen) are added to the Windows evidence runbook with the unit.

### 9. Interaction with the write marks and the grants

Every approved `fs_write`, a structural tool included, is a write for [ADR-0138](0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md): it records the project mark and, in the session, suspends the verify-kind grant of ADR-0154 (the kind grant: it advances the same write epoch) and outdates remembered grants. **A covered write does not lift this, and a revert is a write too.** The reason is the one ADR-0138 gives: a changed file can change what an approved command does (`package.json`'s `test` script, a moved script), and undo reverses the content **after the fact**, not the command that ran between the write and the revert. A revert changes files the same way, so it records the mark, and advances the epoch, once if it changed anything. This keeps the rule of ADR-0154 simple (any approved write suspends); if measurement shows it makes the kind grant ineffective off confinement, the lever is the open decision OD-A (a verify-after-edit setting), not an undo exemption. With OS confinement active ([ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md)) the commands in question run unasked inside it, and the suspension matters only for the cases that still ask.

### 10. Performance, threats, and the tests that pin them

**Budgets** (targets, verified by the unit's harness, a miss is a unit blocker): capture at most 5 ms p95 per write of 1 MiB or less; opening `/undo` reads the index only, at most 50 ms for 500 entries (parsed once per session instance and cached); the Confirm hashing is streamed and cancellable; the sweep at most 100 ms per start and never before first paint; nothing runs on a render path and no repaint source exceeds 1 Hz.

| # | Threat | Handling | Residual |
|---|---|---|---|
| T1 | A prompt-injected or mistaken delete or move | `ask` shows a card; the cardless modes require coverage; files only, no overwrite, protected and sensitive paths refused | `/undo` is after the fact, and a deleted secret file is out of reach of the tools anyway |
| T2 | The model or the repository reads, edits or plants a pre-image | `.relavium` is refused by every file tool; the store is outside the repository | a command of the same user can; closed for a confined command by ADR-0156 |
| T3 | A forged index aims a restore at an arbitrary path | every path is re-admitted through the session's floors; the pre-image digest is verified before use | the same user can already write what the session can write |
| T4 | A link swapped between capture and publication | capture reads the prepared canonical target; publication and restore are no-follow and re-prove identity | the hostile same-user race of ADR-0105 |
| T5 | Disk exhaustion by a loop of large writes | per-file, per-session and store caps; the oldest turns are released first | a full disk outside the store is the operating system's |
| T6 | Secrets at rest in pre-images | owner-only modes, 14-day retention, off switch, no telemetry, never in `history.db` or exports | unencrypted on disk, like `history.db` |
| T7 | Two processes on one session | live-owner refusal; dead-owner takeover; no shared writer | an owner that cannot be probed makes undo unavailable, visibly |
| T8 | Injection through a path in the undo note | the narrow character set, a count, no spaces | a hyphenated file name is still a readable word |
| T9 | A revert overwriting the person's later edit | the conflict rule, the native stage's byte proof, the second recompute before applying | a delete or a move back has only the identity-and-digest check |
| T10 | The scope read as wider than it is | the one sentence, word for word, in the popup and the first-change notice, its short clauses in the mode text, never softened | people may still assume it; the sentence is the whole defence |

**Pins** (the unit's tests; each regression test is mutation-checked): a crash injected at each of the four windows of §3; `before.digest` equals the pre-image digest; a pre-image write failure leaves the target untouched; a covered structural call whose capture fails is not applied; the matrix of §5 for every mode and for covered and uncovered calls, including a card in `auto` for an uncovered `delete_file` and the code `mode_ask` (never `undo_uncovered`) on every card in `ask`; the three-outcome table and the `later change kept` rule on a three-turn fixture with an external edit between two turns; a revert re-run after a crash; the caps and `release` behaviour; the sweep never removes a live or unknown owner and stops at its budget; the store refuses a link, a wrong owner or a loose mode; restoring through the native stage keeps an ACL and an extended attribute on macOS and a mode and owner on Linux (the existing probe pattern); no pre-image text in `history.db`, `agent_snapshot` or an export; the model-facing note contains no path outside the character set, lists at most 8 paths of at most 80 characters, and is at most 1,200 characters in the worst case; `/undo` frames at 80×24 and 100×30 in alternate and inline screens with and without colour; the scope sentence on screen in the popup and the first-change notice, and the short clauses in the mode text; the registry, palette and help pins for a new chat-only flow command; the wiring test at the chat surface; and the Windows rows.

### Alternatives considered

- **Use the repository's version control (stash, commit, a private ref).** Rejected: not every project is a repository; a stash or commit changes the person's index, history and reflog and runs hooks (the file floor refuses writes under `.git` because of hook execution); untracked and ignored files are missed; and it makes undo depend on state the product does not own.
- **A full workspace snapshot per turn (a copy or a clone).** Rejected: cost grows with the workspace (installed dependencies), there is no per-file conflict test, and restoring a snapshot erases the person's own edits made during the session, which is the failure S13 exists to prevent.
- **Reverse patches instead of whole pre-images.** Rejected for MVP-5: smaller on disk, but a hunk that no longer applies is a partial restore nobody can reason about; whole pre-images with a hash condition are all-or-nothing per file. Compression of pre-images is a possible later saving (open decision OD-U6-5).
- **Asking the model to undo its own changes.** Rejected: not deterministic, costs a turn and cannot restore a deleted file it no longer has.
- **Record changes made by commands too** (before and after listings, or watching the tree). Rejected for MVP-5: it needs either OS-level observation or a pre-command snapshot of an unknown set of files; the honest scope sentence is the cheaper and truer choice, and OS confinement ([ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md)) bounds what a command can reach instead.
- **Make `/undo` conversation rewind as well.** Rejected: rewinding the conversation is a different, planned feature; this undo changes files and tells the model, and never edits the transcript.
- **No structural tools; leave `rm`, `mv`, `mkdir` as commands.** Rejected: they are the commands people most want covered, and a command's effect cannot be captured. Giving the model a covered way, and a description that prefers it, is the only way those operations become reversible.

## Consequences

### Positive

- A person who runs `auto` can take back a turn, or three, with one flow, and the conflict rule means doing so cannot destroy their own later work.
- `accept-edits` and `auto` keep their cardless edits and gain cardless moves and deletes **only where they are reversible**, so the mode names stay true.
- The mechanism is local, private, bounded and content-free where the product is content-free: no new table, no dependency, no native code, no network.
- The restore uses the one write path that preserves metadata and proves bytes, so undo is not a second way to lose an ACL.

### Negative

- **It does not cover commands**, which are where most surprising changes come from. The scope sentence says so everywhere, and OS confinement (ADR-0156) narrows what a command can reach; neither restores a file a command changed.
- **Pre-images are file contents at rest** under the operator home for 14 days. The posture matches `history.db`, the controls are retention, owner-only modes and an off switch, and the risk is real for a file that embeds a secret.
- **Reverting turn `k` reverts every later turn.** It is simple and correct and sometimes more than a person wants; per-file selection is not in this ADR.
- **A restored deleted file loses its original permissions and extended metadata**, and Done says so. Re-applying a recorded mode would be a metadata write outside the adapter's contract (open decision OD-U6-3).
- **A `delete_file` or a `move_file` of a file over 8 MiB, or with the store full, asks even in `auto`**, which will surprise someone with a large file. The card says why.
- **A write suspends the verify-kind grant and outdates remembered grants even when it is undoable** (§9), which can make verify-after-edit loops ask more than people hope; OD-A and OS confinement are the levers.
- **More surface to maintain**: three tools and their pins, a store and its sweep, a flow popup, an event and a Windows evidence set.

### Open decisions (proposed, with the unit that settles them)

- **OD-U6-1.** Capture for workflow runs and one-shot runs is off in MVP-5 because they have no `/undo`; whether a later `relavium undo` subcommand should exist is not decided here.
- **OD-U6-2.** Cross-session undo (`/undo` in a new chat reaching an older session's store) is not offered; resuming that session reaches it.
- **OD-U6-3.** Re-applying the recorded mode of a restored deleted file through the adapter once its contract has a profile for it.
- **OD-U6-4.** A "forget undo data" action (the popup's own, or a subcommand) beyond retention and `enabled = false`.
- **OD-U6-5.** Compression of pre-images with the platform's built-in zlib (no dependency) if the 256 MiB cap proves tight.
- **OD-U6-6.** Whether a revert's native stage needs an effect-journal row ([ADR-0125](0125-file-writes-preserve-security-metadata-through-a-native-host-adapter.md) journals every built-in `write_file`; a user-started revert is not a model call). Recommended: no (a revert is user-initiated, idempotent by its hash conditions and records every outcome in its own `undone` lines); to be fixed by the unit's design review with the journal's owner.
- **OD-U6-7.** Byte-exact restore of a deleted file that is not valid UTF-8. **Settled in the unit's design** (§4: a bytes-level snapshot for delete and move; the new-file native stage takes bytes); the unit's spike confirms it, or such a file becomes `not covered` and asks.
- **OD-U6-8.** `fsync` strength: plain `fsync`, not `F_FULLFSYNC` on macOS (durable against a process crash, weaker against power loss), said plainly; the unit's spike measures the cost of the stronger call.
- **OD-U6-9.** `link` then `unlink` against `rename` for `move_file` (the hard-link form refuses to replace an existing name on every platform; a crash between the two leaves two names for one inode, which a revert classifies as applied); the security sitting rules.
- **OD-U6-10.** `delete_file` is Once only in `ask` (no session-wide grant for deletes).
- **OD-U6-16.** The first-change transcript notice (§1) is kept; dropping it leaves the scope line on the first covered tool row alone.
- **OD-U6-17.** How the undo clause and ADR-0156's replaced `auto` sentence share the `/mode` row budget (§5): proposed, the confinement sentence wins the row when both do not fit.
- **OD-A** (from the MVP-5 plan): a verify-after-edit setting, if the suspension rule of §9 proves too strong.

### Landing

Built in MVP-5 unit 6 ([unit-6-undo.md](../roadmap/phases/mvp-5/unit-6-undo.md)), after the auto flow of unit 2 and before OS confinement (unit 8), the input unit (unit 7) and the reviewer (unit 9); one increment, one review cycle, a separate security sitting. The reference pages that gain `Proposed — MVP-5` sections when this ADR is accepted are the built-in tools, tool registry, agent session, SSE event, config, chat session, commands, command permissions and surface language references and the security review standard; none is edited by this ADR.
