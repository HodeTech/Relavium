# Change your settings

Enter `/settings` on Home or between messages in a chat. The popup tells you where each value comes from, what will change and when the change takes effect. Use Home for installation details and maintenance.

## Try a terminal preference

1. Open `/settings terminal` on Home. To find a particular option, press `/` inside Settings and search its name or description. For example, look for `mouse` to change how the terminal handles selection.
2. Select a row with the arrows. Press `f` to check the full path of the file you will edit. By default it is `~/.relavium/config.toml`. Selecting a different config at launch changes this target.
3. Read the effect first. Enter can immediately save a switch. For numeric values, Enter opens an editor with the allowed range. Enter saves the draft and Esc discards it. If a review opens, read it before confirming with Ctrl+Y.
4. Check the result on the row. Press `d` to reset a saved value. If the hint says the change applies on the next start, exit and reopen Relavium.

Under **Colours**, choose **Terminal**, **Pastel dark** or **Pastel light** to suit your background. The pastel options require true colour. Read the preview and confirm with Ctrl+Y. Use **Reduce motion** to limit animation. Inline mode stays still while idle. Restart after changing the screen mode, mouse or copy setting.

## Find a setting by task

- **Models and accounts** — Use `/settings models` for model and mode controls and `/settings catalog` for [catalog updates](../providers/models.md). Open `/providers` on Home to manage credentials.
- **Tool use** — Review Auto consent, confinement and the Reviewer in `/settings safeguards`. Check the current chat's [permissions](../chat/permissions.md) separately.
- **Spending** — Open `/settings delegation` for [budgets](../providers/costs.md) and worker counts. Use `/settings limits` for turns, tool rounds, command time and [Web limits](../integrations/web.md).
- **Local diagnostics** — To [record a problem and review one incident](../reference/diagnose-mode.md), use `/settings diagnostics`. Ctrl+P opens Settings while keeping your draft.
- **Conversation** — Use `/settings context` for [instructions and notes](../chat/context.md), skills, automatic compaction and undo. Open `/settings requests` for prompt caching.
- **Access and history** — Use `/settings web` for [Web access](../integrations/web.md). Check **Permissions** and **MCP servers** separately. In `/settings requests`, review [automatic chat titles](../chat/sessions.md). On Home open **Maintenance** just below **Models & mode** to manage [chats](../chat/sessions.md), [workflow runs](../workflows/runs.md) and [agent summaries](../agents/delegation.md). **Diagnostics** is near the end, just above **This install**.

## Check which value applies

A project or workspace can supply its own limits. Turning off a personal cap can leave a stricter project limit in place. After changing a turn limit, reopen the chat and compare the saved value with the live limit. For an unavailable option, select it to see why.

Open `/settings install` on Home to check the running CLI, Node runtime and local files. Press Enter for installation checks. If the configuration changed while you were editing, reopen Settings and review the current values before trying again.

## Restore preferences carefully

From Home, `/settings maintenance` offers **Restore editable preferences** on supported systems. Scroll through the proposed changes, press Enter and confirm with Ctrl+Y only if you want them all. Note the recovery file shown afterwards. This bulk action is unavailable on Windows. You can still edit individual settings.

Restoring preferences preserves credentials, permission data, startup model and mode choices and repository files. For run and chat records use [history maintenance](../reference/privacy.md). See the [settings reference](../../../reference/cli/settings.md) for the individual controls.
