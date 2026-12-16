# Pause for human approval

A human gate is a checkpoint in a workflow. The following exercise records a decision about a note. It makes no model request and publishes nothing.

## Save an approval step

Save `review.relavium.yaml` in your practice folder.

```yaml
schema_version: '1.0'
workflow:
  id: review-note
  name: Review a release note
  inputs:
    - { name: note, type: string }
  nodes:
    - { id: start, type: input }
    - id: review
      type: human_gate
      gate_type: approval
      message_template: 'Approve this note? {{inputs.note}}'
    - { id: result, type: output }
  edges:
    - { from: start, to: review }
    - { from: review, to: result }
```

## Answer from Home

1. In `/import` enter `./review.relavium.yaml` and confirm the copy. Open `/run` and choose **Review a release note**. Enter `CSV export` for `note` and confirm the launch.
2. When paused, press Enter in the run view. If you returned to Home, press Down and open the row in **Attention required** with Enter.
3. Read the workflow, node and full message. Ctrl+Y approves and Ctrl+N rejects. Esc leaves the gate pending. Some workflows route on rejection, so rejecting can still continue execution.
4. If you approved, check the result for `approved`.

## From the shell

To find a pending decision, follow these steps.

Run the commands separately in a shell. The first exits with code `3` on purpose. Scripts using automatic exit on error must handle it.

```bash
relavium run ./review.relavium.yaml --input 'note=CSV export' --json
relavium gate list --json
```

Find `human_gate:paused`, check the text and copy both `runId` and `gateId`. The later `run:paused` records the suspension. In an interactive run without `--json` you can answer inline. Home also surfaces pending decisions for this directory.

**Resolve exactly one gate**

Use the same local history. Replace both identifiers. Only approve after checking the displayed request.

```bash
relavium gate RUN_ID --gate GATE_ID --approve --json
```

Expect `run:completed` with `decision` equal to `approved` in the result. To practice rejection, start a new run and use its new IDs with `--reject --comment "Needs evidence"` in place of `--approve`. If several gates are pending, specify which one. Keep the gate ID even on retries so a later question cannot be answered accidentally.

For an input gate, use `--input` with nonsecret data. For an allowance, follow [budget recovery](../providers/costs.md). See [gate commands](../../../reference/cli/commands.md).
