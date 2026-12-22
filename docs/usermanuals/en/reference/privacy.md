# Privacy and storage

Local-first means the workflow engine and history live on your machine. Data can still leave it with a model request, Web search, page read, command, remote MCP call or external tool.

## Before opening a project

1. In Home check the directory and open `/settings install` to see the active configuration. Use `/models` to verify the recipient and `/mode` to choose the starting mode.
2. Review `/permissions`, especially Web and MCP access. Inspect any repository instructions and skills before accepting them.
3. Start with a small public sample. Check `/context` for guidance, `/notes` for saved facts and `/details` for tool calls. A local model can still be paired with a remote tool.
4. Before changing models or delegating work, decide whether the new recipient should see earlier context.

## Know what stays on disk

[Diagnose mode](diagnose-mode.md) is off by default. When active it can record technical events across projects under your operator home. Logs and saved support reports are private plaintext files. Remove reports separately from logs and history.

- **Provider credentials** use the OS keychain. Headless jobs may use environment credentials. Remove the local credential and revoke exposed keys with the provider.
- **History** in `~/.relavium/history.db` uses file permissions and is unencrypted. Messages, tool results and run records may contain private material.
- **Notes** live under `~/.relavium/notes-v1/`. Inspect project and global entries separately.
- **Exports** and copied transcripts can include private text. Review files before committing them, uploading a CI artifact or sharing a screenshot.
- **Chat names** can include your first task. Hidden older labels can still exist on disk. [Renaming](../chat/sessions.md) leaves earlier files and export names intact. Model suggestions require separate permission. **Deleted chats** is reversible and frees no disk space. Restore chats there, separately from project archives.

Use `/settings maintenance` on Home to hide individual or multiple [workflow runs](../workflows/runs.md) and [agent summaries](../agents/delegation.md). Hiding a run leaves its workflow file intact and frees no disk space. Each chat retains its newest 32 summaries including removed ones.

## Archive and restore

From Home open `/settings maintenance` and choose **Archive local history**. Review the current project's settled records before confirming. This hides them from History and Resume and leaves them on disk. It frees no space. **Restore archived history** reverses that choice. Close other Relavium processes using the database if required, then review a fresh preview.

A preference reset, `/clear` and uninstalling the program are separate from deleting records. See [maintenance](../../../reference/cli/settings.md) and [history storage](../../../decisions/0050-cli-history-db-at-rest-posture.md).

## From the shell

Use `relavium --config PATH` to select a different user configuration file. Project settings can still apply. Passing an existing absolute directory to `relavium --allow-fs-root DIRECTORY` can extend file access for that invocation. Choose the smallest directory needed. The workflow `run` command refuses this option.

For leftover temporary media from earlier versions, read `relavium media prune-temporaries --help`. Stop all old processes that produce these files before considering deletion. This operation does not clear chat history.
