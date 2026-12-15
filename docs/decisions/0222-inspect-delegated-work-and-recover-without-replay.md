# ADR-0222: Inspect delegated work and recover without replay

- **Status**: Accepted
- **Date**: 2026-12-14
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0098](0098-a-session-effect-row-holds-no-result-and-never-replays.md), [ADR-0117](0117-a-denied-tool-call-returns-to-the-model.md), [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [ADR-0128](0128-content-free-tool-receipts-ground-later-chat-turns.md), [ADR-0131](0131-a-round-that-made-progress-resets-the-correction-budget.md), [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md), [ADR-0203](0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md), [ADR-0204](0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md), [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md), [MVP-12](../roadmap/phases/mvp-12.md)

## Context

A successful delegation call can mean only that a request to start was accepted. A long list of starts hides the exceptions. A failed write can end the parent turn while some reports are in flight. Existing receipts cannot say that an answer incorporated those reports.

## Decision

Use a single launch summary per parent turn with separately visible exceptions and an operator-only Activity tree. Show the bounded live assignment, grant differences, attempted model and effort, observed usage and delivery status when known. Retain only bounded historical summaries under the [existing activity owner](../roadmap/phases/mvp-12/delegation.md). Keep private reasoning and parent prompts out of the inspector. An inspected result remains available to its actual parent. Do not infer transitive control or increase worker powers.

Expose eligible project workflow names to the interactive root only after a separate, revocable, chat-local selection. Keep generated YAML review and saved-run confirmation independent. A name cannot confer execution rights. Keep rooted glob matching, describe its scope and distinguish a second check from independent evidence.

Treat a proven, admissible missing parent before any effect as a bounded correction opportunity. Full review still applies to any replacement call. A Git ignore rule alone neither prohibits a direct report nor grants permission. Keep uncertain outcomes terminal for that operation. Separate committed chat, next-request content, worker delivery and file outcomes. A person can explicitly review and attach an eligible live result to a new message under [unit 4](../roadmap/phases/mvp-12/recovery.md). Apply a ceiling of Ask for this message, preserve Plan, show the effective mode before sending, and never transfer a grant or replay an action.

Storing full prompts and all tool bodies would expand retention. Retrying a whole turn could repeat a committed effect. Suppressing every tool row would lose errors and ordinary calls. Automatic catalog injection would disclose names on unrelated turns.

## Consequences

### Positive

- A person can inspect a grandchild or recover a report without silently consuming it, rerunning work or double counting spend.
- The host can state exactly which evidence is unavailable.

### Negative

- Older sessions may lack parent or delivery records. Mark gaps explicitly and accept existing rows without reconstruction.
- Reusing a result can incur model charges and retain an excerpt. Show the exact payload, receiver, coverage and consequences before a new user send. Require review of the journal and host changes.

> Related scope · 2026-12-15. [ADR-0130](0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md), [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md).
