# [![Relavium — Local-first AI agent platform. Many models. One team.](assets/readme/cover.jpg)](https://relavium.ai/)

<p align="center">
  <a href="https://relavium.ai/#playground"><strong>Playground</strong></a> &nbsp;·&nbsp;
  <a href="#get-started"><strong>Get&nbsp;started</strong></a> &nbsp;·&nbsp;
  <a href="https://catalog.relavium.ai/catalog/">Catalog</a> &nbsp;·&nbsp;
  <a href="docs/usermanuals/en/README.md">User guide</a> &nbsp;·&nbsp;
  <a href="docs/usermanuals/tr/README.md">Türkçe</a> &nbsp;·&nbsp;
  <a href="docs/">Docs</a>
</p>

**Relavium** brings a team of AI agents to your terminal. Give each agent its own model
and tools, then turn a chat into a YAML workflow you can review in Git and run locally or in CI.

## A team for release notes

<p align="center">
  <a href="https://relavium.ai/#playground"><img src="assets/readme/team.jpg" width="100%" alt="A Scout with binoculars passes the work to a Writer with a notebook, then a Reviewer with a magnifying glass."></a>
</p>

In the [playground](https://relavium.ai/#playground), three agents work on the same release.

- **Scout** uses Claude to read two merged pull requests through MCP. One adds CSV export.
  The other keeps column filters after a refresh.
- **Writer** drafts the notes with a local Qwen model. One sentence reads “CSV exports are faster.”
- **Reviewer** uses GPT to check both changes. Neither mentions speed, so it removes “faster”
  and sends you the draft for approval.

Try swapping models and inspect the generated YAML. The demo uses scripted responses.
It makes no model calls and publishes nothing.

## Get started

**Check your version first.** This guide covers **0.2.0**. If the
[npm package](https://www.npmjs.com/package/relavium) still reports **0.1.1**,
[build from source](#build-from-source) to try the candidate with interactive Home.
Both versions can run the file example below.

**Upgrading from 0.1.x?** Finish or cancel running workflows, close the older CLI
and privately back up your operator directory (normally `~/.relavium`).
The new CLI can mark an older process's active run as crashed.
Review the [upgrade notes](apps/cli/CHANGELOG.md#before-upgrading-from-01x).
The minimum Node.js version rises from 20.12 to **22** for the installed CLI.

To install the published version, run these commands in your shell.

```bash
node --version
npm install -g relavium
relavium --version
```

### Run without an API key

**In Home (0.2.0)**, run `relavium` in an interactive terminal at least
80 columns wide and 24 rows high. If setup opens, choose
[Try a sample workflow](docs/reference/cli/home.md#try-a-sample-workflow).
If you land on Home, open `/workflows`. Press `s` if the project has no
valid workflows. Otherwise, run the shell example below in a new terminal.

In the sample, review Ada and 3. Once **Run sample** is ready, press `Ctrl+Y`.
Look for `Hello, Ada!` and `Count = 6`. Choose **Change inputs** and try 5
for a count of 10.
The sample uses no network and saves no run. Choose **Back to Home** when done.
Use `/exit` on Home to return to your shell.

**From the shell (both versions)**, save [hello.relavium.yaml](site/hello.relavium.yaml)
in an empty folder. Running the file performs the same calculation and saves a run
you can inspect later.

<details>
<summary>View and copy the YAML</summary>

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

</details>

Run it from that folder in Bash or Zsh, or [copy the one-line command](https://relavium.ai/#install).

```bash
relavium run ./hello.relavium.yaml \
  --input who=Ada \
  --input times=3 --json
```

The last JSON event should contain `"greeting":"Hello, Ada!"` and `"count":6`.
To inspect each step, replace `RUN_ID` in `relavium logs RUN_ID` with the full
`runId` from that event.

### Start a conversation

In **0.2.0**, open `relavium` in a practice folder. Use
`relavium --no-alt-screen` for [screen readers or terminal scrollback](docs/reference/cli/accessibility.md).
On Home, open `/providers` to [connect a provider](docs/runbooks/add-a-provider.md).
Review the destination and account before entering a key in the masked field.
Choose a model with `/models`, then type your message on Home. Your provider can
charge for requests.

<details>
<summary>Using 0.1.1?</summary>

For a fresh Anthropic connection, have your secret manager supply
`ANTHROPIC_API_KEY` in Bash or Zsh and turn off shell tracing. The CLI reads the
key from standard input and stores it in your OS keychain. Provider charges can apply.

```bash
relavium provider add anthropic
printf '%s\n' "$ANTHROPIC_API_KEY" | relavium provider set-key anthropic
relavium chat
```

</details>

Try giving the agent the same job as the team above.

> Draft a release note from these changes. We added CSV export and made column filters
> survive a refresh. Check every claim against those two facts.

In 0.2.0, `/details` shows tool calls and `/cost` shows recorded usage.
Type `/export` in chat to create a starter `.relavium.yaml` file.
**The export can include your conversation.** Review it for private content,
replace one-off details with inputs and check the agent references before
committing the file.

Leave chat with `/exit`. On Home, use `/resume` to find it again or `/exit`
to return to the shell. In the shell, list saved sessions and substitute the
full ID for `SESSION_ID`.

| Action | 0.2.0 | 0.1.1 |
|---|---|---|
| List | `relavium chat list` | `relavium chat-list` |
| Continue | `relavium chat resume SESSION_ID` | `relavium chat-resume SESSION_ID` |
| Export | `relavium chat export SESSION_ID` | `relavium chat-export SESSION_ID` |

[Chat tutorial](docs/tutorials/cli/start-a-chat-session.md) ·
[CLI reference](docs/reference/cli/commands.md) ·
[Workflow YAML](docs/reference/contracts/workflow-yaml-spec.md) ·
[Run in CI](docs/tutorials/cli/run-a-workflow-in-ci.md)

## What stays local?

The engine runs on your computer. You can use your own provider keys without a
Relavium account. Model requests go directly to the provider you select. Tools, including
those connected through the [Model Context Protocol](docs/reference/shared-core/mcp-integration.md)
(MCP), can send data to other services.

Workflows are ordinary files. The CLI keeps chat and run history in a
[local database](docs/decisions/0050-cli-history-db-at-rest-posture.md) with owner-only
permissions. Its contents are unencrypted and can include prompts and tool results.

## What's available?

| Release | What you can use |
| --- | --- |
| [0.2.0 candidate](docs/roadmap/current.md) | Interactive [Home](docs/reference/cli/home.md), model selection, [local model setup](docs/reference/cli/provider-and-model-management.md#local-server-wizard), approval cards for edits and workflow authoring in chat. |
| [0.1.1](apps/cli/CHANGELOG.md) | Resumable chat, workflow export, MCP tools, parallel agents, retries, checkpoints and human approvals. |
| [Planned](docs/roadmap/) | Desktop, VS Code, cloud execution and managed model access. |

## Build from source

Follow the [local setup guide](docs/runbooks/local-dev-setup.md) for the Node.js, pnpm
and Rust prerequisites. From the repository root, build the CLI and open Home.

```bash
pnpm install --frozen-lockfile
pnpm turbo run build --filter=relavium
node apps/cli/dist/index.js
```

Try the [sample](#run-without-an-api-key). To skip setup from sample review,
press `Esc` to return to the list, release the key, wait for `(wait)` to clear
and press `Esc` again. Reopen setup later with `/providers`.

In shell commands above, replace `relavium` with `node apps/cli/dist/index.js`
at the repository root. To run the build in another directory, use the
[Bash, Zsh or PowerShell shortcut](docs/usermanuals/en/getting-started/source.md#use-the-same-commands-as-the-guide).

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
