# ADR-0282: Review child work and retain eligible results

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Child sessions](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [bounded relay](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [inspection](0222-inspect-delegated-work-and-recover-without-replay.md), [origin](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [lineage](0280-correlate-delegated-costs-and-nested-workflow-runs.md)

## Context

An operator may need to start a catalog worker while keeping the next
message private, steer an existing worker or inspect what survived a
disconnect. A summary in Activity does not establish that the intended
recipient received a result. Replaying a chat turn can repeat an effect.
A full transcript would retain unrelated private material and a live
session would require authority after the person left.

## Decision

Complete the [child-session foundation](../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage)
with the existing catalog resolver, read-only grant intersection, standard
task and result, root ledger and shared tree limits. Preserve the
[operator controls](0202-delegation-limits-and-budgets-are-operator-controls.md).
Keep the root and its worker branches independently addressable. A parent
turn interrupt targets that turn. Stopping a branch revokes its pending
actions, cancels its descendants and joins settlement. A host or
conversation close stops all its live branches. Failure of one child
leaves unrelated work available subject to shared limits. A wait suspends
only its dependent path. Leaving it preserves the child and the composer.
Fence new admissions before a bounded teardown. Retain occupied capacity
through acknowledged release. Show uncertain settlement explicitly.

Use `/spawn <agent> <task>` for a catalog launch and
`/tell <worker> <message>` for a follow-up in either interactive chat.
Require a live session and the applicable effective tool grant.
A typed command opens a dedicated review. Show the exact text, catalog
identity and route, effective tools, worker limits, immediate recipient,
possible return of the task and result to the parent model, potential
paid parent turn and retention of the approved excerpt and activity.
Keep the raw command out of recall, titles, diagnostics and ordinary
chat history. Preserve [origin restrictions](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md)
on the approved exchange and its derivatives.

Address a direct worker by exact identifier, original immediate parent
and reviewed assignment revision. A name cannot select a target.
Never replace a lost worker with a fresh one. Steering is a labelled
message at a safe boundary. Distinguish queued, applied, expired and
cancelled. A queued message expires five minutes after queue admission
or at any earlier applicable deadline. Recheck at dispatch. A follow-up
or restart cannot reset that clock. Stopping the target cancels its queue.
A waiting question keeps its own answer path. A retained idle worker
requires [reviewed continuation](0242-continue-eligible-agents-across-chat-turns.md)
with both destinations and retained context. A delayed message cannot
start a new assignment. Preserve separate drafts and keyboard focus
when concurrent requests arrive. Activity remains an inspector.

For an addressed permission decision the root host presents the exact
worker, revision, purpose, recipient, scope and cost consequences. Use an
existing confirmation surface with a fresh, displayed action and a live
owner. Only Ctrl+Y on the fully presented review authorizes this
request. Refuse an incomplete or changed display. Bind the answer to
the exact request, attempt and revision. A decision authorizes at most the named launch, follow-up or
result use. Revalidate before consuming it. Changed terms, expiration,
cancellation, a duplicate, model output and queued input cannot approve.
Keep existing budget and tool approvals separate. Do not supply children
with governed tools or their own approval hook.

Keep ordinary workers live only. For a separately selected recoverable
profile require the operator's storage consent, a review deadline and
known bounds before launch. Support local inspection of committed results
at level 2. Do not claim resumable group work. Disclose the
[unencrypted local database](0050-cli-history-db-at-rest-posture.md),
permitted readers, operations available offline, deadline and size limit.
An interruption can lose unacknowledged captures. The review window ends
at the earlier of the agreed local review deadline and 24 hours from
admission. At or beyond that instant deny access. Limit the operation
to 8 MiB of serialized retained material in total, including inputs,
definitions, results, versions, metadata and the index. Apply the source
ceiling separately at capture. This window never extends a five-minute
model return. Give core a private artifact port scoped to one parent
and operation. Use the host's existing private history database
for bounded records. Avoid a second filesystem tree and any model-facing
path. Keep scratch in bounded memory and discard it on retirement. Refuse
unbounded or unsupported material. Persist only approved inputs, the
admitted definition when needed, constrained results, versions, source
and recipient restrictions, expiry, remaining limits and settlement
references required by that profile. Keep child transcripts, grants,
private reasoning and connection secrets out. Commit a payload, its
origin, integrity check, index, version and disposition together before
acknowledgement. Keep delivery and actual use separately observable.
A failed commit fences dependent sends and leaves an explicit gap.

On reopen, check the durable owner, supported reader, integrity,
visibility, expiry, audience, source and current authority. Report gaps
and pending or unknown effects. No automatic send or attachment follows
a read. For a permitted continuation construct a new reviewed assignment
from the last verified, committed boundary. Preserve lineage and spend.
Revalidate inputs and remaining resources and obtain fresh consent. An
uncertain action cannot be replayed. Never restore a process, queue,
approval or tool grant. Level 2 review alone enables inspection only.
[Recovery levels](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#recovery-levels)
separate that guarantee from resumable groups.

Hiding a chat hides its records. [Removing an Activity summary](0256-recover-individual-workflow-and-agent-history-items.md)
hides only that summary. A visible child can keep an anonymous ancestor.
Display an activity reference only while its own visible summary exists.
Rotation of the recovery list restores nothing. Private artifact withdrawal
invalidates that content and its derivatives independently. Fence late
writers and invalidate affected cached views. Restoration may restore
visibility within retention after fresh checks. Expiry and final deletion
deny access immediately. Reclaim rows idempotently without promising
physical erasure of SQLite pages or backups. Preserve the root charge and
its administrative association. A conversation rewind must stop and
settle affected branches before replacing history. Remove later frames
from the new context. A fork starts with no inherited child, assignment,
private evidence or permission. Neither operation rewrites historical
accounting. These constraints apply if those commands are implemented.

## Consequences

### Positive

A person can distinguish a result they inspected from one that reached a
model. A follow-up stays with its intended owner. Bounded records can
survive a lost notification without reviving live authority.

### Negative

A change of source, policy or connection can make a previous result
unavailable. A missing safe boundary can require a new assignment.
Recoverable work depends on the private store and explicit retention
limits. Inspecting a historical summary alone cannot establish completion.
