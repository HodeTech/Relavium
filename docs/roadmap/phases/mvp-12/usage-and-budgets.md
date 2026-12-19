# MVP-12 unit 10.4 — Show usage and set a budget without guessing a price

> [Development results](results.md#integrated-chat-and-history) · Plan · 2026-12-16 · [Settings](management.md) · [Chat](transcript.md#2c-fit-the-status-and-keep-the-answer-visible) · [Shell](scripting.md) · [Activity](delegation.md)

When the price is missing, answer “How much did this work use?” in tokens.
For a remaining provider allowance direct the person to their provider.
When a rate applies, show an **estimate** and explain what can change the bill.
Keep optional limits off by default. Nothing about an unknown rate requires a
person to invent one.

## 10.4a · Establish which counter answers which question

At `27e098343` [the footer](../../../../apps/cli/src/render/tui/chat-projection.ts)
and [shared formatter](../../../../apps/cli/src/render/tui/format.ts) lead with
money even when coverage is partial. [The report](../../../../apps/cli/src/chat/repl-info.ts)
can show a monetary share on an unpriced row. Its per-model token count
includes cache reads and writes. The [chat check](../../../../apps/cli/src/commands/chat.ts)
uses saved input and output. [The persister](../../../../apps/cli/src/chat/persister.ts)
distinguishes saved turns from failed exchanges. The
[worker check](../../../../apps/cli/src/delegation/host.ts) sums observed input
and output. A durable worker receipt on the root proves accounting ownership.
It does not establish that every token is in the chat's limit counter.

Build a synthetic reconciliation table before editing UI. For each
attempt record its owner, adapter quantities, receipt, saved turn, observed
worker totals, applicable limit counter and live and resumed report. Verify
at the source, including a failed turn with a billable attempt. Do not join
by display name. A historical row that only supports a coarser grouping
must retain that grouping.

| Question | Source and interpretation |
|---|---|
| How much model work was observed? | Use normalized [usage](../../../reference/shared-core/llm-provider-seam.md) and durable attempt evidence. Count disjoint net input, cache read, cache write and output once. Reasoning is a subset of output. Respect dialect-specific gross and net rules. No estimates from visible words, bytes or context size. |
| How close is this chat or worker to its limit? | Display the exact numerator checked by that owner, the effective denominator, scope and next checkpoint. If different from observed usage, show both with an explanation. Never silently change the counting basis of an existing limit. |
| How much might this cost? | Use the effective deployment, date, meter, currency, source and coverage from the original attempt. Keep provider-reported charges, local estimates, reservations and unresolved exposure separate. No historical repricing. |
| What can I still use on my account? | **Check your provider for remaining usage and billing.** Only show qualified account observations with unit, scope and observation time. No balance derived from tokens, context, an invoice estimate or a local cap. No account lookup on open. |

Use [ADR-0214](../../../decisions/0214-delegated-attempts-use-the-root-chat-ledger.md)
for the root and every nested attempt. Attribute a worker's share once.
Show independent workflow, reviewer, compaction, fallback, retry and
auxiliary attempts only under their actual receipt owner. Include a
breakdown of what each limit excludes. Preserve native credits, non-token
media meters and external service charges in their own units. Model tokens
cannot limit Web, MCP or command-side purchases.

## 10.4b · One presentation for every human surface

Keep `/cost` discoverable under **Usage & cost** with search words
“tokens”, “budget” and “billing”. Share a pure presentation model across
the footer, turn end, popup, plain notice, copy, Activity and restored
history. Adapt the same evidence rules to Home, Runs, model and provider
details, `chat list`, `status`, `logs`, human run summaries and budget
remedies. A model picker with no usage yet can say **Price unknown · token limits available**. Preserve existing machine fields, ordering, exit codes
and exact approval amounts.

```text
  Usage & cost                                         This chat
  12,480 tokens recorded                      9,600 in · 2,880 out
  Price unknown for 2 calls. Check your provider for your balance.

  Chat token budget       12,480 / 20,000   Before your next turn
  Worker token budget     4,000 per worker  Before each follow-up
  Money limits            Off               /settings delegation
```

This example has complete usage, no cache and matching counters. With
a known rate the details can read **Estimated $0.0412 · Your provider may
apply different rates. Check your account for the final charge.** Keep
**Est.** attached to the amount even in narrow layouts. Omit the pair if
it cannot fit. Never drop a coverage warning to make a number fit.

| Evidence | Lead with | Avoid |
|---|---|---|
| Tokens complete, all prices unknown | **12,480 tokens · price unknown**. Offer token settings. | Dollar placeholder, percentage of cost, “Free”, forced price editor |
| Complete applicable rates and usage | Tokens and **Est. $…**. Inspect the rate basis and tariff notice. Distinguish a confirmed zero rate from a small positive estimate below display precision. | Presenting the estimate as a final debit |
| Some priced, some unknown | Total observed tokens with coverage. For an aggregate that can include the token portion of a partly priced call, show **Est. $… recorded · 3 of 5 calls fully priced · price unknown for 2**. Attribute an amount to a subset only when the receipts separate it. See [ADR-0089](../../../decisions/0089-media-correctness-four-boundaries.md). Keep other currencies separate. | A blended total or cost shares over incomplete data |
| Missing, partial or pending usage | **Usage pending**, **Known tokens · incomplete** or **Usage unavailable** as observed. Show known components, pending counts and receipt review. | Substituting zero, fabricating tokens or treating an amount held as a charge |
| No request or confirmed zero | **No model calls** only with proof. Show an observed zero in its own unit. Identify a provider-reported charge separately even if the list price is missing. | Equating zero tokens, zero price and a free account |

Use a full, grouped count in detail and before a limit decision. A compact
footer can show **12.5k tokens · price unknown**. Label context separately
as **Window used**. Never round the limit test. Avoid overflow and invalid
percentages. Partial or legacy totals stay qualified after restart. Reuse
the existing receipt review and release confirmation. Releasing an estimate
cannot erase usage, clear a provider receipt or reset a limit.

## 10.4c · Make the limit enforceable and understandable

- In `/settings delegation` lead with **Chat token budget** and **Worker
  token budget** on unpriced routes. Show the active limit, saved choice,
  effective source, what counts, when it applies and any lower project or
  workspace limit. Keep existing money limits visible, including incompatible
  ones. With no selected model offer both units. Use whole-token validation,
  explicit Off, positive ceilings and one guarded edit per setting.
- Keep the [existing boundaries](../../../reference/cli/settings.md#agents--budgets).
  Check the chat before a new user turn, including queue release. Check the
  worker before a follow-up, including child delivery where applicable.
  An admitted turn can exceed the limit. Do not strand already produced
  results or promise a hard pre-send token ceiling. Name the scope of a
  stop and preserve the unsent message for a deliberate retry.
- For example, after a 10,000-token chat limit is crossed, show
  **10,240 of 10,000 tokens used · Next message paused**. Offer **Review
  budget** and **Back to draft**. Identify whether a project limit still
  applies. An unpriced route with a binding USD limit instead says
  **Cannot verify this price for your USD limit**. Offer a compatible
  model or policy review. Never offer a one-key switch that discards the
  monetary ceiling.
- Apply [financial admission](../../../reference/shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
  independently on every relevant attempt, even with tokens available.
  Authorized uncapped BYOK can proceed without prices. Unknown required
  prices under a money cap, credit constraint or strict rule still stop
  before dispatch. Offer a compatible route or review of the actual policy.
  Never translate dollars into tokens, remove a limit on switch or replay
  a stopped request. Both limits can coexist. A changed setting only
  affects the boundaries the live configuration owner actually reloads.
- Test the [legacy financial policy](../../../reference/contracts/config-spec.md)
  separately from reviewed deployments. Include a missing modality rate,
  a zero USD cap, strict pricing and a non-strict warning. Token checks
  cannot change the existing financial decision in either direction.
- **Apply [ADR-0233](../../../decisions/0233-check-token-budgets-against-recorded-usage.md) for changed admission.**
  Exercise the branches that currently turn a failed policy read into an
  absent cap or a missing session into zero usage. Under the decision,
  unresolved policy or an unprovable counter under an explicit token cap
  holds the next governed turn. Distinguish unknown price from unavailable
  tokens. Preserve the draft, show **Cannot verify the token budget**,
  the reason, safe inspection and **Check again**. Reconcile local records
  first. Recheck performs no generation. A successful check still needs
  a new submit. Never clear durable uncertainty to make the check pass.

## Dynamic workflow accounting

[3I](dynamic-workflows.md#resource-and-disclosure-checks) shares the
existing financial owner across revisions. Q24 must reconcile simultaneous
reservations, planning calls, branch attempts, corrections and synthesis
to parent totals. Preserve unknowns on cancellation and restart. Do not
reset a limit with a new revision or count workflow nodes as specialists.

For [3J](agent-continuity.md), keep the original worker totals across
reopening, count the new assignment and its sends once, and keep workflow
and worker counts disjoint. Q26–29 compare per-job, per-agent, original
run and parent totals. Identify idle time separately and retain unknown
coverage. A linked later job cannot rewrite earlier spend or bypass a cap.

## Chat title requests

Apply these rules to [both title requests](chat-titles.md#request-cost-and-privacy).
Local naming, editing, preview and cancellation before dispatch use no
model. Automatic naming and each confirmed suggestion require independent
admission on the reviewed deployment.

**Optional token check (M1).** Before each title request read live policy.
If a chat token cap applies, use saved chat input plus output from the
existing checkpoint, plus disjoint, settled title input and output since
session creation, including rejected titles and discarded suggestions.
Use the same token units as saved turns. Never add cache or reasoning
twice. Persist the title subtotal and completeness with root accounting.
Hold both title paths at or above the cap. A dispatched call may overshoot.
Show this additional title check and both numerators in the usage detail.
The ordinary user-turn and worker checkpoints retain their own bases.

An unreadable policy, unknown scope or unprovable binding limit blocks
title dispatch. Under a token cap this includes missing, pending, corrupt
or incomplete evidence. Exclude only this exact attempt's own unsent
reservation at the final recheck. With no verifiable historical title
coverage, keep capped suggestions unavailable. Serialize overlapping
suggestions and check again after settlement. Apply all monetary checks
independently, including existing holds and strict pricing. No budget
prompt, limit increase or automatic replay. Show a local reason on a
requested suggestion. A broader checkpoint change stays with
[10.4c](#104c--make-the-limit-enforceable-and-understandable).

**Attribution (H5).** Bind automatic or requested purpose to the session,
attempt and durable invocation before dispatch. Preserve the association
through cancellation, uncertainty and settlement. Update bounded purpose
totals in the same transaction as the existing root ledger. They are a
subset of the root total. Never infer purpose from timing, text or model.
Use receipt ownership for deduplication. Preserve the ordinary
`cost:updated` event and sequence. Route late title events to the session
total only. Keep them out of the foreground model, cache counters and
transcript. Update the canonical contract if purpose needs event metadata.

Record charge and commitment times in accounting. All title-only writes,
including conservative reserve, release, reconciliation and late receipts,
must leave the conversation activity timestamp, list cursors, `--continue`
target and export metadata unchanged. Do not restore timestamps after the
fact, which can erase concurrent user activity. Q33 checks these invariants
against [existing writers](../../../../packages/db/src/session-store.ts)
and the [turn projection](../../../../apps/cli/src/render/tui/session-view-model.ts).

## Implementation order and exit proof

- [ ] Validate quantities, coverage and bounds in `packages/shared`, verify
   per-adapter normalization in `packages/llm` and check pure policy in
   `packages/core`. Verify transaction, deduplication and legacy reads in
   `packages/db`. Wire live, resumed and worker hosts in `apps/cli`, then
   the human views. Use the existing usage events and receipt owners.
   Update [config](../../../reference/contracts/config-spec.md), [events](../../../reference/contracts/sse-event-schema.md)
   and [database](../../../reference/shared-core/database-schema.md) only
   when their owned semantics change. No SDK type or new network dependency.
- [ ] Q16 checks 100 net input + 20 read + 5 write + 40 output = **165**
   observed tokens, including 10 reasoning within output. A provider gross
   input already containing cache hits cannot add them twice. An 84-token
   worker represented on the root adds 84 once. Reject a zero-dollar
   subtotal or a percentage when all calls lack prices. Compare counters at limit
   minus one, exactly at limit and after overshoot, with and without price.
- [ ] Q17 repeats known, zero, tiny, mixed, missing, stale and changed rates,
   incomplete streams, concurrent siblings, nested attempts, cancellation,
   account change, crash, restore, model switch, lower project cap, unreadable
   configuration and missing receipts. Check typed refusal, receiver counts,
   held amounts, no lost drafts and no bypass through fallback. Compare
   displayed, copied, plain and machine results. Test USD, native credits
   and a non-token meter separately.
- [ ] Include the [MVP-9 regressions](../mvp-9/pr-106-corrections.md#dispatch-usage-and-recovery),
   full D64 and independent accounting and security review. Rollback
   preserves all receipts, limits, withdrawals and inconclusive states.
   Disable affected admissions if an older reader would make them less strict.
