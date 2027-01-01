# ADR-0202: Delegation limits and budgets are operator controls

- **Status**: Accepted, amended for worker costs by [ADR-0214](0214-delegated-attempts-use-the-root-chat-ledger.md)
- **Date**: 2026-12-06
- **Deciders:** maintainer, implementation review
- **Amends:** [ADR-0200](0200-chat-delegation-runs-on-independent-read-only-child-sessions.md) §limits
- **Related:** [ADR-0028](0028-workflow-resource-governance.md), [ADR-0171](0171-agent-turn-limits-are-opt-in.md)

## Context

The first delegation increment hard-coded a ceiling of five live workers, a per-child cost cap of one tenth of the
parent's cap, and a 90% launch gate. Those constants were a safety net for an unproven feature, not a product
policy. The operator could see neither the effective values nor a way to change them, and a chat with no configured
cost cap had no worker budget at all. Delegation also could not nest: every child was structurally depth one, and
a child that needed a decision could only put the question in its final text.

A budget that only understands provider prices is also incomplete. A free or self-hosted provider still consumes
tokens, and a model with no price row makes a cost cap unenforceable. The operator asked for either unit, chosen in
the same place, with no budget as the default.

## Decision

The following are operator-editable settings, with optional repository overrides that may only lower them:

| Key (global `[preferences]`, project/workspace `[chat]`) | Default | Meaning |
|---|---|---|
| `delegation_max_active` | 20 | Live workers across the whole tree; `0` is unlimited |
| `delegation_max_depth` | 3 | 1 disables child delegation; 3 is the contract maximum |
| `chat_max_cost_microcents` / `max_cost_microcents` | 0 (off) | The chat's pre-egress cost cap |
| `chat_max_total_tokens` / `max_total_tokens` | 0 (off) | The chat's token cap, checked at user-turn boundaries |
| `delegation_child_max_cost_microcents` | 0 (off) | A per-worker cost cap |
| `delegation_child_max_total_tokens` | 0 (off) | A per-worker token cap, checked before follow-up turns |

The `/settings` popup gains an **Agents & budgets** section with one row per key. Cost rows are entered in USD and
stored as integer micro-cents; token rows are whole counts. `0` is shown as `Off` (or `Unlimited` for the live
ceiling). No budget is imposed by default.

**Resolution.** A repository value and an operator ceiling resolve to the lower positive value. `0` means "no cap"
at both layers and never erases a positive cap from the other layer. The operator ceiling is therefore meaningful
for an untrusted repository, while a project that genuinely needs a smaller cap can set one.

**Enforcement.** The live-worker ceiling is shared by a `DelegationTree` across the root chat and every nested
host, so grandchildren cannot multiply past it. Depth is enforced by the child grant: a worker at
`delegation_max_depth` receives no delegation tools. Cost caps remain the existing pre-egress governor. Token caps
are turn-boundary admissions: the durable session total (or the worker's recorded tokens) is read before the next
turn, and an overshooting turn is recorded rather than silently truncated. A worst-case single turn can therefore
exceed a token cap; the cap stops the next one.

The old one-tenth child slice and the 5-worker constant are removed. The 90% launch gate remains a code constant
for the root host; it is a launch refusal, not a total-spend guarantee.

## Consequences

- A default install allows 20 live workers, three levels, and no money or token budget. The tree ceiling is the
  only default proliferation guard.
- Cost and token budgets can be set independently and together; the first cap reached stops the applicable work.
- The settings are operator preferences first because `/settings` writes only the global `[preferences]` store
  (ADR-0172). Repository files remain read-only to the CLI and may lower a value, never raise it.
- Token budgets need no provider price, so a free or unpriced model is governable. The tradeoff is honesty about
  the boundary: they are not pre-egress projections.
- Existing configs are unchanged: absent keys mean no budget and the maintained defaults.
- A future strict shared wallet across parent and children is still separate work; this decision does not claim
  that the root cap is a hard tree-wide total.

> **Amended 2026-12-06 — depth counts worker levels.** The table's `delegation_max_depth` wording "1 disables child
> delegation; 3 is the contract maximum" is read as: `1` = direct workers only (a worker cannot delegate), `2` = a
> worker may start its own worker, and `3` = one more level (root → w1 → w2 → w3). This is the implemented contract
> and the wording in [delegation-io.md](../reference/contracts/delegation-io.md); the ceiling itself is unchanged.

> Amended 2026-12-20: aligned the status and date labels with the ADR template. The record date and decision are unchanged.

> Amended 2026-12-30 under [Phase 2.7.B](../roadmap/phases/phase-2.7-agent-workflow-coordination.md#worker-limit-cases).
> The maintained default of 20 is a positive operator ceiling when
> `delegation_max_active` is absent from preferences. Only an explicit
> operator zero removes that ceiling. Select the project's value when
> present, including zero, and otherwise use the workspace's value.
> Resolve that single repository value against the operator ceiling.
> A project setting of 100 or zero that previously raised an unset
> preference now resolves to 20. An explicit operator preference and
> the depth, token, money and physical request limits are unchanged.
> See [configuration precedence](../reference/contracts/config-spec.md#delegation-and-budgets--phase-26n).
