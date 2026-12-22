# Projects and files

A project catalog lets you use an ID instead of a file path. Start in the folder where you saved [hello.relavium.yaml](../getting-started/first-run.md). Keep the project separate from your home directory.

## Create and populate a project

From Home use `/init`, check the directories and press Ctrl+Y to create them. Open `/import` and enter `./hello.relavium.yaml`. Check the destination and confirm. Skip import if it already exists. In `/workflows` use Enter for details, `r` to run or `x` to export. Open `/agents` for agents.

`init` creates `.relavium/`, `.relavium/workflows/` and `.relavium/agents/`. Inside an existing project it reports the existing root. It does not repair missing subdirectories. `import` validates and saves a copy using the ID inside the file. You should see `hello-pipeline` in the list.

Edit `.relavium/workflows/hello-pipeline.relavium.yaml` to change the copy used by ID. Editing the original changes only a run by that path. Invalid entries have a reason and are omitted from the run picker.

## Share a definition

Keep IDs unique across both catalogs. A same-kind replacement with `--force` can overwrite your work. Choose a fresh ID or back up first. A cross-kind collision needs a different ID.

Export reserializes the definition. Comments can disappear and literal credentials or private text can survive. Inspect the copy, tool grants, model routes and external references before sharing. Importing a file is separate from authorizing its execution.

## Keep settings separate

User preferences live in `~/.relavium/config.toml`. A project can have `.relavium/workspace.toml` and `.relavium/project.toml`. Some settings belong only to the operator. Check `/settings install` and the [configuration reference](../../../reference/contracts/config-spec.md) before editing. Keep credentials out of these files.

## From the shell

For a fresh project you can also use these commands.

```bash
relavium init
relavium import ./hello.relavium.yaml
relavium list
relavium run hello-pipeline --input who=Ada --input times=3 --json
relavium export hello-pipeline --out ./copy.relavium.yaml
```

`relavium list --agents` lists the agents.
