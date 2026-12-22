# ADR-0258: Allow readers during selective history changes

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [Local-first design](../standards/architectural-principles.md#3-local-first-by-default), [product constraints](../product-constraints.md#hard-constraints), [history storage](../reference/shared-core/database-schema.md#saved-names-and-deleted-chats), [Chat removal](0232-delete-selected-chats-with-a-recoverable-record.md), [run and Activity removal](0256-recover-individual-workflow-and-agent-history-items.md), [project archive](0173-settings-maintenance-keeps-preferences-and-history-separate.md), [maintenance safeguards](../standards/security-review.md#d64-settings-maintenance)

## Context

A second Home can keep the history database open for hours without
writing. The exclusive connection mode used for project archives also
blocked moving or restoring one settled item while that Home was idle.
Closing unrelated terminals interrupted work and gave no information
about whether the selected conversation was in use.

## Decision

Keep one writer for selective moves and restores across chats, workflow
runs and saved Activity summaries. Leave file-backed history in normal
WAL locking mode. Use the existing outer [immediate transaction](https://www.sqlite.org/lang_transaction.html)
for session maintenance. Acquire it once with no busy wait, after the user
has reviewed and confirmed. Compare database identity and revision under
that claim before any local guard writes. Recheck the exact members,
eligibility, leases and live claims before changing visibility. Keep
accounting guards, recovery records and all batches in that transaction.
Roll back the entire operation on conflict. Restore the connection timeout
and report any uncertainty after a commit separately.

A host opening an existing chat takes its per-session claim before crossing the same database
writer boundary and checking adoption. This orders a resume racing with
the final ownership probe. Protect the chat while the host retains work.
A fresh chat gets its own atomic insert. No history database writer
reservation spans operator input or asynchronous review.

Consume the review on every attempt. On contention, allow a fresh review
of the same identities and revisions, even after a project-wide selection.
Never extend it to new arrivals or replay consent. Explain how to refresh
if the selection has changed. Keep the separate mixed project archive and
its restoration under their existing sole-access rule.

A longer timeout would still leave the UI waiting on an idle host.
A separate lock file for each removal would add another ownership
protocol without covering ordinary writes. A deferred read followed by
a write could lose its snapshot while upgrading. Taking the writer
before checking the revision avoids that window.

## Consequences

### Positive

An idle terminal or a reader with a pinned snapshot can stay open. No
schema, dependency, retention or accounting change is needed.

### Negative

[WAL readers](https://www.sqlite.org/isolation.html) can still see an
earlier snapshot until they finish their read. An already rendered screen
or an older client can retain text. Refresh discovery on the next read
and check visibility again on adoption. A concurrent commit, including
one outside the selection, still invalidates review. A simultaneous writer
can temporarily prevent a move, restore or chat takeover.

### Rollback

Return selective publication to the archive lock and require a new review.
Keep all removal records and use the existing recovery lists.

> Accepted under delegated MVP-12 authority on 2026-12-21.

> Amended 2026-12-21 after the mixed-version review. An older client
> takes its existing session claim without crossing a new database
> boundary. The publisher therefore holds the selected owners' existing
> session and title slots until commit or rollback. This replaces the
> extra admission transaction on the incoming host. Acquire only at
> confirmation, release on every outcome and fail the entire selection
> if the host cannot reserve every owner. Load earlier Activity after
> taking the session claim.
>
> Hosted workflow cleanup can outlive the engine lease. Use a separate
> shared, content-free per-run file claim until acknowledged retirement
> or process exit. Allow overlapping handoffs without changing engine
> lease or dispatch authority. An older Home cannot signal its final
> cleanup this way. Finish older hosted work before changing its history.
> See the [storage rules](../reference/shared-core/database-schema.md#run-and-activity-removals).
