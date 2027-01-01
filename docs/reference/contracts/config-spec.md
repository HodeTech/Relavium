# Configuration Specification

- **Status**: Stable reference with explicitly marked Proposed and accepted, unimplemented additions
- **Scope**: Where Relavium reads configuration from, and how global and per-project settings are merged.
- **Related**: [workflow-yaml-spec.md](workflow-yaml-spec.md), [agent-yaml-spec.md](agent-yaml-spec.md), [../desktop/keychain-and-secrets.md](../desktop/keychain-and-secrets.md), [../cli/commands.md](../cli/commands.md), [../../architecture/local-first-and-security.md](../../architecture/local-first-and-security.md)

Relavium uses a two-level configuration model that mirrors VS Code's **user vs. workspace** split: a **global** config in the user's home directory, and a **per-project** config committed alongside the code. The per-project layer overrides the global layer. A directory the user opens *is* the workspace — there is no separate "project" concept; the filesystem directory is the unit of organization, which makes git integration trivial.

Config files are **TOML 1.0**. They are decoded to plain objects by the surface that reads them (the CLI in build phase 2 — [ADR-0048](../../decisions/0048-toml-config-parser.md)), then validated against the strict `@relavium/shared` config schemas ([ADR-0033](../../decisions/0033-strict-config-files-amends-0023.md)); the engine never reads config files itself. Numeric range diagnostics identify the field, schema-side bound and inclusive/exclusive operator without displaying the rejected value; loader and preference-writer validation share that formatter.

<a id="proposed-starting-chat-mode--mvp-3"></a>

## Starting chat mode — MVP-3

**Accepted implementation on development (2026-11-12):** approved with
[ADR-0116](../../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md).
The [Step 3 acceptance](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-3-acceptance-2026-11-12)
records independent reviews and verification; the checkpoint PR carries combined
CI and maintainer review. The implementation retains the rules below.

| Location | Key | Accepted values |
|---|---|---|
| Operator global `[preferences]` | `default_mode` | `ask`, `plan`, `accept-edits`, `auto` |
| Workspace/project `[chat]` | `default_mode` | `ask`, `plan` |
| Operator global `[preferences]` | `default_mode_hint_shown` | Boolean; absent means not acknowledged |

No global `[chat]` table, environment override or new CLI flag is introduced.
Project > workspace > global > `ask` is the mode preference order. A repository
layer (project or workspace) may choose only a prompting or read-only start —
`ask` or `plan`. `accept-edits` applies workspace file edits with no card
([ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md)
§3), so like `auto` it is an operator choice and a strict-config error in a
repository layer; a cloned repository can never lower the operator's approval
default. Validate every supplied value before resolving: a shadowed workspace
`accept-edits` or `auto` is still a strict-config error. Diagnostics name the file and key, never echo
arbitrary rejected values. Repository files cannot set the hint key.

*MVP-5 unit 9 (D103, [ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)):* `default_mode = "auto"` takes effect only while `[preferences].auto_risks_accepted` holds the current version of `auto`'s disclosure; otherwise the chat starts in `ask` with one notice and is not refused ([command-permissions.md](../cli/command-permissions.md#the-acceptance)). `relavium chat -p … --mode auto` is the one flag that selects `auto`, and it needs the same acceptance.

For interactive invocations, read and admit a live startup-auto authority
before model/tool work. Old, pending and replacement hosts share its revocation
state. Clear, reseat and resume resolve the current preference at the session
workspace. An observed narrower effective start, or read/validation failure,
revokes startup-auto before building; a failed/stale replacement cannot restore
it. Confirming a non-auto default revokes it before persistence, including write
failure; cancel before confirmation changes nothing. A newly read
`auto` without initial authority or an explicit trusted picker action refuses
the replacement; it never silently downgrades or reuses a permissive captured
value. Only a new invocation or confirmed trusted default-auto action can
re-admit it. Configured-auto hosts check the live admission at final dispatch;
revocation prevents new effects, without recalling already-dispatched effects.
Explicit current-session `/mode auto`/Shift+Tab is independent: it does not
restore startup authority and a default-setting change does not silently revoke
that explicit current-mode choice. Read/validation failure is visible. Neither
the ceiling nor current mode is restored from history. Non-interactive and
JSON execution always use effective `ask`; config validation still applies.

Live export, workflow discovery and doctor configuration probes use that same
pinned reader and revocation owner. Ephemeral model fallback uses provenance
from the already validated layers; it does not reopen a layer after the mode
observation. This is per-load provenance, not an atomic snapshot of concurrent
external filesystem changes.

Owned preference preparations report the actual validated global-mode read or
source inspection/load failure before merging updates. Non-auto/absent global
mode is sufficient to rule out effective auto at every repository layer. A
deliberate symlink write-only refusal does not establish that intentional reads
fail; unrelated serialization/publication errors are not configuration-read
observations. For a confirmed auto save only, re-observing its already displayed
non-auto baseline is not a newer narrowing. A different later source mode, any
read failure or independent revocation still defeats the pre-preparation
confirmation revision. Provider consent/acknowledgement, model defaults, mode
defaults and hint-state writers share the same invocation observer.

