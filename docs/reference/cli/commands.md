# CLI Command Reference (`relavium`)

> Last updated: 2026-12-29

- **Status**: Reference (partial — surface defined, exact flags to be finalized as the CLI is built)
- **Surface**: CLI (`relavium`)
- **Scope**: Phase 1, local-first. Same `@relavium/core` engine as every other surface.
- **Related**: [home.md](home.md), [chat-session.md](chat-session.md), [../vscode/extension-api.md](../vscode/extension-api.md), [../desktop/routes-and-screens.md](../desktop/routes-and-screens.md), [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md), [../contracts/agent-yaml-spec.md](../contracts/agent-yaml-spec.md), [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md), [../shared-core/built-in-tools.md](../shared-core/built-in-tools.md), [../../tutorials/cli/run-a-workflow-in-ci.md](../../tutorials/cli/run-a-workflow-in-ci.md), [../../runbooks/add-a-provider-key.md](../../runbooks/add-a-provider-key.md)

The `relavium` CLI is the terminal surface of the platform and the fastest way to run a workflow non-interactively (scripts, CI/CD). It embeds the **same** `@relavium/core` engine as the desktop app and VS Code extension — there is no separate "CLI engine," so behavior is identical across surfaces (see [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md)). The CLI is built **second** (right after the engine) and serves as the engine's canonical integration-test harness.

## Install & distribution

- **Install** the published `relavium` package from npm. Check `relavium --version` before following this reference. For 0.2.0, use Node.js 22 or newer. If no matching prebuilt SQLite binding exists, the install may need a native build toolchain. Read the [upgrade notes](../../../apps/cli/CHANGELOG.md) before opening an existing home.
- **Build** the CLI as an executable ESM entry and lazy chunks with the private engine inlined. Public dependencies install separately. Version 0.1.1 used a single bundle. See [packaging](packaging.md) and the [release runbook](../../runbooks/release-a-surface.md).
- **Stack**: `commander.js` for argument parsing, `ink` (React for terminals) for the interactive TUI, `@clack/prompts` for shell scaffolding/gate prompts; native Ink fields for Home/TTY-chat provider setup.
- **API keys**: stored in the OS keychain via `@napi-rs/keyring` (macOS Keychain / Windows Credential Manager / Linux libsecret) — never plaintext, and never the archived `keytar` (see [ADR-0019](../../decisions/0019-cli-node-keychain-library.md) and [add-a-provider-key.md](../../runbooks/add-a-provider-key.md)).
- **Workflow discovery**: reads workflows from the `.relavium/` directory in the project root, or from an explicit path argument.

```bash
npm install -g relavium
relavium run ./workflows/code-review.relavium.yaml --input file=./src/index.ts
```

Every non-variadic command refuses excess positional arguments with exit `2`
before dispatch. Diagnostics use fixed hints and argument counts; they do not
reflect the supplied extra values. Declared variadic commands retain their grammar.

### Relavium update

