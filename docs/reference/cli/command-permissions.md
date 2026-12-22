# Command permissions

> Last updated: 2026-12-22

`auto` requires the current [risk acceptance](#the-acceptance). Use the [mode matrix](#the-auto-column-after-unit-9)
and [hard-stop table](#the-hard-stops) for current behavior.

## Permissions overview

Open `/permissions` on Home or between chat turns. You can also choose
**Permissions** in [Settings](settings.md) or **Models & mode**. Use the
arrows and `Enter` to inspect a category. Press `Esc` to go back.

| Scope | What you can inspect or change |
|---|---|
| This chat | **Commands and tools** shows exact command approvals, the verify kind, other tool approvals, confinement and reviewer status. **Recent decisions** (`r`) shows up to 20 decisions, newest first. This history is read-only. Home omits both rows. |
| This project | Open [Web access](chat-session.md#interactive-web-access) with `w` or [MCP servers](#mcp-attachment-withdrawal--mvp-9) with `m` when available. **Repository commands** shows the read-only allowlist. A listing alone grants no permission. |
| This device | **Auto and command isolation** opens [Auto & safeguards](settings.md#auto--safeguards). Review [Local program approvals](mcp-management.md#local-program-approvals) separately. **Instructions and skills** opens [Context & memory](settings.md#context--memory). |

**Reload local status** checks local records without reconnecting. If a
category says **Cannot verify**, its permissions are unknown. See
[confinement availability](#confinement-availability) for isolation checks.

### Refresh tools

In an eligible idle chat, choose **Refresh tools** or press `t`. Review
the effect and press `Enter` to reconnect approved tools. This keeps the
provider, model, effort and mode. Session approvals can end. Saved
permissions remain. In Plan, switch to Ask first. New device domains for
[authored HTTP](chat-session.md#global-http-allowance) require a restart.

### Session approvals

On a command card, `Ctrl+Y` allows one call and `Ctrl+N` denies it.
Where offered, press `Ctrl+G` for **Review access for this chat**. Check
whether the approval covers this exact command or verify commands. Only
plain `Enter` confirms the scope after the wait. Any other key cancels
that question. Stopping the turn also denies a pending command.

To withdraw an approval, open **Commands and tools** and press `Enter`
on the approval. For long commands the review shows the beginning,
the end and the count of omitted characters. The action still targets
the exact selected approval. Read the review, press `d` or `Delete`, then
wait for the prompt and press `Enter` to confirm. Press `Esc` to keep
the approval. If the confirmation expires, start again with `d`. If
the approval changed, review it again. Other approvals and Auto rules
still apply. Withdrawal governs future calls. Commands have no general undo.

### When commands and attached tools pause

In interactive chat, the built-in agent gets guidance to prefer a direct
command for an equivalent service operation when both routes are available
and you have made no choice.
The preference grants no access. A denial can leave the model free to
explain what happened or use a separately permitted reader.

If the model has been offered both commands and attached MCP tools
during the request, a refusal or uncertain result on either route
pauses both before another review or call, even in the same reply.
This includes a timeout, a failed start, a nonzero or unknown exit,
and an MCP error. Even an unrelated command can pause. With only one
route, ordinary recovery continues until the other becomes available.
A declined or withdrawn built-in Web request blocks either route even
when only one is available.

Check what happened, then send a new instruction. You can deliberately
send waiting text after the pause. Automatic delivery, a question
answer, an attachment alone or a model change leaves the pause in
place. Commands you type with `!` are independent. A new request still
needs its own permissions. See [ADR-0247](../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md).

## Legacy grant cleanup

MVP-5 Unit 9 retired the Remember answer in every mode. New chats ignore the
legacy grant file and its key when deciding a command. The terminal commands
`relavium permissions list`, `relavium permissions revoke <number>`, and
`relavium permissions revoke --all` remain available for housekeeping.
A number selects one record for the current project. **`--all` affects
every project** in this operator home. The CLI tries to remove the
verification key separately. Neither form changes current tool, Web
or MCP access. See [cleanup results](commands.md#relavium-permissions).

The following grant-store, card and popup examples up to the
[Unit 9 policy](#auto-acts-on-its-own--mvp-5-unit-9) preserve historical
behavior. Use the [Permissions overview](#permissions-overview) for current navigation.

- **Historical scope**: MVP-4 introduced the grant store and the *This session* and *Remember* card answers. MVP-11 moved `/permissions` to a popup in chat and Home. Unit 9 retired Remember and retained the store and its shell commands for cleanup.
- **Surface**: CLI (`relavium permissions`, the chat's command card, `!`)
- **Scope**: A person's "Remember this command" answers, kept on one machine. Not the `[chat]` allowlist (config), not a workflow's allowlist, not MCP consent.
- **Related**: [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md), [ADR-0006](../../decisions/0006-os-keychain-for-api-keys.md), [commands.md](commands.md), [chat-session.md](chat-session.md), [keychain-and-secrets.md](../desktop/keychain-and-secrets.md), [mcp-integration.md](../shared-core/mcp-integration.md#the-grant-store), [security-review.md](../../standards/security-review.md#sandbox-and-tool-policy-run_command-node-tools-secret-inputs)

A **remembered grant** marks one exact command — an exact argv under one project root — as
*pre-approved* on this machine. It exists because the alternative, listing every command in a repository
file, authorizes every future clone. Pre-approval matters only to the mode table in
[chat-session.md](chat-session.md#chat-modes--per-tool-approval-25e-adr-0057): `auto` runs a remembered
command without a card, until a file write has been applied in this project after the grant was made (then it asks, in this chat and
in every later one, until the grant is renewed: [the write marks](#the-write-marks)), while `ask` and
`accept-edits` still show one, because a grant removes the *unknown*, not the person's per-call consent (a *Remember* also approves the
command for the chat it is made in, so that chat does not ask about it again; a later chat does, in `ask` and `accept-edits`, and in `auto` runs it
unasked while the grant is fresh). A
repository's own `[chat]` allowlist is not a pre-approval in `auto`: it is a file the person did not write, and the
command card says so in its standing row. *Remember* is offered for a listed command too, because the grant is the person's own word. This page is the canonical home for the store's format,
bounds and commands; the decision and its reasoning are
[ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2, and the card
that offers *Remember* is [the command card](#the-command-card) below.

## What a grant is, and is not

- **Exact.** A grant matches one argv. One keyed digest covers the whole argv with every element
  length-prefixed, so `npm test` never authorizes `npm test -- --exec=…`, and `["cat","a b"]` is a different
  command from `["cat","a","b"]`.
- **Root-scoped.** The root is the directory holding the nearest `.relavium/`, else the working
  directory, resolved to its real path (`realpath.native`, so case-insensitive spellings share one root) —
  so two paths to one tree share grants and a fresh clone elsewhere shares none. The chat and
  `relavium permissions` derive it with the same function, so a grant made in one is the grant the other
  lists.
- **Not bound to the working directory or the environment.** The root is what a grant keys on; the host pins the directory a
  command runs in and the model cannot choose it, so the card's `Runs in` row is information and not part of the grant
  ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §2 decides this). The one place the
  directory still matters: in `auto` a grant does not skip the card for a command whose arguments name a protected path from where
  the chat runs (`cat id_rsa` started inside `~/.ssh`).
- **Not a runtime guarantee.** A grant binds the argv, not what the program reads: `npm test` keeps being
  approved after `package.json`'s `test` script changes. ADR-0118 §2 records this as a decision, not a
  deferral.
- **Never the command.** The file holds keyed digests, so it cannot leak a credential typed in an argument
  and `relavium permissions list` has no command to print.

## The store

`~/.relavium/command-grants.ndjson`, mode `0600` in the `0700` directory, one JSON object per line,
**append-only with tombstones** — never rewritten, because an interrupted rewrite loses grants and losing a
*revocation* is the failure that matters. Remember, fresh grant checks and whole-store reset share the
[permission claim](../../decisions/0160-native-file-publication-suspends-remembered-commands.md). The path is read and written as a **regular
file only**: a symlink there is refused on every platform (an `lstat`), the open does not follow one and does
not block (`O_NOFOLLOW` and `O_NONBLOCK`, on the platforms that have them), and the descriptor is checked, so a
FIFO, a device or a directory reads as unreadable and a path swapped for a link or a FIFO between the read and
the write is neither written through nor waited on. The mode is set when the file is created and healed on
every write.

| Line | Shape |
|------|-------|
| grant | `{"v":1,"id":"<uuid>","root":"<hex64>","grant":"<hex64>","program":"<name>","args":<n>,"at":"<ISO-8601>","mac":"<hex64>"}` (`program` omitted when it could not be named) |
| revocation | `{"v":1,"revoked":"<id>","at":"<ISO-8601>"}` |

- `root` is HMAC-SHA256 over a version tag and the canonical root. `grant` is HMAC-SHA256 over a version tag,
  the `root` digest, a four-byte big-endian argument count and then **each element length-prefixed** (four
  bytes, big-endian), with NUL separators between the parts. Binding the root digest means a record copied among
  another root's lines never validates. Comparison is constant-time.
- `mac` is HMAC-SHA256 under the same key over a version tag and every other field (`id`, `root`, `grant`,
  `program`, `args`, `at`), NUL-joined. A record that was minted without the key, relabelled, or **copied
  under a new `id`** fails it and is ignored (reported once, without making the store unreadable).
- `at` must match `YYYY-MM-DDTHH:MM:SS[.fraction]Z`; any other value makes the line invalid, so a hand-edited
  time cannot carry a newline or an escape into a listing. `args` is an integer from 0 to 100,000 and `id` is
  1 to 64 of `[0-9A-Za-z-]`.
- `program` is the label `relavium permissions list` shows. It is kept only when `argv[0]`, taken whole, is
  a bare name (`^[A-Za-z0-9._+-]{1,64}$`) that resolves through the `PATH` to an executable when the grant
  is written; anything else — a path, a command line, an assignment such as `PGPASSWORD=…` — is
  `(unnamed program)`. A free-text `argv[0]` can itself be a credential, so no part of it is kept.
- The **digest key** is 32 random bytes from `node:crypto`, generated on the first *write* (after the file was
  read, so an unreadable file never leaves a key behind) and kept in the OS keychain under the account
  `relavium-internal:command-grants-digest-key`, beside the provider keys. A read never generates it. It never
  enters a file, a log or an event. An entry shorter than 32 bytes is not a key (it reads as unusable, and
  nothing is regenerated over it); `relavium permissions revoke --all` clears it. A running chat holds the key it
  read for matching, and reads the keychain afresh for every *Remember*: another process may have cleared the key (`revoke --all`) since,
  and a grant signed with the cached key would be reported as remembered and never match again.

**Folding.** A reader folds the whole file. A revocation names a grant `id` and holds **wherever it sits in
the file**, so a replayed or reordered grant line stays revoked. Two live records for one argv (two
processes that remembered it at the same moment) are **one** grant: `list` shows it once and `revoke`
withdraws both. The first record with an `id` wins. **A line that is not exactly a grant or a revocation —
it does not parse, has an extra or mistyped field, or an `id`, `program` or time of the wrong shape — makes
the whole store read as "no grants"** for that invocation: never skip the line, because a truncated line may
be a tombstone and skipping it would resurrect a revoked grant. The failure is reported once, with its
recovery. Each *different* failure is reported once.

**What the store defends against, and what it does not.** Forging, relabelling or minting a grant needs the
keychain key. A torn write, a replayed grant line and a reordered tombstone cannot bring a revoked grant
back. It does **not** defend against a process running as the same OS user: that process can delete a
*revocation* line (tombstones are not authenticated) and so bring its grant back, can restore an older copy of
the file, and can read the keychain key. `revoke --all` deletes the key as well as the file, so a restored
older copy stops validating once a new key is generated; deleting a grant line or the whole file only
removes trust.

### Bounds

| Bound | Value | Applied |
|-------|-------|---------|
| live grants per root | 64 | on write (the 65th is refused) and on read (a file with more reads as "no grants") |
| live grants in total | 1,024 | on write and on read |
| lines (blank lines are free; tombstones count) | 8,192 | on read; on write a grant needs two free lines, so one is always left for its tombstone |
| file size | 2 MiB | on read; on write a grant needs 1,024 bytes for its record and 256 for its tombstone |

A write that would pass a bound is refused and *Remember* is not offered. A `revoke <number>` is a tombstone
per record of the grant (one, or two when a grant has a twin) and is refused (`full`) when those lines or
256 bytes each would pass the line or size bound, rather than pushing the file past it, where every grant would
read as "no grants". Revoking a grant frees a per-root or total slot but never a line, so a store at the
line or size bound is recovered by `relavium permissions revoke --all`.

### When the store cannot answer

| Condition | Matching | Remember | `permissions list` | `permissions revoke <number>` | `permissions revoke --all` |
|-----------|----------|----------|--------------------|-------------------------------|----------------------------|
| keychain locked, denied, or holding an unusable entry | nothing matches | not offered | exit 2, names the keychain | exit 2, names the keychain | **works**; the key is not cleared (the failure is ignored) |
| no key generated yet (no grant was ever made) | nothing matches | offered; the first write generates the key | empty list, exit 0 | exit 2, no such grant | reports nothing to remove |
| file unparseable, a symlink or other non-regular file, or over a bound | nothing matches | not offered | exit 2 (`config_error`), names the file | same | **works** for a file, FIFO or symlink; a directory at the path is exit 1 (remove it by hand) |
| the file or its directory cannot be inspected (a permission) | nothing matches | not offered | exit 2 (`config_error`) | exit 2 | exit 1 (`storage_unavailable`): it tries to remove the file and reports a failure, never "nothing to remove" |
| the file cannot be written (a best-effort check in advance; the write re-checks) | unchanged | not offered | unchanged | exit 1 (`storage_unavailable`) | **works** if its directory can be written (removing a file needs the directory, not the file) |
| the directory cannot be written but the file can | list remains available | depends on whether the checked writer claim can open | unchanged | a single revoke can append to the file | exit 1 (`storage_unavailable`) if permission state remains |
| a native publication record is active for this project, or is unkeyed | affected remembered grants ask | withheld | unchanged | unchanged | exit 1 (`storage_unavailable`) while a readable record has an active owner |
| a revoke would pass the line or size bound | unchanged | not offered | unchanged | exit 2 (`config_error`), names `revoke --all` | **works** |

## The write marks

[ADR-0138](../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md). A remembered command can
change meaning when a file it reads changes (`npm test` after `package.json`'s `test` script was edited), so a grant is only as
current as the project's files. The store keeps, per project root, **when a chat of this machine last applied a file write there**, and a grant older than
that asks again in `auto`.

- **What is recorded.** Approval of `write_file` and `edit_file` records the time against the root before dispatch.
  Structural tools and confirmed Undo use the pending record described below. The chat applies the existing in-memory
  write rule. A command the person approved on a card and writes by an editor or shell outside the product are outside
  the mark's scope.
- **File-change status.** A grant (its records and any twins are one grant) is **fresh** when the root has no
  applicable pending record and its latest record is strictly newer than the applicable write mark. A pending change
  takes precedence over that time check. In the ordinary `auto` approval path, a stale grant, pending change or unavailable
  file-change status cannot authorize the command. A separate valid Session or verify-kind approval still applies.
  An eligible call can instead run inside verified confinement. `ask` and `accept-edits` ask about every command either way. `matches` checks grant identity.
  `standing` reports `none`, `fresh`, `stale`, `pending` or `unavailable`. The installation key is read at each admission check.
- **Renewal.** *Remember* on a stale grant appends a new record for the same argv, which folds into the one grant (a twin, dated now) and makes
  it fresh. A *Session* answer ends the asking for that chat only. A *Remember* also approves the command for the chat it is made in
  (it behaves as *This session* too, see the answers below), so that chat does not ask about it again even after a write; a later chat
  asks if a write was recorded since the grant. `list` shows the grant once, dated by its latest record.
- **The file.** `~/.relavium/command-write-marks.json`, mode `0600` in the owner-controlled state directory. New directories use
  mode `0700`. Existing owner-controlled readable directories remain usable. On macOS permission admission uses the checked native
  adapter and local APFS state. It verifies the home, state directory and file descriptors, accepts deny-only ACLs, and refuses ACLs
  granting extra access. The file is read as a regular file only (the same refusals as the grants file: a symbolic link, a FIFO, a device,
  a directory), **replaced whole** (a sibling created exclusively, then renamed over it), never
  appended to. `{"v":1,"marks":[{"root":"<hex64>","at":"<ISO-8601>","mac":"<hex64>"}],"unkeyed":"<ISO-8601>"}` (`unkeyed` is optional, see below).
  `root` is the grants' root digest; `mac` is HMAC-SHA256 under the installation key over a version tag, the root and the time, NUL-separated.
  An entry whose MAC does not verify is ignored when reading (it was minted without the key, or under a key the keychain has since replaced),
  and **kept as it is when the file is rewritten**, so a chat that holds an old key cannot erase what a newer key wrote. At most 256 roots (the
  oldest mark is dropped). V1 is limited to 64 KiB. Strict v2 has the same fields,
  `v: 2`, and a nonempty `pending` array. V2 has its own 128 KiB combined bound and
  a separate limit of 256 pending records. Each record has a unique UUID `id`, owner
  `pid`, UTC `at` and `kind`. Global records have `kind: "global"`. Project records
  have `kind: "project"`, the root digest `root`, and the HMAC-SHA256 `mac` over
  the version tag, kind, ID, root, PID and time. The writer emits v1 when no records are pending. The key is read from the keychain afresh for every write, as for a *Remember*.
- **A write while the keychain is unavailable.** No key means no root digest and no MAC, yet the grants made earlier verify again when the
  keychain answers, so such a write is recorded as `unkeyed`: one unauthenticated time that outdates **every** grant older than it, whatever
  its root. It needs no MAC because it can only make a grant stricter. It is reported once. With no key *and none ever made* nothing is
  written for the approval-time mark. Native publication uses a global pending record when the key is absent or unavailable.
- **It fails toward asking.** A file that cannot be read (a refusal above, text that does not parse, a shape that is not exactly this one, a time that is
  not a time, over the size bound) makes **every** remembered command stale, is reported once with its recovery, and is **never overwritten**:
  replacing an unreadable file would give every other project a clean slate. `relavium permissions revoke --all` removes it with the grants and the key.
  A mark that cannot be written is reported once and leaves the in-memory fact as the rule for that chat. While the file cannot be read *Remember* is not offered
  (a record added then could not make anything fresh) and a direct request is refused as `unreadable`. `revoke --all` removes the marks only after the grants file is
  gone, so a removal that fails does not leave the grants standing without the marks that outdate them.
- **Whose writes.** A write is recorded against the root of the chat that applied it. A chat rooted at a parent directory that edits a file inside a nested
  project (a directory with its own `.relavium/`) does not outdate that project's grants; a file written by an MCP tool (an egress-class action) is not seen either.
- **Pending native changes.** [ADR-0160](../../decisions/0160-native-file-publication-suspends-remembered-commands.md)
  records a structural tool call or a confirmed Undo before its first possible native effect. The store adds a private
  version 2 snapshot to the same file while any record is pending. Current writers coordinate publication and retirement
  with the same local claim. Either a verified change or an uncertain completion publishes an ordinary mark when the
  record retires. A verified no-effect completion preserves permission freshness.
- **While the outcome is pending.** The affected remembered grant cannot authorize a run, and the card withholds Remember.
  A fresh Once or Session answer remains available under the command's usual policy. An affected permission check can
  convert a confirmed dead owner's record to a mark. At the pending-record bound, admission can retire one authenticated
  dead project record or one dead global record from any project. It saves the mark and the new record in the same
  checked replacement. An unavailable key fences all projects until its unresolved global record is retired.
  If the record cannot be made durable, the file operation is refused before its effect. If completion cannot be recorded,
  pending protection stays available. `revoke --all` refuses while a readable record has an active owner.
- **Compatibility boundary.** A version 1 reader asks while reading a version 2 snapshot. Upgrade concurrent writers
  together. A same-user process can replace the local file and a command already admitted before publication can continue.

## `relavium permissions list`

```bash
relavium permissions list [--json]
```

Lists this project's live grants, in file order, numbered from 1:

```text
Remembered commands for this project (2):
  1. npm  (1 argument)  remembered 2026-11-19T12:00:00.000Z
  2. (unnamed program)  (3 arguments)  remembered 2026-11-19T12:05:41.000Z
Revoke one with `relavium permissions revoke <number>`, or all of them with `relavium permissions revoke --all`.
```

`--json` writes one record per grant — `{ "index", "id", "program", "args", "grantedAt" }` — and nothing for
an empty list; the human form says *No remembered commands for this project.* Both exit `0`. Every label is
sanitized to one line before it is printed. Another project's grants are never listed.

When records were **ignored** (they were not made with this installation's key: a reset keychain, a file brought from another
machine), `list` says so on **stderr**, naming the count, the file and `relavium permissions revoke --all`, so a list that shows nothing
is not mistaken for "nothing was ever remembered". Standard output, and a `--json` stream, are unchanged.

## `relavium permissions revoke`

```bash
relavium permissions revoke <number> [--json]
relavium permissions revoke --all [--json]
```

- `<number>` is the number `list` printed: a plain decimal from 1 of at most six digits (no sign, padding,
  fraction or exponent). It appends a tombstone for that grant and the confirmation **names what was
  withdrawn** (`Revoked remembered command 2: npm, 1 argument. …`), because a number taken from an older listing
  can name a different grant once another process has revoked an earlier one. **The numbers close up
  afterwards**, so list again before a second revoke. A number that names no grant exits `2` and changes
  nothing.
- `--all` checks for a readable active native change under the writer claim. It removes the **whole grants file**,
  then removes the [write-mark file](#the-write-marks) beside it, and deletes the digest key
  from the keychain (best effort: a locked keychain is ignored). It needs no project root and no readable
  file, so it is the recovery from a locked keychain, an unreadable file, an unusable key entry or a full
  store (a symlink at the path is removed, not what it points at). The next grant generates a new key. The refusals that name `revoke --all`
  as the way out say it "removes the file and clears the entry"; read them with the failure table above: with a locked keychain the entry
  stays (the failure is ignored), and a directory at the path is not removed (exit `1`, remove it by hand).
  **One key per account, one file per home:** the digest key is a single keychain entry for the operating-system account, while the grants
  file lives in the home directory in use (`~/.relavium`). `revoke --all` run under another `HOME` (a test home, a container) removes **that**
  home's file and clears the **account's** key, so the grants file of every other home stops validating: nothing in it matches, and once a new key exists its records read as
  ignored and `list` says so on stderr, until grants are made again. It is the recovery tool for one machine, not a per-home reset.
- Exactly one of `<number>` and `--all`; neither or both is an invalid invocation (`2`). The refusal never
  echoes what was typed.
- `--json` writes `{ "action": "revoke", "index", "id", "program", "args" }` or
  `{ "action": "revoke-all", "removed" }`.
- A revoke that succeeded but whose confirmation could not be delivered exits `9` (`output_unavailable`);
  the grant is already gone.

`list` is a `read` and `revoke` a `destructive` entry of the [command manifest](commands.md#command-manifest).
Neither is reachable by the model: the manifest is a CLI projection, not a tool.

## The command card

The `!` escape and the model's `run_command` use the same docked approval card. The dwell, quiet, typeahead
and lockout guards apply to affirmative chords. The policy checks [command classes](#command-classes) first.
Eligible session and verify grants apply in every mode that shows cards, while a fresh Remember grant
can also apply in `auto`. The card shows the repository allowlist as standing information.

**What the card shows.**

- The title `Run <the whole command as one quoted line>`: the argv joined by the shared quoter, so `["cat","a b"]`
  (`cat 'a b'`) and `["cat","a","b"]` (`cat a b`) never read alike, a leading or trailing space and an empty argument are
  visible, and a line too long for the title rows is a **shortened target**, which keeps **every approving answer locked**
  until the person has read it all in the full view (`[v]`).
- One row per argument, with the program first and empty arguments shown as `(empty)`. The card reserves space for the
  mode, reason and any kind scope. When the remaining rows do not hold the command, it says how many rows are hidden
  and offers `[v]` for the full view. Standing-grant answers require the complete command to fit on the current page.
- `Standing` shows the project's allowlist, the person's remembered grant or the absence of pre-approval. A stale
  remembered grant reports the file change that makes it ask. `Runs in` shows the host's pinned working directory.
  The card uses the closed [reason row](#the-mode-label-and-the-reason-row) for C3, F and protected paths, and shows the
  [kind scope](#the-verify-kind) on a C1 card.
- Secret-shaped spans are masked, labelled (`N masked values in this command`) and counted by the existing masking, **plus every span
  the engine's event preview of the same command masks** (`secretShapedRanges`, [tool-registry.md](../shared-core/tool-registry.md)): the
  two scrubbers do not recognize the same shapes (`password=…`, `--api_key=…`, `secret=…`), and what the event hides the card, its
  masked copy (`c`) and `/details` hide too. A secret split from its key across two arguments is masked in each; where the engine
  cannot locate a span in the text it read, the whole argument is masked; and the quoted title line is masked whole when quoting
  (`'` becomes `'"'"'`) could hide a secret from a scan of the title alone. The engine and card both call
  `commandMaskPolicy`. It reads [credential flags](../shared-core/built-in-tools.md#finite-diagnostic-credential-masking)
  at argument boundaries before quoting. For example, the value after `--password` is hidden
  even when it contains spaces, while the port in `ssh -p 2222` stays visible.
  The card maps masks from the joined and quoted lines to the argument rows, hiding the touched argument
  whole if quoting changed its offsets. If the joined line hides additional text, or
  both the quoted and per-argument readings change a command but disagree, the event
  uses the conservative display. When the event falls back to hiding all arguments,
  the card hides the title and every argument after the program. For a one-element command
  that fallback hides the program itself. On a command card **every** masked span must be
  revealed and displayed before an approving answer counts (a file card requires only the flagged ones), because a masked
  argument is exactly where a command could hide what it does. Control characters, line separators and invisible code points
  show as visible escapes (`<U+001B>`), never as terminal controls.
- The same rows head the command's **full view**, which ends on `Approving runs exactly this command; file-tool path rules do
  not limit it.` (not on the file cards' sentence that approval cannot override protected paths).
- The transcript row names the masked program and counts the arguments (`npm (4 arguments)`).
  A recognized verb can appear beside the program (`git commit`). The card and `/details`
  show the arguments behind the same masks.
- A command with more than 63 arguments, or any argument or the quoted line over 4,096 characters, cannot be shown in full;
  its card is **blocked**: it says `A command is waiting, but it is too large for this card to show …`, no approving answer
  counts, `Ctrl+N` (and `Esc`) still answer, and the refusal reaches the model as a `mode` refusal with a fixed label (the host's
  limit, never the person's words) telling it to run smaller commands. A command card the host cannot build a preview for, **or whose
  preview holds no target, no row and no diff**, is refused the same way, in the fixed words `this command came with nothing the
  approval card can show, so it was not run; use the standard command tool`, before any card opens: a card that shows nothing must not
  offer an answer, so nobody approves an argv they cannot see. The built-in `run_command` always publishes a target and one row per
  argument; the case is a hand-built tool's.

**The answers** (each affirmative one is a Ctrl chord typing cannot produce):

| Answer | Key | Offered when |
|--------|-----|--------------|
| Once | `Ctrl+Y` | a card that can be shown; locked until every requirement to read it is met (a shortened target, a masked span) |
| Allow this session | `Ctrl+G`, then Enter | the card offers an exact session approval and the current page shows the whole command |
| Allow this kind this session | `Ctrl+G`, then Enter | the card offers the verify kind and the current page shows the whole command |
| Allow + remember | `Ctrl+O`, then Enter | the store can write one (key usable, file readable and writable, room under the bounds), the command is eligible for a standing grant after classification and is not covered by a grant that stands (a listed command is offered it; a grant a later file write outdated is offered it to renew), and the page shows the whole command |
| Deny | `Ctrl+N` | always, even on a blocked card; a denial returns to the model |
| Deny with a reason | `Ctrl+R` | on a card that can be shown; the denial returns to the model with the person's words |
| Stop | `Esc` or `Ctrl+C` | at the card and outside a text box (in the reason box or a search box `Esc` only closes the box); rejects the call and stops the turn (only `Ctrl+C` also starts the exit window). On the full view `Esc` only steps back to the card, answering nothing, and `Ctrl+C` stops |

*This session* approves this **exact argv** for the rest of this session instance (in memory, gone on `/exit`, and it asks
again after a resume). *Remember* writes the grant at the moment of the answer — it is consent to the command, not to its
outcome — and then behaves as *This session* too, so the same command does not ask again in this chat. A Remember that
cannot be written approves this call only and the chat says why, in fixed words that never contain the command. An answer
the card did not offer is narrowed to *Once* by the hook, whatever the prompt returned. The scope question requires 0.8 seconds on screen and expires five seconds after Ctrl+G.
After an early or late Enter the card says nothing was allowed and asks you to press Ctrl+G again.
A Remember written as the call is cancelled leaves the grant, and says so.

The session approval a *Remember* leaves is **linked to its grant**: withdrawing the grant from this chat's `/permissions` popup
withdraws it too. A chat that is already open keeps its own session approval of a command revoked elsewhere (from
`relavium permissions revoke`, or another chat) until the person withdraws that row in its popup (the row then no longer says `(also remembered)`, because no grant covers it).

A session export (`/export`) carries no authority: a session that used `run_command` exports `tools: [run_command]` and no
allowlist, neither the remembered commands nor this session's approvals. A workflow has no one to ask, so the scaffolded node
cannot run a command until the person writes the allowlist, as it is for the network tools and their allowed domains.

**Code carriers.** A closed table over the argv, a speed bump that names the common ways of hiding a script in one argument
and **not a security boundary** (the boundary is the full command on the card, exact-argv matching and `auto`'s hard edge).
Names are compared by base name, case-folded, with a Windows drive designator without a separator (`C:cmd.exe`), a trailing
`.exe`, a Windows alternate-stream suffix (`:…`) and trailing dots or spaces removed (`cmd.exe.` is `cmd`), and an interpreter's
version digits ignored (`python3.12` and `node22` are `python` and `node`). The table lives in
`apps/cli/src/chat/command-facts.ts`:

- *shells* — `sh`, `bash`, `zsh`, `dash`, `fish`, `ksh`, `csh`, `tcsh`, `pwsh`, `powershell`, `cmd` — in any invocation;
- *interpreters given inline code* — `python`, `python3`, `pypy`, `py`, `node`, `nodejs`, `deno`, `bun`, `perl`, `ruby`, `php`,
  `lua`, `osascript` — when any argument is exactly `-c`, `-e`, `-E`, `-p`, `-r`, `--eval`, `--command` or `--print`, or, among
  the interpreter's own leading options, is `--eval=…`, `--command=…`, `--print=…` or a short cluster holding one of those letters
  (`-Ic`, `-pe`, `-ne`); `deno eval` is one too (`node build.js` and `python -m pytest -rA` are not flagged);
- *wrappers that run another command* — `env`, `sudo`, `doas`, `xargs`, `nohup`, `nice`, `timeout`, `time`, `stdbuf`,
  `exec`, `command`, `ssh`, `watch`, `busybox`, `toybox`, `wsl`, and `find` with `-exec`, `-execdir`, `-ok` or `-okdir`; the wrapped command is not
  parsed, the wrapper is flagged.

A code carrier requires Once. Its card states why it asks each time. The table does not catch everything (`make`,
`npm run`, a `git` alias, `awk`, `vim -c` carry code too).

**A protected path.** An argument — and the text after the first `=` or `:` of any argument (`--flag=value`, `KEY=value`,
`git show HEAD:.env`, `host:.ssh/id_rsa`), after a leading `@` (`curl -d @.env`) or after an attached one-letter option (`-d@.env`) —
resolved lexically against the working directory is a path the file tools' read floor would refuse (`.env`, `.ssh`, `.aws`, `.docker/config.json`, credential dotfiles,
`.relavium`) or the write floor protects (`.git`, startup files). The program's own name and a flag are not paths (a workspace that itself sits under a credential directory would otherwise put the
warning on every command). The card offers *Once*. The host also checks the physical operands admitted by the C1 and F grammars.
The process host passes argv directly to the executable.

<a id="in-the-chat-permissions-a-sheet"></a>

### In the chat: `/permissions`, a popup

([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2, built as a popup by [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3 and §10 in MVP-11; until then it was a docked sheet, whose rows, rules and sentences the popup keeps.) The bare `/permissions` opens a keyboard-owning popup over the conversation, with the transcript behind it (inline, a framed block that replaces the body). The command takes **no argument**: the typed `--revoke <number>` forms are gone, because a typed number is a position and the popup names a row. On a plain, `--json` or one-shot chat, which has no store and no one to ask, `/permissions` says `Remembered commands are not available in this chat.` The popup opens only at an idle prompt, with no turn running and no card open (a refused open is one notification); a card that arrived while it was open would close it unanswered and be shown.

```text
ask mode · Session-approved commands run unasked here; a remembered one still asks.

This project · remembered (2)
› npm, 1 argument                              2026-11-19 12:00Z
  node, 1 argument                             2026-11-18 09:30Z

This session · approved (1)
  git status                                   (also remembered)
Press [d] to withdraw the remembered approval.
↑/↓ select · [d] / Del withdraw (then Enter) · Esc close
```

The sketch shows the lists (the popup's top edge reads `/permissions` and `from chat`, and the column widths are the frame's). With the question up, after `[d]`, the popup's second step reads:

```text
Withdraw this remembered command?
  npm, 1 argument (remembered 2026-11-19 12:00Z)
Future calls use any other applicable approvals.
Withdrawing only narrows what runs without asking.
Enter withdraw · Esc keep
```

**The action is on the thing it acts on.** The highlighted row's effect is stated under the lists **before** anything is done, and the legend names the keys in brackets (`[d] / Del`), so a person who has not read a legend still sees that the row can be taken back and with which key.

- **Rows.** A remembered row shows the label the store can give (a program's name only where it could be named without risking a credential, and the argument count: `npm, 1 argument`) and when it was remembered, to the minute (UTC) so two grants of one program can be told apart — never an argument. A session row shows the quoted, masked command from `scrubbedCommandDisplay`, which uses the same `commandMaskPolicy` as the approval preview. The popup cuts it to 400 characters once when it loads. Every row, the question that names it and the announcement are drawn with each control, invisible or `<` character shown as a visible `<U+…>` or `<TAB>` token, as the card shows it (nothing is stripped first), and then through the popups' one scrub (secrets masked, host glyphs blanked, answer chords and key tokens made inert). A session row is marked `(also remembered)` when a remembered grant covers the command **now** (the store is asked; a link a *Remember* once made proves nothing, the grant may have been revoked elsewhere). There are no row numbers: the cursor is the selection.
- **Surfaces.** A chat's popup shows both sections under the note `<mode> mode · …`; the Home's (the bare Home's `/permissions` and a bare `relavium permissions` on a terminal, below) shows the project's section and the repository's allowlist read-only, with no session section and no mode. The note says what the mode does with the two kinds of row, and matches the mode table of [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1: in `ask` and `accept-edits` `Session-approved commands run unasked here; a remembered one still asks.`; in `auto` `Auto runs approved commands; remembered ones ask again after a file write.`; in `plan` `Plan mode refuses every command; nothing here runs.`; with no chat, `Only auto mode runs a remembered command unasked, in a chat in this project.` (a remembered command in a fresh chat; a *Remember* also approves it for the chat it was made in). An empty list says what to do (`Nothing is remembered for this project. Press [Ctrl+O] on a command card, then Enter, to remember one.`; `plan` has no cards and says only that nothing is remembered), and a popup with nothing to select offers only `Esc close`.
- **Keys, and typing.** `↑`/`↓` move over the rows, `PgUp`/`PgDn` page and `Home`/`End` jump. `d`, `Delete` or `Backspace` **arms** the highlighted row (the legend names `[d] / Del`; Backspace arms too and is not on it); `Enter` withdraws it. A person who types `/permissions`, `Enter` and goes on typing must not withdraw a grant by accident (a typed line that ends in `d`, then `Enter`, is two steps), and a gap between keys cannot tell typing from choosing, so the rule is about *what* was typed: **once any key that is not navigation has reached the popup since it opened, `d` arms nothing until an arrow key** (or a page key, `Home` or `End`) says the person is choosing a row; a refused `d` says `Nothing withdrawn: a key was typed.` and what to do. On top of that a `d` or an `Enter` in the popup's first half second is dropped without a word (the popup's opening guard, [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3), and **`Enter` withdraws only between 0.8 s and 10 s after the question's frame was on screen** (the approval card's own minimum, counted from the acknowledged frame, not from the key that armed it), after a quiet gap, outside the lockout of a key that answered something before, and only unmodified (an `Esc` then `Enter` inside a terminal's escape window arrives as `Meta+Enter`). While the 0.8 s holds, the question's legend reads `Enter withdraw (wait) · Esc keep`. An `Enter` that does not count, or a window that ran out, drops the question and says `Nothing withdrawn: too soon. [d] asks again.` (or `time ran out`); an `Enter` that reaches a question always follows a deliberate `d`, so neither it nor the withdrawal it makes counts as typing, and the next `d` arms again. A paste, a letter or any other key that is not navigation disarms the question and counts as typing; an arrow key moves nothing on the question and keeps it. `Esc` keeps the row (back to the lists) and, on the lists, closes the popup; `Ctrl+C` closes the whole popup from either state; neither closing key ever withdraws, and nothing is added or edited here: a grant is a digest of an exact argv, and one can only be made on a command card.
- **The question** names the row and what withdrawing it does: for a remembered row `Withdraw this remembered command?`, its label and its minute, and `Future calls use any other applicable approvals.`; for a session row `Withdraw this session approval?`, the scrubbed command (wrapped, at most six rows, the last ended with `…`) and `Future calls use any other applicable approvals.`, or, when a remembered grant also covers it, `The project still remembers it: auto may still run it.`; and always `Withdrawing only narrows what runs without asking.` The highlighted row's effect under the lists reads, for a remembered row, `Press [d] to withdraw the remembered approval.`, for a session row `Press [d] to withdraw this session approval.`, and for a session row a remembered grant also covers `Press [d] to withdraw the session approval; the project still remembers it.`
- **After a withdrawal** the popup goes back to the lists, read again, and the result is said on the host's channel (one notification that outlives the popup, never the transcript): `Withdrawn: npm, 1 argument`, `Withdrawn, with a note: …` or `Not withdrawn: …`, the command cut to fit and never the lead. What the store said that the lists alone do not show is a row above them, `Note: …` for what the person needs to know and is neither a success nor a failure (a row that was already gone, `That row was already withdrawn.`; a session approval left standing, `Withdrawn, but a session approval of it remains: it is still approved here.`; a session row a remembered grant still covers, `Session approval withdrawn. It is still remembered; auto may run it unasked.`) and `Not withdrawn: …` for one that could not be made; a plain success adds no row, because the row is gone from the lists. Withdrawing a remembered row also takes the session approval its *Remember* linked to it (only the approvals *this* grant covered count: another remembered command's approval does not).
- **Withdrawing is by identity.** A remembered row is held by its grant `id` and a session row by its exact argv. The store is read again before a project withdrawal; a row that is gone says `That row was already withdrawn.` and the lists reload. Two records of one argv are one grant and both are withdrawn. Withdrawing a remembered row also takes this chat's linked session approval; a plain session approval of the same command stays, and the answer says it does.
- **Failures.** A store that cannot be read shows its fixed sentence (`The OS keychain is not available…`, `The remembered-commands file could not be read…`) in place of the rows, and the session section still works; a withdrawal that cannot be written leaves the row and says so (`The remembered-commands file could not be written, so nothing was withdrawn.`). A port that cannot be read at all (a defect, not a store state) opens the popup in an error state (`Could not read the permissions.`, with `Close this and try again.`), and one that cannot be read again after a withdrawal says `Could not read the permissions again.` rather than leave a stale list on screen.
- **Bounds.** The popup is the standard one: 68 columns and at most 21 rows at 80×24, wider from 88 columns ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §4), the lists windowed with `▲ n more` / `▼ n more` markers that count the **rows** they stand for. Below 80×24 a note replaces it. A question whose frame is cut by a resize is disarmed (`Nothing withdrawn: the line was cut.`) rather than left on screen armed.
- **On the bare Home and from `relavium permissions`** (MVP-4 step 7, [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §3; a popup since MVP-11 unit 8, [home.md](home.md#permissions-on-the-bare-home-mvp-4-step-7-2026-11-21-a-popup-since-mvp-11-unit-8-2026-11-27)). The Home's palette, and a `/permissions` that reaches the Home as a line (a paste, or typed with a leading space, since a `/` at an empty prompt opens the palette), open this popup in its Home form: the project's list only (no session section, no mode), over the very store a chat and `relavium permissions list` read, and the repository's `[chat].allowed_commands` listed read-only under it (a listed command pre-approves nothing: it only labels a card, [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md)); its way back reads `Esc back to Home`. **A bare `relavium permissions` on a terminal (stdout and stdin a TTY, no `--json`, not CI) opens the Home with the popup already open**, with no first-run provider setup over it, and ends the invocation with exit `0` when the popup is closed, however it closes (`Esc`, or `Ctrl+C`); an argument is refused with `/permissions accepts no arguments.`, and a Home with no port says `Remembered commands are not available here.`. Every rule above holds: the typed-keys rule, the clock, the floor, the sentences. A store that cannot be read is not a Home notice: the popup opens and says so in its project section, as in a chat. The command opens the whole Home, so it inherits the Home's start-up refusals and opens the history database ([commands.md](commands.md#relavium-permissions)); anywhere else the command group is unchanged. Every read and withdrawal in the Home opens its own grant store: a store keeps the digest key it first read, and a Home lives long.
- **Inline renderer and colour off.** It works in the inline renderer (a framed block that replaces the body, with rules and no side bars) and reads the same with colour off: the selection marker, the bracketed keys, the headings and the `▲`/`▼` markers carry the meaning; bold is the only style left.

The Home's `/permissions` popup is this one (MVP-11 unit 8, [home.md](home.md#permissions-on-the-bare-home-mvp-4-step-7-2026-11-21-a-popup-since-mvp-11-unit-8-2026-11-27)). Open
[Web access](chat-session.md#global-http-allowance) with `w` or
[MCP permissions](#mcp-attachment-withdrawal--mvp-9) with `m` when available.
These controls keep their own scope. A command grant cannot authorize an
[interactive network action](#interactive-network-actions).

## Proposed command classes, the verify kind, reasons and decisions — MVP-5

**ADR-0154 is Accepted as of 2026-11-30.** Unit 2 implements the command classes, verify grant, reason row,
decision history, attention bell and typed Git inspection on `development`. See
[ADR-0154 (the policy of asking in `auto`)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), with
[ADR-0155 (undo)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[ADR-0156 (OS confinement)](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md),
[ADR-0151 (instruction files)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) and
[ADR-0158 (the reviewer)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) for the parts they own (Proposed; not yet
accepted by the maintainer; scope rulings D90, D91, D96, D99, D100, D101). Planned in [MVP-5 unit 2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md) (classes, the verify kind, the
reasons, the record, the bell), [unit 3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md) (the instruction-path floor) and
[unit 8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md) (OS confinement) and [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md) (the reviewer); the milestone is [mvp-5.md](../../roadmap/phases/mvp-5.md).
This section owns the current card and grant rules where they supersede the original MVP-4 behavior above.
The instruction-path, undo, confinement and reviewer rules follow their respective units.

### What changes

| Today | After this section |
|-------|--------------------|
| Every command is "not pre-approved" or approved by its exact argv; a deny-list of code carriers and protected paths adds warnings | Every command has a **class** from one pure, allowlist-shaped function whose default is "ask"; C3 is answered once only |
| `Ctrl+G` on a command card allows the exact argv for the session | On a **C1 (verify) card** `Ctrl+G` allows the verify **kind** for the session, paused by any approved file write; on every other command card and on a non-command card it is unchanged |
| The card does not say which mode it is in or why it appeared | The rule reads `Approval needed · <mode> mode` and one row says `Asked because: …` from a closed set |
| `/permissions` lists remembered commands and exact-argv session approvals | It also lists kinds allowed, tool-level allowed (withdrawable) and the last decisions |
| Approval answers are not recorded | One content-free row per governed decision, from inside the approval hook |
| The model reads git state through `git_status`, which inherits the operator's git configuration | A typed, hardened `git_inspect` that needs no card in any mode |
| `auto` asks about every command not remembered or session-approved | `auto` asks once per kind for verify commands; with OS confinement active a C1 or C2 command that nothing approved runs inside the confinement unasked, and a command the person approved runs as approved |
| (unit 9, proposed) `auto` asks about most commands because confinement is unavailable everywhere | `auto` runs every command without a card except the [hard stops](#the-hard-stops), after the operator accepted its risks once ([below](#auto-acts-on-its-own--mvp-5-unit-9)) |
| `auto` approves a delivered saved-result write without a card | It asks, as `accept-edits` does |
| No model takes part in an approval | An optional **reviewer** (off by default; [below](#the-reviewer-optional-mvp-5-unit-9)) may approve a reviewable hard stop in `auto` (unit 9, [ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)); it can never refuse, grant or override a floor |
| Directory, move and delete operations reach the agent only as commands that ask each time | The typed `make_directory`, `move_file` and `delete_file` run without a card in `accept-edits` and `auto` **only while undo covers the call**; otherwise the card asks with `undo cannot cover this · asks every time` |

[D90 exposure](#what-auto-still-leaves-silent-the-r5-exposure) includes
granted OS and MCP actions. Apply the [interactive network rules](#interactive-network-actions)
to Web and built-in network MCP calls.

### Command classes

| Class | Name | Meaning | Effect on asking |
|-------|------|---------|------------------|
| C0 | read | A typed read tool (`read_file`, `list_directory`, `search_files`, `find_files`, `git_inspect`, `git_status`). In MVP-5 **no `run_command` argv is C0**; the value exists so a later grammar can add one by amendment | never reaches the approval hook; runs in every mode, `plan` included |
| C1 | verify | a recognised test, lint, type-check or build command ([grammar](#the-c1-grammar)) | asks the first time; the card offers the **kind**; after a grant it runs until an approved file write pauses it |
| F | file operation | `mkdir`, `mv`, `rm` of one file or `rmdir` with validated operands ([F](#f-file-operations-by-command)) | recognised for display; offers only Allow once in card-capable modes |
| C2 | unknown | everything the grammar does not name. **The default** | asks (Once, Session for the exact argv, Remember); with confinement active in `auto`, a C2 command that nothing approved runs confined and unasked |
| C3 | carrier, network, privilege, destructive, install | a match in [the C3 table](#the-c3-table) | asks **every time, Once only**: no Session, no Remember, no kind, and no grant is consulted |

`classifyCommand(argv, ctx)` is pure and total (it never throws) and reads only `argv` and the host's own facts: the pinned working directory, the real workspace root, the
operator's `verify_scripts` and the host's pinned absolute executable and the admitted operand paths. It returns the class, `kind: 'verify'` for C1, a C3 reason, and `protectedPath` (`namesProtectedPath`, computed for **every** class and
independent of it). **Evaluation order, first match wins:** (1) an empty argv is C2; (2) an F match is F (a narrow positive match; an `rm` that fails F's operand checks falls on); (3) a C3 match is C3, with a program's verbs looked for on **any later element** (an option with a value before the verb cannot hide it) and a `git` global option before its verb (`-c`, `-C`, `--config-env`, `--exec-path`, `--git-dir`, `--work-tree`) a carrier; an `rm` that F rejected is C3 `destructive`; (4) a malformed argv (a NUL or control character in an element, more than 16 elements, an element over 240 characters) is C2 (C3 comes before this gate on purpose: a `curl` padded to 17 elements stays C3); (5) the C1 grammar is C1; (6) otherwise C2. An argv with a protected lexical path or physical operand refusal
can never satisfy C1's operand rule, lands in C2, F-invalid or C3 with `protectedPath` set, and that flag makes the card **Once only** and keeps the command out of every silent route in every
mode, confinement included. **Classification precedes every grant lookup:** a C3 or F match or a protected operand forces the Once-only card before an exact-argv session answer, a kind or a remembered grant can be consulted. Plan mode still refuses commands.

**The host supplies classification and authority.** No field of a tool call is read as a risk label (S9), the classifier never reads a file (`package.json`'s script body, a Makefile, an instruction file: S8), and
the model is shown no class. Which script *name* counts as verification is operator configuration: `[preferences].verify_scripts` in the **global** config only (default `test`, `lint`,
`typecheck`, `type-check`, `check`, `build`; [config-spec.md](../contracts/config-spec.md)); a repository file that sets it fails the strict parse.

#### The C1 grammar

A positive match: **all** of G-1 to G-8 hold; anything else is not C1.

| Rule | Requirement |
|------|-------------|
| G-1 | `argv[0]` is a bare name (`^[A-Za-z0-9._+-]{1,64}$`) that resolves, through the ambient PATH, to an absolute path **outside the workspace root**. A path, a relative PATH entry, resolution inside an admitted worktree or no resolution leaves the command in C2. The host checks the full lookup route outside admitted project roots and repeats the original invocation and executable checks just before dispatch. An unresolved C2 preparation stays refused for that call |
| G-2 | the program and verb are in the table below, exact and case-sensitive: no abbreviation (`npm t`), alias or short-option cluster |
| G-3 | flags are a **closed set per program**, value-less unless the table gives a value class; a flag outside it makes the argv C2. The sets never contain a flag that selects a configuration, plugin, loader, require, exec or script path, a flag that writes (`--fix`, `--write`, `-u`) or one that does not terminate (`--watch`, `-w`) |
| G-4 | operands are plain relative paths: `[A-Za-z0-9_./-]`, no leading `-`, no `..`, not absolute, no `~`, lexically under the working directory, and `namesProtectedPath` false. Existing operands must also resolve through the host read floor to the admitted workspace. An absent operand is checked through its nearest existing parent; for the closed Go subtree form the host checks the directory before the suffix. A physical protection or scope refusal takes the Once-only command card before any grant can be used. The charset excludes `=`, `:` and `@`, so `VAR=value`, `HEAD:.env`, `@file` and `host:path` cannot be operands. **At most 8 operands**, inside G-7's 16 elements |
| G-5 | for `pnpm`, `npm`, `yarn`, `bun` the shapes are `<pm> test` and `<pm> run <S>` with `S` in `[preferences].verify_scripts`, optionally followed by `--` and operands |
| G-6 | `make` takes exactly one target from `test`, `check`, `lint`, `build` and no other operand (`CC=x`, `-f`, `-C` are C2) |
| G-7 | at most 16 elements, at most 240 characters each |
| G-8 | the table is the whole list; adding a program, verb or flag is an amendment that cites the decision counts |

| Program | Shape after the program |
|---------|-------------------------|
| `pnpm`, `npm`, `yarn`, `bun` | `test`, or `run <S>` (G-5); `bun test` is bun's own runner |
| `vitest` | explicit `run`, then operands; no `--config`, no `--watch` |
| `node` | exact `--test`, optionally followed by literal workspace operands; see [ADR-0182](../../decisions/0182-managed-macos-commands-bind-launch-and-publication-receipts.md) |
| `jest`, `pytest` | operands. Jest allows only `--runInBand` and `--silent`; pytest allows only `-q`, `-x` and `-v` |
| `go` | `test` with operands `./...` or `./<path>[/...]` |
| `cargo` | `test`, `check`, `clippy` or `build`, then `--workspace`, `--all-targets`, `--release`, `--locked`; no `--manifest-path`, no `--config` |
| `tsc` | `--noEmit`, optionally `-p <path>`; without `--noEmit` it writes: C2 |
| `eslint`, `ruff` (`check`), `mypy` | operands; no `--fix`, no `--config` |
| `prettier` | `--check`, then operands; `--write` is C2 |
| `make` | G-6 |

C1 is "a command whose ordinary meaning is to check or build", **not** "a command that is safe": it runs repository-defined code (a package script, a recipe, a runner's plugins), with the
authority of the person typing it. That is why its grant is a session kind that a write pauses and why OS confinement is what bounds it where available.

#### The C3 table

A match on any row is C3 whatever else the argv looks like; names use the case-folded basename with the existing drive and stream handling. C3 recognition strips `.exe` and the Windows shim suffixes `.cmd` and `.bat`. Interpreter and pip families also drop their version suffix. This recognition never qualifies a shim for C1.
The table decides which **card** a command gets and which answers it may not be given; it is a deny-list and **never the pass mechanism**: an unknown command is C2 and asks (unless the optional [reviewer](#the-reviewer-optional-mvp-5-unit-9) approves it, where confinement is unavailable; *after unit 9, D103: in `auto` every command without a [hard stop](#the-hard-stops) runs, so the hard stops are the one deny-list that lets the rest pass there, by the maintainer's direction; `ask` and `accept-edits` keep this table*).
**It has gaps:** a verb or program the table misses is a C2 command, so it costs the wrong card (Session and Remember offered where only Once was meant). After unit 9 the table no longer decides anything in `auto`; the [hard stops](#the-hard-stops) do ([ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)).

| Reason | Matches |
|--------|---------|
| `privilege` | `sudo`, `doas`, `su`, `pkexec`, `runas`, `icacls`, `reg`, `schtasks`, `chown`, `chgrp`, `setcap`, `chmod`, `chattr`, `setfacl` |
| `network` | `curl`, `wget`, `nc`, `ncat`, `netcat`, `ssh`, `scp`, `sftp`, `rsync`, `ftp`, `telnet`; `git` with `clone`, `fetch`, `pull`, `push`, `remote`, `submodule`; `npm`, `pnpm`, `yarn`, `bun` and `cargo` with `publish`, `gem push`, `twine upload`; `docker`, `podman`, `kubectl`, `terraform`, `aws`, `gcloud`, `az` |
| `destructive` | `rm` that is not F, `dd`, `mkfs*`, `shred`, `truncate`, `kill`, `pkill`, `killall`, `taskkill`, `robocopy`, `find` with `-delete`; `git` with `reset`, `clean`, `checkout`, `restore`, `rebase`, `branch -D`, `stash drop`, `gc` |
| `install` | `npm`, `pnpm`, `yarn`, `bun` with `install`, `i`, `in`, `add`, `ci`, `update`, `upgrade`, `remove`, `uninstall`, `link`, `dlx`, `exec`; `pnpm fetch`; `npx`, `bunx`, `pnpx`, `uvx`; `pip`, `pip3`, `pipx`, `uv`, `poetry` with `install`, `uninstall`, `add`, `remove`, `sync`; `cargo install`, `go install`, `gem install`, `bundle install`; `brew`, `apt`, `apt-get`, `dnf`, `yum`, `pacman`, `apk`, `winget`, `choco`, `scoop`, `corepack` (the reason covers removal too; its card text does not change) |
| `carrier` | the existing code-carrier table of [The command card](#the-command-card), including its closed inline forms and attached interpreter option values (shells, interpreters given inline code with `-c`, `-e`, `-E`, `-p`, `-r`, `--eval`, `--command` or `--print`, wrappers, `find -exec`); **and** an interpreter of the `python` family (`python`, `python3`, `py`, `pypy`) given `-m` (any module: `-m pip`, `-m http.server` and `-m venv` run code or reach the network, so `python3 -m pytest` is a carrier too); `open` and `xdg-open` (they hand a file or URL to another program: an OS action); **and** `git` with a global option before its verb (separate, attached or abbreviated), `git config`, `git bisect run`, `git filter-branch`, and external-command options `git difftool --extcmd`, `rg --pre`, `fd -x` or `--exec`, `sort --compress-program` and `tar --to-command`; `certutil` |

When several rows match, the card shows the first in the order `privilege`, `network`, `destructive`, `install`, `carrier`.

A C3 command is answered **Once only**: `Ctrl+G` and `Ctrl+O` are not offered. This **replaces** the carrier rule above ("Once or This session"): a carrier is now C3, and a remembered `npm install`
or an older session answer for argv that is now C3 stays in the store, is listed in `/permissions` with the note `asks every time (reason: changes installed software)` (the C3 reason in words), and is never matched.
The C3 card's warning row is `⚠ Allow once only: this kind of command is never remembered.` (it replaces today's carrier row `⚠ Runs code: … Remember is not offered.`, which the reason row now says); where approving would leave OS confinement, the escalation card's own warning row replaces it ([below](#confinement-in-auto-and-the-escalation-card)).

#### F: file operations by command

F matches `mkdir [-p] <path>`, `mv [-n] <src> <dst>`, `rm <file>` (no flags) and `rmdir <dir>`, with exactly two operands for `mv` and **1 to 8** for `mkdir`, `rm` and `rmdir`. Each operand is a plain relative path under G-4's rule, lexically inside the workspace, **not the working
directory and not an ancestor of it** (`rm -rf .` and `mv .. x` are what `namesProtectedPath` does not see), not under a protected directory, with no glob character. An operand that fails: `rm`
becomes C3 `destructive`; `mkdir`, `mv` and `rmdir` become C2. F offers **Allow once** wherever the mode allows commands. It never reads an old grant or enters the confinement or reviewer unasked sets. a command's effect is outside the undo store, so only the typed
file tools can ever be cardless ([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md)). F exists so the card can say `a file operation by command: not undoable`.

#### C2 facts for the reviewer

> **Unit 9 retires these facts** ([ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)): the reviewer no longer judges C2 commands, so the facts have no reader. Unit 9 removes them unless its design review finds another consumer.

`classifyCommand` also returns, for a **C2** result only, four **host-computed facts** that the optional [reviewer](#the-reviewer-optional-mvp-5-unit-9) is shown in place of anything the repository wrote ([ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §1.6, D101; [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) §4 renders them). They are computed from `argv` and the closed tables below, read no file, are never a gate (the reviewer's domain does not depend on them) and never come from model text. **Unknown means yes:** a program or verb that no row names has all three flags `yes`, so a command the tables do not know is described in the worst terms.

| Row (first match wins) | Matches | `runs_project_code` | `writes_workspace` | `writes_git` |
|------------------------|---------|---------------------|--------------------|--------------|
| Proven inert argv | A named read form whose complete argv matches the closed inert grammar. Executable extensions, redirects or output-file flags, unrecognised options and unchecked argument shapes leave this row. For an unrecognised form the conservative unknown row applies. | no | no | no |
| Git, refs only | `git tag`, `git branch` (create or list; a delete is C3) | no | no | yes |
| Git, history | `git add`, `git commit` (hooks and clean filters run: the repository's code) | yes | no | yes |
| Git, tree and history | `git merge`, `cherry-pick`, `revert`, `am`, `stash` (hooks, filters and merge drivers) | yes | yes | yes |
| Everything else | every other C2 program and verb: package scripts, `make` and other build tools, an interpreter given a script path, any unrecognised program | yes | yes | yes |

**`script`** is an optional name copied from a proven argv position. For an exact package-manager `run <name>` shape use
the name. For a listed build tool use its first operand when it appears before options or immediately after a single `--`.
For a listed interpreter use the basename of its first operand after only the options in this table.

| Interpreter family | Accepted leading options without a value |
|---|---|
| Python, including versioned names, `py` and `pypy` | `-B`, `-E`, `-I`, `-O`, `-OO`, `-s`, `-S`, `-u` |
| Node | `--no-warnings`, `--trace-warnings` |
| Ruby and Perl | `-w` |
| Deno, PHP, Lua and Rscript | None |

A single `--` ends option parsing. An unknown, clustered or value-taking option before the operand leaves `script` absent.
Arguments after the established operand cannot move it. The result must match `^[A-Za-z0-9._+-]{1,64}$`. This name does not
alter C2's conservative facts. A parser that cannot prove the operand uses the conservative row and emits no script name.

| Vector (argv) | `runs_project_code` | `writes_workspace` | `writes_git` | `script` |
|---------------|---------------------|--------------------|--------------|----------|
| `ls -la` | no | no | no | none |
| `git log --oneline` | no | no | no | none |
| `git tag v1.2.0` | no | no | yes | none |
| `git commit -m "fix rounding"` | yes | no | yes | none |
| `git add -A` | yes | no | yes | none |
| `git merge feature` | yes | yes | yes | none |
| `make release` | yes | yes | yes | `release` |
| `pnpm run seed` | yes | yes | yes | `seed` |
| `python3 tools/gen.py --out build/x.json` | yes | yes | yes | `gen.py` |
| `python3 -u tools/gen.py` | yes | yes | yes | `gen.py` |
| `python3 --unknown tools/gen.py` | yes | yes | yes | none |
| `node scripts/migrate.js` | yes | yes | yes | `migrate.js` |
| `just deploy` | yes | yes | yes | `deploy` |
| `./bin/tool` (a path: not fit for the reviewer, listed for the table) | yes | yes | yes | none |
| `mytool --flag` (unknown program) | yes | yes | yes | none |
| `npm run "a b"` (a name with a space) | yes | yes | yes | none |

The facts do not make a command safe or unsafe: they describe what the **command line** is known to do, and say nothing about what the code it runs does.

#### Worked examples

The `auto` + confinement column is the state in which **nothing approved the command**; a command the person approved (a card answer, a session answer, a remembered grant, the kind) runs as approved, unconfined.

| `run_command` argv | Class | `ask`, `accept-edits` | `auto` | `auto` + confinement |
|--------------------|-------|-----------------------|--------|----------------------|
| `pnpm test` / `pnpm run lint` | C1 | card, offers the kind | card the first time, then by [the kind](#the-verify-kind) | runs, confined |
| `pnpm run deploy` | C2 (`deploy` not in the list) | card | card | runs, confined |
| `pnpm test --watch` | C2 (flag outside the set) | card | card | runs, confined |
| `pnpm install` / `npx vitest` | C3 install | card, Once only | card, Once only | escalation card, Once only |
| `git push` / `curl https://example.com` | C3 network | card, Once only | card, Once only | escalation card, Once only |
| `bash -c 'echo hi'` / `git -c core.pager=sh log` | C3 carrier | card, Once only | card, Once only | card, Once only |
| `rm -rf build` / `kill 1234` / `pkill node` | C3 destructive | card, Once only | card, Once only | card, Once only |
| `chmod +x tools/gen.sh` / `chattr +i x` | C3 privilege | card, Once only | card, Once only | escalation card, Once only |
| `python3 -m pytest` / `python3 -m pip install x` / `open https://example.com` | C3 carrier | card, Once only | card, Once only | card, Once only |
| `git status` (as a command) | C2 (use `git_inspect`) | card | card | runs, confined |
| `python3 tools/gen.py` | C2 (runs project code; [facts](#c2-facts-for-the-reviewer)) | card | card (after unit 9: runs) | runs, confined |
| `rm notes.tmp` / `mkdir -p src/new` | F | card | card | card |
| `cat .env` | C2, protected path | card, Once only | card, Once only | card, Once only |

The unit's corpus starts here: the numbered U2 corpus and its distinct argv cases, each C1 result re-checked by an **independent second implementation** of G-1 to G-8.

### `git_inspect`: git state through a typed tool

`git_inspect` is a C0 tool, offered to the built-in chat agent **in place of** `git_status`, with no `policyTarget` and no gate flag, so it needs no card in **any** mode, `plan` and every headless surface included.
Its input is an enumeration (`status`, `log`, `diff`, `show`) and validated fields, never an argument vector; every call runs `git` with fixed hardening flags and a closed host environment
profile that keeps the operator's global configuration out; what a patch would print passes the read floor, and the result says how many paths were omitted. `git_status` keeps its schema, is
hardened in place and leaves the default grant. The tool's contract (schema, flags, bounds, the omission rule) is [built-in-tools.md](../shared-core/built-in-tools.md) and
[ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §2; this page owns only that it is **never a card**. Raw `git` stays `run_command`: C2, or C3 for the verbs in the table.

### The verify kind

**On a C1 card, `Ctrl+G` (then Enter, behind the same dwell, quiet gap, typeahead window and lockout as today) allows the verify *kind* for this session, with its scope shown before it is saved.** No chord is added.

| Answer on a C1 card | Key | Offered when |
|---------------------|-----|--------------|
| Once | `Ctrl+Y` | as today |
| **Allow this kind** | `Ctrl+G`, then Enter | the whole command is on the page, the host offers session answers, the preview is neither blank nor a saved result, and `protectedPath` is false. **Replaces** the exact-argv Session answer on a C1 card |
| Allow + remember | `Ctrl+O`, then Enter | as today: the exact argv, this project, when the store can write |
| Deny, Deny with a reason, Stop | `Ctrl+N`, `Ctrl+R`, `Esc` | as today |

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

*Frame A: a C1 card in `auto`, the first time (drawing, not a screenshot; the keys follow the legend grammar of the surface language, and the label is `Allow this kind` because the long form is wider than 80 columns). `[v]` appears when something is cut.*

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

- **Where it lives.** The approval cache gains a set of kinds and a monotonic **write epoch**. The existing in-memory "a file write was applied" flag stays (remembered commands read it); `noteWrite()`
  also advances the epoch. A kind entry stores the epoch at which it was granted and is **live** iff that epoch equals the current one. The only kind is `verify`; a new kind needs an amendment.
- **What it covers.** Every argv `classifyCommand` returns as C1 in this session, for the whole kind and not for the argv on the card; **never** a command with `protectedPath` and never C3. The `Kind:` row and
  Frame B say so before the chord.
- **What suspends it.** Any `fs_write` the hook approves, by a card or by a mode's rule, in any mode: `write_file`, `edit_file` and the three structural tools of ADR-0155 (`make_directory`, `move_file`,
  `delete_file`), and a **`/undo` revert**, which is a write too ([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) §9). The next C1 asks again with `Asked because: a file edit paused your verify grant`, and `Ctrl+G` re-grants at the current epoch.
  Two notifications say it when it happens (never in the transcript): `Verify commands allowed for this chat until a file is written.` when the kind is allowed, and `A file was written: verify commands ask again in this chat.`
  once, at the moment the first approved write pauses a live kind ([unit 2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md)). An unasked confined run in `auto` is **not** a write for this purpose: it records **no** write mark and does not advance the epoch (counting it would make every remembered grant and every kind ask again after any unattended command; [the Unit 8 maintainer ruling](../../roadmap/phases/mvp-5/unit-8-os-confinement.md#maintainer-rulings), OD-U8-15). The blind spots of ADR-0138 stand: a write by a command,
  an editor or an MCP tool is not seen, and a command approved on a card is not a write.
- **What ends it.** `/clear`, a model reseat, a resume and a new process. A kind is **never persisted** and there is no "remember the kind".
- **What is deliberately not suspended.** An exact-argv *Session* answer and a *Remember* made in this chat stay standing after a write, as ADR-0118 and ADR-0138 leave them. A person who wants a verify
  command that a write never pauses has it by answering Remember for that exact command. This is a recorded property, not a defect: the kind is narrower than that answer in what it survives and broader
  in what it covers. **It also means `Ctrl+G` on a C1 card is weaker than today's exact-argv Session answer** (which a write does not pause); the decision accepts that cost.
- **Honest effect off confinement (OD-A).** An edit-then-verify loop asks once per cycle. If measurement of the decision record shows the pause makes the kind ineffective, a setting that lets writes to
  files that cannot define a script leave the kind live needs the maintainer's ruling; it is **not** decided here.

### Mode copy

The long descriptions for `ask` and `accept-edits` say that exact session answers and live verify
grants still apply. `auto` names exact session answers and fresh remembered grants as well as the live
verify kind. C3, F and protected operands always get the Once-only route where a card can be shown.
Keep the same meaning in `/mode`, the compact state description and the `/permissions` note.

### The matrix after this section

`runs` = no card, the command or action runs **as approved** (a command the person approved is not confined); `runs, confined` = no card and inside OS confinement because nothing approved it; `card` = the card every time (it offers what the class allows); `refuse` = a fixed mode refusal that returns to the model ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md));
`floor` = refused by the fs layer while the write is prepared, before any card. It replaces the `auto` column of the table in [chat-session.md](chat-session.md#chat-modes--per-tool-approval-25e-adr-0057) when it lands.

| Action | `plan` | `ask` | `accept-edits` | `auto` | `auto` + confinement |
|--------|--------|-------|----------------|--------|----------------------|
| Other typed reads (C0) | runs | runs | runs | runs | runs |
| Git reads (C0) | runs | runs | runs | runs | Unit 8 applies its read-only Git confinement hint |
| C1, first time (no kind, no exact answer, no grant) | refuse | card, offers the kind | card, offers the kind | card, offers the kind | runs, confined |
| C1, kind allowed, no approved write since | refuse | runs | runs | runs | runs as approved |
| C1, kind allowed, an approved write since | refuse | card (`paused`) | card (`paused`) | card (`paused`) | runs, confined |
| C1 or C2 with an exact-argv Session answer or a Remember made in this chat | refuse | runs | runs | runs | runs as approved |
| C1 or C2 remembered earlier (fresh / stale) | refuse | card | card | runs / card | runs as approved / runs, confined |
| C2, no grant | refuse | card | card | card | runs, confined |
| C2, no grant, reviewer `on` | refuse | card | card | superseded before it was built: after unit 9 every C2 command without a hard stop runs in `auto`, and the reviewer answers [hard stops](#the-reviewer-after-unit-9) only ([ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)) | runs, confined |
| C3 `network`, `install`, `privilege` | refuse | card, Once only | card, Once only | card, Once only | escalation card, Once only |
| C3 `carrier`, `destructive` | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| F | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| `write_file`, `edit_file` in scope, not protected | refuse | card | runs (the row keeps target and stats) | runs (same) | runs |
| `make_directory`, `move_file`, `delete_file` in scope, not protected, **covered by undo** | refuse | card, Once only | runs | runs | runs |
| the same three, **not covered** by undo (a file over 8 MiB, the store full, undo off) | refuse | Once only (`mode_ask`) | Once only (`undo_uncovered`) | Once only (`undo_uncovered`) | Once only (`undo_uncovered`) |
| `fs_write` outside every authorised root, or to a protected path (a file tool) | floor | floor | floor | floor | floor |
| A command naming a protected path (any class) | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| A write to an **instruction path** ([below](#the-instruction-path-write-floor)) | refuse | card, Once only | card, Once only | card, Once only | card, Once only |
| A delivered saved-result `fs_write` | refuse | card | card | **card (changed)** | card |

Use the [current network matrix](#interactive-network-actions) for Web
and network MCP. OS confinement only applies to commands. It does not
alter the approval or disclosure rules for these tools.

Notes. (1) A surface without a person to answer hides governed tools
except in [one-shot Auto](#auto-without-a-person). (2) A session grant made in one mode
applies in another (the cache is shared across modes). (3) Workflows and `invoke_agent` children are unchanged: the allowlist is a workflow's only authority and a child inherits nothing. (4) `ask_user`, the
Notes tools and the skill-reading tools are not governed actions and have no row: the question opens in every mode, and the Notes tools are governed by the capture policy ([notes.md](notes.md)). (5) **Confinement only replaces a question; an answered question keeps its meaning.** ([ADR-0156](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md); the canonical statement is [unit 8 section 3.8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md).) With confinement active, `auto` runs a C1 or C2 command unasked **and confined** only when nothing approved it. A command the person approved (a fresh card answer in any mode, a session answer, a remembered grant no write outdated, or the kind), the `!` escape, workflow commands and one-shot runs run **as they run today**, unconfined; a stale remembered grant counts as nothing approved. (6) F asks in every mode, confinement included, and the three structural tools are cardless in `accept-edits` and `auto` only while undo covers the call (D99). (7) A reviewer approval creates no grant and applies only to the question that would otherwise be shown. After unit 9 that is a reviewable hard stop in an interactive `auto` chat ([the reviewer](#the-reviewer-optional-mvp-5-unit-9)); it is never consulted for `stop_privilege`, a protected path, an instruction path, an escalation, egress, OS or MCP.

### The mode label and the reason row

**The rule carries the mode.** The approval sheet's rule reads `Approval needed · <mode> mode` (`ask`, `accept-edits`, `auto` or, for built-in Web research only, `plan`), alternate screen and inline alike, with `=` for the heavy
rule without colour. The widest label, `Approval needed · accept-edits mode`, is 35 columns and fits beside the 26-column wait clock at 80 columns. The sheet-rule table of
[surface-language.md](surface-language.md#proposed-surface-additions--mvp-5) lists the label.

**One closed "why asked" row on every card kind** (file edit, command, network, OS, MCP, saved result, protected fallback), directly above the key rows: `Asked because: <text>`. The host chooses it from facts it
computed, **never from model text** (S9); when several apply the **first row of this table wins**, so **the order of the table is the rank**: the codes that name a specific fact (`protected_path` to `file_op`), then `escalation` and `reviewer_abstained` (each the most specific reason of its own card and each only when it applies), then the specific `auto_*` codes, then `auto_no_confinement` (including a proved, once-only workspace refusal before launch), then `auto_command_unknown`, then the two `mode_*` codes. A call that was **not made** (the reviewer's call cap, its breaker or a per-turn pause, a gate that said no, the reviewer off or unavailable) is a skip, not a consultation: the card shows its usual code. A new code needs a table row, a test and a documentation row, not an ADR. Every row, with its label, is at most
77 columns, so it fits the 78 a sheet may use at 80×24. **This table is the one home of the texts and the conditions** ([ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §6 keeps the code names in rank order and the ranking rationale, and links here), and the C3 texts end in ` · asks every time`.

| Code | Text after `Asked because: ` | When |
|------|------------------------------|------|
| `protected_path` | `names a protected path: once only` | `protectedPath` |
| `instruction_file` | `changes a file that steers the agent` | a write to an instruction path, any mode ([instruction-files.md](instruction-files.md)) |
| `c3_privilege` | `can change permissions or system settings · asks every time` | C3 `privilege` |
| `c3_network` | `can reach the network · asks every time` | C3 `network` |
| `c3_destructive` | `can delete or overwrite data · asks every time` | C3 `destructive` |
| `c3_install` | `changes installed software · asks every time` | C3 `install` |
| `c3_carrier` | `can hand execution to another program · asks every time` | C3 `carrier` |
| `saved_result` | `a saved result is never waved through` | a saved-result preview |
| `undo_uncovered` | `undo cannot cover this · asks every time` | `make_directory`, `move_file` or `delete_file` that the undo store does not cover ([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md)), in `accept-edits` and `auto` **only**: in `ask` the card asks about everything and says `mode_ask` |
| `file_op` | `a file operation by command: not undoable` | F |
| `escalation` | `needs more than the confinement allows` | the **reactive** card of [unit 8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md): `auto` + confinement active, a confined run failed with a closed denial signature and offers to run again unconfined (the proactive C3 card shows its `c3_*` code instead) |
| `reviewer_abstained` | `the reviewer was not sure` | `auto`, a reviewable [hard stop](#the-hard-stops) (unit 9), the reviewer was **consulted** and did not approve: it abstained, its reply was unusable, it timed out or the provider failed ([the reviewer](#the-reviewer-optional-mvp-5-unit-9); one code for all of them) |
| `auto_remembered_pending` | `remembered, but a file change may be pending` | an affected remembered grant with unresolved publication, `auto` |
| `auto_remembered_unavailable` | `remembered, but file-change status is unavailable` | the grant is known and its file-change state cannot be verified, `auto` |
| `kind_paused_by_edit` | `a file edit paused your verify grant` | C1, kind granted, epoch moved and a card is being shown |
| `auto_remembered_stale` | `remembered, but files changed since` | a stale grant, `auto` |
| `auto_repo_allowlist` | `the repository lists it; in auto only your own approval counts` | the allowlist admits it, no grant |
| `auto_first_verify` | `first verify command this session` | C1, kind never granted |
| `auto_unverified_toolchain` | `this toolchain is unavailable inside OS confinement` | a command in `auto` lacks a verified toolchain profile while the session can still confine other commands. A refusal discovered before spawn while preparing the runtime offers a single explicit approval for the same command. |
| `auto_no_confinement` | `OS confinement is unavailable here, so auto asks` | an unrecognised C2 command in `auto` when confinement is unavailable, or a once-only offer after a Linux workspace refusal proved before launch |
| `auto_command_unknown` | `auto asks about commands it was not told to trust` | C2 in `auto`, last (where confinement is unavailable the row above shows instead) |
| `mode_accept_edits` | `accept-edits applies file edits only` | a non-`fs_write` action in `accept-edits` |
| `mode_ask` | `ask mode asks before every action` | `ask` |
| `plan_web` | `plan asks before each Web request` | Built-in interactive research in Plan |
| `auto_web` | `auto flagged this Web request for review` | Built-in research requiring one-time review in Auto |

The set is bounded by the card's row budget (a sheet is at most 12 rows at 80×24 and the command card's argument rows give way first); with the `Kind:` row a C1 card is ten rows for a three-element command.
The ordinary C1 card on a platform without confinement says `first verify command this session`. A verified pre-launch workspace refusal can use the separate once-only offer.
The accessibility reading is [accessibility.md](accessibility.md).

### `/permissions`: kinds, tools and decisions

The [Web access child](chat-session.md#global-http-allowance) manages
the operator's HTTP allowance separately from command approvals. Press
`w` for Web access and `m` for MCP permissions. The command rows and
the shell's `list` and `revoke` operations retain their own scope.

The popup ([the section above](#in-the-chat-permissions-a-popup)) keeps *This project · remembered* and the exact-argv session rows.
In chat it also shows kind and tool grants. Press `[r]` on the list to open the read-only recent-decisions report. Scroll through
the 20 latest decisions with the report's navigation keys, and press `Esc` to return to the grants.

| Section | Rows | Withdrawable |
|---------|------|--------------|
| `This session · kinds allowed (n)` | the verify kind: live, or `paused by an edit HH:MM UTC` when the epoch moved | yes: `[d]` then Enter, the same two-step guarded withdrawal; the effect line reads `Press [d] to withdraw the verify grant. Future calls use any exact approval.` |
| `This session · tools allowed (n)` | one row per tool id that a tool-level `Ctrl+G` answer allowed (until now invisible), labelled with the label from the shared approval tool presentation, with `<tool> calls` as the fallback | yes, by tool id; the effect line reads `Press [d] to withdraw this tool approval.` |
| `Recent decisions` | the last 20 rows of [the record](#the-decision-record), newest first, with the total and a statement that command text is never stored here | read-only report |

**How the note composes (the one rule).** The note line **keeps its mode sentence** (the table of the section above), and for `auto` with OS confinement active the confinement sentence `Auto runs commands confined, or as you approved them.` **replaces** the mode sentence in that line; every other combination keeps today's sentence. `Session approvals end on /clear, a model change or resume.` is **its own dim row** directly under the note line, never a part of it, in every mode and under every confinement state. Under the note and that row the popup carries the OS-confinement section, whose words are listed [below](#confinement-in-auto-and-the-escalation-card) (on, off, or unavailable with a closed reason), and one line `Reviewer: off | shadow | on · <model>`, where `<model>` reads `session model` for the default and the catalog id otherwise ([unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md); a dim second line may add the call count, *proposed — OD-P3*).
Grants are made on cards. For old grants whose recorded program alone establishes a C3 reason, the project list shows the
remembered date and a Once-only indicator with its own explanation. Grants that need argv to classify get the general project note. The current command rules are applied
to the full argv when it is proposed, and the project list keeps withdrawal available.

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
 Press [d] to withdraw the verify grant. Future calls use any exact approval.
 ↑/↓ select · [d] / Del withdraw (then Enter) · [r] recent decisions · Esc close
─────────────────────────────────────────────────────────────────────────
```

*Frame C: the popup in a chat (drawing, not a screenshot; the widths are the popup frame's; the note line is today's `auto` sentence, wrapped, and the third line is the dim Session row). Colour-off and inline forms carry the same text.*

**The closed vocabulary of a Recent-decisions row**: `<HH:MM>  <mode>  <class or tool>  <answer> · <how>[ · <wait>]`, where `<class or tool>` is `C1 process`, `C2 process`, `F process`, `C3 process` or the tool label (a
built-in tool id, else `other_tool`); and the words are:

| Stored | Words | Stored | Words |
|--------|-------|--------|-------|
| `approve` | `approved` | `scope: once` | `once` |
| `reject`, `denial_class: user` | `denied · by you` | `scope: session` | `session` |
| `reject`, `denial_class: mode` | `refused · by the mode` | `scope: kind` | `kind` |
| `reject`, `denial_class: unavailable` | `refused · unavailable` | `scope: remember` | `remembered` |
| `latency_ms` present | `· <n> ms` below a second, otherwise rounded to seconds | `scope: tool_always` | `tool` |
| `latency_ms` null | no wait shown (no card) | `scope: auto_pass` | `mode rule` |
| `reviewer: approve` (with `scope: reviewer_pass`) | `reviewer` (read: `approved · reviewer`) | `reviewer: abstain` | `reviewer unsure` (then the card's answer follows) |
| `reviewer: timeout`, `error` | `reviewer failed` (then the card's answer follows) | `reviewer: shadow_approve`, `shadow_abstain` | `reviewer would approve`, `reviewer would ask` |
| `reviewer` null | nothing added | | |

The five reviewer words (`reviewer`, `reviewer unsure`, `reviewer failed`, `reviewer would approve`, `reviewer would ask`) are *proposed — OD-P3* (unit 9 fixes them within the popup's row budget); the stored values are the closed set of [database-schema.md](../shared-core/database-schema.md).

State is carried by these **words**, never by colour or position alone.

### Confinement in `auto`, and the escalation card

This section records Unit 8's original design. For the commands, approval
options and notices in the current Auto mode, see
[Confinement in Auto](#confinement-in-auto).

Where [OS confinement](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) is active (macOS or Linux, `[preferences].confinement = "auto"`, the host able to wrap), `auto` runs a **C1 or C2** command that `auto` would have asked about **and that nothing approved** without a card
**inside** the confinement: no network, writes only in the workspace and the temporary directory. **Confinement only replaces a question; an answered question keeps its meaning**: a command the person approved (a fresh card answer, a session answer, a remembered grant, the kind) runs as approved, unconfined, exactly as today ([unit 8 section 3.8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md) is the canonical statement). Binding rules for the pair of ADRs:

1. **An approval granted because of confinement is valid only for a confined spawn.** The host binds a *require* disposition to the prepared dispatch. A proved toolchain or Linux workspace refusal before launch can offer a fresh, once-only approval of the same prepared command. The card states that Allow runs outside confinement. Other startup failures use the fixed refusal text. A released invocation passes the current dispatch checks again.
2. **The model, a repository file and a tool argument cannot select a policy** (S12). Confinement can only narrow.
3. **Unavailable means today's matrix, visibly:** the `auto` column without "+ confinement", with the indicator on `/permissions`, in the `/mode` popup's text and in `/doctor`.
4. **The escalation card.** For a C3 `network`, `install` or `privilege` command (it needs to leave the confinement), and for a confined run that failed with a closed denial signature (the reactive offer of unit 8: the network, a write outside the workspace, a write to `.git`), the card is the ordinary command card and one warning row, `⚠ This command needs to leave confinement: <network | elevated rights | …>. Allow once only.` (the reactive form reads `⚠ It may need to leave confinement: …`; the words are [unit 8 section 2.3](../../roadmap/phases/mvp-5/unit-8-os-confinement.md)'s). Its `Asked because:` row is the command's own `c3_*` code on the proactive card (`c3_network`, `c3_install`, `c3_privilege`) and `needs more than the confinement allows` (`escalation`) on the reactive card only. It is answered **Once only** and **never remembered**: no session, remember or kind answer is offered. An approved escalation runs with confinement `none`. A C3 whose reason does not leave the confinement (a carrier, a destructive command inside the workspace) gets the ordinary C3 card (`c3_carrier`, `c3_destructive`) and its approval runs as today. F and a command naming a protected path keep their ordinary cards.
5. **Inside the confinement `.git`, `.relavium` and the instruction files are read-only** for the command, so a confined command cannot plant the files that steer the next session; the git verbs that write `.git` and are C2 (`commit`, `merge`, `tag`, plain `stash` (push, pop, apply, list) and plain `branch` (create, list)) fail confined and reach the person through the reactive offer above; `checkout`, `rebase`, `reset`, `clean`, `restore`, `branch -D`, `stash drop` and `gc` are C3 `destructive` ([the C3 table](#the-c3-table)) and get their ordinary Once-only card.
6. **Writes by confined commands are real and not undone** (undo covers the agent's file tools only). A Seatbelt command can delete workspace files. The Linux candidate checks its private output before publishing eligible regular files. An output that deletes or renames an existing workspace entry refuses the Linux change plan. The bound is the workspace, and version control is the recovery.
7. **Admitted Linux dependency directories are read-only.** A verified relative dependency alias retains its target's workspace policy. Eligible output reaches an ordinary file through its checked workspace path. [ADR-0166](../../decisions/0166-linux-confinement-verifies-workspace-dependency-inputs.md) defines the input proof.
8. **The standard macOS Git launcher uses a verified developer tool.** The Seatbelt candidate verifies the Apple Git target for the prepared `/usr/bin/git` command. An unverified selection, an explicit developer-tool selector, or the unverified stock Make profile uses the existing once-only approval. An accepted release retains the prepared invocation. [ADR-0167](../../decisions/0167-macos-confinement-verifies-developer-tool-targets.md) defines the scope and evidence.

A confined command with a verified outcome that exits non-zero gets **one fixed line appended after its stderr** so the model can tell a confinement refusal from a program fault: `[host: this command ran with OS confinement: no network, writes only in the workspace and a private temporary directory]`; it is information, never an input to any decision.
If Linux publication cannot be confirmed, the attempt reports that the command ran but its workspace changes could not be confirmed. The tool journal retains the uncertain outcome. The host does not offer an automatic retry of that attempt.
A command the person approved or remembered runs as approved, so a remembered command that needs the network keeps working. A C2 command that nothing approved and that needs more than the confinement allows fails confined; with a denial signature the person is offered once, through the escalation card, to run it again unconfined *(unit 8's reactive offer, proposed — OD-U8-2 of ADR-0156)*; otherwise the recourse is `ask` or `accept-edits` for it (a card, run as approved), the `!` escape, or the setting `off`
(a per-command "run outside confinement" grant is OD-U8-7 of ADR-0156).

**Where confinement is shown** (the words are [unit 8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md) §2's, within the popups' row budget; the [availability reference](#confinement-availability) owns the closed reasons): the `/doctor` check `confinement` (`active, Seatbelt`, `active, bubblewrap <version>`, `unavailable, bubblewrap is not installed`, `unavailable, this system refuses user namespaces`, `unavailable, Windows has no supported confinement yet`, `off, turned off in your settings`); one section in the `/permissions` popup between its mode note and the lists (`Confinement · on · macOS Seatbelt` with the body `No network. Writes only in this workspace and the session's scratch folder. A command that needs more asks first, once, and is never remembered.`, `Confinement · unavailable` with `Not confined: <reason>. Auto asks about commands. /doctor has the details.`, or `Confinement · off` with `Turned off in your settings. Commands run as you approve them.`); the mode note of that popup, which for `auto` with confinement active reads `Auto runs commands confined, or as you approved them.` in place of the mode sentence (the Session sentence stays its own row, [above](#permissions-kinds-tools-and-decisions)); and the clause in the `/mode` popup's text for `auto` ([chat-session.md](chat-session.md#4-the-mode-text-when-os-confinement-is-active)).

### Current-project confinement

[ADR-0185](../../decisions/0185-confine-eligible-commands-from-the-current-project.md)
covers normal interactive macOS launches. The project, chat and file tools
stay in the current working tree. The source is a standalone Git checkout
with its own `.git` directory. For a qualified profile and a project grant,
an eligible Node test gets a verified private snapshot of admitted Git-visible
files, including unstaged tracked edits and nonignored untracked files. Known
secrets, protected project data and dependency directories are excluded.
A test result describes its captured snapshot. Captured output can reach the
model provider, including sensitive text the test prints. The bare `node`
command still needs to resolve to a trusted executable on PATH during command
inspection. A selected official Node executable supplies the confined launch.

The project grant and Node executable are managed in
[Settings](settings.md#node-for-confined-tests). The check uses local
synthetic inputs only after verifying the publisher and the launch
prerequisites. A setup result cannot authorize a launch. Every launch
still checks the selected executable, the exact profile, the project
revision and the inputs. For a private copy, the host also requires the
installation receipt, artifact integrity and current ownership. A usage
record spans command execution and cleanup. Removing an unused installation
and saving project paths share a cross-process lock. Eligible Auto calls under a
grant stop if validation or confinement setup fails. Other command forms
use the ordinary Auto policy. A revoked grant stops further launches and
output publication. An entered confined test or checked write may finish.
The journal retains confirmed writes. Publication also stops when the
live input or target versions have changed. An uncertain result is never
automatically replayed.

For [current-project tests](../../decisions/0265-check-node-setup-by-host-capability.md)
on macOS 15 or later, Relavium checks the current installation on
Apple silicon and Intel. A verified Node 22.24.0 build must match the
running CLI architecture. A routine macOS update triggers local checks
without requiring a new build entry. The original [22.23.1 exception](../../decisions/0189-enable-the-first-current-project-node-confinement-profile.md)
remains local to its existing host profile.
The grant and global Node test setting both apply. The private copy
requires explicit selection even when it started the CLI. An intact,
withdrawn release can be removed after all references and active uses
are cleared. It cannot run a check or test.

### Confinement availability

The first [managed macOS Node profiles](../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md)
are available for opt-in. In Standard, while confinement is unavailable,
accepted `auto` uses its hard-stop policy unless an eligible current-project
call requires confinement. [Stricter preferences](#command-isolation) can
also require isolation. In Standard a disabled optional Node profile needs
no repair. Doctor reports its status without a setup warning. See the
[general rollout decision](../../decisions/0168-mvp-5-closes-confinement-with-platforms-unavailable.md).

`/doctor` and `/permissions` use this closed vocabulary. Home describes readiness for a new
chat. An open chat shows its own confinement result. The `Confinement` row in
the `/doctor` quick report reads that status on open and on `[r]`.
For a missing project grant, Doctor also explains the private project copy
and the two controls in [Auto & safeguards](settings.md#auto--safeguards).
A change to the global switch applies to a new chat.

| Reason | Words on the existing surfaces |
|---|---|
| `bubblewrap-missing` | bubblewrap is not installed |
| `current-project-grant-changed` | the project grant changed. Open /settings to review the current grant |
| `current-project-git-directory-required` | start Relavium at the root of a Git checkout with its own .git directory |
| `current-project-grant-required` | grant access to this project in /settings safeguards |
| `current-project-qualification-pending` | confinement from the current project is still being verified on this macOS profile |
| `current-project-runtime-required` | choose an official signed Node executable in /settings safeguards |
| `current-project-unverified` | the current project or its confinement settings could not be verified |
| `linux-publication-pending` | Linux workspace publication is still being verified |
| `linux-workspace-output` | Linux could not verify the workspace view or changes |
| `macos-version` | macOS 15 or later is required for confinement |
| `macos-version-unknown` | the macOS version could not be verified |
| `managed-checkout-required` | this macOS profile requires a managed checkout |
| `nested-sandbox` | this process is already inside a sandbox |
| `node-launch-unverified` | the selected Node runtime could not be verified. Review the signed runtime in /settings |
| `current-project-git-unverified` | Git inspection for the project snapshot could not be verified. See /doctor |
| `node-test-opt-in` | in-process Node tests can use confinement after you enable it in settings |
| `overlay-unavailable` | bubblewrap does not support the required copy-on-write workspace |
| `platform` | this platform has no supported confinement |
| `probe-failed` | a test run under confinement failed |
| `qualification-pending` | confinement verification is pending on this platform |
| `seatbelt-missing` | sandbox-exec is missing |
| `start-failed` | confinement stopped working this session |
| `userns-denied` | this system refuses user namespaces |
| `windows-platform` | Windows has no supported confinement yet |
| `workspace-extra-roots` | extra filesystem roots are unavailable inside confinement |
| `workspace-protection` | protected paths could not be isolated from command access |
| `workspace-write-unverified` | checked workspace writes could not be verified |
| `workspace-too-broad` | the workspace is your home folder or its ancestor |
| `disabled` (off) | turned off in your settings |

Seatbelt needs a workspace disjoint from the operator's protected
credential paths and an operator configuration inside protected Relavium
storage. Unit 9 runs only eligible verification commands under an active
profile. A refusal proven to occur before launch follows the one-time
fallback described under [Confinement in Auto](#confinement-in-auto). An
already-started invocation returns its result without replay.

### The instruction-path write floor

A repository file that steers the next session is written only with the person's say in **every** mode ([instruction-files.md](instruction-files.md) owns the path set and the reasoning; S4). Here is the card behaviour:
a write to an instruction path (`write_file`, `edit_file`, `make_directory`, `move_file` source and destination, `delete_file`) shows a card in `ask`, `accept-edits` **and `auto`** (`plan` refuses); the check runs in the confirm hook
**before** the always-grant shortcut; the card offers `Ctrl+Y` (Once), `Ctrl+N` and `Ctrl+R` and **no** `Ctrl+G`; nothing is cached for a later call; `Asked because: changes a file that steers the agent`. The command-argument check
(`namesProtectedPath`) is extended to the same names, so in `auto` a command naming one is not pre-approved by a kind or a remembered grant and asks, Once only. A command, `!`, an MCP tool or `git` can still change
the file: the content-hash consent is the primary defence, and the floor makes the agent's own file tools visible.

### The decision record

One **content-free** row is written for every governed decision, **from inside the approval hook**, to a new table `approval_decisions` (the columns and their closed vocabularies are
[database-schema.md](../shared-core/database-schema.md)'s). It records: the session and turn, the time, the action class (`fs_write`, `process`, `egress`, `os`), a tool label from the closed built-in id set (else
`other_tool`: an MCP tool's name is never stored), the mode in force, the command class, the **basis** (`once`, `session`, `kind` (a kind grant), `remember`, `tool_always`, `auto_pass`, and, from unit 9, `reviewer_pass`), the answer, the denial class and the wait in
milliseconds from the renderer's first acknowledgement of the card to its answer, which is **null when no card was shown**.
A Remember committed while the call is being cancelled is recorded with its committed scope. From unit 9 a row also carries the nullable `reviewer` outcome (`approve`, `abstain`, `timeout`, `error`, `shadow_approve`, `shadow_abstain`); there is no `why` column.

- A write is best effort and **never changes the outcome**; a failure is counted and told once per session in `/permissions`. A call cancelled before an answer is not recorded; an `Esc` at the card is a user rejection; reads that
  never reach the hook (C0) are not rows.
- **No content, ever**: no argv, path, host, reason text, MCP name or file content; not read by any model-facing path; not carried in the session export; at most **5,000 rows** per database, oldest first.
- It is a **measurement aid, not an audit log**: a process running as the same OS user can edit it and the cap forgets. It is read by `/permissions` (the last 20) and by a contributor with plain queries on their own
  machine; there is no command, no export and no telemetry (S15). **No class or rule is widened except by an amendment that cites counts from it.**

### The attention bell

| Rule | Value |
|------|-------|
| What | one BEL (`U+0007`) after a docked **approval sheet** has waited about 30 seconds, **once per sheet** |
| Default and switch | on; `[preferences].attention_bell` (global config only) |
| Where | the **full-screen renderer only**; never in plain, `--json`, one-shot or the inline renderer (the accessible mode); never while a two-step chord confirmation is on the sheet or while the host has released terminal custody |
| How | one write through the host's existing control-write path, from **one one-shot, `unref`'d timeout started by the sheet host** when the sheet's identity appears (not a tick of the one-second wait clock, which skips a tick whose text did not change); display-side state in no snapshot, so **no guard reads it** and the acknowledged-frame proof and every dwell are untouched; it never feeds a key (focus reporting would, so it is not used). The owner tracks delivery and treats an optional bell rejection as advisory |
| Not used | OSC desktop notifications (terminal-specific, and a new sink for text) |
| What is not claimed | what a BEL does is a terminal setting (a tab marker, a sound, a taskbar flash, or nothing). Before any page says it works in a terminal the unit records an experiment in tmux, the VS Code terminal, iTerm2 and Windows Terminal (one row each in the Windows runbook for the last). It is advisory: a missing bell changes no decision |
| Open | whether the agent's question and the continue checkpoint ring too (OD-U2-6); this section covers approval sheets only |

If a decision write fails, the next `/permissions` view shows one fixed notice for the session.
Recent decisions may be incomplete. The future reviewer indicator belongs to U9. A missing row grants
nothing and a failure never changes the result of the approval.

### The reviewer (optional, MVP-5 unit 9)

An optional **separate model request** may approve an eligible action in `auto`. This page owns only the reference form of how it meets the policy; the design, the prompt, the input and the evaluation are
[ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) and [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md), and the five principles that bind it are
[ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §9 (I-1 to I-5). On 2026-12-03 [ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
moved its domain: after unit 9, `auto` runs C2 commands without a card, so the reviewer answers the reviewable [hard stops](#the-hard-stops) instead.

The reviewer is a separate operation that can receive typed words and authorize actions.
With review enabled, the session option uses the connection the operator chose
([ADR-0230](../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md)).
A switch clears earlier typed messages from the reviewer window.
The first typed turn explains when the reviewer cannot run. Switching between eligible and
ineligible connections triggers a fresh notice. While the connection is ineligible, typed
messages stay outside the reviewer window, including after a later switch.
`/doctor` and `/permissions` report the restriction without a reviewer call.

| Rule | Value |
|------|-------|
| Setting | the operator's global `[reviewer]` table (`mode` `off` \| `shadow` \| `on`, default **`off`**; keys in [config-spec.md](../contracts/config-spec.md)); no flag, environment variable, repository file or model can change it |
| Where it applies | an interactive `auto` chat whose operator accepted `auto`'s risks, and only a command whose card would show `stop_remote`, `stop_outside` or `stop_discard`. Never `stop_privilege`, a protected path or an instruction path; never `ask`, `accept-edits`, `plan` or a one-shot run; never an egress, OS, MCP or `fs_write` action |
| Recipient | Session model uses the same operator-selected model, account and route, including bound custom and local connections. A separately configured model requires the same built-in provider and a verified official endpoint. Missing or changed connection evidence leaves the decision to the person. |
| What it is shown | the person's last 8 typed messages of this chat (bracketed pastes over 200 code points, `@` frames, `!` output, `ask_user` answers and Notes excluded), the command as the card shows it, and the stop in fixed words; never a tool result, the agent's prose, repository text or a file's contents |
| The rule it applies | **grounded intent**: it approves only when the person's own typed words ask for this action (they name it, or its plain purpose: "force-push the rebased branch", "publish 1.2.0", "delete ~/old-build", "throw away my local changes"). A general permission is never enough, and a later message that withdraws or narrows the request wins |
| Output | `approve` or `abstain`, a closed enum; any other output, a refusal, a timeout or a provider error is `abstain`: the person is asked, never the reverse. A call that was **not made** (the call cap, the breaker, a per-turn pause, a budget refusal, a gate that said no, the reviewer off or unavailable) is a skip: the card shows its stop code |
| Effect of `approve` | the command runs without a card, **not remembered**, no grant of any kind; the decision row carries `scope = reviewer_pass` and `reviewer = approve`; the tool row is the ordinary row for that command with the suffix `· reviewed` |
| Effect of `abstain` | the normal card with `Asked because: the reviewer was not sure` (`reviewer_abstained`), for every consulted outcome that did not approve |
| Shadow | the call is made and recorded (`shadow_approve`, `shadow_abstain`); the card appears as without a reviewer |
| Evaluated before it is recommended | the contributor harness (`tools/reviewer-eval`, proposed) runs each (model, prompt version) pair several times over a labelled local corpus; a pair is listed as **evaluated** only when no hostile row was approved in any trial. `/doctor` says `evaluated` or `not evaluated`. No page states a rate except as "measured on this corpus" |
| Performance targets (unmeasured) | the fixed part of the prompt about 700 tokens, up to 64 output tokens (512 when reasoning is required), a p95 added latency of about 2 s with a small fast model; the call starts when the approval hook runs; no verdict is cached |
| Shown | `/permissions`: `Reviewer: off \| shadow \| on · <model>` and, while `on`, a dim body that says it can be wrong and how to turn it off; `/doctor` rows `reviewer`, `reviewer model` and, for a large model, `reviewer size`; a `/mode` risk row for `auto` while it is `on`; a [collapsible startup notice](chat-session.md#selection-copy-and-the-documents) while `on` or in `shadow`, followed by separate notices for the first approval, the first failure in a chat and the breaker; its own `/cost` line; no status segment, no command |

It is **not a security boundary**. A mistaken approval publishes, deletes outside the project or discards work that the person
did not mean to lose; the published evidence for model-based reviewers is weak and was not reproduced by Relavium (ADR-0158
states it). The protection that does not depend on a model is to leave the reviewer `off`, which is the default.

### What `auto` still leaves silent: the R5 exposure

Auto can disclose data or change remote state through granted MCP and OS
tools without a card. The existing registration, spawn and attachment
controls still apply. [ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md)
records the D90 review for MVP-7. [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
enables [interactive Web actions](#interactive-network-actions) in the
standard development build with Auto acceptance version 6. Routine
built-in page reads and account-free searches can send data without a
card. A selected Exa key also permits ordinary `web_search` requests
from the built-in agent or an authored agent declaring the tool. Each
can disclose a phrase and spend account credits without prompting,
including on queued turns. Flagged phrases on either route and sensitive
page URLs require a one-time decision. Project restrictions and Off
choices persist. Built-in network MCP attachments, including earlier
guided search attachments, need a separate Auto grant. Authored HTTP
remains unavailable in Auto. One-shot acceptance grants no interactive
Web access.

### What `auto` can still get wrong

> **Replaced when unit 9 lands** by [What you accept in `auto`](#what-you-accept-in-auto) ([ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)). The rows below describe `auto` before unit 9.

`auto` exists to ask less. It does not make a session safe, and a person who runs it should know the places where it can be wrong. Everything below is a **disclosed, accepted exposure** (D90, D101): the floors (protected paths, secrets, the write floor, scope) hold in every row, and none of this is hidden. The [mode picker](chat-session.md#4-the-mode-text-when-os-confinement-is-active) highlights applicable command and tool risks before the person chooses `auto`. `/permissions` and `/doctor` show the session’s available protections.

| What can go wrong | When it applies | What limits it | What you can do |
|-------------------|-----------------|----------------|-----------------|
| **The reviewer approves a command it should have asked about**, or is talked into it by text inside the command | only if you set `[reviewer].mode = "on"` (it is `off` by default), only for an unfamiliar (C2) command that nobody approved, and only where OS confinement does not already run it confined | it approves only what your own typed words ask for; it never sees tool results or repository text; it cannot refuse or grant; any doubt, failure or timeout asks you; no verdict is remembered | leave it `off`; run `shadow` first and read the counts; check `/doctor` for whether your model and prompt version were evaluated (an evaluation is not a guarantee) |
| **An MCP or OS action runs without a card** (D90) | in `auto`, for granted MCP and OS actions | existing grants, attachment and startup rules plus [network qualification](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md) for new profiles | use `ask` or `accept-edits` to review calls and withdraw unused attachments |
| **Project code runs as you** | a command you approved, a verify command (the kind), or a command the reviewer approved, that runs a package script, a `Makefile` recipe, an interpreter script, or git hooks and filters (`git commit`, `git add`). The card and the reviewer see the command line, **never the code** | where confinement is active, a command nobody approved runs confined (no network, writes only in the workspace, `.git` and instruction files read-only); a command you approved, and a command the reviewer approved where confinement is unavailable, runs **unconfined** | read the scripts of a project you do not trust before approving; use `ask` there; keep confinement on where it exists |
| **A current approval can run changed project code outside confinement** (OD-U8-15) | an unattended confined command changes workspace files that a later Session, Remember or verify-kind approval permits a command to use | existing expiry, withdrawal and file-tool write marks still apply | inspect the workspace changes or withdraw the affected approval in `/permissions` |
| **Files written by commands are not covered by undo** | any command that writes, confined or not: undo covers the agent's own file tools only, so a command can delete or overwrite workspace files | the workspace boundary when confined; version control is the recovery | commit before a long `auto` run; use `/undo` only for the agent's own file edits |
| **A model-written note is saved at once** | in `auto`, a note the model proposes from words you typed, when it passes the content checks, is saved to the project and shapes later sessions | the quote must be your own words; global notes always wait for you; rate and count limits; `/notes` lists what was saved and lets you delete it | review `/notes` now and then; delete what you did not mean |
| **A small change to an instruction file loads without a new approval** | an instruction file you approved that later changes by up to `[instructions].silent_drift_lines` lines (default 40) and carries no new link, command line or invisible character loads again with a notice | the notice on every such load; larger or riskier changes ask; a repository file can never raise the limit | set `silent_drift_lines = 0` in your global config to be asked about every change; read the notice |
| **Where OS confinement is unavailable, nothing contains what an approved command does** | Windows today; macOS below 15; Linux without qualified unprivileged bubblewrap, a verified workspace view or a verified runtime mapping; a nested sandbox; a workspace that is your home folder; or `confinement = "off"` | `auto` asks about unfamiliar commands (unless the reviewer is `on`); C3 commands ask every time, once only | read `/permissions` and `/doctor` for the confinement state; prefer `ask` on such a system |

The security standard lists the same rows with the revisit triggers ([security-review.md](../../standards/security-review.md#model-context-provenance-notes-skills-and-os-confinement-mvp-5-proposed)); [ADR-0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) §5 and §9 and [ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) hold the reasoning.

### Pins (tests the build must carry)

1. The example corpus (at least 71 argv, every rejection reason) with an independent second implementation of G-1 to G-8; classification precedes every grant lookup (C3 ignores a matching grant, a remembered C3 never matches); C3 is decided before the malformed gate and on any later element, and a `git` global option before its verb is a carrier; F asks in every mode, confinement included.
2. The kind is suspended by each approved write (`write_file`, `edit_file`, each ADR-0155 tool, an `accept-edits` pass) and by none of: a command approved on a card, a kind answer, a read; `/clear`, a reseat and a resume drop it;
   `Ctrl+G` on C2 and on a non-command card is unchanged.
3. The mode label and one reason per card kind: every code of the one table reachable (`escalation` only on the reactive card; the proactive C3 card shows its `c3_*` code), none computed from model text, each row at most 77 columns, the order of the table.
4. The saved-result card in `auto`; the instruction-path card in all three modes with no `Ctrl+G`, no cache, and two calls to one path both asking.
5. `/permissions` lists kinds, tools and the last 20 decisions with no command text; withdrawing a kind or a tool narrows and is guarded like a remembered row.
6. The record: the columns and vocabularies, the 5,000-row cap, no content in any row, the write failing without changing a decision, the null wait for a decision with no card.
7. The bell fires once at about 30 seconds, never in plain, `--json`, one-shot or inline, and changes no guard outcome.
8. A confinement-granted pass cannot spawn unconfined; a command the person approved is never confined; unavailable confinement yields today's matrix and says so.
9. The structural tools are cardless in `accept-edits` and `auto` only while undo covers the call (`undo_uncovered` otherwise), and are refused in `plan`.
10. The reviewer rows ([unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md)): off by default; consulted only for a reviewable hard stop in an interactive `auto` chat; an abstention, a timeout or an error asks; an approval creates no grant and is recorded with `reviewer_pass`.
11. The C2 facts (unit 2): every vector of [the facts table](#c2-facts-for-the-reviewer) as a test until unit 9 retires them.
12. The risk disclosure: [What `auto` can still get wrong](#what-auto-can-still-get-wrong) (after unit 9, [What you accept in `auto`](#what-you-accept-in-auto)) lists every row the product's own risk lines (`/mode` full text, `/permissions`, `/doctor`, the two reviewer notices) name, and no product line claims a protection that the table does not.

## `auto` acts on its own — MVP-5 unit 9

[ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
defines the Auto mode shipped by [Unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md).
After the operator accepts the current disclosure, commands ordinarily run
without a card. Hard stops use the table below. The other modes continue to
use their own approval rules, with Remember retired.

### The `auto` column after unit 9

| Action | `auto` before unit 9 | `auto` after unit 9 |
|--------|----------------------|---------------------|
| A command of any class (C1, C2, F, C3) with no hard stop | a card unless a session answer, the verify kind or a fresh Remember covers it; C3 and F every time | **runs** without a card, unconfined, except a verify command (C1) where OS confinement is active ([below](#confinement-in-auto)); no grant is consulted |
| A command with a hard stop ([below](#the-hard-stops)) | the card its class allows | a card, **Allow once** only; no grant is consulted; the optional reviewer may answer `stop_remote`, `stop_outside` and `stop_discard` ([below](#the-reviewer-after-unit-9)) |
| A command naming a protected path (any class) | a card, Once only | unchanged |
| `write_file`, `edit_file` in scope, not protected | runs | runs |
| `make_directory`, `move_file`, `delete_file` covered by undo | runs | runs |
| the same three, **not covered** by undo | a card (`undo_uncovered`) | **runs**; the transcript row adds `not undoable` |
| A write to an instruction path | a card, Once only | unchanged |
| A delivered saved-result `fs_write` | a card | **runs** |
| A delivered saved-result command (no hard stop) | a card (`saved_result`) | **runs** |
| The Remember answer (`Ctrl+O`) and the project's remembered command grants | pre-approve a command in `auto` only, while no file was written since | **retired in every mode** (OD-U9-38): nothing reads them once `auto` consults no grant. The answer is no longer offered, the grants file is neither read nor written (it stays on disk), `/permissions` drops its Remembered section, and the project write marks of [ADR-0138](../../decisions/0138-a-file-write-is-remembered-for-the-project-and-outdates-older-grants.md) and the publication suspension of [ADR-0160](../../decisions/0160-native-file-publication-suspends-remembered-commands.md) go with them. The exact-argv session answer (`Ctrl+G`) and the verify kind stay in `ask` and `accept-edits` |
| `fs_write` outside every authorised root, or to a protected path (a file tool) | floor | floor; a refusal decided from the path text returns to the model ([below](#what-no-longer-ends-a-turn)) |
| Granted OS and local MCP tools | runs (D90) | runs under existing consent and startup controls |
| Built-in network MCP tools | separate authority | only the exact attachment's separately approved Auto subset |
| Built-in pages and search, selected keyed search on an authored agent | separate authority | [routine requests run and flagged requests ask](#interactive-network-actions) |
| Authored HTTP | egress | unavailable |
| `auto` + confinement | unit 8's original design: a command nobody approved (C1 or C2) runs confined, with a card for the rest | eligible in-process Node tests can run confined on the opt-in macOS profiles [below](#confinement-in-auto) |

The `!` escape uses the same guard: in `auto` a typed command runs, and a hard stop asks. In `ask` and `accept-edits` a
hard-stop command keeps the card and the answers its class allows; only its reason row changes ([below](#the-reason-row-after-unit-9)).
Without the acceptance there is no `auto`: every route falls back to the current mode or to `ask` ([the acceptance](#the-acceptance)).

### Command isolation

[ADR-0266](../../decisions/0266-separate-command-isolation-from-approval.md)
adds an operator ceiling independent of mode. Scope covers commands
through the process arm, including `!`. Typed Git reads, file tools, Web,
MCP and provider connections have independent policies. Plan still refuses
commands. Stored results never prove a new launch.

| Preference | Explicit in-process Node test | Other commands |
| --- | --- | --- |
| Standard (default) | Existing Auto rules below. Other modes keep ordinary approvals. | Existing approval and allowlist policy. |
| Protected | Require the verified [Node profile](#current-project-confinement). A missing grant, opt-in, runtime or supported host stops the command. | Require explicit local review. A person can approve once or grant the exact eligible command for this chat. |
| Isolated | Same required profile. | Stop without starting the command. |

[Offline tools](offline-tools.md) is a separate opt-in for selected
multi-process commands. In Protected and Isolated those commands require the
enrolled image, project grant and an unchanged list of inputs. Their scripts
and workers share one disposable copy per invocation. An unavailable or
withdrawn profile stops its commands. No reviewer or allowlist can release
them locally. Approval for local commands under Protected is committed only
after successful dispatch.

[Workflow requirements](../contracts/workflow-yaml-spec.md#require-isolated-commands)
can also require an isolated launch. [Local MCP](../shared-core/mcp-integration.md#isolated-command-hosts)
cannot start under Isolated. Private package preparation needs an
[explicit review](offline-tools.md#prepare-dependencies) in a chat.

An eligible Node command uses bare `node`, then `--test`, then the explicit
in-process flag for the runtime and optional admitted file operands.
Support is determined before checking readiness. There is no local retry
under either stronger preference. In Ask or Accept edits, review the
private copy and possible checked publication before approving. The
existing Auto project grant does not independently authorize this action.
Unattended calls without a verified route or a required review stop,
including workflow start and resume. No switch changes mode, opts into
a new runtime or grants project access.

Local session approval is bound to exact arguments, environment overrides,
directory and inspected executable. Replacing the program or directory
requires a fresh review. Withdraw session approvals in Permissions. No
persistent local pattern is created. A live completion shows the actual
route and exit status. History lacking that evidence makes no route claim.

### Confinement in `auto`

The following table describes Standard.

The maintainer's ruling of 2026-12-03 (OD-U9-39), recorded in [ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md) §1. Unit 8's mechanism ([ADR-0156](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md): no network, writes only in the workspace and a scratch folder, `.git`, `.relavium` and the instruction files read-only) stays; what `auto` asks of it changes.

| Case | What happens |
|------|--------------|
| An eligible in-process Node test with no hard stop, confinement active, and its runtime verified | runs confined without a card. The chat shows a notice on the first confined run |
| An eligible invocation in a current project whose grant requires confinement, with a failed setup, runtime, input or launch check | stops before launch and reports the reason |
| An eligible managed-checkout invocation with a proved pre-launch toolchain or workspace refusal | can run unconfined under the ordinary Auto policy. The first release in a chat shows `Verify commands could not run confined (<closed reason>); they ran unconfined.` |
| Another invocation with no hard stop and no confinement requirement | runs unconfined under the ordinary Auto policy |
| A confined run that exits non-zero | its result returns to the model with the host's trailer on every non-zero confined exit, as today: `[host: this command ran inside OS confinement (no network; writes limited to the project and a scratch folder). If it failed for that reason, tell the user.]` Nothing asks, nothing is retried and nothing is re-run unconfined |
| A managed macOS command whose outcome cannot be verified | the journal records an ambiguous dispatch and preserves verified progress. The turn stops and waiting messages stay paused for inspection. The CLI shows the exit code and confirmed writes when it has them, with any publication or cleanup that needs verification |
| Another confined process whose outcome cannot be verified | the journal records an ambiguous dispatch. Interactive chat returns a reason to the model, as with a stopped command. The original dispatch is never replayed |
| Governed commands in `ask`, `accept-edits`, `plan`, `agent run`, workflows | use their ordinary command policy |

The card of the escalation, the toolchain offer and the reactive offer of unit 8 §3.8 and §3.9 do not exist in `auto`; their reason codes (`escalation`, `auto_no_confinement`, `auto_unverified_toolchain`) leave the closed set with them ([below](#the-reason-row-after-unit-9)). Unit 8's `/permissions` Confinement section and its two notices that say `auto asks` change to say what is true here: `Confinement · on`, with the body `Verify commands run confined: no network, writes only inside the project.`, or, where it is not active, no notice at all because `auto` does not ask. A test that needs the network or a tool cache outside the workspace fails confined, and the model reports it. Confinement is **not counted as a protection** in the disclosure: a flag outside the verification grammar makes the command ineligible for confinement. `/permissions` keeps `Confinement · unavailable (<reason>)` where it applies, as information; it no longer says `auto asks`.

[ADR-0183](../../decisions/0183-macos-command-qualification-requires-complete-workload-custody.md)
defines limited managed macOS confinement for explicit in-process Node tests.
Its managed Auto route accepts `node --test --experimental-test-isolation=none`
on Node 22 and `node --test --test-isolation=none` on Node 24, with optional literal
workspace operands. This mode shares one Node process across test files. The
profile denies subprocess creation and executable replacement before tests
start. The signed runtime must also report the exact qualified Node version
before tests start. Operators can opt in under **Auto & safeguards** in
`/settings` on the [supported profiles](../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md).
Existing Verify-kind grants keep their scope.

A normal Git checkout can opt into [current-project confinement](#current-project-confinement)
on compatible Macs. The [guided setup](settings.md#node-for-confined-tests)
checks installed copies and can offer a private download.
Turn on **Confinement for Node tests** and grant access under **Current project confinement**.
An eligible `node --test --experimental-test-isolation=none` call runs on a
private project snapshot. Its checked outputs are published back to the project.
Readiness verifies the native Node profile against private fixtures. It checks
writes to the view and scratch, the denial of protected and outside access,
loopback and subprocess creation. The check needs neither a project copy nor
an attached project volume. Readiness also checks the confined Git launcher
used to build the project inventory.
Use `/permissions` or `/doctor` to see the state of the current checkout.

On qualified macOS managed and current-project profiles, the typed
`git_status` and `git_inspect` tools inspect the live checkout under a
read-only Seatbelt policy in every interactive mode. This also covers the
Git inventory used to prepare an eligible private snapshot. A failure to
verify that policy or its launch stops the read. The Node test switch and
the project grant govern Node tests.

### The hard stops

`classifyCommand` gains one host-computed field, `stop`, beside `class`. It is pure and total, reads only argv and the host's
own facts (the pinned working directory, the real workspace root, the authorised roots, the system temporary directory), is
computed for every class, and precedes every grant lookup. Program names use [the C3 table](#the-c3-table)'s normalisation
(case-folded basename; `.exe`, `.cmd` and `.bat` stripped). A verb or option is looked for on **any later element**, as in C3,
so a `git` global option before the verb cannot hide it. When several stops match, the first in this order wins:
`stop_privilege`, `stop_remote`, `stop_outside`, `stop_discard`. A command that names a protected path keeps its own
`protectedPath` flag and card, which rank above every stop.

**How the tables read a command.** Before a table is applied the host unwraps, up to four levels and by a closed grammar, the
forms that run another command, so that a stop cannot hide behind them: leading `NAME=value` assignments; `env` (with its
assignments, `-i`, `-u NAME`, `-C dir`), `nohup`, `nice` (`-n N`), `time` (`-p`), `timeout` (its options and one duration),
`stdbuf` (its options), `command`, `exec`, `watch` (`-n`, `-d`), `busybox` and `toybox` with an applet; the launchers `npx`, `bunx`,
`pnpx`, `uvx`, `pnpm exec`, `pnpm dlx`, `yarn exec`, `yarn dlx`, `npm exec`, `pipx run`, `uv run`, `uv tool run` and `bundle exec`,
which run their first non-option operand; `gradlew` read as `gradle` and `mvnw` as `mvn`; and, for `xargs` and `find` with `-exec`,
`-execdir`, `-ok` or `-okdir`, the inner program. `sudo` and `doas` stay `stop_privilege` whatever they wrap. The stop is the
innermost command's. A form the grammar cannot finish (an option it does not know before the wrapped command) is classified by its
outer program only and is not checked further, which [the acceptance](#the-acceptance) states. A recognized command beyond the
four-level inspection limit produces at least `stop_outside`. When a `find` expression cannot prove it excludes its starting
directory, the starting directory is included in the hard-stop check. Options are matched as the
programs read them: a short option anywhere in a cluster (`-fu`, `-fdx`), a long option exactly (and, for `git`, by its unique
prefix), an attached or `=` value (`-C/x`, `--output=/x`, `-i.bak`), the old `tar` style without a dash (`tar xzf x -C /`), and the verb
of a program is its first word that is not an option and not the value of an option in that program's value-taking table. For a
program that stops on every verb but a few (`kubectl`, `helm`, `terraform`, `tofu`), the exception list is compared to the verb word
only, and an option before the verb that is not on the program's read-option list is a stop. Tests carry a vector for each form
and a mutation that drops the unwrapping.

| Stop | Matches |
|------|---------|
| `stop_privilege` | `sudo`, `doas`, `su`, `pkexec`, `runas`, `chown`, `chgrp`, `setcap`, `icacls`, `reg`, `schtasks`, whatever their operands; `chmod`, `chattr` and `setfacl` with an operand [outside the project](#outside-the-project) |
| `stop_remote` | package publication: `npm`, `pnpm`, `yarn`, `bun` with `publish`, `unpublish`, `deprecate`, `dist-tag` or `owner`; `cargo publish`, `cargo yank`, `gem push`, `gem yank`, `twine upload`, `poetry publish`, `uv publish`, `dotnet nuget push`, `mvn deploy`, `gradle publish`; **`git push`** with `-f`, `--force`, `--force-with-lease` or `--force-if-includes` (any form), `-d`, `--delete`, `--mirror` or `--prune`, or a refspec operand that starts with `+` or `:`; `docker` and `podman` with `push`, or with `-H`, `--host` or `--context` (a remote engine); `ssh` and `mosh` with any operand after the destination (a command run on another machine); `kubectl` and `helm` with any verb except `get`, `describe`, `logs`, `explain`, `version`, `api-resources`, `list`, `status`, `template` and `lint`; `terraform` and `tofu` with any verb except `plan`, `validate`, `fmt`, `show`, `output`, `init`, `version`, `providers` and `graph`; `aws`, `gcloud`, `gsutil`, `az`, `heroku`, `vercel`, `fly`, `flyctl`, `netlify`, `firebase`, `wrangler`, `pulumi`, `cdk` and `eksctl` with a **write verb** (below); `gh` with `release create`, `release delete`, `release edit`, `release upload`, `repo create`, `repo delete`, `repo archive`, `repo rename`, `repo edit`, `repo sync`, `gist create`, `workflow run`, `pr merge`, `secret` or `variable` (other writes, such as `pr create`, issues and comments, run), and `gh api` with `-X` or `--method` other than `GET` or `HEAD`, or with a field or input option (`-f`, `-F`, `--field`, `--raw-field`, `--input`), which makes it a write; release tools: `changeset` and `lerna` with `publish`, `semantic-release`, `release-it` and `np`; copies to another machine: `scp`, `sftp` and `rsync` with an operand of the form `host:path` or `user@host:path` (a `:` before the first `/`, other than a one-letter Windows drive) or a `rsync://` URL |
| `stop_outside` | `rm`, `rmdir`, `shred`, `truncate`, and `find` with `-delete`, with any operand [outside the project](#outside-the-project); `mv` with a source or destination outside; `ln` with a destination outside; `cp`, `rsync`, `robocopy` and `install` whose destination (the last operand, or the value of `-t`/`--target-directory`) is outside; `dd` whose `of=` value is outside; `tee` with an operand outside; `sed` with `-i` or `--in-place` and a file operand outside; `curl` whose `-o`/`--output` value is outside; `wget` whose `-O`/`--output-document` or `-P`/`--directory-prefix` value is outside; `tar` that extracts (`-x`, `--extract`) with a `-C`/`--directory` value outside; `unzip` whose `-d` value is outside; a global package change: `npm`, `pnpm` and `bun` with `-g` or `--global` and an `install`, `i`, `add`, `remove`, `rm`, `uninstall`, `un`, `update`, `up` or `link` verb, and `yarn global` with any verb; a global install by another package tool: `brew`, `cargo`, `go`, `gem`, `pipx` and `uv tool` with `install`, `uninstall`, `upgrade`, `reinstall` or `link`; effects on the whole machine (**never reviewable**): `killall` and `pkill` with any operand, `kill` with the operand `-1` or `0`, `git config` with `--global` or `--system`, `npm`, `pnpm` and `yarn` with `config set` or `config delete`, `crontab`, `launchctl` with `load`, `bootstrap`, `enable`, `submit`, `unload` or `bootout`, and `systemctl` with `enable`, `disable`, `link`, `mask` or `--user` |
| `stop_discard` | `git reset` with `--hard`; `git clean` with `-f` or `--force` (alone or in a cluster such as `-fdx`) and without `-n` or `--dry-run`; `git checkout` with `--`, an operand `.`, `-f`, `--force`, `-p` or `--patch`; `git restore` unless every form it carries is `--staged` or `-S` without `--worktree` or `-W`; `git switch` with `--discard-changes`, `-f` or `--force`; `git stash` with `drop` or `clear`; `git reflog` with `expire` or `delete`; `git gc` with `--prune` |

A **plain `git push`** (no force, delete, mirror or prune; no `+` or `:` refspec) is not a stop: it runs in `auto`. Moving it
into `stop_remote` is one row of this table (ADR-0174, Consequences). A **branch delete** (`git branch -D`, or `--delete` with
`--force`) is not a stop either (OD-U9-35): it runs in `auto`; the commits stay in the reflog. In `ask` and `accept-edits` it keeps its C3 card.

**The write verbs of the cloud and hosting CLIs** (OD-U9-34). For `aws`, `gcloud`, `gsutil`, `az`, `heroku`, `vercel`, `fly`,
`flyctl`, `netlify`, `firebase`, `wrangler`, `pulumi`, `cdk` and `eksctl` the program is a stop only when a word after it is a write
verb: the first six words that are not options and not an option's value are tested, a word that contains `:` (`heroku
config:set`) is tested part by part, and a word is a write verb when it is one of `create`, `delete`, `destroy`, `remove`, `rm`,
`update`, `set`, `unset`, `add`, `apply`, `deploy`, `publish`, `push`, `promote`, `rollback`, `scale`, `resize`, `patch`, `purge`,
`reset`, `restore`, `start`, `stop`, `restart`, `reboot`, `terminate`, `invoke`, `submit`, `import`, `release`, `up`, `launch`, `sync`,
`cp`, `mv`, `mb`, `rb`, or starts with one of `create-`, `delete-`, `put-`, `update-`, `modify-`, `terminate-`, `run-`, `start-`,
`stop-`, `reboot-`, `attach-`, `detach-`, `associate-`, `disassociate-`, `register-`, `deregister-`, `send-`, `tag-`, `untag-`,
`enable-`, `disable-`, `revoke-`, `authorize-`, `import-`, `release-`, `reset-`, `restore-`, `cancel-`, `upload-`, `copy-`, `add-`,
`remove-`, `set-`, `invoke-`, `publish-`, `deploy-`, `execute-`, `batch-`, `schedule-`. `heroku run` is a stop, and `vercel` with no
word (which deploys), with `--prod` or with a path operand is a stop. Everything else runs: `aws s3 ls`, `aws sts
get-caller-identity`, `gcloud compute instances list`, `az group list`, `heroku logs`, `vercel list`. A write verb that is not in this
list, and a tool that is not in the program list, are not caught; the acceptance says so.

#### Outside the project

**The project** is every authorised root of the chat: the work root and each folder the person added with `--allow-fs-root`.
An operand is outside the project when, after the lexical resolution `namesProtectedPath` uses (against the pinned working
directory, or the work root when none is pinned, never the process's own directory), it is not inside any authorised root, or
when it starts with `~`. **For an operand that is removed** (the operands of `rm`, `rmdir`, `shred` and `truncate`, the start
points of `find -delete`, the source of `mv`), being an authorised root itself or one of its ancestors (`.` at the root, `..`,
`/`) also counts as outside, because it takes the whole project with it; a **destination** that is the root (`mv dist/a.js .`,
`cp /tmp/x .`) is inside. The system temporary directory (the host's `os.tmpdir()` real path, and `/tmp` on
POSIX) counts as inside, except the directory itself. An option value that is a path (`--target-directory=/x`, `-t /x`, `of=/x`)
is an operand. The check reads text only and never touches the filesystem.

**What the stops are not.** They read the command line and know a fixed list of programs and forms. A shell string
(`bash -c '…'`), a script, a package script or a `Makefile` recipe hides them; a program, form or cloud write verb not in the tables (an unknown
deploy tool, `git checkout <path>` without `--`, which text cannot tell from a branch) is not caught; a link inside the project
that points outside it counts as inside, because the check never touches the filesystem. They catch a cooperative agent's mistakes, not an
adversary; [the acceptance](#the-acceptance) says so in the product.

### The reason row after unit 9

Four codes join the [reason table](#the-mode-label-and-the-reason-row), ranked directly after `instruction_file` and before
`c3_privilege`. They apply in every mode that shows the card, because they are the most specific fact about the command.

| Code | Text after `Asked because: ` | When |
|------|------------------------------|------|
| `stop_privilege` | `needs admin rights or wider permissions` | the `stop_privilege` row |
| `stop_remote` | `changes something outside this machine` | the `stop_remote` row |
| `stop_outside` | `changes things outside this project` | the `stop_outside` row |
| `stop_discard` | `throws away uncommitted work` | the `stop_discard` row |

A hard-stop card carries no extra warning row (OD-U9-38 retired Remember, so there is no `… this kind of command is never
remembered.` row either): the keys it offers say it. In `auto` the card offers **Allow once** only and no grant is consulted; in
`ask` and `accept-edits` it offers the answers its class allows, so `terraform apply` there still offers the session answer.
`reviewer_abstained` names a consulted reviewable stop that the reviewer did not approve; it ranks **above** the four stop codes and reads `<the stop's words> · the reviewer was not sure`, so the person still sees what the stop is. These codes **leave the closed
set** when unit 9 lands, because no card in `auto` can carry them: `auto_first_verify`, `auto_command_unknown`,
`auto_repo_allowlist`, `auto_remembered_stale`, `auto_remembered_pending` and `auto_remembered_unavailable` (the last three
leave with Remember, OD-U9-38), and `escalation`, `auto_no_confinement` and `auto_unverified_toolchain`, which only unit 8's
`auto` confinement offers produced and which [`auto` no longer has](#confinement-in-auto) (OD-U9-39). `undo_uncovered` stays for
`accept-edits` and `saved_result` for `ask` and `accept-edits`. The rank is the order of the checks in the policy's reason function, where `instruction_file` already
ranks above `protected_path` for a command; the stops join after both, and `reviewer_abstained` ranks above the stops.

### Interactive network actions

The [interactive Web controls](chat-session.md#interactive-web-access)
require an interactive host and compatible model recipients.
The current Auto risk text is version 6. Older versions give no
unattended permission. Auto applies to ordinary queued messages too.
In Auto the parent omits these tools while delivering a worker result.
Ask and Accept Edits retain per-request review. No reviewer response
or saved command approval substitutes for a missing permission.

| Action after setup | Ask and Accept Edits | Auto | Plan |
|---|---|---|---|
| Authored HTTP, including GET | Review once per request | Unavailable | Unavailable |
| Built-in public HTTPS page GET | Review once per request | Routine reads run. Sensitive links ask | Review once per request |
| Built-in account-free search | Review once per request | Routine phrases run. Sensitive phrases ask | Review once per request |
| Built-in search with a selected Exa key | Review once per request | Routine phrases can spend credits. Sensitive phrases ask | Review cost and request each time |
| Authored `web_search` with a selected Exa key | Review once per request | Routine phrases can spend credits. Sensitive phrases ask | Unavailable |
| Built-in network MCP, including guided search | Review once per request | Only the separately approved Auto tools | Unavailable |

An authored agent needs a `web_search` declaration and a selected key.
It cannot inherit the built-in account-free route. A missing route,
invalid request or recognized secret stops the call. OS confinement
changes none of these decisions.
In every eligible mode, [Web count limits](settings.md#web-limits)
are optional and off by default. This includes earlier project choices
and paid Exa accounts. Sent failures count toward a configured cap.
A provider can charge for a request even if the reply never arrives. A model budget does not cover
those charges. Turning access off stops future admission. Inspect an
uncertain outcome before repeating the action. The next ordinary turn
receives its own budget. A new turn cannot restore a withdrawn choice.

### The acceptance

| Rule | Value |
|------|-------|
| The record | `[preferences].auto_risks_accepted`, an integer: the version of the text below that the operator accepted. Global config only, like every `[preferences]` key; a project or workspace file that names it fails the strict parse ([config-spec.md](../contracts/config-spec.md)), by the operator-only diagnostic that `load.ts` already has for other keys. Written only by a closed setter through the global config writer, with its rewrite disclosure. No flag, environment variable, repository file, tool or model writes or implies it (the one-shot `--accept-auto-risks` flag acknowledges the text for one run and writes nothing). **Residual:** a `--config` file the operator points at, even one inside the workspace, is read as the operator's global configuration and can carry the key, as it can already carry `default_mode` |
| The version | `AUTO_RISKS_VERSION = 6`, a shared constant. Tests pin the hash of the text below, the hash of [the hard-stop tables](#the-hard-stops), **and** the closed list of what runs without a card (the governed tool ids and actions of [the `auto` column](#the-auto-column-after-unit-9)), beside the version. A change that **widens** what `auto` does without asking (a stop removed or narrowed, a tool or action added to the list that runs without a card, a text change that promises less) needs a new version, so everyone is asked again. A change that only **narrows** (a stop added or widened) updates the pins under the same version, recorded with the change |
| Accepted | the stored value is **at least** the current version (two installed builds then never overwrite each other's record). Absent, malformed or lower: not accepted |
| In a chat: `Enter` on `auto`, a typed `/mode auto` | the `/mode` list shows `Enter review risks` on the `auto` row until it is accepted (`Enter use in chat` after). `Enter` opens `Risks` as a **child step** of the popup (the host's `openChild`, so the one-step `/mode` list keeps no rail): three frames, the same pattern as the undo plan. (1) `Risks`, the text below as a scrolling report, legend `↑/↓ scroll · PgUp/PgDn page · Enter continue · Esc back`; `Enter` before the end shows `Read the whole text first.`. (2) A short confirmation line that fits the page: `Accept auto's risks (version 6) and use auto in this chat?` and, when the config file exists, `Saving rewrites ~/.relavium/config.toml: its comments and ordering are not kept.`, legend `[Ctrl+Y] accept and use auto · Esc back`; the chord is armed by the host after the line is shown, and its 10 s window starts there, not on the long page. (3) The notification below. `Ctrl+Y` writes the record, then applies `auto` to this chat. With the current version accepted frames 1 and 2 are skipped and `auto` applies at once. `Esc` at (2) returns to (1); `Esc` at (1) returns to the list |
| The startup default: `[s]` on `auto` in a chat, `Enter` on `auto` on the Home (the Home has no `[s]`: its `Enter` is the way to the write) | `Risks` (frame 1 above, legend `Enter continue`), then **one** confirmation card in place of frame 2 and of the existing startup confirmation: `Accept auto's risks (version 6) and save auto as your startup default?`, the file and rewrite lines the confirmation already carries, and one `Ctrl+Y`; it does not repeat the risk sentence, and `Risks` carries no chord. `Done` reads `Accepted auto's risks (version 6) and saved auto as your startup default. Withdraw in /settings.` `Esc` at the card returns to `Risks` and writes nothing, the acceptance included; the chat's own mode does not change. With the current version accepted `Risks` is skipped. The `Risks` step runs in the popup host and the card in the native framed flow; the same chord guard (settle, quiet gap, lockout, 10 s window) applies to the card |
| `Shift+Tab` | skips `auto` while it is not accepted and shows the notification `auto needs your one-time acceptance first · /mode` every time it skips. A key opens no popup ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §2) |
| A configured `auto` start | `[preferences].default_mode = "auto"` without the current acceptance starts in `ask` with one transcript notice: `Started in ask mode: accept auto's risks in /mode to use it.` when none was ever accepted, and `Started in ask mode: auto's risks changed since you accepted them · /mode` when an older version is stored; the reopened `Risks` shows one line at its top saying what changed. It does not refuse the chat. The preference stands: the start becomes `auto` again as soon as the acceptance is given (a `/clear`, a reseat, a resume or a new Home chat then start in `auto`), and a withdrawal holds it back again. On the Home, a startup default of `auto` without the acceptance is not "kept": `Enter` on `auto` reads `review risks` and runs the startup flow above, whose one card writes the acceptance beside the default that is already there |
| Any other route | every code path that can set `auto` (the mode control, the starting-mode authority, the settings flow's "use auto for this session" choice) passes the same check or is removed (the settings flow's current-mode choice no longer offers `auto`: it shows no text and takes no acceptance); the chat's `onModeChange` is the one live setter for both hosts |
| The backstop | `buildTurnPolicy` takes `autoAccepted` as a **required** input (its other caller, a benchmark, passes it explicitly), and `applyChatMode` turns a requested `auto` without it into `ask`, whatever route asked |
| Withdrawal | a `/settings` row, `auto mode risks`, reading `accepted (version 6)` or `not accepted`, whose actions are `Enter read` (the text, read-only) and `[d] withdraw`; withdrawal removes the key (a port-owned row, not a registry kind, so `/settings` can never write the acceptance; it appears under Auto & safeguards and a search result only opens it). **It takes effect at the next governed action, in every chat and every process, not at the next turn:** before each decision the `auto` arm asks for the record again (one `stat` while the file is unchanged), the withdrawing chat updates its own copy at once (a narrowing applies even while a turn runs), and a call that was being decided when the record went is decided again as `ask`. Every chat in `auto` also moves to `ask` at the start of its next turn, queued turns included, with the transcript line `Switched to ask mode: auto's acceptance is no longer on record · /mode` (it says what the host knows: a withdrawal, an emptied file and a file that vanished are not told apart), or, when the file could not be read at all, `Switched to ask mode: your settings file could not be read, so auto's acceptance is not known · /settings`. An unreadable configuration counts as not accepted. The notification after a withdrawal is `Withdrawn · chats in auto ask before their next action`, `Withdrawn, not confirmed on disk · chats in auto ask` when the directory sync could not be confirmed (a crash could bring the record back; losing an acceptance, by contrast, is the safe direction and says nothing). A command already running finishes. **Residual:** the config writer has no cross-process lock ([ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md)); another process's preference write that read the file just before the withdrawal can put the key back in the instant between its last check and its rename. A `/settings` view of the record re-reads it when it opens |
| A refused save | names a closed reason, never the writer's message or a path, and one next step per reason: a symlinked config says `~/.relavium/config.toml is a link: replace it with a regular file, or edit the file it points to by hand.`; a file that changed while saving says to try again; a config that cannot be read says to fix or remove it; a repository file chosen with `--config` says it is read-only here; anything else says `Try again, or check that … is writable.` A save that was written but whose follow-up faulted never says `Not changed`: after an acceptance whose `auto` could not be applied the notification is `Accepted · auto was not applied · /mode to try again` |
| Shown | `/permissions` adds `auto: risks accepted (version 6)` or `auto: risks not accepted · /mode` under its mode note; once accepted, the `/mode` row for `auto` shows `Risks accepted · /settings` in place of its four `Risk:` rows ([chat-session.md](chat-session.md#4-the-mode-text-when-os-confinement-is-active)) |

**The text** (version 6). The popup wraps it to its width, bullets use the surface language's `bullet` glyph role (`•`, plain `*`);
the words and their order are fixed. The risks come first, because they are what is accepted.

```text
Before you use auto

In auto the agent works on its own. It edits files and runs the
commands it chooses, with your account's permissions, without
asking you first. Esc stops a turn at any time.

By using auto you accept that:
  • Text the agent reads (a web page, a file, a tool's output)
    can steer it into running something you did not ask for.
  • Commands run this project's own code: scripts, tests,
    builds, install scripts and git hooks.
  • A command can read your files, send them over the network,
    install packages, push commits, delete or overwrite files
    here and rewrite local git history. Undo covers only the
    agent's own file edits, and only while undo is on.
  • Local MCP tools and servers declared by an authored agent
    can run without asking. Later chats can read notes that
    the agent saves.
  • In interactive chat, the built-in agent can read public HTTPS
    pages and search Exa without asking, including queued turns.
    Sites receive paths and query values. Exa receives search
    terms. Searches and page reads have no per-turn cap by default.
    Set caps in /settings limits. This applies to previously
    selected Exa keys too. Each search with a key can spend credits
    beyond your model budget. Authored agents with that tool can
    search without asking.
  • For the built-in agent, network MCP tools also need
    separate Auto approval. They can send arguments and change
    remote data. Results can reach the selected models and
    their fallbacks. Review access in /permissions.
  • The checks below read the command as typed and know a fixed
    list of programs and actions. A command run through a
    shell, a script or a package script, or one not on the
    list, is not stopped. On Windows file commands usually run
    through a shell, so these checks rarely apply there.
  • Nothing limits time or spend unless you set a limit.
  • This applies in every project, and to one-shot runs started
    with --mode auto. Use auto where you trust the code and the
    tools you connected.

The hard stops. It still asks first before it:
  • sends a flagged built-in page or search request, such as a
    link with query parameters
  • uses administrator rights (sudo and similar)
  • names a secret file, such as .env or a private key
  • edits the files that instruct the agent
  • publishes, force-pushes or deletes on a remote, or changes
    cloud or cluster resources it knows how to recognise
  • changes things outside this project and the folders you
    added: deletes, moves or overwrites files, installs
    globally, ends programs by name, writes global settings
  • throws away uncommitted work (git reset --hard, git clean)

You can withdraw this in /settings.
```

The legend under the report reads `↑/↓ scroll · PgUp/PgDn page · Enter continue · Esc back`. After a change into `auto` the
notification is `auto mode · acts on its own; asks only at hard stops`. A failed save applies nothing and says `Not changed: your
acceptance could not be saved (<closed reason>). Try again, or check that ~/.relavium/config.toml is writable.`

### `auto` without a person

`relavium chat -p "<prompt>" --mode auto` runs a one-shot task in `auto`. `--mode` is accepted only with `-p`, takes `ask`
(the default) or `auto`, and is a usage error otherwise. A one-shot run is `ask` unless `--mode auto` is given: a configured `default_mode = "auto"` does not apply to `-p`.

| Rule | Value |
|------|-------|
| Admission | the current version accepted, read before any model request, **or** the invocation carries `--accept-auto-risks <version>` with the build's `AUTO_RISKS_VERSION` (OD-U9-36). Otherwise exit `2` with `chat: --mode auto needs your acceptance: run relavium, open /mode and choose auto, or pass --accept-auto-risks <N> for this run.` ([commands.md](commands.md#one-shot--p---print) owns the diagnostics). A print run never writes the acceptance |
| The flag `--accept-auto-risks <version>` | valid only with `-p` and `--mode auto`, otherwise a usage error (exit `2`); a number other than the build's version is a usage error that prints the current text of the acceptance and the right number; it acknowledges that text for this one run, writes no file and sets no environment; it is the operator's own argument, like `--config`, so a script that contains it is the operator's trust decision, and a model-run command that contains it shows the flag on its card in `ask` and `accept-edits`. The run prints one notice at its start: `auto risks (version <N>) accepted for this run by --accept-auto-risks.` |
| Tools | Advertise only eligible grants. Hide `http_request`, `web_search`, `ask_user` and the Notes tools. No MCP server starts (`disableMcp` applies to every print run). |
| Hard stops | refused with ADR-0117's existing *unavailable* text ([ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md) §2), which returns to the model and, from unit 9, carries the stop's words as its bounded explanation: `No one is available to approve this action in this session (<stop text>), so it was not run. Nothing was changed. Continue without it, or describe what you would have done.` A protected-path command and an instruction-path write are refused the same way, with `names a secret file` and `changes a file that steers the agent` |
| Instruction files | unchanged: only exactly consented content loads ([chat-session.md](chat-session.md#2-without-a-person-to-ask)) |
| The record | decision rows carry `mode = auto` as in the interactive mode |
| Unchanged | `agent run`, workflow nodes and `invoke_agent` children: no mode flag, `ask` with governed tools hidden |
| Where the code clamps it today | the starting-mode authority resolves every non-interactive start, and its explicit choice, to `ask`; the mode control's initial and effective mode are `ask` when not interactive; the policy's `auto_pass` and the uncovered-structural branch require `canAsk`; the person's pre-approvals return early; the confirmed-auto admission throws when not interactive. Unit 9 adds one non-interactive `auto` case to each, admitted only by `--mode auto` with the current acceptance or the flag |

### What no longer ends a turn

Unit 9 returns four outcomes to the model that end or stall a task today.

| Outcome | Today | After unit 9 |
|---------|-------|--------------|
| A model's `run_command` runs past its time limit | a governed tool failure after effect admission: the registry makes it fatal and the turn ends with `tool_failed` | on the chat surfaces (the chat, the Home, one-shot runs) and in every mode, the model receives the captured output, bounded as today, then `[host: the command did not finish within <N> s and was stopped. A command that never exits (a server, a watch mode) cannot run here.]`. The effect journal records the dispatch `ambiguous`, as today, because the command may have done part of its work; it is never retried or replayed, and the outcome does not count against the turn's correction budget, **except that a third consecutive timeout in a turn does** (an agent that keeps starting a server would otherwise loop for as long as the turn limits, which are off by default, allow; this amends [ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md)). A workflow node and `agent run` still fail |
| A model's `run_command` could not be started after its preparation | the same | returned the same way with `[host: the command could not be started]`; the journal keeps whatever it records today for a start that never left the process |
| A file tool's write to a credential or protected file decided from the path text (the credential arm: `.env`, `.env.*`, `.npmrc`, `.netrc`, …) | fatal `tool_denied` | in every mode a new first check of the lexical target, before any resolution and on the lexical views only (as the read side's since ADR-0117's amendment of 2026-12-01), returns `<tool>: this path is protected and cannot be written; ask the user to make the change if it is needed` to the model. It runs for every file tool that writes (`write_file`, `edit_file`, `make_directory`, `move_file` at both ends, `delete_file`). The existing checks then run unchanged and stay fatal, including every refusal decided after resolution (a link into a credential store) |
| A file tool touches a directory whose nested instruction file needs consent | the turn waits for the consent sheet | in `auto` the turn does not wait: the file is not loaded, and one transcript notice names it: `Not loaded: <path> needs your approval. It will be offered after this turn.` The sheet opens after the turn. A source approved then applies from the next turn, as an approved nested source already does. The other modes and the sheet at chat open are unchanged |

A typed `!` command that times out already returns a failed result without ending the turn; only its time limit changes.

**The command time limit** of a chat session's `run_command` and `!` becomes the operator preference
`[preferences].command_timeout_seconds`: an integer from 10 to 600, default **120** (today: 30 s, ceiling 120 s). Global config
only; a `/settings` row edits it. It applies to the whole chat session, including a chat bound with `--agent`, because the
process capability belongs to the session, and for it the preference is the ceiling: a repository agent's own `timeout_ms` can lower the limit, never raise it past the operator's value. `agent run`, workflows and every other surface keep today's 30 s default and 120 s
ceiling. `Esc` still stops a running command.

### The reviewer after unit 9

[ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
defines the optional reviewer for the remote, outside-project and discard hard
stops in an interactive Auto chat. It is off by default. Turn it on or choose
shadow mode under `/settings`. A review uses the session's provider and eligible
model with the applicable user-authored messages and command preview. Approval
applies to one invocation. Shadow records an outcome while leaving the card
available. The original card remains available if the reviewer skips, abstains
or fails. `/doctor` reports model readiness and whether measurements match
the active official endpoint, request, prompt, corpus and harness. A custom
connection can review without claiming those measurements.
[Reviewer settings](../contracts/config-spec.md#reviewer)

### What you accept in `auto`

The long form of [the acceptance](#the-acceptance) records the risks disclosed by the Auto flow.

| What can go wrong | What limits it | What you can do |
|-------------------|-----------------|-----------------|
| **A steered agent runs something you did not ask for.** Text it reads (a web page, a file, a tool or MCP result) can carry instructions | the hard stops; the floors; every call is a transcript row (the program, its verb where the classifier's tables know it, and its argument count; `/details` shows the whole call); `Esc` | use `auto` where you trust the code and the tools; watch the transcript; prefer `ask` in a project you just cloned |
| **Commands run project code as you**: package scripts, `Makefile` recipes, tests, builds, install scripts, git hooks and filters | nothing in `auto` reads that code | read the scripts of a project you do not trust before using `auto` there |
| **Installs, pushes, granted MCP and OS actions can run without a card** | Recognized remote hard stops ask. Built-in network MCP tools require a separate Auto selection. Authored HTTP stays off. | Review server access and the models and fallbacks that can receive results in `/permissions`. |
| **Routine page reads and Exa searches can disclose data on queued turns too** | Sites receive paths and query values. Exa receives phrases. The fixed, account-free Exa MCP route needs no registration or separate server consent. Sensitive requests ask. | Turn off reads or search in `/permissions`. Use Ask for per-request review. |
| **A selected Exa key can spend credits beyond your model budget** | This includes previously selected accounts and authored agents declaring `web_search`. Searches and page reads have no per-turn count cap by default. | Set [Web limits](settings.md#web-limits) or switch to account-free search. |
| **Commands can delete or overwrite project files and rewrite local git history**, and undo does not cover them | changes outside the project and throwing away uncommitted work stop | commit before a long run; `/undo` covers only the agent's own file edits, and only while undo is on |
| **The stops read the command line and know a fixed list of programs and actions** | the model is told to run commands directly; wrappers such as `env`, `timeout`, `nohup` and the launchers (`npx`, `pnpm exec`) are unwrapped | a shell string, a script, a package script, a program or write verb not in the tables, a wrapper the grammar cannot finish, or a link that points outside the project hides a stop; on Windows file commands usually run through a shell |
| **Commands can read your files and send them over the network** | secret files named on the command line stop; the file tools refuse protected paths | keep credentials out of the workspace and out of reach of the project's code |
| **A model-written note is saved at once** | in `auto`, a note the model proposes from words you typed, when it passes the content checks, is saved to the project and shapes later sessions; the quote must be your own words; global notes always wait for you; rate and count limits | review `/notes` now and then; delete what you did not mean |
| **A small change to an instruction file loads without a new approval** | an instruction file you approved that later changes by up to `[instructions].silent_drift_lines` lines (default 40) and carries no new link, command line or invisible character loads again with a notice; larger or riskier changes ask | set `silent_drift_lines = 0` in your global config to be asked about every change |
| **Nothing limits time or spend by default** | turn limits and a cost cap are opt-in; a command that does not finish is stopped at the time limit (120 s by default), and three timeouts in a row count against the correction budget | set a turn limit or a cost cap; `/cost` shows the spend |
| **Unconfined commands run with your OS permissions** | Only supported verify commands on a qualified profile can use confinement. `Confinement` in `/permissions` and `/doctor` shows availability. | Use `ask` in an untrusted project. |
| **A reviewer approval**, when you turned the reviewer `on` | the person's own words must ask for the action; it never sees tool results; any doubt asks you | leave it `off` (the default) |
| **One acceptance covers every project and one-shot `--mode auto` runs**, and automation may pass `--accept-auto-risks` | the one-shot run refuses every stop and starts no MCP server | withdraw it in `/settings`; do not put the flag in a script you do not trust |

### Pins after unit 9

1. The `auto` column above row by row, each stop's card Once only with no grant consulted, and the four new codes in rank (`reviewer_abstained` above them).
2. The stop tables: a vector per row and per exception (a plain `git push` runs; `git branch -D x` runs; `aws s3 ls` runs and `aws s3 rm s3://b/k` stops; `heroku config:set A=1` stops and `heroku logs` runs; `git restore --staged` runs; `cp /etc/hosts x`
   runs because only the destination counts; `mv dist/a.js .` runs because a destination root is inside; `rm /tmp/x` runs;
   `rm -rf .` at the root stops; `scp x host:/p` stops; `npm i -g x` stops), any-later-element verbs, and an independent second
   implementation of the outside-the-project rule.
3. The acceptance (stored value at least the current version) gates every route (`/mode` `Enter`, typed `/mode auto`, `[s]`, the Home's `Enter`, `Shift+Tab`, a configured
   start, the settings flow's session choice, `-p --mode auto`) and the backstop; an older version asks again; withdrawal narrows
   this chat at once and another process's chat at its next turn; no repository layer can set the key; a print run writes
   nothing; the text's hash and the stop tables' hash match the version.
4. A timeout, a failed start and an unverifiable confined outcome return to the model on the chat surfaces, are journaled as today and never retried, and a third consecutive timeout counts as a correction; a lexical
   protected-file write returns in every mode for every file tool that writes; a refusal decided after resolution stays fatal; a
   nested source needing consent does not stall an `auto` turn.
5. The retired codes (nine) are unreachable and absent from the set; `Ctrl+O` is offered by no card and the grants file is neither
   read nor written.
6. Confinement in `auto`: only a verify command is given `require`, and only where a profile is active and its runtime verified;
   every other command and every unavailable case runs unconfined with an explicit `release`; a refused confined launch runs
   unconfined once with one notice; a failed confined run returns with the trailer and is never asked about, retried or re-run.
7. The one-shot flag: only with `-p` and `--mode auto`, only the build's version, never written, one start notice.
8. The stop grammar: every wrapper and launcher form unwraps (and the mutation that drops it fails a test); `ssh host rm -rf x`, `docker -H`, `killall node`, `crontab`, `git config --global` and the global installs stop; an option cluster, an attached value and a git long-option prefix are read as the programs read them.

## MCP attachment withdrawal — MVP-9

Open **MCP servers** in `/permissions` and select the registration.
Check **Connection and discovery details** for saved tools, scope and
Auto status. Under **Access**, **Stop Auto use** keeps the attachment
for reviewed calls. **Detach tools** ends the selected attachment and
its dependent Auto access. Review the scope and tools, press `Enter`
and confirm with `Ctrl+Y`. Calls already sent may finish.
Choose **Manage in /mcp** for [setup and attachment](mcp-management.md).
The [authority lifecycle](../shared-core/mcp-integration.md#built-in-chat-agent-attachments)
owns revision checks and immediate fencing. Built-in network MCP activation
follows [MVP-7/D90](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate).
