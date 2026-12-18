# ADR-0248: Confirm a fresh chat once at the point of departure

- **Status**: Accepted
- **Date**: 2026-12-18
- **Related**: [ADR-0062](0062-context-compaction-and-cli-history-commands.md), [ADR-0145](0145-the-cli-has-one-surface-language.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0221](0221-protect-unsent-work-and-keep-decisions-in-context.md), [Home and command discovery](../roadmap/phases/mvp-12/entry-and-discovery.md)

## Context

A person can type `/clear` expecting to clean up the visible transcript.
It ends the current chat and starts another. The person may have no
draft or waiting message. The change of context is consequential even
then. The existing discard review protects unsent material, while the
[command matrix](../reference/cli/surface-language.md) classifies
starting fresh as instant.

## Decision

Keep `/clear` as a lifecycle command with a one-line completion notice.
In both interactive chats use the existing measured discard owner for
one departure decision before dispatch. Ask whether to start a fresh
chat even with an empty composer. Explain what happens to the current
conversation. Add the loss summary and discard action only for work
that would be lost. Do not stack another popup over this guard. Default
to keeping the conversation. Require fresh affirmative input tied to
the chat and work actually shown. A changed target or loss needs a new
review. Cancelling the review keeps the conversation and unsent work
unchanged. A bare Home has no conversation to clear.

Keep the [existing lifecycle](0062-context-compaction-and-cli-history-commands.md),
scripting behavior and concise completion notice. Keep the old chat
available only to the extent it was saved. Do not imply that starting
fresh removes a stored conversation.

Relying solely on the discard check leaves the most common empty
composer unprotected. Stacking another confirmation on top of that
check would ask twice about the same transition and make a held key
harder to reason about.

## Consequences

### Positive

The person sees the destination before leaving a live chat. A typed
command and a palette selection reach the same decision.

### Negative

Starting fresh in an empty chat takes one more action. Keep that
choice short and show counts only when relevant.
