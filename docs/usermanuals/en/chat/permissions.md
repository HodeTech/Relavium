# Permissions and undo

Use `/mode` in chat to choose how the agent may act. On Home the picker controls the starting mode. Start with Ask in a practice folder. The effective permissions also depend on the agent, project, host and connection.

## Choose a mode

- **Plan** allows inspection and planning. File edits and commands are blocked. Eligible built-in Web requests can still ask for approval.
- **Ask** requests approval for changes and commands unless an applicable grant covers them. Read-only tools can run without an edit prompt.
- **Accept Edits** allows eligible edits without a card. Commands still use the approval rules. Protected operations can require separate review.
- **Auto** requires explicit risk acceptance. It can run commands and make changes without asking, including changes you cannot undo. Hard stops and separate Web or MCP policies still apply. Check `/settings safeguards` before enabling it.

Do not infer OS isolation from a project directory. A program can read files or use the network under your user account. Check confinement status in `/permissions`. The optional reviewer can approve certain command requests and can send data to its model.

Between turns choose `/mode` or Shift+Tab. Use `s` when offered to save a starting mode. When both a direct command and an equivalent attached MCP tool are available, built-in chat generally prefers the command unless you specify a route. Each still needs its own permission. A refusal, error or uncertain outcome can pause both. Check the target before giving a new instruction.

## Read an approval card

1. Read the tool, target and complete change. In full screen, PgUp and PgDn scroll the conversation behind the card. End returns to the latest message. Scrolling does not unlock approval. Use `v` when offered to inspect all pages and Esc to step back. Wait for the lock to clear.
2. Use Ctrl+Y for the displayed approval, Ctrl+N to deny or Ctrl+R to give a reason when offered. Ctrl+G followed by Enter can extend a grant for the session. Read its scope before choosing it.
3. Review the tool result in `/details`. A question from `ask_user` requests information. Its answer cannot authorize a tool.
4. In `/permissions` select **Commands and tools**, open the approval and read every page. For a long command the withdrawal view shows the beginning, end and number of omitted characters. Withdrawing still targets that exact approval. Press `d` or Delete, wait and press Enter to withdraw it. Use `r` for recent decisions. Legacy `relavium permissions` entries do not grant new approvals.

If the path is wrong, press Ctrl+N. The same call stays blocked for this turn. A different path, new content or a separate folder request can open another card. The first refusal still stands. To correct a destination, give the full project-relative path in backticks in a new message and check it on the next card. To stop a reply and pause the queue, press Ctrl+C in the composer.

## Recover a change

At an idle prompt open `/undo`. Select the first turn whose recorded file changes you want to undo and press Enter. Read every page of the plan, including later changes. Press Enter again, check the confirmation and press Ctrl+Y to revert or Ctrl+N to keep the files. Inspect each result on disk, especially files kept because they changed after the snapshot.

Undo covers file-tool changes with a saved snapshot. Commands, remote actions and charges are outside its scope. Keep independent backups. See [command permissions](../../../reference/cli/command-permissions.md).
