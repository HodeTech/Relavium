# Operator settings

Open `/settings` from the palette or type it on Home or between turns in
either interactive chat. Use `↑` and `↓` to select a section and `Enter` to
open it. To go straight to a section, type its short ID after the command,
as in `/settings limits`. The ID also appears beside the section title.

| Section ID | Title | What you can do |
| --- | --- | --- |
| `models` | Models & mode | Choose a model and mode, adjust reasoning effort where supported and review permissions. Set startup effort through Models on Home. |
| `web` | Web access | Choose how this project searches and reads pages. Manage device-wide domains for authored HTTP. |
| `safeguards` | Auto & safeguards | Review Auto consent, set up Confinement and configure the Reviewer. |
| `limits` | Turn limits | Set chat turns, tool rounds per task, the continue checkpoint, no-progress corrections, command time and independent Web search and page limits. |
| `delegation` | Agents & budgets | Set [token and USD budgets](#agents--budgets) for a chat and each worker, the number of live workers and delegation depth. |
| `context` | Context & memory | Configure automatic compaction, instruction and rule loading, Skills, Notes capture and Undo. |
| `terminal` | Terminal & display | Choose [colours and motion](#terminal--display), screen and mouse behaviour, copy on select, Home banner, workflow export hint and attention bell. |
| `requests` | Requests & data | Set prompt caching and review [automatic chat titles](#automatic-chat-titles). |
| `catalog` | Model catalog | Manage refresh on shell model listing and open [Signed catalog](provider-and-model-management.md#catalog-health-and-change-review) for local status, manual updates and import. |
| `updates` | CLI updates | Open [CLI updates](commands.md#relavium-update) to check manually, receive notices or install patches automatically on eligible installations. |
| `diagnostics` | Diagnostics | Control [local recording](#diagnostics), inspect saved incidents and prepare a support copy. |
| `install` | This install | On Home only, inspect the CLI version, platform, Node runtime, launch entry, local files and repository layers. Press `Enter` for local checks. |
| `maintenance` | Maintenance | On Home only, manage [chats](#chat-history), [runs and Activity](#runs-and-activity), archive or restore project history and reset editable preferences. |

Home puts **Maintenance** after **Models & mode**. In a chat, open
**Chat history** for instructions on returning to Home. The menu groups
context, budgets and limits before network access, safeguards and display.
Find **Diagnostics** at the bottom, just above **This install** on Home.

Open `/settings web` for [Search and page reads](chat-session.md#interactive-web-access)
or [Allowed domains](chat-session.md#global-http-allowance). Alongside **Web access**,
the list offers [Permissions](command-permissions.md) and
[MCP servers](mcp-management.md) when available. These two shortcuts have
their own commands, `/permissions` and `/mcp`. Only section IDs work as
arguments to `/settings`. Opening a section grants no access.

Press `/` inside Settings to search by section, setting or task. Try
`domain`, `tools`, `animation` or `prompt caching`. Press `Enter` on a setting result
to highlight the matching row without editing it. Select an unavailable
setting to read why it is unavailable. Press `f` on the section list to see the
full operator config path.

## Editing a preference

Highlight a row to see what it changes and when the change applies.
Press `Enter` to toggle a switch or open an editor. For whole numbers,
type a value in the range shown or use the arrows to adjust it. Press
`Esc` to discard an edit before saving.
Use `d` to reset a saved preference. A switch or accepted value is saved to the
selected config one setting at a time. The popup stays open and shows the
result. Where a change needs confirmation, read the effect and press
`Ctrl+Y`. Budget edits, consent-sensitive changes and writes that would
reformat a manually edited file require confirmation. If the full config path spans
several pages, scroll through it and press `Enter` to reach the save
confirmation. See [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md).

The target defaults to the operator's `~/.relavium/config.toml`. When
`--config` is supplied the selected file is read and edited. Discovered
project and workspace layers are read-only. If the operator file changes
while a save is pending, the popup refuses that save and shows how to retry.
The file can still be edited by another program in the interval between
the final check and atomic rename. For configuration, defaults and
publication outcomes, see the [operator config contract](../contracts/config-spec.md).

## Diagnostics

Use `Ctrl+P` on Home or at an idle chat prompt to open Settings and
keep the draft. Select **Diagnostics** or press `/` and search for
`logs`, `support`, `warnings`, `errors` or `crashes`. With an empty
prompt, `/settings diagnostics` opens the same section directly.

Select **Diagnose mode** to review the full private destination,
cross-project scope, time limit, save interval and retention.
Read each page. Press `Enter` to reach the confirmation and use a
fresh `Ctrl+Y` after the prompt is ready. Check the result. `Esc` backs
out of an edit or review. A fresh review is required after a change.

**Save now** and **Retry write** concern diagnostic storage in this
command. **Stop and save** also requests withdrawal across commands.
Check both results. **Review logs** works while Off. Select a recording
and one event to preview a private support copy. Saving, removing a
closed recording and removing a report each have their own review.
The [recording contract](diagnose-mode.md) explains limits, format,
deadlines, conditions for participation and uncertain writes.
Installation checks, provider tests and history maintenance remain
separate actions.

> Before sharing logs with technical support, check them for personal information and secrets.

## Automatic chat titles

Open `/settings requests` on Home or in an idle chat. **Automatic chat
titles** starts **Off**. Local names and [Rename](chat-session.md#chat-names)
work without a model. To turn it on, select the setting, read the complete
operator file, destination, content and cost, then press Enter and a fresh
Ctrl+Y. Esc backs out. The permission covers new chats in this CLI on
that reviewed connection across projects. Start a fresh chat to use it.

Model titles require the compiled CLI and an operating system that
can verify file ownership with a user ID. On Windows and hosts without
that compiled entry the setting shows **Unavailable**. Local naming
and `/rename` still work. **Unconfirmed** means the CLI could not read
permission. Select **Check again** to read it without repeating a
change. Neither state revokes earlier permission.

Only a reviewed keyless local chat route with verified zero price, spare
capacity and the required host controls can qualify. Each request uses
tokens. An unavailable connection keeps automatic naming off. Restarting
the CLI or changing the connection requires another review.

Turn the setting off or select **Reset title permission** to withdraw it
for that operator file. Another CLI shows **Stop earlier title permission**
when the grant belongs to a different process or connection. A successful
stop prevents further sends and saves under the old grant. An already
sent request may still count. If the change cannot be confirmed, close
other CLIs and retry the reset. Keep the newer CLI until it succeeds.

Saved names survive withdrawal. Restoring general preferences leaves this
[separate permission](../contracts/config-spec.md#chat-title-authority)
unchanged.

## Turn limits

The three optional session and tool-round limits are Off by default. Setting one to Off
removes the operator value. A repository or agent can still provide a
limit. A lower operator cap can conflict with an existing setting in
another repository. Compare **This chat** with **Next chat** to see the
active limit and the value that would apply on reload. A lower agent
limit can still apply. Start a new chat, reopen one or rebuild its
driver to use updated turn limits. See
[config precedence and limits](../contracts/config-spec.md#chat-limits) and
[authored agent limits](../contracts/agent-yaml-spec.md#turn-limits).

## Web limits

Open `/settings limits` on the Home or between messages in a chat.
**Off** means there is no per-turn count limit. Both rows start Off.

| Setting | What counts | Suggested value when editing |
| --- | --- | --- |
| Web searches per turn | Exa requests sent through on-demand account-free MCP, a selected personal key or guided search | 3 |
| Web page reads per turn | Built-in page requests sent with `http_request` | 5 |

Choose a row, press `Enter`, enter a whole number from 1 to 1,000
and press `Enter` again. Press `d` on a saved row to turn its limit off.
Increasing or removing a saved cap requires confirmation with `Ctrl+Y`.
A suggestion only takes effect when saved. Settings apply across
projects. Each chat loads them on start, resume, a model switch or
**Refresh tools**. To refresh in a supported idle chat, open `/permissions`,
press `t` and [review the refresh](command-permissions.md#refresh-tools)
before confirming with `Enter`. In Plan, switch to Ask first. Compare the
saved row with **This chat**. To stop access itself use
[Web access](chat-session.md#interactive-web-access).

A request counts once sent, even if it fails. An unsent request does
not count. Each new turn starts fresh counts. Waiting messages
[sent together](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs)
share one turn's limits. The two caps are independent. A model budget
does not cover [personal Exa charges](chat-session.md#use-a-personal-exa-key).
Other chat limits, request reviews and service limits still apply.

## Agents & budgets

**Stop on unknown usage** is off by default. Turn it on for subsequent
chats to block new model requests by the chat and its workers after an
uncertain usage receipt. Active requests can finish and incur charges.
Inspect `/cost --receipts` and the provider account. A released estimate
does not settle usage. See [chat spending](chat-session.md)
and the [rollback procedure](commands.md#compatibility-and-rollback).

The three [local workflow controls](../contracts/config-spec.md#local-workflow-review)
start off. Enable **Workflow examples** to design a comparison or
two approvals in `/author`, or prepare a separate human review of
differences. Enable **Rehearse workflow examples**
to test a selected procedure without launching it. Enable **Compare
workflow runs** to inspect two finished runs in the current project.
Reopen the authoring action after changing a setting. These preferences
give no approval to read a project file, write one or launch a run.
Before using an older CLI, press `f` to verify the file. Press `d` on
each saved workflow switch and on **Stop on unknown usage**, including
a saved off value. Verify removal in the selected operator file,
including one selected by `--config`. Keep a compatible reader for
history that an older version cannot safely open.

Open `/settings delegation`. The first four rows are independent and
start Off. You can set a token budget even when the model price is unknown.
A USD limit can still require a verified price.

| Row | What counts | When Relavium checks |
| --- | --- | --- |
| Chat token budget | Saved chat input and output tokens, including earlier turns when you resume | Before each new user turn, including queued messages |
| Worker token budget | Each worker’s own input and output tokens | Before each follow-up turn for that worker |
| Chat cost budget | Chat spending in USD, including worker calls | Before each provider call |
| Worker cost budget | Each worker’s own spending in USD | Before each provider call by that worker, including the first |

A turn can take token usage past a limit. If the chat has reached its
limit or Relavium cannot verify it, the next user message stays unsent.
In the **Chat token budget** popup, press `c` to check again, `b` to
review the budget when offered or `Esc` to return to your draft. Checking
or editing the limit leaves the message for you to send.

If a link to your configuration file or project directory stops working,
restore it and check the limit again. While the chat checks a message it
may reserve room in the waiting list. If the message pauses after you
have started another draft, look for the earlier message in the
[waiting list](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs). Your new edits stay in the composer.

To change a budget, press `Enter` on the row. Type a whole number of
tokens without separators, or an amount in USD such as `1.50` with up to
eight decimal places. Relavium stores USD as integer micro-cents. Enter
`0` to save **Off** or press `d` on a saved row to remove that preference.
Press `Enter` after typing a value. Review **Effective here** and the file
path, then confirm with `Ctrl+Y`. Each change affects one operator setting
across projects.

The project value takes precedence over the workspace value. The lower
positive limit between that value and your operator setting applies. For
example, if the project sets 10,000 tokens, saving 20,000 or Off still
leaves 10,000 in effect here. **Reset** shows what removing the saved
preference would leave. **warn only** marks a chat cost threshold that
triggers a warning. Other [spending checks](../shared-core/provider-and-model-resolution.md#budget-and-billing-admission)
still apply.

**Next user turn** shows the chat token limit that Relavium will read
again before you send. For the other budgets, compare **This chat** with
**On reload**. Start or reopen a chat to apply changes to those three budgets.
A model switch that rebuilds the chat also reloads them.

**Live workers** limits concurrent workers across the whole chat tree.
The default of 20 also applies if the project requests 100 or unlimited.
Enter `0` to remove your ceiling or set it from 1 to 256. A lower repository
limit still applies. A project value takes precedence over the workspace,
even when the project specifies zero. Compare **This chat** with **On reload**
before you change the preference. **Reset** restores your ceiling of 20.
Reopen the chat to apply the new limit.

**Delegation depth** starts at 3. Set it to 1 for direct workers,
2 to let them start workers or 3 for one further level. See
[config precedence and budgets](../contracts/config-spec.md#delegation-and-budgets--phase-26n) and
[delegation limits](../contracts/delegation-io.md#limits).

## Context & memory

Use **Automatic compaction** to enable or disable the
operator default. **Automatic compaction threshold** takes a whole percentage
from 1 to 100 and defaults to 80%. Relavium measures the projected next request
against the known context window. It can compact earlier to leave room for the
response. The rows show when a project or workspace supplies the effective
value. An authored agent's memory policy governs whether compaction is allowed.
Use `/compact` to request manual compaction independently of the automatic
threshold. Changes apply to new or reopened chats. [Compaction settings](../contracts/config-spec.md#chat-limits)

## Terminal & display

Open `/settings terminal`. Press `Enter` on **Colours** and use the arrows
to preview the sample. Choose **Terminal** (the default) if you are unsure
of the background, **Pastel dark** for a dark background or **Pastel light**
for a light one. Without truecolour, Relavium uses Terminal. If colour is
disabled, the display stays monochrome. Both cases keep your saved choice.

Open **Reduce motion** and choose **On** to skip the Home slide and keep
progress markers still. The default is **Off**. Inline mode stays still
either way. Changing motion leaves colour and time limits alone.

For either preview, press `Esc` to leave without saving or `Enter` to
review a change and `Ctrl+Y` to save it. Both settings apply immediately
and on restart. Compare **Used now** with the saved value where they differ.

**Alternate screen**, **Mouse reporting**, **Copy on select** and
**Home banner** take effect on the next start. Mouse reporting needs the alternate
screen and copy on select needs mouse reporting. The flags `--no-alt-screen`
and `--no-mouse` override saved choices for that launch.
**Workflow export hint** controls the tip after the first successful exchange in a new chat.
**Attention bell** controls the reminder when an approval waits about 30
seconds.

## Auto & safeguards

Open this section with `/settings safeguards`. Use `←` and `→` to move
between **All**, **Auto**, **Confinement** and **Reviewer**. Each tab keeps
its highlighted setting when you switch away. **All** presents the complete
list with titled dividers. Use **Auto mode risks** to review the current
acceptance with `Enter`. To withdraw it, press `d` and confirm with
`Ctrl+Y`. Use `/mode` to accept [Auto’s risks](command-permissions.md#the-acceptance).

**Reviewer** controls a separate model request for certain actions in Auto.
Home shows the potential approval in `/mode` when the setting is On.
A chat checks the actual connection and remaining allowance.
Off skips the review. Shadow records what the reviewer would decide. On
can approve an eligible action and falls back to your approval when the
reviewer cannot approve it. Each review sends your eligible recent typed
messages and the command as shown to the session’s model provider.
**Reviewer model** defaults to the selected session model, using the same
operator-approved account and route. A different model needs its own
qualification on the same official provider. Review can cost extra.
A pending account, a withdrawal or an unmet spending requirement leaves
the decision with you. **Reviewer time limit**
sets how long it can take in milliseconds.
**Reviewer calls per chat** limits the number of extra requests. New chats
and model switches check the saved model against the provider again.
Switching clears the previous typed messages sent for review and keeps
prior refusals, counters and any pause.
[Reviewer configuration](../contracts/config-spec.md#reviewer)

A `reviewer model` warning marked `not checked` in `/doctor` means this
release has no recorded evaluation for that model and reviewer prompt.
The check uses a local list. It does not contact your provider. Review
the selected model and approval mode under **Reviewer**.

[Offline tools](offline-tools.md) reviews a separate Linux environment for
project tests, lint and builds. Select the image and file scope explicitly.
Use the same section in chat to review proposed changes, discard pending
results or withdraw access. After enrollment, a Protected or Isolated chat
offers [Prepare dependencies](offline-tools.md#prepare-dependencies) for one
command. Only confirmation of the package list can start downloads.

**Command isolation** selects the [command boundary](command-permissions.md#command-isolation)
for new or reopened chats and new run hosts. **Check a command** previews
the saved choice without executing or authorizing the command. Check
`/permissions` for the current chat. Restoring defaults can reduce
protection. Review the changes before confirming.

**Confinement for Node tests** starts Off. Enable it for the next eligible
macOS chat. Use `node --test --experimental-test-isolation=none`
with Node 22 or `node --test --test-isolation=none` with Node 24. Test files share
one Node process. The [current-project route](../../decisions/0265-check-node-setup-by-host-capability.md)
uses signed Node 22 and checks local isolation capabilities. A
[managed checkout](../../decisions/0184-enable-the-first-managed-node-confinement-profiles.md)
still requires an exact Node and macOS profile.
`/mode`, `/permissions`, and `/doctor` show confinement status.
[Supported scope](command-permissions.md#confinement-in-auto)

In **Auto & safeguards**, the global switch applies to new chats and
**Current project confinement** gives eligible tests access to a private
copy of the current checkout. **Node for confined tests** chooses which
executable runs those tests. Use the [guided check](#node-for-confined-tests)
to find and verify a copy before changing the project. The project grant opens a review of the exact project
and what tests can read and send as output. After reading the scope, press
`Enter` and confirm with `Ctrl+Y`. Use the same row to withdraw a grant.
The grant takes effect across open chats. Start a new chat to apply a
changed global Node confinement switch. Each eligible call prepares its
own copy.
[Current-project confinement](command-permissions.md#current-project-confinement)

See [catalog controls](provider-and-model-management.md#catalog-health-and-change-review)
and [model preferences](provider-and-model-management.md#model-picker-and-preferences) for their scope and review steps.

### Node for confined tests

On [macOS 15 or later](command-permissions.md#current-project-confinement),
open **Confinement** in `/settings safeguards`. Choose **Node for confined
tests**. The same setup opens with **Enter** on an actionable Node check
in `/doctor` on Home or in an idle chat. Esc returns to the original
view. Neither opening Doctor nor starting a chat searches for candidates.
Relavium selects the package matching the running process (Apple silicon
or Intel). A different build of macOS can pass the same local checks.
On Linux or Windows the current-project isolation path is unavailable.
Doctor explains why changing Node cannot enable it. Chat remains available.

- **Choose.** Relavium checks the selected file, its own Node, a private
  copy and a short list of known local installations. Only a verified
  option can be selected. One suitable alternative can go straight to
  review. **Continue checking this Mac** resumes an interrupted batch.
  **Check again** starts a fresh check. To supply another
  copy, choose **Choose an existing file** and enter its full local path
  outside the project. Enter completes a unique match or checks the file.
  Use the actual executable path. Linked and protected paths are refused.
- **Review download.** With no suitable local result, an eligible release
  can offer a private copy. Relavium first checks that it can run a
  read-only Git version check under isolation. Follow the message here
  if it fails. Install Git 2.32 or later if needed. For an incomplete
  check, choose **Continue checking this Mac** or **Check again**.
  Restart Relavium if isolation stopped in this session. Read the version,
  architecture, exact source, size and location. Press **Enter**, then **Ctrl+Y**. Only this step
  connects to `nodejs.org`, which sees the request and IP address. No
  project files, conversation or provider credentials accompany it.
  Relavium checks the archive and installs only Node and its license in
  its own versioned folder under
  `~/Library/Application Support/Relavium/Test Runtimes/`. It leaves
  global Node, your package manager and PATH alone. The [release record](../../roadmap/phases/mvp-12/node-test-setup.md#release-record)
  governs eligibility and withdrawal. No calendar renewal is required.
  A CLI update can withdraw a release or supply a newly reviewed version.
  If a download is unavailable, use an existing verified file.
- **Review use.** Confirm the exact project, executable and test command.
  Read to the end and press **Enter**, then **Ctrl+Y** again. A completed
  download remains available if you back out before choosing it. Another
  project can reuse it only after its own selection. Saving a new path
  can stop pending launches and writes using the previous selection.
  Rechecking an unchanged choice keeps the revision. A stale review needs
  another check. Neither action changes Auto consent, global preferences
  or project access.
- **Result.** Check both the saved choice and readiness. Review project
  access or the global switch if prompted. Home reports readiness for a
  new chat. An open chat keeps its global preference. Setup uses
  synthetic checks and never starts or repeats a project test.
  A later refusal to verify project inputs can concern file types,
  metadata or snapshot limits even when Node is ready. Review the
  checkout before trying the test again. Reinstalling Node will not
  change these project inputs.

**Use Relavium’s Node for confined tests** restores the default even
when verification fails. Withdraw access independently under **Current
project confinement**. A chat that observed a grant keeps stopping
covered commands if the grant is withdrawn. In Standard, a new chat
without a grant uses ordinary Auto policy and may run commands locally.
Protected and Isolated still require a verified environment for covered tests.
Reset any project still referencing the downloaded path before choosing
**Remove downloaded copy**. Removal has its own confirmation. Unknown
ownership, references and active use block deletion. External installations
are never removed.

## Installation and maintenance

`This install` shows the running version first. A bundled CLI reports its package version,
including a locally built bundle. Running the source directly reports `0.0.0-dev`.

To restore editable preferences, open Maintenance on the Home and select **Restore editable
preferences**. Scroll through all changes, press `Enter`, then confirm with `Ctrl+Y`.
The preview shows what the next chat uses in the current project, including any repository turn
or budget limit that still applies. Resetting saved display choices restores
**Terminal** colours and turns **Reduce motion** off.
Startup model and mode choices, credential and permission data,
file-only preferences, and repository files are outside this action's scope.
The reset publishes an owner-only config and requires an operator-owned, writable file in a
trusted directory. The bulk action is unavailable on Windows, where this writer cannot verify
durable private recovery publication. Individual editors remain available.

The result shows where Relavium kept the original configuration bytes under
`~/.relavium/settings-recovery/`. To recover those settings, use the copy identified in the result,
review it against the current operator file, and restore the desired values in that file. These
copies are retained on disk. See [ADR-0173](../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md).

### Chat history

On Home use `/settings maintenance` → **Chat history** in the folder that
owns the chats. In a chat, finish or save pending work before returning
to Home. Use **Resume** to return to a saved conversation.

Use `/` and search for `history` from Home settings to highlight
**Maintenance / Chat history**. Search for `database` to inspect the
installation path.

- To review one chat, highlight it and press `Enter`. Use `Space` to
  select several across pages. `n` shows older entries, `b` newer ones.
  `/` filters by name. Changing the filter or view asks whether to clear
  a selection. Cancel to keep it.
- A name saved by an earlier version may be private under the current
  display rules. Clear the filter and look for **Untitled** with its
  reference, agent and date. You can restore that chat by reference.
- Press `a` to review the focused chat or your selection. Choose **Select this page**, **Clear selection** or, with the
  filter empty, **Select all eligible chats in this folder**. If a review
  is too large, choose smaller groups. The limit is 2,048 eligible
  chats per operation and 20,000 inspected for a whole-folder review.
- Read the selection through the last page. Press `Enter` to see both
  choices. Use `Ctrl+Y` to **Move to Deleted chats**, `Ctrl+N` to keep
  them or `Esc` to go back. An open chat, a retained draft or unresolved
  spending can keep a chat out of the review. Changed membership requires
  a fresh review.
- Press `d` on the receipt or `a` in the list. Choose **Open Deleted chats** from Actions and review **Restore chats** the same
  way. You can restore just some of a group. Nothing resumes automatically.
  A receipt confirms how many changed. If a refresh fails, reread history
  before deciding what to do next.

Other terminals may stay open. See [concurrent history changes](#concurrent-history-changes)
for help with a busy or changed selection.

Removed chats remain on disk. They disappear from normal lists, direct
resume and export. Their spending, pins, files, notes and media remain.
The action affects no workflow runs. For the storage rules see
[Saved names and deleted chats](../shared-core/database-schema.md#saved-names-and-deleted-chats).

### Runs and Activity

Open `/settings maintenance` at idle Home in the original project.
Choose the entry that owns what you want to remove.

| Task | What moves | Recovery |
| --- | --- | --- |
| **Workflow runs** | Finished runs disappear from History, direct reads and visible pins. The run, outputs, events and accounting remain on disk. | **Deleted workflow runs** returns the reviewed history and any remaining pins. |
| **Agent & inline runs** | Saved worker and inline workflow summaries disappear from earlier Activity in the chat. Conversation text, model context, costs and permissions stay unchanged. | **Deleted summaries** returns surviving summaries to the same chat. Restore a deleted or archived chat first. |
| **Chat history** | Conversations, including saved chats started with an agent. | **Deleted chats** returns the chat to Resume. |

The newest 32 summaries per chat include removed ones. Older summaries
can expire as new work finishes. A one-shot agent invocation without
a saved chat or workflow has no selectable history entry.

Match a workflow by its short ID in History and its start time in UTC.
The list includes the end of a standard run ID. Highlight it to compare
the full UUID, also shown in review. For earlier Activity, highlight
the summary in `/activity` and match **History #** and its UTC start
time. Check the parent chat reference in Settings. A contradictory worker relationship
holds that chat's worker summaries in place. Missing older summaries
are allowed.

Use the same selection, paging, full review and fresh confirmation
as [Chat history](#chat-history). Title search is for chats only.
Use `a` to switch lists or `d` from the receipt for recovery.
Restore never restarts an operation. The action frees no disk space.

If an item says **In use**, finish or release it first. A live writer,
missing terminal evidence, unsettled costs or effects, or an unverified
summary can prevent a move. Highlight **Unverified** for details about
a missing completion record, unreadable summary or conflicting worker links.
If a selected run lacks settlement evidence,
review stops and lists the affected references. The remaining selection
is available for a fresh review. Nothing has moved. See
[storage and recovery](../shared-core/database-schema.md#run-and-activity-removals).

### Concurrent history changes

Other Home windows can stay open during moves and restores in **Chat
history**, **Workflow runs** and **Agent & inline runs**. A window that
was already displaying an entry can show it until the next refresh.
Let earlier CLI versions finish a model switch, a tool refresh or workflow
cleanup before changing that item's history. An older host can release a
chat between writers or finish a workflow without signalling cleanup.
If the system cannot open enough files for a large selection, try smaller
groups.

- **In use** applies to that entry. Finish or release the work, then
  press `r` to refresh. You can still select other eligible entries.
- **History is busy** at confirmation means the write could not start.
  Wait a moment and press `v` to review the same selection. Even if you
  originally selected the whole folder, new arrivals stay out.
- **History changed** invalidates the confirmation. When offered, `v`
  checks the original selection again. If an item changed or became
  unavailable, press `r` to start over. Review every page and confirm
  again. No retry applies a change automatically.
- A receipt with a refresh warning means the change was committed.
  Check both lists before making any more changes.

See [ADR-0258](../../decisions/0258-allow-readers-during-selective-history-changes.md).

### Project archives

**Archive local history** previews the settled conversations and workflow runs in the current
project. Scroll through the preview, press `Enter`, and confirm with `Ctrl+Y`. The entries are
hidden from History and Resume. They remain on disk with their saved costs, pins, and media
references. Active or unsettled records remain visible. Archiving does not reclaim space.
If the set of available chats or runs changes, start a new preview.

**Restore archived history** lists this project's archives by date. Choose one and confirm its
preview to return its entries to History and Resume. Both actions require sole access to the local
database at publication. If another Relavium instance has it open, close the other instance and
retry from a fresh preview.
