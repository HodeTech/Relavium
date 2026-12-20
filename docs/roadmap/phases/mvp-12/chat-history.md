# MVP-12 units 5.4 and 10.5 — Find, remove and restore saved chats

> [Development results](results.md#integrated-chat-and-history) · Plan · 2026-12-16 · [Home](entry-and-discovery.md) · [Settings](management.md) · [Protect unsent work](transcript.md#2a-stop-discard-and-leave)

A developer returns after a week, recognizes a title on the third page and
continues the right chat. Later they remove two test conversations and
restore one. No run, other project or current draft changes.

## 5.4 · Reach the seventh chat with one more Down

At `27e098343`, [the session source](../../../../apps/cli/src/home/session-picker.ts)
requests six rows with title search, a directory scope and forward and
backward cursors. [The picker](../../../../apps/cli/src/render/tui/native-picker.ts)
supports PgUp and PgDn. The [popup channel](../../../../apps/cli/src/render/tui/native-prompt-channel.ts)
stops arrows at the page edge. The standalone pre-chat card wraps within
the six rows. The [popup body](../../../../apps/cli/src/popups/native-popup-body.ts)
shows the page number without saying whether older chats exist. This is a
navigation problem. Check the actual selected folder and eligible rows
before diagnosing a missing record.

```text
  Resume chat                  This folder · Page 2 · More below
  Filter titles   review
  ↑ Newer chats
  > Review the retry plan                         2 days ago
    Review the parser                             3 days ago
    …
  ↓ Older chats

  ↑ ↓ across pages   Enter resume   Tab all folders   Esc back
```

- Keep one bounded data page and a measured visible window inside it.
  On a plain Down at the last row, fetch the next page and land on its
  first row. Up from the first reaches the last row on the previous page.
  Stop at the true ends. Preserve PgUp/PgDn and advertise the available
  direction from real cursors, including on the first page. Show **End of
  results** only when known. Never imply a total from page size. Distinguish
  more rows on screen from more pages in storage. No key selects a row
  before it has been drawn and readied for input.
- Apply the same movement to Home and hosted `/resume` and the standalone
  `relavium chat resume` picker. Limit the channel change to session
  browsing. Keep catalog option pickers, shell ID resume and Home's recent
  work preview independent. Reuse [session discovery](../../../../packages/db/src/session-discovery.ts)
  ordering by update time and stable ID, title filtering before pagination
  and the current folder default. Keep search literal and local. No
  transcript loading for previews. Use sanitized title or Untitled plus
  agent, age and a collision-safe distinguishing reference when necessary.
- Tab expands to **All folders** only on request. Show folder context then,
  keeping the query and restarting from the first result. Other-folder
  rows explain how to continue there. Keep the existing admission check.
  Never switch project, change working directory or inherit grants. Keep
  the full distinction visible when path labels collide or are shortened.
- On filter or scope change cancel the old view, own the read until it
  settles and reject late results. Keep one read generation authoritative.
  Ignore repeat and Enter during page transitions. Separate loading,
  no saved chats, no matches, no more rows, archived/deleted items and
  store failure with retry. A first empty page never implies another
  project's existence. On a stale cursor or disappearing target refresh,
  retain a surviving selection by ID if possible, announce any change and
  require a fresh Enter. No automatic selection on retry.
- On Enter recheck visibility, eligibility, folder and ownership. Apply
  unit 2a's switch guard before losing any draft, chips or paused queue.
  Preserve the previous chat and picker position on cancellation or failed
  restore. Avoid exposing a different chat to an old pending send. Include
  the first page, last partial page and keyboard route in Help.

Integrate [10.7a](chat-titles.md#user-journey) after navigation works.
Reserve **Ctrl+X Actions** for the focused list in 5.4. Keep typing,
including `x`, in the filter. Add Rename and its **Ctrl+R** shortcut
in 10.7a only on a ready, eligible row. Filter by the effective name before paging. Recheck the
original ID and revision when saving. Reapply the existing query and
keep a surviving selection by ID. Guard against stale keys if the row
disappears. Confirm the name survives archive and authorized restoration.
Renaming is independent of the removal decision below.

## 10.5 · Manage chat history from Settings

Today [Maintenance](../../../reference/cli/settings.md#installation-and-maintenance)
already archives eligible chats **and runs** in a project and restores an
archive. Keep those two actions and preference reset separate. Add a
searchable **Chat history** task in idle Home → `/settings` → **Maintenance**.
In chat explain the Home route and how to return to this conversation.
Opening Help, Settings or Resume must never leave a chat automatically.

| Need | Action and result |
|---|---|
| Start over with the previous chat still available | Keep `/clear` and the existing unsent-work guard. |
| Tidy this project's completed chats and runs together | Keep **Archive local history** and **Restore archived history**. Show both counts. |
| Remove one, several or all eligible chats in this folder | **Move to Deleted chats** after review. Hidden from ordinary lists and direct resume/export. Retained on disk and recoverable. |
| Bring back a deleted chat | Open **Deleted chats**, choose the intended rows and review **Restore chats**. Never resume automatically. |

The last two actions require [ADR-0232](../../../decisions/0232-delete-selected-chats-with-a-recoverable-record.md).
Use recoverable deletion for this phase. Irreversible erasure would require
a separate retention decision covering accounting, content copies, logs,
WAL, media and backups. Do not label this action permanent, offer a silent
purge or suggest deleting the database. Keep [D33](../../current.md#wave-gating-decisions)
shell retention and compatibility work separate.

The [maintainer walkthrough](implementation-log.md#maintainer-walkthrough-on-2026-12-19)
extends Settings with [separate recovery](../../../decisions/0256-recover-individual-workflow-and-agent-history-items.md)
for workflow runs and historical Activity. Repeat the selection and
confirmation checks below for each list. Verify pin preservation,
retention across visible and removed summaries, parent chat recovery,
terminal settlement and isolation from archives. Removing a chat must
still leave every independent workflow run intact.

### Selection and review

```text
  Chat history    This folder                       2 selected
  > [x] Trial run                                 Yesterday
    [ ] Project plan                              Monday
    [x] Test brief                                Sunday
    [ ] Review                                    In use · kept
  Space select   Enter review selected   Esc back
```

```text
  Move 2 chats to Deleted chats?
  This folder · 0 runs affected · 1 in use stays visible
  Chats stay on this device. Restore them from Deleted chats.
  [Ctrl+Y] Move 2 chats     [Ctrl+N] Keep     Esc back
```

The two frames above show successive steps. Only the active step owns
the keyboard. At the 80×24 floor fit each into 66 content cells and keep
the selected identity and both confirmation outcomes in view.

1. Start with no selection. Offer **Review this chat** for a single
   eligible row and Space for multi-select across pages. Once any rows
   are selected, Enter reviews exactly that selection. Keep a selected
   count, a clear-selection action and a review list. A change of filter
   asks to clear the selection or returns unchanged. No hidden selected
   rows under a new filter.
2. Provide a separately named **Select all eligible chats in this folder**
   action only with an empty filter. Distinguish it from **Select this
   page**. Show exact counts across pages, excluded categories and a
   paged review. Bind the preview to a stable selection and revision.
   No cross-project bulk operation. Disable confirmation if membership,
   counts or scope cannot be proved.
3. Use the existing guarded maintenance flow. Keep is the default.
   Require an explicit review followed by a fresh Ctrl+Y after the
   measured preview. Normal Enter, held keys, paste, a resize, stale
   input or the opener itself cannot publish. Esc backs out with the
   selection intact. Regenerate a stale preview and require fresh review.
4. Report actual count, project, remaining exclusions, retained data and
   **Open Deleted chats**. Restore one or many via the same review.
   Refresh Home, search, counts, pinned items and Resume from the committed
   store. Never open a neighboring chat automatically. If reconnection
   fails after commit, report the recorded outcome separately and offer
   a reread. No automatic replay.

### Storage before controls

Extend the [archive owner](../../../../packages/db/src/history-archive-store.ts)
before [the Home controller](../../../../apps/cli/src/popups/history-maintenance-session.ts).
Archive already sets the deletion timestamp and archive identity. A timestamp
alone is ambiguous. Define distinct removal provenance, membership and
restoration rules in the [database reference](../../../reference/shared-core/database-schema.md).
Use a project-bound operation identity and verify current membership on
restore. Preserve the validity of the remaining members after a partial
restore. Bind each preview to the exact revision and member set, including
off-page eligible members. If that set cannot be reviewed within the
storage or input limits, offer smaller groups before publication. A stale restore cannot undo a later removal. An archive restore
cannot revive a deleted item. Never reuse a mixed archive operation to
delete chats.

- Reuse the admitted database identity, bounded cancellable preview,
  revision check and one transaction from
  [D64 maintenance](../../../standards/security-review.md#d64-settings-maintenance).
  [ADR-0258](../../../decisions/0258-allow-readers-during-selective-history-changes.md)
  allows WAL readers during the selective write. Mixed project archives
  retain sole access.
  Recheck all selected IDs, versions and eligibility at publication. Exclude
  live, parked, held, unresolved and closing work. On any change abort the
  reviewed set atomically. Preserve receipts, provider registrations,
  credentials, prices, files, exports, notes, media, pins and workflow runs.
- Reuse the safety checks without copying the full archive scan into
  each search or keypress. Page metadata with a stable cursor. For a bulk
  preview use bounded batches and set-based eligibility checks. Keep the
  exclusive write window out of the reading and confirmation steps.
  Measure database statements, peak memory and cancellation on a large
  project. A partial scan cannot authorize **all**.
- Check every discovery and direct-ID reader, including shell list, resume,
  chat export, search, recent entries and cached previews. Keep accounting
  available without opening chat content. Lazy-load sanitized metadata
  only. Never log titles, prompts, selections or private paths. Test old
  readers and migrations. Disable the writer if an older client could
  reopen removed content. Rollback preserves hidden state and a supported
  restore path.

## Exit proof

- [ ] Q14 tests 0, 1, 6, 7, 12, 13 and 1,001 rows, identical timestamps,
  duplicate and missing titles, Unicode, literal wildcard text, narrow
  windows, paging without special keys, cancellation and stale reads.
  At 80×24, a person sees the next-page cue and can reach row 13 and
  return to row 6 in both renderers. Never require loading all sessions.
- [ ] Q15 proves single, page, multi-page, all eligible, partial restore,
  delete again, stale restore, second connection, simultaneous settlement,
  failed transaction, crash after commit and restart. Verify zero changes
  after cancellation, no mixed archive revival and no benefit to an old
  grant. Include read-only history and unreadable records.
- [ ] Extend native picker, mounted session, history archive, operator
  settings and direct-ID tests. Update [Home](../../../reference/cli/home.md),
  [chat](../../../reference/cli/chat-session.md) and Settings as implemented.
  Both slices require full D64 review and separate security sittings.
