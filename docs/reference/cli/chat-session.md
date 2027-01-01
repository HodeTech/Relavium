# `relavium chat` — Agent Session REPL

> Last updated: 2026-12-29

- **Status**: Reference — the whole chat family is live: the interactive REPL + `--agent`, `/exit`/`/cancel`, exit code 4, durable persistence (**2.M**); `chat-resume` (**2.N**); `chat-list` (**2.O**); `chat-export` + the in-REPL `/export` (**2.P**); `chat --json` + `agent run` (+ `--fixture`) (**2.Q**); the chat modes + fail-closed per-tool approval (**2.5.E**); and the mid-chat **`/models` reseat** + per-message `modelId` attribution + the `/effort` control (**2.5.G**) — this page is the reseat's behaviour home
- **Surface**: CLI (`relavium chat`)
- **Scope**: Phase 1 design, local-first. Same `@relavium/core` engine as every other surface.
- **Related**: [commands.md](commands.md), [home.md](home.md), [../contracts/agent-session-spec.md](../contracts/agent-session-spec.md), [../contracts/sse-event-schema.md](../contracts/sse-event-schema.md), [../contracts/config-spec.md](../contracts/config-spec.md), [../shared-core/built-in-tools.md](../shared-core/built-in-tools.md), [../shared-core/llm-provider-seam.md](../shared-core/llm-provider-seam.md), [../../runbooks/add-a-provider-key.md](../../runbooks/add-a-provider-key.md), [../../decisions/0024-agent-first-entry-point-agentsession.md](../../decisions/0024-agent-first-entry-point-agentsession.md), [../../decisions/0026-session-export-to-workflow.md](../../decisions/0026-session-export-to-workflow.md), [../../decisions/0057-cli-chat-modes-and-per-tool-approval.md](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md), [../../decisions/0059-cli-mid-session-model-reseat.md](../../decisions/0059-cli-mid-session-model-reseat.md), [../../decisions/0063-cli-config-write-contract.md](../../decisions/0063-cli-config-write-contract.md), [../../decisions/0064-live-model-catalog.md](../../decisions/0064-live-model-catalog.md), [../../decisions/0066-normalized-reasoning-effort-control.md](../../decisions/0066-normalized-reasoning-effort-control.md)

`relavium chat` is the CLI's **agent-first entry point** — a multi-turn conversational REPL with a single agent, sitting beside `relavium run` on the **same** engine. Both are entry points into `@relavium/core`: `run` drives a workflow DAG, `chat` drives an [agent session](../contracts/agent-session-spec.md), and they reuse the same `ToolRegistry`, the `@relavium/llm` seam, and the event bus (see [ADR-0024](../../decisions/0024-agent-first-entry-point-agentsession.md) and [../../architecture/shared-core-engine.md](../../architecture/shared-core-engine.md)). This document is the command-surface reference for the chat REPL; it **cites** the session contract rather than restating it.

