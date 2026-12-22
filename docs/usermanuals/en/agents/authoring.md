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
