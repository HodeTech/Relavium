# Start a chat session

Use a short text file to check that an agent read the right source,
review a proposed edit, then leave and resume the conversation.
You can start with the built-in agent and no workflow YAML.

## Prerequisites

- Run `relavium --version` in your shell. This walkthrough uses **0.2.0**
  and **Node.js 22 or newer**. If you see **0.1.1**, see the
  [upgrade steps](../../../apps/cli/CHANGELOG.md#before-upgrading-from-01x)
  before opening a [source build](../../usermanuals/en/getting-started/source.md).
  The older version has standalone `relavium chat` and uses `chat-list`
  and `chat-resume` to return to a conversation.
- Use a new practice folder outside an existing project. Save the following
  two lines there as `changes.txt`. Keep private material out of the folder.
  The provider receives your messages and may receive file contents and
  project context. Requests can cost money.

```text
We added CSV export.
Column filters survive a refresh.
```

## Open Home and choose a model

From your practice folder, run the following in an interactive terminal
at least 80 columns wide and 24 rows high.

```bash
relavium
```

For screen readers or terminal scrollback, use
[`relavium --no-alt-screen`](../../reference/cli/accessibility.md).
In first-time setup, **Try a sample workflow** lets you
[check the engine without a key](../../usermanuals/en/getting-started/first-run.md).

To chat, [connect a provider](../../runbooks/add-a-provider.md) during
setup or open `/providers` on Home. Check the destination and account
before entering a key in the masked field. Choose a model that supports
tools in `/models`. Confirm the folder and model before you send a message.

## Read a file and verify the evidence

1. On Home check that the starting mode is **Ask** or **Plan**. To
   block edits and commands for new chats, choose **Plan** in `/mode`.
   This changes your startup preference after confirmation. Type the
   following on Home and press Enter.

   > Read changes.txt with the file tool. Draft one sentence for the release
   > notes. Use only the two facts in that file. Do not search the web.

2. Look for a completed `read_file` call for `changes.txt`. Open `/details`
   to inspect the call, then press Esc to return. If there is no successful
   read, check the filename, working folder and model's tool support before
   trusting the answer.
3. Follow up with **Does the file say that exports are faster?** The
   two lines say nothing about speed. Check the answer against the file.

## Review a change

In chat, choose **Ask** in `/mode` with Enter. This affects the current
chat only. Check `/permissions` for any active grants. Send this request.

> Edit changes.txt. Replace “We added CSV export.” with “You can export
> to CSV.” Keep the second line exactly as it is. Use the file editor.

Read the proposed path and diff. Use `v` when offered to inspect a long
change and Esc to step back. Deny an unexpected request with `Ctrl+N`.
If the change is correct and you want to apply it, wait for the approval
card to unlock and press `Ctrl+Y`. Check both lines on disk afterward.
Use `/cost` to see recorded usage and estimated charges.

The default file tools work within the workspace. To include another
directory, use the `project` file scope and grant an absolute path at
launch with `--allow-fs-root`. Project configuration can
[narrow the grant](../../reference/contracts/config-spec.md#chat-filesystem-root-selectors).
A command can have wider access than a file tool. Review its destination
and [isolation status](../../reference/cli/command-permissions.md) separately.

## Return to your conversation

1. At an idle chat prompt, enter `/exit` to return to Home.
2. Open `/resume`. Select the conversation from this folder and press
   Enter. Check the restored messages and connection.
3. If you want to keep a workflow draft, use
   [`/export`](../../reference/cli/chat-session.md#export-to-workflow)
   in chat. The export can include your conversation. Check the destination
   first and review the file before committing or sharing it.
4. Use `/exit` in chat and then on Home to return to the shell.

Relavium keeps retained conversation history in a local, unencrypted
[database](../../decisions/0050-cli-history-db-at-rest-posture.md).
Leaving chat keeps the saved history.

## Use standalone chat from the shell

Run `relavium chat` to start a standalone conversation. To pick your own
agent at launch, pass its file path or project ID with `--agent`.
In standalone chat, `/exit` returns to the shell with exit code `4`.

Use `relavium chat resume` to open the interactive picker. To select
a specific chat, replace `SESSION_ID` with its full ID from the list.

```bash
relavium chat list
relavium chat resume SESSION_ID
```

See the [chat reference](../../reference/cli/chat-session.md) for more
options, or [run a saved workflow in CI](run-a-workflow-in-ci.md).
