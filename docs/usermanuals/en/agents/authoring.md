# Turn a chat into a workflow

Decide what to keep. Export captures the conversation as a starting point. Authoring creates a new definition from a description. The library offers templates when you want a structure to adapt.

## Export a successful chat

1. Use the [sample chat](../chat/chat.md) to write a release note from two changes. Check the current conversation and consider any private information you included.
2. Once the reply is complete, type `/export`. Read the proposed path. Is this a new file or a rewrite of an earlier export from the same session? To protect manual edits, use Esc and make a backup first.
3. Press Ctrl+Y if you want to save. Note the resulting path and press Enter or Esc to close. Inspect the file under `.relavium/workflows/`.
4. In a chat started from Home, type `/exit` to return there. Select the new entry in `/workflows` and press Enter to inspect its nodes. When ready to test, press `r` to open the run form.

The scaffold includes conversation text and structural tool history. Before sharing, remove private content, replace one-time values with inputs, check agent references and verify each prompt stands on its own. An exported conversation may depend on context a new run will lack. Test with a different sample.

Chat approvals stay with the chat. Before running an export, check the provider and model for each agent in the YAML. For an imported provider, run `relavium provider explain <provider>` with its ID. If the connection is still a draft or inactive, choose an active model approved for workflows and review its access separately.

The first saved task or an earlier approved export fixes the workflow identity, even if the approved write fails. Renaming the chat does not rename that file. If the original name is unsafe to reveal or the target conflicts, use the separate output path below for a private review.

## Draft from a description

Open `/create` to choose a starter or wizard. Use `/author` for a described workflow with a configured model. Include all requirements in the description. The dedicated drafting request does not automatically include your earlier chat or repository.

> Create a workflow that takes a short change list and returns two sentences for customers. Use only the supplied text. No tools or file writes.

Inspect the proposed inputs, models, tools, destinations and outputs. If a sample test is available, use nonprivate text. For a project definition, review the destination and save. Confirm the launch separately. A supported generated read-only workflow can also run inside a chat turn, with results returned to the model. Inspect `/activity` to distinguish inline work from a saved run.

## Try a workflow with new inputs

In `/settings delegation`, enable **Workflow examples**, **Rehearse workflow examples** and **Compare workflow runs**. All three start off. Reopen `/create` and choose **Review and rehearse a workflow**. This example uses public sample data and requires no model.

1. Select **Compare three pairs of supplied counts**. Give the workflow a short unique ID. Review the inputs, graph, YAML and examples. A compares 5 with 5, B compares 21 with 12 and C compares 0 with 0. Only B differs.
2. Choose **Rehearse all examples** and confirm. Rehearsal uses temporary state and simulated decisions. It makes no model or tool request. In `omit-cl` the missing input should prevent a start. Compare `baseline` with `change-bl`. B should now be equal.
3. Check the path and contents for **Save workflow**. To keep the examples, confirm **Save examples** separately. If the second save fails, the first file remains. Choose **Review a workflow with saved examples** after an edit and test again.
4. Return to [Home](../workflows/runs.md) for an actual run. Supply new numbers for `al`, `ar`, `bl`, `br`, `cl` and `cr`. A run reads the workflow and your inputs. It will not use the example file. A workflow with real models or tools can incur charges or change files.

Repeat steps 1 to 3 with a different workflow ID in the same project. In the second `.relavium.cases.json` file, change only the first pair’s `independent` value from `true` to `false`. Reopen the first workflow with its examples and rehearse all of them. Choose **Compare another saved workflow**, enter the second ID, review the second workflow and confirm its full rehearsal. Pick `baseline` on both sides. Changing whether A needs independent readings changes the question even when the numbers and graph stay the same. Review `al`, `ar`, `combine`, `check` and `answer`. The earlier result cannot establish a resolution. If the comparison cannot narrow the scope, review every step. A fresh rehearsal still runs the whole graph.

For a decision workflow choose **Require two independent approvals**. Simulate a rejection and inspect the result. An actual run still needs each decision separately. Use **Compare two finished project runs** with full history IDs to inspect recorded changes to eligible local runs. A change in the recorded steps alone cannot tell you which input caused it.

If a completed pilot review offers a narrower workflow, inspect what will be omitted. Starting with three new pairs keeps the comparison question. It leaves the original evidence, independent readers and approvals behind.

## Share workflow names in chat

In chat open `/workflows` and press `s`. Initially the shared list is empty. Enter toggles a name (up to 32), `x` clears the list and `r` opens review. Read all pages, then press Enter and Ctrl+Y. Withdrawing a name changes future lists. A saved workflow still needs launch review.

For a proposed save, open `v` and page through the YAML before **Allow once**. Even in Auto this cannot overwrite a file. Plan blocks saving. An inline read-only workflow can run without a separate launch card. It can cost money and creates no project file or resumable run. Inspect partial results in `/activity` under **Workflows**.

## Reuse a template

Open `/library` to browse bundled, personal and temporary definitions. Selecting a bundled template prepares a private copy. **Keep a copy in library** is a separate decision. For saved project items use `/workflows` or `/agents` on Home. See [draft handling](../../../reference/cli/artifact-custody.md) and [workflow examples](../workflows/workflows.md).

## From the shell

To export a saved session to a separate working file, replace `SESSION_ID` with the complete ID.

```bash
relavium chat list
relavium chat export SESSION_ID --out ./draft.relavium.yaml
```
