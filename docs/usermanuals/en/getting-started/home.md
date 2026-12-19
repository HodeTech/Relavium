# Navigate Home

Run `relavium` from the directory where you want to work. Home needs interactive input and output and a terminal at least 80 columns wide and 24 rows high. In CI, with `--json` or through a pipe, use an explicit [shell command](../reference/commands.md).

## Orient yourself

Read the working directory, provider, model and mode on the status line before sending anything. If setup opens, choose a [provider](../providers/providers.md) to chat, or leave setup to run a keyless workflow. Use `/settings install` in [settings](settings.md) to check the actual executable and local paths.

- Type `/` to browse actions. Use the arrows and Enter to choose. `/help` lists commands for the current screen.
- Type a message and press Enter to start a chat. Tab can fill the example when offered. Check the text before sending.
- Read the hint at the bottom. Esc can go back a step or close the entire popup. Some actions require a Ctrl chord after the whole question has appeared.

## Find unfinished work

When Home shows work to continue, press Down on an empty prompt. Use the arrows and Enter to inspect a session, run or pending decision. Open `/resume` for older chats. Arrows cross page boundaries. Check the reference before choosing between similar names. In `/resume`, highlight a chat from this folder and press Ctrl+R to [rename it](../chat/sessions.md) without opening it.

For a new project, `/init` previews the directories to create. For an existing one, `/agents` and `/workflows` show its catalogs. `/run` opens the workflow picker. Home hosts one executing run at a time.

## Leave without losing your place

`/exit` in a Home chat returns to Home. From Home, `/exit` leaves the program. If a run is still executing, read the exit question before acting. Closing the terminal can interrupt work.

See [Home controls](../../../reference/cli/home.md) and [chat sessions](../chat/sessions.md).

## From the shell

Use `relavium --no-mouse` for native terminal selection. Try `relavium --no-alt-screen` for display or screen reader problems. To start elsewhere use `relavium --cwd ./relavium-lab` with an existing directory.
