# [![Relavium — Local-first AI agent platform. Many models. One team.](assets/readme/cover.jpg)](https://relavium.ai/)

<p align="center">
  <a href="https://relavium.ai/#playground"><strong>Playground</strong></a> &nbsp;·&nbsp;
  <a href="#get-started"><strong>Get&nbsp;started</strong></a> &nbsp;·&nbsp;
  <a href="https://catalog.relavium.ai/catalog/">Catalog</a> &nbsp;·&nbsp;
  <a href="docs/usermanuals/en/README.md">User guide</a> &nbsp;·&nbsp;
  <a href="docs/usermanuals/tr/README.md">Türkçe</a> &nbsp;·&nbsp;
  <a href="docs/">Docs</a>
</p>

**Relavium** is a local-first AI agent platform for your terminal. Start a conversation
in a project folder, give different agents their own models and tools, and save a useful
process as a YAML workflow you can review in Git and run again.

## Get started

Install [Node.js](https://nodejs.org/) 22 or newer with npm. Review the
[installation guide](docs/usermanuals/en/getting-started/installation.md)
before running the installer for your account.

**macOS or Linux**

```bash
(set -o pipefail && curl -fsS https://relavium.ai/install.sh | bash)
```

**Windows PowerShell**

```powershell
irm https://relavium.ai/install.ps1 | iex
```

**Windows Command Prompt (CMD)**

```cmd
powershell -NoProfile -c "irm https://relavium.ai/install.ps1 | iex"
```

You can also [build from source](#build-from-source). The [self-contained installer](docs/reference/cli/native-distribution.md) is in private testing. The commands above install the published npm package.

Check `relavium --version`, go to your project folder and open Home.

```bash
relavium
```

**Home** is your starting point. Type a request to start a chat, press `/` to see
commands, or press `↓` at an empty prompt to pick up a chat, a run or a decision
in this folder.

Use a terminal at least 80 columns wide and 24 rows high.
For a screen reader or native scrollback, start with
[`relavium --no-alt-screen`](docs/reference/cli/accessibility.md).

### Run without an API key

1. In **Get started**, choose **Try a sample workflow**. If Home opened directly,
   type `/workflows` and press `s` when **Try sample** appears. If the project
   already has a runnable workflow, open Relavium in an empty folder for this demo.
2. Review `Ada` and `3`. When **Run sample** unlocks, press `Ctrl+Y`.
   You should see **Hello, Ada!** and **Count = 6**.
3. Choose **Change inputs** and press Enter to keep `Ada`. In **Number · times**,
   replace `3` with `5` and press Enter. Confirm with `Ctrl+Y` when ready.
   Look for **Count = 10**, then choose **Back to Home**.

The sample runs locally without a model and leaves no saved run.
To keep a workflow and inspect its history, try
[creating your first workflow](docs/usermanuals/en/getting-started/first-run.md)
with `/create` on Home.

### Start a conversation

On Home, use `/providers` to [connect a provider](docs/runbooks/add-a-provider.md)
or [choose a local server](docs/reference/cli/provider-and-model-management.md#local-server-wizard).
Review the destination before entering a key in the masked field.
Choose a model with `/models`, then type a request directly on Home.

> Draft a two-sentence release note. We added CSV export and made column filters
> survive a refresh. Check every claim against those two facts.

In chat, use `/details` to inspect tool calls and `/cost` to review usage.
Type `/exit` to return to Home. Use `/resume` to reopen the conversation.

### Turn a chat into a workflow

Use [`/export` in chat](docs/usermanuals/en/agents/authoring.md) to create a
starter `.relavium.yaml` file. Review the destination and any overwrite.
Press `Ctrl+Y` to save. **The export can include your conversation.** Check
it for private content, replace one-off details with inputs and review the
agent references before committing the file. On Home, use `/workflows` to
browse the project or `/run` to choose a workflow and review its inputs.

[Home guide](docs/usermanuals/en/getting-started/home.md) ·
[Chat tutorial](docs/tutorials/cli/start-a-chat-session.md) ·
[CLI reference](docs/reference/cli/commands.md) ·
[Workflow YAML](docs/reference/contracts/workflow-yaml-spec.md)

## A team for release notes

<p align="center">
  <a href="https://relavium.ai/#playground"><img src="assets/readme/team.jpg" width="100%" alt="A Scout with binoculars passes the work to a Writer with a notebook, then a Reviewer with a magnifying glass."></a>
</p>

In the [playground](https://relavium.ai/#playground), three agents work on the same release.

- **Scout** uses Claude to read two merged pull requests through MCP. One adds CSV export.
  The other keeps column filters after a refresh.
- **Writer** drafts the notes with a local Qwen model. Its draft claims CSV exports are faster.
- **Reviewer** uses GPT to check both changes. Neither mentions speed, so it removes “faster”
  and sends you the draft for approval.

Try swapping models and inspect the generated YAML. The demo uses scripted responses.
It makes no model calls and publishes nothing.

<details>
<summary>Run the greeting example from a script or CI</summary>

Save [hello.relavium.yaml](site/hello.relavium.yaml) in a practice folder.
You can also copy the file below.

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

In a terminal, run the following command from that folder.

```bash
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json
```

The final JSON event includes `"greeting":"Hello, Ada!"` and `"count":6`.
Use the full `runId` from that event in `relavium logs RUN_ID`.
For automation, see [Run a workflow in CI](docs/tutorials/cli/run-a-workflow-in-ci.md).

</details>

## What stays local?

Relavium runs the engine on your computer. It keeps provider keys in your OS
keychain and stores chat and run history in an
[unencrypted local database](docs/decisions/0050-cli-history-db-at-rest-posture.md)
that can include prompts and tool results. Keep secrets out of messages and files
you share.

Your selected model provider receives requests and may charge for them.
Tools, including [MCP integrations](docs/reference/shared-core/mcp-integration.md),
can contact other services. Review the requested action and destination before
approving a tool call.

## Build from source

Install Git, Node.js 24, pnpm 9.12.3 and the Rust toolchain described in the
[local setup guide](docs/runbooks/local-dev-setup.md). If you already have
the repository, start at `pnpm install` in its root.

```bash
git clone https://github.com/HodeTech/Relavium.git
cd Relavium
pnpm install --frozen-lockfile
pnpm turbo run build --filter=relavium
```

If you already use Relavium, finish active runs, close the CLI and
[back up your data](docs/usermanuals/en/getting-started/installation.md)
before opening this build. It can upgrade your local history in place.

In Bash or Zsh, define a shortcut for this terminal. It keeps pointing to the
build when you change folders. [PowerShell instructions](docs/usermanuals/en/getting-started/source.md#use-the-same-commands-as-the-guide)
are also available.

```bash
export RELAVIUM_CLI="$PWD/apps/cli/dist/index.js"
relavium() { node "$RELAVIUM_CLI" "$@"; }
mkdir -p ../relavium-lab
cd ../relavium-lab
relavium
```

Try the [sample](#run-without-an-api-key) or start a chat. To return to your
terminal, type `/exit` on Home.

The [CLI](apps/cli/) runs chat sessions and workflows through one
[TypeScript engine](packages/core/). It uses [shared schemas](packages/shared/),
[model adapters](packages/llm/), [MCP connections](packages/mcp/),
[authoring checks](packages/authoring/) and [local storage](packages/db/).

[Repository map](docs/project-structure.md) ·
[Architecture](docs/architecture/) ·
[Decisions](docs/decisions/) ·
[Development guide](CLAUDE.md) ·
[CI](https://github.com/HodeTech/Relavium/actions/workflows/ci.yml)

## License

© 2026 [HodeTech](https://github.com/HodeTech). All rights reserved.
Relavium is proprietary software. See the [license](LICENSE) for terms of use.
