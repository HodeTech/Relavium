# Monitor and recover runs

On Home open `/workflows`. Select a workflow and press Enter to inspect its inputs and nodes. Press `r` to open the launch form or `p` to pin it. You can also choose it from `/run` on Home. Review inputs, file scope and permissions before Ctrl+Y starts the run.

## Watch the steps

When the live run row is visible, press Enter on that row for progress. In a Home chat, `/activity` shows work associated with the conversation. Choose **Workflows** to inspect the result. A completed run should have a final state and output. Seeing model text stream by does not guarantee completion.

Esc leaves a live run view while work continues. Ctrl+C twice within two seconds requests a stop at a safe point. When a decision opens, follow the [gate controls](approvals.md).

## Find a past run

Run logs can contain your data. Keep them private. To share technical details, [prepare and check a separate support report](../reference/diagnose-mode.md).

Press `h` in Home's `/workflows` popup to open **History**. Use Left and Right for **Active** and **History**, `f` for the history filter and `a` to widen the scope to other projects. Open the run with Enter. Compare node states, duration, cost and events. Move to a row under **Nodes** and press Enter for the attempts, tool activity and output. Press `n` to find the first failed node. Esc backs out one level.

If a run needs your input, go back to Home and press Down. Select its **Attention required** row from the original project. Continue through [human approval](approvals.md) or a [budget decision](../providers/costs.md).

## Remove or restore runs

From Home in the project folder open `/settings maintenance` → **Workflow runs**. Match the short run ID and UTC start time against History. If two IDs start alike, highlight each entry to compare the full run IDs. Press Enter for one run or Space to select across pages. Use `n` for older entries and `b` for newer ones. Press `a` to select a page or all eligible runs in this folder. Read every page of the review. Press Enter and then Ctrl+Y. Esc goes back.

History hides the run and its pin. Outputs and costs stay on disk. Press `d` on the receipt or `a` → **Open Deleted workflow runs** in the list and repeat the review to restore. Nothing restarts. Active, paused or unsettled runs stay visible. If a cost check stops a group, no change was made. Check the listed references and review the remaining selection again. Press `r` to refresh. Manage [summaries from a chat](../agents/delegation.md) separately.

## Decide whether to retry

Read the earliest failure and inspect any file changes or remote work. An uncertain tool result, pending media job or unconfirmed cost can mean work already happened. Check the destination or original account first. A new run can repeat effects. A gate decision resumes recorded work, even if the YAML has since been edited.

## From the shell

Replace `RUN_ID` with a full identifier. Use the last command to watch an active run. `relavium status` without an ID lists active and paused work.

```bash
relavium list --runs
relavium status RUN_ID
relavium logs RUN_ID --failed
relavium logs RUN_ID --follow
```

See [run controls](../../../reference/cli/home.md) and [failure recovery](../reference/troubleshooting.md).
