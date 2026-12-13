# ADR-0197: Explicit chat drafting does not need a choice popup

- **Status**: Accepted
- **Date**: 2026-12-05
- **Amends**: [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md) A (entry to an explicit user-owned preparation; review, custody, execution and publication constraints remain).
- **Related**: [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md), [ADR-0072](0072-model-metadata-in-the-db-behind-a-generated-offline-floor.md), [MVP-6 follow-up plan](../roadmap/phases/mvp-6/authoring-from-chat-follow-up.md).

## Context

A person submitted a clear Turkish request to create a reusable PR-description
workflow, but the chat required another authoring choice and failed before
generation. The selected Haiku 5.5 route had explicit shipped text metadata
and an official adapter, but its separate UI catalog capability JSON was
empty. A missing UI catalog projection is not proof of either support or
absence of support for tools.

The product should acknowledge a deliberate creation request as such, without
making the person retype it or navigate another menu. Preparation is
different from starting a run, accepting a tool grant or publishing a file.

## Decision

A recognized, individually submitted literal request to create a workflow or
agent is sufficient consent to prepare a **tool-free in-memory draft** in
the foreground, using the existing isolated auxiliary request and budget.
Do not show a destination-choice popup before this preparation. Preserve
the exact originating text; exclude attachments, queued batches, model
responses, tool results, untrusted embedded instructions and headless
surfaces from automatic recognition. Ambiguous language stays ordinary chat.
No model-facing delegated launcher is added.

Report preparation, completion, refusal and cancellation in the chat's
host-owned display-only notices. A person may stop preparation with the
normal stop key; the parent work owner retains and joins the operation.
Cancel or an invalid response preserves the previous reviewed draft.
A current draft requires an explicit replacement request; never silently
overwrite it. The ordinary `review draft` / `taslağı incele` request and
`/author` reopen the host-owned review.

The default draft is private preview only. An explicit project workflow
request chooses the existing project authoring producer before generation,
with no file write on preparation. Save and the existing project launch
remain independently confirmed. Review does not authorize run or storage;
a retained private receipt is never converted to an ordinary project
source. Standalone agent execution, temporary workflow execution and the
library remain subject to their existing qualification. Do not enable
general model-started tool delegation, recurring/background execution,
or unreviewed access to external targets.

For strict tool-free draft preparation, when the local capability row is
missing or sparse, accept a separate positive fact that the actual
official endpoint and exact shipped/current catalog model support text
input/output. Never synthesize tool/media capability flags. A known
generative surface, custom endpoint, unknown route or requested tools
cannot use this fallback. The ordinary runtime admission and protected
profile gates stay unchanged.

> Amended 2026-12-05 by [ADR-0198](0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md): an explicit project agent request also selects the existing project producer before generation. A user-confirmed, isolated text sample test is distinct from private execution qualification.

> Amended 2026-12-08 by [ADR-0209](0209-chat-drafting-can-use-a-qualified-catalog-connection.md). Tool-free preparation can use the selected exact catalog deployment's separate text qualification and current reviewed binding. The official text proof and generative-surface refusal retain their scope.

## Consequences

- A natural user creation request no longer needs a chooser or repeated
  description. The manual wizard and project run flow remain available.
- Exact recognized requests incur the existing isolated generation cost;
  this is a foreground user operation with visible stop, not a background
  or autonomous activity.
- The actual user-owned draft remains separate from the chat transcript
  and model context. The user may review it explicitly.
- Initial language recognition is deliberately narrow; instructions in
  documents or model outputs cannot invoke the route. Broad model-started
  execution would require a separate qualified design, not a prompt change.
