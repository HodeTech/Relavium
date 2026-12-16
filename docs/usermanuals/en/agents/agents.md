# Build a reusable agent

An agent combines a role, a provider, a model and optional tools. Start with a text-only editor. You can exercise the entire example locally with a recorded answer before enabling live calls.

## Create an agent on Home

1. [Connect a provider](../providers/providers.md). On Home check the exact ID of a model you can use in `/models`. Without a connected account, start with the file and recorded response below.
2. Type `/create` on Home. Choose **Guided agent or workflow**, then **Agent (.agent.yaml)**. Enter `Release editor` for **Name**. Choose a matching **Provider** and enter the exact **Model id**.
3. For **System prompt** enter “Write one sentence of release notes using only the facts provided.” This task needs no file access. Leave **Tools** empty and press Enter.
4. Use **Inspect YAML** to check the generated ID, provider, model and instructions. Choose **Back to review**. Review the destination, select **Save to project** and confirm the file to write.
5. On Home open `/agents`. Select the ID and press Enter for details. Press `c` to start chatting. Check the active agent with `/agent`. Send “We added CSV export.” The answer should use only this fact. A live call can cost money.

For a ready-made editor, choose **Text reviewer agent** when offered in `/create`. To try the file-based method below check that the same ID is not already in use before importing.

## Define the editor in a file

Save `editor.agent.yaml` in the practice folder. Use a short unique ID. The model ID is an example for replay. Check live availability in [Models](../providers/models.md).

```yaml
id: editor
name: Release editor
provider: anthropic
model: claude-sonnet-4-6
system_prompt: Write one release note using only the facts provided.
tools: []
```

The task needs no files or commands, so `tools` is empty. A focused system prompt defines the evidence the editor may use.

## Add it from Home

In a fresh folder use `/init` on Home to create the project directories first. Open `/import`. Enter `./editor.agent.yaml` and review the ID, model and destination. Save with Ctrl+Y. Select `editor` in `/agents` and press Enter to inspect it.

## Try the chat

After verifying access to the model and account, press `c` on the agent detail. Check `/agent` and send “We added CSV export.” Verify the reply sticks to that fact. A live request may cost money. Before adding tools, review [permissions](../chat/permissions.md). See the [agent YAML reference](../../../reference/contracts/agent-yaml-spec.md) for valid fields.

## From the shell

To open the interactive wizard from the shell use `relavium create`. For a keyless test with the file above, save the following [fixture](../../../reference/cli/agent-run-fixture.md) as `reply.json`. It supplies the model's answer to the CLI.

```json
{
  "schema_version": "2.0",
  "provider": "anthropic",
  "calls": [[
    {"type":"text_delta","text":"You can now export CSV files."},
    {"type":"stop","stopReason":"stop","usage":{"kind":"complete","usage":{"inputTokens":8,"outputTokens":7}}}
  ]]
}
```

Skip the first command if you imported from Home.

```bash
relavium import ./editor.agent.yaml
relavium list --agents
printf '%s\n' 'We added CSV export.' | relavium agent run editor --fixture ./reply.json
```

Expect `You can now export CSV files.` This verifies loading, the ID and response handling. Change the prompt and the recorded answer stays the same. The fixture cannot tell you how well a live model follows instructions.

For a live conversation use `relavium chat --agent editor`.
