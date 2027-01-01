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
- **Conversation** — Use `/settings context` for [instructions and notes](../chat/context.md), skills, automatic compaction and undo. Open `/settings requests` for prompt caching.
- **Access and history** — Use `/settings web` for [Web access](../integrations/web.md). Check **Permissions** and **MCP servers** separately. In `/settings requests`, review [automatic chat titles](../chat/sessions.md). From Home, open `/settings maintenance` to manage [chats](../chat/sessions.md), [workflow runs](../workflows/runs.md) and [agent summaries](../agents/delegation.md).
- **CLI updates** — In builds with [update support](installation.md), open `/update` for local status or `/settings updates` to choose a policy. Manual starts with background checks off. The preference applies across projects for your user on this device. The native preview has its own setting.
- **Local diagnostics** — To [record a problem and review one incident](../reference/diagnose-mode.md), use `/settings diagnostics`. Ctrl+P opens Settings while keeping your draft. **Diagnostics** is near the end, just above **This install**.

## Limit workers and switch off examples

In `/settings delegation`, **Live workers** sets your limit for a new chat. Choose a positive number to limit concurrency. Zero removes your own ceiling. The project and other resource limits still apply. Check [Activity](../agents/delegation.md) separately for work already in progress.

To hide the optional [workflow tools](../agents/authoring.md), switch off **Compare workflow runs**, **Rehearse workflow examples** and **Workflow examples**, then reopen `/create`. This preserves workflows, saved examples and run history. Check pending decisions and any work already launched in Home.

**Stop on unknown usage** starts off. Enable it for new chats to block new model calls from the chat and its workers if a usage receipt is missing. Calls already sent can still incur charges. Check `/cost --receipts` and your provider account. Releasing an estimate cannot confirm the charge.

Before returning to an older build, stop new work and let active work settle. Resolve pending charges with the compatible version. Close all writers and back up the complete operator home with its permissions. Use a separate home with a verified pre-upgrade backup for the older version. Keep the newer home intact for recovery.

In the configuration copy for the older version, use a compatible build. Press `f` to verify the path, including a file selected with `--config`. Use `d` to remove each unsupported saved setting, even if it says Off. Verify that `workflow_comparison`, `workflow_rehearsal`, `workflow_examples` and `stop_on_unknown_usage` are absent. An older build cannot enforce this spending stop.

## When Doctor can’t use Node for isolated tests

You can keep chatting and using your usual Node installation. If you want Auto to run isolated Node tests on a supported Mac, open `/doctor`, choose **Confinement** and press **Enter** on **Find Node**. You can also go to **Confinement** → **Node for confined tests** in `/settings safeguards`. If the check didn’t finish, go back to Checks and press `r`.

Relavium checks this feature on macOS 15 or later and selects the matching Apple silicon or Intel download for you. You can keep using a verified copy offline. Linux and Windows currently lack this isolation option. Changing Node won’t enable it.

1. Choose a verified local copy. If you already have another installation, use **Choose an existing file**. The local check works offline. If it pauses, choose **Continue checking this Mac**.
2. If offered, **Review download** lets you keep a private copy. Review the source, space and destination, press **Enter**, then **Ctrl+Y**. Only this step contacts nodejs.org. Your shell and Homebrew stay unchanged.
3. Review the project, Node and command. Press **Enter**, then **Ctrl+Y** to use it here. Esc keeps a finished download for later. You can reuse it in another project after a separate review.
4. Check the result for any remaining step. **Current project confinement** controls project access. **Confinement for Node tests** applies to new chats. Setup never runs a project test. Even when Node is ready, each test launch checks the project files separately.

To change back, choose **Use Relavium’s Node for confined tests**. After every project using the private copy has switched away and its tests have stopped, **Remove downloaded copy** can remove it.

## Check which value applies

A project or workspace can supply its own limits. Turning off a personal cap can leave a stricter project limit in place. After changing a turn limit, reopen the chat and compare the saved value with the live limit. For an unavailable option, select it to see why.

Open `/settings install` on Home to check the running CLI, Node runtime and local files. Press Enter for installation checks. If the configuration changed while you were editing, reopen Settings and review the current values before trying again.

## Restore preferences carefully

From Home, `/settings maintenance` offers **Restore editable preferences** on supported systems. Scroll through the proposed changes, press Enter and confirm with Ctrl+Y only if you want them all. Note the recovery file shown afterwards. This bulk action is unavailable on Windows. You can still edit individual settings.

Restoring preferences preserves credentials, permission data, startup model and mode choices and repository files. For run and chat records use [history maintenance](../reference/privacy.md). See the [settings reference](../../../reference/cli/settings.md) for the individual controls.
