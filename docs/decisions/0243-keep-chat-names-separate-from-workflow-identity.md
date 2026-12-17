# ADR-0243: Keep chat names separate from workflow identity

- **Status**: Accepted
- **Date**: 2026-12-17
- **Related**: [Local-first design](../standards/architectural-principles.md#3-local-first-by-default), [export](0026-session-export-to-workflow.md), [usage coverage](0104-unknown-provider-usage-is-durable-cost-uncertainty.md), [interruptions](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [display text](0123-restored-transcripts-use-host-recorded-display-text.md), [generated titles](0244-generate-chat-titles-on-the-selected-connection.md), [MVP-A43](../roadmap/phases/mvp-12/chat-titles.md)

## Context

The maintainer included editable names in MVP-12. The existing saved title
also supplies the workflow export. A late rename can change the next target,
a turn flush can put the original value back and an unmanaged update can
invalidate usage coverage. Short messages with attachments can include
framing in the saved title. The open question is how to give the user a
durable name while preserving existing exports and accounting.

## Decision

Keep the existing session title as the stable input to the
[export mapping](../reference/contracts/agent-session-spec.md#export-to-workflow).
For new chats fix the export seed on the first retained turn using safe,
compact user input. If it has no usable seed, keep the session identity
fallback even when a later turn supplies a better local label. Preserve
existing records and reviewed target checks.

Store editable display metadata separately, keyed by the same session.
Give the user's name priority over a generated name, then the local label.
Saving the same visible text by hand also establishes user ownership.
Use one effective name for display, literal filtering and the existing
list title field. Continue selecting, resuming and exporting by ID.
Keep names out of prompts, logs and workflow metadata added by this feature.

Use the session writer and a conditional transaction to check identity,
scope, visibility and the expected name revision. Keep title changes
independent of last activity, transcript order and usage. The
[database reference](../reference/shared-core/database-schema.md) owns
the migration, compatibility rules and query contracts.

An in-memory override disappears on resume. Updating the session record
from a background callback races the persister and couples renaming to
export. Replacing every export ID with a session ID would break existing
project discovery. Separate metadata avoids all three problems.

> Amended 2026-12-17: the [MVP-A43 review](../roadmap/phases/mvp-12/findings.md#chat-title-review)
> of this proposal with [ADR-0244](0244-generate-chat-titles-on-the-selected-connection.md)
> identified an earlier export boundary and unsafe historical prefixes.
> The first-turn rule above applies only if no earlier export has locked
> the choice. This proposal remains open.

### First use and compatibility

Keep a durable distinction between an undecided export seed, the fixed
session ID fallback and a fixed text seed. The first retained turn or
the first authorized publication attempt fixes the choice, whichever
comes first. An empty export must keep its ID on future turns. A preview
alone changes nothing. Once locked, a failed file write cannot unlock
the choice. Revalidate the same-session target, source revision and
ownership under the writer. Limit shell provenance updates to their
own fields. Older snapshots cannot clear the choice. Preserve existing
exports and refuse ambiguous ownership. Check both legacy naming
directions. Withhold project export when an old seed could disclose
a hidden fragment through the target. Require a safe, complete target
before displaying or approving a path. See the [export cases](../roadmap/phases/mvp-12/chat-titles.md#workflow-identity).

A truncated legacy label cannot prove it was masked before clipping.
Allow display and matching only with trusted, complete, safe evidence.
Otherwise hide it in all name projections, including JSON and editor
prefill, and allow a fresh local name. Preserve the historical record
under the existing export and retention rules. Tell people why a label
is unavailable. Keep the comparison text consistent with safe display
and the [bounded search contract](../roadmap/phases/mvp-12/chat-titles.md#display-and-search).
An accepted name must be findable from its complete visible spelling.

Open the editor without consuming the composer or input history. Reserve
printable input for filtering. Follow [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md).
Only a deliberately selected save action establishes manual ownership,
including when keeping the same text. A bare Enter chain changes nothing.
Treat menu selection, editing and sending
a request as separate actions. A title receipt may update cost information
while preserving chat activity, lookup order and workflow identity.
Older readers may show the original value. Observe the [database limits](../reference/shared-core/database-schema.md)
on running older writers.

## Consequences

### Positive

- An offline user can rename and find a conversation without a model call,
  a change in list order or a new workflow file caused by the rename.

### Negative

- Every discovery path must resolve the same name. Test bounded reads,
  stale cursors, maintenance, simultaneous writers and mixed versions.
- An older reader may show the original label. Preserve newer metadata
  across downgrade and explain that renaming cannot erase stored content.

> Accepted 2026-12-17 under delegated authority for MVP-12.
> The [implementation review](../roadmap/phases/mvp-12/findings.md#implementation-decisions--2026-12-17)
> records the owner and outstanding verification.
