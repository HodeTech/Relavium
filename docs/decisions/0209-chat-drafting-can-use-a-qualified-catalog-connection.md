# ADR-0209: Chat drafting can use a qualified catalog connection

- **Status**: Accepted
- **Date**: 2026-12-08
- **Amends**: The custom-endpoint veto in the tool-free preparation paragraph of [ADR-0197](0197-explicit-chat-drafting-does-not-need-a-choice-popup.md), for the scoped catalog path below.
- **Related**: [ADR-0158](0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), [ADR-0186](0186-provider-identities-resolve-to-approved-routes.md), [ADR-0187](0187-model-catalog-is-independently-published-and-verified.md), [ADR-0194](0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md), [ADR-0196](0196-qualify-marked-workflow-admission-by-run-profile.md), [ADR-0198](0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md), [ADR-0208](0208-provider-account-limits-govern-uncapped-byok.md).

## Context

A catalog connection can have positive evidence for text streaming, exact
wire settings, and an approved local binding. Interactive chat can use that
model while draft preparation refuses it because the preparation preflight
only recognizes built-in official text routes. The user sees a request to
choose a text model even after the selected model has generated text.

The isolated preparation request contains the selected description, artifact
kind, selected provider and model, an explicit empty tool list, the product
guide and bounded schema or correction guidance. History, tools, attachments
and workspace context stay outside that request. Keeping a draft, publishing
it and executing it each have their own [custody requirements](../reference/cli/artifact-custody.md).

## Decision

Allow the selected [catalog-backed deployment](../reference/shared-core/signed-model-catalog.md#wire-payloads-and-bounds)
to prepare a tool-free in-memory draft through the existing auxiliary
request. Preparation is a real provider dispatch. It requires an exact
chat deployment, current stream qualification, explicit numeric bounds
and a separately approved active binding. The host resolves and validates
that same deployment at preflight and dispatch. A browse row, discovered
ID or previously successful turn cannot supply that authority.

| Selected route | Preparation admission |
| --- | --- |
| Built-in official text route | Use the existing official adapter and shipped/current text proof from ADR-0197. |
| Catalog-backed route | Use the scoped host admission for the exact selected binding. A model with additional media features may qualify through its independently verified text chat deployment. A generative-only surface still refuses. |
| Other custom endpoint, missing or ambiguous binding, or disabled or withdrawn deployment | Refuse preparation with the reason and the relevant repair. |

Carry an operation-local identity for the provider UUID, exact provider,
model and route, route key, definition digest and revision, approval
revision and credential-binding revision. Use the
[binding identity contract](../reference/shared-core/provider-and-model-resolution.md#binding-identity-and-credential-selection).
Recheck it before dispatch, correction and delivery. A reseat, rotation,
changed definition or withdrawal stops this operation. Credential
screening remains mandatory before dispatch and before review. Diagnostics
use host-authored reason codes and contain no provider payload or keys.

Read the same locally known deployment and account evidence as normal
dispatch. Missing account observations and cached zero balances or quota
are informational. Preparation initiates no account read. A complete
listing that explicitly excludes the model retains the ordinary dispatch
rule. A provider refusal carries the appropriate credential, quota or
model remedy. Disabled, withdrawn, updated and ambiguous connections each
show the action available in **Providers** or **Models**.

Keep the current initial attempt and at most one correction. Each is one
isolated request on the selected deployment without automatic retry or
fallback. Use the qualified operation. If only streaming is qualified,
capture that one tool-free stream without showing partial draft text in the
chat. Bound the response to the existing review limits of 48,000 characters
and 192,000 UTF-8 bytes. Cancel and settle the attempt on overflow or
operator stop, discard its candidate and preserve any previously prepared
draft. Carry the session spend owner and scoped pricing policy into
reservations and debits alongside existing auxiliary accounting.

A private draft must reference the selected provider and model throughout.
An explicitly requested project workflow may name its existing independently
verified routes. A catalog route referenced by a generated project artifact
must resolve to one current approved deployment because project YAML
carries the provider and model. The generating connection grants nothing
to other references. Review and publication recheck the identity of each
catalog binding that was admitted for the draft.

The resulting in-memory draft carries a non-authorizing review reference.
The scoped rule applies to generation and review of that generated draft.
Pasted YAML, previously kept drafts and library copies retain their
existing validation. The review rechecks the current binding on reopening
an in-memory draft and before an existing project save. Private Keep and
library copy retain their existing durable admission and show when they
are unavailable for this draft. Text sample, reviewer and private-run
profiles retain their independent qualification. Project save and launch
remain separately confirmed. The preparation request grants no tool or
MCP access.

We considered treating every selectable or previously working model as
sufficient and keeping preparation limited to built-in providers. Exact
route qualification lets the host use new catalog text models while
requiring current evidence and binding for the actual operation.

## Consequences

### Positive

- A verified catalog model can prepare the same tool-free draft it can
  already express in ordinary chat.
- An unavailable route produces a specific action such as reconnecting
  the provider, reviewing its update or choosing an unambiguous model.

### Negative

- Cover a catalog model absent from the built-in snapshot on Home and
  standalone chat, official-only compatibility, generative routes, one
  bounded stream, project references, paste and durable custody, same-model
  reseat, new binding revision, withdrawal between selection and send,
  missing account observations, explicit account refusal, credential
  screening, actionable messages and cancellation with catalog, resolver
  and chat fixtures. Include an independent security review.
- Draft preparation can produce a valid preview before another action is
  qualified for that connection. The review shows the capabilities and
  available actions for the selected route.
