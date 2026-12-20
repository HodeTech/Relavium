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

Install the [CLI from npm](https://www.npmjs.com/package/relavium) with **Node.js 22+**.

```bash
npm install -g relavium
```

### Run without an API key

Save [hello.relavium.yaml](site/hello.relavium.yaml) in an empty folder. This example
greets someone by name and doubles a number, entirely on your machine.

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
To inspect each step, copy the `runId` from that event and use it in
`relavium logs <runId>`.

### Start a conversation

For a first chat with Anthropic, set `ANTHROPIC_API_KEY` in your shell. The CLI reads the
key from standard input and stores it in your OS keychain. Your provider may charge for
model calls.

```bash
relavium provider add anthropic
printf '%s\n' "$ANTHROPIC_API_KEY" |
  relavium provider set-key anthropic
relavium chat
```

In a development build, use `relavium chat --no-alt-screen` for screen readers or native terminal scrollback. Version 0.1.1 predates that flag.
The [inline view](docs/reference/cli/accessibility.md) keeps progress markers still
and announces each new question once.

Try giving the agent the same job as the team above.

> Draft a release note from these changes. We added CSV export and made column filters
> survive a refresh. Check every claim against those two facts.

After leaving chat, list saved sessions and copy the full session ID.
Use the commands for your installed version.

| Action | Published 0.1.1 | Development build |
|---|---|---|
| List | `relavium chat-list` | `relavium chat list` |
| Continue | `relavium chat-resume <sessionId>` | `relavium chat resume <sessionId>` |
| Export | `relavium chat-export <sessionId>` | `relavium chat export <sessionId>` |

The development build also has `/help` inside the current chat.

Type `/export` in chat to create a starter `.relavium.yaml` file. **The export includes
your conversation.** Review it for private content, replace one-off details with inputs,
and check the agent references before committing the file.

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
| [npm · 0.1.1](apps/cli/CHANGELOG.md) | Resumable chat, workflow export, MCP tools, parallel agents, retries, checkpoints and human approvals. |
| [Source build](docs/roadmap/current.md) | Preview 0.2.0 with the interactive [Home](docs/reference/cli/home.md), model selection, [local model setup](docs/reference/cli/provider-and-model-management.md#local-server-wizard) and workflow authoring in chat. |
| [Planned](docs/roadmap/) | Desktop, VS Code, cloud execution and managed model access. |

## Build from source

Follow the [local setup guide](docs/runbooks/local-dev-setup.md) for the Node.js, pnpm
and Rust prerequisites. From the repository root, build the CLI and open Home.

```bash
pnpm install --frozen-lockfile
pnpm turbo run build --filter=relavium
node apps/cli/dist/index.js
```

On a first launch of the development build, choose
[Try a sample workflow](docs/reference/cli/home.md#try-a-sample-workflow).
Review the inputs and press `Ctrl+Y` when **Run sample** is ready. Look for
`Hello, Ada!` and `6`. This uses the same example as the file above, without
a key or a saved run. From sample review, `Esc` returns to the list.
Release the key, wait for `(wait)` to disappear and press `Esc` again
on the setup list to explore Home.
Use `/providers` to connect later, or `/resume` then Tab to find conversations
in other folders.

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
