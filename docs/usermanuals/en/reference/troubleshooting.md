# Troubleshooting

Start with `/doctor` from Home or chat. In Home open `/settings install` for the launch path and configuration layers. Record the first error, relevant ID and the last operation you know succeeded. Check for side effects before trying again.

## Home or a command is missing

Use `relavium` directly in an interactive terminal without pipes, redirection, CI mode or `--json`. If help lacks `models` and `mcp`, check your [installation](../getting-started/installation.md) or [source build](../getting-started/source.md). In a chat use `/exit` to return to its host before trying a Home-only command such as `/providers` or `/run`. A standalone chat exits to the shell.

## The model will not answer

- **Missing key or connection** — Inspect **Needs attention** in `/providers`. Unlock the OS keychain and check the exact account. Replacing a key does not test it.
- **Model missing or incompatible** — Refresh the account list and check the route and tool requirements in `/models`. For [local models](../providers/local-models.md), confirm that the server is running and the model is loaded.
- **Context too large** — Remove unnecessary attachments and try `/trim` or `/compact`. Start fresh if needed. Review [costs](../providers/costs.md) before a paid retry.
- **The request exceeds the approved route limit** — The last attempt stopped before sending. Earlier calls may have reached a provider. Check `/details` and any affected files. Shorten the message, reduce `max_tokens` if set, or check the window in `/models`.
- **No-charge route, outcome unconfirmed** — The reviewed route reserves no money. Delivery and token counts may still be unknown. Check `/cost` and any effects before trying again.
- **Tool refused** — Check `/mode`, `/permissions` and the actual call in `/details`. Inspect Web and MCP settings separately. A locked approval may require the full view. Changing mode cannot give a missing tool to an agent.
- **Cannot remove history** — From Home in the project folder, open the list under `/settings maintenance`. An idle terminal can stay open. For **In use**, finish the work or save the draft and leave that chat. Unsettled costs can also keep an item in place. For **History is busy**, wait and press `v` to review the same selection. Use `r` to start over. Read every page of the [selection](../chat/sessions.md), press Enter and then Ctrl+Y. [Project archives](privacy.md) still require sole access.
- **Missing chat or title** — Check the folder, clear the Resume filter and look for the reference under **Untitled** or in **Deleted chats**. Use [local Rename](../chat/sessions.md) when automatic titles are unavailable. A failed or cancelled suggestion can still use tokens. Check `/cost`.

## A workflow is missing or stuck

Open `/workflows` and inspect invalid files. Check UTF-8, indentation, IDs, references and input types. Import a file saved outside the catalog. For an unfinished run check **Attention required**, then History. Inspect pending decisions, media jobs and their original account.

## A review is incomplete or missing

In [Activity](../agents/delegation.md), check whether new readers or spending are paused. Inspect the missing position, its section, deadline and charge status. Stop remaining work before changing permissions. After a lost connection, reconcile any unresolved sends with the provider before repeating a check.

In a pilot with local storage enabled, choose **Release review with history · fixed scope only** before starting if you want to retain readings. In the same project and chat, choose **Agents** → **Saved reviews**, open the entry and select **Historical coverage** to inspect a saved result. Reopening never starts work. An interrupted review can lack the last readings. If Activity says **Release review · storage failed**, check for gaps in **Saved reviews** and compare `/cost` with the provider before trying again. Verify the current originals separately. Missing access or expired storage can make a result unavailable.

To remove evidence, close the live review and inspect the saved one. Highlight a position and press `d`, or select **Remove this review**. Check every affected position. Only confirm with Enter and Ctrl+Y if you intend to remove them permanently. Usage and unresolved charges remain.

## From the shell

If you can reproduce the failure safely, [record the problem](diagnose-mode.md) and inspect one incident. Review any existing effects before repeating a command.

```bash
relavium --help
relavium status
relavium gate list
relavium logs RUN_ID --failed
```

For a workflow, `1` can signal an operational failure and `2` an invalid invocation. On `3` inspect the pending decision. On `5` check for an unconfirmed history write. On `6` another owner may have taken over. On `7` verify the external action and on `8` reconcile money records before doing more work. On `9` inspect the recorded state even if output delivery failed.

When reporting a problem include the build, OS, command or screen and a minimal sanitized example. Remove credentials, private paths, prompt text and customer data. See [command diagnostics](../../../reference/cli/commands.md).
