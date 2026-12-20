# ADR-0232: Delete selected chats with a recoverable record

- **Status**: Accepted
- **Date**: 2026-12-16
- **Related**: [D33](../roadmap/current.md#wave-gating-decisions), [ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0173](0173-settings-maintenance-keeps-preferences-and-history-separate.md), [ADR-0221](0221-protect-unsent-work-and-keep-decisions-in-context.md), [history maintenance safeguards](../standards/security-review.md#d64-settings-maintenance)

## Context

A person may want to remove one private conversation or clean up a group.
The available archive operation includes eligible workflow runs and restores
a batch. It already uses the database's deletion marker. Unqualified removal
could hide the wrong work, make accounting disappear or let a general archive
restore silently bring a deleted conversation back.

## Decision

Offer reversible deletion of selected, settled chats in the current project
from idle Home Settings. Use a separate **Deleted chats** view for recovery.
Explain retention before confirmation and on the receipt. Preserve the
existing archive and restore actions independently. A deletion cannot select
an archived chat or a workflow run. Each restoration must prove ownership
of the current removal. Keep provider records, costs, holds, pins, files,
exports and dependent history attached to their original owners.

Use the same verified store, exclusive publication and conflict checks as
history maintenance. Require a complete reviewed selection, a fresh guarded
answer and a single transaction. Refuse unsupported ownership and stale
evidence. Old readers must keep removed chats hidden. Follow the
[database reference](../reference/shared-core/database-schema.md) and
[unit 10.5](../roadmap/phases/mvp-12/chat-history.md) for implementation.

A filter over the existing archive could accidentally include runs and
would inherit batch restoration. Purging rows could break reconciliation
and cannot ensure erasure from SQLite journals, backups or external copies.
Keep irreversible content removal outside this decision. D33's shell work
and the existing release order remain separate.

## Consequences

### Positive

- One or many chats can leave ordinary discovery and be restored deliberately
  without changing other project history.

### Negative

- Content remains on disk. Call the action **Move to Deleted chats**, show
  that no space is reclaimed and avoid any promise of secure erasure.
- A second open connection can delay the operation. Show how to retry with
  a new preview and keep the old selection inert.

> Accepted 2026-12-17 under delegated authority for MVP-12.
> The [implementation review](../roadmap/phases/mvp-12/findings.md#implementation-decisions--2026-12-17)
> records the owner and outstanding verification.

> Amended 2026-12-21 by [ADR-0258](0258-allow-readers-during-selective-history-changes.md).
> Selective moves and restores require one writer and allow concurrent readers.
