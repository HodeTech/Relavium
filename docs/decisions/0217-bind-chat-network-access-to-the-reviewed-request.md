# ADR-0217: Bind chat network access to the reviewed request

- **Status**: Accepted
- **Date**: 2026-12-13
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md), [ADR-0215](0215-offer-account-free-search-through-one-selected-route.md), [ADR-0216](0216-run-enabled-web-and-mcp-tools-without-auto-prompts.md).

> Amended 2026-12-14: [ADR-0224](0224-review-built-in-web-requests-at-use.md) changes built-in interactive Web availability and approval at use. Other scopes retain the decisions below.

## Context

An authored chat can declare HTTP today. The host has a transport but no
operator domain policy. Making that grant usable would let the existing
tool-wide approval cover later requests with different destinations and
bodies. Auto and queued work also need clear limits before any addition
to the built-in agent. A search phrase, a result sent to a model and a
page requested from a new site are separate disclosures.

## Decision

We adopt the following network policy under the maintainer's delegated
MVP-7 decision authority. This resolves the D90 design review. Each
[activation gate](../roadmap/phases/mvp-7/qualification.md) remains
independent, including [two clean rounds and separate security review](../roadmap/phases/mvp-7/qualification.md#exit-checklist).
An unqualified profile stays closed at setup, offer and
dispatch. The decision grants no operator permission.

### Who can send

Keep new access off by default. Require interactive chat, a trusted
definition, a compatible model plan and current operator authority.
Exclude these additions from Plan, one-shot Auto, plain and JSON output,
workers, generated runs and workflows. Retain existing stdio, authored
MCP, OS and command policy. Give no network command a default exemption
(D49). Its arguments and process environment cannot establish equivalent
request review.

Amend [ADR-0116](0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md)
only for runtime grants to the host-selected built-in. On resume require
both saved provenance and a recognized definition. A matching authored
copy gains nothing. Do not change saved grants, YAML or export.

For authored HTTP retain the [global ceiling](../reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
on exact DNS names across HTTPS ports. Reject local and internal names.
Narrow ADR-0112 and ADR-0174 for this newly usable path. Ask and Accept
Edits review every request, including GET. Auto omits authored HTTP
entirely. Allowing it unattended would also allow arbitrary headers,
bodies and write methods. A built-in page permission covers only a
credential-free GET to a selected HTTPS origin within that ceiling.

Keep HTTP removals sticky across explicit refreshes, including failed
replacements. [Project withdrawal](../roadmap/phases/mvp-7/web-execution.md#withdrawal-across-chats)
acts across processes at admission. Preserve operator and project MCP
scopes, including project precedence after withdrawal.

Bind built-in Web choices to a canonical project in the private machine
operator store. Use revisioned records with withdrawal retained under
the same admission claim as [MCP attachments](../reference/shared-core/mcp-integration.md#built-in-chat-agent-attachments).
A restore, missing proof or unsupported backend requires review. A
selection can narrow a grant only. Keep a dedicated guided MCP attachment
inactive unless referenced by the current choice. A keyed choice binds
the exact API profile and keychain credential revision. Both require
the reviewed model recipients. Switching routes invalidates pending work.
An authored search can use only the selected keyed route.

### One call

Approve the immutable admitted request once in Ask and Accept Edits.
Exclude it from both lookup and publication of reusable approval.
Require a bounded, ephemeral local view of the exact method or tool,
destination with port, user or model inputs, recipients and possible effects.
Explain at keyed setup, explicit testing and review that external charges
can exceed the model budget, including for queued Auto requests.
Require full visibility before approval and refuse unreviewable data.
Show credential presence only.
Keep this view separate from the [public preview](../reference/shared-core/tool-registry.md)
and clear it on resolution or invalidation. A host-only preview cannot
prove what will leave. Publishing request data for inspection would
expose it in durable events.

In interactive Auto, recheck the current risk version, approved scope and
recipients without a prompt, including on ordinary queued turns. Require
noninteractive credential access and a separate revocable TTY approval of the exact network MCP subset.
Withhold these tools on automatic child-result delivery in Auto. A stale
pass stops the operation. Never turn it into a prompt or an approval by
a second model. Bump the risk version with each expansion of unattended
power, together with all entry points and disclosure text.

Recheck after preparation and at admission. Bind credential resolution
and native send to current revisions for the new keyed and remote
profiles. Check [network MCP authority](../roadmap/phases/mvp-7/network-mcp.md#dispatch-and-revocation)
through initialization, discovery, continuation and reconnect, including
unauthenticated transports. Setup tests require their own authorization.
A later withdrawal fences future admissions. It cannot recall
an admitted operation. Use [tier 3](../reference/shared-core/effect-journal.md)
for potentially billable keyed tool POSTs and remote MCP actions.
An explicit management test can precede a session. Require a separate
durable, content-free attempt under its own management identity with
the same preparation and recovery guarantees before enabling that test.
Never fabricate a turn. Preserve uncertain outcomes without replay.
Keep authored HTTP effect classification intact.

### Where data goes

Revalidate the reviewed recipient set before each model handoff, even
after tool offers disappear. Withhold delivery on drift without repeating
the external action. Keep bounded untrusted tool data and live evidence
out of generic spill, durable tool history, Notes, compaction, export and
diagnostics. Use content-free receipts. Ordinary conversation and terminal
scrollback can retain facts or links. Disclose this at setup. Never infer
zero retention or redistribution rights from free access.

## Consequences

### Positive

- A person can distinguish a search excerpt from a direct read and can
  withdraw unattended use without deleting a registration.
- Separate profiles allow local testing and independent qualification.
  A problem at one service cannot silently reroute the user's query.

### Negative

- More checks add work on the call path. Reuse bounded projections for
  display, keep fresh admission separate and measure both.
- Domain additions require restart and removal cannot undo a send.
  Show saved and effective scope separately and explain pending changes.
- An interrupted setup or unsupported credential backend can prevent
  lookup. Preserve local work and offer repair at an idle boundary.
