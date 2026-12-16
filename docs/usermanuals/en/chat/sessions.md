# Resume and manage chats

A session ID identifies a conversation. A run ID identifies a workflow execution. Use the session ID for these commands and a [run ID for logs](../workflows/runs.md).

## Continue an earlier conversation

On Home open `/resume`, search by title and use the arrows and Enter. Tab widens the list to other directories. Open Home in the original directory for a session belonging there.

Review the restored messages, agent and connection before continuing. An interrupted turn can leave a marker. Check files or external services before asking to repeat work. Earlier worker summaries in `/activity` do not restart workers.

## Make room for the next message

- `/context` helps inspect context and instructions. For long conversations, check the current model's context window.
- `/compact` asks a model to summarize earlier context. That can cost money and omit details. Restate exact acceptance criteria afterward.
- `/trim 12` narrows context to recent messages without a model call. A user-message boundary can retain an extra message.
- `/clear` starts fresh. The previous conversation remains available in history. These controls are unsuitable for erasing sensitive information.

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
