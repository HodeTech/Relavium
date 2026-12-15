# ADR-0216: Run enabled Web and MCP tools without Auto prompts

- **Status**: Accepted
- **Date**: 2026-12-13
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [ADR-0112](0112-chat-network-grants-and-onboarding-state-are-operator-owned.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md), [ADR-0215](0215-offer-account-free-search-through-one-selected-route.md), [MVP-7](../roadmap/phases/mvp-7.md).

> Amended 2026-12-14: [ADR-0224](0224-review-built-in-web-requests-at-use.md) changes built-in interactive Web availability and approval at use. Other scopes retain the decisions below.

## Context

The maintainer wants a research task in Auto to complete without approval
cards for searches, page reads or MCP calls. The [existing policy](../../apps/cli/src/chat/chat-mode.ts)
already passes granted egress in effective Auto. The first MVP-7 proposal
added short-lived Web permissions, a separate backup permission per chat
and a keyed-search permission that expired after five calls. Repeating
setup every chat can interrupt a task even when the call itself is silent.

A saved key, an attached server and permission to let a model use an
exact tool without a person are different decisions. A query may disclose
project data, a lookup may cost money, and an MCP operation can change
remote state. The person needs to understand these consequences when
enabling the capability and be able to stop further use.

## Decision

**In interactive Auto, run an eligible search, direct page read or MCP
tool without asking. If it cannot run, stop that operation without opening
a permission dialogue.** Apply this to every call, including the first
one, subsequent calls and ordinary queued user turns. Use the effective
turn policy and the current version of the [Auto acceptance](../reference/cli/command-permissions.md#the-acceptance).
A mode label alone establishes no authority.

- Show the consequences for Auto when enabling project Web access. Keep
  the exact operator-approved search binding and page scope across chats
  while their proofs remain current. Require no additional Auto permission
  per chat, request, origin visit or batch of calls.
- Preserve [the network MCP condition](0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate).
  Offer the separately revocable TTY choice for exact tools during setup,
  including MCP-backed search. Reuse a current decision across chats.
  Registration alone and tool metadata cannot grant it.
- Enforce the current grants, recipient checks, limits and withdrawal at
  dispatch. Report outcomes in the transcript. A missing grant, changed
  target or exhausted limit cannot open an approval card, request a
  decision through another tool or silently change the recipient.
- Keep other modes, command hard stops, setup consent and one-shot
  restrictions independent. Preserve the [selected search rule](0215-offer-account-free-search-through-one-selected-route.md).
  This decision authorizes no automatic provider change.

A second model reviewing every lookup adds latency and another possible
recipient. A remembered blanket tool approval cannot distinguish the
destinations. Per-chat renewals add interruptions without identifying a
change in scope. A mode that trusts every registered server would expand
access whenever a registration changes. Current, revocable scope and a
deterministic decision at dispatch avoid those trade-offs.

This settles the interaction requirement. The [D90 network-policy review](../roadmap/current.md#wave-gating-decisions)
remains open. The risk version, technical controls, independent reviews
and [activation evidence](../roadmap/phases/mvp-7/qualification.md) still
govern delivery. No shipping grant or runtime version changes here.

## Consequences

### Positive

- The user can leave an eligible task running. Setup decisions survive a
  new chat, and the activity remains inspectable without blocking input.
- Tests can count prompts and actual sends separately. Silently hiding
  all tools cannot pass the positive control.

### Negative

- The operator may miss a disclosure or charge. Show its scope and billing
  at setup, keep limits in force and expose current use and withdrawal.
- A task may lack a source or an operation may need human interaction.
  Show the precise limitation and a repair path between turns. Preserve
  fatal outcomes and never replay an uncertain send.
