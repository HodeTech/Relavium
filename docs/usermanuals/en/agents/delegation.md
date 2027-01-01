# Delegate work to agents

Use delegation when independent checks would improve an answer. For example, one specialist can look for unsupported claims while another checks for missing changes. A workflow is preferable when you need the same steps every time.

## Ask for two independent checks

Start an interactive chat with a model that supports tools. In `/settings delegation` review worker limits and [budgets](../providers/costs.md) first. Give each worker a narrow task and specify the expected result.

> Use delegate_task for two separate checks of this note. Facts are CSV export and retained filters. Draft is “Export is faster.” Have one specialist identify unsupported claims and the other list omissions. Wait for both reports.

The main model decides whether to use available tools. It can invoke a project agent by catalog ID or describe a temporary specialist. For a recurring role, [create a project agent](build-an-agent.md). A message claiming delegation alone does not establish that workers ran.

## Check actual activity

Open `/activity` or press Down on an empty composer when work is shown. Use Left and Right for **Agents** and **Workflows**. Finished counts include failed workers. Folding with Space keeps descendants in the count. Open a worker with Enter to see its parent, assignment, model, effort when known, conversation and result. `r` refreshes. `s` on a live worker opens a stop review. Up from the first row returns to chat.

In a long chat, older reports can become unavailable before their rows disappear. Check a report while it is still available.

Workers can inspect permitted files and Git, search locally and delegate within shared limits. They cannot edit files, run commands, approve actions or use MCP or Web. A question can reach you in chat. Completion and delivery are separate. If delivery is paused or uncertain, inspect Activity and provider usage before requesting more work.

## Start and follow a direct worker

When the parent is idle, remove attachments and enter `/spawn <agent> <task>`. Use a catalog ID, for example `/spawn reader Compare the release notes`. Check the recipient, tools, cost and task before approving. The result can reach the parent model.

Use `/tell <worker> <message>` with the exact live direct worker ID. A queued instruction can expire after five minutes. Check Activity for delivery. Answer a question using its card.

In Activity, choose **Agents** → **Actions** → **Wait for … direct workers** to follow the workers on this page for up to 30 seconds. You can return to chat while they run.

## Inspect a difference while you work

Press Ctrl+Down in either chat to inspect Activity with a draft in the composer. Return to chat to answer a pending question. If another popup has focus, close it first. If your terminal captures the shortcut, use `/activity` between turns.

With worker controls available, choose **Agents** → **Compare supplied values**. Paste the two lines below and press Enter.

```text
api latency v1 ms 40 43
api retries v1 count 2 2
```

Latency differs and the retry counts match. This local check uses only your table. It does not read a project or add the rows to chat. Before asking for workers, check `/settings delegation`. The default setting limits the whole tree to 20 active workers. A project can lower it. This limit does not promise that 20 will finish together. A 20-worker Home trial with DeepSeek Flash stalled. Start with a small group, check progress and cost, then size the next group for your provider.

Additional readers, a final model check and **Release review** require a separately enabled pilot. They are off by default. A supplied release uses five readings per comparison and an extra reader to check a difference. The enabled size, destination, spending limit and required decisions appear before launch. Read every page. Only confirm with Enter and Ctrl+Y if you accept those terms.

- **Pause new readers** stops new assignments. Active readers can still spend. Pausing spending also holds unsent requests. Earlier sends can still incur costs. A pause does not extend the deadline.
- If the opening review lists optional tests, the total includes a hold for two extra readers. Use **Release review** without local history. Before selection ends, pause new readers and choose **Add tests and a blind review**. Wait for active readers to finish and review the current five values, cost and time to resume. Confirm separately or press Esc to keep the original scope. Both readers receive the same measurements without prior opinions. Choose **Resume starts** when ready.
- Check the section number before resuming or stopping one section. Closing the popup leaves the job running. To cancel the remaining work, use the stop action and confirm. If work finished meanwhile, inspect the current result.
- Check the missing reading and cost before approving a replacement. A partial result leaves the listed gaps open. A checked difference applies only to the reviewed version. See [troubleshooting](../reference/troubleshooting.md).

## Choose who can receive work

A temporary worker normally inherits the main connection. A saved agent can specify its own model. While idle open **Model permissions** in Activity or `/settings delegation`. Choose **Review models** for the intended purpose. Check the account, task and capabilities. Press `/`, type your search and press Enter to finish searching. Select with Space and use Tab for scope. **Names and capabilities only** can share IDs, limits and rates. It grants no new assignments. Use `e` for effort when offered. Press Enter, read every page with the arrows and use Ctrl+Y to allow or Ctrl+N to cancel. Review existing permissions separately. Withdrawal can stop work or withhold results. It cannot recall sent data or charges.

If you see **Requested effort unavailable**, choose a compatible model. If the effort level is optional, ask the agent to search again without the effort filter. Searching leaves your permissions unchanged.

## Follow up or ask independently

Open a completed direct worker in the same idle chat. **Continue with this agent** can include earlier context. **Start independently** gives a fresh worker the new task without the earlier verdict. **New agent with handoff** includes the excerpt you review. Check the recipient and choose **Prepare draft**. Add your instruction and send deliberately. **Forget context** ends continuation while preserving history and charges.

For a report alone, use **Use result in next message** when available. Check any clipping and the destination before **Attach**. Ctrl+O removes the last attached report. Sending still needs your own instruction. See [adaptive workflows](../workflows/parallel.md) for branch controls.

## After resuming

Earlier settled work can appear as bounded summaries in `/activity`. You cannot resume a live worker from the earlier process. Check what completed before commissioning a replacement. See [delegation](../../../reference/contracts/delegation-io.md).

## Remove or restore Activity summaries

In the resumed chat, highlight the earlier entry in `/activity` and note **History #** and the UTC start time if shown. Return to Home in this folder and choose `/settings maintenance` → **Agent & inline runs**. Match the reference, time if available and parent chat. If **Unverified** appears, highlight the entry to see why it was kept. Use Enter for one, Space for several or `a` for page and folder actions. Read all review pages, press Enter and then Ctrl+Y. Esc goes back. Press `d` on the receipt or `a` → **Open Deleted summaries** in the list to review a restore.

Only earlier Activity changes. Each chat keeps its newest 32 summaries across both lists, so older ones can expire. Restore the parent [chat](../chat/sessions.md) first if it was deleted or archived. Restoring a summary sends no message and starts no work. Use **Chat history** for a saved agent chat or **Workflow runs** for a [separate run](../workflows/runs.md).
