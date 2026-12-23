# Your first workflow

Try a calculation on this device without a model, API key or MCP server. You can change the inputs, then save a different workflow to check history.

## Start in Home without writing YAML

1. Type `relavium` in the [practice folder](installation.md). If setup opens, choose **Try a sample workflow**. If you land on Home, open `/workflows`. Press `s` if there are no valid workflows. If you already have a valid workflow, run the file example below in a new terminal instead. With no active connection, the sample is also available in `/providers`.
2. Review `who` and `times`. With Ada and 3, wait for the prompt to unlock, then press Ctrl+Y. Look for `Hello, Ada!` and a count of 6. Choose **Change inputs** and try 5 for a count of 10.
3. Choose **Back to Home** on the results screen or press Esc to go back. Before the sample starts, Esc or Ctrl+N cancels the confirmation. The sample uses no network, creates no project file, chat or run record and leaves setup unchanged.

## Save a workflow to check history

1. From Home type `/create` and use the arrows and Enter to choose **First workflow**.
2. Choose **Inspect YAML** and use **Next page** to look through the definition. Three steps carry the `text` input into a `message` field. Choose **Back to review**.
3. Select **Save to project**. Check the path `.relavium/workflows/first-workflow.relavium.yaml`. When the wait indicator clears, press Ctrl+Y to save. This creates missing project directories.
4. Select **Run workflow** on the saved screen. If you closed the popup, choose **First workflow** in `/run` on Home. Type `Hello` for `text` and press Enter. Review the summary and press Ctrl+Y to start.
5. On Home press Down at the empty prompt. Under **Runs** select `first-workflow` and press Enter. In **History**, move to the `output` row under **Nodes** and press Enter. Under **Output** check that `message` says `Hello`. Use Esc to return to Home and `/run` to try another input.

## Save a second example

In your [practice folder](installation.md), save [hello.relavium.yaml](../../../../site/hello.relavium.yaml) or copy this text into a file with that exact name. Keep the indentation and the final `.yaml` extension.

```yaml
schema_version: '1.0'
workflow:
  id: hello-pipeline
  name: Hello pipeline
  inputs:
    - { name: who, type: string, required: true }
    - { name: times, type: number, required: true, validation: { min: -999999, max: 999999 } }
  nodes:
    - { id: start, type: input }
    - {
        id: greet,
        type: transform,
        transform: "({ greeting: 'Hello, ' + (inputs.who.trim() || 'world') + '!', count: inputs.times * 2 })",
      }
    - { id: out, type: output }
  edges:
    - { from: start, to: greet }
    - { from: greet, to: out }
```

## Run it from Home

1. Return to Home. If this is a new project, use `/init` to inspect the new project directories and Ctrl+Y to create them.
2. Type `/import` and enter `./hello.relavium.yaml` when asked for the path. Check that the ID is `hello-pipeline` and save the copy with Ctrl+Y. Skip this step if already imported.
3. Type `/run`. Choose **Hello pipeline**. Enter `Ada` for `who` and `3` for `times`. Check the summary and press Ctrl+Y to start.

## Check your result

In history open the `hello-pipeline` run, then its `out` node. Look for `Hello, Ada!` and `6` in the output. The transform uses the name as text and doubles the number. Select the workflow in `/workflows` and press `r` to try again. Change `times` to `5` for a result of `10`. Entering `three` should be refused in the numeric field.

In `/workflows` press `h` for history. Select the run and inspect `start`, `greet` and `out`. Next, try adding [human approval](../workflows/approvals.md).

## From the shell

You can run the file directly without importing it. Look for `outputs.out` in `run:completed`. Replace `RUN_ID` with the full `runId` from that line.

Supply both inputs. Use a number from -999999 to 999999 for `times`. An explicit blank name (`who=`) on the command line gives `Hello, world!`. A value of `times=0` gives a count of `0`.

```bash
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json
relavium logs RUN_ID
relavium list --runs
```