The first release with this command must be [installed manually](../../usermanuals/en/getting-started/installation.md#update-or-uninstall).
The published 0.2.0 CLI cannot check for updates on its own.

Open `/update` from Home or between interactive turns. The initial view reads
local state only. **Check now** contacts the public npm registry for npm
installations. The [native preview](native-distribution.md#trust-and-activation) checks signed
release metadata and downloads from its own distribution hosts. Review
the version and release notes, back up local history and confirm before
installation. Use `/settings updates` to choose the operator's policy on this
device. It applies across projects and sessions using the same channel.

| Choice | What happens on Home |
| --- | --- |
| Manual (default) | No background request. |
| Notify me | Check at most once per 24 hours and offer an available update. |
| Automatic patches | Also install a higher patch of the current major and minor version. Other changes require review. |

Skipping a version suppresses its background notice and automatic installation.
A manual check can still find it. The operator's settings and recent result
live in `~/.relavium/cli-updates.json` for npm. Native installations use
`~/.relavium/cli-native-updates.json` and begin in Manual even if npm
checks were previously enabled. There is no project override or
scheduled task running outside the CLI. Home checks eligibility when idle
after its first frame and again every 15 minutes while open. Opted-in sessions
share one daily background attempt. A notice stays until the next deliberate
input. Open `/update` to read the result later.

Native policy saves advance a revision even when saving Manual again. A
concurrent change during launcher verification invalidates the older save.
Read the new setting before deciding whether to try again.

| Shell command | Effect |
| --- | --- |
| `relavium update --check` | Check the latest stable release and save the result without installing. |
| `relavium update` | Check and install the latest patch within the current release line. |
| `relavium update --version X.Y.Z` | Select an exact stable release, including a newer release line. Downgrades are refused. |

`--json` returns `current`, `mode` and `managed` for this process, with
`checkedAt` (Unix milliseconds), `available`, `skipped` and `installed` when
known. A recorded `failure` identifies a failed operation even when an
older successful check remains cached. An unpublished npm version is an
operational error (exit 1). Invalid argument combinations exit 2.
A successful install changes the launcher for subsequent starts.
Existing sessions retain their running files. Close them before opening a
new version against shared history. Verify with `relavium --version`.

The native preview accepts stable 0.x targets under the
[pre-1.0 release policy](../../decisions/0121-pre-1-0-releases-publish-the-smoke-verified-package-test-tarball.md).
The launcher path check recognizes later stable versions for writer lease
handling. That recognition grants no release authority.

Native results identify `source` as `native`. The `selected` version is the
installed selection. A downloaded version can remain `pending` until every
session closes. If a switch is pending, `relavium update` or an exact
request for that same version reports it offline. A different target exits
1 until the switch is cancelled or completed. `--check` explicitly refreshes
the metadata. The next launch rechecks eligibility before switching.
`stable` and `line` report the latest stable and current-line releases when
available. Use `/update` to cancel a pending switch. Skipping or disabling
automatic patches prevents the matching automatic switch. If a release
cannot read your history safely, the installed selection stays in place.

The npm updater may replace only its active website launcher. For a global package,
use the original package manager. Source builds have no comparable public
version. Registry checks contact `registry.npmjs.org`, which can see transport
metadata such as IP address. Installation can also contact GitHub for native
binaries.

The [npm update path](../../decisions/0276-authorize-native-releases-and-updates.md)
pins the registry signing key and checks the signed identity, version and
integrity against the staged lock. npm downloads with lifecycle scripts
disabled before the approved SQLite rebuild and launcher checks. A cancelled
or failed stage does not replace the current launcher. If interrupted during
the switch, check the version before retrying. A signing key rotation or
unsupported installation may require a manual install.

### Managed macOS checkout

From a standalone local Git checkout, `relavium init --managed NAME --mount DIRECTORY --revision COMMIT`
previews a separate checkout for the full commit ID. Choose an existing empty
mount directory with a private, operator-owned parent. The preview shows the
canonical source and checkout paths and the 1,536 MiB sparse image cap.
Type `yes` in the interactive terminal to persist approval and create the
image and checkout. Local edits and staged changes stay in the original
checkout. See [ADR-0181](../../decisions/0181-managed-macos-provisioning-retains-the-checkout-destination.md).

`relavium chat --managed NAME` opens the enrolled workspace for an interactive
session. The checkout is mounted during the session, and shutdown waits for
entered work. The [managed Node profiles](../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md)
use the signed launcher and require the same binary on `PATH`.
For an eligible current project, [Node for confined tests](settings.md#node-for-confined-tests)
can use a separately verified runtime even with no `node` on `PATH`.
A local approval in Standard still uses the ordinary executable.

## Output modes

Use `--json` for machine output. Redirecting input or output and setting
`CI=true` select the plain human driver unless you request JSON.

| Mode | Selection | Behaviour |
|---|---|---|
| **Interactive TUI** | Interactive input and output, cursor positioning available | Ink draws the live view, including bounded reasoning and answer regions. |
| **Plain** | Redirected stream, CI or a workflow terminal without cursor support | The workflow driver writes human lifecycle lines to stdout. Gates can stay parked for later review. |
| **NDJSON** | `--json` | stdout carries [RunEvent](../contracts/sse-event-schema.md)s for `run`, `gate` and `budget resume` or [SessionEvent](../contracts/sse-event-schema.md#session-event-namespace)s for `chat` and `agent run`. Diagnostics go to stderr. |

See [ADR-0049](../../decisions/0049-cli-machine-output-contract.md),
[the JSON contract](#the---json-machine-output-contract) and [exit codes](#exit-codes).

On a capable terminal, human lists use column headings when they fit.
Long rows can place details under the identifier. The shell lists keep
the full set of visible records, including when piped. Use `chat list`
for saved chats and `list --runs` for workflow history. Lists and log
replay use text labels. You can disable colour with `NO_COLOR`.
The live workflow view, Home, chat and status indicators can use
colour. A workflow's closing screen offers `logs` for a finished run
and `status` to inspect a pause or uncertain end. A request for input
from one step can arrive while another is still working. Wait for the
run to pause before choosing a pending gate.

An interactive catalog refresh, provider check or MCP check can write
one short notice to a live stderr for each destination class it checks.
A combined refresh can announce both the public catalog and provider
accounts. `--quiet` hides that progress. Plain chat keeps its stdout
introduction. With terminal input it can suggest `/help` on a live
stderr after startup notices, outside CI.
Check the result for failures even if the command exits successfully.
A paid check still needs its usual permission.

Home and interactive chat need a cursor-capable terminal even with
`--no-alt-screen`. If `TERM` is `dumb`, `unknown` or missing without a verified
console, these entry points give an instruction and exit. Use
`relavium --help` for available commands. One-shot `chat --print` keeps
its own input and output contract.

Use `--no-color` for plain markers and no colour or faint styling.
Bold, inverse and underline keep the selection and cursor visible.
The CLI also uses plain markers when the locale indicates a character
set other than UTF-8. The colour flags leave the driver choice unchanged.
See [accessibility](accessibility.md) and [display settings](settings.md).

**Color precedence.** ANSI styling is orthogonal to the output mode above, resolved with this precedence:
an explicit `--color` / `--no-color` flag > the `NO_COLOR` env var (**any** non-empty value ⇒ off, the
[no-color.org](https://no-color.org) accessibility contract) > the `FORCE_COLOR` env var (`0`/`false` ⇒ off,
the `supports-color` convention) > **on** by default. `NO_COLOR` intentionally beats `FORCE_COLOR` — a user
who opts out of color wins over a tool/CI that opts in. (A `--json`/CI/no-TTY stream carries no ANSI regardless
— that is the separate output-mode selection above.)

### The `--json` machine-output contract

**Every record is serialized with `stringifyJsonLine`, not a bare `JSON.stringify`.** The wire contract is
unchanged — `JSON.parse` round-trips to the identical string, which is exactly why the escape was chosen over
a strip — but what reaches a terminal differs: `JSON.stringify` escapes `ESC` and leaves `DEL`, the C1 block
(including `U+009B`, a working escape-sequence introducer) and the Trojan-Source bidi family RAW in content
the model, a tool, or an imported artifact controls. Enforced by lint rather than review; the reasoning and
the one allowlisted exception live in
[security-review.md](../../standards/security-review.md#cli-terminal-render-safety--interactive-approval-25e--25-close-step-14).

Under `relavium run --json`, the CLI emits a stable machine contract a CI job can pipe and assert
on ([ADR-0049](../../decisions/0049-cli-machine-output-contract.md)). The contract covers a workflow
**run**; `--help`, `--version`, and a bare no-command invocation are exit-`0` meta-operations that
print their human text (usage / version) to stdout as usual, `--json` notwithstanding. (On a genuine
interactive TTY a bare `relavium` instead opens the **interactive Home** — see [home.md](home.md) for
the gate; the help + exit-`0` meta-op is preserved byte-for-byte on every non-interactive path: `--json`,
a pipe/redirect, or `CI`.)

- **stdout is a pure NDJSON stream of [RunEvent](../contracts/sse-event-schema.md)s** — one event
  serialized verbatim per line, in `sequenceNumber` order. The line *is* the stable envelope
  (`type` / `runId` / `timestamp` / `sequenceNumber` per the schema); there is no wrapper, stream
  header, or version line. Every event the run emits appears, unfiltered.
- **The terminal `run:completed` event is the final result line** — it already carries `outputs` +
  `totalTokensUsed` + `totalCostMicrocents` + `durationMs`, so there is no separate summary line. A
  `run:failed` terminal carries `error` + `partialOutputs`; failed and cancelled terminals also
  carry the engine's current `cumulativeCostMicrocents`. The [canonical envelope](../contracts/sse-event-schema.md#the-runevent-union)
  qualifies this known sum with usage and price coverage. These additive fields remain optional
  when reading historical events.
- **All diagnostics go to stderr, never stdout.** A pre-run CLI fault (bad arguments, workflow not
  found, missing key) is written to stderr as a structured `{ "type": "error", "code", "message" }`
  envelope (distinct from the run stream's `run:failed`/`node:failed`) and exits `2`; stdout stays
  empty. A pipe consumer reads stdout for events and uses the exit code + stderr for faults.
- **Declared secret input slots stay masked** — the engine emits them as
  `{ "secret": true, "ref": … }`. This does not certify arbitrary or historical event/output content;
  see [historical output/error data](../shared-core/database-schema.md#historical-output-and-error-data).

Exit codes are CI-friendly (see [Exit codes](#exit-codes)).

### Finding a command

Use `relavium --help` for global flags and `relavium chat list --help`
for a specific action. `relavium help chat list` currently shows the
chat group. Help and version are text even with `--json`, in either
flag order. A bare `relavium --json` prints program help. Use a command
that documents machine output to obtain records.

The model uses a separate [command manifest](#command-manifest)
with the effect of each action. [Approval](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)
is checked at use. The [proposed Wave 3 contract](#proposed-wave-3-cli-compatibility)
describes future JSON help. A pure descriptor projection already
exists in the source. The shell still uses the current parser.

### MVP-2 chat entry points

The canonical `chat resume`, `chat list` and `chat export` spellings now share
the same executors as the compatibility aliases `chat-resume`, `chat-list` and `chat-export`. This activates only the chat family from
the later grammar proposal. `chat resume` without an ID uses the native picker
on a TTY and refuses before runtime services otherwise. `chat --continue` selects
the newest saved session in the launch directory; it conflicts with `--agent`
and chat subcommands. See [session discovery and resume](chat-session.md#finding-a-saved-session)
for cancellation, workspace authority and machine-output behavior. The frozen
legacy 24-command model DTO remains unchanged.

## Global options

These flags are **position-independent** — they may appear anywhere on the command line, so
`relavium run wf --json` and `relavium --json run wf` are equivalent (the CLI extracts them
before parsing the subcommand).

| Flag | Effect |
|------|--------|
| `--json` | Emit machine-readable NDJSON output (disables the TUI) — see [Output modes](#output-modes). |
| `--color` | Force colored (ANSI) output on. |
| `--no-color` | Disable colored (ANSI) output. |
| `--cwd <dir>` | Run as if started in `<dir>` (project discovery and relative paths resolve from here). On chat resume this cannot replace the original workspace. Supply once. Resolve relative paths from the launch directory. Execution requires an existing directory. Help and version only resolve the spelling. `run` refuses a credential or secret-store directory as the workspace before anything is read or created, as chat does. |
| `--config <path>` | Supply once to use an explicit global config file instead of `~/.relavium/config.toml` — the project `.relavium/` layers still apply ([config-spec.md](../contracts/config-spec.md)). Chat resume uses this current global override while discovering current project layers at its original workspace. |
| `--allow-fs-root <absolute-directory>` | Repeatable invocation-only filesystem grant for bare Home (and so a bare `relavium permissions` on a terminal, which opens the Home), `chat`, `chat-resume` and `agent run`; at most 16 arguments, at most 4096 characters each, naming existing accessible directories. Other commands, including workflow `run`, refuse it (exit `2`). [Project/workspace selectors](../contracts/config-spec.md#chat-filesystem-root-selectors) can narrow these grants. |
| `--no-alt-screen` | Keep the live prompt and native scrollback in Home and chat. Useful with screen readers. Overrides `[preferences].alt_screen`. A standalone run already stays inline. See [accessibility](accessibility.md). |
| `--no-mouse` | Disable terminal mouse reporting (DECSET 1002+1006) inside the full-screen renderer. The wheel stops scrolling the transcript (PgUp/PgDn + Ctrl+Home/Ctrl+End still page), in-app selection and copy-on-select go with it, and the emulator's own click-drag selection works again without a modifier. Overrides `[preferences].mouse`, and forces `[preferences].copy_on_select` off. Ignored outside the alt screen ([ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) §e, [accessibility.md](accessibility.md)). |
| `-v, --verbose` | Request additional diagnostic detail on commands that support it. |
| `-q, --quiet` | Hide supported progress notices. Other warnings and requested results can still appear. Combining this with `--verbose` exits with `2`. |
| `-V, --version` | Print the version and exit `0`. |
| `-h, --help` | Print help for the program or a subcommand and exit `0`. |

Filesystem grants undergo native admission before dispatcher history/provider/key/MCP composition. Invalid or unavailable roots refuse with value-free diagnostics. No environment/config/session/model output grants a root. The flag works without selector config; fresh resumes require fresh grants under the [session authority contract](chat-session.md#filesystem-authority-and-resume).

## Commands

The command set below is the confirmed surface. Commands ship **per workstream**: `run` (2.D), `gate` + `gate list` (2.G/2.I), `provider` (2.C), the read commands `list` / `logs` / `status` (2.I), the whole agent-first chat family — **`chat`** (2.M), **`chat-resume`** (2.N), **`chat-list`** (2.O), **`chat-export`** (2.P), and **`chat --json` + `agent run`** (2.Q) — and the YAML-lifecycle authoring commands **`create`** / **`import`** / **`export`** (2.J) are all **live**; `budget resume` is live under W7 ([ADR-0097](../../decisions/0097-a-budget-approval-is-an-allowance-not-an-exemption.md)). Invoking a not-yet-shipped command exits with a clean "not available yet (lands in …)" message. Subcommands marked _(planned)_ are intended but not yet locked.

| Command | Purpose |
|---------|---------|
| `relavium run <workflow> [--input k=v] [--secret-inputs-stdin] [--allow-mcp-stdio <digest>]` | Execute a workflow. Streams progress; resolves with the workflow output. |
| `relavium chat [--agent <ref>]` | Start an interactive [agent session](../contracts/agent-session-spec.md) (the agent-first REPL). See [chat-session.md](chat-session.md). |
| `relavium chat resume [sessionId]` | Reload a persisted session from `history.db` and continue the conversation. Outside an interactive terminal, supply the session ID. |
| `relavium chat list` | List past agent sessions (id, agent, last activity), the way `relavium list` lists workflows. |
| `relavium chat export <sessionId>` | Export a session to a `.relavium.yaml` scaffold for review ([ADR-0026](../../decisions/0026-session-export-to-workflow.md)). |
| `relavium agent run <agent> [--fixture <path>] [--json] [--allow-mcp-stdio <digest>]` | Run a single agent **one-shot** (non-interactive) on the same AgentSession infra — the prompt is read from stdin, one turn, then exit. See [`relavium agent run`](#relavium-agent-run) and [agent-run-fixture.md](agent-run-fixture.md). |
| `relavium list` | List discovered workflows (and, with a flag, agents) in the current project; with `--runs`, every recorded run. |
| `relavium create [--force]` | Scaffold a new agent or a minimal single-agent workflow YAML via an interactive wizard (schema-validated before write). |
| `relavium import <path> [--force]` | Import an external `.relavium.yaml` / `.agent.yaml` into the project, validated + slug-deduplicated. |
| `relavium export <id> [--out <path>] [--force]` | Export a workflow/agent to a portable, canonical YAML copy. Serialization drops comments and preserves authored values, including sensitive literals; review before sharing. Configured provider keys use keychain references; author MCP `env` credentials as `{{secrets.*}}`. |
| `relavium logs <runId> [--failed] [--follow]` | Print the persisted event/log stream for a past run; `--failed` keeps only its failures and closing event, `--follow` keeps printing new events until the run ends, waits at a gate, or has no process left to write to it ([flags](#logs---failed-and---follow)). |
| `relavium status [<runId>]` | Show active runs and their per-node status, or one run by id, active or finished. |
| `relavium gate <runId>` | Resolve a pending human gate (approve / reject / provide input). |
| `relavium gate list [<runId>]` | List pending human gates (all active runs, or one run) — the multi-gate subcommand for resolving one of several concurrently-pending gates. |
| `relavium budget resume <runId> [--gate <gateId>] --approve-amount <microcents> \| --abort` | Resolve a recorded budget gate with its exact frozen amount, or reject it. See [`budget resume`](#relavium-budget-resume). |
| `relavium init` | Initialize a `.relavium/` directory in the current project. |
| `relavium agent <subcommand>` _(planned)_ | Manage agents (list / create / test). |
| `relavium models` | List published and reviewed models locally. Even an empty inventory triggers no account lookup. An opt-in metadata refresh is separate. See [`relavium models`](#relavium-models). |
| `relavium models refresh` | Re-fetch **both axes**: each connected provider's live model list (availability) **and** the models.dev catalog (price, ceilings, reasoning tiers). Reports per-source outcomes. |
| `relavium models refresh --providers` | Check model access on connected native accounts and approved catalog, custom and local routes with discovery. |
| `relavium models refresh --catalog` | Metadata only — the models.dev catalog. **Needs no provider key.** |
| `relavium models pricing <model>` | Set or clear a built-in USD override or an approved route’s rate schedule. See [`relavium models`](#relavium-models). |
| `relavium provider <subcommand>` | Manage providers and OS keychain entries, run explicit checks and read local [check history](#relavium-provider). |
| `relavium permissions list` / `revoke <number>\|--all` | Review legacy command grants for this project and take one back (`revoke <number>`), or take back **every project's** (`revoke --all`, which removes the inactive records and attempts to delete their write marks and verification key). See [`relavium permissions`](#relavium-permissions). |

## Command manifest

> **Canonical home** for the command manifest ([ADR-0056](../../decisions/0056-cli-in-app-slash-command-system-and-manifest.md), 2.5.C). The runtime form lives in `apps/cli/src/commands/manifest.ts` (a **CLI-only** contract — no other surface consumes a CLI command list).

The **command manifest** is a derived, alias-free projection of the CLI descriptor registry. That registry owns the shell grammar and metadata used by `commander`, discovery and the finite executor mapping; `apps/cli/src/commands/manifest.ts` is not a second editing authority. Drift guards compare the actual parser and executor set with the descriptors and derived manifest. (The in-REPL `/` palette + slash commands are a separate, curated registry — see [In-REPL slash commands](#in-repl-slash-commands) below.) Each manifest entry is:

```text
{
  id          // stable id; a subcommand is dotted — `provider.set-key`, `agent.run`, `gate.list`
  label       // a short human label — "Run workflow", "Set provider key"
  description // legacy model wording, which can differ from human help
  args?       // [{ name, type: 'string'|'number'|'boolean', required?, description? }]; name is the camelCase CommandInput key
  effect      // 'read' | 'write' | 'destructive'  (see below)
  modeScope?  // chat modes a command is available in; omit ⇒ all modes
}
```

- **`effect`** describes the strongest supported operation. `read` is for inspection.
  `write` includes external execution, persistent checks and potentially paid requests.
  This includes `provider.test`, `provider.probe`, `provider.list` (the authorized
  verification batch) and `mcp.test`. Ordinary `provider list` stays local.
  `destructive` covers removals such as `provider.remove-key`. This metadata
  grants no permission to run a command or spend money.
- **`required`** identifies arguments required for headless execution. Check
  the command's conditions too. For example, `models add` needs both token
  limits, a new custom provider with an explicit base needs a protocol, and
  scripted `mcp remove` requires the revision and `--force`.
- **`modeScope`** lists the chat modes a command appears in (omit ⇒ all). The mode values (`ask` / `plan` / `accept-edits` / `auto`) are defined in [ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md) (2.5.E); 2.5.C ships the field with `omit = all`.
- Tests compare command and option descriptions across `commander` and the manifest, and check that each command ID has an executor.

| Example entry | `effect` |
|---------------|----------|
| `run` | write |
| `list` | read |
| `provider.set-key` | write |
| `provider.remove-key` | destructive |

### In-REPL slash commands

The interactive palette and typed slash commands share the
[command registry](../../../apps/cli/src/commands/repl-commands.ts).
Each definition declares its placements on the Home, in standalone chat
and in the Home’s chat. Each placement gives its group, rank, words,
availability and class. See the [surface table](surface-language.md#13-where-each-command-lives)
for the current commands and the [registry tests](../../../apps/cli/src/commands/repl-registry.test.ts)
for their exact order. The palette, `/help`, unknown-command hints and typed
dispatch use the same entries. A slash command runs within the current host
and never starts a shell subcommand.

Type `/` at an empty prompt to filter the palette. The palette runs the bare
command. Type a flag or argument for a different action, such as `/doctor --deep`
or `/mode plan` in a chat. The first word selects the command. An absolute path
such as `/Users/x/docs/guide.md#setup` stays a message, including its anchor.
A single slash word like `/tmp` goes through command lookup. Use `/tmp/` or
add a request before it to enter a directory as prompt text. See
[Home routing](home.md#typed-slash-words-and-help-at-the-landing-mvp-8-step-5-2026-11-23)
and [chat commands](chat-session.md#the-multi-turn-loop).

[`/update`](#relavium-update) opens CLI updates on Home and between turns in
both interactive chats. `/settings updates` opens the same controls. Opening
the popup reads local state and leaves the update policy unchanged.

[`/mcp`](mcp-management.md) opens server management on the Home and in both
interactive chats. [`/models`](provider-and-model-management.md#model-picker-and-preferences)
offers different scopes on the Home and in a chat.

[`/settings`](settings.md) opens the section list on Home and between
turns in either interactive chat. Type one section ID to open it directly,
as in `/settings delegation`. Press `Ctrl+P` to open Settings with the draft
intact. Use `/settings diagnostics` for [local incident recording](settings.md#diagnostics)
and `/settings web` to inspect Web access. Only Home accepts `/settings install` and
`/settings maintenance`. The **Permissions** and **MCP servers** shortcuts
open [`/permissions`](command-permissions.md) and [`/mcp`](mcp-management.md)
when available.

The Home and both interactive chats open [`/library`](chat-session.md#template-library) to browse bundled and personal definitions, separately from project catalogs and session-kept drafts. Choosing a library definition prepares a review-only variant; it does not launch a run.

The Home and both interactive chats open [`/notes`](notes.md#7-the-commands). In a chat, `/remember`
accepts an optional leading `--global` followed by the full original text of a note. The palette lists
`/remember` and `/notes` in Context, after `/context`. The Home lists `/notes` in Work after `/skills`.

[`/skills`](skills.md) follows `/agents` in the Home’s Work group and `/agent`
in the chats’ Inspect group. Home opens a read-only catalog. In a chat, `/skills <name>` starts an
approved skill and an optional argument submits a user turn once the skill fits its request.

Bare `/mode` is available in idle Home as startup-default settings, a one-step popup ([home.md](home.md#mode-on-the-bare-home-mvp-11-unit-8-2026-11-27)); its behavior in a chat belongs to [chat-session.md](chat-session.md#the-mode-popup-mvp-11-unit-8-2026-11-27).
Open `/providers` and `/init` at the Home landing. `/resume` is available
there and in the Home’s chat. The [management popups](home.md#the-homes-management-popups-mvp-11-unit-8-2026-11-27)
include `/permissions`, `/workflows` and `/agents`. These share their operations
with the corresponding shell subcommand. Standalone chat keeps its existing palette. See [Home](home.md).

### `relavium run`

Runs a workflow end-to-end. The argument is a path to a `.relavium.yaml` file (or a workflow id/slug resolvable inside `.relavium/`).

For a [workflow that calls other workflows](../contracts/workflow-yaml-spec.md#calling-another-workflow),
open the project file in Home or run it in an interactive terminal. This
profile requires local history. It refuses CI, pipes, JSON and generated
starts. Review the files and hashes, input names, mappings, human decisions,
timeouts, text routes, prices and limits. The screen omits input values and
prompt bodies. Inspect those in the source and your invocation before
accepting. Admitted definitions, ordinary inputs and results may be retained
in the [local history database](../../decisions/0050-cli-history-db-at-rest-posture.md).
Keep credentials out of those files and values.

Each question names its run and step. A budget question lists the owners
of the limits that apply to that one dispatch. The child summary shows
work observed during this visit. Inspect the child history for its charges.
The root's usage describes the root's own work.

To continue after an interruption, open the same project file with the
same inputs, select **Continue** for the exact root run and review again.
The selector shows up to 50 recent matches. A change to the plan, route,
price or invocation can prevent continuation. A separate run starts from
scratch and may charge again. If a previous outcome is uncertain, inspect
history before starting more work. Use [tree closure](#closing-a-retained-workflow-tree)
to settle unfinished work without starting a model.


```bash
# interactive
relavium run ./workflows/code-review.relavium.yaml --input file=./src/index.ts

# CI: machine-readable event stream
relavium run ./workflows/code-review.relavium.yaml --input file=./src/index.ts --json

# A workflow with a declared secret input: supply it through a non-TTY pipe
printf 'api_key=%s\n' "$API_KEY" | relavium run ./workflows/code-review.relavium.yaml --secret-inputs-stdin
```

- `--input k=v` (repeatable, one distinct key per input) supplies **ordinary** typed workflow inputs (see [workflow inputs](../contracts/workflow-yaml-spec.md#inputs)). Values are coerced to their declared types. An unknown or repeated key, a missing required input, or an invalid value is an invocation fault (exit `2`). Every explicit `--input` for a declared `secret` is refused, **including `name=`**: argv can appear in process lists, shell history and CI logs. Raw malformed-input and run-parser diagnostics do not echo pasted argument values.
- `--secret-inputs-stdin` reads declared `secret` inputs **once from non-TTY stdin**; TTY stdin is refused even if stdout is redirected. Supply one `name=value` line per secret. Blank lines are ignored, the name is trimmed, the value after the **first** `=` is preserved verbatim (including spaces and further `=`), and a carriage return at the end of a line is removed. Repeated names after trimming, malformed lines, unknown or non-secret names, and empty or whitespace-only values are refused with payload-free exit-`2` diagnostics. Names such as `__proto__`, `constructor` and `toString` work only when declared; accumulation uses own properties in a null-prototype map. Required secrets must be supplied; omitted optional secrets remain absent. The [common reader limit](#secret-stdin-limits) applies before line parsing. A workflow with no declared secrets refuses the flag without reading stdin.
- Run admission rejects forbidden ordinary secret arguments before reading the secret pipe, constructing credential/provider resolvers, connecting MCP or opening run history. The CLI then coerces ordinary values, merges stdin secrets, and runs the pure core input contract (including length, format, pattern, enum and numeric bounds) before those effects. A rejected invocation creates no run. After unknown CLI keys are refused, core contract refusals identify a bounded set of already-declared inputs with sanitized labels and value-free reasons. Unknown, duplicate and malformed ordinary argument diagnostics keep raw argv names and values opaque. The engine validates again at start; admitted secret input slots and input-node results are [masked](../contracts/workflow-yaml-spec.md#inputs) in run events/history, while the authored workflow snapshot is kept faithful. This does not redact arbitrary authored literals, tool output or other content.
- Consuming the secret pipe removes interactive prompt authority for this invocation. A later unresolved human gate pauses with exit `3` for a fresh `relavium gate` call; an unapproved local MCP program refuses instead of prompting. An existing exact consent grant or explicit `--allow-mcp-stdio <digest>` remains the authorization path. The flag itself grants no tool or transport authority.
- `--json` switches to NDJSON [RunEvent](../contracts/sse-event-schema.md) output.
- The CLI keeps checking a submitted media job with its original account.
  A `run:paused` event naming a media job records the wait. Keep the process
  running. If a parallel gate still needs an answer after the job finishes,
  the CLI can hand off that gate as usual. If the status check fails or
  the account changes, the run stays paused. Check the job and usage in the
  original account before starting another run. See [media recovery](home.md#a-run-parked-on-media-jobs-alone-hostlife-1-2026-11-23).
- A workflow or agent file that is not valid UTF-8 is refused (exit `2`, `<kind> file '<label>' is not valid UTF-8.`, `kind` being `workflow` or `agent`), never read with replacement characters: a run does not start on text that is not the file's.
- **The human output ends with the workflow's outputs (MVP-A1).** On a completed run, the TUI's final summary and the plain (no-TTY) renderer list `run:completed.outputs` under `outputs:`: a one-line value beside its key, a multi-line value indented beneath it, anything that is not a string as compact JSON, and a masked input as its masked object unless the output name itself labels a credential. Every value is untrusted text: the shared scrubber masks the [secret shapes it recognizes](../shared-core/diagnostic-secret-backstop.md) in the original text — a finite list, so a token family it does not know (a `ghp_` or `glpat-` token, an AWS key id, a JWT) is shown — field by field for a value that is not a string (before it is serialized, so an escaped newline cannot hide a key), and terminal controls are stripped after it. Each field, a top-level output included, also has its name read, on its own, as it appears in serialized JSON, and the value is masked whole, even with no secret shape of its own, when the scrubber reads that name as a credential's label: an API-key header name (`x-api-key`, `api-key`, `x-goog-api-key`), or a name that ends in a credential's own prefix (a URL ending in `?token=`, say). A name the scrubber masks up to its own end (`Basic plan`, `Bearer token`, a URL ending in `?token=abc`) is a secret shape itself, not a label: its value is kept, and as a member's name it is shown masked. A name the scrubber has no rule for, because an opaque value has no shape of its own, masks its value only when it is one of an exact list, compared after it is lower-cased and its `-`, `_`, `.` and whitespace are removed (so `apiKey`, `API_KEY` and `api-key` are one name): `apikey`, `apisecret`, `xapikey`, `xgoogapikey`, `secret`, `secretkey`, `clientsecret`, `privatekey`, `accesskey`, `password`, `passwd`, `passphrase`, `authorization`, `credential`, `credentials`, `token`, `accesstoken`, `authtoken`, `bearertoken`, `idtoken`, `refreshtoken` and `sessiontoken`. Both kinds of label hide objects and arrays whole, including a secret marker and its reference. Credential accessors are masked without invoking them. JSON `null` stays visible. Only an exact-list match without a separate scrubber match preserves boolean flags. Other values are masked even when unrepresentable. Unicode line and paragraph separators in output are escaped before display. The list only adds to what the scrubber's own rules already mask, and it is exact on purpose: `key`, `tokens`, `max_tokens`, `author`, `passwordless`, `api_key_id`, `secrets`, `auth` and `public_key` stay visible, and so does any other name. A value's text is never read together with its name. The scrubber is fail-closed for its non-query shapes, so a value whose text forms one once whitespace is removed — a bare `https://host` and a later `@`, for one — is masked whole; a query name split by whitespace (`?access_ token=`) is not joined. Values are bounded: 40 lines and 4,000 characters per value, 12,000 characters of value text per run (an output's id is not counted, and an id the budget has no room for is still listed, with `…`). A value is masked whole before it is cut, and a cut never splits a character; a value that is empty, or only newlines, prints `(empty)` beside its key. Anything cut is marked `…`, and a cut or masked block says so and where the exact record is: ``(outputs shortened — the full record: `relavium logs <runId> --json`)``, with `masked` or `shortened and masked` in place of `shortened` when that is what happened. A failed or cancelled run shows no outputs block, and `--json` is unchanged.
- `Ctrl-C` (SIGINT) requests a cooperative cancel; the run drains to `run:cancelled` and exits non-zero (`1`). This is unchanged when the workflow declares `mcp_servers`: the spawned servers are torn down alongside the drain, and the MCP teardown deliberately does **not** take the exit code — a signalled run still records its terminal and releases its lease ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §1.3).
- Before launch, the CLI checks keys for eligible primary providers of
  unconditionally reachable inline agents. A missing required key fails
  with exit `2`. A conditional path, fallback provider or `$ref` agent
  can need a key during execution. A missing key at that point can fail
  the run with exit `1`. See the [selection logic](../../../apps/cli/src/engine/providers.ts).
- `--allow-mcp-stdio <digest>` (repeatable) authorizes a **local MCP program** for this invocation only, when there is no one to prompt. A workflow declaring a `stdio` MCP server that has not been approved on this machine exits `2` before anything spawns — see [Local MCP servers need consent](#local-mcp-servers-need-consent).
- A `human_gate` node can ask for a decision while other steps continue.
  The `human_gate:paused` event identifies the run and gate. In CI a run
  parked for input exits with [code 3](#exit-codes). Use `relavium status <runId>`
  to check what still needs an answer. `relavium gate list` also lists
  pending human gates. See [gate](#relavium-gate) for the decision flags.

**Reading the interactive run view.** The live view shows node states,
streamed text and usage. The footer keeps the run ID when space permits.
After the view closes, the summary gives the ID and a read-only next step.
Use `relavium logs <runId>` to replay a finished run. For a pause, model
admission review, media wait or unconfirmed recording, check `relavium
status <runId>`. The same guidance applies after a resume. If another
process took over, the view warns that it is out of date. Check status
before repeating work. A failure with a recorded node and error code ends
with `Failed at` and a next step. Further attempt details depend on the
matching node event.

A confirmed pause can describe the choices on a known human or budget
gate. Restored gates may have no new announcement. Check the current
status for the full list. No choice in the summary submits an answer.

Under `--no-color` it keeps the TUI but suppresses ANSI color; it falls back to the plain line renderer when no TTY is attached or `CI=true`, and to NDJSON under `--json` (the three renderers are one `onEvent` seam over one bus). Provider keys resolve from the **OS keychain → `RELAVIUM_<PROVIDER>_API_KEY` → eligible standard env → error** (2.C; manage them with `relavium provider`), and runs persist to durable history (2.H). The **interactive human-gate prompt** + out-of-band [`relavium gate`](#relavium-gate) resume are live (2.G): on a TTY a `human_gate` node renders a `@clack/prompts` card inline (approve / reject + comment / input) and the run continues. A bare Enter on an approval, review or budget-amount card rejects; Esc at the optional rejection reason keeps the rejection without one; Ctrl-C there cancels the run, as it does at the card. A card whose gate has a deadline says what it does: `auto-approve on timeout` for an approve deadline on an approval or review gate, otherwise `the run fails on timeout`. When the deadline's decision reaches the run view while its card is open, the card closes, stderr says no answer from the terminal was recorded, and the run's later gates are not prompted inline (keys still being typed for the closed card would answer the next one): the run pauses on them, and its summary names the command that resumes it; under `--json`/CI/no-TTY there is no prompt and the run exits `3`, resumable later by `relavium gate <runId>`. On `relavium run` the CLI supplies reviewed filesystem and process host capabilities; the egress and os arms are wired only in the approval-gated chat host, and `run` refuses a workflow whose agent node grants a tool needing one (`http_request`, `web_search`, `read_clipboard`, `notify`) with exit `2` before any key is read ([where each tool runs](../shared-core/built-in-tools.md#the-built-in-tools)). Tool availability remains subject to invocation authority, per-tool policy and wired delegates. The [built-in tool reference](../shared-core/built-in-tools.md#cli-authority-and-floors) owns their current host behavior and security floors.

### `relavium list`

Lists the workflows discovered under the project `.relavium/workflows/`, **grouped by tag**, each annotated with its **last-run status** from durable history (the latest run per workflow — a SQLite `ROW_NUMBER() OVER (PARTITION BY workflow_id …)` pick, since SQLite has no `DISTINCT ON`). `--agents` lists the agents under `.relavium/agents/` instead (agents carry no tags or run history, so they list flat). Disk is the catalog source of truth, distinct from run history — a discovered file that fails to parse is listed and flagged `(invalid: <reason>)` rather than hidden. In the human listing, every field read from a catalog file (a slug, which for an invalid file is its name, a workflow or agent name, a tag, a parse reason) is printed on one line with terminal controls stripped and the [secret shapes the diagnostic backstop recognizes](../shared-core/diagnostic-secret-backstop.md) masked: a name is free authored text, and `/export` writes a session's title there. `--json` escapes control characters and keeps each value verbatim, as every machine record does. Outside a `.relavium/` project this is reported clearly and exits `0` (an empty catalog is not a fault).

A catalog directory of **more than 500** `*.yaml`/`*.yml` files is refused (exit `2`, `too many workflow files in the catalog (more than 500)`, or `agent` for `--agents`) before any file is opened: every file costs an open and a full parse, and a silent prefix would hide the rest. The same bound applies to every reader of the catalog (the Home's `/run` popup, `/export`, the authoring commands). One scan also has a **byte budget of 16 MiB** (`MAX_CATALOG_SCAN_BYTES`): a file's size is charged to the scan before the file is opened (and any bytes it grew by while being read are charged after), and a file that would take the total past the budget is not read. It, and every file after it in name order, is listed as `skipped` — a `valid: false` entry whose `error` is the fixed sentence `skipped: the catalog is larger than 16 MiB; move some files out of .relavium/<workflows|agents>/`, never dropped from the listing, since what a listing does not show cannot be told apart from what is not there. A scan also has a **token budget of 200,000** (`MAX_CATALOG_SCAN_TOKENS`), because what the YAML parser spends follows the structure of what it reads, not its bytes (the same 2 MiB costs it 1.5 s as a list of short items and 0.3 s as prose), so eight files each under the per-file cap would cost eight times one: the same count the decode itself uses (`MAX_YAML_TOKENS`, 120,000 for one file; [the YAML spec](../contracts/workflow-yaml-spec.md#validation-and-versioning-rules)) is charged per file, in file-name order, before the file is parsed. A file over the per-file cap is listed as `valid: false` with the fixed reason `too large to read safely`, is charged nothing and is never parsed; a file that would take the scan's total past 200,000 is listed with the fixed sentence `skipped: the catalog is too large to read safely; move some files out of .relavium/<workflows|agents>/` and so is every later file, each unread. Measured, eight hostile 2 MiB files cost 26.8 s and 2.7 GB of memory before the budget and 10 ms and 115 MB after it; a scan at its bound costs one to two seconds at the most, and the repo's own workflows and agents (66 to 223 tokens each) are more than 500 times below the per-file cap. A file that is not valid UTF-8 is listed as `valid: false` with the reason `not valid UTF-8`, never repaired and listed as valid. The Home's agent start reads one agent file through the same hardened read, and only a file that really lies under `.relavium/agents/` is admitted there.

Under `--json`, each entry is one NDJSON record — `{ kind, slug, name, tags, path, valid, error?, lastRun }`, where `name` is `null` when the file declares none, `error` is a short, secret-free parse-failure reason present **only** when `valid` is `false`, and `lastRun` is `{ runId, status, completedAt }` or `null` for a never-run workflow (and is omitted entirely for agents). See [Read-command `--json` output](#read-command---json-output).

`relavium list --runs` lists every recorded run instead, newest first, from the home directory's history (no project
is needed). On an interactive terminal the fields can stack. Redirected
text and CI give one line per run, `<runId>  <status>  <workflow>  <startedAt>`.
The workflow field uses the slug when available and otherwise the workflow id. Under `--json` each run is one record `{ kind: "runs", runId, workflowId, workflow, status,
startedAt, completedAt }` (`workflow` is the slug or `null`; absent times are `null`). It shows no amounts: a total needs
its usage coverage ([ADR-0104](../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md)), which
`relavium status <runId> --json` reports. The status column is the derived projection: a run whose terminal is held in the outbox after exit `5` still reads `running` here, and `relavium status <runId>` names it. `--runs` and `--agents` exclude each other (MVP-1).

### `relavium init`

**Accepted on development, MVP-2 step 3 (2026-11-10).**
The explicit command creates only `.relavium/`, `.relavium/workflows/` and
`.relavium/agents/` in the working directory and prints each created directory.
It writes no config or instruction file and requires no model, provider key or
interactive prompt. `/init` in [Home](home.md#project-initialization) confirms the
same prepared core before writing.

An existing marker directory returns exit `0` with `Already initialized at …`;
it does not repair missing children or alter existing files. Inside a project,
it names that ancestor rather than nesting another marker. A final marker
symlink, including a dangling link, or a non-directory marker is refused with
exit `2`, before discovery could follow it. Home cwd, the global configuration
subtree and their canonical aliases are not project destinations and receive a
project-directory remedy. A failure cleans up only verified, invocation-created
empty directories; concurrent content and replacements are preserved, with an
explicit notice if cleanup cannot be confirmed.

`--json` emits one result record on stdout, with cwd-relative paths:

```json
{"status":"created","path":".relavium","created":[".relavium",".relavium/workflows",".relavium/agents"]}
```

An existing project returns `status: "already-initialized"`, its cwd-relative
`path` and `created: []`. A refusal keeps stdout empty and uses the existing
stderr error envelope and exit `2`.

Project discovery stops at home and excludes global state and its aliases for
config, authoring, listing and id lookup. Existing global workflow/agent files
are preserved. Catalog `list` writes a value-free move/import reminder to stderr
(including under `--json`); `/doctor` reports it as a warning. Inspection is
bounded and discloses incomplete/unavailable inspection instead of asserting
that no artifact exists. Explicit file references and `relavium import <path>`
remain available; no migration or automatic move occurs. `list --runs` continues
to read global run history under its existing contract.

The exclusion checks actual automatic targets, including project/workspace
config-file aliases, catalog directories/files, bare-id reads and default export
destinations. A default session export from home/global state also refuses.
Unresolved targets fail safely. Explicit `--config` and `--out` paths retain
their selected-file contracts; this automatic boundary does not revoke those
deliberate selections.

### `relavium create`

The interactive Home and chat also offer [`/create` and `/author`](chat-session.md#create-and-describe-an-artifact), including reviewed starters and model-generated drafts. The shell wizard uses the same field normalization and typed artifact builder. See [artifact custody and qualified admission](artifact-custody.md) for private preview and protected-run recovery boundaries. In an interactive chat, [Run temporarily](artifact-custody.md#attended-private-execution) and **Attach result** each require a separate review.

Interactive scaffolder (`@clack/prompts`) that asks **kind** (an **agent** → `.agent.yaml`, or a **minimal single-agent workflow** → `.relavium.yaml`, i.e. an `input → agent → output` scaffold wrapping one inline agent), then **name → provider → model → system prompt → tools** (comma-separated, optional). The id is the slugified name; the file lands at `.relavium/agents/<id>.agent.yaml` or `.relavium/workflows/<id>.relavium.yaml`.

The answers are assembled into a typed definition and **validated against the appropriate `@relavium/shared` schema before any write** — the [agent schema](../contracts/agent-yaml-spec.md) for an `.agent.yaml`, the [workflow schema](../contracts/workflow-yaml-spec.md) for a `.relavium.yaml` — so a bad model/provider/name is the same clean exit-`2` fault a `run` would raise (a name with no usable id characters is rejected up front). The id must be unique **across both catalogs** (see [`import`/`export`](#relavium-import--relavium-export) below): a same-kind clash needs `--force`, a cross-kind clash is always rejected. The wizard needs an interactive terminal on **both** ends (a TTY stdout to draw the prompt and a TTY stdin to read keys), so it **fails loud** (exit `2`) under `--json` or a non-TTY pipe; a cancel (Ctrl-C / ESC) writes nothing and exits `0`. The result is a plain YAML file ready to commit — pure file I/O, no keychain, no run state.

### `relavium import` / `relavium export`

Both are **surface-agnostic** git-native YAML operations — they read/write `.relavium/` files only, never the keychain or run state. A document's kind is detected from its filename suffix (`.agent.yaml` / `.relavium.yaml`), falling back to a content sniff; a file that is neither a valid workflow nor a valid agent is a clean exit-`2` fault naming both parse failures.

- **`import <path> [--force]`** copies an external `.relavium.yaml` / `.agent.yaml` into the project after validating it against the schema. It writes the **re-serialized canonical form** to `.relavium/<workflows|agents>/<slug>.<suffix>`. Ids are unique **across both catalogs** (a bare id resolves project-globally, so `export <id>` stays unambiguous): a **same-kind** slug collision is exit `2` unless `--force` overwrites it; a **cross-kind** collision (the id already names the other kind) is exit `2` always — rename one, since `--force` would leave both files in place. `import` reads the source file the person names **without** the sensitive-read floor that the model's file tools apply ([CLI authority and floors](../shared-core/built-in-tools.md#cli-authority-and-floors)): by design, because the person typed that path themselves, and the floor guards what a model may read, not what an operator hands to a command. **Where it writes:** the destination directory, resolved through every link, must lie inside the project's own `.relavium/`. A `.relavium/workflows` or `.relavium/agents` that is a link to a directory elsewhere is refused (exit `2`, `The target directory is a link that leaves the project: <relative path>.`, nothing written; the sentence names the directory relative to the working directory and never the absolute path); a link that stays inside the project is followed, and the path the command prints (and the Home's card shows) is where the file really goes. `create` writes through the same rule, and `export` does not (its default destination is the working directory, and `--out` is a path the person names).
- **`export <id> [--out <path>] [--force]`** resolves `<id>` across **both** catalogs (an id naming neither is exit `2`; an id that is *both* a workflow and an agent is exit `2`, "rename one"), re-validates it, and writes a portable copy. The default destination is `./<id>.<suffix>` in the cwd (a copy to share, outside the catalog); `--out` overrides it. Under `--json` it emits a single `{ id, kind, path }` record, where `path` is **cwd-relative** (the same shape `import --json` emits — no absolute filesystem path is printed in either mode).

**Replacing a file (`--force`).** Before anything is replaced, the final component of the destination is looked at without being followed. A link, a FIFO, a socket or a device there is refused (exit `2`, nothing written, and a sentence that carries no path and no errno): `The target exists and is a link or not a regular file, so nothing was written. Remove it or choose another path, then retry.`; a directory keeps `cannot write <path>: the target path is not a file`. A plain file is replaced atomically, through a fresh temporary beside it that is flushed and then renamed over the name, which never follows a link, so a failure leaves the old file or the new one and never a truncated mix. The replacement keeps the old file's permission bits and its group; when the group cannot be kept (the process is not a member of it), it keeps the owner's bits only, so a file is never left open to a group it did not belong to. ACLs and extended attributes are not carried over. `import` and `create` write through the canonical directory their confinement computed, and the write re-checks before each step, and once more after the rename, that this directory still resolves to itself; if a check catches that something put a link in its place before anything was written, nothing is written and the command exits `2` with `The target directory was changed by something else while the file was being written, so nothing was written. Retry.` That check **narrows a race and does not close it**: Node has no `openat` or `renameat` on a directory descriptor, every step names the directory again, and a second principal with write access to `.relavium/` who swaps the directory's name for a link to another directory, fast enough, can still have the temporary file, or the file it replaces, placed in the directory the swap points at (a security sitting reproduced it). So a forced write also looks **after the fact**: the temporary must still be where its name says it is right before the rename, and after the rename the name must hold the file that was written and the directory must still be the approved one. If either look fails the command exits `2` with the fixed sentence `The file may have been written to another directory, because the target directory was changed by something else while it was being written. Check where it went, then retry.` That is a report, not an undo: the replacement has happened, an orphan temporary file can remain in the directory that was swapped away, and a write without `--force` (an exclusive create, one system call after its look) has no after-the-fact check. The guarantee holds for a directory only people you trust can write to; Windows is not tested for this. `export --out` is still the path the person names, so it skips the rule about global state, by design, but it is held to the same final-component rule. [`chat-export --force`](#relavium-chat-export) replaces a file the same way, without the directory re-check. The in-chat `/export`, which writes into the project's `.relavium/workflows/`, is pinned to the canonical directory the same way (every operation names it; a re-export of the session's own file keeps its permission bits and its group, or else only the owner's bits), with the same limit and the same report. Without `--force` the write is exclusive, so an existing target, a link included, is refused (`<path> already exists — pass --force to overwrite`).

**Names and bytes.** `import` and `export` refuse a source file that is not valid UTF-8 (exit `2`, `<path> is not valid UTF-8`) instead of repairing it, since the copy would no longer be the file's text. `import` and `create` refuse an id that is a Windows device name (`con`, `prn`, `aux`, `nul`, `com0` to `com9`, `lpt0` to `lpt9`; the sentence is `'<id>' is a device name on Windows, so no file can be named after it — choose another id.`, and `--force` does not bypass it), because the repository is shared across platforms and `aux.relavium.yaml` cannot be added to git on Windows; the session export skips such an id when it picks the name of a project file. `export`'s **default** destination is named after the id too, so it refuses the same set (exit `2`, `'<id>' is a device name on Windows, so no file can be named after it — name the file yourself with relavium export <id> --out <path>.`); `--out` is the person's own path and is the way out.

**In the Home.** The Home's `/import` ([home.md](home.md#import-and-pricing-the-homes-forms-for-two-shell-commands-mvp-8-step-5-2026-11-23)) is a form over the same two steps: it asks for the path, shows the kind, id, destination and size on a card, and writes the file only on `Ctrl+Y`. It **never overwrites**: an id or a destination that is already taken is a refusal that names `relavium import --force`, which stays the only way to replace a file. `import` and `import --force` on the shell are unchanged: the same arguments, output and exit codes.

**Review before sharing.** Relavium does not insert a resolved provider key into authored YAML: its provider-key configuration uses OS-keychain references. Arbitrary authored strings, including prompts, metadata and MCP `env`, can still contain a pasted credential or other sensitive content. `export`/`import` **re-serialize faithfully** and drop comments; they preserve authored values and do not scrub them. Author MCP credentials as `{{secrets.*}}` placeholders, never inline a literal. See [key custody and content retention](../desktop/keychain-and-secrets.md).

`create`, `import` and `run` apply a bounded, best-effort review of the parsed authored definition using the existing finite diagnostic secret-shape detector. A suspicious shape produces a value-free notice on **stderr**; an incomplete scan is also disclosed. These notices neither reject nor redact the document and add no JSON stdout record. The original parsed definition and the run's admitted augmented snapshot remain faithful. Absence of a notice does not certify safe sharing or absence of credentials. Supplied runtime secret-input values are outside this authored-content scan; their admission and recorded-slot masking follow [the input contract](../contracts/workflow-yaml-spec.md#inputs).

`create` and `import` emit these notices only after their YAML file is written. A refused write emits no authored-content notice or success output.

The review visits at most 4,096 nodes through depth 64, checks strings of at most 16,384 UTF-16 code units and at most 262,144 checked code units in total, including property names. It reports only a count of strings matching the finite detector, the [diagnostic secret backstop](../shared-core/diagnostic-secret-backstop.md): prefixed OpenAI/Anthropic or Google keys, URL userinfo (any userinfo for HTTP(S)/WS(S)/FTP(S), colon-bearing userinfo for the listed connection-string schemes), exact `api-key`/`x-api-key`/`x-goog-api-key` headers, Bearer/Basic credentials and literal secret query names. It does not classify every credential format or distinguish arbitrary opaque credential fragments from following diagnostic prose. Over-budget strings or structure, repeated objects and unsupported object shapes produce a separate fixed incomplete-review notice. Object-key enumeration relies on the existing parser source ceiling; the node limit is not an independent bound on that enumeration. Neither notice includes values or arbitrary property names.

For this detector probe only, a recognised bare template reference without a path or filter is projected to an already masked span, provided its raw reference contains no recognised credential shape. This keeps `Bearer {{secrets.token}}`, a header such as `x-api-key: Bearer "{{secrets.token}}"` (quoted or not), equivalent query placeholders and a connection string whose password is a placeholder (`postgres://app:{{secrets.db_password}}@db`) quiet. An HTTP(S)/WS(S)/FTP(S) URL with a literal username beside a placeholder password still counts, because those schemes mask any userinfo. Adjacent literals, credential-shaped identifiers, paths, filter arguments and unknown or malformed references retain their evidence. This projection neither resolves references nor changes authored content.

### `relavium logs <runId>`

Replays a past run's persisted `run_events` in `seq` order (the same data the desktop run-detail drawer replays) — a terse line per event in human mode, with a completed run's outputs beneath its `run:completed` row, bounded and sanitized as [`run`](#relavium-run) prints them (MVP-A1). Under `--json` it emits each **raw [RunEvent](../contracts/sse-event-schema.md) as one NDJSON line** — the same `RunEvent` data `relavium run --json` streamed (this is the "raw RunEvent JSON" the run-detail replay consumes — no separate `--raw` flag). For a run paused at a gate, the `human_gate:paused` event surfaces the **`gateId`** to copy into `relavium gate <runId> --gate <gateId>`. An unknown `runId` is an invalid invocation (exit `2`).

A protected text run parked at an admission hold ends `--follow` normally. Its status remains paused, and its event history remains available. A hold does not itself authorize any gate decision or media continuation (see [artifact custody](artifact-custody.md)).

#### In the Home

The Home's **History** tab on the [Runs screen](home.md#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27) is the interactive counterpart of this command: it lists finished runs, opens one run as a detail (the header, the node table and the run's events) and one node as a page (its attempts, tool activity, error and output). It reads the same stored run through the same bounded, masked renderers (the output goes through the one masking seam the final summary above uses), also reads the run's frozen workflow snapshot (for the order and the type of a node), the pins and the terminal outbox, and changes no run: its one write is `p`, which pins or unpins a run (a mark in the home database that changes nothing about the run). It is not a second reader of the whole log: a page shortens a long value (40 lines and 4,000 code points of one output), says so, and names `relavium logs <runId> --json` for the full record. A run's `--json` stream and the plain output above are unchanged.

#### `logs --failed` and `--follow`

The initial read and each follow page check run visibility and read events in
one SQLite snapshot. If the run disappears, follow stops successfully with
a notice on stderr. It never prints retained events for a hidden run.
A pending gate can be visible while the running process holds the lease.
The terminal waits for handoff before offering a decision and identifies
pending media work when available.

Two additive flags ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §7, recorded here as [ADR-0110](../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md) asks): every invocation without them is byte-identical to the one above, the usage and the exit codes are unchanged, and neither flag conflicts with the other.

- **`--failed`** prints only the events that carry a failure (`node:failed`, `node:retrying`, `run:failed`) and the run's closing event (`run:completed`, `run:failed` or `run:cancelled`, whichever the log holds). The human header counts what it shows against the log (`run <id> — failed (3 of 8 events)`), and a `run:completed` row carries no outputs block here: it is a view of failures, one row per event. When the log holds a closing `run:completed` or `run:cancelled` and no failure event at all (no `node:failed`, `node:retrying` or `run:failed`), the human output prints one plain line between the header and the closing row, so that a closing row alone is not read as a view that hid a failure: `no failure events in this run.` A run that has not closed gets no such line (it may still fail), and under `--json` nothing is added to stdout: the closing event is the answer.
- **`--follow`** prints the existing rows, then reads the events recorded after it, one batch at a time, and prints each as it arrives. It waits a fixed 500 ms between polls that found nothing. It ends with exit **`0`** when the run is terminal (`run:completed`, `run:failed` or `run:cancelled`) **or** parked at a gate: a `run:paused` that names a gate, with no answer since (a `human_gate:resumed`, or a decided `budget:authorization`). A park on a media job alone names no gate to answer, so the follow goes on. A run parked at a gate whose media job is also still pending is a gate park: the engine keeps its lease and polls the media job, but the command ends at the gate notice and does not wait for the media job. It exits `0` whatever the run's own outcome, since a log reader reports no run's result, and a run already over, or already parked, ends it right after the log. A run that is still going keeps the loop open until a signal: the command's signal exit is the process's own, as for every command, and nothing is printed or recorded for it. **A run nobody owns ends it too.** A process killed mid-run (or a media park whose owner exited) never writes the terminal event the follow waits for, so a poll that found nothing also asks whether anything still owns the run. The check is made at most once a second: one second after the follow starts, and then one second after the last check. It reaches a verdict in two cases only. The first is that the run's row is gone. The second is that nothing is renewing a lease on the run ([ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md), its 2026-11-06 amendment, and [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §2). A lease that exists counts as gone only **more than one full lease TTL (60 s) after its `expiresAt`**, that is when `now > expiresAt + 60 s` (a lease that expired exactly 60 s ago is still live, the strict rule the Active tab's `stalled` mark applies): the engine renews it every 20 s and tolerates missed beats, and a clock that jumps (a laptop that slept) can pass `expiresAt` before the next beat lands. **A process that slept does not judge the owner:** when more than one lease TTL (60 s) passes between two of the follow's own empty polls (the machine slept, or the clock jumped), the owner's beat was suspended with it, so a no-owner verdict is held back for one heartbeat (20 s) from that poll. The lease is read again at every check in that window, and the follow ends on the verdict only if the lease is still gone when the window is over (a run whose row is gone is not held back). A run with **no lease row** counts as unowned only when its start is not within one TTL of now on either side, the young rule the Active tab's `stalled` mark applies: its `run:started` time (its creation, for a run that has not started) is 60 s or more before now (a run exactly 60 s old is judged), or 60 s or more ahead of now (a clock that moved back; a start exactly 60 s ahead is judged), as the engine's reconcile measures a start. A younger run may not have taken its lease yet, or may have been started by a version that takes none, and is not judged. Either verdict is followed by one more read of the log before the command ends, and anything that read returns is printed through the same filter and writer: the owner commits its closing event and then releases its lease, and the check can land between the two, so the last line is not lost. **If that read returns any event, the verdict is not acted on:** the follow goes back to its loop, where a closing event or a gate park ends it as it always does (no note), and any other event leaves the run followed, with the verdict judged again at the next check. Only when that read returns nothing does the command print one note on **stderr** (never stdout, so `--json` stays a pure stream) and exit `0`. The note for a run whose row is gone is one row:

  ```text
  note: run <id> is no longer in the history, so there is nothing more to follow.
  ```

  The note for a run nothing owns is two rows. It says what was looked for and not found, and nothing about the log's future, because a run that a version taking no lease started cannot be told from a dead one once it is older than one TTL, and ends the same way:

  ```text
  note: no running process found for run <id>; following stops.
  `relavium status <id>` shows where it stands.
  ```

  The run is not settled by this command: the next `relavium run`, `gate` or `budget resume`, or the next Home start, settles a run a dead process left `running` ([exit code `5`](#exit-codes)). A run with a live lease keeps being followed. At a confirmed gate pause the command exits `0`.
  On an interactive terminal, if the recorded pause or gate set has
  changed during replay, check status for the current state. A timeout,
  held terminal result or unavailable outbox also withholds decision
  flags. A matching
  notice identifies the run and first pending gate, including the
  allowance and any excluded candidates for a budget gate. It counts
  additional gates and points to `relavium status <id>`. If the details
  cannot be read, use that command to check the run. A capable terminal
  describes the choices and flags on stdout. Redirected human output
  and CI retain the separate command lines for eligible IDs. With
  `--json` the same legacy notice goes to stderr, outside the event stream.
- **`--follow --failed`** prints only the failure events as they arrive, and ends on the same rule. A run that closes (`run:completed` or `run:cancelled`) during the follow with no failure shown prints `no failure events in this run.` before its closing row, as above.
- Rows a newer binary wrote are reported as above, on stderr, once for each batch that skipped any (the poll's cursor moves over a skipped row, so none is read or reported twice). A damaged row fails the command (exit `1`) at the moment it is read.

| | TTY | Not a TTY (pipe, file, CI) | `--json` |
|---|---|---|---|
| **`--failed`** | The filter notice, the header, the `no failure events in this run.` line when the run closed with no failure, and one terse row per selected event; no color, cursor control or redraw | Terse rows without the interactive filter notice | One raw `RunEvent` per selected event, one NDJSON line each (the closing line is the terminal `RunEvent` itself, not a text line). Nothing else on stdout; the skipped-row note is on stderr |
| **`--follow`** | The existing log, then one row per new event as it is recorded (a completed run's outputs under its `run:completed` row, as a plain `logs` prints them); the gate notice, when it ends there, on stdout and the available usage summary | Terse rows in arrival order, without the interactive summary | The plain NDJSON, then one raw `RunEvent` per new event, one write per line; stdout is a pure NDJSON stream. The gate notice goes to **stderr** |
| **`--follow --failed`** | The failure rows as they arrive, and the gate notice when it ends there | Terse failure rows and gate notice | The failure `RunEvent`s as they arrive, one NDJSON line each; the gate notice on stderr |

Replay retains the stored content; current declared-secret context protection does not scrub or
certify older outputs. Apply the [historical output/error guidance](../shared-core/database-schema.md#historical-output-and-error-data)
before sharing replay output or recovering the run.

Interactive log rows label pending usage, individual receipts, budget
changes and recorded parts of incomplete calls. The summary uses the
ordered records including new events while following. A held estimate
is separate from recorded spend. A skipped event can leave a partial
log. An unfinished run can still accrue charges. `--failed` omits
usage totals. The exit code reports whether the reader succeeded.
Check the closing event for the workflow outcome. Redirected output
and CI keep the previous terse rows.

Raw historical events preserve absent fields: the reader does not synthesize `usageCoverage`,
`cumulativeUnpricedCalls` or invocation correlation; absence cannot certify complete or free coverage.

Two rows the replay may not be able to read, and it says which is which ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §5):

- a row written by a **newer Relavium** — an event `type` this binary does not know — is **skipped**, and a bounded `note:` naming the affected `seq` numbers goes to **stderr** (in both modes, so `--json`'s stdout stays a pure `RunEvent` stream). Without the note the event count and the `[seq]` column would present a short log with a gap as a complete one, which is exactly what [the event contract](../contracts/sse-event-schema.md#transport-notes) tells consumers to read as data loss. Upgrade to read them.
- a **damaged** row — unreadable JSON, or a `type` this binary knows whose body does not parse — **fails** the command (exit `1`), naming the run and the row's `seq`. It is never silently dropped. Other runs stay listable: `logs`/`status`/`gate list` isolate a damaged run so one bad row cannot blank the whole listing.

### `relavium status`

Interactive status shows pending gates during a live lease and offers the
decision commands after handoff. An unreadable media outbox produces a
warning. The JSON schema stays the same.

On a terminal, look for the elapsed time or final duration beside
the available usage and spend. Native credits keep their own unit.
An active or paused run can have further usage. Earlier records can
lack dates, prices or usage evidence. Read each pending gate's
instructions before deciding. Inspecting a run answers no gate. Redirected output and CI keep
the previous status lines. JSON keeps its existing fields and ordering.

Shows the currently active/paused runs (from `runs` + `step_executions`) and each one's per-node status. Pending human and budget gates are reconstructed from the strict ordered event log even when only the authoritative budget pause survived a crash; discovery never claims ownership or supplies a decision. Useful while a long workflow runs in another terminal or was launched detached. For any run paused at a human gate it also prints the **pending `gateId`(s)** (with gate type and node id), so a CI author can pass the right one to `relavium gate <runId> --gate <gateId>` — required when a run has more than one gate pending at once. On a capable terminal, `gate open` and `waiting` indicate that a gate
has opened but the run may still have active steps. Wait for a recorded
run pause. Interactive output describes the supported flags for gates in
that pause. It asks you to check status if a pause is unconfirmed.
If a media job releases more work, wait for the next run pause. A
terminal result held in the outbox takes precedence on this screen.
The run has ended, its usage covers only recorded events and earlier
gates no longer offer choices. A recorded run timeout also ends
interactive gate guidance before the terminal arrives. Check `terminalHeld` before acting on
scripted results.
Redirected and CI text prints that command under each pending human gate, once for each decision its type accepts (`--approve` or `--reject`; `--input <json>` or `--reject` for an `input` gate), and a recorded identifier that is not shell-inert gets a sentence naming the flags instead. Without an argument it lists every active run; `relavium status <runId>` shows that one run, active or finished, in the same shape (an unknown id is exit `2`) — the re-check the exit-code-`5` guidance names (MVP-1). A finished run has nothing pending, even when it ended while a gate waited (`gate` and `budget resume` answer it with `nothing to resume` and exit `0`), and a step its node never finished prints as `stopped`. A human gate's step row stays open once its gate is decided, since no `node:completed` follows the decision, so `status` reads the decision from the log and prints that step as `completed`, as the engine marks the gate. Each `--json` step keeps the recorded status. A run's full event history stays `relavium logs <runId>`. A run whose event log is damaged is still listed, without its gate detail, rather than aborting the listing ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §5). A run whose TERMINAL is held in the terminal outbox is named as such — it reads `running` in the derived projection because its terminal never became durable, so without the marker it is indistinguishable from a run still working ([exit code `5`](#exit-codes)). The listing READS the outbox and never drains it: draining claims a run lease, and a status read must not take ownership of a run another process may be finishing. Under `--json` each active run is one NDJSON record — `{ runId, workflowId, status, totalCostMicrocents, usageCoverage, unpricedCalls, terminalHeld, startedAt, steps, pendingGates, pendingBudgetGates }`, where each `steps` entry is `{ nodeId, nodeType, status, attemptNumber, startedAt, completedAt, durationMs, costMicrocents, usageCoverage }` and each `pendingGates` entry is `{ gateId, nodeId, gateType, message, expiresAt? }` (the same pending-gate shape [`gate list`](#relavium-gate-list) emits). Each `pendingBudgetGates` entry is `{ gateId, nodeId, allowance, expiresAt? }`: `allowance` is `{ kind: "amount", microcents }`, `{ kind: "legacy" }`, `{ kind: "reject_only", reason: "unpriced" }` or `{ kind: "reject_only", reason: "unrepresentable" }`. Each allowance variant may also carry `excludedEntries?: string[]`: recorded excluded-candidate notices with redacted, quoted, truncated and escaped model identifiers and fixed exclusion reasons. These display strings grant no allowance. The JSON projection exposes no full quote, priced-model identity, endpoint or price provenance. Redirected and CI text adds the exact approval/abort commands for an amount-bearing gate. Terminal controls and secret-shaped identifiers are redacted and bounded in the budget display; a modified or shell-active identifier gets generic instructions rather than an executable hint. An active run's damaged log emits empty gate arrays plus `gatesUnavailable: true` and `gatesUnavailableReason: "corrupt_event_log"`, so absence of readable authority is distinguishable from no pending gate; a finished run has nothing pending, so its damaged log adds neither field. Run amounts and per-step amounts/lifecycle are qualified by usage coverage from one SQLite snapshot. A concurrent completion cannot attach an older complete-usage fold to a newer step amount. If strict usage replay fails, the record carries `usageUnavailable: true`, `usageUnavailableReason: "unreadable_event_log"` and explicitly unverified run/step coverage; independently readable step detail remains visible.

### `relavium models`

The CLI lists the published built-in roster and reviewed connections.
Listing is local by default, including on first use. A listing is neither a
live access test nor a quote. [Account observations](../shared-core/provider-and-model-resolution.md#account-discovery)
are specific to the connection and credential. A native API can differ
from the route named by a published catalog entry.

```bash
relavium models
relavium models refresh --providers
relavium models refresh --catalog
```

- **`models`** reports the inventory even when entries are hidden in the
  picker. It never starts an account refresh. The operator setting
  [`[catalog].auto_refresh`](../contracts/config-spec.md#mvp-9-provider-and-catalog-configuration)
  optionally refreshes legacy metadata first. Its default is `false`.
- **`models refresh --providers`** requests supported model listings from
  connected accounts, including approved routes with discovery. A failed
  listing preserves the last complete observation. Each account gets a
  separate outcome. This operation sends no generation.
- **`models refresh --catalog`** refreshes legacy models.dev metadata
  without a provider key. The embedded snapshot remains available offline.
  A failed fetch gives a diagnostic and a report. This operation is independent
  of both provider discovery and [signed publication](#signed-catalog-commands).
- **`models refresh`** runs both operations, as does passing both flags.
  A report with individual failures exits `0`. If the provider axis ran
  and all accounts were skipped for lack of a key, the command exits `2`
  unless the catalog refresh succeeded.

The following USD flags apply to registered built-in provider IDs, including
the legacy OpenAI-compatible base URL path. For an independently registered
provider use [route pricing](#pricing-an-approved-route). Account discovery
never supplies an authoritative price.

```bash
relavium provider add openai
relavium models pricing my-custom-model --provider openai --input 3 --output 9
relavium models pricing my-custom-model --provider openai --clear
```

- Give `--input` and `--output` together. The [proposed pricing names](#proposed-wave-3-cli-compatibility)
  `--input-price` and `--output-price` are not accepted in this build. Those flags and optional `--cached`
  (cache read) are USD per million tokens. Media rates are per billed unit,
  `--image` per image and `--audio` or `--video` per second. Supply at least one
  price or use `--clear` alone. A media-only or cache-only change can keep
  existing token prices. Omitted fields keep their earlier values.
- A user price overrides the built-in catalog for those fields and survives
  refresh. The CLI reports the stored amounts and any token price replaced.
  `--clear` restores catalog pricing where available. A missing price stays
  unknown. [Billing admission](../shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
  governs work with strict caps.
- The CLI stores whole microcents (USD × 10⁸). Zero means free. It refuses
  negative, non-finite, implausibly large or inexact values, including a
  positive rate below $0.00000001. Use decimal notation with an optional
  exponent. Hexadecimal, binary, octal and digit separators are invalid.
  The per-unit and per-million ceilings differ.
- A set requires a registered provider and a visible, nonempty ID with no
  surrounding spaces or formatting characters. The compatibility store
  rejects an ID anchored to or already user-priced under another provider.
  An old ID that fails the display rules can still be cleared.
- Home’s [`/pricing` form](home.md#import-and-pricing-the-homes-forms-for-two-shell-commands-mvp-8-step-5-2026-11-23)
  reviews these USD changes before `Ctrl+Y`. The shell writes directly.
- **Security.** A provider key is read only to make the live request (over the bounded, abortable, secret-free `listModels` seam) and is **never** logged, persisted (the cache holds no key), or placed in the report / `--json` payload / any error message. A failing provider surfaces only the seam's already-redacted message (or a generic `refresh failed`), never a raw cause. A built-in USD override stores the model ID, provider and integer prices. Route schedules follow the [billing record](../shared-core/provider-and-model-resolution.md#billing-record-and-arithmetic).
- **`--json`** ([ADR-0049](../../decisions/0049-cli-machine-output-contract.md)) emits **one NDJSON record per line**, stdout-pure, key-free:
  - `relavium models --json` — one record per model: `{ provider, modelId, displayName, contextWindowTokens, maxOutputTokens, source, lastRefreshedAt, deprecationDate }` (`null` for absent limits and dates, and epoch milliseconds for an observed `lastRefreshedAt`). The published built-in roster uses `source: 'static'`. Reviewed routes use `source: 'published-catalog'` or `'operator-definition'` and add `route`, availability `status` and `accountListing` when known.
  - `relavium models refresh --json` — the **two axes** each emit their own record (§4a). A per-**provider** record: `{ provider, status, added, updated, deactivated, error }`, where `status` ∈ `refreshed | superseded | skipped-no-key | skipped-unsupported | failed`. The three counts describe persisted live rows added, updated or deactivated. An invocation-only native result adds `scope: "invocation"` and `checked` with the number of IDs inspected and leaves all three saved counts null. A superseded completion leaves the newer inventory intact. `error` contains a short, secret-free failure reason when available. And, when the catalog axis ran, exactly one **catalog** record: `{ source, status, models, added, reason? }` — `source` is always the literal `'catalog'`; `status` ∈ `refreshed | failed`; `models` is the total the refreshed catalog describes and `added` the count the shipped snapshot did **not** carry (both `0` on a failure — the snapshot still answers); `reason` is present **only** on `failed` and is a short, secret-free sentence (never a raw fetch error, which can carry a URL).
  - A successful built-in `relavium models pricing` set with `--json` emits one record: `{ model, provider, source, inputCostPerMtokMicrocents, outputCostPerMtokMicrocents, cachedInputCostPerMtokMicrocents, mediaImageCostMicrocents, mediaAudioCostMicrocents, mediaVideoCostMicrocents, overriddenCatalogPrice }` (the stored integer micro-cents; `source` is always `user`). A field is **omitted** when that flag was not given — the columns were preserved, not written, and reporting a `0` would claim a price nobody set. `overriddenCatalogPrice` is `null` for an unknown token price and omitted for a media-only update. A clear emits `{ model, provider, cleared, source }`, with source `"catalog"` or `null`.

### Read-command `--json` output

`provider checks --json` emits one record per check. An empty page or absent
history returns zero lines and exit `0`. Each line contains the check `id`, `operation`,
`provider`, `model`, short `routeFingerprint`, `bindingRevision`, epoch times
`startedAt` and `finishedAt` in milliseconds, `status`, `billing`, `usage`,
`charge` and `nextPage`. An empty page emits no records. Pages reflect the
current state. Use the check ID when comparing successive reads.
`usage` exposes the evidence kind and known input and output tokens.
A missing receipt or count is null. A priced `charge` includes the ledger
status, unit, decimal scale, original reservation and realized amount.
Divide integer amounts by ten to the power of the scale. A null charge
or realized amount gives no proof of zero cost. Check the provider account
before repeating a pending or unknown request.

The non-streaming read commands (`list` / `status` / `gate list` / `chat list` / `models` / `provider list`, and `logs`) keep the CLI to **one machine-output idiom**: `--json` emits **one result record per line** (NDJSON, `jq`-friendly, stdout-pure with diagnostics on stderr) — the same line-oriented shape `relavium run --json` uses for its `RunEvent` stream ([ADR-0049](../../decisions/0049-cli-machine-output-contract.md)). For `logs --json` the records ARE raw `RunEvent`s — the same `RunEvent` data the run streamed (re-serialized from the persisted log, so the field order may differ from the live `run --json` bytes); for the others they are the per-command result records documented above. An unknown `runId` (`logs` / `gate list` / `status <runId>`) is the structured pre-run fault on stderr with exit `2`, stdout empty — exactly as for `run`. (`chat-export --json` is **not** a read command — it emits a single `session:exported` **event**, not a result record, since the export is a session-lifecycle action.)

### `relavium gate`

Resolves a pending human gate from the terminal — the surface-agnostic resume path for [`human_gate:paused`](../contracts/sse-event-schema.md):

```bash
relavium gate <runId> --approve
relavium gate <runId> --reject --comment "Too risky"
relavium gate <runId> --input '{"region": "us-east-1"}'      # for gate_type=input (or --reject)
relavium gate <runId> --gate <gateId> --approve            # disambiguate when >1 gate is pending

# a run with `secret`-typed inputs: re-supply them on stdin, never in argv
printf 'api_key=%s\n' "$API_KEY" | relavium gate <runId> --approve --secret-stdin
```

The decision must fit the gate's `gate_type`: `--approve` or `--reject` for an approval or review gate, `--input` or
`--reject` for an input gate. Any other is refused as an invocation error (exit `2`) before anything is written
([decisions by `gate_type`](../contracts/workflow-yaml-spec.md#human_gate-node)).

- Exactly **one** of `--approve` / `--reject` / `--input` is required and they are mutually exclusive; `--comment <text>` annotates an approve/reject rationale and is invalid with `--input` (which carries the payload). A bad combination is an invalid invocation (exit `2`).
- `--input <value>` is parsed as **JSON when it parses** (`'{"k":1}'` / `'42'` / `'true'` → a structured payload), else kept as the **raw string** (`--input some-token` → `"some-token"`); the result becomes the gate node's output. (The interactive prompt for a `gate_type=input` gate takes the typed value as a raw string.)
- **Do not pass secrets via `--input`.** The value reaches the durable event log (`human_gate:resumed.payload`) and the `--json` stream, and argv itself leaks into `ps` / shell history / CI logs — exactly the exposure `relavium provider set-key`'s stdin-only rule avoids. Use a non-secret gate input. Re-supply declared workflow secret inputs with `--secret-stdin`; provider API keys have their separate OS-keychain / `RELAVIUM_<PROVIDER>_API_KEY` resolution path.
- `--gate <gateId>` selects **which** pending gate to resolve. The resume contract is `engine.resume(runId, gateId, decision)` — `gateId` is mandatory on the resume path (it is carried on the `human_gate:paused` event; see [sse-event-schema.md](../contracts/sse-event-schema.md) and `resume_run` in [ipc-contract.md](../contracts/ipc-contract.md)). `--gate` is **optional on the CLI**: when exactly one gate is pending the CLI fills it in automatically; when **more than one** gate is pending it is **required**, and omitting it is an invalid invocation (exit `2`) listing the pending `gateId`s.
- Read the pending `runId` + `gateId` from the run's own output: the `human_gate:paused` event line under `--json`, or the `paused at gate <gateId> (<type>)` line the plain/TUI renderer prints. [`relavium gate list`](#relavium-gate-list), `relavium status`, and `relavium logs <runId>` (2.I) also surface them out-of-band.
- **`--secret-stdin` re-supplies the run's `secret`-typed inputs** ([ADR-0083](../../decisions/0083-input-admission-and-a-resume-that-verifies-its-own-identity.md) §6). The raw value is not persisted in the declared input slot — the durable record holds only a masked `{ secret: true, ref }` marker there — so a secret-bearing run cannot resume without the value being handed back. Each is one **`name=value` line on stdin**; blank lines are ignored, and anything else is an invalid invocation (exit `2`). The [shared reader limit](#secret-stdin-limits) applies.
  - **Values never travel through argv**, which is why this is a boolean flag and not `--secret <name=value>`: a credential on a command line leaks to `ps`, shell history and CI logs — the same rule `relavium provider set-key` follows. The *name* in the line is not a secret, and carrying it there rather than in a repeated flag removes the ordering dependency that would silently swap two credentials.
  - **Every masked slot must be supplied and nothing else may be.** A missing slot, a name the run has no slot for, a repeated name, and an **empty or all-whitespace value** are each exit `2`. A value may contain `=` (the split is on the first one); it may not contain a newline. The **name** is trimmed; the **value is taken verbatim** after the first `=`, so leading and trailing spaces are part of the credential — only a trailing line carriage return is removed. (An earlier version trimmed the whole line, which silently stripped a trailing space from a pasted key and surfaced hours later as an opaque `401`.)
  - **`--secret-stdin` makes the invocation non-interactive.** Reading the credential drains stdin, so a resumed run that reaches a *second* human gate cannot prompt: it exits `3` and is resolvable by another `relavium gate`, exactly as a `--json` or CI resume does.
  - Without the flag, a secret-bearing resume is refused (exit `2`) and the message names the slots and this remedy. With the flag on a run that has **no** secrets, the command refuses rather than blocking on a pipe nobody attached.
  - What this proves is the **slot**, not the credential: the engine verifies that the same named `secret` input was re-supplied and cannot tell whether the value is the same key or a rotated one. ADR-0083 §6 states that limit rather than implying more.
- **Pin `--gate <gateId>` on retries.** A finished run or a named human gate that has already been resolved gives exit `0` without advancing the run again. This also applies while the original process continues working. A pending gate returns exit `6` if another process owns the run. Try again after that process releases it. On an active run, an unknown gate ID or a budget gate ID gives exit `2`. An unknown run ID gives exit `2`. Omitting `--gate` can select and resolve the next gate in a sequential workflow.
  If the previous owner stopped and a provider charge remains uncertain, the CLI still refuses to resume. Check the provider account before starting another run.

> **Implementation status (2.G).** `relavium gate` runs in a **fresh process** from the original `run`: it reloads the run's frozen `WorkflowDefinition` + inputs from the durable history snapshot (2.H), reconstructs the paused checkpoint from the persisted event log, and calls `engine.resumeFromCheckpoint` over the same store — then drives the resumed run to its terminal (exit `0` complete / `1` failed / `3` paused again at a later gate). The recorded `decidedBy` is the constant `cli` (a deterministic, non-PII marker; the desktop/portal supply a real user id). Budget-cap pauses (`budget:paused`, [ADR-0028](../../decisions/0028-workflow-resource-governance.md)) are **not** resolved here — that is the separate [`relavium budget resume`](#relavium-budget-resume) surface. A run that declares a **`secret`-typed input** is resumed by re-supplying it on stdin with `--secret-stdin` (above); without the flag `relavium gate` still **fails closed (exit `2`)**, because the declared input slot retains only a masked placeholder (ADR-0006/0036) and has no raw value to restore. The engine enforces the same rule independently — it refuses a resume whose masked slot was not filled, and refuses the placeholder itself as a value. The [`relavium gate list`](#relavium-gate-list) multi-gate listing is live (2.I).

Current context qualification on resume does not rewrite completed outputs restored from history;
the [historical output/error guidance](../shared-core/database-schema.md#historical-output-and-error-data)
also applies to human and budget recovery.

If another operator answered first, check the remaining gates in
`relavium status <runId>` or refresh the run in `/workflows`. The ownership
notice can show the holder, a time to check again and up to four IDs
from the last snapshot. A renewed lease can outlast that estimate.
A duplicate decision can succeed without advancing a different gate.
Refresh the list and pin the pending gate ID before answering. These
checks apply to human and budget decisions.

#### Closing a retained workflow tree

From the original project run `relavium gate <rootRunId> --close-tree`
in an interactive terminal. The root id is shown in the run summary.
This action can still work if the source is gone or the model is no
longer available. Home and `run` also offer **Close unfinished work**
when selecting a matching tree.

Review the exact runs and choose **Close tree**. Closure keeps committed
outcomes, records verified held outcomes and cancels remaining work
together. It preserves history, charges and the original root outcome.
A live owner, changed selection, unresolved request or unreadable
history blocks closure. Let the current owner finish or reconcile the
outstanding request before retrying. The command takes no gate answer,
secret input or MCP flags and is unavailable to the model. Exit 0 from
this maintenance command confirms closure. A cancelled workflow run
itself still exits with the ordinary failure code.

### Compatibility and rollback

Stop new starts before a downgrade. Let active owners settle. In the
build that created the run, inspect unresolved charges and finish or
explicitly close outstanding trees where safe. Keep the entire
operator home together, including local recovery files. After all
writers exit, preserve a complete backup with its original permissions.
Use a separate operator home for the older build or restore a verified
pre-upgrade backup there. Never mix a previous database with newer
recovery files or erase a hold to make a run disappear. Keep the
newer home and compatible build available for outstanding recovery.
Check for existing paid work before launching a replacement.

In the copy intended for an earlier CLI, remove unsupported
`[preferences]` keys. Even `false` fails strict parsing. Use a compatible
build and [Agents & budgets](settings.md#agents--budgets) to remove
`workflow_examples`, `workflow_rehearsal`, `workflow_comparison` and
`stop_on_unknown_usage` if present. Check the file selected by `--config`.
An older build cannot enforce the stop on missing usage receipts.

An earlier CLI can describe an unfamiliar event as unreadable (0.1.1)
or damaged (0.2.0 reading a later dispatch hold). These messages alone
do not establish corruption. Reopen with the compatible build and
inspect history before taking action. The package version
in an unreleased build may be unchanged. Use the exact reviewed build
for that profile.

For the private workflow pilot the minimum reader and writer includes
[migration 0073](../../../packages/db/drizzle/0073_private_admission_writer.sql)
and [ADR-0285](../../decisions/0285-resume-a-started-private-attempt-before-provider-entry.md).
Even an earlier build that reads version 2 holds lacks the private
delivery guard. Use the original compatible chat to review an outstanding
decision or interruption. A new start can incur a second charge. A
pending terminal result needs recovery before a released run can be
cancelled. The released CLI packages do not provide this recovery.

#### Private workflow recovery

Use the same compatible build and home. Try the original chat first
to inspect output, restore the workspace or answer a pending question.
If that is impossible, open an interactive terminal and find the
original session ID with [chat list](#relavium-chat-list).

```text
relavium gate --close-private <sessionId>
relavium gate <runId> --close-private <sessionId>
```

The first command lists only that owner's private delivery IDs and
states. It includes reserved starts. The second opens a review for
one matching delivery. Read the ID and proposed action before accepting.
The default keeps the work. No credentials, provider requests or gate
answers are needed. No other decision flags, JSON or unattended use.

An interrupted workflow needs one confirmation to cancel. Wait for
settlement, then repeat the second command and review removal separately.
Removal gives up delivery in the original chat and releases temporary
files. Recorded history and charges remain. A reserved start can be
withdrawn before entry. An interrupted removal can finish. A live lease,
unsettled usage or pending terminal can prevent cleanup. Inspect the
[recovery rules](artifact-custody.md#attended-private-execution) before
taking further action.

### `relavium budget resume`

Resolve a budget gate from another process or a non-interactive shell. The engine validates and
activates the recorded allowance; the CLI transports the decision without recomputing the quote.

```text
relavium budget resume <runId> [--gate <gateId>] --approve-amount <microcents>
relavium budget resume <runId> [--gate <gateId>] --abort
```

- Exactly one decision flag is required. `--approve-amount` accepts decimal digits representing a
  non-negative safe integer in **microcents**, including `0`; signs, fractions, exponents and overflow
  are invalid invocations (exit `2`). It must equal the frozen amount exactly. A wrong amount is refused
  before secret input, key resolver construction, MCP connection, engine construction or ownership.
- With one pending budget gate, `--gate` is filled automatically. With multiple budget gates it is
  required; ordinary human gates are separate. Pin the gate id in an automated retry so a later gate is
  never selected accidentally. Human `relavium status` and ambiguous resume discovery report budget
  ids, scalar allowance amounts and the recorded excluded candidates. Candidate model identifiers
  are redacted, quoted, truncated and escaped; they cannot supply an approval amount. Priced
  model/rate provenance stays out of this display. `relavium gate list` and `relavium gate`
  continue to cover ordinary gates only.
- A legacy gate with no frozen allowance, an unpriced quote or an unrepresentable amount offers
  **`--abort` only** on this surface. There is no input payload, comment or generic `--approve` flag.
- Approval preserves the governor and its dispatch-owned allowance. It does not lift the workflow cap.
  The CLI first checks recorded priced quantities against current prices without seeding database
  rows, before secret input, credential-resolver construction or MCP connection. That check grants
  no approval. The engine independently prepares the actual request and rechecks the complete
  current quote before claiming the gate; a stale quote remains pending and is refused (exit `2`).
  Human and budget resume build their provider resolvers over the command's existing database
  connection. See
  [the preparation/resume contract](../shared-core/agent-runner.md#preparing-and-resuming-a-budget-dispatch).
- `--abort` rejects the selected budget gate, dispatches no agent and fails the run with
  `budget_exceeded` (exit `1`). It calls no credential factory and creates no MCP client. A doubled resolved
  budget gate or terminal-run decision is a clean exit-`0` no-op before resource construction.
  A named, resolved budget gate also gives exit `0` while another process continues
  the run. A pending gate returns exit `6` while the owner holds the run. The same
  [uncertain charge check](#relavium-gate) applies after the owner stops.
  For a nonterminal run, naming a resolved ordinary human gate is an invalid invocation
  (exit `2`), not a budget no-op.
- `--secret-stdin` follows [the human-resume stdin contract](#relavium-gate). A secret-bearing frozen
  run still needs its masked slots re-supplied, including on abort. The advice preserves the selected
  run, gate and decision; values stay out of argv. Drained stdin disables any later interactive prompt.
- `--allow-mcp-stdio <digest>` follows the existing declaration consent gate. Both human and budget
  resume reconnect against the **original recorded workspace**, with the frozen tool grant: removed,
  replaced or newly discovered MCP ids refuse rather than changing the authorized request. A budget
  rejection does not connect MCP. Signal teardown is armed before connect and removed after cleanup.
  Ctrl-C during connect/build returns exit `1`, leaves the decision unrecorded and the gate pending,
  and reaps any connected child. The interruption guard also covers resumes without MCP. Once
  engine resume starts, cancellation reaches both passive preparation and the active execution.
  A decision append may already be in flight: its successful acknowledgement stays durable,
  while cancellation prevents later dispatch and follows the engine's cancelled outcome; it never
  rolls back a durable approval. Signal subscriptions remain armed through database/client cleanup.
- A successful native decision write yields to queued OS signal handling before its acknowledgement
  admits the approved dispatch. Terminal persistence uncertainty returns exit `5` with the delivered
  terminal retained in the outbox. Nonterminal ownership uncertainty refuses with exit `6`; its
  diagnostic does not claim that an earlier durable approval is absent. See [the exit codes](#exit-codes).
- Under `--json`, stdout remains a pure run-event stream, with diagnostics and no-op/interruption
  notices on stderr. There is no prompt under JSON, CI or no TTY. On a TTY the inline budget card shows
  the frozen scalar amount and requires that exact amount or rejection; unpriced/unrepresentable
  gates offer rejection only. A legacy inline card may explicitly continue **without an allowance**
  under current budget checks; the amount-bearing shell command cannot invent an amount for it.
  The card also shows the safely projected excluded candidates. An engine-refused stale or invalid
  inline budget approval stops further prompts and drains the actual ordered event stream until
  the aggregate `run:paused` is durably acknowledged, retaining the command's database and cancel
  handler through that barrier. It then returns exit `3` with the gate pending. Once cooperative
  cancellation is requested, an already queued pause cannot trigger that exit: the command retains
  its resources through the acknowledged `run:cancelled` terminal and returns exit `1`. Other
  competing terminals retain their own outcomes while the primary stream is being consumed.
  Cancellation from a dismissed card also stops all
  queued inline prompts. The primary subscription stays open through renderer teardown: cancellation
  accepted during Ink unmount is durably acknowledged before SQLite closes and before the single
  persistent summary is printed. A custom renderer that omits the summary barrier still cannot
  release the command resources before the cancellation terminal. Voluntary paused finalization
  releases input without printing an irreversible summary, then joins engine-owned local departure.
  The one primary reader remains active through both acknowledgements: a gate deadline or decision
  that advances the run keeps its real outcome. A stable pause returns exit `3` only after local
  detachment; it makes no claim about subsequent progress by another host. Terminal and fenced
  outcomes also join admitted work before SQLite or MCP resources close. See the
  [canonical engine lifecycle](../../architecture/shared-core-engine.md#internal-departure-foundations-adr-0103).
  A join pending for 250 ms emits a fixed `cleanup_pending` diagnostic to stderr and continues
  waiting. A failed cleanup acknowledgement emits `cleanup_failed` and retains the owner rather
  than treating failure as completion. JSON diagnostics are nondurable objects with `type`, `code`
  and `message`; stdout remains the run-event stream. SIGINT stays owned through input and engine
  acknowledgement. On receiving an actual terminal, Ink immediately writes a fixed provisional
  human outcome to stderr (`Run completed/failed/cancelled; run cleanup is pending.`), even if its
  input mount has already exited or its last frame is throttled. This notice carries no final
  receipt verdict or provider error text. Ink prints one persistent summary for the actual final local outcome;
  plain/NDJSON add no synthetic terminal or summary.
  The operator can inspect or reject the pending gate through
  `budget resume`. Ordinary human-gate prompts retain
  their existing decisions.
- An emitted budget rejection stops later queued cards and drains its real failed terminal. A
  cancellation or terminal arriving during live-view suspension suppresses the stale card; one
  arriving while a card is open dismisses it without requiring another answer. Late answers cannot
  replace the winning decision or terminal. A gate's deadline that decides it while its card is open
  closes that card, and the run's later gates are then not prompted inline: the run parks on them, as
  the run section above says. A decision another process makes (`relavium gate` in another terminal)
  does not reach this run view, so the card stays open; answering it afterwards can settle the run
  failed, a recorded defect fixed before v0.2.0 ([deferred-tasks.md](../../roadmap/deferred-tasks.md)).
  Ordinary human-gate rejection retains its existing continue behaviour.
- Authority and matching companions produce one budget notice per `(runId, nodeId, gateId)` in plain
  and TUI views. They never fall through to an ordinary human approval prompt. The durable protocol is
  [defined once in the event contract](../contracts/sse-event-schema.md#durable-budget-authorization).

### `relavium gate list`

Lists the pending human gates so an operator can pick the `gateId` to resolve — the multi-gate discovery surface the [`gate`](#relavium-gate) command's `--gate` requirement points at.

```bash
relavium gate list             # every active run's pending human gates
relavium gate list <runId>     # just one run's
```

- With no argument it scans **every active run**; with a `<runId>` it lists just that run's pending gates (an unknown `runId` exits `2`). Budget-cap pauses (`budget:paused`) are **excluded** — those are the separate `relavium budget resume` surface ([ADR-0028](../../decisions/0028-workflow-resource-governance.md)).
- It rests on the **same** persisted-event reconstruction the [`gate`](#relavium-gate) resume path uses, so the listing and the resume can never disagree on what is pending.
- Human output is one line per gate (`<runId>  <gateId>  <gateType>  node=<nodeId>  "<message>"`); under `--json` each pending gate is one NDJSON record — `{ runId, gateId, nodeId, gateType, message, expiresAt? }` (see [Read-command `--json` output](#read-command---json-output)).

A protected run with an active dispatch hold is not offered for a gate decision, even if its history contains an undecided gate. Human output identifies the hold; JSON emits a record with `runId` and `unavailable: "dispatch_held"` instead of actionable gate rows. Review the hold in Active or inspect the run with `status`.

### `relavium chat list`

Both list spellings use the [saved chat name](chat-session.md#chat-names).
An unavailable title appears as **Untitled** in human output and `null` in
JSON. A host-added clipping mark is absent from JSON. Deleted and archived
chats stay out of lists, resume and chat export until restored through
their [own maintenance action](settings.md#chat-history).

Lists past [agent sessions](../contracts/agent-session-spec.md) from `history.db`, most recently
updated first. Soft-deleted sessions are excluded. An empty history exits successfully.

- On an interactive terminal, each row gives the session ID, agent, status, timestamp,
  optional title and recorded usage. A pending or incomplete reading can change.
  A missing price does not imply a free call.
- Redirection, CI and terminals without cursor control keep the original plain line
  `<id>  <agentSlug>  [<status>]  <updatedAt>  "<title>"`. The quoted field reads `"Untitled"` when no display name is available.
- With `--json` each session is one NDJSON record with `sessionId`, `agentSlug`, `title`,
  `status`, `modelId`, `createdAt`, `updatedAt`, `totalCostMicrocents`, `usageCoverage`
  and `unpricedCalls`. Absent titles and model IDs are `null`.
  See [JSON output](#read-command---json-output).

The accounting view reads the list and usage together in one snapshot. It visits all
live sessions in indexed pages of 256 rows. This bounds working memory while another
process writes. The listing needs neither transcripts nor per-model attribution.

### `relavium chat export`

Exports a persisted session to a `.relavium.yaml` **scaffold** for review before commit ([ADR-0026](../../decisions/0026-session-export-to-workflow.md)) — the same contract the in-REPL `/export` drives. Writes `<sessionId>.relavium.yaml` in cwd by default (the file name is keyed on the unique session id, so two sessions never collide); `--out <path>` overrides, `--force` overwrites an existing target the way [`import`/`export --force`](#relavium-import--relavium-export) does (a plain file is replaced atomically; a link, FIFO, socket or device at the target is refused, nothing written). (The in-REPL `/export` writes into the project's `.relavium/workflows/` using the [stable export seed](../contracts/agent-session-spec.md#export-to-workflow) — [chat-session.md](chat-session.md).) The session row is marked `exported` with the written path. Under `--json` it emits a single `session:exported` event (`{ type, sessionId, timestamp, sequenceNumber, workflowPath }`). The human line `Exported session <sessionId> to <path>` prints the path as one row with no terminal controls (it comes from `--out` or the launch directory). An unknown sessionId or an existing target without `--force` exits `2`; success is exit `0`.

Without `--force`, an occupied destination is refused before staging.
The CLI flushes a temporary file in the destination directory and
publishes it with an exclusive hard link. This requires hard-link support.
A file created there during staging is never replaced. For interactive
target checks and their directory race limits, see
[the chat contract](chat-session.md).

Successful `chat export` writes a fixed review/continuity notice on **stderr**, even in JSON mode. Where the live `/export` puts its path, run hint and refusal is stated with the `/export` command in [chat-session.md](chat-session.md#the-multi-turn-loop), and where it puts its review notice in the [canonical mapping](../contracts/agent-session-spec.md#export-to-workflow). The scaffold cannot reproduce the session's summarised, trimmed or omitted working context; retained user/assistant text, attachments, shell output and authored agent literals may be sensitive. Review before running or committing. Strict structural tool-content exclusion remains in force; there is no raw-tool-result opt-in. Deterministic ASCII title normalisation and bounded session-identity fallback follow the [canonical mapping](../contracts/agent-session-spec.md#export-to-workflow). The notice adds no machine stdout record and is not emitted for a refused export.

If `chat resume` or `chat export` encounters a session message that fails persistence-format validation, it refuses with exit `2` and a fixed, content-free diagnostic. Restore a safe history backup or start a new session. A refused export writes no scaffold; JSON mode keeps stdout empty and puts one structured error on stderr.

### `relavium agent run`

Committed effect metadata is swept at one-shot teardown; unresolved effects remain audit evidence.
No transcript is persisted and no earlier invocation is replayed. A failed one-shot identity reservation
cannot clean another session's rows; see [effect-journal.md §9](../shared-core/effect-journal.md#9-retention).

Runs a single agent **one-shot** (non-interactive) on the same `AgentSession` infra as `relavium chat` — a session with one turn, then exit. The agent-first headline as a scriptable, CI-friendly primitive.

```bash
echo "summarize ./README.md" | relavium agent run code-reviewer
echo "review it" | relavium agent run ./agents/coder.agent.yaml --json
echo "review it" | relavium agent run code-reviewer --fixture ./fixtures/review.cassette.json --json
```

- The `<agent>` argument is required — a `.agent.yaml` path or a `.relavium/`-discoverable agent id (resolved by the same strict parser `relavium chat --agent` uses). An unknown agent is an invalid invocation (exit `2`).
- **The prompt is read from stdin** (the `echo … | relavium agent run` idiom); an empty stdin is an invalid invocation (exit `2`). On a TTY stdin, one stderr line explains how to finish input and names `relavium` for an interactive session, including under `--quiet` or `--json`. Piped input remains silent.
- `--input name=value` (repeatable) supplies named plaintext alongside the literal stdin prompt. The engine attaches it only to the current user-role request, never the system prompt or session context event. The first equals sign separates the name and value. The [named-invocation contract](../contracts/agent-session-spec.md#named-invocation-data-mvp-6-step-3) defines the bounds and collisions refused with exit `2`. The values are sent to the model and visible in process arguments; do not supply secrets. The model may quote them in its response. Example: `echo "Summarize the material" | relavium agent run summarizer --input audience=designers --input language=English`.
- `--fixture <path>` replays a recorded LLM **cassette** so the run is deterministic and fully offline (no key, no network, no keychain) — the format is documented in [agent-run-fixture.md](agent-run-fixture.md). A malformed cassette exits `2`.
- `--json` emits the [`SessionEvent`](../contracts/sse-event-schema.md#session-event-namespace) NDJSON stream on stdout (the same shape `chat --json` produces); otherwise the assistant reply streams in human form.
- `--allow-mcp-stdio <digest>` (repeatable) authorizes a **local MCP program** for this invocation only. `agent run` is the one-shot, pipeline-facing member of the chat family — its stdin carries the prompt, so it can never prompt for consent, and an agent declaring an unapproved `stdio` MCP server exits `2` before anything spawns. See [Local MCP servers need consent](#local-mcp-servers-need-consent).
- `--allow-fs-root` uses the [global invocation contract](#global-options), including when no selector config exists.
- **The transcript is not persisted** — a stateless invoke (no transcript or resumable session; only an already-tombstoned durable effect-identity bookkeeping row), unlike the REPL. It does still **open `history.db`** to attach the effect journal ([effect-journal.md](../shared-core/effect-journal.md)): an external effect is carried forward by the target, not by the run, so an unattached journal would refuse every effectful tool on this surface. Its effect metadata is read at teardown for the owned committed-row sweep, never for replay. A `history.db` that cannot be opened fails the invocation.
- Ordinary exits reflect the **turn's outcome**: `0` on success, `1` on a classified turn error; an invocation fault is `2`. Unexpected infrastructure or output failure uses `9`. It is **never** `4` (the interactive REPL's session-ended code). A termination **signal** retains `128+signo` (`130` on Ctrl-C) unless a stronger observed failure applies; see [failure classification and remedies](#failure-classification-and-remedies). This one-shot surface has no workflow receipt/effect health authority for exits `5`–`8`.
- **Teardown stays with the original invocation.** Cancellation requests do not acknowledge MCP or database closure, including on a second Ctrl-C. The finite backstop preserves cleanup uncertainty; it cannot guarantee that every descendant is reaped. See [native crash teardown scope](#native-crash-teardown-scope) for actual-close, process-ownership and containment limits.

### `relavium provider`

Registers LLM providers and manages their API keys in the **OS keychain** (workstream 2.C; `@napi-rs/keyring`,
[ADR-0019](../../decisions/0019-cli-node-keychain-library.md)). The `llm_providers` row stores
only the keychain `account` ref; provider displays expose a hint, not the key value. The host resolves
the credential into process memory for provider requests, including verification/model discovery;
key custody does not mean the adapter can call a provider without reading its credential. See
[the keychain/secret contract](../desktop/keychain-and-secrets.md).
The commands below cover the built-in providers `anthropic`, `openai`,
`gemini` and `deepseek`. For imported providers, use the
[route-aware commands](#mvp-9-provider-model-and-catalog-commands).

```bash
relavium provider list                                  # registered providers + whether a key is set
relavium provider checks                               # local model check history
relavium provider checks --page 2 --json               # older checks as NDJSON
relavium provider add anthropic                         # register a provider (its default base URL + pricing page)
relavium provider add openai --pricing-url https://example.com/prices   # override the pricing reference page
printf '%s' "$ANTHROPIC_API_KEY" | relavium provider set-key anthropic   # store from stdin
relavium provider test anthropic                        # optional live generation, may incur charges
relavium provider remove-key anthropic                  # delete the key from the keychain
relavium provider list --verify                         # preview the paid batch
relavium provider list --verify --authorize-checks "$scope"  # run the exact previewed batch
```

- **`set-key` reads the key from stdin**, never a CLI argument (argv leaks into `ps`, shell history, and CI
  logs); pipe it or use a heredoc. The key is stored in the OS keychain under the canonical entry-naming
  scheme ([keychain-and-secrets.md](../desktop/keychain-and-secrets.md#entry-naming)). The
  [common secret-stdin limit](#secret-stdin-limits) applies before key storage.
  Initial and replacement writes mark the credential change pending before
  updating the keychain. Reconnect after an interrupted change. A completed
  save leaves account access unchecked.
- **`list`** shows each built-in registration, its base URL and whether it
  holds a keychain reference. This offline read makes no claim about the
  current keychain value or account access. Adding `--verify` previews the eligible built-in targets and
  prints the count, model, destination, protocol, output limit and a command
  on stderr. Review that command before running it. A changed scope requires
  a fresh preview. Only published keychain registrations qualify for this
  cross-process batch. For an environment credential, use `provider test`
  on one named model. Each authorized test may incur charges. Unavailable
  connections stay unchecked. Imported providers retain their separate checks.
  With `--json` the provider rows remain on stdout. A null `verified` value
  means there is no test verdict. Read `verifyDetail` for the reason.
- **`add` / `set-key`** register the built-in provider row. Only `openai`
  and `deepseek` accept a custom `--base-url <url>` on `add`. This legacy
  option keeps the built-in ID. The adapter uses the new destination for
  generation and account discovery under the
  [endpoint rules](../../decisions/0065-provider-economics-and-extensibility.md).
  Supply a public HTTPS API base without credentials or control characters.
  An [independent provider](#mvp-9-provider-model-and-catalog-commands)
  has its own ID, definition, reviewed routes and credentials.
- **`--pricing-url <url>`** on `add` overrides the seeded `pricing_reference_url` — the public pricing page where you find a model's price to hand-enter via [`relavium models pricing`](#relavium-models) (2.5.G S10, ADR-0065 §1). Each known provider is seeded with its default pricing page; the `add` confirmation echoes it. It is a **display-only pointer**, **never fetched** (not an egress target), so — unlike `--base-url` — it needs no SSRF gate; it is validated as an HTTPS URL with no embedded credentials and stored normalized (control bytes percent-encoded, so it is terminal-safe). Omitting the flag on a re-`add` preserves a previously-set custom pointer.
- **`test`** selects the operation by provider ID. For `anthropic`, `openai`,
  `gemini` and `deepseek` it authorizes a potentially billable short generation.
  A custom `--base-url` on `openai` or `deepseek` still uses generation.
  A separately registered provider ID uses reviewed listing where supported.
  For a built-in ID, use `--model <id>` to choose a different model. The
  check describes the target and output limit before sending. Saving a key
  alone does not authorize generation. Review diagnostic usage in `/providers`
  before retrying an interrupted check. A provider-managed amount can be unknown.
- **Key resolution** (used by `run` + `test`): **OS keychain → `RELAVIUM_<PROVIDER>_API_KEY` → eligible standard env → error**.
  The env var is the headless/CI source; the `secrets.enc` encrypted-file fallback is deferred past v1.0
  ([keychain-and-secrets.md](../desktop/keychain-and-secrets.md)). Keychain writes and deletion surface a
  fixed operation-specific error when unavailable (locked / no Linux Secret Service). Runtime resolution
  may still use the documented environment source; it never creates a plaintext fallback file.
  **Accepted on development, MVP-2 step 2:** the eligible
  standard-variable fallback is described in the
  [credential-source contract](../contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2).
  Scripting calls use an eligible standard variable directly; interactive
  Home/TTY chat require explicit source consent. Custom endpoints cannot use
  a standard variable. This note also qualifies keyless `--verify`/test and
  plain/JSON chat guidance. All four MVP-2 steps are implemented and step-reviewed;
  the [checkpoint record](../../roadmap/phases/phase-2.6-conversational-authoring.md#step-4-acceptance-2026-11-10)
  owns combined validation and maintainer review. Release acceptance remains separate.

### Secret stdin limits

The common reader used by `provider set-key`, `run --secret-inputs-stdin`,
`gate --secret-stdin` and budget resume
accepts at most **65,536 input bytes (64 KiB)** across all chunks, including whitespace.
It refuses an oversized pipe rather than truncating it. String chunks count their UTF-8
encoding; byte chunks are assembled before decoding, preserving split Unicode characters.
This compatibility limit applies to the incoming pipe, before caller-specific trimming
or line parsing.

The reader refuses TTY stdin before reading; redirecting stdout does not enable terminal
secret entry. It preserves admitted whitespace: `provider set-key` trims the key, while
run/gate line parsing preserves values. Empty/whitespace-only input, over-limit input and
read failures produce payload-free exit-`2` diagnostics. Early refusal stops reading.
This byte bound does not impose a deadline on a stalled pipe.

### Local MCP servers need consent

Every command that can open an **MCP-bearing artifact** — `relavium run`, `relavium chat`,
`relavium chat-resume`, `relavium agent run`, `relavium gate`, `relavium budget resume`, and the bare-invocation Home — passes through the same gate
before any local program starts ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)). An
agent or workflow with a `stdio` MCP server declares a **program on your machine**; the artifact chooses it,
so the decision is yours. Network transports (`http`, `sse`, `websocket`) need no consent — there is no local
process — and a server already approved on this machine is not asked about again.

The prompt asks **once per server**, showing the resolved executable, each argument on its own line, the
environment (a secret shows as a `<secret:NAME>` marker, never its value), the working directory, the artifact
that declared it, and the fingerprint. It **defaults to No**, and Ctrl-C is a refusal. A refused server means
the invocation stops before anything spawns.

Approval is recorded per machine in `~/.relavium/mcp-consent.ndjson`. It covers the exact declaration — a
changed executable, argument, environment value or working directory is a different program and is asked about
again. Review or withdraw saved program approvals in [MCP management](mcp-management.md).
Withdrawal affects future starts. It cannot undo a call already made.

**Asking requires all four of**: a TTY stdout, a TTY stdin, no `--json`, and no CI environment. Missing any of
them — a pipeline, a piped stdin, a machine-readable stream — the invocation **refuses with exit `2`** rather
than prompting into a stream nobody reads or hanging a job on a question nobody answers. The refusal prints
each unapproved server and its digest on stderr:

```
  fs: /usr/local/bin/npx  v1:9f2c…
```

The digest is a hash of the declaration, **not a secret**. To authorize those servers for a non-interactive
invocation, review each one and pass it back:

```bash
relavium run pipeline.relavium.yaml --allow-mcp-stdio v1:9f2c… --allow-mcp-stdio v1:41ab…
```

`--allow-mcp-stdio` is repeatable, authorizes **only that invocation**, and **writes no grant** — a CI runner
does not accumulate standing trust. It exists on `relavium run`, `relavium agent run`, `relavium gate`
and `relavium budget resume`, including their non-interactive execution-resume paths.
`relavium budget resume <runId> --abort` does not start MCP servers. Human-gate decisions resume
workflow execution and use the same MCP consent rules; the interactive chat family answers at the
prompt instead.

### `relavium permissions`

On a terminal the bare command opens the [Home permissions popup](home.md#permissions-on-the-bare-home-mvp-4-step-7-2026-11-21-a-popup-since-mvp-11-unit-8-2026-11-27).
Select a section to inspect project rules, [Web access](chat-session.md#global-http-allowance)
or [MCP permissions](mcp-management.md). Opening another control or the masked Search prompt
keeps the command open. Return to the overview and close it to finish. Use `/permissions`
inside a live chat to manage that chat’s approvals.

| Invocation | Behaviour | Exit |
|---|---|---|
| `relavium permissions` (optional trailing `--`), stdin and stdout both TTYs, outside CI, without `--json` | Opens Home and skips provider setup. Close the popup with `Esc` or `Ctrl+C` to finish. | `0` |
| Bare command with either stream piped, in CI or with `--json` | Group usage on stderr, or a structured `invalid_invocation` error on stderr with `--json`. Stdout stays empty. | `2` |
| `relavium permissions --help` | Group help | `0` |

The interactive command opens the history database and runs Home's startup checks and reconciliation.
An unusable workspace, configuration or database fails with Home's diagnostic and exit code.

For [legacy grant cleanup](command-permissions.md#legacy-grant-cleanup), use the shell.

```bash
relavium permissions list [--json]
relavium permissions revoke <number> [--json]
relavium permissions revoke --all [--json]
```

`list` shows each legacy grant for this project by number, program name (or `(unnamed program)`),
argument count and date. It never prints the command. `revoke <number>` uses a position that can change if
another process edits the file. `revoke --all` removes the grants and write marks for **every project** and
tries to delete the verification key separately. This works without a project
root or a readable grant file. Live command, Web and MCP access stays unchanged.
On a terminal the scope appears before deletion. The result distinguishes an
absent key, successful removal and an unconfirmed deletion. These subcommands open no
database and make no network request. An empty list is a success. See [command permissions](command-permissions.md)
for records, errors and exit codes.

### `relavium media prune-temporaries`

```bash
relavium media prune-temporaries --legacy-offline --force [--json]
```

Explicit offline cleanup of the two historical ownerless media-temp layouts under the canonical
global home CAS. **Both flags are required strict booleans**; absence or a string-valued equivalent
is an invocation refusal before CAS/service construction. Stop old producer binaries first: their
ownerless files cannot prove quiescence. A live or uncertain new-protocol producer refuses the
entire operation before any legacy deletion. An absent store reports zero and is not created.
The command opens no project config, history database, keychain, provider or network service.

Human output reports removed/retained counts and fixed retention reasons. `--json` emits one
`{ removed, retained, reasons }` object; retained reason counts sum to `retained`. Neither form
contains paths, native diagnostics or file bytes. Successful maintenance, including conservatively
retained candidates, exits `0`; missing flags/exclusive-offline refusal exits `2`; an operational
filesystem failure exits `1`; unexpected and failed-output faults exit `9`. This command never changes published CAS objects or read grants.
Exact temp grammars, ownership/recovery rules and reason vocabulary belong to the
[physical media lifecycle contract](../shared-core/built-in-tools.md#physical-media-storage-and-limits),
under [ADR-0106](../../decisions/0106-media-publication-requires-bounded-verified-bytes.md).

## Exit codes

CI relies on deterministic exit codes. The table covers ordinary `run` and `gate` outcomes. A first workflow
SIGINT requests cooperative cancellation, normally exiting `1` unless a stronger observation applies. A second
SIGINT or a terminating SIGHUP, SIGQUIT or SIGTERM uses `128+signo` (`130`, `129`, `131` or `143`), subject to
the [observed health and infrastructure precedence](#failure-classification-and-remedies). Home and `agent run`
also retain their [owned signal dispositions](#invocation-owners-and-fatal-ordering).


| Code | Meaning |
|------|---------|
| `0` | Workflow completed successfully |
| `1` | Workflow failed, local execution ended without a publishable result, or a classified operational/history/storage refusal. See the [surface dispositions](#failure-classification-and-remedies) |
| `2` | Invalid invocation (bad arguments, workflow not found, schema validation error) |
| `3` | Run paused at a human gate (CI/non-interactive mode) — resume with `relavium gate` |
| `4` | A chat session ended — via `/exit`, `/cancel` (or a second Ctrl+C inside the arming window in TTY mode, or the first SIGINT a chat receives — in the plain and `--json` drivers, and in a standalone chat when the console delivers `Ctrl-C` as a signal rather than a key), or an input-stream EOF — a user-initiated end of a `relavium chat` REPL — see [chat-session.md](chat-session.md). The **Home** is not a chat: its own SIGINT exit is `128 + 2` = `130` ([home.md](home.md#signal-lifecycle--exit-codes)), and a chat it hosts has its `4` consumed by the Home's mode loop |
| `5` | The run **produced** a terminal, but whether it reached the durable log is **not known** ([ADR-0078](../../decisions/0078-ordered-durable-append-and-the-terminal-outbox.md) §5). The terminal is held in the outbox and retried on the next start |
| `6` | Ownership was refused before starting, or this host was fenced out and stopped without claiming an outcome ([ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §5, §7). Inspect current history; the successor may already have finished |
| `7` | An external **effect** needs attention, including a prior unresolved attempt or an admitted effect whose final receipt remained unresolved after host joining ([effect-journal.md](../shared-core/effect-journal.md) §4, §8). **Do not retry**: inspect the target, then resolve the row out of band |
| `8` | Required money receipts were not durably acknowledged. **Do not repeat paid work**: inspect `relavium logs <runId>` and the ledger before recovery. This is separate from terminal-outbox uncertainty |
| `9` | CLI infrastructure failed, including output delivery. Inspect existing work before repeating paid/effectful operations; see the [classification and remedy contract](#failure-classification-and-remedies) |
| Home: `0`, or `5` to `8` | The interactive **Home** ([home.md](home.md#signal-lifecycle--exit-codes)): `0` for a clean Home exit (a second Ctrl+C on the landing, Ctrl-D on an empty prompt, `/exit`, or the close of a bare `relavium permissions` popup) when no hosted run's leg is live. With a leg live the exit-guard card opens first ([home.md](home.md#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)). When a run the Home hosted ended with a workflow safety fact, that fact is the outcome of the Home's exit and the most serious one sets the code: `8` (money not confirmed), then `7` (an effect needing attention), `5` (a held terminal), `6` (taken over elsewhere). It outranks an infrastructure fault and a signal's `128+signo` |

Wave 3 Step 8 implements runtime origin classification, fixed boundary projections,
fatal coordination and actual workflow-health precedence on escaping faults.
[Step 8d and whole Step 8 are independently accepted on `development`](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17);
the surface and ownership contracts below describe that implementation.

> Final required-money uncertainty takes priority (`8`), then effect attention (`7`), then the actual terminal/ownership disposition (`5`/`6`) and ordinary outcome. A combined `8` warning also directs the operator to inspect the effect target and resolve its row. Final health never replaces the actual terminal, its error code or durable history; it selects the command's disposition after joining admitted work.
> The fixed final-health stderr diagnostic has `type: diagnostic`, `code`, `message`, `terminalDurability` (`durable`, `uncertain` or `none`) and `effectNeedsAttention`. It reports one highest-priority warning; a combined money/effect case includes both remedies. These fields are nondurable and never added to stdout RunEvents.
>
> Codes `5` and `6` have different remedies: `5` means a terminal exists and the CLI will retry writing it, so re-check after the next invocation; `6` means this invocation cannot claim an outcome — read `relavium logs <runId>` for current truth. A terminal-free fenced close uses `6` when neither final-money nor effect attention takes priority; it never promises an outbox retry.
>
> Exit codes `7` and `8` must be surfaced to a person, never automatically re-invoked. An external effect or paid call may already have happened without its required receipt. Repeating it can duplicate the effect or charge.
>
> A pre-start live-ownership refusal (`6`) can be retried after backoff. A fenced host's `6` instead requires inspecting current history before resuming: local departure does not certify a successor's present status. An invalid invocation (`2`) requires correcting the call.
>
> Exit code `3` lets CI distinguish a pause-for-approval (a `run:paused` event — the run's aggregate suspension, a human/approval/budget gate — in non-interactive mode) from a hard failure. This is the canonical home for the gate-paused code; other docs reference it as `3`.
>
> Under `--json`, a pre-run fault (exit `2`) writes its structured `{ "type": "error", … }` detail to **stderr** while stdout stays empty ([ADR-0049](../../decisions/0049-cli-machine-output-contract.md)) — the exit code is the primary fault signal; read stderr for the detail.
>
> Exit code `4` is the canonical **chat-session-ended** code: it marks a deliberate `/exit` (or its `--json` equivalent, a final `session:cancelled`/end event) from the `relavium chat` REPL, kept distinct from a successful workflow run (`0`) and a hard failure (`1`) so a wrapper script can tell "the user quit the chat" apart from either. Other docs reference it as `4`.
>
> Exit code `5` is **durability-uncertain**, and it is deliberately neither `0` nor `1`. The run may well have COMPLETED — the outputs are in the delivered terminal — and only its durable record is missing, so reporting success would be as wrong as reporting failure. The terminal is held in the host's terminal outbox (`~/.relavium/terminal-outbox.ndjson`, beside `history.db` and deliberately not inside it) and retried by the next **`relavium run`**, **`relavium gate`** or **`relavium budget resume`**, or the next time the bare-invocation Home opens. Each of these **reconciles** before it starts or resumes a run (2.6.G liveness): it drains the outbox, then settles every run a dead process left `running` as `run:failed` — `effect_needs_attention` when the run left an external effect unresolved or its effect journal cannot be read ([effect-journal.md](../shared-core/effect-journal.md#8-needs_attention); the code is on the run's terminal, where `relavium logs <runId>` shows it, and the reconciling command's own exit code is about its own run), `budget_exceeded` for a run with a recorded budget rejection ([sse-event-schema.md](../contracts/sse-event-schema.md#durable-budget-authorization)), `internal` otherwise. It leaves alone a run parked at a gate, a run whose lease is live, because another process is executing it ([ADR-0079](../../decisions/0079-cross-process-run-ownership-lease-and-fencing-token.md) §7), and a run that started less than one lease TTL (60 s) ago, whose owner may not have taken its lease yet or may be a version that takes none. `chat` and `agent run` run on `AgentSession` and do not reconcile. A reconcile that claims a run anyway inside the instant between its durable `run:started` and its lease acquire (a development build without that rule, or a clock more than a TTL off, either way) settles it, and the store then refuses the run's own terminal, because a log holds exactly one ([database-schema.md](../shared-core/database-schema.md#concurrency--transaction-behavior)): the run ends without executing a node and exits `5`, and the next start drops the held terminal. A drain that cannot write a held terminal leaves that run unrepaired until a later start can, and a repair first checks the outbox again under its claim, so a run that completed is never relabelled failed. A link, a FIFO or other special file, a directory or a file over 32 MiB at the outbox's path is a file that cannot be read: it is never followed, waited on or parsed (the reader persists what it finds as terminal events), and reading it rejects with the fixed sentence `the terminal outbox could not be read`. The outbox is appended through one descriptor (opened once without following a link, checked on that descriptor to be a regular file with exactly one name, then written and set to owner-only on that descriptor): a file with more than one hard link is refused an append, because a hard link planted at the path is no symbolic link and the write and the mode change would otherwise land in the file that other name belongs to. A refused append is as silent as any other failure of the outbox: nothing is written and the run reports `5`. Only the append is refused: a read writes nothing, so a hard-linked outbox is still read. While the outbox exists but cannot be read, every run is left unrepaired this way, and `relavium status` warns that the outbox is unavailable. A script seeing `5` should read the durable outcome rather than assume one: `relavium status <runId>` shows whether the held terminal has landed, or, in the case above, that the run was recorded failed. `relavium status` NAMES a run whose terminal is still held (`terminalHeld` in `--json`) so the state is visible, but it does not itself drain — draining claims a run lease, and a status read must not take ownership of a run another process may be finishing. Other docs reference it as `5`.

When startup recovery cannot read the outbox, obtain a response from
the lease store or save a repair, Home shows one warning per pass. The shell writes the warning to stderr and keeps stdout clean.
The same warning covers an unreadable outbox when the engine checks it
again before repair. A live lease alone produces no warning.
>
> The bare-invocation **interactive Home** (2.5.B, [home.md](home.md)) is a long-lived mode whose **clean exit is `0`** (a second Ctrl+C inside the arming window, or Ctrl-D on an empty prompt), unless a hosted run's leg is live, when the exit-guard card opens first ([home.md](home.md#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)), or a run the Home hosted ended with a workflow safety fact, when the exit code is that fact's `5`, `6`, `7` or `8` (see the Home row of the table above). A chat launched from inside the Home has its own exit code `4`, which the **Home loop consumes** — a chat ending returns to the Home, never leaked. An external signal to the Home runs teardown then exits the conventional `128+signo` (**`130`** SIGINT / **`143`** SIGTERM) so a pipeline still detects the interruption.

## CI/CD usage

The CLI is designed to run inside pipelines. A typical pattern: install globally, provide the API key via the OS keychain or an environment variable, and run with `--json` for parseable output.

```yaml
# illustrative CI step
- run: npm install -g relavium
- run: relavium run .relavium/code-review.relavium.yaml --input file=src/index.ts --json
```

A workflow whose agents declare a **`stdio` MCP server** will not spawn one in a pipeline: there is no one to
ask, so it exits `2` and prints each server's digest. Review each program, then authorize it per invocation —
see [Local MCP servers need consent](#local-mcp-servers-need-consent).

```yaml
- run: >
    relavium run .relavium/code-review.relavium.yaml --input file=src/index.ts --json
    --allow-mcp-stdio v1:9f2c…
```

For a complete walkthrough (key handling, gates, artifacts, exit-code checks), see [run-a-workflow-in-ci.md](../../tutorials/cli/run-a-workflow-in-ci.md).

## Phase 2 note

> In Phase 2, `relavium` gains cloud-mode commands (e.g. `relavium auth login` via OAuth Device Flow, and switching execution to the cloud). The engine interface is identical in both modes — the CLI requires no code changes to target cloud execution. See [../portal/api-reference.md](../portal/api-reference.md) and [../../architecture/cloud-phase-2.md](../../architecture/cloud-phase-2.md).

## Qualified usage and cost totals

Open **Usage & cost** with `/cost`. The recorded model total includes net
input, output, cache reads and writes. Reasoning already counted in the
output counts once. A worker can contribute to observed usage without
consuming the chat token budget. The footer shows the chat cap separately.
Check the exact saved input and output against that cap in `/cost`.
The model rows show recorded amounts. An estimate is listed separately
and never increases recorded spend.

| What you see | How to read it |
|---|---|
| **No recorded usage** | The chat has no settled usage record. A request can reach a provider and be refused before it returns any usage. |
| **No model calls** | The workflow record confirms no calls. A recorded zero-token call has its own count. |
| **Usage pending** | The node or attempt has an outstanding call and no known token counts yet. |
| **Usage unavailable** | The node or attempt has a missing usage record with no known token counts. A provider can also confirm a zero count, which appears as a number. |
| **Known tokens · incomplete** | The number covers the attempts with usable records. Check pending or unknown usage before relying on it. |
| **Price unknown** | Token records can still be available. Use [Agents & budgets](settings.md#agents--budgets) to inspect limits. |
| **Est.** | The amount uses recorded rates. A recorded estimate can include token charges for a call whose other rates are missing. The report counts fully priced calls separately. Check your provider for billing and balance. |

`/cost --receipts` shows receipt evidence. Releasing a held estimate through
`/cost --release` leaves provider receipts, recorded usage and the configured
limits in place. Opening the report again checks current evidence without
sending a message. Resume and model changes use the saved coverage.

Numeric machine totals contain known recorded amounts. Read `usageCoverage`
and the separate price fields with them. See the
[seam](../shared-core/llm-provider-seam.md#6-usage),
[event contract](../contracts/sse-event-schema.md) and
[database contract](../shared-core/database-schema.md).

## Proposed Wave 3 CLI compatibility

**Approved design, partially implemented on `development` — 2026-10-17.**
[ADR-0110](../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md)
was approved by the maintainer. Step 6 implements the pure flag/error/observation
and ownership substrate, descriptor-derived current Commander grammar and the
compatible model projection. Its discovery DTO is available as a pure function;
production JSON help, aliases, pricing spellings, output categories and consent
remain Step 10. Step 7's lazy entry and installed package are independently accepted. Step 8a
implements minimal storage-origin adapters and defensive runtime projections,
and adds an inert native invocation foundation. Product fatal/native/terminal
activation is [independently accepted in Step 8d and whole Step 8](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17)
on `development`. The remaining Step 10 behaviour described in this proposed
section is still unshipped. Earlier sections describe current behaviour unless
stated here.

### Diagnostic policy

Resolve one policy before runtime imports. `--quiet` plus `--verbose` is exit 2.
Either explicit flag wins over the environment; absent flags use verbose only
for exact `RELAVIUM_DEBUG=1`, otherwise normal. The older any-defined predicate
is intentionally narrowed. JSON selects representation independently; CI/TTY
select interactivity, never implicitly JSON.

| Output category | Quiet human mode | JSON mode |
|---|---|---|
| Requested result, assistant answer, help/version, log/list/output data | Preserve | Preserve every contractual record |
| Final outcome/cost/usage/estimate/unpriced qualifications; approval, warning, denial, receipt/effect/ownership disclosure and remedy | Preserve | Preserve existing data/structured stderr diagnostic |
| Decorative banner/spinner/progress and optional informational notice | Suppress at owner | Never remove actual events; optional noncontractual notices may be suppressed |
| Deprecated alias | One bounded compatibility warning, preserved | One structured stderr notice, no extra stdout record |
| Verbose detail | Quiet disables it | Bounded safe structured detail, never a human stack dump |

Every production write/render owner needs an explicit category. Do not globally
filter IO or implicitly approve a prompt. Reasoning follows its existing content
control. Verbose exposes only owned fixed classifications and bounded validated
frame locations, with no stack first-line message, arbitrary cause/detail, argv,
request or credential text. Unknown throws, projection/getter faults and broken
sinks fall back to a fixed message; do not coerce arbitrary objects. Infrastructure
and unclassifiable faults use the same fixed diagnostic at every verbosity; their
message does not suggest that `--verbose` exposes additional detail. The bounded
safe-detail policy still applies to diagnostic categories that provide owned metadata.

Frame syntax alone is not provenance: Error.stack is writable. Emit only an exact
owned shipped-artifact/source-file identity from a pure static/build-generated
allowlist, as its canonical relative ID plus bounded positive line/column.
Drop function labels, absolute install/user paths, URL queries/fragments,
eval/anonymous/sourceURL and unknown/external frames. Do not open maps/config or
inspect causes to validate frames. Early failures with no owned match get fixed
classification only. Bound descriptor-safe stack acquisition and parsing; hostile
accessor/proxy/coercion faults produce no detail. Include arbitrary canaries in
syntactically valid frame paths as negative controls.

### Failure classification and remedies

When a host fault prevents even local delivery of a final result, the CLI
reports `terminal_uncertain` and exits 1. A prior pause does not establish a
resumable outcome. Inspect the log and any external changes before retrying.
There is no confirmed takeover or promised outbox retry. Receipt and effect
obligations retain precedence.

These are CLI dispositions, separate from engine ErrorCode. One closed
`CliErrorCode`/classification authority in the pure process layer owns the new
`cli_internal`, `output_unavailable`, `storage_unavailable` and
`config_write_refused` codes. A local MCP launch without a usable consent gate
reports `mcp_consent_unavailable` (exit 9) and starts the same bounded
shutdown as other infrastructure failures. Restore the interactive consent
path before retrying. ADR-0112 does not create a parallel error union.

| Surface / origin | Proposed disposition |
|---|---|
| Workflow run/gate/budget resume: actual terminal or pause | Existing 0/1/3; actual RunHandle health has the precedence below |
| Chat/chat resume: classified failed turn / deliberate end | Failed turn stays in the REPL; deliberate end is 4. No invented session 5–8 health channel |
| Home: clean shell end / nested chat end / terminating external signal | Existing 0; consumes nested 4; actual signal 128+signo absent stronger observed disposition |
| Standalone agent: actual turn outcome / terminating external signal | Existing 0/1; actual signal 128+signo absent stronger observed disposition |
| Management/meta success / known operational failure | Existing 0 or classified 1; invalid invocation/schema remains 2 |
| Typed corrupt/unreadable history or known departure-unacknowledged | Existing known operational 1/remedy, unless actual workflow health overrides |
| Owned storage boundary: a DbOpenError with owned storage provenance, or filesystem EACCES/EPERM/ENOSPC/EROFS | Fixed `storage_unavailable`, operational 1; correct permissions/capacity before retry. Native import/ABI failures retain infrastructure 9, including constructor-time failures wrapped as open_failed. No arbitrary cause text |
| Failed-output/EPIPE/write acknowledgement on any surface | Fixed `output_unavailable`, exit 9 unless actual stronger workflow health overrides |
| Missing local MCP consent gate | Fixed `mcp_consent_unavailable`, exit 9 subject to the same workflow precedence |
| Unexpected CLI throw, invariant, native import/ABI or other wiring failure on any surface | Fixed `cli_internal`, exit 9 unless actual stronger workflow health overrides; never chat-end 4/Home success |
| Recoverable unhandled background rejection | Keepalive; upgrade only otherwise clean 0 to 9, preserve established nonzero outcomes |
| Fatal exception / rejected invocation | Stop admission and enter one bounded fatal shutdown; compute disposition from actual observations |

Do not remap broad `CliErrorCode.internal` wholesale. Inventory each constructor,
catch and direct forced-exit site before integration: workflow/gate departure,
agent-run catch, chat slash/export/workflows/cost/doctor/compact and rebuild catches,
Home initial/submit/clear/reseat arms, persister backstop and signal/force-quit
paths. Known operational refusal stays inline where supported; unexpected faults
must reach the invocation coordinator even if a balanced internal turn event was
emitted first. That engine event alone cannot convert an escaping CLI fault to
an ordinary turn outcome. Programmer-invalid DB URI is not a normal CLI
storage-open failure; preserve its API validation boundary. Operational 1 after
admitted work (including session publication/join failure) does not prove absence
of paid/effectful work: retain inspect-before-repeat advice before correcting the
storage issue. No healthy session receipt is inferred from its numeric exit.

The Step 6 source inventory distinguishes the twelve existing literal
`CliError('internal', ...)` constructors before runtime integration:

| Existing owner | Count | Step 8 disposition |
|---|---|---|
| [Acknowledged stderr writer](../../../apps/cli/src/process/io.ts) | 1 | Output 9; a failed sink cannot acknowledge itself |
| [Run departure](../../../apps/cli/src/commands/run.ts) and [gate departure](../../../apps/cli/src/commands/gate.ts) | 2 | Known operational 1, subject to actual workflow health |
| [Media maintenance](../../../apps/cli/src/commands/media.ts) | 1 | Split actual storage 1, output 9 and unexpected 9 at their originating boundaries |
| [Session export writer](../../../apps/cli/src/chat/export.ts) | 1 | Owned storage 1; preserve target-shape/existence refusal 2; unexpected 9 |
| [Missing MCP consent wiring](../../../apps/cli/src/engine/mcp-servers.ts) | 1 | Infrastructure 9 before spawn |
| [Job-control setup/disposal](../../../apps/cli/src/render/run-job-control.ts) | 2 | Infrastructure 9, with attempt-all cleanup and primary/health priority |
| [Terminal suspension invariants](../../../apps/cli/src/render/suspend.ts) | 4 | Infrastructure 9; existing busy/no-renderer recoveries remain separate |

The same inventory tracks workflow/gate/driver catches, every AgentSession/Home
construction, submit and replacement catch, history/forced-exit and storage
owners. The nine current CLI native-DB open invocations are four dispatch sites,
three history helpers, gate resume and model pricing; the shared opener definition
is not a tenth invocation. Minimal origin adapters land in Step 8 and the sole
opener refactor remains last in Step 18. Best-effort catalog/overlay/outbox reads,
ordinary doctor results and explicit benign engine races retain their recovery
policies. Caught unknown faults and forced-success fallbacks require explicit
coordinator routing; a blanket catch or broad internal-code rewrite is insufficient.

Classify native storage errno only at the actual owned I/O boundary, not by
examining arbitrary provider/plugin objects or private cause trees. Recognize
actual typed DbOpenError without importing DB through the lightweight entry.
The lazy runtime adapter supplies its classification. `DbOpenError.open_failed`
alone cannot distinguish storage failure from an addon/ABI load inside the native
database constructor; the actual creation boundary must supply that provenance.
Existing CLI open wrappers
that label runtime permission/capacity failures invalid invocation/2 deliberately
move to operational 1. Step 6 defines this mapping and Step 8 installs minimal
boundary adapters; Step 18 centralizes them after all callers have moved.

#### Step 8a origin adapters

The runtime classifier queries the read-only
[`@relavium/db` storage-origin fact](../shared-core/database-schema.md#node-client-failure-provenance).
A public `DbOpenError('open_failed', …)`, a copied error, an errno-shaped object
or a convincing cause does not establish storage origin. The CLI's concrete
directory-creation, permission-hardening, export-write and native editor temporary-directory/private-transcript-write operations classify
`EACCES`, `EPERM`, `ENOSPC` and `EROFS` at those owned native calls. Shared local
opening, run/gate opening and history helpers preserve these dispositions;
centralizing all openers remains Step 18.

Recognized storage failures project the fixed `storage_unavailable` message
and operational exit 1. Unexpected native constructor/import/ABI failures and
unknown throws project fixed `cli_internal` and exit 9. Runtime projection
uses own data descriptors; reflection/accessor faults fall back to the same
fixed infrastructure diagnostic without incoming message, cause or coercion.
Exit classification comes from the CLI policy, not a mutable error exit field.
Typed history corruption/unreadability, including the shared checkpoint suspension-corruption family, and known run/gate departure failures
retain operational 1; URI/API validation, authoring and known maintenance
refusals retain their existing invocation disposition.

Session export preserves target existence/shape refusal 2. Media maintenance
classifies maintenance failures before rendering its result; a failed result
write is `output_unavailable`/9, not a storage or maintenance refusal. Failed
acknowledged diagnostic writes also use `output_unavailable`/9. These boundary
changes do not yet connect every command's escaping fault or forced exit to
the invocation coordinator.

A sticky observation record computes this total priority on return **and throw**:
actual workflow health **8 > 7 > 5 > 6**, then fatal/output infrastructure **9**,
then an actually terminating external signal **128+signo**, then ordinary outcome.
5 and 6 remain the existing terminal-uncertainty versus fencing dispositions, not
new session statuses. First workflow SIGINT remains cooperative run cancellation
(normally 1); a raw-mode chat's second Ctrl+C inside the arming window remains the deliberate end 4 (the first interrupts the turn and arms, ADR-0115). The recoverable
background net is the separate keepalive rule in the table.

The first termination request latches admission-stop and one cleanup operation.
Later observed faults may upgrade the final disposition, never duplicate cleanup,
renew a deadline or downgrade 9 to a signal/session-end result. A fault first
observed after synchronous process exit cannot be included retrospectively.

Exit **9** means CLI infrastructure could not complete reliably, including output
delivery. It does not say the workflow failed. `cli_internal` and
`output_unavailable` distinguish unexpected failure from classified broken output.
After admitted paid/effectful work, **do not automatically repeat it**: inspect
logs/ledger and external targets before recovery. It certifies neither absence of
work nor receipt durability. Session surfaces expose stop/join and retained
publication failures, not RunDeparture health; their 9 remedy carries the same
uncertainty. If stderr fails, no diagnostic delivery is claimed; stdout is never a
fallback diagnostic sink. Node may itself exit 9 for invalid runtime arguments
before this entry runs; a CLI diagnostic distinguishes the handled case, not its
numeric value alone ([Node exit codes](https://nodejs.org/docs/latest-v22.x/api/process.html#exit-codes)).

### Invocation owners and fatal ordering

**Step 8d activation independently accepted on `development`.** The [acceptance register](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17)
records exact-source reviews, security and platform evidence. The registry
exposes read-only termination and remaining-budget observations so an
explicitly installed native adapter can react to autonomous owner failure.
The adapter observes both real output streams and uses the same absolute
three-second infrastructure budget through owner joins, registered terminal
restoration and final diagnostic acknowledgement. Later observations can
upgrade disposition or shorten that deadline; they cannot renew it. Fixed
human/JSON diagnostic formatting does not inspect a thrown value, stack or
cause, and stderr failure has no stdout diagnostic fallback.

The successor background observer keeps the process alive, emits at most five
fixed failure records plus one suppression record, and upgrades only an
otherwise clean exit to 9. Existing nonzero outcomes remain intact. Importing
these modules installs no listeners. Product bootstrap explicitly installs the
coordinator and retains its actual loader/run root before entering deferred
modules. The root retires before finalization so cleanup cannot join itself.
An invocation-owned signal-custody lease leaves each actual surface's existing
first-Ctrl-C and suspended-terminal behaviour authoritative (a keyboard first Ctrl+C in raw mode is the interrupt keymap's, not a signal); the bootstrap
fallback covers loading, admission, metadata and post-surface gaps. Known runtime
errors are projected before returning to the pure entry. Escaping infrastructure
faults are observed before joins and diagnosed only after restored-terminal ACK.
Cumulative review, security and platform acceptance remain separate obligations.

One invocation-owned lightweight registry is installed before dynamic imports.
Owners register before admitting work and retire only after actual settlement.
Callbacks expose facts/capabilities specific to their owner, not a generic false
health object:

| Owner | Available observations / actions |
|---|---|
| Workflow | RunHandle departure/durability/terminal error; actual host joins and owned producer teardown |
| Chat/Home/standalone AgentSession | Cancel/stop and existing whenHostSafeToClose join; retain rejection/publication failure. No invented RunDeparture, 5–8 or healthy receipt inference |
| Management/maintenance command | Seal command admission, cancel captured input/probes and join actual raw work before releasing its database or maintenance resources. No AgentSession identity or workflow receipt health |
| Terminal renderer/input | Stop redraw/input and SIGCONT reclaim; restore raw/paste/mouse/cursor/alternate-screen custody |
| Native tool/MCP | Exact creation-specific registration, stop/join and the finite reap authority below |

Stop every owner even if one callback fails, before awaiting one of them. Release
terminal custody before the final fixed stderr diagnostic and its acknowledgement;
otherwise alternate-screen restoration can erase it. Restoration control bytes use
the existing terminal control sink, not diagnostic stdout. Keep host/DB close
behind actual joins; fatal process termination does not grant safe store close.

Model discovery preserves the distinction between its bounded public report and
actual SDK/transport completion. The management refresh and shared Home/chat
catalog port transfer their original work authority through the
[provider seam](../shared-core/llm-provider-seam.md#model-discovery--the-listmodels-capability-adr-0064),
as does each explicitly authorized model test. A completed or timed-out report cannot release
the database or signal custody while an admitted descendant remains pending.
Normal cleanup may still wait after reporting a timeout; no new deadline or
safe-close acknowledgement is invented.

The fatal deadline is three seconds from the first infrastructure fault, including
join, native helper/reap, restore and flush. Every callback/helper receives only the
remaining common monotonic budget; no serial per-owner renewal. An already earlier
bounded signal teardown can shorten it, never extend it. It is a responsive-event-
loop backstop, not preemption of blocked JS/native work; native tests require an
external watchdog. Normal receipt joins retain their actual protocol. A timer
never acknowledges an owner. After expiry no unbounded async helper starts;
finite nonawaited exit cleanup cannot certify native closure.

Step 6's registry observes a creation-owned retirement promise separately from
stop/join/reap attempts. Rejected or malformed retirement retains the owner;
attempt completion and budget expiry never remove it. Successful retirement may
carry a fixed failure classification, releases retained owner closures and keeps
only bounded sticky classifications. Registering an idle session does not call
its host-safe-close barrier: the runtime adapter first seals future admission,
then joins actual lifetime work. Reentrant close requests share one operation;
all stops enter before any join. Terminal restoration can progress while another
owner's join is pending. Failure classification consumes the same absolute fatal
budget. These are pure protocol controls, not native-close or store-close proof.

A stop adapter synchronously seals its owner and makes a finite cancellation
request even if an earlier owner consumed the budget. At zero remaining budget
it cannot launch a new async helper; a returned promise may only observe work
already started. Joins, restoration and reap helpers do not start after expiry.
This attempt-all cancellation rule grants no retirement or safe-close ACK.

### Session ownership implementation checkpoint

**Step 8d independently accepted on `development`.** See the [acceptance register](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17).
Standalone `agent run` now reserves its surface and host owners before asynchronous
input, consent or session construction. The original invocation owns captured
stdin cancellation, late builder adoption, producer/accounting joins, MCP cleanup
and the shared database tail. A rejected durability barrier, callback-reported
MCP close fault or database-close throw retains cleanup uncertainty; cancellation
and the common fatal deadline do not acknowledge those obligations. Classified
turn failures retain exit 1, invocation refusals retain exit 2, and unexpected
infrastructure failures use exit 9. This surface has no workflow health authority
to invent exits 5–8.

Interactive session MCP consent uses captured prompt streams and the host cancellation signal.
A late answer cannot append a grant. Prompt custody joins actual completion and
acknowledged cursor delivery; a fulfilled Clack prompt is not aborted again during
normal cleanup. Best-effort retention warnings retain their actual delivery tail
and output-failure classification. The optional builder ownership port preserves
accounting/publication failures across repeated host-safe-close checks.

One-shot `agent run` first consumes and closes its mandatory prompt input. Its
default MCP gate therefore has no remaining stdin prompt authority, even if
captured TTY metadata still says interactive. An existing persistent grant or
exact `--allow-mcp-stdio` digest can authorize the declared server; otherwise the
gate refuses with exit 2 before starting a client. An explicitly supplied host
consent gate retains its own authority; the default never reopens ambient input.

Fresh, resumed, cleared and reseated standalone chats, and every actual pending,
late or superseded Home chat, now retain their construction and post-build
persistence/view setup independently of the UI's selected session. Equal durable
session IDs do not identify an instance's cleanup. The shared database closes in
the surface's final cleanup stage, after host roots and transferred producer,
accounting, prompt, catalog and output work. Signal custody remains until that
cleanup succeeds; a failed database close cannot remove the original signal path.

Each actual Ink mount reserves custody before render, synchronously seals key,
paste, mouse and submit dispatch, and joins complete entered suspension and
job-control continuations before unmount and captured-input release. Native exit
and final control delivery are separate acknowledgements. The persistent chat
buffer retains all actual mounts and job bindings until their positive retirement;
no-Ink job-control custody covers old-host cleanup as well as rebuild. Control
delivery precedes native handoff and final buffer restoration precedes summary
publication. Every new final write checks the original remaining budget.

Home onboarding binds informational output and each select/password prompt to
captured streams. The installed spinner's ambient-input path is excluded; a fixed
notice supplies progress. Onboarding stores the key without sending a generation.
The host retains any separately authorized model check
after a visible timeout or cancellation. Every continuation rechecks admission,
including the provider command's internal post-secret-read boundary before keychain
and database mutation. Catalog discovery is joined before database cleanup and
checks admission before publication; unexpected local clock/key/publication faults
are observed before sibling discovery joins. Optional cache reads keep their
existing recoverable UI policy.

These contracts are covered by [Step 8d acceptance](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17), including complete
cumulative reviews, separate security and current required platform evidence. Home
post-chat snapshot failures reach the actual lifetime; ordinary slash notices
are suppressed after owned stop, including delayed doctor/compaction results and
export fault catches. Standalone shell rejection notices and directory-completion
results also recheck the live input seal before publication; an already-entered
native suspension still drains completely before unmount. Live classified refusals
retain their inline warning, and clearing local busy state does not authorize a
new notice. Home applies its permanent exit seal to deferred directory/file results,
shell results and model refresh banners before changing business state. Local busy
cleanup and already-entered producer/native joins still complete after that seal. The
[session substrate checkpoint](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-session-substrate-checkpoint--2026-10-16)
and [chat/Home checkpoint](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-chat-and-home-integration-checkpoint--2026-10-17)
record their historical implementation scopes; the final acceptance above closes whole Step 8.

### Management ownership implementation checkpoint

**Step 8d independently accepted on `development`.** See the [acceptance register](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17).
Management dispatch and the separate media-maintenance route reserve a command
owner before entering work. Provider verification and both model-refresh axes
retain actual operations beyond early report/failure results. Their original
signal and admission checks prevent credential, catalog and output publication
after stop. Captured secret input reserves close observation before iterator
acquisition and joins actual native close on success, early refusal and failure,
separately from `iterator.return()` or a cancellation/destruction request. A
partially acquired iterator cannot retire the command or release its database
while the consumed pipe remains live. A public `closed` flag does not establish
close delivery; an unobserved preclosed source retains cleanup uncertainty.
TTY refusal remains before consumption;
non-native iterable sources retain their separate awaited-return contract.
Headless plain/JSON chat likewise owns partial native readline construction and
retains entered driver continuations through final callback removal and input
pause. Deep-doctor probes belong to their actual chat/Home host;
an ordinary failed probe remains a report, while its still-running producer
remains owed.

Command database cleanup follows roots and transferred work, with independent
releases entered before any join. A failed close retains uncertainty and signal
custody. Short resolver/pricing reads keep synchronous close-before-next-open
ordering and retain their exact close capability if release fails; classified
operational pricing refusals may still degrade. This is lifecycle integration,
not the later sole-opener refactor.

The original command, workflow or session surface captures a database's actual
close capability before native setup, including partial acquisition through
injected production openers. Returned wrappers cannot replace that capability.
Release follows the owner's existing host/root/tail joins and precedes removal
of its signal custody. A failed or unobservable release retains the same original
finite-exit obligation. SQLite construction details have their canonical home in
the [database contract](../shared-core/database-schema.md#concurrency--transaction-behavior).
Optional pricing reads may degrade a classified operational storage refusal;
unknown acquisition faults and failed native cleanup remain infrastructure 9.
A later successful release permits retirement without erasing an earlier
infrastructure observation.

The standalone create wizard binds installed Clack prompts to captured streams
and checks admission between answers and before writing. Its already-entered
terminal restoration uses the original captured control capability, separately
from guarded business output. No deadline certifies input, terminal or database
release. Bootstrap/caught-fatal activation and management ownership are covered
by the final [Step 8d acceptance](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17); earlier implementation checkpoints
retain their historical scopes.

### Workflow and terminal ownership

Optional terminal effect retention and media GC check the original invocation
remaining budget immediately before new maintenance. At zero they leave rows and
bytes for a later eligible pass. An already-entered media sweep remains joined,
including every entered grace/orphan deletion and CAS-shard enumeration branch
when a sibling rejects. A synchronous deletion-entry refusal stops new entries
but still joins previously entered deletions. Only then may the original failure
reach the best-effort caller; an aggregate rejection alone never acknowledges
sibling completion. This skips no engine, receipt, input, MCP or native
database-close acknowledgement and never resets the absolute termination deadline.

**Step 8c independently accepted on `development`.** The
[acceptance register](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8c-acceptance--2026-10-16)
records exact reviewed-source, causal, CI and platform evidence.
Workflow `run`, human-gate resume and budget resume reserve their workflow and
terminal owners before asynchronous preparation. The command explicitly activates
the existing single fallback observer before native creation; an autonomous native
fault needs no later business rejection or signal to start physical termination.
Activation alone starts no timer, and ordinary retirement grants no physical-exit
authority. One signal subscription covers
secret input, consent, MCP discovery, engine construction, execution and actual
cleanup. First SIGINT requests cooperative cancellation; a second SIGINT or
TERM/HUP/QUIT uses the invocation's single finite-exit capability and unchanged
absolute budget. A late engine/handle is adopted before further work and drains
without acquiring new input after stop. A late consent answer cannot append a
grant or enter secrets, MCP or business work.

A successfully constructed MCP client returned after stop, and the finalizers
of `run`, human-gate resume and budget resume, share the invocation's original
remaining budget. At zero they retain the unacknowledged client and database
obligations without entering another asynchronous SDK close. A close entered
before expiry still needs its actual acknowledgement before history can close
and signal custody can be removed; neither expiry nor a cancellation request is
that acknowledgement.

The driver keeps one primary reader across prompts. Actual departure health can
progress while input is held; a rejected reader is never positive primary done.
Publish actual money/effect/terminal health before rendering, finalization and
maintenance can throw. Typed ownership-loss diagnostics retain their existing
remedy. Stronger actual health wins over an opaque CLI fault; a competing
infrastructure fault wins over ordinary success or invocation refusal. No timer,
cancel request or iterator rejection grants permission to close history.

Native prompt and Ink acquisition uses the invocation's captured input and
stdout. A partially allocating renderer or job-control constructor transfers
cleanup custody before native entry. Permanent stop prevents remount, redraw and
SIGCONT reclaim, then independently attempts actual prompt/input/listener release
and acknowledged cursor restoration. Prompt rejection or a missing Ink handle
after a failed mount is not a release ACK. A remount already entered before stop
must settle and release its final native state. JSON/CI/plain output acquires no
TTY job-control or cursor custody merely because stdout has a TTY flag.

Run/gate self-stop failures reach the original workflow owner before reversible
listener recovery consumes them. An unexpected fault selects infrastructure 9
and seals business rendering and reattachment; an already classified self-stop
refusal retains its recoverable outcome. Ownerless bindings keep their existing
recovery behaviour. A failed self-signal supplies no native-release or cursor
delivery acknowledgement.

MCP manager close failures can arrive through its callback even when `close()`
fulfills. They retain the MCP/workflow obligation and keep DB close behind actual
cleanup. An opaque database-close throw also supplies no release ACK; already
durable workflow results remain intact while the CLI records its lifetime fault.
Secondary warnings remain fixed and value-free. Known operational errors retain
their classifier; unknown cleanup failures do not silently become success.

The first owned infrastructure fault starts the common three-second backstop
immediately, including when cleanup holds the rejection from the outer catch.
Retained terminal cleanup starts that bound even when the original operation has
a known operational classification. The terminal retains its own release ACK;
this does not mark an already-safe workflow as unacknowledged. A positively
native-free constructor refusal keeps its ordinary classification.
The native bootstrap takes the original observer, deadline and physical-exit
latch before runtime entry, invalidating any queued fallback completion. Actual
terminal restoration and the sole fixed final diagnostic require native ACK
within the unchanged budget. A background-only selected exit 9 does not become
a fatal shutdown merely because a completed surface returns it. Whole Step 8 is
[independently accepted](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17) with its cumulative review, security and
actual-platform qualifications.

### Native crash teardown scope

**Step 8b independently accepted on `development`.** Actual process,
OS-helper, editor and stdio MCP creation paths now receive the original invocation's
native controller through run/resume, standalone chat, one-shot agent and Home
builders, including pending/replaced builds. Construction is inert. Each actual
creation registers before asynchronous facility verification and rechecks
admission before native entry. Actual target and cleanup-helper close remain
independent retirement obligations; command rejection and successful cancellation
requests supply neither acknowledgement. Standalone clear/reseat also preserve
the already-captured MCP consent gate.

One removable invocation-bound exit callback iterates the existing registry's
active native capabilities. There is no completed PID/group history or independent
product MCP reaper collection. Workflow routing follows the ownership section
above; Step 8d implements the corresponding session/management lifetimes and
activates the product coordinator. Source fixtures retain their separately
attributed explicit foundation tests; those fixtures alone do not certify product
activation. Workflow/session/terminal retirement and safe DB close have separate
acknowledgement obligations, covered by the accepted 8c/8d integration above.

| Creation owner / platform | Permitted finite teardown |
|---|---|
| POSIX run_command | Its explicitly detached owned process group; retain the group token through bounded final reap even if the leader closes |
| POSIX SDK-backed MCP | Its owned live PID only; SDK spawn is not detached. Never cast PID to negative PGID or kill the CLI's group; descendants are unclaimed |
| Other POSIX child | Only the creation-specific PID/group authority actually registered; no ambient scan |
| Windows supported child/MCP | Verified absolute taskkill with fixed `/PID <owned-live-root> /T /F`, shell=false; no cached closed root or image/remote/wildcard selectors |

Resolve [taskkill](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/taskkill)
from the trusted OS installation root, canonicalize/verify that fixed regular
executable before tool/MCP spawn; never use workspace/PATH or model-supplied roots.
Missing/invalid facility refuses Windows subprocess admission, with a fixed
remedy. The OS root is trusted launching environment, not protection against an
already hostile launching user/process. The helper is itself owned and its runtime
fits the same remaining deadline; a successful request is not target close ACK.
Its ordinary operational request limit is fixed at entry, independently of a
later fatal deadline. Owner-scoped budget notifications only shorten/cancel that
already-entered helper; expiry without a numeric deadline is zero remaining time.
They cannot create another helper or renew either bound. Helper failure retains
the fixed infrastructure diagnosis and permits only finite cancellation of the
already-owned root/helper while their actual close remains owed. If the root
finished cooperatively before a nonzero taskkill result, that closed/now-absent
root does not create a new failure. Finite process-exit cleanup launches no helper
or normal asynchronous shutdown, including when its own cancellation attempt fails.

Use actual owner close observations. MCP's latched live PID list alone is not a
ChildProcess handle or race-free liveness proof: a narrow owner adapter must expose
its known-close/lifetime state, gate fallback on current ownership and perform a
best-effort immediate liveness check. Preserve PID-reuse uncertainty. A closed
Windows root cannot be used for `/T`; an explicitly created POSIX group may still
need final reap after leader close, but bounded PGID retention is not reuse-proof.
Escaped/reparented/detached descendants and PID/PGID races are uncontained; do not
claim universal no-orphan behavior. Existing M/N isolation remains its own work.

Required native controls distinguish POSIX group versus MCP PID, leader/root exit,
actual close versus request, competing faults/signals, hostile Windows PATH,
invalid facility, timeout and both failed sinks. Full Windows job-object/native
containment would require a separate approved decision; none is added here.

### Discovery DTO and one descriptor authority

The new CLI-only DTO is `{ type: 'command_manifest', version: 1, path: string[],
globalOptions: OptionDescriptor[], commands: CommandDescriptor[] }`. Root uses
an empty path; command help resolves aliases then returns the canonical selected
subtree including its executable/group root and descendants. Authored descriptor
order is stable. No internal executor loader paths or functions are serialized.

| Descriptor | Required contract |
|---|---|
| Command | Canonical `path: string[]`, description, existing effect/label metadata, `availability: 'implemented' \| 'not_implemented'`, aliases, ordered positionals/options, `allowExcessArguments: boolean`, and optional stable `executorId`/existing `modeScope` |
| Alias | Explicit token `path`, `deprecated: boolean`; canonical and flat paths register separately |
| Positional | Name/binding key, scalar value type, required, variadic, description |
| Option | Binding key, canonical flag spelling(s), deprecated spellings, value arity (none/required/optional), mandatory-presence `required: boolean` (distinct from value arity), placeholder/type where applicable, repetition (single/repeatable/variadic), negation, description, existing default where applicable and conflict bindings |
| Global option | Same grammar plus position-independent scope; include help/version and extraction-owned flags |

A container can also execute, as chat/gate/models do. Optional executor binding
does not force a leaf/group exclusive union. One enriched descriptor registry
derives Commander grammar, this DTO, help and legacy `COMMAND_MANIFEST`; the
legacy strict alias-free model projection and stable IDs remain compatible.
Finite lazy executor bindings are checked both ways against descriptors.
No second authored list of commands/arguments is permitted.

Canonical paths are `chat resume`, `chat list`, `chat export`; flat aliases keep
working. Canonical pricing flags are `--input-price` and `--output-price`, with
old `--input`/`--output` deprecated. Preserve separate source-spelling presence
until conflict checks; both spellings for one quantity refuse even when equal.
Only then normalize to stable executor/model binding keys `input` and `output`
and existing decimal parsing. Model DTO calls are not shell alias usage. Workflow input,
reserved standalone-agent input and gate payload meanings stay command-scoped.
All product-generated remedies/examples use canonical pricing/chat spellings;
retained aliases do not cause the product to recommend its own deprecated syntax.

Explicit `--help --json` (including `-h`) prints one DTO and exits 0, without
services. Resolve known command/subcommand/alias grammar and `--` terminator;
help may omit required values/positionals but cannot excuse unknown grammar.
`--version --json` and bare `--json` remain human meta output. Unknown
commands/options/excess args/value errors use fixed stderr hints, no arbitrary
token echo or Commander suggestions. JSON last-resort errors are structured too.

### Key removal and durable log preservation

`provider remove-key` prompts only when stdin **and** stdout are TTY, JSON is
off and CI is off. Prompt defaults no; `--force` skips it. Headless without force
refuses with exit 2 **before DB/keychain construction**, and direct command-core
calls enforce consent as well. Decline/Esc/prompt cancellation exits 0 without
deletion; actual process signals retain their contract. Check abort/admission
again after awaited consent immediately before synchronous delete. Preserve
keychain-first/reference-clear order and truthful absent-key result, without
claiming a cross-store transaction. Never read the credential for confirmation.

G15 is refuted as a current shipping defect. Preserve human durable-event replay
and actual JSON stored sequence/gaps. The engine/store/log regression must prove
live fragments are emitted live but absent from durable history; no token
coalescer or new persistence is authorized by that historical finding.


#### Step 8d passive consumers and editor preparation

Surface-owned session view/printer/JSON callbacks observe an unexpected failure
through their original invocation before passive bus isolation can consume it.
The callback seals before cancellation reentry; the core bus keeps its listener
isolation. Headless business writes use the captured output origin, while entered
terminal restoration retains its independent original capabilities. Actual producer,
accounting, native close and output delivery remain independently owed.

The native editor temp helper observes unexpected creation/write failures before
partial removal can hold. Its existing classified `EditorOutcome` compatibility
contract remains: missing editor and known operational refusals stay inline;
unexpected native faults select infrastructure 9 through the original owner.
Actual spawn ENOENT/EACCES remain inline only at concrete spawn origins. Rejected
admission after ordinary stop is separate from a native spawn fault. Partial-removal
failure reports cleanup uncertainty while retaining the exit net and original
primary failure; observation does not acknowledge cleanup. Ownerless compatibility
callers retain the existing outcome contract.

A completed export's auxiliary provenance-row write remains best effort. Timestamp
construction is outside that recovery scope, so an unexpected clock/format fault
cannot become successful provenance recovery or cause a second scaffold write.
Checkpoint loading likewise preserves original causes: typed inconsistent history
remains operational 1 with inspection advice; an unexpected driver/wiring failure
selects infrastructure 9 before original-owner cleanup.

Budget, unpriced-model, withheld-effort and passive-error notification callbacks
are bound at shared session-runtime creation to that actual host's owner. A failure
in notification output or view publication is observed before advisory recovery;
it stops further business admission without disabling captured terminal restoration.
Successful passive-error reporting keeps its existing recoverable policy: the
reported error argument alone does not become an infrastructure fault. Ownerless
embeddings keep their callback compatibility. Missing local-MCP consent wiring
uses the existing fixed infrastructure-9 classification before any native start;
ordinary consent refusal and known cancellation retain their distinct outcomes.


### Cooperative session finalization and passive notifications

Normal owned JSON chat finalization (EOF, `/exit`, `/cancel` and first cooperative
SIGINT) publishes the real synchronous `session:cancelled` while its original
subscriber/output capability is still admitted, then seals further work in all
cases. It observes the original persister refusal before waiting for producer tails.
This terminal is not a provider/accounting/native cleanup acknowledgement: those
actual joins still precede writer and database release. Fatal registry stopping
seals admission before cancellation; cooperative finalization does not reopen an
already-stopped callback or permit postfatal business output. A terminal-output
failure retains the existing `output_unavailable` disposition and its private cause.

Workflow effort, unpriced-model/modality and legacy-media-hold notifications bind
to the original command lifetime before entering passive core recovery. The
notification's own sink or formatter failure is observed before that recovery,
seals reentrant delivery, and selects existing infrastructure disposition `9`
unless actual workflow health `8 > 7 > 5 > 6` takes priority. Healthy warnings and
successful reporting of an existing passive error retain their established
behaviour. This does not turn the reported argument into a new fatal fault or
replace captured terminal-restoration capabilities. Actual producer, receipt,
input and native cleanup joins remain required.

Deferred-checkpoint privacy notices use the original invocation's captured stderr
and retain the actual delivery operation independently of the opened database.
The successful open still transfers its connection to the caller; notice failure
neither closes that connection nor repeats maintenance. A synchronous write fault
seals invocation admission before the opener returns, and an asynchronous fault
is observed when its delivery rejects. Both retain `output_unavailable` and exit
`9`, subject to the same actual workflow-health priority. Database closure, stop
requests and deadline expiry never acknowledge a pending notice delivery.
Ownerless library calls retain their existing best-effort behaviour. A custom
opener delegating to the default factories forwards the explicit notice context,
alongside its existing native-close handoff.

Resumed chat and Home effect disclosures bind publication, render acknowledgement
and fallback stderr delivery to the original session owner before advisory
recovery. Failed publication retains the audit rows and selects
`output_unavailable`; an entered delivery remains owned until its actual
settlement. Run/gate and one-shot retention warnings use their original command
or session owner in the same way. A maintenance refusal with successful warning
delivery remains best effort, and stopped one-shot cleanup still sweeps only its
committed rows. Neither database closure nor an outer recovered helper promise
acknowledges a pending notification. Ownerless library calls retain their existing
best-effort behaviour.

Home controller notifications observe their own unexpected listener failures through
the original Home invocation before palette or other advisory recovery. Bare-Home
`/doctor` retains its complete entered report operation through formatting and final
publication; exiting Home does not acknowledge a still-pending report. Unexpected
formatter, report or listener faults select infrastructure `9` with private original
causes, while known diagnostic-check refusals remain an inline report. An obsolete
report still cannot overwrite a newer prompt or session. Ownerless controller
embeddings retain their existing compatibility behaviour.

Compaction disclosures bind their complete returned publication or render-flush
operation to the original host before core starts waiting for acknowledgement.
Cancelling compaction may release its interactive wait and unused admission; the
entered delivery still precedes host retirement and shared database closure. A
late publication or flush fault reaches that original owner even after the
compaction result is consumed. Unexpected faults select infrastructure `9`, and
native sink refusal retains `output_unavailable`. An operation
abort permits a subsequent turn but cannot restart the cancelled summary request.
Full owner stop refuses notices that have not entered. Fresh, resumed, cleared,
reseated and Home hosts share this boundary; absent callbacks and ownerless
embeddings retain their existing behaviour, and one-shot execution gains no notice.

Home onboarding observes an unexpected raw-input release or reclaim failure through
the original invocation before reversible job-control recovery consumes it. The
original private cause selects infrastructure `9` and stops further business entry;
a classified operational refusal retains its existing inline behaviour. Failed
reversible mode changes supply no final terminal-release acknowledgement. The
original prompt and full cursor delivery must still settle before terminal and
shared database release. Ownerless embeddings retain their existing best-effort
recovery, and the finite process-exit restoration net grants no cleanup ACK.

## Proposed instruction, notes, skills, undo and one-shot entry points — MVP-5

**MVP-5 CLI commands.** Instruction, Notes, skills and undo commands are implemented on `development`. The decisions are
[0149 (the labelled context region)](../../decisions/0149-the-model-request-has-a-labelled-context-region.md),
[0151 (instruction files)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md),
[0152 (skills)](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md),
[0153 (Notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md),
[0154 (asking in `auto`)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md),
[0155 (undo)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[0156 (OS confinement)](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md),
[0157 (the type-ahead queue)](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) and
[0158 (the reviewer)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md).
The Unit 7 entry points, Unit 8 confinement behavior and Unit 9 reviewer are Proposed. See the
[MVP-5 plan](../../roadmap/phases/mvp-5.md) and its unit plans:
[3 (instruction files)](../../roadmap/phases/mvp-5/unit-3-instruction-files.md),
[4 (Notes)](../../roadmap/phases/mvp-5/unit-4-notes.md),
[5 (skills and rules)](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md),
[6 (undo)](../../roadmap/phases/mvp-5/unit-6-undo.md),
[7 (input and entry)](../../roadmap/phases/mvp-5/unit-7-input-and-entry.md),
[8 (OS confinement)](../../roadmap/phases/mvp-5/unit-8-os-confinement.md) and
[9 (the reviewer)](../../roadmap/phases/mvp-5/unit-9-reviewer.md). This section owns the **grammar, the registry rows, the
flags and the exit codes**; the behaviour behind each command is owned by [instruction-files.md](instruction-files.md),
[notes.md](notes.md), [skills.md](skills.md), [command-permissions.md](command-permissions.md) and
[chat-session.md](chat-session.md), and is linked, not copied. Names marked *(proposed — OD-CMn)* are this section's
smallest reasonable choice where the decision documents are silent; the owning unit's design review fixes them. The drafting-pass choices the maintainer has not yet ruled on are in [Awaiting the maintainer](../../roadmap/phases/mvp-5.md#73-awaiting-the-maintainer); the ids of this section are defined in [its open decisions](#open-decisions-of-this-section).

### What changes

| Area | Change | Behaviour owned by | Unit |
|------|--------|--------------------|------|
| In-REPL commands | New: `/context`, `/undo`, `/remember`, `/notes`, `/skills`. Extended: `/init` (Home), `/doctor` (an Instructions section) | [instruction-files.md](instruction-files.md), [notes.md](notes.md), [skills.md](skills.md), [chat-session.md](chat-session.md) | 3 to 6 |
| `relavium chat` | New flags `--model <id>`, `--provider <id>`, `-p, --print <prompt\|->` | this section | 7 |
| `relavium chat`, `chat resume`, `chat --continue` | New flags `--trust-instructions`, `--no-instructions`. The Home takes neither ([below](#the-instruction-flags)) | [instruction-files.md](instruction-files.md) | 3 |
| The reviewer (opt-in, off by default) | **No new command, no flag and no status segment** ([below](#the-reviewer-no-new-command)) | [chat-session.md](chat-session.md#proposed-instruction-consent-notices-notes-undo-and-type-ahead--mvp-5) | 9 |
| Shell commands | **No new shell command.** `relavium init`, `relavium agent run` and `relavium run` are unchanged and build no instruction bundle | [instruction-files.md](instruction-files.md) | — |
| Exit codes | **None new** ([the reuse table](#proposed-mvp-5-exit-codes)) | this section | 7 |
| Machine output | Two additive, lenient session events: `session:context_loaded`, `session:undo_applied` | [sse-event-schema.md](../contracts/sse-event-schema.md) | 3, 6 |

### Hosted workflow activity (2.6.N surface increment)

`/activity` takes no arguments and is available in the Home-hosted chat and a
stand-alone `relavium chat` (Inspect group, popup). It lists the chat's delegated
workers and inline runs, watches or stops the Home's existing operator-started
workflow, and reads their latest outcomes. It is available while a turn runs as an
inspection; after `chat resume`, settled work from the previous process appears
under **Earlier in this session** as a read-only summary. See
[the activity contract](chat-session.md#hosted-workflow-activity-in-chat)
for the keys and limits. There is no shell command or model-facing
execution grant.

### The in-REPL commands

A command is **chat-only** (stand-alone chat and the chat the Home hosts), **Home-only**, or both. The class is the
[surface class](surface-language.md) its placements declare. Every row below follows the existing rules: alias-free,
no shell remedy inside the TUI, a typed argument that only changes the session applies directly, and the `/` palette
runs the bare form.

| Command | Grammar | `effect` | Placement and class | What it does | Plain, `--json`, `-p` |
|---------|---------|----------|---------------------|--------------|-----------------------|
| `/context` | no argument. **One name and no alias** (there is no `/instructions`) | `read`: opening it changes nothing. `[a]` and `[t]` are keypresses inside the popup that **write the operator's consent ledger**, as `/permissions` is `read` while its `d` withdraws a grant ([`repl-commands.ts`](../../../apps/cli/src/commands/repl-commands.ts)); the class is an annotation that is never enforced | chats only; **popup** (a report) | The context report: what the model is given in its labelled region, tokens per section and per source, consent state, `[r]` reload, `[a]` approve an auto-accepted text, `[t]` withdraw an approval, `[c]` copy (the report as text: paths, statuses, counts and fingerprints, never file bodies; [instruction-files.md](instruction-files.md)) | prints the same totals and rows as a notice (stderr under `--json`); no `[r]`, `[a]` or `[t]` |
| `/undo` | no argument | `destructive` *(proposed — OD-CM1: an annotation, never enforced)* | chats only; **popup**, a flow `Check · Confirm · Done` | Lists the agent's file changes by undo turn. Reverting turn *k* reverts every later turn too. Per-file result: restored, deleted, moved back, **kept** because the file changed since, or failed. Its scope line is `Undo covers file-tool changes with a saved snapshot. It never covers commands.` ([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md), [chat-session.md](chat-session.md#proposed-instruction-consent-notices-notes-undo-and-type-ahead--mvp-5)) | `Undo is not available in this chat.` and nothing else |
| `/remember <text>` | `/remember [--global] <text>`: `--global` only as the first word, then **one rest-of-line text argument** ([the registry gap](#registry-gap-a-rest-of-line-argument)) | `write` | chats only; **instant** | Saves a note the person wrote, at once, in every mode and whatever `[notes].capture` says (the quote rule and the auto-save content gate are for the model's proposals, not for this). Project Notes by default, global Notes with `--global`. The result is **one 3-second notification** (`saved note · /notes`, or one `not saved · <reason>` line) and **never a transcript line**: the person asked and sees the answer. Bare `/remember` answers `Usage: /remember [--global] <text>`. The model's own auto-save is the other way a note appears, and that one **does** leave a transcript line, `saved note "<summary>" · /notes` ([chat-session.md](chat-session.md#3-notice-lines-a-closed-set)). Every other result string is [notes.md](notes.md)'s | runs on the plain and `--json` drivers (its one-line result is a notice, on stderr under `--json`) |
| `/notes` | no argument | `write` (the popup's actions) | Home, stand-alone chat, Home-hosted chat; **popup** | The Notes popup: Inbox, Project, Global ([notes.md](notes.md)); the detail of a note the model proposed shows `From your words: <quote>`. Keys: in the Inbox `[a]` accepts (a global proposal behind an armed `Enter` line), `[n]` dismisses and `[e]` edits; in Project and Global `[p]` pins or unpins, `[k]` keeps, `[e]` edits, `[m]` moves to the other scope (an armed line), `[d]` or `Delete` deletes (an armed `Enter` line, never a single key) and `[x]` exports this scope, the letter `/workflows` uses for export | one line of counts (`Notes: <p> in this project, <g> global, <i> waiting in the inbox.`, *proposed — OD-CM5*) |
| `/skills [name [text]]` | Bare opens Skills. A skill name with optional request uses the skill in a chat. | `read` (bare form) | Home and interactive chats. **Popup** | Browse skills, rules and project imports. Choose an effective skill in the `/` picker or type `/skill-name [request]` in an interactive session. `/skills <name> [request]` also works when a built-in reserves the short name. [Skill use and imports](skills.md#11-skills-the-persons-side) | The bare form lists names. `/skills <name> [text]` uses the existing consented catalog. |

- In `-p` **no slash command runs** (the prompt is literal, [below](#one-shot--p---print)), so the last column describes the plain and `--json` drivers.
- At the Home's landing a typed `/context`, `/undo` or `/remember` is a chat word and is answered with the existing
  sentence `<word> works in a chat. Start one, then type it. /help lists the commands.`; the text after it is neither saved nor sent
  ([home.md](home.md#typed-slash-words-and-help-at-the-landing-mvp-8-step-5-2026-11-23)). A known skill
  chosen or invoked at the landing starts a chat for its approval and use.
- `/init` and `/doctor` keep their registry rows unchanged; what they do changes ([below](#init-and-doctor)).

#### Registry gap: a rest-of-line argument

The registry accepts flags and **one single-token positional** (`/mode plan`, `/trim 50`); `/remember` and `/skills` need an
argument that is the **rest of the line**. The unit adds one declared argument kind (its field name is fixed by the
design review) with: a name, a required/optional bit, and a maximum length owned by the command's page. Dispatch rules:
flags are read first and only before the text (`/remember --global x` sets the flag; `/remember x --global` saves the text
`x --global`); the text is everything after the last recognised flag, trimmed, one string; an empty text for a required
argument answers the command's usage notice; a text over its bound is refused with a fixed sentence that names the bound,
never the text. The argument is never an `@` or `!` expansion and never reaches a shell. `/mode`'s and `/trim`'s
single-token rule is unchanged. Both `/remember <text>` (unit 4) and `/skills <name> [args]` (unit 5) need it: the first of them to land builds it, the other reuses it.

#### Rows to add to `COMMAND_TABLE`

Descriptions are one line and fit an 80-column palette row with the row's own prefix (`› /<name>  `): the longest is `/remember`
at 79 columns. Ranks only order a group, they are unique per surface and group, and the registry test pins the order of
names, not the integers.

| `name` | `label` | `effect` | `run` or `opener` | Surface, group, rank, class, `description` |
|--------|---------|----------|-------------------|---------------------------------------------|
| `context` | `Context` | `read` | `run` over a new chat capability | `standalone-chat`, `home-chat`: `context`, 2, popup, `See what the model is given: instructions, skills, notes.` |
| `remember` | `Remember` | `write` | `run` | both chats: `context`, 4, **instant**, `Save a note for this project; --global saves it for every project.` |
| `notes` | `Notes` | `write` | `run` (chats); the Home controller opens its own word | both chats: `context`, 6, popup, `Review, edit or delete the notes Relavium keeps.` — `home`: `work`, 60, popup, `The notes Relavium keeps for this project and for you.` |
| `undo` | `Undo` | `destructive` | `run` | both chats: `inspect`, 25, popup, `Undo the agent's file changes, turn by turn.` |
| `skills` | `Skills` | `read` | `run` (chats); the Home controller opens its own word | both chats: `inspect`, 35, popup, `See the available skills; /skills <name> uses one.` — `home`: `work`, 50, popup, `The skills of this project and of yours.` |

Placement of the two groups: *Context* (what the model is given and the room it uses) takes `/context`, `/remember` and `/notes`
ahead of `/trim` and `/compact`; *Inspect* (read-only reports about the session) takes `/undo` after `/details` (look at what the
agent did, then undo it) and `/skills` after `/agent`; the Home's *Work* group (the things a project holds) takes `/skills` and
`/notes` after `/agents`. No new group, so `ADR-0145`'s group sets are unchanged. `/context`, `/undo` and `/remember` have no Home
placement (chat-only), so `homeOnlyPointer` is unchanged: none of them is a Home-only word.

#### The orders after the change

The [registry tests](../../../apps/cli/src/commands/repl-registry.test.ts)
pin all three palette orders and each command’s class.
[Surface placements](surface-language.md#13-where-each-command-lives)
lists the current totals. `/exit` is last on every surface.
The Home’s first enabled row depends on the available connections and
saved sessions. In a chat the first row is `/models`.

### `relavium chat`: model, provider, one-shot

```text
relavium chat [--agent <ref> | --continue]
              [--model <id>] [--provider <id>] [--route <id>]
              [-p, --print <prompt|->]
              [--trust-instructions | --no-instructions]
              [--allow-fs-root <dir>]... [--json]
```

The descriptors include these options in command help and the internal discovery projection. They use `model: false` to preserve
the legacy model manifest. [ADR-0110](../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md)
These options follow the usual placement and positional-argument rules for `chat`. They belong to the top-level `chat` action.
The Home, the `resume`, `list` and `export` subcommands, and their flat aliases reject them regardless of option placement.
`-p` composes with `--agent` or the model selection flags, and conflicts with `--continue`. See [the instruction flags](#the-instruction-flags).

For a reviewed connection, use `--route <id>` with the exact `--provider`
and `--model`. The route selector belongs to fresh chat, including `-p`.
Placing it before or after a chat subcommand is an invocation error.

`--model` and `--provider` select the model/provider pair for a fresh built-in agent for one invocation. The pair takes precedence over
the local project preference, `[chat].default_model`, `[chat].default_provider`, `[preferences].default_model` and key-aware starter selection. The table below covers single-flag selections. Configuration writes and Home defaults are outside this selection. `--agent` preserves the model
and provider in the authored definition. To move a saved chat to another model, resume it and use `/models`, which discloses a provider
change before sending the conversation to the new provider.

Model selection uses the merged local catalog sources shared with `/models`. With an explicit `--provider`, the model
argument is an opaque upstream ID, including internal slashes. The exact case-sensitive spelling takes precedence.

In `--model` alone, `provider/model` can qualify a selection. Relavium checks whether the full spelling is an existing
upstream ID. If both interpretations exist in the catalog, retained registry or an imported draft, pass the intended `--provider`
and exact upstream ID separately. Inactive entries can still establish ambiguity. A stored exact spelling that is unavailable
asks for a new selection. Legacy case-insensitive lookup can supply a single stored spelling only when neither exact
interpretation exists. The same compatibility rule applies within the explicit provider. The portable grammar governs the qualified short
form. A stored full upstream ID can use the legacy spelling accepted by the built-in model inventory.

Retained native IDs can resolve under the compatibility rules. Reviewed connections require a declared or published model on the selected route. Selection performs no refresh or live
availability probe. Admitted refreshed metadata in the local database takes precedence over the file cache. When a model
has catalog metadata, its provider owns the model's wire capabilities and catalog price. Live-only IDs can identify multiple
providers. An authored price and history attribution apply to the selected provider's entry. A custom endpoint can back a
known provider. A saved default without `default_provider` checks retained provider
identities for ambiguity before falling back to the legacy name inference.

Each refusal exits `2` and sends a message to stderr. In `--json` that message is in the error envelope. The fixed semantic
diagnostics omit supplied values. The parser can reject invalid grammar before semantic validation, using its normal
invocation diagnostic under [ADR-0110](../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md).

| Invocation or result | Resolution or diagnostic |
|----------------------|--------------------------|
| `--model` or `--provider` with `--agent` or `--continue` | Declared parser conflict |
| `--route`, `--model` or `--provider` passed to a chat subcommand or the Home | Unsupported-option diagnostic |
| `--model` has an empty or whitespace-only value | `chat: --model needs a model id.` |
| `--provider` has an empty or whitespace-only value | `chat: --provider needs a provider id.` |
| `--provider` names a provider outside the currently executable set | List provider connections or inspect the draft with `relavium provider explain <id>`. |
| Both flags are given and this provider has no matching entry | Check case and spelling in `relavium models`. |
| A slash-containing input has both a full upstream ID and a qualified pair in active or retained data | Pass the intended provider with `--provider` and its exact upstream model ID. |
| Bare input case-folds to more than one stored spelling | Use the exact ID and `--provider`. |
| A qualified provider has no active connection and there is no legacy match | Check `relavium provider explain` or `relavium provider list`. |
| `--model` alone has no model match | `chat: no model matches this selection. List models with relavium models.` |
| Both flags match a catalog pair | Select that pair and check the connection. A reviewed keyless local route can qualify. |
| `--provider` alone names a built-in provider | Select the starter model and require a usable key. |
| `--provider` alone names an independent provider | Supply the exact upstream model with `--model`. Use `--route` to select an exact deployment. |
| `--model` alone matches one provider | Select that pair and require an available connection. |
| `--model` alone matches multiple providers, exactly one available | Select the pair for that provider |
| `--model` alone matches multiple available providers | `chat: that model is offered by more than one provider with a usable key. Add --provider.` |
| `--model` alone matches multiple providers, none available | `chat: no provider with a usable key offers that model. Connect a provider key or add --provider.` |
| A selected provider has no usable key | Use the existing [provider key diagnostic](chat-session.md#agent-and-model-selection) for that provider and surface |
| The catalog changes the selected model's provider during startup | `chat: the model catalogue changed during startup. Retry your selection.` |
| Neither flag is given | Use ordinary chat agent and default-model selection |

Validate combinations, provider ids and catalog membership before checking key availability. The resolver returns only availability to
model selection, which uses it to filter multiple candidates or check the selected provider. A refused selection starts no session,
connects no MCP server and sends no provider request. The chat status line and `/agent` report the selected pair.

### One-shot: `-p`, `--print`

`relavium chat -p "<prompt>"` and `relavium chat -p -` run **one turn** of a fresh chat and exit. They use the chat agent (built-in or
selected by `--agent`), the chat's cost cap, the effective [optional turn limits](../contracts/config-spec.md#chat-limits), and the normal chat persistence and teardown. The
session appears in `relavium chat-list` and can be resumed. A stopped turn retains its interruption marker under the chat's usual
persistence rules. Reaching the within-turn tool limit ends the turn with `turn_limit`.

If the [token budget](settings.md#agents--budgets) prevents the initial message,
print mode exits with configuration error `2` before sending it. Check the
configuration files and their links, the active limit and saved usage before
trying again. This also applies to `--json`.

```text
$ relavium chat -p "summarise what this repository does"
```

The value of `-p` or `--print` is a literal message. A leading `/`, `!` or `@` has no special meaning. Only the lone value
`-` reads stdin. The driver decodes UTF-8 through EOF and refuses input as soon as it exceeds **1 MiB**. A direct prompt leaves stdin
unread, even if a pipe is open. On TTY stdin the driver writes one stderr line before reading, including under `-q` and `--json`.
It names Ctrl+D to finish input (Ctrl+Z then Enter on Windows) and `relavium chat` for an interactive session.

| Invocation fault | Diagnostic (exit `2`) |
|------------------|-------------------------|
| Missing value for `-p` or `--print`, or `-p` with `--continue` | Parser diagnostic |
| An empty or whitespace-only direct prompt | `chat: --print needs a prompt. Pass it as the value of -p, or use "-p -" to read it from standard input.` |
| Empty or whitespace-only stdin | `chat: standard input did not contain a prompt.` |
| The stdin prompt exceeds 1 MiB | `chat: the prompt from standard input exceeds 1 MiB.` |
| The agent explicitly declares a `stdio` MCP server | `chat: print mode does not allow agent-declared stdio MCP servers.` |

Print mode remains non-interactive on a TTY. It mounts no Ink view and opens no provider setup, session picker, popup, sheet or
palette. It has no queue or attention bell. The effective mode is `ask` regardless of configured mode. Governed tools are hidden,
and any call that still names one receives the existing *unavailable* reply. `ask_user`, `propose_note` and `recall_note` are also
hidden and unavailable. Read-only tools, including `git_inspect` and admitted skill reads, remain available to agents that have them.

Print mode disables all MCP connections, including configured servers and authored remote servers. An explicitly authored `stdio`
server causes the invocation fault above before a session starts, regardless of prior consent. Print mode performs no consent
lookup for it. `--no-alt-screen`, `--no-mouse` and `--color` are accepted and inert. `--allow-fs-root` and `--cwd` apply as for chat.

Instructions, rules and skills follow [the headless admission and flag contract](instruction-files.md#8-headless-and-the-flags).
Their notices go to stderr. Quiet mode retains safety notices such as a skipped source that needs approval.

**`--mode` for a one-shot run.** `relavium chat -p "<prompt>" --mode auto`
runs the one turn in `auto`: every granted tool is advertised, a command or edit runs without a card, and every hard stop is refused
with the existing *unavailable* text, naming the stop, which returns to the model. `ask_user` and the Notes tools stay hidden and MCP stays off, as in every print run.
`--mode` takes `ask` (the default) or `auto` and is accepted only with `-p`. `--accept-auto-risks <version>` acknowledges the text of `auto`'s risks for that one run (for automation with no operator at a terminal), is valid only with `-p --mode auto`, writes nothing, and the run prints `auto risks (version <N>) accepted for this run by --accept-auto-risks.` The policy is
[command-permissions.md](command-permissions.md#auto-without-a-person)'s.

| Invocation fault | Diagnostic (exit `2`) |
|------------------|-------------------------|
| `--mode` without `-p` | `chat: --mode is only for one-shot runs (-p).` |
| `--mode` with a value other than `ask` or `auto` | Parser diagnostic |
| `--mode auto` without the operator's current acceptance of `auto`'s risks and without `--accept-auto-risks` | `chat: --mode auto needs your acceptance: run relavium, open /mode and choose auto, or pass --accept-auto-risks <N> for this run.` |
| `--accept-auto-risks` without `-p` or without `--mode auto` | `chat: --accept-auto-risks is only for a one-shot run with --mode auto.` |
| `--accept-auto-risks <n>` where `<n>` is not this build's version | `chat: auto's risks are version <current>; read them below and pass --accept-auto-risks <current> to accept them for this run.` followed by the text of [the acceptance](command-permissions.md#the-acceptance) |

Admission happens before a session starts: a refused run starts no session, connects no MCP server, sends no provider request and
writes nothing. A print run never writes the acceptance.

In text mode, stdout contains the final assistant reply with one trailing newline after a successful turn. The driver waits
for completion, strips terminal controls and prints the reply once as plain text. Drafts before tool calls, tool results and
reasoning tokens never appear on stdout. A successful turn with no final text leaves stdout empty and writes
`note: the turn ended without reply text` to stderr. A classified failure or a terminal interruption writes
`turn failed: <code>` to stderr and leaves stdout empty. The interruption codes are `turn_limit` and `denied`. A recoverable
unavailable-tool result that returns to the model can still end in a successful answer. `-v` adds one bounded, sanitized stderr
line per tool call with its tool name, and adds the sanitized model label to the cost footer. Verbose output omits tool arguments,
tool results and raw provider errors.

After a settled turn, successful or failed, the text driver writes one cost footer to stderr unless `-q` is set.
For example, 1,204 input tokens and 96 output tokens with no cache usage and a fully priced estimate of $0.0031 give
`1,300 tokens · Est. $0.0031 · session <full session id>`. The total includes net input, output, cache reads and cache writes.
Reasoning tokens already counted in output count once. The footer uses the same coverage and pricing qualifiers as `/cost`,
including unverified, pending or unknown usage and unknown prices. The full id works with `relavium chat resume <id>`.

With `-p --json`, stdout carries the existing [`SessionEvent`](../contracts/sse-event-schema.md#session-event-namespace) NDJSON stream
for one turn, ending with one `session:cancelled` when the driver ends the session. The stream includes the content-free
`session:context_loaded` counts and the turn outcome. It carries no text-mode cost footer or reply. Diagnostics go to stderr.
A pre-run invocation fault writes the existing `{ "type": "error", … }` envelope on stderr and leaves stdout empty.

<a id="proposed-mvp-5-exit-codes"></a>

Print mode uses the existing one-turn exit codes.

| Code | When, for `chat -p` |
|------|---------------------|
| `0` | the turn completed successfully, including a reply that declines the task or follows a recoverable unavailable-tool result |
| `1` | a classified turn error such as a provider failure or `budget_exceeded`, or a terminal `turn_limit` or `denied` interruption |
| `2` | an invocation fault such as invalid prompt input, incompatible options, failed model or key selection, or an agent-declared `stdio` MCP server |
| `9` | infrastructure or output failure ([classification](#failure-classification-and-remedies)) |
| `128+signo` | a terminating signal, as for `agent run` (`130` for Ctrl+C) |

Skipped instruction sources affect notices and `session:context_loaded` counts. Quiet mode retains skipped-source
and explicit-trust notices. In active JSON print, cooperative SIGINT emits the terminal event. SIGTERM and SIGHUP
seal the partial stream through the common finite-stop output policy. Recoverable tool refusals go back to the model.
The driver never returns the interactive session-ended code `4` or workflow-only codes `3` and `5` to `8`.

### The instruction flags

| Command | `--trust-instructions` | `--no-instructions` |
|---------|------------------------|---------------------|
| bare `relavium` (the Home and the chats it hosts) | **refused as an unknown option, exit `2`**: the Home has no flags of this kind (it asks through the sheet; the operator's `[instructions].enabled = false` turns the files off for it) | the same |
| `relavium chat`, with or without `-p` | accepted | accepted |
| `relavium chat resume`, `relavium chat --continue` | accepted (a resume re-discovers and re-asks, so the person needs the same two flags) | accepted |
| `relavium agent run`, `relavium run` and every other shell command | **refused as an unknown option, exit `2`**: they build no instruction bundle | the same |

Both flags together exit `2` with `--trust-instructions and --no-instructions cannot be used together.`; `[instructions].enabled = false`
behaves as `--no-instructions` and `--trust-instructions` does not override it; a repository can supply neither the flags nor the key
(both are invocation or operator settings). `relavium chat --no-instructions` is the per-invocation way to start a chat without them. The effects, the stderr lines and the ledger rules are
[instruction-files.md](instruction-files.md)'s and are not repeated here.

### `/init` and `/doctor`

- **`/init`** (Home only; the registry row and its class `popup` are unchanged; the shell command `relavium init` is **unchanged** and still creates
  only the three directories, *proposed — OD-CM2*). After the directories step the popup offers a **deterministic `AGENTS.md` skeleton** for
  `<cwd>/AGENTS.md` (the Home's current directory, not the work root; *OD-U3-10*) as a second confirmation, and **only when the chain from the work root down to it holds no `AGENTS.md`**: a diff card of the whole new file, answered by `Ctrl+Y` alone ([instruction-files.md](instruction-files.md)
  owns the content rules). A folder that is already a project and has no `AGENTS.md` in its chain goes straight to that step; one whose chain has an `AGENTS.md` says
  `AGENTS.md already exists in this project.` and writes nothing. The rail reads `Check · Confirm · AGENTS.md · Done` when the step is offered.
  The sentence `No config or instruction files will be written.` (the constant `INIT_NO_FILES`, pinned in `project-init-steps.test.ts` and `project-init-done.test.ts`) becomes `No config files will be written.` when the skeleton step is offered, and
  the question of the second step is `Create AGENTS.md?` with `[Ctrl+Y] Create it · [Ctrl+N] Create nothing` *(proposed — OD-CM2: the strings are
  pinned by the unit)*. No model is called.
- **`/doctor`** gains an **Instructions** section of `DoctorCheck` rows (`ok`, `warn`, `fail`, as every row): stale command references, duplicates,
  size, hidden characters, links out of the project, the consent log. The checks and their words are [instruction-files.md](instruction-files.md)'s;
  it also gains a **`confinement`** row (`active, <mechanism>`, `unavailable, <reason in words>` or `off, turned off in your settings`; see [closed availability reasons](command-permissions.md#confinement-availability)), summarised in [command-permissions.md](command-permissions.md#proposed-command-classes-the-verify-kind-reasons-and-decisions--mvp-5). The fast tier reads only files already read for the bundle plus `package.json` and a
  `Makefile` (bounded). In a chat, the fast tier includes the reviewer state, its model readiness,
  the local check status, and a large-model hint when applicable. Only the existing deep provider
  probe contacts the provider. The reviewer evaluates eligible hard stops independently of the
  confinement state. [Reviewer contract](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md#12-where-it-is-shown-and-how-it-is-measured)

In the interactive **Confinement** detail, **Enter** can open
[Node setup](settings.md#node-for-confined-tests) for a confirmed runtime
problem. If the local check was inconclusive, return to Checks and press
`r` to check again. This does not run a deep provider check. The setup
returns to the same detail. The shell and JSON reports keep their
existing reason and severity and omit setup paths.

### The reviewer: no new command

The reviewer ([ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md)) is an operator setting of the global configuration, **off by default**, and adds **no
command, no flag and no status segment**; no flag, environment variable, repository file or model can change it. Where it shows, in the words of
[chat-session.md](chat-session.md#9-the-reviewer-in-a-session) and [surface-language.md](surface-language.md#proposed-surface-additions--mvp-5):

| Place | What it shows |
|-------|---------------|
| `/permissions` | Reviewer mode, model when enabled, availability and call count. On mode discloses that the reviewer can be wrong and explains how to turn it off. |
| `/doctor` | the `reviewer` row ([above](#init-and-doctor)) |
| `/mode` | the effect sentence of `auto` gains a clause only when the reviewer is `on` and can act for an eligible hard stop, and the `full` view lists one `Risk:` row per active exposure ([chat-session.md](chat-session.md#4-the-mode-text-when-os-confinement-is-active)); the short notification is unchanged |
| `/cost` | Reviewer calls, outcomes and token counts included in the session total. |
| a tool line | `· reviewed` when reviewer approval allowed the command to run. |
| the transcript | Mode disclosure and closed notices for the first approval, first failure and automatic pause. [Chat notices](chat-session.md#3-notice-lines-a-closed-set) |
| a command card | `Asked because: <the stop's words> · the reviewer was not sure` when it declined to decide |

The reviewer is unavailable in print mode, including `-p --mode auto`; the plain and `--json` drivers show none of this and `agent run` builds no reviewer.

**MVP-5 Unit 9** ([ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), Accepted 2026-12-03; D103). After unit 9 the reviewer answers only the reviewable hard stops of an interactive `auto` chat (`stop_remote`, `stop_outside`, `stop_discard`); a C2 command in `auto` runs without a card. `/permissions` says `It can be wrong.` and how to turn it off while it is `on`, and gains one line for `auto` itself: `auto: risks accepted` or `auto: risks not accepted · /mode`. `/mode` replaces the reviewer clause and the risk rows with those of [chat-session.md](chat-session.md#4-the-mode-text-when-os-confinement-is-active)'s unit 9 block, and choosing `auto` before its risks are accepted opens the `Risks` step ([command-permissions.md](command-permissions.md#the-acceptance)). The Auto row shows the current chat's observed confinement status and points to `/doctor` for diagnostics. `/settings` gains the `auto mode risks` row (its action withdraws the acceptance) and the `command time limit` row. `-p --mode auto` runs with no reviewer ([above](#one-shot--p---print)).

### Descriptors, manifest and machine output

- The descriptor registry gains the five `chat` options above and the two instruction flags on `chat resume`, each with `conflicts` as in the
  table; the bare invocation gains none. The manifest drift guard (every real option has the same description in
  `commander`, the executor table and the internal discovery projection) applies unchanged.
- `session:context_loaded` (every session build and reload; content-free counts) and `session:undo_applied` (`{ turn, files, restored, deleted, skipped }`)
  are lenient session events: a consumer routes on `type` and ignores a type it does not know. They appear on `chat --json` and `chat -p --json`. `agent run --json`
  builds no region and emits neither. The persister keeps them out of
  `history.db`; their shape is [sse-event-schema.md](../contracts/sse-event-schema.md)'s.

### Open decisions of this section

The ids this section cites. Each is the drafting pass's smallest choice; those that need the maintainer are also in [Awaiting the maintainer](../../roadmap/phases/mvp-5.md#73-awaiting-the-maintainer).

| Id | Question | Smallest choice made here |
|---|---|---|
| `OD-CM1` | Which registry `effect` does `/undo` declare? | `destructive`, an annotation that is never enforced (a revert removes files the agent created) |
| `OD-CM2` | What are the strings of the `/init` skeleton step, and does `relavium init` change? | The strings in the `/init` paragraph above, pinned by the unit; the shell command is unchanged |
| `OD-CM5` | What does `/notes` print on the plain and `--json` drivers? | One line of counts: `Notes: <p> in this project, <g> global, <i> waiting in the inbox.` |
| `OD-CM6` | What does a typed `/skills <name>` answer at the Home's landing? | `/skills takes no arguments at the Home. Use a skill in a chat.` |
| `OD-CM8` | Does `Reviewer: shadow` name its model? | No: `Reviewer: shadow`, with the model named only for `on` |

The other ids that appear (`OD-U3-10`, `OD-U9-11`) are defined in [unit 3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md) and [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md).

### Acceptance checks (pins)

1. The three orders, their lengths (17, 25, 26), the class table and the popup bookkeeping equal the tables above; a command added without a class or a
   placement fails to compile or to pass.
2. `/context`, `/undo` and `/remember` typed at the Home's landing answer the chat-word sentence and neither run nor reach the model; `/remember some text`
   at the landing saves nothing.
3. The rest-of-line argument: `--global` before the text sets the flag, after it is text; an empty text answers the usage; an over-long text is refused with the
   bound and never echoes the text.
4. Cover each model and provider resolution row, including a cached live-only model, a cross-provider collision, and a single
   candidate with no usable key. Pin rejection of parent-only options in both placements around a chat subcommand. Invalid model
   selections perform no key check or provider request. Flags never write configuration and the legacy model manifest is byte-identical.
5. Cover literal `-p` input, direct input with stdin still open, UTF-8 split across reads, the exact stdin bound, and separate blank
   argument and stdin diagnostics. Pin the final-only text reply, quiet and verbose stderr, accounting qualifiers, and the
   `--json` stream through one `session:cancelled`. Cover successful recovery after tool refusal, terminal denial and the turn limit
   independently. A TTY print invocation mounts no Ink or setup, leaves a resumable chat, exposes no governed, question or note tools,
   and makes no MCP connection, including for a previously approved stdio declaration.
6. Both instruction flags: refused where listed, exit `2` together, and no ledger write under `--trust-instructions`.
7. The two new events are accepted by the lenient session schema and ignored by a consumer that does not know them; they never reach `history.db`; `agent run --json` emits neither.
8. The reviewer adds no command, flag or status segment: the registry pins are those of the counts above, no descriptor names it, and the `/doctor` row is in the fast tier.

## MVP-9 provider, model and catalog commands

The [MVP-9 plan](../../roadmap/phases/mvp-9.md) owns delivery and acceptance.
The [provider and model experience](provider-and-model-management.md)
owns the corresponding interactive flows. The descriptor registry owns
discovery and supplied-argument checks. The built-in command forms above
cover official endpoints and their existing compatibility paths.
The accepted [signed catalog publication contract](../shared-core/signed-model-catalog.md)
defines verification and installation. The current stable profile covers
manual model and connection updates.

| Operation | TTY and headless behavior |
|---|---|
| `provider add <id>` | Stage a current signed offer or a bundled offer before the first signed installation. Add `--base-url <url> --protocol <protocol> [--auth-mode <mode>]` to stage a custom definition. Omitting `--auth-mode` uses the protocol default. Use `--auth-mode none` for a keyless loopback API. To use a legacy custom endpoint in the new registry, import a separate provider ID and supply its credential through the reviewed source. |
| `provider init <id> [--format toml\|yaml] [--output <file>]` | Generate an editable scaffold with a documentation-only example API base. |
| `provider validate <file>` | Check one explicitly selected TOML or YAML definition offline. Syntax diagnostics include source positions when available. Schema diagnostics identify the field to repair. Successful validation reports separately whether the ID can be used for a custom local draft. |
| `provider import <file> [--replace <revision:sha256>]` | Validate and save a local draft. An identical import returns the saved revision. A different definition replaces the saved draft only with its current version. Existing registered connections keep their record. The draft requires explicit route approval before it becomes a connection. |
| `provider export <id> [--format toml\|yaml] [--output <file>]` | Export the saved portable definition of an imported draft. |
| `provider checks [--page <number>]` | Read up to 50 retained checks without a key, generation or network call. Start at page 1. Pending and unknown results come first, including checks for removed connections. |
| `provider list [--verify [--authorize-checks <scope>]]` | Read built-in registrations and imported connections. Imported NDJSON records include the draft revision and per-route review state. Inspect an imported account with `provider test <id> --route <id>`. Unchecked key and verification facts are `null`. |
| `provider explain <id> [--route <route>]` | Read an imported draft's state, revision, definition digest and counts from the operator database. Inspect the default or named route's protocol and fingerprint. A reviewed registration includes its stable local `providerUuid` in JSON when assigned. Each route remains a proposal until the operator approves it. |
| `provider set-key <id> [--route <id>] [--binding-policy <file>]` | Store a fresh API key for an approved custom route. Select a declared route or omit the flag for `default`. Use a masked terminal prompt or the bounded stdin path for automation. For a policy-approved route, supply the same private policy file. |
| `provider remove-key <id> [--route <id>] [--force] [--if-draft <revision:sha256>]` | Remove custody for the selected imported route. The optional draft version binds removal to a reviewed revision. The terminal defaults to Cancel. Headless removal requires `--force`. |
| `provider refresh <id> [--route <route>] [--binding-policy <file>]` | Discover models on one reviewed custom route. Complete keychain and no-key route listings update local account observations. `--json` shows the entire bounded result and whether the refresh was saved. An incomplete listing preserves the last complete batch. An applicable retained withdrawal blocks catalog discovery even if the bundle is unavailable. An operator-owned provider keeps its own identity. |
| `provider test <id> [--model <model>]` | Built-in IDs request potentially paid generation, including at a configured base URL. A separate imported ID accepts `--route` and `--binding-policy` to verify a listing without generation. See [operation by ID](#relavium-provider). |
| `provider probe <id> --model <model> [--route <route>] [--binding-policy <file>]` | Check an exact custom route and model for a bounded synthetic text probe. An admitted probe uses one fixed prompt and a separately authorized spending basis. This can incur charges. A spending refusal can return `evidence.text.status: "skipped_budget"`. |
| `provider rebind <id> [--route <route>] [--binding-policy <file>]` | Review the exact destination and choose a credential source on a TTY, or supply a private operator policy for the exact route. Save or return the current approval revision while the draft awaits connection activation. |
| `provider enable <id>`, `provider disable <id> [--force]`, `provider remove <id> [--force]` | Change the lifecycle of an imported provider. Disable and remove default to Cancel in a terminal and require `--force` for automation. Enable checks for a current reviewed route. Every request still checks its approval and credentials. Removal revokes every local key binding on the connection and queues OS keychain cleanup. Removal preserves history. Use [the guarded reconnection flow](provider-and-model-management.md#connection-state-and-focus) for the same identity. |
| `models`, `models refresh [--providers] [--catalog]` | See [listing and refresh](#relavium-models) for account discovery and the separate legacy metadata operation. |
| `models add <qualified-model> --context-tokens <count> --max-output-tokens <count> [--streaming] [--local-execution] [--route <id>]`, `models hide <qualified-model> [--route <id>]`, `models show <qualified-model> [--route <id>]` | Add a new ID to an operator-defined route with positive token limits and output at most context. For changed limits on an existing ID, edit and replace the definition. Built-in and catalog-managed providers use their published rosters. Hide and show change picker visibility only. Choose `--streaming` for a model with verified streaming chat support. Use `--local-execution` only for an exact model that executes on the device without upstream charges through a keyless loopback API. A new declaration revises the provider draft and requires renewed route approval. |
| `models alias <qualified-model> <alias>`, `models favorite <qualified-model> [--remove]`, `models default <qualified-model> [--scope user\|project]` | Manage local labels, favorites and explicit defaults. These three commands also accept `--route <id>` for custom deployments. Pass an empty quoted alias to clear a label. Use `--remove` to unfavorite or `models show` to unhide. These cleanup actions can still target an exact saved preference after its deployment disappears. Choose an available model. Built-in defaults must support chat tools. A reviewed route may offer text-only chat and needs verified USD pricing when a chat cost cap or strict pricing is active. The default scope is `user`. |
| `models default inherit --scope project` | Clear the local project override without changing operator settings or saved chats. Future chats resume [normal selection](../shared-core/provider-and-model-resolution.md#selection-order). Omit `--route`. A protected selection requires a compatible client. |
| `models explain <qualified-model> [--route <id>]` | Inspect an exact catalog entry, built-in compatibility record or local model declaration offline. Multiple exact routes require an explicit choice. Alternatively pass the upstream model ID and `--provider <id>`. Missing token limits are unknown. |
| `chat --provider <id> --model <id> --route <id>` | Choose an approved custom deployment for a fresh chat or a one-shot request. The model ID is opaque and case-sensitive. A persisted chat retains its reviewed route fingerprint. |
| `models pricing <model> --provider <id>` | Use the [built-in USD flags](#relavium-models) or the [approved route form](#pricing-an-approved-route) according to provider identity. |
| `catalog status` and other `catalog` subcommands | See [signed catalog commands](#signed-catalog-commands) for local status, manual installation and recovery. |

`--model <provider/model>` is qualified where supported by the entry grammar.
With an explicit `--provider` the `--model` value is an opaque model id. Prefer
these forms for automation. Keep the old unambiguous selection rules on legacy
calls and give ambiguous inputs a list of qualified choices. Model pricing,
fallback and historical YAML follow the
[identity contract](../shared-core/provider-and-model-resolution.md#identity-and-lookup).

Preserve prior success record keys, NDJSON boundaries, stderr diagnostics,
exit-code families and parser/TTY behavior except for specific reviewed
MVP-9 extensions under
[ADR-0110](../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md).
Per-provider failures continue to be separable on a multi-provider command.
Local inspection, `--help`, `--version` and machine command discovery are
network-free. Scripts can provision an exact host-owned policy before
binding a credential as described in
[headless provisioning](../shared-core/provider-and-model-resolution.md#headless-provisioning).
See [machine outcomes](#machine-outcomes-and-exits) for result formats.

### Arguments and local policy

- The built-in Anthropic and Gemini providers refuse a saved custom base URL.
  Run `relavium provider add anthropic` or `relavium provider add gemini`
  to restore the official endpoint. Review the destination before using it.
- The legacy `provider add <name> --base-url <url>` keeps its documented
  interpretation when no novel arguments are supplied. An operator can import
  a definition for the same endpoint under an independent custom ID and use
  the newly approved credential source for the new route.
- In provider commands `--route <route>` selects an admitted route by its
  local route id. An omitted route in these provider commands means `default`. Allow this selector on route-bearing
  explanation, key, refresh and probe operations. A matching route id alone
  confers no approval. `--binding-policy` on rebind selects an admitted
  operator file, and on charged headless probes selects or revalidates the
  applicable policy. Command-line arguments contain no credential values.
- `provider init` and `provider export` write portable data to stdout or
  to a new `--output <file>` in an existing directory. The file extension
  selects the format unless a matching `--format` is supplied. Without a
  file or format, use TOML. The writer publishes the complete file
  exclusively and preserves any existing destination.
  `provider import` creates or explicitly revises an inactive draft.
  `provider validate` and
  `provider explain` need no credential reads to report definition errors,
  route and definition digests, and known availability. Provider enable,
  disable and removal are explicit on TTY. Preserve the existing
  `remove-key --force` path. Headless disable/remove require `--force`,
  and still validate required ownership and route or custody preconditions.
  A removal with outstanding keychain cleanup includes `cleanupPending: true`
  in its JSON record. Repeat removal after restoring keychain access.
- A USD text probe can use the current operator price for its approved
  deployment. The probe records a reservation before dispatch and a receipt
  when the provider returns usage. A changed approval, credential binding or
  price revision needs a current review. To refresh one account, open
  `/providers`, select the connection and choose **Refresh account models**.
  `models refresh --providers` checks all supported connected accounts.
  See the [test behavior by ID](#relavium-provider) before using `provider test`.

An operator can create an editable definition and use the draft commands
without contacting the provider.

```bash
relavium provider init example-ai --output ./example-ai.toml
# Fill in the provider API base and model IDs before validation.
relavium provider validate ./example-ai.toml --json
relavium provider import ./example-ai.toml
relavium provider explain example-ai --json
relavium provider export example-ai --output ./example-ai.yaml
relavium provider rebind example-ai
```

This sequence returns a definition digest, the default route fingerprint and
the draft state. To inspect a named route in a multi-route definition, pass
its declared ID to `provider explain <id> --route <route>`. In a terminal,
`provider rebind example-ai` records an approval and its credential source.
For a pipe or `--json`, pass `--binding-policy <file>` with the exact digests.
To save an edit to an imported draft, copy its current
`replaceVersion` from `provider explain --json` or the **Replace version**
line in the terminal and run `provider import <file> --replace <revision:sha256>`.
The registry compares the revision and digest together before saving the edit.
Review the new revision before using any of its routes. An identical re-import
keeps the existing revision. If a removed route had a stored key, its
earlier binding remains dormant. Use the suggested `provider remove-key`
command with `--if-draft <revision:sha256>` to remove that binding for the
reviewed draft revision. A stale token refuses removal.

Long API paths are shown over review pages that keep the origin in view.
Run the review again if the terminal changes size before confirmation.
Re-import an existing definition if the registry reports
`registry_upgrade_required` or if ordinary registry modes need to be
restored. A registry with missing committed schema or inconsistent approval
evidence needs inspection or restoration from a verified backup.
After selecting the OS keychain source, run `relavium provider set-key
example-ai`. Pass the same route ID for named routes. For a policy-approved
route, pipe the key from a secret source and pass its exact policy again.

```bash
printf '%s' "$PROVIDER_API_KEY" | relavium provider set-key example-ai \
  --route production --binding-policy "$HOME/relavium-bindings.toml" --json
```

`provider explain` shows local credential custody when recorded. The
masked prompt verifies paired input and output and the terminal's
bracketed-paste mode before accepting a key. It bounds pasted input,
requires a separate submission after a paste and stays disabled under
CI and `--json`. During a cooperative
stop, the prompt keeps input hidden until an arriving paste frame closes.
For a terminal that cannot reliably close a paste frame, use bounded
stdin. Forced process termination follows the CLI's finite shutdown
deadline.
Cancelling custom key removal in the terminal exits successfully with the
binding intact. A copy of the registry needs a fresh credential. For
qualified local storage profiles, see the
[credential lifecycle](../shared-core/provider-and-model-resolution.md#approval-and-credential-lifecycle).
Account checks and runtime qualification follow in connection activation.

### Pricing an approved route

Use an independently registered provider ID and the exact upstream model
ID. Pass either `--rate-file <file>` to set a rate or `--clear` to remove
it. Both target `default` unless `--route <id>` selects another declared
route. For a policy-bound connection add `--binding-policy <file>`. The
built-in USD flags cannot be combined with route options.

The rate file is one UTF-8 JSON [billing record](../shared-core/provider-and-model-resolution.md#billing-record-and-arithmetic)
of at most 65,536 bytes. Its provider, route, model and unit must match the
approved deployment. An override cannot authorize credit spending or change
the billing class.

For the example provider and JSON record in that reference, save the record
as `rates.json`. After reviewing the connection, preview its first override.

```bash
relavium models pricing example/chat-v1 --provider example-ai --route default \
  --rate-file ./rates.json --dry-run --json
```

Review the deployment, previous and proposed override, effective rates
before and after, and `revision`. A null effective rate means no schedule
was established. The following write assumes the preview reported revision
`0` (no prior row). Use the number from your own preview and the same file.

```bash
relavium models pricing example/chat-v1 --provider example-ai --route default \
  --rate-file ./rates.json --if-revision 0 --json
relavium models pricing example/chat-v1 --provider example-ai --clear --dry-run --json
```

The second command previews removal. To commit it, replace `--dry-run` with
`--if-revision <revision>` from the removal preview. A changed override
returns `override_changed`. The revision protects the stored override only.
Review again if the file or rate conditions change. Without `--dry-run` the
command writes immediately, including when `--if-revision` is omitted.

### Signed catalog commands

The development CLI embeds three stable public roots. A new home starts
offline. `relavium catalog status --json` reports `partial`, `reason: "empty"`
and `source: "shipped_seed"` with exit 0 until installation. A build without
pins reports `unconfigured`. A mirror cannot supply trust roots.

Run `relavium catalog update` to download model and connection metadata
from the configured HTTPS origin. The server sees the network address and
the generic client name `relavium-catalog/1`. Skip the command to stay
offline or use `catalog import`. Scheduled updates are off. The public
directory and `models refresh --catalog` are independent of installation.
The [manual profile](../../decisions/0229-publish-signed-setup-metadata-on-request.md)
reports `scope: "setup"`, `refresh: "manual"` and `deployments` on installed
status and verification. It refuses bundles with price rows. Shipped rates
and local overrides keep their existing authority. See the
[configuration contract](../contracts/config-spec.md#local-catalog-policy-and-credit-caps).

| Command | Result |
|---|---|
| `catalog status` | Read the selected generation locally. Report `generation`, `source`, `bundledModelsSha256`, `pinned`, `ageDays` since admission, `onlineExpired`, `verified`, `clockRewound`, `installedAt`, `admittedAt` and provider, price and withdrawal counts when available. A local receipt can supply `latestManifestSha256`, `activeManifestSha256`, `pinnedManifestSha256` and recovery information even if the bundle is missing. Inspect `verified` before relying on a generation. `bundledModelsSha256` identifies the built-in model snapshot. `generation.manifestSha256` identifies the selected signed release. A named diff includes known withdrawals from both the active and pinned releases. |
| `catalog verify` | Verify the selected local generation. A withdrawn selection that can no longer support new work returns `revoked`. |
| `catalog diff [<manifest-sha256>]` | Read the selected or specified installed generation’s published `changes` and `revocations`. Human output shows up to 20 of each. JSON includes the complete bounded lists. |
| `catalog update`, `catalog import <bundle>` | Verify and install via the configured channel or a local exchange file. Return `generation` and, if different, `pinnedManifestSha256`. An update leaves an existing pin in place. |
| `catalog export <file>` | Write a portable signed exchange to a new path. |
| `catalog pin <manifest-sha256>`, `catalog unpin` | Select an eligible installed generation by its full manifest digest, or clear the selection. `pinned` is the digest on pin and `null` on unpin. A pin cannot override withdrawals. |

### Machine outcomes and exits

Legacy invocations keep field keys, nullability and record order. In
particular `provider list --json` retains one record per provider with
`name`, `baseUrl`, `keySet`, `verified` and `verifyDetail`. A local list
leaves both verification fields null. Reviewed connections add custody
metadata from the current physical registry. Key and cleanup facts are null
when that registry could not be checked. `models refresh --json` emits
`{ provider, status, added, updated, deactivated, error }` per native provider,
and includes `route` for each reviewed connection. A reviewed account check
reports its status with null change counts. Provider records come
before any `{ source: "catalog", status, models, added, reason? }` record.
Retain the legacy partial-result and no-provider exit rules. New public
catalog data reaches this compatibility view after verification.

The following management commands emit **one terminal NDJSON object** on
stdout for a completed `--json` action, including a handled refusal.
The envelope has `schemaVersion: 1`, canonical `action` (for example
`"models favorite"`), `status` (`ok`, `partial`, `refused` or `failed`)
and a stable `reason` on non-success. Identity fields appear where known.
Parser errors, startup failures, interruption and output failure can occur
before a command result. Keep stderr and the process exit separate.
The legacy lists, refresh report, built-in commands and
[`provider checks`](#read-command---json-output) retain their own formats.
In particular, an empty check history produces zero stdout lines.

| Action family | Result fields |
|---|---|
| Definition init/export | `format` (`toml` or `yaml`) and normalized `definition`, or `output: "written"` for a file. Plain stdout without a file contains only the portable text. |
| Definition validation, import, custom add and rebind | `valid` and bounded `diagnostics` when applicable. Successful validation adds `localImportIdAllowed`. Draft and approval details follow below. `models add` returns the updated draft. |
| Custom provider lifecycle | `provider`, lifecycle state and revision on success. A removal can add `cleanupPending`. |
| Custom `provider refresh` and `provider test` | `provider`, `route`, `evidence.discovery.status`, `modelCount` and `models` for a discovery result. Refresh adds `saved`. Test and environment-source reads do not persist an account observation. |
| `provider probe` | `evidence.text` gives the individual check verdict and usage or reason when available. A skipped check is a top-level refusal. |
| `models favorite`, `hide`, `show`, `alias` | `provider`, `route`, `model` and the changed `favorite` or `hidden` boolean, or `alias` (string or `null`). Removing a favorite returns `favorite: false`. |
| `models default` | The selected deployment and `scope`, or `scope: "project"` with `inherited: true` when clearing the project override. |
| `models explain` | `reference`, `provider`, `model`, `route`, `source` and known limits, lifecycle or replacement. The optional `providerFeatures` includes reported inputs, tool and reasoning evidence, cache behavior, and published price observations. This offline inspection makes no claim about live access or cost. |
| Route pricing | `preview`, deployment, `source` (`operator` or `cleared`), `previousRevision`, `revision`, `previous`, `proposed`, `effective.before` and `effective.after`. A set includes `unit`, `scale` and `evidenceRef`. |
| `catalog` | `channel` and the [operation-specific fields](#signed-catalog-commands). A generation identity includes `channel`, `epoch`, `sequence` and `manifestSha256`. |

Successful draft import and inspection return `provider` (the slug),
`state: "draft"`, `revision` (positive integer), `createdAt` (ISO UTC),
`definitionSha256` (hex SHA-256), `replaceVersion` (the guarded update token),
`routeCount` (including the default)
and `modelCount` (declared model entries, including distinct route memberships).
Validation, import and inspection return `route`, `protocol` and `routeKey`
for the proposed deployment when known. An accessible SQLite registry in
an invalid format gets a storage or saved-draft reason. Unexpected driver
or cleanup faults follow the existing infrastructure exit family.
Successful `provider rebind` adds `approvalRevision` and `credentialSource`.
A replacement includes `removedRoutes`. If a prior identifier is unsafe to
display, the result omits it and adds `removedRouteIdentifiersOmitted: true`.
`models explain` reads exact local model metadata. For catalog entries,
`textStreaming` reports `recorded` or `unverified` and `toolRoundTrip`
reports `verified` or `unverified` for the displayed route. These fields
describe catalog evidence. They do not determine account access or the
native adapter's protocol. The reviewed OpenRouter listing is now
packaged. `relavium models explain openrouter/openai/gpt-6.3-astra`
preserves the slash in the upstream ID. A future `browser-only` listing
outside the package grants no connection, pricing or execution authority.
Private declarations retain precedence.

For packaged deployments, `providerFeatures.prices` retains the published
scope, time window, input tier, meter, unit, denominator and evidence
reference where available. `pricingIncomplete` identifies partial public
coverage. Missing or observation-only prices cannot authorize spending.
The models list can include `toolAttempt` or `streamAttempt` with
`attemptScopes` listing `interactive-chat` and `workflow-agent`. The legacy
`attemptScope` field keeps its `interactive-chat` value for existing readers.
These fields mark an available attempt without a recorded round trip. See
[personal chat billing](provider-and-model-management.md#choosing-a-model-without-a-price).

With bundled data or the manual setup profile, `builtin-snapshot` identifies
an exact built-in pair absent from the published roster and browser listings.
For example, `relavium models explain anthropic/claude-haiku-4-5` reads its
bundled limits on `default`. These records omit lifecycle and catalog
evidence. Inspection grants no execution or setup rights. A named listing
for the same pair precludes this fallback, even with `--route default`.
A signed withdrawal or unreadable local authority also prevents fallback.
For published built-ins, JSON retains the published limits. Human output
labels differing or additional snapshot bounds separately.

Logical registry contents
stay read-only. SQLite can open WAL sidecars when reading an existing database.
Known storage failures report status `failed` and exit 1.
Draft inspection includes `routeApproval` for the current definition with
`state` (`approved`, `expired` or the applicable `catalogBlock`), `revision`, `credentialSource` and
`approvedAt`. If a keychain binding was recorded for that approval,
`keyCustody` reports `state: "recorded"` and its `revision` without opening
the keychain.

Custom `provider set-key` and `provider remove-key` return `state: "draft"`
with `credentialState` of `stored`, `removed` or `unchanged`. A stored
key adds `bindingRevision`. `cleanupPending: true` means the local change
committed and a keychain cleanup remains outstanding. Neither key values nor
keychain account identifiers appear in these records.

Check the process exit and status together. A partial observation can be
useful even when the command fails.

| Operation | Exit and example reasons |
|---|---|
| Accepted changes and complete reads | `0`. For `catalog status` a partial local view such as `unconfigured` or `empty` also exits `0`. |
| Model preferences, additions and explanation | Refused input exits `2`. Examples include `invalid_invocation`, `route_not_declared`, `alias_in_use`, `tools_unsupported`, `verified_price_required`, `provider_not_found`, `model_not_found` and `ambiguous_route`. A classified storage failure exits `1`. |
| Single custom route discovery | Incomplete or failed discovery exits `1`, including `partial` with observed rows. A failed cache write (`cache_unavailable`) or superseded result also exits `1`. Local refusals including `unsupported`, `route_not_approved` and `policy_required` exit `2`. |
| Paid route probe | A failed check such as `outcome_unknown` exits `1`. A refusal before sending, including `price_admission_unavailable`, exits `2`. |
| Definition and credential operations | Invalid input or unmet local preconditions exit `2`, for example `invalid_definition`, `route_not_found`, `binding_policy_required` or `confirmation_required`. Classified registry and commit failures exit `1`. |
| Provider lifecycle and route pricing | Local refusals, including a stale override, exit `2`. Lifecycle `unavailable` and pricing `storage_unavailable` exit `1`. |
| Signed catalog operations other than status | `storage_unavailable`, `verification_failed`, `rate_limited`, `clock_changed` and `concurrent_change` exit `1`. Unmet prerequisites such as `unconfigured`, `invalid_generation` and `upgrade_required` exit `2`. |

These examples are action-specific. Handle unknown reasons without parsing
a human diagnostic. Existing process signal, infrastructure, run and session
exit families still apply. Records omit keys, environment values and raw
provider errors.

## Web access in interactive chat

Ask the built-in agent to read a public HTTPS URL or search directly.
[Web access](chat-session.md#interactive-web-access) in `/permissions`
manages project opt-outs, existing restrictions and the optional paid
account. Inspect [mode behavior](command-permissions.md#interactive-network-actions)
before using Auto. No separate shell switch enables unattended Web calls.
A one-shot Auto invocation cannot use the new chat grants. Supplying
`--config` disables built-in page reads, anonymous, guided and keyed
search (also for authored agents), and all built-in network MCP tools.
[Authored HTTP](chat-session.md#authored-http-review) uses its own review.
The MCP commands below retain their own registration and testing rules.

## MVP-9 MCP commands

The commands use the same host operations as [Home and chat management](mcp-management.md).
Activation follows [ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md).
Local reads and dry runs require no credential access or connection. Shell
flags confer neither spawn consent nor tool authority except through the
specific consent input documented below.

| Command | Contract |
|---|---|
| `relavium mcp list [--offset <offset>]` | List local registrations, source, transport, saved revision, last check, credential and attachment state, unattended decision and next eligible actions. Pass a reported page offset to read another page. Opening the list does not test a connection. |
| `relavium mcp add <name> …`, `relavium mcp edit <name> …` | Build a typed candidate for the verified operator file. Edit only the fields supplied. `--dry-run` shows a safe preview and its revision. A non-TTY write requires `--if-revision <revision>`. The first add uses `--if-revision absent` only when the target file is absent. An existing file uses the token from its own preview. |
| `relavium mcp test <name> [--allow-mcp-stdio <digest>]` | Connect and discover explicitly, within existing consent and bounded transport policy. Runs no tool. A TTY can ask for a missing stdio spawn approval. Non-TTY uses an existing grant or the exact invocation-scoped digest under ADR-0084. Network credentials require an already approved exact binding in non-TTY. |
| `relavium mcp attach <name> --scope <operator\|project>`, `relavium mcp detach <name> --scope <operator\|project>` | Review or withdraw an exact tool selection. `--tool <id>` is repeatable for attach. A TTY can choose by form. Attach may perform bounded discovery with the same `--allow-mcp-stdio <digest>` as test. Non-TTY attach requires an already approved exact attachment and repeats it idempotently. It cannot create authority or permit unattended use. Non-TTY detach requires `--force` and the current attachment revision via `--if-revision`. Use `detach --auto-only` with the scoped `attachments[].auto.version` from `mcp list --json` to stop unattended network tools while retaining the attachment. A changed decision refuses the operation. No flag grants Auto access. See the [supported development profiles](mcp-management.md#network-attachments-in-chat). |
| `relavium mcp enable <name>`, `relavium mcp disable <name>`, `relavium mcp remove <name>` | Change an operator registration through the conditional config writer. Non-TTY uses `--if-revision`. Non-TTY removal additionally requires `--force`. For changes affecting network attachments use the action's own `--dry-run` revision. It also covers dependent Auto decisions. Enable prompts for applicable revalidation through management. |
| `relavium mcp set-secret <name> [--server <name>]`, `relavium mcp remove-secret <name> [--server <name>]` | With `--server`, address the reviewed network binding. Without it, address existing stdio custody. Input uses a masked prompt or the bounded stdin convention. A non-TTY network set requires current local destination approval. Non-TTY remove requires `--force` and the current binding or credential revision via `--if-revision`. Key material never appears in argv. |

When a committed edit, enable, disable or removal retires a previous
operator registration, the JSON record includes `cleanupPending`.
A value of `false` confirms cache retirement. A value of `true` means the
change was saved but some cached data could remain. Check the current
registration before retrying. For `mcp attach`, an unresolved stdio
program returns `status: refused`, `reason: stdio_unavailable` and exit 2.

Add accepts `--transport <stdio|http|sse|websocket>`. Prefer `http` for
Streamable HTTP. `sse` is a deprecated compatibility transport. Remote
WebSocket is refused before publication. An unauthenticated local WebSocket
requires the explicit supported local endpoint opt-in. Stdio uses
`--command <path>`, repeatable `--arg <value>` and repeatable
`--env-secret <variable>=<name>`. Network uses `--url <url>` and the existing
transport limits. `--connect-timeout-ms <ms>` is bounded by the
[connect deadlines](../shared-core/mcp-integration.md#connect-and-call-deadlines).
`--bearer-secret <name>` writes the typed HTTPS authentication reference.
It conflicts with `--allow-local-endpoint`. Replacing or clearing confirmed
fields keeps the same publication and fresh-consent rules. When the list
withholds an operator registration name, pass its `legacy/<digest>` identifier
to `disable` or `remove`. Enable and disable never change authored project files.
Registration previews include dependent attachment, destination and
credential revisions, including before the first attachment. A change
withdraws saved network Auto permissions for that operator registration
even if the TOML entry was manually removed or changed to another transport.
An explicit disable invalidates prior destination approval even before the
first attachment, including when the file already says disabled. Request a
fresh preview if either the config or its attachments changed.
A late save failure after restriction reports `mcp_authority_restricted`
with the attachment disposition. `autoWithdrawn: true` records completed
Auto withdrawal even when the registration itself could not be saved.
Interactive network attachment uses the installed development profiles
and requires a live terminal for discovery and approval. A headless
comparison of a saved selection does no discovery. The local list may
show `unverified` for a saved Auto decision when it lacks proof of current
model recipients. Recheck in the interactive management surface, where
unattended permission has its own TTY confirmation.

For legacy SSE with a separate POST destination, include
`--sse-continuation-path /messages` when reviewing the credential with
`mcp set-secret`. The review shows the entry URL and exact same-origin POST
path. The transport accepts the live continuation query on that path.
Reusing a reviewed binding headlessly cannot change its continuation path.
For historical credentials with the same registration name, use
`mcp remove-secret … --scope operator|workspace|project` to select the
source. Read the scoped attachment revision in `mcp list --json` before
scripted withdrawal. A completed connection test reports `bearer_sent`
when the host used the approved token. A successfully initialized server
without the tools capability returns `discovery: not_supported` and exit 0.

### MCP machine outcomes

Use [the new management envelope](#machine-outcomes-and-exits) with
`schemaVersion: 1`, canonical `action`, `status` and a stable `reason` on
non-success. Include the relevant `serverId`, `scope`, `transport`, and
opaque revision when known. The list returns one envelope with a bounded
`registrations[]`, including an empty array on a successful empty read.
Each page holds up to 512 registrations. A paged response includes
`offset`, `total` and the available `previousOffset` or `nextOffset`.
An inventory with a configuration collision sets `registrationCollision` to
`true` and shows the saved declarations by source. Use the identifier from
the operator row for restrictive repair. Duplicate names within one file
require manual repair.
Mutations put `draft`, `committed`, `conflict`, `cancelled` or `failed` in
`outcome`. Keep `status` in `ok|partial|refused|failed`. A dry-run draft,
completed mutation or cancellation before publication returns status `ok`
and exit 0. A conflict or missing authority returns `refused` and exit 2.
A classified storage, transport or ambiguous effect failure returns
`failed` and exit 1. A partial completed discovery returns `partial` and
exit 1. A cancellation after commit reports the committed outcome when
output is deliverable. Existing process signal and infrastructure exits apply.
Projection never includes credential values, account identifiers or server payloads.
