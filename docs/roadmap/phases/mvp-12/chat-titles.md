# MVP-12 unit 10.7 · Name a chat and find it again

> [Development results](results.md#diagnostics-and-chat-titles) · Plan · 2026-12-17 · MVP-A43 · Phase 2.6.E/G/Q · [Phase](../mvp-12.md) · [Saved chats](chat-history.md) · [Usage](usage-and-budgets.md) · [Q30–Q33](verification.md#repeatable-integration-journeys)

Two chats begin with the same long introduction. One concerns a login
timeout and the other a failed import. Use the known reference for the
login chat to give it a name offline, find it after restarting and
continue it. Export it twice with a rename in between. The second export must still recognize
the same workflow. Then enable automatic titles for a new chat, change
the name while the model is thinking and verify that the user's choice
survives.

## Scope and sequence

Both stages belong to MVP-12 under [D106](../../current.md#wave-gating-decisions).
The maintainer added user editing and optional generation on 2026-12-17.
The amended designs are accepted for implementation. Neither stage has shipped.
The [review register](findings.md#chat-title-review) assigns twelve
findings to this plan and to Q30–Q33. Keep them open until verified.

| Stage | Start and dependency | Exit |
|---|---|---|
| 10.7a · Local names | Reproduce in unit 0. Apply [ADR-0243](../../../decisions/0243-keep-chat-names-separate-from-workflow-identity.md) before the storage change. Integrate the [field editor](visual-system.md), [draft guard](transcript.md#2a-stop-discard-and-leave), [Resume picker](chat-history.md) and [export review](entry-and-discovery.md). | Manual edits and safe names work without a model. Pass Q30–31 before enabling 10.7b. |
| 10.7b · Model titles | Apply [ADR-0244](../../../decisions/0244-generate-chat-titles-on-the-selected-connection.md). Require 10.7a, [unit 6](reviews-and-questions.md), [10.2](management.md) and [10.4a–b](usage-and-budgets.md). Verify applicable spending checks before sending. | Pass Q32–33 with actual host wiring, a controlled provider, a disabled path and a race against a manual edit. |

Unit 5.4 navigation does not depend on naming. Neither stage needs selective
deletion or a new token policy to start. Recheck with 10.5 and 10.4c when
available. The [extra admission check](usage-and-budgets.md#chat-title-requests)
is mandatory for both title calls. It preserves the existing user-turn
checkpoint. Qualify both stages together in unit 11.

**In scope** are Home, hosted and standalone interactive chat, their
existing Resume paths, saved local history, title search, the current
list output, Help, Settings, usage and export compatibility. Limit generation
to the interactive root [agent session](../../../glossary.md).

**Out of scope** are desktop and extension UI, title-based session identity,
bulk retitling, unrequested analysis of old chats, transcript search,
worker or workflow renaming, extra providers, a background daemon, a
shell rename command and automatic generation in scripts. Do not change
workflow execution, compaction, retention or the transcript exported today.

## Baseline and failure controls

At `fc63ffb5a` the [title helper](../../../../apps/cli/src/chat/session-title.ts)
keeps up to 40 Unicode code points. The [persister](../../../../apps/cli/src/chat/persister.ts)
derives the first saved title from model-facing input and keeps it in
memory. A retained interruption can persist. A rolled-back exchange cannot.
The [header](../../../../apps/cli/src/render/tui/chat-layout.ts) independently
uses the first visible user line. Recheck on the integrated build before
changing expectations.

| Probe using disposable data | Observed risk | Required control |
|---|---|---|
| Give two tasks the same first 40 characters. Also try a greeting followed by a task. | The shared prefix hides both subjects from [title filtering](../../../../packages/db/src/session-discovery.ts). A greeting can remain indefinitely. | Distinguish duplicate names by stable row reference. Find either chat by an edited name and prove a later substantive prompt can supply the first automatic title. |
| Submit the same short prompt with a selected file twice. | [Attachment expansion](../../../../apps/cli/src/render/tui/attachments.ts) adds a different frame identifier each time. The stored name can include it while the header does not. | Neither label includes framing or attachment bodies. A normal short message still works. |
| Change the title between two turns via the general store. In a separate disposable DB, update only the title with SQL. | A later flush restored the cached title. The unmanaged write made usage unverified under the [coverage triggers](../../../reference/shared-core/database-schema.md). | Confirm both failures independently, then preserve user edits and identical coverage through the supported path. |
| Serialize the same transcript with two different record titles. | The [serializer](../../../../packages/core/src/export/serializer.ts) changes the workflow ID. [Project export](../../../../apps/cli/src/chat/export.ts) builds candidate paths from that ID. | Renaming alone leaves the scaffold, identity, preview and target unchanged. A genuinely changed file still invalidates review. |

## 10.7a · Local and editable names

### User journey

1. Show a provisional local label as soon as an eligible message is visible.
   Commit the label with its retained turn. On a greeting show a local
   placeholder until the first substantive task. Restore the prior state
   on rollback. Never replace a name the user saved. When no label is
   available show **Untitled** with the existing agent and distinguishing
   cues. Allow a manual name before the first turn once the host has a
   durable session to edit.
2. **Rename in either idle chat.** Add `/rename` to the [registry](../../../../apps/cli/src/commands/repl-commands.ts).
   Open the current safe name for editing. After an exact `/rename`
   followed by whitespace, take the remaining text literally as the
   initial field, including internal spaces. Handle typed text, a pasted
   suffix and a whole pasted line before fuzzy palette selection,
   [history recording](../../../../apps/cli/src/render/tui/input-history.ts),
   attachment removal, skill dispatch or chat submission. Treat pasted
   input as uncommitted text. Never submit the argument to a model or
   put it in recall, diagnostic output or a transcript. Keep
   [`/skills rename`](../../../decisions/0190-skills-use-the-slash-picker-and-reviewed-imports.md)
   for a colliding skill. Bare Home directs users to Resume before any
   chat startup. Plain and JSON REPLs that parse slash commands refuse
   it without echo. Preserve [one-shot semantics](../../../reference/cli/commands.md).
   An explicit `-p` or `--print` prompt is literal model input even if
   it starts with `/rename`. Never advertise that as local editing.
   With text already in the composer use **Ctrl+X then r**. Extend
   [prefix handling](../../../../apps/cli/src/render/tui/chat-store.ts)
   ahead of the queue-only guard so the shortcut works with and without
   a queue. Show `r` on an idle eligible frame and keep **Ctrl+X then q**
   bound to the actual queue head. Handle split and coalesced input
   without sending a letter to the editor. Preserve running-turn queue
   controls. Show both routes in Help.
3. **Rename a saved chat.** In Home Resume, hosted Resume and standalone
   `relavium chat resume`, offer **Ctrl+X Actions** on a ready row.
   Use arrows and a fresh Enter to choose **Rename**. **Ctrl+R** is
   a direct shortcut only while this list owns input. Preserve reverse
   search and approval keys elsewhere. Keep all printable keys including
   `x` for the filter, Tab for folder scope and Enter for resume. Put
   [Review export](entry-and-discovery.md) in the menu where supported.
   Esc returns to the same row. On ownership change disarm pending chords
   and suppress opener repeats. No key passes to the next control.
   Reuse one editor. Never resume a chat or open a provider to rename it.
   Other-folder rows explain how to return to their owning folder.
4. Preserve the invoking draft, attachments, queue, scroll, search and
   selection, including cursor position and paused queue state. Bind
   the field to the original session ID and title revision.
   Do not open over a pending question, approval or active user turn.
   Keep local editing available during background naming. An incoming
   result must never replace field contents or move focus. Discard that
   pending result when the editor takes ownership. Esc cancels the edit
   without changing the stored name or triggering another request.
5. Save only after the complete proposed text can be inspected. Validate
   one trimmed line of 1–80 grapheme clusters, at most 512 UTF-8 bytes
   and at most 256 UTF-16 units under the [search rules](#display-and-search).
   Preserve casing, punctuation, emoji and internal spaces. Refuse blank, invalid, overlong, control, spoofing
   or credential-shaped input in place without echoing sensitive bytes.
   Keep paste as text, reject multiple lines and ignore carried Enter.
   Support cursor movement and deletion by grapheme. Never silently
   truncate a manual edit to terminal width.
6. **Make Save deliberate.** Open with focus in the field. A bare Enter
   chain performs no write, including for a prefilled argument. Tab
   deliberately moves to **Save name** for a change or **Keep this name**
   for an unchanged local or generated label. Explain that keeping it
   makes it user-owned and prevents automatic replacement. A fresh Enter
   on the selected action commits only after the current value and effect
   have been drawn. Disarm on edit, focus loss, stale data or a new
   overlay. Never use a pasted key, repeat or buffered Enter. An unchanged
   name already owned by the user requires no write or success notice.
   Esc cancels. A result invalidated on opening the field stays invalid.

```text
  Rename chat                                   This folder
  Login timeout                                  2 days ago
  Name   Retry sign-in after timeout
  Saves locally. The workflow name stays the same.
  Tab Select save action    Esc Back
```

After commit announce **Chat renamed** or **Name kept** once. Refresh by ID. If the new
name no longer matches the filter, retain the query, explain the change
and require fresh selection before another action. On stale data show
**Name changed elsewhere** and offer to reload while preserving the draft.
On a busy or read-only store keep the current name, explain why and
offer a deliberate retry. On uncertain commit reread first. Never report
success from optimistic UI alone.

### Storage and compatibility before UI

- **Capture intent at submission.** Carry a distinct safe title candidate
  from the editor before [expansion](../../../../apps/cli/src/commands/chat.ts).
  Use host-recorded compact provenance under [ADR-0123](../../../decisions/0123-restored-transcripts-use-host-recorded-display-text.md).
  Strip host chips and proven attachment markers by provenance. Do not
  infer boundaries from tags in stored prose. Exclude delegated deliveries,
  skills' expanded text, tool results, shell output and queued but unsent
  input. For an admitted batch use the first eligible authored item.
  If origin is ambiguous keep a neutral label. Mask secrets on the
  original input before normalization and shortening. Bound work on
  long pastes, collapse whitespace and keep the current compact length
  without splitting graphemes. Retain existing interruption semantics.
- **Separate the names.** Leave the saved session title as the stable
  export seed under the [first-use rule](#workflow-identity). Keep
  editable metadata alongside the session under its ID. Keep the
  effective label, provenance, revision and automatic attempt state
  independent of ordinary turn flushes.
  Commit the initial local label with the turn. Its absence after a
  failed transaction must never authorize a later automatic retry.
  Resolve **user choice → generated title → local label → Untitled**.
  A user save always wins, including an identical string. A second manual
  edit is allowed. Do not feed an edited name back into the agent.
  No field renames the project, agent or workflow.
- **Publish conditionally.** In the live chat reuse the host's
  [writer claim](../../../../apps/cli/src/history/session-writer.ts).
  For another settled chat acquire its claim only at publication. Recheck
  admitted database, project, ID, visibility, writer ownership, expected
  revision and eligibility in one short transaction. Refuse a missing,
  stale, deleted, archived or externally owned target. Never reopen it
  by upsert. Never hold a database transaction across editing or inference.
  Do not use a general session rewrite or bypass the usage triggers.
  Title edits alone cannot move the activity cursor, reset spend, create
  messages or change grants. Preserve the name on legitimate restoration.
- **Read consistently.** Resolve the safe effective name before filtering
  and paging. Apply the same projection to the header, Home, Resume,
  maintenance, human [`chat list` and `chat-list`](../../../../apps/cli/src/commands/chat-list.ts)
  and [JSON summaries](../../../../packages/db/src/session-summaries.ts).
  Preserve ordering, scope, keys, null semantics, framing and exit codes.
  Clip by measured cells only for display. Apply terminal defenses at
  every sink. Inline mode prints one change notice at a safe boundary.
  Never answer an approval with a notice or rewrite scrollback.
- **Preserve ownership.** Keep names through resume, model switch,
  compaction and authorized archive/restore. A fresh `/clear` gets a
  new ID and no inherited work. Refuse corrupt metadata for writes and
  generation. Test idempotent migration, interrupted upgrade and recovery.

### Display and search

**Historical labels (H1).** The [old persister](../../../../apps/cli/src/chat/persister.ts)
can truncate a credential before masking. Applying the terminal filter
after that cut cannot recover the lost evidence. During migration, treat
a legacy title as unverified. Permit reuse only from a bounded, trusted
record of the complete original compact input after masking and the same
validation as a new label. Require a proven plain, unexpanded source and
an exact safe match. Where proof is absent, including an ambiguous cut,
frame, missing origin or malformed value, suppress the label. Never
guess by parsing model-facing text. Preserve the historical export record.
Do not send historical data or scan transcripts in discovery.

Use **Untitled** with agent, age and a collision-safe reference for
hidden or absent labels. The editor starts empty and JSON carries null.
Neither the old string nor its fragments participate in search. Allow a
fresh local name. Tell users why a previous label may be hidden and why
a rename does not remove existing plaintext data or earlier exports.

**Round trip (M3).** Normalize validated display text to NFC. Check both
original and normalized forms before saving. Show the complete value to
be committed. Require a stable, safe, literal display. If terminal safety
would erase, mask or replace text, reject the edit or generated result,
or use a neutral fallback for a derived label. Keep search independent
of terminal width. Apply the same NFKC comparison to the safe label and
query before escaping literal `%`, `_` and backslash. Preserve the existing
case behaviour. Store the bounded comparison form with the name and match
before cursor pagination, without per-row transcript reads.

Enforce the [picker](../../../../apps/cli/src/render/tui/native-picker.ts)
and [query](../../../../packages/db/src/session-discovery.ts) ceiling of
256 UTF-16 units on the full incoming and normalized comparison forms.
Apply the 512-byte limit to the stored label too. An over-limit manual
name remains editable with an explanation. Never silently shorten it.
Every accepted name pasted back in full must match its own row.
Keep a host-added truncation mark separate from the name, editor
prefill, comparison text and JSON. Do not strip punctuation a person
actually entered. Measure any host marker within the compact width.

### Workflow identity

**First use (H2).** Distinguish an undecided seed from a locked ID
fallback and a locked text seed. Keep this distinction even when the
legacy title is null. Initialize existing sessions from their original
export input, fixing an absent seed to the existing ID fallback. Only
new sessions start undecided. The first of these two operations wins.

- The first retained turn fixes its safe compact seed or the ID fallback
  in the same transaction as the turn. Rollback leaves it undecided.
- An authorized export that reaches publication first fixes the ID
  fallback under the session writer before writing any file. A preview,
  denied review or abandoned picker fixes nothing. After the durable
  choice, a filesystem failure leaves the choice fixed. Report the file
  outcome separately and start a fresh review on retry.

All export paths read the locked input for the [existing mapping](../../../reference/contracts/agent-session-spec.md#export-to-workflow).
Under the writer claim, compare the reviewed ID, seed state, transcript
revision, project and target again. Recompute candidates and invalidate
a stale review. Keep the transaction short and outside filesystem I/O.
Retain collision and ownership checks on the actual file.

**Legacy project files.** Check both directions. An ID-based project
export may predate a later text seed. Conversely an old shell update
can restore a null seed after a text-named file was published. For
migrated sessions, resolve prior ownership before offering any new
project target. Use bounded, confined catalog checks by session ID.
Require the existing descriptor, content, grammar and ownership checks
again before replacement. Never derive a missing seed from prose. If
the search is incomplete, multiple files match, or a known target
conflicts with the locked choice, stop for explicit reconciliation.
Do not create a second file. Never silently change the locked seed.

**Disclosure before preview.** A path derived from a hidden legacy seed
can repeat its secret fragment. Check safe origin independently of the
editable name before creating the [export view](../../../../apps/cli/src/popups/export-popup.ts).
If an ID or target would expose unverified text, refuse project export
with a neutral reason before preview, confirmation, event or write.
Apply this guard before activating saved-row export in 10.7a,
live `/export` and its scripted variants. Never approve a masked target
or leak it in error, cancellation or Done output. A manual rename
cannot clear this restriction. The explicit shell operation can still
use an independently safe ID-based destination under the existing
sensitive-content warning. Keep original export contents private to
that deliberate operation.

The [shell command](../../../../apps/cli/src/commands/chat-export.ts) keeps
its ID-based default path. Replace its general row update with a guarded
write limited to authorized export provenance and lifecycle fields.
Reject stale writes without replaying a successful file operation.
Keep ordinary turn flushes, older snapshots and edited display names
from rewriting a locked seed. Verify project, shell and saved-row export,
including the race between the first turn and publication.

## 10.7b · Optional model titles

### Choice and timing

Offer **Automatic chat titles** under `/settings requests` on Home and
in both idle chats. Default **Off**. Keep local naming and editing
available without a provider. The following controls also apply to
[Settings](management.md#107--chat-titles).

**Enabling (H3).** Treat this as a [guarded consent](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
in its own Settings flow, outside the ordinary preference toggle. Disclose
the operator scope, actual connection, account reference, model, route,
included text, new-chat timing, cross-project effect, storage and possible
charge. If no eligible recipient can be identified, leave it Off. Require
a fresh Ctrl+Y after complete, visible review. Enter can open review only.
Paste, an opener, autorepeat, lost focus, a new sheet or changed facts
cannot consent. Esc cancels. A different connection needs fresh consent.

```text
  Automatic chat titles                         Off
  New chats in this CLI on the reviewed connection across projects
  Send part of your first task. One extra request may cost money.
  Edit the name locally with /rename.
  Enter Review connection and cost     Esc Back
```

**Withdrawal.** Use a versioned, owner-only activation under the operator
home, scoped to the selected operator file identity and reviewed connection.
Keep it independent of project configuration, ordinary TOML and its
recovery copies. Only the reviewed action may issue a fresh activation.
Bind new chats to its unique, never-reused generation at creation. Reject
unsafe storage, missing or stale authority and a different recipient.
A [process-local credential check](../../../../apps/cli/src/providers/approved-route.ts)
cannot establish account continuity after restart. With only such proof,
limit activation to new chats in that process. A new CLI shows Off and
requires fresh review even for identical connection metadata. Never
persist credentials or derived credential fingerprints for naming.
Keep withdrawal accessible for a still-active grant in another process
even when the local recipient has changed or its key is unavailable.

Show the effective state. Off and the title reset retire that generation
across processes, cancel pending work and preserve saved names. Keep the
[ordinary preference reset](../../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md)
separate and explicitly name the title control in its preview.

Serialize retirement with both the final transport handoff and conditional
publication. Use short, bounded operator exclusion with one lock order.
Perform any blocking account validation off the input thread. After
the last credential read, including a repeated check in the adapter,
revalidate the deadline and authority at the final native handoff.
No await, deferred SDK send or retry may cross that guard without a
fresh check. Hold no lock across provider work. A successful Stop
prevents later sends and saves under that generation, even after Off → On.
A handoff that already won may still bill. If retirement cannot be
confirmed, show an unresolved stop and recovery path. Never report Off
from an optimistic UI. Qualify only hosts and adapters that can enforce
these boundaries. A one-off request has separate, single-use authority.

### Scheduling and publication

1. **Choose a turn.** At send time keep only a bounded candidate from
   known user text, separate from the model request. Use the first
   successfully persisted task. Defer greetings, acknowledgements and
   attachment-only input until an eligible user message arrives. Use a
   small tested set of whole greetings in English and Turkish. Keep short
   tasks such as “Fix CI” eligible. A retained interruption can supply a
   local label but never an automatic call. Drop candidates on rollback,
   uncertain delivery, cancellation or failed persistence. Only a fresh
   chat created with the option enabled can become eligible. Close its
   automatic opportunity on manual save, disable, switch or restart.
2. **Yield to the user (H4).** After the turn and its durability barriers
   finish, schedule once on an idle host. Pending input, another request,
   a decision, queue release or shutdown consumes the opportunity without
   sending. Take the [bounded admission path](#foreground-priority) only.
   No detached work may outlive its owner.
3. **Claim once.** Before automatic dispatch, conditionally claim the
   attempt under the original session, title revision and live owner.
   Recheck the bound generation, connection, model, independent
   eligibility and limits at dispatch. A claim consumes the automatic opportunity even after
   a crash, rejection or timeout. A failed check also ends automatic
   naming for this chat. A skipped request has no billable receipt.
   Never launch from listing, restoring old messages or reopening the app.
4. **Publish only while current.** Validate completion and check the
   original attempt, unchanged title revision, live session, connection,
   activation generation and user ownership again in the commit path.
   Invalidate on editor open, rename, session switch, withdrawal,
   archive or close.
   A late response may settle its bill but cannot change the name.
   Refresh views only after commit. No spinner, transcript entry, modal
   interruption or automatic retry. A failed request keeps the prior name.
5. **Offer a fresh suggestion deliberately.** The live `/rename` editor
   can offer **Suggest from recent messages** when eligible, even if
   automatic naming is off. Opening the editor is always local. Require
   a separate guarded Ctrl+Y under the same input protections as
   enabling. Bind the confirmation to the current editor revision, ID,
   exact sanitized excerpt, live recipient and possible charge. Require
   a complete, lossless review. If the excerpt cannot be shown safely,
   do not send. A stale or already spent confirmation cannot be reused.
   Each fresh confirmation permits at most one request. Use at most the
   last three eligible user messages from this live connection.
   Select from host-recorded, user-authored text only after the action.
   Fit the newest first, restore chronological order and apply the same
   input ceiling to the whole excerpt. Discard it on cancellation,
   connection change or close. Never reconstruct it from stored model text.
   Disable the action with a reason if safe text is unavailable. Keep
   the saved-chat picker local only.
   Show the result as a suggestion. Only explicit acceptance into the
   field and Save replace a name, with user ownership. Cancel preserves
   the prior text. A stale suggestion cannot overwrite a newer draft.

For example, a Turkish fixture starts with “Selam”, then asks
“Ödeme ekranındaki zaman aşımını araştır”. The local label can show
the task immediately. An acceptable automatic title is “Ödeme ekranında
zaman aşımı”. If the user saves “Ödeme hatası #214” first, that name
wins. A switch to an unrelated topic alone never triggers a second call.

### Foreground priority

Apply to both title paths. The [current usage writer](../../../../packages/db/src/session-usage-write.ts)
and [busy retries](../../../../packages/db/src/retry.ts) can synchronously
block input past the proposed five-second deadline. Use a monotonic
deadline from admission through final transport and result validation.
Check elapsed time at each boundary even if a timer has not fired.

- Fail fast on optional admission. Require a no-wait path for the claim
  and receipt preparation under contention. Avoid changing a shared
  connection's busy timeout. Skip before egress if safe admission cannot
  finish. Retire any proven unsent reservation through its owner.
- Give each attempt its own abort signal and identity. Foreground work
  invalidates publication and cancels title generation. Separate its
  slot from the [reviewer's admission](../../../../apps/cli/src/chat/reviewer-port.ts).
  Release ownership by attempt ID. Late cleanup cannot clear a newer
  slot. A title alone cannot return a busy or budget result to review.
- Keep the mandatory money writer and protection against double spend.
  Move blocking I/O off the input thread using an owned CLI execution
  context. Keep the receipt and its settlement on the same database
  owner. Do not serialize a live receipt into another connection. If
  late work remains, keep its settlement owner through teardown, drain
  within the host's bounds and preserve unresolved coverage on failure.
  A true durability or admission stop must stay visible and may prevent
  new egress. Editing and input must stay responsive.
- Prove this handoff with real locks before activation. If the current
  host cannot separate optional work safely, keep model titles disabled
  there. Record that path as open for qualification.

### Request, cost and privacy

- Extend [engine prompt identities](../../../../packages/core/src/engine/authored-system-prompt.ts)
  and [runAuxiliaryRequest](../../../../packages/core/src/engine/agent-session.ts)
  with a dedicated title purpose. Keep the constant instruction in core.
  Pass bounded user text as untrusted data. No project rules, attached
  files, paths from host metadata, command results, tool offers, assistant
  text, Notes, reasoning, worker reports, transcript or compaction summary.
  Check the original input for secrets before clipping. Skip on sensitive
  or uncertain provenance. Never store the excerpt in title metadata.
- Request one concrete task name in the user's language. Preserve a
  relevant public issue identifier or code symbol. Omit greetings,
  boilerplate, conclusions and claims that work succeeded. Aim for
  3–6 words where natural. Proposed ceilings are 2 KiB of eligible input,
  60 grapheme clusters for the result, 128 output tokens and a five-second
  deadline. Measure these on qualified models. Respect tighter limits.
  Skip models unable to honor a bounded request. Do not relax a cap or
  change models to obtain a title.
- Accept one nonempty plain line after a normal stop. Reject truncated,
  multiline, tool-bearing, reasoning-only, credential-shaped, unsafe
  terminal, markup-only and over-limit responses. Reuse the local name
  checks before storage and the [screen filter](../../../reference/cli/surface-language.md)
  at render. Never execute model text or treat a label as a command,
  path, grant, confirmation or trusted instruction.
- **Qualify successful responses (H6).** Inside the adapter, before any
  title content crosses the seam, reject an echo of the exact credential
  attached to the request, including opaque values in decoded success
  payloads, joined text parts and normalized text. Use the [existing check](../../../../packages/llm/src/scrub-secrets.ts)
  and [profiled-route precedent](../../../../packages/llm/src/adapters/profiled-route-call.ts).
  Do not expose a raw key to core, UI or history. Discard the whole result
  with a content-free reason and retain any usage evidence. Qualify
  keyless routes separately. Exclude every route without proven protection.
- Use the exact operator-selected account, provider, model and approved
  route through the [provider seam](../../../reference/shared-core/llm-provider-seam.md).
  Verify the live key binding including rotation and endpoint withdrawal.
  Follow [ADR-0228](../../../decisions/0228-keep-interactive-model-support-on-the-chat-deployment.md)
  and [billing admission](../../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission).
  No inferred eligibility from interactive selection or reviewer approval.
  A smaller model requires its own selection and qualification outside
  this slice. Never use a fallback chain, tool loop, retry or account probe.
- **Isolate billing (H5, M1).** Follow [the title admission and settlement rules](usage-and-budgets.md#chat-title-requests)
  for both automatic titles and explicit suggestions. No budget override
  prompt. The root ledger accounts for dispatched work even if discarded.
  A ledger failure follows the existing durability stop.

- Keep title content, excerpts and provider errors out of logs, events,
  [diagnostics](diagnose-mode.md), support files and command history for
  the new action. Exercise both renderer paths and machine output with
  hostile stored text. Explain local history's [at-rest limits](../../../decisions/0050-cli-history-db-at-rest-posture.md)
  and that disabling cannot recall an already dispatched request.

### Rollback and mixed versions

**M6.** Keep the operator TOML compatible with the [strict reader](../../../../packages/shared/src/config.ts).
Never add a toggle key, including an explicit false value. Test automatic
On, explicit Off and reset with default and `--config` operator files.
Preserve unrelated keys and comments. Recovered preferences cannot recreate
an activation. Treat an unknown authority version as unavailable.

For a supported rollback use the newer build to retire consent first,
quiesce writers and reconcile outstanding usage. Verify Off durably before
switching binaries. On failure keep the newer recovery path available
and report the incomplete step. Never silently rewrite an invalid file.
Exercise older startup and configuration parsing on isolated copies
with read-only history checks where supported. Respect the
[active downgrade restriction](../../../reference/shared-core/database-schema.md).
Never run an incompatible old writer on live history or claim that an
older build has the new privacy controls. Test the supported reader and
re-upgrade with the same data. Preserve metadata, attempt consumption
and locked seeds. Require fresh enablement after rollback. The editor
can roll back independently without erasing names.

## Work packages and release checks

Deliver in this order within each stage. Split commits by package scope.
Write the regression first, then the owning behaviour and affected
reference. Keep the current product documentation accurate until delivery.

| Step | Owner and implementation | Required proof |
|---|---|---|
| A1 | `@relavium/shared` validates names, bounds and provenance. `@relavium/core` verifies the unchanged export mapping. | Pure cases for duplicate prefixes, Turkish, mixed scripts, CJK, emoji, combining marks, secrets across a cut, missing display evidence and injected frames. |
| A2 | `@relavium/db` adds the independent metadata migration, guarded write and effective-name queries. Update the [database reference](../../../reference/shared-core/database-schema.md). | Old and new readers, stable cursors, 1,001 rows, two connections, failed commit, process death, repeated flushes and unchanged coverage. No transcript scan. |
| A3 | `apps/cli` wires submit, writer, views, picker, command registry, palette, Help, editor, export and [surface inventory](../../../../apps/cli/src/render/tui/surface-matrix/product-surfaces.ts). | Q30–31 through both hosts. Check the [chat reference](../../../reference/cli/chat-session.md), [Home](../../../reference/cli/home.md) and [command contract](../../../reference/cli/commands.md). |
| B1 | `@relavium/shared` validates activation and usage purpose. Prove route guards and credential rejection in `@relavium/llm`. Add the isolated purpose, cancellation and parsing in pure `@relavium/core`. | Prove exact wire data, no tools, no extra turn, one attempt, receipt reconciliation and priority over naming for foreground review. Update [configuration](../../../reference/contracts/config-spec.md) and [session behaviour](../../../reference/contracts/agent-session-spec.md). |
| B2 | `@relavium/db` and the CLI accounting owner bind attempts to durable receipts, isolate activity and implement optional admission and settlement. | Q33 under held locks and delayed costs. Verify bounded title subtotals, counter scope, protected coverage and `--continue`. |
| B3 | `apps/cli` owns guarded [Settings](../../../reference/cli/settings.md), operator activation, dispatch, cancellation, suggestions and conditional publication. | Q32–33 across concurrent withdrawal, activation changes, rejected output, crash, supported rollback and restart. |
| Close | CLI verification and security join the stages with 5.4, 9, 10.4, 10.5 and 10.6. | Run [unit 11](verification.md#unit-11--review-rollout-and-closing-record) and the [final bilingual and website review](manuals.md#after-all-mvp-12-development). |

### Exit checklist

- [ ] Attach a result for each [review control](verification.md#title-review-controls)
  in its assigned stage. A blocked or untested control stays open.
- [ ] Q30 proves an offline rename without resuming, search before
  pagination, duplicate and missing names, same-text ownership, draft
  retention and keyboard access. Show the complete name at 80×24.
- [ ] Q31 proves stable export, unchanged activity order and usage,
  interrupted and rolled-back turns, restart, conflicting owners,
  maintenance, script compatibility and migration recovery.
- [ ] Q32 proves zero automatic requests while Off or on ineligible
  inputs, one bounded attempt on the eligible idle path and at most
  one request per separately confirmed suggestion. Review paired English and Turkish
  tasks with shared prefixes, distinctive subjects and changed topics.
  Compare findability against the prefix baseline and record omissions,
  wrong languages and invented claims.
- [ ] Q33 proves cancellation priority, no stale writes or repeated sends,
  durable costs and zero private markers outside permitted destinations.
  Use the [participant and performance protocol](verification.md#participant-protocol).
- [ ] Disable generation first on rollback. Cancel outstanding work,
  reconcile spend and preserve manual editing. Roll back the editor
  independently without dropping metadata, reusing an attempt or changing
  an export. Exercise [supported rollback](#rollback-and-mixed-versions)
  with disposable history and the actual operator configuration.
- [ ] Each stage needs full D64 rigor, fresh cumulative review with no
  blocker, high or medium finding and a separate security sitting. Apply
  the relevant provider gates. Verify strict TypeScript, no `any` or
  unsafe casts, import-zone lint, zero platform imports in core, no vendor
  types across the seam, no new runtime dependency, canonical events and
  `sequenceNumber`, and [coverage](../../../standards/testing.md#coverage-expectations)
  including the 90% core line and branch floor. Attach results to
  [verification](verification.md). Keep unmeasured quality and platform
  outcomes open.
