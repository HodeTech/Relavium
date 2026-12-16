# Permissions and undo

Use `/mode` in chat to choose how the agent may act. On Home the picker controls the starting mode. Start with Ask in a practice folder. The effective permissions also depend on the agent, project, host and connection.

## Choose a mode

- **Plan** allows inspection and planning. File edits and commands are blocked. Eligible built-in Web requests can still ask for approval.
- **Ask** requests approval for changes and commands unless an applicable grant covers them. Read-only tools can run without an edit prompt.
- **Accept Edits** allows eligible edits without a card. Commands still use the approval rules. Protected operations can require separate review.
- **Auto** requires explicit risk acceptance. It can run commands and make changes without asking, including changes you cannot undo. Hard stops and separate Web or MCP policies still apply. Check `/settings safeguards` before enabling it.

Do not infer OS isolation from a project directory. A program can read files or use the network under your user account. Check confinement status in `/permissions`. The optional reviewer can approve certain command requests and can send data to its model.

## Read an approval card

1. Check the tool, destination, current directory and full arguments or file diff. Open `v` when offered. If approval is locked, finish inspecting the change. Esc in the full view steps back.
2. Use Ctrl+Y for the displayed approval, Ctrl+N to deny or Ctrl+R to give a reason when offered. Ctrl+G followed by Enter can extend a grant for the session. Read its scope before choosing it.
3. Review the tool result in `/details`. A question from `ask_user` requests information. Its answer cannot authorize a tool.
4. To withdraw a session grant, select it in `/permissions` and press `d` then Enter. Use `r` for recent decisions when shown. Legacy `relavium permissions` records have no effect on new approvals.

## Recover a change

At an idle prompt open `/undo`. Choose the first turn to revert and inspect the affected files. The revert includes later covered changes too. Files changed since the snapshot can be kept. Read the result for each path and verify the working copy.

Undo covers file-tool changes with a saved snapshot. Commands, remote actions and charges are outside its scope. Keep independent backups. See [command permissions](../../../reference/cli/command-permissions.md).
