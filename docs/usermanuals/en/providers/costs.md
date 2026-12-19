# Costs and limits

A single message can lead to several model calls. Tool results, extra rounds, workers, summaries, retries and checks can add usage. Use a small public sample before processing a large project.

## Set limits before starting

Open `/settings delegation`, select a budget and press Enter. Type a whole token count or a USD amount such as `1.50`. Press Enter, check **Effective here** and the file path, then Ctrl+Y. These preferences apply across projects. `0` saves Off. `d` removes your preference. A lower project or workspace limit can still apply. A **warn only** threshold gives a warning.

The CLI checks saved chat input and output before each user turn, including queued messages and resumed chats. A turn can cross the token limit. If paused, `c` checks again, `b` reviews the budget when offered and Esc returns to your draft. You decide when to send. Each worker has a separate token check before follow-ups. USD checks run before calls and can require verified prices. The chat cost includes workers. Reopen chat to apply worker and USD budget edits.

## Read the evidence

Open `/cost` to compare total tokens, model estimates and missing or pending receipts. The total can exceed the saved-chat count because it includes workers and [title requests](../chat/sessions.md). The separate title check combines settled title and chat tokens, even for discarded suggestions. Unknown prices can mean billable calls. `/cost --receipts` opens unresolved USD receipts. Compare the original provider account before repeating any call. Check remaining credit and separate search charges with the provider.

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
