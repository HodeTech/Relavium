# ADR-0244: Generate chat titles on the selected connection

- **Status**: Accepted
- **Date**: 2026-12-17
- **Related**: [Product constraints](../product-constraints.md), [cost attribution](0070-durable-per-model-session-cost-attribution.md), [authored prompts](0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md), [billing](0208-provider-account-limits-govern-uncapped-byok.md), [deployment identity](0210-bind-each-plan-entry-to-its-selected-deployment.md), [interactive scope](0228-keep-interactive-model-support-on-the-chat-deployment.md), [chat names](0243-keep-chat-names-separate-from-workflow-identity.md), [MVP-A43](../roadmap/phases/mvp-12/chat-titles.md)

## Context

A short prefix can omit the subject. MVP-12 brings forward the CLI naming
work anticipated in ADR-0070. Generating a better title may disclose text,
consume budget and contend with important work. The remaining choice covers
who can enable that request, what it can send and when it can run.

## Decision

Default to local names. Offer the operator a separate, reversible choice
for automatic titles in new interactive root chats. Explain the additional
request and possible charge. A repository, agent, Auto setting or model
cannot enable it. A user can always edit the name locally.

Allow at most one automatic attempt after an eligible successful turn
commits. Use only bounded, sanitized user-authored text with known provenance
on the exact reviewed chat model, account and route. Require independent
eligibility for this auxiliary purpose under the
[provider rules](../reference/shared-core/provider-and-model-resolution.md).
Do not inherit reviewer permissions. Skip when the original connection,
authority or budget cannot be established. A separate, explicitly requested
suggestion can use recent eligible words from the live chat after preview.
The person must save it.

Use an engine-authored prompt and a single tool-free, history-free request
under the [LLM seam](../reference/shared-core/llm-provider-seam.md). Retain
the root's admission, durable accounting and uncertainty rules even when
the user discards the result. Yield to foreground work. Suppress stale
publication under ADR-0243. No automatic retry, fallback recipient, restart
replay or title text in diagnostics.

A silent switch to a cheaper model changes the authorized recipient.
Using the compaction summary includes unrelated material and couples a
label to context retention. Repeated generation on every turn increases
spend and makes a saved chat harder to recognize.

> Amended 2026-12-17: the [MVP-A43 review](../roadmap/phases/mvp-12/findings.md#chat-title-review)
> with [ADR-0243](0243-keep-chat-names-separate-from-workflow-identity.md)
> clarifies consent, foreground priority and accounting. This proposal
> remains open.

### Consent and withdrawal

Use [guarded review](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
for operator activation and separately for each one-off suggestion.
Bind the latter to the exact disclosed excerpt, recipient, session and
editor revision. Use a revocable, non-reusable activation generation in
private operator storage, scoped to the operator configuration and exact
reviewed connection. Keep it separate from [ordinary preferences](0172-settings-edits-operator-preferences-one-row-at-a-time.md)
and their recovery copies. Even an explicit false setting in a strict
older configuration can prevent startup. Never restore withdrawn consent
through a reset, re-enable, restart or supported rollback.

A process-local credential witness limits enablement to that process.
Require fresh consent in a new process if account continuity cannot be
proved. Keep withdrawal available without access to the old account.

A current boolean cannot reveal an intervening withdrawal. Serialize
revocation with the final native handoff and conditional publication.
Recheck after credential lookup. Invalidate retired work across processes
while accounting for prior dispatches. Only qualify adapters that can
enforce the last check and reject an exact echo of the resolved credential
even in a successful response. Pattern matching alone cannot protect
opaque values. Keep credentials inside their existing authority boundary.

### Foreground priority and spend

Require prompt refusal of contended optional admission, a monotonic
deadline and cancellation independent of the reviewer's slot. Keep
blocking settlement away from terminal input while retaining durable
ownership. A late receipt must never replace foreground turn attribution
or move the chat in history. Bind both title purposes to their respective
invocations. Include the cost once in root totals, including discarded
results. The [additional title checkpoint](../roadmap/phases/mvp-12/usage-and-budgets.md#chat-title-requests)
counts prior title usage alongside the chat's saved tokens when a cap
applies. Preserve existing user and worker counters. Missing proof of a
binding limit prevents dispatch. Changes to general turn admission remain
with [ADR-0233](0233-check-token-budgets-against-recorded-usage.md).

A host without verified admission, isolation or settlement keeps local
editing and disables model titles. Record the unsupported path openly.

## Consequences

### Positive

- The extra call is optional, attributable and separate from the answer.
  An unavailable model still leaves a useful local editing path.

### Negative

- A chat may end or become busy before it gets a better title. Keep the
  local label and offer a deliberate suggestion in the live editor.
- A short model response may still cost money or contain unsafe text.
  Apply strict input and output checks, disclose the cost and preserve
  actual receipts on timeout, cancellation and rejected output.

> Accepted 2026-12-17 under delegated authority for MVP-12.
> The [implementation review](../roadmap/phases/mvp-12/findings.md#implementation-decisions--2026-12-17)
> records the owner and outstanding verification.
