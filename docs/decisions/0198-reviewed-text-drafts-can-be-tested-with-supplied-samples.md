# ADR-0198: Reviewed text drafts can be tested with supplied samples

- **Status**: Accepted
- **Date**: 2026-12-05
- **Related**: [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md), [ADR-0197](0197-explicit-chat-drafting-does-not-need-a-choice-popup.md), [ADR-0081](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md), [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md).

## Context

A validated standalone agent draft is useful to inspect, but a person cannot
currently try its behavior against a supplied text without creating a project
artifact. The existing private workflow admission and one-shot AgentSession
qualification gates are not closed. The maintainer explicitly requested
end-to-end authoring and authorized product decisions for the chat authoring
experience. A narrowly scoped sample test is useful independently of those
runtime activation gates.

## Decision

Offer **Test on supplied text** for an eligible reviewed private text-agent
draft. This is a separately described sample evaluation, not a standalone
AgentSession or a workflow run. An exact, individually submitted
`test draft: <text>` or `taslağı dene: <text>` request can open the same
host-owned confirmation. It cannot be invoked by model output, documents,
attached data, queue batches, or a headless driver. Collect ordinary plaintext,
with explicit size and credential screening; the composer supports multiline
text while the existing native field accepts one line. No project files or
implicit context are read.

Limit the first sample profile to canonical, explicitly tool-free standalone
agent definitions with required id, provider, model, system prompt and
tools, and optional name/description. Refuse other agent features rather
than implying they were evaluated. Bind the exact current draft object and
receipt, verified selected official text model and input before independent
visible consent. Recheck current identity, mode and route after confirmation.
Plan may prepare and inspect drafts, not test them. The confirmation states
which model will receive the reviewed agent guidance and supplied text, with
no tools or conversation history. Show the exact guidance, route and sample
in the compact consent view when they fit; otherwise require a paged full
review before the independent chord. Keep and publication remain separate.

Use one named engine-owned auxiliary prompt and one request through the live
session's existing budget, accounting and cancellation path. The candidate
guidance and supplied sample are user-role data; do not brand either as an
authored system prompt. The model can return text only; no fallback, repair,
further model requests, runtime effects or tool use. Show the bounded result
in a dedicated native view, not as a chat message or automatic attachment.
Cancel joins the owned operation and retains the draft. The result is a
non-resumable sample, not durable workflow history, execution admission or
a standalone-agent runtime result.

An explicitly requested **project agent** may use the existing project
authoring producer from the first request, just as an explicitly requested
project workflow already does. This creates a distinct project draft, not a
conversion of a private receipt. Validation, independent save and normal
person-operated agent launch through the existing catalog remain separate.
Do not activate private workflows or general model-started delegation,
nested execution, or the post-run library; the existing qualification
contracts remain binding.

## Consequences

- A person can obtain and inspect an actual model-produced sample result
  without creating a catalog file or granting outside-data access.
- A sample tests simple text behavior, not AgentSession memory, tools,
  workflow composition, or runtime recovery. Do not advertise it as such.
- The normal project workflow and project agent paths remain available;
  their existing ownership, tool and launch policies do not change.
