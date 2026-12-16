# Write a multi-agent workflow

A workflow connects nodes with directed edges. For release notes, give the writer the facts and the reviewer both the facts and the draft. That way the second agent has evidence it can check independently.

## Save the definition

Save `release-note.relavium.yaml`. The two agents are defined inside this file. The model IDs are examples. Choose [available models and providers](../providers/models.md) for both roles before running. Each agent may use a different model.

```yaml
schema_version: '1.0'
workflow:
  id: release-note
  name: Release note
  inputs:
    - { name: changes, type: string }
  agents:
    - id: writer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Write one sentence using only supplied facts.
      tools: []
    - id: reviewer
      provider: anthropic
      model: claude-sonnet-4-6
      system_prompt: Remove unsupported claims. Return the corrected note.
      tools: []
  nodes:
    - { id: start, type: input }
    - id: draft
      type: agent
      agent_ref: writer
      prompt_template: 'Changes: {{inputs.changes}}'
    - id: check
      type: agent
      agent_ref: reviewer
      prompt_template: |
        Facts: {{inputs.changes}}
        Draft: {{run.outputs["draft"] | json}}
    - { id: out, type: output }
  edges:
    - { from: start, to: draft }
    - { from: draft, to: check }
    - { from: check, to: out }
```

## Follow the data

The input node starts the graph. `agent_ref` points to the corresponding agent ID. The reviewer can use the draft because the edges order it after `draft`. The template inserts the original input and the JSON representation of the earlier result. The output node receives the reviewer's result.

For your first modification, change the writer's length requirement. Keep the IDs and dependencies intact. A misspelled field, missing reference or cycle can stop validation. Compare against the [workflow YAML reference](../../../reference/contracts/workflow-yaml-spec.md).

## Run from Home

In Home open `/import`, enter `./release-note.relavium.yaml` and approve the destination. Use `/run` and select **Release note**. For `changes` enter `CSV export and persistent filters`. Review before starting with Ctrl+Y. The workflow contacts the configured providers and can incur charges. For a model-free exercise use [parallel transforms](parallel.md).

Read the final output. Does it mention both changes without inventing a speed increase? Use `/workflows` then `h` to locate the first step that introduced a mistake. A successful run proves the steps completed. Review factual accuracy separately. Add [an approval gate](approvals.md) before relying on a draft.

## From the shell

```bash
relavium run ./release-note.relavium.yaml --input 'changes=CSV export and persistent filters' --json
```
