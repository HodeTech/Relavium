# Command finder

Type `relavium` to open Home. Type `/` to browse the available commands or `/help` to read the list. A word such as `/run` is entered inside Relavium. A line starting with `relavium` belongs in the shell.

## On Home

- **Set up** — `/providers` connects accounts. `/models` selects a model. `/pricing` changes built-in price overrides. `/mode` chooses a starting mode.
- **Open work** — `/resume` finds a session. `/agents` lists agents. `/workflows` then `h` opens run history. `/run` starts a workflow from the picker.
- **Build** — `/init` prepares a project. `/import` brings in a definition. `/create`, `/author` and `/library` provide [authoring paths](../agents/authoring.md).
- **Check** — `/settings` opens preferences. `/doctor` checks setup. Review any live checks before confirming `/doctor --deep`.

## Inside a chat

Ctrl+P opens Settings between turns and keeps your draft. Use `/settings diagnostics` on Home or in chat for [local recording and support reports](diagnose-mode.md).

- **Inspect** — `/agent` shows the current agent. `/activity` shows workers and workflows. `/details` shows tool activity. `/cost` groups token use, estimated spend, model activity, context and budgets. Press `c` to copy the report.
- **Delegate** — `/spawn <agent> <task>` starts a reviewed assignment. `/tell <worker> <message>` steers a live direct worker. [Follow progress in Activity](../agents/delegation.md).
- **Control** — `/mode` changes behavior. `/permissions` reviews grants. `/undo` reviews reversible file changes. `/models` changes the model. `/effort` reports reasoning effort. `/thinking` toggles the display when available.
- **Context** — Open `/context`, select a source or section and press Enter for details. Use `/notes`, `/remember` and `/skills` to manage guidance. `/compact` summarizes. `/trim` narrows context. `/clear` starts fresh.
- **Keep work** — `/rename` edits a [chat name](../chat/sessions.md). Ctrl+X then `r` preserves the draft. `/copy-last` and `/copy` request a clipboard copy. `/scrollback` uses terminal history and `/export` prepares a workflow.
- **Search the chat** — `/edit --here` opens the read-only transcript. Type to filter recent entries, press Enter to read one and `c` to copy it. Esc takes you back. `/edit` uses your configured editor if you have one. Changes to the copy leave the chat untouched.
- **Leave** — `/cancel` ends the session. `/exit` leaves chat. In Home, use `/exit` again to leave the program.

Both Home and chat offer `/permissions`, `/models`, `/mode`, `/workflows`, `/notes`, `/skills`, `/mcp`, `/doctor`, `/create`, `/author`, `/library` and `/settings`. Actions depend on the current screen. For example, `/mode` on Home sets the starting mode. In chat, `/mode plan` switches the current conversation to Plan. Use `/resume` on Home or inside a chat started there.

To search for a preference open [settings](../getting-started/settings.md) and press `/`. For keys see [Home](../getting-started/home.md) and [chat](../chat/chat.md).

## From the shell

```bash
relavium --help
relavium chat --help
relavium provider --help
relavium models --help
relavium mcp --help
relavium run --help
relavium gate --help
```

See the [full command reference](../../../reference/cli/commands.md) for arguments, flags and exit codes.
