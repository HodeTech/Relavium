# Delegate work to agents

Use delegation when independent checks would improve an answer. For example, one specialist can look for unsupported claims while another checks for missing changes. A workflow is preferable when you need the same steps every time.

## Ask for two independent checks

Start an interactive chat with a model that supports tools. In `/settings delegation` review worker limits and [budgets](../providers/costs.md) first. Give each worker a narrow task and specify the expected result.

> Ask two read-only specialists to review this note. Facts are CSV export and retained filters. Draft is “Export is faster.” Have one identify unsupported claims and the other list omissions. Wait for both and reconcile their findings.

The main model decides whether to use available tools. It can invoke a project agent by catalog ID or describe a temporary specialist. For a recurring role, [create a project agent](agents.md). A message claiming delegation alone does not establish that workers ran.

## Check actual activity

Open `/activity` or press Down on an empty composer when work is shown. In **Agents**, choose a worker and press Enter for its conversation and result. Use `r` to refresh or `s` to stop a live worker when offered. Check the task, evidence and final status. A worker question can reach you through the main chat.

Workers can inspect permitted files, search and inspect Git. They cannot edit files, run commands, approve actions or use MCP or Web tools. Model calls can still send data and cost money. Workers can delegate within the shared limits. Their answers return to the parent model automatically.

## After resuming

Earlier settled work can appear as bounded summaries in `/activity`. You cannot resume a live worker from the earlier process. Check what completed before commissioning a replacement. See [delegation](../../../reference/contracts/delegation-io.md).
