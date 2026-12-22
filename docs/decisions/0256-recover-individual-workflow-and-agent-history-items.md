# ADR-0256: Recover individual workflow and agent history items

- **Status**: Accepted
- **Date**: 2026-12-19
- **Related**: [Local-first design](../standards/architectural-principles.md#3-local-first-by-default), [history maintenance](0173-settings-maintenance-keeps-preferences-and-history-separate.md), [chat removal](0232-delete-selected-chats-with-a-recoverable-record.md), [delegated work](0222-inspect-delegated-work-and-recover-without-replay.md), [history storage](../reference/shared-core/database-schema.md), [maintenance controls](../standards/security-review.md#d64-settings-maintenance)

## Context

The maintainer asked to remove individual or multiple workflow and
agent runs from Settings. The archive covers a whole project batch.
Chat deletion changes a conversation. A workflow run, an inline
workflow summary and an agent's activity in a chat have different
owners. A completed operation can still have a pending receipt.

## Decision

Extend idle Home history maintenance with distinct, reversible tasks
for this project's workflow runs and saved Activity summaries.
Keep chat selection, archive operations and recovery scopes separate.
This is a local visibility change. Never offer it as a way to erase
data or free space.

- A saved chat with an agent remains a chat. Show the agent in review.
  A one-shot accounting owner has no recoverable chat or run. Never
  enumerate it as a deleted item.
- A terminal workflow run has its own deletion marker. Bind it to a
  separate removal record with project, operation and time. Match all
  three before restoration. Keep it out of ordinary history, pins and
  direct reads. Preserve the run, its events, outputs, dependencies and
  accounting. Exclude ongoing, parked, held and unsettled work. Share
  this test with new archives. Require a matching terminal event,
  settled usage and effects, no outstanding route reservation or
  uncertain or claimed grant, and ledger evidence for each settled
  USD charge. A zero amount alone cannot establish settlement.
  Never treat a selective removal as archive membership.
- A settled agent or inline workflow summary belongs to its saved chat.
  Move only that summary to recovery storage, preserving its identity
  and original bytes. Restore only under the same visible, settled chat.
  Retain at most the original 32 most recent summaries per chat across
  both lists, ordered by creation time and identity. An older removed
  summary can therefore expire. Disclose this before confirmation.
  Enforce the shared limit and identity across both tables for older
  writers too. Reject a duplicate ID or session, kind and reference.
  Require a valid terminal summary and the same ownership, writer
  and settlement checks as chat removal. A historical delivery label
  is evidence of a past state. It grants no live access or delivery.
  Restore a deleted or archived chat through its own recovery list
  before managing its summaries. A retained child does not require
  its parent worker's summary to be visible.
  Never alter conversation text, model context, worker permissions,
  pending deliveries or the ability to continue an assignment.

Use a bounded project list with stable references. Allow one or more
specific items to be selected across pages. Present every member,
effect and recovery limit. Do not present worker reports, tool
arguments, message text or workflow outputs in the picker. Require a
fresh guarded answer after the complete review. Recheck the exact set,
owners, unaltered database and local claims under exclusive access. Apply one transaction or none. Keep a
committed outcome separate from any refresh failure. Invalidate cached
views, including the last hosted result, without dismissing safety
notices or changing exit status. Restoring never starts work.

Hiding an entire chat to remove one worker would lose unrelated history.
A physical purge would compromise accounting and restart evidence.
A display-only filter in a new client would let earlier readers show
removed entries. Keep the existing run marker and move removed
summaries out of the table read by those clients.

## Consequences

### Positive

An operator can recover a mistaken selection without undoing a whole
archive or touching a different history owner.

### Negative

A busy store or incomplete evidence can keep work visible. Explain the
reason and allow a fresh read. Removal retains local data. Separate
recovery storage needs the same private database and retention bound.
Hide a removed run's pin before paging and preserve its position for
restoration. An older Home can still display a missing pin with its
reference and allow it to be unpinned. Use the updated Home to manage
these entries. Selective removal does not undo a subsequent unpin.

### Rollback

Withdraw the new actions before changing readers. Keep removal records,
retention guards and the original accounting owners. Use the current
reader for recovery. Do not clear deletion markers or roll the database
back over a newer ledger.

> Amended 2026-12-21 by [ADR-0258](0258-allow-readers-during-selective-history-changes.md).
> Selective moves and restores require one writer and allow concurrent readers.