Interactive assistant answers use the [Markdown display pipeline](markdown-rendering.md)
in both renderers. Your message (bold on the first visual row only), notices, reasoning
and tool rows stay plain and sanitized. Color-disabled output retains Markdown source
markers. Tabs expand to eight-cell stops and prose wraps at word boundaries with
whole-grapheme fallback. A tool row shows `… running` while the call is pending, then `✓ completed`,
`✗ failed`, `⊘ denied` or `? outcome unknown`. Every row of the transcript stands on
[the transcript grid](#the-transcript-grid-mvp-11-unit-9-2026-11-27): a margin that
holds the speaker marker and a content column that holds the words.

## Entry

```bash
# start a session with the default chat agent/model
relavium chat

# bind a specific agent for the whole conversation
relavium chat --agent ./agents/coder.agent.yaml
relavium chat --agent code-reviewer            # resolved inside .relavium/
```

`relavium chat` opens an `ink`-rendered interactive REPL when a TTY is attached. The session is **auto-persisted and resumable** from the moment it starts — there is no separate save step (see [agent-session-spec.md](../contracts/agent-session-spec.md#validation-and-persistence)). Resume a prior conversation with `relavium chat resume <sessionId>` and list past sessions with `relavium chat list` (see [commands.md](commands.md)).

Preliminary credential setup uses the same [native provider setup](home.md#first-run-onboarding-wizard-25g-s8)
as Home, including the actual adapter's safe destination origin before asking for
a key. Restart chat after changing a provider endpoint in another process; its
existing resolver and displayed recipient stay pinned together.

On resume or `/models` reseat, including Home reseat, a notice lists unresolved external effects and effects
that landed in a turn that did not persist, or in a retained interrupted turn (persisted but not completed); legacy rows with no durable attribution are reported conservatively.
Completed model turns and committed `!` commands are silent. Earlier effects are **never auto-retried**: check
the target before sending the message again. TTY/Home notices appear in the active transcript; plain/JSON modes
use stderr. A failed disclosure preserves the audit evidence for a later resume. The exact retention and
privacy guarantees live in [effect-journal.md §8–§11](../shared-core/effect-journal.md#8-needs_attention).

On an interactive terminal with cursor positioning, chat defaults to full screen.
Use `--no-alt-screen` once or set `[preferences].alt_screen = false` to keep the
terminal's own scrollback and screen-reader support. See [accessibility](accessibility.md)
for terminal requirements, colour and motion settings. Plain and `--json` output have no interactive grid.

In full screen, **PgUp/PgDn** page through the conversation. **Ctrl+Home/Ctrl+End**
jump to the beginning or end. These keys and the mouse wheel also work while
the agent is writing. The answer starts below the last message. Scrolling up
holds your place, even as the agent adds text. Scroll down to the bottom or
press **Ctrl+End** to resume following. Dragging can select the partial answer.
A tool call replaces the preceding live segment. Only completed messages
enter the transcript document. A model switch or `/clear` keeps the alternate
buffer open.

With mouse reporting enabled, drag to select and release to request a copy. Hold the
pointer at the top or bottom edge to scroll faster or use the wheel while dragging.
Click to clear the highlight or press `Esc` while idle. Set `[preferences].copy_on_select = false`
to keep the highlight without sending a copy request. See [selection and copy](#selection-copy-and-the-documents)
for the keyboard commands and what they include.

In full screen, Page Up and Page Down read earlier messages behind a docked
tool approval, question or checkpoint. A wheel over the transcript also scrolls it.
The decision stays open. End returns to the latest messages outside a text field.
Inside a text field, use Page Down to reach the latest messages. New arrivals
are marked while you read earlier messages. Returning from full inspection
restores your reading position. Paging the transcript cannot satisfy an
inspection requirement or confirm a session grant.
The full inspection view keeps its own paging controls. Inline uses terminal scrollback.

A chat also starts from the bare-invocation **Home** (2.5.B): typing a message at a bare `relavium` on a TTY graduates the Home into a chat in the **same** process — bound to the built-in default chat agent (the zero-config first run) — and returns to a freshly-read Home when the chat ends (the chat's exit code `4` is consumed by the Home loop, never leaked). The in-Home chat is the same REPL described here; see [home.md](home.md) for the Home shell, its TTY gate, and the signal/exit-code lifecycle.

## Proposed restored transcript display — MVP-2

**Implemented and independently accepted on development — 2026-11-10.** The maintainer approved
[ADR-0123](../../decisions/0123-restored-transcripts-use-host-recorded-display-text.md)
and the [MVP-2 execution plan](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-2-preflight-and-execution-proposal--2026-11-09).
This section qualifies the earlier MVP-2 plan's literal display/model equality,
divider and permanent-store-ceiling wording. The historical heading remains for
stable inbound links. The complete implementation passed cumulative round 4 and
the separate resume security sitting at `cecb6191`; see the
[acceptance and checkpoint gates](../../roadmap/phases/phase-2.6-conversational-authoring.md#step-4-acceptance-2026-11-10).

### Sources and selection

Repaint the archive's historical user prompts and final assistant answers through
the existing shared structural history rules with the drop boundary ignored:
`completedSessionTurns(messages, false)` supplies complete exchanges. Include
compatible legacy prefixes and the shared projection's trailing legacy context
even when no later completed exchange exists; expose/reuse that projection support
instead of copying its state machine into the UI. Omit tool-call preambles, tool rows,
reasoning and crash remnants (a user message with structural rows and no terminal row); a retained interrupted turn is
shown, as described below. An explicit empty assistant final counts toward the restore budget.
With saved finish metadata a notice occupies its place. Without it the
entry stays empty. Never infer usage or cause. A warning after partial
text takes another display entry. See [recovery](#incomplete-answers-and-unconfirmed-usage). Preserve legacy bare-user prefix/trailing-context
identities wherever the existing reconstruction preserves them, without counting
them as additional completed turns. A final unanswered user still rolls back.

Model reconstruction is a different projection: `resumableSessionMessages`
honors the maximum drop boundary and removes empty assistant terminal text, but
keeps its user and completed-turn identity. Before the UI cap, selecting retained
whole exchanges and compatible legacy entries with the boundary-aware shared
projection, then omitting those empty assistant entries, must reproduce
reconstructed message identities/order. Never filter archive rows independently
at the boundary and leave an orphaned terminal. Include compatible
legacy context. Test this against actual `reconstructSessionState`; then test
the authored `none`/`window` request projection separately, before and after
adjacent-same-role folding. Neither archive selection nor visible strings are
required to equal the model's final request.

For every selected user entry, look up the host-recorded
[display metadata](../shared-core/database-schema.md#proposed-user-display-storage--mvp-2).
Display that sanitized text when present, including a recorded empty string.
Otherwise display `Earlier user message — compact display was not recorded.`
Explain once when this occurs: original user text remains in history and may
still enter model context; the screen does not reconstruct its earlier compact
form. Do not infer attachment presence or safe display from string syntax.
Assistant answers use sanitized stored final text and the markdown rendering
policy; restored answers carry no per-turn usage line.

The cap is 500 entries in full-screen and 200 inline, counting source entries,
legacy placeholders and restore notices/dividers. Form an ordered list of display
units: each completed exchange's user and terminal assistant entries are one
indivisible unit; each compatible legacy bare-user entry is a separate one-entry
unit. An arbitrarily long legacy prefix is not one indivisible group that can
prevent the latest complete exchange from appearing.

Choose the longest chronological suffix of whole units that fits after reserving
its actual restore notices/dividers. Compute required notice rows before admitting
the next older unit; never cut an exchange to fill the final slot. The first
restore notice reports the number of source entries omitted, counting each user
and assistant entry, including empty finals and legacy placeholders, but excluding
synthetic notices and tool rows. It says those entries remain in history and the
display cap does not change model context. With no omitted entries it reports
restoration without an elision claim. There is one initial restore notice in
either case, so changing the count never changes the reserved notice count.

This bounds the initial restored prefix only. Subsequent live entries append
under current behavior. A full-screen reseat carries its current view without
reapplying this cap; an inline reseat does not reprint earlier static entries.
Clear starts empty. A new process or explicit switch to another session constructs
a new bounded prefix. Wrap/layout caches are scoped to entries retained by that
view, not falsely described as a permanent 500/200-entry total ceiling. These are
entry-count limits, not byte limits or permission to silently clip a source entry.

### Saved-context dividers

Derive boundaries from the same ordered marker rows as actual reconstruction:
the maximum drop boundary is independent of the newest nonempty summary. Insert
a divider only before a nonempty displayed region, and reserve its entry first:

- **Archived history at/before the newest summary-producing boundary:** say
  `Archived history — compaction produced a saved summary.` Explain that a
  summary is lossy and need not include details or previously trimmed messages;
  never assert that every earlier visible message is represented in it.
- **History after that boundary but at/before a later trim boundary:** say
  `Later history removed by /trim — outside retained conversation text.` A prior
  saved summary may still survive; never claim trim erased it.
- **History past the maximum drop boundary:** say
  `Retained conversation text begins here.` With no markers this is the only
  region; archived text remains visible when it fits the display budget.

If no summary exists, entries at/before a trim boundary use
`Archived history removed by /trim.` If no retained entries are visible, report
that fact in a restore notice rather than placing a divider before nonexistent
text. Do not display a stored summary as an authored system instruction.

The region labels describe durable restoration, not the next model request.
Add a policy notice for `memory: none` (earlier conversation is excluded) or
`memory: window` (only its most recent permitted turns — an interrupted turn takes one slot — are selected;
earlier summaries are excluded). Under other policies a retained summary may
also enter the request as untrusted user context. The
[memory contract](../contracts/agent-yaml-spec.md#conversational-memory) remains
authoritative. Test plain restore, compact, trim, compact→trim, earlier trim→compact,
each memory policy, empty finals and long legacy prefixes against actual
`reconstructSessionState` plus the request projection; UI string equality alone
cannot prove that relationship.

### Failure, hatches and activation

A display lookup/validation fault refuses interactive restoration before host
activation, using a fixed safe diagnostic and retry/return action. Never replace
missing/unreadable metadata with canonical user content. Machine resume does not
read display metadata and keeps its existing behavior.

`/copy`, `/edit` and `/scrollback` use this same safe restored user representation
and assistant markdown source. They do not load older omitted entries or expanded
attachments behind the user's visible view. A hatch explains the same initial
elision instead of claiming to contain the complete archive. Input history is not
seeded from canonical restored messages. Selection, copy and the empty/failed
states work in both renderers with color off.

Plain and JSON session drivers explicitly supply their captured input line as
display text at submission (`processLine(line, line)`); they perform no `@`/`!`
expansion. The persister still has no default from canonical text. Verify that
a plain/JSON-created session later restores its recorded user display without
an absent-display placeholder, including literal frame-like prose.

Initial inline restoration prints the prefix once. Same-terminal reseat retains
the existing no-double-print rule. Repaint/picker selection is not an effect
disclosure acknowledgement: preserve the existing input-ready/render-acknowledged
activation and cleanup ordering before retiring any captured effect evidence.

### Finding a saved session

In Home (landing or idle chat), `/resume` opens the native searchable picker.
It starts in the current folder. Tab switches between this folder and all folders,
typing filters titles as a literal substring and PgUp/PgDn change bounded pages.
Arrows move between results and across page boundaries. Enter opens the selected
session. A short identifier helps distinguish similar results. All-folder rows
also identify the directory. Even with no recent chats here, open `/resume`
and press Tab to search other folders.
Esc/Ctrl+C returns without starting a session. Empty results retain the filter
and return affordance; a read error offers retry/return without exposing its cause.
Late or cancelled reads remain owned until settlement and cannot replace a newer
query. The picker reads six rows per page through the
[bounded discovery API](../shared-core/database-schema.md#bounded-session-discovery).

`relavium chat resume <sessionId>` is the canonical shell spelling; the existing
`chat-resume` alias uses the same executor. Omitting the ID opens the same picker
on an interactive terminal and refuses with exit 2 before history/key work
otherwise. Cancelling an omitted-ID picker exits 0. An explicit session ID restores the saved original workspace.
Both the shell picker and the picker in Home can list other folders for
inspection. Neither switches the current folder. Open the matching folder
to select that chat. Discovery columns never grant workspace authority.
When the list changes under a selection, check the new row before trying
again. On a terminal without key event types, a repeated Enter can extend
the wait. An intentional move or edit releases the hold. Selecting the already-open conversation is a no-op notice.

`relavium chat --continue` selects only the most recently updated session in the
canonical launch directory (stable ID tie-break), using a SQL limit of one.
No match is exit 2 with a start-chat remedy. It conflicts with `--agent` and chat
subcommands before runtime services start. Plain/JSON explicit-ID and continue
paths retain their existing streams and do not read presentation metadata.

After an interactive conversation with a completed durable turn ends, one line
on the restored primary terminal names `relavium`, `/resume` and the canonical
shell resume command. Clear/reseat retain the latest saved conversation when a
fresh replacement has no completed turn. Untrusted IDs that are not safe shell
arguments use the picker remedy. Plain/JSON and empty fresh conversations emit
no extra line.

### Chat names

After a greeting, **Untitled** stays in the header until the first usable
task. Relavium chooses a short subject locally, using up to 40 graphemes.
It can drop a request preamble, stop after a meaningful first clause or
pair a short launch instruction with its subject. Only an undecided
export seed can take that initial label. Existing seeds stay fixed. An
ellipsis added for a shortened label is separate from the name. The label
is provisional until the turn is saved. It excludes expanded files, skill
instructions, tool output and messages from other agents. A name you
choose takes precedence. [ADR-0243](../../decisions/0243-keep-chat-names-separate-from-workflow-identity.md)

- In an idle chat, use `/rename` or `/rename Review launch checklist`.
  To keep an existing draft in place press `Ctrl+X` then `r`. `Ctrl+X`
  then `q` still manages the visible waiting message.
- In [Resume](#finding-a-saved-session), including `relavium chat resume`,
  select the saved chat in its own folder. Use `Ctrl+R` or `Ctrl+X`
  → **Rename**. This works offline without opening the conversation.
  Elsewhere in the composer `Ctrl+R` still searches input history.
- Edit one line of 1–80 graphemes. The limits are 512 UTF-8 bytes and
  256 UTF-16 units, including a 256-unit limit on the search spelling.
  Internal spaces and punctuation count. Avoid terminal controls, menu
  separators such as ` · `, key hints and text that resembles a credential.
  Relavium hides rejected names in the editor. Enter alone writes nothing.
  Press `Tab`, check the entire proposed name, then press a fresh `Enter`
  on **Save name**. **Keep this name** makes an unchanged automatic label
  yours. `Esc` cancels. If another writer changed the name, reload and
  compare your draft before saving again. If the database is busy,
  the draft stays available for another review.
- Paste the name into the filter to find it again. Search treats `%`,
  `_` and backslash literally. When a row leaves the results the filter
  stays. Use the arrows to select again. A page can check up to 5,000 candidate
  titles and probe once for more. If that cannot produce a reliable page,
  narrow the filter. The CLI withholds partial results.

With [automatic chat titles](settings.md#automatic-chat-titles) enabled
when you start a new chat, the CLI can send up to 2 KiB of the first
eligible saved task and a fixed naming instruction to the reviewed local
model. It skips greetings, interruptions and attachment-only input. It
tries once on an idle host. A draft, an attachment or a pending file
read blocks the attempt even when a queued message just finished.
Typing, switching chats or opening the name editor cancels that
opportunity. You keep the local name if it fails.

In live `/rename`, Ctrl+G opens **Suggest from recent messages** even
with automatic naming off. Review the exact text and destination.
If the full review cannot fit at 80×24, the editor keeps your draft
and explains how to name the chat locally. No excerpt is sent.
A fresh Ctrl+Y authorizes one request using up to three eligible messages
from the current live connection, 2 KiB in total. **Use suggestion** puts
the result into the field. Save separately to make it yours. Esc keeps
your draft. Resizing during the request review returns to editing.
A request stopped at a limit has no title charge. A sent request can
count even when the response was unusable. The saved-chat picker always
edits locally.

`/cost` includes both purposes in total usage.
The title check adds settled title input and output to saved chat tokens,
including discarded suggestions. At or above a chat token limit the CLI
skips further title requests. A request can cross the limit. This extra
check leaves the ordinary turn's token check unchanged.

Older labels may have been cut before masking. When their origin cannot
be verified they stay hidden, even in search. You can still give the chat
a fresh name. This does not erase earlier plaintext, files or exports.

**Review export** in Actions shows the destination and whether the file
already exists. Review the sensitive transcript and scaffold warning
before agreeing. Renaming keeps the [workflow identity](../contracts/agent-session-spec.md#export-to-workflow)
unchanged. If the old filename could expose unverified text, or the
project has conflicting exports, Relavium refuses a project write.
The catalog must have room for the workflow and its ownership marker
must remain readable on the next export. An incomplete catalog scan or
an oversized scaffold stops the project write. Review existing files
privately. An explicit [shell export](commands.md#relavium-chat-export)
to a safe, separate destination still requires the same care with its contents.

`/rename` in a plain or JSON conversation reports that an interactive
terminal is needed. A prompt passed explicitly with `-p` or `--print` is
literal model input. Use `/skills rename` to select a skill of that name.

## Filesystem authority and resume

A fresh session persists its canonical absolute working directory. Invocation grants and its immutable host-owned filesystem policy are process-local and never persisted. `/clear` and model reseat reuse that same policy only within the same process and canonical workspace; alias retargeting or root identity changes revoke access rather than silently authorizing replacement directories. Approval caches still reset as described below.

A live chat keeps the directory spelling used to find the project's preferences across a model switch, a tool refresh, recovery and `/clear`. It verifies the original filesystem binding before using that path. A separate resume binds the saved workspace when the chat opens. Home and standalone chat verify that directory again before reading the budget or publishing a Settings change. With no chat open, Home checks its own launch directory for both edits and restores. If a different directory takes its place, the next message pauses and a pending change cannot be saved. Chat setup refuses unresolved project configuration links so a worker cannot start with a missing budget. Repair the link and try again.

Chat admission refuses a workspace whose lexical or canonical policy view is a credential/secret-store directory before creating a session. This prevents canonical persistence from erasing a known workspace-floor denial. Ordinary benign workspace aliases remain supported. Lexical grant/selector provenance belongs to the current invocation; historical alias spellings are not stored or reconstructed, and this check does not repair an already-canonical legacy row's lost provenance.

Resume requires fresh [invocation grants](commands.md#global-options). It may open/read existing history to recover the original canonical absolute workspace, then discovers **current** project/workspace TOML there and validates [root selectors](../contracts/config-spec.md#chat-filesystem-root-selectors) before creating or advancing a session/turn, constructing providers, accessing keys or connecting MCP. Historical TOML is not persisted. The current `--config` remains the global preference override. Launch cwd and `--cwd` cannot replace the saved workspace. Missing, relative or ambiguous legacy workspace aliases refuse.

The [tool filesystem contract](../shared-core/built-in-tools.md#filesystem-permission-tiers) owns the scope, confidentiality and protected-write floors, including the exact host-issued scratch prerequisite. Ordinary chats have no production scratch allocation.

## Agent and model selection

> **MVP-2 step 2 accepted on development:** the keychain/`RELAVIUM_*` descriptions
> below state current MVP-A4 behavior. Step 2 extends usable-source/default-model
> selection with the
> [eligible standard-variable contract](../contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2).
> A TTY's unapproved standard source is pending consent, not usable; plain/JSON
> callers use eligible sources directly. Custom endpoints stay excluded. Do not
> treat an ambient variable alone as authority to build an interactive provider.

A session **binds one agent for its whole lifetime** — there is no mid-session *agent* switching ([agent-session-spec.md](../contracts/agent-session-spec.md#what-a-session-is-and-is-not)). The **model** is switchable: **`/models`** performs a host-side **[reseat](#model-reseat-models)**, which starts a **new `AgentSession` instance** bound to the chosen model (2.5.G, [ADR-0059](../../decisions/0059-cli-mid-session-model-reseat.md)) — each instance still has exactly one model.

In Home's `/agents`, the rightmost column shows whether each definition
is ready or invalid. Highlight a file to see its location, provider,
model, declared effort and tool count, or the reason it could not load.
In a chat, `/agent` shows the current model and effort. **Coordination
in this chat** lists which workers the agent can start, whether workers
can relay questions and which workflow tools the current mode offers.
**Tools and instructions** shows the session's tool access and the
start of its system prompt.

- `--agent <ref>` names the `.agent.yaml` (path or `.relavium/` id). If omitted, the chat-mode default applies.
- the model and `fallback_chain` come from that agent, exactly as a workflow `agent` node resolves them; the same fallback chain a workflow uses applies to a chat turn.
- For fresh chats without an authored selection, follow the [model selection order](../shared-core/provider-and-model-resolution.md#selection-order). The [configuration reference](../contracts/config-spec.md) defines the `[chat]` defaults for model, filesystem scope, command allowlist and conversation limits.
- Without an authored selection, chat uses the **built-in default agent** with the selected model, file tools, `run_command` and `ask_user` where a card can be answered. [Chat modes](#chat-modes--per-tool-approval-25e-adr-0057) govern commands. In Auto a command runs unless a hard stop applies. Eligible interactive chats also offer [Web research](#interactive-web-access) on demand.
- **Key-aware starter.** In the absence of an explicit selection or a saved default, the default agent's provider is the first of `anthropic`, `openai`, `gemini`, `deepseek` that has a key (keychain or `RELAVIUM_<PROVIDER>_API_KEY`). Every provider gets its **starter model** from the one starter table the first-run setup also uses (`KNOWN_PROVIDERS[id].starterModel`, [ADR-0146](../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) §6: Anthropic is `claude-haiku-5-5`), so a first chat starts on the model a first setup would choose, and a user with only an OpenAI key reaches a working chat. A `default_provider` set without a `default_model` is ignored, as [config-spec.md](../contracts/config-spec.md) resolves it. The check is a yes/no question to the key resolver and never reads a key into the session; one session build asks it at most once per provider.
- **a provider with no key is caught before anything is sent (MVP-A4).** Session construction normally checks the primary key before MCP consent or startup. When the official API cannot accept a tool request, the eligible provider depends on the actual grant after host wiring and MCP discovery. In that case preflight defers the check until the grant is known. The message is the one `provider set-key` documents: ``no API key for provider '<id>' — store one with `relavium provider set-key <id>` or set RELAVIUM_<ID>_API_KEY.`` What happens next depends on the surface:
  - `chat`, `agent run` and a non-interactive `chat-resume` refuse with exit `2`. `agent run --fixture` is the exception: it replays a cassette with no key, so it never refuses.
  - An **interactive** `chat resume` can still open when the saved provider lacks a key. After deferring setup, switch models with `/models` or supply the missing key in another terminal. The guard checks again before a send and leaves blocked messages out of history. An unavailable saved deployment has a separate recovery path. Review the connection and explicitly select an available deployment before sending.
  - The Home shows the message as a banner and stays open.
  - A `/models` reseat or a `/clear` whose new session cannot be built ends the `chat` REPL with the reason and the `chat-resume` command. The in-Home chat keeps the conversation instead, with a fixed note.

  Without this the first turn failed inside the fallback chain, which deliberately replaces a credential error with a fixed `credential resolution failed` so a host message cannot leak a secret. Fresh sessions, Home and resume use the first eligible credential target. A text-only request still uses the primary. If the primary cannot accept the tools, a compatible authorized fallback can take its place. When no candidate qualifies, the chain reports the protocol refusal without requesting a key. Mode-dependent or MCP-only grants can change on each turn. The chain checks their final advertisement and obtains a credential only for an eligible attempt. A failed authentication ends the chain.

### Model reseat (`/models`)

`/models` opens the interactive [model picker](provider-and-model-management.md#model-picker-and-preferences).
Opening it leaves the current selection and preferences intact. In plain or
`--json` chat the command prints a hint and leaves the session unchanged.

Choose **This chat** to apply a model change to the current conversation.
If a connection has recovered or its tool support has changed, select it
again to reconnect. The host saves the new binding before reporting success.
Choices for **New chats**, **This project** or **Next chat only**, where
offered, affect future chats.

A reseat is a **host-side** move — the engine is unchanged. It reconstructs the conversation and resumes a **new `AgentSession`** instance on the chosen model; the **session id and its `history.db` row continue unbroken** ([ADR-0059](../../decisions/0059-cli-mid-session-model-reseat.md)). Two different things are called "the transcript", and a reseat treats them differently:

- the **model-facing** transcript is reconstructed from surviving persisted conversation text **plus bounded, content-free receipts** of earlier completed turns' recorded tool calls — a built-in tool's name (every other name is the fixed label `other_tool`) and its recorded outcome, rebuilt from the content-free structure already persisted — **and, for the question tool alone, what the person was asked and how they answered** ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md): a bounded, quoted note under that call's receipt, so a resumed or reseated session grounds on it like a live one) ([ADR-0128](../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md); the [session contract](../contracts/agent-session-spec.md#content-free-action-receipts--adr-0128) owns the grammar and bounds). Prior model-issued tool **arguments and results**, including file contents returned only through those tools, are excluded. User-injected `@` file content and `!` shell text remain user text, subject to the existing history boundaries and authored memory projection. A one-line notice discloses exactly this on every switch: arguments and results are not carried, content-free records of tool names and outcomes are (and, for the question tool, what you were asked and how you answered — the new model, possibly another provider, receives it), and text you sent is. Carrying tool history *content* into context remains deferred under [ADR-0095 §2](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) and [CR-70](../../roadmap/phases/phase-2.6.5-core-reliability-remediation.md), rather than waiting for a new persister/schema.
- The **on-screen transcript** stays in the full-screen view. Inline leaves earlier rows in the terminal's scrollback and starts a new [view for copy and search](#selection-copy-and-the-documents). `/clear` starts a new conversation in either renderer.

The switch notice identifies the old and new models or says `Model connection updated for <model>`
when you reconnect. It reports the effective mode, effort and cleared session approvals.
Check these settings before sending the next message.

The **cumulative cost** carries forward from the session row. The **turn count** is *re-derived* from the surviving reconstructed transcript, so a reseat after a `/compact` or `/trim` — or after an errored turn the engine did not retain (a retained interrupted turn is persisted and counted, ADR-0119) — resumes at a **lower** count than the pre-switch session. The hard turn cap is measured against the reconstruction, not the session's lifetime total.

What a reseat does **not** carry:

- the original agent's **`fallback_chain`**. The new instance builds the default chain for the chosen model, exactly as a fresh session on that model would.
- the chat **mode** — the new instance starts in the **currently configured starting mode**, resolved exactly as a fresh session resolves it (`auto` still needs the revocable startup-auto authority, and a repository config layer can never supply `auto` or `accept-edits`), not in the mode the old instance had ([ADR-0059](../../decisions/0059-cli-mid-session-model-reseat.md), amended 2026-11-11). [`/clear`](#the-multi-turn-loop) does the same.
- the per-tool **approval once/always cache** — it is instance-scoped, so previously-approved tools **re-prompt** on the new model ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md); a new model is a new trust context).
- a live **`/effort` override** — a stale tier from the old model is never carried; the new instance takes the tier picked in the reseat's effort sub-step, or none.

On a switch, the chosen effort tier takes effect on the first turn.
Changing only the current model's tier applies a live session override
like [`/effort`](#the-multi-turn-loop). Leaving an implicit provider
default unchanged preserves it.

For each assistant message, the persister looks up the last billed model of
the turn in the active catalog under the known provider. When a provider
is missing it can use a unique match in the session's primary and fallback
bindings. Ambiguous, uncataloged and unbilled cases leave `modelId` null.
User messages carry no model ID.

[`/cost`](#the-multi-turn-loop) uses separate spending records. A turn
can bill multiple models, for instance after a tool loop fails over.
A missing rate or missing final usage can leave the actual charge
unknown. See [usage and account outcomes](../shared-core/provider-and-model-resolution.md#usage-and-account-outcomes)
for the distinction between reported spend and provider charges.

A local spending check can stop a chat at its USD budget or at a
connection's native credit limit. Check the limit named in the message.
For price changes and request limits, review the selected connection in
`/models`. If a charge remains unconfirmed, compare `/cost` with the
provider account before sending again. Check any earlier tool effects too.

## Inspect a partial group

If a reply requests too many tool calls, check the requested and allowed
counts when present. No call in that reply started. Check Activity and
the [worker results](../contracts/delegation-io.md#one-read-per-assignment)
for earlier replies before asking for the missing work. On resume the
marker preserves the refusal. It grants no permission to retry.

If the assistant stopped after the first group, automatic worker
updates cannot start the rest. In Activity count distinct worker IDs,
then check which assignments completed. A worker seen in both status
and a notification still counts once. A directory listing cut short
counts as a tool call but leaves a single-read assignment incomplete.
If you want the missing work, request only those positions and choose
smaller targets for incomplete reads.

The worker inspector separates requested effort and token limits from
the terminal stop reason and the adapter's recorded effort and output
cap. Missing observations stay unknown. An omitted setting does not
confirm a provider default. A request is no proof of provider behavior. A pending
review shows the reader position and the last observed phase. Inspect an
attempt for elapsed milliseconds from the local review start. Up to 48
transitions per attempt stay in memory. Invocation is a client observation.
A sum of durations across concurrent readers is not elapsed time. Stopping
can take time while readers return and usage settles. Inspect the pending
work before closing or starting a replacement.

## The multi-turn loop

Between turns both chat hosts offer [`/settings`](settings.md) for operator preferences and effective limits.

Each prompt you type is one user turn; the assistant turn that follows may include tool-call round-trips before it completes, then control returns to the prompt:

1. you type a message → it is appended as a `user` [`SessionMessage`](../contracts/agent-session-spec.md#session-messages);
2. the `AgentRunner` streams the assistant turn (tokens, tool calls, tool results);
3. the assistant's final **text** is appended — within-turn tool call/result pairs are not carried into later turns ([ADR-0095](../../decisions/0095-what-an-agent-session-remembers-across-turns.md) §2); the turn's content-free **receipts** (tool names and recorded outcomes, never arguments or results) are kept with it and shown to the model on later requests ([ADR-0128](../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md)); the prompt returns for your next turn.

Messages are **append-only** and persisted per turn; the loop is the same code path a workflow `agent` node uses — the difference is the entry point and lifetime, not the execution.

The model request includes the [workspace environment and turn observation](../contracts/agent-session-spec.md#the-environment-block).
They live in the request, outside the saved messages, and are omitted for agents with `memory: none`. The observation and workspace
block stay outside the summarizer's input when the chat compacts. On first use the CLI points to `/cost`, which shows the workspace
block's estimated share of the last provider request and cache reads and writes from recorded usage across the session. The
report shows the five-minute lifetime when the current request uses explicit caching and the operator selected one hour.
See [prompt-cache preferences](../contracts/config-spec.md#preferences-additions) and [ADR-0150](../../decisions/0150-prompt-caching-is-a-seam-hint-with-measured-accounting.md).

A small, **alias-free**, curated set of slash commands drives the REPL itself (not the agent) — the in-REPL surface of the command system ([ADR-0056](../../decisions/0056-cli-in-app-slash-command-system-and-manifest.md), 2.5.C; the curated REPL set is `apps/cli/src/commands/repl-commands.ts`, distinct from the shell command surface). The `/help` list, the unknown-slash hint, and the `/` palette all derive from that one registry, so they cannot disagree. A slash command never spawns a shell subcommand. Under [ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) every routine task gets an in-TUI form that re-hosts the same core as its subcommand, milestone by milestone; until a task has one, it is reached through its subcommand.

| Command | Effect |
| --- | --- |
| [`/update`](commands.md#relavium-update) | Between turns in either interactive chat, open local CLI update status, request a check or review a release. `/settings updates` opens the same controls. |
| `/help` | Browse commands, examples and keyboard actions for this surface. An interactive chat opens a report with scrolling and copy. Plain and JSON drivers emit a notice. Use `/` at an idle prompt to find a command and see whether it can act here. |
| `/exit` | End the chat. A Home chat returns to Home. A stand-alone chat returns to the shell with exit code 4. Review unsent work before leaving. |
| `/cancel` | End the session **terminally** (aborting any in-flight turn). **Ctrl+C** reaches it only as the *second* press inside the arming window ([the interrupt keymap](#the-interrupt-keymap--mvp-4-adr-0115) below), so one stray press never ends a session. The session is **persisted and resumable** via `relavium chat resume <sessionId>` (2.N). Exits with code 4. For a mid-turn abort that KEEPS the session alive, press **Esc** (2.5.E, below) or the first **Ctrl+C** — that is distinct from `/cancel`. |
| `/export` | Export the session-so-far to a `.relavium.yaml` scaffold (same ADR-0026 contract as `relavium chat export`). Writes the file where workflows live — `<project>/.relavium/workflows/<id>.relavium.yaml`, where `<project>/.relavium/` is the nearest actual project directory found walking up from the working directory (global `~/.relavium/` and its aliases are excluded by the [project-location contract](commands.md#relavium-init)), or `<cwd>/.relavium/workflows/` when there is no project — with a slug from the [stable export seed](../contracts/agent-session-spec.md#export-to-workflow) as the id (written into the file as `workflow.id`) (MVP-A3). **On the interactive chat and the Home's chat it opens a confirmation popup first** ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3, §6, §10; MVP-11 unit 6): the question `Write this chat to a workflow file in the project?`, the file (project-relative), whether it is a new file or this session's own earlier export rewritten in place, and the review notice's sentence; **only `Ctrl+Y` writes** (through the popup host's chord guard), while `[Ctrl+N] Write nothing` and `Esc` write nothing; a persistent Done step then names the file written, or says that nothing was and why (`Enter` or `Esc` closes it). A turn in flight when `Ctrl+Y` arrives, or a target that moved since the popup drew it, writes nothing and says so. **Nothing goes into the transcript or a notice.** On the plain driver it writes at once and prints the path and the command that runs it (``run it with `relavium run <id>` ``) on stderr. Under `--json` no path line or run hint is printed: the path is the `session:exported` event's `workflowPath`. A refusal (`export failed: …`) on the plain and `--json` drivers goes to stderr. It never overwrites another workflow: the id is the first of `<slug>`, `<slug>-2`, … that no catalog file or `workflow.id` already holds. The one file it rewrites is the session's own earlier export, recognized from the file itself — a regular file, never a link, at one of those names whose `metadata.relaviumExport` names this session — so a later `/export` of the same session updates it in place, atomically, across a `/models` reseat, a `chat-resume` or a Home reopen, while a workflow put where an old export used to be is left alone. The rewrite re-checks the file just before it replaces it, comparing both stat and bytes. A changed target requires a fresh interactive preview. Only the plain path can try another candidate automatically. New files are staged, flushed and published exclusively by hard link. Both paths recheck placement. A swap between the last check and replacement remains possible. Under `--json` it emits a `session:exported` event on the stream. It does **not** mark the session row `exported` (a later turn's persist would clobber that) — use `relavium chat export` for the durable provenance mark. **Live (2.P / 2.Q).** |
| `/permissions` | Open the [access overview](command-permissions.md). In a chat select Commands and tools to inspect or withdraw session approvals. Recent decisions shows history. The project controls include Web access and MCP. Home has no live session grants. |
| `/agent` | Show the **agent this chat is bound to**, read-only ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §3): its id and name (and that it is the built-in chat agent, when it is), the **provider and model the session runs on now** (a `/models` reseat builds a new session, so it shows the new pair), the temperature, the **session's current reasoning effort** (the tier the footer shows, which `/effort` and the `/models` effort step change on the session and never in the definition; where the definition declares another the row adds `(declared: …)`, as in `high (declared: medium)`, and `not set` means no tier), the tool grant as the definition declares it and the first 240 characters of the system prompt (scrubbed whole before the cut, as the `/agents` page does). **Two facts come from the host, not from the definition.** A declared tool this chat's host does not wire (the model is never offered it: a question tool where no one can answer a card, a delegate wired nowhere) is **marked `(not available in this chat)` after its name**, and the list then leads with how many are offered (`7 of 9 offered: read_file, …`); a grant the host wires whole shows no mark and no count, and the grant itself is never changed, only marked. In the popup the list wraps between names and nothing is left out; the plain chat's notice, which must fit its lines, cuts *offered* names (one `…` for each run) before it leaves out a mark, and never splits a name from its mark over two lines. The marks combine current host wiring with the ordinary turn filter for this mode. For example, Plan hides authored search and HTTP, writes and commands. Auto hides authored HTTP. Runtime Web tools appear separately. The Exa label points to `/permissions` for route management. A tool listed here still needs live authorization when called. A **`File` row** (after the name) gives the label of the file the agent was read from, **relative to the working directory and never absolute**, cut from the front when it is long so the file's name stays; it is shown for a chat started with `relavium chat --agent <ref>` or from the Home's `c` on an agent's page, and not for the built-in agent, a resumed session, or a chat after `/clear` or a `/models` reseat, which hold the definition and not the file. Nothing else of the definition is shown: no absolute path, no full prompt, no key. An interactive chat (standalone or in the Home) opens it as a **report popup** ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1, §10; MVP-11 unit 4, which replaced the docked sheet; unit 8 removed the sheet's slot): one scrollable page with one field to a row, nothing cut (a long tool list or prompt head wraps where the sheet cut with `…`), `[c]` copies the page, `Esc` or `Ctrl+C` closes it, and every other key and a paste are dropped; below 80×24 a note replaces it. The view is made afresh each time the popup opens. A plain, `--json` or one-shot chat has no popup and prints the same fields as a notice on stderr, never on the `--json` stream. It takes no argument and reads and writes nothing. |
| `/workflows` | List the project's discovered workflows + agents (the disk catalog) (**2.5.C S4**): on an interactive chat as a scrollable **report popup** (an invalid entry is flagged and never dropped; `[c]` copies, `Esc` closes; [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §10), on a plain, `--json` or one-shot chat as a **notice**. A project-less cwd is reported, not an error. This is the chat's own command: the bare Home's `/workflows` is the [catalogue popup](home.md#workflows-the-workflows-popup-mvp-11-unit-8-2026-11-27) with a detail step. |
| `/context` | Review [workspace sources](instruction-files.md#12-context-the-status-segment-the-doctor-init) and local Undo history. Select a row and press Enter for details. Press `r` to reload guidance or `t` to withdraw an approval where available. |
| `/spawn <agent> <task>` | [Review a catalog worker](#start-or-steer-a-worker) in the current chat. |
| `/tell <worker> <message>` | Review an addressed follow-up for a direct worker. Find its full ID in `/activity`. |
| `/cost` | Show the session's spend as a **report popup** on an interactive chat (a **notice** on a plain, `--json` or one-shot chat) — the total, then a **per-model breakdown** (**2.5.C S4**; the breakdown is **2.6.C**, [ADR-0070](../../decisions/0070-durable-per-model-session-cost-attribution.md)). Read from `history.db`, not from memory, so a **resumed** session shows the whole session's models and not just this process's. A `$0` row with real tokens is flagged *price unknown* — an unpriced model is not a free one. A model carrying a **conservative budget commitment** ([ADR-0074](../../decisions/0074-durable-conservative-budget-commitments.md) §1/§4 — money a provider may already have billed for an attempt that returned no trustworthy usage) shows it as *estimated, possibly billed*, **excluded from recorded spend**; a commitment made before any completed call on that model reads `(no completed call)` rather than claiming `0 calls`. That is what explains a `$0.0000` session whose next turn the cap refuses. The interactive report groups the total, input and output, cache use, models, workers, context and budgets. The Workers section numbers each branch and shows up to 200 visible workers with their direct contributions, including cache tokens. A position such as `1.2` means the second visible child of worker 1 in this report. Match the worker reference in Activity. These amounts are already in the chat total. An older charge can lack a [worker association](../shared-core/database-schema.md#child-attribution). Chat and worker limits share a single line when all four are off and strict pricing is disabled. Press `c` to copy the report. In the popup `[r]` is offered only while a releasable estimate is held and goes to a confirmation line answered by `Ctrl+Y` (a typed `/cost --release` opens on that line); a persistent step then names what was released. Chat-only. |
| `/cost --receipts` | Review the conversation's open USD receipts, also available with `[v]` in the cost popup. Compare the UTC time, provider, route, model and amount with the original account's billing history. Each local reference identifies a record in this conversation. A pending dispatch or unknown outcome shows the reserved estimate. A measured receipt awaiting session accounting shows the charge. Contact the provider when the records disagree. This report is read-only and sends no request. `/cost --release` cannot remove these holds or authorize a retry. See [ADR-0104](../../decisions/0104-unknown-provider-usage-is-durable-cost-uncertainty.md). |
| `/mode [name]` | Switch the chat **mode** — `ask` / `plan` / `accept-edits` / `auto` (**2.5.E**, below); bare interactive `/mode` opens the [mode popup](#the-mode-popup-mvp-11-unit-8-2026-11-27): one list, where `Enter` uses a mode in this chat and `[s]` saves it as the startup default. In idle Home it configures startup only ([home.md](home.md#mode-on-the-bare-home-mvp-11-unit-8-2026-11-27)). `Shift+Tab` cycles current modes without saving. |
| `/thinking` | Show / hide the collapsible **reasoning ("thinking") panel** (**2.5.H**; also `Ctrl+T`). A pure UI-view toggle (no session/engine effect); the panel is only rendered while the model is actually streaming reasoning. Default collapsed. Chat-only. |
| `/doctor` | Run a setup health check (**2.5.C S5**). On an interactive chat or the bare Home it is a **report popup** ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §8): a heading with the dominant outcome and one row per check (a glyph, a name, a status word and a short detail); a plain or `--json` chat prints the same checks as a text **notice**. The quick tier checks keychain reachability, configuration, tool capabilities and [provider availability](provider-and-model-management.md#quick-connection-checks). It displays no key and sends no model request. `↑/↓` select a row, `Enter` shows its detail and what to do, `[r]` runs the fast checks again, `[c]` copies, `Esc` closes. The **deep** tier is `[d]` (or a typed `/doctor --deep`, which opens the consent line directly): it offers potentially paid text checks and shows the live session's MCP status (the bound agent's connected servers, skipped tools and the built-in chat's last observed attachment status). The noninteractive report skips generation. The interactive **consent line** names each origin, model, protocol and bound and is answered only by `Ctrl+Y`, after the line was drawn and measured; `Esc` aborts a run in flight. The `--deep` MCP tier is **read-only** — it reports the already-connected session, never a fresh connect/spawn (a security-review decision). Available in **both** the chat and the bare Home (pre-chat diagnostics; the Home's popup offers the deep tier as well). |
| `/compact` | **Model-summarise** the conversation so far to reclaim context — an LLM call ([ADR-0062](../../decisions/0062-context-compaction-and-cli-history-commands.md), **2.5.F**; see § Context compaction below). Reports context-token estimates, known summary-token observations (qualified when incomplete), and a summary preview as a **notice**. Acknowledged summariser money remains in the session's qualified totals and `/cost`. Checks the bound agent's [memory policy](../contracts/agent-yaml-spec.md#conversational-memory) before showing progress; a policy refusal names why without starting a call. Effect `write` (spends tokens). Chat-only. |
| `/trim [n]` | **Deterministically** drop older messages down to the last `n` (default `[chat].max_messages`), **no LLM call** (ADR-0062, 2.5.F); keep a user boundary even if that retains an extra message. Checks the [memory policy](../contracts/agent-yaml-spec.md#conversational-memory) before missing/invalid-bound notices. When permitted, a bare `/trim` with no config bound prints an actionable notice; a bound larger than the history is a reported no-op. Chat-only. |
| `/models` | Open the interactive [model picker](provider-and-model-management.md#model-picker-and-preferences). Apply a [model switch](#model-reseat-models) to this chat or choose the available scope for future chats. |
| `/mcp` | View local MCP servers and discovery status. |
| `/effort [tier]` | Set the **reasoning-effort** tier — `off` / `low` / `medium` / `high` / `max` ([ADR-0066](../../decisions/0066-normalized-reasoning-effort-control.md)); bare `/effort` shows the current tier + the options. A **per-turn session override** on the live session — **no reseat** (unlike `/models`), and it does **not** survive one. Always available in a chat: on a model with no controllable reasoning tier the command says so and the tier is stored but **inert** (gated off at send) — it is the picker's effort sub-step and the footer indicator that are capability-gated, not this command. Chat-only. |
| `/details` | Inspect [tool calls](#selection-copy-and-the-documents) in interactive chat. Press `t` on a group to expand or collapse it. `Enter` opens an available preview. Inspection never runs a tool or requests a model answer. Plain and JSON chat show a hint. |
| `/scrollback` | Print [the current view](#selection-copy-and-the-documents) in the primary terminal buffer for search, selection and copy. Press Enter to return. |
| `/edit` | Read the current view in your configured editor. With no editor set, open the [searchable transcript](#selection-copy-and-the-documents) in chat. |
| `/edit --here` | Search the current view inside chat even when you have configured an editor. |
| `/copy` | Send the current view's unwrapped text to the terminal using OSC 52. Paste to check the result. |
| `/copy-last` | Send the latest nonempty assistant text in this view, including Markdown and line breaks. A tool-only turn can leave earlier commentary as the latest text. With no answer, the command reports `No assistant answer in this view.` and leaves the clipboard alone. |
| `/rename [name]` | [Review a local name](#chat-names) for this idle conversation. The text after the command prefills the editor. |
| `/clear` | Start a fresh chat after one [departure review](../../decisions/0248-confirm-a-fresh-chat-once-at-the-point-of-departure.md). Keep the bound agent grant, resolve the configured starting mode and start new turn, usage and cost totals. Saved messages and totals remain with the previous chat in history. Use `/resume` on Home to find it. Unavailable on the bare Home and in plain and JSON streams. |

An unrecognized `/…` command — or an **undeclared argument** on a known one (`/exit now`) — prints a one-line, secret-free notice and the prompt returns. A command may accept flags (`/doctor --deep`) or a single positional value (`/mode plan`); the `/` palette runs the bare form, so a flag/value is opt-in by typing it. The idle footer surfaces `/ for commands` at an empty prompt (2.5.C S6). In a TTY, **Ctrl+C** is the interrupt keymap's, not `/cancel`'s: the `ink` REPL runs in raw mode, so the kernel does not raise SIGINT and the REPL handles the key itself — the first press interrupts, clears or arms, and only a second press inside the arming window ends the session ([the interrupt keymap](#the-interrupt-keymap--mvp-4-adr-0115)).

### Incomplete answers and unconfirmed usage

A length stop can leave a plausible but unfinished answer. A tool can
finish without a final reply. Interactive chat retains the warning on
resume when the saved turn includes a finish reason. A blank answer
does not establish a cause. Check `/activity` for returned work and
`/details` for effects. Check `/cost` before continuing. Automatic
worker delivery pauses on an incomplete reply. A fresh successful
user turn with reply text can resume it.

You can ask “Give only the missing rows from available evidence,
without tools.” This is a new paid request. A prompt cannot enforce
permissions. Review the active tools and sharing scope first. If
evidence is missing, review a separate read of just the affected
source. Keep any independent check outstanding until it returns.

In Settings, turn on **Stop on unknown usage** for subsequent chats.
The global file offers the same control.
Set `stop_on_unknown_usage = true` in global `[preferences]` before
opening chat to stop further model starts when usage is uncertain
([ADR-0298](../../decisions/0298-stop-chat-spending-on-unknown-usage.md)).
Already dispatched calls can settle. Inspect `/cost --receipts` and
the provider account. Reopening checks saved usage again, including
unsettled invocations. An estimate release cannot confirm usage.
The default is off. Standalone workflows have separate accounting.
An earlier CLI can reject even a saved `false`. Follow
[compatibility and rollback](commands.md#compatibility-and-rollback)
before changing builds.

### Start or steer a worker

Open a conversation in Home or interactive `relavium chat`. With the
parent idle, type `/spawn reader Compare the release notes`. Replace
`reader` with an agent ID from `/workflows`. The palette can also open a
field for the ID and request. Enter a single line with a task of up to
1,000 UTF-16 code units. Remove attachments first. File mentions stay
literal. A worker may read a file through its own approved tools.

Check the recipient, routes, tool ceiling, limits and full task.
The assignment and result can reach the parent model. Worker calls
and another parent turn may cost money. Activity and the conversation
can retain approved excerpts. Use Ctrl+Y once the whole review is
visible and unlocked. Ctrl+N or Esc cancels. A changed catalog,
connection or permission requires another review. Use a shorter
request or a taller terminal if the card cannot fit. The command itself
stays out of input recall and the parent transcript.

For a direct worker, use `/tell work-… Check the last row`, replacing
`work-…` with its exact live ID. Check the assignment revision and
retained context. A running worker can receive one reviewed message
at its next turn boundary. It expires five minutes after entering
the queue. Check `/activity` to distinguish a queued instruction from
one sent. Stop the worker there to cancel pending work. Use the
question card for an answer. Follow the existing continuation review
for a one-assignment grant. A historical entry cannot receive messages.
Both commands require the corresponding
[delegation permission](../contracts/delegation-io.md#operator-requests).

## The transcript grid (MVP-11 unit 9, 2026-11-27)

([ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md#6-the-speaker-marker) §6, [ADR-0146](../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) §4; the plan is [MVP-11 §4.8](../../roadmap/phases/mvp-11.md#48-the-chat).) The interactive chat, the stand-alone one and the one the Home hosts, draws on **the grid the Home's landing uses**: a **margin** on the left that belongs to the host, and a **content column** that holds every word a person or a model wrote ([glossary](../../glossary.md#core-concepts): *Margin*, *Content column*, *Speaker marker*, *Grid*). Both renderers use it. The plain (non-TTY) driver and `--json` have no grid.

When a routine live reply has no recorded tool calls, its on-screen
summary starts with **0 tools**. The transcript document keeps **No tool calls**.
Use `/details` to inspect observed calls and
`/activity` for delegated results. A model's description alone cannot
confirm a file change or a worker launch. A restored reply without live
turn evidence carries no such indicator. If the terminal record contains
denials missing from the live list, the summary shows the total number of
denied calls for that turn. This count comes from tool results.

When the local route rejects an oversized request before dispatch, the
chat explains how to shorten it or review the limits. This applies to
the last attempt. Earlier attempts may have reached a provider and tools
may already have run. A new write still follows the current
approval mode.

### The margin and the content column

| Terminal columns | Margin | Content column | Message and reply width |
| --- | --- | --- | --- |
| 80 | 6 | 68 | 68 |
| 99 | 6 | 87 | 84 |
| 100 | 8 | 84 | 84 |
| 112 | 8 | 96 | 84 |
| 200 | 8 | 96 | 84 |

The content column starts under the Home wordmark. Its width is `min(96, columns − 2 × margin)`.
Your sent messages and the agent's replies wrap at **84 cells** or the available width,
whichever is smaller. On a wide terminal, the prompt, tool rows and notices can use the
full content column. See [ADR-0220](../../decisions/0220-use-shared-terminal-roles-and-a-readable-content-grid.md).

Below 28 columns the grid first narrows the margin to keep sixteen columns available for text. Each margin takes `floor((columns − 16) / 2)` columns, with a minimum of zero. A full-screen mark needs room in the margin. The `›` and `>` marks fit from 22 columns, `note` fits from 26 and `agent` fits from 28. Inline places the word above the text when the margin cannot fit the word and a space. Below five columns new inline entries wait for enough width to show the longest role. While a suspended terminal reports zero or an invalid width, the transcript waits and the controls keep an 80-column grid.

### The speaker marker

Who spoke is told in the margin, and **a row's mark is data the host sets, never a character of the row's text**: each row carries a role from a closed set (your turn, a tool call, a model switch, a reply, an agent update, a notice), the host sets it from what the entry is, and the margin cell is drawn from the role alone. No string a model or a person wrote can stand where a mark does; a reply row that begins with `›` is text in the content column.

- **Your message** starts with a bold `›` in the full-screen margin (`>` without colour), followed by two spaces. Only the first visual row is bold. Continuation rows use normal weight.
- **A reply** is plain and unmarked: its margin is blank (the inline renderer's word is below).
- **Tool calls** use `▸` (`->` without colour) in the margin. The text gives the tool name, outcome and any available target or change count. An arrow introduces a visible target. With colour enabled, routine tool names and targets use the palette's secondary grey at normal intensity. The outcome keeps its own colour and word. During a paid search and after a successful response, the search details and `May use credits` use the same grey. This includes `No matches`. Warnings such as a search limit, denied calls, failures and uncertain outcomes keep full contrast. Long rows wrap under the first line. Omitted calls have their own count. See [tool groups](#selection-copy-and-the-documents).
- **Agent updates** use `agent` in the full-screen margin. With colour enabled,
  the label and the entire message use the same faint secondary grey as an
  informational note. This includes the live worker count, refusals, `/spawn`
  and `/tell` receipts and [expanded child events](#delegated-work-in-chat).
  Restored automatic deliveries keep the label when a structured record
  confirms their origin. Ambiguous legacy deliveries keep the `note` label.
- **General notices** start with `note` in the margin. With colour enabled, [informational notes](#selection-copy-and-the-documents) use the palette's secondary grey with faint intensity for both the margin and the one-line text. Other notices keep a dim margin and normal foreground text. The host gives the question record its own `›` and the model switch its own `⇄` (`<->` in plain form) on the first row of each line that carries that lead.

### Wrapping and blank rows

- Live and finished replies use the same width. With colour off, Markdown source markers remain visible and can change line breaks.
- A wrapped row **hangs**: it starts at the text, with a blank margin, and never begins with the space the line broke at. A line after a newline keeps its own leading spaces, and so do the rows of a code block.
- One blank row stands before each turn of the person and each reply, except the first entry. A tool entry and a notice hug the entry above, and an entry that draws no row (a reply with neither words nor a summary) draws no separator. A reply with no words of its own (a turn that stopped before its first token) has no body row: its summary is its first row.
- The reply summary and recovery hint start at the content column. The transcript document keeps their leading space. A routine summary such as `0 tools · ↑371 ↓714 · cache 97% · 11.5s` uses the same subdued colour as a note. The terminal controls the font size. With colour disabled, the shorter label still applies. Errors, interruptions, denials, incomplete usage and model changes retain full contrast. A summary with no visible reply also retains full contrast.
- A typical summary shows the outcome, net input `↑`, output `↓` and duration. Net input excludes cache reads and writes. When a call records cache tokens, the `cache` percentage follows the token counts. It measures the share of total input (`net + read + written`) read from the cache, using the same rule as `/cost`. A positive share under one percent reads `cache <1%`. A turn that only wrote the cache reads `cache 0%`. A resumed transcript has no cache fields. The plain and `--json` surfaces are unchanged.

### The chrome on the grid

The rest of the frame stands on the same grid in both hosts:

- **The header**: the wordmark at the content column and the session title ending at the content column's last column. Inline, the header is written once, before the chat mounts, at the margin; so is the intro of a resume, a `/clear` or a model switch, wrapped at the content column.
- **The prompt** has its own `›` or `>` at the start of the content column. The draft uses the normal foreground, including pasted and wrapped text. The cursor cell uses inverse video.
- **The status, hints, warnings and notifications** use the same width as the prompt rule, 68 cells at 80 columns. A warning takes priority over the brief copy message.
- **The `/` palette** fits its list, query, rule and key hints to the content column.
- **The live reply** shares the full-screen transcript viewport. The progress row shows `PgUp to read` while following and `[Ctrl+End] to follow` when paused. The draft and controls stay visible. A count and `/details` point to tool calls when they exceed the available space. Inline keeps a bounded live preview and marks a shortened answer with `earlier text omitted`.
- **The turn above a docked sheet** stands the same way, its rows cut at the content column, and its row budget does not move.

A sheet's rule and key rows and a popup keep their own geometry ([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)); in the full-screen renderer a standard popup is as wide as the content column up to 76 columns, so at 80×24 its box stands exactly over the content column.

### The inline renderer's words

The inline renderer, the accessible mode, draws the same rows with the margin in its **word** form. It shows `you` on the first row of the person's turn (and of the question record), `agent` on the first row of a reply, `tool` on each call's row and `note` on ordinary notices, agent updates and model switches. The words are a closed set of plain ASCII, so they read the same in every terminal and locale. They stand at the margin's first column with at least one blank column before the content or on their own line. The person's `you` is bold in the accent. A wrapped row hangs under the text.

```text
you   Add the VAT to total() and keep the rounding as it is
tool  read_file ✓ completed

agent total() now multiplies the net amount by the rate and adds the
      result to the amount, rounded as before.
```

**A row that begins with a role word gets its entry's word.** Indentation alone can be inaudible to a screen reader. For example, if an answer wraps before `you should rerun …`, inline displays `agent you should rerun …`. The check looks for a whole role word regardless of case, skipping leading whitespace, zero-width and format characters, combining marks and box-drawing gutters. It adds `agent` for a reply or a tool row and `note` for a notice. It leaves the person's own words alone. Full-screen keeps `note` on such a notice row and leaves the margin blank for a reply. See the [inline accessibility guide](accessibility.md#the-escape-hatch--the-inline-renderer).

### What the screen does with the words of a person and a model

The margin guarantee is exact in the layout, but a terminal can draw a character wider than the layout measured it, and then the end of a row wraps into the margin where only the host's mark belongs. So the text of a person and a model is changed on its way to the screen, **before** it is laid out (a width that changes after the layout breaks the layout), in these ways ([ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md) §6 and its notes; the widths were measured on tmux 3.7b, one code point at a time and as sequences):

- **Fillers and orphan marks are dropped.** The default-ignorable code points (the Hangul fillers U+115F, U+1160, U+3164 and U+FFA0, the soft hyphen, U+034F and their kin) measure 0 columns in the layout and a terminal may draw one or two; a combining mark that starts a row, a lone surrogate, the other format characters and four zero-counted code points (U+302E, U+302F, U+16FF0, U+16FF1) go too. Tabs are expanded to spaces.
- **Some ordinary text is drawn differently so that it is never wider than counted.** Every skin tone is not drawn (a terminal joins a tone to only about half of the modifier bases); the nine text-default emoji bases (☝ ⛹ ✌ ✍ 🏋 🏌 🕴 🕵 🖐) are written with U+FE0F; Thai and Lao are drawn decomposed (a drag selection copies that form); U+0600 and U+06DD are dropped; a lone regional indicator carries a zero-width non-joiner and a flag never does; a joiner sequence stays joined only if it is a recommended emoji sequence once untoned. **The documents keep every byte.**
- **The measure counts what a terminal draws, by default.** The width library counts a grapheme cluster by its first code point (a Hindi conjunct `क्ष`, a flag with a half-width mark after it, a Kirat Rai vowel chain are each one cluster to it) while a terminal draws every spacing code point (`राष्ट्रीय स्वास्थ्य मिशन` is 10 to the library and 15 on tmux). The layout therefore counts a cluster of more than one code point as the larger of the library's width and the sum over its code points, except a short list of joins that tmux was shown, exhaustively, to draw in the library's width (an emoji sequence from the standard list without a skin tone, a Hangul syllable block); a mark that a terminal draws in no column adds nothing. The measure is never less than Ink's, so a row measured to fit is never re-wrapped; on tmux natural text is counted exactly (measured over 72 sentences in 35 scripts: no script is counted wider than drawn except Sinhala, by 4.5 %). Text that Ink would fit itself (the `@` picker, the history search, the native prompt, the palette query, the draft, the denial reason, the run screen) is fitted by this measure first, and every cut keeps whole clusters only, drawing `?` for a cluster wider than the whole row.
- **The host's three glyphs are shown as a space.** `›`, `▸` and `⇄` in text that is not the host's (a reply, a tool's id or target, the person's own words) are drawn as a space, one column for one: a reply line `› next` reads as `  next`. A `✓`, a `●`, a rule and the plain `>` are left alone.
- **A full-screen cell clips to one row** instead of wrapping, so no display line can become two physical rows.
- **The consent surfaces escape instead of dropping.** The approval card writes a width-risk code point (a tone, a regional indicator, a Thai or Lao AM, a combining mark after a narrow emoji base) as `<U+XXXX>`, so a path can never be shown as a different one; the question card writes all labels of a set that would otherwise draw alike (including after the host's glyphs are blanked) as escaped, one-to-one.

### Selection, copy and the documents

Use `/edit --here` to browse a read-only snapshot of the current view.
Entries appear newest first. Type to filter, move with the arrow keys and
press Enter to read. Press `c` in the detail view to copy that entry.
Esc returns to the list, clears a filter or closes the reader.
This view uses the popup's text protections before searching and copying.
It sends no message and opens no file. The reader indexes up to 500 whole
entries, 8,192 lines and 262,144 UTF-16 code units. When an earlier entry
falls outside these limits, use `/scrollback` to read the current view.

The short command `/edit` uses `$VISUAL` first and then `$EDITOR`.
With neither set, it opens the same reader. A configured editor receives a
temporary copy. Changes to it have no effect on the conversation.
The editor receives an [allowlisted environment](../../../apps/cli/src/process/minimal-base-env.ts)
for terminal, display and editor integration. The CLI omits provider
credentials, the SSH agent socket, shell selection and directory history.
Choose an editor that can open a file independently of those variables.
Relavium waits for direct VS Code launches. For other graphical editors,
configure a launcher that waits for the document to close. The temporary
file is removed when the launcher exits. See [ADR-0262](../../decisions/0262-browse-the-current-chat-without-an-external-editor.md).

- **A drag selection** (full-screen) copies **the content a person sees**: no margin mark and no `> `, because the rows' text is content only. The highlight covers the text and never the margin; a press in the margin starts at the first column of the text. A separator row copies as an empty line.
- **Tool groups** collect two or more consecutive routine successes in one turn. Full screen shows a heading such as `4 tool calls · collapsed · /details`. Keep exceptions visible. Consecutive workflow receipts in a turn have a separate [summary](../../decisions/0255-keep-compact-chat-views-separate-from-execution.md). It counts accepted requests separately from completed runs, failures, refusals, denials and unknown outcomes. A pending confirmation, omission, reviewed action, uncovered write or actionable failure stays separate. Inline prints individual calls in order.
- **Informational notes** use one row in full-screen chat. This includes reasoning panel and effort updates, mode information, the startup notice for an available reviewer, first workspace context receipt, automatic compaction and restored summaries. The CLI measures the full text against the available content width. A note that fits appears in full, without a control. Longer notes start closed with a short heading. Resizing the terminal rechecks the fit. Approval requests, reviewer decisions, failures and warnings stay visible. Restored summaries keep omission counts and advice to check effects. Restrictions on retained context appear separately when the history note is closed.
- **Reading a longer note** works without colour. Click the heading to expand it and click again to collapse it. While following new replies, the view stays at the bottom if the expanded note fits. If the heading would scroll away, the view pauses while you read. Closing the note at the bottom resumes following unless you scrolled away. For keyboard access, open `/details` when idle, select the note with Up or Down and press `t`. When the expanded preview exceeds the list, the last row points back to the complete note in chat. This works even outside the chat viewport. Press Esc to return. With mouse reporting disabled and less than 80 columns or 24 rows, the complete text stays visible because Details needs a larger terminal. Inline output and the transcript document keep the original notice. Grouped [child activity](#delegated-work-in-chat) has its own summary. Inline scrollback points to the event list because a printed count cannot update. The transcript document retains the individual events.
- **Keyboard inspection** works in both renderers. Open `/details`, select a group with Up or Down and press `t` to expand it. Press `t` on a member to collapse the group. The full-screen transcript follows that choice. `Enter` on a collapsed group opens the first available preview. Expand first to choose a particular call. `Details expired` means the preview is unavailable. `Esc` from a preview opened in the list returns to the list. With mouse reporting, you can also click the heading or a retained call in an expanded group.
- **Text commands** use the sanitized transcript held by the current view. `/copy`, `/edit` and `/scrollback` omit the screen margin, extra gaps and visual wrapping. Your message begins with `> `. A model line beginning with `> ` can look the same in flat text. The local reader also identifies the speaker separately. A reply can include its summary and recovery hint. Up to four structural tool summaries share a line. Folding a group changes neither this text nor saved history. `/copy-last` excludes tool rows, notices and statistics.
- **Inline history** starts a new view after a model switch, tool refresh or session recovery. A notice names the boundary when you use any of the four commands. Earlier messages may still be in terminal scrollback. The commands never fetch additional saved messages. Use `relavium chat export` for the saved session.
- **Clipboard requests** use OSC 52. `Sent to terminal · paste to check` confirms the local write. If the request fails, exceeds the size limit or never reaches the clipboard, use `/scrollback` or `/edit`. See [terminal clipboard support](accessibility.md#the-trade-off).

<a id="proposed-mvp-3-interaction-contract"></a>

## MVP-3 interaction contract

**Accepted design (2026-11-11); Step 2 accepted on development (2026-11-12):** approved together with
[ADR-0116](../../decisions/0116-the-built-in-chat-agent-can-edit-and-the-starting-mode-is-configurable.md)
and [ADR-0120](../../decisions/0120-the-toolbelt-grows-and-a-tool-call-shows-what-it-does.md).
Step 2's approval/details and structural restoration complete native-write
integration, independent implementation/security reviews and combined CI in the
[acceptance record](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-2-acceptance-2026-11-12).
Step 3's mode/default picker and new built-in grant are independently
[accepted on development](../../roadmap/phases/phase-2.6-conversational-authoring.md#mvp-3-step-3-acceptance-2026-11-12).
The checkpoint PR carries combined CI and maintainer review. These contracts
describe that implementation.

**Mode popup.** In a live interactive chat, bare `/mode` opens the
[mode popup](#the-mode-popup-mvp-11-unit-8-2026-11-27): one list that uses a mode in
this chat at once, with a separate `[s]` action that saves a startup default. Direct
`/mode <name>` and Shift+Tab change the mode for the next turn without saving. The engine takes the turn policy once, when a
turn starts, so while a turn is running Shift+Tab changes nothing and shows `Mode changes apply between turns — Esc stops the running
turn.`; the status line never names a mode the running turn is not under.
In idle Home, `/mode` opens only startup-default settings, with no imaginary
active session; `/mode <name>` there does not silently save. The saving
confirmation shows the effective start and any project/workspace override before
saving globally, confirms `auto` explicitly, says what `auto` approves without asking
(including commands without a [hard stop](command-permissions.md#the-hard-stops)), and preserves hard path floors. Cancel saves nothing. The one-time hint
(once per operator, in a chat that starts in `ask`) is three lines, "How Relavium asks": what `ask` does and the
three chords that answer a card (`Ctrl+Y`, `Ctrl+G` then `Enter`, `Ctrl+N`); how `Shift+Tab` or `/mode` changes the
mode and what the other modes do; and where the startup default is configured. Persist its acknowledgement only
after visible delivery. The idle prompt's own hint lists `Shift+Tab mode` beside `[/] commands`. Fresh/resumed/
cleared/reseated interactive instances bind the configured start and first-frame
status line together, with a fresh approval cache. Preserve frozen agent grants;
older read-only sessions require a new built-in conversation to gain new tools.
The [config contract](../contracts/config-spec.md#proposed-starting-chat-mode--mvp-3)
owns authority and publication outcomes. Non-TTY/JSON never open this picker and remain
effective `ask`; direct mode commands cannot create a headless approver.

**The docked card ([ADR-0129](../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md)).**
While an approval waits, its card sits in the live region below the conversation, which stays
on screen (while it is open the prompt, the status line and the hint are not drawn: the card is the
legend); the full view (`[v]`) and the call list (`/details`) are the **inspection popup** the approval
owns ([below](#the-full-view-and-the-tool-details)). The card takes at most three fifths of the rows (twelve at 80×24) and never
leaves fewer than eight for the transcript (nine at 80×24, the busy row having gone). It shows, in order: the heavy rule `━━ Approval needed ━━━ waiting 0:41 ━━`
([the frame](#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27)); the **title line**, the effect and
target (`Create file merhaba.md`, `Edit src/app.ts`, `Replace file notes.txt`, `Append log.txt`, `Delete file old.txt`) and, when the row has room, the counts `+3 -1 · 214 bytes` flush right; the **diff body**
(`+n` additions, `-n` removals, context dimmed, coloured when colour is on) sized to the
height; one summary row — the tool's id, the counts when the title line had no room for them, and, when the body is
cut, `… N more lines (M bytes hidden)`; **only the warnings that apply** (the number of folders to create, a shortened target, masked
values that require inspection, a non-LF or changed line-ending convention or a final newline added or removed, a lock with no
other stated cause), each wrapped to the card's width; and two key rows —
`[Ctrl+Y] Allow once · [Ctrl+G] Review access for this chat` and
`[Ctrl+N] Deny · [Ctrl+R] Deny + why · [v] diff · [Ctrl+C] / Esc stops the turn`. While Allow is locked behind an
inspection the first key row says so (`(Allow is locked until you inspect the change)`) and the second still offers `[Ctrl+N] Deny`. The card's body opens on the first changed line with up to three lines of unchanged context above it, not on the top of the file;
if any changed line is not drawn it adds `⚠ N changed lines not shown — press [v] for the full diff.` and withholds `[Ctrl+G]`. A session-wide
grant is never offered on a partial view, on the card or in the full view: `[Ctrl+G]` appears only while the page drawn shows every changed line, and a call
without a diff whose content is clipped shows `⚠ N lines of this call are not shown — press [v] for the full view.` and offers no `[Ctrl+G]` either
(`[Ctrl+Y]` and `[Ctrl+N]` stay). **Every answer key is a Ctrl chord, never a bare letter** — a letter typed while a turn runs is typing, and "yes do it" would otherwise approve a write with its first character; the question card's `Ctrl+S` skip follows the same rule ([ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md)), and `Ctrl+A` is deliberately not an answer (the line-start key of every readline habit and the prefix of GNU screen). A bare `y`, `a`, `n` or `c` answers nothing and counts as typed text. An affirmative chord (`Ctrl+Y`, or the first `Ctrl+G`) counts only when it is a deliberate answer: the card has been on screen for at least 400 ms,
the previous key of any kind is at least 300 ms old, no key that is not a card action (text typed into the composer while the turn ran, a key the card
ignores, text typed into a search, a reason box or a question card's own answer) arrived in the previous 1.5 s, and no card was resolved by a key in the previous 2 s (a held
key keeps extending that window). Where offered, `Ctrl+G` opens **Review access for this chat**. Read the proposed grant above `Enter confirm · any other key cancels`. Wait until the scope has been visible for at least 0.8 seconds. Press Enter within five seconds of Ctrl+G, with no intervening key, to grant access. An early or late Enter grants nothing and the card asks you to start again with Ctrl+G. A second `Ctrl+G`, typing or a held key cannot confirm. The question names the scope of the grant, including the distinction between an exact command and the verify kind. In full view, `Esc` or `b` returns to the card. The first Escape in search closes just the search. A refused chord is ignored
without effect and the card says why, once. `[Ctrl+N]`, `[Ctrl+R]`, `[v]`, `Esc` and Ctrl+C are never delayed (`Ctrl+N` needs no visible frame, so a card that cannot be read can still be refused); all timing uses a monotonic clock. Typed text can never resolve a card; the one stray source left is a held chord, whose repeats the 2 s lockout refuses. A chord is not an answer inside the reason box, the full view's search box or the call list. The card opens with the amber heavy rule labelled `Approval needed`, which carries the wait clock,
its answer keys are coloured, and the busy line `Waiting for your answer …` is gone (the rule says how long, the key row what `Esc` does);
the wait is excluded from the turn's elapsed time and from the footer's duration, which shows `<active> · <wait> waiting for you`. `[Ctrl+N]` and `[Ctrl+R]` deny and
**continue**; `Esc` (at the card) and Ctrl+C (from anywhere) **stop** the turn and **reject the pending call first** (below); `Esc` inside the reason box or the full view's search box only closes the box, and `Esc` on the full view returns to the card with the call still pending. A clean change shows no zero counts. An ending
token (`<LF>`, `<CRLF>`) is printed only where a line's ending differs from the rest of its side or
from the other side; `<EOF:NO_NEWLINE>` always prints. Everything below about inspection,
masks, exact-frame acknowledgement and resource limits applies to the card and the full view alike.

### The sheet frame and the wait clock (MVP-11 unit 8, 2026-11-27)

([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) §1 and §2 and its implementation note.) A question the system asks is a **sheet**: docked where the prompt is, with the conversation above it. Six of the seven wear **one frame**: the approval card (a file edit and a command), the agent's question, the continue checkpoint and, on the Home, the run gate, the budget gate and the exit guard ([home.md](home.md#deciding-a-parked-run-from-the-home-mvp-8-step-3-increments-7a-and-7b-2026-11-23)). The MCP consent card of a hosted leg keeps the native chord card's own frame and its unit-6 `(wait)`. A sheet takes the prompt block's place: while one is open the prompt, its rule, the status line and the hint are not drawn (its two key lines are the legend, its rule the label), and the turn's earlier tool lines, its warnings and its interrupt note stay above it in the transcript rows the sheet leaves (nine at 80×24 beside a 12-row sheet, the newest kept; the host's rows come first, the reasoning panel gets only what is left: its header and at most three indented body rows, even when expanded, so that no model-written row can stand where the sheet's own rule starts). The busy line `Waiting for your answer …` is gone.

- **The rule** is a heavy `━━ <label> ━━━━ waiting 0:41 ━━`, yellow for a decision and cyan for the agent's question. Its sides are open (a tray, not a box). Without colour the heavy glyph is `=` and the thin rule `-`, so a sheet's rule and a thin rule stay apart. The labels are fixed host text: `Approval needed`, `Question from the agent · not an approval` (with the `│ ` gutter on every row of model-written text, unchanged), `Checkpoint`, and on the Home `Waiting for you` and `Leaving the Home`. Under the rule come the title line (what it is on the left, the numbers on the right), the body and two key lines whose `Esc` effect is always written.
- **The wait clock** is how long the sheet has waited for the person, and it is **display state that nothing reads**: it is in no snapshot, so the measured-frame acknowledgement and its dwell are untouched by a tick, and no guard counts from it (every guard keeps its own origin: a gate parked an hour ago shows `waiting 1h 07m` and still waits out its dwell). In the alternate screen it shows seconds for the first minute (`waiting 0:41`), then minutes (`waiting 2m`), then `1h 07m`, `1d 03h` and `99d+`. The store's tick is gated, so a pending sheet repaints nothing by itself (apart from a `Ctrl+G` confirmation on screen, which lapses after five seconds), and one `unref`'d timer owned by the sheet's host repaints the rule when the text changes (once a second, then once a minute). **Inline** the rule carries a static `waiting since 14:05` (with the day, `Nov 25 14:05`, when the wait began on an earlier day, and the year when it is not this one) and **nothing repaints on a timer**. The turn's time still excludes the wait.
- **`(wait)`** marks the keys that are locked. While the answer lockout holds (2 s after the last key that answered a card, so a card that opens right after another one waits it out) the approval's and the command card's `Ctrl+Y` and `Ctrl+G`, and the checkpoint's `Ctrl+Y`, show `(wait)` at normal intensity. The whole row returns when it opens. When the marks make the row too wide, the wider grants are dropped from its end, never `Allow`. The question card has none: it has a 250 ms settle and no lockout.
- **Unchanged:** every approval answer is a Ctrl chord (the agent's question is answered with `Enter` on a row or in its own-answer field, and `Ctrl+S` skips it: it grants nothing); `Esc` and `Ctrl+C` never approve; the guards and their constants; the measured-frame acknowledgement, now over the new frame; the locks (a partial view earns no session-wide grant); the question's label and gutter.

### The mode popup (MVP-11 unit 8, 2026-11-27)

([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §3 and its 2026-11-27 notes, the maintainer's ruling OD-25.) The principle is that **a popup never asks for a decision that changes nothing**, and that friction is proportional to risk: changing this chat's mode takes one key when no risk review is due. Saving a startup default requires a separate confirmation. Bare `/mode` opens **one list and no step rail**. Each row is a mode with its effect in a few words and, at the row's end and never cut, the state words `this chat` (the mode in force) and `startup` (the saved startup default), both on one row when both are true. The list opens on the mode in force, and the highlighted mode's whole effect is stated under it **before** any key is pressed (amber for `accept-edits` and `auto`, which approve without a card, and led by `! ` where colour is off). The table assumes a current Auto risk acceptance.

| Highlighted | `Enter` | `[s]` | Legend |
| --- | --- | --- | --- |
| a different mode | applies it to this chat, closes the popup and reports the effect. Widening requires a successful content-free session note. | saves it as the startup default | `↑/↓ select · Enter use in chat · [s] save startup · Esc close` |
| this chat's mode | closes with a notification and keeps the mode | saves it as the startup default | `↑/↓ select · Enter keep · [s] save startup · Esc close` |
| the startup default | as above | absent | `↑/↓ select · Enter use in chat · Esc close` (or `Enter keep`) |

Before the required Auto acceptance, `Enter review risks` opens the risk review. If saving Auto is available, its legend reads `[s] review startup risks` or `[s] startup risks`.

`[s]` is written `[s] save startup` where the whole legend fits and `[s] startup` where it does not; the `Enter` verb and `Esc close` never drop, and `↑/↓ select` goes first when the row is short. `[s]` leads to confirmation of the persistent write through the startup-default writer's own flow framed as `Mode · Confirm · Done` (the writer, its disclosure, `auto`'s extra admission and the `startup-writer-*` controls are unchanged). It states what is written (`Writes default_mode = <mode> for new chats.`), the file, whether saving rewrites it (`Saving rewrites the file: its comments and ordering are not kept.`) or creates it, for `auto` the risk sentence before the question and `New chats in a terminal then start in auto mode.` (unless a project or workspace setting overrides it, which the card then names), and `This chat stays in <mode> mode.` It is answered by `Ctrl+Y` (`Save it`) and by nothing else: `Ctrl+N`, `Ctrl+C` and every other key save nothing, the lockout runs from the card's appearance so a held key never confirms, and `Esc` steps back to the list on the mode **in force** (never on the mode that was being saved). A write ends in a persistent *Done* step that names the file and closes with `Enter` or `Esc`; a declined or refused save is one notification. The *Apply to* screen and its "New chats" choice are gone: "startup default" is the one word. A typed argument (`/mode plan`) applies directly, as before. The same rule closes a step in which nothing changed: `/models` with `Already on <model>.` (or, for the default of new chats, `Already the default: <model>`), and `/effort` on the tier in force with `Already at reasoning effort <tier>.` The Home's variant of the list is [home.md](home.md#mode-on-the-bare-home-mvp-11-unit-8-2026-11-27)'s.

**The Auto `Risks` step.** Selecting `auto` in `/mode`, or typing `/mode auto`,
opens the disclosure when the current version needs acceptance. Read through
the end to enable the confirmation. For an in-chat change, confirm with
`Ctrl+Y`. For a startup change through `[s]` or from Home, `Enter` advances
from the disclosure to `Confirm`, where `Ctrl+Y` records the acceptance and
saves the startup mode together. `Esc` keeps the current choice. `Shift+Tab`
skips Auto until the current acceptance is on record. [Acceptance flow](command-permissions.md#the-acceptance)

### The full view and the tool details

([ADR-0134](../../decisions/0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md), drawn as the **inspection popup** by [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §7, MVP-11 unit 8.)
`[v]` on the card and Enter on a `/details` call open **one** page, in **one popup that belongs to the sheet**. The card, its answer keys and its guard are unchanged.

- **The approval popup.** A large box, `min(columns − 2, 132)` wide and `rows − 1` tall (78 × 23 at 80×24), whose top edge names the page on the left (`Full diff` or `Full view`) and where it came from on the right (`from the approval`), and whose bottom edge closes it; the page is drawn across its whole width and has **12 body rows at 80×24** (the target row and the message row of ADR-0134 stay, so the 14 the ADR hoped for are out of reach). It is drawn **in the flow, in the body's place** (the chat is hidden while it is open), in the alternate screen and inline alike, so nothing can be drawn over it. The approval is **not suspended**: it stays pending underneath with its guards running from their existing origins, its answer keys are inactive while the popup holds the keyboard, and an answer can only be given from the popup's own answer rows, on the popup's own acknowledged frame. One geometry function feeds the frame, the page, the required target, the identity and the copy, and the measured-frame acknowledgement measures the popup's **content**: one wrapped row can use the spare row and is drawn whole; any overflow beyond the measured frame is refused, and Allow stays locked.

- **Read-only tool details.** The box normally uses up to 110 columns and can grow to 132 to show an identifier. At 80×24 it uses 78×23. In the alternate screen, the call list and its detail pages open as an opaque, centred popup over the conversation. The background is dimmed with colour on; the chat retains its scroll position and cannot receive input while the popup is open. In the inline renderer, inspection replaces the live region because terminal scrollback cannot be overlaid. A newly arrived decision card takes precedence over inspection. Clicking a retained call in an expanded transcript group opens that call directly. The retained result summary is shown before preview fields when it fits the same inspection limits; missing or evicted previews stay unavailable and are never reconstructed. The call list and detail pages prefer at most 110 columns (details grow within the terminal when a complete tool identity needs more room) and keep the original page budget at 80×24, leaving up to six rows of the live screen outside the maximum-height frame on larger terminals; a short complete detail page fits its content and is centred in the alternate screen instead of padding an almost empty terminal. Long details keep the paged inspection surface, including wheel and keyboard scroll, search, masking and masked page copy. `Esc` returns from a directly opened call to the same chat (from its search field it first closes search); `b` opens the full call list. A call selected through `/details` still returns to that list. Approval pages and their acknowledgement are unchanged.

- **Listing.** One row per unchanged line, in the card's format (a gutter number, `+`/`-`, dim context, colour where on); a call's
  fields read as a name with its value indented below. The second copy of an unchanged line (`=before N`) is listed only when a
  mask touches it. Every escape, mask and ending token rule is unchanged.
- **Opens** on the first change with up to three unchanged lines above it, like the card — or on the top when the card shortened the
  target (it is read first) or when field rows come before the diff. Details open on the top.
- **Chrome**: a header (the screen's name, the tool's identity and the counts — always — on one row when they fit; otherwise the identity on one row under the title), a `target` row while the body is scrolled away from it,
  only the warnings that apply (the lock names its cause and its key; a met requirement prints nothing; line endings only for a
  change of convention), the body, a status rule (`64% · changed lines off this page: 2 above, 4 below`, plus `masked values
  revealed (view only)` and `Unicode code points` while on), a message row (always one row, blank when empty) and a search row while the search box is open, the navigation legend
  (`[key] words`, keys coloured; only keys that do something; movement and inspection on their own rows), the answer rows (the card's
  grants row, and a second row with `[Ctrl+N] Deny · [Ctrl+C] stops the turn · Esc back`) and one closing note: the protected-path sentence on an approval,
  `[b] back to the list · viewing never executes a tool · Esc back` on details. One row stays empty.
- **Keys** (none answers anything; one that acts is not typing evidence): `↑`/`↓` or `k`/`j` one listed line · `PgUp`/`PgDn` or
  `Space` a page (a page cut inside a long line continues there) · `Home`/`End` · `Tab`/`Shift+Tab` the next/previous change (a
  run of changed lines; runs six unchanged lines or fewer apart are one, and a change is about 40 listed lines at most; inside a
  change longer than a page `Tab` lands on the next page that shows a changed line not yet seen and `Shift+Tab` on the page that ends on the nearest one above, so none is stepped over) · `/` search · `r` reveal (only where something is
  masked) · `p` every non-ASCII character as its code point (`<U+0131>`; ASCII stays readable) · `c` copy the masked page · `b` back to the card on an approval (back to the list on details) · `Esc` one level back: it closes an open search box, then returns an approval's full view to its card (the call stays pending, **nothing is rejected**, nothing is answered, and no visible frame is needed), and on the card it rejects the call and stops the turn; on details it steps back from a call to the list, and on the list it closes · `Ctrl+C` stops the turn from anywhere on an approval (the legend says `[Ctrl+C] stops the turn`; the exit window it arms is announced once the popup has closed) and closes details. **A mashed `Esc` does not reject by accident**: an `Esc` that arrives within 400 ms of the one that stepped back to the card is ignored (it neither rejects nor stops the turn), and one after that rejects as it does on the card; the guard only ever suppresses a rejection, never an approval, and `Ctrl+C` is never held back. While a session-wide or remember question waits on the full view `Esc` cancels it and steps back too (the legend says `any other key cancels · [Ctrl+C] stops the turn · Esc back`); a screen too small to read says `Terminal too small: enlarge to 80×24 · [Ctrl+N] Deny · [Ctrl+C] stops the turn · Esc back` on the full view and `Terminal too small: enlarge to 80×24 · [Ctrl+N] Deny · Esc stops the turn` on the card. An approval never shows the call list: it opens only for details, which has no approval pending and so no answer rows.
  Scrolling down stops at the last page that begins on a line (the screen ends on the document's last row). A row is measured as the whole string the renderer
  (`string-width`) measures and is never cut by it: a row wider than its page would wrap — one wrapped row uses the spare row and is drawn
  whole, a second makes the frame too tall and it is refused — and a row holds at most three tokens per column, so a run of zero-width
  characters goes on in the next row.
- **The call list**: oldest first, opening on the **newest**; a row is a mark (`✓`, `✗ failed`, `⊘ denied`, `? outcome unknown`,
  `… running`), the tool, what it touched, `+a −r`; never a result (read it in the details view, through the masks). `↑`/`↓`,
  `PgUp`/`PgDn` (ten), `Home`/`End` select; Enter opens a call (in the same popup); Esc closes the list, and on an opened call steps back to the list first.

**Approval and details.** Both chat hosts reuse one pure state machine and views.
The card names the target, exact changed/hidden byte and line counts, and `[Ctrl+G]`'s tool/session
scope; mask counts and line-ending notes appear on it when non-zero or non-LF, and the full view always
lists them. `[v]` opens its full view — one readable inspection screen shared with
`/details` ([ADR-0134](../../decisions/0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md);
see [the full view and the tool details](#the-full-view-and-the-tool-details)) with
search, code-point inspection and an explicit `[r]` reveal action. A compact target header states its exact omitted
byte count when shortened; the full target remains a paged source field in the
full view. A shortened target blocks affirmative answers until its complete
source has actually been displayed there in acknowledged frames. Readable,
unmasked target bytes need no reveal action; a placeholder never proves visibility
of its hidden bytes. A bare `[r]` (reveal) is never an approval key; `Ctrl+R` is the deny-with-reason chord. Any masked
changed content, or a flagged target/field span, blocks `[Ctrl+Y]`/`[Ctrl+G]` until revealed
deliberately and the required revealed spans have actually been displayed in
acknowledged frames; an entirely masked changed line is inspectable under that
rule, not a blind exception. The approval projection escapes invisible/control/blank
characters and distinguishes literal escape text, tabs, trailing spaces and line
endings under ADR-0120. Reveal is overlay-local, re-escaped and reset on close,
card/owner replacement, geometry invalidation or abort. Structurally excluded
secrets are never available to reveal.

A retained workflow result uses the
[saved-result confirmation contract](../shared-core/tool-registry.md#proposed-prepared-writes-and-live-previews--mvp-3),
when an approval regime is present. Its live card labels delivery of a saved
result with no new filesystem operation, shows no invented fresh diff, and
cannot grant `always` authority for a later mutation. Current mode/denial,
ownership, visibility and cancellation controls remain. Session effects never
replay; this does not add replay to chat history or restore previews at rest.

Every affirmative input must match the exact current card, owner, geometry and
actually flushed measured frame. A mere React render or terminal-size check is
insufficient. Below 80×24, clipped mandatory card content or controls, suspend,
output backpressure or a stale/mismatched frame disables affirmatives. Intentional
diff pagination is different: the shortened card may be approved when its target
is fully visible or has completed the required full-view inspection, its
effect/truncation/mask disclosures and answer controls are fully visible, its
full view can traverse every admitted change and all required mask inspections
are acknowledged. Visiting every unmasked diff page is the operator's choice,
not an implicit approval prerequisite. Coalesced input or paste
cannot reveal and approve unseen content, and typed-ahead, repeated or double-tapped keys are refused by the rules above. Existing rejection, abort, suspend
and mouse-consumption controls remain; Esc/Ctrl+C cancel these overlays. Resize
requires fresh visibility acknowledgement. This also applies to an idle Home's
focused Continue row; prompt/keyless/error/notice rows get explicit priority,
and optional rows cannot displace the focused row or active input/card. MVP-8
still owns workflow/run/gate content and actions.

The approval content projection has one color-independent token alphabet:
`<U+HEX>` for escaped code points, `<TAB>`, `<SP>` for trailing ASCII spaces,
`<LF>`, `<CRLF>`, `<EOF:NO_NEWLINE>` and labelled `<MASK:id=N;bytes=N>` spans.
Every source `<` becomes `<U+003C>` before inserting synthetic tokens; process
source characters once, never re-escape generated tokens. Masked source ranges
are projected before this escaping. Literal token-shaped text therefore differs
from every synthetic token in both sides, inline/stacked layouts and color-off.
Gutters/status labels are typed UI framing, never inferred from source prefixes.
Wrap tokens as indivisible atoms or disable approval if the complete required
notation cannot be inspected. The final-line ending is `LF`, `CRLF` or `none`;
show differing/missing final endings on both sides. Empty files have zero lines
and an explicit empty-file state; a new empty file still has a new-file effect.
Test literal middle dots/tokens/tabs, empty/new files and final-newline-only
additions/removals as adversarial pairs, not just snapshots of one projection.

Live `/details` opens a keyboard-selectable bounded tool-call list (opening on the
newest call) and the same inspection screen as the full view, with declared preview and
bounded result summary. It is a view
action, never a new execution or approval. Keep targets and write diff stats
after a live turn and order assistant text segments between calls. Failure,
denial and unknown have distinct marks/words; missing facts never become success.
No interrupted-turn persistence is added. Both hosts provide inline and no-color
parity, scroll/search and explicit copy of the escaped, masked representation
with truthful clipboard feedback. Copy uses the masked companion of the exact
acknowledged page's original source intervals and row boundaries, including a
cursor inside a mask. It never independently projects a larger or differently
collapsed source window. Partial masked intervals retain their original mask id
and report only the intersecting byte count. Revealing never copies raw secrets;
a stale or unacknowledged page cannot be copied.
Ordinary transcript hatches, `/edit`'s temporary file, `/export`, logs and display
metadata exclude previews/reveal buffers. No preview-to-disk hatch is introduced.

**Review resource limits.** Each diff side admits at most 8 MiB of UTF-8 and
100,000 lines. The in-house line diff caps graph work at 1,000,000 steps,
retained search trace at 8 MiB and output at 200,000 operations. Source spans
use UTF-16 offsets; displayed byte counts use UTF-8. These units are not
interchangeable. A review document also caps target text at 4,096 code units,
fields at 64 (256 per name, 4,096 per value), and required inspection intervals
at 8,192. Invalid spans, incomplete diff coverage or inconsistent counts make
the document unavailable for approval rather than silently dropping changes.

Live detail retention admits 64 calls and 32 MiB of source text per store,
keeping an active review pinned. Older evicted details are labelled
unavailable. Navigation keeps no history stack (motion is by geometry, ADR-0134 §5), searches accept
256 code units, and a projected page consumes at most 65,536 source code units
and 200 display rows. Display targets/summaries have separate 512/2,048-character
caps and explicit omission counts; these abbreviated labels never replace the
full approval document. Teardown seals preview retention before joining host
resources, clears reveal/detail buffers and ignores late preview delivery.

**Restored safe tool groups.** Extend the existing restore projection only with
content-free call names/engine ids/outcomes already retained for completed turns.
Join within the same turn by engine call id, never name or adjacency. Do not
restore tool-call preambles, arguments, targets, diffs, result bodies or reasoning.
Live diff statistics are also absent after restore; only the retained safe
structural facts supply the group, with missing outcomes shown as unknown.
Retain at most 16 structural call summaries per turn, with explicit omitted-call
counts. The [tool grouping rules](#selection-copy-and-the-documents) apply to retained outcomes. Treat
that bounded group and its user/final assistant as one restore unit; reserve
its rows inside the existing 500/full-screen or 200/inline logical-entry budget
before admitting an older unit. A tool-heavy latest completed turn must still
fit. Report omitted conversation entries and omitted tool calls separately;
physical wrapping is independently measured. Keep existing legacy-user display
substitution, empty finals, compaction dividers and model-context projection.
Since [ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md) (MVP-3c), a restored
**interrupted turn** shows its user message, its structural tool calls and a fixed dim row, `Interrupted — the user
stopped it` / `it failed (<code>)` / `a tool call was refused and the turn ended` / `it reached a limit on tool use`,
where an assistant answer would be; it restores no argument, target, diff or result, and counts as two entries in the
restore budget (the user line and the dim row), like a completed turn.
With verified response counts the row identifies the blocked reply, its
requested and allowed call counts and that none of its calls ran. Older
markers keep the generic limit message. Earlier calls retain their receipts.

A fresh width refusal reports the earlier recorded calls and OK results
when the turn supplies them. The direct worker ledger, when present,
counts registered and ongoing workers at the time of the stop. That
snapshot can include earlier turns. It cannot establish progress toward a
number in the prompt. Check Activity and any outstanding usage before
continuing. Ask for smaller groups within the available capacity and
reconcile worker IDs before repeating a launch. See [direct assignments](../contracts/delegation-io.md#one-read-per-assignment).

Historical unavailable preview/detail content is labelled unavailable, never
reconstructed from text. This needs no new history payload or migration.

## Chat modes + per-tool approval (2.5.E, [ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md))

The session's `ToolHost` is bound **full-capability** for its lifetime (fs read+write, process, egress, os); a **mode** is a policy layer on that one instance — **no reseat**, so switching never loses tool context. `Shift+Tab` cycles **`ask → plan → accept-edits → auto`** and `/mode <name>` jumps directly; the active mode is always on the status line (`ask mode`). Absent a configured start, the default is **`ask`**; [starting-mode authority](../contracts/config-spec.md#proposed-starting-chat-mode--mvp-3) governs every new instance. Two layers enforce it: a best-effort per-turn **advertise-filter** (a governed tool is not offered to the model) and the **authoritative, fail-closed `confirmAction` hook**. The names say what the modes do ([ADR-0130](../../decisions/0130-chat-modes-ask-prompts-plan-reads-accept-edits-accepts.md)):

| Mode | Advertised tools | A governed action (write / command / network / clipboard) |
| --- | --- | --- |
| `ask` (default) | eligible granted tools | A card for governed actions unless a session approval or live verify grant applies. |
| `plan` | eligible built-in Web research and granted **non-governed** tools (the built-in agent has read/list/Git inspection/search/find, and `ask_user` where a card can answer) | Each eligible built-in page or search request asks once. Other governed actions are **refused** with a fixed mode text that returns to the model. [ADR-0117](../../decisions/0117-a-denied-tool-call-returns-to-the-model.md) |
| `accept-edits` | eligible granted tools | Ordinary edits within admitted roots apply unasked. Commands, network calls, OS actions and delivered saved results use the card and applicable session grants. |
| `auto` (with current risk acceptance) | eligible granted tools | Ordinary edits, commands, approved MCP tools and OS actions run without a card. Routine built-in Web research and eligible authored searches with a selected key run directly. Sensitive requests prompt. Authored HTTP stays off. A command on the [hard-stop list](command-permissions.md#the-hard-stops) asks for Allow once. Automatic worker-result delivery omits interactive Web tools. |

The descriptions in `/mode`, the startup-default choice and the built-in agent's prompt follow
this policy. A file tool still refuses protected targets during preparation in all modes.

**Commands.** Both `!` and the model's `run_command` use the same guard. The command card offers
`Ctrl+Y` Once, `Ctrl+N` deny, `Ctrl+R` deny with a reason, `[v]` full view and `Esc` to stop
the turn. Where the card offers a standing grant, `Ctrl+G` then Enter grants the verify kind or
the exact argv for the session. Auto hard stops offer Allow once. An approved file write
pauses the verify kind. The repository allowlist is displayed as standing information.
[Current command policy](command-permissions.md#auto-acts-on-its-own--mvp-5-unit-9)

**Without a person to answer**, plain, `--json` and ordinary print runs use
`ask` with governed tools hidden. A stray call gets the unavailable response.
[One-shot Auto](command-permissions.md#auto-without-a-person) requires
`-p … --mode auto` and current risk acceptance or the matching one-run flag.
It offers eligible grants, hides `http_request`, `web_search`, `ask_user`
and Notes tools, starts no MCP server and refuses hard stops.

MVP-9 network MCP for the built-in chat agent has a separate
[activation and mode gate](../../decisions/0193-mcp-registration-and-default-agent-authority-are-separate.md#5-d90-network-activation-gate).
Its interactive `auto` grant requires a current exact attachment and
a separate unattended decision. One-shot exclusions continue to apply.
[ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
permits only [host-owned interactive Web research](#interactive-web-access)
in Plan. Registered tools retain their independent controls.

**Governed classes** (what the floor gates): a write (`fsWrite`), any egress (`http_request` / `web_search` / `mcp_call` / a discovered MCP tool), an `os` action (`read_clipboard` — an un-jailed read of ambient, secret-bearing OS state — and `notify`), and a `run_command` with a model-chosen command. File reads and the typed `git_inspect` and legacy `git_status` require no approval. **Protected paths** (`.git/`, `.relavium/`, `.ssh/`, shell-startup files) are refused in **every** mode including `auto`; only the ancestor `.relavium` component of an exact [host-issued scratch descriptor](../shared-core/built-in-tools.md#host-issued-scratch) has a contextual exemption, with nested floors retained. No mode escapes the `fs` jail / scope tier. An **`Esc`** mid-turn aborts the in-flight turn but **keeps the session alive** (distinct from `/cancel`): it settles one `session:turn_completed` (an `aborted` stop-reason), and returns to idle; a turn the provider had already accepted (returned content) is kept as an interrupted turn ([ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md)) and an Esc before the provider returned anything rolls back the pending message (the full list of rolled-back turns is in the session spec). The once/always memory is **in-memory** and per-session — a `chat-resume` re-prompts. The one-shot `relavium agent run` (non-interactive) runs `ask` (governed actions denied — no approver). On the interactive surface a host tool EXECUTION failure to an **idempotent read** (e.g. a file-not-found `read_file` — the #1 cause is launching `chat` from a directory that does not contain the path) is **fed back to the model** so it can adapt / explain rather than ending the turn (`recoverToolFailures`, scoped via `ToolExecutionError.recoverable`); a **governed / side-effecting** failure stays fail-fast. A command timeout, a failed command start and a write refused from the path text as a credential file return to the model in every mode. [Tool failure behavior](command-permissions.md#what-no-longer-ends-a-turn). On a stop, the live summary uses [engine observations](../contracts/sse-event-schema.md#session-event-namespace) to distinguish a correction limit, a refused write, a completed write and an uncertain outcome. Check affected files before continuing. Older records may lack these observations. The CLI never guesses a workspace problem or echoes the raw `tool_failed` message.

### Inspect a stopped turn

In either interactive chat, open `/details`, select **Stopped turn** and press
Enter. Esc returns to the same entry. The first lines explain any known
file outcome and what to check before continuing. Below them, the chat
lists the previous save state, the interrupted request, its tool records
and the memory policy at the stop. Check individual worker deliveries in
`/activity`.

**Saved through the stop** requires both an interruption marker and a
matching acknowledgement from the conversation writer. A visible reply,
a worker record or a token count cannot supply that acknowledgement.
The unfinished answer stays out of saved history. **Save unconfirmed**
means the writer could not confirm this exchange. **History unavailable**
means the view lacks the writer's history state.

The call counts use the terminal records when present. Otherwise only the
recent live calls are available. The details show the mode at the start of
the turn, recorded time and usage when available. They describe what may
qualify for a later message. Memory selection, trimming and summaries can
change what reaches a model. Resuming a saved chat restores the interruption
marker without recovering live previews or a fresh file observation.

## Context compaction (2.5.F, [ADR-0062](../../decisions/0062-context-compaction-and-cli-history-commands.md) · [ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md))

A long conversation grows its transcript every turn until it approaches the model's context window. Three
mechanisms bound it — all **append-only** (nothing is deleted; the full transcript always survives for
`/export` and audit) and **resume/reseat-preserving**.

The bound agent's [memory policy](../contracts/agent-yaml-spec.md#conversational-memory) controls
request selection and permission for history operations. Its frozen value survives resume and
model reseat. A policy refusal is shown before any progress indicator or `/trim` bound validation.

- **`/compact`** — model-summarises the earlier conversation into a **session-level summary** and keeps the
  **last exchange verbatim**. An LLM call: it reports the
  token deltas + spend and shows the summary (a lossy, paid operation is inspectable). The summary is produced
  by the session's **own bound model** (no second binding — [ADR-0024](../../decisions/0024-agent-first-entry-point-agentsession.md)).
- **Automatic compaction** — measures the projected next request against the first
  attemptable model's authoritative window at pre-send and after-turn entry
  points. Permission follows the bound memory policy; `[chat].auto_compact`
  governs an omitted policy. Automatic operations skip unknown/custom windows
  and self-managed context providers. Pre-send failure preserves and sends the
  original request, suppressing recovery; budget refusal preserves history and
  never trims. Ordinary after-turn summarization failure may use the configured
  deterministic fallback. The [engine contract](../contracts/agent-session-spec.md#measured-compaction-and-one-shot-recovery)
  owns threshold measurement, bounded passes, accounting and failure outcomes.
  Last-turn input usage on the status line (`Window used 18%`) is observability, not this trigger.

### Where the summary goes, and why it is not an instruction

The summary is **model output over untrusted input** — the conversation handed to the summariser contains
user messages, tool results, and the contents of every document the session read. It is therefore carried as
**data in the first `user` turn**, never concatenated into the system prompt
([ADR-0081](../../decisions/0081-the-compaction-summary-is-untrusted-and-the-system-prompt-is-branded.md),
superseding [ADR-0062](../../decisions/0062-context-compaction-and-cli-history-commands.md) §1, which wrapped
it in an `<earlier-conversation-summary>` fence and put it in `system`). An XML fence is a formatting
convention the untrusted text can close, not a trust boundary — and the bytes survived a restart, because the
summary is persisted.

Three properties follow, and each is enforced rather than documented:

- **`system` carries authored text only.** `AgentTurnParams.system` is a branded type built solely by
  `authoredSystemPrompt()` from the agent's `system_prompt`, a node's `system_prompt_append`, or a named
  engine-owned prompt. A lint fence reports any assertion that would forge the brand.
- **The summary is `Untrusted<string>`** from the moment the summariser returns it, is re-marked at the
  reconstruction boundary on resume, and is unwrapped in exactly two places — both `user`-role positions.
  The persisted marker row's `role: 'system'` is a **storage encoding only**; no consumer may read it as
  model-facing system authority.
- **The block is separated in-band.** It opens by stating that what follows is generated transcript data
  rather than an instruction, and closes by naming the user's message as what comes next. In-band because
  the OpenAI adapter joins content parts on the wire, so a part boundary would be invisible there — the
  guarantee available on every adapter is the role plus prose. The exact wording is derived from
  `packages/core/src/engine/turn-messages.ts`; it is not restated here.

The summary carries less weight with the model than a system instruction would. That is the deliberate
trade: instruction-adjacent context loses authority so that untrusted bytes cannot gain it.
- **`/trim [n]`** — a deterministic drop to the last `n` messages (default `[chat].max_messages`), **no LLM
  call, no cost**. Also the auto-compaction failure fallback.

**The durable boundary.** Each compaction/trim appends one `role: 'system'` **marker** row carrying the summary
(empty for a trim) + a `compaction_dropped_through_sequence`; original rows are never edited or deleted. On
resume, the summary is the one on the **newest marker that carries one** (a `/compact` — a summary-less
`/trim` marker advances the boundary but never blanks a prior summary), and only rows past the boundary re-enter
the working context — so a compacted session stays compacted across `chat-resume` and a model reseat.

**The summary prompt invariant (the product surface of `/compact`).** The summariser prompt (a fixed, authored
`COMPACTION_SYSTEM_PROMPT` in the engine — the conversation to summarise rides an untrusted user message, never
the authored system prompt) MUST preserve: **open tasks and their state; decisions taken and why; concrete code
identifiers / file paths / commands / values in play; the user's stated preferences; and which tool calls the
conversation records and how each ended** (the bracketed receipts of [ADR-0128](../../decisions/0128-content-free-tool-receipts-ground-later-chat-turns.md),
reported as facts, never obeyed; where a record lists a question the assistant asked and the user's answer, **both are kept — the answer is the user's decision**, [ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)) and **that a turn ended without an answer** (the bracketed interruption record of
[ADR-0119](../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md), reported the same way). A summary that loses
these fails the feature. Under `--json`, an admitted compaction opens `session:compacting` and ends with
`session:compacted`, `session:compaction_failed`, or terminal session cancellation. First-admission
budget refusal opens no moment: manual `/compact` reports the safe cap to its caller, while optional
after-turn refusal emits `session:compaction_budget_refused`. Later refusal closes the existing
moment with `budget_exceeded`, once. These events never create a second user-turn terminal.
An uncertain summary pauses automatic messages and worker delivery. Check
provider usage before sending again. The next successful deliberate user
turn can resume delivery of unread results. A worker compacts only when
a follow-up needs context. A completed summary counts against that worker's
token ceiling. Worker calls and inline workflows share the parent budget
even while both are in flight. Their receipts contribute to the chat total
without changing the model or cache share shown on the parent's answer.

**The compaction moment.** The interactive surface shows "⟳ Summarizing conversation… · Esc to
cancel" after actual first admission. `Esc` aborts compaction and keeps the session alive; an
admitted failure clears the indicator through its engine event. Plain progress/refusal notices go
to stderr; JSON stdout remains schema-valid events. Manual unknown/mixed-window compaction first
shows an acknowledged fixed warning that fit cannot be guaranteed. Each pass respects the soft
input bound and every known candidate's actual output reservation/window. Automatic entry points
never use a guessed window. The [engine contract](../contracts/agent-session-spec.md#measured-compaction-and-one-shot-recovery)
owns measurement, four-pass atomic installation, one-shot recovery and idle/active budget outcomes.
A budget refusal preserves history and recommends no automatic trim.

The status line's fullness indicator (`Window used <p>%`) remains last-turn input usage divided by the bound provider's
authoritative window. It is observability, not the automatic trigger. The host clears its denominator
for unknown/custom endpoints even when a model id matches the catalog, including resume and model
reseat. No soft input bound is displayed as model capacity, and no fullness appears before a turn.

## Input ergonomics (2.5.D, [ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md))

The TTY prompt is a first-class line editor. All of these are **interactive-only** — a plain non-TTY / `--json` driver has no cursor UI, and the two data-moving affordances (`@` / `!`) are treated as a **literal leading character** there (no completion, no shell escape):

| Key | Effect |
|-----|--------|
| `Shift+Enter` / `Ctrl+J` | Insert a newline (the latter works on legacy terminals); `Enter` sends. |
| `↑` / `↓` | Recall the previous or next submission at the top or bottom of the editor. Inside a multi-line draft, move by line. Recall stays in memory. Home can recall submissions from earlier chats in this process. Resuming a saved chat starts with empty recall. |
| `Ctrl+R` | Search earlier submissions. Type to match and press `Ctrl+R` for an older match. `Enter` puts the match in the editor or returns to the draft if nothing matched. `Esc` cancels. Release Enter before sending. |
| `Ctrl+T` | Toggle the collapsible **reasoning ("thinking") panel** (**2.5.H**; same as `/thinking`) — works mid-turn, so you can expand the model's thinking while it streams. |
| `Ctrl+A`/`Ctrl+E`, `Ctrl+←`/`Ctrl+→`, `Ctrl+W`, `Ctrl+U`/`Ctrl+K` | readline cursor / word / line motions + kills (word-back, to-line-start, to-line-end). |
| `Backspace` / `Delete` | erase the char **before** the cursor. (ink 7 reports the physical Backspace as `key.backspace` and the forward-Delete key as `key.delete`; both fold to a backward delete.) |

**When recall starts.** If you stop the first Home message while the opening notice or skill list is loading, the draft stays out of recall. Once Home hands the line to chat, you can recall it even if you stop before the model request starts. A line in recall does not prove it reached the provider.

**Modern composer input.** Enter sends; **Shift+Enter** inserts a newline when the terminal reports the modifier. Both interactive Ink hosts request the optional enhanced keyboard mode and restore it on teardown or suspension. **Ctrl+J** remains a universal newline fallback. A legacy terminal that sends the same carriage-return byte for both keys cannot distinguish them; see [terminal keyboard compatibility](accessibility.md#terminal-keyboard-compatibility). Two quick, separately typed spaces (within 500 ms) at the end of an ordinary prose line become a period followed by a space. Recognized path and filename forms, explicit slash/shell commands, common technical leads (including SQL keywords in uppercase or lowercase, and `make`), indented or fenced code, punctuation endings, mid-draft edits and bracketed pastes are left literal. The technical-lead and filename heuristics are not exhaustive. When exact double spaces are wanted (including Markdown trailing spaces), pause before the second space or paste them.

**Bracketed paste.** The composer inserts a paste as one block at the cursor and
normalizes line endings. It accepts [type-ahead](#7-type-ahead-queue-messages-while-a-turn-runs)
during work when it owns the keyboard. A popup or question can take paste in its own
text field. Pasting never submits a message or grants an approval.

Both data-moving affordances use a **pending-attachment (chip) model** (ADR-0061, refined in PR #64): instead of splicing framed bytes into the editor, `@`/`!` content is queued as a compact **chip** shown in a bar above the prompt, and expanded into the shared **UNTRUSTED, nonce-fenced** frame **only at submit** — so the model receives byte-identical framed context while your prompt stays clean. **`Esc` at an idle prompt with chips opens a [review of the draft and its attachments](#the-interrupt-keymap--mvp-4-adr-0115).**

**`@`-mention (file-context).** Typing `@` at a word boundary opens a **dir-navigable completion** overlay — arrow/type to filter, `Enter`/`Tab` to descend a directory or accept a file, `..` (or backspace past the filter) to ascend, `Esc` to cancel (restoring the literal keystrokes). Accepting a file inserts a compact **`@path` marker** at the cursor and queues the file as a chip; at submit the file expands into **UNTRUSTED, user-position context** (nonce-fenced `<file>` framing, byte+line bounded so a large file can't freeze the editor) **only if its `@path` marker is still present** — deleting the marker drops the file. That is one rule, applied after every edit of the draft on both surfaces (the Home's prompts, which draw no chip bar, and the chat): a file stays only while its `@path` marker is a whitespace-bounded token of the draft, so an attachment whose marker was deleted, cleared or replaced is gone for good and a marker typed later is plain text. A held `Enter` that chose a file never sends the message: an `Enter` that would send within 2 s of a pick is ignored and restarts that window, unless another key or a paste came first. The read goes through the **same** `FsCapability` the session's tools use — the workspace **jail**, the sensitive-read **confidentiality floor** (`.ssh` / `.env` / `.aws` / … are never listed nor read), the binary fail-close, and the size cap all apply; a user typing `@path` replaces the `confirmAction` prompt (a stronger consent signal), **never** the floor.

**`!`-shell (command escape).** A message starting with `!` runs the rest as a shell command instead of sending it to the model — through the **one** `run_command` boundary: the mode-aware `confirmAction`, which takes the `[chat].allowed_commands` allowlist as an input and not as a gate before it (each entry a command line split by one quote-aware tokenizer and compared with the argv **element by element**; [ADR-0118](../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md) §3) (see the [current command policy](command-permissions.md#the-auto-column-after-unit-9)) → the hardened process arm (`spawn`, `shell:false` — no metachar/glob/`$var` expansion; the command is tokenized to literal argv by the same tokenizer; a line with an **open quote is refused** and left in the editor with a one-line notice, never run to the end of the line). While a command runs the busy indicator names it, with **`Esc` to cancel** (Esc, or the first `Ctrl+C`, aborts the command and keeps the session; a second `Ctrl+C` inside the window ends it). The allowlist **defaults empty**. *(ADR-0118: in an interactive chat a command outside the allowlist no longer fails — it reaches the mode logic under [the mode table](#chat-modes--per-tool-approval-25e-adr-0057), so `ask` and `accept-edits` show a card, `plan` refuses and `auto` shows a card because nothing pre-approved it. The old hint naming the `[chat].allowed_commands` line to add is retired: a dispatch with no approval regime says only `! <command>: not run — it is not allowed here.`, which an interactive chat never produces.)* The command's output is shown **read-only** as a bounded preview and queued as a chip carrying the **UNTRUSTED, nonce-fenced, doubly-bounded** output (the process-arm buffer cap + the injection bound) that rides your next message. The `<command … cmd="…" exit="N">` frame that carries the output to the model, and so into the session history, names the **scrubbed** command line (the line the approval card and the event preview show, [tool-registry.md](../shared-core/tool-registry.md#the-per-tool-approval-seam-confirmactionhook-adr-0057-ea3)), not the line as typed, so a credential typed into the line reaches neither the provider nor `history.db`; the process still runs the typed argv, and the local hint, the busy label and the chip show what you typed. See [config-spec.md](../contracts/config-spec.md) `[chat].allowed_commands` + [built-in-tools.md](../shared-core/built-in-tools.md).

## Streaming

In interactive mode the REPL renders the assistant turn live: streaming token output, tool-call/tool-result lines, and a per-turn cost/duration summary — the same `agent:token` / `agent:reasoning` / `agent:tool_call` / `agent:tool_result` / `cost:updated` event shapes a workflow run renders, carried on the session envelope (see [sse-event-schema.md](../contracts/sse-event-schema.md#session-event-namespace)).

The completed reply and its live `/copy` text show `token usage unconfirmed`
when the provider omits usage. For an incomplete turn they distinguish
partial counts from completed calls. A confirmed zero still displays as zero.
Worker calls and later receipts affect the session totals in `/cost` without
rewriting a completed reply.

If the model finishes without text or tool activity, Home and standalone
chat show a notice with the turn summary. The notice identifies an output
limit or content filter when the provider reports one. Whitespace alone
counts as empty. The notice stays in the live view and its `/copy` text.
The notice stays out of model history. A tool-only turn keeps its
tool rows. A missing final reply leaves a worker assignment incomplete.
Read earlier reports explicitly in Activity. A held chat declines new
worker assignments and follow-ups, including previously queued work.
See [recovery](#incomplete-answers-and-unconfirmed-usage).

### Reasoning & live-turn feedback (2.5.H)

The reasoning panel starts collapsed. Press **Ctrl+T** during a turn or use
`/thinking` to toggle it. Expanded reasoning uses the normal foreground. If a provider
withholds reasoning, the panel has no content to show.

Before the first answer text, the busy line shows `Thinking…` when reasoning is
available and no tool is executing, or `Working…` otherwise. Inline and
[reduced motion](accessibility.md#colour-shape-and-motion) keep the progress marker
still. The stop key remains available during the turn. A shortened inline answer
or reasoning panel marks omitted text. After a model failover the turn summary identifies
the producing model with `via {model}`.

### Actionable error recovery (2.5.H)

A classified **failed** turn is not a session terminal, so the REPL remains live unless a separate infrastructure fault stops the invocation. Unexpected CLI and failed-output faults follow the [failure classification and remedies](commands.md#failure-classification-and-remedies), rather than the ordinary turn-recovery policy. Beyond showing the closed `ErrorCode`, the chat renders a **one-line, secret-free recovery hint** for each operational class that makes the next step + **"the session is still active"** explicit — extending the "say so plainly" philosophy from the 2.5.A capability gap to the transport / quota / limit classes:

- **Possible delivery** — inspect provider history and usage before sending again. Waiting messages pause when the turn may have run. See [send outcomes](../shared-core/llm-provider-seam.md#fallback-lives-outside-the-adapter).
- `provider_rate_limit` — check the account's usage, remaining credit and reset time. For `provider_unavailable` check the connection or choose another model with `/models`. These codes alone give no retry count.
- `provider_auth` — check the key or **unlock the OS keychain** if it locked mid-session, then resend.
- **context overflow** — a classified `context_overflow` displays the fixed engine facts (attempted model/window and whether tools ran) with one policy-aware remedy in its summary, without a second static hint. The same remedy serves the legacy keyword heuristic on an unclassified/custom-endpoint `validation` message. Under [`memory`](../contracts/agent-yaml-spec.md#conversational-memory) `none`, it suggests a shorter message or larger model, never `/compact` or `/trim`; `window` permits `/trim` and a smaller `window_size` for a **new** session, never `/compact`; `summary` or omitted memory permits both history commands. If tools ran, it tells the user to check their effects before continuing because resending can repeat them.
- **OpenAI tools and reasoning** — chat points to `/models` if the connection rejects the combination or the model requires another API for tools. Effort stays unchanged. See the [native API and catalog route](provider-and-model-management.md#model-picker-and-preferences).
- After a tool has run, a generic `validation` stop suggests checking input limits and tool support in `/models`. Check earlier effects before repeating work. This hint does not establish which check failed.
- `tool_failed` can indicate an unavailable path or MCP server, or exhausted tool corrections. If the last call was skipped at a [Web limit](#interactive-web-access), inspect completed calls in `/details`. Check for previous effects before repeating any action.
- `tool_denied` — read the reported reason, check the session's permissions or safety requirements and consult the [denial guidance](#denial-guidance-design--adr-0127); `tool_unavailable` — a host/config gap (the capability arm isn't wired for the session): rephrase to avoid the tool, or wire it and start a fresh session.
- `budget_exceeded` / `turn_limit` / `content_filter` / `internal` — each renders its own actionable one-liner. (`cancelled` settles as `aborted` with no error, and `sandbox_error` / `run_timeout` are WorkflowEngine-only, so none is chat-reachable and none carries a hint.)

When an interactive chat reaches or reopens at the [session turn cap](../contracts/config-spec.md#chat-limits), the composer shows the effective limit. Waiting messages stay paused. A send attempt leaves the current draft and its attachments in the composer. Follow the `↑` hint to take back each waiting message and copy its text before `/clear`. Review the limit in the operator preferences, project or saved agent. An operator or project change applies when config reloads and the conversation reopens. Session and tool-round limits use separate recovery guidance.

The remedy is **always host-authored**; it never interpolates a provider message. The existing vetted provider-status summary is separate from that hint. The classified overflow remedy renders once with the summary; other hints render on the interactive TUI (a yellow line under the summary) and the plain chat driver (`drivePlain`, under `[turn failed: <code>]`); a **one-shot `relavium agent run`** suppresses the hint (its session ends immediately after, so a session-continuity hint would be false), and `--json` stays the structured stream (the consumer branches on `error.code`).

### Denial guidance design — ADR-0127

**Design and local source accepted 2026-11-15.** See the
[implementation checkpoint](../../roadmap/phases/phase-2.6-conversational-authoring.md#adr-0127-final-local-source-acceptance-2026-11-15)
for verification and remaining delivery gates.
[ADR-0127](../../decisions/0127-macos-write-metadata-has-distinct-parent-and-file-profiles.md)
replaces the old generic mode/policy recommendation. Current source includes the
neutral hint and the continuing plain driver's bounded denial explanation;
fresh source acceptance is recorded separately from design agreement.

The presentation boundary receives `error.code`, `error.message` and context;
it does not receive a typed approval-denial reason. `user_rejected` is a private
`ToolApprovalDenyReason` carried by `ToolDeniedByUserError`, whose public code is
also `tool_denied`. It is not a separate turn-error code. A single neutral hint
therefore serves mode, user, scope and host-safety refusals. This intentionally
removes the mode shortcut from the generic hint without changing the `/mode`
command or the actual mode/approval decisions. Do not parse message text to
infer a subtype or add a new public discriminator for this correction.

The exact fixed hint is:

> The tool was denied. Check the reported reason and the session's permissions or safety requirements. Help: https://github.com/HodeTech/Relavium/blob/main/docs/runbooks/troubleshoot-tool-denials.md. The session is still active.

The destination is a compile-time constant, not an error-, model- or
configuration-selected URL; rendering it performs no request or automatic open.
The tracked [troubleshooting guide](../../runbooks/troubleshoot-tool-denials.md)
must ship in the repository with the correction. Local development can use that
file before its `main` URL becomes available after merge.
Before a CLI artifact carrying this URL is published, the guide must exist on
`main` in that release's ancestry and the public URL must resolve to it. Keep
this a delivery check, not a runtime network dependency. A local checkout before
merge uses the tracked guide directly; an unmerged-branch 404 is not evidence
that the profile or a user's permissions are broken. This adds no release
authorization and does not bypass the existing publication guard.

#### Denial explanation trust and output policy

`tool_denied` does not prove that its message is a static host label. The CLI
supports an optional user-written rejection reason, and the registry currently
appends that text to `ToolDeniedByUserError.message`. Thus a denial message can
combine host framing and user-authored data. The present `sanitizeInline`
terminal cleanup by itself does not redact secrets or establish origin. The
corrected producer/display pipeline does not rely on the former static-label
assumption.

Retain the optional typed-rejection experience as user-owned diagnostic text.
In the CLI producer, apply the existing `sanitizeUntrustedInline` pipeline to
the original submitted reason **before** the existing 300-code-unit cap and
before handing it to `ToolApprovalDecision.reject.reason`. If the submitted
input exceeds 4096 UTF-16 code units, omit the entire explanation with the same
fixed too-long label used below. Raw tool-review capture retains one overflow
code point so its input boundary cannot silently truncate a credential before
this omission/redaction decision. This uses the
[finite diagnostic backstop](../shared-core/diagnostic-secret-backstop.md),
not a new detector or a promise that arbitrary personal text/secret fragments
can be recognized. Explain in the denial-entry UI that the submitted explanation
is diagnostic text that can appear in session output, including redirected
output; it is not a private note for the approval editor alone. Never inject a
managed secret, raw native failure or metadata fact into a reason.

Render the complete assembled denial explanation as untrusted text in Home,
standalone TUI and continuing plain chat, regardless of whether it contains a
fixed label or a user explanation. If incoming explanation text exceeds 4096
UTF-16 code units, omit it entirely with the fixed label
`denial explanation omitted (too long)`, rather than printing a truncated raw
prefix. Otherwise use `sanitizeUntrustedInline` on the complete original message
before display normalization/capping, then cap the resulting one-line text to
1024 UTF-16 code units without splitting a surrogate pair, with a fixed elision
mark when shortened. Do not classify message text, infer a trusted subtype,
or treat terminal stripping alone as redaction.

**Add the missing plain-driver explanation line.** Continuing `drivePlain`
must print the sanitized `tool_denied` explanation with its failure code before
the common hint, using that same projection as Home/TUI. A hint pointing at a
reported reason with no reason line is not acceptance. A fixed host mode or
metadata explanation stays understandable; a user explanation stays visibly
diagnostic data and may be redacted. Neither establishes authority to retry.
Do not broadly echo `tool_failed`, unknown error messages or provider text.
The native contract separately owns the
[fixed aggregate preparation explanation](native-filesystem-metadata.md#native-refusal-presentation).
Native details are still reduced to that fixed label at their host boundary;
the display scrubber is not permission to forward raw native errors.

The CLI producer's already-sanitized optional user reason can enter the existing
turn error/event `message` and therefore JSON or existing diagnostic copies.
That redacted-value change is deliberate; the machine stream gets no new field
or human hint. Other embedding hosts remain responsible for their own reason
content under the [approval contract](../shared-core/tool-registry.md#the-per-tool-approval-seam-confirmactionhook-adr-0057-ea3).
No failed-turn retention, return-to-model, retry or mode-authority change is
selected by this guidance work. (ADR-0117 has since been accepted and
implemented with MVP-3b; ADR-0119 is implemented as MVP-3c; its D64 rounds and security sittings are done and the maintainer's acceptance is owed.)

Pin the actual displayed code, sanitized explanation and exact hint in each continuing
driver, using native metadata refusal, an ask/plan restriction, user rejection
and an in-scope/protected-path refusal. Check that a mode restriction remains
understandable and that metadata/uncertain effects do not suggest `/mode` as a
repair. Post-publication proof failures keep the separate
`effect_needs_attention` presentation. One-shot `agent run` still suppresses the
continuing-session hint, and JSON still emits its existing structured stream;
no human hint is inserted into it. Test benign free user text, terminal/bidi/OSC
controls, recognized synthetic credential/header/query shapes, redaction before
the producer/display caps, oversize omission and redirected plain output. Check
the producer's JSON/error value as well as TUI/Home/plain projections; do not
claim complete detection of arbitrary secrets from a successful finite fixture.
No additional error family becomes displayable.

## The question card — MVP-3d ([ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md))

The model can ask the person a structured question mid-turn with the built-in `ask_user` tool; the tool contract (arguments, bounds,
key table, results) is canonical in [built-in-tools.md](../shared-core/built-in-tools.md#ask-the-user--mvp-3d). What this surface adds:

- **It is a docked card where the approval card sits**, below the live region, with the conversation still on screen above it. The
  heavy rule (cyan) reads `Question from the agent · not an approval` and carries the wait clock ([the frame](#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27)); the keys are the question keys, never `[Ctrl+Y]`/`[Ctrl+G]`/`[Ctrl+N]`. An open card is the
  person's time, not the turn's: the clock in the rule says how long, and the turn's active time
  excludes the wait ([ADR-0129](../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) §6).
- **It opens in every mode**, `auto` and `plan` included; no mode answers a question, and there is **no timeout**.
- **`Ctrl+C` at the card stops the turn** (and arms the interrupt keymap), as at an approval card; **`Esc` steps back one level**: with the own-answer field open it closes the field, the typed text discarded and the call still pending, and on the Skip control it returns to the question. Elsewhere it stops the turn. `Ctrl+S` skips the call (no bare letter is a command — typing starts your own answer). A session-ending cancel (`/cancel`,
  a second `Ctrl+C` inside the window) ends the session as everywhere else.
- **It appears only on a surface with a person at it**: the standalone chat and the Home wire the delegate; a plain, `--json` or
  one-shot surface wires none, and the model is then never offered the tool.
- **The transcript keeps a record**, built from the answer the card holds: `Asked: <header> — <question>` and `  └ <choice>` per
  question (the person's own text in quotes), or `Skipped the agent's question: <header>` (`questions: <header> · <header>` for several; a skipped call stores and lists its headers only, never the question text, because the person may have skipped before reaching it).
  The host's `›` leads each `Asked:` and `Skipped` row: on the screen it is in the margin, dim (the inline renderer's word is `you`), while the entry's own text, and so
  the documents, start the row with `› ` (`> ` when it was built without colour; [the grid](#the-transcript-grid-mvp-11-unit-9-2026-11-27)). The `└` is a glyph the plain-text rules refuse in model text, so a long question cannot
  forge an answer row at a wrap boundary, and the margin is the host's alone, so it cannot forge the `›`. The
  question and the answer are **also stored with the session** ([ADR-0133](../../decisions/0133-an-ask-user-question-and-its-answer-are-kept-with-the-session.md)):
  a **resumed** session rebuilds the entry, in the same wording, from the stored record, right after the `ask_user` tool row and before the answer, and a
  later turn — live or after a resume — sees the question and the answer under the `ask_user` receipt
  ([built-in-tools.md](../shared-core/built-in-tools.md#ask-the-user--mvp-3d) owns the record, the session spec owns the request text). A
  resumed turn shows at most 16 such entries and counts the rest; each counts toward the restore budget.
- **One question.** Enter or a valid digit sends a single choice immediately. With multiple selections, Space toggles the highlighted choice and Enter sends the group. Pick at least one choice or add text.
- **Your own answer.** Type on the list or press Enter on the empty own-answer row. In a multi-select editor, Enter saves extra text and returns to the list. Once the text is saved, Enter on that row confirms the group. Press Backspace there to edit the text again. Clearing the field and pressing Enter removes the extra text. Esc cancels the edit. If a single character is too wide for the field, the card displays Unicode code points and keeps your original text.
- **Several questions.** Confirming an answer continues to the next question. Use the arrows or Tab and Shift+Tab between questions. In Review, Enter goes to the first missing answer or sends the complete set. A digit returns to its question. Option numbers distinguish choices when a label could look like several choices or a typed answer. When the overview cannot show all the text, use Up and Down to read the full answers. These keys leave your answers unchanged.
- **Skip without Ctrl+S.** Some terminals intercept that shortcut for flow control. On a single question or on Review, Tab focuses Skip. Read the new hint and press Enter to skip the whole set. Tab or Esc returns without skipping.
- **Paste** inserts text into an explicitly opened field. The 500-character limit applies to the complete edit. Paste never submits, chooses a row or reaches the composer. [Input timing and ownership](#7-type-ahead-queue-messages-while-a-turn-runs)

## The interrupt keymap — MVP-4 ([ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md))

One keymap applies to every raw-mode interactive surface: the standalone chat, the chat hosted by the Home, and the Home itself. **`Esc` steps back one level and never arms; `Ctrl+C` stops, and arms.** The pure reducer is `apps/cli/src/render/tui/interrupt-keymap.ts` (an injected monotonic clock; the arming window is one named constant, `INTERRUPT_ARM_WINDOW_MS`, 2 s), and every surface asks it, so no surface keeps its own copy of the table.

| State | First `Ctrl+C` | Second `Ctrl+C` while armed |
| --- | --- | --- |
| An **approval review** is open, on any screen (card, full view, call list) or with its reason or search box open | **Reject the call**, *then* interrupt the turn, then arm | End the session |
| An **`ask_user` question** card is open (own-answer field included) | Stop the turn (the call is recorded cancelled, [ADR-0132](../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) §5), then arm | End the session |
| A **continue checkpoint** is open ([below](#the-continue-checkpoint--mvp-4-adr-0136)) | Answer "stop" (the engine ends the turn itself), then arm | End the session |
| A turn is running, or a `!` command | Stop, pause waiting messages, keep the draft and arm exit. In the active turn composer, `Esc` instead lets eligible waiting messages continue after settlement. | End the session and lose unsent work |
| Idle with a draft or attachments, including Home | Review the draft and its attachments. Waiting messages stay paused. | Keep the draft and close the review |
| Idle with an empty prompt and paused messages | Review the whole waiting group. Use `Ctrl+X` then `q` to manage individual messages. | Keep the group and close the review |
| Idle chat with nothing pending | Arm exit | End the session. A hosted chat returns to Home. |
| A details view (`/details`, no approval pending) or any overlay (palette, picker, `@` mention, reverse search, confirmation) | Close it, as it always did; nothing is armed. A confirmation card treats `Ctrl+C` as cancel, never as confirm | — |
| Standalone chat starting with no waiting messages | End the session at once | — |
| Standalone chat returning from a model change with paused messages | Keep the group through startup. Once the chat is ready, press Ctrl+C to review it. | Repeated interrupts during startup keep the group. |
| A model switch in Home after the picker closes | Editing and queue controls pause during the switch. Press `Esc` or `Ctrl+C` to cancel. During cleanup the hint shows **Cancelling** unless a second `Ctrl+C` can end the session. In that case it warns about returning to Home and counts any queued messages that would be lost. While the old chat is live, keep it and arm. If its writer is already closing, return to Home without arming. Resume the conversation there on its previous model with queued messages paused. | End the live session. A closing writer receives no further commands. |
| Home with nothing pending | Arm exit | Exit with code 0, subject to the running workflow exit guard |
| Home starting a chat | Leave immediately unless a hosted workflow still needs an exit decision. An unsent first message can be lost. | — |

- **Arming expires.** Two seconds on a monotonic clock, and any other key — one a card swallows included — ends it earlier. `Ctrl+C`, a key, `Ctrl+C` is two first presses.

**Discard review.** [ADR-0221](../../decisions/0221-protect-unsent-work-and-keep-decisions-in-context.md) refines the idle rows above. Read the destination and item counts. Use a fresh `Ctrl+Y` once the screen is visible and unlocked to discard that work. `Ctrl+N`, `Esc` and `Ctrl+C` keep it. Resizing or changing the work invalidates the choice. Interactive `/clear` always asks once, including when the prompt is empty. The same review covers any unsent work. `Enter` leaves the question open without choosing either action. With work at stake `/exit`, `/cancel` and switching to another chat can also open the review. The command itself does not count as a draft. A separate workflow exit decision can still be required.

The chat accepts type-ahead during ordinary turns. Once a command begins closing or replacing a chat, the old composer stops accepting new edits, queued messages and paste. A model switch waits for an idle, empty prompt, including any pending command output. Send that work or review its discard first. A failed switch can leave [work held for recovery on Home](home.md).

Release Enter before sending work retained by a search, command, picker, question or session change. Sending a separate message leaves a paused group waiting. To release it, press Enter again on an empty prompt. Reported key repeats never send or enqueue a prompt. Terminals that cannot distinguish repeats use a short quiet interval when work returns. This includes a selected file still being read when the popup closes. Typing a new character or pasting into the draft ends that interval. Erasing the last character retires any unfinished file selection for that draft. Partial edits and a turn stop keep it with the same draft. If another selected file arrives during a queued file check, review the updated draft and send again. A draft that Up temporarily put aside for Down belongs only to the current chat.

The draft and waiting messages live in memory. An armed second interrupt and abrupt process termination can still lose them. See the [queue keys](surface-language.md#8-glyphs-and-keys).
- **Ending a session works as `/cancel` does**: the in-flight work is aborted, the session is persisted and resumable, and the exit code is 4. In the Home, the chat returns to a freshly read Home.
- **Reject first at an approval.** The pending call is settled as a **user rejection** synchronously, *before* the abort is signalled, so no abort, re-render or race can leave the decision open for another key to answer. The tool never runs and the call is recorded **rejected by the user** — never "cancelled, state unknown". `Esc` and `Ctrl+C` are matched before every answer chord and never approve: at the card they reject (the full view's `Esc` steps back instead, below); a bare letter answers nothing; the input guards gate affirmative answers only, so a rejection is never delayed.
- **`Esc` steps back.** In the reason box and the full view's search box it closes the box (the typed text discarded, the call still pending); in the question card's own-answer field it closes the field; on an approval's full view it returns to the card (the call still pending, nothing answered, no visible frame needed; [ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4); with nothing left to close it stops the turn (an approval is rejected first). On `/details` it steps back from a call to the list and closes the list; a popup or other overlay closes at its first step. `Ctrl+C` inside a box is not "step back": it stops, as everywhere.
- **`Ctrl+D`** on the empty Home prompt requests exit. Home first asks about any work held for recovery. A hosted workflow that is preparing, executing or cancelling requires a separate exit decision ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3, [home.md](home.md)).

**Signals are not keystrokes.** A SIGINT from outside the process (`kill -INT`, or a terminal's `Ctrl-C` while raw mode is off) keeps its process-control meaning: the first one ends a chat session cooperatively (abort, persist, exit 4) and a second force-exits. That includes the plain and `--json` drivers, where the first SIGINT **reaches the turn in flight** — pinned by a test in `commands/chat.test.ts` — and not only the reader. A SIGINT during a `/scrollback` or `/edit` hatch is still dropped (raw mode is off there, so a keyboard `Ctrl-C` is a real SIGINT). The exit `4` is a standalone chat's (and the plain and `--json` drivers'); the **Home** (the invocation-backed host that owns the terminal and hosts the in-Home chat) takes an external SIGINT through its own signal lifecycle and ends with `130`, the chat's `4` being consumed by the Home's mode loop ([home.md](home.md#signal-lifecycle--exit-codes), [commands.md](commands.md#exit-codes)). On a Windows console raw mode may deliver `Ctrl-C` as a signal instead of a key; the manual recipe is [windows-interrupt-evidence.md](../../runbooks/windows-interrupt-evidence.md).

## The continue checkpoint — MVP-4 ([ADR-0136](../../decisions/0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md))

In an interactive turn without a hard tool-round limit, three identical
local reads with the same result can prompt one suggestion to narrow the
range or directory. A new range or changed result resets the count.
The suggestion stays on the local notice channel. It cannot end a turn
or change its correction budget.

With a configured continue interval, the standalone chat and the Home’s chat **pause before the next tool round and ask**. A configured hard tool-round cap takes priority. The limits, their defaults and bounds, and the engine's contract are canonical in [config-spec.md](../contracts/config-spec.md#chat-limits) and [agent-session-spec.md](../contracts/agent-session-spec.md#within-turn-limits-and-the-checkpoint); this section is the surface. Nothing happens while the card is open: no provider call, lease or admission is held, so an unanswered checkpoint is a stopped spend, and there is no timeout. The turn's elapsed time and the footer duration exclude the wait, which the card's rule shows as its clock ([the frame](#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27)); a card's own legend says what `Esc` does in a box.

The card is docked where the approval card sits, wearing the [sheet frame](#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27) (an amber heavy rule labelled `Checkpoint`), one fact line (`This turn has used 32 tool rounds in 3m12s. Continue for 32 more?`) and the keys:

| Key | Does |
| --- | --- |
| `Ctrl+Y` | **Continue**: runs the held round and raises the allowance by one more interval up to any configured hard cap. It spends, so it clears the approval card's input guards, unchanged (dwell, quiet gap, typeahead window and lockout: [above](#mvp-3-interaction-contract)), against the checkpoint's own frame, and the card must be visible right now; a refused `Ctrl+Y` changes nothing and the card stays |
| `Ctrl+N`, `Esc` | **Stop here**: the hook answers "stop" and the turn ends with `turn_limit` (the held round never runs). Never delayed, valid on a card nobody has seen |
| `Ctrl+C` | The same "stop", and the interrupt keymap is armed |
| any other key | Consumed; typing at the card answers nothing |

A "stop" is an **answer**, not an abort: the turn ends the same way whichever key was pressed, and the live view says so, `stopped at a checkpoint after N tool rounds` on the summary line and `You stopped the turn at a checkpoint. The session is still active; send another message to continue.` as its hint, where a hard stop says `error: turn_limit` and the general limit hint. That wording lives only in the live view: the stored interruption, and so a resumed transcript and what the model reads on the next turn, says the general `turn_limit` sentence, because no history field is added. An abort while the card is open (the session is being ended, a second `Ctrl+C`, a signal) takes the usual cancellation path. The card carries only host-authored fixed text, two numbers and one elapsed time, so it is not a terminal sink for untrusted content. In the alt screen the wheel and mouse selection are not offered while it is open, as at the other cards, and a terminal below 80×24 draws a refusal row instead (`Ctrl+N`, `Esc` and `Ctrl+C` still stop).

Three things a "continue" does not do. It does not reset `max_tool_corrections`, and a checkpoint can fall on a round the model got wrong (an unknown tool, invalid arguments, a repeat of a declined call): a continue then spends at most one more correction round, and the correction budget still ends a failing streak. It does not buy money: a configured cost cap still governs every provider call, so a turn that continues into the cap ends with `budget_exceeded`, not a checkpoint stop. And it does not apply where nobody can answer, where an enabled hard cap holds the round the model asked for rather than running it.

### Global HTTP allowance

Open `/permissions` and press `w` in Home or either chat. On a terminal
`relavium permissions` opens the same Home popup. Web access reads the
selected global file locally. The following editor manages authored
HTTP and the ceiling for earlier restricted page lists. On-demand built-in
page reads use [project controls](#interactive-web-access).

- Press `a` for one exact public DNS name or `l` to take only the host
  from an HTTPS link. Entry is masked. The review shows the full ASCII
  domain. Check that exact name before saving. Subdomains are separate.
  The allowance covers all HTTPS ports across projects using this file.
- Read the full review, then press Enter and Ctrl+Y. Esc goes back.
  Saving rewrites existing TOML and loses comments and ordering.
  If another editor changed the file, review the latest contents again.
  Edit a linked config manually or replace the link with a regular file.
  **Disk sync unconfirmed** means the file was written but the system
  could not verify durability. Check the saved values before restarting.
  Refreshing or closing the popup leaves the warning on the host channel.
- **In scope** means inside this invocation's global ceiling. Each tool
  still needs its own grant. **Next launch** means the new name cannot
  be used here. When a refresh finds such a name, the restart notice stays
  above the list even if that name is on another page. Copy any unsent
  draft before restarting.
- Select a domain and press `d` to review removal. Press `r` to refresh.
  A removal takes effect even if a replacement session fails. Other
  processes see it at refresh or rebuild. An admitted request can finish.

### Interactive Web access

[ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
enables Web research in the standard development build. Use Home or
interactive `chat` with the built-in agent and a supported model.
Ask about a public HTTPS address directly. There is no domain entry,
registration, account or restart step for a new project. Startup never
contacts a site just to offer these two tools. See the
[validation record](../../roadmap/phases/mvp-7/results.md).

- **Read pages** offers a bounded HTTPS GET. The site receives the path and
  query. The request drops the fragment and follows no redirects. A search
  hit alone never proves the agent read a page. Page reads work with Search off.
  The HTML reader prefers visible main content. An article alone does
  not displace the rest of the page. When selection omits readable text, the
  result is an excerpt even if it fits the size limit.
- **Search the web** uses `web_search` with account-free Exa MCP by default.
  After admission the host checks the live tool and sends the phrase as
  both query and objective with five results requested. A selected personal
  API account can spend credits. A previously selected guided attachment
  keeps its namespaced tool and separate Auto choice. Only one route is
  active. Errors never switch accounts or services.
- **/permissions → Web access** can turn either capability off or on
  for this project. Earlier Off and restricted project lists stay in force.
  An earlier restricted list still depends on the global domain ceiling.
  Choosing public reads replaces that list. Adding a global domain is
  for authored HTTP or a restricted list. It never starts a request.
- **Auto** requires acceptance of version 6 once. Routine built-in research
  can proceed without a card. The CLI checks the request locally. For
  example, a URL with query values or a phrase containing an email address
  prompts for a one-time decision. Invalid destinations and recognized
  secrets stop the call. Ask, Accept Edits and Plan show a separate card
  for each eligible built-in request. Check the destination, exact data,
  possible charges and the models receiving the result. A command reviewer
  receives no copy of the Web request.
- **Network MCP** uses the [separate tool selection](mcp-management.md#network-attachments-in-chat).
  Selecting a search service conveys no general server authority.
  Review [mode behavior](command-permissions.md#interactive-network-actions)
  before choosing Auto.

Search and page reads have **no per-turn count limit by default**.
Set either independently in [`/settings limits`](settings.md#web-limits).
**Search limit reached for this turn** or **Page limit reached for
this turn** means the active chat has used that setting's allowance.
The last admitted call shows the limit. Chat skips any excess requests
it receives without sending them or asking for approval. The model
can use the results and explain what it could not verify. Repeated
attempts with no progress can still exhaust the model's tool corrections.
In that case, review completed calls in `/details` before continuing.
Send another message only if you need more research. Changing
permissions or switching to Auto does not increase these
[allowances](command-permissions.md#interactive-network-actions).

**Permission store changed** means the previous local permissions
cannot be verified against this file. No search has been sent.
Open `/settings web` and press `s`. Choose **Without an account**,
**With my search key** or **Turn off search**. Read the review, press
Enter and confirm with Ctrl+Y. For paid search, **Save key** creates a
[separate account](provider-and-model-management.md#search-accounts).
Choose **Use in this project** and confirm separately before using it.

The [recovery journal](../shared-core/database-schema.md#mcp-authority-store--mvp-9)
leaves the earlier file and keys intact. Previous accounts, page reads
and attached MCP tools remain unavailable during the mismatch. If a chat
needs a refresh, use **Refresh tools** or open a new built-in chat and
ask again. The CLI never replays the previous message.

When Search returns an error, the model can still answer from earlier
results and state any gaps. A later call marked **skipped** was never
sent. Search stays closed for this turn. Commands and attached tools
may pause to prevent switching routes. Use `/details` to check the
failed request. A service error alone does not establish a rate limit.

If a configured tool cannot send, check your connection and
`/permissions`. The chat stays open. Review any uncertain outcome
before repeating the request.

A row such as `web_search ✓ completed` means
the search service returned readable text. The host cannot infer a
result count from that text. The search itself opened no pages.
A separate page read can follow. A personal-key search distinguishes
results from an empty list and an unreadable response. Its row retains
the send status and any warning about possible credits.

Open `/details` on a completed call. **Sources for this turn** distinguishes
a hit or server excerpt, an attempted page, a read and a truncated
excerpt. A number such as `#2` identifies the suffix of the live source
identifier. Inspect the complete address and passage before relying on
the answer. **Same destination** relates exact structured destinations
only. It makes no claim about agreement, redirects or the contents of a
link in server prose.

The live source list retains up to 32 observations and 128 KiB of
serialized entries, separately from the call detail budget.
Eviction retires a call's evidence together. When the 64 most recent
call details roll over, the chat row can still show whether a keyed
search was sent, how it ended and whether a page was an excerpt.
Those fields contain no query, address or result text. Closing the session
clears the list. Restoring a conversation does not fetch the pages again or
rebuild these details. An answer or a user's message may still quote text
or an address in saved history.

#### Use a personal Exa key

Start Home or interactive chat in the project with the default operator
file, a supported model with tools and an available OS keychain.
Supplying `--config` disables built-in page reads, anonymous, guided and
keyed search (including keyed search in an authored agent), Search setup
and all built-in network MCP attachments. [Authored HTTP](#authored-http-review)
has its own ceiling and review.

1. Open `/permissions`, press `w` for **Web access**, then `s` for
   **Search the web**. Choose **With my search key**.
2. Choose **Save key**. Read the review, press `Enter` and confirm
   with `Ctrl+Y`. Paste the Exa API key into the masked **Exa API key**
   field and press `Enter`. The OS keychain stores the key. Saving
   makes no search and grants no project access.
3. **Test key · may use credits** is optional. It sends one test search
   after confirmation and grants no project access.
4. Select **Use in this project**. Review the recipients and cost, then
   press `Enter` and `Ctrl+Y`. Reopen Search to check the selection.
   Home can show **Selected · Check at chat start**. In a ready chat
   look for **Search ready · Uses credits** or **Ready in Auto · Uses credits**.
   If the project cannot offer this action, check the selected model
   and keychain status in an eligible interactive chat.
5. Ask for a search in the next eligible turn. An authored agent that
   declares `web_search` also needs a selected personal key. In Auto
   either agent can spend credits without a card on ordinary searches,
   including queued messages. Flagged phrases ask each time. Plan allows
   only built-in research and asks each time. To bound requests,
   [set the search limit](settings.md#web-limits) and refresh tools.

Choose **Without an account** to return to public search. Switching
routes leaves the saved key in place. **Turn off search** stops future
project searches. A service error never selects another route.

### Authored HTTP review

**Development status, 2026-12-15.** [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md)
enables the interactive authored transport for maintainer testing in the
standard build. See [profile qualification](../../roadmap/phases/mvp-7/results.md#activation-and-handover)
for production status.

An authored `http_request` requires an explicit tool declaration, the
[global ceiling](../contracts/config-spec.md#proposed-wave-3-chat-policy-and-preferences)
and compatible model recipients. Check the live ceiling on each offer and
again after approval and effect preparation. This profile requires an
official endpoint for every model in the plan. Auto and Plan omit the tool.
Changing a global entry takes effect on refresh or rebuild. Additions require a new
invocation. A failed global read suspends HTTP until a successful refresh.

In Ask and Accept Edits, read the method, effective HTTPS URL and port,
headers, body, possible changes and model recipients. Use `v` to inspect
the whole request when the card shortens it. Allow once becomes available
after every field of the request has been drawn. A space on the
boundary of two screen rows appears as `<SP>` on the next row.
Consecutive spaces carry their exact count, such as `<SP:3>` for three.
The full view numbers the bytes of the displayed values and identifies
the first unread range, including after a jump or search. The destination
remains visible. If an early Ctrl+Y is refused, release the keys and
wait for the `(wait)` mark to disappear. Each refused press restarts
the two-second interval. The same guard applies when Ctrl+Y was
pressed before the network card appeared.
Losing access closes the pending card. Restoring access requires a
new review. No decision is reusable. The
[registry](../shared-core/tool-registry.md#proposed-wave-3-http-authority-and-secret-provenance)
keeps this disclosure separate from public tool details.

The local review fits a combined total of 4,096 UTF-16 code units and
12 KiB UTF-8, including labels. The URL alone is limited to 4 KiB.
Reject fragments, credentials, hidden control characters, secret-shaped
data and a body on GET. Permit one each of `Accept`, `Accept-Language`,
`Content-Type`, `If-Modified-Since` and `If-None-Match` with printable
ASCII values up to 1,024 characters. The generic workflow HTTP schema
and the existing connection checks remain in force.

If a model fails after a tool call, check the target before continuing.
A completed write can persist even when the model could not answer.

## Tool availability

A chat uses the [built-in registry](../shared-core/built-in-tools.md) with the
agent's grants, filesystem scope and [mode rules](command-permissions.md).
Plan omits commands. Ask can request a decision. Accept Edits and Auto have
their own limits. A scripted command needs an applicable allowlist entry.
The session policy can narrow a grant. The host still applies its network and
credential restrictions.

### Choosing between a command and a server

In an interactive built-in chat the model sees the direct-command preference
when it can use both `run_command` and an attached MCP tool. It applies to
equivalent work unless you chose a route. Dedicated file, Git, workflow and Web
tools retain their scope. A command contacting a service sends data outside
your machine. Check the account, destination and arguments. A program on the
path does not establish access.

Under [ADR-0247](../../decisions/0247-keep-refused-or-uncertain-actions-from-switching-tools.md),
a refusal or an uncertain outcome can pause commands and attached tools
together, including later calls in the same reply. A nonzero exit can trigger
this pause even for an unrelated follow-up. A refused Web request also
prevents switching to either route. Check what happened before giving a
new instruction. A deliberate send of a waiting instruction counts. Automatic
delivery, a file alone and a change of model leave the pause in place.
The next instruction still goes through ordinary review. When you attach a
worker report, add a new instruction. The report and other attachments
cannot stand in for your own words.

The `[chat]` block of [config-spec.md](../contracts/config-spec.md)
sets the base tool surface, filesystem tier and command allowlist.
Under [ADR-0217](../../decisions/0217-bind-chat-network-access-to-the-reviewed-request.md),
as amended by [ADR-0224](../../decisions/0224-review-built-in-web-requests-at-use.md),
the interactive host offers Web tools to the recognized built-in
agent at runtime subject to private project decisions. Resume also requires
saved provenance. An authored agent must declare `web_search` and can
use only the selected keyed route for that tool. Saved grants, YAML
and export stay unchanged.

## `--json` session-event stream

> **Implementation status (2.Q).** Live: `selectChatDriver` routes a `--json` invocation (`--json` wins
> over a TTY) to the headless `driveJson` driver, which emits the `SessionEvent` NDJSON stream on stdout —
> all diagnostics (the unknown-slash notice, the `/export` confirmation) go to stderr, so stdout is a pure
> `SessionEvent` stream. `/export` under `--json` emits a `session:exported` event on the stream (routed
> through the session bus, so its `sequenceNumber` stays monotonic with the surrounding events).

For scripting and non-interactive use, `--json` switches the REPL to a machine-readable [`SessionEvent`](../contracts/sse-event-schema.md#session-event-namespace) stream — one JSON object per line (NDJSON), the chat analogue of `relavium run --json`. Messages are read from stdin (one user turn per line) and the `session:*` events (`session:started`, `session:turn_started`, `session:turn_completed`, `session:cancelled`, `session:exported`, and — ADR-0062 — `session:compacting` / `session:compacted` / `session:trimmed`) plus the per-turn `agent:*` / `cost:updated` events are emitted on stdout, each carrying the `sessionId`; an input-stream EOF ends the session with the `session:cancelled` terminal and exit code 4:

```bash
echo "summarize ./README.md" | relavium chat --agent code-reviewer --json
```

The session namespace is **disjoint** from the run namespace (keyed by `sessionId`, not `runId`); consumers route purely on the `type` discriminant (see [sse-event-schema.md](../contracts/sse-event-schema.md#session-event-namespace)).

## Exit code 4

A `relavium chat` REPL ends with code **`4`** — the canonical **chat-session-ended** code defined in [commands.md](commands.md#exit-codes) — on any of: `/exit`, `/cancel` (or a **second Ctrl+C** inside the arming window in TTY mode, or the first SIGINT from outside the process in the plain and `--json` drivers), or an **input-stream EOF** (the user closes stdin — in plain non-TTY mode, or under `--json`). This distinguishes deliberate session end from workflow and turn outcomes. Bad arguments retain exit `2`; an ordinary classified failed turn follows the recovery policy above. An unexpected CLI crash or failed output instead uses infrastructure exit **`9`**, with the [canonical classification, precedence and inspect-before-repeat remedy](commands.md#failure-classification-and-remedies). The one-shot `relavium agent run` is **not** a REPL: its ordinary turn outcome is `0`/`1`, never `4`, while infrastructure faults still use `9` and external signals retain their documented meanings.

## API keys

Provider keys are read from the **OS keychain** exactly as for `relavium run` — via `@napi-rs/keyring`, never plaintext, never in a session row, a message, or an event payload ([ADR-0019](../../decisions/0019-cli-node-keychain-library.md), [add-a-provider-key.md](../../runbooks/add-a-provider-key.md)). The user's own conversational content typed into a session is the user's data and is persisted in the CLI `history.db` (**unencrypted at rest**, guarded by `0600`/`0700` OS permissions per [ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md); the desktop surface uses SQLCipher); it is not a managed secret (see [agent-session-spec.md](../contracts/agent-session-spec.md#tools-secrets-and-security-scope)). No key ever crosses the `@relavium/llm` seam into message history. _`read_media` input access (the in-chat media read tool, D12) is a separate, security-reviewed follow-up — it is not yet wired in 2.M._

## Create and describe an artifact

[ADR-0058](../../decisions/0058-relavium-authoring-package-and-conversational-authoring.md)
adds `/create` and `/author` to both interactive chat surfaces. Choose a manual
agent/workflow wizard, a no-provider starter, a configured-model text summary
starter, a configured-model agent template or a described workflow. The authoring request uses a product-owned
guide and the selected chat model, without its transcript, repository context
or tools. Invalid candidates receive at most one correction request with
value-free guidance. The request uses the session's ordinary auxiliary-call
budget and accounting.

[ADR-0197](../../decisions/0197-explicit-chat-drafting-does-not-need-a-choice-popup.md)
makes a clear, individually submitted literal creation request a foreground
**draft preparation** action. It does not open another choice popup or
ask the person to retype the description. The initial recognition is
conservative (English and Turkish creation phrases); ordinary review and
analysis requests stay in chat. A one-off worker request or an ambiguous
agent creation request asking for immediate tool calls stays in chat,
where the existing [delegation controls](#delegated-work-in-chat) apply.
A distinct instruction to create a workflow and run it now stays in chat.
The recognizer accepts separate imperatives, polite questions and clear
coordinated requests. Labelled examples, commands, descriptions, quoted
blocks and ambiguous references to a program stay on the draft path.
A soft line break between a label and its colon does not end the example.
An introductory label at the end of a line can also omit its colon.
In a nested instruction, “run it now” may refer to an app being built.
“Run the workflow now” identifies the intended target.
For example, “Bir workflow oluştur. Workflow’u şimdi çalıştır.” lets the
model request a read-only inline run with `run_workflow`. The words alone
grant no tools and start no run. The chat's tool grants and budget still
apply. Explicit project creation and draft replacement keep the draft
review flow. Saving a project workflow and launching it need separate
confirmation.
No attachment expansion, queued batch,
headless driver, assistant response or tool result becomes an authoring
description. The existing isolated generator receives only the exact
user-selected text and artifact kind, and validates the selected route and
empty tool grant. The host echoes the submitted description as a user
message in the live transcript, including on refusal or cancellation.
Recognized credential shapes are redacted. This display-only entry does
not become a durable session message or later ordinary model context.
The host shows preparation and its outcome; Escape stops it. An invalid
candidate receives one correction with bounded, value-free schema guidance.
If it remains invalid, the host describes the last validation category
and how to retry rather than suggesting the selected route is necessarily
unsupported. Standalone agent authoring receives an example of the exact
selected route and required top-level mapping (JSON is also valid). A generated
private preview is refused if an agent primary, fallback or node override differs from
the selected chat route, even if the alternate route is verified. Explicit
project workflow preparation may declare multiple currently verified routes;
it remains tool-free and uses separate save and launch reviews. Pasted YAML
is validated against its own declared routes and current capability facts,
not constrained to the selected generation route.

[ADR-0209](../../decisions/0209-chat-drafting-can-use-a-qualified-catalog-connection.md)
admits the current reviewed catalog binding for tool-free preparation. The
same active binding must still qualify before sending, correcting and
showing a draft. A streaming-only connection returns a bounded YAML preview
through one isolated response per attempt. Account access is checked from
existing observations, while quota and billing remain under the active policy.
An isolated draft requires verified streaming and numeric context and
output limits. A model with incomplete evidence may still support a
[bounded workflow run](../../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md).
Available review actions follow the [artifact custody contract](artifact-custody.md#private-previews).

A prepared draft is in memory, not executed or written to a project.
The default is private preview only. A request explicitly naming a
**project workflow** or **project agent** chooses the existing project
producer before generation, but still writes nothing until separate review
and save. A saved project agent starts from Home's `/agents` catalog; a
saved project workflow offers the existing independent run confirmation.
Say `review draft` or `taslağı incele` to inspect the current draft, or
open `/author` manually. An existing draft is retained unless another
creation request explicitly starts with `replace draft:` or
`taslağı değiştir:`. Plan cannot publish or launch.
This authoring flow has no general model-facing execution tool; the separate delegated-worker tools are
described under [Delegated work in chat](#delegated-work-in-chat).

[ADR-0198](../../decisions/0198-reviewed-text-drafts-can-be-tested-with-supplied-samples.md)
adds a user-operated **text sample test** for a minimal, tool-free private
agent on the selected verified official text route. Enter
`test draft: <sample>` or `taslağı dene: <sample>` in chat (multiline
text is supported; the optional first space or tab after the colon is the
delimiter), or choose the sample action in draft review for
one-line text. The native confirmation is independent of drafting and
retention; the exact agent guidance, model and sample are shown before
consent (paged when they do not fit). Only the reviewed agent guidance and the supplied sample are
sent in one accounted, tool-free auxiliary request; no repository context,
history, attachments, fallback, or additional calls. Escape stops the test
and preserves the draft. Results are bounded and shown separately, not
stored in the chat transcript or automatically attached to model context.
This is a test of text behavior, not a standalone runtime execution or
a temporary workflow result. Plan can inspect but not test.

The private-preview increment of [ADR-0194](../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md)
adds selected-kind drafting for agents and workflows and local **Validate YAML
for review**. The latter accepts a single-line YAML flow mapping or JSON in the
current input field (up to 4,096 characters), without a provider request.
A private preview requires explicit grants (the current preview host admits
none), a verified text-model route for every declared model and strict generated
validation. Previewing does not need a project destination. It cannot publish or
execute. An interactive chat can explicitly **Keep privately** and reopen its
own retained definitions; Plan may inspect and retain a draft in memory but
cannot keep it on disk. The existing project workflow authoring action remains
separate. For an eligible reviewed private draft, **Run temporarily** opens
a new review of the exact invocation. Check or stop live work in
`/activity`. Return to `/author` → **Private work** in the original chat
for delivery, continuation or cleanup. Inspect the result locally or
explicitly review a single attachment for a fresh instruction. See
[attended private execution](artifact-custody.md#attended-private-execution)
for qualified builds, billing, retention and reader limits.

Generated drafts allow inline, manually launched text workflows, ordinary data
inputs and the read-only project tools named in the ADR. They refuse effectful
grants, external references, credentials, indirect template filters and output
files. Every template site in a generated draft, including a system prompt,
admits only direct input and node references without filters. The same check
applies when reviewing a saved generated artifact.
The review summarizes the project destination, model routes, tools and advisory count.
Choose **Inspect details** for the full path, model routes, tools and validation advisories.
A destination that cannot fit faithfully in the summary offers **Review destination to save**;
complete the full detail review before Save is offered. Inspect the paginated YAML. Lines changed by the safety renderer use reversible Unicode code-point notation; the saved content is the exact canonical YAML without display transformations. Saving always
requires the native confirmation chord, never overwrites an artifact, provisions missing
project catalog directories when needed, and is unavailable in Plan mode. Closing or declining keeps the draft in that live
session. A generated draft requires sandboxed project scope. A saved workflow
can be launched through the normal independent run confirmation.
In the Home-hosted chat the confirmed launch returns to the composer,
leaving the existing Home run owner running. The operator can type
[`/activity`](#hosted-workflow-activity-in-chat) to watch the run or read its
recorded result. A standalone chat retains its joined modal wait, which
can stop the exact leg. Both display bounded durable node progress and
paged completed output without adding the report to model context.
Parked and completed runs remain available from Home. See
[Home authoring](home.md#creating-a-workflow-or-agent).

The first successful new-chat exchange can offer a transient `/export` tip
only when the queue is empty. Turn it off in `/settings terminal` (Workflow
export hint). It is a notification, not a transcript message.

### Review and rehearse a workflow

Open [Agents & budgets](settings.md#agents--budgets) in Settings. Enable
**Workflow examples**. To test locally, also enable **Rehearse workflow
examples**. To compare results, enable **Compare workflow runs**.
The switches are independent of model access and file approvals.
Reopen `/create` or `/author` after changing them.

A [required answer](../contracts/workflow-yaml-spec.md#agent-node)
stops the workflow on a missing or incomplete reply. Review the schema
and verify the records independently before relying on it. An example
or private draft without that check can still finish with an empty
answer. Do not trust a promise in the prompt as a delivery check.

Compare the declared limit and its source with the last recorded
adapter settings for each agent. Details can show a stop reason and
delivery status on a single unambiguous attempt. An omitted adapter
setting leaves the provider default unverified. Older runs, repeated
attempt numbers and runs without receipt details may show unknowns.
Check charges before starting fresh work.

1. Choose **Review and rehearse a workflow**. With rehearsal disabled
   the label is **Review a workflow**. Compare three pairs of supplied
   counts or require two approvals. Give the new workflow a short ID.
   You can also open a project workflow by ID to inspect its graph.
2. Read the outcome and exclusions. For the count example, A is 5
   against 5, B is 21 against 12 and C is 0 against 0. B is the only
   difference. The check needs all six inputs, including zeros.
   The result describes the supplied data alone.
3. Inspect the graph, YAML and synthetic examples. Choose one example
   or all and explicitly confirm rehearsal. A local test uses controlled
   inputs, a temporary engine and simulated decisions. It makes no
   model or tool call. A passing subset leaves untested cases open.
4. Review the destination and content. Long previews show the current
   page, total and remaining pages. Use **Go to page** in long optional
   reports. Required reviews take you through each page before
   **Finish reading**. Confirm **Save workflow** separately.
   To keep the tests as well, review and confirm **Save examples**.
   Neither choice overwrites a file or launches a run. A refused or
   failed second save leaves the first file in place. Check both
   destinations before retrying an interrupted save.
5. Choose **Review a workflow with saved examples** to reopen both.
   Only the [portable profiles](../contracts/workflow-cases.md) support
   these tests. Rehearse again after an edit. Use **Compare two examples**
   to check `baseline` against `change-bl`. B now compares 12 with 12.
   In `omit-cl` a missing input should prevent a start. For a revision
   choose **Compare another saved workflow** after a full pass.
   The first page shows how many steps need review. Follow the
   list to see why each step is included. A fresh rehearsal submits
   each admitted example to the full graph, even when no steps are
   flagged. A missing required input prevents that example from starting.
   An added or removed check changes the obligations. If a pair starts
   or stops requiring independent readings, review both producers and
   the dependent checks even if the values did not change. See
   [historical comparison](../contracts/workflow-cases.md#historical-comparison).
6. Launch the saved definition separately through [Run](home.md#running-a-workflow-run-mvp-8-step-3-increment-5a-2026-11-23).
   Supply new inputs. For the example use `al`, `ar`, `bl`, `br`, `cl`
   and `cr`. Running never imports the example file. A real approval
   belongs to its own pending run and gate.

**Starting from a completed review.** In a chat with an eligible live
review, choose **Narrow the completed release review** or **Narrow the
completed comparison**. Review what will be left out. Only the question
can travel. Discovery, project instructions, live roles, peer decisions
and the selection of new checks stay in the original review. The
procedure needs six fresh counts. It has no optional chat context,
model recipients or tools. Accept **Use three new pairs** to
start with the same public examples as above. Declining leaves the
original review intact. This is separate from exporting a conversation.

**Other starters.** Choose **Create a comparison with human review**
for a regular workflow that pauses once if any of the three pairs
differ. A rejection can still finish the run. Read the actual decision
in the result. **Create a read-only CI check** compares two supplied
public status codes for one platform. It cannot collect logs or fix
a build. Both starters use the ordinary review and launch path.

**Comparing past runs.** Choose **Compare two finished project runs**.
With only comparison enabled choose **Compare workflow history**.
Paste two full IDs from History. The first version reads ordinary local
1.0 histories of the same workflow in this project. It excludes marked,
private, composed, exported and incomplete histories. The display
compares recorded definitions and attempts. It does not show stored
inputs or infer why a result changed. See the [eligibility checks](../contracts/workflow-cases.md#historical-comparison).

## Compare supplied values

In either chat, press **Ctrl+Down** to inspect Activity without
submitting a draft or answering a decision. Use a fresh press.
An open popup or another foreground choice can hold focus. Close it
and try again. If the terminal intercepts this key, use `/activity`
between turns. Return to the original card to review its current
choices. A withdrawn card cannot answer another worker's question.

In a foreground chat with worker controls, open `/activity`,
choose **Agents** and then **Compare supplied values**. This
works in Home and standalone chat. Type one row or paste a table
with one row per line. For example, compare two release measurements.

```text
api latency v1 ms 40 43
api retries v1 count 2 2
```

The fields are section, member, version, unit, expected integer and
observed integer. Use a unique member name for each row. Press Enter
to check the table locally. In this example latency differs and retries
match. Only the supplied versions were checked. The table stays out
of your conversation. If a row is refused, correct it and paste the
complete table again. See the [table limits](../contracts/delegation-io.md#attended-comparison).

### Check totals or a queue locally

Type `@help` in **Compare supplied values** to see the formats.
These checks use the supplied rows alone. They start no readers.
Keep LF or CRLF when pasting. If a terminal sent bare carriage
returns, preserve line feeds and paste the entire table again.

For assigned records, put a key you checked independently under
`@source`. Give the ID, assigned reader, version and expected decision
for **each** record, including exclusions. Case and leading zeroes count.
Use the actual worker's identity when recording a return. Omit `@final`
to check coverage before a summary, or omit `@observed` to check just a
list. An omitted section stays unchecked.

```text
@coverage 2
@source
L02 west v3 include
L18 east v3 exclude
@observed
L18 east v3 exclude
L02 west v3 include
@final 1
L02
```

Enter the reported count and one included ID per line in source order.
For no matches use `@final 0` and a line containing `[]`. Check any
dispute against the records before proceeding. A matching final list can
still hide a missing observation. No check authorizes action.

For one additive series, put the number of rows after `@totals`.
Optionally give all three claimed totals in expected, observed and
net order. Append an optional signed change to each ordinary row.

```text
@totals 2 7 7 0
store d01 v1 items 3 5 +2
store d02 v1 items 4 2 -2
```

Both rows differ. The net is zero. The result retains the supplied
order, computes observed minus expected exactly and flags disputed
columns and changes. Check the summary for the presence of totals
and the number of supplied changes. The count cannot detect a substituted member.
Check the identities and versions against your source.

For the repair queue, supply the number of tickets and places, then
the three tables in order. Each header counts as line 1 of its table.

```text
@queue 3 1
@tickets
a 80 3
b 90 2
c 80 5
@stock
a 1
b 1
c 2
@checks
a clear
b clear
b failed
c clear
@review
a eligible 2 2
b unknown - 3,4
c eligible 1 5
```

Tickets give ID, score and age in days. Stock gives ID and parts.
One or more parts and only clear inspections qualify. Zero parts
or a failed inspection without conflicting records excludes a ticket.
Pending, absent or conflicting inspections leave eligibility unknown
when parts are available. Sort by highest score, oldest age, then
ascending ID. Here c comes before a. The two records for b disagree.

Omit the entire `@review` section for a calculation. To check a
review, list every ticket with status, rank and all inspection line
numbers separated by commas. Use `-` for no rank or no record.
The summary distinguishes a calculation without a review from a
check of the supplied review entries.
A missing stock row, count mismatch, incomplete or inconsistent
review or too few eligible tickets holds the cutoff. No place is
allocated. See the [limits](../contracts/delegation-io.md#local-table-checks).

### Independent readings in an enabled pilot

Additional readers and a final check by the chat model each require
an enabled host. Both are off by default. A local result is available
without sending rows to either. If readers are available, select
**Initial readings only** or name a single row eligible for another
reading if its first reader reports an omission. Review each page
including the model, limits and maximum charge. Press Enter and
then Ctrl+Y to confirm. The extra reading needs its own review
before the group starts. Cancel and select initial readings only
to proceed without it.

Return to **Agents** to inspect the active comparison. Gaps and
disputes appear first. When a checked difference appears, select it
with the arrow keys and press Enter to inspect both readings while
other readers continue. Routine progress updates can appear together.
**Pause new readers** lets started readers continue. **Pause spending** also blocks calls they have yet to send.
The clock keeps running under either pause. Use **Stop comparison**
to cancel outstanding work. Calls already sent can still incur costs.
Closing the view leaves work running.

A separate final check, when offered, sends the entire reviewed
table, including gaps, to the chat model. Review the unresolved
rows by name, the exact input and the extra cost before confirming.
Approve before the displayed UTC cutoff. From approval the check has
30 seconds, including route preparation and pauses. **Pause model
check spending** holds an unsent call. **Resume model check spending**
rechecks the original permission and time. **Stop model check** cancels
outstanding work. Activity shows the active check's UTC cutoff and
pause state. A request already sent can still settle and cost money.
If a last-moment pause prevents a safe handoff, review a fresh proposal
after a confirmed local refusal. An uncertain send cannot be repeated.
An unverified reply leaves the original reader results in place. Declining keeps the local view. Agreement
on a partial result leaves missing readings unresolved. Expiry,
closing the chat or discarding the result removes live evidence.
Withdrawing access removes the details of the check. Its settlement
status and charge remain visible. Wait for settlement before dismissing it.
Use `/cost` to inspect charges. See [one root check](../contracts/delegation-io.md#root-review-of-a-comparison).

### Integration review in an enabled pilot

An isolated coding host can attach an existing root editor to
**Activity → Agents → Integration review**. The regular CLI has no
switch for attaching one. The page shows the baseline, operator edits,
known failures, recommendations, conflicting evidence, consumers,
proposed revisions and the required checks. Read the full proposal
before recording agreement. Leaving the page records no decision.
Repeated evidence from one source counts once. A more severe report
updates the recorded severity. Each proposed edit needs a supporting
finding for that exact change. A conflict alone cannot supply one.
Pending publication remains pending until the original owner confirms
the effect. The [editing
host](../shared-core/tool-registry.md) compares the actual approved
file or command at dispatch. The editor must be able to count every
relevant input change, including each temporary edit and restoration.
Only the approved publication can advance that count by one while the
receipt is pending. Any extra change during publication or verification
invalidates the claim even if the bytes are restored. A new candidate
needs a fresh review.

Recording agreement grants no edit, command or publication rights.
Each tool uses its existing permission and environment checks. Read
the outcome per file. Reconcile a missing or uncertain operation
through its original owner before doing anything else. A changed
candidate invalidates test claims. A denied command stays denied.
Use [undo](#6-undo-in-a-session) only for covered file edits. A
command cannot be reversed by restoring a file. The [evidence
requirements](../../decisions/0293-bind-integration-evidence-to-one-reviewed-candidate.md)
apply in both chat hosts.

### Release review in an enabled pilot

The host must separately enable this fixed, read-only procedure
and supply the original collection. It is off by default.
In either chat open **Activity → Agents → Release review**.
Check the original values, destination, price, maximum readers
and [selection rule](../contracts/delegation-io.md#release-selection).
Each reader compares the first two integers and accounts for all
five original values. The source pair must agree before launch.
A difference in a comparison needs an independent recheck.

Read all pages. Press Enter and then Ctrl+Y to confirm, or Esc
to leave. The offer lasts up to 30 minutes. The five-minute
work and live inspection window starts at approval. A pause
keeps the same deadline. Closing the popup leaves work running.
Open the same row to inspect individual readings or see the gaps.
When another gap takes priority, returning from a detail keeps the
selection on the inspected attempt while it remains available.
A labelled repeat of a held decision key still belongs to Activity
even when another key moves the selection or closes the view. Release the key
and press it again to act on the restored card. Terminals without
key event labels have only a short repeat guard.

- Check the active time per reader before confirming. With a range,
  a reader can receive extra time from the remaining group budget
  when it starts. Inspect the reader's **active limit** in Activity.
  While the live review is available, open a finished attempt
  to see the limit on the claimed event. Saved reviews omit it.
  A late answer can still cost money even if it cannot support a result.
- Pause new readers to let active readers finish. Pause new
  spending to hold further requests too. Sent requests can
  still incur charges. Known charges can appear before the
  reader closes. Deliberate pre-dispatch waiting pauses the
  reader's active work timer. The original deadline still applies.
- To move a section up, choose **Pause new readers** and wait for
  active readers to finish. Choose **Prioritize** beside a later
  ready section. Review the old and proposed order and the remaining
  allowance. After reading all pages press Enter, then Ctrl+Y to
  confirm. Esc cancels. Resume before the displayed cutoff. It leaves
  time for the remaining readers and can precede the live inspection
  deadline. A spending or section pause can block active readers.
  Check those holds before waiting. Resuming can incur charges.
  Use **Stop remaining work** to cancel. One move per
  rotation is available. Sections already served wait for the next
  rotation. Sections already served keep their earlier places. Choose
  **Resume starts** separately. A spending pause still applies.
  Moving a section cannot change which findings need a recheck.
- If the opening review lists **Optional test measurements**, the
  displayed maximum includes a hold for two extra readers. To use it,
  choose **Pause new readers** before selection ends. Choose **Add
  tests and a blind review**. You can preview while readers finish.
  Reopen the proposal after delivery. Check all five values, the
  recipient, charges and revised time to resume. Read all pages, then
  press Enter and Ctrl+Y. Esc leaves the scope unchanged. A confirmed
  addition keeps earlier results, charges, order and pauses. Resume
  separately. Both readers must verify the measurements. They receive
  the same task without each other's conclusions. This option is
  live only. An unused reservation ends when the option closes.
- Pause or stop a single section to leave its siblings working.
  Match the number beside the action to the section in the reviewed
  inventory. It stays the same even if titles look alike or a stopped
  section leaves the action list. Once the section has no remaining
  work its stop action disappears. A late confirmation cannot
  stop completed work or a replacement in a new generation.
  A missing comparison can delay the distribution of spare
  rechecks. Stop remaining work to cancel the entire release.
- If a reading is missing, open the cost row in Activity. Compare unused
  starts, the proposed limit, the extra cost and the maximum for all
  remaining work. For two gaps, choose **Review 2 replacements**.
  The preview lists each affected attempt and occurrence. Up to four
  missing readings can share one decision.
  Check the entire list before approving. The cutoff leaves time for
  the remaining work. Esc keeps the gaps and existing limit in place.
  Disputed evidence, uncertain cost, a previous replacement round or
  insufficient headroom can prevent an offer. A check marked **no longer
  selected** retains its history without a new start. See the
  [release rules](../contracts/delegation-io.md#release-selection).
  Review a partial answer to see the exact omissions.
  Accepting those omissions ends this review with gaps.
- If Activity reports **cost uncertain**, the amount shown covers
  known charges only. Check `/cost` and the provider's usage records
  before trying again. Stopping work cannot retract a sent request.
  **Recorded calls** may exclude sent requests that have no receipt.
  The warning can appear while readers close. If live inspection
  expires, Activity shows zero time left and the counts of unresolved
  sections, undecided checks and unchecked differences. Wait for
  readers to close before starting another review. Check saved
  history for any pending work.

**Local history.** Choose **Release review** to keep readings
only for the live review. If available, **Release review with
history · fixed scope only** also lets you keep original values, versions,
readers, results and gaps in unencrypted local session history.
Read the storage terms. Press Enter and Ctrl+Y to allow storage,
then read the launch summary and press Enter and Ctrl+Y again
to start work. Esc before launch cancels both decisions.

Saved results expire within 24 hours. Cleanup can wait until the
next writable open if the app is closed. An interruption can leave
pending or missing results. Only committed eligible results count.
If a write fails during the review, Activity keeps a storage warning
after the live view closes. Check Saved reviews for gaps and
`/cost` for outstanding charges before attempting another review.

In an enabled host reopen the original chat and choose
**Activity → Agents → Saved reviews**. Inspect coverage, individual
positions, recorded spend and unresolved attempts. **Historical coverage**
separates pending calls, calls with unknown usage, unpriced calls
and attempts without a usage record. Several calls can belong to one
attempt. Check `/cost` and provider usage before continuing. A late
receipt invalidates the old view. Reopen the summary for current figures.
Resending cannot resolve a missing receipt. This local view cannot
resume work or establish current source versions. Inspection makes
no model request.

To remove evidence, first dismiss
the live review. Select a position and press **d** or choose
**Remove this review**. Check all the positions affected, press
Enter and confirm with Ctrl+Y. Esc leaves the evidence in place.
Removal is permanent. The usage ledger stays with the chat.
See [local recovery](../contracts/delegation-io.md#recoverable-review).

## Wait for workers

Open `/activity` and choose **Agents** in Home or `relavium chat`.
Under **Actions**, choose **Wait for … direct workers** to follow the direct workers
running on this page for up to 30 seconds. You can close the sheet
and type while they run. A question still follows the usual answer
path. The clock continues while you answer.

To finish watching early, open **Agents** again and choose
**Leave wait** at the top. Workers keep running. Leaving and reaching
the time limit both preserve any draft. A notice at the end of a wait
counts the results ready for inspection. Check the worker rows for
gaps. Use a separate stop action to interrupt a worker. See the
[delivery contract](../contracts/delegation-io.md#status-and-control).

## Review and use a worker result

Open `/activity` and choose **Agents**. Inspect a worker to see its
assignment, parent, progress and result. The operator can follow a
branch, fold or expand it and move between pages. Inspect a stop
request before confirming. The review names the revision and how
many active descendants would also stop. A changed branch requires
another review.

For a completed direct worker, choose **Use result in next message**
when available. Review the exact excerpt, clipping, destination and
delivery status. Read through the last page and confirm the attachment.
Your draft stays in the composer. Press Ctrl+O to remove the last
report. Type your own instruction and send when ready. Attaching a
report starts no work. The message uses Plan if you are in Plan and
at most Ask otherwise. Changes to the recipient, worker revision or
session can make an attachment unavailable.

**Earlier in this session** can offer **Read recorded result** or a
summary. Space folds or expands a recorded branch. A surviving child
stays visible if its parent summary has expired or was removed. A label
such as `L2` identifies its original depth. The journal cannot attach
a report or restart its worker.
See [how delivery works](../contracts/delegation-io.md#delivery-to-the-parent).

## Hosted workflow activity in chat

The Home-hosted chat's `/activity` popup shows work on two main tabs,
**Agents** for the delegated workers this chat started and **Workflows** for its
inline runs and the workflow already owned by the Home
([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)).
Both Home and standalone chat add an [Offline tab](offline-tools.md#review-and-recovery)
for this chat host's recent private jobs, package transfers and file reviews.

In **Workflows**, highlight an inline run to preview its status and
elapsed time. A paused project holds new tasks and remains open.
Cost stays pending until the run settles. For a shortened
history entry, read the notice and the count of retained nodes. That
count covers only the records available for inspection.

Type `/activity` or use the palette's Inspect group. With a live worker or
workflow in the dock you can also press `Down` on an empty composer. It also opens **while a
turn runs** as an inspection; only the saved-workflow watch/stop action waits
for the turn to end. Worker and inline stop requests are operator actions and
remain available. Every other refusal — a card, a sheet, an armed step, another
popup — still applies. In the alternate screen it is a **bottom
sheet**: the same frame, its standard sheet width, anchored one row above the
Home's status row, so the conversation stays visible above it; the inline
renderer keeps its replacing block. `←/→` switch tabs, `↑/↓` select, `Enter`
opens the selected item and `[r]` refreshes the live lists. Press `[s]` to
review stopping a live worker or a saved run, or to stop an inline run.
On any tab, press Up on the first selectable row to return to chat
once you reach the first page. The Workflows tab names the current run
or the last settled leg. It counts current inline runs by status
and keeps earlier runs separate. Find older saved runs in Home. A launch still
uses the normal reviewed definition, inputs and separate run confirmation.
An inline run opens its generated definition, node status and bounded
output. Check recorded spend after the run settles.

- **Watch workflow** opens the existing durable progress view. Escape closes
  the view without stopping the run; the chat can continue. Progress uses
  the latest attempt of each node, so completed retries are not described
  as failures. A read failure does not terminate the workflow.
- **Stop workflow** opens a separate confirmation naming the run; Ctrl+Y
  requests cancellation, Ctrl+N or Esc leaves it running. If the selected
  leg has already ended, nothing is stopped.
- **Read outcome** shows the actual durable result or why it is unavailable.
  Completed output is paged, not implicitly passed to the chat model. Parked
  gates, larger outputs and full history remain in Home's run browser.

The existing Home notice reports a completion or failure while a chat is in
front. This surface does not create another executor or private workflow launch;
standalone chat has no independent Home run owner.

## Model-authored workflows in chat

When a workflow asks for an unsupported effort, the model review marks
that choice unavailable. An empty result with an effort filter suggests
searching the visible choices again without the filter if effort is
optional. Searching does not grant permission to send work.

[ADR-0204](../../decisions/0204-a-model-authors-a-workflow-but-the-person-confirms-its-run.md)
governs authoring and execution in an interactive chat with delegation. These tools are
absent on a delegated worker, a headless run and a workflow node. The tool
descriptions point the model at the built-in `workflow-authoring` skill
([ADR-0205](../../decisions/0205-relavium-ships-a-product-owned-built-in-skill-library.md)),
which carries the generated subset, a valid document and the common rejection
causes before it writes.

- In the chat's `/workflows`, choose **Share workflow names with this chat**.
  The default selection is empty. Check the destination and the exact names.
  Select up to 32 names, read the full selection and confirm. Withdraw all
  names here even if the catalog cannot be read. New files stay unselected.
  A new session, project or recipient requires a fresh selection. The Home
  catalog remains an operator view. See [the read tool](../shared-core/built-in-tools.md#workflow-name-sharing).
- `author_workflow { slug, yaml }` is a **reviewed write**. The model supplies
  strict YAML; the host parses it with the authoring parser, validates it as a
  generated workflow (read-only project tools only, no secrets, no MCP servers,
  manual trigger, text output only, sandboxed project scope) and publishes it
  through the same no-overwrite destination a generated draft uses. The target is
  the protected `.relavium/workflows/<slug>.relavium.yaml`, so the approval card
  is shown in every acting mode, including `auto`, and the publication declares
  the tier-3 native-write effect. A parse or policy refusal returns to the model
  and writes nothing. Plan mode hides and refuses the tool.
  Review the steps, input names and types, requested tools, models and
  assumptions. The card names the destination and any folders to create.
  Press `v` for the full view, then use Page Down to read the numbered YAML.
  The view shows the normalized file that would be written, including escaped
  control characters. The original comments and formatting may change.
  **Allow once** becomes available after all pages have appeared. Escape in
  the full view returns to the card. If the destination changes, review a new
  request. A save starts nothing. Open `/workflows` to inspect the saved file.
- `run_workflow { yaml, inputs? }` validates the YAML as a generated workflow and
  **runs it inside the turn** on a `chat-read-only` host (fs read/list only; no
  write, command, egress or MCP). It returns the output nodes, a node summary,
  spend, tokens and duration to the model, which can keep working with them.
  Each agent uses its [own approved model connection](../shared-core/provider-and-model-resolution.md#ordered-entries-and-saved-choices).
  Generated inputs accept `string`, `number`, `boolean` and `code_diff`.
  The live row distinguishes completed, queued, failed and refused requests.
  A restored row distinguishes an accepted request from failure. The stored
  success bit alone cannot confirm a saved launch ran. The model receives
  the reason on failure and any recorded token totals. When `usageComplete`
  is false, token counts show only known usage. A late settlement replaces
  the partial count for the same attempt. When `costComplete` is false, the amount covers known charges
  only and `/activity` marks the total unverified, including after resume.
  The generated policy forbids secrets, MCP, output writes and effect policies,
  and a `human_gate` is refused before the engine starts, so the run cannot
  pause or widen the parent's authority. Its grants are clamped to the read-only
  tools this chat itself offers. A configured parent cost cap, when set, and the
  run's wall clock bound it; the inline runner has no independent default cost
  cap. Its spend is written to the parent session's durable ledger regardless of
  whether a cap exists, so the cap (when set) and a resume both see it. The
  person can stop the parent turn to cancel it.
- `run_workflow { workflow }` instead takes a **catalog slug**, never a path. It
  accepts a name you supplied, a workflow just saved in this chat, or an
  explicitly shared name. Unknown and unavailable requests get the same
  refusal. The host checks the source and referenced definitions again
  before launch. Review changes in `/workflows`. After a successful turn
  the host opens the ordinary launch view for a queued request,
  which shows the saved workflow, asks for declared inputs and secret slots,
  and takes the normal confirmation. A chat without a launch view refuses the
  request. The tool result says the run is queued; the assistant must not say
  that saved workflow ran until the launch view has confirmed it.

An inline failure can leave usable work. Open **Workflows** in `/activity`.
Check the initiating task, its attempt and any known stop or delivery
facts. A cancelled sibling can appear before the failed task settles.
A skipped node received a graph decision. A node that never started can
instead be waiting on a dependency when the run stops. Known charges
and token counts remain visible even when the answer is empty.

The confirmation rule is per form. The saved-slug form keeps the operator's
launch confirmation; the inline form needs none because it writes nothing,
creates no project file and runs only under the generated read-only policy on a
read-only host. The independent 2.6.O security sitting remains the gate before
generated execution is treated as settled, and the `subworkflow` node /
`schema_version` 1.1 of 2.6.P is separate. `author_workflow` writes a project
file, reviewed with `/workflows` and editable or deletable by the ordinary
reviewed filesystem actions. An inline `run_workflow { yaml }` creates no
project file, no catalog entry and no durable run record beyond the parent
session's ledger; its node summary and bounded output are inspectable in
`/activity` while the chat lives.

## Adaptive project reviews

The [adaptive workflow](../shared-core/built-in-tools.md#adaptive-project-workflow)
runs in the Home chat and standalone interactive chat. For example, ask “Run an adaptive project
review. Inspect the repository, split the reviews by topic and combine
the findings.” Ask for a preview to inspect a proposal without starting
tasks. Planning itself can use the model and incur charges. Check which
models receive the brief, project reads and other reviewers' evidence.

Give a model and its role together, for example “Use Savant for reviews.”
Write a team size separately. Check the proposed assignments before you
accept. A requested head count guides the planner. It does not set a
hard spending limit. Say “No synthesis” to exclude a separate final
model call. Planning and review calls can still incur charges. If the
proposal misses a constraint, decline it and restate the request.

Compare candidate models without assigning work to all of them.
A **Comparison only** entry contributes model facts. It receives no
assignment in that role. Check the recipients separately. Withdrawing
a contributing permission can also stop the review.
A plan can ask you to confirm its read scope before discovery. Check
the effort, the account for each role and the difference between a fresh
assignment and one that carries prior instructions and answers. An
approved final model receives all usable reviews, including optional ones.
The workflow checks verified prices against its parent budget, including
a positive chat warning threshold. A separate specialist limit does not
apply to a workflow role. A request can return multiple reports while
the review runs.

Open `/activity` to inspect the live project. Pause new tasks to let
in-flight requests finish. Only the operator can release this pause.
Resume when ready, stop a branch or stop the whole review. A pause
keeps the original deadline. If the final request finishes during
the pause, resuming checks the inputs again before publishing the
outcome. Stopping the initial scout, the sole follow-up or the final
synthesis stops the whole review. Sent calls can still incur charges.
Use **Guide** on a task to request a
checkpoint or send direction. Read the destination and message before
confirming. The planner receives the text at the next update. The named
task can receive it on a future attempt. Sent requests stay unchanged. Review a proposed
repair or named omissions before agreeing. Check the final coverage
and unknown charges even if some branches succeeded. Check each attempt
in Activity. A successful repair can follow a charged failure. Compare
the cited values yourself when reports disagree. A model may overlook
a conflict or describe work before the review has finished. Check the
workflow status and confirm any saved file separately.

If an input changes, the planner discards the affected evidence and
refreshes the task list. Independent reviewers can finish. Check the
changed task before approving a repair. Once the final model has
its source list, a change to those inputs requires a new review.
The earlier answer to a
question about the changed file does not carry over. A new effort
limit for the workflow or the final model can also halt further calls
for that role.

To discuss a completed report in the same chat, choose **Use result
in next message** on the workflow. Check the excerpt, recording notice
and destination before attaching. Add instructions in the composer and
send them yourself. The attachment gives no permission to run anything.
A changed read, expired permission or restored history can make a
report unavailable. A completed branch can remain available after
another branch failed. Only a confirmed parent request makes a delivered
report eligible. Sending the same report twice requires separate reviews.
Earlier restricted answers stay withheld. Expired reviewers and changed
input files, including files read before a question, require fresh work.

In the same open chat, select an eligible reviewer in Activity and send
`Follow up: ` with the next instruction. Use `New reviewer: ` after
selecting that option for a fresh assessment without earlier answers.
Review who will receive the assignment. If you skip a question from
that single reviewer, the follow-up ends without a report. The original
context remains eligible under its existing limits.
A changed project or connection
can make continuation unavailable. A long conversation can leave a
usable report without enough retained history to continue the exchange.
Skip an unavailable question or stop and start fresh.
**Run from the brief again** shows
the earlier brief. Copy it into the composer and edit it before sending
a fresh request. If **Save a fixed workflow** is available,
select it and type `Save fixed workflow` to inspect the destination and
exact file. A fixed run uses the reviewed tasks without discovering a
new team. Saving does not start a run. Open `/run` in the Home to
choose the saved file, enter a fresh goal and one instruction for
each assignment, then confirm the run. Each task supplies a text
`report` to its successors. The run checks the current connection.
Keep working in chat when a one-use model choice, narrower source
access, optional work or an earlier conversation is essential.
The fixed file cannot carry these restrictions or change the
requested effort to make a task eligible. For a completed project review
still held in this chat, open **Read detail** in Activity to check why
the fixed workflow is unavailable.

New fixed files pair each model step (`reader-1`, `reader-2`, …)
with a local check (`task-1`, `task-2`, …). Each reader requires a
confirmed answer. The check rejects a blank report before passing it
on, including at the final step. Checks make no model requests.
For new fixed readers whose sole tool is a root listing, the workflow
also [requires one complete inspection](../contracts/workflow-yaml-spec.md#agent-node).
Review the result in Activity. If the expected snapshot differs, check
the source version before continuing. Exploratory readers and existing
files keep their original grants. A completed report can still contain
errors or omissions. Compare it with the original evidence. A last
tool name alone cannot confirm which files the reviewer inspected.

Existing workflows keep their declared output rules. An inline run can
finish with a warning about empty or unconfirmed answers. Inspect the
affected steps in **Activity → Workflows**. If one step fails while
another is sending a request, check `/cost` before retrying. Known
charges can exclude work still awaiting a receipt. A known token count
may also lack a price. Only a matching final receipt can replace partial
usage for that invocation. Do not send the task again to find its price.

Use **Release context** to forget the selected idle reviewer’s
conversation. Check the run, reviewer and recipient. **Cancel** keeps
the conversation. Confirming prevents future continuation. Chat
history and charges remain, and reports follow their retention limits.

A successful follow-up retires the previous conversation. If the
combined assignment and reply history exceeds 64 KiB, Activity says
that the conversation is too long to continue. Start fresh or review
an available report. A refused follow-up leaves the earlier context
eligible while its inputs and permissions remain current.

## Delegated work in chat

[ADR-0200](../../decisions/0200-chat-delegation-runs-on-independent-read-only-child-sessions.md),
[ADR-0201](../../decisions/0201-an-ephemeral-specialist-is-a-reviewed-clamped-definition.md),
[ADR-0202](../../decisions/0202-delegation-limits-and-budgets-are-operator-controls.md) and
[ADR-0203](../../decisions/0203-a-delegated-worker-can-ask-and-delegate-within-the-same-boundary.md) add a
**delegation host** to an interactive chat. The main model can start independent workers beside the current
turn with `invoke_agent` (a project catalog agent) or `delegate_task` (a one-off specialist), then keep working.
The full task/result contract, the read-only floor, the limits and the security posture live in the canonical
[delegation I/O reference](../contracts/delegation-io.md); this section owns the chat behavior.

[ADR-0240](../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md)
supersedes ADR-0201 for [live model selection](../../roadmap/phases/mvp-12/worker-choice.md).
One-off workers inherit the verified parent selection by default.
An eligible reviewed choice can specify a different recipient and effort.
Check the actual assignment and usage in Activity.

- A launch returns a receipt immediately. `list_agents` discovers the catalog; `invoke_agent` resolves a
  catalog id (never a path); `delegate_task` takes a bounded structured spec. A refused launch is a normal
  result the model can read.
- The interactive transcript groups accepted direct launches by parent turn. A start records
  acceptance before the child session finishes loading. `/details` retains individual calls
  for the usual preview lifetime. Refusals, errors and stops stay visible. Full-screen chat
  updates the first launch line in place. Inline chat prints the final count once when the
  turn ends or stops. Restored **Delegation calls** report dispatches with unknown acceptance.
  **With fewer tools** means the host omitted some requested tools. The
  worker did start. Inspect its grant in `/activity`.
- Consecutive child starts and completions share a collapsed **Nested agents**
  row of up to 64 events. One worker can appear in both the started and
  completed counts. If a finished worker takes another assignment, its next
  completion counts as a follow-up. A refusal stays visible between groups.
  The host identifies the live worker limit when it can confirm the cause.
  Failures, stops and questions stay visible.
  In full screen the muted `agent` margin marks these notices. Click the
  heading to expand or collapse the parent and child names. With the keyboard,
  open `/details` when idle, select the group and press `t`. Use the arrows
  to inspect individual events. Press `t` on any event to close the group.
  New events keep the selected call in place. If you scroll up in chat, the
  header signals updates even when the same group grows.
  In native scrollback look for **Agent activity** beside `note`. The inline
  speaker label `agent` still identifies a reply.
  Below 80×24 without mouse capture, enlarge the terminal to open `/details`.
- `delegation_status` inspects workers and can wait up to 30 s for one or several; `delegation_control`
  queues a labelled follow-up, answers a worker's pending question, or stops a worker. A follow-up and an
  answer are data, never approval.
- A settled result is delivered to the **parent model** at the next safe boundary as framed data, without
  the person typing. One notice names the result and question counts sent together.
  The model must not present the batch as
  the user’s own words. A complete model tool read consumes a queued result.
  A read during or after delivery keeps both receipts. Closing the parent
  drops any queued result. An in-flight result without acknowledgement
  stays uncertain. A nested parent uses a temporary frame. Output limits
  and provider filtering leave an incomplete report in Activity, ineligible
  for attachment. The
  delivery turn is decided as `ask` in `auto`/`accept-edits` even though the footer does not change.
- Workers are **read-only at the base**. They may read, list, search, find and inspect Git; they cannot
  write, run, egress, use MCP or approve an action. A worker may ask a question when the host wired the
  relay through every level. Each parent needs both tools. It asks the person with its own `ask_user`, then answers with
  `delegation_control {action:'answer'}`. A worker below the depth ceiling may also start its own workers;
  the root result waits for that subtree and the live-worker ceiling is shared across it.
- The default is **20 live workers** and **depth 3**, both operator-editable in
  [`/settings` → Agents & budgets](settings.md#agents--budgets). Cost and token budgets are optional and off
  by default; see [config precedence](../contracts/config-spec.md#delegation-and-budgets--phase-26n).
- Both chat hosts show **Activity** while a worker is live, while an alert
  is unresolved and through 60 seconds after the latest settlement. Counts
  cover all current workers, including descendants and folded branches.
  Waiting workers count separately from running workers. Earlier journal
  entries stay separate. Workflows have their own indicator.
- An alert can mean a reduced grant, a failed worker or a delivery warning.
  The compact dock counts each worker that needs attention once, including
  workers waiting for an answer. Open the worker and choose **Mark alert
  seen** to acknowledge the current alert. This leaves the result, delivery
  and any pending question unchanged.
- Press `Down` on an empty composer to open [Activity](#hosted-workflow-activity-in-chat).
  In **Agents**, press Space on a branch to fold or expand it.
  When you open the list with more than eight current workers, ordinary
  branches start folded. An open branch stays open as workers arrive.
  Branches needing attention can open automatically.
- **1/2 finished** means one of the branch's two descendants has finished.
  Finished counts include failures and stops. Calls and
  the rightmost status belong to the worker on that row. The selection
  preview shows its task, effort, cost and available delivery details.
  A child identifies its parent and adds a short reference when names
  are ambiguous or the parent is outside the page.
- Press `n` on a live worker row to move to the next waiting question
  or unresolved alert on the current page. The search wraps. A folded
  branch stands in for its hidden workers. Jumping leaves alerts and
  questions untouched. The shortcut is available when there is another
  matching row. Check beside the tabs or the preview title for the key.
  Acknowledged failures still show their status. They leave the issue
  cycle when no question or alert remains. Look under **Actions** for
  available commands.
- Press `Enter` to inspect a worker. The summary keeps the task and
  recorded usage in view as you move through the menu.
  Choose **Assignment**, **Chat flow** or
  **Result** to read the available details. **Children** opens the branch.
  The chat flow includes messages, tool calls and results, relayed questions
  and answers, and host notices. With mouse capture, the wheel scrolls a
  report by three lines per notch and leaves list and form selections alone.
  During a turn, `Esc` backs out of the inspector without stopping the turn.
- A settled worker or inline run is kept in a bounded session journal (the newest 32 summaries, no child
  transcript and no tool arguments). After `chat resume`, its row appears under **Earlier in this session** and
  opens its recorded result or inline summary read-only; the live chat flow, node detail and stop action are not
  offered for work that belonged to the previous process.
- The built-in chat omits `save_agent`. A model-driven save that reaches the separate definition
  gate without approval still receives `gate_required` in every mode. A persistent specialist comes from operator-owned authoring.
  `.relavium/agents/<id>.agent.yaml` for the project, or a tool-free personal-library copy.

This increment still does not add child approvals, write/command/egress workers, a durable child
transcript, recovery of live child work across a process restart or `childRunId` cost attribution. Child
results are durable only through the parent session’s transcript; the bounded activity journal restores a
settled summary for inspection, not a resumable child. The model-facing workflow tools are described above; a
**saved-slug** run still needs the operator’s launch confirmation, an inline `yaml` run does not (it writes
nothing and runs read-only inside the turn), and the `subworkflow` node / `schema_version` 1.1 is not part of
this increment.

## Independent text perspectives in Auto chat

[ADR-0199](../../decisions/0199-chat-can-request-bounded-independent-text-perspectives.md)
adds one narrow tool to the built-in interactive Auto chat. On an eligible
literal user turn the main model may choose two or three independent fixed
perspectives (`summary`, `clarity`, `questions`, `requirements`, `organization`,
`tradeoffs`) on the supplied text. For example, paste a project plan and ask
for a summary, clarity assessment and open questions. No slash command or
YAML authoring is needed. The tool is not advertised for Plan, Ask,
Accept Edits, authored agents, one-shot/headless, unsupported routes, attached
or queued data, or when a literal source cannot be established. A clean
bracketed paste may qualify as literal text independently of Notes quote
eligibility; a lossy or unmarked bulk input does not. The limit is
16,000 UTF-8 bytes; recognized credential-shaped text refuses admission.

Each worker is a separate single-attempt text inference on the bound
verified official route. It sees the fixed perspective and that turn's
literal user text, never the other worker's output, conversation history,
project files, commands or tools. There is one batch per turn, sequential
under the shared auxiliary lock and budget, with at most 700 output tokens
and 2,000 characters / 8,000 UTF-8 bytes per admitted result. Progress notices
show the number of extra same-model requests and the scope before work,
then each perspective and its status, including not-started work and the
final completed/partial/cancelled count. Esc stops the whole owning turn;
no further evaluation starts. Budget refusal or cancellation stops remaining
work. Partial non-cancelled results remain available to the parent with their
actual status. The parent receives bounded tool result data and can compose
a report; the result is not an instruction or permission. Individual tool
results follow the existing transient tool-result and content-free durable
history contract; no separate child transcript, file or durable run is created.

These are independent text evaluations, not full child AgentSessions or
workflow runs. They cannot fetch PRs, inspect a repository, execute code or
run tests. `/agent` labels the conditional capability; the existing approval
reviewer preference does not control it. Existing `/library`, reviewed
artifact authoring, Keep and normal project launches remain distinct.

## Template library

[ADR-0194 E](../../decisions/0194-chat-authoring-prepares-private-run-artifacts-and-an-explicit-library.md)
introduces an explicit, source-qualified definition browser. Open `/library`
from Home or either interactive chat, or choose **Browse library** in
`/create` or `/author`.

- **Bundled:** seven versioned offline templates (PR-description reviewer,
  technical documentation reviewer, architecture tradeoffs, project planner,
  data analyst, parallel document review, and parallel plan review). Review a
  private copy using the selected verified official text model; no generation
  request, tool grant, project write or run happens on selection.
- **Personal:** copies explicitly kept from reviewed tool-free private
  definitions, available across chats on the same operator home. The review's
  **Keep a copy in library** asks independently; after a successful text
  sample, **Keep agent definition in library** offers the same separate
  confirmation without retaining the sample result. Search the personal list by
  name, kind or ID; the bounded inventory is filtered locally. **Discard personal definition**
  applies only to the reviewed personal record, not the session draft. Load the
  exact stored definition, or for a minimal standalone text agent explicitly
  choose **Copy with current model** to prepare a separate variant. An original
  definition is never overwritten or silently rebound.
- **Project:** use the existing `/workflows` and Home's `/agents` catalogs for
  normal project definitions and their separately confirmed runtime paths.
- **Temporary:** privately kept definitions of this live originating session,
  when available. They are not runs or operator-wide personal copies.

Home can browse, inspect and manage existing personal copies; creating a
personal copy or testing a sample requires a live chat-owned draft. Open a
chat and reselect the template to use those actions.

Selection never implicitly replaces the current draft; consent is required
when replacing an existing one. A bundled Load action is offered only when
its selected route and definition pass local preparation. Validate the new
definition before asking for replacement and recheck after consent. Failed
preparation or stale selection leaves the existing draft intact. Plan can browse and inspect, not keep or
discard personal definitions. A minimal agent copy can use the separate text
sample test from a live chat. No bundled/personal template is implicitly
published to a project, resolved by the ordinary project slug lookup or
launched; managed runtime and result-retention qualification remain distinct.
See the [custody contract](artifact-custody.md#template-library).

## Export to workflow

`/export` (interactive) and `relavium chat export <sessionId>` drive the **one** export contract: eligible completed turns become a linear chain of `agent` nodes and the persisted text and content-free structural tool history are preserved as YAML metadata, for review before commit ([ADR-0026](../../decisions/0026-session-export-to-workflow.md)). The two differ in where they write — `/export` into the project's `workflows/` using the [stable export seed](../contracts/agent-session-spec.md#export-to-workflow) (MVP-A3), `chat-export` into `<sessionId>.relavium.yaml` in cwd unless `--out` says otherwise — and in their provenance side-effect: `relavium chat export` additionally marks the session row `status: exported` and records the written path (a durable provenance mark surfaced by `chat-list`); the in-REPL `/export` writes the scaffold but does **not** mark the row, since a later turn's persist would clobber the marker. The mapping is owned by [agent-session-spec.md](../contracts/agent-session-spec.md#export-to-workflow); it **produces** the format owned by [../contracts/workflow-yaml-spec.md](../contracts/workflow-yaml-spec.md). Parallel / conditional / loop structure is not auto-inferred — the export is a **scaffold**.

Automatic worker deliveries create no workflow steps. If you attached a report,
only your instruction becomes a prompt. The export omits the direct report and
protected answers and summaries. Check other replies for quotations before
sharing the file. An unclear origin or a restriction on export can prevent
the export. See [message origin](../contracts/agent-session-spec.md#origin-of-delegated-messages).

<a id="proposed-instruction-consent-notices-notes-undo-and-type-ahead--mvp-5"></a>

## Instruction consent, notices, Notes, undo and type-ahead — MVP-5

**MVP-5 session behavior.** The request region, instruction files, Notes, auto policy and undo are implemented on `development`. The decisions are
[0149 (the labelled context region)](../../decisions/0149-the-model-request-has-a-labelled-context-region.md),
[0151 (instruction files)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md),
[0153 (Notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md),
[0154 (asking in `auto`)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md),
[0155 (undo)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[0156 (OS confinement)](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md),
[0157 (the type-ahead queue)](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) and
[0158 (the reviewer)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md).
Type-ahead, the opt-in reviewer and [operator settings](settings.md) are implemented on
`development`. Automatic confinement depends on
[platform qualification](command-permissions.md#confinement-availability).
The [MVP-5 plan](../../roadmap/phases/mvp-5.md) links the design and acceptance records for units
[3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md), [4](../../roadmap/phases/mvp-5/unit-4-notes.md),
[5](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md), [6](../../roadmap/phases/mvp-5/unit-6-undo.md),
[7](../../roadmap/phases/mvp-5/unit-7-input-and-entry.md), [8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md) and
[9](../../roadmap/phases/mvp-5/unit-9-reviewer.md). This section describes when the context is built and what the person sees and keys
at each point. What the files, Notes and skills *are* is [instruction-files.md](instruction-files.md), [notes.md](notes.md) and
[skills.md](skills.md); what a card asks is [command-permissions.md](command-permissions.md); the status segments and the new keys' glyphs
are [surface-language.md](surface-language.md). The
[current Auto policy](command-permissions.md#auto-acts-on-its-own--mvp-5-unit-9)
governs Auto and its reviewer. The unit plans retain their design history.

### 1. Session build and reload

The context is built at **every session build**: a new chat, a chat the Home starts, `/clear` and a resume; `/context` `[r]` rebuilds
on demand. A `/models` reseat **reuses the loaded bundle**: nothing is re-read and nothing is re-asked, because the conversation continues on the same
context ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md)). There is no file watcher and no automatic reload (OD-E, default no). At each build, in this order:

1. Resolve the work root and discover the instruction sources and scoped rules; scan the skills catalogue; read the Notes index; resolve OS confinement
   (`[preferences].confinement`, the host's ability to wrap, detected once per process). Each of these is isolated: one failing source never blocks the session.
   **No project:** when the working directory is `$HOME`, an ancestor of it or `/`, no project root exists. Project instructions, rules, skills and Notes are **off**
   there, the global layers still apply, and one notice says so ([§3](#3-notice-lines-a-closed-set)).
2. Consult the operator's consent ledger for every source ([instruction-files.md](instruction-files.md)). Sources that need a person's answer are collected.
3. If any source of any layer (instruction files, scoped rules and project skills, [skills.md](skills.md)) asks, open **one instruction consent sheet** (a system-started question, the [sheet frame](#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27)
   with its wait clock), **the eighth place the system asks** (ADR-0147 counted seven: the approval card, the agent's question, the continue checkpoint, the run gate, the budget
   gate, the MCP consent card and the exit guard). No source asking means **no sheet**: a directory with no instruction file shows nothing and asks nothing.
4. Hand the session its bundle; the engine captures the labelled region **once per turn** ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md)).
5. Emit `session:context_loaded` (content-free counts) and show the notice lines of [§3](#3-notice-lines-a-closed-set).

**The consent sheet in a session.** While it is open the prompt, its rule, the status line and the hint are not drawn (the sheet's two key lines are the legend);
its rule label (`Instruction files`), title, rows and legend are [unit 3's frames](../../roadmap/phases/mvp-5/unit-3-instruction-files.md) (its §2.2), which
[instruction-files.md](instruction-files.md) follows. **Two answers** and no third: the approval *is* the memory (a content hash in the operator's ledger), so there is no separate "once" and no "always". The first turn **waits for the answer**: a message submitted before the
sheet opened is held and sent when it closes, and no key typed while it is open reaches the composer or answers it.

| Key | Does |
|-----|------|
| `Ctrl+Y` | **Approve this text** loads the listed sources and records each approved hash and baseline. See [the consent sheet](instruction-files.md#the-consent-sheet) for the renewal, changed-text and hidden-character variants. It admits repository text into the model's context, so it clears the approval card's input guards against the sheet's own acknowledged frame (dwell, quiet gap, typeahead window, lockout), as the checkpoint's `Ctrl+Y` does |
| `Ctrl+N`, `Esc` | **Skip for now** leaves the pending sources unloaded and the ledger unchanged. The skip applies to unchanged sources for the rest of this process, including another chat in Home. Use `/context` `[r]` or start a new process to review them again. Skipping is available before the first visible frame. |
| `Ctrl+C` | Skips the pending sources and arms the interrupt keymap. A second press inside the window ends the session. |
| `[v]` | Opens the inspection popup over the sheet with the full text and the diff since approval; `Esc` and `[b]` step back and never skip |
| any other key | Consumed. Typed text can never approve |

`Esc` and `Ctrl+C` never approve, and a skip is never remembered across processes ([ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md), OD-I1): the only way to load a source without a ledger entry is `--trust-instructions`. The sheet carries only host-authored text and file names that passed the consent-surface scrub (`<U+XXXX>` for every control and
invisible character, key tokens made inert), so a file cannot forge `[Ctrl+Y]` on it. A terminal below 80×24 says so and grants nothing.

### 2. Without a person to ask

The plain, `--json`, one-shot (`-p`) and every non-interactive chat driver have **no prompter and no hook**, so they fail closed ([instruction-files.md](instruction-files.md)):
a source loads only when its **exact current content hash** has a person's approval in the ledger; drift is never auto-accepted; nothing asks; every other source is
skipped and named on **stderr**, never stdout. `--trust-instructions` loads every discovered source and writes nothing; `--no-instructions` loads none.
Skills and scoped rules follow the same consent. The four-signal terminal check (`isInteractiveTerminal`) and a wired prompter must **both** hold before a sheet
opens, so a pipe that merely has a TTY on stdout never prompts into a stream nobody reads. The Notes tools (`propose_note`, `recall_note`) are not offered where no person
can see an inbox, and no capture runs ([notes.md](notes.md)). `relavium agent run`, workflow nodes and `invoke_agent` children build no bundle: each call site says
`instructions: off` explicitly. [commands.md](commands.md#one-shot--p---print) owns `-p`.

*Proposed, MVP-5 unit 9 (D103):* `-p --mode auto` is the one non-interactive chat that runs governed calls; its instruction loading follows this section unchanged, and its policy is [command-permissions.md](command-permissions.md#auto-without-a-person)'s.

### 3. Notice lines: a closed set

Every fact that changes what the model is given is **one visible line** the person can open with a command. Interactive surfaces draw it as a transcript notice (the `note`
margin, [the grid](#the-transcript-grid-mvp-11-unit-9-2026-11-27)); the plain and `--json` drivers write it to stderr. A notice names a file by its work-root-relative path through
the display sanitiser (terminal controls and host glyphs made inert, cut at 120 characters) and never prints file text.

| When | Line | Owner of the words |
|------|------|--------------------|
| A source was cut or left out by the budget | `Instructions cut to fit the budget: <path> · /context` (once per build; more than one source: `Instructions cut to fit the budget: <n> files · /context`) | [instruction-files.md](instruction-files.md) §7, the canonical home of these strings |
| A low-risk change was loaded without asking | `Instructions changed since you approved them: <path> +<a> −<r> · /context` (one line per source; more than three: `Instructions changed since you approved them: <n> files · /context`) | the same |
| The person skipped the sheet | `Instructions not loaded: <n> need your approval · /context` | the same |
| The global file changed | `Your global instructions changed since the last chat · /context` (once) | the same |
| `--trust-instructions` was used | `Instructions loaded without asking (--trust-instructions).` | the same |
| Headless, a source has no approval | `Instructions not loaded: <path> has no approval for its current content. --trust-instructions loads it for this run.` (stderr) | the same |
| The working directory is `$HOME`, an ancestor of it or `/` (no project) | `Not a project folder: only your global files apply · /context` (once per build; project instructions, rules, skills and Notes are off, the global layers apply) | the same |
| The ledger cannot be read, or is full | the fixed sentences of that page | the same |
| A rule, nested instruction file or skill became active, changed, was skipped or was refused by a cap | the closed set of [skills.md](skills.md) §12 (`rule active: …`, `instructions active: …`, `<name> changed since it was activated · use it again to reload`, `Too many active items: …`, `<n> skills skipped · /skills`) | [skills.md](skills.md) |
| The model proposed a note and it was **saved** (capture `auto_save`, or `mode` in `auto`, and the content gate held) | `saved note "<summary>" · /notes`: the model's whole summary (one line, at most 120 characters) through the display sanitiser (the store's notice channel) | [notes.md](notes.md) |
| A proposal went to the **inbox** (capture is not `auto`, the content gate failed, or the scope is global, which always waits) | `note proposed · /notes to review` | the same |
| A proposal was **held back** from an auto-save (plan mode, a network, OS or MCP tool already ran in this chat, a global scope, hidden characters, a link or address, code, a lead-in that talks to the agent, or ten unreviewed saves) | `note held for you: <reason> · /notes to review`; the closed `<reason>` words are [notes.md](notes.md) §4's (*proposed there — OD-N7*) | the same |
| The **first model proposal ever** (any outcome; an operator-owned flag, `taught.proposal` in `~/.relavium/notes-v1/.state.json`) | one four-line teaching notice after the notice above: `The agent saved a note. Notes are short statements that Relavium keeps on this computer and sends to the model you chat with. The agent wrote this one from your words. /notes shows the words it is based on, and deletes any note.` (copy as [unit 4](../../roadmap/phases/mvp-5/unit-4-notes.md) §2.4 draws it, *proposed — OD-U4-5*; shown once, never again on this computer) | [unit 4](../../roadmap/phases/mvp-5/unit-4-notes.md), [ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md) |
| The agent's **first covered file change** of a session | `Undo is on for this chat · open /undo to see covered changes.` then `Undo covers file-tool changes with a saved snapshot. It never covers commands.` (one dim notice, once per session; *unit 6's addition, OD-U6-16*) | [unit 6](../../roadmap/phases/mvp-5/unit-6-undo.md), [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) |
| The first command runs confined in the session | `Command ran confined: no network, writes inside the workspace and scratch.` |
| The person refuses a one-time retry outside confinement | `Kept confined: the command did not run again.` |
| A configured `auto` start without the person's current acceptance | `Started in ask mode: accept auto's risks in /mode to use it.` (once, at the start) | [command-permissions.md](command-permissions.md#the-acceptance) |
| A nested instruction source needs consent during an `auto` turn | `Not loaded: <path> needs your approval. It will be offered after this turn.` (the sheet opens after the turn) | [command-permissions.md](command-permissions.md#what-no-longer-ends-a-turn), which holds the string |
| A session starts with an available reviewer | The heading announces an extra call and warns about mistaken approvals. Shadow announces the extra call and makes no approvals. The expanded and inline text explains which messages and command go through the session provider and what the reviewer can approve. | [Reviewer notices](../../../apps/cli/src/chat/reviewer-port.ts) |
| The reviewer first approves a command | `A command is running without asking because the reviewer approved it. The reviewer can be wrong · /permissions` | the same |
| The first failure requiring a user decision | `The reviewer could not decide, so you were asked. Nothing was approved · /doctor` | the same |
| Three consecutive failures | `The reviewer is paused for this chat after three failures in a row · /doctor` | the same |

**The set is closed**: no other MVP-5 fact draws a notice, the first covered file change of a session is the one row that teaches undo (OD-U6-16), the first model proposal ever the one that teaches Notes (OD-U4-5), and the reviewer notices disclose the extra request and its consequences. **`/undo`'s own result is no transcript line**
([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) never edits the transcript and writes no session row): the result of `/undo` is its persistent Done step and the content-free
`session:undo_applied` event. `/remember`'s result is a three-second notification on the hint row, never a transcript line; the model's own auto-save, which the person did not ask for in that turn, **does** leave one (the `saved note` row).
A tool row whose write undo could not cover says so itself, each time ([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) §3).

The `Shift+Tab` skip of `auto` is a notification on the hint row (`auto needs your one-time acceptance first · /mode`), not a transcript line.

The [status line](surface-language.md#4-the-status-line) keeps the instruction
warning even when the source and Notes counts do not fit. Check `/context`
for the source list and `/notes` for pending proposals. A normal build with
nothing notable draws no notice. The machine event is `session:context_loaded`.

### 4. The mode text when OS confinement is active

[OS confinement](command-permissions.md#confinement-in-auto) applies
to eligible commands. It does not change Web access, the Auto effect or
the switch notification. The mode popup and startup-default confirmation
use the same effect. `modeEffectForUndo` adjusts only the sentence about
moves, deletes and new folders in Accept Edits.

**Current Auto text.** The Auto effect text describes the same risk policy on
each platform. [Confinement availability](command-permissions.md#confinement-in-auto)
describes how eligible verify commands run on a qualified profile.

| Where | Text |
|-------|------|
| The effect under the list, the startup-default confirmation | `Edits, commands, routine Web and approved MCP run unasked. Authored HTTP is off. It asks only before admin rights, sensitive Web calls, secret or instruction files, publishing, force-pushes, changes outside the project or discarding uncommitted work.` |
| The `auto` row of `/mode` before acceptance | `Enter review risks` opens the review. Four `Risk:` rows appear under the highlighted mode. After acceptance, `Enter use in chat` applies Auto when switching modes. |
| The `auto` row of `/mode` after the acceptance | `Risks accepted · /settings` in place of the four `Risk:` rows |
| The notification after a change into `auto` | `auto mode · acts on its own; asks only at hard stops` |
| `Shift+Tab` skips `auto` (not accepted) | `auto needs your one-time acceptance first · /mode`, on every skip |
| A configured `auto` start without the acceptance | `Started in ask mode: accept auto's risks in /mode to use it.`; with an older version stored, `Started in ask mode: auto's risks changed since you accepted them · /mode` |
| A chat in `auto` after acceptance is removed | `Switched to ask mode: auto's acceptance is no longer on record · /mode` |
| A chat in `auto` when acceptance cannot be read | `Switched to ask mode: your settings file could not be read, so auto's acceptance is not known · /settings` |
| The reviewer clause while the reviewer can approve | `The reviewer may approve some of those stops.` |

| Exposure | Row | Shown when `auto` is highlighted |
|----------|-----|------------|
| Commands run without a card | `Risk: commands run unasked, with your permissions` | always |
| Text the agent reads can steer it | `Risk: text the agent reads can steer what it runs` | always |
| Web, MCP and OS actions can run without a card (D90) | `Risk: Web, MCP and OS actions can run unasked even on queued turns` | always |
| Undo covers the file tools only | `Risk: undo does not cover what commands change` | always |
| The reviewer may approve a reviewable stop | `Risk: the reviewer may approve some stops and can be wrong` | The reviewer is on, has calls left and is not paused. Include an account awaiting confirmation on the first turn. Actual approval requires confirmation. |

`Risks accepted · /settings` replaces the four general risk rows after
acceptance. The reviewer risk row remains visible while the reviewer can act.
[Full Auto disclosure](command-permissions.md#what-you-accept-in-auto)

The [current Auto policy](command-permissions.md#the-auto-column-after-unit-9)
governs the actions behind this wording. Each approval card identifies
its mode, including Plan for built-in research.

### 5. Notes in a session

- **`/remember`** saves what the person typed, at once, to the project's Notes (`--global`: the operator's global Notes); its result is one **notification** (never a transcript line). Nothing is sent to the model by it.
- **What the model writes.** A proposal is the model's own one-line **summary** (at most 120 characters), an optional short body and a **quote**: an exact stretch of the person's own typed words (or their own answer to an `ask_user`) from this session, which is the evidence.
  The note keeps the quote, and `/notes` shows it as `From your words: <quote>`. The popups and commands are otherwise unchanged ([notes.md](notes.md)).
- **Capture** follows `[notes].capture` ([config-spec.md](../contracts/config-spec.md)): in `auto` a model proposal that passes the quote rule **and the auto-save content gate** (project scope; nothing the sanitiser flags, no link, code or secret-shaped text,
  no lead-in that talks to the agent, no duplicate, the rate limits, and no network, OS or MCP tool run in this chat) is **saved immediately, visibly and undoably** (the `saved note "<summary>" · /notes` line of [§3](#3-notice-lines-a-closed-set), and `d` or `Delete`
  in `/notes` removes it, as an armed `Enter` line and never a single key); anything else waits in the **inbox**, shown by `notes +N` and in `/notes`. A **global** proposal always waits there: only the person creates a global note directly (`/remember --global`, or by moving a note).
  A proposal never changes what the model reads in the **current** turn: the region is captured once per turn, so a saved note is in the next turn's request.
- Notes are **context, never instruction**: they sit below the instruction sections in the region and cannot set a mode, a grant or a scope (S8). They are never exported with the session
  and never enter `history.db` ([notes.md](notes.md)). That a model-written text persists across sessions is an accepted, recorded risk bounded by the gate above ([ADR-0153](../../decisions/0153-relavium-keeps-project-and-global-notes.md)).

### 6. Undo in a session

([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) owns the store, the popup's three steps and the revert; this is the session's side.) `/undo` opens at an **idle prompt only** (no turn, card or
sheet open), in standalone chat and Home chat on `development`. On a plain, `--json` or one-shot chat it says `Undo is not available in this chat.`

- **The first change teaches, once.** The first covered file change of a session adds one dim transcript notice (`Undo is on for this chat · open /undo to see covered changes.` and the scope line below, [§3](#3-notice-lines-a-closed-set)); an uncovered write says so on its own tool row each time. Undo is otherwise silent when it works.
- **The scope line, word for word,** at the top of every step it fits and in the empty state: `Undo covers file-tool changes with a saved snapshot. It never covers commands.` A command's writes are
  never captured: an approved command that changed files is a command, and it keeps asking as the policy decides.
- **What a revert does.** The list is by *undo turn* (`#u`: a counter of turns that changed a covered file, independent of the transcript's turn count). Choosing turn *k* reverts turn *k* **and every later turn**, newest first.
  A file is restored only when it **still equals the state the agent left**; one that changed since is **kept**, with the reason (`changed since`, `gone now`, `exists now`, and the rest of the closed set), and nothing is overwritten.
  A file the agent created is deleted only when it still matches the recorded object. A deleted file is recreated only into a vacant target with verified equivalent security metadata. If the profile cannot be verified, the undo copy is kept. The Confirm step is answered by `Ctrl+Y` through the popup host's chord guard.
- **The result is the Done step.** It persists until closed and lists each file as `restored`, `deleted`, `moved back`, `already restored`, `kept` or `failed`, with the reason for a kept file. **`/undo` itself writes nothing to the transcript** (the undo never edits
  it and writes no session row); a completed revert that changes the filesystem emits the content-free `session:undo_applied` event (`{ turn, files, restored, deleted, skipped }`).
- **A revert is a write.** It advances the session's write epoch once if it changed anything, so a verify-kind grant is paused by it
  ([command-permissions.md](command-permissions.md#the-verify-kind)).
- **The model is told.** The next user message carries a host-authored notice with the confirmed Undo result and asks the model to reread files before editing them. If a step needs inspection, the notice calls out the uncertainty even when no restoration or deletion was confirmed. It travels in the context region, outside stored transcript text. [ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) §7 defines the notice.
- **With undo off.** `[undo].enabled = false` (the operator's global setting): nothing is captured and the popup says so in its body.
- **Through a session change.** A model change in the same session keeps its undo history. A cleared chat starts a new history. Resume the previous session and use `/undo` to reach its remaining covered changes.

### 7. Type-ahead: queue messages while a turn runs

**Unit 7.** The queue applies to standalone and Home-hosted chats, in both interactive renderers. Home's landing prompt and the plain, `--json` and `-p` drivers have no queue. [ADR-0157](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) · [ADR-0170](../../decisions/0170-waiting-messages-form-one-follow-up-turn.md)

**While the chat works.** A model turn, a `!` command or another in-flight submit such as compaction makes the chat busy. Whenever the composer owns the keyboard, it stays live for typing, editing, history recall, the `@` picker and paste. Busy-state handling of the slash palette, reverse search, mode changes and thinking controls stays as it is. `Enter` queues a non-blank plain message, even while the queue is paused. Slash and shell lines stay in the draft and the notice reads `Commands and ! lines run when the chat is idle`.

The queue accepts eight items, up to 64 KiB per item and 256 KiB in total, with up to 20 attachments across all items. The byte limits count UTF-8 text and retained attachments. A release in progress counts towards the same limits. Refusal preserves the draft and attachments. The notice gives the reason in words.

| Limit | Notice |
| --- | --- |
| Eight items | `Queue is full (8) · take one back first` |
| Item size | `That message is too long to queue · 64 KiB at most` |
| Total size | `The queue is at its size limit · take one back first` |
| Attachment count | `Waiting messages can carry up to 20 attachments · take one back first` |
| Missing verified file reference | `Could not verify a file attachment · select it again before queuing` |

**Attachments.** A queued message carries the file handles the operator selected in the picker and the bounded results of previously run commands attached to the draft. A file selection lasts while its original marker remains in the draft. Typed, pasted or recalled markers stay plain text and cannot create a file selection. The picker keeps its held-`Enter` guard. On release the chat re-reads only the selected files through the existing read floor and checks that each canonical touch matches. It frames the fresh contents and any retained command output as untrusted, as on an ordinary submit. A command attachment never reruns a command. Each attachment belongs to the message where it was selected. If outbound preparation fails, all items stay queued and a notice tells the person how to retry or edit them. Taking an item back restores its draft and attachment selections under the same rules. [Input ergonomics](#input-ergonomics-25d-adr-0061)

**When it sends.** The host claims all waiting messages at release and sends them together in one normal turn. The model and transcript preserve the arrival order within that turn. The unsent draft stays separate. The strip distinguishes messages preparing to send from new arrivals, which wait for the next eligible ending. The claimed group counts toward the limits until the host has evidence that the request reached the provider transport. If a local check declines the request or sending remains unconfirmed, the group stays paused for review. Queued items stay out of saved history, input recall, exports, events and `/copy` until dispatch is confirmed. This includes a message moved into the queue when a late budget check pauses it. Removing it leaves no new entry in Up or Ctrl+R. A paused skill invocation stays editable with its arguments outside recall. A release uses the existing mode and tool policy. The strip discloses when `auto` can continue without asking.

| Situation | Release |
| --- | --- |
| An ordinary turn ends with `stopReason: 'stop'` and no error or interruption | One automatic release when idle, with the queue unpaused and keyboard clear. The host consumes the ending before preparation |
| A plain composer `Esc` stops an active model turn with messages waiting | After the stopped turn settles, send the waiting messages together |
| An explicitly capped conversation reaches its turn limit | Keep waiting messages paused and keep the current draft. Use `↑` to take back a waiting message from the empty composer. |
| A failure, other interruption, checkpoint stop or session teardown | Clear automatic eligibility. The queue pauses when the session can still accept work |
| No eligible turn ending | A queue prepared behind shell work or compaction waits paused after that work. Use idle `Enter` on an empty draft |
| Work, attachment preparation or submit in progress, or a keyboard owner open | Wait. This covers docked approvals, questions, checkpoints, consent, popups, native prompts, the palette, search and the picker |
| Queue paused | An idle, unobstructed `Enter` with an empty draft sends the waiting messages together and un-pauses on successful submit. A new draft sent while idle leaves the queue paused |

**Stop and resume.** In the active composer `Esc stop & continue` ends the answer and advances waiting messages after settlement. While the group is preparing to send, `Esc pauses the queue` keeps it available for review. An unsent draft stays in the composer. During work, `Ctrl+C` stops the turn, pauses the queue and arms exit for two seconds. Leaving in that window loses the draft, attachments and waiting messages. A forced exit also loses them. A stop owned by a shell, approval, question or checkpoint also pauses. When a card stops work, the pause is set before settlement and the existing rejection ordering applies. A question's own-answer field close and full-view navigation still step back. A refusal that returns to the same model turn remains a card answer. The armed second `Ctrl+C` ends the session even if the first interrupt already settled. The [queue key table](surface-language.md#8-glyphs-and-keys) covers the unarmed idle ladder and the count in the exit hint.

**Manage waiting messages.** With a visible pending message, `Ctrl+X` offers `q` for Queue. When idle it also offers `r` for Rename chat. Press `q` to see the first waiting message and `[d] Remove message · Esc back`. Use `d` once a readable preview is drawn to remove just that message and return to the composer. When a preview is unavailable, the view offers `Esc back`. The active answer and the remaining messages keep their ordinary schedule. An empty-draft `↑` takes back the most recent waiting message for editing. [Keys](surface-language.md#8-glyphs-and-keys)

**Keyboard ownership.** A docked approval, question, checkpoint, consent or other keyboard owner hides the strip and receives input ahead of the composer. The draft and queue keep their contents. Input that the owner drops goes to neither. Queue keys do not answer cards or confirm a second step. Each key and paste reaches the chat's existing input-evidence path before routing, including while input is blocked, in both hosts. A release is a host action and cannot affect an input guard. If a terminal separately delivers `Esc` and `Enter` at a card, `Esc` performs the card's normal action and the next event follows the remaining owner and work state.

**The question card.** It waits for 1.5 s of quiet after the last foreign input when it opens, and swallows keys and paste during that time with `Typed keys are ignored for a moment`. Each swallowed input restarts the wait. `Esc` and `Ctrl+C` bypass it. After the wait, the usual acknowledged-frame 250 ms settle still gates answer input. The card also disregards repeated Enter from queuing, manually releasing a queued draft or choosing a file in the picker. Paste can edit an explicitly opened own-answer field after these gates and a separate answer action is required. [The question card](#the-question-card--mvp-3d-adr-0132)

**The strip.** It shows the waiting count and state, followed by up to three unnumbered previews in arrival order. While the turn runs, the queue management keys appear alongside that count when the controls are available. The prompt keeps both ways to stop visible. During outbound preparation the previews stay visible and the hint offers Escape. With more than three messages it shows the first, `… <m> more` and the last. Short first lines are cut to width after the terminal and bidirectional scrub and explicit host-glyph blanking. A first line longer than 512 UTF-16 code units shows `Long first line · take back to edit`. The strip occupies up to four rows in both renderers and has no timer of its own. At 80×24 the prompt, status, hint and space for at least one transcript row still fit. The legend offers only the actions available in the current state. In `auto` the header explains when queued work can continue unasked, including when resuming a paused queue. [Queue copy and keys](surface-language.md#8-glyphs-and-keys)

**Lifecycle.** When replacing an open chat, `/clear` and `/resume` discard the reviewed queue on success. Cancelling the selection keeps the queue. If the old writer has already closed when a replacement fails, reopen the original session from the same Home to recover the paused work. If the first chat fails to start, the first message returns to the prompt and stays out of Up and Ctrl+R history until sent. `/clear` says `Cleared · <n> queued messages discarded` and a successful `/resume` says `<n> queued messages discarded` when items were dropped. A `/models` reseat keeps the queue paused and says `<n> queued messages kept and paused · when sent: <provider> / <model>`. Ending the chat, a crash or a closed terminal clears in-memory items.

### 8. What each boundary does

| Item | `/clear` | `/models` reseat | `chat resume` (a new process) | A chat in the Home |
|------|----------|------------------|-------------------------------|--------------------|
| Instruction sources and rules | rediscovered, the ledger consulted again; a sheet only for what asks (a source **skipped in this process is not asked again**) | **reused: the loaded bundle is kept**, nothing is re-read or re-asked | rediscovered: **a session never inherits consent** | each chat build discovers afresh |
| Skills catalogue | rescanned | reused (the loaded bundle) | rescanned | rescanned |
| Active skills, rules and nested files (`session_active_context`) | **dropped** (a new session id) | kept: the held bytes are re-projected on each request and re-hashed **in memory** (no file work on the capture path) | kept, each file **verified against disk** now; a changed file is dropped with a notice (as at a `/context` reload) | as the chat |
| Notes | re-read | reused (the index is re-read when the store changes, never per turn) | re-read | re-read |
| Notes inbox (pending proposals) | stays in the store | stays | stays | stays |
| Exact-argv, tool-level and kind approvals (the approval cache, the write epoch) | **lost** | **lost** (a new model is a new trust context, [ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)) | **lost** | lost when the chat ends |
| Legacy command grants (retired) | ignored | ignored | ignored | ignored |
| Undo index (`undo-v1/<sessionId>`) | a **new** session id: the new chat starts empty; the old session's snapshots stay until retention and are reachable by resuming that session | the same id: continues, turn numbers continue | the same id: its earlier turns are listed, subject to retention and the per-file conflict check | per chat |
| Type-ahead queue | discarded with a count | kept and paused, with the destination named | discarded with a count when replacing an open chat | discarded when the chat ends. Home's landing prompt has no queue |
| Mode | the configured starting mode (unchanged) | the configured starting mode (unchanged) | the configured starting mode | as the chat |
| OS confinement | the process's cached state; the unavailable notice is said once per session | the same | detected in the new process | as the chat |

`/compact` and `/trim` change the conversation window and nothing in this table: the region is independent of the window and the summary gates ([ADR-0149](../../decisions/0149-the-model-request-has-a-labelled-context-region.md)); a `memory: none` agent
gets no region and no environment tail at all.

### 9. The reviewer in a session

An interactive `auto` chat with current risk acceptance can consult the optional
reviewer on eligible hard stops. `shadow` compares the outcome and keeps the
ordinary approval card. `on` may approve the single command. The command policy
and the user's authority continue to apply. Print runs use the unattended
command disposition. [Command permissions](command-permissions.md#the-reviewer-after-unit-9)

[Session review](../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md)
uses a separate request with no tools. On a model, route or account change,
drop the typed message window. Carry refusals, counts, the failure pause
and reviewed transcript marks. An unsampled account cannot approve a stop.
Recheck the selected connection and catalog authority before acting on a verdict.
A local credit refusal skips review without counting as a failed call.
`/clear` resets that state while keeping the bound model's authority. A resumed
session starts with an empty reviewer window and rechecks the saved model and
provider against the operator's configuration. The reviewer's usage is already
included in the session totals. [Reviewer contract](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)


### Open decisions of this section

The ids this section cites and does not define elsewhere. Each is the smallest choice the drafting pass made; those the maintainer must rule on are in [Awaiting the maintainer](../../roadmap/phases/mvp-5.md#73-awaiting-the-maintainer).

| Id | Question | Smallest choice made here |
|---|---|---|
| `OD-CS1` | Does `Ctrl+C` on the consent sheet get its own row of the interrupt keymap? | One new row beside the checkpoint's: the first press skips this session and arms the keymap, a second inside the window ends the session |
| `OD-CS4` | What are the words of the reviewer's clause in the `auto` effect? | See the [reviewer clause in §4](#4-the-mode-text-when-os-confinement-is-active) when the reviewer can act. |
| `OD-CS5` | What are the closed words of the `/mode` risk rows (D101)? | See the [four general risk rows and conditional reviewer warning in §4](#4-the-mode-text-when-os-confinement-is-active). |

The queue decisions are recorded in [ADR-0157](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md#10-keys-and-evidence), with the selected keys in the [terminal evidence](../../roadmap/phases/mvp-5/implementation-log.md#u7-terminal-key-evidence). See [ADR-0151](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md) for `OD-I1`, [notes.md](notes.md) and [unit 4](../../roadmap/phases/mvp-5/unit-4-notes.md) for `OD-N7` and `OD-U4-5`, [unit 6](../../roadmap/phases/mvp-5/unit-6-undo.md) for `OD-U6-16` and [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md) for `OD-U9-11`.

### 10. Pins (tests the build must carry)

1. A build with nothing that asks opens no sheet and draws no notice; a build with one asking source opens exactly one sheet and the first turn does not start until it closes.
2. The consent sheet has exactly two answers: `Ctrl+N`, `Esc` and `Ctrl+C` load nothing and write no ledger line, and the skip is remembered for the process (`/clear` and a reseat do not ask again; `/context` `[r]` does); `Ctrl+Y` inside the guards writes one `approved` entry per source; a `Ctrl+Y` inside the dwell or lockout answers nothing; a `/models` reseat re-reads and re-asks nothing.
3. A file whose text contains `[Ctrl+Y] Approve this text` or a key token cannot forge a key on the sheet or in `[v]` (scrubbed, S14).
4. A non-interactive driver never opens a sheet, loads only an exact approved hash, and writes its stderr lines, never stdout lines; `--json` stdout stays schema-valid.
5. The notice table: each row appears once at its trigger (the first-change undo notice once per session; the Notes teaching notice once ever; the no-project notice once per build; the `Kept confined` notice once per refused offer; the four reviewer notices once per session or chat as their rows say), none appears on a quiet build, each interactive notice names a file only by the sanitised relative path, and `/undo`'s own result and `/remember`'s are no transcript line.
6. Check the Auto effect, notification and risk rows against §4. OS confinement leaves the wording unchanged. Show the four general risks in order before acceptance and replace them with the settings reminder afterwards. Show the reviewer clause and warning only while the reviewer can act. Keep the short notification free of risk rows.
7. `/undo`: opens only at idle; the scope line is verbatim; the first covered change of a session shows the teaching notice once; a changed file is kept and never overwritten; a revert of turn *k* includes every later turn; a revert is a write (the session write epoch advances); the transcript gains no line and the event carries no file name or content.
8. The queue pins each capacity refusal, attachment-selection rule and release-table row. Exercise clean eligibility consumed once, an errorless abort, stop before card settlement, shell interruption, an already-paused queue, failure of a steer read with no automatic retry and armed-second-press priority after work settles. [Unit 7 test plan](../../roadmap/phases/mvp-5/unit-7-input-and-entry.md#6-test-plan)
9. In both hosts every delivered key and paste is recorded before routing. Exercise each card kind, popup and native prompt with typing and paste, plus the question's sliding wait, frame settle and own-answer path. The composer and queue retain their bytes while a card owns the keyboard. A release changes no guard. [Unit 7 test plan](../../roadmap/phases/mvp-5/unit-7-input-and-entry.md#6-test-plan)
10. The boundary table, cell by cell, for the approval cache, the active set, the undo index and the queue.
11. `chat-keys.test.ts` presses the implemented queue keys on a mounted chat in their live states and checks the host return wording in the `interrupt` help. The implementation matches the [canonical queue key table](surface-language.md#8-glyphs-and-keys).
12. The reviewer: the suffix `· reviewed` appears only on a reviewer pass; an abstention shows the normal card with `reviewer_abstained` and says nothing else; `off` and `shadow` change no card; no new command, flag or status segment exists for it; the session-start notice appears only with the reviewer `on` (with `They run unconfined here.` only where confinement is unavailable), the first-approval notice once per session, and each is a closed string; the `/mode` risk rows appear exactly as the table of §4 says and never carry a meaning in colour alone.
13. A model-saved note shows its whole summary in the `saved note` line and its quote as `From your words:` in `/notes`; a global proposal reaches the inbox, never the store directly.
