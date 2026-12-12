# ADR-0170: Waiting messages form one follow-up turn

- **Status**: Accepted
- **Date**: 2026-12-02
- **Related**: [ADR-0169](0169-queued-messages-have-deliberate-next-actions.md) (supersedes), [ADR-0157](0157-input-typed-ahead-is-queued-and-never-answers-a-card.md), [ADR-0061](0061-cli-input-layer-file-injection-and-shell-escape.md), [ADR-0153](0153-relavium-keeps-project-and-global-notes.md), [interactive chat](../reference/cli/chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs)

> Amended 2026-12-12 by [ADR-0211](0211-send-once-and-recover-by-operation-outcome.md). An unresolved dispatch or changed recipient pauses automatic grouped release until the next destination is confirmed.

## Context

This decision supersedes ADR-0169's one-turn-per-message release. While an answer is
running, a person might type a request and then qualify it in a second message. With
separate turns, the model can act on the request before it sees the qualification.
The maintainer requested that the waiting messages and attachments reach the model
together in one new turn.

## Decision

**Send the waiting messages as one new user turn.** After normal completion or a
plain composer `Esc` with messages waiting, use the existing turn settlement and
keyboard ownership conditions. At release, claim the waiting messages together.
Keep their arrival order within the turn and preserve the unsent editor draft.
Messages queued after that claim wait for the next eligible ending. Empty idle
`Enter` sends the whole paused queue. `Ctrl+C` and card-owned stops keep their
existing pause behavior. ADR-0169's keyboard ownership, repeat guards, and visible
preview requirements carry forward.

Prepare each claimed message and its own attachments through the existing
outbound path. Join the prepared messages with blank lines for the model and join
their compact display text the same way for the transcript. Use one ordinary session
admission and history entry. File marker positions and Notes quote evidence stay
local to their original messages. The normal request receives the verified file
touches from all items. File rereads, command-output framing, and tool approvals use
their existing boundaries.

Keep the existing queue byte and message limits. Apply the existing one-draft
attachment count limit to the combined queue, including items being prepared.
Refuse a new item that exceeds it and keep the draft and attachments available.
If attachment verification or admission fails before sending, keep every claimed
item and pause with guidance for editing or retrying. Consume the claim only once
at normal admission. The existing stop, replacement, and teardown rules still
govern cancellation and queue lifetime.

Keep the waiting count, unnumbered previews, `Esc stop & continue`, and `↑` take-back.
Use `Enter send waiting` for the paused empty composer and `[d] Remove message` for
the focused preview. The removal key acts only on the message shown. Disclose when
the selected `auto` mode can continue without asking.

Separate turns would allow action before later qualifications arrive. A command or
send-now toggle would add another choice to the normal type-ahead flow. Joining the
waiting messages at release gives each follow-up the context the person supplied.

## Consequences

### Positive

- One follow-up turn lets the model reconcile all waiting instructions before acting.
- The composer keeps the existing shortcuts for editing, stopping, and removing messages.

### Negative

- Preparing the whole group can take longer before the next answer starts. Keep the
  preparation visible and cancellable, and reuse the existing model context checks.
- One unreadable attachment can pause the group. Preserve every waiting item and
  tell the person how to recover it.

## Verification

Use one Unit 7 increment. Cover the shared claim and admission, both chat hosts and
renderers, normal completion, composer `Esc`, manual resume, late arrivals, attachment
ownership, Notes evidence, and cancellation before admission. Check one model-facing
user turn and one durable entry in a compiled-terminal fixture. Recheck the Unit 7
input budget and run two independent review rounds and a separate D64 security review.
