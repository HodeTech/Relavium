# Run a workflow in CI

Use the [Hello pipeline](../../../site/hello.relavium.yaml) for your first
automated run. It transforms two inputs locally, without a model, credentials
or human approval. You can check the exact answer on every push.

## Prepare the workflow

Use the [development build](../../runbooks/local-dev-setup.md#3-run-a-surface)
or an installed CLI that supports `run --json`. In a Relavium checkout,
start at the repository root. In another project, save the linked file as
`hello.relavium.yaml` and substitute that path in both commands below.
Commit the workflow with your CI configuration.

The examples use Bash, `relavium` on the path and `jq`. For a source
build, replace `relavium` with `node apps/cli/dist/index.js`.

## Check a local run

```bash
relavium run ./site/hello.relavium.yaml --input who=Ada --input times=3 --json
```

Standard output contains one JSON event per line. Look for `run:completed`
with `outputs.out.greeting` equal to `Hello, Ada!` and `outputs.out.count`
equal to `6`. The workflow doubles `times`. Try `--input times=bad` to see
an invalid invocation. The command returns 2 and writes the diagnostic to
standard error.

## Add the check to CI

In a GitHub Actions job triggered on push, check out the repository and
prepare your pinned CLI and `jq`. Add this step after setup.

```yaml
- name: Verify the local workflow
  shell: bash
  run: |
    set -euo pipefail
    relavium run ./site/hello.relavium.yaml --input who=Ada --input times=3 --json |
      jq -e 'select(.type == "run:completed") | (.outputs.out.greeting == "Hello, Ada!" and .outputs.out.count == 6)'
```

With `pipefail`, a CLI failure fails the step even if the parser succeeds.
The `-e` option also fails the check on a false result or no matching event.
Read the [output contract](../../reference/cli/commands.md#the---json-machine-output-contract)
before collecting run logs. Workflow inputs and outputs can contain private data.

## Adapt the check to your workflow

> The recovery commands below use the development build. In the published
> CLI 0.1.1, `status` takes no run ID and `gate` lacks `--secret-stdin`.
> Use the development build for resuming runs with secret inputs.

- **Models.** Supply only the credentials needed by the reviewed workflow.
  For example, bind a protected CI secret to `RELAVIUM_ANTHROPIC_API_KEY`
  on the trusted run step when its agent requires that provider. Keep keys
  out of YAML values, command arguments and logs. A missing required
  primary key for an inline agent can fail before launch. A conditional
  provider can fail later. See [provider setup](../../runbooks/add-a-provider-key.md).
- **Human decisions.** Use an approval-free path for unattended checks.
  A run parked for input in CI can exit with code 3. Preserve access to
  the same local history. Inspect `relavium status <runId>` and
  `relavium gate list`, then use the [gate command](../../reference/cli/commands.md#relavium-gate)
  to resolve the decision. Pin the gate ID on retries. Re-supply secret
  inputs through `--secret-stdin` when required. An ephemeral runner can
  lose the history needed to resume.
- **Outcomes.** Treat success, failure, invalid invocation and a parked
  run separately. See [exit codes](../../reference/cli/commands.md#exit-codes)
  and the [workflow schema](../../reference/contracts/workflow-yaml-spec.md).

For future surfaces, see the [desktop design walkthrough](../desktop/build-your-first-workflow.md)
and the [planned VS Code flow](../vscode/trigger-from-vscode.md).
