# ADR-0291: Bind job controls to the displayed operation

- **Status**: Accepted
- **Date**: 2026-12-30
- **Related**: [Surface language](0145-the-cli-has-one-surface-language.md), [questions](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [inspection](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [review reservations](0281-reserve-read-only-work-through-verification.md), [foreground comparison](0286-review-supplied-comparisons-in-the-foreground-chat.md)

## Context

A foreground operation can keep collecting results while the person edits
a message, reads a report or reviews a decision. New results can change
row order and retire the selected action. A stale keystroke could then
affect another worker. A stop request can arrive before the original
provider reports usage.

## Decision

Use one bounded presentation model in both interactive chats for [Phase
2.7.L](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#p27-l).
The executing owner supplies versioned status, allowed actions and local
inspection. Keep job, generation, branch, position, occurrence and attempt
identity across reordering. A revision can preserve a selection only while
its identity remains eligible. A changed target requires fresh review. A
missed delta requests local state. It cannot trigger a model request.

Show verified obligations, remaining scope, active work, holds,
exceptions, affected recipients and cost state before branch detail. Lead
with the top blocker and next safe action. Count completed and required
obligations apart from unused conditional work. A changed quote or partial
scope needs a fresh choice over the exact omissions. Distinguish planned,
started, sent, settled, supported and independently checked. Expose
elapsed time and original deadlines. Show an estimate only with a current
basis. A stopped operation can still be settling. Withdraw corrected or
inaccessible detail, cached pages and pending choices before any further
display. Consult the live accounting owner through final settlement even
after observation access ends. Keep operator actions and system status
independent of model prose.

Use a popup for requested inspection and a sheet for an unsolicited
decision. Preserve [work
inspection](../reference/contracts/delegation-io.md#viewing-workers) and
its active-turn rules. Add a discoverable keyboard path to inspect or stop
with a nonempty draft or a pinned card. Return to the same eligible card
with approval precedence, composer content, focus and scroll position
intact. Keep local stop available for the identified job even if evidence
or a new quote cannot be displayed. A resize, paste, retained key, change
in route, changed scope or incomplete display cannot authorize a new
action. An eligible action needs its complete material terms displayed and
a fresh explicit choice. Bind every question to its origin, distinct
question ID, revision, eligible reader, attempt and deadline. Recheck
these at submission. Never retarget an old response, even with the same
text or a new question from the same attempt. Preserve the [question
relay](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md),
resident slot and timeout. Viewing or announcing a question grants nothing
and cannot acknowledge delivery. Keep an accessible text equivalent and a
short, deduplicated, content-free announcement for meaningful changes.
Support the keyboard on both renderers. Use inline `--no-alt-screen` in
each host for screen-reader qualification. Keep unattended and machine
output contracts intact.

Address controls to the displayed job. Pausing starts holds new
assignments, including replacements and descendants. Existing loops can
still spend. Pausing spending holds every potentially chargeable operation
including queued calls, unknown prices, continuations, fallbacks, retries,
compaction, review and synthesis. Acknowledge the hold only after the
final physical dispatch owners enforce it. A branch hold combines both for
that branch. Keep unrelated work eligible. Interrupting the parent turn
preserves independent work. Authored workflows and shared dependencies
keep their owners. Closing a report leaves work running. Dismissing an
optional [root check](0287-verify-one-review-input-in-the-root-session.md)
clears a pending proposal or requests cancellation of an active check.
Outstanding operations still settle. Stopping a branch or a job prevents
new work in its scope before requesting cancellation. Preserve pending
settlement, receipts, questions and their true dispositions. Release only
the selected live hold after checking the original approvals, deadlines,
sources and reservations. Other holds remain in force. No action resumes
stopped work, an uncertain send or a recovered inspection record.
Assignments outside prior authorization require a new decision. Preserve
the exact preapproved replacement when its trigger holds.

We considered a shared global pause and a transcript row per completion.
Global control makes unrelated work ambiguous and a per-result stream
hides the next user decision.

## Consequences

### Positive

One identity and status model supports keyboard review and inspection
during concurrent work in either host. Stale rows can be refreshed without
repeating an operation.

### Negative

The host must retain a bounded status projection during teardown. Users
need separate explanations for holds, cancellation and actual settlement.
Qualify the presentation with human keyboard and screen-reader users
before claiming accessibility outcomes.
