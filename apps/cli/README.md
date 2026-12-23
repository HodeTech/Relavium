# relavium

![Node](https://img.shields.io/badge/node-%E2%89%A5%2022-339933?logo=nodedotjs&logoColor=white)
![Local-first](https://img.shields.io/badge/local--first-BYOK-0aa)
![License](https://img.shields.io/badge/license-proprietary-555)

> **Start as an agent. Ship the workflow. Own every run.**

`relavium` is the command-line surface of **[Relavium](https://github.com/HodeTech/Relavium)** — a
local-first, multi-model AI agent platform from **[HodeTech](https://github.com/HodeTech)**. Begin in a
conversational **agent session** in your terminal, graduate it into a git-committable, multi-agent
`.relavium.yaml` **workflow**, and run it anywhere — on a pure-TypeScript engine designed for the
planned desktop and VS Code surfaces. Every step is debuggable, every token and dollar tracked, and
nothing leaves your machine unless you choose it.

## Install

```bash
npm install -g relavium
```

Requires **Node.js ≥ 22** (supported lines: 22 and 24). The package is an
engine-inlined bundle with native SQLite/keychain dependencies. SQLite can fall
back to a local native build when its install-time prebuild is unavailable.
The v0.2.0 development bundle includes its filesystem metadata adapter as verified
precompiled assets; it adds no installed-user compiler or runtime download. See
[packaging](../../docs/reference/cli/packaging.md) and the
[source build runbook](../../docs/runbooks/local-dev-setup.md).

## Quick start

npm still serves **0.1.1**. The steps below describe a **source build**. Home,
editing, approvals, conversational authoring, provider management and local MCP
are on `main` through PR #106. [PR #107](../../docs/roadmap/phases/mvp-7/implementation-log.md#pr-107-merge-checkpoint-2026-12-15)
added Web research and supported network MCP profiles to the standard
interactive build on `main` for maintainer validation.
[Production qualification and the v0.2.0 release](../../docs/roadmap/current.md)
remain open.

```bash
# 1 · Open Home. The development build offers Try a sample workflow on first launch.
relavium
#     Review Ada and 3, then use Ctrl+Y to run the example locally.
#     /providers manages connections and reviews eligible environment keys.

# 2 · Type a message on Home to start a chat.
#     /resume finds saved conversations. Tab searches other folders.
#     /init previews optional project setup. /create starts a definition.
#     /export in a chat saves a scaffold in .relavium/workflows/.

# 3 · Own every run — execute the workflow, streaming live (or --json for CI)
relavium run ./my-workflow.relavium.yaml --input file=./src/index.ts
relavium run ./my-workflow.relavium.yaml --json
```

Prefer authoring directly? `relavium create` scaffolds an agent or a minimal single-agent workflow from
an interactive wizard.

`relavium chat` opens the standalone chat. For scripting, provider keys resolve
from the OS keychain, `RELAVIUM_*`, then an eligible standard environment variable.
Standard variables are excluded for custom provider endpoints. The
[credential-source contract](../../docs/reference/contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2)
defines the four supported names and interactive consent.

In a new built-in conversation, ask the agent to read/search the project and then
to edit a file: in the default `ask` mode the edit's diff appears on an approval card before it is applied (`/mode accept-edits` applies workspace file edits without asking). `/details`
inspects live tool calls. Bare `/mode` opens one list: `Enter` uses a mode in this
chat at once and `[s]` saves it as the startup default, behind a confirmation. Existing saved sessions keep their frozen tool grants; start a
new built-in conversation to gain the new editing tools and `run_command`. Every
command the agent (or a `!` line) wants to run is shown on an approval card, as one
quoted line with its arguments, where it stands and where it runs. Only an answer
you gave for this session (*Allow this session* for that exact command, or *Allow this
kind* for tests, lint and builds, which a file edit pauses) removes the card; the
repository's own allowlist removes none. The card offers once or this session, and
`/permissions` lists and withdraws what this session approved. Commands an older
version let you remember no longer have any effect: `relavium permissions list` shows
them and `relavium permissions revoke --all` deletes them. The
[chat contract](../../docs/reference/cli/chat-session.md) owns mode, review and
resume behavior; [command permissions](../../docs/reference/cli/command-permissions.md)
owns the card and the grants.

## Why relavium

- **One engine, every surface.** The CLI uses the same engine on your laptop and in CI.
  Desktop and VS Code support are planned.
- **A chat-to-workflow continuum.** Sessions are persistent and resumable; one command — `/export` —
  turns a proven conversation into a reviewed, committed workflow.
- **Multi-model with fallback chains.** Route across Anthropic, OpenAI / DeepSeek, and Gemini behind one
  seam; a run survives a provider outage by failing over (`[claude → gpt-4o → gemini]`).
- **Local-first, keys in your OS keychain.** BYOK, no account, no telemetry — keys never touch a file, a
  log, an argv, or `--json` output.
- **Live _and_ scriptable.** A rich streaming TUI on a TTY; a stable NDJSON `RunEvent` stream with
  deterministic exit codes under `--json` for CI.
- **Extensible and multimodal.** Agents consume external **MCP** tools (stdio + `http` / `sse` /
  `websocket`, behind an SSRF floor), and workflows generate image / audio / video **output** through the
  same engine (media input via `read_media` is a tracked follow-up).

## Commands

### Agent sessions

| Command                                       | Purpose                                                     |
| --------------------------------------------- | ----------------------------------------------------------- |
| `relavium chat [--agent <ref>]`               | Start an interactive multi-turn agent session (the REPL).   |
| `relavium chat resume [sessionId]`            | Restore a saved conversation; omit the id on a TTY for the searchable picker. |
| `relavium chat --continue`                   | Continue this directory's latest session. |
| `relavium chat list`                          | List past sessions (id, agent, last activity).              |
| `relavium chat export <sessionId>`            | Export a session to a `.relavium.yaml` workflow scaffold.   |
| `relavium agent run <agent> [--fixture <p>]`  | Run a single agent one-shot (prompt on **stdin**); `--fixture` replays a cassette (offline, CI-ready). |

The existing `chat-resume`, `chat-list` and `chat-export` shell aliases remain
available. Inside Home, `/resume` and `↓` then `Enter` on a session of the work page use the same safe
restoration. Historical user prompts without display provenance show an explicit
placeholder; archived model context and exports retain their canonical content.

### Workflows & authoring

| Command                              | Purpose                                                            |
| ------------------------------------ | ----------------------------------------------------------------- |
| `relavium run <workflow> [--input k=v]` | Execute a workflow — live TUI, or `--json` NDJSON for CI.       |
| `relavium create`                    | Scaffold a new agent or a minimal workflow from a wizard.         |
| `relavium init`                      | Create this project's `.relavium/workflows/` and `.relavium/agents/`. |
| `relavium import <path>`             | Import an external `.relavium.yaml` / `.agent.yaml` into the project. |
| `relavium export <id>`               | Write a portable, share-safe copy (no secret material).           |

### History & human gates

| Command                                              | Purpose                                              |
| ---------------------------------------------------- | ---------------------------------------------------- |
| `relavium list [--agents]`                           | List discovered workflows (or agents) + last-run status. |
| `relavium logs <runId>`                              | Replay a past run's event stream (raw under `--json`). |
| `relavium status`                                    | Show active / paused runs and their per-node status. |
| `relavium gate <runId> --approve\|--reject\|--input …` | Resolve a pending human gate.                       |
| `relavium gate list [<runId>]`                       | List pending human gates across runs.                |

### Providers & keys

| Command                          | Purpose                                                     |
| -------------------------------- | ---------------------------------------------------------- |
| `relavium provider list`         | Registered providers and whether a key is set.             |
| `relavium provider add <id>`     | Register a provider.                                        |
| `relavium provider set-key <id>` | Store a key in the OS keychain (read from **stdin**).       |
| `relavium provider remove-key <id>` | Delete a key from the keychain.                          |
| `relavium provider test <id>`    | Built-in IDs can incur charges, even at a custom URL. Separate imported IDs check a listing. |
| `relavium provider checks`       | Read local check history, including unresolved requests. |

The global flags `--json`, `--cwd`, `--config`, `--no-color`, `--verbose` (`-v`), and `--quiet` (`-q`)
apply throughout. Run `relavium --help` or `relavium <command> --help` for the full surface.

## Exit codes

For scripts, see the [exit and recovery contract](../../docs/reference/cli/commands.md#exit-codes).

| Code | Meaning                                                                |
| ---- | --------------------------------------------------------------------- |
| `0`  | Completed successfully                                                 |
| `1`  | Workflow failed (a node errored and exhausted retries / fallbacks)     |
| `2`  | Invalid invocation (bad arguments, not found, schema error)            |
| `3`  | Run paused at a human gate (non-interactive) — resume with `relavium gate` |
| `4`  | A `relavium chat` / `chat resume` session ended (`/exit`, `/cancel`, or input EOF) |
| `5` | Terminal outcome awaiting durable confirmation. Inspect the outbox. |
| `6` | Run ownership refused or lost. Check the current owner. |
| `7` | An external effect needs reconciliation before retrying. |
| `8` | Money receipts unconfirmed. Check the ledger before repeating paid work. |
| `9` | CLI infrastructure or output failed. Inspect existing work before retrying. |

For a workflow run or agent session, `--json` makes stdout a pure NDJSON stream — `RunEvent`s for `run` /
`gate`, `SessionEvent`s for `chat` / `agent run` — with all diagnostics on stderr. (`--help`, `--version`,
and a bare invocation stay human-readable on stdout.)

## Keys & configuration

Built-in providers check the OS keychain, then `RELAVIUM_<PROVIDER>_API_KEY`,
then an eligible standard provider variable. The [provider reference](../../docs/reference/cli/commands.md)
explains eligibility, custom endpoints and imported connections. Configuration layers from `~/.relavium/`
(global) and a project `.relavium/`, with CLI flags and env vars overriding. Run history persists locally
to `~/.relavium/history.db`.

## Documentation

For the commands available in your installed version, run `relavium --help`.
In a source checkout, see the [CLI reference](../../docs/reference/cli/commands.md)
for the `--json` machine-output contract and the [CI tutorial](../../docs/tutorials/cli/run-a-workflow-in-ci.md)
for a workflow example.

## License

Proprietary — © HodeTech, all rights reserved. Not open source; no rights are granted except as expressly
stated. See the [repository license](../../LICENSE) or the `LICENSE` file shipped in the CLI package.
