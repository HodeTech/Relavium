# Relavium website

This is a standalone static site for [relavium.ai](https://relavium.ai/). It has no build step, server-side components, API keys or analytics. From the repository root, preview it with

```sh
python3 -m http.server 4207 --bind 127.0.0.1 --directory site
```

Open [the preview](http://127.0.0.1:4207/). To deploy, serve `index.html`, `styles.css`, `script.js`, `workflow.js`, `hello.relavium.yaml` and the assets referenced by the page, including both font licenses. Keep their relative paths. HTTPS or localhost enables clipboard access. If access fails, the page selects the command for manual copying.

## How the examples work

- The opening scene automatically passes two pull requests from Claude Sonnet 5.5 to a local Qwen3.6 27B, then sends the draft to GPT-6.2 Sol for review. Pause the loop or select any illustration to inspect its handoff. The animation stops offscreen and respects reduced motion. “Try workflow” opens the same team in the playground.
- The playground uses three scripted examples in [workflow.js](workflow.js). Model selections change the displayed route and the downloadable workflow. The text responses are fixtures. Nothing goes to a model or MCP server, and no approval posts or publishes anything.
- The YAML generator uses an example MCP hostname and tool. Substitute a configured server and a tool it exposes, then check the selected model IDs. The local option assumes a compatible server registered as `ollama`. Only the Scout needs a tool-capable model.
- [hello.relavium.yaml](hello.relavium.yaml) is the keyless example from the [project quick start](../README.md#get-started). The command uses `--json` so the published CLI includes the result in the final event.
- Fonts are served locally under the SIL Open Font License. See [DM Sans](assets/dm-sans-license.txt) and [Fraunces](assets/fraunces-license.txt). The illustrations were generated for this site. The [shared mark](../assets/brand/README.md) supplies the browser and touch icons.

## Release checks

Check availability against the [CLI changelog](../apps/cli/CHANGELOG.md), [current roadmap](../docs/roadmap/current.md), [deployment models](../docs/deployment-models.md) and [local server guide](../docs/reference/cli/provider-and-model-management.md#local-server-wizard). Keep the desktop development status, local model setup in source builds and planned managed access distinct.

Check model IDs against the [Relavium snapshot](../packages/llm/src/catalog/snapshot.ts) and the [Anthropic](https://platform.claude.com/docs/en/about-claude/models/overview), [OpenAI](https://developers.openai.com/api/docs/models), [Google](https://ai.google.dev/gemini-api/docs/models) and [Ollama](https://ollama.com/library/qwen3.6) listings. Demo names and YAML IDs are examples. Each user needs a compatible CLI build and configured models.

From the repository root, check the browser scripts with

```sh
pnpm exec tsc --noEmit --allowJs --checkJs --strict --target es2022 --lib es2022,dom,dom.iterable --skipLibCheck site/workflow.js site/script.js
```

When editing the examples, check generated files with the engine’s `parseWorkflow` and `buildRunPlan`. See the [workflow contract](../docs/reference/contracts/workflow-yaml-spec.md) and [MCP integration guide](../docs/reference/shared-core/mcp-integration.md). Test the keyless workflow from the directory containing the downloaded file.

```sh
relavium run ./hello.relavium.yaml --input who=Ada --input times=3 --json
```
