# Scripts and CI

First inspect the workflow from `/workflows` on Home and run it with sample data. For unattended jobs use explicit commands. A CI runner needs the intended CLI build, workflow files and any referenced agents.

## Capture structured results

Run this Bash script in the [first example](../getting-started/first-run.md) folder. Use a fresh output path on each run. `--json` writes newline-delimited JSON to stdout. Keep stderr separate. Parse each line as a record.

```bash
result=0
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json > events.ndjson || result=$?
case "$result" in
  0) tail -n 1 events.ndjson ;;
  3) relavium status --json >&2; exit 3 ;;
  *) exit "$result" ;;
esac
```

On success check the terminal event and expected values. On pause preserve the local history and IDs so an operator can [resume the gate](../workflows/approvals.md) from the same environment. A new ephemeral runner with only the event file will lack the database.

## Choose a single-turn command

The first example can contact a provider and stores a resumable chat. The second uses the [editor and fixture](../agents/agents.md) and does not save a chat transcript. In `-p` a leading slash, `@` or `!` is literal text.

```bash
printf '%s\n' 'Summarize this fact: CSV export is available.' | relavium chat -p -
printf '%s\n' 'We added CSV export.' | relavium agent run editor --fixture ./reply.json
```

## Protect inputs and handle failures

When [Diagnose mode](diagnose-mode.md) is active, new commands under the same operator home can write private local records, including commands started by a script. Check the scope before sharing a machine. Stop recording in Settings when finished.

Use secret injection for supported provider environment variables such as `RELAVIUM_ANTHROPIC_API_KEY`. For declared workflow secret inputs, pipe `name=value` lines to `run --secret-inputs-stdin`. Resume uses `--secret-stdin`. Never place secret values in arguments, gate responses or uploaded logs.

A local MCP process may need a reviewed digest via `--allow-mcp-stdio` for this invocation. Stop if the digest changes unexpectedly. Handle errors before retries. Exit `2` indicates an invalid invocation, `3` a pause and `4` a chat session ending. For `5` through `9` inspect [recovery guidance](troubleshooting.md). See the [machine output contract](../../../reference/cli/commands.md).