The [mode/default picker](../cli/chat-session.md#proposed-mvp-3-interaction-contract)
writes only global preferences through the existing typed writer. A successful
explicit operator selection can admit `auto` for this invocation; a model write
or a background reload cannot. Cancellation/refusal never widens authority or
publishes a new default. Confirmed narrowing remains live even if saving fails,
and the UI distinguishes that from an unsaved preference. A post-rename directory-sync warning is a published
preference with uncertain durability, not an unsaved choice. Retain the existing
symlink refusal, schema round-trip, unrelated-value preservation and rewrite
disclosure. A hint is acknowledged only after actual visible delivery and the
same honest writer outcomes; failure does not prevent chat.

An auto-save continuation also checks the revision captured at confirmation:
a later revocation, owner replacement or cancellation cannot restore authority
after an otherwise successful publication. The saved-file fact remains visible.

No backward-compatibility adapter or older-binary migration is required for this
development increment (maintainer, 2026-11-11). Strict validation and authority
checks are security requirements rather than legacy compatibility behavior.

<a id="remembered-first-run-skip--mvp-11"></a>

## Remembered first-run skip — MVP-11

**Implemented on `development` (MVP-11 unit 6, 2026-11-26):**
[ADR-0146](../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) §6
(the skip is remembered; the maintainer ruled it 2026-11-24), as operator-owned onboarding state under
[ADR-0112](../../decisions/0112-chat-network-grants-and-onboarding-state-are-operator-owned.md). The flow is
[home.md](../cli/home.md)'s; this section owns the key.

| Location | Key | Accepted values |
|---|---|---|
| Operator global `[preferences]` | `first_run_setup_skipped` | Boolean; `true` is the only value the CLI writes; absent means the setup has not been skipped |

- **What it records.** The operator skipped automatic first-run provider setup.
  It holds nothing the person typed. A remembered skip suppresses automatic
  setup. Open `/providers` from Home to connect later. Without a remembered
  skip, Home offers setup when there is no usable connection. A reviewed
  keyless local connection counts. See [Home](../cli/home.md).
- **Who writes it.** One closed setter (`prepareFirstRunSetupSkipped`, `apps/cli/src/config/write.ts`) that sets
  this key to `true` and nothing else, with every guarantee of the shared writer (final-component symlink
  refusal, schema round-trip, `0600`, atomic rename). It writes **only when no global config file exists yet**:
  the file is then created holding this key, so nothing is lost and no rewrite notice is owed. A config that
  already exists is **never rewritten for a skip** (a hand-made file would lose its comments and order, with no
  way to decline): the skip is not remembered, the file stays as it is byte for byte, and the Home says the
  setup opens again next launch. A refused or failed write (a symlink target, an unreadable or invalid file)
  says the same. A setup that was left rather than skipped (`Ctrl+C`, `Not now`) writes nothing.
- **Authority.** Global-only. It is not a key of the project or workspace schemas, so a repository file that
  declares it is a strict-config error (`config_error`, exit `2`); no agent, session or environment overlay can
  set it.
- **Compatibility.** An older strict binary (`relavium@0.1.1`) rejects the unknown key on any command that loads
  the config; remove the entry before running one.

## Locations

### Global — `~/.relavium/`

Created on first launch. Holds user-wide preferences and the registry of MCP servers.

Native file-write recovery keeps its separate, native-private sibling under
the operator home; it does not change this configuration directory's policy.
See the [staging custody and layout contract](../cli/native-filesystem-metadata.md#crash-staging-ownership-and-recovery).

```
~/.relavium/
  config.toml        # global preferences, MCP server registrations, update channel
  ipc.json           # desktop loopback server discovery (port, authToken, pid) — see ipc-contract.md
  history.db         # cross-project run history (SQLite; desktop: SQLCipher, CLI: unencrypted + 0600/0700 OS perms — ADR-0050) — see shared-core/database-schema.md
  secrets.enc        # RESERVED encrypted-file key fallback (deferred past v1.0; Argon2id KDF) — see keychain-and-secrets.md
  command-grants.ndjson  # legacy command grant digests, read only by permissions housekeeping — NOT configuration; see ../cli/command-permissions.md
```

Automatic global `tmp/` provisioning is removed; existing directories are not deleted. Ordinary chat has no production scratch allocator. The host-only [scratch descriptor prerequisite](../shared-core/built-in-tools.md#host-issued-scratch) supports the future [Phase 2.6.N artifact-store producer](../../roadmap/phases/phase-2.6-conversational-authoring.md#26n--child-session-foundation-catalog-spawn-standardized-io-lineage).

> API keys are **not** stored in `config.toml`. They live in the OS keychain; the CLI's headless/CI fallback is the env var `RELAVIUM_<PROVIDER>_API_KEY`. The `secrets.enc` encrypted-file fallback is **deferred past v1.0** (it needs a proper Argon2id KDF). See [../desktop/keychain-and-secrets.md](../desktop/keychain-and-secrets.md).

> **MVP-2 step 2 accepted on development (2026-11-10):** the keychain/`RELAVIUM_*`
> chain includes the eligible standard-variable fallback under the
> [credential-source contract](#proposed-standard-environment-key-consent--mvp-2).
> Interactive consent and custom-endpoint exclusion apply as specified there;
> this is development acceptance, not a published-release claim.

### Per-project — `<projectRoot>/.relavium/`

Committed to git (minus secrets) so a team shares the same workflows and agents.

```
<projectRoot>/.relavium/
  project.toml                       # project-level defaults and overrides
  workspace.toml                     # OPTIONAL shared variables (default model, shared tool configs)
  workflows/*.relavium.yaml          # workflow definitions
  agents/*.agent.yaml                # agent definitions
```

CLI run history lives in the [operator database](../shared-core/database-schema.md#storage-layout).
The project root’s `.relaviumignore` controls file discovery. Use
`.gitignore` separately to exclude local files from Git.

Opening a workspace loads every `*.relavium.yaml` and `*.agent.yaml` under `<projectRoot>/.relavium/`. An optional `workspace.toml` can declare shared variables (default model, shared tool configs) inherited by all workflows in that workspace.

**MVP-2 step 3 accepted on development (2026-11-10):** CLI
project discovery walks upward from cwd but stops at home. The global
`~/.relavium` subtree and canonical aliases are never project configuration or
catalogs. Global `config.toml` still loads as operator configuration; a
`workspace.toml` or `project.toml` in that global folder is not a project layer.
The [init/authoring contract](../cli/commands.md#relavium-init) owns safe creation,
home fallback refusal and the read-only remedy for old global artifacts.

## Resolution order

For any single setting, the **last writer wins**, evaluated in this order:

```mermaid
flowchart LR
  G["~/.relavium/config.toml\n(global)"] --> W["<projectRoot>/.relavium/workspace.toml\n(workspace)"]
  W --> P["<projectRoot>/.relavium/project.toml\n(project)"]
  P --> CLI["CLI flag / env var\n(per-invocation)"]
```

1. **Global** (`~/.relavium/config.toml`) — lowest precedence; user defaults.
2. **Workspace** (`workspace.toml`) — shared, committed variables for everything in the directory.
3. **Project** (`project.toml`) — project-specific overrides.
4. **Per-invocation** — a CLI flag or environment variable for a single run; highest precedence. See [../cli/commands.md](../cli/commands.md).

This general precedence never creates filesystem authority. Only the explicit invocation grants in [CLI commands](../cli/commands.md#global-options) authorize extra roots; committed config can only narrow them through the [chat selector](#chat-filesystem-root-selectors). No environment variable grants a root.

MCP server registrations **union** across layers rather than following this precedence: globally registered servers (`config.toml`) plus any project-scoped servers. A duplicate `name` is **refused, not overridden** — whether it appears in more than one layer, or twice within a single file — see the **Project-scoped MCP servers** note under [`project.toml` / `workspace.toml`](#projecttoml--workspacetoml-project--keys) for the rule and its remedies, and [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md) for the registration shape.

## `config.toml` (global) — keys

```toml
update_channel = "stable"          # stable | beta

[catalog]
# Opt in to a models.dev metadata refresh when listing models.
# The shipped snapshot is available offline. Missing rates stay unknown.
auto_refresh = false

[preferences]
default_mode = "ask"               # ask | plan | accept-edits | auto; only this operator-owned layer may select auto.
default_mode_hint_shown = false     # Acknowledged only after the starting-mode hint was visibly delivered.
first_run_setup_skipped = true      # ADR-0146 §6 (MVP-11 unit 6): the person skipped the Home's first-run provider setup, so the Home no longer opens it by itself. Operator-owned and global-only; `true` is the only value the CLI writes, and only when NO global config file exists yet — see "Remembered first-run skip" below. Absent ⇒ offer setup while no connection is usable.
default_model = "claude-sonnet-4-6"
default_provider = "anthropic"     # Provider paired with this default_model. Set it explicitly for ambiguous model IDs.
reasoning_effort = "medium"        # ADR-0066 §6: the GLOBAL default reasoning-effort tier — off | low | medium | high | max; the fallback BELOW any [chat].reasoning_effort. Written by the /models picker's effort sub-step. Absent ⇒ no reasoning control (the provider default).
theme = "dark"                     # Legacy string. The CLI does not use it to select colours.
terminal_palette_v1 = "terminal"    # terminal (default), pastel-dark or pastel-light. Without true colour the terminal palette applies. The saved value stays unchanged.
reduce_motion = false              # Skip Home page transitions and use static progress indicators. Independent of colour. Inline progress is always static.
alt_screen = true                  # Home and chat use full screen by default on capable terminals. A standalone run stays inline. Use false or --no-alt-screen for native scrollback and screen readers.
                                   # Machine output remains plain. See [accessibility.md](../cli/accessibility.md) for support and overrides.
mouse = true                       # ADR-0068 §e (2.6.F Step 5e): terminal mouse reporting (DECSET 1002+1006) INSIDE the full-screen renderer — what makes the wheel scroll the transcript and what lets Relavium run its OWN click-drag selection (Step 6). DEFAULT ON. Set `false` (or pass `--no-mouse`) to turn it off durably: the wheel stops scrolling (PgUp/PgDn + Ctrl+Home/Ctrl+End still page), in-app selection and copy-on-select go with it, and the emulator's native click-drag SELECTION works again without a modifier. The `--no-mouse` flag overrides this key. Ignored outside the alt screen — the inline renderer never enables mouse reporting. See [accessibility.md](../cli/accessibility.md).
show_banner = true                 # ADR-0068 (2.6.F Step 5g), meaning revised by ADR-0146 §1 and §3 (MVP-11 unit 7, maintainer 2026-11-26): the landing's block — the wordmark, the rail and its taglines — on page 1 of the Home. `true` or ABSENT ⇒ the block, always: page 1 is the landing in BOTH states of the Home (nothing to continue, or something to continue behind `↓`). `false` ⇒ the one-line spaced wordmark (`R  E  L  A  V  I  U  M`) in its place, whatever the Home holds. (Before MVP-11 an ABSENT key showed the banner only while the Home was empty, and `false` meant never.) The block's rail draws its plain ASCII form whenever colour is off (`NO_COLOR` / `--no-color`). Cosmetic: it gates no feature.
export_hint = true                 # ADR-0058: show the optional /export tip after the first eligible successful exchange in a new interactive chat. /settings terminal edits this global preference.
copy_on_select = true              # ADR-0068 §e (2.6.F Step 6e): releasing a mouse drag writes the selection to the system clipboard over OSC 52. DEFAULT ON. Set `false` to keep the highlight while never touching the clipboard — a stray drag then cannot clobber what you copied elsewhere. There is no flag: `--no-mouse` already removes the gesture. Meaningless without `mouse`, and IGNORED when it is off. `/copy` copies the whole transcript on demand regardless. OSC 52 has no acknowledgement, so a copy is attempted, never confirmed — see [accessibility.md](../cli/accessibility.md) for the tmux and VS Code Remote SSH caveats.
max_turns = 50                     # optional example: maximum user turns in a chat session. Off when omitted from every applicable layer.
max_tool_turns = 16                # optional example: cumulative tool rounds per task. 1–256.
checkpoint_tool_turns = 32         # optional example: prompts at this tool-round interval in an interactive chat. 1–256.
max_tool_corrections = 3           # consecutive no-progress rounds a turn tolerates (ADR-0131). 0–10.
# web_searches_per_turn = 3        # Optional Exa cap per turn, off when omitted.
# web_page_reads_per_turn = 5      # Independent optional page cap, off when omitted.
# Delegation and budgets (ADR-0202). These are operator defaults/ceilings; a project or workspace
# [chat] value may only lower them, and a repository 0 never erases a positive cap here.
stop_on_unknown_usage = false       # optional global chat spending stop (ADR-0298)
chat_max_cost_microcents = 0        # 0 = off; >0 = whole-chat pre-egress cost cap (project/workspace override: max_cost_microcents)
chat_max_total_tokens = 0           # 0 = off; >0 = whole-chat token cap checked before each USER turn
delegation_max_active = 20          # live workers across the whole tree; 0 = unlimited
delegation_max_depth = 3            # 1 = direct workers only; 3 = three worker levels (contract maximum)
delegation_child_max_cost_microcents = 0   # 0 = no separate per-worker cost slice
delegation_child_max_total_tokens = 0      # 0 = no separate per-worker token cap

[[mcp_servers]]                    # repeatable — an agent references one by name via `ref:` (ADR-0052 §5)
name = "filesystem"
transport = "stdio"                # stdio | http | websocket
command = "npx -y @modelcontextprotocol/server-filesystem"
args = ["--root", "~/projects"]
autostart = true                   # accepted, reserved for a future always-on pool — NOT acted on in 2.R (a server connects on demand)
# url = "https://host/mcp"         # for transport = http (Streamable HTTP); a `websocket` server uses wss://
# env = { TOKEN = "{{secrets.github_token}}" }   # stdio only — resolved from the isolated mcp-secret:* keychain, injected into the spawned child; rejected on a network transport (network Bearer uses the MVP-9 auth reference below)
# allow_local_endpoint = true      # opt into a private/loopback url (network transports only, ADR-0053 §3)
# connect_timeout_ms = 180000      # raise this server's connect deadline (any transport; max 600000, ADR-0088 §1.4)
# auth = { mode = "bearer", secret = "docs-access" }  # MVP-9, reviewed public HTTPS binding only
```

A `transport = "http"` / `"websocket"` registration requires a `url` (`http(s)` for `http`, `ws(s)` for
`websocket`); the url is SSRF-guarded (a private/loopback host is rejected unless `allow_local_endpoint` is set;
a remote host must be `https`/`wss`) and must not embed credentials. **A `websocket` registration must be
local** — a remote one is refused, because that transport can be neither address-pinned nor byte-bounded; use
`http` ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §2.3). A registration's transport is
**`stdio | http | websocket`**, plus the deprecated **`sse`** alias of `http` (accepted for older servers, same
`http(s)` url) — symmetric with an inline `agent.mcp_servers` entry; prefer `http` for new servers. The
stdio-only fields (`command`/`args`/`env`) are rejected on a network registration, and the network-only fields
(`url`/`allow_local_endpoint`) on a stdio one. **`connect_timeout_ms` is the one connection field legal on every
transport** — a cold container is slow the same way a cold `npx` is — and it is validated by the *same* schema
the inline form uses (max 600 000, rejected rather than clamped), so a by-name `ref` is not a way around the
ceiling ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §1.4). An agent consumes a registration
with `- ref: filesystem` (see [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md)).

A stdio registration's **`env` may not declare a name that redirects the interpreter, the dynamic loader, or a
tool's configuration** — `NODE_OPTIONS`, `PATH`, `ZDOTDIR`, `BASH_ENV`, `HOME`, `LD_*`, `DYLD_*`, `GIT_*`,
`PYTHON*`, `NPM_CONFIG_*`, `BASH_FUNC_*` and the rest of the shared denylist. This is an **authored error**:
the registration is rejected at parse rather than silently dropped at spawn, because an author who wrote it
believed it would take effect. The match is case-insensitive, and the same rule governs `run_command`'s
`declared_env` and an inline `agent.mcp_servers` entry — one list, in `@relavium/shared`, so the two process
hosts cannot drift. Cloud, Kubernetes and Terraform config/credential overrides join the same [shared predicate](../../../packages/shared/src/declared-env.ts), case-insensitively ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md) §4). Credentials
belong in `env` as `{{secrets.*}}` references, which are unaffected.

Registering a stdio server does **not** authorize spawning it: a local MCP program still needs the user's
consent on the machine that runs it, per-machine and per-declaration
([mcp-integration.md](../shared-core/mcp-integration.md#consent-before-a-local-stdio-spawn-cross-surface-contract)).
A config file is committed to a repository; a grant is not.

> **Writing the global config** ([ADR-0063](../../decisions/0063-cli-config-write-contract.md)). Config is
> hand-edited and git-committable. The CLI can persist selected operator defaults. The
> [`/settings` popup](../cli/settings.md) edits its supported operator preferences one row at a time.
> **New chats** in [`/models`](../cli/provider-and-model-management.md#model-picker-and-preferences)
> and `models default --scope user` save `[preferences].default_model` and
> `default_provider` together. First-run setup can save a starter when
> no default exists. The picker can also save `reasoning_effort`.
> Reviewed models include `[preferences.default_model_deployment]`.
> Selecting a built-in model clears that table.
> MVP-2's operator-state writers are implemented
> and accepted on `development`; they separately admit only `standard_env_key_consent` and
> `keychain_unavailable_acknowledged`, under the contract below. MVP-3 separately
> admits `default_mode` and the true-only `default_mode_hint_shown` through closed
> setters, and MVP-11 (unit 6) admits the true-only `first_run_setup_skipped` through its
> own closed setter ([Remembered first-run skip](#remembered-first-run-skip--mvp-11)). These groups use
> closed **typed setters** (never a generic key/value
> writer), so a secret can never be written by construction (there is no `api_key` field in the schema; keys live
> only in the OS keychain, [ADR-0006](../../decisions/0006-os-keychain-for-api-keys.md)). A partial write leaves
> the other key unchanged (a model-only pick never clears a prior effort default).
> The write is **atomically published with qualified durability**: create a
> `0600` temp file in the `0700` `~/.relavium/`, require its file `fsync`, then
> `rename` over the target. Rename is the publication point. Parent-directory
> `fsync` is best effort across supported platforms; failure after publication
> does not undo the visible file, and crash persistence is not guaranteed.
> The writer both
> re-validates the merged object against the strict `GlobalConfigSchema` AND re-parses the emitted TOML back
> through the schema before the rename. It also enforces the loader's byte limit on emitted text.
> A pre-publication failure leaves the target
> unchanged; no post-rename failure is described as rollback. Two documented tradeoffs: re-serialization
> **drops comments and key ordering** in `config.toml` (the global file is a preference store, not a
> hand-curated artifact — project/workspace files are never written by the tool); [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md) checks the exact source revision before staging and again immediately before rename. Observed conflicts refuse the write. An independent writer can still change the file between the comparison and rename.

### Reviewed model defaults — MVP-9

`[preferences].default_model_deployment` is written by the model picker for an
approved custom deployment. The table contains `provider`, `model`, `route`
and the full `routeKey` fingerprint checked at dispatch. The provider and
model pair must match `default_provider` and `default_model` in the same
operator configuration. The selected deployment cannot move to another
recipient after a definition change. Project model defaults are operator-local
and are read from the [database](../shared-core/database-schema.md#provider-lifecycle-and-local-model-preferences).
A project choice takes precedence over file defaults when starting a new
chat. `relavium models default inherit --scope project` clears this local
override. It leaves the project files, user preferences and saved sessions
unchanged. See [selection order](../shared-core/provider-and-model-resolution.md#selection-order).

### MCP registration writes — MVP-9

[ADR-0193](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md)
adds a closed operation for creating, editing, enabling, disabling or
removing a typed operator registration. It targets only the verified
`~/.relavium/config.toml`. An alternate `--config` can supply read context.
It cannot redirect this writer, even to another operator file. Refuse a
mutation requested with an alternate target. Project and workspace sources
remain authored and read-only. Their entries can be copied into the operator
file under a fresh name through explicit review.

Prepare a candidate from the strict parsed file and expose an opaque revision
bound to the admitted file identity and SHA-256 of its exact source bytes.
The token `absent` represents verified absence at the designated path.
Compare the exact source and identity at preparation and at publication.
For a previously absent target, publish with exclusive creation. Cooperating
MCP writers serialize the compare and publish sequence for the canonical
target. Use the existing prepared writer's atomic publication and outcome
rules, including the [external editor comparison window](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md).
Refuse a stale token, unsafe path or a target owner/mode change. Report the
durable publication outcome on cancellation when deliverable.

Strictly validate the entire emitted file and effective registration union
immediately before publication. Reject duplicate names and namespace
collisions in the active scope. Preserve supported unrelated config values.
The preview expressly discloses that TOML reserialization drops comments and
ordering in the operator file. Never rewrite an authored project or workspace.
Managed edits only accept closed typed connection fields. Reject credential
literals, arbitrary headers and recognizable secret values in command arguments
and environment values. Use named references for credentials under the
[network authentication contract](../shared-core/mcp-integration.md#network-authentication)
and the existing stdio secret syntax. `auth` is an optional closed Bearer
reference on the registration shape. Durable authority belongs to the
[operator authority store](../shared-core/mcp-integration.md#built-in-chat-agent-attachments).

## `project.toml` / `workspace.toml` (project) — keys

```toml
[defaults]
model = "claude-sonnet-4-6"        # default model for agents that omit one
fs_scope = "sandboxed"             # sandboxed | project | full (see filesystem tiers)
max_tokens_estimate = 4096         # estimate-only output fallback when the final wire request is uncapped (ADR-0101); never overrides an authored/mapped or surviving native cap, and never inserts a generation limit
media_job_poll_initial_ms = 5000   # async media-job (generateMedia LRO) first-poll delay + backoff base (1.AG/ADR-0045 §7)
media_job_poll_max_ms = 30000      # backoff cap: poll interval = min(initial × 2^(n-1), max), no jitter
media_job_deadline_ms = 1800000    # abandon a job past this (from submit) as a retryable timeout (30 min)
media_gc_grace_days = 7            # grace (in DAYS, minimum 1 — the schema rejects 0) before a zero-reference media handle's CAS bytes are reclaimed by the host media GC (P4/D11, ADR-0042 §4c). Resolved by the CLI (DAYS → ms) and threaded into the run-end GC's grace window; omit ⇒ the built-in 7-day default (DEFAULT_MEDIA_GC_GRACE_MS).

[defaults.media_cost_estimate]     # per-modality media-output UNIT-COUNT default for the pre-egress media cost estimate (1.AF/D17, ADR-0044 §3) — a COUNT, not a price; the per-unit price lives in the model catalog. Used when a media-output turn declares no volume. Omit the table for text-only workflows.
image = 1                          # assumed images per media-output turn
audio = 60                         # assumed audio-SECONDS per media-output turn
video = 10                         # assumed video-SECONDS per media-output turn

[variables]                        # available to all workflows in this workspace
focus_area = "security and type safety"

[chat]                             # agent-session (chat-mode) defaults — see contracts/agent-session-spec.md
default_mode = "ask"               # ask | plan; accept-edits and auto are strict errors in every repository layer (operator global [preferences] only).
default_model = "claude-sonnet-4-6"   # File default for new chats without an invocation or operator-local project choice.
default_provider = "anthropic"     # Provider from the same layer as default_model. Set it explicitly for ambiguous IDs.
reasoning_effort = "medium"        # ADR-0066: reasoning-effort tier baked onto the DEFAULT chat agent — off | low | medium | high | max; absent ⇒ no reasoning control (the provider default). Ignored on a model without a controllable reasoning tier.
fs_scope = "sandboxed"             # SAME tier enum as [defaults].fs_scope above (not re-listed here)
extra_roots = ["../shared"]         # OPTIONAL narrowing selector for invocation grants; project/workspace only — see Chat filesystem root selectors
max_turns = 50                     # optional example: hard session turn cap. 1–1000.
max_tool_turns = 16                # optional example: hard tool-round stop per task. 1–256.
checkpoint_tool_turns = 32         # optional example: interactive continue checkpoint interval. 1–256.
max_tool_corrections = 3           # ADR-0131/0136: consecutive no-progress rounds tolerated; 0–10; lower-only in a repository layer
max_messages = 200                 # history-trim threshold — consumed by `/trim` + auto-compaction (ADR-0062); older turns trimmed/summarized
auto_compact = true                # ADR-0096: permit measured next-request compaction when memory is omitted (operator fallback, then true)
compact_threshold = 0.8            # ADR-0062: the context-window fraction that triggers auto-compaction; a fraction in (0, 1] (operator fallback, then 0.8)
max_cost_microcents = 0            # 0 = unbounded; >0 = per-session pre-egress cost cap (the same governor as a workflow budget — ADR-0028). Capped by [preferences].chat_max_cost_microcents.
max_total_tokens = 0               # 0 = off; >0 = whole-session token cap checked at USER-turn boundaries (ADR-0202). Capped by the operator preference.
delegation_max_active = 20          # live workers across the delegation tree; 0 = unlimited; a repository may only lower the operator ceiling (ADR-0202)
delegation_max_depth = 3            # 1–3; 1 = direct workers only, 3 = three worker levels (ADR-0203)
delegation_child_max_cost_microcents = 0   # 0 = no separate per-worker cost slice
delegation_child_max_total_tokens = 0      # 0 = no separate per-worker token cap
max_tokens = 8192                  # MVP-A7 + ADR-0101's 2026-11-05 amendment: the output cap for a chat whose bound agent authors no max_tokens, any provider. Absent ⇒ an Anthropic chat with no fallback chain on the official endpoint and NO cost cap uses the model's catalog ceiling (claude-sonnet-4-6: 128,000) instead of the adapter's implicit 4,096; otherwise the adapter default. Chat surfaces only: `relavium agent run` keeps the adapter default. The governor reserves this cap before each turn, so set it below the ceiling when a cost cap is set; the chat's per-attempt deadline scales with it (cap at 25 tokens/s, 120 s to 30 min; ADR-0101 2026-11-06).
on_exceed = "pause_for_approval"   # fail | pause_for_approval | warn — when a session hits its cap
strict_cost_cap = false            # ADR-0071 §K7 + ADR-0089 §4: refuse a turn we cannot PRICE. Two cases, one rule
                                   # — an unpriced MODEL, and a priced model whose requested media MODALITY carries
                                   # no image/audio/video rate. Default false — the cap degrades to allow with a
                                   # one-time notice naming which of the two it is; true blocks the turn pre-egress.
                                   # `models pricing <model> …` closes either hole (`--input/--output` for a model,
                                   # `--image/--audio/--video` for a modality), and the refusal names the flag.
                                   # INERT without a positive max_cost_microcents: with no cap there is nothing to
                                   # enforce, so strict_cost_cap does nothing until a cap is also set.
allowed_commands = []              # command allowlist (ADR-0061, ADR-0118 §3): each entry is a command line compared to the argv ELEMENT BY ELEMENT; EMPTY/absent ⇒ nothing pre-approved (see the `!`-shell note below). An entry with an open quote is a strict-config error.
allowed_command_globs = []         # opt-in glob form of the command allowlist (riskier); empty/absent ⇒ none
```

> **Project-scoped MCP servers.** `project.toml` / `workspace.toml` may also declare
> `[[mcp_servers]]` entries (the same shape as the global block above); they **union** with the global
> registrations. Unlike every other setting, a duplicate `[[mcp_servers]]` **name is a loud refusal** (exit
> `2`), not a last-writer-wins override
> ([ADR-0088](../../decisions/0088-the-mcp-boundary-is-hostile.md) §8): a registration is not a preference —
> it names a **program to execute** and a **secret to inject** — and a project config arrives with a cloned
> repository, so a silent override would hand a global server's provisioned `{{secrets.*}}` to whatever the
> project's entry names. Two cases, same answer:
>
> - **Across layers** (e.g. `config.toml` and `project.toml` both register `github`) — rename the project
>   entry, or remove the duplicate.
> - **Twice within ONE file.** TOML accepts two `[[mcp_servers]]` tables with the same name and neither the
>   registration schema nor the config schema rejects it, so a copy-paste silently let the last entry win.
>   Lower stakes than the cross-layer case (same trust tier, no privilege crossing) and the same reasoning, so
>   the same refusal — **remove the duplicate entry.**
> (Schema: `ProjectConfigSchema.mcp_servers`.)

> The `[chat]` block sets defaults for the **agent-first** chat entry point
> ([agent-session-spec.md](agent-session-spec.md), [ADR-0024](../../decisions/0024-agent-first-entry-point-agentsession.md)),
> distinct from `[defaults]` (which governs **workflow** runs). Its `allowed_commands` /
> `allowed_command_globs` keys (the 2.5.D `!`-shell allowlist, detailed below) **map to the SAME engine
> `allowedCommands` / `allowedCommandGlobs` policy** a workflow `run_command` uses (canonical home
> [workflow-yaml-spec.md](workflow-yaml-spec.md#tool-policy-spectools); empty/absent ⇒ nothing pre-approved, which disables `run_command` wherever no one can answer a card) —
> a chat surface over the **one** command allowlist, never a chat-specific fork of it. Session history persists
> in the existing `history.db` — there is no separate `sessions.db`. A chat session may carry its own **pre-egress cost cap** (`max_cost_microcents` + `on_exceed`), enforced by the **same** governor as a workflow `budget` ([ADR-0028](../../decisions/0028-workflow-resource-governance.md)) — so an open-ended chat that loops on tool calls fails safe, and "both entry points inherit resource governance" holds literally.
>
> `max_turns` can set an optional engine [session turn cap](agent-session-spec.md#hard-turn-cap). `max_messages` configures history trimming. See [Chat limits](#chat-limits) for precedence and validation.
>
> `max_messages` (revived in 2.5.F) is the message-unit bound `/trim` enforces (keep a user boundary, no LLM call) and the deterministic fallback if an ordinary after-turn summarisation fails. The bound agent's [memory policy](agent-yaml-spec.md#conversational-memory) controls request selection and compaction permission; `auto_compact` governs permission only when that policy is omitted. `auto_compact` absent ⇒ enabled. `compact_threshold` (default `0.8`, a fraction in (0, 1]) compares the measured projected next request with the first attemptable entry's authoritative window, at pre-send and after-turn entry points. Automatic compaction/recovery skips unknown/custom windows and self-managed context providers. Manual compaction follows the disclosed bounded best-effort rule for an unknown window. Summariser input-plus-output fits every known attemptable candidate, with at most four atomically installed passes. Budget refusal never trims: idle operations report it separately; active pre-send/recovery settles the turn with `budget_exceeded`. Ordinary pre-send failure sends the original request and suppresses recovery. The canonical operation contract is [agent-session-spec.md](agent-session-spec.md#measured-compaction-and-one-shot-recovery).
>
> `reasoning_effort` ([ADR-0066](../../decisions/0066-normalized-reasoning-effort-control.md)) is the normalized reasoning-effort tier — `off | low | medium | high | max` — baked onto the **built-in default chat agent** only (an explicit `--agent` owns its own `reasoning_effort` in its YAML). It resolves per-field project → workspace, and (ADR-0066 §6) — like `default_model` — additionally falls back to the global **`[preferences].reasoning_effort`** below both `[chat]` layers. Each adapter maps the tier to its provider's **native** control; a model with no controllable reasoning tier ignores it (the engine gates on the model's capability). Absent ⇒ no reasoning control (the provider default). Interactively, the `/effort` command and a **live chat**'s `/models` effort sub-step set the tier as a **per-turn session override** (no reseat) without editing config; the **bare-Home** `/models` effort sub-step instead writes the `[preferences].reasoning_effort` default for the next session. The active tier shows in the footer.
>
> `[chat]` generally resolves one field at a time, taking the project value
> before the workspace value. Model and effort then fall back to global
> `[preferences]`. The provider always comes from the same layer as the
> selected model. If that layer omits `default_provider`, resolve the ID
> under the [model identity rules](../shared-core/provider-and-model-resolution.md#identity-and-lookup).
> Explicit invocation and operator-local project choices precede file defaults
> in the [selection order](../shared-core/provider-and-model-resolution.md#selection-order).
> The separate starting-mode preference also reads operator `[preferences].default_mode` under the authority contract above; the four chat limits also fall back to operator `[preferences]` as their BASE, which a repository layer may only lower ([Chat limits](#chat-limits)); the delegation and budget keys read their `[preferences]` counterparts as a lower-only ceiling ([Delegation and budgets](#delegation-and-budgets--phase-26n)); no other `[chat]` field reads the global layer. The `!`-shell allowlist is a **second coupled group**: `allowed_commands` (exact) + `allowed_command_globs` (globs) are a **coupled unit**, so a project that sets **either** array owns the **whole** allowlist and does **not** inherit the other array from the workspace. Otherwise a project narrowing `allowed_commands` would silently keep the workspace's broader globs — lock to `git status`, yet still allow `git push` via an inherited `git *`. Only when a project sets **neither** allowlist array do both fall through to the workspace; a present array otherwise REPLACES (never merges) the lower layer's. This is what guarantees a narrower project can never inherit a broader workspace entry.
>
> `allowed_commands` / `allowed_command_globs` name the commands a **workflow** may run, and in a chat they are labelled on the command card (`Standing: on this project’s allowlist`) but pre-approve nothing there, even in `auto`: they are the repository's file, not the person's consent (ADR-0118, round 2 ruling). They reach the **`!`-shell escape** (2.5.D, [ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)) and the model's `run_command` in a chat — a chat user typing `!command` (or the agent calling the tool) runs it through the **one** `run_command` boundary (they map to the engine's camelCase `allowedCommands` / `allowedCommandGlobs`, the SAME allowlist a workflow `run_command` uses). `allowed_commands` entries are **exact command lines compared element by element** ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3: each entry is split into tokens by one quote-aware tokenizer — whitespace separates, single and double quotes group, no escapes and no expansion — and must equal the call's argv token for token, so `cat a b` admits `["cat","a","b"]` and never `["cat","a b"]`, `cat "a b"` admits `["cat","a b"]`, and `git` never authorizes `git push --force`); an entry with an open quote, or one with no token, is a **strict-config error** that names the key and never echoes the value; an entry whose **program** token is empty (`''`) is refused too, since it could never name anything to run. `allowed_command_globs` is the opt-in, riskier pattern form, matched against the space-joined argv, so a glob cannot tell one argument with a space from two. **Both default to EMPTY, and an empty list pre-approves nothing** — there is no curated default (`run_command` has no argument/file confidentiality floor, so even a "read-only" default set — `cat`, `grep` — would reopen `!cat .env` → provider). What a command outside the list does depends on who can answer ([ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §1): in a **workflow** (no approval regime) the list is the only authority and a miss is refused, so an empty list disables `run_command`; a **plain, `--json` or one-shot surface** (`agent run`) has a regime whose hook refuses every governed call and hides `run_command`, so nothing runs there, listed or not; in an **interactive chat** a miss reaches the mode-aware `confirmAction` as a request — `ask` and `accept-edits` show a card, `plan` refuses, and `auto` shows a card unless the **person's own** pre-approval covers that exact argv: a [remembered grant](../cli/command-permissions.md) that no file write has outdated since ([the write marks](../cli/command-permissions.md#the-write-marks)) or an earlier session answer. The list pre-approves nothing there (a listed command shows its card, whose standing row says `on this project’s allowlist`), so `auto` never runs a command the person did not remember or approve. `ask` and `accept-edits` ask for every command whatever its standing; only a *Session* answer given in the current chat removes their card. Editing chat `allowed_commands` is a [security-review.md](../../standards/security-review.md) trigger.

### Chat title authority

[ADR-0244](../../decisions/0244-generate-chat-titles-on-the-selected-connection.md)
does not add a TOML field. Keep the setting separate from preferences
and their recovery copies. Neither the project nor a command flag can
authorize an additional request. Local editing remains available without
a provider.

The [activation schema](../../../packages/shared/src/chat-title.ts)
binds the operator configuration identity to a generation. An active
grant names the granting CLI process, the reviewed deployment and the
connection identity. No credential or credential-derived value belongs
in that record. An explicit retirement has a new generation and no grant.
Unknown versions never authorize dispatch. Starting another CLI requires
fresh review. A still-active grant remains withdrawable from another
process even without a live model.

### Chat limits

[ADR-0171](../../decisions/0171-agent-turn-limits-are-opt-in.md) makes the session
and tool-round count controls opt-in.

| Key | Meaning | Default | Bounds |
|---|---|---|---|
| `max_turns` | User turns per chat session | Off | 1 to 1,000 |
| `max_tool_turns` | Cumulative tool rounds per task | Off | 1 to 256 |
| `checkpoint_tool_turns` | Tool rounds between continue cards in interactive chat | Off | 1 to 256 |
| `max_tool_corrections` | Consecutive no-progress rounds a turn tolerates ([ADR-0131](../../decisions/0131-a-round-that-made-progress-resets-the-correction-budget.md)) | 3 | 0 to 10 |

Set operator values in the global `[preferences]` table. Repository `[chat]`
values resolve per key, first from project, then workspace, then the operator.
When the operator sets a value, both repository layers must stay at or
below it. An absent operator count limit lets either layer opt in within
the published range. The correction setting retains its base of 3 when
the operator omits it. Invalid integers and values above the effective
operator bound are configuration errors.

A chat combines its resolved count limits with any [authored agent
limits](agent-yaml-spec.md#turn-limits). The lower value applies when both set the
same count. On a saved chat the agent values come from its frozen snapshot.
Plain and JSON chat apply a tool-round cap when configured. Standalone and
Home interactive chats can also ask at an enabled checkpoint interval. A
configured hard cap takes priority. One-shot `agent run` and workflow agent
nodes use the authored tool-round limit and retain the engine's correction
policy.

The preference writer for [`/settings`](../cli/settings.md) edits the three global operator turn-count preferences ([ADR-0171](../../decisions/0171-agent-turn-limits-are-opt-in.md)). [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md) owns the approved popup integration and its publication checks. Off removes
the selected preference, allowing any repository or agent value to apply.
The editor shows each allowed range and can display a recommended value when
enabling a setting. Settings take effect after config reload for a new or
reopened session. An invocation's `--config` selects the operator file for both
reading and writing. Settings use the existing atomic global-config
publication and visible rewrite disclosure.
A model switch also rebuilds the driver with reloaded settings.

### Local workflow review

[ADR-0292](../../decisions/0292-rehearse-portable-workflow-cases-without-launch-authority.md)
adds three optional boolean keys to the selected operator
`[preferences]`. All default to `false`. The repository and workspace
have no equivalent. An explicit `--config` inside a repository remains
an operator file under [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md).
Read the validated layers through the pinned invocation reader on
opening `/create` or `/author`. Keep that set of choices through the
review. Surface a failed read and disable optional actions. Live
startup-mode revocation and budget observations still apply.

| Key | When enabled |
|---|---|
| `workflow_examples` | Review a project graph, design a comparison or a two-approval procedure, or prepare the gated comparison and read-only CI examples. Each file needs separate approval. |
| `workflow_rehearsal` | With examples enabled, offer a deliberate isolated rehearsal. No live recipients, tools or real approvals. |
| `workflow_comparison` | Compare two finished runs in this project. With examples and rehearsal enabled, also compare freshly rehearsed checks. |

The separate optional boolean `stop_on_unknown_usage` in the same
operator `[preferences]` defaults to `false`. New chats with it enabled
block further model starts across their worker tree when usage is uncertain.
Check [receipts](../cli/chat-session.md) before continuing.

Use [Agents & budgets](../cli/settings.md#agents--budgets) to edit them.
Before [rollback](../../roadmap/phases/phase-2.7-agent-workflow-coordination.md#rollout-and-rollback),
follow [compatibility and rollback](../cli/commands.md#compatibility-and-rollback).
Remove all four keys that are present with `d`, including saved `false` values.
Check that the selected file no longer contains these keys. Keep a
compatible history reader when the store cannot be downgraded safely.
The [case file](workflow-cases.md) cannot change execution.
Saved workflow YAML stays subject to the original admission and
fresh launch review.

### Delegation and budgets — Phase 2.6.N

[ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) makes delegation limits and
budgets operator controls. The canonical counts and behavior are in
[delegation-io.md](delegation-io.md#limits); this section owns the config keys and their precedence.

| Key | Meaning | Default | Bounds |
|---|---|---|---|
| `delegation_max_active` | Live workers across the whole tree; `0` = unlimited | 20 | 0 to 256 |
| `delegation_max_depth` | 1 = direct workers only (a worker cannot delegate); 3 = three worker levels (the contract maximum) | 3 | 1 to 3 |
| `stop_on_unknown_usage` | Global preferences only. Freeze new provider starts in the affected chat, workers and inline runs on lost usage confirmation. Reopen after checking settlement. See [chat recovery](../cli/chat-session.md#incomplete-answers-and-unconfirmed-usage) | false | boolean |
| `chat_max_cost_microcents` / `[chat].max_cost_microcents` | Whole-chat pre-egress cost cap; `0` = off | 0 | ≥ 0 integer |
| `chat_max_total_tokens` / `[chat].max_total_tokens` | Whole-chat token cap, checked before each user turn; `0` = off | 0 | ≥ 0 integer |
| `delegation_child_max_cost_microcents` | Per-worker cost cap; `0` = no separate slice | 0 | ≥ 0 integer |
| `delegation_child_max_total_tokens` | Per-worker token cap, checked before follow-up turns; `0` = off | 0 | ≥ 0 integer |

The global names live in `[preferences]`; the `[chat]` names live in `project.toml` / `workspace.toml`. Resolution is
lower-only: a repository value and a positive operator value resolve to the smaller; `0` means "no cap" and never
erases a positive cap from the other layer; apply the live worker default below before comparing the layers. The operator values are what
[`/settings`](../cli/settings.md#agents--budgets) edits. A cost row is entered in USD and stored as integer
micro-cents; a token row is a whole count; `0` reads `Off` (`Unlimited` for the live ceiling).

For `delegation_max_active`, use the project value when present, even
when it is zero. Otherwise use the workspace value. The operator ceiling
is the saved preference or 20 when absent. Apply the smaller positive
limit. Only an explicit operator zero removes that ceiling. For example,
project zero over workspace four leaves 20 with no operator preference
and allows unlimited live workers with an explicit operator zero. Previously
an unset preference let project 100 or zero raise or remove the limit.
See the [ADR-0202 clarification](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md).

**Enforcement.** The live ceiling is a shared `DelegationTree`, not a per-host count, so nested hosts cannot
multiply past it. Depth is a grant boundary: a worker at the floor receives no child delegation tools. Cost stays
the pre-egress governor (ADR-0028). Token caps are **turn-boundary** admissions: the durable session total is read
before a user turn, and a worker's recorded tokens before a follow-up turn; a single overshooting turn is recorded
rather than truncated. The 90% launch gate and the 15-minute worker wall clock are code constants, not keys.

### Chat filesystem root selectors

`[chat].extra_roots` is optional and legal only in strict project/workspace config, never global preferences. It accepts at most 16 nonempty, non-whitespace strings of at most 4096 characters each. The project value **replaces** the workspace value. Relative selectors resolve against the session working directory.

Absent selects every invocation grant; `[]` selects none. Each selected canonical directory must equal or be beneath an independently admitted [invocation grant](../cli/commands.md#global-options). Inaccessible or unmatched requests refuse, including under the sandboxed tier. Config, history and model output never grant authority.

The selector does not promote the tier: sandboxed remains workspace-only; project adds effective selected roots; chat full is clamped to project. Workflow `run` does not consume these chat roots. Resume reloads current project/workspace selectors at the original canonical workspace, using the current global `--config` override only for global preferences; see [session authority](../cli/chat-session.md#filesystem-authority-and-resume).

## Secrets are out of band

No config file contains plaintext secrets. Keys resolve at call time from:

- **Desktop (planned)** — OS keychain. The [encrypted-file fallback](../desktop/keychain-and-secrets.md#encrypted-file-fallback--deferred-past-v10) is deferred past v1.0.
- **CLI** — OS keychain via `@napi-rs/keyring` (not the archived `keytar`; see [ADR-0019](../../decisions/0019-cli-node-keychain-library.md)).
- **VS Code** — `vscode.SecretStorage`.

Non-key secrets (e.g. an MCP server's `GITHUB_TOKEN`) are stored the same way and referenced
from workflow/agent/MCP-server fields by name with **`{{secrets.<name>}}`** interpolation,
resolved from the store at run time — never written into the workflow file, a checkpoint, or
any event payload (see [../shared-core/mcp-integration.md](../shared-core/mcp-integration.md)
and the masking rule in [sse-event-schema.md](sse-event-schema.md)).

This is covered in full in [../desktop/keychain-and-secrets.md](../desktop/keychain-and-secrets.md) and [../../architecture/local-first-and-security.md](../../architecture/local-first-and-security.md).

## Schema versioning

The workflow and agent files inside `.relavium/` carry their own `schema_version` (see [workflow-yaml-spec.md](workflow-yaml-spec.md)). Because the entire `.relavium/` directory is committed and shared, both the config files and the workflow/agent files are treated as stable, versioned, public formats — breaking changes require a migration path, never a silent reinterpretation of existing keys.

## Proposed standard environment key consent — MVP-2

**Accepted on development, MVP-2 step 2 — 2026-11-10.** The maintainer approved the corrected dated
[ADR-0112 refinement](../../decisions/0112-chat-network-grants-and-onboarding-state-are-operator-owned.md)
and the [MVP-2 execution plan](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-2-preflight-and-execution-proposal--2026-11-09).
The historical heading is retained for stable inbound links. All four MVP-2 steps
are implemented and step-reviewed; the
[checkpoint record](../../roadmap/phases/phase-2.6-conversational-authoring.md#step-4-acceptance-2026-11-10)
owns combined validation and maintainer review. Release acceptance remains separate.

Add global-only `[preferences].standard_env_key_consent`, a strict optional table
whose only optional entries are:

| Entry | Only permitted value |
|---|---|
| `anthropic` | `"ANTHROPIC_API_KEY"` |
| `openai` | `"OPENAI_API_KEY"` |
| `gemini` | `"GEMINI_API_KEY"` |
| `deepseek` | `"DEEPSEEK_API_KEY"` |

Absent/empty means no standard variable has been allowed. A value is a variable
name, never a credential value. Reject unknown entries and provider/name
mismatches. Project/workspace config cannot supply or override it; no merge,
agent, session or environment overlay can grant consent. Read only the invocation's
pinned global selection. Keep this setting separate from HTTP-tool domains.
Declaring this setting or `keychain_unavailable_acknowledged` in project/workspace
config is a hard `config_error`, exit 2, with a fixed value-free diagnostic;
do not silently ignore it or read it through a generic merged object.

Resolution is keychain, then `RELAVIUM_<PROVIDER>_API_KEY`, then the provider's
standard name above. A standard variable is ineligible for a configured custom
endpoint; use the resolver's existing official/custom endpoint classification,
not model-name inference. An explicitly spelled official endpoint remains
official. `GOOGLE_API_KEY` is not read. Source observations contain a source kind
and the fixed variable name or keychain label, never a key or its suffix.

Interactive Home and TTY chat use a resolver that refuses an ineligible or
unapproved standard variable at every actual lookup. TTY chat, catalog refresh and
deep doctor share it. Noninteractive/plain/JSON and scripting subcommands use
eligible standard variables directly. `RELAVIUM_*` retains existing direct use.

The interactive consent card has three explicit outcomes:

- **Use it:** persist affirmative consent through a typed secret-incapable setter.
  Only successful atomic publication authorizes remembered use. It permits the named
  source, not the captured key value; subsequent lookups resolve the current value.
- **Enter a different key:** enter the shared masked setup flow without granting
  standard-variable consent. Cancelling that flow grants nothing.
- **Not now / Esc / Ctrl-C:** grant nothing and remember the deferral only for
  this invocation, so automatic setup does not repeatedly ask. Explicitly opening
  `/providers` can offer the choice again; a later invocation can ask again.

If writing fails before publication, keep standard-variable use blocked and show the typed safe
failure. Offer retry where retry is permitted, or an explicit **use for this
invocation only** choice. That additional confirmation creates invocation-owned
consent shared by later Home/clear/reseat/refresh paths; do not set it merely
because a write failed. Cancel closes without a grant. Final-component symlink
refusal offers manual repair or explicit ephemeral continuation, never an endless
retry. No success copy claims the setting was saved on this path.

If rename succeeds but directory open/fsync fails, the setting is already
published: authorize the explicitly chosen source and report that it was saved,
with a fixed notice that persistence after a crash is unconfirmed. The writer
reports the post-publication sync outcome instead of swallowing it or throwing
an error that falsely promises the old file survived. A fresh invocation honors
only the grant actually read from validated global config. A crash may restore
an older value; no cross-platform crash-durable consent/revocation guarantee is
made. Cancellation before publication prevents it; after publication report the
committed outcome rather than claiming cancellation erased the grant. Fault-inject
file fsync, rename, directory open and directory fsync separately, including
current/fresh-invocation authority and truthful copy for each result.

Consent is not granted by opening setup, inspecting a source, selecting a model,
an acknowledgement of keychain failure, an absent key, a validation failure or
an async completion after cancellation. Current usable-key state takes precedence
over first-run guidance. A genuine keychain-unavailable acknowledgement follows
the accepted distinct boolean rule below and is never set automatically.

The shared writer must enforce its accepted final-symlink refusal before any
read/chmod side effect, retain atomic schema-verified durable writes, preserve
other settings and show the comment/order-loss notice before every existing-file
rewrite. Pull this prerequisite from Wave 3 row 16a before adding
`standard_env_key_consent` or `keychain_unavailable_acknowledged` in MVP-2;
this does not implement unrelated chat HTTP policy.
Native card evidence is bound to the current snapshot and live terminal geometry.
Recheck it at publication, including immediately before rename; an invalid or
clipped card waits for visible recovery or cancellation and grants nothing.

**Revocation:** manually remove the provider's entry from the selected global
consent table and restart Relavium. This is the MVP-2 revocation path; adding a
revoke action to `/providers` is not required for its keys slice. There is no
watcher: existing invocation consent, including an explicit ephemeral choice,
lasts until that invocation ends. The shared writer rejects observed changes to its source revision. There is still an independent check-to-rename race, and crash persistence remains qualified.

**Typed availability:** expose a value-free state per known provider:
`usable`, `missing`, `unavailable`, `present-standard-not-allowed`, or
`ineligible-custom-endpoint`. A usable state names its selected source. An eligible
standard variable without interactive consent selects the fourth state; one
excluded by endpoint classification selects the fifth only when no higher-priority
usable source exists. Preserve typed keychain backend health separately, so these
states never turn a missing key or an ineligible variable into a guessed backend
failure. Missing means no eligible/pending source and a functioning backend;
unavailable means no usable/pending source and a genuine backend-unavailable result.
Home opens consent for the pending state, guidance/key entry for the ineligible
state, and ordinary setup for missing; unavailable gets its explicit acknowledgement
and retry flow. Compute on Home open and after relevant key/consent changes, not
on every strip read. A usable key suppresses automatic setup.

**Old-binary recovery:** back up the non-secret global TOML and remove the entire
`standard_env_key_consent` table before running a binary that lacks it. If the
keychain acknowledgement was also added, remove that entry as directed below.
Provider keys remain in the keychain/environment. An older strict binary may
otherwise refuse an unknown setting with exit 2; no generic writer silently
deletes it for compatibility.

## Proposed Wave 3 chat policy and preferences

**G30 rows 13a through 13c on development — 2026-12-13.** [ADR-0112](../../decisions/0112-chat-network-grants-and-onboarding-state-are-operator-owned.md)
defines the invocation rules below. The global field is parsed and validated.
Home and standalone chat each validate the pinned file and share one live
policy across fresh start, resume, clear and model changes. One-shot agent runs
verify the file and receive no Web authority. The controlled transport
checks do not enable production HTTP. The remaining integration is tracked
in the [MVP-7 record](../../roadmap/phases/mvp-7/implementation-log.md).

- Global-only `[chat_http].allowed_domains: string[]`, optional, absent/empty deny-all.
  At most 128 entries, each at most 253 characters after an optional terminal
  root-dot is removed. Canonical ASCII DNS: labels 1–63 characters with alphanumeric
  ends and internal hyphens, at least two labels. Check ASCII **before** any case
  folding; then normalize case/root-dot and deduplicate. Reject numeric final
  labels/WHATWG IPv4 forms (including 127.1 and 0x7f.1), not only dotted quads. IDNs require explicit punycode. Reject URLs, ports, paths, credentials,
  wildcards, suffix grants, IP literals, single-label names, and names equal to or ending in `.localhost`, `.local` or `.internal`. Existing
  shared URL/authority extraction supplies request hostname normalization; one pure
  DNS validator/comparator rejects alternate IP interpretation and agrees with
  actual connection authority. Do not introduce another ad-hoc URL parser. Workflow
  allowedDomains retains its separate existing policy; this grammar does not
  silently change stored workflow grants.
- Global-only `[preferences].keychain_unavailable_acknowledged: boolean`, implemented
  on development in accepted MVP-2 step 2, optional, absent=false. It is reminder state, not credential state. Only a typed backend
  unavailable result plus explicit user choice may set it; no startup auto-write.

Project/workspace/agent/session/environment layers cannot supply or override either
field. Read normal global config or explicitly selected `--config` only. Invalid
fields/values refuse with `config_error`, exit 2, fixed value/path-free diagnostic
naming the known setting and recovery action. Extend the safe issue formatter for
these rules; do not emit raw Zod/TOML messages or generic “value is invalid” alone.
Standard protected global storage and arbitrary operator-selected paths have
different filesystem guarantees; explicit selection is not proof of model
unwritability. Other network capabilities retain their own contracts.

Pin the global selection once: resolve relative --config against invocation
startup cwd, capture the default home/config path once, and never rebase either on
later --cwd, environment changes or model input. This pins lexical selection, not
an intentional read-side symlink's referent. Follow the selected link under the
existing read contract, and state that changing that referent changes operator
policy. A genuinely absent initial regular-file selection yields I=A=[]; dangling
links, ENOTDIR, permission failure or disappearance during a read are errors.

Before first host/key/MCP construction, capture owned ceiling I and accepted A=I.
One live invocation owner supplies effective HTTP authority to **all** old, pending
and replacement hosts. Every new/resume/Home/clear/reseat build rereads current
global G and synchronously sets A=A∩G before later build effects. A validated
removal is sticky even if build fails; additions to I or A never widen it and
produce one fixed compatibility notice per refresh. Build-first Home recovery
may retain its old session, but its HTTP guard reads current A, not a host snapshot.

Read/parse failure (including disappearance after a previously present policy)
suspends HTTP admission and refuses the build with the known fixed diagnostic.
It preserves A for recovery, never treats transient failure as accepted empty G.
Successful later refresh clears suspension and still intersects previous A.
Validated explicit empty policy is a real removal; re-adding then requires a fresh
invocation. No startup/model fallback or persisted session can reset this owner.

At dispatch, check the current non-suspended view after awaited approval/effect
prepare and immediately before host work, using the owned admitted HTTP target
specified in the [tool contract](../shared-core/tool-registry.md#proposed-wave-3-http-authority-and-secret-provenance).
Already admitted requests may complete. There is no file watcher or recall promise.
Use latest-only build generations for host and selected model publication; stale
completion disposes its host and cannot restore policy/selection. This contract
works with Home's existing build-first lifecycle rather than pretending it stops
its old host before build.

Opening [Web access](../cli/chat-session.md#global-http-allowance) explicitly
refreshes the same authority. The domain editor uses the selected operator
file and the preference writer's target, schema and revision checks. Serialize
the final edit under the operator claim shared with MCP. A confirmed removal
narrows this invocation immediately, including when the directory sync cannot
be confirmed. Reread after a conflict. A missing file after a previously
successful read suspends access, so restoring the file needs a fresh review.
Never save a pasted URL, request or project choice in this table.

The domain list limits authored `http_request` and previously restricted
project page choices. On-demand [public page reads](../cli/chat-session.md#interactive-web-access)
use a separate per-request HTTPS policy. The list grants no tool, search,
MCP, provider or shell authority. See the
[tool comparison contract](../shared-core/tool-registry.md#proposed-wave-3-http-authority-and-secret-provenance).

Expose the typed, value-free current
[key-availability observation](#proposed-standard-environment-key-consent--mvp-2)
before Home's UX choice, including pending/ineligible standard-variable states
and separate typed backend health; the original three-state description is
extended by MVP-2's accepted credential-source contract.
Do not infer backend failure from absence or native error strings. Acknowledgement
is used only with actual current unavailable+keyless state; a usable key always
suppresses setup. Retry setup is explicit; ordinary missing-key/auth/DB failures
are not relabelled keychain unavailable. Preference write failure stays visible. Keeping this UX-only preference in global
TOML is deliberate despite portability; a DB record would add another store and
would still require the same current-key check.

An explicitly chosen ephemeral provider/model pair belongs to one invocation
selection binding used by all later clear/reseat/Home builds. Reuse the existing
resolved chat/reseat target shape. Commit selection only with the latest successful
build; failed/stale builds never overwrite it. Disk/project defaults stay distinct.

For mutation, the shared writer checks final-component symlink (including dangling link) refuses with
`ConfigWriteRefusedError`, code `config_write_refused`, reason `symlink_target`,
non-retryable, fixed path-free message and exit 2. Read-side links remain supported.
Check before loader/read/chmod side effects; all present/future preference writers
use this same primitive. Offer manual edit/regular-file replacement and honest compatible ephemeral setup,
not Retry or saved-success. Ancestor links remain owner-controlled; hardlinks get
atomic replacement of the chosen entry, not all aliases. No lstat+rename race-free
claim. Regular writes retain schema round-trip/0600/temp/fsync/atomic rename.
TOML comments/order are lost as in ADR-0063; preserve every validated policy value
and emit the fixed compatibility notice before **every existing-file** preference
rewrite (new-file creation has no lost comments). Do not infer hand-editing. Home,
picker and wizard render the known refusal/action, not a generic swallowed error;
unexpected infrastructure faults follow ADR-0110. CLI error codes share its one
closed authority.

**Rollback to an older strict binary.** Back up the non-secret TOML and
check which settings the target version understands. For versions
before [ADR-0226](../../decisions/0226-make-web-turn-limits-optional.md),
remove `web_searches_per_turn` and `web_page_reads_per_turn` from
`[preferences]` if present. Preserve a copy of those values for the
upgrade. The older CLI cannot enforce those choices. Review paid
search access before continuing. For the PR #106 baseline also remove
the entire `[chat_http]` table. Keep the rest of `[preferences]`,
including `keychain_unavailable_acknowledged`, which that build supports.
For an earlier build that also lacks that preference, remove just the
unsupported entry from `[preferences]`. Leave unrelated settings intact.
Then run the older binary.
Without removal, an older strict binary can reject unknown keys with config
error/exit 2 on **any** command, including help/version when it loads config.
ADR-0111’s new meta behavior cannot be promised for older binaries. Provider keys stay in OS
keychain. For an intentional link, edit the operator-chosen referent manually.

## Proposed instruction, notes, skills, undo and prompt-cache settings — MVP-5

**MVP-5 settings.** ADR-0149 through ADR-0155 are Accepted. Confinement settings are implemented subject to platform qualification. Reviewer settings follow ADR-0158.
The settings are owned by
[0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md) (context region),
[0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md) (prompt caching),
[0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) (instruction files),
[0152](../../decisions/0152-skills-are-a-catalog-the-model-and-the-user-can-open.md) (skills and rules),
[0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) (Notes),
[0154](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md) (asking in `auto`),
[0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) (undo) and
[0156](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md) (OS confinement) and
[0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md) (the reviewer). Planned in the
[MVP-5 plan](../../roadmap/phases/mvp-5.md) and its unit plans
([1](../../roadmap/phases/mvp-5/unit-1-request-foundation.md),
[2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md),
[3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md),
[4](../../roadmap/phases/mvp-5/unit-4-notes.md),
[5](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md),
[6](../../roadmap/phases/mvp-5/unit-6-undo.md),
[8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md),
[9](../../roadmap/phases/mvp-5/unit-9-reviewer.md)); the decision rows are in [current.md](../../roadmap/current.md).
`GlobalConfigSchema` accepts the two prompt-cache preferences. Eligible chat attempts use the
five-minute default, and `prompt_cache = "off"` omits the explicit hint. ADR-0150 owns eligibility and accounting.
Unit 2 introduced the global `attention_bell` and `verify_scripts` preferences. The behaviour a setting
switches is owned by the page named beside it ([instruction files](../cli/instruction-files.md),
[Notes](../cli/notes.md), [skills](../cli/skills.md), [command permissions](../cli/command-permissions.md),
[the seam](../shared-core/llm-provider-seam.md); the reviewer's behaviour is ADR-0158's and its unit plan's); this section
owns only the key, its type, default and bounds, and who may set it.

### Authority: every key is the operator's

Each new key follows the rule the starting mode, the chat limits and `first_run_setup_skipped` already follow: **it lives
in the operator's global `config.toml` (the invocation's pinned global selection) and nowhere else.** A repository file
cannot widen, switch or disable any of them, because a cloned repository must never decide how much of itself the model
reads, what the agent may do unasked, whether commands are confined, or what is remembered about a person (the MVP-5
security floor in [security-review.md](../../standards/security-review.md): authority never widens by file content).
The one exception is a **lower-only** token budget, below.

| Location | Key or table | Layers that may set it | A repository layer that declares it |
|---|---|---|---|
| Operator global `[preferences]` | `attention_bell`, `prompt_cache`, `prompt_cache_ttl`, `command_isolation`, `confinement`, `node_test_confinement`, `verify_scripts` | global `config.toml` only | strict-config error: the project and workspace schemas have no `[preferences]` table |
| Operator global `[instructions]` | `enabled`, `load_global`, `max_file_tokens`, `extra_files`, `silent_drift_lines`, `reconfirm_days` | global only | strict-config error: the repository `[instructions]` table accepts `max_tokens` and nothing else |
| `[instructions].max_tokens` | one key | global (the base) and, **lower only**, `workspace.toml` / `project.toml` | accepted when not above the operator's base; above it is a hard error ([Lower-only resolution](#lower-only-resolution-of-instructionsmax_tokens)) |
| Operator global `[notes]`, `[skills]`, `[undo]`, `[reviewer]` | every key | global only | strict-config error: the repository schemas have no such table |

- **Strict parsing is the rule, not a second check.** `GlobalConfigSchema` gains the five tables and five keys as
  `.strict()` objects; `ProjectConfigSchema` gains only an `[instructions]` object holding `max_tokens`. A repository
  file that declares anything else is refused by the existing strict parse with `config_error`, exit `2`, naming the
  file and the key and never echoing the value, exactly like `standard_env_key_consent`
  ([above](#proposed-standard-environment-key-consent--mvp-2)). No layer merge, agent, session, environment variable or
  model output can supply any of these keys, and none of them is carried in `SessionContext`, an event payload or an
  exported workflow.
- **There is no `[chat].verify_scripts` and no `[chat]` key for any setting here.** A repository cannot declare which of
  its own scripts count as verification: a `verify_scripts` under `[chat]` is an unknown key and a strict-config error.
- **Compatibility.** The *Unit* column traces each key to its [MVP-5 implementation](../../roadmap/phases/mvp-5/implementation-log.md).
  Older builds reject keys they do not recognize during strict parsing.
- **Numeric diagnostics** use the shared formatter (the field, the bound and whether it is inclusive, never the rejected
  value). Bounds marked **†** are this page's proposal (`proposed — OD-CFG1`), reconciled with the ADRs and unit plans on
  2026-11-29 (this page is the canon: an ADR or plan that states another bound is corrected to this one), and are confirmed
  by the owning unit's design review; the *defaults* are decided.

### `[preferences]` additions

| Key | Type | Default | Accepted values | Effect | Unit |
|---|---|---|---|---|---|
| `attention_bell` | boolean | `true` | `true`, `false` | One terminal bell (BEL) after an approval sheet has waited about 30 seconds (a constant of the unit, not a setting). Never written in plain, `--json` or inline-accessible output. Support per terminal is not claimed before the unit's experiments. | U2 |
| `prompt_cache` | string | `"auto"` | `"auto"`, `"off"` | `"auto"`: the engine sets `LlmRequest.cache` where the adapter can use it (Anthropic maps it; OpenAI and Google ignore it because they cache a prefix implicitly). `"off"`: no `cache` hint is ever set. | U1 |
| `prompt_cache_ttl` | string | `"5m"` | `"5m"`, `"1h"` | The cache lifetime requested through `LlmRequest.cache.ttl`. **`"1h"` is accepted and stored but is treated as `"5m"`** (a one-hour lifetime is never sent) **until the catalog states a one-hour cache-write rate** (ADR-0150, OD-C1, OD-C2). Inert when `prompt_cache` is `"off"` and on an adapter that ignores the hint. A cache write is priced from the catalog's per-tier cache-write rates, which ADR-0150 requires to be fixed before the first cache request is sent. | U1 |
| `confinement` | string | `"auto"` | `"auto"`, `"off"` | `"auto"`: run commands inside OS confinement on a qualified and available macOS or Linux host. Other hosts retain the existing command approval policy and show the reason. `"off"`: never. It can only narrow what a command may do; a repository file cannot set it and the model cannot toggle it. Windows reports "unavailable" with a reason. | U8 |
| `command_isolation` | string | `"standard"` | `"standard"`, `"protected"`, `"isolated"` | Operator ceiling on command access for new sessions and runs. See [Command isolation](../cli/command-permissions.md#command-isolation). |
| `node_test_confinement` | boolean | `false` | `true`, `false` | `true` selects the qualified in-process Node test scope on the next eligible macOS chat. The ordinary project route also requires its own profile and project grant under [ADR-0185](../../decisions/0185-confine-eligible-commands-from-the-current-project.md). Requires OS confinement to be permitted by `confinement`. The Settings row checks profile availability before saving an opt-in. The runtime checks again on each new chat. [ADR-0183](../../decisions/0183-macos-command-qualification-requires-complete-workload-custody.md) defines the supported switches. | U8 |
| `verify_scripts` | array of strings | `["test", "lint", "typecheck", "type-check", "check", "build"]` | at most 32† entries; each matches `^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$`†; a duplicate is rejected; `[]` is valid (`proposed — OD-CFG2`) | The script names the command classifier treats as verification (class C1) in `pnpm run <name>`, `npm run <name>`, `yarn run <name>` and `bun run <name>`. An exact match: no prefix, no glob, no case folding. A name outside the list is class C2 (it asks). | U2 |
| `auto_risks_accepted` | integer | absent | an integer ≥ 1; absent, malformed or lower than the current version means not accepted | The version of `auto`'s risk disclosure that the operator accepted ([ADR-0174](../../decisions/0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), Accepted 2026-12-03; D103). Without the current version no route enters `auto`. Written only by the `/mode` acceptance and removed only by the `/settings` withdrawal, through the global writer with its rewrite disclosure; never by a flag, an environment variable, a repository file, a tool or a model; a print run never writes it. The rules and the text are [command-permissions.md](../cli/command-permissions.md#the-acceptance)'s | U9 |
| `web_searches_per_turn` | integer | absent | 1 to 1,000 | Maximum sent Exa searches through the selected route per turn. Operator only. Absent means no count cap. | [ADR-0226](../../decisions/0226-make-web-turn-limits-optional.md) |
| `web_page_reads_per_turn` | integer | absent | 1 to 1,000 | Maximum sent built-in research GETs per turn. Independent of search. Absent means no count cap. | [Web limits](../cli/settings.md#web-limits) |
| `command_timeout_seconds` | integer | `120` | 10 to 600† | The time limit of a chat's `run_command` and `!` (ADR-0174 §7, Accepted 2026-12-03). A command that reaches it is stopped and its result, with `[host: the command did not finish within <N> s and was stopped]`, returns to the model; it is never retried. It covers the whole chat session, including `chat --agent`, because the process capability belongs to the session; `agent run`, workflows and other surfaces keep 30 s and 120 s | U9 |
| `auto_compact` | boolean | `true` | `true`, `false` | Operator fallback for `[chat].auto_compact`. Project and then workspace values take precedence. The authored agent's memory policy can govern permission. | [ADR-0191](../../decisions/0191-settings-controls-automatic-context-compaction.md) |
| `compact_threshold` | number | `0.8` | Fraction in `(0, 1]` | Operator fallback for `[chat].compact_threshold`. `/settings context` displays it as a percentage. A known window is measured against the projected request. | [ADR-0191](../../decisions/0191-settings-controls-automatic-context-compaction.md) |

### `[instructions]`

Read by [instruction files](../cli/instruction-files.md). A fixed read cap of 256 KiB per file and the closed risk signals
of the re-consent gate (invisible characters, a new URL or host, a new command line, size growth above 25 % or 1,500
tokens, a new source, a path or symlink-target change) are constants of ADR-0151, not settings.

| Key | Type | Default | Bounds | Effect | Unit |
|---|---|---|---|---|---|
| `enabled` | boolean | `true` | `true`, `false` | `false`: nothing is discovered, no consent sheet opens and the region has no `instructions` section (the same effect as `--no-instructions` on every invocation). | U3 |
| `load_global` | boolean | `true` | `true`, `false` | Whether `~/.relavium/AGENTS.md` is read and its integrity tracked. | U3 |
| `max_tokens` | integer | `8000` | 256 to 32,000† | Token budget of the **`instructions` and `rules` sections of the region together** (the instruction files and the always-on rules); closest file first. It bounds nothing else: the skills catalog has `[skills].catalog_tokens`, Notes have `[notes].index_tokens`, the environment block is fixed, and the **active skills and rules pool is a separate pool** that reuses `max_tokens` and `max_file_tokens` as its own caps (proposed — OD-U5-2), so the worst case of a request at the defaults is the sum of the pools (about 21,000 tokens, never more than the region ceiling of 25% of the model's window, ADR-0149). This page defines the meaning once; the unit plans and reference pages link here. The only key a repository layer may set, and only lower (below). | U3 |
| `max_file_tokens` | integer | `4000` | 200 to `max_tokens`† | Token budget for one file. After a repository lowers `max_tokens`, the effective per-file budget is the smaller of the two. A source whose grant would be under 200 tokens is left out with a marker; 40 tokens are reserved for the cut marker (constants of ADR-0151). | U3 |
| `extra_files` | array of strings | `[]` | at most 8 entries†; each a relative POSIX name of 1 to 128 characters, with no `..` segment, no absolute or drive form and no backslash, never `AGENTS.md` or `AGENTS.local.md`, no duplicate after path-component folding (`proposed — OD-CFG2`) | Further file names looked for in every directory of the chain (at most 32 directories, a constant of ADR-0151), beside `AGENTS.md`, with the same consent, sanitising and budget. An entry is relative to the chain directory: `..`, an absolute path or a drive prefix is rejected, and the read floors still apply. | U3 |
| `silent_drift_lines` | integer | `40` | 0 to 1,000† | Cumulative changed lines, since the last approval **by the person**, above which a change asks again instead of loading with a notice. `0`: any change asks. | U3 |
| `reconfirm_days` | integer | `90` | 0 to 365† | Days after the last approval by the person at which a source asks again whatever its content. `0` turns the age rule off (the content-hash and risk rules stay). | U3 |

`[instructions].enabled = false` also removes the region's `rules` section unless the unit-5 design review gives rules
their own switch (`proposed — OD-CFG5`).

### `[notes]`

Read by [Notes](../cli/notes.md). The storage layout is that page's; this table is the settings only.

| Key | Type | Default | Accepted values or bounds | Effect | Unit |
|---|---|---|---|---|---|
| `capture` | string | `"mode"` | `"off"`, `"inbox"`, `"mode"` | `"off"` disables model proposals. `"inbox"` holds all verified proposals. `"mode"` enables gate-checked automatic capture in `auto` and holds verified proposals in other modes. `index_tokens = 0` disables model use. Local management remains available. |
| `index_tokens` | integer | `2000` | `0`, or 200 to 8,000† | Token cap for the note lines sent in the context region. The labels and omission marker count against the overall region budget. `0` disables model use of Notes and leaves local management available. | U4 |
| `stale_days` | integer | `90` | `0`, or 7 to 730† | A note the person has not touched for this many days is left out of the region unless pinned. `0`: a note never goes stale. | U4 |
| `max_notes_per_scope` | integer | `200` | 20 to 1,000† | Notes kept per scope (global, and each project). The load-time budget is verified at 200 only. | U4 |

### `[skills]`

Read by [skills](../cli/skills.md). The scan bounds (200 skills, 16 MiB, frontmatter read from the first 8 KiB) are
constants of ADR-0152.

| Key | Type | Default | Accepted values or bounds | Effect | Unit |
|---|---|---|---|---|---|
| `enabled` | boolean | `true` | `true`, `false` | `false`: no scan, no catalog, no `use_skill` or `read_skill_file`, and `/skills` says skills are off. | U5 |
| `catalog_tokens` | integer | `0` | `0`, or 200 to 8,000† | Token budget of the skills catalog. `0` is automatic: `clamp(1 % of the model's context window, 500, 3000)` tokens, and 500 when the window is unknown. A longer catalog is shortened and then omitted, with a visible marker. | U5 |

### `[undo]`

The global-only table is implemented on `development` by the [undo store](../cli/chat-session.md#6-undo-in-a-session).
The per-file capture cap of 8 MiB is a constant of ADR-0155. A `_mb` key counts
mebibytes (1 MiB = 1,048,576 bytes). What happens when a cap is reached is the ADR's and is never silent.

| Key | Type | Default | Bounds | Effect | Unit |
|---|---|---|---|---|---|
| `enabled` | boolean | `true` | `true`, `false` | `false`: no pre-image is captured and `/undo` says undo is off. Writes stay governed as before, and the honest scope line says what is not covered. | U6 |
| `retention_days` | integer | `14` | 1 to 90† | Age after which a session's pre-images are removed by the startup collection. | U6 |
| `max_session_mb` | integer | `256` | 16 to 2,048†; at most `max_store_mb`† | Pre-image bytes kept for one session. | U6 |
| `max_store_mb` | integer | `1024` | 64 to 16,384† | Pre-image bytes kept across all sessions. | U6 |

### `[reviewer]`

The [reviewer](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)
is an optional call that may approve one reviewable hard stop in an interactive `auto` chat with current risk acceptance.
The [command permissions reference](../cli/command-permissions.md) describes the eligible commands, egress and visible outcomes.
The reviewer is **off by default**, **global-only** and **operator-only**. A repository layer that declares `[reviewer]` or
any key of it fails the strict parse with `config_error`, exit `2`. Absent keys take their defaults in code. Reviewer settings
carry no permission to change confinement or to run an unattended review.

| Key | Type | Default | Accepted values or bounds | Effect | Unit |
|---|---|---|---|---|---|
| `mode` | string | `"off"` | `"off"`, `"shadow"`, `"on"` | `"off"` makes no call. `"shadow"` preserves the card and records an eligible call's result as `shadow_approve` or `shadow_abstain`. `"on"` can approve one eligible invocation. An abstention, timeout or call error opens the usual allow-once card with `reviewer_abstained`. If the call is skipped, including when a budget refuses it, the card keeps its usual reason. | U9 |
| `model` | string | `"session"` | `"session"`, or a catalog model id | `"session"` uses the active operator-selected model and connection. An explicit id selects a priced catalog chat model on that same built-in provider and requires a verified official endpoint and the ability to run without reasoning. `/doctor` and `/permissions` show why an ineligible model cannot review. | U9 |
| `timeout_ms` | integer | `8000` | 2,000 to 30,000† | The deadline of one reviewer call. Reaching it is an abstain (`timeout`), never an approval. | U9 |
| `max_calls_per_session` | integer | `50` | 1 to 1,000† | Maximum calls in one session. After the cap, the card appears with its usual reason and no reviewer call is sent. | U9 |

[Session review](../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md)
can use a bound catalog, custom or local chat connection. The operator must have
chosen the recipient and the session must have confirmed its account.
A pending or changed binding, a repository selection or a spending refusal
leaves the decision to the operator. Strict pricing and a cost cap require
a usable rate. A pre-dispatch credit refusal consumes no reviewer call. A missing price alone
does not prevent same-model review in a chat that permits unpriced requests.

Each call uses the session's connection through the accounted auxiliary request entry. Its usage counts toward the session's
budget and appears in `/cost`. The closed decision outcome can appear under `/permissions`.

### Every default, as TOML

```toml
# Every value below is the default; none needs to be written. Global config.toml only.
[preferences]
attention_bell = true
prompt_cache = "auto"
prompt_cache_ttl = "5m"
confinement = "auto"
verify_scripts = ["test", "lint", "typecheck", "type-check", "check", "build"]
command_timeout_seconds = 120     # Unit 9 (D103)
# auto_risks_accepted is absent by default and is written only by the /mode acceptance (unit 9, D103)

[instructions]
enabled = true
load_global = true
max_tokens = 8000
max_file_tokens = 4000
extra_files = []
silent_drift_lines = 40
reconfirm_days = 90

[notes]
capture = "mode"
index_tokens = 2000
stale_days = 90
max_notes_per_scope = 200

[skills]
enabled = true
catalog_tokens = 0

[undo]
enabled = true
retention_days = 14
max_session_mb = 256
max_store_mb = 1024

[reviewer]
mode = "off"
model = "session"
timeout_ms = 8000
max_calls_per_session = 50
```

```toml
# A repository's project.toml or workspace.toml: the only MVP-5 key it may hold.
[instructions]
max_tokens = 4000   # lower than the operator's base; above the base is a hard error
```

### Lower-only resolution of `[instructions].max_tokens`

This is a second use of the pattern `resolveChatLimit` implements for the [chat limits](#chat-limits)
([ADR-0136](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) §1): a repository can
only make the model read **less** of what it ships. The key is **not** added to `CHAT_LIMITS`, which stays a closed set of four
chat limits; it gets its own bounds data in `@relavium/shared` and a resolver of the same shape.

1. **Base.** The operator's global `[instructions].max_tokens`, else the published default `8000`.
2. **Check every repository layer, project then workspace, including a layer a higher one shadows.** A value above the base
   is a hard error: `invalid_invocation`, exit `2`, never a clamp. The text names the layer (`project` or `workspace`, not a
   file path: the resolver sees parsed configs), the key, the value and the limit:
   `[instructions].max_tokens is <value> in the <layer> config, above this machine's limit of <base>. A repository can only lower a limit; raise it in your own global config under [instructions] max_tokens.`
   (`proposed — OD-CFG4`: the code and text mirror the chat limits.)
3. **Result.** The project value, else the workspace value, else the operator's, else the default. The effective per-file
   budget is `min(max_file_tokens, result)`.
4. **When it is checked.** When configuration is resolved, so a breaching repository value stops every command that loads
   configuration (not only chat), as the chat limits do. A repository that never had the key needs no compatibility path.

### Where the settings are read

- **At every session boundary, never on a render or turn path.** Session build, resume, reseat and `/clear` read the
  settings with the same pinned global selection the other operator keys use (`--config` resolved once against the
  invocation's start directory). There is no watcher: a hand edit applies at the next boundary or invocation. What a turn
  does with them is the [per-turn capture](agent-session-spec.md#proposed-context-region-tail-observation-and-session-events--mvp-5);
  discovery is [instruction files](../cli/instruction-files.md).
- **Not configuration.** These invocation flags change one invocation and are not settings: `relavium chat --model <id> --provider <id>`
  (an ephemeral model choice that does not write `[preferences].default_model`), `--trust-instructions`, `--no-instructions`
  and `-p`/`--print`. Their grammar, conflicts and exit codes are in the MVP-5 sections of
  [commands.md](../cli/commands.md); no environment variable sets any key on this page.
- **Typed setters.** ADR-0171 supplies the writer for the three optional turn counts. The accepted [Unit 10 plan](../../roadmap/phases/mvp-5/unit-10-settings.md) specifies which additional settings receive typed writes and which stay file-only. The shared path preserves other values through the strict schema.

### Compatibility and rollback

An older strict binary rejects each key above as unknown on any command that loads the configuration, with `config_error` and
exit `2`. Back up the non-secret TOML and remove the five `[preferences]` keys and the whole `[instructions]`, `[notes]`,
`[skills]`, `[undo]` and `[reviewer]` tables before running it; a repository's `[instructions]` table is removed by editing the
repository. Setting `[reviewer] mode = "off"` (or removing the table) is enough to stop reviewer calls on a build that has the
unit, without a rollback. Provider keys stay in the keychain. No migration is written for `development` builds (the product has no deployed users to migrate).

### Open decisions of this section

These are the ids this page cites. Each is the drafting pass's smallest choice, awaiting the owning unit's design review, and the
ones that need the maintainer are also in [Awaiting the maintainer](../../roadmap/phases/mvp-5.md#awaiting-the-maintainer).

| Id | Question | Smallest choice made here |
|---|---|---|
| `OD-CFG1` | Are the numeric bounds marked **†** right? | They are proposals reconciled with the ADRs and unit plans; the owning unit confirms each, and the *defaults* are decided |
| `OD-CFG2` | What shape may `verify_scripts` and `extra_files` entries take? | `verify_scripts`: at most 32 names matching `^[A-Za-z0-9][A-Za-z0-9:_.-]{0,63}$`, `[]` valid; `extra_files`: at most 8 relative POSIX names of 1 to 128 characters (the shapes in the tables above) |
| `OD-CFG3` | Do these keys get a typed setter? | Settled by [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md) and its Unit 10 registry |
| `OD-CFG4` | What are the code and the text of the lower-only error? | `invalid_invocation`, exit `2`, mirroring the chat limits |
| `OD-CFG5` | Do scoped rules get their own switch? | No: `[instructions].enabled = false` also removes the `rules` section, until the unit-5 design review says otherwise |
| `OD-CFG6` | Do the reviewer's `shadow` value and `max_calls_per_session` stay? | Yes, as drafting-pass additions the maintainer may strike |
| `OD-CFG7` | When is `[reviewer].model` checked, and what does a failure do? | At session build and at every reseat, not at parse time; a failure leaves the reviewer unavailable with a closed reason and the card appears as without a reviewer |

### Pins the units must carry

1. A table-driven test that **each** key above, set in a project file, a workspace file or under `[chat]`, fails the strict
   parse with `config_error`, naming the key and not the value; and that a repository `[instructions]` holding any key but
   `max_tokens` fails the same way.
2. For every bounded key: the inclusive edges parse and the values just outside each edge are rejected with a value-free
   diagnostic; `max_file_tokens > max_tokens` and `max_session_mb > max_store_mb` are rejected. The keys whose range
   starts at `0` (`reconfirm_days` 0 to 365, `silent_drift_lines` 0 to 1,000) parse `0` and their upper edge and refuse `-1`
   and the first value above the edge (`reconfirm_days = 366`, `silent_drift_lines = 1001`). The keys that accept `0` as
   "off" beside a range that starts higher (`index_tokens` and `catalog_tokens`: `0` or 200 to 8,000; `stale_days`: `0` or
   7 to 730) parse `0`, the lower edge and the upper edge, and refuse the value between `0` and the lower edge
   (`index_tokens = 199`, `catalog_tokens = 199`, `stale_days = 6`).
3. The resolver: a repository value equal to the base passes; one above it throws `invalid_invocation` even when a higher layer
   shadows it; project beats workspace beats global beats default; the effective per-file budget is `min(...)`.
4. A typed-setter round trip (a `/models` write) on a file holding every table above preserves each value.
5. `prompt_cache = "off"` leaves `LlmRequest.cache` unset in every request of a session (a wire-level assertion in the seam's
   conformance tests, not a mock call count).
6. `[reviewer]`: the table and each key, set in a project file, a workspace file or under `[chat]`, fail the strict parse; `mode`
   outside `off`, `shadow` and `on` is rejected; `timeout_ms` and `max_calls_per_session` accept their inclusive edges and
   reject the values just outside; an absent table behaves as `mode = "off"` and a session with `off` makes **no** reviewer
   request (a wire-level assertion on the scripted provider, not a mock call count); a model id the catalog or the key store
   lacks leaves the reviewer unavailable and the card appears (never an approval).
7. *(Unit 9, D103.)* `[preferences].auto_risks_accepted` and `command_timeout_seconds` in a project or workspace
   file fail the strict parse; `auto_risks_accepted` accepts an integer ≥ 1 and refuses `0`, a negative number, a float and a
   string; `command_timeout_seconds` accepts 10 and 600 and refuses 9 and 601; an older `auto_risks_accepted` reads as not
   accepted.

## MVP-9 provider and catalog configuration

The operator’s global configuration accepts exactly two optional fields in
`[catalog]`. Project and workspace files cannot select a catalog host.
Provider files use the separate [definition contract](../shared-core/provider-and-model-resolution.md#definition-contract).
The CLI imports an explicitly selected file. It does not scan a providers
directory or obtain route approval from a project.

```toml
[catalog]
auto_refresh = false
mirror_url = "https://catalog.example.com/relavium"
```

- `auto_refresh` is a boolean, default `false`. Enabling it lets a bare
  `relavium models` fetch legacy models.dev metadata. The explicit
  [refresh command](../cli/commands.md#relavium-models) can fetch metadata
  either way. Neither setting starts provider discovery on first listing.
- `mirror_url` is an HTTPS base of at most 512 characters without credentials,
  query, fragment, whitespace, control or formatting characters or backslashes.
  The public provider directory refresh reads `/catalog/providers.json` below
  this base. It does not redirect the legacy metadata fetch. A signed client
  uses its own channel paths and embedded trust roots. The [manual stable profile](../cli/commands.md#signed-catalog-commands)
  keeps those roots when a mirror is selected. Changing the base cannot
  schedule a download or grant price authority.

### Local catalog policy and credit caps

**Proposed for a future client.** The strict configuration schema rejects
`[catalog].refresh`, `channel` and `max_age_days`. The CLI has no
`--catalog-offline` or `--catalog-lock <file>` options, does not consume a
repository `relavium.catalog.lock` and does not implement `RELAVIUM_OFFLINE`.
Use the local inventory with `auto_refresh` off and avoid explicit network
actions when working offline. The [publication decision](../../decisions/0187-model-catalog-is-independently-published-and-verified.md)
describes the planned `auto`, `off` and `always` migration. The
[signed catalog contract](../shared-core/signed-model-catalog.md)
owns trust and pin admission.

The operator chat schema also rejects `[[chat.credit_caps]]`. For supported
native credit budgets, see the [operator binding and workflow limits](../shared-core/provider-and-model-resolution.md#budget-and-billing-admission).
A provider balance observation grants no spending authority.
