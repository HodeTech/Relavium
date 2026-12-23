# Start a conversation

[Connect a provider](../providers/providers.md) and [choose a model](../providers/models.md). Open `relavium` in your practice folder and type a message.

## Give the agent a testable task

Try the following message. It supplies the evidence, limits the actions and defines a result you can check.

> Write a two-sentence release note. We added CSV export and filters now survive a refresh. Use only those two facts. Do not open files or run commands.

Check that both changes appear. If the reply claims faster exports, ask which fact supports that claim and request a revision. To compare approaches later, use [a reusable agent](../agents/build-an-agent.md).

## Work with a file

1. Save a short public sample as `changes.txt` in the current folder. Switch to `/mode plan` to start with read-only work.
2. Type `@` at a word boundary. Filter the list and press Enter or Tab to choose your file. Leave the `@changes.txt` marker in the message and ask which statements are supported.
3. Check the selection before Enter sends it to the model. Removing the marker drops that attachment. A typed path alone is no evidence that the model has read the file.
4. To apply an edit, switch to `/mode ask` and request one precise replacement. Review the [approval card](permissions.md) and confirm the result on disk.

A leading `!` in interactive chat requests a command. For example, `!git status` in a Git repository can prepare output for your next message. Check it before sending. Shell pipes and variable expansion are unavailable in this command path.

## While a reply is running

In full screen, use the mouse wheel or Page Up to read the beginning of a reply while the agent is still writing. New text keeps arriving without moving your view. Use Page Down to read on, or press Ctrl+End to follow the latest text again. Ctrl+Home jumps to the start of the conversation. In inline mode, use terminal scrollback for earlier messages.

Use Shift+Enter or Ctrl+J for a line break. If the composer is available, you can queue follow-ups. Waiting messages can go together in a single new turn. Pressing Esc in the composer can stop the current turn and still let waiting messages go through. Check the queue before leaving.

Ctrl+C during a reply stops it and pauses waiting messages. Press it twice within two seconds to request exit. At an idle prompt with unsent work, read the discard review. Only Ctrl+Y discards. Esc keeps the draft. With an empty composer, Up takes back the newest waiting message. Ctrl+X then `q` opens the queue. Read the selected message before using `d` to remove it. Enter on an empty idle prompt can send the paused group. Drafts and queues are temporary.

## Read a reply and its notes

A row such as `read_file ✓ completed → docs/guide.md` shows what the agent did. Routine tool names and paths appear in grey. The status word stays visible with colour off. Open `/details` to inspect a call.

The faint line below a routine reply shows usage and time. **0 tools** means the chat recorded no tool calls for that reply. The transcript document says **No tool calls**. If a tool request was denied before it appeared in the live list, the reply summary shows the denial count. Before relying on a claimed edit or assignment, check the file, `/details` or `/activity`.

In full screen, a short note appears in full. Click a longer note’s heading to expand it and click again to close it. To use the keyboard, open `/details` when chat is idle, select the note with Up or Down and press `t`. Esc returns to chat. Inline mode keeps the full notes in scrollback.

Click `[+]` to expand a group of workflow requests and `[-]` to close it. An accepted request can still be waiting to run. Read failures and uncertain outcomes before continuing.

`/copy-last` requests a copy of the last reply. Check the actual clipboard and any shortening notice. Use `/cost` for usage, Ctrl+X then `r` to [rename without losing your draft](sessions.md) and `/exit` to leave chat.

## From the shell

Use `relavium chat` to start a standalone conversation. Exiting it returns to the shell.
