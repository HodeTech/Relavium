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
3. Use Up or Down to select a pending decision. If an approval or review message is cut short, run `relavium gate list RUN_ID` in another terminal using the same local history. Replace `RUN_ID` with the run ID on the card. Match the node and, if several gates are pending, the gate ID. Read the full message before deciding.
4. Check that the same question is still selected. Once `(wait)` clears, Ctrl+Y approves and Ctrl+N rejects. Rejection can let the run continue. To leave the decision pending, press Esc to step back or Ctrl+C to return to Home.
5. If you approved, check the result for `approved`.

Only an input gate lets you page through a long message with PgUp and PgDn. Press Enter to edit one line of nonsecret text, up to 4,096 UTF-16 units. Wait and press Enter to submit. Paste alone never submits. Home saves `0042` as text. Shell `--input` parses JSON values. A changed or expired gate can clear the draft. Recheck the gate before answering.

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
