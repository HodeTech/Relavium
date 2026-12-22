# ADR-0262: Browse the current chat without an external editor

- **Status**: Accepted
- **Date**: 2026-12-21
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [terminal handoff](0068-full-screen-tui-renderer-ink7-harness.md), [report popups](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [transcript](../reference/cli/chat-session.md#selection-copy-and-the-documents)

## Context

The chat editor command `/edit` hands a temporary copy of the current transcript
to a configured program. Many interactive terminals have no editor set.
An editor launcher that returns immediately can also race the removal
of its input. Both cases leave the person without a document to search.

## Decision

Extend the two interactive chat hosts with a read-only transcript report.
Offer it when no editor is configured and whenever the person explicitly
chooses the local view. Keep the configured editor on the existing
terminal suspension path. A local request must never fall through to
that path, including when the report cannot open. Explain how to open
the local view after a launch failure or an unsuccessful exit.

Use the current view at opening time. Bound the search index, disclose
omissions and keep the inline view boundary visible. Apply the popup
text protections before indexing, displaying or copying. Copy only on
an explicit action. Keep the report independent of model requests,
saved history, editor processes and temporary documents.

Guessing an installed editor would expose the conversation to a program
the person never selected. Importing edited text would change the meaning
of the recorded exchange. Neither is needed for search and copy.

## Consequences

### Positive

- A person can read, search and copy chat entries on either host
  without leaving the terminal or installing an editor.
- Existing editor preferences continue to work.

### Negative

- Search covers a bounded, sanitized view. Identify the range and
  keep the existing full-view text commands available.
- External editors have different process lifetimes. Wait for direct
  VS Code launches and document the wait requirement for other launchers.
