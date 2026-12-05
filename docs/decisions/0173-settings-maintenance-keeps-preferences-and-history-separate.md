# ADR-0173: Settings maintenance handles preferences and history separately

- **Status**: Accepted
- **Date**: 2026-12-03
- **Related**: [ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0063](0063-cli-config-write-contract.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [D33](../roadmap/current.md#wave-gating-decisions), [CLI settings](../reference/cli/settings.md)

## Context

The Home's Settings identifies the running CLI and the operator file. Each
editable row can already return to its default. A reset across rows would
change several preferences in one operation. The local SQLite store has a
different lifetime and holds conversations, workflow runs, accounting,
provider registrations, custom pricing and media references. Its write-ahead
log can contain committed data while other CLI processes have the database
open.

Codex separates starting a fresh chat, archiving a chat and permanently
deleting a chat. OpenCode exposes session deletion as an explicit operation.
Claude Code treats setup diagnostics and broken-configuration recovery as
distinct flows. A Relavium maintenance action needs to name the same scope
from preview through receipt.

## Decision

Add two Home-only maintenance actions, each with its own preview and explicit
confirmation.

**Restore editable preferences** removes saved keys for the typed editors in
the Settings registry. The preview identifies the selected operator file,
each changed row and its resulting value. Dedicated model, startup mode,
permission and credential flows retain custody of their own state.
Hand-authored advanced settings, repository layers and saved agent
definitions keep their authority. Where a lower layer still supplies a value,
the preview explains that outcome. A reset with no selected values to remove
ends without publication.

Use the existing closed config writer, strict schema, conditional publication,
and guarded confirmation. Bind the proposed effects to the admitted bytes.
The preview includes any changed egress, Notes or Undo effects and the
potential loss of comments and ordering. Preserve the original bytes in a
private, owner-protected recovery copy before publishing. A fresh review is
required after a conflicting edit. A failed recovery copy aborts the reset.
Return a named result with the config target, recovery location and apply time.
This explicit action adds a bulk operation to ADR-0172's row editing contract.

**Archive local history** moves selected completed conversations and workflow
runs out of the normal History and Resume lists. Start with the current
project's scope. Preview the number and scope of records and give the operator
a matching Restore action. Recheck the selected records at publication and
exclude active and parked work, live leases and unresolved usage or effects.
Keep accounting, provider registrations, custom pricing, pins and media
references attached to their original owners. Retain enough provenance to
restore the selected archive operation without affecting a later one. The
preview and result say that archive retains data and does not free disk space.

Implement the archive through the D33 history lifecycle and the existing
database ownership rules. Store the archive and its restoration evidence in
transactions. Prove History, Resume, costs, leases, receipts, media and
interruption behavior before adding the Settings button. A work owner that
cannot establish a safe archive boundary refuses the change.

A full replacement of the SQLite store would also reset registrations, custom
pricing and accounting, and would require a cross-process maintenance
boundary and a separate recovery and erasure policy. A single factory-reset
action would combine unrelated data ownership and makes the confirmation
harder to interpret. Choose scoped preference restore and recoverable history
management for Settings.

## Consequences

### Positive

- A person can restore the supported settings without rebuilding the install
  or losing configuration owned by a dedicated flow.
- A fresh History view can be recovered. Saved amounts and dependent records
  retain their original meaning.
- Every change is previewed against its actual target and reports its outcome.

### Negative

- The recovery copy and archived rows take disk space. The product discloses
  retained bytes and uses private storage for the copy.
- History maintenance requires a verified database lifecycle. Keep the
  dependency on D33 explicit and ship the archive and Restore together.
- Settings resets and history operations are available only at an idle Home,
  with the actual target visible and the host owning input.

## Verification

Cover conflicting source edits, cancellation, guarded setting effects, mixed
editable and file-only values, custom operator paths, backup failures and
post-publication durability. Exercise active and parked work, other CLI
processes, SQLite WAL, usage receipts, preserved references, recovery and
transaction retry. Test both terminal renderers at the 80×24 floor. Run a
separate D64 security review of both maintenance paths.
