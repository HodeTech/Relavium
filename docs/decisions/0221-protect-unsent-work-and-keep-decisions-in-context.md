# ADR-0221: Protect unsent work and keep decisions in context

- **Status**: Accepted
- **Date**: 2026-12-14
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md), [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md), [ADR-0139](0139-a-workflow-run-is-hosted-inside-the-home.md), [ADR-0157](0157-input-typed-ahead-is-queued-and-never-answers-a-card.md), [ADR-0170](0170-waiting-messages-form-one-follow-up-turn.md), [MVP-12](../roadmap/phases/mvp-12.md)

> Amended 2026-12-23: [ADR-0146](0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) applies the first-run input guard and
> initial focus to provider setup. Its amendment keeps the order of choices distinct from keyboard focus.

## Context

An idle interrupt can clear a draft or paused waiting messages before the person sees what they lost. A live approval can occupy the keyboard while the user needs to reread a prior instruction. A parked input gate can be rejected in Home but the planned answer field remains unfinished.

## Decision

Refine the shared interrupt model for idle work. The first unarmed interrupt opens a review of exactly the draft and attachments, or the waiting group when no draft exists. Keep is the default. Require a fresh guarded discard. Explicit destructive navigation also names any loss. Preserve the separate armed stop-and-exit path during execution, with a visible loss count and destination. Do not persist abandoned drafts. Follow [the state table](../roadmap/phases/mvp-12/transcript.md#2a-stop-discard-and-leave).

Keep decisions docked. Give a supported reader keyboard-only history access behind a pinned decision. Scroll never changes the reviewed target or counts as reading required approval pages. Use an explicit measured editor for the outstanding Home input gate. Disclose durable answers and keep secret input separate. Preserve guarded broad approvals and distinct withdrawal actions. See [unit 6](../roadmap/phases/mvp-12/reviews-and-questions.md).

Offer a small, local, engine-executed sample before credentials in the existing first-run popup. Keep the prompt and drafts through setup. Do not silently send a command-like initial line as model input. Keep the original Home owner and [launch rules](../roadmap/phases/mvp-12/entry-and-discovery.md).

Repeated interrupts alone would still allow key repeat to discard private work. An undo log would retain text never submitted. A second focused transcript window could misroute an answer. An illustrative canned sample would fail to test the engine journey.

## Consequences

### Positive

- A user can reread the reason for a request, decline it and still recover the draft.
- The first useful result and a parked text gate can both be reached from Home.

### Negative

- Explicit discard adds a decision. Only show it when something would actually be lost.
- A process failure can still lose volatile text. Explain the difference between a saved chat and its draft, and test interrupted setup.
