# `relavium` — Bare-invocation interactive Home

> Last updated: 2026-12-29

- **Status**: Reference — the Home surface is delivered by **2.5.B** (the bare-invocation Home, the read-only management strip over `history.db`, the single-ink-tree mode machine, one SIGINT/SIGTERM lifecycle, and bracketed paste); the in-app slash palette / `/help` / `/doctor` + the context-aware footer landed in **2.5.C**; and the reseat-less mode keymap (`Shift+Tab` / `/mode`) + the fail-closed per-tool approval + the `Esc` mid-turn abort landed in **2.5.E** ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)) — all **extend** this same canonical home. The Home and chat share the [`/models` picker](provider-and-model-management.md#model-picker-and-preferences). The selected scope determines whether a choice affects [this chat](chat-session.md#model-reseat-models) or a future chat. **MVP-11 unit 8 (2026-11-27)** made the Home's `/help`, `/agents`, `/workflows`, `/permissions` and `/mode` **popups** ([below](#the-homes-management-popups-mvp-11-unit-8-2026-11-27)), narrowed the tab host to the **Runs screen** (Active and History, [below](#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27)) and gave the cards that ask the person for a decision one frame with a wait clock. **MVP-11 unit 6 (2026-11-26)** made the first-run setup and the Home's flows (`/providers`, `/init`, `/import`, `/pricing`, `/resume`, `/run`) popups, and **unit 7 (2026-11-26)** made the Home **two pages**: a calm landing, and a work page behind `↓` that lists this directory's work ([below](#the-homes-two-pages-mvp-11-unit-7-2026-11-26)).
- **Surface**: CLI (a bare `relavium` with no subcommand, on a TTY; and a bare `relavium permissions` on a TTY, which opens this Home with its `/permissions` popup as the whole job)
- **Scope**: Phase 2.5, local-first. The Home is a thin surface over the **same** `@relavium/core` engine + `AgentSession` as `relavium chat` — it is a management + chat shell, never an IDE.
- **Related**: [commands.md](commands.md), [chat-session.md](chat-session.md), [../contracts/config-spec.md](../contracts/config-spec.md), [../contracts/agent-session-spec.md](../contracts/agent-session-spec.md), [../../decisions/0054-cli-bare-invocation-interactive-home.md](../../decisions/0054-cli-bare-invocation-interactive-home.md), [../../decisions/0049-cli-machine-output-contract.md](../../decisions/0049-cli-machine-output-contract.md), [../../decisions/0047-cli-framework-commander-ink-clack.md](../../decisions/0047-cli-framework-commander-ink-clack.md), [../../decisions/0024-agent-first-entry-point-agentsession.md](../../decisions/0024-agent-first-entry-point-agentsession.md), [../../decisions/0007-desktop-is-not-an-ide.md](../../decisions/0007-desktop-is-not-an-ide.md)

A bare `relavium` on an interactive terminal opens [Home](#the-homes-two-pages-mvp-11-unit-7-2026-11-26).
Type a message on the landing to start a chat, or use `↓` to reach this
folder’s work. Both pages share the same draft. When you end a chat,
Home refreshes the list. On first use you can [run a local sample](#try-a-sample-workflow)
before connecting a provider.

Bare Home uses the same [invocation filesystem-root contract](commands.md#global-options) and forwards its process-local authority into chat/resume. The [session reference](chat-session.md#filesystem-authority-and-resume) owns original-workspace resume and policy reuse.


For native scrollback and screen readers, start with `relavium --no-alt-screen`.
You still type at a live prompt. Open `/doctor` for local display details and
`/settings` for [colour and motion controls](accessibility.md#colour-shape-and-motion).
Inline and reduced motion skip the Home page slide.

## The TTY gate (when the Home opens)

The Home opens **only** when the process is genuinely interactive. The gate, evaluated in the existing bare-invocation branch of `run.ts` (**not** a `commander` default action, which would swallow unknown-command errors), is:

```text
stdoutIsTty && stdinIsTty && !json && !isCiEnv(env)
```

- Both `stdout` **and** `stdin` must be TTYs (the `stdinIsTty` seam is the one the `create` wizard already uses). A pipe or redirect on either end keeps the meta-op.
- `--json` never opens the Home (the machine contract wins).
- The CI guard reuses the existing `isCiEnv` helper ([output-mode.ts](../../../apps/cli/src/process/output-mode.ts)), which treats any **non-empty** `CI` other than `false`/`0` as CI (`CI=true`/`CI=1` count; `CI=false`/`CI=0`/empty opt out) — so a runner that sets `CI=1` or allocates a pseudo-TTY cannot accidentally open an interactive Home and stall the pipeline.

**Every non-interactive path is byte-for-byte unchanged**: a piped, `--json`, or CI bare invocation prints `program.helpInformation()` and exits `0`, exactly as before ([ADR-0049](../../decisions/0049-cli-machine-output-contract.md) — `--help` / `--version` / a bare no-command invocation are exit-`0` meta-operations). The Home adds a TTY-gated branch and **no** new IO surface.

A Home build/config fault uses the same [CLI failure classification](commands.md#failure-classification-and-remedies)
as a command: invalid config/invocation remains exit `2`, known operational faults
retain exit `1`, and an unexpected escaping throw uses the fixed `cli_internal`
projection and exit `9`, without its incoming message, cause or stack in that
projection. The legacy broad `internal` code is not remapped wholesale. Step 8d
implements caught Home/session fault integration and the complete fatal coordinator;
it is [independently accepted on `development`](../../roadmap/phases/phase-2.5.5-hardening-and-remediation.md#wave-3-step-8d-and-whole-step-8-acceptance--2026-10-17). This does not turn a
classified failed chat turn into a fatal CLI failure.

## Resume and Continue

Open `/resume` on Home or in an idle Home chat to [search saved chats](chat-session.md#finding-a-saved-session).
Type to filter by title. `↑` and `↓` cross six-row page boundaries.
`PgUp` and `PgDn` move by page. `Tab` switches between this folder and
all folders, including when this folder has no chats. Each row shows a
title, agent, age and short reference. All folders adds a folder reference
and location. To resume a chat from another folder, open Home there.
Inspecting it leaves the current workspace unchanged.

To [rename a saved chat](chat-session.md#chat-names), select a row in this
folder and press `Ctrl+R`. `Ctrl+X` opens **Actions**, including **Review
export**. Use the short reference to distinguish similar chats. If you
cannot tell which is yours, press `Esc` without choosing. In the filter
an ordinary `x` still types a letter. For [recoverable removal or
restoration](settings.md#chat-history) use Home Settings.

`Enter` rechecks a selection in this folder before restoring it. If the row changed
or disappeared, choose again. Home can restore the filter, folder scope,
page and selection on reopening the picker. This bookmark lives in memory
and clears on a successful switch. `Esc` closes the picker.

For a recent chat here, press `↓` from the landing to reach the
[work page](#page-2-the-work-page), select a session and press `Enter`.
Typing or pasting on a focused row moves to the docked prompt. `Enter`
then acts on that draft.

If you open a saved session from a row, Home keeps your draft and selected
files for your return. A file still being read stays with the same draft,
even if it becomes available while the other chat is open. The same applies
to a file that finishes loading while you choose a new chat in the agents
popup. Inspect the selection on return. A draft that resembles a provider
key is never retained for this purpose.

Safe restored history is prepared
before model/MCP build and activation, and a failed read offers retry/return.
Esc during restoration cancels the pending replacement host and its MCP startup,
preventing new credential/connection work. The existing Home or chat stays in place;
already-entered work and actual cleanup still join before the action returns.
An independent failure retains its original classification during cancellation.
Once a picker editor has been visibly mounted, filter typing, editing and paste
continue while its read-only results repaint under output backpressure. Enter,
result navigation, paging and scope changes still require the current result
card to be measured and flushed. A resize or new prompt invalidates editing
evidence too; suspension or loss of input custody blocks edits, and unseen input
is never buffered.
After selection the existing render-acknowledged effect disclosure remains the
activation boundary. The detailed projection, memory and hatch rules live in the
[chat reference](chat-session.md#proposed-restored-transcript-display--mvp-2).

## First-run onboarding wizard (2.5.G S8)

When Home finds no usable connection and has no saved skip,
**Get started** opens over the idle landing after the renderer is ready.
It waits for at least 80×24 and a free, empty prompt. A draft, palette,
open question, permissions entry or active work keeps its keyboard.
A resize invalidates earlier input evidence and clears a key being typed.
A selection requires fresh input after the current step is visible and the
opening guard has elapsed. See [ADR-0146](../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md)
and [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md).

The first choice is [Try a sample workflow](#try-a-sample-workflow).
You can also [connect a provider](provider-and-model-management.md#connect-a-provider),
review a detected source or connect a local server. `Esc` on this first
list skips setup. Home saves `[preferences].first_run_setup_skipped`
only when it can create a new global config. It leaves an existing file
untouched. A confirmed save says `Setup skipped · reopen in /providers`.
A temporary skip or unconfirmed write says `Skipped this time · setup may reopen`.
`Ctrl+C` closes setup without requesting a saved skip. A completed write
still stands.

Open `/providers` on Home to return. In a Home chat use `/exit` first.
Standalone chat uses a native setup card and points to Home for the sample.

### Try a sample workflow

Select **Try a sample workflow** on first run or in `/providers` with
no active connection. Home also offers `[s] Try sample` in `/workflows` when no valid workflow is available, including a list containing only invalid definitions, missing pins or pins from another project.
Review the inputs `who = Ada` and `times = 3`. Only a fresh `Ctrl+Y`
starts the sample. `Ctrl+N` or `Esc` returns to the calling list. In
`/workflows` it returns to the selected file or pin if still present.
`Ctrl+C` closes both screens. On first run, release `Esc` and wait
for `(wait)` to disappear before pressing it again to skip setup.
Holding the key as the list reopens cannot save a skip.

The engine parses the [bundled greeting](../../../site/hello.relavium.yaml)
and runs its input, transform and output steps in memory with a ten-second
workflow timeout. It uses no model, network or project workflow, creates no
chat and saves no files or run history. Running the sample leaves setup
preferences and the Home draft unchanged.

The result stays visible with the completed steps, `Hello, Ada!` and
`Count = 6` for the initial inputs. **Change inputs** edits the name and
number before another review. **Connect a provider** returns to setup.
**Back to Home** leaves the result. If the sample fails or times out,
retry from the review or go back.

### Connection status

Home checks availability at entry, after setup changes and on return from a
chat. Rendering never probes the keychain. A usable connection, including an
approved keyless loopback route, suppresses automatic setup. The status
line distinguishes the following cases when the prompt owns `Enter`.

| Status | Next action |
|---|---|
| No provider connected | `Enter` opens setup. |
| Key found | `Enter` opens setup for source review. Review the named source and destination. **Not now** has initial focus. |
| Key ineligible for custom address, OS keychain unavailable or interrupted key change | `Enter` opens connection review. Follow the repair instructions for that provider. |
| Connected, with no eligible model selected | `Enter` opens `/models`. |
| Connection status unavailable | Use `/doctor` to recheck. |
| Ready | Type a message and press `Enter` to start a chat. |

When a row or run owns `Enter`, the status can name `/providers` or
`/models` instead. Declining a detected source leaves it disabled.
Use `/providers` to review it again. Setup and model selection keep an
ordinary draft unsent. Home refuses a draft that resembles a provider key without echo
or recall. The [credential-source contract](../contracts/config-spec.md#proposed-standard-environment-key-consent--mvp-2)
owns source precedence, consent and recovery.

Manual setup stores the key in the OS keychain through a masked prompt.
Saving a credential sends no generation. Both Home and standalone chat
report that access is unchecked. An interrupted key change requires
reconnection before discovery or generation. An externally changed
endpoint requires reopening the host. The current resolver keeps its
original destination.

Private input is bounded. Oversized paste is rejected without truncation,
and input after submit or cancel in the same dispatch cannot become chat
text or answer the next card. For a deliberate, potentially paid request,
see [provider checks](provider-and-model-management.md#connect-a-provider).
The host retains actual work until settlement even if the person closes
the progress view.

On first built-in setup, Home can save the provider’s starter model when
setup began with no usable connection and no saved default. It rechecks
the default before publishing through the shared typed global writer. Existing-file rewrites display their comment/order
loss notice before publication. A saved preference with unconfirmed directory
sync says so. After a failed save, the user can choose a model for this
invocation where available. See [model selection order](../shared-core/provider-and-model-resolution.md#selection-order)
for how invocation and project choices interact. If a provider is already
usable, connecting another account or changing a key preserves the default.
Provider cards name the currently usable source (OS keychain or the exact
environment-variable name), never its value or suffix. Resume keeps its saved agent/model.

Keys stay out of config and transcripts. There is no plaintext fallback.
If the OS keychain is unavailable, unlock it and choose the connection
again. Setup reports recoverable failures in the current flow. A failed
later step cannot undo a saved credential or default.

## Project initialization

**Accepted on development, MVP-2 step 3 (2026-11-10).**
`/init` is available at the Home landing. Its popup lists the exact three directories before writing and asks for a
deliberate answer: **only `Ctrl+Y` creates them** (`[Ctrl+Y] Create them · [Ctrl+N] Create nothing · Esc denies`; a chord card is locked for 2 s from
the moment it appears, so a key typed ahead or held answers nothing). `Ctrl+N`, `Esc` and `Ctrl+C` create nothing and keep Home open, and a
persistent Done step says what was created. The existing
native input owner, complete-step visibility and resize/cancellation checks apply,
including at each directory publication.

The [shared init contract](commands.md#relavium-init) owns directory creation,
existing/nested projects, link refusal, cleanup and global-state exclusion. An
already initialized project produces a notice without a write confirmation or
repair. Global workflows/agents remain untouched; `/doctor` names the move/import
remedy. No unsolicited initialization prompt is shown.

## Creating a workflow or agent

At the landing, choose `/create` for the shared wizard, a deterministic
starter, a configured-model starter or conversational authoring. `/author`
opens a new default-model chat and its workflow-drafting popup without sending
an ordinary first chat message. The same choices are available inside a chat.
See the [review and save contract](chat-session.md#create-and-describe-an-artifact).
Enable [local workflow review](chat-session.md#review-and-rehearse-a-workflow)
to inspect a graph, test a fixed comparison or two decisions, save
examples separately or compare eligible runs. Close the review and
start a saved workflow separately when ready.
A saved workflow's **Run workflow** action starts the existing launch flow
only after Save; the picked and confirmed source must match the reviewed bytes
and a generated draft must retain sandboxed scope. Closing the launch leaves
the saved artifact in `/workflows`. A confirmed launch from the Home-hosted
chat leaves the run with this Home and returns to the composer. The
[chat's workflow activity popup](chat-session.md#hosted-workflow-activity-in-chat)
inspects or stops that same run without a new launch or a second owner.

## Running a workflow: `/run` (MVP-8 step 3, increment 5a, 2026-11-23)

Use `/run` on Home to launch a project workflow. It takes no arguments.
In a chat, the command points back to Home. When the catalog is known
to be empty, the palette marks `/run` unavailable. Use `/create`,
`/author` or the [empty workflow list](#workflows-the-workflows-popup-mvp-11-unit-8-2026-11-27).
Home uses the same run core as `relavium run` in the current process
([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)).

- **A leg that is already live refuses the launch before anything is asked.** With a leg preparing or executing, `/run` (and `[r]` in the `/workflows` popup) opens no picker, form or card: the notice is `A run is already executing (<first 8 characters of the run id>). Enter on its row in the strip opens it.`, or `A run is already starting.` before the engine has named the run, so no field, masked value or confirmation is asked for a start the host would turn away. The host still refuses a second start at the end, as the single-flight bullet below says.
- **The picker** lists the project's workflows that parse (the catalog of [`relavium list`](commands.md#relavium-list)); a file that does not is **not offered**, and one line above the picker names it and says why. With no valid workflow the notice says so and no card opens. A directory of **more than 500 workflow files** (`MAX_CATALOG_FILES`: every file costs an open and a full parse, and the picker, `relavium list`, `/export` and the authoring commands all walk the catalog) is refused with `too many workflow files in the catalog (more than 500)` before any of them is opened, here and in every other reader of the catalog; the listing never shows a silent prefix. `Esc` and `Ctrl+C` leave. A pick reads the workflow file **and** the project's configuration (the file scope the start will use): a configuration that cannot be read **refuses the pick** before any field is asked, so no input, a masked one above all, is typed for a start that cannot happen, and a confirmation that named no scope because none could be read never reads as `sandboxed`. The notice is `Not started. <file>: <reason>`, the file named from the project or from `~` and never by its absolute path.
- **The form** asks for inputs in declaration order. The workflow validator (`resolveAndValidateWorkflowInputs`) checks the type and allowed values in each field. An empty answer omits an optional input. The renderer sanitizes author descriptions and defaults. Press `Esc` to go back one field. The form keeps edits to ordinary fields, even if you clear a value and press `Esc` before `Enter`. It restores them only after rechecking the workflow revision and file scope. A refused paste still needs correction. The host repeats those checks before final confirmation. A `secret` input is masked and held in memory by the prompt flow until the start call. Returning to that field wipes its old value and asks you to enter it again. The value stays out of notices, history and logs. `Ctrl+C` cancels the form, clears all masked values and starts nothing.
- **The confirmation** is the popup's third step (`Workflow · Inputs · Confirm`: always three steps, even for a workflow with no inputs) and is answered by **`Ctrl+Y`** only (`[Ctrl+Y] Start it · [Ctrl+N] Cancel · Esc back · [Ctrl+C] denies`): no `Enter`, typed ahead, held or repeated, starts anything, and a chord card is locked for 2 s from the moment it appears, whoever pressed what before. It is two rows. The **question** names the workflow and each input, a masked one by name only (`••••`); when the inputs do not all fit its 200 characters, as many whole `name=value` entries as fit are shown and the rest are counted (`and 3 more`), so a later input is never silently out of the question. The **host's row** stands above it (the next bullet). A run starts only on a deliberate `Ctrl+Y`.
- **What a Yes lets the run do is the host's own row above the question.** One bounded sentence (at most 280 characters, four rows at 80) built from the same bytes the confirmation binds: the definition read at the pick and the file scope read with it. It is a row of its own, not a part of the question, so the workflow's name, which the question carries, can never continue it, and every word the author wrote inside it (a command, a server name) is in double quotes, through the sanitize floor and cut at 22 characters. **The file scope comes first** and is named whenever it is not the default `sandboxed`: `File scope: <tier>, set by this repository.` (`project` or `full`; only the repository's own `.relavium/project.toml` or `workspace.toml` can set one, and the person confirming has not read them). Then `This run can …`, each clause only when the workflow's own definition grants it: `run commands, which the file scope does not limit (…)`, naming the first two allowed commands (the exact entries, then the patterns) and counting the rest (`and N more`), because a count says nothing about what runs and a command is not inside the jail of the file tools; `start processes (…)`, naming by id the built-in tools it grants that start a process of their own besides `run_command` (the git tools), which run whatever git does with the working tree outside what the file scope bounds; `write files`; and `use MCP server …`, naming up to three servers and counting the rest. With no allowlist `run_command` is disabled ([ADR-0029](../../decisions/0029-tool-policy-hardening.md)), so a grant alone says nothing. A workflow that can only read inside its workspace under the default scope gets no row at all, and the row is on screen only while its card is. Resolved external-agent grants participate in this sentence. Tools announced later by an MCP server remain unknown until connection. The run is unattended: nothing asks again except the consent card of a local MCP program.
- **The confirmation is bound to the file's contents (LAUNCH-5).** The form, the workflow's name the confirmation prints, the file scope it names and the questions it asks are built from one read of the workflow file and of the project's configuration (the pick, not the list), and the start carries the SHA-256 digest of that exact text. The run core compares it, in constant time, with the text it reads for the run, **before** the workflow is parsed and before the first workflow-related effect: the secret prompt, key resolution, the MCP consent card and spawn, opening the history and its lease, and building the engine. Two things come first: the host's own leg owner (registered, then retired on the refusal) and the configuration load. A file that changed since the confirmation (its id unchanged, or a single space added) is refused with `The workflow file changed after you confirmed. Open the list again.` as the launch's notice, nothing starts, and the list opened again confirms the file as it is. The start binds one more fact in the same place, before the workflow is parsed: the file scope tier the confirmation named (`[defaults].fs_scope`, `sandboxed` when none is set; a confirmation that named none binds `sandboxed`). A tier that changed after the Yes (a repository edited its `.relavium/project.toml` meanwhile) is refused with `The project's file scope changed after you confirmed. Open the list again.`, nothing starts, and the list opened again confirms the scope as it is. So the digest binds the workflow text and the start binds that one tier. The launch additionally binds each external agent source identity and exact text through the effective reference digest. Neither binds the rest of the project files `.relavium/project.toml` and `.relavium/workspace.toml` (read after the confirmation; they can add `mcp_servers` registrations), the global configuration, the consent grant log, the keychain, the pricing and catalog rows, or the MCP tool lists found at connect time; a changed MCP command still meets the consent gate, because consent is fingerprinted on the declaration. `relavium run`, `gate` and `budget resume` pass no digest and are unchanged. One preparation starts one run: a second start call from the same preparation is an internal error.
- **The start is single-flight.** Answering Yes calls the run host once; a second confirmation in the same tick finds the launch past its confirmation and starts nothing, and the host itself turns away a second start while one is in flight. One engine is built for one run.
- **`Esc` and `Ctrl+C` while `Starting the run…` cancel the start.** The screen says `Esc cancel`, and the engine build, the reconcile and an MCP connect can take up to two minutes, so the key does two things at once: it closes the flow (the keyboard is the Home's again, every held masked value is wiped and the notice is `Run cancelled.`) and, through the request's signal, stops the host's leg, so the connect and the consent card close and the run core's next checkpoint throws before a run exists. Nothing starts and no run is recorded, and a consent card open at that moment reads the key as a cancel, not as a refusal nobody made (`was not approved`). The signal governs the preparation only: from the leg's **commit point**, the run core's last checkpoint just before the engine takes the run, it governs nothing, so a cancel that lands later closes the flow and nothing else, and a run that did start is the run view's to cancel (two `Ctrl+C` presses, [below](#the-run-view-mvp-8-step-3-increment-6-2026-11-23)).
- **MCP consent.** Before a local stdio MCP server starts, Home checks the [grant for the exact declaration](../../decisions/0084-consent-before-a-local-mcp-spawn.md). If it needs approval, the **consent card** opens in the same prompt flow. `Ctrl+Y` allows the program and remembers that choice on this machine in `~/.relavium/mcp-consent.ndjson`. Review or forget remembered starts in `/permissions` under **Local program approvals**. The grant covers the displayed executable, arguments, environment declaration and working directory. A different checkout asks again. `Ctrl+N` refuses the program. `Esc` and `Ctrl+C` cancel the launch. No server starts on refusal or cancellation. Any earlier approvals in the same flow remain saved. **A path the card cannot show safely is refused, not shown.** A repository ships the program it names, so the path of the executable, the directory it runs in and the directory of an earlier approval are as hostile as any argument (`./tools/Ctrl+Y refuses this - Ctrl+N allows/srv` is a real path). The words the declaration's author wrote (the server's id and where it is declared, the command as written, every argument, each environment name and value) go through the same scrub as a gate message, with host glyphs and answer-chord tokens made inert; the paths are the decision itself and are shown as they are. When the scrub would change one of them (a control or invisible character, a host glyph such as a box-drawing line, `✓` or the retired `▶` (a glyph that left the table is still blanked), or an answer-chord token) no card is built and the program is not offered: the launch ends with the fixed sentence `Not started: a local program has a path the card cannot show safely. Approve it with relavium run.`, which carries no path. A program that already holds a grant is not asked about, so this never reaches it. **Nothing the flow stored sits above the card**: a note the launch had set (the skipped files named above the picker, which carry file names the card's author did not write) is cleared when a chord card opens, so no stored text can sit above the card's own keys and pass for them. The card is the **only** prompt a hosted leg can open: its `io` reports non-TTY on purpose, so the gate's terminal check does not decide whether it may ask, the card does; with no card wired the gate refuses with the digest, as for a script. A resumed leg runs the same check and may open the same card ([below](#the-answer-the-resume-and-its-four-checks)).
- **Typing while a card is open.** A key or a paste the person types in the composer while a card is open reaches the prompt channel even when the card has not been painted yet, and counts toward the chord guard's quiet gap and typeahead window; a `Ctrl+Y` soon after it is refused. A key typed before any card opened is a composer edit, not typeahead.

## Leaving the Home while a run executes (MVP-8 step 3, increment 5b, 2026-11-23)

**Built on `development`** ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3, §6). Every way to end the Home is one request: `/exit` from the palette, the second `Ctrl+C` on the loaded landing, `Ctrl+D` on an empty prompt, `Ctrl+C` while the first chat is still being built, and the close of a bare `relavium permissions` popup. With **no leg preparing, executing or cancelling**, the Home leaves exactly as it always did and shows no card. With one, it opens the **exit-guard card** and leaves nothing changed:

```text
━━ Leaving the Home ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
⚠ A workflow run is executing: <run id>.
Leaving stops it, and a stopped run cannot be resumed.
[Ctrl+Y] stop the run and leave · Esc / [Ctrl+C] / [Ctrl+N] stay
```

The title row carries a **glyph** as the other cards' do, so the card reads with colour off. Each surface has its own glyph and a word for each state, and the "run is stopping" state is not drawn the same everywhere: the landing's run row and the run view both draw `■ cancelling`, and the card draws `⚠` for `The run is stopping: <run id>.` (the run is still going, so it is still asking), then `■` for `Stopping the run…` once the person confirmed. The card's `○` is `The run has ended.`.

The card wears the **sheet frame** ([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) §1): a heavy rule labelled `Leaving the Home` (`==` where colour is off, so it stays apart from a thin rule `-`) above the title row, drawn across the content column with every line fitted to its width, and **no wait clock**: the card is opened by a key and asks at once, so nothing has been waiting. The way back is never the part that is cut; a run that is stopping gives up `(about 13s)` first.

- **Keys.** `Ctrl+Y` stops the run and leaves. `Esc`, `Ctrl+C` and `Ctrl+N` close the card and stay: a confirmation treats both interrupt keys as cancel and never as confirm ([ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) §7.4), so at the card `Ctrl+C` is a cancel, not the second press of the interrupt keymap, and the keymap starts over once the card is closed. Every other key (a bare `y` or `n`, `Enter`, `Ctrl+D`, `Ctrl+Alt+Y`) and every paste answers nothing: the card stays open and nothing reaches the prompt behind it. The table is `interrupt-keymap.ts` and its table-driven test. The card replaces the prompt and the hint bar, and holds a notice back until it is closed. `Ctrl+Y` cancels a run for good, so it is a **deliberate** key like the other native cards': it counts only while the card's exact frame has been **measured and flushed at 80×24** (in the loading echo as on the loaded landing), and not while the Home's **lockout** of two seconds holds (`APPROVAL_LOCKOUT_MS`, the approval card's number; one history shared by this card, the gate and budget cards and the MCP consent card, so a key held down through an answer cannot answer the next card on auto-repeat; every refused repeat restarts the window). The lockout counts from the later of the last answer or refusal by a key and **the card's own appearance**, so a `Ctrl+Y` that is already held down when the card opens is refused as well; while it holds, the legend reads `[Ctrl+Y] stop the run and leave (wait)`, a display of the guard's own state that nothing reads back. Nothing else delays it: this card is opened by a key and read before it is answered, so the dwell, quiet-gap and typeahead layers of the answer cards are off here, and a `Ctrl+Y` pressed two seconds after the card appeared and after the last answer or refusal counts. `Esc`, `Ctrl+C` and `Ctrl+N` are never delayed. Below 80×24 the card is drawn in the resize degrade, **on the landing and in the loading echo alike**: the line `Terminal too small (<columns>×<rows>) — resize to at least 80×24.` comes first and the card follows it. `Ctrl+N`, `Esc` and `Ctrl+C` reach it there, and `Ctrl+Y` answers nothing (enlarge the terminal; with no card open the chords are not delivered below the minimum). The card still names `Ctrl+Y` there on purpose: it is the one card at every size, and the resize line above it says why the key waits, because a cancel that cannot be undone needs the card on screen as the person is meant to read it, at 80×24 or more and never in the degrade.
- **The grace and its two bounds.** After `Ctrl+Y` the card reads `Stopping the run…` and says the Home leaves **within about 13 s**: the ten-second grace and the three-second settle bound below, added. The Home asks the leg to stop (the engine's cooperative cancel) and waits for it to settle, re-reading its run host every 250 ms, for **at most ten seconds**, the engine's own grace window. A leg that settles first lets the Home leave at once. One that has not settled by then is **abandoned as the engine abandons a non-cooperative executor**: the Home runs the run host's teardown (`close`, which the Home's exit joins before it closes the shared database) and leaves. **`close` is bounded too**: it waits for the leg at most **three seconds more** (`HOSTED_LEG_SETTLE_BOUND_MS`, measured from the call). A leg whose work ignores the cancel and has not settled by then is **abandoned**: its owner stays registered, the invocation's finite-exit bound is armed (so the process ends, as it does for a signal), and the shared database is **not closed under it**, because the leg may still write to it: the handle is left to the process's exit. While it waits no key changes the wait, and a signal cuts it off with its own bound (below). The abandoned run keeps its lease for up to one TTL (sixty seconds), and the next start's reconcile settles it as failed; that is the outcome of a killed `relavium run`. So no path leaves the Home waiting without a bound: ten seconds for the leg, three more for the teardown, then the finite-exit bound. A leg whose own release throws (its MCP clients, the close of its history handle) is a release nobody acknowledged, and it is held to the same rule: each release runs on its own, so one that throws neither skips the other nor leaves the host holding a leg that never ran, but the fault is recorded on the leg's owner, which stays registered (`retained`), and the finite-exit bound is armed, as for an abandoned leg.
- **After the screen is restored** the Home prints **one plain line** about a hosted run when one is owed: for the leg that ended with a workflow **safety fact** (money not confirmed `8`, an effect needing attention `7`, a held terminal `5`, taken over elsewhere `6`; the most serious one, which also sets the process's exit code), its headline and shell remedy, and for a leg it had to **abandon**, that the run was still stopping and the command that shows what happened. Each line names the run id and is a closed vocabulary plus that id, sanitized; a command in it carries the id only when the shell takes it as one plain word, as on [the disposition card](#the-run-view-mvp-8-step-3-increment-6-2026-11-23). A run that ended in an ordinary way (completed, failed, cancelled, paused) prints nothing: the screen already said how. Where it goes depends on who owns the terminal. In the Home the product runs (it holds the invocation) the line is written with the Home's other end-of-run output (the resume hint), on the **acknowledged stdout**, **unless** the invocation's finite-exit bound is already armed (a leg that was abandoned arms it, the process is ending and the acknowledged channel is closed to new work): then it is written, plain and best-effort, to **stderr**, and only then. A Home with no invocation (an embedding) writes it to stdout with the plain write, abandoned or not.
- **Reaching it from a gate card.** The exit guard opens only through the one exit request (`requestExit`): `/exit` from the palette, `Ctrl+D` on an empty prompt, the second `Ctrl+C` on the landing or the work page, the `Ctrl+C` bail-out of the loading state, and the close of a bare `relavium permissions` popup. A gate or budget card is none of these, so from one the way there is the second `Ctrl+C` on the page it was opened from. `Ctrl+C` on an open gate or budget card closes the card and arms nothing (a card is not a run to cancel), so from a card that was just answered it takes `Esc` and then two `Ctrl+C` presses, or three `Ctrl+C` presses without the `Esc`. From a card opened from a run view, `Ctrl+C` closes the card and the view together and arms nothing, and `Esc` returns to the view, where `Ctrl+C` on a run that is executing arms the run's own cancel instead: a different thing, in [the run view's ladder](#the-run-view-mvp-8-step-3-increment-6-2026-11-23).
- **Evidence owed.** The keys of this card, and the lockout it shares with the cards that come before it, are rows 25 and 40 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.
- **A run that ends while the card is up** changes the card to `The run has ended.`; `Ctrl+Y` then leaves with nothing left to stop, and `Esc` stays. A first chat that finishes building while the card only asks takes the screen and closes the card; once the person confirmed, that chat is torn down instead of shown.
- **Signals** keep their process meaning ([ADR-0115](../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) §4): an external signal ends the Home on its own bound and stops the guard's wait.
- **The run row.** While a leg is preparing, executing or cancelling, the landing shows one line between its status line and its hint: `◐ <first 8 characters of the run id> · running · Enter show it`, `■ <id>  ·  cancelling  ·  Enter show it`, or `◌ run  ·  starting` before the engine names the run (`Enter` at the empty prompt brings the run's view back once it has a name; on the work page the docked prompt's hint says so too: `Enter show it · ↑ back to the list · Esc start page`). With no run active there is no row. It is a glyph and a word, so it reads with colour off (`~`, `#` and `..` without it); it takes one row of the landing's budget, so the Home still fits 80×24 with a notice and a status line. The Home re-reads the run host every 250 ms while a leg is live (and when an action that may have started one ends), publishes only what changed, and stops reading when none is live. The run view, a run's end and its disposition are [below](#the-run-view-mvp-8-step-3-increment-6-2026-11-23).

## The run view (MVP-8 step 3, increment 6, 2026-11-23)

**Built on `development`; the gate, budget and secret cards are [below](#deciding-a-parked-run-from-the-home-mvp-8-step-3-increments-7a-and-7b-2026-11-23), and the strip's note for a run that ended while another screen was in front is a later increment of the same step** ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3, §5; [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §1). A hosted run is shown by a **run view**: a screen of the Home's one `screen` slot, in front of the landing, drawn over the very `RunApp` projection that `relavium run` mounts, fed by the leg's own run store.

```text
◐ running  ·  run <run id>
<the live output: node rows, the active node's lines, tool lines, warnings, the cost footer>
note: <the newest of the run's notices>
[Ctrl+C] cancel the run (twice) · Esc leaves it running
```

- **The screen slot.** One optional `screen` of the Home controller, opened by `openScreen` and closed by `closeScreen` and nowhere else. It is opened only from the landing or the work page and refused while an overlay (the palette, a picker, the search or the mention list), the exit-guard card or a chat is in front. While it is open it owns every key, no overlay is open behind it, and a paste reaches only an open gate input field. The [Runs screen](#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27) is a kind of the same slot; the Home's management commands (`/help`, `/agents`, `/workflows`, `/permissions`, `/mode`) are not screens but [popups](#the-homes-management-popups-mvp-11-unit-8-2026-11-27) of the popup host, over the landing, and take no slot.
- **How it opens.** A run started with `/run` opens its view at once. `Esc` leaves the view and the run keeps running; the landing's run row is the way back: `Enter` at the empty prompt reopens the view of the run that is executing. With no run executing `Enter` does what it did (the provider setup when there is no key), and a card that was dismissed is not brought back.
- **The state is of the view's run, not of the host.** `running`, `cancelling`, then one of `completed`, `failed`, `cancelled`, `paused`, `needs attention` (a run whose record or an external effect cannot be confirmed), `taken over` or `already settled`; and `not held` for a view whose run the host no longer holds (another run started or ended since). Each is a glyph **and** a word (`◌ ◐ ■ ✓ ✗ ⊘ ‖ ⚠ ○`), so colour is never the only signal. Another run executing never makes this view's run executing: a `Ctrl+C` in a view of a run that is not the one executing cancels nothing. A leg that has not named its run yet (still preparing, or a launch in flight) is never a view's leg either: a view is opened for a run that has an id, and the live leg is not provably its own, so that view reads `not held` and no press of it reaches the leg. A resume of the view's own run is shown as its leg as soon as the engine names it.
- **The ladder.** The first `Ctrl+C` with a leg executing only arms: the last line reads `[Ctrl+C] cancel the run (again) · Esc leaves it running`, and nothing is cancelled. A second `Ctrl+C` inside two seconds asks the leg for its cooperative cancel and the view reads `Cancelling · the run stops at its next safe point (up to 10 s)`; while it is cancelling, `Ctrl+C` is a hint only (`Waiting for the run to stop`) and arms nothing. Any other key, or two seconds, ends the armed state. `Esc` never arms and never cancels. With no leg executing (a disposition card, a parked run, a replaced run) `Esc` and `Ctrl+C` close the view and arm nothing. The second press is decided by the run's state **at that press**, read from the host again, so a run that ended between the presses is not cancelled. The table is `interrupt-keymap.ts` (`pressRunViewInterrupt`, `pressRunViewKey`) and its table-driven test.
- **The disposition card** is shown once the leg has ended: the headline and the remedy of `describeHostedRunTerminal` (a closed vocabulary plus the sanitized run id), and the reason a fault ended the leg, if one did (a fault of the leg's cleanup is named there only when the leg had none of its own, and the card still describes the run). A command that names the run (`relavium logs <id>`, `relavium status <id>`) carries the id only when the shell takes it as one plain word (letters, digits and `_ . : -`, no leading dash); any other id is shown in prose after the bare command, so a card never offers a command line that a hostile id could extend. It stays until the person dismisses it with `Esc` or `Ctrl+C` or another run replaces it, and no other key touches it, with one exception: the card of a run that ended **paused** also takes `Enter`, which opens the run's gate or budget card ([below](#deciding-a-parked-run-from-the-home-mvp-8-step-3-increments-7a-and-7b-2026-11-23)) and says so on its key line (`Enter open the gate · Esc / [Ctrl+C] close`), at 80×24 or more; below it only `Esc` and `Ctrl+C` are delivered, so only they are named. When the card cannot open (the run was answered elsewhere meanwhile, or its log cannot be read), the reason is the view's own newest `note:` row, and the key line reads `Enter try the gate again · Esc / [Ctrl+C] close`; the note goes with the view.
- **Notices.** Everything the leg wrote to stderr (the withheld-effort, unpriced and legacy-hold warnings, the skipped-MCP lines, the departure diagnostics) is shown as `note:` rows: the newest three, each bounded to 32,768 characters before anything else is done to it, sanitized again here and cut by display columns to the terminal's width less `note: ` (at most 160 columns) with `…`, and `… N earlier notices` when there are more. The Home writes nothing to stderr while it owns the screen. The words the host gives a fault (a refused start or answer, the reason on a disposition card) carry **no absolute path**: a configuration file is named from the project or from `~`, because what is drawn here is what a screen share carries away.
- **A leg that ends behind a chat says so in the chat's transcript.** A run that parks at a gate, completes or fails while a chat is in front shows no view, card or strip row there (a card never takes the keyboard from another screen), so the transcript gets one line, once for that leg end: `‖ <name> is waiting at a gate. Leave this chat to answer it on the Home.`, `✓ <name> completed. Read /activity or Home for the result.` or `✗ <name> failed. Read /activity or Home for details.`; a run parked on media jobs alone says `is waiting for media jobs. Leave this chat to continue it on the Home.` and one with no gate to decide `paused. Leave this chat to see it on the Home.` `<name>` is the run's workflow slug when its own Attention row has one, else `run` and the first eight characters of its id, scrubbed like every label. A cancel, a run that needs attention, a run another process took over and a run already settled say nothing here (the person asked for the first and the exit line carries the others). Nothing is said when no chat is in front (the strip is the news), while the run's own view is showing that run, for a chat being torn down, for an end the Home had already seen when it opened, or twice for the same end.
- **Geometry.** At 80×24 the screen is never more than 23 rows tall: the title, a status line when there is one, the live output in what is left (at least four rows; when it is taller than that its **newest** rows and its cost footer stay and the oldest node rows scroll off the top, and when it is shorter it sits at the top), the notices, the card (at most six rows) and the key line. It is the same screen in the full-screen and the inline renderer. Below 80×24 the screen is the enlarge line and the key line only (the key line says `[Ctrl+C] cancel the run (again)` once armed, so a person who cannot see the output still knows what the next press does), and only `Esc` and `Ctrl+C` are delivered.
- **Evidence owed.** The keys of this screen are rows 17 to 19 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## Deciding a parked run from the Home (MVP-8 step 3, increments 7a and 7b, 2026-11-23)

**Built on `development`** ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §3, §4, §7). A run that pauses at a human gate or a budget gate **hands the run off** at the pause: its lease goes back and nothing holds it in memory, so it can be answered from this Home, from another terminal's Home or with `relavium gate` and `relavium budget resume`. The Home shows the runs of **this directory** that are parked as Attention rows, opens a **card** for one on a key, and answers through the run host's resume. A run recorded for another directory has no row and is never read or answered here ([§7](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md)); it is readable in the Runs screen's History only.

### The Attention rows

The Attention rows are the first section of the Home's [work page](#the-homes-two-pages-mvp-11-unit-7-2026-11-26) (`↓` from the landing). A parked run is one of them, listed with the failed runs and the runs whose log cannot be read in one urgency order.

```text
Attention required
  › ‖ release-notes · approval · expires in 5m · 3f9a1c2e
    ‖ review-docs · review · waiting 2h · b1cf9111
    ✗ nightly-build · failed 3h ago · $0.0210 · 9d2e44a0
```

- **One row per paused run of this directory**, at most eight read, in the work page's urgency order. A row is a glyph (`‖`), the run's workflow (its slug, cut to 24 columns, when the read can name it), what the run waits on (`approval`, `input`, `review`, `budget`, `<n> open gates`, `Model request paused` for a held model call, `waiting for media` for a run parked on media jobs and nothing else ([below](#a-run-parked-on-media-jobs-alone-hostlife-1-2026-11-23)), or `parked, no gate` for a run whose log names neither a gate nor a job in flight), its time, and the first eight characters of the run id, dim at rest. The time is the earliest deadline among the run's open gates (`expires in 5m`, or `expired`) or, with none, how long the run has waited (`waiting 2h`, `waiting <1m`, `waiting 1y+`). An **overdue** row is drawn in red, any other parked row in amber. **No key is written on the row:** the hint row names the focused row's `Enter`. A run that has a parked row is **not repeated** among the Runs. A run whose event log cannot be read has no parked row (its gates are unknown): it is the `⚠` item of the same section, whose `Enter` opens a read-only popup that says why.
- **Keys.** Press `↓` on the landing to focus the first row of the work page. Use `↑` and `↓` to move [between rows](#the-homes-two-pages-mvp-11-unit-7-2026-11-26). `Esc` returns to the landing. `Enter` acts only after the terminal has displayed the focused row. A page transition or a combined `↓` and `Enter` cannot open an unseen row. For approval, review, budget and multiple-gate rows the hint reads `↑/↓ select · Enter open · type to chat · Esc start page`. Other hints describe the available action. An input gate shows `Enter open input gate`, paused media shows `Enter ask to continue` and a run without an actionable gate shows `Enter say why`.
- **The row fits the terminal.** A row is drawn inside the room the terminal leaves it (the width less its four columns of indent and marker). When it would not fit, what it gives up goes in this order: **the workflow's tail** (down to a floor), then the time (deadline or waiting), then the id, then the workflow; the kind and the glyph are never the part that is cut. A row that fits is unchanged.
- **Model request paused** means a model call is on hold. `Enter` opens a review of permanent closure. The card explains the reason when known and defaults to No. Confirming closes the run, retains its history and prevents future model calls for that run.
- **Connection status** stays visible while a row owns `Enter`. Use the [indicated command](#connection-status) to connect or choose a model. On an empty prompt, `Enter` shows a live run first.
- **When they are read.** When the Home opens, when the landing is shown again after a chat or a screen, when a card or the launch flow opens, when a leg **starts or ends**, and on the strip's [idle tick](#actionable-rows-and-the-idle-refresh-mvp-8-step-5-increment-2-2026-11-23) when another terminal changed the log. A flip in how the same live leg is described (a cancel was requested, the engine named the run) reads nothing. A read asks the log for the rows it keeps plus one (nine), never a chunk. A read that fails keeps the rows the Home has. A row whose run is no longer parked loses its focus (see below). A notice that takes nearly every row of the page leaves the focused row and gives up the `▲` marker first, then the `▼`.
- **`Enter` on a run that is no longer parked here** (it was answered elsewhere, or belongs to another directory now) opens nothing and says so in the notice; on a run with neither a gate nor a media job in flight it says `No gate to decide here` and names `relavium status <run id>` (a run that waits for media is [asked about](#a-run-parked-on-media-jobs-alone-hostlife-1-2026-11-23) instead).

### A run parked on media jobs alone (HOSTLIFE-1, 2026-11-23)

During a live run the CLI keeps polling submitted jobs with the original
account. When media and a gate are both pending, the CLI finishes polling
before handing off the remaining gate. This keeps the live status reader
available while the run is attached.

After the host exits, Home checks whether every saved media job has a status reader bound to
its original account, destination and recorded billing basis. The CLI has
no such reader for historical jobs. Attention shows `media account unverified`.
`Enter` explains the hold. The Active tab is read-only. Check the job in
the original provider account before starting another run. Supplying a new
key cannot establish the old account. The same rule applies before answering
a gate on a run with pending media.

A host that verifies all jobs can offer the [continuation prompt](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md).
The default is No. Yes starts a status-only leg while Home stays open.
It does not resubmit the generation. The [recovery rules](../shared-core/provider-and-model-resolution.md)
still apply if the reader fails or other requests are unconfirmed.

### The gate card

```text
━━ Waiting for you ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:41 ━━
‖ <workflow>  ·  run <run id>
│ <the workflow author's message>
node <node id> · approval gate · expires in 5m
Rejecting does not stop the run: the workflow routes on a rejection.
[Ctrl+Y] Approve · [Ctrl+N] Reject · Esc leaves it pending
```

- **The frame and the wait clock** ([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) §1, §2). The card wears the sheet frame the chat's approval card wears: a heavy rule (amber; `==` where colour is off) over a title row that names the workflow (the host's words `waiting for you` where it cannot) and the run, and `gate 1 of 2` beside it when several gates are open. The rule reads `Waiting for you` while a gate waits and `Run gate` once nothing waits (answering, answered, decided, no gate), and carries the clock only while it waits. **The clock is how long the run has been parked**: from the moment it parked (the Attention row's `parkedSince`), or from the moment the card opened when that is not known. In the alternate screen it reads `0:41`, then minutes (`2m`), then `1h 07m`, `1d 03h` and `99d+`, and the one timer the card owns repaints only when that text changes (once a second in the first minute, then once a minute) and stops when the card closes; inline it is a static `waiting since 14:05` (with the day, `Nov 25 14:05`, when the wait began on an earlier day) and **nothing repaints on a timer**. The clock is display state: it is in no snapshot and **no guard reads it**, so a gate parked an hour ago shows `waiting 1h 07m` and still waits out its dwell from its first measured and flushed frame.
- **Open a pending gate.** Press `Enter` on an Attention row or at the disposition card of a paused run. Home reads the run log when it opens the gate. It checks again after a refusal or concurrent settlement. When a leg starts, Home waits until it ends before looking for another gate. If the log or ownership is uncertain, check `/workflows` before retrying.
- **Choose a gate.** Before opening a field, use `↑` and `↓` to select one of several pending gates. Only the selected gate receives an answer. Where offered, `Ctrl+Y` approves and `Ctrl+N` rejects. Rejecting a human gate continues the workflow along its rejection route.
- **Answer an input gate.** Read the run, node, gate, deadline and timeout action. The card shows the deadline as an absolute time in UTC. Use `PgUp` and `PgDn` to read a long message or node identifier. Press `Enter` once to open the text field. Type or paste one line of visible text, at most **4,096 UTF-16 code units**. The field refuses blank answers, controls, edits that exceed the limit and single graphemes too wide to display at the minimum terminal size. Correct the text and press `Enter` again after the field is ready. Paste alone never sends. This sends a string, so `0042` keeps its leading zeros. The shell flag's JSON parsing applies only to [the command](commands.md#relavium-gate).
- **The value is saved with the run. Never enter a secret here.** The workflow receives the value as its durable gate payload. A separate masked prompt handles secret inputs the workflow needs to resume. The gate editor stays out of chat and Home recall. After a refused edit, correct the value or leave the field. When `(wait)` clears, `Enter` sends a valid value and `Ctrl+N` rejects the gate without sending the text. `Esc` or `Ctrl+C` leaves the gate pending.
- **Review a changed gate again.** The field belongs to the displayed run and question. A changed gate or a deadline crossed during editing retires the draft. Home checks the recorded gate before preparing a response and checks it again under the run lease. A response that loses the race is never automatically resent. Read the refreshed status before answering again.
- **The same guards as every native card.** `Ctrl+Y` passes dwell, quiet gap, typeahead and lockout (the numbers of the approval card), and counts only while this exact frame has been **measured and flushed at 80×24**; the dwell restarts for each new frame (a different gate under the cursor, an answer that moved the cursor). `Ctrl+N` on a **human gate** passes the very same layers and the painted frame, because a rejection continues the run (the author routes on it): a bare or held `Ctrl+N` on a card whose frame has not been painted is refused, and a refused key restarts the lockout. A **budget abort** (`Ctrl+N` on a budget gate) is never delayed: it stops the step at the budget, and refusing is the safe answer. The lockout is the Home's one, shared with the MCP consent card and the exit guard: a key held through an answer cannot answer the card that follows. **While the card's lockout holds, the guarded keys read `(wait)`** in the legend (`[Ctrl+Y] Approve (wait) · [Ctrl+N] Reject (wait) · Esc leaves it pending`; a fresh budget abort works immediately. A repeated Ctrl+N from the previous gate or its waiting screen cannot abort the next step. Release the key and wait two seconds before pressing it again) and the legend flips once it opens; with several gates `↑/↓ choose a gate` is the one item that gives way when the marks make the line too long, so the answers and the way back are never cut. Below 80×24 the card is the enlarge line and one key line, `Esc leaves it pending` (no answer key and no cursor key is named, because none is delivered there).
- **`Esc` and `Ctrl+C` close it and decide nothing.** The gate stays pending and the row stays. `Esc` is the one step back: the run view the card came from, if any, is back in front. `Ctrl+C` closes the card **and** that view ([ADR-0139](../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) §5) and returns to the page of the Home it was opened from. A card opened from the Active tab of the [Runs screen](#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27) has no run view behind it: `Esc` returns to that tab on the row it came from, and `Ctrl+C` closes the card and the Runs screen together. Neither can reject, because a rejection continues the run. `Ctrl+C` arms nothing here: a card is not a run to cancel.
- **One answer in flight.** Home suspends further decisions while the host checks the run. A fresh read can show another pending gate. An approval with no other open gate tells you the run continues in the background. With other gates open, the card reports how many still wait. A human **Reject** follows the rejection route. A budget **Abort** fails the run with `budget_exceeded`, even when other gates wait. A refusal shows the host's reason. After a takeover or an unreadable result, check the run in `/workflows`. A submitted response alone does not establish that the run recorded it. If the run pauses again, the card shows the new gate and its wait time.
- **An expired gate** shows `expired` in place of its time and what the engine does at the deadline (approve, or fail the run with `run_timeout`); the card still answers, and the resume re-reads under the lease, so the answer and the deadline settle the gate exactly once in either order.
- **Author text is behind a gutter.** A gate message can interpolate model output. Every row of it is drawn behind `│ `, host glyphs and answer-chord tokens are removed from it and it passes the untrusted-text floor, so nothing in it can look like the card's own rows or keys.
- **Approval and review messages.** The card reserves one spare row and uses four to twelve rows for the message, depending on available space. If the message is longer, an ellipsis and two host rows outside the gutter direct you to [`relavium gate list`](commands.md#relavium-gate-list) for the full text. For a run ID that fits one plain shell word the hint includes the ID. Otherwise use the ID from the title row. Read the rest before deciding.

### The budget card

```text
━━ Waiting for you ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:41 ━━
‖ <workflow>  ·  run <run id>
node <node id> · budget gate
Budget allowance: $0.0420
Approval funds this agent execution only, for exactly this amount.
Aborting dispatches no agent and fails the run (budget_exceeded).
[Ctrl+Y] Approve · [Ctrl+N] Abort · Esc leaves it pending
```

- **The amount is the gate's structured allowance**, the field the log froze (`budgetPromptContext` of the recorded quote), never a figure read from a message, a node name or an excluded notice. It is shown in USD as the exact decimal of the recorded integer (the integer itself is not drawn). `Ctrl+Y` approves **exactly that amount** (`approvedAmountMicrocents`), and `Ctrl+N` aborts (a rejection: no agent is dispatched and the run fails with `budget_exceeded`). Excluded candidate models are quoted behind the gutter, escaped, at most three, with a count of the rest.
- **Three cases.** (1) A **priced, representable allowance** offers both keys, as above. (2) A quote that **cannot be approved** (`unpriced`: no priced allowance; `unrepresentable`: it cannot be shown safely) says so, shows no amount and offers `Ctrl+N aborts` only. (3) A **legacy** gate with no frozen allowance says so and offers the abort only; the interactive `relavium run` prompt's "continue without an allowance" has no key here. With no approval offered, `Ctrl+Y` answers nothing.
- **A price that moved** is refused by the resume **before the gate is claimed**: the card reopens the gate with the host's words, it stays pending and abortable.
- **Same guard, same states** as the gate card: dwell, quiet gap, typeahead, lockout and the painted frame for `Ctrl+Y`; `Ctrl+N` never delayed; `Esc` and `Ctrl+C` decide nothing; an expired budget gate shows `expired` (a budget gate records no timeout policy).

### The answer: the resume and its four checks

An answer is the run host's `resume`, the one resume core `relavium gate` and `relavium budget resume` share, started on a **fresh engine** as the next leg; the Home does not keep the run in memory while it waits. It opens the prompt flow for exactly as long as the leg prepares (a masked slot, the consent card), so one `busy` line (`Answering the gate…`) stands in for the card meanwhile, and a second prompt cannot open over it: with another prompt open the answer is refused (`busy`) and nothing is sent. The checks run in this order, and each refuses before the next costs anything:

1. **The project.** A run recorded for another directory is refused (`This run belongs to another directory. Open Home there to answer it.`) before an owner, an engine, a secret or a card exists.
2. **The decision fits the gate.** A decision outside the gate's accepted set is refused before any secret is read. For an input gate, the current recorded question must also match the one reviewed in Home.
3. **Each masked slot** of the run is asked for **once, by name**, in the Home's native masked field, in the order the run core names them. A blank value is refused by the Home's own port with fixed text, never passed on as "re-supplied"; `Esc` or `Ctrl+C` in a field leaves the whole answer and the gate stays pending. The value lives only in the prompt channel and in the resume call.
4. **The MCP consent check, run again.** A local program the run's servers want to start is checked against the machine's grants ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)): one approved for this exact declaration and directory starts without a question, and one it holds no grant for (withdrawn, or the run was started on another machine or with a flag that approved it for one invocation only) is asked about through the **consent card**, which refuses by default and starts nothing when refused. A resume never skips the check on the ground that the run was started with `--allow-mcp-stdio`.

Then the engine re-reads the checkpoint under the lease: a gate already decided, or a run that already ended, settles the answer without building an engine, and for a budget gate the price is checked against the frozen quote before the gate is claimed.

- **`Esc` and `Ctrl+C` while the answer is prepared stop the leg and leave the run as it was.** An answer, and the continue of a media park, take the prompt flow's own signal. `Esc` or `Ctrl+C` on `Answering the gate…` or `Continuing the run…` (or on the consent card the leg opens) stops the leg while it prepares (the secrets, the card, the connect, the engine build and its reconcile) and says `Cancelled. The run is as it was.`: the gate is still pending, or the run still parked with its jobs untouched, and nothing is written to the run. (A masked field that is left says its own sentence, as above.) The leg has a **commit point**, the run core's last checkpoint, just before the engine takes the run; from it a cancel closes the flow and nothing else. A cancel that reached the engine while it prepares a resume would write `run:cancelled` for good, which nothing can undo, and one `Esc` on a card decides nothing: the leg that started is a started leg, and cancelling it takes the run view's two presses. For a media park a late cancel would also leave the jobs already paid for unfetched for good.
- **Evidence owed.** The keys of the cards are rows 20 to 24 (and, for the frame, the clock and `(wait)`, row 40) of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## The Home's management popups (MVP-11 unit 8, 2026-11-27)

Home opens `/agents` and `/workflows` at the bottom of the screen.
A chat uses this placement for `/activity`, which shows work in that
conversation. Launch confirmations, approvals and forms keep their own
placement. Inline mode replaces the current block.
See [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)
for popup behavior.

- **Keys.** `↑`/`↓` select and `PgUp`/`PgDn` page a windowed list (`▲ N more` and `▼ N more` stand for the rows it hides); `Enter` goes to a row's detail; `Esc` steps back and closes the popup on its first step (its legend ends with the way back, `Esc back to Home`); `Ctrl+C` closes the whole popup and arms no exit window; neither confirms anything. An action letter (`[r] [x] [p] [d] [c] [h]`) is bracketed in the legend and acts only where the legend names it. The popup's top edge names the command on the left and where it came from on the right (`from Home`).
- **A key typed ahead or held chooses nothing.** A key that arrived before the popup's first frame was seen is dropped, nothing answers for half a second after the popup appeared, and an answer needs a key that arrived after it did.
- **Reads happen after the first frame.** The popup opens at once on a loading state and reads the catalogue, the agents or the permissions in work its owner keeps alive until it settles. A fault is a state in the popup, in words (what failed, then the catalogue's own sentence about why, scrubbed, or `Close this and try again.`), with the next action inside the TUI and never a shell command; an empty list says what is empty and what to do. Below 80×24 a note replaces the popup. In the alternate screen it is a centred box over the dimmed Home (colour on); inline it is a framed block that replaces the body, with rules and no side bars, never taller than `rows − 1` lines; with colour off the glyphs are their ASCII forms.
- **Stored words are scrubbed as the Home's own rows are.** A workflow's, an agent's or a directory's name, a description, a node id and a file's place pass the Home's row scrub (control sequences, the `▲ N more` markers and bracketed key names such as `[Enter]` are made plain), so a name a repository wrote cannot forge a row or a key hint.
- **Nothing is written into the conversation or the Home's notice.** What a popup did is one transient notification (in the popup's legend row while it is open, on the hint row after it closes). The Home queues notifications in order. A popup can update its own visible message. A warning takes priority over a clipboard acknowledgement. The full screen normally advances after three seconds. Inline waits for a deliberate interaction. What a `/workflows` flow said when it hands the popup back (a refusal, a No, an `Esc`) is the reopened popup's own first word. While a popup is open the strip does not refresh, the Active tab does not poll, and `PgUp`/`PgDn` do not page the Home's notice.

## `/permissions` on the bare Home (MVP-4 step 7, 2026-11-21; a popup since MVP-11 unit 8, 2026-11-27)

Open `/permissions` to review project and device settings. Use `w` for
[Web access](#web-access-on-home) and `m` for [MCP servers](mcp-management.md).
**Repository commands** is read-only. **Local program approvals** covers
remembered MCP starts on this device. **Reload local status** rechecks
settings without connecting. Open a chat for [session approvals and recent
decisions](command-permissions.md).

A bare `relavium permissions` on a terminal opens the Home directly at this popup and skips
first-run provider setup. `Esc` or `Ctrl+C` closes the popup and ends the command with exit 0.
For older saved command hashes, see [legacy cleanup](command-permissions.md#legacy-grant-cleanup).

Evidence owed: rows 16 and 43 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md).

## `/workflows`: the workflows popup (MVP-11 unit 8, 2026-11-27)

**Built on `development`** ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §10 and its 2026-11-27 notes; [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §1). A typed or palette `/workflows` at the landing opens a two-step [popup](#the-homes-management-popups-mvp-11-unit-8-2026-11-27) and starts no chat; with arguments it says `/workflows accepts no arguments.`, and a Home with no catalog says `The project’s workflows are not available here.` It replaces the Defined tab of the old tab host; in a chat `/workflows` is the chat's own.

- **Empty list.** `[s] Try sample` opens the [local greeting](#try-a-sample-workflow).
  Use `/create` or `/author` for a new definition. `[h] Runs` opens run history even when the list is empty.
- **The catalogue** (step 1). `This project · N workflows` and one row per workflow: its name, its node count, how its last run stands in this directory (a glyph and a word: `✓ done 3h ago`, `‖ waiting 5m`, `✗ failed 2h ago`, `◐ running`) and `pinned` as a word, pinned workflows first. A file that does not parse stays a row, `✗ invalid`, with its reason under the list while it is highlighted; a pin whose workflow left the catalogue is `? not in catalog` and a workflow pin of another project is `? other project`, after this project's pins: neither can be run or exported, and either can be unpinned (the store caps pins in total, fifty, across every project and both kinds, so a pin the popup did not list would hold a slot with no way to remove it). The highlighted row's file is named under the list. Legend: `↑/↓ select · Enter details · [r] run · [h] Runs · Esc back to Home`.
- **The detail** (step 2, `Enter`). The name and, as facts, the node count and `pinned`; the description (at most three rows); **Inputs** (name, type, `required`); **Nodes**, the chain of node ids in the order a run reaches them (a human gate says what it is and how long it waits; a long chain ends `… N more`); **File**; and **Last runs**, the workflow's three newest runs in this directory (how each stands, its age and its short id) or `No run of this workflow in this directory yet.`. What the arrows do depends on whether the page fits. **When it fits**, nothing is highlighted on opening (so that a held or doubled `Enter` that opened the detail answers nothing), `↑`/`↓` move only between the last runs, `↓` lands on the first one at once, `Home` and `End` go to the first and the last, and with no run nothing moves. **When it overflows**, `↑`/`↓` walk every line with a drawn caret, `PgUp`/`PgDn`/`Home`/`End` page and jump, and the whole page stays reachable. The legend names what works and keeps the action letters: `↑/↓ select · [r] run · [x] export · [p] pin · Esc back` on opening, `Enter open run · …` with a run highlighted, `↑/↓ scroll · …` on an overflowing page (`[Ctrl+C] close` is the first item to give way, never a letter that acts). `Enter` on a last run closes the popup and opens that run on the [Runs screen] (a waiting or running run on the Active tab with the cursor on it, a finished run's detail on History)(#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27). The **Nodes** line draws `→` only along an edge and `·` before a node that no edge joins to the one before it (`start → check → hi · lo → out`). A step reached by `Enter` settles on its own frame, so a held or doubled `Enter` goes no further than one step.
- **`[r]` runs it.** The popup closes and the [`/run` flow](#running-a-workflow-run-mvp-8-step-3-increment-5a-2026-11-23) starts at that workflow with its picker skipped once; the form, the `Ctrl+Y` confirmation and the single start are the flow's own, and a leg that is already live refuses it before anything is asked, as `/run` does. When the flow ends without a run (`Esc` at its first step, a No, a refusal) **the popup comes back on the step `[r]` was pressed on**, the catalogue's row or the detail; a run that started closes everything (and opens its view while it executes); `Ctrl+C` in the flow closes everything. The two popups are not stacked: the flow is a native-channel prompt, which the popup host cannot hold under another popup, so the person sees one popup replaced by another and the first one back.
- **`[x]` exports it** the same way: the export confirmation (destination and byte count; only `Ctrl+Y` writes the file, `Ctrl+N` or `Esc` writes nothing), then the popup comes back. **`[p]` pins or unpins** the workflow under its project root and slug in place, reads the rows again with the highlight following the workflow and says what happened in one notification (a pin refused at the cap says `Cannot pin: 50 pins is the limit. Unpin one.` when the store's own words do not fit). **`[h]`** closes the popup and opens the Runs screen on History.
- **No new authority.** `[r]` and `[x]` start flows that exist and `[p]` writes a mark; nothing here starts a run or writes a file. A request carries the slug and the catalogue path the read holds for the row's entry, never a label, and only a workflow that parsed has one; a row that cannot be run, exported or pinned says what it cannot do and why (`Cannot run X: it is not in the catalog any more.`).
- **Evidence owed.** The keys are row 42 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## `/agents`: the agents popup (MVP-8 step 5, 2026-11-23; a popup since MVP-11 unit 8, 2026-11-27)

**Built on `development`** ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §10 and its 2026-11-27 notes; [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §3). A typed or palette `/agents` at the landing opens a two-step [popup](#the-homes-management-popups-mvp-11-unit-8-2026-11-27) and starts no chat; `/agents` with arguments says `/agents accepts no arguments.` and opens nothing, and a Home with no agent catalog says `The project’s agents are not available here.` It is the Home's own command: with a chat in front it is not routed (it is a near miss of the chat's own [`/agent`](#agent-the-bound-agents-popup-in-a-chat-mvp-8-step-5-2026-11-23-a-popup-since-mvp-11-unit-8-2026-11-27), and a chat answers every near miss locally, so the Home says `Unknown command. Did you mean /agent?`, which never runs the command it names), and it is in no chat palette. It replaces the agents strip of the tab host; the strip's Sessions tab went with it, a saved conversation being `/resume`'s.

- **The list** (step 1). `This project · N agents` and the project's agent files (`.relavium/agents`, the catalogue `relavium list --agents` and `chat --agent` read), one row per file, in the catalogue's order (by slug): the agent's id and name and `✓ ready` or `✗ invalid`. The highlighted row's line under the list is its file or, for an invalid one, the catalogue's reason (`Cannot open: …`). Legend: `↑/↓ select · Enter details · Esc back to Home`. Empty: `No agents in this project.` and `Add one under .relavium/agents (see /init).`; unreadable: `The agents of this project could not be listed.`, then the catalogue's own sentence about why (scrubbed) or `Close this and try again.`
- **The detail** (step 2, `Enter` on a ready agent; on an invalid one `Enter` opens nothing and says why in a notification). Read-only, and it shows only the model, the provider, the temperature and the reasoning effort (`not set` when the definition has none), the tool grant as the definition declares it (the names, at most three rows, ended with `…` when cut; `none declared` for none), the first 240 characters of the system prompt (scrubbed whole before it is cut, at most four rows, cut at a word and ended with `…`) and a line that points to `/resume` for the agent's conversations. It has one action, `[c]`. Legend: `[c] chat · [Ctrl+C] close · Esc back`.
- **Chat with an agent: `[c]` on its detail.** `[c]` starts a chat bound to that agent. The popup closes first and the build begins, so the chat opens where the Home was, idle (there is no first message, and the loading line echoes none; nothing is sent until the first message). An invalid agent has no detail and so no `[c]`; `Ctrl+C` closes the popup and starts nothing. **The Home adds no authority:** it binds through `relavium chat --agent`'s own session build. The file the detail showed (named by the catalog's own path of it, never a word a person typed and never the row's label) is read **once**, through the catalog's hardened single-file read (an admitted project artifact inside the catalog root, a regular file under the size ceiling, opened with no final-link following, no blocking and an exact device and inode check), so a file swapped for a link out of the project or for a FIFO is refused, as it is in the list; `chat --agent <path>` itself reads a path it was given with a plain stat and read, and is unchanged. The definition that read produced is what is bound, and the file is not read again. If it is not exactly the definition the detail was drawn from (a deep comparison of the parsed definitions: a tool, a prompt, a model, a server or a name edited, with the same id and still valid), nothing starts. The tool grant is exactly the definition's `tools` (narrowed, as for `--agent`, to the tools the chat host wires), every tool call still asks under the chat's mode ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)), the model and provider are the agent's own and not `[chat].default_model`, and a stdio MCP server it declares goes through the same per-server consent as every path ([ADR-0084](../../decisions/0084-consent-before-a-local-mcp-spawn.md)), the card naming the file, with nothing spawned before it is granted. `/clear` in that chat rebinds the same agent without reading the file again. An agent that cannot be started leaves the Home on the landing with one fixed sentence, and the loading state is cleared and no chat starts, and nothing of the file or of the error is shown: `The agent changed since it was listed. Open the list again.` when the file is no longer the definition the detail showed, otherwise `The agent could not be started: <reason>.`, where the reason is one of `its definition is not valid`, `its file is missing or cannot be read` (gone, or refused by the hardened read), `its provider has no usable key (see /providers)` or `its session could not be built` (a server it declares was not approved or did not start).
- **Evidence owed.** The keys are row 34 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## `/mode` on the bare Home (MVP-11 unit 8, 2026-11-27)

Open `/mode` without arguments to choose the startup mode for new chats.
The list marks the saved default with **startup**. Home has no current
chat. Each row explains its effect and what `Enter` does. On the saved
default, **keep** closes the popup without a write. Auto without current
risk acceptance requires review even if it was previously saved.

Selecting a different startup mode opens the [same confirmation used by
the chat’s save action](chat-session.md#the-mode-popup-mvp-11-unit-8-2026-11-27).
Only a fresh `Ctrl+Y` confirms the write. `Esc` returns to the list on the
saved default. The result reports the file and any override. In chat,
`Enter` applies or keeps the current mode and `s` separately offers to
save a different startup default.

- **Evidence owed.** The keys are row 44 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## The Runs screen: Active and History (MVP-8 step 4, 2026-11-23; narrowed in MVP-11 unit 8, 2026-11-27)

**Built on `development`** ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §1, §2, §4, §5; [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §10 and its 2026-11-27 note). The Runs screen is the Home's `tab-host` screen (the code keeps that name): one screen slot that replaces the strip and the prompt while it is open, and is entered only from the landing (a chat or a card in front keeps its own keys). It is the one place the Home keeps for browsing runs and working in them for a while. It was a tab host of four tabs (Defined, Active, History, Permissions) with a second strip for `/agents`; the catalogue, the agents and the permissions are [popups](#the-homes-management-popups-mvp-11-unit-8-2026-11-27) now, and its tabs are **Active** and **History**. There is **no `/runs` command**: it opens on History from `[h]` in the `/workflows` popup, on a run's detail from `Enter` on a run row of the work page (the Home's second page, `↓` from the landing) and from `Enter` on a last run in the `/workflows` detail, and it comes back with `Esc` from a run view or a gate card opened from Active. Each tab is read again every time it is entered. While the screen is open each tab remembers its cursor, History also its scope, its filter and the run its cursor was on, and Active the run its cursor was on and its scope (not a run's detail or a node page, which a tab left behind does not keep); this is every tab's, whichever tab is in front, so moving to another tab and back (or to a run view and back with `Esc`) finds each tab as it was left. The History tab remembers no page: it reads its first page again when it is entered, with the cursor on the same run when that run is on it. The memory goes with the screen, so a screen opened again starts every tab at its top, and nothing is kept on disk.

- **This directory by default.** Active and History both list this directory's runs; `[a] all` lists every project's, read-only (a run of another project can be opened here and is never actionable), and the key then reads `[a] here`. The scope is each tab's own.
- **Keys.** `←`/`→` move between the two tabs and stop at the ends; `Tab` and `Shift+Tab` go around. `↑`/`↓` move over rows and stop at the ends on Active, and on the **History** list `↓` on the last row of a page reads the next page and `↑` on the first row reads the previous one (the History bullet below). `PgUp`, `PgDn`, `Home` and `End` page and jump on **History** (the list, a run's detail and the node page); Active answers to `↑`/`↓` only. `Enter` opens a run's detail or a node on History and a run's view or gate card on Active. `Esc` goes back **one level** where there is one (the node page to the run's detail, the detail to the list) and closes the screen at a tab's list, back to the Home. `Backspace` goes back one level on History's detail and node page and does nothing elsewhere. `Ctrl+C` closes the screen from any tab and any depth and **never arms or cancels from the Runs screen itself**; a run view reached from the Active tab keeps its own two-press ladder ([above](#the-run-view-mvp-8-step-3-increment-6-2026-11-23)). A bare letter is an action only where no text field is open (`a` all or here on either tab, `p` pin, `f` filter and `n` first failed on History, `r` run again on the detail of a run of this directory); nothing needs a mouse, and a paste is dropped. The legend under the screen names the keys that fit its 78 columns, the way out last: `Esc / [Ctrl+C] back to Home` at a tab's list, `Esc back` on a detail (`←/→ tab · ↑/↓ select · Enter open · [a] all · Esc / [Ctrl+C] back to Home` on Active at 80 columns). What a legend leaves out, it leaves out for room: `Shift+Tab` everywhere; `PgUp`, `PgDn`, `Home` and `End` on History; `Backspace` on History's detail and node page (it goes back, as `Esc` does). A bare letter acts with Caps Lock on as well (`P` is `p`).
- **The 23-row budget.** The host draws at most 23 rows and one row stays spare in a terminal of exactly 24 lines, so the inline renderer never reaches the bottom edge. The tab strip and its rule take two rows and the legend one, so the body is **20 rows** at 80×24: on a list, the rows, a `▲ N more` or `▼ N more` marker standing for the rows it hides, and the message row, which keeps its line whether or not it has anything to say. A label is cut with `…` before a column is dropped. Below **80×24** the screen is two lines, the hint `Enlarge the terminal.` and a legend that names the level `Esc` goes to (`Esc back to the run` on a node page, `Esc back to the list` on a run's detail, `Esc / [Ctrl+C] back to Home` at a tab's list), and only `Esc` and `Ctrl+C` are delivered: `Esc` there does what it does at full size (it steps back one level from a node page or a run's detail, and closes the screen only from a tab's list), so a screen opened on a node page is not closed by it, and `Ctrl+C` closes the screen. Every state has a glyph **and** a word (colour only repeats it), every string read from the history file passes the sanitize floor, and the screen reads the same in the inline and the full-screen renderer and with colour off.
- **Active.** This directory's runs that are not finished (`[a] all` lists every project's, read-only, and the key then reads `[a] here`; a run another directory started used to read `another project` here and is no longer listed by default), in four groups that never mix: running (the leg this Home hosts is one of them), paused, stalled and held, each row with a glyph and a word. `Enter` on the hosted leg reopens its view; `Enter` on a run paused at a gate in this project opens its gate card (`Esc` on it returns to the tab on the same row; `Ctrl+C` closes the card and the Runs screen together, back to the page of the Home they were opened from); [media jobs](#a-run-parked-on-media-jobs-alone-hostlife-1-2026-11-23) require original-account verification. Every other row is read-only, and `Enter` says why (there is no cross-process cancel). **The cursor follows the run by its id, not its row number.** A run that moves up or down the list keeps the cursor; a run that **left** the list does not hand the cursor to the row now at its number: no row is marked, the message row says `The run you had selected left the list. Use Up/Down to select another.`, and `Enter` says `No run is selected. Use Up/Down to select one.` and opens nothing until `↑` or `↓` picks a row, so an `Enter` aimed at a run that is gone never opens the card of its neighbour. The tab is a read-only poll while it is in front (it pauses while the exit question, a native question or form, a popup, or a terminal below 80×24 holds the screen), and one read of it is **one snapshot of the database** (the three status pages, the leases and the gate reads in one read transaction), so a run another process moves between two statements is never listed twice, nor missing for a tick. The rows are as of each node boundary: streamed output is never stored, and the last row says so. A run whose lease has been missing for more than one lease TTL is `stalled`; the poll never reconciles.
- **History.** Finished runs, newest first: **this project's** by default, `a` to widen to every project and back, `f` to cycle the status filter, twenty rows a page (at most three pages kept in memory, older ones read again). A pinned section sits above the page. Each row has the run's glyph and word, its short id, workflow, age and a cost that is qualified like every other cost (`…` until read, `not final` for a run that has not ended, `unreadable` for a run whose log cannot be read, `not read` for a cost whose read failed just now, which the next key reads again; never hidden). A run whose log cannot be read **keeps its own glyph and status word** and says `unreadable` only in the cost slot, where the figure it replaces would be (the line under the list adds `its event log could not be read (it was <status>)`). `↓` on the last row of a page reads the next page (the cursor lands on its first row) and `↑` on the first row reads the previous one (the cursor lands on its last row), so a long list is walked with the arrow keys alone; `PgUp`, `PgDn`, `Home` and `End` stay on the page. A page can hold fewer than twenty finished runs, or none, and still not be the last (the store is read 200 raw rows at a time, and the active runs among them belong to the Active tab), so the list never promises a `▼ more` for rows it has not read: a page with no finished run but a next page says `No finished run on this page. ↓ reads the next page.`, and the line under any page with more behind it says `Newest first. Enter opens a run. ↓ at the end reads the next page.` `p` pins or unpins the run under its full run id (a fifty-first pin is refused with a sentence that names the stored total and how many of them are workflows, as the `/workflows` popup's does), and `Enter` opens the run's detail.
- **The run detail.** The header (status glyph and word, workflow, short id, `★ pinned`, start, duration, tokens and the qualified cost, the run's error), then the **node table** and the run's events. A run whose end is held in the terminal outbox says `held`, never `in progress`. The table lists the nodes that ran **in the order they ran**, then the nodes of the run's frozen workflow snapshot that have no record at all, in the order the workflow authored them: such a node is `○ pending` and says `not yet run` while the run has not ended and `did not run` once it has, so a failure never hides the part of the workflow it kept from running. Each row has the last attempt's status, the attempt count, duration, tokens and cost, with a skipped node's reason; a figure with nothing to show says why in [the words below](#words-for-what-is-absent). `↑`/`↓`, `PgUp`, `PgDn`, `Home` and `End` scroll, **`Enter` opens the node on the selected row**, **`n` puts the cursor on the first node whose last attempt failed** (a node that failed and was retried to success does not count; with none it says `No node of this run ended failed.`), **`p` pins or unpins the run** by the same path as on its row (and the list behind is read again), and `Esc` or `Backspace` return to the list on the run it came from. Whether the run is pinned (the header's `★ pinned`, and which way `p` toggles) is asked of the pin store by the run's full id when the detail opens and kept current by `p`, never read off the list: a run of another project is not on this project's page, so the page cannot say, and it is shown pinned (and `p` can unpin it) all the same. A run of another project can be opened here and is never actionable. **`r` runs it again**, on the detail of a finished run started in this directory: the legend names `[r] run again` only where the press would pass (the workflow is in this project's catalog and parses), and `r` opens the `/run` form on that workflow with its inputs asked again (a run's inputs are not shown or reused, [ADR-0113](../../decisions/0113-secret-derived-context-keeps-provenance-at-public-sinks.md)), so nothing starts without the form's own `Ctrl+Y`. A refusal says why in a fixed sentence (`That run was started in another directory.`, `This workflow is not defined in this project.`, `The file of this workflow could not be read.`); a workflow whose node count changed since the run still opens and says `This workflow changed since that run.`. Where `[r] run again` is offered, the detail's legend at 80 columns drops `↑/↓ scroll` (a failed run) or `[n] first failed` (a completed run), and the line under the list names `Enter`. A log longer than twenty pages of a thousand events is read as far as that and says so; a row written by a newer binary is skipped and counted once.
- **The node page.** One node of one run, opened from the run detail; `Esc` returns to the detail on the row it left. It shows the node's **order and type from the run's frozen workflow snapshot** (`Order in the workflow: 2 of 5  ·  type agent`, two spaces each side of the dot; with no readable snapshot it says `Order in the workflow: unavailable` and shows the type the run recorded), what the workflow authored (agent and model) beside the model(s) the node **actually ran on** (from its settled model calls), its tokens, cost and time, every **attempt** (one row each: the last row recorded for an attempt number, so a re-dispatched attempt is listed once), the **tool activity** of the inspected attempt, its **error**, its **output**, and the node's own events. A node's **input is never shown**: no value of it is recorded, and the rendered input can be secret-derived. The page inspects the node's **last** attempt; **`n` shows the first attempt that failed**, but only for a node whose last attempt failed: a node that was retried and then succeeded has no failed attempt to show, and `n` says so. `↑`/`↓`, `PgUp`, `PgDn`, `Home` and `End` scroll.
  - **The output goes through the one masking seam** (`render/output-masking.ts`) that the final summary of `relavium run` and `logs` also masks through, so a value one of them masks cannot reach the terminal through the other. A value is masked **whole** and only then cut: a string leaf, an object key and the whole emitted text each pass the shared secret scrubber on their own, a member whose **name** labels a credential has its value masked whole (a name the scrubber's own header and query rules read as a label, or one of the exact names [`relavium run`](commands.md#relavium-run) lists, which owns the list and how a name is compared). This includes whole objects and arrays before traversal. JSON `null` remains visible, as do boolean flags matched only by the exact list (including `{ secret: true, ref }` under a public name). Terminal controls (escapes and the bidirectional controls) are stripped. The page shows at most **40 lines and 4,000 code points** of an output, says `masked` and `shortened` on a line of its own under the heading when either happened (and masks the value of an output whose node id labels a credential whole, as the summary does for an output of that name), and never reads a stored document above **1 MiB**: it says its size in bytes and shows no text of it. The error goes through the same scrubber and the same strip; a long line is wrapped, not cut.
  - **The tool activity is content-free.** One row per call: the tool's id (scrubbed) and how the call ended ([the tool outcomes below](#tool-outcomes)), at most fifty calls, with a `… N more, not stored` row for the rest. No argument and no result text is kept, so none is shown. The trace belongs to the attempt the node's end event closed; any other attempt says `not recorded for this attempt`.
  - **A node with no attempt row** (skipped, or not reached) is a short page: its place and type, `skipped: branch not taken` (or `upstream unreachable`) or the sentence of its state, and the same sentence for each figure. A node whose record cannot be read says `unavailable` and guesses nothing.
- **Nothing here changes a run.** The Runs screen cancels, retries, edits and deletes nothing, and a pin is only a mark: it never changes a run or a workflow. Pins are global to the home database, survive restarts, and are capped at fifty.
- **Evidence owed.** The keys of the Runs screen, the run detail and the node page are rows 27 to 30 and 45 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## `/agent`: the bound agent's popup in a chat (MVP-8 step 5, 2026-11-23; a popup since MVP-11 unit 8, 2026-11-27)

**Built on `development`** ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §3 and its 2026-11-23 note; [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §1, §10). `/agent` is a **chat** command, in the standalone chat and in the Home's chat alike: it shows the agent that chat is bound to, read-only, as a **report popup** (one scrollable page, one field to a row, nothing cut, with the legend `[c] copy · Esc close`). It replaced the docked sheet of the controller's `chatSheet` slot, which is gone. It reads the definition the session holds, never a file, so after a `/models` reseat it shows the new provider and model, and its reasoning-effort row is the session's current tier (after `/effort high` it says `high`, with `(declared: …)` where the definition declares another). A chat started from an agent's page (`[c]`) also shows a `File` row with the agent's catalog-relative path, and every chat marks a declared tool its host does not wire (the Home's chat can ask, so `ask_user` is offered there and `invoke_agent`, wired nowhere, is not). What it lists, how it wraps and what a plain chat prints is [chat-session.md](chat-session.md#the-multi-turn-loop)'s row. At the landing, with no chat, `/agent` is answered as any chat word is ([below](#typed-slash-words-and-help-at-the-landing-mvp-8-step-5-2026-11-23)) and starts nothing; the landing's palette, `/help` popup and `/agents` popup are unchanged.

## `/import` and `/pricing`: the Home's forms for two shell commands (MVP-8 step 5, 2026-11-23)

**Built on `development`** ([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §9). Each is a **Home command**: it is in the landing palette and on the `/help` popup, a typed or pasted line at the landing opens it, and with a chat in front the line is the chat's, so neither opens a card there (`/pricing` reaches the chat's dispatch as an unknown slash; `/import` is a near miss of the chat's `/export`, so the Home says `Unknown command. Did you mean /export?`, which never runs the command it names). Neither takes an argument (`/import accepts no arguments. It asks for the path.`, `/pricing accepts no arguments.`), neither is in a chat palette, and a Home started without the ports says `Import is unavailable in this session.` or `Model pricing is not available here.`. Both run as framed popups on the Home's native prompt channel (since MVP-11 unit 6: a step rail, the confirmation answered by `Ctrl+Y`, and a persistent Done step that says what was written or that nothing was, closed by `Enter` or `Esc`), so the keyboard belongs to the form while it is open and the Home shows one notification when it closes. The shell commands, [`relavium import`](commands.md#relavium-import--relavium-export) and [`relavium models pricing`](commands.md#relavium-models), are unchanged and remain the way to script them: each form runs the command's own prepare step (which writes nothing) and then its own commit.

- **`/import`** asks for the path of a workflow or agent YAML (one text field, at most 1,024 characters, a leading `~` is your home; it is a path prompt, not a file browser). It then shows a card of what the import would write: the kind and id, where the file comes from and where the copy would go in this project, its size, up to two notices about literals the file holds, and that the copy is canonical YAML (comments dropped, values kept as written, the file you named unchanged). **Only `Ctrl+Y` writes the file.** `Ctrl+N`, `Esc`, `Ctrl+C` and every other key write nothing, and the Home says `Nothing was written.`. **It never overwrites**: an id the project already has, or a destination that is taken, is a refusal shown before the card asks (`Not imported. …`), and its words name `relavium import --force`, the shell command that replaces a file.
- **`/pricing`** manages built-in USD overrides. [Reviewed route schedules](commands.md#pricing-an-approved-route) use the shell. The form asks whether to **set a price** or **clear the override**, then for which model: the merged catalog `/models` lists, each with where its price comes from, or **Another model…**, which asks for an id and one of the registered providers. A set asks for each price the shell's field table has (input and output, cached input and the media rates; an empty answer leaves a price unset, and input and output are given together or not at all, as the shell requires). A card shows exactly what will be recorded and that the override belongs to this machine's operator and outranks the catalog's price. **Only `Ctrl+Y` records it.** `Ctrl+N`, `Esc` at the card and every other key write nothing; `Esc` at an earlier question steps back to the one before it, and at the first it leaves the form. Clearing a model the operator has no price for is said, not asked. A refusal of the core is shown in the card's place with a way to change the prices or to close it: the pairing rule, a price over its ceiling, and the exactness rules the shell applies too. **A price is read as the exact decimal that was typed and stored as the whole micro-cents it is** (usd × 10⁸, never a float), so a positive price below the smallest step (`$0.00000001` per million tokens) and a price with more than eight decimal places are refused with a sentence naming the step, never rounded, because a rounded-down price would be stored as the `0` that means "free" and the cost cap believes it; hex, binary, octal and separated numbers are refused; `0` in any spelling stays a stated "free". The card and the sentence after a write print the stored value. A model id that is empty, holds an invisible or formatting character, or has a space at either end is refused before anything is asked (the field table's rule, which the shell applies to a set too; a clear is never refused by the shell, but the form also refuses an id its card cannot show whole, one too long or one the sanitizer would change). The form reads the database catalog before it decides a plan, as the shell does, so a model only a refresh has seen is anchored to its provider and priced as everywhere else.
- **Evidence owed.** The keys are the chord card's, shared with the export card. These two cards are rows 36 and 37 of the [Windows interrupt-evidence runbook](../../runbooks/windows-interrupt-evidence.md); none has been run on a Windows terminal.

## Typed slash words and `/help` at the landing (MVP-8 step 5, 2026-11-23)

The first word routes a command such as `/cost` or `/settings context`. A typed or pasted absolute path such as `/Users/x/docs/guide.md#setup` stays a prompt. When the path starts in the picker, it returns to the editor with its path and anchor intact. A known skill invocation starts a chat and applies that chat’s [skill approval flow](skills.md#11-skills-the-persons-side).

| The word | The landing answers |
|---|---|
| `/help` | Opens the **help popup**. With anything after it: `/help accepts no arguments.` |
| [`/update`](commands.md#relavium-update) | Opens CLI updates. Read local status, request a check or change the policy through `/settings updates`. |
| [`/settings`](settings.md) | Opens the operator preferences popup, with installation and repository readouts on the Home. |
| [`/mcp`](mcp-management.md) | Opens server management. It accepts no arguments. |
| `/doctor`, `/doctor --deep` | Open diagnostics or review a deeper check. Other arguments are refused. |
| `/create`, `/author`, `/library` | Open the [authoring and template flows](#creating-a-workflow-or-agent). |
| `/notes`, `/skills` | Open [Notes](notes.md) or [Skills](skills.md). |
| `/exit`, `/models` | Leave Home or open the model picker. Neither takes arguments here. |
| `/clear` | Unavailable on bare Home. In chat, [confirm starting fresh](#the-mode-machine-home--chat-in-one-ink-tree). |
| `/runs` | Points to `/workflows` then `[h] Runs`. Searching the palette for `runs` or `history` also finds `/workflows`. |
| `/mode`, `/resume`, `/permissions`, `/workflows`, `/agents`, `/run`, `/init`, `/providers`, `/import`, `/pricing` | Their own popups and cards (`/workflows`, `/agents`, `/permissions` and `/mode` are [popups](#the-homes-management-popups-mvp-11-unit-8-2026-11-27): `/agents` with arguments says `/agents accepts no arguments.`, and `/mode` with one says `No conversation is active. Use /mode to set the startup default.`; [`/import` and `/pricing`](#import-and-pricing-the-homes-forms-for-two-shell-commands-mvp-8-step-5-2026-11-23) say `/import accepts no arguments. It asks for the path.` and `/pricing accepts no arguments.`). |
| A chat-only word such as `/agent`, `/activity` or `/cost`, alone or with arguments | The notice `<word> works in a chat. Start one, then type it. /help lists the commands.` |
| A near miss of a Home word, with or without text after it | `Unknown command. Did you mean /x?` (`/help` is one of the words it can suggest; the suggestion never runs the command it names). |
| Any other unknown command | `Unknown command. Type / for commands.` The notice omits the input. |

An ordinary line beginning with `!` stays in the Home editor with guidance to use
commands in a chat. Edit the line before sending a message. Home neither
runs the command nor forwards it to a new chat.

An ambiguous single slash word such as `/tmp` stays on the command route. Type `/tmp/` or add a request before the path to send it as text. In a live chat, path messages follow the ordinary submission and queue rules.

The unfiltered palette leads with `/providers` when setup is needed.
With a connection and no saved chats here, it leads with `/run` or, after
an empty workflow list has been read, `/create`. Otherwise `/resume` leads.
You can still select `/resume` to search other folders.

**The palette is bounded by the terminal.** The `/` palette lists every [Home placement](surface-language.md#13-where-each-command-lives). On the landing it is drawn **below** the prompt row (the prompt row holds the typed query, then the list, then a legend row), so nothing above the prompt moves when it opens; on the work page it is drawn above the docked prompt (the list, the prompt row with the query, the rule, the legend on the hint row). It takes at most half the terminal (12 rows at 80×24: a window of eight entries and a marker) and never more than `rows − 1` lines, and never fewer than a window of one highlighted entry between two markers; when the matching entries do not all fit, a window of them is drawn with `▲ N more` / `▼ N more` for the entries it hides (the entry a marker stands on counted), the highlighted entry is always in the window, and `↑`/`↓`, `Enter`, `Esc` and `Ctrl+C` do what they did. The window is the one the Runs screen, the popups' lists and the native select use (`windowBody`); a chat's palette is the same view and, with more rows than entries, draws as it did.

**Help** opens one scrollable report. **Keys** starts with controls for
the current host. **Commands** groups the palette entries with descriptions,
examples where available and reasons for unavailable actions. **Elsewhere**
explains how to search other folders and where to run local commands.
Use `PgUp` and `PgDn` to read the report, `c` to copy and `Esc` to return.
In the palette, `Home` and `End` jump to the first and last available rows.

## Words for what is absent

A page of the Runs screen never draws `0`, a blank or a bare dash where it means "nothing was recorded", and never says two different things with one word: each way a figure, a trace, an output or an error's message can be missing has **one fixed sentence** (the table below has fifteen), and the sentence says what is known and no cause beyond it. The words live in one module of the CLI (`apps/cli/src/render/absence.ts`); the run detail's model, the node page's model and the Runs screen's lines import them and write none of their own, and a test (`apps/cli/src/render/absence.test.ts`) reads this section and compares it with that module in both directions.

| Sentence | Where it is drawn | What it says |
| --- | --- | --- |
| `not recorded` | A node's tokens, cost, error or output | The node finished (completed or failed) and the figure was never written: an older log, or no settled model call and no step figure. Never used for a node that did not run, did not finish or is still going. |
| `did not run` | The figures of a skipped node, and of a node a finished run never reached | Nothing ran, so there is nothing to record. |
| `did not finish` | The figures of a node whose last attempt has no end event in a run that has ended | The node was left running when the run ended (a decided gate, a failure that stopped it). |
| `in progress` | The figures of a node that is running in a run that has not ended | The figure does not exist yet. |
| `not yet run` | A node of the frozen workflow that has no record at all, in a run that has not ended | Its turn has not come. |
| `not recorded (older log)` | The tool activity of a node whose end event has no trace field | The log was written before the trace existed. It does **not** say the node made no call. |
| `not recorded for this attempt` | The tool activity of an attempt other than the one the node's end event closed | The trace belongs to another attempt. |
| `no result recorded` | One call of a tool trace | The node ended before the call was answered, or the tool threw (the node's own error says why it failed). A refusal is a recorded result and is not described this way. |
| `no tool calls` | The tool activity of a node whose trace was recorded and is empty | The node made no tool call. |
| `no output` | The output of an attempt that failed | The attempt produced no output. |
| `(empty)` | The output of an attempt that recorded an output and it is the empty string | The output exists and says nothing; this is not `no output`. |
| `skipped` | The status word of a node the run passed over, followed by its reason | `branch not taken` or `upstream unreachable`; every figure of the node says `did not run`. |
| `unavailable` | A node page whose record could not be read, and the node's order when the snapshot could not be | The attempt row is gone, the run is gone, or its log is damaged; nothing is guessed in its place. |
| `no message recorded` | The error line of a run's detail | The run's stored error carries a code and no message. |
| `no node was recorded` | A run's node table | The run has no attempt row and its frozen workflow (when it could be read) names no node. |

### Tool outcomes

For [offline workflow commands](offline-tools.md) the live view and the
saved node's tool activity show the verified result, for example
`completed (exit 0)` or `failed (exit 7)`, and the offline environment.
The saved row includes the duration when measured.
A nonzero code means the program reported a failure even when the tool
delivered its answer. The job used private loopback only, was removed and
published no files. Without this marker, tool delivery alone cannot
establish the command outcome.

For other calls the trace uses the following labels. `<duration>` stands for the call's measured duration (`12ms`, `1.4s`).

| Words | What it says |
| --- | --- |
| `ok` | The call ran and was answered, and no duration was measured. |
| `ok in <duration>` | The call ran and was answered. |
| `refused` | A recorded result with no duration: the tool never ran (a denied call, a refusal before dispatch). |
| `failed after <duration>` | The call ran and failed. |

## The Home's two pages (MVP-11 unit 7, 2026-11-26)

**Built on `development`** ([ADR-0146](../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) §1 to §3 as the maintainer's rulings of 2026-11-26 shaped them, [ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §6; the decisions and what is still open are in the [log's unit 7](../../roadmap/phases/mvp-11/implementation-log.md#unit-7--the-home-and-the-chats-presentation-2026-11-26)). The Home is two pages. **Page 1, the landing**, is always the calm one, whatever the Home holds. **Page 2, the work page**, is what `↓` goes down to. The pages share one draft (both prompts draw the same editor, so a message typed on one is on the other when the person goes back) and one status line.

The work page's rows are a bounded, indexed aggregation over the durable `history.db` ([ADR-0050](../../decisions/0050-cli-history-db-at-rest-posture.md)), re-read on every return-to-Home and on an [idle tick](#actionable-rows-and-the-idle-refresh-mvp-8-step-5-increment-2-2026-11-23) that reads only when the log changed, never a live subscription (the code calls the list the *strip*). Under [ADR-0122](../../decisions/0122-the-home-is-the-interactive-product.md) its sessions, parked runs, failed runs and recent runs are keyboard-openable; the other rows remain displays. It never mutates anything on its own (the no-IDE-shell principle of [ADR-0007](../../decisions/0007-desktop-is-not-an-ide.md) applied to the CLI by analogy: management + chat only, no file tree, editor, or embedded terminal).

Before its first read the Home **reconciles** (2.6.G liveness): a run a dead process left `running` is settled and shows under *Attention required*, and a terminal held in the outbox is written. What is settled, how, and which runs are left alone are the rules `run` and `gate` follow, stated once with [exit code `5`](commands.md#exit-codes). The Home waits for this after the signal and exit nets are registered and before it mounts, so a crashed run whose lease has expired is settled before the first frame. A dead process's lease stays live for up to a minute after it died, and until it expires the run still shows as `running`; a later open settles it. Reconciling is best-effort and never keeps the Home from opening.

### Page 1: the landing

With the banner enabled, an empty folder shows the wordmark, a short
description and a route to other folders. Use `/resume` then `Tab` for
saved chats, or `/workflows` then `h` for Runs and `a` for all folders.
When there is work here, **This folder** shows counts for items needing
attention, chats and runs. The hint prioritizes the most urgent item.
Home leaves other folders’ names, work and counts out of this summary.

The prompt, rule, [connection status](#connection-status), notices and
hint share a left edge. For a ready connection the status shows the
provider, model, mode, optional effort and folder as space allows.
A hosted run has its own row. `PgUp` and `PgDn` page a long notice.
The prompt scrolls around the cursor as the draft grows.

- `Tab` fills the visible example as editable text. It sends nothing.
- `Enter` with an empty prompt shows a live run first, then offers any
  needed setup or model selection. With a ready connection and no live run,
  the prompt invites a message.
- `Esc` closes the active picker first. On the landing with attachments it
  opens a discard review. Cancel to retain the draft and files.
- With an empty prompt and no pending work, `Ctrl+D` requests exit.
  `Ctrl+C` arms exit and the hint changes to show the next action.
  Drafts, recovered work and running workflows have [their own guards](#keymap-25b).

### Page 2: the work page

`↓` from the landing goes down to the work page when there is something to continue and the cursor is on the draft's last line (a multi-line draft moves its cursor first): to the first row, or, when no row can be focused, to the docked prompt. In the alternate screen the two pages are one document two screens tall and with motion enabled the window slides, four steps about 40 ms apart (the arrival comes 120 ms after the key); inline the pages swap. Keys that arrive during the slide wait for the arrival's measured frame, for 250 ms at most, and an `Enter` or an answer chord among them is dropped; `Ctrl+C` ends the slide at once. With nothing to continue there is no work page. The page is exactly `rows − 1` rows tall, top to bottom: the way back (`↑ start page`, dim) and, from 26 terminal rows, a blank row; the sections; a notice with a blank row above it; and the **docked prompt** (a blank row, the prompt reading `type a message, or / for commands`, the thin rule, the status line and the hint: five rows at rest).

```text
↑ start page

Attention required
  › ‖ release-notes · approval · expires in 5m · 3f9a1c2e
    ✗ nightly-build · failed 3h ago · $0.0210 · 9d2e44a0
Continue
  Sessions
    Plan the launch · planner · 5m ago · $1.2000
    chatter · 12m ago · free
  Runs
    deploy · completed · 2h ago · free · 5ac01b7e
  Recent agents · /agents
    coder · 3d ago

› type a message, or / for commands
────────────────────────────────────────────────────────────────────
anthropic · claude-haiku-5-5 · ask mode   ~/acme-web
↑/↓ select · Enter open · type to chat · Esc start page
```

- **This directory only.** The page lists the runs recorded for the Home's project root (the canonical path of the directory, compared as one value: `--cwd` is made absolute at the argv boundary), the sessions of its working directory, and the agents they ran. The work of other directories is not here: it is the session popup's `Tab` and the Runs screen's `[a] all`. So a Home opened in a subdirectory of a project, or in a directory that holds no work of its own, shows nothing of the project's. The counts are the store's **true totals**, not the rows loaded, and each run is counted once: a paused run is Attention; a failed run **created** within the last 7 days is Attention; a run whose log cannot be read is one Attention item; every other run is a Run.
- **Attention required**, in **one urgency order** that the rows, the keys and page 1's hint all read: (1) parked runs whose deadline has passed, the longest overdue first, then those whose deadline is still ahead, the soonest first; (2) parked runs with no deadline, newest first; (3) failed runs of the window, newest first; (4) runs whose log cannot be read, newest first. **Continue** lists *Sessions* (newest first), *Runs* (this directory's recent runs that are not under Attention) and *Recent agents · /agents*. Agent rows are display only. Use `/agents` to inspect one.
- **Rows** are one line each, every stored field scrubbed before the row is cut to its width: a parked run `‖ workflow · kind · time · id` ([above](#the-attention-rows)); a failed run `✗ workflow · failed 2h ago · cost · id`; a run whose log cannot be read `⚠ workflow · cannot be read · id`; a session `title · agent · age · cost` (the built-in chat agent is not named; an untitled session shows its agent once, as its name); a run `workflow · status · age · cost · id`; an agent `agent · age`. `id` is the first eight characters of the run id, dim at rest. A narrow run row gives up the workflow's tail, then the cost, then the age (or the deadline), then the id; a session row gives up the cost, the age, the title's tail and then the agent; the status or kind word is never the part that is cut. No row writes a key: the hint row names the focused row's `Enter`.
- **The look of the selection.** The focused row is marked `›`. A plain row (a session, a run) is drawn bold and inverse; an Attention row keeps its tint (amber for a parked run, red once it is overdue and for a failed run, amber for an unreadable one) and is drawn `›` + bold + its tint, with no inverse.
- **How many rows each section shows.** At 80×24 the list has 17 rows and shows Attention 4, Sessions 3 and Runs 3, with their markers; Agents take what is left. A section with more than its cap ends with a dim `▼ N more` and, scrolled to the focus, begins with `▲ N more`; N is the section's true total less what is shown, and a marker that would hide exactly one row draws that row instead. Where `↓` cannot reach the rest (they were not loaded) the marker says where they are: `▼ 5 more · /workflows, then [h]` for runs (the Runs screen opens on Active; `[h]` is its History tab), `· /resume` for sessions, `· /agents` for agents. On a taller page, or where the other sections are short, the caps open (Attention up to eight). When rows run short whitespace gives way before words and words before rows (the blank under `↑ start page` goes below 26 terminal rows, the blank under Attention goes when it would cost a row), then the rows go in a fixed priority (the focused row; every section's marker; each section's first row; the focused section's window; the caps; the agents last), and the list keeps at least 10 rows beside a long draft or an open palette, the lowest sections going first. The rows each section takes depend on which section holds the focus, never on the focused row's index, so walking `↓` inside one section does not move the sections below the cursor.
- **Keys.** `↑`/`↓` move along the rows (past the first row `↑` goes up to the landing; past the last, `↓` goes to the docked prompt); `Enter` opens the focused row (the [table below](#actionable-rows-and-the-idle-refresh-mvp-8-step-5-increment-2-2026-11-23)); `Esc` goes back up to the landing, the draft kept; a key that types, or a paste, while a row is focused moves to the docked prompt and is typed there. From the docked prompt `↑` on the draft's first line returns to the last row, and `Esc` goes up. A screen or a card opened from a row (a run's detail, a gate card) returns to the work page with the focus on that row, or, when it left the list (a gate answered), on the row now standing where it stood. The hint reads `↑/↓ select · Enter open · type to chat · Esc start page` on a row (`↑/↓ select session · Enter resume · …` on a session; the `Enter` verbs are in [the Attention rows](#the-attention-rows) and the table), and on the docked prompt `[/] commands · ↑ back to the list · Esc start page` (`Enter start the chat · ↑ back to the list · [Ctrl+J] newline · Esc start page` with a draft, `Enter show it · …` with a live run). The first `Ctrl+C` arms (`[Ctrl+C] exit (again)`).
- **The palette and the `@` picker** open above the docked prompt on this page (the list, the prompt with the typed query, the rule, the legend on the hint row). The palette follows the [registry’s four Home groups](surface-language.md#14-the-palettes-order-and-rules). It is at most half the terminal tall (12 rows at 80×24, a window of eight entries and a marker). `@` picks a file on either page (the Home draws no chip bar: a file stays only while its `@path` marker is a token of the draft, and an `Enter` that would send is ignored for 2 s after a pick unless another key came first).
- **Evidence owed.** The slide's synchronized-update support, held keys, the card lockouts, `r` and the `@` picker on a real Windows terminal: none has been run, and the [Windows runbook](../../runbooks/windows-interrupt-evidence.md) carries them as rows 57 (the slide), 58 (`r`) and 59 (the `@` picker), written on 2026-11-28 from this reference and not observed (its rows 1 to 5, 17 to 25 and 32 were reworded to the pages' words the same day).

### Actionable rows and the idle refresh (MVP-8 step 5, increment 2, 2026-11-23)

([ADR-0140](../../decisions/0140-management-browsers-the-run-drill-down-and-the-durable-run-detail.md) §6, MVP-11 unit 7.) The work page's rows are **one list in the order the page draws them**: the Attention items in their urgency order, then the sessions, then the recent runs (an agent is never in it). `↑`/`↓` move along it and `Enter` does what the row's kind says; a key that types goes to the docked prompt. The focused row is marked `›` and is always one of the rows drawn at 80×24.

| Row | `Enter` |
| --- | --- |
| A run with **Model request paused** | Review permanent closure. The default keeps the run paused. |
| Other parked runs in this folder (`‖`) | Open the [gate or budget card](#the-gate-card), [review media continuation](#a-run-parked-on-media-jobs-alone-hostlife-1-2026-11-23) or see why the run cannot proceed. |
| A failed run (`✗`) or a recent run in *Continue → Runs* | Open its detail in History. `Esc` steps back to the list, then to the work page. Use `p` in the detail to pin a finished run. |
| The run this Home hosts, when it is one of those rows | the [run view](#the-run-view-mvp-8-step-3-increment-6-2026-11-23), as the run row does |
| A session | the resume, as before; a resume the person cancels (the retry question, `Esc` while it restores) ends on the landing with the notice `Resume cancelled.` |
| A run whose event log cannot be read (`⚠`) | a **read-only popup**, `Run <8 characters> cannot be read`: which run it is (id, workflow, status) and why, from a closed set (a log row written by a newer version, `Update Relavium and it reads`; a damaged row, `Other runs are not affected`; or `could not be read just now, try again`), then `Nothing was changed or started.`; it names no path, error text or shell command, has no key of its own but `[c] copy`, and `Esc` or `Ctrl+C` closes it |
| A gate of a run that is not parked here; an agent | nothing: they stay display rows, and `↑`/`↓` skip them |

- **The focus is the row's identity, not its index.** A run row is named by the run id and a session row by the session id, so a read that puts a row above the focused one moves the row and keeps the focus on it. When the focused row is gone (the run was answered, a session ended) the **focus is dropped**, back at the prompt: a refresh never moves it onto another row, which could be a different kind of row. `Enter` on a row counts only once the frame that shows the focus is on screen, and on a row whose record has gone since it was read (a session that was removed, a run no longer in the history, a run no longer parked here) it opens nothing and says so. When a read of what **another terminal** changed takes the focused row off the strip, the **first `Enter` after it is ignored once, with no notice** (it was meant for the row that went, and must not reach the empty prompt's own `Enter`: the run view, or provider setup when no provider is set up). Only that read sets it, and only with the landing in front: not when the row left because this Home started a leg on that run (the person answered its gate, so they know it has gone), and not behind a screen, a card or a chat. Any other key, a paste, and any screen or card that opens or closes end it, and the next `Enter` is the prompt's own.
- **The idle tick.** Every 5 seconds the Home asks the database's change token (`PRAGMA data_version`, the in-process generation and the hosted run, the Active tab's own probe) and re-reads the strip **only if it moved**; an unchanged token reads nothing, and a read that matches what the strip shows changes nothing on screen. The tick is **paused, not stopped**, while a screen, a card (the gate and budget cards, the exit question, a native form), an overlay (palette, search, mention) or a popup is in front, while a chat or its build is, and while the terminal is below 80×24; the landing coming back from a screen reads once at once. A failed read (the strip's rows, or the parked runs' read: either one fails the whole read) keeps the rows the strip has, is never counted as read, and is tried again **after twice the wait each time**: 5, 10, 20, 40, then 60 seconds at most. A read that works, or a change token that has moved since the last attempt, starts the wait over at 5 seconds. The strip's relative words (`5m ago`, `expires in 5m`) are worded when the landing is painted, from the clock then, so a landing nothing repaints keeps the words of its last paint until the next key, read or resize repaints it. The tick is a timer like the run watch: closing the Home, or a signal, cancels it.
- **A run of another directory has no row** on the Home, not under Attention and not among the Runs (the `other project` mark it once had is gone): it is read in the Runs screen's History with `[a] all`, where it opens a detail and never a card or a resume. Only this directory's parked runs have an Attention row and a card.

If a history snapshot is busy or locked, Home shows **History unavailable ·
retrying** and retries with backoff. It retains the last known rows when
available and blocks actions on stale history. An unreadable run’s read-only
popup remains available. A failed initial snapshot does not establish that
the folder is empty. A database open or ownership failure still stops Home.

The list uses the same [local names](chat-session.md#chat-names) as Resume. An unavailable name appears as **Untitled** with a short reference.
Home also keeps the reference beside a shortened name or one shared
by several recent chats. Compare it with the reference in Resume
before opening a chat.

## Web access on Home

In the standard interactive development build, open `/permissions` →
**Web access** to manage project Search and **Read pages**. A new project
can use [built-in Web research](chat-session.md#interactive-web-access)
on demand. Home and chat share private operator records. Earlier project
restrictions and Off choices persist. [Network MCP](mcp-management.md#network-attachments-in-chat)
requires a separate attachment. Use the default operator file for these
features. [Production qualification](../../roadmap/phases/mvp-7/results.md)
remains open.

The global HTTP domain list limits authored HTTP and restricted reads.
Pasting a URL for host extraction performs no request. Save eligible
names locally and relaunch for additions to become available.

## The mode machine (Home ↔ chat in one ink tree)

The Home and the chat render as **one ink tree with conditional rendering** — a single `useInput` owner — never two mounted apps, so the raw-mode owner never conflicts. The session state machine lives in a plain external store (`home-controller.ts`, unit-tested without ink); the ink component is a thin view that subscribes to it and forwards every key.

| Mode | What renders | Transition |
| --- | --- | --- |
| `home` | the landing (page 1) or the work page (page 2), each with a live prompt | a non-empty submit → `loading`; `Ctrl+C` twice with an empty prompt and no unsent or recovered work → clean exit (`0`), unless a hosted run's leg is live (preparing, executing or cancelling), when the exit-guard card opens instead (see [Leaving the Home while a run executes](#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)) |
| `loading` | the pending message echoed under `Starting chat…` | the deferred `buildChatSession` resolves → `chat`; it rejects → back to `home` with a banner |
| `chat` | the live chat region ([chat-session.md](chat-session.md)) | the chat ends (`/exit`, `/cancel`, or a second `Ctrl+C` inside the arming window) → back to a freshly-read `home` |

Home builds the session after the interface opens. A chat started from
the prompt uses the default chat agent. For a project agent, select one
in [`/agents`](#agents-the-agents-popup-mvp-8-step-5-2026-11-23-a-popup-since-mvp-11-unit-8-2026-11-27).
See [command permissions](command-permissions.md) for the rules in each mode.

`/clear` asks once before starting fresh, even with an empty prompt.
The same review covers any unsent work at risk and defaults to keeping
the conversation. Starting fresh leaves saved history available through
`/resume`. See [ADR-0248](../../decisions/0248-confirm-a-fresh-chat-once-at-the-point-of-departure.md).

Resume, model reseat and `/clear` retain the exact bound agent grant. `/clear`
uses that session's private fresh-builder closure, including an authored agent
named `relavium-chat` or an older read-only snapshot. It never identifies the
built-in agent by id. Each replacement resolves the current configured start
at its bound workspace and owns fresh approvals, read evidence and previews.


### Keymap (2.5.B)

| Key | `home` | `chat` | `loading` |
| --- | --- | --- | --- |
| printable | append to the prompt buffer | append (idle) / ignored mid-turn | ignored |
| Return | submit → start a chat | submit the turn (idle) / ignored mid-turn | ignored |
| Backspace / Delete | erase the char **before** the cursor | erase before the cursor (idle) / ignored mid-turn | ignored |
| **`/mode`** (MVP-3; one list since MVP-11 unit 8) | a popup: set the startup default behind its confirmation, or keep ([below](#mode-on-the-bare-home-mvp-11-unit-8-2026-11-27)) | a popup: use a mode in this chat at once, or `[s]` save it as the startup default ([chat-session.md](chat-session.md#the-mode-popup-mvp-11-unit-8-2026-11-27)) | — |
| **Shift+Tab** (2.5.E) | — | **cycle the chat mode** (ask → plan → accept-edits → auto), ADR-0057 | — |
| **Esc** (2.5.E) | — | **abort the in-flight turn** (mid-turn, EA7 — keeps the session; distinct from `/cancel`) | — |
| **`Ctrl+Y`/`Ctrl+G`/`Ctrl+N`/`Ctrl+R`/`Esc`/`Ctrl+C`** (2.5.E; chords since PR #99) | — | **answer a pending per-tool approval** — `Ctrl+Y` once · `Ctrl+G` then Enter for this session where offered · `Ctrl+N` no · `Ctrl+R` no, with a reason · `Ctrl+C`, and `Esc` at the card, reject and stop the turn (`Esc` on the full view returns to the card; the card owns the keyboard; a bare letter answers nothing, so typing can never resolve it) | — |
| **↓ / ↑ / Enter / Esc** (MVP-11 unit 7) | on the landing, `↓` (an empty prompt, or a draft whose cursor is on its last line) goes down to the [work page](#the-homes-two-pages-mvp-11-unit-7-2026-11-26); on the work page `↑`/`↓` move along the [actionable rows](#actionable-rows-and-the-idle-refresh-mvp-8-step-5-increment-2-2026-11-23), `Enter` opens the focused row (a parked run's [gate or budget card](#deciding-a-parked-run-from-the-home-mvp-8-step-3-increments-7a-and-7b-2026-11-23), a failed or recent run's detail, a session's resume, an unreadable run's read-only popup), and `Esc` goes back up to the landing with the draft kept | — | — |
| **Ctrl+J** (2.5.D) | insert a newline (multi-line prompt) | insert a newline (idle) | ignored |
| **↑ / ↓** (2.5.D) | — | recall prev/next submitted line (buffer edge) / move by line (mid-buffer) | — |
| **Ctrl+R** (2.5.D) | — | reverse-incremental history search (chat only) | — |
| **`@`** (2.5.D; on the Home since MVP-11 unit 7) | at a word boundary, open the chat's own file picker on either page (`mention-home.tsx`); the Home draws **no chip bar**, so a picked file stays only while its `@path` marker is a token of the draft | at a word boundary, open dir-navigable **file completion** → insert a `@path` marker + queue a **chip** that expands to UNTRUSTED context at submit ([ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)) | — |
| **`!`** (2.5.D) | Keep a leading `!` line in the editor on submission. | a leading `!` runs a **shell command** through the same command card as the model's `run_command` (see the [current command policy](command-permissions.md#the-auto-column-after-unit-9)) → `spawn` (`shell:false`); output shown read-only + queued as a **chip** carrying UNTRUSTED context to the next message ([ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)) | — |
| **`Esc`** | Return from the work page to the landing. On the landing, review the draft if attachments are pending. | Review the idle draft with pending chips. During a turn the active composer stops it and continues eligible waiting messages. | — |
| **Ctrl+C** ([interrupt keymap](chat-session.md#the-interrupt-keymap--mvp-4-adr-0115)) | Review the draft and its attachments. If the prompt is empty, review any work held for recovery. With neither, arm exit. A second press within two seconds when armed exits or opens the workflow exit guard. | Stop the turn, pause waiting messages and arm. When idle, review the draft first, then a paused queue. With neither, arm. An armed second press ends the chat and returns Home. | Leave immediately, subject to the [workflow exit guard](#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23). |
| **Ctrl-D** (EOF) | **clean exit (`0`)** on an **empty** prompt without recovered work (a non-empty buffer keeps it — no data loss), unless a hosted run's leg is live (preparing, executing or cancelling), when the exit-guard card opens instead (see [Leaving the Home while a run executes](#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)) | — | **clean exit (`0`)** (the prompt is empty while building, so EOF bails the build like Ctrl-C), unless a hosted run's leg is live (preparing, executing or cancelling), when the exit-guard card opens instead (see [Leaving the Home while a run executes](#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)) |

On a discard review, `Esc`, `Ctrl+C` or `Ctrl+N` keeps the work. A fresh `Ctrl+Y` after the guard unlocks discards only the work shown. Both outcomes leave exit unarmed. [ADR-0221](../../decisions/0221-protect-unsent-work-and-keep-decisions-in-context.md) governs these decisions.

Opening a saved chat from its row keeps the Home draft and attachments for your return, even if you typed the name of a command such as `/resume`. The provider-key check still applies. A held Enter cannot release a paused group or submit work when the prompt returns. Release the key before submitting again.

If a switch fails after the old writer closed, resume that session from Home to recover its draft, attachments and paused queue. They remain in memory only. Home counts them on `/exit`, `Ctrl+D` or an interrupt on an otherwise empty landing. A separate run cancellation still needs its own answer. If a file arrives during that review, check the updated work and start the exit again.

The reseat-less **mode keymap** (`Shift+Tab` + `/mode`) and the fail-closed **per-tool approval** landed in **2.5.E** ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md); wired into the Home via the same `home-controller.ts` key routing — see [chat-session.md](chat-session.md)); the interactive `/` command palette landed in **2.5.C**. The **input ergonomics** (`Ctrl+J` multiline, `↑/↓` history + `Ctrl+R` search, readline motions) and the two data-moving affordances (`@`-mention file injection, `!`-shell command escape) landed in **2.5.D** ([ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)) — the `@`/`!` semantics are the SAME as the standalone chat (see [chat-session.md](chat-session.md#input-ergonomics-25d-adr-0061)).

The **footer hint-bar** in 2.5.B was the single fixed line; the context-aware hint-bar (the two or three most-relevant keys per context) landed in **2.5.C**, and the always-visible **active-mode footer indicator** (`formatSessionFooterWithMode`) arrived with **2.5.E** (ADR-0057) — together they extend that fixed footer.

## Bracketed paste (ink 7 native `usePaste`)

The Home receives a bracketed paste on **ink 7's native `usePaste` channel** (separate from `useInput`; adopted in 2.6.F, [ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md)): ink enables/disables bracketed-paste mode (`ESC[?2004h`/`l`) automatically on mount/unmount and delivers the **whole paste as one event** (the `ESC[200~ … ESC[201~` markers stripped, and split stdin chunks reassembled). It is routed to `HomeController.handlePaste`, which appends the block **verbatim** — embedded newlines kept, CRLF/CR → LF — so a pasted multi-line block never submits early. A defensive `ESC[?2004l` is also written on the signal/exit teardown as belt-and-suspenders over ink's own unmount cleanup. Gate:

- **The prompt gate** admits paste while the Home-hosted chat composer owns the keyboard, including during work. The landing prompt and loading state use their own existing input rules. The hosted chat records paste as input evidence before checking the question, popup, native prompt or composer target, including when the target drops the paste. [Type-ahead and input ownership](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs)
- **Security ([ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)):** a paste is dropped while a per-tool **approval is pending**, so a pasted approval token (`y` / `a` / `n` / … or a control byte) can **never** answer the fail-closed approval floor — paste arrives on the `usePaste` channel and is never routed to the approval key reducer.

## Render mode (inline / alt-screen)

`[preferences].show_banner` defaults to showing the [landing summary](#page-1-the-landing)
and a screen-reader hint. Set it to `false` for the one-line wordmark.
The history warning still appears when a snapshot is unavailable.

The Home renders in one of two modes ([ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) §e): since Step 4b-3 the **default on a TTY is the full-screen alternate-screen renderer**, with the **inline** renderer (native scrollback, the screen-reader-friendly fallback) as the opt-out — **`--no-alt-screen`** ([commands.md](commands.md#global-options)) for one invocation, or **`[preferences].alt_screen = false`** ([config-spec.md](../contracts/config-spec.md)) durably. A non-TTY / `--json` / CI path is **always** inline (byte-identical). The alt screen renders the transcript through a resize-tracked **viewport** with **scroll-back + auto-follow** — **PgUp/PgDn** page, **Ctrl+Home/Ctrl+End** jump to top/tail, an upward scroll pauses the tail-follow and reaching the bottom resumes it (the scroll keymap is gated behind any keyboard-owning overlay) — and a per-entry wrap cache (keyed on the immutable transcript entry) keeps even a very large transcript cheap (Step 4b-3). The in-Home chat also carries the mouse **selection + copy-on-select** and the **`/scrollback`**, **`/edit`** and **`/copy`** copy-and-search hatches — the same code as `relavium chat` ([chat-session.md](chat-session.md)); the hatches are chat-only, so they never appear in the bare Home's palette. **Mouse reporting is armed only while the chat owns the screen**: the Home landing has no viewport to wheel-scroll and no in-app selection, so it keeps the emulator's own click-drag selection instead. The full-screen mode is inherently inaccessible to screen readers — see [accessibility.md](accessibility.md) for the trade-off and the inline-renderer escape hatch.

Both inline and full-screen interactive modes use the CLI's resolved output policy when mounting Ink.
An inline reseat keeps the existing terminal scrollback and displays the new store's entries once;
the root input owner stays mounted. The resume/reseat notice and retention ordering is defined in
[effect-journal.md](../shared-core/effect-journal.md#8-needs_attention).

## Minimum terminal size

Below **80×24** Home shows `Enlarge to 80x24`, with the current size
and `relavium --help` where they fit. The exit hint depends on pending
work. Resize to review a draft or recovered work. Hidden prompts and
overlays refuse typing, paste and activation. Resizing back restores the
draft and selection, clears private key input and allows a pending setup
offer once the landing is idle.

**MVP-3 Step 2 accepted on development (2026-11-12):** the same minimum and measured input
custody also apply inside the Home chat and standalone chat. Prepared-write
approval and `/details` share the
[chat interaction contract](chat-session.md#proposed-mvp-3-interaction-contract)
in both renderers; the full view and `/details` are one readable inspection screen
([ADR-0134](../../decisions/0134-the-full-view-and-the-tool-details-are-one-readable-inspection-screen.md),
[chat-session.md](chat-session.md#the-full-view-and-the-tool-details)). Tool details are chat-only; opening them executes no tool
and does not activate the work page's rows. Their bounded private previews
expire on teardown and are absent from restored history and transcript hatches.

At or above the minimum, the work page's list uses the rows left after the docked prompt, the status line and the notice (the allocation is [above](#page-2-the-work-page)). The focused row stays visible.
Row labels truncate at the terminal edge; diagnostic notices and recovery instructions
wrap without dropping their source. Long notices show a range and **PgUp/PgDn** affordance
in both renderers. A notice is bounded to **32,768 characters** before it is sanitized, wrapped and paged, and the cut is shown by `…` at the end of its last page, so a notice reads as longer rather than as complete and its layout, which is rebuilt on every frame, costs the same whatever it was handed (the run view's notice rows apply the same bound). A new report or resize returns to its first page. Notice paging does
not submit input or change the row focus, and yields to a keyboard-owning overlay.

## Signal lifecycle & exit codes

The invocation-backed Home shares **one signal lifecycle (SIGINT/SIGTERM/SIGHUP/SIGQUIT)** across the Home, pending/replaced chat hosts and MCP teardown. Its actual owners follow the [canonical invocation ordering](commands.md#invocation-owners-and-fatal-ordering); the synchronous native exit reap is a last-resort request, not a cleanup acknowledgement:

| Outcome | How | Exit code |
| --- | --- | --- |
| **Clean Home exit** | a second `Ctrl+C` inside the arming window / `Ctrl+D` or EOF on an empty prompt in `home` mode; or, for a bare `relavium permissions`, closing the `/permissions` popup it opened (`Esc` or `Ctrl+C`); with a hosted run's leg live the exit-guard card opens first ([Leaving the Home while a run executes](#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)) | `0`, unless a hosted run's safety fact is the outcome (next row) |
| **A hosted run's safety fact** | the Home leaves, by any of the ways above or by a signal, after a leg it hosted ended with a workflow safety fact; the most serious one sets the code, and it outranks an infrastructure fault or a signal's code ([the line printed after the screen is restored](#leaving-the-home-while-a-run-executes-mvp-8-step-3-increment-5b-2026-11-23)) | `8` money not confirmed, `7` an effect needing attention, `5` a held terminal, `6` taken over elsewhere ([canonical table](commands.md#exit-codes)) |
| **Signal-driven, without a stronger infrastructure fault or a hosted run's safety fact** | an external SIGINT / SIGTERM / SIGHUP / SIGQUIT (`kill -INT`, closing the terminal window, a parent's signal) | `128 + signo` — **`130`** (SIGINT) / **`143`** (SIGTERM) / **`129`** (SIGHUP) / **`131`** (SIGQUIT); infrastructure faults follow the [canonical precedence](commands.md#failure-classification-and-remedies) |

An external signal stops admission and requests terminal restoration and cleanup of every actual host, including an in-flight build. Repeated signals share the original finite deadline and cannot restart cleanup or force an immediate second-signal exit. The physical exit backstop bounds the invocation; it does not certify terminal, MCP or database release. The shared database closes only after actual host/work settlement, and failed or held cleanup retains its owners and signal custody. Infrastructure faults may strengthen the final disposition; read the [canonical remedies](commands.md#failure-classification-and-remedies) before repeating uncertain work. The ownerless library compatibility path is not this product invocation lifecycle.

A keyboard Ctrl+C does **not** normally reach the process as SIGINT (raw mode), so the controller handles it through the one interrupt keymap (Home: arm, then `0`; chat: interrupt and arm, then `/cancel`). There is **one exception**: while a `/scrollback` or `/edit` suspension owns the terminal, ink has turned raw mode off and the kernel delivers a real SIGINT. That signal belongs to the hatch — the Home's handler drops it (`suspendPort.isSuspended()`), the hatch's own listener resumes the renderer, and the session survives. An external SIGTERM/SIGHUP/SIGQUIT still tears down, suspended or not.

A chat launched from the Home has its **own** exit code `4` ([chat-session.md](chat-session.md)) — but inside the Home that `4` is **consumed by the mode loop** (a chat ending returns to Home), **never leaked**. The Home's own exit code is `0` on a clean exit with no hosted run's leg live; a hosted run's safety fact makes it `5`, `6`, `7` or `8` (the most serious: `8`, then `7`, `5`, `6`), and with a leg live the exit-guard card opens first. See the canonical [Exit codes](commands.md#exit-codes) table.

## Recorded decisions / deferred surface

Settled in 2.5.B, recorded here as the canonical home (not re-litigated elsewhere):

- **In-flight build surface** — a slow `buildChatSession` shows a static `Starting chat…` loading state that echoes the pending message. The exit hint warns that leaving loses the message and counts its attachments. A richer spinner is deferred; the `Esc` mid-turn abort (once a chat is built) landed in 2.5.E.
- **Attention ordering** — *2.5.B's recency proxy (gates ordered by the paused run's `created_at DESC`) was replaced on 2026-11-26 (MVP-11 unit 7)* by one urgency order for the rows, the keys and page 1's hint: parked runs by deadline (overdue first, then the soonest), parked runs with no deadline, failed runs of the last 7 days, then runs whose log cannot be read ([the work page](#page-2-the-work-page)). An *expired* run is drawn in red wherever it stands.
- **Continue excludes lifted runs by status** — a failed or human-gated run lives only in *Attention*, never duplicated in *Continue*; the strip over-fetches to backfill *Continue* to its limit.
- **Landed since 2.5.B** — the interactive `/` palette UI (filterable, keyboard-navigable — 2.5.C S3b; the curated slash command set + the command-manifest shape are homed in [commands.md](commands.md)); the ask/plan/accept-edits/auto mode keymap + per-tool approval + `Esc` abort (2.5.E, [ADR-0057](../../decisions/0057-cli-chat-modes-and-per-tool-approval.md)); the input ergonomics + `@`-mention + `!`-shell (2.5.D, [ADR-0061](../../decisions/0061-cli-input-layer-file-injection-and-shell-escape.md)); the Home-side `/models` picker over the merged live/static catalog (2.5.G S7, [ADR-0064](../../decisions/0064-live-model-catalog.md) §10 — detailed in [commands.md](commands.md)); and the first-run onboarding wizard (2.5.G S8 — above).
- **Type-ahead (MVP-5 Unit 7).** The Home-hosted chat shares the standalone chat's in-memory queue, input evidence and queue keys. Ending a hosted chat discards its queue and returns to Home. The Home landing prompt has no message queue. [Queue behavior](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) [Queue keys](surface-language.md#8-glyphs-and-keys)
