# Costs and limits

A single message can lead to several model calls. Tool results, extra rounds, workers, summaries, retries and checks can add usage. Use a small public sample before processing a large project.

## Set limits before starting

Open `/settings delegation`. Set chat and worker cost budgets in USD and token budgets as whole counts. These budgets start off and zero turns one off. Check the effective values in a new or reopened session. A project may lower the limits.

Cost checks precede provider calls. Token checks happen at turn boundaries, so a turn can exceed the remaining tokens. A per-worker limit can apply to several workers separately. Limit live workers and depth too. Use `/settings limits` for turn, tool and Web limits.

## Read the evidence

Open `/cost` for session and model totals. `/cost --receipts` lets you review open USD receipts against the original provider account. Check the time, model, route and amount. An unknown cost is not evidence of free use. Review the provider's billing record before repeating an uncertain call. Search charges can be separate.

## Handle a workflow budget pause

On Home press Down. Under **Attention required**, open the budget row with Enter. Check the additional amount and node. Ctrl+Y approves the displayed amount for this execution. Ctrl+N aborts and fails the run. Esc leaves it pending. To override a built-in model price use `/pricing` on Home. Verify the unit rate against your account first.

## From the shell

For a paused run inspect its recorded allowance. Only if you accept that precise charge allowance, replace each placeholder below. The CLI expects the recorded integer in microcents, unlike the chat settings field.

```bash
relavium status RUN_ID
relavium budget resume RUN_ID --gate GATE_ID --approve-amount AMOUNT_IN_MICROCENTS
```

To decline, use `relavium budget resume RUN_ID --gate GATE_ID --abort` instead. This fails the run. Approval covers the recorded allowance and leaves the overall cap in force. If the quote is stale or unpriced, do not guess an amount. A [human approval](../workflows/approvals.md) uses a different command.

See [settings](../../../reference/cli/settings.md) and [workflow budgets](../../../reference/contracts/workflow-yaml-spec.md).
