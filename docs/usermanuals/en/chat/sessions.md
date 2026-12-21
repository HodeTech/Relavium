# Resume and manage chats

A session ID identifies a conversation. A run ID identifies a workflow execution. Use the session ID for these commands and a [run ID for logs](../workflows/runs.md).

## Continue an earlier conversation

Open `/resume` on Home or in a chat opened from Home. For a standalone chat, use `relavium chat resume` from the shell. Use Up and Down across pages and type to filter. Tab changes the folder scope. Return to the original folder for actions. If an older label is hidden, clear the filter and use the reference, date and agent to identify the chat. Avoid guessing between similar rows. Enter opens the selected conversation. If the selected chat changes or disappears, use the arrows and check the reference again before pressing Enter.

Review the restored messages, agent and connection before continuing. An interrupted turn can leave a marker. Check files or external services before asking to repeat work. Earlier worker summaries in `/activity` do not restart workers.

## Rename without sending a message

The CLI picks a short local name from your first useful task, up to 40 characters. It can skip a polite introduction and keep the main subject. This works without a model request and leaves existing names alone. A greeting can leave a chat **Untitled**. To choose your own name offline, highlight the row in Resume and press Ctrl+R or Ctrl+X then **Rename**. In an idle chat use `/rename` or `/rename VAT review`. Ctrl+X then `r` keeps your existing draft.

Edit one line of 1–80 visible characters. Long combined characters can reach the 512-byte or 256 UTF-16 unit limit earlier. Press Tab, read the complete name, then press Enter on **Save name** or **Keep this name** to protect the current label from automatic changes. Esc cancels. If it changed elsewhere, reload and compare. Paste the full name in Resume to check it. A later rename preserves the original workflow export identity. Before exporting, check the conversation for private content. In Resume press Ctrl+X and choose **Review export**. This shows the destination and whether a file will be replaced. It does not preview the YAML. Confirmation writes the file, which can include conversation text. Cancel if the location is shared or you are unsure. Inspect the saved [workflow](../agents/authoring.md) before running or sharing it.

## Decide whether a model can name chats

**Automatic chat titles** starts Off in `/settings requests`. It requires a compiled CLI with user ID checks and a reviewed keyless local model with verified zero price and spare capacity. It is unavailable on Windows. Read the account, operator file and content, press Enter and then a fresh Ctrl+Y. This covers new chats across projects in this process on that connection. Review again after restarting or switching connections.

When idle, the CLI can try once with a fixed instruction and up to 2 KiB of your first eligible saved task. Typing or opening Rename cancels the opportunity. In live `/rename`, Ctrl+G opens **Suggest from recent messages** even when automatic naming is Off. Read the recipient and up to three messages (2 KiB total). If the text or destination cannot fit in full on the review card, the CLI keeps your draft and sends nothing. Edit the name locally. Otherwise, Ctrl+Y approves one request. **Use suggestion** fills the field. Save separately. A discarded suggestion can still [use tokens](../providers/costs.md).

Switch Off or use **Reset title permission**. In another CLI use **Stop earlier title permission** when shown. Check that the change succeeded before downgrading. An earlier send can still count. Saved names remain. Restoring preferences leaves this permission unchanged.

## Remove or restore chats

From Home choose `/settings maintenance` → **Chat history**. Filter with `/`. Press Enter on one row or Space to select across pages (`n` older, `b` newer). Use `a` for selection actions. With an empty filter you can review the whole folder. Use smaller groups above 2,048 eligible chats or 20,000 inspected. Open chats, retained drafts and unsettled charges can prevent removal.

If a local connection has a verified zero charge, missing token counts alone need not block removal. The usage report can still show incomplete counts after you restore the chat.

Read through the last page, press Enter and use Ctrl+Y for **Move to Deleted chats**, Ctrl+N to keep them or Esc to go back. They stay on disk but disappear from ordinary lists, Resume and export. Choose **Open Deleted chats**, select the ones you want and review **Restore chats** the same way. Verify the count and reopen Resume. Runs and [project archives](../reference/privacy.md) stay separate.

Other terminals can stay open. If an older version is switching models or refreshing tools in a chat, let it finish before moving that chat.

- **In use** means the chat is protected. Save your draft, finish the work and leave that chat. Press `r` to refresh.
- **History is busy** after confirmation means the write could not start. Wait a moment and press `v` to review the same chats. New chats stay out of the selection.
- **History changed** means you need a fresh review. If a selected chat changed, press `r` to start over. Check the list before confirming again.
- If the CLI suggests a smaller group, press `r`, select fewer chats with Space and review them together.

Press `d` on the receipt to see deleted chats. If the receipt warns that history could not refresh, check both lists before repeating the action.

## Make room for the next message

- `/context` helps inspect context and instructions. For long conversations, check the current model's context window.
- `/compact` asks a model to summarize earlier context. That can cost money and omit details. Restate exact acceptance criteria afterward.
- `/trim 12` narrows context to recent messages without a model call. A user-message boundary can retain an extra message.
- `/clear` starts fresh after Ctrl+Y. Esc keeps this chat. Earlier saved messages stay in history. These actions do not erase sensitive data.

## Keep the useful parts

Use `/scrollback` to inspect the transcript in terminal history or `/copy` to put it on a supported clipboard. Both can expose private content. For a reusable procedure, [export and review a workflow](../agents/authoring.md). For a durable preference, [save a note](context.md).

See [chat behavior](../../../reference/cli/chat-session.md) and [local history](../reference/privacy.md).

## From the shell

At the shell replace `SESSION_ID` with the complete value from the list.

```bash
relavium chat list
relavium chat resume SESSION_ID
```

`relavium chat --continue` targets the latest session for this directory.
