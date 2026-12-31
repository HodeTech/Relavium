# ADR-0295: Retire a worker question without replaying its delivery

- **Status**: Accepted
- **Date**: 2026-12-31
- **Related**: [Interrupted turns](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [question cards](0132-the-model-can-ask-the-user-a-structured-question.md), [delegation](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [origin](0245-preserve-the-origin-of-a-delegated-message-across-session-readers.md), [operator controls](0291-bind-job-controls-to-the-displayed-operation.md), [local operation](../standards/architectural-principles.md#3-local-first-by-default)

## Context

Several children can ask the same question. The parent has only the
card contents to match. A second worker can appear or leave after
display. A busy event loop can delay a timeout until after the next
keystroke. A lead can itself be waiting on the root when the original
question expires. Treating a retired card as a stop of the entire
lead can cancel other children.

## Decision

We will bind each displayed [relay](../reference/contracts/delegation-io.md#worker-questions-relay)
to its live matches. A duplicate can supersede an earlier match only
once admitted to the recipient queue. A rejected duplicate leaves the
first card intact. Expiry and withdrawal invalidate matches independently.
A changed set requires a new match even if only one identical question
remains. Require one current owner for submission. Recheck the original
wait at every hop, before committing the local transcript and before
accepting an answer. Cancel an obsolete card without recording a human
choice or asking the parent to guess. Preserve ordinary questions and
the existing no-answer disposition at the child.

A stale relay interrupts only the lead's current automatic delivery.
Keep the interruption, charged work and the original deadlines. Keep
the lead available while its already-active, independently eligible
children settle under their original limits. A separate
pending delivery can get a turn only with its own valid frames and
current authorization. Never replay the interrupted delivery. Without
a subsequent successful turn the lead has no completed synthesis.
An explicit stop, uncertain delivery, other failure or revoked access
retains its existing handling.

Automatically addressing the remaining worker would transfer a choice.
Replaying a mixed batch could duplicate a billable send or expose a
withdrawn message. Treating the event as a human skip would suppress
other questions and misstate the person's intent. We rejected all three.

## Consequences

### Positive

- The operator can trust the visible answer history. A rejected
  duplicate consumes no decision. Unrelated work can still finish.

### Negative

- A fresh card requires a live request and another authorized match.
  Some scopes withhold a whole mixed delivery. Direct the operator to
  inspect Activity and explain that a worker can time out. Never
  reconstruct missing options from the visible summary.
- A lead can spend time waiting for its children after an
  interruption. Keep the original time and cost limits, the visible
  interruption and the ability to stop the tree.

> **Clarification, 2026-12-31.** Cancellation prevents a still-open
> card from recording a choice. If the question already completed,
> later expiry prevents forwarding. Preserve the
> [completed record](0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)
> under its original restrictions.
