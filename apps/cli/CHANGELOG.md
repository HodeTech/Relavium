# Changelog

Reading this file inside an npm installation? In the
[source repository](https://github.com/HodeTech/Relavium), select the tag
matching your installed version and open `apps/cli/CHANGELOG.md` to follow
the links to that version’s documentation.

All notable changes to the `relavium` CLI are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Release procedures and the
publication guard are documented in
[release-a-surface.md](../../docs/runbooks/release-a-surface.md).

<a id="unreleased"></a>

## Unreleased

### Added

- Private preview of the [self-contained installer](../../docs/reference/cli/native-distribution.md). It tests the new build before replacing a recognized personal Relavium npm command. It saves the previous command for removal and keeps the package and local history.
- [Native updates](../../docs/reference/cli/commands.md#relavium-update) with signed release checks, a separate Manual preference, optional daily notifications, compatible automatic patches and activation when sessions have closed.

<a id="v0-2-0"></a>

## [0.2.0] — 2026-12-24

### Before upgrading from 0.1.x

1. **Finish or cancel every 0.1.x run and close all CLI windows.**
   An active older run has no ownership lease. After the one-minute grace
   period, opening Home or using `run`, `gate` or `budget resume` in the
   new CLI can mark that run as crashed even while it is still working.
2. Back up the closed operator directory (normally `~/.relavium`) privately.
   History can contain prompts and tool results. Keep access to your OS
   keychain. The backup does not contain the keys. The first database open
   migrates existing history in place. If you must return to the old version,
   stop the new CLI and restore the old backup separately. Keep the upgraded
   copy to preserve newer work.
3. **Node.js 22 or newer is required.** The previous minimum was 20.12.
   Check `node --version` before installing and `relavium --version` after.
   Run `relavium chat list` and `relavium provider list` to check your data.
   To continue a conversation, use `relavium chat resume <sessionId>`.
   Use `relavium chat export` in place of `relavium chat-export`.
4. Check scripted workflows before the next scheduled run. A grant of
   `http_request`, `web_search`, `read_clipboard` or `notify` on an agent can
   now stop `relavium run` **before execution with exit code 2**, even if
   the agent would never use the tool. Previously a run could finish or
   fail at first use with exit code 1. Remove unsupported grants from the
   workflow. Interactive chat has its own permissions.
5. **Review chat limits before starting a chat.** The default limits of
   50 user turns per session and 16 tool rounds per task are now off.
   To keep those counts, set `max_turns = 50` and `max_tool_turns = 16`
   under `[preferences]` in `~/.relavium/config.toml`. Check `[chat]` in
   `.relavium/workspace.toml` and `.relavium/project.toml` too. A former
   `max_turns` above 1,000 now prevents configuration from loading. Choose
   a value from 1 to 1,000 or remove the setting to inherit the limit.
   Repository values must respect any
   [operator limits](../../docs/reference/contracts/config-spec.md#chat-limits).

### Highlights

- Start with a keyless sample in Home. Use `/providers` to connect, `/models`
  to select a model, `/resume` to continue a chat and `/workflows` to inspect
  a run, review a waiting decision or start another run.
- Review file edits as diffs, inspect tool details, interrupt a turn and
  resume the conversation. Check `/mode` and `/permissions` before letting
  an agent act. A command approval and its operating system isolation are
  separate decisions. `/doctor` reports which safeguards are available.
- Name a chat, follow delegated work in `/activity` and see token and cost
  estimates in `/cost`. Unknown prices remain unknown. Interrupted operations
  can have external effects. Check them before retrying.
- Built-in Web search, page reads and network MCP have separate
  [production checks](../../docs/roadmap/phases/mvp-7/results.md#what-remains-to-qualify).

### Added

- Use `/edit --here` to browse the current chat without leaving the terminal.
  Check the active workspace instructions in `/context` and inspect
  the latest request separately from the session totals in `/cost`.
- In full-screen chat, read earlier messages behind a pending approval,
  question or checkpoint. Decision keys and their actions remain readable
  while locked. A write with a missing folder can be corrected by a new
  request to create it. Review shows how many folders would be created.
- Try a sample in Home before configuring a provider. Edit a draft,
  interrupt a turn and inspect grouped tools and past messages. Find the
  active keys in the prompt and review terminal appearance in Settings.
- Follow worker assignments in Activity. Inspect the selected model,
  evidence and delivery, ask an eligible worker a follow-up question or
  request independent review. Interactive project reviews can choose
  branches after discovery and repair one part before synthesis.
- Review Web permissions and stored MCP tools, distinguish a saved
  inventory from a live test and withdraw access. The built-in agent
  can prefer an eligible local command for a supported operation.
- Compare model, provider and context window in `/models`. Select a row
  for price status. A `(catalog)` value is a reference when the
  connection's own limit is unknown.
- In full-screen chat, click a collapsed note or group of workflow
  requests to read it. Use `/details` and `t` from the keyboard.
  The summary distinguishes accepted, denied and uncertain requests.
- New chats get a short local name from the first task. Filter saved
  chats and rename with `/rename`. Model-generated titles require
  separate approval. Renaming preserves workflow export identity.
- Open [Maintenance](../../docs/reference/cli/settings.md#runs-and-activity)
  on Home to remove or restore chats, workflow runs and earlier agent
  or inline workflow summaries, individually or in groups. Removal
  keeps local data and charges. A chat retains its newest 32 summaries
  across the visible and deleted lists.
- Check known tokens, estimates and missing usage in `/cost`. Review
  budget stops before continuing. Human shell output explains the
  result and next action. Machine output retains its existing contracts.
- On supported Apple silicon development builds use Settings to start
  local incident recording for a limited time. Recording starts Off.
  Review one incident before saving a support report. Nothing is
  automatically sent. See the [guide](../../docs/usermanuals/en/reference/diagnose-mode.md).

- [PR #108](https://github.com/HodeTech/Relavium/pull/108) adds
  [manual signed setup updates](../../docs/reference/shared-core/signed-model-catalog.md#current-stable-scope).
  Generation 1/4 covers 138 deployments. Use a current development build and
  review changed connections again. Local prices still apply.
- Auto can use the selected chat model for a separate, isolated review.
  Check the recipient and availability in `/permissions` or `/doctor`.
  A review can incur charges. A changed account or a withdrawn route
  returns the decision to you.
- In the standard development build, Home and standalone chat can
  [read public pages and search](../../docs/reference/cli/chat-session.md#interactive-web-access)
  on demand. Ask, Plan and Accept Edits review each built-in request.
  Auto can run routine searches and page reads after version 6 acceptance.
  Earlier approvals require a fresh review. A previously selected personal
  Exa key can spend credits, including on queued turns.
  Registered network tools keep their own approval settings. [Authored
  HTTP](../../docs/reference/cli/chat-session.md#authored-http-review)
  stays hidden in Auto and Plan.
- Search and page reads have no default per-turn count limits. Set each
  independently in [`/settings limits`](../../docs/reference/cli/settings.md#web-limits)
  for the next chat, resume, model switch or tool refresh. At a
  configured limit the CLI skips excess requests and keeps earlier
  results available for the answer.
- Global config accepts [`[chat_http].allowed_domains`](../../docs/reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences).
  Only exact DNS names are valid. Project and workspace files cannot set
  this limit. The setting alone enables no tool or connection. Before
  returning to an older CLI, back up the file and remove unsupported
  Web limit preferences and any [unsupported HTTP table](../../docs/reference/contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences).
- `relavium provider checks` shows local diagnostic history, including
  unresolved requests. Use `--page` and `--json` to inspect older checks.
  Reading history needs no provider access.
- Model details distinguish the API that will run from a published route.
  A connection or pricing change can require another confirmation in the
  picker. A known incompatible tool request stops before it is sent.
- Catalog recovery reports the minimum acceptable import sequence and a
  retained pin when a newer accepted generation needs a newer reader.
- `/activity` keeps a bounded, read-only history of settled delegated workers and
  inline workflow runs across `chat resume`; worker chat/result and inline detail
  pages use sectioned, wrapped reports and the mouse wheel scrolls them.
- The `/create` describe path screens credential-shaped text and verifies the
  selected official text route before any provider request.
- `author_workflow` targets the protected `.relavium` path, so its approval card
  is shown in every acting mode, and model-driven `save_agent` is fail-closed.
- Delegation keeps a lead worker stoppable while its subtree drains, announces
  descendant frames evicted by the bounded queue, applies the child token cap to
  descendant-delivery turns, and counts the whole tree's spend at the 90% gate.

- `/create` and `/author` in Home and chat, with guided agent/workflow creation,
  starter examples, model-assisted drafting, paginated review, explicit save, and
  an independent run confirmation (ADR-0058).
- Shared authoring preflight for artifact commands and workflow launch, including
  project-relative external agents and portable frozen references.
- Configurable workflow-export tip in `/settings terminal`.
- Opt-in authored `session_context` and repeatable `agent run --input name=value`;
  invocation data remains in the current user-role request (ADR-0060).

- In-house assistant markdown rendering, Unicode/tab-aware word wrapping and
  source-preserving copy/edit/scrollback hatches in both interactive renderers.
- Native in-Home and standalone provider setup with masked input, typed key
  availability, eligible standard-environment source consent, `/providers` and a
  persistent keyless action.
- Shared `/init` and shell `init`, with directory preview/confirmation in Home,
  safe no-overwrite behavior and global/project artifact separation.
- Safe restored conversation display, additive optional user display metadata,
  indexed paged session discovery, Home `/resume`, actionable Continue,
  `chat resume/list/export`, `chat --continue` and durable-session exit hints.

### Changed

- [`models --json`](../../docs/reference/cli/commands.md) includes
  `attemptScopes` for eligible chat and workflow routes. Existing readers
  can continue using `attemptScope` for interactive chat.
- Workflow saves and runs report refusals and failures in chat. A queued
  saved workflow still requires confirmation. Reviewed session exports
  require a fresh preview if their target changes. New files use exclusive
  hard-link publication and require filesystem support for hard links.
- For a new run, a [workflow input](../../docs/reference/contracts/workflow-yaml-spec.md#inputs)
  cannot combine `default` and `validation.pattern`, even with a length limit.
  Remove the default and supply the value at launch, or replace the pattern
  with a suitable format or enumeration. Existing snapshots keep both fields.
  Numeric input bounds must be finite.
- An unsupported [MCP tool output schema](../../docs/reference/shared-core/mcp-integration.md#tool-discovery)
  can stop all servers in the same startup group, even if the tool is outside
  the allowlist. Remove the unsupported output constraint on the server or
  disable the named server before retrying. Duplicate tool names on one
  server also stop discovery. Give each tool a unique name across all pages.
- If a directory listing or glob read exhausts its matching budget, narrow
  the directory or pattern. A session output range that starts on a valid
  line and ends past the output now returns through the last line.
- Static HTML reads use the CLI-only `parse5-sax-parser`. The MCP SDK moved
  from 1.29.0 to 1.32.2 and `smol-toml` from 1.7.0 to 1.9.1. See the
  [dependency review](../../docs/roadmap/phases/mvp-7/implementation-log.md#dependency-maintenance).

- Home loads the chat interface when a session opens. See the
  [local measurements](../../docs/roadmap/phases/mvp-7/results.md#home-after-deferring-chat).
- The updated MCP client closes a local stdio connection if its
  [unparsed receive buffer](../../docs/reference/shared-core/mcp-integration.md#discovery-and-result-ingress-bounds)
  exceeds 10 MiB. A large embedded resource can trigger this even when
  the result contains very little text.

### Fixed

- Inline and saved workflow agents can use approved catalog models such as
  SubQ Savant 1.4 without a published output maximum or a paid tool test.
  Failed and refused inline runs now show as errors. Activity marks
  unverified costs, and the authoring guide lists the accepted input types.
- Chat recognizes a separate request to run a new workflow even when a
  reviewer’s name, such as “Will”, also appears in the request. A run instruction inside a quoted example
  stays in the draft.
- Inline workflows count media charges once and flag uncertain totals.
  Budget approvals resume the node that requested the allowance.
- MCP rejects calls until discovery succeeds. A late reply from an earlier
  listing no longer invalidates a successful refresh.

- Standalone chat keeps the selected project connection. Model changes
  preserve reviewer limits and clear the previous recipient's message window.
- Chat distinguishes rejected requests from uncertain outcomes, including
  queued turns. Agent and activity views flag incomplete costs. Meta tool
  calls and token totals now use the corresponding Responses receipt.

- Account-free search keeps later links visible when a long first
  result includes a publication date, author and highlights. Treat all
  of these as unverified server text.
- Returning from an inline chat to Home releases the old scrollback
  layout before the next frame.
- Failed-tool feedback and copy-request feedback report their actual result.
- Extra arguments on non-variadic commands refuse without reflecting values;
  a one-shot agent on TTY stdin explains how to provide its prompt.
- Global `~/.relavium` no longer acts as a project folder or authoring target.
- Native picker input survives output backpressure, pasted drafts leave Continue
  focus, diagnostics remain readable, and cancelled restoration stops new work
  while retaining actual cleanup and the existing conversation.

### Security

- Live `/export` checks that the destination stays inside the project. If the
  reviewed directory or replacement target changes, run `/export` again.
- Command previews hide arguments when different readings disagree about
  a credential. Run summaries and node previews mask nested credential values.
  MCP consent shows Unicode line and paragraph separators as escapes.
- URL passwords containing a comma or slash receive additional masking.
  [Effect replay](../../docs/reference/shared-core/effect-journal.md) can be refused
  if a public destination is ambiguous or a previously saved digest differs.
  Percent-encode delimiters in credentials.

### Project context, verification and chat controls

- Chat requests carry a labelled context region. `/context` shows its sources
  and budgets. Repository instruction files use content-hash approval. Headless chat
  requires exact approval unless instructions are trusted for that invocation.
- `/skills` opens the skill catalog and scoped rules. `/notes` manages project
  and global notes and their inbox. `/undo` restores eligible file-tool changes
  when the file still matches its recorded version.
- While a turn runs, type and queue follow-ups with their attachments. An ordinary
  completion or `Esc` from the composer sends the waiting group in one new turn.
  Standalone chat accepts an invocation-only `--model` and one-shot `-p`.
- `/settings` edits operator preferences, including opt-in session and tool-round
  limits. Home shows the installed version, can restore editable preferences with
  a recovery copy, and can archive and restore settled project history.

- Once you accept Auto's risks, ordinary commands run without a card. A hard
  stop asks for one invocation or refuses it in unattended Auto. Remembered
  command approvals have been retired. Exact session approvals still apply in
  the modes that use them.
- The opt-in second-model reviewer evaluates eligible interactive Auto stops.
  `/settings` changes its mode and model. `/permissions` and `/doctor` show its
  status and report OS confinement availability.

### Home and chat

Home and chat now share a command palette, keyboard hints and popups.
Check the workspace restriction under Security before running scripts.

#### Added

- Slash palette ordered by intent: Work, Set up, Check, End on the Home; Model and
  behaviour, Context, Inspect, Take away, End in a chat. `/exit` is last in the order and
  `/help` is now listed.
- A command that cannot act is shown dim with its reason (`/clear` with no conversation,
  `/resume` with nothing saved) instead of being hidden; a keyless Home lists `/providers`
  first.
- A command typed where the surface does not offer it answers one line naming the surface
  that has it (`/providers is available from the Home.`).
- Popups for what you ask for. Reports, settings, forms and pickers (`/doctor`, `/cost`,
  `/agent`, `/workflows`, `/help`, `/models`, `/effort`, `/mode`, `/permissions`,
  `/export`; on the Home also `/providers`, `/init`, `/import`, `/pricing`, `/resume`,
  `/run`, `/agents`) open as a centred box over a dimmed screen, or as a framed block in
  place of the body in the inline renderer. `Esc` steps back or closes, `[c]` copies a
  report, and every legend names its keys. Plain, `--json` and one-shot chats print the
  same text as before.
- `/doctor` popup with a provider-keys row (presence only), `[r]` run again and `[c]` copy.
  `[d]` runs the deep check only after a line that names the origins a key would be sent
  to, answered with `Ctrl+Y`. `/doctor --deep` now works on the Home.
- `/cost` popup with the per-model report; `[r]` releases held estimates behind a `Ctrl+Y`
  confirmation, and `/cost --release` opens on that confirmation.
- `/mode` is one list in a chat and on the Home, with the state words `this chat` and
  `startup` and the highlighted mode's whole effect shown before any key. In a chat `Enter`
  uses the mode (or keeps it) and `[s]` saves it as the startup default behind a `Ctrl+Y`
  confirmation; on the Home `Enter` sets the startup default behind the same confirmation.
- `/models` and `/effort` close with `Already ...` instead of asking when nothing would
  change.
- System-asked questions (approval, the agent's question, the continue checkpoint, the run
  gate, the budget gate, the exit guard) wear one frame: a heavy rule with the label and a
  wait clock (`waiting 0:41`, then `2m`, `1h 07m`; inline a static `waiting since 14:05`
  with nothing repainting on a timer). Keys held by a lockout read `(wait)`.
- Inspection popup for `[v]` and `/details`; `Esc` or `[b]` steps back and never rejects,
  `Ctrl+C` stops the turn.
- A calm Home landing: the `R E L A V I U M` wordmark, a rail, a prompt with an example
  that `Tab` fills in, one status line and one hint. `Enter` on an empty prompt now says
  how to start.
- A work page behind `↓` (`Esc` or `↑` goes back, the draft stays): Attention required,
  then Sessions, Runs and Agents of this directory, with a true `▼ N more`. The landing
  names the most urgent item.
- `r` on a run's detail in History runs that workflow again; the inputs are asked again and
  nothing starts without `Ctrl+Y`.
- Runs screen (Active and History) of this directory, with `[a] all` or `[a] here`. It opens
  from a run row, from `[h]` in `/workflows`, and from a last run in the workflow detail.
- `/workflows` popup: catalogue, then a detail with description, inputs, node chain, file
  and the last three runs; `[r]` run, `[x]` export, `[p]` pin, `[h]` Runs screen.
- `/agents` popup: list and detail; `[c]` starts a chat bound to that agent.
- A read-only card names why a stored run cannot be read.
- `@` file picking on the Home prompt.
- The first-run popup offers a sample workflow without a key. To use a
  provider, review the destination and key storage before connecting.
- A message typed before a key exists is kept in the prompt and not sent. A draft that
  looks like an API key is never kept or recorded.
- `Esc` on the first-run popup skips; the skip is remembered
  (`[preferences].first_run_setup_skipped`) when no config file exists yet.
- The chat draws on the Home's grid: a margin that belongs to the host and a content
  column (68 columns at 80). `›` in the margin marks your turn, a tool call is one row
  with `▸`, a wrapped line hangs under its text, and one blank row precedes each of your
  turns and each reply.
- The inline renderer says who spoke in the margin: `you`, `agent`, `tool`, `note`.
- With colour off every status glyph has a plain ASCII form (`ok`, `x`, `||`, `~`), the
  prompt cursor stays visible, and the selected row stays bold and inverse.
- Mode changes and `/cost` releases are kept as content-free session records (not drawn,
  not sent to the model).
- `/help` lists the keys that work in the surface you are in, and the Home's `/help` is one
  page of Keys and Commands.

#### Changed

- Check the selected model and current prices in `/models`. A configured
  model outside the catalog can run with an unknown price.
- Status and gate text: `⏸` is `‖`, and the Home's running row uses `◐` where it used `▶`.
  Amounts read `Budget allowance: $0.0420` (was `Frozen allowance: N microcents`), and
  prices read `$3 per M`.
- `/init` and `/run` confirm with `Ctrl+Y` (`Ctrl+N` or `Esc` writes or starts nothing).
  They were a Yes/No select that defaulted to No.
- A chat's `/export` is a confirmation popup; nothing is written to the transcript.
- `show_banner` is `true` or absent: the landing's block; `false`: a one-line wordmark. It
  used to appear only while the Home was empty.
- The Home lists this directory's sessions and runs only; `/resume`, `/workflows` and the
  Runs screen (`[a] all`) reach the rest.
- A confirmation ignores held keys. Wait until the lock indicator clears
  before pressing `Ctrl+Y`.
- The screen draws a few kinds of ordinary text differently so it can never be wider than
  the layout counted: skin tones are not drawn, nine text-default emoji gain a variation
  selector, Thai and Lao are drawn decomposed, and `›`, `▸`, `⇄` in a reply show as a
  space. Use the transcript controls to inspect the underlying text.
- The text column is narrower: 68 columns at 80.
- Human text on scripted paths (none of it is a `--json` or NDJSON field): `models pricing`
  and `models pricing set` echo `$3 per M`, `$0.04 per image`, `$0.001 per second`; `status`
  prints `‖` (`||` with colour off) and `allowance $0.0420` for a pending budget gate;
  `--help` says `NO_COLOR (non-empty ⇒ off)`; the plain run renderer prints
  `retry ... in 1.5s`, `~$0.0420 estimated` and `✓ completed <id>`; the `warning:` lines of
  `run`, `gate`, `agent run` and plain chats say `--input-price` and `--output-price`; the
  shell gate prompter prints `Budget allowance: $0.0420` and `Approve exactly $0.0420?`; the
  `--approve-amount` mismatch error reads `the budget allowance is $X; --approve-amount must
  equal it exactly (--approve-amount N)`; `chat export` prints the file project-relative or
  from `~`; `logs` writes a budget estimate in dollars (`~$0.0420 estimated`) where it wrote
  `µ¢`; the one-shot `agent run` note on a terminal stdin writes its keys in the bracket
  grammar (`finish with [Ctrl+D] ([Ctrl+Z], [Enter] on Windows)`); `/help` and the
  unknown-slash hint in plain, `--json` and one-shot chats follow the new palette order.
- The chat status line and hints adapt to the available width.
- `history.db` gains an additive migration (record columns on `session_messages`); an older
  `relavium` reads a record as an inert system row. A config that contains
  `first_run_setup_skipped` is rejected by `relavium@0.1.1`.

#### Fixed

- `/` then `Enter` no longer ends the session; typing `/rel` or `/res` no longer
  highlights `/exit` or `/clear`.
- With no key, `Enter` no longer drops your message or cuts the failure at 80 columns.
- A pasted slash-led key is no longer echoed as `Unknown command`.
- `/doctor` on a keyless Home no longer reports all checks passed without checking keys.
- `Ctrl+Z` then `fg` no longer ends an idle Home or chat.
- The Home's first full-screen frame is no longer drawn at the shell's cursor row.
- A selected row is no longer told apart by its marker alone when colour is off.
- While a turn runs, reasoning, tool calls and a long answer together no longer push the
  rule, the status line and the hint out of the frame at 80×24: the live region is one
  budget, and the oldest reasoning and tool rows give way first.
- `/models` no longer opens on another model when the model in force cannot be used or is
  not listed; it opens on the refresh row, so a bare `Enter` opens no model's second step.
- A damaged session row no longer stops the Home from opening: the row is skipped.
- `relavium run`'s resume no longer fails when the recorded project directory cannot be
  read (permission, a path under a file); it falls back to the current directory.
- A run that ends unreadable or unexpectedly now points at `/workflows`, then `[h]` (the
  Runs screen), not at a `History tab` that no longer exists in `/workflows`.
- The Runs screen's empty text no longer offers `/run`, which does nothing there.
- Tabs and look-alike marks in a model's text on the run view no longer shift or imitate
  the host's rows; `/pricing`'s confirmation of a clear no longer shows `Rates` as done.

#### Removed

- The Defined, Permissions, agents and Sessions tabs of the Home's tab host, the docked
  `/agent` and `/permissions` sheets, the Home's help screen, and the `Ctrl+R` refresh key
  of the model picker (a refresh row replaces it).
- The `Welcome to Relavium` block, the plaque banner, the busy row
  `Waiting for your answer ...`, and the clack first-run wizard.
- `⏸` and the Home's `▶`.

#### Security

- A held `Ctrl+Y` can no longer answer the next card: every chord card locks from the
  moment it appears.
- A draft that looks like an API key is cleared and never sent, kept or written to history.
- The MCP consent card refuses (does not show) a program path holding hidden characters,
  on the shell as well.
- The approval card writes width-risk characters as `<U+XXXX>`, and the question card
  escapes labels that would draw alike.
- A gate's message in `status`, `gate list` and the interactive prompt is redacted the way
  the Home's card redacts it. The `--json` output is unchanged.
- Text delivered in one chunk with its return (`xyz⏎`, a paste that ends in a return) no
  longer answers a guarded option; a paste counts as typing for the approval guards, and a
  question's settle time runs from the frame that reached the screen.
- `--cwd` is made absolute and "this directory" uses the canonical path. `relavium run`
  now refuses a workspace at or inside `<repo>/.relavium` and a credential-store alias, as
  chat does: a new refusal on a scripted path (an `invalid_invocation` fault, exit code 2)
  for a run that was accepted before.

## [0.1.1] — 2026-06-28

Everything merged since the `v0.1.0` spine — the three additive lanes and the authoring
lifecycle — with the in-phase CLI now feature-complete (Phase 2 workstreams 2.A–2.S).

### Added

- **Authoring lifecycle (`create` / `import` / `export`)** (2.J, PR #58). `relavium create`
  is a `@clack/prompts` wizard that scaffolds either an **agent** (`.agent.yaml`) or a
  **minimal single-agent workflow** (`input → agent → output`, `.relavium.yaml`), validated
  against the kind-appropriate `@relavium/shared` schema before write. `relavium import <path>`
  copies an external workflow/agent into the project after schema validation; `relavium
  export <id>` writes a portable, share-safe copy **re-serialized from the validated AST**
  (canonical, comment-free; no provider key by construction). Ids are unique **project-globally**
  across both catalogs (a same-kind clash needs `--force`; a cross-kind clash is always
  rejected), so a bare `<id>` stays unambiguous for `export` / `run`.
- **Agent-first chat family** (2.M–2.Q, PR #54/#55). `relavium chat` — an interactive
  multi-turn REPL over `AgentSession` with streaming tokens, tool-call annotations, and the
  FS-scope tier + command allowlist honored (`/exit` returns exit code `4`); `relavium
  chat-resume <sessionId>`, `relavium chat-list`, and `relavium chat-export` (+ the in-REPL
  `/export`) to ship a session to a `.relavium.yaml` scaffold; a headless `relavium chat --json`
  `SessionEvent` stream; and a one-shot `relavium agent run <agent>` with a `--fixture` cassette
  for deterministic offline replay.
- **Inbound MCP client** (2.R, PR #56/#57). Agents consume external MCP servers' tools across
  `chat`, `run`, and `agent run` via the SDK-fenced `@relavium/mcp` package — `stdio` plus the
  `http` / `sse` / `websocket` network transports behind an SSRF pre-connect floor + a per-server
  `allow_local_endpoint` opt-in, with server credentials resolved from an isolated `mcp-secret:*`
  keychain namespace and injected only into the spawn-time `env`. Discovered tools surface under
  the `mcp_{server}_{tool}` namespace; a real-spawn end-to-end test proves the round-trip.
- **Media host-wiring** (2.S, PR #52). A generative media-output fixture runs end-to-end on the
  CLI — host `resolveMediaSurface` routing, content-addressed `MediaStore` de-inline to a
  `media://` handle, the SSRF-validated `EgressCapability.fetch` egress, a containment-checked
  `save_to` write port, and the produced-media render surface in both the TUI and `--json` paths.

### Changed

- `relavium export` / `import` re-serialize from the validated AST: the canonical form drops
  authored comments and emits cwd-relative paths in both human and `--json` output (no absolute
  filesystem path in any message or record).
- The `create` wizard requires an interactive terminal on **both** ends (TTY stdout + TTY stdin);
  it fails loud (exit `2`) under `--json` or a piped stream rather than hanging.

## [0.1.0] — 2026-06-24

The first published CLI — the engine-proving spine and the run/read surface.

### Added

- The `commander.js` CLI skeleton + process contract (output-mode detection, the deterministic
  exit-code map, global flags) (2.A) and two-level config resolution (`~/.relavium/` → project
  `.relavium/`) (2.B).
- `relavium run` wired to `@relavium/core` — workflow resolution, typed `--input` coercion, the
  live event stream, SIGINT→cancel, and the terminal-event→exit-code mapping (2.D).
- The `--json` CI machine-output contract: one `RunEvent` per line (NDJSON), pure stdout,
  diagnostics on stderr, deterministic exit codes (2.F).
- The `ink` streaming TUI — live per-node status, the active node's token stream, and a running
  cost/duration footer over the same event bus as `--json` (2.E).
- The interactive human-gate prompt + the out-of-band `relavium gate <runId>` cross-process
  resume (2.G).
- Durable local run history via `@relavium/db`, powering the read commands `list` / `logs` /
  `status` / `gate list` (2.H, 2.I).
- `relavium provider` commands storing API keys in the OS keychain via `@napi-rs/keyring`, with a
  `RELAVIUM_<PROVIDER>_API_KEY` env-var fallback for headless/CI hosts (2.C).
- The engine regression harness adopted as the CI gate (2.K), and packaging + cross-OS install
  verification — the `tsup` engine-inlined ESM bundle published as `npm i -g relavium` (2.L).

[0.2.0]: https://github.com/HodeTech/Relavium/releases/tag/v0.2.0
[0.1.1]: https://github.com/HodeTech/Relavium/tree/v0.1.1
[0.1.0]: https://github.com/HodeTech/Relavium/tree/v0.1.0
